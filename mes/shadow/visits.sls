(library (mes shadow visits)
  (export observe-visit! observe-admission! observe-batch!)
  (import (mes factory constraints) (chezscheme) (swish json) (mes shadow model) (mes shadow projection)
          (mes factory model) (mes factory flow) (mes factory domain)
          (only (mes metamodel) valid-id?))

  (define (field p key)
    (let ([v (ref p key)]) (require! (valid-id? v) "invalid observation identifier" key) v))
  (define (family tool)
    (let loop ([i 0])
      (if (or (= i (string-length tool)) (char=? #\: (string-ref tool i)))
          (substring tool 0 i) (loop (+ i 1)))))
  (define (step-name f state)
    (let ([op (current-step f state)]) (and op (operation-name op))))
  (define (observe-admission! f ms o plan save! count! emit! issue!)
    (define p (get o 'payload))
    (define lot (field p 'lot_id))
    (define qty (get o 'quantity))
    (define first (and plan (caaar plan)))
    (define step (format "~a" (json:ref p 'initial_step first)))
    (define wip? (or (json:ref p 'initial_wip #f) (< (json:ref p 'release_at 0) 0)
                     (not (equal? step first))))
    (define priority (json:ref p 'priority 0))
    (define local
      (and plan
           (cond
             [(not (eqv? qty (part-lot (product f (recipe-part (cdr plan))))))
              (issue! 'lot-size lot) #f]
             [(or (not (assoc step (car plan))) (not (external-lot? lot))
                  (not (eqv? (json:ref p 'model_version (factory-version f)) (factory-version f)))
                  (not (equal? (json:ref p 'recipe_id (recipe-id (cdr plan))) (recipe-id (cdr plan))))
                  (not (and (fixnum? priority) (<= 0 priority 100)))
                  (and wip? (not (hashtable-contains? p 'initial_step))))
              (issue! 'invalid-entry lot) #f]
             [else (admit-projection f ms (cdr plan) lot qty step "admission" (get o 'id) priority)])))
    (when local
      (count! 'native-admit)
      (when wip? (count! 'adopted-wip))
      (unless (equal? step first) (count! 'mid-route))
      (emit! 'projection-entry lot (recipe-id (cdr plan)) (factory-version f) step qty
             (if wip? "opening" "release") (get o 'id)))
    (save! 'lots lot (row 'route (if plan (car plan) '()) 'active #f 'native local
                      'constraints (if local
                        (opening-gaps (recipe-ops (cdr plan)) (get (car (get local 'lots)) 'index)) '()))))

  (define (observe-batch! id members tool at save!)
    (define ids (map car members))
    (define (distinct? xs)
      (or (null? xs) (and (valid-id? (car xs)) (not (member (car xs) (cdr xs))) (distinct? (cdr xs)))))
    (require! (and (not (at 'cohorts id)) (distinct? ids) (distinct? (map cadr members)))
              "duplicate or invalid batch declaration" id)
    (save! 'cohorts id (row 'ids ids 'members members 'tool tool 'starts '() 'ends '() 'run #f)))

  (define (observe-visit! f ms o lot j at save! count! emit! issue!)
    (define p (get o 'payload))
    (define fact (get o 'fact))
    (define ref-id (get o 'id))
    (define (v key) (field p key))
    (define (visit) (list (v 'id) (v 'source_step_id) (v 'tool_id) (v 'execution_id)))
    (define (job id) (at 'lots id))
    (define (native id) (get (job id) 'native))
    (define (save-native! id state active)
      (save! 'lots id (put (job id) 'native state 'active active)))
    (define (decide local action proof)
      (let* ([op (current-step f local)] [policy (operation-choice-policy op)]
             [reason (if (equal? action "run") "observed-start" "observed-skip")]
             [next (select-step f local ms action reason proof)])
        (emit! 'projection-choice (get (car (get local 'lots)) 'id) (operation-name op)
               policy action reason proof)
        (count! (if (equal? action "run") 'optional-run 'optional-skipped))
        next))
    (define (skip id state step proof)
      (let ([op (current-step f state)])
        (cond
          [(not state) #f]
          [(and op (equal? step (operation-name op)) (operation-choice-policy op))
           (decide state "skip" proof)]
          [else (issue! 'invalid-skip (format "~a ~a" id step)) #f])))
    (define (launch! id group)
      (define ids (get group 'ids))
      (define states (map native ids))
      (define combined (and (for-all values states) (start-projection f states ms)))
      (if combined
          (let* ([run (car (get combined 'runs))] [lots (get combined 'lots)]
                 [recipe (get (car lots) 'recipe)])
            (count! 'native-batch)
            (when (exists (lambda (x) (not (equal? recipe (get x 'recipe)))) lots) (count! 'mixed-batch))
            (apply emit! 'projection-batch id (get run 'token) (get group 'tool) (count-qty lots) ids)
            (save! 'cohorts id (put group 'run combined)))
          (begin
            (issue! 'invalid-batch id)
            (for-each (lambda (id) (save-native! id #f (get (job id) 'active))) ids)
            (save! 'cohorts id #f))))
    ;; Verify the original microsecond times and physical asset identities.
    ;; The allocation model uses representative resources for each pool.
    (define (check-edges! step tool)
      (for-each
        (lambda (result)
          (let* ([code (car result)] [e (cdr result)]
                 [detail (format "~a ~a → ~a" lot (get e 'source) step)])
            (count! code)
            (emit! 'projection-check lot (get e 'source) step code
                   (or (get e 'proof) "") ref-id (or (get e 'at_us) -1) (get o 'us)
                   (or (get e 'due_us) -1) (or (get e 'machine) "") tool)
            (case code
              [(wait-exceeded) (issue! code (format "~a +~aus" detail (- (get o 'us) (get e 'due_us))))]
              [(machine-mismatch) (issue! code (format "~a ~a / ~a" detail (get e 'machine) tool))])))
        (edge-results (carried j) step (get o 'us) tool)))
    (define (start!)
      (define step (v 'source_step_id))
      (define tool (v 'tool_id))
      (define id (v 'execution_id))
      (define group (at 'cohorts id))
      (define transport (at 'groups id))
      (define pool (assoc step (get j 'route)))
      (define ok (and pool (string-ci=? (cdr pool) (family tool))))
      (define local (get j 'native))
      (define want (step-name f local))
      (define op (current-step f local))
      (when (get j 'active) (issue! 'overlap lot))
      (if ok (count! 'route-match) (issue! 'tool-or-step (format "~a ~a ~a" lot step tool)))
      (when (and local (not (equal? step want)))
        (issue! 'route-gap (format "~a ~a → ~a" lot want step)))
      (let* ([ready (and ok (not (get j 'active)) (equal? want step) local)]
             [state (and ready (if (operation-choice-policy op) (decide ready "run" ref-id) ready))])
        (when state (check-edges! step tool))
        (cond
          [group
           (let ([declared (assoc lot (get group 'members))])
             (cond
               [(and declared (equal? (cadr declared) (v 'id)) (equal? (get group 'tool) tool)
                     (not (member lot (get group 'starts))) (or (not transport) (null? (cadr transport))))
                (let* ([starts (cons lot (get group 'starts))] [next (put group 'starts starts)])
                  (save-native! lot (and state (operation-batch op) state) (visit))
                  (if (= (length starts) (length (get group 'ids)))
                      (launch! id next) (save! 'cohorts id next)))]
               [else (issue! 'batch-member lot) (save-native! lot #f (visit))]))]
          [else
           (let ([started (and state (start-projection f (list state) ms))])
             (when (and state (not started)) (issue! 'invalid-load lot))
             (save-native! lot started (visit)))])))
    (define (complete! state ends)
      (define run (car (get state 'runs)))
      (define lots (get state 'lots))
      (define op (op-of f (car lots)))
      (define next (get (cdar ends) 'next))
      (define return? (and (null? (cdr lots)) (positive? (operation-limit op))
                           (equal? next (operation-back op))))
      (define (advance! completed end)
        (let* ([id (car end)] [obs (cdr end)] [expected (get obs 'next)]
               [local (if (null? (cdr lots)) completed (member-projection (native id) completed id))]
               [back (get obs 'skipped-return)]
               [candidate (current-step f local)]
               [return-skip? (and back candidate (operation-choice-policy candidate)
                                  (equal? back (operation-name candidate))
                                  (equal? expected (operation-back candidate))
                                  (positive? (remaining-rework candidate (car (get local 'lots))))
                                  (null? (get obs 'skips)))]
               [after (cond
                        [return-skip?
                         (count! 'native-rework)
                         (emit! 'projection-rework id back expected (get obs 'ref))
                         (decide local "return" (format "~a/~a" (get obs 'ref) back))]
                        [back (issue! 'invalid-return id) #f]
                        [else (fold-left (lambda (s step)
                                   (skip id s step (format "~a/~a" (get obs 'ref) step)))
                                 local (get obs 'skips))])])
          (let* ([prior (job id)] [step (op-of f (lot-of state id))]
                 [edges (if return? '() (outgoing-edges step (get obs 'us) (get obs 'tool) (get obs 'ref)))]
                 [kept (if (or return? return-skip?)
                           (carried (rewind-edges prior (recipe-ops (recipe-of f (get (lot-of state id) 'recipe)))
                                                   (get (car (get after 'lots)) 'index)))
                           (remp (lambda (e) (equal? (get e 'source) (get obs 'step))) (carried prior)))])
            (for-each (lambda (e) (count! (if (get e 'machine) 'machine-bound 'wait-opened))) edges)
            (save! 'lots id (put prior 'constraints (append edges kept))))
          (count! 'native)
          (emit! 'probe-completed id (get obs 'step) (get run 'token) (or (step-name f local) ""))
          (if (and after expected (not (equal? (if (eq? expected 'null) #f expected) (step-name f after))))
              (begin (issue! 'route-gap (format "~a ~a → ~a" id (step-name f after) expected))
                     (save-native! id #f #f))
              (save-native! id after #f))))
      (cond
        [(and return? (zero? (remaining-rework op (car lots))))
         (issue! 'rework-limit lot) (save-native! lot #f #f)]
        [else
         (let ([completed (finish-projection f state ms return?)])
           (when return?
             (count! 'native-rework)
             (emit! 'projection-rework lot (operation-name op) next ref-id))
           (for-each (lambda (end) (advance! completed end)) ends))]))
    (define (finish!)
      (define id (v 'execution_id))
      (define group (at 'cohorts id))
      (define end (cons lot (row 'ref ref-id 'step (v 'source_step_id) 'us (get o 'us) 'tool (v 'tool_id)
                                 'skipped-return (json:ref p 'skipped_return_from #f)
                                 'next (json:ref p 'next_step_id #f) 'skips (json:ref p 'skipped_steps '()))))
      (require! (and (list? (get (cdr end) 'skips)) (for-all valid-id? (get (cdr end) 'skips)))
                "invalid skip evidence")
      (cond
        [(not (equal? (visit) (get j 'active)))
         (issue! 'unpaired-finish lot) (save-native! lot #f (get j 'active))]
        [else
         (count! 'paired)
         (cond
           [(not (native lot)) (save-native! lot #f #f)]
           [group
            (let ([ends (cons end (get group 'ends))])
              (cond
                [(or (not (get group 'run)) (at 'groups id))
                 (issue! 'incomplete-batch id) (save-native! lot #f #f)]
                [(and (= (length ends) (length (get group 'ids)))
                      (not (for-all (lambda (x) (and (job x) (native x))) (get group 'ids))))
                 (issue! 'invalid-batch id) (save-native! lot #f #f)]
                [(= (length ends) (length (get group 'ids)))
                 (complete! (get group 'run) (reverse ends))
                 (count! 'batch-closed)
                 (emit! 'projection-batch-closed id (length ends))
                 (save! 'cohorts id #f)]
                [else
                 (save-native! lot (native lot) 'awaiting-batch)
                 (save! 'cohorts id (put group 'ends ends))]))]
           [else (complete! (native lot) (list end))])]))
    (case fact
      [(start) (start!)]
      [(finish) (finish!)]
      [(skip)
       (if (get j 'active) (issue! 'skip-while-active lot)
           (save-native! lot (skip lot (get j 'native) (v 'source_step_id) ref-id) #f))]
      [(exit)
       (when (or (get j 'active) (step-name f (get j 'native))) (issue! 'early-exit lot))
       (when (and (get j 'native) (not (get j 'active)) (not (step-name f (get j 'native))))
         (count! 'native-exit))
       (save! 'lots lot #f) (save! 'arrivals lot #f)]))
)
