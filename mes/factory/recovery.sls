(library (mes factory recovery)
  (export reconnect-run attempt! execution-run check-resources! decision-options verify-attempt approve-recovery)
  (import (chezscheme) (mes factory mom states) (mes factory model) (mes factory resources) (mes factory flow)
          (mes factory verification) (mes factory execution-sim) (mes factory assurance-state) (only (mes metamodel) valid-id?))

  (define (execution-run s token command)
    (define run (run-by-token s token))
    (require! (and run (get run 'control)) "过期或未知的执行令牌" token)
    (attempt-transition run command)
    run)
  (define (check-resources! f s run)
    (require! (not (exists (lambda (id) (lot-issue-blocker s (lot-of s id) #t)) (get run 'members)))
              "质量审理尚未批准执行处置")
    (require! (not (exists (lambda (id) (asset-issue-blocker s id)) (get run 'assets))) "设备质量隔离未解除")
    (require! (not (exists (lambda (id) (member (get (lot-of s id) 'order) (get s 'holds)))
                           (get run 'members))) "作业已挂起，先恢复作业")
    (require! (not (exists (lambda (id) (member id (get s 'recalls))) (get run 'members)))
              "隔离中，禁止继续加工")
    (when (get (get run 'control) 'standard)
      (require! (gauge-current? f s (get run 'machine)) "量具校准未批准或已过期"))
    (for-each
      (lambda (id pool)
        (require! (on-duty? f s id pool)
                  "资源未恢复或不在班" id))
      (get run 'assets) (get run 'pools)))
  (define (running f s run)
    (define now (get s 'time))
    (define finish (+ now (get run 'remaining)))
    (define boundary (crew-boundary f (map (lambda (id) (asset-of f id)) (get run 'assets))
                                    now (get run 'pools)))
    (check-resources! f s run)
    (require! (null? (instruction-gaps s run "before")) "开工前作业指导尚未确认")
    ;; On a bound station this is permission to start, not an observation
    ;; of physical processing. Only the first authenticated start consumes.
    (update-run (if (get run 'device_controlled) s
                    (begin-materials f (admit-visits f s run) (get run 'members))) run 'cause ""
                'state "running" 'deadline #f 'finish finish 'epoch (+ 1 (get run 'epoch))
                'boundary (car boundary) 'boundary-reason (cdr boundary)))
  ;; Restore the existing visit without issuing another start, consuming
  ;; material again or approving a repair. The caller commits the matched
  ;; device evidence within this same transition.
  (define (reconnect-run f s token epoch outcome ref actor)
    (define r (execution-run s token 'verify-running))
    (require! (and (equal? (get r 'cause) "lost") (member (get r 'previous) '("running" "paused"))
                   (get r 'signal) (eqv? (get r 'epoch) epoch))
              "失联状态或中断序号已变化")
    (emit (running f s r) 'reconciled token outcome actor ref))
  (define (attempt! f s what token . cause)
    (define r (run-by-token s token))
    (require! (and r (get r 'control)) "过期或未知的执行令牌" token)
    (require! (or (null? cause)
                  (and (eq? what 'suspend) (null? (cdr cause))
                       (member (car cause) '("internal" "external"))))
              "暂停原因必须是 internal 或 external")
    (let ([target (attempt-transition r what)])
      (case what
        [(ack)
         (check-resources! f s r)
         (emit (update-run s r 'state target 'deadline
                           (+ (get s 'time) (get (get (get r 'control) 'strategy) 'timeout)))
               'accepted token)]
        [(begin-work continue-work)
         (emit (running f s r) 'started token (get r 'remaining))]
        [(suspend)
         (let ([left (remaining-ms s r)])
           (apply emit (update-run s r 'state target 'cause (if (null? cause) "internal" (car cause))
                                   'remaining left 'boundary #f)
                  'suspended token left cause))]
        [(lost) (unresolved s r "lost")])))

  ;; Releasing the old token and selecting a new tuple are trialled on a
  ;; persistent state. No device port, journal, or trial receipts are involved.
  (define (requeue s run choice target)
    (define members (get run 'members))
    (define restart? (equal? choice "restart"))
    (define left (and (not restart?) (get run 'remaining)))
    (fold-left
      (lambda (s id)
        (change s 'lots (put (clear-kit-scans (lot-of s id)) 'phase 'waiting 'group members
                             'target target 'remaining left 'reason "")))
      (emit (put (close-visits s run "interrupted") 'runs (remq run (get s 'runs))) 'interrupted (get run 'token) choice (or left 0))
      members))
  ;; Machining has already been completed at this point. A failed inspection
  ;; can only be handed over to a qualified inspector on the original gauge.
  ;; Retain every other assigned resource and check it again on approval.
  (define (inspection-options f s run)
    (define lot (lot-of s (car (get run 'members))))
    (define op (op-of f lot))
    (define old (get run 'worker))
    (define pool (cdr (assoc old (map cons (get run 'assets) (get run 'pools)))))
    (define busy (remove old (busy-assets s)))
    (define t (get s 'time))
    (define order (order-of s (get lot 'order)))
    (define cal (ops-find (factory-execution f) 'calibrations 'gauge (get run 'machine)))
    (define blocked
      (cond [(or (member (get order 'id) (get s 'holds)) (member (get lot 'id) (get s 'recalls)))
             "作业挂起或在制批隔离"]
            [(not (gauge-current? f s (get run 'machine))) "量具校准未批准或已过期"]
            [(not (for-all (lambda (id pool) (or (equal? old id) (on-duty? f s id pool)))
                            (get run 'assets) (get run 'pools))) "量具或其他资源尚未恢复"]
            [else #f]))
    (define (option a)
      (define id (asset-id a))
      (define reason (cond [blocked blocked]
                           [(member id busy) "检验员已占用"]
                           [(not (on-duty? f s id pool)) "检验员缺勤、不在班或资质失效"]
                           [else #f]))
      (row 'action "reinspect" 'target id 'cost 0 'disruption 0
           'wip (length (get s 'lots)) 'active (length (get s 'runs))
           'handoff_ms (and (not reason) t) 'handoff "重新实测" 'wait_ms 0
           'finish_ms #f 'late_ms #f 'feasible (not reason)
           'reason (or reason "通过岗位与量具复核") 'quality "新令牌需重新实测" 'score 0))
    (map option (filter (lambda (a) (asset-eligible? op a pool)) (assets f))))
  (define (reassign-inspection f s run target)
    (define leader (lot-of s (car (get run 'members))))
    (define ids (subst target (get run 'worker) (get run 'assets)))
    (define crew (map (lambda (id) (asset-of f id)) ids))
    (define t (get s 'time))
    (define boundary (crew-boundary f crew t (get run 'pools)))
    (define released (emit (put (close-visits s run "interrupted") 'runs (remq run (get s 'runs)))
                           'interrupted (get run 'token) "reinspect" 0))
    (define token (+ 1 (get released 'seq)))
    (define assigned (put run 'token token 'assets ids 'worker target 'state "inspecting"
                          'start t 'finish t 'remaining 0 'worked-ms 0 'previous "" 'cause "" 'epoch 0
                          ;; Machining and its instruction receipts belong to
                          ;; the completed token; this token only remeasures.
                          'instructions '()
                          'boundary (car boundary) 'boundary-reason (cdr boundary)))
    (define next (publish-assignment released 'inspection-assigned assigned crew leader
                                     (op-of f leader) 0 (get leader 'qty)))
    (emit (open-visits f next assigned) 'inspection-required token (get (get (get run 'control) 'standard) 'id)))
  (define (decision-options f s run advance)
    (if (equal? (get run 'previous) "inspecting")
        (inspection-options f s run)
        (machining-options f s run advance)))
  (define (machining-options f s run advance)
    (define lot (lot-of s (car (get run 'members))))
    (define op (op-of f lot))
    (define machine (get run 'machine))
    (define order (order-of s (get lot 'order)))
    (define policy (get (get run 'control) 'policy))
    (define objective (get policy 'objective))
    (define moment (get s 'time))
    (define (remaining-lot state)
      (find (lambda (x) (equal? (get lot 'id) (get x 'id))) (get state 'lots)))
    (define (reached? state)
      (or (not (remaining-lot state))
          (exists (lambda (r) (and (member (get lot 'id) (get r 'members))
                                   (equal? (get r 'state) "inspecting"))) (get state 'runs))))
    ;; Enumerate before evaluating shift overlap. The first free machine
    ;; may not have sufficient time left to complete the operation.
    (define busy (busy-assets (put s 'runs (remq run (get s 'runs)))))
    (define (targets alt)
      (define choice (get alt 'id))
      (cond [(equal? choice "resume") (list machine)]
            [(equal? machine "") (list (and (equal? choice "restart") ""))]
            [else
             (let* ([pool (asset-pool (asset-of f machine))]
                    [candidates (filter (lambda (a)
                                   (and (asset-eligible? op a pool)
                                        (or (equal? choice "restart") (not (equal? machine (asset-id a))))
                                        (not (member (asset-id a) busy))
                                        (on-duty? f s (asset-id a) pool)))
                                 (assets f))])
               (if (pair? candidates) (map asset-id candidates) (list #f)))]))
    (define (trial alt target)
      (define choice (get alt 'id))
      (define resume? (equal? choice "resume"))
      (define wait (if (and resume? (assoc machine (get s 'offline))) (get policy 'wait) 0))
      (define snapshot
        (and target
             (let* ([copy (put s 'out '() 'time (+ moment wait))]
                    [restored (if (positive? wait) (restore-asset copy machine) copy)]
                    [released (requeue restored run choice target)])
               (dispatch f (check-deadlines (change-shift released))))))
      (define next
        (and snapshot (find (lambda (r) (member (get lot 'id) (get r 'members))) (get snapshot 'runs))))
      (define finish (and next (get next 'finish)))
      (define disruption (cond [resume? 0] [(equal? choice "transfer") 1] [else 2]))
      (define interrupted? (and next (get next 'boundary) (<= (get next 'boundary) finish)))
      (define feasible (and finish (not interrupted?) (equal? target (get next 'machine))))
      (define projected
        (begin
          (when snapshot (verify-dispatches! f snapshot (reverse (get snapshot 'out))))
          (and feasible (project-execution f snapshot advance reached?))))
      (define handoff (and projected (reached? projected) (get projected 'time)))
      (define gate (and handoff (remaining-lot projected)))
      (define delay (and handoff (max 0 (- handoff (get order 'due)))))
      (row 'action choice 'target (if (equal? target "") "-" (or target "")) 'cost (get alt 'cost) 'disruption disruption
           'wip (and projected (length (get projected 'lots)))
           'active (and projected (length (get projected 'runs)))
           'handoff_ms handoff 'handoff (cond [gate (operation-name (op-of f gate))]
                                             [handoff "入库"] [else "未到达"])
           'wait_ms wait 'finish_ms finish 'late_ms delay 'feasible feasible
           'reason (cond [(not target) "没有空闲且具备资格的设备"]
                         [(not next) "班次、隔离或联合资源限制"]
                         [interrupted? "班次或资质早于完工截止"] [else "通过派工核验"])
           'quality (cond [gate "待实测放行"] [handoff "无后续检验"] [else "未推演到交接点"])
           'score (and feasible (cond [(equal? objective "cost") (get alt 'cost)]
                                      [(equal? objective "disruption") disruption]
                                      [else (- (or handoff finish) moment)]))))
    (define (better a b)
      (and (get a 'feasible)
           (cond [(not (get b 'feasible)) #t]
                 [(and (equal? objective "delay") (not (get a 'handoff_ms)) (get b 'handoff_ms)) #f]
                 [(and (equal? objective "delay") (get a 'handoff_ms) (not (get b 'handoff_ms))) #t]
                 [else (< (get a 'score) (get b 'score))])))
    (let* ([matching? (member (get policy 'trigger) (list "unavailable" (get run 'cause)))]
           [actions (if matching? (get policy 'alternatives) (list (row 'id "resume" 'cost 0)))])
      (sort better (apply append (map (lambda (alt)
                          (map (lambda (target) (trial alt target)) (targets alt))) actions)))))
  (define (verify-attempt f s token outcome planner ref advance)
    (define r (run-by-token s token))
    (define target
      (begin
        (require! (and r (get r 'control)) "过期或未知的执行令牌" token)
        (attempt-transition r (cond [(equal? outcome "running") 'verify-running]
                                    [(equal? outcome "completed") 'verify-completed]
                                    [(equal? outcome "failed") 'verify-failed]
                                    [else (error 'factory "未知的核实结果" outcome)]))))
    (define control (get r 'control))
    (define policy (get control 'policy))
    (define lot (lot-of s (car (get r 'members))))
    (define next (emit s 'reconciled token outcome planner ref))
    (require! (and (equal? planner (get control 'planner)) (on-duty? f s planner) (valid-id? ref))
              "需要指定的在岗核实人和依据")
    (cond
      [(equal? outcome "completed")
       (let ([restored (running f next r)])
         (if (equal? target "inspecting")
             (emit (update-run restored (run-by-token restored token)
                               'state "inspecting" 'previous "" 'cause "")
                   'inspection-required token (get (get control 'standard) 'id))
             restored))]
      [(equal? outcome "running")
       (emit (running f next r) 'started token (get r 'remaining))]
      [(equal? outcome "failed")
       (let* ([match? (or (equal? (get policy 'trigger) "unavailable")
                          (equal? (get policy 'trigger) (get r 'cause)))]
              [pending (update-run next r 'state target)]
              [choices (decision-options f pending (run-by-token pending token) advance)]
              [record (row 'token token 'time_ms (get s 'time) 'cause (get r 'cause)
                           'order (get lot 'order) 'sku (get lot 'sku) 'members (get r 'members)
                           'machine (get r 'machine) 'op (operation-name (op-of f lot))
                           'policy (get policy 'id) 'objective (get policy 'objective)
                           'triggered match? 'options choices 'chosen "" 'target "" 'planner "" 'basis "")])
         (emit (put pending 'incidents (cons record (get pending 'incidents)))
               'decision-required token (get policy 'id) (get lot 'order) (get r 'cause)))]
      [else (error 'factory "未知核实结论")]))
  (define (approve-recovery f s advance token choice target planner ref)
    (define r (execution-run s token 'approve-recovery))
    (define decision (find (lambda (x) (eqv? token (get x 'token))) (get s 'incidents)))
    (define options (decision-options f s r advance))
    (define candidate (find (lambda (x) (and (equal? choice (get x 'action))
                                              (equal? target (get x 'target)) (get x 'feasible)))
                            options))
    (require! (and (equal? planner (get (get r 'control) 'planner)) (on-duty? f s planner) (valid-id? ref))
              "审批人或处置依据不符")
    (require! candidate "方案不可执行，资源或现场状态已变化" choice target
              (map (lambda (x) (list (get x 'action) (get x 'target) (get x 'reason))) options))
    (let* ([approved (put decision 'options options 'chosen choice 'target target 'planner planner 'basis ref
                          'approved_ms (get s 'time) 'selected candidate)]
           [next (put s 'incidents (map (lambda (d) (if (eq? d decision) approved d)) (get s 'incidents)))])
      ;; A repair ETA is a hypothesis. Only a real restore can free a failed machine.
      (let ([logged (emit next 'recovery-approved token choice target planner ref)])
        (if (equal? choice "reinspect")
            (reassign-inspection f logged r target)
            (requeue logged r choice target))))))
