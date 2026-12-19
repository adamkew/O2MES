;; One interpreter for durable manufacturing documents. It can observe a
;; station transaction or a completed case, never fabricate either of them.
(library (mes factory documents)
  (export document-step document-status document-starts check-job-documents!)
  (import (chezscheme) (mes factory model) (mes factory app-schema) (mes factory app-rules) (mes factory flow)
          (mes factory resources) (mes factory evidence) (only (mes metamodel) valid-id?))

  (define (text? v) (and (valid-id? v) (not (equal? v "-"))))
  (define (decode f s a id args)
    (define header (app-fields a "header")) (define cols (app-fields a "line"))
    (define reconcile? (exists (lambda (e) (ops-find e 'links 'kind "consumption")) (get a 'edges)))
    (define (cell job field value)
      (define type (get field 'type))
      (define (in-job? row key) (and row (equal? job (get row key))))
      (require!
        (cond [(app-number? field) (and (fixnum? value) (<= (if (equal? type "integer") -2147483648 1) value 2147483647))]
              [(not (text? value)) #f]
              [(equal? type "text") #t]
              [(equal? type "part") (exists (lambda (p) (equal? value (part-id p))) (parts f))]
              [(equal? type "asset") (exists (lambda (p) (equal? value (asset-id p))) (assets f))]
              [(equal? type "stock") (ops-find s 'stock 'lot value)]
              [(equal? type "wip") (in-job? (ops-find s 'lots 'id value) 'order)]
              [(equal? type "serial") (in-job? (ops-find s 'units 'id value) 'order)]
              [(equal? type "case") (let ([c (ops-find s 'cases 'id value)])
                                     (and c (assq 'jobs c) (member job (get c 'jobs))))]
              [(equal? type "document") (let ([d (ops-find s 'documents 'id value)])
                                            (and (in-job? d 'job) (get d 'closed)))]
              [else #f]) "单据字段类型错误、引用不存在或不属于当前工单" (get field 'id) value)
      (put field 'value value))
    (require! (and (>= (length args) 2) (ops-find s 'orders 'id (car args)) (fixnum? (cadr args)))
              "创建单据需要已投放工单和明细行数")
    (let ([job (car args)] [n (cadr args)] [width (length cols)] [h (length header)])
      (define (cells fields values) (map (lambda (field v) (cell job field v)) fields values))
      (require! (and (if (null? cols) (zero? n) (<= 1 n 32)) (= (length args) (+ 2 h (* n width))))
                "单据字段数量不符，定义明细后须填写 1 至 32 行")
      (let ([lines (let loop ([vs (list-tail args (+ 2 h))])
                     (if (null? vs) '() (cons (row 'cells (cells cols (list-head vs width))) (loop (list-tail vs width)))))])
        (for-each (lambda (col)
                    (when (or (equal? "serial" (get col 'type)) (and reconcile? (equal? "stock" (get col 'type))))
                      (let loop ([xs lines] [seen '()])
                        (unless (null? xs)
                          (let ([v (get (ops-item (car xs) 'cells (get col 'id)) 'value)])
                            (require! (not (member v seen)) "同一明细列不能重复登记成品号或实耗来源批" v)
                            (loop (cdr xs) (cons v seen))))))) cols)
        (row 'id id 'application (get a 'id) 'title (get a 'title) 'revision (get a 'revision)
             'object (get (car (get a 'objects)) 'id) 'job job 'state (get (app-initial a) 'id)
             'prior "-" 'history '() 'header (cells header (list-head (cddr args) h)) 'lines lines))))

  (define (pending task) (map (lambda (f) (put f 'value #f)) (get task 'entries)))
  (define (context s a doc inputs)
    (rule-context a doc (get s 'documents) (get (order-of s (get doc 'job)) 'qty) (get doc 'history) inputs))
  ;; At each reachable state forget values that a future task can rewrite.
  ;; Merge by union to bound even cyclic routes by states × input count.
  (define (can-finish? s a doc state)
    (define order (order-of s (get doc 'job)))
    ;; Closing the order seals operations, consumption and receipts. A quality
    ;; case, unlike manufacturing, may still be reviewed after completion.
    (define (possible? link)
      (let ([kind (get link 'kind)])
        (cond [(equal? kind "case")
               (let ([c (find-row (get s 'cases) (get (ops-find doc 'header 'type "case") 'value))])
                 (or (not (get c 'closed)) (proof s doc link)))]
              [(get order 'closed) (proof s doc link)]
              [(equal? kind "receipt") (equal? (get order 'sku) (get link 'source))]
              [else #t])))
    (define seen (make-hashtable string-hash string=?))
    (define (add xs ys) (fold-left (lambda (xs y) (if (member y xs) xs (cons y xs))) xs ys))
    (let loop ([queue (list (list state))])
      (and (pair? queue)
        (let* ([n (caar queue)] [old (hashtable-ref seen n #f)] [unknown (add (or old '()) (cdar queue))])
          (cond [(and old (= (length old) (length unknown))) (loop (cdr queue))]
                [(final-state? (ops-item a 'states n)) #t]
                [else (hashtable-set! seen n unknown)
                      (loop (fold-left (lambda (q e)
                              (let ([fields (add unknown (pending (ops-item a 'tasks (get e 'task))))])
                                (if (and (conditions-pass? a doc e (context s a doc fields) #t)
                                         (for-all possible? (get e 'links)))
                                    (cons (cons (get e 'to) fields) q) q))) (cdr queue) (edges-from a n)))])))))
  ;; Evaluate the candidate state before committing a withdrawal or resize.
  ;; Only the model's own paths (including explicit exceptions) can close it.
  (define (check-job-documents! f s id)
    (for-each (lambda (doc)
      (when (and (not (get doc 'closed)) (equal? id (get doc 'job)))
        (let ([a (find-row (factory-apps f) (get doc 'application))])
          (require! (can-finish? s a doc (get doc 'state))
                    (string-append "工单变更将导致未结单据无法到达终态：" (get doc 'id))))))
      (get s 'documents)))
  (define (proof s doc link)
    (cond [(equal? "receipt" (get link 'kind))
           (and (equal? (get (order-of s (get doc 'job)) 'sku) (get link 'source))
                (receipt-proof doc link (get s 'app_receipts) (get (order-of s (get doc 'job)) 'qty)))]
          [(equal? "consumption" (get link 'kind)) (usage-proof doc link (get s 'usage))]
          [(equal? "case" (get link 'kind))
        (let* ([field (ops-find doc 'header 'type "case")] [c (find-row (get s 'cases) (get field 'value))])
          (and (get c 'closed) (member (get doc 'job) (get c 'jobs))
               (let ([end (ops-find c 'case_log 'stage "close")])
                 (and end (put link 'seq (get end 'seq) 'actor (get end 'actor) 'case_id (get c 'id)
                               'reference (get end 'reference) 'time_ms (get end 'time_ms))))))]
      [else
        (let ([record (find (lambda (p) (and (equal? link (get p 'link)) (equal? (get doc 'job) (get p 'job))))
                            (get s 'app_observations))])
          (and record (append link (remq (assq 'link record) record))))]))
  (define (actors f s task doc)
    (define history (if doc (get doc 'history) '()))
    (define mode (get task 'mode)) (define skill (get task 'skill))
    (define (eligible? id)
      (and (member (get task 'actor) (list id "-"))
           (available-actor? f s (ops-find (factory-operations f) 'people 'resource id) skill)
           (cond [(equal? mode "assigned") #t]
                 [(equal? mode "handoff") (and (pair? history) (not (equal? id (get (car (reverse history)) 'actor))))]
                 [else (and (pair? history) (not (exists (lambda (h) (equal? id (get h 'actor))) history)))])))
    (filter eligible? (map (lambda (p) (get p 'resource)) (get (factory-operations f) 'people))))
  (define (offer f s a edge doc . submitted)
    (define task (ops-item a 'tasks (get edge 'task)))
    (define ctx (and doc (if (pair? submitted) (car submitted) (context s a doc (pending task)))))
    (define matches (if doc (map (lambda (link) (proof s doc link)) (get edge 'links)) '()))
    (define staff (actors f s task doc))
    (row 'id (get edge 'id) 'label (get edge 'label) 'kind (get edge 'kind) 'task (get task 'id)
         'role (get task 'role) 'skill (get task 'skill) 'mode (get task 'mode) 'actors staff
         'application (get a 'id) 'revision (get a 'revision) 'from (get edge 'from) 'to (get edge 'to)
         'entries (get task 'entries) 'proofs (filter values matches)
         'blocked (cond [(and doc (get ctx 'overflow)) (string-append "数值规则超出安全整数范围：" (get ctx 'overflow))]
             [(and doc (not (conditions-pass? a doc edge ctx (null? submitted)))) "单据条件未满足"]
             [(and doc (exists (lambda (link found) (and (not found) (equal? (get link 'kind) "consumption")))
                               (get edge 'links) matches)) "工单逐批实耗与明细不符、尚未发生或已冲销"]
             [(not (for-all values matches)) "缺少同一工单的制造实绩"] [(null? staff) "暂无合格的独立在岗人员"] [else ""])))
  (define (edges-from a id) (filter (lambda (e) (equal? (get e 'from) id)) (get a 'edges)))
  (define (document-starts f s)
    (apply append (map (lambda (a) (map (lambda (e) (offer f s a e #f)) (edges-from a (get (app-initial a) 'id))))
                       (factory-apps f))))
  (define (document-status f s doc)
    (put doc 'actions (if (get doc 'closed) '()
      (let ([a (find-row (factory-apps f) (get doc 'application))])
        (map (lambda (e) (offer f s a e doc)) (edges-from a (get doc 'state)))))))

  ;; app-step app revision document previous edge resource role proof note
  ;;   creation: job line-count header-values ... row-major-values ...
  ;;   later steps: only the current task's typed answers, in model order.
  (define (document-step f s app rev id prior action actor role ref note . args)
    (define a (find-row (factory-apps f) app))
    (define edge (ops-item a 'edges action))
    (define old (ops-find s 'documents 'id id))
    (define initial? (equal? (get edge 'from) (get (app-initial a) 'id)))
    (define to (ops-item a 'states (get edge 'to)))
    (require! (and (text? id) (text? note) (eqv? rev (get a 'revision))
                   (if initial? (and (not old) (equal? prior "-"))
                       (and old (not (get old 'closed)) (equal? app (get old 'application))
                            (eqv? rev (get old 'revision)) (equal? prior (get old 'prior))
                            (equal? (get edge 'from) (get old 'state)))))
              "单据编号、版次、状态或最新凭据不符，或缺少办理说明" id)
    (let* ([raw (or old (decode f s a id args))]
           [doc (if old old (put raw 'related (related-documents a raw (get s 'documents) (+ 1 (get s 'seq)))))]
           [entries (task-entries (ops-item a 'tasks (get edge 'task)) (if old args '()))]
           [ctx (context s a doc entries)] [choice (offer f s a edge doc ctx)])
      (require! (equal? "" (get choice 'blocked)) "业务转换被阻止" action (get choice 'blocked))
      (require! (and (equal? role (get choice 'role)) (member actor (get choice 'actors)))
                "办理岗位、资质、交接或独立审批条件不符" actor)
      (let* ([next (register-evidence s ref)] [skill (get choice 'skill)]
             [cert (qualifications-at (factory-operations f) actor (get s 'time) skill)]
             [record (row 'seq (+ 1 (get s 'seq)) 'time_ms (get s 'time) 'from (get edge 'from) 'to (get edge 'to)
                       'action action 'label (get edge 'label) 'kind (get edge 'kind) 'task (get choice 'task)
                       'role role 'skill skill 'mode (get choice 'mode) 'actor actor 'employee (get cert 'person)
                       'certificate (get cert 'id) 'previous prior 'reference ref 'note note 'proofs (get choice 'proofs)
                       'entries entries 'results (get ctx 'results) 'job_qty (get ctx 'qty))]
             [updated (put doc 'state (get to 'id) 'closed (and (final-state? to) #t) 'prior ref
                           'page (ops-item a 'pages (get to 'page)) 'history (append (get doc 'history) (list record)))]
             [state (if old (change next 'documents updated) (put next 'documents (cons updated (get next 'documents))))])
        (require! (can-finish? s a updated (get edge 'to)) "本单条件无法到达终态" id)
        (let ([refs (proof-sequences (get choice 'proofs))])
          (apply emit state 'document-transition app rev id (get doc 'job) action (get edge 'from) (get edge 'to)
                 actor role ref prior note (get cert 'id) (length refs) (append refs args))))))
)
