# Video Generate

![diagram](img/proc_video.svg)

Generate videos via cloud video APIs (Qwen HappyWan on Alibaba Cloud DashScope, Sand.ai MAGI-2, or a Custom Video API) from prompts and multimodal references. Output videos are downloaded to the workflow assets folder, and an optional last-frame image can be downloaded and emitted from Output Port 1.

## Ports
- **In (dynamic slots)**: accepts multiple text, image, video, or audio connections (or `@` node mentions); the trailing slot is **Control Input**.
- **Out 0 (Video)**: local downloaded `.mp4` / `.mov` video path with inline poster preview on the card, ready for Save or post-processing nodes.
- **Out 1 (Last Frame)**: PNG path downloaded from `last_frame_url` when `return_last_frame` is enabled (HappyWan), useful for chaining consecutive shots.
- **Out 2 (Control)**: fires downstream control targets upon successful completion.

## Settings (`⚙` in the node header)
First add **HappyWan**, **MAGI-2 (CN / Intl)**, or **Custom Video API** under **Settings → Providers → Video Models**, then select the provider and model on the node.

### Common Parameters
- **Media Mode (`videoMediaMode`)**: `auto`, `reference` (multimodal reference assets), or `first_last` (image 1 = first frame, image 2 = last frame). First/last frame roles and `reference_*` roles are mutually exclusive, and `last_frame` requires `first_frame`.
- **Duration (`videoDuration`)**: seconds (`-1` auto or `2..45` for HappyWan; `4..30` for MAGI-2).
- **Resolution (`videoResolution`)**: `480P`, `720P`, or `1080P` (MAGI-2 always outputs `1080p`).
- **Aspect Ratio (`videoRatio`)**: `16:9`, `9:16`, `1:1`, `4:3`, `3:4`, `21:9` (`adaptive` is available for HappyWan).
- **Generate Audio (`videoAudio`)**: enabled by default for synchronized audio.

### HappyWan Parameters (native DashScope API)
- **Endpoint (service channel)**: nothing to type. In Provider Settings pick one of the built-in channels — **Pay-as-you-go** (`maas.qianwenaiapi.com`) or **Token Plan** (`token-plan.maas.qianwenaiapi.com`); both are the same native video API under two billing channels. **Alibaba DashScope · Public** stays for accounts using an official Alibaba Cloud key, and **Custom** is for your own proxy / gateway.
  - Do **not** use the OpenAI-compatible entry `/compatible-mode/v1`: that prefix only proxies model endpoints, not `services/aigc/*`, so task creation returns an **empty-bodied 404** (not an auth, quota or model-name problem). The app normalizes a pasted value automatically, but picking a channel is better.
  - Region (default `cn-beijing`) and Workspace ID are only needed for the workspace-specific host; leaving both empty works fine.
- Local videos/audios are uploaded automatically via OSS `getPolicy` with `X-DashScope-OssResourceResolve: enable`.
- Supports `negativePrompt`, `videoTaskType` (`auto` / `reference` / `edit` / `extend`), `videoShotType` (`single` / `multi`), `videoOutputFormat` (`mp4` / `mov`), `videoReturnLastFrame`, and `videoWatermark` (`seed` and `prompt_extend` are never sent).
- **Resume after a crash**: the node's ⚙ window has a "Resume…" button that lists this account's cloud tasks from the last 24 hours (`GET /api/v1/tasks/` — the path **requires the trailing slash**, otherwise you get `400 InvalidParameter url error`). Pick one to keep polling and fetch the finished video: no re-submit, no re-upload, no double billing. You can also paste a `task_id`, or reuse the "last recorded task" pinned on the node.

### MAGI-2 Parameters (Sand.ai)
- Automatically routes `first_last` requests to `/compatible/ark/api/v3/contents/generations/tasks` (`asset://` URLs) and multimodal/text requests to `/v2/generations`.
- Automatically uploads local images/videos/audios via `/v1/assets` for `assetId`.
- Supports `videoEnhancePrompt` and `videoSeed` (`watermark` is never sent).

### Custom Video API
- Configurable submit path, poll path template (`{task_id}`), custom headers JSON, and per-node `videoExtraParams` JSON, supporting both synchronous video URLs/base64 and async task polling.
