# Audio Restoration · Apollo (`audio_restore`)

Native C++ 44.1kHz audio restoration node powered by `audio.cpp` and Apollo (~66MB, `audio-restore-local`, port 8794). Restores artifacts from lossy MP3 compression using 6s overlapping windows.

## Inputs
| Port | Name | Type | Description |
| --- | --- | --- | --- |
| 0 | Audio / Video | audio/video | Audio or video to restore (auto-converted to 44.1kHz stereo WAV) |
| 1 | Control | control | Triggers restoration |

## Outputs
| Port | Name | Type | Description |
| --- | --- | --- | --- |
| 0 | Restored Audio | audio | Restored 44.1kHz WAV file |
| 1 | Control | control | Fires downstream nodes on completion |
