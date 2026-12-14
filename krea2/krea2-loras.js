"use strict";
/**
 * Krea 2 LoRA 目录、一键风格预设与安全校验工具（纯 Node · 零 Electron 依赖）。
 *
 * 覆盖：
 *   1. 官方 11 款（2 款功能适配器 + 9 款官方风格 LoRA，Comfy-Org/Krea-2 仓库）
 *   2. 社区精选（Anime Cinematic / 暗黑幻想 / 霓虹赛博 / 写实光影 / 角色一致性编辑，已校验 HF 镜像文件）
 *   3. 8 套一键风格预设（联动工作流模式 + 二阶段 Hires + 多 LoRA 堆叠 + 自动触发词）
 *   4. 纯函数安全校验（防路径穿越）、触发词去重拼装、本地 loras/ 扫描与元数据合并
 */

const fs = require("fs");
const path = require("path");

const MAX_LORAS = 8;

const CURATED_LORAS = Object.freeze([
  /* ── 官方功能适配器 ── */
  {
    id: "krea2_style_reference",
    filename: "krea2_style_reference.safetensors",
    name: "Krea2 风格/角色参考适配器",
    category: "functional",
    role: "style_reference",
    repo: "Comfy-Org/Krea-2",
    msRepo: "Comfy-Org/Krea-2",
    relPath: "loras/krea2_style_reference.safetensors",
    sizeMb: 457,
    triggerWords: "",
    defaultStrength: 1.0,
    tags: ["style", "reference", "official"],
    description: "官方风格/主体参考 LoRA（ostris），开启参考图风格引导工作流时自动挂载。",
  },
  {
    id: "krea2_turbo_lora_rank_64_bf16",
    filename: "krea2_turbo_lora_rank_64_bf16.safetensors",
    name: "Krea2 Turbo 8步加速 LoRA (r64)",
    category: "functional",
    role: "turbo_distill",
    repo: "Comfy-Org/Krea-2",
    msRepo: "Comfy-Org/Krea-2",
    relPath: "loras/krea2_turbo_lora_rank_64_bf16.safetensors",
    sizeMb: 469,
    triggerWords: "",
    defaultStrength: 1.0,
    tags: ["turbo", "speed", "official"],
    description: "官方 Turbo Rank-64 蒸馏 LoRA，可叠加在 RAW 底模上做加速测试。",
  },

  /* ── 官方 9 款风格 LoRA ── */
  {
    id: "krea2_retroanime",
    filename: "krea2_retroanime.safetensors",
    name: "复古动漫 (Retro Anime)",
    category: "official",
    role: "style",
    repo: "Comfy-Org/Krea-2",
    msRepo: "Comfy-Org/Krea-2",
    relPath: "loras/krea2_retroanime.safetensors",
    sizeMb: 469,
    triggerWords: "purple retro anime style",
    defaultStrength: 1.0,
    tags: ["anime", "retro", "official"],
    description: "官方 90 年代紫调复古赛璐璐动画风格。",
  },
  {
    id: "krea2_darkbrush",
    filename: "krea2_darkbrush.safetensors",
    name: "暗黑水墨笔触 (Dark Brush)",
    category: "official",
    role: "style",
    repo: "Comfy-Org/Krea-2",
    msRepo: "Comfy-Org/Krea-2",
    relPath: "loras/krea2_darkbrush.safetensors",
    sizeMb: 469,
    triggerWords: "monochrome ink wash style",
    defaultStrength: 1.0,
    tags: ["ink", "dark", "official"],
    description: "官方高对比单色水墨与粗犷笔触插画风格。",
  },
  {
    id: "krea2_dotmatrix",
    filename: "krea2_dotmatrix.safetensors",
    name: "点阵版画 (Dot Matrix)",
    category: "official",
    role: "style",
    repo: "Comfy-Org/Krea-2",
    msRepo: "Comfy-Org/Krea-2",
    relPath: "loras/krea2_dotmatrix.safetensors",
    sizeMb: 469,
    triggerWords: "monochrome stippling style",
    defaultStrength: 1.0,
    tags: ["stippling", "print", "official"],
    description: "官方黑白点画与网点版画纹理风格。",
  },
  {
    id: "krea2_kidsdrawing",
    filename: "krea2_kidsdrawing.safetensors",
    name: "童趣手绘涂鸦 (Kids Drawing)",
    category: "official",
    role: "style",
    repo: "Comfy-Org/Krea-2",
    msRepo: "Comfy-Org/Krea-2",
    relPath: "loras/krea2_kidsdrawing.safetensors",
    sizeMb: 469,
    triggerWords: "naive expressive sketch style",
    defaultStrength: 1.0,
    tags: ["sketch", "playful", "official"],
    description: "官方天真手绘与表现主义蜡笔素描风格。",
  },
  {
    id: "krea2_neondrip",
    filename: "krea2_neondrip.safetensors",
    name: "霓虹滴彩抽象 (Neon Drip)",
    category: "official",
    role: "style",
    repo: "Comfy-Org/Krea-2",
    msRepo: "Comfy-Org/Krea-2",
    relPath: "loras/krea2_neondrip.safetensors",
    sizeMb: 469,
    triggerWords: "textured abstract style",
    defaultStrength: 1.0,
    tags: ["neon", "abstract", "official"],
    description: "官方高饱和霓虹肌理与流体滴彩风格。",
  },
  {
    id: "krea2_rainywindow",
    filename: "krea2_rainywindow.safetensors",
    name: "雨窗微光 (Rainy Window)",
    category: "official",
    role: "style",
    repo: "Comfy-Org/Krea-2",
    msRepo: "Comfy-Org/Krea-2",
    relPath: "loras/krea2_rainywindow.safetensors",
    sizeMb: 469,
    triggerWords: "rainy window style",
    defaultStrength: 1.0,
    tags: ["atmosphere", "rain", "official"],
    description: "官方雨夜玻璃水珠折射与朦胧光影氛围。",
  },
  {
    id: "krea2_softwatercolor",
    filename: "krea2_softwatercolor.safetensors",
    name: "柔和装饰水彩 (Soft Watercolor)",
    category: "official",
    role: "style",
    repo: "Comfy-Org/Krea-2",
    msRepo: "Comfy-Org/Krea-2",
    relPath: "loras/krea2_softwatercolor.safetensors",
    sizeMb: 469,
    triggerWords: "art deco watercolor style",
    defaultStrength: 1.0,
    tags: ["watercolor", "soft", "official"],
    description: "官方装饰艺术水彩晕染质感。",
  },
  {
    id: "krea2_sunsetblur",
    filename: "krea2_sunsetblur.safetensors",
    name: "日落柔焦动感 (Sunset Blur)",
    category: "official",
    role: "style",
    repo: "Comfy-Org/Krea-2",
    msRepo: "Comfy-Org/Krea-2",
    relPath: "loras/krea2_sunsetblur.safetensors",
    sizeMb: 469,
    triggerWords: "ethereal motion blur style",
    defaultStrength: 1.0,
    tags: ["cinematic", "blur", "official"],
    description: "官方梦幻动态模糊与黄昏逆光氛围。",
  },
  {
    id: "krea2_vintagetarot",
    filename: "krea2_vintagetarot.safetensors",
    name: "复古塔罗版画 (Vintage Tarot)",
    category: "official",
    role: "style",
    repo: "Comfy-Org/Krea-2",
    msRepo: "Comfy-Org/Krea-2",
    relPath: "loras/krea2_vintagetarot.safetensors",
    sizeMb: 469,
    triggerWords: "vintage tarot style",
    defaultStrength: 1.0,
    tags: ["tarot", "vintage", "official"],
    description: "官方中世纪木刻塔罗牌装饰画风。",
  },

  /* ── 社区精选二次元 / 电影光影 / 写实 / 编辑 LoRA ── */
  {
    id: "luminous_anime_film",
    filename: "luminous-anime-film-comfy.safetensors",
    name: "光影电影感二次元 (Luminous Anime Film)",
    category: "anime",
    role: "style",
    repo: "ilkerzgi/krea-2-luminous-anime-film-lora",
    msRepo: "",
    relPath: "luminous-anime-film-comfy.safetensors",
    sizeMb: 235,
    triggerWords: "luminous anime film style",
    defaultStrength: 0.85,
    tags: ["anime", "cinematic", "lighting"],
    description: "社区高赞剧场版光影 LoRA：强逆光轮廓、发丝透光、细腻皮肤高光与胶片景深。",
  },
  {
    id: "misty_anime_cinematic",
    filename: "misty-anime-cinematic-comfy.safetensors",
    name: "迷雾史诗幻想二次元 (Misty Anime Cinematic)",
    category: "anime",
    role: "style",
    repo: "ilkerzgi/krea-2-misty-anime-cinematic-lora",
    msRepo: "",
    relPath: "misty-anime-cinematic-comfy.safetensors",
    sizeMb: 235,
    triggerWords: "misty anime cinematic style",
    defaultStrength: 0.8,
    tags: ["anime", "cinematic", "fantasy"],
    description: "社区史诗厚涂幻想风 LoRA：大气雾效、粒子电光、宏大景深与厚重甲胄质感。",
  },
  {
    id: "neon_retro_anime",
    filename: "neon-retro-anime-comfy.safetensors",
    name: "霓虹赛博二次元 (Neon Retro Anime)",
    category: "anime",
    role: "style",
    repo: "ilkerzgi/krea-2-neon-retro-anime-lora",
    msRepo: "",
    relPath: "neon-retro-anime-comfy.safetensors",
    sizeMb: 469,
    triggerWords: "neon retro anime style",
    defaultStrength: 0.8,
    tags: ["anime", "cyberpunk"],
    description: "霓虹冷暖撞色夜景、赛博机械涂装与高反差阴影。",
  },
  {
    id: "anime_neon_crystal_art",
    filename: "Krea2_AnimeColor_NeonCrystalArt.safetensors",
    name: "晶彩高精二次元插画 (NeonCrystalArt)",
    category: "anime",
    role: "style",
    repo: "WarmBloodAban/Krea2-Anime-Style-Collection",
    msRepo: "",
    relPath: "Krea2_AnimeColor_NeonCrystalArt.safetensors",
    sizeMb: 235,
    triggerWords: "",
    defaultStrength: 0.8,
    tags: ["anime", "illustration", "detail"],
    description: "现代日系精绘插画风，强化瞳孔高光、服饰细节与通透色彩层次。",
  },
  {
    id: "anime_iwano_watercolor",
    filename: "Krea2_WaterColor_Iwano_Esthetic_c1-st10000.safetensors",
    name: "唯美水彩厚涂 (Iwano Esthetic)",
    category: "anime",
    role: "style",
    repo: "WarmBloodAban/Krea2-Anime-Style-Collection",
    msRepo: "",
    relPath: "Krea2_WaterColor_Iwano_Esthetic_c1-st10000.safetensors",
    sizeMb: 235,
    triggerWords: "",
    defaultStrength: 0.75,
    tags: ["anime", "painterly"],
    description: "清透手绘水彩笔触与柔和皮肤过渡。",
  },
  {
    id: "krea2_realism",
    filename: "krea2_realism_lora.safetensors",
    name: "电影级写实光影增强 (Realism LoRA)",
    category: "realism",
    role: "enhancer",
    repo: "gokaygokay/Krea-2-Realism-LoRA",
    msRepo: "",
    relPath: "krea2_realism_lora.safetensors",
    sizeMb: 469,
    triggerWords: "",
    defaultStrength: 0.75,
    tags: ["realism", "lighting", "texture"],
    description: "增强物理材质、皮肤毛孔/金属锈蚀微纹理与真实摄影光学散景（与二次元 LoRA 叠用可出半厚涂 CG 质感）。",
  },
  {
    id: "krea2_identity_edit_v2",
    filename: "krea2_identity_edit_v2_r64.safetensors",
    name: "角色身份一致性编辑 (Identity Edit V2)",
    category: "edit",
    role: "identity_edit",
    repo: "conradlocke/krea2-identity-edit",
    msRepo: "",
    relPath: "krea2_identity_edit_v2_r64.safetensors",
    sizeMb: 457,
    triggerWords: "",
    defaultStrength: 1.0,
    tags: ["character", "consistency"],
    description: "在保留参考图人物五官、发型、配饰不变的前提下换姿势、换镜头或换场景。",
  },
  {
    id: "krea2_general_edit_v2",
    filename: "krea2_general_edit_v2_r64.safetensors",
    name: "通用指令图像编辑 (General Edit V2)",
    category: "edit",
    role: "general_edit",
    repo: "conradlocke/krea2-identity-edit",
    msRepo: "",
    relPath: "krea2_general_edit_v2_r64.safetensors",
    sizeMb: 457,
    triggerWords: "",
    defaultStrength: 1.0,
    tags: ["edit", "consistency"],
    description: "通用语义局部修改与背景/光照替换 LoRA。",
  },
  {
    id: "krea2_aurora_nostalgia_1_1",
    filename: "krea2_auroraNostalgia-AURORAL-1.1.safetensors",
    name: "极光旧梦 (AURORAL Nostalgia v1.1)",
    category: "realism",
    role: "style",
    repo: "",
    msRepo: "",
    relPath: "",
    directUrl: "https://civitai.com/api/download/models/3428650?fileId=3324130",
    sizeMb: 872,
    triggerWords: "",
    defaultStrength: 0.45,
    tags: ["aurora", "cinematic", "nostalgia", "lighting"],
    description: "极光旧梦半写实厚涂光影 LoRA：冷调暮色与暖调肤色交织，通透发丝逆光与柔和胶片颗粒。",
  },
  {
    id: "krea2_zidius_melancholy",
    filename: "Krea_2_zidiusArt_Melancholy.safetensors",
    name: "沉郁电影艺术 (zidiusArt Melancholy)",
    category: "realism",
    role: "style",
    repo: "LupusNyx/TestKrea",
    msRepo: "",
    relPath: "Krea_2_Melancholy_zidiusArt_v2.safetensors",
    sizeMb: 218,
    triggerWords: "zidiusArt",
    defaultStrength: 0.4,
    tags: ["melancholy", "cinematic", "moody", "realism"],
    description: "zidiusArt 忧郁沉静电影写实风格 LoRA（公开 v2 镜像源）：克制情绪色调、柔和控光与浅景深虚化。",
  },
  {
    id: "cinematic_movie_still_krea2",
    filename: "cinematic_movie_still_krea2.safetensors",
    name: "电影剧照质感 (Cinematic Movie Still)",
    category: "realism",
    role: "style",
    repo: "LupusNyx/TestKrea",
    msRepo: "",
    relPath: "cinematic_movie_still_krea2.safetensors",
    fallbackRepos: [{ repo: "Kutches/Kr3a", relPath: "cinematic_movie_still_krea2.safetensors" }],
    sizeMb: 218,
    triggerWords: "cinematic movie still",
    defaultStrength: 0.5,
    tags: ["cinematic", "movie", "still", "anamorphic"],
    description: "宽银幕电影剧照风格 LoRA：变形镜头光晕、浅景深叙事构图与 35mm 电影胶片调色。",
  },
  {
    id: "krea2_cc_mj_softlight",
    filename: "krea2-Cc-MJ-影视柔光.safetensors",
    name: "Cc-MJ 影视柔光",
    category: "realism",
    role: "style",
    repo: "RunningHubAI/rh-krea2-cc-mj-lora",
    msRepo: "",
    relPath: "krea2-Cc-MJ-影视柔光.safetensors",
    sizeMb: 228,
    triggerWords: "",
    defaultStrength: 0.45,
    tags: ["softlight", "mj", "cinematic", "portrait"],
    description: "Midjourney 质感影视柔光滤镜 LoRA：细腻皮肤光影过渡、梦幻柔焦与史诗场景氛围。",
  },
  {
    id: "krea2_afterlight_v1",
    filename: "krea2_Afterlight(0.2-1.2)_v1.safetensors",
    name: "余晖柔雾 (Afterlight v1)",
    category: "realism",
    role: "style",
    repo: "",
    msRepo: "",
    relPath: "",
    directUrl: "https://civitai.com/api/download/models/3126819?fileId=3007282",
    sizeMb: 109,
    triggerWords: "",
    defaultStrength: 0.4,
    tags: ["afterlight", "golden", "haze", "bokeh"],
    description: "Afterlight 黄金时刻余晖与自然光晕 LoRA：温暖逆光、奶油焦外散景与怀旧电影纵深。",
  },
  {
    id: "tj_film_style_krea2_v2",
    filename: "TJFilmStyleKrea2_V2.safetensors",
    name: "TJ 胶片电影风 V2 (TJFilmStyle V2)",
    category: "realism",
    role: "style",
    repo: "Ineedaname/TJFilmStyleKrea2_v2.safetensors",
    msRepo: "",
    relPath: "TJFilmStyleKrea2_V2.safetensors",
    sizeMb: 228,
    triggerWords: "vifilm",
    defaultStrength: 0.6,
    tags: ["film", "grain", "cinema", "mj"],
    description: "TJFilm V2 胶片质感 LoRA：抑制数码味、强化真实胶片颗粒与戏剧化高动态光影。",
  },
]);

const STYLE_PRESETS = Object.freeze([
  {
    id: "anime_cinematic_cg",
    label: "二次元电影光影精绘（推荐 · 对标近景特写 CG）",
    desc: "二阶段 Hires + Luminous Anime Film + Realism 微叠加，强逆光发丝与细腻材质纹理",
    workflowMode: "hires",
    precision: "turbo_int8",
    hiresScale: 1.5,
    hiresDenoise: 0.42,
    hiresSteps: 6,
    steps: 8,
    cfg: 1.0,
    promptEnhance: false,
    loras: [
      { name: "luminous-anime-film-comfy.safetensors", strength: 0.85, autoTrigger: true },
      { name: "krea2_realism_lora.safetensors", strength: 0.35, autoTrigger: false },
    ],
    promptHint: "dramatic golden rim lighting, detailed hair strands, sharp depth of field, cinematic anime CG",
  },
  {
    id: "epic_dark_fantasy",
    label: "暗黑史诗幻想 CG（对标战场/光剑厚涂大场景）",
    desc: "二阶段 Hires + Misty Anime Cinematic + NeonCrystalArt，强化粒子闪电与厚涂铠甲光效",
    workflowMode: "hires",
    precision: "turbo_int8",
    hiresScale: 1.5,
    hiresDenoise: 0.45,
    hiresSteps: 6,
    steps: 8,
    cfg: 1.0,
    promptEnhance: false,
    loras: [
      { name: "misty-anime-cinematic-comfy.safetensors", strength: 0.85, autoTrigger: true },
      { name: "Krea2_AnimeColor_NeonCrystalArt.safetensors", strength: 0.45, autoTrigger: false },
    ],
    promptHint: "dark fantasy battlefield, glowing energy particles, volumetric smoke, dramatic chiaroscuro lighting",
  },
  {
    id: "cyber_neon_anime",
    label: "赛博霓虹二次元",
    desc: "Neon Retro Anime + Realism 纹理增强，冷暖双色霓虹反射",
    workflowMode: "hires",
    precision: "turbo_int8",
    hiresScale: 1.4,
    hiresDenoise: 0.4,
    hiresSteps: 6,
    steps: 8,
    cfg: 1.0,
    promptEnhance: false,
    loras: [
      { name: "neon-retro-anime-comfy.safetensors", strength: 0.8, autoTrigger: true },
      { name: "krea2_realism_lora.safetensors", strength: 0.3, autoTrigger: false },
    ],
    promptHint: "cyberpunk neon highlights, weathered metallic surface, moody shadows, crisp anime illustration",
  },
  {
    id: "character_consistency",
    label: "角色/画风一致性参考（连参考图）",
    desc: "Style Reference 引导 + Identity Edit V2，适合同角色换视角/特写续拍",
    workflowMode: "style_ref",
    precision: "turbo_int8",
    hiresScale: 1.5,
    hiresDenoise: 0.4,
    hiresSteps: 6,
    steps: 8,
    cfg: 1.0,
    promptEnhance: false,
    loras: [
      { name: "krea2_identity_edit_v2_r64.safetensors", strength: 0.9, autoTrigger: false },
    ],
    promptHint: "keep exact character appearance, clothing details and color palette from reference image",
  },
  {
    id: "photoreal_cinema",
    label: "电影写实摄影",
    desc: "二阶段 Hires + Krea2 Realism LoRA，增强光学散景、肤质与真实微纹理",
    workflowMode: "hires",
    precision: "turbo_int8",
    hiresScale: 1.5,
    hiresDenoise: 0.42,
    hiresSteps: 6,
    steps: 8,
    cfg: 1.0,
    promptEnhance: false,
    loras: [
      { name: "krea2_realism_lora.safetensors", strength: 0.75, autoTrigger: false },
    ],
    promptHint: "35mm cinema lens, natural film grain, subtle lens flare, realistic skin and fabric texture",
  },
  {
    id: "ink_wash_darkbrush",
    label: "官方暗黑水墨 (Dark Brush)",
    desc: "Turbo 快出 + 官方 krea2_darkbrush",
    workflowMode: "turbo",
    precision: "turbo_int8",
    hiresScale: 1.5,
    hiresDenoise: 0.42,
    hiresSteps: 6,
    steps: 8,
    cfg: 1.0,
    promptEnhance: false,
    loras: [
      { name: "krea2_darkbrush.safetensors", strength: 1.0, autoTrigger: true },
    ],
    promptHint: "",
  },
  {
    id: "retro_anime_official",
    label: "官方紫调复古动漫 (Retro Anime)",
    desc: "Turbo 快出 + 官方 krea2_retroanime",
    workflowMode: "turbo",
    precision: "turbo_int8",
    hiresScale: 1.5,
    hiresDenoise: 0.42,
    hiresSteps: 6,
    steps: 8,
    cfg: 1.0,
    promptEnhance: false,
    loras: [
      { name: "krea2_retroanime.safetensors", strength: 1.0, autoTrigger: true },
    ],
    promptHint: "",
  },
  {
    id: "raw_masterpiece",
    label: "RAW 无蒸馏精绘（40步高细节 · 需 RAW 权重）",
    desc: "使用 Krea 2 RAW 底座与真实负面词引导，叠加光影电影 LoRA 获取最高细节上限",
    workflowMode: "raw",
    precision: "raw_int8",
    hiresScale: 1.5,
    hiresDenoise: 0.42,
    hiresSteps: 6,
    steps: 40,
    cfg: 3.8,
    promptEnhance: false,
    loras: [
      { name: "luminous-anime-film-comfy.safetensors", strength: 0.8, autoTrigger: true },
    ],
    promptHint: "",
  },
  {
    id: "aurora_dream_cinema",
    label: "库B · 极光梦幻电影感",
    desc: "6 组多 LoRA 电影感极光梦幻预设（总权重 2.80）：AURORAL-1.1 (0.45) + zidiusArt Melancholy (0.40) + Cinematic Movie Still (0.50) + Cc-MJ 影视柔光 (0.45) + Afterlight (0.40) + TJFilm V2 (0.60)",
    workflowMode: "turbo",
    precision: "turbo_int8",
    hiresScale: 1.5,
    hiresDenoise: 0.42,
    hiresSteps: 6,
    steps: 8,
    cfg: 1.0,
    promptEnhance: false,
    loras: [
      { name: "krea2_auroraNostalgia-AURORAL-1.1.safetensors", strength: 0.45, autoTrigger: false },
      { name: "Krea_2_zidiusArt_Melancholy.safetensors", strength: 0.4, autoTrigger: false },
      { name: "cinematic_movie_still_krea2.safetensors", strength: 0.5, autoTrigger: false },
      { name: "krea2-Cc-MJ-影视柔光.safetensors", strength: 0.45, autoTrigger: false },
      { name: "krea2_Afterlight(0.2-1.2)_v1.safetensors", strength: 0.4, autoTrigger: false },
      { name: "TJFilmStyleKrea2_V2.safetensors", strength: 0.6, autoTrigger: false },
    ],
    promptHint: "cinematic movie still, aurora twilight lighting, translucent skin, golden rim light, dreamy soft haze, shallow depth of field, 35mm analog film grain",
  },
]);

function getCuratedByFilename(filename) {
  const f = String(filename || "").trim().toLowerCase();
  if (!f) return null;
  return CURATED_LORAS.find((x) => x.filename.toLowerCase() === f || x.id.toLowerCase() === f) || null;
}

function getCuratedById(idOrFilename) {
  return getCuratedByFilename(idOrFilename);
}

function getPresetById(id) {
  const k = String(id || "").trim();
  return STYLE_PRESETS.find((p) => p.id === k) || null;
}

/**
 * 校验 LoRA 文件名安全（只允许单段文件名，禁止任何路径穿越 / 盘符 / UNC / 子目录分隔符）。
 */
function isSafeLoraFilename(name) {
  const s = String(name || "").trim();
  if (!s || s.length > 180) return false;
  if (s.includes("..") || s.includes("/") || s.includes("\\") || s.includes(":")) return false;
  if (/^\./.test(s)) return false;
  return /\.safetensors$/i.test(s);
}

/**
 * 归一化 LoRA 列表：过滤非法名、限制最多 MAX_LORAS 个、裁剪强度至 [-2, 2]。
 */
function sanitizeLoraList(list, maxCount = MAX_LORAS) {
  const arr = Array.isArray(list) ? list : [];
  const cap = Math.max(1, Math.min(MAX_LORAS, Number(maxCount) || MAX_LORAS));
  const out = [];
  const seen = new Set();
  for (const item of arr) {
    if (!item || typeof item !== "object") continue;
    const rawName = String(item.name || item.filename || "").trim();
    if (!isSafeLoraFilename(rawName)) continue;
    const low = rawName.toLowerCase();
    if (seen.has(low)) continue;
    seen.add(low);
    const cur = getCuratedByFilename(rawName);
    const strengthNum = Number(item.strength);
    const strength = Number.isFinite(strengthNum)
      ? Math.round(Math.max(-2, Math.min(2, strengthNum)) * 100) / 100
      : cur
        ? cur.defaultStrength
        : 0.85;
    out.push({
      name: rawName,
      strength,
      enabled: item.enabled !== false,
      autoTrigger: item.autoTrigger !== false,
      triggerWords: String(item.triggerWords != null ? item.triggerWords : (cur && cur.triggerWords) || "").trim(),
    });
    if (out.length >= cap) break;
  }
  return out;
}

/**
 * 把启用且开启 autoTrigger 的 LoRA 触发词自动拼进提示词，按逗号/空白去重。
 */
function mergeTriggerWords(prompt, loras, catalogMetaMap) {
  const base = String(prompt || "").trim();
  const list = sanitizeLoraList(loras);
  const metaMap = catalogMetaMap && typeof catalogMetaMap === "object" ? catalogMetaMap : {};
  const baseLow = base.toLowerCase();
  const triggers = [];
  const seen = new Set();
  for (const item of list) {
    if (!item.enabled || !item.autoTrigger) continue;
    const cur = getCuratedByFilename(item.name);
    const extra = metaMap[item.name] || metaMap[item.name.toLowerCase()] || null;
    const rawTw = String(
      item.triggerWords ||
      (extra && extra.triggerWords) ||
      (cur && cur.triggerWords) ||
      "",
    ).trim();
    if (!rawTw) continue;
    const low = rawTw.toLowerCase();
    if (baseLow.includes(low) || seen.has(low)) continue;
    seen.add(low);
    triggers.push(rawTw);
  }
  if (!triggers.length) return base;
  return base ? triggers.join(", ") + ", " + base : triggers.join(", ");
}

/**
 * 扫描本地 ComfyUI/models/loras 目录下的 .safetensors 文件。
 */
function scanLocalLoras(lorasDir) {
  const dir = String(lorasDir || "").trim();
  if (!dir || !fs.existsSync(dir)) return [];
  const out = [];
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const ent of entries) {
    if (!ent || !ent.isFile()) continue;
    if (!isSafeLoraFilename(ent.name)) continue;
    const full = path.join(dir, ent.name);
    try {
      const st = fs.statSync(full);
      if (!st || st.size < 1024 * 1024) continue; // 小于 1MB 多为残缺文件
      out.push({
        filename: ent.name,
        path: full,
        sizeBytes: st.size,
        sizeMb: Math.round((st.size / (1024 * 1024)) * 10) / 10,
      });
    } catch {}
  }
  return out.sort((a, b) => a.filename.localeCompare(b.filename));
}

/**
 * 合并官方/社区精选目录、本地已装文件与用户自定义元数据，供控制台 LoRA 库与画布节点下拉消费。
 */
function mergeLoraCatalog(localFiles, userMeta, downloadProgressMap) {
  const locals = Array.isArray(localFiles) ? localFiles : [];
  const localByName = new Map(locals.map((f) => [String(f.filename || "").toLowerCase(), f]));
  const meta = userMeta && typeof userMeta === "object" ? userMeta : {};
  const prog = downloadProgressMap instanceof Map ? downloadProgressMap : new Map();

  const items = [];
  const seen = new Set();

  for (const c of CURATED_LORAS) {
    const low = c.filename.toLowerCase();
    seen.add(low);
    const loc = localByName.get(low) || null;
    const um = meta[c.filename] || meta[low] || {};
    const dl = prog.get(c.filename) || prog.get(c.id) || null;
    items.push({
      id: c.id,
      filename: c.filename,
      name: String(um.name || c.name),
      category: c.category,
      role: c.role,
      repo: c.repo,
      msRepo: c.msRepo || "",
      relPath: c.relPath,
      directUrl: c.directUrl || "",
      fallbackRepos: Array.isArray(c.fallbackRepos) ? c.fallbackRepos.slice() : [],
      sizeMb: loc ? loc.sizeMb : c.sizeMb,
      triggerWords: String(um.triggerWords != null ? um.triggerWords : c.triggerWords || ""),
      defaultStrength: um.defaultStrength != null ? Number(um.defaultStrength) : c.defaultStrength,
      tags: Array.isArray(um.tags) ? um.tags : c.tags.slice(),
      description: String(um.description || c.description || ""),
      installed: !!loc,
      localPath: loc ? loc.path : "",
      curated: true,
      downloading: !!(dl && dl.active),
      downloadPct: dl ? Number(dl.pct) || 0 : 0,
      downloadStatus: dl ? String(dl.status || "") : "",
    });
  }

  for (const loc of locals) {
    const low = loc.filename.toLowerCase();
    if (seen.has(low)) continue;
    seen.add(low);
    const um = meta[loc.filename] || meta[low] || {};
    items.push({
      id: loc.filename.replace(/\.safetensors$/i, ""),
      filename: loc.filename,
      name: String(um.name || loc.filename.replace(/\.safetensors$/i, "")),
      category: String(um.category || "custom"),
      role: String(um.role || "style"),
      repo: String(um.repo || ""),
      msRepo: "",
      relPath: "",
      sizeMb: loc.sizeMb,
      triggerWords: String(um.triggerWords || ""),
      defaultStrength: um.defaultStrength != null ? Number(um.defaultStrength) : 0.85,
      tags: Array.isArray(um.tags) ? um.tags : ["custom"],
      description: String(um.description || "用户本地导入或下载的自定义 LoRA"),
      installed: true,
      localPath: loc.path,
      curated: false,
      downloading: false,
      downloadPct: 0,
      downloadStatus: "",
    });
  }

  return items;
}

module.exports = {
  MAX_LORAS,
  CURATED_LORAS,
  STYLE_PRESETS,
  getCuratedByFilename,
  getCuratedById,
  getPresetById,
  isSafeLoraFilename,
  sanitizeLoraList,
  mergeTriggerWords,
  scanLocalLoras,
  mergeLoraCatalog,
};
