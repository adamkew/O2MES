#!chezscheme
(import (chezscheme))
(define swish (path-build (current-directory) ".runtime/adamkew-swish/build"))
(library-directories (list (current-directory) (path-build swish "release/lib")))
(import (swish mqtt) (swish modbus) (swish opc-ua) (swish json)
        (only (swish erlang) erlang:now match on-exit) (mes shadow model))

(define (number x)
  (let ([n (string->number x)])
    (unless (and (fixnum? n) (>= n 0)) (error 'observe "invalid integer" x)) n))
(define (output line)
  (display line) (newline) (flush-output-port (current-output-port)))
(define (sample run seq address value)
  (let ([n (number seq)])
    (unless (> n 0) (error 'observe "expected positive observation sequence"))
    (output
      (json:object->string
        (json:make-object [schema_version "point-v1"] [run_id run]
          [event_id (format "~a:~a" run n)] [event_sequence n] [event_type "point_read"]
          [simulation_time_us (* (erlang:now) 1000)]
          [payload (json:make-object [address address] [value value])])
        #f (json:write-options [json5? #f])))))
(define (listen host port topic limit)
  (mqtt-load! (or (getenv "SWISH_MQTT_MODULE")
                  (path-build swish (if (memq (machine-type) '(a6osx ta6osx arm64osx tarm64osx))
                                        "release/bin/mqtt-osi.dylib" "release/bin/mqtt-osi.so"))))
  (let ([client (mqtt-open host port)])
    (on-exit (mqtt-close client)
      (unless (equal? (mqtt-receive client) '#(connected 0)) (error 'mqtt "connection failed"))
      (let ([mid (mqtt-subscribe client topic 1)])
        (match (mqtt-receive client)
          [#(subscribed ,@mid ,qos) (unless (memv qos '(0 1)) (error 'mqtt "subscription denied"))]
          [,_ (error 'mqtt "missing subscription ack")]))
      (let loop ([n 0])
        (when (or (zero? limit) (< n limit))
          (match (mqtt-receive client)
            [#(message ,_ ,bytes ,_ ,_)
             (let ([line (utf8->string bytes)])
               (unless (and (json:object? (strict-json line))
                            (not (exists (lambda (c) (memv c '(#\return #\newline))) (string->list line))))
                 (error 'mqtt "expected one JSON observation per publication"))
               (output line))]
            [,_ (error 'mqtt "subscription closed")])
          (loop (+ n 1)))))))
(match (command-line-arguments)
  [("mqtt" ,host ,port ,topic ,limit) (listen host (number port) topic (number limit))]
  [("modbus" ,run ,seq ,host ,port ,unit ,start ,count)
   (sample run seq (format "modbus://~a:~a/~a/holding/~a" host port unit start)
     (vector->list (modbus:read-holding-registers host (number port) (number unit) (number start) (number count))))]
  [("opcua" ,run ,seq ,port ,node)
   (sample run seq (format "opc.tcp://127.0.0.1:~a/~a" port node)
     (opc-ua:read-local (path-build swish "opc-ua/swish-opc-ua-read") (number port) node))]
  [,_ (error 'observe "expected mqtt HOST PORT TOPIC LIMIT | modbus RUN SEQ HOST PORT UNIT ADDRESS COUNT | opcua RUN SEQ PORT NODE")])
