;; Fixed Q7 examiner exercise. Separate invocations never share a desk.
(import (chezscheme) (swish imports))
(library-directories (cons (cd) (library-directories)))
(import (tests proposal-lab) (tests proposal-q7) (tests proposal-review) (tests proposal-relay)
        (only (mes metamodel) read-one) (only (mes workbench) project-source)
        (only (mes factory model) get factory-datum factory-ir)
        (only (mes factory manifest) factory-package-text))
(define (load-input path)
  (call-with-input-file path (lambda (p) (read-one p path))))
(define (optional path) (and (not (equal? path "-")) (load-input path)))
(define (start remaining)
  (let* ([w (k5 (k4 (k2)) remaining)] [rows (get (lab-inspect w) 'accepted)]
         ;; Synthetic registrations issued once at generation 7. Generation
         ;; 8 carries them forward, not a new enumeration of the new rows.
         [ids (map (lambda (r i) (list (car r) (format "lab-~a" i))) rows (iota (length rows)))])
    (revision "trial-A" 7 '("drawing-1" "binding-1") ids w)))
(define (change w where . edits) (lab-accept (lab-open w where edits)))
(define local '(set cut1 cycle 4000 4100))
(define remote '(set cut2 cycle 4000 4300))
(define extra '(add (scope4 quality applies (link wide) (link one) "测宽" (link r1))))
(define (fixture archive mode)
  (define s (open-relay archive))
  (define desk (relay-desk s))
  (define w (lab-restore (list-ref archive 5)))
  (assert (equal? (list-head archive 4) '(revision-probe-v1 "trial-A" 7 ("drawing-1" "binding-1"))))
  (if (equal? mode "head")
      (revision "trial-A" 8 '("drawing-1" "binding-1") (list-ref archive 4)
                (change w '(cut2 cycle) remote))
      (begin
        (edit-graph! desk '(cut1 cycle) (list local))
        (edit-source! desk (string-append "; 原提交前手记\n"
                             (project-source (lab-compile (change w '(scope4 standard) extra)))))
        (if (equal? mode "record") (retain-edit s) (pause-relay s)))))
(define (triple w)
  (let ([f (lab-compile w)]) (list (factory-datum f) (factory-ir f) (factory-package-text f))))
(define (verify file archive current record)
  (define review (recompare file archive current record))
  (define report (recompare-report review))
  (if (not (eq? (get report 'status) 'confirm-required)) report
      (let* ([base (lab-restore (list-ref archive 5))]
             [expected (change base '(cut1 cycle) local remote extra)]
             [result (confirm-rebase! review file current)])
        (assert (equal? (triple result) (triple expected)))
        (assert (equal? (triple (lab-undo result)) (triple (lab-restore (list-ref current 5)))))
        `(local-check (candidate equal) (undo equal) (review ,report)))))
(define (run args)
  (define (mode name n) (and (= n (length args)) (equal? name (car args))))
  (cond [(mode "start" 2) (start (load-input (cadr args)))]
        [(or (mode "head" 2) (mode "pause" 2) (mode "record" 2)) (fixture (load-input (cadr args)) (car args))]
        [(mode "inspect" 2) (relay-input (load-input (cadr args)))]
        [(or (mode "verify" 4) (mode "verify" 5))
         (verify (load-input (cadr args)) (optional (caddr args)) (optional (cadddr args))
                 (and (= 5 (length args)) (optional (list-ref args 4))))]
        [(mode "readback" 4) (reconcile (load-input (cadr args)) (optional (caddr args)) (optional (cadddr args)))]
        [else (error 'relay "start REMAINING | head BASE | pause BASE | record BASE | inspect FILE | verify FILE BASE|- HEAD|- [RECORD] | readback PENDING TARGET|- RECEIPT|-")]))
(parameterize ([print-length #f] [print-level #f] [print-graph #f] [print-unicode #t])
  (write (run (command-line-arguments))) (newline))
