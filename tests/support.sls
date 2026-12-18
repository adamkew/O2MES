(library (tests support)
  (export with-journals)
  (import (chezscheme) (only (mes journal) close-journal!))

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
