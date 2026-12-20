# Suno Music Generator (`suno_gen`)

Generates music via the official **Suno remote MCP** (`https://api.suno.com/mcp`, OAuth 2.1 + PKCE) under **Processing → Audio Generation**, with **Proxy**, the dedicated **Music Models** provider category, and a **Suno Web-style** workflow (preview before download, detail & extend dialogue, and library browser).

## Setup

1. Open **Settings → Network → Proxy**, enter a local proxy URL (for example `socks5://127.0.0.1:7890` or `http://127.0.0.1:7890`), click **Detect local proxy** and **Test connectivity (Google)**, then enable and save. This proxy only applies to services that need it (such as Suno) and never affects direct providers or nodes.
2. Open **Settings → Providers → Music Models**, add **Suno (MCP)**, and click **Sign in to Suno** to authorize in your browser.

## Ports

| Dir | Port | Kind | Description |
| --- | --- | --- | --- |
| In | 0 | `text` | Prompt or lyrics (`simple`: idea description; `custom`: lyrics) |
| In | 1 | `text` | Style tags (optional) |
| In | 2 | `control` | Control input |
| Out | 0 | `audio` | Adopted local audio file (MP3 / WAV) |
| Out | 1 | `control` | Control output |

## Suno Web-Aligned Workflow

- **Node card**: Keeps the prompt/lyrics editor inline with **Simple / Custom** toggle, **Instrumental** toggle, and buttons to open **Advanced Creation** and **Library** dialogues. Custom mode provides one-click `[Verse]`, `[Chorus]`, `[Bridge]`, `[Outro]`, `[Instrumental]` chips and an inline style input.
- **Advanced Creation dialogue**: Pick music model (`suno-auto` / `suno-v5` / `suno-v4.5` / `suno-v4`), style presets, exclude styles, vocal gender, Weirdness slider, Style Influence slider, default format, and preview-before-download toggle.
- **Preview, Detail & Extend**: Candidates show cover art, title, tags, duration, and model badge. Stream inline via the localhost Range-capable proxy (zero disk writes, no `audio-download` call), open **Details/Lyrics** to inspect lyrics or **Extend** from any timestamp, and click **Adopt MP3 / WAV** to save into the workflow assets folder and trigger downstream nodes.
- **Library dialogue**: Search and preview Suno library tracks (falling back to local task history) and adopt MP3 / WAV directly into the node.
