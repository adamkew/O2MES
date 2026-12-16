(library (mes engine)
  (export replay-kernel replay-journal restore-kernel restore-engine engine-state submit! receipt-duplicate? receipt-first
          receipt-last receipt-time receipt-dispatches)
  (import (chezscheme) (mes model) (mes plan) (mes domain) (mes journal))

  ;; One writer owns an engine. The caller provides a clock and a device port.
  (define-record-type (engine new-engine mes-engine?)
    (fields advance sequence db clock device seen (mutable state)))
  (define-record-type receipt
    (fields duplicate? first last time dispatches))

  (define (validate-id id)
    (unless (valid-id? id) (reject-command "invalid request id")))

  ;; Both recovery and playback observe only verified, complete batches.
  ;; Replaying never invokes the device port or appends any new events.
  (define (replay-journal model db mode observe)
    (let ([plan (model->plan model)])
      (replay-kernel (model->datum (plan-source plan)) initial-state state-seq
        (lambda (s t cmd) (transition plan s t cmd)) db mode observe)))

  (define (replay-kernel datum initial sequence advance db mode observe)
    (define (recover state batch)
      (apply
        (lambda (first time id command events)
          (validate-id id)
          (let-values ([(next expected) (advance state time command)])
            (unless (and (= first (+ 1 (sequence state))) (equal? events expected))
              (error 'restore-engine "events diverged from model at sequence" first))
            (observe next first time id command events)
            next))
        batch))
    (check-journal! db datum mode)
    (fold-left recover initial (journal-history db)))

  (define (restore-engine model db mode clock device)
    (let ([plan (model->plan model)])
      (restore-kernel (model->datum (plan-source plan)) initial-state state-seq
        (lambda (s t cmd) (transition plan s t cmd)) db mode clock device)))

  ;; The factory and the original single-route plan share replay, CAS,
  ;; request deduplication and post-commit dispatch semantics.
  (define (restore-kernel datum initial sequence advance db mode clock device)
    (define seen (make-hashtable string-hash string=?))
    (define (remember state first time id command events)
      (hashtable-set! seen id (list command first (sequence state) time)))
    (new-engine advance sequence db clock device seen
                (replay-kernel datum initial sequence advance db mode remember)))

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
         (let* ([sequence (engine-sequence engine)] [s (engine-state engine)] [time ((engine-clock engine))]
                [first (+ 1 (sequence s))])
           (let-values ([(next events) ((engine-advance engine) s time command)])
             ;; Live dispatches are exposed only after SQLite commits.
             (journal-append! (engine-db engine) (sequence s) time id command events)
             (engine-state-set! engine next)
             (hashtable-set! seen id (list command first (sequence next) time))
             (let ([actions (filter (lambda (e) (eq? (car e) 'dispatched)) events)])
               (make-receipt #f first (sequence next) time
                             ((engine-device engine) time actions)))))])))
)
