#!chezscheme
(library (mes journal)
  (export open-journal open-existing-journal close-journal! journal-history journal-append! journal-page
          check-journal! require-file-journal! with-simulation-transaction)
  (import (chezscheme) (swish db) (only (swish erlang) match catch make-process-parameter))

  ;; Swish serializes transactions on the DB actor and uses BEGIN IMMEDIATE.
  ;; A transaction failure crosses the actor boundary as a Swish fault.
  (define simulation-db (make-process-parameter #f))

  (define (transact db thunk)
    (if (eq? (simulation-db) db) (thunk) (run-transaction db thunk)))

  ;; A simulation has no external effects. Its entire run can be rolled back.
  ;; This parameter belongs only to the Swish transaction worker.
  (define (with-simulation-transaction db thunk)
    (run-transaction db
      (lambda ()
        (unless (equal? (execute "SELECT mode FROM stream WHERE id=1") '(#("simulation")))
          (error 'simulate! "simulation requires a simulation journal"))
        (parameterize ([simulation-db db]) (thunk)))))

  (define (run-transaction db thunk)
    (match (catch (transaction db (thunk)))
      [#(EXIT ,reason)
       (if (condition? reason) (raise reason)
           (error 'journal "SQLite transaction failed" reason))]
      [,value value]))

  (define (encode datum)
    (parameterize ([print-level #f] [print-length #f] [print-unicode #t])
      (format "~s" datum)))

  (define (sql-natural? n)
    (and (integer? n) (exact? n) (<= 0 n 9223372036854775807)))

  (define (payload? x)
    (and (pair? x) (list? x) (symbol? (car x))
         (for-all (lambda (v) (or (string? v) (symbol? v) (boolean? v)
                                  (and (integer? v) (exact? v))))
                  (cdr x))))

  (define (decode text)
    (let* ([port (open-input-string text)] [datum (read port)])
      (unless (and (payload? datum) (eof-object? (read port)) (port-eof? port))
        (error 'journal-history "invalid journal payload"))
      datum))

  (define (initialize! model mode)
    ;; Don't re-bind an existing stream if its metadata was lost.
    (when (null? (execute "SELECT 1 FROM sqlite_master WHERE type='table' LIMIT 1"))
      (execute "CREATE TABLE stream (
                  id INTEGER PRIMARY KEY CHECK(id=1),
                  schema_version INTEGER NOT NULL, model TEXT NOT NULL,
                  mode TEXT NOT NULL, last_seq INTEGER NOT NULL)")
      (execute "CREATE TABLE requests (
                  first_seq INTEGER PRIMARY KEY, request_id TEXT NOT NULL UNIQUE,
                  time_ms INTEGER NOT NULL, command TEXT NOT NULL,
                  event_count INTEGER NOT NULL CHECK(event_count > 0))")
      (execute "CREATE TABLE events (
                  seq INTEGER PRIMARY KEY, time_ms INTEGER NOT NULL,
                  request_id TEXT NOT NULL REFERENCES requests(request_id),
                  kind TEXT NOT NULL, payload TEXT NOT NULL)")
      (execute "INSERT INTO stream VALUES (1, 1, ?, ?, 0)" model mode))
    (check-binding model mode))

  (define (check-journal! db model-datum mode)
    (transact db (lambda () (check-binding (encode model-datum) (symbol->string mode)))))

  (define (check-binding model mode)
    (unless (equal? (execute "SELECT schema_version,model,mode FROM stream WHERE id=1")
                    (list (vector 1 model mode)))
      (error 'open-journal "journal schema, model or run mode mismatch")))

  (define (open-journal path model-datum mode)
    (connect path model-datum mode 'create))

  (define (open-existing-journal path model-datum mode)
    (connect path model-datum mode 'open))

  (define (connect path model-datum mode access)
    (define (configure db)
      ;; Swish retries busy transactions itself. Only wait here when two
      ;; processes enable WAL on the same newly created database.
      (execute-sql db "PRAGMA foreign_keys=ON")
      (when (eq? access 'create)
        (execute-sql db "PRAGMA busy_timeout=1000")
        (execute-sql db "PRAGMA journal_mode=WAL")
        (execute-sql db "PRAGMA busy_timeout=0")))
    (unless (memq mode '(live simulation))
      (error 'open-journal "invalid run mode" mode))
    (match (db:start #f path access configure)
      [#(ok ,db)
       (guard (e [else (db:stop db) (raise e)])
         (if (eq? access 'open)
             (check-journal! db model-datum mode)
             (transact db (lambda () (initialize! (encode model-datum) (symbol->string mode)))))
         db)]
      [,reason (error 'open-journal "cannot open database" path reason)]))

  (define close-journal! db:stop)

  (define (require-file-journal! db)
    ;; Check what SQLite actually opened, including URI and temporary databases.
    (transact db
      (lambda ()
        (let ([main (car (execute "PRAGMA database_list"))])
          (unless (and (equal? (vector-ref main 1) "main")
                       (string? (vector-ref main 2))
                       (positive? (string-length (vector-ref main 2))))
            (error 'serve! "live execution requires a file-backed SQLite database"))))))

  (define (last-seq)
    (vector-ref (car (execute "SELECT last_seq FROM stream WHERE id=1")) 0))

  (define (journal-append! db expected time-ms request-id command events)
    (unless (and (sql-natural? expected) (sql-natural? time-ms)
                 (string? request-id) (positive? (string-length request-id))
                 (payload? command) (pair? events) (list? events)
                 (for-all payload? events) (sql-natural? (+ expected (length events))))
      (error 'journal-append! "invalid batch"))
    (transact db
      (lambda ()
        (unless (= expected (last-seq))
          (error 'journal-append! "stale journal revision" expected))
        (execute "INSERT INTO requests VALUES (?, ?, ?, ?, ?)"
          (+ expected 1) request-id time-ms (encode command) (length events))
        (do ([rest events (cdr rest)] [seq (+ expected 1) (+ seq 1)])
            ((null? rest))
          (let ([event (car rest)])
            (execute "INSERT INTO events VALUES (?, ?, ?, ?, ?)"
              seq time-ms request-id (symbol->string (car event)) (encode event))))
        (execute "UPDATE stream SET last_seq=? WHERE id=1" (+ expected (length events)))
        'ok)))

  ;; The edge adapter follows a durable cursor, including after a disconnect.
  (define (journal-page db after)
    (unless (sql-natural? after) (error 'journal-page "invalid event cursor"))
    (transact db
      (lambda ()
        (map (lambda (row)
               (match row [#(,n ,time ,id ,payload) (list n time id (decode payload))]))
             (execute "SELECT seq,time_ms,request_id,payload FROM events
                        WHERE seq>? ORDER BY seq LIMIT 256" after)))))

  ;; Two ordered scans also detect orphan rows, gaps and a truncated final batch.
  (define (journal-history db)
    (define (check ok seq)
      (unless ok (error 'journal-history "inconsistent journal at sequence" seq)))
    (define (read-batch rows first time id count)
      (let loop ([rows rows] [seq first] [acc '()])
        (cond
          [(= seq (+ first count)) (values (reverse acc) rows)]
          [else
           (check (pair? rows) seq)
           (match (car rows)
             [#(,n ,at ,key ,kind ,payload)
              (let ([event (decode payload)])
                (check (and (= n seq) (= at time) (equal? key id)
                            (equal? kind (symbol->string (car event)))) seq)
                (loop (cdr rows) (+ seq 1) (cons event acc)))])])))
    (transact db
      (lambda ()
        (let batches ([requests (execute "SELECT first_seq,time_ms,request_id,command,event_count
                                           FROM requests ORDER BY first_seq")]
                      [rows (execute "SELECT seq,time_ms,request_id,kind,payload FROM events ORDER BY seq")]
                      [next 1] [acc '()])
          (if (null? requests)
              (begin
                (check (and (null? rows) (= (- next 1) (last-seq))) next)
                (reverse acc))
              (match (car requests)
                [#(,first ,time ,id ,command ,count)
                 (check (and (= first next) (sql-natural? time)
                             (sql-natural? count) (positive? count)) next)
                 (let-values ([(batch rest) (read-batch rows first time id count)])
                   (batches (cdr requests) rest (+ first count)
                     (cons (list first time id (decode command) batch) acc)))]))))))
)
