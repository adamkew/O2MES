;; Unit admission is owned by the native WIP, not by a transient dispatch
;; token. A failed transaction drops the whole persistent state and its outbox.
(library (mes factory unit-runtime)
  (export unit-full? enter-unit assign-unit exit-unit verify-unit-wip! unit-visit)
  (import (chezscheme) (mes factory model) (mes factory flow))

  (define (unit-visit lot) (cond [(assq 'manufacturing-visit lot) => cdr] [else #f]))
  (define (unit-full? s lot op)
    (define u (operation-unit op))
    (and u (not (unit-visit lot))
         (>= (total (map (lambda (l)
                    (let ([v (unit-visit l)])
                      (if (and v (equal? (get v 'instance) (get u 'instance))) 1 0))) (get s 'lots)))
             (get u 'wipLimit))
         (get u 'instance)))
  (define (enter-unit s lot op)
    (define u (operation-unit op))
    (define v (unit-visit lot))
    (cond
      [v (require! (and u (equal? (get v 'call) (get u 'call))) "制造单元执行越界" (get lot 'id)) s]
      [(not u) s]
      [else
       (require! (and (= 1 (get u 'ordinal) (get lot 'qty)) (not (unit-full? s lot op)))
                 "制造单元必须从入口按在制上限准入" (get u 'call))
       (let* ([id (+ 1 (get s 'seq))] [release (cond [(assq 'release s) => cdr] [else 0])]
              [visit (row 'id id 'call (get u 'call) 'instance (get u 'instance) 'release release 'entered_ms (get s 'time))])
         (emit (change s 'lots (put lot 'manufacturing-visit visit))
               'unit-entered (get lot 'id) id (get lot 'order) (get lot 'recipe) (get u 'call)
               (get u 'instance) (get u 'definition) (get u 'revision) release))]))
  (define (assign-unit s lot op token machine)
    (define u (operation-unit op))
    (if (not u) s
        (let ([v (unit-visit (lot-of s (get lot 'id)))])
          (require! (and v (equal? (get v 'call) (get u 'call)) (equal? machine (get u 'asset)))
                    "派工与单元、指定设备不符" token)
          (emit s 'unit-assigned (get lot 'id) (get v 'id) token (get u 'stage) (operation-name op) machine))))
  ;; Return the unmarked lot for subsequent steps, reusing all native evidence.
  (define (exit-unit s lot op outcome)
    (define v (unit-visit lot))
    (define u (operation-unit op))
    (cond
      [(not v) (values s lot)]
      [(and (equal? outcome "passed") (< (get u 'ordinal) (get u 'count))) (values s lot)]
      [else
       (let ([clean (remq (assq 'manufacturing-visit lot) lot)])
         (values (emit (change s 'lots clean) 'unit-exited (get lot 'id) (get v 'id) outcome
                       (if (equal? outcome "passed") (get u 'output) "-") (get lot 'qty)) clean))]))
  (define (verify-unit-wip! f s)
    (define taken (make-hashtable string-hash string=?))
    (for-each
      (lambda (lot)
        (let* ([v (unit-visit lot)] [u (operation-unit (op-of f lot))])
          (cond
            [v (let* ([id (get v 'instance)] [n (+ 1 (hashtable-ref taken id 0))])
                 (require! (and u (equal? id (get u 'instance)) (equal? (get v 'call) (get u 'call))
                                (= 1 (get lot 'qty)) (<= n (get u 'wipLimit))) "制造单元占用或执行范围不符" id)
                 (hashtable-set! taken id n))]
            [(and u (not (eq? (get lot 'phase) 'awaiting-stock)))
             (require! (and (= 1 (get u 'ordinal)) (not (eq? (get lot 'phase) 'running)))
                       "未获准从制造单元中段进入" (get lot 'id))]))) (get s 'lots))))
