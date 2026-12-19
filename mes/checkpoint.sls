#!chezscheme
(library (mes checkpoint)
  (export read-checkpoint write-checkpoint!)
  (import (chezscheme) (only (swish db) execute)
          (only (swish digest) bytevector->hex-string))

  ;; Called inside the journal actor's transaction. Keep the event log
  ;; authoritative. Only a live factory writer installs these optional tables.
  ;; The random origin separates two journals with identical models.
  (define (install!)
    (execute "CREATE TABLE IF NOT EXISTS checkpoint_origin(
              id INTEGER PRIMARY KEY CHECK(id=1), nonce TEXT NOT NULL)")
    (execute "INSERT OR IGNORE INTO checkpoint_origin VALUES(1,hex(randomblob(16)))")
    (execute "CREATE TABLE IF NOT EXISTS checkpoint(
              id INTEGER PRIMARY KEY CHECK(id=1), seq INTEGER NOT NULL,
              state TEXT NOT NULL, checksum TEXT NOT NULL)")
    ;; Protect the verified prefix without scanning it at each startup. A
    ;; REPLACE can delete an existing row without invoking DELETE triggers.
    (for-each
      (lambda (table key)
        (for-each
          (lambda (op)
            (let* ([name (format "guard_~a_~a" table op)]
                   [when-clause
                     (if (eq? op 'insert)
                         (string-append
                           (format "NEW.~a <= (SELECT last_seq FROM stream WHERE id=1)" key)
                           (if (eq? table 'requests)
                               " OR EXISTS(SELECT 1 FROM requests WHERE request_id=NEW.request_id)" ""))
                         "1")]
                   [sql (format "CREATE TRIGGER ~a BEFORE ~a ON ~a WHEN ~a BEGIN SELECT RAISE(ABORT,'immutable factory history'); END"
                                name op table when-clause)])
              (unless (equal? (execute "SELECT sql FROM sqlite_master WHERE type='trigger' AND name=?" name)
                              (list (vector sql)))
                ;; First use or a missing/changed guard requires a full audit.
                (execute "DELETE FROM checkpoint")
                (execute (format "DROP TRIGGER IF EXISTS ~a" name))
                (execute sql))))
          '(insert update delete)))
      '(requests events) '(first_seq seq)))

  ;; Corruption detection only, not authentication of untrusted SQL files.
  ;; Include the exact bound interpreter package and projection format.
  (define (checksum seq text context)
    (let ([identity (car (execute "SELECT nonce,model,manifest FROM checkpoint_origin,stream"))])
      (parameterize ([print-level #f] [print-length #f] [print-graph #f] [print-unicode #t])
        (bytevector->hex-string
          (string->utf8 (format "~s" (list 'factory-state-v1 identity context seq text))) 'sha1))))

  (define (write-checkpoint! seq state context)
    (let ([text (parameterize ([print-level #f] [print-length #f] [print-graph #t] [print-unicode #t])
                  (format "~s" state))])
      (unless (equal? (execute "INSERT OR REPLACE INTO checkpoint VALUES(1,?,?,?) RETURNING seq"
                               seq text (checksum seq text context))
                      (list (vector seq)))
        (error 'write-checkpoint! "checkpoint was not written" seq))))

  (define (read-checkpoint head context)
    (install!)
    (let ([rows (execute "SELECT seq,state,checksum FROM checkpoint WHERE id=1")])
      (and (pair? rows)
           (let* ([r (car rows)] [seq (vector-ref r 0)] [text (vector-ref r 1)])
             (and (fixnum? seq) (<= 1 seq head) (string? text)
                  (equal? (vector-ref r 2) (checksum seq text context))
                  (guard (e [else #f])
                    (let* ([port (open-input-string text)] [s (read port)])
                      (and (list? s) (= seq (cdr (assq 'seq s)))
                           (null? (cdr (assq 'out s))) (eof-object? (read port)) s))))))))
)
