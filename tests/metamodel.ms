(import (chezscheme) (swish mat) (mes metamodel))

(define (reject thunk) (assert (guard (e [else #t]) (thunk) #f)))

(define stock
  (compile-schema
    '(metamodel warehouse 1
       (entity warehouse "库区" (contains bins bin 1 2) (contains items item 0 *))
       (entity bin "库位" (field id "库位号" id))
       (entity item "料箱" (field id "料箱号" id) (field bin "库位" (ref bin))
         (field qty "数量" (integer 0 10) 1)))))

(mat forward-reference-and-default (schema)
  (assert (equal? (validate-instance stock '(warehouse (item "I" "B") (bin "B")))
                  '(warehouse (bin "B") (item "I" "B" 1)))))

(mat instance-multiplicity-reference-and-range (schema)
  (for-each (lambda (m) (reject (lambda () (validate-instance stock m))))
    '((warehouse) (warehouse (bin "A") (bin "B") (bin "C"))
      (warehouse (bin "A") (item "I" "B")) (warehouse (bin "A") (item "I" "A" 11)))))

(mat invalid-schema (schema)
  (for-each (lambda (s) (reject (lambda () (compile-schema s))))
    '((metamodel test 1 (entity x "X" (contains xs x 0 *)))
      (metamodel test 1 (entity x "X" (field a "A" id) (field a "X" id)))
      (metamodel test 1 (entity x "X" (field a "A" (ref missing))))
      (metamodel test 1 (entity x "X" (field a "A" (integer 9 1))))
      (metamodel test 1 (entity x "X" (field a "A" (integer 0 1) 2)))
      (metamodel test 1 (entity x "X" (contains xs y 2 1)) (entity y "Y" (field id "Y" id)))
      (metamodel test 1 (entity x "X" (field a "A" id)) (entity y "Y" (field a "A" id))))))

(mat duplicate-machine-event (schema)
  (reject (lambda ()
    (compile-schema '(metamodel graph 1 (entity x "X" (node machine ("go" "走") ("go" "行"))
                                         (field id "X" id)))))))
