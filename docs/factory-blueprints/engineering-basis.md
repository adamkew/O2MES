# 沿用工时依据与控制卡前，先核对工序

[联合维护](engineering-change.md) · [改名预审](engineering-query.md#工序改名预审) · [控制计划](engineering-conformance.md) · [试制证据](engineering-trial.md) · [反例](../architecture/manufacturing-cross-references.md) · [离线库](../../mes/engineering-basis.sls) · [回归](../../tests/factory-basis.ms)

**先找出原依据对应的工程，不要拿重登记后的工程同时当作原件和候选。** 工艺师要核实旧工时研究现在调哪道工序；质量工程师要核实独立控制卡现在检查哪道工序。相同的代次、工序名和节拍都不能证明是同一项工作。此工具只列明差异、对应关系和需要复核的地方，不批准沿用，不保存或改写任何输入。

## 使用方法

在仓库根目录按权限使用本地完整资料。报告含规范、实物编号、工时依据和例外理由，不是脱敏文件。结果仅写标准输出，勿重定向覆盖原件。

```sh
b() { ./scripts/swish scripts/engineering-basis.ss "$@"; }
p=examples/industrial/joint
# 只有当前工程：可查卡片目标，但不能确认历史适用性。
b - examples/industrial/bcm.scm "$p/bcm-control.scm"
# 以下文件由工程师另存，示例包制备见联合维护。第三个参数 - 表示未提供控制卡。
# b original.pack proposed.pack -
# b original.pack proposed.pack "$p/bcm-enhanced-control.scm"
# b original.pack re-registered.pack "$p/bcm-control.scm" renames.scm
```

[命令行](../../scripts/engineering-basis.ss)前三个参数是 `REFERENCE|- CANDIDATE CONTROL-PLAN|-`，第四个可选 `RENAMES`。每个文件只读一个数据表达式。原件、候选各自可为原生 Factory 或联合包。Scheme 调用 `(review-basis reference candidate plan [chain])`，传已编译工厂或完整联合包，缺原件、卡或链用 `#f`。候选必须完整；跨厂、两份联合包工程号不同、包复建不一致、卡片格式错误或改名链校验失败均拒绝，不返回部分报告。一个正常完成的核对也可能列出阻断，**要读报告，不能只看退出码**。

### 先看范围，再看结论

- `reference`、`candidate` 列工厂、版次和所给联合包的工程号、代次、目录和选择版次。两端分别复建，不按名称拼接历史。`control-plan` 标识同一张独立卡；新旧两张不同卡须分别核对。
- `sites` 取原包和候选包全部受管工时成员、控制卡全部 `at` 的并集，以**路线、产出、工序**三元组去重。包含本次未变化的站，不扩成全厂所有工序；没有卡时不会替工程师生成卡。只给两份原生工厂又不给卡，结果是 `no-basis`，不是零风险。
- 总 `status`：`no-reference` 表示历史未知；`no-basis` 表示没有可核对的列或条款；`attention` 表示失配、改名、疑似复用或原有阻断、人工试制复核；`review-required` 包括一般变化、工时管理变化或对照不全；`same-listed-fields` 只指本次所列内容。没有任何一种结果代表批准或自动验收。只有当前资料时，即使总状态是 `no-reference`，也要读当前卡的逐项结果。
- 有参考工程且有卡时，`assessment` 取同一次[符合性检查](../../mes/engineering-conformance.sls)与[试制清单](../../mes/engineering-trial.sls)，包括 `decision`、`agenda`、受影响与待试成品、触发项、`failures`、`gaps`、演进、锁定规范漂移、未列工序、未覆盖工时和提示。未提供任一项为 `not-compared`，不以自身对照代替。完整依据仍查原报告。`ready` 只是可以尝试运行，本工具不运行试制。

### 每个站分开读三件事

1. **原键还指向什么？** `before`、`after` 只解析 `where` 原键。缺路线、缺工序、产出不符分别为 `missing-recipe`、`missing-step`、`wrong-output`；缺原件为 `not-provided`。旧端未找到而新端找到为 `no-original-target`，不能据此补造历史。两侧均找到才列 `changed`：类型、站序、计时基准与单位、准备和节拍（ms）、资源候选与实物、完整有序检验来源、程序、有效用料及声明等。`physical` 中的 `#f` 是未提供实物映射；不是派工、在岗或校准证明。整套 BOM 只在首站列计时上下文，不虚构逐站投料。
2. **究竟改了什么？** 无改名链，工序类型改变标 `possible-reuse`，不推断去向；同类换装或其他内容变化标 `definition-changed`，也要核实是否取错站。`other-linked-fields` 提示另核控制、路线或单元等字段，`feed-key-order` 仍保留结构提示，不改变既有试制政策。仅准备或节拍变为 `timing-only`，不表示工时获准。`maintenance` 独立表示工时依据、共同默认、成员固定或继承。`changed` 包括同值固定；固定成员不跟随默认值改变。两包间新增、退出为 `added`、`removed`。没有包是 `not-provided` 而不是 `not-managed`。
3. **原卡到底核了什么？** `control.before/after` 逐条列期望、实际和结果。`coverage` 为 `not-provided`、`not-covered`、`cycle-only`、`cycle-and-other` 或 `no-cycle`，指条款构成，不代表条款充分。只要求节拍的卡即使 `matches`，也可能在核另一台设备的工序。未覆盖的新站仍查 `assessment`；本工具不增删条款或触发项。

## 可选：按明确顺序核对改名

改名链仅是一条待核对的解释，格式如下。每行是工艺、当步原名、当步新名，不接受人工填写的 `scope-match` 结果。

```scheme
(renames
  ("PCBA-Base-R1" "ICT" "针床电测")
  ("PCBA-Base-R1" "遮蔽选择涂覆" "ICT")
  ("PCBA-Plus-R1" "ICT" "针床电测")
  ("PCBA-Plus-R1" "遮蔽选择涂覆" "ICT")
  ("PCBA-Service-R1" "ICT" "针床电测")
  ("PCBA-Service-R1" "遮蔽选择涂覆" "ICT"))
```

[核对器](../../mes/engineering-references.sls)从原工厂逐步执行原有内存预审，核占名、共享、未判定关系、企业采用、完整编译和演进。最后须与候选的**整份规范化 Factory** 相等。链只说明所给次序可解释这对原生快照，不认证真实操作历史，不证明联合包中独立决定相同。若同时调时、改标签或升工程版，应另备纯改名节点分段核对，或不带链查看差异。绝不通过忽略额外字段来接受不相等的候选。

例如上例，在明确链下，旧 `ICT` 对应 `original-now.where` 的“针床电测”，而旧键在候选仍存在，`current-from` 为“遮蔽选择涂覆”，故为 `name-reused`。若旧键已空为 `renamed`；仅在新侧出现且可反查原键为 `renamed-here`。**核对不会把原卡移到新站。** 目标已改名、旧名被复用或历史不明时，须由资料责任人复查原始研究、控制要求和变更依据。未核对外部签章、真实设备或现场履约；不改登记、试制、发布及历史证据规则。
