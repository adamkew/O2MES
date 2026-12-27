;; A permission to substitute is an installed quality decision, never an
;; attribute of the candidate factory. Only the release audit consumes it.
(library (mes factory inspection-source)
  (export inspection-file (rename (file? inspection-file?)) inspection-origin inspection-kind inspection-stamp check-inspection-files!
          installed-approvals)
  (import (chezscheme) (mes factory data) (only (mes metamodel) valid-id? read-one))

  (define (name? s) (and (valid-id? s) (not (equal? s "-"))))
  (define (revision? n) (and (fixnum? n) (<= 1 n 2147483647)))
  (define (digest? s)
    (and (string? s) (= 64 (string-length s))
         (for-all (lambda (c) (or (char<=? #\0 c #\9) (char<=? #\a c #\f))) (string->list s))))
  (define (inspection-file s)
    (let ([files (assq 'files s)])
      (and files (pair? (cdr files))
           (let ([d (cadr files)]) (list 'inspection-file (get d 'document) (get d 'revision) (get d 'digest))))))
  (define (file? d)
    (and (list? d) (= 4 (length d)) (eq? 'inspection-file (car d))
         (name? (cadr d)) (revision? (caddr d)) (digest? (cadddr d))))
  (define (check-inspection-files! definitions)
    (define seen (make-hashtable equal-hash equal?))
    (for-each (lambda (s)
      (let ([d (inspection-file s)])
        (when d
          (require! (file? d) "检验文件须提供文件编号、版次和小写 SHA-256" (get s 'id))
          (let ([key (list (cadr d) (caddr d))])
            (require! (equal? d (hashtable-ref seen key d)) "同一检验文件版次对应不同内容" key)
            (hashtable-set! seen key d))))) definitions))

  ;; Generated continuity points also carry recipe/step. They must not pass
  ;; for either an ordinary or a batch definition.
  (define (inspection-kind control s)
    (cond [(and control (assq 'continuity control)) 'continuity]
          [(assq 'recipe s) 'specification]
          [else 'standard]))
  (define (inspection-origin control s)
    (cons (inspection-kind control s)
      (append (map (lambda (k) (get s k)) '(id type revision unit lower upper gauge))
              (cond [(inspection-file s) => list] [else '()]))))

  ;; Scalar provenance on measurements is derived from the assigned plan,
  ;; never from the measurement command or the current approval directory.
  (define (inspection-stamp control s)
    (define d (inspection-file s))
    (row 'spec_source (symbol->string (inspection-kind control s))
         'source_document (and d (cadr d)) 'source_revision (and d (caddr d))
         'source_digest (and d (cadddr d))))

  ;; Approvals are directional and non-transitive. Each names the two exact
  ;; engineering definitions (not just their names or document fingerprints).
  (define (endpoint? x)
    (and (list? x) (= 9 (length x)) (memq (car x) '(standard specification))
         (name? (cadr x)) (valid-id? (caddr x)) (revision? (cadddr x))
         (name? (list-ref x 4)) (fixnum? (list-ref x 5)) (fixnum? (list-ref x 6))
         (<= (list-ref x 5) (list-ref x 6)) (name? (list-ref x 7)) (file? (list-ref x 8))))
  (define (make-approval-lookup data now)
    (define approvals (make-hashtable equal-hash equal?))
    (define ids (make-hashtable string-hash string=?))
    (define (add! r)
      (require! (and (list? r) (= 10 (length r)) (eq? 'approved (car r))
                     (for-all name? (list (cadr r) (caddr r) (cadddr r) (list-ref r 4) (list-ref r 5)))
                     (not (equal? (caddr r) (cadddr r)))
                     (fixnum? (list-ref r 6)) (<= 1 (list-ref r 6) now))
                "替代检验批准记录无效，须提前独立批准")
      (let* ([key (list-tail r 7)] [scope (car key)] [a (cadr key)] [b (caddr key)])
        (require! (and (list? scope) (= 10 (length scope)) (eq? 'scope (car scope))
                       (for-all name? (list-head (cdr scope) 8)) (revision? (list-ref scope 9))
                       (endpoint? a) (endpoint? b)
                       ;; A different body of the same local definition needs
                       ;; a new revision, even under an exception.
                       (or (not (eq? (car a) (car b)))
                           (and (eq? (car a) 'specification)
                                (not (equal? (list-ref scope 6) (list-ref scope 7))))
                           (not (= (cadddr a) (cadddr b))))
                       (equal? (cadr a) (cadr b)) (equal? (list-ref a 4) (list-ref b 4))
                       (<= (list-ref a 5) (list-ref b 5) (list-ref b 6) (list-ref a 6))
                       (not (hashtable-contains? ids (cadr r))) (not (hashtable-contains? approvals key)))
                  "替代检验批准范围无效、重复或放宽限值" (cadr r))
        (hashtable-set! ids (cadr r) #t) (hashtable-set! approvals key r)))
    (require! (and (list? data) (pair? data) (eq? 'inspection-approvals-v1 (car data))) "检验替代批准目录无效")
    (for-each add! (cdr data))
    (lambda (scope old new)
      (let ([r (hashtable-ref approvals (list scope old new) #f)])
        ;; Return an independent copy for the release evidence, never the
        ;; registry's mutable pairs or strings.
        (and r (parameterize ([print-length #f] [print-level #f] [print-graph #f] [print-unicode #t])
                 (format "~s" r))))))
  (define path (path-build (caar (library-directories)) "metamodels/inspection-approvals.scm"))
  ;; One immutable view per audit. A later release, including rollback,
  ;; must not reuse an approval removed since the last review.
  (define (installed-approvals)
    (define (load-catalog)
      (guard (e [else (error 'factory "检验替代批准目录不可读或不是单一表达式")])
        (call-with-input-file path (lambda (p) (read-one p path)))))
    (define installed
      (delay (make-approval-lookup (load-catalog) (time-second (current-time 'time-utc)))))
    (lambda (scope old new)
      (and (endpoint? old) (endpoint? new) ((force installed) scope old new)))))
