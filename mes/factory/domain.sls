(library (mes factory domain)
  (export factory-tasks factory-transition factory-prepare related-lots remaining-rework)
  (import (mes factory unit-runtime) (mes factory documents) (mes factory actions) (mes factory workflow) (mes factory setup) (mes factory equipment) (mes factory constraints) (mes factory transport) (chezscheme) (mes factory mom states) (mes behavior) (mes factory model) (mes factory flow) (mes factory resources)
          (mes factory inventory) (mes factory routing) (mes factory verification) (mes factory operations)
          (mes factory recovery) (mes factory evidence) (mes factory inspection) (mes factory lineage)
          (mes factory assurance-state) (mes factory mom outside) (only (mes factory mom assurance) refresh-assurance)
          (only (mes factory mom fulfillment) check-rework-complete!) (only (mes metamodel) valid-id?))

  ;; Traverse actual consumption and split edges, never infer genealogy from
  ;; planned BOMs or a shared furnace. A physical lot is the trace unit.
  (define (related-lots links id forward?)
    (define from (if forward? car cdr))
    (define to (if forward? cdr car))
    (let loop ([pending (list id)] [seen '()])
      (cond [(null? pending) (reverse seen)]
            [(member (car pending) seen) (loop (cdr pending) seen)]
            [else
             (let ([next (filter (lambda (link) (equal? (from link) (car pending))) links)])
               (loop (append (map to next) (cdr pending)) (cons (car pending) seen)))])))

  (define (recall s id)
    (define affected (related-lots (get s 'links) id #t))
    (define (affected? id) (member id affected))
    (require! (and (not (member id (get s 'recalls)))
                   (exists (lambda (b) (equal? id (get b 'lot))) (get s 'stock)))
              "unknown or already held stock" id)
    (let* ([stock (map (lambda (b) (if (affected? (get b 'lot)) (put b 'held #t) b))
                       (get s 'stock))]
           [next (put s 'stock stock 'recalls (append affected (get s 'recalls)))])
      (fold-left (lambda (s r)
                   (if (exists affected? (get r 'members)) (pause s r (get s 'time) "recall") s))
                 (fold-left (lambda (s x) (emit s 'quarantined id x)) next affected)
                 (get s 'runs))))

  (define (advance f s lot)
    (define id (get lot 'id))
    (define ops (recipe-ops (recipe-of f (get lot 'recipe))))
    (define first? (equal? "first" (operation-kind (op-of f lot))))
    (define gate (cons (get lot 'order) (get lot 'sku)))
    (let ([s (if first?
                 (let* ([order (order-of s (car gate))]
                        [approved (cons (cdr gate) (get order 'approved-parts))]
                        [next (change s 'orders (put order 'approved-parts approved))])
                   (emit (put next 'gates (remove gate (get s 'gates))) 'approved id (car gate) (cdr gate))) s)]
          [trial (and (get lot 'trial) (not first?))])
      (advance-route f s (remp (lambda (x) (eq? (car x) 'decision)) lot) trial)))

  (define (replace-scrap f s lot)
    (define qty (get lot 'qty))
    (define order (order-of s (get lot 'order)))
    (define-values (released ignored) (exit-unit s lot (op-of f lot) "scrapped"))
    (define next (emit (put (drop-lot released lot) 'scrap (+ qty (get s 'scrap)))
                       'scrapped (get lot 'id) (get lot 'sku) qty))
    (when (assq 'fixed lot)
      (set! next (if (assq 'separated lot)
                     (apply emit next 'carrier-scrapped (get lot 'id) (get lot 'carrier) (lot-labels lot))
                     (emit next 'carrier-rejected (get lot 'id) (get lot 'carrier) qty))))
    (when (assq 'charged lot)
      (set! next (apply emit next 'scrap-scope (get lot 'id) (get lot 'sku) (lot-uid lot) qty
                        (map (lambda (n) (* qty (charged-per lot (car n))))
                             (part-bom (product f (get lot 'sku)))))))
    ;; A failed pre-inspection can scrap the sole trial piece. Its
    ;; replacement must take over the gate before any other lot proceeds.
    (let ([state (if (get lot 'trial)
                     (put next 'gates (remove (cons (get lot 'order) (get lot 'sku)) (get next 'gates)))
                     next)])
      (plan! f (emit state 'makeup (get lot 'order) (get lot 'sku) qty)
             order (get lot 'sku) qty #t)))

  ;; A token can close just once. Mixed dispositions partition the original
  ;; WIP into siblings. Each inherits the prior issues and rework history.
  (define (report f s token good rw bad)
    (define run (run-by-token s token))
    (define (passed f s x)
      (let-values ([(next marked) (remember-output f s x run)])
        (let* ([out (from-machine f marked (get run 'machine))]
               [kind (operation-kind (op-of f out))]
               [sites (separation-sites f out (op-of f out))]
               [next (if sites
                         (begin
                           (require! (and (not (assq 'separated out)) (equal? sites (lot-labels out)))
                                     "分离须一次核齐全部固定位置" (get out 'id))
                           (apply emit next 'carrier-separated (get out 'id) (get out 'carrier) token sites)) next)]
               [out (if sites (put out 'separated token) out)]
               [out (if (not (fulfillment-policy f)) out
                        (cond [(member kind '("inspect" "test"))
                               (let ([d (find (lambda (d) (= token (get d 'token))) (get next 'decisions))])
                                 (require! d "闭环质量放行必须关联实测处置" token)
                                 (put out 'warehouse_quality (list (get d 'reference))))]
                              [(equal? kind "pack") out]
                              [else (remp (lambda (p) (eq? 'warehouse_quality (car p))) out)]))])
          (if (operation-handoff (op-of f out))
              (emit (change next 'lots (put out 'phase 'processed 'exit-token token))
                    'processed (get out 'id) token (operation-name (op-of f out)))
              (let-values ([(s item) (exit-unit next out (op-of f out) "passed")])
                (advance f s item))))))
    (require! run "stale report token" token)
    (require! (not (exists (lambda (id) (lot-issue-blocker s (lot-of s id) #t)) (get run 'members)))
              "质量审理尚未批准执行处置")
    (require! (null? (instruction-gaps s run "after")) "完工作业指导尚未确认")
    (check-rework-complete! s (get run 'members))
    (check-device-report! s run)
    (let* ([s (fold-left (lambda (s id) (if (eq? (get (lot-of s id) 'picked) 'consumed) s
                                            (consume f s id "finish"))) s (get run 'members))]
           [lots (map (lambda (id) (lot-of s id)) (get run 'members))]
           [lot (car lots)] [op (op-of f lot)] [kind (operation-kind op)]
           [qa? (member kind '("inspect" "test" "first"))])
      (require! (for-all (lambda (n) (and (fixnum? n) (>= n 0))) (list good rw bad))
                "expected nonnegative quantities")
      (let* ([n (+ good rw bad)] [left (- (count-qty lots) n)]
             [s (emit (put (close-visits s run "done") 'runs (remq run (get s 'runs))) 'reported token good rw bad)]
             [s (if qa? (emit s 'inspected (get lot 'id) (operation-name op) good rw bad token) s)])
        (when (assq 'fixed lot)
          (require! (and (zero? left) (or (assq 'separated lot) (= n good) (= n bad)))
                    "整拼分离前不得拆分或按局部数量处置" (get lot 'id)))
        (require! (and (> n 0) (>= left 0)
                       (or (= 0 (+ rw bad)) (and qa? (not (equal? kind "first"))))
                       (or (= left 0) (not (or (equal? kind "heat") (operation-batch op)
                                               (equal? "unit" (operation-visit op))
                                               (member (operation-release op) '("signal" "independent")))))
                       (or (not (and (assq 'fork lot) (get lot 'fork))) (= left 0))) "invalid disposition" token)
        (cond
          [(pair? (cdr lots)) (fold-left (lambda (s x) (passed f s x)) s lots)]
          [(= n good (get lot 'qty)) (passed f s lot)]
          [(= n rw (get lot 'qty)) (retry-route f s lot)]
          [(= n bad (get lot 'qty)) (replace-scrap f s lot)]
          [else
           (let loop ([s (drop-lot s lot)] [offset 0]
                      [sizes (list good rw bad left)]
                      [actions (list passed retry-route replace-scrap (lambda (f s x) s))])
             (cond [(null? sizes) s]
                   [(zero? (car sizes)) (loop s offset (cdr sizes) (cdr actions))]
                   [else
                    (let* ([n (car sizes)] [piece (segment-lot lot offset n)]
                           [next (child s piece n)])
                      (loop ((car actions) f next (car (get next 'lots)))
                            (+ offset n) (cdr sizes) (cdr actions)))]))]))))

  (define (finish-work f s token)
    (define run (run-by-token s token))
    (define target
      (begin
        (require! (and run (get run 'control)) "过期或未知的执行令牌" token)
        (attempt-transition run 'finish-work)))
    (define lots (map (lambda (id) (lot-of s id)) (get run 'members)))
    (define next (emit s 'work-completed token))
    (check-resources! f s run)
    (require! (null? (instruction-gaps s run "after")) "完工作业指导尚未确认")
    (check-device-report! s run)
    (if (equal? target "inspecting")
        (emit (update-run next run 'state target 'deadline #f)
              'inspection-required token (get (get (get run 'control) 'standard) 'id))
        (report f next token (count-qty lots) 0 0)))
  (define (execution-command f s cmd)
    (define (args fn) (apply fn (cdr cmd)))
    (case (car cmd)
      [(bind-devices-v1) (apply bind-devices f s (cdr cmd))]
      [(rebind-devices) (apply rebind-devices f s (cdr cmd))]
      [(device-idle) (apply device-idle f s (cdr cmd))]
      [(device-discrepancy) (apply device-discrepancy f s (cdr cmd))]
      [(device-survey) (apply device-survey f s (cdr cmd))]
      [(confirm-wip) (apply confirm-wip f s (cdr cmd))]
      [(device-takeover) (apply device-takeover f s (cdr cmd))]
      [(device-frame-v2) (apply device-frame f s (cdr cmd))]
      [(divert) (require! (= 5 (length cmd)) "离线需要令牌、操作人、原因和凭据")
                (apply divert f s (cdr cmd))]
      [(app-step) (require! (>= (length cmd) 10) "单据办理参数不完整")
                  (apply document-step f s (cdr cmd))]
      [(workflow-step) (require! (memv (length cmd) '(6 7)) "流程需要实例、节点序号、办理人、结果和凭据")
                       (apply workflow-step f s (cdr cmd))]
      [(ship-outside sign-outside receive-outside document-outside) (outside-command f s cmd)]
      [(move-next)
       (args (lambda (id token actor ref . count)
         (let* ([lot (lot-of s id)] [op (op-of f lot)] [c (operation-control op)]
                [witness? (and c (assq 'application c) (member "check-output" (get (get c 'application) 'commands)))])
           (require! (and (eq? 'processed (get lot 'phase)) (eqv? token (get lot 'exit-token))
                          (not (member id (get s 'recalls))) (not (member (get lot 'order) (get s 'holds)))
                          (equal? actor (get (operation-control op) 'planner)) (on-duty? f s actor))
                     "未出站、已冻结、令牌或转序人员不符")
           (require! (= (length count) (if witness? 2 0)) "点交接收必须复扫在制条码并独立点数")
           (when witness? (apply verify-count! lot count))
           (let* ([next (register-evidence s ref)]
                  [next (if (operation-outside op) (release-outside next lot actor ref) next)])
             (advance f (apply emit next 'moved-next id token actor ref count)
                      (remq (assq 'exit-token lot) lot))))))]
      [(consume-input)
       (args (lambda (token id source qty actor ref)
         (let ([r (run-by-token s token)])
           (require! (and r (member id (get r 'members)) (equal? (get r 'state) "running")
                          (equal? actor (get r 'worker))
                          (or (not (get r 'device_controlled))
                              (exists (lambda (x) (and (eqv? token (get x 'token))
                                                       (member (get x 'phase) '("start" "sample" "ready")))) (get s 'cycles))))
                     "须由当前工序的在岗人员确认实际用量")
           (check-resources! f s r)
           (consume f (emit (register-evidence s ref) 'input-confirmed token id source qty actor ref)
                    id "manual" source qty ref))))]
      [(bind-unit fit-input verify-batch prove-program device-program)
       (require! (pair? (cdr cmd)) "缺少执行令牌")
       (setup-command f s cmd)]
      [(ack begin-work suspend continue-work lost)
       (when (memq (car cmd) '(begin-work continue-work)) (apply check-setup! f s (cdr cmd)))
       (when (eq? (car cmd) 'begin-work) (apply check-device-start! s (cdr cmd)))
       (apply attempt! f s (car cmd) (cdr cmd))]
      [(verify)
       (args (lambda (token outcome actor ref)
               (check-device-verify! s token outcome)
               (when (member outcome '("running" "completed")) (check-setup! f s token))
               (let ([next (verify-attempt f (register-evidence s ref) token outcome actor ref factory-transition)])
                 (if (and (equal? outcome "completed")
                          (equal? (get (run-by-token next token) 'state) "running"))
                     (finish-work f next token) next))))]
      [(approve-recovery) (apply approve-recovery f (register-evidence s (list-ref cmd 5)) factory-transition (cdr cmd))]
      [(finish-work) (apply finish-work f s (cdr cmd))]
      [(report)
       (args (lambda (token good rw bad)
               (let ([r (execution-run s token 'report)])
                 (check-resources! f s r)
                 (report f (emit s 'work-completed token) token good rw bad))))]
      [(reading) (apply check-device-reading! s (cdr cmd))
                 (apply record-reading f s (cdr cmd))]
      [(quality)
       (args (lambda (token actor action reason expected)
               (let-values ([(next quantities) (checked-quality f s token actor action reason expected)])
                 (if (equal? action "reject")
                     (apply-command f next (list 'reject-first token reason))
                     (workflow-quality f s (apply report f next token quantities) token action reason expected)))))]
      [(recall isolate case-step confirm-part remove-part replace-part investigate recheck close-case scrap-unit)
       (lineage-command f s cmd related-lots)]
      [(reject-first disposition measure) (error 'factory "该模型需要实测及绑定令牌的质量处置")]
      [else (apply-command f s cmd)]))

  (define (choose-step f s id step policy action reason ref)
    (define lot (lot-of s id))
    (define op (op-of f lot))
    (require! (and (eq? (get lot 'phase) 'waiting) (not (get lot 'remaining))
                   (not (member (get lot 'order) (get s 'holds))) (not (member id (get s 'recalls)))
                   (gate-open? s lot) (not (choice-ready? op lot))
                   (equal? (operation-name op) step) (equal? (operation-choice-policy op) policy)
                   (or (member action '("run" "skip"))
                       (and (equal? action "return") (positive? (remaining-rework op lot)))) (valid-id? reason) (not (equal? reason "-")))
              "invalid step decision" id step)
    (let ([s (emit (register-evidence s ref) 'step-decided id step policy action reason ref)])
      (cond [(equal? action "skip") (advance f (emit s 'skipped id step policy reason ref) lot)]
            [(equal? action "return") (retry-route f (emit s 'skipped id step policy reason ref) lot)]
            [else (change s 'lots (put lot 'decision step 'reason ""))])))
  (define (apply-command f s cmd)
    (define (one proc) (apply proc (cdr cmd)))
    (case (car cmd)
      [(adopt-wip)
       (require! (not (fulfillment-policy f)) "闭环工单须从准入与实际投料开始，不能导入未核清的在制")
       (require! (memv (length cmd) '(12 15)) "expected opening WIP or a running visit")
       (let ([next (apply adopt-wip f (register-evidence s (list-ref cmd 9)) (list-head (cdr cmd) 11))])
         (if (= (length cmd) 12) next
             (apply attach-running f (register-evidence next (list-ref cmd 12))
                    (list-ref cmd 5) (list-tail cmd 12))))]
      [(step-choice) (apply choose-step f s (cdr cmd))]
      [(order)
       (apply (if (factory-operational? f) immediate-order book) f s (cdr cmd))]
      [(receive approve-substitute issue return select-kit unselect-kit prepare-kit deliver-input return-input exchange-input) (supply-command f s cmd)]
      [(clear-wait)
       (one (lambda (id source target token actor reason ref)
              (let* ([lot (lot-of s id)] [control (operation-control (op-of f lot))])
                (require! (and (valid-id? actor) (valid-id? reason) (valid-id? ref)
                               (or (not control) (and (equal? actor (get control 'planner))
                                                      (on-duty? f s actor))))
                          "需要在岗调度员、放行理由和唯一凭据")
                (clear-wait (register-evidence s ref) id source target token actor reason ref))))]
      [(release-resource)
       (one (lambda (token asset ref)
              (let ([r (run-by-token s token)])
                (require! (not (and r (get r 'device_controlled))) "受控派工只能由适配器释放"))
              (release-machine f (register-evidence s ref) token asset ref)))]
      [(record-unit)
       (one (lambda (token lot unit stage ref)
              (let ([r (run-by-token s token)])
                (require! (not (and r (get r 'device_controlled))) "受控派工只能由适配器登记单件")
                (require! (and r (equal? (get r 'state) "running") (member lot (get r 'members)) (valid-id? unit)) "单件访问与工序不匹配")
                (record-unit! f (register-evidence s ref) r lot unit stage ref))))]
      [(confirm-arrival) (apply confirm-arrival s (cdr cmd))]
      [(split) (apply divide s (cdr cmd))]
      [(recall) (apply recall s (cdr cmd))]
      [(fault maintenance absent) (one (lambda (id) (stop-asset f s id (car cmd))))]
      [(restore)
       (one (lambda (id)
              (check-device-restore! s id)
              (require! (restore-allowed? f s id)
                        "repair verification required" id)
              (restore-asset s id)))]
      [(activate)
       (one (lambda (id)
              (let ([sku (recipe-part (recipe-of f id))])
                (emit (put s 'recipes (cons (cons sku id)
                         (remp (lambda (entry) (equal? (car entry) sku)) (get s 'recipes)))) 'activated sku id))))]
      [(tick) (one (lambda () (emit s 'clock (get s 'time))))]
      [(report)
       (one (lambda (token good rw bad)
              (let ([run (run-by-token s token)])
                (when run
                  (require! (null? (control-specs f (lot-of s (car (get run 'members)))))
                            "measured disposition required" token)))
              (report f s token good rw bad)))]
      [(disposition)
       (one (lambda (token employee action reason)
              (let-values ([(next quantities) (checked-disposition f s token employee action reason)])
                (apply report f next token quantities))))]
      [(reject-first)
       (one (lambda (token reason)
              (let* ([run (run-by-token s token)]
                     [lot (and run (lot-of s (car (get run 'members))))])
                (require! (and lot (valid-id? reason) (get lot 'trial)
                               (equal? "first" (operation-kind (op-of f lot)))) "invalid first article rejection")
                (let ([held (put lot 'phase 'held)])
                  (emit (change (put s 'runs (remq run (get s 'runs))) 'lots
                                (if (operation-first (op-of f lot)) (put held 'rejection token) held))
                        'rejected (get lot 'id) token reason)))))]
      [(correct-first)
       (one (lambda (id token planner reason ref)
              (let* ([lot (lot-of s id)] [op (op-of f lot)])
                (require! (and (operation-first op) (eq? 'held (get lot 'phase))
                               (assq 'rejection lot) (eqv? token (get lot 'rejection))
                               (not (member id (get s 'recalls))) (not (member (get lot 'order) (get s 'holds)))
                               (equal? planner (get (operation-control op) 'planner)) (on-duty? f s planner)
                               (not (member planner (busy-assets s))) (valid-id? reason) (not (equal? reason "-"))) "首件拒收令牌、整改确认人或整改记录不符")
                (emit (change (register-evidence s ref) 'lots
                              (put (remq (assq 'rejection lot) lot) 'phase 'waiting))
                      'first-corrected id token planner reason ref))))]
      [(correct)
       (one (lambda (id)
              (let ([lot (lot-of s id)])
                (require! (and (eq? 'held (get lot 'phase)) (not (operation-first (op-of f lot))))
                          "首件整改需要拒收令牌、责任人、说明和凭据，或没有待整改首件")
                (emit (change s 'lots (put lot 'phase 'waiting)) 'corrected id))))]
      [else (operations-command f s cmd)]))

  ;; Measured operations enter a manual state. The same task representation
  ;; drives Studio, device-independent scenarios and the live signal guard.
  (define (factory-tasks f s)
    (define (pending run)
      (define token (get run 'token))
      (define lot (lot-of s (car (get run 'members))))
      (define op (op-of f lot))
      (define samples (filter (lambda (m) (eqv? token (get m 'token))) (get s 'measurements)))
      (define result (and (pair? samples) (factory-controlled? f)
                          (inspection-result (get run 'control) (get lot 'qty) samples)))
      (and (pair? samples)
           (if (factory-controlled? f) (and result (equal? (get run 'state) "inspecting"))
               (= (length samples) (length (control-specs f lot))))
           (task (get lot 'id) token (operation-name op)
             (decision-actions (if (factory-controlled? f) (zero? (get result 'failed))
                                   (for-all (lambda (m) (get m 'pass)) samples))
                               (equal? (operation-kind op) "first") (remaining-rework op lot)))))
    (filter values (map pending (get s 'runs))))
  (define (resolve-signal f s cmd)
    (if (eq? (car cmd) 'signal)
        (apply (lambda (target ticket action actor reason . refs)
                 (require! (exists (lambda (t) (accepts-signal? t target ticket action))
                                   (factory-tasks f s)) "stale ticket or unavailable state transition")
                 (append (list (if (factory-controlled? f) 'quality 'disposition) ticket actor action reason) refs))
               (cdr cmd))
        cmd))
  ;; A staged kit still refers to its original receipt. Once that receipt
  ;; expires, a dispatched token needs a verified withdrawal before return.
  (define (expire-materials s)
    (define now (get s 'time))
    (define (due? b) (and (expired? b now) (not (get b 'expired))))
    (define (affected? id)
      (let ([kit (get (lot-of s id) 'picked)])
        (and (pair? kit) (exists (lambda (b) (expired? b now)) kit))))
    (define due (filter due? (get s 'stock)))
    (if (null? due) s
        (let* ([stock (map (lambda (b) (if (due? b) (put b 'expired #t) b)) (get s 'stock))]
               [marked (fold-left (lambda (s b)
                                    (emit s 'expired (get b 'lot) (get b 'sku) (get b 'expires)))
                                  (put s 'stock stock) due)])
          (fold-left (lambda (s r)
                       (if (exists affected? (get r 'members)) (unresolved s r "expired") s))
                     marked (get marked 'runs)))))
  (define (factory-transition f state now command)
    (reduce-command f state now command #t))
  ;; An observer may wait for a physical start and an exact membership
  ;; declaration. This is a pure reducer, never a command on the live port.
  (define (factory-prepare f state now command)
    (reduce-command f state now command #f))
  (define (reduce-command f state now command allocate)
    (require! (and (integer? now) (exact? now) (>= now (get state 'time)) (pair? command)
                   (list? command) (symbol? (car command))
                   (for-all (lambda (x) (or (valid-id? x) (fixnum? x))) (cdr command)))
              "invalid time or command")
    (let* ([s (expire-waits (expire-materials (pause-repairs (check-deadlines (change-shift (put state 'time now))))))]
           [apply! (if (factory-controlled? f) execution-command apply-command)]
           [resolved (resolve-signal f s command)]
           [result (pause-repairs
                     (if (eq? 'invoke-operation (car resolved))
                         (invoke-operation f s resolved execution-command)
                         (begin (check-action-boundary! s resolved) (apply! f s resolved))))]
           [documents (when (memq (car command) '(short-close-job resize-job))
                        (check-job-documents! f result (cadr command)))]
           [checked (when (and allocate (eq? (car command) 'adopt-wip))
                      (let ([lot (lot-of result (list-ref command 5))])
                        (require! (null? (opening-gaps (recipe-ops (recipe-of f (get lot 'recipe))) (get lot 'index)))
                                  "在制接管缺少跨工序等待或专机凭证")))]
           [assured (refresh-assurance f result)]
           [next (if allocate (dispatch f (expire-waits assured)) assured)]
           [events (reverse (get next 'out))])
      (require! (null? (get next 'unbound-usage)) "实耗未关联派工")
      (when (pair? (factory-unit-calls f)) (verify-unit-wip! f next))
      (verify-dispatches! f next events)
      (values (put (capture-job-adjustments f state next) 'out '()) events))))
