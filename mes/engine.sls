(library (mes engine)
  (export replay-kernel replay-live-prefix replay-shadow-batches replay-journal restore-kernel restore-engine engine-state engine-recovered-seq checkpoint! submit! receipt-duplicate? receipt-first
          receipt-last receipt-time receipt-dispatches)
  (import (chezscheme) (mes model) (mes plan) (mes domain) (mes journal))

  ;; One writer owns an engine. The caller provides a clock and a device port.
  (define-record-type (engine new-engine mes-engine?)
    (fields advance sequence db clock device seen context recovered-seq (mutable state)))
  (define-record-type receipt
    (fields duplicate? first last time dispatches))

  (define (validate-id id)
    (unless (valid-id? id) (reject-command "invalid request id")))

  (define (check-observation id command)
    (unless (and (list? command) (= 3 (length command)) (eq? 'observe (car command))
                 (equal? id (cadr command)) (string? (caddr command)))
      (reject-command "expected an observation bound to this request id" id)))

  ;; The journal cursor, dispatch tokens and checkpoint all depend on the
  ;; same sequence. A mismatch on the final command has no next batch to
  ;; expose it, so check on both paths before publishing anything.
  (define (check-batch first last events)
    (unless (and (pair? events) (eqv? last (+ first (length events) -1)))
      (error 'engine "projection and event count diverged at sequence" first)))

  ;; Both recovery and playback observe only verified, complete batches.
  ;; Replaying never invokes the device port or appends any new events.
  (define (replay-journal model db mode observe)
    (let ([plan (model->plan model)])
      (replay-kernel (model->datum (plan-source plan)) initial-state state-seq
        (lambda (s t cmd) (transition plan s t cmd)) db mode observe)))

  (define (replay-kernel datum initial sequence advance db mode observe)
    (check-journal! db datum mode)
    ((if (eq? mode 'shadow) replay-shadow-batches recover-batches)
     initial sequence advance observe (journal-history db)))

  (define (replay-live-prefix datum initial sequence advance db through)
    (check-journal! db datum 'live)
    (let ([batches (journal-prefix db through)])
      (values (recover-batches initial sequence advance (lambda args (void)) batches) batches)))

  (define (replay-shadow-batches initial sequence advance observe batches)
    (recover-batches initial sequence advance
      (lambda (s first time id cmd events)
        (check-observation id cmd)
        (observe s first time id cmd events))
      batches))

  (define (recover-batches initial sequence advance observe batches)
    (define (recover state batch)
      (apply
        (lambda (first time id command events)
          (validate-id id)
          (let-values ([(next expected) (advance state time command)])
            (unless (and (= first (+ 1 (sequence state))) (equal? events expected))
              (error 'restore-engine "events diverged from model at sequence" first))
            (check-batch first (sequence next) events)
            (observe next first time id command events)
            next))
        batch))
    (fold-left recover initial batches))

  (define (restore-engine model db mode clock device)
    (let ([plan (model->plan model)])
      (restore-kernel (model->datum (plan-source plan)) initial-state state-seq
        (lambda (s t cmd) (transition plan s t cmd)) db mode clock device)))

  ;; The factory and the original single-route plan share replay, CAS,
  ;; request deduplication and post-commit dispatch semantics.
  (define (restore-kernel datum initial sequence advance db mode clock device . options)
    (define (accepts? proc count)
      (and (procedure? proc) (bitwise-bit-set? (procedure-arity-mask proc) count)))
    (define context
      (and clock device (eq? mode 'live) (eq? 'factory (car datum))
           (if (null? options) "" (car options))))
    (define seen (and (not context) (make-hashtable string-hash string=?)))
    (define (remember state first time id command events)
      (hashtable-set! seen id (list command first (sequence state) time)))
    ;; A broken device signature would otherwise be detected only after
    ;; committing and consuming the request ID. #f/#f denotes an audit.
    (unless (or (and (not clock) (not device))
                (and (accepts? clock 0)
                     (if (eq? mode 'shadow)
                         (and (not device) (eq? (car datum) 'shadow))
                         (accepts? device 2))))
      (error 'restore-kernel "invalid engine ports (shadow forbids a device port)"))
    (unless (or (null? options) (and (null? (cdr options)) (string? (car options))))
      (error 'restore-kernel "expected an optional release context string"))
    (if context
        (begin
          (check-journal! db datum mode)
          (let* ([recovery (journal-recovery db context)]
                 [start (or (car recovery) initial)])
            (new-engine advance sequence db clock device #f context (sequence start)
              (recover-batches start sequence advance (lambda _ (void)) (cdr recovery)))))
        ;; CLI replay and release audit pass #f ports. Always re-derive each
        ;; decision from the model, even when the live writer cached a state.
        (new-engine advance sequence db clock device seen #f 0
          (replay-kernel datum initial sequence advance db mode remember))))

  (define (checkpoint! engine)
    (let* ([state (engine-state engine)] [seq ((engine-sequence engine) state)])
      (unless (and (engine-context engine) (positive? seq))
        (error 'checkpoint! "requires a live factory writer with committed events"))
      (journal-checkpoint! (engine-db engine) seq state (engine-context engine))))

  ;; Never checkpoint inside a command. If a batch crosses a 256-event
  ;; boundary, store its final state in the same transaction as its events.
  (define (snapshot-due? engine before after)
    (and (engine-context engine) (< (div before 256) (div after 256))))

  (define (submit! engine request-id input)
    (unless (engine-clock engine) (reject-command "cannot submit to a replay engine"))
    (validate-id request-id)
    (unless (engine-device engine) (check-observation request-id input))
    (unless (list? input) (reject-command "invalid command"))
    (let* ([id (string->immutable-string request-id)]
           [command (map (lambda (v) (if (string? v) (string->immutable-string v) v)) input)]
           [seen (engine-seen engine)]
           [prior (if seen (hashtable-ref seen id #f)
                      (journal-request (engine-db engine) id
                        ((engine-sequence engine) (engine-state engine))))])
      (cond
        [prior
         (unless (equal? command (car prior))
           (reject-command "request id reused for a different command" id))
         (make-receipt #t (cadr prior) (caddr prior) (cadddr prior) '())]
        [else
         (let* ([sequence (engine-sequence engine)] [s (engine-state engine)] [time ((engine-clock engine))]
                [first (+ 1 (sequence s))])
           (let-values ([(next events) ((engine-advance engine) s time command)])
             (check-batch first (sequence next) events)
             ;; Live dispatches are exposed only after SQLite commits.
             (journal-append/checkpoint! (engine-db engine) (sequence s) time id command events
               (and (snapshot-due? engine (sequence s) (sequence next)) next) (engine-context engine))
             (engine-state-set! engine next)
             (when seen (hashtable-set! seen id (list command first (sequence next) time)))
             (let ([actions (filter (lambda (e) (eq? (car e) 'dispatched)) events)])
               (make-receipt #f first (sequence next) time
                             (if (engine-device engine) ((engine-device engine) time actions) '())))))])))
)
