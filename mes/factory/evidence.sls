(library (mes factory evidence)
  (export record-reading checked-quality register-evidence check-reading)
  (import (chezscheme) (mes factory inspection-source) (mes factory mom states) (mes factory model) (mes factory flow) (mes factory resources)
          (mes factory recovery) (mes factory inspection) (mes factory assurance-state) (only (mes metamodel) valid-id?))

  (define (register-evidence s ref)
    (require! (and (valid-id? ref) (not (equal? ref "-")) (not (member ref (get s 'references))))
              "证据引用为空、保留值或重复" ref)
    (put s 'references (cons ref (get s 'references))))
  (define (check-reading f s spec id rev value unit gauge inspector . assigned)
    (require! (gauge-current? f s gauge) "量具校准未批准或已过期" gauge)
    (require! (not (asset-issue-blocker s gauge)) "量具质量隔离尚未批准处置" gauge)
    (require! (and spec (equal? id (get spec 'id)) (eqv? rev (get spec 'revision))
                   (equal? unit (get spec 'unit)) (fixnum? value) (<= -2147483648 value 2147483647)
                   (equal? gauge (get spec 'gauge))
                   (equal? inspector (if (null? assigned) (get (factory-execution f) 'inspector) (car assigned))))
              "检验特性、规范版本、单位、量具或检验人不符" id)
    (for-each (lambda (id)
                (require! (and (not (assoc id (get s 'offline)))
                               (eqv? (get s 'time) (next-available f (asset-of f id) (get s 'time))))
                          "检验资源不可用" id)) (list inspector gauge))
    (<= (get spec 'lower) value (get spec 'upper)))
  (define (record-reading f s token id rev value unit gauge inspector failed ref prior . positions)
    (define r (execution-run s token 'reading))
    (define lot (lot-of s (car (get r 'members))))
    (define c (get r 'control))
    (define spec (ops-item c 'standards id))
    (define pos (reading-position c (get lot 'qty) positions))
    (define passed (check-reading f s spec id rev value unit gauge inspector (get r 'worker)))
    (define old (find (lambda (x) (and (eqv? token (get x 'token)) (= pos (get x 'piece))
                                       (equal? id (get x 'characteristic)))) (get s 'measurements)))
    (define record (put (inspection-stamp c spec) 'seq (+ 1 (get s 'seq)) 'time_ms (get s 'time) 'token token 'lot (get lot 'id) 'job (get lot 'order)
                        'recipe (get lot 'recipe) 'step (operation-name (op-of f lot))
                        'spc_bindings (map (lambda (p) (format "~a/~a" (get p 'id) (get p 'revision)))
                                           (filter (lambda (p) (and (equal? (get p 'recipe) (get lot 'recipe))
                                                                    (equal? (get p 'step) (operation-name (op-of f lot)))
                                                                    (equal? (get p 'characteristic) id))) (assurance-items f 'spcPlans)))
                        'piece pos 'characteristic id 'revision rev 'value value 'unit unit
                        'gauge gauge 'inspector inspector 'pass passed 'failed failed
                        'reference ref 'supersedes prior 'lower (get spec 'lower) 'upper (get spec 'upper)))
    (check-resources! f s r)
    (require! (and (equal? (get r 'machine) gauge) (equal? (get r 'worker) inspector)
                   (fixnum? failed) (<= 0 failed (if (zero? pos) (get lot 'qty) 1)) (eq? passed (zero? failed)))
              "检验令牌、实际资源或超差数量不符" token)
    (require! (equal? prior (if old (get old 'reference) "-")) "更正必须引用最近一次读数" token)
    (let* ([readings (cons record (get s 'measurements))]
           [next (apply emit (put (register-evidence s ref) 'measurements readings)
                        'reading (get lot 'id) token id rev value unit gauge inspector failed ref prior positions)]
           [expanded (and (assq 'qualityRule c)
                          (expand-inspection c (get lot 'qty) (filter (lambda (m) (= token (get m 'token))) readings)))])
      (if (not expanded) next
          (let ([q (get c 'qualityRule)])
            (emit (update-run next r 'control expanded) 'inspection-expanded
                  (get lot 'id) token (get q 'id) (get q 'revision) ref (get lot 'qty))))))
  (define (checked-quality f s token actor action reason expected)
    (define r (execution-run s token 'quality))
    (define lot (lot-of s (car (get r 'members))))
    (define samples (filter (lambda (m) (eqv? token (get m 'token))) (get s 'measurements)))
    (define e (inspection-result (get r 'control) (get lot 'qty) samples))
    (define first? (equal? (operation-kind (op-of f lot)) "first"))
    (check-resources! f s r)
    (require! (and e (equal? actor (get r 'worker)) (valid-id? reason))
              "缺少该令牌的实测证据或检验人不符" token)
    (require! (equal? expected (get e 'reference)) "检验读数已变化，请重新核对" token)
    (require! (if (zero? (get e 'failed)) (equal? action "accept")
                  (if first? (equal? action "reject") (member action '("rework" "scrap"))))
              "处置结论与实测证据矛盾" token)
    (let* ([failed (get e 'failed)] [good (- (get lot 'qty) failed)]
           [positions (get e 'rejected)]
           ;; Keep the identities associated with the physical nonconformities
           ;; when report splits this batch into accepted and rejected lots.
           [s (if (null? positions) s
                  (let ([pieces (get lot 'pieces)])
                    (require! (= (length pieces) (get lot 'qty)) "缺少单件谱系")
                    ;; Rejected ordinals are sorted. Preserve order within both
                    ;; sublots and walk the genealogy only once.
                    (let loop ([xs pieces] [remaining positions] [i 1] [keep '()] [bad '()])
                      (cond [(null? xs)
                             (let* ([labels (lot-labels lot)]
                                    [ordered (if (null? labels) lot
                                      (let-values ([(bad-ids good-ids) (partition (lambda (i) (member (+ 1 i) positions)) (iota (length labels)))])
                                        (put lot 'labels (map (lambda (i) (list-ref labels i)) (append good-ids bad-ids)))))])
                               (change s 'lots (put ordered 'pieces (append (reverse keep) (reverse bad)))))]
                            [(and (pair? remaining) (= i (car remaining)))
                             (loop (cdr xs) (cdr remaining) (+ 1 i) keep (cons (car xs) bad))]
                            [else (loop (cdr xs) remaining (+ 1 i) (cons (car xs) keep) bad)]))))]
           [control (get r 'control)] [q (and (assq 'qualityRule control) (get control 'qualityRule))]
           [entry (row 'seq (+ 1 (get s 'seq)) 'sampling (get control 'sampling) 'rule (and q (get q 'id))
                       'rule_revision (and q (get q 'revision))
                       'expanded_by (and (assq 'expandedBy control) (get control 'expandedBy))
                       'rejected positions 'token token 'job (get lot 'order) 'lot (get lot 'id)
                       'action action 'time_ms (get s 'time) 'actor actor
                       'reason reason 'reference (get e 'reference))])
      (values (emit (put s 'decisions (cons entry (get s 'decisions))) 'quality-decision
                    (get lot 'id) token actor action reason (get e 'reference))
              (list good (if (equal? action "rework") failed 0) (if (equal? action "scrap") failed 0))))))
