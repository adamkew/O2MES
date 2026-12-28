;; Pure engineering checks on normalized objects. Never evaluate user code or
;; grant permission. Compile all predicates before visiting even an empty set.
(library (mes engineering-policy)
  (export check-policies exact-keys! language-entity)
  (import (chezscheme) (swish json) (mes engineering-index) (mes engineering-quantities)
          (only (mes factory model) factory-schema get row)
          (only (mes metamodel) valid-id? schema-entities entity-id entity-children))
  (define (ensure ok msg) (unless ok (error 'engineering-policy msg)))
  (define (exact-keys! obj allowed required)
    (ensure (and (json:object? obj)
                 (for-all (lambda (k) (memq k allowed)) (vector->list (hashtable-keys obj)))
                 (for-all (lambda (k) (hashtable-contains? obj k)) required)) "字段缺失或包含不支持的字段"))
  (define (language-entity name)
    (or (find (lambda (e) (equal? name (symbol->string (entity-id e)))) (schema-entities factory-schema))
        (error 'engineering-policy "未知工程实体" name)))
  (define (comparison name)
    (cond [(equal? name "=") equal?] [(equal? name "!=") (lambda (a b) (not (equal? a b)))]
          [(equal? name "<") <] [(equal? name "<=") <=] [(equal? name ">") >] [(equal? name ">=") >=]
          [else #f]))
  (define (integer-field tag key)
    (let ([f (find (lambda (f) (equal? key (symbol->string (cadr f)))) (node-fields tag))])
      (ensure (and f (pair? (cadddr f)) (eq? 'integer (car (cadddr f)))) "需要声明的整数字段")
      (cadr f)))
  (define (group-key tag keys)
    (ensure (and (list? keys) (<= 1 (length keys) 8)
             (for-all (lambda (k) (exists (lambda (f) (equal? (symbol->string (cadr f)) k))
                                          (node-fields tag))) keys)) "分组需要 1 至 8 个已声明字段")
    (let ([names (map string->symbol keys)])
      (ensure (for-all (lambda (k) (not (memq k (cdr (memq k names))))) names) "分组字段重复")
      (lambda (row) (map (lambda (k) (get (get row 'attrs) k)) names))))
  (define (compile-predicate index entity expr charge! resolve)
    (define remaining 64)
    (define (parse e x depth)
      (set! remaining (- remaining 1))
      (ensure (and (<= depth 8) (>= remaining 0) (list? x) (>= (length x) 2)) "无效或过于复杂的约束表达式")
      (let ([op (car x)] [key (cadr x)])
        (cond
          [(member op '("all" "any"))
           (let ([ps (map (lambda (sub) (parse e sub (+ depth 1))) (cdr x))])
             (lambda (n) ((if (equal? op "all") for-all exists) (lambda (p) (p n)) ps)))]
          [(equal? op "satisfies")
           (ensure (and (= 2 (length x)) (valid-id? key)) "需要引用一条已声明的规则")
           (resolve e key)]
          [(equal? op "not")
           (ensure (= 2 (length x)) "not 只接受一个条件")
           (let ([p (parse e key (+ depth 1))]) (lambda (n) (not (p n))))]
          [(equal? op "has")
           (let ([child (find (lambda (c) (equal? key (symbol->string (cadr c)))) (entity-children e))])
             (ensure (and child (= 2 (length x))) "has 需要已声明的包含关系")
             (lambda (n) (let ([xs (index-children index n (caddr child))]) (charge! (length xs)) (pair? xs))))]
          [(member op '("forall" "exists" "unique" "count" "sum" "count-where" "sum-where" "group-count" "group-sum"))
           (let* ([child (find (lambda (c) (equal? key (symbol->string (cadr c)))) (entity-children e))]
                  [tag (and child (caddr child))]
                  [child-type (and tag (language-entity (symbol->string tag)))])
             (ensure (and tag (= (length x) (cond [(equal? op "count") 4] [(equal? op "sum") 5]
                                                   [(member op '("count-where" "group-count")) 5]
                                                   [(member op '("sum-where" "group-sum")) 6] [else 3])))
                     "集合运算需要直接子集合及完整参数")
             (let ([items (lambda (n)
                            (let ([xs (index-children index n tag)]) (charge! (length xs)) xs))])
               (let ([p (if (member op '("forall" "exists" "count-where" "sum-where"))
                            (parse child-type (caddr x) (+ depth 1)) (lambda (n) #t))])
                 (cond [(equal? op "forall") (lambda (n) (for-all p (items n)))]
                       [(equal? op "exists") (lambda (n) (exists p (items n)))]
                       [else
                        (let* ([unique? (equal? op "unique")]
                               [group (and (member op '("unique" "group-count" "group-sum")) (group-key tag (caddr x)))]
                               [sum? (member op '("sum" "sum-where" "group-sum"))] [i (- (length x) 2)]
                               [k (and sum? (integer-field tag (list-ref x (- i 1))))]
                               [kind (and k (field-quantity tag k))]
                               [cmp (if unique? = (comparison (list-ref x i)))]
                               [bound (if unique? 1 (quantity-threshold kind (list-ref x (+ i 1))))])
                          (define (amount row) (if k (get (get row 'attrs) k) 1))
                          (ensure cmp "集合比较符错误") (check-summable! kind)
                          (if group
                            (lambda (n)
                              (let ([totals (make-hashtable equal-hash equal?)])
                                (for-each (lambda (row) (hashtable-update! totals (group row)
                                  (lambda (v) (+ v (amount row))) 0)) (items n))
                                (let-values ([(keys values) (hashtable-entries totals)])
                                  (for-all (lambda (v) (cmp v bound)) (vector->list values)))))
                            (lambda (n)
                              (cmp (fold-left (lambda (v row) (if (p row) (+ v (amount row)) v))
                                              0 (items n)) bound))))]))))]
          [(equal? op "fields")
           (ensure (and (= 4 (length x)) (comparison (caddr x))) "字段比较需要两个整数字段和运算符")
           (let ([a (integer-field (entity-id e) key)] [b (integer-field (entity-id e) (cadddr x))]
                 [cmp (comparison (caddr x))])
             (unless (eq? (field-quantity (entity-id e) a) (field-quantity (entity-id e) b))
               (error 'engineering-policy "不能比较不同量类型的字段" (entity-id e) a b))
             (lambda (n) (cmp (get (get n 'attrs) a) (get (get n 'attrs) b))))]
          [(equal? op "target")
           ;; Traversal is a single, typed, direct edge. A selector (including
           ;; an open permission with one current match) is not an identity.
           (ensure (= (length x) 4) "target 需要引用字段、目标类型和条件")
           (let* ([tag (entity-id e)] [target (language-entity (caddr x))] [to (entity-id target)]
                  [field (find (lambda (f) (equal? key (symbol->string (cadr f)))) (node-fields tag))]
                  [type (and field (cadddr field))])
             (ensure (and field
                       (or (and (pair? type) (eq? 'ref (car type)) (memq to (cdr type)))
                           (exists (lambda (d) (and (eq? tag (car d)) (eq? (cadr field) (cadr d))
                                                   (eq? to (caddr d)) (not (eq? 'product-routes (car (cadddr d))))))
                                   (scoped-fields)))) "target 需要可单独定位的引用和匹配的类型")
             (let ([p (parse target (cadddr x) (+ depth 1))])
               (define (matches? link)
                 (and (eq? (get link 'field) (cadr field)) (not (eq? 'shared (get link 'kind)))
                      (let ([dest (index-node index (get link 'target))])
                        (and (eq? to (get dest 'tag)) (p dest)))))
               (lambda (n) (let ([edges (outgoing index (get n 'path))])
                 (charge! (length edges)) (exists matches? edges)))))]
          [else
           (let ([spec (find (lambda (f) (equal? key (symbol->string (cadr f)))) (node-fields (entity-id e)))]
                 [cmp (comparison op)])
             (ensure (and spec cmp (= (length x) 3)) "约束字段、运算符或参数错误")
             (let* ([t (cadddr spec)] [numeric? (and (pair? t) (eq? 'integer (car t)))]
                    [v (if numeric? (quantity-threshold (field-quantity (entity-id e) (cadr spec)) (caddr x)) (caddr x))])
               (ensure (or numeric? (and (member op '("=" "!=")) (string? v)
                                  (or (not (pair? t)) (exists symbol? (cdr t)) (member v (cdr t)))))
                       "约束常量或比较类型错误")
               (lambda (n) (cmp (get (get n 'attrs) (cadr spec)) v))))])))
    (parse entity expr 1))
  (define (check-policies index specs)
    (define rules (make-hashtable string-hash string=?))
    (define predicates (make-hashtable string-hash string=?))
    (define remaining 250000)
    (define (charge! size)
      (set! remaining (- remaining size))
      (ensure (>= remaining 0) "集合与引用遍历次数超限，请缩小规则范围"))
    ;; Resolve forward references even on empty models. Reject cycles before
    ;; evaluation; memoize per rule and indexed node to avoid diamond expansion.
    (define (resolve e code)
      (define r (hashtable-ref rules code #f))
      (define ready (hashtable-ref predicates code #f))
      (ensure (and r (eq? e (language-entity (json:ref r 'entity #f)))) "规则不存在或适用对象不同")
      (ensure (not (eq? ready 'checking)) "工程规则不能循环引用")
      (or ready (begin
        (hashtable-set! predicates code 'checking)
        (let* ([cache (make-eq-hashtable)]
               [applies (if (hashtable-contains? r 'when)
                          (compile-predicate index e (json:ref r 'when #f) charge! resolve) (lambda (n) #t))]
               [passes (compile-predicate index e (json:ref r 'require #f) charge! resolve)]
               [pred (lambda (n)
                       (if (hashtable-contains? cache n) (hashtable-ref cache n #f)
                           (let ([v (or (not (applies n)) (passes n))]) (hashtable-set! cache n v) v)))])
          (hashtable-set! predicates code pred) pred))))
    (define (register rule)
      (exact-keys! rule '(code entity when require severity message) '(code entity require severity message))
      (let* ([code (json:ref rule 'code #f)] [message (json:ref rule 'message #f)]
             [severity (json:ref rule 'severity #f)])
        (ensure (and (valid-id? code) (valid-id? message) (member severity '("error" "warning"))
                     (not (hashtable-contains? rules code))) "规则编号重复或规则信息无效")
        (hashtable-set! rules code rule)))
    (define (compile-rule rule)
      (let* ([code (json:ref rule 'code #f)] [message (json:ref rule 'message #f)]
             [severity (json:ref rule 'severity #f)] [e (language-entity (json:ref rule 'entity #f))]
             [passes (resolve e code)])
        (when (equal? severity "error")
          (ensure (not (exists (lambda (r)
            (and (equal? "error" (json:ref r 'severity #f))
                 (equal? (json:ref r 'entity #f) (json:ref rule 'entity #f))
                 (equal? (json:ref r 'when #f) (json:ref rule 'when #f))
                 (equal? (json:ref r 'require #f) (list "not" (json:ref rule 'require #f))))) specs))
            "同一范围内有互相否定的强制规则"))
        (lambda (n)
          (and (eq? (entity-id e) (get n 'tag)) (not (passes n))
               (row 'code code 'severity severity 'message message 'path (get n 'path))))))
    (ensure (and (list? specs) (<= (length specs) 32)) "一次至多核对 32 条工程约束")
    (for-each register specs)
    (let ([checks (map compile-rule specs)] [count 0] [results '()])
      (for-each (lambda (n)
        (for-each (lambda (p)
          (let ([d (p n)])
            (when d
              (set! count (+ count 1))
              (ensure (<= count 1024) "诊断过多，请缩小规则范围后重查")
              (set! results (cons d results))))) checks)) (index-nodes index))
      (reverse results))))
