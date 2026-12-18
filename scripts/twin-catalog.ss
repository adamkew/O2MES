;; The browser and Chez compiler read exactly the same installed profiles.
(import (chezscheme))
(define (emit x)
  (cond [(string? x) (write x)]
        [else (display "[")
          (unless (null? x)
            (emit (car x))
            (for-each (lambda (v) (display ",") (emit v)) (cdr x)))
          (display "]")]))
(parameterize ([print-unicode #t])
  (emit (call-with-input-file "assets/twins/catalog.scm" read)))
