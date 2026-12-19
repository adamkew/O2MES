(import (chezscheme) (swish mat) (mes model) (mes plan) (mes domain))

(define (check label actual expected)
  (unless (equal? actual expected)
    (error 'plan-test "unexpected value" label actual expected)))

;; A forward reference, two different "inspect" steps and just one QA pool.
(define source
  '(plant "车间" 3
     (route "A" (step "turn" "CNC" 10) (step "inspect" "QA" 6))
     (route "B" (step "inspect" "QA" 3))
     (resource "CNC" 1) (resource "QA" 1)))

(mat resolved-identities (transform)
  (define model (compile-model source))
  (define original (model->datum model))
  (define plan (model->plan model))
  (define start (plan-entry plan "A"))
  (define qa-a (operation-next start))
  (define qa-b (plan-entry plan "B"))
  (check 'source-unchanged (model->datum model) original)
  (check 'missing (plan-entry plan "X") #f)
  (check 'invalid (plan-entry plan 7) #f)
  (check 'distinct (eq? qa-a qa-b) #f)
  (check 'shared-resource (eq? (operation-resource qa-a) (operation-resource qa-b)) #t))

;; Walk target edges in parallel with the source. Check every trace link,
;; including termination and the identity of the resolved resource.
(define (check-plan m)
  (let ([p (model->plan m)])
    (for-each
      (lambda (r)
        (let loop ([steps (route-steps r)] [op (plan-entry p (route-id r))])
          (if (null? steps)
              (check 'terminal op #f)
              (let ([step (car steps)])
                (check 'route (operation-route op) (route-id r))
                (check 'step (eq? (operation-step op) step) #t)
                (check 'resource (eq? (operation-resource op)
                                      (model-resource m (step-resource step))) #t)
                (loop (cdr steps) (operation-next op))))))
      (model-routes m))))

(mat linear-trace-links (transform)
  (for-each check-plan (list (compile-model source) (read-model "examples/plant.scm")
                             (read-model "examples/studio.scm"))))

;; A is already turning when B takes QA. Finishing A cannot bypass B.
(define (execute input)
  (let loop ([state initial-state]
             [commands '((release "1" "A") (release "2" "B")
                         (complete "1" 2) (complete "2" 4) (complete "1" 7))]
             [batches '()])
    (if (null? commands)
        (begin
          (check 'finished (map order-phase (state-orders state)) '(done done))
          (reverse batches))
        (let-values ([(next events) (transition input state (state-seq state) (car commands))])
          (loop next (cdr commands) (cons events batches))))))

(define expected
  '(((released "1" "A") (dispatched "1" 2 "turn" "CNC" 10))
    ((released "2" "B") (dispatched "2" 4 "inspect" "QA" 3))
    ((completed "1" 2 "turn"))
    ((completed "2" 4 "inspect") (dispatched "1" 7 "inspect" "QA" 6))
    ((completed "1" 7 "inspect"))))

(mat execute-compiled-plan (transform)
  (define model (compile-model source))
  (define plan (model->plan model))
  (check 'execution-plan (execute plan) expected)
  (check 'reuse-plan (execute plan) expected)
  (assert (guard (e [(domain-error? e) #t]) (execute model) #f)))

(mat review-cycle-trace (transform)
  ;; Both explicit and inferred edges preserve the identity of the source.
  (let* ([m (read-model "examples/review.scm")] [p (model->plan m)]
         [start (plan-entry p "轴件")] [qa (operation-next start)]
         [edge (operation-edge qa "fail")] [review (edge-target edge)]
         [retry (operation-edge review "返修")])
    (assert (= 3 (length (plan-nodes p "轴件"))))
    (assert (eq? (car (route-flows (model-route m "轴件"))) (edge-source edge)))
    (assert (not (edge-source (operation-edge start "complete"))))
    (assert (equal? (operation-id review) "质量复核"))
    (assert (not (operation-resource review)))
    (assert (eq? start (edge-target retry)))
    (assert (= 1 (edge-limit retry)))
    (assert (eq? 'scrapped (edge-target (operation-edge review "报废"))))))

(mat reject-unreachable-trapped-or-automatic-cycles (transform)
  (for-each
    (lambda (declarations)
      (assert
        (guard (e [(and (who-condition? e) (eq? (condition-who e) 'model->plan)) #t])
          (model->plan
            (compile-model
              `(plant "产线" 1 (resource "设备" 1)
                 (route "路线" (step "加工" "设备" 1) ,@declarations))))
          #f)))
    '(((state "孤立"))
      ((state "停留") (flow "加工" "fail" "停留") (flow "停留" "未知" "停留"))
      ((flow "加工" "complete" "加工"))
      ((step "跳过" "设备" 1) (flow "加工" "complete" "@done")))))
