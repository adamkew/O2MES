#!chezscheme
(import (chezscheme) (swish erlang) (swish io)
        (mes model) (mes live) (mes deployment) (mes http) (mes studio) (mes production))

;; Production commands and activation share a single serialized writer.
(define (main http-port tcp-port dir model-path scenario-path)
  (let* ([writer (make-project-writer dir (read-model model-path)
                   (call-with-input-file scenario-path get-string-all))]
         [parent self])
    (define (serve actual control)
      (serve-http! http-port "web/dist"
        (make-studio-handler model-path scenario-path dir actual control)))
    (cond
      [production? (serve #f (production-control writer))]
      [else
       (spawn&link
         (lambda () (serve-requests! writer tcp-port
                      (lambda (port control) (send parent (vector 'ready port control))))))
       (receive [#(ready ,actual ,control) (serve actual control)])])))

(let ([args (cdr (command-line))])
  (main (string->number (car args)) (string->number (cadr args))
        (caddr args) (cadddr args) (list-ref args 4)))
