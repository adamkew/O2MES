;; A parameter is a question about a compiled snapshot, not a writable
;; scalar. The two sides of a comparison never share paths or decisions.
(library (mes engineering-parameter)
  (export engineering-parameter compare-parameter)
  (import (chezscheme) (mes factory model) (mes engineering-query)
          (mes engineering-constraints) (mes engineering-conformance) (mes engineering-batches)
          (only (mes engineering-feeds) feed-policy)
          (only (mes engineering-cycles) cycle-decision)
          (only (mes metamodel) valid-id?) (mes engineering-view)
          (only (mes engineering-origin) engineering-origin/view))

  (define (copy x)
    (cond [(pair? x) (cons (copy (car x)) (copy (cdr x)))]
          [(string? x) (string->immutable-string x)] [else x]))
  (define (native? x) (and (pair? x) (eq? 'factory (car x))))
  (define (input x) (if (native? x) (compile-factory x) x))
  (define (validate! k)
    (unless (and (list? k) (pair? k) (for-all valid-id? (cdr k))
                 (case (car k) [(cycle material) (= 3 (length k))]
                       [(standard) (= 2 (length k))] [else #f]))
      (error 'engineering-parameter "需要 (cycle 工艺 工步)、(material 产出 子件) 或 (standard 规范)")))
  (define (site route output step role)
    (row 'where (list route output step) 'role role))
  (define (cycle q joint-view route step)
    (define op (query-entry q route step))
    (if (not op) (row 'status 'missing-step)
        (let* ([sku (get op 'part)] [path `((recipe ,route) (op ,step) cycle)]
               [origin (and joint-view (engineering-origin/view joint-view route `(op ,step cycle)))])
          (row 'status 'found 'path path 'unit "ms" 'value (get op 'cycle)
               'kind (get op 'kind) 'capacity (get op 'capacity) 'timing (timing-context (query-factory q) op)
               'domains (list (parameter-domain 'op 'cycle))
               'sites (list (site route sku step 'cycle)) 'reach (query-downstream q (list sku))
               'maintenance (cond [(not origin) 'not-provided]
                                  [(assq 'field origin) (get origin 'field)]
                                  [else (get origin 'status)])))))

  (define (material q output sku)
    (define f (query-factory q))
    (define p (find (lambda (x) (equal? output (part-id x))) (parts f)))
    (define n (and p (assoc sku (part-bom p))))
    (define (distribution r)
      (define id (recipe-id r))
      (define (station op)
        (define name (operation-name op))
        (define raw (query-operation q id name))
        (define line (allocation-line f (get raw 'ir) sku))
        (and line
          (let* ([children (list-tail (get raw 'native) 8)]
                 [policy (feed-policy children sku)]
                 [feed? (assoc sku (map cdr (rows 'feed children)))])
            (put (site id output name 'explicit) 'line line 'policy policy
                 'quantity-path (if (eq? (car policy) 'dose) `((recipe ,id) (op ,name) (dose ,sku) qty)
                                         `((part ,output) (need ,sku) qty))
                 'feed-path (and feed? `((recipe ,id) (op ,name) (feed ,sku)))))))
      (let ([sites (filter values (map station (recipe-ops r)))])
        (if (null? sites)
            (let* ([first (operation-name (car (recipe-ops r)))] [entry (query-operation q id first)])
              (row 'recipe id 'mode 'whole-bom 'total (cdr n)
                   'sites (list (put (site id output #f 'whole-bom)
                                     'policy (feed-policy (list-tail (get entry 'native) 8) sku)
                                     'first-step first 'timing (get (get entry 'ir) 'consumeAt)))))
            (row 'recipe id 'mode 'explicit
                 'total (total (map (lambda (s) (list-ref (get s 'line) 5)) sites)) 'sites sites))))
    (cond [(not p) (row 'status 'missing-output)] [(not n) (row 'status 'missing-need)]
          [else
           (let ([groups (map distribution (filter (lambda (r) (equal? output (recipe-part r))) (recipes f)))])
             (row 'status 'found 'path `((part ,output) (need ,sku) qty)
                  'unit (part-unit (product f sku)) 'per (part-unit p) 'value (cdr n)
                  'domains (list (parameter-domain 'need 'qty) (parameter-domain 'dose 'qty))
                  'constraint 'per-recipe-unit-balance 'reach (query-downstream q (list output))
                  'routes (map (lambda (g) (remq (assq 'sites g) g)) groups)
                  'sites (apply append (map (lambda (g) (get g 'sites)) groups))))]))

  (define (standard q id)
    (define r (query-standard q id))
    (define (use u)
      (put (site (get u 'recipe) (get u 'part) (get u 'op) (get u 'role)) 'path (get u 'path)))
    (if (not (assq 'definition r)) r
        (let ([d (get r 'definition)])
          (put (remq (assq 'uses r) r) 'path `((execution) (standard ,id))
               'value (list (list-ref d 5) (list-ref d 6)) 'unit (list-ref d 4) 'revision (cadddr d)
               'domains (map (lambda (key) (parameter-domain 'standard key)) '(lower upper revision))
               'constraint '(lower<=upper revision-on-change) 'sites (map use (get r 'uses))))))
  (define (describe view k)
    (define source (view-source view))
    (define q (view-query view)) (define f (query-factory q))
    (define report (case (car k)
      [(cycle) (cycle q (and (not (factory? source)) view) (cadr k) (caddr k))]
      [(material) (material q (cadr k) (caddr k))]
      [(standard) (standard q (cadr k))]))
    (put report 'factory (factory-name f) 'version (factory-version f) 'target k
         'joint (if (factory? source) 'not-provided (list (cadr (caddr source)) (cadr source)))))
  (define (engineering-parameter source k)
    (validate! k)
    (copy (describe (make-engineering-view (input source)) k)))

  ;; Only a rule for the same station and role can cover the question.
  ;; Matching a primary standard is not evidence for the secondary checks.
  (define (relevant? k site result)
    (define r (get result 'expected))
    (and (equal? (get site 'where) (get result 'where))
         (case (car k)
           [(cycle) (eq? 'cycle (car r))]
           [(material) (and (memq (car r) '(material allocation)) (equal? (cadr r) (caddr k)))]
           [(standard) (case (car r)
                         [(standard) (and (eq? 'primary (get site 'role)) (equal? (cadr r) (cadr k)))]
                         [(checks) (exists (lambda (x) (and (eq? (car x) 'standard) (equal? (cadr x) (cadr k)))) (cdr r))]
                         [else #f])])))
  (define (coverage k descriptor control)
    (define (check s)
      (let ([r (and control (find (lambda (r) (relevant? k s r)) (get control 'results)))])
        (put s 'check (or r 'not-covered))))
    (if (assq 'sites descriptor) (map check (get descriptor 'sites)) '()))
  (define (site-gap s)
    (define r (get s 'check))
    (define code (cond [(eq? r 'not-covered) 'not-covered]
                       [(eq? (car (get r 'expected)) 'material) 'quantity-only]
                       [else #f]))
    (and code (row 'code code 'where (get s 'where) 'role (get s 'role))))
  (define (found? d) (eq? (get d 'status) 'found))
  (define (decision d) (cycle-decision (get d 'maintenance)))
  (define (change a b) (if (equal? a b) 'same 'different))
  (define (material-policy-change a b)
    (define (policies d)
      (map (lambda (s) (cons (get s 'where) (get s 'policy))) (get d 'sites)))
    (let ([x (policies a)] [y (policies b)])
      (cond [(or (null? x) (not (= (length x) (length y)))
                 (not (for-all (lambda (p) (assoc (car p) y)) x))) 'not-compared]
            [(for-all (lambda (p) (equal? p (assoc (car p) y))) x) 'same]
            [else 'different])))
  (define (units d)
    (if (assq 'per d) (list (get d 'unit) 'per (get d 'per)) (get d 'unit)))
  ;; Even an unedited step may have lost a peer. Limit the parameter report
  ;; to incident edges, keeping the whole-model report in conformance.
  (define (partners a b k cp)
    (define old (view-query a)) (define new (view-query b))
    (define report (if cp (cond [(assq 'batch-review (get cp 'impact)) => cdr] [else #f])
                       (batch-review old new)))
    (batch-review-at old new report (cadr k) (caddr k)))
  (define (review a b k plan)
    (define left (describe a k)) (define right (describe b k))
    (define x (get left 'joint)) (define y (get right 'joint))
    (unless (and (equal? (get left 'factory) (get right 'factory))
                 (or (not (pair? x)) (not (pair? y)) (equal? (car x) (car y))))
      (error 'engineering-parameter "不能比较不同工厂或不同联合工程"))
    (let* ([both (and (found? left) (found? right))]
           [cp (and plan (engineering-conformance/views a b plan))]
           [checks (coverage k right cp)]
           [cycle? (eq? (car k) 'cycle)]
           [peers (and cycle? (partners a b k cp))]
           [context-change (and both cycle?
             (filter (lambda (key) (not (equal? (get (get left 'timing) key) (get (get right 'timing) key))))
                     '(basis setup group minimum capacity output-unit)))]
           [conflict (and both (eq? (car k) 'standard)
                          (standard-version-conflict? (get left 'definition) (get right 'definition)))]
           [unit-change (and both (not (equal? (units left) (units right))))]
           [issues (append
                     (if (found? left) '() (list (row 'code (get left 'status) 'side 'before)))
                     (if (found? right) '() (list (row 'code (get right 'status) 'side 'after)))
                     (if conflict (list (row 'code 'standard-version-conflict 'path (get right 'path)
                                             'before (get left 'revision) 'after (get right 'revision))) '())
                     (if unit-change (list (row 'code 'unit-changed 'before (units left) 'after (units right))) '())
                     (if (pair? context-change) (list (row 'code 'timing-context-changed 'fields context-change)) '())
                     (if peers (list peers) '())
                     (if cp (map (lambda (r) (put r 'code 'control-failure)) (get cp 'failures))
                         (list (row 'code 'no-control-plan)))
                     (if (and (found? right) (null? checks)) (list (row 'code 'no-use-sites)) '())
                     (filter values (map site-gap checks)))])
      (row 'before left 'after right 'coverage checks 'diagnostics issues
           'value-change (if (and both (not unit-change)
                                  (not (and (pair? context-change)
                                            (or (memq 'basis context-change) (memq 'output-unit context-change)))))
                             (change (get left 'value) (get right 'value)) 'not-comparable)
           'site-change (if both (change (get left 'sites) (get right 'sites)) 'not-compared)
           'maintenance-change (cond [(and both cycle? (pair? (get left 'maintenance)) (pair? (get right 'maintenance)))
                                      (change (decision left) (decision right))]
                                     [(and both (eq? (car k) 'material))
                                      (material-policy-change left right)]
                                     [else 'not-compared])
           'control (if cp (filter (lambda (x) (memq (car x) '(plan decision evolution maintenance trial-products
                    warnings standard-version-conflicts uncovered-cycles unlisted-steps baseline-catalog))) cp) 'not-provided)
           'status (cond [(or conflict (and cp (eq? (get cp 'decision) 'blocked))) 'blocked]
                         [(pair? issues) 'review-required] [else 'listed-sites-match]))))

  ;; A rejected candidate has no queryable IR. Do not bind the old one in
  ;; its place or attribute a whole-model compiler error to the requested key.
  (define (compiler-context who xs)
    (define d (and (pair? xs) (car xs)))
    (cond [(and (eq? who 'factory) (list? d) (pair? d) (for-all pair? d) (assq 'code d)) d]
          [(and (eq? who 'compile-model) (= 3 (length xs)) (symbol? d) (symbol? (cadr xs))
                (pair? (caddr xs)) (eq? 'integer (caaddr xs)))
           (row 'code 'invalid-integer 'entity d 'field (cadr xs) 'type (caddr xs))]
          [else #f]))
  (define (compile-proposal x)
    (guard (e [(and (who-condition? e) (memq (condition-who e) '(compile-model factory))
                    (message-condition? e) (irritants-condition? e))
               (let* ([who (condition-who e)] [context (compiler-context who (condition-irritants e))])
                 (row 'status 'compile-rejected 'diagnostics
                      (list (row 'code (if context (get context 'code) 'invalid-model)
                                 'stage who 'message (condition-message e) 'context context))))])
      (compile-factory x)))
  (define (compare before after k plan)
    (validate! k)
    (let* ([a (make-engineering-view (input before))] [b (if (native? after) (compile-proposal after) after)])
      (copy (if (and (native? after) (not (factory? b))) b (review a (make-engineering-view b) k plan)))))
  (define compare-parameter
    (case-lambda
      [(before after k) (compare before after k #f)]
      [(before after k plan)
       (unless plan (error 'engineering-parameter "请提供控制计划或省略该参数"))
       (compare before after k plan)])))
