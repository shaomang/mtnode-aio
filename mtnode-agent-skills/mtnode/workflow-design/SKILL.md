---
name: mtnode-workflow-design
title: 工作流与批量一站式搭建
description: 低成本 One-Shot 搭建可运行画布工作流、显式批量容器与可复用节点层（含端口速查、标准 JSON 模板与验收协议）。
---

# MTNode 工作流搭建指南（低成本 One-Shot 协议）

## 一、三步低成本建图协议（严守可省 >90% Token 与时间）

1. **只读 1 次极简现状**：调用 `mtnode_canvas_get`（**保持默认 `detail:"minimal"`**，空白画布绝不追读 `standard`/`full`/`refs`）。
   - **单技能自足**：搭建常规工作流（文本 / 图像 / 显式批量 / JS 函数 / 保存 / 控制 / 简单节点层）**只用本技能即可**——**不要再叠加加载 `mtnode-canvas-edit-rules`、`mtnode-canvas-batch-safety`、`mtnode-canvas-layout-ux`**，更**禁止 grep / read / pwsh 探索源码文件**！
   - 仅当工作流涉及 `qa_*`、`remotion`、`video_gen`、`breeze_gen`、`yue_gen`、`flux3klein_gen`、`dev`/`db` 时，才按需查阅 `mtnode-canvas-edit-rules` 的对应 `references/*.md`。
2. **仅 1 次原子 `mtnode_canvas_edit` 建完完整工作流**：
   - 务必传 **`layout: true`**（自动排版）与 **`detail: "diff"`**（极简回执）。
   - 在同一次调用里一次性给出全部 `create`（含 `super` 与写明 `parentSuperId: "<容器alias>"` 的内部节点）、全部 `connect`（外侧线 + 容器桥接线 + 容器汇流线 + 下游汇总 + `control` 控制线）与 **`groups` 分区组**（划分输入区 / 批量区 / 输出区，必要时辅以 `createMarks` `kind: "text"` 标题标注；**严禁传 `kind: "box"`**，运行时不支持 `box`）。
3. **回执即验收，立刻收尾**：
   - 检查 `mtnode_canvas_edit` 返回的 `warnings`：若为 `[]` 或仅含非阻断的排版形状提示（如「排成了长条」），**直接向用户汇报并结束**；**不要**再次调 `mtnode_canvas_get` 回读、**不要**调 `mtnode_app`、**禁止**再去 `grep` 或 `read` 源码，常规搭建也**无需**写 `mtnode_facts`。
   - 仅当 `warnings` 出现实质连线/端口/字段报错时再发 1 次增量修复。大型复杂多层工作流如需离线终检，可跑 `node <dshLib>/mtnode/workflow-design/scripts/wf-lint.mjs <workflow.json>`（单次无错误则跳过）。

---

## 二、常用节点端口速查表（0 起始，直接按表填 `fromIndex` / `toIndex`）

| 节点 `kind` | 输入端口 (`toIndex`) | 输出端口 (`fromIndex`) | 关键必填字段 / 纪律 |
|---|---|---|---|
| `input_text` / `input_image` | 无（或继承） | `0` 数据 | `title`（唯一）, `text` / `imagePath` |
| `input_batch` | **`0+` 动态聚合入口**（连多路上游自动汇总，禁接控制线） | `0` 批次 `BatchList` | `items`: `["条目A", ...]` 或 `[{title,text,path,enabled}]`；`batchInputMode`: `"list"\|"table"` |
| `super` (`batchLoop:true`) | **`0` 控制入**；**`1..K` 数据入**（对应 `batchConfig.inputs[0..K-1]`） | **`0..M-1` 结果集**；**`M` 控制出** | **必须内部有子节点**：桥接 `from:容器, fromIndex:1..K -> 内部` + 汇流 `内部末节点:0 -> to:容器, toIndex:0` |
| `proc_text` / `proc_image` | `0` 提示词；`1+` 增量数据槽；**末位 专用控制入** | `0` 内容；`1` 控制出 | 有连线源时 `prompt` 中**必写 `@上游标题`**（图片不 `@` 模型看不到）；`proc_image` 每次只出 1 张 |
| `function` | **`0` 控制入**；**`1..N` 入参**（对应 `inputs[0..N-1]`） | **`0..M-1` 出参**；**`M` 控制出** | `inputs:[{name,kind,list?}]`, `outputs:[{name,kind}]`, `jscode`: 读 `input["名"]`，容器下游接可拿到 JS 数组，`return {"出参名":值}` |
| `save` / `save_pdf` | `0` 内容；末位 控制入（接 `control`） | `0` 本次保存内容/路径 | `savePath` 用相对路径如 `out/结果.md`；禁接在 `agent_task` 后；`save_pdf` 须 `control` 直连 |
| `control` | 无 | `0` 控制信号 | `ctrlAction: "run"`（勿建 `clear`）；须**直连**到每个需一键重跑的节点或容器端口 `0` |
| `judge` / `super`(普通) | `super`: 边界 `0..N` | `judge`: `0`=YES, `1`=NO | 同层兄弟直连；跨层经边界端子或 `superConnect`；`9001` 为参数 JSON 端子 |

---

## 三、显式批量工作流标准写法（直接套用）

- **禁止**在新建批量流中使用旧版 `split` / `merge` / `batchMode:"batch"`，统一采用 **`input_batch`（多线聚合 + 手动条目）→ `super(batchLoop:true)`（单条流水线）→ 下游总结/数组/落盘**。
- **容器内引用边界输入**：内部 `proc_text` 既要从容器边界桥接连线（`from:"bc", fromIndex:1` 与 `fromIndex:2`），`prompt` 中也要写 `@<容器标题>`（或分别通过 `fromIndex:1` / `fromIndex:2` 传入内部 `function` 端口 `1` / `2`）。若容器内既有迭代输入又有共享输入，把「扩写卡片 + 共享约束」用 `proc_text` 时写 `@<容器标题>` 即可同时拿到本条迭代值与共享约束；若需分开两字段给 `function`，则从容器 `fromIndex:1` 接第 1 入参、`fromIndex:2` 接第 2 入参。

```json
{
  "layout": true,
  "detail": "diff",
  "create": [
    { "alias": "src_a", "kind": "input_text", "title": "主线场景 A", "text": "雨夜赛博街区..." },
    { "alias": "src_b", "kind": "input_text", "title": "支线场景 B", "text": "晨雾竹林古刹..." },
    { "alias": "style", "kind": "input_text", "title": "公共美术风格", "text": "电影宽画幅 16:9，高对比光影" },
    {
      "alias": "ib", "kind": "input_batch", "title": "分镜场景聚合清单", "batchInputMode": "list",
      "items": [
        { "title": "手动场景 1", "text": "深海发光珊瑚遗迹..." },
        { "title": "手动场景 2", "text": "云端浮空星象图书馆..." }
      ]
    },
    {
      "alias": "bc", "kind": "super", "title": "分镜批量容器", "superOpen": true, "batchLoop": true,
      "batchConfig": {
        "inputs": [
          { "name": "场景列表", "mode": "iter", "kind": "text", "splitMode": "auto" },
          { "name": "风格规范", "mode": "shared", "kind": "text" }
        ],
        "outputs": [{ "name": "分镜卡片", "kind": "text" }],
        "pairMode": "zip", "concurrencyMode": "auto", "concurrency": 3
      }
    },
    {
      "alias": "in_proc", "kind": "proc_text", "parentSuperId": "bc", "title": "扩写单条分镜",
      "prompt": "请严格结合 @分镜批量容器 中的当前场景与风格约束，扩写单条分镜脚本（镜头/光影/动作）："
    },
    {
      "alias": "in_fn", "kind": "function", "parentSuperId": "bc", "title": "格式化分镜卡",
      "fnName": "formatCard", "inputs": [{ "name": "扩写文本", "kind": "text" }], "outputs": [{ "name": "卡片", "kind": "text" }],
      "jscode": "return { \"卡片\": \"【分镜卡】\\n\" + String(input[\"扩写文本\"] || \"\").trim() };"
    },
    {
      "alias": "out_fn", "kind": "function", "title": "全批统计汇总",
      "fnName": "summarizeCards", "inputs": [{ "name": "卡片列表", "kind": "text" }], "outputs": [{ "name": "统计", "kind": "text" }],
      "jscode": "const arr = Array.isArray(input[\"卡片列表\"]) ? input[\"卡片列表\"] : []; return { \"统计\": \"共处理 \" + arr.length + \" 条\" };"
    },
    { "alias": "out_proc", "kind": "proc_text", "title": "整批视觉总评", "prompt": "请根据 @分镜批量容器 的全部输出撰写整体视觉总评。" },
    { "alias": "sv", "kind": "save", "title": "保存总评", "savePath": "out/分镜总评.md", "auto": true },
    { "alias": "ctrl", "kind": "control", "title": "一键运行", "ctrlAction": "run" }
  ],
  "connect": [
    { "from": "src_a", "to": "ib", "fromIndex": 0, "toIndex": 0 },
    { "from": "src_b", "to": "ib", "fromIndex": 0, "toIndex": 1 },
    { "from": "ib", "to": "bc", "fromIndex": 0, "toIndex": 1 },
    { "from": "style", "to": "bc", "fromIndex": 0, "toIndex": 2 },
    { "from": "bc", "to": "in_proc", "fromIndex": 1, "toIndex": 0 },
    { "from": "bc", "to": "in_proc", "fromIndex": 2, "toIndex": 1 },
    { "from": "in_proc", "to": "in_fn", "fromIndex": 0, "toIndex": 1 },
    { "from": "in_fn", "to": "bc", "fromIndex": 0, "toIndex": 0 },
    { "from": "bc", "to": "out_fn", "fromIndex": 0, "toIndex": 1 },
    { "from": "bc", "to": "out_proc", "fromIndex": 0, "toIndex": 0 },
    { "from": "out_proc", "to": "sv", "fromIndex": 0, "toIndex": 0 },
    { "from": "ctrl", "to": "bc", "fromIndex": 0, "toIndex": 0 }
  ],
  "groups": [
    { "title": "① 输入与聚合区", "nodes": ["src_a", "src_b", "style", "ib", "ctrl"] },
    { "title": "② 显式批量容器区", "nodes": ["bc"] },
    { "title": "③ 汇总与保存区", "nodes": ["out_fn", "out_proc", "sv"] }
  ]
}
```

---

## 四、封装可复用节点层（`super`）与交付规范

1. **无状态自洽**：外部输入只走节点层外侧输入端子；**禁止**在层内引用画布级 `@` / 全局广播，**禁止**写死本机绝对路径或密钥（保存路径用相对路径）。控制流从控制入一路贯通至控制出。超过约 12 颗内部节点时按职责拆成多层嵌套 `super`。
2. **绝不代存 / 代传**：不自动存进工作流库或上传工坊，可提示用户右键节点层手动保存/分享。
3. **简洁交付 4 要素**：① 工作流/节点层标题；② 外侧或关键输入/输出端子；③ 核心节点一句职责；④ 用户运行前需填写项（输入、路径、模型/服务商）。
