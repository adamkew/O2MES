;; Both model families use the same Studio envelope. All playback projections
;; are observed at a verified command boundary, including simultaneous reports.
(library (mes workbench)
  (export project-model model-family project-datum project-source project-compiled
          project-preview project-playback project-check project-compile-json)
  (import (chezscheme) (swish json) (mes metamodel) (mes representation)
          (mes protocol) (mes model) (mes analysis) (mes engine) (mes calendar) (mes journal)
          (only (mes factory model) factory? factory-schema compile-factory factory-datum get)
          (only (mes factory flow) fresh)
          (only (mes factory domain) factory-transition)
          (only (mes factory runtime) simulate-factory!)
          (only (mes factory analysis) factory-result))

  (define (project-model source)
    (let ([d (read-one (open-input-string source) 'project)])
      (if (and (pair? d) (eq? 'factory (car d))) (compile-factory d) (compile-model d))))
  (define (model-family m) (if (factory? m) "factory" "plant"))
  (define (project-datum m) (if (factory? m) (factory-datum m) (model->datum m)))
  (define (project-compile-json family obj)
    (if (equal? family "factory")
        (compile-factory (json->instance factory-schema obj))
        (compile-model (json->instance manufacturing obj))))
  (define (project-source m)
    (if (not (factory? m)) (model-source m)
        (parameterize ([print-unicode #t] [print-length #f] [print-level #f])
          (call-with-string-output-port
            (lambda (p)
              (let ([d (factory-datum m)])
                (fprintf p "(factory ~s ~s" (cadr d) (caddr d))
                (for-each
                  (lambda (x)
                    (if (eq? (car x) 'recipe)
                        (begin
                          (fprintf p "\n  (recipe ~s ~s" (cadr x) (caddr x))
                          (for-each (lambda (op) (fprintf p "\n    ~s" op)) (cdddr x))
                          (display ")" p))
                        (fprintf p "\n  ~s" x))) (cdddr d))
                (display ")\n" p)))))))
  (define (project-compiled m)
    (if (not (factory? m)) (compiled m)
        (json:make-object [ok #t] [source (project-source m)] [schema (schema-info factory-schema)]
          [model (instance->json factory-schema (factory-datum m))])))

  (define (factory-frame s)
    (define (order x)
      (json:make-object [id (get x 'id)] [sku (get x 'sku)] [qty (get x 'qty)]
        [good (get x 'good)] [start (get x 'start)] [due (get x 'due)] [closed (get x 'closed)]))
    (json:make-object [time_ms (get s 'time)] [seq (get s 'seq)]
      [orders (map order (get s 'orders))] [serial (get s 'serial)]
      [wip_count (length (get s 'lots))] [scrap (get s 'scrap)] [reworked (get s 'reworked)]
      [offline (map car (get s 'offline))]
      [tokens (map (lambda (r) (get r 'token)) (get s 'runs))]))
  (define (project-playback id db m scenario mode)
    (if (not (factory? m)) (playback id db m scenario mode)
        (let* ([frames '()]
               [s (replay-kernel (factory-datum m) (fresh m) (lambda (s) (get s 'seq))
                    (lambda (s t cmd) (factory-transition m s t cmd)) db mode
                    (lambda (s first time request cmd events)
                      (set! frames (cons (factory-frame s) frames))))]
               [status (factory-result m s mode db)]
               [events (json:ref status 'events #f)] [model (json:ref status 'model #f)])
          (json:delete! status 'events)
          (json:delete! status 'model)
          (json:make-object [ok #t] [id id] [model model] [source (project-source m)]
            [scenario scenario] [schema (schema-info factory-schema)]
            [status status] [events events] [frames (reverse frames)]))))
  (define (project-preview id path m script replay?)
    (if (not (factory? m)) (run-scenario id path m script replay?)
        (let* ([input (and (not replay?) (read-scenario-port (open-input-string script) 'scenario))]
               [db ((if replay? open-existing-journal open-journal) path (factory-datum m) 'simulation)])
          (dynamic-wind void
            (lambda ()
              (unless replay? (simulate-factory! m db input))
              (project-playback id db m script 'simulation))
            (lambda () (close-journal! db))))))

  (define (project-check m script baseline)
    (if (not (factory? m)) (experiment m script baseline)
        (let* ([run (project-preview "" ":memory:" m script #f)] [s (json:ref run 'status #f)]
               [complete (json:ref s 'fulfilled #f)]
               [offline (json:ref s 'offline #f)] [held (json:ref s 'recalls #f)])
          (json:make-object [ok #t] [candidate
            (json:make-object [version (caddr (factory-datum m))] [seq (json:ref s 'seq #f)]
              [time_ms (json:ref s 'time_ms #f)] [serial (json:ref s 'serial #f)]
              [open (length (json:ref s 'wip #f))] [offline offline] [held held]
              [fulfilled complete] [publishable (and complete (null? offline) (null? held))])])))))
