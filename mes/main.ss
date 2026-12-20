#!chezscheme
(import (chezscheme))
;; Resolve project libraries relative to bin/mes, leaving user paths relative to cwd.
(library-directories (list (path-parent (path-parent (car (command-line))))))
(import (swish json)
        (mes metamodel) (mes representation) (mes model) (mes plan) (mes journal) (mes calendar) (mes engine)
        (mes analysis) (mes simulation) (mes live) (mes protocol) (only (mes factory model) read-factory compose-units)
        (mes factory service) (only (mes workbench) project-compiled project-check))

(define usage "Usage:
  mes metamodel [SCHEMA [INSTANCE]]
  mes check MODEL
  mes plan MODEL
  mes validate MODEL SCENARIO [BASELINE_MODEL]
  mes simulate MODEL SCENARIO [DB]
  mes replay MODEL DB live|simulation
  mes serve MODEL DB PORT
  mes factory MODEL SCENARIO [DB]
  mes factory-compile MODEL
  mes factory-compose MODEL UNIT_BUNDLE
  mes factory-validate MODEL SCENARIO [BASELINE_MODEL]
  mes factory-study MODEL SCENARIO
  mes factory-replay MODEL DB live|simulation
  mes factory-serve MODEL DB PORT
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
      [(and (equal? op "metamodel") (memv n '(1 2 3)))
       (let ([s (if (= n 1) manufacturing (read-schema (cadr args)))])
         (if (= n 3)
             (json:extend-object (schema-info s)
               [instance (instance->json s (validate-instance s
                 (call-with-input-file (caddr args) (lambda (p) (read-one p (caddr args))))))])
             (schema-info s)))]
      [(and (equal? op "check") (= n 2))
       (model-info (plan-source (model->plan (read-model (cadr args)))))]
      [(and (equal? op "validate") (memv n '(3 4)))
       (experiment (read-model (cadr args))
         (call-with-input-file (caddr args) get-string-all)
         (and (= n 4) (read-model (cadddr args))))]
      [(and (equal? op "plan") (= n 2))
       (plan-info (model->plan (read-model (cadr args))))]
      [(and (equal? op "factory-compile") (= n 2))
       (project-compiled (read-factory (cadr args)))]
      [(and (equal? op "factory-compose") (= n 3))
       (project-compiled (compose-units (read-factory (cadr args))
         (call-with-input-file (caddr args) (lambda (p) (read-one p (caddr args))))))]
      [(and (equal? op "factory-validate") (memv n '(3 4)))
       (project-check (read-factory (cadr args))
         (call-with-input-file (caddr args) get-string-all)
         (and (= n 4) (read-factory (cadddr args))))]
      [(and (equal? op "factory") (memv n '(3 4)))
       (factory-simulate (read-factory (cadr args)) (read-scenario (caddr args))
                         (if (= n 4) (cadddr args) ":memory:"))]
      [(and (equal? op "factory-study") (= n 3))
       (factory-study (read-factory (cadr args)) (read-scenario (caddr args)) #f)]
      [(and (equal? op "factory-replay") (= n 4))
       (factory-replay (read-factory (cadr args)) (caddr args) (string->symbol (cadddr args)))]
      [(and (equal? op "factory-serve") (= n 4))
       (factory-serve (read-factory (cadr args)) (caddr args) (port-number (cadddr args)))]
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
