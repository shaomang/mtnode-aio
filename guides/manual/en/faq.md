# FAQ & glossary

Hit a snag? Check this quick reference first — most everyday issues take under a minute to solve.

## Quick troubleshooting

| Symptom | Common cause | Fix |
| --- | --- | --- |
| **Clicking ▶ does nothing** | Missing API key, empty upstream input, or blocked by a Wait-for-file node | Check **Settings → Model services** for an active key; confirm upstream nodes have output |
| **Result wasn't saved to disk** | Normal text/image node has no Save node connected | Attach a **Save** node after normal processing nodes (Agent nodes write files themselves) |
| **Upstream edit didn't reach downstream** | Prompt has pasted static text instead of `@NodeTitle` | Replace static text by typing `@` and picking the upstream node |
| **Audio/video node waits in queue** | Local media backends share the GPU one job at a time | Wait for the active job (check **AI working** on the bottom bar), or toggle **☁ Cloud** on node headers to run unlimited parallel jobs via [Compute sharing (Compute Center)](#compute-sharing) |
| **Not enough local VRAM for H3 / avatars / 2K** | Heavy local models require larger GPUs locally | Toggle **☁ Cloud** in the node header to delegate encrypted jobs via [Compute sharing (Compute Center)](#compute-sharing) to your own desktop or online hosts |
| **Remote compute NAT relay or >15 min timeout** | Strict NATs fall back to encrypted relay, or jobs run past 15 minutes | Relays charge `0.5` W coins per `10 MB` round-trip traffic (configurable under Rent settings); cancelling a job running over **15 minutes** refunds **100%**, while cancelling under 15 minutes is non-refundable |
| **Batch run cost more than expected** | Whole batch fed into every call | Use **Batch mode** to process items one by one; use **Aggregate mode** only when AI must read everything at once |
| **Imported node shows "No model"** | Original workflow used a provider you haven't set up | Open the node's **⚙ Settings** and pick one of your configured models |
| **Confusing error message** | Network hiccup or parameter mismatch | Paste the error to the Global assistant (**✦**) or ask **Docs Q&A** in this manual |

## Windows "Protected your PC / Unrecognized app" prompt

Right after a brand-new release, Windows SmartScreen may show a blue warning. To launch safely:

1. Click **More info** in the blue dialog.
2. Click **Run anyway** at the bottom.
3. Windows remembers your choice for that version from then on.

## Installer error `Error writing temporary file. Make sure your temp folder is valid.`

On rare Windows setups, the installer may fail before startup if `TEMP` / `TMP` points to a missing drive, lacks write permissions, exceeds path length limits, or is blocked by security software. Try one of these:

1. **Right-click the installer `.exe` → Run as administrator** so Windows allows fallback to the system temp folder.
2. **Verify `TEMP` and `TMP` environment variables**: press `Win + R`, run `sysdm.cpl` → **Advanced → Environment Variables**, and confirm both `TEMP` and `TMP` point to an existing local folder (e.g. `C:\Users\<username>\AppData\Local\Temp`) with no quotes, full write permissions, and free space on drive `C:`.
3. **Check security software**: temporarily allow the installer if Windows Defender **Controlled Folder Access** or third-party antivirus blocks creating `.tmp` files.
4. **Install via Microsoft Store**: search for **MTNode** in the Microsoft Store to install without temporary extractor files.

## Freeing disk space

Two built-in cleanup tools clear temporary files without touching your work:

- **Global cache**: Open **Settings → Storage & cleanup**, inspect sizes, and clear only what you choose.
- **Plugin output cache**: Open **Plugins**, click **ⓘ** on any plugin card, and clean **Output cache** (**Keep last 7 days** or **Clean all**) without touching model weights or environments.

## Plain-English glossary

- **Node**: One building block on the canvas (Input, Process, Save, Control, etc.).
- **Port**: The small dot on a node's left (input) or right (output) edge where wires connect.
- **Node layer**: A collapsible container holding a group of nodes — double-click to step inside.
- **Agent node**: A node powered by an AI agent that can read files, run multiple steps, and write outputs on its own.
- **Dev node**: A node layer designed for software projects, organized into modules, files, and classes.
- **Thinking effort**: Controls how deeply a model reasons (`Off` to `Max`). Deeper thinking can improve complex answers but takes more time and tokens.
- **Preset**: Sets the agent's working style (default `Minimal` for crisp direct results) without altering thinking effort.
- **Batch vs. Aggregate**: Given multiple inputs, **Batch** runs once per item; **Aggregate** combines everything into one run.
- **W coins**: MTNode account credits used for MTNode Relay models, renting shared GPUs, and tipping creators in Workshop/Apps — can also be earned by sharing idle GPU compute, **closed-loop only (non-withdrawable)**.
- **Compute sharing**: End-to-end encrypted GPU sharing for all 8 local media and image models (including H3 `1080p` and per-workflow permissions) across your own devices, whitelisted friends, or the open market. See [Compute sharing (Compute Center)](#compute-sharing).

## Still need help?

- **Docs Q&A**: Click **Ask** at the top right of this manual to ask questions in plain language.
- **Global assistant**: Click **✦** on the canvas — it can see your flow and help debug it live.
- **Forum**: Sign in and open **Forum** at the top right with your steps and error screenshot.
