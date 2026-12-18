# 三维设备资产

[设备目录](catalog.scm)是 Chez 编译校验和前端构建的共同输入。每行依次为版本键、显示名称、工位几何类型和一个或多个动作。模型仅引用已登记的键与动作名。运行时使用本机构建的 GLB，不从项目文件加载网址或脚本。

## 外部原件

四份 GLB 取自 3DAssets.dev 的 [Machine Shop and Factory Hall](https://3dassets.dev/packs/machine-shop-and-factory-hall)。提供方标记为 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)。[来源记录](sources.json)保留资产页面和用于等比放置的局部边界。仓库保留下载原件，构建时生成浏览器文件。

| 原件 | 使用的动作 | 适用范围 |
|---|---|---|
| [卧式带锯](https://3dassets.dev/assets/machine-shop-and-factory-hall-machine-shop-and-factory-c5ef70ac) | 锯轮、锯臂 | 下料示意 |
| [车床](https://3dassets.dev/assets/machine-shop-and-factory-hall-machine-shop-and-factory-85a43bb6) | 卡盘、溜板 | 以普通车床表现车削工位 |
| [加工中心](https://3dassets.dev/assets/machine-shop-and-factory-hall-machine-shop-and-factory-c358e0db) | 主轴 | 构建时增加局部剖视、主轴和刀具，工作时不播放开门动画 |
| [平面磨床](https://3dassets.dev/assets/machine-shop-and-factory-hall-machine-shop-and-factory-c780fa4b) | 砂轮、工作台 | 仅表现磨削动作。精密厂的外圆磨削工序仍需相应实机几何 |

## 项目生成的装配体

另 16 种设备由 [工位部件](../../web/stations.js)和 [GLB 构建器](../../scripts/twins.mjs)生成。设备由机架、执行部件、圆柱件、面板和工件等组成。平移使用归一化关键帧，旋转围绕局部枢轴使用四元数。生成物包含网格、材质和动画，存放在忽略版本控制的 `web/dist/`。

## 保持历史可复现

- [integrity.json](integrity.json)固定每个版本最终 GLB 的 SHA-256。构建会校验摘要和动作名称。浏览器对收到的字节再次校验，在解析之前拒绝损坏内容。
- 修改已交付的装配、枢轴或动作时，保留原版本，登记新键和摘要，再从新草稿引用。对应构建器也要能继续生成旧版本。若引入外部原件，补齐来源、使用条件、朝向和局部边界。构建器会报告缺失版本的候选摘要，先检查来源和几何再登记。
- `make test-twins` 在 Chrome 中对目录内每个动作执行静止、运动、回到起点，验证工位和设备两个层级的相位及实际绘制。完整步骤见[设备孪生说明](../../docs/twins.md)。

这些资产用于研究和工艺可视化。外形、姿态、行程和周期均需实机校准后才能用于物理分析。
