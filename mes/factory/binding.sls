(library (mes factory binding)
  (export bind-operation)
  (import (chezscheme) (mes ontology core))

  ;; A binding narrows the resource pools of one operation. Explanations
  ;; preserve declaration order, including failures outside the chosen pool.
  ;; An asset must satisfy every dimensional constraint in one provision.
  (define (bind-operation kb recipe op pools offers bind . roles)
    (unless kb (error 'binding "工序语义缺少本体" recipe op))
    (let* ([type (cadr bind)] [material (caddr bind)] [unit (and (eq? 'bind (car bind)) (list-ref bind 5))]
           [diameter (and unit (length-um (list-ref bind 3) unit))]
           [tolerance (and unit (length-um (list-ref bind 4) unit))]
           [rule (operation-requirements kb type)])
      (define (candidate a)
        (let* ([id (car a)] [role (cadr a)] [pool (caddr a)]
               [cap (if (equal? role "machine") (caddr rule) (cadddr rule))])
          (define (result reason path)
            `((asset . ,id) (role . ,role) (pool . ,pool)
              (accepted . ,(equal? reason "matched")) (reason . ,reason) (path . ,path)))
          (if (not (member pool pools)) (result "pool" '())
              (let loop ([xs (cdddr a)] [first #f])
                (if (null? xs) (or first (result "missing" '()))
                    (let-values ([(reason path)
                                  (match-provision kb role cap material diameter tolerance (car xs))])
                      (if (equal? reason "matched") (result reason path)
                          (loop (cdr xs) (or first (result reason path))))))))))
      (define choices
        (map candidate (filter (lambda (a) (member (cadr a) '("machine" "skill"))) offers)))
      (define (check role)
        (let ([in-pool (filter (lambda (c) (and (equal? role (cdr (assq 'role c)))
                                                (member (cdr (assq 'pool c)) pools))) choices)])
          (unless (exists (lambda (c) (cdr (assq 'accepted c))) in-pool)
            (error 'binding
              (format "~a / ~a · ~a 无合格~a，要求 ~a，排除原因 ~a"
                      recipe op pools (if (equal? role "machine") "设备" "人员")
                      (if (equal? role "machine") (caddr rule) (cadddr rule))
                      (map (lambda (c) (list (cdr (assq 'asset c)) (cdr (assq 'reason c)))) in-pool))))))
      (when (or (null? roles) (member "machine" roles)) (check "machine"))
      (when (or (null? roles) (member "skill" roles)) (check "skill"))
      `((type . ,type) (path . ,(concept-path kb type))
        (rule . ,(cadr rule)) (machine . ,(caddr rule)) (skill . ,(cadddr rule))
        (material . ,material) (diameter_um . ,diameter) (tolerance_um . ,tolerance)
        (candidates . ,choices)))))
