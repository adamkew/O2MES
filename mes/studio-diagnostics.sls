;; Translate only compiler-owned diagnostics. Never serialize arbitrary
;; condition irritants, an execution state or the contents of a draft.
(library (mes studio-diagnostics)
  (export compile-diagnostic binding-notices make-range-reader)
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
      [(standard-name-conflict)
       (cond [(v 'local) (at 'id (list (string->symbol (v 'entity)) (v 'definition)))]
             [(assq 'step d) (step 'id)]
             [else (at 'id)])]
      [(invalid-standard-use)
       (cond [(assq 'step d) (step 'id)]
             [(equal? "operations" (v 'scope)) (at 'id '(operations))]
             [(equal? "execution" (v 'scope)) (at 'type '(execution))]
             [else (at 'id)])]
      [(invalid-spc-source) (at 'characteristic '(operations) (list 'spc-plan (v 'chart)))]
      [(invalid-inspection-scope)
       (at 'recipe '(execution) (list 'applies (v 'standard) (v 'part) (v 'step) (v 'recipe) (v 'ordinal)))]
      [(inspection-not-permitted)
       (if (v 'primary) (step 'standard '(control))
           (step 'standard '(inspection-plan) (list 'check (v 'standard))))]
      [(invalid-incoming-gauge)
       (at 'gauge '(operations) (list 'incoming-plan (v 'part)) (list 'incoming-check (v 'feature)))]
      [(no-independent-actor) (at 'skill (list 'workflow (v 'owner)) (list 'stage (v 'stage)))]
      ;; Effects and arguments are ordered, not keyed. Address the owning
      ;; action and keep their exact one-based positions in the context.
      [(invalid-action-argument) (at 'id (list 'define-operation (v 'action)))]
      [(blocked-start unreachable-bound-action indeterminate-bound-action conditional-scan-start
        manual-completion-conflict conditional-manual-completion indeterminate-manual-completion)
       (if (assq 'standard d)
           (step 'id (list 'station-standard (v 'standard)))
           (step 'application (list 'use-application (v 'application))))]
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
            (let ([part (json:make-object [collection (symbol->string (cadr child))] [entity (symbol->string tag)]
                                          [key (symbol->string key)] [value (and (pair? (cdr item)) (cadr item))])])
              (when (eq? tag 'applies)
                (json:set! part 'ordinal (list-ref item 5))
                (json:set! part 'identity (json:make-object [standard (cadr item)] [part (caddr item)]
                                           [step (cadddr item)] [recipe (list-ref item 4)])))
              (cons part (loop tag (cdr rest))))))))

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
    (lambda (path . expected)
      (and (string? source)
        (guard (e [else #f])
          (let loop ([a (force root)] [rest path])
            (if (null? rest)
                (and (or (null? expected) (equal? (annotation-stripped a) (car expected)))
                     (let ([s (annotation-source a)])
                       (json:make-object [start (offset (source-object-bfp s))] [end (offset (source-object-efp s))])))
                (let* ([item (car rest)] [scope? (eq? 'applies (car item))]
                       ;; Engineering index paths use one-based occurrences
                       ;; only with the complete expected native node.
                       [ordinal? (and (pair? expected) (pair? (cdr item)) (fixnum? (cadr item)))]
                       [selector (if (or scope? ordinal?) (list (car item)) item)]
                       [hits (filter (lambda (x) (matches? selector x)) (annotation-expression a))])
                  (cond [ordinal? (loop (list-ref hits (- (cadr item) 1)) (cdr rest))]
                        [scope?
                         (let ([child (list-ref hits (- (list-ref item 5) 1))])
                           (and (equal? (annotation-stripped child) (list-head item 5)) (loop child (cdr rest))))]
                        [else (and (= (length hits) 1) (loop (car hits) (cdr rest)))]))))))))

  (define (diagnostic-json d range)
    (define (related-rules d)
      (if (not (and (assq 'requirements d) (assq 'guards d))) '()
          (map (lambda (name)
                 (let ([path (list (list 'define-rule name))])
                   (json:make-object [name name] [field "mode"] [path (path-json path)] [range (range path)])))
               (append (get d 'requirements) (get d 'guards)))))
    (let ([where (location d)])
      (and where
           (json:make-object [code (symbol->string (get d 'code))]
             [field (symbol->string (car where))] [path (path-json (cdr where))]
             [context (let ([obj (json:make-object)])
                        (for-each (lambda (k)
                                    (when (assq k d)
                                      (json:set! obj k (if (eq? k 'facts)
                                                           (map symbol->string (get d k)) (get d k)))))
                          '(recipe step sku part chart ordinal priorOrdinal primary spec revision feature gauge application action actions from facts requirements
                            command effect argument parameter policy reason scope entity packages definition duplicates local upgrade
                            guards workflow owner stage skills target machines producer standard lower upper
                            priorStep sources destination origin actual expected
                            inputTimings defaultTiming allocation scanParts scanEffects deviceStart
                            manualParts manualRanges manualEffects directDebit directFinish deviceOnly))
                        obj)]
             [rules (related-rules d)]
             ;; use-library is source shorthand, not an editable JSON entity.
             [range (if (pair? (cdr where)) (range (cdr where))
                        (range (list (list 'use-library
                                      (if (assq 'packages d) (car (reverse (get d 'packages))) (get d 'standard))))))]))))

  (define (binding-notices notices source)
    (let ([range (make-range-reader source)])
      (map (lambda (d) (diagnostic-json d range)) notices)))
  (define (compile-diagnostic e source)
    (and (who-condition? e) (eq? 'factory (condition-who e)) (irritants-condition? e)
         (pair? (condition-irritants e))
         (let ([d (car (condition-irritants e))])
           (and (list? d) (for-all pair? d) (assq 'code d)
                (diagnostic-json d (make-range-reader source)))))))
