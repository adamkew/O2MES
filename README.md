# O2MES Studio

基于 MDSE 的制造执行系统开发与运行平台。通过项目切换工艺路线和完整工厂，共用建模、仿真分析、生产执行和历史回放。每个项目的现场执行与离散事件仿真使用同一份领域规则。

[安装与使用](GUIDE.md) · [多项目操作与验证](docs/projects.md) · [建模、实验与发布（P1–P6）](docs/mdse.md) · [参考工厂和 20 个场景（P7–P14）](docs/factory.md)

初次安装运行 `make bootstrap`、`make bootstrap-web`，之后运行 `make studio`。打开[本机工作台](http://127.0.0.1:7311/)选择项目，或直接打开[精密传动组件工厂](http://127.0.0.1:7311/?project=factory)。选择 S01 并点击「运行仿真」，观察 100 套组件从订单下达到成品入库的全过程。

![生产回放显示第 6 小时 40 分的设备、订单与甘特图](docs/factory.png)
