#!chezscheme
(library (mes http)
  (export serve-http!)
  (import (chezscheme) (swish erlang) (swish http) (swish io)
          (swish json) (swish pregexp) (swish string-utils) (mes production))

  ;; Swish 3.0 http:configure-server binds "::". Use its HTTP helpers over
  ;; an IPv4 loopback listener so the local control API stays off the LAN.
  (define mime-types
    '(("html" . "text/html; charset=utf-8")
      ("js" . "text/javascript; charset=utf-8")
      ("mjs" . "text/javascript; charset=utf-8")
      ("css" . "text/css; charset=utf-8")
      ("wasm" . "application/wasm")
      ("glb" . "model/gltf-binary")
      ("svg" . "image/svg+xml")
      ("ico" . "image/x-icon")
      ("woff2" . "font/woff2")
      ("png" . "image/png")))

  (define (json-result status obj)
    (list status "application/json; charset=utf-8"
      (json:object->bytevector obj #f (json:write-options [json5? #f]))))

  (define (reject status reason)
    (json-result status (json:make-object [ok #f] [error reason])))

  (define (asset root path)
    (let* ([file (if (equal? path "/") "index.html" (substring path 1 (string-length path)))]
           [mime (assoc (path-extension file) mime-types)])
      ;; Flat build directory. No URL decoding, path separators or symlinks.
      (if (and mime (pregexp-match (re "^[A-Za-z0-9_-][.A-Za-z0-9_-]*$") file)
               (stat-regular-file? (get-stat (path-combine root file) #f)))
          (list 200 (cdr mime) (read-file (path-combine root file)))
          (reject 404 "not found"))))

  (define (allowed? headers hosts method path)
    (let ([host (http:find-header 'host headers)]
          [origin (http:find-header 'origin headers)]
          [site (http:find-header 'sec-fetch-site headers)])
      (and (member host hosts)
           (or (not origin) (equal? origin (string-append "http://" host)))
           (or (not site) (member site '("same-origin" "none"))
               ;; A link to the UI may originate in a different application.
               (and (equal? method "GET") (not (starts-with? path "/api/"))
                    (equal? (http:find-header 'sec-fetch-mode headers) "navigate"))))))

  (define (read-target ip)
    (let-values ([(op bytes) (open-bytevector-output-port)])
      (let loop ([n 0])
        (when (> n 8192) (error 'http "request line too long"))
        (let ([b (get-u8 ip)])
          (cond
            [(and (eqv? b 13) (eqv? (get-u8 ip) 10))
             (split-n (utf8->string (bytes)) #\space 3)]
            [(and (fixnum? b) (<= 32 b 126)) (put-u8 op b) (loop (+ n 1))]
            [else (error 'http "invalid request line")])))))

  (define (read-body ip size)
    (get-string-all
      (open-bytevector-input-port (get-bytevector-exactly-n ip size)
        (make-transcoder (utf-8-codec) 'none 'raise))))

  (define (dispatch handler method path body)
    (guard (e [else (reject 500 "internal server error")])
      (let ([answer (handler method path body)])
        (json-result (if (json:ref answer 'ok #t) 200 400) answer))))

  (define (respond ip root hosts handler)
    (guard (e [else (reject 400 "invalid request")])
      (match (read-target ip)
        [(,method ,target "HTTP/1.1")
         (let* ([path (car (split-n target #\? 2))]
                [headers (http:read-header ip 32768)]
                [size (http:get-content-length headers)]
                [type (or (http:find-header 'content-type headers) "")])
           (cond
             [(not (allowed? headers hosts method path)) (reject 403 "forbidden origin or host")]
             [(and (starts-with? path "/api/")
                   (not (gateway-authorized? (http:find-header 'authorization headers))))
              (reject 403 "production API requires the local gateway")]
             [(or (not (starts-with? path "/")) (http:find-header 'transfer-encoding headers))
              (reject 400 "invalid target or transfer encoding")]
             [(and size (> size 1048576)) (reject 413 "body exceeds 1 MiB")]
             [(equal? method "GET")
              (cond
                [(and size (> size 0)) (reject 400 "unexpected request body")]
                [(starts-with? path "/api/") (dispatch handler 'GET path "")]
                [else (asset root path)])]
             [(not (and (equal? method "POST") (starts-with? path "/api/")))
              (reject 405 "method not allowed")]
             [(not (string-ci=? (trim-whitespace (car (split-n type #\; 2))) "application/json"))
              (reject 415 "expected application/json")]
             [(not (and size (> size 0))) (reject 400 "expected a nonempty body")]
             [else (dispatch handler 'POST path (read-body ip size))]))]
        [,_ (reject 400 "expected HTTP/1.1")])))

  (define (write-response op status type bytes)
    (http:write-status op status)
    (http:write-header op
      `(("Content-Type" . ,type) ("Content-Length" . ,(bytevector-length bytes))
        ;; The Studio can time an observed Execute interval without writing
        ;; an event or changing the deterministic body of a replay.
        ("X-O2MES-Time-Ms" . ,(number->string (erlang:now)))
        ("X-Content-Type-Options" . "nosniff") ("X-Frame-Options" . "DENY")
        ("Cache-Control" . "no-store") ("Connection" . "close")))
    (put-bytevector op bytes)
    (flush-output-port op))

  (define (client ip op root hosts handler)
    ;; One request per connection. Retain ownership of both ports until
    ;; the worker has stopped, including on timeout or a dropped client.
    (let* ([worker (spawn (lambda ()
                            (apply write-response op (respond ip root hosts handler))))]
           [ref (monitor worker)])
      (receive
        (after 60000 (kill worker 'kill))
        [`(DOWN ,@ref ,_ ,_) (void)])
      (force-close-output-port op)
      (close-port ip)))

  (define (serve-http! port directory handler)
    (unless (directory? directory) (error 'serve-http! "missing frontend build" directory))
    (let* ([listener (listen-tcp "127.0.0.1" port self)]
           [actual (listener-port-number listener)]
           [hosts (list (format "127.0.0.1:~d" actual) (format "localhost:~d" actual))])
      (printf "{\"port\":~d}\n" actual)
      (flush-output-port (current-output-port))
      (let loop ()
        (receive
          [#(accept-tcp ,@listener ,ip ,op)
           (spawn (lambda () (client ip op directory hosts handler)))
           (loop)]
          [#(accept-tcp-failed ,@listener ,who ,code)
           (error 'serve-http! "accept failed" who code)])))))
