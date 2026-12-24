# 语音生成（proc_tts）

通过「设置 → 语音模型」配置的云端语音（TTS）服务商（官方 CLI / API / MCP）将文本合成为高质量配音音频。节点会自动隔离大语言模型服务商，仅列出已配置的 `tts_*` 语音服务商，并按当前所选服务商与模型动态展示对应参数与专属音色列表。

## 已支持的提供商与统一入口
- **全模态共用 CLI/MCP 入口**：阿里云百炼（`video_bailian_mcp`）、MiniMax（`video_minimax_mcp`）与即梦/火山方舟 CLI 通道（`video_jimeng_mcp` + `ark_cli`）已统一共用一份账号配置与登录态，同时出现在视频、图像与语音节点选择器中（注：`video_jimeng_mcp` 的即梦画布 `dreamina-canvas` 通道仅含视频/图像，不含语音模型）。既有独立 `tts_*` 配置保持完全兼容。
- **火山引擎 · 豆包语音**（`arkcli` 官方 CLI / API）：支持 `doubao-seed-tts-2.0` / `seed-tts-2.0`（TTS 朗读分支）与 `doubao-seed-audio-1-5-261128`（完整支持 `t2a` 文生音、`reference` TA2A/TI2A/TV2A 参考生成、`separate` 人声/伴奏分离、`dubbing` 30 语种视频翻配及多轨/视频/字幕产物输出）。
- **阿里云百炼（DashScope）**（`bl` 官方 CLI / API）：支持 `qwen-audio-3.1-tts-flash/plus`、`qwen-audio-3.1-tts-next`（多角色播客/对话音频生成，支持最多 3 个 `@voice1..3` 参考音频）、`qwen-audio-3.0-tts-plus/flash`、`qwen3-tts-flash`、`cosyvoice-v3.5-plus/flash`、`cosyvoice-v3-*`、`cosyvoice-v2`；自动合并账号下的自定义克隆/设计音色（`bl speech voice list`），并内置「声音复刻（Clone）」与「声音设计（Design）」面板。
- **MiniMax · 海螺语音**（`mmx` 官方 CLI / REST API / MCP）：支持 `speech-2.8-hd/turbo`、`speech-2.6-hd/turbo`、`speech-02-hd`，新增声道（`ttsChannels`）、LaTeX 朗读（`ttsLatexRead`）与自定义读音词典（`ttsPronunciation`）。
- **腾讯云 · 语音合成大模型**（`tccli` 官方 CLI / TC3-HMAC API）：支持 `tencent-tts-llm`、`tencent-tts-standard`，新增一句话复刻音色（`ttsFastVoiceType`）与分段速率（`ttsSegmentRate`）。
- **科大讯飞 · 星火超拟人语音**（WebSocket HMAC-SHA256）：支持 `spark-super-tts`（24kHz）、`xfyun-tts-v2`（16kHz）。
- **阶跃星辰 · Step-TTS**（OpenAI 兼容 `/audio/speech`）：支持 `step-tts-2`、`step-tts-mini`、`step-tts-vivid`。
- **自定义语音 API**（任意 OpenAI `/audio/speech` 兼容端点）。

## 端子（按所选模型与任务模式自动固定命名，断线绝不重排）
- **常规 TTS 模型（默认）**：入 `0: 文本`、`1: 控制`；出 `0: 音频`、`1: 控制`。
- **百炼 `qwen-audio-3.1-tts-next`（播客/对话）**：入 `0: 台词提示词`、`1: 参考音频1(@voice1)`、`2: 参考音频2(@voice2)`、`3: 参考音频3(@voice3)`、`4: 控制`；出 `0: 音频`、`1: 控制`。
- **火山 Seed Audio 1.5 · `t2a`**：入 `0: 台词提示词`、`1: 控制`；出 `0: 音频`、`1: 字幕`、`2: 控制`。
- **火山 Seed Audio 1.5 · `reference`**：入 `0: 台词提示词`、`1: 参考音频(≤6，可多接)`、`2: 参考图(单图)`、`3: 参考视频`、`4: 控制`；出 `0: 音频`、`1: 合成视频`、`2: 字幕`、`3: 控制`。
- **火山 Seed Audio 1.5 · `separate`**：入 `0: 分离指令`、`1: 待分离音频`、`2: 控制`；出 `0: 人声轨`、`1: 伴奏/分轨2`、`2: 扩展分轨3`、`3: 控制`。
- **火山 Seed Audio 1.5 · `dubbing`**：入 `0: 待配音视频`、`1: 控制`（无文本口防止误传 prompt）；出 `0: 配音视频`、`1: 配音音频`、`2: 译配字幕`、`3: 源语言字幕`、`4: 控制`。

## 参数能力（按所选模型自动适配）
- **基础参数**：音色下拉（支持「↻ 刷新音色」从 CLI 实时拉取）+ 自定义/复刻音色 ID、语速（`ttsSpeed`）、音量（`ttsVolume`）、音调（`ttsPitch`，支持厂商可见）、输出格式（`ttsFormat`）、采样率（`ttsSampleRate`）。
- **火山 Seed-TTS 2.0**：情绪（`ttsEmotion`）+ 强度（`ttsEmotionScale` 1–5）、语气指令（`ttsInstruction`）、语种（`ttsLanguage`）、方言（`ttsDialect`）、比特率（`ttsBitrate`）、句尾静音（`ttsSilenceMs`）、随机种子（`ttsSeed`）、SSML（`ttsEnableSsml`）、LaTeX/Markdown 规范化（`ttsTextNorm`）、字幕时间戳（`ttsEnableSubtitle`）。
- **火山 Seed Audio 1.5（4 任务矩阵）**：任务模式（`ttsAudioTask`：`t2a`/`reference`/`separate`/`dubbing`）、多参考音频（`ttsRefAudios`）、单图参考（`ttsRefImage`）、参考/待配音视频（`ttsRefVideo`）、目标语言（`ttsTargetLanguage`，30 种）、人声增强（`ttsDialogueEnhancement`）、术语表（`ttsGlossary`）、自定义字幕 URL（`ttsCustomSubtitle`，与术语表互斥）、返回视频（`ttsIncludeVideo`）、译配/源语言字幕（`ttsEnableSubtitle` / `ttsIncludeSourceSub`）、听感水印（`ttsWatermark`）；支持多轨音频与配音视频卡片预览。
- **阿里云百炼**：`speech synthesize` 系列支持语气指令（`ttsInstruction`）、语种（`ttsLanguage`）、种子（`ttsSeed`）、SSML（`ttsEnableSsml`）及内置声音复刻/设计；`qwen-audio-3.1-tts-next` 走 `speech generate`，支持最多 3 个参考音频（`ttsRefAudios`，`@voice1..3`）、声道（`ttsChannels`）、MP3 CBR 比特率（`ttsBitrate`）、种子与 AIGC 标识（`ttsWatermark`）。
- **MiniMax**：情绪（`ttsEmotion`）、语种增强（`ttsLanguage`）、比特率（`ttsBitrate`）、声道（`ttsChannels`）、自定义读音（`ttsPronunciation`）、文本规范化（`ttsTextNorm`）、LaTeX 公式朗读（`ttsLatexRead`）、字幕时间戳（`ttsEnableSubtitle`）。
- **腾讯云**：情绪（`ttsEmotion`）+ 强度（`ttsEmotionScale` 50–200）、主语种（`ttsLanguage`）、一句话复刻音色（`ttsFastVoiceType`）、分段速率（`ttsSegmentRate`）、字幕时间戳（`ttsEnableSubtitle`）、LaTeX 朗读（`ttsTextNorm`）。
- **阶跃星辰**：情绪、风格指令（`voice_label.style`）、语种（`voice_label.language`）。
- **自定义 API**：语气指令（`instructions`）+ 附加 JSON 参数（`ttsExtraParams`）。
