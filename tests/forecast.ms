(import (chezscheme) (swish mat) (swish json) (tests support)
        (mes calendar) (mes journal) (mes engine) (mes forecast)
        (mes factory model) (mes factory runtime))

;; Synthetic observations, with a known 25% slowdown injected through a
;; live-mode clock. Assert the forecast uses the fit, not just the report.
(mat calibrated-holdout (factory forecast)
  (define f (read-factory "examples/smt/electronics.scm"))
  (define now 0)
  (define (ref obj k) (json:ref obj k #f))
  (define scenario
    "(scenario
       (at 0 \"lab2\" (samples \"PasteHeight\" 110 \"um\" \"Defects\" 0 \"count\"
                              \"Rail\" 3300 \"mV\" \"Output\" 5000 \"mV\"))
       (at 0 \"more\" (receive \"NEW-REEL\" \"MCU\" 1))
       (at 1 \"next-order\" (order \"NEXT\" \"CTRL-1\" 1 10 600000)))")
  (define (open mode) (open-journal ":memory:" (factory-datum f) mode))
  (with-journals ([sim (open 'simulation)] [live (open 'live)])
    (define engine (restore-factory f live 'live (lambda () now) (lambda (t a) a)))
    (define (predict enabled)
      ((prepare-forecast f live #f (engine-state engine) 1
         (json:make-object [expected 1] [scenario scenario] [calibrated enabled]))))
    (simulate-factory! f sim (read-scenario "examples/smt/E01.scm"))
    (for-each (lambda (batch)
                (set! now (* 5/4 (cadr batch)))
                (submit! engine (caddr batch) (cadddr batch)))
              (journal-history sim))
    (let* ([history (journal-history live)] [base (predict #f)] [trial (predict #t)]
           [cal (ref trial 'calibration)] [nominal (ref base 'baseline)] [fit (ref trial 'baseline)])
      (assert (and (positive? (ref cal 'train)) (positive? (ref cal 'holdout))))
      (assert (= 1.25 (ref cal 'factor)))
      (assert (and (positive? (ref cal 'baseline_mae_ms)) (zero? (ref cal 'mae_ms))))
      (assert (= (ref nominal 'added) (ref fit 'added) 1))
      (assert (> (ref fit 'elapsed_ms) (ref nominal 'elapsed_ms)))
      (assert (equal? history (journal-history live)))
      (mat:add-annotation! (json:make-object
        [train (ref cal 'train)] [holdout (ref cal 'holdout)]
        [baseline_mae_ms (ref cal 'baseline_mae_ms)] [mae_ms (ref cal 'mae_ms)]
        [nominal (ref nominal 'elapsed_ms)] [adjusted (ref fit 'elapsed_ms)])))))

;; Keep only the last print out of training. If its 16 s measurement leaks
;; into the fit, the ratio is 1.4375 rather than 1.25.
(mat holdout-cannot-train (factory forecast)
  (define f (read-factory "examples/smt/electronics.scm"))
  (define now 0)
  (define (ref obj k) (json:ref obj k #f))
  (with-journals ([db (open-journal ":memory:" (factory-datum f) 'live)])
    (define e (restore-factory f db 'live (lambda () now) (lambda (t a) a)))
    (define (print-one id ms)
      (define (send . cmd) (submit! e (format "~a-~a" id (car cmd)) cmd))
      (define booked (send 'order id "CTRL-1" 1 10 1000000))
      (define token (caddr (car (receipt-dispatches booked))))
      (send 'ack token)
      (send 'begin-work token)
      (set! now (+ now ms))
      (send 'finish-work token))
    (for-each print-one '("A" "B" "C" "D") '(10000 10000 10000 16000))
    (let* ([result ((prepare-forecast f db #f (engine-state e) 1 (json:make-object [expected 1])))]
           [cal (ref result 'calibration)])
      (assert (= 3 (ref cal 'train)))
      (assert (= 1 (ref cal 'holdout)))
      (assert (= 1.25 (ref cal 'factor)))
      (assert (= 8000 (ref cal 'baseline_mae_ms)))
      (assert (= 6000 (ref cal 'mae_ms))))))

;; The producer advances, then closes its database, before the detached
;; computation even starts. It must still see precisely the requested head.
(mat detached-after-writer-close (factory forecast)
  (define f (read-factory "examples/smt/electronics.scm"))
  (define task #f)
  (define head #f)
  (with-journals ([db (open-journal ":memory:" (factory-datum f) 'live)])
    (define e (restore-factory f db 'live (lambda () 10) (lambda (t a) a)))
    (submit! e "first" '(order "FIRST" "CTRL-1" 1 10 100000))
    (set! head (get (engine-state e) 'seq))
    (set! task (prepare-forecast f db #f (engine-state e) 1 (json:make-object [expected 1] [seq head])))
    (submit! e "second" '(order "SECOND" "CTRL-1" 1 10 100000))
    (assert (> (get (engine-state e) 'seq) head)))
  (let ([result (task)])
    (assert (= (json:ref result 'from_seq #f) head))
    (assert (equal? '(("FIRST" "CTRL-1" 1))
                    (json:ref (json:ref result 'baseline #f) 'demand #f)))))
