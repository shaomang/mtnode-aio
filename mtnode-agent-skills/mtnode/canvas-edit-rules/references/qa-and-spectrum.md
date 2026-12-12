# 质检节点与音频频谱分析参考

## 1. 质检节点（qa_text / qa_image / qa_video / qa_audio / qa_file）
- **固定 3 进 4 出（五类完全同构）**：
  - **入 `0`**：被检内容（按类型 `text` / `image` / `video` / `audio` / `any`）。
  - **入 `1`**：质检要求（数组端子，可多线，同时收文字口径要求/脚本/规格 与 设定图/样片/基准文件；没有「入 2 参考基准」，也没有「入 3 控制」）。
  - **入 `2`**：控制输入。
  - **出 `0`**：质检报告 JSON · **出 `1`**：`pass | fail | blocked` · **出 `2`**：控制·通过 · **出 `3`**：控制·未过。
- **模板与人工门禁**：
  - 评分标准从 `qa-templates/*.json` 选择（不要自己硬编维度与合格线）；body 摊平为 JSON 表单，入 1 接线时 body 变只读。
  - `pass` → 触发出 `2`；`fail` → 置「需干涉」并触发出 `3`（不自动返工上游，需人工裁决）；`blocked` → 置「需干涉」（绝不写 `pass`）。
  - 质检模型与入 0 生成节点同模型即拒跑（生成者不自评）。
  - 老画布上 `toIndex >= 3` 的旧线会被忽略，勿替用户猜测重连，需按 3 进口径确认后重接。

## 2. MT 音频频谱分析（audio_spectrum）
- **固定 1 进 3 出**（本机 numpy 后端 · 纯 CPU · 无权重）：
  - **入 `0`**：音频或视频（仅这一颗数据端子，视频只取音轨，值是本机路径或 `file:///` URL；无控制输入）。
  - **出 `0`**：分析结果 JSON（自带 `fieldGuide` 字段字典：`beatGrid.beatsSec` / `downbeatsSec` / `sections[]` / `onsets.events[]` / `edit.cutPoints` / `warnings`，逐拍逐事件明细在 `fullJsonPath`）。
  - **出 `1`**：频谱图 PNG（图像值，可直连 `save_image` 落盘）。
  - **出 `2`**：控制输出（分析完成后触发下游）。
- **使用要点**：卡点只读 `beatsSec`（勿用 `bpm` 乘时间轴）；先看 `beatGrid.gridConfidence`（`< 0.8` 或有 `NO_GRID` / `TEMPO_HALF_DOUBLE` 时按段落剪）。参数（detail / onsetsLimit / 段落算法等）仅由用户在 ⚙ 内修改，没有 `options` 端子。
