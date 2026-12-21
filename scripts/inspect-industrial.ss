;; Read-only engineering probes. Run from the repository root:
;; ./scripts/swish scripts/inspect-industrial.ss
;; An accepted counterexample is a finding, not a successful factory test.
(import (chezscheme) (swish imports))
(library-directories (cons (cd) (library-directories)))
(import (mes calendar) (mes factory model) (mes factory flow) (mes factory domain)
        (only (mes factory inventory) add-stock kit-shortages pick-kit)
        (only (mes factory inspection) inspection-progress))

(define (path stem) (string-append "examples/industrial/" stem ".scm"))
(define (load-site stem)
  (define f (read-factory (path stem)))
  (define steps (apply append (map cdddr (rows 'recipe (cdddr (factory-datum f))))))
  (define shapes (make-hashtable equal-hash equal?))
  (for-each (lambda (op) (hashtable-set! shapes op #t)) steps)
  (printf "~a: ~a ops, ~a distinct raw op forms (before linking)\n"
          stem (length steps) (hashtable-size shapes))
  f)
(define (step f recipe id)
  (or (find (lambda (op) (equal? id (operation-name op))) (recipe-ops (recipe-of f recipe)))
      (error 'probe "missing step" recipe id)))
(define (spec f id) (ops-item (factory-execution f) 'standards id))
(define (inside? spec value) (<= (get spec 'lower) value (get spec 'upper)))

;; A: count integer design points, not production frequencies. The broad
;; envelope is a declared sensitivity assumption, not the released R2 model.
(define (bearing f)
  (define inner (spec f "I沟径"))
  (define outer (spec f "O沟径"))
  (define (screen o i ball) (- o i (* 2 ball)))
  (define (coverage sku grade)
    (define target (spec f (string-append sku "游隙")))
    (define plan (ops-find (factory-operations f) 'incomingPlans 'part grade))
    (define sphere (ops-item plan 'checks "球径"))
    (define eligible 0) (define rings 0) (define both 0) (define unsafe 0)
    (assert (= 9 (cdr (assoc grade (part-bom (product f sku))))))
    (assert (for-all (lambda (s) (equal? "um" (get s 'unit))) (list target inner outer sphere)))
    (do ([o 46011 (+ o 1)]) ((> o 46021))
      (do ([i 30995 (+ i 1)]) ((> i 31005))
        (do ([b 7495 (+ b 1)]) ((> b 7501))
          (let* ([ok (inside? target (screen o i b))]
                 [pair (and (inside? inner i) (inside? outer o))]
                 [admit (and pair (inside? sphere b))])
            (when ok (set! eligible (+ eligible 1)))
            (when (and pair ok) (set! rings (+ rings 1)))
            (when (and admit ok) (set! both (+ both 1)))
            (when (and admit (not ok)) (set! unsafe (+ unsafe 1)))))))
    (printf "~a: broad=~a narrow-rings=~a with-grade=~a admitted-outside-window=~a\n"
            sku eligible rings both unsafe))
  ;; Unit-level pick only: synthetic available stock, not IQC or consumption.
  (define order "test")
  (define product-at-step (operation-product f (row 'sku "A-S" 'recipe "A-S-R1" 'index 0 'charged '())))
  (define fragments
    (fold-left (lambda (xs item) (apply add-stock xs item)) '()
      `(("r1" "I" ,order 1) ("r2" "O" ,order 1)
        ("batch1" "BALL" "" 5) ("batch2" "BALL" "" 4))))
  (define stock (add-stock fragments "batch3" "BALL" "" 9))
  (define gaps (map (lambda (i) (map (lambda (b) (screen 46016 i b)) '(7500 7496))) '(31004 31000)))
  (define (admissible pair) (for-all (lambda (n) (inside? (spec f "A-S游隙") n)) pair))
  (coverage "A-S" "BALL") (coverage "A-L" "BALL-L")
  ;; Hypothetical broad limits only. Two possible assignments of two
  ;; complete nine-ball groups to two separate pairs of rings.
  (printf "A: broad gap rows for 7500/7496: ~s; both pass in order/swapped: ~s/~s\n"
          gaps (admissible (list (caar gaps) (cadadr gaps))) (admissible (list (cadar gaps) (caadr gaps))))
  (printf "A: shortages with 5+4 only: ~s\n" (kit-shortages f fragments product-at-step 1 order))
  (assert (equal? "合套装球" (operation-name (car (recipe-ops (recipe-of f "A-S-R1"))))))
  (let-values ([(remaining picks) (pick-kit f stock product-at-step 1 order)])
    (printf "A: selected ball slices (lot qty): ~s\n"
      (map (lambda (p) (list (get p 'lot) (get p 'qty)))
           (filter (lambda (p) (equal? "BALL" (get p 'sku))) picks)))))

;; B: use the real arrival and inspection commands. Change only the order
;; size. Stop after the first operation starts, without scripting a result.
(define (panel f)
  (define (advance s t cmd)
    (let-values ([(next events) (factory-transition f s t cmd)]) next))
  (define (prefix s e)
    (let ([cmd (caddr e)])
      (case (car cmd)
        [(samples) s]
        [(schedule-job) (advance s (car e) (append (list-head cmd 5) '(1) (list-tail cmd 6)))]
        [else (advance s (car e) cmd)])))
  (define dispatch (fold-left prefix (fresh f)
                     (filter (lambda (e) (<= (car e) 1000)) (read-scenario (path "bcm-trial")))))
  (define run (let ([runs (get dispatch 'runs)]) (assert (= 1 (length runs))) (car runs)))
  (define token (get run 'token))
  (define lot (lot-of dispatch (car (get run 'members))))
  (assert (and (= 1 (get lot 'qty)) (equal? "清线核拼板" (operation-name (op-of f lot)))))
  (let* ([s (advance (advance dispatch 1001 (list 'ack token)) 1002 (list 'begin-work token))]
         [issued (ops-find s 'usage 'part "PCB")] [source (get issued 'lot)])
    (printf "B: panel positions received=~a consumed=~a left=~a\n"
            (get (ops-find s 'incoming 'id source) 'qty) (get issued 'qty)
            (get (ops-find s 'stock 'lot source) 'qty))))

;; D and C: make one change to an in-memory proposal only. Abort if the
;; source has drifted; never silently fall back to the original model.
(define (gear f)
  (define datum (factory-datum f))
  (define wrong (subst '(standard "G2旋向" "-" 2 "方向" 1 1 "M08")
                       '(standard "G2旋向" "-" 1 "方向" -1 -1 "M08") datum))
  (assert (not (equal? wrong datum)))
  (let ([candidate (compile-factory wrong)])
    (printf "D: compiled same-hand proposal, F2/G2=~s; original G2=~a\n"
            (map (lambda (id) (get (spec candidate id) 'lower)) '("F2旋向" "G2旋向"))
            (get (spec f "G2旋向") 'lower))))

(define (loom f)
  (define recipe (source-entry f 'recipe "C-L-R1"))
  (define target '(check "L-J1.3-J3.1"))
  (define (omit x) (if (pair? x) (map omit (remove target x)) x))
  (define proposal (subst (omit recipe) recipe (factory-datum f)))
  (define candidate (compile-factory proposal))
  (define (control m) (operation-control (step m "C-L-R1" "针脚矩阵")))
  (define (ids m) (map (lambda (s) (get s 'id)) (get (control m) 'standards)))
  ;; Coverage projection only. These keys do not assert any pass or release.
  (define others (remove (cadr target) (ids f)))
  (define keys (map (lambda (k) (row 'piece 1 'characteristic k 'failed 0)) others))
  (define (missing m) (get (inspection-progress (control m) 1 keys) 'remaining))
  (assert (and (member (cadr target) (ids f)) (equal? others (ids candidate))))
  (printf "C: compiled omission of ~a, same ~a observations; remaining original=~a candidate=~a\n"
          (cadr target) (length others) (missing f) (missing candidate)))

(parameterize ([print-unicode #t])
  (bearing (load-site "bearing"))
  (panel (load-site "bcm"))
  (gear (load-site "gearbox"))
  (loom (load-site "harness")))
