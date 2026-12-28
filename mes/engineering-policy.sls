;; Pure engineering checks on normalized objects. Never evaluate user code or
;; grant permission. Compile all predicates before visiting even an empty set.
(library (mes engineering-policy)
  (export check-policies exact-keys! language-entity)
  (import (chezscheme) (swish json) (mes engineering-index)
          (only (mes factory model) factory-schema get row rows)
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
  (define (compile-predicate index entity expr)
    (define remaining 64)
    (define (parse e x depth)
      (set! remaining (- remaining 1))
      (ensure (and (<= depth 8) (>= remaining 0) (list? x) (>= (length x) 2)) "无效或过于复杂的约束表达式")
      (let ([op (car x)] [key (cadr x)])
        (cond
          [(member op '("all" "any"))
           (let ([ps (map (lambda (sub) (parse e sub (+ depth 1))) (cdr x))])
             (lambda (n) ((if (equal? op "all") for-all exists) (lambda (p) (p n)) ps)))]
          [(equal? op "not")
           (ensure (= 2 (length x)) "not 只接受一个条件")
           (let ([p (parse e key (+ depth 1))]) (lambda (n) (not (p n))))]
          [(equal? op "has")
           (let ([child (find (lambda (c) (equal? key (symbol->string (cadr c)))) (entity-children e))])
             (ensure (and child (= 2 (length x))) "has 需要已声明的包含关系")
             (lambda (n) (pair? (rows (caddr child) (node-children (get n 'native))))))]
          [(equal? op "fields")
           (ensure (and (= 4 (length x)) (comparison (caddr x))) "字段比较需要两个整数字段和运算符")
           (let ([a (integer-field (entity-id e) key)] [b (integer-field (entity-id e) (cadddr x))]
                 [cmp (comparison (caddr x))])
             (lambda (n) (cmp (get (get n 'attrs) a) (get (get n 'attrs) b))))]
          [(member op '("count" "sum"))
           (let* ([child (find (lambda (c) (equal? key (symbol->string (cadr c)))) (entity-children e))]
                  [sum? (equal? op "sum")] [i (if sum? 3 2)])
             (ensure (and child (= (length x) (+ i 2)) (comparison (list-ref x i)) (fixnum? (list-ref x (+ i 1))))
                     "集合约束需要包含集合、比较符和整数目标")
             (let* ([tag (caddr child)] [k (and sum? (integer-field tag (caddr x)))]
                    [cmp (comparison (list-ref x i))] [threshold (list-ref x (+ i 1))])
               (lambda (n)
                 (let ([xs (rows tag (node-children (get n 'native)))])
                   (cmp (if k (fold-left (lambda (total row) (+ total (get (node-attributes row) k))) 0 xs)
                            (length xs)) threshold)))))]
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
               (lambda (n) (exists matches? (outgoing index (get n 'path))))))]
          [else
           (let ([spec (find (lambda (f) (equal? key (symbol->string (cadr f)))) (node-fields (entity-id e)))]
                 [cmp (comparison op)])
             (ensure (and spec cmp (= (length x) 3)) "约束字段、运算符或参数错误")
             (let* ([t (cadddr spec)] [v (caddr x)] [numeric? (and (pair? t) (eq? 'integer (car t)))])
               (ensure (if numeric? (fixnum? v)
                           (and (member op '("=" "!=")) (string? v)
                                (or (not (pair? t)) (exists symbol? (cdr t)) (member v (cdr t)))))
                       "约束常量或比较类型错误")
               (lambda (n) (cmp (get (get n 'attrs) (cadr spec)) v))))])))
    (parse entity expr 1))
  (define (check-policies index specs)
    (define seen (make-hashtable string-hash string=?))
    (define (compile-rule rule)
      (exact-keys! rule '(code entity when require severity message) '(code entity require severity message))
      (let* ([code (json:ref rule 'code #f)] [message (json:ref rule 'message #f)]
             [severity (json:ref rule 'severity #f)] [e (language-entity (json:ref rule 'entity #f))]
             [applies (if (hashtable-contains? rule 'when) (compile-predicate index e (json:ref rule 'when #f)) (lambda (n) #t))]
             [passes (compile-predicate index e (json:ref rule 'require #f))])
        (ensure (and (valid-id? code) (valid-id? message) (member severity '("error" "warning"))
                     (not (hashtable-contains? seen code))) "规则编号重复或规则信息无效")
        (hashtable-set! seen code #t)
        (lambda (n)
          (and (eq? (entity-id e) (get n 'tag)) (applies n) (not (passes n))
               (row 'code code 'severity severity 'message message 'path (get n 'path))))))
    (ensure (and (list? specs) (<= (length specs) 32)) "一次至多核对 32 条工程约束")
    (let ([checks (map compile-rule specs)] [count 0] [results '()])
      (for-each (lambda (n)
        (for-each (lambda (p)
          (let ([d (p n)])
            (when d
              (set! count (+ count 1))
              (ensure (<= count 1024) "诊断过多，请缩小规则范围后重查")
              (set! results (cons d results))))) checks)) (index-nodes index))
      (reverse results))))
