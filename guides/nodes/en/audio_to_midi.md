# Audio to MIDI · MuScriptor (`audio_to_midi`)

Native C++ multi-instrument audio-to-MIDI transcription node powered by `audio.cpp` and MuScriptor (CC BY-NC 4.0, `audio-midi-local`, port 8795). Supports Small (0.4GB), Medium (1.2GB default), and Large (5.5GB) models.

## Inputs
| Port | Name | Type | Description |
| --- | --- | --- | --- |
| 0 | Audio / Video | audio/video | Audio or video to transcribe |
| 1 | Control | control | Triggers transcription |

## Outputs
| Port | Name | Type | Description |
| --- | --- | --- | --- |
| 0 | MIDI Path | text | Output standard `.mid` file path |
| 1 | Summary JSON | text | Structured summary including track count and note event count |
| 2 | Control | control | Fires downstream nodes on completion |
