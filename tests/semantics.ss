#!chezscheme
(import (chezscheme) (mes model) (mes plan) (mes domain))

(define (check label actual expected)
  (unless (equal? actual expected)
    (error 'semantics "unexpected result" label actual expected)))

;; Replay the same external reports with only the machining capacity changed.
(define (experiment capacity)
  (define model
    (compile-model
      `(plant "加工与检验" 1
         (resource "CNC" ,capacity)
         (resource "QA" 1)
         (route "shaft" (step "turn" "CNC" 10) (step "inspect" "QA" 5)))))
  (define plan (model->plan model))
  (define state initial-state)
  (define (order id) (state-order state id))
  (define (token id) (order-token (order id)))
  (define (status id)
    (let ([o (order id)])
      (list (order-phase o) (and (order-step o) (step-id (order-step o))))))
  (define (submit at command)
    (let-values ([(next events) (transition plan state at command)])
      (set! state next)
      (map cadr (filter (lambda (event) (eq? (car event) 'dispatched)) events))))

  (check 'first-dispatch (submit 0 '(release "A" "shaft")) '("A"))
  (check 'second-dispatch (submit 0 '(release "B" "shaft"))
         (if (= capacity 1) '() '("B")))
  (let ([old (token "A")] [initial-b (status "B")])
    (check 'capacity initial-b (if (= capacity 1) '(waiting "turn") '(running "turn")))
    (check 'release-capacity (submit 2 `(fail "A" ,old "刀具磨损"))
           (if (= capacity 1) '("B") '()))
    (check 'hold (status "A") '(held "turn"))
    (check 'retry-dispatch (submit 3 '(retry "A")) (if (= capacity 1) '() '("A")))
    (let ([retry-a (status "A")])
      (check 'retry retry-a (if (= capacity 1) '(waiting "turn") '(running "turn")))
      (submit 12 `(complete "B" ,(token "B")))
      (check 'resume (status "A") '(running "turn"))
      (check 'new-token (equal? (token "A") old) #f)
      (let ([before (state-seq state)])
        (for-each
          (lambda (cmd)
            (check 'stale-report
                   (guard (e [(domain-error? e) 'rejected]) (submit 13 cmd))
                   'rejected)
            (check 'no-event (state-seq state) before))
          `((complete "A" ,old) (fail "A" ,old "迟到的失败回执"))))
      (printf "CNC 容量 ~a，B 投放后 ~a，A 重试后 ~a，旧回执已拒绝。~n"
              capacity (car initial-b) (car retry-a))))

  ;; QA is shared even when both orders can use CNC at once.
  (submit 22 `(complete "A" ,(token "A")))
  (check 'qa-queue (status "A") '(waiting "inspect"))
  (check 'qa-transfer (submit 23 `(fail "B" ,(token "B") "尺寸超差")) '("A"))
  (submit 24 '(scrap "B"))
  (submit 28 `(complete "A" ,(token "A")))
  (check 'done (status "A") '(done #f))
  (check 'scrapped (status "B") '(scrapped "inspect"))
  (check 'trace (order-failure (order "B")) "尺寸超差")
  (check 'end-times (map (lambda (id) (order-ended (order id))) '("A" "B")) '(28 24)))

(for-each experiment '(1 2))
(display "两组均为 A 完工，B 报废并保留检验工序和失败原因。\n")
