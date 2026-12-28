(import (chezscheme) (swish imports) (swish mat) (tests support)
        (mes protocol) (mes studio) (mes model) (mes journal)
        (only (mes representation) instance->json) (only (mes factory model) factory-schema read-factory factory-datum))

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

(mat studio-outage-branch-keeps-original (studio)
  (with-studio
    (lambda (studio dir)
      (define path "/api/projects/factory/workspace")
      (define original (get studio path))
      (define (job r) (car (field (field (field r 'status) 'operations) 'jobs)))
      (define (branch asset duration)
        (call studio 'POST "/api/projects/factory/preview"
          (json:make-object [source (field original 'source)] [scenario (field original 'scenario)]
            [outage (json:make-object [asset asset] [start 0] [duration duration])])))
      (define trial (accept (branch "SAW-1" 100)))
      (assert (= 100 (field (job original) 'good)))
      (assert (= 90 (field (job trial) 'good)))
      (assert (not (field (job trial) 'end_ms)))
      (assert (member "uncertain" (map car (column (field trial 'events) 'event))))
      (reject (branch "SAW-1" 0))
      (reject (branch "unknown" 100))
      (let ([current (get studio path)])
        (for-each (lambda (k) (assert (equal? (field current k) (field original k)))) '(source scenario))
        (assert (equal? (render-json (field original 'events)) (render-json (field current 'events))))))))

(mat plan-snapshots-and-isolated-intake (studio)
  (with-studio
    (lambda (studio dir)
      (define base "/api/projects/factory/plans")
      (define (send op input) (call studio 'POST (string-append base op) input))
      (define (request ticket jobs windows)
        (json:make-object [project "factory"] [generation 0] [title "新产品试制"] [ticket ticket]
                          [jobs jobs] [windows windows]))
      (define (job id)
        (json:make-object [id id] [schedule "ERP"] [part "TA-001"] [unit "套"] [recipe "总装-A"]
                          [qty 8] [priority 10] [earliest 2] [due 80]))
      (define a (job "提案-1"))
      (define b (job "提案-2"))
      (define window (json:make-object [id "w"] [job "提案-1"] [recipe "总装-A"] [step "清洗"]
                                       [asset "WASH-1"] [start 10] [end 81] [frozen #t]))
      (define input (request "rev-a" (list a b) '()))
      (define before (field (get studio "/api/projects/factory/workspace") 'project))
      (define (plans) (field (get studio base) 'plans))
      (define (read-back) (send "/read" (json:make-object [ticket "rev-a"])))
      (define saved (accept (send "/save" input)))
      (assert (equal? (render-json input) (render-json (field saved 'input))))
      (assert (equal? (render-json saved) (render-json (read-back))))
      (assert (equal? (column (plans) 'ticket) '("rev-a")))
      (reject (send "/save" input))
      (reject (call studio 'POST "/api/projects/closed-loop/plans/read" (json:make-object [ticket "rev-a"])))
      (reject (call studio 'POST "/api/projects/closed-loop/plans/save" input))
      (reject (call studio 'GET "/api/projects/default/plans" ""))
      (reject (send "/save" (request "duplicate" (list a a) '())))
      (reject (send "/save" (request "bad-last" (list a (json:extend-object (job "末项") [qty 0])) '())))
      (reject (send "/save" (json:extend-object (request "changed" (list a) '()) [generation 1])))
      (reject (send "/save" (json:extend-object (request "forged" (list a) '()) [pending 0])))
      (assert (= 1 (length (plans))))
      (let* ([trial (accept (send "/trial" input))] [events (field trial 'intake)])
        (assert (equal? (map caddr (column events 'event)) '("提案-1" "提案-2")))
        (assert (equal? (map car (column events 'event)) '("job-scheduled" "job-scheduled"))))
      (let* ([other (json:extend-object (job "同号") [part "BUSH"] [unit "件"] [recipe "A"])]
             [payload (json:extend-object (request "other" (list other) '()) [project "closed-loop"])]
             [r (post studio "/api/projects/closed-loop/plans/trial" payload)])
        (assert (equal? (caddr (field (car (field r 'intake)) 'event)) "同号")))
      (let* ([unmatched (request "hold" (list a (json:extend-object (job "待核") [recipe "缺失路线"])) '())]
             [r (accept (send "/save" unmatched))])
        (assert (= 1 (field r 'pending)))
        (assert (equal? "缺失路线" (field (cadr (field (field r 'input) 'jobs)) 'recipe)))
        (assert (null? (field (cadr (field r 'jobs)) 'steps)))
        (reject (send "/trial" unmatched)))
      (let* ([aps (request "original" (list a) (list window))]
             [r (accept (send "/review" aps))])
        (assert (equal? (column (field r 'windows) 'issue) '("窗口晚于交期")))
        (assert (equal? (render-json aps) (render-json (field r 'input))))
        (json:set! window 'end 80)
        (assert (= 0 (field (accept (send "/review" aps)) 'pending)))
        (reject (send "/trial" aps))
        (json:set! window 'asset "不存在的设备")
        (assert (= 1 (field (accept (send "/review" aps)) 'pending)))
        (json:set! window 'asset "WASH-1")
        (json:set! window 'recipe "法兰-A")
        (assert (= 1 (field (accept (send "/review" aps)) 'pending))))
      (assert (equal? (render-json before) (render-json (field (get studio "/api/projects/factory/workspace") 'project))))
      (assert (null? (field (get studio "/api/projects/factory/runs") 'runs)))
      (post studio "/api/projects/factory/rename" (json:make-object [name "重命名测试"] [expected 0]))
      (reject (send "/trial" input))
      (reject (send "/save" (json:extend-object input [ticket "late"])))
      (assert (equal? (render-json saved) (render-json (read-back)))))))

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
      ;; JSON is the normalized model, not source-level apply-standard syntax.
      (let* ([src (read (open-input-string (field good 'source)))]
             [x (assq 'execution (cdddr src))] [scope '(applies "涂层" "BUSH" "终检" "A")]
             [primary '(control "直接" "涂层" "恢复")] [extra '(check "粗糙度")]
             [plan '(inspection-plan "all" 1 "fixed")]
             [std '(standard "粗糙度" "-" 1 "um" 0 5 "G1")])
        (define (both raw code path key form)
          (let* ([text (format "~s" raw)] [a (check (json:make-object [source text]) code path key)]
                 [b (check (json:make-object [model (instance->json factory-schema raw)]) code path key)]
                 [loc (field a 'range)])
            (assert (not (field b 'range)))
            (assert (equal? (render-json (field a 'path)) (render-json (field b 'path))))
            (assert (equal? form (read (open-input-string (substring text (field loc 'start) (field loc 'end))))))))
        (both (subst (append x (list scope)) x src) "invalid-inspection-scope" '("execution" "applies") "recipe" scope)
        (both (subst (remove scope x) x src) "inspection-not-permitted" '("recipe" "op" "control") "standard" primary)
        (both (subst (append plan (list extra)) plan (subst (append x (list std)) x src))
              "inspection-not-permitted" '("recipe" "op" "inspection-plan" "check") "standard" extra)
        (both (subst (subst "粗糙度" "涂层" primary) primary
                     (subst (append x (list std (subst "粗糙度" "涂层" scope))) x src))
              "invalid-spc-source" '("operations" "spc-plan") "characteristic"
              '(spc-plan "COATING" 1 "A" "终检" "涂层" "um" 95 100 105 "BASELINE-COATING-001")))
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
      (let* ([src (call-with-input-file "examples/business/suzhou.scm" read)]
             [extra '(use-library "material/scan-start-v2")]
             [raw (format "~s" (append src (list extra)))]
             [why (check (json:make-object [source raw]) "standard-name-conflict" '() "id")]
             [c (field why 'context)] [span (field why 'range)]
             [conflicting (format "~s" (append src '((define-rule "最后一个批次" "all" (test "qty" "=" "3")))))]
             [local (check (json:make-object [source conflicting]) "standard-name-conflict" '("define-rule") "id")]
             [wrong (source "suzhou" '(apply-standard "quality/sampling-v1") '(apply-standard "manufacturing/closed-loop-v1" "岗"))]
             [scope (check (json:make-object [source wrong]) "invalid-standard-use" '("recipe" "op") "id")])
        (assert (equal? extra (read (open-input-string (substring raw (field span 'start) (field span 'end))))))
        (assert (equal? '("material/scan-start-v1" "material/scan-start-v2") (field c 'packages)))
        (assert (and (field c 'upgrade) (not (field c 'local))))
        (assert (= 8 (length (field c 'duplicates))))
        (assert (field (field local 'context) 'local))
        (assert (equal? '("最后一个批次") (column (field local 'path) 'value)))
        (assert (equal? '("车削-A" "内径检测") (column (field scope 'path) 'value)))
        (assert (equal? "operations" (field (field scope 'context) 'expected))))
      (let* ([test '(test "qty" "<=" "10")]
             [raw (source "flange" test '(test "sku" "=" "RAW"))]
             [why (check (json:make-object [source raw]) "blocked-start" '("recipe" "op" "use-application") "application")]
             [c (field why 'context)])
        (assert (field why 'range))
        (assert (equal? '("A" "车削" "法兰车削台") (column (field why 'path) 'value)))
        (assert (equal? '("FLANGE" ("上料开工")) (list (field c 'sku) (field c 'actions))))
        (assert (equal? '("允许投料" "本厂小批") (column (field why 'rules) 'name))))
      (let* ([binding '(use-application "法兰车削台")]
             [src (factory-datum (read-factory "examples/business/flange.scm"))]
             [app (assq 'define-application (cdddr src))]
             [add '(define-transition "领单" "dispatched" "accepted" "接单" "核实数量")]
             [raw (append (subst (append app (list add)) app src)
                    '((define-rule "接大单" "all" (test "qty" ">" "10"))
                      (define-operation "领单" 1 (require-rule "接大单") (transaction (effect "ack")) (emit "接单"))))]
             [text (format "~s" raw)] [path '("recipe" "op" "use-application")]
             [a (check (json:make-object [source text]) "blocked-start" path "application")]
             [b (check (json:make-object [model (instance->json factory-schema raw)]) "blocked-start" path "application")]
             [c (field a 'context)] [span (field a 'range)])
        (assert (equal? binding (read (open-input-string (substring text (field span 'start) (field span 'end))))))
        (assert (and (not (field b 'range)) (equal? (render-json c) (render-json (field b 'context)))))
        (assert (equal? '("dispatch-conflict" ("qty") ("上料开工" "领单"))
                        (map (lambda (key) (field c key)) '(reason facts actions))))
        (assert (equal? '("允许投料" "接大单" "本厂小批") (column (field a 'rules) 'name)))
        (assert (for-all (lambda (rule) (field rule 'range)) (field a 'rules))))
      (let* ([binding '(use-application "法兰车削台")]
             [r (post studio url (json:make-object [source (source "flange" binding binding)]))]
             [again (post studio url (json:make-object [model (field r 'model)]))]
             [w (car (field r 'warnings))] [w2 (car (field again 'warnings))]
             [src (read (open-input-string (field r 'source)))] [op (cadddr (assq 'recipe (cdddr src)))]
             [raw (subst (append op '((dose "RAW" 1 "begin"))) op src)] [text (format "~s" raw)]
             [path '("recipe" "op" "use-application")]
             [a (check (json:make-object [source text]) "blocked-start" path "application")]
             [b (check (json:make-object [model (instance->json factory-schema raw)]) "blocked-start" path "application")]
             [c (field a 'context)] [span (field a 'range)])
        (assert (equal? "conditional-scan-start" (field w 'code)))
        (assert (equal? "source-slices" (field (field w 'context) 'reason)))
        (assert (equal? path (column (field w 'path) 'entity)))
        (assert (equal? (render-json (field w 'context)) (render-json (field w2 'context))))
        (assert (and (field w 'range) (not (field w2 'range))))
        (assert (equal? binding (read (open-input-string (substring text (field span 'start) (field span 'end))))))
        (assert (and (not (field b 'range)) (equal? (render-json c) (render-json (field b 'context)))))
        (assert (equal? '("no-scan-input" "scan" () (("RAW" 1 "begin" "dose")) (("上料开工" 1)))
                        (map (lambda (k) (field c k)) '(reason defaultTiming scanParts inputTimings scanEffects)))))
      (let* ([src (call-with-input-file "examples/business/shenzhen.scm" read)]
             [binding (assq 'apply-standard (list-tail (list-ref (assq 'recipe (cdddr src)) 4) 8))]
             [pin (subst "尚有多批" "-" binding)]
             [raw (format "~s" (append (subst pin binding src)
                                '((define-rule "尚有多批" "all" (test "pendingManual" ">" "1")))))]
             [r (post studio url (json:make-object [source raw]))]
             [again (post studio url (json:make-object [model (field r 'model)]))]
             [w (car (field r 'warnings))] [v (car (field again 'warnings))]
             [c (field w 'context)] [span (field w 'range)])
        (assert (and (field r 'ok) (field again 'ok)))
        (assert (equal? "manual-completion-conflict" (field w 'code)))
        (assert (equal? '("机加-B" "注油" "material/manual-dose-v1") (column (field w 'path) 'value)))
        (assert (equal? '("manual-settlement" "fresh-dispatch" ("OIL") ((1 3)) #f #f #f)
                        (map (lambda (k) (field c k)) '(reason scope manualParts manualRanges directDebit directFinish deviceOnly))))
        (assert (equal? '(("分次实耗" "running" 1 #f) ("核清完工" "running" 0 #t)) (field c 'manualEffects)))
        (assert (member "尚有多批" (column (field w 'rules) 'name)))
        (assert (equal? pin (read (open-input-string (substring raw (field span 'start) (field span 'end))))))
        (assert (and (not (field v 'range)) (equal? (render-json c) (render-json (field v 'context))))))
      (let* ([pin '(apply-standard "material/scan-start-v1" "inherit"
                     (station-panel "齐套投料开工" "末箱确认" "核对机边料架与料箱，确认末箱。" "-"
                       (field-caption "lot" "料架批号")))]
             [src (call-with-input-file "examples/business/shenzhen.scm" read)]
             [raw (format "~s" (append (subst (subst "异站" "-" pin) pin src)
                                 '((define-rule "异站" "all" (test "step" "=" "注油")))))]
             [r (post studio url (json:make-object [source raw]))]
             [again (post studio url (json:make-object [model (field r 'model)]))]
             [d (car (field r 'warnings))] [other (car (field again 'warnings))])
        (assert (equal? "unreachable-bound-action" (field d 'code)))
        (assert (equal? '("机加-B" "数控成形" "material/scan-start-v1") (column (field d 'path) 'value)))
        (assert (equal? "齐套投料开工" (field (field d 'context) 'action)))
        (assert (equal? (column (field d 'path) 'value) (column (field other 'path) 'value)))
        (assert (field d 'range)) (assert (not (field other 'range))))
      (let* ([arg '(argument "input" "receipt")]
             [raw (source "flange" arg '(argument "literal" "fake-receipt"))]
             [model (field (post studio url (json:make-object [source (source "flange" arg arg)])) 'model)]
             [action (car (field model 'actions))]
             [tx (car (field action 'transactions))]
             [third (caddr (field (car (field tx 'effects)) 'arguments))]
             [d (check (json:make-object [source raw]) "invalid-action-argument" '("define-operation") "id")]
             [capabilities (field (get studio "/api/projects/factory/standards") 'capabilities)]
             [scan (find (lambda (c) (equal? (field c 'command) "scan-material")) capabilities)])
        (assert (equal? '("lot" "amount" "receipt") (field scan 'roles)))
        (assert (equal? '("observation" "observation" "evidence") (field scan 'policies)))
        (assert (field d 'range))
        (json:set! third 'source "literal") (json:set! third 'value "fake-receipt")
        (let ([other (check (json:make-object [model model]) "invalid-action-argument" '("define-operation") "id")])
          (assert (not (field other 'range)))
          (for-each (lambda (why)
                      (let ([c (field why 'context)])
                        (assert (equal? (map (lambda (k) (field c k)) '(action command effect argument parameter reason))
                                        '("上料开工" "scan-material" 1 3 "receipt" "input-required")))
                        (assert (not (hashtable-contains? c 'value))))) (list d other))))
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

(define draft-path "/api/projects/default/draft")
(define (prepare studio obj) (post studio (string-append draft-path "/prepare") obj))
(define (ticket obj) (json:make-object [confirmation (field obj 'confirmation)]))
(define (lookup studio obj) (post studio (string-append draft-path "/status") (ticket obj)))
(define (submit obj) (json:extend-object (field obj 'intent) [confirmation (field obj 'confirmation)]))
(define (copy-json obj) (parse-json (render-json obj)))
(define (draft-input w)
  (let* ([p (field w 'project)] [cases (field p 'cases)] [s (field w 'scenario)])
    (json:make-object [expected (field p 'generation)] [source (field w 'source)]
      [selected (field w 'selected)] [scenario s]
      [cases (append cases (list (json:make-object [id "other"] [title "另一个场景"] [scenario s])))])))

;; Language requests cannot choose an identity epoch or commit a draft.
(define (language studio id gen action args)
  (call studio 'POST (string-append "/api/projects/" id "/language")
    (json:extend-object args [project id] [expected gen] [action action])))
(define (patch uid key before after)
  (json:make-object [uid uid] [field key] [before before] [after after]))
(define (policy severity expr)
  (json:make-object [code "T-LIMIT"] [entity "op"] [severity severity] [message "节拍超限"]
                    [when '("all" ("=" "kind" "run") ("has" "requires"))] [require expr]))
(mat language-checks-are-typed-and-atomic (studio)
  (with-studio (lambda (studio dir)
    (define (ask action args) (language studio "lydia" 0 action args))
    (define site (accept (ask "inspect" (json:make-object [object '(("recipe" "EV-R1") ("op" "整车合装"))]))))
    (define uid (field site 'uid))
    (define a (patch uid "cycle" 200 301))
    (define b (patch uid "setup" 0 5))
    (define (merge x y rules) (ask "prepare" (json:make-object [left x] [right y] [policies rules])))
    (define (limit severity) (list (policy severity '("<=" "cycle" 300))))
    (define blocked (accept (merge (list a) (list b) (limit "error"))))
    (define conflict (accept (merge (list a) (list (patch uid "cycle" 200 302)) '())))
    (define candidate (accept (merge (list a b) (list a) (limit "warning"))))
    (assert (= 6 (length (field (accept (ask "catalog" (json:make-object [entity "op"]))) 'objects))))
    (assert (field site 'range))
    (assert (= 200 (field (field site 'ir) 'cycle)))
    (assert (equal? (column (field blocked 'diagnostics) 'uid) (list uid)))
    (assert (field (car (field blocked 'diagnostics)) 'range))
    (for-each (lambda (r) (assert (not (field r 'valid))) (assert (not (hashtable-contains? r 'draft))))
              (list blocked conflict))
    (assert (= 1 (length (field conflict 'conflicts))))
    (assert (field candidate 'valid))
    (let* ([src (field candidate 'source)]
           [compare (accept (ask "compare" (json:make-object [source src] [policies (limit "error")] )))]
           [compiled (post studio "/api/projects/lydia/compile" (json:make-object [source src]))]
           [graphic (accept (ask "compare" (json:make-object [model (field compiled 'model)])))])
      (assert (not (field compare 'valid)))
      (assert (not (field (car (field compare 'diagnostics)) 'uid)))
      (assert (equal? "path-only" (field compare 'comparison)))
      (assert (equal? '("setup" "cycle") (column (field compare 'diff) 'field)))
      (assert (equal? (render-json (field compare 'diff)) (render-json (field graphic 'diff))))
      (assert (equal? (render-json (field graphic 'manifest)) (render-json (field candidate 'manifest))))
      (reject (ask "compare" (json:make-object [model (field compiled 'model)] [source src]))))
    (assert (equal? '("both" "left") (column (field candidate 'changes) 'side)))
    (assert (equal? '("warning") (column (field candidate 'diagnostics) 'severity)))
    (for-each (lambda (x) (reject (ask "check" (json:make-object [policies (list (policy "error" x))]))))
              '(("eval" "cycle" 1) ("=" "missing" 1) (">" "kind" "test") ("has" "not-real")
                ("any" ("=" "kind" "run") ("<" "cycle" "10"))))
    (reject (merge (list a (patch uid "setup" 0 -1)) '() '()))
    (reject (merge (list a a) '() '()))
    (reject (merge (list (patch uid "cycle" 99 301)) '() '()))
    (reject (language studio "factory" 0 "inspect" (json:make-object [object uid])))
    (reject (language studio "default" 0 "catalog" (json:make-object)))
    (assert (= 200 (field (field (accept (ask "inspect" (json:make-object [object uid]))) 'ir) 'cycle))))))

(mat language-rename-merge-commit-restart-trace (studio)
  (with-studio (lambda (studio dir)
    (define id (field (post studio "/api/projects" (json:make-object [name "同名跨路线"] [selected "empty"]
      [source (call-with-input-file "docs/authoring-lab/reviewer/native.scm" get-string-all)]
      [cases (list (json:make-object [id "empty"] [title "无单"] [scenario "(scenario)"]))])) 'id))
    (define path (string-append "/api/projects/" id "/draft"))
    (define (site s g selector) (language s id g "inspect" (json:make-object [object selector] [candidates "rework"])))
    (define old '(("recipe" "G1-R1") ("op" "测宽")))
    (define other '(("recipe" "G2-R1") ("op" "测宽")))
    (define new '(("recipe" "G1-R1") ("op" "终测")))
    (define uid (field (accept (site studio 0 old)) 'uid))
    (define protected (field (accept (site studio 0 other)) 'uid))
    (define (stage g edits) (accept (language studio id g "prepare" edits)))
    (define (plan) (json:make-object [left (list (patch uid "id" "测宽" "终测"))]
                                     [right (list (patch uid "cycle" 1000 1150))]))
    (define ticket-a (field (stage 0 (plan)) 'draft))
    (define ticket-b (field (stage 0 (plan)) 'draft))
    (define commit (submit ticket-a))
    (assert (not (equal? uid protected)))
    (let* ([permit '(("execution" 1) ("applies" 2))]
           [row (accept (language studio id 0 "inspect" (json:make-object [object permit])))])
      (assert (not (field row 'uid)))
      (assert (field row 'range))
      (assert (equal? protected (field (field (find (lambda (x) (equal? "step" (field x 'field)))
                                                   (field row 'outgoing)) 'target) 'uid))))
    (let ([preview (accept (language studio id 0 "preview" (plan)))])
      (assert (not (hashtable-contains? preview 'draft)))
      (assert (equal? '("id" "cycle" "step") (column (field preview 'diff) 'field)))
      (assert (equal? '(("execution" 1) ("applies" 1)) (field (caddr (field preview 'diff)) 'path))))
    (reject (call studio 'POST path (json:extend-object (copy-json commit) [source "(factory)"])))
    (reject (call studio 'POST path (json:extend-object (copy-json commit) [engineering (json:make-object)])))
    (reject (language studio id 0 "undo-preview" (json:make-object)))
    (assert (equal? old (field (accept (site studio 0 uid)) 'path)))
    (assert (= 1 (field (post studio path commit) 'generation)))
    (assert (equal? "committed" (field (post studio path commit) 'state)))
    (reject (call studio 'POST path (submit ticket-b)))
    (reject (site studio 0 uid)) (reject (site studio 1 old))
    (assert (equal? uid (field (accept (site studio 1 new)) 'uid)))
    (assert (equal? protected (field (accept (site studio 1 other)) 'uid)))
    (assert (= 2 (length (field (accept (site studio 1 uid)) 'candidates))))
    (reject (language studio id 0 "undo-prepare" (json:make-object)))
    (let* ([undo (accept (language studio id 1 "undo-preview" (json:make-object)))]
           [prepared (accept (language studio id 1 "undo-prepare" (json:make-object)))]
           [r (post studio path (submit (field prepared 'draft)))])
      (assert (not (hashtable-contains? undo 'draft)))
      (assert (equal? '("测宽" 1000 "测宽") (column (field undo 'diff) 'after)))
      (assert (equal? (field undo 'source) (field prepared 'source)))
      (assert (= 2 (field r 'generation)))
      (reject (language studio id 1 "undo-prepare" (json:make-object))))
    (with-handler dir (lambda (reopened)
      (define proof (accept (language reopened id 2 "trace" (json:make-object [uid uid] [generation 1]))))
      (assert (equal? uid (field (accept (site reopened 2 old)) 'uid)))
      (assert (equal? new (field (field proof 'after) 'path)))
      (assert (= 1150 (field (field (field proof 'after) 'ir) 'cycle)))
      (assert (= 1000 (field (field (field proof 'before) 'ir) 'cycle)))
      (assert (equal? (field proof 'confirmation) (field ticket-a 'confirmation)))
      (assert (equal? '("id" "cycle" "step") (column (field proof 'diff) 'field)))
      (reject (language reopened id 2 "trace" (json:make-object [uid uid] [generation 3])))
      ;; An independent full-source save cannot prove object continuity, even
      ;; when all current names and every IR scalar happen to match.
      (let* ([w (get reopened (string-append "/api/projects/" id "/workspace"))]
             [request (json:make-object [source (field w 'source)] [expected 2]
                        [scenario (field w 'scenario)] [selected (field w 'selected)])]
             [t (post reopened (string-append path "/prepare") request)])
        (post reopened path (submit t))
        (reject (site reopened 3 uid))
        (reject (language reopened id 3 "undo-preview" (json:make-object)))
        (assert (not (equal? uid (field (accept (site reopened 3 old)) 'uid))))
        (reject (language reopened id 3 "trace" (json:make-object [uid uid] [generation 3])))
        (assert (field (accept (language reopened id 3 "trace" (json:make-object [uid uid] [generation 1]))) 'after))))))))

(mat language-structure-identity-merge-and-undo (studio)
  (with-studio (lambda (studio dir)
    (define id (field (post studio "/api/projects" (json:make-object [name "无单结构设计"] [selected "empty"]
      [source (call-with-input-file "examples/automotive/lydia.scm" get-string-all)]
      [cases (list (json:make-object [id "empty"] [title "无单"] [scenario "(scenario)"]))])) 'id))
    (define (ask g action body) (language studio id g action body))
    (define (site g key) (accept (ask g "inspect" (json:make-object [object key]))))
    (define route '(("recipe" "EV-R1")))
    (define (op id) (append route (list (list "op" id))))
    (define initial (site 0 route))
    (define uid (field initial 'uid))
    (define steps (field (field initial 'fields) 'steps))
    (define weld (field (site 0 (op "白车身焊装")) 'uid))
    (define (insert name) (append (list-head steps 2) (list (json:make-object [copy "白车身焊装"] [id name])) (cddr steps)))
    (define (edit before after) (list (patch uid "steps" before after)))
    (define (commit gen cmd body)
      (let ([review (accept (ask gen cmd body))])
        (assert (field review 'valid))
        (post studio (string-append "/api/projects/" id "/draft") (submit (field review 'draft)))))
    (define (apply-steps gen before after)
      (commit gen "prepare" (json:make-object [left (edit before after)])))
    (define proposal (edit steps (insert "焊点复核")))
    (define clashing (accept (ask 0 "prepare" (json:make-object [left proposal] [right (edit steps (insert "焊缝复核"))]))))
    (define paint (field (site 0 (op "车身涂装")) 'uid))
    (let* ([other (append (list-head steps 3) (list (json:make-object [copy "白车身焊装"] [id "焊缝复查"])) (cdddr steps))]
           [both (accept (ask 0 "preview" (json:make-object [left proposal] [right (edit steps other)])))]
           [added (filter (lambda (d) (and (equal? "added" (field d 'kind)) (= 2 (length (field d 'next))))) (field both 'diff))])
      (assert (equal? '("merged") (column (field both 'changes) 'side)))
      (assert (equal? '("焊点复核" "焊缝复查") (map (lambda (d) (cadadr (field d 'next))) added))))
    (assert (not (field clashing 'valid)))
    (assert (not (hashtable-contains? clashing 'draft)))
    (reject (ask 0 "prepare" (json:make-object [left proposal] [right (list (patch weld "cycle" 200 205))])))
    (reject (ask 0 "prepare" (json:make-object [left (edit steps (remove "前照灯调整" steps))])))
    (reject (ask 0 "prepare" (json:make-object [left (edit steps (insert "冲压成形"))])))
    (commit 0 "prepare" (json:make-object [left proposal] [right (list (patch paint "cycle" 300 310))]))
    (let* ([added (site 1 (op "焊点复核"))] [birth (field added 'uid)]
           [full (field (field (site 1 uid) 'fields) 'steps)]
           [moved (append (list-head full 3) (list "整车合装" "车身涂装") (list-tail full 5))]
           [trace (accept (ask 1 "trace" (json:make-object [generation 1] [uid birth])))])
      (assert (not (field trace 'before))) (assert (field trace 'after))
      (assert (member "EV" (field (field trace 'impact) 'products)))
      (assert (not (equal? birth weld))) (assert (= 310 (field (field (site 1 paint) 'ir) 'cycle)))
      (apply-steps 1 full moved)
      (assert (equal? paint (field (site 2 (op "车身涂装")) 'uid)))
      (assert (equal? moved (field (field (site 2 uid) 'fields) 'steps)))
      (commit 2 "undo-prepare" (json:make-object))
      (apply-steps 3 full steps)
      (reject (ask 4 "inspect" (json:make-object [object birth])))
      (assert (not (field (accept (ask 4 "trace" (json:make-object [generation 4] [uid birth]))) 'after)))
      (apply-steps 4 steps (insert "焊点复核"))
      (assert (not (equal? birth (field (site 5 (op "焊点复核")) 'uid))))
      (commit 5 "undo-prepare" (json:make-object))
      (assert (equal? steps (field (field (site 6 uid) 'fields) 'steps)))
      (let ([fresh (json:make-object [create (json:make-object [id "附加焊装"] [kind "run"] [setup 0] [cycle 50]
                     [capacity 1] [rework "-"] [limit 0] [requires (list (json:make-object [pool "焊接单元"])
                       (json:make-object [pool "焊装岗"]))] [controls (list (json:make-object [strategy "直接"] [standard "-"] [policy "恢复"]))])])])
        (apply-steps 6 steps (append (list-head steps 2) (list fresh) (cddr steps)))
        (assert (= 50 (field (field (site 7 (op "附加焊装")) 'ir) 'cycle))))))))

(mat language-structural-conflict-with-scenario-is-not-committed (studio)
  (with-studio (lambda (studio dir)
    (define (ask action args) (language studio "lydia" 0 action args))
    (define (site) (accept (ask "inspect" (json:make-object [object '(("recipe" "EV-R1"))]))))
    (define route (site))
    (define steps (field (field route 'fields) 'steps))
    (define insert (append (list-head steps 2) (list (json:make-object [copy "白车身焊装"] [id "焊点复核"])) (cddr steps)))
    (define review (accept (ask "prepare" (json:make-object [left (list (patch (field route 'uid) "steps" steps insert))]))))
    (define draft (field review 'draft))
    (define reply (call studio 'POST "/api/projects/lydia/draft" (submit (copy-json draft))))
    (reject reply)
    (let ([msg (field reply 'error)])
      (assert (exists (lambda (i) (equal? "配送" (substring msg i (+ i 2)))) (iota (- (string-length msg) 1)))))
    (assert (equal? "prepared" (field (post studio "/api/projects/lydia/draft/status" (ticket draft)) 'state)))
    (assert (equal? steps (field (field (site) 'fields) 'steps)))
    (reject (ask "undo-preview" (json:make-object))))))

(mat language-review-pack-continuity (studio)
  (with-studio (lambda (studio dir)
    (define (ask g action args) (language studio "lydia" g action args))
    (define uid (field (accept (ask 0 "inspect" (json:make-object [object '(("recipe" "EV-R1") ("op" "整车合装"))]))) 'uid))
    (define (book revision ceiling)
      (json:make-object [id "产线核查"] [enterprise "华晨宝马（公开参考）"] [revision revision]
        [rules (list (json:make-object [entity "recipe"] [code "T"] [message "复核总节拍"] [severity "error"]
          [require `("all" ("count" "steps" ">=" 2) ("sum" "steps" "cycle" "<=" ,ceiling))])
          (policy "error" '("fields" "cycle" ">" "setup")))]))
    (define (edits old next) (json:make-object [left (list (patch uid "cycle" old next))]))
    (define r (accept (ask 0 "prepare" (json:extend-object (edits 200 201) [rulebook (book 1 901)]))))
    (assert (field r 'valid))
    (post studio "/api/projects/lydia/draft" (submit (field r 'draft)))
    (let ([blocked (accept (ask 1 "prepare" (edits 201 202)))])
      (assert (not (field blocked 'valid))) (assert (not (hashtable-contains? blocked 'draft)))
      (assert (equal? '("T") (column (field blocked 'diagnostics) 'code))))
    (for-each (lambda (v) (reject (ask 1 "check" (json:make-object [rulebook (book v 1000)])))) '(1 3))
    (reject (ask 1 "check" (json:make-object [rulebook (json:extend-object (book 2 1000) [enterprise "其他"]) ])))
    (reject (ask 1 "check" (json:make-object [policies (list (policy "error" '("sum" "requires" "pool" "=" 0)))])))
    (let ([upgrade (accept (ask 1 "prepare" (json:extend-object (edits 201 202) [rulebook (book 2 902)])))])
      (post studio "/api/projects/lydia/draft" (submit (field upgrade 'draft)))
      (assert (= 2 (field (field (accept (ask 2 "check" (json:make-object))) 'rulebook) 'revision)))
      (assert (= 1 (field (field (accept (ask 2 "trace" (json:make-object [generation 1] [uid uid]))) 'rulebook) 'revision)))))))

(mat draft-first-delivery-must-match-preparation (studio)
  (with-studio (lambda (studio dir)
    (define w (workspace studio))
    (define input (draft-input w))
    (define prepared (prepare studio input))
    (define commit (submit prepared))
    (define (denied body) (reject (call studio 'POST draft-path body)))
    (denied input)
    (denied (ticket prepared))
    (for-each (lambda (p)
      (let ([x (copy-json commit)]) (json:set! x (car p) (cdr p)) (denied x)))
      `((selected . "other") (expected . 1) (new_title . "另存") (extra . 1)
        (source . ,(string-append "; altered\n" (field w 'source)))
        (scenario . ,(string-append "; altered\n" (field w 'scenario)))))
    (let ([x (copy-json commit)])
      (json:set! (cadr (field x 'cases)) 'title "未选场景也不能换") (denied x))
    (let ([x (copy-json commit)]) (json:delete! x 'cases) (denied x))
    (reject (call studio 'POST "/api/projects/review/draft" commit))
    (reject (call studio 'POST "/api/projects/review/draft/status" (ticket prepared)))
    (assert (equal? "prepared" (field (lookup studio prepared) 'state)))
    (assert (= 0 (field (field (workspace studio) 'project) 'generation)))
    (let ([saved (post studio draft-path commit)])
      (assert (equal? (field w 'selected) (field saved 'selected)))
      (assert (= 1 (field saved 'generation)))
      (assert (= 2 (length (field saved 'cases)))))
    (assert (equal? "committed" (field (lookup studio prepared) 'state)))
    (assert (equal? "committed" (field (post studio draft-path commit) 'state)))
    (denied (json:extend-object (copy-json commit) [selected "other"]))
    (assert (= 1 (field (field (workspace studio) 'project) 'generation)))
    (assert (null? (runs studio))))))

(mat draft-receipt-survives-reopen-and-later-changes (studio)
  (with-studio (lambda (studio dir)
    (define input (draft-input (workspace studio)))
    (define first (prepare studio input))
    (define other (prepare studio input))
    (define exact (submit first))
    (post studio draft-path exact)
    (assert (equal? "stale" (field (lookup studio other) 'state)))
    (reject (call studio 'POST draft-path (submit other)))
    (let* ([w (workspace studio)]
           [save-as (json:make-object [source (field w 'source)] [scenario (field w 'scenario)]
                      [expected 1] [selected "third"] [new_title "保存为新场景"])]
           [prepared (prepare studio save-as)] [reply (post studio draft-path (submit prepared))])
      (assert (= 2 (field reply 'generation)))
      (assert (= 3 (length (field reply 'cases)))))
    (with-handler dir (lambda (reopened)
      (let ([reply (lookup reopened first)])
        (assert (= 1 (field reply 'generation)))
        (assert (equal? "committed" (field reply 'state))))
      (assert (= 1 (field (post reopened draft-path exact) 'generation)))
      (let ([w (workspace reopened)])
        (assert (= 2 (field (field w 'project) 'generation)))
        (assert (equal? "third" (field w 'selected)))))))))

(mat draft-confirmation-rejects-invalid-preview-and-renamed-base (studio)
  (with-studio (lambda (studio dir)
    (define input (draft-input (workspace studio)))
    (define invalid (json:extend-object (copy-json input)
                      [scenario "(scenario (at 0 \"t\" (release \"A\" \"bad\")))"]))
    (define broken (prepare studio invalid))
    (define good (prepare studio input))
    (reject (call studio 'POST draft-path (submit broken)))
    (assert (= 0 (field (field (workspace studio) 'project) 'generation)))
    (assert (equal? "prepared" (field (lookup studio broken) 'state)))
    (post studio "/api/projects/default/rename" (json:make-object [expected 0] [name "改名后需重核"]))
    (reject (call studio 'POST draft-path (submit good)))
    (assert (equal? "stale" (field (lookup studio good) 'state)))
    (assert (= 1 (field (field (workspace studio) 'project) 'generation)))
    (assert (null? (runs studio))))))

(mat draft-same-confirmation-concurrent-deliveries (studio)
  (with-studio (lambda (studio dir)
    (define prepared (prepare studio (draft-input (workspace studio))))
    (define payload (render-json (submit prepared)))
    (define parent self)
    (do ([i 0 (add1 i)]) [(= i 3)]
      (spawn (lambda () (send parent (call studio 'POST draft-path payload)))))
    (let loop ([left 3] [writes 0])
      (if (zero? left) (assert (= writes 1))
          (receive (after 10000 (error 'studio-test "timeout"))
            [,response (accept response)
             (assert (= 1 (field response 'generation)))
             (assert (equal? "committed" (field response 'state)))
             (loop (- left 1) (if (hashtable-contains? response 'source) (+ writes 1) writes))])))
    (assert (= 1 (field (field (workspace studio) 'project) 'generation))))))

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
