;; Project committed unit evidence only. Join by entry sequence and actual
;; dispatch token within this journal, never by timestamps or equipment names.
(library (mes factory unit-history)
  (export unit-history unit-wip-info)
  (import (chezscheme) (swish json) (mes factory model) (mes factory unit-runtime))

  (define (unit-wip-info lot obj)
    (let ([v (unit-visit lot)])
      (when v (json:set! obj 'unit_visit (json:make-object [id (get v 'id)] [instance (get v 'instance)]
                  [call (get v 'call)] [release (get v 'release)] [entered_ms (get v 'entered_ms)])))
      obj))

  (define (unit-history history model-at state)
    (define active (make-hashtable string-hash string=?))
    (define result '())
    (define expected #f)
    (define (field obj key) (json:ref obj key #f))
    (define (current lot id)
      (let ([x (hashtable-ref active lot #f)])
        (require! (and x (= id (field x 'id))) "单元凭据与当前在制不符" lot id)
        x))
    (define (observe r)
      (define seq (car r))
      (define t (cadr r))
      (define e (cadddr r))
      (when expected (require! (equal? expected e) "派工缺少对应单元凭据" expected))
      (case (car e)
        [(unit-entered)
         (let* ([lot (cadr e)] [model (model-at seq)] [call (source-entry model 'invoke-unit (list-ref e 5))]
                [instance (and call (source-entry model 'unit-instance (caddr call)))])
           (require! (and instance (not (hashtable-contains? active lot)) (= seq (caddr e))
                          (equal? (cadddr call) (list-ref e 4))
                          (equal? (list-head (cdr instance) 3) (list-head (list-tail e 6) 3)))
                     "单元准入凭据与生效模型不符" seq)
           (let ([x (json:make-object [id seq] [lot lot] [job (cadddr e)] [recipe (cadddr call)]
                      [call (cadr call)] [instance (cadr instance)] [definition (caddr instance)]
                      [revision (cadddr instance)] [model_version (factory-version model)] [release (list-ref e 9)]
                      [entered_ms t] [assignments '()] [outcome "active"])])
             (hashtable-set! active lot x)
             (set! result (cons x result))))]
        [(dispatched attached inspection-assigned)
         (let ([model (model-at seq)])
           (when (pair? (factory-unit-calls model))
             (let* ([recipe (list-ref e 10)] [op (find (lambda (x) (equal? (operation-name x) (cadddr e)))
                                                      (recipe-ops (recipe-of model recipe)))]
                    [u (operation-unit op)] [x (hashtable-ref active (cadr e) #f)])
               (when (or u x)
                 (require! (and u x (equal? (field x 'call) (get u 'call)) (equal? recipe (field x 'recipe))
                                (or (pair? (field x 'assignments)) (= 1 (get u 'ordinal)))
                                (= seq (caddr e))) "单元派工无对应准入或工艺不符" seq)
                 (set! expected (list 'unit-assigned (cadr e) (field x 'id) seq (get u 'stage) (cadddr e) (get u 'asset)))))))]
        [(unit-assigned)
         (require! expected "孤立的单元派工凭据" seq)
         (let* ([x (current (cadr e) (caddr e))]
                [a (json:make-object [seq seq] [time_ms t] [token (cadddr e)] [stage (list-ref e 4)]
                     [step (list-ref e 5)] [asset (list-ref e 6)])])
           (json:set! x 'assignments (cons a (field x 'assignments)))
           (set! expected #f))]
        [(unit-exited)
         (let* ([x (current (cadr e) (caddr e))] [outcome (cadddr e)] [attempts (field x 'assignments)]
                [model (model-at seq)] [d (source-entry model 'unit-definition (field x 'definition))])
           (require! (and (pair? attempts) (= 1 (list-ref e 5))
                          (if (equal? outcome "passed")
                              (and (equal? (field (car attempts) 'stage) (cadr (car (reverse (rows 'unit-stage (cdddr d))))))
                                   (equal? (list-ref e 4) (cadr (assq 'unit-output (cdddr d)))))
                              (and (member outcome '("scrapped" "settled")) (equal? "-" (list-ref e 4)))))
                     "单元出站结果与定义不符" seq)
           (hashtable-delete! active (cadr e))
           (json:set! x 'outcome outcome)
           (json:set! x 'exit_seq seq)
           (json:set! x 'exited_ms t)
           (when (equal? outcome "passed")
             (json:set! x 'output (list-ref e 4))
             (json:set! x 'qty (list-ref e 5))))]))
    (for-each observe history)
    (require! (not expected) "单元派工凭据不完整")
    (for-each (lambda (lot)
                (let ([v (unit-visit lot)])
                  (when v
                    (let ([x (current (get lot 'id) (get v 'id))])
                      (require! (and (pair? (field x 'assignments)) (equal? (field x 'call) (get v 'call))
                                     (equal? (field x 'job) (get lot 'order))) "单元执行身份与在制不符")
                      (hashtable-delete! active (get lot 'id)))))) (get state 'lots))
    (require! (zero? (hashtable-size active)) "单元准入缺少出站依据或在制记录")
    (for-each (lambda (x) (json:set! x 'assignments (reverse (field x 'assignments)))) result)
    (reverse result)))
