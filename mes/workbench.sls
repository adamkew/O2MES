;; Both model families use the same Studio envelope. All playback projections
;; are observed at a verified command boundary, including simultaneous reports.
(library (mes workbench)
  (export project-model model-family project-datum project-source project-compiled
          project-preview project-preview-through project-playback project-check project-compile-json)
  (import (chezscheme) (swish json) (mes metamodel) (mes representation)
          (mes protocol) (mes model) (mes analysis) (mes engine) (mes calendar) (mes journal)
          (only (mes factory model) factory? factory-schema compile-factory factory-datum get)
          (only (mes factory mom states) machine-state attempt-phase)
          (mes factory scene)
          (only (mes factory evolution) replay-versioned read-windows)
          (only (mes factory runtime) simulate-factory-through!)
          (only (mes factory manifest) factory-manifest)
          (only (mes factory analysis) factory-result factory-ir-info))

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
                    (if (memq (car x) '(recipe ontology operations execution layout unit-definition unit-instance invoke-unit))
                        (let ([n (case (car x) [(operations invoke-unit) 4] [(execution) 5] [(unit-instance) 6] [else 3])])
                          (fprintf p "\n  (~s" (car x))
                          (for-each (lambda (v) (fprintf p " ~s" v)) (list-head (cdr x) (- n 1)))
                          (for-each (lambda (op) (fprintf p "\n    ~s" op)) (list-tail x n))
                          (display ")" p))
                        (fprintf p "\n  ~s" x))) (cdddr d))
                (display ")\n" p)))))))
  (define (project-compiled m . stored)
    (if (not (factory? m)) (compiled m)
        (let ([manifest (if (null? stored) (factory-manifest m) (car stored))])
          (json:make-object [ok #t] [source (project-source m)] [schema (schema-info factory-schema)]
            [ir (factory-ir-info m)] [manifest manifest]
            [model (instance->json factory-schema (factory-datum m))]))))

  (define (factory-frame f s)
    (define (order x)
      (json:make-object [id (get x 'id)] [sku (get x 'sku)] [qty (get x 'qty)]
        [good (get x 'good)] [short (and (assq 'short x) (get x 'short))]
        [short_reason (and (assq 'short_reason x) (get x 'short_reason))]
        [start (get x 'start)] [due (get x 'due)] [closed (get x 'closed)]))
    (json:make-object [time_ms (get s 'time)] [seq (get s 'seq)]
      [orders (map order (get s 'orders))] [serial (get s 'serial)]
      [scene (scene-state f s)] [release (and (assq 'release s) (get s 'release))]
      [wip_count (length (get s 'lots))] [scrap (get s 'scrap)] [reworked (get s 'reworked)]
      [offline (map car (get s 'offline))]
      [equipment (map (lambda (r) (list (get r 'token)
                        (machine-state r (assoc (get r 'machine) (get s 'offline))))) (get s 'runs))]
      [attempts (map (lambda (r) (list (get r 'token) (attempt-phase r))) (get s 'runs))]
      [open_documents (map (lambda (d) (get d 'id)) (filter (lambda (d) (not (get d 'closed))) (get s 'documents)))]
      [open_cases (map (lambda (c) (get c 'id)) (filter (lambda (c) (not (get c 'closed))) (get s 'cases)))]
      [allocations (map (lambda (r) (get r 'assets)) (get s 'runs))]
      [tokens (map (lambda (r) (get r 'token)) (get s 'runs))]))
  ;; Typed trial inputs allow simultaneous edits to the model and the
  ;; existing simulation. Live evidence is never an editable fixture.
  (define (trial-inputs script)
    (define (scalar? v) (or (string? v) (and (fixnum? v) (<= (abs v) 9007199254740991))))
    (let ([entries (read-scenario-port (open-input-string script) 'scenario)])
      (and (for-all (lambda (e)
                      (let ([cmd (caddr e)])
                        (and (scalar? (car e)) (symbol? (car cmd)) (for-all scalar? (cdr cmd))))) entries)
           (map (lambda (e)
                  (let ([cmd (caddr e)])
                    (json:make-object [time (car e)] [request (cadr e)]
                                      [verb (symbol->string (car cmd))] [args (cdr cmd)]))) entries))))
  (define (project-playback id db m scenario mode)
    (if (not (factory? m)) (playback id db m scenario mode)
        (let* ([frames '()]
               [windows (and (eq? mode 'live) (read-windows db m))]
               [s (replay-versioned m db mode
                    (lambda (s first time request cmd events)
                      (let ([active (if windows (caddr (assv (get s 'release) windows)) m)])
                        (set! frames (cons (factory-frame active s) frames)))))]
               [status (factory-result m s mode db)]
               [events (json:ref status 'events #f)] [model (json:ref status 'model #f)])
          (json:delete! status 'events)
          (json:delete! status 'model)
          (json:make-object [ok #t] [id id] [model model] [source (project-source m)]
            [appCoverage (application-coverage status model)]
            [scenario scenario] [trial_inputs (and (eq? mode 'simulation) (trial-inputs scenario))]
            [schema (schema-info factory-schema)]
            [scene_models (if windows
                   (map (lambda (w)
                           (json:make-object [revision (car w)]
                             [model (instance->json factory-schema (factory-datum (caddr w)))])) windows) '())]
            [status status] [events events] [frames (reverse frames)]))))
  ;; Partial runs cannot be saved as archives or used as qualification results.
  (define (project-preview-through m script through)
    (unless (and (factory? m) (fixnum? through) (<= 0 through 9007199254740991))
      (error 'studio "请选择工厂模型和非负的试制时刻（毫秒）"))
    (preview "" ":memory:" m script #f through))
  (define (project-preview id path m script replay?)
    (preview id path m script replay? #f))
  (define (preview id path m script replay? through)
    (if (not (factory? m)) (run-scenario id path m script replay?)
        (let* ([input (and (not replay?) (read-scenario-port (open-input-string script) 'scenario))]
               [db ((if replay? open-existing-journal open-journal) path (factory-datum m) 'simulation)])
          (dynamic-wind void
            (lambda ()
              (unless replay? (simulate-factory-through! m db input through))
              (project-playback id db m script 'simulation))
            (lambda () (close-journal! db))))))

  ;; Coverage is computed from committed transitions of this exact app
  ;; revision. Successful production or a different app cannot satisfy it.
  (define (application-coverage status model)
    (define (ref x k) (json:ref x k #f))
    (define (app a)
      (define docs (filter (lambda (d) (and (equal? (ref d 'application) (ref a 'id))
                                          (= (ref d 'revision) (ref a 'revision))))
                           (ref (ref status 'execution) 'documents)))
      (define log (apply append (map (lambda (d) (ref d 'history)) docs)))
      (define (coverage e)
        (define records (filter (lambda (h) (equal? (ref e 'id) (ref h 'action))) log))
        (json:make-object [edge (ref e 'id)] [task (ref e 'task)] [kind (ref e 'kind)]
          [events (map (lambda (h) (ref h 'seq)) records)] [count (length records)]))
      (define edges (map coverage (ref a 'edges)))
      (define missing (map (lambda (e) (ref e 'edge)) (filter (lambda (e) (zero? (ref e 'count))) edges)))
      (json:make-object [id (ref a 'id)] [revision (ref a 'revision)] [edges edges] [missing missing]
        [documents (map (lambda (d) (ref d 'id)) docs)]
        [pass (and (ref status 'fulfilled) (pair? docs) (null? missing) (for-all (lambda (d) (ref d 'closed)) docs))]))
    (map app (ref model 'businessApps)))

  (define (project-check m script baseline)
    (define (preview model) (project-preview "" ":memory:" model script #f))
    (define (ref x key) (json:ref x key #f))
    (define (ir x) (ref (ref x 'status) 'ir))
    (define (summary model run)
      (let* ([s (ref run 'status)] [complete (ref s 'fulfilled)]
             [offline (ref s 'offline)] [held (ref s 'recalls)])
        (json:make-object [version (caddr (factory-datum model))] [seq (ref s 'seq)]
          [time_ms (ref s 'time_ms)] [serial (ref s 'serial)]
          [open (length (ref s 'wip))] [offline offline] [held held]
          [manifest (ref s 'manifest)] [verification (ref s 'verification)]
          [appCoverage (ref run 'appCoverage)]
          [fulfilled complete] [publishable (and complete (for-all (lambda (a) (ref a 'pass)) (ref run 'appCoverage)) (null? (ref s 'pending_releases)) (null? offline) (null? held)
                              (or (not (ref s 'operations)) (ref (ref s 'operations) 'settled)))])))
    (if (not (factory? m)) (experiment m script baseline)
        (let* ([run (preview m)] [candidate (summary m run)])
          (if baseline
              (let ([base (preview baseline)])
                (json:make-object [ok #t] [candidate candidate] [baseline (summary baseline base)]
                  [first_ir (first-change (ir base) (ir run))]
                  [first_event (first-change (ref base 'events) (ref run 'events))]
                  [first_frame (first-change (ref base 'frames) (ref run 'frames))]))
              (json:make-object [ok #t] [candidate candidate]))))))
