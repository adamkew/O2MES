;; Examiner-only, fixed offline rehearsal. Each invocation is a new process.
(import (chezscheme) (swish imports))
(library-directories (cons (cd) (library-directories)))
(import (tests proposal-lab) (tests proposal-q7) (only (mes metamodel) read-one)
        (only (mes workbench) project-source))
(define (restore path) (lab-restore (call-with-input-file path get-string-all)))
(define (run args)
  (cond [(equal? args '("blank")) (lab-export (k0))]
        [(equal? args '("partial")) (lab-export (k1))]
        [(equal? args '("pause")) (lab-export (k2))]
        [(and (= (length args) 2) (equal? "inspect" (car args)))
         (call-with-string-output-port (lambda (p) (pretty-print (lab-inspect (restore (cadr args))) p)))]
        [(and (= (length args) 2) (equal? "cancel" (car args)))
         (lab-export (lab-cancel (restore (cadr args)) 'all))]
        [(and (= (length args) 2) (equal? "continue" (car args)))
         (let* ([s (restore (cadr args))] [next (k4 s)] [prior (lab-undo next)])
           (assert (equal? (lab-export prior) (lab-export (lab-cancel s 'all))))
           (assert (equal? (lab-export next) (lab-export (lab-redo prior))))
           (lab-export next))]
        [(and (= (length args) 3) (equal? (car args) "discard-source-and-complete"))
         (let* ([s (restore (cadr args))]
                [remaining (call-with-input-file (caddr args) (lambda (p) (read-one p (caddr args))))])
           (project-source (lab-compile (k5 s remaining))))]
        [else (error 'proposal "blank | partial | pause | inspect FILE | cancel FILE | continue FILE | discard-source-and-complete FILE REMAINING")]))
(parameterize ([print-length #f] [print-level #f] [print-unicode #t] [print-graph #f])
  (display (run (command-line-arguments))) (newline))
