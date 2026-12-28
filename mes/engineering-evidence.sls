;; Engineering provenance on an explicitly selected, replayed deployment.
;; Never match an engineering identity by equal model digest or operation name.
(library (mes engineering-evidence)
  (export bind-engineering! released-operation)
  (import (chezscheme) (swish json) (mes projects) (mes workbench)
          (mes engineering-session) (only (mes engineering-policy) exact-keys!)
          (only (mes factory manifest) factory-package-text))
  (define (get o k) (json:ref o k #f))
  (define (ensure ok msg) (unless ok (error 'engineering-evidence msg)))
  ;; Called only by the development publish path, under its existing generation
  ;; recheck at activation. No proof is inferred for a rollback or import.
  (define (bind-engineering! db project obj model report)
    (let ([generation (field obj 'draftGeneration)] [id (field project 'id)])
      (ensure (and (eqv? generation (field project 'generation))
                   (equal? (field obj 'source) (field project 'source))) "提交的工程不是该代次原文")
      (let ([proof (confirmed-engineering db id generation)])
        (when proof
          (ensure (and (equal? (field proof 'source) (field obj 'source))
                       (equal? (field proof 'artifact) (factory-package-text model))) "发布依据与工程变更制品不符")
          (json:set! report 'engineering (json:make-object [project id] [generation generation]
                                          [confirmation (field proof 'confirmation)]))))))

  (define (visits job route op revision)
    (define name (field job 'id))
    (define (matches? x) (and (equal? (get x 'recipe) route) (equal? (get x 'step) op)))
    (define (dispatch x)
      (define members (get x 'members))
      (define token (field x 'token))
      (define (visit lot)
        (define (owned? item) (and (equal? (get item 'lot) lot) (eqv? (get item 'token) token)))
        (json:make-object [job name] [lot lot] [token token] [release revision]
          [machine (field x 'machine)] [dispatch_ms (field x 'dispatch_ms)] [outcome (field x 'outcome)]
          [measurements (filter owned? (field job 'measurements))]
          [decisions (filter owned? (field job 'decisions))]))
      (cond [(not (eqv? revision (get x 'release))) '()]
            [(pair? members) (map (lambda (m) (visit (field m 'lot)))
                 (filter (lambda (m) (and (equal? name (get m 'job)) (matches? m))) members))]
            [(matches? x) (map visit (field x 'lots))]
            [else '()]))
    (apply append (map dispatch (field job 'resource_actuals))))

  (define (released-operation db project request control)
    (define id (field project 'id))
    (define revision (field request 'revision))
    (define uid (field request 'uid))
    (define keys '(project expected action revision uid))
    (exact-keys! request keys keys)
    (ensure (and (fixnum? revision) (> revision 0) (string? uid)) "请选择发布窗口和原工程对象")
    (let* ([catalog (control '(releases))]
           [row (find (lambda (x) (eqv? revision (field x 'revision))) (field catalog 'releases))]
           [binding (and row (get (field row 'evidence) 'engineering))])
      (ensure (and binding (equal? id (get binding 'project))) "该发布没有已确认的工程来源")
      (let* ([generation (field binding 'generation)] [proof (confirmed-engineering db id generation)]
             [run (control (list 'archive revision))])
        (ensure (and proof (equal? (field proof 'confirmation) (field binding 'confirmation))
                     (get run 'ok) (eqv? revision (get run 'revision))
                     (equal? (field proof 'source) (field run 'source))) "无法核对原发布记录")
        (let* ([model (project-model (field run 'source))] [status (field run 'status)]
               [session (open-engineering id (field proof 'lineage) model (field run 'source))]
               [node (session-inspect session uid #f)] [ir (get node 'ir)]
               [ops (get status 'operations)]
               [window (find (lambda (x) (eqv? revision (get x 'revision))) (field run 'timeline))])
          (ensure (and ir window (equal? (field proof 'artifact) (factory-package-text model))
                       (equal? (field window 'digest) (field (field run 'manifest) 'digest)))
                  "无法核对工序、发布窗口或制品")
          (json:make-object [ok #t] [project id] [generation generation] [revision revision]
            [confirmation (field binding 'confirmation)] [manifest (field run 'manifest)] [window window]
            [throughSeq (field status 'seq)] [operation node]
            [visits (and ops (apply append (map (lambda (job)
                      (visits job (field ir 'recipe) (field ir 'op) revision)) (field ops 'jobs))))]))))))
