# 工程试制：换板后，哪几件实际用过新夹具？

[蓝图](README.md) · [静态审查](engineering-conformance.md) · [联合维护](engineering-change.md) · [离线库](../../mes/engineering-trial.sls) · [命令行](../../scripts/engineering-trial.ss) · [回归](../../tests/factory-trial-evidence.ms) · [批量筛查旧凭据的输入绑定](engineering-origin.md#哪些旧试制凭据已失效)

**只看履约数不够。** 静态审查给出需要试制的成品；独立场景提供输入；内核在新的内存账本中执行。工具按工步、在制件和派工令牌关联实耗、程序、测量与决定，再按完整事务恢复。接手人用自己保管的工程、依据和输入重新执行，比较全部记录。这里的“实际派工”仅指仿真中真正发生的派工，不是车间事实。

`agenda` 若出现 `warnings` 中的 `batch-partners-changed`，请另核[配批关系](engineering-parameter.md#配批伙伴变更预警)。提示不增加必试成品，不改变试制议程状态，也不作为试制事实写入 `engineering-trials-v1`。`verify` 复核原证据；要看当前预警须重新运行 `agenda` 或符合性检查。单工单试制不是跨单合炉验证。

Factory v28 需重新生成证据包。工序 `readings` 的来源类别、规范版次和文件身份来自该轮有效方案，见[检验来源](../inspection-sources.md)。重新发起试制或以当前资料重验要重新核查工程条件；不要把它与按原发布窗口回放已发生事实混同。

## 复核控制器换板

在仓库根、隔离副本内，先运行[符合性示例](engineering-conformance.md#同一张单三款受影响一款需要试制)，保留该 shell 的 `d`、`p`、`j` 以及独立原预览。检查 `report.scm` 的审查项和 `first.plan` 的出处；联合包内部自洽不代表这个变更单获批。下面的输出均须使用新文件名，不要重定向覆盖输入。

```sh
t() { ./scripts/swish scripts/engineering-trial.ss "$@"; }
cp1=$p/bcm-enhanced-control.scm
inputs=$p/bcm-trial.scm
t agenda "$d/before.pack" "$d/after.pack" "$cp1" > "$d/agenda.scm"
t run "$d/before.pack" "$d/after.pack" "$cp1" "$inputs" > "$d/base.evidence"
t verify "$d/before.pack" "$d/after.pack" "$cp1" "$inputs" "$d/base.evidence" > "$d/verified.scm"
```

[控制计划](../../examples/industrial/joint/bcm-enhanced-control.scm)和[试制输入](../../examples/industrial/joint/bcm-trial.scm)是独立编写的软件验证假设，未取得企业批准。输入依据增强板方案提供来料、实测、烧录及收货刺激，不从候选限值反算读数。`samples` 提供数值和单位；仿真适配器按当轮测量任务补齐资源、版次并提交，不能当作外部仪器证明。

| 复核位置 | 本例结果 | 边界 |
|---|---|---|
| `agenda` | 三款静态受影响；只有 B-Base 需要试制。四个工步，要求实际派到 M38 | 不是三款都试过，也不代表获准开工 |
| `runs` | B-Base-01，4 台，762 个事件、333 笔事务，按原场景履约并对账 | 不是设备联调或人员验收 |
| `stations → observations` | 四个不同在制件，各耗 1 板 SMT-P；软件烧录均派 M38，核 FLASH-P 版 1、供电实参；读回各为 42 版且同轮接受 | 序列号从候选实物绑定核对，不证明现场扫描；程序凭据不证明实际固件内容 |
| ICT | 设计节拍 13000 ms 落在规定区间，单件派工时长 15000 ms 含准备 | `cycle` 校验定义，派工时长、实测工时和产能不是同一量 |

**同制品也可能不是同一工程决定。** 下例只固定继承策略，原生制造内容未变。旧包对原输入仍能复核；换到新联合包后应退出 2，报告 `stale`，`changed` 和 `same-artifact` 都列 `candidate`。这表示不自动沿用，不判定必须重做实物试制。

```sh
j prepare "$d/after.pack" "$p/bcm-pin.scm" > "$d/pin.plan"
j apply "$d/after.pack" "$p/bcm-pin.scm" "$d/pin.plan" > "$d/pin.pack"
rc=0
t verify "$d/before.pack" "$d/pin.pack" "$cp1" "$inputs" "$d/base.evidence" > "$d/stale.scm" || rc=$?
test "$rc" -eq 2
grep -q 'stale' "$d/stale.scm"
```

## 范围和结论

- 清单与缺口按[同一逐站触发规则](engineering-conformance.md#怎样读结论)生成。G1 真换料、G2 只变投料行内键序时，两者都受影响，但此次 `feeds` 只要求 G1，不会因全局存在 `feeds` 又要求 G2 的用料凭据。其他条款照常核验。
- [P3 分站定额](engineering-parameter.md)的 `allocation` 只核设计，不证明本轮各站分次实耗。计划中含该项时，在 `gaps` 列明工艺、工步与 `allocation`；即便 `feeds` 不在触发清单，也不能自动通过。静态阻断仍优先。
- `agenda BEFORE AFTER PLAN` 接受两份原生 Factory 或联合包，重新计算[符合性](engineering-conformance.md)，不接受手改的静态报告。`blocked` 优先，`manual-review` 表示缺条款、触发类型未支持或缺受控运营条件；`no-trial-listed` 仅表示未列出任务；`ready` 才能尝试运行。生成清单成功退出 0 不代表条件具备。仍需查看完整静态报告中的版本冲突、未覆盖项、上游目录与额外审查。
- `run BEFORE AFTER PLAN SUITE` 使用 `(trial-suite "资料号" 正整数版次 (case "试制项" "成品" "工单" 正数量 (scenario ...)) ...)`。每个待试成品恰一项、标识唯一、每项一个新账本和一张工单。清单按候选 BOM 追到相关 `at` 条款；实际必须走到这些工步。候选池新增资源、换绑实物需在相关工步至少派到一次；仅在允许列表不够。触发项支持 `cycle program feeds candidates physical checks`；其他变化一旦被计划触发须人工复核。工具不能证明控制计划本身充分。
- 每个列明工步要求不同在制号的单件正常报工，件数等于成品数，同路线各站为同一组在制件。要求的用料为一次全量扣账，程序实参按有序名称、值域和单位核对。复用 `factory-result` 的派工与质量历史复核，受查站有读数则要求未更正、同令牌接受，整单不得返工或报废。多路线择一、多件配比、合批、分次实耗、返工及更正等复杂路径不作为本工具的自动通过依据。未列工步不作专项保证；不证明跨路线逐件装配谱系、所有夹具组合或长期稳定性。
- `run` 全部成功才写一个 `engineering-trials-v1` 数据表达式。含完整起点和候选、对应制品全文（含规范化模型、IR 和执行版本）、控制计划、场景、清单、观察及完整事务。失败时不输出部分包，另行保存原提交及错误，保留失败历史。文件包含完整工程与试制数据，不是脱敏材料，不向未获授权者分发。
- `verify BEFORE AFTER PLAN SUITE EVIDENCE` 必须从独立保存的四项输入出发。绑定变化返回 `stale`，列 `baseline candidate control-plan suite` 中变化的项；绑定未变则重新执行并逐值核对，缺事务、换轮次、重复结果等返回 `inconsistent`。两者均退出 2。只有 `verified` 退出 0，表示原软件试验可复现；非法输入或运行失败也会非零退出，不能按退出码推断具体原因。全部资料一同被替换无法鉴别，不提供认证、签名、企业审批、发布或免试制授权。

**旧包不自动沿用。** 只改变离线触发政策也可能改变清单。用同一组 Q7 输入分别按调整前后规则核验：只变行内键序时，原 `ready` 变为 `no-trial-listed`，旧包再验不具备试制条件；另有节拍触发时，原 `cycle feeds` 变为 `cycle`，即使日志不变也返回 `inconsistent`。两组 `bindings` 均为 `same-inputs`，旧包 `verify` 均退出 2。保留原件和原结论，不删改封存字段；按当前清单独立核查，仍需试制时另存新包。见[试制证据反例](../../tests/factory-trial-evidence.ms)。

[组织者专用 Q7 资料](../authoring-lab/README.md)另有垫片控制计划及输入，原生工程试验 24 个事件、9 笔事务。只更换输入和工程，不改试制工具。不要将复核答案、试制包或测试程序发给参试者。
