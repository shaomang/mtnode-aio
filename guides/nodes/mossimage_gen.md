# MOSS Image（`mossimage_gen`）本地图像生成节点指南

MOSS Image 是一款兼具**高审美写实/动漫表现力、超长提示词遵循、多图指令修图与中英双语高清排版**的 5B 单流 DiT + Qwen3.5-9B 本机图像生成模型，深度集成「四档原生工作流 + Temporal Score Rescaling (TSR) + 多 LoRA 组合堆叠 + 7 套风格预设 + 算力共享直连」能力。

---

## 一、画布端口约定

| 侧 | 端口 | 语义 | 说明 |
|---|---|---|---|
| **输入** | 端口 0 | 提示词 | 接文本输出；支持 `@ 引用` 与全局变量；支持多段长描述与双引号内的中/英文排版文字 |
| **输入** | 端口 1 | 参考图 | 可接 **1～3 张图像**；接图后自动启用 **Edit Rank-64** 多图指令编辑与角色参考 |
| **输入** | 端口 2 | 控制输入 | 上游控制脉冲击中时触发本次生图 |
| **输出** | 端口 0 | 图像 | 生成结果 `{ kind: "image", path }`，直接连到图像保存 / 预览 / 质检 |
| **输出** | 端口 1 | 控制输出 | 生图完成后触发下游控制目标 |

> [!TIP]
> 若在「⚙ 设置」中切换到自定义 ComfyUI 工作流，端子布局会动态映射该工作流声明的输入与输出端口。

---

## 二、四档内置原生工作流（零自定义节点）

| 模式 | `workflowMode` | 核心特征 | 适用场景 |
|---|---|---|---|
| **SFT 快出** | `sft`（默认） | 25 步、CFG 2.5、`SkipLayerGuidanceDiTSimple("", "22")` + `er_sde / simple` | 日常高频文生图、中英长段提示词与大字排版 |
| **二阶段 Hires+TSR 高清精修** | `hires` | Pass 1 构图 → `ImageScale(lanczos)` 放大（默认 1.5×）→ `TemporalScoreRescaling(0.95, 1.0)` → Pass 2 精修（默认 denoise 0.38、12 步） | 电影海报、二次元 CG 特写、商业产品精修与发丝光影强化 |
| **Pro-TSR 电影光影排版** | `pro_tsr` | `SkipLayerGuidanceDiTSimple` + `ModelSamplingAuraFlow(5.0)` + `TemporalScoreRescaling(0.95)` + `SamplerER_SDE` + `SamplerCustom`（30 步、CFG 3.0） | 社区高质量写实光影、海报排印与复杂构图还原 |
| **Edit Rank-64 多图修图** | `edit` | 自动挂载 `moss_image_edit_lora_rank_64_bf16.safetensors` + `TextEncodeMOSSImageEdit(Moss-Image-Edit)` + `er_sde/simple` | 换装、改材质/风格、多图主体融合与自然语言修图 |

同时支持开启「**内置提示词扩写（Qwen3.5 TextGenerateV2）**」，由本地已装载的 Qwen3.5-9B 编码器自动润色细节描述（保留引号内中英文文本 verbatim）。

---

## 三、风格预设与多 LoRA 组合机制

### 1. 节点内置「一站式选配区」（⚙ 设置窗顶部）

1. **7 套官方/社区高质量风格预设**：一键同步设置出图模式、二阶段 Hires/TSR 参数、底模精度与配套 LoRA 堆叠：
   - **电影海报 & 双语排版精绘（推荐 · TSR 细节增强）**：Pro-TSR + 提示词智能扩写
   - **二次元精绘 · Hires 二阶段特写 CG**：`hires` + `MOSS-Image-Anime-LoRA-ComfyUI`
   - **电影感人像精拍（Beauty + Hires TSR）**：`hires` + `MOSS-Image-Beauty-LoRA-ComfyUI`
   - **3D Q 版潮玩盲盒**：`MOSS-Image-3DChibi-LoRA-ComfyUI`
   - **3D 粘土定格材质** / **水彩水墨氛围（Base 精调）** / **Base 底座高自由度精绘（30 步 Pro-TSR）**
2. **多 LoRA 组合堆叠（最多 5 个）**：
   - 每个槽位可独立开关、滑杆调强度（`-2.0` ～ `2.0`）、选择是否**自动注入触发词**（自动去重拼入最终提示词）；
   - 选到尚未下载的目录 LoRA 时，行内直接提供「**下载**」按钮或「**下载预设缺失 LoRA**」。

### 2. 控制台「LoRA 库」标签页

点击节点头 `▤` 按钮或插件卡「控制台」进入统一 ComfyUI 控制台「**LoRA 库**」页：

- 查看预置 **10 款已验证 LoRA**（`Comfy-Org/MOSS-Image` 与 HuggingFace 社区官方微调 LoRA：Anime、Beauty、3DChibi、3DClay、WatercolorInk、Edit r64 等）；
- 分类筛选、搜索、实时查看下载进度（优先国内镜像链 ModelScope → `hf-mirror.com`）；
- 支持**从本地导入 `.safetensors`**、**自定义 URL 下载**，以及编辑任意 LoRA 的显示名称、默认强度、触发词与说明。

---

## 四、算力共享（点亮节点头 `☁` 按钮）

- 点亮节点右上角的「**云**」图标，执行时自动通过加密通道委托高显存算力提供方推理，不占用本机显存；
- 下单与市场匹配会自动携带本节点启用的 **`requiredLoras` 与 `:edit:` SKU 需求**，云端调度器仅匹配已安装全部所需 LoRA（含 Edit r64 适配器）的在线节点，并在节点设置里用 `[云]` 标记云端在线 LoRA。
