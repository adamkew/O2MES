(library (mes studio)
  (export make-studio-handler)
  (import (chezscheme) (swish db) (swish json)
          (only (swish erlang) erlang:now match)
          (only (swish io) path-combine)
          (mes metamodel) (mes representation) (mes model) (mes protocol)
          (mes journal) (mes analysis) (mes live) (mes calendar) (mes projects) (mes workbench)
          (only (mes factory model) factory-schema)
          (only (mes factory model) compile-factory) (only (mes factory service) factory-simulate factory-study))

  ;; The canvas and text editor go through the same compiler. JSON is only
  ;; a representation of the model, never an alternate process definition.
  (define (compile-request project obj)
    (unless (and (json:object? obj) (= (json:size obj) 1))
      (error 'studio "provide exactly one of source or model"))
    (project-compiled (require-family project
      (if (hashtable-contains? obj 'model)
          (project-compile-json (field project 'family) (field obj 'model))
          (project-model (field obj 'source))))))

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
                     source TEXT NOT NULL, scenario TEXT NOT NULL)"))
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

  (define (live-request port body)
    (when (> (bytevector-length (string->utf8 body)) 65536)
      (error 'studio "live request exceeds 64 KiB"))
    (parse-request body)
    (guard (e [else (json-error "生产服务连接失败，请先核对现场状态")])
      (send-request port body)))

  (define (failure e)
    (json-error
      (if (and (condition? e) (message-condition? e))
          (parameterize ([print-length 4] [print-level 3])
            (call-with-string-output-port (lambda (p) (display-condition e p))))
          "无法完成请求，请检查模型与仿真数据")))

  ;; Read only the fixed example paths when seeding the project catalog.
  (define (reference-inputs)
    (define (source name)
      (call-with-input-file (string-append "examples/factory/" name ".scm") get-string-all))
    (define (entry i)
      (let* ([id (format "S~2,'0d" (+ i 1))] [script (source id)]
             [line (get-line (open-input-string script))])
        (json:make-object [id id] [scenario script]
          [title (substring line 3 (string-length line))])))
    (json:make-object [ok #t] [source (source "precision")] [cases (map entry (iota 20))]))
  (define (factory-preview obj study?)
    (let* ([f (compile-factory (read-one (open-input-string (field obj 'source)) "factory"))]
           [scenario (read-scenario-port (open-input-string (field obj 'scenario)) "scenario")])
      (if study? (factory-study f scenario) (factory-simulate f scenario ":memory:"))))

  (define (make-studio-handler model-path scenario-path data-dir live-port . controls)
    (define m (read-model model-path))
    (define scenario
      (call-with-port
        (open-file-input-port scenario-path (file-options) (buffer-mode block)
                              (make-transcoder (utf-8-codec) 'none 'raise))
        get-string-all))
    (define preview (delay (run-scenario "" ":memory:" m scenario #f)))
    (define index (open-index data-dir))
    (define (handle method path body)
      (guard (e [else (failure e)])
        (cond
          [(equal? path "/api/projects")
           (case method
             [(GET) (list-projects index)]
             [(POST) (create-project! index (parse-json body))]
             [else (json-error "unsupported method")])]
          [(and (> (string-length path) 14) (equal? (substring path 0 14) "/api/projects/"))
           (let loop ([i 14])
             (cond
               [(= i (string-length path)) (json-error "missing project operation")]
               [(char=? (string-ref path i) #\/)
                (dispatch method (string-append "/api" (substring path i (string-length path)))
                          body (find-project index (substring path 14 i)))]
               [else (loop (+ i 1))]))]
          [else (dispatch method path body (find-project index "default"))])))
    (define (dispatch method path body project)
      (define id (field project 'id))
      (define family (field project 'family))
      (define (read-input obj key) (require-family project (project-model (field obj key))))
      (define (control msg)
        ((car controls)
          (if (equal? id "default") msg
              (list 'project id (field project 'initial) (field project 'script) msg))))
      (define (workspace)
        (let* ([script (field (scenario-by-id (field project 'cases) (field project 'selected)) 'scenario)]
               [draft (project-model (field project 'source))]
               [run (project-preview "" ":memory:" draft script #f)])
          (json:extend-object run [project project] [selected (field project 'selected)])))
        (case method
          [(GET)
           (cond
             [(equal? path "/api/workspace") (workspace)]
             [(equal? path "/api/releases") (control '(releases))]
             [(equal? path "/api/active") (control '(active))]
             [(and (> (string-length path) 14) (equal? (substring path 0 14) "/api/releases/"))
              (control (list 'archive (string->number (substring path 14 (string-length path)))))]
             [(equal? path "/api/factory") (reference-inputs)]
             [(equal? path "/api/metamodel")
              (schema-info (if (equal? family "factory") factory-schema manufacturing))]
             [(equal? path "/api/project")
              (json:extend-object (project-compiled (project-model (field project 'initial)))
                [scenario (field project 'script)])]
             [(member path '("/api/example/review" "/api/example/retest"))
              (json:extend-object
                (compiled (read-model (if (equal? path "/api/example/review")
                                          "examples/review.scm" "examples/retest.scm")))
                [scenario (call-with-input-file "examples/review-shift.scm" get-string-all)])]
             [(equal? path "/api/preview") (if (equal? id "default") (force preview) (workspace))]
             [(equal? path "/api/runs") (list-runs index id)]
             [(and (>= (string-length path) 10) (string=? "/api/runs/" (substring path 0 10)))
              (load-run data-dir index id (substring path 10 (string-length path)))]
             [else (json-error "unknown API")])]
          [(POST)
           (cond
             [(equal? path "/api/rename") (rename-project! index project (parse-json body))]
             [(equal? path "/api/draft") (save-draft! index project (parse-json body))]
             [(equal? path "/api/factory") (factory-preview (parse-json body) #f)]
             [(equal? path "/api/factory-study") (factory-preview (parse-json body) #t)]
             [(equal? path "/api/compile") (compile-request project (parse-json body))]
             [(equal? path "/api/preview")
              (let ([obj (parse-json body)])
                (project-preview "" ":memory:" (read-input obj 'source) (field obj 'scenario) #f))]
             [(equal? path "/api/validate")
              (let ([obj (parse-json body)])
                (project-check (read-input obj 'source) (field obj 'scenario)
                            (and (hashtable-contains? obj 'baseline)
                                 (read-input obj 'baseline))))]
             [(equal? path "/api/simulate") (save-run data-dir index project (parse-json body))]
             [(equal? path "/api/publish")
              (let* ([obj (parse-json body)] [model (read-input obj 'source)]
                     [script (field obj 'scenario)] [check (project-check model script #f)])
                (control (list 'publish (field obj 'expected) model script (field obj 'note)
                               (field check 'candidate))))]
             [(equal? path "/api/rollback")
              (let ([obj (parse-json body)])
                (control (list 'rollback (field obj 'expected) (field obj 'target) (field obj 'note))))]
             [(equal? path "/api/live")
              (cond [(null? controls) (live-request live-port body)]
                    [(> (bytevector-length (string->utf8 body)) 65536) (json-error "live request exceeds 64 KiB")]
                    [else (control body)])]
             [else (json-error "unknown API")])]
          [else (json-error "unsupported method")]))
    (init-projects! index m scenario (reference-inputs))
    (case-lambda
      [() (db:stop index)]
      [(method path body) (handle method path body)]))
)
