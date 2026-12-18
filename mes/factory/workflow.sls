(library (mes factory workflow)
  (export divert workflow-step workflow-quality workflow-actors workflow-status)
  (import (chezscheme) (mes factory model) (mes factory flow) (mes factory resources)
          (mes factory recovery) (only (mes factory evidence) register-evidence)
          (only (mes metamodel) valid-id?))

  (define (meaningful? x) (and (valid-id? x) (not (equal? x "-"))))
  (define (hook op what)
    (find (lambda (h) (equal? what (get h 'event))) (operation-hooks op)))
  ;; A workflow holds one physical lot. It never dispatches a parallel
  ;; copy of it, nor does it edit the interrupted attempt.
  (define (start f s run lot h reason ref)
    (define token (get run 'token))
    (define current (lot-of s (get lot 'id)))
    (define id (format "WF-~a" token))
    (define instance
      (put h 'id id 'token token 'job (get lot 'order) 'lot (get lot 'id) 'recipe (get lot 'recipe)
           'uid (if (assq 'uid lot) (get lot 'uid) "") 'origin (operation-name (op-of f lot))
           'resume (operation-name (op-of f current)) 'machine (get run 'machine)
           'initiator (get run 'worker) 'opened (get s 'time) 'entered_ms (get s 'time) 'reason reason 'reference ref 'state "open" 'position 1 'history '()))
    (require! (and (= (get lot 'qty) 1) (eq? 'waiting (get current 'phase))) "流程需要独立待派单件")
    (emit (change (put s 'workflows (cons instance (get s 'workflows)))
                  'lots (put current 'phase 'workflow 'reason ""))
          'workflow-opened id token (get lot 'id) (get h 'workflow) (get h 'event) reason ref))
  (define (divert f s token actor reason ref)
    (define run (execution-run s token 'begin-work))
    (define lot (lot-of s (car (get run 'members))))
    (define h (hook (op-of f lot) "divert"))
    (require! (and h (null? (cdr (get run 'members))) (equal? actor (get run 'worker))
                   (meaningful? reason)) "离线流程、人员或原因不符")
    (check-resources! f s run)
    (let* ([s (register-evidence (close-visits s run "interrupted") ref)]
           [s (emit (put s 'runs (remq run (get s 'runs))) 'interrupted token "divert" 0)]
           [s (change s 'lots (put (clear-kit-scans lot) 'phase 'waiting 'group #f 'target #f 'reason ""))])
      (start f s run lot h reason ref)))
  (define (current-stage instance) (list-ref (get instance 'stages) (- (get instance 'position) 1)))
  ;; The deadline is relative to entry into this node, not process start.
  ;; The logical clock can change responsibility, never auto-approve a step.
  (define (overdue? s w)
    (let ([at (workflow-deadline w)]) (and at (>= (get s 'time) at))))
  (define (responsible s w)
    (let ([node (current-stage w)])
      (if (overdue? s w) (get (car (get node 'deadlines)) 'skill) (get node 'skill))))
  (define (workflow-status f s w)
    (if (equal? (get w 'state) "open")
        (put w 'actors (workflow-actors f s w) 'due_ms (workflow-deadline w) 'overdue (overdue? s w)
               'active_skill (responsible s w))
        (put w 'actors '())))
  (define (workflow-actors f s w)
    (if (not (equal? "open" (get w 'state))) '()
        (let ([step (current-stage w)])
          (map (lambda (p) (get p 'resource))
               (filter (lambda (p)
                         (and (available-actor? f s p (responsible s w))
                              (or (not (member (get step 'action) '("review" "authorize")))
                                  (and (not (equal? (get p 'resource) (get w 'initiator)))
                                       (not (exists (lambda (x) (and (not (= (get x 'position) (get w 'position)))
                                                                     (equal? (get x 'actor) (get p 'resource))))
                                                    (get w 'history)))))))
                       (get (factory-operations f) 'people))))))
  (define (workflow-step f s id position actor result ref . previous)
    (define w (find-row (get s 'workflows) id))
    (define lot (lot-of s (get w 'lot)))
    (define done (= (get w 'position) (length (get w 'stages))))
    (require! (and (eqv? position (get w 'position)) (eq? (get lot 'phase) 'workflow)
                   (equal? (get w 'resume) (operation-name (op-of f lot)))
                   (member actor (workflow-actors f s w)) (meaningful? result)) "流程已变化、办理人不合格或缺少结果")
    ;; An old release form must not clear a newer hold at the same stage.
    (require! (equal? previous (if (assq 'hold_ref w) (list (get w 'hold_ref)) '()))
              "暂缓记录已变化，须核对最新暂缓凭据")
    (let* ([node (current-stage w)]
           [decision? (equal? (get node 'action) "authorize")]
           [held? (and decision? (equal? result "hold"))]
           [options (get node 'outcomes)]
           [branch (find (lambda (o) (equal? result (get o 'result))) options)]
           [target (and branch (get branch 'target))]
           [next-position
            (if (null? options) (+ position 1)
                (begin
                  (require! target "结果不属于此节点的可选分支" result)
                  (let loop ([rest (list-tail (get w 'stages) position)] [i (+ position 1)])
                    (require! (pair? rest) "分支目标丢失" target)
                    (if (and (equal? (get (car rest) 'owner) (get node 'owner))
                             (equal? (get (car rest) 'id) target)) i (loop (cdr rest) (+ i 1))))))]
           [entry (put node 'position position 'actor actor 'result result 'reference ref 'time_ms (get s 'time)
                            'active_skill (responsible s w) 'overdue (overdue? s w) 'target target)]
           [status (cond [(or held? (not done)) "open"] [(equal? "rework" (get w 'event)) "verifying"] [else "closed"])]
           [w (put (if held? (put w 'hold_ref ref) (remq (assq 'hold_ref w) w))
                   'state status 'history (append (get w 'history) (list entry))
                   'entered_ms (if held? (get w 'entered_ms) (get s 'time))
                   'position (if (or held? done) position next-position))]
           [s (emit (change (register-evidence s ref) 'workflows w)
                    (if held? 'workflow-held 'workflow-advanced) id position (get node 'id) actor result ref)]
           [s (if (get entry 'overdue) (emit s 'workflow-delegated id position (get entry 'active_skill) actor ref) s)]
           [s (if target (emit s 'workflow-routed id position result next-position target) s)])
      (when (equal? "repair" (get node 'action))
        (let ([r (find-row (get s 'repairs) result)])
          (require! (and (equal? (get r 'machine) (get w 'machine)) (eq? (get r 'phase) 'closed)
                         (>= (get r 'opened) (get w 'opened)))
                    "需要该设备在流程启动后新建且已验收的维修单")))
      (require! (or (not decision?) held? (equal? result "release")) "独立放行只接受暂缓或放行决定")
      (if (or held? (not done)) s
          (emit (change s 'lots (put lot 'phase 'waiting 'ready (get s 'seq)))
                'workflow-returned id (get w 'lot) (get w 'resume) status))))
  ;; Only a new measurement and disposition on the original inspection
  ;; can settle a corrective action. Another rejection leaves a failed case.
  (define (workflow-quality f before after token action reason ref)
    (define r (run-by-token before token))
    (define lot (lot-of before (car (get r 'members))))
    (define op (op-of f lot))
    (define h (and (equal? action "rework") (hook op action)))
    (define next
      (fold-left (lambda (s w)
                   (if (and (equal? (get w 'state) "verifying") (not (= token (get w 'token)))
                            (equal? (get lot 'id) (get w 'lot))
                            (or (equal? action "scrap") (equal? (operation-name op) (get w 'origin))))
                       (let ([result (if (equal? action "accept") "closed" "failed")])
                         (emit (change s 'workflows (put w 'state result 'verification ref 'verified_ms (get s 'time)))
                               'workflow-verified (get w 'id) token result ref))
                       s)) after (get after 'workflows)))
    (if h (start f next r lot h reason ref) next)))
