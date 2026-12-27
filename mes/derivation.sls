;; One-way design-time transformation. Only a complete, unambiguous normal
;; path can become a linear recipe. The result has no dependency on plant
;; dispatch or the source project's mutable draft.
(library (mes derivation)
  (export route-options derive-factory restore-derivation commissioning-review)
  (import (chezscheme) (swish json) (mes model) (mes plan)
          (only (mes factory model) factory? factory-datum source-entry compile-factory require! rows)
          (only (mes factory manifest) factory-manifest))

  (define (ref obj key) (json:ref obj key #f))
  ;; Keep omissions as individual source elements. A branch selected in
  ;; the new factory is a separate design decision, never an inferred port.
  (define (losses r)
    (define manual (route-states r))
    (append
      (map (lambda (id) (json:make-object [kind "manual"] [from id])) manual)
      (map (lambda (edge)
             (json:make-object [kind (if (member (flow-from edge) manual) "decision" "exception")]
               [from (flow-from edge)] [event (flow-event edge)]
               [to (flow-to edge)] [limit (flow-limit edge)]))
           (filter (lambda (edge)
                     (or (member (flow-from edge) manual)
                         (not (equal? "complete" (flow-event edge)))))
                   (route-flows r)))))
  (define (normal-path plan route)
    (let loop ([node (plan-entry plan (route-id route))] [acc '()])
      (cond [(eq? node 'done)
             (and (= (length acc) (length (route-steps route))) (reverse acc))]
            [(or (symbol? node) (not (operation-step node))) #f]
            [else (loop (edge-target (operation-edge node "complete")) (cons (operation-step node) acc))])))
  (define (route-options p)
    (define m (read-model-port (open-input-string (ref p 'source)) 'route))
    (define plan (model->plan m))
    (define (step s)
      (json:make-object [id (step-id s)] [duration (step-duration s)] [resource (step-resource s)]
        [capacity (resource-capacity (model-resource m (step-resource s)))]))
    (define (describe r)
      (let ([steps (normal-path plan r)])
        (json:make-object [id (route-id r)] [steps (map step (or steps '()))]
          [manual (route-states r)] [losses (losses r)]
          [flows (map (lambda (f) (list (flow-from f) (flow-event f) (flow-to f) (flow-limit f)))
                      (route-flows r))])))
    (json:make-object [ok #t] [project (ref p 'id)] [generation (ref p 'generation)]
      [version (model-version m)] [routes (map describe (model-routes m))]))

  ;; Keep generated names distinct even when a user already named a step
  ;; 包装, or a resource has the same name as a generated skill pool.
  (define (available name used)
    (let loop ([candidate name] [i 2])
      (if (member candidate used) (loop (format "~a-~a" name i) (+ i 1)) candidate)))

  ;; Retain only the selected route and its referenced resources. Never
  ;; consult a mutable (or unrelated, on another server) project on import.
  (define (route-source p route resources)
    (define d (model->datum (read-model-port (open-input-string (ref p 'source)) 'route)))
    (define (included? x)
      (case (car x)
        [(resource) (member (cadr x) resources)]
        [(route) (equal? (cadr x) route)]
        [else #f]))
    (parameterize ([print-unicode #t] [print-level #f] [print-length #f] [print-graph #f])
      (format "~s" (append (list-head d 3) (filter included? (cdddr d))))))

  ;; Never trust the editable project package for the actual assignment.
  ;; Bind proof to the freshly compiled assets and the signed gate. Check
  ;; raw imports of a generated cell even when provenance was stripped.
  (define (commissioning-review project m obj now)
    (define trace (ref project 'derivation))
    (require! (factory? m) "生产仅接受工厂模型，请先从工艺路线建厂并完成现场绑定")
    (let* ([items (cdddr (factory-datum m))]
           [execution (assq 'execution items)] [site (assq 'operations items)]
           [reference (ref obj 'siteConfirmation)])
      (and (or trace (and execution (equal? (cadr execution) "cell:Piece")))
           (let ()
             (define (machine entry)
               (let* ([id (caddr entry)] [asset (source-entry m 'asset id)]
                      [station (cadddr asset)] [serial (cadddr entry)])
                 (require! (and (not (equal? station (string-append "工位-" id)))
                                (not (equal? serial id)))
                           "请用实际工位和设备序列号替换建厂占位" id)
                 (list id station (cadr entry) serial)))
             (define (employee person)
               (let* ([id (cadr person)] [role (caddr person)]
                      [certs (filter (lambda (c) (equal? id (caddr c)))
                                     (rows 'certificate (cddddr site)))])
                 (require! (and (not (equal? id role))
                                (exists (lambda (c)
                                          (and (not (equal? (cadr c) (string-append "C-" role)))
                                               (<= (list-ref c 4) now) (< now (list-ref c 5)))) certs))
                           "请绑定实际员工及在有效期内的现场证书" role)
                 (list role id (map cadr certs))))
             (require! (and site (not (equal? "试制企业" (caddr site))))
                       "请将试制企业、设备工位和人员证书替换为真实现场绑定")
             (require! (valid-id? reference) "请提供现场绑定确认单号 siteConfirmation")
             (json:make-object [reference reference] [enterprise (caddr site)]
               [stations (map machine (rows 'physical (cddddr site)))]
               [people (map employee (rows 'person (cddddr site)))]
               [losses (if trace (ref trace 'losses) '())])))))

  (define (restore-derivation t)
    (define origin (json:make-object [id (ref t 'project)] [name (ref t 'name)]
                     [generation (ref t 'generation)] [source (ref t 'routeSource)]))
    (define spec (json:extend-object t [expected (ref t 'generation)] [normalOnly #t]))
    (require! (and (valid-id? (ref origin 'id)) (valid-id? (ref origin 'name))
                   (fixnum? (ref origin 'generation)) (>= (ref origin 'generation) 0))
              "无效的建厂来源")
    (let-values ([(m cases trace) (derive-factory origin (ref t 'factoryName) spec)])
      (define manifest (ref trace 'initial))
      (require! (for-all (lambda (k) (equal? (ref manifest k) (ref (ref t 'initial) k)))
                         (vector->list (hashtable-keys manifest)))
                "来源路线与建厂时的模型清单不一致")
      (values cases trace)))

  (define (derive-factory p name spec)
    (define input (route-options p))
    (define route (ref spec 'route))
    (define r (find (lambda (r) (equal? route (ref r 'id))) (ref input 'routes)))
    (define product (ref spec 'product))
    (define material (ref spec 'material))
    (define quantity (ref spec 'quantity))
    (define usage (ref spec 'usage))
    (define mode (ref spec 'inspection))
    (define back (json:ref spec 'rework ""))
    (define limit (json:ref spec 'limit 0))
    (require! (and (equal? (ref p 'id) (ref spec 'project))
                   (eqv? (ref p 'generation) (ref spec 'expected))) "来源项目或草稿代次已变化，请重新选择路线")
    (require! (and r (pair? (ref r 'steps))) "正常完工路径必须依次覆盖所有设备工序并到达完工")
    (require! (or (null? (ref r 'flows)) (eq? #t (ref spec 'normalOnly)))
              "原路线含显式分支，请确认仅提取正常完工路径")
    (require! (and (valid-id? name) (valid-id? product) (valid-id? material) (not (equal? product material))
                   (fixnum? usage) (<= 1 usage 100000) (fixnum? quantity) (<= 1 quantity 10000)
                   (member mode '("append" "last"))) "请核对项目、不同的物料与成品编码、用量、试制数量和终检方式")
    (build p input r name product material quantity usage mode back limit))

  (define (build p input r name product material quantity usage mode back limit)
    (define route (ref r 'id))
    (define steps (ref r 'steps))
    (define ids (map (lambda (x) (ref x 'id)) steps))
    (define last? (equal? mode "last"))
    (define terminal (car (reverse steps)))
    (define check (if last? (ref terminal 'id) (available "终检" ids)))
    (define pack (available "包装" (cons check ids)))
    (define normal (if last? (list-head steps (- (length steps) 1)) steps))
    (define pools (fold-left (lambda (p s)
                               (let ([id (ref s 'resource)])
                                 (if (assoc id p) p (append p (list (cons id (ref s 'capacity)))))))
                             '() steps))
    (define reserved (map car pools))
    (define test-pool (if last? (ref terminal 'resource) (available "量检设备" reserved)))
    (define pack-pool (available "包装设备" reserved))
    (define machine-pools (append pools (if last? '() (list (cons test-pool 1))) (list (cons pack-pool 1))))
    (define (skill name) (available name (map car machine-pools)))
    (define operator (skill "操作岗"))
    (define inspector (skill "质检岗"))
    (define planner (skill "班长"))
    (define warehouse (skill "仓管"))
    (define (op id kind duration machine)
      (let ([qa (equal? kind "test")])
        `(op ,id ,kind 0 ,duration 1 ,(if (and qa (positive? limit)) back "-") ,(if qa limit 0)
           (require ,machine) (require ,(if qa inspector operator))
           (perform ,(if qa "cell:Test" "cell:Run") ,material)
           (control "direct" ,(if qa "Defects" "-") "recovery"))))
    (define (operation s) (op (ref s 'id) "run" (ref s 'duration) (ref s 'resource)))
    (define (script lab? rw?)
      (parameterize ([print-unicode #t] [print-level #f] [print-length #f])
        (format "~s\n"
          `(scenario
            ,@(if lab? '((at 0 "sample" (samples "Defects" 0 "件"))) '())
            ,@(if rw? `((at 0 "reject" (feedback ,product ,check "rework" 1 1))) '())
            (at 0 "supply" (receive "RAW-1" ,material ,(* quantity usage)))
            (at 0 "order" (order "WO-1" ,product ,quantity 10 86400000))))))
    (define (scenario id title lab? rw?)
      (json:make-object [id id] [title title] [scenario (script lab? rw?)]
        [checks (if lab?
                    (let ([n (+ quantity (if rw? 1 0))])
                      (list (list "consumed" material (* quantity usage))
                            (list "events" "reading" n)
                            (list "events" "quality-decision" n)))
                    '(("events" "reading" 0) ("events" "inspection-required" 1)))]
        [expect (list lab? (if lab? quantity 0) (if rw? 1 0) 0)]))
    (require! (and (fixnum? limit)
                   (or (and (zero? limit) (equal? back ""))
                       (and (<= 1 limit 100) (not (equal? back "-"))
                            (exists (lambda (s) (equal? back (ref s 'id))) normal))))
              "返工必须指向终检之前的工序，次数为 1 至 100")
    (require! (or (not last?) (= 1 (cdr (assoc test-pool pools))))
              "单一规范只绑定一台量具，请选择追加终检以保留原设备并行容量")
    ;; Avoid allocating an unbounded asset list from a scalar capacity.
    (require! (<= (apply + (map cdr pools)) 256) "自动派生最多展开 256 台来源设备")
    (let* ([machines (apply append
                       (map (lambda (pair i)
                              (map (lambda (j) (list (format "M~a-~a" (+ 1 i) (+ 1 j)) (car pair)))
                                   (iota (cdr pair))))
                            machine-pools (iota (length machine-pools))))]
           [gauge (car (find (lambda (x) (equal? (cadr x) test-pool)) machines))]
           [people (append (list (list "QA" inspector) (list "LEAD" planner) (list "WH" warehouse))
                           (map (lambda (m) (list (string-append "P-" (car m)) operator)) machines))]
           [m (compile-factory
               `(factory ,name 1
                  (ontology "cell" 1
                    (concept "cell:Run" "operation" "-") (concept "cell:Test" "operation" "-")
                    (concept "cell:Station" "machine" "-") (concept "cell:Worker" "skill" "-")
                    (concept "cell:Inspector" "skill" "-") (concept "cell:Direct" "attempt" "-")
                    (concept "cell:Count" "evidence" "-") (concept "cell:Piece" "unit" "-")
                    (concept "cell:Resume" "decision" "-")
                    (needs "cell:Run" "cell:Station" "cell:Worker")
                    (needs "cell:Test" "cell:Station" "cell:Inspector"))
                  (place "车间" "shop" "@factory") (place "产线" "line" "车间")
                  ,@(map (lambda (x) `(place ,(string-append "工位-" (car x)) "station" "产线")) machines)
                  (place "仓库" "store" "@factory") (place "RM" "bin" "仓库") (place "FG" "bin" "仓库")
                  (shift "全天" 86400000 0 86400000)
                  ,@(map (lambda (x) `(pool ,(car x) "machine")) machine-pools)
                  ,@(map (lambda (id) `(pool ,id "skill")) (list operator inspector planner warehouse))
                  ,@(map (lambda (x) `(asset ,@x ,(string-append "工位-" (car x)) "全天"
                                       (capability "cell:Station" ,material))) machines)
                  ,@(map (lambda (x) `(asset ,@x ,(if (equal? (cadr x) warehouse) "仓库" "产线") "全天"
                                       (qualified ,(if (equal? (cadr x) inspector) "cell:Inspector" "cell:Worker"))))
                         people)
                  (part ,material ,material "件" "buy" "RM" 1)
                  (part ,product ,product "件" "finish" "FG" 1 (need ,material ,usage))
                  (recipe ,route ,product ,@(map operation normal)
                    ,(op check "test" (if last? (ref terminal 'duration) 1000) test-pool)
                    ,(op pack "pack" 1000 pack-pool))
                  (operations ,name "试制企业" ,warehouse (area "生产区" "车间") (area "物流区" "仓库")
                    ,@(map (lambda (x) `(physical ,(string-append "EQ-" (car x)) ,(car x) ,(car x))) machines)
                    ,@(map (lambda (x) `(person ,(car x) ,(car x) ,(cadr x))) people)
                    ,@(map (lambda (x) `(certificate ,(string-append "C-" (car x)) ,@x 0 4102444800000)) people)
                    (schedule "ERP"))
                  (execution "cell:Piece" "QA" "LEAD" "Defects"
                    (strategy "direct" "cell:Direct" "direct" 5000)
                    (standard "Defects" "cell:Count" 1 "件" 0 0 ,gauge)
                    (applies "Defects" ,product ,check ,route)
                    (policy "recovery" "cell:Resume" "unavailable" "delay" 60000
                      (alternative "resume" 0) (alternative "restart" 1)))))]
           [cases (append (list (scenario "main" "齐套试制与入库" #t #f)
                                (scenario "hold" "缺少实测，等待终检" #f #f))
                          (if (positive? limit) (list (scenario "rework" "超差返工与复检" #t #t)) '()))]
           [trace (json:extend-object r [route route] [project (ref p 'id)] [name (ref p 'name)]
                    [factoryName name] [routeSource (route-source p route reserved)]
                    [material material] [product product] [quantity quantity] [usage usage]
                    [generation (ref input 'generation)] [version (ref input 'version)]
                    [inspection mode] [test check] [pack pack] [rework back] [limit limit]
                    [mapping
                      (map (lambda (s)
                             (json:make-object [source (ref s 'id)] [resource (ref s 'resource)]
                               [recipe route] [operation (ref s 'id)] [duration (ref s 'duration)]
                               [kind (if (equal? (ref s 'id) check) "test" "run")]
                               [machines (map car (filter (lambda (x) (equal? (cadr x) (ref s 'resource))) machines))]))
                           steps)]
                    [generated (append (if last? '() (list check)) (list pack))]
                    [placeholders
                      (json:make-object [enterprise "试制企业"]
                        [stations (map (lambda (x) (list (car x) (string-append "工位-" (car x)))) machines)]
                        [certificates (map (lambda (x) (list (car x) (string-append "C-" (car x)))) people)])]
                    [initial (factory-manifest m)])])
      (values m cases trace))))
