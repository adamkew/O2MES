(library (mes factory mom spc)
  (export observe-spc spc-rules spc-points)
  (import (chezscheme) (mes factory model) (mes factory flow) (mes factory assurance-state)
          (mes factory mom quality-review))
  ;; Fixed, qualified three-sigma limits. No auto-fitting production data.
  ;; NIST e-Handbook 6.3.2: outside limits, 8 on one side, 6 trending.
  (define (spc-rules p newest)
    (define xs (map (lambda (r) (get r 'value)) newest))
    (define (window n fn) (and (>= (length xs) n) (fn (list-head xs n))))
    (define (trend? xs cmp) (or (null? (cdr xs)) (and (cmp (car xs) (cadr xs)) (trend? (cdr xs) cmp))))
    (filter values
      (list (and (pair? xs) (not (<= (get p 'lower) (car xs) (get p 'upper))) "outside-3sigma")
            (and (window 8 (lambda (vs) (or (for-all (lambda (v) (> v (get p 'center))) vs)
                                            (for-all (lambda (v) (< v (get p 'center))) vs)))) "eight-same-side")
            (and (window 6 (lambda (vs) (or (trend? vs <) (trend? vs >)))) "six-trending"))))
  ;; Newest first: remember the latest correction, but only take a position
  ;; when we reach its original reading. Corrections never consume a slot.
  (define (chart-points s p limit)
    (define corrections (make-hashtable equal-hash equal?))
    (define (on-chart? r)
      (and (equal? (get r 'chart) (get p 'id)) (= (get r 'revision) (get p 'revision))))
    (let loop ([xs (get s 'spc-observations)] [left limit] [points '()])
      (cond
        [(or (null? xs) (eqv? left 0)) points]
        [(not (on-chart? (car xs))) (loop (cdr xs) left points)]
        [else
         (let* ([r (car xs)] [key (cons (get r 'token) (get r 'piece))])
           (if (equal? (get r 'supersedes) "-")
               (loop (cdr xs) (and left (- left 1)) (cons (hashtable-ref corrections key r) points))
               (begin
                 (unless (hashtable-contains? corrections key) (hashtable-set! corrections key r))
                 (loop (cdr xs) left points))))])))
  (define (spc-points s p) (chart-points s p #f))
  (define (alarm f s p rule window)
    (define refs (map (lambda (r) (get r 'reference)) window))
    (define old (exists (lambda (a) (and (equal? (get a 'chart) (get p 'id))
                                        (= (get a 'revision) (get p 'revision))
                                        (equal? (get a 'rule) rule) (equal? (get a 'references) refs))) (get s 'spc-signals)))
    (if old s
      (let* ([id (format "SPC:~a:~a" (get p 'id) (+ 1 (get s 'seq)))]
             [ref (string-append id ":open")]
             [jobs (fold-left (lambda (xs r) (if (member (get r 'job) xs) xs (cons (get r 'job) xs))) '() window)]
             [next (open-quality-issue f s id "job" (car jobs) rule "system:SPC" ref #t)]
             [q (find-row (get next 'quality-issues) id)]
             [r (row 'id id 'chart (get p 'id) 'revision (get p 'revision) 'rule rule 'references refs
                     'time_ms (get s 'time) 'issue id 'jobs jobs 'lower (get p 'lower)
                     'center (get p 'center) 'upper (get p 'upper) 'baseline (get p 'baseline))])
        (apply emit (put (change next 'quality-issues (put q 'jobs jobs)) 'spc-signals (cons r (get s 'spc-signals)))
              'spc-alarm id (get p 'id) (get p 'revision) rule refs))))
  (define max-window 8)
  (define (observe-plan f s p m)
    (define observation (put m 'measurement_revision (get m 'revision)
                               'chart (get p 'id) 'revision (get p 'revision)))
    (define next (put s 'spc-observations (cons observation (get s 'spc-observations))))
    (define (evaluate s newest)
      (fold-left (lambda (s rule)
                   (let ([window (list-head newest (cond [(equal? rule "outside-3sigma") 1]
                                                        [(equal? rule "eight-same-side") 8] [else 6]))])
                     (if (memq observation window) (alarm f s p rule window) s)))
                 s (spc-rules p newest)))
    (if (equal? (get m 'supersedes) "-")
        (evaluate next (reverse (chart-points next p max-window)))
        ;; A correction can affect windows ending after the original point.
        ;; Keep chronological alarm order, including overlapping windows.
        (let loop ([xs (spc-points next p)] [recent '()] [out next])
          (if (null? xs) out
              (let ([window (cons (car xs) recent)])
                (loop (cdr xs) (if (= (length window) max-window) (list-head window (- max-window 1)) window)
                      (if (memq observation window) (evaluate out window) out)))))))
  (define (observe-spc f s)
    ;; record-reading prepends one measurement and emits its reading in the
    ;; same transaction. Never rescan earlier measurements on unrelated commands.
    (define observed (get s 'spc-observations))
    (define m (and (assq 'reading (get s 'out)) (car (get s 'measurements))))
    (if (or (not m) (null? (get m 'spc_bindings))
            (and (pair? observed) (= (get m 'seq) (get (car observed) 'seq))))
        s
        (fold-left (lambda (s p)
                     (if (member (format "~a/~a" (get p 'id) (get p 'revision)) (get m 'spc_bindings))
                         (observe-plan f s p m) s))
                   s (assurance-items f 'spcPlans)))))
