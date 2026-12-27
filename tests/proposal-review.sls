;; P4.2, examiner-only. One local source edit starting at a complete P4
;; proposal. No storage, authorization, service, production edit or retries.
(library (tests proposal-review)
  (export open-review review-state review-work edit-source! edit-graph! review-undo! review-redo!
          observe-baseline! request-review! evaluate-review deliver-review! confirm-review!
          discard-source! compare-timing-branches compare-snapshots active-edits)
  (import (chezscheme) (tests proposal-lab) (mes factory model) (mes workbench)
          (mes engineering-impact) (mes engineering-query) (mes engineering-parameter)
          (only (mes engineering-change) apply-engineering)
          (only (mes metamodel) valid-id? read-one))

  (define (check ok code . args)
    (unless ok (apply error 'proposal-review (symbol->string code) args)))
  (define (detach x)
    (cond [(pair? x) (cons (detach (car x)) (detach (cdr x)))]
          [(string? x) (string->immutable-string x)] [else x]))
  (define (one xs key)
    (check (and (pair? xs) (null? (cdr xs))) 'ambiguous-or-missing key)
    (car xs))
  (define (select xs pred key) (one (filter pred xs) key))
  (define (graph w) (project-compile-json "factory" (lab-model w)))

  ;; Address a finite subset by native role and parent, not row position.
  ;; Any difference not reconstructed exactly from this vocabulary stops
  ;; the comparison. No source snapshot is installed wholesale.
  (define (slots f)
    (append
      (apply append (map (lambda (p)
        (define id (part-id p))
        (cons (list (list 'unit id) (part-unit p))
              (map (lambda (n) (list (list 'qty id (car n)) (cdr n))) (part-bom p)))) (parts f)))
      (apply append (map (lambda (r)
        (map (lambda (op) (list (list 'cycle (recipe-id r) (operation-name op)) (operation-cycle op)))
             (recipe-ops r))) (recipes f)))))
  (define (scopes f)
    (let ([x (assq 'execution (cdddr (factory-datum f)))])
      (if x (rows 'applies (list-tail x 5)) '())))
  (define (delta base other)
    (define a (slots base)) (define b (slots other))
    (define old (scopes base)) (define new (scopes other))
    (check (and (equal? (map car a) (map car b)) (<= (length old) (length new))
                (equal? old (list-head new (length old)))) 'structural-difference)
    (let ([extra (list-tail new (length old))])
      (append (filter values (map (lambda (x y) (and (not (equal? x y)) (append x (cdr y)))) a b))
              (map (lambda (x)
                (one (filter (lambda (v) (equal? x v)) new) x)
                (list x #f #t)) extra))))

  (define (replay work changes)
    (define data (get (lab-inspect work) 'accepted))
    (define (named parent kind name)
      (car (select data (lambda (r) (and (eq? parent (cadr r)) (eq? kind (caddr r))
                                          (equal? name (cadddr r)))) (list parent kind name))))
    (define (fresh i)
      (let ([id (string->symbol (format "added-scope-~a" i))])
        (if (assq id data) (fresh (+ i 1)) id)))
    (define (edit change)
      (define key (car change)) (define a (cadr key))
      (case (car key)
        [(cycle) `(set ,(named (named 'root 'recipe a) 'op (caddr key)) cycle ,@(cdr change))]
        [(unit) `(set ,(named 'root 'part a) unit ,@(cdr change))]
        [(qty) (let* ([out (named 'root 'part a)] [child (named 'root 'part (caddr key))]
                      [id (named out 'need (list 'link child))])
                 `(set ,id qty ,@(cdr change)))]
        [(applies)
         (let* ([owner (car (select data (lambda (r) (eq? 'execution (caddr r))) 'execution))]
                [new (list (fresh 1) owner 'applies (list 'link (named owner 'standard a))
                           (list 'link (named 'root 'part (caddr key))) (cadddr key)
                           (if (equal? "-" (list-ref key 4)) "-"
                               (list 'link (named 'root 'recipe (list-ref key 4)))))])
           (set! data (cons new data))
           (list 'add new))]))
    (if (null? changes) work
        (let* ([edits (reverse (fold-left (lambda (out c) (cons (edit c) out)) '() changes))]
               [first (car edits)]
               [where (if (eq? 'add (car first)) (list (caadr first) 'standard) (list-head (cdr first) 2))])
          (lab-accept (lab-open work where edits)))))
  (define (verified-delta base w other)
    (let* ([changes (delta base other)] [check-model (lab-compile (replay w changes))])
      (check (equal? (factory-datum other) (factory-datum check-model)) 'unmapped-difference)
      changes))

  ;; Index actual BOM edges, not arbitrary pairs of changed part units.
  ;; Only the ordinary unit/quantity grammar is replayable here.
  (define (affected-rates f changes)
    (define units (filter values (map (lambda (c) (and (eq? (caar c) 'unit) (cadar c))) changes)))
    (if (null? units) '()
        (apply append (map (lambda (p)
          (filter values (map (lambda (n)
            (and (or (member (part-id p) units) (member (car n) units))
                 (list 'material (part-id p) (car n)))) (part-bom p)))) (parts f)))))
  (define (rate-issue rates a b)
    (define (uses? k target)
      (case (car k)
        [(unit) (member (cadr k) (cdr target))]
        [(qty) (equal? (cdr k) (cdr target))]
        [else #f]))
    (find (lambda (target) (and (uses? a target) (uses? b target))) rates))
  (define (conflicts current source rates)
    (apply append (map (lambda (c)
      (filter values (map (lambda (s)
        (let ([a (car c)] [b (car s)])
          ;; Two independent appends have no shared row identity or agreed
          ;; order, even if both sides happen to spell the same scope.
          (cond [(and (eq? 'applies (car a)) (eq? 'applies (car b)))
                 (row 'code 'scope-identity-or-order 'graph c 'source s)]
                [(equal? a b) (and (not (equal? c s))
                  (row 'code 'different-values 'target a 'base (cadr c) 'graph (caddr c) 'source (caddr s)))]
                [(rate-issue rates a b) => (lambda (target)
                 (row 'code (if (and (eq? 'unit (car a)) (eq? 'unit (car b))) 'rate-units 'quantity-unit)
                      'target target 'graph c 'source s))]
                [else #f]))) source))) current)))
  ;; Keep the comparison across unlike units non-comparable. A separate
  ;; P3 check asks whether the NEW rate is covered on its own terms.
  (define (rate-report base candidate targets plan)
    (map (lambda (key)
      (let ([diff (compare-parameter base candidate key)]
            [basis (and plan (compare-parameter candidate candidate key plan))])
        (row 'target key 'comparison diff 'basis (or basis 'not-provided)
             'covered (and basis (eq? 'listed-sites-match (get basis 'status))
                           (not (eq? 'blocked (get (get basis 'control) 'decision))))))) targets))
  (define (scope-report f changes)
    (define q (make-engineering-query f))
    (filter values (map (lambda (change)
      (define k (car change))
      (and (eq? 'applies (car k))
           (let* ([info (query-standard q (cadr k))]
                  [s (select (get info 'scopes) (lambda (x) (equal? k (get x 'native))) k)])
             (row 'scope k 'matches (get s 'matches)
                  'uses (filter (lambda (u) (equal? (cddr k) (list (get u 'part) (get u 'op))))
                                (get info 'uses)))))) changes)))

  ;; The only mutable container is a local window. Work, preview and request
  ;; values stay opaque. A request is one *occurrence*, not a content key.
  (define-record-type (desk new-desk desk?)
    (sealed #t) (opaque #t)
    (fields start base (mutable seen) (mutable current) (mutable status)
            (mutable pending) (mutable answer) (mutable edits)))
  (define-record-type request (sealed #t) (opaque #t) (fields base current plan head?))
  (define-record-type answer (sealed #t) (opaque #t) (fields request report candidate))
  (define (context project generation deps)
    (check (and (valid-id? project) (fixnum? generation) (>= generation 0)
                (list? deps) (pair? deps) (for-all valid-id? deps)) 'invalid-context)
    (detach (list project generation deps)))
  (define (open-review w project generation deps)
    (define origin (context project generation deps))
    (define base (lab-restore (lab-export w))) ; a fresh local undo boundary
    (define text (project-source (lab-compile base)))
    (new-desk origin base origin (lab-source base text) 'editing #f #f '()))
  ;; The lab's real undo cursor determines the active prefix. Never infer
  ;; operations by diffing a recovered document against a supplied baseline.
  (define (active-edits desk)
    (detach (list-head (desk-edits desk) (get (lab-inspect (desk-current desk)) 'undo))))
  (define (review-work desk) (desk-current desk))
  (define (review-state desk)
    (let ([r (desk-answer desk)])
      (detach (row 'origin (desk-start desk) 'observed (desk-seen desk) 'status (desk-status desk)
                   'input (lab-inspect (desk-current desk)) 'report (and r (answer-report r))))))
  (define (reset! desk state next)
    (desk-current-set! desk next) (desk-status-set! desk state)
    (desk-pending-set! desk #f) (desk-answer-set! desk #f))
  (define (editable! desk)
    (check (not (memq (desk-status desk) '(recompare closed))) 'edit-not-current))
  (define (edit-source! desk text)
    (editable! desk)
    (check (string? text) 'expected-source)
    (reset! desk 'editing (lab-source (desk-current desk) text)))
  (define (edit-graph! desk where edits)
    (editable! desk)
    (let ([w (lab-accept (lab-open (desk-current desk) where edits))])
      (check (null? (get (get (lab-inspect w) 'current) 'gaps)) 'unfinished-graph)
      (let ([prefix (active-edits desk)])
        (when (> (get (lab-inspect w) 'undo) (length prefix))
          (desk-edits-set! desk (append prefix (list (detach (list where edits)))))))
      (reset! desk 'editing w)))
  (define (review-undo! desk)
    (editable! desk) (reset! desk 'editing (lab-undo (desk-current desk))))
  (define (review-redo! desk)
    (editable! desk) (reset! desk 'editing (lab-redo (desk-current desk))))
  (define (observe-baseline! desk project generation deps)
    (let ([seen (context project generation deps)])
      (check (and (equal? project (car (desk-start desk))) (not (eq? 'closed (desk-status desk))))
             'wrong-project-or-closed)
      (unless (< generation (cadr (desk-seen desk)))
        (desk-seen-set! desk seen)
        (unless (equal? seen (desk-start desk)) (reset! desk 'recompare (desk-current desk))))))
  (define (request-review! desk . plans)
    (editable! desk)
    (check (or (null? plans) (and (null? (cdr plans)) (pair? (car plans)))) 'expected-one-plan)
    (let ([q (make-request (desk-base desk) (desk-current desk) (and (pair? plans) (detach (car plans))) #f)])
      (reset! desk 'waiting (desk-current desk)) (desk-pending-set! desk q) q))

  (define (evaluate-review q)
    (define base-work (request-base q))
    (define current (request-current q))
    (define text (get (lab-inspect current) 'source))
    ;; Use a separate read-only projection of just the graph. The original
    ;; text is still attached to current until explicit acceptance/discard.
    (define w (lab-source current #f))
    (define (stop status detail) (make-answer q (row 'status status 'detail detail) #f))
    (guard (e [(and (who-condition? e) (eq? 'proposal-review (condition-who e)))
               (stop 'manual-review (condition-message e))]
              [(and (who-condition? e) (memq (condition-who e) '(factory compile-model read-model proposal-lab engineering-conformance engineering-parameter)))
               (stop 'rejected (condition-message e))]
              [(lexical-violation? e) (stop 'rejected 'invalid-source)])
      (let* ([base (lab-compile base-work)] [present (graph w)] [proposed (project-model text)])
        (check (factory? proposed) 'wrong-family)
        ;; A shorthand expanded to the same native values is not necessarily
        ;; a comment-only edit. Never silently lose a source-level decision.
        (check (equal? (read-one (open-input-string text) 'proposal) (factory-datum proposed))
               'normalization-required)
        (let* ([left (verified-delta base base-work present)] [right (verified-delta base base-work proposed)]
               [rates (affected-rates base (append left right))]
               [issues (conflicts left right rates)] [writes (remp (lambda (x) (member x left)) right)]
               [info (row 'graph left 'source right 'conflicts issues 'affected-rates rates)])
          (if (pair? issues)
              (make-answer q (put info 'status 'conflict) #f)
              (let* ([candidate (replay w writes)] [f (graph candidate)]
                     ;; Both local editors are provisional. Only a separately
                     ;; checked later head already owns its graph edits.
                     [reviews (if (request-head? q)
                                  (rate-report present f (affected-rates present writes) #f)
                                  (rate-report base f rates (request-plan q)))]
                     [covered? (for-all (lambda (r) (get r 'covered)) reviews)]
                     [status (cond [(not covered?) 'rate-review-required]
                                   [(null? right) 'text-only] [(null? writes) 'already-present]
                                   [else 'confirm-required])])
                (check (equal? (delta present f) writes) 'unexpected-replay)
                (make-answer q (put info 'status status 'writes writes 'impact (engineering-impact present f)
                                    'rate-reviews reviews 'scope-review (scope-report f writes))
                             (and covered? candidate))))))))
  ;; P4.3 uses the same comparison twice, first against the retained edit
  ;; start, then against an independently checked later graph. No desk is
  ;; updated; the caller must gate the combined candidate separately.
  (define (compare-snapshots base current stage)
    (check (memq stage '(local head)) 'unknown-stage)
    (let ([a (evaluate-review (make-request base current #f (eq? stage 'head)))])
      (values (answer-report a) (answer-candidate a))))
  (define (deliver-review! desk reply)
    (if (and (eq? (desk-status desk) 'waiting) (eq? (desk-pending desk) (answer-request reply)))
        (begin (desk-pending-set! desk #f) (desk-answer-set! desk reply)
               (desk-status-set! desk (get (answer-report reply) 'status)) 'received)
        'stale))
  (define (confirm-review! desk reply)
    (check (and (eq? reply (desk-answer desk)) (answer-candidate reply)
                (equal? (desk-start desk) (desk-seen desk))) 'not-current-preview)
    (let ([candidate (answer-candidate reply)])
      (lab-compile candidate)
      (reset! desk 'closed candidate) candidate))
  (define (discard-source! desk)
    (editable! desk)
    (let ([w (lab-source (desk-current desk) #f)]) (reset! desk 'closed w) w))

  ;; Timing maintenance cannot be inferred from native text. Both previews
  ;; must reproduce against the same independently supplied full handoff.
  (define (compare-timing-branches base a b route step)
    (define key `(cycle ,route ,step))
    (define (decision r)
      (check (and (eq? (get r 'status) 'found) (pair? (get r 'maintenance))) 'unmanaged-cycle)
      (filter (lambda (entry) (memq (car entry) '(source value policy default member-basis)))
              (get r 'maintenance)))
    (define left (apply-engineering base (cadr a) a))
    (define right (apply-engineering base (cadr b) b))
    (define comparison (compare-parameter left right key))
    (define x (decision (get comparison 'before))) (define y (decision (get comparison 'after)))
    (row 'base (decision (engineering-parameter base key)) 'left x 'right y
         'same-artifact (equal? (list-ref left 7) (list-ref right 7))
         'status (cond [(equal? left right) 'same-handoff]
                       [(not (equal? (get x 'policy) (get y 'policy))) 'policy-conflict]
                       [(not (eq? 'same (get comparison 'maintenance-change))) 'decision-conflict] [else 'compare-other-changes]))))
