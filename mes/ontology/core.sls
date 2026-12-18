(library (mes ontology core)
  (export compile-ontology concept-path typed-path operation-requirements
          length-um check-provision match-provision)
  (import (chezscheme))

  ;; Inputs are data from the factory metamodel. Each snapshot owns its
  ;; indexes, so compiling another version cannot change an earlier plan.
  (define-record-type ontology (fields concepts paths rules))
  (define (index) (make-hashtable string-hash string=?))
  (define (check-kind concepts id kind)
    (let ([c (hashtable-ref concepts id #f)])
      (unless c (error 'ontology "unknown concept" id))
      (unless (equal? kind (caddr c))
        (error 'ontology "wrong concept kind" id kind (caddr c)))))

  (define (compile-ontology snapshot)
    (define concepts (index))
    (define paths (index))
    (define rules (index))
    (define declarations (cdddr snapshot))
    (define (register x)
      (let ([id (cadr x)])
        (case (car x)
          [(concept)
           (when (or (equal? id "-") (hashtable-contains? concepts id))
             (error 'ontology "reserved or duplicate concept" id))
           (unless (member (caddr x) '("operation" "machine" "skill" "attempt" "unit" "decision" "evidence"))
             (error 'ontology "unknown concept kind" id (caddr x)))
           (hashtable-set! concepts id x)]
          [(needs)
           (when (hashtable-contains? rules id)
             (error 'ontology "multiple requirements for operation type" id))
           (hashtable-set! rules id x)]
          [else (error 'ontology "unknown declaration" (car x))])))
    (define (resolve id)
      (let ([prior (hashtable-ref paths id #f)])
        (cond
          [(eq? prior 'visiting) (error 'ontology "cyclic inheritance" id)]
          [prior prior]
          [else
           (hashtable-set! paths id 'visiting)
           (let* ([c (hashtable-ref concepts id #f)] [parent (cadddr c)]
                  [ancestors (if (equal? parent "-") '()
                                 (begin
                                   (check-kind concepts parent (caddr c))
                                   (resolve parent)))]
                  [path (cons id ancestors)])
             (hashtable-set! paths id path)
             path)])))
    (for-each register declarations)
    ;; Check the whole snapshot, including branches unused by this factory.
    (for-each
      (lambda (x)
        (case (car x)
          [(concept) (resolve (cadr x))]
          [(needs)
           (check-kind concepts (cadr x) "operation")
           (check-kind concepts (caddr x) "machine")
           (check-kind concepts (cadddr x) "skill")]))
      declarations)
    (make-ontology concepts paths rules))

  (define (concept-path kb id)
    (list-copy (or (hashtable-ref (ontology-paths kb) id #f)
                   (error 'ontology "unknown concept" id))))
  (define (typed-path kb id kind)
    (check-kind (ontology-concepts kb) id kind)
    (concept-path kb id))
  (define (operation-requirements kb type)
    (check-kind (ontology-concepts kb) type "operation")
    ;; A more specific rule replaces the entire inherited pair of roles.
    (let ([rule (exists (lambda (id) (hashtable-ref (ontology-rules kb) id #f))
                        (concept-path kb type))])
      (unless rule (error 'ontology "missing operation requirements" type))
      (list-copy rule)))

  (define (length-um n unit)
    (unless (and (integer? n) (exact? n) (positive? n))
      (error 'ontology "expected positive integer length" n unit))
    (cond [(equal? unit "um") n]
          [(equal? unit "mm") (* 1000 n)]
          [else (error 'ontology "unsupported length unit" unit)]))

  ;; Normalize each provision as a whole. Capabilities and tolerances from
  ;; different materials or different offers cannot be combined.
  (define (provision-limits kb role p)
    (cond
      [(and (equal? role "machine") (eq? (car p) 'provides) (= (length p) 7))
       (check-kind (ontology-concepts kb) (cadr p) role)
       (unless (and (string? (caddr p)) (positive? (string-length (caddr p))))
         (error 'ontology "missing material" (cadr p)))
       (let* ([unit (list-ref p 6)]
              [lo (length-um (list-ref p 3) unit)]
              [hi (length-um (list-ref p 4) unit)]
              [accuracy (length-um (list-ref p 5) unit)])
         (when (> lo hi) (error 'ontology "reversed diameter range" p))
         (list lo hi accuracy))]
      [(and (equal? role "machine") (eq? (car p) 'capability) (= (length p) 3))
       (check-kind (ontology-concepts kb) (cadr p) role)
       #f]
      [(and (equal? role "skill") (eq? (car p) 'qualified) (= (length p) 2))
       (check-kind (ontology-concepts kb) (cadr p) role)
       #f]
      [else (error 'ontology "provision does not fit resource role" role p)]))
  (define (check-provision kb role p)
    (provision-limits kb role p)
    #t)

  (define (match-provision kb role required material diameter-um tolerance-um p)
    (define limits (provision-limits kb role p))
    (define path (concept-path kb (cadr p)))
    (check-kind (ontology-concepts kb) required role)
    (when (and limits diameter-um)
      (length-um diameter-um "um")
      (length-um tolerance-um "um"))
    (values
      (cond [(not (member required path)) "capability"]
            [(equal? role "skill") "matched"]
            [(not (equal? material (caddr p))) "material"]
            [(not diameter-um) (if limits "dimensions" "matched")]
            [(not limits) "dimensions"]
            [(not (<= (car limits) diameter-um (cadr limits))) "diameter"]
            [(> (caddr limits) tolerance-um) "accuracy"]
            [else "matched"])
      path)))
