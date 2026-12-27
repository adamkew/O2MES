;; Read-only Studio design service. The returned model goes through the
;; ordinary draft-generation, qualification and commissioning paths.
(library (mes factory standard-work)
  (export standard-index trial-standard trial-upgrade trial-action trial-protocol trial-review trial-application)
  (import (chezscheme) (swish json) (mes representation) (mes workbench)
          (only (mes projects) field) (mes factory model) (mes factory inspection-source)
          (mes factory nonconformance) (mes factory business) (mes factory rollout) (only (mes factory evolution) audit-business-change!))

  (define (factory project)
    (require! (equal? (field project 'family) "factory") "工序标准只适用于工厂项目")
    (project-model (field project 'source)))
  (define (definition-json key)
    (json:make-object [entity (symbol->string (car key))] [id (cadr key)]))
  (define (definition-links form)
    (json:extend-object (definition-json (definition-key form))
      [dependsOn (map definition-json (definition-dependencies form))]))
  (define (describe pkg)
    (define (forms kind)
      (map (lambda (x) (instance->json factory-schema x)) (rows kind (get pkg 'forms))))
    (json:make-object [id (get pkg 'id)] [digest (get pkg 'digest)] [name (cadr (get pkg 'binding))]
      [supersedes (get pkg 'supersedes)]
      [definitions (map definition-links (get pkg 'forms))]
      [kind (if (eq? 'quality-rule (car (get pkg 'binding))) "quality" "operation")]
      [rules (forms 'define-rule)] [qualityRules (forms 'define-quality-rule)]
      [actions (forms 'define-operation)] [applications (forms 'define-application)]))
  (define (standard-index project . release)
    (define active (and (pair? release) (car release)))
    (define f (if active (project-model (field active 'source)) (factory project)))
    (define source (factory-datum f))
    (define catalog (standard-catalog))
    (define entries (factory-ir f))
    (define (impact next)
      (define prev (get next 'supersedes))
      (define (site pair) (json:make-object [recipe (car pair)] [step (cadr pair)]))
      (define (added p)
        (define (use triple)
          (json:make-object [command (car triple)] [role (cadr triple)] [policy (caddr triple)]))
        (json:make-object [id (get p 'id)] [type (get p 'type)] [uses (map use (get p 'uses))]))
      (define (inputs x)
        (json:make-object [action (get x 'action)] [fromRevision (get x 'fromRevision)] [toRevision (get x 'toRevision)]
          [prefixPreserved (get x 'prefixPreserved)]
          [addedInputs (and (get x 'addedInputs) (map added (get x 'addedInputs)))]))
      (and prev (exists (lambda (b) (equal? prev (field b 'id))) bindings)
           (let* ([old (find (lambda (p) (equal? (get p 'id) prev)) catalog)]
                  [report (standard-upgrade-impact f old next)])
             (json:make-object [from prev] [to (get next 'id)] [sourceMatches (get report 'sourceMatches)]
               [sites (map site (get report 'sites))] [shared (map site (get report 'shared))]
               [inputs (map inputs (get report 'inputs))]
               [changed (map definition-json (get report 'changed))] [added (map definition-json (get report 'added))]
               [conflicts (map definition-json (get report 'conflicts))]))))
    ;; Two sites may use the same guard name with different limits. Show
    ;; the resolved predicates and actual gauge limits, not only their IDs.
    (define (condition rule)
      (define (test x)
        (json:make-object [fact (get x 'fact)] [compare (get x 'compare)] [value (get x 'value)]))
      (json:make-object [id (get rule 'id)] [mode (get rule 'mode)] [tests (map test (get rule 'tests))]
                        [dependencies (get rule 'dependencies)]))
    (define (checks c)
      (map (lambda (spec)
             (let ([out (json:make-object [id (get spec 'id)] [revision (get spec 'revision)] [gauge (get spec 'gauge)]
                          [lower (get spec 'lower)] [upper (get spec 'upper)] [unit (get spec 'unit)])])
               (for-each (lambda (p) (json:set! out (car p) (cdr p))) (inspection-stamp c spec)) out))
           (get c 'standards)))
    (define (panel edge)
      (json:make-object [id (get edge 'id)] [label (get edge 'label)] [instruction (get edge 'instruction)]
        [guards (get (get edge 'guard) 'roots)] [conditions (map condition (get (get edge 'guard) 'rules))]
        [captions (if (assq 'captions edge)
                      (map (lambda (v) (json:make-object [id (get v 'id)] [label (get v 'label)])) (get edge 'captions)) '())]))
    (define (material line)
      (json:make-object [part (get line 'part)] [unit (part-unit (product f (get line 'part)))]
        [qty (get line 'qty)] [timing (get line 'timing)] [station (get line 'station)]))
    (define (materials entry ops)
      (if (and (equal? (get entry 'op) (operation-name (car ops)))
               (for-all (lambda (o) (null? (operation-feeds o))) ops))
          (map (lambda (n) (material (row 'part (car n) 'qty (cdr n) 'timing (get entry 'consumeAt) 'station "-")))
               (part-bom (product f (get entry 'part))))
          (map material (get entry 'feeds))))
    (define (binding entry)
      (define c (and (assq 'control entry) (get entry 'control)))
      (define pin (and c (assq 'stationStandard c) (get c 'stationStandard)))
      (define app (and c (assq 'application c) (get c 'application)))
      (and pin
        (let* ([ops (recipe-ops (recipe-of f (get entry 'recipe)))]
               [op (find (lambda (o) (equal? (operation-name o) (get entry 'op))) ops)])
          (json:make-object [id (get pin 'id)] [digest (get pin 'digest)]
            [approved (approved-standard? pin entry source)]
            [part (get entry 'part)] [recipe (get entry 'recipe)] [step (get entry 'op)]
            [resources (get entry 'requires)] [access (and app (get app 'role))]
            [eligible (map asset-id (filter (lambda (a) (exists (lambda (pool) (asset-eligible? op a pool))
                                                                 (operation-needs op))) (assets f)))]
            [panels (if app (map panel (get app 'transitions)) '())]
            [sample (and (not app) (get c 'count))] [checks (checks c)]
            [materials (materials entry ops)]))))
    ;; Only a fully verified station pin attributes an expanded definition
    ;; to a package. This is current use, not the author's import history.
    (define bindings (filter values (map binding entries)))
    (define bound (filter (lambda (p)
                            (exists (lambda (b) (and (field b 'approved) (equal? (get p 'id) (field b 'id))))
                                    bindings)) catalog))
    (define (project-definition x)
      (define key (definition-key x))
      (define (supplies? pkg) (exists (lambda (form) (equal? key (definition-key form))) (get pkg 'forms)))
      (and key (json:extend-object (definition-links x)
                 [boundPackages (map (lambda (p) (get p 'id)) (filter supplies? bound))])))
    (define (protocol x)
      (json:make-object [id (get x 'id)] [name (get x 'name)] [kind (get x 'kind)] [contract (get x 'contract)]
        [entity (symbol->string (get x 'key))] [parent (symbol->string (get x 'parent))]
        [parameters (map symbol->string (get x 'parameters))]))
    (define (protocol-binding entry)
      (define c (and (assq 'control entry) (get entry 'control)))
      (define (pin k) (and c (assq k c) (get c k)))
      (let* ([kit (pin 'kitStandard)] [p (or kit (pin 'firstStandard))])
        (and p (json:make-object [id (get p 'id)] [part (get entry 'part)] [step (get entry 'op)]
          [recipe (get entry 'recipe)] [checks (checks c)]
          [point (and kit (get kit 'point))] [exchange (and kit (get kit 'exchange))]
          [inspector (get c 'inspector)] [planner (get c 'planner)]))))
    (define (stage n)
      (json:make-object [stage (get n 'stage)] [role (get n 'role)] [title (get n 'title)] [instruction (get n 'instruction)]
        [routes (map (lambda (e) (json:make-object [on (get e 'on)] [to (get e 'to)])) (get n 'routes))]))
    (define (capability x)
      (json:make-object [command (get x 'command)] [from (get x 'from)] [to (get x 'to)]
                        [types (get x 'types)] [roles (get x 'roles)] [policies (get x 'policies)]
                        [observed (get x 'observed)]))
    (json:make-object [ok #t] [generation (and (not active) (field project 'generation))]
      [revision (and active (field active 'revision))] [name (field project 'name)]
      [site (and (factory-operations f) (get (factory-operations f) 'id))]
      [enterprise (and (factory-operations f) (get (factory-operations f) 'enterprise))]
      [businessApps (map (lambda (a) (instance->json factory-schema a))
                         (filter (lambda (a) (eq? 'business-app (car a))) (cdddr source)))]
      [components (map (lambda (link) (let ([obj (json:make-object)])
                           (for-each (lambda (p) (json:set! obj (car p) (cdr p))) link) obj)) (app-components f))]
      [caseGraph (map stage (review-graph))]
      [caseStandard (and (case-policy f) (instance->json factory-schema
                      (assq 'case-standard (list-tail (assq 'execution (cdddr source)) 5))))]
      [protocols (map protocol (protocol-catalog))]
      [protocolBindings (filter values (map protocol-binding entries))]
      [projectDefinitions (and (not active) (filter values (map project-definition (cdddr source))))]
      [upgradeImpacts (and (not active) (filter values (map impact catalog)))]
      [capabilities (map capability (capability-signatures))]
      [packages (map describe catalog)] [bindings bindings]))

  ;; Only one application definition is replaceable. The site's standard
  ;; pins, operation bodies, personnel and quality contracts are not inputs.
  (define (trial-application project request)
    (define f (factory project))
    (define model (instance->json factory-schema (factory-datum f)))
    (define app (field request 'application))
    (define id (field app 'id))
    (define apps (field model 'businessApps))
    (define old (find (lambda (a) (equal? id (field a 'id))) apps))
    (require! (eqv? (field request 'expected) (field project 'generation)) "草稿已更新，请重新核对业务应用")
    (require! (equal? (field request 'base) (and old (field old 'revision))) "目标应用已存在或原应用版次不符" id)
    (json:set! model 'businessApps (if old (map (lambda (a) (if (eq? old a) app a)) apps) (append apps (list app))))
    (let ([candidate (compile-factory (json->instance factory-schema model))])
      (audit-business-change! f candidate)
      (audit-business-change! candidate candidate)
      (let* ([run (project-preview "" ":memory:" candidate (field request 'scenario) #f)]
             [coverage (find (lambda (x) (equal? id (field x 'id))) (field run 'appCoverage))])
        (require! (and (field coverage 'pass) (field (field (field run 'status) 'operations) 'settled))
                  "应用试制必须履约、全部结案且覆盖每条转换；漏测" (field coverage 'missing))
        (json:extend-object run [coverage coverage]))))

  ;; Bind a site-wide board without accepting a replacement factory, an
  ;; arbitrary transition graph or a user-supplied release predicate.
  (define (trial-review project request)
    (define f (factory project))
    (define m (instance->json factory-schema (factory-datum f)))
    (define p (field request 'policy))
    (define old (case-policy f))
    (require! (eqv? (field request 'expected) (field project 'generation)) "草稿已更新，请重新核对工序")
    (require! (and (pair? (field m 'executions)) (factory-operational? f)
                   (exists (lambda (lib) (and (eq? (get lib 'key) 'case-standard)
                                             (equal? (get lib 'id) (field p 'id)))) (protocol-catalog)))
              "需要运营和受控执行，且必须选择已批准的审理标准")
    (json:set! (car (field m 'executions)) 'caseStandards (list p))
    (let* ([candidate (compile-factory (json->instance factory-schema m))]
           [policy (case-policy candidate)])
      (define (panel p id) (and p (find (lambda (r) (equal? id (get r 'stage))) (get p 'panels))))
      (audit-business-change! f candidate)
      (audit-business-change! candidate candidate)
      (let* ([preview (project-preview "" ":memory:" candidate (field request 'scenario) #f)]
             [status (field preview 'status)] [cases (field (field status 'execution) 'cases)]
             [log (apply append (map (lambda (c) (field c 'case_log)) cases))])
        (define (covered? stage) (exists (lambda (r) (equal? (field r 'stage) stage)) log))
        (require! (and (field status 'fulfilled) (pair? cases) (for-all (lambda (c) (field c 'closed)) cases)
                       (for-all covered? '("investigate" "measure" "propose" "review" "close")))
                  "试制必须覆盖逐件审理、独立复核、结案并履约")
        (for-each (lambda (n)
                    (let ([k (get n 'stage)])
                      (require! (or (equal? (panel policy k) (panel old k)) (covered? k)) "试制未覆盖修改的岗位页面" k)))
                  (review-graph))
        (json:extend-object preview [coverage (map (lambda (r) (field r 'stage)) log)]))))

  ;; A protocol is bound alongside the existing station. Only the local
  ;; delivery point and an optional restriction on exchange are editable.
  (define (trial-protocol project request)
    (define f (factory project))
    (define m (instance->json factory-schema (factory-datum f)))
    (define id (field request 'id))
    (define p (find (lambda (p) (equal? id (get p 'id))) (protocol-catalog)))
    (define recipe (field request 'recipe))
    (define step (field request 'step))
    (define (item xs id) (find (lambda (x) (equal? (field x 'id) id)) xs))
    (define route (item (field m 'recipes) recipe))
    (define target (and route (item (field route 'steps) step)))
    (define kit? (and p (eq? 'kit-standard (get p 'key))))
    (define (match? r) (and (equal? recipe (field r 'recipe)) (equal? step (field r 'step))))
    (define (evidence j)
      (if kit?
          (filter (lambda (r) (and (equal? "consumed" (field r 'action)) (json:ref r 'delivery #f)
                                   (match? r) (equal? id (field (field r 'delivery) 'standard))))
                  (field j 'material_actuals))
          (filter (lambda (r) (and (match? r) (equal? id (json:ref r 'first_standard #f))
                                   (equal? "reported" (field r 'outcome)))) (field j 'resource_actuals))))
    (require! (eqv? (field request 'expected) (field project 'generation)) "草稿已更新，请重新核对工序")
    (require! (and target p (not (eq? (get p 'key) 'case-standard)) (equal? (field target 'kind) (get p 'kind))) "协议与工序类型不符")
    (if kit?
        (json:set! target 'kitStandards (list (json:make-object [id id] [point (field request 'point)] [exchange (field request 'exchange)])))
        (json:set! target 'firstStandards (list (json:make-object [id id]))))
    (let ([candidate (compile-factory (json->instance factory-schema m))])
      (audit-business-change! f candidate)
      (audit-business-change! candidate candidate)
      (let* ([preview (project-preview "" ":memory:" candidate (field request 'scenario) #f)]
             [status (field preview 'status)] [records (apply append (map evidence (field (field status 'operations) 'jobs)))])
        (require! (and (field status 'fulfilled) (pair? records)) "试制必须覆盖该工序的配送实耗或首件放行，并完成工单")
        (json:extend-object preview [evidence records]))))

  ;; Composition is additive. Every proposed edge must own a new action
  ;; and must execute in the same isolated, completed trial.
  (define (trial-action project request)
    (define f (factory project))
    (define m (instance->json factory-schema (factory-datum f)))
    (define (item xs id) (find (lambda (x) (equal? (field x 'id) id)) xs))
    (define route (item (field m 'recipes) (field request 'recipe)))
    (define step (and route (item (field route 'steps) (field request 'step))))
    (define changes (field request 'changes))
    (define name (field request 'application))
    (define role (field request 'role))
    (define existing (item (field m 'applications) name))
    (define (bound? s)
      (exists (lambda (b) (equal? name (field b 'application))) (field s 'applicationBindings)))
    (define (add! object key x) (json:set! object key (append (field object key) (list x))))
    (define (covered? status action)
      (exists (lambda (job)
                (exists (lambda (r)
                          (and (equal? (field r 'recipe) (field route 'id)) (equal? (field r 'step) (field step 'id))
                               (exists (lambda (a) (and (equal? (field a 'application) name)
                                                        (equal? (field a 'operation) (field action 'id))))
                                       (json:ref r 'actions '())))) (field job 'resource_actuals)))
              (field (field status 'operations) 'jobs)))
    (require! (eqv? (field request 'expected) (field project 'generation)) "草稿已更新，请重新核对工序")
    (require! (and step (null? (field step 'stationStandards)) (null? (field step 'qualityBindings))
                   (if existing
                       (and (equal? role (field existing 'role)) (bound? step)
                            (= 1 (length (filter bound? (apply append (map (lambda (r) (field r 'steps)) (field m 'recipes)))))))
                       (null? (field step 'applicationBindings))))
              "只能新建或扩展本工序独占的本站应用，不能覆盖标准、共享应用或变更授权")
    (require! (and (list? changes) (<= 1 (length changes) 16)) "一次设计须有 1 到 16 个新增转换")
    (let ([app (or existing (json:make-object [id name] [role role] [transitions '()]))])
      (unless existing
        (add! m 'applications app)
        (add! step 'applicationBindings (json:make-object [application name])))
      (for-each
        (lambda (edge)
          (define action (field edge 'action))
          (define transition (field edge 'transition))
          (define guard (json:ref edge 'guard #f))
          (require! (and (equal? (field action 'id) (field transition 'action))
                         (not (item (field m 'actions) (field action 'id)))
                         (<= (length (field action 'inputs)) 24)
                         (for-all (lambda (tx) (and (<= (length (field tx 'effects)) 16)
                           (for-all (lambda (e)
                             (for-all (lambda (v) (equal? (field v 'source) "input")) (field e 'arguments)))
                           (field tx 'effects)))) (field action 'transactions)))
                    "请使用新动作名，组合器参数必须来自工位输入")
          (when guard
            (require! (and (not (item (field m 'rules) (field guard 'id)))
                           (exists (lambda (g) (equal? (field g 'rule) (field guard 'id))) (field transition 'guards)))
                      "新规则必须是本次转换使用的独立守卫")
            (add! m 'rules guard))
          (add! m 'actions action)
          (add! app 'transitions transition)) changes))
    (let ([candidate (compile-factory (json->instance factory-schema m))])
      (audit-business-change! f candidate)
      (audit-business-change! candidate candidate)
      (let* ([preview (project-preview "" ":memory:" candidate (field request 'scenario) #f)]
             [status (field preview 'status)])
        (for-each (lambda (edge)
                    (let ([action (field edge 'action)])
                      (require! (and (field status 'fulfilled) (covered? status action))
                                "试制必须执行新动作并完成工单" (field action 'id)))) changes)
        preview)))

  (define (trial-upgrade project request)
    (define catalog (standard-catalog))
    (define f (factory project))
    (define (package key)
      (define selection (field request key))
      (or (find (lambda (p) (and (equal? (get p 'id) (field selection 'id))
                                 (equal? (get p 'digest) (field selection 'digest)))) catalog)
          (error 'studio "目录版本已变化，请重新核对")))
    (require! (eqv? (field request 'expected) (field project 'generation)) "草稿已更新，请重新核对工序")
    (let* ([candidate (upgrade-factory f (package 'from) (package 'to))]
           [preview (project-preview "" ":memory:" candidate (field request 'scenario) #f)]
           [checks (upgrade-results (standard-upgrades f candidate) (field preview 'status))])
      (require! (and (pair? checks) (for-all (lambda (c) (field c 'pass)) checks))
                "试制必须覆盖全部升级工序并完成工单")
      (json:extend-object preview [upgrades checks])))

  ;; Only the selected step's local overlay and trial are supplied by the
  ;; caller. Never accept a client-provided implementation as a standard.
  (define (trial-standard project request)
    (define f (factory project))
    (define source (factory-datum f))
    (define m (instance->json factory-schema source))
    (define site (field request 'site))
    (define pkg (find (lambda (p) (equal? (get p 'id) (field site 'id))) (standard-catalog)))
    (define local (json:ref request 'localRules '()))
    (define (item rows key label)
      (or (find (lambda (r) (equal? (field r 'id) key)) rows) (error 'studio label key)))
    (define route (item (field m 'recipes) (field request 'recipe) "找不到工艺"))
    (define step (item (field route 'steps) (field request 'step) "找不到工序"))
    (define (absent? form)
      (let* ([key (definition-key form)]
             [prior (find (lambda (x) (equal? key (definition-key x))) (cdddr source))])
        (when (or (and prior (not (equal? prior form)))
                  (and (eq? (car form) 'define-rule) (exists (lambda (x) (equal? (field x 'id) (cadr form))) local)))
          (error 'factory (format "标准 ~a 与工程中的 ~a ~a 冲突，请核对定义来源或整包升级"
                                  (get pkg 'id) (car form) (cadr form))
                 (row 'code 'standard-name-conflict 'packages (list (get pkg 'id)) 'local #t
                      'entity (symbol->string (car form)) 'definition (cadr form)
                      'recipe (field request 'recipe) 'step (field request 'step))))
        (not prior)))
    (require! (eqv? (field request 'expected) (field project 'generation)) "草稿已更新，请重新核对工序")
    (require! (and pkg (equal? (get pkg 'digest) (field site 'digest))) "未知标准或目录版本已变化")
    (let* ([b (get pkg 'binding)] [quality? (eq? (car b) 'quality-rule)]
           [key (if quality? 'qualityBindings 'applicationBindings)]
           [bound (field step key)] [pins (field step 'stationStandards)])
      (require! (and (or (null? pins) (equal? (field (car pins) 'id) (get pkg 'id)))
                     (or (null? bound) (equal? (field (car bound) (if quality? 'rule 'application)) (cadr b))))
                "工序已绑定其他应用或策略，不能静默覆盖")
      ;; A newly authored predicate must be used by this overlay. Duplicate
      ;; names and invisible facts are also checked by the ordinary compiler.
      (require! (and (list? local) (<= (length local) 24)
                     (for-all (lambda (rule)
                                (and (not (equal? (field rule 'id) "-"))
                                     (exists (lambda (panel) (equal? (field rule 'id) (field panel 'guard)))
                                             (field site 'panels)))) local)) "附加规则必须绑定本站动作")
      (json:set! m 'rules (append (field m 'rules) local))
      (json:set! step key (list (instance->json factory-schema b)))
      (json:set! step 'stationStandards (list site))
      (let* ([candidate (compile-factory (append (json->instance factory-schema m)
                                                (filter absent? (get pkg 'forms))))]
             [script (field request 'scenario)])
        (audit-business-change! candidate candidate)
        (project-preview "" ":memory:" candidate script #f))))
)
