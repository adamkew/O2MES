(library (mes production)
  (export production? gateway-authorized?)
  (import (chezscheme))

  ;; The mode is process-wide. A misspelled production flag must never
  ;; silently start the unauthenticated demonstration server.
  (define production?
    (let ([mode (getenv "O2MES_PRODUCTION")])
      (cond [(or (not mode) (equal? mode "0")) #f]
            [(equal? mode "1") #t]
            [else (error 'studio "O2MES_PRODUCTION must be 0 or 1")])))
  (define credential
    (and production?
      (let ([token (getenv "O2MES_GATEWAY_SECRET")])
        (unless (and token (<= 32 (string-length token) 512)
                     (for-all (lambda (c) (<= 33 (char->integer c) 126)) (string->list token)))
          (error 'studio "production requires O2MES_GATEWAY_SECRET (32-512 visible ASCII characters)"))
        (string-append "Bearer " token))))
  (define (gateway-authorized? header)
    (or (not production?)
        (and (string? header) (= (string-length header) (string-length credential))
             (let loop ([i 0] [diff 0])
               (if (= i (string-length credential)) (zero? diff)
                   (loop (+ i 1) (bitwise-ior diff
                     (bitwise-xor (char->integer (string-ref credential i))
                                  (char->integer (string-ref header i)))))))))))
