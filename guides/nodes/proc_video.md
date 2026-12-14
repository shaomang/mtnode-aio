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

### HappyWan 专属参数（DashScope 原生接口）
- **接口地址（服务通道）**：不用手填。服务商设置里的「服务通道」二选一即可 —— **按量付费**（`maas.qianwenaiapi.com`）或 **Token Plan**（`token-plan.maas.qianwenaiapi.com`），两者是同一个原生视频接口的两种计费通道，协议完全一样；另留 **阿里云百炼 · 公网** 给直接用阿里云官方 Key 的账号，**自定义地址** 留给自建代理 / 网关。
  - **不要**填 OpenAI 兼容入口 `/compatible-mode/v1`：那条前缀只代理模型类接口、不代理 `services/aigc/*`，建单会回一个**空响应体的 404**（不是鉴权 / 额度 / 模型名的问题）。应用会把粘错的地址当场归一，但仍建议直接选通道。
  - 区域（默认 `cn-beijing`）与业务空间只在走「业务空间专属域名」时才需要；两者都不填也完全可用。
- **本地素材直传**：本地图像自动编码传输；本地视频 / 音频自动通过 DashScope `/api/v1/uploads` 获取 OSS `getPolicy` 凭证直传，并自动附带 `X-DashScope-OssResourceResolve: enable` 请求头。
- **参考任务类型（`videoTaskType`）**：`auto` / `reference` / `edit` / `extend`。
- **镜头分镜类型（`videoShotType`）**：默认不传，或显式选 `single` / `multi`。
- **输出封装格式（`videoOutputFormat`）**：`mp4` / `mov`。
- **返回尾帧图（`videoReturnLastFrame`）**：开启后服务端返回 `last_frame_url`，节点自动下载并从端口 1 输出。
- **AI 水印（`videoWatermark`）** 与 **反向提示词（`negativePrompt`）**。
- 注：引擎会自动剔除 HappyWan 不接受的 `seed` / `prompt_extend` 字段。
- **断点续联**：应用意外退出后，节点设置窗里的「断点续联…」会按账号列出最近 24 小时的云端任务（`GET /api/v1/tasks/`，注：该接口的路径**必须带尾斜杠**，少了会回 `400 InvalidParameter url error`），挑一条即可带着 `task_id` 接着轮询并取回成片 —— 不重新提交、不重传素材、不重复计费。也可以直接粘贴 `task_id`，或点节点上记着的「上次记录的任务」一键接回。

### MAGI-2 专属参数（Sand.ai）
- **双端点自动路由**：多参考 / 文生视频走原生 `/v2/generations`；首尾帧模式自动路由至 Ark 兼容 `/compatible/ark/api/v3/contents/generations/tasks`（`asset://` 引用）。
- **本地素材自动上传**：本地图像、视频、音频文件自动通过 `/v1/assets` 上传换取 `assetId`。
- **提示词增强（`videoEnhancePrompt`）**（原生 V2 模式生效）与 **随机种子（`videoSeed`）**。
- 注：引擎不会向 MAGI-2 发送 `watermark` 字段。

### 自定义视频 API
- 支持在服务商设置中配置提交路径（如 `/v1/videos/generations`）、轮询路径模板（如 `/v1/tasks/{task_id}`）、自定义请求头 JSON，以及在节点上配置 **附加 JSON 参数（`videoExtraParams`）**；支持同步直出视频地址与异步任务轮询两种响应形态。
