#!chezscheme
(import (chezscheme))
;; Resolve project libraries relative to bin/mes, leaving user paths relative to cwd.
(library-directories (list (path-parent (path-parent (car (command-line))))))
(import (swish json)
        (mes model) (mes journal) (mes calendar) (mes engine)
        (mes simulation) (mes live) (mes protocol))

(define usage "Usage:
  mes check MODEL
  mes simulate MODEL SCENARIO [DB]
  mes replay MODEL DB live|simulation
  mes serve MODEL DB PORT
  mes send PORT JSON")

(define (with-db opener model path mode proc)
  (let ([db (opener path (model->datum model) mode)])
    (dynamic-wind void (lambda () (proc db)) (lambda () (close-journal! db)))))

(define (port-number text)
  (let ([n (string->number text)])
    (unless (and (fixnum? n) (<= 0 n 65535)) (error 'mes "invalid TCP port" text))
    n))

(define (main args)
  (let ([n (length args)] [op (and (pair? args) (car args))])
    (cond
      [(and (equal? op "check") (= n 2))
       (model-info (read-model (cadr args)))]
      [(and (equal? op "simulate") (memv n '(3 4)))
       (let ([model (read-model (cadr args))] [scenario (read-scenario (caddr args))])
         (with-db open-journal model (if (= n 4) (cadddr args) ":memory:") 'simulation
           (lambda (db)
             (snapshot model (engine-state (simulate! model db scenario)) 'simulation))))]
      [(and (equal? op "replay") (= n 4))
       (let ([model (read-model (cadr args))] [path (caddr args)]
             [mode (string->symbol (cadddr args))])
         (with-db open-existing-journal model path mode
           (lambda (db)
             (snapshot model (engine-state (restore-engine model db mode #f #f)) mode))))]
      [(and (equal? op "serve") (= n 4))
       (let ([model (read-model (cadr args))] [port (port-number (cadddr args))])
         (with-db open-journal model (caddr args) 'live (lambda (db) (serve! model db port))))]
      [(and (equal? op "send") (= n 3))
       (send-request (port-number (cadr args)) (caddr args))]
      [else (display usage) (newline)
            (exit (if (member op '("--help" "-h")) 0 1))])))

(guard (e [else (if (condition? e) (display-condition e (current-error-port))
                    (write e (current-error-port)))
                (newline (current-error-port))
                (exit 1)])
  (let ([answer (main (cdr (command-line)))])
    (display (render-json answer))
    (newline)
    (unless (json:ref answer 'ok #f) (exit 1))))
