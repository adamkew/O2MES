(library (mes projects)
  (export init-projects! find-project list-projects create-project! save-draft!
          rename-project! require-family field fresh-id scenario-by-id)
  (import (chezscheme) (swish db) (swish json)
          (only (swish osi) uuid->string osi_make_uuid)
          (only (swish erlang) match)
          (mes workbench) (mes metamodel) (mes calendar) (mes protocol))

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
  (define (init-projects! db model script reference)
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
      ;; Pre-project Studio journals stay at the original location.
      (unless (exists (lambda (v) (equal? "project_id" (vector-ref v 1)))
                      (execute "PRAGMA table_info(runs)"))
        (execute "ALTER TABLE runs ADD COLUMN project_id TEXT NOT NULL DEFAULT 'default'")
        (execute "ALTER TABLE runs ADD COLUMN scene TEXT NOT NULL DEFAULT '主场景'"))
      (seed "default" (cadr (project-datum model)) model (single script))
      (seed "review" "轴件复核 · 返修回车削" (project-model (sample "review")) (single (sample "review-shift")))
      (seed "retest" "轴件复核 · 直接复检" (project-model (sample "retest")) (single (sample "review-shift")))
      (seed "factory" "精密传动组件工厂" (project-model (field reference 'source)) (field reference 'cases))))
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
             (execute "SELECT name,family,initial,script,source,cases,selected,generation
                       FROM projects WHERE id=?" id))
      [(#(,name ,family ,initial ,script ,source ,cases ,selected ,gen))
       (json:make-object [id id] [name name] [family family] [generation gen]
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
    (define source (if (hashtable-contains? obj 'copy)
                       (find-project db (field obj 'copy)) obj))
    (define m (project-model (field source 'source)))
    (define cases (check-cases (field source 'cases)))
    (define selected (field source 'selected))
    (define id (fresh-id))
    (project-preview "" ":memory:" m (field (scenario-by-id cases selected) 'scenario) #f)
    (transaction db (new-project id (field obj 'name) m cases selected))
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
