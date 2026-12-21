(library (mes factory service)
  (export factory-request factory-simulate factory-replay factory-serve factory-study)
  (import (chezscheme) (swish json) (only (swish erlang) erlang:now)
          (mes journal) (mes engine) (mes live) (mes protocol)
          (mes factory model) (only (mes factory equipment) devices-covered?) (mes factory runtime) (mes factory analysis) (mes factory selection-plan))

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
  ;; for the selected asset, or (#f) the five busiest waiting pools.
  (define (factory-study f scenario selected)
    (define base (factory-simulate f scenario ":memory:"))
    (define (finish r)
      (apply max (map (lambda (o) (json:ref o 'closed #f)) (json:ref r 'orders '()))))
    (define pools
      (filter (lambda (q) (positive? (json:ref q 'wait_ms 0)))
              (json:ref (json:ref base 'performance #f) 'queues '())))
    ;; A trial must not borrow an actual employee's badge or equipment
    ;; serial. Use fresh, trial-only identities for the same time windows.
    (define (used? id x)
      (if (pair? x) (or (used? id (car x)) (used? id (cdr x))) (equal? id x)))
    (define (extra)
      (let loop ([i 1])
        (let ([id (format "@extra-~a" i)])
          (if (or (member id generated) (used? id (factory-datum f)))
              (loop (+ i 1))
              (begin (set! generated (cons id generated)) id)))))
    (define generated '())
    (define extra-id (extra))
    (define (extend item source)
      ;; A sandbox resource needs the same required attributes as its template.
      (if (and (eq? 'attribute (car item)) (equal? "asset" (list-ref item 3)))
          (let ([v (find (lambda (e) (equal? (cadr e) source)) (list-tail item 6))])
            (if v (append item (list (list 'attribute-value extra-id (caddr v)))) item))
          (extend-org item source)))
    (define (extend-org item source)
      (if (not (eq? 'operations (car item))) item
          (let* ([org (factory-operations f)]
                 [person (ops-find org 'people 'resource source)]
                 [id (extra)])
            (append item
              (if person
                  (cons (list 'person id extra-id id)
                    (map (lambda (c) (list 'certificate (extra) id (get c 'skill)
                                            (get c 'validFrom) (get c 'validUntil)))
                         (filter (lambda (c) (equal? (get c 'person) (get person 'id)))
                                 (get org 'certificates))))
                  (list (list 'physical id extra-id id)))))))
    (define candidates (rows 'asset (cdddr (factory-datum f))))
    (define (trial source)
      (define pool (caddr source))
      (define clone (cons* 'asset extra-id (cddr source)))
      (define datum (factory-datum f))
      (define variant (compile-factory (append (list-head datum 3)
                              (map (lambda (item) (extend item (cadr source))) (cdddr datum))
                              (list clone))))
      (define result (factory-simulate variant scenario ":memory:"))
      (define completed (and (json:ref result 'fulfilled #f) (finish result)))
      (json:make-object [pool pool] [copy_of (cadr source)] [finish_ms completed]
        [gain_ms (and completed (- (finish base) completed))]))
    (require! (json:ref base 'fulfilled #f) "study needs a completed baseline")
    (let* ([sources (if selected
                        (let ([a (find (lambda (a) (equal? (cadr a) selected)) candidates)])
                          (require! a "找不到指定的增配资源" selected)
                          (list a))
                        (filter values
                          (map (lambda (q)
                                 (find (lambda (a) (equal? (json:ref q 'pool #f) (caddr a))) candidates))
                               (list-head pools (min 5 (length pools))))))]
           [trials (map trial sources)])
      (json:make-object [ok #t] [baseline_ms (finish base)] [trials trials])))

  (define (factory-request f db engine line . windows)
    (define (result) (apply factory-result f (engine-state engine) 'live db windows))
    (define (adapter? op)
      (member op '("bind-devices-v1" "rebind-devices" "device-frame-v2" "device-takeover"
                   "device-discrepancy" "device-survey" "device-idle" "device-program")))
    (guard (e [else (json-error (if (message-condition? e) (condition-message e) "invalid request"))])
      (let* ([obj (parse-json line)] [q (json:ref obj 'query #f)]
             [cmd (json:ref obj 'command #f)] [id (json:ref obj 'id #f)])
        (cond
          [(and (equal? q "status") (= (json:size obj) 1)) (factory-status f (engine-state engine) 'live)]
          [(and (equal? q "result") (= (json:size obj) 1)) (result)]
          ;; Internal, snapshot-pinned read. No values or raw quality records
          ;; are returned. There is no command to commit a plan by its rank.
          [(and (equal? q "selection-plan") (= (json:size obj) 3) (string? (json:ref obj 'wip #f)))
           (let ([s (engine-state engine)])
             (require! (eqv? (get s 'seq) (json:ref obj 'seq #f)) "选配截面已变化，请重新核对")
             (let ([plan (compare-selections f s (json:ref obj 'wip #f) 10000)] [reply (json:make-object [ok #t])])
               (for-each (lambda (p)
                           (json:set! reply (car p)
                             (case (car p)
                               [(firstFit recommended)
                                (map (lambda (x) (json:make-object [wip (get x 'wip)] [fields (get x 'fields)])) (cdr p))]
                               [(roles) (map (lambda (x) (json:make-object [part (get x 'part)]
                                          [capacity (get x 'capacity)] [constraint (get x 'constraint)])) (cdr p))]
                               [else (cdr p)]))) plan)
               reply))]
          [(and (factory-operations f) (equal? q "job-response")
                (= (json:size obj) (if (hashtable-contains? obj 'at) 3 2))
                (string? (json:ref obj 'job #f)))
           (let* ([full (if (hashtable-contains? obj 'at)
                            (factory-result-at f db (json:ref obj 'at #f)) (result))]
                  [info (json:ref full 'operations #f)]
                  [execution (json:ref full 'execution #f)]
                  [job (find (lambda (j) (equal? (json:ref obj 'job #f) (json:ref j 'id #f)))
                             (json:ref info 'jobs '()))])
             (require! job "unknown job")
             ;; Read the serials and the job from the same journal position.
             ;; A plant-wide /status taken later could reflect a replacement.
             (json:make-object [ok #t] [site (json:ref info 'site #f)]
               [seq (json:ref full 'seq #f)] [job job]
               [serialized (and execution (equal? "finish" (part-kind (product f (json:ref job 'part #f)))))]
               [units (if execution
                          (filter (lambda (u) (equal? (json:ref u 'order #f) (json:ref job 'id #f)))
                                  (json:ref execution 'units '()))
                          '())]))]
          [(equal? q "events")
           (json:make-object [ok #t] [events (map event-info (journal-page db (cadr (parse-request line))))])]
          [(and id (pair? cmd) (string? (car cmd))
                (= (json:size obj) (if (adapter? (car cmd)) 3 2)))
           ;; Never journal the adapter capability or include it in receipts.
           (when (adapter? (car cmd))
             (let ([key (getenv "O2MES_DEVICE_KEY")])
               (require! (and key (>= (string-length key) 32) (equal? key (json:ref obj 'deviceKey #f)))
                         "需要设备适配器身份")))
           ;; Scenario callbacks are internal to the simulation calendar.
           ;; A live contract must never fall back to manual evidence.
           (when (member (car cmd) '("order" "schedule-job" "release-job" "makeup-job" "record-unit" "release-resource" "adopt-wip"))
             (require! (devices-covered? f (get (engine-state engine) 'devices)) "请先绑定工艺要求的执行设备"))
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
