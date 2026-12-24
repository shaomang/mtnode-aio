# 音质修复 · Apollo（`audio_restore`）

基于 `audio.cpp` 与 Apollo（~66MB）的 44.1kHz 音乐修复节点，专门去除 MP3 等有损压缩带来的高频失真与涂抹感。

## 依赖插件
- **Apollo 音质修复**（`audio-restore-local`，端口 8794）

## 输入端口
| 端口 | 名称 | 类型 | 说明 |
| --- | --- | --- | --- |
| 0 | 音频 / 视频 | audio/video | 需要修复的音频或视频（自动转 44.1kHz 立体声 WAV） |
| 1 | 控制输入 | control | 触发修复 |

## 输出端口
| 端口 | 名称 | 类型 | 说明 |
| --- | --- | --- | --- |
| 0 | 修复音频 | audio | 修复后的 44.1kHz WAV |
| 1 | 控制输出 | control | 修复完成后触发下游节点 |

## English Summary
Native C++ 44.1kHz audio restoration node using Apollo via `audio.cpp` (`audio-restore-local`). Processes long tracks in 6s overlapping windows with low VRAM usage to restore artifacts from lossy MP3 compression.
