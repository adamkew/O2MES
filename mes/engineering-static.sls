;; Conservative graph of possible paths. This is not a scheduler: there is no
;; assumed order, live occupancy, calendar position, outcome or execution time.
(library (mes engineering-static)
  (export static-review)
  (import (chezscheme) (swish json) (mes factory model))
  ;; Subtract each first-match branch from the remaining integer domain.
  ;; Bounds only move inwards. Each equality hole is skipped at most once
  ;; per bound, even on routes with many tests. Ignore correlations between
  ;; fields to err towards possible reachability, never sample order values.
  (define (domain low)
    (define high #f)
    (define holes (make-eqv-hashtable))
    (define (available?) (or (not high) (<= low high)))
    (define (trim!)
      (cond [(not (available?)) (void)]
            [(hashtable-contains? holes low) (set! low (+ low 1)) (trim!)]
            [(and high (hashtable-contains? holes high)) (set! high (- high 1)) (trim!)]))
    (lambda (b)
      (cond [(not b) (available?)]
            [(not (available?)) #f]
            [else
             (let ([x (caddr b)])
               (let ([hit (cond [(equal? "lt" (cadr b))
                                 (let ([ok (< low x)]) (when ok (set! low x)) ok)]
                                [(equal? "ge" (cadr b))
                                 (let ([ok (or (not high) (>= high x))]) (when ok (set! high (- x 1))) ok)]
                                [else
                                 (and (>= x low) (or (not high) (<= x high)) (not (hashtable-contains? holes x))
                                      (begin (hashtable-set! holes x #t) #t))])])
                 (trim!) hit))])))
  (define (static-review f)
    (define issues '()) (define checked 0) (define forks 0)
    (define (route r)
      (define id (recipe-id r)) (define ops (recipe-ops r))
      (define following (make-hashtable string-hash string=?))
      (define visited (make-hashtable string-hash string=?))
      (define heads (make-hashtable string-hash string=?))
      (define (tail key) (hashtable-ref heads key #f))
      (define (note op code message related)
        (set! issues (cons (json:make-object [code code] [message message] [severity "warning"]
                     [path (list (list "recipe" id) (list "op" (operation-name op)))] [related related]) issues)))
      (define (visit xs)
        (when (pair? xs)
          (let* ([op (car xs)] [name (operation-name op)] [split (operation-parallel op)]
                 [next (hashtable-ref following name (cdr xs))])
            (unless (hashtable-contains? visited name)
              (hashtable-set! visited name #t)
              (when (positive? (operation-limit op)) (visit (tail (operation-back op))))
              (cond [split
                     (let* ([right (tail (car split))] [left (cdr xs)] [join (tail (cadr split))])
                       (set! forks (+ 1 forks))
                       (unless (simultaneous-crew? f (list (car left) (car right)))
                         (note op "parallel-contention" "分流后两支首工序不能同时配齐独占资源，可能需要串行办理。"
                               (list (operation-name (car left)) (car split))))
                       (visit left) (visit right) (visit join))]
                    [else
                     (let ([domains (make-hashtable string-hash string=?)])
                       (let loop ([bs (operation-branches op)] [open? #t])
                         (if (null? bs) (when open? (visit next))
                             (let* ([b (car bs)] [key (car b)] [d (or (hashtable-ref domains key #f)
                                    (domain (if (member key '("qty" "orderQty")) 1 0)))])
                               (hashtable-set! domains key d)
                               (if (and open? (d b)) (visit (tail (cadddr b)))
                                   (note op "shadowed-route" "条件不可能命中或已被前面的分支覆盖。" (list (cadddr b))))
                               (loop (cdr bs) (and open? (d #f)))))))])))))
      (let loop ([xs ops])
        (when (pair? xs)
          (hashtable-set! heads (operation-name (car xs)) xs) (loop (cdr xs))))
      ;; End of lane one goes to the join, not to the first step of lane two.
      (for-each (lambda (op)
        (let ([split (operation-parallel op)])
          (when split
            (let loop ([xs (tail (operation-name op))])
              (if (eq? (cdr xs) (tail (car split)))
                  (hashtable-set! following (operation-name (car xs)) (tail (cadr split)))
                  (loop (cdr xs))))))) ops)
      (visit ops)
      (for-each (lambda (op)
        (when (operation-entry-source op) (visit (tail (operation-name op))))) ops)
      (for-each (lambda (op)
        (set! checked (+ 1 checked))
        (unless (hashtable-contains? visited (operation-name op))
          (note op "unreachable" "从工艺起点和在制接管点都没有可达路径。" '()))) ops))
    (for-each route (recipes f))
    (json:make-object [operations checked] [forks forks] [findings (reverse issues)])))
