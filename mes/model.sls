(library (mes model)
  (export read-model read-model-port compile-model model->datum valid-id?
          model-name model-version model-resources model-routes
          model-resource model-route resource-id resource-capacity
          route-id route-steps step-id step-resource step-duration)
  (import (chezscheme))

  ;; Preserve declaration order for dispatch. Indexes are for lookup only.
  (define-record-type model
    (fields name version resource-list route-list resource-index route-index))
  (define-record-type resource (fields id capacity))
  (define-record-type route (fields id step-list))
  (define-record-type step (fields id resource duration))

  (define (model-resources m) (list-copy (model-resource-list m)))
  (define (model-routes m) (list-copy (model-route-list m)))
  (define (route-steps r) (list-copy (route-step-list r)))
  (define (model-resource m id)
    (and (string? id) (hashtable-ref (model-resource-index m) id #f)))
  (define (model-route m id)
    (and (string? id) (hashtable-ref (model-route-index m) id #f)))

  (define (valid-id? value)
    (and (string? value)
         (<= 1 (string-length value) 100)
         (let ([chars (string->list value)])
           (and (not (for-all char-whitespace? chars))
                (not (exists (lambda (c) (eq? (char-general-category c) 'Cc)) chars))))))

  (define (identifier value field)
    (unless (valid-id? value)
      (error 'compile-model "expected 1..100 characters, nonblank and without control characters" field))
    (string->immutable-string value))

  (define (positive-int value field id)
    (unless (and (integer? value) (exact? value) (<= 1 value 2147483647))
      (error 'compile-model "expected an exact integer in 1..2147483647" field id))
    value)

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

  ;; Validate only fixed-depth forms, checking proper lists before traversal.
  ;; In particular never walk or print arbitrary nested data on error.
  (define (resource-form? form)
    (unless (and (pair? form) (list? form) (memq (car form) '(resource route)))
      (error 'compile-model "expected a resource or route declaration"))
    (eq? (car form) 'resource))

  (define (parse-resource form)
    (unless (= (length form) 3)
      (error 'compile-model "expected (resource id capacity)"))
    (let ([id (identifier (cadr form) 'resource)])
      (make-resource id (positive-int (caddr form) 'capacity id))))

  (define (parse-step form route-id resources)
    (unless (and (list? form) (= (length form) 4) (eq? (car form) 'step))
      (error 'compile-model "expected (step id resource-id duration-ms)" route-id))
    (let ([id (identifier (cadr form) 'step)]
          [resource (identifier (caddr form) 'step-resource)])
      (unless (hashtable-contains? resources resource)
        (error 'compile-model "unknown step resource" route-id id resource))
      (make-step id resource (positive-int (cadddr form) 'duration-ms id))))

  (define (parse-route form resources)
    (unless (>= (length form) 3)
      (error 'compile-model "expected a route id and at least one step"))
    (let* ([id (identifier (cadr form) 'route)]
           [steps (map (lambda (s) (parse-step s id resources)) (cddr form))])
      (index-by-id steps step-id 'step)
      (make-route id steps)))

  (define (compile-model datum)
    (unless (and (list? datum) (>= (length datum) 3) (eq? (car datum) 'plant))
      (error 'compile-model "expected (plant name version declarations ...)"))
    ;; Resolve forward references by compiling all resources before routes.
    (let-values ([(rs routes) (partition resource-form? (cdddr datum))])
      (when (or (null? rs) (null? routes))
        (error 'compile-model "expected at least one resource and one route"))
      (let* ([name (identifier (cadr datum) 'plant)]
             [version (positive-int (caddr datum) 'version name)]
             [resources (map parse-resource rs)]
             [index (index-by-id resources resource-id 'resource)]
             [compiled (map (lambda (r) (parse-route r index)) routes)])
        (make-model name version resources compiled index
                    (index-by-id compiled route-id 'route)))))

  (define (read-model path)
    (call-with-port
      (open-file-input-port path (file-options) (buffer-mode block)
                            (make-transcoder (utf-8-codec) 'none 'raise))
      (lambda (port) (read-model-port port path))))

  (define (read-model-port port origin)
    (let ([model (compile-model (read port))])
      ;; Chez also accepts a literal #!eof, which may hide trailing data.
      (unless (and (eof-object? (read port)) (eof-object? (lookahead-char port)))
        (error 'read-model "expected exactly one plant expression" origin))
      model))

  (define (model->datum m)
    (define (resource-form r)
      (list 'resource (resource-id r) (resource-capacity r)))
    (define (step-form s)
      (list 'step (step-id s) (step-resource s) (step-duration s)))
    (define (route-form r)
      (cons* 'route (route-id r) (map step-form (route-step-list r))))
    (cons* 'plant (model-name m) (model-version m)
           (append (map resource-form (model-resource-list m))
                   (map route-form (model-route-list m))))))
