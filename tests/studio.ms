(import (chezscheme) (swish imports) (swish mat) (tests support)
        (mes protocol) (mes studio) (mes model) (mes journal))

(define (start dir)
  (make-studio-handler (read-model "examples/plant.scm") (call-with-input-file "examples/shift.scm" get-string-all)
                       dir (lambda (msg) (parse-request msg) (json:make-object [ok #t]))))
(define (field obj key)
  (unless (hashtable-contains? obj key) (error 'studio-test "missing key" key))
  (json:ref obj key #f))
(define (call app method path payload)
  (let* ([body (if (string? payload) payload (render-json payload))]
         [reply (app method path body)])
    (parse-json (render-json reply))))
(define (accept obj)
  (unless (field obj 'ok) (error 'studio-test "unexpected rejection" (field obj 'error)))
  obj)
(define (reject obj)
  (assert (not (field obj 'ok)))
  (assert (positive? (string-length (field obj 'error)))))
(define (get studio path) (accept (call studio 'GET path "")))
(define (post studio path payload) (accept (call studio 'POST path payload)))
(define (workspace studio) (get studio "/api/projects/default/workspace"))
(define (runs studio) (field (get studio "/api/projects/default/runs") 'runs))
(define (compile-draft studio obj) (post studio "/api/projects/default/compile" obj))
(define (simulate studio model-source script)
  (post studio "/api/projects/default/simulate" (json:make-object [source model-source] [scenario script])))
(define (url id) (string-append "/api/projects/default/runs/" id))
(define (column rows key) (map (lambda (row) (field row key)) rows))

(define (with-handler dir proc)
  (let ([studio (start dir)])
    (dynamic-wind void (lambda () (proc studio)) (lambda () (studio)))))

(define (with-studio proc)
  (let ([dir (path-combine (osi_get_temp_directory)
               (format "studio-~a" (uuid->string (osi_make_uuid))))])
    (dynamic-wind
      (lambda () (mkdir dir))
      (lambda () (with-handler dir (lambda (studio) (proc studio dir))))
      (lambda ()
        (for-each (lambda (file) (delete-file (path-combine dir file))) (directory-list dir))
        (delete-directory dir)))))

(mat compiler-diagnostics-address-the-proposal-only (studio)
  (with-studio
    (lambda (studio dir)
      (define url "/api/projects/factory/compile")
      (define before (field (get studio "/api/projects/factory/workspace") 'project))
      (define (check payload code entities key)
        (let* ([r (call studio 'POST url payload)] [d (field r 'diagnostic)])
          (reject r)
          (assert (equal? code (field d 'code)))
          (assert (equal? entities (column (field d 'path) 'entity)))
          (assert (equal? key (field d 'field)))
          (assert (not (hashtable-contains? r 'model))) d))
      (define (source file old new)
        (let ([datum (call-with-input-file (string-append "examples/business/" file ".scm") read)])
          (parameterize ([print-unicode #t])
            (string-append "; 😀 (incoming-check \"直径\")\n" (format "~s" (subst new old datum))))))
      (define spec '(incoming-check "直径" "um" 10000 10100 "G1"))
      (define bad (subst "OP" "G1" spec))
      (define text (source "assurance" spec bad))
      (define d (check (json:make-object [source text]) "invalid-incoming-gauge"
                       '("operations" "incoming-plan" "incoming-check") "gauge"))
      (define span (field d 'range))
      (define good (post studio url (json:make-object [source (source "assurance" spec spec)])))
      (define model (field good 'model))
      (define plans (field (car (field model 'operations)) 'incomingPlans))
      ;; One non-BMP character before the form occupies two JS code units.
      (assert (equal? bad (read (open-input-string (substring text (- (field span 'start) 1) (- (field span 'end) 1))))))
      (json:set! (car (field (car plans) 'checks)) 'gauge "OP")
      (let ([other (check (json:make-object [model model]) "invalid-incoming-gauge"
                          '("operations" "incoming-plan" "incoming-check") "gauge")])
        (assert (not (field other 'range)))
        (assert (equal? (column (field d 'path) 'value) (column (field other 'path) 'value))))
      (let* ([raw (source "flange" '(test "state" "=" "accepted") '(test "state" "=" "running"))]
             [why (check (json:make-object [source raw]) "impossible-transition"
                         '("define-application" "define-transition") "from")]
             [rules (field why 'rules)])
        (assert (equal? '("允许投料" "本厂小批") (column rules 'name)))
        (for-each (lambda (rule)
                    (let* ([span (field rule 'range)]
                           [slice (substring raw (- (field span 'start) 1) (- (field span 'end) 1))])
                      (assert (equal? (list 'define-rule (field rule 'name))
                                      (list-head (read (open-input-string slice)) 2))))) rules))
      (check (json:make-object [source (source "transfer" '(stage "独立放行" "检验岗" "authorize" "-" (after-ms 5000 "调度岗"))
                                                         '(stage "独立放行" "机加岗" "authorize" "-"))])
             "no-independent-actor" '("workflow" "stage") "skill")
      (check (json:make-object [source (source "shenzhen" '(dose "OIL" 3 "manual") '(dose "OIL" 4 "manual"))])
             "material-balance" '("recipe" "op") "id")
      (let ([bad (call studio 'POST url (json:make-object [source "(factory bad)"]))])
        (reject bad) (assert (not (hashtable-contains? bad 'diagnostic))))
      (let ([after (field (get studio "/api/projects/factory/workspace") 'project)])
        (assert (= (field before 'generation) (field after 'generation)))
        (assert (equal? (field before 'source) (field after 'source)))))))

(mat factory-simulation (studio)
  (with-studio
    (lambda (studio dir)
      (let* ([inputs (get studio "/api/projects/factory/workspace")] [cases (field (field inputs 'project) 'cases)]
             [body (json:make-object [source (field inputs 'source)] [scenario (field (car cases) 'scenario)])]
             [result (field (post studio "/api/projects/factory/preview" body) 'status)])
        (assert (equal? (column cases 'id)
                  (append (map (lambda (i) (format "S~2,'0d" (+ 1 i))) (iota 20))
                          '("P19" "P20" "P21" "P22" "O01"))))
        (assert (= 100 (field result 'serial)))
        (assert (field result 'fulfilled))
        (reject (call studio 'POST "/api/projects/default/preview" body))
        (let ([study "/api/projects/factory/factory-study"])
          (reject (call studio 'POST study body))
          (json:set! body 'asset #f)
          (reject (call studio 'POST "/api/projects/default/factory-study" body))
          (let* ([ranked (field (post studio study body) 'trials)]
                 [asset (field (car ranked) 'copy_of)])
            (assert (<= 1 (length ranked) 5))
            (json:set! body 'asset asset)
            (assert (equal? (list asset) (column (field (post studio study body) 'trials) 'copy_of)))))
        (json:set! body 'source "(factory bad)")
        (reject (call studio 'POST "/api/projects/factory/preview" body))))))

(mat preview-frames (studio)
  (with-studio
    (lambda (studio dir)
      (define project (workspace studio))
      (define source (field project 'source))
      (let ([sample project])
        (assert (equal? "" (field sample 'id)))
        (assert (= 17 (length (field sample 'events))))
        (let ([frames (field sample 'frames)])
          ;; Only the state at the end of each committed batch is visible.
          (assert (equal? (column frames 'seq) '(2 3 4 5 7 9 11 13 14 16 17)))
          (assert (equal? (column frames 'time_ms)
                          '(0 1000 2000 9000 10000 14000 15000 21000 24000 24000 30000)))
          (assert (equal? (column (field (car frames) 'orders) 'token) '(2)))
          (assert (null? (field (list-ref frames 3) 'orders)))
          (assert (equal? (field (list-ref frames 3) 'blocked) '("QA")))
          (let ([frame (list-ref frames 4)])
            (assert (equal? (field frame 'blocked) '("QA")))
            (assert (equal? (column (field frame 'orders) 'id) '("WO-1" "WO-2")))
            (assert (equal? (column (field frame 'orders) 'phase) '("waiting" "running"))))
          (assert (null? (field (list-ref frames 6) 'blocked)))
          (assert (equal? (column (field (list-ref frames 6) 'orders) 'id) '("WO-1")))
          (assert (equal? (column (field (list-ref frames 8) 'orders) 'phase) '("waiting")))
          (assert (equal? (column (field (list-ref frames 9) 'orders) 'phase) '("done" "running"))))
        (assert (= 30000 (field (field sample 'status) 'time_ms))))
      (assert (null? (runs studio)))
      ;; A resource may have the same identifier as a job. A block is not a job
      ;; update, and fail/retry in the same millisecond are separate commits.
      (let* ([script "(scenario (at 0 \"r\" (release \"CNC\" \"shaft\"))
                                 (at 1 \"b\" (block \"CNC\"))
                                 (at 1 \"f\" (fail \"CNC\" 2 \"bad\"))
                                 (at 1 \"u\" (retry \"CNC\")))"]
             [preview (post studio "/api/projects/default/preview" (json:make-object [source source] [scenario script]))]
             [frames (field preview 'frames)])
        (assert (equal? (column frames 'seq) '(2 3 4 5)))
        (assert (equal? (column frames 'time_ms) '(0 1 1 1)))
        (assert (equal? (column frames 'blocked) '(() ("CNC") ("CNC") ("CNC"))))
        (assert (null? (field (cadr frames) 'orders)))
        (assert (equal? (column (field (caddr frames) 'orders) 'failure) '("bad")))
        (assert (equal? (column (field (cadddr frames) 'orders) 'phase) '("waiting")))
        (assert (equal? (render-json (field (cadddr frames) 'orders))
                        (render-json (field (field preview 'status) 'orders))))))))

(mat draft-round-trip (studio)
  (with-studio
    (lambda (studio dir)
      (define project (workspace studio))
      (define source (field project 'source))
      (define model (field project 'model))
      (assert (equal? "精密加工单元" (field model 'name)))
      (assert (equal? "CNC" (field (car (field model 'resources)) 'id)))
      (let* ([route (car (field model 'routes))] [step (car (field route 'steps))])
        (assert (= 10000 (field step 'duration)))
        (assert (equal? source (field (compile-draft studio (json:make-object [model model])) 'source)))
        (json:set! step 'duration 12000)
        (let ([edited (compile-draft studio (json:make-object [model model]))])
          (assert (equal? (render-json edited)
                          (render-json (compile-draft studio (json:make-object [source (field edited 'source)])))))
          (assert (not (equal? source (field edited 'source))))
          (let* ([draft (json:make-object [source (field edited 'source)]
                          [scenario "(scenario (at 0 \"r\" (release \"one\" \"shaft\")))"])]
                 [preview (post studio "/api/projects/default/preview" draft)])
            (assert (equal? "" (field preview 'id)))
            (assert (equal? (column (field preview 'frames) 'seq) '(2 4 5)))
            (assert (equal? (column (field (cadr (field preview 'frames)) 'orders) 'step) '("inspect")))
            (assert (= 18000 (field (field preview 'status) 'time_ms)))
            (assert (equal? (field edited 'source) (field preview 'source)))
            (assert (equal? (field draft 'scenario) (field preview 'scenario)))
            (assert (= 30000 (field (field (workspace studio) 'status) 'time_ms)))
            (assert (null? (runs studio))))
          (assert (equal? source (field (workspace studio) 'source))))))))

(mat reject-invalid-requests (studio)
  (with-studio
    (lambda (studio dir)
      (define project (workspace studio))
      (define source (field project 'source))
      (define model (field project 'model))
      (for-each
        (lambda (payload) (reject (call studio 'POST "/api/projects/default/compile" payload)))
        (list "" "{}" "[]" "{bad}" (json:make-object [model 1])
              (json:make-object [source (string-append source "(plant)")])
              (json:make-object [source source] [model model])
              (json:make-object [source "(plant \"a\" 1 (resource \"M\" 1) (route \"R\" (step \"s\" \"BAD\" 1)))"])))
      (for-each
        (lambda (script)
          (reject (call studio 'POST "/api/projects/default/simulate"
                        (json:make-object [source source] [scenario script]))))
        '("(scenario) (scenario)" "(scenario (at 0 \"t\" (release \"A\" \"bad\")))"
          "(scenario (at 0 \"t\" (release \"A\" \"shaft\")) (at 1 \"t\" (block \"CNC\")))"))
      (assert (null? (runs studio)))
      (for-each
        (lambda (suffix) (reject (call studio 'GET (url suffix) "")))
        '("not-found" "" "../live" "%2Fetc%2Fpasswd" "studio-index"))
      (for-each (lambda (path) (reject (call studio 'GET path "")))
                '("/api/workspace" "/api/factory" "/api/templates" "/api/projects/smt/application"
                  "/api/projects/default/preview" "/api/projects/default/live"))
      (reject (call studio 'POST "/api/live" "{\"query\":\"status\"}"))
      (reject (call studio 'POST "/api/projects/default/live" "{\"command\":[\"hack\"],\"id\":\"x\"}")))))

(mat history-replay-and-audit (studio)
  (with-studio
    (lambda (studio dir)
      (define project (workspace studio))
      (define source (field project 'source))
      (define scenario (field project 'scenario))
      (let* ([run (simulate studio source scenario)] [id (field run 'id)]
             [status (field run 'status)] [events (field run 'events)])
        (assert (= 17 (field status 'seq)))
        (assert (= 30000 (field status 'time_ms)))
        (assert (= 17 (length events)))
        (assert (equal? (render-json (field run 'frames))
                        (render-json (field (workspace studio) 'frames))))
        (assert (equal? (field (cadr events) 'event)
                        '("dispatched" "WO-1" 2 "turn" "CNC" 10000)))
        (with-handler dir
          (lambda (reader)
            (assert (equal? (render-json run) (render-json (get reader (url id)))))))
        ;; More than a page of journal rows, from a second independent model.
        (let* ([script (call-with-string-output-port
                         (lambda (p)
                           (display "(scenario" p)
                           (do ([i 0 (+ i 1)]) [(= 90 i)]
                             (fprintf p " (at 0 \"k~a\" (release \"O~a\" \"R\"))" i i))
                           (display ")" p)))]
               [second (simulate studio "(plant \"P\" 1 (resource \"M\" 1) (route \"R\" (step \"s\" \"M\" 1)))" script)]
               [history (runs studio)])
          (assert (= 2 (length history)))
          (assert (equal? (field second 'id) (field (car history) 'id)))
          (assert (equal? "P" (field (car history) 'name)))
          (assert (= 270 (field (car history) 'seq)))
          (assert (= 180 (length (field second 'frames))))
          (assert (= 269 (apply + (map length (column (field second 'frames) 'orders)))))
          (assert (= 90 (field (car history) 'time_ms)))
          (assert (positive? (field (car history) 'created_ms)))
          (assert (equal? (map (lambda (row) (field row 'seq)) (field second 'events))
                          (map add1 (iota 270))))
          (assert (equal? (render-json run) (render-json (get studio (url id))))))
        ;; Reopening history audits the event content through the domain engine.
        (with-journals ([db (open-existing-journal
                              (path-combine dir (string-append id ".db"))
                              (model->datum (read-model "examples/plant.scm")) 'simulation)])
          (transaction db (execute "UPDATE events SET payload='(released \"bad\" \"shaft\")' WHERE seq=1")))
        (reject (call studio 'GET (url id) ""))))))

(mat concurrent-saves (studio)
  (with-studio
    (lambda (studio dir)
      (let* ([project (workspace studio)]
             [req (json:make-object [source (field project 'source)] [scenario (field project 'scenario)])]
             [parent self])
        (do ([i 0 (add1 i)]) [(= i 4)]
          (spawn (lambda () (send parent (call studio 'POST "/api/projects/default/simulate" req)))))
        (do ([i 0 (add1 i)]) [(= i 4)]
          (receive (after 5000 (error 'studio-test "timeout")) [,response (accept response)]))
        (assert (= 4 (length (runs studio))))))))
