# 路线检验许可、来源与替代批准｜Factory v28

**能用、要求测、获准替代、测过、获准放行，是五件不同的事。** 例如产品 G1 的两条路线都有“测宽”，R1 只许内控宽、R2 只许窄宽。即使 18010 µm 同时合格，也不能交换两张规范。工程师在工厂里写明方法；独立控制计划核对方法；质量责任方另行批准例外；发布写方重新核验；岗位履约仍要逐件或按计划取得真实凭据。

## 工程师怎样表达

[元模型](../metamodels/factory.scm)中 `execution.scopes` 允许为空，每条 `applies` 必须写齐规范、产出、工步、路线，不能省略尾字段。下面是互相独立的语法示意，不是批准图纸：

```scheme
(applies "内控宽" "G1" "测宽" "G1-R1")
(applies "窄宽"   "G1" "测宽" "G1-R2")
(applies "表面"   "G1" "测宽" "-")
```

- 通常用精确行。只开放两条就写两条。`"-"` 明确覆盖该产出**当前及未来**的全部同名普通检验；不是“沿用当前”、缺省或优先级。路线本身不得以 `-` 命名。
- [链接器](../mes/factory/contract.sls)要求每行至少命中一处 `first/inspect/test` 普通检验，不含通断网络。拒绝错产出、悬空、重复或重叠。允许备用；实际 `control.standard` 和每个 `inspection-plan.check` 均须获准。无普通工序时不填假行，`execution` 的普通定义与统一复检要求仍保留。
- `operations.specification` 自带路线和工步，不能借用普通许可；受控时按顺序追加在普通主附检之后。`continuity` 按网络生成点对，不能混入普通清单。来料、复检、审理和 SPC 各自绑定，不能按同名互换。SPC 只接入指定路线工步上实际使用的普通规范原件；换源或换版不能沿用同版控制图。
- Studio 的新增特性按产出、路线、工序定位，沿用量测工位和类型，不复制受控文件。编辑现有规范保留文件。源码与工程 JSON 使用同一个编译器；`invalid-inspection-scope` 以本次一基序号及四字段定位，`inspection-not-permitted` 指向主检或附检，`invalid-spc-source` 指向图计划。过期或不唯一时不靠重名猜测。
- 仅改许可也须重新审核完整制品和原验收；即使工序 IR 一样也不能当作纯节拍切版。产品族只自动修改受管、唯一的精确许可，不拆共享行。[工程查询](factory-blueprints/engineering-query.md)的 `matches` 与 `uses` 分开看。

## 来源怎样认定

```scheme
(standard "孔径" "-" 1 "um" 9980 10020 "Q"
  (inspection-file "DRAW-A" 2 "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"))
(specification "孔径" "B" "终检" "um" 9990 10010
  (specification-file "QC-B" 4 "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" 3))
```

两个示意摘要仅为测试值。元模型要求唯一包含父链，故两种定义各有自己的可选 `files` 子项（0 或 1）。普通规范版次在 `standard.revision`；批次规范有文件时取 `specification-file.specRevision`，无文件时为 1。文件版次与规范版次无关。两类文件均核编号、正整数版次、64 位小写十六进制 SHA-256，同号同版在同一工程及其受保护发布窗口间不得更换摘要。

[统一比较值](../mes/factory/inspection-source.sls)是 `(来源类别 特性 类型 规范版次 单位 下限 上限 量具 [文件])`。文件统一表示为 `(inspection-file 编号 文件版次 摘要)`。受控批次特性用主检量测工位，类型为 `"-"`；直接测量不虚构量具。普通规范可由多条路线引用；局部批次和生成点还要核原路线。没有文件的内联定义可以正常使用，不能据此取得替代许可。

[独立控制计划](factory-blueprints/engineering-conformance.md)的 `standard` 只核主检；`checks` 逐项核整个有序清单，包括 `standard`、`specification`、`continuity` 和原件；`inspection` 另核采样与岗位。控制计划不能由候选反抄。工程演进先比前版，再审候选自身，失败标明 `comparison` 或 `candidate`；通过也不是发布。非强制的普通规范仍区分编译合法、工程版次冲突和已使用规范冻结，不是每次编辑都需替代批准。

## 谁能批准，批准什么

强制质量规则按同一产出和受保护工步覆盖所有路线。首件协议还核原路线、新增路线、协议及前序。默认保持原来源、规范版本、文件和有效定义。换源、换版或改变文件不能因名字或数值相同自动通过。**申请人不能自行批准，候选工厂、工程卡、场景及客户端报告均无权添加例外。**

唯一的替代依据是运行安装侧的[只读目录](../metamodels/inspection-approvals.scm)，默认 `(inspection-approvals-v1)` 空表。由获授权的质量管理方在外部事先复核两份文件及其摘要、责任人和范围，再由部署管理员安装完整单表达式；应限制写权限，整份原子替换，不在工厂项目内上传，不把实厂决定写入示例库。结构如下（隔离合成示例，**不要安装**）：

```scheme
(inspection-approvals-v1
  (approved "EX-7" "engineering" "quality" "approval-record-7" "controlled trial" 1700000000
    (scope "示例集团" "本地厂" "法兰 · 作业应用与抽检升级" "FLANGE" "终检" "A" "B" "抽检升级策略" 1)
    (standard "孔径" "-" 1 "um" 9980 10020 "Q"
      (inspection-file "DRAW-A" 2 "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"))
    (specification "孔径" "-" 3 "um" 9990 10010 "Q"
      (inspection-file "QC-B" 4 "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"))))
```

- 字段顺序：批准编号、申请方、独立批准方、依据编号、理由、批准时刻（UTC Unix 秒，正值且不晚于审计时刻）、范围、原件、替代件。范围顺序为企业、站点、工厂名、产出、工步、原路线、目标路线、受保护策略号及版次（首件为 `quality/first-article-v1` 和 1）。
- 两端必须是有完整文件的普通或批次定义。精确单向匹配，不通配、不反向、不传递。逐项同名、单位相同，`原下限 ≤ 新下限 ≤ 新上限 ≤ 原上限`。同一本地定义换正文须换规范版次。不能以例外消除其他必检项、减少覆盖、替代控制图来源、改写既有实测或代办放行。
- 需要例外时加载整表，重复批准号、重复授权键、放宽、未来时间或畸形记录等使该次授权失败。可信边界是部署侧目录、时钟及其管理制度。系统核对登记值和一致性，**不**下载图纸、复算外部原件摘要、验证签章或认证批准人，也不是企业 QMS 在线审批系统。

## 查回当时依据

1. [发布写方](../mes/deployment.sls)在每次发布或回滚时，按[历史窗口和候选自身](../mes/factory/evolution.sls)核对，单次启用共用同一批准快照。撤销阻断此后仍需该授权的启用，不重写已生效窗口，不自动停机或召回。前版 R1 与候选 R2 自身都用到同一决定时，会有 `1 → 2`、`2 → 2` 两条引用，不是两份审批。
2. 获权复核者从发布记录 `evidence.inspectionApprovals[]` 读 `fromRevision`、`toRevision` 与 `approval`（规范化完整记录文本）。写方不接受客户端自填的替代依据。新日志 `release_windows.inspection_approvals` 保存每个窗口的依据；打开归档时校验模型、制品、边界、发布索引及依据，不重新请求今天的批准。单库不可变触发器及交叉核对不等于抗管理员联合篡改的签名。
3. 按原发布窗口、完整事务、工单、在制件、派工令牌、工步及件序号核对读数、原凭据与更正链。受控测量的 `revision` 是规范版次，`spec_source` 是实际类别，`source_document/source_revision/source_digest` 是当时文件（无文件为 `false`）。来源由内核从有效检验方案写入，不由仪器请求指定。审理双特性分别留源，单件复检的规范版次看 `standard_version`，不是装配版次。直接批次测量保留其本来身份和处置路径。放行另查同轮次处置及报工，不能用批准或任意一条合格读数代替。

## 复核与边界

- [路线矩阵及历史反例](architecture/manufacturing-route-scope.md)：27 个工厂、78 条路线、525 道工序，原 368 行按声明匹配范围重建为 377 条精确行；27 份工序 IR 与应用逐字节一致，不表示完整制品相同。Q7 主检 64 组、附检 144 组，含允许未选、未授权绑定及未来路线。样本不是企业批准资料。
- [专项 MAT](../tests/factory-inspection-sources.ms)、[Studio](../tests/studio.ms)、[直接测量](../tests/factory-operations.ms)和[复检](../tests/factory-review.ms)由 `make test-mat` 串行运行；另计 `python3 -B tests/inspection_approvals.py -v` 的[临时写方](../tests/inspection-approvals.ss)隔离集成，包括撤销后重启、非空归档、回滚及篡改拒绝。测试目录独立，不启动服务或连接设备。
- 当前为 Factory 28（148 类）、compiler 35、rules 29、runtime 34。按 [ADR-009](decisions/architecture/ADR-009.md) 使用新开发目录 `.runtime/studio-v28-c35`，不读取旧执行契约的日志，不自动推断旧许可的开放意图。重建试制及验收证据，不修改既有运行库。
