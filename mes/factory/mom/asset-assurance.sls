(library (mes factory mom asset-assurance)
  (export asset-assurance-command refresh-preventive)
  (import (chezscheme) (mes factory model) (mes factory flow) (mes factory resources)
          (mes factory assurance-state) (mes factory mom assurance-common)
          (mes factory mom quality-review) (mes factory mom maintenance))
  (define (refresh-preventive f s)
    (define (refresh s p)
      (define active (find (lambda (r) (and (equal? (get r 'plan) (get p 'id))
                                            (not (equal? (get r 'phase) "closed")))) (get s 'preventive-orders)))
      (cond
        [active
         (let ([repair (find-row (get s 'repairs) (get active 'id))])
           (if (not (eq? (get repair 'phase) 'closed)) s
             (let* ([current (asset-totals s (get repair 'machine))]
                    [r (put active 'phase "closed" 'closed_ms (get repair 'reviewed)
                                   'runtime (get current 'runtime) 'cycles (get current 'cycles)
                                   'verifier (get repair 'verifier) 'evidence (get repair 'review))])
               (emit (change s 'preventive-orders r) 'preventive-maintenance-completed (get r 'id) (get p 'id)
                     (get r 'runtime) (get r 'cycles) (get r 'evidence)))))]
        [(pair? (preventive-due f s p))
         (let* ([service (ops-item (factory-operations f) 'services (get p 'service))]
                [machine (get service 'machine)]
                [busy (exists (lambda (r) (equal? machine (get r 'machine))) (active-repairs s))])
           ;; An unrelated corrective repair cannot reset the PM baseline.
           (if busy s
             (let* ([id (format "PM:~a:~a" (get p 'id) (+ 1 (get s 'seq)))]
                    [triggers (preventive-due f s p)]
                    [next (open-repair f s id (get p 'service) (get s 'time) (format "保养到期 ~a" triggers))]
                    [r (row 'id id 'plan (get p 'id) 'revision (get p 'revision) 'phase "open"
                            'opened (get s 'time) 'triggers triggers 'machine machine)])
               (apply emit (put next 'preventive-orders (cons r (get s 'preventive-orders))) 'preventive-maintenance-due
                     id (get p 'id) (get p 'revision) machine triggers))))]
        [else s]))
    (fold-left refresh s (assurance-items f 'preventivePlans)))
  (define (open-calibration f s id plan employee ref)
    (define p (ops-item (factory-operations f) 'calibrationPlans plan))
    (define gauge (get p 'gauge))
    (actor f s employee (get p 'technician))
    (require! (and (not (member gauge (busy-assets s)))
                   (not (exists (lambda (r) (and (equal? gauge (get r 'gauge))
                                                 (member (get r 'phase) '("open" "review")))) (get s 'calibration-records))))
              "量具正在使用或已有未完成校准")
    (save-new s 'calibration-records
      (put (new-record s 'calibration-records id "open" employee ref) 'plan plan 'revision (get p 'revision)
             'gauge gauge 'definition p 'readings '() 'impact_opened #f 'until #f 'approved_ms #f)
      employee ref 'calibration-opened plan))
  (define (contain-calibration f s r)
    (define gauge (get r 'gauge))
    (define old (current-calibration s gauge))
    (define since (if old (get old 'approved_seq) 0))
    (define jobs
      (fold-left (lambda (xs m)
                   (if (and (assq 'gauge m) (equal? gauge (get m 'gauge)) (> (get m 'seq) since)
                            (not (member (get m 'job) xs))) (cons (get m 'job) xs) xs)) '() (get s 'measurements)))
    (define incoming
      (filter (lambda (i) (exists (lambda (m) (and (equal? gauge (get m 'gauge)) (> (get m 'seq) since)))
                                  (get i 'readings))) (get s 'incoming)))
    (define targets (append (list (cons "asset" gauge)) (map (lambda (j) (cons "job" j)) jobs)
                            (map (lambda (i) (cons "incoming" (get i 'id))) incoming)))
    (fold-left
      (lambda (s target)
        (let ([id (format "CAL:~a:~a:~a" (get r 'id) (car target) (cdr target))])
          (open-quality-issue f s id (car target) (cdr target) "校准发现器具失准，复核上次有效校准以来的影响"
                              "system:calibration" (string-append id ":open") #t))) s targets))
  (define (record-calibration f s id prior point found left unit standard until employee ref)
    (define r (record-of s 'calibration-records id prior '("open")))
    (define p (get r 'definition))
    (define spec (find-row (get p 'points) point))
    (actor f s employee (get p 'technician)) (meaningful! standard)
    (require! (and (equal? employee (get r 'author)) (fixnum? found) (fixnum? left)
                   (<= -2147483648 found 2147483647) (<= -2147483648 left 2147483647)
                   (equal? unit (get spec 'unit)) (fixnum? until) (> until (get s 'time))
                   (not (exists (lambda (m) (equal? point (get m 'id))) (get r 'readings))))
              "校准点、实测值、标准器证书有效期或操作人不符")
    (let* ([found-pass (<= (abs (- found (get spec 'nominal))) (get spec 'tolerance))]
           [left-pass (<= (abs (- left (get spec 'nominal))) (get spec 'tolerance))]
           [m (put spec 'found found 'left left 'found_pass found-pass 'left_pass left-pass 'standard standard
                        'standard_until until 'time_ms (get s 'time) 'employee employee 'reference ref)]
           [readings (append (get r 'readings) (list m))]
           [out (if (or found-pass (get r 'impact_opened)) s (contain-calibration f s r))]
           [next (put r 'readings readings 'impact_opened (or (get r 'impact_opened) (not found-pass))
                        'phase (if (= (length readings) (length (get p 'points))) "review" "open"))])
      (revise-record out 'calibration-records next employee ref 'calibration-measured point)))
  (define (review-calibration f s id prior decision employee ref reason)
    (define r (record-of s 'calibration-records id prior '("review")))
    (define p (get r 'definition))
    (actor f s employee (get p 'verifier)) (meaningful! reason)
    (require! (and (member decision '("approve" "reject")) (not (equal? employee (get r 'author)))
                   (equal? p (ops-item (factory-operations f) 'calibrationPlans (get r 'plan))))
              "校准复核人不独立或校准计划已变化")
    (when (equal? decision "approve")
      (require! (for-all (lambda (m) (and (get m 'left_pass) (> (get m 'standard_until) (get s 'time)))) (get r 'readings))
                "校准后误差不合格或标准器证书已过期"))
    (revise-record s 'calibration-records
      (put r 'phase (if (equal? decision "approve") "approved" "rejected") 'reviewer employee
             'approved_ms (get s 'time) 'approved_seq (+ 1 (get s 'seq))
             'until (and (equal? decision "approve") (+ (get s 'time) (get p 'interval))))
      employee ref 'calibration-reviewed reason))
  (define (asset-assurance-command f s cmd)
    (define (invoke fn n) (require! (= n (length (cdr cmd))) "计量参数不符") (apply fn f s (cdr cmd)))
    (case (car cmd)
      [(open-calibration) (invoke open-calibration 4)]
      [(record-calibration) (invoke record-calibration 10)]
      [(review-calibration) (invoke review-calibration 6)]
      [else (error 'factory "未知计量动作")]))
)
