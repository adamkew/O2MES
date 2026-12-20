(library (mes factory routing)
  (export advance-route remaining-rework retry-route)
  (import (chezscheme) (mes factory model) (mes factory flow)
          (only (mes behavior) take-edge) (only (mes factory constraints) rewind-edges))

  (define (remaining-rework op lot)
    (let ([prior (assoc (operation-name op) (get lot 'retry))])
      (- (operation-limit op) (if prior (cdr prior) 0))))
  (define (retry-route f s lot)
    (define op (op-of f lot))
    (define ops (recipe-ops (recipe-of f (get lot 'recipe))))
    (define key (operation-name op))
    (define left (remaining-rework op lot))
    (define tries (+ 1 (- (operation-limit op) left)))
    (define qty (get lot 'qty))
    (require! (positive? left) "rework limit exceeded" key)
    (let* ([target (operation-back op)]
           [index (- (length ops) (length (member target (map operation-name ops))))]
           [next (put (remp (lambda (x) (eq? (car x) 'decision)) lot) 'retry (take-edge key (operation-limit op) (get lot 'retry))
                      'phase 'waiting 'index index 'ready (get s 'seq) 'reason "")])
      (emit (change (put s 'reworked (+ qty (get s 'reworked))) 'lots
                    (let ([item (rewind-edges next ops index)])
                      (if (fulfillment-policy f) (put item 'rework-review #t) item)))
            'reworked (get lot 'id) qty target tries)))

  (define (branch? order lot condition)
    (let* ([field (car condition)] [operator (cadr condition)]
           [value (cond [(equal? field "qty") (get lot 'qty)]
                        [(equal? field "orderQty") (get order 'qty)]
                        [(equal? field "retry") (total (map cdr (get lot 'retry)))]
                        [else (get order 'priority)])])
      ((cond [(equal? operator "eq") =] [(equal? operator "lt") <] [else >=])
       value (caddr condition))))

  ;; Two parallel spans split the physical transfer batch, never duplicate
  ;; its issues. Each child carries its own program counter. Joined pieces are
  ;; ordered by lane, independently of the order in which callbacks arrive.
  (define (fork s lot i second join)
    (define n (get lot 'qty))
    (define left (div (+ n 1) 2))
    (define (lane start stop offset amount)
      (put (segment-lot lot offset amount) 'index start 'fork (get lot 'id) 'end stop 'join join 'total n
               'offset offset))
    (if (= n 1)
        (change s 'lots (put (lane i second 0 1) 'phase 'waiting 'ready (get s 'seq)))
        (let ([s (child (drop-lot s lot) (lane i second 0 left) left)])
          (child s (lane second join left (- n left)) (- n left)))))

  (define (join f s lot)
    (define id (get lot 'fork))
    (define join-index (get lot 'join))
    (define waiting
      (change s 'lots (put lot 'phase 'joining 'reason "")))
    (define siblings
      (filter (lambda (x) (and (eq? (get x 'phase) 'joining)
                               (equal? (get x 'fork) id))) (get waiting 'lots)))
    (cond
      [(< (count-qty siblings) (get lot 'total)) waiting]
      [else
       (require! (= (count-qty siblings) (get lot 'total)) "并行汇合数量不符" id)
       (let* ([ordered (list-sort (lambda (a b) (< (get a 'offset) (get b 'offset))) siblings)]
              ;; After parallel lanes merge, preserve every process source.
              ;; A lane observation cannot be asserted for each joined piece.
              [process (apply append (map (lambda (x) (cond [(assq 'process_inputs x) => cdr] [else '()])) ordered))]
              [process (if (= (length ordered) 1) process (map (lambda (p) (put p 'scope "batch")) process))]
              [combined (put lot 'index join-index 'qty (count-qty ordered) 'fork #f
                             'phase 'waiting 'ready (get s 'seq)
                             'process_inputs (fold-right (lambda (p xs) (if (member p xs) xs (cons p xs))) '() process)
                             'labels (apply append (map lot-labels ordered))
                             'pieces (apply append (map (lambda (x) (get x 'pieces)) ordered)))]
              [combined (if (pair? (part-bom (operation-product f combined)))
                            (if (assq 'charged combined) (put combined 'picked #f) combined) combined)])
         (when (fulfillment-policy f)
           (set! combined
             (if (for-all (lambda (l) (and (assq 'warehouse_quality l) (pair? (get l 'warehouse_quality)))) ordered)
                 (put combined 'warehouse_quality (apply append (map (lambda (l) (get l 'warehouse_quality)) ordered)))
                 (remp (lambda (p) (eq? 'warehouse_quality (car p))) combined))))
         (if (= (length siblings) 1) (change waiting 'lots combined)
             (let* ([next (new-lot (fold-left drop-lot waiting ordered) combined)]
                    [merged (get (car (get next 'lots)) 'id)])
               (fold-left (lambda (s child)
                            (emit s 'joined (get child 'id) merged (get child 'qty))) next ordered))))]))

  (define (advance-route f s lot trial)
    (define ops (recipe-ops (recipe-of f (get lot 'recipe))))
    (define op (op-of f lot))
    (define (index name) (- (length ops) (length (member name (map operation-name ops)))))
    (define link (operation-parallel op))
    (define next (+ 1 (get lot 'index)))
    (define cond-edge (find (lambda (b) (branch? (order-of s (get lot 'order)) lot b))
                            (operation-branches op)))
    (cond
      [(and (assq 'fork lot) (get lot 'fork) (= next (get lot 'end))) (join f s lot)]
      [link (fork s (put lot 'trial trial) next (index (car link)) (index (cadr link)))]
      [else
       (let ([s (if cond-edge (emit s 'routed (get lot 'id) (operation-name op) (cadddr cond-edge)) s)])
         (let loop ([i (if cond-edge (index (cadddr cond-edge)) next)])
           (cond [(= i (length ops)) (arrive f s lot)]
                 [(and (not trial) (equal? "first" (operation-kind (list-ref ops i))))
                  (loop (+ i 1))]
                 [else
                  (let ([next (put lot 'index i 'phase 'waiting 'trial trial 'ready (get s 'seq) 'reason "")])
                    (change s 'lots
                      (if (and (assq 'charged lot) (pair? (part-bom (operation-product f next))))
                          (put next 'picked #f) next)))])))])))
