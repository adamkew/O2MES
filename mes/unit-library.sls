;; Studio-only contract snapshots. No device, employee, project command,
;; scene, invocation, or execution evidence is part of a share.
(library (mes unit-library)
  (export init-unit-library! unit-catalog capture-unit! prepare-unit)
  (import (chezscheme) (swish db) (swish json) (only (swish erlang) erlang:now)
          (mes projects) (mes workbench) (mes governance) (mes protocol)
          (only (mes metamodel) valid-id?) (only (mes representation) instance->json)
          (only (mes factory model) factory-schema))

  (define (init-unit-library! db)
    (transaction db
      (execute "CREATE TABLE IF NOT EXISTS unit_assets(
        owner TEXT NOT NULL, name TEXT NOT NULL, revision INTEGER NOT NULL,
        uid TEXT UNIQUE NOT NULL, recipient TEXT NOT NULL, snapshot TEXT NOT NULL,
        PRIMARY KEY(owner,name,revision))")))
  (define (catalog db id)
    (map (lambda (row) (parse-json (vector-ref row 0)))
      (transaction db (execute "SELECT snapshot FROM unit_assets WHERE owner=? OR recipient=? ORDER BY owner,name,revision DESC" id id))))
  (define (unit-catalog db project)
    (json:make-object [ok #t] [assets (catalog db (field project 'id))]))
  (define (saved project obj)
    (unless (equal? (field project 'generation) (field obj 'expected))
      (error 'studio "草稿已更新，请刷新并重新比较"))
    (instance->json factory-schema (project-datum (project-model (field project 'source)))))
  (define (lookup rows id)
    (find (lambda (x) (equal? id (field x 'id))) rows))
  ;; JSON objects are hashtables; compare fields, preserving array order.
  (define (same? a b)
    (cond [(json:object? a)
           (and (json:object? b) (= (json:size a) (json:size b))
                (for-all (lambda (k) (and (hashtable-contains? b k) (same? (field a k) (field b k))))
                         (vector->list (hashtable-keys a))))]
          [(list? a) (and (list? b) (= (length a) (length b)) (for-all same? a b))]
          [else (equal? a b)]))
  (define (local asset)
    ;; json:extend-object mutates its first argument. Keep the source ID in
    ;; both the ledger and the response when comparing successive revisions.
    (json:extend-object (hashtable-copy (field asset 'definition) #t) [id (field asset 'local)]))
  (define (capture-unit! db project obj)
    (define owner (field project 'id)) (define name (field obj 'name))
    (define recipient (field obj 'recipient)) (define previous (field obj 'previous))
    (define def (lookup (field (saved project obj) 'unitDefinitions) (field obj 'definition)))
    (unless (and def (valid-id? name) (<= (string-length name) 60) (not (equal? name "-"))
                 (fixnum? previous) (<= 0 previous 2147483646))
      (error 'studio "请选取已保存的单元定义，并填写 1 到 60 字的资产名"))
    (unless (or (equal? recipient "") (and (valid-id? recipient) (not (equal? recipient owner))
                (equal? (field (find-project db recipient) 'family) "factory")))
      (error 'studio "每版只可显式共享给另一个工厂项目"))
    (let* ([uid (fresh-id)] [n (+ 1 previous)]
           [entry (with-project-generation db project (lambda ()
             (let* ([rows (execute "SELECT snapshot FROM unit_assets WHERE owner=? AND name=? ORDER BY revision DESC LIMIT 1" owner name)]
                    [prior (and (pair? rows) (parse-json (vector-ref (car rows) 0)))]
                    [series (if prior (field prior 'series) uid)]
                    [item (json:make-object [uid uid] [series series] [local (string-append name " @" series)]
                            [name name] [owner owner] [origin (field project 'name)] [recipient recipient]
                            [revision n] [generation (field project 'generation)] [created_ms (erlang:now)] [definition def])])
               (cond [(not (= previous (if prior (field prior 'revision) 0))) 'stale]
                     [(and prior (not (same? (local prior) (local item)))
                           (<= (field def 'revision) (field (field prior 'definition) 'revision))) 'locked]
                     [else (execute "INSERT INTO unit_assets VALUES (?,?,?,?,?,?)" owner name n uid recipient (render-json item)) item]))))])
      (case entry
        [(stale) (error 'studio "已有新资产版本或名称重复，请重新读取资产库")]
        [(locked) (error 'studio "契约变更必须使用更高的定义版次，不能覆盖或降版")]
        [else (json:make-object [ok #t] [asset entry])])))

  ;; Only the selected immutable contract may replace its own exact visible
  ;; predecessor. Every consumer remains in the model and must compile.
  (define (prepare-unit db project obj)
    (define model (saved project obj))
    (define assets (catalog db (field project 'id)))
    (define asset (find (lambda (a) (equal? (field a 'uid) (field obj 'uid))) assets))
    (unless asset (error 'studio "目标项目不可使用此资产版本"))
    (let* ([id (field asset 'local)] [new (local asset)] [defs (field model 'unitDefinitions)]
           [old (lookup defs id)] [upgrade (and old (not (same? new old)))]
           [refs (filter (lambda (x) (equal? (field x 'definition) id)) (field model 'unitInstances))]
           [calls (filter (lambda (c) (lookup refs (field c 'instance))) (field model 'unitCalls))])
      (when upgrade
        (unless (and (> (field new 'revision) (field old 'revision))
                     (exists (lambda (p) (and (equal? (field p 'uid) (field obj 'from))
                                               (equal? (field p 'series) (field asset 'series))
                                               (< (field p 'revision) (field asset 'revision))
                                               (same? (local p) old))) assets))
          (error 'studio "来源不匹配、本地定义已修改或不能降版，请先核对当前契约"))
        (when (pair? refs)
          (unless (for-all (lambda (key) (same? (field old key) (field new key))) '(stages inputs))
            (error 'studio "已绑定实例的槽位、端口或检验契约变化，不能原位升级，请另建资产并显式重绑"))
          (unless (for-all (lambda (key) (equal? (field (car (field old 'outputs)) key)
                                                 (field (car (field new 'outputs)) key))) '(unit kind))
            (error 'studio "不能改变已绑定的输出类别或单位"))))
      (unless (or old (equal? (field obj 'from) "")) (error 'studio "当前工程没有所选基线"))
      (when upgrade (for-each (lambda (x) (json:set! x 'revision (field new 'revision))) refs))
      (json:set! model 'unitDefinitions (if old (map (lambda (d) (if (eq? d old) new d)) defs) (append defs (list new))))
      (json:extend-object (project-compiled (project-compile-json "factory" model))
        [change (cond [upgrade "upgrade"] [old "current"] [else "adopt"])] [uid (field asset 'uid)]
        [instances (map (lambda (x) (field x 'id)) refs)] [calls (map (lambda (x) (field x 'id)) calls)]))))
