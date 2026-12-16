#!chezscheme
(import (swish imports) (mes journal))

(define path
  (path-combine (osi_get_temp_directory)
    (format "mes-~a.db" (uuid->string (osi_make_uuid)))))
(define plant '(plant "工厂" 1 (resource "M" 1) (route "R" (step "S" "M" 5))))
(define cmd '(release "O'1" "R"))
(define events '((released "O'1" "R") (dispatched "O'1" 2 "S" "M" 5)))
(define (open-live) (open-journal path plant 'live))
(define-syntax must-fail
  (syntax-rules ()
    [(_ expr) (unless (guard (e [else #t]) expr #f)
                (error 'journal-test "expected failure" 'expr))]))

(for-each
  (lambda (name)
    (let ([temp (open-journal name plant 'live)])
      (must-fail (require-file-journal! temp))
      (close-journal! temp)))
  '("" ":memory:"))

(let ([writer (open-live)] [other (open-live)])
  (require-file-journal! writer)
  (assert (null? (journal-history writer)))
  (assert (equal? (transaction writer (execute "PRAGMA journal_mode")) '(#("wal"))))
  ;; Fail the second insert in SQLite. Neither the first row nor the
  ;; request ID or sequence number should survive the failed transaction.
  (transaction writer
    (execute "CREATE TEMP TRIGGER fail_insert BEFORE INSERT ON events
              WHEN NEW.seq=2 BEGIN SELECT RAISE(ABORT, 'test failure'); END"))
  (must-fail (journal-append! writer 0 0 "req-1" cmd events))
  (assert (null? (journal-history other)))
  (transaction writer (execute "DROP TRIGGER fail_insert"))
  (assert (eq? 'ok (journal-append! writer 0 0 "req-1" cmd events)))
  (must-fail (journal-append! other 0 1 "req-2" cmd events))
  (must-fail (journal-append! other 2 1 "req-1" cmd events))
  (must-fail (journal-append! other 2 1 "req-2" cmd '()))
  (journal-append! other 2 9223372036854775807 "请求2"
    '(complete "O'1" 2) '((completed "O'1" 2 "S")))
  (assert (equal? (journal-history other) (journal-history writer)))
  (close-journal! writer)
  (close-journal! other))

(must-fail (open-journal path plant 'simulation))
(must-fail (open-journal path '(plant "工厂" 1 (resource "M" 2)) 'live))
(let ([db (open-live)])
  (assert (equal? (journal-history db)
            (list (list 1 0 "req-1" cmd events)
                  '(3 9223372036854775807 "请求2"
                    (complete "O'1" 2) ((completed "O'1" 2 "S"))))))
  (transaction db (execute "DELETE FROM events WHERE seq=3"))
  (close-journal! db))

(let ([db (open-live)])
  (must-fail (journal-history db))
  ;; Even removing the whole trailing batch cannot hide the missing row.
  (transaction db (execute "DELETE FROM requests WHERE first_seq=3"))
  (must-fail (journal-history db))
  (close-journal! db))
(delete-file path)
(display "journal: ok\n")
