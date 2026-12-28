# O2MES 0.5.0 · MOM/MES Using Model-Driven Engineering

O2MES 让工程师用模型构建不同工厂的 MES。同一份制造定义贯穿设计、仿真、执行与历史查证，分析结果为下一版设计提供依据。参见[整体目标与决策](docs/decisions/README.md#从整体目标判断局部方案)、[当前阶段](PROJECT-STATUS.md)。

以下介绍**现有实现**，不是 2.0 的产品或部署划分。Studio 定义工艺、规则与岗位应用，Runtime 跟踪制造对象、设备和物料，Operations 呈现岗位工作。Chez Scheme / Swish 执行受信制造动作，SQLite 保存命令、事件和发布依据。用户模型是可检查的领域数据，不执行用户脚本。

工厂 Studio 开发环境采用[五工作区入口与走查路径](docs/studio-workspaces.md)，可在[生产计划](docs/studio-planning.md)中建单、核对外部排程、保存候选、接收 APS 文件和隔离验证履约；不向现场释放工单。见[四厂合成报文、工艺基线与验收判据](cases/aps/README.md)。

## 启动和试跑

```sh
make bootstrap
make bootstrap-web
make studio
```

**制造语言服务**：[工程引用、规则、差异与整组变更](docs/factory-blueprints/engineering-language.md)。可离线核对引用与工序 IR；开发 Studio 制造工程检查器支持引用和源码定位、调整工艺、确认、整组撤销和按关联发布窗口查派工。后端支持同基线合并与规则集版次核对，保存草稿不等于制品启用。

**实测选配**：参见[试制契约与验证](docs/factory-blueprints/fit-v1.md)。支持单件首站按指定来源组合核验，不是自动配组。

**原生制造单元**：全部工厂统一使用 Factory v28、编译器 35、规则 29、运行时 34。[路线检验许可、来源与替代批准](docs/inspection-sources.md)说明普通主附检、批次规范及实测依据的区别。另见[实测选配与固定产出](docs/factory-blueprints/selection-and-yield.md)、[齿轮传动、委外交接与线束全检](docs/factory-blueprints/engineering-relations.md)。进入[里达模型工作台](http://127.0.0.1:7311/?project=lydia&product=studio) →「制造单元设计器」，把合装、调灯和末检组合为一个可追溯执行单元，无需手写 DSL。[界面操作与验收图](docs/ui-workflow/unit-studio/README.md) · [模型与执行契约](docs/manufacturing-units.md)。单元准入与在制上限由内核执行，原有工序、实耗、返工审批和入库仍独立取证。

**融合工作台与工程资产**：[制造运营 · 944 ms](http://127.0.0.1:7311/?project=lydia&panel=roles&role=planner&through=944) 可联看返工任务、实际派工、量测和凭据。[单元资产](http://127.0.0.1:7311/?project=lydia&panel=assets) 支持按来源项目、系列、版本查看和比较，显式绑定本站工艺与设备，或组合纯空间模板。参见[跨项目复用与升级](docs/ui-workflow/unit-assets/README.md)。

**整车工程走查**：首次运行 `make studio`，打开 [沈阳里达厂区教学仿真](http://127.0.0.1:7311/?project=lydia&product=studio)。从车间、产线、工位反查工序；在「制造推演」选择试制时点 943 ms，再用计划员视角和履历核对返工与复检。参见[场景与数据边界](docs/automotive-lydia.md)和[工程对象契约](docs/model-driven-workbench.md)。这是教学模型，不含厂方内部工程数据。

**制造组合设计器**：在[工程工作台](http://127.0.0.1:7311/?project=lydia&product=studio)选「整车合装」→「制造组合设计器」。从组件库拖入工作站、双工位线或复用已有资源，配置条件转移、分批汇合及限次返工。先编译预演，再保存组合草稿，不直接发布。[复现新设备派工、查看截图与验收](docs/ui-workflow/composition/README.md)。

**复合制造单元与三维装配**：用新目录 `make studio STUDIO_DATA=.runtime/studio-v28-cells`，进入[里达制造空间](http://127.0.0.1:7311/?project=lydia&view=layout) →「多级空间设计」。选择「总装车间」可提取连续加工和末检要求；切换「三维装配」可调整设备包络、绑定模型，预演后按事件或毫秒查看动作。[试用步骤与隔离验证](docs/ui-workflow/cells/README.md) · [Three.js 独立对照](experiments/viewport/README.md)。

**产品、工艺与资源协同**：在[里达工作台](http://127.0.0.1:7311/?project=lydia&product=studio)选择「整车合装」→「用料与资源」，按工序分配单位用量，核对设备、技能、线边配送和预演实耗。空间模板可选附带单工序或连续工艺段，复用时显式映射目标工序、物料、技能与交接点。[协同设计与复用验收](docs/ui-workflow/coordination/README.md)。

**多级空间与工程资产库**：在新目录运行 `make studio STUDIO_DATA=.runtime/studio-v28-space`，到[里达制造空间](http://127.0.0.1:7311/?project=lydia&view=layout)点「多级空间设计」。从空车间开始，拖入产线、工位及设备，预演后一次保存。重新进入已存层级，点「当前层存为模板」创建版本，默认仅本项目可见。[从建线、跨项目复用到新设备派工](docs/ui-workflow/space-studio/README.md)。

**空间建模**：首次使用新目录 `make studio STUDIO_DATA=.runtime/studio-v28-layout`，打开[里达平面布局](http://127.0.0.1:7311/?project=lydia&view=layout)。也可在模型工作台选中设备或工序后点「制造空间布局」。按住 Shift 点选或框选，查看轮廓净距、对齐或等距分布，再切换「工艺关联」或「三维预览」。拖动有效即保存草稿，不会发布。详见[操作与验收](docs/ui-workflow/layout/README.md)及[图形架构决策](docs/visual-modeling-architecture.md)。

打开 [Studio](http://127.0.0.1:7311/?project=factory&product=studio)、[Runtime](http://127.0.0.1:7311/?project=factory&product=runtime) 或 [Operations](http://127.0.0.1:7311/?project=factory&product=operations)。开发模式默认数据目录是 `.runtime/studio-v28-c35`。不要复用 `.runtime/studio-v28-c34` 等旧目录。仅支持当前执行契约，不读取或迁移上版日志。若指定 `STUDIO_DATA`，首次使用请选空目录。

- [精密传动组件工厂](http://127.0.0.1:7311/?project=factory)：运行 S01，观察 100 套组件从订单下达到入库；选择 [O01](examples/factory/O01.scm)，核对盘差、维修验收、工单 MO-OP 的实际设备、人员证书和法兰孔径实测。
- [制造闭环](http://127.0.0.1:7311/?project=closed-loop)：[来料检验、工单准入、工序实耗、返工追加、实点入库与对账](docs/closed-loop.md)，从空账生产 2 件阀套并核清全部来源数量。
- [制造运营保障](http://127.0.0.1:7311/?project=assurance)：[质量审理、CAPA/SPC、预防维护、计量、受控指导及多厂标准](docs/manufacturing-assurance.md)，在制造闭环上复用同一执行内核。
- [电子装配工厂](http://127.0.0.1:7311/?project=smt)：E01 生产 12 台控制器，E11 按卷料追溯和隔离。E02 将两颗芯片的到料时刻提前到起点，同样交付 10 台，仿真耗时从 1,225 秒降至 850 秒，提前 **6 分 15 秒**。
- 五个参考工厂共用[工厂元模型](metamodels/factory.scm)，包含 [25 个精密场景、1 个制造闭环场景、1 个制造保障场景、13 个电子场景和 1 个整车场景](examples/catalog.json)。用「新建项目 → 复制已有项目」复用已保存模型和验收要求，或[从路线建厂](GUIDE.md#试跑一个班次)。生产流水和仿真历史不随复制转移。

[安装与使用](GUIDE.md) · [项目包与项目接口](GUIDE.md#数据和端口) · [运行 Swish MAT](GUIDE.md#用-swish-mat-验证制造语义)

## 设计制造业务

制造单据在工厂内用 `business-app` 定义，通过 `app-step` 办理。状态、岗位、输入、规则和页面随工厂一起编译、试制和发布。单据可以引用原始制造实绩，不能代替投料、设备回执、质量放行或入库。

在 Studio 导入下表中的模型及场景，打开「岗位与应用 → 制造业务应用设计器」。也可以直接运行 `./bin/mes factory examples/business/variance.scm examples/business/variance-trial.scm`。

| 业务 | 模型与场景 | 重点核对 |
|---|---|---|
| [常州 · 随工资料交接](docs/business-apps.md) | [模型](examples/business/dossier.scm) / [场景](examples/business/dossier-trial.scm) | [对象、状态图、岗位与页面](docs/business-designer.png)，退回补记、质量结案和独立归档 |
| [深圳 · 实耗核对](docs/business-apps.md#深圳按来源批核对实际消耗) | [模型](examples/business/usage.scm) / [场景](examples/business/usage-trial.scm) | [按来源批核对](docs/usage-reconciliation.png)，分次实耗不能用备料或扫码替代 |
| [深圳 · 油料差异调查](docs/business-apps.md#深圳从油料核对单到差异调查) | [模型](examples/business/variance.scm) / [场景](examples/business/variance-trial.scm) | [跨单据规则](docs/variance-rules.png)、[退回与复点](docs/variance-history.png)、真实入库后办结 |

[制造业务 DSL](docs/business-dsl.md) 和[标准制造业务库](docs/standard-work.md)区分工位事务、跨请求流程和受控协议：

- [法兰作业应用](examples/business/flange.scm)与[抽检失败升级全检](examples/business/escalation.scm)；[可视化组合制造动作](docs/standard-work.md#组合本站动作)和[多动作分支](docs/standard-work.md#一次设计并试制多个分支)。
- [苏州](examples/business/suzhou.scm)、[深圳](examples/business/shenzhen.scm)复用同一标准，独立完成[逐工序验证与分批升级](docs/standard-work.md#两厂分批升级)。
- [宁波异常复核与点交](examples/business/transfer.scm) / [场景](examples/business/transfer-trial.scm)；[无锡配送、退换批与首件复检](examples/business/kitting.scm) / [场景](examples/business/kitting-trial.scm)。
- [常州成品三岗审理](docs/standard-work.md#常州成品不合格品审理)：[模型](examples/business/review.scm) / [场景](examples/business/review-trial.scm) / [设计器](docs/case-designer.png)。实际换件、复检、限幅让步和报废补产分别留痕。

## 验证与演练

| 命令 | 范围 |
|---|---|
| `make test-mat` | [内核回归与 40 组现场命令 / 仿真对照](scripts/verify-mat.py) |
| `make test-unit-assets` | 单元定义提取、跨项目组合、升版锁版、草稿冲突、层级选择与工作台凭据联动 |
| `make test-unit-studio` | 原生单元可视化建模、CLI 等价性、批位等待、时点履历、冲突与归档只读 |
| `make test-cells` | 复合单元跨项目映射、内部物流、返工与量具约束、三维装配和预演 |
| `make test-p0` | [来料至入库对账闭环](docs/closed-loop.md)，原生回放、岗位鉴权、网关重启与本机 ERP 回执 |
| `make test-assurance` | [制造运营保障标准](docs/manufacturing-assurance.md)，质量处置、CAPA/SPC、保养计量、工程发布及多厂采用 |
| `make test-apps`、`make test-standards`、`make test-business` | 业务应用、标准作业、DSL、制造实绩及鉴权 |
| `make test-network` | [执行一致性](tests/execution_consistency.py)：跨版设备绑定、独立释放、旧工单取证、短结、补产与 ERP 历史快照，以及项目接口回归 |
| `make test-web` | [导向销工单](tests/work-order.mjs)、[岗位交接](tests/products.mjs)、[制造空间](tests/space.mjs)、[设备孪生与原速观察](tests/twins.mjs) |
| `make test-platform` | [P15–P26](scripts/verify-platform.py)：检查点、版本、验收、业务应用、网关、备份恢复及预测 |
| `make test-pilot` | [SMT 演练](tests/pilot_stability.py)：工单、岗位、ERP 对账与在制恢复 |
| `make test-all` | MAT、CLI、网络、Web 及平台验收 |

[影子 MES](GUIDE.md#影子-mes)可用[已发布模型预演](http://127.0.0.1:7311/?project=factory&shadow=preview)，也可对照晶圆、机加工和工业点位观测。参见[逐件证据和共享搬运](examples/factory/transfer-cell.scm)、[跨工单组批、选做与期初接管](examples/factory/coating.scm)。

独立的 Docker 演练需要相应的模拟器、镜像和工业协议环境：`make test-machining` 驱动 [SimFactory 机加工](tests/machining-cell.mjs)，`make demo-fastory-industrial` 对照 [FASTory 柔性装配](tests/fastory.mjs)的正常与故障轮；`make demo-industrial-line` 演练[六台 CNC、三台 AGV 和自动立库](tests/industrial-line.mjs)，`make demo-industrial-plc` 增加 [Awlsim 软 PLC](scripts/build-plc.sh) 的断电恢复和在制核实。

这些演练验证 MES 软件接口及软件模拟端，不等于物理产线验收。受控生产使用独立目录、[显式首发](scripts/commission.py)、[岗位网关](adapters/gateway.py)和[停写备份恢复](scripts/studio_backup.py)。
