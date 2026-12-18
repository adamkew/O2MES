;; Shared manual transition contract. Target and ticket identify one actual
;; visit to a stage. An earlier visit to the same step cannot be approved.
(library (mes behavior)
  (export task task-target task-ticket task-stage task-actions task-info
          accepts-signal? decision-actions take-edge)
  (import (chezscheme) (swish json))
  (define-record-type (pending task pending?)
    (fields target ticket stage actions))
  (define task-target pending-target)
  (define task-ticket pending-ticket)
  (define task-stage pending-stage)
  (define task-actions pending-actions)
  (define (task-info t)
    (json:make-object [target (task-target t)] [stage (task-stage t)]
      [ticket (task-ticket t)] [actions (task-actions t)]))
  (define (accepts-signal? t target ticket action)
    (and t (equal? target (task-target t)) (eqv? ticket (task-ticket t))
         (member action (task-actions t)) #t))
  (define (decision-actions passed? first? retries)
    (cond [passed? '("accept")] [first? '("reject")]
          [(positive? retries) '("rework" "scrap")] [else '("scrap")]))
  ;; Counts are instance-local. An unbounded edge needs no storage.
  (define (take-edge key limit counts)
    (let* ([prior (assoc key counts)] [n (if prior (cdr prior) 0)])
      (cond [(zero? limit) counts] [(>= n limit) #f]
            [else (cons (cons key (+ n 1)) (remq prior counts))]))))
