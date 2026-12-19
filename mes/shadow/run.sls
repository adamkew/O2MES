(library (mes shadow run)
  (export run-shadow audit-shadow session? shadow-catalog render)
  (import (chezscheme) (swish json) (mes shadow domain) (mes shadow model)
          (mes journal) (mes engine) (mes factory data))

  (define (session? x)
    (and (string? x) (<= 1 (string-length x) 64)
         (for-all (lambda (c) (or (char<=? #\a c #\z) (char<=? #\A c #\Z)
                                  (char<=? #\0 c #\9) (memv c '(#\- #\_))))
                  (string->list x))))
  (define (render obj) (json:object->string obj #f (json:write-options [json5? #f])))
  (define (store path value)
    (let ([temp (format "~a.~a.tmp" path (get-process-id))])
      (call-with-output-file temp (lambda (port) (display value port) (newline port)) 'replace)
      (rename-file temp path)))
  (define (folder root session)
    (require! (session? session) "invalid shadow session" session)
    (path-build root session))
  (define (shadow-catalog root)
    (define (report name)
      (guard (e [else #f])
        (and (session? name)
             (let* ([dir (folder root name)] [path (path-build dir "report.json")])
               (and (not (file-symbolic-link? dir)) (file-regular? path)
                    (not (file-symbolic-link? path))
                    (let ([obj (read-json path)])
                      (and (eqv? (ref obj 'projection) projection-version)
                           (equal? (ref obj 'mode) "shadow")
                           (equal? (ref obj 'session) name) obj)))))))
    (json:make-object [ok #t]
      [sessions (if (file-directory? root)
                    (filter values (map report (list-sort string<? (directory-list root)))) '())]))

  (define (open-run path model compiled audit? body)
    (let* ([db ((if audit? open-existing-journal open-journal) path model 'shadow)]
           [now 0])
      (dynamic-wind
        void
        (lambda ()
          (let ([engine (restore-kernel model initial-shadow shadow-sequence
                          (shadow-advance compiled) db 'shadow (and (not audit?) (lambda () now)) #f)])
            (body engine db (lambda (us) (set! now (div us 1000))))))
        (lambda () (close-journal! db)))))
  (define (audit-shadow root session)
    (let* ([dir (folder root session)] [model (read-form (path-build dir "model.scm"))])
      (open-run (path-build dir "journal.db") model (check-definition model) #t
        (lambda (engine db tick)
          (shadow-summary model session (engine-state engine))))))

  ;; Read at most one record ahead per source. Never read an open-ended
  ;; stream or wait for a protocol message while a SQLite transaction is open.
  (define (merged-reader compiled ports)
    (define (next p)
      (let ([line (get-line p)])
        (and (not (eof-object? line)) (cons (decode compiled line) line))))
    (define heads (map next ports))
    (define (earlier a b) (or (not b) (and a (< (get (car a) 'n) (get (car b) 'n)))))
    (lambda ()
      (let ([item (fold-left (lambda (a b) (if (earlier a b) a b)) #f heads)])
        (when item
          (set! heads (map (lambda (p head) (if (eq? head item) (next p) head)) ports heads)))
        item)))
  (define (run-shadow root session model paths manifest)
    (define dir (folder root session))
    (define definition-file (path-build dir "model.scm"))
    (define frozen (and (file-exists? definition-file) (read-form definition-file)))
    (define compiled (check-definition model))
    (define report (path-build dir "report.json"))
    (define streaming? (equal? paths '("-")))
    (define (consume engine db tick)
      (define duplicates 0)
      (define source-count 0)
      (define (summary) (shadow-summary model session (engine-state engine)))
      (define (submit item)
        (let* ([obs (car item)] [id (get obs 'id)])
          (tick (get obs 'us))
          (let ([receipt (submit! engine id (list 'observe id (cdr item)))])
            (require! (null? (receipt-dispatches receipt)) "shadow emitted device actions")
            (when (receipt-duplicate? receipt) (set! duplicates (+ 1 duplicates))))))
      (define (save!) (store report (render (summary))))
      (define (ingest ports)
        (define next (if streaming?
                         (lambda ()
                           (let ([line (get-line (car ports))])
                             (and (not (eof-object? line)) (cons (decode compiled line) line))))
                         (merged-reader compiled ports)))
        (let loop ([items '()] [n 0])
          (cond
            [(= n (if streaming? 1 128))
             (with-shadow-transaction db (lambda () (for-each submit (reverse items))))
             ;; A quiet collector may wait indefinitely for the next point.
             ;; Publish every committed chunk, including a single stdin row.
             (save!)
             (loop '() 0)]
            [(next) =>
             (lambda (item)
               (set! source-count (+ 1 source-count))
               ;; Re-check both full input streams even when a previous import
               ;; already committed this run and every request is a duplicate.
               (when manifest
                 (require! (and (equal? (get (car item) 'run) (ref manifest 'run_id))
                                (= source-count (get (car item) 'n))
                                (<= source-count (ref manifest 'last_committed_sequence)))
                           "invalid simulator sequence" source-count))
               (loop (cons item items) (+ n 1)))]
            [else
             (require! (positive? source-count) "no observations")
             (when manifest
               (require! (= source-count (ref manifest 'last_committed_sequence))
                         "truncated simulator output"))
             (with-shadow-transaction db (lambda () (for-each submit (reverse items))))
             (save!)
             (json:extend-object (summary) [duplicates duplicates])])))
      (let open ([rest paths] [ports '()])
        (cond [streaming? (ingest (list (current-input-port)))]
              [(null? rest) (ingest (reverse ports))]
              [else (call-with-input-file (car rest)
                      (lambda (port) (open (cdr rest) (cons port ports))))])))
    (unless (file-directory? root) (mkdir root))
    (unless (file-directory? dir) (mkdir dir))
    (if frozen
        (require! (equal? model frozen) "shadow model changed, use a new session")
        (store definition-file (parameterize ([print-level #f] [print-length #f]) (format "~s" model))))
    (open-run (path-build dir "journal.db") model compiled #f consume))
)
