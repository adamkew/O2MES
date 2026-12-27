(import (swish imports) (swish mat) (tests support) (mes journal)
        (only (mes factory model) read-factory factory-datum factory-ir factory-apps)
        (only (mes factory manifest) factory-package))

;; Optional device declarations change the IR, never the factory language.
(mat factory-single-schema-with-and-without-devices (factory manifest)
  (define (package path)
    (let* ([f (read-factory path)] [p (factory-package f)])
      (assert (equal? (read (open-input-string (json:ref p 'ir "")))
                      (list 'factory-ir (factory-ir f) (factory-apps f))))
      p))
  (define line (package "examples/factory/electronics-line.scm"))
  (define current (json:ref line 'manifest #f))
  (assert (= 28 (json:ref current 'metamodel #f)))
  (for-each
    (lambda (path)
      (let* ([plain (package path)] [manifest (json:ref plain 'manifest #f)])
        (assert (equal? (json:ref plain 'schema #f) (json:ref line 'schema #f)))
        (for-each
          (lambda (key) (assert (equal? (json:ref current key #f) (json:ref manifest key #f))))
          '(metamodel compiler rules runtime))
        (assert (not (equal? (json:ref current 'digest #f) (json:ref manifest 'digest #f))))))
    '("examples/factory/precision.scm" "examples/smt/electronics.scm" "examples/business/variance.scm")))

;; A fresh factory journal must bind the executable artifacts, even with
;; no events whose replay could expose a substituted interpreter or IR.
(mat factory-empty-stream-has-immutable-artifacts (factory manifest)
  (define model (factory-datum (read-factory "examples/factory/precision.scm")))
  (with-journals ([db (open-journal ":memory:" model 'simulation)])
    (assert (equal? '(#(3)) (transaction db (execute "SELECT schema_version FROM stream"))))
    (let* ([text (vector-ref (car (transaction db (execute "SELECT manifest FROM stream"))) 0)]
           [package (json:string->object text)]
           [manifest (json:ref package 'manifest #f)]
           [compiler (json:ref manifest 'compiler #f)])
      (assert (positive? (string-length (json:ref manifest 'digest ""))))
      (assert (pair? (read (open-input-string (json:ref package 'ir "")))))
      (assert (eq? 'metamodel (car (read (open-input-string (json:ref package 'schema ""))))))
      (assert (guard (e [else #t])
                (transaction db (execute "UPDATE stream SET manifest='{}'")) #f))
      (check-journal! db model 'simulation)
      ;; A different compiler contract is not interchangeable even if its
      ;; model, IR and display digest happen to be unchanged.
      (json:set! manifest 'compiler "factory-compiler/34")
      (transaction db
        (execute "DROP TRIGGER immutable_stream")
        (execute "UPDATE stream SET manifest=?" (json:object->string package)))
      (assert (guard (e [else #t]) (check-journal! db model 'simulation) #f))
      ;; Simulate offline damage to just the IR, leaving the digest intact.
      (json:set! manifest 'compiler compiler)
      (json:set! package 'ir "()")
      (transaction db (execute "UPDATE stream SET manifest=?" (json:object->string package)))
      (assert (guard (e [else #t]) (check-journal! db model 'simulation) #f))
      ;; A factory cannot masquerade as a route with an empty package.
      (transaction db (execute "UPDATE stream SET manifest=''"))
      (assert (guard (e [else #t]) (check-journal! db model 'simulation) #f))
      (transaction db (execute "UPDATE stream SET schema_version=2,manifest=?" text))
      (assert (guard (e [else #t]) (check-journal! db model 'simulation) #f)))))

(mat ontology-revision-is-bound-independently (factory manifest)
  (define model (factory-datum (read-factory "examples/factory/precision.scm")))
  (define revision (caddr (assq 'ontology (cdddr model))))
  (define other
    (map (lambda (x)
           (if (and (pair? x) (eq? 'ontology (car x)))
               (cons* 'ontology "mfg" (+ revision 1) (cdddr x)) x)) model))
  (with-journals ([first (open-journal ":memory:" model 'simulation)]
                  [second (open-journal ":memory:" other 'simulation)])
    (let ([a (journal-manifest first)] [b (journal-manifest second)])
      (assert (= (caddr model) (json:ref a 'model #f) (json:ref b 'model #f)))
      (assert (= revision (json:ref a 'ontology_version #f)))
      (assert (= (+ revision 1) (json:ref b 'ontology_version #f)))
      (assert (not (equal? (json:ref a 'digest #f) (json:ref b 'digest #f))))
      (assert (guard (e [else #t]) (check-journal! first other 'simulation) #f)))))
