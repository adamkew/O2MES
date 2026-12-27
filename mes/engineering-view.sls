;; A short-lived, verified input shared by the readers in one comparison.
;; Never accept an independently supplied pair of package and query.
(library (mes engineering-view)
  (export make-engineering-view view-source view-query)
  (import (chezscheme) (only (mes factory model) factory?)
          (only (mes engineering-query) make-engineering-query)
          (only (mes engineering-change) rebuild-engineering))
  (define-record-type (view make-view view?)
    (sealed #t) (opaque #t) (fields original query))
  (define (detach x)
    (cond [(pair? x) (cons (detach (car x)) (detach (cdr x)))]
          [(string? x) (string->immutable-string x)] [else x]))
  (define (make-engineering-view source)
    (let* ([original (detach source)]
           [f (if (factory? original) original (rebuild-engineering original))])
      (make-view original (make-engineering-query f))))
  (define (view-source v) (detach (view-original v))))
