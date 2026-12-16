(library (mes domain)
  (export initial-state transition domain-error? reject-command
          state-seq state-time state-orders state-blocked state-order
          order-id order-route order-phase order-step order-token
          order-node order-stage order-actions order-exhausted order-ticket order-released order-started order-ended order-failure)
  (import (chezscheme) (mes model) (mes plan))

  ;; All fields are immutable. The token is the sequence number of a dispatch,
  ;; unique across steps and attempts in this stream.
  (define-record-type state (fields seq time entries stops))
  (define-record-type order
    (fields id route operation phase ready-seq token released started ended failure counts))
  (define initial-state (make-state 0 0 '() '()))
  (define (state-orders s) (list-copy (state-entries s)))
  (define (state-blocked s) (list-copy (state-stops s)))
  (define (state-order s id)
    (find (lambda (o) (equal? id (order-id o))) (state-entries s)))
  (define (order-step o)
    (and (order-operation o) (operation-step (order-operation o))))

  (define (order-node o) (and (order-operation o) (operation-id (order-operation o))))
  (define (order-stage o)
    (and (eq? 'pending (order-phase o)) (operation-id (order-operation o))))
  (define (order-ticket o) (and (order-stage o) (order-ready-seq o)))
  (define (order-actions o)
    (if (order-stage o) (map edge-event (operation-edges (order-operation o))) '()))

  (define (exhausted? o edge)
    (let ([count (assq edge (order-counts o))])
      (and count (positive? (edge-limit edge)) (>= (cdr count) (edge-limit edge)))))
  (define (order-exhausted o)
    (if (memq (order-phase o) '(pending running))
        (map edge-event (filter (lambda (e) (exhausted? o e)) (operation-edges (order-operation o))))
        '()))

  (define-condition-type &domain &error make-domain-error domain-error?)
  (define (reject-command message . args)
    (raise (condition (make-domain-error)
                      (make-message-condition message)
                      (make-irritants-condition args))))

  (define (decide plan s cmd)
    (unless (and (list? cmd) (pair? cmd) (pair? (cdr cmd)) (valid-id? (cadr cmd)))
      (reject-command "expected a command with a valid target id"))
    (let* ([id (cadr cmd)] [o (state-order s id)] [args (cddr cmd)])
      (define (require-args n)
        (unless (= n (length args)) (reject-command "wrong argument count" (car cmd))))
      (define (require-phase phase)
        (unless (and o (eq? phase (order-phase o)))
          (reject-command "order is not in the required phase" id phase)))
      (case (car cmd)
        [(release)
         (require-args 1)
         (when o (reject-command "order already exists" id))
         (unless (plan-entry plan (car args)) (reject-command "unknown route" (car args)))
         (cons 'released (cdr cmd))]
        [(block unblock)
         (require-args 0)
         (unless (model-resource (plan-source plan) id) (reject-command "unknown resource" id))
         (let ([block? (eq? (car cmd) 'block)])
           (when (if block? (member id (state-stops s)) (not (member id (state-stops s))))
             (reject-command "resource already in requested state" id))
           (list (if block? 'blocked 'unblocked) id))]
        [(complete fail)
         (require-phase 'running)
         (require-args (if (eq? 'complete (car cmd)) 1 2))
         (unless (eqv? (car args) (order-token o))
           (reject-command "stale or incorrect dispatch token" id (car args)))
         (if (eq? 'complete (car cmd))
             (list 'completed id (car args) (step-id (order-step o)))
             (begin
               (unless (valid-id? (cadr args)) (reject-command "invalid failure reason"))
               (cons 'failed (cdr cmd))))]
        [(signal)
         (require-phase 'pending)
         (require-args 2)
         (unless (and (eqv? (car args) (order-ticket o))
                      (member (cadr args) (order-actions o)))
           (reject-command "stale ticket or unavailable state transition" id))
         (list 'signaled id (car args) (cadr args) (order-stage o))]
        [(retry scrap)
         (require-args 0)
         (require-phase 'held)
         (list (if (eq? 'retry (car cmd)) 'retried 'scrapped) id)]
        [else (reject-command "unknown command" (car cmd))])))

  ;; Reduce exactly one validated event. No clocks, device calls, or storage.
  (define (evolve plan s now event)
    (let ([seq (+ 1 (state-seq s))] [id (cadr event)]
          [orders (state-entries s)] [blocked (state-stops s)])
      (define (next orders blocked) (make-state seq now orders blocked))
      (case (car event)
        [(blocked) (next orders (cons id blocked))]
        [(unblocked) (next orders (remove id blocked))]
        [(released)
         (let* ([route (caddr event)] [entry (plan-entry plan route)])
           (next (cons (make-order id route entry 'waiting seq #f now #f #f #f '()) orders)
                 blocked))]
        [else
         (let* ([o (state-order s id)] [op (order-operation o)]
                [counts (order-counts o)])
           (define (update cursor phase token started ended failure)
             (let ([changed (make-order id (order-route o) cursor phase seq
                                        token (order-released o) started ended failure counts)])
               (next (cons changed (remq o orders)) blocked)))
           ;; Transition counts belong to the order, never to a shared node.
           (define (follow label reason)
             (let* ([edge (operation-edge op label)] [target (edge-target edge)]
                    [limit (edge-limit edge)] [prior (assq edge counts)]
                    [used (if prior (cdr prior) 0)])
               (when (positive? limit)
                 (set! counts (cons (cons edge (+ used 1)) (remq prior counts))))
               (cond
                 [(exhausted? o edge)
                  (update op 'scrapped #f #f now (or reason "超过转换次数上限"))]
                 [(eq? target 'done) (update #f 'done #f #f now #f)]
                 [(eq? target 'scrapped) (update op 'scrapped #f #f now reason)]
                 [(eq? target 'held) (update op 'held #f #f #f reason)]
                 [else (update target (if (operation-step target) 'waiting 'pending)
                               #f #f #f reason)])))
           (case (car event)
             [(dispatched) (update op 'running seq now #f #f)]
             [(completed) (follow "complete" #f)]
             [(failed) (follow "fail" (cadddr event))]
             [(signaled) (follow (cadddr event) (order-failure o))]
             [(retried) (update op 'waiting #f #f #f #f)]
             [(scrapped) (update op 'scrapped #f #f now (order-failure o))]))])))

  ;; Oldest ready step first. Busy resources never hold up unrelated work.
  ;; The temporary index is local to this decision, never shared with a state.
  (define (dispatches s)
    (define used (make-hashtable string-hash string=?))
    (define (resource-of o) (operation-resource (order-operation o)))
    (define (busy id) (hashtable-ref used id 0))
    (define (occupy! id) (hashtable-set! used id (+ 1 (busy id))))
    (define (older? a b) (< (order-ready-seq a) (order-ready-seq b)))
    (for-each
      (lambda (o) (when (eq? (order-phase o) 'running) (occupy! (resource-id (resource-of o)))))
      (state-entries s))
    (let loop ([queue (sort older? (filter (lambda (o) (eq? (order-phase o) 'waiting))
                                            (state-entries s)))]
               [token (+ 1 (state-seq s))] [out '()])
      (if (null? queue) (reverse out)
          (let* ([o (car queue)] [step (order-step o)]
                 [resource (resource-of o)] [id (resource-id resource)])
            (if (or (member id (state-stops s)) (>= (busy id) (resource-capacity resource)))
                (loop (cdr queue) token out)
                (begin
                  (occupy! id)
                  (loop (cdr queue) (+ 1 token)
                        (cons (list 'dispatched (order-id o) token (step-id step)
                                    id (step-duration step)) out))))))))

  ;; A command and the dispatches it enables form one indivisible batch.
  ;; Existing callers may pass a source model. Engines reuse a compiled plan.
  (define (transition model-or-plan s now command)
    (unless (and (integer? now) (exact? now) (<= (state-time s) now 9223372036854775807))
      (reject-command "invalid or decreasing event time" now))
    (let* ([plan (if (plan? model-or-plan) model-or-plan (model->plan model-or-plan))]
           [event (map (lambda (v) (if (string? v) (string->immutable-string v) v))
                       (decide plan s command))]
           [after (evolve plan s now event)]
           [work (dispatches after)])
      (values (fold-left (lambda (s e) (evolve plan s now e)) after work)
              (cons event work)))))
