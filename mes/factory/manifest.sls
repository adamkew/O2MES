(library (mes factory manifest)
  (export factory-manifest factory-package factory-package-text)
  (import (chezscheme) (swish json) (only (swish digest) bytevector->hex-string)
          (mes metamodel)
          (only (mes factory model) factory-schema factory-ontology factory-datum factory-ir factory-apps))

  ;; These are behavior identifiers, independent of the author's model and
  ;; ontology versions. Bump the affected contract when its semantics change.
  (define rules "factory-rules/22")
  (define compiler "factory-compiler/22")
  (define runtime "factory-runtime/26")

  (define (encode datum)
    (parameterize ([print-length #f] [print-level #f] [print-graph #f] [print-unicode #t])
      (format "~s" datum)))
  ;; Use the schema loaded by this compiler, not a later reread of the file.
  (define (schema-source s)
    (define (entity e)
      (cons* 'entity (entity-id e) (entity-label e)
             (append (if (entity-node e) (list (entity-node e)) '())
                     (entity-fields e) (entity-children e))))
    (encode (cons* 'metamodel (schema-name s) (schema-version s)
                   (map entity (schema-entities s)))))

  ;; The stream's model and the catalog's source already contain the complete
  ;; normalized model (including ontology). Retain the derived artifacts too.
  ;; The Swish fingerprint is a display aid. Replay compares the full values.
  (define (factory-package f)
    (let* ([schema-text (schema-source factory-schema)]
           [kb (factory-ontology f)] [model (factory-datum f)]
           [ir (encode (list 'factory-ir (factory-ir f) (factory-apps f)))]
           [key (encode (list rules compiler runtime schema-text model ir))]
           [fingerprint (string-append "sha1:" (bytevector->hex-string (string->utf8 key) 'sha1))]
           [summary (json:make-object [ontology (if kb (cadr kb) "")]
                      [ontology_version (if kb (caddr kb) 0)] [metamodel (schema-version factory-schema)]
                      [model (caddr model)] [rules rules] [compiler compiler] [runtime runtime]
                      [digest fingerprint])])
      (json:make-object [manifest summary] [schema schema-text] [ir ir]
        [ontology (and kb (encode kb))])))
  ;; Journal identity and release windows compare the same complete package.
  (define (factory-package-text f)
    (json:object->string (factory-package f) #f (json:write-options [json5? #f])))
  (define (factory-manifest f)
    (json:ref (factory-package f) 'manifest #f)))
