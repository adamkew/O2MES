;; Engineering-only annotations on the active schema. They describe references
;; that cannot be resolved in the lexical containment scope of (ref ...).
;; Keep the executable Factory schema, normalized datum and package unchanged.
(library (mes engineering-index)
  (export scoped-fields reference-contract step-owner model-index query-index index-nodes index-node incoming outgoing
          index-candidates index-children node-fields id-field? node-attributes node-children index-diff)
  (import (chezscheme) (mes factory model) (mes engineering-query)
          (only (mes metamodel) schema-entities entity-id entity-fields entity-children schema-scoped-refs))

  (define types (make-eq-hashtable))
  (define containers (make-eq-hashtable))
  (define (node-fields tag) (entity-fields (hashtable-ref types tag #f)))
  (define (id-field? tag)
    (let ([fs (node-fields tag)]) (and (pair? fs) (eq? 'id (cadddr (car fs))))))
  (define (node-attributes src)
    (let ([fs (node-fields (car src))])
      (map cons (map cadr fs) (list-head (cdr src) (length fs)))))
  (define (node-children src) (list-tail (cdr src) (length (node-fields (car src)))))
  ;; (source field target owner-expression). A '-' selector is not a direct
  ;; reference. Open permissions, product separation and rule capture require
  ;; the dedicated operation-references review before *any* rename.
  (define (scoped-fields) (schema-scoped-refs factory-schema))
  (define descriptors (scoped-fields))
  ;; Not part of the execution package. Pin the engineering semantics when a
  ;; proposal is reviewed; an unconfirmed ticket may outlive a server restart.
  (define (reference-contract)
    (parameterize ([print-length #f] [print-level #f] [print-graph #f])
      (format "~s" (cons 'scopes-v1 descriptors))))
  (define (step-owner tag attrs parent)
    (let ([d (find (lambda (d) (and (eq? tag (car d)) (eq? (caddr d) 'op))) descriptors)])
      (and d (let ([rule (cadddr d)])
               (case (car rule) [(parent) (get parent (cadr rule))]
                 [(self permission) (get attrs (cadr rule))] [else #f])))))
  (define-record-type (graph make-graph graph?) (fields nodes table from to choices groups))
  (define (index-nodes g) (graph-nodes g))
  (define (index-node g path) (hashtable-ref (graph-table g) path #f))
  (define (index-children g n kind)
    (let ([p (get n 'path)])
      (map (lambda (path) (index-node g path))
           (reverse (hashtable-ref (graph-groups g) (cons kind p) '())))))
  (define (incoming g path) (reverse (hashtable-ref (graph-to g) path '())))
  (define (outgoing g path) (reverse (hashtable-ref (graph-from g) path '())))
  (define (index-candidates g path field)
    (let ([items (hashtable-ref (graph-choices g) (list path field) #f)])
      (and items (force items))))
  ;; Compare all normalized fields, including fields indirectly changed by a
  ;; link edit. Only the checked edit path may transport a renamed subtree.
  ;; Anonymous children compare at their occurrence, never by similar values.
  (define (index-diff before after translate)
    (define seen (make-hashtable equal-hash equal?))
    (define changes '())
    (define (record kind p q name a b)
      (set! changes (cons (row 'kind kind 'path p 'next q 'field name 'before a 'after b) changes)))
    (for-each (lambda (n)
      (define p (get n 'path)) (define q (translate p)) (define m (index-node after q))
      (if (not m) (record 'removed p #f #f #f #f)
        (begin
          (hashtable-set! seen q #t)
          (unless (= (get n 'ordinal) (get m 'ordinal))
            (record 'position p q #f (get n 'ordinal) (get m 'ordinal)))
          (for-each (lambda (kv)
            (let ([v (get (get m 'attrs) (car kv))])
              (unless (equal? (cdr kv) v) (record 'field p q (car kv) (cdr kv) v)))) (get n 'attrs)))))
      (index-nodes before))
    (for-each (lambda (n)
      (let ([p (get n 'path)])
        (unless (hashtable-contains? seen p) (record 'added #f p #f #f #f)))) (index-nodes after))
    (reverse changes))
  (define (model-index f) (query-index (make-engineering-query f)))
  (define (query-index q)
    (define f (query-factory q))
    (define (table) (make-hashtable equal-hash equal?))
    (define by-path (table)) (define groups (table)) (define from (table)) (define to (table))
    (define choices (table)) (define ordered '())
    (define (push! t k x) (hashtable-update! t k (lambda (l) (cons x l)) '()))
    ;; Numeric segments are occurrence locators, not persistent identities.
    (define (walk src path scope ordinal stable?)
      (define tag (car src))
      (define counts (make-eq-hashtable))
      (define children (entity-children (hashtable-ref types tag #f)))
      (define local (append (map (lambda (c) (cons (caddr c) path)) children) scope))
      (define n (row 'path path 'tag tag 'native src 'attrs (node-attributes src) 'scope local
                     'ordinal ordinal 'identified (and stable? (id-field? tag))))
      (hashtable-set! by-path path n)
      (set! ordered (cons n ordered))
      (for-each (lambda (x)
        (let* ([kind (car x)] [i (+ 1 (hashtable-ref counts kind 0))]
               [key (if (id-field? kind) (cadr x) i)] [p (append path (list (list kind key)))])
          (hashtable-set! counts kind i)
          (push! groups (cons kind path) p)
          (walk x p local i (and stable? (or (string? key)
            (eqv? 1 (list-ref (find (lambda (c) (eq? kind (caddr c))) children) 4))))))) (node-children src)))
    (define (owner d attrs parent)
      (let ([rule (cadddr d)])
        (case (car rule)
          [(self permission) (get attrs (cadr rule))]
          [(parent) (get parent (cadr rule))]
          [(via-instance)
           (let ([instance (hashtable-ref by-path `((unit-instance ,(get parent 'instance))) #f)])
             (get (get instance 'attrs) 'definition))])))
    (define (link n)
      (define tag (get n 'tag)) (define path (get n 'path)) (define attrs (get n 'attrs))
      (define parent (and (pair? path) (get (hashtable-ref by-path (list-head path (- (length path) 1)) #f) 'attrs)))
      (define (add-link k target kind)
        (unless (hashtable-contains? by-path target)
          (error 'engineering-index "引用目标不存在" path k target))
        (let ([edge (row 'source path 'field k 'target target 'kind kind)])
          (push! from path edge) (push! to target edge)))
      ;; These selectors stay shared even if there is only one match today.
      (define (shared field route step)
        (add-link field `((recipe ,route) (op ,step)) 'shared))
      (define (field spec)
        (define k (cadr spec)) (define type (cadddr spec)) (define value (get attrs k))
        (define d (find (lambda (x) (and (eq? tag (car x)) (eq? k (cadr x)))) descriptors))
        (define scope (and d (cadddr d)))
        (define targets
          (cond [(and d (eq? (car scope) 'via-feed))
                 (if (equal? "unit" (get attrs 'mode))
                     (let ([route (query-feed-source q (cadar path) (cadadr path) (get attrs (cadr scope)))])
                       (list `(op (recipe ,route)))) '())]
                [(and d (eq? (car scope) 'product-routes))
                 (for-each (lambda (r) (when (equal? (get parent 'id) (recipe-part r))
                                        (shared k (recipe-id r) value))) (recipes f)) '()]
                [(and d (eq? (car scope) 'permission) (equal? "-" (get attrs (cadr scope))))
                 (let* ([review (query-standard q (get attrs 'standard))]
                        [selector (find (lambda (x) (= (get x 'ordinal) (get n 'ordinal))) (get review 'scopes))])
                   (for-each (lambda (site) (apply shared k site)) (get selector 'matches))) '()]
                [d
                 (let* ([target (caddr d)] [id (owner d attrs parent)]
                        [container (hashtable-ref containers target #f)])
                   (if (and (eq? target 'op) (equal? id "-")) '()
                     (list (cons target (list (list (entity-id container) id))))))]
                [(and (pair? type) (eq? 'ref (car type)))
                 (map (lambda (target) (assq target (get n 'scope))) (filter symbol? (cdr type)))]
                [else '()]))
        (when (pair? targets)
          (hashtable-set! choices (list path k)
            (delay (apply append (map (lambda (t) (reverse (hashtable-ref groups t '()))) targets))))
          (unless (if d (and (eq? tag 'app-link) (equal? value "-")) (member value (cdr type)))
            (let ([hits (filter (lambda (p) (hashtable-contains? by-path p))
                          (map (lambda (t) (append (cdr t) (list (list (car t) value)))) targets))])
              (unless (= 1 (length hits)) (error 'engineering-index "引用与已编译模型不一致" path k value))
              (add-link k (car hits) (if d 'scoped 'typed))))))
      (for-each field (node-fields tag)))
    (walk (factory-datum f) '() '() 1 #t)
    (set! ordered (reverse ordered))
    (for-each link ordered)
    (make-graph ordered by-path from to choices groups))
  (for-each (lambda (e)
    (hashtable-set! types (entity-id e) e)
    (for-each (lambda (c) (hashtable-set! containers (caddr c) e)) (entity-children e)))
    (schema-entities factory-schema))
)
