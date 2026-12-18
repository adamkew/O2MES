(library (mes factory activity)
  (export empty-activity activity-transition activity-stats activity-ref)
  (import (chezscheme) (mes factory data))

  ;; One clock in microseconds. Owners are executions, not members. A visit
  ;; remains addressable after a resource has been returned to the pool.
  (define empty-activity
    (row 'clock 0 'holds '() 'visits '() 'moves '() 'counts '() 'seen '() 'passes '()))
  (define (activity-ref a table key)
    (let ([p (assoc key (get a table))]) (and p (cdr p))))
  (define (set-entry a table key value)
    (let* ([xs (get a table)] [p (assoc key xs)] [rest (if p (remq p xs) xs)])
      (put a table (if value (cons (cons key value) rest) rest))))
  (define (add a key n)
    (set-entry a 'counts key (+ n (or (activity-ref a 'counts key) 0))))
  ;; Immutable buckets allow arbitrary external identifiers, including
  ;; non-monotonic ones, without scanning the journal on each arrival.
  (define (index a table key unique?)
    (let* ([bucket (mod (equal-hash key) 257)]
           [entries (or (activity-ref a table bucket) '())]
           [old (assoc key entries)] [n (if old (+ 1 (cdr old)) 1)])
      (require! (not (and unique? old)) "reused activity identifier" key)
      (values (set-entry a table bucket (cons (cons key n) (if old (remq old entries) entries))) n)))
  (define (unique a kind id)
    (let-values ([(a n) (index a 'seen (cons kind id) #t)]) a))
  (define (activity-stats a)
    (let ([counts (get a 'counts)])
      (put counts 'occupied (length (get a 'holds)) 'visiting (length (get a 'visits))
           'moving (length (get a 'moves))
           'in_transit (total (map (lambda (m) (length (get (cdr m) 'members))) (get a 'moves))))))
  (define (activity-transition prior us cmd)
    (define a (put prior 'clock us))
    (define (at k id) (activity-ref a k id))
    (define (send state . extra) (values state (append cmd (cons us extra))))
    (define (held? asset owner)
      (let ([h (at 'holds asset)]) (and h (equal? owner (get h 'owner)))))
    (define (claim a asset owner kind)
      (require! (not (at 'holds asset)) "resource already occupied" asset owner)
      (let* ([next (set-entry a 'holds asset (row 'owner owner 'start us 'kind kind))]
             [peak (max (length (get next 'holds)) (or (at 'counts 'peak) 0))])
        (set-entry (add next 'claims 1) 'counts 'peak peak)))
    (define (release a asset owner kind)
      (let ([h (at 'holds asset)])
        (require! (and (held? asset owner) (eq? kind (get h 'kind))) "wrong resource owner" asset owner)
        (add (add (set-entry a 'holds asset #f) 'releases 1)
             (if (eq? kind 'work) 'busy_us 'transport_us) (- us (get h 'start)))))
    (define (in-motion? id)
      (exists (lambda (x) (member id (get (cdr x) 'members))) (get a 'moves)))
    (define (visiting? id)
      (exists (lambda (x) (equal? id (get (cdr x) 'lot))) (get a 'visits)))
    (define (open-visit id lot recipe step asset owner required)
      (require! (and (held? asset owner) (eq? 'work (get (at 'holds asset) 'kind))
                     (not (visiting? lot)) (not (in-motion? lot))
                     (fixnum? required) (>= required 0)) "invalid visit admission" id lot)
      (let-values ([(a ordinal) (index (unique a 'visit id) 'passes (list lot recipe step) #f)])
        (send (add (set-entry a 'visits id
                    (row 'lot lot 'recipe recipe 'step step 'asset asset 'owner owner 'start us
                         'ordinal ordinal 'required required 'units '() 'done 0)) 'opened 1)
              ordinal)))
    (define (close-visit id lot step asset owner outcome)
      (let ([x (at 'visits id)] [complete? (equal? outcome "done")])
        (require! (and x (not (in-motion? lot)) (or complete? (equal? outcome "interrupted"))
                       (equal? (list lot step asset owner)
                               (map (lambda (k) (get x k)) '(lot step asset owner)))
                       (or (not complete?) (= (get x 'done) (get x 'required))))
                  "incomplete or mismatched visit" id)
        (send (add (add (set-entry a 'visits id #f) (if complete? 'closed 'interrupted) 1)
                   'visit_us (- us (get x 'start))) (get x 'ordinal) (- us (get x 'start)))))
    (define (unit id unit-id stage)
      (let* ([x (at 'visits id)] [units (and x (get x 'units))]
             [old (and x (assoc unit-id units))] [done? (equal? stage "end")])
        (require! (and x (cond [(equal? stage "begin") (and (not old) (< (length units) (get x 'required)))]
                               [(equal? stage "next") (and old (equal? (cdr old) "begin"))]
                               [done? (and old (member (cdr old) '("begin" "next")))]
                               [else #f])) "out-of-order unit" id unit-id stage)
        (let* ([units (cons (cons unit-id stage) (if old (remq old units) units))]
               [x (put x 'units units 'done (+ (get x 'done) (if done? 1 0)))])
          (send (set-entry (if done? (add a 'units 1) a) 'visits id x)))))
    ;; A transport operation already holds the vehicle as a work resource.
    ;; Retain a single claim, and track physical loading separately from
    ;; empty approach time and from the operator's eventual report.
    (define (visit-load key lot token vehicle piece origin destination)
      (define v (at 'visits key))
      (require! (and v (held? vehicle token) (equal? (get v 'asset) vehicle)
                     (equal? (get v 'lot) lot) (not (in-motion? lot))
                     (equal? (assoc piece (get v 'units)) (cons piece "begin")))
                "搬运装载与设备访问不一致")
      (send (add (set-entry (unique a 'move token) 'moves token
                         (row 'vehicle vehicle 'carrier piece 'from origin 'to destination 'start us
                              'visit key 'members (list lot))) 'loads 1)))
    (define (visit-unload key lot token vehicle piece origin destination)
      (define m (at 'moves token))
      (require! (and m (held? vehicle token)
                     (equal? (list key (list lot) vehicle piece origin destination)
                             (map (lambda (k) (get m k)) '(visit members vehicle carrier from to))))
                "搬运签收与装载不匹配")
      (send (add (add (add (set-entry a 'moves token #f) 'transport_us (- us (get m 'start)))
                       'deliveries 1) 'delivered_members 1) (- us (get m 'start))))
    (define (load id vehicle carrier origin destination . members)
      (require! (and (not (equal? origin destination)) (pair? members)
                     (not (exists (lambda (x) (equal? carrier (get (cdr x) 'carrier))) (get a 'moves)))
                     (let loop ([ids members])
                       (or (null? ids) (and (not (member (car ids) (cdr ids)))
                                           (not (visiting? (car ids))) (not (in-motion? (car ids)))
                                           (loop (cdr ids))))))
                "invalid load or duplicate material" id)
      (let ([next (claim (unique a 'move id) vehicle id 'move)])
        (send (add (set-entry next 'moves id
                   (row 'vehicle vehicle 'carrier carrier 'from origin 'to destination 'start us
                        'members members)) 'loads 1))))
    (define (unload id vehicle carrier destination . members)
      (let ([m (at 'moves id)])
        (require! (and m (equal? (list vehicle carrier destination members)
                                 (map (lambda (k) (get m k)) '(vehicle carrier to members))))
                  "wrong vehicle, carrier, destination or members" id)
        (send (add (add (set-entry (release a vehicle id 'move) 'moves id #f) 'deliveries 1)
                   'delivered_members (length members)) (- us (get m 'start)))))
    (require! (and (integer? us) (exact? us) (>= us (get prior 'clock))) "activity clock regressed")
    (case (car cmd)
      [(resource-claimed)
       (apply (lambda (asset owner) (send (claim (unique a 'claim (list asset owner)) asset owner 'work))) (cdr cmd))]
      [(resource-released)
       (apply (lambda (asset owner) (send (release a asset owner 'work))) (cdr cmd))]
      [(visit-opened) (apply open-visit (cdr cmd))]
      [(visit-closed) (apply close-visit (cdr cmd))]
      [(visit-unit) (apply unit (cdr cmd))]
      [(transfer-handoff)
       (apply (lambda (lot from to evidence)
                (require! (and (not (equal? from to)) (not (in-motion? lot)) (not (visiting? lot)))
                          "ambiguous handoff" lot)
                (send (add (unique a 'handoff evidence) 'handoffs 1))) (cdr cmd))]
      [(cargo-loaded) (apply visit-load (cdr cmd))]
      [(cargo-delivered) (apply visit-unload (cdr cmd))]
      [(transfer-loaded) (apply load (cdr cmd))]
      [(transfer-unloaded) (apply unload (cdr cmd))]
      [else (error 'activity "unknown activity" cmd)])))
