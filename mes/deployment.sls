(library (mes deployment)
  (export make-deployment make-project-writer)
  (import (chezscheme) (swish db) (swish json)
          (only (swish io) path-combine)
          (only (swish osi) uuid->string osi_make_uuid)
          (only (swish erlang) match erlang:now)
          (mes metamodel) (mes model) (mes domain) (mes engine) (mes journal)
          (mes protocol) (mes representation) (mes analysis) (mes workbench) (mes production)
          (only (mes factory model) factory? get stocks parts part-id part-bin part-unit
                factory-operations factory-controlled? operation-specifications factory-apps place-path)
          (mes forecast) (mes factory enterprise-standard) (mes factory evolution) (mes factory rollout) (mes factory manifest) (only (mes factory operations) operations-settled? location-of)
          (only (mes factory runtime) restore-factory)
          (only (mes factory resources) watchdog-boundary)
          (only (mes factory equipment) devices-covered?)
          (only (mes factory service) factory-request))

  ;; Replaying dispatch tokens alone cannot detect a replacement serial
  ;; number, badge or unit. Keep historical identities while allowing
  ;; additional certificates, resources and schedules.
  (define (same-ledger? prior model state)
    (define (material p) (list (part-id p) (part-bin p) (part-unit p)))
    (define old (factory-operations prior))
    (define new (factory-operations model))
    ;; A layout change must not silently move on-hand stock, including
    ;; lots parked outside their normal issue bin. Empty bins may move.
    (define (same-stock-location? bucket)
      (or (zero? (get bucket 'qty))
          (let ([bin (location-of prior bucket)])
            (equal? (place-path prior bin) (place-path model bin)))))
    ;; Controlled inspections reference a versioned standard. Direct
    ;; measurements reference a specification on the operations model.
    (define stations (make-hashtable equal-hash equal?))
    (define (same-used-spec? reading)
      (define controlled? (and (assq 'characteristic reading) #t))
      (define key (list (get reading 'recipe) (get reading 'step)))
      (define id (get reading (if controlled? 'characteristic 'spec)))
      ;; Compare the two actual station bindings once, not a global name
      ;; lookup or a fresh copy of the entire plan for every piece/point.
      (define (unchanged)
        (define candidates (make-hashtable string-hash string=?))
        (define kept (make-hashtable string-hash string=?))
        (for-each (lambda (s) (hashtable-set! candidates (get s 'id) s))
                  (apply operation-specifications model key))
        (for-each (lambda (s)
                    (let ([id (get s 'id)])
                      (when (equal? s (hashtable-ref candidates id #f)) (hashtable-set! kept id #t))))
                  (apply operation-specifications prior key))
        (hashtable-set! stations key kept) kept)
      (and (eq? controlled? (factory-controlled? prior)) (eq? controlled? (factory-controlled? model))
           (hashtable-contains? (or (hashtable-ref stations key #f) (unchanged)) id)))
    (and (equal? (stocks prior) (stocks model))
         (equal? (map material (parts prior)) (map material (parts model)))
         (for-all same-stock-location? (get state 'stock))
         (for-all same-used-spec? (get state 'measurements))
         (or (and (not old) (not new))
             (and old new
                  (for-all (lambda (k) (equal? (get old k) (get new k))) '(id enterprise))
                  (for-all (lambda (k)
                             (for-all (lambda (item) (member item (get new k))) (get old k)))
                           '(areas physicalAssets people certificates jobs))))))

  ;; A single Studio writer owns this directory. The SQLite exclusive lock
  ;; is released by the OS even if Studio dies during a switch.
  (define (catalog dir)
    (define path (path-combine dir "releases.db"))
    (define exists? (file-exists? path))
    (define (lock db)
      (execute-sql db "PRAGMA locking_mode=EXCLUSIVE")
      (execute-sql db "BEGIN EXCLUSIVE")
      (execute-sql db "COMMIT"))
    (when (file-symbolic-link? path) (error 'studio "不允许使用发布目录符号链接"))
    (match (db:start&link #f path 'create lock)
      [#(ok ,db)
       (transaction db
         (unless exists?
           (execute "CREATE TABLE runtime_mode(production INTEGER NOT NULL)")
           (execute "INSERT INTO runtime_mode VALUES(?)" (if production? 1 0)))
         (unless (equal? (execute "SELECT production FROM runtime_mode")
                         (list (vector (if production? 1 0))))
           (error 'studio "生产与演示须使用不同的数据目录"))
         (execute "CREATE TABLE IF NOT EXISTS releases (
             revision INTEGER PRIMARY KEY, action TEXT NOT NULL, origin INTEGER NOT NULL,
             created_ms INTEGER NOT NULL, name TEXT NOT NULL, version INTEGER NOT NULL,
             note TEXT NOT NULL, source TEXT NOT NULL, scenario TEXT NOT NULL,
             journal TEXT NOT NULL UNIQUE, semantics TEXT NOT NULL, evidence TEXT NOT NULL)")
         (execute "CREATE TRIGGER IF NOT EXISTS immutable_update BEFORE UPDATE ON releases
                   BEGIN SELECT raise(ABORT,'immutable release'); END")
         (execute "CREATE TRIGGER IF NOT EXISTS immutable_delete BEFORE DELETE ON releases
                   BEGIN SELECT raise(ABORT,'immutable release'); END")
         (execute "CREATE TRIGGER IF NOT EXISTS immutable_replace BEFORE INSERT ON releases
                   WHEN EXISTS(SELECT 1 FROM releases WHERE revision=NEW.revision OR journal=NEW.journal)
                   BEGIN SELECT raise(ABORT,'immutable release'); END"))
       db]
      [,_ (error 'studio "无法独占发布目录，请检查是否已有工作台运行")]))
  ;; Pre-open every commissioned project before listening. A lost project
  ;; directory or a stale restore must never turn into an empty plant.
  (define (make-project-writer dir initial scenario)
    (define primary
      (let ([index (path-combine dir "studio-index.db")]
            [catalog (path-combine dir "releases.db")])
        (when (or (file-symbolic-link? index)
                  (not (eq? (file-exists? index) (file-exists? catalog))))
          (error 'studio "生产索引与发布目录不完整，请恢复整套备份"))
        (make-deployment dir initial scenario)))
    (define writers (make-hashtable string-hash string=?))
    (define (verify! w expected)
      (unless (equal? expected (w '(identity)))
        (error 'studio "生产登记与已发布版本不符，请核对恢复点"))
      w)
    (define (writer id source script expected)
      (or (hashtable-ref writers id #f)
          (let ([root (path-combine dir (string-append "project-" id))])
            (unless (and (valid-id? id)
                         (for-all (lambda (c) (or (char-alphabetic? c) (char-numeric? c) (char=? c #\-)))
                                  (string->list id))
                         (not (file-symbolic-link? root)))
              (error 'studio "非法项目路径"))
            (when (and expected (not (file-exists? (path-combine root "releases.db"))))
              (error 'studio "已投产项目缺少发布目录，请恢复整套备份"))
            (unless (file-directory? root) (mkdir root))
            (let ([w (make-deployment root (project-model source) script)])
              (when production? (verify! w expected))
              (hashtable-set! writers id w)
              w))))
    (define (watchdog)
      (define delays
        (filter number? (map (lambda (w) (w '(wake)))
                            (cons primary (vector->list (hashtable-values writers))))))
      (if (null? delays) 'infinity (apply min 86400000 delays)))
    (define (bootstrap rows)
      (let ([expected #f])
        (for-each
          (lambda (row)
            (match row
              [#(,id ,source ,script ,revision ,journal)
               (if (equal? id "default")
                   (set! expected (list revision journal))
                   (writer id source script (list revision journal)))]))
          rows)
        (verify! primary expected)
        'ready))
    (lambda (msg)
      (match msg
        [(bootstrap ,rows) (bootstrap rows)]
        [(watchdog) (watchdog)]
        [(project ,id ,source ,script ,inner)
         (guard (e [else (json-error "无法打开项目生产日志，请检查模型与日志绑定")])
           ((writer id source script #f) inner))]
        [,_ (primary msg)])))

  (define-record-type (deployment new-deployment deployment?)
    (fields revision model scenario db engine carried windows journal))
  (define (make-deployment dir initial scenario)
    (define index (catalog dir))
    (define factory-mode? (factory? initial))
    (define (semantics model windows)
      (if factory-mode?
          (let ([package (factory-package model)])
            (when windows
              (json:set! package 'timeline (window-info windows))
              (json:set! package 'inspectionApprovals (apply append (map window-approvals windows))))
            (render-json package))
          (string-append "o2mes/1 " (render-json (schema-info manufacturing)))))
    (define (check-semantics! model windows recorded revision carried)
      (unless (and (equal? recorded (semantics model windows))
                   (or (not windows)
                       (and (eqv? revision (caar windows)) (eqv? carried (cadar windows)))))
        (error 'studio "发布版本的元模型、编译产物、切版边界或运行语义不兼容")))
    (define (with-binding obj db carried windows)
      (when factory-mode?
        (json:set! obj 'manifest (journal-manifest db))
        (json:set! obj 'timeline (if windows (window-info windows) '()))
        (json:set! obj 'carried_through_seq carried))
      obj)
    (define restore (if factory-mode? restore-factory restore-engine))
    (define project-live
      (if factory-mode?
          (lambda (f db engine line)
            (factory-request f db engine line (deployment-windows active)))
          handle-request))
    (define (path name)
      (unless (and (string? name)
                   (or (equal? name "live.db")
                       (and (= (string-length name) 44)
                            (equal? (substring name 0 5) "live-")
                            (equal? (substring name 41 44) ".db")
                            (for-all (lambda (c) (or (char<=? #\0 c #\9) (char<=? #\a c #\f)
                                                    (char=? c #\-)))
                                     (string->list (substring name 5 41))))))
        (error 'studio "非法生产日志名称"))
      (let ([p (path-combine dir name)])
        (when (file-symbolic-link? p) (error 'studio "不允许使用日志符号链接")) p))
    (define (open revision model script name recorded carried opener carry)
      (let ([db (opener (path name) (project-datum model) 'live)])
        (guard (e [else (close-journal! db) (raise e)])
          (require-file-journal! db)
          (when production?
            (transaction db
              (unless recorded
                (execute "CREATE TABLE commission(journal TEXT PRIMARY KEY, revision INTEGER NOT NULL)")
                (execute "INSERT INTO commission VALUES (?,?)" name revision))
              (unless (equal? (execute "SELECT journal,revision FROM commission")
                              (list (vector name revision)))
                (error 'studio "生产日志身份与发布记录不符"))))
          ;; A compatible factory release keeps the ledger and request IDs.
          ;; Verify the proposed model against every committed command before
          ;; exposing the new revision. Never send a device action on replay.
          (for-each
            (lambda (row)
              (apply (lambda (seq t id cmd events)
                       (journal-append! db (- seq 1) t id cmd events)) row))
            carry)
          (let ([windows
                 (and factory-mode?
                      (if recorded (read-windows db model)
                          (let ([previous
                                 (if (= revision 1) '()
                                     (or (deployment-windows active)
                                         (list (list (current) 0 (deployment-model active)))))])
                            ;; seal-windows! audits every protected window and the candidate
                            ;; itself before sealing the exact decisions it used.
                            (when (and (positive? carried)
                                       (not (timing-compatible? (deployment-model active) model)))
                              (audit-structural-change! (deployment-model active) model db previous))
                            (seal-windows! db revision carried model previous))))])
            (when recorded (check-semantics! model windows recorded revision carried))
            (new-deployment revision model script db
              (restore model db 'live erlang:now (lambda (time actions) actions)) carried windows name)))))
    (define (row revision)
      (unless (and (fixnum? revision) (positive? revision)) (error 'studio "无效发布编号"))
      (match (transaction index
               (execute "SELECT source,scenario,journal,semantics,evidence,name,version
                         FROM releases WHERE revision=?" revision))
        [(#(,source ,script ,name ,schema ,report ,title ,version))
         (let ([model (project-model source)])
           (unless (and (eq? factory-mode? (factory? model)) (string? schema)
                        (equal? title (cadr (project-datum model)))
                        (eqv? version (caddr (project-datum model))))
             (error 'studio "发布记录与模型不一致"))
           (let ([evidence (parse-json report)])
             (when factory-mode?
               (let ([approved (json:ref (parse-json schema) 'inspectionApprovals #f)])
                 (unless (and (list? approved)
                              (equal? (render-json (filter (lambda (p) (eqv? revision (json:ref p 'toRevision #f))) approved))
                                      (render-json (json:ref evidence 'inspectionApprovals #f))))
                   (error 'studio "发布记录的检验替代依据不一致"))))
             (list model script name schema (json:ref evidence 'carried_through_seq 'null))))]
        [,_ (error 'studio "找不到发布版本")]))
    (define (latest)
      (vector-ref (car (transaction index (execute "SELECT coalesce(max(revision),0) FROM releases"))) 0))
    (define (install revision model script name action origin note evidence carry commit!)
      ;; Prepare and recover the journal first. Committing the release row
      ;; is the only activation point. A crash before commit leaves at most
      ;; an unreferenced journal. Never re-use such a journal.
      ;; Copied batches retain their original provenance through the preceding
      ;; release. The rollback target (origin) need not be the ledger source.
      (let* ([carried (if (null? carry) 0 (get (engine-state (deployment-engine active)) 'seq))]
             [next (open revision model script name #f carried open-journal carry)])
        (guard (e [else (close-journal! (deployment-db next)) (raise e)])
          (when factory-mode?
            (json:set! evidence 'carried_through_seq carried)
            (json:set! evidence 'inspectionApprovals (window-approvals (car (deployment-windows next)))))
          (let ([recorded (semantics model (deployment-windows next))]
                [source (project-source model)] [report (render-json evidence)])
            (commit! name
              (lambda ()
                (transaction index
                  (execute "INSERT INTO releases VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
                           revision action origin (erlang:now) (cadr (project-datum model)) (caddr (project-datum model))
                           note source script name recorded report)))))
          next)))
    (define active
      (let ([n (latest)])
        (if (zero? n)
            (and (not production?) (not (and factory-mode? (site-standard-binding initial)))
                 (install 1 initial scenario "live.db" "initial" 0 "启动模型" (json:make-object) '()
                          (lambda (name activate!) (activate!))))
            (apply open n (append (row n) (list open-existing-journal '()))))))
    (define (current) (if active (deployment-revision active) 0))
    (define (require-active!)
      (unless active (error 'studio "项目尚未投产，请先通过验收和独立复核发布 R1")))
    (define (wake)
      (and active factory-mode?
           (let* ([engine (deployment-engine active)] [model (deployment-model active)]
                  [state (engine-state engine)] [at (watchdog-boundary model state)])
             (when (and at (<= at (erlang:now)))
               (submit! engine (format "@deadline/~a/~a" at (get state 'seq)) '(tick)))
             (let ([next (watchdog-boundary model (engine-state engine))])
               (and next (max 1 (- next (erlang:now))))))))
    (define (releases)
      ;; Listing does not activate any artifacts. A damaged historical
      ;; package must not break the response after a successful newer commit.
      ;; Opening it for replay or rollback still requires an exact match.
      (define (summary recorded)
        (guard (e [else 'null]) (json:ref (parse-json recorded) 'manifest 'null)))
      (define (item r)
        (match r
          [#(,revision ,action ,origin ,created ,name ,version ,note ,report ,recorded)
           (let* ([evidence (parse-json report)]
                  [item (json:make-object [revision revision] [action action] [origin origin]
                          [created_ms created] [name name] [version version] [note note] [evidence evidence])])
             (when factory-mode?
               (json:set! item 'carried_through_seq (json:ref evidence 'carried_through_seq 'null))
               (json:set! item 'manifest (summary recorded)))
             item)]))
      (json:make-object [ok #t] [revision (current)] [production production?]
        [journal (if (and production? active) (deployment-journal active) 'null)]
        [releases (map item (transaction index
          (execute "SELECT revision,action,origin,created_ms,name,version,note,evidence,semantics
                    FROM releases ORDER BY revision DESC")))]))
    (define (archive n)
      (apply
        (lambda (m script name recorded carried)
          (let ([db (open-existing-journal (path name) (project-datum m) 'live)])
            (dynamic-wind void
              (lambda ()
                (let ([windows (and factory-mode? (read-windows db m))])
                  (check-semantics! m windows recorded n carried)
                  (with-binding
                    (json:extend-object (project-playback (number->string n) db m script 'live) [revision n])
                    db carried windows)))
              (lambda () (close-journal! db)))))
        (row n)))
    (define (check-revision! expected)
      (unless (eqv? expected (current)) (error 'studio "生产版本已经变化，请刷新后重新核对")))
    (define (switch! expected origin model script note report pin? commit!)
      (check-revision! expected)
      (when (and production? (not factory-mode?))
        (error 'studio "工艺路线仅供设计与仿真，请先从路线建厂"))
      (unless (valid-id? note) (error 'studio "请填写 1 至 100 字的变更说明"))
      (unless (eq? factory-mode? (factory? model)) (error 'studio "模型类型不匹配"))
      (when (and (not active) pin?) (error 'studio "首发不支持在制锁版"))
      (when active
       (let* ([prior (deployment-model active)] [db (deployment-db active)]
             [state (engine-state (deployment-engine active))]
             [audited (engine-state (restore prior db 'live #f #f))])
        (when pin?
          (unless (and factory-mode? (timing-compatible? prior model))
            (error 'studio "在制锁版仅支持同一工厂的版本号、工序准备时间和节拍变更"))
          (json:set! report 'wip "pin"))
        (if factory-mode?
            (begin
              ;; Check again on the sole writer. A custom client cannot use
              ;; a successful unrelated trial instead of a reviewed rollout.
              (let* ([changes (standard-upgrades prior model)] [qa (json:ref report 'qualification #f)])
                (when (pair? changes)
                  (unless (and qa (json:ref qa 'reviewer #f) (json:ref qa 'pass #f)
                               (equal? (json:ref qa 'revision #f) expected)
                               (equal? (map (lambda (r) (map (lambda (k) (json:ref r k #f)) '(recipe step from to digest)))
                                            (json:ref qa 'upgrades '()))
                                       (map (lambda (r) (map (lambda (k) (get r k)) '(recipe step from to digest))) changes)))
                    (error 'studio "标准升级必须完成逐工序验收和独立复核"))))
              ;; Only waive ordinary WIP. A hold, investigation, unresolved
              ;; execution, offline resource or open stock count still blocks.
              (unless (and (operations-settled? state pin?)
                           (for-all (lambda (lot) (not (eq? 'held (get lot 'phase)))) (get state 'lots))
                           (for-all (lambda (r) (member (get r 'state)
                                                '("running" "accepted" "dispatched" "inspecting")))
                                    (get state 'runs)))
                (error 'studio "存在未锁版在制批、异常作业、离线资源、待释放设备、隔离、未结单据或未结盘点，无法切版"))
              (unless (equal? state audited) (error 'studio "生产日志已变化，请重新核对"))
              ;; An empty plant can still perform initial commissioning.
              ;; Otherwise the candidate must be executable with the observed bindings.
              (when (and (or (pair? (get state 'devices)) (pair? (get state 'jobs)))
                         (not (devices-covered? model (get state 'devices))))
                (error 'studio "候选工艺缺少设备绑定，请先登记备用设备并完成现场绑定"))
              (when (positive? (get state 'seq))
                (unless (same-ledger? prior model state)
                  (error 'studio "已有工厂流水，无法替换期初库存、物料、单位、库位、历史运营身份或已使用的检验规范"))))
            (let ([status (snapshot prior state 'live)])
              (unless (and (json:ref status 'settled #f) (null? (json:ref status 'blocked '())))
                (error 'studio "有在制工单或停派资源，无法切换生产版本"))
              ;; Another valid history may have the same sequence, yet a
              ;; different order or disposition. Compare the complete live
              ;; projection (replayed plan nodes have distinct identities).
              (unless (equal? (render-json status) (render-json (snapshot prior audited 'live)))
                (error 'studio "生产日志已变化，请重新核对"))))))
      (when (and factory-mode? (pair? (factory-apps model)))
        (let* ([qa (json:ref report 'qualification #f)] [coverage (and qa (json:ref qa 'appCoverage #f))])
          (unless (and coverage (json:ref qa 'reviewer #f) (json:ref qa 'pass #f)
                       (= expected (json:ref qa 'revision -1)) (= (length coverage) (length (factory-apps model)))
                       (for-all (lambda (app row)
                         (and (json:ref row 'pass #f) (equal? (get app 'id) (json:ref row 'id #f))
                              (eqv? (get app 'revision) (json:ref row 'revision #f))
                              (equal? (map (lambda (e) (get e 'id)) (get app 'edges))
                                      (map (lambda (e) (json:ref e 'edge #f)) (json:ref row 'edges '())))))
                         (factory-apps model) coverage))
            (error 'studio "制造业务应用必须逐转换验收和独立复核"))))
      (when (zero? origin)
        (unless (json:ref report 'publishable #f) (error 'studio "发布场景必须有合格产出、无在制、停派或隔离"))
        (unless (null? (transaction index
                         (execute "SELECT 1 FROM releases WHERE name=? AND version>=? LIMIT 1"
                                  (cadr (project-datum model)) (caddr (project-datum model)))))
          (error 'studio "模型版本号必须高于该模型的已发布版本")))
      (let* ([previous (and active (deployment-db active))]
             [name (string-append "live-" (string-downcase (uuid->string (osi_make_uuid))) ".db")])
        (when (file-exists? (path name)) (error 'studio "生产日志重名"))
        (guard (e [else (when (and (= expected (latest)) (file-exists? (path name))) (delete-file (path name)))
                        (raise e)])
          (set! active (install (+ 1 expected) model script name
                                (if (zero? origin) "publish" "rollback") origin note report
                                (if (and previous factory-mode?) (journal-history previous) '()) commit!)))
        (when previous (close-journal! previous))
        (releases)))
    (define (rollback! expected n note report pin? commit!)
      (unless (and (fixnum? n) (< 0 n (current))) (error 'studio "只能回滚到更早的发布版本"))
      (let ([old (archive n)])
        (switch! expected n (project-model (json:ref old 'source #f)) (json:ref old 'scenario #f)
                 note (json:extend-object report [verified_seq (json:ref (json:ref old 'status #f) 'seq #f)]) pin? commit!)))
    (define (live line)
      (require-active!)
      (let ([obj (parse-json line)])
        (unless (json:object? obj) (error 'studio "expected a JSON object"))
        (when (and production? (hashtable-contains? obj 'command))
          (let ([id (json:ref obj 'id #f)])
            (unless (and (string? id) (> (string-length id) 3) (equal? "gw/" (substring id 0 3)))
              (error 'studio "生产命令须由现场网关提交"))))
        (when (or (hashtable-contains? obj 'command) (hashtable-contains? obj 'revision))
          (unless (eqv? (json:ref obj 'revision #f) (current))
            (error 'studio "生产版本不匹配，请查询最新 revision"))
          (json:delete! obj 'revision))
        (json:extend-object
          (project-live (deployment-model active) (deployment-db active)
                          (deployment-engine active) (render-json obj))
          [revision (current)])))
    (lambda (msg)
      (if (equal? msg '(wake)) (wake)
       (guard (e [else (json-error
                       (if (and (condition? e) (message-condition? e))
                           (condition-message e) "发布或日志校验失败，请重新核对版本"))])
        (match msg
          [(identity) (and active (list (current) (deployment-journal active)))]
          [(releases) (releases)]
          [(forecast ,request)
           (require-active!)
           (prepare-forecast (deployment-model active) (deployment-db active) (deployment-windows active)
                             (engine-state (deployment-engine active)) (current) request)]
          [(active)
           (require-active!)
           (let* ([m (deployment-model active)]
                  [obj (if factory-mode?
                           (project-compiled m (journal-manifest (deployment-db active)))
                           (project-compiled m))])
             (with-binding obj (deployment-db active) (deployment-carried active) (deployment-windows active))
             (json:extend-object obj [scenario (deployment-scenario active)] [revision (current)]))]
          [(archive ,n) (archive n)]
          ;; Capture identifiers only, without projecting the whole journal
          ;; or exposing the mutable production state to the review worker.
          [(review-wip ,expected)
           (check-revision! expected)
           (let ([s (engine-state (deployment-engine active))])
             (cons (get s 'seq)
                   (map (lambda (o) (list (get o 'id) (get o 'sku)))
                        (filter (lambda (o) (not (get o 'closed))) (get s 'orders)))))]
          ;; Only internal Studio messages carry closures. The production
          ;; writer serializes gate recording with publishing and rollback.
          [(record-gate ,expected ,record!)
           (check-revision! expected)
           (record!)]
          [(publish ,expected ,model ,script ,note ,report ,pin? ,commit!)
           (switch! expected 0 model script note report pin? commit!)]
          [(rollback ,expected ,n ,note ,report ,pin? ,commit!)
           (rollback! expected n note report pin? commit!)]
          [,_ (live msg)]))))))
