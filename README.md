# O2MES 0.5.0 · MOM/MES Using Model-Driven Engineering

O2MES 用同一份制造模型驱动设计、仿真、执行和历史回放。Studio 定义工艺、规则与岗位应用，Runtime 跟踪制造对象、设备和物料，Operations 根据模型生成任务。Chez Scheme / Swish 执行受信制造动作，SQLite 保存命令、事件和发布依据。用户模型是可检查的领域数据，不执行用户脚本。

## 启动和试跑

```sh
make bootstrap
make bootstrap-web
make studio
```

打开 [Studio](http://127.0.0.1:7311/?project=factory&product=studio)、[Runtime](http://127.0.0.1:7311/?project=factory&product=runtime) 或 [Operations](http://127.0.0.1:7311/?project=factory&product=operations)。默认数据目录是 `.runtime/studio`。开发期只支持当前格式；已有旧开发库时请指定空目录，例如 `make studio STUDIO_DATA=.runtime/studio-clean`，不要改写旧日志。

- [精密传动组件工厂](http://127.0.0.1:7311/?project=factory)：运行 S01，观察 100 套组件从订单下达到入库；选择 [O01](examples/factory/O01.scm)，核对盘差、维修验收、工单 MO-OP 的实际设备、人员证书和法兰孔径实测。
- [电子装配工厂](http://127.0.0.1:7311/?project=smt)：E01 生产 12 台控制器，E11 按卷料追溯和隔离。E02 将两颗芯片的到料时刻提前到起点，同样交付 10 台，仿真耗时从 1,225 秒降至 850 秒，提前 **6 分 15 秒**。
- 两个参考项目共用[工厂元模型](metamodels/factory.scm)，分别包含 [25 个精密场景和 13 个电子场景](examples/catalog.json)。用「新建项目 → 复制已有项目」复用已保存模型和验收要求，或[从路线建厂](GUIDE.md#试跑一个班次)。生产流水和仿真历史不随复制转移。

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
| `make test-mat` | [内核回归与 38 组现场命令 / 仿真对照](scripts/verify-mat.py) |
| `make test-apps`、`make test-standards`、`make test-business` | 业务应用、标准作业、DSL、制造实绩及鉴权 |
| `make test-network` | [执行一致性](tests/execution_consistency.py)：跨版设备绑定、独立释放、旧工单取证、短结、补产与 ERP 历史快照，以及项目接口回归 |
| `make test-web` | [导向销工单](tests/work-order.mjs)、[岗位交接](tests/products.mjs)、[制造空间](tests/space.mjs)、[设备孪生与原速观察](tests/twins.mjs) |
| `make test-platform` | [P15–P26](scripts/verify-platform.py)：检查点、版本、验收、业务应用、网关、备份恢复及预测 |
| `make test-pilot` | [SMT 演练](tests/pilot_stability.py)：工单、岗位、ERP 对账与在制恢复 |
| `make test-all` | MAT、CLI、网络、Web 及平台验收 |

[影子 MES](GUIDE.md#影子-mes)可用[已发布模型预演](http://127.0.0.1:7311/?project=factory&shadow=preview)，也可对照晶圆、机加工和工业点位观测。参见[逐件证据和共享搬运](examples/factory/transfer-cell.scm)、[跨工单组批、选做与期初接管](examples/factory/coating.scm)。

独立的 Docker 演练需要相应的模拟器、镜像和工业协议环境：`make test-machining` 驱动 [SimFactory 机加工](tests/machining-cell.mjs)，`make demo-fastory-industrial` 对照 [FASTory 柔性装配](tests/fastory.mjs)的正常与故障轮；`make demo-industrial-line` 演练[六台 CNC、三台 AGV 和自动立库](tests/industrial-line.mjs)，`make demo-industrial-plc` 增加 [Awlsim 软 PLC](scripts/build-plc.sh) 的断电恢复和在制核实。

这些演练验证 MES 软件接口及软件模拟端，不等于物理产线验收。受控生产使用独立目录、[显式首发](scripts/commission.py)、[岗位网关](adapters/gateway.py)和[停写备份恢复](scripts/studio_backup.py)。
