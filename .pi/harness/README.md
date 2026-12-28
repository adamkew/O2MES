# O2MES 本地 AI 编程验证入口

这里复用现有内核、网关、浏览器测试，提供可复现的任务快照和证据。它不启动已有环境，不安装依赖，不连接远端 CI，不提交或推送 Git。插件和专业 Skills 仍以项目 `.pi/` 为唯一维护来源。

## 验证档位

从仓库根运行。先核对本次任务授权，`--plan` 只显示实际命令。

```sh
python3 -B .pi/harness/run.py --profile fast --plan
python3 -B .pi/harness/run.py --profile fast
python3 -B .pi/harness/run.py --profile core
python3 -B .pi/harness/run.py --profile browser --allow-services
python3 -B .pi/harness/run.py --profile integration --allow-services
```

| 档位 | 实际检查 | 适用与限制 |
|---|---|---|
| fast | 文档/Skill 元数据与链接、决策状态索引、生产代码导入夹具、验证工具自检、全部 JS 单元测试 | 文档、验证工具和投影的快速反馈；不证明制造语义或浏览器办理 |
| core | fast + 全量 MAT 和原有完整性检查器 | 内核、编译、模型契约；MAT 串行，不复用旧报告 |
| browser | 文档与工具自检 + Web 构建 + 工作台浏览器 | 隔离浏览器专项回归；需 `--allow-services`，不重复内核和网关检查 |
| integration | core + `make test-workspaces`（Web 构建、开发发布追溯、工程检查器、四厂 APS 浏览器）、鉴权网关、闭环网关、工作台浏览器测试 | 创建临时服务和数据库；需任务授权并显式传入 `--allow-services` |
| full | 文档与工具自检 + 原有 `make test-all` | 更广的本机软件回归；不包含全部独立设备/Docker 专项，不代表现场验收 |

档位是固定执行清单，不是完整架构证明。按受影响契约选择；业务测试仍须补充相关拒绝和边界用例。静态的样例名提示不直接判定违规。所有门禁必须退出为 0；失败、超时、依赖缺失和未运行分别记录。未来 CI 可调用同一入口，当前未安装远端工作流或 Git hooks。

## 快照与数据保护

- 基线取 **当前 Git 跟踪文件的实际内容**，包含未提交修改和删除；记录 commit、逐文件摘要及内容清单，不把 HEAD 当作全部工作内容。
- 未跟踪文件默认不进入副本。本工具目录作为明确的交付内容纳入；其他新增文件须逐项用 `--include relative/path` 指定。禁止包含 `.runtime/`、数据库、环境凭据文件或外部软链接。不要用仓库根作为 include。
- 每次在系统临时目录创建新的 `o2mes-harness-*`，也可用 `--artifacts-parent` 指定仓库外的已有目录。保留失败证据，不覆盖或自动删除已有产物。
- 只复制所需的三个本地依赖目录之一：`node_modules`、`.runtime/adamkew-swish`、`.runtime/goeteia`。复制后校对摘要；不把整个 `.runtime` 复制过去，也不以软链接共享可写依赖。
- 子进程不继承 `STUDIO_DATA`、`SWISH_BIN`、账号令牌等环境覆盖。脚本自身仍须使用临时库、随机端口和软件外设；现有 `studio-v24` 与 `studio-v24-unit-demo` 不进入副本。
- 这是受信测试的文件隔离，**不是 OS 安全沙箱**，不能用来运行不可信任的任意脚本。对第三方 Agent 还需宿主沙箱和工具权限约束。

产物中的 `manifest.json` 记录来源与依赖，`report.json` 记录命令、退出码、耗时、失败日志、未运行项与源文件是否变化。依赖来自本机已安装副本，不表示新机器无安装步骤即可运行；安装仍按原 bootstrap 和当前授权执行。搬迁前应确认代码、`.pi/settings.json` 和所需任务资料已纳入 Git；不携带运行库或账号配置。

## 小规模评测 v1.1

三个冻结任务分别覆盖跨工单归属、历史完整前缀、Scheme 派工数量核验。它们基于当前实现人工注入单一缺陷，属于窄任务试点，不能代表全部开发任务。

首轮 v1 的三个模型输出通过原评分，但补充审查发现数量修复放宽了原有 `>=1` 下限。v1.1 明确该边界并加入 `1/2` 反例；保留 v1 原评分，补充评测不能冒充新的独立模型试验。判断修复可用性时必须结合范围和边界复核，不单看通过率。

```sh
python3 -B .pi/harness/eval.py --self-check
python3 -B .pi/harness/eval.py --prepare order-isolation
python3 -B .pi/harness/eval.py --prepare-all
python3 -B .pi/harness/pi.py /absolute/path/to/task --probe
python3 -B .pi/harness/pi.py /absolute/path/to/task --allow-model
python3 -B .pi/harness/eval.py --grade /absolute/path/to/o2mes-harness-task
```

`prepare` 创建 `checkout/`、任务提示和外置评分器；只允许任务指定的源文件变化。评分先校验修改范围，再执行独立断言与原有回归。改测试、改规则、增加越界源文件或评分器漂移均不能通过。评分器与故障定义不放入候选工作目录；该分离仍不是防恶意读取的安全边界。

`self-check` 依次验证有缺陷版本失败、恢复参考版本通过、篡改验收被拒绝。**这只是评分器校准，不是模型通过率。** 实际 AI 试验须另行授权调用客户端，在同一冻结版本上每任务独立执行；记录模型/客户端版本、任务耗时、调用用量和人工介入。未知成本填 `null`，不估造。保留最终改动与结构化结果，不保存密钥、会话全文或模型私有推理。参考修复已被观察的试验应标记有污染；未设真正保留集前不宣称泛化能力或工具排名。

`pi.py` 使用已安装 Pi SDK 和其 Node 运行时启动独立进程，固定采用启动时的默认 provider/model 和思考配置；不接管交互会话。只读现有认证，不刷新或写回；需要重新登录时本轮阻断。设置和会话在内存中，其他状态写任务临时目录。工具只允许读取冻结清单中的文件、编辑任务指定文件；禁用 shell、扩展、MCP、自动安装和 Agent 内测试执行。监督者审阅最终 diff 后再调用外置评分。模型的修改永不回写主工作区。此结果衡量受控 read/edit 条件下的任务修复，不代表原样交互 Pi 的全部能力。限 30 个模型消息、300 秒；不自动重试已执行的候选任务。SDK 报告成本和实际账单分开，订阅账户返回 0 不表示免费。

## Pi 与 Codex 的同源 Skills

```sh
python3 -B .pi/harness/skills.py --client static
python3 -B .pi/harness/skills.py --client pi
python3 -B .pi/harness/skills.py --client codex
```

静态检查覆盖五个项目 Skills 的元数据、唯一名称、宪章入口和链接。Pi 检查调用本机已安装客户端的真实 loader，使用临时 Agent 配置目录；非标准安装可用 `--pi-module` 指定安装包的 `dist/core/skills.js`。

Codex 检查通过本机 app-server 的 `skills/list` 对照默认发现与显式根目录发现，**不发起模型 turn**。使用本机协议支持的 `skills/extraRoots/set`，仅在新进程中指定当前仓库 `.pi/skills`；本机 `0.179.0-alpha.5.1` 的 `SkillsListParams` 已不含文档示例中的 `perCwdExtraUserRoots`。它不会更改桌面或 CLI 的全局设置；普通会话继续通过根 `AGENTS.md` 明确读取对应 Skill。检查中可能发现当前客户端不支持该 API，应报阻断而非伪称已加载。适配仅引用同一套文件，不复制到另一套 Skill 目录。

参考：[Codex Skills API](https://learn.chatgpt.com/docs/app-server#skills)、[Pi Skills](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/skills.md)。能发现文件仍不等于模型正确执行；后者通过任务评测和人工审查核对。
