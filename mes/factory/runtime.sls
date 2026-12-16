(library (mes factory runtime)
  (export restore-factory simulate-factory!)
  (import (chezscheme) (mes calendar) (mes engine) (mes journal)
          (mes factory model) (mes factory flow) (mes factory resources) (mes factory domain))

  (define (restore-factory f db mode clock device)
    (restore-kernel (factory-datum f) (fresh f) (lambda (s) (get s 'seq))
      (lambda (s t cmd) (factory-transition f s t cmd)) db mode clock device))

  (define (simulate-factory! f db scenario)
    (with-simulation-transaction db (lambda () (run f db scenario))))

  ;; The virtual device and the live device speak the same report protocol.
  ;; Feedback rules apply once, to the next matching dispatch. Input commands
  ;; already in the calendar win ties against generated device callbacks.
  (define (run f db scenario)
    (define q (make-calendar))
    (define now 0)
    (define alarm #f)
    (define rules '())
    (define (send action)
      (define token (caddr action))
      (define op (cadddr action))
      (define ms (list-ref action 5))
      (define n (list-ref action 6))
      (define sku (recipe-part (recipe-of f (list-ref action 10))))
      (define rule (find (lambda (r) (and (equal? (car r) sku) (equal? (cadr r) op))) rules))
      (define kind (and rule (caddr rule)))
      (define count (and rule (cadddr rule)))
      (define (at delay cmd) (schedule! q (+ now delay) (format "@device-~a" token) cmd))
      (when rule
        (require! (and (fixnum? count) (<= 1 count n)) "invalid feedback count" count)
        (set! rules (remq rule rules)))
      (cond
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
        [(and timer? (eq? 'report (car cmd)) (not (run-by-token (state) (cadr cmd)))) (void)]
        [(and timer? (eq? 'reject-first (car cmd)) (not (run-by-token (state) (cadr cmd)))) (void)]
        [else
         (submit! engine id cmd)
         (let ([boundary (next-boundary f (state))])
           (when (and boundary (not (eqv? boundary alarm)))
             (schedule! q boundary (format "@shift-~a" boundary) '(tick)))
           (set! alarm boundary))]))
    (require! (zero? (get (state) 'seq)) "simulation requires an empty journal")
    (for-each (lambda (item) (apply schedule! q item)) scenario)
    (let loop ([budget 50000])
      (require! (positive? budget) "simulation budget exhausted, check resource calendars")
      (unless (calendar-empty? q) (apply step (calendar-pop! q)) (loop (- budget 1))))
    (require! (null? rules) "unused feedback rule" rules)
    (state)))
