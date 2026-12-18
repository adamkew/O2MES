#!chezscheme
;; One local Swish client per isolated lab session. MQTT carries commands,
;; UA publishes an atomic process snapshot and FC03 supplies logistics.
(import (chezscheme))
(define swish (path-build (current-directory) ".runtime/adamkew-swish/build"))
(library-directories (list (current-directory) (path-build swish "release/lib")))
(import (swish mqtt) (swish modbus) (swish opc-ua) (swish json)
        (only (swish erlang) match on-exit))
(define host "127.0.0.1")
(define json-in (json:read-options [json5? #f]))
(define (decode x) (json:string->object x json-in))
(define (write-reply x)
  (display (json:object->string x #f (json:write-options [json5? #f])))
  (newline)
  (flush-output-port (current-output-port)))
(define (field obj k) (json:ref obj k #f))
(define (exchange client topic reply msg ua-port mb-port)
  (define seq (field msg 'seq))
  (define mid (mqtt-publish-json client topic msg 1 #f))
  ;; Wait for both PUBACK and application response. Duplicated QoS 1
  ;; responses cannot advance the simulation or satisfy a newer command.
  (let loop ([ack #f] [response #f])
    (if (and ack response)
        (let* ([node "ns=2;s=Line/Snapshot"]
               [variant (opc-ua:read-local (path-build swish "opc-ua/swish-opc-ua-read") ua-port node 5000)]
               [snapshot (decode (field variant 'Body))]
               [regs (vector->list (modbus:read-holding-registers host mb-port 41 0 16))])
          (unless (and (= seq (field snapshot 'seq) (car regs))
                       (equal? (field msg 'session) (field snapshot 'session))
                       (equal? (field response 'sim) (field snapshot 'sim))
                       (= (field response 'stamp) (cadr regs)))
            (error 'industrial "inconsistent field snapshots"))
          (write-reply (json:make-object [mid mid] [mqtt response] [node node] [opcua snapshot] [registers regs])))
        (let ([e (mqtt-receive client)])
          (match e
            [#(published ,@mid) (loop #t response)]
            [#(message ,@reply ,_ ,_ ,retained)
             (let ([r (mqtt-message-json e)])
               (unless (and (not retained) (equal? (field msg 'session) (field r 'session))
                            (<= (field r 'seq) seq)) (error 'industrial "unexpected MQTT response"))
               (when (field r 'error) (error 'industrial (field r 'error)))
               (loop ack (if (= seq (field r 'seq)) r response)))]
            [,_ (error 'industrial "lost broker" e)])))))
(mqtt-load! (or (getenv "SWISH_MQTT_MODULE")
                (path-build swish (if (memq (machine-type) '(a6osx ta6osx arm64osx tarm64osx))
                                      "release/bin/mqtt-osi.dylib" "release/bin/mqtt-osi.so"))))
(match (command-line-arguments)
  [(,broker ,ua ,mb ,session)
   (let* ([base (string-append "o2mes/" session)]
          [topic (string-append base "/command")] [reply (string-append base "/receipt")]
          [client (mqtt-open host (string->number broker) (mqtt-options [client-id session] [keepalive 5]))])
     (on-exit (mqtt-close client)
       (unless (equal? (mqtt-receive client) '#(connected 0)) (error 'industrial "MQTT unavailable"))
       (let ([mid (mqtt-subscribe client reply 1)])
         (unless (equal? (mqtt-receive client) (vector 'subscribed mid 1)) (error 'industrial "QoS 1 denied")))
       (write-reply (json:make-object [ready session]))
       (let loop ()
         (let ([line (get-line (current-input-port))])
           (unless (eof-object? line)
             (exchange client topic reply (decode line) (string->number ua) (string->number mb))
             (loop))))))]
  [,_ (error 'industrial "expected MQTT UA MODBUS SESSION")])
