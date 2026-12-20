(library (mes governance)
  (export init-gates! qualify! release-evidence! with-project-generation)
  (import (chezscheme) (swish db) (swish json) (only (swish erlang) erlang:now match)
          (mes projects) (mes production) (mes enterprise) (only (mes derivation) commissioning-review)
          (only (mes assets) check-facts) (mes workbench) (mes protocol) (mes calendar) (mes journal)
          (only (mes metamodel) valid-id?) (only (mes factory model) factory? factory-apps factory-datum assurance-policy get parts part-bom part-id
                recipes recipe-id recipe-part recipe-ops operation-needs assets asset-eligible? asset-id)
          (mes factory manifest) (mes factory analysis) (mes factory runtime) (mes factory rollout))
  (define (init-gates! db)
    (init-enterprise! db)
    (transaction db
      (execute "CREATE TABLE IF NOT EXISTS gates(
        id TEXT PRIMARY KEY, project TEXT NOT NULL, generation INTEGER NOT NULL,
        binding TEXT NOT NULL, report TEXT NOT NULL)")))
  ;; Standalone factories qualify the submitted trial against its current
  ;; model. Reference factories and commissioned sites have explicit tests.
  (define (policy db project obj)
    (if (and (equal? "factory" (field project 'family))
             (equal? "" (field project 'asset)) (not (field project 'derivation)))
        (cons production? (list (json:make-object [id (field project 'selected)] [scenario (field obj 'scenario)])))
        (match (transaction db (execute "SELECT approval,suite FROM acceptance WHERE project=?" (field project 'id)))
          [(#(,required ,suite)) (cons (or production? (= required 1)) (field (parse-json suite) 'cases))]
          [,_ (cons production? (field project 'cases))])))
  ;; At the two commit points the production writer already owns the
  ;; revision. Hold the Studio index only through the short final write,
  ;; never through simulation, live audit or preparation of a new journal.
  (define (with-project-generation db project commit!)
    (let ([result
           (transaction db
             (if (equal? (execute "SELECT generation FROM projects WHERE id=?" (field project 'id))
                         (list (vector (field project 'generation))))
                 (commit!)
                 'stale-generation))])
      (when (eq? result 'stale-generation)
        (error 'studio "项目草稿已变化，请刷新后重新验收"))
      result))
  ;; The first recipe is the default. Asset and lot order can affect
  ;; dispatch and consumption too. Compare positions within each collection,
  ;; so adding a new material never renumbers the following recipes.
  (define (impact m prior)
    (define (indexed model)
      (let loop ([items (cdddr (project-datum model))] [previous #f] [n 0] [acc '()])
        (if (null? items) (reverse acc)
            (let* ([tag (caar items)] [pos (if (eq? previous tag) (+ n 1) 1)])
              (loop (cdr items) tag pos (cons (cons pos (car items)) acc))))))
    (define (diff a b)
      (map (lambda (entry)
             (list (symbol->string (cadr entry)) (caddr entry) (format "第 ~a 位" (car entry))))
           (filter (lambda (entry) (not (member entry b))) a)))
    (let ([old (if prior (indexed prior) '())] [new (indexed m)])
      (json:make-object [before (diff old new)] [after (diff new old)])))
  ;; A conservative review list, not a prediction or permission to publish.
  ;; Include removed resources and consumers of changed components. Treat
  ;; shared rules, qualifications and calendar edits as factory-wide changes.
  (define (review-scope m prior delta wip)
    (define models (if prior (list prior m) (list m)))
    (define changed (append (field delta 'before) (field delta 'after)))
    (define routes (apply append (map recipes models)))
    (define items (apply append (map parts models)))
    (define ids (make-hashtable equal-hash equal?))
    (define (include! id) (hashtable-set! ids id #t))
    (define (included? id) (hashtable-contains? ids id))
    (define (candidates f)
      (map asset-id
           (filter (lambda (a)
                     (exists (lambda (r)
                               (and (included? (recipe-part r))
                                    (exists (lambda (op)
                                              (exists (lambda (pool) (asset-eligible? op a pool))
                                                      (operation-needs op))) (recipe-ops r))))
                             (recipes f))) (assets f))))
    ;; A concurrent release returns the writer's revision error instead.
    (when (hashtable? wip) (error 'studio (field wip 'error)))
    (for-each
      (lambda (x)
        (cond [(member (car x) '("part" "release-rule")) (include! (cadr x))]
              [(equal? (car x) "recipe")
               (for-each (lambda (r) (when (equal? (recipe-id r) (cadr x))
                                       (include! (recipe-part r)))) routes)]
              [else (for-each (lambda (p) (include! (part-id p))) items)]))
      changed)
    (let close ()
      (let ([n (hashtable-size ids)])
        (for-each (lambda (p) (when (exists (lambda (b) (included? (car b))) (part-bom p))
                                (include! (part-id p)))) items)
        (unless (= n (hashtable-size ids)) (close))))
    (json:make-object
      [products (list-sort string<? (vector->list (hashtable-keys ids)))]
      [resources (list-sort string<? (fold-left (lambda (acc x) (if (member x acc) acc (cons x acc)))
                                                 '() (apply append (map candidates models))))]
      [at (car wip)]
      [orders (filter (lambda (o) (included? (cadr o))) (cdr wip))]))
  (define (actual m c)
    (define script (field c 'scenario))
    (if (factory? m)
        (let ([db (open-journal ":memory:" (factory-datum m) 'simulation)])
          (dynamic-wind void
            (lambda ()
              (let* ([scenario (read-scenario-port (open-input-string script) 'qualification)]
                     [s (simulate-factory! m db scenario)] [status (factory-result m s 'simulation db)])
                (values (list (field status 'fulfilled) (get s 'serial) (get s 'reworked) (get s 'scrap))
                        (check-facts c status))))
            (lambda () (close-journal! db))))
        (let ([s (field (project-check m script #f) 'candidate)])
          (values (list (field s 'publishable) (field s 'scrapped)) '()))))
  (define (regress m tests)
    (define (test c)
      (define id (field c 'id))
      (guard (e [else (json:make-object [id id] [pass #f]
                        [error (if (message-condition? e) (condition-message e) "场景执行失败")])])
        (let-values ([(result checks) (actual m c)])
          (let* ([expected (json:ref c 'expect #f)]
                 [failure (find (lambda (x) (not (field x 'pass))) checks)]
                 [report (json:make-object [id id] [checks checks]
                           [pass (and (not failure) (if expected (equal? expected result) (car result)))]
                           [expected (or expected '("publishable"))] [actual result])])
            (when failure
              (json:set! report 'error
                (format "~a ~a 预期 ~a，实际 ~a"
                        (if (equal? "events" (field failure 'metric)) "事件数" "消耗量")
                        (field failure 'key) (field failure 'expected) (field failure 'actual))))
            report))))
    (map test tests))
  ;; Bind a review to *all* inputs affecting deployment, including the
  ;; production baseline, target, note and treatment of work in progress.
  (define (binding m obj)
    (render-json (json:make-object [source (project-source m)]
      [manifest (and (factory? m) (factory-manifest m))] [expected (field obj 'expected)]
      [scenario (field obj 'scenario)] [wip (json:ref obj 'wip "block")]
      [siteConfirmation (json:ref obj 'siteConfirmation #f)]
      [target (json:ref obj 'target 0)] [note (field obj 'note)])))
  (define (qualify! db project obj m control)
    (define active (control (if (eqv? (field obj 'expected) 0) '(releases) '(active))))
    (define author (json:ref obj 'author "studio"))
    (define suite (policy db project obj))
    (define site (and production? (commissioning-review project m obj (erlang:now))))
    (define assured? (and (factory? m) (assurance-policy m)))
    (define standards (if assured? (enterprise-check! db m) '()))
    (when assured? (governance-actor! m author 'engineer))
    (unless (and (pair? (cdr suite)) (valid-id? author) (valid-id? (field obj 'note))
                 (or (not production?) (hashtable-contains? obj 'author))
                 (eqv? (field obj 'expected) (field active 'revision)))
      (error 'studio "申请人、变更说明或生产版本不符"))
    (let* ([id (fresh-id)] [revision (field active 'revision)]
           [prior (and (positive? revision) (project-model (field active 'source)))]
           [changes (standard-upgrades prior m)]
           [apps? (and (factory? m) (pair? (factory-apps m)))]
           [trial (and (or apps? (pair? changes)) (project-preview "" ":memory:" m (field obj 'scenario) #f))]
           [upgrades (if (null? changes) '() (upgrade-results changes (field trial 'status)))]
           [coverage (if apps? (field trial 'appCoverage) '())]
           [results (append (regress m (cdr suite)) upgrades
                      (map (lambda (a)
                             (json:make-object [id (string-append "应用 / " (field a 'id))] [pass (field a 'pass)]
                               [expected (list (length (field a 'edges)))]
                               [actual (list (- (length (field a 'edges)) (length (field a 'missing))))])) coverage))]
           [delta (impact m prior)]
           [scope (and (factory? m)
                       (review-scope m prior delta
                                     (if prior (control (list 'review-wip revision)) '(0))))]
           [report (json:make-object [ok #t] [id id] [author author] [created_ms (erlang:now)]
                    [generation (field project 'generation)] [revision (field active 'revision)]
                    [approval (or (car suite) (pair? changes) apps? (and assured? #t))]
                    [enterprise_standards standards] [appCoverage coverage] [upgrades upgrades] [siteReview site]
                    [manifest (and (factory? m) (factory-manifest m))] [impact delta] [reviewScope scope] [results results]
                    [pass (for-all (lambda (r) (field r 'pass)) results)])]
           [bound (binding m obj)] [encoded (render-json report)])
      (define (record!)
        (with-project-generation db project
          (lambda ()
            (execute "INSERT INTO gates VALUES (?,?,?,?,?)" id (field project 'id)
                     (field project 'generation) bound encoded)
            report)))
      (control (list 'record-gate (field obj 'expected) record!))))
  (define (release-evidence! db project obj m control candidate)
    (define gate (json:ref obj 'gate #f))
    (define suite (policy db project obj))
    (define assured? (and (factory? m) (assurance-policy m)))
    (define (approve)
      (let ([reviewer (field obj 'reviewer)] [bound (binding m obj)])
        (match (with-project-generation db project
                 (lambda ()
                   (execute "SELECT report FROM gates WHERE id=? AND project=? AND generation=? AND binding=?"
                            gate (field project 'id) (field project 'generation) bound)))
          [(#(,report))
           (let ([qa (parse-json report)])
             (when assured? (governance-actor! m reviewer 'reviewer) (enterprise-check! db m))
             (unless (and (valid-id? reviewer) (not (equal? reviewer (field qa 'author))))
               (error 'studio "复核人与申请人须不同"))
             (json:extend-object qa [reviewer reviewer] [reviewed_ms (erlang:now)]))]
          [,_ (error 'studio "验收已失效，请重新申请")])))
    (when production? (commissioning-review project m obj (erlang:now)))
    (cond
      [(and (or (car suite) assured? (and (factory? m) (pair? (factory-apps m)))) (not gate))
       (error 'studio "需要回归验收及独立复核")]
      [(or gate (and (factory? m) (exists (lambda (c) (json:ref c 'expect #f)) (cdr suite))))
       (let ([qa (if gate (approve) (qualify! db project obj m control))])
         (unless (field qa 'ok) (error 'studio (field qa 'error)))
         (unless (field qa 'pass) (error 'studio "项目回归未通过" (field (find (lambda (x) (not (field x 'pass))) (field qa 'results)) 'id)))
         (json:set! candidate 'qualification qa))])
    candidate))
