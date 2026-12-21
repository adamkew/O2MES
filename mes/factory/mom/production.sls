(library (mes factory mom production)
  (export can-withdraw? immediate-order schedule-job release-job cancel-job hold-job resume-job resize-job
          reprioritize-job short-close-job makeup-job withdraw-dispatch settle-kit settleable?
          job-delivery job-adjustments capture-job-adjustments)
  (import (chezscheme) (mes factory unit-runtime) (mes factory model) (mes factory flow) (mes factory resources)
          (mes factory inventory) (only (mes factory mom fulfillment) admission-check!) (only (mes factory organization) incoming-job)
          (only (mes factory evidence) register-evidence) (only (mes metamodel) valid-id?))

  ;; Receipts remain historical facts. Frozen and scrapped units reduce
  ;; what may be delivered today without rewriting the job's close event.
  (define (job-delivery s job)
    (define id (get job 'id))
    (define order (find (lambda (o) (equal? id (get o 'id))) (get s 'orders)))
    (define cancelled? (member id (get s 'cancelled)))
    (define closed (and order (get order 'closed)))
    (define good (if order (get order 'good) 0))
    (define scrapped (length (filter (lambda (u) (and (get u 'scrapped)
                                                       (equal? id (get u 'order)))) (get s 'units))))
    (define held
      (count-qty (filter (lambda (b) (and (equal? (get b 'owner) id) (or (get b 'held) (get b 'assurance-held))
                                         (equal? (get job 'part) (get b 'sku)))) (get s 'stock))))
    (define usable (- good held scrapped))
    ;; A makeup order is an independent job. Only its usable receipts
    ;; can cover the source job's deficit. Descendant replacements follow
    ;; the same rule when a replacement itself is later scrapped.
    (define replacements
      (if (zero? scrapped) '()
          (filter (lambda (j) (and (assq 'makeup_for j) (equal? (get j 'makeup_for) id)
                                   (not (member (get j 'id) (get s 'cancelled)))))
                  (get s 'jobs))))
    (define allocated
      (total (map (lambda (j) (let ([o (ops-find s 'orders 'id (get j 'id))])
                               (cond [(not o) (get j 'qty)] [(get o 'closed) (get o 'good)] [else (get o 'qty)]))) replacements)))
    (define restored
      (total (map (lambda (j)
                    (let ([d (job-delivery s j)]) (+ (get d 'deliverable_qty) (get d 'makeup_qty))))
                  replacements)))
    (define phase
      (cond [cancelled? "cancelled"] [(not order) "scheduled"]
            [closed (if (get order 'short) "short_closed" "completed")]
            [(member id (get s 'holds)) "held"]
            ;; A released job with allocated work is in progress. The
            ;; actual start of a specific operation is a separate fact.
            [(exists (lambda (r)
                       (exists (lambda (key) (equal? id (get (lot-of s key) 'order))) (get r 'members)))
                     (get s 'runs)) "running"]
            [else "waiting"]))
    (require! (>= usable 0) "held or scrapped quantity exceeds job receipts" id)
    (row 'qty (get job 'qty) 'phase phase 'good good 'held_qty held 'scrapped_qty scrapped
         'deliverable_qty usable 'shortage_qty (if cancelled? 0 (- (get job 'qty) usable))
         'makeup_qty restored 'makeup_available_qty (- scrapped allocated)
         'uncovered_qty (if cancelled? 0 (- (get job 'qty) usable restored))))
  (define (job-adjustments s id)
    (let ([p (assoc id (get s 'job-adjustments))]) (if p (cdr p) '())))
  ;; Once terminal, preserve every committed change of the delivery balance.
  ;; A disconnected ERP may read several changes on a single later poll.
  (define (capture-job-adjustments f prior s)
    (define (save s j)
      (let* ([id (get j 'id)] [entries (job-adjustments s id)]
             [current (job-delivery s j)] [last (and (pair? entries) (car entries))])
        (if (or (not (member (get current 'phase) '("completed" "short_closed" "cancelled")))
                (and last (for-all (lambda (p) (equal? (cdr p) (get last (car p)))) current))) s
            (let* ([event (put current 'seq (get s 'seq) 'time_ms (get s 'time)
                               'revision (and (assq 'release s) (get s 'release)))]
                   [others (remp (lambda (p) (equal? (car p) id)) (get s 'job-adjustments))])
              (put s 'job-adjustments (cons (cons id (cons event entries)) others))))))
    ;; Compare persistent inputs, not a list of event names. A partial receipt
    ;; or a new makeup allocation can change every ancestor's balance, even
    ;; when the replacement itself is still open. One snapshot per commit.
    (if (and (factory-operational? f)
             (exists (lambda (k) (not (eq? (get prior k) (get s k)))) '(jobs orders cancelled stock units)))
        (fold-left save s (get s 'jobs)) s))

  (define (admit-job f s schedule id args)
    (require! (not (exists (lambda (j) (equal? id (get j 'id))) (get s 'jobs)))
              "duplicate job" id)
    (let ([job (incoming-job (factory-datum f) schedule (cons id args))])
      (put s 'jobs (append (get s 'jobs) (list job)))))
  (define (schedule-job f s schedule id . args)
    (apply emit (admit-job f s schedule id args) 'job-scheduled schedule id args))

  ;; A direct order is an atomic intake and release on the sole schedule.
  ;; Never replace or bypass an already scheduled request.
  (define (immediate-order f s id part qty priority due)
    (define schedules (get (factory-operations f) 'schedules))
    (define recipe (assoc part (get s 'recipes)))
    (require! (not (fulfillment-policy f)) "闭环工单须先创建作业请求、批准准入，再投放")
    (require! (and recipe (= 1 (length schedules))) "select a schedule and recipe explicitly")
    (let ([next (admit-job f s (get (car schedules) 'id) id
                  (list part (part-unit (product f part)) qty priority 0 due (cdr recipe)))])
      (book f next id part qty priority due)))

  ;; A job fixes the top-level work master. Component versions are snapshotted
  ;; at release. The selection never changes the next order's defaults.
  (define (release-job f s id)
    (define j (find-row (get s 'jobs) id))
    (define part (get j 'part))
    (define versions (cons (cons part (get j 'recipe))
                       (remp (lambda (v) (equal? part (car v))) (get s 'recipes))))
    (admission-check! f s id)
    (require! (and (>= (get s 'time) (get j 'earliest)) (not (member id (get s 'cancelled))))
              "job not releasable" id)
    (book-with-versions f (emit s 'job-released id (get j 'schedule) (get j 'recipe)
                                (get j 'unit) (get j 'qty))
                        id part (get j 'qty) (get j 'priority) (get j 'due) versions))
  (define (cancel-job f s id reason)
    (find-row (get s 'jobs) id)
    (require! (and (valid-id? reason) (not (member id (get s 'cancelled)))
                   (not (exists (lambda (o) (equal? id (get o 'id))) (get s 'orders))))
              "only an unreleased job can be cancelled" id)
    (emit (put s 'cancelled (cons id (get s 'cancelled))) 'job-cancelled id reason))
  (define (hold-job f s id reason)
    (require! (and (valid-id? reason) (not (get (order-of s id) 'closed))
                   (not (member id (get s 'holds)))) "job cannot be held" id)
    (fold-left
      (lambda (s run)
        (if (exists (lambda (key) (equal? id (get (lot-of s key) 'order))) (get run 'members))
            (if (get run 'control) (unresolved s run "hold")
                (pause s run (get s 'time) "hold")) s))
      (emit (put s 'holds (cons id (get s 'holds))) 'job-held id reason) (get s 'runs)))
  (define (resume-job f s id)
    (require! (member id (get s 'holds)) "job is not held" id)
    (emit (put s 'holds (remove id (get s 'holds))) 'job-resumed id))

  (define (editable-order s id reason)
    (define order (find (lambda (o) (equal? (get o 'id) id)) (get s 'orders)))
    (require! (and (valid-id? reason) (not (member id (get s 'cancelled)))
                   (not (and order (get order 'closed)))) "job is closed or cancelled" id)
    order)
  (define (reprioritize-job f s id priority reason)
    (define j (find-row (get s 'jobs) id))
    (define o (editable-order s id reason))
    (require! (and (fixnum? priority) (<= 0 priority 100) (not (= priority (get j 'priority))))
              "invalid or unchanged priority" id)
    (emit (change (if o (change s 'orders (put o 'priority priority)) s)
                  'jobs (put j 'priority priority))
          'job-reprioritized id (get j 'priority) priority reason))

  ;; A reduction cannot erase work in progress. Only untouched lots may
  ;; be removed. Return staged kits before releasing component reservations.
  (define (untouched? s lot)
    (and (not (unit-visit lot)) (eq? 'waiting (get lot 'phase)) (not (eq? 'consumed (get lot 'picked)))
         (zero? (get lot 'index)) (null? (lot-labels lot))
         (not (and (pair? (get lot 'picked)) (exists (lambda (b) (or (assq 'ticket b) (assq 'selection b))) (get lot 'picked))))
         (not (and (assq 'charged lot) (pair? (get lot 'charged))))
         (not (and (assq 'uid lot) (not (equal? "" (get lot 'uid)))))
         (not (member (get lot 'id) (get s 'recalls)))))
  (define (can-withdraw? s id)
    (for-all (lambda (lot) (or (not (equal? (get lot 'order) id)) (untouched? s lot))) (get s 'lots)))
  (define (withdraw-lots s o)
    (define id (get o 'id))
    (define lots (filter (lambda (x) (equal? id (get x 'order))) (get s 'lots)))
    (define (withdraw s lot)
      (define key (get lot 'id))
      (require! (untouched? s lot) "complete or reconcile active WIP first" key)
      (emit (drop-lot (if (pair? (get lot 'picked)) (unstage s key) s) lot)
            'lot-withdrawn key id (get lot 'qty)))
    (let ([s (fold-left withdraw s lots)])
      (put s 'gates (remp (lambda (p) (equal? id (car p))) (get s 'gates))
             'stock (release-reservations (get s 'stock) id (get o 'sku)))))
  (define (short-close-job f s id reason)
    (define o (editable-order s id reason))
    (require! (not (fulfillment-policy f)) "闭环工单须经实点入库与数量对账关闭")
    (require! o "job has not been released" id)
    (let ([next (withdraw-lots s o)])
      (emit (change (put next 'holds (remove id (get next 'holds))) 'orders
                    (put o 'closed (get s 'time) 'short #t 'short_reason reason))
            'job-short-closed id (get o 'qty) (get o 'good) reason)))
  (define (resize-job f s id qty reason)
    (define j (find-row (get s 'jobs) id))
    (define o (editable-order s id reason))
    (define old (get j 'qty))
    (require! (or (not o) (not (fulfillment-policy f))) "闭环工单已投放；新增需求须另建工单并准入" id)
    (require! (and (fixnum? qty) (<= 1 qty 1000000) (not (= old qty))
                   (or (not o) (> qty (get o 'good)))
                   (not (assq 'makeup_for j))) "invalid job quantity, use short close at receipt quantity" id)
    ;; A device claim snapshots the order quantity along with the unit.
    ;; No device contract currently carries a quantity amendment.
    (require! (not (exists (lambda (x) (equal? (get x 'job) id)) (get s 'cycles)))
              "设备已认领该工单，不能修改已下发的总量" id)
    (let ([next (emit (change s 'jobs (put j 'qty qty)) 'job-resized id old qty reason)])
      (if (not o) next
          (let* ([grow? (> qty old)] [o (put o 'qty qty)]
                 [remaining (if grow? (- qty old) (- qty (get o 'good)))]
                 [base (if grow? next (withdraw-lots next o))])
            (plan! f (change base 'orders o) o (get o 'sku) remaining #t)))))
  (define (makeup-job f s id replacement qty reason)
    (define o (order-of s id))
    (define j (find-row (get s 'jobs) id))
    (define delivery (job-delivery s j))
    (require! (and (get o 'closed) (valid-id? reason) (fixnum? qty)
                   (<= 1 qty (get delivery 'makeup_available_qty)))
              "makeup exceeds confirmed post-receipt scrap" id)
    (let* ([t (get s 'time)] [due (max t (get j 'due))]
           [next (admit-job f s (get j 'schedule) replacement
                            (list (get j 'part) (get j 'unit) qty (get j 'priority) 0 due (get j 'recipe)))]
           [linked (put (find-row (get next 'jobs) replacement) 'makeup_for id)])
      (let ([pending (emit (change next 'jobs linked) 'job-makeup id replacement qty reason)])
        (if (fulfillment-policy f) pending (release-job f pending replacement)))))

  ;; The planner has verified that the machine stopped. Withdraw only
  ;; unconsumed dispatches and keep the whole job held until reviewed.
  (define (withdraw-dispatch f s token actor ref)
    (define r (run-by-token s token))
    (require! (and r (for-all (lambda (id) (pair? (get (lot-of s id) 'picked))) (get r 'members)))
              "withdrawal requires an unconsumed issue" token)
    (close-dispatch f s r actor ref "withdraw"))
  (define (close-dispatch f s r actor ref choice)
    (define token (get r 'token))
    (require! (and (equal? "pending" (get r 'state))
                   (equal? actor (get (get r 'control) 'planner)) (on-duty? f s actor))
              "withdrawal requires a verified stop and on-duty planner" token)
    (let* ([id (get (lot-of s (car (get r 'members))) 'order)]
           [incidents (map (lambda (d) (if (= token (get d 'token))
                         (put d 'chosen choice 'target (get r 'machine)
                              'basis ref 'planner actor 'approved_ms (get s 'time)) d))
                           (get s 'incidents))]
           [next (put (register-evidence (close-visits s r "interrupted") ref) 'runs (remq r (get s 'runs)) 'incidents incidents)]
           [next (emit next 'interrupted token choice 0)]
           [next (fold-left (lambda (s key)
                              (change s 'lots (put (clear-kit-scans (lot-of s key)) 'phase 'waiting 'remaining #f
                                                   'group #f 'target #f 'reason "")))
                            next (get r 'members))]
           [next (emit next 'dispatch-withdrawn token id actor ref)])
      (if (member id (get next 'holds)) next (hold-job f next id ref))))
  ;; Corrections never erase the original issue. Close the stopped attempt
  ;; and create a distinct waiting batch, so the original genealogy is final.
  (define (settleable? f s r)
    (and r (equal? "pending" (get r 'state)) (null? (cdr (get r 'members)))
         (let* ([id (car (get r 'members))] [lot (lot-of s id)]
                [bom (part-bom (product f (get lot 'sku)))])
           ;; A consumed carrier is indivisible. Ordinary kit settlement
           ;; cannot recreate any of its sites as raw material.
           (and (not (assq 'fixed lot)) (not (operation-kit (op-of f lot)))
                (zero? (get lot 'index)) (null? (get lot 'retry))
                (not (member id (get s 'recalls)))
                (assq 'consumption lot) (equal? id (car (get lot 'consumption)))
                (for-all (lambda (b)
                           (and (assoc (get b 'sku) bom)
                                (equal? "buy" (part-kind (product f (get b 'sku))))))
                         (cdr (get lot 'consumption)))))))
  (define (settle-kit f s token actor returned ref)
    (define r (run-by-token s token))
    (require! (settleable? f s r) "仅可核销已核实停机、首道工序未分割的原料批" token)
    (let* ([id (car (get r 'members))] [lot (lot-of s id)] [qty (get lot 'qty)]
           [lost (begin (require! (and (fixnum? returned) (<= 0 returned qty))
                                  "退回套数超出实耗范围" id) (- qty returned))]
           [kit (cdr (get lot 'consumption))]
           [stock (get s 'stock)]
           [slices
            (if (zero? returned) '()
                (map (lambda (b)
                       (let ([source (get b 'lot)] [amount (get b 'qty)])
                         (require! (and (not (member source (get s 'recalls)))
                                        (or (= qty returned)
                                            (and (zero? (mod amount qty))
                                                 (not (exists (lambda (x)
                                                                (and (not (eq? x b))
                                                                     (equal? (get b 'sku) (get x 'sku)))) kit))))
                                        (exists (lambda (x)
                                                  (and (equal? source (get x 'lot))
                                                       (equal? (get b 'owner) (get x 'owner))
                                                       (not (get x 'held)) (not (get x 'away))
                                                       (not (expired? x (get s 'time))))) stock))
                                   "退回来源不明确、物料已冻结、移库或过期" source)
                         (put b 'qty (div (* amount returned) qty)))) kit))]
           [next (close-dispatch f s r actor ref "settle")]
           [next (let-values ([(s item) (exit-unit next (lot-of next id) (op-of f lot) "settled")]) s)]
           [next (put (drop-lot next lot) 'stock (restore-kit stock slices) 'scrap (+ lost (get s 'scrap)))]
           [next (emit next 'kit-settled id token actor returned lost ref)]
           [next (fold-left (lambda (s b)
                              ;; Never present pre-correction gross usage as a
                              ;; new, clean reconciliation. Retain its timestamp.
                              (define (mark u)
                                (if (and (equal? (get u 'wip) id) (equal? (get u 'lot) (get b 'lot))
                                         (equal? (get u 'part) (get b 'sku)))
                                    (put u 'reversed_at (+ 1 (get s 'seq))) u))
                              (emit (put s 'usage (map mark (get s 'usage)))
                                    'consumption-reversed id (get b 'lot) (get b 'sku) (get b 'qty) actor ref))
                            next slices)]
           [next (if (zero? lost) next (emit next 'scrapped id (get lot 'sku) lost))])
      (let* ([next (if (and (positive? lost) (assq 'charged lot))
                       (apply emit next 'scrap-scope id (get lot 'sku) "" lost
                              (map (lambda (n) (* lost (charged-per lot (car n))))
                                   (part-bom (product f (get lot 'sku))))) next)]
             [lot (if (assq 'charged lot) (put lot 'charged '()) lot)])
        (new-lot next (put (remp (lambda (p) (memq (car p) '(consumption labels manufacturing-visit))) lot)
                           'picked #f 'pieces '() 'remaining #f 'group #f 'target #f)))))
)
