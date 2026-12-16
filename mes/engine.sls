(library (mes engine)
  (export replay-journal restore-engine engine-state submit! receipt-duplicate? receipt-first
          receipt-last receipt-time receipt-dispatches)
  (import (chezscheme) (mes model) (mes plan) (mes domain) (mes journal))

  ;; One writer owns an engine. The caller provides a clock and a device port.
  (define-record-type (engine new-engine mes-engine?)
    (fields plan db clock device seen (mutable state)))
  (define-record-type receipt
    (fields duplicate? first last time dispatches))

  (define (validate-id id)
    (unless (valid-id? id) (reject-command "invalid request id")))

  ;; Both recovery and playback observe only verified, complete batches.
  ;; Replaying never invokes the device port or appends any new events.
  (define (replay-journal model db mode observe)
    (replay-plan (model->plan model) db mode observe))

  (define (replay-plan plan db mode observe)
    (define (recover state batch)
      (apply
        (lambda (first time id command events)
          (validate-id id)
          (let-values ([(next expected) (transition plan state time command)])
            (unless (and (= first (+ 1 (state-seq state))) (equal? events expected))
              (error 'restore-engine "events diverged from model at sequence" first))
            (observe next first time id command events)
            next))
        batch))
    (check-journal! db (model->datum (plan-source plan)) mode)
    (fold-left recover initial-state (journal-history db)))

  (define (restore-engine model db mode clock device)
    (define seen (make-hashtable string-hash string=?))
    (define (remember state first time id command events)
      (hashtable-set! seen id (list command first (state-seq state) time)))
    (let ([plan (model->plan model)])
      (new-engine plan db clock device seen (replay-plan plan db mode remember))))

  (define (submit! engine request-id input)
    (validate-id request-id)
    (unless (list? input) (reject-command "invalid command"))
    (let* ([id (string->immutable-string request-id)]
           [command (map (lambda (v) (if (string? v) (string->immutable-string v) v)) input)]
           [seen (engine-seen engine)] [prior (hashtable-ref seen id #f)])
      (cond
        [prior
         (unless (equal? command (car prior))
           (reject-command "request id reused for a different command" id))
         (make-receipt #t (cadr prior) (caddr prior) (cadddr prior) '())]
        [else
         (let* ([s (engine-state engine)] [time ((engine-clock engine))]
                [first (+ 1 (state-seq s))])
           (let-values ([(next events) (transition (engine-plan engine) s time command)])
             ;; Live dispatches are exposed only after SQLite commits.
             (journal-append! (engine-db engine) (state-seq s) time id command events)
             (engine-state-set! engine next)
             (hashtable-set! seen id (list command first (state-seq next) time))
             (let ([actions (filter (lambda (e) (eq? (car e) 'dispatched)) events)])
               (make-receipt #f first (state-seq next) time
                             ((engine-device engine) time actions)))))])))
)
