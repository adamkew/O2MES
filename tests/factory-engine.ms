(import (chezscheme) (swish mat) (tests factory-parity))
(register-parity! "factory"
  (append (map (lambda (n) (format "S~2,'0d" (+ 1 n))) (iota 20))
          '("P19" "P20" "P21" "P22" "O01")))
