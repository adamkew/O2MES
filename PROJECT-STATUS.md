# O2MES｜当前阶段与交接

[项目宪章](AGENTS.md) · [生效决策](docs/decisions/README.md) · [保障计划](docs/decisions/verification.md)

这是当前快照，不是任务授权或累积日志。每次里程碑替换过时内容；启动前再核对工作树、来源与运行状态。

## 已有与尚未交付

- **正式实现基线**：Factory v27、编译器 30、规则 28、运行时 33；PPR 协同、原生单元、资产共享、融合工作台已存在。实际版次以[元模型](metamodels/factory.scm)及[清单](mes/factory/manifest.sls)为准。当前五工作目的和三技术模块不等于已完成三视角升级。
- **已确认方向**：模型驱动、前端不编排工厂业务；借鉴 VDI 5600 过程视角，只设制造规划、制造执行、制造分析。旧三应用不再是目标产品、实现或权限分类；现有入口和代码仍未迁改。见 [PDR-007](docs/decisions/product/PDR-007.md)、[ADR-011](docs/decisions/architecture/ADR-011.md) 和[系统图谱](docs/architecture/system-map.md)。C 2.0-B 认可的是视觉；旧离线原型回放的是内核生成的记录，不提供真实岗位办理。
- **第 1、2 阶段已交付设计文档**：[能力](docs/ui-workflow/o2mes-2.0/01-capabilities.md)、[岗位](docs/ui-workflow/o2mes-2.0/02-roles.md)、[信息架构](docs/ui-workflow/o2mes-2.0/03-architecture.md)、[场景](docs/ui-workflow/o2mes-2.0/04-journeys.md)、[视觉与交互](docs/ui-workflow/o2mes-2.0/05-interaction.md)、[路线图](docs/ui-workflow/o2mes-2.0/06-roadmap.md)。原则已定，细节和实施范围待评审。现有 [DESIGN.md](DESIGN.md) 是正式界面旧蓝色基线，非 2.0 新配色。
- **协作治理与架构交接**：以根宪章、决策目录、项目 Skills 和验证规划恢复上下文。[ADR-012](docs/decisions/architecture/ADR-012.md) 确认五个后端实现组件与前端交付层，计划和受信执行分离；[系统图谱](docs/architecture/system-map.md) 区分目标划分、现有代码与技术基线，[领域建模评审稿](docs/architecture/domain-model-review.md) 保留复检和配送的静态证据。组件划分不代表已拆服务、已迁库或已接入 CI。运行数据、凭据、已安装依赖和缓存不随文档提交。

- **实测选配与固定产出**：[指定组合](docs/factory-blueprints/fit-v1.md) → [同工单候选比较、重选与整拼守恒](docs/factory-blueprints/selection-and-yield.md)。试算不预占，余板归原工单；仅软件试验，不是跨单优化或现场验收。
- **工程关系与委外**：[齿轮副、委外原件和通断矩阵](docs/factory-blueprints/engineering-relations.md)。在启用契约的提案上验证；不代表厂方图纸批准、供应商系统联调或现场验收。新开发目录为 `.runtime/studio-v27`，不迁移旧日志。
- **建模效率试验**：[本地工艺族工作表与原生展开](docs/factory-blueprints/recipe-families.md)支持显式分组、型号绑定和变更预览；[产品选项联动和静态影响比较](docs/factory-blueprints/product-families.md)已用轴承和控制器做离线试制。不是生产契约升级、正式图形入口或独立人员效率结论。
- **制造方法检查**：[编译规则与定位边界](docs/business-dsl.md)涵盖多事实矛盾、自制件来源冲突和设备交接。正式 Studio 的定位交互待验收，不是 2.0 原型接通。另见[独立建厂与现场验证任务](docs/factory-authoring-trial.md)，目前没有独立团队效率或现场通过结论。

## 下一决策（待单独授权）

1. 优先做[模型驱动完整性审查](.pi/skills/o2mes-architecture/SKILL.md)。重点检查 `web/workbench-report.js` 的任务聚合、`web/order-flow.js` 的责任推导、`web/fusion.js` 的事项身份、`web/workbench.js` 的追溯返回与原型回放假设。列出权威来源、缺失接口、风险和验证办法，不预判所有显示逻辑都应迁回后端。
2. 评审第 3 阶段方案：原路线图提出离线体验；后续建议采用隔离的真实内核交互验证。离线只读可以评审信息和视觉，不能证明办理。是否接入隔离内核、开放哪些试制动作，先确认再实施。
3. 第 4 阶段两厂验收通过并获另行授权，才进入第 5 阶段正式升级。不维持两套正式入口。

## 交接限制

- 保持 O2MES 服务停止；不得自动启动、试运行、发布、覆盖或清理已有运行库及草稿。`.runtime/studio-v24` 与 `.runtime/studio-v24-unit-demo` 是不同的保留环境，不能互换或合并。
- 本次治理不是新屏或业务变更；不沿用历史测试作为新验收。隔离实机、Docker 联调与外部系统接入以实际证据单列。
- 从仓库根启动 Pi，若换目录后提示信任，请由用户核对项目资源后选择。检查 `/skill:o2mes-architecture` 等命令可发现；必要时 `/reload`。新会话不依赖旧聊天摘要。
