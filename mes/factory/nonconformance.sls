;; Finished-unit review. A case is a custody boundary, not a new job or
;; dispatch. The same task projection drives authorization and both clients.
(library (mes factory nonconformance)
  (export review-case review-tasks review-open review-items case-specs review-graph review-repair!)
  (import (chezscheme) (mes factory model) (mes factory flow) (mes factory resources)
          (mes factory evidence) (mes factory inspection-source) (only (mes metamodel) valid-id?))

  ;; A closed graph, shared by Studio, station tasks and the reducer.
  ;; Nodes are not free-form code. Edges are named manufacturing outcomes.
  (define (review-graph)
    (map (lambda (r) (row 'stage (car r) 'role (cadr r) 'title (caddr r) 'instruction (cadddr r)
                       'routes (map (lambda (e) (row 'on (car e) 'to (cadr e))) (list-tail r 4))))
      '(("investigate" "inspector" "调查原因" "确认范围、根因和纠正措施。" ("有成品" "measure") ("仅来源或在制" "close"))
        ("measure" "inspector" "双特性复检" "逐件登记两项实测，不得复制上一轮读数。" ("实测齐全" "propose"))
        ("propose" "inspector" "提出处置" "依据实测选择处置；主特性不允许让步。" ("提交方案" "review"))
        ("review" "planner" "独立复核" "核对方案及实测，批准报废立即扣减库存。" ("驳回" "propose") ("批准返工" "rework") ("全部处置完成" "close"))
        ("rework" "operator" "登记返工" "登记实际返工措施，完成后重新实测。" ("已返工" "measure"))
        ("close" "planner" "独立结案" "逐件核对处置结果及来源、在制和余料状态。" ("结案" "closed")))))
  (define (case-specs f)
    (let ([x (factory-execution f)])
      (map (lambda (k) (ops-item x 'standards k)) (list (get x 'recheck) (get (case-policy f) 'feature)))))
  (define (stamp u) (cond [(assq 'repaired u) => cdr] [else "-"]))
  (define (pending u)
    (row 'id (get u 'id) 'stage "measure" 'revision (get u 'revision) 'repair (stamp u) 'proposal "" 'result ""))
  (define (review-open f s c)
    (define units (map (lambda (sn) (find-row (get s 'units) sn)) (get c 'serials)))
    (define lots (filter (lambda (l) (member (get l 'id) (get c 'affected))) (get s 'lots)))
    (put c 'standard (get (case-policy f) 'id) 'version (factory-version f) 'allowance (get (case-policy f) 'allowance)
         'prior "-" 'case_log '()
         'jobs (fold-right (lambda (u xs) (let ([id (get u 'order)]) (if (member id xs) xs (cons id xs))))
                           '() (append units lots)) 'items (map pending units)))
  ;; Replacement and off-line rework invalidate earlier proposals, including
  ;; those in other open cases. A closed record is a historical snapshot.
  (define (review-items s c)
    (define (current item)
      (let ([u (find-row (get s 'units) (get item 'id))])
        ;; Investigations may overlap, but the same physical unit cannot
        ;; simultaneously be on two repair benches, or be scrapped twice.
        ;; Cases are stored newest first. Later holds never block older work.
        (define earlier (find (lambda (other) (and (not (get other 'closed)) (member (get item 'id) (get other 'serials))))
                              (cdr (memq c (get s 'cases)))))
        (cond [earlier (put (pending u) 'stage "waiting" 'waiting_for (get earlier 'id))]
              [(get u 'scrapped) (put (if (assq 'waiting_for item) (pending u) item)
                                       'stage "done" 'result "scrap" 'scrap_case (get u 'scrap_case)
                                       'scrap_reference (get u 'scrap_reference))]
              [(assq 'waiting_for item) (pending u)]
              [(equal? "rework" (get item 'stage)) (put item 'revision (get u 'revision) 'repair (stamp u))]
              [(or (not (= (get item 'revision) (get u 'revision))) (not (equal? (get item 'repair) (stamp u)))) (pending u)]
              [else item])))
    (if (get c 'closed) (get c 'items) (map current (get c 'items))))
  (define (proposals f item)
    (define extra (get (case-policy f) 'allowance))
    (cond [(not (get item 'primary_pass)) '("rework" "scrap")]
          [(get item 'secondary_pass) '("release" "rework" "scrap")]
          [(<= (get item 'deviation) extra) '("rework" "scrap" "concede")]
          [else '("rework" "scrap")]))
  (define (review-tasks f s c)
    (define x (factory-execution f))
    (define (task stage item)
      (define node (find (lambda (node) (equal? stage (get node 'stage))) (review-graph)))
      (define role (get node 'role))
      (define actor (if (equal? role "operator") (get (case-policy f) 'worker) (get x (string->symbol role))))
      (row 'stage stage 'role role 'actor actor 'serial (if item (get item 'id) "-")
           'revision (if item (get item 'revision) 0) 'repair (if item (get item 'repair) "-")
           'proposal (if item (get item 'proposal) "")
           'choices (cond [(equal? stage "propose") (proposals f item)]
                          [(equal? stage "review") '("approve" "reject")] [else '()])))
    (cond [(get c 'closed) '()]
          [(equal? "" (get c 'investigation)) (list (task "investigate" #f))]
          [else (let ([todo (filter (lambda (i) (not (equal? (get i 'stage) "done"))) (review-items s c))])
                  (if (null? todo) (list (task "close" #f))
                      (map (lambda (i) (task (get i 'stage) i))
                           (remp (lambda (i) (equal? (get i 'stage) "waiting")) todo))))]))

  (define (repair-pool f s sn actor)
    (define work (recipe-of f (get (find-row (get s 'units) sn) 'recipe)))
    (exists (lambda (op)
              (let ([pool (operation-worker-pool op)])
                (and pool (equal? (operation-kind op) "run") (asset-eligible? op (asset-of f actor) pool)
                     (on-duty? f s actor pool) pool))) (recipe-ops work)))
  ;; Appended after the existing assembly command, including station/UID
  ;; when present. Validate the exact approval window AND physical version.
  (define (review-repair! f s sn actor id prior rev)
    (let ([c (find-row (get s 'cases) id)])
      (require! (and (assq 'standard c) (equal? (get c 'prior) prior)
                     (exists (lambda (t) (and (equal? sn (get t 'serial)) (equal? "rework" (get t 'stage))
                                              (equal? actor (get t 'actor)) (eqv? rev (get t 'revision))))
                             (review-tasks f s c))
                     (repair-pool f s sn actor))
                "实际返工批复、人员或装配版本已变化" sn)))

  ;; case-step case serial previous stage actor receipt assembly-rev repair-ref ...
  ;; Measure takes two explicit (characteristic version value unit gauge) tuples.
  ;; An external deviation authority is a separate unique receipt, never a
  ;; fabricated passing measurement. Scrap and primary measurement reuse the
  ;; very same inventory and evidence reducers as ordinary recall management.
  (define (review-case f s c recheck scrap refresh sn previous stage actor ref rev repair . args)
    (define id (get c 'id))
    (define task (find (lambda (t) (and (equal? stage (get t 'stage)) (equal? sn (get t 'serial)))) (review-tasks f s c)))
    (define items (review-items s c))
    (define item (find (lambda (i) (equal? sn (get i 'id))) items))
    (define pool (and task (equal? actor (get task 'actor))
                      (if (equal? stage "rework") (repair-pool f s sn actor) (asset-pool (asset-of f actor)))))
    (define (text? v) (and (valid-id? v) (not (equal? v "-"))))
    (define (check! n) (require! (= n (length args)) "审理节点输入数量不符" stage))
    (define (commit state updated next decision reason permit)
      (define cert (qualifications-at (factory-operations f) actor (get s 'time) pool))
      (define rec (row 'stage stage 'serial sn 'revision rev 'repair repair 'actor actor 'time_ms (get s 'time)
                       'seq (+ 1 (get state 'seq)) 'employee (get cert 'person) 'skill pool 'certificate (get cert 'id)
                       'reference ref 'previous previous 'decision decision 'reason reason 'permit permit))
      (define log (if (equal? stage "measure") (put rec 'readings (get next 'readings)) rec))
      (define entry (put updated 'prior ref 'case_log (append (get c 'case_log) (list log))
                         'items (map (lambda (i) (if (eq? i item) next i)) items)))
      (define out (emit (change state 'cases entry) 'case-reviewed id sn rev actor stage decision reason ref previous permit repair))
      (if (get entry 'closed) (emit (refresh out) 'case-closed id actor ref) out))
    (define (reading spec values)
      (apply (lambda (key version value unit gauge)
               (define pass (check-reading f s spec key version value unit gauge actor))
               (require! (not (member gauge (busy-assets s))) "复检量具被占用" gauge)
               (put (inspection-stamp #f spec) 'id key 'revision version 'value value 'unit unit 'gauge gauge 'pass pass
                    'lower (get spec 'lower) 'upper (get spec 'upper))) values))
    (require! (and task (equal? previous (get c 'prior)) (eqv? rev (get task 'revision)) (equal? repair (get task 'repair)))
              "审理节点、装配版本或最新凭据已变化，请刷新" id sn)
    (require! (and pool (not (member actor (busy-assets s))) (on-duty? f s actor pool))
              "不是指定在岗审理人或资源被占用" actor)
    (cond
      [(equal? stage "measure")
       (check! 10)
       (let* ([specs (case-specs f)] [primary (reading (car specs) (list-head args 5))]
              [other (reading (cadr specs) (list-tail args 5))] [v (get other 'value)]
              [delta (max 0 (- (get other 'lower) v) (- v (get other 'upper)))]
              [state (apply recheck f s sn id (append (list-head args 5) (list actor ref)))]
              [state (emit state 'secondary-measured sn id rev (get other 'id) (get other 'revision) v
                           (get other 'unit) (get other 'gauge) actor ref (get other 'pass) delta)]
              [next (put item 'stage "propose" 'primary_pass (get primary 'pass) 'secondary_pass (get other 'pass)
                         'deviation delta 'readings (list primary other) 'measurement ref)])
         (commit state c next (if (and (get primary 'pass) (get other 'pass)) "pass" "fail") "-" "-"))]
      [(member stage '("propose" "review"))
       (require! (and (pair? args) (member (car args) (get task 'choices))) "当前实测或处置不允许该决定" sn)
       (let* ([choice (car args)] [proposal (get item 'proposal)] [approve? (equal? choice "approve")]
              [waiver? (and approve? (equal? proposal "concede"))] [scrap? (and approve? (equal? proposal "scrap"))])
         (check! (if waiver? 3 2))
         (require! (text? (cadr args)) "必须填写处置依据")
         (let* ([next (cond [(equal? stage "propose") (put item 'stage "review" 'proposal choice)]
                            [(not approve?) (put item 'stage "propose" 'proposal "")]
                            [(equal? proposal "rework") (put item 'stage "rework")]
                            [else (put item 'stage "done" 'result proposal)])]
                [out (if scrap?
                         (let ([next (scrap f s sn actor ref)])
                           (change next 'units (put (find-row (get next 'units) sn) 'scrap_case id 'scrap_reference ref)))
                         (register-evidence s ref))])
           (commit (if waiver? (register-evidence out (caddr args)) out) c next choice (cadr args)
                   (if waiver? (caddr args) "-"))))]
      [else
       (check! 1) (require! (text? (car args)) "必须登记调查、返工或结案依据")
       (let ([out (register-evidence s ref)])
         (cond [(equal? stage "investigate") (commit out (put c 'investigation ref 'cause (car args)) #f "record" (car args) "-")]
               [(equal? stage "rework")
                (let ([u (put (find-row (get out 'units) sn) 'repaired ref 'needs_check #t)])
                  (require! (not (exists (lambda (p) (assq 'vacant p)) (get u 'parts))) "装配未完成，不能报返工完成")
                  (commit (change out 'units u) c (pending u) "repair" (car args) "-"))]
               [else (require! (and (equal? stage "close")
                                    (for-all (lambda (i) (not (get (find-row (get s 'units) (get i 'id)) 'needs_check))) items))
                               "仍有单件待复检")
                     (commit out (put c 'closed (get s 'time) 'closed_seq (+ 1 (get out 'seq)) 'release ref) #f "close" (car args) "-")]))])))
