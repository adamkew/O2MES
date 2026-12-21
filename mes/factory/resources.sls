(library (mes factory resources)
  (export dispatch attach-running stop-asset restore-asset change-shift next-boundary run-by-token
          pause busy-assets pending-releases open-visits admit-visits close-visits release-machine visit-id available-at shift-end next-available credential-end on-duty? crew-boundary
          update-run working-ms remaining-ms unresolved check-deadlines watchdog-boundary workflow-deadline dispatch-assignments begin-materials
          publish-assignment actor available-actor?)
  (import (mes factory unit-runtime) (mes factory constraints) (mes factory transport) (chezscheme) (mes factory mom states) (mes factory model) (mes factory inventory) (mes factory flow)
          (mes factory assurance-state) (only (mes factory selection) selection-current?) (only (mes factory organization) current-certificate))

  ;; Identity here is a domain assertion. Transport authentication belongs
  ;; to the site gateway. A technician cannot work on two assets at once.
  (define (available-actor? f s p skill)
    (define id (get p 'resource))
    (and (asset-has-pool? (asset-of f id) skill) (on-duty? f s id skill)
         (not (member id (busy-assets s)))))
  (define (actor f s employee skill)
    (define p (ops-item (factory-operations f) 'people employee))
    (define resource (get p 'resource))
    (require! (available-actor? f s p skill)
              "actor unavailable or not qualified" employee skill)
    resource)

  ;; Windows are half-open. Consecutive 24-hour windows are one continuous shift.
  (define (regular-start a t)
    (apply (lambda (period start span)
             (let ([phase (mod t period)])
               (cond [(< phase start) (+ t (- start phase))]
                     [(< phase (+ start span)) t]
                     [else (+ t (- period phase) start)])))
           (asset-calendar a)))
  (define (regular-end a t)
    (apply (lambda (period start span)
             (if (= period span) #f (+ (- t (mod t period)) start span)))
           (asset-calendar a)))
  ;; A calendar override affects just one resource. Consecutive open
  ;; intervals form a single shift, even across the regular end of day.
  ;; Personnel certificates and live outages still take precedence.
  (define (available-at a t)
    (let loop ([t t] [windows (asset-overrides a)])
      (cond [(null? windows) (regular-start a t)]
            [(<= (cadar windows) t) (loop t (cdr windows))]
            [else
             (let ([at (regular-start a t)] [w (car windows)])
               (cond [(< at (car w)) at]
                     [(equal? (caddr w) "open") (max t (car w))]
                     [else (loop (cadr w) (cdr windows))]))])))
  (define (shift-end a t)
    (let loop ([t t] [windows (asset-overrides a)])
      (cond [(and (pair? windows) (<= (cadar windows) t)) (loop t (cdr windows))]
            [(and (pair? windows) (<= (caar windows) t))
             (if (equal? "open" (caddar windows)) (loop (cadar windows) (cdr windows)) t)]
            [(> (regular-start a t) t) t]
            [else
             (let ([end (regular-end a t)])
               (if (or (null? windows) (and end (< end (caar windows)))) end
                   (loop (caar windows) windows)))])))
  (define (run-by-token s token)
    (find (lambda (r) (eqv? token (get r 'token))) (get s 'runs)))
  ;; A carrier can leave a station while the station is still cleaning
  ;; or servicing the previous load. Ownership ends on the actual signal.
  (define (pending-releases s)
    (filter (lambda (p)
              (and (eq? (get (cdr p) 'kind) 'work)
                   (not (run-by-token s (get (cdr p) 'owner)))))
            (get (get s 'activity) 'holds)))
  (define (busy-assets s)
    (append (map car (pending-releases s))
            (map (lambda (kv) (get (cdr kv) 'vehicle)) (get (get s 'activity) 'moves))
            (map (lambda (r) (get r 'resource))
                 (filter (lambda (r) (eq? (get r 'phase) 'working)) (get s 'repairs)))
            (apply append (map (lambda (run) (get run 'assets)) (get s 'runs)))))
  (define (earliest times)
    (let ([xs (filter number? times)]) (and (pair? xs) (apply min xs))))
  ;; An active qualification and an open shift have to overlap. An expired
  ;; certificate with no successor must not keep scheduling phantom shifts.
  (define (next-available f a t . pool)
    (let ([certificates (and (factory-operational? f) (apply asset-certificates a pool))])
      (if (not certificates) (available-at a t)
          (earliest
            (map (lambda (c)
                   (let ([at (available-at a (max t (get c 'validFrom)))])
                     (and (< at (get c 'validUntil)) at)))
                 certificates)))))
  (define (credential-end f a t . pool)
    (let ([c (and (factory-operational? f) (current-certificate (apply asset-certificates a pool) t))])
      (and c (get c 'validUntil))))
  ;; Instantaneous decisions require a qualified, on-shift actor. Work
  ;; assignments additionally check exclusive occupancy of the resource.
  (define (on-duty? f s id . pool)
    (let ([t (get s 'time)])
      (and (not (assoc id (get s 'offline))) (eqv? t (apply next-available f (asset-of f id) t pool)))))
  (define (crew-boundary f crew t . required)
    (let* ([shift (earliest (map (lambda (a) (shift-end a t)) crew))]
           [expiry (earliest (map (lambda (a pool) (credential-end f a t pool))
                                  crew (if (pair? required) (car required) (map asset-pool crew))))]
           [end (earliest (list shift expiry))])
      (cons end (if (and expiry (eqv? end expiry)) "qualification" "shift"))))
  ;; The live clock has no simulated completion event. Even an overdue
  ;; handshake, inspection or maintenance shift must still wake the site.
  (define (workflow-deadline w)
    (and (equal? (get w 'state) "open")
         (let* ([step (list-ref (get w 'stages) (- (get w 'position) 1))] [ds (get step 'deadlines)])
           (and (pair? ds) (+ (get w 'entered_ms) (get (car ds) 'delay))))))
  (define (watchdog-boundary f s)
    (earliest (append (assurance-deadlines f s) (list (next-boundary f s) (next-expiry (get s 'stock)))
                      (map (lambda (r) (get r 'boundary)) (get s 'runs))
                      (map (lambda (r) (and (eq? (get r 'phase) 'working) (get r 'boundary)))
                           (get s 'repairs)))))
  (define (next-boundary f s)
    ;; A crew change may precede the next equipment callback.
    (let ([t (get s 'time)])
      (earliest
        ;; A measured inspection waits for an external result. Do not drive
        ;; an otherwise idle simulation all the way to certificate expiry.
        ;; Any subsequent command (including tick) still checks the boundary.
        (append (list (next-wait s)) (map (lambda (r) (get r 'deadline)) (get s 'runs))
                (map (lambda (w) (let ([at (workflow-deadline w)]) (and at (> at t) at))) (get s 'workflows))
                (map (lambda (r)
                       (and (not (get r 'external)) (not (equal? "inspecting" (get r 'state))) (get r 'boundary)
                            (or (not (get r 'control)) (<= (get r 'boundary) (get r 'finish)))
                            (get r 'boundary))) (get s 'runs))
                (map (lambda (x)
                       (and (member (get x 'reason) '("shift" "qualification"))
                            (earliest (map (lambda (a)
                              (let ([at (next-available f a t (get x 'detail))]) (and at (> at t) at)))
                              (filter (lambda (a) (let ([op (op-of f x)])
                                                    (and (asset-eligible? op a (get x 'detail))
                                                         (not (assoc (asset-id a) (get s 'offline))))))
                                      (assets f))))))
                     (get s 'lots))))))

  (define role-order '("machine" "skill" "fixture" "tool"))
  ;; The four primary positions are stable. Extras follow in role order.
  ;; Decode back into the exact declared slot order, including repeated pools.
  (define (dispatch-assignments f e)
    (define recipe (recipe-of f (list-ref e 10)))
    (define op (find (lambda (o) (equal? (operation-name o) (cadddr e))) (recipe-ops recipe)))
    (define pools (operation-needs op))
    (define roles (map (lambda (p) (pool-kind f p)) pools))
    (define groups
      (let loop ([ks role-order] [indexes '(4 7 8 9)] [extra (list-tail e 11)] [out '()])
        (if (null? ks)
            (begin (require! (null? extra) "unexpected dispatch resources") out)
            (let* ([k (car ks)] [n (length (filter (lambda (r) (equal? k r)) roles))]
                   [primary (list-ref e (car indexes))] [m (max 0 (- n 1))])
              (require! (and (eq? (zero? n) (equal? "" primary)) (>= (length extra) m))
                        "wrong resource multiplicity" k)
              (loop (cdr ks) (cdr indexes) (list-tail extra m)
                    (cons (cons k (cons primary (list-head extra m))) out))))))
    (let loop ([pools pools] [roles roles] [groups groups] [out '()])
      (if (null? pools) (reverse out)
          (let* ([k (car roles)] [g (assoc k groups)] [id (cadr g)])
            (require! (and (not (assoc id out)) (equal? (asset-kind (asset-of f id)) k))
                      "repeated or invalid dispatch resource" id)
            (loop (cdr pools) (cdr roles) (cons (cons k (cddr g)) (remq g groups))
                  (cons (cons id (car pools)) out))))))

  ;; Prefer a free candidate, then seek an augmenting path. Greedy choice
  ;; alone can strand a dual-qualified worker in the only slot a peer can do.
  (define (select-assets f s op target)
    (define busy (busy-assets s))
    (define (last-used a)
      (let ([p (assoc (asset-id a) (get s 'last-used))]) (if p (cdr p) 0)))
    (define t (get s 'time))
    (define needs (operation-needs op))
    (define assignments (make-vector (length needs) #f))
    (define slots (make-vector (length needs) '()))
    (define taken (make-hashtable string-hash string=?))
    ;; A worker already selected for an earlier slot may be the only
    ;; candidate for this one. Wake when a replacement for *either* slot
    ;; becomes eligible, even if the last pool has no upcoming shift.
    (define (next-crew-change visited pool)
      (define (consider best p)
        (fold-left
          (lambda (best a)
            (let* ([id (asset-id a)]
                   [at (and (asset-eligible? op a p) (not (member id busy))
                            (not (assoc id (get s 'offline))) (next-available f a t p))])
              (if (and at (> at t) (or (not best) (< at (car best))))
                  (list at (if (and (factory-operational? f) (not (credential-end f a t p)))
                               "qualification" "shift") p)
                  best)))
          best (assets f)))
      (let* ([related (map (lambda (id) (list-ref needs (hashtable-ref taken id #f)))
                           (sort string<? (vector->list (hashtable-keys visited))))]
             [next (and (exists (lambda (p) (not (equal? pool p))) related)
                        (fold-left consider #f (cons pool related)))])
        (and next (cons (cadr next) (caddr next)))))
    (define (fill i visited)
      (define (assign a)
        (vector-set! assignments i a)
        (hashtable-set! taken (asset-id a) i)
        #t)
      (define xs (vector-ref slots i))
      (let ([free (find (lambda (a) (not (hashtable-contains? taken (asset-id a)))) xs)])
        (if free (assign free)
            (exists (lambda (a)
                      (let ([id (asset-id a)])
                        (and (not (hashtable-contains? visited id))
                             (begin
                               (hashtable-set! visited id #t)
                               (and (fill (hashtable-ref taken id #f) visited) (assign a)))))) xs))))
    (let loop ([needs needs] [i 0] [machine? #f])
      (if (null? needs) (vector->list assignments)
          (let* ([pool (car needs)] [m? (equal? "machine" (pool-kind f pool))]
                 [group (filter (lambda (a) (and (asset-eligible? op a pool)
                                                 (or (not target) machine? (not m?)
                                                     (equal? (asset-id a) target)))) (assets f))]
                 [up (filter (lambda (a) (and (not (assoc (asset-id a) (get s 'offline)))
                                               (not (asset-issue-blocker s (asset-id a)))
                                               (not (exists (lambda (p)
                                                 (and (equal? (asset-id a) (get (ops-item (factory-operations f) 'services (get p 'service)) 'machine))
                                                      (pair? (preventive-due f s p)))) (assurance-items f 'preventivePlans))))) group)]
                 [on (filter (lambda (a) (eqv? t (next-available f a t pool))) up)]
                 [free (filter (lambda (a) (not (member (asset-id a) busy))) on)]
                 [visited (make-hashtable string-hash string=?)])
            (vector-set! slots i (sort (lambda (a b) (< (last-used a) (last-used b))) free))
            (cond [(fill i visited) (loop (cdr needs) (+ i 1) (or m? machine?))]
                  [(null? up) (cons "offline" pool)]
                  [(and (positive? (hashtable-size visited)) (next-crew-change visited pool)) => values]
                  [(and (null? on) (factory-operational? f)
                        (equal? "skill" (pool-kind f pool))
                        (not (exists (lambda (a) (credential-end f a t pool)) up)))
                   (cons "qualification" pool)]
                  [(or (null? on) (exists (lambda (a)
                           (let ([at (next-available f a t pool)]) (and at (> at t)))) up))
                   (cons "shift" pool)]
                  [else (cons "busy" pool)])))))
  ;; A communication loss does not prove the process stopped. Keep the
  ;; token and its entire crew locked until an explicit reconciliation.
  ;; Time spent executing this token, independent of the planned duration.
  ;; A delayed acknowledgement or a suspended interval contributes nothing.
  (define (remaining-ms s run)
    (if (equal? (attempt-phase run) "running") (max 1 (- (get run 'finish) (get s 'time)))
        (get run 'remaining)))
  (define (working-ms s run)
    (+ (get run 'worked-ms)
       (if (equal? (attempt-phase run) "running")
           (max 0 (- (get s 'time) (- (get run 'finish) (get run 'remaining))))
           0)))
  (define (update-run s run . attrs)
    (let* ([changed (apply put run attrs)]
           [next (if (and (equal? (get run 'state) "running")
                          (not (equal? (get changed 'state) "running")))
                     (put changed 'worked-ms (working-ms s run)) changed)])
      (put s 'runs (map (lambda (x) (if (eq? x run) next x)) (get s 'runs)))))
  (define (unresolved s run reason)
    (define phase (get run 'state))
    (define remaining (remaining-ms s run))
    (if (member phase '("unknown" "pending")) s
        (emit (update-run s run 'state (attempt-transition run 'lost) 'previous phase 'cause reason
                          'remaining remaining 'boundary #f 'deadline #f)
              'uncertain (get run 'token) reason phase remaining)))
  (define (check-deadlines s)
    (fold-left (lambda (s run)
                 (if (and (get run 'deadline) (<= (get run 'deadline) (get s 'time)))
                     (unresolved s run "timeout") s))
               s (get s 'runs)))
  (define (visit-id run id)
    (if (assq 'visit run) (get run 'visit) (format "~a/~a" (get run 'token) id)))
  (define (open-visits f s run)
    (define reserved
      (if (get run 'tracked)
          (fold-left (lambda (s asset) (record-activity s 'resource-claimed asset (get run 'token)))
                     s (get run 'assets)) s))
    (if (equal? "dispatched" (get run 'state)) reserved (admit-visits f reserved run)))
  (define (admit-visits f s run)
    (define token (get run 'token))
    (define (start-one s id)
      (let* ([lot (lot-of s id)] [op (op-of f lot)])
        (record-activity s 'visit-opened (visit-id run id) id (get lot 'recipe) (operation-name op)
                         (get run 'machine) token (if (equal? "unit" (operation-visit op)) (get lot 'qty) 0))))
    (let ([s (mark-start f s run)])
      (if (and (get run 'tracked)
               (not (assoc (visit-id run (car (get run 'members))) (get (get s 'activity) 'visits))))
          (fold-left start-one s (get run 'members)) s)))
  (define (close-visits s run outcome)
    (define token (get run 'token))
    (define (close-one s id)
      (let* ([key (visit-id run id)] [x (assoc key (get (get s 'activity) 'visits))])
        (require! (or x (equal? outcome "interrupted")) "工序尚未开工" token)
        (if x (record-activity s 'visit-closed key id (get (cdr x) 'step) (get run 'machine) token outcome) s)))
    (define keep? (and (equal? outcome "done") (get run 'signal) (get run 'independent)))
    (when (get run 'assured)
      (let* ([old (find (lambda (r) (= token (get r 'token))) (get s 'asset-usage))]
             [r (row 'token token 'machine (get run 'machine) 'runtime (working-ms s run)
                     'cycles (if (equal? outcome "done") 1 0))])
        (set! s (emit (put s 'asset-usage (cons r (if old (remq old (get s 'asset-usage)) (get s 'asset-usage))))
                      'asset-usage-recorded token (get r 'machine) (get r 'runtime) (get r 'cycles)))))
    (when (equal? outcome "done")
      (require! (or keep? (not (get run 'signal))) "尚未收到设备释放信号" token))
    (if (and (assq 'tracked run) (get run 'tracked))
        (fold-left (lambda (s asset) (record-activity s 'resource-released asset token))
                   (fold-left close-one (if keep? (emit s 'release-pending token (get run 'machine)) s)
                              (get run 'members))
                   (if keep? (remove (get run 'machine) (get run 'assets)) (get run 'assets))) s))
  (define (release-machine f s token asset ref)
    (define r (run-by-token s token))
    (define pending (assoc asset (pending-releases s)))
    (if (and pending (eqv? token (get (cdr pending) 'owner)))
        (record-activity (emit s 'release-confirmed token asset ref) 'resource-released asset token)
        (release-active f s r token asset ref)))
  (define (release-active f s r token asset ref)
    (require! (and r (equal? (get r 'state) "running") (assq 'signal r) (get r 'signal) (equal? asset (get r 'machine))) "设备释放信号不匹配" token asset)
    (let* ([ids (remove asset (get r 'assets))]
           [pools (map cdr (filter (lambda (p) (not (equal? asset (car p))))
                                   (map cons (get r 'assets) (get r 'pools))))]
           [boundary (crew-boundary f (map (lambda (id) (asset-of f id)) ids) (get s 'time) pools)]
           [next (update-run s r 'assets ids 'pools pools 'signal #f
                             'boundary (car boundary) 'boundary-reason (cdr boundary))])
      (record-activity (emit next 'release-confirmed token asset ref) 'resource-released asset token)))
  (define (pause s run when-ms reason)
    (define token (get run 'token))
    (define remaining (max 1 (- (get run 'finish) when-ms)))
    (fold-left
      (lambda (s id)
        (let ([lot (lot-of s id)])
          (change s 'lots (put lot 'phase 'waiting 'remaining remaining 'group (get run 'members) 'reason ""))))
      (emit (put (close-visits s run "interrupted") 'runs (remq run (get s 'runs))) 'interrupted token reason remaining)
      (get run 'members)))
  (define (change-shift s)
    (fold-left
      (lambda (s r)
        (let ([end (get r 'boundary)])
          (if (and end (<= end (get s 'time)))
              (if (and (get r 'control)
                       (or (not (equal? (get r 'state) "running"))
                           (equal? "confirmed" (get (get (get r 'control) 'strategy) 'mode))))
                  (unresolved s r (get r 'boundary-reason)) (pause s r end (get r 'boundary-reason))) s)))
      s (get s 'runs)))
  (define (stop-asset f s id kind)
    (let ([a (asset-of f id)])
      (require! (and (not (assoc id (get s 'offline)))
                     (if (eq? kind 'absent) (equal? "skill" (asset-kind a))
                         (equal? "machine" (asset-kind a)))) "invalid outage" id)
      (fold-left
        (lambda (s r)
          (if (member id (get r 'assets))
              (if (get r 'control) (unresolved s r (symbol->string kind)) (pause s r (get s 'time) id)) s))
        (vehicle-outage (emit (put s 'offline (cons (cons id kind) (get s 'offline))) kind id) id #t)
        (get s 'runs))))
  (define (restore-asset s id)
    (let ([old (assoc id (get s 'offline))])
      (require! old "resource is not offline" id)
      (vehicle-outage (emit (put s 'offline (remq old (get s 'offline))) 'restored id (symbol->string (cdr old))) id #f)))
  ;; Nested attempts (resume, transfer, restart) share a single kit. A
  ;; delayed confirmation must never consume a second time.
  (define (begin-materials f s ids)
    (define (begin-one s id)
      (define lot (lot-of s id))
      (define o (order-of s (get lot 'order)))
      (let ([s (consume f s id (if (equal? (operation-consume-at (op-of f lot)) "dispatch") "dispatch" "begin"))])
        (if (get o 'started) s (change s 'orders (put o 'started (get s 'time))))))
    (fold-left begin-one s ids))
  ;; The engine forwards only 'dispatched to equipment. A new inspection
  ;; ticket records the same physical evidence but never commands a restart.
  (define (publish-assignment s event run crew leader op duration qty)
    (define token (get run 'token))
    (define (role name)
      (let ([a (find (lambda (a) (equal? (asset-kind a) name)) crew)])
        (if a (asset-id a) "")))
    (define usage
      (fold-left (lambda (xs id)
                   (cons (cons id token) (remp (lambda (x) (equal? (car x) id)) xs)))
                 (get s 'last-used) (get run 'assets)))
    (define extras
      (apply append (map (lambda (kind)
                           (let ([xs (filter (lambda (a) (equal? kind (asset-kind a))) crew)])
                             (if (pair? xs) (map asset-id (cdr xs)) '())))
                         role-order)))
    (assign-unit
      (apply emit (put (bind-usage s token) 'last-used usage 'runs (cons run (get s 'runs)))
             event (get leader 'id) token (operation-name op) (get run 'machine) duration qty
             (get run 'worker) (role "fixture") (role "tool") (get leader 'recipe) extras)
      leader op token (get run 'machine)))
  (define (bound-timing s lot)
    (let ([timings (get (order-of s (get lot 'order)) 'timings)])
      (list-ref (cdr (assoc (get lot 'recipe) timings)) (get lot 'index))))
  ;; A group shares one process cycle, never inventory ownership. Build a
  ;; speculative issue plan in persistent state. Discard it below minimum.
  (define (crew-allowed? s lot op crew)
    (let ([pinned (inherited-machine lot op)])
      (and (not (blocked-edge lot op (get s 'time)))
           (or (not pinned) (equal? pinned (asset-id (find (lambda (a) (equal? "machine" (asset-kind a))) crew)))))))
  (define (batch-load f s leader op crew)
    (define batch (operation-batch op))
    (define group (get leader 'group))
    (define owner (order-of s (get leader 'order)))
    (define (unit x) (part-unit (product f (get x 'sku))))
    (define (eligible? x)
      (let ([other (op-of f x)] [kit (get x 'picked)] [order (order-of s (get x 'order))])
        (and (eq? (get x 'phase) 'waiting) (equal? group (get x 'group))
             (equal? (get leader 'remaining) (get x 'remaining))
             (equal? (get owner 'version) (get order 'version))
             (equal? (get owner 'release) (get order 'release))
             (not (member (get x 'order) (get s 'holds)))
             (not (member (get x 'id) (get s 'recalls))) (gate-open? s x)
             (choice-ready? other x)
             (or (not (pair? kit))
                 (for-all (lambda (b) (and (not (member (get b 'lot) (get s 'recalls)))
                                           (not (expired? b (get s 'time))))) kit))
             (not (pending-lane f x other))
             (equal? (operation-release op) (operation-release other))
             (equal? (operation-visit op) (operation-visit other))
             (equal? batch (operation-batch other))
             (equal? (operation-control op) (operation-control other))
             (equal? (operation-consume-at op) (operation-consume-at other))
             (crew-allowed? s x other crew)
             (= (operation-capacity op) (operation-capacity other))
             (equal? (unit leader) (unit x))
             (equal? (bound-timing s leader) (bound-timing s x))
             (equal? (operation-needs op) (operation-needs other))
             (or (not (get x 'target))
                 (equal? (get x 'target) (asset-id (find (lambda (a) (equal? "machine" (asset-kind a))) crew))))
             (for-all (lambda (a pool) (asset-eligible? other a pool)) crew (operation-needs op)))))
    (define candidates
      (if group (map (lambda (id) (lot-of s id)) group)
          (cons leader (reverse (remq leader (get s 'lots))))))
    (let loop ([xs candidates] [next s] [members '()] [load 0])
      (cond
        [(null? xs)
         (and (>= load (cadr batch)) (or (not group) (= (length group) (length members)))
              (cons next (reverse members)))]
        [else
         (let* ([x (car xs)] [qty (+ load (get x 'qty))])
           (if (and (<= qty (operation-capacity op)) (eligible? x)
                    (or (get x 'picked)
                        (null? (kit-shortages f (get next 'stock) (operation-product f x)
                                              (get x 'qty) (get x 'order)))))
               (loop (cdr xs) (if (get x 'picked) next (stage f next (get x 'id))) (cons x members) qty)
               (loop (cdr xs) next members load)))])))
  ;; Bind an observed visit to an already busy machine. An attachment
  ;; gets a report token, but never sends a start command to that machine.
  (define (attach-running f s id visit machine remaining)
    (define lot (lot-of s id))
    (define op (op-of f lot))
    (define crew (select-assets f s op machine))
    (require! (and (string? visit) (not (equal? visit "-"))
                   (fixnum? remaining) (positive? remaining) (<= remaining 9007199254740991)
                   (equal? "run" (operation-kind op)) (not (operation-batch op))
                   (not (operation-choice-policy op)) (pair? crew) (null? (cdr crew))
                   (not (string? (car crew))) (equal? (asset-id (car crew)) machine)
                   (equal? (asset-kind (car crew)) "machine"))
              "expected an active single-machine operation with a free compatible asset" id machine)
    (let* ([record (emit s 'wip-running id visit machine remaining)]
           [item (put lot 'remaining remaining)])
      (start f record (list item) op crew visit)))
  ;; A physical binding is a capability, not a protocol for every route.
  ;; A bound fixed cell may also use the single-unit signal protocol.
  (define (device-dispatch? s op machine)
    (and (assoc machine (get s 'devices))
         (or (operation-device op)
             (and (equal? (operation-release op) "signal") (equal? (operation-visit op) "unit")
                  (= (operation-capacity op) 1) (not (operation-batch op))
                  (operation-control op) (equal? "confirmed" (get (get (operation-control op) 'strategy) 'mode)))) #t))
  (define (start f s lots op crew . observed)
    (define leader (car lots))
    (define ids (map (lambda (x) (get x 'id)) lots))
    (define qty (count-qty lots))
    (define timing (bound-timing s leader))
    (define batch (operation-batch op))
    (define duration
      (or (get leader 'remaining)
          (+ (car timing) (* (cdr timing) (if (or batch (equal? (operation-kind op) "heat")) 1 qty)))))
    (define t (get s 'time))
    (define boundary (crew-boundary f crew t (operation-needs op)))
    (define control (operation-control op))
    (define strategy (and control (get control 'strategy)))
    (define confirm? (and strategy (equal? "confirmed" (get strategy 'mode))))
    (define end (car boundary))
    (define (role name)
      (let ([a (find (lambda (a) (equal? (asset-kind a) name)) crew)])
        (if a (asset-id a) "")))
    (define (begin-lot s id)
      (let* ([s (cond [(not confirm?) (begin-materials f s (list id))]
                      [(equal? (operation-consume-at op) "dispatch") (consume f s id)]
                      [(get (lot-of s id) 'picked) s]
                      [else (stage f s id)])]
             [lot (lot-of s id)])
          (change s 'lots (put (unload lot) 'phase 'running 'reason "" 'remaining #f 'group #f 'target #f))))
    (define next (fold-left begin-lot (enter-unit s leader op) ids))
    (define token (+ 1 (get next 'seq)))
    (define device? (device-dispatch? s op (role "machine")))
    (define run (row 'tracked (or (operation-visit op) (operation-release op))
                     'assured (and (assurance-policy f) #t)
                     'instructions (work-instructions f (get leader 'recipe) (operation-name op))
                     'device_controlled device? 'awaiting_start device?
                     'signal (and (member (operation-release op) '("signal" "independent")) #t)
                     'independent (equal? "independent" (operation-release op))
                     'token token 'members ids 'assets (map asset-id crew) 'pools (operation-needs op) 'start t
                     'finish (+ t duration) 'machine (role "machine") 'worker (role "skill")
                     'control control 'state (if confirm? "dispatched" "running")
                     'remaining duration 'worked-ms 0 'cause "" 'previous "" 'epoch 0
                     'deadline (and confirm? (+ t (get strategy 'timeout)))
                     'external (and (not control) (pair? (operation-specifications f
                                         (get leader 'recipe) (operation-name op))))
                     'boundary-reason (cdr boundary)
                     'boundary (and end (or (factory-operational? f) (< end (+ t duration))) end)))
    (define attached? (pair? observed))
    (define issued
      (publish-assignment next (if attached? 'attached 'dispatched)
                          (if attached? (put run 'visit (car observed)) run) crew leader op duration qty))
    (require! (<= qty (operation-capacity op)) "overloaded process")
    (let* ([issued (if (and (not attached?) (get leader 'remaining)) (emit issued 'resumed token duration) issued)]
           [issued (if batch (emit issued 'batch-started token (car batch) qty (length ids)) issued)])
      (open-visits f
        (if (or batch (pair? (cdr lots)))
          (fold-left (lambda (s x)
                       (if batch
                           (emit s 'loaded token (get x 'id) (get x 'qty)
                                 (get x 'order) (get x 'recipe) (operation-name (op-of f x)))
                           (emit s 'loaded token (get x 'id) (get x 'qty)))) issued lots)
          issued) (run-by-token issued token))))
  (define (attempt f s lot)
    (define op (op-of f lot))
    (define (wait reason detail)
      (let ([id (get lot 'id)])
        (if (and (equal? reason (get lot 'reason)) (equal? detail (get lot 'detail))) s
            (emit (change s 'lots (put lot 'reason reason 'detail detail)) 'waiting id reason detail))))
    (define pinned (inherited-machine lot op))
    (define (allocate)
      (let ([crew (select-assets f s op (or pinned (get lot 'target)))])
        (cond
          [(and (pair? crew) (string? (car crew))) (wait (car crew) (cdr crew))]
          [(operation-batch op)
           (let ([plan (batch-load f s lot op crew)])
             (if plan (start f (car plan) (cdr plan) (op-of f (cadr plan)) crew) (wait "load" (car (operation-batch op)))))]
          [else
           (let* ([eligible? (lambda (x) (crew-allowed? s x op crew))]
                  [lots (if (equal? "heat" (operation-kind op)) (heat-load f s lot eligible?) (list lot))])
             (if (or (null? lots) (not (for-all eligible? lots)))
                 (wait "load" (operation-name op)) (start f s lots op crew)))])))
    (cond
      [(lot-issue-blocker s lot #t) => (lambda (q) (wait "quality-review" (get q 'id)))]
      [(and (assq 'rework-review lot) (get lot 'rework-review)) (wait "rework-review" (get lot 'id))]
      [(exists (lambda (x) (and (equal? (get x 'wip) (get lot 'id))
                                (equal? (get x 'state) "reserved"))) (get s 'rework-inputs))
       (wait "rework-delivery" (get lot 'id))]
      [(member (get lot 'order) (get s 'holds)) (wait "hold" (get lot 'order))]
      [(exists (lambda (id) (member id (get s 'recalls)))
               (or (get lot 'group) (list (get lot 'id)))) (wait "quarantine" (get lot 'id))]
      [(and (operation-control op) (get (operation-control op) 'standard)
            (let ([gauge (get (get (operation-control op) 'standard) 'gauge)])
              (and (not (gauge-current? f s gauge)) gauge)))
       => (lambda (gauge) (wait "calibration" gauge))]
      [(not (gate-open? s lot)) (wait "first" (get lot 'sku))]
      [(unit-full? s lot op) => (lambda (instance) (wait "unit-capacity" instance))]
      [(blocked-edge lot op (get s 'time)) => (lambda (e) (wait "wait-limit" (get e 'source)))]
      [(and pinned (or (and (get lot 'target) (not (equal? pinned (get lot 'target))))
                       (let ([lane (pending-lane f lot op)]) (and lane (not (equal? pinned (get lane 'to)))))))
       (wait "dedication" pinned)]
      [(pending-lane f lot op)
       => (lambda (lane)
            (let* ([pool (get lane 'carrier)]
                   [vehicle (and pool (find (lambda (a)
                       (and (asset-has-pool? a pool) (on-duty? f s (asset-id a) pool)
                            (not (member (asset-id a) (busy-assets s))))) (assets f)))])
              (if (and pool (not vehicle)) (wait "carrier" pool)
                  (depart s lot lane (and vehicle (asset-id vehicle)) wait))))]
      [(not (choice-ready? op lot)) (wait "choice" (operation-choice-policy op))]
      [(and (operation-kit op) (assq 'returning lot)) (wait "returning" (get (operation-kit op) 'point))]
      [(pair? (get lot 'picked))
       (let ([held (find (lambda (b) (member (get b 'lot) (get s 'recalls))) (get lot 'picked))]
             [expired (find (lambda (b) (expired? b (get s 'time))) (get lot 'picked))])
         (cond [held (wait "quarantine" (get held 'lot))]
               [expired (wait "expired" (get expired 'lot))]
               [(and (operation-selection op) (not (selection-current? f s lot op)))
                (wait "selection-stale" (get (car (get lot 'picked)) 'selection))]
               [(and (operation-kit op) (exists (lambda (b) (not (assq 'delivery b))) (get lot 'picked)))
                (wait "delivery" (get (operation-kit op) 'point))]
               [else (allocate)]))]
      [(get lot 'picked) (allocate)]
      [else
       (let ([missing (kit-shortages f (get s 'stock) (operation-product f lot)
                                     (get lot 'qty) (get lot 'order))])
         (cond [(pair? missing) (wait "material" (caar missing))]
               [(operation-selection op) => (lambda (spec) (wait "selection" (get spec 'id)))]
               [(and (operation-kit op) (pair? (part-bom (operation-product f lot))))
                (wait "prepare" (get (operation-kit op) 'point))]
               [else (allocate)]))]))
  (define (dispatch f state)
    (define s (split-for-capacity f state))
    (define (priority lot) (get (order-of s (get lot 'order)) 'priority))
    (define (before a b)
      (if (= (priority a) (priority b)) (< (get a 'ready) (get b 'ready))
          (> (priority a) (priority b))))
    (define (assign state x)
      (let ([lot (lot-of state (get x 'id))])
        (if (eq? 'waiting (get lot 'phase)) (attempt f state lot) state)))
    (define (ordered state test) (sort before (filter test (get state 'lots))))
    (let ([after (fold-left assign s (ordered s (lambda (x) (eq? (get x 'phase) 'waiting))))])
      ;; A later dispatch in this same command may have freed a slot.
      (fold-left assign after (ordered after (lambda (x) (equal? (get x 'reason) "buffer")))))))
