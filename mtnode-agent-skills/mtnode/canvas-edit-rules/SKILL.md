---
name: mtnode-canvas-edit-rules
title: 画布编辑硬规则
description: 建图 / 连线 / 批量的完整硬规则（kind、super 端子、@引用、save 与 wait_file、排版）；工具描述只留卡口。
---

# 画布编辑硬规则

`mtnode_canvas_edit` 工具描述只留卡口；完整硬规则以本技能为真源。从零搭建常规/批量工作流可直接一次 `mtnode_canvas_edit`（传 `layout:true`、`detail:"diff"`、`groups:[...]`）完成，无需叠加加载其他画布技能或事后回读。

> **按需深读参考（仅用到对应高级节点时才 `read` 本技能目录 `references/`）：**
> - `references/media-and-remotion.md`：`proc_image` 蒙版/抠图、`flux3klein_gen`、`qwenimage_gen`、`video_gen`、`yue_gen`、`breeze_gen`、`remotion`
> - `references/qa-and-spectrum.md`：`qa_*` 质检节点模板与门禁、`audio_spectrum` 频谱 JSON 字段
> - `references/fields-advanced.md`：`9001` 参数端子、`dev`/`db`、`execute`/`timer`/`gate`/`net_*`、`createMarks` 详表

## 调用与读图

- **最小调用链**：先 1 次 `mtnode_canvas_get`（默认 `detail:"minimal"`；只查连线用 `sections:["nodes","wires"]`，需 `paramKeys`/`ports` 用 `standard`，需正文用 `ids:[...]` + `full`，静态尺寸表用 `sections:["refs"]`），再 **1 次** `mtnode_canvas_edit` 建完整子图。
- **alias 与标题**：`alias` 仅在单次 `mtnode_canvas_edit` 调用内有效；全画布 `title` 必须唯一。复制节点可能重名，精确指定用 `id`。
- **排版**：仅当传 `layout: true` 时自动排版（新建完整工作流 / 大幅搭图务必传 `layout: true`；局部微调省略或传 `false`，绝不挪动用户已有布局）。

## create.kind 速查

- **输入**：`input_text` · `input_image` · `input_audio` · `input_video` · `input_file` · `input_form` · `input_batch`（显式批次源兼聚合器：从左侧动态聚合多路输入线并叠加手动条目/表格，1 个输出端子；媒体输入由用户选文件，值 = `file:/// URL`）。
- **处理 / 智能 / 数据**：`proc_text` · `proc_image` · `agent_task`（智能节点）· `db_table`。
- **质检 / 分析**：质检节点 qa_text / qa_image / qa_video / qa_audio / qa_file（固定 3 进 4 出：入 0 被检内容 · 入 1 质检要求[可多线] · 入 2 控制；出 0 报告 · 出 1 pass|fail|blocked · 出 2/3 控制通过/未过）· `audio_spectrum`（1 进 3 出：音频 → JSON + 频谱 PNG + 控制出）。
- **生成 / 媒体**：`yue_gen` · `breeze_gen` · `video_gen` · `remotion` · `flux3klein_gen` · `qwenimage_gen`。
- **保存**：`save`（旧别名 `save_text` / `save_image`）· `save_pdf`。
- **控制与容器**：`control` · `judge`（出 `0`=YES、`1`=NO）· `wait_file` · `timer` · `delayer` · `sequencer` · `gate` · `splitter` · `counter` · `mutex` · `super`（节点层；设 `batchLoop: true` 即显式批量容器）· `db_replica` · `global` · `execute` · `tool` · `function`。

## 核心硬规则（误接线主要来源）

1. **跨节点层只能经边界端子逐层中转**：线两端必须在同一层（`parentSuperId` 相同）或直接父子关系。严禁层内节点直连层外（`connect` / `superConnect` 遇跨层自动按边界链桥接，或按 `super` 边界端子显式桥接）。
2. **`tool` / `function` 节点参数即端子**：入 `0` = 控制入、`1..N` = `inputs[]` 顺序入参（`list:true` 为数组端子）；出 `0..M-1` = `outputs[]` 顺序出参、末位 = 控制出。`jscode` 中用 `input["参数名"]` 读取，`return { "出参名": 值 }`。传 `inputs`/`outputs` 为整体替换。
3. **动态端子节点（`proc_text` / `proc_image` / `agent_task` / `input_*`）**：入 `0` = 提示词/文本入口、`1+` = 增量数据槽、**末位 = 专用控制入**（可多线，数据线不占它，省略 `toIndex` 时控制线自动落它）；出 `0` = 内容、末位 = 控制出。不要靠试连反推端子。
4. **替换语义**：向已占用的普通一对一输入端子连同类线会替换旧线（回执带 `replaced`）；`9001` 参数端子、数组端子、`input_batch` 聚合口、动态专用控制端子允许并存多线。
5. **`@引用`（文本与图像都适用）**：连线上游后，须在下游 `prompt`/`task` 中写 `@标题`（或 `@标签名`）；**图像节点也必须写 `@图像标题`**，否则节点本轮看不到该图。不要复制粘贴上游正文。全球广播须同时接 `global` + `globalRefs:true` + 明文 `@标题`。素材节点写 `@条目标题`。
6. **智能节点与文件交接**：`agent_task`（及开启智能的旧 `proc_text`）自己写文件，**其后绝不接 `save`**，也别当数据输入；改用 `wait_file` 控制阻塞下游读文件。
7. **参数端子 `9001`**：配置覆写只能由 `input_text` 写 JSON 对象连入 `toIndex: 9001`，`create`/`update` 带 `params` 会整笔拒绝。
8. **开发与局部画布**：开发节点（`super`+`dev:true`）须写 `note 两段`（≤200 字，完整见 `mtnode-dev-architect`）；**局部画布（scope）：整笔调用只改某一颗超级 · 开发节点内部时传 scope=那颗壳**（配合 `scopeDepth`）；建完复杂结构或工作流约定后按 `mtnode-ai-facts` 写入 `mtnode_facts`。
9. **运行与保护**：绝不删除或遮挡正在运行本任务的节点；建完告知用户可改输入并用 `control` ▶ 重跑（不要建 `clear` 控制节点）。

## 显式批量工作流（`input_batch` + 批量容器）

- **唯一推荐方案**：使用 `input_batch` + `super`（`batchLoop: true`），禁止新建旧版 `split` / `merge` / `batchMode: "batch"`。
- **`input_batch` 字段与端口**：
  - 支持 `batchInputMode` (`"list"|"table"`)、`columns`、`items`（支持字符串数组 `["A","B"]` 或 `[{title, text, path, enabled}]`）；
  - 可直接接多路上游数据线进左端动态输入端口，自动与手动 `items` 聚合成完整批次（禁接控制线）；输出端口固定为 `0`。
- **批量容器（`super` + `batchLoop: true`）**：
  - 配置 `batchConfig: { inputs: [{name, mode:"iter"|"shared", kind?, splitMode?}], outputs: [{name, kind?}], pairMode?:"zip"|"cartesian", concurrencyMode?:"auto"|"manual", concurrency?:3 }`。
  - 外侧端口：**入 `0` = 控制输入 · `1..K` = `batchConfig.inputs` 数据输入**；**出 `0..M-1` = 结果集输出 · `M` = 控制输出**。
  - 容器内部：子节点设 `parentSuperId` 指向该容器；**必须桥接** `from: 容器, fromIndex: 1..K -> 内部节点` 且 **必须汇流** `内部末节点 -> to: 容器, toIndex: 0`。内部 `proc_text`/`proc_image` 可写 `@<容器标题>` 引用本轮迭代/共享值，引擎按单条指纹缓存并沙箱并发。
  - 下游衔接：连 `proc_text` 自动按条汇总（Map-Reduce），连 `function` 自动收到标准 JS 数组，连 `save` 自动防覆盖逐条落盘。

## 保存类节点（save / save_pdf）

- **save**：按上游输入自动判定媒体扩展名（文本 → `.md`，批量列表 → 逐条落盘），仅接在非智能节点之后；`save` 本身**有 1 个数据输出端子＝本次保存的那份内容**，可继续往下游接或被 `@` 引用；`save → save` 不自动级联落盘。媒体节点 `yue_gen` / `breeze_gen` / `video_gen` 用自身 `outputPath`，不接 `save`（`remotion` 无 `outputPath`，须接 `.mp4` 的 `save`）。
- **save_pdf**：只收文本输入，输出生成 PDF 的路径。**接线与上游更新都不自动落盘**，**必须点节点上的 ▶（或由 control 控制节点直接指挥）才生成**一份 PDF（所以要一键重跑须让 `control` **直接连线**到 `save_pdf`）。`savePath` 留空时默认取上游节点标题 `.pdf`。
