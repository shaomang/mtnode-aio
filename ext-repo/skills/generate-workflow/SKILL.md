---
name: generate-workflow
title: 生成工作流
description: 在当前画布生成可编辑、可一键重跑的数据流工作流（含显式批量容器与输入 → 处理 → 保存），带分区框与控制节点。
---

# 生成工作流

仅用于**智能会话**或**全局助手**。画布上的智能节点不能改图；若在节点里被调用，应改用读写文件完成任务，不要调用画布工具。

用户补充即目标（如「物品配置」「多风格文生图批量管线」）。在当前画布上完成搭建。

## 步骤

1. 先 `mtnode_canvas_get`（默认 `minimal`），看现有节点与 `scopeInfo`。
2. **一次** `mtnode_canvas_edit` 搭完整条链，显式传 **`layout: true`** 与 **`detail: "diff"`**。
3. 用中文、互不重名的标题；提示词里用 `@标题`，并**连线**，否则引用无效。**图像也一样**：图像节点（`input_image` / 上游生成的图）必须在 prompt 里写 `@图像节点标题` —— 只把图接到端口、prompt 里不 @，节点这轮看不到那张图。

## 默认结构（常规 & 显式批量）

- **用户可编辑输入**：`input_text` / `input_image` 靠上方或左侧。
- **批量处理（优先显式批量）**：用 `input_batch`（动态聚合多路上游线 + 手动 `items`）→ `super`（设 `batchLoop: true` + `batchConfig`，外部入 `1..K`、出 `0..M-1`；内部节点用 `parentSuperId` 收纳并从容器 `fromIndex: 1..K` 桥接进内部、末节点连回容器 `toIndex: 0`）。禁止使用旧版 `split` / `merge` / `batchMode: "batch"`。
- **处理 / 汇总**：普通 `proc_text` / `proc_image` / `function`；容器输出直连 `proc_text` 自动按条汇总，直连 `function` 自动收到 JS 数组。
- **落盘**：仅接在**非智能**节点之后的 `save`（旧别名 `save_text` / `save_image`）；交**文档 / 报告 / 可打印成品**时改用 `save_pdf`（上游文本 → PDF）。
- **一键重跑**：`control`（`ctrlAction: "run"`，**不要创建** `clear` 控制节点）**直接连线**到需要一键重跑的节点或容器端口 `0`。
- **分区**：用 `groups: [{ title, nodes }]` 划分输入区 / 批量区 / 输出区，必要说明用 `createMarks`（仅 `kind: "text"`，不要传 `box`）。

## 注意

- 智能节点（`agent_task` / 旧版 `proc_text`+`agent:true`）后面不要接 `save_*`，也不要当数据输入（改用写文件 + `wait_file` 控制阻塞）。
- 不要给 `yue_gen` / `breeze_gen` / `video_gen` 再接 `save`：在节点上设 `outputPath` 即可。
- `remotion` 动效视频节点**仅当已安装 remotion 插件时使用**：无 `outputPath`，渲染出的 `.mp4` 由下游 `save` 落盘；未固化前端子按连接顺序自动分配、功能说明在 `text` 字段、构建需求在 `remotionBuildNote`。
- 文生图 `proc_image` 一次只出 `1` 张图，多图走批量容器或 `attempts`。
- `save_pdf`（PDF生成）**不自动落盘**：接线与上游更新都不会生成，只有点 ▶ 或由 `control` 指挥才出一份 PDF——所以 `control` 必须**直接连线**到 `save_pdf` 才有一键重跑；它只收文本输入。
- 不要删除或挡住正在运行的节点。搭完用一两句话告诉用户：改输入/条目，点控制 ▶ 即可重跑。
