# 制造语言服务：引用、审查和整组改动

工程师可以先查一项设计牵涉哪些对象，再核对两组提案能否一起应用。例如把 G1 路线的「测宽」改为「终测」，同时调整节拍。核对内容包括 G1 的检验许可是否联动、G2 同名工序是否原样保留、候选能否通过原编译器和附加检查。**预演不是保存，确认草稿不是启用制品。**

这是开发环境 Factory 的工程后端、制造工程检查器和只读命令，未改生产接口、Factory v28 定义、编译器 35、规则 29 或运行时 34。没有第二份可编辑的模型。相关边界见 [ADR-001](../decisions/architecture/ADR-001.md)、[ADR-009](../decisions/architecture/ADR-009.md)、[ADR-012](../decisions/architecture/ADR-012.md) 和 [工程查询](engineering-query.md)。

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

## P1：工程约束与变更

[规则示例](engineering-policy.json)中，每条规则有唯一 `code`、`entity`、可选 `when`、必填 `require`、`severity`（`warning` 或 `error`）与 `message`。未命中 `when` 不检查。命中后 `require` 为假产生诊断。CLI `check` 有错误退出 1。附加规则按请求提供并随已确认改动留存，不是跨项目强制策略，不取代编译器、发布审批或执行不变量。

- `["count","steps",">=",2]` 检查直接子项数量；`["sum","steps","cycle","<=",901]` 汇总直接子项的整数字段，空集合为 0；`["fields","cycle",">","setup"]` 比较同一对象的两个整数字段。工序名义周期之和不是交付预测，规则作者负责单位和业务口径。
- `all`、`any` 至少一个条件，`not` 一个。`has` 检查包含集合名。`=`、`!=` 比较字段与同类型常量，`<`、`<=`、`>`、`>=` 仅整数。
- `["target","step","op",["=","kind","inspect"]]` 沿指定字段检查单个直接目标。无直接对象、共享选择器或实际目标类型不符时为假。未知字段或不可能的目标类型拒绝，不因没有实例或逻辑短路跳过语法检查。
- [解释器](../../mes/engineering-policy.sls)不接受程序或任意函数。每次最多 32 条规则，每个表达式最多 64 个节点、深度 8，超过 1024 条诊断拒绝而非截断放行。

`check`、`compare`、`preview`、`prepare` 可附 `rulebook:{enterprise,id,revision,rules}`。企业必须匹配工程运营组织，首版为 1，同一规则集逐版递增。确认变更后，后续连续变更自动带入规则，`policies` 只作本次增补；两者合计仍按同一上限。撤销恢复制造定义，不倒退规则版本，须通过当前变更留存的规则。未确认的预审不改变规则。**这不是企业批准库**：不自动跨项目共享，不约束普通源码保存，独立保存中断身份链与规则继承。

### 开发 Studio 契约

`POST /api/projects/<id>/language`。每次要求 `project` 与 URL 一致，`expected` 为该项目当前草稿代次。输入错误或代次变化返回 `ok:false`；`ok:true` 仅表示完成了请求，须另查 `valid`、`conflicts`、`diagnostics`、`warnings` 和是否有 `draft`。下例对应独立整车样本初始代次，不是运行时常量。

```json
{"project":"lydia","expected":0,"action":"inspect","object":[["recipe","EV-R1"],["op","整车合装"]],"candidates":"rework"}
```

| action | 其余参数与结果 |
|---|---|
| `catalog` | 可选 `entity`。返回对象路径、可用身份和文本引用作用域标注。 |
| `inspect` | `object` 为本代次路径或服务端给出的 UID，可选 `candidates` 字段。返回字段、可改范围、引用、源码范围和候选。工序另有 `ir` 与 `renameReview`。按 IR 的 `recipe` 和 `op` 可以反向构造上例路径。 |
| `check` | 可选 `policies`，检查当前规范化工程。 |
| `compare` | 完整 `source` 或工程 JSON `model` 二选一，可选 `policies`。走相同编译器，与当前工程按路径比较，列新增、删去、同类中顺序及字段差异；不按相似度猜改名，不产生保存票据。匿名行按出现位置比较。 |
| `preview` / `prepare` | `left`、可选 `right` 是同一基线的两组字段变更，可选 `policies`。返回直接 `changes`、含间接联动的 `diff`、候选源码、清单和诊断。只有 `prepare` 通过才返回 `draft`。 |
| `undo-preview` / `undo-prepare` | 只反向应用当前已确认的整组变更，重新执行原规则、编译与演进核对，对照原文和完整制品。不倒退代次，不越过后续变更。 |
| `trace` | `generation` 指已确认目标代次，`uid` 必须属于变更前或后。返回确认编号、前后清单、变更、影响、规则、诊断和前后对象；新增时 `before:false`，删除时 `after:false`。独立核对两份原制品，不能用当前草稿补历史。 |
| `released` | `revision` 指开发发布 R，`uid` 是该次发布的工序身份。依原发布记录及确认号打开原日志，返回原工序、窗口、事件上界、对应工单、批次、派工和该轮量测与处置。未提供工单级运营记录为 `visits:false`，有记录但无匹配为 `[]`。 |

变更示意（将占位值换成上一步实际返回的 `uid`）：

```json
{"project":"lydia","expected":0,"action":"preview",
 "left":[{"uid":"<uid>","field":"cycle","before":200,"after":225}],
 "right":[{"uid":"<uid>","field":"setup","before":0,"after":5}]}
```

[会话](../../mes/engineering-session.sls)以项目、身份起始代次和首次确认前的限定路径生成 UID；调用方应当作不透明值，不能提供映射。具名对象及可确定父级的具名子项才有 UID。经审查的工序改名连同其具名后代保留身份。匿名重复项数字为同类中从 1 起的位置，不是身份。独立源码保存、项目复制或无连续记录的代次不推断延续，即使编码相同。CLI 的定位值仅供本次文件查询。`range` 是输入源码中的 UTF-16 半开区间；工程 JSON 与合并候选按其规范化源码定位。不能核对原节点时为 `false`。

每支至多 64 项。根路径 `[]` 可递增 `version`。`op` 允许 `id/setup/cycle/capacity/limit`，`part` 允许 `label/lot`，`asset` 允许 `shift`，`unit-instance` 允许 `wipLimit`。一组至多一次工序改名。单支重复、过期原值、未知字段、空变更拒绝；跨支同值合并，异值给出双方冲突，不部分应用。编译、演进或错误级规则不通过时不提供票据。

**工艺结构**：选中 `recipe`，以其 UID、`field:"steps"`、`before` 完整工序名序列，提交 `after` 新序列。字符串保留本路线原对象，可重排；省略表示删除；`{"copy":"白车身焊装","id":"焊点复核"}` 复制原定义；`{"create":{...}}` 使用原生工序 JSON 新建。新增/复制每条路线一次最多 64 项。复制只复制定义，不带执行事实；新对象及其具名后代获得新的出生序号。撤销不回退序号。被引用、同时修改、共享或规则含义未判清的工序不可直接删除；不能在同组改名和调整结构。新建对象不能占用同一基线的旧名。恢复上一组时核对原制品、原文及变更规则。

以 `expected` 对应的工程为共同基线。不同路线或同一工艺不同原始间隙的纯插入可以合并；同一间隙不同插入、同一顺序的竞争重排、删除与修改相撞均不猜顺序。完整 `diff` 含新增/移除的原生字段、位置及字段差异；`impact` 来自工程影响分析，给出需核对的产品、前后工艺及额外审查范围，不是产能、质量或交付保证。不跨路线移植工序，不自动合并跨代次、跨工程、任意子树或源文件。

[Studio 适配](../../mes/studio-language.sls)复用[草稿确认](../../mes/projects.sls)：复核 `prepare` 返回结果后，将 `draft.intent` 的全部字段和 `draft.confirmation` 一起传给原项目 `/draft`；结果不明时向 `/draft/status` 只发 `{"confirmation":"原确认号"}`。服务端把基线、前后完整制品、身份延续、差异和规则存入原有 `draft_confirmations.candidate`，不新增表。首次提交核对精确输入、来源、制品及场景预演，在同一事务检查代次、更新工程和标记确认；失败、竞争失败和仅准备都不形成新历史。重复提交原确认只读回原结果。

### 验收与边界

[索引及规则测试](../../tests/factory-language.ms)覆盖无单、跨路线同名工序、单元定义与实例、选配来源、广域许可、整拼、结构差异、PPR 和四个行业模型。[Studio 测试](../../tests/studio.ms)覆盖两支合并、冲突、非法末项、篡改、竞争提交、整组撤销、重开后按原代次取证与同名重建隔离。

在制造工程从工程树或工艺线选择工序 → 右侧「引用与变更」→ 定位源码、预审提案、复核联动再确认。选中工艺版本可调整位置、插入副本、移除并预审；原主数据、组合和单元设计器仍可用。源码定位只读，不能用原入口的独立保存伪造身份连续性。按 R 查原派工时保留当时工序名及工单、批次，不以当前设计替换。

[开发发布关联](../../mes/engineering-evidence.sls)只在原有发布流程携带 `draftGeneration` 且工程原文、代次和完整制品一致时写入服务器取得的确认号。不修改原发布许可或自动发布。未关联的初始版本、回滚、新项目及来源不符时拒绝反推。按原 R 加载完整归档，检查该次发布窗口，逐工单取该 R 的实际派工，共享派工只取明确成员；不把继承的旧派工当作新版本实绩。尚无跨所有编辑器的对象注册表、全域凭据联查、企业批准策略分发或生产浏览器明细授权。

以下在隔离副本运行，不监听端口；后一项会在新临时目录创建开发模式的发布日志，仅作软件试验：

```sh
npm run build && node tests/engineering-review.mjs
./scripts/swish tests/engineering-evidence.ss
```
