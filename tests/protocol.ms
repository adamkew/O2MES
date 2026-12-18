(import (chezscheme) (swish mat) (swish json) (tests support)
        (mes engine) (mes protocol) (mes model) (mes journal))

(define model (read-model "examples/plant.scm"))

(define (with-runtime test)
  (with-journals ([db (open-journal ":memory:" (model->datum model) 'live)])
    (define runtime (restore-engine model db 'live (lambda () 10) (lambda (at actions) actions)))
    (define (ask line)
      (parse-json (render-json (handle-request model db runtime line))))
    (test ask db)))

(mat reject-malformed-requests (protocol)
  (with-runtime
    (lambda (ask db)
      (for-each (lambda (data) (assert (not (json:ref (ask data) 'ok #t))))
        '("" "null" "[]" "{bad}" "{\"query\":\"status\",\"command\":[]}"
          "{\"id\":\"\",\"command\":[\"block\",\"QA\"]}"
          "{\"id\":\"a\",\"command\":[\"release\",\"X\",\"none\"]}"
          "{\"query\":\"events\",\"after\":-1}"
          "{\"query\":\"events\",\"afetr\":5}"))
      (assert (equal? (journal-history db) '())))))

(mat event-cursor-pagination (protocol)
  (with-runtime
    (lambda (ask db)
      (do ([n 1 (+ 1 n)]) [(> n 260)]
        (let* ([cmd (list (if (odd? n) "block" "unblock") "QA")]
               [req (json:make-object [id (number->string n)] [command cmd])]
               [response (ask (render-json req))])
          (assert (eqv? (json:ref response 'last_seq #f) n))))
      (let ([page (json:ref (ask "{\"query\":\"events\"}") 'events #f)]
            [rest (json:ref (ask "{\"query\":\"events\",\"after\":256}") 'events #f)])
        (assert (= 256 (length page)))
        (assert (equal? (map (lambda (e) (json:ref e 'seq #f)) rest) '(257 258 259 260)))))))
