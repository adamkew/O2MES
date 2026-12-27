# 01｜O2MES 2.0 制造业务能力矩阵

[五入口总览](03-architecture.md) · [岗位与任务](02-roles.md) · [业务验收](04-journeys.md) · [升级顺序](06-roadmap.md)

**审查结论：先把已经能办的事交到正确岗位手里，再补缺失的能力。** 制造工程已有建模、组合、验证工具，生产计划已有部分试算，尚未按两个独立入口贯通版本引用与方案比选；执行已有岗位与任务来源，不能用派工历史替代待办；分析已有大量原始实绩，缺少按问题组织、能复算且说明数据边界的分析路径。

## 1. 取证边界

- 基线：仓库当前工作树（基点 `78e2db3`，含未提交工作），不是只看发行标签。范围覆盖 Factory 工厂从建模、计划、岗位、运营保障到历史取证；独立 `plant` 只保留真实路线能力。静态查阅源码、场景、测试及既有离线数据，不等于重新跑通现场、设备或自动化回归。
- [工厂元模型](../../../metamodels/factory.scm) v27，146 类实体；[制品契约](../../../mes/factory/manifest.sls)编译器 32、规则 28、运行时 33。`recipes` 至少一条，三类单元根声明均可为零。`operations`、`executions`、布局均可缺省。不能从某一工厂的有无推断平台能力，也不能在缺少绑定时生成现场动作。
- [场景目录](../../../examples/catalog.json)五厂 41 个检查场景：精密 25、SMT 13、里达/闭环/保障各 1。与[蓝橙原型](../c2-b/README.md)的两厂四条**离线记录**是两个范围；后者不是全量运行服务。下表“已有”只指所列范围有可定位实现，不代表量产、完整标准符合性或新 UI 已交付。
- 证据层次：元模型与编译器回答“允许怎样定义”；命令与报告回答“事实是什么”；网页和终端回答“人能看见、能办理什么”；示例与测试回答“怎样检验”。设计目标与现状分列。路径相对仓库根；`F/` = `mes/factory/`，`W/` = `web/`，`A/` = `adapters/`。

### 纵向核查：一条工序怎样变成可验证的实绩

| 层次 | 可查实现与输出 | 审查判断 |
|---|---|---|
| 定义 | `metamodels/factory.scm` → `mes/workbench.sls` 的 `project-compile-json`；`W/workbench-model.js` 的 `engineeringIndex` | 图、树、表单引用同一对象；工序以所属路线限定，空间父级不能取代工艺归属 |
| 编译 | `F/model.sls` 的 `compile-factory`、`factory-ir` 与 `F/unit-compiler.sls` 的 `link-units` | 将已有工序链接到单元。仅被调用的行附加 `manufacturingUnit`，不是另生成一条路线；静态候选不是已派工 |
| 保存与发布 | `W/studio.ss` 的 `apply-edit!`、`mes/projects.sls`、`mes/governance.sls` 的 `qualify!`、`A/workflow.py` | 设计提案、项目草稿、验收通过、生产生效是不同事实；改变上下文不写草稿 |
| 运行 | `F/domain.sls` 的 `factory-transition`、`F/resources.sls`、`mes/engine.sls`、`mes/journal.sls` | 受信内核决定是否可办，提交后才有可发出的实际派工。恢复不重新执行物理动作 |
| 报告 | `F/operations-report.sls` 的 `operations-result`、`F/execution-report.sls` 的 `attach-execution`、`F/analysis.sls` 的 `factory-result` | `resource_actuals`、`material_actuals`、`measurements`、`decisions`、`proofs` 与业务单据各有来源；工单和单据不得互相伪造结论 |
| 展示 | `W/workbench-report.js` 的 `tasks`、`W/order-flow.js` 的 `dispatchOwner`、`W/fusion.js` 与 `W/workbench-model.js` 的 `evidence`、`matchesPrefix` | 领域报告可以生成提示，个人办理仍须重查终端。当前追溯的派工、轮次和重挂载恢复需补足，不能把展示选择存成业务状态 |

## 2. 用三种行业参考做不同的检查

| 参考 | 本次采用的判断方法 | 对产品的直接影响 |
|---|---|---|
| VDI 5600 Blatt 1 | 沿生产的预期、当前、历史检查计划、控制、评价和反馈；再逐项核对任务范围 | 用详细排程与控制核对计划与执行的分工；监控当下归执行，解释偏差归分析。标准任务不是导航目录 |
| ISA-95 / IEC 62264 | 检查第 3 层制造运营活动、四个业务域，以及需求、资源、能力、实绩之间的关系 | 同一工单有要求和实绩两面；生产、质量、库存、维护不是四个独立系统。岗位授权不由导航决定 |
| MESA-11 | 用经典 11 项功能检查遗漏和断点 | 尤其检查文控、劳动力、详细排序及绩效。它是历史功能模型，不是最新认证表，也不是 11 个菜单 |

**五个一级入口是 O2MES 的产品决定**。VDI 5600 Blatt 1 的任务范围包括详细排程与控制，以及设备、物料、人员管理等。按订单安排生产与用元模型、PPR、绑定和编译定义制造方法是不同工作。后者是本平台独立的制造工程职责，不据该目录断言标准完全不涉及工程数据，也不把所有工程设计都称作 ISA-95 第 3 层职责。ERP 经营计划与财务、PLM 原始设计、控制器实时闭环均有独立边界；O2MES 只处理已接入的制造定义、计划请求、现场指令与回执。

## 3. 业务能力台账

“已有”指明确限定的链存在；“部分”指标题所述目标只具部分基础；“未见”指在本次仓库范围未找到可核验链。下表保留工程、计划、执行、分析的继承对照；第五入口制造推演按同一能力编号另表核对。两表均为**目标使用方式**，不是现有页面清单。`—` 表示不设该环节的独立操作。优先次序见 06。

| ID · 能力/现状 | 制造工程：定义方法 | 生产计划：判断交付 | 制造执行：人员或系统动作 | 制造分析：核对结果 | 现有证据 → 仍需解决 |
|---|---|---|---|---|---|
| K01 项目与模型 · 已有 | 新建、派生、检查引用 | 选定制造定义版本 | 读取生效制品 | 回看当时模型 | `mes/projects.sls`、`F/model.sls`、`W/factory-start.js` → 空现场也能设计；复制不带事实 |
| K02 空间与物流 · 已有 | 图框、全厂坐标、设备、库位、通道 | 核对物流与位置约束 | 查看实际占用和搬运 | 追溯位置和移动事件 | `F/spatial.sls`、`F/transport.sls`、`W/layout-editor.js`、`W/space-studio.js` → 不混淆图框、物理墙、真实测绘与安全认证 |
| K03 产品与用料 · 已有 | MBOM、转移批、工序分配 | 展开子件，核对净需求 | 按明确时点耗用 | 定额、来源、实耗对照 | `F/demand.sls`、`W/coordination-model.js` → 分开自制子件和外购件；多路线显式选 |
| K04 工艺与控制 · 已有 | 顺序、分支、并行、拆并批、返工、开工策略 | 选适用路线，核对工序依赖 | 沿已锁定工艺推进 | 定义路径对实际访问 | `F/routing.sls`、`F/constraints.sls`、`W/composition.js`、`W/production-design.js` → 设计工序不能当作执行次数 |
| K05 设备与能力 · 已有 | 能力、精度、工装、技能及空间绑定 | 核对资源负荷与缺口 | 派工时核验实际可用性 | 解释匹配和实际分配 | `F/resources.sls`、`F/verification.sls`、`W/semantics.js` → 候选、绑定、实物、派工四者分开 |
| K06 人员与劳动管理 · 部分 | 班次规则、人员与资格要求 | 核对日历、例外与人员需求 | 在岗核验、缺勤、交接 | 实际参与者与资格依据 | `mes/calendar.sls`、`F/organization.sls`、`F/operations-report.sls` → 不是工资核算、完整工时考勤或人力优化 |
| K07 制造单元 · 已有 | 定义、部署、显式调用 | 核对调用段在制与绑定约束 | 准入、关联派工、出站 | 按执行号查批位、等待、复检 | `F/unit-compiler.sls`、`F/unit-runtime.sls`、`F/unit-history.sls`、`W/unit-studio.js` → 单件连续段，1–32 槽；不支持独立排程、嵌套、联合预占 |
| K08 资产与模板 · 已有 | 空间提取、定义共享、差异及采用 | — | 仅执行已发布的目标绑定 | 对照来源与本站修订 | `mes/space-library.sls`、`mes/unit-library.sls`、`W/unit-assets.js` → 同 Studio 项目间受控共享；不继承资格、实物或凭据 |
| K09 作业标准与文控 · 部分 | 标准、工位规则、指导版次 | — | 核对程序、按序确认步骤 | 查当时文本、步骤及确认人 | `metamodels/business.scm`、`F/standard-work.sls`、`F/mom/instructions.sls`、`W/standard-work.js` → 不是通用图文档案系统或外部 PLM |
| K10 业务应用与流程 · 已有 | 单据状态、规则、任务、页面块 | — | 按节点办理、交接、独立审批 | 查关联单据及原始凭据 | `F/documents.sls`、`F/workflow.sls`、`F/execution-report.sls`、`W/business-designer.js` → 单据不能创造实耗或检验放行 |
| K11 订单与工单 · 已有 | — | 接收需求、路线、交期与数量核对 | 准入、投放、挂起、受控变更 | 核对履约、差额与补产 | `F/mom/production.sls`、`W/order-flow.js`、`A/policy.py` → 区分需求、生产展开、批和派工；限制由策略决定 |
| K12 详细计划与排序 · 部分 | 提供工艺与资源约束 | 齐套、交期、批量、优先级，多方案试算 | 原调度按约束决定派工 | 比较同需求的交付和等待 | `F/demand.sls`、`F/resources.sls`、`W/experiment.js`、`mes/forecast.sls` → 缺统一计划表；无通用有限产能优化器，不许画可随意拖排的承诺计划 |
| K13 仿真与治理 · 已有 | 草稿、场景、差异、验收、受控发布 | 候选验证与释放提案 | 按发布窗口执行 | 追查审批、在制策略及生效回执 | `mes/workbench.sls`、`mes/governance.sls`、`mes/enterprise.sls`、`F/evolution.sls`、`W/releases.js` → 发布门槛按项目而异；不得把预演当发布 |
| K14 岗位与任务 · 部分 | 配置岗位应用和办理条件 | — | 按岗位找任务，终端复核可办性 | 查责任、阻塞和回执 | `W/workbench-report.js`、`W/fusion.js`、`A/station.py`、`A/policy.py` → 已有融合队列；需统一待办口径、跨视角返回和无权提示 |
| K15 派工与现场控制 · 已有 | 设备契约、释放及恢复策略 | 核对计划释放条件 | 接单、许可、实际启动、暂停、报工、核实、恢复 | 追查中断与重新派工 | `F/equipment.sls`、`F/recovery.sls`、`W/device-board.js`、`W/execution.js` → 许可不等于运动，报工不必然释放 |
| K16 数据采集与观测 · 部分 | 设备映射和采集契约 | — | 人工、设备回执、观测与影子比对 | 查原始依据和缺失观测 | `A/gateway.py`、`mes/engine.sls`、`mes/shadow/`、`W/shadow-report.js` → 软件示例不是全协议接入或实机验收，影子记录不作生产事件 |
| K17 库存与配送 · 已有 | 储位、线边交接、替代和退换规则 | 核对可用库存与到料风险 | 备料、送达、实耗、退料、盘点与复核 | 来源账及差异 | `F/inventory.sls`、`F/mom/warehouse.sls`、`F/operations-report.sls` → 不把备料/送达算作消耗 |
| K18 来料与质量 · 已有 | 样本、限值、量具、检验与返工要求 | 核对放行、检验资源等约束 | 来料实测和独立处置、过程检验、终检、更正、复检 | 分开读数、有效更正、处置与放行 | `F/inspection.sls`、`F/mom/quality.sls`、`F/mom/fulfillment.sls` → 不从合格数值推定审批 |
| K19 问题、SPC、CAPA · 已有 | 控制计划、处置与效果验证规则 | — | 调查、审批、执行、独立验证 | 控制信号与样本、措施效果 | `F/mom/quality-review.sls`、`F/mom/spc.sls`、`F/mom/capa.sls`、`W/assurance.js` → 固定限个体图规则；非全图种、自动建限或 Cpk 套件 |
| K20 谱系与召回 · 已有 | 身份、安装位、追溯规则 | — | 绑定、装拆、隔离、召回与审理 | 正反查来源批、单件、受影响对象 | `F/pieces.sls`、`F/lineage.sls`、`F/nonconformance.sls`、`W/case-board.js` → 缺逐件关联时停在批次 |
| K21 维修与计量 · 已有 | 预防维护、校准规则与证书 | 核对维护与校准窗口 | 报修、完修、验收，校准前后实测及批准 | 停机和失准影响范围 | `F/mom/maintenance.sls`、`F/mom/asset-assurance.sls`、`A/station.py` → 完修不自动验收，维修不能代替保养 |
| K22 闭环与企业交接 · 已有 | 定义准入、返工、接收、关单策略 | 核对影响交付的前提 | 复核、追加、实收、对账及对外转发 | 核对账实、关单与外部回执 | `F/mom/fulfillment.sls`、`A/fulfillment.py`、`A/relay.py`、`W/fulfillment.js` → 仅绑定闭环协议时有相应门槛；未接外部系统不显示确认 |
| K23 绩效与诊断 · 部分 | 定义评价口径 | 确定可比基准 | 看异常与当前影响 | 工单实绩、能力组累计等待、单资源占用、质量、计划偏差 | `F/analysis.sls` 的 `metrics`、`W/experiment.js`、`W/job-history.js` → 缺统一问题入口和口径说明；不能拿占用直接报 OEE、成本或因果 |
| K24 能源管理 · 未见 | 待定义计量边界与基线 | — | 待接入有效计量点 | 待建立分摊、单位与质量规则 | 未在当前 Factory 契约和核心报告查到端到端能源模型 → 不用设备时长推千瓦时，不显示零能耗 |
| K25 版本、审计与回放 · 已有 | 绑定制品与变更范围 | 引用相应版本与试算依据 | 提交、检查点、同契约恢复 | 按来源、发布窗口、事务取证 | `mes/journal.sls`、`F/manifest.sls`、`F/evolution.sls`、`W/workbench-model.js` → 不从当前草稿补历史，不建立旧契约解释器 |

**按本表 25 个审查项计**：18 项在所述范围已有实现；6 项部分具备（K06、K09、K12、K14、K16、K23）；1 项未见完整链（K24）。这是本项目自定粒度，不能换算成行业标准达标率。

### 第五入口：制造推演如何使用同一组能力

| 能力 | 推演中核对什么 | 边界 |
|---|---|---|
| K01–K10 | 工程候选或原制品下的路线、用料、设备、人员、单元、标准及业务规则 | 实验不改原定义，不能以当前草稿覆盖现场或历史版本 |
| K11–K13 | 计划版本、在制与已有承诺；固定 APS 工序要求，比较模拟偏差 | [现场分支](../../../mes/forecast.sls)已有两组场景摘要，不证明外部排程的逐工序约束已接通 |
| K14–K22 | 在隔离环境推演岗位输入、资源争用、质量与物流等待、履约影响 | [虚拟执行](../../../mes/factory/execution-sim.sls)不代替真实办理；输入未提供则标注缺口 |
| K23–K25 | 核对基准、假设、预期影响和结果来源；保留返回点 | 不把推演输出混入现场绩效或当成放行依据；历史分支能力待验证 |

**优先顺序与责任**：第一优先是 K14、K25 的任务真实性与证据连续性，由岗位、工程和平台共同验收；第二优先是 K01–13 中的规划入口、K15–22 的原生操作接回及 K23 的问题分析，由工程师、计划和相应岗位按 [02](02-roles.md) 走查。既有业务行为不丢失是切换前提。第三优先是文控、劳动管理、能源等新增业务深度，须先确认数据源及责任，见 [06](06-roadmap.md)。

## 4. 行业逐项反查

以下编号用于检查覆盖，不作为导航、功能得分或符合性声明。每项均可沿 K 编号回查代码和限制；多个编号不表示覆盖更全面。

### VDI 5600 Blatt 1:2016-10，任务视角

| 任务 | 对应能力 | 设计检查点 |
|---|---|---|
| V01 订单管理 | K11、K22 | 计划接收与已投放是否分开？ |
| V02 详细计划与精细控制 | K12、K13、K15 | 能否区分试算、承诺、实际派工？ |
| V03 生产资源管理 | K02、K05、K07、K21 | 设备空闲时，是否仍可能因批位、校准或班次受阻？ |
| V04 物料管理 | K03、K17、K22 | 能否查到批、交接、实耗和退回？ |
| V05 人员管理 | K06、K14 | 是否把角色、人员、资源和资格分开？ |
| V06 数据采集 | K15、K16、K25 | 是否知道数据来自设备、人员、仿真还是观测？ |
| V07 绩效分析 | K12、K23 | 是否区分派工次数、批次、按能力组累计的批·毫秒和设备占用毫秒？ |
| V08 质量管理 | K18、K19、K20、K21 | 规格、控制限、处置依据是否可分辨？ |
| V09 信息管理 | K08、K09、K10、K25 | 岗位看到的是当时版本吗？ |
| V10 能源管理 | K24 | 是否有独立计量证据？当前未见，列缺口 |

### ISA-95 Part 3：四类运营 × 八类活动

单元格为实现或切入点。`△` 表示仅有局部基础，不能推断出全域计划、调度或绩效产品。四个运营领域与五个专业入口是不同维度，不一一对应；表格按产品语义映射，不是标准原表。

| 活动 | 生产 | 质量 | 库存 | 维护 |
|---|---|---|---|---|
| 定义管理 | K03–04、K07 | K18–19 | K02、K17 | K21 |
| 资源管理 | K05–07 | K06、K21 | K02、K06、K17 | K05–06、K21 |
| 详细调度 | K11–12 △ | K18 △ | K17 △ | K21 △ |
| 派发 | K14–15 | K14、K18 | K14、K17 △ | K14、K21 △ |
| 执行管理 | K04、K15 | K18–19 | K17、K22 | K21 |
| 数据采集 | K16 | K18 | K17 | K16、K21 |
| 跟踪 | K20、K25 | K18–20 | K17、K20 | K21、K25 |
| 绩效分析 | K23 △ | K19、K23 △ | K22–23 △ | K21、K23 △ |

对象核对：工作方法引用路线和规则；工单携带需求与版本；能力要求分别引用设备、实物资产、人员、物料。实际使用取工单实绩和事件。`asset` 不天然等于带序列号的实物；`recipe`、`unit-instance`、`job` 也不与外部标准对象作一对一等号。

### MESA-11：经典 MES 功能检查

| 功能（本文排序） | 对应能力 | 补漏或限制 |
|---|---|---|
| M01 资源分配与状态 Resource Allocation and Status | K05–07、K15 | 绑定不代表占有；实际资源另查 |
| M02 作业与详细排序 Operations / Detail Scheduling | K11–13 | 已有约束驱动派工和试算，缺全面排程优化 |
| M03 生产作业派发 Dispatching Production Units | K11、K14–15 | 指向生产工作派发，不等同于必须创建 O2MES 制造单元 |
| M04 文档控制 Document Control | K09–10、K13、K25 | 有受控指导书与版本，不是完整 DMS |
| M05 数据采集 Data Collection / Acquisition | K16、K18 | 区分指令、回执、实测和缺测 |
| M06 劳动力管理 Labor Management | K06、K14 | 资格与执行记录不等于计薪工时 |
| M07 质量管理 Quality Management | K18–20 | 量测、更正和处置分别留证 |
| M08 过程管理 Process Management | K04、K07、K10、K15 | 工艺、业务单据、协调约束语义互不取代 |
| M09 维护管理 Maintenance Management | K21 | 故障、保养与独立验收区分 |
| M10 产品跟踪与谱系 Product Tracking and Genealogy | K03、K17、K20、K22 | 追溯精度由原始证据决定 |
| M11 绩效分析 Performance Analysis | K23、K25 | 可查原始值，受控比较与复算是首期重点 |

## 5. 参考资料及可信度

- **VDI**：[Blatt 1 介绍](https://www.vdi.de/mitgliedschaft/vdi-richtlinien/details/vdi-5600-blatt-1-fertigungsmanagementsysteme-manufacturing-execution-systems-mes)、[目录](https://www.vdi.de/fileadmin/pages/vdi_de/redakteure/richtlinien/inhaltsverzeichnisse/2436698.pdf)、[DIN Media 版次](https://www.dinmedia.de/de/technische-regel/vdi-5600-blatt-1/251310997)。任务范围含能源；时间维度与过程循环用于检查覆盖，不把反馈循环截断为单向三步。
- **ISA / IEC**：[ISA-95.00.03 预览](https://www.isa.org/documents/d/isa-public/isa-95-00-03-preview)、[IEC 62264-3:2016 摘要](https://webstore.iec.ch/en/publication/33511)、[OPC Foundation 通用对象模型](https://reference.opcfoundation.org/specs/OPC-10030/1)、[Job Control §4.1](https://reference.opcfoundation.org/specs/OPC-10031-4/4.1)。伴随规范用于对象分离参考，不宣称已做 OPC UA 互操作认证。
- **MESA**：[MESA International White Paper #02 目录](https://www.pathlms.com/mesa/courses/24230)、[经典功能图二手复核，Rockwell/Plex，第 3 页](https://www.rockwellautomation.com/content/dam/plex/documents/pdf/mes/WhatIsMES_Feb2025.pdf#page=3)、[MESA 后续智能制造模型说明](https://members.mesa.org/news/Details/press-release-mesa-announces-development-of-smart-manufacturing-model-55265)。采用经典范围，排序与中文释义为本项目整理。
- 本轮通过公开检索摘要、可索引目录与预览交叉核对；部分官网直取受网络代理阻断，未审读付费标准全文或 MESA 白皮书全文。此处只给产品设计映射，不作逐条合规、版本等同或认证承诺。
