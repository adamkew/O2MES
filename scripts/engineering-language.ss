;; Local read-only entry point. No Studio server or project database.
(import (chezscheme) (swish imports))
(library-directories (cons (cd) (library-directories)))
(import (mes engineering-session) (mes engineering-index) (mes engineering-policy)
        (only (mes metamodel) schema-entities schema-version entity-id entity-fields)
        (only (mes factory model) factory-schema factory-name get)
        (only (mes workbench) project-model model-family)
        (only (mes protocol) render-json parse-json))
(define (load-file path) (call-with-input-file path get-string-all))
(define (open-file-session path)
  (let* ([text (load-file path)] [f (project-model text)])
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
    (json:make-object [file file] [nodes (length (index-nodes g))] [edges (length links)]
      [scopedEdges (length (filter (lambda (e) (eq? 'scoped (get e 'kind))) links))]))
  (for-each inventory entities)
  (json:make-object [metamodel (schema-version factory-schema)] [entities (length entities)]
    [typedReferenceFields typed] [enumFields constants] [scopedTextFields (length scoped)]
    [otherTextFields (reverse text)] [models (map scan files)]))
(define (run args)
  (match args
    [("audit" . ,files) (audit files)]
    [("inspect" ,file ,recipe ,step)
     (session-inspect (open-file-session file) `(("recipe" ,recipe) ("op" ,step)) #f)]
    [("check" ,file ,rules)
     (let ([request (parse-json (load-file rules))])
       (exact-keys! request '(policies) '(policies))
       (session-check (open-file-session file) (json:ref request 'policies #f)))]
    [("diff" ,a ,b)
     (let ([left (open-file-session a)] [right (open-file-session b)])
       (unless (equal? (factory-name (session-model left)) (factory-name (session-model right)))
         (error 'language "不跨厂推断差异"))
       (json:make-object [comparison "path-only"] [diff (session-diff left right '())]))]
    [,_ (error 'language "audit [FACTORY ...] | inspect FACTORY RECIPE STEP | check FACTORY RULES.json | diff BEFORE AFTER")]))
(let ([r (run (command-line-arguments))])
  (display (render-json r)) (newline)
  (unless (json:ref r 'valid #t) (exit 1)))
