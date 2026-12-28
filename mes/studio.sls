(library (mes studio)
  (export make-studio-handler)
  (import (chezscheme) (swish db) (swish json)
          (only (swish erlang) erlang:now match)
          (only (swish io) path-combine)
          (mes derivation) (mes governance) (mes enterprise) (mes space-library) (mes unit-library) (mes metamodel) (mes representation) (mes protocol)
          (only (mes shadow run) shadow-catalog) (mes calendar) (mes projects) (mes workbench) (mes production)
          (mes shadow evidence) (mes shadow experiment) (mes planning) (mes plan-flow) (mes studio-language) (mes engineering-evidence)
          (only (mes engineering-repository) init-engineering-repository!)
          (only (mes factory model) factory-schema factory? factory-binding-notices)
          (mes factory standard-work) (mes studio-diagnostics)
          (only (mes factory service) factory-study))

  ;; The canvas and text editor go through the same compiler. JSON is only
  ;; a representation of the model, never an alternate process definition.
  (define (compile-request project obj)
    (unless (and (json:object? obj) (= (json:size obj) 1))
      (error 'studio "provide exactly one of source or model"))
    (guard (e [else
               (let ([d (and (equal? (field project 'family) "factory")
                             (compile-diagnostic e (json:ref obj 'source #f)))])
                 (if d (json:extend-object (json-error (condition-message e)) [diagnostic d]) (raise e)))])
      (let* ([m (require-family project
                  (if (hashtable-contains? obj 'model)
                      (project-compile-json (field project 'family) (field obj 'model))
                      (project-model (field obj 'source))))]
             [result (project-compiled m)]
             [notices (and (factory? m) (factory-binding-notices m))])
        (if (pair? notices)
            (json:extend-object result [warnings (binding-notices notices (json:ref obj 'source #f))])
            result))))

  ;; For a what-if, advance exactly one delivery in the parsed scenario.
  ;; Preserve the original ordering among commands that now share t=0.
  (define (preview-script obj)
    (define source (field obj 'scenario))
    (cond
      [(hashtable-contains? obj 'outage)
       (let* ([change (field obj 'outage)] [asset (field change 'asset)]
              [at (field change 'start)] [duration (field change 'duration)]
              [entries (read-scenario-port (open-input-string source) 'preview)])
         (unless (and (valid-id? asset) (fixnum? at) (fixnum? duration)
                      (<= 0 at 2147483647) (<= 1 duration 2147483647))
           (error 'studio "请选择设备并指定非负开始时间和正的停机时长"))
         (let make-id ([n 1])
           (let ([stop (format "trial-stop-~a" n)] [resume (format "trial-restore-~a" n)])
             (if (exists (lambda (x) (member (cadr x) (list stop resume))) entries)
                 (make-id (+ n 1))
                 (parameterize ([print-level #f] [print-length #f] [print-unicode #t] [print-graph #f])
                   (format "~s" (cons 'scenario
                     (map (lambda (x) (cons 'at x))
                       (list-sort (lambda (x y) (< (car x) (car y)))
                         (append entries (list (list at stop (list 'fault asset))
                                               (list (+ at duration) resume (list 'restore asset)))))))))))))]
      [(not (hashtable-contains? obj 'earlyReceipt)) source]
      [else
        (let* ([id (field obj 'earlyReceipt)]
               [items (read-scenario-port (open-input-string source) 'preview)]
               [entry (find (lambda (x) (equal? id (cadr x))) items)])
          (unless (and entry (positive? (car entry)) (eq? 'receive (caaddr entry)))
            (error 'studio "只能提前尚未到达的收料请求" id))
          (parameterize ([print-level #f] [print-length #f] [print-unicode #t] [print-graph #f])
            (format "~s" (cons 'scenario
              (map (lambda (x) (cons 'at (if (eq? x entry) (cons 0 (cdr x)) x))) items))))) ]))

  ;; Keep each simulation in its own replayable journal. Publish its immutable
  ;; inputs in the index only after all events have committed and the DB closed.
  ;; One Swish writer per Studio process serializes saves from different tabs.
  (define (open-index dir)
    (match (db:start&link #f (path-combine dir "studio-index.db") 'create)
      [#(ok ,db)
       (transaction db
         (execute "CREATE TABLE IF NOT EXISTS runs (
                     id TEXT PRIMARY KEY, name TEXT NOT NULL, created_ms INTEGER NOT NULL,
                     time_ms INTEGER NOT NULL, seq INTEGER NOT NULL,
                     source TEXT NOT NULL, scenario TEXT NOT NULL,
                     project_id TEXT NOT NULL, scene TEXT NOT NULL)"))
       db]
      [,_ (error 'studio "cannot open simulation index")]))

  (define (list-runs index project)
    (define (info row)
      (match row
        [#(,id ,name ,created ,time ,seq ,scene)
         (json:make-object [id id] [name name] [scene scene] [created_ms created] [time_ms time] [seq seq])]))
    (json:make-object [ok #t]
      [runs (map info
              (transaction index
                (execute "SELECT id,name,created_ms,time_ms,seq,scene FROM runs WHERE project_id=?
                          ORDER BY created_ms DESC,rowid DESC" project)))]))

  (define (save-run dir index project obj)
    (let* ([m (require-family project (project-model (field obj 'source)))] [scenario (field obj 'scenario)]
           [id (fresh-id)]
           [scene (field (scenario-by-id (field project 'cases) (json:ref obj 'selected (field project 'selected))) 'title)]
           [path (path-combine dir (string-append id ".db"))])
      (when (or (file-exists? path) (file-symbolic-link? path))
        (error 'studio "simulation id collision"))
      (guard (e [else (when (file-exists? path) (delete-file path)) (raise e)])
        (let* ([reply (project-preview id path m scenario #f)]
               [status (field reply 'status)])
          (transaction index
            (execute "INSERT INTO runs (id,name,created_ms,time_ms,seq,source,scenario,project_id,scene)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
                     id (cadr (project-datum m)) (erlang:now) (field status 'time_ms) (field status 'seq)
                     (field reply 'source) scenario (field project 'id) scene))
          (json:extend-object reply [scene scene])))))

  (define (load-run dir index project id)
    ;; Require a known local ID before constructing a filesystem path.
    (unless (and (= (string-length id) 36)
                 (for-all (lambda (c) (or (char<=? #\0 c #\9) (char<=? #\a c #\f) (char=? c #\-)))
                          (string->list id)))
      (error 'studio "invalid simulation id"))
    (match (transaction index (execute "SELECT source,scenario,scene FROM runs WHERE id=? AND project_id=?" id project))
      [(#(,source ,scenario ,scene))
       (let ([path (path-combine dir (string-append id ".db"))])
         (when (file-symbolic-link? path) (error 'studio "unexpected simulation link"))
         (json:extend-object (project-preview id path (project-model source) scenario #t) [scene scene]))]
      [,_ (error 'studio "simulation not found" id)]))

  (define (failure e)
    (json-error
      (if (and (condition? e) (message-condition? e))
          (parameterize ([print-length 4] [print-level 3])
            (call-with-string-output-port (lambda (p) (display-condition e p))))
          "无法完成请求，请检查模型与仿真数据")))

  (define (make-studio-handler m scenario data-dir writer)
    (define index (open-index data-dir))
    (define (handle method path body)
      (guard (e [else (failure e)])
        (cond
          ;; Local lab sessions have no project ID. Never expose them on the production gateway.
          [(and (not production?) (eq? method 'GET) (equal? path "/api/shadow"))
           (shadow-catalog (or (getenv "O2MES_SHADOW_DIR") ".runtime/shadow"))]
          [(equal? path "/api/projects")
           (case method
             [(GET) (list-projects index)]
             [(POST) (let ([obj (parse-json body)])
                       (when (and production? (json:ref obj 'drill #f))
                         (error 'studio "请在独立开发环境创建演练项目"))
                       (create-project! index obj))]
             [else (json-error "unsupported method")])]
          [(and (> (string-length path) 14) (equal? (substring path 0 14) "/api/projects/"))
           (let loop ([i 14])
             (cond
               [(= i (string-length path)) (json-error "missing project operation")]
               [(char=? (string-ref path i) #\/)
                (dispatch method (string-append "/api" (substring path i (string-length path)))
                          body (find-project index (substring path 14 i)))]
               [else (loop (+ i 1))]))]
          [else (json-error "unknown API")])))
    (define (dispatch method path body project)
      (define id (field project 'id))
      (define family (field project 'family))
      (define factory-editor? (and (not production?) (equal? family "factory")))
      (define planning? factory-editor?)
      (define (read-input obj key) (require-family project (project-model (field obj key))))
      (define (control msg)
        (writer
          (if (equal? id "default") msg
              (list 'project id (field project 'initial) (field project 'script) msg))))
      (define (deployment obj command model)
        (define pin?
          (case (string->symbol (json:ref obj 'wip "block"))
            [(pin) #t] [(block) #f]
            [else (error 'studio "未知在制订单策略")]))
        (define (commit! journal activate!)
          (with-project-generation index project
            (lambda ()
              (when (factory? model) (enterprise-check! index model #t))
              ;; The independent index is also the recovery inventory. A
              ;; crash between commits is detected before admitting input.
              (when production?
                (execute "INSERT INTO commissions(project,revision,journal,gate) VALUES(?,?,?,?)"
                         id (+ 1 (field obj 'expected)) journal (field obj 'gate)))
              (activate!))))
        (let ([result (control (append command (list pin? commit!)))])
          (when (field result 'ok) (sync-enterprise! index project control))
          result))
      (define (release-input obj)
        (if (hashtable-contains? obj 'target)
            (let ([run (control (list 'archive (field obj 'target)))])
              (unless (field run 'ok) (error 'studio "回滚版本不可用"))
              (json:set! obj 'scenario (field run 'scenario))
              (project-model (field run 'source)))
            (read-input obj 'source)))
      (define (workspace)
        (let* ([script (field (scenario-by-id (field project 'cases) (field project 'selected)) 'scenario)]
               [draft (project-model (field project 'source))]
               [run (project-preview "" ":memory:" draft script #f)])
          (json:extend-object run [project project] [production production?] [selected (field project 'selected)])))
        (case method
          [(GET)
           (cond
             [(equal? path "/api/workspace") (workspace)]
             [(and planning? (equal? path "/api/plans")) (plan-list index project)]
             [(and (not production?) (equal? family "factory") (equal? path "/api/space-templates"))
              (space-catalog index project)]
             [(and (not production?) (equal? family "factory") (equal? path "/api/unit-assets"))
              (unit-catalog index project)]
             [(equal? path "/api/releases") (control '(releases))]
             [(equal? path "/api/active") (control '(active))]
             [(and (> (string-length path) 14) (equal? (substring path 0 14) "/api/releases/"))
              (control (list 'archive (string->number (substring path 14 (string-length path)))))]
             [(equal? path "/api/routes") (route-options project)]
             [(equal? path "/api/standards") (standard-index project)]
             [(equal? path "/api/engineering-changes") (engineering-index index project control)]
             [(equal? path "/api/enterprise-standards") (enterprise-index index project)]
             [(equal? path "/api/standards/active")
              (unless (equal? family "factory") (error 'studio "工序标准只适用于工厂项目"))
              (let ([active (control '(active))])
                (if (field active 'ok) (standard-index project active) active))]
             [(equal? path "/api/metamodel")
              (schema-info (if (equal? family "factory") factory-schema manufacturing))]
             [(equal? path "/api/runs") (list-runs index id)]
             [(and (>= (string-length path) 10) (string=? "/api/runs/" (substring path 0 10)))
              (load-run data-dir index id (substring path 10 (string-length path)))]
             [else (json-error "unknown API")])]
          [(POST)
           (cond
             [(and factory-editor? (equal? path "/api/language"))
              (language-request index project (parse-json body) control)]
             [(and planning? (equal? path "/api/plans/read"))
              (plan-load index project (field (parse-json body) 'ticket))]
             [(and planning? (equal? path "/api/plans/review")) (plan-review project (parse-json body))]
             [(and planning? (equal? path "/api/plans/save")) (plan-save! index project (parse-json body))]
             [(and planning? (equal? path "/api/plans/trial")) (plan-trial project (parse-json body))]
             [(and planning? (equal? path "/api/plans/exercise")) (exercise-plan! index project (parse-json body))]
             [(and planning? (equal? path "/api/plans/exercises")) (plan-exercises index project (parse-json body))]
             [(and planning? (equal? path "/api/plans/evidence")) (exercise-evidence index project (parse-json body))]
             [(and (not production?) (equal? path "/api/shadow"))
              (shadow-evidence (or (getenv "O2MES_SHADOW_DIR") ".runtime/shadow") (parse-json body))]
             [(and (not production?) (equal? path "/api/validation"))
              (validate-variant project (control '(active)) (parse-json body))]
             [(and (not production?) (equal? family "factory") (equal? path "/api/space-templates"))
              (capture-space! index project (parse-json body))]
             [(and (not production?) (equal? family "factory") (equal? path "/api/unit-assets"))
              (capture-unit! index project (parse-json body))]
             [(and (not production?) (equal? family "factory") (equal? path "/api/unit-assets/prepare"))
              (prepare-unit index project (parse-json body))]
             [(equal? path "/api/derive")
              (let ([obj (parse-json body)])
                (let-values ([(m cases trace) (derive-factory project (field obj 'name) (field obj 'derive))])
                  (json:extend-object (project-preview "" ":memory:" m (field (car cases) 'scenario) #f)
                    [derivation trace] [cases cases])))]
             [(equal? path "/api/rename") (rename-project! index project (parse-json body))]
             [(equal? path "/api/draft/prepare") (prepare-draft! index project (parse-json body))]
             [(equal? path "/api/draft/status") (draft-status index project (parse-json body))]
             [(equal? path "/api/draft") (save-draft! index project (parse-json body))]
             [(equal? path "/api/factory-study")
              (unless (equal? family "factory") (error 'studio "资源对比只适用于工厂项目"))
              (let ([obj (parse-json body)])
                (factory-study (read-input obj 'source)
                  (read-scenario-port (open-input-string (field obj 'scenario)) "scenario") (field obj 'asset)))]
             [(equal? path "/api/compile")
              (let ([input (parse-json body)])
                (if (and factory-editor? (json:object? input) (equal? "editor-check" (json:ref input 'action #f)))
                    (language-request index project input control)
                    (compile-request project input)))]
             [(equal? path "/api/standards") (trial-standard project (parse-json body))]
             [(equal? path "/api/enterprise-standards") (enterprise-command index project (parse-json body))]
             [(equal? path "/api/standards/upgrade") (trial-upgrade project (parse-json body))]
             [(equal? path "/api/standards/application") (trial-application project (parse-json body))]
             [(equal? path "/api/standards/review") (trial-review project (parse-json body))]
             [(equal? path "/api/standards/protocol") (trial-protocol project (parse-json body))]
             [(equal? path "/api/standards/compose") (trial-action project (parse-json body))]
             [(equal? path "/api/preview")
              (let ([obj (parse-json body)])
                (if (hashtable-contains? obj 'through_ms)
                    (project-preview-through (read-input obj 'source) (field obj 'scenario) (field obj 'through_ms))
                    (project-preview "" ":memory:" (read-input obj 'source) (preview-script obj) #f)))]
             [(equal? path "/api/validate")
              (let ([obj (parse-json body)])
                (project-check (read-input obj 'source) (field obj 'scenario)
                            (and (hashtable-contains? obj 'baseline)
                                 (read-input obj 'baseline))))]
             [(equal? path "/api/simulate") (save-run data-dir index project (parse-json body))]
             [(equal? path "/api/qualify")
              (let* ([obj (parse-json body)] [m (release-input obj)])
                (qualify! index project obj m control))]
             [(equal? path "/api/publish")
              (let* ([obj (parse-json body)] [model (read-input obj 'source)]
                     [script (field obj 'scenario)] [check (project-check model script #f)]
                     [report (field check 'candidate)])
                (when (hashtable-contains? obj 'target) (error 'studio "发布不接受回滚目标"))
                (when (field report 'publishable)
                  (release-evidence! index project obj model control report)
                  (when (and factory-editor? (hashtable-contains? obj 'draftGeneration))
                    (bind-engineering! index project obj model report)))
                (deployment obj (list 'publish (field obj 'expected) model script (field obj 'note) report) model))]
             [(equal? path "/api/rollback")
              (let* ([obj (parse-json body)] [m (release-input obj)]
                     [report (release-evidence! index project obj m control (json:make-object))])
                (deployment obj (list 'rollback (field obj 'expected) (field obj 'target) (field obj 'note) report) m))]
             [(equal? path "/api/forecast")
              (let ([reply (control (list 'forecast (parse-json body)))])
                (if (procedure? reply) (reply) reply))]
             [(equal? path "/api/live")
              (if (> (bytevector-length (string->utf8 body)) 65536)
                  (json-error "live request exceeds 64 KiB") (control body))]
             [else (json-error "unknown API")])]
          [else (json-error "unsupported method")]))
    (init-projects! index m scenario)
    (init-gates! index)
    (unless production?
      (init-space-library! index) (init-unit-library! index) (init-planning! index) (init-plan-flow! index)
      (init-engineering-repository! index))
    (when production?
      (let ([rows (transaction index
                    (execute "CREATE TABLE IF NOT EXISTS commissions(
                                project TEXT NOT NULL, revision INTEGER NOT NULL,
                                journal TEXT UNIQUE NOT NULL, gate TEXT UNIQUE NOT NULL,
                                PRIMARY KEY(project,revision))")
                    (execute "SELECT c.project,p.initial,p.script,c.revision,c.journal
                              FROM commissions c LEFT JOIN projects p ON c.project=p.id
                              WHERE c.revision=(SELECT MAX(revision) FROM commissions WHERE project=c.project)"))])
        (unless (eq? 'ready (writer (list 'bootstrap rows)))
          (error 'studio "生产项目核对失败，请恢复完整备份"))))
    (case-lambda
      [() (db:stop index)]
      [(method path body) (handle method path body)]))
)
