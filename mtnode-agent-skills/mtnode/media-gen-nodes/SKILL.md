---
name: mtnode-media-gen-nodes
title: 音乐/语音/视频生成节点
description: yue_gen / breeze_gen / video_gen：输出路径、抽卡、单任务互斥与媒体端子。
---

# 音乐 / 语音 / 视频生成节点

## 节点种类

| kind | 后端 | 输入 |
|------|------|------|
| `yue_gen` | YuE2（歌词 → 整曲） | 0=风格提示词 · 1=歌词 · 2=ABC 谱（可选）· 3=控制输入 |
| `breeze_gen` | Breeze TTS 2（本机语音后端 · 文本转语音） | 0=待合成文本 · 1=参考音频 · 2=参考文稿 · 3=指令 · 4=控制输入；`voice`=音色库 id、`ttsFormat`=wav/flac/mp3 |
| `video_gen` | MiniMax H3（ComfyUI） | **端口 0 = 控制输入（固定在第一个端子）**；端口 1 = 提示词，2+ = 可选图 / 音 / 视频参考（端口号 ≡「端子 N」）|

> `tts_gen`（SoVITS 语音）已随 GPT-SoVITS 本地插件整块移除、`music_gen`（MiniMax Music 3）已随该插件整块移除：
> 画布上不再有这两个 kind，老画布里的这类节点不渲染、也不报错（语音改用 `breeze_gen`，音乐改用 `yue_gen`）。

## 用 canvas_edit 建这类节点（MCP / 外部客户端）

- 这三个 kind 都在 `canvas_edit` 的 `create.kind` 枚举里。界面里 **kind 建好即不可改**，
  枚举少一个（`breeze_gen` / `yue_gen` 曾漏过）就只能把节点删了重建 —— 别靠 update 改 kind
- `yue_gen` 可直写：`style`（风格提示词）/ `lyrics` / `abc` / `cot`（`full` | `melody` | `off`；为 `off` 时自动忽略 `abc`） / `audioDuration`（`0` 或 `10..360` 秒）/ `cfgScale` / `odeSteps`（`4..64`）/ `temperature` / `topP` / `topK` / `repetitionPenalty` / `useCloudCompute`
- 全量 8 类支持算力共享的节点（`video_gen`、`qwenimage_gen`、`flux3klein_gen`、`breeze_gen`、`yue_gen`、`infinitetalk_gen`、`soulxflashhead_gen`、`moss_music`）均支持单节点 `useCloudCompute` 与画布级批量 `setCloudComputeAll: true | false`
- `video_gen` 的 `outputRes` 支持 `auto` | `480p` | `720p` | `1080p`（云端运行时需提供方已开启对应工作流与 `1080p` 权限，且单次 `≤ 8s` / `≤ 24` 步 / 无参考视频）
- `breeze_gen` 可直写：`voice`（历史别名，= `breezeVoice`）/ `breezeMode`（`auto` | `clone` | `design` | `direction`）/
  `breezeInstruction` / `breezeCfgScale`（0.1–10，克隆那条路恒 1.0）/ `breezeSeed` / `breezeFormat`（`wav` | `flac` | `mp3`）
- `breeze_gen` 的两个正文文本框（待合成文本 / 参考文稿）**没有**对应参数：正文只走端子 0 / 2 连线
  （运行时也是「端子有输入就以端子为准」）

## 媒体端子口径（URL）

- 输入节点（`input_audio` / `input_video`）各有 **1 个数据输出端子**，值是该本机文件的 **`file:///` URL**
- 生成节点的**媒体参考端子会自动归一**：`file:///` URL → 本机绝对路径，无需手动转换
- 因此音/视频输入节点可以直接连线到 `video_gen` 等需要媒体参考的节点

## 自建 ComfyUI 工作流（video_gen）

- `video_gen.workflowId` = 全局 H3 工作流库里的条目 id：**留空 = 内置 FL2VA / R2V 链**（默认，行为与老画布完全一致）
- 库里的图在 H3 管理窗口导入（ComfyUI 的 API 格式 / UI 格式都收），**不要凭空编造 workflowId**：先用 `mtnode_app` 的 `list_dsh_plugins` 之外的方式确认库里有什么——节点面板「工作流来源 → 自建 ComfyUI 工作流」下拉就是那份清单
- 自建模式下端子排布：**端口 0 = 控制输入（固定在最前）· 数据端子 1 = 文本参数 · 2+ = 素材参数（图 / 视频 / 音频，按参数表顺序）**；哪些字段占端子由节点上的参数表决定。**v5 起端口号 ≡ 面板里的「端子 N」（数据槽号）**，不必再换算
- 参数值优先级：**端子接进来的值 > 面板直填值 > 工作流 JSON 原值**
- 内置的 `duration` / `ratio` / `outputRes` / `steps` / `postEnabled` 在自建模式下**一律失效**（由工作流图自己决定）；抽卡、种子、进度、取消、全局互斥照常
- 种子：一次执行把节点种子下发到图里**所有** `seed` / `noise_seed` 类字段，所以种子参数不再单独占值输入

## 输出

- 在节点 **设置** 中配置 `outputPath`（及可选文件名）：`yue_gen` / `breeze_gen` 写音频（.wav，breeze 可选 .flac / .mp3），`video_gen` 写视频（.mp4）
- 抽卡 `attempts` 1–10：多轮生成，文件名 `#1`、`#2`…（目标文件已存在时同样按 `#1`、`#2` 递增，绝不叠加 `_1`）
- **不要**再接 `save_*` 节点

## 种子

- 「摇数」开启时：每次执行（含每一抽）**种子 +1**，非随机

## 全局互斥（显存）与云端无限并发

- **本机执行**：全应用 **同时只允许 1 个** 音乐 / 语音 / 视频本机任务，另一本地节点启动会被拒绝并提示占用中的节点
- **云端算力执行（`useCloudCompute: true`）**：**完全跳过本机全局锁与控制块 10 并发上限**，允许画布多路（例如 16 段视频或批量音乐）无限并发委托给多台远端主机，运行结束也不会触发本机显存释放钩子
- 抽卡连跑为 **串行**，本机每轮结束释放锁后再占
- `breeze_gen`（Breeze TTS 2 语音）**持这条本机全局锁**：引擎 eager 就要约 7.7GB 显存，与音乐 / 视频抢同一张卡

## 图像尺寸策略

- **生成输出**：保持 API 原尺寸（`assetWriteBase64` 不降采样）
- **参考图输入**：超过 1080p 等比缩小（`assetCopy` / API 参考图）

## 插件安装

- 后端未安装时走插件设置或 `yue2-local-install` / `minimax-h3-install` 技能（安装专用，非用户工坊列表）

## 写 `yue_gen` 的两段文本

- **端口 0（风格提示词）** → 先加载内置技能 `minimax-music-prompt`：产出固定为**一段六句英文散文**（曲风+情绪 → 速度与律动 → 乐器 → 人声 → 段落对比 → 制作混音），不是逗号标签、不是 JSON、不含唱词。
- **端口 1（歌词）** → 先加载内置技能 `minimax-music-lyrics`：结构标签独占一行，只有会唱出来的话进正文。
- 两份技能**随包内置**（frontmatter `menu: user` → `$DSH_HOME/skills` 带 `.builtin`），不再从创意工坊下载；写歌时不要让用户先去装。
- 字段名对照：YuE2 后端设置窗里端口 0 那格是 **风格提示词（style）**，就是上面这段六句散文的原样落点——**不要**在那里自创三标题（Global Metadata / Vocal Details / Arrangement）结构。
