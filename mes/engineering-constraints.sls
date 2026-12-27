;; Numeric domains come from the active Factory language. They describe
;; representability, not tolerances, approval or permission to edit a field.
(library (mes engineering-constraints)
  (export parameter-domain in-domain? standard-version-conflict? allocation-line)
  (import (chezscheme) (only (mes metamodel) schema-entity entity-fields)
          (only (mes factory model) factory-schema get row product part-bom part-unit))

  (define (parameter-domain entity field)
    (let* ([fields (entity-fields (schema-entity factory-schema entity))]
           [attr (find (lambda (x) (eq? field (cadr x))) fields)])
      (unless (and attr (pair? (cadddr attr)) (eq? (car (cadddr attr)) 'integer))
        (error 'engineering-constraints "需要整数参数" entity field))
      (row 'entity entity 'field field 'label (caddr attr) 'type (cadddr attr))))
  (define (in-domain? domain x)
    (let ([type (get domain 'type)])
      (and (integer? x) (exact? x) (<= (cadr type) x (caddr type)))))

  ;; Local engineering review only. A new or removed definition is not a
  ;; revision of another definition with a similar name.
  (define (standard-version-conflict? old new)
    (and old new (equal? (cadr old) (cadr new)) (not (equal? old new))
         (<= (cadddr new) (cadddr old))))

  ;; Read the linked line, including any feed+dose merge, exactly once. Do
  ;; not synthesize an explicit station for legacy whole-kit consumption.
  (define (allocation-line f op sku)
    (let ([line (find (lambda (x) (equal? sku (get x 'part))) (get op 'feeds))])
      (and line
           (let ([output (product f (get op 'part))])
             (list 'allocation sku (part-unit (product f sku)) (part-unit output)
                   (cdr (assoc sku (part-bom output))) (get line 'qty)
                   (get line 'timing) (get line 'station) (get line 'sourceRecipe)))))))
