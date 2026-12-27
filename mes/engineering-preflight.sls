;; Offline availability of declared product choices. No trial, release,
;; execution, write-back or inferred combinations of option axes.
(library (mes engineering-preflight)
  (export preflight-products preflight-engineering)
  (import (chezscheme) (mes factory model) (mes product-family)
          (only (mes engineering-change) rebuild-engineering product-notices)
          (only (mes engineering-cycles) cycle-state))

  (define (snapshot x)
    (cond [(pair? x) (cons (snapshot (car x)) (snapshot (cdr x)))]
          [(string? x) (string->immutable-string x)] [else x]))
  (define (budget! n)
    (unless (and (fixnum? n) (<= 1 n 1024))
      (error 'engineering-preflight "预检预算须为 1 至 1024 张完整选择表（含当前表）")))

  ;; Do not turn an unexpected implementation error into a bad profile.
  ;; Do not dump arbitrary compiler irritants (possibly a whole definition).
  (define (rejection e)
    (and (who-condition? e) (message-condition? e) (irritants-condition? e)
         (memq (condition-who e) '(compile-model recipe-family product-family factory binding))
         (let* ([args (condition-irritants e)] [first (and (pair? args) (car args))]
                [code (and (eq? (condition-who e) 'factory) (list? first) (for-all pair? first)
                           (assq 'code first))])
           (row 'stage (condition-who e) 'message (condition-message e)
                'code (if (and code (symbol? (cdr code))) (cdr code) 'candidate-rejected)))))

  (define (inspect-options f catalog selected cycles joint budget)
    ;; Verify the complete baseline outside the candidate error handler. A
    ;; stale current selection or bad shared lock invalidates the question.
    (define-values (baseline profiles book)
      (product-cycle-projection f catalog selected selected cycles))
    (define notices (product-notices baseline catalog profiles (or cycles '())))
    (define choices (map car profiles))
    (define members (cddddr selected))
    (define size (length members))
    (define total (expt (length choices) size))
    (define revision (+ 1 (cadddr selected)))
    (define checked 1)
    (define rejected 0)
    (define cases '())
    (define singles (make-hashtable equal-hash equal?))
    (define (room?) (and (< checked budget) (< checked total) (fixnum? revision)))
    (define (try edits)
      (define (replace m) (or (assoc (car m) edits) m))
      (define next (append (list-head selected 3) (list revision) (map replace members)))
      (define failure
        (guard (e [(rejection e) => values])
          (let-values ([(candidate bindings sheet) (product-cycle-projection f catalog selected next cycles)]) #f)))
      (define status (if failure 'rejected 'linked))
      (set! checked (+ checked 1))
      (when failure (set! rejected (+ rejected 1)))
      (when (null? (cdr edits)) (hashtable-set! singles (car edits) status))
      (set! cases (cons (row 'changes edits 'status status 'diagnostic failure) cases)))

    ;; Walk by number of changed members, then in catalog order. Stop before
    ;; constructing unexamined tables. Single switches are evidence only in
    ;; the current context; they never stand in for a multi-member check.
    (define (visit rows left n edits)
      (when (room?)
        (if (zero? n) (try (reverse edits))
            (let ([m (car rows)])
              (let loop ([ps choices])
                (when (and (room?) (pair? ps))
                  (unless (equal? (car ps) (caddr m))
                    (visit (cdr rows) (- left 1) (- n 1)
                           (cons (list (car m) (cadr m) (car ps)) edits)))
                  (loop (cdr ps))))
              (when (< n left) (visit (cdr rows) (- left 1) n edits))))))
    (define (member-result m)
      (define (option name)
        (list name (if (equal? name (caddr m)) 'current
                       (hashtable-ref singles (list (car m) (cadr m) name) 'unchecked))))
      (row 'recipe (car m) 'part (cadr m) 'options (map option choices)))
    (let loop ([n 1])
      (when (and (<= n size) (room?)) (visit members size n '()) (loop (+ 1 n))))
    (snapshot
      (row 'factory (factory-name f) 'version (factory-version f) 'joint joint
           'catalog (list (caddr catalog) (cadddr catalog)) 'selection-revision (cadddr selected)
           'current members 'single-switches (map member-result members) 'cases (reverse cases)
           'option-notices notices 'budget budget 'total total 'checked checked
           'linked (- checked rejected) 'rejected rejected 'unchecked (- total checked)
           'stop (cond [(= checked total) #f] [(not (fixnum? revision)) 'selection-revision-exhausted]
                       [else 'budget])
           'coverage (if (= checked total) 'complete 'partial)
           'status (cond [(or (positive? rejected)
                              (exists (lambda (r) (eq? 'unresolved-option-reference (get r 'code))) notices))
                          'gaps]
                         [(< checked total) 'incomplete] [else 'all-linked]))))

  (define preflight-products
    (case-lambda
      [(f catalog selected) (preflight-products f catalog selected 128)]
      [(f catalog selected budget)
       (budget! budget) (inspect-options f catalog selected #f 'not-provided budget)]))
  (define preflight-engineering
    (case-lambda
      [(pack) (preflight-engineering pack 128)]
      [(pack budget)
       (budget! budget)
       (let* ([f (rebuild-engineering pack)] [sources (caddr pack)] [generation (cadr pack)])
         (inspect-options f (cadddr pack) (list-ref pack 4) (cycle-state sources generation)
                  (list (cadr sources) generation) budget))])))
