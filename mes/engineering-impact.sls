;; Static engineering comparison. The two compiled models, not order state,
;; are the authority. Compute reachability separately to avoid synthetic paths
;; made from edges which never existed in the same model.
(library (mes engineering-impact)
  (export engineering-impact engineering-impact/queries engineering-steps engineering-downstream)
  (import (chezscheme) (mes factory model) (mes engineering-query) (mes engineering-batches) (mes engineering-feeds)
          (only (mes factory demand) explode)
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

  (define (engineering-steps f) (query-steps (make-engineering-query f)))
  (define (engineering-downstream f changed)
    (query-downstream (make-engineering-query f) changed))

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
    (engineering-impact/queries (make-engineering-query before) (make-engineering-query after)))
  (define (engineering-impact/queries old new)
    (define before (query-factory old)) (define after (query-factory new))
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
    (define (affected changes ops key query)
      (query-downstream query (append (map car routes) (map car changes) (filter values (map (lambda (v) (get v key)) ops)))))
    (unless (equal? (factory-name before) (factory-name after)) (error 'engineering-impact "不能跨厂推断工程影响"))
    (let* ([items (differences (rows 'part a) (rows 'part b) cadr pair-change)]
           [old-steps (query-steps old)] [new-steps (query-steps new)]
           [operations (differences old-steps new-steps op-key op-change)]
           [l (affected items operations 'from old)] [r (affected items operations 'to new)]
           [products (union (get l 'products) (get r 'products))]
           [demand (filter values (map (lambda (sku)
                     (let ([delta (differences (requirements before sku) (requirements after sku) car pair-change)])
                       (and (pair? delta) (cons sku delta)))) products))]
           [other-a (outside-scope a)] [other-b (outside-scope b)]
           [tags (fold-left (lambda (xs item) (if (memq (car item) xs) xs (cons (car item) xs)))
                            '() (append other-a other-b))])
      ;; Keep recomputed explanations separate from structural deltas:
      ;; keep operations and product protection intact. Control plans project
      ;; their own trial fields from the original IR and the feed proof.
      (append (cond [(feed-review old new) => (lambda (r) (row 'feed-review r))] [else '()])
              (cond [(batch-review old new) => (lambda (r) (row 'batch-review r))] [else '()])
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
                                   (reverse tags))))))))
