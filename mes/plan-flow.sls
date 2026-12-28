;; Isolated fulfillment from a saved APS work order and an independent set
;; of recorded inputs. There is deliberately no route to a production writer.
(library (mes plan-flow)
  (export init-plan-flow! exercise-plan! plan-exercises exercise-evidence)
  (import (chezscheme) (swish db) (swish json) (only (swish erlang) match)
          (mes protocol) (mes calendar) (mes workbench) (mes planning)
          (only (mes metamodel) valid-id?) (only (mes projects) field scenario-by-id)
          (only (mes factory model) fulfillment-policy))

  (define (init-plan-flow! db)
    (transaction db
      (execute "CREATE TABLE IF NOT EXISTS plan_exercises(
        project TEXT NOT NULL, ticket TEXT NOT NULL, run TEXT NOT NULL,
        scene TEXT NOT NULL, inputs TEXT NOT NULL, evidence TEXT NOT NULL,
        PRIMARY KEY(project,run))")))
  (define (check condition message) (unless condition (error 'plan-flow message)))
  (define (plan-exercises db project obj)
    (json:make-object [ok #t] [runs
      (map (lambda (v) (match v [#(,run ,scene) (json:make-object [run run] [scene scene])]))
           (transaction db (execute "SELECT run,scene FROM plan_exercises WHERE project=? AND ticket=? ORDER BY rowid DESC"
                             (field project 'id) (field obj 'ticket))))]))
  (define (exercise-evidence db project obj)
    (match (transaction db (execute "SELECT evidence FROM plan_exercises WHERE project=? AND ticket=? AND run=?"
                              (field project 'id) (field obj 'ticket) (field obj 'run)))
      [(#(,text)) (parse-json text)]
      [,_ (json-error "未查到该项目和方案下的隔离运行，请核对原编号。")]))

  (define (job-command j)
    (cons 'schedule-job (map (lambda (k) (field j k)) '(schedule id part unit qty priority earliest due recipe))))
  (define (prepare-inputs entries jobs)
    ;; A scene supplies observations (including independent staff decisions),
    ;; not demand or scheduling authority. Bind each intake slot exactly once.
    (define seen (make-hashtable string-hash string=?))
    (define (bind e)
      (define cmd (caddr e))
      (case (car cmd)
        [(order makeup-job resize-job reprioritize-job cancel-job)
         (error 'plan-flow "场景另含下单或改动需求的命令，不能覆盖原工单。")]
        [(schedule-job)
         (let* ([id (caddr cmd)] [job (find (lambda (j) (equal? id (field j 'id))) jobs)]
                [actual (and job (job-command job))])
           (check (and job (= (length cmd) 10) (not (hashtable-contains? seen id))
                       (equal? (list-head actual 6) (list-head cmd 6))
                       (equal? (list-ref actual 9) (list-ref cmd 9)))
                  "场景工单重复或计划号、工单、产品、单位、数量、主工艺不匹配。")
           (hashtable-set! seen id #t)
           (list 'at (car e) (cadr e) actual))]
        [else (cons 'at e)]))
    (let ([items (map bind entries)])
      (check (= (hashtable-size seen) (length jobs)) "场景未覆盖全部工单，不能只验证部分需求。")
      (parameterize ([print-level #f] [print-length #f] [print-unicode #t] [print-graph #f])
        (format "~s" (cons 'scenario items)))))

  (define (project-job j events actuals)
    (define id (field j 'id))
    (define job (find (lambda (x) (equal? id (field x 'id))) actuals))
    (define proof
      (filter (lambda (entry)
                (let ([e (field entry 'event)])
                  (cond [(equal? (car e) "job-scheduled") (equal? (caddr e) id)]
                        [(member (car e) '("job-authorized" "job-released" "job-reconciled")) (equal? (cadr e) id)]
                        [else #f]))) events))
    (define flow (and job (field job 'fulfillment)))
    (define closures (and flow (field flow 'reconciliations)))
    (define received (and flow (apply + (map (lambda (r) (field r 'qty)) (field flow 'receipts)))))
    (check (and flow (pair? proof) (equal? (field (car proof) 'event) (cons "job-scheduled" (cdr (job-command j))))
                (equal? (job-command j) (job-command job))) "内核记录与计划工单不一致。")
    (json:make-object [job job] [milestones proof] [received received]
      [closed (and (= (length closures) 1) (= received (field j 'qty) (field (car closures) 'received))
                   (equal? (field job 'phase) "completed")
                   (exists (lambda (v) (let ([e (field v 'event)])
                     (and (equal? (car e) "job-reconciled") (equal? (list-ref e 3) (field (car closures) 'reference))))) proof))]))

  (define (exercise-plan! db project obj)
    (define pid (field project 'id))
    (define ticket (field obj 'ticket))
    (define scene (field obj 'scene))
    (define run (field obj 'run))
    (define baseline (plan-load db project ticket))
    (check (and (= 3 (json:size obj)) (for-all valid-id? (list ticket scene run))) "请提供方案、场景和本次隔离运行编号。")
    (check (field baseline 'ok) "方案不存在，请先核对已接收的 APS 原单。")
    (let* ([input (field baseline 'input)] [jobs (field input 'jobs)] [generation (field input 'generation)]
           [case-input (scenario-by-id (field project 'cases) scene)] [source (field project 'source)])
      (check (json:ref input 'aps #f) "需要已保存的 APS 来源和原修订。")
      (check (and (zero? (field baseline 'pending)) (null? (field input 'windows)))
             "存在待核项或详细排程约束；不能忽略窗口执行试算。")
      (check (and (eqv? generation (field project 'generation))
                  (equal? (transaction db (execute "SELECT source FROM plan_snapshots WHERE project=? AND ticket=?" pid ticket))
                          (list (vector source)))) "原工程已变化，请保留原记录并重新核对依据。")
      (let* ([f (project-model source)]
             [script (prepare-inputs (read-scenario-port (open-input-string (field case-input 'scenario)) 'plan-flow) jobs)])
        (check (fulfillment-policy f) "此制造定义没有启用入库对账协议。")
        (check (equal? (render-json (field (plan-review project input) 'manifest)) (render-json (field baseline 'manifest)))
               "工程契约已变化，原方案不可重用。")
        (let* ([trial (project-preview run ":memory:" f script #f)] [status (field trial 'status)]
               [actuals (field (field status 'operations) 'jobs)]
               [results (map (lambda (j) (project-job j (field trial 'events) actuals)) jobs)]
               [report (json:make-object [ok #t] [kind "isolated-fulfillment"] [run run] [scene scene]
                        [scene_title (field case-input 'title)] [input input] [manifest (field baseline 'manifest)]
                        [time_ms (field status 'time_ms)] [seq (field status 'seq)] [results results])])
          (check (= (length actuals) (length jobs)) "试算含计划之外的工单，未作为本次证据。")
          (transaction db
            (check (equal? (execute "SELECT generation FROM projects WHERE id=?" pid) (list (vector generation)))
                   "运行期间工程变更，结果未存入方案。")
            (check (null? (execute "SELECT 1 FROM plan_exercises WHERE project=? AND run=?" pid run))
                   "运行编号已使用，请查阅已有证据。")
            (execute "INSERT INTO plan_exercises(project,ticket,run,scene,inputs,evidence) VALUES(?,?,?,?,?,?)"
                     pid ticket run scene script (render-json report)))
          report))))
)
