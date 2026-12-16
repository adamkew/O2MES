(library (mes studio)
  (export make-studio-handler)
  (import (chezscheme) (swish db) (swish json)
          (only (swish erlang) erlang:now match)
          (only (swish osi) uuid->string osi_make_uuid)
          (only (swish io) path-combine)
          (mes metamodel) (mes representation) (mes model) (mes protocol)
          (mes journal) (mes analysis) (mes live))

  ;; The canvas and text editor go through the same compiler. JSON is only
  ;; a representation of the model, never an alternate process definition.
  (define (field obj key)
    (unless (and (json:object? obj) (hashtable-contains? obj key))
      (error 'studio "missing field" key))
    (json:ref obj key #f))
  (define (compile-request obj)
    (unless (and (json:object? obj) (= (json:size obj) 1))
      (error 'studio "provide exactly one of source or model"))
    (compiled (if (hashtable-contains? obj 'model)
                  (compile-model (json->instance manufacturing (field obj 'model)))
                  (read-source (field obj 'source)))))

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

  (define (list-runs index)
    (define (info row)
      (match row
        [#(,id ,name ,created ,time ,seq)
         (json:make-object [id id] [name name] [created_ms created] [time_ms time] [seq seq])]))
    (json:make-object [ok #t]
      [runs (map info
              (transaction index
                (execute "SELECT id,name,created_ms,time_ms,seq FROM runs
                          ORDER BY created_ms DESC,rowid DESC")))]))

  (define (save-run dir index obj)
    (let* ([m (read-source (field obj 'source))] [scenario (field obj 'scenario)]
           [id (string-downcase (uuid->string (osi_make_uuid)))]
           [path (path-combine dir (string-append id ".db"))])
      (when (or (file-exists? path) (file-symbolic-link? path))
        (error 'studio "simulation id collision"))
      (guard (e [else (when (file-exists? path) (delete-file path)) (raise e)])
        (let* ([reply (run-scenario id path m scenario #f)]
               [status (field reply 'status)])
          (transaction index
            (execute "INSERT INTO runs (id,name,created_ms,time_ms,seq,source,scenario)
                      VALUES (?, ?, ?, ?, ?, ?, ?)"
                     id (model-name m) (erlang:now) (field status 'time_ms) (field status 'seq)
                     (field reply 'source) scenario))
          reply))))

  (define (load-run dir index id)
    ;; Require a known local ID before constructing a filesystem path.
    (unless (and (= (string-length id) 36)
                 (for-all (lambda (c) (or (char<=? #\0 c #\9) (char<=? #\a c #\f) (char=? c #\-)))
                          (string->list id)))
      (error 'studio "invalid simulation id"))
    (match (transaction index (execute "SELECT source,scenario FROM runs WHERE id=?" id))
      [(#(,source ,scenario))
       (let ([path (path-combine dir (string-append id ".db"))])
         (when (file-symbolic-link? path) (error 'studio "unexpected simulation link"))
         (run-scenario id path (read-source source) scenario #t))]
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

  (define (make-studio-handler model-path scenario-path data-dir live-port . controls)
    (define (control msg) ((car controls) msg))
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
        (case method
          [(GET)
           (cond
             [(equal? path "/api/releases") (control '(releases))]
             [(equal? path "/api/active") (control '(active))]
             [(and (> (string-length path) 14) (equal? (substring path 0 14) "/api/releases/"))
              (control (list 'archive (string->number (substring path 14 (string-length path)))))]
             [(equal? path "/api/metamodel") (schema-info manufacturing)]
             [(equal? path "/api/project") (json:extend-object (compiled m) [scenario scenario])]
             [(member path '("/api/example/review" "/api/example/retest"))
              (json:extend-object
                (compiled (read-model (if (equal? path "/api/example/review")
                                          "examples/review.scm" "examples/retest.scm")))
                [scenario (call-with-input-file "examples/review-shift.scm" get-string-all)])]
             [(equal? path "/api/preview") (force preview)]
             [(equal? path "/api/runs") (list-runs index)]
             [(and (>= (string-length path) 10) (string=? "/api/runs/" (substring path 0 10)))
              (load-run data-dir index (substring path 10 (string-length path)))]
             [else (json-error "unknown API")])]
          [(POST)
           (cond
             [(equal? path "/api/compile") (compile-request (parse-json body))]
             [(equal? path "/api/preview")
              (let ([obj (parse-json body)])
                (run-scenario "" ":memory:" (read-source (field obj 'source)) (field obj 'scenario) #f))]
             [(equal? path "/api/validate")
              (let ([obj (parse-json body)])
                (experiment (read-source (field obj 'source)) (field obj 'scenario)
                            (and (hashtable-contains? obj 'baseline)
                                 (read-source (field obj 'baseline)))))]
             [(equal? path "/api/simulate") (save-run data-dir index (parse-json body))]
             [(equal? path "/api/publish")
              (let* ([obj (parse-json body)] [model (read-source (field obj 'source))]
                     [script (field obj 'scenario)] [check (experiment model script #f)])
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
          [else (json-error "unsupported method")])))
    (case-lambda
      [() (db:stop index)]
      [(method path body) (handle method path body)]))
)
