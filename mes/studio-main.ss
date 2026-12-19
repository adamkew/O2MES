#!chezscheme
(import (chezscheme) (swish erlang) (swish io)
        (mes model) (mes live) (mes deployment) (mes http) (mes studio) (mes production))

;; Production commands and activation share a single serialized writer.
(define (main http-port tcp-port dir model-path scenario-path)
  (let* ([model (read-model model-path)]
         [scenario (call-with-input-file scenario-path get-string-all)]
         [writer (make-project-writer dir model scenario)]
         [parent self])
    (define (serve control)
      (serve-http! http-port "web/dist" (make-studio-handler model scenario dir control)))
    (cond
      [production? (serve (production-control writer))]
      [else
       (spawn&link
         (lambda () (serve-requests! writer tcp-port
                      (lambda (port control) (send parent (vector 'ready control))))))
       (receive [#(ready ,control) (serve control)])])))

(let ([args (cdr (command-line))])
  (main (string->number (car args)) (string->number (cadr args))
        (caddr args) (cadddr args) (list-ref args 4)))
