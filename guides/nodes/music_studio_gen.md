# 本地音乐生成（`music_studio_gen`）

统一整合本地多引擎音乐生成能力，可在 **ACE Music V1 Flash**、**ACE-Step 1.5**（原生 C++ GGML，免 Python）与 **YuE2**（歌词→整曲，支持可编辑 ABC 谱面）之间自由切换。

## 依赖插件
- `ace_flash` → **ACE Music V1 Flash**（`ace-flash-local`，端口 8791）
- `ace_step` → **ACE-Step 1.5**（`ace-step-local`，端口 8792）
- `yue2` → **YuE2 本地音乐**（`yue2-local`，支持云端算力兜底与 CoT 思维链）

## 输入端口
| 端口 | 名称 | 类型 | 说明 |
| --- | --- | --- | --- |
| 0 | 风格提示词 | text | 风格、BPM、配器、情绪等描述 |
| 1 | 歌词 | text | 可选；留空按 `[instrumental]` 纯器乐生成 |
| 2 | 源音频 | audio/video | 可选；ACE-Step 的 Cover / Remix / Repaint / Extract / Complete 模式使用 |
| 3 | ABC 乐谱 | text/midi | 可选；ACE Flash / YuE2 支持传入 ABC 乐谱文本或直连 `.mid` 文件（自动转为 ABC 乐谱，跳过鼓轨、保留至多 4 声部/64 小节） |
| 4 | 控制输入 | control | 触发生成 |

## 引擎专属参数（设置面板自动随所选模型切换）
- **ACE Music V1 Flash**：`ABC 乐谱规划`、`低显存模式（Low VRAM）`、`时长`、`采样步数`、`种子 / 摇数`、`输出路径`
- **ACE-Step 1.5**：`任务模式（text2music / cover / remix / repaint / extract / complete）`、`5Hz LM 规划（text2music）`、`重绘起止秒（repaint）`、`时长`、`推理步数`、`CFG`、`种子 / 摇数`、`输出路径`（不支持 ABC/MIDI 乐谱）
- **YuE2**：`最大时长`、`抽卡次数`、`思维链档位（full / melody / off）`、`cfgScale`、`odeSteps`、`temperature / topP / topK / repetitionPenalty`、`种子 / 摇数`、`auto CPU offload`、`输出路径`

## 输出端口
| 端口 | 名称 | 类型 | 说明 |
| --- | --- | --- | --- |
| 0 | 生成音频 | audio | 输出 48kHz / 44.1kHz WAV 文件 |
| 1 | 控制输出 | control | 生成完成后触发下游节点 |

## English Summary
Task-oriented local music generation node switching between **ACE Music V1 Flash** (`acemusic.cpp`), **ACE-Step 1.5** (`acestep.cpp`), and **YuE2** (lyrics-to-full-song with editable ABC score and CoT). Supports text-to-music, lyrics (empty for instrumental), ABC score conditioning, and audio-to-audio tasks (cover/remix/repaint/extract/complete).
