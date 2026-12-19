#!chezscheme
(library (mes journal)
  (export open-journal open-existing-journal close-journal! journal-history journal-prefix journal-append! journal-page
          checked-batches
          journal-recovery journal-request journal-checkpoint! journal-append/checkpoint!
          check-journal! journal-manifest require-file-journal! with-simulation-transaction with-shadow-transaction)
  (import (chezscheme) (swish db) (swish json)
          (only (swish erlang) match catch make-process-parameter)
          (only (mes metamodel) valid-id?)
          (only (mes factory model) compile-factory)
          (mes checkpoint) (mes factory manifest))

  ;; Swish serializes transactions on the DB actor and uses BEGIN IMMEDIATE.
  ;; A transaction failure crosses the actor boundary as a Swish fault.
  (define batch-db (make-process-parameter #f))

  (define (transact db thunk)
    (if (eq? (batch-db) db) (thunk) (run-transaction db thunk)))

  ;; A simulation has no external effects. Its entire run can be rolled back.
  ;; This parameter belongs only to the Swish transaction worker.
  (define (with-simulation-transaction db thunk)
    (with-batch db "simulation" thunk))
  ;; Only the owner of a disposable replay engine can batch. A failed
  ;; transaction invalidates that engine and the caller must re-open it.
  (define (with-shadow-transaction db thunk)
    (with-batch db "shadow" thunk))
  (define (with-batch db mode thunk)
    (run-transaction db
      (lambda ()
        (unless (equal? (execute "SELECT mode FROM stream WHERE id=1") (list (vector mode)))
          (error 'journal "batch mode mismatch" mode))
        (parameterize ([batch-db db]) (thunk)))))

  (define (run-transaction db thunk)
    (match (catch (transaction db (thunk)))
      [#(EXIT ,reason)
       (if (condition? reason) (raise reason)
           (error 'journal "SQLite transaction failed" reason))]
      [,value value]))

  (define (encode datum)
    (parameterize ([print-level #f] [print-length #f] [print-unicode #t] [print-graph #f])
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

  ;; One stream schema for every domain. Only factories have a compiled
  ;; package; route and shadow models are bound by their full source datum.
  (define schema-version 3)
  (define (binding model)
    (if (and (pair? model) (eq? 'factory (car model)))
        (factory-package-text (compile-factory model))
        ""))

  (define (initialize! model mode)
    ;; Don't re-bind an existing stream if its metadata was lost.
    (when (null? (execute "SELECT 1 FROM sqlite_master WHERE type='table' LIMIT 1"))
      (execute "CREATE TABLE stream (
                  id INTEGER PRIMARY KEY CHECK(id=1),
                  schema_version INTEGER NOT NULL, model TEXT NOT NULL,
                  mode TEXT NOT NULL, last_seq INTEGER NOT NULL, manifest TEXT NOT NULL)")
      (execute "CREATE TABLE requests (
                  first_seq INTEGER PRIMARY KEY, request_id TEXT NOT NULL UNIQUE,
                  time_ms INTEGER NOT NULL, command TEXT NOT NULL,
                  event_count INTEGER NOT NULL CHECK(event_count > 0))")
      ;; Comparable with the gateway inbox without a second Scheme reader.
      ;; Only gateway commands have this projection. It commits atomically
      ;; with the authoritative request, including when copying a release.
      (when (equal? mode "live")
        (execute "CREATE TABLE gateway_payloads(
                    first_seq INTEGER PRIMARY KEY REFERENCES requests(first_seq),
                    payload TEXT NOT NULL)"))
      (execute "CREATE TABLE events (
                  seq INTEGER PRIMARY KEY, time_ms INTEGER NOT NULL,
                  request_id TEXT NOT NULL REFERENCES requests(request_id),
                  kind TEXT NOT NULL, payload TEXT NOT NULL)")
      (execute "INSERT INTO stream VALUES (1, ?, ?, ?, 0, ?)" schema-version (encode model) mode (binding model))
      (execute "CREATE TRIGGER immutable_stream BEFORE UPDATE OF id,schema_version,model,mode,manifest
                ON stream BEGIN SELECT RAISE(ABORT,'immutable stream identity'); END")
      (execute "CREATE TRIGGER immutable_stream_delete BEFORE DELETE ON stream
                BEGIN SELECT RAISE(ABORT,'immutable stream identity'); END")
      (execute "CREATE TRIGGER immutable_stream_replace BEFORE INSERT ON stream
                BEGIN SELECT RAISE(ABORT,'immutable stream identity'); END"))
    (check-binding model mode))

  (define (check-journal! db model-datum mode)
    (transact db (lambda () (check-binding model-datum (symbol->string mode)))))

  (define (check-binding model mode)
    (unless (equal? (execute "SELECT schema_version,model,mode,manifest FROM stream WHERE id=1")
                    (list (vector schema-version (encode model) mode (binding model))))
      (error 'open-journal "journal schema, model, manifest or run mode mismatch")))

  ;; The stream was verified on open and again by replay-kernel. Return its
  ;; actual recorded identity rather than inventing a new one on playback.
  (define (journal-manifest db)
    (transact db
      (lambda ()
        (match (execute "SELECT manifest FROM stream WHERE id=1")
          [(#("")) #f]
          [(#(,text)) (json:ref (json:string->object text) 'manifest #f)]))))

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
    (unless (and (memq mode '(live simulation shadow))
                 (eq? (eq? mode 'shadow) (and (pair? model-datum) (eq? (car model-datum) 'shadow))))
      (error 'open-journal "invalid model for run mode" mode))
    (match (db:start #f path access configure)
      [#(ok ,db)
       (guard (e [else (db:stop db) (raise e)])
         (if (eq? access 'open)
             (check-journal! db model-datum mode)
             (transact db (lambda () (initialize! model-datum (symbol->string mode)))))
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
    (journal-append/checkpoint! db expected time-ms request-id command events #f #f))

  (define (journal-append/checkpoint! db expected time-ms request-id command events snapshot context)
    ;; SQLite triggers can skip a row without raising an error. A missing
    ;; RETURNING row must abort the batch before a dispatch reaches a device.
    (define (written! seq result)
      (unless (equal? result (list (vector seq)))
        (error 'journal-append! "incomplete journal write at sequence" seq)))
    (unless (and (sql-natural? expected) (sql-natural? time-ms)
                 (valid-id? request-id)
                 (payload? command) (pair? events) (list? events)
                 (for-all payload? events) (sql-natural? (+ expected (length events))))
      (error 'journal-append! "invalid batch"))
    (transact db
      (lambda ()
        (unless (= expected (last-seq))
          (error 'journal-append! "stale journal revision" expected))
        (written! (+ expected 1)
          (execute "INSERT INTO requests VALUES (?, ?, ?, ?, ?) RETURNING first_seq"
                   (+ expected 1) request-id time-ms (encode command) (length events)))
        (when (and (>= (string-length request-id) 3) (equal? (substring request-id 0 3) "gw/")
                   (equal? (execute "SELECT mode FROM stream WHERE id=1") '(#("live"))))
          (written! (+ expected 1)
            (execute "INSERT INTO gateway_payloads VALUES (?,?) RETURNING first_seq"
                     (+ expected 1)
                     (json:object->string
                       (json:make-object [command (cons (symbol->string (car command)) (cdr command))])
                       #f (json:write-options [json5? #f])))))
        (do ([rest events (cdr rest)] [seq (+ expected 1) (+ seq 1)])
            ((null? rest))
          (let ([event (car rest)])
            (written! seq
              (execute "INSERT INTO events VALUES (?, ?, ?, ?, ?) RETURNING seq"
                       seq time-ms request-id (symbol->string (car event)) (encode event)))))
        (written! (+ expected (length events))
          (execute "UPDATE stream SET last_seq=? WHERE id=1 RETURNING last_seq" (+ expected (length events))))
        (when snapshot (write-checkpoint! (+ expected (length events)) snapshot context))
        'ok)))

  (define (journal-checkpoint! db seq state context)
    (transact db
      (lambda ()
        (unless (= seq (last-seq))
          (error 'journal-checkpoint! "stale journal revision" seq))
        (write-checkpoint! seq state context)
        seq)))

  ;; A resumed engine can look up old IDs through the unique SQLite index.
  ;; A stale writer must not acknowledge requests newer than its projection.
  (define (journal-request db id head)
    (transact db
      (lambda ()
        (match (execute "SELECT command,first_seq,event_count,time_ms FROM requests
                         WHERE request_id=? AND first_seq<=?" id head)
          [() #f]
          [(#(,command ,first ,count ,time))
           (list (decode command) first (+ first count -1) time)]))))

  ;; The edge adapter follows a durable cursor, including after a disconnect.
  (define (journal-page db after)
    (define (check ok seq)
      (unless ok (error 'journal-page "inconsistent journal at sequence" seq)))
    (unless (sql-natural? after) (error 'journal-page "invalid event cursor"))
    (transact db
      (lambda ()
        ;; Never let a client advance its cursor across a gap. The stream
        ;; head and the page are read on one SQLite snapshot, including when
        ;; the missing event is the very last one.
        (let* ([head (last-seq)]
               [rows (execute "SELECT e.seq,e.time_ms,e.request_id,e.kind,e.payload
                                FROM events e JOIN requests r ON r.request_id=e.request_id
                                WHERE e.seq>? AND e.time_ms=r.time_ms
                                  AND e.seq-r.first_seq BETWEEN 0 AND r.event_count-1
                                ORDER BY e.seq LIMIT 256" after)])
          (check (= (length rows) (max 0 (min 256 (- head after)))) (+ after 1))
          (map (lambda (row index)
                 (match row
                   [#(,n ,time ,id ,kind ,payload)
                    (let ([event (decode payload)] [expected (+ after 1 index)])
                      (check (and (= n expected) (valid-id? id) (sql-natural? time)
                                  (equal? kind (symbol->string (car event)))) expected)
                      (list n time id event))]))
               rows (iota (length rows)))))))

  ;; Two ordered scans also detect orphan rows, gaps and a truncated final batch.
  (define (journal-history db)
    (transact db (lambda () (history-after 0))))

  ;; Never cut through a request or read a later request into an as-of view.
  (define (journal-prefix db through)
    (unless (and (sql-natural? through) (positive? through)) (error 'journal-prefix "无效的快照事务边界"))
    (or (transact db
          (lambda ()
            (and (<= through (last-seq))
                 (pair? (execute "SELECT 1 FROM requests WHERE first_seq<=? AND first_seq+event_count-1=?" through through))
                 (checked-batches 0 through
                   (execute "SELECT first_seq,time_ms,request_id,command,event_count
                               FROM requests WHERE first_seq<=? ORDER BY first_seq" through)
                   (execute "SELECT seq,time_ms,request_id,kind,payload FROM events WHERE seq<=? ORDER BY seq" through)))))
        (error 'journal-prefix "快照必须位于已提交的完整事务边界")))

  ;; Keep checkpoint selection, the tail and last_seq on one SQLite snapshot.
  (define (journal-recovery db context)
    (transact db
      (lambda ()
        (let ([s (read-checkpoint (last-seq) context)])
          (cons s (history-after (if s (cdr (assq 'seq s)) 0)))))))

  (define (history-after after)
    (when (and (zero? after)
               (or (pair? (execute "SELECT 1 FROM requests WHERE first_seq<=0 LIMIT 1"))
                   (pair? (execute "SELECT 1 FROM events WHERE seq<=0 LIMIT 1"))))
      (error 'journal-history "inconsistent journal at sequence" 0))
    (checked-batches after (last-seq)
      (execute "SELECT first_seq,time_ms,request_id,command,event_count
                  FROM requests WHERE first_seq>? ORDER BY first_seq" after)
      (execute "SELECT seq,time_ms,request_id,kind,payload FROM events WHERE seq>? ORDER BY seq" after)))

  ;; The read-only observer uses the same boundary and payload checks on
  ;; a range of whole commands from a single SQLite snapshot.
  (define (checked-batches after through requests rows)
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
    (let batches ([requests requests] [rows rows] [next (+ after 1)] [acc '()])
      (if (null? requests)
          (begin
            (check (and (null? rows) (= (- next 1) through)) next)
            (reverse acc))
          (match (car requests)
            [#(,first ,time ,id ,command ,count)
             (check (and (= first next) (valid-id? id) (sql-natural? time)
                         (sql-natural? count) (positive? count)) next)
             (let-values ([(batch rest) (read-batch rows first time id count)])
               (batches (cdr requests) rest (+ first count)
                 (cons (list first time id (decode command) batch) acc)))]))))
)
