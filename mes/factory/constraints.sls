(library (mes factory constraints)
  (export edge-results outgoing-edges carried remember-output expire-waits next-wait
          inherited-machine blocked-edge mark-start clear-wait rewind-edges opening-gaps)
  (import (chezscheme) (mes factory model) (mes factory flow))

  ;; Edges belong to material, not to a dispatch slot. A split carries its
  ;; own immutable copies. The source is a successful report, never dispatch.
  ;; Use microseconds for both the physical observer and the millisecond clock.
  (define (outgoing-edges op us machine proof)
    (define (edge target policy deadline equipment)
      (row 'source (operation-name op) 'target target 'proof proof 'at_us us
           'policy policy 'due_us deadline 'machine equipment 'status "open"))
    (append
      (map (lambda (w) (edge (car w) (caddr w) (and us (+ us (* 1000 (cadr w)))) #f))
           (operation-limits op))
      (map (lambda (target) (edge target "same" #f machine)) (operation-dedications op))))
  (define (carried lot) (if (assq 'constraints lot) (get lot 'constraints) '()))
  (define (same? e) (equal? "same" (get e 'policy)))
  (define (targets? e name) (equal? (get e 'target) name))
  (define (late? e us) (and (get e 'due_us) (> us (get e 'due_us))))
  (define (edge-results edges name us machine)
    (map (lambda (e)
           (cons (cond [(not (get e 'at_us)) (if (same? e) 'machine-unknown 'wait-unknown)]
                       [(same? e) (if (equal? machine (get e 'machine)) 'machine-match 'machine-mismatch)]
                       [(late? e us) 'wait-exceeded]
                       [else 'wait-met]) e))
         (filter (lambda (e) (targets? e name)) edges)))
  (define (opening-gaps ops index)
    (if (zero? index) '()
        (let ([future (map operation-name (list-tail ops index))])
          (filter (lambda (e) (member (get e 'target) future))
                  (apply append (map (lambda (op) (outgoing-edges op #f #f #f))
                                     (list-head ops index)))))))
  (define (remember-output f s lot run)
    (define op (op-of f lot))
    (define edges (outgoing-edges op (* (get s 'time) 1000) (get run 'machine) (get run 'token)))
    (define next
      (fold-left
        (lambda (s e)
          (emit s (if (same? e) 'machine-bound 'wait-opened) (get lot 'id)
                (get e 'source) (get e 'target) (get e 'proof)
                (or (get e 'machine) (div (get e 'due_us) 1000)) (get e 'policy))) s edges))
    (values next (if (null? edges) lot
                    (put lot 'constraints (append edges
                      (remp (lambda (e) (equal? (operation-name op) (get e 'source))) (carried lot)))))))
  (define (rewind-edges lot ops index)
    ;; A repeated source supersedes the old proof. Returning only to a
    ;; downstream operation retains the original machine and deadline.
    (if (null? (carried lot)) lot
        (let ([future (map operation-name (list-tail ops index))])
          (put lot 'constraints
            (map (lambda (e) (if (and (member (get e 'target) future)
                                     (equal? (get e 'status) "met"))
                                (put e 'status "open") e))
                 (remp (lambda (e) (member (get e 'source) future)) (carried lot)))))))
  (define (inherited-machine lot op)
    (let ([edge (find (lambda (e) (and (same? e) (targets? e (operation-name op)))) (carried lot))])
      (and edge (get edge 'machine))))
  (define (blocked-edge lot op now)
    (find (lambda (e)
            (and (targets? e (operation-name op))
                 (or (not (get e 'at_us))
                     (and (equal? "hold" (get e 'policy)) (late? e (* now 1000))
                          (member (get e 'status) '("open" "expired")))))) (carried lot)))
  (define (pending? e) (and (get e 'due_us) (equal? "open" (get e 'status))))
  (define (next-wait s)
    (fold-left (lambda (best lot)
                 (fold-left (lambda (best e)
                              (if (pending? e)
                                  (let ([t (+ 1 (div (get e 'due_us) 1000))])
                                    (if best (min t best) t)) best))
                            best (carried lot))) #f (get s 'lots)))
  (define (replace-edge s lot edge status)
    (change s 'lots (put lot 'constraints
      (map (lambda (e) (if (eq? e edge) (put e 'status status) e)) (carried lot)))))
  (define (expire-waits s)
    (define (check s lot)
      (define id (get lot 'id))
      (fold-left
        (lambda (s e)
          (if (and (pending? e) (late? e (* 1000 (get s 'time))))
              (emit (replace-edge s (lot-of s id) e "expired") 'wait-expired id
                    (get e 'source) (get e 'target) (get e 'proof) (div (get e 'due_us) 1000)
                    (get e 'policy)) s)) s (carried lot)))
    (fold-left check s (get s 'lots)))
  (define (mark-start f s run)
    (define (check s id)
      (define lot (lot-of s id))
      (define op (op-of f lot))
      (require! (not (blocked-edge lot op (get s 'time))) "跨工序等待超期或来源不明，禁止开工" id)
      (fold-left
        (lambda (s result)
          (let ([e (cdr result)])
            (require! (not (eq? 'machine-mismatch (car result))) "不能更换继承设备" id)
            (if (equal? (get e 'status) "met") s
                (emit (replace-edge s (lot-of s id) e "met") (car result) id (get e 'source)
                      (get e 'target) (get e 'proof) (get run 'token) (get run 'machine)
                      (div (- (* 1000 (get s 'time)) (get e 'at_us)) 1000)))))
        s (edge-results (carried lot) (operation-name op) (* 1000 (get s 'time)) (get run 'machine))))
    (fold-left check s (get run 'members)))
  (define (clear-wait s id source target token actor reason ref)
    (define lot (lot-of s id))
    (define e (find (lambda (x)
                      (and (equal? (get x 'source) source) (targets? x target)
                           (equal? "hold" (get x 'policy)) (equal? "expired" (get x 'status))
                           (eqv? (get x 'proof) token))) (carried lot)))
    (require! (and e (not (member "-" (list actor reason ref)))) "等待放行须对应已超期的来源令牌并注明依据" id)
    (emit (replace-edge s lot e "cleared") 'wait-cleared id source target token actor reason ref))
)
