;; Static opportunities between distinct operation sites. Never group orders,
;; allocate resources or combine endpoint definitions from different snapshots.
(library (mes engineering-batches)
  (export timing-context batch-review batch-review-at)
  (import (chezscheme) (mes factory model) (mes engineering-query))

  (define (timing-context f step)
    (define batch (get step 'batch))
    (row 'basis (cycle-basis (get step 'kind) batch)
         'setup (get step 'setup) 'cycle (get step 'cycle)
         'group (and batch (car batch)) 'minimum (and batch (cadr batch))
         'capacity (get step 'capacity) 'output-unit (part-unit (product f (get step 'part)))))

  (define-record-type site (fields key op context candidates))
  (define-record-type network (fields factory sites by-key groups))
  (define (index q)
    (define f (query-factory q))
    (define by-key (make-hashtable equal-hash equal?))
    (define groups (make-hashtable string-hash string=?))
    (define sites '())
    (for-each (lambda (route)
      (for-each (lambda (op)
        (when (operation-batch op)
          (let* ([key (list (recipe-id route) (recipe-part route) (operation-name op))]
                 [step (query-entry q (car key) (caddr key))]
                 [context (timing-context f step)]
                 [s (make-site key op context (get step 'candidates))])
            (set! sites (cons s sites))
            (hashtable-set! by-key key s)
            (hashtable-update! groups (get context 'group) (lambda (xs) (cons s xs)) '()))))
        (recipe-ops route))) (recipes f))
    (make-network f (reverse sites) by-key groups))
  (define (lookup net site) (hashtable-ref (network-by-key net) (site-key site) #f))
  (define (earlier? a b)
    (let loop ([x (site-key a)] [y (site-key b)])
      (and (pair? x) (if (equal? (car x) (car y)) (loop (cdr x) (cdr y)) (string<? (car x) (car y))))))
  (define (differences a b)
    (define (unit s) (get (site-context s) 'output-unit))
    (define (time s) (cons (operation-setup (site-op s)) (operation-cycle (site-op s))))
    (batch-differences (site-op a) (unit a) (time a) (site-op b) (unit b) (time b)))
  ;; Two nonempty lots need at least two places. Actual lot sizes,
  ;; calendars, pins, release windows and load are dispatch facts.
  (define (mismatch a b)
    (let ([diff (if (and a b) (differences a b) '(missing-batch-site))])
      (cond [(pair? diff) diff]
            [(< (operation-capacity (site-op a)) 2) '(insufficient-capacity)]
            [else '()])))
  (define (same-pools? a b) (equal? (site-candidates a) (site-candidates b)))
  (define (common? net a b) (shared-crew? (network-factory net) (site-op a) (site-op b)))

  ;; Only enumerate peers of changed sites in their own group. The reverse
  ;; pass also finds new peers on a group change or a new route. No global
  ;; all-pairs table, and no edge for merely meeting the same group name.
  (define (departures from to)
    (define touched (make-eq-hashtable))
    (define result '())
    (define (changed? a) (hashtable-contains? touched a))
    (define (compare a b)
      (when (null? (mismatch a b))
        (let* ([x (lookup to a)] [y (lookup to b)] [why (mismatch x y)])
          ;; A synchronized retiming with identical candidate lists cannot
          ;; change the existence of a common crew. Skip both matchings.
          (when (and (or (pair? why)
                         (and (not (and (same-pools? a x) (same-pools? b y))) (not (common? to x y))))
                     (common? from a b))
            (set! result (cons (row 'sites (list (site-key a) (site-key b))
                                    'reasons (if (pair? why) why '(no-common-crew))
                                    'compatible (list (site-context a) (site-context b))
                                    'other (list (and x (site-context x)) (and y (site-context y)))) result))))))
    (for-each (lambda (a)
      (let ([x (lookup to a)])
        (unless (and x (null? (differences a x)) (same-pools? a x))
          (hashtable-set! touched a #t)))) (network-sites from))
    (for-each (lambda (a)
      (when (changed? a)
        (for-each (lambda (b)
          (cond [(earlier? a b) (compare a b)]
                [(not (changed? b)) (compare b a)]))
          (hashtable-ref (network-groups from) (get (site-context a) 'group) '())))) (network-sites from))
    (reverse result))

  (define (summary old new lost gained)
    (define (reach q edges)
      (query-downstream q (fold-left (lambda (ids e) (append (map cadr (get e 'sites)) ids)) '() edges)))
    (and (or (pair? lost) (pair? gained))
         (let* ([left (reach old lost)] [right (reach new gained)] [prior (get left 'products)])
           (row 'code 'batch-partners-changed 'lost lost 'gained gained
                'lost-reach left 'gained-reach right
                'products (append prior (remp (lambda (id) (member id prior)) (get right 'products)))))))
  (define (batch-review old new)
    (unless (equal? (factory-name (query-factory old)) (factory-name (query-factory new)))
      (error 'batch-review "不能跨厂推断配批关系"))
    (let ([a (index old)] [b (index new)])
      (summary old new (departures a b) (departures b a))))
  (define (batch-review-at old new report route step)
    (define (related? change)
      (exists (lambda (site) (and (equal? route (car site)) (equal? step (caddr site)))) (get change 'sites)))
    (and report (summary old new (filter related? (get report 'lost)) (filter related? (get report 'gained))))))
