# P2｜从展开字段反查制造设计决定（离线试验）

[P1：原生使用位置](engineering-query.md) · [联合维护与复建](engineering-change.md) · [来源查询](../../mes/engineering-origin.sls) · [命令行](../../scripts/engineering-origin.ss) · [试制凭据](engineering-trial.md) · [专项反例](../../tests/factory-origin.ms)

**想换一款板的程序，先查它来自哪项选择；想改共同参数，先查谁还跟随它。** 本工具只解释已登记的产品族参数和受管 `op.cycle`。不用读数、相同数值或文件名猜设计决定，不改工厂模型、工作表或历史。只在有权使用的本地资料上运行，报告含型号、工艺、参数及变更理由，不是对外脱敏文件。

## 控制器换板：相同的程序，不同的责任

从仓库根按顺序运行。每个文件和字段地址都是一个数据表达式。结果写标准输出，不要覆盖输入；下面使用新的临时目录。输入为工程假设，未获企业批准。

```sh
set -eu
d=$(mktemp -d)
f=examples/industrial
p=$f/joint
j() { ./scripts/swish scripts/engineering-change.ss "$@"; }
o() { ./scripts/swish scripts/engineering-origin.ss "$@"; }
t() { ./scripts/swish scripts/engineering-trial.ss "$@"; }
j register "$f/bcm.scm" "$f/products/bcm.scm" "$f/products/bcm-current.scm" \
  "$p/bcm-sources.scm" > "$d/start.pack"
step() {
  j prepare "$d/$1.pack" "$p/bcm-$2.scm" > "$d/$2.plan"
  j apply "$d/$1.pack" "$p/bcm-$2.scm" "$d/$2.plan" > "$d/$2.pack"
}
step start first
o list "$d/first.pack" PCBA-Base-R1 > "$d/fields.scm"
o field "$d/first.pack" PCBA-Base-R1 '(op "软件烧录" program 1 code)' "$d/first.plan"
```

1. `value=FLASH-P` 来自板型轴的增强选项、参数“程序”，由 Base 当前组合“增强出厂”选中。`basis=Board-options-01` 是核对参数的独立资料号，不是固件批准。工艺表绑定和实际原生字段都必须与该来源相符。
2. `profiles` 是该轴选项所在的允许组合，`members` 是现在选择它的受管路线。此时 Base、Plus 共用这一来源。若重设计共同映射，`reach` 提示经两种装调板到 B-Base、B-Plus 的静态复核范围。**只让 Base 改型**，应修改其 `select`，不是改 Plus 或直接改展开的 `program.code`。目录结构或映射重设计需要独立的新依据和复核，不能按候选改写合格标准；本命令不执行改版。
3. `writes` 是同一参数的全部写入位置。比如“贴装板”同时写单位 BOM 和单板赋码投料；“构建号规范”同时写主检和适用行。`reviews[].selection-writes` 则列本次所查成员因**整组改选**实际换值的字段及前后值。ECN-01 有六处，包括上述四处以及夹具要求和程序号。M38 是解析出的候选，不能算第七处直接写入，更不证明实际派到过。
4. `reviews[].product-effects`、`cycle-effects`、`products` 是原变更单**全组**的产品改型、后续调时及总影响，复用既有报告。这一单分别为 Base、三款、三款。它们不是该字段单独导致的影响，也不代替[独立控制计划](engineering-conformance.md)。未来假设请另用 `forecast`，不得直接把所有使用者当作必变成品。

### 地址与历史怎么读

- `list PACK RECIPE [PLAN ...]` 返回该受管路线的 `fields`，`field PACK RECIPE TARGET [PLAN ...]` 使用其中的 `target` 精确反查。也可调用 `(engineering-origins pack route plan ...)` 或 `(engineering-origin pack route target plan ...)`。地址例：`(bom need 1 part)`、`(op "单板赋码" feed 1 part)`、`(op "软件烧录" require 3 pool)`、`(op "读回校验" control 1 standard)`、`(applies "读回校验" standard)`、`(op "ICT" cycle)`。序号按同类行从 1 起，仅描述当前快照，不是持久编辑标识。`native-path` 补足产出或工艺父链；适用行按规范、产出、工步和明确路线核唯一命中。`"-"` 表示[共享许可](../inspection-sources.md)，不能当作受管成员的精确写入位置。
- `status=found` 返回受管结果。`missing-route`、`unmanaged-route`、`unmapped-field` 分别表示没有这条路线、路线在管理范围外、该地址没有受管写入映射。未映射可能是固定常量、尚未登记的工时、派生值或地址写错，**不说明可以直接改**。这些是正常查询结果，退出 0。裸 Factory、损坏的包、非连续预览、额外数据表达式等拒绝并退出 2，不提供部分结果。
- 只有包：可证明当前包自洽、当前组合、参数来源、工时决定，`review-start=not-provided`，不能用工时依据号反推产品改选单号。提供独立保管的原预览时，按旧到新排列，工具从当前包向前逐代重算、核完整交付内容。允许连续后缀；`review-start` 为最早一份预览的起点代次。不可漏中间代次、倒序、跨分支、用估算替代预览或只比制品。历史只能说明**所给资料**相互一致，不是签名、审批或人员身份证明。
- `selection-history` 仅记录该路线在给定区间的改选。`changed` 指这个参数值是否改变；改组合不一定改程序。没有记录不表示从未改过。历史映射适用于现有联合包的固定产品轴、成员和工步结构，不支持任意外部目录演进。

## 同值固定与恢复继承

```sh
step first pin
step pin defaults
step defaults resume
o field "$d/defaults.pack" PCBA-Service-R1 '(op "ICT" cycle)' \
  "$d/first.plan" "$d/pin.plan" "$d/defaults.plan"
o field "$d/resume.pack" PCBA-Service-R1 '(op "ICT" cycle)'
```

| 交接包 | Service 的 ICT | 当前有效值 | 改默认是否联动此成员 |
|---|---|---:|---|
| `first` | 继承 | 13000 ms | 是 |
| `pin` | ECN-03 同值固定，保留针床验证时间 | 13000 ms | 否 |
| `defaults` | 仍固定，ECN-04 已将默认改为 12800 | 13000 ms | 否 |
| `resume` | ECN-05 恢复继承 | 12800 ms | 是 |

看 `source`、`policy` 和 `default`，不要从有效数值反推是否继承。`member-basis` 是成员当前决定的依据及已登记理由；继承时生效数值另看默认及其依据。`default-reach` 只从 `followers` 反查成品，`member-reach` 只从本成员反查。固定、解除或调整例外经 `member`，改公共工时经 `default`。每道工步独立，解除 Service 的 ICT 固定不会解除 Plus 的烧录工时固定。

v1 保留当前依据，不自带完整工时历史。v2 的 `timing-start` 是开始记录的基线代次，`timing-history` 按包内记录列出这道工步的登记、默认变更和本成员决定。它与外带预览提供的 `review-start` 相互独立。默认变动即使没有跟随者仍是真实维护决定。

## 哪些旧试制凭据已失效

```sh
cp1=$p/bcm-enhanced-control.scm
inputs=$p/bcm-trial.scm
t run "$d/start.pack" "$d/first.pack" "$cp1" "$inputs" > "$d/base.evidence"
t bindings "$d/start.pack" "$d/first.pack" "$cp1" "$inputs" "$d/base.evidence"
t bindings "$d/start.pack" "$d/pin.pack" "$cp1" "$inputs" "$d/base.evidence"
t verify "$d/start.pack" "$d/first.pack" "$cp1" "$inputs" "$d/base.evidence" > "$d/verified.scm"
```

新增 `bindings BEFORE AFTER CONTROL SUITE EVIDENCE ...`（库函数 `trial-binding-reports`）。对同一套当前输入逐包比较完整 `baseline/candidate/control-plan/suite` 绑定，输出 `position` 从 1 起。只检查给定清单，不发现本地或远端其他证据，不自动运行仿真。第二次筛查因维护决定不同返回 `stale`，`changed=(candidate)`，同时 `same-artifact=(candidate)`。不能凭同制品沿用旧结果。

**`same-inputs` 只表示声明的输入相等。** 即使提交的运行数据被改写，筛查仍可能相同；原 `verify` 必须独立重跑，并可得 `inconsistent`。`bindings` 完成比较退出 0，包括有过期项；无效包头、缺项或损坏的末项绑定退出 2，无部分清单。`verify` 的 `verified/stale/inconsistent` 及退出码不变。筛查不自动批准、撤销或部分复用任何证据。

## 验证边界

- [来源专项](../../tests/factory-origin.ms)核对六处写入、预览缺失与错链、同制品换依据、相同程序不同组合、例外和恢复、未管理字段及轴承跨选项同值。轴承 `普通S` 与 `普通Z` 的钢球都为 `BALL`，但属于不同选项；不能按值合并。另查 [Q7 联合维护](../../tests/factory-joint.ms) 和 [试制绑定专项](../../tests/factory-trial-evidence.ms)。
- 在不带 `examples/` 的隔离目录使用交接包及原预览，Base 的来源清单、Service 的工时解释逐字节一致。以独立携带的控制计划和试制输入复跑 BCM，767,439 字节试制包和 15,549 字节复核报告与本轮改动前一致。缺中间预览、同制品错包、地址带额外表达式、把预览当包、最后一个证据文件错误均退出 2 且标准输出为空。
- 不处理自由工艺族、任意派生公式、未完成工程、人员授权或外部审批。没有新增执行 DSL、生产状态、数据库、IDE 入口或正式发布关系。离线复建与软件验证不代表真人交接或现场验收。
