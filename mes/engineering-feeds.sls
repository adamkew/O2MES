;; Read-only comparison of two linked Factories. Nothing here rewrites an IR
;; row, grants an approval or decides whether a control plan requires a trial.
(library (mes engineering-feeds)
  (export feed-review feed-structure feed-policy feed-contexts)
  (import (chezscheme) (mes factory model) (mes engineering-query)
          (only (mes engineering-constraints) allocation-line)
          (only (mes factory enterprise-standard) site-standard-binding))

  ;; Only this exact flat record has a known key-order equivalence. Never
  ;; sort the list of materials or project away a new, repeated or absent key.
  (define (feed-structure a b)
    (define keys '(part station sourceRecipe qty timing))
    (define (known? line)
      (and (= (length line) (length keys)) (for-all (lambda (k) (assq k line)) keys)))
    (define (same? x y) (for-all (lambda (k) (equal? (get x k) (get y k))) keys))
    (cond [(equal? a b) 'same]
          [(not (and (for-all known? a) (for-all known? b))) 'unclassified]
          [(and (= (length a) (length b)) (for-all same? a b)) 'key-order-only]
          [else 'different]))

  ;; Who supplies quantity and timing? A default feed is not a dose. A
  ;; declared dose overrides the station even if both currently say begin.
  (define (feed-policy children sku)
    (if (exists (lambda (x) (and (eq? 'dose (car x)) (equal? (cadr x) sku))) children)
        (list 'dose 'dose) (list 'need (if (assq 'consume-at children) 'consume-at 'start-default))))

  ;; Whole-kit inputs belong to the route, not to an invented allocation.
  ;; The first operation provides the timing context, as at initial staging.
  (define (sites q)
    (define f (query-factory q))
    (define (route r)
      (define id (recipe-id r)) (define output (recipe-part r))
      (define p (product f output)) (define ops (recipe-ops r))
      (define allocated (filter (lambda (op) (pair? (operation-feeds op))) ops))
      (define (site op)
        (define key (list id output (operation-name op)))
        (define entry (query-operation q id (caddr key)))
        (define ir (get entry 'ir)) (define lines (get ir 'feeds))
        (define at (get ir 'consumeAt))
        (define forms (filter (lambda (x) (memq (car x) '(feed dose consume-at))) (list-tail (get entry 'native) 8)))
        (define values
          (if (pair? allocated)
              (map (lambda (x) (allocation-line f ir (get x 'part))) lines)
              (map (lambda (n) (list 'whole-bom (car n) (part-unit (product f (car n)))
                                     (part-unit p) (cdr n) at)) (part-bom p))))
        (define policy (map (lambda (v) (cons (cadr v) (feed-policy forms (cadr v)))) values))
        (make-site key lines (row 'mode (if (pair? allocated) 'explicit 'whole-bom)
                                  'declarations forms 'default-timing at 'policy policy 'values values)
                   (cond [(assq 'manufacturingUnit ir) => cdr] [else #f])))
      (cond [(pair? allocated) (map site allocated)]
            [(pair? (part-bom p)) (list (site (car ops)))]
            [else '()]))
    (apply append (map route (recipes f))))

  ;; A unit binding provides constraints when comparing inputs. Changing
  ;; just its WIP limit is already a unit delta, not a material change.
  (define-record-type site (fields key feeds data unit))
  (define (describe s) (and s (put (site-data s) 'unit-call (site-unit s))))
  ;; Snapshot-local index entries, including unchanged sites. Do not infer
  ;; whole-kit staging from an empty list of feeds on an arbitrary operation.
  (define (feed-contexts q)
    (map (lambda (s) (cons (site-key s) (site-data s))) (sites q)))
  (define (same-policy? a b)
    (let ([x (get a 'policy)] [y (get b 'policy)])
      (and (= (length x) (length y)) (for-all (lambda (v) (equal? v (assoc (car v) y))) x))))
  (define (effective-fields a b)
    (cond [(not a) '(added)] [(not b) '(removed)]
          [(not (eq? (get a 'mode) (get b 'mode))) '(mode)]
          [else
           (let* ([x (get a 'values)] [y (get b 'values)]
                  [left (map cadr x)] [right (map cadr y)]
                  [keys (if (eq? 'explicit (get a 'mode))
                            '(unit per need qty timing station sourceRecipe) '(unit per need timing))])
             (if (equal? left right) (changed-columns x y keys)
                 ;; Keep additions/removals and relative order visible even
                 ;; when a surviving material changes quantity at the same time.
                 (let* ([kept (filter (lambda (v) (member (cadr v) right)) x)]
                        [other (filter (lambda (id) (member id left)) right)]
                        [matched (map (lambda (v) (find (lambda (w) (equal? (cadr v) (cadr w))) y)) kept)])
                   (append (if (= (length kept) (length x) (length y)) '() '(materials))
                           (if (equal? (map cadr kept) other) '() '(line-order))
                           (changed-columns kept matched keys)))))]))
  (define (changed-columns x y keys)
    (let loop ([keys keys] [i 2])
      (if (null? keys) '()
          (let ([rest (loop (cdr keys) (+ i 1))])
            (if (exists (lambda (a b) (not (equal? (list-ref a i) (list-ref b i)))) x y)
                (cons (car keys) rest) rest)))))

  (define (compare x y)
    (and (not (and x y (equal? (site-data x) (site-data y)) (equal? (site-feeds x) (site-feeds y))))
      (let* ([a (describe x)] [b (describe y)]
             [structure (feed-structure (if x (site-feeds x) '()) (if y (site-feeds y) '()))]
             [delta (effective-fields a b)])
        (define (change same?) (cond [(not (and a b)) 'not-compared] [(same? a b) 'same] [else 'different]))
        (row 'where (site-key (or x y)) 'before a 'after b
             'declaration-change (change (lambda (l r) (equal? (get l 'declarations) (get r 'declarations))))
             'policy-change (change same-policy?) 'feed-structure structure
             'effective-change (cond [(eq? structure 'unclassified) 'unclassified]
                                     [(null? delta) 'same] [else 'different])
             'effective-fields delta))))

  (define (feed-review old new)
    (define (index xs)
      (let ([h (make-hashtable equal-hash equal?)])
        (for-each (lambda (x) (hashtable-set! h (site-key x) x)) xs) h))
    (define (adoption q)
      (let ([a (site-standard-binding (query-factory q))]) (and a (list (get a 'id) (get a 'revision)))))
    (define (reach q side changes)
      (query-downstream q (filter values (map (lambda (c) (and (get c side) (cadr (get c 'where)))) changes))))
    (unless (equal? (factory-name (query-factory old)) (factory-name (query-factory new)))
      (error 'feed-review "不能跨厂比较工序投料"))
    (let* ([a (sites old)] [b (sites new)] [left (index a)] [right (index b)]
           [ordered (append a (remp (lambda (v) (hashtable-contains? left (site-key v))) b))]
           [changes (filter values (map (lambda (v) (compare (hashtable-ref left (site-key v) #f)
                                                             (hashtable-ref right (site-key v) #f))) ordered))])
      (and (pair? changes)
           (let* ([l (reach old 'before changes)] [r (reach new 'after changes)] [products (get l 'products)])
             (row 'sites changes 'before l 'after r
                  'products (append products (remp (lambda (id) (member id products)) (get r 'products)))
                  'standard-adoptions (list (adoption old) (adoption new))))))))
