# Local Music Generation (`music_studio_gen`)

Unified local multi-engine music generation node switching between **ACE Music V1 Flash** (`acemusic.cpp`), **ACE-Step 1.5** (`acestep.cpp`) — both native C++ GGML without Python — and **YuE2** (lyrics-to-full-song with editable ABC score and CoT).

## Required Plugins
- `ace_flash` → **ACE Music V1 Flash** (`ace-flash-local`, port 8791)
- `ace_step` → **ACE-Step 1.5** (`ace-step-local`, port 8792)
- `yue2` → **YuE2 Local Music** (`yue2-local`, supports CoT and optional cloud compute)

## Inputs
| Port | Name | Type | Description |
| --- | --- | --- | --- |
| 0 | Style | text | Genre, BPM, instrumentation, mood |
| 1 | Lyrics | text | Optional; defaults to `[instrumental]` when empty |
| 2 | Source Audio | audio/video | Optional; used by ACE-Step Cover / Remix / Repaint / Extract / Complete |
| 3 | ABC Score | text/midi | Optional; ACE Flash / YuE2 accept ABC notation text or direct `.mid` files (auto-converted to ABC, skipping drum channel 10, up to 4 voices / 64 bars) |
| 4 | Control | control | Triggers generation |

## Engine-Specific Settings (panel adapts automatically)
- **ACE Music V1 Flash**: `ABC Score Planning`, `Low VRAM`, `Duration`, `Steps`, `Seed / Reroll`, `Output Path`
- **ACE-Step 1.5**: `Task Mode (text2music / cover / remix / repaint / extract / complete)`, `5Hz LM Planning (text2music)`, `Repaint Start/End (repaint)`, `Duration`, `Inference Steps`, `CFG`, `Seed / Reroll`, `Output Path` (ABC/MIDI not supported)
- **YuE2**: `Max Duration`, `Rolls`, `CoT (full / melody / off)`, `cfgScale`, `odeSteps`, `temperature / topP / topK / repetitionPenalty`, `Seed / Reroll`, `auto CPU offload`, `Output Path`

## Outputs
| Port | Name | Type | Description |
| --- | --- | --- | --- |
| 0 | Audio | audio | Generated 48kHz / 44.1kHz WAV file |
| 1 | Control | control | Fires downstream nodes on completion |
