# 产品选项如何落实到制造方法（离线工程试验）

[蓝图总表](README.md) · [工艺族](recipe-families.md) · [独立工程师任务与记录](../factory-authoring-trial.md)

**业务问题**：改一个型号，如何避免只改 BOM、还用旧夹具和读回标准，或者顺带改掉共用板的另一型号？试验把选项和允许组合写在一张工程表，按型号选择组合，先核旧工程，再展开完整原生提案。把**直接改写的定义、进入或退出需求的既有路线、需要复核的上层成品**分开列出。

仅本地提案。输入为工程假设和软件观测，不是客户批准的替代关系。保留现有料号是为了控制对照变量，不表示实物可以互换或允许同号投产。未改原始四厂、正式 Studio、Factory v27 执行语义、制品和历史规则。没有新生产命令。

## 对照结果

| 选择或独立变更 | 直接变化 | 按原生模型复核的影响 |
|---|---|---|
| B：Base 装调板「普通出厂」改「增强出厂」 | `PCBA-Base` 单位 BOM 换 `SMT-P`，单板赋码换投料，烧录夹具 M26 → M38、程序 FLASH-N → FLASH-P，读回要求 31 → 42，主检适用项一撤一增 | 上层只有 B-Base。零库存一台展开：驱动 4 → 6 颗，TVS 0 → 2 颗，裸板换 PCB-P。既有 SMT-P-R1 进入需求，贴装用 PLACE-PA/PB，不是改写 Plus 的路线。Plus、Service 及总装板壳绑定原样保留 |
| B：Base 仅切到「普通维修」 | 读回 31 → 35，换适用项；BOM、程序和夹具不变 | 只有 B-Base；不能把共用 FLASH-N 当成相同产品固件 |
| A：A-S「普通密封」改「大隙防尘」 | 两条定额换物料，9 粒乙组球、2 个防尘盖，合套装球、径向游隙、双侧封装三站随动，压头和主检适用项同时换 | 只有 A-S。组合在原三种成品中不存在；沿用 A-L 游隙要求是本次显式设计假设，不是从球径推断成品合格 |
| B：另改 SMT-N 的 DRV 定额 4 → 5 | 共用件变更 | B-Base 和 B-Service 都要核，不能只看正在编辑的型号 |
| D：G2 回厂硬度下限 580 → 590，升至版 2 | G2 回厂检验 | 经 S3 到 D-H、D-F；不含 D-R |
| C：`P-J1.3-J4.1` 只升版，不改限值 | 仅 C-P 针脚矩阵 | 同名 C-L、C-R 工序不受影响。用原手写规范对照，不是重做 v27 网络试验 |
| 原生单元、默认路线 | 里达总装单元批位上限 1 → 2；精密传动轴两条工艺仅交换声明顺序 | 前者命中 EV 的三道调用工序并要求单元实例复核；后者无工步变化，但 TA-001 默认轴工艺改变，仍须复核 |

[专项 MAT](../../tests/factory-products.ms)核无订单无库存、同配置还原、反向再配置、JSON/IR/制品一致及独立影响集合。两次新配置的仿真与内存 live JSON 逐事务对照：A-S 三套，863 事件 / 326 事务，实际用 27 粒 BALL-L、6 个 SHIELD；B-Base 四台，762 / 333，实际用 4 块 SMT-P、24 颗 DRV、8 颗 TVS。均完成实收、对账和恢复；不是企业实绩或新增目录案例。B 使用原单板计量对照，不叠加固定整拼；A 使用 R2 分组，不叠加实测选配。

首轮两次试制沿用旧采集通道，被拒绝「未知检验特性或样本值、单位不符」。调整输入时仅停报已退出的旧特性，保留原独立样本，不从新限值生成合格结果。另按实际试验准备来料、程序核验及分板令牌。B 仍报旧构建号通道或仍核 FLASH-N 均为拒绝用例。**模型编译成功不表示外部采集、程序、物资已同步。**

## 复核方法

在有现成 Swish 依赖的隔离副本运行，输出仅写临时新文件，不将输入用作重定向目标：

```bash
d=$(mktemp -d)
pf() { ./scripts/swish scripts/product-family.ss "$@"; }
for name in bcm bearing; do
  f=examples/industrial/$name.scm
  p=examples/industrial/products/$name
  pf preview "$f" "$p.scm" "$p-current.scm" "$p-next.scm" > "$d/$name.preview" || exit 1
  # 独立核对预期集合。此处是两份已知练习的答案，不从预览自动抄入。
  case "$name" in bcm) expected=B-Base;; bearing) expected=A-S;; esac
  pf render "$f" "$p.scm" "$p-current.scm" "$p-next.scm" "$expected" > "$d/$name.candidate" || exit 1
  pf impact "$f" "$d/$name.candidate" > "$d/$name.impact" || exit 1
done
```

- [BCM 目录](../../examples/industrial/products/bcm.scm)及[当前](../../examples/industrial/products/bcm-current.scm)、[提案](../../examples/industrial/products/bcm-next.scm)；[轴承目录](../../examples/industrial/products/bearing.scm)及[当前](../../examples/industrial/products/bearing-current.scm)、[提案](../../examples/industrial/products/bearing-next.scm)。每套需维护目录、当前选择和完整原生基线；单次选择改一行加配置版次，不等于首次建模只填一行。
- [配置器](../../mes/product-family.sls)：`targets` 锁工艺与产出，`bom` 给固定正整数定额，变量料号与 `steps` 的投料共用参数。`axes` 明列各选项提供的参数，`profiles` 逐轴选一次，不默认开放笛卡尔积。`tests` 把每个受管检验站绑定到一个主检参数，核原生完整规范。`configure` 引用目录名及版次，另带选择表版次，每个目标只能选一个已列组合。目录是工程师提供的设计输入，不是平台认证的正确答案。
- 先用 `family-base` 逐工序核原工程，核单位 BOM、适用关系、规范版次、量具和限值；再按 `build-families` 整厂编译，走 `audit-business-change!`。保留目标外内容，不重写公共规范。即使旧 PPR 单独能编译，错夹具、错程序、末行规范漂移也不得直接套表。配置器不接受增删工序、任意子树或站名替换。受管产出只允许一条路线；一个目录一次维护一个同结构工艺族。新增组合可复用选项，但目录变更、型号新增、多路线、多层同时改版及未选选项的可执行性须另行设计、校核。没有批准图纸时，不能凭合法绑定证明制造方法正确。
- [影响比较](../../mes/engineering-impact.sls)：独立比较两个已编译同名工厂。`operations` 按工艺与工序对照 IR、顺序、静态候选、程序、规范及单元；`parts`、`standards`、`scopes`、`default-routes` 分列原生差异。`before`、`after` 分别沿各自单位 BOM 反查所有上层，避免拼接不同版本的边；`products` 合并潜在受影响成品。`unit-demand` 以零库存一件调用原 `explode`，列单位、毛需求和取整后净缺；`sourcing` 仅列进入或退出需求的自制件候选路线。多路线是保守候选，不等同于某工单选版。`review` 标出另核的根对象类别及默认工艺；空成品集合不代表无风险，尤其是人员、日历、资格、来料、业务单据、替代及其他未建依赖。`impact` 不执行发布准入。
- [命令行](../../scripts/product-family.ss) 的 `render` 重新读取输入，仅当没有额外审查项且传入的成品集合准确时才输出原生候选；多报、少报都拒绝。不校验两次调用之间的文件封存，不是审批、存档或发布。目录版次、选择表版次、Factory 工程版、程序和图纸版次、生产发布窗口各自独立。比较的是设计，未读取在制、占用、实际派工或历史；不能据此自动处置已发工单或追溯召回。
