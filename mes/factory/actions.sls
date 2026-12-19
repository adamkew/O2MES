;; This interpreter never dispatches a nested request. All effects reduce
;; immutable state inside the caller's one journal transaction.
(library (mes factory actions)
  (export run-application action-choices invoke-operation check-action-boundary! verify-count!)
  (import (chezscheme) (mes factory business) (mes factory model) (mes factory flow)
          (mes factory resources) (mes factory recovery) (only (mes factory pieces) pending-slots)
          (only (mes factory evidence) register-evidence))

  (define (run-application run)
    (and run (get run 'control) (cond [(assq 'application (get run 'control)) => cdr] [else #f])))
  (define (facts f s r)
    (define lot (lot-of s (car (get r 'members))))
    (define op (op-of f lot))
    (define kit (get lot 'picked))
    (define (remaining timing)
      (if (not (pair? kit)) 0
          (length (filter (lambda (b) (and (equal? (feed-timing op (get b 'sku)) timing)
                                           (not (assq 'scan b)))) kit))))
    (row 'state (get r 'state) 'qty (get lot 'qty) 'sku (get lot 'sku) 'recipe (get lot 'recipe)
         'step (operation-name op) 'machine (get r 'machine) 'worker (get r 'worker)
         'verified (or (not (operation-program op)) (and (assq 'program-ref r) #t))
         'identified (not (equal? "" (lot-uid lot))) 'pendingSlots (length (pending-slots f lot))
         'pendingScans (remaining "scan") 'pendingManual (remaining "manual")
         'frozen (and (or (member (get lot 'order) (get s 'holds))
                          (member (get lot 'id) (get s 'recalls))) #t)))
  (define (action-choices f s r)
    (define app (run-application r))
    (define context (facts f s r))
    (map (lambda (a)
           (put a 'blocked_by (append (failed-rules (get a 'predicate) context)
                                      (failed-rules (get a 'guard) context))))
         (filter (lambda (a) (equal? (get a 'from) (get r 'state))) (get app 'transitions))))
  ;; A serialized piece must be read by its UID. The WIP ticket is a
  ;; fallback only for a batch that has no physical single-piece identity.
  (define (verify-count! lot code qty)
    (let ([uid (lot-uid lot)])
      (require! (and (equal? code (if (equal? uid "") (get lot 'id) uid))
                     (eqv? qty (get lot 'qty))) "在制条码或实点件数与派工不一致" (get lot 'id))))
  (define (reduce-effect f s command actor reduce)
    ;; These are private transaction effects, never standalone wire verbs.
    (if (memq (car command) '(check-wip check-output))
        (apply (lambda (token code qty ref)
                 (let* ([run (run-by-token s token)] [lot (lot-of s (car (get run 'members)))]
                        [out? (eq? (car command) 'check-output)])
                   (require! (and (equal? (get run 'state) (if out? "running" "accepted"))
                                  (or (not out?) (not (equal? actor (get (get run 'control) 'planner)))))
                             "出站与接收须由不同资源办理，且不可跨状态点交")
                   (verify-count! lot code qty)
                   (emit (register-evidence s ref) 'wip-checked (get lot 'id) token
                         (if out? "output" "input") code qty actor ref))) (cdr command))
        (reduce f s command)))
  (define (invoke-operation f s cmd reduce)
    (require! (>= (length cmd) 4) "制造动作缺少令牌、动作名或操作人")
    (let* ([token (cadr cmd)] [id (caddr cmd)] [actor (cadddr cmd)]
           [r (run-by-token s token)] [app (run-application r)]
           [a (and app (find (lambda (x) (equal? (get x 'id) id)) (action-choices f s r)))])
      (require! (and a (null? (cdr (get r 'members)))
                     (or (equal? actor (get r 'worker))
                         (and (equal? "operator+edge" (get app 'role)) (equal? actor (get r 'machine)))))
                "动作未绑定、状态或规则不允许、执行人不匹配" id)
      (require! (null? (get a 'blocked_by)) "制造动作未满足业务规则" id (get a 'blocked_by))
      (check-resources! f s r)
      (let* ([args (action-arguments a (cddddr cmd))]
             [next (fold-left (lambda (current e) (reduce-effect f current (effect-command e r args) actor reduce))
                              s (get a 'effects))]
             [after (run-by-token next token)] [to (if after (get after 'state) "retired")])
        (require! (equal? to (get a 'to)) "制造动作执行结果与目标状态不符" id)
        ;; Journal events are flat. Prefix the root names with the count of
        ;; action requirements; the remaining names are transition guards.
        (let* ([roots (get (get a 'predicate) 'roots)]
               [lot (lot-of s (car (get r 'members)))]
               ;; A future release may be the first one to consume this fact.
               [observed (put next 'app_observations
                     (cons (row 'seq (+ 1 (get next 'seq)) 'time_ms (get s 'time) 'job (get lot 'order)
                                'wip (get lot 'id) 'actor actor 'token token
                                'link (component-ref (get r 'control) (get lot 'recipe) (operation-name (op-of f lot)) a))
                           (get next 'app_observations)))])
          (apply emit observed 'operation-applied (car (get r 'members)) token (get app 'id) id (get a 'revision)
                 (get r 'state) to actor (get a 'event) (length roots)
                 (append roots (get (get a 'guard) 'roots)))))))

  ;; Guard direct clients and alternate completion paths as well as UI forms.
  ;; An interruption never authorizes a previously forbidden first start.
  (define (check-action-boundary! s cmd)
    (when (and (pair? (cdr cmd)) (fixnum? (cadr cmd))
               (memq (car cmd) '(ack bind-unit fit-input scan-material begin-work consume-input finish-work divert report verify)))
      (let* ([r (run-by-token s (cadr cmd))] [app (run-application r)])
        (when app
          (let ([owned (get app 'commands)])
            (require! (not (or (member (symbol->string (car cmd)) owned)
                               (and (eq? (car cmd) 'report) (member "finish-work" owned))
                               (and (eq? (car cmd) 'verify) (pair? (cddr cmd))
                                    (or (and (member (caddr cmd) '("running" "completed"))
                                             (or (and (member "ack" owned) (equal? "dispatched" (get r 'previous)))
                                                 (and (member "begin-work" owned)
                                                      (member (get r 'previous) '("accepted" "dispatched")))))
                                        (and (equal? (caddr cmd) "completed") (member "finish-work" owned))))))
                      "该能力必须经过工序绑定的业务动作" (car cmd)))))))
)
