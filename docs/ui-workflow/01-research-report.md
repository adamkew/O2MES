# 参考素材分析报告

> O2MES 桌面 Web｜标准模式。素材不足，以下分析基于有限参考，仅据搜索摘要，未逐页验看或实测。

## 一、风格趋势总结

A 角色工作空间＋任务列表便于接班，但容易割裂上下文；B 工单／单件＋流程分支便于追溯，但找待办较慢。推荐 **A 入口＋B 详情**。

## 二、重点参考：最贴近当前项目的素材

### 参考 1：[AVEVA](https://docs.aveva.com/bundle/model-driven-mes-7.0/)
[任务动态适配](https://www.aveva.com/content/dam/aveva/documents/onesheet/OneSheet_ComposableandModelDriven-MES.pdf) → 按角色、工位、状态组织待办，不照搬表单目录。

### 参考 2：[Siemens](https://www.plm.automation.siemens.com/media/global/zh/Siemens%20SW%20Opcenter%20Execution%20Discrete%20White%20Paper_tcm60-103617.pdf)
返工与双向谱系（第9、14、16页）→ 单件分支追溯，不用整单状态覆盖异常。

### 参考 3：[SAP DM](https://help.sap.com/docs/sap-digital-manufacturing/execution/production-operator-dashboard-pod)
工位待办与不合格登记 → 终端就地提交，不把操作台当全局导航。

## 三、额外参考：开眼界但不一定适用

- [Apriso](https://www.3ds.com/products/delmia/apriso/center-excellence)：模板版本管理→工程验证发布，不照搬跨厂层级。
- [Tulip](https://support.tulip.co/docs/en/composable-mes-overview)：共享订单与步骤指导→跨岗共用对象，避免应用割裂。
- [Ignition](https://docs.inductiveautomation.com/docs/8.1/appendix/components/perspective-components/perspective-display-palette/perspective-alarm-journal-table)：当前告警与历史分离→追溯独立，不套用告警语义。

## 四、组件模式提炼

|组件|来源|建议|
|---|---|---|
|任务列表|[Mobbin Lemni](https://mobbin.com/explore/screens/68aa3af4-c84d-4a60-bffc-8e3935bc4b63)|筛选＋分栏摘要|
|对象详情|Siemens|单件分支＋事件轴|

## 五、色彩搭配借鉴

建议冷灰底＋深青主操作；琥珀标返工，配文字，不单靠颜色。

## 六、给下游的建议（总审核校正）

工程试制后按审批发布；生产只读、鉴权终端提交、历史追溯分入口。J 两阀套：独立复核在来料放行；UNIT-1 终检超差，授权、配送、补涂实耗各 1 ml，复检合格后仓管实收，无额外独立复核。两件分别实收后核账关闭。以 `examples/business/closed-loop-trial.scm` 为准。颜色以现有 `web/studio.css` 蓝色令牌为准，不新增青色主操作。

神似外观不是目标。Godly、Awwwards、Mobbin、React Bits、Supahero、60fps、UI Pocket、Pinterest 直抓受限；Mobbin 仅补搜摘要，Awwwards 无匹配。方法：ui-workflow、ux-design、frontend-design、design-dna。
