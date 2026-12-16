# 从书中方法到建模决策

方法依据为 Brambilla、Cabot、Wimmer 的 [Model-Driven Software Engineering in Practice 第二版](https://link.springer.com/book/10.1007/978-3-031-02549-5)（2017）的[章节目录](https://mdse-book.com/table-of-contents/)、出版社公开摘要及[作者课件](https://mdse-book.com/bonus-content/)。部分课件标注 2012。下面的工艺例子、容量规则与 Scheme 实现均为本项目的应用。

## 从可观察的问题反推模型

[第 3 章课件](https://www.slideshare.net/slideshow/model-driven-software-engineering-in-practice-chapter-3-mdse-use-cases/14897166)讨论模型解释与代码生成。若问题是“更改设备容量后谁先加工”，用同一个解释器运行两份模型，比较派工即可。若交付目标是某个外部平台要求的程序文本，再定义生成规则并验证目标平台。导出一段 JSON 只能展示数据，无法独立证明执行语义。

## 把语言分成三层

[第 6 章](https://link.springer.com/chapter/10.1007/978-3-031-02549-5_6)与[第 7 章](https://link.springer.com/chapter/10.1007/978-3-031-02549-5_7)给出语言设计和以元模型为中心的思路。用同一条需求检验三层是否一致。

| 层面 | 本例 | 可证伪的检查 |
|---|---|---|
| 具体语法 | `(step "inspect" "QA" 6000)` 或图上的工序卡片 | 两个入口解析后，规范化模型相同。仅拖动布局不会改变顺序 |
| 抽象语法与静态约束 | 路线按序包含工序，每道工序引用一个资源，时长为正整数毫秒 | 引用未声明的 QA 时，模型校验失败。QA 写在路线之后仍可解析 |
| 行为语义 | QA 已满，工序就绪后等待。释放时按就绪顺序派发 | 同时具备竞争者和在制工单，观察下一条派工归属 |

元模型规定哪些结构合法。具体车间及其路线是符合该元模型的实例。正在检验的工单还含派工 token、阶段、时间等运行信息。修改某一张工单的运行状态不应修改车间定义。

## 把转换写成能检验的映射

[第 8 章](https://link.springer.com/chapter/10.1007/978-3-031-02549-5_8)与[转换课件](https://www.slideshare.net/slideshow/modeldriven-software-engineering-in-practice-chapter-8-modeltomodel-transformations/45067730)区分源与目标元模型。这里采用单向、异构、生成新目标的 M2M 转换，源模型保持可供编辑和序列化。

| 源工艺模型 | 目标执行模型 | 转换后必须成立 |
|---|---|---|
| 每条非空 Route | 以路线 ID 查到入口 Operation | 入口对应原首工序 |
| 路线内第 i 道 Step | 一个 Operation，保留路线 ID 与原 Step | 每个来源恰好出现一次，跨路线同名工序不合并 |
| Step 引用的资源名 | 指向已解析的 Resource 对象 | 同名资源共享同一容量池，不随路线或工单复制 |
| 有序包含关系 | 显式 next 引用，末端为 `#f` | 从入口走完恰好得到原工序序列，无环、无越界 |

转换追踪回答“这个节点来自哪里”。在指定模型内，`(shaft, inspect)` 和 `(sleeve, inspect)` 的标准时长分别为 6000 和 3000 ms。执行轨迹回答“某张工单实际做了几次”。同一来源节点可因返工产生多次派工，每次有自己的 token。

## 演化时定位第一处分歧

[第 10 章](https://link.springer.com/chapter/10.1007/978-3-031-02549-5_10)讨论模型间依赖和共同演化。依次比较规范化源模型、转换后可达节点、相同命令下的有序事件。若前两层相同而第三层不同，优先查解释规则、调度和时钟。若新字段会影响派工，检查默认值能否保持旧语义，并测试旧模型读取和原日志回放。仅有相同终态不足以排除一次错误派工。
