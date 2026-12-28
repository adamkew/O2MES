;; Local read-only entry point. No Studio server or project database.
(import (chezscheme) (swish imports))
(library-directories (cons (cd) (library-directories)))
(import (mes engineering-session) (mes engineering-index) (mes engineering-policy)
        (only (mes engineering-quantities) quantity-catalog)
        (only (mes metamodel) schema-entities schema-version entity-id entity-fields read-one)
        (only (mes engineering-static) static-review)
        (only (mes factory model) factory-schema factory-name get recompile-factory)
        (only (mes workbench) project-model model-family project-source)
        (only (mes factory manifest) factory-manifest)
        (mes engineering-modules)
        (only (mes protocol) render-json parse-json))
(define (load-file path) (call-with-input-file path get-string-all))
(define (open-file-session path . prior)
  (let* ([text (load-file path)] [f (if (null? prior) (project-model text)
         (recompile-factory (session-model (car prior)) (read-one (open-input-string text) 'project)))])
    (unless (equal? (model-family f) "factory") (error 'language "需要 Factory 工程"))
    (open-engineering path (json:make-object [epoch #f] [aliases '()]) f text)))
(define (audit files)
  (define entities (schema-entities factory-schema))
  (define scoped (scoped-fields))
  (define typed 0) (define constants 0) (define text '())
  (define (inventory e)
    (define tag (entity-id e))
    (for-each (lambda (f)
      (define t (cadddr f))
      (cond [(and (pair? t) (eq? 'ref (car t)))
             (if (exists symbol? (cdr t)) (set! typed (+ 1 typed)) (set! constants (+ 1 constants)))]
            [(and (eq? 'text t) (not (exists (lambda (d) (and (eq? tag (car d)) (eq? (cadr f) (cadr d)))) scoped)))
             (set! text (cons (list (symbol->string tag) (symbol->string (cadr f)) (caddr f)) text))])) (entity-fields e)))
  (define (scan file)
    (define s (open-file-session file)) (define g (session-index s))
    (define links (apply append (map (lambda (n) (outgoing g (get n 'path))) (index-nodes g))))
    (json:make-object [file file] [analysis (static-review (session-model s))] [nodes (length (index-nodes g))] [edges (length links)]
      [scopedEdges (length (filter (lambda (e) (eq? 'scoped (get e 'kind))) links))]))
  (for-each inventory entities)
  (json:make-object [metamodel (schema-version factory-schema)] [entities (length entities)]
    [typedReferenceFields typed] [enumFields constants] [scopedTextFields (length scoped)]
    [quantities (quantity-catalog #f)] [otherTextFields (reverse text)] [models (map scan files)]))
(define (run args)
  (match args
    [("audit" . ,files) (audit files)]
    [("link" ,file . ,locks)
     (unless (<= (length locks) 1) (error 'language "link BUNDLE [PRIOR-RESULT.json]"))
     (let-values ([(f origin) (link-modules (load-file file)
       (and (pair? locks) (or (json:ref (parse-json (load-file (car locks))) 'lock #f)
                              (error 'language "需要原模块锁"))))])
       (json:extend-object origin [source (project-source f)] [manifest (factory-manifest f)]))]
    [("inspect" ,file ,recipe ,step)
     (session-inspect (open-file-session file) `(("recipe" ,recipe) ("op" ,step)) #f)]
    [("check" ,file ,rules)
     (let ([request (parse-json (load-file rules))])
       (exact-keys! request '(policies) '(policies))
       (session-check (open-file-session file) (json:ref request 'policies #f)))]
    [("diff" ,a ,b)
     (let* ([left (open-file-session a)] [right (open-file-session b left)])
       (unless (equal? (factory-name (session-model left)) (factory-name (session-model right)))
         (error 'language "不跨厂推断差异"))
       (json:make-object [comparison "path-only"] [compilation (compilation-report left right)]
                         [analysis (static-review (session-model right))] [diff (session-diff left right '())]))]
    [,_ (error 'language "link BUNDLE [PRIOR-RESULT.json] | audit [FACTORY ...] | inspect FACTORY RECIPE STEP | check FACTORY RULES.json | diff BEFORE AFTER")]))
(let ([r (run (command-line-arguments))])
  (display (render-json r)) (newline)
  (unless (json:ref r 'valid #t) (exit 1)))
