(library (mes factory runtime)
  (export restore-factory simulate-factory! simulate-factory-through!)
  (import (mes factory transport) (chezscheme) (mes calendar) (mes engine) (mes journal) (mes factory execution-sim)
          (mes factory model) (mes factory flow) (mes factory resources) (mes factory evolution))

  (define restore-factory restore-versioned)

  (define (simulate-factory! f db scenario)
    (simulate-factory-through! f db scenario #f))

  (define (simulate-factory-through! f db scenario through)
    (with-simulation-transaction db
      (lambda ()
        (if (factory-execution f)
            (simulate-execution-through f scenario
              (lambda (clock device) (restore-factory f db 'simulation clock device)) through)
            (run f db scenario through)))))

  ;; The virtual device and the live device speak the same report protocol.
  ;; Feedback rules apply once, to the next matching dispatch. Input commands
  ;; already in the calendar win ties against generated device callbacks.
  (define (run f db scenario through)
    (define q (make-calendar))
    (define carry! (make-virtual-carrier q))
    (define now 0)
    (define alarm #f)
    (define rules '())
    (define (send action)
      (define token (caddr action))
      (define op (cadddr action))
      (define ms (list-ref action 5))
      (define n (list-ref action 6))
      (define sku (recipe-part (recipe-of f (list-ref action 10))))
      (define measured? (pair? (specifications-for (factory-operations f) (list-ref action 10) op)))
      (define rule (find (lambda (r) (and (equal? (car r) sku) (equal? (cadr r) op))) rules))
      (define kind (and rule (caddr rule)))
      (define count (and rule (cadddr rule)))
      (define (at delay cmd) (schedule! q (+ now delay) (format "@device-~a" token) cmd))
      ;; Virtual devices emit the same per-unit evidence and independent
      ;; release signal accepted by live execution. A timer cannot release
      ;; a replacement run after an interruption.
      (define run (run-by-token (state) token))
      (define (observe delay key command)
        (let ([id (format "@obs-~a-~a" token key)])
          (schedule! q (+ now delay) id (append command (list id)))))
      (when (get run 'tracked)
        (let ([no 0])
          (for-each
            (lambda (lot-id)
              (let* ([lot (lot-of (state) lot-id)] [step (op-of f lot)])
                (when (equal? "unit" (operation-visit step))
                  (require! (not (equal? kind "partial")) "unit visits need a complete disposition")
                  (do ([i 0 (+ i 1)]) ((= i (get lot 'qty)))
                    (let ([unit (if (pair? (lot-labels lot)) (list-ref (lot-labels lot) i)
                                    (format "item-~a-~a" lot-id (+ i 1)))])
                      (observe (div (* ms no) n) (format "start-~a" no)
                               (list 'record-unit token lot-id unit "begin"))
                      (set! no (+ 1 no))
                      (observe (div (* ms no) n) (format "end-~a" no)
                               (list 'record-unit token lot-id unit "end")))))))
            (get run 'members)))
        (when (get run 'signal)
          (require! (not (equal? kind "partial")) "signal release needs a complete disposition")
          (observe ms "release" (list 'release-resource token (get run 'machine)))))
      (when rule
        (require! (and (fixnum? count) (<= 1 count n)) "invalid feedback count" count)
        (set! rules (remq rule rules)))
      (cond
        [measured? (require! (not rule) "supply explicit inspection readings" op)]
        [(not rule) (at ms (list 'report token n 0 0))]
        [(equal? kind "reject") (at ms (list 'reject-first token "首件超差"))]
        [(equal? kind "partial")
         (let ([step (find (lambda (x) (equal? op (operation-name x)))
                           (recipe-ops (recipe-of f (list-ref action 10))))])
           (require! (< count n) "partial report must leave WIP")
           (at (min ms (+ (operation-setup step) (* count (operation-cycle step))))
               (list 'report token count 0 0)))]
        [(equal? kind "rework") (at ms (list 'report token (- n count) count 0))]
        [(equal? kind "scrap") (at ms (list 'report token (- n count) 0 count))]
        [else (error 'simulate "unknown device feedback" kind)]))
    (define (device at actions) (for-each send actions) actions)
    (define (recover) (restore-factory f db 'simulation (lambda () now) device))
    (define engine (recover))
    (define (state) (engine-state engine))
    ;; A scenario can target a job/step across experiments that change
    ;; token numbers. Commit only the concrete command understood by live
    ;; execution. Never guess which of two parallel batches was sampled.
    (define (resolve cmd)
      (if (memq (car cmd) '(measure-for disposition-for))
          (let ()
            (define (matches? run)
              (let ([lot (lot-of (state) (car (get run 'members)))])
                (and (get run 'external) (equal? (get lot 'order) (cadr cmd))
                     (equal? (operation-name (op-of f lot)) (caddr cmd)))))
            (require! (>= (length cmd) 3) "expected job and step")
            (let ([runs (filter matches? (get (state) 'runs))])
              (require! (= (length runs) 1) "expected one active inspection for job and step" cmd)
              (cons* (if (eq? 'measure-for (car cmd)) 'measure 'disposition)
                     (get (car runs) 'token) (cdddr cmd))))
          cmd))
    (define (step at id cmd)
      (define timer? (char=? #\@ (string-ref id 0)))
      (set! now at)
      (cond
        [(eq? 'feedback (car cmd))
         (require! (= 5 (length cmd)) "expected feedback sku operation kind count")
         (set! rules (append rules (list (cdr cmd))))]
        [(equal? cmd '(restart))
         (let ([prior (state)])
           (set! engine (recover))
           (require! (equal? prior (state)) "projection mismatch after restart"))]
        [(and timer? (eq? 'tick (car cmd)) (not (eqv? alarm at))) (void)]
        ;; Device callbacks enter the calendar before the boundary alarm
        ;; for the same run. At the exclusive endpoint only the alarm can
        ;; commit. Stale external commands still go through normal checks.
        [(and timer? (eq? (car cmd) 'confirm-arrival) (stale-arrival? (state) cmd at)) (void)]
        [(and timer? (memq (car cmd) '(report reject-first release-resource record-unit))
              (let ([r (run-by-token (state) (cadr cmd))])
                (or (not r) (and (get r 'boundary) (<= (get r 'boundary) at))))) (void)]
        [else
         (submit! engine id (resolve cmd))
         (carry! (state))
         (let ([boundary (next-boundary f (state))])
           (when (and boundary (not (eqv? boundary alarm)))
             (schedule! q boundary (format "@shift-~a" boundary) '(tick)))
           (set! alarm boundary))]))
    (require! (zero? (get (state) 'seq)) "simulation requires an empty journal")
    (for-each (lambda (item) (apply schedule! q item)) scenario)
    (let loop ([budget 50000])
      (require! (positive? budget) "simulation budget exhausted, check resource calendars")
      (unless (calendar-empty? q)
        (let ([item (calendar-pop! q)])
          (when (or (not through) (<= (car item) through))
            (apply step item)
            (loop (- budget 1))))))
    (unless through (require! (null? rules) "unused feedback rule" rules))
    (state)))
