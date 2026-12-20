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
  (define (spc-points s p)
    (define all (filter (lambda (r) (and (equal? (get r 'chart) (get p 'id))
                                        (= (get r 'revision) (get p 'revision)))) (get s 'spc-observations)))
    (define (key r) (list (get r 'token) (get r 'piece)))
    (define positions (fold-left (lambda (xs r) (if (member (key r) xs) xs (append xs (list (key r))))) '() (reverse all)))
    (map (lambda (k) (find (lambda (r) (equal? k (key r))) all)) positions))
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
  (define (observe-plan f s p)
    (define unseen
      (filter (lambda (m)
                (and (assq 'spc_bindings m) (member (format "~a/~a" (get p 'id) (get p 'revision)) (get m 'spc_bindings))
                     (equal? (get m 'characteristic) (get p 'characteristic))
                     (equal? (get m 'recipe) (get p 'recipe)) (equal? (get m 'step) (get p 'step))
                     (not (exists (lambda (o) (and (equal? (get o 'reference) (get m 'reference))
                                                   (equal? (get o 'chart) (get p 'id))
                                                   (= (get o 'revision) (get p 'revision)))) (get s 'spc-observations)))))
              (get s 'measurements)))
    (if (null? unseen) s
      (let* ([observations (map (lambda (m) (put m 'measurement_revision (get m 'revision)
                                                 'chart (get p 'id) 'revision (get p 'revision))) unseen)]
             [next (put s 'spc-observations (append observations (get s 'spc-observations)))])
        (let loop ([points (spc-points next p)] [prefix '()] [out next])
          (if (null? points) out
            (let* ([prefix (cons (car points) prefix)]
                   [rules (spc-rules p prefix)]
                   [out (fold-left (lambda (s rule)
                                     (alarm f s p rule (list-head prefix
                                       (cond [(equal? rule "outside-3sigma") 1]
                                             [(equal? rule "eight-same-side") 8] [else 6])))) out rules)])
              (loop (cdr points) prefix out)))))))
  (define (observe-spc f s) (fold-left (lambda (s p) (observe-plan f s p)) s (assurance-items f 'spcPlans))))
