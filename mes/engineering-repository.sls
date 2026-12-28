;; Development repository: named immutable bases and append-only versions of
;; proposals. A branch version contains the whole edit set against its base,
;; not a mutable factory or a second writer for project drafts.
(library (mes engineering-repository)
  (export init-engineering-repository! repository-list repository-read repository-save! repository-merge)
  (import (chezscheme) (swish db) (swish json) (only (swish erlang) match)
          (only (mes projects) field fresh-id) (only (mes protocol) parse-json render-json)
          (only (mes metamodel) valid-id?) (only (mes workbench) project-model)
          (only (mes factory manifest) factory-manifest factory-package-text)
          (mes engineering-session) (mes engineering-modules) (only (mes engineering-quantities) quantity-contract)
          (only (mes engineering-index) reference-contract))
  (define (check ok msg) (unless ok (error 'engineering-repository msg)))
  (define (init-engineering-repository! db)
    (transaction db
      (execute "CREATE TABLE IF NOT EXISTS engineering_revisions(
        project TEXT NOT NULL, revision TEXT NOT NULL, ticket TEXT NOT NULL,
        generation INTEGER NOT NULL, base TEXT NOT NULL, name TEXT NOT NULL,
        version INTEGER NOT NULL CHECK(version>=0), parent TEXT NOT NULL,
        intent TEXT NOT NULL, snapshot TEXT NOT NULL,
        PRIMARY KEY(project,revision), UNIQUE(project,ticket), UNIQUE(project,base,name,version))")
      (execute "CREATE TRIGGER IF NOT EXISTS engineering_keep_update BEFORE UPDATE ON engineering_revisions
                BEGIN SELECT RAISE(ABORT,'immutable engineering revision'); END")
      (execute "CREATE TRIGGER IF NOT EXISTS engineering_keep_delete BEFORE DELETE ON engineering_revisions
                BEGIN SELECT RAISE(ABORT,'immutable engineering revision'); END")))
  (define (summary row)
    (match row
      [#(,id ,ticket ,g ,base ,name ,v ,parent)
       (json:make-object [revision id] [ticket ticket] [generation g] [base base] [name name]
                         [version v] [parent (if (equal? parent "") #f parent)])]))
  (define (repository-list db project)
    (json:make-object [versions (map summary (transaction db
      (execute "SELECT revision,ticket,generation,base,name,version,parent FROM engineering_revisions
                WHERE project=? ORDER BY rowid DESC" (field project 'id))))]))
  (define (lookup db project selector key)
    (check (valid-id? key) "请提供原版本或保存票据")
    (match (transaction db
      (if (eq? selector 'revision)
          (execute "SELECT snapshot FROM engineering_revisions WHERE project=? AND revision=?" (field project 'id) key)
          (execute "SELECT snapshot FROM engineering_revisions WHERE project=? AND ticket=?" (field project 'id) key)))
      [(#(,text))
       (let* ([snapshot (parse-json text)] [f (project-model (field snapshot 'source))])
         (check (and (equal? (field project 'id) (field snapshot 'project))
                     (equal? key (field (field snapshot 'record) selector))
                     (equal? (factory-package-text f) (field snapshot 'artifact))) "原工程版本或制品不匹配")
         snapshot)]
      [else (error 'engineering-repository "找不到本项目的工程版本或票据")]))
  (define (repository-read db project selector key)
    (let ([snapshot (lookup db project selector key)])
      ;; This is the original evidence, not an invitation to edit old UIDs.
      (json:delete! snapshot 'artifact)
      (json:make-object [snapshot snapshot])))
  (define (contract)
    (json:make-object [quantities (quantity-contract)] [scopes (reference-contract)]))
  (define (require-base db project s key book)
    (let* ([snap (lookup db project 'revision key)] [row (field snap 'record)])
      (check (and (= 0 (field row 'version)) (equal? key (field row 'base))
                  (= (field project 'generation) (field row 'generation))
                  (equal? (field project 'source) (field snap 'source))
                  (equal? (render-json (field snap 'baseLineage)) (render-json (session-lineage s)))
                  (equal? (render-json (field snap 'contract)) (render-json (contract)))
                  (equal? (render-json (json:make-object [book book]))
                          (render-json (json:make-object [book (field snap 'rulebook)]))))
             "基线不是当前草稿、身份或规则版本，禁止自动换基")))
  (define (review s edits policies)
    (let-values ([(next result) (session-merge s edits '() policies)])
      (check (and next (field result 'valid)) "分支提案未通过工程约束，请先预审")
      (values next result)))
  (define (repository-save! db project s request policies book)
    (define project-id (field project 'id))
    (define generation (field project 'generation))
    (define baseline? (equal? (field request 'action) "baseline-save"))
    (define name (field request 'name)) (define ticket (field request 'ticket))
    (define revision (fresh-id)) (define intent (render-json request))
    (define base (if baseline? revision (field request 'base)))
    (define previous (and (not baseline?) (field request 'previous)))
    (define edits (if baseline? '() (field request 'left)))
    (define origin
      (and baseline? (hashtable-contains? request 'bundle)
           (let ([lock (field request 'lock)])
             (check (string? lock) "模块基线必须提供原锁")
             (let-values ([(f info) (link-modules (field request 'bundle) lock)])
               (check (equal? (factory-package-text f) (factory-package-text (session-model s)))
                      "模块基线没有重建当前工程")
               info))))
    (define (append! model result)
      (define head (and (not baseline?)
        (match (execute "SELECT revision,version FROM engineering_revisions
                         WHERE project=? AND base=? AND name=? AND version>0 ORDER BY version DESC LIMIT 1"
                        project-id base name)
          [() #f] [(#(,id ,v)) (cons id v)])))
      (define version (cond [baseline? 0] [head (+ 1 (cdr head))] [else 1]))
      (define parent (cond [baseline? ""] [head (car head)] [else base]))
      (define record (summary (vector revision ticket generation base name version parent)))
      (define snapshot (json:make-object [project project-id] [record record] [rulebook book]
        [contract (contract)] [origin origin] [baseLineage (session-lineage s)] [left edits]
        [source (if baseline? (field project 'source) (field result 'source))]
        [artifact (factory-package-text model)] [manifest (factory-manifest model)]
        [diff (if baseline? '() (field result 'diff))] [diagnostics (field result 'diagnostics)]))
      (check (equal? previous (and head (car head))) "分支已更新，请保留提案并核对分支头")
      (execute "INSERT INTO engineering_revisions(project,revision,ticket,generation,base,name,version,parent,intent,snapshot)
                VALUES(?,?,?,?,?,?,?,?,?,?)" project-id revision ticket generation base name version parent intent (render-json snapshot))
      (json:make-object [record record] [duplicate #f]))
    (check (and (valid-id? ticket) (valid-id? name) (or (not previous) (valid-id? previous))) "需要名称、票据和准确的前版")
    (unless baseline? (require-base db project s base book))
    (let-values ([(next result) (if baseline? (values s (session-check s policies)) (review s edits policies))])
      (check (field result 'valid) "基线未通过工程约束")
      (transaction db
        (check (equal? (execute "SELECT generation FROM projects WHERE id=?" project-id) (list (vector generation)))
               "工程代次已变化，未登记版本")
        (match (execute "SELECT intent,snapshot FROM engineering_revisions WHERE project=? AND ticket=?" project-id ticket)
          [() (append! (session-model next) result)]
          [(#(,old ,text))
           (check (equal? old intent) "保存票据已用于不同提案，不能覆盖")
           (json:make-object [record (field (parse-json text) 'record)] [duplicate #t])]))))
  (define (repository-merge db project s versions policies book)
    (check (and (list? versions) (<= 1 (length versions) 2)) "请选择一个或两个明确的分支版本")
    (let* ([snaps (map (lambda (key) (lookup db project 'revision key)) versions)]
           [rows (map (lambda (x) (field x 'record)) snaps)] [base (field (car rows) 'base)])
      (check (and (for-all (lambda (r) (and (> (field r 'version) 0) (equal? base (field r 'base)))) rows)
                  (or (null? (cdr rows)) (not (equal? (field (car rows) 'name) (field (cadr rows) 'name)))))
             "只能合并同一基线的不同分支")
      (require-base db project s base book)
      (for-each (lambda (snapshot)
        (let-values ([(next result) (review s (field snapshot 'left) (if book (field book 'rules) '()))])
          (check (and (equal? (field snapshot 'source) (field result 'source))
                      (equal? (field snapshot 'artifact) (factory-package-text (session-model next))))
                 "分支不能从原基线重建"))) snaps)
      (let-values ([(next result) (session-merge s (field (car snaps) 'left)
                   (if (pair? (cdr snaps)) (field (cadr snaps) 'left) '()) policies)])
        (values next (json:extend-object result [parents versions] [origin (json:make-object [base base])])))))
)
