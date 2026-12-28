# 制造语言服务：引用、审查和整组改动

工程师可以先查一项设计牵涉哪些对象，再核对两组提案能否一起应用。例如把 G1 路线的「测宽」改为「终测」，同时调整节拍。核对内容包括 G1 的检验许可是否联动、G2 同名工序是否原样保留、候选能否通过原编译器和附加检查。**预演不是保存，确认草稿不是启用制品。**

这是开发环境 Factory 的工程后端、制造工程检查器和只读命令，新增的是工程期声明和服务；未改生产接口、Factory v28 的执行字段及制品格式、编译器 35、规则 29 或运行时 34。没有第二份可编辑的模型。相关边界见 [ADR-001](../decisions/architecture/ADR-001.md)、[ADR-009](../decisions/architecture/ADR-009.md)、[ADR-012](../decisions/architecture/ADR-012.md) 和 [工程查询](engineering-query.md)。

## P0：先定位，再核对

在仓库根目录运行，无需启动 Studio：

```sh
./scripts/swish scripts/engineering-language.ss audit examples/industrial/{bearing,bcm,harness,gearbox}.scm
./scripts/swish scripts/engineering-language.ss inspect docs/authoring-lab/reviewer/native.scm G1-R1 测宽
./scripts/swish scripts/engineering-language.ss check examples/industrial/valve-fit.scm docs/factory-blueprints/engineering-policy.json
./scripts/swish scripts/engineering-language.ss diff BEFORE.scm AFTER.scm
```

`audit` 不提供文件时只列当前元模型清单。v28 有 148 类实体，112 个包含对象类型的 `ref` 字段，84 个纯枚举 `ref`，12 个有工程语义标注的 `text`；另列 97 个 `otherTextFields` 供审查。后者包括名称与描述，也有需要领域链接器解释的字段，**不是 97 个漏链**。例如 `app-link.source` 的含义依赖来源类型，`test.value` 可以是有捕获风险的规则值，不能按字符串全局替换。

[索引](../../mes/engineering-index.sls)读取已编译工厂的规范化对象，按当前元模型的包含关系、标识和引用建正反向索引。工程标注在载入时核对字段和目标类型。`typed` 为元模型对象引用，`scoped` 为确定作用域的文本引用，`shared` 为当前命中的共享选择器。槽位沿调用→实例→定义定位；单件选配沿投料来源工艺定位，不查消费工艺的同名工序。广域许可、整拼分离即使当前只命中一个对象，也不变成独占引用。规则捕获、标准采用和演进仍由[专用改名预审](../../mes/engineering-references.sls)裁决。候选表示作用域内存在，不保证工艺适用、具备资格或可派工。

### 元模型声明和模块组合

[Factory 元模型](../../metamodels/factory.scm)在原字段旁声明 `(scoped-ref step op (self recipe))` 等关系。[元建模机制](../../mes/metamodel.sls)校验文本字段、唯一声明、目标身份和所有者表达式。`self`、`parent` 读取本对象或父对象上的引用；`via-instance`、`via-feed`、`permission`、`product-routes` 是封闭的领域解析规则，不执行模型提供的代码。编辑器字段的 `scopedRef` 和语言目录的 `scopes` 来自同一声明。结构校验 `validate-instance` 仍检查原生字段、包含和 `ref`，不能替代完整 Factory 编译和工程链接。声明不进入执行制品；关联票据另存 `referenceContract`，未提交的旧票据缺少或不匹配时必须重新预审。

用[无单压装样例](../../examples/engineering/modular.bundle.scm)复现依赖锁定：

```sh
D=$(mktemp -d)
./scripts/swish scripts/engineering-language.ss link examples/engineering/modular.bundle.scm > "$D/first.json"
./scripts/swish scripts/engineering-language.ss link examples/engineering/modular.bundle.scm "$D/first.json" > "$D/again.json"
cmp "$D/first.json" "$D/again.json"
```

[链接器](../../mes/engineering-modules.sls)只读取一个封闭的 `(factory-modules 名称 版次 (root 命名空间 版次) 模块...)`。每个模块为 `(module 命名空间 版次 (requires (依赖名 版次) ...) (exports (类型 编码) ...) (body 对象...))`。最多 64 个模块，按显式依赖顺序组合，拒绝循环、重名、孤立模块、缺版、悬空导出和最终工厂编码冲突；不搜索文件、不补最新版、不隐式改名。一个自足的根模块也能单独编译；非自足片段须带完整依赖闭包，不是独立制造制品。

- `body` 接受 Factory 顶层对象。`(from "products" part "P")` 在对象引用字段上限定来源。编译后对索引能解析的所有跨模块关系（包括未限定的 `ref` 和作用域关系）核对直接依赖和目标顶层对象导出。未建索引的多态业务文本仍由领域编译器解释，模块可见性不是数据权限。
- 在模块内定义 `(template "标准压机" (params "设备号") (asset (param "设备号") "压机" "车间" "早班"))`，再 `(use "标准压机" "PRESS")`。仅替换明确标出的文本或整数参数，模板不递归、不引入新的工厂实体类型；实例仍逐一接受原编译器检查。
- 首次 `link` 返回规范化模块包全文 `lock`、各模块版次、直接依赖、顶层对象和编译结果。后续传原锁会核对包括参数和内容在内的完整输入，不只比版号。模块清单书写顺序不影响锁，依赖顺序和模块内顺序保留。锁不是全局签名，也不自动把首次输入认定为某企业的正式版。

## P1：工程约束与变更

[规则示例](engineering-policy.json)中，每条规则有唯一 `code`、`entity`、可选 `when`、必填 `require`、`severity`（`warning` 或 `error`）与 `message`。未命中 `when` 不检查。命中后 `require` 为假产生诊断。CLI `check` 有错误退出 1。附加规则按请求提供并随已确认改动留存，不是跨项目强制策略，不取代编译器、发布审批或执行不变量。

- `["count","steps",">=",2]` 检查直接子项数量；`["sum","steps","cycle","<=",901]` 汇总直接子项的整数字段，空集合为 0；`["fields","cycle",">","setup"]` 比较同一对象的两个兼容整数字段。工序名义周期之和不是交付预测。
- `all`、`any` 至少一个条件，`not` 一个。`has` 检查包含集合名。`=`、`!=` 比较字段与同类型常量，`<`、`<=`、`>`、`>=` 仅整数。
- `["target","step","op",["=","kind","inspect"]]` 沿指定字段检查单个直接目标。无直接对象、共享选择器或实际目标类型不符时为假。未知字段或不可能的目标类型拒绝，不因没有实例或逻辑短路跳过语法检查。
- `forall`、`exists` 后接直接集合名和子项条件，可与 `target` 嵌套。空集分别为真、假。`["unique","steps",["id","kind"]]` 检查组合键；`["group-count","steps",["kind"],"<=",3]`、`["group-sum","steps",["kind"],"cycle","<=",["duration",5,"min"]]` 逐组检查，键为 1–8 个不重复的声明字段，空集没有违例组。
- `["count-where","steps",["=","kind","test"],">=",1]`、`["sum-where","steps",["=","kind","run"],"cycle",">",0]` 先过滤再聚合。集合与引用遍历每次检查合计至多 250000 项。
- `["satisfies","CYCLE"]` 在同一个对象上检查另一条规则（不适用视为满足），支持前向引用。拒绝循环、缺失、类型错配及同对象同 `when` 的两条错误级规则直接互否，即使集合为空。不是任意逻辑矛盾求解器。持久规则集不能依赖临时规则。
- [解释器](../../mes/engineering-policy.sls)不接受程序或任意函数。每次最多 32 条规则，每个表达式最多 64 个节点、深度 8，超过 1024 条诊断拒绝而非截断放行。

`check`、`compare`、`preview`、`prepare` 可附 `rulebook:{enterprise,id,revision,rules}`。企业必须匹配工程运营组织，首版为 1，同一规则集逐版递增。确认变更后，后续连续变更自动带入规则，`policies` 只作本次增补；两者合计仍按同一上限。撤销恢复制造定义，不倒退规则版本，须通过当前变更留存的规则。未确认的预审不改变规则。**这不是企业批准库**：不自动跨项目共享。开发 IDE 独立保存前会检查当代规则并提示中断关联；普通草稿写入协议本身不建立工程身份或继承规则。

### 量类型和单位

[工程量类型](../../mes/engineering-quantities.sls)将声明编译到 Factory 已有整数字段，字段不存在、非整数、重复或未知量类型均拒绝。它仅细化工程规则的检查依据，不改变执行元模型、存储单位、制造 IR、发布制品或生产时钟。`catalog` 的 `quantities` 和 CLI `audit` 从同一份声明列出字段、量类型、原生单位、允许单位与能否求和。`catalog` 指定 `entity` 时只列该类的量。

| 例子 | 检查口径 |
|---|---|
| `["<=","cycle",["duration",1,"s"]]` | 与 1000 ms 比较；阈值使用 `[量类型, 精确整数, 单位]`，原生整数写法继续有效 |
| `["sum","steps","cycle","<=",["duration",5,"min"]]` | 对工序周期求和后与 300000 ms 比较；`count` 是行数，仅接受裸整数 |
| `["fields","cycle",">=","capacity"]` | 拒绝比较时长和件数，不因当前数值恰好相同而放行 |
| `["fields","start","<","duration"]`（`shift`） | 同为 ms，起点不是持续时长。时点、坐标、速度不直接求和 |

只做白名单内的精确换算，阈值及换算结果须落在 JSON 安全整数范围。例如 1000 us 是 1 ms，1 us 不四舍五入成 0 ms。比较两个已标注字段须同类型；只标注一侧也拒绝。两个未标注整数仍按原始数值核对，不证明量纲相同。物料单位、实测特性等依赖实例的字段不猜单位，不接受带量类型的阈值。

有工程规则的关联草稿随确认保存 `quantityContract`（版次、字段绑定、允许的运算及单位比例的分子/分母）。首次提交若依据缺失或已变化，须重新预审；已确认的历史 `trace` 只返回当时记录，未提供为 `false`，不补填当前定义。这不是发布审批或历史执行解释器。

### 开发 Studio 契约

`POST /api/projects/<id>/language`。每次要求 `project` 与 URL 一致，`expected` 为该项目当前草稿代次。输入错误或代次变化返回 `ok:false`；`ok:true` 仅表示完成了请求，须另查 `valid`、`conflicts`、`diagnostics`、`warnings` 和是否有 `draft`。下例对应独立整车样本初始代次，不是运行时常量。

```json
{"project":"lydia","expected":0,"action":"inspect","object":[["recipe","EV-R1"],["op","整车合装"]],"candidates":"rework"}
```

| action | 其余参数与结果 |
|---|---|
| `catalog` | 可选 `entity`。返回对象路径、可用身份、文本引用作用域标注和工程量类型。 |
| `inspect` | `object` 为本代次路径或服务端给出的 UID，可选 `candidates` 字段。返回字段、可改范围、引用、源码范围和候选。工序另有 `ir` 与 `renameReview`。按 IR 的 `recipe` 和 `op` 可以反向构造上例路径。 |
| `check` | 可选 `policies`，检查当前规范化工程。 |
| `link` | 传 `bundle` 源文，可附 `lock`、`policies`、`rulebook`。返回 `origin.lock`、模块目录、规范化源码、制品清单及规则检查结果。不赋予候选当前项目身份。 |
| `editor-check` | 开发 Factory 宿主通过 `/compile` 显式传 `action:"editor-check"`、项目、代次和 `source` 或 `model`，调用同一语言服务。返回规范化源码、编译范围、规则与静态检查，`comparison:"independent"`，不发票、不延续对象身份。无此动作的原 `/compile` 契约不变。 |
| `behavior-preview` / `behavior-prepare` | 传 `object`（工序）、`application`、`role`、`branches`、`scenario`；可附 `policies`。每条新增转换须在同一次隔离试制中执行，且工单履约完成。仅后者可返回关联票据。 |
| `editor-preview` / `editor-prepare` | 与 `preview` / `prepare` 一样提交变更命令，并额外提交 `source`、`model`、`bundle` 加 `lock` 三种完整结果之一。两条路径独立编译，规范化源码和完整制品都必须一致。未申报更改拒绝，不从完整快照推断改名。 |
| `compare` | 完整 `source` 或工程 JSON `model` 二选一，可选 `policies`。走相同编译器，与当前工程按路径比较，列新增、删去、同类中顺序及字段差异；不按相似度猜改名，不产生保存票据。匿名行按出现位置比较。 |
| `preview` / `prepare` | `left`、可选 `right` 是同一基线的两组字段变更，可选 `policies`。返回直接 `changes`、含间接联动的 `diff`、候选源码、清单和诊断。只有 `prepare` 通过才返回 `draft`。 |
| `undo-preview` / `undo-prepare` | 只反向应用当前已确认的整组变更，重新执行原规则、编译与演进核对，对照原文和完整制品。不倒退代次，不越过后续变更。 |
| `redo-preview` / `redo-prepare` | 仅当前代次是已确认的撤销时可重做。`canRedo` 表示此条件，不代替审批；每次撤销、重做均重新核验并记录 `operation` 和 `inverseOf` 原确认号。 |
| `trace` | `generation` 指已确认目标代次，`uid` 必须属于变更前或后。返回确认编号、前后清单、变更、影响、规则、诊断和前后对象；新增时 `before:false`，删除时 `after:false`。独立核对两份原制品，不能用当前草稿补历史。 |
| `released` | `revision` 指开发发布 R，`uid` 是该次发布的工序身份。依原发布记录及确认号打开原日志，返回原工序、窗口、事件上界、对应工单、批次、派工和该轮量测与处置。未提供工单级运营记录为 `visits:false`，有记录但无匹配为 `[]`。 |

变更示意（将占位值换成上一步实际返回的 `uid`）：

```json
{"project":"lydia","expected":0,"action":"preview",
 "left":[{"uid":"<uid>","field":"cycle","before":200,"after":225}],
 "right":[{"uid":"<uid>","field":"setup","before":0,"after":5}]}
```

[会话](../../mes/engineering-session.sls)以项目、身份起始代次和首次确认前的限定路径生成 UID；调用方应当作不透明值，不能提供映射。全部规范化节点都有 `objectId`，可用于 `inspect.object`、变更命令及 `trace` 的 `uid` 参数。原 `uid` 仅在具有稳定具名路径时返回该值，否则为 `false`。经审查的工序改名、位置调整连同后代保留身份。匿名重复项数字是同类中从 1 起的位置，不是独立身份证明；只在命令保证所属对象与子序列延续时沿用出生位置，不开放匿名集合的任意换行或替换。独立源码保存、项目复制或无连续记录的代次不推断延续，即使编码相同。CLI 的定位值仅供本次文件查询。`range` 是输入源码中的 UTF-16 半开区间；工程 JSON 与合并候选按其规范化源码定位。不能核对原节点时为 `false`。

每支至多 64 项。根路径 `[]` 可递增 `version`。`op` 允许 `id/setup/cycle/capacity/limit`，`part` 允许 `label/lot`，`asset` 允许 `shift`，`unit-instance` 允许 `wipLimit`。另支持 `need.qty`、`dose.qty/timing`、班次时间和布局尺寸、设备及货架几何、装配坐标、通道速度和缓冲等，准确范围看 `inspect.editable`。一组至多一次对象改名，非工序改名独立成组。单支重复、过期原值、未知字段、空变更拒绝；跨支同值合并，异值给出双方冲突，不部分应用。编译、演进或错误级规则不通过时不提供票据。

**工艺结构**：选中 `recipe`，以其 UID、`field:"steps"`、`before` 完整工序名序列，提交 `after` 新序列。字符串保留本路线原对象，可重排；省略表示删除；`{"copy":"白车身焊装","id":"焊点复核"}` 复制原定义；`{"create":{...}}` 使用原生工序 JSON 新建。新增/复制每条路线一次最多 64 项。复制只复制定义，不带执行事实；新对象及其具名后代获得新的出生序号。撤销不回退序号。被引用、同时修改、共享或规则含义未判清的工序不可直接删除；不能在同组改名和调整结构。新建对象不能占用同一基线的旧名。恢复上一组时核对原制品、原文及变更规则。

以 `expected` 对应的工程为共同基线。不同路线或同一工艺不同原始间隙的纯插入、变化区间完全分离的两次纯重排、共同保留非空序列的两次纯删除可以合并，仍须重查引用和编译。相同间隙不同插入、重叠或嵌套的竞争重排、删除与修改相撞均不猜顺序。完整 `diff` 含新增/移除的原生字段、位置及字段差异；`impact` 来自工程影响分析，给出需核对的产品、前后工艺及额外审查范围，不是产能、质量或交付保证。不跨路线移植工序，不自动合并跨代次、跨工程、任意子树或源文件。

[Studio 适配](../../mes/studio-language.sls)复用[草稿确认](../../mes/projects.sls)：复核 `prepare` 返回结果后，将 `draft.intent` 的全部字段和 `draft.confirmation` 一起传给原项目 `/draft`；结果不明时向 `/draft/status` 只发 `{"confirmation":"原确认号"}`。服务端把基线、前后完整制品、身份延续、差异和规则存入原有 `draft_confirmations.candidate`；仓库的提案记录不能替代这一步。首次提交核对精确输入、来源、制品及场景预演，在同一事务检查代次、更新工程和标记确认；失败、竞争失败和仅准备都不形成新历史。重复提交原确认只读回原结果。

### 基线、分支与三方合并

[工程仓库](../../mes/engineering-repository.sls)只在开发 Studio 的项目索引初始化追加式 `engineering_revisions` 表。分支不是另一个运行实例，也不写草稿或制造事件。下列动作同样需要当前 `project`、`expected`：

1. `baseline-save` 提交 `name`、`ticket`，可同时提交 `bundle` 和 `lock` 核对当前制品并留存模块来源。`record.revision` 是服务端基线号，`version:0`。同名不证明是同一基线。
2. `branch-save` 提交 `base`（基线号）、`name`、`ticket`、`previous`、`left`。首版 `previous:false`，续版指定同名分支的精确前版号。`left` 每次是相对原基线的**完整命令集**，不是相对前版的补丁。保存前核对规则和编译，事务内再核对项目代次和分支头；同票异意拒绝。不是试制场景已验证的承诺。
3. `repository` 列本项目版本。`revision` 按 `revision` 或 `ticket` 二选一读取原快照；回执不明先独立核对，禁止盲重试。旧版可查，不自动换到新分支头。
4. `merge-preview` / `merge-prepare` 提交 `versions:["版本A","版本B"]`，也可只取一个版本。只接受同基线的不同分支，核验代次、来源、身份、工程契约及规则，重新从基线编译各提案、比对其原制品，再执行三方合并。过期不自动换基。冲突不发票据；成功准备后仍使用 `/draft` 完成场景预演与确认。`trace` 可回查 `parents` 和 `origin.base`，不把仓库版次当生产 R。

未提供跨工程合并、任意子树移植、自动换基或分布式模块发布库。

### 增量编译、安全重构与静态分析

- [编译器](../../mes/factory/model.sls)的 `recompile-factory` 只接收同一进程内编译的基线。先展开并校验完整输入；仅当**所有非路线定义相同且该路线完整定义相同**时复用原路线。共享声明变化保守重编。每次仍重建链接、全局校验和诊断。不是跨请求持久缓存；独立的提交、试制、历史和一致性验证不信任客户端缓存。
- `compilation.reused/rebuilt/removed` 报告实际路线，`before/after` 沿变更两侧的包含父级、反向链接取得关联路径，包括共享选择器。它是影响解释，不是跳过全局检查的许可。CLI `diff` 用左侧作基线，按路径比较；`audit`、`diff` 和 `check` 都含静态结果。`trace` 只返回当代证明留存的 `analysis` 和 `compilation`，缺失返回 `false`。
- [安全改名](../../mes/engineering-refactor.sls)以原身份和原值定位。产品、路线、资源池、资源、位置、班次、单元等按白名单开放（以 `inspect.editable` 为准）。只改已解析的入边，重编后对照全图，所有原边都须落在迁移后的同一目标。保留后代身份；拒绝同域冲突、未判定文本捕获、独占改写共享选择器。工序继续用专门审核。不会改写外部订单、场景脚本、历史或未建模的外部引用；变更前另核对这些输入。
- [静态检查](../../mes/engineering-static.sls)按首条命中语义扣除已覆盖的整数范围，从路线首工序、在制接管点遍历条件、顺序、返工、并行和汇合边。`analysis.findings` 给出 `shadowed-route`、`unreachable` 和 `parallel-contention`。并行只检查两支首工序能否同时配齐互斥资源，不预测日历、实际占用或交付。忽略跨条件相关性，不保证发现所有不可达路径。提示不是硬拒绝；原编译错误与错误级工程规则仍阻止关联提交。

### 声明式行为与编辑器

[行为组合](../../mes/engineering-behavior.sls)的一条 `branches` 示例，对应 `examples/business/dossier.scm` 的 A / 打标；须同时把试制输入中的原动作替换为新动作，不能把既有动作的结果算作覆盖：

```json
{"id":"复查开工","event":"复查完成","label":"核数开工","instruction":"复查数量",
 "steps":[{"command":"check-wip","captions":["在制批号","数量","凭据"]},
          {"command":"begin-work","captions":[]}]}
```

可附 `requirements`、`guards`（规则编号数组）及本次新增的 `guard` 定义。每次 1–16 个分支，每个 1–16 步、至多 24 个工位输入。能力签名派生输入类型、绑定和起止状态，原业务编译器验证事务顺序；不接受自行声明状态或常量观测。只新增本站独占应用或追加转换，不覆盖标准、共享应用或授权。原 `trial-action` 检查履约和覆盖，确认时一并保存模型与当前场景，撤销/重做一并恢复。不会写生产或自动发布。

工程核对右栏可按目录切换对象（包括匿名项），将修改加入变更组；源码、模型 JSON、带锁模块可独立核对或与变更组交叉核验。原文定位只读。工程版本支持保存基线、分支、按票据复核、查阅和预审合并；历史按对象与确认代次查询。元模型表单可选择「关联预审」，只提交显式更改的字段和完整模型。普通设计器经宿主 `apply-edit!` 时共用语言检查，但未逐一实现结构命令；选择独立保存会中断身份链，不能把同名快照当作连续编辑。

### 验收与边界

[索引及规则测试](../../tests/factory-language.ms)覆盖无单、跨路线同名工序、单元定义与实例、选配来源、广域许可、整拼、结构差异、PPR 和四个行业模型。[Studio 测试](../../tests/studio.ms)覆盖两支合并、冲突、非法末项、篡改、竞争提交、整组撤销、重开后按原代次取证与同名重建隔离。

在制造工程从工程树或工艺线选择工序 → 右侧「引用与变更」→ 定位源码、预审提案、复核联动再确认。选中工艺版本可调整位置、插入副本、移除并预审；原主数据、组合和单元设计器仍可用。源码定位只读，不能用原入口的独立保存伪造身份连续性。按 R 查原派工时保留当时工序名及工单、批次，不以当前设计替换。

[开发发布关联](../../mes/engineering-evidence.sls)只在原有发布流程携带 `draftGeneration` 且工程原文、代次和完整制品一致时写入服务器取得的确认号。不修改原发布许可或自动发布。未关联的初始版本、回滚、新项目及来源不符时拒绝反推。按原 R 加载完整归档，检查该次发布窗口，逐工单取该 R 的实际派工，共享派工只取明确成员；不把继承的旧派工当作新版本实绩。尚无跨所有编辑器的对象注册表、全域凭据联查、企业批准策略分发或生产浏览器明细授权。

以下在隔离副本运行，不监听端口；后一项会在新临时目录创建开发模式的发布日志，仅作软件试验：

```sh
npm run build && node tests/engineering-review.mjs
./scripts/swish tests/engineering-evidence.ss
```
