# 制造 DSL 语言工程评审：一项检验要求到底用在哪里？

**P0 评审稿，不是架构决策或实施记录。** 服务于工程师改制造方法、计划员核对方案依据、岗位按获准版本履约、分析者回查当时事实。首要建议：**先让两个工程工具用同一个只读查询，准确解释某项检验要求的使用位置和影响路径。** 不先建全厂通用图，不改 Factory，不把工程资料变成执行依赖。

[上位约束](../decisions/README.md#从整体目标判断局部方案) · [现有职责](system-map.md) · [制造方法试验](../factory-blueprints/README.md) · [工程交接设计稿](../ui-workflow/o2mes-2.0/10c-engineering-integration.md)

**后续进展**：[P1 离线查询试验与对照结果](../factory-blueprints/engineering-query.md) → [P2 展开与维护决定追踪](../factory-blueprints/engineering-origin.md) → [P3 工程参数约束和分站定额复核](../factory-blueprints/engineering-parameter.md) → [P4 未完成工程续作数据实验](../authoring-lab/proposal-probe.md) → [P4.2 多入口编辑冲突实验](../authoring-lab/proposal-review.md) → [P4.3 跨会话重比与回执核对](../authoring-lab/proposal-relay.md)。下文保留 P0 评审时的现状、待验证建议与反例；试验不改变生效决定。

**阶段复评**：[P1–P4.3 后的架构取舍与 IDE 接入条件](manufacturing-dsl-reassessment.md)。新增八种同制品策略、正文错配、定额双单位和重复待核反例；不是正式交付结论。

## 1. 为什么从这里开始

工程师改一项规范，至少会问四件事：哪里允许用、哪里正在要求测、哪些成品需要复核、哪批实物真的测过。四个答案的依据不同。当前编译器有足够信息回答前两问中的不少情况，影响分析和专项审查也已经复用了部分结果。缺少的是**把一次引用的对象、角色、依据和适用范围一起交给其他工具**的公共契约，不是缺少通用字符串搜索。

| 本轮只读计数 | 路线 | 工序 | 不同工序名 | 在本厂另有同名者的工序 | 不同「路线、工序」对 | 主检引用 | 附检引用 | 普通适用行 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| [Q7 垫片](../authoring-lab/reviewer/native.scm) | 3 | 6 | 2 | 6 | 6 | 3 | 0 | 3 |
| [BCM 控制器](../../examples/industrial/bcm.scm) | 8 | 80 | 33 | 80 | 80 | 32 | 21 | 53 |
| [D 减速机](../../examples/industrial/gearbox.scm) | 17 | 126 | 53 | 99 | 126 | 32 | 68 | 100 |
| 合计（按厂相加） | 28 | 212 | 88 | 185 | 212 | 67 | 89 | 156 |

- 按工序名跨路线查找，会遇到 **185/212** 道有同名者的工序。D 的“齿检”就有六处。三厂的 212 对在各自基线内唯一；这不证明改名、移动、同号重建后仍是同一对象。
- 只取主检会漏掉 **89/156** 处显式工序检验引用。反过来，遍历 IR 找同名规范又会多算：本轮读取 BCM 变更前、换板后、同值固定后三份既有制品，**每份 80 个 `control.recheck` 都是“工作电压”，而 `control.standards` 只有三个 EOL 使用它**。前者是统一换件及召回复检配置随控制数据带出，后者才是本站检验清单。不能删除前者，也不能报 80 个本站测量点。
- 在这三个原稿中，156 处引用均能找到同名、同产出、同工步的普通适用行。**行数相等是样本巧合，不是一对一契约**。下述 Q7 双路线变体能立即推翻它。

这些是对三种**拟议检索方法**的反例，不是声称现有产品已发生 185 次串线或 89 次漏检。样本不代表全行业分布。正文含参试题解，不发给未看答案的独立工程师。

## 2. 谁定义、谁解析、谁决定

以 `f052bc5` 加本地未提交工程工具为调查范围。Factory v27，编译器 30、规则 28、运行时 33。继承 ADR-001/002/004/005/008/010 的模型与复用能力，ADR-003/006/007/009 的执行和证据边界，以及 ADR-011/012 的职责分工。按 PDR-008/009 保留原生源码、图形建模、组件、联动修改、撤销、检查器和诊断；本轮没有替换任何入口。

### 2.1 已有的转换链

1. **工程决定 → 原生提案。** [产品族](../../mes/product-family.sls) `profile-table` 解析明确允许的组合，`change-part`、`binding`、`proposal` 对齐定额、适用关系及工艺。[工时决定](../../mes/engineering-cycles.sls) `cycle-state` 重放继承和固定历史，`cycle-worksheet` 投影整族。[工艺族](../../mes/recipe-family.sls) `expand-one`、`build-families` 复原路线并编译。[联合维护](../../mes/engineering-change.sls) `combine` 比较两种构建顺序下的原生值、IR 和制品全文。原生直接建厂不要求先登记族或维护包。
2. **原始表达 → 规范化结构。** [工作台](../../mes/workbench.sls) `project-model` 和 `project-compile-json` 支持源码与[结构投影](../../mes/representation.sls)。[工厂编译](../../mes/factory/model.sls) `compile-factory` 先经 [expand-libraries](../../mes/factory/business.sls) 展开受信库和标准简写，再由 [validate-instance](../../mes/metamodel.sls) 检查字段、基数、标识及引用。展开后的 `factory-datum` 不是带注释的原稿；一个 `apply-standard` 可对应多个展开项。
3. **结构 → 制造含义。** [make-source-index](../../mes/factory/organization.sls) 只收厂根下首字段类型为 `id` 的定义。工序、规范和关系行不应硬塞进这张根表。原编译器链接可选单元、行为、用料、控制和资源；[resolve-control](../../mes/factory/contract.sls) 解析普通主附检、批次附加规范和网络生成要求。`factory-ir` 展示链接后的工序，`asset-eligible?` 判静态候选，不判此刻空闲。
4. **编译结果 → 比较与核查。** [engineering-steps、engineering-downstream](../../mes/engineering-impact.sls) 已被[符合性审查](../../mes/engineering-conformance.sls)复用。由独立控制计划选触发项、核符合性；[试制核验](../../mes/engineering-trial.sls)另核覆盖与实际派工。没有依据时不能由候选工程生成自己的合格标准。
5. **发布与历史另有权威。** [factory-package](../../mes/factory/manifest.sls) 输出 `manifest/schema/ir/ontology`，规范化模型参与摘要计算，**不是包内独立的完整原生模型字段**。[日志](../../mes/journal.sls)另存模型并比对绑定，[发布窗口](../../mes/factory/evolution.sls)另存 `model` 与 `package`。精确复建须保留所需原模型、制品及版本上下文；显示摘要不能代替全文。工程工作表既不从日志推回，也不是重放条件。

### 2.2 元模型能解决多少

按 [factory.scm](../../metamodels/factory.scm) 直接逐实体计数：146 类、480 个 `field`，67 类首字段为 `id`；厂根 24 种直接子项中 19 种符合根索引条件。195 个 `ref` 中，84 个只列字符串常量，111 个含实体类型，其中 12 个还允许字面量。另有 105 个 `text`，并非都是自由说明。

`validate-instance` 先索引同一容器的直接子项，按当前和外层索引判断各候选类型是否存在，要求命中的**候选选项**恰为一个，常量也参与匹配。不能改成全厂同名优先、最近同字符串优先，或假设每个 `ref` 都产生对象边。它返回规范化数据，不返回逐处绑定记录。

| 例子 | 结构检查能说明什么 | 还须向谁取证 |
|---|---|---|
| `op.rework`、`route-if.to`、`wait-limit.target` | 本路线可见的 `op`；回退还可取 `-` | 工艺编译核前后顺序、必经性与允许的行为；实际路径看运行记录 |
| `feed.sourceRecipe` | 指定路线存在，或 `-` | 编译核产出和绑定一致性；[component-versions](../../mes/factory/flow.sls) 核工单版本及钉住的来源。默认、候选、已选、实耗分开 |
| `control.standard`、`check.standard` | 两者都是 `text`，不是 `ref standard` | `resolve-control` 才能跨到 `execution` 的规范，识别空标记、主附检及生成要求 |
| `applies` | 规范、物料为引用，工序是文本 | 按规范、产出、工步匹配，不带路线；不可按同一父链规则替代 |
| `execution.recheck` | 复检规范引用 | 统一策略与本站清单分开；[换件复检](../../mes/factory/lineage.sls)看实物、轮次及凭据 |
| `need`、`require`、`applies` | 关系行未必有独立 `id` | 在快照中保留父链、关系角色、业务键及出现位置；相同键有多行时不能猜一行可编辑 |

因此仅从元模型自动扫 `ref`，既找不到这 156 处工序直接声明的检验引用，又会把纯枚举误当定义。应复用结构规则和领域解析结果，不在元模型外再维护一份完整语法表。

## 3. 三条反查路径

### Q7：删一行适用关系，另一条路线为何报错？

原稿 `G1-R1/测宽` 与 `G3-R1/测宽` 用窄宽，`G2-R1/测宽` 用宽宽。三站共用量仪 V7，但量仪相同不代表要求相同。按[既有 S1–S6 隔离记录](../ui-workflow/o2mes-2.0/10-proposal-checks.md)给 G1 追加同名工步的第二条路线，记 G1 测宽的窄、宽适用行为 N、W：

| 操作 | W 按产出和工步可匹配 | 实际声明以 W 为主检的 G1 路线 | 工程后果 |
|---|---|---|---|
| 两条都用 N，只加 W | R1、R2 | 无 | `scopes` 变，`operations/products/review` 均空；不能报告没有变更 |
| 保留 N、W，仅 R1 换主检 | R1、R2 | R1 | 仅 R1 的测宽改变；W 不专属于 R1 |
| R1 换主检，同时用 W 替掉 N | R1、R2 | 提案中为 R1 | R2 仍需 N，整厂拒绝。不能给失败提案出具成功链接结果 |

**边界：** [诊断](../../mes/studio-diagnostics.sls) `location` 只翻译列明的编译诊断，`make-range-reader` 对原文逐层唯一命中；[前端](../../web/compile-diagnostic.js)只核对路径和原文。适用性拒绝并不自动拥有结构化定位。V7 被删除时，`physical.equipment` 是结构引用错误；给 V7 填未知位置不能让它成为有效对象。将 G3 的窄模换为宽模却可能合法，须看[独立夹具要求](../../tests/factory-conformance.ms)而非增加一条按厂名拒绝的规则。

### BCM：换板、改工时与验证夹具，是三个判断

- **从决定向下。** [目录](../../examples/industrial/products/bcm.scm)和[第一张变更单](../../examples/industrial/joint/bcm-first.scm)把 Base 改为增强出厂。贴装板参数同时写 `need` 与单板赋码的 `feed`；夹具写 `require`，程序写 `program.code`，构建号规范写读回主检和 `applies`。六处原生写入之外，M38 是通过能力解析到的候选，不是目录直接写入的资源号。另有三条 ICT 工时变化。
- **从实物向上。** 先找实物绑定，再查资源及所供能力、工步合格候选、路线产出和上层成品。既有包中 P 烧录夹具要求从仅 Plus 变为 Base、Plus；三条 ICT 从 14000 改为 13000 ms。[专项控制计划](../../examples/industrial/joint/bcm-enhanced-control.scm)触发 `candidates/program/feeds/checks`，三款受影响，只有 B-Base 待重试。M38 换序列号时，资源号没变，单查 `impact.products` 可能为空；必须另看旧新实物绑定。新增 M39 仅说明候选变化，不能证明派到过它。
- **从证据向回。** [既有试制记录](../factory-blueprints/engineering-trial.md)中 Base 四台烧录使用 M38。`trial-agenda` 要求用到的设备来自候选增量和实物变更；`run-case` 另从派工、凭据、实耗及检验记录核对。[原始事务走查](../ui-workflow/o2mes-2.0/10c-integration-checks.md)中 `@B5` 烧录令牌 305，读回令牌 311；读数事件 314 不能提前显示下一笔 315–318 中的接受结论。控制计划行序不是事件顺序。
- **从下次维护反证。** [同值固定](../../examples/industrial/joint/bcm-pin.scm)后，代次 2、3 的制品全文相等，维护包不同；旧证据针对新包为 `stale`。若只用 IR 作缓存键，会把 Service 固定的 13000 误当可随默认值变化。[后续改默认](../../examples/industrial/joint/bcm-defaults.scm)应得到 ICT `[12800,12800,13000]`。未启用组合的旧规范锁也能失效，不得把潜在使用者列为已使用者。

### D：主检不变，为什么仍要复核两款成品？

在 `G2-R1/G2回厂检验`，主检是表面硬度，`G2报告层深` 是附检。本轮从原生 `need` 反查得到 `G2 → S3 → D-H、D-F`，`S3R → D-R` 是另一支。既有[附检专项](../../tests/factory-conformance.ms) `conformance-secondary-measurement-and-parents` 把层深 800–1200 改为 850–1200 µm 并升版。旧计划 `checks` 不符；更新假设依据后出现 `checks`、`standards` 两个触发原因，但只有两款成品，不是四项试制。它们是静态复核范围，不是已生产批次的召回范围。

反向保护也要查完整路径。`S1` 被三款使用，D-R 还用 `S2R、S3R`。仅保护 S2R 不能保护 D-R。按[五条轴系路线限定的调时试验](../ui-workflow/o2mes-2.0/10a-coordination-checks.md)，D-H 与 D-F 所用轴系相同，因此不能只靠这些共同工时让 D-H 改而 D-F 不改。应返回冲突路径，不隐式拆族或给某型号制造例外。

## 4. 哪些应共享，哪些相似但不能合并

| 现有实现及观察 | 判断与最小处理 |
|---|---|
| `engineering-impact.steps` 按每条路线的游标将 IR 行与 `recipe-ops` 配对，再用 `(recipe,op)` 比较；`engineering-change.check-impact!` 另扫原生工序；`engineering-conformance.entry`、`engineering-trial.where` 也按路线和站点查找 | **优先共享同一快照内的定位。** 返回原生行、带身份的解析行和顺序，核路线、产出、工序与一一对应。不能只保留 IR：原生不变保护和有效结果不变保护是两项检查。现有遍历顺序一致，游标错配是演进风险而非已发生事故 |
| `engineering-conformance` 调 `engineering-impact` 后又为两侧各取一次 `engineering-steps`；`trial-scope`、`physical-reach`、`trial-agenda` 都调 `engineering-downstream`，每次在函数内建立父表 | **已有共享算法，可复用一次构建结果。** 比较一次，两侧合计四次 `steps` 可试减至两次；每侧一个父表，按不同起点分别查询。先测构建次数和内存，不能据此推算真人效率 |
| `resolve-control` 确认适用性，`trial-scope` 以规范号或三元组回查，`used-ids` 另合候选与量具 | **共享有哪些使用、以什么角色使用。** 保留主检、附检、生成要求、复检、候选与量具的区别；未解析或类型不支持不能报零。计划是否触发仍由符合性层判断 |
| `engineering-change.dependencies` 从模板扫描参数写入位置，`cycle-state` 记录继承，`profile-risks` 回看基线全部组合 | **只共享来源定位，不合并结论。** 模板序号是说明，不是编辑身份；参数→位置不是成员→实际展开来源。未选组合不是工序事实，独立依据不能从目标目录重造 |
| [前端 allocations](../../web/coordination-model.js) 与 `model.inputs/check-inputs` 都处理同料 `feed/dose` 和默认投料 | **存在规则漂移风险，未证实错算。** 前端保留未完成提案编辑；完整候选以编译器为准，加同输入对照。BCM 两面各 60 mg 锡膏合计 120，不能当两次全额。当前 `material` 专项只认单站一笔全量，不能把分次用量自动判合格 |
| [governance.impact/review-scope](../../mes/governance.sls) 关注顺序、治理审查及在制，合看前后对象作保守闭包；工程影响分别沿前后 BOM 追溯 | **不可共用一个受影响名单。** 前者防漏审，后者须能解释某一版存在的路径。例如旧版只有 X→Y，新版只有 Y→Z，不能宣称任一版都有 X→Y→Z。也不能用较窄工程结果缩小发布审查 |
| `asset-has-pool?`、`asset-eligible?`、实际派工与试制 `observe` | **分别保留。** 能力供给、静态合格、当时满足条件、实际被派、证据合格是五个问题。权限不因有关系路径而扩大 |

### 一种新语义要改多少地方？

按 v27 [通断与原件委外](../factory-blueprints/engineering-relations.md)回查**现有具名实现触点**，不把一次混合提交的文件数算作单一功能成本。下表按不同文件计，同列重复只算一次；不含文档、示例、共用版本号、通用基础设施和测试。是可核查的下界，不是每次扩展的强制清单或工时。

| 责任 | 通断网络 | 原件委外 |
|---|---|---|
| 声明、解析、工艺校验 | `metamodels/factory.scm`、`mes/factory/contract.sls`、`model.sls` | 同左 |
| 演进与结果投影 | `mes/factory/evolution.sls`、`analysis.sls` | 同左 |
| 新的运行保管责任、转序、对账与岗位结果 | 沿用现有程序和逐项检验，不另设通断执行器 | `mes/factory/flow.sls`、`domain.sls`、`mom/outside.sls`、`mom/fulfillment.sls`、`operations-report.sls` |
| 接入 | 沿用测量入口 | `adapters/operations.json`、`policy.py`、`station.py` |
| 具名实现文件下界 | 5 | 13 |

两项共用五个位置，不能相加当 18 个独立文件。另查[关系专项](../../tests/factory-relations.ms)、[委外岗位权限](../../tests/selection_gateway.py)。`gearTrain/outsideProcess/continuity` 的投影键与演进枚举有重复登记，适合先加一致性检查；工艺合法性、升版规则、保管权和读取权限不可由同一份登记表自动裁决。**先判断新增的是可展开的要求，还是一种过去无人记账的制造事实。** 仅增加现有语言内的产品组合，不应修改受信内核。

## 5. 建议的最小试验（未实施）

### 5.1 只回答有限问题

在模型与编译职责内，从一份**已成功编译**的工程生成临时只读查询。由工程比较及控制计划审查分别试用，先与旧实现并行对照，不接生产、保存和 IDE。无需数据库、服务、通用图框架或 Lisp 脚本入口。

| 查询 | 最少输入和返回 | 不能推断 |
|---|---|---|
| 定位工序 | 绑定到工程快照的路线、工序 → 原生父链、产出、顺序、唯一对应的链接结果 | 不能按名称回退第一条；不同快照的相同业务键不自动证明延续 |
| 反查检验要求 | 规范来源、标识、版次 → 直接主附检使用、适用关系及匹配范围、独立复检角色，返回每条依据位置 | 不把同名文本、生成项或全局复检当本站要求；匹配不等于引用 |
| 解释影响 | 从每侧发生变化的使用点分别取产出 → 直接父件边、可到达的成品及理由。保留多父边，按需展开路径 | 不拼旧新路径，不以全部候选路线代替工单选版，不自动触发试制 |

**身份和失败约定（拟议）：** 快照包含来源上下文与完整模型、编译结果绑定，不用厂名、整数版号或显示摘要独立寻址。定义按种类、所属父链和原键定位，关系行另保留该快照内的出现位置；顺序是可比较的值，不是跨版本身份。跨版本只有显式维护记录才可证明移动、改名、删除重建的延续关系；无记录只比较两个状态，必要时说明身份不可判定。编辑期临时身份不写入 Factory。明确区分查无此定义、已覆盖但无使用、歧义、来源缺失和不支持；外部读取先鉴权，不借错误或计数泄露无权对象。

**范围防误用：** 第一轮只承诺受控工程普通规范，且把复检策略单列。批次、通断等生成来源没有映射时，受影响的查询必须显式标不完整或交还原工具，不返回看似完整的空集。没有族包可查原生定义，但不能回答谁选了组合；没有原始源码不能猜字符范围；缺运行授权不返回实绩。失效或未完成设计继续走原诊断路径，不能借上一版结果宣称当前有效。

### 5.2 试验的通过与停止条件

以下是**未来查询**的验收，不是本轮新通过的用例。先手写预期，再与现有工具逐字段对照。预期不能由被测索引反推。

| 编号 | 反例与必须保留的结果 |
|---|---|
| L1 | 三厂逐项对上表，另造异号、无单、无布局和无单元的合法小样本；同名异路线、异厂同号不得串用。重复或缺失链接时停止提供该结果 |
| L2 | Q7 S2 中 W 有两个匹配点、零当前主检使用；S5 为两个匹配、一个使用；S4 不得产生已编译快照。删除 V7、残缺引用保持原诊断 |
| L3 | BCM 工作电压三个本站要求、一个全局复检配置；不得把 IR 的 80 份展开当 80 个独立定义。附检不漏，通断与批次项要么有明确来源，要么显式不支持 |
| L4 | D 层深变更保留两个触发理由、G2→S3 和两支父边；D-R 不入列。拆开的新旧路径不拼接；共用 S1 的变更不能漏 D-R |
| L5 | 交换同产出路线仍能报告默认路线变化。改名、调序、删后同号重建分别检验；内容完全相同且缺少操作记录时，不能声称已识别重建 |
| L6 | 同制品不同维护决定不能复用旧依据；未选组合漂移不制造当前用户；换序列号仍由实物审查发现。只读结果不能代替策略保护、独立图纸和实际派工 |
| L7 | 每次重建顺序确定；源码和 JSON 同一合法工程的语义结果一致。查询前后 `factory-datum`、`factory-ir`、`factory-package-text` 全值不变，旧报告无未解释差异。关闭查询仍能编译、运行和按原窗口重放 |
| L8 | 记录两工具调用次数、构建耗时、峰值内存、重复查询成本与未覆盖项。若只能做出第三套规则、丢查错位置、放松拒绝或污染发布和历史，停止抽取。若仅需已有函数的薄封装，不另设长期索引 |

**下一步顺序取决于试验。** 先证实 L1–L8 所需的定位与角色查询；再研究从 Base 六处写入反查组合、成员、参数、依据与代次，记录一个决定写多处和一个输出依赖多项输入，生成值只读。之后再比较工时、分次定额、检验限值三类约束，分别验证单位、继承、守恒及版本。未完成设计续作独立试验与 IDE 接入另行确认。没有证据支持直接重写编译器或升级执行契约。

## 6. 工业与 Lisp 经验如何落地

以下是设计借鉴，不是合规声明。外部资料主要依据前期公开检索片段，并非全部原文逐页核验。本轮判断可由上面的仓库反例独立检验。

- [Teamcenter 制造规划](https://www.siemens.com/en-us/products/teamcenter/solutions/manufacturing-process-planning-data-management/)与 [Windchill 上游变更传播](https://support.ptc.com/help/windchill/r13.1.2.0/en/Windchill_Help_Center/mpmlink/ExpMPM_PropagatingUpstreamChanges.html)：把产品结构、工艺分配、改版差异和复核责任连起来。对本项目是能解释用料落点和影响路径，不是复制一套 PLM 主数据。
- [OPC UA ISA-95 Job Control](https://reference.opcfoundation.org/specs/OPC-10031-4/4.1)：分开定义、订单要求与执行回应。资源池不是派工，指定程序不是实测证明。
- [Racket syntax-spec](https://docs.racket-lang.org/syntax-spec-v3/Specifying_languages.html) 与 [Check Syntax](https://docs.racket-lang.org/tools/Check_Syntax.html)：显式描述绑定、使用和作用域；展开消失的引用也需留来源。对应 `control.standard` 跨层解析及 `apply-standard` 展开，而不是把任意宏交给工厂运行。
- [Scheme Nanopass](https://nanopass.org/) 与 [Clojure Spec](https://clojure.org/guides/spec)：按转换写输入、输出、不变量和负例。保留单一正式制造 IR；性质测试能证明重建一致，不能证明图纸正确。

## 附：只读复核方法

在仓库根使用 Chez Scheme。下段仅对三份指定原稿做结构计数，要求各站都有 `control`，不加载工程脚本、不编译、不解释网络或批次。输出依次为路线、工序、不同名称、同名工序数、路线工序对、主检、附检、适用行、能匹配普通适用行的引用数。

```sh
scheme -q <<'SCM'
(import (chezscheme))
(define (rows k xs) (filter (lambda (x) (and (pair? x) (eq? k (car x)))) xs))
(define (distinct xs)
  (fold-left (lambda (a x) (if (member x a) a (cons x a))) '() xs))
(define (scan file)
  (define root (cdddr (call-with-input-file file
    (lambda (p) (let ([x (read p)]) (assert (eof-object? (read p))) x)))))
  (define rs (rows 'recipe root))
  (define ops (apply append (map (lambda (r)
    (map (lambda (o) (list (cadr r) (caddr r) (cadr o) (list-tail o 8)))
         (rows 'op (cdddr r)))) rs)))
  (define names (map caddr ops))
  (define scopes (rows 'applies (assq 'execution root)))
  (define (checks o) (rows 'check (or (assq 'inspection-plan (cadddr o)) '())))
  (define (uses o)
    (let ([s (caddr (assq 'control (cadddr o)))])
      (map (lambda (id) (list 'applies id (cadr o) (caddr o)))
           (append (if (equal? "-" s) '() (list s)) (map cadr (checks o))))))
  (define refs (apply append (map uses ops)))
  (define extra (apply + (map (lambda (o) (length (checks o))) ops)))
  (define (shared? k) (> (length (filter (lambda (x) (equal? k x)) names)) 1))
  (write (list file (length rs) (length ops) (length (distinct names))
    (length (filter shared? names))
    (length (distinct (map (lambda (o) (list (car o) (caddr o))) ops)))
    (- (length refs) extra) extra (length scopes)
    (length (filter (lambda (x) (member x scopes)) refs)))) (newline))
(guard (e [else (display-condition e) (exit 1)])
  (for-each scan '("docs/authoring-lab/reviewer/native.scm"
                   "examples/industrial/bcm.scm" "examples/industrial/gearbox.scm")))
SCM
```

BCM 另按[联合维护](../factory-blueprints/engineering-change.md)、[符合性](../factory-blueprints/engineering-conformance.md)及[试制记录](../factory-blueprints/engineering-trial.md)的资料名核对既有 `before.pack/after.pack/pin.pack`。取包第八项的 JSON，读取 `ir` 字符串中 `factory-ir` 的第二项，逐站分别统计 `control.recheck.id` 与 `control.standards[*].id`，不要按全文出现次数计。比较第八项全文与整个包，另读 `report.scm` 和 `stale.scm`。本轮没有重新产生试制事实。临时文件不是交付依赖，重新生成须有隔离验证授权。

本轮新证据为原稿、元模型、既有包和报告的只读核对；其余引用为源码、既有测试断言和早期试验记录。未实施公共查询，未验证真人效率、实际 IDE、企业图纸或现场结果。联合工程工具、试验设计稿和本评审尚未随上述 Git 基线交付。
