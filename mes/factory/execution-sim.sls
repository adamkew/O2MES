(library (mes factory execution-sim)
  (export simulate-execution simulate-execution-through project-execution)
  (import (only (mes factory pieces) pending-slots) (only (mes factory selection) pending-batches) (mes factory activity) (mes factory constraints) (mes factory transport) (chezscheme) (mes calendar) (mes engine) (mes factory model)
          (mes factory flow) (mes factory resources))

  ;; Only the virtual device knows the lab fixtures. A missing reading leaves
  ;; the run inspecting. Live execution and journal replay only see concrete
  ;; ack, begin-work, finish-work, reading and quality commands.
  (define (simulate-execution f scenario restore . branch)
    (let ([seed (and (pair? branch) (car branch))])
      (drive f scenario restore seed (and seed (cadr branch)) #f #f #f)))

  (define (simulate-execution-through f scenario restore through)
    (drive f scenario restore #f #f #f #f through))

  ;; A recovery branch has an immutable starting projection and the domain
  ;; transition, but no journal, device port, measurement fixtures or operator.
  (define (project-execution f seed advance arrived?)
    (drive f '() #f (put seed 'out '()) #f advance arrived? #f))

  (define (drive f scenario restore seed adjust advance arrived? through)
    (define clock (if seed (get seed 'time) 0))
    (define q (make-calendar))
    (define carry! (make-virtual-carrier q))
    (define sent (make-hashtable equal-hash equal?))
    (define fixtures '())
    (define feedback '())
    (define silent '())
    (define alarm #f)
    (define loading? (and seed #t))
    (define (boot) (restore (lambda () clock) (lambda (t actions) actions)))
    (define engine (and restore (boot)))
    (define projection seed)
    (define (state) (if advance projection (engine-state engine)))
    (define (submit id cmd)
      (if advance
          (let-values ([(next events) (advance f projection clock cmd)]) (set! projection next))
          (let ([receipt (submit! engine id cmd)])
            (when seed (require! (not (receipt-duplicate? receipt)) "预测请求与生产流水重复" id)))))
    (define (leader r) (lot-of (state) (car (get r 'members))))
    (define (op r) (op-of f (leader r)))
    (define (key r) (list (get (leader r) 'order) (operation-name (op r))))
    (define (owned? r cmd)
      (let ([c (get r 'control)]) (and c (assq 'application c) (member cmd (get (get c 'application) 'commands)))))
    (define (manual? r)
      (or (owned? r "begin-work") (equal? (operation-consume-at (op r)) "scan")
          (exists (lambda (b) (member (get b 'timing) '("scan" "manual"))) (operation-feeds (op r)))
          (and (operation-program (op r)) (not (assq 'program-ref r)))
          (and (operation-identity (op r)) (equal? "" (get (leader r) 'uid)))
          (pair? (pending-batches (leader r)))
          (pair? (pending-slots f (leader r)))))
    (define (resolve cmd)
      (if (not (eq? (car cmd) 'for-run)) cmd
          (let* ([target (list (cadr cmd) (caddr cmd))]
                 [rs (filter (lambda (r) (equal? (key r) target)) (get (state) 'runs))]
                 [action (string->symbol (cadddr cmd))])
            (require! (and (= (length rs) 1)
                           (memq action '(ack begin-work suspend continue-work lost verify approve-recovery
                                          finish-work report reading quality bind-unit fit-input verify-batch prove-program divert invoke-operation consume-input)))
                      "必须指向唯一活动工序和有效动作" target)
            (cons* action (get (car rs) 'token) (cddddr cmd)))))
    ;; Virtual callbacks use the same evidence commands as the Live port.
    ;; A pause invalidates queued callbacks by epoch. Only unfinished pieces
    ;; of the existing visit are scheduled again after continuation.
    (define (activity-callbacks r finish)
      (define token (get r 'token))
      (define epoch (get r 'epoch))
      (define seq 0)
      (define (send at command)
        (set! seq (+ seq 1))
        (let ([key (format "@visit-~a-~a-~a" token epoch seq)])
          (schedule! q at key (list 'activity-callback token epoch (append command (list key))))))
      (define (pieces id)
        (let* ([x (activity-ref (get (state) 'activity) 'visits (visit-id r id))]
               [units (get x 'units)] [n (get x 'required)])
          (for-each (lambda (p)
                      (unless (equal? (cdr p) "end")
                        (send finish (list 'record-unit token id (car p) "end")))) units)
          (do ([i (length units) (+ i 1)]) ((>= i n))
            (let* ([lot (lot-of (state) id)] [labels (lot-labels lot)]
                   [sites (separation-sites f lot (op-of f lot))]
                   [unit (cond [(< i (length labels)) (list-ref labels i)]
                               [sites (list-ref sites i)]
                               [(not (equal? "" (lot-uid lot))) (lot-uid lot)]
                               [else (format "@piece-~a-~a" id (+ 1 i))])])
              (send (+ clock (div (* i (- finish clock)) n)) (list 'record-unit token id unit "begin"))
              (send (+ clock (div (* (+ i 1) (- finish clock)) n)) (list 'record-unit token id unit "end"))))))
      (when (get r 'tracked)
        (for-each pieces (get r 'members))
        (when (get r 'signal) (send finish (list 'release-resource token (get r 'machine))))))
    (define (schedule-run r)
      (define phase (get r 'state))
      (define token (get r 'token))
      (define epoch (get r 'epoch))
      (define k (list token phase epoch))
      (define (schedule kind when-ms . args)
        (schedule! q when-ms (format "@~a-~a-~a" kind token epoch)
                   (append (list kind token epoch) args)))
      (unless (hashtable-contains? sent k)
        (hashtable-set! sent k #t)
        (cond
          [(and (member phase '("dispatched" "running")) (member (key r) silent))
           (set! silent (remove (key r) silent))]
          [(equal? phase "dispatched") (unless (owned? r "ack") (schedule 'contact clock))]
          [(and seed (equal? phase "accepted") (not (manual? r))) (schedule 'contact clock)]
          [(and (equal? phase "running") (or (owned? r "finish-work") (owned? r "consume-input"))) (void)]
          [(equal? phase "running")
           (let* ([sku (get (leader r) 'sku)] [step (op r)]
                  [rule (find (lambda (x) (and (equal? sku (car x))
                                               (equal? (operation-name step) (cadr x)))) feedback)]
                  [partial? (and rule (equal? "partial" (caddr rule)))]
                  [n (and rule (cadddr rule))])
             (when rule
               (require! (and (fixnum? n) (<= 1 n (get (leader r) 'qty))) "反馈数量不符")
               (if partial?
                   (require! (and (< n (get (leader r) 'qty)) (not (get (get r 'control) 'standard)))
                             "分批回执须保留剩余在制")
                   (require! (and (get (get r 'control) 'standard) (= (length rule) 5))
                             "不合格反馈必须显式提供实测值"))
               (set! feedback (remq rule feedback)))
             (let* ([lot (leader r)] [order (order-of (state) (get lot 'order))]
                    [timing (list-ref (cdr (assoc (get lot 'recipe) (get order 'timings))) (get lot 'index))]
                    [duration (get r 'remaining)]
                    [duration (if partial? (min duration (+ (car timing) (* n (cdr timing)))) duration)]
                    [delay (if adjust (adjust order lot step r duration) duration)]
                    [start (- (get r 'finish) (get r 'remaining))]
                    [finish (max clock (+ start delay))]
                    [boundary (get r 'boundary)])
               ;; A calibrated callback may cross an earlier shift/credential
               ;; boundary than nominal work. Never bypass that transition.
               (if (and boundary (<= boundary finish) (< (get r 'finish) boundary))
                   (schedule 'expiry boundary)
                   (begin (activity-callbacks r finish) (schedule 'device finish rule)))))])))
    (define (sample r rule)
      (define token (get r 'token))
      (define control (get r 'control))
      (define mode (get control 'sampling))
      (define actor (get r 'worker))
      (define qty (get (leader r) 'qty))
      (define ordinals (if (equal? mode "batch") '(0)
                          (map (lambda (n) (+ 1 n))
                               (iota (if (equal? mode "all") qty (min qty (get control 'count)))))))
      (define latest #f)
      (define ready #t)
      (define number 0)
      (define (read-one spec pos)
        (define id (get spec 'id))
        (define fixture (assoc id fixtures))
        (define fail? (and rule (eq? spec (car (get control 'standards))) (<= pos (cadddr rule))))
        (if (not (or fail? fixture))
            (set! ready #f)
            (let* ([ref (if (zero? number) (format "@lab-~a" token) (format "@lab-~a-~a" token number))]
                   [value (if fail? (list-ref rule 4) (cadr fixture))]
                   [unit (if fail? (get spec 'unit) (caddr fixture))]
                   [pass (<= (get spec 'lower) value (get spec 'upper))]
                   [failed (if fail? (if (zero? pos) (cadddr rule) 1) (if pass 0 1))])
              (submit ref (append (list 'reading token id (get spec 'revision) value unit
                                         (get spec 'gauge) actor failed ref "-")
                                  (if (zero? pos) '() (list pos))))
              (unless (or pass fail?) (set! ready #f))
              (set! number (+ 1 number))
              (set! latest ref))))
      (for-each (lambda (spec) (for-each (lambda (pos) (read-one spec pos)) ordinals))
                (get control 'standards))
      ;; Ask the reducer for the effective scope, not the original plan.
      (when (and (equal? mode "sample")
                 (equal? "all" (get (get (run-by-token (state) token) 'control) 'sampling)))
        (let ([rest (list-tail (map add1 (iota qty)) (length ordinals))])
          (for-each (lambda (spec) (for-each (lambda (pos) (read-one spec pos)) rest)) (get control 'standards))))
      (when (and ready latest)
        (submit (format "@qa-~a" token)
                (list 'quality token actor (if rule (caddr rule) "accept") "场景量测结果" latest))))
    (define (callback id cmd)
      (define token (cadr cmd))
      (define r (run-by-token (state) token))
      ;; Stale calendar entries never become physical commands. A real late
      ;; receipt still goes to the state machine and is rejected there.
      (when (and r (= (caddr cmd) (get r 'epoch))
                 (or (not (get r 'boundary)) (< clock (get r 'boundary))))
        (cond
          [(and (eq? 'activity-callback (car cmd)) (equal? (get r 'state) "running"))
           (submit id (cadddr cmd))]
          [(and (eq? 'contact (car cmd)) (equal? (get r 'state) "dispatched"))
           (submit id (list 'ack token))
           (unless (manual? r)
             (submit (format "@start-~a" token) (list 'begin-work token)))]
          [(and (eq? 'contact (car cmd)) (equal? (get r 'state) "accepted"))
           (submit id (list 'begin-work token))]
          [(and (eq? 'device (car cmd)) (equal? (get r 'state) "running"))
           (let ([spec (get (get r 'control) 'standard)] [rule (cadddr cmd)])
             (if (and rule (equal? "partial" (caddr rule)))
                 (submit id (list 'report token (cadddr rule) 0 0))
                 (begin
                   (submit id (list 'finish-work token))
                   (when spec (sample r rule)))))])))
    (define (step time id cmd)
      (set! clock time)
      (case (car cmd)
        [(samples)
         (require! (pair? (cdr cmd)) "需要特性、值和单位")
         (let loop ([xs (cdr cmd)])
           (unless (null? xs)
             (require! (>= (length xs) 3) "需要特性、值和单位")
             ;; Sample fixtures target the compiled plan, including in-scope
             ;; characteristics supplied by operations.specification.
             (require! (and (fixnum? (cadr xs))
                            (exists (lambda (r)
                                      (exists (lambda (op)
                                                (exists (lambda (spec)
                                                          (and (equal? (get spec 'id) (car xs))
                                                               (equal? (get spec 'unit) (caddr xs))))
                                                        (get (operation-control op) 'standards)))
                                              (recipe-ops r))) (recipes f)))
                       "未知检验特性或样本值、单位不符" (car xs))
             (set! fixtures (cons (list-head xs 3) fixtures))
             (loop (cdddr xs))))]
        [(silent)
         (require! (and (= 3 (length cmd)) (for-all string? (cdr cmd))) "静默指令需要作业及工序")
         (set! silent (cons (cdr cmd) silent))]
        [(feedback)
         (require! (and (>= (length cmd) 5) (string? (cadr cmd)) (string? (caddr cmd))
                        (if (equal? (cadddr cmd) "partial") (= 5 (length cmd))
                            (and (member (cadddr cmd) '("reject" "rework" "scrap"))
                                 (= 6 (length cmd)) (fixnum? (list-ref cmd 5)))))
                   "反馈类型、数量或实测参数错误")
         (set! feedback (append feedback (list (cdr cmd))))]
        [(for-first)
         (require! (= (length cmd) 6) "首件整改试制需要工单、首件工序、确认人、说明和凭据")
         (let ([held (filter (lambda (lot)
                               (and (eq? (get lot 'phase) 'held) (assq 'rejection lot)
                                    (equal? (get lot 'order) (cadr cmd))
                                    (equal? (operation-name (op-of f lot)) (caddr cmd)))) (get (state) 'lots))])
           (require! (= 1 (length held)) "必须指向唯一拒收的首件")
           (submit id (cons* 'correct-first (get (car held) 'id) (get (car held) 'rejection) (cdddr cmd))))]
        [(for-workflow)
         (require! (memv (length cmd) '(7 8)) "流程试制需要工单、流程、节点、办理人、结果和凭据")
         (let ([ws (filter (lambda (w) (and (equal? "open" (get w 'state))
                                             (equal? (cadr cmd) (get w 'job))
                                             (equal? (caddr cmd) (get w 'workflow)))) (get (state) 'workflows))])
           (require! (= 1 (length ws)) "必须指向唯一待办流程")
           (submit id (cons* 'workflow-step (get (car ws) 'id) (cdddr cmd))))]
        [(for-processed)
         ;; Resolve only the ticket, not a barcode or an observed quantity.
         (require! (memv (length cmd) '(5 7)) "转序试制需要工单、工序、接收人和凭据")
         (let ([lots (filter (lambda (lot)
                              (and (eq? (get lot 'phase) 'processed) (equal? (get lot 'order) (cadr cmd))
                                   (equal? (operation-name (op-of f lot)) (caddr cmd)))) (get (state) 'lots))])
           (require! (= 1 (length lots)) "必须指向唯一待转序的在制批")
           (submit id (cons* 'move-next (get (car lots) 'id) (get (car lots) 'exit-token) (cdddr cmd))))]
        [(restart)
         (require! (null? (cdr cmd)) "重启指令不接受参数")
         (let ([before (state)])
           (set! engine (boot))
           (require! (equal? before (state)) "恢复状态与日志不符"))]
        [(expiry)
         (require! (char=? #\@ (string-ref id 0)) "班次定时消息由虚拟设备生成")
         (let ([r (run-by-token (state) (cadr cmd))])
           (when (and r (eqv? (get r 'epoch) (caddr cmd)) (eqv? (get r 'boundary) clock))
             (submit id '(tick))))]
        [(confirm-arrival)
         (unless (and (char=? #\@ (string-ref id 0)) (stale-arrival? (state) cmd time)) (submit id cmd))]
        [(contact device activity-callback)
         (require! (char=? #\@ (string-ref id 0)) "设备定时消息由虚拟设备生成")
         (callback id cmd)]
        [else
         (unless (and (char=? #\@ (string-ref id 0)) (eq? 'tick (car cmd)) (not (eqv? time alarm)))
           (submit id (resolve cmd)))])
      (unless loading? (refresh)))
    (define (refresh)
      (carry! (state))
      (for-each schedule-run (get (state) 'runs))
      (let ([boundary (next-boundary f (state))])
        (when (and boundary (not (eqv? boundary alarm)))
          (schedule! q boundary (format "@alarm-~a" boundary) '(tick)))
        (set! alarm boundary)))
    (if seed
        (require! (equal? seed (state)) "生产分支与逐批回放的状态不一致")
        (require! (zero? (get (state) 'seq)) "仿真需要空日志"))
    ;; At the fork, observations for an already-running token must be in
    ;; place before scheduling its first virtual callback.
    ;; Only a leading group of observations may initialize existing WIP.
    ;; Never move a same-tick directive ahead of a preceding order.
    (let ([initializing? (and seed (pair? (get seed 'runs)))])
      (for-each
        (lambda (entry)
          (when (and (= (car entry) clock) (not (memq (car (caddr entry)) '(samples silent feedback))))
            (set! initializing? #f))
          (if (and initializing? (= (car entry) clock))
              (apply step entry)
              (apply schedule! q entry)))
        scenario))
    (set! loading? #f)
    (when seed (refresh))
    (let loop ([limit (if advance 2000 50000)])
      (unless (or (calendar-empty? q) (and advance (or (zero? limit) (arrived? projection))))
        (require! (positive? limit) "仿真超出事件上限")
        ;; A preview includes every callback at the boundary, but no later ones.
        (let ([item (calendar-pop! q)])
          (when (or (not through) (<= (car item) through))
            (apply step item)
            (loop (- limit 1))))))
    (unless through
      (require! (and (null? feedback) (null? silent)) "存在未使用的反馈或静默指令"))
    (state)))
