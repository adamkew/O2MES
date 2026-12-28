---
version: alpha
name: O2MES
colors:
  primary: '#FFC68A'
  on-primary: '#102238'
  brand: '#F57818'
  bright: '#FFAB57'
  hover: '#FFD5AA'
  pressed: '#FFC286'
  accent-ink: '#7B3600'
  ink: '#192B40'
  text: '#33465C'
  muted: '#42536B'
  surface: '#FFFFFF'
  canvas: '#F3F6F9'
  selection: '#FFF0E4'
  rail: '#182F49'
  raised: '#24405E'
  on-rail: '#DEEAFA'
  rule: '#DCE4ED'
  focus: '#245AD8'
  pending: '#694000'
  pending-surface: '#FFF2CA'
  error: '#962828'
  error-surface: '#FFEBEB'
  recorded: '#075844'
  recorded-surface: '#E4F6EF'
typography:
  title:
    fontFamily: PingFang SC
    fontSize: 24px
    fontWeight: 600
    lineHeight: 1.35
  section:
    fontFamily: PingFang SC
    fontSize: 16px
    fontWeight: 600
    lineHeight: 1.5
  body:
    fontFamily: PingFang SC
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.5
  caption:
    fontFamily: PingFang SC
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.5
rounded:
  control: 4px
  panel: 8px
  label: 4px
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  control: 40px
  row: 48px
components:
  button-primary:
    backgroundColor: '{colors.primary}'
    textColor: '{colors.on-primary}'
    rounded: '{rounded.control}'
    typography: '{typography.body}'
  project-tree:
    backgroundColor: '{colors.rail}'
    textColor: '{colors.on-rail}'
    typography: '{typography.body}'
  work-surface:
    backgroundColor: '{colors.canvas}'
    textColor: '{colors.text}'
  divider:
    backgroundColor: '{colors.rule}'
  inspector:
    backgroundColor: '{colors.surface}'
    textColor: '{colors.muted}'
  focus-indicator:
    backgroundColor: '{colors.focus}'
  review:
    backgroundColor: '{colors.pending-surface}'
    textColor: '{colors.pending}'
  recorded:
    backgroundColor: '{colors.recorded-surface}'
    textColor: '{colors.recorded}'
  task-row:
    backgroundColor: '{colors.selection}'
    textColor: '{colors.ink}'
    typography: '{typography.body}'
---

## Overview

O2MES 统一工作台：按岗位找任务，沿工艺路线回查当时的证据。像车间随工记录一样准确、克制、可核查。规范适用于新增工作台；既有编辑器按接入次序迁移。

## Colors

按 PDR-005 与 05 交互规范，深蓝框架、白色工作面、冷灰底。工业橙标识品牌与选中线，主操作使用浅橙底深蓝字；深色轨道用亮橙焦点，亮面用焦点蓝。琥珀表示待核对，绿色表示已记录；图标与文字必须独立表达状态。对比度按实际前景和底色审计。

## Typography

苹方，回退 Microsoft YaHei、sans-serif。标题 24，区块 16，正文 14，辅助信息 12。编号保持大小写；数字等宽，数量与单位同行。缺失用“未记录”，不默认为 0。

## Layout

桌面三栏：业务导航、任务及工序、选中对象的证据。窄屏改顺序阅读，长表局部滚动。8px 网格，4px 仅用于标签或紧凑间隙。工艺随工线是唯一视觉母题，路线来自工艺定义，次数和判定来自运行事实。

## Elevation

扁平工作面，无工作台阴影。对话框沿用宿主模态层；不叠加自制浮层。

## Shapes

控件与状态标记圆角 4，作业分区圆角 8。以底色和间距分区，列头与行用细分隔线，不用装饰卡片堆砌。

## Components

按钮、链接、输入和选择器：默认、悬停、按下、键盘可见 2px 焦点、禁用。加载、空、无匹配、断连、阻塞、历史只读各有独立文字。默认无动效，遵循减少动态效果设置。切换选择不提交；刷新保留有效焦点和筛选。

## Do's and Don'ts

显示项目、来源、版本、事件号；不把试制写成生产，不将岗位视角当权限，不让旧工单借用当前工艺，不以单据代替实物收货。不展示缺乏依据的绩效值、未来回执或设备图。
