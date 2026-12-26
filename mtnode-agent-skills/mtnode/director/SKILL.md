---
name: mtnode-director
title: MTNode 导演台全流程自主制作
description: 通过 mtnode_director MCP 工具从零完成作品创建、全局文档与铁律撰写、素材库构建、章节激活、结构化分镜提示词编排校验、真实图/视/音生成、Take 质检、多轨时间轴剪辑到成片 MP4 与 NLE 工程导出的全自动闭环。
category: mtnode
menu: user
---

# MTNode 导演台（`mtnode_director`）全链路自主制作规范

当用户要求在 MTNode 导演台里创作或编辑整部作品（或从零无人工生成最终成片）时，优先使用 `mtnode_director` 工具。

## 一、核心层级、Dashboard 与文件系统一致性
1. **作品（Work）→ 章节 / 单集（Chapter = 1 条完整独立成片视频）→ 片段（Shot = 1 次视频生成单位）→ 分镜（Sub-Shot）→ 时间轴（Timeline）**
   - **章节粒度硬规则（极重要，严禁混淆）**：
     - **1 个章节（Chapter）= 1 条完整独立的成片视频**（独占 1 条 6 轨 NLE 时间轴与 1 次最终成片 MP4 导出）。
     - **单部完整短片 / 广告 TVC / MV / 纪录片**：整部作品只需要建 **1 个章节**（不要拆成多个章节）。
     - **多集短剧 / 连续剧 / 系列片**：**1 集 = 1 个章节**（例如「第 1 集」「第 2 集」）。
     - **严禁把单条视频内部的叙事段落/幕次（如「第一幕 / 第二幕」「Act 1 / Act 2」「场1」「开场 / 高潮 / 尾声」）拆成多个章节！** 单条视频内部的幕次与场景请统一放在同一个章节的 `shots` 数组中，并用 `shot.sceneTag` 标注内部幕次或场景。
   - 每次新建必须是完整**作品**（`create_work`，支持 `logline`、`workspaceDir`、`coverSrcPath`、`dashboard`、`globalDocs`），不要以单集当顶层项目。
   - **安全导入已有文件夹**：先调 `inspect_work_folder` 检测是否为导演台格式，再调 `import_work_folder`（必须指定独立 `targetDir`，禁止与 `sourceDir` 相同或嵌套；全量拷贝所有文件且不引用原目录，避免污染源文件夹）。若源目录为导演台格式则直接导入；否则建议在拷贝后的 `targetDir` 内由 Agent 整理创建。
   - **低 Token 读取（推荐优先）**：接手作品时先调 `get_work_brief`（或读取 MCP 资源 `mtnode://director/work/{workId}/brief` / 磁盘 `<workDir>/WORK.md`、`work.index.json`），所有全局文档已按首页网格布局顺序（从上到下、从左到右）排好，按需再读对应 `.md` 文件。
   - **文件系统一致**：每次保存自动投影 `WORK.md`、`work.index.json`、`global/00_*.md`、`global/assets.json` 与 `chapters/<NN>_*/CHAPTER.md`、`shots.json`；调用 `sync_work_files` 可额外镜像到 `<workspaceDir>/.mtnode-director/`；调用 `open_work_folder` 可在系统文件管理器中直接打开 `<workDir>`。
   - **界面实时刷新（`refresh_ui`）**：MCP 写操作与外部直接写盘（`index.json` / `projects/<id>/project.json`）均会自动触发前端热刷新；导入完成或需定位到指定视图时也可主动调用 `refresh_ui`（支持 `workId`、`chapterId`、`shotId`、`data.tab`、`data.globalMode`、`data.switchView: true`、`data.refreshBackends: true`）。
   - **首页网格 Dashboard 配置**：使用 `work_dashboard_update` 设置本地封面（`coverPath` / `importCoverSrcPath`）、显示/隐藏模块（`showCover`/`showSpecs`/`showChapters`/`showAssets`）、内置模块网格位置（`chaptersGrid`/`assetsGrid`: `{x,y,w,h}`）以及文档布局（`docLayouts: [{docId, x, y, w, h, showOnDashboard}]`，12 列网格，`resetLayout: true` 可一键重排）。
   - **安全删除作品**：`delete_work` 默认仅移除列表记录（保留磁盘源文件）；仅当显式传 `options: { deleteFiles: true }` 时，才将项目目录（及 `<workspaceDir>/.mtnode-director` 镜像）移至系统回收站。
   - **分层建模（素材 / 分镜）**：
     - **素材第 1 层（纯结构化描述）**：使用 `spec_update` 读写角色/场景/道具的标准与自定义键值（可自由增删）。
     - **分镜第 1 层（简洁伪代码分镜描述 `storyDesc`）**：使用简洁节拍伪代码描述动作、景别、运镜、`@素材` 引用与终态（忽略全局风格、铁律与长段参考描述，由生成提示词时自动注入）。
     - **第 2 层（按模型品牌划分的提示词）**：使用 `prompt_target_upsert`（支持 `autoDraft: true`、`targetId` 按品牌：`kling` / `wan` / `minimax` / `jimeng` / `vidu` / `veo` / `sora` / `runway` / `luma` / `midjourney` / `openai` / `google` / `flux` / `qwen` / `jimeng_img` / `sd` / 自定义；兼容旧别名 `kling45` / `happywan` / `h3` / `seedance` / `mj` / `gpt_image` 等）、`prompt_target_delete` 与 `generate_target_prompt`。同类型品牌可共用提示词，跨类型需重新生成。
   - **同实体多参考图画廊**：`global_asset_upsert` / `chapter_asset_upsert` 支持 `refGallery` 与增量 `addRefs` / `removeRefPaths`（角色概念图、三视图、Logo 修正、人脸参考等）。
   - **Take 后期管线标记与后处理**：`shot_add_take` 自动维护后缀（`1#` / `2#` / `2x` / `2x_2#` / `2x_interp`）与阶段（`raw` / `upscaled` / `interpolated` / `upscaled_interp` / `alt` / `final`）；`shot_update_take` 可修改标记；`postprocess_take`（`opKind`: `upscale` / `interp` / `upscale_and_interp`，可选 `useCloud: true` 走共享算力）等价调用 `video_upscale` / `video_interp` 节点并产出关联 `parentTakeId` 的新 Take。
   - **章节**拥有自己的文档与素材库，并通过 `chapter_activate_global` 显式激活需要复用的全局文档与素材。
2. **结构化分镜提示词自检**
   - 撰写 `promptText` 时，优先根据目标视频模型选择 `promptFormat`：`kling45`（可灵 4.5 `<时长>`/`镜头X · 秒(帧)`/`【本段终态】`）、`h3`（MiniMax H3 `[00:00-00:04]`）、`seedance`（即梦/Vidu/Wan `[0s-3s]`）、`veo`（英文时间码）。
   - 每写完或修改分镜，**必须**调用 `shot_validate_prompt` 检查：时间/帧段落是否 100% 覆盖 `durationSec`（无空档 `gaps`、无重叠/溢出、无帧数换算误差），且所有 `@Handle` 均已解析。

## 二、零人工端到端闭环标准流程
1. **探测真实引擎**：调用 `list_engines` 获取当前可用视频服务商/模型、生图引擎、配音（Breeze TTS 2 / MOSS-TTS）、配乐（YuE2）与 FFmpeg 状态。
2. **建作品与全局底座**：`create_work` → `global_doc_upsert`（写总方案、设定集、铁律文档）→ `global_asset_upsert`（登记角色/场景/道具，并可选 `generate_asset_image` 生成定妆图）。
3. **建章节并激活全局**：`chapter_create`（`activateAllGlobal:true` 或后续调 `chapter_activate_global`）。
4. **编排分镜并校验**：`shot_batch_upsert` 批量写入分镜（显式配置 `videoNode` 服务商/模型/时长/比例与 `promptText`）→ `shot_validate_prompt` 逐镜校验 → `shot_set_refs` 绑定首帧/尾帧/参考图/参考音频。
5. **生成与质检**：
   - `generate_shot_image`（生成首帧图）→ `generate_shot_video`（调用对应视频节点模型生成片段）→ `generate_shot_tts`（生成对白）→ `generate_bgm`（YuE2 配乐入轨）
   - 连续性镜头用 `extract_last_frame`（`applyToNextShotId`）把上一镜尾帧接为下一镜首帧
   - `qa_take` 对候选 Take 打分 → `shot_select_take` 选定通过 Take。
6. **轻量 NLE 剪辑与导出**：
   - `timeline_sync_shots` 一键同步分镜、对白与字幕到 6 轨时间轴；
   - 按需用 `timeline_edit` 执行 `trim_clip` / `split_clip` / `move_clip` / `ripple_delete` / `set_mix`；
   - `render_final` 渲染最终 MP4 + SRT，和/或 `export_nle` 导出剪映草稿 / FCPXML / OTIO / EDL / SRT 工程包。
