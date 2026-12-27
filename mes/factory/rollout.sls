;; Pure catalog transitions. A pin is a site's subscription, not permission
;; for another project to change either its draft or its production writer.
(library (mes factory rollout)
  (export upgrade-factory standard-upgrades upgrade-results standard-upgrade-impact)
  (import (chezscheme) (swish json) (mes factory model) (mes factory business)
          (only (mes factory evolution) audit-business-change!))

  (define (pin e)
    (and e (assq 'control e) (let ([c (get e 'control)])
                              (and c (assq 'stationStandard c) (get c 'stationStandard)))))
  (define (key e) (list (get e 'recipe) (get e 'op)))
  (define (lookup entries e)
    (find (lambda (x) (equal? (key e) (key x))) entries))
  (define (standard-upgrades prior next)
    (if (not (and (factory? prior) (factory? next))) '()
        (let ([current (factory-ir next)])
          (filter values
            (map (lambda (before)
                   (let* ([old (pin before)] [after (and old (lookup current before))] [new (pin after)])
                     (and old new (not (equal? old new)) (standard-successor? old new)
                          (row 'recipe (get after 'recipe) 'step (get after 'op) 'part (get after 'part)
                               'from (get old 'id) 'to (get new 'id) 'digest (get new 'digest)
                               'count? (and (assq 'application (get after 'control))
                                            (member "check-wip" (get (get (get after 'control) 'application) 'commands)))))))
                 (factory-ir prior))))))

  ;; Use actual dispatch and action records from the candidate simulation.
  ;; A different route producing the same item is not upgrade coverage.
  (define (upgrade-results changes status)
    (define (ref x k) (json:ref x k #f))
    (define actuals (apply append (map (lambda (j) (ref j 'resource_actuals))
                                      (ref (ref status 'operations) 'jobs))))
    (map (lambda (change)
           (define (observations a)
             (filter (lambda (x) (equal? "input" (ref x 'phase))) (json:ref a 'wip_checks '())))
           (define (matches? a)
             (let ([p (ref a 'station_standard)])
               (and p (equal? (ref p 'id) (get change 'to)) (equal? (ref p 'digest) (get change 'digest))
                    (equal? (get change 'recipe) (ref a 'recipe)) (equal? (get change 'step) (ref a 'step))
                    (equal? "reported" (ref a 'outcome)) (pair? (ref a 'actions))
                    (or (not (get change 'count?)) (pair? (observations a))))))
           (let* ([runs (filter matches? actuals)] [pass (and (pair? runs) (ref status 'fulfilled))]
                  [r (json:make-object [id (format "标准升级 ~a / ~a" (get change 'recipe) (get change 'step))]
                       [recipe (get change 'recipe)] [step (get change 'step)] [part (get change 'part)]
                       [from (get change 'from)] [to (get change 'to)] [digest (get change 'digest)]
                       [expected (list (get change 'to))] [pass pass]
                       [observations (apply append (map observations runs))]
                       [actual (map (lambda (a) (format "派工 #~a" (ref a 'token))) runs)])])
             (unless pass (json:set! r 'error "试制未覆盖升级工序或未完成工单")) r)) changes))

  ;; Check the full packages before using a caller's deletion or insertion
  ;; list. An id and display digest identify a selection, not its contents.
  (define (with-upgrade f from to proc)
    (define catalog (standard-catalog))
    (define old (find (lambda (p) (equal? p from)) catalog))
    (define new (find (lambda (p) (equal? p to)) catalog))
    (require! (and old new (standard-successor? old new) (equal? (get old 'binding) (get new 'binding)))
              "目录定义不一致或没有批准的升级路径")
    (let ([src (factory-datum f)] [prior (factory-ir f)])
      (proc src prior old new (impact-of src prior old new))))
  (define (standard-upgrade-impact f old new)
    (with-upgrade f old new (lambda (src prior old new impact) impact)))
  (define (impact-of src prior old new)
    (define sites (filter (lambda (e) (and (pin e) (equal? (get (pin e) 'id) (get old 'id)))) prior))
    (let* ([before (get old 'forms)] [after (get new 'forms)]
           [owned (map definition-key before)]
           [local (filter (lambda (x) (and (definition-key x) (not (member (definition-key x) owned)))) (cdddr src))]
           [changed (map definition-key (remp (lambda (x) (member x after)) before))]
           [added (remp (lambda (k) (member k owned)) (map definition-key after))]
           [links (map (lambda (x) (cons (definition-key x) (definition-dependencies x))) (append before local))])
      ;; The IR alone misses local applications not yet attached to an op.
      ;; Propagate through unchanged wrappers too, but never through mere text.
      (define affected
        (let loop ([seen changed])
          (let ([more (filter (lambda (link)
                                (and (not (member (car link) seen)) (exists (lambda (k) (member k seen)) (cdr link)))) links)])
            (if (null? more) seen (loop (append (map car more) seen))))))
      (define conflicts (filter (lambda (k) (or (member k affected) (member k added))) (map definition-key local)))
      (define (input-change old-action)
        (define id (cadr old-action))
        (define next (find (lambda (x) (equal? (definition-key old-action) (definition-key x))) after))
        (define previous (action-input-contract old-action))
        (define current (and next (action-input-contract next)))
        (define keep? (and next (<= (length previous) (length current))
                           (equal? previous (list-head current (length previous)))))
        (row 'action id 'fromRevision (caddr old-action) 'toRevision (and next (caddr next))
             'prefixPreserved keep? 'addedInputs (and keep? (list-tail current (length previous)))))
      (define (shared? entry)
        (and (not (memq entry sites)) (assq 'control entry) (get entry 'control)
             (let ([c (get entry 'control)])
               (or (and (assq 'application c) (member (list 'define-application (get (get c 'application) 'id)) affected))
                   (and (assq 'qualityRule c) (member (list 'define-quality-rule (get (get c 'qualityRule) 'id)) affected))))))
      (row 'from (get old 'id) 'to (get new 'id) 'sites (map key sites)
           'sourceMatches (and (pair? sites) (for-all (lambda (e) (approved-standard? (pin e) e src)) sites))
           'changed changed 'added added 'conflicts conflicts 'shared (map key (filter shared? prior))
           'inputs (map input-change (rows 'define-operation before)))))

  (define (upgrade-factory f old new)
    (with-upgrade f old new
      (lambda (src prior old new impact)
        (let ([candidate (replace-package src prior old new impact)])
          (audit-business-change! f candidate)
          (audit-business-change! candidate candidate)
          candidate))))
  (define (replace-package src prior old new impact)
    (define owned (map definition-key (get old 'forms)))
    (define (owned? form) (member (definition-key form) owned))
    (define (rewrite op)
      (define args (list-tail op 8))
      (define binding (assq 'station-standard args))
      (if (and binding (equal? (cadr binding) (get old 'id)))
          ;; Keep the entire local access/panel subtree, including the
          ;; guard references. Missing or renamed inputs must fail closed.
          (subst (cons* 'station-standard (get new 'id) (get new 'digest) (cdddr binding)) binding op) op))
    (define (migrate form)
      (if (eq? (car form) 'recipe) (append (list-head form 3) (map rewrite (cdddr form))) form))
    (require! (get impact 'sourceMatches) "未订阅该标准、原定义不一致或没有批准的升级路径")
    (for-each (lambda (change)
                (require! (get change 'prefixPreserved) "原动作参数顺序、类型或用途发生变化，无法直接追加输入"
                          (get change 'action))) (get impact 'inputs))
    (unless (and (null? (get impact 'conflicts)) (null? (get impact 'shared)))
      (error 'factory (format "升级 ~a → ~a 会影响其他工序或工程定义，请先解除冲突：~a ~a"
                              (get old 'id) (get new 'id) (get impact 'shared) (get impact 'conflicts))
             (put impact 'code 'standard-upgrade-conflict)))
    (let* ([candidate (compile-factory
                        (cons* 'factory (cadr src) (+ 1 (caddr src))
                          (append (map migrate (remp owned? (cdddr src))) (get new 'forms))))]
           [after (factory-ir candidate)])
      ;; Shared names in a local application must not silently change its
      ;; behavior just because a different station upgraded its package.
      (for-each (lambda (e)
                  (unless (member (key e) (get impact 'sites))
                    (require! (equal? e (lookup after e)) "其他工序共享了旧定义，请先解除冲突" (key e)))) prior)
      candidate))
)
