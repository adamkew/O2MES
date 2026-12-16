#!chezscheme
(import (chezscheme) (swish erlang) (swish io)
        (mes model) (mes live) (mes journal) (mes http) (mes studio))

;; Start both loopback listeners under one process. The UI always talks to
;; the live writer pinned to this project, never a draft or simulation DB.
(define (main http-port tcp-port dir model-path scenario-path)
  (let* ([model (read-model model-path)]
         [db (open-journal (path-combine dir "live.db") (model->datum model) 'live)]
         [parent self])
    (spawn&link
      (lambda () (serve-with-ready! model db tcp-port
                   (lambda (port) (send parent (vector 'ready port))))))
    (receive
      [#(ready ,actual)
       (serve-http! http-port "web/dist"
         (make-studio-handler model-path scenario-path dir actual))])))

(let ([args (cdr (command-line))])
  (main (string->number (car args)) (string->number (cadr args))
        (caddr args) (cadddr args) (list-ref args 4)))
