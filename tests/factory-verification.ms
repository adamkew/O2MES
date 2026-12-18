(import (chezscheme) (swish mat) (mes factory model) (mes factory verification)
        (mes factory flow) (mes factory domain))

(define f (read-factory "examples/factory/precision.scm"))
(define drill '(dispatched "@B1" 18 "钻孔" "MC-1" 210000 10 "P05" "" "" "法兰-A"))
(define (reject-dispatch factory event)
  (assert (guard (e [(and (who-condition? e) (eq? (condition-who e) 'audit-dispatch)) #t])
            (verify-dispatch factory event) #f)))

(mat reject-pool-and-identity-substitution (factory verification)
  (assert (verify-dispatch f drill))
  (reject-dispatch f (subst "PACK-1" "MC-1" drill))
  (reject-dispatch f (subst "P08" "P05" drill))
  (reject-dispatch f (subst "轴-A" "法兰-A" drill))
  (reject-dispatch f (subst "假工序" "钻孔" drill)))

(mat independently-check-in-pool-substitutions (factory verification)
  (define extra
    (compile-factory
      (subst '(asset "P03" "数控工" "精加工线" "连续")
             '(asset "P03" "数控工" "精加工线" "连续" (qualified "mfg:AdvancedNC"))
        (subst '(provides "mfg:Drill" "CarbonSteel" 3000 16000 21 "um")
               '(provides "mfg:Drill" "CarbonSteel" 3000 16000 15 "um")
               (factory-datum f)))))
  (reject-dispatch extra (subst "MC-2" "MC-1" drill))
  (reject-dispatch extra (subst "P03" "P05" drill))
  (assert (verify-dispatch extra drill)))

(mat dispatch-must-match-active-run (factory verification)
  (let-values ([(state out) (factory-transition f (fresh f) 0 '(order "DOWN" "FLANGE" 10 10 86400000))])
    (define sent (car (rows 'dispatched out)))
    (define (reject index)
      (let ([modified (list-copy sent)])
        (set-car! (list-tail modified index) (- (list-ref sent index) 1))
        (assert (guard (e [(and (who-condition? e) (eq? (condition-who e) 'audit-dispatch)) #t])
                  (verify-dispatches! f state (list modified)) #f))))
    (verify-dispatches! f state out)
    (reject 5)
    (reject 6)))

(mat rename-and-repeated-operation-name (factory verification)
  (define copied
    (compile-factory
      (subst "OP-30" "钻孔"
        (subst "OP-30" "轴车削" (factory-datum f)))))
  (define turned '(dispatched "@B7" 25 "OP-30" "CNC-1" 150000 1 "P03" "JIG-1" "T01" "轴-A"))
  (define drilled (subst "OP-30" "钻孔" drill))
  (assert (equal? "mfg:PrecisionDrilling" (cadr (verify-dispatch copied drilled))))
  (assert (equal? "mfg:ShaftTurn" (cadr (verify-dispatch copied turned))))
  (reject-dispatch copied (subst "轴-A" "法兰-A" drilled))
  (reject-dispatch copied (subst "法兰-A" "轴-A" turned)))
