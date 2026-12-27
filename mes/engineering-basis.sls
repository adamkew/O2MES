;; Read-only reuse review. A designation, a verified rename and a control
;; requirement answer different questions. None of them authorizes reuse.
(library (mes engineering-basis)
  (export review-basis)
  (import (chezscheme) (mes factory model) (mes engineering-query) (mes engineering-view)
          (only (mes engineering-references) verify-step-renames)
          (only (mes engineering-batches) timing-context)
          (only (mes engineering-feeds) feed-contexts feed-structure)
          (only (mes engineering-cycles) cycle-state cycle-value cycle-decision)
          (only (mes factory inspection-source) inspection-kind)
          (only (mes engineering-conformance) control-results make-physical-lookup)
          (only (mes engineering-trial) trial-assessment/views))

  (define (copy x)
    (cond [(pair? x) (cons (copy (car x)) (copy (cdr x)))]
          [(string? x) (string->immutable-string x)] [else x]))
  (define (select x names) (map (lambda (k) (cons k (get x k))) names))
  (define (index entries)
    (let ([table (make-hashtable equal-hash equal?)])
      (for-each (lambda (e) (hashtable-set! table (car e) (cdr e))) entries)
      (lambda (key default) (hashtable-ref table key default))))
  (define (ordered-keys groups)
    (let ([seen (make-hashtable equal-hash equal?)])
      (reverse (fold-left (lambda (out k)
                 (if (hashtable-contains? seen k) out
                     (begin (hashtable-set! seen k #t) (cons k out)))) '() (apply append groups)))))

  ;; Use the verified column state, including later manage/default/member
  ;; decisions. A column that no longer has a member is not a zero value.
  (define (columns pack q)
    (define sources (caddr pack))
    (define state (cycle-state sources (cadr pack)))
    (define members (cdr (list-ref sources 5)))
    (define (column col)
      (define name (car col))
      (map (lambda (cell)
        (let* ([route (car cell)] [output (cadr (assoc route members))]
               [key (list route output name)] [op (query-entry q route name)]
               [ms (cycle-value state route name)])
          (unless (and op (equal? output (get op 'part)) (= ms (get op 'cycle)))
            (error 'engineering-basis "受管工时与原生目标不一致" key))
          (cons key (row 'source (if (eq? 'inherit (cadr cell)) (list 'default name) (list 'member route name))
                         'policy (cadr cell) 'member-basis (cddr cell)
                         'default (list (cadr col) (caddr col)) 'value ms)))) (cdddr col)))
    (apply append (map column state)))

  (define-record-type side (fields view query header keys binding site))
  (define (open-side source)
    (define view (make-engineering-view source))
    (define q (view-query view))
    (define f (query-factory q))
    (define raw (view-source view))
    (define pack (and (not (factory? raw)) raw))
    (define times (if pack (columns pack q) '()))
    (define lookup (index times))
    (define inputs (index (feed-contexts q)))
    (define physical (make-physical-lookup q))
    (define header
      (row 'factory (factory-name f) 'version (factory-version f)
           'project (and pack (cadr (caddr pack))) 'generation (and pack (cadr pack))
           'catalog (and pack (list (caddr (cadddr pack)) (cadddr (cadddr pack))))
           'selection-revision (and pack (cadddr (list-ref pack 4)))))
    (define (resolve key)
      (define route (car key)) (define name (caddr key))
      (define op (query-entry q route name))
      (cond [(not op) (row 'status (if (source-entry f 'recipe route) 'missing-step 'missing-recipe))]
            [(not (equal? (get op 'part) (cadr key))) (row 'status 'wrong-output 'actual-output (get op 'part))]
            [else
             (let ([timing (timing-context f op)] [ctl (get op 'control)])
               ;; Direct specifications need not have a gauge. Keep their
               ;; own records rather than synthesizing a controlled check.
               (row 'ordinal (get op 'ordinal) 'kind (get op 'kind)
                    'timing (remp (lambda (p) (memq (car p) '(cycle setup))) timing)
                    'setup (get timing 'setup) 'cycle (get timing 'cycle)
                    'candidates (get op 'candidates) 'physical (physical op)
                    'checks (map (lambda (s) (cons (inspection-kind ctl s) s)) (get op 'checks))
                    'program (get op 'program) 'materials (inputs key #f)
                    'status 'found))]))
    (make-side view q header (map car times)
               (lambda (k) (if pack (lookup k 'not-managed) 'not-provided)) resolve))

  (define (site-at side key)
    (if side ((side-site side) key) (row 'status 'not-provided)))
  (define (binding-at side key)
    (if side ((side-binding side) key) 'not-provided))
  (define (follow edits key from to)
    (fold-left (lambda (k e)
      (if (and (equal? (car k) (car e)) (equal? (caddr k) (from e)))
          (list (car k) (cadr k) (to e)) k)) key edits))

  ;; Retain differences outside the named facets (e.g. gates, unit calls,
  ;; routing) without treating list order of feed keys as a new operation.
  (define (changes a b key x y)
    (define (op side) (query-entry (side-query side) (car key) (caddr key)))
    (define (rest entry)
      (remp (lambda (p) (memq (car p) '(ordinal kind setup cycle capacity batch candidates
                                        requires checks program feeds))) entry))
    (define left (op a)) (define right (op b))
    (append (map car (filter (lambda (p) (not (equal? (cdr p) (get y (car p))))) x))
            (if (equal? (rest left) (rest right)) '() '(other-linked-fields))
            (case (feed-structure (get left 'feeds) (get right 'feeds))
              [(same different) '()] [(key-order-only) '(feed-key-order)] [else '(unknown-feed-structure)])))

  (define (site-review a b key edits plan before after)
    (define x (site-at a key)) (define y (site-at b key))
    (define present? (eq? (get x 'status) 'found))
    (define remains? (eq? (get y 'status) 'found))
    (define dest (and present? (follow edits key cadr caddr)))
    (define prior (and remains? (follow (reverse edits) key caddr cadr)))
    (define moved? (and dest (not (equal? dest key))))
    (define incoming? (and prior (not (equal? prior key))))
    (define diff (and present? remains? (changes a b key x y)))
    (define status
      (cond [(not a) 'no-reference]
            [moved? (if remains? 'name-reused 'renamed)]
            [(not remains?) (get y 'status)]
            [incoming? 'renamed-here]
            [(not present?) 'no-original-target]
            [(memq 'kind diff) 'possible-reuse]
            [(null? diff) 'same-listed-fields]
            [(for-all (lambda (field) (memq field '(cycle setup))) diff) 'timing-only]
            [else 'definition-changed]))
    (define old (binding-at a key)) (define new (binding-at b key))
    (define maintenance
      (cond [(or (eq? old 'not-provided) (eq? new 'not-provided)) 'not-compared]
            [(and (eq? old 'not-managed) (eq? new 'not-managed)) 'not-managed]
            [(eq? old 'not-managed) 'added] [(eq? new 'not-managed) 'removed]
            [(equal? (cycle-decision old) (cycle-decision new)) 'same]
            [else 'changed]))
    (define current (after key))
    (define controls (map (lambda (r) (car (get r 'expected))) current))
    (define coverage (cond [(not plan) 'not-provided] [(null? controls) 'not-covered]
                           [(equal? controls '(cycle)) 'cycle-only]
                           [(memq 'cycle controls) 'cycle-and-other] [else 'no-cycle]))
    (row 'control (row 'before (if a (before key) 'not-compared) 'after current 'coverage coverage)
         'maintenance (row 'before old 'after new 'change maintenance)
         'current-from (and incoming? prior)
         'original-now (and moved? (row 'where dest 'site (site-at b dest) 'maintenance (binding-at b dest)))
         'before x 'after y 'changed (or diff 'not-compared) 'status status 'where key))

  (define (classify a sites assessment)
    (define (any? statuses) (exists (lambda (s) (memq (get s 'status) statuses)) sites))
    (cond [(not a) 'no-reference] [(null? sites) 'no-basis]
          [(or (any? '(missing-recipe missing-step wrong-output name-reused renamed possible-reuse))
               (and assessment (memq (get assessment 'agenda) '(blocked manual-review)))) 'attention]
          [(or (any? '(renamed-here no-original-target timing-only definition-changed))
               (exists (lambda (s)
                         (let ([m (get s 'maintenance)])
                           (or (memq (get m 'change) '(added removed changed))
                               (and (eq? (get m 'change) 'not-compared)
                                    (or (pair? (get m 'before)) (pair? (get m 'after))))))) sites)
               (and assessment (not (eq? (get assessment 'decision) 'unchanged)))) 'review-required]
          [else 'same-listed-fields]))

  (define (by-site results)
    (let ([h (make-hashtable equal-hash equal?)])
      (for-each (lambda (r) (hashtable-update! h (get r 'where) (lambda (xs) (cons r xs)) '())) results)
      (lambda (key) (reverse (hashtable-ref h key '())))))
  (define (review reference candidate plan chain)
    (define a (and reference (open-side reference))) (define b (open-side candidate))
    (define (id side k) (get (side-header side) k))
    (define (finish edits before after assessment)
      (define keys (ordered-keys (list (if a (side-keys a) '()) (side-keys b) (map (lambda (r) (get r 'where)) after))))
      (define old-results (by-site before)) (define new-results (by-site after))
      (define sites (map (lambda (key) (site-review a b key edits plan old-results new-results)) keys))
      (copy (row 'sites sites 'assessment (or assessment 'not-compared)
                 'control-plan (if plan (list-head (cdr plan) 3) 'not-provided)
                 'renames (if chain edits 'not-provided)
                 'reference (if a (side-header a) 'not-provided) 'candidate (side-header b)
                 'status (classify a sites assessment))))
    (when a
      (unless (equal? (id a 'factory) (id b 'factory)) (error 'engineering-basis "不能跨厂核对旧依据"))
      (when (and (id a 'project) (id b 'project) (not (equal? (id a 'project) (id b 'project))))
        (error 'engineering-basis "不能跨工程核对联合工时")))
    (when (and chain (not a)) (error 'engineering-basis "核对改名链需要原工程"))
    (let ([edits (if chain (verify-step-renames (side-query a) (side-query b) chain) '())])
      (cond [(not plan) (finish edits '() '() #f)]
            [(not a) (finish edits '() (control-results (side-query b) plan) #f)]
            [else
             (let-values ([(report agenda) (trial-assessment/views (side-view a) (side-view b) plan)])
               (finish edits (control-results (side-query a) plan) (get report 'results)
                 (put (select report '(decision evolution failures standard-version-conflicts
                                       affected-products trial-products trial-triggers unlisted-steps uncovered-cycles))
                      'agenda (get agenda 'status) 'gaps (get agenda 'gaps)
                      'warnings (cond [(assq 'warnings report) => cdr] [else '()])
                      'locked-drift (let ([catalog (get report 'baseline-catalog)])
                                      (if (pair? catalog) (get catalog 'locked-drift) 'not-provided)))))])))
  (define review-basis
    (case-lambda
      [(reference candidate plan) (review reference candidate plan #f)]
      [(reference candidate plan chain) (review reference candidate plan chain)])))
