(library (mes factory evolution)
  (export timing-compatible? read-windows seal-windows! window-key window-info window-approvals
          restore-versioned restore-branch replay-versioned replay-factory-prefix audit-structural-change! audit-business-change!)
  (import (chezscheme) (swish db) (swish json)
          (only (mes metamodel) read-one) (only (mes factory contract) continuity-program)
          (mes engine) (mes factory model) (mes factory manifest) (only (mes factory business) approved-standard? standard-successor?)
          (mes factory flow) (mes factory domain) (mes factory enterprise-standard) (mes factory inspection-source))

  ;; Compare normalized source, not just the dispatch graph. Changes to
  ;; quantities, units, identities, inspections and policies are structural.
  (define (timing-compatible? prior next)
    (define (without-time source)
      (define (step x) (append (list-head x 3) (list-tail x 5)))
      (define (item x)
        (if (eq? (car x) 'recipe)
            (append (list-head x 3) (map step (cdddr x))) x))
      (cons (cadr source) (map item (cdddr source))))
    (equal? (without-time (factory-datum prior)) (without-time (factory-datum next))))

  ;; Newest release first. The next command, never the middle of a batch,
  ;; uses the newest revision whose after_seq is <= the committed head.
  ;; Equal boundaries occur when rolling back before the first new command.
  (define (encode x)
    (parameterize ([print-length #f] [print-level #f] [print-graph #f] [print-unicode #t])
      (format "~s" x)))
  (define (window-info windows)
    (map (lambda (w)
           (let ([f (caddr w)])
             (json:make-object [revision (car w)] [after_seq (cadr w)]
               [version (caddr (factory-datum f))]
               [digest (json:ref (factory-manifest f) 'digest #f)])))
         (reverse windows)))
  ;; A checkpoint also belongs to the decisions sealed with these windows.
  ;; Keep the public timeline free of approval details.
  (define (window-key windows)
    (json:object->string (json:make-object [timeline (window-info windows)]
                          [inspectionApprovals (apply append (map window-approvals windows))])
                         #f (json:write-options [json5? #f])))

  ;; Persist the decisions used at release, not a link to today's directory.
  ;; Each entry records which protected window required the substitution.
  (define (proofs w) (if (null? (cdddr w)) '() (cadddr w)))
  (define (window-approvals w)
    (map (lambda (p) (json:make-object [fromRevision (car p)] [toRevision (car w)] [approval (cadr p)]))
         (proofs w)))
  (define (release-proofs revision f previous)
    (define approved? (installed-approvals))
    (define (audit w)
      (map (lambda (record) (list (car w) record)) (audit-change! (caddr w) f approved?)))
    (apply append (map audit (append previous (list (list revision 0 f))))))

  ;; Each new journal is self-contained. Damage to an older catalog entry
  ;; cannot prevent a verified newer journal from opening. Seal before
  ;; committing the release catalog row, on a new journal only.
  (define (seal-windows! db revision after f previous)
    (define windows (cons (list revision after f (release-proofs revision f previous)) previous))
    (transaction db
      (execute "CREATE TABLE release_windows(
        revision INTEGER PRIMARY KEY CHECK(revision>0),
        after_seq INTEGER NOT NULL CHECK(after_seq>=0),
        model TEXT NOT NULL, package TEXT NOT NULL, inspection_approvals TEXT NOT NULL)")
      (for-each
        (lambda (w)
          (execute "INSERT INTO release_windows VALUES(?,?,?,?,?)"
                   (car w) (cadr w) (encode (factory-datum (caddr w))) (factory-package-text (caddr w))
                   (encode (proofs w))))
        windows)
      (for-each
        (lambda (op)
          (execute (format "CREATE TRIGGER immutable_windows_~a BEFORE ~a ON release_windows
                              BEGIN SELECT raise(ABORT,'immutable release window'); END" op op)))
        '(insert update delete)))
    windows)

  (define (read-windows db f)
    (define rows
      (transaction db
        (if (null? (execute "SELECT 1 FROM sqlite_master WHERE type='table' AND name='release_windows'"))
            #f
            (execute "SELECT revision,after_seq,model,package,
                      (after_seq=0 OR after_seq=(SELECT last_seq FROM stream WHERE id=1)
                       OR EXISTS(SELECT 1 FROM requests WHERE first_seq=after_seq+1)), inspection_approvals
                      FROM release_windows ORDER BY revision"))))
    (and rows
      (let loop ([rows rows] [acc '()])
        (if (null? rows)
            (begin
              (require! (and (pair? acc) (equal? (factory-datum (caddar acc)) (factory-datum f)))
                        "发布区间与当前生产模型不一致")
              acc)
            (let* ([r (car rows)] [revision (vector-ref r 0)] [after (vector-ref r 1)]
                   [model (compile-factory (read-one (open-input-string (vector-ref r 2)) 'release))]
                   [approved (read-one (open-input-string (vector-ref r 5)) 'release)])
              (require! (and (list? approved) (equal? (vector-ref r 5) (encode approved))
                             (for-all (lambda (p) (and (list? p) (= 2 (length p)) (fixnum? (car p))
                                                      (<= 1 (car p) revision) (string? (cadr p)))) approved)
                             (= (vector-ref r 4) 1)
                             (if (null? acc) (and (= revision 1) (zero? after))
                                 (and (= revision (+ 1 (caar acc))) (>= after (cadar acc))))
                             (equal? (vector-ref r 2) (encode (factory-datum model)))
                             (equal? (vector-ref r 3) (factory-package-text model)))
                        "历史发布模型、执行语义或切版边界不一致")
              (loop (cdr rows) (cons (list revision after model approved) acc)))))))

  (define (sequence s) (get s 'seq))
  (define (advance f windows)
    (if (not windows)
        (lambda (s t cmd) (factory-transition f s t cmd))
        (lambda (s t cmd)
          (let ([w (find (lambda (w) (<= (cadr w) (sequence s))) windows)])
            (factory-transition (caddr w) (put s 'release (car w)) t cmd)))))
  (define (restore-versioned f db mode clock device)
    (define windows (and (eq? mode 'live) (read-windows db f)))
    (restore-kernel (factory-datum f) (fresh f) sequence (advance f windows)
                    db mode clock device (if windows (window-key windows) "")))
  ;; The private simulation journal contains the same request prefix. Reuse
  ;; the verified windows when reinterpreting it and on branch restarts.
  (define (restore-branch f windows db clock device)
    (restore-kernel (factory-datum f) (fresh f) sequence (advance f windows)
                    db 'simulation clock device))
  (define (replay-factory-prefix f db at)
    (let* ([windows (read-windows db f)]
           [prefix (and windows (filter (lambda (w) (< (cadr w) at)) windows))])
      (let-values ([(s batches) (replay-live-prefix (factory-datum f) (fresh f) sequence (advance f prefix) db at)])
        (values (if prefix (caddar prefix) f) s prefix batches))))
  (define (replay-versioned f db mode observe)
    (define windows (and (eq? mode 'live) (read-windows db f)))
    (replay-kernel (factory-datum f) (fresh f) sequence (advance f windows) db mode observe))

  ;; A mandatory policy is scoped to a product and inspection step, not a
  ;; route name. Compare every prior release, including empty runs and
  ;; rollbacks. A temporary move to full coverage cannot erase the floor.
  (define (audit-business-change! prior f)
    (audit-change! prior f (installed-approvals)))
  (define (audit-change! prior f approved-substitution)
    (define (value row k) (and row (cond [(assq k row) => cdr] [else #f])))
    ;; A released revision identifies one executable body. Local transition
    ;; guards, labels and instructions belong to the application, not the
    ;; reusable operation. Compare only capabilities reachable at execution.
    (define versions (make-hashtable equal-hash equal?))
    (define (register! kind name value)
      (let ([k (list kind name (get value 'revision))])
        (require! (equal? value (hashtable-ref versions k value)) "已发布定义发生变化，必须更新版次" k)
        (hashtable-set! versions k value)))
    (define (remember! entry)
      (define control (value entry 'control))
      (define app (value control 'application))
      (define q (value control 'qualityRule))
      (define p (value entry 'program))
      (for-each (lambda (key)
                  (let ([v (value control key)])
                    (when v (register! key (list (get entry 'recipe) (get entry 'op) (get v 'id)) v))))
                '(gearTrain outsideProcess continuity))
      (when (value entry 'selection)
        (let ([spec (get entry 'selection)])
          (register! 'selection (list (get entry 'recipe) (get entry 'op) (get spec 'id))
                     (put spec 'feeds (get entry 'feeds)))))
      ;; A program revision cannot silently acquire a different pin map,
      ;; including through a new route or a new drawing revision.
      (when (value control 'continuity)
        (let ([v (get control 'continuity)])
          (register! 'continuity-program (get v 'programCode) (continuity-program v))))
      (when p (register! 'program (get p 'code) p))
      (when q (register! 'quality (get q 'id) q))
      (when app
        (for-each (lambda (a)
                    (register! 'operation (get a 'id)
                      (remp (lambda (x) (memq (car x) '(guard label instruction captions))) a)))
                  (get app 'transitions))))
    (define substitutions '())
    (define (authorized? old route next spec x policy)
      (define prior-control (get old 'control))
      (define a (inspection-origin prior-control spec))
      (define b (inspection-origin next x))
      (or (and (equal? a b) (or (eq? 'standard (car a)) (equal? route (get old 'recipe))))
          (and (inspection-file spec) (inspection-file x)
               (let ([left (factory-operations prior)] [right (factory-operations f)])
                 (and left right (equal? (factory-name prior) (factory-name f))
                      (equal? (get left 'enterprise) (get right 'enterprise)) (equal? (get left 'id) (get right 'id))
                      (let* ([scope (list 'scope (get right 'enterprise) (get right 'id) (factory-name f)
                                          (get old 'part) (get old 'op) (get old 'recipe) route
                                          (if policy (get policy 'id) (get (get prior-control 'firstStandard) 'id))
                                          (if policy (get policy 'revision) 1))]
                             [proof (approved-substitution scope a b)])
                        (when proof (set! substitutions (cons proof substitutions))) proof))))))
    (define (protected? old route next policy)
      (define prior (get old 'control))
      (and next (get next 'standard)
           (for-all (lambda (spec)
                      (exists (lambda (x) (and (equal? (get x 'id) (get spec 'id))
                                               (equal? (get x 'unit) (get spec 'unit))
                                               (>= (get x 'lower) (get spec 'lower))
                                               (<= (get x 'upper) (get spec 'upper))
                                               (authorized? old route next spec x policy))) (get next 'standards)))
                    (get prior 'standards))
           (or (equal? "all" (get next 'sampling))
               (and (equal? policy (value next 'qualityRule))
                    (or (not (value prior 'stationStandard))
                        (equal? (value prior 'stationStandard) (value next 'stationStandard)))
                    (>= (get next 'count) (get prior 'count))))))
    (define previous (factory-ir prior))
    (define candidate (if (eq? prior f) previous (factory-ir f)))
    (define source (delay (factory-datum f)))
    ;; A new alternate route cannot sidestep a released station. Compare
    ;; the implicit first-step BOM too, not just explicit feed/dose lines.
    (define (inputs model entry)
      (let* ([r (recipe-of model (get entry 'recipe))] [ops (recipe-ops r)]
             [lines (get entry 'feeds)])
        (if (and (null? lines) (equal? (get entry 'op) (operation-name (car ops)))
                 (for-all (lambda (op) (null? (operation-feeds op))) ops))
            (part-bom (product model (get entry 'part))) lines)))
    (define (station-compatible? old pin route)
      (define next (find (lambda (entry)
                           (and (equal? (get entry 'recipe) route) (equal? (get entry 'part) (get old 'part))
                                (equal? (get entry 'op) (get old 'op)))) candidate))
      (define c (value next 'control))
      (and (or (equal? pin (value c 'stationStandard))
               (and (standard-successor? pin (value c 'stationStandard))
                    (approved-standard? (value c 'stationStandard) next (force source))))
           (or (not (get old 'handoff)) (get next 'handoff))
           (equal? (get next 'consumeAt) (get old 'consumeAt))
           (equal? (inputs f next) (inputs prior old))
           (or (not (get old 'identity)) (get next 'identity))
           (or (not (get old 'program)) (get next 'program))
           (or (not (value old 'device)) (value next 'device))
           (or (equal? "operator+edge" (get (get (get old 'control) 'application) 'role))
               (equal? "operator" (get (get c 'application) 'role)))))
    ;; Logistics and first-article gates bind to the route outside of a
    ;; station's application. Neither can be weakened by a new route.
    (define (protocol-compatible? old route kit first)
      (define name (get old 'op))
      (define next (find (lambda (e) (and (equal? route (get e 'recipe)) (equal? name (get e 'op))
                                          (equal? (get old 'part) (get e 'part)))) candidate))
      (define c (value next 'control))
      (define k (value c 'kitStandard))
      (define (upstream model route)
        (let loop ([ops (recipe-ops (recipe-of model route))])
          (if (equal? (operation-name (car ops)) name) '()
              (cons (operation-name (car ops)) (loop (cdr ops))))))
      (and next
           (or (not kit)
               (and k (equal? (get kit 'id) (get k 'id)) (equal? (get kit 'point) (get k 'point))
                    (or (equal? "same-sku" (get kit 'exchange)) (equal? "forbidden" (get k 'exchange)))
                    (equal? (inputs f next) (inputs prior old))))
           (or (not first)
               (and (equal? first (value c 'firstStandard)) (protected? old route c #f)
                    (equal? (upstream prior (get old 'recipe)) (upstream f route))))))
    ;; A single document revision cannot acquire a different digest even
    ;; under an approval, nor by moving the file to a batch specification.
    (define (sources model)
      (append (if (factory-controlled? model) (get (factory-execution model) 'standards) '())
              (if (factory-operational? model) (get (factory-operations model) 'specifications) '())))
    (unless (eq? prior f) (check-inspection-files! (append (sources prior) (sources f))))
    (when (assurance-policy prior)
      (require! (assurance-policy f) "不可移除已生效制造运营保障标准"))
    (when (site-standard-binding prior)
      (require! (site-standard-binding f) "不可移除已生效企业标准采用约束"))
    (for-each
      (lambda (m)
        ;; Unit definitions, like approved programs, identify immutable
        ;; engineering bodies. Rebinding an instance is a structural change.
        (for-each (lambda (x) (register! 'unit-definition (cadr x) (row 'revision (caddr x) 'body x)))
                  (rows 'unit-definition (cdddr (factory-datum m))))
        (when (factory-operational? m)
          (for-each (lambda (key)
                      (for-each (lambda (p)
                        (register! key (get p 'id)
                          (if (eq? key 'spcPlans)
                              (put p 'definition (ops-item (factory-execution m) 'standards (get p 'characteristic)))
                              p))) (get (factory-operations m) key)))
                    '(spcPlans preventivePlans calibrationPlans workInstructions)))) (list prior f))
    ;; Authoring can inspect an archived snapshot without today's registry.
    ;; Commissioning checks that each declared package is locally approved.
    (for-each (lambda (p)
                (when (part-yield p)
                  (let ([next (product f (part-id p))])
                    (require! (equal? (part-yield p) (part-yield next))
                              "已发布的载体与板位映射不得移除或重排，请新建半成品版本" (part-id p)))))
              (parts prior))
    (when (fulfillment-policy prior)
      (require! (and (fulfillment-policy f)
                     (equal? (get (fulfillment-policy prior) 'id) (get (fulfillment-policy f) 'id)))
                "不能移除已发布的制造闭环标准"))
    (for-each (lambda (model)
                (when (factory-operational? model)
                  (for-each (lambda (p) (register! 'incoming (get p 'part) p))
                            (get (factory-operations model) 'incomingPlans)))) (list prior f))
    (when (eq? prior f)
      (for-each (lambda (entry)
                  (let ([pin (value (value entry 'control) 'stationStandard)])
                    (when pin (require! (approved-standard? pin entry (force source)) "未获批准的工序标准" (get pin 'id))))) candidate))
    (when (and (case-policy prior) (not (eq? prior f)))
      (let* ([a (case-policy prior)] [b (case-policy f)] [x (factory-execution prior)] [y (factory-execution f)])
        (define (retained-spec? k)
          (let* ([old (ops-item x 'standards k)] [new (ops-item y 'standards k)])
            (and (or (equal? old new) (> (get new 'revision) (get old 'revision)))
                 (equal? (get old 'unit) (get new 'unit)) (<= (get new 'upper) (get old 'upper))
                 (>= (get new 'lower) (get old 'lower)))))
        (require! (and b (equal? (get a 'id) (get b 'id)) (equal? (get a 'feature) (get b 'feature))
                       (equal? (get x 'recheck) (get y 'recheck)) (<= (get b 'allowance) (get a 'allowance))
                       (retained-spec? (get a 'feature)) (retained-spec? (get x 'recheck)))
                  "不得撤销已发布的独立审理、替换特性或放宽让步界限；收紧规范须升版")))
    (unless (eq? prior f)
      (for-each (lambda (a)
                  (let ([b (find (lambda (b) (equal? (get a 'id) (get b 'id))) (factory-apps f))])
                    (require! (and b (or (equal? a b) (> (get b 'revision) (get a 'revision))))
                              "不得移除已发布制造应用或同版改写单据、任务及页面" (get a 'id)))) (factory-apps prior)))
    (for-each remember! previous)
    (unless (eq? prior f) (for-each remember! candidate))
    (for-each
      (lambda (old)
        (define control (value old 'control))
        (define policy (value control 'qualityRule))
        (define pin (value control 'stationStandard))
        (define kit (value control 'kitStandard))
        (define first (value control 'firstStandard))
        (define (retained? compatible?)
          (and (compatible? (get old 'recipe))
               (for-all (lambda (r)
                          (or (not (equal? (recipe-part r) (get old 'part)))
                              (exists (lambda (p) (and (equal? (recipe-id p) (recipe-id r))
                                                       (equal? (recipe-part p) (recipe-part r)))) (recipes prior))
                              (compatible? (recipe-id r)))) (recipes f))))
        (unless (eq? prior f)
          (for-each (lambda (key)
                      (let ([spec (value control key)])
                        (when spec
                          (require! (retained? (lambda (route)
                            (exists (lambda (entry)
                                      (let ([next (value (value entry 'control) key)])
                                        (and next (equal? route (get entry 'recipe))
                                             (equal? (get old 'part) (get entry 'part))
                                             (equal? (get old 'op) (get entry 'op))
                                             (equal? (get spec 'id) (get next 'id))
                                             (>= (get next 'revision) (get spec 'revision))))) candidate)))
                            "不得移除或降版已发布的工程关系" key (get spec 'id)))))
                    '(gearTrain outsideProcess continuity))
          (when (value old 'selection)
            (let ([spec (get old 'selection)])
              (require! (retained? (lambda (route)
                          (exists (lambda (entry)
                                    (let ([next (value entry 'selection)])
                                      (and next (equal? route (get entry 'recipe))
                                           (equal? (get old 'part) (get entry 'part))
                                           (equal? (get old 'op) (get entry 'op))
                                           (equal? (get spec 'id) (get next 'id))
                                           (>= (get next 'revision) (get spec 'revision))))) candidate)))
                        "不得移除或降版已发布的选配规范" (get spec 'id))))
          (when (or kit first)
            (require! (retained? (lambda (route) (protocol-compatible? old route kit first)))
                      "不得移除或放宽已发布配送或首件标准" (get old 'op)))
          (when (and pin (not policy))
            (require! (retained? (lambda (route) (station-compatible? old pin route)))
                      "不可移除已生效工序标准、改变投料合同或扩大执行权限" (get pin 'id) (get old 'op))))
        (when (and policy (equal? "mandatory" (get policy 'level)))
          (let ([routes (filter (lambda (r) (equal? (recipe-part r) (get old 'part))) (recipes f))])
            (require! (and (pair? routes)
                           (for-all (lambda (r)
                                      (let ([op (find (lambda (op) (equal? (operation-name op) (get old 'op)))
                                                      (recipe-ops r))])
                                        (and op (protected? old (recipe-id r) (operation-control op) policy)))) routes))
                      "不能放宽已发布的强制质量规则" (get policy 'id) (get old 'part) (get old 'op)))))
      previous)
    (reverse substitutions))

  ;; Verify the copied batches using their original release windows. The
  ;; candidate only needs to accept the settled hand-off. An old resource
  ;; or recipe cannot disappear from current reports, nor can the switch
  ;; change initial recipe choices behind the journal's back. The caller
  ;; checks occupied locations, units, used standards and site identities.
  (define (audit-structural-change! prior f db previous)
    (define (retained? before after key)
      (for-all (lambda (item)
                 (exists (lambda (candidate) (equal? (key item) (key candidate))) after))
               before))
    (require! (and (equal? (defaults prior) (defaults f))
                   (retained? (assets prior) (assets f)
                     (lambda (a) (list (asset-id a) (asset-kind a) (asset-pool a))))
                   (retained? (recipes prior) (recipes f)
                     (lambda (r) (list (recipe-id r) (recipe-part r)))))
              "已有历史工单，无法删除或重用历史资源、工艺标识或更换默认工艺")
    (replay-kernel (factory-datum f) (fresh f) sequence (advance f previous) db 'live
                   (lambda (state first time id command events) (void)))))
