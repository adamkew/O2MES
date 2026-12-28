;; Studio proposals are immutable snapshots. This module has no production
;; writer; even a successful intake trial is confined to a private journal.
(library (mes planning)
  (export init-planning! plan-list plan-load plan-review plan-save! plan-trial)
  (import (chezscheme) (swish db) (swish json) (only (swish erlang) match)
          (only (mes projects) field) (only (mes metamodel) valid-id?)
          (mes protocol) (mes workbench) (mes factory model)
          (only (mes factory organization) incoming-job)
          (only (mes factory manifest) factory-manifest))

  (define (init-planning! db)
    (transaction db
      (execute "CREATE TABLE IF NOT EXISTS plan_snapshots(
        project TEXT NOT NULL, ticket TEXT NOT NULL, title TEXT NOT NULL,
        generation INTEGER NOT NULL, source TEXT NOT NULL, proposal TEXT NOT NULL,
        PRIMARY KEY(project,ticket))")
      (execute "CREATE TABLE IF NOT EXISTS aps_receipts(
        project TEXT NOT NULL, origin TEXT NOT NULL, plan TEXT NOT NULL,
        revision TEXT NOT NULL, ticket TEXT NOT NULL,
        PRIMARY KEY(project,origin,plan,revision), UNIQUE(project,ticket))")))
  (define (plan-list db project)
    (json:make-object [ok #t] [generation (field project 'generation)]
      [plans (map (lambda (row) (match row [#(,ticket ,title ,generation)
                   (json:make-object [ticket ticket] [title title] [generation generation])]))
              (transaction db (execute "SELECT ticket,title,generation FROM plan_snapshots
                        WHERE project=? ORDER BY rowid DESC" (field project 'id))))]))
  (define (plan-load db project ticket)
    (match (transaction db (execute "SELECT proposal FROM plan_snapshots WHERE project=? AND ticket=?"
                              (field project 'id) ticket))
      [(#(,text)) (parse-json text)]
      [,_ (json-error "当前项目未查到这份方案，请核对保存结果。")]))

  (define (check test msg) (unless test (error 'planning msg)))
  (define (integer-in? x lo hi) (and (fixnum? x) (<= lo x hi)))
  (define (plan-time? t) (integer-in? t 0 9007199254740991))
  (define (unique! items key)
    (let ([seen (make-hashtable string-hash string=?)])
      (for-each (lambda (row)
        (let ([id (field row key)])
          (check (and (valid-id? id) (not (hashtable-contains? seen id))) "编号为空或重复，请核对整组输入。")
          (hashtable-set! seen id #t))) items)))
  (define (lookup rows key id) (find (lambda (r) (equal? (field r key) id)) rows))
  (define (args job)
    (map (lambda (key) (field job key)) '(id part unit qty priority earliest due recipe)))
  (define (review-job f j)
    (define schedule (field j 'schedule))
    (define part (find (lambda (p) (equal? (part-id p) (field j 'part))) (parts f)))
    (define route (find (lambda (r) (equal? (recipe-id r) (field j 'recipe))) (recipes f)))
    (define ops (factory-operations f))
    (define issue
      (cond [(not (and ops (ops-find ops 'schedules 'id schedule))) "指定作业计划未提供"]
            [(not part) "制造定义中没有指定产品"]
            [(not (equal? (part-unit part) (field j 'unit))) "需求单位与产品单位不同"]
            [(equal? (field j 'recipe) "") "尚未指定主工艺"]
            [(not (and route (equal? (recipe-part route) (part-id part)))) "指定主工艺与产品不匹配"]
            [(> (field j 'earliest) (field j 'due)) "最早投放晚于交期"]
            [(part-yield part) "固定产出件不能直接作为工单目标"]
            [(ops-find ops 'jobs 'id (field j 'id)) "工单编号与制造定义中的作业请求重复"]
            [else (incoming-job (factory-datum f) schedule (args j)) #f]))
    (json:make-object [input j] [issue issue] [label (and part (part-label part))]
      [steps (if issue '() (map operation-name (recipe-ops route)))]
      [materials (if issue '() (map (lambda (b)
         (json:make-object [part (car b)] [qty (cdr b)] [unit (part-unit (product f (car b)))])) (part-bom part)))]))

  ;; A window belongs to an exact job and route, never the first operation
  ;; with a matching display name. No inference about available capacity.
  (define (review-window f jobs w)
    (define job (lookup jobs 'id (field w 'job)))
    (define route (find (lambda (r) (equal? (recipe-id r) (field w 'recipe))) (recipes f)))
    (define op (and route (find (lambda (o) (equal? (operation-name o) (field w 'step))) (recipe-ops route))))
    (define asset (find (lambda (a) (equal? (asset-id a) (field w 'asset))) (assets f)))
    (define start (field w 'start)) (define end (field w 'end))
    (check (and (= (json:size w) 8) (for-all (lambda (k) (valid-id? (field w k))) '(job recipe step asset))
                (plan-time? start) (plan-time? end) (< start end) (boolean? (field w 'frozen))) "排程窗口字段或时间区间无效。")
    (json:make-object [input w] [issue
      (cond [(not job) "未找到指定工单"]
            [(not (and op (equal? (recipe-part route) (field job 'part))
                           (equal? (recipe-id route) (field job 'recipe)))) "工单、主工艺或工序不匹配"]
            [(not (and asset (equal? (asset-kind asset) "machine")
                       (asset-eligible? op asset (operation-machine-pool op)))) "指定设备与工序要求不匹配"]
            [(< start (field job 'earliest)) "窗口早于最早投放"]
            [(> end (field job 'due)) "窗口晚于交期"]
            [else #f])]))
  (define (review project obj f)
    (define jobs (field obj 'jobs)) (define windows (field obj 'windows))
    (define aps? (hashtable-contains? obj 'aps))
    (when aps?
      (let ([a (field obj 'aps)])
        (check (and (json:object? a) (= (json:size a) 3)
                    (for-all (lambda (k) (valid-id? (field a k))) '(origin plan revision)))
               "APS 文件须明确来源系统、原计划号和修订号。")))
    (check (and (= (json:size obj) (if aps? 7 6)) (valid-id? (field obj 'title)) (valid-id? (field obj 'ticket))
                (equal? (field project 'id) (field obj 'project))
                (eqv? (field project 'generation) (field obj 'generation)))
           "项目或制造定义代次不符，请保留输入并核对原依据。")
    (check (and (list? jobs) (<= 1 (length jobs) 50) (list? windows) (<= (length windows) 1000))
           "每份方案须有 1 至 50 张工单，最多 1000 个窗口。")
    (unique! jobs 'id) (unique! windows 'id)
    (for-each (lambda (j)
      (check (and (= (json:size j) 9) (for-all (lambda (k) (valid-id? (field j k))) '(schedule part unit))
                  (or (valid-id? (field j 'recipe)) (equal? "" (field j 'recipe)))
                  (integer-in? (field j 'qty) 1 1000000) (integer-in? (field j 'priority) 0 100)
                  (plan-time? (field j 'earliest)) (plan-time? (field j 'due))) "工单字段、数量、优先级或时间无效。")) jobs)
    (let ([rows (map (lambda (j) (review-job f j)) jobs)]
          [slots (map (lambda (w) (review-window f jobs w)) windows)])
      (json:make-object [ok #t] [input obj] [manifest (factory-manifest f)] [jobs rows] [windows slots]
        [pending (length (filter (lambda (r) (field r 'issue)) (append rows slots)))])))
  (define (plan-review project obj) (review project obj (project-model (field project 'source))))
  ;; Source identity is independent of the browser's local save ticket.
  ;; Same revision + changed payload is a conflict, never an upsert.
  (define (plan-save! db project obj)
    (define id (field project 'id))
    (define generation (field project 'generation))
    (define result (plan-review project obj))
    (define ticket (field obj 'ticket))
    (define a (json:ref obj 'aps #f))
    (define (save!)
      (check (null? (execute "SELECT 1 FROM plan_snapshots WHERE project=? AND ticket=?" id ticket))
             "方案编号已使用，请独立查阅已存方案。")
      (execute "INSERT INTO plan_snapshots(project,ticket,title,generation,source,proposal) VALUES(?,?,?,?,?,?)"
               id ticket (field obj 'title) generation (field project 'source) (render-json result))
      (when a
        (execute "INSERT INTO aps_receipts(project,origin,plan,revision,ticket) VALUES(?,?,?,?,?)"
                 id (field a 'origin) (field a 'plan) (field a 'revision) ticket))
      result)
    (transaction db
      (check (equal? (execute "SELECT generation FROM projects WHERE id=?" id) (list (vector generation)))
             "工程已变更，未保存。请保留原输入并核对。")
      (if (not a) (save!)
          (match (execute "SELECT s.proposal FROM aps_receipts a JOIN plan_snapshots s
                     ON s.project=a.project AND s.ticket=a.ticket
                     WHERE a.project=? AND a.origin=? AND a.plan=? AND a.revision=?"
                   id (field a 'origin) (field a 'plan) (field a 'revision))
            [() (save!)]
            [(#(,text))
             (let* ([original (parse-json text)] [input (field original 'input)]
                    [copy (parse-json (render-json obj))])
               (json:set! copy 'ticket (field input 'ticket))
               (check (equal? (render-json input) (render-json copy))
                      "相同 APS 来源、计划及修订的内容不同。请向来源方核对，不能覆盖原单。")
               (json:extend-object original [duplicate #t]))]))))
  (define (plan-trial project obj)
    (define f (project-model (field project 'source)))
    (define report (review project obj f))
    (define (entry j i)
      (list 'at 0 (format "intake-~a" i) (cons* 'schedule-job (field j 'schedule) (args j))))
    (check (zero? (field report 'pending)) "请先核对待处理的工单或窗口。")
    (check (null? (field obj 'windows)) "当前内核未承接 APS 约束，不能以无约束的试算代替。")
    (let* ([jobs (field obj 'jobs)]
           [script (parameterize ([print-level #f] [print-length #f] [print-graph #f] [print-unicode #t])
                     (format "~s" (cons 'scenario (map entry jobs (iota (length jobs))))))]
           [run (project-preview "" ":memory:" f script #f)]
           [events (filter (lambda (e) (equal? "job-scheduled" (car (field e 'event)))) (field run 'events))])
      (check (equal? (map (lambda (e) (cddr (field e 'event))) events) (map args jobs)) "试算回执与请求不符。")
      (json:extend-object report [intake events])))
)
