;; Offline proposal tool. Reads local data; no write, service or publication.
(import (chezscheme) (swish imports))
(library-directories (cons (cd) (library-directories)))
(import (mes recipe-family) (mes factory model) (only (mes metamodel) read-one)
        (only (mes engineering-query) make-engineering-query) (only (mes engineering-batches) batch-review)
        (only (mes engineering-feeds) feed-review))
(define (datum file) (call-with-input-file file (lambda (p) (read-one p file))))
(define (usage)
  (error 'recipe-family "extract FACTORY GROUPS | stats FACTORY BOOK | base FACTORY BOOK | build BASE BOOK | preview FACTORY OLD NEW | render FACTORY OLD NEW"))
;; Count the complete normalized draft, including the empty route headers,
;; names, revisions and every argument, not just the shorter template.
(define (stats f book)
  (define source (factory-datum f))
  (define base (family-base f book))
  (define (bytes x) (bytevector-length (string->utf8 (format "~s" x))))
  (define (ops x) (apply append (map cdddr (rows 'recipe (cdddr x)))))
  (define (describe family)
    (define steps (cdr (cadddr family)))
    (define variants (cddddr family))
    (define ids (map cadr variants))
    (define routes (filter (lambda (r) (member (cadr r) ids)) (rows 'recipe (cdddr source))))
    ;; Marginal cost excludes the one common worksheet header. Negative
    ;; savings identify families whose parameter table costs more than it saves.
    (define saved (- (bytes routes) (bytes (map (lambda (r) (list-head r 3)) routes)) (bytes family) 1))
    (list (cadr family) (length variants) (length steps) (length (cdddr (car variants))) saved))
  (define templates (apply append (map (lambda (f) (cdr (cadddr f))) (cddr book))))
  `((operations ,(length (ops source))) (standalone ,(length (ops base)))
    (templates ,(length templates)) (arguments ,(apply + (map (lambda (v) (length (cdddr v)))
                                                       (apply append (map cddddr (cddr book))))))
    (native-bytes ,(bytes source)) (worksheet-and-base-bytes ,(+ (bytes book) (bytes base)))
    (families (name variants steps parameters saved-bytes) ,@(map describe (cddr book)))))
;; A pin replacing `inherit` can change future maintenance even when its
;; value today is identical. Show that decision separately from native diffs.
(define (worksheet-changes old new)
  (define (bindings a b)
    (define changed (filter values (map (lambda (p)
      (let ([next (cadr (assoc (car p) (cdddr b)))])
        (and (not (equal? (cadr p) next)) (list (car p) (cadr p) next)))) (cdddr a))))
    (and (pair? changed) (cons (cadr a) changed)))
  (define (compare a b)
    (define times (filter values (map (lambda (i x y)
      (define (timing op) (list (list-ref op 3) (list-ref op 4)))
      (and (not (equal? (timing x) (timing y))) (list 'step (+ i 1) (timing x) (timing y))))
      (iota (length (cdr (cadddr a)))) (cdr (cadddr a)) (cdr (cadddr b)))))
    (and (not (equal? a b)) (cons* (cadr a) (caddr a) (caddr b)
      (append times (filter values (map bindings (cddddr a) (cddddr b)))))))
  (filter values (map compare (cddr old) (cddr new))))
(define (run args)
  (unless (memv (length args) '(3 4)) (usage))
  (let ([mode (car args)] [source (cadr args)] [input (datum (caddr args))])
    (if (= 3 (length args))
        (cond [(equal? mode "extract") (extract-families (read-factory source) input)]
              [(equal? mode "stats") (stats (read-factory source) input)]
              [(equal? mode "base") (family-base (read-factory source) input)]
              [(equal? mode "build") (factory-datum (build-families (datum source) input))]
              [else (usage)])
        (let ([new (datum (cadddr args))])
          (define f (read-factory source))
          (let-values ([(candidate changes) (preview-families f input new)])
            (cond [(equal? mode "preview")
                   (let* ([a (make-engineering-query f)] [b (make-engineering-query candidate)]
                          [warning (batch-review a b)] [feeds (feed-review a b)])
                     `((worksheet ,@(worksheet-changes input new)) (operations ,@changes)
                       ,@(if warning `((batch-review ,@warning)) '())
                       ,@(if feeds `((feed-review ,@feeds)) '())))]
                  [(equal? mode "render") (factory-datum candidate)]
                  [else (usage)]))))))
(parameterize ([print-length #f] [print-level #f] [print-graph #f] [print-unicode #t])
  (pretty-print (run (command-line-arguments))))
