# 沈阳里达整车工程走查

公开参考：[华晨宝马沈阳工厂](https://www.bmw-brilliance.cn/cn/zh/company/shenyang-plant.html)、[BMW Group 2022 年 6 月厂区开业资料](https://www.press.bmwgroup.com/global/article/detail/T0401453EN/bmw-brilliance-plant-lydia-inaugurated%3A-digitalization-empowered-vehicle-plant-sets-new-standards-for-future-oriented-vehicle-production?language=en)。依据官方搜索摘要选取沈阳里达厂区、BMW i3 与冲压、车身、涂装、总装四大工艺；未获取厂方内部模型。以下均为 O2MES 教学仿真，不代表现行排产、设备布局、操作规程或验收标准。

原生单元对照：目录模型和[总装单元组合包](../examples/automotive/lydia-unit.inc.scm)的试验都使用 Factory v25。前者 101 条事件，后者为同一段合装、调整与末检新增一次准入、五次派工关联和一次出站，共 108 条。两者在 1070 ms 均完成一辆。参见[不写 DSL 的可视化操作](ui-workflow/unit-studio/README.md)和[组合、试跑与核对命令](manufacturing-units.md#从里达案例试跑)。

## 启动

在项目根目录运行 `make studio STUDIO_DATA=.runtime/studio-v27-ev`（首次选空目录），打开 [里达工程工作台](http://127.0.0.1:7311/?project=lydia&product=studio)。如需查看新版布局，请使用**未使用过的数据目录**，旧数据库里的草稿不会自动覆盖。[制造空间](http://127.0.0.1:7311/?project=lydia&view=layout) 使用 32 × 18 米的教学缩尺示意，6 台设备、4 个库位分两排生产单元与一排库位展示。图元取自通用轮廓，不是实机几何；没有新增物流通道或搬运时间。选择「总装车间」可定位三台设备，选择「整车合装」可反查合装台与装配岗，只有合装台有占地轮廓。

原生验证无需浏览器：

```sh
./bin/mes factory examples/automotive/lydia.scm examples/automotive/lydia-trial.scm
```

## 一辆车的走查

1. 在工程对象中查 `GA-01`，从总装车间进入整车装配线、合装站。设备和人员资源分列。反查整车合装，再查工艺版本 EV-R1。用“编辑对象”查看真实模型引用，不保存即可退出。可在产线下新增工位，工位下登记资源；运营模型新增根位置需要同步补齐区域，新增设备或人员需要相应实物或人员记录。先在副本试改。
2. 试制输入模拟 ERP 计划 EV-001，仓管收料、质检实测、另一人批准放行，四批齐套后准入、投放。工单绑定的是仿真车序 SIM-CAR-001，不是 VIN。焊装等虚拟回执也由内核推进，时间为压缩的仿真毫秒。
3. 从板料成形到白车身焊装、涂装、合装。板料包 1 套、面漆 4 L、动力电池包 1 套、底盘及内外饰套件 1 套。BAT-01 是一车一批的物料来源号，非电池序列号或安装位证明。
4. 943 ms 首检光束偏移 16 mm，超过示例上限 10 mm。查看计划员的返工用料复核提示，不能出现后面的凭据。950 ms RE-AIM 批准无需追加。1050 ms 复检 4 mm 合格，不重复扣电池；1060 ms 实收 FG-001，1070 ms 对账 CLOSE-EV。关单不是 ERP 已确认。
5. 分析追溯中选工单和批次 @B1，检查 6 道工序、8 次派工、2 次实测、1 次返工、1 辆入库。切换到顶栏 Operations 或 Runtime，确认新生产日志仍为空，试制记录不能自动转成现场事实。
6. 标准与治理中查看闭环标准、各工序线边配送标准、企业标准采用记录。未采用企业包时不能显示为已推广。发布、审批与现场执行仍使用原流程。

## 边界

本模型将四个车间串联成一条整车工艺，未独立建白车身子工单、并行分总成、整车配置选装、车间间运输单和电池件级拆换。下线灯光只是演示一次质量闭环，不是完整法规检验。下一轮应分开验证这些能力，不靠增加前端标签假装具备。
