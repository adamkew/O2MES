(library (mes analysis)
  (export run-scenario playback experiment first-change)
  (import (chezscheme) (swish json) (mes model) (mes domain) (mes journal)
          (mes engine) (mes calendar) (mes representation) (mes protocol) (mes simulation))

  ;; Project the event log, timeline and final snapshot from one audited read.
  (define (playback id db m scenario mode)
    (define frames '())
    (define events '())
    (define previous initial-state)
    (define (record state first time request command batch)
      (let* ([id (cadr command)] [prior (state-order previous id)]
             [after (state-order state id)] [frame (frame-info state batch)])
        (when (memq (car command) '(complete fail signal))
          (json:set! frame 'decision
            (json:make-object [order id] [route (order-route prior)]
              [from (order-node prior)]
              [event (if (eq? 'signal (car command)) (cadddr command) (symbol->string (car command)))]
              [phase (symbol->string (order-phase after))]
              [to (case (order-phase after)
                    [(done) "@done"] [(held) "@held"] [(scrapped) "@scrap"]
                    [else (order-node after)])])))
        (set! previous state)
        (set! frames (cons frame frames)))
      (do ([seq first (+ seq 1)] [rows batch (cdr rows)]) [(null? rows)]
        (set! events (cons (event-info (list seq time request (car rows))) events))))
    (let ([state (replay-journal m db mode record)])
      (json:extend-object (compiled m)
        [id id] [scenario scenario] [events (reverse events)] [frames (reverse frames)]
        [status (snapshot m state mode)])))

  (define (run-scenario id path m scenario replay?)
    (unless (string? scenario) (error 'studio "expected scenario text"))
    (let* ([script (and (not replay?) (read-scenario-port (open-input-string scenario) 'scenario))]
           [open (if replay? open-existing-journal open-journal)]
           [db (open path (model->datum m) 'simulation)])
      (dynamic-wind void
        (lambda ()
          (unless replay? (simulate! m db script))
          (playback id db m scenario 'simulation))
        (lambda () (close-journal! db)))))

  (define (get obj key) (json:ref obj key #f))

  ;; An independent check on the emitted stream. Even a deterministic
  ;; dispatcher bug must not authorize overbooking or a dispatch on stop.
  (define (audit-capacity run)
    (define slots (make-eqv-hashtable))
    (define loads (make-hashtable string-hash string=?))
    (define blocked '())
    (define (init r)
      (let ([id (get r 'id)])
        (hashtable-set! loads id
          (json:make-object [resource id] [capacity (get r 'capacity)] [busy 0] [peak 0]))))
    (define (check rec)
      (let* ([event (get rec 'event)] [id (cadr event)])
        (case (string->symbol (car event))
          [(blocked) (set! blocked (cons id blocked))]
          [(unblocked) (set! blocked (remove id blocked))]
          [(dispatched)
           (let* ([res (list-ref event 4)] [row (hashtable-ref loads res #f)]
                  [n (+ 1 (get row 'busy))])
             (when (or (member res blocked) (> n (get row 'capacity)))
               (error 'validate "资源冲突" res (get rec 'seq)))
             (hashtable-set! slots (caddr event) row)
             (json:set! row 'busy n)
             (json:set! row 'peak (max n (get row 'peak))))]
          [(completed failed)
           (let ([row (hashtable-ref slots (caddr event) #f)])
             (unless row (error 'validate "缺少对应派工" (get rec 'seq)))
             (json:set! row 'busy (- (get row 'busy) 1))
             (hashtable-delete! slots (caddr event)))])))
    (let ([resources (get (get run 'model) 'resources)])
      (for-each init resources)
      (for-each check (get run 'events))
      (map (lambda (r) (hashtable-ref loads (get r 'id) #f)) resources)))

  ;; An order that waits across a batch boundary represents real contention
  ;; or an explicit stop. Count each wait once, including zero-ms episodes.
  (define (report run)
    (define status (get run 'status))
    (define waits '())
    (define pending (make-hashtable string-hash string=?))
    (define (observe frame)
      (define time (get frame 'time_ms))
      (for-each
        (lambda (order)
          (let* ([id (get order 'id)] [phase (get order 'phase)] [res (get order 'resource)]
                 [old (hashtable-ref pending id #f)])
            (when old
              (json:set! old 'until_ms time)
              (hashtable-delete! pending id))
            (when (equal? phase "waiting")
              (let ([w (json:make-object [order id] [resource res] [time_ms time] [until_ms 'null]
                         [cause (if (member res (get frame 'blocked)) "blocked" "capacity")])])
                (hashtable-set! pending id w)
                (set! waits (cons w waits))))))
        (get frame 'orders)))
    (define (count-phase name)
      (length (filter (lambda (o) (equal? name (get o 'phase))) (get status 'orders))))
    (for-each observe (get run 'frames))
    (let ([done (count-phase "done")] [scrapped (count-phase "scrapped")]
          [n (length (get status 'orders))])
      (json:make-object [version (get status 'version)] [time_ms (get status 'time_ms)]
        [seq (get status 'seq)] [settled (get status 'settled)]
        [done done] [scrapped scrapped] [open (- n done scrapped)]
        [resources (audit-capacity run)]
        [blocked (get status 'blocked)] [waits (reverse waits)]
        [publishable (and (positive? done) (get status 'settled) (null? (get status 'blocked)))])))

  ;; Compare ordered event payloads AND time/causation. A state-only branch
  ;; can differ without changing the emitted command event, so check the
  ;; projections at the end of each atomic batch as well.
  (define (first-change a b)
    (let loop ([as a] [bs b])
      (cond [(and (null? as) (null? bs)) 'null]
            [(and (pair? as) (pair? bs) (equal? (render-json (car as)) (render-json (car bs))))
             (loop (cdr as) (cdr bs))]
            [else (json:make-object [before (if (pair? as) (car as) 'null)]
                                    [after (if (pair? bs) (car bs) 'null)])])))
  (define (experiment m scenario baseline)
    (define (simulate model) (run-scenario "" ":memory:" model scenario #f))
    (let* ([run (simulate m)] [summary (report run)])
      (if baseline
          (let ([base (simulate baseline)])
            (json:make-object [ok #t] [candidate summary] [baseline (report base)]
              [first_event (first-change (get base 'events) (get run 'events))]
              [first_frame (first-change (get base 'frames) (get run 'frames))]))
          (json:make-object [ok #t] [candidate summary])))))
