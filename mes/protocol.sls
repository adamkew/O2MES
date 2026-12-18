(library (mes protocol)
  (export snapshot frame-info model-info plan-info event-info parse-request handle-request
          json-error parse-json render-json)
  (import (chezscheme) (swish json) (mes domain) (mes behavior) (mes model) (mes plan) (mes engine) (mes journal))

  (define (render-json obj)
    (json:object->string obj #f (json:write-options [json5? #f])))
  (define (parse-json line)
    (guard (e [else (reject-command "invalid JSON")])
      (json:string->object line (json:read-options [json5? #f]))))
  (define (json-error message)
    (json:make-object [ok #f] [error message]))

  (define (model-info m)
    (json:make-object [ok #t] [name (model-name m)] [version (model-version m)]
      [resources (map resource-id (model-resources m))]
      [routes (map route-id (model-routes m))]))

  ;; Enumerate the target graph once. Never walk until "next" is empty:
  ;; inspection and rework may return to the same operation repeatedly.
  (define (plan-info plan)
    (define m (plan-source plan))
    (define (resource-info r)
      (json:make-object [id (resource-id r)] [capacity (resource-capacity r)]))
    (define (op-info op)
      (let ([next (operation-next op)])
        (json:make-object [step (operation-id op)] [resource (resource-id (operation-resource op))]
          [duration_ms (step-duration (operation-step op))]
          [next (if next (operation-id next) 'null)])))
    (define (route-info r)
      (json:make-object [id (route-id r)] [entry (operation-id (plan-entry plan (route-id r)))]
        [operations (map op-info (filter operation-step (plan-nodes plan (route-id r))))]))
    (define (trace op)
      (define kind (if (operation-step op) "step" "state"))
      (define source (list (operation-route op) kind (operation-id op)))
      (define (edge-info e)
        (let ([target (edge-target e)] [f (edge-source e)])
          (json:make-object [event (edge-event e)] [limit (edge-limit e)]
            [to (if (symbol? target)
                    (case target [(done) "@done"] [(scrapped) "@scrap"] [(held) "@held"])
                    (operation-id target))]
            [implicit (not f)]
            [source (if f (list (operation-route op) "flow" (flow-from f) (flow-event f)) source)])))
      (json:make-object [source source] [id (operation-id op)] [kind kind]
        [route (operation-route op)] [edges (map edge-info (operation-edges op))]))
    (json:make-object [ok #t] [name (model-name m)] [version (model-version m)]
      [resources (map resource-info (model-resources m))]
      [routes (map route-info (model-routes m))]
      [trace (apply append (map (lambda (r) (map trace (plan-nodes plan (route-id r))))
                                (model-routes m)))]))

  (define (order-info o)
    (let ([step (order-step o)])
      (json:make-object
        [id (order-id o)] [route (order-route o)]
        [phase (symbol->string (order-phase o))]
        [step (if step (step-id step) 'null)]
        [resource (if step (step-resource step) 'null)]
        [stage (or (order-stage o) 'null)] [ticket (or (order-ticket o) 'null)]
        [actions (order-actions o)] [exhausted (order-exhausted o)]
        [token (or (order-token o) 'null)]
        [released_ms (order-released o)] [started_ms (or (order-started o) 'null)]
        [ended_ms (or (order-ended o) 'null)] [failure (or (order-failure o) 'null)])))

  (define (snapshot model state mode)
    (let ([orders (state-orders state)])
      (define (terminal? o) (and (memq (order-phase o) '(done scrapped)) #t))
      (json:make-object
        [ok #t] [model (model-name model)] [version (model-version model)]
        [mode (symbol->string mode)] [seq (state-seq state)] [time_ms (state-time state)]
        [tasks (map task-info (filter values (map order-task orders)))]
        [settled (for-all terminal? orders)] [blocked (state-blocked state)]
        [orders (map order-info (sort (lambda (a b) (string<? (order-id a) (order-id b))) orders))])))

  ;; Show only the final state of each affected order. For example, one batch
  ;; can complete step A and immediately dispatch step B of the same order.
  (define (frame-info state events)
    (define ids (make-hashtable string-hash string=?))
    (for-each
      (lambda (event)
        (unless (memq (car event) '(blocked unblocked))
          (hashtable-set! ids (cadr event) #t)))
      events)
    (json:make-object [time_ms (state-time state)] [seq (state-seq state)]
      [blocked (state-blocked state)]
      [orders (map (lambda (id) (order-info (state-order state id)))
                   (sort string<? (vector->list (hashtable-keys ids))))]))

  (define (dispatch-info action)
    (apply (lambda (kind id token step resource ms)
             (json:make-object [order id] [token token] [step step] [resource resource]
               [duration_ms ms]))
           action))

  (define (ack id receipt)
    (json:make-object
      [ok #t] [id id] [duplicate (receipt-duplicate? receipt)]
      [first_seq (receipt-first receipt)] [last_seq (receipt-last receipt)]
      [time_ms (receipt-time receipt)]
      [dispatches (map dispatch-info (receipt-dispatches receipt))]))

  (define (event-info row)
    (apply (lambda (seq time id event)
             (json:make-object [seq seq] [time_ms time] [request_id id]
               [event (cons (symbol->string (car event)) (cdr event))]))
           row))

  ;; Both local TCP and the Studio proxy accept the same request envelope.
  ;; State-dependent checks still belong to transition on the sole live writer.
  (define (parse-request line)
    (let ([req (parse-json line)])
      (unless (json:object? req) (reject-command "expected a JSON object"))
      (let ([query (json:ref req 'query #f)]
            [id (json:ref req 'id #f)] [cmd (json:ref req 'command #f)])
        (cond
          [(and (equal? query "status") (= (json:size req) 1)) '(status)]
          [(and (equal? query "events")
                (or (= (json:size req) 1)
                    (and (= (json:size req) 2) (hashtable-contains? req 'after))))
           (let ([after (json:ref req 'after 0)])
             (unless (and (integer? after) (exact? after) (<= 0 after 9223372036854775807))
               (reject-command "invalid event cursor"))
             (list 'events after))]
          [(and (= (json:size req) 2) id (pair? cmd) (string? (car cmd)))
           (unless (valid-id? id) (reject-command "invalid request id"))
           (unless (member (car cmd) '("release" "block" "unblock" "complete" "fail" "retry" "scrap" "signal"))
             (reject-command "unknown command"))
           (list 'command id (cons (string->symbol (car cmd)) (cdr cmd)))]
          [else (reject-command "expected a query or id and command")]))))

  (define (handle-request model db engine line)
    (guard (e [(domain-error? e) (json-error (condition-message e))])
      (let ([req (parse-request line)])
        (case (car req)
          [(status) (snapshot model (engine-state engine) 'live)]
          [(events) (json:make-object [ok #t] [events (map event-info (journal-page db (cadr req)))])]
          [(command) (ack (cadr req) (submit! engine (cadr req) (caddr req)))]))))
)
