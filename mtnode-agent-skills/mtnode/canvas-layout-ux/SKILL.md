---
name: mtnode-canvas-layout-ux
title: 画布排版与可操作区
description: 画布排版：控制与可编辑节点靠上、处理与保存靠下，groups 分区与 text 标注，新建工作流传 layout:true。
---

# 画布排版与可操作区

## 先框定范围（scope）：只读 / 只改一颗壳时别灌整图

- 读：`mtnode_canvas_get` 传 `scope:"<壳的标题或 id>"`（`scopeDepth:"direct"` 默认看直接子节点，`"all"` 看整棵子树），避免整图灌入上下文。
- 改：`mtnode_canvas_edit` 同样传 `scope`，界外节点/连线会跳过并在 `warnings` 说明。

## 可操作区与分区（`groups` + `createMarks`）

- 用户需要 **编辑或操作** 的节点靠**画布偏上方 / 左侧**：输入节点、提示词、`control` ▶ 等；处理、批量容器与保存放下方或右侧。
- 分区划分使用 **`groups: [{ title, nodes, marks }]`** 一次性包住各区节点；需要说明文字可用 `createMarks`（仅支持 `kind: "text"`，**不要传 `box` 或 `arrow`**）。

## 控制节点

- `control` 设 `ctrlAction: "run"`（不要创建 `clear` 清空节点）；`ctrlFillOnly: true` 时仅补跑无输出节点。
- 控制流不会沿数据线自动传导：`control` 须**直接连线**到需要一键重跑的节点（或批量容器端口 `0`）。

## 自动排版口径（`layout: true`）

1. **默认不自动重排**（`canvasEditWantsLayout` 仅在 `params.layout === true` 时触发）：
   - **新建完整工作流 / 大幅改结构**：在 `mtnode_canvas_edit` 显式传 **`layout: true`**，引擎自动按拓扑层级折行排版（收进 16:9~9:16 包围盒、节点互不重叠），无需自己手算 x/y；再用 `groups` 划分各区节点。
   - **局部微调 / 改几个字段**：省略 `layout` 或传 `layout: false`，保留用户已有坐标。

## @引用

- 连线上游后须在 `prompt`/`task` 中写 `@标题`（**图像同理**，不写 `@` 模型看不到该图）；全局广播须 `global` + `globalRefs:true` + `@标题`；素材节点写 `@条目标题`；Tag 写 `@标签名`。
