(library (mes studio)
  (export make-studio-handler)
  (import (chezscheme) (swish db) (swish json)
          (only (swish erlang) erlang:now match)
          (only (swish osi) uuid->string osi_make_uuid)
          (only (swish io) path-combine)
          (mes model) (mes calendar) (mes protocol) (mes simulation)
          (mes journal) (mes engine) (mes live))

  ;; The canvas and text editor go through the same compiler. JSON is only
  ;; a representation of the model, never an alternate process definition.
  (define (field obj key)
    (unless (and (json:object? obj) (hashtable-contains? obj key))
      (error 'studio "missing field" key))
    (json:ref obj key #f))
  (define (array obj key)
    (let ([v (field obj key)])
      (unless (list? v) (error 'studio "expected an array" key))
      v))

  (define (compile-json obj)
    (define (resource r) (list 'resource (field r 'id) (field r 'capacity)))
    (define (step s)
      (list 'step (field s 'id) (field s 'resource) (field s 'duration)))
    (define (route r) (cons* 'route (field r 'id) (map step (array r 'steps))))
    (compile-model
      (cons* 'plant (field obj 'name) (field obj 'version)
             (append (map resource (array obj 'resources)) (map route (array obj 'routes))))))

  (define (model-json m)
    (define (resource r)
      (json:make-object [id (resource-id r)] [capacity (resource-capacity r)]))
    (define (step s)
      (json:make-object [id (step-id s)] [resource (step-resource s)] [duration (step-duration s)]))
    (define (route r) (json:make-object [id (route-id r)] [steps (map step (route-steps r))]))
    (json:make-object [name (model-name m)] [version (model-version m)]
      [resources (map resource (model-resources m))] [routes (map route (model-routes m))]))

  (define (model-source m)
    (parameterize ([print-unicode #t] [print-length #f] [print-level #f])
      (call-with-string-output-port
        (lambda (p)
          (fprintf p "(plant ~s ~s" (model-name m) (model-version m))
          (for-each
            (lambda (form)
              (if (eq? (car form) 'resource)
                  (fprintf p "\n  ~s" form)
                  (begin
                    (fprintf p "\n  (route ~s" (cadr form))
                    (for-each (lambda (step) (fprintf p "\n    ~s" step)) (cddr form))
                    (display ")" p))))
            (cdddr (model->datum m)))
          (display ")\n" p)))))

  (define (read-source text)
    (unless (string? text) (error 'studio "expected plant source text"))
    (read-model-port (open-input-string text) 'source))

  (define (compiled m)
    (json:make-object [ok #t] [model (model-json m)] [source (model-source m)]))

  (define (compile-request obj)
    (unless (and (json:object? obj) (= (json:size obj) 1))
      (error 'studio "provide exactly one of source or model"))
    (compiled (if (hashtable-contains? obj 'model)
                  (compile-json (field obj 'model))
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

  ;; Project the event log, timeline and final snapshot from one audited read.
  (define (playback id db m scenario)
    (define frames '())
    (define events '())
    (define (record state first time request command batch)
      (set! frames (cons (frame-info state batch) frames))
      (do ([seq first (+ seq 1)] [rows batch (cdr rows)]) [(null? rows)]
        (set! events (cons (event-info (list seq time request (car rows))) events))))
    (let ([state (replay-journal m db 'simulation record)])
      (json:extend-object (compiled m)
        [id id] [scenario scenario] [events (reverse events)] [frames (reverse frames)]
        [status (snapshot m state 'simulation)])))

  (define (run id path m scenario replay?)
    (unless (string? scenario) (error 'studio "expected scenario text"))
    (let* ([script (and (not replay?) (read-scenario-port (open-input-string scenario) 'scenario))]
           [open (if replay? open-existing-journal open-journal)]
           [db (open path (model->datum m) 'simulation)])
      (dynamic-wind void
        (lambda ()
          (unless replay? (simulate! m db script))
          (playback id db m scenario))
        (lambda () (close-journal! db)))))

  (define (save-run dir index obj)
    (let* ([m (read-source (field obj 'source))] [scenario (field obj 'scenario)]
           [id (string-downcase (uuid->string (osi_make_uuid)))]
           [path (path-combine dir (string-append id ".db"))])
      (when (or (file-exists? path) (file-symbolic-link? path))
        (error 'studio "simulation id collision"))
      (guard (e [else (when (file-exists? path) (delete-file path)) (raise e)])
        (let* ([reply (run id path m scenario #f)]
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
         (run id path (read-source source) scenario #t))]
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

  (define (make-studio-handler model-path scenario-path data-dir live-port)
    (define m (read-model model-path))
    (define scenario
      (call-with-port
        (open-file-input-port scenario-path (file-options) (buffer-mode block)
                              (make-transcoder (utf-8-codec) 'none 'raise))
        get-string-all))
    (define preview (delay (run "" ":memory:" m scenario #f)))
    (define index (open-index data-dir))
    (define (handle method path body)
      (guard (e [else (failure e)])
        (case method
          [(GET)
           (cond
             [(equal? path "/api/project") (json:extend-object (compiled m) [scenario scenario])]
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
                (run "" ":memory:" (read-source (field obj 'source)) (field obj 'scenario) #f))]
             [(equal? path "/api/simulate") (save-run data-dir index (parse-json body))]
             [(equal? path "/api/live") (live-request live-port body)]
             [else (json-error "unknown API")])]
          [else (json-error "unsupported method")])))
    (case-lambda
      [() (db:stop index)]
      [(method path body) (handle method path body)]))
)
