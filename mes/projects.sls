(library (mes projects)
  (export init-projects! find-project list-projects create-project! save-draft!
          rename-project! require-family field fresh-id scenario-by-id)
  (import (chezscheme) (swish db) (swish json)
          (only (swish osi) uuid->string osi_make_uuid)
          (only (swish erlang) match)
          (mes application) (mes derivation) (mes assets) (mes workbench) (mes metamodel) (mes calendar) (mes protocol))

  (define (field obj key)
    (unless (and (json:object? obj) (hashtable-contains? obj key))
      (error 'studio "missing field" key))
    (json:ref obj key #f))
  (define (fresh-id) (string-downcase (uuid->string (osi_make_uuid))))
  (define (require-family project m)
    (unless (equal? (field project 'family) (model-family m))
      (error 'studio "模型类型与项目不一致，请导入为独立项目"))
    m)
  (define (scenario-by-id cases id)
    (or (find (lambda (c) (equal? id (field c 'id))) cases)
        (error 'studio "项目中找不到该场景" id)))
  (define (checked-name name)
    (unless (valid-id? name) (error 'studio "项目名称应为 1 到 100 个字符"))
    (when (pair? (execute "SELECT id FROM projects WHERE name=?" name))
      (error 'studio "项目名称已存在，请使用其他名称"))
    name)
  (define (entry id title script)
    (json:make-object [id id] [title title] [scenario script]))
  (define (new-project id name m cases selected)
    (let* ([source (project-source m)] [script (field (scenario-by-id cases selected) 'scenario)])
      (execute "INSERT INTO projects(id,name,family,initial,script,source,cases,selected,generation)
                VALUES (?,?,?,?,?,?,?,?,0)"
               id (checked-name name) (model-family m) source script source
               (render-json (json:make-object [items cases])) selected)))
  ;; Reference and commissioned acceptance tests have independent expectations.
  ;; Standalone factories qualify the current trial with the current model.
  (define (bind-suite id template strict tests)
    (execute "INSERT OR IGNORE INTO acceptance VALUES (?,?,?,?)"
             id template (if strict 1 0) (render-json (json:make-object [cases tests]))))
  (define (init-projects! db model script)
    (define (seed id name m cases)
      (when (null? (execute "SELECT 1 FROM projects WHERE id=?" id))
        (new-project id name m cases (field (car cases) 'id))))
    (define (single script) (list (entry "main" "主场景" script)))
    (define (sample name) (call-with-input-file (string-append "examples/" name ".scm") get-string-all))
    (transaction db
      (execute "CREATE TABLE IF NOT EXISTS projects(
                id TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL, family TEXT NOT NULL,
                initial TEXT NOT NULL, script TEXT NOT NULL, source TEXT NOT NULL,
                cases TEXT NOT NULL, selected TEXT NOT NULL, generation INTEGER NOT NULL)")
      (execute "CREATE TABLE IF NOT EXISTS drills(project TEXT PRIMARY KEY, origin TEXT NOT NULL)")
      (execute "CREATE TABLE IF NOT EXISTS derivations(project TEXT PRIMARY KEY, trace TEXT NOT NULL)")
      (seed "default" (cadr (project-datum model)) model (single script))
      (seed "review" "轴件复核 · 返修回车削" (project-model (sample "review")) (single (sample "review-shift")))
      (seed "retest" "轴件复核 · 直接复检" (project-model (sample "retest")) (single (sample "review-shift")))
      (execute "CREATE TABLE IF NOT EXISTS acceptance(project TEXT PRIMARY KEY, template TEXT NOT NULL,
                approval INTEGER NOT NULL, suite TEXT NOT NULL)")
      (for-each
        (lambda (template)
          (let ([id (field template 'id)] [cases (field template 'cases)])
            (seed id (field template 'name) (project-model (field template 'source)) cases)
            (bind-suite id id (field template 'approval) cases))) templates)))
  (define (list-projects db)
    (define (info v)
      (match v
        [#(,id ,name ,family ,gen ,count)
         (json:make-object [id id] [name name] [family family] [generation gen] [runs count])]))
    (json:make-object [ok #t] [projects (map info
      (transaction db
        (execute "SELECT id,name,family,generation,(SELECT count(*) FROM runs WHERE project_id=p.id)
                  FROM projects p ORDER BY p.rowid")))]))
  (define (find-project db id)
    (define (focus key)
      (let ([t (find (lambda (t) (equal? key (field t 'id))) templates)])
        (and t (field t 'focus))))
    (match (transaction db
             (execute "SELECT name,family,initial,script,source,cases,selected,generation,
                              coalesce((SELECT template FROM acceptance WHERE project=projects.id),''),
                              coalesce((SELECT trace FROM derivations WHERE project=projects.id),''),
                              coalesce((SELECT origin FROM drills WHERE project=projects.id),'')
                       FROM projects WHERE id=?" id))
      [(#(,name ,family ,initial ,script ,source ,cases ,selected ,gen ,template ,trace ,origin))
       (json:make-object [id id] [name name] [family family] [generation gen]
         [drill (and (not (equal? origin "")) origin)]
         [derivation (and (not (equal? trace "")) (parse-json trace))]
         [template template] [focus (focus template)] [initial initial] [script script] [source source] [selected selected]
         [cases (field (parse-json cases) 'items)])]
      [,_ (error 'studio "找不到制造项目" id)]))
  (define (check-cases cases)
    (define seen (make-hashtable string-hash string=?))
    (define titles (make-hashtable string-hash string=?))
    (unless (and (list? cases) (<= 1 (length cases) 100))
      (error 'studio "请提供 1 至 100 个场景"))
    (for-each
      (lambda (c)
        (let ([key (field c 'id)] [title (field c 'title)])
          (unless (and (valid-id? key) (valid-id? title)
                       (not (hashtable-contains? seen key)) (not (hashtable-contains? titles title)))
            (error 'studio "场景标识或名称重复或无效"))
          (hashtable-set! seen key #t)
          (hashtable-set! titles title #t)
          (read-scenario-port (open-input-string (field c 'scenario)) key)))
      cases)
    cases)
  (define (create-project! db obj)
    (if (hashtable-contains? obj 'derive)
        (let* ([spec (field obj 'derive)] [p (find-project db (field spec 'project))]
               [name (field obj 'name)] [id (fresh-id)])
          (when (exists (lambda (k) (hashtable-contains? obj k)) '(template copy source cases asset application derivation))
            (error 'studio "路线派生不能混用其他项目来源"))
          (let-values ([(m cases trace) (derive-factory p name spec)])
            ;; Run all generated scenarios in isolation before publishing
            ;; the new project. Re-check the input generation at commit.
            (for-each
              (lambda (c)
                (let* ([preview (project-preview "" ":memory:" m (field c 'scenario) #f)]
                       [s (field preview 'status)])
                  (unless (and (equal? (field c 'expect) (map (lambda (k) (field s k)) '(fulfilled serial reworked scrap)))
                               (for-all (lambda (x) (field x 'pass))
                                 (check-facts c (json:extend-object s [events (field preview 'events)]))))
                    (error 'studio "派生场景未通过" (field c 'title))))) cases)
            (transaction db
              (guard-generation p spec)
              (new-project id name m cases "main")
              (derive-app! id #f #f)
              (bind-suite id "" #t cases)
              (execute "INSERT INTO derivations VALUES (?,?)" id (render-json trace)))
            (json:make-object [ok #t] [id id])))
        (import-project! db obj)))
  (define (import-project! db obj)
    (define copy (json:ref obj 'copy #f))
    ;; A workspace carries its template as provenance. On import its
    ;; supplied source and scenarios must be validated, never replaced
    ;; by the starter model. Template creation supplies only a name and ID.
    (define template (and (not (hashtable-contains? obj 'source))
                          (json:ref obj 'template #f)))
    (define origin
      (or (json:ref obj 'asset #f)
          (and (hashtable-contains? obj 'source) (not (equal? (json:ref obj 'template "") ""))
               (json:ref obj 'template #f))))
    (define source (cond [copy (find-project db copy)] [template (asset template)] [else obj]))
    (define m (project-model (field source 'source)))
    (define cases (check-cases (field source 'cases)))
    (define selected (field source 'selected))
    (define id (fresh-id))
    (define provenance (json:ref obj 'derivation #f))
    (define-values (frozen trace)
      (if provenance
          (begin
            (unless (and (not copy) (not origin) (not template) (equal? (model-family m) "factory"))
              (error 'studio "建厂来源不能与其他项目来源混用"))
            (restore-derivation provenance))
          (values #f #f)))
    (when origin
      (unless (and (not copy) (not template) (equal? (model-family m) "factory"))
        (error 'studio "资产来源只适用于独立工厂项目包"))
      (asset origin)
      (when (and (hashtable-contains? obj 'template) (not (equal? origin (field obj 'template))))
        (error 'studio "项目资产来源不一致")))
    (project-preview "" ":memory:" m (field (scenario-by-id cases selected) 'scenario) #f)
    (transaction db
      (new-project id (field obj 'name) m cases selected)
      (derive-app! id copy (json:ref obj 'application #f))
      (cond [copy
             (when (eq? (json:ref obj 'drill #f) #t)
               (execute "INSERT INTO drills VALUES (?,?)" id copy))
             (execute "INSERT INTO derivations SELECT ?,trace FROM derivations WHERE project=?" id copy)
             (execute "INSERT INTO acceptance SELECT ?,template,approval,suite FROM acceptance WHERE project=?" id copy)]
            [template (bind-suite id template #t cases)]
            [origin (bind-suite id origin #t (field (asset origin) 'cases))]
            [trace
             (bind-suite id "" #t frozen)
             (execute "INSERT INTO derivations VALUES (?,?)" id (render-json trace))]
            [else (void)]))
    (json:make-object [ok #t] [id id]))
  (define (guard-generation project obj)
    (let ([id (field project 'id)] [expected (field obj 'expected)])
      (unless (and (eqv? expected (field project 'generation))
                   (equal? (execute "SELECT generation FROM projects WHERE id=?" id)
                           (list (vector expected))))
        (error 'studio "草稿已在另一窗口更新，请刷新后重新核对"))))
  (define (rename-project! db project obj)
    (transaction db
      (guard-generation project obj)
      (execute "UPDATE projects SET name=?,generation=generation+1 WHERE id=?"
               (checked-name (field obj 'name)) (field project 'id)))
    (json:make-object [ok #t] [id (field project 'id)]))
  (define (save-draft! db project obj)
    (define m (require-family project (project-model (field obj 'source))))
    (define script (field obj 'scenario))
    ;; Undo/redo can restore the whole scene list, including a prior save-as.
    ;; Validate that snapshot and commit it under the same generation check.
    (define cases (if (hashtable-contains? obj 'cases)
                      (check-cases (field obj 'cases)) (field project 'cases)))
    (define selected (field obj 'selected))
    (define title (json:ref obj 'new_title #f))
    (define next
      (if title
          (begin
            (unless (and (< (length cases) 100) (valid-id? title) (valid-id? selected)
                         (not (exists (lambda (x) (or (equal? selected (field x 'id))
                                                     (equal? title (field x 'title)))) cases)))
              (error 'studio "场景名称重复或已达上限"))
            (append cases (list (entry selected title script))))
          (let ([chosen (scenario-by-id cases selected)])
            (map (lambda (c) (if (eq? chosen c) (entry selected (field c 'title) script) c)) cases))))
    (define run (project-preview "" ":memory:" m script #f))
    (transaction db
      (guard-generation project obj)
      (execute "UPDATE projects SET source=?,cases=?,selected=?,generation=generation+1 WHERE id=?"
               (field run 'source) (render-json (json:make-object [items next]))
               selected (field project 'id)))
    (json:extend-object run [generation (+ 1 (field project 'generation))]
                            [cases next] [selected selected])))
