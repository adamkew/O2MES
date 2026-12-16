(library (mes factory domain)
  (export factory-transition related-lots remaining-rework)
  (import (chezscheme) (mes factory model) (mes factory flow) (mes factory resources)
          (mes factory inventory) (only (mes metamodel) valid-id?))

  ;; Traverse actual consumption and split edges, never infer genealogy from
  ;; planned BOMs or a shared furnace. A physical lot is the trace unit.
  (define (related-lots links id forward?)
    (define from (if forward? car cdr))
    (define to (if forward? cdr car))
    (let loop ([pending (list id)] [seen '()])
      (cond [(null? pending) (reverse seen)]
            [(member (car pending) seen) (loop (cdr pending) seen)]
            [else
             (let ([next (filter (lambda (link) (equal? (from link) (car pending))) links)])
               (loop (append (map to next) (cdr pending)) (cons (car pending) seen)))])))

  (define (recall s id)
    (define affected (related-lots (get s 'links) id #t))
    (define (affected? id) (member id affected))
    (require! (and (not (member id (get s 'recalls)))
                   (exists (lambda (b) (equal? id (get b 'lot))) (get s 'stock)))
              "unknown or already held stock" id)
    (let* ([stock (map (lambda (b) (if (affected? (get b 'lot)) (put b 'held #t) b))
                       (get s 'stock))]
           [next (put s 'stock stock 'recalls (append affected (get s 'recalls)))])
      (fold-left (lambda (s r)
                   (if (exists affected? (get r 'members)) (pause s r (get s 'time) "recall") s))
                 (fold-left (lambda (s x) (emit s 'quarantined id x)) next affected)
                 (get s 'runs))))

  (define (advance f s lot)
    (define id (get lot 'id))
    (define ops (recipe-ops (recipe-of f (get lot 'recipe))))
    (define first? (equal? "first" (operation-kind (op-of f lot))))
    (define gate (cons (get lot 'order) (get lot 'sku)))
    (let ([s (if first?
                 (emit (put s 'gates (remove gate (get s 'gates))) 'approved id (car gate) (cdr gate)) s)]
          [trial (and (get lot 'trial) (not first?))])
      (let loop ([index (+ 1 (get lot 'index))])
        (cond [(= index (length ops)) (arrive f s lot)]
              [(and (not trial) (equal? "first" (operation-kind (list-ref ops index))))
               (loop (+ index 1))]
              [else (change s 'lots (put lot 'index index 'phase 'waiting 'trial trial
                                         'ready (get s 'seq) 'reason ""))]))))

  (define (remaining-rework op lot)
    (let ([prior (assoc (operation-name op) (get lot 'retry))])
      (- (operation-limit op) (if prior (cdr prior) 0))))
  (define (retry f s lot)
    (define op (op-of f lot))
    (define ops (recipe-ops (recipe-of f (get lot 'recipe))))
    (define key (operation-name op))
    (define left (remaining-rework op lot))
    (define tries (+ 1 (- (operation-limit op) left)))
    (define qty (get lot 'qty))
    (require! (positive? left) "rework limit exceeded" key)
    (let* ([target (operation-back op)]
           [index (- (length ops) (length (member target (map operation-name ops))))]
           [next (put lot 'retry (cons (cons key tries) (get lot 'retry))
                      'phase 'waiting 'index index 'ready (get s 'seq) 'reason "")])
      (emit (change (put s 'reworked (+ qty (get s 'reworked))) 'lots next)
            'reworked (get lot 'id) qty target tries)))

  (define (replace-scrap f s lot)
    (define qty (get lot 'qty))
    (define order (order-of s (get lot 'order)))
    (define next (emit (put (drop-lot s lot) 'scrap (+ qty (get s 'scrap)))
                       'scrapped (get lot 'id) (get lot 'sku) qty))
    (plan! f (emit next 'makeup (get lot 'order) (get lot 'sku) qty)
           order (get lot 'sku) qty #t))

  ;; A token can close just once. Mixed dispositions partition the original
  ;; WIP into siblings. Each inherits the prior issues and rework history.
  (define (report f s token good rw bad)
    (define run (run-by-token s token))
    (require! run "stale report token" token)
    (let* ([lots (map (lambda (id) (lot-of s id)) (get run 'members))]
           [lot (car lots)] [op (op-of f lot)] [kind (operation-kind op)]
           [qa? (member kind '("inspect" "test" "first"))])
      (require! (for-all (lambda (n) (and (fixnum? n) (>= n 0))) (list good rw bad))
                "expected nonnegative quantities")
      (let* ([n (+ good rw bad)] [left (- (count-qty lots) n)]
             [s (emit (put s 'runs (remq run (get s 'runs))) 'reported token good rw bad)]
             [s (if qa? (emit s 'inspected (get lot 'id) (operation-name op) good rw bad token) s)])
        (require! (and (> n 0) (>= left 0)
                       (or (= 0 (+ rw bad)) (and qa? (not (get lot 'trial))))
                       (or (not (equal? kind "heat")) (= left 0))) "invalid disposition" token)
        (cond
          [(pair? (cdr lots)) (fold-left (lambda (s x) (advance f s x)) s lots)]
          [(= n good (get lot 'qty)) (advance f s lot)]
          [(= n rw (get lot 'qty)) (retry f s lot)]
          [(= n bad (get lot 'qty)) (replace-scrap f s lot)]
          [else
           (fold-left
             (lambda (s qty action)
               (if (zero? qty) s
                   (let ([s (child s lot qty)]) (action f s (car (get s 'lots))))))
             (drop-lot s lot) (list good rw bad left)
             (list advance retry replace-scrap (lambda (f s x) s)))]))))

  (define (apply-command f s cmd)
    (define (one proc) (apply proc (cdr cmd)))
    (case (car cmd)
      [(order) (apply book f s (cdr cmd))]
      [(receive)
       (one (lambda (id sku n)
              (require! (and (valid-id? id) (not (char=? #\@ (string-ref id 0)))
                             (equal? "buy" (part-kind (product f sku)))) "invalid supplier receipt")
              (emit (put s 'stock (add-stock (get s 'stock) id sku "" n)) 'supplied id sku n)))]
      [(issue) (apply stage f s (cdr cmd))]
      [(return) (apply unstage s (cdr cmd))]
      [(split) (apply divide s (cdr cmd))]
      [(recall) (apply recall s (cdr cmd))]
      [(fault maintenance absent) (one (lambda (id) (stop-asset f s id (car cmd))))]
      [(restore) (apply restore-asset s (cdr cmd))]
      [(activate)
       (one (lambda (id)
              (let ([sku (recipe-part (recipe-of f id))])
                (emit (put s 'recipes (cons (cons sku id)
                         (remp (lambda (entry) (equal? (car entry) sku)) (get s 'recipes)))) 'activated sku id))))]
      [(tick) (one (lambda () (emit s 'clock (get s 'time))))]
      [(report) (apply report f s (cdr cmd))]
      [(reject-first)
       (one (lambda (token reason)
              (let* ([run (run-by-token s token)]
                     [lot (and run (lot-of s (car (get run 'members))))])
                (require! (and lot (valid-id? reason) (get lot 'trial)
                               (equal? "first" (operation-kind (op-of f lot)))) "invalid first article rejection")
                (emit (change (put s 'runs (remq run (get s 'runs))) 'lots (put lot 'phase 'held))
                      'rejected (get lot 'id) token reason))))]
      [(correct)
       (one (lambda (id)
              (let ([lot (lot-of s id)])
                (require! (eq? 'held (get lot 'phase)) "no held article")
                (emit (change s 'lots (put lot 'phase 'waiting)) 'corrected id))))]
      [else (error 'factory "unknown command" (car cmd))]))

  (define (factory-transition f state now command)
    (require! (and (integer? now) (exact? now) (>= now (get state 'time)) (pair? command)
                   (list? command) (symbol? (car command))
                   (for-all (lambda (x) (or (valid-id? x) (fixnum? x))) (cdr command)))
              "invalid time or command")
    (let* ([s (change-shift (put state 'time now))]
           [next (dispatch f (apply-command f s command))])
      (values (put next 'out '()) (reverse (get next 'out))))))
