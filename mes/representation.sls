(library (mes representation)
  (export schema-info instance->json json->instance json->entity model-source read-source compiled)
  (import (chezscheme) (swish json) (mes metamodel) (mes model) (mes plan) (only (mes protocol) plan-info))

  ;; Derive both directions of the editor codec from the same ordered fields.
  (define (schema-info s)
    (define (field-info e f)
      (let ([type (cadddr f)]
            [o (json:make-object [key (symbol->string (cadr f))] [label (caddr f)]
                 [type (symbol->string (if (pair? (cadddr f)) (car (cadddr f)) (cadddr f)))])])
        (let ([d (find (lambda (d) (eq? (cadr d) (cadr f))) (entity-scopes e))])
          (when d (json:set! o 'scopedRef (json:make-object [target (symbol->string (caddr d))]
                                                          [owner (map symbol->string (cadddr d))]))))
        (when (= (length f) 5) (json:set! o 'default (list-ref f 4)))
        (cond
          [(memq type '(id text)) (json:set! o 'maxlength 100)]
          [(eq? (car type) 'integer)
           (json:set! o 'min (cadr type)) (json:set! o 'max (caddr type))]
          [else
           (json:set! o 'targets (map symbol->string (filter symbol? (cdr type))))
           (json:set! o 'constants (filter string? (cdr type)))])
        o))
    (define (child-info c)
      (json:make-object [key (symbol->string (cadr c))] [entity (symbol->string (caddr c))]
        [min (cadddr c)] [max (if (eq? '* (list-ref c 4)) 'null (list-ref c 4))]))
    (define (notation spec)
      (define (event e)
        (json:make-object [id (car e)] [label (cadr e)] [forbid (cddr e)]))
      (if spec (json:make-object [shape (symbol->string (cadr spec))]
                 [events (if (eq? (caddr spec) '*) 'null (map event (cddr spec)))]) 'null))
    (define (entity-info e)
      (json:make-object [id (symbol->string (entity-id e))] [label (entity-label e)]
        [node (notation (entity-node e))]
        [fields (map (lambda (f) (field-info e f)) (entity-fields e))] [children (map child-info (entity-children e))]))
    (json:make-object [ok #t] [name (symbol->string (schema-name s))]
      [version (schema-version s)] [entities (map entity-info (schema-entities s))]))

  (define (instance->json s datum)
    (define (encode x)
      (let* ([e (schema-entity s (car x))] [fields (entity-fields e)]
             [children (list-tail (cdr x) (length fields))] [obj (json:make-object)])
        (for-each (lambda (f v) (json:set! obj (cadr f) v))
                  fields (list-head (cdr x) (length fields)))
        (for-each
          (lambda (c)
            (json:set! obj (cadr c) (map encode (filter (lambda (v) (eq? (car v) (caddr c))) children))))
          (entity-children e))
        obj))
    (encode datum))

  (define (json->instance s obj)
    (json->entity s (entity-id (car (schema-entities s))) obj))
  (define (json->entity s tag obj)
    (define (decode e obj)
      (define (children c)
        (let ([xs (json:ref obj (cadr c) '())] [child (schema-entity s (caddr c))])
          (unless (list? xs) (error 'decode "expected an array" (cadr c)))
          (map (lambda (v) (decode child v)) xs)))
      (define (attr f)
        (json:ref obj (cadr f) (if (= (length f) 5) (list-ref f 4) #f)))
      (unless (and (json:object? obj)
                   (for-all (lambda (k) (exists (lambda (f) (eq? k (cadr f)))
                                          (append (entity-fields e) (entity-children e))))
                            (vector->list (hashtable-keys obj))))
        (error 'decode "unknown attribute or invalid object" (entity-id e)))
      (cons (entity-id e) (append (map attr (entity-fields e))
                              (apply append (map children (entity-children e))))))
    (decode (schema-entity s tag) obj))

  (define (model-source m)
    (parameterize ([print-unicode #t] [print-length #f] [print-level #f])
      (call-with-string-output-port
        (lambda (p)
          (fprintf p "(plant ~s ~s" (model-name m) (model-version m))
          (for-each
            (lambda (form)
              (if (eq? (car form) 'resource)
                  (fprintf p "\n  ~s" form)
                  (begin
                    (fprintf p "\n  (route ~s" (cadr form))
                    (for-each (lambda (step) (fprintf p "\n    ~s" step)) (cddr form))
                    (display ")" p))))
            (cdddr (model->datum m)))
          (display ")\n" p)))))

  (define (read-source text)
    (unless (string? text) (error 'studio "expected plant source text"))
    (read-model-port (open-input-string text) 'source))
  (define (compiled m)
    (json:make-object [ok #t] [model (instance->json manufacturing (model->datum m))]
      [source (model-source m)] [plan (plan-info (model->plan m))] [schema (schema-info manufacturing)])))
