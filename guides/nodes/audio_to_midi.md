# 音频转 MIDI · MuScriptor（`audio_to_midi`）

基于 `audio.cpp` 与 MuScriptor（CC BY-NC 4.0）的多乐器音频转 MIDI 节点，支持 Small (0.4GB) / Medium (1.2GB 默认) / Large (5.5GB) 三档模型及乐器白名单过滤。

## 依赖插件
- **MuScriptor 音频转 MIDI**（`audio-midi-local`，端口 8795）

## 输入端口
| 端口 | 名称 | 类型 | 说明 |
| --- | --- | --- | --- |
| 0 | 音频 / 视频 | audio/video | 需要扒谱的音频或视频 |
| 1 | 控制输入 | control | 触发转录 |

## 输出端口
| 端口 | 名称 | 类型 | 说明 |
| --- | --- | --- | --- |
| 0 | MIDI 路径 | text | 生成的标准 `.mid` 文件路径 |
| 1 | 摘要 JSON | text | 音轨数、总音符事件数等结构化摘要 |
| 2 | 控制输出 | control | 转录完成后触发下游节点 |

## English Summary
Native C++ multi-instrument audio-to-MIDI node powered by MuScriptor via `audio.cpp` (`audio-midi-local`). Outputs both the `.mid` file path and a JSON summary of tracks and note events, with optional instrument filtering.
