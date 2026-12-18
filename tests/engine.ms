(import (chezscheme) (swish mat) (tests support)
        (mes model) (mes domain) (mes journal) (mes engine) (mes simulation) (mes calendar))

(define m (compile-model '(plant "test" 1 (resource "press" 1)
                           (route "R" (step "a" "press" 10) (step "b" "press" 5)))))

(define (check actual expected)
  (unless (equal? actual expected) (error 'engine "mismatch" actual expected)))
(define (must-fail thunk)
  (check (guard (e [else 'rejected]) (thunk) 'accepted) 'rejected))
(define (open mode) (open-journal ":memory:" (model->datum m) mode))

(define scenario '((0 "r1" (release "1" "R")) (1 "r2" (release "2" "R"))))

(mat time-translation (engine simulation)
  ;; This model has relative durations and no shift boundaries or due dates.
  (define (shift-input row) (cons (+ 7000 (car row)) (cdr row)))
  (define (shift-batch batch) (cons (car batch) (shift-input (cdr batch))))
  (with-journals ([base (open 'simulation)] [later (open 'simulation)])
    (simulate! m base scenario)
    (simulate! m later (map shift-input scenario))
    (check (map cadr (journal-history later)) '(7000 7001 7010 7020 7025 7030))
    (check (journal-history later) (map shift-batch (journal-history base)))))

(mat parity-recovery-and-stale-writer (engine replay)
  (with-journals ([sim (open 'simulation)] [live (open 'live)])
    (define result (simulate! m sim scenario))
    (define history (journal-history sim))
    ;; Exercise the real command path with an external source and a controlled clock.
    (define time 0)
    (define sent '())
    (define (device at actions)
      (set! sent (append sent actions))
      actions)
    (define (resume) (restore-engine m live 'live (lambda () time) device))
    (define running (resume))
    (check (map cadr history) '(0 1 10 20 25 30))
    (check (map (lambda (batch) (list-ref batch 3)) history)
           '((release "1" "R") (release "2" "R") (complete "1" 2)
             (complete "2" 5) (complete "1" 7) (complete "2" 9)))
    (check (state-seq (engine-state result)) 10)
    (must-fail (lambda () (simulate! m sim scenario)))

    (for-each
      (lambda (row)
        (set! time (cadr row))
        (apply submit! running (list (caddr row) (cadddr row))))
      history)
    (check (journal-history live) history)
    (check (map caddr sent) '(2 5 7 9))
    (check (state-time (engine-state running)) 30)
    (set! running (resume))
    (check (map order-phase (state-orders (engine-state running))) '(done done))
    (let ([dup (submit! running "r1" '(release "1" "R"))])
      (check (receipt-duplicate? dup) #t)
      (check (receipt-dispatches dup) '()))
    (check (map caddr sent) '(2 5 7 9))
    (must-fail (lambda () (submit! running "r1" '(release "3" "R"))))
    (check (journal-history live) history)

    ;; A lost write race cannot publish a phantom dispatch.
    (let ([stale (resume)])
      (submit! running "3" '(release "3" "R"))
      (must-fail (lambda () (submit! stale "4" '(release "4" "R"))))
      (check (map caddr sent) '(2 5 7 9 12))
      (check (state-seq (engine-state stale)) 10))

    ;; Even a structurally intact batch must match the domain decisions.
    (journal-append! live 12 31 "fake" '(complete "3" 12) '((completed "3" 12 "b")))
    (must-fail resume)))

(mat invalidate-obsolete-timer (engine rework)
  ;; Failure and same-time retry invalidate the old simulated device timer.
  (with-journals ([fault (open 'simulation)])
    (define after (simulate! m fault
      '((0 "r" (release "1" "R")) (2 "fault" (fail "1" 2 "broken"))
        (2 "retry" (retry "1")))))
    (check (map cadr (journal-history fault)) '(0 2 2 12 17))
    (check (order-phase (state-order (engine-state after) "1")) 'done)))

(mat qa-retry-order (engine rework)
  ;; Same timestamp and same makespan, different owner of the QA station.
  (let ([plant (read-model "examples/plant.scm")]
        [script (read-scenario "examples/qa-retry.scm")])
    (define (inspect commands expected-owner expected-ends)
      (with-journals ([db (open-journal ":memory:" (model->datum plant) 'simulation)])
        (define state (engine-state (simulate! plant db commands)))
        (define events (journal-page db 0))
        (check (state-seq state) 13)
        (check (state-time state) 23000)
        (check (list-ref events 8) expected-owner)
        (check (map (lambda (id) (order-ended (state-order state id))) '("A" "B"))
               expected-ends)))
    (inspect script '(9 14000 "a-fail" (dispatched "B" 9 "inspect" "QA" 3000)) '(23000 17000))
    (let ([b-ready (caddr script)])
      (inspect (append (remq b-ready script) (list b-ready))
               '(9 14000 "a-retry" (dispatched "A" 9 "inspect" "QA" 6000)) '(20000 23000)))))

(mat reject-wrong-mode-or-model (engine replay)
  ;; The public library must enforce mode and model even on an already opened DB.
  (with-journals ([isolated (open 'live)])
    (define foreign-model (compile-model '(plant "other" 1 (resource "T" 1)
                                          (route "X" (step "op" "T" 1)))))
    (must-fail (lambda () (simulate! m isolated scenario)))
    (check (journal-history isolated) '())
    (must-fail (lambda () (restore-engine foreign-model isolated 'live (lambda () 0) (lambda (at actions) actions))))))

(mat simulation-rollback (engine journal)
  (with-journals ([bad-sim (open 'simulation)])
    (must-fail (lambda () (simulate! m bad-sim
      '((9223372036854775807 "overflow" (release "A" "R"))))))
    (check (journal-history bad-sim) '())
    (must-fail (lambda () (simulate! m bad-sim
      '((0 "x" (release "A" "R")) (10 "y" (release "A" "R"))))))
    (check (journal-history bad-sim) '())
    (must-fail (lambda () (simulate! m bad-sim '((0 "@done-2" (release "A" "R"))))))
    (check (journal-history bad-sim) '())))

(mat immutable-deduplication-keys (engine replay)
  ;; Caller-owned strings, lists and views cannot change the state or the dedupe key.
  (with-journals ([isolated (open 'live)])
    (define (reopen) (restore-engine m isolated 'live (lambda () 0) (lambda (at actions) actions)))
    (define sandbox (reopen))
    (define key (string-copy "one"))
    (define id (string-copy "order"))
    (define payload (list 'release id "R"))
    (submit! sandbox key payload)
    (string-set! id 0 #\X)
    (string-set! key 0 #\X)
    (set-car! payload 'fail)
    (set-car! (state-orders (engine-state sandbox)) #f)
    (check (receipt-duplicate? (submit! sandbox "one" '(release "order" "R"))) #t)
    (submit! sandbox "two" '(complete "order" 2))
    (check (state-seq (engine-state (reopen))) 4)))
