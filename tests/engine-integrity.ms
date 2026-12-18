(import (swish imports) (swish mat) (tests support)
        (mes metamodel) (mes model) (mes domain) (mes engine) (mes journal)
        (mes calendar) (only (mes factory model) read-factory factory-datum get)
        (only (mes factory runtime) restore-factory))

(define plant '(plant "车间" 1 (resource "M" 1) (route "R" (step "S" "M" 5))))
(define m (compile-model plant))
(define release '(release "A" "R"))
(define (clock) 0)
(define (port at actions) actions)
(define-syntax rejected
  (syntax-rules ()
    [(_ expr)
     (assert (guard (e [else #t]) expr #f))]))

(mat schema-isolated-from-editor (metamodel)
  ;; Editing an input form or an exported view must not change the compiler.
  (define bounds (list 'integer 1 4))
  (define schema
    (compile-schema
      `(metamodel cell 1
         (entity cell "单元" (contains assets asset 1 *))
         (entity asset "设备" (field id "编码" id) (field slots "容量" ,bounds)))))
  (define example '(cell (asset "M" 4)))
  (define (verify)
    (assert (equal? example (validate-instance schema example)))
    (rejected (validate-instance schema '(cell (asset "M" 5))))
    (rejected (validate-instance schema '(cell))))
  (verify)
  (set-car! (cddr bounds) 5)
  (verify)
  (set-car! (cddr (cadddr (cadr (entity-fields (schema-entity schema 'asset))))) 8)
  (set-car! (cdddr (car (entity-children (schema-entity schema 'cell)))) 0)
  (set-car! (schema-entities schema) #f)
  (verify))

(mat shared-request-id-contract (journal calendar)
  ;; A scenario-only directive may never reach submit!, so validate at read.
  (for-each
    (lambda (id)
      (let ([p (open-input-string (format "(scenario (at 0 ~s (restart)))" id))])
        (rejected (read-scenario-port p 'scenario))))
    (list "  " "bad\nline" (make-string 101 #\x)))
  (with-journals ([db (open-journal ":memory:" plant 'live)])
    (rejected (journal-append! db 0 0 "  " release '((released "A" "R"))))
    (assert (null? (journal-history db)))))

(mat route-binding-cannot-be-relabeled (journal replay)
  ;; Replaying a valid simulation as live would otherwise pass every event
  ;; check, since both modes deliberately use exactly the same transition.
  (with-journals ([db (open-journal ":memory:" plant 'simulation)])
    (define e (restore-engine m db 'simulation clock port))
    (submit! e "r" release)
    (rejected (transaction db (execute "UPDATE stream SET mode='live'")))
    (rejected (transaction db (execute "UPDATE stream SET model='()'")))
    (rejected (transaction db (execute "DELETE FROM stream")))
    (rejected (transaction db (execute "INSERT OR REPLACE INTO stream SELECT * FROM stream")))
    (rejected (restore-engine m db 'live clock port))
    (assert (= 2 (state-seq (engine-state (restore-engine m db 'simulation #f #f)))))))

(mat bad-device-cannot-commit (engine)
  (with-journals ([db (open-journal ":memory:" plant 'live)])
    (for-each
      (lambda (broken)
        (rejected (submit! (restore-engine m db 'live clock broken) "r" release))
        (assert (null? (journal-history db))))
      (list #f (lambda (actions) actions)))
    (let ([e (restore-engine m db 'live clock port)])
      (assert (= 2 (receipt-last (submit! e "r" release)))))
    (let ([audit (restore-engine m db 'live #f #f)])
      (assert (= 2 (state-seq (engine-state audit))))
      (rejected (submit! audit "r" release)))))

(mat missing-dispatch-rolls-back-batch (journal engine)
  ;; SQLite RAISE(IGNORE) succeeds without writing the addressed row.
  (with-journals ([db (open-journal ":memory:" plant 'live)])
    (define sent '())
    (define writer
      (restore-engine m db 'live clock
        (lambda (t actions) (set! sent (append sent actions)) actions)))
    (define (drop-one sql)
      (transaction db (execute sql))
      (rejected (submit! writer "r" release))
      (assert (null? sent))
      (assert (zero? (state-seq (engine-state writer))))
      (assert (null? (journal-history db)))
      (transaction db (execute "DROP TRIGGER skip")))
    (drop-one "CREATE TEMP TRIGGER skip BEFORE INSERT ON events
                 WHEN NEW.seq=2 BEGIN SELECT RAISE(IGNORE); END")
    (drop-one "CREATE TEMP TRIGGER skip BEFORE UPDATE ON stream
                 BEGIN SELECT RAISE(IGNORE); END")
    (let ([r (submit! writer "r" release)])
      (assert (not (receipt-duplicate? r)))
      (assert (= 2 (receipt-last r)))
      (assert (equal? sent '((dispatched "A" 2 "S" "M" 5))))
      (assert (= 2 (state-seq (engine-state (restore-engine m db 'live #f #f))))))))

(mat bad-transition-count-on-submit-and-replay (engine replay)
  ;; Even a single, final batch must have one sequence number per event.
  (define events '((released "A" "R") (dispatched "A" 2 "S" "M" 5)))
  (define (bad-transition seq at cmd) (values (+ seq 1) events))
  (with-journals ([db (open-journal ":memory:" plant 'live)])
    (define sent #f)
    (define writer
      (restore-kernel plant 0 values bad-transition db 'live clock
                      (lambda (t actions) (set! sent #t))))
    (define observed #f)
    (rejected (submit! writer "r" release))
    (assert (not sent))
    (assert (zero? (engine-state writer)))
    (assert (null? (journal-history db)))
    (journal-append! db 0 0 "r" release events)
    (rejected (replay-kernel plant 0 values bad-transition db 'live
                             (lambda args (set! observed #t))))
    (assert (not observed))))

(mat cursor-must-not-skip-lost-events (journal replay)
  (with-journals ([db (open-journal ":memory:" plant 'live)])
    (define writer (restore-engine m db 'live clock port))
    (submit! writer "r" release)
    (submit! writer "done" '(complete "A" 2))
    (assert (equal? '(1 2 3) (map car (journal-page db 0))))
    (assert (null? (journal-page db 4)))
    ;; The edge cursor would permanently miss dispatch #2 if it accepted #3.
    (transaction db (execute "DELETE FROM events WHERE seq=2"))
    (rejected (journal-page db 1))
    (rejected (restore-engine m db 'live #f #f))
    (transaction db (execute "DELETE FROM events WHERE seq=3"))
    (rejected (journal-page db 2))))

(mat missed-checkpoint-on-both-factories (journal checkpoint)
  (for-each
    (lambda (path)
      (let ([f (read-factory path)])
        (with-journals ([db (open-journal ":memory:" (factory-datum f) 'live)])
          (define (resume) (restore-factory f db 'live clock port))
          (define writer (resume))
          (submit! writer "first" '(tick))
          (assert (= 1 (checkpoint! writer)))
          (submit! writer "next" '(tick))
          (transaction db
            (execute "CREATE TEMP TRIGGER skip BEFORE INSERT ON checkpoint
                        BEGIN SELECT RAISE(IGNORE); END"))
          (rejected (checkpoint! writer))
          (let ([again (resume)])
            (assert (= 1 (engine-recovered-seq again)))
            (assert (= 2 (get (engine-state again) 'seq)))
            (assert (equal? (engine-state again) (engine-state writer))))
          (transaction db (execute "DROP TRIGGER skip"))
          (assert (= 2 (checkpoint! writer)))
          (assert (= 2 (engine-recovered-seq (resume)))))))
    '("examples/factory/precision.scm" "examples/smt/electronics.scm")))
