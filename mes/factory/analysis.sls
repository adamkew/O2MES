(library (mes factory analysis)
  (export factory-status factory-result factory-result-at factory-ir-info)
  (import (mes factory unit-history) (mes factory actions) (mes factory inspection) (only (mes factory pieces) pending-slots) (only (mes factory selection) pending-batches) (mes factory constraints) (only (mes factory resources) visit-id pending-releases) (mes factory activity) (mes factory scene) (chezscheme) (mes factory mom states) (mes behavior) (swish json) (mes journal) (mes protocol) (mes representation)
          (mes factory model) (mes factory inventory) (mes factory flow) (mes factory domain)
          (mes factory verification) (mes factory operations) (mes factory operations-report)
          (mes factory execution-report) (only (mes factory evolution) read-windows replay-factory-prefix)
          (only (mes factory manifest) factory-manifest))

  (define (factory-ir-info f)
    (define (serialize row)
      (let ([obj (json:make-object)])
        (for-each (lambda (entry)
                    (let ([k (car entry)] [v (cdr entry)])
                      (json:set! obj k
                        (case k
                          [(outsideProcess gearTrain continuity fixedYield selection manufacturingUnit kitStandard firstStandard stationStandard application qualityRule predicate guard program device semantic control strategy standard policy recheck) (and v (serialize v))]
                          [(files meshes pins sites terms captions outcomes deadlines transitions inputs effects arguments rules tests hooks stages feeds settings candidates specifications standards alternatives) (map serialize v)]
                          [(waitLimits) (map (lambda (w) (select w '(target maxMs policy))) v)]
                          [else v]))))
                  row)
        obj))
    (map serialize (factory-ir f)))

  ;; Re-derive the evidence from committed dispatches. Do not insert
  ;; synthetic events into the stream or change existing token identities.
  (define (verify-history f history model-at s)
    (define checked 0)
    (define evidence '())
    (for-each
      (lambda (r)
        (let ([e (cadddr r)])
          (when (memq (car e) '(dispatched attached inspection-assigned))
            (set! checked (+ 1 checked))
            (when (verify-dispatch (model-at (car r)) e)
              (set! evidence
                (cons (json:make-object [seq (car r)] [time_ms (cadr r)]
                        [lot (cadr e)] [token (caddr e)] [op (cadddr e)]
                        [machine (list-ref e 4)] [worker (list-ref e 7)] [recipe (list-ref e 10)])
                      evidence))))))
      history)
    (let ([verified (json:make-object [checked checked] [bound (length evidence)] [evidence (reverse evidence)]
                      [quality (verify-quality-history f (map cadddr history) model-at)])])
      (when (pair? (factory-apps f))
        (json:set! verified 'documents (verify-document-history (get s 'documents) history model-at)))
      (when (case-policy f)
        (json:set! verified 'reviews (verify-review-history (get s 'cases) history model-at)))
      verified))

  (define (select x keys)
    (let ([obj (json:make-object)])
      (for-each (lambda (key)
                  (let ([v (get x key)]) (json:set! obj key (if (symbol? v) (symbol->string v) v))))
                keys)
      obj))

  (define (base-status f s mode)
    (define (order o)
      (json:extend-object (select o (if (assq 'version o) '(id sku qty priority start due closed good version release)
                                      '(id sku qty priority start due closed good)))
        [opening (and (assq 'external o) (select o '(external entry source evidence)))]
        [short (and (assq 'short o) (get o 'short))]
        [short_reason (and (assq 'short_reason o) (get o 'short_reason))]
        [late_ms (max 0 (- (or (get o 'closed) (get s 'time)) (get o 'due)))]))
    (define (lot x)
      (define op (op-of f x))
      (define missing
        (if (get x 'picked) '()
            (kit-shortages f (get s 'stock) (operation-product f x) (get x 'qty) (get x 'order))))
      (json:extend-object (select x (append '(id sku order qty phase recipe reason remaining)
                                             (filter (lambda (key) (assq key x)) '(carrier separated))))
        [step (operation-name op)] [uid (and (not (equal? "" (lot-uid x))) (lot-uid x))]
        [material_ids (lot-labels x)] [exit_token (and (eq? 'processed (get x 'phase)) (get x 'exit-token))]
        [quality_references (cond [(assq 'warehouse_quality x) => cdr] [else '()])]
        [charged (if (assq 'charged x) (map cadr (get x 'charged)) '())]
        [step_index (get x 'index)]
        [kit_standard (and (operation-kit op) (select (operation-kit op) '(id point exchange)))]
        [returning (and (assq 'returning x) #t)]
        [first_standard (and (operation-first op) (get (operation-first op) 'id))]
        [rejection (and (assq 'rejection x) (get x 'rejection))]
        [components (apply append (map (lambda (ps) (apply append (map (lambda (p)
                        (if (assq 'components p) (get p 'components) '())) ps))) (get x 'pieces)))]
        [remaining_inputs (if (eq? (get x 'picked) 'consumed) '()
                            (map (lambda (b) (json:make-object [part (car b)] [qty (* (cdr b) (get x 'qty))]
                                   [timing (feed-timing op (car b))])) (part-bom (operation-product f x))))]
        [constraints (map (lambda (e) (select e '(source target at_us proof policy due_us machine status))) (carried x))]
        [required_machine (inherited-machine x op)] [trial (get x 'trial)]
        [remaining_steps (- (length (recipe-ops (recipe-of f (get x 'recipe)))) (get x 'index))]
        [choice (operation-choice-policy op)] [batch (operation-batch op)]
        [rework_left (remaining-rework op x)]
        [detail (if (equal? (get x 'reason) "") "" (get x 'detail))]
        [missing (map (lambda (p) (json:make-object [sku (car p)] [qty (cdr p)])) missing)]
        [selection (let ([spec (operation-selection op)])
                     (and spec (json:make-object [id (get spec 'id)] [revision (get spec 'revision)]
                       [parts (map (lambda (t) (get t 'part)) (get spec 'terms))]
                       [reference (and (pair? (get x 'picked)) (get (car (get x 'picked)) 'selection))])))]
        [issued (cond [(pair? (get x 'picked)) "staged"] [(get x 'picked) "consumed"] [else "no"])]))
    (define (run x)
      (define lot (lot-of s (car (get x 'members))))
      (define op (op-of f lot))
      (define program (operation-program op))
      (define app (run-application x))
      (define control (get x 'control))
      (define (option a)
        (define (input i)
          (let ([local (and (assq 'captions a) (ops-find a 'captions 'id (get i 'id)))])
            (select (if local (put i 'label (get local 'label)) i) '(id label type))))
        (json:extend-object (select a '(id label instruction revision from to event))
          [inputs (map input (get a 'inputs))]))
      (define (inspection)
        (let ([p (inspection-progress control (get lot 'qty)
                   (filter (lambda (m) (= (get m 'token) (get x 'token))) (get s 'measurements)))])
          (json:extend-object (select p '(sampling required measured failed remaining blocked rule revision expanded_by))
            [remaining_checks (map (lambda (v) (select v '(characteristic pieces))) (get p 'remaining_checks))])))
      (define (visit-info id)
        (let* ([key (visit-id x id)] [visit (activity-ref (get s 'activity) 'visits key)])
          (and visit (json:extend-object (select visit '(lot ordinal required done))
            [id key] [active_units (map car (filter (lambda (u) (not (equal? "end" (cdr u))))
                                                    (get visit 'units)))]))))
      (json:extend-object (select x '(token members assets start finish boundary state previous deadline machine worker remaining cause))
        [station_standard (and control (assq 'stationStandard control)
                              (select (get control 'stationStandard) '(id digest)))]
        [application (and app
                       (let-values ([(ready blocked) (partition (lambda (a) (null? (get a 'blocked_by)))
                                                                (action-choices f s x))])
                         (json:extend-object (select app '(id role commands))
                           [actions (map option ready)]
                           [blocked (map (lambda (a) (select a '(id label blocked_by))) blocked)])))]
        [inspection (and control (get control 'standard) (equal? (get x 'state) "inspecting") (inspection))]
        [visits (if (and (assq 'tracked x) (get x 'tracked)) (filter values (map visit-info (get x 'members))) '())]
        [needs_uid (and (operation-identity op) (equal? "" (get lot 'uid)) (operation-identity op))]
        [pending_batches (map (lambda (b) (select b '(sku qty))) (pending-batches lot))]
        [pending_inputs (map (lambda (v) (select v '(slot sku station source))) (pending-slots f lot))]
        [needs_program (and program (not (assq 'program-ref x))
                        (json:extend-object (select program '(code revision))
                          [digest (get program 'digest)] [device_required (or (get x 'device_controlled) (and (operation-device op) #t))]
                          [settings (map (lambda (v) (select v '(id lower upper unit))) (get program 'settings))]))]
        [phase (attempt-phase x)] [epoch (get x 'epoch)] [independent (get x 'independent)]
        [device_controlled (get x 'device_controlled)]
        [awaiting_release (and (assq 'signal x) (get x 'signal))]
        [visit (and (assq 'visit x) (get x 'visit))]
        [equipment_state (and (member (get x 'machine) (get x 'assets)) (not (equal? "" (get x 'machine)))
                              (machine-state x (assoc (get x 'machine) (get s 'offline))))]
        [settleable (settleable? f s x)]
        [qty (count-qty (map (lambda (id) (lot-of s id)) (get x 'members)))]
        [step (operation-name (op-of f (lot-of s (car (get x 'members)))))]))
    (attach-execution f s (json:extend-object (select s '(seq scrap reworked serial recalls))
      [ok #t] [mode (symbol->string mode)] [time_ms (get s 'time)] [name (factory-name f)]
      [fulfilled (and (pair? (get s 'orders)) (null? (get s 'lots))
                      ;; Each root job owns a delivery commitment. Makeup
                      ;; receipts cover the deficit once, without changing
                      ;; original completed quantities or serial history.
                      (for-all (lambda (o)
                                 (and (get o 'closed)
                                   (if (factory-operational? f)
                                       (let ([j (find-row (get s 'jobs) (get o 'id))])
                                         (or (assq 'makeup_for j)
                                             (zero? (get (job-delivery s j) 'uncovered_qty))))
                                       (and (= (get o 'good) (get o 'qty))
                                            (not (exists (lambda (u) (and (get u 'scrapped)
                                                        (equal? (get u 'order) (get o 'id)))) (get s 'units)))))))
                               (get s 'orders))
                      (not (exists (lambda (b) (and (get b 'held) (positive? (get b 'qty))
                               (or (equal? "finish" (part-kind (product f (get b 'sku))))
                                   (and (factory-operational? f) (not (equal? "" (get b 'owner)))
                                        (equal? (get b 'sku) (get (order-of s (get b 'owner)) 'sku))))))
                           (get s 'stock))))]
      [device_bindings (map (lambda (p) (json:make-object [machine (car p)] [serial (cdr p)]))
                            (get s 'devices))]
      [device_cycles (map (lambda (x) (select x (map car x))) (reverse (get s 'cycles)))]
      [pending_releases (map (lambda (p) (json:make-object [machine (car p)] [token (get (cdr p) 'owner)]))
                             (pending-releases s))]
      [activity (let ([stats (activity-stats (get s 'activity))]) (select stats (map car stats)))]
      [scene (scene-state f s)]
      [tasks (map task-info (factory-tasks f s))]
      [orders (map order (get s 'orders))] [wip (map (lambda (x) (unit-wip-info x (lot x))) (get s 'lots))]
      [runs (map run (get s 'runs))]
      [offline (map (lambda (p) (list (car p) (symbol->string (cdr p)))) (get s 'offline))]
      [stock (map (lambda (b)
                    (let ([entry (select b '(lot sku owner qty held quality))])
                      (json:set! entry 'held (or (get b 'held) (get b 'assurance-held)))
                      (when (assq 'expires b)
                        (json:set! entry 'expires (get b 'expires))
                        (json:set! entry 'expired (and (assq 'expired b) (get b 'expired))))
                      (when (assq 'sites b)
                        (let ([used (assoc (get b 'lot) (get s 'allocations))])
                          (json:set! entry 'unconsumed_sites (list-tail (get b 'sites) (if used (cdr used) 0)))))
                      (when (factory-operational? f) (json:set! entry 'bin (location-of f b)))
                      entry)) (get s 'stock))])))

  ;; A source lot can span jobs. Keep the case identity and shared decisions,
  ;; but never report another job's serial readings as this job's actuals.
  (define (case-for-job execution id c)
    (define (ref x k) (json:ref x k #f))
    (define serials (map (lambda (u) (ref u 'id))
                      (filter (lambda (u) (equal? id (ref u 'order))) (ref execution 'units))))
    (define (mine? sn) (or (equal? sn "-") (member sn serials)))
    (define (select key field) (filter (lambda (x) (mine? (ref x field))) (ref c key)))
    (if (null? (cdr (ref c 'jobs))) c
        (json:extend-object (hashtable-copy c #t) [serials (filter mine? (ref c 'serials))] [items (select 'items 'id)]
          [impact (select 'impact 'id)] [pending_checks (filter mine? (ref c 'pending_checks))]
          [tasks (select 'tasks 'serial)] [case_log (select 'case_log 'serial)])))
  (define (attach-operations status report)
    (when report
      (json:set! status 'operations report)
      (let ([execution (json:ref status 'execution #f)])
        (when execution
          (let ([cases (filter (lambda (c) (json:ref c 'standard #f)) (json:ref execution 'cases '()))])
            (unless (null? cases)
              (for-each (lambda (j)
                          (let ([mine (filter (lambda (c) (member (json:ref j 'id #f) (json:ref c 'jobs '()))) cases)])
                            (unless (null? mine)
                              (json:set! j 'quality_cases (map (lambda (c) (case-for-job execution (json:ref j 'id #f) c)) mine)))))
                        (json:ref report 'jobs '()))))
          (for-each (lambda (key)
                      (let ([xs (json:ref execution key '())])
                        (unless (null? xs)
                          (for-each (lambda (j)
                                      (json:set! j key (filter (lambda (x) (equal? (json:ref x 'job #f)
                                                                                   (json:ref j 'id #f))) xs)))
                                    (json:ref report 'jobs '()))))) '(proofs workflows documents)))))
    status)
  (define (factory-status f s mode)
    (attach-operations (base-status f s mode) (operations-status f s)))

  (define (events-of batches)
    (define (expand first time id cmd events)
      (let loop ([seq first] [xs events] [out '()])
        (if (null? xs) (reverse out)
            (loop (+ seq 1) (cdr xs) (cons (list seq time id (car xs)) out)))))
    (apply append (map (lambda (b) (apply expand b)) batches)))
  (define (table) (make-hashtable string-hash string=?))
  (define (amount h k) (hashtable-ref h k 0))
  (define (add! h k n) (hashtable-set! h k (+ n (amount h k))))

  ;; Independent material ledger. Include staged (issued, unconsumed) slices.
  ;; Also reconcile actual inputs with the BOM for every consumed WIP unit,
  ;; scrapped part and receipt. Splitting and rework create no new inputs.
  (define (audit f s events model-at)
    (define source (table))
    (define used (table))
    (define required (table))
    (define inputs (table))
    (define credited (table))
    (define approvals (table))
    (define available (table))
    (define seq 0)
    (define prior-event #f)
    (define (produced model sku qty)
      (for-each (lambda (p) (add! required (car p) (* (cdr p) qty))) (part-bom (product model sku))))
    (for-each (lambda (x) (add! source (cadr x) (cadddr x))) (stocks f))
    (for-each
      (lambda (e)
        (set! seq (+ seq 1))
        (case (car e)
          [(adjusted) (add! source (cadr e) (caddr e))]
          [(installed) (add! used (list-ref e 4) 1)]
          [(unit-scrapped) (add! used (caddr e) 1)]
          [(supplied received material-received)
           (add! source (cadr e) (cadddr e))
           (when (eq? 'received (car e)) (produced (model-at seq) (caddr e) (cadddr e)))]
          [(material-returned) (add! source (cadr e) (- (caddr e)))]
          [(rework-consumed)
           (let ([r (find-row (get s 'rework-inputs) (cadr e))])
             (require! (and prior-event (eq? (car prior-event) 'consumed)
                            (equal? (cadr prior-event) (get r 'wip))
                            (equal? (caddr prior-event) (get r 'source))
                            (= (list-ref prior-event 4) (list-ref e 3))) "返工实耗缺少对应物理用料")
             (add! required (get r 'part) (list-ref e 3)))]
          ;; Opening WIP reduces this period's BOM obligation. Actual inputs,
          ;; supplier stock and consumption genealogy stay untouched.
          [(wip-adopted) (produced (model-at seq) (list-ref e 3) (- (list-ref e 6)))]
          [(scrapped) (produced (model-at seq) (caddr e) (cadddr e))]
          [(scrap-scope)
           ;; A partial build owes only the inputs of its completed issues.
           (for-each (lambda (n used)
                       (add! required (car n) (- used (* (list-ref e 4) (cdr n)))))
                     (part-bom (product (model-at seq) (caddr e))) (list-tail e 5))]
          [(substitution-approved)
           (require! (member (list 'substitute (caddr e) (list-ref e 4) (list-ref e 6))
                             (substitutions (model-at seq))) "missing substitution in released model")
           (hashtable-set! approvals (cadr e) e)]
          [(returned) (hashtable-delete! approvals (cadr e))]
          [(consumption-reversed)
           (let ([lot (caddr e)] [sku (cadddr e)] [n (list-ref e 4)])
             (require! (<= 1 n (amount used lot)) "invalid consumption reversal" lot)
             (add! used lot (- n)) (add! inputs sku (- n)) (add! credited sku (- n)))]
          [(consumed)
           (let* ([id (cadr e)] [lot (caddr e)] [actual (cadddr e)] [qty (list-ref e 4)]
                  [permit (hashtable-ref approvals id #f)])
             (add! used lot qty)
             (add! inputs actual qty)
             ;; The physical ledger keeps the replacement SKU. Only the
             ;; approved lot and quantity can discharge this BOM line.
             (if (and permit (equal? lot (cadddr permit)))
                 (begin
                   (require! (and (equal? actual (list-ref permit 4)) (= qty (list-ref permit 5)))
                             "substitution approval does not match actual consumption" id)
                   (add! credited (caddr permit) qty)
                   (hashtable-delete! approvals id))
                 (add! credited actual qty)))])
        (set! prior-event e)) events)
    (for-each (lambda (r)
                (unless (equal? (get r 'source) "-")
                  (add! used (get r 'source) (- (get r 'qty) (get r 'consumed) (get r 'returned)))))
              (get s 'rework-inputs))
    (for-each (lambda (x)
                (let ([kit (get x 'picked)])
                  (when (pair? kit) (for-each (lambda (b) (add! used (get b 'lot) (get b 'qty))) kit))
                  (cond [(assq 'charged x)
                         (for-each (lambda (n)
                                     (add! required (car n) (* (get x 'qty) (charged-per x (car n)))))
                                   (part-bom (product f (get x 'sku))))]
                        [(eq? kit 'consumed) (produced f (get x 'sku) (get x 'qty))]))) (get s 'lots))
    (for-each (lambda (b)
                (require! (>= (get b 'qty) 0) "negative on-hand inventory")
                (add! available (get b 'lot) (get b 'qty))) (get s 'stock))
    (for-each
      (lambda (h)
        (vector-for-each
          (lambda (id)
            (require! (= (amount source id) (+ (amount used id) (amount available id)))
                      "lot ledger does not balance" id)) (hashtable-keys h)))
      (list source used available))
    (map (lambda (p)
           (let ([id (part-id p)])
             (require! (= (amount credited id) (amount required id)) "consumption violates BOM" id)
             (json:make-object [sku id] [consumed (amount inputs id)]
                               [stock (balance (get s 'stock) id)])))
         (parts f)))

  ;; Queue time is measured in lot-ms, summed across simultaneously waiting
  ;; lots. Resource utilization counts each actual occupied interval only once.
  (define (metrics f s history)
    (define busy (table))
    (define waiting (table))
    (define queues (table))
    ;; Dispatch tokens are integers and repair identifiers are strings.
    (define work (make-hashtable equal-hash equal?))
    (define retained (make-eqv-hashtable))
    (define (end-wait id time)
      (let ([prev (hashtable-ref waiting id #f)])
        (when prev
          (add! queues (car prev) (- time (cdr prev)))
          (hashtable-delete! waiting id))))
    (define (end-work token time)
      (let ([x (hashtable-ref work token #f)])
        (for-each (lambda (id) (unless (equal? id "") (add! busy id (- time (car x))))) (cdr x))
        (hashtable-delete! work token)))
    (define (observe r)
      (let ([e (cadddr r)] [t (cadr r)])
        (case (car e)
          [(waiting)
           (end-wait (cadr e) t)
           (when (member (caddr e) '("busy" "offline" "shift" "qualification"))
             (hashtable-set! waiting (cadr e) (cons (cadddr e) t)))]
          [(split lot-withdrawn) (end-wait (cadr e) t)]
          [(loaded) (end-wait (caddr e) t)]
          [(dispatched attached inspection-assigned)
           (end-wait (cadr e) t)
           (hashtable-set! work (caddr e) (cons t (append (map (lambda (i) (list-ref e i)) '(4 7 8 9)) (list-tail e 11))))]
          [(release-pending)
           (let* ([token (cadr e)] [x (hashtable-ref work token #f)])
             (hashtable-set! retained token (cons (caddr e) (car x)))
             (hashtable-set! work token (cons (car x) (remove (caddr e) (cdr x)))))]
          [(release-confirmed)
           (let* ([token (cadr e)] [x (hashtable-ref work token #f)]
                  [late (hashtable-ref retained token #f)])
             (add! busy (caddr e) (- t (if late (cdr late) (car x))))
             (if late (hashtable-delete! retained token)
                 (hashtable-set! work token (cons (car x) (remove (caddr e) (cdr x))))))]
          [(transfer-loaded) (hashtable-set! work (cadr e) (list t (caddr e)))]
          [(transfer-unloaded) (end-work (cadr e) t)]
          [(repair-started) (hashtable-set! work (cadr e) (list t (cadddr e)))]
          [(repair-paused) (end-work (cadr e) (cadddr e))]
          [(reported interrupted repair-finished) (end-work (cadr e) t)]
          [(rejected) (end-work (caddr e) t)])))
    (define (by-load a b) (> (amount queues a) (amount queues b)))
    (for-each observe history)
    (vector-for-each (lambda (id)
                       (let ([x (hashtable-ref retained id #f)])
                         (add! busy (car x) (- (get s 'time) (cdr x))))) (hashtable-keys retained))
    (vector-for-each (lambda (id) (end-wait id (get s 'time))) (hashtable-keys waiting))
    (vector-for-each (lambda (id) (end-work id (get s 'time))) (hashtable-keys work))
    (let ([rank (sort by-load (sort string<? (vector->list (hashtable-keys queues))))])
      (json:make-object
        [queue_leader (and (pair? rank) (positive? (amount queues (car rank))) (car rank))]
        [queues (map (lambda (id) (json:make-object [pool id] [wait_ms (amount queues id)])) rank)]
        [resources (map (lambda (a)
                       (json:make-object [id (asset-id a)] [pool (asset-pool a)] [kind (asset-kind a)]
                         [busy_ms (amount busy (asset-id a))])) (assets f))])))

  ;; Trace only split ancestors here. Raw material consumption and join
  ;; edges have different semantics and stay in the full source graph.
  (define (device-lineage s events)
    (define parents (make-hashtable string-hash string=?))
    (define by-lot (make-hashtable string-hash string=?))
    (unless (null? (get s 'cycles))
      (for-each (lambda (e) (hashtable-set! parents (caddr e) (cadr e))) (rows 'split events))
      (for-each (lambda (c)
                  (let ([lot (get c 'lot)])
                    (hashtable-set! by-lot lot (cons c (hashtable-ref by-lot lot '())))))
                (get s 'cycles)))
    (lambda (id item)
      (let ([cs (hashtable-ref by-lot id '())])
        (when (or (pair? cs) (hashtable-contains? parents id))
          (json:set! item 'parent_lots
            (let loop ([key id] [xs '()])
              (let ([p (hashtable-ref parents key #f)])
                (if p (loop p (cons p xs)) xs))))
          (json:set! item 'device_tokens (map (lambda (c) (get c 'token)) cs))
          (let ([identified (find (lambda (c) (not (equal? (get c 'piece) "-"))) cs)])
            (when identified (json:set! item 'device_piece (get identified 'piece))))))
      item))

  (define (genealogy f s events with-device)
    ;; An operations job can deliver a batch of non-serialized components.
    ;; Do not invent serial numbers or confuse intermediate receipts with
    ;; the requested product.
    (define (delivery? e)
      (if (factory-operational? f)
          (equal? (caddr e) (get (order-of s (list-ref e 5)) 'sku))
          (exists (lambda (x) (equal? (caddr x) (cadr e))) (rows 'serialized events))))
    (define (trace x)
      (define id (cadr x))
      (define lots (related-lots (get s 'links) id #f))
      (define units (filter (lambda (u) (equal? id (get u 'lot))) (get s 'units)))
      (define (distinct xs) (fold-right (lambda (v out) (if (member v out) out (cons v out))) '() xs))
      (define current
        (if (exists (lambda (u) (> (get u 'revision) 1)) units)
            (distinct (apply append (map (lambda (u)
                         (append (map (lambda (p) (get p 'source)) (get u 'process_inputs))
                                 (apply append (map (lambda (p) (get p 'sources)) (get u 'parts))))) units)))
            (cdr lots)))
      (define (in? id) (member id lots))
      (define shared (map cadr (filter (lambda (e) (in? (caddr e))) (rows 'loaded events))))
      (define workflows (map cadr (filter (lambda (e) (in? (cadddr e))) (rows 'workflow-opened events))))
      (define (selected? e)
        (case (car e)
          [(dispatched attached inspection-assigned) (or (in? (cadr e)) (member (caddr e) shared))]
          [(batch-started) (member (cadr e) shared)]
          [(loaded) (in? (caddr e))]
          [(removed installed rechecked secondary-measured unit-scrapped) (exists (lambda (u) (equal? (get u 'id) (cadr e))) units)]
          [(workflow-opened workflow-advanced workflow-held workflow-routed workflow-delegated workflow-returned workflow-verified)
           (member (cadr e) workflows)]
          [(case-reviewed case-opened case-closed)
           (let ([c (find-row (get s 'cases) (cadr e))])
             (if (and (eq? 'case-reviewed (car e)) (not (equal? "-" (caddr e))))
                 (exists (lambda (u) (equal? (get u 'id) (caddr e))) units)
                 (or (exists in? (get c 'affected))
                     (exists (lambda (sn) (in? (get (find-row (get s 'units) sn) 'lot))) (get c 'serials)))))]
          [(outside-shipped outside-signed outside-received outside-documented outside-transferred kit-movement first-corrected wip-checked operation-applied inspection-expanded wip-adopted wip-running processed moved-next bind-unit fit-input verify-batch kit-selected kit-unselected selection-source carrier-loaded carrier-separated carrier-output carrier-scrapped carrier-rejected prove-program device-program inputs-consumed step-decided skipped reading quality-decision measured disposition inspected rejected corrected approved scrapped reworked) (in? (cadr e))]
          [else #f]))
      (let ([item (json:make-object [lot id] [order (list-ref x 5)] [sources current] [as_built_sources (cdr lots)]
                   [held (and (member id (get s 'recalls)) #t)]
                   [serials (map cadr (filter (lambda (e) (equal? (caddr e) id)) (rows 'serialized events)))]
                   [steps (map (lambda (e) (cons (symbol->string (car e)) (cdr e))) (filter selected? events))])])
        (with-device id item)
        (if (factory-operational? f)
            (json:extend-object item [qty (cadddr x)] [unit (part-unit (product f (caddr x)))])
            item)))
    (map trace (filter delivery? (rows 'received events))))

  ;; A job snapshot is the state at a committed request boundary, not a
  ;; selection of columns from today's job. Replay emits no device commands.
  (define (factory-result-at f db at)
    (require! (and (fixnum? at) (positive? at)) "无效的快照事务边界")
    (let-values ([(model state windows batches) (replay-factory-prefix f db at)])
      (render-result model state 'live (factory-manifest model) windows (events-of batches))))
  (define (factory-result f s mode db . bound)
    (render-result f s mode (journal-manifest db)
                   (and (eq? mode 'live) (assq 'release s) (if (pair? bound) (car bound) (read-windows db f)))
                   (events-of (journal-history db))))
  (define (render-result f s mode manifest windows history)
    (let ([events (map cadddr history)])
      (define (model-at seq)
        (if windows (caddr (find (lambda (w) (< (cadr w) seq)) windows)) f))
      (define with-device (device-lineage s events))
      (define status (base-status f s mode))
      (require! (= (length events) (get s 'seq)) "inconsistent projection")
      (json:set! status 'unit_executions (unit-history history model-at s))
      (unless (null? (get s 'cycles))
        (for-each (lambda (w) (with-device (json:ref w 'id #f) w)) (json:ref status 'wip '())))
      (json:extend-object (attach-operations status (operations-result f s history windows))
        [model (instance->json factory-schema (factory-datum f))]
        [manifest manifest] [ir (factory-ir-info f)]
        [verification (verify-history f history model-at s)]
        [materials (audit f s events model-at)] [performance (metrics f s history)]
        [trace (genealogy f s events with-device)] [events (map event-info history)]))))
