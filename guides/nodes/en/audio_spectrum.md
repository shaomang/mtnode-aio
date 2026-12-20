# MT Audio Spectrum Analysis (Local · Audio / Video -> Beats · Sections · Spectrogram JSON)

Canvas right-click -> **Processing > MT Audio Spectrum Analysis** (node kind `audio_spectrum`). Runs a lightweight local **numpy-only** offline analysis service (no network, no model weights, no GPU required) that turns an audio file (or a video's audio track) into beat grids, BPM, bars, sections, onsets, energy envelopes, tempo maps, and a **heatmap spectrogram**. The output is **structured JSON** (contract 1.1.0) designed for agents and downstream beat-sync nodes.

It does NOT transcribe lyrics (use **MOSS-Music** for that) or generate audio (use `yue_gen`).

## Ports
- **Input**: Port 0 = **Audio or Video** (single input; video uses its audio track; accepts local absolute path or `file:///` URL)
- **Output**: Port 0 = Analysis JSON summary (includes self-describing `fieldGuide`) · Port 1 = Spectrogram PNG absolute path (image value) · Port 2 = Control output

## Node Body
0. **Collapsed by default**: Shows only a compact gray "Waveform & Spectrogram" toggle bar so canvases with many spectrum nodes avoid decoding heavy bitmaps. Click to expand (`aaViewOpen` is persisted per node).
1. **Waveform player** (when expanded): Scrub anywhere on the waveform to preview audio without interrupting playback across redraws.
2. **Heatmap spectrogram**: Horizontal axis = time, vertical axis = frequency, brightness = energy. The playhead line tracks playback in real time; click anywhere to seek.
3. **Event overlay**: Cyan tall ticks = downbeats (`downbeatsSec`), gray short ticks = beats (`beatsSec`), yellow dashed lines + labels = section boundaries, red dots = key energy peaks. Toggle visibility with the **Events** button in the top-right corner.
4. **View Analysis Report**: Opens a full formatted modal covering Overview, Sections, Rhythm, Events, Energy, Diagnostics, and Artifacts.

### Viewport Lazy Rendering (Automatic)
- Heavy waveform/spectrogram views only mount within one screen of the viewport and unmount when scrolled away or zoomed out below 25% overview scale. Peak decoding is queued one-at-a-time on idle and cached by `path + size + mtime`.

## Settings (Gear Icon)
- **Detailed beats (`detail`)**: Off by default (saves tokens); when on, includes per-beat onset strength and deviation in `beatGrid.beats[]`.
- **Onset event limit**: Top N events by strength (default 2000, range 50–20000).
- **Section algorithm**: `energyPhase` (default, fast) or `recurrence` (more accurate; auto-falls back for media >20 minutes with `SECTIONS_FALLBACK`).
- **Compute LUFS loudness**: Off by default; adds a few seconds when enabled for delivery loudness checks.
- **Visualizations**: `spectrogram`, `beatOverlay`, `waveform`, `energyCurve`.
- **Overlay events on spectrogram**: Default on (synced with the node's Events button).
- **Cache policy**: `auto` (reuse hit), `refresh` (recompute), or `bypass` (compute without writing cache).
- **Video FPS** (24/25/30/50/60): Used for beat-sync frame calculations in the node card and report.

## Reading the Output JSON for Agents
- Always sync cuts to `beatGrid.beatsSec` / `downbeatsSec` — never multiply `global.bpm` (floating-point drift).
- For variable-tempo tracks, read `beatGrid.tempoMap` and `energy.perFrame` (`kickPulse` / `onset` / `rms`) from the full JSON at `fullJsonPath`.
- Check `diagnostics.warnings` and `beatGrid.gridConfidence` first; if `< 0.8` or flagged `LOW_CONFIDENCE_BPM` / `NO_GRID`, cut by section boundaries instead of individual beats.
- Cut priority order: `sections[].startSec` > `beatGrid.downbeatsSec` > `beatGrid.beatsSec` > `onsets.events[].t` (pre-sorted in `edit.cutPoints`).
- Field dictionary modes (`fieldGuide`): `compact` (default), `full`, or `off`.

## Downstream Helper: `beatclock.mjs`
Zero-dependency pure helper module at [`docs/audio-analysis/helpers/beatclock.mjs`](../../docs/audio-analysis/helpers/beatclock.mjs) exposing six functions:

| Function | Returns | Typical Use |
| --- | --- | --- |
| `beatAt(rep, t)` | `{ index, startSec, endSec, phase, beatInBar, barIndex, isDownbeat }` | Current beat / next beat timing |
| `phaseAt(rep, t)` | 0–1 (0 = downbeat, 0.5 = half-beat) | Beat flashes, pulses, breathing |
| `sectionAt(rep, t)` | `{ index, label, startSec, endSec, localSec, progress }` | Scene switches and grading changes |
| `curveAt(rep, t, kind, source)` | 0–1 (linearly interpolated) | Per-frame envelope-driven scale/glow |
| `nextEvent(rep, t, opts)` | `{ t, kind, ... }` | Scheduling next cut point |
| `frameOf(rep, t, fps)` | Rounded integer frame `round(t*fps)` | Exact Remotion `Sequence` bounds |

## Trigger & Notes
- Click **Run** on the node header or trigger from toolbar Run; downstream save/agent nodes auto-run it if output is missing. Emits a control pulse on Output 2 upon completion.
- First run prepares the local numpy environment automatically (managed service starting at port 8774). Click the console icon if preparation fails.
- Inputs over 2 hours or 2 GiB are rejected to prevent truncated timelines. Silent media returns empty grids with `NO_ONSET` / `NO_GRID` warnings.
- Artifacts use a 2 GiB / 30-day LRU cache; connect Output 1 to **Save Image** for permanent retention.
