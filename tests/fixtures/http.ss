#!chezscheme
(import (chezscheme) (swish json) (mes http))

(define (handler method path body)
  (cond
    [(equal? path "/api/throw") (error 'handler "private details")]
    [(equal? path "/api/reject") (json:make-object [ok #f] [error "invalid command"])]
    [else
     (json:make-object [ok #t] [method (symbol->string method)] [path path] [body body])]))

(serve-http! 0 (cadr (command-line)) handler)
