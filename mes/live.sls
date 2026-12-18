(library (mes live)
  (export serve! serve-with-ready! serve-requests! send-request production-control)
  (import (chezscheme) (swish erlang) (swish gen-server) (swish io)
          (mes engine) (mes journal) (mes protocol) (mes production))

  ;; No synthetic timer in live mode. The caller receives the committed work
  ;; and can reconcile outstanding tokens via status and the events cursor.
  (define (live-device time actions) actions)

  (define (start-writer dispatch watchdog?)
    ;; Swish timeouts are relative. Recompute from an absolute deadline
    ;; after every call so polling cannot postpone a boundary indefinitely.
    (define (delay-ms engine)
      (if watchdog? (engine '(watchdog)) 'infinity))
    (define (init engine) (vector 'ok engine))
    (define (handle-call line from engine)
      (let ([result (engine line)])
        (vector 'reply result engine (delay-ms engine))))
    (define (handle-cast msg engine) (vector 'no-reply engine (delay-ms engine)))
    (define (handle-info msg engine) (vector 'no-reply engine (delay-ms engine)))
    (define (terminate reason engine) 'ok)
    (match (gen-server:start&link #f dispatch)
      [#(ok ,writer) writer]
      [,reason (error 'serve! "cannot start writer" reason)]))

  (define (write-line op text)
    (put-bytevector op (string->utf8 text))
    (put-u8 op 10)
    (flush-output-port op))

  ;; Only a newline-terminated request can have effects. Bound input per client.
  (define (read-request ip)
    (let-values ([(op bytes) (open-bytevector-output-port)])
      (let loop ([size 0])
        (let ([b (get-u8 ip)])
          (cond
            [(eof-object? b) b]
            [(and (= b 10) (= size 0)) ""]
            [(= b 10) (get-string-all (open-bytevector-input-port (bytes)
                                       (make-transcoder (utf-8-codec) 'none 'raise)))]
            [(>= size 65536) (error 'read-request "frame exceeds 64 KiB")]
            [else (put-u8 op b) (loop (+ 1 size))])))))

  (define (serve-client writer ip op)
    (guard (e [else (void)]) ; broken, oversized or invalid UTF-8 connection
      (let loop ()
        (let ([line (read-request ip)])
          (unless (eof-object? line)
            (write-line op (render-json (gen-server:call writer line 'infinity)))
            (loop)))))
    (close-port ip)
    (close-port op))

  (define (serve! model db port)
    (serve-with-ready! model db port
      (lambda (actual)
        (printf "{\"port\":~a}\n" actual)
        (flush-output-port (current-output-port)))))

  (define (serve-with-ready! model db port ready!)
    (require-file-journal! db)
    (let ([engine (restore-engine model db 'live erlang:now live-device)])
      (serve-requests! (lambda (line) (handle-request model db engine line))
                       port (lambda (actual control) (ready! actual)))))

  ;; The control closure is local to Studio. TCP clients can only send strings.
  (define (serve-requests! dispatch port ready!)
    (when production? (error 'serve! "生产模式禁止直接连接 TCP 写入端口"))
    (let* ([writer (start-writer dispatch #f)]
           [listener (listen-tcp "127.0.0.1" port self)])
      (ready! (listener-port-number listener)
              (lambda (msg) (gen-server:call writer msg 'infinity)))
      (let loop ()
        (receive
          [#(accept-tcp ,@listener ,ip ,op)
           (spawn (lambda () (serve-client writer ip op)))
           (loop)]
          [#(accept-tcp-failed ,@listener ,who ,code)
           (error 'serve! "accept failed" who code)]))))

  ;; In production only the in-process HTTP handler can reach this writer.
  ;; No TCP socket, including a random loopback port, is ever opened.
  (define (production-control dispatch)
    (let ([writer (start-writer dispatch #t)])
      (lambda (msg) (gen-server:call writer msg 'infinity))))

  (define (send-request port text)
    (let-values ([(ip op) (connect-tcp "127.0.0.1" port)])
      (let ([in (transcoded-port ip (make-transcoder (utf-8-codec)))])
        (dynamic-wind void
          (lambda ()
            (write-line op (render-json (parse-json text)))
            (let ([line (get-line in)])
              (when (eof-object? line) (error 'send-request "connection closed without a reply"))
              (parse-json line)))
          (lambda () (close-port in) (close-port op))))))
)
