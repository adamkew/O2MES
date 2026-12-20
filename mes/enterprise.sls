(library (mes enterprise)
  (export init-enterprise! enterprise-index enterprise-command enterprise-check! governance-actor! engineering-index sync-enterprise!)
  (import (chezscheme) (swish db) (swish json) (only (swish erlang) erlang:now match catch)
          (mes projects) (mes workbench) (mes protocol) (mes factory model)
          (mes factory enterprise-standard) (only (mes metamodel) valid-id?))
  ;; Preserve a domain rejection across Swish's database actor while keeping
  ;; rollback and generation checks inside the same SQLite transaction.
  (define-syntax enterprise-transaction
    (syntax-rules ()
      [(_ db body ...)
       (match (catch (transaction db body ...))
         [#(EXIT ,reason) (if (condition? reason) (raise reason)
                              (error 'studio "企业标准事务失败，请刷新后重试"))]
         [,value value])]))
  (define (init-enterprise! db)
    (enterprise-transaction db (execute "CREATE TABLE IF NOT EXISTS enterprise_standards(
      enterprise TEXT NOT NULL,id TEXT NOT NULL,revision INTEGER NOT NULL,record TEXT NOT NULL,
      PRIMARY KEY(enterprise,id,revision))")
      (execute "CREATE TABLE IF NOT EXISTS enterprise_adoptions(
        project TEXT NOT NULL,release_revision INTEGER NOT NULL,enterprise TEXT NOT NULL,
        standard TEXT NOT NULL,standard_revision INTEGER NOT NULL,record TEXT NOT NULL,
        PRIMARY KEY(project,release_revision,standard))")))
  (define (governance-actor! f employee role)
    (require! (assurance-policy f) "此流程须绑定制造运营保障标准")
    (let* ([org (factory-operations f)] [person (ops-item org 'people employee)]
           [pool (get (assurance-policy f) role)]
           [cert (qualifications-at org (get person 'resource) (erlang:now) pool)])
      (require! cert "工程或标准办理人缺少当前岗位资格" employee pool)))
  (define (lookup enterprise id revision)
    (match (execute "SELECT record FROM enterprise_standards WHERE enterprise=? AND id=? AND revision=?" enterprise id revision)
      [(#(,text)) (parse-json text)] [,_ (error 'studio "企业标准版本不存在" id revision)]))
  (define (enterprise-check! db f . owned-transaction)
    (define a (site-standard-binding f))
    (define (check)
      (let* ([org (factory-operations f)]
             [r (if (pair? owned-transaction) (lookup (get org 'enterprise) (get a 'id) (get a 'revision))
                    (enterprise-transaction db (lookup (get org 'enterprise) (get a 'id) (get a 'revision))))]
               [body (standard-body f (get a 'bindings))])
          (require! (and (equal? (field r 'phase) "approved") (member (get org 'id) (field r 'sites))
                         (equal? body (field r 'body)))
                    "企业标准未批准、已撤回、本站不适用或本站修改了受控业务定义" (get a 'id))
          (list (json:make-object [id (get a 'id)] [revision (get a 'revision)] [enterprise (get org 'enterprise)]
                  [site (get org 'id)] [approval (field r 'prior)] [body body]
                  [bindings (map (lambda (b) (json:make-object [kind (get b 'kind)] [logical (get b 'logical)] [local (get b 'local)]))
                                 (get a 'bindings))]))))
    (if a (check) '()))
  (define (enterprise-index db project)
    (define f (project-model (field project 'source)))
    (define org (and (factory? f) (factory-operations f)))
    (json:make-object [ok #t] [enterprise (and org (get org 'enterprise))]
      [standards (if (not org) '()
        (map (lambda (v) (parse-json (vector-ref v 0)))
             (enterprise-transaction db (execute "SELECT record FROM enterprise_standards WHERE enterprise=? ORDER BY id,revision"
                                      (get org 'enterprise)))))]
      [adoptions (if (not org) '()
        (map (lambda (v) (parse-json (vector-ref v 0)))
             (enterprise-transaction db (execute "SELECT record FROM enterprise_adoptions WHERE enterprise=? ORDER BY project,release_revision"
                                      (get org 'enterprise)))))]))
  (define (sync-enterprise! db project control)
    ;; Rebuildable index, sourced only from committed release evidence. A
    ;; crash after activation cannot turn an uncommitted draft into a receipt.
    (define releases (field (control '(releases)) 'releases))
    (enterprise-transaction db
      (for-each (lambda (r)
        (let ([q (json:ref (field r 'evidence) 'qualification #f)])
          (when q
            (for-each (lambda (a)
              (let ([receipt (json:extend-object a [project (field project 'id)] [gate (field q 'id)]
                               [applied_revision (field r 'revision)] [applied_ms (field r 'created_ms)] [phase "applied"])])
                (execute "INSERT OR IGNORE INTO enterprise_adoptions VALUES(?,?,?,?,?,?)"
                  (field project 'id) (field r 'revision) (field a 'enterprise) (field a 'id) (field a 'revision) (render-json receipt))))
              (json:ref q 'enterprise_standards '()))))) releases)))
  (define (qualification db project f gate)
    (match (execute "SELECT binding,report FROM gates WHERE id=? AND project=? AND generation=?"
                                    gate (field project 'id) (field project 'generation))
      [(#(,binding ,report))
       (let ([q (parse-json report)] [b (parse-json binding)])
         (require! (and (field q 'pass) (equal? (field b 'source) (project-source f))) "标准资格验证不匹配当前完整定义") q)]
      [,_ (error 'studio "缺少当前草稿的通过资格验证")] ))
  (define (enterprise-command db project obj)
    (define f (project-model (field project 'source)))
    (define org (factory-operations f))
    (define enterprise (get org 'enterprise))
    (define action (field obj 'action))
    (define id (field obj 'id)) (define revision (field obj 'revision))
    (define employee (field obj 'employee)) (define ref (field obj 'reference)) (define reason (field obj 'reason))
    (define (valid! x) (require! (and (valid-id? x) (not (equal? x "-"))) "缺少有效业务标识或证据"))
    (define (event r)
      (json:make-object [action action] [employee employee] [reference ref] [reason reason] [time_ms (erlang:now)]
        [phase (field r 'phase)] [body (field r 'body)] [sites (field r 'sites)]))
    (define (save! r create?)
      (define history (json:ref r 'history '()))
      (require! (not (exists (lambda (h) (equal? ref (field h 'reference))) history)) "企业标准凭据重复")
      (json:set! r 'prior ref) (json:set! r 'history (append history (list (event r))))
      (if create?
          (execute "INSERT INTO enterprise_standards VALUES(?,?,?,?)" enterprise id revision (render-json r))
          (execute "UPDATE enterprise_standards SET record=? WHERE enterprise=? AND id=? AND revision=?" (render-json r) enterprise id revision))
      (json:make-object [ok #t] [standard r]))
    (for-each valid! (list id employee ref reason))
    (require! (and (fixnum? revision) (<= 1 revision 2147483647)) "企业标准版次不符")
    (governance-actor! f employee (if (member action '("propose" "revise")) 'engineer 'reviewer))
    (enterprise-transaction db
      (require! (equal? (execute "SELECT generation FROM projects WHERE id=?" (field project 'id))
                        (list (vector (field project 'generation)))) "草稿已变化")
      (cond
        [(member action '("propose" "revise"))
         (let* ([old (and (equal? action "revise") (lookup enterprise id revision))]
                [bindings (map (lambda (b) (row 'kind (field b 'kind) 'logical (field b 'logical) 'local (field b 'local))) (field obj 'bindings))]
                [body (standard-body f bindings)] [sites (field obj 'sites)]
                [q (qualification db project f (field obj 'gate))]
                [r (json:make-object [id id] [revision revision] [enterprise enterprise] [phase "draft"]
                     [author employee] [project (field project 'id)] [source (project-source f)] [body body]
                     [bindings (field obj 'bindings)] [sites sites] [gate (field q 'id)]
                     [history (if old (field old 'history) '())])])
           (require! (and (list? sites) (pair? sites) (for-all valid-id? sites)) "须指定适用站点")
           (if old
               (require! (and (equal? (field old 'phase) "draft") (equal? (field old 'prior) (field obj 'prior))
                              (equal? (field old 'project) (field project 'id))) "仅能修改本站尚未批准的标准草案")
               (require! (null? (execute "SELECT revision FROM enterprise_standards WHERE enterprise=? AND id=? AND revision=?"
                                         enterprise id revision)) "标准版次已存在"))
           (save! r (not old)))]
        [(member action '("approve" "reject" "withdraw"))
         (let* ([r (lookup enterprise id revision)] [source (project-model (field r 'source))])
           (governance-actor! source employee 'reviewer)
           (require! (and (equal? (field r 'prior) (field obj 'prior)) (not (equal? employee (field r 'author)))
                          (equal? (field r 'phase) (if (equal? action "withdraw") "approved" "draft")))
                     "企业标准状态、最新凭据或独立审批人不符")
           (json:set! r 'phase (cond [(equal? action "approve") "approved"] [(equal? action "reject") "rejected"] [else "withdrawn"]))
           (json:set! r 'reviewer employee) (save! r #f))]
        [else (error 'studio "未知企业标准动作")])) )
  (define (engineering-index db project control)
    (define releases (field (control '(releases)) 'releases))
    (define rows (enterprise-transaction db (execute "SELECT generation,binding,report FROM gates WHERE project=? ORDER BY rowid DESC" (field project 'id))))
    (sync-enterprise! db project control)
    (json:make-object [ok #t]
      [changes (map (lambda (v)
                      (let* ([b (parse-json (vector-ref v 1))] [q (parse-json (vector-ref v 2))]
                             [actual (find (lambda (r) (let ([proof (json:ref (field r 'evidence) 'qualification #f)])
                                                        (and proof (equal? (field q 'id) (field proof 'id))))) releases)])
                        (json:extend-object q [note (field b 'note)] [wip (field b 'wip)]
                          [phase (cond [actual "applied"] [(not (field q 'pass)) "failed"]
                                       [(not (= (vector-ref v 0) (field project 'generation))) "superseded"] [else "qualified"])]
                          [applied_revision (and actual (field actual 'revision))]
                          [release_evidence (and actual (field actual 'evidence))]))) rows)]
      [adoptions (apply append (map (lambda (r)
                      (let ([q (json:ref (field r 'evidence) 'qualification #f)])
                        (if q (map (lambda (a) (json:extend-object a [applied_revision (field r 'revision)]))
                                   (json:ref q 'enterprise_standards '())) '()))) releases))])))
