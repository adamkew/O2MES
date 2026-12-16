# 模型驱动的制造执行内核

同一份工艺模型可以接收现场回执，也可以在虚拟时钟上跑完一个班次。两种模式都调用 [submit!](mes/engine.sls) 和 [transition](mes/domain.sls)。工艺顺序、资源容量、排队、完工和返工规则只在领域层实现一次。

首版以一张工单代表一个独立流转单元。支持多条顺序路线、共享资源、并行容量、停派、返工和报废。内核依赖 Chez Scheme、Swish 及其内嵌的 SQLite。工作台采用 Goeteia、AntV X6 和 Apache ECharts。Python 仅用于外部验收测试。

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

1. **工艺建模**。选择「传动轴加工」，单击「精密铣削」，修改标准时长并应用。图形编辑和 DSL 编辑都经过同一个 Chez 编译器，校验通过后自动用内存 SQLite 预演。拖动卡片仅调整布局，左右箭头修改工序顺序。编辑 DSL 时可以同时改路线和引用它的场景。
2. **仿真分析**。点击「运行仿真」保存独立的 SQLite 日志。未修改的[示例模型](examples/studio.scm)和[场景](examples/studio-shift.scm)含 5 张工单、4 台设备，虚拟时长 102 秒，共 39 条事件。颜色按投放顺序分配。甘特图和负载图展示整段轨迹，播放指针、工序高亮及工单列表跟随虚拟时间。点击甘特图或拖动滑块跳转，单步按钮跳到下一个有事件的时刻。
3. **历史回放**。选择已保存的仿真，在原模型上核对日志后回放。相同毫秒按事件序号推进，一条命令及其连带派工一次显示。Goeteia 只合并已验证的工单变化，状态转换全部由后端计算。建模预览不写入历史。
4. **生产执行**。工单投放会写入当前工作台的生产库。点击左侧工单可提交完工或失败回执，失败后可重试或报废。点击设备可以停派和恢复。页面每 2 秒查询状态并按序号拉取新增事件。生产模式没有自动完工计时器。

### 数据和端口

- 建模草稿与节点位置自动保存在当前浏览器的 localStorage。点击左上项目名称可导出模型和场景。运行仿真不会发布模型到生产。更换生产模型时，使用独立目录启动实例，例如 `STUDIO_MODEL=examples/plant.scm STUDIO_SCENARIO=examples/shift.scm make studio STUDIO_DATA=.runtime/other`。
- 工作台只在回环地址提供 HTTP `7311` 和 TCP JSON `7312`，同一个 Swish 进程持有两者。默认生产库为 `.runtime/studio/live.db`，仿真索引为 `studio-index.db`，每次保存的仿真都有独立 UUID 数据库。原有 `make serve` 使用的 `7310` 和 `.runtime/live.db` 保持独立。可在启动时指定 `STUDIO_PORT`、`STUDIO_TCP_PORT` 和 `STUDIO_DATA`。使用 Ctrl+C 停止前台进程。
- 面向受信任的本机桌面用户，采用同源 HTTP JSON，未提供跨机认证和 TLS。不要将原始生产接口直接暴露到局域网。工作台不会把历史派工重新发送给设备。
- [Goeteia 主程序](web/studio.ss)负责工作台布局、模式切换、编辑事务和回放时钟。[浏览器适配器](web/bridge.js)连接原生表单、[X6 画布](web/graph.js)、[ECharts](web/charts.js)与 HTTP。[Swish 接口](mes/studio.sls)调用原有模型编译器、仿真器、日志回放和 TCP 命令入口。

| HTTP 路径 | 功能 |
|---|---|
| GET /api/project | 获取启动模型、DSL 与场景 |
| POST /api/compile | 提交 `{source}` 或 `{model}`，返回两种表示 |
| GET 或 POST /api/preview | 默认或自定义内存预演，POST 接收 `{source, scenario}` |
| POST /api/simulate | 接收 `{source, scenario}`，运行并存档 |
| GET /api/runs 与 GET /api/runs/{id} | 历史列表及经审计的回放数据 |
| POST /api/live | 命令或查询，格式同下文 TCP JSON |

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

领域函数 `(transition model state now command)` 返回新状态和有序事件。工序就绪时进入 FIFO 队列，释放资源时可在同一事务触发多次派工。被占用或停派的资源不妨碍其他资源工作。运行中没有 Z3、OR-Tools 依赖。需要更复杂的排产时，可让求解器对候选工序排序，并保留领域层对状态及容量的校验。调度策略变化时应同步管理模型和回放版本。

### 仿真与回放

```sh
./bin/mes simulate examples/plant.scm examples/shift.scm
./bin/mes simulate examples/plant.scm examples/rework.scm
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
| `["fail",工单,token,原因]` | 已确认该次加工失败并停止，释放资源，转 held |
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
