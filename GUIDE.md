# O2MES · 基于 MDSE 的制造执行系统开发与运行平台

同一份工艺模型可以接收现场回执，也可以在虚拟时钟上跑完一个班次。两种模式都调用 [submit!](mes/engine.sls)。路线项目使用 [transition](mes/domain.sls)，工厂项目使用 [factory-transition](mes/factory/domain.sls)。同一项目内的工艺顺序、资源容量、排队、完工和返工规则只在领域层实现一次。

每张工单代表一个独立流转单元。支持多路线、共享产能、条件分支、人工复核、限次返工和报废。内核依赖 Chez Scheme、Swish 及其内嵌的 SQLite。工作台采用 Goeteia、AntV X6 和 Apache ECharts。Python 仅用于外部验收测试。

## 跑通一座精密加工与装配参考工厂

安装后运行 `make studio`，点左上角项目名称选择[精密传动组件工厂](http://127.0.0.1:7311/?project=factory)。S01 从一张订单生成 4 张工单和 51 个转移批，三条零件路线齐套后完成 100 套总装、检测、包装和入库。切换 S03 可以查看少一件轴套时的等待现场，切换 S18 可按原料批号查召回范围。

[工厂指南与 20 项验收](docs/factory.md)介绍工厂元模型、跨工单物料关系、仿真、独立执行服务和 SQLite 重放。工厂和下文的单路线项目分别绑定自己的模型与日志。

## 从建模到生产发布

阅读[建模与发布指南](docs/mdse.md)或打开[轴件复核 · 返修回车削](http://127.0.0.1:7311/?project=review)。进入「验证实验」，选择「直接复检」。同一场景下，第 14 秒的返修决定分别派往 CNC 和 QA，完工时间为 29 秒和 19 秒。

![同一制造模型的工艺分支、人工复核、限次返工与甘特图](docs/review.png)

| 阶段 | 工程入口 |
|---|---|
| P1 元建模 | [元模型语言](mes/metamodel.sls) · [制造元模型](metamodels/manufacturing.scm) |
| P2 行为建模 | [质量复核](examples/review.scm) · [状态转换](mes/domain.sls) |
| P3 模型转换 | [执行图和边的来源](mes/plan.sls) · [运行决定](mes/analysis.sls) |
| P4 图形编辑 | [Goeteia](web/studio.ss) · [属性与连线约束](web/modeling.js) · [X6](web/graph.js) |
| P5 验证实验 | [检查与对比](mes/analysis.sls) · [示例场景](examples/review-shift.scm) |
| P6 版本发布 | [生产发布、回放与回滚](mes/deployment.sls) · [切版验收](tests/releases.py) |

## 只用 Scheme 验证制造语义

装有 Chez Scheme 即可在仓库根目录执行 `make test-semantics`。它直接解释模型，无需启动 Swish、数据库或浏览器。

[对照实验](tests/semantics.ss)让 A、B 依次投放。A 在车削中失败，随后重试。保持外部回执时刻不变，只改变 CNC 容量，观察谁能立刻开工。

| CNC 容量 | B 投放后 | A 失败后 | A 重试后 |
|---|---|---|---|
| 1 | B 等待 | B 获派 | A 排队等 B 释放 CNC |
| 2 | B 获派 | B 继续加工 | A 立即在原工序重新获派 |

两组实验中，A 的旧派工回执都被拒绝。之后 B 在质检失败，质检台立即派给排队的 A。B 报废后仍能追溯失败工序和原因，A 正常完工。

### 从 DSL 到事件

| 环节 | 可检查的表示 | 对应实现 |
|---|---|---|
| 领域语言 | `plant`、`resource`、`route`、`step` 表达工艺，`scenario` 单独表达班次输入 | [工艺](examples/plant.scm) · [剧本](examples/shift.scm) |
| 源元模型 | 工厂包含资源和路线，路线按序包含工序，工序引用资源 | [记录类型与约束](mes/model.sls) |
| 模型转换 | 每条路线生成一个入口，每道工序生成一个关联源工序、资源对象和后继的执行节点 | [model->plan](mes/plan.sls) · [转换测试](tests/plan.ss) |
| 解释执行 | 工单指向当前节点。显式转换覆盖默认分支，挂起后的重试仍留在原节点 | [transition](mes/domain.sls) · [命令与回放](mes/engine.sls) |

已构建 Swish 时，执行 `./bin/mes plan examples/plant.scm` 查看解释器使用的节点链。JSON 中 `entry` 是首工序，`next` 是同一路线内的后继，`null` 表示末工序。两条路线的 `inspect` 共享 QA，标准时长分别为 6000 和 3000 毫秒。该命令只读模型，不投放工单。带分支的模型应查看 `trace` 中的完整转换。

可复用的 [`$mes-mdse` Skill](skills/mes-mdse/SKILL.md) 包含[书中方法与建模决策](skills/mes-mdse/references/modeling.md)和[可直接运行的停派实验](skills/mes-mdse/references/scheme-mes.md)。例如，使用 `$mes-mdse 验证两条路线共享质检台时，返工能否越过已排队的工单`。

## MES Studio 可视化工作台

已安装依赖时，执行 `make studio` 并打开 [http://127.0.0.1:7311](http://127.0.0.1:7311)。新检出项目先运行下面的命令。

```sh
make bootstrap
make bootstrap-web
make studio
```

构建前端需要 Node.js 22+ 和 npm。浏览器需支持 WebAssembly GC。Goeteia 编译器固定到提交 `07db9a0f08b50aead343df0c6c1fda8b3b5a7022`，可通过 `GOETEIA_SOURCE` 指定本地 Git 仓库。X6、ECharts 和图标均在构建时打包，无需运行 Node 服务或访问 CDN。

![MES Studio 的工艺路线、工序属性和资源甘特图](docs/studio.png)

### 试跑一个班次

在左上角选择「精密加工单元」。参阅[多项目操作与验证](docs/projects.md)了解项目复制、导入导出、数据隔离和场景切换。

1. **工艺建模**。选择「传动轴加工」，单击「精密铣削」，修改标准时长并应用。图形编辑和 DSL 编辑都经过同一个 Chez 编译器，校验通过后自动用内存 SQLite 预演。拖动卡片仅调整布局，左右箭头修改工序顺序。编辑 DSL 时可以同时改路线和引用它的场景。
2. **仿真分析**。点击「运行仿真」保存独立的 SQLite 日志。未修改的[示例模型](examples/studio.scm)和[场景](examples/studio-shift.scm)含 5 张工单、4 台设备，虚拟时长 102 秒，共 39 条事件。颜色按投放顺序分配。甘特图和负载图展示整段轨迹，播放指针、工序高亮及工单列表跟随虚拟时间。点击甘特图或拖动滑块跳转，单步按钮跳到下一个有事件的时刻。
3. **历史回放**。选择已保存的仿真，在原模型上核对日志后回放。相同毫秒按事件序号推进，一条命令及其连带派工一次显示。Goeteia 只合并已验证的工单变化，状态转换全部由后端计算。建模预览不写入历史。
4. **生产执行**。工单投放会写入当前工作台的生产库。点击左侧工单可提交完工或失败回执，默认失败后可重试或报废，有显式失败路径时按模型继续。点击设备可以停派和恢复。页面每 2 秒查询状态并按序号拉取新增事件。生产模式没有自动完工计时器。

### 数据和端口

- 草稿与场景通过校验后写入服务端 SQLite。节点位置按项目保存在当前浏览器。运行仿真不会发布到生产。另建独立工作台时可指定启动参数，例如 `STUDIO_MODEL=examples/plant.scm STUDIO_SCENARIO=examples/shift.scm make studio STUDIO_DATA=.runtime/other`。
- 工作台只在回环地址提供 HTTP `7311` 和 TCP JSON `7312`，同一个 Swish 进程持有两者。初始生产库为 `.runtime/studio/live.db`，后续发布由 `releases.db` 定位独立日志，仿真索引为 `studio-index.db`，每次保存的仿真都有独立 UUID 数据库。原有 `make serve` 使用的 `7310` 和 `.runtime/live.db` 保持独立。可在启动时指定 `STUDIO_PORT`、`STUDIO_TCP_PORT` 和 `STUDIO_DATA`。使用 Ctrl+C 停止前台进程。
- 面向受信任的本机桌面用户，采用同源 HTTP JSON，未提供跨机认证和 TLS。不要将原始生产接口直接暴露到局域网。工作台不会把历史派工重新发送给设备。
- [Goeteia 主程序](web/studio.ss)负责工作台布局、模式切换、编辑事务和回放时钟。[浏览器适配器](web/bridge.js)连接原生表单、[X6 画布](web/graph.js)、[ECharts](web/charts.js)与 HTTP。[Swish 接口](mes/studio.sls)调用原有模型编译器、仿真器、日志回放和 TCP 命令入口。

以下旧路径默认作用于「精密加工单元」。其他项目通过 `/api/projects/{id}/...` 访问，TCP 7312 固定服务默认项目。

| HTTP 路径 | 功能 |
|---|---|
| GET /api/project | 获取启动模型、DSL 与场景 |
| POST /api/compile | 提交 `{source}` 或 `{model}`，返回两种表示 |
| GET 或 POST /api/preview | 默认或自定义内存预演，POST 接收 `{source, scenario}` |
| POST /api/simulate | 接收 `{source, scenario}`，运行并存档 |
| GET /api/runs 与 GET /api/runs/{id} | 历史列表及经审计的回放数据 |
| POST /api/live | 命令或查询，切版后必须带当前 `revision`，详见[发布协议](docs/mdse.md) |

运行 `make test-all` 验证内核、HTTP、前端构建、图表与 Chrome 浏览器交互。浏览器测试使用临时端口和临时数据库，默认使用 macOS 的 Google Chrome，可设置 `CHROME_BIN` 指向其他本地 Chromium。运行 `make test` 可以只检查 Scheme 和服务协议。

## 单独运行内核

在项目根目录执行。已构建过 Swish 时可以跳过第一行。

```sh
make bootstrap
./bin/mes check examples/plant.scm
make demo
make test
```

- 本机验证使用 macOS、非线程版 Chez Scheme 10.4.1、Swish 3.0.0、SQLite 3.54.1。构建需要 Git、C/C++ 工具链、Make、CMake 和 macOS 上的 GNU coreutils。默认 Chez 可执行文件为 `scheme`，可传 `make bootstrap SCHEME_BIN=chez`。
- [构建脚本](scripts/bootstrap.sh) 将固定版本的 Swish 和对应的 libuv 构建在 `.runtime/swish` 下。首次构建默认从 GitHub 拉取。离线构建可将 `SWISH_SOURCE`、`LIBUV_SOURCE` 设为对应的本地 Git 仓库绝对路径。也可设置 `SWISH_BIN` 使用已安装的 Swish，必要时设置 `SCHEMEHEAPDIRS` 指向包含 `scheme.boot` 的目录。
- `make test-core` 运行领域、日历、持久化、接口和 CLI 测试。`make test-network` 额外在本机回环地址启动临时服务，测试并发、重启和两种模式的一致性。测试需要 Python 3 标准库。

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

| 环节 | 生产执行 | 离散事件仿真 |
|---|---|---|
| 输入 | [Swish TCP 服务](mes/live.sls) 接收外部命令，单个 gen-server 串行提交 | [仿真驱动](mes/simulation.sls) 合并剧本和虚拟设备回执 |
| 时钟 | 服务接受命令时的 Unix 毫秒。时钟回退时拒绝新命令 | [优先队列](mes/calendar.sls) 直接跳到下一事件的毫秒数 |
| 派工 | 持久化后返回派工单，等待设备或人工回执 | 按标准时长预约同一条 complete 命令 |
| 事务 | 每条命令和连带派工原子提交 | 整次仿真原子提交，任一错误回滚全部事件 |

领域函数 `(transition plan state now command)` 返回新状态和有序事件。引擎在恢复时用 `(model->plan model)` 转换一次，回放和后续命令共用执行模型。直接传入源模型的旧调用方式仍可用，会在调用时转换。工序就绪时进入 FIFO 队列，释放资源时可在同一事务触发多次派工。被占用或停派的资源不妨碍其他资源工作。运行中没有 Z3、OR-Tools 依赖。需要更复杂的排产时，可让求解器对候选工序排序，并保留领域层对状态及容量的校验。调度策略变化时应同步管理模型和回放版本。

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

在[质检返工剧本](examples/qa-retry.scm)中，只调换第 14 秒三条命令的顺序，两次运行都产生 13 条事件，最后一张工单都在第 23 秒完成。要判断返工是否插队，需要看第 9 条事件派给谁。[引擎测试](tests/engine.ss)会自动对比两种顺序。

| 第 14 秒的命令顺序 | 第 9 条事件 | A 完工 | B 完工 |
|---|---|---:|---:|
| B 加工完成 → A 质检失败 → A 重试 | B 获派 QA | 23 秒 | 17 秒 |
| A 质检失败 → A 重试 → B 加工完成 | A 获派 QA | 20 秒 | 23 秒 |

### 生产执行与设备回执

```sh
make serve
# 等价于 ./bin/mes serve examples/plant.scm .runtime/live.db 7310
```

服务只监听 `127.0.0.1`，启动时输出端口。用另一个终端发送命令。下面的 token 适用于新库且无其他并发工单，实际接入请使用响应中每一条派工的 token。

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

## 可靠性与适用边界

- 以一个服务进程管理一个生产库。每个库绑定模式、规范化模型和日志版本。SQLite 保存 `stream`、`requests`、`events` 三张表，写入时校验期望序号。模型或模式不同、日志缺口、重算事件与落盘事件不符都会拒绝恢复。恢复不会触发设备操作。
- 请求 ID 在一个库中唯一。重复相同命令返回原序号范围和空派工数组，改用同一 ID 提交不同命令会报错。设备回执使用数字 token，等于派工事件的序号。它只在本库内唯一，边缘端需结合产线和库实例识别任务。
- 断线后用 `events` 从上次确认的 `after` 序号向后读，每页最多 256 条。用 `status` 核对当前在制任务和设备记录。未知执行结果应先对账，不能把通信超时当作加工失败或直接重发动作。内核保证请求去重，物理动作的去重还需设备端配合。
- 使用 Ctrl+C 停止前台服务。重启时使用相同模型和数据库。离线检查可运行 `./bin/mes replay examples/plant.scm .runtime/live.db live`。
- 首版适用于单机内核和受信任的本地边缘适配器。接口未提供身份认证、TLS 或具体 PLC 驱动。启动采用全量回放，派工扫描内存中的工单。大规模上线前需结合实际负载做容量测试、快照设计和实机验收。

[端到端测试](tests/network.py) 通过真实的回环 TCP 连接提交工单和外部回执，按相同业务顺序比较两个 SQLite 库的 `seq`、`kind` 和 `payload`。[内核测试](tests/engine.ss) 进一步固定时间和请求 ID，比对完整日志。
