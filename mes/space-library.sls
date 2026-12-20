(library (mes space-library)
  (export init-space-library! space-catalog capture-space!)
  (import (chezscheme) (swish db) (swish json) (only (swish erlang) erlang:now)
          (mes projects) (mes workbench) (mes governance) (mes protocol)
          (only (mes metamodel) valid-id?) (only (mes representation) instance->json)
          (only (mes factory analysis) factory-ir-info)
          (only (mes factory model) factory-schema))

  ;; Studio design assets, not releases or a second inventory. Sharing is per
  ;; immutable revision and addresses a single other local factory project.
  (define (init-space-library! db)
    (transaction db
      (execute "CREATE TABLE IF NOT EXISTS space_templates(
        owner TEXT NOT NULL, name TEXT NOT NULL, revision INTEGER NOT NULL,
        recipient TEXT NOT NULL, kind TEXT NOT NULL, snapshot TEXT NOT NULL,
        PRIMARY KEY(owner,name,revision))")))
  (define (space-catalog db project)
    (define id (field project 'id))
    (json:make-object [ok #t]
      [templates (map (lambda (v) (parse-json (vector-ref v 0)))
        (transaction db (execute "SELECT snapshot FROM space_templates
          WHERE owner=? OR recipient=? ORDER BY owner,name,revision DESC" id id)))]))

  ;; Opt-in single-operation contract. Resolve IDs in the source generation,
  ;; never trust client-supplied parameters or copy run/approval identities.
  (define (operation-port model request equipment inside? factory)
    (define (lookup rows id)
      (or (find (lambda (r) (equal? id (field r 'id))) rows) (error 'studio "加工定义引用不存在" id)))
    (define (part id) (lookup (field model 'parts) id))
    (define route (lookup (field model 'recipes) (field request 'recipe)))
    (define op (lookup (field route 'steps) (field request 'step)))
    (define product (part (field route 'part)))
    (define (pools kind)
      (filter (lambda (id) (equal? kind (field (lookup (field model 'pools) id) 'kind)))
        (map (lambda (r) (field r 'pool)) (field op 'requires))))
    (define machines (pools "machine")) (define skills (pools "skill"))
    (define kit (and (pair? (field op 'kitStandards)) (car (field op 'kitStandards))))
    (define control (and (pair? (field op 'controls)) (car (field op 'controls))))
    (define constraint (or (and (pair? (field op 'bindings)) (car (field op 'bindings)))
                           (and (pair? (field op 'activities)) (car (field op 'activities)))))
    (define ontology (and constraint (pair? (field model 'ontologies)) (car (field model 'ontologies))))
    (define (eligible? machine)
      (let* ([row (find (lambda (x) (and (equal? (field x 'recipe) (field route 'id))
                                         (equal? (field x 'op) (field op 'id)))) (factory-ir-info factory))]
             [semantic (field row 'semantic)])
        (and semantic (exists (lambda (c)
          (and (field c 'accepted) (equal? (field c 'role) "machine")
               (exists (lambda (a) (and (equal? machine (field a 'pool)) (equal? (field a 'id) (field c 'asset)))) equipment)))
          (field semantic 'candidates)))))
    (define (material d)
      (let ([p (part (field d 'part))])
        (json:extend-object d [unit (field p 'unit)] [kind (field p 'kind)])))
    (unless (and (equal? (field op 'kind) "run") (zero? (field op 'limit)) (equal? (field op 'rework) "-")
                 (= 1 (length machines)) (<= (length skills) 1)
                 (= (length (field op 'requires)) (+ 1 (length skills)))
                 (exists (lambda (a) (equal? (field a 'pool) (car machines))) equipment)
                 (or (not constraint) (and ontology (eligible? (car machines))))
                 (or (not kit) (inside? (field kit 'point)))
                 (or (not control) (equal? (field control 'standard) "-"))
                 (for-all (lambda (key) (or (memq key '(id kind setup cycle capacity rework limit requires doses kitStandards controls bindings activities))
                                             (null? (field op key)))) (vector->list (hashtable-keys op)))
                 (or (not (eq? op (car (field route 'steps)))) (null? (field product 'bom))
                     (exists (lambda (s) (or (pair? (field s 'feeds)) (pair? (field s 'doses)))) (field route 'steps))))
      (error 'studio "仅支持所选空间内的独立加工定义；不能略过隐式用料、特殊工序或外部交接点"))
    (json:make-object [recipe (field route 'id)] [step (field op 'id)] [machine (car machines)]
      [skill (and (pair? skills) (car skills))] [setup (field op 'setup)] [cycle (field op 'cycle)] [capacity (field op 'capacity)]
      [inputs (map material (field op 'doses))] [kit kit] [constraint constraint]
      [ontology (and ontology (json:make-object [id (field ontology 'id)] [version (field ontology 'version)]))]
      [start (and control (field (lookup (field (car (field model 'executions)) 'strategies) (field control 'strategy)) 'mode))]
      [output (json:make-object [unit (field product 'unit)] [kind (field product 'kind)])]))

  ;; A release gate is a requirement on an existing target inspection, not
  ;; authority to nominate a new gauge, inspector, calibration or reviewer.
  (define (inspection-port model op ids equipment)
    (define execution (car (field model 'executions)))
    (define control (car (field op 'controls)))
    (define spec (find (lambda (s) (equal? (field s 'id) (field control 'standard))) (field execution 'standards)))
    (define plan (and (pair? (field op 'inspections)) (car (field op 'inspections))))
    (define back (member (field op 'rework) ids))
    (unless (and spec plan (null? (field plan 'checks))
                 (exists (lambda (a) (equal? (field a 'id) (field spec 'gauge))) equipment)
                 (or (and back (positive? (field op 'limit)))
                     (and (equal? "-" (field op 'rework)) (zero? (field op 'limit))))
                 (for-all (lambda (key) (or (memq key '(id kind setup cycle capacity rework limit requires controls inspections))
                                             (null? (field op key)))) (vector->list (hashtable-keys op))))
      (error 'studio "末检须为单特性、量具在本层且返工不越过单元入口"))
    (json:make-object [step (field op 'id)] [plan plan] [limit (field op 'limit)]
      [back (and back (- (length ids) (length back)))] [recheck (equal? (field execution 'recheck) (field spec 'id))]
      [id (field spec 'id)] [type (field spec 'type)] [revision (field spec 'revision)]
      [unit (field spec 'unit)] [lower (field spec 'lower)] [upper (field spec 'upper)]))

  (define (behavior-port model request equipment inside? factory)
    (define ids (json:ref request 'steps #f))
    ;; segment-v1 cannot represent a runtime admission contract. Copying
    ;; geometry alone is fine; extracting behavior must never erase it.
    (when (exists (lambda (call)
                    (and (equal? (field call 'recipe) (field request 'recipe))
                         (exists (lambda (link) (member (field link 'step)
                                                 (if (list? ids) ids (list (json:ref request 'step #f)))))
                                 (field call 'links))))
                  (field model 'unitCalls))
      (error 'studio "原生制造单元不能降级为加工模板；请只保存空间，或使用制造单元组合包"))
    (if (not (hashtable-contains? request 'steps))
        (operation-port model request equipment inside? factory)
        (let* ([recipe (field request 'recipe)]
               [route (find (lambda (r) (equal? (field r 'id) recipe)) (field model 'recipes))]
               [all (if route (field route 'steps) '())]
               [tail (and (list? ids) (pair? ids) (memp (lambda (s) (equal? (car ids) (field s 'id))) all))])
          (unless (and tail (not (hashtable-contains? request 'step)) (<= 2 (length ids) 32) (<= (length ids) (length tail))
                       (for-all (lambda (s) (and (for-all (lambda (k) (null? (field s k))) '(branches parallels choices entries splitting))
                         (or (equal? (field s 'id) (car (last-pair ids))) (not (member (field s 'rework) ids))))) all))
            (error 'studio "复合单元须为 2 至 32 道顺序工序，不能跨分支、拆分或外部返工"))
          (let* ([ops (list-head tail (length ids))] [last (car (last-pair ops))]
                 [inspect? (equal? "inspect" (field last 'kind))]
                 [runs (if inspect? (list-head ids (- (length ids) 1)) ids)])
            (unless (equal? ids (map (lambda (s) (field s 'id)) ops)) (error 'studio "工序必须连续且保持原顺序"))
            (json:make-object [kind "segment-v1"] [recipe recipe]
              [ports (map (lambda (id) (operation-port model (json:make-object [recipe recipe] [step id]) equipment inside? factory)) runs)]
              [gate (and inspect? (inspection-port model last runs equipment))])))))

  ;; Extract only the selected engineering subtree from the server's compiled
  ;; draft. Never persist a browser-supplied definition, people, serials,
  ;; credentials, orders, schedules, applications or scenario commands.
  (define (space-snapshot project root port)
    (define factory (project-model (field project 'source)))
    (define model (instance->json factory-schema (project-datum factory)))
    (define places (field model 'places))
    (define scope (make-hashtable string-hash string=?))
    (define (inside? id) (hashtable-contains? scope id))
    (define (walk id)
      (hashtable-set! scope id #t)
      (for-each (lambda (p) (when (equal? (field p 'parent) id) (walk (field p 'id)))) places))
    (define (ids xs) (map (lambda (x) (field x 'id)) xs))
    (define (selected key rows) (filter (lambda (r) (inside? (field r key))) rows))
    (define machine-pools (ids (filter (lambda (p) (equal? (field p 'kind) "machine")) (field model 'pools))))
    (define frame (find (lambda (a) (equal? "o2mes.space.frame.v1" (field a 'id))) (field model 'attributes)))
    (define base (find (lambda (p) (equal? root (field p 'id))) places))
    (unless (and base (not (equal? root "@factory"))) (error 'studio "请选择现有车间、产线或工位"))
    (walk root)
    (let* ([group (selected 'id places)] [resources (selected 'place (field model 'assets))]
           [equipment (filter (lambda (a) (member (field a 'pool) machine-pools)) resources)]
           [keys (ids equipment)] [layout (and (pair? (field model 'layouts)) (car (field model 'layouts)))]
           [boxes (if layout (filter (lambda (b) (member (field b 'asset) keys)) (field layout 'machines)) '())]
           [lanes (if layout (field layout 'lanes) '())]
           [internal (filter (lambda (l) (and (member (field l 'origin) keys) (member (field l 'destination) keys))) lanes)]
           [crossing (filter (lambda (l) (not (eq? (and (member (field l 'origin) keys) #t)
                                                    (and (member (field l 'destination) keys) #t)))) lanes)])
      (unless (for-all (lambda (p) (member (field p 'kind) '("shop" "line" "station"))) group)
        (error 'studio "空间模板不能包含仓库或库位，请另选生产子树"))
      (unless (= (length boxes) (length keys)) (error 'studio "请先确认并保存所有设备的空间布局"))
      (unless (for-all (lambda (l) (for-all (lambda (c) (exists (lambda (a) (equal? (field a 'pool) (field c 'pool))) equipment))
                                             (field l 'carriers))) internal)
        (error 'studio "内部通道依赖外部搬运组，请扩大提取范围"))
      (json:make-object [root root] [kind (field base 'kind)] [places group]
        [behavior (and port (behavior-port model port equipment inside? factory))]
        [equipment (map (lambda (a) (json:make-object [id (field a 'id)] [place (field a 'place)] [pool (field a 'pool)]
                      [provides (field a 'provides)] [capabilities (field a 'capabilities)])) equipment)]
        [machines boxes] [lanes internal] [external (length crossing)] [people (- (length resources) (length keys))]
        [frames (if (and frame (equal? (field frame 'scope) "place")) (selected 'owner (field frame 'entries)) '())])))

  (define (capture-space! db project obj)
    (define owner (field project 'id)) (define name (field obj 'name))
    (define recipient (field obj 'recipient)) (define previous (field obj 'previous))
    (define gen (field project 'generation))
    (unless (and (valid-id? name) (not (equal? name "-")) (valid-id? (field obj 'root))
                 (fixnum? previous) (<= 0 previous 2147483646) (equal? gen (field obj 'expected)))
      (error 'studio "模板参数无效或草稿已变化，请刷新后重试"))
    (unless (or (equal? recipient "") (and (valid-id? recipient) (not (equal? owner recipient))
              (equal? "factory" (field (find-project db recipient) 'family))))
      (error 'studio "共享目标必须是其他工厂项目"))
    (let* ([body (space-snapshot project (field obj 'root) (json:ref obj 'behavior #f))] [kind (field body 'kind)]
           [entry (json:extend-object body [uid (fresh-id)] [owner owner] [name name] [revision (+ previous 1)]
                    [recipient recipient] [generation gen] [created_ms (erlang:now)])]
           [result (with-project-generation db project (lambda ()
             (let ([last (execute "SELECT revision,kind FROM space_templates WHERE owner=? AND name=? ORDER BY revision DESC LIMIT 1" owner name)])
               (if (equal? last (if (zero? previous) '() (list (vector previous kind))))
                   (begin (execute "INSERT INTO space_templates VALUES (?,?,?,?,?,?)" owner name (+ previous 1) recipient kind (render-json entry)) #t)
                   #f))))])
      (unless result (error 'studio "模板重名、类型不符或已有新版本，请重新打开资产库"))
      (json:make-object [ok #t] [template entry]))))
