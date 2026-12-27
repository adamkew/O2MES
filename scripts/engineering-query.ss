;; Local, read-only queries on complete native Factory proposals.
(import (chezscheme) (swish imports))
(library-directories (cons (cd) (library-directories)))
(import (mes engineering-query) (mes engineering-references) (only (mes factory model) read-factory factory-name row get))
(define (load-query file) (make-engineering-query (read-factory file)))
(define (usage)
  (error 'engineering-query "operation FACTORY RECIPE STEP | references FACTORY RECIPE STEP | rename-preview FACTORY RECIPE STEP NEW | rename-check FACTORY RECIPE STEP NEW CANDIDATE | standard FACTORY ID [REVISION] | compare BEFORE AFTER ID"))
(define (run args)
  (cond
    [(and (= (length args) 4) (equal? (car args) "references"))
     (operation-references (load-query (cadr args)) (caddr args) (cadddr args))]
    [(and (= (length args) 5) (equal? (car args) "rename-preview"))
     (apply preview-step-rename (load-query (cadr args)) (cddr args))]
    [(and (= (length args) 6) (equal? (car args) "rename-check"))
     (check-step-rename (load-query (cadr args)) (caddr args) (cadddr args) (list-ref args 4)
                        (read-factory (list-ref args 5)))]
    [(and (= (length args) 4) (equal? (car args) "operation"))
     (query-operation (load-query (cadr args)) (caddr args) (cadddr args))]
    [(and (memv (length args) '(3 4)) (equal? (car args) "standard"))
     (let ([revision (and (pair? (cdddr args)) (or (string->number (cadddr args)) (usage)))])
       (query-standard (load-query (cadr args)) (caddr args) revision))]
    [(and (= (length args) 4) (equal? (car args) "compare"))
     (let ([a (load-query (cadr args))] [b (load-query (caddr args))] [id (cadddr args)])
       (unless (equal? (factory-name (query-factory a)) (factory-name (query-factory b)))
         (error 'engineering-query "不能跨厂推断工程影响"))
       ;; Two independent lookups, not evidence of identity across edits.
       (row 'before (query-standard a id) 'after (query-standard b id)))]
    [else (usage)]))
(parameterize ([print-length #f] [print-level #f] [print-graph #f] [print-unicode #t])
  (pretty-print (run (command-line-arguments))))
