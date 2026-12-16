(library (mes factory demand)
  (export explode batches)
  (import (chezscheme) (mes factory model))

  ;; Visit each reachable SKU after all of its parents, including diamonds.
  ;; Net existing components once, then propagate only the uncovered quantity.
  (define (explode f sku qty available)
    (define seen '())
    (define ordered '())
    (define required (make-hashtable string-hash string=?))
    (define (visit id)
      (unless (member id seen)
        (set! seen (cons id seen))
        (let ([p (product f id)])
          (for-each (lambda (n) (visit (car n))) (part-bom p))
          (set! ordered (cons p ordered)))))
    (define (net p)
      (let* ([id (part-id p)] [gross (hashtable-ref required id 0)]
             [allocated (if (equal? id sku) 0 (min gross (available id)))]
             [short (- gross allocated)])
        (require! (<= gross 1000000000) "quantity out of range" id)
        (for-each (lambda (n)
                    (hashtable-set! required (car n)
                      (+ (hashtable-ref required (car n) 0) (* short (cdr n)))))
                  (part-bom p))
        (row 'part id 'kind (part-kind p) 'gross gross 'allocated allocated 'net short)))
    (require! (and (fixnum? qty) (<= 1 qty 1000000)) "invalid production quantity")
    (require! (not (equal? "buy" (part-kind (product f sku)))) "cannot manufacture purchased parts")
    (visit sku)
    (hashtable-set! required sku qty)
    (reverse (fold-left (lambda (xs p) (cons (net p) xs)) '() ordered)))

  ;; A first article is physically separated from the rest of the order.
  (define (batches qty size first?)
    (let loop ([n qty] [trial first?] [out '()])
      (if (zero? n) (reverse out)
          (let ([amount (if trial 1 (min n size))])
            (loop (- n amount) #f (cons amount out)))))))
