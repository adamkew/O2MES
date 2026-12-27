# O2MES｜当前阶段与交接

[项目宪章](AGENTS.md) · [生效决策](docs/decisions/README.md) · [保障计划](docs/decisions/verification.md)

这是当前快照，不是任务授权或累积日志。每次里程碑替换过时内容；启动前再核对工作树、来源与运行状态。

**先恢复判断**：[整体目标与上位约束](docs/decisions/README.md#从整体目标判断局部方案) → [增量与能力继承](docs/decisions/product/PDR-008.md) → 当前评审。目标是让工程师用模型构建不同工厂的 MES，让岗位据此履约，并让分析结果能追证和反馈到新方案。不能从上次最后一条任务、测试或原型推断产品范围。

## 已有与尚未交付

- **正式实现基线**：Factory v28、编译器 35、规则 29、运行时 34；PPR 协同、原生单元、资产共享、融合工作台已存在。实际版次以[元模型](metamodels/factory.scm)及[清单](mes/factory/manifest.sls)为准。当前的五个工作目的、三个技术模块与目标五入口不是同一划分。
- **已确认方向**：模型驱动、前端不编排工厂业务；产品一级入口为制造工程、生产计划、制造执行、制造分析、制造推演（方案 B）。实时监控归执行；推演独立直达，也接收工程、计划、执行、分析的验证上下文。五种工作共用视觉和模型契约，内部交互独立。旧三应用不再是目标产品、实现或权限分类；现有入口和代码仍未迁改。见 [PDR-007](docs/decisions/product/PDR-007.md)、[ADR-011](docs/decisions/architecture/ADR-011.md) 和[系统图谱](docs/architecture/system-map.md)。[C 2.0-B](docs/prototype/o2mes-c2-b.html) 的蓝橙视觉与「制造工程」专业交互是继承基线，不恢复其五区导航。执行沿用原 C 的岗位工作方式，分析独立从问题取证。离线记录不提供真实办理。
- **第 1、2 阶段已交付设计文档**：[能力](docs/ui-workflow/o2mes-2.0/01-capabilities.md)、[岗位](docs/ui-workflow/o2mes-2.0/02-roles.md)、[信息架构](docs/ui-workflow/o2mes-2.0/03-architecture.md)、[场景](docs/ui-workflow/o2mes-2.0/04-journeys.md)、[视觉与交互](docs/ui-workflow/o2mes-2.0/05-interaction.md)、[路线图](docs/ui-workflow/o2mes-2.0/06-roadmap.md)。原则已定，细节和实施范围待评审。现有 [DESIGN.md](DESIGN.md) 是正式界面旧蓝色基线，非 2.0 新配色。
- **协作治理与架构交接**：以根宪章、决策目录、项目 Skills 和验证规划恢复上下文。[ADR-012](docs/decisions/architecture/ADR-012.md) 确认五个后端实现组件与前端交付层，计划和受信执行分离；[系统图谱](docs/architecture/system-map.md) 区分目标划分、现有代码与技术基线，[领域建模评审稿](docs/architecture/domain-model-review.md) 保留复检和配送的静态证据。组件划分不代表已拆服务、已迁库或已接入 CI。运行数据、凭据、已安装依赖和缓存不随文档提交。

- **实测选配与固定产出**：[指定组合](docs/factory-blueprints/fit-v1.md) → [同工单候选比较、重选与整拼守恒](docs/factory-blueprints/selection-and-yield.md)。试算不预占，余板归原工单；仅软件试验，不是跨单优化或现场验收。
- **工程关系与委外**：[齿轮副、委外原件和通断矩阵](docs/factory-blueprints/engineering-relations.md)。在启用契约的提案上验证；不代表厂方图纸批准、供应商系统联调或现场验收。[动作参数来源与工序开工路径](docs/business-dsl.md#动作在一个事务中组合已有制造能力)检查继续生效。当前新开发目录为 `.runtime/studio-v28-c35`，不混用旧目录或迁移旧日志。
- **制造语言 P5.1**：[扫码与开工路径](docs/business-dsl.md#扫码与开工路径)按本站有效投料和事务效果核对首次开工。可证明全部阻断才拒绝，动态拆批和设备开工许可另作提示，不代替实际办理。
- **制造语言 P5.2 / P5.3**：[离线控制计划](docs/factory-blueprints/engineering-conformance.md#怎样读结论)仅对已证明有效投料相同的行内键序变化排除本站 `feeds` 触发。保留影响和继承复核，旧试制包按当前清单整包核验。[工序改名预审](docs/factory-blueprints/engineering-query.md#工序改名预审)按路线反查引用、在内存预演并核对独立候选，未实现改名写入。见[跨厂反例](docs/architecture/manufacturing-composition-review.md)。未改变制造执行契约。
- **制造语言 P5.4 / P5.5**：[跨资料引用反例](docs/architecture/manufacturing-cross-references.md)中，重登记时复用同名同节拍工序可让针床工时误指涂覆。[旧依据核对](docs/factory-blueprints/engineering-basis.md)已接入离线工具，分开比较联合工时、独立控制卡和试制覆盖；可选改名链须逐步预审并复建完整原生候选。只读，不改登记、试制或发布政策。
- **制造语言 P4.1 / P4.2**：[路线检验许可与来源](docs/inspection-sources.md)在当前工作树中实现，区别于早期编辑实验。普通许可明确路线；强制检验默认保留原版和文件，仅允许外部预批的同名同单位、限值不放宽的定向替代。已用隔离写方验证有实测的发布归档、撤销和回滚拒绝。仓库批准表为空，未接真实审批、文件验真或设备；正式界面整包样式审计仍未通过。本轮尚未提交。
- **建模效率试验**：[本地工艺族工作表与原生展开](docs/factory-blueprints/recipe-families.md)支持显式分组、型号绑定和变更预览；[产品选项联动和静态影响比较](docs/factory-blueprints/product-families.md)已用轴承和控制器做离线试制。不是生产契约升级、正式图形入口或独立人员效率结论。
- **制造方法检查**：[编译规则与定位边界](docs/business-dsl.md)涵盖多事实矛盾、自制件来源冲突和设备交接。正式 Studio 的定位交互待验收，不是 2.0 原型接通。另见[独立建厂与现场验证任务](docs/factory-authoring-trial.md)，目前没有独立团队效率或现场通过结论。

## 当前评审与下一决策

- **制造语言 P6 / P6.1**：[整体复审](docs/architecture/manufacturing-maturity.md)区分动作组合、标准适用范围与制造语义缺口。编译器 35 已检查[同一次派工的共同前提](docs/business-dsl.md#同一次派工的共同前提)：接单与首次开工的件数、主设备和主操要能同时成立，无程序时 `verified` 恒真。未改正式标准与执行内核。
- **制造语言 P6.2**：[分次实耗与完工路径](docs/business-dsl.md#分次实耗与完工路径)已提供非阻断编译提示，区别新备料无法结清、结清后无法报工、部分来源数受阻与预算未知。实际切片不能按件均分时另在 `operations.staged` 提示。未改变取料、扣料、报工或授权，版本不变。固定安装位检查和分步作业标准仍待评审实施。

- **第 3 阶段回到整体能力评审**：首轮三视角只读切片只覆盖局部取证，丢失工程建模，不作为整体基线，不在其上继续扩页。保留本地文件；不要依赖未跟踪的切片或任务契约草稿恢复目标。既有任务来源、责任推导、事项身份与追溯返回风险仍待验证，未据此修改正式代码。
- **制造工程 IDE 离线评审**：[PDR-009](docs/decisions/product/PDR-009.md) 确认常驻工程树、统一组件库、专业画布和右侧检查器编辑同一工程模型。[规划评审](docs/ui-workflow/o2mes-2.0/07-planning-review.md)分列 12 项能力、业务走查与本轮 P1–P8。[工程原型](docs/prototype/planning/index.html)已支持图形建模、关联与复用、选段批改和整组撤销。按[复核说明](docs/prototype/planning/README.md)在离线 Chrome 回归 A1、A2、B、C、D 多路线部分及新增交互；只验证本地提案，未接企业资产服务、正式编译、保存或试制，不是两厂验收。本轮未提交。

- **五入口运营原型已可离线复核**：[运营原型](docs/prototype/operations/README.md)复用保留版工程 IDE，含计划、执行、分析和推演的独立入口与部分上下文返回。此次对已有 HTML（SHA-256 `6b3b8b5f6f3668347cf38de8a7eaa2508706d3e1bbc72086e775a7a9a8264c5e`）运行 `node docs/prototype/operations/verify.mjs`，三种视口 1440、1280、390 回归通过。运营完整样式审计未通过：顶栏、侧栏与甘特窗口的按下态 APCA 对比不足，仍是评审稿。未接真实 APS、岗位队列、现场截面或推演内核；离线档案回放不是隔离执行。原型尚未纳入 Git。[现有在线推演](mes/forecast.sls)可从现场截面分支，不代表原型已接入。

1. 制造工程页面保持不动。资源先行、标准先行及真实验证仍保留独立验收。
2. 生产计划已有手工建单、同版路线比选和 APS 教学窗口的只读核对。下一增量建议评审外部指定依据失配时如何保留需求、挂起并反馈，再验证同厂换版不替换旧单依据，见[计划方法评审](docs/ui-workflow/o2mes-2.0/11-plan-method-review.md)。执行、分析和推演的真实工作验收仍分别保留；真实编译、隔离内核、写入、启动服务等另核授权。
3. 第 4 阶段两厂验收通过并获另行授权，才进入第 5 阶段正式升级。不维持两套正式入口。

## 交接限制

- 保持 O2MES 服务停止；不得自动启动、试运行、发布、覆盖或清理已有运行库及草稿。`.runtime/studio-v24` 与 `.runtime/studio-v24-unit-demo` 是不同的保留环境，不能互换或合并。
- 离线原型不代表正式产品变更；不沿用历史测试作为新验收。隔离实机、Docker 联调与外部系统接入以实际证据单列。
- 从仓库根启动 Pi，若换目录后提示信任，请由用户核对项目资源后选择。检查 `/skill:o2mes-architecture` 等命令可发现；必要时 `/reload`。新会话不依赖旧聊天摘要。
