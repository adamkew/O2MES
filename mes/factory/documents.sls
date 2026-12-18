;; One interpreter for durable manufacturing documents. It can observe a
;; station transaction or a completed case, never fabricate either of them.
(library (mes factory documents)
  (export document-step document-status document-starts)
  (import (chezscheme) (mes factory model) (mes factory app-schema) (mes factory flow)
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

  (define (passes? s a doc edge)
    (define (test t)
      (define field (get t 'field)) (define fact (get t 'fact)) (define cmp (get t 'compare))
      (define r (test-expected a t))
      (define l (cond [(equal? fact "value") (get (ops-item doc 'header field) 'value)]
                      [(equal? fact "lines") (length (get doc 'lines))]
                      [(equal? fact "jobQty") (get (order-of s (get doc 'job)) 'qty)]
                      [else (total (map (lambda (line) (get (ops-item line 'cells field) 'value)) (get doc 'lines)))]))
      (cond [(equal? cmp "=") (equal? l r)] [(equal? cmp "!=") (not (equal? l r))]
            [(equal? cmp "<") (< l r)] [(equal? cmp "<=") (<= l r)] [(equal? cmp ">") (> l r)] [else (>= l r)]))
    (let ([tests (get edge 'tests)])
      (or (null? tests) ((if (equal? (get edge 'mode) "all") for-all exists) test tests))))

  ;; Reject a route that would strand immutable input behind contradictory
  ;; guards. Do not predict future evidence, duty calendars or decisions.
  (define (can-finish? s a doc state)
    (let loop ([queue (list state)] [seen '()])
      (and (pair? queue)
           (let ([n (car queue)])
             (cond [(member n seen) (loop (cdr queue) seen)]
                   [(final-state? (ops-item a 'states n)) #t]
                   [else (loop (append (cdr queue) (map (lambda (e) (get e 'to))
                                     (filter (lambda (e) (passes? s a doc e)) (edges-from a n))))
                               (cons n seen))])))))
  (define (proof s doc link)
    (cond [(equal? "consumption" (get link 'kind)) (usage-proof doc link (get s 'usage))]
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
  (define (offer f s a edge doc)
    (define task (ops-item a 'tasks (get edge 'task)))
    (define matches (if doc (map (lambda (link) (proof s doc link)) (get edge 'links)) '()))
    (define staff (actors f s task doc))
    (row 'id (get edge 'id) 'label (get edge 'label) 'kind (get edge 'kind) 'task (get task 'id)
         'role (get task 'role) 'skill (get task 'skill) 'mode (get task 'mode) 'actors staff
         'application (get a 'id) 'revision (get a 'revision) 'from (get edge 'from) 'to (get edge 'to)
         'proofs (filter values matches) 'blocked (cond [(and doc (not (passes? s a doc edge))) "单据条件未满足"]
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
  ;;   [job line-count header-values ... row-major-values ...] on creation only.
  (define (document-step f s app rev id prior action actor role ref note . args)
    (define a (find-row (factory-apps f) app))
    (define edge (ops-item a 'edges action))
    (define old (ops-find s 'documents 'id id))
    (define initial? (equal? (get edge 'from) (get (app-initial a) 'id)))
    (define to (ops-item a 'states (get edge 'to)))
    (require! (and (text? id) (text? note) (eqv? rev (get a 'revision))
                   (if initial? (and (not old) (equal? prior "-"))
                       (and old (not (get old 'closed)) (null? args) (equal? app (get old 'application))
                            (eqv? rev (get old 'revision)) (equal? prior (get old 'prior))
                            (equal? (get edge 'from) (get old 'state)))))
              "单据编号、版次、状态或最新凭据不符，或缺少办理说明" id)
    (let* ([doc (or old (decode f s a id args))] [choice (offer f s a edge doc)])
      (require! (equal? "" (get choice 'blocked)) "业务转换被阻止" action (get choice 'blocked))
      (require! (can-finish? s a doc (get edge 'to)) "本单条件无法到达终态" id)
      (require! (and (equal? role (get choice 'role)) (member actor (get choice 'actors)))
                "办理岗位、资质、交接或独立审批条件不符" actor)
      (let* ([next (register-evidence s ref)] [skill (get choice 'skill)]
             [cert (qualifications-at (factory-operations f) actor (get s 'time) skill)]
             [record (row 'seq (+ 1 (get s 'seq)) 'time_ms (get s 'time) 'from (get edge 'from) 'to (get edge 'to)
                       'action action 'label (get edge 'label) 'kind (get edge 'kind) 'task (get choice 'task)
                       'role role 'skill skill 'mode (get choice 'mode) 'actor actor 'employee (get cert 'person)
                       'certificate (get cert 'id) 'previous prior 'reference ref 'note note 'proofs (get choice 'proofs))]
             [updated (put doc 'state (get to 'id) 'closed (and (final-state? to) #t) 'prior ref
                           'page (ops-item a 'pages (get to 'page)) 'history (append (get doc 'history) (list record)))]
             [state (if old (change next 'documents updated) (put next 'documents (cons updated (get next 'documents))))])
        (let ([refs (proof-sequences (get choice 'proofs))])
          (apply emit state 'document-transition app rev id (get doc 'job) action (get edge 'from) (get edge 'to)
                 actor role ref prior note (get cert 'id) (length refs) (append refs args))))))
)
