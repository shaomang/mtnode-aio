# 音频分轨分离（`audio_stem_sep`）

基于 `audio.cpp` 原生 C++ 引擎的音乐分轨分离节点，免 Python，支持 HT-Demucs 6 轨（默认 55MB）及选装 DeFormer S/M、BS-RoFormer SW。

## 依赖插件
- **音频分轨分离**（`stem-sep-local`，端口 8793）

## 输入端口
| 端口 | 名称 | 类型 | 说明 |
| --- | --- | --- | --- |
| 0 | 音频 / 视频 | audio/video | 任意音频或视频文件（自动用 ffmpeg 转 44.1kHz WAV） |
| 1 | 控制输入 | control | 触发分轨 |

## 输出端口
| 端口 | 名称 | 类型 | 说明 |
| --- | --- | --- | --- |
| 0 | 人声（vocals） | audio | 分离的人声音轨 |
| 1 | 伴奏（accompaniment） | audio | 伴奏（6 轨未直出时自动混音合成） |
| 2 | 鼓（drums） | audio | 鼓轨 |
| 3 | 贝斯（bass） | audio | 贝斯轨 |
| 4 | 吉他（guitar） | audio | 吉他轨 |
| 5 | 钢琴（piano） | audio | 钢琴轨 |
| 6 | 其他（other） | audio | 其他乐器轨 |
| 7 | 控制输出 | control | 分轨完成后触发下游节点 |

## English Summary
Native C++ stem separation node powered by `audio.cpp` (`stem-sep-local`). Supports HT-Demucs 6-stem (default) and optional DeFormer S/M & BS-RoFormer SW models, exposing 7 audio stem outputs plus a trailing control output.
