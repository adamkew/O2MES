(library (mes factory inspection)
  (export reading-position inspection-result inspection-progress expand-inspection)
  (import (chezscheme) (mes factory data) (mes factory business))

  (define (reading-position control qty positions)
    (let ([n (if (null? positions) 0 (car positions))])
      (require! (and (<= (length positions) 1) (fixnum? n)
                     (if (equal? (get control 'sampling) "batch") (zero? n) (<= 1 n qty)))
                "检验方式与件序号不符" n)
      n))

  ;; Input is newest first. Only the latest reading of a (feature, piece)
  ;; pair contributes. Two failures on the same piece are one defective unit.
  (define (coverage records)
    (define positions (make-eqv-hashtable))
    (define seen (make-hashtable equal-hash equal?))
    (define bad (make-eqv-hashtable))
    (define failures '())
    (for-each
      (lambda (x)
        (let* ([pos (get x 'piece)] [key (cons pos (get x 'characteristic))])
          (unless (hashtable-contains? seen key)
            (hashtable-set! seen key #t)
            (hashtable-set! positions pos #t)
            (when (positive? (get x 'failed))
              (hashtable-set! bad pos #t)
              (set! failures (cons (get x 'failed) failures)))))) records)
    (values (hashtable-size positions) seen bad failures))
  (define (required control qty)
    (case (string->symbol (get control 'sampling))
      [(all) qty] [(sample) (min qty (get control 'count))] [else 1]))

  ;; A strengthening is latched on the attempt, not on the mutable latest
  ;; reading. Correction or recovery must never silently reduce coverage.
  (define (expand-inspection control qty records)
    (and (equal? (get control 'sampling) "sample") (assq 'qualityRule control)
         (let-values ([(n seen bad failures) (coverage records)])
           (let ([q (get control 'qualityRule)])
             (and (rules-pass? (get q 'predicate)
                    (row 'sampling "sample" 'qty qty 'failed (hashtable-size bad) 'measured n))
                  (equal? (get q 'effect) "expand-all")
                  (put control 'sampling "all" 'expandedBy (get (car records) 'reference)))))))
  (define (inspection-progress c qty records)
    (define mode (get c 'sampling))
    (define q (and (assq 'qualityRule c) (get c 'qualityRule)))
    (let-values ([(n seen bad failures) (coverage records)])
      (let* ([expected (max n (required c qty))]
             [left (- (* expected (length (get c 'standards))) (hashtable-size seen))])
        (row 'sampling mode 'required expected 'measured n 'failed (hashtable-size bad)
             'remaining left 'blocked (positive? left) 'rule (and q (get q 'id))
             'revision (and q (get q 'revision)) 'expanded_by (and (assq 'expandedBy c) (get c 'expandedBy))
             'remaining_checks
             (if (and (equal? mode "all") (positive? left))
                 (map (lambda (spec)
                        (let ([id (get spec 'id)])
                          (row 'characteristic id 'pieces
                            (filter (lambda (pos) (not (hashtable-contains? seen (cons pos id))))
                                    (map add1 (iota qty)))))) (get c 'standards)) '())))))

  (define (inspection-result control qty records)
    (define mode (get control 'sampling))
    (let-values ([(n seen bad failures) (coverage records)])
      (and (>= n (required control qty))
           (= (hashtable-size seen) (* (length (get control 'standards)) n))
           (let* ([partial? (and (equal? mode "sample") (< n qty))]
                  [failed (cond [(null? failures) 0] [partial? qty]
                                [(equal? mode "batch") (if (null? (cdr failures)) (car failures) qty)]
                                [else (hashtable-size bad)])])
             (row 'failed failed 'reference (get (car records) 'reference)
                  'rejected (if (or partial? (equal? mode "batch")) '()
                                (list-sort < (vector->list (hashtable-keys bad)))))))))
)
