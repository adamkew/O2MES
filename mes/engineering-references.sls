;; Read-only Factory operation references. A name is not a global identity.
;; Only the in-memory preview is rebuilt; no project, package or journal write.
(library (mes engineering-references)
  (export operation-references preview-step-rename check-step-rename verify-step-renames)
  (import (chezscheme) (mes factory model) (mes engineering-query) (mes engineering-impact)
          (only (mes metamodel) valid-id? schema-entities entity-id entity-fields)
          (only (mes factory enterprise-standard) site-standard-binding)
          (only (mes factory evolution) audit-business-change!))

  (define schema-fields
    (map (lambda (e) (cons (entity-id e) (entity-fields e))) (schema-entities factory-schema)))
  (define (ordered fn xs) (reverse (fold-left (lambda (out x) (cons (fn x) out)) '() xs)))

  ;; Resolve the text links whose meaning is supplied by the Factory linker,
  ;; not by (ref op). Never use a consuming route as the source of a fit term.
  (define (inspect-site q route name next target)
    (define f (query-factory q))
    (define part (get target 'part))
    (define ordinary? (and (member (get target 'kind) '("first" "inspect" "test"))
                           (not (and (get target 'control) (assq 'continuity (get target 'control))))))
    (define found '()) (define shared '()) (define pending '()) (define declaration #f)
    (define (term-route parents sku)
      (let* ([r (get (get parents 'recipe) 'id)] [step (get (get parents 'op) 'id)]
             [lines (get (query-entry q r step) 'feeds)]
             [line (find (lambda (x) (equal? sku (get x 'part))) lines)])
        (and line (get line 'sourceRecipe))))
    (define (visit src parents trail ordinal)
      (define tag (car src)) (define fields (get schema-fields tag))
      (define attrs (map cons (map cadr fields) (list-head (cdr src) (length fields))))
      (define node (if (and (pair? fields) (eq? (cadddr (car fields)) 'id))
                       (list tag ordinal (cadr src)) (list tag ordinal)))
      (define path (cons node trail))
      (define counts (make-eq-hashtable))
      (define (child x)
        (define i (+ 1 (hashtable-ref counts (car x) 0)))
        (hashtable-set! counts (car x) i)
        (visit x (cons (cons tag attrs) parents) path i))
      (define (attribute field)
        (define key (cadr field)) (define type (cadddr field)) (define v (get attrs key))
        (define old? (equal? v name))
        (define (item kind)
          (row 'kind kind 'path (reverse (cons key path)) 'attributes attrs 'value v))
        (define (link kind) (set! found (cons (item kind) found)) (or next v))
        (define (manual kind) (set! pending (cons (item kind) pending)) v)
        (define (local?) (equal? route (get (get parents 'recipe) 'id)))
        (define (permission)
          ;; A permitted alternative need not be a required measurement.
          (define r (query-standard q (get attrs 'standard)))
          (define scope (find (lambda (s) (and (= ordinal (get s 'ordinal)) (equal? src (get s 'native))))
                              (get r 'scopes)))
          (define used (find (lambda (u) (and (equal? route (get u 'recipe)) (equal? name (get u 'op))))
                             (get r 'uses)))
          (define open? (equal? "-" (get attrs 'recipe)))
          (define kind (cond [(not old?) 'permission-capture] [open? 'open-permission] [else 'permission]))
          (unless (and scope (or (not old?) (member (list route name) (get scope 'matches))))
            (error 'engineering-references "未找到完整检验许可" src))
          (let ([ref (put (item kind) 'matches (get scope 'matches) 'role (and old? used (get used 'role)))])
            (if open? (begin (set! shared (cons ref shared)) v)
                (begin (set! found (cons ref found)) (or next v)))))
        (cond
          [(not (or old? (and next (equal? v next)))) v]
          [(and old? (eq? tag 'op) (eq? key 'id) (local?))
           (set! declaration (item 'declaration)) (or next v)]
          [(and old? (pair? type) (memq 'op (cdr type)) (not (member v (cdr type))) (local?))
           (link 'typed)]
          ;; A rule can apply at several stations, including via other rules.
          ;; An old value can lose a match; a new value can gain one.
          [(and (eq? tag 'test) (eq? key 'value) (equal? "step" (get attrs 'fact)))
           (manual (if old? 'rule-value 'rule-capture))]
          [(not (and (eq? key 'step) (eq? type 'text))) v]
          [(eq? tag 'applies)
           (if (and ordinary? (equal? part (get attrs 'part))
                    (or (equal? "-" (get attrs 'recipe)) (and old? (equal? route (get attrs 'recipe)))))
               (permission) v)]
          [(memq tag '(app-link specification spc-plan work-instruction rework-material))
           (if (and old? (equal? route (get attrs 'recipe))) (link tag) v)]
          [(eq? tag 'unit-link)
           (if (and old? (equal? route (get (get parents 'invoke-unit) 'recipe))) (link tag) v)]
          [(eq? tag 'fit-term)
           (if (and old? (equal? "unit" (get attrs 'mode)) (equal? route (term-route parents (get attrs 'part))))
               (link tag) v)]
          [(eq? tag 'fixed-yield)
           (when (equal? part (get (get parents 'part) 'id))
             (set! shared (cons (put (item 'product-separation) 'part part
                                  'matches (map (lambda (r) (list (recipe-id r) v))
                                             (filter (lambda (r) (equal? part (recipe-part r))) (recipes f)))) shared))) v]
          [else (manual 'unknown-step-field)]))
      (let* ([local (ordered attribute fields)]
             [children (ordered child (list-tail (cdr src) (length fields)))])
        (cons tag (append local children))))
    (define draft (visit (factory-datum f) '() '() 1))
    (define (homonym e)
      (and (not (equal? route (get e 'recipe))) (member (get e 'op) (list name next))
           (list (get e 'recipe) (get e 'part) (get e 'op))))
    (unless declaration (error 'engineering-references "工序声明与查询不匹配" route name))
    (values draft (row 'part part 'declaration declaration 'references (reverse found) 'shared (reverse shared)
                       'unresolved (reverse pending) 'protected (filter values (map homonym (query-steps q)))
                       'reach (query-downstream q (list part)))))

  ;; The exact grouped edit is checked against the entire proposed native
  ;; model. Never infer a successful rename from a valid IR or matching names.
  (define (study q route name next proposed)
    (define f (query-factory q))
    (define target (query-entry q route name))
    (define base (row 'factory (factory-name f) 'version (factory-version f) 'recipe route 'step name 'proposed next))
    (define (review report raw)
      (define (check-candidate g)
        (cond [(not proposed) (put report 'status 'review-required)]
              [(equal? (factory-datum g) (factory-datum proposed)) (put report 'status 'scope-match)]
              [else (put report 'status 'outside-scope
                         'candidate-impact (engineering-impact/queries q (make-engineering-query proposed)))]))
      (define (check-evolution g)
        (guard (e [(and (who-condition? e) (eq? 'factory (condition-who e)) (message-condition? e))
                   (put report 'status 'blocked 'reason 'evolution-rejected 'message (condition-message e))])
          (audit-business-change! f g) (audit-business-change! g g) #f))
      (define (compile-preview)
        (guard (e [(and (who-condition? e) (memq (condition-who e) '(compile-model factory)) (message-condition? e))
                   (put report 'status 'blocked 'reason 'compile-rejected 'message (condition-message e))])
          (compile-factory raw)))
      (cond [(equal? name next) (put report 'status 'blocked 'reason 'unchanged-name)]
            [(query-entry q route next) (put report 'status 'blocked 'reason 'occupied-name)]
            [(pair? (get report 'shared)) (put report 'status 'blocked 'reason 'shared-reference)]
            [(pair? (get report 'unresolved)) (put report 'status 'blocked 'reason 'unresolved-reference)]
            [(site-standard-binding f) (put report 'status 'blocked 'reason 'enterprise-standard)]
            [else
             (let ([g (compile-preview)])
               (if (factory? g)
                   (let ([blocked (check-evolution g)])
                     ;; Internal replay returns the candidate only to the next
                     ;; checked link. No public API hands out an edited model.
                     (if (eq? proposed 'replay) (or blocked g)
                         (put (or blocked (check-candidate g))
                              'impact (engineering-impact/queries q (make-engineering-query g)))))
                   g))]))
    (if (not target) (put base 'status 'missing)
        (let-values ([(draft refs) (inspect-site q route name next target)])
          (let ([report (append base refs)])
            (if next (review report draft) (put report 'status 'found))))))
  (define (operation-references q route name) (study q route name #f #f))
  (define (review-rename q route name next proposed)
    (unless (and (valid-id? next) (not (equal? next "-")))
      (error 'engineering-references "需要非保留的新工序名" next))
    (study q route name (string->immutable-string next) proposed))
  (define (preview-step-rename q route name next) (review-rename q route name next #f))
  (define (check-step-rename q route name next proposed)
    (unless (factory? proposed) (error 'engineering-references "请提供完整编译后的候选工厂"))
    (unless (equal? (factory-name (query-factory q)) (factory-name proposed))
      (error 'engineering-references "不能跨厂核对改名范围"))
    (review-rename q route name next proposed))

  ;; Supplied triples are a hypothesis, not trusted mappings. Replay every
  ;; grouped edit and compare the complete endpoint, not a few selected sites.
  (define (verify-step-renames old new chain)
    (unless (and (list? chain) (pair? chain) (eq? (car chain) 'renames) (pair? (cdr chain))
                 (for-all (lambda (e) (and (list? e) (= 3 (length e)) (for-all valid-id? e))) (cdr chain)))
      (error 'engineering-references "需要非空的 (renames (工艺 原工序 新工序) ...)"))
    (let loop ([q old] [rest (cdr chain)] [checked '()])
      (if (null? rest)
          (begin
            (unless (equal? (factory-datum (query-factory q)) (factory-datum (query-factory new)))
              (error 'engineering-references "改名链不能完整复建候选工厂"))
            (reverse checked))
          (let* ([e (map string->immutable-string (car rest))]
                 [g (review-rename q (car e) (cadr e) (caddr e) 'replay)])
            (unless (factory? g)
              (error 'engineering-references "改名链中有未通过预审的步骤" e
                     (cond [(assq 'reason g) => cdr] [else (get g 'status)])))
            (loop (make-engineering-query g) (cdr rest) (cons e checked)))))))
