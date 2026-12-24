# Audio Stem Separation (`audio_stem_sep`)

Native C++ stem separation node powered by `audio.cpp` (`stem-sep-local`, port 8793). Supports HT-Demucs 6-stem (55MB default) and optional DeFormer S/M & BS-RoFormer SW models.

## Inputs
| Port | Name | Type | Description |
| --- | --- | --- | --- |
| 0 | Audio / Video | audio/video | Source audio or video file (auto-converted to 44.1kHz WAV via ffmpeg) |
| 1 | Control | control | Triggers separation |

## Outputs
| Port | Name | Type | Description |
| --- | --- | --- | --- |
| 0 | Vocals | audio | Isolated vocals stem |
| 1 | Accompaniment | audio | Instrumental mix (auto-mixed from non-vocal stems if not returned directly) |
| 2 | Drums | audio | Drums stem |
| 3 | Bass | audio | Bass stem |
| 4 | Guitar | audio | Guitar stem |
| 5 | Piano | audio | Piano stem |
| 6 | Other | audio | Other instruments stem |
| 7 | Control | control | Fires downstream nodes on completion |
