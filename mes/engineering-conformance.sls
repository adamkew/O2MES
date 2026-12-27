;; Offline checks against an independently supplied drawing/control plan.
;; No authority to approve engineering, release work, or infer trial results.
(library (mes engineering-conformance)
  (export engineering-conformance engineering-conformance/views trial-operations
          control-results make-physical-lookup)
  (import (except (chezscheme) fields inspect) (mes factory model) (mes engineering-impact) (mes engineering-query) (mes engineering-constraints)
          (only (mes metamodel) valid-id?) (only (mes factory evolution) audit-business-change!)
          (mes engineering-view) (mes factory inspection-source))

  (define (check ok message . items)
    (unless ok (apply error 'engineering-conformance message items)))
  (define (unique xs)
    (reverse (fold-left (lambda (out x) (if (member x out) out (cons x out))) '() xs)))
  (define (unique! xs)
    (check (= (length xs) (length (unique xs))) "重复的检查范围或依据项" xs))
  (define (group? x tag n)
    (and (list? x) (>= (length x) n) (eq? tag (car x))))
  (define (number-in? x lo hi) (and (fixnum? x) (<= lo x hi)))
  (define (natural? x) (number-in? x 1 2147483647))
  (define (interval? lo hi)
    (and (number-in? lo -2147483648 2147483647) (number-in? hi lo 2147483647)))
  (define (fields record names) (map (lambda (name) (get record name)) names))
  (define (serials f)
    (let ([ops (factory-operations f)])
      (if ops (map (lambda (x) (fields x '(equipment id serial))) (get ops 'physicalAssets)) '())))
  (define (physical ids table)
    (map (lambda (id) (or (assoc id table) (list id #f #f))) (list-sort string<? ids)))
  (define cycle-ms (parameter-domain 'op 'cycle))
  (define quota (parameter-domain 'need 'qty))
  (define dose (parameter-domain 'dose 'qty))
  (define revision (parameter-domain 'standard 'revision))
  (define lower (parameter-domain 'standard 'lower))
  (define upper (parameter-domain 'standard 'upper))
  (define (standard? x)
    (and (list? x) (pair? x) (memq (car x) '(standard specification continuity))
         (or (= (length x) 8) (and (= (length x) 9) (not (eq? (car x) 'continuity))
                                   (inspection-file? (list-ref x 8))))
         (for-all valid-id? (map (lambda (i) (list-ref x i)) '(1 2 4 7)))
         (in-domain? revision (cadddr x)) (in-domain? lower (list-ref x 5))
         (in-domain? upper (list-ref x 6)) (<= (list-ref x 5) (list-ref x 6))))
  (define (setting? x)
    (and (group? x 'setting 5) (= 5 (length x)) (valid-id? (cadr x)) (valid-id? (caddr x))
         (interval? (cadddr x) (list-ref x 4))))
  (define (valid-rule? x)
    (and (list? x) (pair? x)
      (case (car x)
        [(cycle) (and (= 4 (length x)) (equal? (cadr x) "ms") (in-domain? cycle-ms (caddr x))
                      (in-domain? cycle-ms (cadddr x)) (<= (caddr x) (cadddr x)))]
        [(allocation) (and (= 9 (length x)) (for-all valid-id? (list-head (cdr x) 3))
                           (in-domain? quota (list-ref x 4)) (in-domain? dose (list-ref x 5))
                           (member (list-ref x 6) '("begin" "scan" "manual" "finish"))
                           (for-all valid-id? (list-tail x 7)))]
        [(pool) (and (>= (length x) 3) (valid-id? (cadr x))
                     (for-all (lambda (r) (and (list? r) (= 3 (length r)) (for-all valid-id? r))) (cddr x))
                     (begin (unique! (map car (cddr x))) #t))]
        [(program) (and (>= (length x) 4) (valid-id? (cadr x)) (natural? (caddr x))
                        (for-all setting? (cdddr x)) (begin (unique! (map cadr (cdddr x))) #t))]
        [(standard) (standard? x)]
        [(checks) (and (pair? (cdr x)) (for-all standard? (cdr x))
                       (begin (unique! (map cadr (cdr x))) #t))]
        [(inspection) (and (= 4 (length x)) (member (cadr x) '("batch" "sample" "all"))
                           (number-in? (caddr x) 1 1000000) (member (cadddr x) '("pool" "fixed")))]
        [(material) (and (= 4 (length x)) (valid-id? (cadr x)) (valid-id? (caddr x)) (natural? (cadddr x)))]
        [else #f])))
  (define (rule-key x)
    (case (car x) [(pool material) (list-head x 2)] [(allocation) (list 'material (cadr x))]
          [(standard) 'checks] [else (car x)]))
  ;; Independently supplied allocations must describe a complete unit.
  ;; Never balance across alternative routes, outputs, units or SKUs.
  (define (check-allocations! clauses)
    (define groups (make-hashtable equal-hash equal?))
    (define order '())
    (for-each (lambda (a)
      (for-each (lambda (rule)
        (when (memq (car rule) '(material allocation))
          (let ([k (list (cadr a) (caddr a) (cadr rule))])
            (unless (hashtable-contains? groups k) (set! order (cons k order)))
            (hashtable-update! groups k (lambda (xs) (cons rule xs)) '())))) (cddddr a))) clauses)
    (for-each (lambda (k)
      (define group (hashtable-ref groups k '()))
      (define first (assq 'allocation group))
      (when first
        (check (and (not (assq 'material group))
                    (for-all (lambda (r) (equal? (list-head first 5) (list-head r 5))) group)
                    (= (list-ref first 4) (total (map (lambda (r) (list-ref r 5)) group))))
               "分站依据须同单位、同定额且合计为整件，不得混用全量要求" k (reverse group))))
      (reverse order)))
  (define triggers '(cycle setup program candidates physical checks control feeds parts scopes standards))
  (define (validate-plan! plan f)
    (check (and (group? plan 'control-plan 6) (equal? (factory-name f) (cadr plan))
                (valid-id? (caddr plan)) (natural? (cadddr plan)) (group? (list-ref plan 4) 'retrial 1))
           "须提供同厂控制计划、编号、版次、试制触发项和检查范围")
    (let ([keys (cdr (list-ref plan 4))])
      (unique! keys)
      (for-each (lambda (k) (check (memq k triggers) "未知试制触发项" k)) keys))
    (for-each (lambda (a)
      (check (and (group? a 'at 5) (for-all valid-id? (list-head (cdr a) 3))) "检查须指定工艺、产出与工步" a)
      (for-each (lambda (x) (check (valid-rule? x) "控制计划检查项、单位或范围无效" x)) (cddddr a))
      (unique! (map rule-key (cddddr a)))) (list-tail plan 5))
    (unique! (map (lambda (a) (list (cadr a) (cadddr a))) (list-tail plan 5)))
    (check-allocations! (list-tail plan 5)))

  ;; Read compiled values, including resolved standards and eligible candidates.
  ;; A material rule is deliberately for a full one-station allocation.
  (define (observe f serials op rule)
    (define control (and (assq 'control op) (get op 'control)))
    (define (actual-spec s) (inspection-origin control s))
    (case (car rule)
      [(cycle) (list 'cycle "ms" (get op 'cycle))]
      [(allocation) (allocation-line f op (cadr rule))]
      [(pool) (let ([p (assoc (cadr rule) (get op 'candidates))])
                (and p (cons* 'pool (car p) (physical (cdr p) serials))))]
      [(program) (let ([p (get op 'program)])
                   (and p (cons* 'program (get p 'code) (get p 'revision)
                            (map (lambda (s) (cons 'setting (fields s '(id unit lower upper)))) (get p 'settings)))))]
      [(standard) (and control (pair? (get op 'checks)) (actual-spec (car (get op 'checks))))]
      [(checks) (and control (cons 'checks (map actual-spec (get op 'checks))))]
      [(inspection) (and control (pair? (get op 'checks))
                         (list 'inspection (get control 'sampling) (get control 'count)
                               (if (get control 'poolInspection) "pool" "fixed")))]
      [(material)
       (let* ([sku (cadr rule)] [n (assoc sku (part-bom (product f (get op 'part))))]
              [feeds (filter (lambda (x) (equal? sku (get x 'part))) (get op 'feeds))])
         (and n (list 'material sku (part-unit (product f sku)) (cdr n) (map (lambda (x) (get x 'qty)) feeds))))]))
  (define (matches? expected actual)
    (and actual
      (case (car expected)
        [(cycle) (<= (caddr expected) (caddr actual) (cadddr expected))]
        [(pool) (equal? (list-sort (lambda (a b) (string<? (car a) (car b))) (cddr expected)) (cddr actual))]
        [(material) (equal? actual (append expected (list (list (cadddr expected)))))]
        [else (equal? expected actual)])))
  (define (inspect q serials target)
    (define where (list-head (cdr target) 3))
    (define op (query-entry q (car where) (caddr where)))
    (define (evaluate rule)
      (define actual (and op (equal? (get op 'part) (cadr where)) (observe (query-factory q) serials op rule)))
      (row 'where where 'expected rule 'actual actual
           'result (cond [(not op) 'missing-step] [(not (equal? (get op 'part) (cadr where))) 'wrong-output]
                         [(matches? rule actual) 'matches] [else 'mismatch])))
    (map evaluate (cddddr target)))

  ;; Candidate IDs alone miss a new physical serial assigned to an existing
  ;; resource. Trace both old and new users, including secondary test gauges.
  (define (used-ids e)
    (unique (append (apply append (map cdr (get e 'candidates)))
                    (filter values (map (lambda (s) (and (assq 'gauge s) (get s 'gauge))) (get e 'checks))))))
  (define (make-physical-lookup q)
    (let ([table (serials (query-factory q))])
      (lambda (step) (physical (used-ids step) table))))
  (define (inspect-plan q table plan)
    (apply append (map (lambda (t) (inspect q table t)) (list-tail plan 5))))
  ;; Single-snapshot lookup does not presume a comparison, approval or trial.
  (define (control-results q plan)
    (let ([f (query-factory q)])
      (validate-plan! plan f)
      (inspect-plan q (serials f) plan)))
  (define (physical-changes a b before after)
    (define old (delay (query-steps before))) (define new (delay (query-steps after)))
    (define (users entries id)
      (map (lambda (e) (fields e '(recipe op part)))
           (filter (lambda (e) (member id (used-ids e))) (force entries))))
    (filter values (map (lambda (id)
      (let ([x (assoc id a)] [y (assoc id b)])
        (and (not (equal? x y))
             (row 'asset id 'from x 'to y 'before (users old id) 'after (users new id)))))
      (unique (map car (append a b))))))
  (define (physical-reach q changes side)
    (query-downstream q (map caddr (apply append (map (lambda (r) (get r side)) changes)))))

  ;; The locked product template is an additional dependency, even when no
  ;; current model uses that profile. Do not reconfigure the new factory to
  ;; make a stale catalog appear valid. Compare declared needs, not dispatch.
  (define (profile-risks pack before after a b)
    (define catalog (cadddr pack))
    (define selection (cddddr (list-ref pack 4)))
    (define profiles (cdr (list-ref (caddr pack) 4))) ; checked by rebuild-engineering
    (define tests (cdr (assq 'tests (cddddr catalog))))
    (define ops (cdr (assq 'steps (cddddr catalog))))
    (define execution (assq 'execution (cdddr (factory-datum after))))
    (define standards (if execution (rows 'standard (list-tail execution 5)) '()))
    (define locks (unique (apply append (map cddr tests))))
    (define drift (filter (lambda (s) (not (member s standards))) locks))
    (define (supply f table pool)
      (physical (map asset-id (filter (lambda (asset) (asset-has-pool? asset pool)) (assets f))) table))
    (define (describe profile)
      (define (resolve value) (if (pair? value) (cadr (assoc (cadr value) (cdr profile))) value))
      (define uses (map car (filter (lambda (x) (equal? (caddr x) (car profile))) selection)))
      (define requirements (unique (apply append (map (lambda (op)
        (map (lambda (r) (list (cadr op) (resolve (cadr r)))) (rows 'require (list-tail op 8)))) ops))))
      (define affected (filter values (map (lambda (t)
        (let ([id (resolve (list 'arg (cadr t)))])
          (and (exists (lambda (s) (equal? (cadr s) id)) drift) (list (car t) id)))) tests)))
      (define changes (filter values (map (lambda (r)
        (let ([x (supply before a (cadr r))] [y (supply after b (cadr r))])
          (and (not (equal? x y)) (append r (list x y))))) requirements)))
      (row 'profile (car profile) 'baseline-users uses 'standard-drift affected 'pool-changes changes))
    (row 'catalog (list (caddr catalog) (cadddr catalog)) 'locked-drift drift 'profiles (map describe profiles)))

  ;; A control plan can ignore the representation of a linked feed row,
  ;; not the row order, units or any other field. Only consume a positive
  ;; proof from the same pair of compiled snapshots. Keep the raw impact.
  (define (representation-only? site)
    (and (eq? 'key-order-only (get site 'feed-structure))
         (eq? 'same (get site 'effective-change))))
  (define (trial-operations impact)
    (define excluded (make-hashtable equal-hash equal?))
    (define (project op)
      (define fields (get op 'fields))
      (if (and (assq 'feeds fields) (equal? (get op 'from) (get op 'to))
               (hashtable-contains? excluded (list (get op 'recipe) (get op 'from) (get op 'step))))
          (put op 'fields (remq (assq 'feeds fields) fields)) op))
    (cond [(assq 'feed-review impact) => (lambda (p)
            (for-each (lambda (s) (when (representation-only? s) (hashtable-set! excluded (get s 'where) #t)))
                      (get (cdr p) 'sites))
            (map project (get impact 'operations)))]
          [else (get impact 'operations)]))

  ;; Do not send every changed product to trial for a trigger that affected
  ;; just one branch. Match each side to its own users and parent graph.
  (define (trial-scope key impact ops physical-changes old new)
    (define (trace q side part-key pos)
      (define ids
        (case key
          [(physical) (map caddr (apply append (map (lambda (r) (get r side)) physical-changes)))]
          [(parts) (map car (filter (lambda (p) (list-ref p pos)) (get impact 'parts)))]
          [(standards scopes) (query-check-parts q key (get impact key))]
          [else (filter values (map (lambda (o) (and (assq key (get o 'fields)) (get o part-key)))
                                   ops))]))
      (query-downstream q ids))
    (let ([l (trace old 'before 'from 1)] [r (trace new 'after 'to 2)])
      (row 'trigger key 'before l 'after r 'products (unique (append (get l 'products) (get r 'products))))))

  (define (evolution before after)
    (define phase 'comparison)
    (guard (ex [(and (who-condition? ex) (eq? (condition-who ex) 'factory))
                (cons (list 'rejected (condition-message ex) (condition-irritants ex) phase) '())])
      (let ([previous (if (eq? before after) '() (audit-business-change! before after))])
        (set! phase 'candidate)
        (cons 'checked (append previous (audit-business-change! after after))))))
  (define (advisories impact trial)
    (define (feed-warning site)
      (define structure (get site 'feed-structure))
      (and (memq (get site 'effective-change) '(same unclassified))
           (row 'code 'review-feed-difference 'where (get site 'where)
                'structure structure 'policy (get site 'policy-change)
                'effective (get site 'effective-change)
                ;; This site's feeds trigger, not the overall trial decision.
                'feeds-trigger (and (memq 'feeds trial) (not (eq? structure 'same))
                                    (not (representation-only? site))))))
    (append (cond [(assq 'batch-review impact) => (lambda (p)
                     (list (row 'code (get (cdr p) 'code) 'products (get (cdr p) 'products))))] [else '()])
            (cond [(assq 'feed-review impact) => (lambda (p) (filter values (map feed-warning (get (cdr p) 'sites))))]
                  [else '()])))
  (define (engineering-conformance original proposed plan)
    (let* ([a (make-engineering-view original)] [b (make-engineering-view proposed)])
      (engineering-conformance/views a b plan)))
  (define (engineering-conformance/views a-view b-view plan)
    (define original (view-source a-view)) (define proposed (view-source b-view))
    (define old (view-query a-view)) (define new (view-query b-view))
    (define before (query-factory old)) (define after (query-factory new))
    (define both-packs? (not (or (factory? original) (factory? proposed))))
    (define maintenance (cond [both-packs? (if (equal? original proposed) 'same-package 'compare-separately)]
                              [else 'not-compared]))
    (validate-plan! plan after)
    (when both-packs?
      (check (equal? (cadr (caddr original)) (cadr (caddr proposed))) "不能比较不同工程标识的联合包"))
    (let* ([impact (engineering-impact/queries old new)] [audits (evolution before after)] [audit (car audits)]
           [a (serials before)] [b (serials after)] [changes (physical-changes a b old new)]
           [left (physical-reach old changes 'before)] [right (physical-reach new changes 'after)]
           [products (unique (append (get impact 'products) (get left 'products) (get right 'products)))]
           [catalog (and (not (factory? original)) (profile-risks original before after a b))]
           [clauses (list-tail plan 5)]
           [results (inspect-plan new b plan)]
           [failed (filter (lambda (r) (not (eq? (get r 'result) 'matches))) results)]
           ;; Ordinary execution standards are not all version-gated by the
           ;; business migration audit. Keep this stricter local finding separate.
           [conflicts (filter (lambda (change)
                         (standard-version-conflict? (cadr change) (caddr change)))
                        (get impact 'standards))]
           [ops (get impact 'operations)]
           [trigger-ops (trial-operations impact)]
           [delta (unique (append (apply append (map (lambda (o) (map car (get o 'fields))) trigger-ops))
                    (if (pair? changes) '(physical) '())
                    (filter (lambda (k) (pair? (get impact k))) '(parts scopes standards))))]
           [trial (filter (lambda (k) (memq k delta)) (cdr (list-ref plan 4)))]
           [scopes (map (lambda (k) (trial-scope k impact trigger-ops changes old new)) trial)]
           [trial-products (unique (apply append (map (lambda (s) (get s 'products)) scopes)))]
           [target (lambda (o) (find (lambda (t) (and (equal? (get o 'recipe) (cadr t))
                                                      (equal? (get o 'step) (cadddr t)))) clauses))]
           [unlisted (map (lambda (o) (fields o '(recipe step))) (remp target ops))]
           [uncovered (filter values (map (lambda (o)
             (let ([t (target o)])
               (and (assq 'cycle (get o 'fields)) (not (and t (assq 'cycle (cddddr t))))
                    (fields o '(recipe step))))) ops))]
           [decision (cond [(or (pair? failed) (pair? conflicts) (not (eq? audit 'checked))
                                (and catalog (pair? (get catalog 'locked-drift)))) 'blocked]
                           [(pair? trial-products) 'retrial-required]
                           [(and (or (eq? maintenance 'same-package) (and (factory? original) (factory? proposed)))
                                 (equal? (factory-datum before) (factory-datum after))) 'unchanged]
                           [(and (factory? original) (factory? proposed)
                                 (= (factory-version before) (factory-version after))
                                 (get impact 'timing-compatible) (equal? delta '(cycle)) (null? uncovered)) 'within-cycle-plan]
                           [else 'review-required])])
      ;; A control plan determines trials, not all engineering dependencies.
      ;; Keep a separate notice even if the cycle is inside the stated limits.
      (define warnings (advisories impact trial))
      (append (if (pair? (cdr audits)) (row 'inspection-approvals (cdr audits)) '())
        (if (pair? warnings) (row 'warnings warnings) '())
        (row 'impact impact 'baseline-catalog (or catalog 'not-provided)
           'physical-after right 'physical-before left 'physical-changes changes 'trial-scope scopes
           'results results 'unlisted-steps unlisted 'uncovered-cycles uncovered 'standard-version-conflicts conflicts 'failures failed
           'maintenance maintenance 'evolution audit 'trial-triggers trial 'trial-products trial-products
           'affected-products products 'decision decision 'plan (list-head (cdr plan) 3))))))
