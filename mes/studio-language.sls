;; Development Factory engineering only. No runtime clock, live writer or
;; alternate draft writer. Repository snapshots are not committed drafts.
(library (mes studio-language)
  (export language-request)
  (import (chezscheme) (swish json) (mes projects) (mes workbench)
          (mes engineering-behavior) (mes engineering-repository) (mes engineering-modules) (mes engineering-policy) (mes engineering-session) (mes studio-diagnostics) (mes engineering-evidence)
          (only (mes factory model) factory-binding-notices factory-name factory-operations factory-schema recompile-factory get)
          (only (mes representation) json->instance)
          (only (mes metamodel) valid-id? read-one)
          (only (mes engineering-quantities) quantity-contract)
          (only (mes engineering-index) reference-contract)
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
    (define prior-scenario (field (scenario-by-id (field project 'cases) selected) 'scenario))
    (define input (json:make-object [source (field result 'source)] [expected (field project 'generation)]
      [selected selected] [scenario (json:ref result 'scenario prior-scenario)]))
    (define proof (json:make-object [priorScenario prior-scenario] [rulebook book] [base (session-lineage old)] [lineage (session-lineage next)]
      [quantityContract (and (pair? policies) (quantity-contract))] [referenceContract (reference-contract)]
      [operation (json:ref result 'operation "change")] [inverseOf (json:ref result 'inverseOf #f)]
      [origin (json:ref result 'origin #f)] [parents (json:ref result 'parents '())]
      [basis (field project 'source)] [priorArtifact (factory-package-text (session-model old))]
      [artifact (factory-package-text (session-model next))]
      [analysis (field result 'analysis)] [compilation (json:ref result 'compilation #f)]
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
      (when (and (hashtable-contains? meta 'referenceContract)
                 (not (equal? (field meta 'referenceContract) (reference-contract))))
        (error 'studio "工程引用依据不一致，不能用当前声明重建历史引用"))
      (unless (equal? (factory-package-text prior) (field meta 'priorArtifact))
        (error 'studio "变更前制品不一致，不能重建该代次"))
      (let ([before (side 'base prior base)] [after (side 'lineage model source)])
        (unless (or before after) (error 'studio "该对象不属于所查变更"))
        (json:make-object [ok #t] [project id] [generation generation] [confirmation (field meta 'confirmation)]
        [referenceContract (json:ref meta 'referenceContract #f)]
        [operation (json:ref meta 'operation #f)] [inverseOf (json:ref meta 'inverseOf #f)]
        [origin (json:ref meta 'origin #f)] [parents (json:ref meta 'parents '())]
        [basis (factory-manifest prior)]
        [manifest (factory-manifest model)] [changes (field meta 'changes)] [diff (field meta 'diff)] [policies (field meta 'policies)]
        [diagnostics (field meta 'diagnostics)] [quantityContract (json:ref meta 'quantityContract #f)]
        [analysis (json:ref meta 'analysis #f)] [compilation (json:ref meta 'compilation #f)]
        [rulebook (field meta 'rulebook)] [impact (field meta 'impact)] [before before] [after after]))))
  ;; Undo means another reviewed transaction, not moving the head backwards.
  ;; A later independent edit must never be overwritten by a historical undo.
  (define (inverse s proof)
    (unless proof (error 'studio "当前代次没有可撤销的工程变更"))
    (when (and (hashtable-contains? proof 'referenceContract)
               (not (equal? (field proof 'referenceContract) (reference-contract))))
      (error 'studio "原工程引用依据已变化，不能自动反向应用"))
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
      (define can-redo? (and proof (equal? "undo" (json:ref proof 'operation #f))))
      (define (unidentified! d) (json:set! d 'uid #f) (json:set! d 'objectId #f))
      ;; Editors carry operations and their complete expected result. The server
      ;; derives identities only from the operations, never from the snapshot.
      (define (verify-editor! next result)
        (let-values ([(model origin)
          (cond [(hashtable-contains? request 'source)
                 (values (require-family project (project-model (field request 'source))) "source")]
                [(hashtable-contains? request 'model)
                 (values (project-compile-json "factory" (field request 'model)) "model")]
                [else
                 (unless (string? (field request 'lock)) (error 'studio "模块编辑需要明确的输入锁"))
                 (link-modules (field request 'bundle) (field request 'lock))])])
          (unless (and (equal? (project-source model) (field result 'source))
                       (equal? (factory-package-text model) (factory-package-text (session-model next))))
            (error 'studio "编辑器结果与整组变更不一致，请核对未申报的差异"))
          (json:set! result 'origin origin)))
      (define (run)
       (cond
        [(equal? action "repository") (shape '() '()) (repository-list db project)]
        [(equal? action "revision")
         (let ([key (if (hashtable-contains? request 'ticket) 'ticket 'revision)])
           (shape (list key) '()) (repository-read db project key (field request key)))]
        [(member action '("baseline-save" "branch-save"))
         (shape (if (equal? action "baseline-save")
                    (if (hashtable-contains? request 'bundle) '(name ticket bundle lock) '(name ticket))
                    '(name ticket base previous left)) '())
         (repository-save! db project s request policies book)]
        [(member action '("merge-preview" "merge-prepare"))
         (shape '(versions) '(policies))
         (let-values ([(next result) (repository-merge db project s (field request 'versions) policies book)])
           (when (and (equal? action "merge-prepare") next (field result 'valid))
             (json:set! result 'draft (record-review db project s next result policies book)))
           result)]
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
        [(equal? action "link")
         (shape '(bundle) '(lock policies rulebook))
         (when (and (hashtable-contains? request 'lock) (not (string? (field request 'lock))))
           (error 'studio "需要原模块锁"))
         (let-values ([(model origin) (link-modules (field request 'bundle) (json:ref request 'lock #f))])
           (let* ([source (project-source model)]
                  [proposal (open-engineering id (json:make-object [epoch #f] [aliases '()]) model source)]
                  [result (session-check proposal policies)])
             (for-each unidentified! (field result 'diagnostics))
             (json:extend-object result [origin origin] [source source] [manifest (factory-manifest model)]
               [warnings (binding-notices (factory-binding-notices model) source)])))]
        [(member action '("compare" "editor-check"))
         ;; A whole-model proposal is not a sequence of checked edits. Never
         ;; infer continuity or allow it to acquire a linked save ticket.
         (let ([text? (hashtable-contains? request 'source)])
           (shape (if text? '(source) '(model)) '(policies rulebook))
           (let* ([model (recompile-factory (session-model s)
                           (if text? (read-one (open-input-string (field request 'source)) 'project)
                               (json->instance factory-schema (field request 'model))))]
                  [source (if text? (field request 'source) (project-source model))]
                  [proposal (open-engineering id (json:make-object [epoch #f] [aliases '()]) model source)]
                  [result (session-check proposal policies)])
             (for-each unidentified! (field result 'diagnostics))
             (json:extend-object result [warnings (binding-notices (factory-binding-notices model) source)]
               [manifest (factory-manifest model)] [compilation (compilation-report s proposal)])
             (if (equal? action "editor-check")
                 ;; Independent editors submit no identity evidence. Supply the
                 ;; canonical source, never a linked confirmation or a UID.
                 (json:extend-object result [source (project-source model)] [comparison "independent"])
                 (begin
                   (unless (equal? (factory-name model) (factory-name (session-model s)))
                     (error 'studio "不能将不同工厂按路径比较"))
                   (json:extend-object result [comparison "path-only"] [diff (session-diff s proposal '())])))))]
        [(member action '("behavior-preview" "behavior-prepare"))
         (shape '(object application role branches scenario) '(policies))
         (let* ([site (session-inspect s (field request 'object) #f)]
                [trial (compose-behavior project site request)] [model (project-model (field trial 'source))])
           (let-values ([(next result) (session-add-behavior s site model (field request 'branches) policies)])
             (json:extend-object result [operation "behavior"] [status (field trial 'status)]
               [scenario (field trial 'scenario)] [origin (json:make-object [application (field request 'application)]
                                                                    [role (field request 'role)])])
             (when (and (equal? action "behavior-prepare") (field result 'valid))
               (json:set! result 'draft (record-review db project s next result policies book)))
             result))]
        [(member action '("undo-preview" "undo-prepare" "redo-preview" "redo-prepare"))
         (shape '() '())
         (let ([redo? (member action '("redo-preview" "redo-prepare"))])
           (when (and redo? (not can-redo?)) (error 'studio "只能重做紧邻的已确认撤销"))
           (let-values ([(next result) (inverse s proof)])
             (json:set! result 'operation (if redo? "redo" "undo"))
             (json:set! result 'inverseOf (field proof 'confirmation))
             (when (hashtable-contains? proof 'priorScenario)
               (json:set! result 'scenario (field proof 'priorScenario)))
             (when (and (member action '("undo-prepare" "redo-prepare")) (field result 'valid))
               (json:set! result 'draft (record-review db project s next result (field proof 'policies) book)))
             result))]
        [(member action '("preview" "prepare" "editor-preview" "editor-prepare"))
         (let ([editor? (member action '("editor-preview" "editor-prepare"))])
           (cond [editor? (shape (cond [(hashtable-contains? request 'source) '(left source)]
                                       [(hashtable-contains? request 'model) '(left model)]
                                       [else '(left bundle lock)]) '(right policies rulebook))]
                 [else (shape '(left) '(right policies rulebook))])
           (let-values ([(next result) (session-merge s (field request 'left) (json:ref request 'right '()) policies)])
             (when (and editor? next) (verify-editor! next result))
             (when (and (member action '("prepare" "editor-prepare")) (field result 'valid))
               (json:set! result 'draft (record-review db project s next result policies book)))
             result))]
        [else (error 'studio "未知制造语言操作")]))
      ;; Persisted rules must be closed even when temporary rules are added.
      (when (and book (pair? extra)) (session-check s (field book 'rules)))
      (json:extend-object (run) [rulebook book] [canUndo (and proof #t)] [canRedo can-redo?]))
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
                     (let ([d (compile-diagnostic e (and (member action '("compare" "editor-check")) (json:ref request 'source #f)))])
                       (if d (json:extend-object (json-error (condition-message e)) [diagnostic d]) (raise e)))])
            (json:extend-object (dispatch (open-engineering id lineage model source) r)
              [ok #t] [project id] [generation generation] [epoch (field lineage 'epoch)]
              [basis (factory-manifest model)])))])))
