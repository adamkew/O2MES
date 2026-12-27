;; Read-only offline engineering commands. Output is never saved by this tool.
(import (chezscheme) (swish imports))
(library-directories (cons (cd) (library-directories)))
(import (mes product-family) (mes engineering-impact) (mes engineering-preflight)
        (mes factory model) (only (mes metamodel) read-one))
(define (datum file) (call-with-input-file file (lambda (p) (read-one p file))))
(define (run args)
  (cond
    [(and (memv (length args) '(4 5)) (equal? (car args) "preflight"))
     (apply preflight-products (read-factory (cadr args)) (datum (caddr args)) (datum (cadddr args))
            (map string->number (cddddr args)))]
    [(and (= (length args) 3) (equal? (car args) "impact"))
     (engineering-impact (read-factory (cadr args)) (read-factory (caddr args)))]
    [(and (>= (length args) 5) (member (car args) '("preview" "render")))
     (let* ([f (read-factory (cadr args))] [catalog (datum (caddr args))]
            [old (datum (cadddr args))] [new (datum (list-ref args 4))]
            [candidate (configure-products f catalog old new)] [impact (engineering-impact f candidate)])
       (if (equal? "preview" (car args))
           (begin
             (unless (= 5 (length args)) (error 'product-family "预览不接收额外参数"))
             (cons* (list 'prior old) (list 'next new) impact))
           (begin
             (unless (and (null? (get impact 'review))
                          (equal? (list-sort string<? (get impact 'products))
                                  (list-sort string<? (list-tail args 5))))
               (error 'product-family "请核对额外审查项与全部受影响成品" (get impact 'review) (get impact 'products)))
             (factory-datum candidate))))]
    [else (error 'product-family "preflight FACTORY CATALOG CURRENT [BUDGET] | impact OLD NEW | preview FACTORY CATALOG PRIOR NEXT | render FACTORY CATALOG PRIOR NEXT [AFFECTED_SKU ...]")]))
(parameterize ([print-length #f] [print-level #f] [print-graph #f] [print-unicode #t])
  (pretty-print (run (command-line-arguments))))
