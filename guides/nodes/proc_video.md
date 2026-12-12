# 视频生成

![示意图](img/proc_video.svg)

调用云端视频生成模型根据提示词及参考素材生成视频文件（支持阿里云百炼千问 HappyWan、Sand.ai MAGI-2 及自定义视频 API），并将结果视频自动下载到本地工作流目录；开启返回尾帧时，同时下载尾帧图并从端口 1 输出。

## 端口
- **输入（动态增量槽位）**：可接入多路文本、图像、视频或音频（或用 `@` 引用已有节点）；末位端子为 **控制输入**。
- **输出 0（视频）**：生成并下载到本地的视频文件（`.mp4` / `.mov`），卡片内置播放器预览并可直接连接下游保存 / 后处理节点。
- **输出 1（尾帧图）**：开启 `return_last_frame`（HappyWan）并成功返回时，输出下载好的末帧 PNG 图像，可直接供下一段视频当作首帧续写。
- **输出 2（控制）**：生成成功完成后触发下游控制目标。

## 设置与参数（点击头部 ⚙ 打开）
先在 **设置 → 提供商配置 → 视频模型** 中使用内置预设添加 **HappyWan（百炼千问）** 或 **MAGI-2（Sand.ai 国内站 / 国际站）**，或添加 **自定义视频 API**，然后在本节点选择服务商与模型。

### 通用参数
- **素材作用模式（`videoMediaMode`）**：
  - `auto`（自动）：按输入数量与类型自动映射；
  - `reference`（多参考素材）：将接入的图像、视频、音频作为多参考条目联合生成；
  - `first_last`（首尾帧控制）：第 1 张图像作为首帧（`first_frame`），第 2 张图像作为尾帧（`last_frame`）。
  - 注意：**首尾帧模式与多参考素材不可混用**，且只传入尾帧图而缺少首帧图会被拦截。
- **时长（`videoDuration`）**：单位秒；HappyWan 支持 `-1`（自动）或 `2..45`，MAGI-2 支持 `4..30`。
- **分辨率（`videoResolution`）**：`480P` / `720P` / `1080P`（MAGI-2 固定输出 `1080p`）。
- **画幅比例（`videoRatio`）**：`16:9`、`9:16`、`1:1`、`4:3`、`3:4`、`21:9`；HappyWan 额外支持 `adaptive` 自适应。
- **生成音频（`videoAudio`）**：默认开启，生成有声视频。

### HappyWan 专属参数（阿里云百炼 DashScope）
- **Workspace ID 与区域**：在服务商设置中填写百炼 Workspace ID 与区域（默认 `cn-beijing`，亦支持新加坡 / 香港 / 东京 / 法兰克福 / 弗吉尼亚）。
- **本地素材直传**：本地图像自动编码传输；本地视频 / 音频自动通过 DashScope `/api/v1/uploads` 获取 OSS `getPolicy` 凭证直传，并自动附带 `X-DashScope-OssResourceResolve: enable` 请求头。
- **参考任务类型（`videoTaskType`）**：`auto` / `reference` / `edit` / `extend`。
- **镜头分镜类型（`videoShotType`）**：默认不传，或显式选 `single` / `multi`。
- **输出封装格式（`videoOutputFormat`）**：`mp4` / `mov`。
- **返回尾帧图（`videoReturnLastFrame`）**：开启后服务端返回 `last_frame_url`，节点自动下载并从端口 1 输出。
- **AI 水印（`videoWatermark`）** 与 **反向提示词（`negativePrompt`）**。
- 注：引擎会自动剔除 HappyWan 不接受的 `seed` / `prompt_extend` 字段。

### MAGI-2 专属参数（Sand.ai）
- **双端点自动路由**：多参考 / 文生视频走原生 `/v2/generations`；首尾帧模式自动路由至 Ark 兼容 `/compatible/ark/api/v3/contents/generations/tasks`（`asset://` 引用）。
- **本地素材自动上传**：本地图像、视频、音频文件自动通过 `/v1/assets` 上传换取 `assetId`。
- **提示词增强（`videoEnhancePrompt`）**（原生 V2 模式生效）与 **随机种子（`videoSeed`）**。
- 注：引擎不会向 MAGI-2 发送 `watermark` 字段。

### 自定义视频 API
- 支持在服务商设置中配置提交路径（如 `/v1/videos/generations`）、轮询路径模板（如 `/v1/tasks/{task_id}`）、自定义请求头 JSON，以及在节点上配置 **附加 JSON 参数（`videoExtraParams`）**；支持同步直出视频地址与异步任务轮询两种响应形态。
