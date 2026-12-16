(library (mes domain)
  (export initial-state transition domain-error? reject-command
          state-seq state-time state-orders state-blocked state-order
          order-id order-route order-phase order-step order-token
          order-released order-started order-ended order-failure)
  (import (chezscheme) (mes model))

  ;; All fields are immutable. The token is the sequence number of a dispatch,
  ;; unique across steps and attempts in this stream.
  (define-record-type state (fields seq time entries stops))
  (define-record-type order
    (fields id route remaining phase ready-seq token released started ended failure))
  (define initial-state (make-state 0 0 '() '()))
  (define (state-orders s) (list-copy (state-entries s)))
  (define (state-blocked s) (list-copy (state-stops s)))
  (define (state-order s id)
    (find (lambda (o) (equal? id (order-id o))) (state-entries s)))
  (define (order-step o)
    (and (pair? (order-remaining o)) (car (order-remaining o))))

  (define-condition-type &domain &error make-domain-error domain-error?)
  (define (reject-command message . args)
    (raise (condition (make-domain-error)
                      (make-message-condition message)
                      (make-irritants-condition args))))

  (define (decide m s cmd)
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
         (unless (model-route m (car args)) (reject-command "unknown route" (car args)))
         (cons 'released (cdr cmd))]
        [(block unblock)
         (require-args 0)
         (unless (model-resource m id) (reject-command "unknown resource" id))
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
        [(retry scrap)
         (require-args 0)
         (require-phase 'held)
         (list (if (eq? 'retry (car cmd)) 'retried 'scrapped) id)]
        [else (reject-command "unknown command" (car cmd))])))

  ;; Reduce exactly one validated event. No clocks, device calls, or storage.
  (define (evolve m s now event)
    (let ([seq (+ 1 (state-seq s))] [id (cadr event)]
          [orders (state-entries s)] [blocked (state-stops s)])
      (define (next orders blocked) (make-state seq now orders blocked))
      (case (car event)
        [(blocked) (next orders (cons id blocked))]
        [(unblocked) (next orders (remove id blocked))]
        [(released)
         (let* ([route (caddr event)] [steps (route-steps (model-route m route))])
           (next (cons (make-order id route steps 'waiting seq #f now #f #f #f) orders)
                 blocked))]
        [else
         (let* ([o (state-order s id)] [steps (order-remaining o)])
           (define (update remaining phase token started ended failure)
             (let ([changed (make-order id (order-route o) remaining phase seq
                                        token (order-released o) started ended failure)])
               (next (cons changed (remq o orders)) blocked)))
           (case (car event)
             [(dispatched) (update steps 'running seq now #f #f)]
             [(completed)
              (if (null? (cdr steps))
                  (update '() 'done #f #f now #f)
                  (update (cdr steps) 'waiting #f #f #f #f))]
             [(failed) (update steps 'held #f #f #f (cadddr event))]
             [(retried) (update steps 'waiting #f #f #f #f)]
             [(scrapped) (update steps 'scrapped #f #f now (order-failure o))]))])))

  ;; Oldest ready step first. Busy resources never hold up unrelated work.
  ;; The temporary index is local to this decision, never shared with a state.
  (define (dispatches m s)
    (define used (make-hashtable string-hash string=?))
    (define (resource-of o) (step-resource (order-step o)))
    (define (busy id) (hashtable-ref used id 0))
    (define (occupy! id) (hashtable-set! used id (+ 1 (busy id))))
    (define (older? a b) (< (order-ready-seq a) (order-ready-seq b)))
    (for-each
      (lambda (o) (when (eq? (order-phase o) 'running) (occupy! (resource-of o))))
      (state-entries s))
    (let loop ([queue (sort older? (filter (lambda (o) (eq? (order-phase o) 'waiting))
                                            (state-entries s)))]
               [token (+ 1 (state-seq s))] [out '()])
      (if (null? queue) (reverse out)
          (let* ([o (car queue)] [step (order-step o)] [id (resource-of o)])
            (if (or (member id (state-stops s))
                    (>= (busy id) (resource-capacity (model-resource m id))))
                (loop (cdr queue) token out)
                (begin
                  (occupy! id)
                  (loop (cdr queue) (+ 1 token)
                        (cons (list 'dispatched (order-id o) token (step-id step)
                                    id (step-duration step)) out))))))))

  ;; A command and the dispatches it enables form one indivisible batch.
  (define (transition m s now command)
    (unless (and (integer? now) (exact? now) (<= (state-time s) now 9223372036854775807))
      (reject-command "invalid or decreasing event time" now))
    (let* ([event (map (lambda (v) (if (string? v) (string->immutable-string v) v))
                       (decide m s command))]
           [after (evolve m s now event)]
           [work (dispatches m after)])
      (values (fold-left (lambda (s e) (evolve m s now e)) after work)
              (cons event work)))))
