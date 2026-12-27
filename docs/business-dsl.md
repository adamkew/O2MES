# O2MES 可执行制造业务 DSL

工厂可以改变**何时允许上料、需要扫哪些码、核验成功后是否开工、抽检失败后如何处置**。工厂不能通过模型让库存变负、把已拆件当作已安装件、伪造控制器回执或跳过未完成的检验。前者是工厂策略，后者是执行内核的不变量。

## 从一个可运行的例子开始

从仓库根目录运行：

```sh
./bin/mes factory examples/business/flange.scm examples/business/escalation.scm > /tmp/flange.json
make test-business
```

也可以在 Studio 导入[法兰工厂](../examples/business/flange.scm)和[试制场景](../examples/business/escalation.scm)。在「工厂主数据与业务流程」选择「制造作业应用」，查看转换、作业指导和守卫。点击「上料开工」查看表单与事务步骤；选择「质量规则」查看触发条件。试制与现场是不同的日志，试制不会创建生产工单。生产模式通过已认证岗位终端执行，浏览器工作台本身不充当身份凭据。

例子中 `F-01` 生产 10 件法兰。车削时扫码确认 `RAW-01` 的 10 件毛坯，核验与开工在同一请求中完成。仿真在开工后重启，终检发现一件孔径超差，升级全检。首轮放行 9 件、返工 1 件，复检后累计入库 10 件。看 `/tmp/flange.json` 中的 `events`、`execution.decisions` 和 `operations.jobs[].resource_actuals`，不要把最终合格数量误作一次合格数量。

| 同样的 10 件、孔径 9980–10020 μm | 当前允许放行 | 返工 |
|---|---:|---:|
| 抽检 3 件，均合格 | 10 | 0 |
| 全检，只测了 3 件，均合格 | 0，等待 | 0 |
| 抽检 3 件，第 2 件超差，未配置升级，选择返工 | 0 | 10 |
| 抽检 3 件，第 2 件超差，配置升级 | 0，等待另外 7 件 | 0 |
| 升级后测满 10 件，仅第 2 件超差，选择返工 | 9 | 1 |

最后两行是同一次检验的两个时刻。示例场景用仿真反馈注入一件超差；[鉴权岗位测试](../tests/business_gateway.py)逐件提交，明确让第 2 件超差。件序号不是永久实物号。

## 工单单据与制造应用

[制造业务应用设计器](business-apps.md)把 `business-app` 的对象、表头和明细、状态图、任务、守卫、实绩依赖和页面一起编译。`app-step` 只推进单据，不能把名为“放行”的按钮当作产品已合格的依据。需要实际投料、工位事务或独立质量结案时，引用现有工艺动作或受信协议留下的实绩。见[批次资料交接](../examples/business/dossier.scm)及[包含退回与重启的场景](../examples/business/dossier-trial.scm)。

## 四种执行粒度

| 模型 | 谁决定 | 何时持久化 |
|---|---|---|
| `define-rule` | 纯条件，在内核提供的事实集上求值 | 不单独创建实例；成功动作记录前提和守卫名，检验升级记录触发读数 |
| `define-operation` | 参数、必要条件、有序能力调用、成功事件 | 一次引擎提交，一个请求 ID，一批领域事件；任何一步失败都不提交 |
| `define-application` / `define-transition` | 哪个岗位在哪个派工状态能执行哪个动作，显示什么按钮和表单 | 复用真实派工状态。内核核验实际结果，不另存一套界面状态 |
| `workflow` / `stage` | 跨时间、人员或对象的等待与复核 | 在制单件、当前位置、进入时间、办理人、结果、凭据和返回工序随日志恢复 |

对象、BOM 和装配关系仍由工厂模型描述；路线分支、并行、返工仍交给工艺执行器。`retired` 仅表示这次派工令牌结束，不表示产品已入库或可交付。质量、召回、库存和交付不合并成一张总状态图。

### 规则：在受限事实集上组合

```scheme
(define-rule "抽样发现不合格" "all"
  (test "sampling" "=" "sample") (test "failed" ">" "0"))
(define-quality-rule "抽检升级策略" 1 "mandatory" "抽样发现不合格" "expand-all")
;; 在受控检验工序中：
(inspection-plan "sample" 3 "pool")
(quality-rule "抽检升级策略")
```

- `all` / `any` 组合 `test` 与 `(use-rule "子规则")`。编译时拒绝空条件、循环、未知引用、上下文错误和不合法的比较。子规则按依赖顺序计算，同一计划里的公共依赖只算一次。
- 动作可见 `state`、`qty`、`sku`、`recipe`、`step`、`machine`、`worker`、`frozen`、`identified`、`verified`、`pendingSlots`、`pendingScans`、`pendingManual`（后两项分别统计未核对和未实耗完的来源行数，不是物料数量）；质量规则可见 `sampling`、`qty`、`failed`、`measured`。布尔值写为 `"true"` / `"false"`，整数按十进制写入条件字符串，顺序比较只用于整数。
- `failed` 按不合格件去重，不按失败的特性条数累加。`measured` 是已出现读数的不同件数，不等于已测齐所有特性。只有每个必检的「件 × 特性」都有有效读数才能处置。
- 每次有效读数都重新判定。首次命中后写 `inspection-expanded`，在该尝试上锁定全检，保留已有有效读数，列出 `inspection.remaining_checks`。更正读数不会自动退回抽检。缺测时内核禁止处置，不仅仅是隐藏按钮；这不是一次额外的仓库冻结或召回。交接重检使用新令牌，保留全检要求，旧读数不能冒充新测量。

### 动作：在一个事务中组合已有制造能力

```scheme
(define-operation "上料开工" 1
  (input "lot" "扫描毛坯批号" "barcode")
  (input "amount" "扫码确认数量" "positive")
  (input "receipt" "上料凭据" "text")
  (require-rule "允许投料")
  (transaction
    (effect "scan-material" (argument "input" "lot")
      (argument "input" "amount") (argument "input" "receipt"))
    (effect "begin-work"))
  (emit "毛坯已上料"))
(define-application "法兰车削台" "operator"
  (define-transition "上料开工" "accepted" "running" "扫码上料并开工"
    "核对派工，扫描料箱批号，核实数量。" (guard "本厂小批")))
;; 车削工序中：
(consume-at "scan") (use-application "法兰车削台")
```

`require-rule` 是可复用动作的前提；`guard` 是应用附加的条件，两者都必须通过。示例的 `允许投料` 检查已接单且未冻结，`本厂小批` 检查数量不超过 10。`argument` 按能力参数的用途绑定，只有设计值允许 `literal`。派工令牌、在制批和责任人由运行上下文绑定，不能把任意客户输入当作这些绑定。`barcode` 是扫码或文本录入控件，不保证条码真实；真伪、来源、用量和资格仍由对应制造能力校验。

| 内核能力 | 事务参数（不含内核绑定） | 源状态 → 结果 |
|---|---|---|
| `ack` | 无 | `dispatched → accepted` |
| `check-wip` | 在制条码、整批实点件数、点数凭据 | `accepted → accepted`，在投料前核对 |
| `bind-unit` | 单件号、凭据 | `accepted → accepted` |
| `fit-input` | 安装位序号、站位、来源批、实物号、凭据 | `accepted → accepted` |
| `scan-material` | 来源批、数量、凭据 | `accepted → accepted` |
| `begin-work` | 无 | `accepted → running` |
| `consume-input` | 来源批、数量、凭据 | `running → running` |
| `check-output` | 在制条码、整批实交件数、交出凭据 | `running → running`，下一步必须是 `finish-work` |
| `finish-work` | 无 | `running → retired` |
| `divert` | 离线原因、凭据 | `accepted → retired`，交给已绑定的离线流程 |

**动作参数来源（自编译器 31 起）。** [能力声明](../mes/factory/business.sls)为每个参数同时登记角色、类型和来源。`observation` 指在办理时提供的实物号、来源批、站位条码、件数或实际用量；`evidence` 是独立且仅用一次的凭据输入。这两类必须用 `(argument "input" "参数名")`。`design` 只包括 `fit-input` 的安装位序号和 `divert` 的固定原因，既可来自输入，也可分别写成 `(argument "literal" "3")`、`(argument "literal" "划伤")`。序号为规范十进制正整数，原因不得是 `-`。安装位序号不是现场站位条码，单位定额不是实际用量。

同一动作的整个事务内，凭据不得复用其他参数或其他效果的输入槽，不同用途也不能共用同一槽（例如在制件数和料箱数量）。同一用途的非凭据输入可重复引用。比较的是绑定，不是强制不同字段的实际值互异。现场仍核派工、来源、数量、资格和凭据唯一性；独立输入本身不能证明物理采集。源码和 JSON 均在编译时拒绝错误绑定，`invalid-action-argument` 指向动作，`effect`、`argument` 为从 1 起算的事务步骤和参数位置。不把原始参数值放进诊断上下文。

`check-wip` 和 `check-output` 只能在事务内部使用，三项参数必须分别来自 `barcode`、`positive`、`text` 输入，不接受 `literal`。存在单件 UID 时必须匹配 UID，否则核对在制批号。件数是整批件数，不是本次料箱的数量。交出后仍在 `processed`，接收人须另交 `['move-next', lot, token, planner, ref, code, qty]`，不能复用交出凭据。没有点交应用的旧式人工转序仍用原来的五项命令。

编译时固定转换的源状态，把动作前提和守卫（包括本站追加守卫）一起检查。先沿 `all` / `any` 依赖检查单个事实，再联合检查多个事实。数量为正整数，待办计数非负，数值按阈值及其后继分区；布尔值取真、假，文本保留所有提到的值和其他值。例如前提要求“小批或有号”且“小批或无号”，守卫要求“大批或有号”且“大批或无号”，大小批按同一阈值互斥，便没有任何组合可以开工。未赋值条件暂按可成立处理，只有所有组合都不成立才拒绝。联合搜索最多检查 4096 个取值前缀，并随测试条数收紧；预算耗尽按未知保留。编译通过不保证现场实际在岗、可用、可达，运行时仍按真实事实完整判断。

当前应用限定为有人员、确认开工、非组批的受控 `run` 工序。`operator` 对应派工人员，`operator+edge` 另外允许本次派工设备调用，绝不表示任意设备都可以代办。岗位网关先鉴权，内核再检查派工、资源、规则及实际制造约束。`runs[].application.actions` 只给出当前可选项，`blocked[].blocked_by` 解释未满足的前提。选项不是许可缓存，提交时会再次判定。

**工序绑定后的开工路径（自编译器 32 起）。** 在工序链接时，编译器把 `sku`（在制品所属的路线产出，不是投入料号）、`recipe`、`step` 代入应用的每个转换，连同源状态、动作前提、守卫和本站追加条件，复用上述分析。例如 `FLANGE / A / 车削` 的唯一开工动作若要求 `sku = RAW`，本站无法开工；若是 `sku = RAW` **或** `qty = 10`，则仍保留办理可能。

- 应用只要含有 `ack` 或 `begin-work`，对应原始命令就不能直接绕过它；未接管的命令仍是可能路径。从派工开始，可先接单再开工，也可一次接单并开工。原地核对、异常分流都不能代替开工。若所有路径都被证明不成立，编译拒绝 `blocked-start`，列出绑定位置、阻断阶段、相关动作与规则。
- 同一应用可供不同路线共用。某一动作的条件在本站必不成立，仅报告 `unreachable-bound-action`，不删转换、不改权限。搜索超预算报告 `indeterminate-bound-action`，不凭未知拒绝。`factory-binding-notices` 可读这些提示；Studio 编译成功且有提示时返回 `warnings`，源码与模型指向同一工序绑定。提示不进入 IR、制品或标准指纹。
- 这里只检查单个工序从派工到首次开工的必要条件，不证明一定会走到该工序、每笔派工都能开工或最终能履约。开工后的实耗、完工和异常恢复仍由内核核验。

#### 同一次派工的共同前提

**自编译器 35 起**，如果唯一接单动作要求 `qty = 4`，唯一开工动作要求 `qty = 3`，虽然两条规则各自都能成立，却没有一笔派工能同时满足。此时拒绝 `blocked-start`，`reason = dispatch-conflict`，`actions` 列出关联动作，`facts` 提示要一起核对的事实，`requirements`、`guards` 包含两端规则入口。应调整条件或提供真正能走通的备用路径，不是到现场修改实点件数。

- 共同事实是**同一派工令牌下**的在制件数 `qty`（不是工单总量）、主设备 `machine` 和主操 `worker`（不是代办的设备或辅工）。按两端全部阈值及资源条件联合求解 `all/any`，不能只看各列有没有交集。不同接单分支的扫码次数不相加，也不借给另一条分支。合并接单开工仍是一次动作，未被接管的直接命令仍可用。
- 资源取编译后第一设备位和第一技能位的静态合格候选，包括有相应其他技能证书的人；没有设备位时按内核的空设备值处理。不会用工厂任意同名资源充当候选，也不以当前班次、证书有效期、占用、停机或实际派工决定模型合法性。无程序的工序 `verified` 恒真；有程序的工序可在接单后另行回读。源状态、赋号、待扫、待装等分别取每次事务前的条件。
- 只在全部首次路径均能证明阻断时拒绝。某一动作在本站不可能执行但有其他路径时，保留 `unreachable-bound-action` 提示。联合搜索超预算、不存在其他已找到的可行路径时，返回 `indeterminate-bound-action`，`reason = search-budget`，`actions` 指出待核的接单与开工动作。不会把未知当成矛盾。这里不推演全部中间循环、班组组合或实际来料。

以当前令牌 `k` 为例，提交 `['invoke-operation', k, '上料开工', 'P', 'RAW-01', 10, 'S1']`。引擎对同一份候选状态依次执行能力，实际目标与声明一致后才追加 `operation-applied`。命名业务事件是该记录的 `event` 字段，不是允许用户伪造任意内核事件的接口。`resource_actuals[].actions` 提供应用、动作版本、执行者、前后状态、前提和守卫；关联派工的 `release` 确定当时的完整规则定义。动作接管的原始命令和相应替代报工路径不得直接绕过绑定。重试沿用原请求 ID，不要通过生成新凭据重做动作。

**数据库事务不包含物理设备副作用。** 绑定控制器时，许可不等于实际开工，下载不等于回读。现场适配器负责受信连接、批准文件校验与下载去重；MES 依据设备序列号、程序版次、摘要、实参和回执核对。失联后复读、核对本次 epoch，不能在回放中重新下载。见[驱动边界](../adapters/device_program.py)和[控制器演练](../tests/industrial-station.py)。

#### 扫码与开工路径

**自编译器 34 起，扫码动作还要与有效投料、事务效果相符。** 全路线都没有 `feed` 或 `dose` 时，首站按整套 BOM 投料；只要有一站显式分配，便逐站检查，不在空站补一套。`feed` 继承 BOM 数量和工序缺省时点，同料的 `dose` 覆盖数量和时点。例如缺省 `scan`，唯一物料却写 `(dose "RAW" 1 "begin")`，本站没有可扫码的料。原先只靠缺省时点通过的自定义扫码开工动作不能再作为唯一开工路径。标准包的适用条件仍独立检查。

- 前提和守卫读的是提交前的事实。每个成功的 `scan-material` 核对一个未扫来源。普通工序一次事务扫 `k` 片并立即开工，要求 `pendingScans = k`，包括一次接单、扫码并开工。只扫码不开工则要求至少 `k` 片；允许先核一批再核下一批。能绑定设备的工序只按下界检查，设备许可不能当作已执行开工扣料。
- 对新备料，需扫码的不同物料各至少一个来源。没有单独核对路径时，接单动作和开工动作合计必须有足够的扫码次数。不同接单方案不能相加，一次接单并开工也不能借用接单后的单扫动作。有可行的单扫循环或未接管的直接扫码时，保留逐次办理的可能。首次备料的下界不用于否定已投料复入。判定是必要条件，不穷举循环次数、所有跨动作守卫或拆批组合。
- 若剩余所有首次开工路径都被证明阻断，仍报 `blocked-start`。单边冲突报 `unreachable-bound-action`，不删除动作、不交还被接管的直接命令。`reason` 区分 `no-scan-input`、`scan-count-conflict`、`insufficient-scan-effects`；预算未知按原规则保留。`conditional-scan-start` 是工序级提示：固定扫码次数依赖实际拆批（`source-slices`）或开工许可可能与设备启动分离（`device-start`），不是拒绝、实测、授权或开工保证。
- Studio 诊断上下文保留绑定和规则。扫码相关信息包括 `allocation`（`whole-kit` 或 `by-step`）、`defaultTiming`、`inputTimings`（每项为料号、单位用量、有效时点、来源 `bom/feed/dose`）、`scanParts`、`scanEffects`（动作名及次数）、`deviceStart`（是否可受设备控制）。这些是设计信息，不是领用批号和凭据。程序不会自动换用标准包。需要逐批办理时，可评估[标准扫码作业](standard-work.md)及本厂守卫、输入和调用方。

### 分次实耗与完工路径

**先问最后一笔能否扣清，再问扣清后能否报工。** 例如四件共需 12 g，按 4+8 g 备料。若唯一实耗动作要求 `pendingManual > 1`，首笔 4 g 可以登记，余下的一筒却再不能扣。若纯报工也要求 `pendingManual > 0`，哪怕已经扣清，仍不能报工。两种设计都应回到动作前提、转换守卫和本站追加条件复核。提示不改变编译合法性，不解开应用接管，也不更改报工规则。

- **适用范围**：已绑定应用且本站有有效 `manual` 行。`scope=fresh-dispatch` 只看新备齐、尚无抵扣、不中断的同一次派工。按既有接单与开工路径，沿用同一件数、主设备和主操；独立接单、合并开工、备用转换及未被接管的直接命令分别考虑。进入实际加工后的扣料和报工要求程序已核、待扫与待安装均为零，不将这些值倒推到接单时。前次已投、部分报工余批、返工、退换料或异常后再派工须按实际抵扣和新令牌办理，不因这条提示重复扣料。
- **计数**：`pendingManual` 是事务前仍有余量的手工来源切片数。一次 `consume-input` 可只扣部分，不能跨来源。一笔扣料至少耗用一个按在制件数均分的正整数份额。因此有机会正常结清的新备料，来源数下界为不同手工料号数，上界为各手工行每件用量的整数份额数之和；这是计数上界，不把克和毫升相加，也不从 BOM 猜实际批数。规则阈值和相邻整数将范围分段。同段内的重复扣料可放宽处理，不据此保证具体拆批可行。
- **事务**：纯报工前须为零，部分报工也不能留下手工余量。合并扣报含 `k` 次实耗时，允许事务前有 1 至 `k` 个来源；同一来源可凭不同凭据分次扣。内核逐笔核实际批号、数量、权限与凭据，未结清则整笔回退。设备受控时，实际启动回执、手工实耗、设备完工回执和报工有先后要求，不能靠一个合并动作跨越外部回执。

`factory-binding-notices` 和 Studio 编译成功的 `warnings` 返回工序绑定及关联规则：

| code | 如何处理 |
|---|---|
| `manual-completion-conflict` | 在上述范围内，所有初始来源数都缺少正常完成路径。检查 `reason`：`start-condition` 开工条件、`manual-settlement` 扣料无法结清、`finish-condition` 能到零但无法报工、`multiple-conditions` 不同区间阻断阶段不同。是必要条件分析，原因不是最小冲突集。 |
| `conditional-manual-completion` | 只有部分初始来源数已证阻断。`manualRanges` 是这些来源数的闭区间列表，不是实耗量或当前库存。其余区间未证明阻断，不保证成功。 |
| `indeterminate-manual-completion` | `search-budget` 表示规则求解、分段或路径搜索超预算；不输出确定的阻断区间。 |

`deviceOnly=true` 表示额外检查实际绑定设备的情形（`device-sequence`，或预算未知），不表示设备已连接。`manualParts` 列手工料号，`manualEffects` 逐项为动作、源状态、实耗次数、是否包含完工。`directDebit`、`directFinish` 只说明能力是否未被应用接管，不代表本人有办理权限。提示不进入 IR、制品、发布规则或制造事件。

**另查实际备料。** 在已有的 `operations.staged[]` 明细中，只有尚未用完、时点为 `manual` 且余量不能按这批在制件数整除的来源才附 `manual_split_issue`，含 `reason=not-divisible`、`pieces`、`remainder`。四件分 5+7 g 时余数分别是 1、3；即使各记 4 g，仍不能把两个余数并成一张凭据。应在继续投料前核对本次备料及获准的退换方案。该项只随当前切片重算，不自动换批、拦截派工、改库存或批准损耗；无提示也不保证合格或可报工。

### 轻量协作：只在需要等待时保存实例

```scheme
(workflow "评审"
  (stage "初判" "仓管" "record" "-" (after-ms 600000 "质检员")
    (on-result "需要整改" "整改") (on-result "无异常" "独立核实"))
  (stage "整改" "维修员" "record" "-")
  (stage "独立核实" "班长" "review" "-"))
;; 在合适的单件工序上绑定：
(hook "divert" "评审")
```

无分支时顺序办理。有分支时结果必须匹配，目标只能是同一流程后续可办理节点。`call` 在编译期展开子流程，拒绝循环和超过 256 个节点的展开。超时从当前节点进入时算起，逻辑时钟到达期限后切换办理资格，不自动审批；办理时记录实际岗位和转办事实。`review` 排除发起人和已办人员，`repair` 核对关联设备已验收的维修单。离线复核完成后重新派工；返工流程仍须复检。这里没有任意脚本、通用消息编排或独立 BPMN 服务器。

编译器按触发工序检查展开后的 `review` 和 `authorize`：发起人与必经独立节点需能分配不同人员；普通节点可以复用人员，但其唯一候选不能再办理后续独立节点。考虑兼岗证书和超时转办，分支汇合仅保留各路径共同的必要限制。检查不预测实际排班、资格到期和资源占用，也不保证每一种人员选择都能完成流程。

新诊断在 `factory` 条件的首个 irritant 中提供带字段的关联表：`invalid-incoming-gauge` 指明物料、版次、特性和量具，`impossible-transition` 指明应用、动作、源状态、事实和规则，`no-independent-actor` 指明工艺、工序、流程、节点和资格。仅展示错误消息的入口也能看到冲突对象及调整建议。

同一工艺的各工序用量合计须等于单位 BOM（`material-balance`），多次扫码装入同一自制件不能指定不同来源工艺（`conflicting-source-recipes`）；订单组合后的多层 BOM 仍在建单时核对。专机继承列出不能沿用的源设备（`incompatible-dedication`）。即便别处有条件路线，两道必经设备工序的交付和取件位置也要衔接（`device-handoff`）；可能跳过的设备或跨并行段不猜前驱。`linked` 的实测规范与图纸公差不符时给出加工工序和预期上下限（`linked-spec-mismatch`），`independent` 不强求一致。这不证明量具量程、准确度或过程能力满足要求。

正式 Studio 的项目 `compile` 接口在这些错误上保留 `ok:false` 和 `error`，另给 `diagnostic`：`code`、按包含层次的 `path`、`field`、有限的 `context`，动作冲突另列前提和守卫根规则 `rules`，源码可唯一定位时另给 UTF-16 半开区间 `range`。定位指向核对入口，不代表已找出唯一错误字段。源码、元模型编辑器和组合设计器仅在有对应对象时提供主动定位，不能替用户改值或保存；无对应工序的错误不跳转到组合图。2.0 离线原型未接入。

需要真正的放行决定时使用 `(stage "独立放行" "检验岗" "authorize" "-")`，而不是把自由文本 `review` 当作布尔判定。`authorize` 排除发起人和其他节点的办理人，只接受 `hold` 或 `release`，不可配置 `on-result`。暂缓时发出 `workflow-held`，保留原进入时刻，后续提交必须在新凭据之后附最新的 `hold_ref`，防止旧页面在新暂缓后误放行。相同复核人可继续办理同一节点；超时仍按 `after-ms` 转办。放行只结束当前等待，不替代后续加工或检验。见[异常分流与点交](../examples/business/transfer-trial.scm)。

### 不依赖参考厂的建模回归

[两厂模型与输入](../tests/factory-greenfield.ms)从空白 DSL 分别定义彩砂分装和光学探头装调，不从目录工厂派生。前者按克投料、按袋抽检；后者按单件标识、异常转办和全检测量。分别检查工程 JSON 往返、标准定义、逐笔仿真与内存执行日志、重启和最终实耗及质量事件。这两组软件试验不计入目录工厂数量，不证明独立工程师建厂效率、岗位网关或现场验收。

## 库、模型版本与发布

[标准库](../metamodels/business.scm)提供八个作业或检验规则包：`quality/sampling-v1`、`material/scan-start-v1`、`material/scan-start-v2`、`material/manual-dose-v1`、`production/identity-v2`、`electronics/feeder-v2`、`production/handoff-v1`、`quality/diversion-v1`。多厂复用优先在工序上写 `(apply-standard "electronics/feeder-v2")`，或使用 [Studio 标准库与作业设计](standard-work.md)。该标准要求已有单件身份、核验程序和一个需扫描的安装位；不能直接当作任意多站位送料器。见 [SMT 返工与换机验收](../tests/factory-standards.ms)。

需要自行组合时，用 `(use-library "electronics/feeder-v2")` 导入上料和原装配续作定义，再用 `(use-application "上料工位")` 绑定。仅导入定义不等于采用受保护的工序标准。导入不是路径加载，也不允许同名覆盖。编译后保存展开的定义，因此库更新不会改写历史发布。

[标准包链接](../mes/factory/business.sls)以「定义类型、编号」为键。每个包有一个作业应用或质量策略入口；规则引用、动作前提、应用转换与守卫必须在包内解析，不从其他包或工厂正文借用缺失定义。升级前驱必须存在、入口相同且无环。重复引用同一包只展开一次；不同包按目录次序展开，交换导入次序不会改变合法制品。两个不同包即使有完全相同的规则也不自动合并。

- `standard-name-conflict` 列出冲突包、首个冲突定义及两方重名清单 `duplicates`。例如扫码投料 v1 和 v2 有四条规则、三个动作、一个应用同名，必须择一；已经绑定的工厂按[整包升级](standard-work.md#两厂分批升级)办理。工程正文与导入包重名时指向正文；只有 `use-library` 简写时可定位源码，不伪造工程 JSON 节点。
- `invalid-standard-use` 指出未知包、放错位置或传参不符。五个协议的 `apply-standard` 根据目录登记和元模型解析父对象、规范化实体、参数顺序；例如 `manufacturing/closed-loop-v1` 要放在 `operations` 下并提供准入与对账资格，不是某个 `op` 的动作。字段类型、引用、子项数量和制造约束仍由后续校验负责。登记一行目录不能创造新内核行为。

这些检查和[升级影响分析](standard-work.md#标准定义与升级影响)不引入新语法、命名空间或执行期查库。规范化模型、合法工厂的 IR、标准指纹及运行语义不变；迁移提案不再允许隐式改动本地依赖，仍使用编译器 32 的制品。

另有两个[跨派工标准](standard-work.md#无锡配送退换批与首件放行)：`material/line-kit-v1` 和 `quality/first-article-v1`。前者以在制批、工序、来源和最新凭据约束派工前的库存移动；后者以拒收令牌和整改凭据衔接独立复检。它们不伪造派工令牌，也不把多次独立提交封装为一次 `transaction`。规范化模型保留协议编号和站点参数，内核语义由运行制品锁定。

[成品审理](standard-work.md#常州成品不合格品审理)是执行级协议，不绑定某个工序。`execution` 下的 `(apply-standard "quality/nonconformance-v1" "OP" "色差" 50 ...)` 规范化为 `case-standard`。`case-panel` 只描述六种受信任务的标题、指导语、查询区块顺序和版式。案件来自既有 `isolate` 或 `recall`；可以隔离一个来源涉及的多张工单，同时不把别的工单读数计入本单实绩。主特性必须是每条成品路线必经的检验规范，次要特性不能是另一项工序放行规范。已发布后不得移除审理、改变主次特性、放宽规范或让步偏差，收紧规范本身需要更新该特性的版次。

`case-step` 不接受客户端指定下一节点。提交时由 [审理内核](../mes/factory/nonconformance.sls) 依据案件、单件、最新凭据、装配版本、返工记录、双特性实测和当前岗位资质决定是否可办。提交后产生 `case-reviewed`，并保留主特性 `rechecked`、次要特性 `secondary-measured`、批准报废时的 `unit-scrapped` 和真正结案的 `case-closed`。让步不回写测量结果。未采用三岗审理协议的工厂可使用普通召回处置；采用协议后不能绕过独立复核。

[多动作设计](standard-work.md#一次设计并试制多个分支)把一个站点应用的多个 `define-transition` 与 `define-operation` 一起编译。每个转换有自己的守卫；不以声明顺序决定执行哪个动作。试制时逐一核对新增动作的实绩。

发布时检查同一项目内全部历史窗口，包括没有生产流水的版本和回滚。相同编号、相同版本的已绑定动作体、质量策略或设备程序定义不得改变；改变工厂按钮、指导文字和附加守卫属于应用配置。`mandatory` 按产品和检验工序约束各条路线，保护原检验特性、单位和限值；可增加抽样数量或改为无条件全检，不能通过更换路线、临时全检或回滚清除约束。现阶段不自动在独立项目间分发集团策略，也不尝试证明任意新谓词比旧谓词更严格。

只有服务端目录显式声明的 `supersedes` 才能授权标准前向升级。当前为扫码投料 v1 → v2；不是按名字推断。升级验收要求每个目标工序的实际动作、点数凭据、完工和工单履约，并把结果绑定到本次版本、场景、申请与独立复核。以上标准版本切换发生在同一套运行语义内，**不是**数据库格式升级。

所有工厂统一锁定 `factory` 元模型 28（148 类实体）、编译器 35、规则 29、运行时 34。普通检验许可须明确路线，见[检验来源、受控文件和替代批准](inspection-sources.md)。旧动作若用常量代填现场数据或复用凭据输入，需由工程师重新声明独立输入并复核调用方及动作版次；不自动改写。即使原生定义与 IR 不变，旧编译器制品也不可混用。[工程关系与委外](factory-blueprints/engineering-relations.md)由 `gear-train`、`gear-mesh`、`outside-process`、`continuity`、`net-pin` 声明。[整拼与候选比较](factory-blueprints/selection-and-yield.md)中，`fixed-yield` 和 `yield-site` 约束整拼投料、分离与坐标守恒；候选比较只读。[实测选配](factory-blueprints/fit-v1.md)由 `fit-spec` 和 `fit-term` 表达；`invalid-selection` 指向工序内的选配规范。[原生制造单元](manufacturing-units.md)的定义、实例和调用是可选模型内容，不是另一种语言或运行模式。可在[制造业务应用](business-apps.md)中用 `app-relation` 约束同工单已结来源单，用 `app-entry` 声明岗位填写项，用 `app-calc` / `app-operand` 声明可复用数值规则。**开发期仅支持当前格式。** 使用新的数据目录；不迁移旧库，也不要改写日志版本号。历史回放核对当时的发布制品与事件。

## 为什么采用这种 Scheme DSL

用户模型是可检查、可序列化的领域数据，受信扩展才是 Chez Scheme 代码。没有对用户模型执行 `eval`。源文件先展开标准库，再和 Studio JSON 一样经过元模型校验、名称解析、规则依赖排序、参数与状态检查、工序绑定，最后解释执行编译结果。电气控制、质量放行、库存守恒等不变量只实现一次。

| 设计经验 | O2MES 的取舍 |
|---|---|
| [SICP 第二版，第 4 章：元语言抽象（1996）](https://mitpress.mit.edu/9780262011532/structure-and-interpretation-of-computer-programs/) | 用专门的求值语义描述业务，不把 Scheme 的全部能力交给工厂模型。 |
| [Practical Common Lisp：HTML 语言编译器（2005）](https://gigamonkeys.com/book/practical-an-html-generation-library-the-compiler) | 同一份结构化数据可以有多种解释。Studio 把输入定义解释为表单，网关解释为岗位输入，执行器解释为类型约束；不允许在表单中嵌入宿主代码。 |
| [R6RS 宏规范](https://www.r6rs.org/final/r6rs.pdf) 与 [Automata via Macros](https://cs.brown.edu/~sk/Publications/Papers/Published/sk-automata-macros/paper.pdf) | 受信代码用 `syntax-rules` 声明能力签名和命令参数映射；状态转换可静态检查，不为每个检查动作建流程实例。 |
| [Nanopass](https://nanopass.org/) 与 [ICFP 2024：可扩展的多语言 DSL](https://icfp24.sigplan.org/details/icfp-2024-papers/4/Compiled-Extensible-Multi-language-DSLs-Functional-Pearl-)（[状态机教程](https://docs.racket-lang.org/syntax-spec-v3/Basic_Tutorial__State_Machine_Language.html)） | 分离表面语法、名字绑定、类型和可执行表示；应用只能引用已定义的动作，动作不能捕获外部 Scheme 变量。未引入新的编译器依赖。 |
| [Redex](https://redex.racket-lang.org/) | 用可执行场景验证允许、拒绝、恢复和回放，不只检查看起来正确的流程图。 |
| [Datomic 事务数据](https://docs.datomic.com/transactions/transaction-data-reference.html) | 借鉴以数据表达事务意图；不同之处是 MES 的核验、扣料、开工有明确的先后依赖，不能把步骤当作无序集合。 |

## 改一家工厂，还是扩展语言？

1. **只改工厂模型**：同一上料动作需要额外限制产品、设备或批量时，增加 `define-rule` 并在当地应用上绑定 `guard`。不复制事务，也不在 Python 或 JavaScript 中另写一遍规则。
2. **新增可复用动作**：需要把已存在的核验与开工合并时，用 `define-operation` 组合已注册能力。为正常、拒绝、中途失败、重复请求和重启分别写场景。守卫只能判定当前事实，不能替代原子事务内部的实物核验。
3. **扩展受信内核**：需要新的物理事实或不可绕过的操作（例如控制器新回执）时，先定义事件、权限、幂等和恢复语义，再注册能力、校验可绑定的工序，最后暴露给 DSL。不要用一个通用 `execute` 或写表接口代替新能力。
4. **跨班等待**：一个请求内不能完成的独立审批或返工复检，才建立流程实例。流程不得持有跨请求的数据库事务，也不能用超时替代实测。

代码入口：[元模型](../metamodels/factory.scm) · [语言编译](../mes/factory/business.sls) · [动作执行](../mes/factory/actions.sls) · [检验](../mes/factory/inspection.sls) · [流程](../mes/factory/workflow.sls) · [发布检查](../mes/factory/evolution.sls) · [工单实绩](../mes/factory/operations-report.sls)。

这是一条从模型到现场的可运行路径，不是完整的通用低代码平台。标准库覆盖有限；通用页面布局、多工厂策略分发、完整工程版本贯通和行业应用包仍需分别建设。没有引入 APS 或优化器。
