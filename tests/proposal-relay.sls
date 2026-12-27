;; Examiner-only P4.3. All snapshots, row registrations and readbacks are
;; supplied offline. There is intentionally no save, retry, or network API.
(library (tests proposal-relay)
  (export revision open-relay relay-desk pause-relay retain-edit relay-input recompare recompare-report
          confirm-rebase! make-attempt-book note-unknown! reconcile resolve-unknown!)
  (import (chezscheme) (tests proposal-lab) (tests proposal-review)
          (mes factory model) (mes factory manifest) (only (mes workbench) project-source)
          (only (mes metamodel) valid-id?))

  (define (check ok code) (unless ok (error 'proposal-relay (symbol->string code))))
  (define (copy x)
    (cond [(pair? x) (cons (copy (car x)) (copy (cdr x)))]
          [(string? x) (string->immutable-string x)] [else x]))
  (define (form? x tag n) (and (list? x) (= n (length x)) (eq? tag (car x))))
  (define (project r) (cadr r))
  (define (generation r) (caddr r))
  (define (dependencies r) (cadddr r))
  (define (registrations r) (list-ref r 4))
  (define (document r) (list-ref r 5))
  (define (accepted w) (get (lab-inspect w) 'accepted))
  (define (shape w) (map (lambda (entry) (list-head entry 3)) (accepted w)))

  ;; An external register gives every row (including relations) a distinct
  ;; incarnation. It is not inferred from a name, position, or native model.
  (define (registration? ids work)
    (and (list? ids)
         (for-all (lambda (entry) (and (list? entry) (= 2 (length entry)) (valid-id? (cadr entry)))) ids)
         (equal? (map car ids) (map car (accepted work)))
         (let loop ([rest ids] [seen '()])
           (or (null? rest) (and (not (member (cadar rest) seen))
                                 (loop (cdr rest) (cons (cadar rest) seen)))))))
  (define (revision name number deps ids work)
    (check (and (valid-id? name) (fixnum? number) (>= number 0)
                (list? deps) (pair? deps) (for-all valid-id? deps)
                (or (not ids) (registration? ids work))) 'invalid-revision)
    (copy `(revision-probe-v1 ,name ,number ,deps ,ids ,(lab-export work)
                              ,(factory-package-text (lab-compile work)))))
  (define (checked-work r)
    (check (form? r 'revision-probe-v1 7) 'invalid-revision)
    (let ([w (lab-restore (document r))])
      (check (equal? r (revision (project r) (generation r) (dependencies r) (registrations r) w))
             'revision-mismatch)
      w))
  (define-record-type relay (sealed #t) (opaque #t) (fields start desk))
  (define (open-relay start)
    (let ([w (checked-work start)])
      (make-relay (copy start) (open-review w (project start) (generation start) (dependencies start)))))
  (define (pause-relay session)
    (let* ([d (relay-desk session)] [w (review-work d)])
      (check (string? (get (lab-inspect w) 'source)) 'closed-edit)
      (copy `(paused-probe-v1 ,(relay-start session) ,(lab-export w)))))
  ;; Retained separately by the examiner at edit time, NOT extracted from
  ;; the paused file. Preserve the active graph operations, including their
  ;; old-value guards. The original raw source is not a reconstructed diff.
  (define (retain-edit session)
    (let* ([d (relay-desk session)] [text (get (lab-inspect (review-work d)) 'source)])
      (check (string? text) 'closed-edit)
      (copy `(edit-record-v1 ,(relay-start session) ,(active-edits d) ,text))))
  (define (matches-record? record start base local)
    (define (step w group)
      (check (and (list? group) (= 2 (length group))) 'invalid-edit-group)
      (lab-accept (lab-open w (car group) (cadr group))))
    (and (form? record 'edit-record-v1 4) (equal? (cadr record) start)
         (list? (caddr record)) (string? (cadddr record))
         (guard (e [(and (who-condition? e) (memq (condition-who e)
                       '(proposal-relay proposal-lab compile-model factory))) #f])
           (let ([replayed (fold-left step base (caddr record))])
             (equal? (lab-export (lab-source replayed (cadddr record))) (lab-export local))))))
  (define (restore file)
    (check (and (form? file 'paused-probe-v1 3) (form? (cadr file) 'revision-probe-v1 7)
                (string? (caddr file))) 'invalid-pause)
    (let ([w (lab-restore (caddr file))])
      (check (string? (get (lab-inspect w) 'source)) 'missing-original-text)
      w))
  ;; Inspect only the work. No compiler call or activation on file open.
  (define (relay-input file) (lab-inspect (restore file)))

  (define-record-type comparison (sealed #t) (opaque #t)
    (fields file head report candidate (mutable phase)))
  (define (recompare-report result) (copy (comparison-report result)))
  (define (recompare file retained head . records)
    (define local (restore file))
    (define origin (cadr file))
    (define (stop reason . info)
      (make-comparison #f #f (row 'status 'held 'reason reason 'details info) #f 'held))
    (check (<= (length records) 1) 'expected-one-record)
    (cond
      [(not retained) (stop 'missing-start)]
      [(not (equal? origin retained)) (stop 'different-start)]
      [(not head) (stop 'missing-head)]
      [else
       (let ([base (checked-work retained)] [remote (checked-work head)])
         (cond
           [(not (equal? (project retained) (project head))) (stop 'different-project)]
           [(not (= (+ 1 (generation retained)) (generation head))) (stop 'not-next-generation)]
           [(not (equal? (dependencies retained) (dependencies head))) (stop 'dependencies-changed)]
           [(not (and (registrations retained) (registrations head))) (stop 'missing-register)]
           [(not (equal? (registrations retained) (registrations head))) (stop 'identity-changed)]
           [(not (and (equal? (shape base) (shape remote)) (equal? (shape base) (shape local))))
            (stop 'row-or-parent-changed)]
           [(or (positive? (get (lab-inspect local) 'depth))
                (pair? (get (get (lab-inspect local) 'current) 'gaps))) (stop 'unfinished-input)]
           [(or (null? records) (not (car records))) (stop 'missing-edit-record)]
           [(not (matches-record? (car records) retained base local)) (stop 'edit-record-mismatch)]
           [else
            ;; First recover the user's graph + exact raw source at the old
            ;; start. THEN compare that whole intent to the current graph.
            ;; The first candidate is internal and never an adopted edit.
            (let-values ([(original wanted) (compare-snapshots base local 'local)])
              (if (not wanted) (stop 'local-review original)
                  (let* ([intent (project-source (lab-compile wanted))]
                         [target (lab-source remote intent)])
                    (let-values ([(next candidate) (compare-snapshots base target 'head)])
                      (if (not candidate) (stop 'head-review original next)
                          (let ([status (if (null? (get next 'writes)) 'nothing-to-apply 'confirm-required)])
                            (make-comparison (copy file) (copy head)
                              (row 'status status 'project (project retained)
                                   'from (generation retained) 'onto (generation head)
                                   'local original 'rebased next)
                              candidate status)))))))]))]))

  (define (current! result file head phase)
    (check (eq? (comparison-phase result) phase) 'not-actionable)
    (unless (and (equal? file (comparison-file result)) (equal? head (comparison-head result)))
      (comparison-phase-set! result 'stale)
      (error 'proposal-relay "stale-comparison")))
  (define (confirm-rebase! result file head)
    (current! result file head 'confirm-required)
    (let ([w (comparison-candidate result)])
      (lab-compile w)
      (comparison-phase-set! result 'confirmed)
      w))

  ;; T15 is a thought experiment with independent receipt fixtures, NOT an
  ;; API which sends the intent or proves a transaction happened. Only an
  ;; explicit retained intent may be reconciled, never an arbitrary draft.
  ;; One examiner-owned book shared by the simulated windows. Its calls
  ;; are serial; this is NOT a durable or concurrent transaction primitive.
  (define-record-type (attempt-book new-book attempt-book?)
    (sealed #t) (opaque #t) (fields (mutable entries)))
  (define (make-attempt-book) (new-book '()))
  (define (note-unknown! book result file head request-id)
    (current! result file head 'confirmed)
    (check (valid-id? request-id) 'invalid-request-id)
    (let* ([entries (attempt-book-entries book)] [candidate (comparison-candidate result)]
           [p (project head)]
           [pending (copy `(pending-probe-v1 ,request-id ,head ,(lab-export candidate)))])
      ;; An attempted second registration needs a new explicit comparison,
      ;; even if the previous uncertainty is subsequently resolved.
      (comparison-phase-set! result 'stale)
      (for-each (lambda (entry)
        (let* ([prior (car entry)] [origin (caddr prior)] [status (cadr entry)])
          (when (equal? p (project origin))
            (check (not (equal? request-id (cadr prior))) 'request-id-used)
            (check (not (eq? status 'pending)) 'project-pending)
            (when (eq? status 'reported-commit)
              (let ([known (caddr entry)])
                (check (>= (generation head) (generation known)) 'head-already-advanced)
                (when (= (generation head) (generation known))
                  (check (equal? head known) 'different-readback))))))) entries)
      (attempt-book-entries-set! book (cons (list pending 'pending #f) entries))
      (comparison-phase-set! result 'pending)
      (copy pending)))
  (define (resolve-unknown! book pending observed receipt)
    (let* ([entries (attempt-book-entries book)] [entry (assoc pending entries)])
      (check (and entry (eq? 'pending (cadr entry))) 'not-outstanding)
      (let* ([report (reconcile (car entry) observed receipt)] [status (get report 'status)])
        (unless (eq? 'pending status)
          (attempt-book-entries-set! book
            (cons (list (car entry) status (and (eq? status 'reported-commit) (copy observed)))
                  (remq entry entries))))
        report)))
  (define (preserves-registrations? before observed)
    (let ([old (registrations before)] [next (registrations observed)])
      (and old next (for-all (lambda (entry) (equal? entry (assq (car entry) next))) old))))
  (define (reconcile pending observed receipt)
    (check (and (form? pending 'pending-probe-v1 4) (valid-id? (cadr pending))) 'invalid-pending)
    (let* ([before (caddr pending)] [base (checked-work before)]
           [proposed (lab-restore (cadddr pending))]
           [f (lab-compile proposed)] [after (and observed (checked-work observed))]
           [version (+ 1 (generation before))]
           [same-content (and after (equal? (factory-datum f) (factory-datum (lab-compile after))))]
           [scope (and after (equal? (project before) (project observed))
                       (equal? (dependencies before) (dependencies observed)))]
           [matches (and (form? receipt 'receipt-probe-v1 4) (equal? pending (cadr receipt)))])
      (check (and (registrations before) (equal? (lab-export proposed) (cadddr pending))
                  (not (equal? (factory-datum f) (factory-datum (lab-compile base))))) 'invalid-proposal)
      (row 'status
           (cond [(not matches) 'pending]
                 [(equal? (cddr receipt) '(rejected #f)) 'reported-rejection]
                 [(and (equal? (cddr receipt) (list 'committed version)) scope same-content
                       (= version (generation observed)) (preserves-registrations? before observed)
                       (equal? (accepted proposed) (accepted after)))
                  'reported-commit]
                 [else 'pending])
           'expected (generation before)
           'same-content (cond [(not after) 'not-provided] [(not scope) 'not-comparable]
                               [else same-content])
           'retry #f))))
