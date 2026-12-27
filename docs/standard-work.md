# 标准制造业务库与作业设计器

**复用的是一段能在具体工序上执行、也能用工单实绩复核的作业标准。** 两厂可以采用相同的投料动作，却有不同的料号、设备、人员、用量计划和界面。标准相同不代表产品或工艺等价，更不说明两个现场都已通过验收。

## 把已有能力组合进制造业务应用

[通用设计器](business-apps.md)允许将本站已绑定的标准作业、组合动作和受信质量结案作为业务单据的转换条件，使用一份模型设计对象、状态、岗位、页面和全应用试制。可从其他项目的发布版本复制定义，再显式改绑人员和工序。它不会授予新的集团标准身份，也不会把“单据办结”解释成“物料已扣减”或“产品已放行”。

## 从两个工厂开始

```sh
make studio
# 单独运行两厂示例，不连接设备，也不会写入生产库
./bin/mes factory examples/business/suzhou.scm examples/business/suzhou-trial.scm > /tmp/suzhou.json
./bin/mes factory examples/business/shenzhen.scm examples/business/shenzhen-trial.scm > /tmp/shenzhen.json
```

在本机 [Studio](http://127.0.0.1:7311/?product=studio) 的项目菜单中分别导入 [苏州模型](../examples/business/suzhou.scm) 与 [试制输入](../examples/business/suzhou-trial.scm)、[深圳模型](../examples/business/shenzhen.scm) 与 [试制输入](../examples/business/shenzhen-trial.scm)，不要把两个模型覆盖到同一个项目。

| 对照项 | 苏州轴套车间 | 深圳轴套单元 |
|---|---|---|
| 工艺和现场 | `车削-A / 车削`，`LATHE-01` | `机加-B / 数控成形`，`CNC-88` |
| 齐套投料 | `OP-SU` 读钢坯箱标，从 `SU-A` 领用并核对 4 件，附加条件为本次不超过 4 件 | 允许派工人员或本次设备。`CNC-88` 核对 `SZ-A` 1 件，重启后核对 `SZ-B` 3 件 |
| 分次实耗 | 无注油工序 | `OP-SZ` 在 `OIL-1` 登记 `OIL-X` 4 + 8 ml，核清后报工 |
| 受控抽检 | `G-01` 测内径，2/4 件 | `Q-88` 测孔径，2/4 件 |
| 示例结果 | 入库 4 件 | 入库 4 件 |

1. 打开 **岗位与应用 → 标准库与作业设计**。选择产品、工艺和工序，先核对资源、单位用量、程序或检验规格，再选标准包。展开「跨厂核对」查看另一项目的草稿或当前发布版。资源列表表示静态候选，不代替当班、资质、校准和设备状态检查。
2. 在「标准逻辑」选择状态转换，例如「齐套投料开工」。右侧显示表单、前提、原子事务和成功事件。中间可改按钮、作业指导、输入标题，收紧执行权限，选择已有守卫或用件数、设备、派工人员新建一条本地条件。多个条件可先在主数据中组合为 `all` / `any` 规则。本站守卫与标准条件必须同时满足。另核[同一次派工的共同前提](business-dsl.md#同一次派工的共同前提)：不能让接单和开工要求不同的主设备、主操或件数；无程序时不要把 `verified = false` 当成等待核验。
3. 选择「校验并试制」。只改显示可复用原场景；新工序可在右侧输入试制值，展开「试制输入」，填工单、执行资源和时刻，追加当前动作。场景要先有可执行的工单与派工；替换已有作业时应移除旧命令，不能重复提交。试制值不会成为生产默认输入。
4. 核对实际派工、动作、来源批与凭据。试制必须覆盖目标工序的标准动作或质量处置、执行被修改的面板动作并完成工单，设计器才允许保存。变更后必须重跑。一次保存一个工序的适配和当前场景，走 Studio 的普通草稿、撤销和重做路径。**试制不等于发布**，未覆盖的异常分支仍要单独验收。
5. 用生产审批流程发布后，Operations 与已认证的岗位终端从派工生成可办动作。浏览器预览不授予权限。提交时内核按本次令牌重新核对人、机、料、规则及工序状态；查看工单履历核实使用的标准、执行结果和来源。

![苏州轴套车间在 Studio 中适配齐套投料，试制后核对 4 件钢坯的批号、扫码凭据与时点](standard-work.png)

## 标准包与适用边界

标准包批准、企业标准采用、检验来源替代是不同授权。`/standards` 的工序与协议绑定中，`checks` 除量具、限值及规范版次外还列 `spec_source` 和 `source_document/source_revision/source_digest`。这是设计要求，不证明已经量测。首件与强制检验不能仅凭同名同限值换源；详见[预批及追溯](inspection-sources.md)。

[目录](../metamodels/business.scm)提供 **11 个可绑定版本：8 个作业或检验规则包、2 个跨派工标准、1 个整厂成品审理标准**，共用同一套执行内核。成品审理属于 `execution`，不占用工序的作业面板。工序最多绑定一个作业应用或检验规则包。标准作业应用使用受控、有人、确认开工、非组批的 `run` 工序；抽检规则绑定受控抽检。配送发生在派工前，可以与同工序的扫码投料或分次实耗并用。首件标准只绑定 `first` 工序。

| ID | 复用内容 | 不允许混淆的事实 |
|---|---|---|
| `material/line-kit-v1` | 仓管员按工序备料，逐来源确认交接点和数量，可配置禁止换批或允许同料换批 | 备料、送达、工位核对、实耗分开。交接点是配置的产线或工位，不是自动采集的位置 |
| `quality/nonconformance-v1` | 已入库成品隔离、调查、逐件复测、提议、独立批准、返工或报废、结案 | 让步不把超差改成合格；批准返工不等于已经修复；批准放行不等于解除整案隔离 |
| `quality/first-article-v1` | 首件实测、拒收、调度员登记整改、独立检验员重新实测后放行 | 整改凭据不等于合格读数；首件通过不等于后续产品免检 |
| `material/scan-start-v1` | 按实际备料来源行核对，最后一批核对、整套扫码实耗与申请开工在同一事务完成。已投料返工走续作 | 备料不是消耗。`pendingScans` 统计未核对的来源行，不是 BOM 种类数。绑定控制器时开工许可仍不是设备实际启动 |
| `material/scan-start-v2` | 在 v1 的每次来源核对及原批续作前，核对本批在制身份、整批件数和独立凭据 | 末箱只有 3 件不等于加工批只有 3 件；单件已有 UID 时不能用内部批号代替 |
| `production/handoff-v1` | 人工转序工序，派工操作员核实条码和件数后一并完工，调度员另行复扫、点数接收 | 完工待转序不是下道工序已接收；两次凭据、人员和时间分开 |
| `quality/diversion-v1` | 单件开工前，核对实物开工或转线外复核。`divert` 流程必须以独立 `authorize` 节点收尾 | 暂缓不放行，超时不审批，重新派工不等于已经加工或检验合格 |
| `material/manual-dose-v1` | 按批次和本次用量登记，剩余为零才能通过「核清完工」 | `pendingManual` 是尚有余量的来源行数。不能超耗、重复凭据或绕过报工；当前要求每次用量可按本次件数均分，不声称逐件实测 |
| `production/identity-v2` | 首工序绑定单件并开工；返回原工序时沿用原身份 | 不能重赋号。需要先有 UID 再读程序、核对安装位或扫码投料的工序，不可用该一步式开工包 |
| `electronics/feeder-v2` | 一个需扫描的安装位，核对站位、来源和实物 UID；转机后需重新核验程序，原装配不重复投料 | 不用 FIFO 分配冒充装配扫码，不把旧设备参数带到新设备。不是任意多站位供料器 |
| `quality/sampling-v1` | 抽检出现不合格件时锁定全检，测齐后处置。重检继承覆盖要求，不继承旧读数 | 抽样通过不代表逐件实测。两厂正常场景未触发升级；[法兰异常场景](../examples/business/escalation.scm)才演示 9 件放行、1 件返工 |

单件身份和电子上料统一使用 v2，分别覆盖首次开工和原件续作。扫码投料仍有两版可选：v2 额外要求在制条码和点数凭据，工厂须显式批准升级。

## 组合本站动作

采用 `material/manual-dose-v1` 后，本站守卫也要允许扣最后一个来源。比如追加 `pendingManual > 1`，双筒用量扣完第一筒就会卡住。[分次实耗与完工路径](business-dsl.md#分次实耗与完工路径)说明如何读设计提示和备料明细中的 `manual_split_issue`。前者复核规则，后者核对当前批次的实物分配；不能把后者当作标准定义错误。

[扫码与开工路径](business-dsl.md#扫码与开工路径)同时检查逐项投料与动作事务。一个料号可能来自多批：固定只扫一次再开工的动作即使在单批预演中成功，也不等于可以处理分批供料。`conditional-scan-start` 提示核对来源拆分或设备控制，并不替工程师自动采用、升级标准。

在 **岗位与应用 → 组合制造动作** 中选择未绑定标准的确认开工工序。可以新建本站应用，也可以给仅被该工序使用的本站应用一次追加 1–16 个动作和转换。标准应用不能在这里改写。动作名须未使用，初始版次为 1；字段标题可改，参数按能力和输入次序绑定，不能注入脚本或用常量代填观测。需要改动已有动作体时仍走模型编辑和版次审查。

例如，在一条未绑定应用的苏州车削工序上，依次加入「核对在制 → 核对来源批 → 开工」。工位生成六项输入：`@B1 / 4 / IN` 是在制批及点数凭据，`SU-A / 4 / BIN` 是来源批及核对凭据。用 `all` 组合件数不超过 4、设备为 `LATHE-01` 两个条件。把来源数量改为 3，整笔事务失败；改回 4 后才会出现成功事件。尝试后续事务步骤的失败，不会单独留下前一步的凭据。

![Chrome 实测：组合点数投料动作，校验工位输入与执行结果](compose-action.png)

无需先建空白工厂也能试用：导入[法兰模型](../examples/business/flange.scm)及[场景](../examples/business/escalation.scm)，选 `A / 车削`，给「法兰车削台」追加「车削下机」动作，只选 `finish-work`，填写成功事件、按钮和指导语。试制工单 `F-01`、资源 `P`、时刻 `1002 ms`。原动作负责投料开工，新增动作接管完工。试制结果必须包含新动作并完成整张工单，改动后必须重试。**保存只写项目草稿，不会变成目录标准。**

### 一次设计并试制多个分支

完成一个动作后，点 **＋ 新增动作分支**，为下一条转换单独设置事务、守卫、操作指导与试制值。上方的卡片显示起止状态与条件，点击可返回编辑。已有动作只读。每条分支可选自动生成一次试制操作，或在基础场景中手写多次操作。**守卫不表示执行优先级**：同一状态下若多个守卫满足，岗位获得多个可选动作；若业务要求互斥，应设计互补条件。提交时再次判定。

[浏览器验收](../tests/standard-work.mjs)将一批 4 件钢坯分为两箱。工程师在同一个应用中建立三条转换：

| 当前状态 | 获准动作 / 条件 | 内核事务 | 结果 |
|---|---|---|---|
| 已接单 | 核对前箱，`pendingScans > 1` | `scan-material` | `S1` 1 件，2 ms 核对，仍已接单 |
| 已接单 | 末箱开工，`pendingScans = 1` | `scan-material → begin-work` | `S2` 3 件，3 ms 核对，两箱此时才实耗 |
| 加工中 | 下机 | `finish-work` | 403 ms 结束本次派工，后续检验合格才入库 |

试制服务逐一核对工艺、工序、应用、动作和工单履约。即使工单完成，新增一个未执行的动作也不能保存这次组合。保存一次只增加一代草稿；这不是对所有可能的条件组合、异常路径或生产环境的证明。

![同一个工位应用的三条状态转换和试制实绩](application-branches.png)

## 无锡：配送、退换批与首件放行

```sh
./bin/mes factory examples/business/kitting.scm examples/business/kitting-trial.scm > /tmp/kitting.json
```

在 Studio 导入[无锡阀套模型](../examples/business/kitting.scm)和[试制场景](../examples/business/kitting-trial.scm)。选择「精车 → 工序配送与退换批」，检查交接点 `精车线`，把「允许同物料换批」改为「禁止换批」再试制，原场景的换箱会被拒绝。恢复原选项后可核对每笔实耗的送达凭据。选择「首件」可核对整改和复检。两个标准都使用 `apply-standard`，规范化为 `kit-standard` 和 `first-standard`，其执行语义随编译器与运行时锁定，不是可编辑事务，也不借用作业包指纹。

```scheme
;; 精车工序：仓管送达不是操作员投料，两项标准可以并用。
(dose "RAW" 1 "scan")
(apply-standard "material/line-kit-v1" "精车线" "same-sku")
(apply-standard "material/scan-start-v2" "operator")
;; 首件工序：检验员固定，不能由前序主加工操作员或整改确认人兼任。
(inspection-plan "all" 1 "fixed")
(apply-standard "quality/first-article-v1")
```

| `WX-1` 的试制事实 | 应核对的结果 |
|---|---|
| 5 件分成首件 `@B1` 与后续批 `@B2` 4 件 | 首件未通过时，后续批不得按配送标准备料或派工 |
| 114 ms，`QA` 实测 10023 μm，超出 9980–10020 μm，拒收 #23 | 重启后仍拒收。120 ms，`LEAD` 登记整改 `FIX`；130 ms，#30 重新测得 10001 μm 后才放行 |
| `BIN-A` 送达后换为 `BIN-C`，重启后补送 `BIN-B` 3 件、`BIN-C` 1 件 | `BIN-A` 换出不计实耗；两次送达凭据 `D4` / `D5`，工位核对后 151 ms 才消耗 4 件 |
| 防锈油 `OIL-A` 12 ml 退清、重新备料再换 `OIL-B` | 凭据 `D6` 送达 12 ml，分 4 + 8 ml 实耗。全单 17 条配送记录，钢坯耗 5 件、油耗 15 ml，入库 5 件 |

![按工序选择交接点、换批权限，核对实际消耗所依据的送达凭据](kit-standard.png)

**岗位操作。** 仓管员在 Operations 库存管理或鉴权终端办理 `prepare-kit`、`deliver-input`、`exchange-input`、`return-input`。每次都指定在制批、工序、仓管工号和新凭据；送达、退换批还需上一凭据、复扫来源和实点剩余数量。送达需核对交接点，退换须有原因，换批还需新来源。只支持有明确用料行的外购件，不替代装配安装位、跨物料替代审批或完整仓储运输系统。换出和换入原子提交，换入必须重新送达；逐批退料开始后余下来源只能继续退清。退料把未耗数量恢复到原库存账，不会自动隔离质量可疑批；有质量风险时须另按隔离流程办理。新来源必须是同一种物料、数量足够、未过期且可用。已派工须先核实停止、撤回派工。另有 [MAT](../tests/factory-standards.ms) 验证实耗 1 ml 后只能退 2 ml，不能退 3 ml；重启后剩余定额仍为 2 ml。

**整改与放行。** `correct-first` 绑定在制批、拒收令牌、调度员、整改说明和凭据。试制的 `for-first` 只按工单、工序定位唯一拒收令牌，不代填读数。检验员须在新派工上重新完成测量与处置。整改记录不证明维修动作已物理完成。发布及回滚时保留已发布协议、交接点、用料合同、首件前序顺序及检验限值；允许收紧为禁止换批，不允许反向放宽。

## 常州：成品不合格品审理

客户要求重新筛查同一箱钢坯加工的衬套。必须回答：哪些件仍被隔离？谁测量、谁批准？返工后用了哪一轮数据？让步和报废如何体现在交付数量里？

```sh
./bin/mes factory examples/business/review.scm examples/business/review-trial.scm > /tmp/review.json
```

在 Studio 新项目导入[常州衬套模型](../examples/business/review.scm)与[试制场景](../examples/business/review-trial.scm)，打开 **岗位与应用 → 质量审理应用**。这里的模型绑定整厂受控执行，不是「终检」工序上的按钮：

```scheme
;; execution 的子句。QA 和 MRB 分别取自 execution 的 inspector、planner。
(apply-standard "quality/nonconformance-v1" "OP" "色差" 50
  (case-panel "review" "独立审理" "核实内径、色差、原因及客户授权号。" "measurements" "columns")
  (case-panel "rework" "返修登记" "完成后交质检员复测两项。" "history" "stack"))
```

选择图中「独立复核」，将允许偏差从 50 改为 29，试制应拒绝第二件让步。改为 30 后再试制，查看 `SN-000002 / A2`。图中蓝色箭头是可选去向，不代表每条边都已走过。预览只显示该次提交之前的记录，结果单列；切到 `SN-000001 / A1` 时不应出现后来的 `FIX` 或复检读数。修改任何配置或场景都会使本次试制失效。切换预览记录不改草稿。

![常州审理应用：选择独立复核节点，查看第二件色差超差及独立授权，按本站需要调整数据版式](case-designer.png)

**试制结果。** `CZ-1` 原入库 3 件。50 ms 以 `BOX-A` 发起 `Q1`，51 ms 质检员 `QA` 登记原因。下表记录逐件结果；时间是场景时钟，不是设备节拍。

| 单件 | 原始实测与处置 | 能改变交付的事实 |
|---|---|---|
| `SN-000001` | 内径 9970 μm，低于 9980–10020 μm；`MRB` 批准返工 `A1`，重启后 `OP` 登记 `FIX` | 重新实测 10001 μm、850 mDE，`QA` 重新提议，`MRB` 批准 `A4` |
| `SN-000002` | 内径 10002 μm 合格，色差 1030 mDE，超上限 30 | 须另外登记授权 `CUST-42` 并批准 `A2`。色差仍为 `pass=false`，处置为 `concede` |
| `SN-000003` | 内径 10070 μm，色差 1200 mDE，提出报废 | 69 ms 批准 `A3` 同一事务扣减 1 件，`material_actuals` 引用案件、单件、复核人和凭据 |

70 ms 再次重启，71 ms `MRB` 以 `DONE` 结案。原单保持累计入库 3、报废 1、净可交 2，72 ms 另下 `CZ-2` 补产 1 件。最终 **4 个序列号、3 件净可交、0 件缺口**。共 6 类节点、15 次办理、82 个领域事件。试制使用独立内存日志；不会给现场下达补产单。

**岗位和约束。** 质检员调查、测量和提议；独立复核人批准、驳回并负责结案；加工人员登记实际返工。三个资源必须不同。Operations 复用质检员、计划员和操作工的岗位入口；受控岗位网关还绑定账户、角色和人员资源，内核重新核对在岗、资质和占用。示例里的 `MRB` 是配置的独立复核人，**不是所有计划员都有权批准**。驳回回到提议，批准返工后必须实际登记并重新测两项。主特性不得让步，次要特性超差仅在限幅内可提议；0 禁止让步。授权号是独立且不可复用的业务凭据，不代表系统已向客户核验签名或授权内容。

- 整案以最新凭据串行提交。`case-step` 参数是案号、序列号、上一凭据、节点、执行资源、新凭据、装配版次、返工凭据和节点参数。整案节点用序列号 `-`、版次 `0`。测量必须显式提交两组「特性、规范版次、值、单位、量具」。提议和复核提交决定与依据；批准让步另附授权号。其余节点提交调查、返工或结案说明。
- 采用标准后，直接 `investigate`、`recheck`、`scrap-unit`、`close-case` 不再可用。`remove-part`、`replace-part` 仅在返工批准后办理，原参数后追加案号、案件最新凭据和当前装配版次。拆换后必须核对新版本，空位不得申报完成。未采用该标准的工厂保留旧接口。
- 同一件被多案隔离，调查可并行，逐件处置由先开的案件优先办理。后来案件通过 `waiting_for` 显示等待关系。结案只解除本案约束；已报废单件在其他案件引用原报废案号和凭据，不重复扣库。仅涉及来源或在制、没有序列号的案件仍要调查和独立结案，不会虚构成品复测。这里不包含原料判退、供应商索赔或完整 CAPA。
- 有未结案件时，生产版本不能切换。在[鉴权与发布验收](../tests/standard_work.py)中，R1 曾按偏差上限 50 批准一件色差让步。驳回后重新提议，即使重启，旧批准表单也不能批准新提议。该件后来在另一个案件中换件，装配版次由 1 变为 2，须重新实测。两案都结案后才发布 R2，将偏差上限收紧为 0。再次重启，R1 的原始测量、让步授权、两次装配版本和工单实绩均保持原样，不能回滚到允许让步的版本。
- `execution.cases[].items/tasks/case_log` 提供完整范围、待办及证据链。工单 `quality_cases` 保留整案调查和结案，但只列本工单单件及实测。每次办理记录事件序号、时间、执行资源、员工、证书、上一凭据和当前凭据。完整结果中的 `verification.reviews` 统计与日志核对过的办理记录；校验按事件所在的历史窗口核对人员证书、原始主次实测、判定、授权号和结案凭据。它验证内部一致性，不验证外部授权书的真实性。不要从首项读数合格推断整件合格，也不要将净可交当作实物已经发运。

## 标准定义与升级影响

[工程标准目录](../mes/factory/standard-work.sls)的 `GET /api/projects/{id}/standards` 可以在试制前解释以下关系。这里说明的是服务端返回内容，不表示浏览器已提供新的依赖图。

- `packages[].definitions` 和草稿的 `projectDefinitions` 以 `entity`、`id` 定位，`dependsOn` 只列有类型的直接引用。按钮标题、凭据值或相同文字不形成依赖。`boundPackages` 只列当前工序已绑定且完整定义核对相符的包。为空不证明是本地原创：单纯导入的定义也会展开到正文，不能据此还原历史来源。工序上的实际版次、岗位、现场附加条件仍查 `bindings`。
- `protocols` 给出 `parent`、`entity` 和按顺序排列的 `parameters`，不含标准编号本身和可选面板子项。协议不是可在事务中自由调用的动作。
- `upgradeImpacts` 列出当前订阅的直接后继。`sourceMatches` 只说明原订阅与目录相符，**不是升级批准**。`sites` 是整组订阅工序；`changed` 含替换或移除的定义，`added` 为新定义。`conflicts` 是受影响或与新增定义重名的其他工程定义，含尚未绑定的备用应用；`shared` 是受影响的非订阅工序。`projectDefinitions`、`upgradeImpacts` 不在已发布版本查询中提供草稿内容。
- `inputs` 按原动作核对版次、输入顺序、字段名、类型和绑定到的原语、角色与来源要求。`prefixPreserved` 表示原参数仍可依次保留，不代表旧调用可以原样执行。扫码 v1 → v2 的三项动作均需追加 `wip`、`pieces`、`witness`，分别提供在制条码、整批实点件数和独立点数凭据。不能拿末箱数量代替整批件数。

[升级器](../mes/factory/rollout.sls)先核对目录中两份完整包，只按目录原件做删除和插入。若输入需重排或改作他用、存在共享冲突或原定义不符，就停止自动替换。例如未挂到任何工序的「备用台」也引用「齐套投料开工」，升级会改变它的调用要求，必须先处理该依赖。仅复用未变化的规则不会因此阻断。通过预查后还需重新编译、核对其他工序的完整 IR、审查版本和逐站试制。预查不创建工单、改写草稿或批准发布。

## 两厂分批升级

1. 在苏州的「标准库与作业设计」中选择车削，点 **核对升级 → material/scan-start-v2**。对照原事务、新增输入和保留的当地权限、守卫、标题、按钮及指导。升级按项目内同包的全部工序进行；共享旧定义的其他应用若受到影响则拒绝。
2. 每次补录整批在制条码、件数和独立凭据，点「用原场景和补录值生成升级场景」，或直接使用[苏州 v2 试制](../examples/business/suzhou-v2-trial.scm)。此例是 `@B1 / 4 / SU-COUNT`。`@B1` 只适用于示例，现场应读取实际派工批或实物 UID。校验通过后保存草稿。
3. 在「版本发布」发起验收，检查每道升级工序的派工、点数凭据、动作和完工实绩，再由另一人复核。验收绑定草稿代次、原生产版本、候选源码、场景、变更说明和在制处理方式。仅工单履约而未执行目标标准、直接发布、复核人与申请人相同、篡改试制场景或退回 v1 都不能通过。演示 Studio 的姓名字段只作演练，生产身份由鉴权网关绑定。
4. 深圳仍可停留在 v1。待其准备好后，用[深圳 v2 试制](../examples/business/shenzhen-v2-trial.scm)独立升级。两次来源数量为 1、3；两次在制点数都是 4，凭据分别为 `SZ-IN1`、`SZ-IN2`。两个工厂不共用生产日志，也不会因目录增加 v2 而自动改版。

![Chrome 实测：苏州本站差异保留与投料标准升级试制](standard-upgrade.png)

## 单件异常复核与点交

```sh
./bin/mes factory examples/business/transfer.scm examples/business/transfer-trial.scm > /tmp/transfer.json
```

[宁波阀芯模型](../examples/business/transfer.scm)与[场景](../examples/business/transfer-trial.scm)使用同一件 `VALVE-27`：

| 试制时刻 | 发生的事实 |
|---|---|
| 2–3 ms | 赋号，核对在制、毛坯 `BAR-70` 1 件，再开工。整条路线只耗这 1 件毛坯 |
| 104–141 ms | 抛光前发现毛刺，转线外处理。`OP` 登记修整，`QA` 暂缓，凭据 `WAIT`；重启后工件仍被流程占用 |
| 160–161 ms | `QA` 引用最新暂缓凭据并提交 `OK`，重新派工后复扫原件，开始抛光 |
| 232–245 ms | `OP` 点交清洗完工，凭据 `OUT`。重启后仍待接收。`LEAD` 复扫同一 UID、实收 1 件，凭据 `RECEIVE`，方可转序 |
| 265 ms | 终检合格，入库 1 件。出站、接收及终检不是同一笔业务事实 |

`for-workflow` 用工单和流程名定位唯一待办，`for-processed` 用工单和工序定位唯一待转序批；只解析实例或令牌，不推断实测值。暂缓后旧表单不可用，超时只转办。流程历史保留处理、暂缓和放行结果。点交不要求每个车间都使用此标准：未绑定它的普通人工转序保持原命令。

## 如何判断同版

```scheme
;; 位于车削工序内；单位 BOM 和实际来源分别由工艺、备料及扫码确定。
(dose "BLANK" 1 "scan")
(apply-standard "material/scan-start-v1" "operator"
  (station-panel "齐套投料开工" "核对钢坯并开工" "扫描钢坯箱标，核实件数。" "首件批不超过四件"
    (field-caption "lot" "钢坯箱标")))
```

- 对作业与检验规则包，`apply-standard` 从受信目录取定义，按编号展开一次，产生应用或质量规则绑定及 `station-standard`。落盘的是自包含定义、标准编号、核心指纹和本地差异。历史回放不从当前目录重新取动作；不会因修改库文件而改变旧工单。
- 指纹覆盖解析后的传递依赖、动作、能力参数映射、标准转换、权限和事件，不含本站覆盖。SHA-1 只用作显示和索引，**不作为授权或签名**。试制服务和发布还要按受信目录完整比对标准定义。仅用 `use-library` 复用源码不会得到相同的受保护标准身份。
- `inherit` 沿用标准，`operator` 只允许派工人员。现场只能补充守卫、收紧权限及改变显示，不能换掉已批准的事务、输入类型或顺序。当地附加条件不是不可撤销的集团规则；其变更随工厂版本留存。
- 发布与回滚核对本项目全部历史窗口，包括无生产流水的版本。已采用的作业标准不能从原工序删除、改变投料合同或扩大授权；新增同产品路线也要保留对应标准。已经采用强制抽检升级的工序不得削弱覆盖，可增加样本或改无条件全检；全检不豁免来源。原规范、版次和文件须保持一致，即使收紧也不能未经预批换源。当前没有自动将新包替换旧包的兼容性证明或集中推送机制。

## 从工单实绩核对现场

深圳试制中第一个来源的 `input_confirmations` 是 `SZ-A / SZ-1 / CNC-88 / 2 ms`，此时只有核对记录。到 `4 ms` 确认 `SZ-B / SZ-2` 后，两批才同时记为消耗。两份核对记录的 `worker` 都是派工人员 `OP-SZ`；不能把派工人员写成设备扫码的执行者。`actor` 表示提交动作的派工资源，终端身份还需结合鉴权日志。条码字段可手工录入，记录本身不证明物理扫码器曾读到标签。

| 从 `operations.jobs[]` 查看 | 回答的问题 |
|---|---|
| `kit_movements[]`、`resource_actuals[].kit_standard`、`material_actuals[].delivery` | 谁备了哪批料、何时送达、退回或换入多少？每次实耗使用哪张送达凭据？同一凭据的累计实耗与退换量不能超过送达量 |
| `resource_actuals[].first_standard`、`correction` | 哪次首件被拒、谁确认整改？新令牌上的复检读数是否支持放行？ |
| `resource_actuals[].station_standard`、`release`、`actions` | 本次派工遵循哪个标准和工厂版本？谁执行了什么动作，通过了哪些前提和守卫？ |
| `resource_actuals[].input_confirmations`、`material_actuals[].confirmation` | 谁在何时核对了哪个来源？对应哪条实耗？实耗的 `seq`、`time_ms` 与核对时间分开，撤销或未齐套的核对不能算实耗 |
| `resource_actuals[].wip_checks`、`workflows[].history` | 哪件在制何时完成进站核对、交出、等待、独立接收？哪位复核人曾暂缓或放行？ |
| `decisions`、`measurements`、`resource_actuals[].escalation` | 抽检还是升级全检？以哪条读数触发，最后哪些件被拒收？ |

## 对标与取舍

| 公开资料 | 本实现采用的办法 |
|---|---|
| [DELMIA Apriso · Center of Excellence](https://www.3ds.com/products/delmia/apriso/center-excellence) | 复用标准定义，单独保存工厂差异，区分草稿和已发布版本。当前是同一 Studio 内项目对照、各厂独立发布，不是集团远程分发系统 |
| [Critical Manufacturing · Line Material Tracking](https://help.criticalmanufacturing.com/tutorials/modules/materials-and-containers/linematerialtracking/) 与 [电子装配](https://www.criticalmanufacturing.com/blog/advanced-mes-critical-capabilities-for-electronics-manufacturing-part-1/) | 把标准落实到工序实际领用、站位、单件、程序和质量证据，使用统一内核，不靠界面隐藏按钮保证合规 |
| [AVEVA MES · Model-driven MES](https://www.aveva.com/content/dam/aveva/documents/datasheets/Datasheet_AVEVA%20Manufacturing%20Execution%20System_23-01.pdf) | 一份模型生成岗位表单，设备和人员来自本站派工，操作机会随制造事实变化 |

O2MES 的设计重点是让**同一份被审查的标准定义**贯通可视化适配、试制、执行与回放。产品对标用于选择设计，不是对其他产品能力上限或优劣的实测结论。

## 开发和验收

```sh
make test-standards   # 标准契约、SMT 返工换机、Studio / 网关、Chrome
make test-business    # 连同通用 DSL、实绩、检验和设备凭据回归
```

项目接口前缀 `/api/projects/<id>`：`GET /standards` 返回草稿和目录，`GET /standards/active` 返回当前发布绑定；`POST /standards` 接收 `expected`、`recipe`、`step`、`site`、可选 `localRules` 和 `scenario`，从服务端取标准并在内存日志试制。`GET /standards` 还返回 `capabilities`、`supersedes`、`protocols`、`protocolBindings`。每个能力的 `roles`、`types`、`policies` 按同一参数次序给出用途、类型和[来源要求](business-dsl.md#动作在一个事务中组合已有制造能力)。原 `observed` 标记仅表示两种严格点交核对，不能用其假值推断允许常量。组合器仍只生成输入绑定。`POST /standards/protocol` 接收 `expected`、`recipe`、`step`、`id`、`scenario`，配送另需 `point`、`exchange`；必须覆盖该工序的配送实耗或首件放行并履约。`POST /standards/compose` 接收工序、应用名、授权、`changes: [{action, transition, guard?}, ...]` 和试制输入。即使只新增一个动作，也必须使用 `changes` 数组。`POST /standards/upgrade` 接收 `expected`、`from` 和 `to`（均含 `id`、`digest`）及 `scenario`，从服务端目录生成升级候选。以上试制接口仅返回候选模型，**不会保存草稿或发布**。生产数据迁移边界见 [DSL 版本说明](business-dsl.md#库模型版本与发布)。

审理应用使用同一项目作用域。`GET /standards` 和 `GET /standards/active` 另返回 `caseGraph` 与 `caseStandard`；`POST /standards/review` 接收草稿代次 `expected`、`policy` 与 `scenario`。服务端只替换本站审理配置，不接受自定义图或放行脚本。必须履约、全部结案，且实际办理过调查、实测、提议、复核、结案以及所有修改的节点，才返回可保存候选和 `coverage`。节点覆盖不等于所有处置分支均经过测试。见[审理内核](../mes/factory/nonconformance.sls)、[应用设计器](../web/case-designer.js)、[岗位页面](../web/case-board.js)及[专项验收](../tests/factory-review.ms)。

实现：[工厂元模型](../metamodels/factory.scm) · [标准编译](../mes/factory/business.sls) · [设计服务](../mes/factory/standard-work.sls) · [可视化设计器](../web/standard-work.js) · [动作组合器](../web/compose-action.js) · [升级检查](../mes/factory/rollout.sls) · [发布保护](../mes/factory/evolution.sls) · [实绩](../mes/factory/operations-report.sls)。验收：[MAT](../tests/factory-standards.ms) · [鉴权网关和重启](../tests/standard_work.py) · [Chrome](../tests/standard-work.mjs)。五地名称和设备均为示例；软件端使用实际 Studio、SQLite、HTTP、鉴权及浏览器，未验证物理产线、真实控制器或 ERP。
