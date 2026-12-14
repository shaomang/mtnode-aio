# Krea 2（`krea2_gen`）本地图像生成节点指南

Krea 2 是一款以**高审美表现力与极强风格可控性**见长的 12.9B DiT 本机图像生成模型，深度集成「四档原生工作流 + 多 LoRA 组合堆叠 + 风格预设 + 算力共享直连」能力。

---

## 一、画布端口约定

| 侧 | 端口 | 语义 | 说明 |
|---|---|---|---|
| **输入** | 端口 0 | 提示词 | 接文本输出；支持 `@ 引用` 与全局变量；不接线时使用节点内置提示词 |
| **输入** | 端口 1 | 参考图 | 可接 **1～3 张图像**；接图后自动启用 **Style Reference** 风格与角色特征引导 |
| **输入** | 端口 2 | 控制输入 | 上游控制脉冲击中时触发本次生图 |
| **输出** | 端口 0 | 图像 | 生成结果 `{ kind: "image", path }`，直接连到图像保存 / 预览 / 质检 |
| **输出** | 端口 1 | 控制输出 | 生图完成后触发下游控制目标 |

> [!TIP]
> 若在「⚙ 设置」中切换到自定义 ComfyUI 工作流，端子布局会动态映射该工作流声明的输入与输出端口。

---

## 二、四档内置原生工作流（零自定义节点）

| 模式 | `workflowMode` | 核心特征 | 适用场景 |
|---|---|---|---|
| **Turbo 快出** | `turbo`（默认） | 8 步、CFG 1.0、`euler` + `simple` | 快速构图试错、日常出图（1024² 数秒级） |
| **二阶段 Hires 高清精修** | `hires` | Pass 1 构图 → `ImageScale(lanczos)` 放大（默认 1.5×）→ Pass 2 低去噪精修（默认 denoise 0.42、6 步） | 细化发丝、金属铠甲、皮肤纹理、光影粒子等电影级 CG 成图 |
| **RAW 无蒸馏精绘** | `raw` | 40 步、CFG 3.8、支持真实正面/负面引导（需 `krea2_raw_int8_convrot.safetensors`） | 追求无蒸馏细节上限与精确负面词排除 |
| **Style Reference 参考引导** | `style_ref` | 挂载 `krea2_style_reference.safetensors` + `TextEncodeQwenImageEditPlus` + `ModelSamplingFlux` | 复刻参考图画风、同角色换机位/特写续拍 |

同时支持开启「**内置提示词扩写（Qwen3-VL TextGenerateV2）**」，由本地已装载的 Qwen3-VL 编码器自动润色细节描述。

---

## 三、风格预设与多 LoRA 组合机制

### 1. 节点内置「一站式选配区」（⚙ 设置窗顶部）

1. **9 套官方/社区高质量风格预设**：一键同步设置出图模式、二阶段 Hires 参数、底模精度与配套 LoRA 堆叠：
   - **二次元电影光影精绘（推荐 · 对标近景特写 CG）**：二阶段 Hires + `luminous-anime-film-comfy` (0.85) + `krea2_realism_lora` (0.35)
   - **暗黑史诗幻想 CG**：二阶段 Hires + `misty-anime-cinematic-comfy` + `Krea2_AnimeColor_NeonCrystalArt`
   - **赛博霓虹二次元**：`neon-retro-anime-comfy` + `krea2_realism_lora`
   - **角色/画风一致性参考**：Style Reference + `krea2_identity_edit_v2_r64`
   - **电影写实摄影** / **官方暗黑水墨** / **官方紫调复古动漫** / **RAW 无蒸馏精绘**
   - **库B · 极光梦幻电影感**（同步收录为内置工作流 `builtin:aurora_dream_cinema`）：6 组多 LoRA 叠加（总权重 2.80）：`krea2_auroraNostalgia-AURORAL-1.1` (0.45) + `Krea_2_zidiusArt_Melancholy` (0.40) + `cinematic_movie_still_krea2` (0.50) + `krea2-Cc-MJ-影视柔光` (0.45) + `krea2_Afterlight(0.2-1.2)_v1` (0.40) + `TJFilmStyleKrea2_V2` (0.60)
2. **多 LoRA 组合堆叠（最多 8 个）**：
   - 每个槽位可独立开关、滑杆调强度（`-2.0` ～ `2.0`）、选择是否**自动注入触发词**（自动去重拼入最终提示词）；
   - 选到尚未下载的目录 LoRA 时，行内直接提供「**下载**」按钮或「**下载预设缺失 LoRA**」。

### 2. 控制台「LoRA 库」标签页

点击节点头 `▤` 按钮或插件卡「控制台」进入统一 ComfyUI 控制台「**LoRA 库**」页：

- 查看预置 **25 款已验证 LoRA**（11 款 `Comfy-Org/Krea-2` 官方模型 + 14 款社区高审美 CG/质感/电影光影/一致性 LoRA）；
- 分类筛选、搜索、实时查看下载进度（优先国内镜像链 ModelScope → `hf-mirror.com`）；
- 支持**从本地导入 `.safetensors`**、**自定义 URL 下载**，以及编辑任意 LoRA 的显示名称、默认强度、触发词与说明。

---

## 四、算力共享（点亮节点头 `☁` 按钮）

- 点亮节点右上角的「**云**」图标，执行时自动通过加密通道委托高显存算力提供方推理，不占用本机显存；
- 下单与市场匹配会自动携带本节点启用的 **`requiredLoras` 与 `:raw:` SKU 需求**，云端调度器仅匹配已安装全部所需 LoRA（含 RAW 权重时匹配已装 RAW 底模）的在线节点，并在节点设置里用 `[云]` 标记云端在线 LoRA。
