;; The field address is a single data expression, never executable code.
(import (chezscheme) (swish imports))
(library-directories (cons (cd) (library-directories)))
(import (mes engineering-origin) (only (mes metamodel) read-one))
(define (datum path) (call-with-input-file path (lambda (p) (read-one p path))))
(define (run args)
  (cond [(and (>= (length args) 3) (equal? (car args) "list"))
         (apply engineering-origins (datum (cadr args)) (caddr args) (map datum (cdddr args)))]
        [(and (>= (length args) 4) (equal? (car args) "field"))
         (apply engineering-origin (datum (cadr args)) (caddr args)
                (read-one (open-input-string (cadddr args)) 'target) (map datum (cddddr args)))]
        [else (error 'engineering-origin "list PACK RECIPE [PLAN ...] | field PACK RECIPE TARGET [PLAN ...]")]))
(parameterize ([print-length #f] [print-level #f] [print-graph #f] [print-unicode #t])
  (pretty-print (run (command-line-arguments))))
