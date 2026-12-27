;; One non-executable address. Reports are not approval or a new Factory.
(import (chezscheme) (swish imports))
(library-directories (cons (cd) (library-directories)))
(import (mes engineering-parameter) (only (mes metamodel) read-one) (only (mes factory model) get))
(define (datum path) (call-with-input-file path (lambda (p) (read-one p path))))
(define (target text) (read-one (open-input-string text) 'target))
(define (run args)
  (cond [(and (= (length args) 3) (equal? (car args) "show"))
         (engineering-parameter (datum (cadr args)) (target (caddr args)))]
        [(and (memv (length args) '(4 5)) (equal? (car args) "compare"))
         (apply compare-parameter (datum (cadr args)) (datum (caddr args))
                (target (cadddr args)) (map datum (cddddr args)))]
        [else (error 'engineering-parameter "show SOURCE TARGET | compare BEFORE AFTER TARGET [CONTROL]")]))
(parameterize ([print-length #f] [print-level #f] [print-graph #f] [print-unicode #t])
  (let ([r (run (command-line-arguments))])
    (pretty-print r)
    (when (eq? 'compile-rejected (get r 'status)) (exit 2))))
