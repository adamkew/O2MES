;; Engineering refinements of existing integer fields. A declaration cannot
;; introduce storage, change a field's bounds or supply runtime conversions.
(library (mes engineering-quantities)
  (export compile-quantity-map field-quantity quantity-catalog quantity-contract quantity-threshold check-summable!)
  (import (chezscheme) (swish json)
          (only (mes metamodel) schema-entity schema-entities entity-id entity-fields field-integer?)
          (only (mes factory model) factory-schema))

  ;; First unit is the native one. Factors are exact, never floating point.
  ;; An instant and a duration both use ms, but they are not the same type.
  (define clock-units '(("ms" 1) ("s" 1000) ("min" 60000) ("h" 3600000) ("us" 1/1000)))
  (define length-units '(("mm" 1) ("cm" 10) ("m" 1000) ("um" 1/1000)))
  (define kinds
    `((duration #t ,clock-units) (instant #f ,clock-units)
      (length #t ,length-units) (position #f ,length-units)
      (speed #f (("mm/s" 1) ("m/s" 1000)))
      (pieces #t (("piece" 1))) (attempts #t (("attempt" 1))) (slots #t (("slot" 1)))))
  (define (units kind) (caddr (assq kind kinds)))

  ;; Compile once against the loaded schema. No matching by translated label,
  ;; suffix or user-defined spelling. The private index is not exported.
  (define (compile-quantity-map schema declarations)
    (define index (make-hashtable equal-hash equal?))
    (for-each (lambda (d)
      (unless (and (list? d) (>= (length d) 3) (for-all symbol? d) (assq (cadr d) kinds))
        (error 'engineering-quantities "无效的量类型声明" d))
      (let* ([tag (car d)] [entity (schema-entity schema tag)])
        (for-each (lambda (key)
          (let* ([field (and entity (find (lambda (f) (eq? key (cadr f))) (entity-fields entity)))]
                 [type (and field (cadddr field))] [path (cons tag key)])
            (unless (and (pair? type) (eq? 'integer (car type)) (not (hashtable-contains? index path)))
              (error 'engineering-quantities "量类型必须唯一绑定已有整数字段" tag key))
            (hashtable-set! index path (cadr d)))) (cddr d)))) declarations)
    (lambda (tag key) (hashtable-ref index (cons tag key) #f)))

  (define declarations
    '((op duration setup cycle) (op pieces capacity) (op attempts limit)
        (unit-stage attempts limit) (unit-instance slots wipLimit)
        (shift duration period duration) (shift instant start) (shift-override instant start until)
        (job instant earliest due) (certificate instant validFrom validUntil)
        (after-ms duration delay) (wait-limit duration maxMs) (strategy duration timeout)
        (motion duration period) (policy duration wait) (preventive-plan instant start)
        (preventive-plan duration calendar runtime) (calibration-plan duration interval)
        (calibration instant until) (inspection-plan pieces count) (incoming-plan pieces samples)
        (layout length width depth) (mount position x y z) (mount length width height depth)
        (rack position x z) (rack length width depth height)
        (footprint position x z) (footprint length width depth height)
        (lane speed speed) (lane slots slots)))
  (define field-quantity (compile-quantity-map factory-schema declarations))

  ;; Bind review tickets to both the field map and exact scale factors. Do
  ;; not serialize Scheme rationals through a floating-point JSON number.
  (define (quantity-contract)
    (define (factor unit)
      (list (car unit) (numerator (cadr unit)) (denominator (cadr unit))))
    (define (describe kind)
      (json:make-object [kind (symbol->string (car kind))] [summable (cadr kind)]
                        [scales (map factor (caddr kind))]))
    (json:make-object [version 1] [kinds (map describe kinds)]
      [bindings (map (lambda (d) (map symbol->string d)) declarations)]))

  (define (check-summable! kind)
    (when (and kind (not (cadr (assq kind kinds))))
      (error 'engineering-policy "该量类型不能直接求和" kind)))

  (define (quantity-threshold kind value)
    (cond [(field-integer? value) value] ; existing rules use native integers
          [(and kind (list? value) (= (length value) 3)
                (equal? (car value) (symbol->string kind)) (field-integer? (cadr value))
                (assoc (caddr value) (units kind)))
           => (lambda (unit)
                (let ([n (* (cadr value) (cadr unit))])
                  (unless (field-integer? n)
                    (error 'engineering-policy "换算后须为可精确表示的原生整数，不能舍入" value))
                  n))]
          [else (error 'engineering-policy "约束常量的量类型、单位或整数精度不符" kind value)]))

  (define (quantity-catalog tag)
    (define (describe entity)
      (define name (entity-id entity))
      (define (item field)
        (let* ([key (cadr field)] [kind (field-quantity name key)])
          (and kind (json:make-object [entity (symbol->string name)] [field (symbol->string key)]
            [kind (symbol->string kind)] [unit (caar (units kind))]
            [units (map car (units kind))] [summable (cadr (assq kind kinds))]))))
      (filter values (map item (entity-fields entity))))
    (apply append (map describe (if tag (list (schema-entity factory-schema tag))
                                   (schema-entities factory-schema))))))
