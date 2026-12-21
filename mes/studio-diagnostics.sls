;; Translate only compiler-owned diagnostics. Never serialize arbitrary
;; condition irritants, an execution state or the contents of a draft.
(library (mes studio-diagnostics)
  (export compile-diagnostic)
  (import (chezscheme) (swish json) (mes metamodel) (mes factory data)
          (only (mes factory organization) factory-schema))

  ;; Each path component selects by the first schema field, or by unique
  ;; containment. The same path addresses source and engineering JSON.
  (define (location d)
    (define (v key) (get d key))
    (define (at field . path) (cons field path))
    (define (step field . tail)
      (cons* field (list 'recipe (v 'recipe)) (list 'op (v 'step)) tail))
    (case (v 'code)
      [(invalid-incoming-gauge)
       (at 'gauge '(operations) (list 'incoming-plan (v 'part)) (list 'incoming-check (v 'feature)))]
      [(no-independent-actor) (at 'skill (list 'workflow (v 'owner)) (list 'stage (v 'stage)))]
      [(impossible-transition)
       (if (assq 'standard d)
           (step 'guard (list 'station-standard (v 'standard)) (list 'station-panel (v 'action)))
           (at 'from (list 'define-application (v 'application)) (list 'define-transition (v 'action))))]
      [(invalid-selection) (step 'id (list 'fit-spec (v 'spec)))]
      [(conflicting-source-recipes) (step 'sourceRecipe (list 'feed (v 'part)))]
      [(incompatible-dedication) (step 'target (list 'dedicate (v 'target)))]
      [(linked-spec-mismatch) (step 'step (list 'feature (v 'producer)))]
      [(device-handoff) (step 'origin '(device-contract))]
      [(material-balance) (if (v 'step) (step 'id) (at 'id (list 'recipe (v 'recipe))))]
      [else #f]))

  (define (path-json path)
    (let loop ([parent 'factory] [rest path])
      (if (null? rest) '()
          (let* ([item (car rest)] [tag (car item)]
                 [child (find (lambda (c) (eq? tag (caddr c))) (entity-children (schema-entity factory-schema parent)))]
                 [key (cadr (car (entity-fields (schema-entity factory-schema tag))))])
            (cons (json:make-object [collection (symbol->string (cadr child))] [entity (symbol->string tag)]
                                    [key (symbol->string key)] [value (and (pair? (cdr item)) (cadr item))])
                  (loop tag (cdr rest)))))))

  ;; Use Chez reader spans, not a substring search: comments, escaped names
  ;; and identical step ids in different recipes must not redirect the edit.
  (define (make-range-reader source)
    (define root
      (delay
        (let* ([bytes (open-bytevector-input-port (string->utf8 source))]
               [sfd (make-source-file-descriptor "proposal" bytes)])
          (let-values ([(a end) (get-datum/annotations (open-input-string source) sfd 0)]) a))))
    (define (offset n)
      (div (bytevector-length (string->utf16 (substring source 0 n) (native-endianness))) 2))
    (define (matches? item a)
      (let ([x (and (annotation? a) (annotation-stripped a))])
        (and (pair? x) (or (eq? (car item) (car x))
                           (and (eq? 'station-standard (car item)) (eq? 'apply-standard (car x))))
             (or (null? (cdr item)) (and (pair? (cdr x)) (equal? (cadr x) (cadr item)))))))
    (lambda (path)
      (and (string? source)
        (guard (e [else #f])
          (let loop ([a (force root)] [rest path])
            (if (null? rest)
                (let ([s (annotation-source a)])
                  (json:make-object [start (offset (source-object-bfp s))] [end (offset (source-object-efp s))]))
                (let ([hits (filter (lambda (x) (matches? (car rest) x)) (annotation-expression a))])
                  (and (= (length hits) 1) (loop (car hits) (cdr rest))))))))))

  (define (compile-diagnostic e source)
    (define range (make-range-reader source))
    (define (related-rules d)
      (if (not (eq? (get d 'code) 'impossible-transition)) '()
          (map (lambda (name)
                 (let ([path (list (list 'define-rule name))])
                   (json:make-object [name name] [field "mode"] [path (path-json path)] [range (range path)])))
               (append (get d 'requirements) (get d 'guards)))))
    (and (who-condition? e) (eq? 'factory (condition-who e)) (irritants-condition? e)
         (pair? (condition-irritants e))
         (let ([d (car (condition-irritants e))])
           (and (list? d) (for-all pair? d) (assq 'code d)
                (let ([where (location d)])
                  (and where
                       (json:make-object [code (symbol->string (get d 'code))]
                         [field (symbol->string (car where))] [path (path-json (cdr where))]
                         [context (let ([obj (json:make-object)])
                                    (for-each (lambda (k)
                                                (when (assq k d)
                                                  (json:set! obj k (if (eq? k 'facts)
                                                                       (map symbol->string (get d k)) (get d k)))))
                                      '(recipe step part spec revision feature gauge application action from facts requirements
                                        guards workflow owner stage skills target machines producer standard lower upper
                                        priorStep sources destination origin actual expected))
                                    obj)]
                         [rules (related-rules d)] [range (range (cdr where))]))))))))
