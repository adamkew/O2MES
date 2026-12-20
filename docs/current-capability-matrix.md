# 第一阶段｜制造能力基线

盘点对象是当前工作树（含未提交的闭环与保障标准），不是只看 0.5.0 标签。改动前 `npm run build` 成功，`npm test` 29/29。新临时项目 `closed-loop` 的 Studio 草稿预演为 #117；这不是现场日志的事件数。

| 能力 | 可复用的事实与入口 | 工作台缺口 / 策略 |
|---|---|---|
| 模型与编译 | `metamodels/factory.scm`、`mes/factory/model.sls`、`manifest.sls`；发布模型、工单绑定、场景相互独立 | 增加展示契约，不改工厂存储版、复制或重放协议 |
| 制造工程 | `web/master-data.js`、`standard-work.js`、`business-designer.js`、`case-designer.js` | 从实际工艺追至绑定、用量和限值，编辑仍走已有校验保存链 |
| 业务应用 | `business-app` 已有 task、edge、page、block；`execution-report.sls` 输出 `app_starts/documents/workflows/cases`，`web/app-page.js` 渲染 | 不重造任务、表单或状态机；聚合当前办理节点及阻塞 |
| 岗位执行 | `adapters/operations.json` 8 岗位、4 业务域；`station.py` 和 `policy.py` 鉴权，`web/operations-product.js` 岗位预览 | 岗位不是个人授权；导航到原办理面板，不代理提交 |
| 工单与调度 | `web/order-flow.js`、`mes/factory/mom/production.sls`，`operations.jobs` 提供工单快照 | 工单选择、在制与实绩需共享标识；空项目仍能查看工程 |
| 质量与保障 | `quality-review.sls`、`capa.sls`、`spc.sls`、`assurance-tasks.sls`、`web/assurance.js` | 使用原生任务候选及实测信息，不能自己根据限值重判 |
| 物料和闭环 | `mom/fulfillment.sls` 与 `adapters/fulfillment.py`、`web/fulfillment.js` | 按单显示准入、返工、实收、对账；不按送达推实耗，不按完工推实收 |
| 设备与人员 | `operations.capabilities`、`status.runs/offline/device_cycles`、`web/device-board.js` | 按当前来源监控，不将预演期末说成实时状态 |
| 仿真与发布 | `web/experiment.js`、`releases.js`、`enterprise.js` 已有试制、标准采用和发布治理 | 工作台展示场景和版本依据，分清草稿、存档与当前现场；不把采用等同于复制 |
| 证据 | `operations-report.sls` 按单提供 `resource_actuals/material_actuals/measurements/proofs`，`web/job-history.js` 展示 | 增加按批定位的简表，保留完整履历。缺批次关联不猜，显示工单级范围 |
| 前端 | `web/studio.ss` 调度模式；`bridge.js` 管轮询与命令；`desks.js` 管投影与 URL | 复用一次 `view.run`，新入口可关闭；不新增轮询、数据库和网关 |

## 主线调整：汽车制造

里达厂区整车仿真作为新增工程入口与跨车间验证主线；阀套作为既有标准协议回归。`metamodels/factory.scm` 已有位置父级、区域根、资源位置和工序能力组。`web/factory.js` 的旧 `projectTree` 仅平铺分类；工程视图应从真实引用构造空间和产品工艺两棵树，而非工厂下直接挂路线。详见[对象关系契约](model-driven-workbench.md)。

## 原闭环回归样本

`./bin/mes factory examples/business/closed-loop.scm examples/business/closed-loop-trial.scm`：J 的首件 @B1 有 80 和 100 µm 两条记录，第二件 @B2 不继承 Q-FAIL。OIL-A 正常耗用共 6 ml，追加实耗 1 ml，来源账余额 5 ml。WH-1/WH-2 各 1 件；CLOSE 只证实关单。对照另一工厂、空现场、非工厂路线项目，防止把样例当通用模型。

## 本轮边界

原型中 11 个视角、其余演示单、静态工位图和 10 个时间点不作为产品数据。缺的不是通用建模器，而是将已有事实绑定到可验证视图的契约。多工厂推广、独立生产网关写入改造和物理设备验收不在本轮。
