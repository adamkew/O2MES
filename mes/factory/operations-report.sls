(library (mes factory operations-report)
  (export operations-status operations-result)
  (import (chezscheme) (mes factory mom states) (swish json) (mes factory model) (mes factory flow)
          (mes factory resources) (mes factory operations) (mes factory assurance-state)
          (only (mes factory mom maintenance) repair-actors) (only (mes factory mom assurance) assurance-report)
          (only (mes factory mom production) can-withdraw?) (only (mes factory mom fulfillment) fulfillment-report)
          (only (mes factory mom warehouse) physical-lots material-gaps))

  ;; Internal projections contain only named scalars at this boundary.
  (define (object record)
    (let ([o (json:make-object)])
      (for-each (lambda (p)
                  (let ([v (cdr p)])
                    (json:set! o (car p) (if (symbol? v) (symbol->string v) v)))) record)
      o))
  (define (area-of org path)
    (get (ops-find org 'areas 'root (car path)) 'id))
  ;; Count the same published snapshot that supplies the detail tables. In
  ;; particular a measurement is a reading, not a part or a disposition.
  (define (indicators s report)
    (define (rows key) (json:ref report key '()))
    (define (total key) (length (rows key)))
    (define (matching key field value)
      (fold-left (lambda (n row)
                   (if (equal? (json:ref row field #f) value) (+ n 1) n))
                 0 (rows key)))
    (define closed (matching 'repairs 'phase "closed"))
    (json:make-object
      [production (json:make-object [jobs (total 'jobs)] [completed (matching 'jobs 'phase "completed")]
                    [wip (length (get s 'lots))] [dispatches (length (get s 'runs))])]
      [quality (json:make-object [readings (total 'measurements)]
                 [out_of_spec (matching 'measurements 'pass #f)] [decisions (total 'decisions)]
                 [open_cases (length (filter (lambda (c) (not (get c 'closed))) (get s 'cases)))])]
      [inventory (json:make-object [lots (total 'physical_lots)] [held (matching 'physical_lots 'held #t)]
                   [shortages (total 'material_gaps)] [pending_counts (matching 'counts 'phase "pending")])]
      [maintenance (json:make-object [outstanding (- (total 'repairs) closed)]
                     [review (matching 'repairs 'phase "review")] [closed closed]
                     [offline (length (get s 'offline))])]))

  ;; Count commitments, not parts with incompatible units. A makeup order
  ;; covers the parent demand rather than creating a second commitment.
  (define (delivery s report)
    (define now (get s 'time))
    (define jobs
      (filter (lambda (j)
                (and (not (equal? (json:ref j 'phase #f) "cancelled"))
                     (not (json:ref j 'makeup_for #f))))
              (json:ref report 'jobs '())))
    (define (number pred) (length (filter pred jobs)))
    (define (open? j) (> (json:ref j 'uncovered_qty 0) 0))
    (define (phase j) (json:ref j 'phase #f))
    (json:make-object
      [as_of_ms now] [commitments (length jobs)]
      [covered (number (lambda (j) (not (open? j))))]
      [overdue (number (lambda (j) (and (open? j) (> now (json:ref j 'due now)))))]
      [waiting (number (lambda (j) (equal? (phase j) "scheduled")))]
      [held (number (lambda (j) (equal? (phase j) "held")))]
      [disputed (length (filter (lambda (t) (member (get t 'state) '("unknown" "pending"))) (get s 'runs)))]))

  (define (operations-status f s)
    (define org (factory-operations f))
    (define now (get s 'time))
    (define busy (busy-assets s))
    (define (physical b)
      (json:extend-object (object (remq (assq 'owners b) b))
        [owners (map object (get b 'owners))]))
    (define (measurement x)
      (if (assq 'characteristic x)
          (let ([person (ops-find org 'people 'resource (get x 'inspector))])
            (json:extend-object (object x) [spec (get x 'characteristic)] [employee (get person 'id)]))
          (object x)))
    (define (capability a)
      (define id (asset-id a))
      (define path (place-path f (asset-place a)))
      (define p (ops-find org 'people 'resource id))
      (define machine? (equal? (asset-kind a) "machine"))
      (define run (and machine? (find (lambda (r) (member id (get r 'assets))) (get s 'runs))))
      (define plan (repair-plan f id))
      (define physical (ops-find org 'physicalAssets 'equipment id))
      (define cert (qualifications-at org id now (asset-pool a)))
      (define at (next-available f a now (asset-pool a)))
      (define status (cond [(assoc id (get s 'offline)) "offline"]
                           [(asset-issue-blocker s id) "quality-review"]
                           [(not (gauge-current? f s id)) "calibration"]
                           [(and p (not cert)) "unqualified"]
                           [(not (eqv? at now)) "off-shift"]
                           [(member id busy) "busy"]
                           [else "available"]))
      (json:make-object [resource id] [pool (asset-pool a)] [status status] [calendar_ms at]
        [equipment_state (and machine? (machine-state run (assoc id (get s 'offline))))]
        [repair_plan (and plan (get plan 'id))] [can_restore (restore-allowed? f s id)]
        [employee (and p (get p 'id))] [certificate (and cert (get cert 'id))]
        [physical (and physical (get physical 'id))] [place (asset-place a)]
        [path path] [area (area-of org path)]
        [qualifications (map (lambda (c)
            (json:make-object [skill (get c 'skill)] [certificate (get c 'id)]
              [valid_from (get c 'validFrom)] [valid_until (get c 'validUntil)]
              [active (and (<= (get c 'validFrom) now) (< now (get c 'validUntil)))]))
          (or (asset-certificates a) '()))]))
    (define (repair task)
      (let ([end (if (eq? 'closed (get task 'phase)) (get task 'reviewed) now)]
            [work (if (eq? 'working (get task 'phase)) (- now (get task 'started)) 0)])
        (json:extend-object (object task)
          [eligible (repair-actors f s task)]
          [labor_ms (+ (get task 'labor_ms) work)]
          [elapsed_ms (- end (get task 'opened))] [late_ms (max 0 (- end (get task 'due)))])))
    (define (staged lot)
      (define kit (get lot 'picked))
      (define run (and (pair? kit) (find (lambda (r) (member (get lot 'id) (get r 'members))) (get s 'runs))))
      (if (not (pair? kit)) '()
          (map (lambda (b)
                 (define timing (feed-timing (op-of f lot) (get b 'sku)))
                 (define item
                   (json:make-object [token (and run (get run 'token))] [lot (get lot 'id)]
                     [source (get b 'lot)] [sku (get b 'sku)] [qty (get b 'qty)]
                     [ticket (and (assq 'ticket b) (get b 'ticket))]
                     [delivery (and (assq 'delivery b) (get b 'delivery))]
                     [job (get lot 'order)] [policy timing]
                     [scanned (and (assq 'scan b) #t)] [worker (and run (get run 'worker))]))
                 ;; Advisory on this actual allocation only. A legal partial
                 ;; receipt cannot eliminate a nonzero residue on its source.
                 (when (equal? timing "manual")
                   (let ([r (manual-remainder lot (get b 'qty))])
                     (unless (zero? r)
                       (json:set! item 'manual_split_issue
                         (json:make-object [reason "not-divisible"] [pieces (get lot 'qty)] [remainder r])))))
                 item) kit)))
    (define (response job)
      (let* ([id (get job 'id)]
             [order (find (lambda (o) (equal? id (get o 'id))) (get s 'orders))]
             [balance (job-delivery s job)]
             [closed (and order (get order 'closed))])
        (json:extend-object (object (append job (remq (assq 'qty balance) balance)))
          [release (and order (get order 'release))] [version (and order (get order 'version))]
          [short_reason (and order (get order 'short) (get order 'short_reason))]
          [can_withdraw (and (not closed) (not (member id (get s 'cancelled))) (can-withdraw? s id))]
          [remaining (if (or closed (equal? (get balance 'phase) "cancelled")) 0
                         (- (get job 'qty) (get balance 'good)))]
          [corrections (map object (reverse (job-adjustments s id)))]
          [release_ms (and order (get order 'start))]
          [start_ms (and order (get order 'started))] [end_ms closed]
          [late_ms (and order (max 0 (- (or closed now) (get job 'due))))])))
    (and org
      (let ([report (json:make-object [site (get org 'id)] [enterprise (get org 'enterprise)]
                      [settled (operations-settled? s)]
                      [physical_lots (map physical (physical-lots f s))]
                      [material_gaps (map object (material-gaps f s))]
                      [jobs (map response (get s 'jobs))] [staged (apply append (map staged (get s 'lots)))]
                      [capabilities (map capability (assets f))]
                      [repairs (map repair (reverse (get s 'repairs)))]
                      [counts (map object (reverse (get s 'counts)))]
                      [measurements (map measurement (reverse (get s 'measurements)))]
                      [decisions (map object (reverse (get s 'decisions)))])])
        (json:set! report 'indicators (indicators s report))
        (json:set! report 'delivery (delivery s report))
        (json:set! report 'fulfillment (fulfillment-report f s))
        (json:set! report 'assurance (assurance-report f s))
        report)))

  ;; Join by actual lot and dispatch token. Job IDs, personnel, physical assets
  ;; and inventory quantities must come from the executed history.
  (define (operations-result f s history . timeline)
    (define org (factory-operations f))
    ;; Walk the release boundaries once in event order. A later relocation
    ;; changes current capabilities but cannot move a historical dispatch.
    (define pending (if (and (pair? timeline) (car timeline)) (reverse (car timeline)) '()))
    (define model f)
    (define site org)
    (define revision #f)
    (define (advance! seq)
      (when (and (pair? pending) (< (cadar pending) seq))
        (set! revision (caar pending))
        (set! model (caddar pending))
        (set! site (factory-operations model))
        (set! pending (cdr pending))
        (advance! seq)))
    (define owners (make-hashtable string-hash string=?))
    (define by-token (make-eqv-hashtable))
    (define actuals (make-hashtable string-hash string=?))
    (define materials (make-hashtable string-hash string=?))
    (define movements (make-hashtable string-hash string=?))
    (define deliveries (make-hashtable string-hash string=?))
    ;; Reconcile split consumption and any eventual return with the one
    ;; delivery that authorized them, without mutating the original receipt.
    (define balances (make-hashtable string-hash string=?))
    (define (debit! ref lot source sku recipe step qty final?)
      (define receipt (hashtable-ref deliveries ref #f))
      (define left (hashtable-ref balances ref 0))
      (require! (and receipt (equal? lot (json:ref receipt 'wip #f)) (equal? source (json:ref receipt 'source #f))
                     (equal? recipe (json:ref receipt 'recipe #f)) (equal? step (json:ref receipt 'step #f))
                     (equal? sku (json:ref receipt 'part #f)) (positive? qty) (if final? (= qty left) (<= qty left)))
                "实耗或退换数量与配送回执不一致" ref)
      (hashtable-set! balances ref (- left qty))
      receipt)
    (define usage (make-eqv-hashtable))
    ;; A source scan and its consumption can be in different transactions.
    ;; The assigned worker is not necessarily the authenticated scanner.
    (define actions-by-request (make-hashtable string-hash string=?))
    (define confirmations (make-hashtable string-hash string=?))
    (define programs (make-eqv-hashtable))
    (define (record! table lot data)
      (let ([job (hashtable-ref owners lot #f)])
        (require! job "missing job for actual lot" lot)
        (hashtable-set! table job (cons data (hashtable-ref table job '())))))
    (define (crew-member pair t)
      (define id (car pair))
      (define pool (cdr pair))
      (define a (asset-of model id))
      (define place (asset-place a))
      (define path (place-path model place))
      (define machine? (equal? (asset-kind a) "machine"))
      (define run (and machine? (find (lambda (r) (member id (get r 'assets))) (get s 'runs))))
      (define plan (repair-plan f id))
      (define physical (ops-find site 'physicalAssets 'equipment id))
      (define cert (qualifications-at site id t pool))
      (require! (or physical cert) "missing dispatch identity" id)
      (json:make-object [resource id] [pool pool] [kind (asset-kind a)]
        [area (area-of site path)] [place place] [path path]
        [physical (and physical (get physical 'id))] [serial (and physical (get physical 'serial))]
        [employee (and cert (get cert 'person))] [certificate (and cert (get cert 'id))]))
    (define (observe r)
      (advance! (car r))
      (let* ([e (cadddr r)] [t (cadr r)] [id (cadr e)])
        (case (car e)
          [(lot) (hashtable-set! owners id (caddr e))]
          [(dispatched inspection-assigned)
           (let* ([machine (list-ref e 4)] [recipe (recipe-of model (list-ref e 10))]
                  [op (find (lambda (o) (equal? (operation-name o) (cadddr e))) (recipe-ops recipe))]
                  [control (operation-control op)]
                  [inspection? (eq? (car e) 'inspection-assigned)]
                  [confirmed? (and (not inspection?) control (equal? "confirmed" (get (get control 'strategy) 'mode)))]
                  [crew (map (lambda (p) (crew-member p t)) (dispatch-assignments model e))]
                  [role (lambda (kind) (or (find (lambda (r) (equal? (json:ref r 'kind #f) kind)) crew)
                                           (json:make-object)))]
                  [m (role "machine")] [w (role "skill")] [token (caddr e)])
             (let ([a (json:make-object [token token] [dispatch_ms t] [start_ms (and (not confirmed?) t)]
                        [end_ms #f] [crew crew] [inspection_only inspection?] [consume_at (operation-consume-at op)]
                        [release revision] [version (factory-version model)]
                        [lots (list id)] [qty (list-ref e 6)] [step (cadddr e)] [recipe (list-ref e 10)]
                        [machine machine] [physical (json:ref m 'physical #f)] [serial (json:ref m 'serial #f)]
                        [area (json:ref m 'area #f)] [place (json:ref m 'place #f)] [path (json:ref m 'path '())]
                        [employee (json:ref w 'employee #f)] [certificate (json:ref w 'certificate #f)]
                        [employee_area (json:ref w 'area #f)] [employee_place (json:ref w 'place #f)]
                        [employee_path (json:ref w 'path '())]
                        [fixture (list-ref e 8)] [tool (list-ref e 9)]
                        [outcome (if confirmed? "dispatched" "active")])])
               (when (and control (assq 'stationStandard control))
                 (json:set! a 'station_standard (object (get control 'stationStandard))))
               (when (operation-kit op) (json:set! a 'kit_standard (object (operation-kit op))))
               (when (operation-first op) (json:set! a 'first_standard (get (operation-first op) 'id)))
               (hashtable-set! by-token token a)
               (record! actuals id a)))]
          [(kit-movement)
           (apply (lambda (job recipe step standard kind point source sku qty employee ref prior reason)
                    (require! (equal? job (hashtable-ref owners id #f)) "配送工单与在制批不符")
                    (let ([m (json:make-object [seq (car r)] [time_ms t] [wip id] [recipe recipe] [step step]
                               [standard standard] [action kind] [point point] [source source] [part sku]
                               [qty qty] [unit (part-unit (product model sku))] [employee employee]
                               [reference ref] [previous prior] [reason reason] [release revision] [version (factory-version model)])])
                      (cond [(equal? kind "delivered")
                             (require! (not (hashtable-contains? deliveries ref)) "重复的送达凭据" ref)
                             (hashtable-set! deliveries ref m) (hashtable-set! balances ref qty)]
                            [(and (member kind '("returned" "exchanged-out")) (hashtable-contains? deliveries prior))
                             (debit! prior id source sku recipe step qty #t)])
                      (record! movements id m))) (cddr e))]
          [(first-corrected)
           (let ([a (hashtable-ref by-token (caddr e) #f)])
             (json:set! a 'correction (json:make-object [seq (car r)] [time_ms t] [actor (cadddr e)]
                                    [reason (list-ref e 4)] [reference (list-ref e 5)])))]
          [(wip-checked processed moved-next)
           (let* ([a (hashtable-ref by-token (caddr e) #f)]
                  [base (json:make-object [seq (car r)] [time_ms t] [lot id])]
                  [record (case (car e)
                            [(processed) (json:extend-object base [phase "pending"])]
                            [(moved-next) (json:extend-object base [phase "received"] [actor (cadddr e)]
                                            [reference (list-ref e 4)] [code (and (= 7 (length e)) (list-ref e 5))]
                                            [qty (and (= 7 (length e)) (list-ref e 6))])]
                            [else (json:extend-object base [phase (cadddr e)] [code (list-ref e 4)]
                                    [qty (list-ref e 5)] [actor (list-ref e 6)] [reference (list-ref e 7)])])])
             (json:set! a 'wip_checks (append (json:ref a 'wip_checks '()) (list record))))]
          [(material-scanned input-confirmed)
           (let* ([action (hashtable-ref actions-by-request (caddr r) #f)]
                  [ref (list-ref e 6)] [worker (list-ref e 5)]
                  [proof (json:make-object [seq (car r)] [time_ms t] [token id] [wip (caddr e)]
                           [source (cadddr e)] [qty (list-ref e 4)] [reference ref] [worker worker]
                           [actor (if action (list-ref action 8) worker)] [operation (and action (list-ref action 4))])]
                  [a (hashtable-ref by-token id #f)])
             (require! (and a (or (not action) (eqv? (caddr action) id))) "核对来源与派工不符" ref)
             (hashtable-set! confirmations ref proof)
             (json:set! a 'input_confirmations (append (json:ref a 'input_confirmations '()) (list proof))))]
          [(operation-applied inspection-expanded)
           (let* ([a (hashtable-ref by-token (caddr e) #f)] [base (json:make-object [seq (car r)] [time_ms t])])
             (if (eq? 'operation-applied (car e))
                 (json:set! a 'actions
                   (append (json:ref a 'actions '())
                     (list (json:extend-object base [application (list-ref e 3)] [operation (list-ref e 4)]
                             [revision (list-ref e 5)] [from (list-ref e 6)] [to (list-ref e 7)]
                             [actor (list-ref e 8)] [event (list-ref e 9)]
                             [requirements (list-head (list-tail e 11) (list-ref e 10))]
                             [guards (list-tail e (+ 11 (list-ref e 10)))]))))
                 (json:set! a 'escalation
                   (json:extend-object base [rule (list-ref e 3)] [revision (list-ref e 4)]
                     [reference (list-ref e 5)] [required (list-ref e 6)]))))]
          [(prove-program device-program)
           (let* ([token (list-ref e 3)] [a (hashtable-ref by-token token #f)]
                  [p (hashtable-ref programs token #f)])
             (require! (and a p (equal? (get p 'machine) (json:ref a 'machine #f))
                            (= (car r) (get p 'seq))) "程序回读与派工记录不符")
             (json:set! a 'program
               (json:make-object [source (get p 'source)] [code (get p 'code)] [revision (get p 'revision)]
                 [reference (get p 'reference)] [digest (get p 'digest)] [verified_ms t]
                 [settings (map object (get p 'settings))] [start_ref #f] [completion_ref #f])))]
          [(device-frame-v2)
           (let* ([a (hashtable-ref by-token id #f)] [phase (list-ref e 5)] [p (json:ref a 'program #f)])
             (json:set! a 'device_phase phase)
             (when (member phase '("start" "complete"))
               (let ([start? (equal? phase "start")])
                 (json:set! a (if start? 'start_ms 'device_end_ms) t)
                 (json:set! a 'piece (list-ref e 6))
                 (when start? (json:set! a 'outcome "active"))
                 (when p (json:set! p (if start? 'start_ref 'completion_ref) (list-ref e 13))))))]
          [(device-idle)
           (json:set! (hashtable-ref by-token (caddr e) #f) 'device_phase "cancelled")]
          [(inspection-required)
           (json:set! (hashtable-ref by-token id #f) 'outcome "inspecting")]
          [(reconciled)
           (let ([a (hashtable-ref by-token id #f)])
             (json:set! a 'reconciled_ms t)
             (json:set! a 'reconciliation (caddr e))
             (json:set! a 'outcome (if (equal? (caddr e) "failed") "pending" "active")))]
          [(accepted started uncertain suspended)
           (let ([a (hashtable-ref by-token id #f)])
             (json:set! a 'outcome (if (eq? (car e) 'started) "active" (symbol->string (car e))))
             (when (eq? (car e) 'accepted) (json:set! a 'accepted_ms t))
             (when (and (eq? (car e) 'started) (not (json:ref a 'start_ms #f)))
               (if (equal? "queued" (json:ref a 'device_phase #f))
                   (begin (json:set! a 'permitted_ms t) (json:set! a 'outcome "permitted"))
                   (json:set! a 'start_ms t))))]
          [(loaded)
           (let* ([a (hashtable-ref by-token id #f)] [lots (json:ref a 'lots '())])
             ;; One resource interval can belong to several jobs. Keep the
             ;; physical token shared and retain each member's own process.
             (when (= 7 (length e))
               (let* ([lot (caddr e)] [job (list-ref e 4)] [prior (json:ref a 'members '())]
                      [member (json:make-object [lot lot] [qty (cadddr e)] [job job]
                                [recipe (list-ref e 5)] [step (list-ref e 6)])])
                 (require! (equal? job (hashtable-ref owners lot #f)) "batch member owner mismatch" lot)
                 (unless (or (equal? job (hashtable-ref owners (car lots) #f))
                             (exists (lambda (x) (equal? job (json:ref x 'job #f))) prior))
                   (record! actuals lot a))
                 (json:set! a 'members (append prior (list member)))))
             (unless (member (caddr e) lots) (json:set! a 'lots (append lots (list (caddr e))))))]
          [(reported interrupted rejected)
           (let* ([token (if (eq? (car e) 'rejected) (caddr e) id)]
                  [a (hashtable-ref by-token token #f)])
             (require! (and a (not (json:ref a 'end_ms #f))) "unknown or repeated job actual" token)
             (json:set! a 'end_ms t)
             (json:set! a 'outcome (symbol->string (car e)))
             (when (eq? (car e) 'reported)
               (json:set! a 'good (caddr e)) (json:set! a 'rework (cadddr e))
               (json:set! a 'scrap (list-ref e 4))))]
          [(installed removed unit-scrapped)
           (let* ([unit (find-row (get s 'units) id)] [owner (get unit 'lot)]
                  [lot (if (eq? 'unit-scrapped (car e)) (caddr e) (list-ref e 4))]
                  [stock (find (lambda (b) (equal? lot (get b 'lot))) (get s 'stock))]
                  [item (product model (get stock 'sku))])
             (let ([actual (json:make-object [seq (car r)] [time_ms t] [action (symbol->string (car e))]
                            [release revision] [version (factory-version model)] [serial id]
                            [lot lot] [part (part-id item)] [unit (part-unit item)] [qty 1])])
               (when (and (eq? 'unit-scrapped (car e)) (assq 'scrap_case unit))
                 (require! (equal? (list-ref e 4) (get unit 'scrap_reference)) "报废库存与独立复核凭据不一致" id)
                 (json:set! actual 'case_id (get unit 'scrap_case))
                 (json:set! actual 'actor (cadddr e)) (json:set! actual 'reference (list-ref e 4)))
               (record! materials owner actual)))]
          [(consumed consumption-reversed received)
           ;; Issue is legal only from the bound default bin. Receipts
           ;; carry their own destination. Never use today's lot location.
           (let* ([input? (not (eq? (car e) 'received))] [v (if input? (cddr e) (cdr e))]
                  [item (product model (cadr v))]
                  [bin (if input? (part-bin item) (list-ref e 4))]
                  [path (place-path model bin)])
             (let ([entry (json:make-object [seq (car r)] [time_ms t] [action (symbol->string (car e))]
                            [release revision] [version (factory-version model)]
                            [area (area-of site path)] [bin bin] [path path]
                            [lot (car v)] [part (cadr v)] [unit (part-unit item)] [qty (caddr v)])])
               (record! materials id
                 (if (eq? 'consumed (car e))
                     (let ([u (hashtable-ref usage (car r) #f)])
                       (require! (and u (equal? (get u 'wip) id) (get u 'token)) "实耗与工序记录不匹配")
                       (when (assq 'allocated_sites u) (json:set! entry 'allocated_sites (get u 'allocated_sites)))
                       (when (assq 'selection u) (json:set! entry 'selection (get u 'selection)))
                       (when (get u 'delivery)
                         (json:set! entry 'delivery
                           (debit! (get u 'delivery) id (caddr e) (cadddr e) (get u 'recipe) (get u 'step) (list-ref e 4) #f)))
                       (when (member (get u 'timing) '("scan" "manual"))
                         (let ([proof (hashtable-ref confirmations (get u 'reference) #f)])
                           (require! (and proof (equal? (json:ref proof 'source #f) (car v))
                                          (equal? (json:ref proof 'wip #f) id)
                                          (eqv? (json:ref proof 'token #f) (get u 'token))
                                          (eqv? (json:ref proof 'qty #f) (caddr v))) "实耗来源与核对凭据不符" id)
                           (json:set! entry 'confirmation proof)))
                       (json:extend-object entry [wip id] [uid (get u 'uid)] [recipe (get u 'recipe)]
                         [step (get u 'step)] [token (get u 'token)] [timing (get u 'timing)]
                         [reference (get u 'reference)])) entry))))])))
    (and org
      (let ([report (operations-status f s)])
        (for-each (lambda (u) (hashtable-set! usage (get u 'seq) u)) (get s 'usage))
        (for-each (lambda (p) (when (assq 'settings p) (hashtable-set! programs (get p 'token) p))) (get s 'proofs))
        (for-each (lambda (r)
                    (when (eq? 'operation-applied (car (cadddr r)))
                      (hashtable-set! actions-by-request (caddr r) (cadddr r)))) history)
        (for-each observe history)
        (for-each
          (lambda (j)
            (let* ([id (json:ref j 'id #f)]
                   [belongs? (lambda (x) (equal? id (json:ref x 'job #f)))])
              (json:set! j 'measurements (filter belongs? (json:ref report 'measurements '())))
              (json:set! j 'decisions (filter belongs? (json:ref report 'decisions '())))
              (json:set! j 'resource_actuals (reverse (hashtable-ref actuals id '())))
              (when (hashtable-contains? movements id)
                (json:set! j 'kit_movements (reverse (hashtable-ref movements id '()))))
              (json:set! j 'material_actuals (reverse (hashtable-ref materials id '())))
              (when (fulfillment-policy f)
                (let* ([flow (json:ref report 'fulfillment #f)]
                       [sources (map (lambda (m) (json:ref m 'lot #f)) (hashtable-ref materials id '()))]
                       [mine (lambda (key) (filter belongs? (json:ref flow key '())))]
                       [source-rows (lambda (key field)
                                      (filter (lambda (x) (member (json:ref x field #f) sources)) (json:ref flow key '())))])
                  (json:set! j 'fulfillment
                    (json:make-object [standard (json:ref flow 'standard #f)]
                      [outside (mine 'outside)]
                      [outside_qty (length (filter (lambda (r) (not (json:ref r 'receipt #f))) (mine 'outside)))]
                      [admissions (mine 'admissions)] [incoming (source-rows 'incoming 'id)]
                      [rework (mine 'rework)] [receipts (mine 'receipts)]
                      [balances (source-rows 'balances 'lot)] [reconciliations (mine 'reconciliations)]))))))
          (json:ref report 'jobs '()))
        report))))
