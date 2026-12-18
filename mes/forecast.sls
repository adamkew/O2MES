(library (mes forecast)
  (export prepare-forecast)
  (import (chezscheme) (swish json) (mes calendar) (mes journal)
          (mes factory model) (mes factory analysis) (mes factory flow)
          (mes factory evolution) (mes factory execution-sim))

  ;; Match actual processing, not time spent waiting for an acknowledgement
  ;; or QA approval. Interrupted, resumed and partial runs are not comparable.
  (define (observations seed history)
    (define owners (make-hashtable string-hash string=?))
    (define starts (make-eqv-hashtable))
    (define groups '())
    (define (record key planned elapsed)
      (when (and (positive? planned) (positive? elapsed))
        (let ([old (assoc key groups)])
          (set! groups
            (cons (cons* key (cons planned elapsed) (if old (cdr old) '())) (remq old groups))))))
    (define (observe t e)
      (define token (and (pair? (cdr e)) (cadr e)))
      (define run (and (fixnum? token) (hashtable-ref starts token #f)))
      (case (car e)
        [(lot) (hashtable-set! owners token (get (order-of seed (caddr e)) 'release))]
        [(dispatched)
         (hashtable-set! starts (caddr e)
           (row 'key (list (hashtable-ref owners token #f) (list-ref e 10) (cadddr e) (list-ref e 4))
                'start t 'finish #f 'planned (list-ref e 5) 'qty (list-ref e 6)))]
        [(started) (when run (hashtable-set! starts token (put run 'start t)))]
        [(work-completed) (when run (hashtable-set! starts token (put run 'finish t)))]
        [(suspended uncertain resumed interrupted) (hashtable-delete! starts token)]
        [(reported)
         (when (and run (get run 'finish) (= (get run 'qty) (total (cddr e))))
           (record (get run 'key) (get run 'planned) (- (get run 'finish) (get run 'start))))
         (hashtable-delete! starts token)]))
    (for-each
      (lambda (batch) (for-each (lambda (e) (observe (cadr batch) e)) (list-ref batch 4)))
      history)
    groups)

  ;; Within each release, recipe, operation and physical allocation, keep
  ;; the latest quarter (at least one full run) out of the fit.
  (define (calibration groups enabled?)
    (define factors '())
    (define train 0)
    (define holdout 0)
    (define planned 0)
    (define actual 0)
    (define nominal-error 0)
    (define fitted-error 0)
    (define (estimate factor duration) (max 1 (round (* factor duration))))
    (define (mae amount n) (and (> n 0) (inexact (/ amount n))))
    (define (fit group)
      (define key (car group))
      (define n (length (cdr group)))
      (define k (max 1 (div n 4)))
      (define validation (list-head (cdr group) k))
      (define training (list-tail (cdr group) k))
      (define x (total (map car training)))
      (define y (total (map cdr training)))
      (define multiplier (/ y x))
      (define (error-sum f)
        (total (map (lambda (pair) (abs (- (estimate f (car pair)) (cdr pair)))) validation)))
      (define base (error-sum 1))
      (define adjusted (error-sum multiplier))
      (set! factors (cons (cons key multiplier) factors))
      (set! train (+ train (- n k)))
      (set! holdout (+ holdout k))
      (set! planned (+ planned x))
      (set! actual (+ actual y))
      (set! nominal-error (+ nominal-error base))
      (set! fitted-error (+ fitted-error adjusted))
      (json:make-object [release (car key)] [recipe (cadr key)] [op (caddr key)] [machine (cadddr key)]
        [train (- n k)] [holdout k] [factor (inexact multiplier)]
        [baseline_mae_ms (mae base k)] [mae_ms (mae adjusted k)]))
    (define series (map fit (filter (lambda (g) (>= (length (cdr g)) 3)) groups)))
    (define (adjust order lot op run duration)
      (let* ([key (list (get order 'release) (get lot 'recipe) (operation-name op) (get run 'machine))]
             [factor (and enabled? (assoc key factors))])
        (if factor (estimate (cdr factor) duration) duration)))
    (values (json:make-object [train train] [holdout holdout] [series series]
              [enabled enabled?] [factor (and (positive? planned) (inexact (/ actual planned)))]
              [baseline_mae_ms (mae nominal-error holdout)] [mae_ms (mae fitted-error holdout)])
            adjust))

  ;; Shift scenario timestamps, not the plant calendar, certificates or WIP.
  (define (relative-scenario script origin)
    (define (convert item)
      (define cmd (caddr item))
      (define dates (case (car cmd)
                      [(order) '(5)] [(schedule-job) '(7 8)] [(open-repair) '(4)] [else '()]))
      (list (+ origin (car item)) (cadr item)
            (map (lambda (x i)
                   (if (memv i dates)
                       (begin (require! (and (fixnum? x) (>= x 0)) "场景时间必须为非负整数")
                              (+ origin x))
                       x))
                 cmd (iota (length cmd)))))
    (map convert (read-scenario-port (open-input-string script) 'forecast)))

  (define (branch f windows history seed script adjust)
    (define start (get seed 'time))
    (define scenario (relative-scenario script start))
    (define db (open-journal ":memory:" (factory-datum f) 'simulation))
    (define (restore clock device) (restore-branch f windows db clock device))
    (define (summary s)
      (define complete? (json:ref (factory-status f s 'simulation) 'fulfilled #f))
      (define (demand order) (map (lambda (k) (get order k)) '(id sku qty)))
      (define finish (if complete? (apply max start (map (lambda (o) (get o 'closed)) (get s 'orders)))
                         (get s 'time)))
      (json:make-object [fulfilled complete?] [elapsed_ms (- finish start)]
        [serial (get s 'serial)] [added (- (get s 'serial) (get seed 'serial))]
        [open (length (get s 'lots))] [seq (get s 'seq)] [events (- (get s 'seq) (get seed 'seq))]
        [demand (sort (lambda (a b) (string<? (car a) (car b))) (map demand (get s 'orders)))]))
    (dynamic-wind void
      (lambda ()
        (with-simulation-transaction db
          (lambda ()
            (for-each
              (lambda (batch)
                (apply (lambda (first t id cmd events)
                         (journal-append! db (- first 1) t id cmd events)) batch))
              history)
            (summary (simulate-execution f scenario restore seed adjust)))))
      (lambda () (close-journal! db))))

  ;; Called under the production writer. Only take one immutable journal
  ;; prefix and its matching projection. The returned computation captures
  ;; neither a database actor nor an engine or live device port.
  (define (prepare-forecast f db windows seed revision request)
    (define (ref obj key) (json:ref obj key #f))
    (define enabled? (ref request 'calibrated))
    (define baseline (json:ref request 'scenario "(scenario)"))
    (define candidate (json:ref request 'candidate baseline))
    (require! (and (factory? f) (factory-execution f)) "预测需要含 execution 的工厂模型")
    (require! (and (eqv? revision (ref request 'expected))
                   (eqv? (get seed 'seq) (json:ref request 'seq (get seed 'seq))))
              "生产版本或流水已变化，请刷新后预测")
    (require! (and (boolean? enabled?) (string? baseline) (string? candidate)) "无效预测参数")
    (detached f windows (journal-history db) seed revision baseline candidate enabled?))

  ;; Executed by the requesting HTTP process after the writer has returned.
  (define (detached f windows history seed revision baseline candidate enabled?)
    (define (ref obj key) (json:ref obj key #f))
    (lambda ()
      (let-values ([(report adjust) (calibration (observations seed history) enabled?)])
        (let* ([a (branch f windows history seed baseline adjust)]
               [b (branch f windows history seed candidate adjust)]
               [same? (equal? (ref a 'demand) (ref b 'demand))])
          (json:make-object [ok #t] [revision revision] [from_seq (get seed 'seq)]
            [from_time_ms (get seed 'time)] [baseline a] [candidate b] [calibration report]
            [gain_ms (and same? (ref a 'fulfilled) (ref b 'fulfilled)
                          (- (ref a 'elapsed_ms) (ref b 'elapsed_ms)))]))))))
