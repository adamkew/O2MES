(library (mes shadow projection)
  (export admit-projection current-step select-step start-projection finish-projection member-projection)
  (import (chezscheme) (mes factory model) (mes factory flow) (mes factory domain))

  ;; Observations choose the clock, membership and decisions. The factory
  ;; reducer owns eligibility, capacity, route movement and disposition.
  (define (prepare f state ms command)
    (let-values ([(next events) (factory-prepare f state ms command)]) next))
  (define (admit-projection f ms recipe lot qty step source ref priority)
    (prepare f (fresh f) ms
      (list 'adopt-wip lot (recipe-part recipe) (recipe-id recipe) (factory-version f)
            lot qty step source ref priority 0)))
  (define (current-step f state)
    (and state (pair? (get state 'lots)) (op-of f (car (get state 'lots)))))
  (define (select-step f state ms action reason ref)
    (let ([op (current-step f state)])
      (prepare f state ms
        (list 'step-choice (get (car (get state 'lots)) 'id) (operation-name op)
              (operation-choice-policy op) action reason ref))))

  ;; Imports are already issued, with one order per observed transfer lot.
  ;; A batch temporarily shares a resource calendar and exactly one token.
  ;; An unobserved wait or a partial match must never become a dispatch.
  (define (start-projection f states ms)
    (define lots (map (lambda (s) (car (get s 'lots))) states))
    (define local
      (if (null? (cdr states)) (car states)
          (put (fresh f) 'orders (apply append (map (lambda (s) (get s 'orders)) states))
               'lots lots 'seq (apply max (map (lambda (s) (get s 'seq)) states)))))
    (let-values ([(next events) (factory-transition f local ms '(tick))])
      (let ([runs (get next 'runs)])
        (and (= (length runs) 1)
             (equal? (sort string<? (get (car runs) 'members))
                     (sort string<? (map (lambda (x) (get x 'id)) lots)))
             next))))
  (define (finish-projection f state ms return?)
    (define run (car (get state 'runs)))
    (define qty (count-qty (get state 'lots)))
    (let ([next (prepare f state ms (list 'report (get run 'token) (if return? 0 qty) (if return? qty 0) 0))])
      ;; The plant-wide physical ledger owns a still-busy tool. Do not
      ;; propagate its representative pool slot into the lot's next step.
      (if (and (get run 'independent) (get run 'signal))
          (put next 'activity (put (get next 'activity) 'holds '())) next)))
  ;; Preserve evidence scope and each member's own route, revision and
  ;; retry counters. Receipts from other members never become its stock.
  (define (member-projection local completed id)
    (put local 'time (get completed 'time) 'seq (get completed 'seq) 'runs '()
         'orders (list (order-of completed id))
         'lots (filter (lambda (x) (equal? id (get x 'id))) (get completed 'lots))
         'stock (filter (lambda (x) (equal? id (get x 'owner))) (get completed 'stock))))
)
