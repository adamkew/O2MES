(import (chezscheme) (swish mat) (mes calendar))

(define (check v)
  (unless v (error 'calendar-test "check failed")))
(define (rejects thunk)
  (check (guard (ex [else #t]) (thunk) #f)))

(mat time-bounds-and-equal-time-fifo (calendar)
  (let ([q (make-calendar)])
    (check (calendar-empty? q))
    (rejects (lambda () (calendar-pop! q)))
    (for-each
      (lambda (at) (rejects (lambda () (schedule! q at "x" '(cmd)))))
      '(-1 1.0 1/2 "0" 9223372036854775808))
    (check (calendar-empty? q))
    (schedule! q 9223372036854775807 "last" '(cmd))
    (schedule! q 0 "x" '(release "one" "A"))
    (schedule! q 0 "y" '(block "资源"))
    (check (equal? '(0 "x" (release "one" "A")) (calendar-pop! q)))
    (schedule! q 0 "@internal" '(complete))
    (check (equal? '(0 "y" (block "资源")) (calendar-pop! q)))
    (check (equal? '(0 "@internal" (complete)) (calendar-pop! q)))
    (check (= 9223372036854775807 (car (calendar-pop! q))))
    (rejects (lambda () (schedule! q 1 "x" '(cmd))))
    (check (calendar-empty? q))))

(mat stable-sort-10000 (calendar)
  ;; Compare against stable sorting, deliberately producing many ties.
  (let ([q (make-calendar)]
        [items (map (lambda (i) (list (mod (* 97 i) 127) (number->string i) '(cmd)))
                    (iota 10000))])
    (for-each (lambda (item) (apply schedule! q item)) items)
    (for-each (lambda (expected) (check (equal? expected (calendar-pop! q))))
              (list-sort (lambda (a b) (< (car a) (car b))) items))
    (check (calendar-empty? q))))

(define (parse text)
  (let ([path (format "~a/mes-calendar-~a.scm" (or (getenv "TMPDIR") "/tmp")
                      (get-process-id))])
    (dynamic-wind
      (lambda () (call-with-output-file path (lambda (p) (display text p))))
      (lambda () (read-scenario path))
      (lambda () (delete-file path)))))

(mat read-scenario-file (calendar)
  (check (equal? (parse "(scenario (at 10 \"一\" (release \"X\" \"A\")) (at 0 \"b\" (cmd)))")
                 '((10 "一" (release "X" "A")) (0 "b" (cmd)))))
  (check (null? (parse "(scenario) ; no events"))))

(mat reject-invalid-or-cyclic-scenario (calendar)
  (for-each
    (lambda (text) (rejects (lambda () (parse text))))
    '("" "(not-scenario)" "(scenario) (scenario)" "(scenario) #!eof (more)"
      "(scenario (at 1))" "(scenario (on 1 \"x\" (step)))"
      "(scenario (at 1 \"x\" (step)) (at 2 \"x\" (end)))"
      "(scenario (at 0 \"@x\" (cmd)))" "(scenario (at 1 abc (cmd)))"
      "(scenario (at 3.0 \"x\" (cmd)))" "(scenario (at 1 \"\" (cmd)))"
      "(scenario (at 0 \"x\" ()))" "(scenario (at 0 \"x\" (bad . tail)))"
      "#0=(scenario . #0#)" "(scenario (at 0 \"x\" #0=(cmd #0#)))"
      "(scenario (at 0 \"x\" (cmd #0=#(#0#))))")))
