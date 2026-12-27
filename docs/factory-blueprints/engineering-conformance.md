# 工程变更审查：哪些型号受影响，哪些需要重新试制？

[蓝图总表](README.md) · [联合维护](engineering-change.md) · [按清单试制与核验证据](engineering-trial.md) · [静态影响](product-families.md) · [复核库](../../mes/engineering-conformance.sls) · [命令行](../../scripts/engineering-conformance.ss) · [反例](../../tests/factory-conformance.ms)

**先按独立资料核对候选，再按控制计划逐条追溯试制范围。** 受影响不等于必须试制；当前没有在用型号也不等于目录还能继续用。工具只读本地有权使用的资料，不操作草稿、库存、运行或发布。控制计划是独立录入的本地工程检查表，不是执行 DSL、审批记录或生产指令。样本均为软件试验假设，无企业批准效力。

## 同一张单，三款受影响、一款需要试制

从仓库根目录运行，使用全新目录，避免重定向覆盖输入：

```sh
set -eu
d=$(mktemp -d)
f=examples/industrial
p=$f/joint
j() { ./scripts/swish scripts/engineering-change.ss "$@"; }
audit() { ./scripts/swish scripts/engineering-conformance.ss "$@"; }
j register "$f/bcm.scm" "$f/products/bcm.scm" "$f/products/bcm-current.scm" \
  "$p/bcm-sources.scm" > "$d/before.pack"
j prepare "$d/before.pack" "$p/bcm-first.scm" > "$d/first.plan"
j review "$d/first.plan"
j apply "$d/before.pack" "$p/bcm-first.scm" "$d/first.plan" > "$d/after.pack"
j verify "$d/first.plan" "$d/after.pack" > "$d/after.scm"
audit "$d/before.pack" "$d/after.pack" "$p/bcm-enhanced-control.scm" > "$d/report.scm"
# 负对照：旧厂未经换板，不能满足同一份目标资料
audit "$f/bcm.scm" "$f/bcm.scm" "$p/bcm-enhanced-control.scm" > "$d/negative.scm"
```

本例使用[换板变更单](../../examples/industrial/joint/bcm-first.scm)和[独立目标控制计划](../../examples/industrial/joint/bcm-enhanced-control.scm)。三款的 ICT 都由 14000 调到 13000 ms，在允许范围 12800–14000 ms 内。Base 另改投料、夹具、烧录程序和读回要求。对照报告：

| 查看 | 应见 | 不能推断 |
|---|---|---|
| `affected-products` | B-Base、B-Plus、B-Service | 不是实际在制、库存或召回清单 |
| `trial-triggers`、`trial-products` | 候选、程序、投料及检验项变化，合并后只有 B-Base | 只有这份计划如此规定，不是通用豁免；没有执行试制 |
| `results`、`failures` | 候选 8 项匹配；旧厂对目标计划有物料、夹具、程序、检验清单 4 项不符 | 工程定义相符不能证明实物、程序文件或测量合格 |
| `maintenance` | 两版联合包内容有变化，须结合原预览核维护决定 | 该报告不证明两包有共同来源，也不能替代 `verify` |

`audit BEFORE AFTER CONTROL-PLAN` 的前两项分别可为完整原生 Factory 或联合维护包。建议以核实过的起点包为 BEFORE，以便核对其未启用组合；外部改动可直接给 AFTER 传入可编译的原生候选。两包比较另核工程标识。每个输入只读一个数据表达式。**返回 0 仅表示报告生成成功，出现 `blocked` 也返回 0**；输入错误、跨厂、坏包等拒绝生成报告。报告不是 `apply` 所需的联合预览，独立检查不改变原有工具行为。

## 依据如何填写

先从图纸、工艺卡或控制计划固定适用厂、资料号、正整数版次、工艺、产出、工步、检查要求和试制条件。不要根据候选结果反向抄写合格标准。可参照[控制器原版专项](../../examples/industrial/joint/bcm-control.scm)及[减速机回厂全检](../../examples/industrial/joint/gearbox-control.scm)。

```scheme
(control-plan "工厂名称" "资料号" 1
  (retrial physical candidates program checks)
  (at "工艺版本" "产出料号" "实测工步"
    (cycle "ms" 12800 14000)
    (inspection "all" 1 "fixed")))
```

每个 `at` 必须指定一个不同的工艺与工步，以及至少一项要求。规则只核候选；原版用于追溯变化，不要求原版也满足新版要求。找不到目标、产出错误、未绑定或值不同都不能判匹配。相同工序名不会跨路线借用数据。

| 检查项 | 比较方法 |
|---|---|
| `cycle` | 原生工步 `cycle` 对毫秒闭区间。不是准备工时、实际节拍或产能 |
| `pool` | 目标工步指定能力的全部静态合格候选，按资源号、实物资产号、序列号三项精确核集合。多一个候选也不通过。没有实物绑定不能代填；不用于人员岗位 |
| `material` | 同一物料的单位、单位 BOM 数量和本工步解析后的一笔全量投料。仅适用于一次全量分配，不代替分站剂量、其他物料或实耗审查 |
| `allocation` | [P3 分站定额](engineering-parameter.md)：同工艺、产出和子件逐站列齐，核子件与产出单位、总量、本站量、时点、站位、来源工艺；不可与本组 `material` 混用。只核静态分配，自动试制转人工复核 |
| `program` | 程序号、版次、有序参数名、单位、上下限逐项相等。不是设备固件内容、写入记录或程序文件验真 |
| `standard` | 只核普通主检：标识、类型、版次、单位、上下限、量具及文件。不能用附加特性冒充主检 |
| `checks` | 核受控工序完整有序实测清单，按实际类别写 `standard`、`specification` 或 `continuity`。有文件时在量具后附规范化的 `(inspection-file 文件号 文件版次 摘要)`。与仅核主检二选一 |
| `inspection` | 核检验方式、样本数、固定或候选岗位方式，不证明检验员当班或现场执行 |

`retrial` 是该工程比较的**全局**触发清单，不限于 `at` 中的工步。可列 `cycle`、`setup`、`program`、`candidates`、`physical`、`checks`、`control`、`feeds`、`parts`、`standards`、`scopes`。相应字段改变才触发。`checks` 看工序解析后的清单，`standards` 看规范定义，`scopes` 看普通适用关系。未列出的字段不据此自动要求试制，更不自动视作符合。各触发项沿旧、新工程各自的 BOM 上溯并保留 `trial-scope`；无使用路径时不编造试制产品。上层成品按静态 BOM 保守列出，多路线不等于已选版。

## 怎样读结论

1. `blocked`：依据不符、现有 `audit-business-change!` 拒绝、普通实测规范内容变化却没有递增版次，或基线目录锁定的规范在候选中无法原样找到。先处置差异，再重新核查。即使报告同时列出试制范围也不是准许开工。
2. `retrial-required`：未发现上述拦截项，但控制计划触发了可追到成品的变化。重新试制仍需独立输入、复核和结果记录。
3. `unchanged`：比较的两份原生定义相同或两份包相同，且列明检查通过。不代表已验证全厂。
4. `within-cycle-plan`：仅限同版本原生工程、差异仅为工步 `cycle`、所有变更工时均有匹配依据且未触发试制。表示在本检查表范围内可以继续评审，**不代表直接采用或发布**。
5. `review-required`：其他情形，含只改变继承决定、混合包与原生输入、无使用者的依赖变化、没有依据覆盖的调时等。`unlisted-steps` 标出未列入检查表的变化工步，`uncovered-cycles` 单列缺工时要求的变更。工步已列也不等于每个字段都核过。

**工时在范围内，也可能失去配批伙伴。** 此时 `warnings` 的 `batch-partners-changed` 列待复核成品，`impact.batch-review` 列[关联工步、得失原因和各自版本的 BOM 路径](engineering-parameter.md#配批伙伴变更预警)。例如 A 的单炉周期从 10 改为 11 ms，B 保留 10 ms：直接影响可以只有 A，配批待核却包括 A、B。它不自动改动 `decision`、`affected-products` 或 `trial-products`。没有得失时不增加配批提示。

**按站判断 `feeds`，不因行内键序重试制。** 对计划已列的 `feeds`，[符合性审查](../../mes/engineering-conformance.sls)只排除同路线、同产出、同工步且同时证明 `feed-structure=key-order-only` 和 `effective-change=same` 的这一项。必须保持物料行序，每行 `part/station/sourceRecipe/qty/timing` 五键完整唯一且按名取值相同，并核实单位、分母、定额与分站方式。真实行变动或不能证明等价时保留原触发。其他工步、其他触发项、独立卡、演进和单元约束不变。仅改 BOM 而 `feeds` 原结构不变时仍应核对 `parts` 和相应条款，不自动增加触发类别。

- 控制器两面印刷补写默认 `feed`：`impact.operations` 保留原始差异，B-Base 和 B-Service 仍在 `affected-products`，但 `trial-products` 为空，结论 `review-required`。锡膏分配 60＋60 改 59＋61 仍触发 `feeds`，且两处不符，结论优先为 `blocked`。
- 删除同值 `dose` 可能不改变当前投料，却改了今后是否跟随 BOM，仍须工程复核。见[投料差异](engineering-parameter.md#投料差异怎么读)的 `impact.feed-review`。有效值相同或结构无法分类时，`warnings` 与试制清单列 `review-feed-difference`。`feeds-trigger` 只回答本站的 `feeds` 是否触发，不是全局试制决定、批准或实耗凭据。

`evolution` 区分前版比较拒绝 `comparison` 与候选自审拒绝 `candidate`。通过时如使用[替代批准](../inspection-sources.md)，`inspection-approvals` 列出原文；批准不使错卡变为符合，也不能代替发布写方逐历史窗口复核。

上述结论有优先级，阅读时还须检查 `impact.review`、`failures`、`standard-version-conflicts`、`evolution`、`trial-scope` 及 `baseline-catalog`。版本冲突是本地额外检查，不误报为运行内核拒绝。没有基线包时目录栏为 `not-provided`。有包时 `baseline-users` 只表示旧选择，`standard-drift` 只针对受管主检映射，`locked-drift` 包括目录全部锁定规范。`pool-changes` 是组合所需能力的潜在供给变化，不等于工序已具备某项现场资格。旧锁失效须另核维护资料的更新，不在此自动改版。

## 重点反例

- 同一资源 M38 换实物序列号，原 `impact.products` 可为空。另查 `physical-changes` 和两侧使用者可定位烧录站及 B-Plus；同样替换共用 M24 则涉及三款。设备候选、检验量具的静态使用不覆盖来料、维护、人员及历史派工。
- 三款均未选增强板时，Plus 读回规范升版仍破坏原目录复建。报告标出增强出厂组合，不能据此向三款现有产品虚发试制要求。单纯增加 P 夹具候选另列潜在变化，不等于规范失效。
- G2 报告层深从 800–1200 调为 850–1200 µm 并升版，主检硬度未改。完整清单可检出附检差异；按更新后的假设资料重核，沿 G2 → S3 指向 D-F、D-H，不含 D-R。
- Q7 的 G3 误装宽模时，模型仍可编译；独立要求窄模 FA 的检查失败。软件反例见[专项回归](../../tests/factory-conformance.ms)，非企业签认或独立工程师验收。
