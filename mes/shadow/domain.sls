(library (mes shadow domain)
  (export initial-shadow shadow-sequence shadow-advance shadow-summary)
  (import (mes factory activity) (mes shadow activities) (chezscheme) (swish json) (mes shadow model) (mes shadow visits) (mes factory model)
          (only (mes metamodel) valid-id?))

  (define initial-shadow
    (row 'activity empty-activity 'tracks '() 'seq 0 'n 0 'run "" 'us 0 'lots '() 'groups '() 'cohorts '() 'moves '() 'arrivals '()
         'counts '() 'issues '() 'types '() 'samples '() 'last "" 'pieces '() 'point 'null))
  (define (shadow-sequence s) (get s 'seq))
  (define (lookup xs k)
    (let ([p (assoc k xs)]) (and p (cdr p))))
  (define (replace xs k v)
    (let* ([prior (assoc k xs)] [rest (if prior (remq prior xs) xs)])
      (if v (cons (cons k v) rest) rest)))
  (define (increment xs k) (replace xs k (+ 1 (or (lookup xs k) 0))))

  (define (shadow-advance compiled)
    (define f (caddr compiled))
    (define source (cadar compiled))
    (define routes (if f (recipes f) '()))
    (define (initial r)
      (cons (recipe-part r)
            (cons (map (lambda (op) (cons (operation-name op) (car (operation-needs op)))) (recipe-ops r)) r)))
    (define plans (map initial routes))
    (define unit-steps
      (map (lambda (r)
             (cons (recipe-part r) (map operation-name
               (filter (lambda (op) (equal? "unit" (operation-visit op))) (recipe-ops r))))) routes))
    (lambda (prior ms command)
      (require! (and (list? command) (= 3 (length command)) (eq? (car command) 'observe))
                "shadow accepts observations only")
      (let* ([o (decode compiled (caddr command))] [run (get o 'run)] [n (get o 'n)]
             [type (get o 'type)] [us (get o 'us)] [p (get o 'payload)] [fact (get o 'fact)]
             [s (put prior 'n n 'run run 'us us 'last type
                     'types (increment (get prior 'types) type))]
             [events (list (list 'observed (get o 'id) n us type fact))])
        (define (v k)
          (let ([x (ref p k)]) (require! (valid-id? x) "invalid field" k n) x))
        (define (at k id) (lookup (get s k) id))
        (define (save! k id x) (set! s (put s k (replace (get s k) id x))))
        (define (count! k) (set! s (put s 'counts (increment (get s 'counts) k))))
        (define (emit! . e) (set! events (cons e events)))
        (define (issue! code detail)
          (let ([samples (get s 'samples)])
            (emit! 'deviation code detail)
            (set! s (put s 'issues (increment (get s 'issues) code)
                          'samples (if (>= (length samples) 10) samples
                                       (cons (list n (symbol->string code) detail) samples))))))
        ;; A failed physical check keeps the original observation and its
        ;; diagnostic. Roll back every tentative act, including claims.
        (define accepted? #t)
        (define (physical!)
          (let ([prior s] [out events])
            (guard (e [(and (who-condition? e) (eq? (condition-who e) 'factory))
                       (set! s prior) (set! events out) (set! accepted? #f)
                       (issue! 'activity-rejected (format "~a ~a ~a" type (condition-message e)
                                                       (condition-irritants e)))])
              (let ([next (observe-activity! source f o (get s 'activity) at save! count! emit!)])
                (set! s (put s 'activity next))))))
        (define (job! lot)
          (let ([j (at 'lots lot)])
            (unless j (issue! 'missing-admission lot))
            j))
        (define (movement!)
          ;; In fab-events-v3 transfer_delivered precedes the OHT unload
          ;; at the same timestamp. Match the entire chain, including port.
          (let* ([id (v (if (eq? fact 'deliver) 'id 'transfer_id))]
                 [lot (v 'lot_id)] [identity (list lot (v 'carrier_id) (v 'vehicle_id))]
                 [prev (at 'moves id)])
            (case fact
              [(load) (when prev (issue! 'duplicate-load id))
                      (save! 'moves id (list identity))]
              [(deliver)
               (if (equal? prev (list identity))
                   (save! 'moves id (list identity (v 'destination_id) (json:ref p 'visit_id #f)))
                   (begin (issue! 'delivery-without-load id) (save! 'moves id #f)))]
              [(unload)
               (if (and prev (= (length prev) 3) (equal? (car prev) identity)
                        (equal? (v 'port_id) (cadr prev)))
                   (begin
                     (count! 'verified-move)
                     (save! 'arrivals lot (list (v 'carrier_id) (caddr prev) n)))
                   (issue! 'unverified-unload id))
               (save! 'moves id #f)])))
        (define (member-key x) (list (ref x 'lot_id) (ref x 'visit_id) (json:ref x 'carrier_id "")))
        (define (arrive!)
          (let* ([id (v 'assembly_id)] [g (at 'groups id)] [m (member-key p)]
                 [a (at 'arrivals (car m))])
            (if (and g (member m (cadr g)) a (< (car g) (caddr a))
                     (equal? (list (caddr m) (cadr m)) (list-head a 2)))
                (begin
                  (save! 'groups id (list (car g) (remove m (cadr g))))
                  (save! 'arrivals (car m) #f))
                (issue! 'member-without-transport (format "~a ~a" id (car m))))))
        (require! (and (equal? (cadr command) (get o 'id)) (= ms (div us 1000))
                       (or (zero? (get prior 'n)) (equal? (get prior 'run) run))
                       (= n (+ 1 (get prior 'n))) (>= us (get prior 'us)))
                  "source, sequence or clock mismatch" run n (get prior 'n))
        (count! fact)
        (physical!)
        (case fact
          [(admit)
           (let* ([lot (v 'lot_id)] [sku (v 'product_id)] [plan (lookup plans sku)])
             (require! (not (at 'lots lot)) "duplicate lot admission" lot)
             (unless plan (issue! 'unknown-product sku))
             (observe-admission! f ms o plan save! count! emit! issue!)
             (save! 'lots lot (put (at 'lots lot) 'sku sku 'qty (get o 'quantity)
                                   'unit-steps (or (lookup unit-steps sku) '()))))]
          [(skip start finish exit)
           (let* ([lot (v 'lot_id)] [j (job! lot)])
             (when j
               (unless accepted?
                 (set! j (put j 'native #f))
                 (save! 'lots lot j))
               (observe-visit! f ms o lot j at save! count! emit! issue!)))]
          [(load deliver unload) (when accepted? (movement!))]
          [(batch)
           (let ([members (map member-key (ref p 'members))] [id (v 'id)])
             (require! (pair? members) "empty batch" id)
             (emit! 'grouped id (length members))
             (observe-batch! id members (v 'tool_id) at save!)
             (when (equal? source "synthetic")
               (require! (not (at 'groups id)) "batch already active" id)
               (save! 'groups id (list n members))))]
          [(arrive) (arrive!)]
          [(batch-start)
           (let* ([id (v 'id)] [g (at 'groups id)])
             (if (and g (null? (cadr g))) (count! 'verified-batch)
                 (issue! 'incomplete-batch id))
             (save! 'groups id #f))]
          [(sample)
           (v 'address)
           (require! (hashtable-contains? p 'value) "missing point value")
           (set! s (put s 'point p))]
          [(piece)
           (let ([sn (v 'sn)])
             (unless (at 'pieces sn) (count! 'serials))
             (when (equal? type "rework") (save! 'pieces sn 'rework))
             (when (and (equal? type "stored") (eq? (at 'pieces sn) 'rework))
               (count! 'rework-stored) (save! 'pieces sn 'stored))
             (unless (at 'pieces sn) (save! 'pieces sn 'seen))
             (emit! 'piece-event sn (v 'station) type))]
          [(cqt) (issue! 'queue-limit (v 'lot_id))]
          [(unknown) (issue! 'unmapped type)])
        (values (put s 'seq (+ (length events) (get prior 'seq))) (reverse events)))))

  (define (shadow-summary model session s)
    (define (stats xs)
      (let ([obj (json:make-object)])
        (for-each (lambda (kv)
                    (json:set! obj (if (symbol? (car kv)) (car kv) (string->symbol (car kv))) (cdr kv))) xs)
        obj))
    (define routes (list-ref model 4))
    (define steps (apply append (map cdr routes)))
    (json:make-object
      [activity (stats (activity-stats (get s 'activity)))]
      [projection (cadr model)] [open_groups (length (get s 'cohorts))]
      [session session] [source (cadr (caddr model))] [mode "shadow"] [run (get s 'run)]
      [observations (get s 'n)] [sequence (get s 'seq)] [time_us (get s 'us)] [last (get s 'last)]
      [counts (stats (get s 'counts))] [events (stats (get s 'types))]
      [point (get s 'point)] [wip (length (get s 'lots))] [pending_moves (length (get s 'moves))]
      [pending_batches (length (get s 'groups))]
      [routes (map (lambda (r) (list (car r) (length (cdr r)))) routes)]
      [features (stats (fold-left increment '() (apply append (map cadddr steps))))]
      [issues (stats (get s 'issues))] [samples (reverse (get s 'samples))]))
)
