;; The closed-loop standard coordinates existing manufacturing reducers.
;; Approvals never stand in for measurements, consumption or warehouse counts.
(library (mes factory mom fulfillment)
  (export fulfillment-command incoming-plan admission-check! admission-gaps check-rework-complete!
          material-balances reconciliation-gaps fulfillment-report)
  (import (chezscheme) (swish json) (mes factory model) (mes factory flow)
          (mes factory resources) (mes factory inventory) (mes factory demand)
          (only (mes factory pieces) available-uid?)
          (only (mes factory evidence) register-evidence)
          (only (mes factory recovery) check-resources!)
          (only (mes factory mom states) gauge-current?)
          (mes factory assurance-state) (only (mes metamodel) valid-id?))

  (define (meaningful! x) (require! (and (valid-id? x) (not (equal? x "-"))) "须填写真实原因或凭据" x))
  (define (warehouse f s employee) (actor f s employee (get (factory-operations f) 'warehouse)))
  (define (planner f s employee)
    (require! (fulfillment-policy f) "未绑定制造闭环标准")
    (actor f s employee (get (fulfillment-policy f) 'planner)))
  (define (save s key r) (put s key (cons r (get s key))))
  (define (stock-change s id fn)
    (put s 'stock (map (lambda (b) (if (equal? id (get b 'lot)) (fn b) b)) (get s 'stock))))
  (define (incoming-plan f sku)
    (or (ops-find (factory-operations f) 'incomingPlans 'part sku) (error 'factory "物料没有来料检验计划" sku)))
  (define (receive-material f s id sku qty expiry supplier supplier-lot employee ref)
    (define plan (incoming-plan f sku))
    (let ([size (carrier-size f sku)])
      (when size
        (require! (and (eqv? size qty) (string? id) (<= (string-length id) 60) (not (memv #\: (string->list id))))
                  "整拼须按唯一载体号一次接收全部板位" sku)))
    (warehouse f s employee) (meaningful! supplier) (meaningful! supplier-lot)
    (require! (and (external-lot? id) (available-uid? s id) (fixnum? expiry)
                   (or (= expiry 0) (> expiry (get s 'time)))) "来料批号已占用或有效期不符" id)
    (let* ([stock (if (= expiry 0) (add-stock (get s 'stock) id sku "" qty)
                      (add-stock (get s 'stock) id sku "" qty expiry))]
           [r (row 'id id 'part sku 'qty qty 'returned 0 'supplier supplier 'supplier_lot supplier-lot
                   'revision (get plan 'revision) 'samples (get plan 'samples)
                   'state "pending" 'employee employee 'reference ref 'prior ref 'time_ms (get s 'time) 'readings '())]
           [next (stock-change (put (register-evidence s ref) 'stock stock) id (lambda (b) (put b 'quality "pending")))])
      (emit (save next 'incoming r) 'material-received id sku qty supplier supplier-lot employee ref expiry)))
  (define (inspect-material f s id sample feature value unit gauge employee ref)
    (define r (find-row (get s 'incoming) id))
    (define plan (incoming-plan f (get r 'part)))
    (define spec (ops-item plan 'checks feature))
    (actor f s employee (get plan 'inspector))
    (require! (and (equal? "pending" (get r 'state)) (eqv? (get plan 'revision) (get r 'revision))
                   (fixnum? sample) (<= 1 sample (get r 'samples)) (fixnum? value)
                   (<= -2147483648 value 2147483647) (equal? unit (get spec 'unit))
                   (equal? gauge (get spec 'gauge))
                   (or (equal? gauge "-") (and (gauge-current? f s gauge) (on-duty? f s gauge)
                                               (not (asset-issue-blocker s gauge))))
                   (not (exists (lambda (x) (and (= sample (get x 'sample)) (equal? feature (get x 'feature))))
                                (get r 'readings)))) "来料状态、样本、单位、量具或特性记录不符" id)
    (let* ([m (row 'seq (+ 1 (get s 'seq)) 'sample sample 'feature feature 'value value 'unit unit 'gauge gauge 'employee employee
                   'revision (get plan 'revision) 'lower (get spec 'lower) 'upper (get spec 'upper)
                   'reference ref 'time_ms (get s 'time) 'pass (<= (get spec 'lower) value (get spec 'upper)))]
           [next (change (register-evidence s ref) 'incoming (put r 'prior ref 'readings (append (get r 'readings) (list m))))])
      (emit next 'material-inspected id sample feature value unit gauge employee ref (get m 'pass))))
  (define (release-material f s id previous decision employee ref reason)
    (define r (find-row (get s 'incoming) id))
    (define plan (incoming-plan f (get r 'part)))
    (define readings (get r 'readings))
    (actor f s employee (get plan 'approver)) (meaningful! reason)
    (when (equal? decision "release")
      (require! (not (issue-blocker s 'source id #t)) "来料质量审理尚未批准执行放行" id))
    (require! (and (equal? "pending" (get r 'state)) (equal? previous (get r 'prior))
                   (eqv? (get plan 'revision) (get r 'revision))
                   (not (equal? employee (get r 'employee)))
                   (not (exists (lambda (m) (equal? employee (get m 'employee))) readings)))
              "来料已处置、最新凭据不符或放行人不独立" id)
    (require! (and (member decision '("release" "reject"))
                   (or (equal? decision "reject")
                       (and (= (length readings) (* (get r 'samples) (length (get plan 'checks))))
                            (for-all (lambda (m) (get m 'pass)) readings))))
              "放行需要全部抽样特性合格；不合格来料须拒收" id)
    (let* ([phase (if (equal? decision "release") "released" "rejected")]
           [next (stock-change (register-evidence s ref) id (lambda (b) (put b 'quality phase)))])
      (emit (change next 'incoming (put r 'state phase 'prior ref 'approval ref 'approver employee 'reason reason
                                       'released_ms (get s 'time) 'released_seq (+ 1 (get s 'seq))))
            'material-disposition id decision employee ref previous reason)))
  (define (return-material f s id qty employee ref reason)
    (define r (find-row (get s 'incoming) id))
    (warehouse f s employee) (meaningful! reason)
    (when (carrier-size f (get r 'part)) (require! (eqv? qty (get r 'qty)) "拒收载体须整拼退回"))
    (require! (and (equal? "rejected" (get r 'state)) (fixnum? qty)
                   (<= 1 qty (- (get r 'qty) (get r 'returned)))) "仅能退回拒收的剩余来料" id)
    (let* ([n (+ qty (get r 'returned))]
           [next (stock-change (register-evidence s ref) id (lambda (b) (put b 'qty (- (get b 'qty) qty))))])
      (emit (change next 'incoming (put r 'returned n 'prior ref 'returned_ms (get s 'time) 'returned_seq (+ 1 (get s 'seq))
                                       'state (if (= n (get r 'qty)) "returned" "rejected")))
            'material-returned id qty employee ref reason)))

  (define (admission-pin f s j)
    ;; Compare complete definitions, not a client-provided version label.
    (list (factory-datum f) j (get s 'recipes)))
  (define (admission-gaps f s id)
    (define j (find-row (get s 'jobs) id))
    (define needs (explode f (get j 'part) (get j 'qty)
                   (lambda (sku) (max 0 (- (free-stock (get s 'stock) sku "") (outstanding f s sku))))))
    (append (if (< (get s 'time) (get j 'earliest)) '("未到最早投放时间") '())
            (if (job-issue-blocker s id #t) '("工单质量审理未放行") '())
            (if (member id (get s 'cancelled)) '("工单已取消") '())
            (map (lambda (x) (format "~a 缺少已放行数量 ~a" (get x 'part) (get x 'net)))
                 (filter (lambda (x) (and (equal? "buy" (get x 'kind)) (positive? (get x 'net)))) needs))))
  (define (authorize-job f s id employee ref)
    (define j (find-row (get s 'jobs) id))
    (planner f s employee)
    (require! (not (ops-find s 'orders 'id id)) "工单已投放" id)
    (require! (null? (admission-gaps f s id)) "工单准入条件未满足" (admission-gaps f s id))
    (emit (save (register-evidence s ref) 'admissions
                 (row 'id ref 'job id 'employee employee 'reference ref 'time_ms (get s 'time)
                      'configuration (admission-pin f s j))) 'job-authorized id employee ref))
  (define (admission-check! f s id)
    (when (fulfillment-policy f)
      (let* ([j (find-row (get s 'jobs) id)] [a (find (lambda (a) (equal? id (get a 'job))) (get s 'admissions))])
        (require! (and a (equal? (get a 'configuration) (admission-pin f s j))) "工单缺少当前配置的准入批准" id)
        (require! (null? (admission-gaps f s id)) "投放时准入条件已变化" (admission-gaps f s id)))))

  (define (authorize-rework f s id source qty employee ref reason)
    (define lot (lot-of s id))
    (define op (op-of f lot))
    (define b (and (not (equal? source "-")) (ops-find s 'stock 'lot source)))
    (define policy (and b (find (lambda (p) (and (equal? (get p 'recipe) (get lot 'recipe))
                                                (equal? (get p 'step) (operation-name op))
                                                (equal? (get p 'part) (get b 'sku))))
                               (get (factory-operations f) 'reworkMaterials))))
    (planner f s employee) (meaningful! reason)
    (require! (and (eq? 'waiting (get lot 'phase)) (assq 'rework-review lot) (get lot 'rework-review)
                   (not (member id (get s 'recalls))) (not (member (get lot 'order) (get s 'holds)))
                   (fixnum? qty) (or (and (= qty 0) (equal? source "-"))
                                    (and policy (<= 1 qty (* (get lot 'qty) (get policy 'maximum))))))
              "须在返工复核节点按批准范围登记追加量，或明确无需追加" id)
    (let-values ([(stock slices) (if (= qty 0) (values (get s 'stock) '()) (take-released (get s 'stock) source qty))])
      (let* ([r (row 'id ref 'job (get lot 'order) 'wip id 'recipe (get lot 'recipe) 'step (operation-name op)
                      'source source 'part (if b (get b 'sku) "-") 'qty qty 'consumed 0 'returned 0
                      'slice (and (pair? slices) (car slices)) 'state (if (= qty 0) "waived" "reserved")
                      'employee employee 'reference ref 'prior ref 'reason reason 'time_ms (get s 'time))]
             [next (change (put (register-evidence s ref) 'stock stock) 'lots (put lot 'rework-review #f))])
        (emit (save next 'rework-inputs r) 'rework-authorized id source qty employee ref reason))))
  (define (deliver-rework f s id qty employee ref previous)
    (define r (find-row (get s 'rework-inputs) id))
    (define lot (lot-of s (get r 'wip)))
    (warehouse f s employee)
    (require! (and (equal? "reserved" (get r 'state)) (eqv? qty (get r 'qty)) (equal? previous (get r 'prior))
                   (eq? 'waiting (get lot 'phase)) (not (member (get r 'source) (get s 'recalls)))
                   (not (expired? (get r 'slice) (get s 'time)))) "返工配送状态、实点数量或来源不符" id)
    (let ([next (change (register-evidence s ref) 'rework-inputs (put r 'state "delivered" 'delivery ref 'prior ref))])
      (emit (emit next 'kit-movement (get r 'wip) (get r 'job) (get r 'recipe) (get r 'step)
                  "manufacturing/closed-loop-v1" "delivered" (asset-place (asset-of f (warehouse f s employee)))
                  (get r 'source) (get r 'part) qty employee ref previous "返工追加配送")
            'rework-delivered id (get r 'wip) (get r 'source) qty employee ref previous)))
  (define (consume-rework f s id token qty resource ref)
    (define r (find-row (get s 'rework-inputs) id))
    (define run (run-by-token s token))
    (define lot (lot-of s (get r 'wip)))
    (require! (and run (equal? "delivered" (get r 'state)) (member (get r 'wip) (get run 'members))
                   (equal? (get r 'step) (operation-name (op-of f lot)))
                   (equal? resource (get run 'worker)) (equal? "running" (get run 'state))
                   (fixnum? qty) (<= 1 qty (- (get r 'qty) (get r 'consumed)))
                   (not (member (get r 'source) (get s 'recalls))) (not (expired? (get r 'slice) (get s 'time))))
              "返工实耗必须匹配当前工序、人员、已送达来源及剩余批准量" id)
    (check-resources! f s run)
    (require! (or (not (get run 'device_controlled))
                   (exists (lambda (x) (and (= token (get x 'token)) (member (get x 'phase) '("start" "sample" "ready")))) (get s 'cycles)))
              "设备尚未提供实际开工证据")
    (let* ([n (+ qty (get r 'consumed))]
           [u (row 'seq (+ 1 (get s 'seq)) 'wip (get r 'wip) 'token token 'uid (lot-uid lot)
                    'recipe (get r 'recipe) 'step (get r 'step) 'timing "rework" 'job (get r 'job)
                    'time_ms (get s 'time) 'part (get r 'part) 'lot (get r 'source) 'qty qty
                    'unit (part-unit (product f (get r 'part))) 'delivery (get r 'delivery) 'reference ref)]
           [next (change (register-evidence s ref) 'rework-inputs (put r 'consumed n 'prior ref
                         'state (if (= n (get r 'qty)) "consumed" "delivered")))]
           ;; Process consumables are trace evidence, never new assembly slots.
           ;; A batch observation covers the batch; do not invent a per-piece allocation.
           [observed (row 'source (get r 'source) 'part (get r 'part) 'batch_qty qty 'wip (get r 'wip)
                          'scope (if (= 1 (get lot 'qty)) "unit" "batch") 'reference ref 'token token)]
           [next (change next 'lots (put lot 'process_inputs
                         (cons observed (cond [(assq 'process_inputs lot) => cdr] [else '()]))))])
      (emit (emit (save next 'usage u) 'consumed (get r 'wip) (get r 'source) (get r 'part) qty
                    (lot-uid lot) (get r 'recipe) (get r 'step) token)
            'rework-consumed id token qty resource ref)))
  (define (return-rework f s id qty employee ref previous reason)
    (define r (find-row (get s 'rework-inputs) id))
    (warehouse f s employee) (meaningful! reason)
    (require! (and (member (get r 'state) '("reserved" "delivered")) (equal? previous (get r 'prior))
                   (eqv? qty (- (get r 'qty) (get r 'consumed)))
                   (not (exists (lambda (run) (and (member (get r 'wip) (get run 'members))
                                                   (or (get run 'device_controlled) (not (equal? "paused" (get run 'state)))))) (get s 'runs))))
              "退回返工余料须核清剩余量并先结束或核实派工" id)
    (let* ([next (put (register-evidence s ref) 'stock
                      (restore-kit (get s 'stock) (list (put (get r 'slice) 'qty qty))))]
           [next (if (assq 'delivery r)
                     (emit next 'kit-movement (get r 'wip) (get r 'job) (get r 'recipe) (get r 'step)
                           "manufacturing/closed-loop-v1" "returned" (asset-place (asset-of f (warehouse f s employee)))
                           (get r 'source) (get r 'part) qty employee ref (get r 'delivery) reason) next)])
      (emit (change next 'rework-inputs (put r 'returned qty 'prior ref 'state "returned"))
            'rework-returned id qty employee ref reason)))
  (define (check-rework-complete! s members)
    (require! (not (exists (lambda (r) (and (member (get r 'wip) members)
                                           (member (get r 'state) '("reserved" "delivered")))) (get s 'rework-inputs)))
              "返工追加物料尚未完成实耗或退回核对"))

  (define (receive-output f s id qty bin employee ref . codes)
    (define lot (lot-of s id))
    (define labels (if (equal? (lot-uid lot) "") (lot-labels lot) (list (lot-uid lot))))
    (define (selected i) (if (null? labels) (< i qty) (and (member (list-ref labels i) codes) #t)))
    (define (portion yes?)
      (fold-left (lambda (p key)
                   (if (and (assq key p) (pair? (get p key)))
                       (put p key (let loop ([xs (get p key)] [i 0])
                                    (cond [(null? xs) '()] [(eq? yes? (selected i)) (cons (car xs) (loop (cdr xs) (+ i 1)))]
                                          [else (loop (cdr xs) (+ i 1))]))) p)) lot '(pieces labels)))
    (warehouse f s employee)
    (require! (and (fulfillment-policy f) (eq? 'awaiting-stock (get lot 'phase))
                   (not (lot-issue-blocker s lot #f))
                   (equal? bin (part-bin (product f (get lot 'sku))))
                   (not (member id (get s 'recalls))) (not (member (get lot 'order) (get s 'holds)))
                   (fixnum? qty) (<= 1 qty (get lot 'qty))) "入库对象、库位、数量或放行状态不符" id)
    (require! (if (null? labels) (equal? codes (list id))
                  (and (= qty (length codes))
                       (let loop ([xs codes]) (or (null? xs) (and (not (member (car xs) (cdr xs))) (loop (cdr xs)))))
                       (for-all (lambda (x) (member x labels)) codes))) "须复扫实际在制条码或本次全部实物号" id)
    (let* ([next (register-evidence s ref)]
           [split? (< qty (get lot 'qty))]
           [base (if split? (child (child (drop-lot next lot) (portion #t) qty) (portion #f) (- (get lot 'qty) qty)) next)]
           [accepted (if split? (cadr (get base 'lots)) lot)]
           [base (if split? (change base 'lots (put (car (get base 'lots)) 'phase 'awaiting-stock 'reason "warehouse")) base)]
           [r (row 'id ref 'job (get lot 'order) 'source id 'lot (get accepted 'id) 'part (get lot 'sku) 'qty qty
                    'bin bin 'employee employee 'reference ref 'time_ms (get s 'time) 'codes codes
                    'quality_references (get lot 'warehouse_quality))])
      (emit (save (stock-output f base accepted) 'warehouse-receipts r)
            'warehouse-received id (get accepted 'id) qty bin employee ref)))

  (define (material-balances f s)
    (define (sum source rows field) (total (map (lambda (x) (if (equal? source (get x 'lot)) (get x field) 0)) rows)))
    (define staged (apply append (map (lambda (l) (if (pair? (get l 'picked)) (get l 'picked) '())) (get s 'lots))))
    (define ids (append (map cadr (filter (lambda (x) (equal? "buy" (part-kind (product f (caddr x))))) (stocks f)))
                        (map (lambda (r) (get r 'id)) (get s 'incoming))))
    (map (lambda (id)
           (let* ([r (ops-find s 'incoming 'id id)] [opening (find (lambda (x) (equal? id (cadr x))) (stocks f))]
                  [total-in (if r (get r 'qty) (cadddr opening))]
                  [adjusted (sum id (filter (lambda (x) (equal? "adjusted" (get x 'kind))) (get s 'material-changes)) 'qty)]
                  [onhand (sum id (get s 'stock) 'qty)]
                  [used (+ (sum id (get s 'usage) 'qty)
                           (sum id (filter (lambda (x) (not (equal? "adjusted" (get x 'kind)))) (get s 'material-changes)) 'qty))]
                  [kit (sum id staged 'qty)] [returned (if r (get r 'returned) 0)]
                  [extra (total (map (lambda (x) (if (equal? id (get x 'source))
                                                    (- (get x 'qty) (get x 'consumed) (get x 'returned)) 0)) (get s 'rework-inputs)))])
             (row 'lot id 'received total-in 'adjusted adjusted 'onhand onhand 'staged (+ kit extra) 'consumed used 'returned returned
                  'difference (- (+ total-in adjusted) onhand used kit extra returned)))) ids))
  (define (job-source? s id source)
    (or (exists (lambda (u) (and (equal? id (get u 'job)) (equal? source (get u 'lot)))) (get s 'usage))
        (exists (lambda (r) (and (equal? id (get r 'job)) (equal? source (get r 'source)))) (get s 'rework-inputs))))
  (define (job-balances f s id)
    (filter (lambda (b) (job-source? s id (get b 'lot))) (material-balances f s)))
  ;; Rounding is only a planning allowance. At closure it must match
  ;; physical output still owned by the job, site by site after FIFO use.
  (define (yield-surplus s id)
    (map (lambda (b)
           (let ([used (assoc (get b 'lot) (get s 'allocations))])
             (row 'lot (get b 'lot) 'part (get b 'sku) 'qty (get b 'qty)
                  'sites (list-tail (get b 'sites) (if used (cdr used) 0)))))
         (filter (lambda (b) (and (assq 'sites b) (equal? id (get b 'owner)))) (get s 'stock))))
  (define (yield-gaps s o)
    (if (not (and o (assq 'allowance o))) '()
        (let ([outputs (yield-surplus s (get o 'id))])
          (define (balanced? a)
            (let ([bs (filter (lambda (b) (equal? (car a) (get b 'part))) outputs)])
              (and (= (cdr a) (count-qty bs))
                   (for-all (lambda (b) (= (get b 'qty) (length (get b 'sites)))) bs))))
          (map (lambda (a) (format "~a 固定产出余量、实存与坐标未核平" (car a)))
               (remp balanced? (get o 'allowance))))))
  (define (reconciliation-gaps f s id)
    (define o (ops-find s 'orders 'id id))
    (define units (filter (lambda (u) (equal? id (get u 'order))) (get s 'units)))
    (define lots (append (map (lambda (u) (get u 'lot)) units)
                         (map (lambda (u) (get u 'wip)) (filter (lambda (u) (equal? id (get u 'job))) (get s 'usage)))
                         (map (lambda (l) (get l 'id)) (filter (lambda (l) (equal? id (get l 'order))) (get s 'lots)))))
    (define (case-in-job? c)
      (and (not (get c 'closed))
           (or (exists (lambda (key) (member key lots)) (get c 'affected))
               (exists (lambda (u) (member (get u 'id) (get c 'serials))) units)
               (job-source? s id (get c 'source)))))
    (append
      (if (job-issue-blocker s id #f) '("本工单质量审理未结案") '())
      (if (and o (= (get o 'good) (get o 'qty))) '() '("实点入库尚未达到工单数量"))
      (if (exists (lambda (l) (equal? id (get l 'order))) (get s 'lots)) '("仍有在制或待接收实物") (yield-gaps s o))
      (if (exists (lambda (r) (and (equal? id (get r 'job)) (not (equal? "transferred" (get r 'state)))))
                  (get s 'outside)) '("委外原件尚未回齐、补证并转检") '())
      (if (member id (get s 'holds)) '("工单仍被挂起") '())
      (if (exists case-in-job? (get s 'cases)) '("本工单存在未结质量案件") '())
      (if (exists (lambda (d) (and (equal? id (get d 'job)) (not (get d 'closed)))) (get s 'documents)) '("工单业务单据未办结") '())
      (if (exists (lambda (b) (and (equal? id (get b 'owner)) (get b 'held))) (get s 'stock)) '("成品仍被隔离") '())
      (if (exists (lambda (u) (and (equal? id (get u 'order)) (get u 'scrapped))) (get s 'units)) '("已入库成品存在报废缺口") '())
      (if (exists (lambda (r) (and (equal? id (get r 'job)) (member (get r 'state) '("reserved" "delivered")))) (get s 'rework-inputs)) '("返工用料未核清") '())
      (if (exists (lambda (c) (and (eq? 'pending (get c 'phase)) (job-source? s id (get c 'lot)))) (get s 'counts))
          '("本工单来源批存在未复核盘差") '())
      (map (lambda (b) (format "来源 ~a 数量差额 ~a" (get b 'lot) (get b 'difference)))
           (filter (lambda (b) (not (= 0 (get b 'difference)))) (job-balances f s id)))))
  (define (reconcile-job f s id employee ref reason)
    (define o (order-of s id))
    (planner f s employee) (meaningful! reason)
    (require! (not (get o 'closed)) "工单已对账关闭" id)
    (require! (null? (reconciliation-gaps f s id)) "工单对账未通过" (reconciliation-gaps f s id))
    (let* ([r (row 'id ref 'job id 'employee employee 'reference ref 'reason reason 'time_ms (get s 'time)
                    'qty (get o 'qty) 'received (get o 'good) 'balances (job-balances f s id))]
           [r (if (assq 'allowance o)
                  (put r 'surplus (filter (lambda (b) (positive? (get b 'qty))) (yield-surplus s id))) r)]
           [next (change (register-evidence s ref) 'orders (put o 'closed (get s 'time)))])
      (emit (emit (save next 'reconciliations r) 'job-reconciled id employee ref reason)
            'fulfilled id (get o 'good) (max 0 (- (get s 'time) (get o 'due))))))

  (define (fulfillment-command f s cmd)
    (define (call fn n)
      (require! (= (length (cdr cmd)) n) "制造闭环命令参数数量不符" (car cmd))
      (apply fn f s (cdr cmd)))
    (case (car cmd)
      [(receive-material) (call receive-material 8)] [(inspect-material) (call inspect-material 8)]
      [(release-material) (call release-material 6)] [(return-material) (call return-material 5)]
      [(authorize-job) (call authorize-job 3)] [(authorize-rework) (call authorize-rework 6)]
      [(deliver-rework) (call deliver-rework 5)] [(consume-rework) (call consume-rework 5)]
      [(return-rework) (call return-rework 6)]
      [(receive-output) (require! (>= (length cmd) 7) "入库需要实点数量、库位、人员、凭据和条码") (apply receive-output f s (cdr cmd))]
      [(reconcile-job) (call reconcile-job 4)] [else (error 'factory "未知闭环命令" (car cmd))]))

  (define (object r) (let ([o (json:make-object)]) (for-each (lambda (p) (json:set! o (car p) (cdr p))) r) o))
  (define (fulfillment-report f s)
    (and (fulfillment-policy f)
      (json:make-object
        [standard (object (fulfillment-policy f))]
        [incoming (map (lambda (r) (json:extend-object (object (remq (assq 'readings r) r)) [readings (map object (get r 'readings))])) (reverse (get s 'incoming)))]
        [outside (map object (reverse (get s 'outside)))]
        [outside_qty (length (filter (lambda (r) (not (get r 'receipt))) (get s 'outside)))]
        [admissions (map (lambda (r) (object (remq (assq 'configuration r) r))) (reverse (get s 'admissions)))]
        [jobs (map (lambda (j)
                     (let* ([id (get j 'id)] [a (find (lambda (x) (equal? id (get x 'job))) (get s 'admissions))]
                            [order (ops-find s 'orders 'id id)]
                            [gaps (if order '() (admission-gaps f s id))]
                            [admitted (and a (or order (equal? (get a 'configuration) (admission-pin f s j))))])
                       (json:make-object [id id] [admitted (and admitted #t)] [admission_gaps gaps]
                         [ready_to_release (and admitted (not order) (null? gaps))]
                         [reconciliation_gaps (reconciliation-gaps f s id)]))) (get s 'jobs))]
        [rework (map (lambda (r) (object (remq (assq 'slice r) r))) (reverse (get s 'rework-inputs)))]
        [receipts (map object (reverse (get s 'warehouse-receipts)))]
        [balances (map object (material-balances f s))]
        [reconciliations (map (lambda (r)
                               (let ([entry (object (remp (lambda (p) (memq (car p) '(balances surplus))) r))])
                                 (when (assq 'surplus r) (json:set! entry 'surplus (map object (get r 'surplus))))
                                 (json:extend-object entry [balances (map object (get r 'balances))])))
                             (reverse (get s 'reconciliations)))])))
)
