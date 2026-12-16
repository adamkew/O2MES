# Scheme 实验与回放

以下路径相对含有 `mes/model.sls` 和 `Makefile` 的 MES 仓库根目录。先读该项目当前的 DSL 示例、源码和测试。下列规则描述这个版本的内核。其他工厂可能采用不同的返工、报废和派工规则。

## 只用 Chez Scheme 试一个反例

运行 `make test-semantics` 可检查模型、转换、领域规则和容量对照，不启动服务。要复现更小的案例，可从仓库根目录启动 `scheme` 并逐段执行下列代码，也可以把它存为临时脚本，用 `scheme --script 文件名` 运行。

```scheme
(import (chezscheme) (mes model) (mes plan) (mes domain))
(define p (model->plan (read-model "examples/plant.scm")))
(define (experiment stop?)
  (define s initial-state)
  (define (submit at cmd)
    (let-values ([(after events) (transition p s at cmd)])
      (set! s after)
      (write (list at events)) (newline)))
  (submit 0 '(release "A" "shaft"))
  (let ([token (order-token (state-order s "A"))])
    (submit 1 '(release "B" "sleeve"))
    (when stop? (submit 2 '(block "CNC")))
    (submit 3 (list 'complete "A" token)))
  (assert (equal? "inspect" (step-id (order-step (state-order s "A")))))
  (assert (eq? (if stop? 'waiting 'running) (order-phase (state-order s "B"))))
  (when stop? (submit 4 '(unblock "CNC")))
  (assert (eq? 'running (order-phase (state-order s "B"))))
  (assert (= (if stop? 4 3) (order-started (state-order s "B")))))
(experiment #t)
(experiment #f)
```

两次实验都在第 3 ms 接受 A 的完工并派往 QA。停派组第 4 ms 恢复 CNC 才派 B，对照组第 3 ms 就派 B。这里主动提供回执，标准时长不驱动时钟。临时文件中的代码应由实验者编写。工艺文件交给 `read-model`，不使用 `load` 或 `eval` 执行 DSL。

## 定位规则

- `mes/model.sls` 定义源元模型和良构约束。Plant 至少含一个资源和一条路线，路线至少含一道工序。资源和路线分别在工厂内唯一，工序在路线内唯一。版本、容量、时长均为 1 到 2147483647 的精确整数。资源可前向引用。用 `model->datum` 比较规范化结果。
- `mes/plan.sls` 将每条路线转换为不可变节点链。用 `plan-entry` 找首节点，再按 `operation-next` 遍历。比较 `operation-route`、`operation-step` 和 `operation-resource` 与源模型。转换测试见 `tests/plan.ss`。
- `mes/domain.sls` 的 `transition` 返回两个值，新状态和有序事件。一个工单代表一个流转单元。就绪先后决定同一资源的排队顺序。派工即占用容量。完工前进，失败释放资源并保留当前工序，重试重新排队，报废保留失败工序和原因。报废和完工都是终态，统计合格产出只计 `done`。
- 一条命令触发的事件按批生效。若 A 失败释放的资源可派给 B，`failed A` 和 `dispatched B` 在同一批中。即便 A 同毫秒重试，也只能在整批之后排队。
- 回执使用当前工单本次派工的 token。用 `order-token` 保存旧值，等 A 再次 `running` 且 token 已改变，再拿旧值报完工。此时拒绝才能验证 token 校验。在 `waiting` 时拒绝只证明阶段检查生效。用 `state-seq` 验证拒绝后序号不变。经持久层实验时为旧回执分配新的请求 ID，避免被请求去重提前拦截。
- `mes/engine.sls` 恢复时编译一次，回放与后续命令共用该计划。领域层不读取时钟和 SQLite。`mes/simulation.sls` 预约自动回执，丢弃已失效的模拟回执。生产执行必须等待外部回执。

## 核对真实事件

已构建 Swish 时，可在项目根目录运行以下命令。前三项不创建数据库文件，最后两项使用新建的临时目录。

```sh
./bin/mes plan examples/plant.scm
./bin/mes simulate examples/plant.scm examples/shift.scm
./bin/mes simulate examples/plant.scm examples/qa-retry.scm
run_dir="$(mktemp -d)" || exit 1
./bin/mes simulate examples/plant.scm examples/rework.scm "$run_dir/rework.db"
./bin/mes replay examples/plant.scm "$run_dir/rework.db" simulation
```

普通班次应有 17 条事件，最后完工时刻 30000 ms。返工剧本中，工单在第 5000 ms 失败，第 7000 ms 获得新派工。原定第 10000 ms 的自动完工失效，实际在第 17000 ms 进入质检，第 23000 ms 完工，共 8 条事件。用 SQLite 查询 `SELECT seq,time_ms,payload FROM events ORDER BY seq` 可逐行核实。

`qa-retry.scm` 演示为什么还要核对派工归属。第 14000 ms，B 先完成加工进入等待，A 质检失败时 B 获派，A 随后重试。仅把 B 的加工回执移到同毫秒的重试之后，A 就先获派。两次都是 13 条事件、23000 ms 结束，第 9 条事件的工单和触发它的请求不同。用 `./scripts/swish tests/engine.ss` 一次验证两种顺序。剧本中的固定 token 只适用于给定模型和命令顺序。

改解释器或协议后，运行 `make test` 验证同一命令流在仿真与本地回环服务上的行为。比较生产和仿真时，区分虚拟时钟与真实时间戳。固定时钟的对照见 `tests/engine.ss`，真实 TCP 对照见 `tests/network.py`。涉及 Studio 图形编辑或回放时，再用 `make test-all` 验证工作台。
