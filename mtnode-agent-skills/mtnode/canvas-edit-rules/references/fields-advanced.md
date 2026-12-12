# 高级节点字段与参数端子详表

## 1. 参数端子（9001：运行时 JSON 覆写配置）
- 除排除表（`control` / `judge` / `gate` / `splitter` / `counter` / `mutex` / `sequencer` / `delayer` / `timer` / `wait_file` / `net_recv` / `net_send` / `input_*` / `asset` / `super` / `db_*`）外，有配置的节点最末位均有一颗**参数端子 `toIndex: 9001`**。
- **只能通过连线注入**：新建 `input_text` 写 JSON 对象，再 `connect(..., toIndex: 9001)`；`canvas_edit` 的 `create`/`update` **禁止带 `params` 字段**（会整笔拒绝）。
- **键名**：严格区分大小写（camelCase，取 `canvas_get` 含 `standard`/`full` 返回的 `paramKeys`），不支持 `snake_case`/`kebab-case`；`null` 恢复默认值；路径类键支持相对路径。
- **合并与校验**：多条参数线按接线顺序深合并、后者胜；`paramStrict: true` 时遇未知键/错类型整份拒跑；`providerId`/`provider` 可覆写但按本机可用服务商回退（勿写死别人环境的 id）。
- **`function` / `tool` 的 9001**：不覆写节点字段；`function` 进 `input.params`，`tool` 作为内部图共享参数继承给内部函数节点。

## 2. 开发与数据库节点字段
- **数据库（`super` + `db:true` / `db_replica`）**：`dbMode`（`super` 画布式 / `db` 控制台）；`db_replica` 带 `dbNodeId`, `dbName`。事实查询须经 `mtnode_db`，遵循技能 `mtnode-db-facts`。
- **开发节点（`super` + `dev:true`，详规见 `mtnode-dev-architect`）**：`note` 两段 ≤200 字（`【功能】`+`【实现】`）、`devPath` 项目根、`devStatus` (`pending|wip|done`)、`devKind` (`module|file|class|interface|enum`)、`devColor` (`#rrggbb` 来自 `devFuncColors`)、`devModel` / `devProvider` / `devPreset` / `devEffort` (`low|medium|high|xhigh|max|""`)、`devFiles` (≤10 条相对路径)。

## 3. 执行、定时器、分流节拍、网络与保存节点字段
- **`execute`**：`execPath` 本机可执行文件绝对路径（无数据端子）、`execIcon` (`auto|rocket|gear|terminal|play|bolt|wrench|folder|file|power`)、`execColor`。
- **`wait_file`**：`waitPath`（等文件存在才放行下游）、`waitIntervalSec` (1–60)。
- **`timer`**：`timerMode` (`once|interval|cron`)、`timerAt` (`YYYY-MM-DDTHH:mm`)、`timerEverySec` (1–604800)、`timerCron` (5 段)、`timerArmed`。
- **节拍/分流**：`delayer` (`delaySec`) · `sequencer` (`seqOutputs` 2–8, `seqGapSec`) · `gate` (`gateInputs` 2–8) · `splitter` (`splitOutputs` 2–8) · `counter` (`counterEvery` 2–99, `counterCount`) · `mutex` (`mutexInputs` 2–8, `mutexMode`: `first|priority|random`)。
- **网络**：`net_recv` / `net_send` (`netChannel` 0–65535, `netProto`: `tcp|udp`, `netHost`, `netPort`, `netAutoListen`)；`net_send` 0=信息 · 1=控制。
- **`createMarks` / `updateMarks` & `groups`**：`createMarks` 仅支持 `kind: "text"` 文本标注（`alias`, `text`, `x/y/w/h`, `color` #rrggbb 取自 `markColors`, `fontSize` 10–48，不支持 `box`/`arrow`）；划分输入区/处理区/输出区用 **`groups: [{ title, nodes, marks }]`**。`updateMarks` 按 `id | alias | 精确正文(title)` 定位。
