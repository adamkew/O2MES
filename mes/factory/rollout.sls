;; Pure catalog transitions. A pin is a site's subscription, not permission
;; for another project to change either its draft or its production writer.
(library (mes factory rollout)
  (export upgrade-factory standard-upgrades upgrade-results)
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

  (define (upgrade-factory f old new)
    (define src (factory-datum f))
    (define prior (factory-ir f))
    (define sites (filter (lambda (e) (and (pin e) (equal? (get (pin e) 'id) (get old 'id)))) prior))
    (define (owned? form)
      (exists (lambda (def) (and (eq? (car def) (car form)) (equal? (cadr def) (cadr form)))) (get old 'forms)))
    (define (rewrite op)
      (define args (list-tail op 8))
      (define binding (assq 'station-standard args))
      (if (and binding (equal? (cadr binding) (get old 'id)))
          ;; Keep the entire local access/panel subtree, including the
          ;; guard references. Missing or renamed inputs must fail closed.
          (subst (cons* 'station-standard (get new 'id) (get new 'digest) (cdddr binding)) binding op) op))
    (define (migrate form)
      (if (eq? (car form) 'recipe) (append (list-head form 3) (map rewrite (cdddr form))) form))
    (require! (and (pair? sites) (standard-successor? old new)
                   (equal? (get old 'binding) (get new 'binding))
                   (for-all (lambda (e) (approved-standard? (pin e) e src)) sites))
              "未订阅该标准、原定义不一致或没有批准的升级路径")
    (let* ([candidate (compile-factory
                        (cons* 'factory (cadr src) (+ 1 (caddr src))
                          (append (map migrate (remp owned? (cdddr src))) (get new 'forms))))]
           [after (factory-ir candidate)])
      ;; Shared names in a local application must not silently change its
      ;; behavior just because a different station upgraded its package.
      (for-each (lambda (e)
                  (unless (memq e sites)
                    (require! (equal? e (lookup after e)) "其他工序共享了旧定义，请先解除冲突" (key e)))) prior)
      (audit-business-change! f candidate)
      (audit-business-change! candidate candidate)
      candidate))
)
