(library (mes deployment)
  (export make-deployment)
  (import (chezscheme) (swish db) (swish json)
          (only (swish io) path-combine)
          (only (swish osi) uuid->string osi_make_uuid)
          (only (swish erlang) match erlang:now)
          (mes metamodel) (mes model) (mes domain) (mes engine) (mes journal)
          (mes protocol) (mes representation) (mes analysis))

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
  (define-record-type (deployment new-deployment deployment?) (fields revision model scenario db engine))
  (define (make-deployment dir initial scenario)
    (define index (catalog dir))
    (define semantics (string-append "o2mes/1 " (render-json (schema-info manufacturing))))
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
    (define (open revision model script name opener)
      (let ([db (opener (path name) (model->datum model) 'live)])
        (guard (e [else (close-journal! db) (raise e)])
          (require-file-journal! db)
          (new-deployment revision model script db
            (restore-engine model db 'live erlang:now (lambda (time actions) actions))))))
    (define (row revision)
      (unless (and (fixnum? revision) (positive? revision)) (error 'studio "无效发布编号"))
      (match (transaction index
               (execute "SELECT source, scenario, journal, semantics FROM releases WHERE revision=?" revision))
        [(#(,source ,script ,name ,schema))
         (unless (equal? schema semantics) (error 'studio "发布版本的元模型或运行语义不兼容"))
         (list (read-source source) script name)]
        [,_ (error 'studio "找不到发布版本")]))
    (define (latest)
      (vector-ref (car (transaction index (execute "SELECT coalesce(max(revision),0) FROM releases"))) 0))
    (define (install revision model script name action origin note evidence)
      ;; Prepare and recover the journal first. Committing the release row
      ;; is the only activation point. A crash before commit leaves at most
      ;; an unreferenced, empty journal. Never re-use such a journal.
      (let ([next (open revision model script name open-journal)])
        (guard (e [else (close-journal! (deployment-db next)) (raise e)])
          (transaction index
            (execute "INSERT INTO releases VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
                     revision action origin (erlang:now) (model-name model) (model-version model)
                     note (model-source model) script name semantics (render-json evidence)))
          next)))
    (define active
      (let ([n (latest)])
        (if (zero? n)
            (install 1 initial scenario "live.db" "initial" 0 "启动模型" (json:make-object))
            (apply open n (append (row n) (list open-existing-journal))))))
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
          (let ([db (open-existing-journal (path name) (model->datum m) 'live)])
            (dynamic-wind void
              (lambda ()
                (json:extend-object (playback (number->string n) db m script 'live) [revision n]))
              (lambda () (close-journal! db)))))
        (row n)))
    (define (switch! expected origin model script note report)
      (unless (eqv? expected (current)) (error 'studio "生产版本已经变化，请刷新后重新核对"))
      (unless (valid-id? note) (error 'studio "请填写 1 至 100 字的变更说明"))
      (let ([status (snapshot (deployment-model active) (engine-state (deployment-engine active)) 'live)])
        (unless (and (json:ref status 'settled #f) (null? (json:ref status 'blocked '())))
          (error 'studio "有在制工单或停派资源，无法切换生产版本")))
      (let ([audited (replay-journal (deployment-model active) (deployment-db active)
                                    'live (lambda args (void)))])
        (unless (= (state-seq audited) (state-seq (engine-state (deployment-engine active))))
          (error 'studio "生产日志已变化，请重新核对")))
      (when (zero? origin)
        (unless (json:ref report 'publishable #f) (error 'studio "发布场景必须投放并结束工单，且无停派资源"))
        (unless (null? (transaction index
                         (execute "SELECT 1 FROM releases WHERE name=? AND version>=? LIMIT 1"
                                  (model-name model) (model-version model))))
          (error 'studio "模型版本号必须高于该模型的已发布版本")))
      (let* ([previous (deployment-db active)]
             [name (string-append "live-" (string-downcase (uuid->string (osi_make_uuid))) ".db")])
        (when (file-exists? (path name)) (error 'studio "生产日志重名"))
        (set! active (install (+ 1 expected) model script name
                             (if (zero? origin) "publish" "rollback") origin note report))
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
          (handle-request (deployment-model active) (deployment-db active)
                          (deployment-engine active) (render-json obj))
          [revision (current)])))
    (lambda (msg)
      (guard (e [else (json-error
                       (if (and (condition? e) (message-condition? e))
                           (condition-message e) "发布或日志校验失败，请重新核对版本"))])
        (match msg
          [(releases) (releases)]
          [(active)
           (json:extend-object (compiled (deployment-model active))
             [scenario (deployment-scenario active)] [revision (current)])]
          [(archive ,n) (archive n)]
          [(publish ,expected ,model ,script ,note ,report)
           (switch! expected 0 model script note report)]
          [(rollback ,expected ,n ,note)
           (unless (and (fixnum? n) (< 0 n (current))) (error 'studio "只能回滚到更早的发布版本"))
           (let ([old (archive n)])
             (switch! expected n (read-source (json:ref old 'source #f)) (json:ref old 'scenario #f)
                      note (json:make-object [verified_seq (json:ref (json:ref old 'status #f) 'seq #f)])))]
          [,_ (live msg)])))))
