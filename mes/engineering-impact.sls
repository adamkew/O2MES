;; Static engineering comparison. The two compiled models, not order state,
;; are the authority. Compute reachability separately to avoid synthetic paths
;; made from edges which never existed in the same model.
(library (mes engineering-impact)
  (export engineering-impact)
  (import (chezscheme) (mes factory model) (only (mes factory demand) explode)
          (only (mes factory evolution) timing-compatible?))

  (define (index xs key)
    (define h (make-hashtable equal-hash equal?))
    (for-each (lambda (x) (hashtable-set! h (key x) x)) xs) h)
  (define (union a b)
    (define seen (index a values))
    (append a (filter (lambda (x) (not (hashtable-contains? seen x))) b)))
  (define (differences a b key compare)
    (define old (index a key)) (define new (index b key))
    (filter values (map (lambda (id)
                          (let ([x (hashtable-ref old id #f)] [y (hashtable-ref new id #f)])
                            (and (not (equal? x y)) (compare id x y))))
                        (union (map key a) (map key b)))))
  (define (changed-fields a b)
    (differences (or a '()) (or b '()) car
                 (lambda (k x y) (list k (and x (cdr x)) (and y (cdr y))))))

  (define (steps f)
    (define positions (make-hashtable string-hash string=?))
    (define resources (assets f))
    (define members (make-hashtable string-hash string=?))
    (define (pool-members pool)
      (or (hashtable-ref members pool #f)
          (let ([xs (filter (lambda (a) (asset-has-pool? a pool)) resources)])
            (hashtable-set! members pool xs) xs)))
    (define (describe entry)
      (define route (get entry 'recipe))
      (define position (hashtable-ref positions route #f))
      (define i (car position))
      (define op (cadr position))
      (define (candidates pool)
        (cons pool (map asset-id (filter (lambda (a) (asset-eligible? op a pool)) (pool-members pool)))))
      (define control (and (assq 'control entry) (get entry 'control)))
      (hashtable-set! positions route (cons (+ 1 i) (cddr position)))
      ;; Report resolved specifications once even if both controls and
      ;; operations contain the same standard. Preserve other IR fields.
      (put (remp (lambda (x) (memq (car x) '(control specifications))) entry)
           'ordinal (+ i 1) 'candidates (map candidates (operation-needs op))
           'checks (cond [control (get control 'standards)] [(assq 'specifications entry) => cdr] [else '()])
           'control (and control (remp (lambda (x) (memq (car x) '(standard standards))) control))))
    (for-each (lambda (r) (hashtable-set! positions (recipe-id r) (cons 0 (recipe-ops r)))) (recipes f))
    (reverse (fold-left (lambda (out e) (cons (describe e) out)) '() (factory-ir f))))

  (define (downstream f changed)
    (define parents (make-hashtable string-hash string=?))
    (define seen (make-hashtable string-hash string=?))
    (define edges '())
    (define (visit id)
      (unless (hashtable-contains? seen id)
        (hashtable-set! seen id #t)
        (for-each (lambda (p) (set! edges (cons (list id p) edges)) (visit p))
                  (hashtable-ref parents id '()))))
    (for-each (lambda (p)
                (for-each (lambda (n)
                            (hashtable-update! parents (car n) (lambda (xs) (cons (part-id p) xs)) '()))
                          (part-bom p))) (parts f))
    (for-each visit changed)
    (let ([items (filter (lambda (p) (hashtable-contains? seen (part-id p))) (parts f))])
      (row 'edges (reverse edges) 'parts (map part-id items)
           'products (map part-id (filter (lambda (p) (equal? "finish" (part-kind p))) items))
           'routes (map recipe-id (filter (lambda (r) (hashtable-contains? seen (recipe-part r))) (recipes f))))))

  ;; Unit demand at zero available stock is an engineering comparison, not
  ;; an ATP query. Preserve unit, gross and rounded production requirement.
  (define (requirements f sku)
    (define p (find (lambda (x) (equal? (part-id x) sku)) (parts f)))
    (if (and p (equal? "finish" (part-kind p)))
        (map (lambda (n)
               (let ([id (get n 'part)])
                 (list id (part-unit (product f id)) (get n 'gross) (get n 'net))))
             (explode f sku 1 (lambda (id) 0))) '()))

  ;; A switch of a subassembly can change which process plans enter the
  ;; BOM without editing those plans. List candidate routes separately;
  ;; do not select a default or pretend an order has been released.
  (define (route-candidates steps sku)
    (define routes (make-hashtable string-hash string=?))
    (define order '())
    (define (describe e)
      (define program (get e 'program))
      (define unit (assq 'manufacturingUnit e))
      (list (get e 'op) (get e 'candidates)
            (and program (list (get program 'code) (get program 'revision)))
            (map (lambda (s) (list (get s 'id) (and (assq 'revision s) (get s 'revision)))) (get e 'checks))
            (and unit (list (get (cdr unit) 'instance) (get (cdr unit) 'wipLimit)))))
    (for-each (lambda (e)
                (when (equal? (get e 'part) sku)
                  (let ([route (get e 'recipe)])
                    (unless (hashtable-contains? routes route) (set! order (cons route order)))
                    (hashtable-update! routes route (lambda (xs) (cons (describe e) xs)) '())))) steps)
    (map (lambda (id) (cons id (reverse (hashtable-ref routes id '())))) (reverse order)))

  (define (engineering-impact before after)
    (define a (cdddr (factory-datum before))) (define b (cdddr (factory-datum after)))
    (define (op-key x) (list (get x 'recipe) (get x 'op)))
    (define (op-change k x y)
      (row 'recipe (car k) 'step (cadr k) 'from (and x (get x 'part)) 'to (and y (get y 'part))
           'fields (changed-fields x y)))
    (define (pair-change id x y) (list id x y))
    (define (outside-scope xs)
      ;; These changes require a separate review even if some of their
      ;; consequences also show up as linked IR changes.
      (define (rest item)
        (case (car item)
          [(recipe part) #f]
          [(execution) (append (list-head item 5)
                        (remp (lambda (v) (memq (car v) '(standard applies))) (list-tail item 5)))]
          [else item]))
      (filter values (map rest xs)))
    (define (quality xs tag)
      (let ([x (assq 'execution xs)]) (if x (rows tag (list-tail x 5)) '())))
    (define routes (differences (defaults before) (defaults after) car pair-change))
    (define (affected changes ops key factory)
      (downstream factory (append (map car routes) (map car changes) (filter values (map (lambda (v) (get v key)) ops)))))
    (unless (equal? (factory-name before) (factory-name after)) (error 'engineering-impact "不能跨厂推断工程影响"))
    (let* ([items (differences (rows 'part a) (rows 'part b) cadr pair-change)]
           [old-steps (steps before)] [new-steps (steps after)]
           [operations (differences old-steps new-steps op-key op-change)]
           [l (affected items operations 'from before)] [r (affected items operations 'to after)]
           [products (union (get l 'products) (get r 'products))]
           [demand (filter values (map (lambda (sku)
                     (let ([delta (differences (requirements before sku) (requirements after sku) car pair-change)])
                       (and (pair? delta) (cons sku delta)))) products))]
           [other-a (outside-scope a)] [other-b (outside-scope b)]
           [tags (fold-left (lambda (xs item) (if (memq (car item) xs) xs (cons (car item) xs)))
                            '() (append other-a other-b))])
      (row 'factory (factory-name before) 'versions (list (factory-version before) (factory-version after))
           'timing-compatible (timing-compatible? before after)
           'parts items 'operations operations
           'standards (differences (quality a 'standard) (quality b 'standard) cadr pair-change)
           'scopes (differences (quality a 'applies) (quality b 'applies) cdr pair-change)
           'before l 'after r 'products products
           'unit-demand demand
           'sourcing (apply append (map (lambda (item)
             (filter values (map (lambda (line)
               (let* ([sku (car line)] [removed (not (caddr line))]
                      [options (if (or removed (not (cadr line)))
                                   (route-candidates (if removed old-steps new-steps) sku) '())])
                 (and (pair? options) (list (car item) (if removed 'removed 'added) sku options))))
               (cdr item)))) demand))
           'default-routes routes
           'review (append (if (null? routes) '() '(default-routes))
                           (filter (lambda (tag) (not (equal? (rows tag other-a) (rows tag other-b))))
                                   (reverse tags)))))))
