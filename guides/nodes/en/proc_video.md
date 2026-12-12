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

### HappyWan Parameters (DashScope)
- Configure **Workspace ID** and **Region** in Provider Settings. Local videos/audios are uploaded automatically via OSS `getPolicy` with `X-DashScope-OssResourceResolve: enable`.
- Supports `negativePrompt`, `videoTaskType` (`auto` / `reference` / `edit` / `extend`), `videoShotType` (`single` / `multi`), `videoOutputFormat` (`mp4` / `mov`), `videoReturnLastFrame`, and `videoWatermark` (`seed` and `prompt_extend` are never sent).

### MAGI-2 Parameters (Sand.ai)
- Automatically routes `first_last` requests to `/compatible/ark/api/v3/contents/generations/tasks` (`asset://` URLs) and multimodal/text requests to `/v2/generations`.
- Automatically uploads local images/videos/audios via `/v1/assets` for `assetId`.
- Supports `videoEnhancePrompt` and `videoSeed` (`watermark` is never sent).

### Custom Video API
- Configurable submit path, poll path template (`{task_id}`), custom headers JSON, and per-node `videoExtraParams` JSON, supporting both synchronous video URLs/base64 and async task polling.
