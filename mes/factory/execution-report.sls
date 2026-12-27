(library (mes factory execution-report)
  (export attach-execution)
  (import (mes factory documents) (mes factory nonconformance) (mes factory workflow) (chezscheme) (swish json) (mes factory model)
          (mes factory resources) (mes factory recovery) (mes factory lineage) (mes factory domain) (mes factory assurance-state))

  (define (object x)
    (let ([out (json:make-object)])
      (for-each
        (lambda (p)
          (json:set! out (car p)
            (case (car p)
              [(files lines cells header entries results related receipts proofs actions blocks graph routes items case_log readings panels tasks parts process_inputs history rechecks options settings stages outcomes deadlines) (map object (cdr p))]
              [(page selected) (object (cdr p))]
              [else (cdr p)])))
        x)
      out))
  (define (attach-execution f s obj)
    (define (items k) (reverse (get s k)))
    (define (unit u)
      (define holds (append (unit-reasons s u)
        (map (lambda (q) (get q 'id))
             (filter (lambda (q)
                       (let ([s (put s 'quality-issues (list q))])
                         (or (issue-blocker s 'unit (get u 'id) #f) (issue-blocker s 'lot (get u 'lot) #f)
                             (job-issue-blocker s (get u 'order) #f)))) (get s 'quality-issues)))))
      (json:extend-object (object u)
        [holds holds]
        [held (and (not (get u 'scrapped)) (or (get u 'needs_check) (pair? holds)))]))
    (define (incident x)
      ;; Preserve the alternatives presented at approval. Refresh pending ones
      ;; against the current calendar and actual occupancy.
      (let ([r (run-by-token s (get x 'token))])
        (object (if (and r (equal? (get x 'chosen) ""))
                    (put x 'options (decision-options f s r factory-transition)) x))))
    (define (recall c)
      (define protected? (assq 'standard c))
      (define records (and protected? (review-items s c)))
      (json:extend-object (object (if protected? (put c 'items records 'tasks (review-tasks f s c)) c))
        [pending_checks (cond [(get c 'closed) '()]
                              [protected? (map (lambda (i) (get i 'id))
                                               (filter (lambda (i) (not (equal? "done" (get i 'stage)))) records))]
                              [else (recall-blockers s c)])]
        [impact (map (lambda (u)
                       (json:make-object [id (get u 'id)] [current (impact-of u (get c 'source))]))
                     (filter (lambda (u) (unit-affected? c (get u 'id))) (items 'units)))]))
    (when (factory-execution f)
      (json:set! obj 'execution
        (json:make-object [measurements (map object (items 'measurements))]
          [case_standard (and (case-policy f) (object (put (case-policy f) 'readings (case-specs f) 'graph (review-graph)
                             'inspector (get (factory-execution f) 'inspector) 'reviewer (get (factory-execution f) 'planner))))]
          [app_starts (map object (document-starts f s))]
          [documents (map (lambda (d) (object (document-status f s d))) (items 'documents))]
          [workflows (map (lambda (w) (object (workflow-status f s w))) (items 'workflows))]
          [proofs (map object (items 'proofs))]
          [decisions (map object (items 'decisions))]
          [units (map unit (items 'units))]
          [cases (map recall (items 'cases))]
          [incidents (map incident (items 'incidents))])))
    obj))
