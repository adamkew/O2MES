# O2MES · Studio、Runtime 和 Operations

[制造业务应用设计器 · 业务对象、状态图、岗位、页面与全应用试制](docs/business-apps.md) · [常州交接单模型](examples/business/dossier.scm) / [场景](examples/business/dossier-trial.scm) · [设计器截图](docs/business-designer.png) · `make test-apps`

[跨单据规则、分岗位填写与可视化场景编排](docs/business-apps.md#深圳从油料核对单到差异调查) · [油料差异调查](examples/business/variance.scm) / [试制场景](examples/business/variance-trial.scm) · [规则配置](docs/variance-rules.png) / [退回与复点](docs/variance-history.png)

[深圳 · 逐批实际用料核对与独立签收](docs/business-apps.md#深圳按来源批核对实际消耗) · [应用模型](examples/business/usage.scm) / [试制场景](examples/business/usage-trial.scm) · [核对结果](docs/usage-reconciliation.png)

[标准制造业务库与作业设计器](docs/standard-work.md) · [苏州轴套车间](examples/business/suzhou.scm) · [深圳轴套单元](examples/business/shenzhen.scm) · `make test-standards`

[常州衬套 · 三岗审理、返工复检、限幅让步及报废补产](docs/standard-work.md#常州成品不合格品审理) · [模型](examples/business/review.scm) / [试制场景](examples/business/review-trial.scm) · [可视化审理应用](docs/case-designer.png)

[无锡阀套 · 配送、退换批与首件复检](examples/business/kitting.scm) / [试制场景](examples/business/kitting-trial.scm) · [同一工位的多动作与条件分支](docs/standard-work.md#一次设计并试制多个分支)

[可视化组合制造动作](docs/standard-work.md#组合本站动作) · [两厂分批升级](docs/standard-work.md#两厂分批升级) · [宁波阀芯异常复核与点交](examples/business/transfer.scm) / [试制场景](examples/business/transfer-trial.scm)

[可执行制造业务 DSL](docs/business-dsl.md) · [法兰作业应用](examples/business/flange.scm) · [抽检失败升级全检](examples/business/escalation.scm) · `make test-business`

[Studio 建模与发布](http://127.0.0.1:7311/?project=factory&product=studio) · [Runtime 执行监控](http://127.0.0.1:7311/?project=factory&product=runtime) · [Operations 运营工作空间](http://127.0.0.1:7311/?project=factory&product=operations)

[FASTory 机器人柔性装配](docs/fastory.md)通过 Swish Industrial 的 MQTT、OPC UA 和 Modbus TCP 驱动 Docker 中的原版模拟器。运行 `make demo-fastory-industrial` 比较三张工单共 9 件的正常轮与故障轮，查看[三机并行](http://127.0.0.1:7395/#peak)、[工位阻塞](http://127.0.0.1:7395/#block)、[网关断线](http://127.0.0.1:7395/#lost)、[重连接管明细](http://127.0.0.1:7395/#field)和[逐件履历](http://127.0.0.1:7395/#trace)。`make test-fastory-industrial` 在验收后退出。原有标准输入输出模式仍可用 `make demo-fastory` 启动。

[软 PLC 与在制核实](docs/industrial-line.md#软-plc-与在制核实)使用独立的 Awlsim 容器执行 S7 程序。`make demo-industrial-plc` 运行存储损坏、保持文件丢失、现场核实和整单恢复，可[打开本机软 PLC 回放](http://127.0.0.1:7389/#plc)。

[六台 CNC、三台 AGV 和自动立库](docs/industrial-line.md)通过 Swish Industrial 的 MQTT、OPC UA、Modbus TCP 连接 Docker 虚拟工厂。用 `make demo-industrial-line` 运行三张工单共 12 件，演练自动拆批、并行加工、带载阻塞、机床停机和单件返工。可[查看三次断电、容器重建和离线完工接管](http://127.0.0.1:7386/#incidents)、[逐件追溯](http://127.0.0.1:7386/#rework-trace)或在 Operations 继续下单。`make test-industrial-line` 仅保留离线证据。

[Docker 机加工整单演练](docs/machining-cell.md)用 `make test-machining` 从新项目跑到成品入库。O2MES 创建工单并派工，SimFactory 执行数控加工、去毛刺和内窥检测，现场按实际回执报工和复核。

[导向销整单演练](docs/work-order.md)从 Studio 工艺变更开始，经过回归验收和 R2 发布，在 Runtime 核对派工，再由 Operations 分岗位接单、报工、检验和入库。

[UX0–UX9 浏览器验收和 17 项改动](docs/ux.md)覆盖两家参考工厂的操作回执、演练隔离、工单交接、追溯和三维回放。

[三产品使用指南](docs/products.md)介绍如何从同一份工厂模型出发，在八个岗位间交接工单，并用发布号、模型摘要与事件序号核对结果。

[三维工厂、生产回放与方案对比](docs/space.md) · [精密传动组件](http://127.0.0.1:7311/?project=factory&view=scene) · [电子装配](http://127.0.0.1:7311/?project=smt&view=scene)

[设备孪生与三级精度](docs/twins.md) · 原速观察 [车床卡盘](http://127.0.0.1:7311/?project=factory&view=scene&machine=CNC-1)、[扭矩试验台](http://127.0.0.1:7311/?project=factory&view=scene&machine=TEST-1) 和 [贴片机](http://127.0.0.1:7311/?project=smt&view=scene&machine=PNP-1)。这些链接定位到当前草稿的开工时刻，不保存仿真或提交生产指令。

[影子 MES 制造模型验证工作台](docs/shadow.md)支持实时旁路、模型对照、偏差诊断、历史重放和假设推演。运行 `make studio` 后可直接[用发布模型预演](http://127.0.0.1:7311/?project=factory&shadow=preview)，也能接入晶圆、FASTory、机加工和工业点位观测。用[板件加工样例](examples/factory/transfer-cell.scm)查看设备释放、逐件证据和共享搬运。另见[跨工单组批、选做与期初在制接管](docs/shadow.md#工艺声明和执行命令)的钣金喷涂示例。

[制造运营模块、状态机与操作](docs/mom.md) · Operations 按生产、质量、库存和维护划分岗位工作空间。Studio 的「制造运营」可核对仿真结果。

[SMT 首条线旁路试点与数据准备](docs/smt-pilot.md) · `make test-pilot` 在本机临时库复跑工单、岗位、ERP 对账与在制恢复。

[法兰工单与 Studio 工艺试改](docs/mde-production.md) · [工单、投料与停机核销](docs/factory-transactions.md) · [生产首发与恢复](docs/production.md)

O2MES 是基于模型驱动工程的制造运营与执行平台（MOM/MES Using Model-Driven Engineering）。Studio 定义工厂、工艺、业务动作、规则和岗位应用，Runtime 用同一套制造语义运行现场执行与离散事件仿真，Operations 从模型生成作业表单，并用已提交的事件追溯实绩。

[P1–P26 符合性审查和复验方法](docs/conformance.md) · [从工艺路线建立试制工厂](docs/projects.md#从工艺路线建立试制工厂) · [车间、工位与库位](docs/isa95.md#制造空间与现场实绩)

[平台 P15–P26 与跨工厂验收](docs/platform.md) · [电子产品 SMT 与整机装配工厂](docs/smt.md) · [岗位网关](docs/gateway.md) · [备份恢复](docs/checkpoint.md) · [在线推演](docs/forecast.md)

[安装与使用](GUIDE.md) · [多项目操作与验证](docs/projects.md) · [建模、实验与发布（P1–P6）](docs/mdse.md) · [参考工厂和 20 个场景（P7–P14）](docs/factory.md) · [法兰钻孔的语义与验证](docs/semantics.md)

[精密工厂的执行、质量、单件谱系与恢复决策](docs/execution.md) · [对照 ISA-95 的三层缺口与验收](docs/isa95.md) · [`$mes-mdse` 建模 Skill](skills/mes-mdse/SKILL.md) · [运行 Swish MAT 测试](GUIDE.md#用-swish-mat-验证制造语义)

初次安装运行 `make bootstrap`、`make bootstrap-web`，之后运行 `make studio`。打开[本机工作台](http://127.0.0.1:7311/)选择项目，或直接打开[精密传动组件工厂](http://127.0.0.1:7311/?project=factory)。在工艺图中选择 S01 并点击「运行仿真」，观察 100 套组件从订单下达到成品入库的全过程。

打开[电子工厂](http://127.0.0.1:7311/?project=smt)，用 E01 查看 12 台控制器的生产过程，E11 查看卷料追溯和隔离。“应用设计”可定义项目独立表单。需要关联实际工单、制造实绩与发布窗口时，使用 Studio「岗位与应用 → 制造业务应用设计器」。运行 `make test-platform` 复验 P15 至 P26。

想看仿真如何帮助决策，选「仿真分析 → E02 → 对比场景」。把两颗芯片的到料时间提前到起点，同样交付 10 台，仿真交付时间缩短 6 分 25 秒。参阅[场景对照和关键时刻](docs/projects.md#用仿真验证一个生产决定)。

两座工厂共用 [工厂元模型](metamodels/factory.scm)，各自只维护一份权威模型。查看[精密工厂](examples/factory/precision.scm)的 [O01](examples/factory/O01.scm)，在「制造运营」核对盘差、维修验收、作业 MO-OP 的实际设备、人员证书与法兰孔径实测。电子工厂的[模型](examples/smt/electronics.scm)使用相同的解释器。两厂的验收条件见[场景目录](examples/catalog.json)。

开发期只维护当前元模型，不迁移未发布版本的开发库。`make studio` 默认使用 `.runtime/studio`。精密、SMT 和带设备回执的产线共用同一份工厂元模型。受控生产使用独立目录、显式首发和岗位认证，须保存投产后的发布、事件与回执。

![S01 在 06:40:00 已入库 10 套，在制 14 批，4 台设备正在加工](docs/space-factory.png)
