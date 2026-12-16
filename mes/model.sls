(library (mes model)
  (export read-model read-model-port compile-model model->datum valid-id?
          model-name model-version model-resources model-routes
          model-resource model-route resource-id resource-capacity
          route-id route-steps route-states route-flows flow-from flow-event flow-to flow-limit
          step-id step-resource step-duration)
  (import (chezscheme) (mes metamodel))

  ;; Preserve declaration order for dispatch. Indexes are for lookup only.
  (define-record-type model
    (fields name version resource-list route-list resource-index route-index datum))
  (define-record-type resource (fields id capacity))
  (define-record-type route (fields id step-list state-list flow-list))
  (define-record-type flow (fields from event to limit))
  (define-record-type step (fields id resource duration))

  (define (model-resources m) (list-copy (model-resource-list m)))
  (define (model-routes m) (list-copy (model-route-list m)))
  (define (route-steps r) (list-copy (route-step-list r)))
  (define (route-states r) (list-copy (route-state-list r)))
  (define (route-flows r) (list-copy (route-flow-list r)))
  (define (model-resource m id)
    (and (string? id) (hashtable-ref (model-resource-index m) id #f)))
  (define (model-route m id)
    (and (string? id) (hashtable-ref (model-route-index m) id #f)))

  (define (index-by-id records id-of kind)
    (let ([index (make-hashtable string-hash string=?)])
      (for-each
        (lambda (record)
          (let ([id (id-of record)])
            (when (hashtable-contains? index id)
              (error 'compile-model "duplicate identifier" kind id))
            (hashtable-set! index id record)))
        records)
      index))

  (define (compile-model datum)
    (define (legal-edge? tag event to)
      (let ([rules (cddr (entity-node (schema-entity manufacturing tag)))])
        (or (eq? (car rules) '*)
            (let ([rule (assoc event rules)]) (and rule (not (member to (cddr rule))))))))
    (define (kind tag xs) (filter (lambda (x) (eq? (car x) tag)) xs))
    (define (parse-route x)
      (let* ([id (cadr x)] [children (cddr x)]
             [steps (map (lambda (s) (apply make-step (list-head (cdr s) 3))) (kind 'step children))]
             [states (map cadr (kind 'state children))]
             [flows (map (lambda (f) (apply make-flow (cdr f))) (kind 'flow children))]
             [keys (make-hashtable equal-hash equal?)])
        (when (or (pair? states) (pair? flows))
          (for-each
            (lambda (name)
              (when (or (member name '("@done" "@scrap" "@held"))
                        (exists (lambda (s) (equal? name (step-id s))) steps))
                (error 'compile-model "reserved or ambiguous state" id name)))
            states)
          (for-each
            (lambda (s)
              (when (member (step-id s) '("@done" "@scrap" "@held"))
                (error 'compile-model "reserved operation" id (step-id s)))) steps))
        (for-each
          (lambda (f)
            (let* ([from (flow-from f)] [event (flow-event f)] [key (cons from event)])
              (when (hashtable-contains? keys key)
                (error 'compile-model "ambiguous transition" id from event))
              (hashtable-set! keys key #t)
              (unless (legal-edge? (if (member from states) 'state 'step) event (flow-to f))
                (error 'compile-model "invalid equipment transition" id from event))))
          flows)
        (make-route id steps states flows)))
    (let* ([plant (validate-instance manufacturing datum)]
           [rs (map (lambda (r) (apply make-resource (list-head (cdr r) 2))) (kind 'resource (cdddr plant)))]
           [routes (map parse-route (kind 'route (cdddr plant)))])
      (make-model (cadr plant) (caddr plant) rs routes
                  (index-by-id rs resource-id 'resource) (index-by-id routes route-id 'route) plant)))

  (define (read-model path)
    (call-with-port
      (open-file-input-port path (file-options) (buffer-mode block)
                            (make-transcoder (utf-8-codec) 'none 'raise))
      (lambda (port) (read-model-port port path))))

  (define (read-model-port port origin)
    (compile-model (read-one port origin)))

  ;; Preserve validated extension attributes for round trips and binding
  ;; to a journal, even when a renderer does not need them for dispatch.
  (define (model->datum m)
    (define (copy v) (if (pair? v) (map copy v) v))
    (copy (model-datum m))))
