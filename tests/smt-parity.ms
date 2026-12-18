(import (chezscheme) (swish mat) (tests factory-parity))
(register-parity! "smt" (map (lambda (i) (format "E~2,'0d" (+ 1 i))) (iota 13)))
