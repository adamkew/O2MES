(library (mes factory organization)
  (export factory-schema compile-organization incoming-job ops-item ops-find
          credentials-for current-certificate qualifications-at specifications-for project-entity)
  (import (chezscheme) (mes metamodel) (mes factory data))

  (define factory-schema
    (read-schema (path-build (caar (library-directories)) "metamodels/factory.scm")))

  ;; Derive the named projection from the same ordered attributes used by
  ;; the DSL and Studio. Resolve references only after structural validation.
  (define (project-entity schema x)
    (let* ([entity (schema-entity schema (car x))]
           [fields (entity-fields entity)] [n (length fields)]
           [children (list-tail (cdr x) n)])
      (append (map cons (map cadr fields) (list-head (cdr x) n))
              (map (lambda (c) (cons (cadr c) (map (lambda (child) (project-entity schema child))
                                                   (rows (caddr c) children))))
                   (entity-children entity)))))

  (define (ops-find ops collection field value)
    (and ops (find (lambda (r) (equal? value (get r field))) (get ops collection))))
  (define (ops-item ops collection id)
    (or (ops-find ops collection 'id id)
        (error 'factory "unknown operations object" collection id)))
  (define (credentials-for ops asset)
    (let ([p (ops-find ops 'people 'resource asset)])
      (and p (filter (lambda (c) (equal? (get c 'person) (get p 'id))) (get ops 'certificates)))))
  (define (current-certificate certificates at)
    (and certificates
         (find (lambda (c) (and (<= (get c 'validFrom) at) (< at (get c 'validUntil)))) certificates)))
  (define (qualifications-at ops asset at . pool)
    (let ([certs (credentials-for ops asset)])
      (current-certificate
        (if (and certs (pair? pool))
            (filter (lambda (c) (equal? (get c 'skill) (car pool))) certs) certs) at)))
  (define (specifications-for ops recipe name)
    (if ops
        (filter (lambda (x) (and (equal? (get x 'recipe) recipe) (equal? (get x 'step) name)))
                (get ops 'specifications))
        '()))

  ;; A received work request is an instance, not a schema change or a
  ;; production release. Check the same fields, quantities and scoped refs
  ;; as an embedded job, without modifying the released model.
  (define (incoming-job form schedule attrs)
    (define source (assq 'operations (cdddr form)))
    (define parent (find (lambda (x) (equal? schedule (cadr x))) (rows 'schedule (list-tail source 4))))
    (require! parent "unknown job schedule" schedule)
    (let* ([added (append parent (list (cons 'job attrs)))]
           [candidate (subst added parent form)]
           [org (compile-organization (validate-instance factory-schema candidate))])
      (ops-item org 'jobs (car attrs))))

  (define (compile-organization form)
    (define source (cdddr form))
    (define ext (assq 'operations source))
    (define (named kind id) (find (lambda (x) (equal? id (cadr x))) (rows kind source)))
    (define (skill! id)
      (require! (and (equal? "skill" (caddr (named 'pool id)))
                     (exists (lambda (x) (equal? (caddr x) id)) (rows 'asset source)))
                "expected a staffed skill pool" id))
    (define (kind a) (caddr (named 'pool (caddr a))))
    (define (unique! xs key)
      (let loop ([vs (map (lambda (x) (get x key)) xs)])
        (unless (null? vs)
          (require! (not (member (car vs) (cdr vs))) "ambiguous operations identity" key (car vs))
          (loop (cdr vs)))))
    (and ext
      (let* ([o (project-entity factory-schema ext)]
             [jobs (apply append (map (lambda (plan)
                        (map (lambda (j) (put j 'schedule (get plan 'id))) (get plan 'jobs)))
                                      (get o 'schedules)))])
        (skill! (get o 'warehouse))
        (unique! (get o 'areas) 'root)
        (for-each (lambda (p)
                    (require! (eq? (equal? "@factory" (cadddr p))
                                   (and (ops-find o 'areas 'root (cadr p)) #t))
                              "each area must identify one location root" (cadr p))
                    ;; Inventory bins are leaf addresses. Lines and stations
                    ;; can otherwise be roots or belong directly to a shop.
                    (unless (equal? "@factory" (cadddr p))
                      (require! (not (equal? "bin" (caddr (named 'place (cadddr p)))))
                                "库位不能作为上级位置" (cadr p))))
                  (rows 'place source))
        (unique! (get o 'people) 'resource)
        (unique! (get o 'physicalAssets) 'equipment)
        (unique! (get o 'physicalAssets) 'serial)
        (for-each
          (lambda (a)
            (let ([person (ops-find o 'people 'resource (cadr a))]
                  [physical (ops-find o 'physicalAssets 'equipment (cadr a))])
              (when (equal? "machine" (kind a))
                (require! (not (equal? "bin" (caddr (named 'place (cadddr a)))))
                          "生产设备不能在库存库位作业" (cadr a)))
              (require! (if (equal? "skill" (kind a))
                            (and person (not physical)
                                 (exists (lambda (c) (equal? (get c 'skill) (caddr a)))
                                         (credentials-for o (cadr a))))
                            (and physical (not person)))
                        "invalid equipment or personnel assignment" (cadr a))))
          (rows 'asset source))
        (for-each
          (lambda (c)
            (let* ([p (ops-item o 'people (get c 'person))]
                   [a (named 'asset (get p 'resource))])
              (require! (and (equal? "skill" (caddr (named 'pool (get c 'skill)))) (< (get c 'validFrom) (get c 'validUntil)))
                        "invalid qualification" (get c 'id))
              (for-each
                (lambda (other)
                  (when (and (not (eq? c other)) (equal? (get c 'skill) (get other 'skill))
                             (equal? (get c 'person) (get other 'person)))
                    (require! (or (<= (get c 'validUntil) (get other 'validFrom))
                                  (<= (get other 'validUntil) (get c 'validFrom)))
                              "ambiguous certificate interval" (get c 'id))))
                (get o 'certificates))))
          (get o 'certificates))
        (for-each
          (lambda (spec)
            (let* ([r (named 'recipe (get spec 'recipe))]
                   [step (find (lambda (op) (equal? (get spec 'step) (cadr op))) (cdddr r))])
              (require! (and step (member (caddr step) '("inspect" "test"))
                             (<= (get spec 'lower) (get spec 'upper)))
                        "invalid inspection specification" (get spec 'id))))
          (get o 'specifications))
        (for-each
          (lambda (plan)
            (require! (equal? "machine" (kind (named 'asset (get plan 'machine))))
                      "maintenance target is not a machine")
            (skill! (get plan 'technician))
            (skill! (get plan 'verifier))
            (when (equal? (get plan 'technician) (get plan 'verifier))
              (require! (>= (length (filter (lambda (a) (equal? (caddr a) (get plan 'verifier)))
                                            (rows 'asset source))) 2)
                        "maintenance requires a different verifier" (get plan 'id))))
          (get o 'services))
        (unique! jobs 'id)
        (for-each
          (lambda (j)
            (let ([part (named 'part (get j 'part))] [r (named 'recipe (get j 'recipe))])
              (require! (and (equal? (cadr part) (caddr r)) (equal? (cadddr part) (get j 'unit))
                             (<= (get j 'earliest) (get j 'due)))
                        "invalid job unit, recipe or time window" (get j 'id))))
          jobs)
        (put o 'jobs jobs)))))
