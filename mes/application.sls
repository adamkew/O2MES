(library (mes application)
  (export init-applications! application! derive-app! latest-app)
  (import (chezscheme) (swish db) (swish json) (only (swish erlang) erlang:now match)
          (mes forms) (mes protocol) (mes behavior))
  (define (init-applications! db)
    (transaction db
      (execute "CREATE TABLE IF NOT EXISTS app_models(
        project TEXT, version INTEGER, source TEXT NOT NULL, PRIMARY KEY(project,version))")
      (execute "CREATE TABLE IF NOT EXISTS app_events(
        seq INTEGER PRIMARY KEY, project TEXT NOT NULL, entity TEXT NOT NULL, id TEXT NOT NULL,
        revision INTEGER NOT NULL, version INTEGER NOT NULL, record TEXT NOT NULL, audit TEXT NOT NULL,
        UNIQUE(project,entity,id,revision))")
      (execute "CREATE TRIGGER IF NOT EXISTS keep_app_events BEFORE UPDATE ON app_events
                BEGIN SELECT RAISE(ABORT,'immutable application event'); END")
      (execute "CREATE TRIGGER IF NOT EXISTS retain_app_events BEFORE DELETE ON app_events
                BEGIN SELECT RAISE(ABORT,'immutable application event'); END")
      (execute "INSERT OR IGNORE INTO app_models SELECT id,1,? FROM projects" (render-json default-application))))
  (define (latest-app project)
    (let ([v (car (execute "SELECT version,source FROM app_models WHERE project=? ORDER BY version DESC LIMIT 1" project))])
      (values (vector-ref v 0) (parse-json (vector-ref v 1)))))
  (define (derive-app! project copy supplied)
    (let ([m (cond [copy (let-values ([(n m) (latest-app copy)]) m)]
                   [supplied (validate-application supplied)]
                   [else default-application])])
      (execute "INSERT INTO app_models VALUES (?,1,?)" project (render-json m))))
  (define (app-model project version)
    (parse-json (vector-ref (car (execute "SELECT source FROM app_models WHERE project=? AND version=?"
                                          project version)) 0)))
  (define (lookup project entity id)
    (match (execute "SELECT record FROM app_events WHERE project=? AND entity=? AND id=?
                     ORDER BY revision DESC LIMIT 1" project entity id)
      [(#(,text)) (parse-json text)]
      [,_ #f]))
  (define (persist! project entity id version revision state data creator actor role action prior reason production)
    (let ([record (json:make-object [entity entity] [id id] [version version] [revision revision]
                    [state state] [data data] [actor creator] [production production])]
          [event (json:make-object [entity entity] [id id] [version version] [revision revision]
                   [time_ms (erlang:now)] [from prior] [to state] [actor actor] [role role]
                   [action action] [reason reason] [production production])])
      (execute "INSERT INTO app_events(project,entity,id,revision,version,record,audit) VALUES (?,?,?,?,?,?,?)"
               project entity id revision version (render-json record) (render-json event))))
  (define (create! project version model body live)
    (define actor (identifier (required body 'actor)))
    (define role (required body 'role))
    (define e (entity-by-name model (required body 'entity)))
    (define id (identifier (required body 'id)))
    (define data (required body 'data))
    (define release #f)
    (ensure (equal? role (required e 'role)) "该岗位无权建单")
    (ensure (not (lookup project (named e) id)) "单号已存在")
    (check-data! e data
      (lambda (target key)
        (if target (ensure (lookup project target key) "关联单据不存在" target key)
            (let ([order (and live (required live 'ok)
                              (find (lambda (o) (equal? key (required o 'id))) (required live 'orders)))])
              (ensure order "本项目生产工单不存在" key)
              ;; Older orders keep their release after a WIP switch. A
              ;; route-only project has a separate ledger per revision.
              (let ([pinned (or (json:ref order 'release #f) (required live 'revision))])
                (ensure (or (not release) (= pinned release)) "一张单据不能关联不同生产版本的工单")
                (set! release pinned))))))
    (persist! project (named e) id version 1 (car (required e 'states)) data actor actor role
              "创建" "" "" release))
  (define (act! project body)
    (define actor (identifier (required body 'actor)))
    (define role (required body 'role))
    (define name (required body 'entity))
    (define id (required body 'id))
    (define action (required body 'action))
    (define reason (json:ref body 'reason ""))
    (define entry (or (lookup project name id) (error 'application "找不到单据")))
    (define version (required entry 'version))
    (define entity (entity-by-name (app-model project version) name))
    (define state (required entry 'state))
    (define data (required entry 'data))
    (define revision (required entry 'revision))
    (define actions (form-actions entity state data))
    (define choice (find (lambda (a) (equal? (named a) action)) actions))
    (ensure (accepts-signal? (task id revision state (map named actions))
                             id (required body 'revision) action) "单据已更新或条件不满足")
    (ensure (equal? role (required choice 'role)) "动作岗位不符")
    (when (json:ref choice 'independent #f)
      (ensure (not (equal? actor (required entry 'actor))) "申请人与复核人必须不同"))
    (unless (and (equal? "" reason) (not (json:ref choice 'reason #f))) (identifier reason))
    (persist! project name id version (+ revision 1) (required choice 'to) data (required entry 'actor)
              actor role action state reason (required entry 'production)))
  (define (view project)
    (define roles '())
    (define models '())
    (define (remember role) (unless (member role roles) (set! roles (cons role roles))))
    (define (register version model)
      (set! models (cons (cons version model) models))
      (for-each (lambda (entity)
                  (remember (required entity 'role))
                  (for-each (lambda (a) (remember (required a 'role))) (required entity 'actions)))
                (required model 'entities))
      model)
    (define (row v)
      (let* ([r (parse-json (vector-ref v 0))] [n (required r 'version)] [cached (assv n models)]
             [model (if cached (cdr cached) (register n (app-model project n)))]
             [e (entity-by-name model (required r 'entity))])
        (json:extend-object r [actions (form-actions e (required r 'state) (required r 'data))])))
    (let-values ([(version model) (latest-app project)])
      (register version model)
      (let ([records (map row (execute "SELECT record FROM app_events WHERE seq IN
                            (SELECT max(seq) FROM app_events WHERE project=? GROUP BY entity,id)
                            ORDER BY seq DESC" project))])
        (json:make-object [ok #t] [model model] [version version] [records records] [roles (reverse roles)]
          [history (map (lambda (v) (parse-json (vector-ref v 0)))
                        (execute "SELECT audit FROM app_events WHERE project=? ORDER BY seq DESC LIMIT 500" project))]))))
  (define (application! db project body status)
    (define op (and body (required body 'operation)))
    ;; Never call the production writer while holding the index transaction.
    (define live (and (equal? op "create") (status)))
    (transaction db
      (when body
        (if (equal? op "act") (act! project body)
            (let-values ([(version model) (latest-app project)])
              (ensure (eqv? version (required body 'expected)) "应用模型版本已更新")
              (cond [(equal? op "create") (create! project version model body live)]
                    [(equal? op "design")
                     (let ([candidate (validate-application (required body 'model))])
                       (execute "INSERT INTO app_models VALUES (?,?,?)" project (+ version 1) (render-json candidate)))]
                    [else (error 'application "未知应用动作")]))))
      (view project))))
