(library (mes deployment)
  (export make-deployment make-project-writer)
  (import (chezscheme) (swish db) (swish json)
          (only (swish io) path-combine)
          (only (swish osi) uuid->string osi_make_uuid)
          (only (swish erlang) match erlang:now)
          (mes metamodel) (mes model) (mes domain) (mes engine) (mes journal)
          (mes protocol) (mes representation) (mes analysis) (mes workbench)
          (only (mes factory model) factory? factory-schema get stocks parts part-id part-bin)
          (only (mes factory runtime) restore-factory)
          (only (mes factory service) factory-request))

  ;; A single Studio writer owns this directory. The SQLite exclusive lock
  ;; is released by the OS even if Studio dies during a switch.
  (define (catalog dir)
    (define (lock db)
      (execute-sql db "PRAGMA locking_mode=EXCLUSIVE")
      (execute-sql db "BEGIN EXCLUSIVE")
      (execute-sql db "COMMIT"))
    (match (db:start&link #f (path-combine dir "releases.db") 'create lock)
      [#(ok ,db)
       (transaction db
         (execute "CREATE TABLE IF NOT EXISTS releases (
             revision INTEGER PRIMARY KEY, action TEXT NOT NULL, origin INTEGER NOT NULL,
             created_ms INTEGER NOT NULL, name TEXT NOT NULL, version INTEGER NOT NULL,
             note TEXT NOT NULL, source TEXT NOT NULL, scenario TEXT NOT NULL,
             journal TEXT NOT NULL UNIQUE, semantics TEXT NOT NULL, evidence TEXT NOT NULL)")
         (execute "CREATE TRIGGER IF NOT EXISTS immutable_update BEFORE UPDATE ON releases
                   BEGIN SELECT raise(ABORT,'immutable release'); END")
         (execute "CREATE TRIGGER IF NOT EXISTS immutable_delete BEFORE DELETE ON releases
                   BEGIN SELECT raise(ABORT,'immutable release'); END"))
       db]
      [,_ (error 'studio "无法独占发布目录，请检查是否已有工作台运行")]))
  ;; Called on the existing Swish writer. TCP continues to select the
  ;; original project. Only Studio can send a project envelope (a list).
  (define (make-project-writer dir initial scenario)
    (define primary (make-deployment dir initial scenario))
    (define writers (make-hashtable string-hash string=?))
    (define (writer id source script)
      (or (hashtable-ref writers id #f)
          (let ([root (path-combine dir (string-append "project-" id))])
            (unless (and (valid-id? id)
                         (for-all (lambda (c) (or (char-alphabetic? c) (char-numeric? c) (char=? c #\-)))
                                  (string->list id))
                         (not (file-symbolic-link? root)))
              (error 'studio "非法项目路径"))
            (unless (file-directory? root) (mkdir root))
            (let ([w (make-deployment root (project-model source) script)])
              (hashtable-set! writers id w)
              w))))
    (lambda (msg)
      (guard (e [else (json-error "无法打开项目生产日志，请检查模型与日志绑定")])
        (match msg
          [(project ,id ,source ,script ,inner) ((writer id source script) inner)]
          [,_ (primary msg)]))))

  (define-record-type (deployment new-deployment deployment?) (fields revision model scenario db engine))
  (define (make-deployment dir initial scenario)
    (define index (catalog dir))
    (define factory-mode? (factory? initial))
    (define semantics (string-append "o2mes/1 "
                       (render-json (schema-info (if factory-mode? factory-schema manufacturing)))))
    (define restore (if factory-mode? restore-factory restore-engine))
    (define project-live (if factory-mode? factory-request handle-request))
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
    (define (open revision model script name opener carry)
      (let ([db (opener (path name) (project-datum model) 'live)])
        (guard (e [else (close-journal! db) (raise e)])
          (require-file-journal! db)
          ;; A compatible factory release keeps the ledger and request IDs.
          ;; Verify the proposed model against every committed command before
          ;; exposing the new revision. Never send a device action on replay.
          (for-each
            (lambda (row)
              (apply (lambda (seq t id cmd events)
                       (journal-append! db (- seq 1) t id cmd events)) row))
            carry)
          (new-deployment revision model script db
            (restore model db 'live erlang:now (lambda (time actions) actions))))))
    (define (row revision)
      (unless (and (fixnum? revision) (positive? revision)) (error 'studio "无效发布编号"))
      (match (transaction index
               (execute "SELECT source, scenario, journal, semantics FROM releases WHERE revision=?" revision))
        [(#(,source ,script ,name ,schema))
         (unless (equal? schema semantics) (error 'studio "发布版本的元模型或运行语义不兼容"))
         (list (project-model source) script name)]
        [,_ (error 'studio "找不到发布版本")]))
    (define (latest)
      (vector-ref (car (transaction index (execute "SELECT coalesce(max(revision),0) FROM releases"))) 0))
    (define (install revision model script name action origin note evidence carry)
      ;; Prepare and recover the journal first. Committing the release row
      ;; is the only activation point. A crash before commit leaves at most
      ;; an unreferenced journal. Never re-use such a journal.
      (let ([next (open revision model script name open-journal carry)])
        (guard (e [else (close-journal! (deployment-db next)) (raise e)])
          (transaction index
            (execute "INSERT INTO releases VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
                     revision action origin (erlang:now) (cadr (project-datum model)) (caddr (project-datum model))
                     note (project-source model) script name semantics (render-json evidence)))
          next)))
    (define active
      (let ([n (latest)])
        (if (zero? n)
            (install 1 initial scenario "live.db" "initial" 0 "启动模型" (json:make-object) '())
            (apply open n (append (row n) (list open-existing-journal '()))))))
    (define (current) (deployment-revision active))
    (define (releases)
      (define (item r)
        (match r
          [#(,revision ,action ,origin ,created ,name ,version ,note ,report)
           (json:make-object [revision revision] [action action] [origin origin]
             [created_ms created] [name name] [version version] [note note] [evidence (parse-json report)])]))
      (json:make-object [ok #t] [revision (current)]
        [releases (map item (transaction index
          (execute "SELECT revision,action,origin,created_ms,name,version,note,evidence
                    FROM releases ORDER BY revision DESC")))]))
    (define (archive n)
      (apply
        (lambda (m script name)
          (let ([db (open-existing-journal (path name) (project-datum m) 'live)])
            (dynamic-wind void
              (lambda ()
                (json:extend-object (project-playback (number->string n) db m script 'live) [revision n]))
              (lambda () (close-journal! db)))))
        (row n)))
    (define (switch! expected origin model script note report)
      (unless (eqv? expected (current)) (error 'studio "生产版本已经变化，请刷新后重新核对"))
      (unless (valid-id? note) (error 'studio "请填写 1 至 100 字的变更说明"))
      (let* ([prior (deployment-model active)] [db (deployment-db active)]
             [state (engine-state (deployment-engine active))]
             [audited (engine-state (restore prior db 'live #f #f))])
        (unless (eq? factory-mode? (factory? model)) (error 'studio "模型类型不匹配"))
        (if factory-mode?
            (begin
              (unless (and (null? (get state 'lots)) (null? (get state 'offline))
                           (null? (get state 'recalls)))
                (error 'studio "存在在制批、离线资源或质量隔离，无法切版"))
              (unless (equal? state audited) (error 'studio "生产日志已变化，请重新核对"))
              (when (positive? (get state 'seq))
                (unless (and (equal? (stocks prior) (stocks model))
                             (equal? (map (lambda (p) (cons (part-id p) (part-bin p))) (parts prior))
                                     (map (lambda (p) (cons (part-id p) (part-bin p))) (parts model))))
                  (error 'studio "已有工厂流水，无法替换期初库存、物料或库位"))))
            (let ([status (snapshot prior state 'live)])
              (unless (and (json:ref status 'settled #f) (null? (json:ref status 'blocked '())))
                (error 'studio "有在制工单或停派资源，无法切换生产版本"))
              (unless (= (state-seq audited) (state-seq state))
                (error 'studio "生产日志已变化，请重新核对")))))
      (when (zero? origin)
        (unless (json:ref report 'publishable #f) (error 'studio "发布场景必须有合格产出、无在制、停派或隔离"))
        (unless (null? (transaction index
                         (execute "SELECT 1 FROM releases WHERE name=? AND version>=? LIMIT 1"
                                  (cadr (project-datum model)) (caddr (project-datum model)))))
          (error 'studio "模型版本号必须高于该模型的已发布版本")))
      (let* ([previous (deployment-db active)]
             [name (string-append "live-" (string-downcase (uuid->string (osi_make_uuid))) ".db")])
        (when (file-exists? (path name)) (error 'studio "生产日志重名"))
        (guard (e [else (when (file-exists? (path name)) (delete-file (path name)))
                        (raise e)])
          (set! active (install (+ 1 expected) model script name
                                (if (zero? origin) "publish" "rollback") origin note report
                                (if factory-mode? (journal-history previous) '()))))
        (close-journal! previous)
        (releases)))
    (define (live line)
      (let ([obj (parse-json line)])
        (unless (json:object? obj) (error 'studio "expected a JSON object"))
        (let ([rev (json:ref obj 'revision #f)])
          (when (or (hashtable-contains? obj 'revision)
                    (and (> (current) 1) (hashtable-contains? obj 'command)))
            (unless (eqv? rev (current)) (error 'studio "生产版本不匹配，请查询最新 revision"))
            (json:delete! obj 'revision)))
        (json:extend-object
          (project-live (deployment-model active) (deployment-db active)
                          (deployment-engine active) (render-json obj))
          [revision (current)])))
    (lambda (msg)
      (guard (e [else (json-error
                       (if (and (condition? e) (message-condition? e))
                           (condition-message e) "发布或日志校验失败，请重新核对版本"))])
        (match msg
          [(releases) (releases)]
          [(active)
           (json:extend-object (project-compiled (deployment-model active))
             [scenario (deployment-scenario active)] [revision (current)])]
          [(archive ,n) (archive n)]
          [(publish ,expected ,model ,script ,note ,report)
           (switch! expected 0 model script note report)]
          [(rollback ,expected ,n ,note)
           (unless (and (fixnum? n) (< 0 n (current))) (error 'studio "只能回滚到更早的发布版本"))
           (let ([old (archive n)])
             (switch! expected n (project-model (json:ref old 'source #f)) (json:ref old 'scenario #f)
                      note (json:make-object [verified_seq (json:ref (json:ref old 'status #f) 'seq #f)])))]
          [,_ (live msg)])))))
