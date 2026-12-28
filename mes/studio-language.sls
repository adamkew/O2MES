;; Development Factory engineering only. No runtime clock, live writer or
;; alternate save API. A revision becomes visible only at draft commit.
(library (mes studio-language)
  (export language-request)
  (import (chezscheme) (swish json) (mes projects) (mes workbench)
          (mes engineering-policy) (mes engineering-session) (mes studio-diagnostics) (mes engineering-evidence)
          (only (mes factory model) factory-binding-notices factory-name factory-operations get)
          (only (mes metamodel) valid-id?)
          (only (mes factory manifest) factory-package-text factory-manifest)
          (only (mes protocol) json-error))
  (define (assert-basis r f source)
    (unless (and (equal? source (field r 'source)) (equal? (factory-package-text f) (field r 'artifact)))
      (error 'studio "工程来源或编译契约变化，不能重用旧身份")))
  ;; A versioned review pack is scoped to the engineering chain. It does not
  ;; grant enterprise approval or replace any mandatory release rule.
  (define (review-pack s proof request)
    (define prior (and proof (json:ref proof 'rulebook #f)))
    (if (not (hashtable-contains? request 'rulebook)) prior
        (let* ([book (field request 'rulebook)] [org (factory-operations (session-model s))])
          (exact-keys! book '(enterprise id revision rules) '(enterprise id revision rules))
          (unless (and org (equal? (get org 'enterprise) (field book 'enterprise))
                       (valid-id? (field book 'id)) (pair? (field book 'rules))
                       (or (not prior) (equal? (field prior 'id) (field book 'id)))
                       (eqv? (field book 'revision) (if prior (+ 1 (field prior 'revision)) 1)))
            (error 'studio "核对企业、规则集标识和连续版次"))
          book)))
  (define (record-review db project old next result policies book)
    (define selected (field project 'selected))
    (define input (json:make-object [source (field result 'source)] [expected (field project 'generation)]
      [selected selected] [scenario (field (scenario-by-id (field project 'cases) selected) 'scenario)]))
    (define proof (json:make-object [rulebook book] [base (session-lineage old)] [lineage (session-lineage next)]
      [basis (field project 'source)] [priorArtifact (factory-package-text (session-model old))]
      [artifact (factory-package-text (session-model next))]
      [impact (field result 'impact)] [changes (field result 'changes)] [diff (field result 'diff)] [policies policies] [diagnostics (field result 'diagnostics)]))
    (prepare-linked-draft! db project input proof))
  (define (trace-revision db project generation uid)
    (define id (field project 'id))
    (define meta (and (fixnum? generation) (<= 1 generation (field project 'generation))
                      (confirmed-engineering db id generation)))
    (unless (and (string? uid) meta) (error 'studio "需要已确认的语言服务变更代次和对象身份"))
    (let* ([source (field meta 'source)] [model (project-model source)]
           [base (field meta 'basis)] [prior (project-model base)])
      (define (side lineage f text)
        (let ([s (open-engineering id (field meta lineage) f text)])
          (and (session-has? s uid) (session-inspect s uid #f))))
      (assert-basis meta model source)
      (unless (equal? (factory-package-text prior) (field meta 'priorArtifact))
        (error 'studio "变更前制品不一致，不能重建该代次"))
      (let ([before (side 'base prior base)] [after (side 'lineage model source)])
        (unless (or before after) (error 'studio "该对象不属于所查变更"))
        (json:make-object [ok #t] [project id] [generation generation] [confirmation (field meta 'confirmation)]
        [basis (factory-manifest prior)]
        [manifest (factory-manifest model)] [changes (field meta 'changes)] [diff (field meta 'diff)] [policies (field meta 'policies)]
        [diagnostics (field meta 'diagnostics)]
        [rulebook (field meta 'rulebook)] [impact (field meta 'impact)] [before before] [after after]))))
  ;; Undo means another reviewed transaction, not moving the head backwards.
  ;; A later independent edit must never be overwritten by a historical undo.
  (define (inverse s proof)
    (unless proof (error 'studio "当前代次没有可撤销的工程变更"))
    (let ([prior (project-model (field proof 'basis))])
      (let-values ([(next result) (session-restore s prior (field proof 'base) (field proof 'changes) (field proof 'policies))])
        (unless (and next (equal? (factory-package-text (session-model next)) (field proof 'priorArtifact))
                     (equal? (field result 'source) (field proof 'basis)))
          (error 'studio "反向变更未完整恢复原工程，请人工复核"))
        (values next result))))
  (define (language-request db project request control)
    (define id (field project 'id))
    (define generation (field project 'generation))
    (define action (field request 'action))
    (define extra (json:ref request 'policies '()))
    (define (shape extra optional)
      (let ([keys (append '(action project expected) extra)])
        (exact-keys! request (append keys optional) keys)))
    (define (dispatch s proof)
      (define book (review-pack s proof request))
      (define policies (append (if book (field book 'rules) '()) extra))
      (define (run)
       (cond
        [(equal? action "catalog")
         (shape '() '(entity))
         (session-catalog s (json:ref request 'entity #f))]
        [(equal? action "inspect")
         (shape '(object) '(candidates))
         (session-inspect s (field request 'object) (json:ref request 'candidates #f))]
        [(equal? action "check")
         (shape '() '(policies rulebook))
         (json:extend-object (session-check s policies)
           [warnings (binding-notices (factory-binding-notices (session-model s)) (field project 'source))])]
        [(equal? action "compare")
         ;; A whole-model proposal is not a sequence of checked edits. Never
         ;; infer continuity or allow it to acquire a linked save ticket.
         (let ([text? (hashtable-contains? request 'source)])
           (shape (if text? '(source) '(model)) '(policies rulebook))
           (let* ([model (require-family project (if text? (project-model (field request 'source))
                              (project-compile-json "factory" (field request 'model))))]
                  [source (if text? (field request 'source) (project-source model))]
                  [proposal (open-engineering id (json:make-object [epoch #f] [aliases '()]) model source)]
                  [result (session-check proposal policies)])
             (unless (equal? (factory-name model) (factory-name (session-model s)))
               (error 'studio "不能将不同工厂按路径比较"))
             (for-each (lambda (d) (json:set! d 'uid #f)) (field result 'diagnostics))
             (json:extend-object result [comparison "path-only"] [diff (session-diff s proposal '())]
               [manifest (factory-manifest model)] [warnings (binding-notices (factory-binding-notices model) source)])))]
        [(member action '("preview" "prepare" "undo-preview" "undo-prepare"))
         (let ([undo? (member action '("undo-preview" "undo-prepare"))])
           (if undo? (shape '() '()) (shape '(left) '(right policies rulebook)))
           (let-values ([(next result) (if undo? (inverse s proof)
                                  (session-merge s (field request 'left) (json:ref request 'right '()) policies))])
             (when (and (member action '("prepare" "undo-prepare")) (field result 'valid))
               (json:set! result 'draft (record-review db project s next result
                                         (if undo? (field proof 'policies) policies) book)))
             result))]
        [else (error 'studio "未知制造语言操作")]))
      (json:extend-object (run) [rulebook book] [canUndo (and proof #t)]))
    (unless (and (equal? id (field request 'project)) (eqv? generation (field request 'expected)))
      (error 'studio "工程或代次已变化，请保留提案并重新核对"))
    (cond [(equal? action "released") (released-operation db project request control)]
          [(equal? action "trace")
           (shape '(generation uid) '())
           (trace-revision db project (field request 'generation) (field request 'uid))]
          [else
        (let* ([r (confirmed-engineering db id generation)] [source (field project 'source)] [model (project-model source)]
               [lineage (if r (field r 'lineage)
                            (json:make-object [epoch generation] [aliases '()]))])
          (when r (assert-basis r model source))
          (guard (e [else
                     (let ([d (compile-diagnostic e (and (equal? action "compare") (json:ref request 'source #f)))])
                       (if d (json:extend-object (json-error (condition-message e)) [diagnostic d]) (raise e)))])
            (json:extend-object (dispatch (open-engineering id lineage model source) r)
              [ok #t] [project id] [generation generation] [epoch (field lineage 'epoch)]
              [basis (factory-manifest model)])))])))
