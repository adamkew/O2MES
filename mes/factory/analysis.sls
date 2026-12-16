(library (mes factory analysis)
  (export factory-status factory-result)
  (import (chezscheme) (swish json) (mes journal) (mes protocol) (mes representation)
          (mes factory model) (mes factory inventory) (mes factory flow) (mes factory domain))

  (define (select x keys)
    (let ([obj (json:make-object)])
      (for-each (lambda (key)
                  (let ([v (get x key)]) (json:set! obj key (if (symbol? v) (symbol->string v) v))))
                keys)
      obj))

  (define (factory-status f s mode)
    (define (order o)
      (json:extend-object (select o '(id sku qty priority start due closed good))
        [late_ms (max 0 (- (or (get o 'closed) (get s 'time)) (get o 'due)))]))
    (define (lot x)
      (define op (op-of f x))
      (define missing
        (if (get x 'picked) '()
            (kit-shortages f (get s 'stock) (product f (get x 'sku)) (get x 'qty) (get x 'order))))
      (json:extend-object (select x '(id sku order qty phase recipe reason remaining))
        [step (operation-name op)] [trial (get x 'trial)]
        [rework_left (remaining-rework op x)]
        [detail (if (equal? (get x 'reason) "") "" (get x 'detail))]
        [missing (map (lambda (p) (json:make-object [sku (car p)] [qty (cdr p)])) missing)]
        [issued (cond [(pair? (get x 'picked)) "staged"] [(get x 'picked) "consumed"] [else "no"])]))
    (define (run x)
      (json:extend-object (select x '(token members assets start finish boundary))
        [qty (count-qty (map (lambda (id) (lot-of s id)) (get x 'members)))]
        [step (operation-name (op-of f (lot-of s (car (get x 'members)))))]))
    (json:extend-object (select s '(seq scrap reworked serial recalls))
      [ok #t] [mode (symbol->string mode)] [time_ms (get s 'time)] [name (factory-name f)]
      [fulfilled (and (pair? (get s 'orders)) (null? (get s 'lots))
                      (for-all (lambda (o) (= (get o 'good) (get o 'qty))) (get s 'orders))
                      (not (exists (lambda (b) (and (get b 'held) (positive? (get b 'qty))
                               (equal? "finish" (part-kind (product f (get b 'sku)))))) (get s 'stock))))]
      [orders (map order (get s 'orders))] [wip (map lot (get s 'lots))]
      [runs (map run (get s 'runs))]
      [offline (map (lambda (p) (list (car p) (symbol->string (cdr p)))) (get s 'offline))]
      [stock (map (lambda (b) (select b '(lot sku owner qty held))) (get s 'stock))]))

  (define (events-of db)
    (apply append
      (map (lambda (batch)
             (let loop ([seq (car batch)] [xs (list-ref batch 4)] [out '()])
               (if (null? xs) (reverse out)
                   (loop (+ seq 1) (cdr xs)
                     (cons (list seq (cadr batch) (caddr batch) (car xs)) out)))))
           (journal-history db))))
  (define (table) (make-hashtable string-hash string=?))
  (define (amount h k) (hashtable-ref h k 0))
  (define (add! h k n) (hashtable-set! h k (+ n (amount h k))))

  ;; Independent material ledger. Include staged (issued, unconsumed) slices.
  ;; Also reconcile actual inputs with the BOM for every consumed WIP unit,
  ;; scrapped part and receipt. Splitting and rework create no new inputs.
  (define (audit f s events)
    (define source (table))
    (define used (table))
    (define required (table))
    (define inputs (table))
    (define available (table))
    (define (produced sku qty)
      (for-each (lambda (p) (add! required (car p) (* (cdr p) qty))) (part-bom (product f sku))))
    (for-each (lambda (x) (add! source (cadr x) (cadddr x))) (stocks f))
    (for-each
      (lambda (e)
        (case (car e)
          [(supplied received)
           (add! source (cadr e) (cadddr e))
           (when (eq? 'received (car e)) (produced (caddr e) (cadddr e)))]
          [(scrapped) (produced (caddr e) (cadddr e))]
          [(consumed) (add! used (caddr e) (list-ref e 4))
                      (add! inputs (cadddr e) (list-ref e 4))])) events)
    (for-each (lambda (x)
                (let ([kit (get x 'picked)])
                  (cond [(pair? kit) (for-each (lambda (b) (add! used (get b 'lot) (get b 'qty))) kit)]
                        [kit (produced (get x 'sku) (get x 'qty))]))) (get s 'lots))
    (for-each (lambda (b)
                (require! (>= (get b 'qty) 0) "negative on-hand inventory")
                (add! available (get b 'lot) (get b 'qty))) (get s 'stock))
    (for-each
      (lambda (h)
        (vector-for-each
          (lambda (id)
            (require! (= (amount source id) (+ (amount used id) (amount available id)))
                      "lot ledger does not balance" id)) (hashtable-keys h)))
      (list source used available))
    (map (lambda (p)
           (let ([id (part-id p)])
             (require! (= (amount inputs id) (amount required id)) "consumption violates BOM" id)
             (json:make-object [sku id] [consumed (amount inputs id)]
                               [stock (balance (get s 'stock) id)])))
         (parts f)))

  ;; Queue time is measured in lot-ms, summed across simultaneously waiting
  ;; lots. Resource utilization counts each actual occupied interval only once.
  (define (metrics f s history)
    (define busy (table))
    (define waiting (table))
    (define queues (table))
    (define work (make-eqv-hashtable))
    (define (end-wait id time)
      (let ([prev (hashtable-ref waiting id #f)])
        (when prev
          (add! queues (car prev) (- time (cdr prev)))
          (hashtable-delete! waiting id))))
    (define (end-work token time)
      (let ([x (hashtable-ref work token #f)])
        (for-each (lambda (id) (unless (equal? id "") (add! busy id (- time (car x))))) (cdr x))
        (hashtable-delete! work token)))
    (define (observe r)
      (let ([e (cadddr r)] [t (cadr r)])
        (case (car e)
          [(waiting)
           (end-wait (cadr e) t)
           (when (member (caddr e) '("busy" "offline" "shift"))
             (hashtable-set! waiting (cadr e) (cons (cadddr e) t)))]
          [(split) (end-wait (cadr e) t)]
          [(loaded) (end-wait (caddr e) t)]
          [(dispatched)
           (end-wait (cadr e) t)
           (hashtable-set! work (caddr e) (cons t (map (lambda (i) (list-ref e i)) '(4 7 8 9))))]
          [(reported interrupted) (end-work (cadr e) t)]
          [(rejected) (end-work (caddr e) t)])))
    (define (by-load a b) (> (amount queues a) (amount queues b)))
    (for-each observe history)
    (vector-for-each (lambda (id) (end-wait id (get s 'time))) (hashtable-keys waiting))
    (vector-for-each (lambda (id) (end-work id (get s 'time))) (hashtable-keys work))
    (let ([rank (sort by-load (sort string<? (vector->list (hashtable-keys queues))))])
      (json:make-object
        [queue_leader (and (pair? rank) (positive? (amount queues (car rank))) (car rank))]
        [queues (map (lambda (id) (json:make-object [pool id] [wait_ms (amount queues id)])) rank)]
        [resources (map (lambda (a)
                       (json:make-object [id (asset-id a)] [pool (asset-pool a)] [kind (asset-kind a)]
                         [busy_ms (amount busy (asset-id a))])) (assets f))])))

  (define (genealogy s events)
    (define (trace x)
      (define id (cadr x))
      (define lots (related-lots (get s 'links) id #f))
      (define (in? id) (member id lots))
      (define shared (map cadr (filter (lambda (e) (in? (caddr e))) (rows 'loaded events))))
      (define (selected? e)
        (case (car e)
          [(dispatched) (or (in? (cadr e)) (member (caddr e) shared))]
          [(inspected rejected corrected approved scrapped reworked) (in? (cadr e))]
          [else #f]))
      (json:make-object [lot id] [order (list-ref x 5)] [sources (cdr lots)]
        [held (and (member id (get s 'recalls)) #t)]
        [serials (map cadr (filter (lambda (e) (equal? (caddr e) id)) (rows 'serialized events)))]
        [steps (map (lambda (e) (cons (symbol->string (car e)) (cdr e))) (filter selected? events))]))
    (map trace (filter (lambda (x) (exists (lambda (e) (equal? (caddr e) (cadr x)))
                                           (rows 'serialized events))) (rows 'received events))))

  (define (factory-result f s mode db)
    (let* ([history (events-of db)] [events (map cadddr history)])
      (require! (= (length events) (get s 'seq)) "inconsistent projection")
      (json:extend-object (factory-status f s mode)
        [model (instance->json factory-schema (factory-datum f))]
        [materials (audit f s events)] [performance (metrics f s history)]
        [trace (genealogy s events)] [events (map event-info history)]))))
