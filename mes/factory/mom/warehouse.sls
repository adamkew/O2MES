(library (mes factory mom warehouse)
  (export physical-lots material-gaps supply-command scan-material move-stock count-stock reconcile location-of count-discrepancies)
  (import (chezscheme) (mes factory model) (mes factory flow) (mes factory resources)
          (mes factory inventory) (only (mes factory pieces) available-uid?) (only (mes factory evidence) register-evidence)
          (only (mes metamodel) valid-id?))

  ;; A prepared slice is not a delivery or consumption. The latest
  ;; independent receipt is a compare-and-set key for that source only.
  (define (kit-command f s verb id step employee ref . fields)
    (define lot (lot-of s id))
    (define op (op-of f lot))
    (define policy (operation-kit op))
    (define kit (get lot 'picked))
    (define job (get lot 'order))
    (define (note s kind b prior reason)
      (emit s 'kit-movement id job (get lot 'recipe) step (get policy 'id) kind (get policy 'point)
            (get b 'lot) (get b 'sku) (get b 'qty) employee ref prior reason))
    (define (reason! text)
      (require! (and (valid-id? text) (not (equal? text "-"))) "退换批必须登记原因"))
    (define (replace b next)
      (map (lambda (x) (if (eq? x b) next x)) kit))
    (require! (and policy (equal? step (operation-name op)) (eq? 'waiting (get lot 'phase))
                   (not (member id (get s 'recalls)))
                   (or (eq? verb 'return-input) (not (assq 'returning lot))))
              "仅能办理本站待派工的配送任务，撤回与隔离须先核实" id)
    (actor f s employee (get (factory-operations f) 'warehouse))
    (let ([s (register-evidence s ref)])
      (case verb
        [(prepare-kit)
         (require! (and (null? fields) (equal? "prepare" (get lot 'reason)) (gate-open? s lot))
                   "工序尚未允许备料" id)
         (let* ([next (stage f s id)] [picked (lot-of next id)]
                [slices (map (lambda (b) (put b 'ticket ref)) (get picked 'picked))])
           (require! (pair? slices) "没有待备物料")
           (fold-left (lambda (s b) (note s "prepared" b "-" "-"))
                      (change next 'lots (put picked 'picked slices)) slices))]
        [else
         (require! (= (length fields) (if (eq? verb 'exchange-input) 5 4)) "配送需要上一凭据、来源、实点数量及交接点或原因")
         (let* ([prior (car fields)] [source (cadr fields)] [qty (caddr fields)] [value (cadddr fields)]
                [b (and (pair? kit) (find (lambda (x) (equal? source (get x 'lot))) kit))])
           (require! (and b (assq 'ticket b) (eqv? qty (get b 'qty))
                          (equal? prior (get b (if (assq 'delivery b) 'delivery 'ticket))))
                     "配送来源、剩余实点数量或上一凭据不一致" source)
           (case verb
             [(deliver-input)
              (require! (and (not (assq 'delivery b)) (equal? (get policy 'point) value)
                             (not (expired? b (get s 'time))) (not (member source (get s 'recalls)))
                             (not (member job (get s 'holds))) (gate-open? s lot))
                        "交接点不符、已送达、过期或工单暂停" source)
              (note (change s 'lots (put lot 'picked (replace b (put b 'delivery ref)))) "delivered" b prior "-")]
             [(exchange-input)
              (let ([why (list-ref fields 4)])
                (reason! why)
                (require! (and (equal? "same-sku" (get policy 'exchange))
                               (not (exists (lambda (x) (equal? value (get x 'lot))) kit)))
                          "禁止换批或新来源已占用" value)
                (let-values ([(stock slice) (replace-slice (get s 'stock) b value)])
                  (let* ([next (change (put s 'stock stock) 'lots (put lot 'picked (replace b (put slice 'ticket ref))))]
                         [out (emit next 'returned id source (get b 'sku) qty)]
                         [in (emit out 'issued id value (get slice 'sku) qty)])
                    (note (note in "exchanged-out" b prior why) "exchanged-in" slice prior why))))]
             [(return-input)
              (reason! value)
              (let* ([rest (remq b kit)]
                     [item (if (pair? rest) (put lot 'picked rest 'returning #t)
                               (put (remq (assq 'returning lot) lot) 'picked #f))]
                     [next (change (put s 'stock (restore-kit (get s 'stock) (list b))) 'lots item)])
                (note (emit next 'returned id source (get b 'sku) qty) "returned" b prior value))]))])))

  (define (supply-command f s cmd)
    (define (one proc) (apply proc (cdr cmd)))
    (when (memq (car cmd) '(issue return approve-substitute))
      (require! (and (pair? (cdr cmd)) (not (operation-kit (op-of f (lot-of s (cadr cmd))))))
                "该工序必须按配送标准逐批办理"))
    (case (car cmd)
      [(prepare-kit deliver-input return-input exchange-input)
       (require! (>= (length cmd) 5) "缺少配送批次、工序、员工或凭据")
       (apply kit-command f s cmd)]
      [(receive)
       (one (lambda (id sku n . expiry)
              (require! (not (ops-find (factory-operations f) 'incomingPlans 'part sku))
                        "该物料必须登记待检来料并独立放行")
              (require! (and (external-lot? id) (available-uid? s id)
                             (equal? "buy" (part-kind (product f sku)))) "invalid supplier receipt")
              (require! (or (null? expiry) (and (null? (cdr expiry)) (fixnum? (car expiry))
                                                (> (car expiry) (get s 'time))))
                        "批次已过期或有效期无效" id)
              (apply emit (put s 'stock (apply add-stock (get s 'stock) id sku "" n expiry))
                     'supplied id sku n expiry)))]
      [(approve-substitute)
       (one (lambda (id required source actor reason)
              (require! (and (valid-id? reason) (on-duty? f s actor)
                             (not (member actor (busy-assets s))) (not (member id (get s 'recalls))))
                        "审批人不在岗、资格失效或工件已隔离" actor)
              (stage-substitute f s id required source actor reason)))]
      [(issue) (apply stage f s (cdr cmd))]
      [(return) (apply unstage s (cdr cmd))]
      [else (error 'factory "unknown material command" (car cmd))]))

  (define (scan-material f s token id source qty actor ref)
    (define run (run-by-token s token))
    (define lot (lot-of s id))
    (define kit (get lot 'picked))
    (define slice (and (pair? kit) (find (lambda (b) (equal? source (get b 'lot))) kit)))
    (require! (and run (equal? (get run 'state) "accepted") (member id (get run 'members))
                   slice (equal? (feed-timing (op-of f lot) (get slice 'sku)) "scan")
                   (or (not (assq 'uid lot)) (not (equal? "" (lot-uid lot))))
                   (equal? actor (get run 'worker)) (on-duty? f s actor)
                   slice (not (expired? slice (get s 'time))) (eqv? qty (get slice 'qty)) (not (assq 'scan slice))
                   (not (member source (get s 'recalls))) (not (member id (get s 'recalls))))
              "scan does not match the accepted kit, quantity or worker" source)
    (let* ([verified (map (lambda (b) (if (eq? b slice) (put b 'scan ref) b)) kit)]
           [next (change (register-evidence s ref) 'lots (put lot 'picked verified))]
           [next (emit next 'material-scanned token id source qty actor ref)])
      (if (for-all (lambda (b) (or (not (equal? (feed-timing (op-of f lot) (get b 'sku)) "scan"))
                                  (assq 'scan b))) verified)
          (consume f next id "scan") next)))

  ;; Inventory movements keep the physical lot ID. Inventory outside the
  ;; issue bin is on hand but cannot be picked. Only unallocated supplier
  ;; lots can be adjusted, never product receipts or a staged issue.
  (define (location-of f b)
    (or (get b 'away) (part-bin (product f (get b 'sku)))))
  (define (count-discrepancies s)
    (filter (lambda (x) (eq? (get x 'phase) 'pending)) (get s 'counts)))
  ;; Stock is partitioned by reservation owner. Commands address a physical
  ;; lot, so both clients use one aggregate with a breakdown by owner.
  (define (staged-sources s)
    (define h (make-hashtable string-hash string=?))
    (for-each (lambda (l)
                (when (pair? (get l 'picked))
                  (for-each (lambda (b) (hashtable-set! h (get b 'lot) #t)) (get l 'picked))))
              (get s 'lots))
    (for-each (lambda (r) (when (member (get r 'state) '("reserved" "delivered"))
                           (hashtable-set! h (get r 'source) #t))) (get s 'rework-inputs))
    h)
  (define (accessible? s staged id)
    (and (not (member id (get s 'recalls))) (not (hashtable-contains? staged id))))
  (define (physical-lots f s)
    (define groups (make-hashtable string-hash string=?))
    (define staged (staged-sources s))
    (define ids '())
    (define (summary id)
      (let* ([bs (reverse (hashtable-ref groups id '()))] [b (car bs)]
             [part (product f (get b 'sku))] [qty (count-qty bs)] [bin (location-of f b)]
             [held (exists (lambda (x) (or (get x 'held) (get x 'assurance-held))) bs)]
             [ready (and (accessible? s staged id) (not held) (equal? "released" (get b 'quality)))]
             [owners (filter (lambda (x) (and (positive? (get x 'qty))
                                              (not (equal? "" (get x 'owner))))) bs)])
        (row 'lot id 'sku (get b 'sku) 'unit (part-unit part) 'bin bin 'qty qty
             'held held 'quality (get b 'quality) 'expired (expired? b (get s 'time))
             'owners (map (lambda (x) (row 'job (get x 'owner) 'qty (get x 'qty))) owners)
             'can_move (and ready (positive? qty)
                            (for-all (lambda (x) (equal? bin (location-of f x))) bs))
             'can_count (and ready (null? (cdr bs)) (equal? "" (get b 'owner))
                             (equal? "buy" (part-kind part))))))
    (for-each (lambda (b)
                (let* ([id (get b 'lot)] [old (hashtable-ref groups id '())])
                  (when (null? old) (set! ids (cons id ids)))
                  (hashtable-set! groups id (cons b old)))) (get s 'stock))
    (map summary (reverse ids)))

  ;; Demand is shared before issue. This is a live shortage, not a promise
  ;; to allocate the same free quantity to every waiting batch.
  (define (material-gaps f s)
    (fold-right
      (lambda (p xs)
        (if (equal? "buy" (part-kind p))
            (let* ([sku (part-id p)] [need (outstanding f s sku)]
                   [free (free-stock (get s 'stock) sku "")])
              (if (> need free)
                  (cons (row 'sku sku 'unit (part-unit p) 'need need 'available free 'short (- need free)) xs)
                  xs)) xs))
      '() (parts f)))
  (define (stock-lot f s id employee)
    (actor f s employee (get (factory-operations f) 'warehouse))
    (let ([bs (filter (lambda (b) (equal? id (get b 'lot))) (get s 'stock))])
      (require! (and (pair? bs) (not (exists (lambda (b) (get b 'assurance-held)) bs))
                     (equal? "released" (get (car bs) 'quality)) (accessible? s (staged-sources s) id))
                "unknown, recalled or staged lot" id)
      bs))
  (define (update-stock s bs fn)
    (put s 'stock (map (lambda (b) (if (memq b bs) (fn b) b)) (get s 'stock))))
  (define (move-stock f s id from to employee expected)
    (define bs (stock-lot f s id employee))
    (define target (find (lambda (p) (equal? to (cadr p))) (places f)))
    (define home (part-bin (product f (get (car bs) 'sku))))
    (require! (eqv? expected (count-qty bs))
              "实物批数量已变化，请重新确认整批数量" id)
    (require! (and target (equal? "bin" (caddr target)) (not (equal? from to))
                   (positive? (count-qty bs))
                   (for-all (lambda (b) (and (not (get b 'held)) (equal? from (location-of f b)))) bs))
              "invalid inventory movement" id)
    (emit (update-stock s bs (lambda (b) (put b 'away (and (not (equal? to home)) to))))
          'moved id from to (count-qty bs) employee))
  (define (count-stock f s id bin observed unit employee)
    (define bs (stock-lot f s id employee))
    (define b (car bs))
    (define p (product f (get b 'sku)))
    (define delta (and (fixnum? observed) (- observed (get b 'qty))))
    (require! (and (= 1 (length bs)) (not (get b 'held)) (equal? (get b 'owner) "")
                   (equal? "buy" (part-kind p)) (equal? bin (location-of f b))
                   (equal? unit (part-unit p)) delta (<= 0 observed 1000000000))
              "invalid count or allocated stock" id)
    (let* ([entry (row 'lot id 'bin bin 'book (get b 'qty) 'observed observed 'unit unit
                       'employee employee 'time (get s 'time) 'delta delta
                       'phase (if (zero? delta) 'matched 'pending))]
           [next (put s 'counts (cons entry (get s 'counts)))])
      (emit (if (zero? delta) next (update-stock next bs (lambda (b) (put b 'held #t))))
            'counted id bin (get b 'qty) observed unit employee)))
  (define (reconcile f s id employee reason)
    (define bs (stock-lot f s id employee))
    (define entry (find (lambda (x) (equal? id (get x 'lot))) (count-discrepancies s)))
    (require! (and entry (valid-id? reason) (get (car bs) 'held)) "no pending variance" id)
    (let* ([done (put entry 'phase 'adjusted 'reviewer employee 'reason reason 'reviewed (get s 'time))]
           [updated (put s 'counts (map (lambda (x) (if (eq? x entry) done x)) (get s 'counts)))])
      (emit (update-stock updated bs (lambda (b) (put b 'held #f 'qty (get entry 'observed))))
            'adjusted id (get entry 'delta) employee reason)))
)
