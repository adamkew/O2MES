;; Keep the effective-position baseline intact, add one physical carrier
;; contract in an isolated engineering proposal. All site and time constants
;; in this file are trial inputs, never dispatch rules.
(import (chezscheme) (swish mat) (tests support) (tests factory-parity) (mes factory model)
        (mes factory flow) (mes factory runtime) (mes factory evolution) (mes factory demand) (mes factory mom fulfillment)
        (mes calendar) (mes engine) (mes journal) (mes representation))
(define layout '(fixed-yield "PCB" "清洁分板"
                  (yield-site "P01") (yield-site "P02") (yield-site "P03") (yield-site "P04")))
(define (plant rule)
  (define base (read-factory "examples/industrial/bcm.scm"))
  (define board (source-entry base 'part "SMT-N"))
  (compile-factory (subst (append board (list rule)) board (factory-datum base))))
(define (stimuli)
  (define entries (cdr (call-with-input-file "examples/industrial/bcm-trial.scm" read)))
  (define (scale x)
    (define c (cadddr x))
    (case (car c)
      [(receive-material) (if (equal? (caddr c) "PCB") x
                            (list 'at (cadr x) (caddr x) (append (list-head c 3) (list (* 4 (cadddr c))) (list-tail c 4))))]
      [(schedule-job) (subst 12 4 x)]
      [else x]))
  (define (panel i)
    (define id (format "PN~a" i))
    (define r (string-append id "-RC")) (define q (string-append id "-IQ")) (define a (string-append id "-OK"))
    (define t (* 4 i))
    `((at ,t ,r (receive-material ,id "PCB" 4 0 "SUP-PCB" "HEAT-PCB" "EWH" ,r))
      (at ,(+ t 1) ,q (inspect-material ,id 1 "整拼位数" 4 "位" "M01" "EIQ" ,q))
      (at ,(+ t 2) ,a (release-material ,id ,q "release" "EPC" ,a "核对整拼"))))
  (define (post t . args)
    (list 'at t (format "input-~a" t) (append '(for-run "B-Base-01") args)))
  (define (mount face t)
    (define op (string-append face "面贴装"))
    (list (post t op "prove-program" "M06" (string-append "PLACE-N" face) 1 (format "P~a" t) "贴装速度" 95 "pct")
          (post (+ 1 t) op "begin-work")))
  (define (flash i)
    (define t (list-ref '(1500000 1620000 1740000 1860000 2300000 2480000 2630000
                          2850000 2970000 3090000 3210000 4050000) i))
    (list (post t "单板赋码" "bind-unit" (format "BRD-~a" (+ i 1)) "W11" (format "ID~a" i))
          (post (+ t 1) "单板赋码" "begin-work")
          (post (+ t 50000) "软件烧录" "prove-program" "M25" "FLASH-N" 1 (format "FLASH~a" i) "供电" 5000 "mV")
          (post (+ t 50001) "软件烧录" "begin-work")))
  (define (enclose i)
    ;; Source batch numbers are observations from the four-member cure runs,
    ;; NOT a rule that the executor may infer from a serial suffix.
    (define t (+ 5000000 (* i 120000)))
    (define src (list-ref '(16 15 14 13 20 19 18 17 24 23 22 21) i))
    (define code (format "BCM-~a" (+ i 1)))
    (list (post t "板壳绑定" "bind-unit" code "W14" (format "CASE~a" i))
          (post (+ 1 t) "板壳绑定" "fit-input" 1 "主板" (format "@B~a" src) (format "BRD-~a" (- src 12)) "W14" (format "FIT~a" i))
          (post (+ 2 t) "板壳绑定" "begin-work")
          (list 'at (+ 7000000 i) (format "receipt~a" i)
                (list 'receive-output (format "@B~a" (+ i 1)) 1 "待收" "EWH" (format "WH~a" i) code))))
  (append '(scenario) (map scale (filter (lambda (x) (<= (cadr x) 2000)) entries))
    (panel 2) (panel 3) (panel 4)
    (mount "A" 250000) (mount "A" 400000) (mount "A" 550000)
    (mount "B" 900000) (mount "B" 1450000) (mount "B" 2100000)
    '((at 1500000 "edge" (silent "B-Base-01" "板边检验")))
    (list (post 2050000 "板边检验" "finish-work")
          (post 2050001 "板边检验" "reading" "板边毛刺" 1 42 "um" "M19" "QA" 0 "Q1" "-" 1)
          (post 2050002 "板边检验" "reading" "板边毛刺" 1 53 "um" "M19" "QA" 0 "Q2" "-" 2)
          (post 2050003 "板边检验" "reading" "板边毛刺" 1 181 "um" "M19" "QA" 1 "Q3" "-" 3)
          (post 2050004 "板边检验" "reading" "板边毛刺" 1 36 "um" "M19" "QA" 0 "Q4" "-" 4)
          (post 2050005 "板边检验" "quality" "QA" "scrap" "毛刺超限" "Q4"))
    '((at 2050006 "restart" (restart)))
    (mount "A" 2700000) (mount "B" 3300000)
    (apply append (map flash (iota 12))) (apply append (map enclose (iota 12)))
    '((at 7000100 "close" (reconcile-job "B-Base-01" "EPC" "CLOSED" "核对余板与成品")))))

(define (at f scenario time inspect)
  (define inputs (read-scenario-port (open-input-string (format "~s" scenario)) (factory-name f)))
  (with-journals ([db (open-journal ":memory:" (factory-datum f) 'simulation)])
    (let* ([s (simulate-factory-through! f db inputs time)]
           [e (restore-factory f db 'simulation (lambda () time) (lambda (t actions) actions))]
           [history (journal-history db)])
      (define (reject cmd msg)
        (assert (guard (ex [(and (who-condition? ex) (eq? (condition-who ex) 'factory)
                                 (equal? msg (condition-message ex))) #t]) (submit! e "probe" cmd) #f))
        (assert (equal? s (engine-state e))) (assert (equal? history (journal-history db))))
      (assert (equal? s (engine-state e)))
      (assert (for-all (lambda (x) (zero? (get x 'difference))) (material-balances f s)))
      (inspect s reject (apply append (map (lambda (r) (list-ref r 4)) history))))))

(mat panel-contract-and-demand (factory panel)
  (define f (plant layout))
  (define rebuilt (compile-factory (json->instance factory-schema (instance->json factory-schema (factory-datum f)))))
  (define (reject thunk) (assert (guard (e [(and (who-condition? e) (memq (condition-who e) '(factory compile-model))) #t]) (thunk) #f)))
  (assert (equal? (factory-ir f) (factory-ir rebuilt)))
  (reject (lambda () (plant (subst "P02" "P03" layout))))
  (reject (lambda () (plant (subst "板边检验" "清洁分板" layout))))
  (reject (lambda () (plant (remove '(yield-site "P01") layout))))
  (reject (lambda () (audit-business-change! f (read-factory "examples/industrial/bcm.scm"))))
  (for-each (lambda (qty need)
              (let* ([rows (explode f "B-Base" qty (lambda (id) 0))]
                     [board (find (lambda (d) (equal? "SMT-N" (get d 'part))) rows)])
                (assert (= qty (get board 'gross))) (assert (= need (get board 'net)))
                (assert (= (- need qty) (get board 'allowance)))
                (assert (= need (get (find (lambda (d) (equal? "PCB" (get d 'part))) rows) 'gross)))))
            '(1 4 5 12) '(4 4 8 12)))

(mat panel-physical-source (factory panel)
  (define f (plant layout))
  (define one (subst '(schedule-job "试制" "B-Base-01" "B-Base" "台" 1 5 0 28800000 "B-Base-R1")
                     '(schedule-job "试制" "B-Base-01" "B-Base" "台" 12 5 0 28800000 "B-Base-R1") (stimuli)))
  (at f one 2000
    (lambda (s reject events)
      (assert (= 4 (get (ops-find s 'usage 'part "PCB") 'qty)))
      (assert (= 0 (get (ops-find s 'stock 'lot "IN-PCB") 'qty)))
      (assert (= 1 (get (order-of s "B-Base-01") 'qty)))
      (assert (= 3 (cdr (assoc "SMT-N" (get (order-of s "B-Base-01") 'allowance)))))
      (reject '(count-stock "IN-PCB" "裸板区" 4 "位" "EWH") "整拼数量差异须隔离，不得拆位或重建已耗载体")
      (reject '(schedule-job "试制" "RAW" "SMT-N" "板" 1 5 0 28800000 "SMT-N-R1")
              "固定产出半成品须由上层工单展开，不能直接作为交付目标")
      (reject '(receive-material "LOOSE" "PCB" 1 0 "供方" "试验" "EWH" "RC-L") "整拼须按唯一载体号一次接收全部板位")
      (reject '(receive-material "IN-PCB" "PCB" 4 0 "供方" "试验" "EWH" "RC-D") "来料批号已占用或有效期不符"))))

(mat panel-coordinates-are-not-interchangeable (factory panel)
  (define f (plant layout))
  (at f (stimuli) 1360000
    (lambda (s reject events)
      (define run (find (lambda (r) (member "@B25" (get r 'members))) (get s 'runs)))
      (define t (get run 'token))
      (assert (null? (rows 'carrier-separated events)))
      (reject (list 'record-unit t "@B25" "PN2:P02" "begin" "other-parent") "实扫坐标与载体或固定位置不符")
      (reject (list 'record-unit t "@B25" "IN-PCB:P04" "begin" "other-site") "实扫坐标与载体或固定位置不符")))
  (at f (stimuli) 1450000
    (lambda (s reject events)
      (define t (cadddr (car (rows 'carrier-separated events))))
      (reject (list 'finish-work t) "过期或未知的执行令牌")))
  (at f (stimuli) 3100000
    (lambda (s reject events)
      (assert (= 11 (apply + (map (lambda (x) (length (list-tail x 4))) (rows 'carrier-output events)))))
      (assert (null? (get s 'warehouse-receipts))))))

(mat panel-loss-before-and-after-separation (factory panel)
  (define f (plant layout))
  ;; Four failed positions before separation reject ONE intact carrier,
  ;; never invent four scanned child boards.
  (at f (append (stimuli) '((at 2001 "bad-print" (feedback "SMT-N" "A面SPI" "scrap" 4 180)))) 125000
    (lambda (s reject events)
      (assert (equal? '((carrier-rejected "@B25" "IN-PCB" 4)) (rows 'carrier-rejected events)))
      (assert (null? (rows 'carrier-separated events)))
      (assert (equal? '(yield-planned "B-Base-01" "SMT-N" 4 0 4 0) (cadr (rows 'yield-planned events))))))
  ;; After PN2:P03 another loss on PN3 draws down the planned excess.
  ;; No second make-up carrier may be released for the same shortage.
  (at f (append (stimuli) '((at 2100001 "bad-edge" (feedback "SMT-N" "板边检验" "scrap" 1 181)))) 2810000
    (lambda (s reject events)
      (assert (equal? '(yield-planned "B-Base-01" "SMT-N" 1 3 0 2) (caddr (rows 'yield-planned events))))
      (assert (= 2 (get s 'scrap)))
      (assert (= 4 (length (rows 'carrier-loaded events)))))))

(mat panel-yield-scrap-and-surplus (factory panel replay)
  (define f (plant layout))
  (at f (stimuli) 7000100
    (lambda (s reject events)
      (define used (filter (lambda (u) (equal? (get u 'part) "SMT-N")) (get s 'usage)))
      (define codes (apply append (map (lambda (u) (get u 'allocated_sites)) used)))
      (define left (filter (lambda (b) (and (equal? (get b 'sku) "SMT-N") (positive? (get b 'qty)))) (get s 'stock)))
      (assert (equal? '((carrier-scrapped "@B29" "PN2" "PN2:P03")) (rows 'carrier-scrapped events)))
      (assert (and (= 12 (length codes)) (member "PN2:P04" codes) (not (member "PN2:P03" codes))))
      (assert (and (= 1 (length left)) (= 3 (get (car left) 'qty))
                   (equal? '("PN4:P02" "PN4:P03" "PN4:P04") (cdr (get (car left) 'sites)))))
      (assert (equal? '(yield-planned "B-Base-01" "SMT-N" 1 0 4 3) (cadr (rows 'yield-planned events))))
      (let* ([r (car (get s 'reconciliations))] [b (car (get r 'surplus))]
             [all (apply append (map (lambda (x) (list-tail x 4)) (rows 'carrier-separated events)))]
             [accounted (append codes (get b 'sites) '("PN2:P03"))])
        (assert (equal? (get (car left) 'owner) (get r 'job)))
        (assert (and (= 3 (get b 'qty)) (equal? (get b 'lot) (get (car left) 'lot))))
        (assert (= 16 (length all)))
        (assert (equal? (list-sort string<? all) (list-sort string<? accounted))))
      (assert (null? (get s 'lots)))
      ;; A quantity-only receipt is not enough: a missing site prevents
      ;; reconciliation even if stock quantity still equals allowance.
      (let* ([b (car left)] [damaged (put b 'sites (cdr (get b 'sites)))]
             [view (put s 'stock (cons damaged (remq b (get s 'stock))))])
        (assert (member "SMT-N 固定产出余量、实存与坐标未核平" (reconciliation-gaps f view "B-Base-01"))))))
  (verify-model-parity! f (stimuli) '(#t 12 0 1)
    '(("events" "carrier-separated" 4) ("events" "carrier-scrapped" 1) ("consumed" "PCB" 16)
      ("consumed" "MCU" 16) ("consumed" "SMT-N" 12) ("events" "job-reconciled" 1))))
