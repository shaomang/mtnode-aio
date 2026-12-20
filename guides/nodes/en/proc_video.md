# Video Generate

![diagram](img/proc_video.svg)

Generate videos via cloud video APIs (Qwen HappyWan on Alibaba Cloud DashScope, Kling AI Official MCP, Sand.ai MAGI-2, or a Custom Video API) from prompts and multimodal references. Output videos are downloaded to the workflow assets folder, and an optional last-frame image can be downloaded and emitted from Output Port 1.

## Ports
- **In (dynamic slots · `auto` / `reference` modes)**: accepts multiple text, image, video, or audio connections (or `@` node mentions); the trailing slot is **Control Input**.
- **In (fixed 4 ports · `first_last` mode)**: when First/Last Frame mode is selected, input ports lock to `0=Prompt (text)`, `1=First Frame (single image)`, `2=Last Frame (single image)`, and `3=Control Input`. Video/audio and extra multi-reference inputs are rejected, and extra/non-image wires are disconnected automatically when switching modes.
- **Out 0 (Video)**: local downloaded `.mp4` / `.mov` video path with inline poster preview on the card, ready for Save or post-processing nodes.
- **Out 1 (Last Frame)**: PNG path downloaded from `last_frame_url` when `return_last_frame` is enabled (HappyWan), useful for chaining consecutive shots.
- **Out 2 (Control)**: fires downstream control targets upon successful completion.

## Settings (`⚙` in the node header)
First add **HappyWan**, **Kling AI (MCP)**, **MAGI-2 (CN / Intl)**, or **Custom Video API** under **Settings → Providers → Video Models**, then select the provider and model on the node.

### Common Parameters
- **Media Mode (`videoMediaMode`)**: `auto`, `reference` (multimodal reference assets), or `first_last` (locks input ports to `0=Prompt`, `1=First Frame`, `2=Last Frame`, `3=Control`; same image source can be wired to both first and last frames). First/last frame roles and `reference_*` roles are mutually exclusive, and `last_frame` requires `first_frame`.
- **Duration (`videoDuration`)**: seconds (`-1` auto or `2..45` for HappyWan; `-1` default or `3..45` for Kling MCP; `4..30` for MAGI-2).
- **Resolution (`videoResolution`)**: `480P`, `720P`, or `1080P` (MAGI-2 always outputs `1080p`).
- **Aspect Ratio (`videoRatio`)**: `16:9`, `9:16`, `1:1`, `4:3`, `3:4`, `21:9` (`adaptive` is available for HappyWan and Kling MCP).
- **Generate Audio (`videoAudio`)**: enabled by default for synchronized audio.

### Kling AI Parameters (Official Remote MCP · OAuth 2.1)
- **Install & Sign In**: In **Settings → Providers → Video Models**, click the **+ Kling AI (MCP)** preset, pick a region (China `klingai.com/mcp/plugin` or Global `kling.ai/mcp/plugin`; accounts, credits, and tasks are separate per region), and click **Sign in to Kling** to complete OAuth 2.1 authorization in your browser. Once signed in, available models (such as `kling-video-v4_5_preview`, `kling-video-v4_0`, `kling-video-v4_0_flash`) and credits are synced from live `who_am_i`; tokens are stored encrypted in `%APPDATA%\pipeline-console`.
- **Tool Routing (`videoKlingTool`)**: `auto` automatically picks `text_to_video`, `image_to_video`, or `omni_ref_video` based on wired inputs and model capabilities, or you can lock a specific MCP tool such as `motion_control`.
- **Local Media Upload**: local images/videos/audios are uploaded automatically via streaming multipart using the two-step MCP `file_upload` flow (low memory footprint).
- **Kling Options & Resume**: supports `videoShotType` (`prefer_multi_shots`), `videoHdr` (`hdr`), `videoKeepOriginalSound`, `negativePrompt`, and **Resume…** (using `query_tasks` with recorded or pasted `generationId`).

### Major Chinese AIGC Platforms (Lazy-loaded · Shared `remote-mcp-core.js`)
Add these presets directly under **Settings → Providers → Video Models** (0 ms startup overhead and 0 KB memory when unused):
- **LibTV (LiblibAI MCP · `video_libtv_mcp`)**: connects to `https://mcp.liblib.tv/mcp` with browser OAuth 2.1 + PKCE sign-in, streaming presigned uploads, live model discovery, and resume support.
- **Jimeng AI (`video_jimeng_mcp`)**: supports 3 channels:
  - **Volcengine Ark Official API (default)**: pure HTTP zero-subprocess (`https://ark.cn-beijing.volces.com/api/v3`) using your Ark API Key for Seedance models (`doubao-seedance-2-0-260128`, etc.) with first/last frame and reference image support;
  - **Remote MCP URL**: connects to Volcengine MCP plaza cloud deployments or custom Streamable HTTP MCP endpoints;
  - **Local Official CLI (`dreamina`)**: short-lived on-demand invocation (0 resident processes) with OAuth Device Flow login and credit check.
- **RunningHub (rhTV MCP · `video_runninghub_mcp`)**: supports China (`www.runninghub.cn/canvas-api/v1/mcp`) and Global (`www.runninghub.ai/canvas-api/v1/mcp`) endpoints with either **OAuth 2.1 browser sign-in or Bearer API Key**.
- **Vidu (Official MCP · `video_vidu_mcp`)**: supports China (`service.vidu.cn/vidu/mcp`) and Global (`service.vidu.com/vidu/mcp`) endpoints with Token auth (`Authorization: Token <key>` added automatically) and auto-routing across `text2video`, `img2video`, `start_end2video`, and `reference2video`.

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
