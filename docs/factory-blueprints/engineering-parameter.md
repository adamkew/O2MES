# P3｜工时、分站用料和检验限值的工程复核

[P1 使用位置](engineering-query.md) · [P2 展开来源](engineering-origin.md) · [独立控制计划](engineering-conformance.md) · [参数查询](../../mes/engineering-parameter.sls) · [命令行](../../scripts/engineering-parameter.ss) · [专项反例](../../tests/factory-parameter.ms)

**总量对，不代表分配对。** 一块板用 120 mg 锡膏，A 面和 B 面各 60 mg。若改为 50＋70，单位 BOM 仍守恒；能否这样印，要看独立工艺卡对各面的要求。工具分别回答：模型能否编译、当前参数及写入位置是什么、给定的工艺卡覆盖哪些位置、哪些项目不符。它不修改提案，不产生实耗、试制或批准。

## 先查一项，再比较两份完整工程

在仓库根运行，输入可以是原生 Factory，或经过完整复建的 `engineering-v1/v2` 联合维护包。以下是离线软件试验，示例工艺卡是独立编写的设计假设，不是企业批准资料。每个输入文件和目标地址只读一个数据表达式；报告写标准输出，不要覆盖输入。报告含设计、来源和变更资料，只在有权使用的范围内传递。

```sh
set -eu
d=$(mktemp -d)
f=examples/industrial
p=$f/joint
param() { ./scripts/swish scripts/engineering-parameter.ss "$@"; }
param show "$f/bcm.scm" '(material "SMT-N" "PASTE")'
param compare "$f/bcm.scm" "$f/bcm.scm" '(material "SMT-N" "PASTE")' "$p/bcm-paste-control.scm"
param compare "$f/gearbox.scm" "$f/gearbox.scm" '(standard "G2报告层深")' "$p/gearbox-control.scm"
param show examples/factory/precision.scm '(material "SHAFT" "STEEL")'
```

从 BCM 的隔离副本只改 `SMT-N-R1` 的 A/B 面。保留另一条同名工步路线，切勿全厂替换。

```sh
python3 - "$f/bcm.scm" "$d" <<'PY'
from pathlib import Path
import sys
src = Path(sys.argv[1]).read_text()
begin = src.index('(recipe "SMT-N-R1"')
end = src.index('(recipe "SMT-P-R1"', begin)
line = '(dose "PASTE" 60 "begin")'
assert src[begin:end].count(line) == 2
for a, b in [(50, 70), (50, 60)]:
    section = src[begin:end].replace(line, line.replace('60', str(a)), 1)
    section = section.replace(line, line.replace('60', str(b)), 1)
    Path(sys.argv[2], f'{a}-{b}.scm').write_text(src[:begin] + section + src[end:])
PY
param compare "$f/bcm.scm" "$d/50-70.scm" '(material "SMT-N" "PASTE")' "$p/bcm-paste-control.scm"
rc=0
param compare "$f/bcm.scm" "$d/50-60.scm" '(material "SMT-N" "PASTE")' "$p/bcm-paste-control.scm" || rc=$?
test "$rc" -eq 2
```

| 候选 | 哪一层作出判断 | 报告 |
|---|---|---|
| 60＋60 | 与两条独立要求相符 | `listed-sites-match`。只指所问参数在候选侧列出的使用位置 |
| 50＋70 | 编译成功，独立依据不符 | `blocked`；`value-change=same`、`site-change=different`，两条 `control-failure` 各列 `where/expected/actual` |
| 50＋60 | 编译器拒绝 | `compile-rejected`；`material-balance` 给出路线、子件、实际 110、要求 120。多站合计不符，不擅自认定某一站有错 |

## 一份描述的三个层次

1. **语言边界。** [数值域](../../mes/engineering-constraints.sls)读取[元模型](../../metamodels/factory.scm)的字段、标签和整数端点，`domains` 是可表达范围，不是工艺容差。引用、上下限顺序、投料合并及逐路线守恒由原编译器裁决。工具不计算一套替代 IR，不执行自定义公式。
2. **当前定义和依赖。** `path` 指向快照内的原生定义；`sites` 按工艺、产出和工步列相关位置；`reach` 是沿本侧 BOM 上溯的静态范围，不是工单、派工或召回范围。`joint` 有工程标识和代次时才可解释联合资料；同厂同名不证明两个历史对象连续。
3. **独立要求。** `compare BEFORE AFTER TARGET [CONTROL]` 复用[工程符合性](../../mes/engineering-conformance.sls)比较整份计划，`coverage` 再对应到候选侧的具体使用位置。控制计划只核候选；不能从候选反算合格值。`control.decision` 是全组结论，`status` 是本次参数复核结果。即使本站符合，其他变化可能没有覆盖，或仍须重试制。全组 `blocked` 优先，包括目标外的失败、版本冲突、演进拒绝和旧目录锁漂移。

### 工时 `(cycle "工艺" "工步")`

`value` 是 `op.cycle` 的毫秒值，附工序行为及容量，不含准备时间，不能直接当作现场节拍或产能。`cycle` 要求按闭区间核验。只给原生工程，不从相等值猜继承；给联合包时，受管工步从 P2 读取共同默认、固定成员、决定依据、跟随者和已记录的工时历史。

`timing` 把准备 `setup` 和周期 `cycle`（均为 ms）、计时口径 `basis`、产出单位 `output-unit`、容量 `capacity` 放在一起。跨单组批还有兼容组 `group` 和最小装载 `minimum`，其他口径这两项为 `#f`。对于没有剩余工时的新派工：

| `basis` | 周期按什么计 | 例：准备 2、周期 10、3 件 |
|---|---|---|
| `per-piece` | 按本次加工数量 | 32 ms |
| `same-order-heat` | 同工单同路线的 `heat` 炉次 | 成炉后 12 ms |
| `cross-order-batch` | 声明 `batch` 的跨单组批，每次一周期 | 最小量 6 时仅 3 件等待，最小量 3 且满足其他条件时 12 ms |

`timing-context-changed` 列除周期值外改变的计时条件。口径或产出单位改变时，`value-change=not-comparable`，即使两侧都是 10 ms。单改最小量可以是 `value-change=same`，仍要复核。复工优先采用剩余工时，不用本表重算。

#### 配批伙伴变更预警

[喷涂例](../../examples/factory/coating.scm)中，只改 A1 固化周期 10 → 11 ms，B1 烘烤仍为 10 ms。独立控制卡允许 9–11 ms 时，`control.decision` 仍可为 `within-cycle-plan`，但问 **B** 的周期也会看到 `batch-partners-changed`，本次参数 `status=review-required`。正常的工时数值、覆盖和来源照列，`blocked` 仍优先。没有控制卡也能看配批变化。`diagnostics` 只列涉及所问工步的配批关系，整表摘要见 `control.warnings`。

在隔离副本使用上面的 `param` 和 `d`，只改第一条路线。`impact` 的 `products` 仅 A；`batch-review.products` 为 A、B。反向比较则为恢复伙伴。

```sh
src=examples/factory/coating.scm
python3 - "$src" "$d/coating-11.scm" <<'PY'
from pathlib import Path
import sys
s = Path(sys.argv[1]).read_text()
old = '(op "固化" "run" 2 10 8'
assert s.count(old) == 1
Path(sys.argv[2]).write_text(s.replace(old, '(op "固化" "run" 2 11 8'))
PY
param compare "$src" "$d/coating-11.scm" '(cycle "B1" "烘烤")'
./scripts/swish scripts/product-family.ss impact "$src" "$d/coating-11.scm"
```

[配批分析](../../mes/engineering-batches.sls)仅在**不同工步位置**间的静态关系得失时返回 `batch-review`。每个位置是（工艺、产出、工步），不是每个订单；不列同一位置与自身的组合。`lost` 和 `gained` 各按无向对列一次，`sites` 对应可配一侧的 `compatible` 计时条件和另一侧的 `other`；`reasons` 是另一侧的排除依据。`missing-batch-site` 包含该位置不再组批、移除或换产出，`other` 对应项为 `#f`，不猜改名。`lost-reach` 沿原工程、`gained-reach` 沿候选工程分别上溯 BOM，`products` 是两者成品并集。同步调时仍相容，不报伙伴增减。

兼容组只缩小搜索范围。[共享判断](../../mes/factory/model.sls)还比较最小量、容量、产出单位、准备与周期（不能只看合计）、按序资源要求、释放方式、访问粒度、投料时点和完整控制。都匹配后，容量至少能放两个非空批，还要能为每个槽位找到双方共用、互不重复的静态候选资源。`insufficient-capacity` 和 `no-common-crew` 分别表示这两类不成立。不逐项枚举已被前提排除后的其他原因。

**没有预警不保证这次能合炉。** 例如同改两侧容量为 6，仍可能有配批伙伴，但 3＋4 件装不下。[运行内核](../../mes/factory/resources.sls)按各工单锁定工时、版本和发布窗口，再核实际批量、候选顺序、备料、等待、隔离、占用、资格有效期及专机等；这里不做排程、派工、预扣或交期承诺。`timing-compatible?` 仍只用于结构兼容。见[专项反例](../../tests/factory-batch-impact.ms)。

#### 同值固定与继承

以下沿用上面同一 shell，查看 Service 的 ICT 同值固定。

```sh
j() { ./scripts/swish scripts/engineering-change.ss "$@"; }
j register "$f/bcm.scm" "$f/products/bcm.scm" "$f/products/bcm-current.scm" "$p/bcm-sources.scm" > "$d/start.pack"
prev=start
for next in first pin defaults; do
  j prepare "$d/$prev.pack" "$p/bcm-$next.scm" > "$d/$next.plan"
  j apply "$d/$prev.pack" "$p/bcm-$next.scm" "$d/$next.plan" > "$d/$next.pack"
  prev=$next
done
param compare "$d/first.pack" "$d/pin.pack" '(cycle "PCBA-Service-R1" "ICT")' "$p/bcm-enhanced-control.scm"
param show "$d/defaults.pack" '(cycle "PCBA-Service-R1" "ICT")'
```

从继承 13000 到固定 13000，`value-change=same`、`maintenance-change=different`。下一轮默认降到 12800，固定成员仍为 13000，自己的决定没有变。`maintenance-change` 比较成员策略、来源、成员依据及其正在跟随的默认和依据，不比较其他人的例外或整段历史；资料不全为 `not-compared`。要查产品选择的历史归因，另用 [P2 原预览链](engineering-origin.md)。

### 单位定额 `(material "产出" "子件")`

`value` 是 `need.qty`。同时核对子件单位 `unit` 和产出单位 `per`；mg/板与 mg/拼不可直接比较。工厂中多条路线分别列 `routes`，不把两条候选路线的定额相加。精密厂轴-A、轴-B 各用一段，`whole-bom` 表示没有显式投料行，不编造某站的使用凭据。只写 `feed` 时数量来自 `need`；同站同料兼有 `feed`、`dose` 时读取编译后的唯一一笔，`quantity-path` 定位剂量，`feed-path` 单列站位与来源绑定。

[分站依据示例](../../examples/industrial/joint/bcm-paste-control.scm)在每个 `at` 下使用：

```scheme
(allocation "PASTE" "mg" "板" 120 60 "begin" "-" "-")
;; 子件、子件单位、产出单位、单位总量、本站数量、时点、站位、来源工艺
```

- 每个工艺、产出、子件独立成组。组内单位和总量一致，各站合计必须等于单位总量，不可跨工艺凑数、漏站或混用 `material`。时点为 `begin/scan/manual/finish`；`"-"` 是明确没有指定站位或未固定来源，不是通配符。按工步核分配，不以计划书写顺序替代路线顺序。
- 原 `material` 仍只核单站一笔全量及子件单位。即使通过，P3 也标 `quantity-only`，不将其当作站位、时点、产出单位或来源核验。含 `allocation` 的计划目前只作静态复核；[试制清单](engineering-trial.md)除已阻断外转 `manual-review`，不能签发自动验证结果。

#### 投料差异怎么读

**先看用量和时点有没有变，再看下次改 BOM 或工序缺省时哪些值会跟着变。** `compare` 的 `value-change` 只比较单位定额；不同单位不直接比较。`site-change` 还看分站、来源路径等。每站 `policy` 的第一项是用量来源：`need` 跟随 BOM，`dose` 固定在本站；第二项是时点来源：`start-default` 取开工方式的缺省，`consume-at` 取本站声明，`dose` 取逐项指定。`maintenance-change` 比较各使用位置的这两项来源，不把数值变化本身算成继承策略变化；使用位置不对应时为 `not-compared`。整套仍以 `#f` 表示没有显式分站，另列首次备料的 `first-step` 和 `timing`。这不是工艺族工作表的编辑历史。

要看两份工程中所有用料变化，可直接比较原生工厂，或查看产品族提案：

```sh
./scripts/swish scripts/product-family.ss impact BEFORE.scm AFTER.scm
p=examples/industrial/products
./scripts/swish scripts/product-family.ss preview examples/industrial/bcm.scm \
  "$p/bcm.scm" "$p/bcm-current.scm" "$p/bcm-next.scm"
```

[只读投料报告](../../mes/engineering-feeds.sls)在有差异时返回 `feed-review`。`sites[].where` 是工艺、产出、工步，不按裸工步名合并。检查每站的 `before`、`after`（一侧没有该用料位置时为 `#f`）和四项判断：

| 判断 | 核对的内容 |
|---|---|
| `declaration-change` | `declarations` 中规范化的 `feed`、`dose`、`consume-at` 原生声明和顺序；不是源码排版或导入历史。 |
| `policy-change` | 每一料号的数量、时点来源。`default-timing` 即使被所有 `dose` 覆盖仍保留。 |
| `feed-structure` | 原 `feeds` 结构是否相同。`key-order-only` 仅指物料序列相同、每行五个已知键完整唯一并且按名取值都相同，仅键序不同。遇增减、重复或未知键的结构变化，标 `unclassified`，不能当作等价。 |
| `effective-change` | `values` 按原行序比较。`explicit` 用上面的 `allocation`，整套用 `(whole-bom 子件 子件单位 产出单位 单位总量 首站时点)`，不伪造分站。`effective-fields` 列用量、时点、站位、来源等变化；`line-order` 是物料行调序，`materials` 是料号增减，`mode` 是整套与分站切换。`same` 只表示本站所列有效值相同。 |

例如，法兰车削站 `feed` 和同值 `dose` 并存。删 `dose`：当前值和 `feeds` 结构相同，策略从 `(dose dose)` 改为 `(need consume-at)`，下次单位定额从 1 改 2 时会跟随。删默认 `feed`：当前值和策略相同，但 `feeds` 行内键序不同。两种都改变了原件。锡膏 60＋60 改为 59＋61 则是两站 `qty` 真正变化，不能用总量守恒代替分配符合。

`feed-review.before/after` 分别按两份工程的 BOM 追到上层，`feed-review.products` 是投料复核范围，不替代 `impact.products` 或 `trial-products`。[控制计划](engineering-conformance.md#怎样读结论)对 `feeds` 逐站排除已证明仅行内键序变化且有效投料相同的项，不删除原始差异。`unit-call` 只列本次已链接的制造单元；`standard-adoptions` 只列两侧声明的企业标准编号和版次，不是批准证明。未链接、没采用均为 `#f`，不说明以后可任意替换。控制卡、单元链接、企业批准、完整制品和现场凭据分别核验。只改其他约束时继续看原 `operations`、`review`、`default-routes` 等字段。

### 普通实测规范 `(standard "特性")`

`value` 为上下限，同时给出 `revision`、单位、完整定义。对应本站主检或附检；允许适用行、全厂复检、其他来源另列，不算本站覆盖。主检 `standard` 不代替 `checks` 的附检。减速机 G2 报告层深 800–1200 µm 改为 850–1200 µm，主检硬度不变。未升版时即使编译通过也报 `standard-version-conflict`；升版后还要核 D-F、D-H 的独立要求和重试范围。这是离线复核的版次要求。`checks` 中的批次项和生成通断点即使同名，也不能证明普通定义已被控制卡覆盖。[强制来源与文件保护](../inspection-sources.md)另由发布写方核验，规范升版或限值收紧本身不授予替代许可。

## 使用边界和验证

- Scheme 接口为 `(engineering-parameter source target)` 和 `(compare-parameter before after target [plan])`，可传原生数据、已编译工厂或完整联合包。两侧各持一份[只读快照](../../mes/engineering-view.sls)，在本次调用内共享核过的包和 P1 查询，不跨代缓存。返回值不允许反写维护来源。
- `show` 找不到位置返回 `missing-step/missing-output/missing-need/missing/unsupported` 等，不用零代填。无依据、无使用者、漏列或单位改变时看 `review-required` 和 `diagnostics`，不自动换算。比较只针对给定地址，不搜索替代对象。`site-change` 比较位置、角色及所列分配与来源路径，不证明全厂其他字段相同。未给计划时不执行整组演进和试制判断。
- 成功生成静态报告退出 0，含 `blocked`。`compare` 对候选原生模型的 `factory/compile-model` 拒绝输出诊断、退出 2，不给候选 IR 或复用旧结果。整数越界可定位实体、字段、类型；缺少结构化上下文时保留编译消息，不猜行号或责任对象。基线错误、非法地址、异厂、损坏包、计划格式错误等退出 2，不提供部分报告。
- [专项测试](../../tests/factory-parameter.ms)覆盖输入与返回值隔离、源码与 JSON 往返、同值不同决定、跨路线、上下界、单位分母、合并投料、错来源、未覆盖、附检、同版改写及试制拒绝。另在隔离副本枚举 A 面 1 至 119 mg：总量 120 时 119 组均编译，仅 60＋60 符合；总量 121 的 119 组全部编译拒绝。七组既有工程对照的 42 项输出共 2,433,724 字节与 P1 基线相同；旧 BCM 试制包与复核结果逐字节相同。
- 本轮内部性能对照：同进程预热后，每轮重复十次 `first → pin` 的 Service ICT 带计划比较。初版各环节分别复建为 3415/3386/3386 ms，共享本次快照后为 971/953/946 ms（进程 CPU），本例报告相同。这不是旧版产品性能、全厂延迟、现场验收或工程师效率证明。
