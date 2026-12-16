(library (mes calendar)
  (export make-calendar calendar-empty? schedule! calendar-pop! read-scenario read-scenario-port)
  (import (rnrs))

  ;; Leftist min-heap. Only the right spine is traversed during a merge.
  ;; The insertion ordinal makes equal-time events FIFO, including new
  ;; events scheduled by an event handler at the current virtual time.
  (define-record-type node (fields rank ordinal item left right))
  (define (rank h) (if h (node-rank h) 0))
  (define (earlier? a b)
    (let ([t1 (car (node-item a))] [t2 (car (node-item b))])
      (or (< t1 t2) (and (= t1 t2) (< (node-ordinal a) (node-ordinal b))))))

  (define (merge-heaps a b)
    (cond
      [(not a) b]
      [(not b) a]
      [(earlier? b a) (merge-heaps b a)]
      [else
       (let ([x (node-left a)] [y (merge-heaps (node-right a) b)])
         (if (< (rank x) (rank y))
             (make-node (+ 1 (rank x)) (node-ordinal a) (node-item a) y x)
             (make-node (+ 1 (rank y)) (node-ordinal a) (node-item a) x y)))]))

  (define-record-type (calendar new-calendar calendar?)
    (fields (mutable root) (mutable ordinal) (mutable now)))
  (define (make-calendar) (new-calendar #f 0 0))
  (define (calendar-empty? q) (not (calendar-root q)))

  (define (check-item who at id command)
    (unless (and (integer? at) (exact? at) (<= 0 at 9223372036854775807))
      (error who "expected a nonnegative signed 64-bit millisecond timestamp"))
    (unless (and (string? id) (> (string-length id) 0))
      (error who "expected a nonempty request id"))
    (unless (and (pair? command) (list? command))
      (error who "expected a nonempty command list" id)))

  (define (schedule! q at id command)
    (check-item 'schedule! at id command)
    (when (< at (calendar-now q))
      (error 'schedule! "cannot schedule in the past" at (calendar-now q)))
    (let ([n (calendar-ordinal q)])
      (calendar-root-set! q
        (merge-heaps (calendar-root q) (make-node 1 n (list at id command) #f #f)))
      (calendar-ordinal-set! q (+ n 1))))

  (define (calendar-pop! q)
    (let ([h (calendar-root q)])
      (unless h (error 'calendar-pop! "empty calendar"))
      (calendar-root-set! q (merge-heaps (node-left h) (node-right h)))
      (calendar-now-set! q (car (node-item h)))
      (node-item h)))

  ;; Chez can read graph labels. list? alone misses cycles via an argument
  ;; (e.g. #0=(release #0#)). Do not pass recursive data on to the journal.
  (define (check-data datum)
    (let ([marks (make-eq-hashtable)])
      (let visit ([x datum])
        (cond
          [(or (pair? x) (vector? x))
           (case (hashtable-ref marks x #f)
             [(done) (values)]
             [(active) (error 'read-scenario "cyclic scenario data")]
             [else
              (hashtable-set! marks x 'active)
              (if (pair? x)
                  (begin (visit (car x)) (visit (cdr x)))
                  (vector-for-each visit x))
              (hashtable-set! marks x 'done)])]
          [(not (or (null? x) (symbol? x) (string? x) (number? x)
                    (boolean? x) (char? x) (bytevector? x)))
           (error 'read-scenario "unsupported scenario datum")]))))

  (define (read-scenario path)
    (call-with-port
      (open-file-input-port path (file-options) (buffer-mode block)
                            (make-transcoder (utf-8-codec) 'none 'raise))
      (lambda (port) (read-scenario-port port path))))

  (define (read-scenario-port port origin)
    (define seen (make-hashtable string-hash string=?))
    (define (entry form)
      (unless (and (list? form) (= 4 (length form)) (eq? 'at (car form)))
        (error 'read-scenario "expected (at time-ms request-id command)" origin))
      (let ([id (caddr form)])
        (check-item 'read-scenario (cadr form) id (cadddr form))
        (when (char=? #\@ (string-ref id 0))
          (error 'read-scenario "reserved request id" id))
        (when (hashtable-contains? seen id)
          (error 'read-scenario "duplicate request id" id))
        (hashtable-set! seen id #t)
        (cdr form)))
    (let ([datum (get-datum port)])
      (unless (and (pair? datum) (eq? (car datum) 'scenario) (list? datum)
                   (eof-object? (get-datum port)) (port-eof? port))
        (error 'read-scenario "expected one (scenario ...) expression" origin))
      (check-data datum)
      (map entry (cdr datum))))
)
