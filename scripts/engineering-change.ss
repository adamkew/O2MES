;; All inputs are single data expressions. Print only after all checks pass.
(import (chezscheme) (swish imports))
(library-directories (cons (cd) (library-directories)))
(import (mes engineering-change) (mes engineering-preflight) (only (mes factory model) read-factory factory-datum)
        (only (mes metamodel) read-one))
(define (datum path) (call-with-input-file path (lambda (p) (read-one p path))))
(define (run args)
  (define (mode? name n) (and (= (length args) (+ n 1)) (equal? name (car args))))
  (cond [(or (mode? "preflight" 1) (mode? "preflight" 2))
         (apply preflight-engineering (datum (cadr args)) (map string->number (cddr args)))]
        [(mode? "register" 4)
         (apply register-engineering (read-factory (cadr args)) (map datum (cddr args)))]
        [(mode? "forecast" 2) (apply forecast-engineering (map datum (cdr args)))]
        [(mode? "prepare" 2) (apply prepare-engineering (map datum (cdr args)))]
        [(mode? "review" 1) (review-engineering (datum (cadr args)))]
        [(mode? "apply" 3) (apply apply-engineering (map datum (cdr args)))]
        [(mode? "verify" 2) (factory-datum (apply verify-engineering (map datum (cdr args))))]
        [(mode? "rebuild" 1) (factory-datum (rebuild-engineering (datum (cadr args))))]
        [(mode? "show" 2) (engineering-materials (datum (cadr args)) (string->symbol (caddr args)))]
        [else (error 'engineering-change
                "register FACTORY CATALOG SELECTION SOURCES | preflight PACK [BUDGET] | forecast PACK ESTIMATE | prepare PACK CHANGE | review PLAN | apply PACK CHANGE PLAN | verify PLAN RECEIVED | rebuild PACK | show PACK sources|catalog|selection|base|worksheet|dependencies|timing")]))
(parameterize ([print-length #f] [print-level #f] [print-graph #f] [print-unicode #t])
  (pretty-print (run (command-line-arguments))))
