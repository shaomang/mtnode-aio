---
name: mtnode-canvas-batch-safety
title: 画布批量与文生图防 N²
description: 显式批量容器（input_batch + super batchLoop）防 N² 规范，以及 proc_image 每次 1 张出图口径。
---

# 画布批量与文生图安全

## 首选架构：显式批量容器（`input_batch` + `super` `batchLoop:true`）

- **单条隔离防 N²**：批量容器内按**单条子图**搭流水线，引擎按条目自动注入当前迭代值与共享参数，每次运行**只看到当前 1 条**。
- **动态聚合**：需要多来源汇聚时，把多个上游节点直接连入 `input_batch` 左侧输入端口，再叠加 `input_batch` 手动 `items` 一起喂给批量容器端口 `1+`（勿新建旧版 `split` / `merge` 或隐式 `batchMode:"batch"`）。
- **下游自动汇总**：容器输出端口 `0..M-1` 连 `proc_text` 自动 Map-Reduce 汇总、连 `function` 自动注入 JS 数组、连 `save` 自动防覆盖逐条落盘。
- 仅在兼容历史旧画布时保留旧版 `batchMode="batch"`（每条一次）与 `batchMode="agg"`（一次看全部）的语义，禁止向新工作流引入 N×N 全量注入。

## `proc_image`（文生图 / 图生图）

- **每次运行只生成 1 张图**；prompt 里**不要**写「生成多张 / 生成几张图」。需要多图时用「批量容器 1 条 1 张」、多个 `proc_image` 节点或 `attempts`×N。
- **端子**：输入 `0` = 提示词 · `1+` = 数据槽（**参考图接端口 `1+` 且 prompt 内必须 `@图像标题`**）；输出 `0` = 图像 · `1` = 控制出。
- **尺寸**：`size` 须来自 `canvas_get` 的 `sections:["refs"]` 中的 `imageSizes`（如 `2048x1360`、`1280x1280`、`auto`）。

## 智能节点、媒体与文件交接

- 不要给 `agent_task` 后直接接 `save`（智能节点自行写文件，可用 `wait_file` 控制阻塞下游）；`yue_gen` / `video_gen` / `breeze_gen` 用节点自身 `outputPath` 直接落盘，`remotion` 需接 `.mp4` 的 `save`。
- 逐条批量内优先使用普通 `proc_text` / `proc_image` / `function`，避免在循环内塞入重量级智能对话节点。
