# APS 工单到入库对账｜四厂软件验收包 v1

**判定范围：开发 Studio、四套参考工艺、隔离执行。** 文件是按 O2MES 当前 JSON 接口编写的合成报文，不是从真实 APS 抽取再脱敏的原件，不是 B2MML 或某厂商的交换格式。无需现场资料即可复验软件。没有厂方批准或生产授权，不能据此释放或宣称现场达标。

## 一、报文与工艺版本

[基线清单](v1/baseline.json)固定模型版本、主工艺、模型原文件及基础场景的 SHA-256。共用 Factory 元模型 28、编译器 35、规则 29、运行时 34。`generation: 0` 指新建项目代次，不是模型版本；`aps.revision: "01"` 指需求修订，不是工艺版次。主工艺名中的 R1 也不是批准凭证。

| 测试报文 / 原计划 | 制造定义 / 模型版 | 工单 / 主工艺 | 独立输入 | 工艺专项判据（均须有原始凭据） |
|---|---|---|---|---|
| [轴承 TEST-A-001](v1/bearing.json) | [轴承 v2](../../examples/industrial/bearing.scm) | A-S-01 / A-S-R1 | [场景](../../examples/industrial/bearing-trial.scm) | A-S 游隙 3 条有引用、在当时限值内的合格实测；实收 3 套 |
| [车身控制器 TEST-B-001](v1/bcm.json) | [BCM v1](../../examples/industrial/bcm.scm) | B-Base-01 / B-Base-R1 | [场景](../../examples/industrial/bcm-trial.scm) | 软件烧录；返工分支出现返工决定，Base 软件构建号合格读回至少 4 条；实收 4 台 |
| [低压门线束 TEST-C-001](v1/harness.json) | [线束 v1](../../examples/industrial/harness.scm) | C-L-01 / C-L-R1 | [场景](../../examples/industrial/harness-trial.scm) | 8 个端点的 28 个无序针脚对各 1 条合格实测，不能用总条数替代覆盖；实收 1 束 |
| [斜齿减速机 TEST-D-001](v1/gearbox.json) | [减速机 v1](../../examples/industrial/gearbox.scm) | D-H-01 / D-H-R1 | [场景](../../examples/industrial/gearbox-trial.scm) | 负载试验温升、振速、声压级、漏油、H 速比各 1 条合格实测；4 次受控交接接收含 RMA-G2-FURNACE7；实收 1 台 |

工艺数据和限值来自上述参考模型，不是行业文件给出的产品公差。浏览器使用基础场景；[专项测试](../../tests/studio-aps.ms)对 BCM 另加故障反馈、返工授权和重刷输入。减速机交接不替代委外责任账。测量条数不单独证明逐件谱系。

**复验准备**：在隔离副本中以同名的模型和基础场景新建项目，核对清单。仅在报文副本里把 `project` 从 `test-*` 换成新项目实际标识；浏览器分配本地 `ticket`。脚本自动完成绑定。不要改代次规避拒绝。`earliest`、`due` 为相对起点的整数毫秒，交期刻意比场景原请求多 1 ms，用于查出误用预置需求。`windows: []` 表示未给详细排程，不代表已有设备预约。

**批准登记**：四份均为软件验证候选，`plantApproval: null`。对每个工厂，生产评审须另核工厂及适用产品、受控工艺文件号与版次、完整制品与绑定、批准人及授权角色、批准记录与时间、启用窗口及撤销情况。缺一项即不判生产通过。不得将手填清单、摘要相同、工单准入或软件测试通过视作工艺批准；制品启用和计划释放分别办理。

## 二、验收标准与否决条件

沿用[行业能力矩阵与资料范围](../../docs/ui-workflow/o2mes-2.0/01-capabilities.md)的项目编号。VDI 5600 Blatt 1:2016-10 检查任务与反馈，ISA-95 Part 3 / IEC 62264-3:2016 区分四类运营中的要求、执行和实际，MESA-11 作为历史功能清单补漏。下表是项目验收判据，不是规范条文、认证结论或全量符合性检查。

| 关口 / 责任 | VDI / ISA-95 活动 / MESA | 通过条件；任一反例出现即不通过 | 证据入口 |
|---|---|---|---|
| 01 计划接收 | V01、V02 / 生产详细调度 / M02 | 按项目、来源、原计划、修订定位；重送相同内容返回原单，冲突不覆盖，新修订另存。字段非法整组拒绝；不能把接收当投放 | [APS](../../tests/studio-aps.ms)、[计划](../../tests/studio.ms) |
| 02 工程依据 | V09 / 定义管理 / M04、M08 | 源文件和基础场景与清单一致，运行清单与契约一致。错路线保留待核，不得自动换版；工程换代不得重跑旧单，原记录仍可读 | [浏览器](../../tests/aps-browser.mjs)、[APS](../../tests/studio-aps.ms) |
| 03 岗位与派工 | V02、V03、V05 / 生产派发、执行管理 / M01、M03、M06 | 逐单核对实际 `job-scheduled → job-authorized → job-released`，原单、数量、主工艺和交期不串单；有关键工序的实际资源记录。数量错配、缺失场景和未支持的详细窗口不得静默降为无约束试算 | [履约](../../mes/plan-flow.sls)、[作业](../../tests/factory-operations.ms) |
| 04 库存与实耗 | V04 / 库存执行、跟踪 / M08、M10 | 有关联来料及实际消耗，不能用定额、配送或来源批总量代替实耗；核对退回、部分实收和未放行反例 | [闭环](../../tests/factory-fulfillment.ms)、[工业工艺](../../tests/factory-industrial.ms) |
| 05 质量取证 | V06、V08 / 质量采集、跟踪 / M05、M07 | 逐厂满足上表，实测关联引用和当时上下限；另测错程序、错接线、未分级、部分回厂，不能以质检通过推断已入库 | [APS](../../tests/studio-aps.ms)、[工业工艺](../../tests/factory-industrial.ms)、[工程关系](../../tests/factory-relations.ms) |
| 06 保障 | V03、V05 / 维护资源、执行 / M01、M09 | 独立验证保养触发维修、校准过期和追溯隔离。只有设备使用记录不足以证明已完成维护或验收 | [保障专项](../../tests/factory-assurance.ms)，非四单逐单维护 |
| 07 仓管与复核 | V01、V04、V07 / 库存与生产跟踪、评价 / M10、M11 | 本组全量交付要求实收合计＝工单量＝复核量，来源余额逐项差额为零，唯一关闭记录与 `job-reconciled` 凭据对应。拿掉独立复核，即使实收 3/3 也不得显示关闭 | [APS](../../tests/studio-aps.ms)、[闭环](../../tests/factory-fulfillment.ms) |
| 08 追溯与返回 | V06、V09 / 数据采集、跟踪 / M04、M05、M10 | 断连按原运行号核对；重启回查内容相同，跨项目取证被拒，同运行号不覆盖；浏览器按原方案回查，不能拿制造对账当外部确认 | [APS](../../tests/studio-aps.ms)、[浏览器](../../tests/aps-browser.mjs) |

**判定分层**：四个正例、拒绝反例及专项回归全部通过才判本包业务软件通过；某项未测不能算通过。四厂 × 三视口浏览器走查另计；样式、可访问性与完整产品交互另审。未覆盖 V10 能源、完整绩效体系、现场资格授权、详细 APS 约束履约、外部签收回传和断网补偿、真实设备及生产窗口。正式验收还要用受控脱敏的真实交换样本核对原字段、单位、日历时区、重发和回执关联，并按批准制品在授权环境核对；不能用合成输入替代。

## 三、复现

仅在带有既有依赖的隔离副本根目录运行，不启服务，不指向已有运行库。按[计划操作说明](../../docs/studio-planning.md)可手工核查。以下为专项回归，不是全量 MAT 或真实 HTTP 网关验收。

```sh
mkdir -p test-results
./scripts/swish scripts/swish-test.ss --progress suite-verbose --report test-results/aps.json \
  tests/studio-aps.ms tests/studio.ms tests/factory-industrial.ms tests/factory-fulfillment.ms \
  tests/factory-assurance.ms tests/factory-relations.ms tests/factory-operations.ms
npm run build
node tests/aps-browser.mjs
```

保存本次源码快照、报文及基线、报告中每厂的清单与证据摘要、浏览器输出及截图目录。若模型、基础场景或契约变化，先评审差异再单独定版，不用重算摘要把失败改成通过。浏览器脚本通过标准输入调用真实 Studio handler，不监听端口。
