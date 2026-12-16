(library (mes factory service)
  (export factory-request factory-simulate factory-replay factory-serve factory-study)
  (import (chezscheme) (swish json) (only (swish erlang) erlang:now)
          (mes journal) (mes engine) (mes live) (mes protocol)
          (mes factory model) (mes factory runtime) (mes factory analysis))

  (define (with-db opener f path mode fn)
    (let ([db (opener path (factory-datum f) mode)])
      (dynamic-wind void (lambda () (fn db)) (lambda () (close-journal! db)))))
  (define (factory-simulate f scenario path)
    (with-db open-journal f path 'simulation
      (lambda (db) (factory-result f (simulate-factory! f db scenario) 'simulation db))))
  (define (factory-replay f path mode)
    (with-db open-existing-journal f path mode
      (lambda (db)
        (factory-result f (engine-state (restore-factory f db mode #f #f)) mode db))))

  ;; Capacity sensitivity is not the queue ranking. Run fresh experiments
  ;; with one additional asset in each of the five busiest waiting pools.
  (define (factory-study f scenario)
    (define base (factory-simulate f scenario ":memory:"))
    (define (finish r)
      (apply max (map (lambda (o) (json:ref o 'closed #f)) (json:ref r 'orders '()))))
    (define pools
      (filter (lambda (q) (positive? (json:ref q 'wait_ms 0)))
              (json:ref (json:ref base 'performance #f) 'queues '())))
    (define extra-id
      (let loop ([i 1])
        (let ([id (format "@extra-~a" i)])
          (if (member id (map asset-id (assets f))) (loop (+ i 1)) id))))
    (define (trial q)
      (define pool (json:ref q 'pool #f))
      (define source
        (find (lambda (a) (equal? pool (caddr a))) (rows 'asset (cdddr (factory-datum f)))))
      (define clone (cons* 'asset extra-id (cddr source)))
      (define variant (compile-factory (append (factory-datum f) (list clone))))
      (define result (factory-simulate variant scenario ":memory:"))
      (define completed (and (json:ref result 'fulfilled #f) (finish result)))
      (json:make-object [pool pool] [copy_of (cadr source)] [finish_ms completed]
        [gain_ms (and completed (- (finish base) completed))]))
    (require! (json:ref base 'fulfilled #f) "study needs a completed baseline")
    (let ([trials (map trial (list-head pools (min 5 (length pools))))])
      (json:make-object [ok #t] [baseline_ms (finish base)] [trials trials])))

  (define (factory-request f db engine line)
    (guard (e [else (json-error (if (message-condition? e) (condition-message e) "invalid request"))])
      (let* ([obj (parse-json line)] [q (json:ref obj 'query #f)]
             [cmd (json:ref obj 'command #f)] [id (json:ref obj 'id #f)])
        (cond
          [(and (equal? q "status") (= (json:size obj) 1)) (factory-status f (engine-state engine) 'live)]
          [(and (equal? q "result") (= (json:size obj) 1)) (factory-result f (engine-state engine) 'live db)]
          [(equal? q "events")
           (json:make-object [ok #t] [events (map event-info (journal-page db (cadr (parse-request line))))])]
          [(and (= (json:size obj) 2) id (pair? cmd) (string? (car cmd)))
           (let ([r (submit! engine id (cons (string->symbol (car cmd)) (cdr cmd)))])
             (json:make-object [ok #t] [duplicate (receipt-duplicate? r)] [first (receipt-first r)]
               [last (receipt-last r)] [time_ms (receipt-time r)]
               [dispatches (map cdr (receipt-dispatches r))]))]
          [else (json-error "expected query or id and command")]))))

  (define (factory-serve f path port)
    (with-db open-journal f path 'live
      (lambda (db)
        (require-file-journal! db)
        (let ([engine (restore-factory f db 'live erlang:now (lambda (t actions) actions))])
          (serve-requests! (lambda (line) (factory-request f db engine line))
                           port (lambda (actual control)
                                  (printf "{\"port\":~a}\n" actual)
                                  (flush-output-port (current-output-port)))))))))
