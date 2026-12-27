# 工程查询｜反查检验规范、工序引用与改名范围

[语言工程评审及 L1–L8](../architecture/manufacturing-dsl-review.md) · [查询库](../../mes/engineering-query.sls) · [命令行](../../scripts/engineering-query.ss) · [专项反例](../../tests/factory-query.ms) · [影响比较](product-families.md) · [控制计划](engineering-conformance.md)

**要改一项检验要求，先分清哪里允许用、哪道工序要求测、有哪些上层成品，再由控制计划判断是否重试。** 这次实现前三项的只读查询。使用有权查阅的完整原生 Factory，在本地重新编译；没有接入现场、项目库或 IDE。输出含工程数据，不是脱敏报告。以下含 Q7 题解，不随参试题分发。

## 怎么用

在仓库根运行。单个输入文件只读一个数据表达式。这里的 `standard` 指 `execution` 下的普通实测规范，不是企业标准库、来料特性或所有同名字段。

```sh
set -eu
q() { ./scripts/swish scripts/engineering-query.ss "$@"; }
f=examples/industrial
q operation "$f/gearbox.scm" G2-R1 G2回厂检验
q standard "$f/gearbox.scm" G2报告层深 1
q standard "$f/bcm.scm" 工作电压 1
q standard "$f/bcm.scm" 工作电压 2
```

- **定位工序**：输入路线和工序名。`path` 为规范化的父链，`native` 是原生行，`ir` 是对应的编译行，`step` 为既有工程比较投影（含 `ordinal/candidates/checks`）。顺序用来比较，不作跨版本身份。没有原稿字符范围或产品族参数出处。
- **查普通规范**：省略末尾版次表示查输入中定义的版本，不代表最新发布版。`G2报告层深` 第 1 版是 `G2-R1/G2回厂检验` 的第一项附检，主检是表面硬度。`uses` 给出工序、产出、`primary/secondary` 和原生字段路径；`check` 序号从 1 开始，仅在本快照内定位。由产出沿 `reach.edges` 得 `G2 → S3 → D-H、D-F`，D-R 不在其中。输出保留每条可达父边，不枚举所有路径组合。
- **分开看策略**：BCM 有三处 EOL 以工作电压为主检；`recheck` 另指向统一复检配置。工序 IR 带出的 80 份复检配置不是 80 次本站引用。`reach` **只从普通主附检直接使用者出发**；不含复检策略的潜在涉及对象、在制或历史批次。
- **先读 `status`**：`found` 且 `uses` 为空才表示存在该普通定义但没有本站主附检引用。`missing` 表示未找到，`wrong-revision` 给出当前工程的 `available`，不退回其他版。`unsupported` 表示没有受控执行，或该名称仅命中批次规范、网络生成点对。后三种不提供普通 `uses`。`other-sources` 单列同名的 `specification/continuity` 使用位置，即使普通定义也存在。未试图追踪网络每个生成点的设计来源。

### 改前改后分开查

```sh
set -eu
d=$(mktemp -d)
a=docs/authoring-lab/reviewer
./scripts/swish scripts/product-family.ss render "$a/native.scm" "$a/catalog.scm" \
  "$a/old.scm" "$a/new.scm" G1 > "$d/new.scm"
./scripts/swish scripts/engineering-query.ss compare "$a/native.scm" "$d/new.scm" 宽宽
```

`compare BEFORE AFTER ID` 是两个独立的查找结果。`before` 仅 G2、`after` 为 G1 和 G2。**G2 原已使用，并不因为这次查询出现就需要重试。** 要比较全部变更仍用 `scripts/product-family.ss impact`，是否重试使用独立控制计划。前后图不能拼成一条路径。异名工厂拒绝；厂名相同不能证明属于同一工程，输入来源仍需独立确认。同号删除后重建、改名和移动的连续性不能从两个状态自动证明。

`scopes` 逐行保留 `applies` 及位置；`matches` 按产出、工步和显式路线限定列出匹配的普通检验站点，不是当前引用。Q7 加第二路线时，G1 的一条精确行只匹配指定路线；明确写 `"-"` 才能同时匹配两处并开放未来同名普通检验。重复或重叠行编译拒绝。`other-sources.file` 另列同名来源的文件或 `#f`，见[来源边界](../inspection-sources.md)。完整模型编译被拒时不返回查询结果，不能拿上一份工程的查询代替。

命令正常生成报告时退出 0，包括缺失、错版和不支持；非法输入或跨厂比较退出 2，不输出部分报告。命令不读联合维护包；要查包的有效原生结果，先按[联合维护工具](engineering-change.md)独立复建或核验，不用制品相等代替维护策略相同。

## 工序改名预审

**只改一条路线时，必须知道哪些位置应一起改，哪些同名位置必须保留。** [引用分析](../../mes/engineering-references.sls)只查一份已编译的原生 Factory。预演仅在内存构造确切变更并重新编译，不输出可应用的模型，不修改文件、项目或历史。可另交一份完整候选核对，不受理局部补丁。

```sh
q() { ./scripts/swish scripts/engineering-query.ss "$@"; }
f=docs/authoring-lab/reviewer/native.scm
q references "$f" G1-R1 测宽
q rename-preview "$f" G1-R1 测宽 终测
# 由工程师另备候选；不要把报告重定向到工程文件。
# q rename-check "$f" G1-R1 测宽 终测 candidate.scm
```

- `references`：查到返回 `found`，未找到返回 `missing`，不跨路线猜测。`declaration` 和 `references` 给出规范化父链、同类子项的一基序号、原字段和同一行的属性；`part` 为路线产出。序号只在这个快照内有效。`protected` 列其他路线中同旧名或拟用新名的工序；`reach` 从目标产出沿 BOM 上溯，不等于全部实际变更。
- `typed` 按元模型的工艺内 `ref op` 解析，包含返工、等待、专机、条件流转、并行与特性；`"-"` 哨兵不是目标。`permission` 按许可的规范、产出、工步和精确路线核对，`role` 为 `primary`、`secondary` 或 `#f`（仅许可）。批次规范、SPC、指导书、返工用料、应用实绩按各自路线定位。`unit-link` 查调用的路线；`fit-term` 要沿消费站该料的 `sourceRecipe` 找实测工序，不以消费工艺或同名特性匹配。
- `shared` 包括产品级整拼分离、旧名的广域许可及新名可能新增的广域许可命中。`matches` 列当前匹配，并不穷尽未来许可。即使只匹配一条也不擅自拆分。`unresolved` 包括规则对 `step` 旧名或新名的比较；尚未证明规则只供本站使用时，要求另审，不替换常量。其他事实、标题、物料标签和岗位名不视为工序引用。
- `rename-preview`：同名不变、同工艺内占名、共享、未判清或已声明企业标准采用时给 `blocked` 和 `reason`。其余情况只联动声明和确定引用，重新编译并核对基线→候选、候选自审。编译或演进拒绝会阻止该改名；有可编译预演时 `impact` 为**预期范围**，工序在原比较中表现为旧键消失、新键出现。`review-required` 仅表示可进入复核，不表示已改名或可发布。
- `rename-check`：通过上述预审后，完整规范化候选与预期逐值相同才是 `scope-match`。缺改、多改、单独升版或连带改标签都为 `outside-scope`，另列 `candidate-impact`。即使两份影响摘要相同也不认定原件相同。不能编译的输入、跨厂核对、空名和保留字 `"-"` 为输入错误。正常报告包括阻断和越界都可能退出 0，自动化必须读取 `status`。

[专项反例](../../tests/factory-references.ms)及[跨厂复核](../architecture/manufacturing-composition-review.md#32-名称解析比减少实体更能防止误改)覆盖以上边界。范围仅限当前规范化工厂，不反向改产品族、模板、标准包或生成字段，不检查外部图纸、独立控制卡、试制输入、历史版本和现场在制；这些资料的引用与批准仍须分别核对。规则与企业采用的保守阻断不表示所有同名站都实际受控。

**沿用旧资料时，请保留改名前的完整工程作为比较起点。** [控制器厂对照](../architecture/manufacturing-cross-references.md)中，六次改名分别核对都正确，但重新登记后，原来用于针床测试的工时依据调到了涂覆站。要核对原依据所指的工作、原名现在指向的工序及控制卡覆盖，不能仅凭 `scope-match` 或重新试制成功判定。可用[旧依据核对](engineering-basis.md)比较两个快照，并可选逐步核对改名链。

## 工具如何复用

`(make-engineering-query f)` 只接受成功编译的 Factory，每个对象绑定该编译实例；不按厂名、整数版本或摘要缓存。首次使用时分别建立工序关联、普通检验关系及 BOM 父表，后续在同一查询对象内复用。表不外发，查询行与私有数据分离。仅查父件不展开工序。重新编译后新建查询，不跨工程或运行合并。命令每次新建进程，复用收益仅在同一进程同一快照内成立。

- [工程影响](../../mes/engineering-impact.sls)保留 `engineering-impact`、`engineering-steps` 和 `engineering-downstream` 接口。`engineering-impact/queries` 收两侧查询，在同一份快照上核对原生、编译工序和 IR 的路线、产出、工序、顺序及一一对应，按旧字段顺序比较。默认路线、需求和额外审查仍由原工具判断。
- [符合性审查](../../mes/engineering-conformance.sls)为前后各建一次查询，复用工序、父表及检验使用位置。`query-check-parts` 保留原计划按有效检查清单核查的保守口径：普通定义变化时同名批次特性仍会进入审查范围，不能反推为普通规范使用；只改普通许可则按精确或广域选择器核实际普通引用。仅当实物变化时才另取两侧工序列表查使用者。计划、版次、实物、未启用组合及审批边界不变。
- [试制核验](engineering-trial.md)继续使用原接口。没有把候选当作实际派工，也没有改写执行、发布、原始日志或重放。单独调用旧的 `engineering-downstream` 不跨调用缓存。正式制品不含查询对象。

## 本轮软件证据与限制

- **L1–L5**：[专项](../../tests/factory-query.ms)逐项比三厂 212 个工序、67 处主检、89 处附检、156 行适用关系及源码与 JSON 重建结果。另有独立无单压片室、Q7 同名双路线、漏引用拒绝、同名不同来源、重复适用行、同键重建及改名；[网络专项](../../tests/factory-relations.ms)检验生成点不冒充普通规范；[默认路线专项](../../tests/factory-products.ms)保留顺序影响。缺失或重复定义由原编译器拒绝，没有向内核注入损坏的私有 IR。
- **L6–L7**：同值固定、未选组合、换序列号和派工凭据仍由[联合维护](../../tests/factory-joint.ms)、[符合性](../../tests/factory-conformance.ms)与[试制](../../tests/factory-trial-evidence.ms)专项检验。隔离对照使用本次变更前工作树，不是仅用 Git HEAD。Q7 和 BCM 产品族新旧双向、BCM 换 M38 序列号、D 层深升版双向共七组。每组按顺序写起点 `factory-datum`、`factory-ir`、`factory-package-text`、`engineering-steps`、两侧影响和符合性报告；新旧各 42 个值，2,433,724 字节，`cmp` 相同。另对返回值做破坏性修改再取数，原模型和查询均不变。这不是任意输入的等价证明。
- **L8**：在隔离副本加计数，D 层深变更做一次完整符合性比较，工序投影构建 4→2 次，父表 8→2 次，新增两次检验关系构建。未加计数的独立进程三轮，各做 100 次同一比较（不含读文件和工厂编译），进程 CPU 时间旧 492/462/453 ms、新 541/479/539 ms，中位数 **462→539 ms**。进程峰值常驻内存约 87–90 MB / 87 MB（含加载，非索引净占用）。同一层深查找，200 次每次新建查询的中位总 CPU 时间 205 ms，复用已建立查询 20,000 次为 67 ms。**完整单次审查未提速**；收益是可重复定位和来源解释，不能把小样本时间换算为人工节省或大厂性能。暂不引入长期缓存；若下一步优化，先量化关联校验与防修改复制成本。

这里的计数、文件对照和计时是专项实验，不叠加到 MAT 通过数。测试资料是设计假设，不是企业控制计划批准、独立人员或现场验收。后续 [P2 产品族与工时决定反查](engineering-origin.md)需要独立的联合维护包。编辑期身份和残缺提案恢复仍不属于本次实现。
