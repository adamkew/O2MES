;; Rules are data, not user procedures. Parents are read only, by a pinned
;; first and last transition; all inputs from later tasks are append-only.
(library (mes factory app-rules)
  (export validate-app-rules! related-documents task-entries rule-context conditions-pass?)
  (import (chezscheme) (mes factory data) (mes factory organization) (mes factory app-schema)
          (only (mes metamodel) valid-id?))

  (define (by-id xs id) (find (lambda (x) (equal? id (get x 'id))) xs))
  (define (decimal s)
    (let ([n (string->number s)])
      (and (fixnum? n) (<= -2147483648 n 2147483647) (equal? (number->string n) s) n)))
  (define (validate-app-rules! apps)
    (define checked '())
    (define (visit a trail)
      (define id (get a 'id))
      (require! (not (member id trail)) "来源单关系不能循环" id)
      (unless (member id checked)
        (for-each (lambda (r)
          (let* ([source (by-id apps (get r 'source))] [key (get r 'id)]
                 [field (ops-find (car (get a 'objects)) 'fields 'id key)]
                 [first (ops-item source 'edges (get r 'origin))] [end (ops-item source 'edges (get r 'terminal))])
            (require! (and field (not (equal? key "-")) (equal? "document" (get field 'type))
                           (= (get source 'revision) (get r 'revision))
                           (equal? (get first 'from) (get (app-initial source) 'id))
                           (final-state? (ops-item source 'states (get end 'to))))
                      "来源单须绑定单号字段、确切版次、首次及办结转换" key)
            (visit source (cons id trail)))) (get a 'relations))
        (check-rules! a apps)
        (set! checked (cons id checked))))
    (for-each (lambda (a) (visit a '())) apps))

  (define (check-rules! a apps)
    (define writers '()) (define dependencies '())
    (define init (get (app-initial a) 'id))
    (define (writer id) (cdr (assoc id writers)))
    ;; A guard may read a task field only if every incoming path writes it,
    ;; or if it is being submitted on this very edge. No implicit zero.
    (define (guaranteed? e task)
      (or (equal? task (get e 'task))
          (let loop ([todo (list init)] [seen '()])
            (cond [(null? todo) #t] [(equal? (car todo) (get e 'from)) #f]
                  [(member (car todo) seen) (loop (cdr todo) seen)]
                  [else (loop (fold-left (lambda (q x)
                                 (if (and (equal? (car todo) (get x 'from)) (not (equal? task (get x 'task))))
                                     (cons (get x 'to) q) q)) (cdr todo) (get a 'edges)) (cons (car todo) seen))]))))
    (define (operand x)
      (define fact (get x 'fact)) (define id (get x 'field)) (define r (get x 'relation))
      (define local? (equal? r "-"))
      (define target (if local? a (by-id apps (get (ops-item a 'relations r) 'source))))
      (define dep (assoc id dependencies))
      (require! (and (or local? (member fact '("sum" "lines"))
                         (and (equal? fact "value") (by-id (app-fields a "header") r)))
          (cond [(member fact '("sum" "value"))
                 (let ([f (by-id (app-fields target (if (equal? fact "sum") "line" "header")) id)]) (and f (app-number? f)))]
                [(equal? fact "literal") (decimal id)]
                [(equal? fact "result") dep]
                [(equal? fact "entry") (and (assoc id writers) (app-number? (ops-item (ops-item a 'tasks (writer id)) 'entries id)))]
                [else (equal? id "-")])) "数值规则需要整数、数值字段或在前定义的规则" id)
      (cond [(equal? fact "result") (cdr dep)] [(equal? fact "entry") (list (writer id))] [else '()]))
    (for-each (lambda (task)
      (for-each (lambda (field)
        (let ([key (get field 'id)] [id (get task 'id)])
          (require! (and (not (assoc key writers))
                         (not (exists (lambda (e) (and (equal? init (get e 'from)) (equal? id (get e 'task)))) (get a 'edges))))
                    "岗位填写项须为非初始任务专有，编码不得重复" key)
          (set! writers (cons (cons key id) writers)))) (get task 'entries))) (get a 'tasks))
    (for-each (lambda (c)
      (let ([deps (fold-left (lambda (seen x)
                     (fold-left (lambda (xs t) (if (member t xs) xs (cons t xs))) seen (operand x))) '() (get c 'operands))])
        (set! dependencies (cons (cons (get c 'id) deps) dependencies)))) (get a 'calculations))
    (for-each (lambda (e)
      (for-each (lambda (t)
        (let* ([k (get t 'fact)] [id (get t 'field)]
               [deps (cond [(equal? k "entry") (list (writer id))]
                           [(equal? k "result") (cdr (assoc id dependencies))] [else '()])])
          (require! (for-all (lambda (task) (guaranteed? e task)) deps)
                    "存在未经岗位填写就读取该值的路径" (get e 'id) id))) (get e 'tests))) (get a 'edges))
    (when (pair? writers)
      (for-each (lambda (p) (require! (ops-find p 'blocks 'kind "history") "有岗位填写项时须展示办理履历" (get p 'id))) (get a 'pages))))

  (define (related-documents a doc docs seq)
    (define (resolve r id)
      (let* ([parent (by-id docs id)]
             [log (and parent (get parent 'history))] [end (and (pair? log) (car (reverse log)))])
        (require! (and end (get parent 'closed) (< (get end 'seq) seq)
                       (equal? (get parent 'job) (get doc 'job)) (equal? (get r 'source) (get parent 'application))
                       (= (get parent 'revision) (get r 'revision)) (equal? (get r 'origin) (get (car log) 'action))
                       (equal? (get r 'terminal) (get end 'action)))
                  "来源单未办结或工单、应用、版次、办理路径不符" id)
        (put r 'document id 'seq (get end 'seq) 'actor (get end 'actor) 'reference (get end 'reference))))
    (apply append (map (lambda (r)
      (let* ([key (get r 'id)] [header (ops-find doc 'header 'id key)]
             [ids (if header (list (get header 'value))
                      (map (lambda (line) (get (ops-item line 'cells key) 'value)) (get doc 'lines)))])
        (let loop ([xs ids])
          (unless (null? xs)
            (require! (not (member (car xs) (cdr xs))) "同一明细列不能重复引用来源单" key)
            (loop (cdr xs))))
        (map (lambda (id) (resolve r id)) ids))) (get a 'relations))))

  (define (task-entries task args)
    (define fields (get task 'entries))
    (require! (= (length fields) (length args)) "只能提交本任务规定的全部填写项" (get task 'id))
    (map (lambda (f v)
           (require! (if (app-number? f) (and (fixnum? v) (<= (if (equal? (get f 'type) "positive") 1 -2147483648) v 2147483647))
                         (and (valid-id? v) (not (equal? v "-")))) "岗位填写项类型或范围错误" (get f 'id))
           (put f 'value v)) fields args))

  (define (number-at doc qty fact id)
    (cond [(equal? fact "lines") (length (get doc 'lines))] [(equal? fact "jobQty") qty]
          [(equal? fact "value") (get (ops-item doc 'header id) 'value)]
          [else (total (map (lambda (line) (get (ops-item line 'cells id) 'value)) (get doc 'lines)))]))
  (define (lookup cells id)
    (let ([x (by-id cells id)]) (and x (get x 'value))))
  ;; A pending input shadows an older answer on resubmission. Missing values
  ;; propagate until that task runs. No floating point crosses the JSON wire.
  (define (rule-context a doc docs qty history entries)
    (define data (append entries (apply append (map (lambda (h) (get h 'entries)) (reverse history)))))
    (define results '()) (define overflow #f)
    (define (read-operand x)
      (define id (get x 'field)) (define fact (get x 'fact)) (define r (get x 'relation))
      (cond [(equal? fact "literal") (decimal id)] [(equal? fact "entry") (lookup data id)]
            [(equal? fact "result") (lookup results id)]
            [(equal? r "-") (number-at doc qty fact id)]
            [else (total (map (lambda (source) (number-at (by-id docs (get source 'document)) qty fact id))
                              (filter (lambda (source) (equal? (get source 'id) r)) (get doc 'related))))]))
    (for-each (lambda (c)
      (let* ([op (get c 'operator)] [vs (map read-operand (get c 'operands))]
             [proc (cond [(equal? op "+") +] [(equal? op "-") -] [(equal? op "*") *] [(equal? op "min") min] [else max])])
        (when (for-all values vs)
          (let ([n (apply proc vs)])
            ;; A subsequent job resize can change a pending calculation.
            ;; Block that task, not the entire plant status projection.
            (if (> (abs n) 9007199254740991)
                (set! overflow (get c 'id))
                (set! results (cons (row 'id (get c 'id) 'label (get c 'label) 'value n) results))))))) (get a 'calculations))
    (row 'data data 'results (reverse results) 'qty qty 'overflow overflow))
  (define (conditions-pass? a doc edge ctx pending?)
    (define (test t)
      (define id (get t 'field)) (define fact (get t 'fact)) (define cmp (get t 'compare))
      (define r (test-expected a t))
      (define l (cond [(equal? fact "entry") (lookup (get ctx 'data) id)]
                      [(equal? fact "result") (lookup (get ctx 'results) id)]
                      [else (number-at doc (get ctx 'qty) fact id)]))
      (cond [(not l) pending?] [(equal? cmp "=") (equal? l r)] [(equal? cmp "!=") (not (equal? l r))]
            [(equal? cmp "<") (< l r)] [(equal? cmp "<=") (<= l r)] [(equal? cmp ">") (> l r)] [else (>= l r)]))
    (let ([tests (get edge 'tests)])
      (and (not (get ctx 'overflow))
           (or (null? tests) ((if (equal? (get edge 'mode) "all") for-all exists) test tests))))))
