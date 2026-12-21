(library (mes factory equipment)
  (export bind-devices rebind-devices devices-covered? device-idle device-discrepancy device-survey confirm-wip device-takeover device-frame record-unit! device-resources bound-machine? check-device-start! check-device-reading! check-device-report! check-device-verify! check-device-restore!)
  (import (chezscheme) (mes factory model) (mes factory flow) (mes factory resources)
          (mes factory recovery) (mes factory evidence) (only (mes factory operations) operations-settled?) (only (mes factory pieces) available-uid?)
          (only (mes factory mom production) hold-job) (only (mes metamodel) valid-id?))

  ;; Versioned deployment extension. An ordinary project, a scenario and an
  ;; observer have no bindings. The live writer authenticates the adapter.
  (define (bound-machine? s id) (assoc id (get s 'devices)))
  (define (device-resources f)
    (define ops (filter operation-device (apply append (map recipe-ops (recipes f)))))
    (map asset-id
         (filter (lambda (a)
                   (exists (lambda (op)
                             (and (asset-has-pool? a (operation-machine-pool op))
                                  (asset-eligible? op a (operation-machine-pool op)))) ops))
                 (assets f))))
  (define (devices-covered? f links)
    (for-all (lambda (id)
               (let ([binding (assoc id links)]
                     [asset (ops-find (factory-operations f) 'physicalAssets 'equipment id)])
                 (and binding asset (equal? (cdr binding) (get asset 'serial)))))
             (device-resources f)))
  (define (checked-bindings f pairs initial?)
    (let loop ([xs pairs] [acc '()])
      (if (null? xs)
          (let ([expected (device-resources f)])
            (require! (and (or (not initial?) (null? expected) (= (length expected) (length acc)))
                           (devices-covered? f acc)) "设备绑定须覆盖工艺声明的全部执行资源")
            (reverse acc))
          (let* ([machine (car xs)] [serial (cadr xs)]
                 [asset (ops-find (factory-operations f) 'physicalAssets 'equipment machine)])
            (require! (and asset (equal? (get asset 'serial) serial) (not (assoc machine acc)))
                      "设备实物序号不匹配或重复")
            (loop (cddr xs) (cons (cons machine serial) acc))))))

  (define (bind-devices f s . pairs)
    (require! (and (factory-operational? f) (null? (get s 'devices))
                   (null? (get s 'jobs)) (null? (get s 'runs))
                   (pair? pairs) (even? (length pairs))) "设备须在首次下单前一次性绑定")
    (apply emit (put s 'devices (checked-bindings f pairs #t)) 'devices-bound-v1 pairs))
  ;; An authenticated adapter replaces the entire set at a settled head.
  ;; A spare must be registered before activation; an old resource must be
  ;; removed from mandatory routes before decommissioning. Never edit history.
  (define (rebind-devices f s expected ref reason . pairs)
    (require! (and (factory-operational? f) (operations-settled? s)) "设备变更前须结清生产现场")
    (require! (and (eqv? expected (get s 'seq)) (valid-id? reason) (not (equal? reason "-"))
                   (even? (length pairs))) "设备变更序号、原因或清单不符")
    (let ([links (checked-bindings f pairs #f)] [prior (get s 'devices)])
      (require! (not (and (= (length prior) (length links)) (for-all (lambda (p) (member p prior)) links)))
                "设备绑定没有变更")
      (apply emit (put (register-evidence s ref) 'devices links) 'devices-rebound expected ref reason pairs)))

  (define (cycle s token)
    (find (lambda (x) (eqv? (get x 'token) token)) (get s 'cycles)))
  ;; A missing connection is not a machine release. A new observation must
  ;; match this retained unit and this particular interruption, even if
  ;; the same attempt loses contact again before its next sample.
  (define (check-device-verify! s token outcome)
    (let ([r (run-by-token s token)] [x (cycle s token)])
      (when (and r (get r 'device_controlled))
        (require! (and x (not (assq 'review x))
                       (or (and (equal? outcome "completed") (equal? (get x 'phase) "complete"))
                           (and (equal? outcome "running") (get r 'signal)
                                (equal? (get x 'phase) "ready")
                                (eqv? (get x 'witness_epoch) (get r 'epoch)))))
                  "已绑定设备须取得本次中断的设备回执，不能人工推断开工或停机"))))

  ;; The adapter has positively cancelled this exact request before loading.
  ;; Retire the token; do not put it back on the wire on restart. A planner
  ;; must explicitly release the held job. A mere absence of frames is NOT idle.
  (define (device-idle f s epoch token machine serial job id ref)
    (define r (execution-run s token 'verify-running))
    (define x (cycle s token))
    (define lot (lot-of s id))
    (require! (and (get r 'device_controlled) (equal? (bound-machine? s machine) (cons machine serial))
                   (equal? (get r 'machine) machine) (equal? (get r 'members) (list id))
                   (equal? job (get lot 'order)) (eqv? epoch (get r 'epoch))
                   (get r 'signal) (or (not x) (member (get x 'phase) '("claim" "queued"))))
              "撤销回执与未装载的派工或本次中断不一致")
    (let* ([s (register-evidence s ref)]
           [s (if x (replace-cycle s x (put x 'phase "cancelled" 'ref ref)) s)]
           [s (emit s 'device-idle epoch token machine serial job id ref)]
           [s (emit (put (close-visits s r "interrupted") 'runs (remq r (get s 'runs)))
                    'interrupted token "cancelled-before-start" 0)]
           [s (change s 'lots (put (clear-kit-scans lot) 'phase 'waiting 'reason ""))])
      (if (member job (get s 'holds)) s (hold-job f s job ref))))
  (define (check-device-restore! s asset)
    (for-each
      (lambda (r)
        (let ([x (cycle s (get r 'token))])
          (when (and x (equal? (get x 'machine) asset) (assq 'action x)
                     (equal? (get x 'phase) "fault"))
            (error 'restore "故障设备尚未回传恢复凭据"))))
      (get s 'runs)))
  (define (check-device-start! s token)
    (let ([r (run-by-token s token)] [x (cycle s token)])
      (when (and r (get r 'device_controlled))
        (require! (and x (equal? "queued" (get x 'phase))) "设备尚未确认排队"))))
  (define (check-device-report! s r)
    (when (get r 'device_controlled)
      (let ([x (cycle s (get r 'token))])
        (require! (and x (equal? "complete" (get x 'phase))) "尚未收到设备完工回执"))))
  (define (check-device-reading! s token id rev value unit . rest)
    (let* ([r (run-by-token s token)]
           [x (and r (find (lambda (x)
                             (and (equal? (get r 'members) (list (get x 'lot)))
                                  (equal? (get x 'phase) "complete") (equal? (get x 'metric) id)))
                           (get s 'cycles)))])
      (when x
        (require! (and (eqv? value (get x 'value)) (equal? unit (get x 'unit)))
                  "复核值与该批次设备读数不一致"))))

  (define (record-unit! f s r lot piece stage ref)
    (define token (get r 'token))
    (define key (visit-id r lot))
    (define d (operation-device (op-of f (lot-of s lot))))
    (define item (lot-of s lot))
    (define labels (lot-labels item))
    (define known (and (assq 'uid item) (get item 'uid)))
    (define sites (separation-sites f item (op-of f item)))
    ;; A visit counts operations, but the workpiece belongs to the material.
    ;; Preserve the first observed order for inspection and partitioning.
    (define bound
      (if (or (not (equal? stage "begin")) (member piece labels)) s
          (begin
            (when sites
              (require! (and (< (length labels) (length sites)) (equal? piece (list-ref sites (length labels))))
                        "实扫坐标与载体或固定位置不符" lot piece))
            (require! (and (not (equal? piece "-")) (< (length labels) (get item 'qty))
                           (or (not known) (equal? known piece))
                           (or (equal? known piece) (available-uid? s piece)))
                      "工件号与该在制批已登记的实物不符或已占用" piece)
            (change (if known s (put s 'identities (cons (cons lot piece) (get s 'identities))))
                    'lots (put item 'labels (append labels (list piece)))))))
    (define next (record-activity (emit bound 'unit-evidence token lot piece stage ref)
                                  'visit-unit key piece stage))
    (cond
      [(and d (equal? (get d 'action) "transfer") (member stage '("begin" "end")))
       (record-activity next (if (equal? stage "begin") 'cargo-loaded 'cargo-delivered)
                        key lot token (get r 'machine) piece (get d 'origin) (get d 'destination))]
      [(and d (equal? (get d 'action) "putaway") (equal? stage "end"))
       (emit next 'putaway-confirmed token lot piece (get r 'machine) (get d 'destination) ref)]
      [else next]))

  ;; A dispute locks the original visit. No synthetic completion, release,
  ;; new start or ordinary device frame may resolve it.
  (define (replace-cycle s old x)
    (put s 'cycles (cons x (remq old (get s 'cycles)))))
  (define (device-discrepancy f s token epoch reason observed ref)
    (define x (cycle s token))
    (define r (execution-run s token 'verify-running))
    (define d (and x (operation-device (op-of f (lot-of s (get x 'lot))))))
    (require! (and d (get r 'signal) (member (get r 'previous) '("running" "paused"))
                   (equal? (get r 'cause) "lost") (eqv? (get r 'epoch) epoch)
                   (not (assq 'review x)) (member (get x 'phase) '("start" "sample" "ready"))
                   (valid-id? observed)
                   (or (and (equal? reason "missing") (equal? observed "-"))
                       (and (equal? reason "conflict") (not (equal? observed "-"))
                            (not (equal? observed (get x 'piece))))))
              "设备异常与当前失联派工不匹配")
    (emit (replace-cycle (register-evidence s ref) x
            (put x 'review reason 'observed observed 'review_ref ref 'review_epoch epoch
                   'review_mode (get d 'discrepancy)))
          'device-discrepancy token epoch reason observed ref))

  ;; Validate the independent observation as a complete transition on
  ;; immutable state. Commit only its evidence until the field check.
  (define (resolve-device f s epoch token phase elapsed state detail metric value unit ref actor manual? echo)
    (define x (cycle s token))
    (define lot (get x 'lot))
    (define d (operation-device (op-of f (lot-of s lot))))
    (define done? (equal? phase "complete"))
    (define (observe current)
      (apply device-frame f current token (get x 'machine) (get x 'job) lot phase (get x 'piece)
             elapsed state detail metric value unit ref (get d 'origin) (get d 'destination) echo))
    (require! (and d (member phase '("ready" "complete"))
                   (member (get x 'phase) '("start" "sample" "ready"))
                   (if manual?
                       (and (assq 'review x) (eqv? (get x 'review_epoch) epoch)
                            (equal? (get d 'discrepancy) "onsite"))
                       (and (not (assq 'review x)) (equal? (get d 'reconnect) "verified"))))
              "工序未允许接管或须先完成现场核实")
    (let* ([base (if manual? (replace-cycle s x (remq (assq 'review x) x)) s)]
           [checked (if done? base (observe base))]
           [next (reconnect-run f checked token epoch (if done? "completed" "running") ref actor)])
      (if done? (observe next) next)))

  (define (match-holder! x machine job lot piece from to)
    (require! (and x (equal? (map (lambda (k) (get x k)) '(machine job lot piece origin destination))
                             (list machine job lot piece from to)))
              "设备、工单、工件或交接位置不匹配"))
  (define (device-takeover f s epoch token machine job lot phase piece elapsed state detail metric value unit ref from to . echo)
    (define x (cycle s token))
    (define next
      (if (equal? phase "start")
          ;; A delayed first start cannot be used as an ordinary frame while
          ;; unknown. Require an epoch-scoped adapter observation instead.
          (begin
            (match-holder! x machine job lot "-" from to)
            (require! (equal? (get x 'phase) "queued") "不是等待首帧的派工")
            (apply device-frame f (reconnect-run f s token epoch "running" ref "@device")
                   token machine job lot phase piece elapsed state detail metric value unit ref from to echo))
          (begin
            (match-holder! x machine job lot piece from to)
            (resolve-device f s epoch token phase elapsed state detail metric value unit ref "@device" #f echo))))
    (emit next 'device-takeover token machine job lot piece epoch phase ref))

  (define (device-survey f s epoch token machine job lot phase piece elapsed state detail metric value unit ref from to . echo)
    (define x (cycle s token))
    (match-holder! x machine job lot piece from to)
    (require! (not (assq 'survey_ref x)) "本次失联已有独立实证")
    (resolve-device f s epoch token phase elapsed state detail metric value unit ref "@device" #t echo)
    (apply emit (replace-cycle (register-evidence s ref) x
            (put x 'survey_phase phase 'survey_elapsed elapsed 'survey_state state 'survey_detail detail
                   'survey_metric metric 'survey_value value 'survey_unit unit 'survey_ref ref 'survey_echo echo))
          'device-survey token epoch machine job lot piece phase elapsed state detail metric value unit ref from to echo))

  (define (confirm-wip f s token epoch actor serial piece survey ref)
    (define x (cycle s token))
    (define r (execution-run s token 'verify-running))
    (require! (and x (assq 'review x) (assq 'survey_ref x) (equal? (get x 'survey_ref) survey)
                   (eqv? (get x 'review_epoch) epoch) (eqv? (get r 'epoch) epoch))
              "缺少本次中断的独立设备实证")
    (require! (and (equal? actor (get (get r 'control) 'planner)) (on-duty? f s actor))
              "须由当班调度员核实")
    (require! (and (equal? serial (cdr (bound-machine? s (get x 'machine))))
                   (equal? piece (get x 'piece)))
              "现场扫码与原设备或原工件不一致")
    (emit (resolve-device f s epoch token (get x 'survey_phase) (get x 'survey_elapsed)
                          (get x 'survey_state) (get x 'survey_detail) (get x 'survey_metric)
                          (get x 'survey_value) (get x 'survey_unit) ref actor #t (get x 'survey_echo))
          'wip-confirmed token epoch actor serial piece (get x 'review_ref) survey ref (get x 'survey_phase)))

  ;; One dispatch, one item. The start and end of the unit visit and the
  ;; release signal are committed with their originating device frames.
  (define (device-frame f s token machine job lot phase piece elapsed state detail metric value unit ref from to . echo)
    (define contract (operation-device (op-of f (lot-of s lot))))
    (define r (run-by-token s token))
    (define old (cycle s token))
    (define prior (and old (get old 'phase)))
    (define binding (bound-machine? s machine))
    (define last-completed
      (and contract (equal? phase "claim")
           (find (lambda (x) (and (equal? (get x 'lot) lot) (equal? (get x 'phase) "complete")))
                 (get s 'cycles))))
    (define asset (ops-find (factory-operations f) 'physicalAssets 'equipment machine))
    (define (visit next action)
      (record-unit! f next r lot piece action ref))
    (require! (not (and old (assq 'review old))) "在制存在证据异常，须先现场核实")
    (when last-completed
      (require! (and (assoc 'destination last-completed)
                     (equal? (get last-completed 'destination) (get contract 'origin)))
                "前次设备交付位置与本次取件位置不一致"))
    ;; For a programmed operation the adapter must repeat the observed
    ;; version, digest and actual settings at start, recovery and completion.
    (require! (and (equal? from (if contract (get contract 'origin) "-"))
                   (equal? to (if contract (get contract 'destination) "-"))
                   (equal? echo (if (and r (assq 'program-echo r) (get r 'program-echo)
                                         (member phase '("start" "ready" "complete")))
                                    (get r 'program-echo) '())))
              "交接位置或实际执行程序、摘要及参数不一致")
    (when (and contract (equal? phase "complete"))
      (require! (and (equal? metric (get contract 'metric)) (equal? unit (get contract 'unit))
                     (or (equal? (get contract 'action) "process") (eqv? value 1)))
                "回执特性、单位或交付量与工艺不符"))
    (require! (and binding asset (equal? (cdr binding) (get asset 'serial))
                   r (get r 'device_controlled) (get r 'signal) (not (get r 'independent))
                   (equal? machine (get r 'machine)) (equal? (list lot) (get r 'members))
                   (equal? job (get (lot-of s lot) 'order)) (= 1 (get (lot-of s lot) 'qty))
                   (equal? (operation-visit (op-of f (lot-of s lot))) "unit")
                   (equal? "confirmed" (get (get (get r 'control) 'strategy) 'mode)))
              "设备回执与当前派工、批次或单件策略不匹配")
    (require! (and (for-all valid-id? (list phase piece state detail metric unit))
                   (fixnum? value) (<= -2147483648 value 2147483647)
                   (fixnum? elapsed) (<= 0 elapsed 9007199254740991)
                   (or (and (equal? metric "-") (equal? unit "-") (zero? value))
                       (and (equal? phase "complete") (not (equal? metric "-")) (not (equal? unit "-")))))
              "设备数据格式错误")
    (cond
      [(equal? phase "ready")
       (require! (and old (equal? (get r 'state) "unknown")
                      (member (get r 'previous) '("running" "paused"))
                      (member prior '("start" "sample" "fault" "ready"))
                      (not (eqv? (get r 'epoch) (cond [(assq 'witness_epoch old) => cdr] [else #f])))
                      (equal? state "Executing") (not (equal? piece "-"))
                      (equal? piece (get old 'piece)) (>= elapsed (get old 'elapsed_ms)))
                 "恢复凭据不匹配或重复")]
      [(member phase '("claim" "queued"))
        (require! (and (member (get r 'state) '("dispatched" "accepted" "running"))
                       (equal? piece "-") (zero? elapsed)
                       (if (equal? phase "claim") (not old) (equal? prior "claim")))
                  "重复派工或设备未认领")]
      [else
          (require! (and (equal? (get r 'state) "running") (not (equal? piece "-"))
                         old (> elapsed (get old 'elapsed_ms))
                         (or (not (equal? phase "start")) (equal? state "Executing"))
                         (or (not (equal? phase "complete")) (equal? state "Idle"))
                         (if (equal? phase "start")
                             (and (equal? prior "queued")
                                  (for-all (lambda (x)
                                             (or (equal? (get x 'piece) "-")
                                                 (eq? (equal? lot (get x 'lot)) (equal? piece (get x 'piece)))))
                                           (get s 'cycles)))
                             (and (member phase '("sample" "complete" "fault"))
                                  (member prior '("start" "sample" "ready")) (equal? piece (get old 'piece)))))
                    "设备尚未开工、工件错误或回执顺序错误")
          (check-resources! f s r)])
    (when (equal? phase "complete")
      (let ([w (lot-of s lot)])
        (require! (or (not (pair? (get w 'picked)))
                      (for-all (lambda (b) (equal? (feed-timing (op-of f w) (get b 'sku)) "finish"))
                               (get w 'picked))) "设备放行前须确认手工实耗")))
    (let* ([x (row 'token token 'machine machine 'job job 'lot lot 'phase phase 'piece piece
                   'elapsed_ms elapsed 'state state 'detail detail 'metric metric 'value value 'unit unit 'ref ref)]
           [x (if contract (put x 'origin from 'destination to
                                      'action (get contract 'action)) x)]
           [x (if (assq 'program-ref r) (put x 'program_ref (get r 'program-ref)) x)]
           [x (if (equal? phase "ready") (put x 'witness_epoch (get r 'epoch)) x)]
           [next (apply emit (put (register-evidence s ref) 'cycles (cons x (remq old (get s 'cycles))))
                        'device-frame-v2 token machine job lot phase piece elapsed state detail metric value unit ref from to echo)])
      (cond [(and contract (equal? phase "fault")) (stop-asset f next machine 'fault)]
            [(equal? phase "start")
             (let ([started (update-run next r 'awaiting_start #f
                                       'finish (+ (get s 'time) (get r 'remaining)))])
               (begin-materials f (visit (admit-visits f started r) "begin") (list lot)))]
            [(equal? phase "complete") (release-machine f (consume f (visit next "end") lot "finish") token machine ref)]
            [else next]))))
