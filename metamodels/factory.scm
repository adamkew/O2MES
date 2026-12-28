;; One language for the factory, its operations and execution contracts.
(metamodel factory 28
  (entity factory "制造工厂"
    (field name "工厂" id)
    (field version "模型版本" (integer 1 2147483647))
    (contains ontologies ontology 0 1)
    (contains places place 1 *)
    (contains layouts layout 0 1)
    (contains shifts shift 1 *)
    (contains shiftOverrides shift-override 0 *)
    (contains pools pool 1 *)
    (contains assets asset 1 *)
    (contains parts part 1 *)
    (contains recipes recipe 1 *)
    (contains workflows workflow 0 *)
    (contains rules define-rule 0 128)
    (contains qualityRules define-quality-rule 0 128)
    (contains actions define-operation 0 128)
    (contains applications define-application 0 128)
    (contains businessApps business-app 0 32)
    (contains stocks stock 0 *)
    (contains substitutes substitute 0 *)
    (contains releaseRules release-rule 0 *)
    (contains operations operations 0 1)
    (contains executions execution 0 1)
    (contains attributes attribute 0 *)
    (contains unitDefinitions unit-definition 0 128)
    (contains unitInstances unit-instance 0 512)
    (contains unitCalls invoke-unit 0 512))
  ;; Unit contracts do not introduce a second recipe. Execution slots are
  ;; linked to a contiguous span of native operations by the compiler.
  (entity unit-definition "制造单元定义"
    (field id "定义编号" id) (field revision "定义版次" (integer 1 2147483647))
    (contains stages unit-stage 1 32)
    (contains inputs unit-input 0 128)
    (contains outputs unit-output 1 1))
  (entity unit-stage "工序槽位"
    (field id "槽位" id) (field kind "行为" (ref "run" "inspect"))
    (field start "开工模式" (ref "uncontrolled" "confirmed" "direct"))
    (field rework "段内回退" (ref unit-stage "-")) (field limit "返工上限" (integer 0 100))
    (contains checks unit-check 0 1))
  (entity unit-check "单元末检要求"
    (field standard "实测规范" text) (field type "证据类型" text) (field revision "规范版次" (integer 1 2147483647))
    (field unit "计量单位" text) (field lower "下限" (integer -2147483648 2147483647))
    (field upper "上限" (integer -2147483648 2147483647))
    (field inspector "全检指派" (ref "fixed" "pool")) (field recheck "兼作换件及召回复检" (ref "yes" "no")))
  (entity unit-input "用料端口"
    (field id "端口" id) (field kind "类别" (ref "buy" "make")) (field unit "单位" text)
    (contains uses unit-dose 1 32))
  (entity unit-dose "分次用料约束"
    (field stage "用料槽位" (ref unit-stage)) (field qty "单件用量" (integer 1 1000000)) (field timing "实耗时点" (ref "begin" "scan" "manual" "finish")))
  (entity unit-output "在制输出端口"
    (field id "端口" id) (field kind "工艺产出类别" (ref "make" "finish")) (field unit "单位" text))
  (entity unit-instance "制造单元实例"
    (field id "单元" id) (field definition "单元定义" (ref unit-definition))
    (field revision "锁定版次" (integer 1 2147483647)) (field place "所属空间" (ref place))
    (field wipLimit "在制批位上限" (integer 1 10000))
    (contains equipment unit-asset 1 32))
  (entity unit-asset "单元设备绑定"
    (scoped-ref stage unit-stage (parent definition))
    (field stage "槽位" text) (field asset "指定设备" (ref asset)) (field skill "所需技能" (ref pool "-")))
  (entity invoke-unit "制造单元调用"
    (field id "调用编号" id) (field instance "单元" (ref unit-instance)) (field recipe "工艺" (ref recipe))
    (contains links unit-link 1 32) (contains materials unit-material 0 128))
  (entity unit-link "工序映射"
    (scoped-ref stage unit-stage (via-instance)) (scoped-ref step op (parent recipe))
    (field stage "槽位" text) (field step "工序" text))
  (entity unit-material "用料映射"
    (scoped-ref port unit-input (via-instance))
    (field port "端口" text) (field part "目标物料" (ref part)))
  ;; A durable application owns documents. Bound manufacturing actions and
  ;; case decisions are evidence dependencies, never client-defined writes.
  (entity business-app "制造业务应用"
    (field id "应用编码" id) (field revision "应用版次" (integer 1 999999)) (field title "应用名称" text)
    (contains objects app-object 1 1) (contains states app-state 2 24)
    (contains tasks app-task 1 24) (contains edges app-edge 1 48) (contains pages app-page 1 24)
    (contains relations app-relation 0 8) (contains calculations app-calc 0 24))
  (entity app-relation "已结来源单"
    (field id "单号引用字段" id) (field source "来源应用" (ref business-app))
    (field revision "应用版次" (integer 1 999999)) (field origin "首次转换" text) (field terminal "办结转换" text))
  (entity app-calc "数值规则"
    (field id "规则编码" id) (field label "显示名" text) (field operator "运算" (ref "+" "-" "*" "min" "max"))
    (contains operands app-operand 2 2))
  (entity app-operand "数值操作数"
    (field fact "取值" (ref "value" "sum" "lines" "jobQty" "literal" "entry" "result"))
    (field field "字段、常数或 -" text) (field relation "来源单字段或 -" text))
  (entity app-object "工单业务单据"
    (field id "对象编码" id) (field label "单据名称" text)
    (contains fields app-field 1 24))
  (entity app-field "单据字段"
    (field id "字段编码" id) (field label "名称" text) (field scope "位置" (ref "header" "line"))
    (field type "类型" (ref "text" "positive" "integer" "part" "asset" "stock" "wip" "serial" "case" "document")))
  (entity app-state "单据状态"
    (field id "状态" id) (field kind "阶段" (ref "initial" "work" "closed" "approved"))
    (field page "页面" (ref app-page)))
  (entity app-task "办理岗位"
    (field id "任务" id) (field role "岗位" (ref "operator" "inspector" "planner" "warehouse" "maintenance" "leader"))
    (field skill "资格" (ref pool)) (field actor "办理资源（- 按资质）" (ref asset "-"))
    (field mode "独立性" (ref "assigned" "handoff" "independent"))
    (contains entries app-entry 0 12))
  (entity app-entry "岗位填写项"
    (field id "填写项编码" id) (field label "填写项名称" text) (field type "值类型" (ref "text" "integer" "positive")))
  (entity app-edge "业务转换"
    (field id "动作编码" id) (field label "操作按钮" text)
    (field from "起点" (ref app-state)) (field to "终点" (ref app-state)) (field task "任务" (ref app-task))
    (field kind "路径" (ref "normal" "exception")) (field mode "条件" (ref "all" "any"))
    (contains tests app-test 0 12) (contains links app-link 0 8))
  (entity app-test "单据条件"
    (field fact "来源" (ref "value" "sum" "lines" "jobQty" "result" "entry")) (field field "字段或 -" text)
    (field compare "比较" (ref "=" "!=" "<" "<=" ">" ">=")) (field value "比较值" text))
  (entity app-link "制造实绩依赖"
    (scoped-ref step op (self recipe))
    (field kind "来源" (ref "standard" "operation" "case" "consumption" "receipt")) (field source "标准、应用或物料" text)
    (field recipe "工艺" (ref recipe "-")) (field step "工序" text) (field action "动作或节点" text)
    (field revision "版次" (integer 1 999999)))
  (entity app-page "岗位页面"
    (field id "页面" id) (field title "标题" text) (field layout "版式" (ref "stack" "columns"))
    (contains blocks app-block 1 8))
  (entity app-block "业务组件"
    (field kind "内容" (ref "form" "lines" "query" "list" "job" "proofs" "history" "actions"))
    (field label "区块标题" text))
  (entity attribute "项目扩展字段"
    (field id "字段代码" id)
    (field label "显示名称" text)
    (field scope "适用对象" (ref "part" "asset" "recipe" "place"))
    (field datatype "数据类型" (ref "text" "integer" "boolean"))
    (field required "填写要求" (ref "required" "optional"))
    (contains entries attribute-value 0 *))
  (entity attribute-value "项目字段值"
    (field owner "所属对象" text)
    (field value "内容" text))
  (entity ontology "制造本体快照"
    (field id "命名空间" id)
    (field version "本体版本" (integer 1 2147483647))
    (contains concepts concept 1 *)
    (contains needs needs 1 *))
  (entity concept "领域概念"
    (field id "语义标识" id)
    (field kind "类别" (ref "operation" "machine" "skill" "attempt" "evidence" "unit" "decision"))
    (field parent "上位概念" (ref concept "-")))
  (entity needs "工艺能力规则"
    (field type "工艺类型" (ref concept))
    (field machine "设备能力" (ref concept))
    (field skill "人员资质" (ref concept)))
  (entity place "组织及库位"
    (field id "名称" id)
    (field kind "类型" (ref "shop" "line" "station" "store" "bin"))
    (field parent "上级" (ref place "@factory")))
  (entity layout "制造空间布局"
    (field width "厂房宽 mm" (integer 100 1000000))
    (field depth "厂房深 mm" (integer 100 1000000))
    (contains machines footprint 0 *)
    (contains racks rack 0 *)
    (contains lanes lane 0 *)
    (contains mounts mount 0 *))
  (entity mount "装配位置示意"
    (field parent "装配件" (ref part))
    (field component "组件" (ref part))
    (field sequence "装配示意顺序" (integer 1 100000))
    (field shape "外形" (ref "shaft" "disc" "board" "housing" "fastener" "block"))
    (field x "中心 X mm" (integer -100000 100000))
    (field y "中心 Y mm" (integer -100000 100000))
    (field z "中心 Z mm" (integer -100000 100000))
    (field width "宽 mm" (integer 1 100000))
    (field height "高 mm" (integer 1 100000))
    (field depth "深 mm" (integer 1 100000)))
  (entity lane "工序间搬运通道"
    (field id "通道" id)
    (field origin "起点设备" (ref asset))
    (field destination "终点设备" (ref asset))
    (field speed "速度 mm/s" (integer 1 100000))
    (field slots "到站缓冲批位" (integer 1 1000))
    (field enabled "启用" (ref "on" "off"))
    (contains carriers carrier-pool 0 1))
  (entity carrier-pool "共享搬运资源"
    (field pool "搬运设备组" (ref pool)))
  (entity footprint "设备几何"
    (field asset "设备" (ref asset))
    (field x "中心 X mm" (integer 0 1000000))
    (field z "中心 Z mm" (integer 0 1000000))
    (field width "宽 mm" (integer 100 1000000))
    (field depth "深 mm" (integer 100 1000000))
    (field height "高 mm" (integer 100 100000))
    (field turn "顺时针 90 度次数" (integer 0 3))
    (field shape "全厂轮廓" (ref "mill" "bench" "oven" "line" "probe" "pack"))
    (contains twins twin 0 1))
  (entity twin "设备三维绑定"
    (field profile "工位与精细模型版本" text)
    (contains motions motion 0 1))
  (entity motion "开工联动"
    (field clip "机械动作" text)
    (field period "示意周期 ms" (integer 100 3600000))
    (field repeat "采样方式" (ref "loop" "swing" "once")))
  (entity rack "货架几何"
    (field bin "库位" (ref place))
    (field x "中心 X mm" (integer 0 1000000))
    (field z "中心 Z mm" (integer 0 1000000))
    (field width "宽 mm" (integer 100 1000000))
    (field depth "深 mm" (integer 100 1000000))
    (field height "高 mm" (integer 100 100000))
    (field turn "顺时针 90 度次数" (integer 0 3)))
  (entity shift "周期班次"
    (field id "班次" id)
    (field period "周期 ms" (integer 1 2147483647))
    (field start "起点 ms" (integer 0 2147483647))
    (field duration "在岗 ms" (integer 1 2147483647)))
  (entity shift-override "临时工作日历"
    (field asset "人员或设备" (ref asset))
    (field start "起点 ms" (integer 0 9007199254740991))
    (field until "截止 ms" (integer 1 9007199254740991))
    (field mode "例外" (ref "open" "closed")))
  (entity pool "能力组"
    (field id "能力" id)
    (field kind "资源类型" (ref "machine" "skill" "fixture" "tool")))
  (entity asset "独占资源"
    (field id "编号" id)
    (field pool "能力" (ref pool))
    (field place "位置" (ref place))
    (field shift "工作日历" (ref shift))
    (contains provides provides 0 *)
    (contains capabilities capability 0 *)
    (contains qualifications qualified 0 *))
  (entity provides "设备加工能力"
    (field type "能力标识" text)
    (field material "适用材料" text)
    (field min "最小直径" (integer 1 2147483647))
    (field max "最大直径" (integer 1 2147483647))
    (field accuracy "最大绝对误差" (integer 1 2147483647))
    (field unit "长度单位" (ref "um" "mm")))
  (entity qualified "人员资质"
    (field type "资质标识" text))
  (entity part "物料与产品"
    (field id "编码" id)
    (field label "名称" text)
    (field unit "单位" text)
    (field kind "类别" (ref "buy" "make" "finish"))
    (field bin "库位" (ref place))
    (field lot "转移批量" (integer 1 1000000))
    (contains bom need 0 *)
    (contains fixedYields fixed-yield 0 1))
  (entity fixed-yield "固定板位产出"
    (scoped-ref step op (product-routes))
    (field carrier "整拼来料（按有效位计）" (ref part)) (field step "分离工序" text)
    (contains sites yield-site 2 64))
  (entity yield-site "载体固定坐标" (field id "坐标" id))
  (entity need "单位用量"
    (field part "子件" (ref part))
    (field qty "数量" (integer 1 1000000)))
  (entity substitute "可审批替代料"
    (field requiredSku "原料" (ref part))
    (field replacementSku "替代料" (ref part))
    (field approverAsset "批准人" (ref asset)))
  (entity release-rule "入库条件"
    (field part "物料" (ref part))
    (field test "必经测试" (ref "required" "optional"))
    (field terminal "末工序约束" (ref "pack" "inspect" "test" "any")))
  (entity recipe "工艺版本"
    (field id "工艺版本号" id)
    (field part "产出" (ref part))
    (contains steps op 1 *))
  (entity op "制造工序"
    (field id "名称" id)
    (field kind "行为" (ref "run" "first" "heat" "inspect" "test" "pack"))
    (field setup "准备 ms" (integer 0 2147483647))
    (field cycle "单件或炉次 ms" (integer 1 2147483647))
    (field capacity "单次最大件数" (integer 1 1000000))
    (field rework "不合格回退" (ref op "-"))
    (field limit "允许返工次数" (integer 0 100))
    (contains requires require 1 16)
    (contains consumption consume-at 0 1)
    (contains splitting split-policy 0 1)
    (contains batches batch 0 1)
    (contains occupancies occupancy 0 1)
    (contains visits visit-policy 0 1)
    (contains waitLimits wait-limit 0 *)
    (contains dedications dedicate 0 *)
    (contains choices optional-step 0 1)
    (contains entries wip-entry 0 1)
    (contains inspections inspection-plan 0 1)
    (contains branches route-if 0 *)
    (contains parallels parallel 0 1)
    (contains features feature 0 1)
    (contains bindings bind 0 1)
    (contains activities perform 0 1)
    (contains controls control 0 1)
    (contains devices device-contract 0 1)
    (contains identities identify 0 1)
    (contains feeds feed 0 *)
    (contains doses dose 0 *)
    (contains selections fit-spec 0 1)
    (contains handoffs handoff 0 1)
    (contains outsideProcesses outside-process 0 1)
    (contains gearTrains gear-train 0 1)
    (contains continuities continuity 0 1)
    (contains programs program 0 1)
    (contains qualityBindings quality-rule 0 1)
    (contains applicationBindings use-application 0 1)
    (contains stationStandards station-standard 0 1)
    (contains kitStandards kit-standard 0 1)
    (contains firstStandards first-standard 0 1)
    (contains hooks hook 0 2))
  ;; Logistics precedes dispatch; a first article is a measured gate, not
  ;; a run action. Both can coexist with the station's own application.
  (entity kit-standard "配送与退换批标准"
    (field id "物流标准" (ref "material/line-kit-v1"))
    (field point "配送交接点" (ref place))
    (field exchange "换批权限" (ref "same-sku" "forbidden")))
  (entity first-standard "首件放行标准"
    (field id "首件标准" (ref "quality/first-article-v1")))
  ;; The approved definitions travel with the factory. Overlays belong to
  ;; one step and cannot replace a rule, input type or transaction.
  (entity station-standard "工序标准快照"
    (field id "版本化标准编号" id) (field digest "标准指纹" text)
    (field access "本站执行方式" (ref "inherit" "operator"))
    (contains panels station-panel 0 24))
  (entity station-panel "本地作业面板"
    (field id "标准动作" id) (field label "按钮" text) (field instruction "工位指导" text)
    (field guard "附加条件" (ref define-rule "-"))
    (contains captions field-caption 0 24))
  (entity field-caption "工位字段标题" (field id "输入参数" id) (field label "现场标题" text))
  ;; Business language. References are lexical, never Scheme expressions.
  (entity define-rule "业务规则"
    (field id "规则名" id)
    (field mode "条件组合" (ref "all" "any"))
    (contains tests test 0 32)
    (contains dependencies use-rule 0 16))
  (entity test "条件"
    (field fact "业务事实" (ref "sampling" "failed" "measured" "qty" "state" "sku" "recipe" "step" "machine" "worker" "frozen" "identified" "verified" "pendingSlots" "pendingScans" "pendingManual"))
    (field compare "比较" (ref "=" "!=" "<" "<=" ">" ">="))
    (field value "比较值（布尔值用 true / false）" text))
  (entity use-rule "组合子规则" (field rule "规则" (ref define-rule)))
  (entity define-quality-rule "质量规则"
    (field id "策略名" id)
    (field revision "规则版本" (integer 1 2147483647))
    (field level "约束级别" (ref "site" "mandatory"))
    (field condition "触发条件" (ref define-rule))
    (field effect "命中后执行" (ref "expand-all")))
  (entity quality-rule "应用质量规则" (field rule "抽检升级策略" (ref define-quality-rule)))
  (entity define-operation "制造业务动作"
    (field id "动作名" id)
    (field revision "动作版本" (integer 1 2147483647))
    (contains inputs input 0 24)
    (contains requirements require-rule 0 16)
    (contains transactions transaction 1 1)
    (contains outputs emit 1 1))
  (entity input "动作输入"
    (field id "参数名" id) (field label "字段标题" text)
    (field type "控件和数据类型" (ref "barcode" "text" "positive")))
  (entity require-rule "动作前提" (field rule "必须满足" (ref define-rule)))
  (entity transaction "原子事务" (contains effects effect 1 16))
  (entity effect "事务步骤"
    (field command "内核能力" (ref "ack" "bind-unit" "fit-input" "scan-material" "check-wip" "begin-work" "consume-input" "check-output" "finish-work" "divert"))
    (contains arguments argument 0 5))
  (entity argument "参数绑定"
    (field source "取值方式" (ref "input" "literal"))
    (field value "输入参数名或常量" text))
  (entity emit "业务事件" (field name "事件名" text))
  (entity define-application "制造作业应用"
    (field id "应用名" id) (field role "授权岗位" (ref "operator" "operator+edge"))
    (contains transitions define-transition 1 24))
  (entity define-transition "作业状态转换"
    (field action "业务动作" (ref define-operation))
    (field from "源状态" (ref "dispatched" "accepted" "running"))
    (field to "目标状态" (ref "accepted" "running" "retired"))
    (field label "操作按钮" text) (field instruction "作业指导" text)
    (contains guards guard 0 16))
  (entity guard "转换守卫" (field rule "附加工厂规则" (ref define-rule)))
  (entity use-application "绑定作业应用" (field application "应用" (ref define-application)))
  (entity workflow "业务流程"
    (field id "流程编号" id)
    (contains stages stage 1 64))
  (entity stage "流程节点"
    (field id "节点名称" id)
    (field skill "执行资格（调用时选择 -）" (ref pool "-"))
    (field action "动作（记录、独立复核、放行决定、维修验收、调用子流程）" (ref "record" "review" "authorize" "repair" "call"))
    (field child "子流程（普通节点选择 -）" (ref workflow "-"))
    (contains outcomes on-result 0 16)
    (contains deadlines after-ms 0 1))
  (entity on-result "按办理结果转入"
    (field result "办理结果" id)
    (field target "后续节点" (ref stage)))
  (entity after-ms "超时转办"
    (field delay "等待时长（毫秒）" (integer 1 2147483647))
    (field skill "转办岗位" (ref pool)))
  (entity hook "工序触发流程"
    (field event "触发条件（临时离线、返工）" (ref "divert" "rework"))
    (field workflow "执行流程" (ref workflow)))
  (entity identify "在制单件标识"
    (field label "实物类型" text))
  (entity feed "本工序实耗"
    (field part "BOM 行" (ref part))
    (field station "核验站位或 - 自动" text)
    (field sourceRecipe "自制件工艺或 - 沿用默认" (ref recipe "-") "-"))
  (entity dose "工序分次用料"
    (field part "BOM 行" (ref part))
    (field qty "每件本次用量" (integer 1 1000000))
    (field timing "实耗时点" (ref "begin" "scan" "manual" "finish")))
  (entity fit-spec "实测选配"
    (field id "选配规范" id) (field revision "规范版次" (integer 1 2147483647))
    (field unit "统一单位" text) (field offset "常数项" (integer -2147483648 2147483647))
    (field lower "下限" (integer -2147483648 2147483647)) (field upper "上限" (integer -2147483648 2147483647))
    (contains terms fit-term 2 4))
  (entity fit-term "选配依据"
    (scoped-ref step op (via-feed part))
    (field part "投料" (ref part)) (field mode "取值口径" (ref "unit" "single-lot"))
    (field step "来源工序（来料填 -）" text) (field feature "特性" text)
    (field revision "测量规范或来料计划版次" (integer 1 2147483647))
    (field coefficient "系数" (integer -10000 10000)))
  (entity outside-process "单件委外协议"
    (field id "协议" id) (field revision "版次" (integer 1 2147483647)) (field supplier "供应方" text))
  (entity gear-train "平行轴外啮合传动链"
    (field id "设计" id) (field revision "版次" (integer 1 2147483647)) (field ratio "速比特性（千分值）" text)
    (contains meshes gear-mesh 1 8))
  (entity gear-mesh "斜齿轮副"
    (field driver "主动件工艺" (ref recipe)) (field driven "从动件工艺" (ref recipe))
    (field teethSum "设计齿数和" (integer 2 2147483647))
    (field driverCount "主动齿数规范" text) (field driverHand "主动旋向规范" text)
    (field drivenCount "从动齿数规范" text) (field drivenHand "从动旋向规范" text))
  (entity continuity "无源通断网络（插合面）"
    (field id "配置" id) (field revision "版次" (integer 1 2147483647)) (field gauge "通断仪" (ref asset))
    (field programCode "测试程序" text) (field programRevision "程序版次" (integer 1 2147483647))
    (field fixture "夹具能力" (ref pool)) (field pinCount "图纸测点数" (integer 2 32))
    (contains pins net-pin 2 32))
  (entity net-pin "连接器腔位" (field id "实例与孔位" id) (field net "电气网络" text))
  (entity handoff "出站后转序"
    (field mode "转序确认" (ref "manual")))
  (entity program "批准设备程序"
    (field code "程序号" text)
    (field revision "版次" (integer 1 2147483647))
    (contains settings setting 1 16)
    (contains images program-image 0 1))
  (entity program-image "设备程序内容标识"
    (field digest "批准文件 SHA-256" text))
  (entity setting "设备参数"
    (field id "参数名" id)
    (field unit "单位" text)
    (field lower "允许下限" (integer -2147483648 2147483647))
    (field upper "允许上限" (integer -2147483648 2147483647)))
  (entity device-contract "设备作业回执"
    (field action "作业类型" (ref "process" "transfer" "putaway"))
    (field origin "取料位置" (ref place))
    (field destination "交付位置" (ref place))
    (field metric "结果特性或计数" text)
    (field unit "结果单位" text)
    (field reconnect "失联接管" (ref "manual" "verified"))
    (field discrepancy "证据异常处置" (ref "hold" "onsite")))
  (entity consume-at "投料确认"
    (field mode "投料时点" (ref "dispatch" "begin" "scan" "finish")))
  (entity split-policy "拆批策略"
    (field mode "超出容量" (ref "forbid" "auto")))
  (entity wait-limit "跨工序等待期限"
    (field target "最迟开工工序" (ref op))
    (field maxMs "最长等待（毫秒）" (integer 1 2147483647))
    (field policy "超时处理" (ref "hold" "warn")))
  (entity dedicate "专机继承"
    (field target "沿用本次主设备的工序" (ref op)))
  (entity occupancy "设备占用"
    (field release "释放依据" (ref "report" "signal" "independent")))
  (entity visit-policy "工序访问"
    (field granularity "加工证据" (ref "lot" "unit")))
  (entity batch "跨工单组批"
    (field key "兼容组" text)
    (field minimum "最小装载量" (integer 1 1000000)))
  (entity optional-step "按策略选做"
    (field policy "决策策略" text))
  (entity wip-entry "在制接管"
    (field source "允许的来源" text))
  (entity inspection-plan "检验计划"
    (field mode "检验方式" (ref "batch" "sample" "all"))
    (field count "抽样件数" (integer 1 1000000))
    (field inspector "岗位指派" (ref "pool" "fixed"))
    (contains checks check 0 *))
  (entity check "附加特性"
    (field standard "检验规范" text))
  (entity route-if "条件流转"
    (field field "判断依据" (ref "priority" "qty" "orderQty" "retry"))
    (field operator "比较" (ref "lt" "eq" "ge"))
    (field value "值" (integer 0 1000000))
    (field to "目标工序" (ref op)))
  (entity parallel "并行加工与汇合"
    (field second "另一路工序" (ref op))
    (field join "汇合工序" (ref op)))
  (entity feature "图纸特性"
    (field step "加工工序" (ref op))
    (field mode "公差依据" (ref "linked" "independent")))
  (entity bind "工序语义绑定"
    (field type "工艺类型" text)
    (field material "材料标识" text)
    (field diameter "目标直径" (integer 1 2147483647))
    (field tolerance "允许绝对误差" (integer 1 2147483647))
    (field unit "长度单位" (ref "um" "mm")))
  (entity require "联合占用"
    (field pool "能力" (ref pool)))
  (entity stock "期初合格库存"
    (field id "物料批号" id)
    (field part "物料" (ref part))
    (field qty "数量" (integer 1 1000000000)))
  (entity operations "制造运营"
    (field id "站点" id)
    (field enterprise "企业" text)
    (field warehouse "库存作业资格" (ref pool))
    (contains fulfillmentStandards fulfillment-standard 0 1)
    (contains assuranceStandards assurance-standard 0 1)
    (contains standardAdoptions standard-adoption 0 1)
    (contains spcPlans spc-plan 0 *)
    (contains preventivePlans preventive-plan 0 *)
    (contains calibrationPlans calibration-plan 0 *)
    (contains workInstructions work-instruction 0 *)
    (contains incomingPlans incoming-plan 0 *)
    (contains reworkMaterials rework-material 0 *)
    (contains areas area 1 *)
    (contains physicalAssets physical 1 *)
    (contains people person 1 *)
    (contains certificates certificate 1 *)
    (contains specifications specification 0 *)
    (contains services service-plan 0 *)
    (contains schedules schedule 1 *))
  (entity fulfillment-standard "制造闭环标准"
    (field id "标准" (ref "manufacturing/closed-loop-v1"))
    (field planner "准入与对账资格" (ref pool)))
  (entity assurance-standard "制造运营保障标准"
    (field id "标准" (ref "manufacturing/assurance-v1"))
    (field quality "质量调查资格" (ref pool))
    (field reviewer "独立审批资格" (ref pool))
    (field engineer "工程与标准资格" (ref pool)))
  (entity standard-adoption "企业制造标准采用"
    (field id "企业标准" id) (field revision "标准版次" (integer 1 2147483647))
    (contains bindings standard-binding 1 *))
  (entity standard-binding "站点角色映射"
    (field kind "对象类别" (ref "asset" "pool" "place"))
    (field logical "企业逻辑角色" text) (field local "本站对象标识" text))
  (entity spc-plan "个体值控制图"
    (scoped-ref step op (self recipe))
    (field id "控制图" id) (field revision "版次" (integer 1 2147483647))
    (field recipe "工艺" (ref recipe)) (field step "工序" text)
    (field characteristic "实测特性" text) (field unit "单位" text)
    (field lower "三西格玛下控制限" (integer -2147483648 2147483647))
    (field center "中心线" (integer -2147483648 2147483647))
    (field upper "三西格玛上控制限" (integer -2147483648 2147483647))
    (field baseline "控制限资格验证证据" text))
  (entity preventive-plan "预防性维护"
    (field id "保养计划" id) (field revision "版次" (integer 1 2147483647))
    (field service "维修作业" (ref service-plan))
    (field start "周期起点 ms" (integer 0 9007199254740991))
    (field calendar "日历间隔 ms，0 表示不用" (integer 0 9007199254740991))
    (field runtime "实际运行间隔 ms，0 表示不用" (integer 0 9007199254740991))
    (field cycles "完成次数间隔，0 表示不用" (integer 0 2147483647)))
  (entity calibration-plan "计量校准计划"
    (field id "计划" id) (field revision "版次" (integer 1 2147483647))
    (field gauge "计量器具" (ref asset))
    (field technician "校准资格" (ref pool)) (field verifier "独立复核资格" (ref pool))
    (field interval "有效期 ms" (integer 1 9007199254740991))
    (contains points calibration-point 1 32))
  (entity calibration-point "校准点"
    (field id "点位" id) (field unit "单位" text)
    (field nominal "标准值" (integer -2147483648 2147483647))
    (field tolerance "允许误差" (integer 0 2147483647)))
  (entity work-instruction "受控作业指导书"
    (scoped-ref step op (self recipe))
    (field id "文件" id) (field revision "版次" (integer 1 2147483647))
    (field recipe "工艺" (ref recipe)) (field step "工序" text)
    (field title "标题" text) (field content "受控内容或文档标识" text)
    (contains steps instruction-step 1 64))
  (entity instruction-step "作业指导步骤"
    (field id "步骤" id) (field phase "确认时机" (ref "before" "after"))
    (field text "操作说明" text))
  (entity incoming-plan "来料检验计划"
    (field part "采购物料" (ref part))
    (field revision "检验版次" (integer 1 2147483647))
    (field samples "抽样件数" (integer 1 1000000))
    (field inspector "检验资格" (ref pool))
    (field approver "独立放行资格" (ref pool))
    (contains checks incoming-check 1 32))
  (entity incoming-check "来料检验特性"
    (field id "特性" id) (field unit "单位" text)
    (field lower "下限" (integer -2147483648 2147483647))
    (field upper "上限" (integer -2147483648 2147483647))
    (field gauge "量具或 -" (ref asset "-")))
  (entity rework-material "返工追加用料范围"
    (scoped-ref step op (self recipe))
    (field recipe "工艺" (ref recipe)) (field step "返工工序" text)
    (field part "物料" (ref part))
    (field maximum "本次每件追加上限" (integer 1 1000000)))
  (entity area "区域"
    (field id "区域" id)
    (field root "所属位置树" (ref place)))
  (entity physical "物理资产"
    (field id "资产号" id)
    (field equipment "设备角色" (ref asset))
    (field serial "序列号" text))
  (entity person "人员"
    (field id "工号" id)
    (field resource "人员资源" (ref asset))
    (field name "姓名" text))
  (entity certificate "岗位资格"
    (field id "证书编号" id)
    (field person "工号" (ref person))
    (field skill "能力组" (ref pool))
    (field validFrom "生效 ms" (integer 0 9007199254740991))
    (field validUntil "失效 ms" (integer 1 9007199254740991)))
  (entity specification "检验规范"
    (scoped-ref step op (self recipe))
    (field id "检验特性" id)
    (field recipe "工艺" (ref recipe))
    (field step "工艺内工序" text)
    (field unit "测量单位" text)
    (field lower "下限" (integer -2147483648 2147483647))
    (field upper "上限" (integer -2147483648 2147483647))
    (contains files specification-file 0 1))
  (entity specification-file "批次规范受控文件"
    (field document "文件编号" text)
    (field revision "文件版次" (integer 1 2147483647))
    (field digest "文件 SHA-256（小写）" text)
    (field specRevision "批次规范版本" (integer 1 2147483647)))
  (entity service-plan "维修作业定义"
    (field id "计划编号" id)
    (field machine "设备角色" (ref asset))
    (field technician "维修资格" (ref pool))
    (field verifier "验收资格" (ref pool)))
  (entity schedule "作业计划"
    (field id "计划号" id)
    (contains jobs job 0 *))
  (entity job "作业请求"
    (field id "作业号" id)
    (field part "产出" (ref part))
    (field unit "数量单位" text)
    (field qty "计划数量" (integer 1 1000000))
    (field priority "优先级" (integer 0 100))
    (field earliest "最早投放 ms" (integer 0 9007199254740991))
    (field due "交期 ms" (integer 0 9007199254740991))
    (field recipe "主工艺" (ref recipe)))
  (entity capability "工艺能力"
    (field type "能力标识" text)
    (field material "适用材料" text))
  (entity perform "非尺寸工艺绑定"
    (field type "工艺类型" text)
    (field material "材料标识" text))
  (entity control "执行约束"
    (field strategy "执行策略" text)
    (field standard "检验规范或 -" text)
    (field policy "异常策略" text))
  (entity execution "单件执行模型"
    (field type "谱系类型" text)
    (field inspector "质检员" (ref asset))
    (field planner "恢复审批人" (ref asset))
    (field recheck "换件及召回复检" (ref standard))
    (contains strategies strategy 1 *)
    (contains standards standard 1 *)
    (contains scopes applies 0 *)
    (contains calibrations calibration 0 *)
    (contains policies policy 1 *)
    (contains caseStandards case-standard 0 1))
  (entity case-standard "成品不合格品审理"
    (field id "审理标准" (ref "quality/nonconformance-v1"))
    (field worker "返工执行人" (ref asset))
    (field feature "独立次要特性" (ref standard))
    (field allowance "次要特性最大让步偏差，0 禁止" (integer 0 1000000))
    (contains panels case-panel 0 6))
  (entity case-panel "审理岗位页面"
    (field stage "节点" (ref "investigate" "measure" "propose" "review" "rework" "close"))
    (field title "岗位任务标题" text)
    (field instruction "操作指导" text)
    (field lead "优先展示" (ref "impact" "measurements" "history"))
    (field layout "版式" (ref "stack" "columns")))
  (entity strategy "执行尝试"
    (field id "策略号" id)
    (field type "执行类型" text)
    (field mode "启动方式" (ref "confirmed" "direct"))
    (field timeout "接收及启动超时 ms" (integer 1 86400000)))
  (entity standard "实测规范"
    (field id "特性" id)
    (field type "证据类型" text)
    (field revision "规范版本" (integer 1 2147483647))
    (field unit "单位" text)
    (field lower "下限" (integer -2147483648 2147483647))
    (field upper "上限" (integer -2147483648 2147483647))
    (field gauge "量具或试验台" (ref asset))
    (contains files inspection-file 0 1))
  (entity inspection-file "受控检验文件"
    (field document "文件编号" text)
    (field revision "文件版次" (integer 1 2147483647))
    (field digest "文件 SHA-256（小写）" text))
  (entity applies "规范适用范围"
    (scoped-ref step op (permission recipe))
    (field standard "特性" (ref standard))
    (field part "物料" (ref part))
    (field step "工序" text)
    (field recipe "工艺（- 含未来该产出同名普通检验）" (ref recipe "-")))
  (entity calibration "量具有效期"
    (field gauge "量具" (ref asset))
    (field until "有效截止 ms" (integer 1 9007199254740991)))
  (entity policy "反馈决策"
    (field id "策略号" id)
    (field type "决策类型" text)
    (field trigger "触发条件" (ref "unavailable" "fault" "lost" "timeout"))
    (field objective "排序目标" (ref "delay" "cost" "disruption"))
    (field wait "预计修复 ms" (integer 1 2147483647))
    (contains alternatives alternative 1 3))
  (entity alternative "恢复方案"
    (field id "动作" (ref "resume" "transfer" "restart"))
    (field cost "预计成本点" (integer 0 2147483647))))
