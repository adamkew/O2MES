;; Request-local model service. Nothing in this library reads a production
;; journal, writes a draft, or accepts a client-supplied identity mapping.
(library (mes engineering-session)
  (export open-engineering session-model session-index session-lineage describe-node
          session-catalog session-inspect session-check session-merge session-diff compilation-report session-add-behavior session-restore session-has?)
  (import (chezscheme) (swish json) (mes engineering-index) (mes engineering-policy)
          (mes engineering-query) (mes engineering-references) (mes engineering-refactor) (mes engineering-static) (mes engineering-quantities) (mes factory model)
          (only (mes engineering-impact) engineering-impact/queries)
          (only (mes representation) json->entity)
          (only (mes protocol) render-json)
          (only (mes factory evolution) audit-business-change!)
          (only (mes factory manifest) factory-manifest)
          (only (mes factory analysis) factory-ir-info)
          (only (mes studio-diagnostics) make-range-reader binding-notices)
          (only (mes workbench) project-source) (only (mes metamodel) valid-id? entity-id entity-children schema-entity))

  (define-record-type (session new-session session?)
    (fields model index project lineage objects keys range query))
  (define (check ok message . xs) (unless ok (apply error 'engineering-session message xs)))
  (define (ref obj field) (json:ref obj field #f))
  (define (address path) (map (lambda (p) (list (symbol->string (car p)) (cadr p))) path))
  (define (operation? p) (and (= 2 (length p)) (eq? 'op (caadr p))))
  (define (operation-key p) (map cadr (list-head p 2)))
  ;; A named birth key is independent of row order. For anonymous children
  ;; reuse the birth ordinal only while the owner and child sequence are
  ;; preserved by construction. Untracked source always starts a new epoch.
  (define (birth-key lineage project path)
    (let* ([prefix (and (>= (length path) 2) (operation? (list-head path 2)) (operation-key path))]
           [original (and prefix (assoc prefix (ref lineage 'aliases)))]
           [birth (if original (cons* (car path) (list 'op (cadr original)) (cddr path)) path)])
      (parameterize ([print-length #f] [print-level #f] [print-graph #f] [print-unicode #t])
        (format "~s" (append (list project (ref lineage 'epoch) birth)
                              (if original (cddr original) '()))))))
  (define (open-engineering project lineage f source)
    (define q (make-engineering-query f))
    (define g (query-index q))
    (define objects (make-hashtable string-hash string=?))
    (define keys (make-hashtable equal-hash equal?))
    (define moves (make-hashtable equal-hash equal?))
    (for-each (lambda (x) (hashtable-set! moves (car x) (cadr x))) (json:ref lineage 'moves '()))
    (for-each (lambda (n)
      (define p (get n 'path))
      ;; The full birth address is anchored to one server epoch. Only reviewed
      ;; edits can carry it forward. Repeating children are never re-keyed by
      ;; current text, and their owning operation's birth serial travels too.
      (let ([uid (or (hashtable-ref moves (address p) #f) (birth-key lineage project p))])
        (check (not (hashtable-contains? objects uid)) "工程身份冲突")
        (hashtable-set! objects uid n) (hashtable-set! keys p uid))) (index-nodes g))
    (new-session f g project lineage objects keys (make-range-reader source) q))
  (define (uid-at s p) (hashtable-ref (session-keys s) p #f))
  (define (session-has? s uid) (and (string? uid) (hashtable-contains? (session-objects s) uid)))
  (define (object s uid)
    (or (and (string? uid) (hashtable-ref (session-objects s) uid #f))
        (error 'engineering-session "对象未提供或不属于当前工程版本")))
  (define (describe-node s p)
    (let ([id (uid-at s p)])
      (json:make-object [path (address p)] [objectId id]
        [uid (and (get (index-node (session-index s) p) 'identified) id)])))
  (define (located s p)
    ;; A source range requires exact correspondence, not merely an identity.
    (define native (get (index-node (session-index s) p) 'native))
    (json:extend-object (describe-node s p) [range ((session-range s) p native)]))
  ;; Deliberately smaller than the set of readable fields. In particular, a
  ;; new reference, location or child is not an ordinary identifier change.
  (define editable
    '((factory version) (recipe steps) (op id setup cycle capacity limit) (part label lot) (asset shift)
      (unit-instance wipLimit) (need qty) (dose qty timing) (shift period start duration)
      (layout width depth) (footprint x z width depth height turn) (rack x z width depth height turn)
      (mount x y z width height depth) (lane speed slots enabled)))
  (define (editable-fields tag)
    (let ([fs (cond [(assq tag editable) => cdr] [else '()])])
      (if (and (renamable? tag) (not (memq 'id fs))) (cons 'id fs) fs)))
  (define (session-catalog s entity)
    (let ([tag (and entity (entity-id (language-entity entity)))])
      (json:make-object [objects (map (lambda (n) (describe-node s (get n 'path)))
        (filter (lambda (n) (or (not tag) (eq? tag (get n 'tag))))
                (index-nodes (session-index s))))]
        [quantities (quantity-catalog tag)]
        [scopes (map (lambda (d) (json:make-object [entity (symbol->string (car d))]
          [field (symbol->string (cadr d))] [target (symbol->string (caddr d))]
          [owner (map symbol->string (cadddr d))])) (scoped-fields))])))
  (define (session-inspect s selector candidate)
    (define g (session-index s))
    (define n (if (string? selector) (object s selector)
                  (find (lambda (n) (equal? selector (address (get n 'path)))) (index-nodes g))))
    (define (edge x)
      (json:make-object [source (describe-node s (get x 'source))] [field (symbol->string (get x 'field))]
        [kind (symbol->string (get x 'kind))] [target (describe-node s (get x 'target))]))
    (check n "当前代次没有该对象路径")
    (let* ([p (get n 'path)] [attrs (json:make-object)]
           [field (and candidate (find (lambda (kv) (equal? (symbol->string (car kv)) candidate)) (get n 'attrs)))]
           [choices (and field (index-candidates g p (car field)))]
           [result (json:extend-object (located s p) [fields attrs]
                     [editable (map symbol->string (editable-fields (get n 'tag)))]
                     [incoming (map edge (incoming g p))] [outgoing (map edge (outgoing g p))]
                     [candidates (and choices (map (lambda (x) (describe-node s x)) choices))])])
      (check (or (not candidate) choices) "字段不是可枚举的对象引用")
      (for-each (lambda (kv) (json:set! attrs (car kv) (cdr kv))) (get n 'attrs))
      (when (eq? 'recipe (get n 'tag))
        (json:set! attrs 'steps (map cadr (node-children (get n 'native)))))
      (when (operation? p)
        (let* ([key (operation-key p)] [q (session-query s)] [f (session-model s)]
               [site (apply query-operation q key)] [review (apply operation-references q key)]
               [ir (find (lambda (x) (equal? key (list (ref x 'recipe) (ref x 'op)))) (factory-ir-info f))])
          (define (sites kind)
            (map (lambda (x) (json:make-object [kind (symbol->string (get x 'kind))]
                    [nativePath (format "~s" (get x 'path))])) (get review kind)))
          (check (and ir (eq? 'found (get site 'status)) (equal? (get site 'native) (get n 'native)))
                 "工程路径与 IR 不匹配")
          (json:set! result 'ir ir)
          (json:set! result 'renameReview (json:make-object [direct (sites 'references)]
             [shared (sites 'shared)] [unresolved (sites 'unresolved)] [protected (get review 'protected)]))))
      result))
  (define (session-check s policies)
    (define issues (check-policies (session-index s) policies))
    (json:make-object [valid (not (exists (lambda (d) (equal? "error" (get d 'severity))) issues))]
      [analysis (static-review (session-model s))]
      [diagnostics (map (lambda (d) (json:extend-object (located s (get d 'path))
                     [code (get d 'code)] [severity (get d 'severity)] [message (get d 'message)])) issues)]))

  ;; Branches are finite, compare-and-set edits against one immutable base.
  ;; Never infer a rename from two snapshots. Only steps has an ordered edit.
  (define (branch s edits side)
    (define seen (make-hashtable equal-hash equal?))
    (define (decode x)
      (exact-keys! x '(uid field before after) '(uid field before after))
      (let* ([uid (ref x 'uid)] [n (object s uid)] [p (get n 'path)] [name (ref x 'field)]
             [key (list uid name)] [old (ref x 'before)] [v (ref x 'after)]
             [structure? (and (eq? (get n 'tag) 'recipe) (equal? name "steps"))]
             [attr (if structure? (cons 'steps (map cadr (node-children (get n 'native))))
                       (find (lambda (a) (equal? name (symbol->string (car a)))) (get n 'attrs)))])
        (check (and attr (memq (car attr) (editable-fields (get n 'tag)))) "不支持该类型的字段变更" name)
        (check (and (not (hashtable-contains? seen key)) (equal? old (cdr attr)) (not (equal? old v)))
               "变更重复、没有变化或原值不符" name)
        (check (cond [structure? (and (list? v) (pair? v) (<= (length v) (+ 64 (length old))))]
                     [(string? old) (valid-id? v)]
                     [else (and (fixnum? v) (or (not (eq? 'version (car attr))) (> v old)))])
               "字段类型、版本递增或工序数量错误" name)
        (hashtable-set! seen key #t)
        (row 'key key 'field (car attr) 'path p 'old old 'value v 'side side)))
    (check (and (list? edits) (<= (length edits) 64)) "每支最多 64 个变更")
    (map decode edits))
  (define (change-json x)
    (json:make-object [uid (car (get x 'key))] [path (address (get x 'path))]
      [field (cadr (get x 'key))] [before (get x 'old)] [after (get x 'value)] [side (get x 'side)]))
  ;; Ordered three-way merge. Never retarget a gap across a deletion or move.
  (define (merge-inserts l r)
    (define original (get l 'old))
    (define (gaps items)
      (let loop ([base original] [rest items] [added '()] [out '()])
        (cond [(null? rest) (and (null? base) (reverse (cons (reverse added) out)))]
              [(json:object? (car rest)) (loop base (cdr rest) (cons (car rest) added) out)]
              [(and (pair? base) (equal? (car base) (car rest)))
               (loop (cdr base) (cdr rest) '() (cons (reverse added) out))]
              [else #f])))
    (define a (gaps (get l 'value)))
    (define b (gaps (get r 'value)))
    (and a b (for-all (lambda (x y) (or (null? x) (null? y))) a b)
         (let ([items (apply append (map append a b (append (map list original) '(()))))])
           (check (<= (length items) (+ 64 (length original))) "合并后新增工序过多")
           (put l 'value items 'side "merged"))))
  ;; Two pure reorders commute only if their entire changed intervals are
  ;; disjoint. Checking just the moved endpoints would miss nested moves.
  (define (merge-order l r)
    (define base (get l 'old))
    (define a (get l 'value)) (define b (get r 'value))
    (define (span xs)
      (and (= (length xs) (length base))
           (equal? (list-sort string<? xs) (list-sort string<? base))
           (let ([indices (filter values (map (lambda (old new i) (and (not (equal? old new)) i))
                                              base xs (iota (length xs))))])
             (and (pair? indices) (cons (car indices) (car (reverse indices)))))))
    (define (deletes? xs) (equal? xs (filter (lambda (v) (member v xs)) base)))
    (and (for-all string? a) (for-all string? b)
         (let ([x (span a)] [y (span b)])
           (cond [(and x y (or (< (cdr x) (car y)) (< (cdr y) (car x))))
                  (put l 'value (map (lambda (old left right) (if (equal? old left) right left)) base a b)
                         'side "merged")]
                 [(and (deletes? a) (deletes? b))
                  (let ([kept (filter (lambda (v) (member v b)) a)])
                    (and (pair? kept) (put l 'value kept 'side "merged")))]
                 [else #f]))))
  (define (combine left right)
    (define conflicts '())
    (define merged
      (fold-left (lambda (xs r)
        (let ([l (find (lambda (x) (equal? (get x 'key) (get r 'key))) xs)])
          (cond [(not l) (append xs (list r))]
                [(equal? (render-json (change-json (put l 'side "both")))
                         (render-json (change-json (put r 'side "both")))) (subst (put l 'side "both") l xs)]
                [(and (eq? 'steps (get l 'field)) (or (merge-inserts l r) (merge-order l r))) => (lambda (combined) (subst combined l xs))]
                [else (set! conflicts (cons (json:make-object [left (change-json l)] [right (change-json r)]) conflicts)) xs])))
        left right))
    (values merged (reverse conflicts)))
  (define (apply-group s edits)
    (define base (session-model s))
    (define rename (filter (lambda (x) (eq? (get x 'field) 'id)) edits))
    ;; Use the exact native nodes in this index; never search-and-replace a
    ;; scalar in another object with the same value. Rebuild the entire tree.
    (define patches (make-eq-hashtable))
    (define g (session-index s))
    (define aliases (ref (session-lineage s) 'aliases))
    (define moves (json:ref (session-lineage s) 'moves '()))
    (define target (and (pair? rename) (get (car rename) 'path)))
    (define general? (and target (not (operation? target))))
    (define (transfer! name)
      (define translate (relocated target name))
      (define retained (make-hashtable string-hash string=?))
      (for-each (lambda (x) (hashtable-set! retained (cadr x) #t)) moves)
      (set! moves (filter values (map (lambda (n)
        (let* ([p (get n 'path)] [q (translate p)] [uid (uid-at s p)])
          (and (or (hashtable-contains? retained uid) (and general? (not (equal? p q))))
               (list (address q) uid)))) (index-nodes g))))
      (when (eq? (caar target) 'recipe)
        (set! aliases (map (lambda (a)
          (if (equal? (caar a) (cadar target)) (cons (list name (cadar a)) (cdr a)) a)) aliases))))
    (define serial (+ 1 (json:ref (session-lineage s) 'serial 0)))
    (define (changing? key)
      (exists (lambda (x) (let ([path (get x 'path)])
                (and (>= (length path) 2) (operation? (list-head path 2)) (equal? key (operation-key path))))) edits))
    (define (structure route items)
      (define id (cadr route))
      (define children (node-children route))
      (define (lookup name)
        (or (find (lambda (o) (equal? name (cadr o))) children)
            (error 'engineering-session "不能跨路线移动或引用不存在的工序" name)))
      (define (drop op)
        (define key (list id (cadr op)))
        (define path `((recipe ,id) (op ,(cadr op))))
        (define audit (apply operation-references (session-query s) key))
        (check (and (null? (incoming g path))
                    (for-all (lambda (k) (null? (get audit k))) '(references shared unresolved))
                    (not (changing? key)))
               "被引用或同时修改的工序不能删除" key)
        (set! aliases (remp (lambda (x) (equal? key (car x))) aliases))
        (set! moves (remp (lambda (x) (and (>= (length (car x)) 2)
                                      (equal? (address path) (list-head (car x) 2)))) moves)))
      (define (fresh item)
        (define copy? (and (json:object? item) (hashtable-contains? item 'copy)))
        (define keys (if copy? '(copy id) '(create)))
        (exact-keys! item keys keys)
        (let* ([op (if copy?
                       (let ([original (lookup (ref item 'copy))])
                         (check (and (member (cadr original) items) (not (changing? (list id (cadr original)))))
                                "不能复制另一分支正在修改或删除的工序")
                         (cons* 'op (ref item 'id) (cddr original)))
                       (json->entity factory-schema 'op (ref item 'create)))]
               [name (cadr op)])
          (check (and (valid-id? name) (not (equal? name "-"))
                      (not (exists (lambda (o) (equal? name (cadr o))) children)))
                 "新工序必须使用未占用的新编码" name)
          (set! aliases (cons (list (list id name) name serial) aliases))
          op))
      (check (<= (length (filter json:object? items)) 64) "一次最多新增 64 道工序")
      (for-each (lambda (op) (unless (member (cadr op) items) (drop op))) children)
      (map (lambda (item) (if (string? item) (rewrite (lookup item)) (fresh item))) items))
    (define (rewrite src)
      (define changes (hashtable-ref patches src '()))
      (define (edit a)
        (cond [(assq (car a) changes) => cdr] [else (cdr a)]))
      (cons (car src) (append (map edit (node-attributes src))
        (cond [(assq 'steps changes) => (lambda (x) (structure src (cdr x)))]
              [else (map rewrite (node-children src))]))))
    (define epoch (ref (session-lineage s) 'epoch))
    (check (or (null? rename) (not (exists (lambda (x) (eq? 'steps (get x 'field))) edits)))
           "结构编辑与改名须分别核对")
    (check (<= (length rename) 1) "一次事务至多改名一个对象，禁止猜测改名链")
    (when target
      (let ([name (get (car rename) 'value)])
        (transfer! name)
        (when general?
          (check (= 1 (length edits)) "非工序改名须独立核对完整引用图")
          (rename-patches! g target name patches))))
    (for-each (lambda (x)
      (unless (eq? (get x 'field) 'id)
        (hashtable-update! patches (get (index-node g (get x 'path)) 'native)
          (lambda (xs) (cons (cons (get x 'field) (get x 'value)) xs)) '()))) edits)
    (let* ([f (recompile-factory base (rewrite (get (index-node g '()) 'native)))]
           [next (if (or general? (null? rename)) f
             (let* ([x (car rename)] [key (operation-key (get x 'path))] [name (get x 'value)]
                    [old (assoc key aliases)]
                    [entry (cons (list (car key) name) (if old (cdr old) (list (cadr key))))])
               (set! aliases (cons entry (if old (remove old aliases) aliases)))
               (checked-step-candidate (make-engineering-query f) (car key) (cadr key) name)))])
      (audit-business-change! base next) (audit-business-change! next next)
      (let* ([lineage (json:make-object [epoch epoch] [aliases aliases] [serial serial] [moves moves])]
             [candidate (open-engineering (session-project s) lineage next (project-source next))])
        (when general?
          (verify-relocation! g (session-index candidate) (relocated target (get (car rename) 'value))))
        ;; The sole structural command is recipe.steps. If a transformation
        ;; changes the order/shape of any other collection, fail rather than
        ;; transferring an anonymous child's identity to a different row.
        (for-each (lambda (n)
          (let* ([path (get n 'path)] [uid (uid-at s path)] [tag (get n 'tag)])
            (when (and (session-has? candidate uid) (not (eq? tag 'recipe)))
              (let ([m (object candidate uid)])
                (define (ids session node child)
                  (map (lambda (c) (uid-at session (get c 'path)))
                       (index-children (session-index session) node (caddr child))))
                (for-each (lambda (child)
                  (check (equal? (ids s n child) (ids candidate m child)) "子项身份或顺序无法延续" path))
                  (entity-children (schema-entity factory-schema tag))))))) (index-nodes g))
        (for-each (lambda (x)
          (let ([n (object candidate (car (get x 'key)))])
            (if (eq? 'steps (get x 'field))
                (let ([route (get (get n 'attrs) 'id)])
                  (for-each (lambda (op)
                    (unless (member (cadr op) (get x 'old))
                      (let ([review (operation-references (session-query candidate) route (cadr op))])
                        (check (and (null? (get review 'shared)) (null? (get review 'unresolved)))
                               "新工序命中共享选择器或未判清规则，请先复核" (cadr op)))))
                    (node-children (get n 'native))))
                (check (equal? (get x 'value) (get (get n 'attrs) (get x 'field))) "变更未完整应用")))) edits)
        candidate)))
  (define (session-diff s next edits)
    (define rename (find (lambda (x) (eq? (get x 'field) 'id)) edits))
    (define translate (if rename (relocated (get rename 'path) (get rename 'value)) values))
    (define (details session path)
      (let ([n (index-node (session-index session) path)])
        (json:make-object [position (get n 'ordinal)]
          [fields (map (lambda (a) (list (symbol->string (car a)) (cdr a))) (get n 'attrs))])))
    (define (describe x)
      (let ([p (get x 'path)] [q (get x 'next)] [k (get x 'field)])
        (json:make-object [kind (symbol->string (get x 'kind))]
          [path (and p (address p))] [next (and q (address q))]
          [field (and k (symbol->string k))]
          [before (if q (get x 'before) (details s p))]
          [after (if p (get x 'after) (details next q))])))
    (map describe (index-diff (session-index s) (session-index next) translate)))
  (define (compilation-report s next)
    (define g (session-index s)) (define h (session-index next))
    (define delta (index-diff g h values))
    (define (affected graph side)
      (map address (dependent-paths graph (filter values (map (lambda (d) (get d side)) delta)))))
    (define old (recipes (session-model s))) (define new (recipes (session-model next)))
    (define-values (hits misses) (partition (lambda (r) (memq r old)) new))
    (json:make-object [reused (map recipe-id hits)] [rebuilt (map recipe-id misses)]
      [removed (remp (lambda (id) (member id (map recipe-id new))) (map recipe-id old))]
      [before (affected g 'path)] [after (affected h 'next)] [globalChecks #t]))
  (define (impact s next)
    (define r (engineering-impact/queries (session-query s) (session-query next)))
    (json:make-object [products (get r 'products)] [before (get (get r 'before) 'routes)]
      [after (get (get r 'after) 'routes)] [timingCompatible (get r 'timing-compatible)]
      [review (map symbol->string (get r 'review))]))
  ;; Only for the compiler's additive trial result. Every old node must retain
  ;; its exact path, ordinal and attributes. Allocate every new descendant so
  ;; undo followed by same-name recreation cannot reuse a retired identity.
  (define (session-add-behavior s site model branches policies)
    (define base (session-lineage s))
    (define serial (+ 1 (json:ref base 'serial 0)))
    (define delta (index-diff (session-index s) (model-index model) values))
    (define (birth d)
      (let ([p (get d 'next)])
        (check (and (eq? 'added (get d 'kind))
                    (or (memq (caar p) '(define-operation define-rule define-application))
                        (and (= 3 (length p)) (eq? 'use-application (caaddr p))
                             (equal? (address (list-head p 2)) (ref site 'path)))))
               "组合动作不能改写已有定义或其他工序")
        (list (address p) (parameterize ([print-unicode #t] [print-length #f] [print-level #f] [print-graph #f])
          (format "~s" (list (session-project s) (ref base 'epoch) p 'addition serial))))))
    (check (pair? delta) "未增加制造行为")
    (let* ([lineage (json:make-object [epoch (ref base 'epoch)] [serial serial] [aliases (ref base 'aliases)]
                     [moves (append (map birth delta) (json:ref base 'moves '()))])]
           [source (project-source model)] [next (open-engineering (session-project s) lineage model source)]
           [item (json:make-object [uid (ref site 'objectId)] [path (ref site 'path)] [field "behavior"]
                   [before '()] [after branches] [side "composition"])])
      (values next (json:extend-object (session-check next policies) [conflicts '()] [changes (list item)]
                     [diff (session-diff s next '())] [source source] [impact (impact s next)]
                     [manifest (factory-manifest model)] [compilation (compilation-report s next)]
                     [warnings (binding-notices (factory-binding-notices model) source)]))))
  ;; Only the server's committed confirmation can supply the prior snapshot.
  ;; Keep the allocation watermark even when rolling the design back.
  (define (session-restore s prior base changes policies)
    (define lineage (json:make-object [aliases (ref base 'aliases)] [moves (json:ref base 'moves '())] [epoch (ref base 'epoch)]
                      [serial (+ 1 (json:ref (session-lineage s) 'serial 0))]))
    (define source (project-source prior))
    (define next (open-engineering (session-project s) lineage prior source))
    (define (invert x)
      (json:make-object [uid (ref x 'uid)] [field (ref x 'field)] [side "undo"]
        [path (address (get (object s (ref x 'uid)) 'path))] [before (ref x 'after)] [after (ref x 'before)]))
    (define inverse (map invert changes))
    (define rename (find (lambda (x) (equal? (ref x 'field) "id")) inverse))
    (define edits (if rename (list (row 'field 'id 'value (ref rename 'after)
                                    'path (get (object s (ref rename 'uid)) 'path))) '()))
    (audit-business-change! (session-model s) prior) (audit-business-change! prior prior)
    (when (and rename (not (operation? (get (car edits) 'path))))
      (verify-relocation! (session-index s) (session-index next)
        (relocated (get (car edits) 'path) (ref rename 'after))))
    (when (and rename (operation? (get (car edits) 'path)))
      (let* ([key (operation-key (get (car edits) 'path))]
             [check-model (checked-step-candidate (session-query s) (car key) (cadr key) (ref rename 'after))])
        (check (factory? check-model) "改名撤销未通过审查")))
    (values next (json:extend-object (session-check next policies) [conflicts '()] [changes inverse]
                   [impact (impact s next)] [diff (session-diff s next edits)] [source source]
                   [compilation (compilation-report s next)]
                   [manifest (factory-manifest prior)] [warnings (binding-notices (factory-binding-notices prior) source)])))
  (define (session-merge s left right policies)
    (let ([a (branch s left "left")] [b (branch s right "right")])
      (let-values ([(edits conflicts) (combine a b)])
        (check (pair? edits) "没有工程变更")
        (if (pair? conflicts)
            (values #f (json:make-object [valid #f] [conflicts conflicts]))
            (let* ([next (apply-group s edits)] [model (session-model next)]
                   [source (project-source model)] [result (session-check next policies)])
              (values next (json:extend-object result [conflicts '()] [changes (map change-json edits)] [compilation (compilation-report s next)]
                [impact (impact s next)] [diff (session-diff s next edits)] [source source] [manifest (factory-manifest model)]
                [warnings (binding-notices (factory-binding-notices model) source)])))))))
)
