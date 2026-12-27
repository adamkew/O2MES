# 同一条工艺上的产品改型与调时｜离线联合维护

[四厂蓝图](README.md) · [工艺族](recipe-families.md) · [产品配置与影响范围](product-families.md) · [工具](../../scripts/engineering-change.ss) · [联合维护库](../../mes/engineering-change.sls) · [回归](../../tests/factory-joint.ms) · [独立设计依据与重试制范围](engineering-conformance.md) · [反查展开字段和设计决定](engineering-origin.md)

**工程师可以在同一张变更单中改型号组合、多个工步的默认工时和各型号的固定例外。** 同一型号可在一道工序继承，在另一道固定；恢复继承时按该工步最新默认值。适用于同厂、封闭选项目录、受管产出单一路线、固定工序结构。工时仅指原生 `op.cycle`（毫秒）。既可以只改组合，也可以只调时；不把两张过期表直接拼起来。

**重登记不等于延续旧工程。** 若工步曾改名或旧名被复用，请另存原工程、预览与工时研究，先核原工步的工作内容和每个成员的实际对应，再决定能否沿用依据。原值、依据号和成员都相同仍可能指错站。先用[旧依据核对](engineering-basis.md)对照受管工时、独立卡和原站去向。见[针床与涂覆的 14 秒反例](../architecture/manufacturing-cross-references.md)。

这是本地工程提案工具，不是正式项目保存、版本批准或生产发布。无需订单、库存和仿真场景。输入为本地有权使用的完整工程资料；工具不负责权限、签名、文件锁或多人并发。样本是工程假设，不是厂方确认的参数。

## 从控制器换板到接手再改

从仓库根目录操作，按顺序执行。所有输入均为**单个数据表达式**。输出到标准输出，不改输入文件。应使用新目录，失败即停；不要重定向回输入文件，Shell 会在工具启动前截断文件。预览文件包含前后两份工程，不能作为脱敏报告外发。

```sh
set -eu
d=$(mktemp -d)
f=examples/industrial
j() { ./scripts/swish scripts/engineering-change.ss "$@"; }
j register "$f/bcm.scm" "$f/products/bcm.scm" "$f/products/bcm-current.scm" \
  "$f/joint/bcm-sources.scm" > "$d/start.pack"
j show "$d/start.pack" dependencies
j preflight "$d/start.pack"
j prepare "$d/start.pack" "$f/joint/bcm-first.scm" > "$d/first.plan"
j review "$d/first.plan"
# 核完原值、保护项、实际影响及未选组合的依据，再决定是否采用
j apply "$d/start.pack" "$f/joint/bcm-first.scm" "$d/first.plan" > "$d/first.pack"
j verify "$d/first.plan" "$d/first.pack" > "$d/checked.scm"
j rebuild "$d/first.pack" > "$d/first.scm"
cmp "$d/checked.scm" "$d/first.scm"
# 下一位工程师只需当前包和新变更单即可继续，不依赖原样例文件
j prepare "$d/first.pack" "$f/joint/bcm-second.scm" > "$d/second.plan"
j review "$d/second.plan"
j apply "$d/first.pack" "$f/joint/bcm-second.scm" "$d/second.plan" > "$d/second.pack"
j verify "$d/second.plan" "$d/second.pack" > "$d/second.scm"
```

- [原始依据](../../examples/industrial/joint/bcm-sources.scm)分别给出工程标识、选项依据号、工时依据号、每个允许组合的预期参数以及完整有序的继承成员。`register` 核对目录、当前选择与原厂；它建立新的联合维护链，不是从任意旧工艺表自动迁移。已有固定、隐含例外或不同成员范围时，不得改填 `inherit` 来通过登记。
- [第一单](../../examples/industrial/joint/bcm-first.scm)：Base 从普通出厂换为增强出厂。产品改型只命中 B-Base；ICT 14000 → 13000 ms 涉及三款。相对原厂共六道工序变化；Plus 和 Service 组合不变，Service 软件烧录工序不变。若要求整件 B-Service 不受影响则与调时冲突。
- [第二单](../../examples/industrial/joint/bcm-second.scm)：Base 改普通维修，保持 ICT 13000 ms，改用普通板及维修构建号要求。只命中 B-Base。回归还从这版将三款统一调至 12800 ms，核完整工程、IR 和制品。
- 第二个样本可将上面第一轮的 `bcm` 文件名前缀改为 `bearing`，使用[轴承依据](../../examples/industrial/joint/bearing-sources.scm)和[轴承单](../../examples/industrial/joint/bearing-first.scm)：A-S 改大隙防尘，三款保持架铆合 9000 → 8500 ms。不要套用控制器第二单。

## 两道工序，两个同值例外

从上面 `first.pack` **另开分支**，不接在 `second.pack` 后面。两者是不同的工程意图。固定与恢复继承的决定、依据和逐代检查见[工时维护库](../../mes/engineering-cycles.sls)。

```sh
p=$f/joint
j prepare "$d/first.pack" "$p/bcm-pin.scm" > "$d/pin.plan"
j review "$d/pin.plan"
j apply "$d/first.pack" "$p/bcm-pin.scm" "$d/pin.plan" > "$d/pin.pack"
j verify "$d/pin.plan" "$d/pin.pack" > "$d/pin.scm"
cmp "$d/first.scm" "$d/pin.scm"
j forecast "$d/pin.pack" "$p/bcm-estimate.scm"
# 独立核定允许影响的成品，再用 expect 单；不要把试算输出当批准依据
j prepare "$d/pin.pack" "$p/bcm-defaults.scm" > "$d/defaults.plan"
j review "$d/defaults.plan"
j apply "$d/pin.pack" "$p/bcm-defaults.scm" "$d/defaults.plan" > "$d/defaults.pack"
j prepare "$d/defaults.pack" "$p/bcm-resume.scm" > "$d/resume.plan"
j review "$d/resume.plan"
j apply "$d/defaults.pack" "$p/bcm-resume.scm" "$d/resume.plan" > "$d/resume.pack"
j verify "$d/resume.plan" "$d/resume.pack" > "$d/resume.scm"
j show "$d/resume.pack" timing
j show "$d/resume.pack" sources
```

| 操作 | ICT：Base / Plus / Service | 软件烧录：Base / Plus / Service | 应复核的不同点 |
|---|---|---|---|
| [登记烧录并固定两项](../../examples/industrial/joint/bcm-pin.scm) | 13000 / 13000 / **13000 固定** | 25000 / **25000 固定** / 25000 | 原生工程不变，影响集合为空；不能丢弃两条同值决定 |
| [试算](../../examples/industrial/joint/bcm-estimate.scm)和[调整两项默认并改 Base 组合](../../examples/industrial/joint/bcm-defaults.scm) | 12800 / 12800 / **13000 固定** | 24000 / **25000 固定** / 24000 | 调时涉及三款，组合仅改 Base；两款例外分别只保护一个工步 |
| [维修板恢复继承](../../examples/industrial/joint/bcm-resume.scm) | 12800 / 12800 / 12800 | 24000 / **25000 固定** / 24000 | 仅 Service 受影响，Plus 的烧录决定保留 |

### 如何提交工时决定

从统一工时基线登记，各成员显式确认 `inherit`。首次以 `timing` 代替 `cycle` 后生成 `engineering-v2` 联合包，以后都用 `timing`。`timing` 可在一单内列多项：

- `(manage "软件烧录" 25000)`：核对受管模板的原值，为该步增加一个共同默认，所有成员从继承起步。可同单指定成员固定，不能重新登记既有工步。不同工步即使同值也不会联动。
- `(default "ICT" 13000 12800)`：变更该工步的默认，固定者不跟随。全部固定时，默认值依然要核范围并留档，即使原生工程无差异。
- `(member "PCBA-Service-R1" "ICT" inherit 13000 "维修板沿用原针床验证时间")`：按工艺和工步改决定；原决定须精确匹配，`inherit` 是符号，数值表示固定毫秒。固定值可改成另一个固定值，也可用 `13000 inherit` 恢复。理由必填。固定时输入**目标绝对值**，不根据本单默认变更先后猜数。
- 同一单先登记新增工步，按共同起点核原决定，再计算最终默认与各成员结果。重复指定同一工步默认或同一成员同一步则整单拒绝。仅改产品选择时写 `(timing)`。
- `(protect (policy "PCBA-Service-R1" "ICT"))` 保护继承或固定决定，`operation` 保护当前原生工步及解析结果；前者允许继续继承并随默认变化，后者不阻止同值固定。两种都要保留则同时列出。

`forecast` 用末项 `(estimate)` 的试算单，仍核完整基线、保护与两个顺序，只返回试算，不生成预览凭据或候选包。`timing` 按工步列原默认、拟默认和默认依据；每个型号行依次为路线、原决定、拟决定、原有效值、拟有效值、以后跟随还是固定、该决定的单号及理由。`prepare` 必须另用 `(expect ...)`，不能拿试算代替。`show PACK timing` 显示现行默认和各行决定；`show PACK sources` 保留初始依据及历次 `history`，前面的 `cycle` 和 `members` 是起点，不是当前值。

**配批伙伴另核。** 有得失时，`forecast` 另列 `batch-review`；`review` 在核对预览全文后，在 `impact` 中返回当前重算的[配批关系与成品范围](engineering-parameter.md#配批伙伴变更预警)。这里比较原工程与最终提案，不把中间展开顺序当成真实变更。`products`、`expect` 和 `protect (product …)` 仍指原来的直接变动及其 BOM 上层，不保证配批机会不变。此提示不写入 `engineering-review-v1`；`prepare` 生成的核对材料不是预警报告。交接时运行 `review`，不要自行增删预览内容。`apply`、`verify` 仍逐项核对收到的完整材料。

## 变更单与可核对的来源

| 字段 | 约束 |
|---|---|
| `engineering-change` 后的工程标识、联合代次、单号 | 标识与代次必须匹配。单号用于本地追因，不能代替审批、唯一性或幂等控制 |
| `cycle` 或 `timing` | 旧单工时模式用 `cycle` 指定登记工步、原毫秒值和目标毫秒值；未调时则前后相同。多工时与例外用上述 `timing` |
| `select` | 每项为路线、原组合和目标组合。无改型时留空；不得重复、漏原值或使用未列组合。只改明列的行，其余行保持原选择 |
| `protect` | `profile` 保持某受管路线选择不变；`operation` 按路线、工序核原生工步及解析后差异；`product` 要求成品不在静态影响集合。空保护写 `(protect)`。这些是**本次**承诺，下一单另列 |
| `expect` | 预先列出相对原工程的完整受影响成品集合，顺序任意，不可重复。额外审查项或范围不符则拒绝。集合相同不等于工艺符合图纸 |

`show PACK dependencies` 从目录模板和元模型字段反查选项轴、参数和写入处。如贴装板同时影响 BOM 的 `need.part` 与单板赋码的 `feed.part`，构建号规范同时影响读回主检及 `applies`。同类行序号只用于定位，不单独作为身份。工时来源和成员在 `show PACK sources`，原生落点为各成员指定工步的 `cycle`。还可分别导出 `catalog`、`selection`、`base`、`worksheet`。底稿含空路线头，**不是**可用的完整 Factory。

`review` 区分先改产品、再调时这两步各自涉及的成品，以及最终相对原厂的完整 `impact`。阅读时连同 `parts`、`operations`、`scopes`、前后 BOM 路径和候选一起复核；零库存需求与静态候选不是实际占料、排程或派工。

## 预检与工时键隔离

`j preflight PACK [预算]` 先复建联合包，完整核对底稿、依据、历史、工艺表与制品，再按[备用组合预检](product-families.md#备用组合预检)逐张验证。每张表都沿用各成员当前的固定与继承决定，不能拿含默认值的产品目录覆盖例外。`joint` 给出工程标识和联合代次。没有联合包时，用 `product-family.ss preflight FACTORY CATALOG CURRENT [预算]` 检查原生基线。

`forecast` 和 `review` 会在最终候选上重新检查列明选项的厂根引用和生成键，有提示时返回 `option-notices`。它们不在每次普通操作中枚举所有改选表，也不把提示写进 `engineering-review-v1`。若要确认覆盖范围，单独运行 `preflight`。备用缺口不修改 `expect`、保护项或采用结果；实际切换仍须编译通过。

[工时列](../../mes/engineering-cycles.sls)由本族登记的工步确定，成员的例外再按工艺定位；产品参数属于选项轴。展开到同一张工艺表时，生成器按追加登记顺序优先使用 `joint-cycle-ms`、`joint-cycle-ms-2` 等。若产品参数占了该名，只给**新增工时列**依次试用 `:1`、`:2` 等首个未占用的后缀；各序号的备选名互不相交。不会改用户键、重排已登记列、跨族借用名字或修改旧包。产品参数仍须逐轴独占，不能靠这个机制消除用户定义间的冲突。

`isolated-cycle-key` 给出 `axis`、`targets`、登记序号 `ordinal`、首选名 `preferred` 和隔离后的 `worksheet-key`。在工步数允许的范围内也预查未来序号；`step=#f` 表示尚未登记，绝不由序号推断工步。例：用户参数 `joint-cycle-ms-2` 仍给出程序 `FLASH-P`，第二列可用 `joint-cycle-ms-2:1`；登记软件烧录后，该列才对应实际工时和成员决定。可用[来源查询](engineering-origin.md)分开复核两处写入。这个提示不表示编译失败。

`forecast` 的 `feed-review` 与 `review` 的 `impact.feed-review` 给出[原生投料、继承与当前有效值的差异](engineering-parameter.md#投料差异怎么读)。这项解释和配批提示均从完整工程重算，不改 `expect`、保护范围或 `engineering-review-v1` 正文。将提示塞进交来的封存预览，即使与重算提示一致也会拒绝。

## 为什么包与预览都要保留

1. `engineering-v1` 保存联合代次、依据和成员、目录、选择、带空头的全厂底稿、工艺表与原生制品全文。产品目录按变更后的共同工时生成相符的常量；工艺表从相同受管模板和选项绑定生成，为指定工步显式声明默认值，并按上面的隔离规则生成工时键。两者都核完整路线。登记从联合代次 1 开始，工艺表使用该代次；每次采用新提案，选择表版次及联合代次各加一，仅默认值改变时增加一次目录版次。原厂工程版本和生产发布号不因此递增。
   `engineering-v2` 另外记录起始代次及逐代工时决定。重建时从起点重放工时决定并核对目录默认、完整工艺表和制品。产品与工艺工具共用有序成员和同一套工时绑定，不切分目录。`show ... catalog` 导出的是**含默认值的目录**，不是全部型号的实际工时；有差异时原产品工具单独套目录仍会拒绝漂移。使用完整包继续维护。
2. `prepare` 在内存分别按产品优先、调时优先构建，拒绝不一致；整厂核原生数据、IR、制品全文、演进规则、保护与影响，再重建底稿和表。`engineering-review-v1` 含原单、报告、完整起点和候选。`apply` 重读传入的当前包、变更单和预览，重算并逐值比较，成功只输出一份新包。没有改变现场，也不保证磁盘写入成功。保留独立原始资料和预览，失败后不能把空输出或半写文件当成新包。
3. `rebuild` 仅核收到的包自洽：由工艺族还原完整 Factory，按产品选择与独立预期核对、重新生成全部维护资料并比较。`verify` 还要求它与**分开保管的原预览**重算结果完全一致。原生工时相同、维护决定不同，不能判为同一交付。单包不包含历次变更理由和保护单据；审计时另存历次变更单和预览。文件均是本地数据，若基线、依据和预览一起被替换，工具无法判定谁获授权或哪份才是正式版本。
4. 组合依据必须在目录外独立给出。组合按名称核，组合内参数按轴和参数声明顺序逐项比较，未选组合也核。如 Q7 的“耐热宽”错误映射为 PET，当前三行仍能复建，但独立预期 PEN 会拒绝。仅证明这些参数值与给定依据相符；不证明依据独立可信、未选组合全部能编译、设备实物获准、程序已写入或现场合格。

**边界**：不导入未知来源的既有例外，不增删受管型号和工步，不改目录选项结构，不支持多路线、任意字段继承、公式依赖或任意工作表合并。既有单工时包及原预览可继续核对；多工时包不能退回旧单格式绕过例外。运行与历史重放不读取联合包。回归、真人交接用时、生产验证分别取证。
