# O2MES · 基于 MDSE 的制造执行系统开发与运行平台

同一份工艺模型可以接收现场回执，也可以在虚拟时钟上跑完一个班次。两种模式都调用 [submit!](mes/engine.sls)。路线项目使用 [transition](mes/domain.sls)，工厂项目使用 [factory-transition](mes/factory/domain.sls)。同一项目内的工艺顺序、资源容量、排队、完工和返工规则只在领域层实现一次。

路线项目的每张工单代表一个独立流转单元，工厂项目的订单可展开为多张工单和多个转移批。支持多路线、共享产能、条件分支、人工复核、限次返工和报废。内核依赖 Chez Scheme、Swish 及其内嵌的 SQLite。工作台采用 Goeteia、AntV X6 和 Apache ECharts。外部验收、可选岗位网关和备份工具使用 Python。

## 选择产品和项目

打开[Studio](http://127.0.0.1:7311/?product=studio)建模、实验和发布，在[Runtime](http://127.0.0.1:7311/?product=runtime)查看已发布版本的执行证据，在[Operations](http://127.0.0.1:7311/?product=operations)选择制造运营领域和岗位。三个入口共享同一项目的模型、执行内核和现场日志。参见[跨产品岗位交接验收](tests/products.mjs)。

## 跑通一座精密加工与装配参考工厂

安装后运行 `make studio`，从首页点“打开工艺图”进入[精密传动组件工厂](http://127.0.0.1:7311/?project=factory)。S01 从一张订单生成 4 张工单和 51 个转移批，三条零件路线齐套后完成 100 套总装、检测、包装和入库。切换 S03 可以查看少一件轴套时的等待现场，切换 S18 可按原料批号查召回范围。

[场景目录](examples/catalog.json)给出精密工厂 25 个场景和电子工厂 13 个场景的验收条件。工厂和下文的单路线项目分别绑定自己的模型与日志。

## 核对生产、质量、库存和维护

下文的 `make studio` 默认运行本机设计与演练环境。生产使用[受控实例](mes/production.sls)和[岗位终端](adapters/station.py)，按现场身份执行。

在[精密传动组件工厂](http://127.0.0.1:7311/?project=factory)选择 O01，打开「制造运营」，按[工单实绩](mes/factory/operations-report.sls)追踪 MO-OP。CLI 运行 `./bin/mes factory examples/factory/precision.scm examples/factory/O01.scm`。场景只提供输入，工艺、证书、量具和限值都取自同一份工厂模型。

### 设备扩容与现场恢复

工厂的 `runs[].state` 是命令状态，`phase` 是现场显示阶段，`device_controlled` 表示本次派工是否采用设备回执。共用机器上的普通报工作业不必等待控制器排队。受控派工收到 `begin-work` 后只获许可：`phase=permitted`、设备为 `Starting`，仍占用资源，但孪生不运动、`working_ms` 不增加。实际 `start` 才打开访问、执行开工时点的实耗并开始计时。暂停后失联仍保留原令牌、工件和程序；续作或补收完工必须取得匹配本次中断的观测，不能靠人工推断。采用独立释放策略时，报工后还须确认 `release-resource`；有待释放设备时现场未结清，不能切版。

首次投产用 `bind-devices-v1`。已有生产记录时，发布或回滚不能引入尚未绑定的必需设备。以[设备扩容验收](tests/execution_consistency.py)为例：先发布带独立备用资源池、设备和实物序号的版本，保持原工艺可运行；现场结清后由已认证的设备适配器向项目 `/live` 提交 `["rebind-devices", 当前事件序号, 唯一凭据, 变更原因, 设备编号, 实物序号, ...]`，同时提交当前生产 `revision` 和适配器身份。清单是变更后的**完整集合**，不可省略仍在使用的必需设备。核对后再试制、审批并启用使用备用池的新工艺。替代设备使用新标识，不改写旧身份或已发生的派工。

### 工单快照与 ERP 调整

`POST /api/projects/<id>/live` 可用 `{"query":"job-response","job":"MO-OP","at":39}` 读取指定完整事务结束时的工单和单件；示例序号应替换为本站实际提交边界。省略 `at` 查询当前结果。事务中间、越界及工单尚不存在的查询被拒绝。外层 `revision` 仍表示当前写入版本，`corrections[].revision` 表示各笔调整发生的生产版本。

[ERP 转发器](adapters/relay.py)首次采集使用首笔终态记录的事件序号，即使延迟采集也不会带入后续质量案件和业务单据。报废后申请补产会减少可申请数 `makeup_available_qty`，补产实际入库才增加 `makeup_qty` 并减少 `uncovered_qty`。源工单及上游关联工单按每次提交后的交付余额生成调整；可用 [ERP 对账表](tests/fixtures/pilot/smt/erp.csv)核对这三列和调整顺序。

## 从建模到生产发布

打开[轴件复核 · 返修回车削](http://127.0.0.1:7311/?project=review)。进入「验证实验」，选择「直接复检」。同一场景下，第 14 秒的返修决定分别派往 CNC 和 QA，完工时间为 29 秒和 19 秒。

工厂项目的单据、规则和岗位页面在[制造业务应用设计器](docs/business-apps.md)中配置。业务办理只能引用制造实绩，不能直接扣料、放行或回填设备完工。有关作业事务、跨请求流程和受控协议，见[业务 DSL](docs/business-dsl.md)及[标准作业](docs/standard-work.md)。

**工程与运营**：工厂项目默认打开融合工作台。搜索设备会显示完整安装路径；选择工序时先核对所属产品及工艺版本。进入「制造运营」选任务，再选一次实际派工，可同时核对工序、岗位、质量与物料凭据。进入「分析追溯」后使用「返回原任务」保留批次和时点。要复用工程成果，进入「制造工程 → 单元资产」，按[提取、共享、绑定与受控升级](docs/ui-workflow/unit-assets/README.md)操作。

**不写 DSL 组合制造单元**：从[里达模型工作台](http://127.0.0.1:7311/?project=lydia&product=studio)搜索并选中「整车合装」，打开「制造单元设计器」，选到「下线终检」。在定义中给槽位和输入、输出命名，选择「配置实例」，逐槽核对设备、技能、量具和逐端口物料。加入设计再预演，按 943、1050、1060 ms 检查待返工、出站、实收的差别。返回期末后才能保存工程草稿。详见[分步操作与履历核对](docs/ui-workflow/unit-studio/README.md)。

| 阶段 | 工程入口 |
|---|---|
| P1 元建模 | [元模型语言](mes/metamodel.sls) · [制造元模型](metamodels/manufacturing.scm) |
| P2 行为建模 | [质量复核](examples/review.scm) · [状态转换](mes/domain.sls) |
| P3 模型转换 | [执行图和边的来源](mes/plan.sls) · [运行决定](mes/analysis.sls) |
| P4 图形编辑 | [Goeteia](web/studio.ss) · [属性与连线约束](web/modeling.js) · [X6](web/graph.js) |
| P5 验证实验 | [检查与对比](mes/analysis.sls) · [示例场景](examples/review-shift.scm) |
| P6 版本发布 | [生产发布、回放与回滚](mes/deployment.sls) · [切版验收](tests/releases.py) |

## 用 Swish MAT 验证制造语义

初次在仓库根目录运行 `make bootstrap` 构建 Swish。随后执行 `make test-semantics`，由 Swish MAT 检验路线语义，无需启动服务或浏览器。[仿真事件日历](mes/calendar.sls)负责事件顺序，工厂班次决定资源何时可用。

| 后缀 | 本项目约定 | 例子 |
|---|---|---|
| `.scm` | 声明式数据，按元模型、工艺或场景读取 | [参考工厂](examples/factory/precision.scm) |
| `.sls` | 使用 `library` 声明可导入的 Scheme 库 | [领域库](mes/domain.sls)、[测试辅助库](tests/support.sls) |
| `.ss` | 可执行入口或辅助进程 | [命令行](mes/main.ss)、[临时 HTTP 服务](tests/fixtures/http.ss) |
| `.ms` | 导入 `(swish mat)` 的测试套件 | [执行图](tests/plan.ms)、[工厂场景](tests/factory-engine.ms) |

运行 `make test-mat` 可执行全部 Scheme 套件并生成 `test-results/mat.json`。[启动脚本](scripts/swish-test.ss)配置库路径并加载上游 `swish-test`。要单独复跑某项，在套件路径后写用例名。

```sh
./scripts/swish scripts/swish-test.ss tests/semantics.ms stop-and-resume
./scripts/swish scripts/swish-test.ss tests/calendar.ms time-bounds-and-equal-time-fifo
./scripts/swish scripts/swish-test.ss tests/factory-engine.ms S14
./scripts/swish scripts/swish-test.ss tests/factory-operations.ms credential-deadline-ties-device
```

要把上次全量 MAT 结果转成可浏览的报告，运行 `./scripts/swish scripts/swish-test.ss --load-results test-results/mat.json --report test-results/mat.html`。此命令只读取已有结果。JSON 中每个工厂场景的注释还记录了事件数与派工数。

[对照实验](tests/semantics.ms)让 A、B 依次投放。A 在车削中失败，随后重试。保持外部回执时刻不变，只改变 CNC 容量，观察谁能立刻开工。

| CNC 容量 | B 投放后 | A 失败后 | A 重试后 |
|---|---|---|---|
| 1 | B 等待 | B 获派 | A 排队等 B 释放 CNC |
| 2 | B 获派 | B 继续加工 | A 立即在原工序重新获派 |

两组实验中，A 的旧派工回执都被拒绝。之后 B 在质检失败，质检台立即派给排队的 A。B 报废后仍能追溯失败工序和原因，A 正常完工。

### 从 DSL 到事件

| 环节 | 可检查的表示 | 对应实现 |
|---|---|---|
| 领域语言 | `plant`、`resource`、`route`、`step` 表达工艺，`scenario` 单独表达班次输入 | [工艺](examples/plant.scm) · [剧本](examples/shift.scm) |
| 源元模型 | 工厂包含资源和路线，路线声明工序、人工状态和转换，工序引用资源 | [元模型](metamodels/manufacturing.scm) · [记录类型与约束](mes/model.sls) |
| 模型转换 | 每条路线有一个入口，每个工序和人工状态有一个执行节点，边保留触发事件和来源 | [model->plan](mes/plan.sls) · [转换测试](tests/plan.ms) |
| 解释执行 | 工单指向当前节点。显式转换覆盖默认分支，挂起后的重试仍留在原节点 | [transition](mes/domain.sls) · [命令与回放](mes/engine.sls) |

执行 `./bin/mes plan examples/plant.scm` 查看路线解释器使用的执行图。JSON 中 `entry` 是首工序，`next` 给出成功路径的后继，本例中 `null` 表示末工序。两条路线的 `inspect` 共享 QA，标准时长分别为 6000 和 3000 毫秒。该命令只读模型，不投放工单。带分支的模型应查看 `trace` 中的完整转换。

## MES Studio 可视化工作台

已安装依赖时，执行 `make studio` 并打开 [http://127.0.0.1:7311](http://127.0.0.1:7311)。新检出项目先运行下面的命令。

```sh
make bootstrap
make bootstrap-web
make studio
```

构建前端需要 Node.js 22+ 和 npm。浏览器需支持 WebAssembly GC。三维视图需要 WebGL 2，支持切回平面编辑和设备卡片。Goeteia 编译器固定到提交 `b5cb90ca467a4be1832d7894728bea446608249c`，可通过 `GOETEIA_SOURCE` 指定本地 Git 仓库。X6、ECharts 和图标均在构建时打包，无需运行 Node 服务或访问 CDN。

### 试跑一个班次

在左上角选择「精密加工单元」，进入「工艺建模」。要复用模型，选「新建项目 → 复制已有项目」。复制的是已保存的草稿与全部场景，保留验收要求，不复制生产流水、发布记录或仿真日志。

若已有工艺设计，点「新建项目 → 从路线建厂」，核对来源、正常路径、原料、成品和质检设置，再点「预演试制」。[路线派生](mes/derivation.sls)只提取正常路径；人工决定和异常分支须单独确认，现场人员、设备与证书需重新绑定。

1. **工艺建模**。选择「传动轴加工」，单击「精密铣削」，修改标准时长并应用。图形编辑和 DSL 编辑都经过同一个 Chez 编译器，校验通过后自动用内存 SQLite 预演。拖动卡片仅调整布局，左右箭头修改工序顺序。编辑 DSL 时可以同时改路线和引用它的场景。
2. **仿真分析**。点击「运行仿真」保存独立的 SQLite 日志。未修改的[示例模型](examples/studio.scm)和[场景](examples/studio-shift.scm)含 5 张工单、4 台设备，虚拟时长 102 秒，共 39 条事件。颜色按投放顺序分配。甘特图和负载图展示整段轨迹，播放指针、工序高亮及工单列表跟随虚拟时间。点击甘特图或拖动滑块跳转，单步按钮跳到下一个有事件的时刻。
3. **历史回放**。选择已保存的仿真，在原模型上核对日志后回放。相同毫秒按事件序号推进，一条命令及其连带派工一次显示。Goeteia 只合并已验证的工单变化，状态转换全部由后端计算。建模预览不写入历史。
4. **生产执行**。工单投放会写入当前工作台的生产库。点击左侧工单可提交完工或失败回执，默认失败后可重试或报废，有显式失败路径时按模型继续。点击设备可以停派和恢复。页面每 2 秒查询状态并按序号拉取新增事件。生产模式没有自动完工计时器。

### 数据和端口

项目包 `o2mes-project/2` 包含名称、模型源码、场景、当前选择，以及适用时的参考工厂标识 `asset` 或建厂来源 `derivation`。制造业务应用随[工厂模型](metamodels/factory.scm)导出。导入参考工厂包时，本站按目录重新绑定完整验收条件。项目包不能用于恢复生产记录；停写后使用[整库备份](scripts/studio_backup.py) `o2mes-studio/2`，在新目录恢复并[核对回执与单据](tests/studio_backup.py)。只支持当前格式。已有旧开发目录时请用 `make studio STUDIO_DATA=.runtime/studio-clean` 等新目录。

- 草稿与场景通过校验后写入服务端 SQLite。节点位置按项目保存在当前浏览器。运行仿真不会发布到生产。另建独立工作台时可指定启动参数，例如 `STUDIO_MODEL=examples/plant.scm STUDIO_SCENARIO=examples/shift.scm make studio STUDIO_DATA=.runtime/other`。
- 开发模式在回环地址提供 HTTP `7311` 和 TCP JSON `7312`，同一个 Swish 进程持有两者。受控生产不开放 Studio TCP 端口。开发模式默认使用新的 `.runtime/studio-v28-c35`，初始现场库为 `.runtime/studio-v28-c35/live.db`，后续发布由 `releases.db` 定位独立日志，仿真索引为 `studio-index.db`，每次保存的仿真都有独立 UUID 数据库。原有 `make serve` 使用的 `7310` 和 `.runtime/live.db` 保持独立。可在启动时指定 `STUDIO_PORT`、`STUDIO_TCP_PORT` 和 `STUDIO_DATA`。使用 Ctrl+C 停止前台进程。
- 面向受信任的本机桌面用户，采用同源 HTTP JSON，未提供跨机认证和 TLS。不要将原始生产接口直接暴露到局域网。工作台不会把历史派工重新发送给设备。
- [三维工厂](tests/space.mjs)使用 Goeteia 的 `gfx` 和 `gfx gltf`，通过 Chez 驱动构建 [scene.wasm](web/scene.ss)。`make test-space` 在临时项目中复验场景生成、下单、物流、追溯和方案对比。
- [三级精度和设备机械动作](tests/twins.mjs)可在「工艺建模 → 制造空间 → 配置模型与动作」编辑。在仿真或历史中选择「设备 → 原速观察 1×」，查看工序、派工令牌和动作相位。`make test-twins` 使用独立数据目录验证两座工厂的模型、动作、现场和回放。
- [Goeteia 主程序](web/studio.ss)负责工作台布局、模式切换、编辑事务和回放时钟。[浏览器适配器](web/bridge.js)连接原生表单、[X6 画布](web/graph.js)、[ECharts](web/charts.js)与 HTTP。[Swish 接口](mes/studio.sls)调用编译器、仿真器和日志回放。命令和切版共用串行写入器。

`GET /api/projects` 列出项目。`POST /api/projects` 只接受一个创建来源：`{name, copy}`、`{name, derive}` 或带 `name/source/cases/selected` 的模型输入。以下接口统一加前缀 `/api/projects/{id}`，例如 `GET /api/projects/smt/workspace`。HTTP 不隐式选择项目。开发模式的 TCP 7312 只服务 `default`。

| 项目内路径 | 功能 |
|---|---|
| GET /workspace | 获取已保存的草稿、场景和当前预演结果 |
| POST /compile | 提交 `{source}` 或 `{model}`，返回两种表示 |
| POST /preview | 提交 `{source, scenario}`，仅内存预演 |
| POST /factory-study | 工厂增配试算，提交 `{source, scenario, asset}`。`asset` 填资源编号，或填 `false` 按等待时间试算前五个能力组 |
| POST /simulate | 提交 `{source, scenario}`，运行并存档 |
| GET /runs 与 GET /runs/{run} | 历史列表及经审计的回放数据 |
| GET /standards、POST /standards/application | 查询工厂能力、[独立试制制造业务应用](docs/business-apps.md) |
| GET /active、GET /releases | 查询当前生产版本、发布窗口及复核依据 |
| POST /live | 查询或提交命令。写入从 R1 起必须带当前 `revision`，过期请求不执行 |

工厂 `move-stock` 要求移库前确认整批数量，例如 `["move-stock","WIRE-A","RM","WIP","P07",20]`。设备回执统一使用 `device-frame-v2`；有转移合同须提供匹配的起终点，固定工位两个位置均填 `"-"`。

运行 `make test-all` 验证内核、HTTP、前端构建、图表、Chrome 浏览器交互与平台验收。可用 `make test-platform` 单独检查两种工厂实例的交接、恢复、审批、应用与预测，报告写入 `test-results/platform/report.json`。浏览器测试使用临时端口和临时数据库，默认使用 macOS 的 Google Chrome，可设置 `CHROME_BIN` 指向其他本地 Chromium。运行 `make test` 可以只检查 Scheme 和服务协议。

## 单独运行内核

在项目根目录执行。已构建过 Swish 时可以跳过第一行。

```sh
make bootstrap
./bin/mes check examples/plant.scm
make demo
make test
```

- 本机验证使用 macOS、非线程版 Chez Scheme 10.4.1、adamkew/swish（36ff655）、SQLite 3.54.1。构建需要 Git、C/C++ 工具链、Make、CMake 和 macOS 上的 GNU coreutils。默认 Chez 可执行文件为 `scheme`，可传 `make bootstrap SCHEME_BIN=chez`。
- [构建脚本](scripts/bootstrap.sh) 将 [adamkew/swish](https://github.com/adamkew/swish) 的固定提交 `36ff655` 和对应的 libuv 构建在 `.runtime/adamkew-swish` 下。首次构建默认从 GitHub 拉取。离线构建可将 `SWISH_SOURCE`、`LIBUV_SOURCE` 设为对应的本地 Git 仓库绝对路径。也可设置 `SWISH_BIN` 使用已安装的 Swish，必要时设置 `SCHEMEHEAPDIRS` 指向包含 `scheme.boot` 的目录。
- `make test-core` 运行路线领域、仿真事件日历、持久化、接口和 CLI 测试。`make test-factory` 运行工厂 MAT、精密工厂 25 个场景的双模式验证与 CLI 回放。`make test-network` 在本机回环地址启动临时服务，测试并发、重启和两种模式的一致性。外部验收需要 Python 3 标准库。

## 一份模型，两种时钟

[工艺 DSL](examples/plant.scm) 是只读数据。编译器读取一个 UTF-8 S-expression，检查名称、重复定义、工序引用和数量范围，生成模型对象与查询索引。

```scheme
(plant "精密加工单元" 1
  (resource "CNC" 1)
  (resource "QA" 1)
  (route "shaft"
    (step "turn" "CNC" 10000)
    (step "inspect" "QA" 6000))
  (route "sleeve"
    (step "bore" "CNC" 4000)
    (step "inspect" "QA" 3000)))
```

`plant` 的数字是版本，`resource` 的数字是最大同时占用数，`step` 依次指定工序名、资源名和标准时长（毫秒）。三类数值均为 1 至 2147483647 的精确整数。名称、工单号、请求 ID 和失败原因使用 1 至 100 个字符的非空白字符串，不能含控制字符。

| 环节 | 生产执行 | 离散事件仿真 | 影子 MES |
|---|---|---| --- |
| 输入 | [Swish TCP 服务](mes/live.sls) 接收外部命令，单个 gen-server 串行提交 | [仿真驱动](mes/simulation.sls) 合并剧本和虚拟设备回执 | [只读接入](mes/shadow/run.sls) 按观测模型和映射模型接收外部事实 |
| 时钟 | 服务接受命令时的 Unix 毫秒。时钟回退时拒绝新命令 | [优先队列](mes/calendar.sls) 直接跳到下一事件的毫秒数 | 保留源微秒与事件序号，工厂对照取整到毫秒 |
| 派工 | 持久化后返回派工单，等待设备或人工回执 | 按标准时长预约同一条 complete 命令 | 不绑定设备端口，对照产生的派工留在私有状态 |
| 事务 | 每条命令和连带派工原子提交 | 整次仿真原子提交，任一错误回滚全部事件 | 文件每 128 条提交，流式逐条提交，复送去重 |

领域函数 `(transition plan state now command)` 返回新状态和有序事件。引擎在恢复时用 `(model->plan model)` 转换一次，回放和后续命令共用执行模型。`transition` 只接收编译好的执行计划。工序就绪时进入 FIFO 队列，释放资源时可在同一事务触发多次派工。被占用或停派的资源不妨碍其他资源工作。这里验证工序流转与资源占用，不做排程优化。

### 仿真与回放

```sh
./bin/mes simulate examples/plant.scm examples/shift.scm
./bin/mes simulate examples/plant.scm examples/rework.scm
./bin/mes simulate examples/plant.scm examples/qa-retry.scm
# 用一个新的数据库保留轨迹
./bin/mes simulate examples/plant.scm examples/shift.scm shift-01.db
./bin/mes replay examples/plant.scm shift-01.db simulation
sqlite3 -header -column shift-01.db 'SELECT seq,time_ms,payload FROM events ORDER BY seq'
```

省略数据库时使用内存 SQLite。写文件时要求空事件流，已有轨迹可用 `replay` 检查。剧本格式为 `(scenario (at 0 "r1" (release "WO-1" "shaft")) ...)`。请求 ID 在剧本内唯一，`@` 前缀留给虚拟设备。同毫秒按入队顺序处理，预装的剧本命令优先于同刻自动回执。发生失败或提前完工后，已失效的自动回执会被丢弃。

[示例班次](examples/shift.scm) 在第 9 秒暂停 QA 派工，第 15 秒恢复。下表按虚拟秒列出完整的资源占用区间。

| 工单 | 投放 | CNC | QA | 完工 |
|---|---:|---:|---:|---:|
| WO-1 | 0 | 0–10 | 15–21 | 21 |
| WO-2 | 1 | 10–14 | 21–24 | 24 |
| WO-3 | 2 | 14–24 | 24–30 | 30 |

结果为 17 条事件，`time_ms=30000`。若事件队列已空但仍有等待或挂起的工单，`settled=false`。已报废工单也属于终态，统计合格产出时请单独筛选 `phase=done`。

在[质检返工剧本](examples/qa-retry.scm)中，只调换第 14 秒三条命令的顺序，两次运行都产生 13 条事件，最后一张工单都在第 23 秒完成。要判断返工是否插队，需要看第 9 条事件派给谁。[引擎测试](tests/engine.ms)会自动对比两种顺序。

| 第 14 秒的命令顺序 | 第 9 条事件 | A 完工 | B 完工 |
|---|---|---:|---:|
| B 加工完成 → A 质检失败 → A 重试 | B 获派 QA | 23 秒 | 17 秒 |
| A 质检失败 → A 重试 → B 加工完成 | A 获派 QA | 20 秒 | 23 秒 |

### 生产执行与设备回执

```sh
make serve
# 等价于 ./bin/mes serve examples/plant.scm .runtime/live.db 7310
```

这是独立的单模型 TCP 服务，不是 Studio 项目接口，没有发布切版。服务只监听 `127.0.0.1`，启动时输出端口。用另一个终端发送命令。下面的 token 适用于新库且无其他并发工单，实际接入请使用响应中每一条派工的 token。

```sh
./bin/mes send 7310 '{"id":"r1","command":["release","WO-1","shaft"]}'
./bin/mes send 7310 '{"query":"status"}'
./bin/mes send 7310 '{"id":"cnc-1","command":["complete","WO-1",2]}'
./bin/mes send 7310 '{"id":"qa-1","command":["complete","WO-1",4]}'
./bin/mes send 7310 '{"query":"events","after":0}'
```

TCP 使用 UTF-8，每行一个 JSON 对象，请求上限 64 KiB。每个键只发送一次。命令成功响应包含 `id`、`duplicate`、`first_seq`、`last_seq`、`time_ms` 和 `dispatches`。例如首条派工为 `{"order":"WO-1","token":2,"step":"turn","resource":"CNC","duration_ms":10000}`。一个回执可能让其他工单获得资源，必须处理整个派工数组。

| 命令数组 | 前置条件及结果 |
|---|---|
| `["release",工单,路线]` | 工单号未用过，进入首工序等待派工 |
| `["complete",工单,token]` | 当前派工匹配，释放资源，进入下一工序或 done |
| `["fail",工单,token,原因]` | 已确认该次加工失败并停止，释放资源，默认转 held 或遵循显式转换 |
| `["signal",工单,ticket,事件]` | pending 人工状态收到本次有效决定，沿模型指定的路径继续 |
| `["retry",工单]` | held 工单重排当前工序，派工后获得新 token |
| `["scrap",工单]` | held 工单转 scrapped，结束流转 |
| `["block",资源]` / `["unblock",资源]` | 暂停或恢复新派工。在制任务仍需回执 |

`running` 表示已派工并占用容量，实际设备是否已经启动需由边缘端确认。标准时长仅作参考，生产模式绝不自动完工。状态中 `started_ms` 表示当前工序派工时间，`ended_ms` 表示工单终止时间。

## 路线检验与换版

Factory v28 中，例如 `(applies "ShaftOD" "SHAFT" "轴终检" "轴-B")` 只允许指定路线。两条路线同名工序请分别核准，不要用 `"-"` 代填未知路线；它明确包括未来新增的同产出同名普通检验。新增特性后仍需在工序中选为主检或附检，并按控制计划独立复核。强制检验默认锁定原来源、规范版次和文件，替代批准不随项目包传递。见[建模、启用和查证](docs/inspection-sources.md)。

## 可靠性与适用边界

- 以一个服务进程管理一个生产库。每个库绑定模式、规范化模型和日志版本。SQLite 统一使用日志格式 3，以 `stream`、`requests`、`events` 保存绑定、请求与事件。工厂额外在 `stream.manifest` 固定完整编译制品；路线和影子会话该列为空。写入时校验期望序号。模型或模式不同、日志缺口、重算事件与落盘事件不符都会拒绝恢复。恢复不会触发设备操作。
- 请求 ID 在一个库中唯一。重复相同命令返回原序号范围和空派工数组，改用同一 ID 提交不同命令会报错。设备回执使用数字 token，等于派工事件的序号。它只在本库内唯一，边缘端需结合产线和库实例识别任务。
- 断线后用 `events` 从上次确认的 `after` 序号向后读，每页最多 256 条。用 `status` 核对当前在制任务和设备记录。未知执行结果应先对账，不能把通信超时当作加工失败或直接重发动作。内核保证请求去重，物理动作的去重还需设备端配合。
- 使用 Ctrl+C 停止前台服务。重启时使用相同模型和数据库。离线检查可运行 `./bin/mes replay examples/plant.scm .runtime/live.db live`。
- 独立 TCP 服务面向受信任的本地适配器，不直接提供身份认证或 TLS。受控生产须走[鉴权网关](adapters/gateway.py)。工厂可用[检查点](mes/checkpoint.sls)加快恢复，原始日志仍是核对依据。软件模拟端不能代替实机验收。

[端到端测试](tests/network.py) 通过真实的回环 TCP 连接提交工单和外部回执，按相同业务顺序比较两个 SQLite 库的 `seq`、`kind` 和 `payload`。[内核测试](tests/engine.ms) 进一步固定时间和请求 ID，比对完整日志。

## 影子 MES

在开发版 Studio 顶栏或 Runtime 打开[制造模型验证工作台](web/shadow.js)，选择项目现场、发布模型预演、生产归档或本机外部会话。现场和外部会话支持实时跟随。切到诊断、对照和重放时固定序号，可从偏差或派工令牌直接追到原始证据。假设推演复用工厂执行内核，两个分支都在内存中运行。

无设备时可[从精密工厂的场景开始](http://127.0.0.1:7311/?project=factory&shadow=preview)。先用 S02 定位缺料，再用 S01 比较修改一道工序节拍对交付时间的影响。影子投影统一使用 v6。两套晶圆模拟器须提供完整路线记录，机加工按单站对照，工业点位只记录观测，不虚构工厂路线。查看、复算或试验不会向生产设备发送指令。
