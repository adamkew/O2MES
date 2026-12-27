# O2MES 存储声明清单｜设计评审附件

状态：**源码静态快照，非数据库导出、迁移文件或运行验收**。配套[后端与数据设计评审稿](backend-data-design-review.md)。只提取仓库源码中的建表声明，没有连接任何运行库，也没有执行下列 SQL。

- 提取时间：`2026-12-20T18:04:45+00:00`。
- 本地 HEAD：`d6f20a621a48ee99d7c911d798e22c760518ef2f`；包含未提交工作树内容，实际依据以下各文件摘要。
- 范围：下列 11 个源码文件中的 26 项建表声明；同名 `gates` 分属工程治理与接入台账。
- 这是条件性初始化代码的清单，不表示所有模式都会创建全部表，也不表示每张表都在同一 SQLite 文件内。
- 字段类型、PK、UNIQUE、NOT NULL、CHECK、REFERENCES 以下方原声明为准。跨表业务引用不自动等于数据库外键；触发器、连接配置和应用校验需结合源码。

## 来源身份

| 源码 | SHA256 |
|---|---|
| [mes/projects.sls](../../mes/projects.sls) | `553889fb401f0c875c7273f19c9a13aad9eb58cc60746cb2b87fddced5378619` |
| [mes/studio.sls](../../mes/studio.sls) | `49cdba83633476235ea7b7cb8e4f69d65f55c6bb6e4b6fd841cbca1570f85918` |
| [mes/governance.sls](../../mes/governance.sls) | `d08fa55b0623af651e915f8005dbfad0184466307114615a1c9604cf51d838f6` |
| [mes/deployment.sls](../../mes/deployment.sls) | `86094037d2aa10a075c0cf537c718809173c78b9f766cbeabb7659a5e2c0137b` |
| [mes/journal.sls](../../mes/journal.sls) | `bdbf45a0ce59d40f33f25826fc9c14685b3fe76ecb1c1bc4f9b6baadc3243f0b` |
| [mes/checkpoint.sls](../../mes/checkpoint.sls) | `fb494dce4c90825c2af98b8f3c5976229aa864624abb9a458e7afcd01c23e31f` |
| [mes/unit-library.sls](../../mes/unit-library.sls) | `eb34634c82bd1c86e231a635d3a44df1660b1bcd46a557a41ee95c135d64d40b` |
| [mes/space-library.sls](../../mes/space-library.sls) | `4de61863915ea3caf5df7f7e548362f091392d5c4846c5b76d1c65332f925b19` |
| [mes/enterprise.sls](../../mes/enterprise.sls) | `d4ea5cdfedda9dcd3e67cd6ff6a4391017621f242cd9be22a5a4c30a344f1898` |
| [mes/factory/evolution.sls](../../mes/factory/evolution.sls) | `4382862f3541a6fb2b2ce270fe1a8580637c8b954e42911de3836dabd0d12340` |
| [adapters/ledger.py](../../adapters/ledger.py) | `337fbf0aa682b5977f15670387422b95b2dd9e146380308004c9b766da40a204` |

## 按表核对字段与职责

### `projects` · `mes/projects.sls`

可执行项目的初始定义、当前保存内容、场景集合和并发代次；不等于任意未编译工作稿。
来源：[mes/projects.sls](../../mes/projects.sls)，提取时第 46 行。

```sql
CREATE TABLE IF NOT EXISTS projects(
  id TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL, family TEXT NOT NULL,
  initial TEXT NOT NULL, script TEXT NOT NULL, source TEXT NOT NULL,
  cases TEXT NOT NULL, selected TEXT NOT NULL, generation INTEGER NOT NULL);
```

### `drills` · `mes/projects.sls`

演练项目与来源项目的关联。
来源：[mes/projects.sls](../../mes/projects.sls)，提取时第 50 行。

```sql
CREATE TABLE IF NOT EXISTS drills(project TEXT PRIMARY KEY, origin TEXT NOT NULL);
```

### `derivations` · `mes/projects.sls`

项目派生依据；完整 trace 为序列化内容。
来源：[mes/projects.sls](../../mes/projects.sls)，提取时第 51 行。

```sql
CREATE TABLE IF NOT EXISTS derivations(project TEXT PRIMARY KEY, trace TEXT NOT NULL);
```

### `acceptance` · `mes/projects.sls`

项目验收来源、审批要求和测试集合。
来源：[mes/projects.sls](../../mes/projects.sls)，提取时第 55 行。

```sql
CREATE TABLE IF NOT EXISTS acceptance(project TEXT PRIMARY KEY, asset TEXT NOT NULL,
  approval INTEGER NOT NULL, suite TEXT NOT NULL);
```

### `runs` · `mes/studio.sls`

试制记录索引；每次运行的权威命令/事件另存日志。
来源：[mes/studio.sls](../../mes/studio.sls)，提取时第 67 行。

```sql
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, created_ms INTEGER NOT NULL,
  time_ms INTEGER NOT NULL, seq INTEGER NOT NULL,
  source TEXT NOT NULL, scenario TEXT NOT NULL,
  project_id TEXT NOT NULL, scene TEXT NOT NULL);
```

### `commissions` · `mes/studio.sls`

Studio 侧项目、生产修订、日志和验收 gate 的恢复清单。
来源：[mes/studio.sls](../../mes/studio.sls)，提取时第 283 行。

```sql
CREATE TABLE IF NOT EXISTS commissions(
  project TEXT NOT NULL, revision INTEGER NOT NULL,
  journal TEXT UNIQUE NOT NULL, gate TEXT UNIQUE NOT NULL,
  PRIMARY KEY(project,revision));
```

### `gates` · `mes/governance.sls`

工程验收 gate：绑定项目代次、制品依据和验收报告。
来源：[mes/governance.sls](../../mes/governance.sls)，提取时第 12 行。

```sql
CREATE TABLE IF NOT EXISTS gates(
  id TEXT PRIMARY KEY, project TEXT NOT NULL, generation INTEGER NOT NULL,
  binding TEXT NOT NULL, report TEXT NOT NULL);
```

### `runtime_mode` · `mes/deployment.sls`

发布目录的运行模式标记。
来源：[mes/deployment.sls](../../mes/deployment.sls)，提取时第 66 行。

```sql
CREATE TABLE runtime_mode(production INTEGER NOT NULL);
```

### `releases` · `mes/deployment.sls`

不可混用的发布修订、源模型、场景、日志、语义与证据。
来源：[mes/deployment.sls](../../mes/deployment.sls)，提取时第 71 行。

```sql
CREATE TABLE IF NOT EXISTS releases (
  revision INTEGER PRIMARY KEY, action TEXT NOT NULL, origin INTEGER NOT NULL,
  created_ms INTEGER NOT NULL, name TEXT NOT NULL, version INTEGER NOT NULL,
  note TEXT NOT NULL, source TEXT NOT NULL, scenario TEXT NOT NULL,
  journal TEXT NOT NULL UNIQUE, semantics TEXT NOT NULL, evidence TEXT NOT NULL);
```

### `commission` · `mes/deployment.sls`

生产日志中的 commissioning 标记；与 Studio 清单和发布目录分别核对。
来源：[mes/deployment.sls](../../mes/deployment.sls)，提取时第 188 行。

```sql
CREATE TABLE commission(journal TEXT PRIMARY KEY, revision INTEGER NOT NULL);
```

### `stream` · `mes/journal.sls`

单日志的模型、模式、存储契约、最后事件序号与完整制品清单。
来源：[mes/journal.sls](../../mes/journal.sls)，提取时第 72 行。

```sql
CREATE TABLE stream (
  id INTEGER PRIMARY KEY CHECK(id=1),
  schema_version INTEGER NOT NULL, model TEXT NOT NULL,
  mode TEXT NOT NULL, last_seq INTEGER NOT NULL, manifest TEXT NOT NULL);
```

### `requests` · `mes/journal.sls`

成功制造命令及其完整事件批范围；request_id 在日志内唯一。
来源：[mes/journal.sls](../../mes/journal.sls)，提取时第 76 行。

```sql
CREATE TABLE requests (
  first_seq INTEGER PRIMARY KEY, request_id TEXT NOT NULL UNIQUE,
  time_ms INTEGER NOT NULL, command TEXT NOT NULL,
  event_count INTEGER NOT NULL CHECK(event_count > 0));
```

### `gateway_payloads` · `mes/journal.sls`

现场网关命令的可比较载荷；与权威请求在同一事务提交。
来源：[mes/journal.sls](../../mes/journal.sls)，提取时第 84 行。

```sql
CREATE TABLE gateway_payloads(
  first_seq INTEGER PRIMARY KEY REFERENCES requests(first_seq),
  payload TEXT NOT NULL);
```

### `events` · `mes/journal.sls`

有序制造事件；payload 保存原生内容，不仅是展示摘要。
来源：[mes/journal.sls](../../mes/journal.sls)，提取时第 87 行。

```sql
CREATE TABLE events (
  seq INTEGER PRIMARY KEY, time_ms INTEGER NOT NULL,
  request_id TEXT NOT NULL REFERENCES requests(request_id),
  kind TEXT NOT NULL, payload TEXT NOT NULL);
```

### `checkpoint_origin` · `mes/checkpoint.sls`

区分不同日志的检查点来源。
来源：[mes/checkpoint.sls](../../mes/checkpoint.sls)，提取时第 11 行。

```sql
CREATE TABLE IF NOT EXISTS checkpoint_origin(
  id INTEGER PRIMARY KEY CHECK(id=1), nonce TEXT NOT NULL);
```

### `checkpoint` · `mes/checkpoint.sls`

可选恢复快照及校验信息；不能替代命令和事件。
来源：[mes/checkpoint.sls](../../mes/checkpoint.sls)，提取时第 14 行。

```sql
CREATE TABLE IF NOT EXISTS checkpoint(
  id INTEGER PRIMARY KEY CHECK(id=1), seq INTEGER NOT NULL,
  state TEXT NOT NULL, checksum TEXT NOT NULL);
```

### `unit_assets` · `mes/unit-library.sls`

带所有者、修订、接收者和完整快照的单元资产。
来源：[mes/unit-library.sls](../../mes/unit-library.sls)，提取时第 12 行。

```sql
CREATE TABLE IF NOT EXISTS unit_assets(
  owner TEXT NOT NULL, name TEXT NOT NULL, revision INTEGER NOT NULL,
  uid TEXT UNIQUE NOT NULL, recipient TEXT NOT NULL, snapshot TEXT NOT NULL,
  PRIMARY KEY(owner,name,revision));
```

### `space_templates` · `mes/space-library.sls`

带类型及来源修订的空间模板。
来源：[mes/space-library.sls](../../mes/space-library.sls)，提取时第 13 行。

```sql
CREATE TABLE IF NOT EXISTS space_templates(
  owner TEXT NOT NULL, name TEXT NOT NULL, revision INTEGER NOT NULL,
  recipient TEXT NOT NULL, kind TEXT NOT NULL, snapshot TEXT NOT NULL,
  PRIMARY KEY(owner,name,revision));
```

### `enterprise_standards` · `mes/enterprise.sls`

企业标准的修订记录。
来源：[mes/enterprise.sls](../../mes/enterprise.sls)，提取时第 16 行。

```sql
CREATE TABLE IF NOT EXISTS enterprise_standards(
  enterprise TEXT NOT NULL,id TEXT NOT NULL,revision INTEGER NOT NULL,record TEXT NOT NULL,
  PRIMARY KEY(enterprise,id,revision));
```

### `enterprise_adoptions` · `mes/enterprise.sls`

某项目生产发布采用的企业标准修订及证据。
来源：[mes/enterprise.sls](../../mes/enterprise.sls)，提取时第 19 行。

```sql
CREATE TABLE IF NOT EXISTS enterprise_adoptions(
  project TEXT NOT NULL,release_revision INTEGER NOT NULL,enterprise TEXT NOT NULL,
  standard TEXT NOT NULL,standard_revision INTEGER NOT NULL,record TEXT NOT NULL,
  PRIMARY KEY(project,release_revision,standard));
```

### `release_windows` · `mes/factory/evolution.sls`

同契约发布窗口、原模型和制品；after_seq 定位窗口边界。
来源：[mes/factory/evolution.sls](../../mes/factory/evolution.sls)，提取时第 42 行。

```sql
CREATE TABLE release_windows(
  revision INTEGER PRIMARY KEY CHECK(revision>0),
  after_seq INTEGER NOT NULL CHECK(after_seq>=0),
  model TEXT NOT NULL, package TEXT NOT NULL);
```

### `site` · `adapters/ledger.py`

接入台账所属项目；初始化须核对既有绑定。
来源：[adapters/ledger.py](../../adapters/ledger.py)，提取时第 31 行。

```sql
CREATE TABLE IF NOT EXISTS site(k INTEGER PRIMARY KEY CHECK(k=1), project TEXT NOT NULL);
```

### `inbox` · `adapters/ledger.py`

经接入记录的请求、发起人、生产修订、尝试和结果；入队不等于制造成功。
来源：[adapters/ledger.py](../../adapters/ledger.py)，提取时第 32 行。

```sql
CREATE TABLE IF NOT EXISTS inbox(
  n INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, actor TEXT NOT NULL, revision INTEGER NOT NULL,
  command TEXT NOT NULL, created INTEGER NOT NULL, attempts INTEGER DEFAULT 0,
  state TEXT DEFAULT 'queued', response TEXT, error TEXT);
```

### `outbox` · `adapters/ledger.py`

按工单与序号管理的对外实绩、重试及确认状态。
来源：[adapters/ledger.py](../../adapters/ledger.py)，提取时第 37 行。

```sql
CREATE TABLE IF NOT EXISTS outbox(
  job TEXT NOT NULL, seq INTEGER NOT NULL DEFAULT 0, payload TEXT, state TEXT DEFAULT 'watching',
  created INTEGER NOT NULL, attempts INTEGER DEFAULT 0, error TEXT,
  last_attempt INTEGER DEFAULT 0, PRIMARY KEY(job,seq));
```

### `gates` · `adapters/ledger.py`

接入审核 gate：作者、绑定与独立审核人；不等于工程验收 gate。
来源：[adapters/ledger.py](../../adapters/ledger.py)，提取时第 42 行。

```sql
CREATE TABLE IF NOT EXISTS gates(
  id TEXT PRIMARY KEY, author TEXT NOT NULL, binding TEXT NOT NULL, reviewer TEXT);
```

### `audit` · `adapters/ledger.py`

接入操作审计；可以记录拒绝，不等于制造事件。
来源：[adapters/ledger.py](../../adapters/ledger.py)，提取时第 44 行。

```sql
CREATE TABLE IF NOT EXISTS audit(
  n INTEGER PRIMARY KEY, time_ms INTEGER NOT NULL, actor TEXT NOT NULL,
  request_id TEXT, action TEXT NOT NULL, outcome TEXT NOT NULL, detail TEXT);
```

## 约束和使用边界补充

- `mes/journal.sls` 的连接明确启用 `PRAGMA foreign_keys=ON`；新建日志启用 WAL。不能把此结论外推到其他连接。
- `requests` 的批范围由 `first_seq` 与 `event_count` 共同确定；原子追加还检查 expected last_seq 和实际写入结果，仅看外键不能证明事务完整。
- `stream` 有身份保护触发器；运行历史保护、检查点及 commission 等机制有各自安装条件。DDL 摘录未包含全部触发器，不能据此声称所有模式都有同等保护。
- `adapters/ledger.py` 当前显式索引为 `pending_commands(state,n)`、`outstanding_actuals(state,last_attempt,created)`，并为 audit 安装禁止替换、修改和删除的触发器。
- `projects.source`、`initial`、`cases`，以及各类 snapshot/record/payload/manifest 的内部字段仍受原生模型或协议约束。SQL TEXT 列不意味着载荷可以任意修改。
- 已有文本 PK 的声明形式如上；新增结构的 NOT NULL、外键与范围要求见主稿，不以本附件自动修改现有表。
- 源码可能继续变化。实施前重核本附件摘要、实际连接、初始化路径与调用方；不得把该快照或旧测试结果写成当前库验收通过。
