(library (mes projects)
  (export init-projects! find-project list-projects create-project! prepare-draft! save-draft! draft-status
          prepare-linked-draft! confirmed-engineering rename-project! require-family field fresh-id scenario-by-id)
  (import (chezscheme) (swish db) (swish json)
          (only (swish osi) uuid->string osi_make_uuid)
          (only (swish erlang) match)
          (only (mes factory manifest) factory-package-text)
          (only (mes engineering-quantities) quantity-contract)
          (only (mes engineering-index) reference-contract)
          (mes derivation) (mes assets) (mes workbench) (mes metamodel) (mes calendar) (mes protocol))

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
  (define (bind-suite id asset-id strict tests)
    (execute "INSERT OR IGNORE INTO acceptance VALUES (?,?,?,?)"
             id asset-id (if strict 1 0) (render-json (json:make-object [cases tests]))))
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
      ;; A confirmation names one exact, immutable input, not a session or
      ;; an authorization. Keep the result with the same project transaction.
      (execute "CREATE TABLE IF NOT EXISTS draft_confirmations(
                id TEXT PRIMARY KEY NOT NULL, project TEXT NOT NULL, expected INTEGER NOT NULL,
                intent TEXT NOT NULL, candidate TEXT NOT NULL,
                target INTEGER CHECK(target IS NULL OR target=expected+1))")
      (execute "CREATE TABLE IF NOT EXISTS drills(project TEXT PRIMARY KEY, origin TEXT NOT NULL)")
      (execute "CREATE TABLE IF NOT EXISTS derivations(project TEXT PRIMARY KEY, trace TEXT NOT NULL)")
      (seed "default" (cadr (project-datum model)) model (single script))
      (seed "review" "轴件复核 · 返修回车削" (project-model (sample "review")) (single (sample "review-shift")))
      (seed "retest" "轴件复核 · 直接复检" (project-model (sample "retest")) (single (sample "review-shift")))
      (execute "CREATE TABLE IF NOT EXISTS acceptance(project TEXT PRIMARY KEY, asset TEXT NOT NULL,
                approval INTEGER NOT NULL, suite TEXT NOT NULL)")
      (for-each
        (lambda (ref)
          (let ([id (field ref 'id)] [cases (field ref 'cases)])
            (seed id (field ref 'name) (project-model (field ref 'source)) cases)
            (bind-suite id id (field ref 'approval) cases))) reference-factories)))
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
    (match (transaction db
             (execute "SELECT name,family,initial,script,source,cases,selected,generation,
                              coalesce((SELECT asset FROM acceptance WHERE project=projects.id),''),
                              coalesce((SELECT trace FROM derivations WHERE project=projects.id),''),
                              coalesce((SELECT origin FROM drills WHERE project=projects.id),'')
                       FROM projects WHERE id=?" id))
      [(#(,name ,family ,initial ,script ,source ,cases ,selected ,gen ,asset-id ,trace ,origin))
       (json:make-object [id id] [name name] [family family] [generation gen]
         [drill (and (not (equal? origin "")) origin)]
         [derivation (and (not (equal? trace "")) (parse-json trace))]
         [asset asset-id] [focus (and (not (equal? asset-id "")) (field (asset asset-id) 'focus))]
         [initial initial] [script script] [source source] [selected selected]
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
    ;; Each creation path has one source. In particular, an import cannot
    ;; silently replace its saved model, add a sidecar or weaken acceptance.
    (define keys (cond [(hashtable-contains? obj 'derive) '(name derive)]
                       [(hashtable-contains? obj 'copy) '(name copy drill)]
                       [else '(name source cases selected asset derivation format)]))
    (unless (and (for-all (lambda (k) (memq k keys)) (vector->list (hashtable-keys obj)))
                 (equal? (json:ref obj 'format "o2mes-project/2") "o2mes-project/2"))
      (error 'studio "项目来源混用、字段或项目包格式不符"))
    (if (hashtable-contains? obj 'derive)
        (let* ([spec (field obj 'derive)] [p (find-project db (field spec 'project))]
               [name (field obj 'name)] [id (fresh-id)])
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
              (bind-suite id "" #t cases)
              (execute "INSERT INTO derivations VALUES (?,?)" id (render-json trace)))
            (json:make-object [ok #t] [id id])))
        (import-project! db obj)))
  (define (import-project! db obj)
    (define copy (json:ref obj 'copy #f))
    (define origin (json:ref obj 'asset #f))
    (define source (if copy (find-project db copy) obj))
    (define m (project-model (field source 'source)))
    (define cases (check-cases (field source 'cases)))
    (define selected (field source 'selected))
    (define id (fresh-id))
    (define provenance (json:ref obj 'derivation #f))
    (define-values (frozen trace)
      (if provenance
          (begin
            (unless (and (not origin) (equal? (model-family m) "factory"))
              (error 'studio "建厂来源不能与其他项目来源混用"))
            (restore-derivation provenance))
          (values #f #f)))
    (when (and origin (not (equal? (model-family m) "factory")))
      (error 'studio "资产来源只适用于独立工厂项目包"))
    (project-preview "" ":memory:" m (field (scenario-by-id cases selected) 'scenario) #f)
    (transaction db
      (new-project id (field obj 'name) m cases selected)
      (when copy (guard-generation source (json:make-object [expected (field source 'generation)])))
      (cond [copy
             (when (eq? (json:ref obj 'drill #f) #t)
               (execute "INSERT INTO drills VALUES (?,?)" id copy))
             (execute "INSERT INTO derivations SELECT ?,trace FROM derivations WHERE project=?" id copy)
             (execute "INSERT INTO acceptance SELECT ?,asset,approval,suite FROM acceptance WHERE project=?" id copy)]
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
  (define (draft-cases project obj)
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
    next)

  ;; JSON field order is not significant. List order, missing fields and
  ;; exact strings (including unselected scenes and source comments) are.
  (define (same-json? a b)
    (cond [(json:object? a)
           (and (json:object? b) (= (json:size a) (json:size b))
                (for-all (lambda (k) (and (hashtable-contains? b k)
                                          (same-json? (field a k) (field b k))))
                         (vector->list (hashtable-keys a))))]
          [(pair? a) (and (pair? b) (same-json? (car a) (car b)) (same-json? (cdr a) (cdr b)))]
          [else (equal? a b)]))
  (define (prepare-draft! db project obj)
    (prepare-linked-draft! db project obj #f))
  ;; The engineering proof is server-side confirmation metadata. It is never
  ;; read from the request intent and becomes history only on a committed target.
  (define (confirmed-engineering db id generation)
    (match (transaction db (execute "SELECT id,candidate FROM draft_confirmations WHERE project=? AND target=?"
                                    id generation))
      [() #f]
      [(#(,key ,text))
       (let* ([snapshot (parse-json text)] [proof (json:ref snapshot 'engineering #f)])
         (and proof (json:extend-object proof [confirmation key] [source (field snapshot 'source)])))]
      [,_ (error 'studio "工程修订不唯一")]))
  (define (prepare-linked-draft! db project obj proof)
    (define id (field project 'id))
    (define key (fresh-id))
    (unless (and (json:object? obj)
                 (for-all (lambda (k) (memq k '(source scenario selected cases new_title expected)))
                          (vector->list (hashtable-keys obj)))
                 (valid-id? (field obj 'selected))
                 (or (not (hashtable-contains? obj 'new_title)) (valid-id? (field obj 'new_title))))
      (error 'studio "草稿保存内容不完整或包含未知字段"))
    ;; Resolve even implicit scenes now, before an edit can be accepted.
    (let* ([model (require-family project (project-model (field obj 'source)))]
           [cases (draft-cases project obj)]
           [candidate (json:make-object [source (project-source model)] [cases cases]
                                        [selected (field obj 'selected)])]
           [snapshot (render-json (if proof (json:extend-object candidate [engineering proof]) candidate))]
           [intent (render-json obj)])
      (read-scenario-port (open-input-string (field obj 'scenario)) 'scenario)
      (transaction db
        (guard-generation project obj)
        (execute "INSERT INTO draft_confirmations(id,project,expected,intent,candidate) VALUES(?,?,?,?,?)"
                 key id (field obj 'expected) intent snapshot)))
    (json:make-object [ok #t] [projectId id] [confirmation key] [intent obj]))

  ;; Always look up the original project and the whole intent. No fallback
  ;; to the current generation, or to a direct unconfirmed write.
  (define (confirmation project key)
    (unless (valid-id? key) (error 'studio "请先核对草稿保存内容"))
    (match (execute "SELECT expected,intent,candidate,target FROM draft_confirmations WHERE project=? AND id=?"
                    (field project 'id) key)
      [(,row) row]
      [,_ (error 'studio "找不到本项目的草稿确认记录")]))
  (define (receipt project key expected target)
    (json:make-object [ok #t] [projectId (field project 'id)] [confirmation key] [expected expected]
      [state (cond [(integer? target) "committed"]
                   [(equal? (execute "SELECT generation FROM projects WHERE id=?" (field project 'id))
                            (list (vector expected))) "prepared"]
                   [else "stale"])]
      [generation (and (integer? target) target)]))
  (define (draft-status db project obj)
    (define key (field obj 'confirmation))
    (unless (= 1 (json:size obj)) (error 'studio "查询保存结果只需确认编号"))
    (transaction db
      (match (confirmation project key)
        [#(,expected ,_ ,_ ,target) (receipt project key expected target)])))

  (define (commit-draft! db project key original intent snapshot)
    (define id (field project 'id))
    (define expected (field original 'expected))
    (define selected (field original 'selected))
    (define cases (draft-cases project original))
    (define model (require-family project (project-model (field original 'source))))
    (define run (project-preview "" ":memory:" model (field original 'scenario) #f))
    (define source (field run 'source))
    (define scene-list (render-json (json:make-object [items cases])))
    (define candidate (parse-json snapshot))
    (when (hashtable-contains? candidate 'engineering)
      (let ([proof (field candidate 'engineering)])
        (when (and (pair? (field proof 'policies))
                   (not (same-json? (json:ref proof 'quantityContract #f) (quantity-contract))))
          (error 'studio "工程规则的量类型或换算依据变化，须重新预审"))
        (unless (equal? (json:ref proof 'referenceContract #f) (reference-contract))
          (error 'studio "工程引用声明缺失或已变化，须重新预审"))
        (unless (and (equal? (field project 'source) (field proof 'basis))
                     (equal? (factory-package-text model) (field proof 'artifact)))
          (error 'studio "工程依据或编译制品变化，须重新核对变更")))
      (json:delete! candidate 'engineering))
    (unless (same-json? candidate (json:make-object [source source] [cases cases] [selected selected]))
      (error 'studio "草稿预演与确认的工程或场景不一致"))
    ;; Recheck both the ticket and the head after preview, under the same
    ;; write lock. Another delivery may have completed during the preview.
    (transaction db
      (match (confirmation project key)
        [#(,base ,saved ,candidate ,target)
         (unless (and (= base expected) (equal? intent saved) (equal? snapshot candidate))
           (error 'studio "草稿确认记录已变化"))
         (if (integer? target)
             (receipt project key expected target)
             (begin
               (guard-generation project original)
               (execute "UPDATE projects SET source=?,cases=?,selected=?,generation=generation+1 WHERE id=?"
                        source scene-list selected id)
               (execute "UPDATE draft_confirmations SET target=? WHERE project=? AND id=?" (+ expected 1) id key)
               (json:extend-object run [generation (+ expected 1)] [cases cases] [selected selected]
                                  [confirmation key] [state "committed"] [projectId id])))])))

  (define (save-draft! db project obj)
    (define key (field obj 'confirmation))
    (match (transaction db (confirmation project key))
      [#(,expected ,text ,snapshot ,target)
       (let ([original (parse-json text)])
         (json:delete! obj 'confirmation)
         (unless (same-json? obj original) (error 'studio "保存内容与已核对的草稿不一致，请重新核对"))
         (cond [(integer? target) (receipt project key expected target)]
               [(not (eqv? expected (field project 'generation)))
                (error 'studio "草稿已在另一窗口更新，请刷新后重新核对")]
               [else (commit-draft! db project key original text snapshot)]))])))
