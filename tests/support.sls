(library (tests support)
  (export with-journals factory-diagnostic)
  (import (chezscheme) (only (mes journal) close-journal!))

  (define (factory-diagnostic thunk)
    (guard (e [(and (who-condition? e) (eq? (condition-who e) 'factory)
                    (irritants-condition? e) (pair? (condition-irritants e)))
               (car (condition-irritants e))])
      (thunk)
      (error 'factory-diagnostic "expected a rejected factory")))

  ;; A failed mat does not stop the suite. Release each SQLite actor before
  ;; the next test, including when a later journal could not be opened.
  (define-syntax with-journals
    (syntax-rules ()
      [(_ () body ...) (let () body ...)]
      [(_ ([db opener] rest ...) body ...)
       (let ([db opener])
         (dynamic-wind void
           (lambda () (with-journals (rest ...) body ...))
           (lambda () (close-journal! db))))])))
