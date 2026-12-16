(library (mes factory flow)
  (export fresh emit find-row change drop-lot count-qty order-of lot-of op-of
          trial? plan! book divide stage unstage consume new-lot child arrive
          gate-open? heat-load outstanding)
  (import (chezscheme) (mes factory model) (mes factory demand) (mes factory inventory)
          (only (mes metamodel) valid-id?))

  ;; All state is persistent. The temporary event list belongs to the command
  ;; in progress and is detached before returning the new projection.
  (define (fresh f)
    (row 'time 0 'seq 0 'out '() 'orders '() 'lots '() 'runs '() 'offline '()
         'stock (opening-stock f) 'recipes (defaults f) 'last-used '() 'next 1 'serial 0 'scrap 0
         'reworked 0 'gates '() 'recalls '() 'links '()))
  (define (emit s . e)
    (let ([s (put s 'seq (+ 1 (get s 'seq)) 'out (cons e (get s 'out)))])
      (case (car e)
        [(consumed split)
         (let ([link (if (eq? (car e) 'split) (cons (cadr e) (caddr e))
                         (cons (caddr e) (cadr e)))])
           (put s 'links (cons link (get s 'links))))]
        [else s])))
  (define (find-row xs id)
    (or (find (lambda (r) (equal? id (get r 'id))) xs)
        (error 'factory "unknown id" id)))
  (define (order-of s id) (find-row (get s 'orders) id))
  (define (lot-of s id) (find-row (get s 'lots) id))
  (define (change s key entry)
    (let* ([xs (get s key)] [old (find-row xs (get entry 'id))])
      (put s key (map (lambda (x) (if (eq? x old) entry x)) xs))))
  (define (drop-lot s lot)
    (put s 'lots (remq (lot-of s (get lot 'id)) (get s 'lots))))
  (define (count-qty xs) (total (map (lambda (x) (get x 'qty)) xs)))
  (define (op-of f lot)
    (list-ref (recipe-ops (recipe-of f (get lot 'recipe))) (get lot 'index)))
  (define (trial? r)
    (exists (lambda (op) (equal? (operation-kind op) "first")) (recipe-ops r)))
  (define (gate-open? s lot)
    (or (get lot 'trial)
        (not (member (cons (get lot 'order) (get lot 'sku)) (get s 'gates)))))

  (define (new-lot s lot)
    (let* ([no (get s 'next)] [id (format "@B~a" no)]
           [next (put lot 'id id 'phase 'waiting 'ready (+ 1 (get s 'seq)) 'reason "")])
      (require! (<= no 10000) "too many transfer batches in a stream")
      (emit (put s 'lots (cons next (get s 'lots)) 'next (+ 1 no))
            'lot id (get next 'order) (get next 'sku) (get next 'qty) (get next 'recipe))))
  (define (child s lot amount)
    (let ([next (new-lot s (put lot 'qty amount))])
      (emit next 'split (get lot 'id) (get (car (get next 'lots)) 'id) amount)))
  (define (divide s id n)
    (let ([lot (lot-of s id)])
      (require! (and (fixnum? n) (< 0 n (get lot 'qty)) (eq? 'waiting (get lot 'phase))
                     (not (get lot 'remaining)) (not (get lot 'picked))) "cannot split this lot")
      (child (child (drop-lot s lot) lot n) lot (- (get lot 'qty) n))))

  ;; Unissued requirements, including other customers' open jobs.
  (define (outstanding f s sku)
    (total (map (lambda (lot)
                  (let ([n (assoc sku (part-bom (product f (get lot 'sku))))])
                    (if (and n (not (get lot 'picked))) (* (cdr n) (get lot 'qty)) 0)))
                (get s 'lots))))
  (define (plan! f s order sku qty makeup?)
    (define owner (get order 'id))
    (define (available id)
      (let ([n (free-stock (get s 'stock) id "")])
        (if (equal? "buy" (part-kind (product f id)))
            (max 0 (- n (outstanding f s id))) n)))
    (define (schedule s demand)
      (let* ([part (get demand 'part)] [p (product f part)] [n (get demand 'net)]
             [reserved (get demand 'allocated)]
             [s (emit s 'demand owner part (get demand 'gross) reserved n)])
        (cond
          [(equal? "buy" (part-kind p)) (if (zero? n) s (emit s 'shortage owner part n))]
          [else
           (let* ([s (if (zero? reserved) s
                         (emit (put s 'stock (reserve-components (get s 'stock) part reserved owner))
                               'reserved owner part reserved))]
                  [rev (cdr (assoc part (get order 'versions)))]
                  [trial (and (positive? n) (not makeup?) (trial? (recipe-of f rev)))]
                  [s (if trial (put s 'gates (cons (cons owner part) (get s 'gates))) s)]
                  [s (if (zero? n) s (emit s 'job owner part n rev))])
             (require! (<= n (* 10000 (part-lot p))) "job exceeds lot limit")
             (let loop ([s s] [sizes (batches n (part-lot p) trial)] [trial trial])
               (if (null? sizes) s
                   (loop (new-lot s (row 'order owner 'sku part 'qty (car sizes) 'recipe rev
                                         'index 0 'trial trial 'group #f 'picked #f 'remaining #f 'retry '()))
                         (cdr sizes) #f))))])))
    (fold-left schedule s (explode f sku qty available)))
  (define (book f s id sku qty priority due)
    (require! (and (valid-id? id) (not (exists (lambda (o) (equal? (get o 'id) id)) (get s 'orders)))
                   (fixnum? priority) (<= 0 priority 100) (fixnum? due) (>= due 0))
              "invalid or duplicate order")
    (let ([o (row 'id id 'sku sku 'qty qty 'priority priority 'due due 'good 0
                  'start (get s 'time) 'closed #f 'versions (get s 'recipes))])
      (plan! f (emit (put s 'orders (append (get s 'orders) (list o)))
                     'ordered id sku qty priority due) o sku qty #f)))

  (define (movement s kind id kit)
    (fold-left (lambda (s b)
                 (emit s kind id (get b 'lot) (get b 'sku) (get b 'qty))) s kit))
  (define (stage f s id)
    (let ([lot (lot-of s id)])
      (require! (and (not (get lot 'picked)) (eq? 'waiting (get lot 'phase))) "already issued")
      (let-values ([(stock slices)
                    (pick-kit f (get s 'stock) (product f (get lot 'sku)) (get lot 'qty) (get lot 'order))])
        (movement (change (put s 'stock stock) 'lots (put lot 'picked slices)) 'issued id slices))))
  (define (unstage s id)
    (let* ([lot (lot-of s id)] [kit (get lot 'picked)])
      (require! (pair? kit) "only unconsumed issues can be returned")
      (movement (change (put s 'stock (restore-kit (get s 'stock) kit)) 'lots
                        (put lot 'picked #f)) 'returned id kit)))
  (define (consume f s id)
    (let* ([s (if (get (lot-of s id) 'picked) s (stage f s id))]
           [lot (lot-of s id)] [kit (get lot 'picked)])
      (if (eq? 'consumed kit) s
          (begin
            (for-each (lambda (b)
                        (require! (not (member (get b 'lot) (get s 'recalls))) "quarantined issue")) kit)
            (movement (change s 'lots (put lot 'picked 'consumed)) 'consumed id kit)))))

  ;; Members retain distinct IDs through a shared furnace cycle.
  (define (heat-load f s lot)
    (define op (op-of f lot))
    (define (same? x)
      (and (equal? (get lot 'order) (get x 'order)) (equal? (get lot 'recipe) (get x 'recipe))))
    (if (get lot 'group)
        (map (lambda (id) (lot-of s id)) (get lot 'group))
        (let loop ([xs (reverse (get s 'lots))] [group (list lot)]
                   [space (- (operation-capacity op) (get lot 'qty))] [incoming? #f])
          (cond
            [(zero? space) (reverse group)]
            [(null? xs) (if (and incoming? (not (get lot 'trial))) '() (reverse group))]
            [else
             (let ([x (car xs)])
               (cond
                 [(or (eq? x lot) (not (same? x)) (> (get x 'qty) space)
                      (member (get x 'id) (get s 'recalls)) (not (gate-open? s x)))
                  (loop (cdr xs) group space incoming?)]
                 [(and (eq? 'waiting (get x 'phase)) (= (get x 'index) (get lot 'index))
                       (not (get x 'remaining)))
                  (loop (cdr xs) (cons x group) (- space (get x 'qty)) incoming?)]
                 [else
                  (loop (cdr xs) group space
                        (or incoming? (< (get x 'index) (get lot 'index))))]))]))))

  ;; Only post-QA receipt increases fulfillment. A terminal scrap never does.
  (define (arrive f s lot)
    (let* ([id (get lot 'id)] [n (get lot 'qty)] [sku (get lot 'sku)] [p (product f sku)]
           [owner (get lot 'order)] [order (order-of s owner)]
           [stock (add-stock (get s 'stock) id sku owner n)]
           [s (emit (put (drop-lot s lot) 'stock stock) 'received id sku n (part-bin p) owner)]
           [s (if (equal? "finish" (part-kind p))
                  (let loop ([i n] [s s])
                    (if (zero? i) s
                        (let ([sn (+ 1 (get s 'serial))])
                          (loop (- i 1) (emit (put s 'serial sn) 'serialized
                                               (format "SN-~6,'0d" sn) id owner)))))
                  s)])
      (if (not (equal? sku (get order 'sku))) s
          (let* ([good (+ n (get order 'good))] [done (= good (get order 'qty))]
                 [s (change s 'orders (put order 'good good 'closed (and done (get s 'time))))])
            (require! (<= good (get order 'qty)) "excess receipts")
            (if done (emit s 'fulfilled owner good (max 0 (- (get s 'time) (get order 'due)))) s))))))
