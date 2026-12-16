(library (mes factory resources)
  (export dispatch stop-asset restore-asset change-shift next-boundary run-by-token
          pause busy-assets available-at shift-end)
  (import (chezscheme) (mes factory model) (mes factory inventory) (mes factory flow))

  ;; Windows are half-open. Consecutive 24-hour windows are one continuous shift.
  (define (available-at a t)
    (apply (lambda (period start span)
             (let ([phase (mod t period)])
               (cond [(< phase start) (+ t (- start phase))]
                     [(< phase (+ start span)) t]
                     [else (+ t (- period phase) start)])))
           (asset-calendar a)))
  (define (shift-end a t)
    (apply (lambda (period start span)
             (if (= period span) #f (+ (- t (mod t period)) start span)))
           (asset-calendar a)))
  (define (run-by-token s token)
    (find (lambda (r) (eqv? token (get r 'token))) (get s 'runs)))
  (define (busy-assets s)
    (apply append (map (lambda (run) (get run 'assets)) (get s 'runs))))
  (define (earliest times)
    (let ([xs (filter number? times)]) (and (pair? xs) (apply min xs))))
  (define (next-boundary f s)
    ;; A crew change may precede the next equipment callback.
    (let ([t (get s 'time)])
      (earliest
        (append (map (lambda (r) (get r 'boundary)) (get s 'runs))
                (map (lambda (x)
                       (and (equal? "shift" (get x 'reason))
                            (earliest (map (lambda (a)
                              (let ([at (available-at a t)]) (and (> at t) at)))
                              (filter (lambda (a) (member (asset-pool a) (operation-needs (op-of f x))))
                                      (assets f))))))
                     (get s 'lots))))))

  ;; Choose an entire tuple before issuing any kit or taking a resource.
  ;; Capability pools have disjoint physical members. Prefer the least recently assigned asset,
  ;; then declaration order. Waiting for one tuple cannot stall another.
  (define (select-assets f s op)
    (define busy (busy-assets s))
    (define (last-used a)
      (let ([p (assoc (asset-id a) (get s 'last-used))]) (if p (cdr p) 0)))
    (define t (get s 'time))
    (let loop ([needs (operation-needs op)] [out '()])
      (if (null? needs) (reverse out)
          (let* ([pool (car needs)]
                 [group (filter (lambda (a) (equal? pool (asset-pool a))) (assets f))]
                 [up (filter (lambda (a) (not (assoc (asset-id a) (get s 'offline)))) group)]
                 [on (filter (lambda (a) (= t (available-at a t))) up)]
                 [free (find (lambda (a) (not (member (asset-id a) busy)))
                             (sort (lambda (a b) (< (last-used a) (last-used b))) on))])
            (cond [free (loop (cdr needs) (cons free out))]
                  [(null? up) (cons "offline" pool)]
                  [(null? on) (cons "shift" pool)]
                  [else (cons "busy" pool)])))))
  (define (pause s run when-ms reason)
    (define token (get run 'token))
    (define remaining (max 1 (- (get run 'finish) when-ms)))
    (fold-left
      (lambda (s id)
        (let ([lot (lot-of s id)])
          (change s 'lots (put lot 'phase 'waiting 'remaining remaining 'group (get run 'members) 'reason ""))))
      (emit (put s 'runs (remq run (get s 'runs))) 'interrupted token reason remaining)
      (get run 'members)))
  (define (change-shift s)
    (fold-left
      (lambda (s r)
        (let ([end (get r 'boundary)])
          (if (and end (<= end (get s 'time))) (pause s r end "shift") s)))
      s (get s 'runs)))
  (define (stop-asset f s id kind)
    (let ([a (asset-of f id)])
      (require! (and (not (assoc id (get s 'offline)))
                     (if (eq? kind 'absent) (equal? "skill" (asset-kind a))
                         (equal? "machine" (asset-kind a)))) "invalid outage" id)
      (fold-left
        (lambda (s r)
          (if (member id (get r 'assets)) (pause s r (get s 'time) id) s))
        (emit (put s 'offline (cons (cons id kind) (get s 'offline))) kind id)
        (get s 'runs))))
  (define (restore-asset s id)
    (let ([old (assoc id (get s 'offline))])
      (require! old "resource is not offline" id)
      (emit (put s 'offline (remq old (get s 'offline))) 'restored id (symbol->string (cdr old)))))
  (define (start f s lots op crew)
    (define leader (car lots))
    (define ids (map (lambda (x) (get x 'id)) lots))
    (define qty (count-qty lots))
    (define duration
      (or (get leader 'remaining)
          (+ (operation-setup op)
             (* (operation-cycle op) (if (equal? (operation-kind op) "heat") 1 qty)))))
    (define t (get s 'time))
    (define end (earliest (map (lambda (a) (shift-end a t)) crew)))
    (define (role name)
      (let ([a (find (lambda (a) (equal? (asset-kind a) name)) crew)])
        (if a (asset-id a) "")))
    (define (begin-lot s id)
      (let* ([s (consume f s id)] [lot (lot-of s id)])
        (change s 'lots (put lot 'phase 'running 'reason "" 'remaining #f 'group #f))))
    (define next (fold-left begin-lot s ids))
    (define token (+ 1 (get next 'seq)))
    (define run (row 'token token 'members ids 'assets (map asset-id crew) 'start t
                     'finish (+ t duration) 'boundary (and end (< end (+ t duration)) end)))
    (define usage
      (fold-left (lambda (xs id)
                   (cons (cons id token) (remp (lambda (x) (equal? (car x) id)) xs)))
                 (get s 'last-used) (get run 'assets)))
    (define issued
      (emit (put next 'last-used usage 'runs (cons run (get next 'runs)))
            'dispatched (car ids) token (operation-name op) (role "machine") duration qty
            (role "skill") (role "fixture") (role "tool") (get leader 'recipe)))
    (require! (<= qty (operation-capacity op)) "overloaded process")
    (let ([issued (if (get leader 'remaining) (emit issued 'resumed token duration) issued)])
      (if (pair? (cdr lots))
          (fold-left (lambda (s x) (emit s 'loaded token (get x 'id) (get x 'qty))) issued lots)
          issued)))
  (define (attempt f s lot)
    (define op (op-of f lot))
    (define (wait reason detail)
      (let ([id (get lot 'id)])
        (if (and (equal? reason (get lot 'reason)) (equal? detail (get lot 'detail))) s
            (emit (change s 'lots (put lot 'reason reason 'detail detail)) 'waiting id reason detail))))
    (define (allocate)
      (let ([crew (select-assets f s op)])
        (if (string? (car crew)) (wait (car crew) (cdr crew))
            (let ([lots (if (equal? "heat" (operation-kind op))
                            (heat-load f s lot) (list lot))])
              (if (null? lots) (wait "load" (operation-name op)) (start f s lots op crew))))))
    (cond
      [(exists (lambda (id) (member id (get s 'recalls)))
               (or (get lot 'group) (list (get lot 'id)))) (wait "quarantine" (get lot 'id))]
      [(not (gate-open? s lot)) (wait "first" (get lot 'sku))]
      [(pair? (get lot 'picked))
       (let ([held (find (lambda (b) (member (get b 'lot) (get s 'recalls))) (get lot 'picked))])
         (if held (wait "quarantine" (get held 'lot)) (allocate)))]
      [(get lot 'picked) (allocate)]
      [else
       (let ([missing (kit-shortages f (get s 'stock) (product f (get lot 'sku))
                                     (get lot 'qty) (get lot 'order))])
         (if (pair? missing) (wait "material" (caar missing)) (allocate)))]))
  (define (dispatch f s)
    (define (priority lot) (get (order-of s (get lot 'order)) 'priority))
    (define (before a b)
      (if (= (priority a) (priority b)) (< (get a 'ready) (get b 'ready))
          (> (priority a) (priority b))))
    (fold-left
      (lambda (state x)
        (let ([lot (lot-of state (get x 'id))])
          (if (eq? 'waiting (get lot 'phase)) (attempt f state lot) state)))
      s (sort before (filter (lambda (x) (eq? (get x 'phase) 'waiting)) (get s 'lots))))))
