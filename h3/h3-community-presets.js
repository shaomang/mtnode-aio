"use strict";
/* ═══════════════════════════════════════════════════════════════════════════
 * MTNode · MiniMax H3 社区精选工作流与按需模型拉取模块（h3/h3-community-presets.js）
 *
 * 职责：
 *   1. 定义经实测验证的三套社区精选工作流预设（只读 builtin 模板）：
 *      · 动作武打连续性增强（JOKER141 Combat V3 · 147.9 MB）
 *      · 电影级写实与人像质感（fal Realism People · 125.2 MB）
 *      · LightX2V 8 步极速蒸馏生成（LightX2V Turbo v1.2 · 2.0 GB）
 *   2. 提供工作流图 / 预设的额外依赖模型探测（resolveRequiredModelsForGraph / inspectRequiredModels）
 *   3. 提供断点续传 + 国内镜像自动回退 + safetensors 头校验的按需下载器（ensureModelsDownloaded），
 *      复用 ../cn-mirrors.js（ModelScope → hf-mirror → huggingface.co）。
 *
 * 纯 Node 实现，零 Electron / DOM 依赖。
 * ═══════════════════════════════════════════════════════════════════════════ */

const fs = require("fs");
const path = require("path");
const mirrors = require("../cn-mirrors.js");
const wuxianV2 = require("./h3-wuxian-v2.js");
const assetDl = require("../comfy/comfy-asset-downloader.js");

const MODELSCOPE_BASE = String(mirrors.MODELSCOPE || "https://www.modelscope.cn").replace(/\/+$/, "");
const HF_OFFICIAL_BASE = String(mirrors.HF_OFFICIAL || "https://huggingface.co").replace(/\/+$/, "");

/** 已验证的社区额外 LoRA 权重清单（单段安全文件名 + 多源镜像 + 最小尺寸与 safetensors 头校验） */
const COMMUNITY_MODELS = Object.freeze({
  "H3_COMBAT_V3.safetensors": Object.freeze({
    key: "H3_COMBAT_V3.safetensors",
    filename: "H3_COMBAT_V3.safetensors",
    subdir: "loras",
    repo: "JOKER141/MiniMax-H3-Combat-Base-V2",
    sizeBytes: 155110280,
    sizeLabel: "147.9 MB",
    minBytes: 100 * 1024 * 1024,
    modelscopeRepo: "",
    hfRepo: "JOKER141/MiniMax-H3-Combat-Base-V2",
    hfPath: "H3_COMBAT_V3.safetensors",
    description: "武打格斗与连续动作交互 LoRA（JOKER141 Combat Base V3）",
  }),
  "h3-realism-people-t2v-i2v-r2v.safetensors": Object.freeze({
    key: "h3-realism-people-t2v-i2v-r2v.safetensors",
    filename: "h3-realism-people-t2v-i2v-r2v.safetensors",
    subdir: "loras",
    repo: "fal/MiniMax-H3-Realism-People-LoRA",
    sizeBytes: 131229656,
    sizeLabel: "125.2 MB",
    minBytes: 80 * 1024 * 1024,
    modelscopeRepo: "fal/MiniMax-H3-Realism-People-LoRA",
    modelscopePath: "h3-realism-people-t2v-i2v-r2v.safetensors",
    hfRepo: "fal/MiniMax-H3-Realism-People-LoRA",
    hfPath: "h3-realism-people-t2v-i2v-r2v.safetensors",
    description: "电影级皮肤质感、微表情与自然布光人像 LoRA（fal Realism）",
  }),
  "minimax_h3_fl2v_turbo_8step_v1.2_768p_comfyui_bf16.safetensors": Object.freeze({
    key: "minimax_h3_fl2v_turbo_8step_v1.2_768p_comfyui_bf16.safetensors",
    filename: "minimax_h3_fl2v_turbo_8step_v1.2_768p_comfyui_bf16.safetensors",
    subdir: "loras",
    repo: "lightx2v/Minimax-h3-Turbo",
    sizeBytes: 2115772012,
    sizeLabel: "2.0 GB",
    minBytes: 1500 * 1024 * 1024,
    modelscopeRepo: "lightx2v/Minimax-h3-Turbo",
    modelscopePath: "minimax_h3_fl2v_turbo_8step_v1.2_768p_comfyui_bf16.safetensors",
    hfRepo: "lightx2v/Minimax-h3-Turbo",
    hfPath: "minimax_h3_fl2v_turbo_8step_v1.2_768p_comfyui_bf16.safetensors",
    description: "LightX2V 8 步极速蒸馏 LoRA v1.2（FL2V 768p ComfyUI bf16）",
  }),
  "minimax_h3_ref2v_turbo_8step_v1.1_768p_comfyui_bf16.safetensors": Object.freeze({
    key: "minimax_h3_ref2v_turbo_8step_v1.1_768p_comfyui_bf16.safetensors",
    filename: "minimax_h3_ref2v_turbo_8step_v1.1_768p_comfyui_bf16.safetensors",
    subdir: "loras",
    repo: "lightx2v/Minimax-h3-Turbo",
    sizeBytes: 1956193000,
    sizeLabel: "1.82 GB",
    minBytes: 1200 * 1024 * 1024,
    modelscopeRepo: "lightx2v/Minimax-h3-Turbo",
    modelscopePath: "minimax_h3_ref2v_turbo_8step_v1.1_768p_comfyui_bf16.safetensors",
    hfRepo: "lightx2v/Minimax-h3-Turbo",
    hfPath: "minimax_h3_ref2v_turbo_8step_v1.1_768p_comfyui_bf16.safetensors",
    description: "LightX2V 8 步极速蒸馏 LoRA v1.1（R2V 多参考 768p ComfyUI bf16）",
  }),
  "minimax_h3_fl2v_turbo_8step_v1.1_768p_comfyui_bf16.safetensors": Object.freeze({
    key: "minimax_h3_fl2v_turbo_8step_v1.1_768p_comfyui_bf16.safetensors",
    filename: "minimax_h3_fl2v_turbo_8step_v1.1_768p_comfyui_bf16.safetensors",
    subdir: "loras",
    repo: "lightx2v/Minimax-h3-Turbo",
    sizeBytes: 1956193000,
    sizeLabel: "1.82 GB",
    minBytes: 1200 * 1024 * 1024,
    modelscopeRepo: "lightx2v/Minimax-h3-Turbo",
    modelscopePath: "minimax_h3_fl2v_turbo_8step_v1.1_768p_comfyui_bf16.safetensors",
    hfRepo: "lightx2v/Minimax-h3-Turbo",
    hfPath: "minimax_h3_fl2v_turbo_8step_v1.1_768p_comfyui_bf16.safetensors",
    description: "LightX2V 8 步极速蒸馏 LoRA v1.1（FL2V 768p ComfyUI bf16）",
  }),
  "minimax_h3_fl2v_turbo_4step_v1.2_768p_comfyui_bf16.safetensors": Object.freeze({
    key: "minimax_h3_fl2v_turbo_4step_v1.2_768p_comfyui_bf16.safetensors",
    filename: "minimax_h3_fl2v_turbo_4step_v1.2_768p_comfyui_bf16.safetensors",
    subdir: "loras",
    repo: "lightx2v/Minimax-h3-Turbo",
    sizeBytes: 1956193000,
    sizeLabel: "1.82 GB",
    minBytes: 1200 * 1024 * 1024,
    modelscopeRepo: "lightx2v/Minimax-h3-Turbo",
    modelscopePath: "minimax_h3_fl2v_turbo_4step_v1.2_768p_comfyui_bf16.safetensors",
    hfRepo: "lightx2v/Minimax-h3-Turbo",
    hfPath: "minimax_h3_fl2v_turbo_4step_v1.2_768p_comfyui_bf16.safetensors",
    description: "LightX2V 4 步极速蒸馏 LoRA v1.2（FL2V 二采全量 ComfyUI bf16）",
  }),
  "H3_Combat_V2.safetensors": Object.freeze({
    key: "H3_Combat_V2.safetensors",
    filename: "H3_Combat_V2.safetensors",
    subdir: "loras",
    repo: "JOKER141/MiniMax-H3-Combat-Base-V2",
    sizeBytes: 155110280,
    sizeLabel: "147.9 MB",
    minBytes: 100 * 1024 * 1024,
    modelscopeRepo: "",
    hfRepo: "JOKER141/MiniMax-H3-Combat-Base-V2",
    hfPath: "H3_Combat_V2.safetensors",
    description: "武打与动作基座强化 LoRA（JOKER141 Combat Base V2）",
  }),
  "Motion_Repair_V2.safetensors": Object.freeze({
    key: "Motion_Repair_V2.safetensors",
    filename: "Motion_Repair_V2.safetensors",
    subdir: "loras",
    repo: "JOKER141/MiniMax-H3-General-Motion-Continuity-Repair",
    sizeBytes: 155110272,
    sizeLabel: "147.9 MB",
    minBytes: 100 * 1024 * 1024,
    modelscopeRepo: "",
    hfRepo: "JOKER141/MiniMax-H3-General-Motion-Continuity-Repair",
    hfPath: "Motion_Repair_V2.safetensors",
    description: "大动作抗崩坏与连续性修复 LoRA（JOKER141 Motion Repair V2）",
  }),
  "H3-Licon-VBVR-I2V-V2.safetensors": Object.freeze({
    key: "H3-Licon-VBVR-I2V-V2.safetensors",
    filename: "H3-Licon-VBVR-I2V-V2.safetensors",
    subdir: "loras",
    repo: "LiconStudio/Minimax-H3-VBVR",
    sizeBytes: 149233992,
    sizeLabel: "142.3 MB",
    minBytes: 100 * 1024 * 1024,
    modelscopeRepo: "",
    hfRepo: "LiconStudio/Minimax-H3-VBVR",
    hfPath: "H3-Licon-VBVR-I2V-V2.safetensors",
    description: "Licon Studio VBVR V2 运镜与物理动态增强 LoRA",
  }),
  "dmad_minimax_h3_8step_full_critic_comfyui.safetensors": Object.freeze({
    key: "dmad_minimax_h3_8step_full_critic_comfyui.safetensors",
    filename: "dmad_minimax_h3_8step_full_critic_comfyui.safetensors",
    subdir: "loras",
    repo: "ZhengmingYu/DMAD",
    sizeBytes: 1956196016,
    sizeLabel: "1.82 GB",
    minBytes: 1200 * 1024 * 1024,
    modelscopeRepo: "",
    hfRepo: "ZhengmingYu/DMAD",
    hfPath: "minimax_h3/dmad_minimax_h3_8step_full_critic_comfyui.safetensors",
    description: "DMAD 8 步一采对齐加速与画质收敛 LoRA（ComfyUI bf16）",
  }),
  "dmad_minimax_h3_4step_full_critic_comfyui.safetensors": Object.freeze({
    key: "dmad_minimax_h3_4step_full_critic_comfyui.safetensors",
    filename: "dmad_minimax_h3_4step_full_critic_comfyui.safetensors",
    subdir: "loras",
    repo: "ZhengmingYu/DMAD",
    sizeBytes: 1956195976,
    sizeLabel: "1.82 GB",
    minBytes: 1200 * 1024 * 1024,
    modelscopeRepo: "",
    hfRepo: "ZhengmingYu/DMAD",
    hfPath: "minimax_h3/dmad_minimax_h3_4step_full_critic_comfyui.safetensors",
    description: "DMAD 4 步二采精修加速 LoRA（ComfyUI bf16）",
  }),
  "minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors": Object.freeze({
    key: "minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors",
    filename: "minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors",
    subdir: "diffusion_models",
    repo: "smhfacct/Minimax-H3-fl2va-ref2va-hybrid-models",
    sizeBytes: 20970379632,
    sizeLabel: "19.53 GB",
    minBytes: 18 * 1024 * 1024 * 1024,
    modelscopeRepo: "",
    hfRepo: "smhfacct/Minimax-H3-fl2va-ref2va-hybrid-models",
    hfPath: "minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors",
    description: "MiniMax H3 Hybrid DiT（FL2VA+Ref2VA b25-49 INT8，无限流 V2 专用底座）",
  }),
  "minimax_h3_hybrid_fl2va_ref2va_b15-49-int8.safetensors": Object.freeze({
    key: "minimax_h3_hybrid_fl2va_ref2va_b15-49-int8.safetensors",
    filename: "minimax_h3_hybrid_fl2va_ref2va_b15-49-int8.safetensors",
    subdir: "diffusion_models",
    repo: "smhfacct/Minimax-H3-fl2va-ref2va-hybrid-models",
    sizeBytes: 20970379632,
    sizeLabel: "19.53 GB",
    minBytes: 18 * 1024 * 1024 * 1024,
    modelscopeRepo: "",
    hfRepo: "smhfacct/Minimax-H3-fl2va-ref2va-hybrid-models",
    hfPath: "minimax_h3_hybrid_fl2va_ref2va_b15-49-int8.safetensors",
    description: "MiniMax H3 Hybrid DiT（FL2VA+Ref2VA b15-49 INT8 变体）",
  }),
  "minimax_h3_hybrid_fl2va_ref2va_b20-49-int8.safetensors": Object.freeze({
    key: "minimax_h3_hybrid_fl2va_ref2va_b20-49-int8.safetensors",
    filename: "minimax_h3_hybrid_fl2va_ref2va_b20-49-int8.safetensors",
    subdir: "diffusion_models",
    repo: "smhfacct/Minimax-H3-fl2va-ref2va-hybrid-models",
    sizeBytes: 20970379632,
    sizeLabel: "19.53 GB",
    minBytes: 18 * 1024 * 1024 * 1024,
    modelscopeRepo: "",
    hfRepo: "smhfacct/Minimax-H3-fl2va-ref2va-hybrid-models",
    hfPath: "minimax_h3_hybrid_fl2va_ref2va_b20-49-int8.safetensors",
    description: "MiniMax H3 Hybrid DiT（FL2VA+Ref2VA b20-49 INT8 变体）",
  }),
  "minimax_h3_hybrid_fl2va_ref2va_b30-49-int8.safetensors": Object.freeze({
    key: "minimax_h3_hybrid_fl2va_ref2va_b30-49-int8.safetensors",
    filename: "minimax_h3_hybrid_fl2va_ref2va_b30-49-int8.safetensors",
    subdir: "diffusion_models",
    repo: "smhfacct/Minimax-H3-fl2va-ref2va-hybrid-models",
    sizeBytes: 20970379632,
    sizeLabel: "19.53 GB",
    minBytes: 18 * 1024 * 1024 * 1024,
    modelscopeRepo: "",
    hfRepo: "smhfacct/Minimax-H3-fl2va-ref2va-hybrid-models",
    hfPath: "minimax_h3_hybrid_fl2va_ref2va_b30-49-int8.safetensors",
    description: "MiniMax H3 Hybrid DiT（FL2VA+Ref2VA b30-49 INT8 变体）",
  }),
  "Cobijada_H3_Hybrid_Uncensored_pruned_hybrid_int8_convrot_pruned.safetensors": Object.freeze({
    key: "Cobijada_H3_Hybrid_Uncensored_pruned_hybrid_int8_convrot_pruned.safetensors",
    filename: "Cobijada_H3_Hybrid_Uncensored_pruned_hybrid_int8_convrot_pruned.safetensors",
    subdir: "diffusion_models",
    repo: "Winnougan/Cobijada_Minimax-H3_Hybrid_Pruned_ComfyUI",
    sizeBytes: 20970382008,
    sizeLabel: "19.53 GB",
    minBytes: 18 * 1024 * 1024 * 1024,
    modelscopeRepo: "",
    hfRepo: "Winnougan/Cobijada_Minimax-H3_Hybrid_Pruned_ComfyUI",
    hfPath: "Cobijada_H3_Hybrid_Uncensored_pruned_hybrid_int8_convrot_pruned.safetensors",
    description: "MiniMax H3 Cobijada Hybrid DiT（INT8 ConvRot 剪枝版，吃猪侠单采流底座）",
  }),
  "Cobijada_H3_Hybrid_Uncensored_pruned_hybrid_w4a8_convrot_pruned.safetensors": Object.freeze({
    key: "Cobijada_H3_Hybrid_Uncensored_pruned_hybrid_w4a8_convrot_pruned.safetensors",
    filename: "Cobijada_H3_Hybrid_Uncensored_pruned_hybrid_w4a8_convrot_pruned.safetensors",
    subdir: "diffusion_models",
    repo: "Winnougan/Cobijada_Minimax-H3_Hybrid_Pruned_ComfyUI",
    sizeBytes: 12540882744,
    sizeLabel: "11.68 GB",
    minBytes: 10 * 1024 * 1024 * 1024,
    modelscopeRepo: "",
    hfRepo: "Winnougan/Cobijada_Minimax-H3_Hybrid_Pruned_ComfyUI",
    hfPath: "Cobijada_H3_Hybrid_Uncensored_pruned_hybrid_w4a8_convrot_pruned.safetensors",
    description: "MiniMax H3 Cobijada Hybrid DiT（W4A8 ConvRot 轻量剪枝版）",
  }),
  "qwen3vl_32b_minimax_h3_ultra_uncensored_heretic_int8_convrot.safetensors": Object.freeze({
    key: "qwen3vl_32b_minimax_h3_ultra_uncensored_heretic_int8_convrot.safetensors",
    filename: "qwen3vl_32b_minimax_h3_ultra_uncensored_heretic_int8_convrot.safetensors",
    subdir: "text_encoders",
    repo: "ethanfel/Qwen3-VL-32B-Ultra-Heretic-H3-ComfyUI-INT8-ConvRot",
    sizeBytes: 26363476151,
    sizeLabel: "24.55 GB",
    minBytes: 22 * 1024 * 1024 * 1024,
    modelscopeRepo: "",
    hfRepo: "ethanfel/Qwen3-VL-32B-Ultra-Heretic-H3-ComfyUI-INT8-ConvRot",
    hfPath: "qwen3vl_32b_h3_ultra_uncensored_heretic_int8_convrot.safetensors",
    description: "Qwen3-VL 32B Ultra Heretic 文本/视觉编码器（H3 INT8 ConvRot）",
  }),
  "qwen3vl_32b_h3_ultra_uncensored_heretic_int8_convrot.safetensors": Object.freeze({
    key: "qwen3vl_32b_h3_ultra_uncensored_heretic_int8_convrot.safetensors",
    filename: "qwen3vl_32b_h3_ultra_uncensored_heretic_int8_convrot.safetensors",
    subdir: "text_encoders",
    repo: "ethanfel/Qwen3-VL-32B-Ultra-Heretic-H3-ComfyUI-INT8-ConvRot",
    sizeBytes: 26363476151,
    sizeLabel: "24.55 GB",
    minBytes: 22 * 1024 * 1024 * 1024,
    modelscopeRepo: "",
    hfRepo: "ethanfel/Qwen3-VL-32B-Ultra-Heretic-H3-ComfyUI-INT8-ConvRot",
    hfPath: "qwen3vl_32b_h3_ultra_uncensored_heretic_int8_convrot.safetensors",
    description: "Qwen3-VL 32B Ultra Heretic 文本/视觉编码器（H3 INT8 ConvRot 原名文件）",
  }),
});

/** 精选社区预设（builtin 只读模板，所有社区工作流均支持 R2V 多参考与 FL2VA 首末帧，且优先列出 R2V 多参考） */
const COMMUNITY_PRESETS = Object.freeze([
  Object.freeze({
    id: "builtin:community_czx_single_pass_r2v",
    mode: "r2v",
    category: "cinematic",
    categoryLabel: "本地单采",
    title: "社区 · 吃猪侠本地单采流",
    graphKind: "czx_single_pass",
    notes:
      "吃猪侠本地单采流（R2V 多参考 · ER-SDE + 15 步高密度渐进式 ManualSigmas{CZX} + Comfy Kitchen 注意力 + Sol-Attn 稀疏加速（start=0.1, tau=1.45, extra_tokens=128）+ 保守档 EasyCache（0.08/0.35/0.90，面板设 0 即关））：" +
      "移除 48 帧 TAEH3 预览开销，默认 ref_image_size=\"match\"（面板可切回 \"max\"）；空闲显存 < 20G 或 optModelTier=w6a8 且已装 W6A8 时自动切换 14.9G 轻量 DiT；" +
      "默认接入 1–3 张参考图（<Picture 1..3>）、1–3 段参考视频（<Video 1..3>）及 1–3 段参考音频（<Audio 1..3>），支持节点设置扩充至 10+ 路参考图；内置前/后双 VRAM_Debug 卸模型防爆显存。",
    triggerWords: Object.freeze([]),
    requiredModels: Object.freeze([
      "Cobijada_H3_Hybrid_Uncensored_pruned_hybrid_int8_convrot_pruned.safetensors",
      "qwen3vl_32b_minimax_h3_ultra_uncensored_heretic_int8_convrot.safetensors",
    ]),
    params: Object.freeze({
      mode: "r2v",
      sampler: "er_sde",
      refImageSize: "match",
      width: 1280,
      height: 704,
      length: 124,
    }),
  }),
  Object.freeze({
    id: "builtin:community_combat_action_r2v",
    mode: "r2v",
    category: "action",
    categoryLabel: "动作武打",
    title: "社区 · 武打与动作连续性（R2V 多参考 · Combat V3）",
    notes:
      "R2V 多主体武打/格斗与连续动作增强（JOKER141 Combat V3，147.9 MB）：支持接入 1–3 张参考图（<Picture 1..3>）、1–3 段参考视频（<Video 1..3>）及 1–3 段参考音频（<Audio 1..3>），" +
      "强化招式连贯、受击反馈与肢体表演（默认强度 0.65、24 步、关闭 EasyCache + 更保守 Sol-Attn 稀疏阈值以防高速招式虚影）。默认无需触发词；强攻击性可加 prfight2，重击/击飞加 prfight2, prfin1；建议「动作 → 对白」结构。",
    triggerWords: Object.freeze(["prfight2", "prfin1"]),
    requiredModels: Object.freeze(["H3_COMBAT_V3.safetensors"]),
    params: Object.freeze({
      mode: "r2v",
      steps: 24,
      sampler: "res_multistep",
      scheduler: "simple",
      denoise: 1,
      optEasyCache: false,
      optSageAttn: true,
      sageMode: "auto",
      optSparseAttn: true,
      sparseAttnTau: 1.1,
      sparseAttnStart: 0.35,
      sparseAttnMinTokens: 12288,
      chunkFfnChunks: 2,
      chunkFfnSeqThreshold: 24576,
      loras: Object.freeze([{ name: "H3_COMBAT_V3.safetensors", strength: 0.65 }]),
    }),
  }),
  Object.freeze({
    id: "builtin:community_cinematic_realism_r2v",
    mode: "r2v",
    category: "realism",
    categoryLabel: "电影质感",
    title: "社区 · 电影级写实人像（R2V 多参考 · fal Realism）",
    notes:
      "R2V 多主体一致写实预设（fal Realism People，125.2 MB）：支持接入 1–3 张参考图（<Picture 1..3>）、参考视频（<Video 1..3>）及参考音频（<Audio 1..3>），" +
      "兼具主体面部特征保持与电影感肌肤布光，已启用 SageAttention + Sol-Attn 稀疏加速（720p+/长视频提速）；建议提示词开头加触发词 r34l1sm，默认强度 0.85。",
    triggerWords: Object.freeze(["r34l1sm"]),
    requiredModels: Object.freeze(["h3-realism-people-t2v-i2v-r2v.safetensors"]),
    params: Object.freeze({
      mode: "r2v",
      steps: 20,
      sampler: "res_multistep",
      scheduler: "simple",
      denoise: 1,
      optEasyCache: true,
      optSageAttn: true,
      sageMode: "auto",
      optSparseAttn: true,
      sparseAttnTau: 1.3,
      sparseAttnStart: 0.2,
      sparseAttnMinTokens: 12288,
      chunkFfnChunks: 2,
      chunkFfnSeqThreshold: 24576,
      loras: Object.freeze([{ name: "h3-realism-people-t2v-i2v-r2v.safetensors", strength: 0.85 }]),
    }),
  }),
  Object.freeze({
    id: "builtin:community_turbo_8step_r2v",
    mode: "r2v",
    category: "speedup",
    categoryLabel: "极速加速",
    title: "社区 · LightX2V 8 步极速生成（R2V 多参考 · Turbo v1.1）",
    notes:
      "R2V 多参考 8 步蒸馏极速生成（LightX2V Ref2V Turbo v1.1，1.82 GB）：支持 1–3 张参考图（<Picture 1..3>）、参考视频（<Video 1..3>）及参考音频（<Audio 1..3>）且 8 步出片，已启用 SageAttention + Sol-Attn 稀疏加速并关闭 EasyCache。",
    triggerWords: Object.freeze([]),
    requiredModels: Object.freeze(["minimax_h3_ref2v_turbo_8step_v1.1_768p_comfyui_bf16.safetensors"]),
    params: Object.freeze({
      mode: "r2v",
      steps: 8,
      sampler: "euler",
      scheduler: "simple",
      denoise: 1,
      optEasyCache: false,
      optSageAttn: true,
      sageMode: "auto",
      optSparseAttn: true,
      sparseAttnTau: 1.3,
      sparseAttnStart: 0.2,
      sparseAttnMinTokens: 12288,
      chunkFfnChunks: 2,
      chunkFfnSeqThreshold: 24576,
      loras: Object.freeze([
        { name: "minimax_h3_ref2v_turbo_8step_v1.1_768p_comfyui_bf16.safetensors", strength: 1.0 },
      ]),
    }),
  }),
  Object.freeze({
    id: "builtin:community_wuxian_drama_r2v",
    mode: "r2v",
    category: "cinematic",
    categoryLabel: "无限流V2",
    title: "社区 · 无限流V2 · 文戏流（12步 8+4 双采循环）",
    graphKind: "wuxian_v2",
    wuxianVariant: "drama",
    notes:
      "Acheng 无限流 V2 文戏精修管线（ER-SDE 8 步一采 + LCM 4 步二采接力 + DMAD + Combat V2 + VBVR V2 + 22 帧尾帧渐变续写与三阶 ColorTransfer 色彩对齐）：" +
      "提示词支持「===」分多段并在每段开头写「& 10 &」指定单段秒数；可自由接入 1–3 张参考图 / 视频 / 音频（支持节点设置扩至 10+ 路）；可选局部 LoRA 与 T8 语义桥接有即生效、缺即自动跳过；可开启远端算力共享。",
    triggerWords: Object.freeze(["BUNNY", "bunny_crisp_motion"]),
    requiredModels: Object.freeze([
      "minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors",
      "qwen3vl_32b_minimax_h3_ultra_uncensored_heretic_int8_convrot.safetensors",
      "dmad_minimax_h3_8step_full_critic_comfyui.safetensors",
      "dmad_minimax_h3_4step_full_critic_comfyui.safetensors",
      "H3_Combat_V2.safetensors",
      "H3-Licon-VBVR-I2V-V2.safetensors",
    ]),
    params: Object.freeze({
      mode: "r2v",
      width: 864,
      height: 480,
      durationSec: 10,
      refImageSize: "match",
    }),
  }),
  Object.freeze({
    id: "builtin:community_wuxian_drama_fast_r2v",
    mode: "r2v",
    category: "speedup",
    categoryLabel: "无限流V2",
    title: "社区 · 无限流V2 · 文戏极速流（10步 4+6 双采循环）",
    graphKind: "wuxian_v2",
    wuxianVariant: "drama_fast",
    notes:
      "Acheng 无限流 V2 文戏极速档（ER-SDE 4 步一采 + LCM 6 步二采接力 + DMAD + Combat V2 + VBVR V2 + 22 帧渐变平滑多段循环）：" +
      "一采压至 4 步，适合文戏快出分镜或连续长对话多段试样；提示词同样支持「===」多段分隔与「& 秒数 &」单段控制，可稳定跑算力共享。",
    triggerWords: Object.freeze(["BUNNY", "bunny_crisp_motion"]),
    requiredModels: Object.freeze([
      "minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors",
      "qwen3vl_32b_minimax_h3_ultra_uncensored_heretic_int8_convrot.safetensors",
      "dmad_minimax_h3_8step_full_critic_comfyui.safetensors",
      "dmad_minimax_h3_4step_full_critic_comfyui.safetensors",
      "H3_Combat_V2.safetensors",
      "H3-Licon-VBVR-I2V-V2.safetensors",
    ]),
    params: Object.freeze({
      mode: "r2v",
      width: 864,
      height: 480,
      durationSec: 10,
      refImageSize: "match",
    }),
  }),
  Object.freeze({
    id: "builtin:community_wuxian_action_r2v",
    mode: "r2v",
    category: "action",
    categoryLabel: "无限流V2",
    title: "社区 · 无限流V2 · 武戏流（15步 12+3 双采循环）",
    graphKind: "wuxian_v2",
    wuxianVariant: "action",
    notes:
      "Acheng 无限流 V2 武打动作专用管线（ER-SDE 12 步一采 + Euler 3 步二采 + Turbo R2V/FL2V + Combat V2/V3 + Motion Repair V2 + 22 帧渐变与色彩对齐）：" +
      "大幅抑制高难度武打招式撕裂与虚影；提示词支持「===」分多段及「& 秒数 &」单段控制；若本地装有可选受击反应 LoRA / T8 语义桥接将自动启用，未装则无感跳过。",
    triggerWords: Object.freeze(["BUNNY", "bunny_crisp_motion"]),
    requiredModels: Object.freeze([
      "minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors",
      "qwen3vl_32b_minimax_h3_ultra_uncensored_heretic_int8_convrot.safetensors",
      "minimax_h3_ref2v_turbo_8step_v1.1_768p_comfyui_bf16.safetensors",
      "minimax_h3_fl2v_turbo_4step_v1.2_768p_comfyui_bf16.safetensors",
      "H3_Combat_V2.safetensors",
      "H3_COMBAT_V3.safetensors",
      "Motion_Repair_V2.safetensors",
    ]),
    params: Object.freeze({
      mode: "r2v",
      width: 864,
      height: 480,
      durationSec: 10,
      refImageSize: "match",
    }),
  }),
  Object.freeze({
    id: "builtin:community_wuxian_dance_mv_r2v",
    mode: "r2v",
    category: "music",
    categoryLabel: "无限流V2",
    title: "社区 · 无限流V2 · 舞蹈/MV流（14步 10+4 双采循环）",
    graphKind: "wuxian_v2",
    wuxianVariant: "dance_mv",
    notes:
      "Acheng 无限流 V2 舞蹈与 MV 对轨专用管线（ER-SDE 10+4 步双采 + Turbo R2V/FL2V 8+4 + Motion Repair V2 + PainterAudioCut 完整母带按帧切片对齐）：" +
      "接入「完整音乐母带」端口（或面板开启 mv_audio_mode）后每段自动按实际帧区间精确切歌；未接母带时自动退化为原生标准多段视频生成；提示词支持「===」分多段与「& 秒数 &」。",
    triggerWords: Object.freeze(["BUNNY", "bunny_crisp_motion"]),
    requiredModels: Object.freeze([
      "minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors",
      "qwen3vl_32b_minimax_h3_ultra_uncensored_heretic_int8_convrot.safetensors",
      "minimax_h3_ref2v_turbo_8step_v1.1_768p_comfyui_bf16.safetensors",
      "minimax_h3_fl2v_turbo_8step_v1.1_768p_comfyui_bf16.safetensors",
      "minimax_h3_fl2v_turbo_4step_v1.2_768p_comfyui_bf16.safetensors",
      "Motion_Repair_V2.safetensors",
    ]),
    params: Object.freeze({
      mode: "r2v",
      width: 864,
      height: 480,
      durationSec: 10,
      refImageSize: "match",
      mvAudioMode: false,
    }),
  }),
  Object.freeze({
    id: "builtin:community_combat_action",
    mode: "fl2va",
    category: "action",
    categoryLabel: "动作武打",
    title: "社区 · 武打与动作连续性（首末帧 · Combat V3）",
    notes:
      "武打/格斗与连续动作增强（JOKER141 Combat V3，147.9 MB）：强化招式连贯、受击反馈与肢体表演（默认强度 0.65、24 步、关闭 EasyCache + 更保守 Sol-Attn 稀疏阈值以防高速招式虚影）。" +
      "默认无需触发词；强攻击性可加 prfight2，重击/击飞加 prfight2, prfin1；建议「动作 → 对白」结构。",
    triggerWords: Object.freeze(["prfight2", "prfin1"]),
    requiredModels: Object.freeze(["H3_COMBAT_V3.safetensors"]),
    params: Object.freeze({
      mode: "fl2va",
      steps: 24,
      sampler: "res_multistep",
      scheduler: "simple",
      denoise: 1,
      optEasyCache: false,
      optSageAttn: true,
      sageMode: "auto",
      optSparseAttn: true,
      sparseAttnTau: 1.1,
      sparseAttnStart: 0.35,
      sparseAttnMinTokens: 12288,
      chunkFfnChunks: 2,
      chunkFfnSeqThreshold: 24576,
      loras: Object.freeze([{ name: "H3_COMBAT_V3.safetensors", strength: 0.65 }]),
    }),
  }),
  Object.freeze({
    id: "builtin:community_cinematic_realism",
    mode: "fl2va",
    category: "realism",
    categoryLabel: "电影质感",
    title: "社区 · 电影级写实与人像质感（fal Realism · 首末帧）",
    notes:
      "电影写实与人像肌理增强（fal Realism People，125.2 MB）：自然皮肤纹理、微表情连贯与棚拍布光，保留原生同步音轨；已启用 SageAttention + Sol-Attn 稀疏加速（720p+/长视频提速）。" +
      "建议在提示词开头加触发词 r34l1sm，默认强度 0.85（轻度质感可调 0.6–0.8）。",
    triggerWords: Object.freeze(["r34l1sm"]),
    requiredModels: Object.freeze(["h3-realism-people-t2v-i2v-r2v.safetensors"]),
    params: Object.freeze({
      mode: "fl2va",
      steps: 20,
      sampler: "res_multistep",
      scheduler: "simple",
      denoise: 1,
      optEasyCache: true,
      optSageAttn: true,
      sageMode: "auto",
      optSparseAttn: true,
      sparseAttnTau: 1.3,
      sparseAttnStart: 0.2,
      sparseAttnMinTokens: 12288,
      chunkFfnChunks: 2,
      chunkFfnSeqThreshold: 24576,
      loras: Object.freeze([{ name: "h3-realism-people-t2v-i2v-r2v.safetensors", strength: 0.85 }]),
    }),
  }),
  Object.freeze({
    id: "builtin:community_turbo_8step",
    mode: "fl2va",
    category: "speedup",
    categoryLabel: "极速加速",
    title: "社区 · LightX2V 8 步极速生成（首末帧 · Turbo v1.2）",
    notes:
      "8 步蒸馏极速生成（LightX2V Turbo v1.2，2.0 GB）：将标准 20 步采样压至 8 步，已启用 SageAttention + Sol-Attn 稀疏加速并保留原生音画同步。" +
      "已自动关闭 EasyCache 以防少步数跳步伪影，无需触发词。",
    triggerWords: Object.freeze([]),
    requiredModels: Object.freeze(["minimax_h3_fl2v_turbo_8step_v1.2_768p_comfyui_bf16.safetensors"]),
    params: Object.freeze({
      mode: "fl2va",
      steps: 8,
      sampler: "euler",
      scheduler: "simple",
      denoise: 1,
      optEasyCache: false,
      optSageAttn: true,
      sageMode: "auto",
      optSparseAttn: true,
      sparseAttnTau: 1.3,
      sparseAttnStart: 0.2,
      sparseAttnMinTokens: 12288,
      chunkFfnChunks: 2,
      chunkFfnSeqThreshold: 24576,
      loras: Object.freeze([
        { name: "minimax_h3_fl2v_turbo_8step_v1.2_768p_comfyui_bf16.safetensors", strength: 1.0 },
      ]),
    }),
  }),
]);

const PRESETS_BY_ID = new Map(COMMUNITY_PRESETS.map((p) => [p.id, p]));
const MODEL_BY_LOWER = new Map(
  Object.values(COMMUNITY_MODELS).map((m) => [m.filename.toLowerCase(), m]),
);

const MODEL_FIELD_NAMES = new Set([
  "lora_name",
  "unet_name",
  "ckpt_name",
  "vae_name",
  "clip_name",
  "model_name",
]);

const DEFAULT_MAX_SAFE_HEADER_BYTES = 100 * 1024 * 1024;

function sanitizeSingleFileName(name) {
  const s = String(name == null ? "" : name).trim();
  if (!s || s === "." || s === "..") return "";
  if (/[\\/\0]/.test(s) || s.includes("..")) return "";
  return s;
}

/** 根据 ../cn-mirrors.js 生成模型下载源列表（ModelScope → hf-mirror → HuggingFace 官方） */
function resolveModelSources(spec) {
  if (!spec || typeof spec !== "object") return [];
  const hfEnv =
    (process.env.MTNODE_HF_ENDPOINT && String(process.env.MTNODE_HF_ENDPOINT).trim()) ||
    (process.env.HF_ENDPOINT && String(process.env.HF_ENDPOINT).trim()) ||
    String(mirrors.HF_ENDPOINT || "https://hf-mirror.com");
  const hfMirrorBase = hfEnv.replace(/\/+$/, "");

  const list = [];
  const seenUrl = new Set();
  const push = (provider, url) => {
    const u = String(url || "").trim();
    if (!u || seenUrl.has(u)) return;
    seenUrl.add(u);
    list.push({ provider, url: u });
  };

  if (spec.modelscopeRepo && spec.modelscopePath) {
    const segs = String(spec.modelscopePath)
      .split("/")
      .map((x) => encodeURIComponent(x))
      .join("/");
    push("modelscope", `${MODELSCOPE_BASE}/models/${spec.modelscopeRepo}/resolve/master/${segs}`);
  }
  if (spec.hfRepo && spec.hfPath) {
    const segs = String(spec.hfPath)
      .split("/")
      .map((x) => encodeURIComponent(x))
      .join("/");
    push("hf-mirror", `${hfMirrorBase}/${spec.hfRepo}/resolve/main/${segs}`);
    push("huggingface", `${HF_OFFICIAL_BASE}/${spec.hfRepo}/resolve/main/${segs}`);
  }
  return list;
}

/** 根据 ID 获取社区预设元信息 */
function getCommunityPreset(id) {
  return PRESETS_BY_ID.get(String(id || "").trim()) || null;
}

/** 从生成的社区预设图提取节点编号，装配完整开箱即用的端口与面板参数映射表 */
function buildPresetDefaultParams(graph, preset) {
  const entries = Object.entries(graph || {});
  const findId = (pred) => {
    const hit = entries.find(([, n]) => n && pred(n));
    return hit ? String(hit[0]) : "";
  };
  const h3Entry = entries.find(
    ([, n]) => n && (n.class_type === "MiniMaxH3ImageToVideo" || n.class_type === "MiniMaxH3ReferenceToVideo"),
  );
  const h3Id = h3Entry ? String(h3Entry[0]) : "";
  const isR2v = !!(h3Entry && h3Entry[1] && h3Entry[1].class_type === "MiniMaxH3ReferenceToVideo");
  const firstImgId = findId(
    (n) => n.class_type === "LoadImage" && n.inputs && n.inputs.image === "__optional_first_frame__",
  );
  const lastImgId = findId(
    (n) => n.class_type === "LoadImage" && n.inputs && n.inputs.image === "__optional_last_frame__",
  );
  const loraId = findId((n) => n.class_type === "LoraLoaderModelOnly");
  const schedId = findId((n) => n.class_type === "BasicScheduler");
  const samplerId = findId((n) => n.class_type === "KSamplerSelect");
  const noiseId = findId((n) => n.class_type === "RandomNoise");
  const shiftId = findId((n) => n.class_type === "MiniMaxH3SigmaShift");
  const createVidId = findId((n) => n.class_type === "CreateVideo");
  const saveVidId = findId((n) => n.class_type === "SaveVideo");
  const easyId = findId((n) => n.class_type === "EasyCache");
  const lowVramId = findId((n) => n.class_type === "MiniMaxLowVRAMAttention");
  const chunkFfnId = findId((n) => n.class_type === "MiniMaxChunkFeedForward");
  const sageId = findId((n) => n.class_type === "PathchSageAttentionKJ");
  const attnBackendId = findId((n) => n.class_type === "ModelAttentionBackend");
  const sparseId = findId((n) => n.class_type === "BlockSparseAttention");

  const list = [];
  if (h3Id) {
    list.push({
      key: "prompt",
      label: "画面提示词",
      type: "text",
      role: "prompt",
      exposure: "port",
      source: { nodeId: h3Id, field: "prompt" },
      defaultValue: "",
    });
  }
  if (isR2v) {
    for (let idx = 0; idx < 3; idx++) {
      const token = `__optional_ref_image_${idx}__`;
      const refId = findId((n) => n.class_type === "LoadImage" && n.inputs && n.inputs.image === token);
      if (!refId) continue;
      list.push({
        key: `ref_image_${idx}`,
        label: `参考图 ${idx + 1}`,
        type: "image",
        role: "image",
        exposure: "port",
        optional: true,
        source: { nodeId: refId, field: "image" },
        defaultValue: token,
      });
    }
    for (let idx = 0; idx < 3; idx++) {
      const token = `__optional_ref_video_${idx}__`;
      const vidId = findId((n) => n.class_type === "LoadVideo" && n.inputs && n.inputs.file === token);
      if (!vidId) continue;
      list.push({
        key: `ref_video_${idx}`,
        label: `参考视频 ${idx + 1}`,
        type: "video",
        role: "video",
        exposure: "port",
        optional: true,
        source: { nodeId: vidId, field: "file" },
        defaultValue: token,
      });
    }
    for (let idx = 0; idx < 3; idx++) {
      const token = `__optional_ref_audio_${idx}__`;
      const audId = findId((n) => n.class_type === "LoadAudio" && n.inputs && n.inputs.audio === token);
      if (!audId) continue;
      list.push({
        key: `ref_audio_${idx}`,
        label: `参考音频 ${idx + 1}`,
        type: "audio",
        role: "audio",
        exposure: "port",
        optional: true,
        source: { nodeId: audId, field: "audio" },
        defaultValue: token,
      });
    }
  } else {
    if (firstImgId) {
      list.push({
        key: "first_frame",
        label: "首帧图像",
        type: "image",
        role: "image",
        exposure: "port",
        optional: true,
        source: { nodeId: firstImgId, field: "image" },
        defaultValue: "__optional_first_frame__",
      });
    }
    if (lastImgId) {
      list.push({
        key: "last_frame",
        label: "末帧图像",
        type: "image",
        role: "image",
        exposure: "port",
        optional: true,
        source: { nodeId: lastImgId, field: "image" },
        defaultValue: "__optional_last_frame__",
      });
    }
  }
  if (loraId) {
    const defStr =
      preset && preset.params && Array.isArray(preset.params.loras) && preset.params.loras[0]
        ? Number(preset.params.loras[0].strength) || 1.0
        : 1.0;
    list.push({
      key: "lora_strength",
      label: "LoRA 强度",
      type: "number",
      role: "lora_strength",
      exposure: "panel",
      min: 0,
      max: 2,
      step: 0.05,
      source: { nodeId: loraId, field: "strength_model" },
      defaultValue: defStr,
    });
  }
  if (h3Id) {
    const h3In = (graph[h3Id] && graph[h3Id].inputs) || {};
    const defW = Number.isFinite(Number(h3In.width)) ? Number(h3In.width) : 832;
    const defH = Number.isFinite(Number(h3In.height)) ? Number(h3In.height) : 480;
    const defLen = Number.isFinite(Number(h3In.length)) ? Number(h3In.length) : 124;
    const defRefSz = String(h3In.ref_image_size || "match").trim() || "match";
    list.push(
      {
        key: "width",
        label: "宽度",
        type: "number",
        role: "width",
        exposure: "panel",
        min: 256,
        max: 2560,
        step: 32,
        source: { nodeId: h3Id, field: "width" },
        defaultValue: defW,
      },
      {
        key: "height",
        label: "高度",
        type: "number",
        role: "height",
        exposure: "panel",
        min: 256,
        max: 2560,
        step: 32,
        source: { nodeId: h3Id, field: "height" },
        defaultValue: defH,
      },
      {
        key: "length",
        label: "视频帧数",
        type: "number",
        role: "length",
        exposure: "panel",
        min: 22,
        max: 362,
        step: 17,
        source: { nodeId: h3Id, field: "length" },
        defaultValue: defLen,
      },
    );
    if (isR2v) {
      list.push({
        key: "ref_image_size",
        label: "参考图尺寸",
        type: "enum",
        role: "ref_image_size",
        exposure: "panel",
        options: ["match", "max"],
        source: { nodeId: h3Id, field: "ref_image_size" },
        defaultValue: defRefSz,
      });
    }
  }
  if (schedId) {
    const defSteps = preset && preset.params && preset.params.steps ? Number(preset.params.steps) : 20;
    const defScheduler = (preset && preset.params && preset.params.scheduler) || "simple";
    const defDenoise = preset && preset.params && preset.params.denoise != null ? Number(preset.params.denoise) : 1;
    list.push(
      {
        key: "steps",
        label: "采样步数",
        type: "number",
        role: "steps",
        exposure: "panel",
        min: 1,
        max: 60,
        step: 1,
        source: { nodeId: schedId, field: "steps" },
        defaultValue: defSteps,
      },
      {
        key: "scheduler",
        label: "调度器",
        type: "enum",
        role: "scheduler",
        exposure: "panel",
        options: ["simple", "normal", "karras", "exp"],
        source: { nodeId: schedId, field: "scheduler" },
        defaultValue: defScheduler,
      },
      {
        key: "denoise",
        label: "去噪 denoise",
        type: "number",
        role: "denoise",
        exposure: "panel",
        min: 0,
        max: 1,
        step: 0.01,
        source: { nodeId: schedId, field: "denoise" },
        defaultValue: defDenoise,
      },
    );
  }
  if (samplerId) {
    const sampIn = (graph[samplerId] && graph[samplerId].inputs) || {};
    const defSampler = String(
      (preset && preset.params && preset.params.sampler) || sampIn.sampler_name || "res_multistep",
    ).trim() || "res_multistep";
    list.push({
      key: "sampler",
      label: "采样器",
      type: "enum",
      role: "sampler",
      exposure: "panel",
      options: ["res_multistep", "er_sde", "euler", "euler_ancestral", "dpmpp_2m", "dpmpp_2m_sde", "dpmpp_3m_sde", "dpmpp_sde"],
      source: { nodeId: samplerId, field: "sampler_name" },
      defaultValue: defSampler,
    });
  }
  if (shiftId) {
    list.push(
      {
        key: "shift_video",
        label: "视频位移 shift",
        type: "number",
        role: "shift_video",
        exposure: "panel",
        min: 0.01,
        max: 100,
        step: 0.1,
        source: { nodeId: shiftId, field: "shift_video" },
        defaultValue: 12,
      },
      {
        key: "shift_audio",
        label: "音频位移 shift",
        type: "number",
        role: "shift_audio",
        exposure: "panel",
        min: 0.01,
        max: 100,
        step: 0.1,
        source: { nodeId: shiftId, field: "shift_audio" },
        defaultValue: 3,
      },
    );
  }
  if (createVidId) {
    list.push(
      {
        key: "fps",
        label: "帧率 fps",
        type: "number",
        role: "fps",
        exposure: "panel",
        min: 1,
        max: 60,
        step: 1,
        source: { nodeId: createVidId, field: "fps" },
        defaultValue: 24,
      },
      {
        key: "bit_depth",
        label: "位深",
        type: "number",
        role: "bit_depth",
        exposure: "panel",
        min: 8,
        max: 16,
        step: 8,
        source: { nodeId: createVidId, field: "bit_depth" },
        defaultValue: 8,
      },
    );
  }
  if (saveVidId) {
    list.push(
      {
        key: "video_format",
        label: "封装格式",
        type: "enum",
        role: "video_format",
        exposure: "panel",
        options: ["auto", "mp4", "webm"],
        source: { nodeId: saveVidId, field: "format" },
        defaultValue: "auto",
      },
      {
        key: "video_codec",
        label: "编解码",
        type: "enum",
        role: "video_codec",
        exposure: "panel",
        options: ["auto", "h264", "vp9"],
        source: { nodeId: saveVidId, field: "codec" },
        defaultValue: "auto",
      },
    );
  }
  if (easyId) {
    const easyIn = (graph[easyId] && graph[easyId].inputs) || {};
    const defReuse = Number.isFinite(Number(easyIn.reuse_threshold)) ? Number(easyIn.reuse_threshold) : 0.08;
    const defEasyStart = Number.isFinite(Number(easyIn.start_percent)) ? Number(easyIn.start_percent) : 0.3;
    const defEasyEnd = Number.isFinite(Number(easyIn.end_percent)) ? Number(easyIn.end_percent) : 0.9;
    list.push(
      {
        key: "easy_reuse",
        label: "easyReuse (0=关)",
        type: "number",
        role: "easy_reuse",
        exposure: "panel",
        min: 0,
        max: 0.2,
        step: 0.01,
        source: { nodeId: easyId, field: "reuse_threshold" },
        defaultValue: defReuse,
      },
      {
        key: "easy_start",
        label: "easyStart%",
        type: "number",
        role: "easy_start",
        exposure: "panel",
        min: 0.15,
        max: 0.6,
        step: 0.01,
        source: { nodeId: easyId, field: "start_percent" },
        defaultValue: defEasyStart,
      },
      {
        key: "easy_end",
        label: "easyEnd%",
        type: "number",
        role: "easy_end",
        exposure: "panel",
        min: 0.6,
        max: 1,
        step: 0.01,
        source: { nodeId: easyId, field: "end_percent" },
        defaultValue: defEasyEnd,
      },
    );
  }
  if (lowVramId) {
    const lowIn = (graph[lowVramId] && graph[lowVramId].inputs) || {};
    const defHeads = Number.isFinite(Number(lowIn.head_chunks)) ? Number(lowIn.head_chunks) : 2;
    list.push({
      key: "low_vram_head_chunks",
      label: "LowVRAM head_chunks",
      type: "number",
      role: "low_vram_head_chunks",
      exposure: "panel",
      min: 1,
      max: 64,
      step: 1,
      source: { nodeId: lowVramId, field: "head_chunks" },
      defaultValue: defHeads,
    });
  }
  if (chunkFfnId) {
    const ffnIn = (graph[chunkFfnId] && graph[chunkFfnId].inputs) || {};
    const defChunks = Number.isFinite(Number(ffnIn.chunks)) ? Number(ffnIn.chunks) : 2;
    const defSeq = Number.isFinite(Number(ffnIn.seq_threshold)) ? Number(ffnIn.seq_threshold) : 24576;
    list.push(
      {
        key: "chunk_ffn_chunks",
        label: "ChunkFFN chunks",
        type: "number",
        role: "chunk_ffn_chunks",
        exposure: "panel",
        min: 1,
        max: 32,
        step: 1,
        source: { nodeId: chunkFfnId, field: "chunks" },
        defaultValue: defChunks,
      },
      {
        key: "chunk_ffn_seq_threshold",
        label: "ChunkFFN seq_threshold",
        type: "number",
        role: "chunk_ffn_seq_threshold",
        exposure: "panel",
        min: 256,
        max: 65536,
        step: 1,
        source: { nodeId: chunkFfnId, field: "seq_threshold" },
        defaultValue: defSeq,
      },
    );
  }
  if (sageId) {
    list.push(
      {
        key: "sage_attention",
        label: "Sage Attention",
        type: "enum",
        role: "sage_attention",
        exposure: "panel",
        options: ["auto", "disabled", "triton", "cuda"],
        source: { nodeId: sageId, field: "sage_attention" },
        defaultValue: "auto",
      },
      {
        key: "sage_compile",
        label: "Sage 编译",
        type: "boolean",
        role: "sage_compile",
        exposure: "panel",
        source: { nodeId: sageId, field: "allow_compile" },
        defaultValue: false,
      },
    );
  }
  if (attnBackendId) {
    const abIn = (graph[attnBackendId] && graph[attnBackendId].inputs) || {};
    const defAttnBackend = String(abIn.attention || "comfy kitchen attention").trim() || "comfy kitchen attention";
    list.push({
      key: "attention_backend",
      label: "注意力后端",
      type: "enum",
      role: "attention_backend",
      exposure: "panel",
      options: ["comfy kitchen attention", "pytorch attention"],
      source: { nodeId: attnBackendId, field: "attention" },
      defaultValue: defAttnBackend,
    });
  }
  if (sparseId) {
    const spIn = (graph[sparseId] && graph[sparseId].inputs) || {};
    const defTau = Number.isFinite(Number(spIn["selection.tau"])) ? Number(spIn["selection.tau"]) : 1.3;
    const defMinTok = Number.isFinite(Number(spIn.min_tokens)) ? Number(spIn.min_tokens) : 12288;
    const defStart = Number.isFinite(Number(spIn.start_percent)) ? Number(spIn.start_percent) : 0.2;
    const defExtra = Number.isFinite(Number(spIn.extra_tokens)) ? Number(spIn.extra_tokens) : 256;
    list.push(
      {
        key: "sparse_attn_tau",
        label: "Sol-Attn 稀疏阈值 tau",
        type: "number",
        role: "sparse_attn_tau",
        exposure: "panel",
        min: 0.5,
        max: 3,
        step: 0.05,
        source: { nodeId: sparseId, field: "selection.tau" },
        defaultValue: defTau,
      },
      {
        key: "sparse_attn_start",
        label: "Sol-Attn 起始步比",
        type: "number",
        role: "sparse_attn_start",
        exposure: "panel",
        min: 0,
        max: 1,
        step: 0.01,
        source: { nodeId: sparseId, field: "start_percent" },
        defaultValue: defStart,
      },
      {
        key: "sparse_attn_extra_tokens",
        label: "Sol-Attn 额外稠密 tokens",
        type: "number",
        role: "sparse_attn_extra_tokens",
        exposure: "panel",
        min: 0,
        max: 256,
        step: 16,
        source: { nodeId: sparseId, field: "extra_tokens" },
        defaultValue: defExtra,
      },
      {
        key: "sparse_attn_min_tokens",
        label: "稀疏注意力启用阈值 tokens",
        type: "number",
        role: "sparse_attn_min_tokens",
        exposure: "panel",
        min: 0,
        max: 262144,
        step: 512,
        source: { nodeId: sparseId, field: "min_tokens" },
        defaultValue: defMinTok,
      },
    );
  }
  if (noiseId) {
    list.push({
      key: "seed",
      label: "随机种子",
      type: "seed",
      role: "seed",
      exposure: "panel",
      source: { nodeId: noiseId, field: "noise_seed" },
      defaultValue: 0,
    });
  }
  return list;
}

/** 构造「吃猪侠本地单采流」API 图（源自 H3_TestWorkflow：15 步高密度渐进 ManualSigmas + ER-SDE + 保守档 EasyCache + Comfy Kitchen + Sol-Attn + 双 VRAM_Debug 卸模型栅栏 + 全 R2V 可选槽） */
function buildCzxSinglePassGraph(uploadedStub, params) {
  const stub = uploadedStub && typeof uploadedStub === "object" ? uploadedStub : {};
  const p = params && typeof params === "object" ? params : {};
  const refs = Array.isArray(stub.refs) ? stub.refs : [];
  const videos = Array.isArray(stub.videos) ? stub.videos : [];
  const audios = Array.isArray(stub.audios) ? stub.audios : [];

  const nodes = {
    "127": {
      class_type: "UNETLoader",
      inputs: {
        weight_dtype: "default",
        unet_name: "Cobijada_H3_Hybrid_Uncensored_pruned_hybrid_int8_convrot_pruned.safetensors",
      },
    },
    "232": {
      class_type: "CLIPLoader",
      inputs: {
        clip_name: "qwen3vl_32b_minimax_h3_ultra_uncensored_heretic_int8_convrot.safetensors",
        type: "minimax",
        device: "default",
      },
    },
    "234": {
      class_type: "VAELoader",
      inputs: {
        vae_name: "minimax_h3_video_vae_fp16.safetensors",
      },
    },
    "235": {
      class_type: "VAELoader",
      inputs: {
        vae_name: "minimax_h3_audio_vae_fp32.safetensors",
      },
    },
    "166": {
      class_type: "EasyCache",
      inputs: {
        model: ["127", 0],
        reuse_threshold: 0.08,
        start_percent: 0.35,
        end_percent: 0.9,
        verbose: false,
      },
    },
    "155": {
      class_type: "MiniMaxChunkFeedForward",
      inputs: {
        model: ["166", 0],
        chunks: 2,
        seq_threshold: 24576,
      },
    },
    "156": {
      class_type: "ModelAttentionBackend",
      inputs: {
        model: ["155", 0],
        attention: "comfy kitchen attention",
      },
    },
    "165": {
      class_type: "BlockSparseAttention",
      inputs: {
        model: ["156", 0],
        selection: "Sol-Attn (adaptive tau)",
        "selection.tau": 1.45,
        start_percent: 0.1,
        end_percent: 1,
        dense_blocks: "",
        min_tokens: 12288,
        extra_tokens: 128,
        sink_conditioning: "exact_kv_and_rows",
        verbose: false,
      },
    },
  };

  const h3Inputs = {
    clip: ["232", 0],
    vae: ["234", 0],
    audio_vae: ["235", 0],
    prompt: "",
    width: Number.isFinite(Number(p.width)) ? Number(p.width) : 1280,
    height: Number.isFinite(Number(p.height)) ? Number(p.height) : 704,
    length: Number.isFinite(Number(p.length)) ? Number(p.length) : 124,
    ref_image_size: String(p.refImageSize || "match"),
  };

  refs.slice(0, 3).forEach((tok, idx) => {
    const imgId = String(199 + idx);
    nodes[imgId] = {
      class_type: "LoadImage",
      inputs: {
        image: String(tok || `__optional_ref_image_${idx}__`),
      },
    };
    h3Inputs[`ref_image_${idx}`] = [imgId, 0];
  });

  videos.slice(0, 3).forEach((tok, idx) => {
    const vidId = String(202 + idx * 2);
    const compId = String(203 + idx * 2);
    nodes[vidId] = {
      class_type: "LoadVideo",
      inputs: {
        file: String(tok || `__optional_ref_video_${idx}__`),
      },
    };
    nodes[compId] = {
      class_type: "GetVideoComponents",
      inputs: {
        video: [vidId, 0],
      },
    };
    h3Inputs[`ref_video_${idx}`] = [compId, 0];
    h3Inputs[`ref_video_audio_${idx}`] = [compId, 1];
  });

  audios.slice(0, 3).forEach((tok, idx) => {
    const audId = String(208 + idx);
    nodes[audId] = {
      class_type: "LoadAudio",
      inputs: {
        audio: String(tok || `__optional_ref_audio_${idx}__`),
      },
    };
    h3Inputs[`ref_audio_${idx}`] = [audId, 0];
  });

  nodes["136"] = {
    class_type: "MiniMaxH3ReferenceToVideo",
    inputs: h3Inputs,
  };
  nodes["250"] = {
    class_type: "VRAM_Debug",
    inputs: {
      empty_cache: true,
      gc_collect: true,
      unload_all_models: true,
      any_input: ["136", 0],
    },
  };
  nodes["126"] = {
    class_type: "BasicGuider",
    inputs: {
      model: ["165", 0],
      conditioning: ["250", 0],
    },
  };
  nodes["123"] = {
    class_type: "KSamplerSelect",
    inputs: {
      sampler_name: String(p.sampler || "er_sde"),
    },
  };
  nodes["129"] = {
    class_type: "RandomNoise",
    inputs: {
      noise_seed: 0,
    },
  };
  nodes["255"] = {
    class_type: "ManualSigmas",
    inputs: {
      sigmas: "1, 0.99, 0.975, 0.95, 0.915, 0.87, 0.81, 0.735, 0.645, 0.545, 0.435, 0.325, 0.22, 0.13, 0.055, 0",
    },
    _meta: {
      title: "高密度渐进式 Sigma 采样{CZX}",
    },
  };
  nodes["125"] = {
    class_type: "SamplerCustomAdvanced",
    inputs: {
      noise: ["129", 0],
      guider: ["126", 0],
      sampler: ["123", 0],
      sigmas: ["255", 0],
      latent_image: ["136", 1],
    },
  };
  nodes["251"] = {
    class_type: "VRAM_Debug",
    inputs: {
      empty_cache: true,
      gc_collect: true,
      unload_all_models: true,
      any_input: ["125", 0],
    },
  };
  nodes["122"] = {
    class_type: "VAEDecode",
    inputs: {
      samples: ["251", 0],
      vae: ["234", 0],
    },
  };
  nodes["121"] = {
    class_type: "VAEDecodeAudio",
    inputs: {
      samples: ["251", 0],
      vae: ["235", 0],
    },
  };
  nodes["256"] = {
    class_type: "CreateVideo",
    inputs: {
      images: ["122", 0],
      fps: 24,
      bit_depth: 8,
      audio: ["121", 0],
    },
    _meta: {
      title: "合成视频",
    },
  };
  nodes["148"] = {
    class_type: "SaveVideo",
    inputs: {
      video: ["256", 0],
      filename_prefix: "video/MiniMax_H3_CZX",
      format: "auto",
      codec: "auto",
    },
  };

  return nodes;
}

/** 构造可注册到 H3WorkflowLibrary.builtins 的社区模板列表 */
function buildCommunityBuiltinTemplates(graphFactory) {
  if (typeof graphFactory !== "function") {
    throw new TypeError("buildCommunityBuiltinTemplates requires graphFactory(params, uploaded)");
  }
  return COMMUNITY_PRESETS.map((p) => {
    const uploadedStub =
      p.mode === "r2v"
        ? {
            refs: [
              "__optional_ref_image_0__",
              "__optional_ref_image_1__",
              "__optional_ref_image_2__",
            ],
            videos: [
              "__optional_ref_video_0__",
              "__optional_ref_video_1__",
              "__optional_ref_video_2__",
            ],
            audios: [
              "__optional_ref_audio_0__",
              "__optional_ref_audio_1__",
              "__optional_ref_audio_2__",
            ],
            masterAudio: "__optional_master_audio__",
          }
        : {
            first: "__optional_first_frame__",
            last: "__optional_last_frame__",
          };
    const graph =
      p.graphKind === "wuxian_v2"
        ? wuxianV2.buildWuxianV2Graph(p.wuxianVariant, uploadedStub, p.params)
        : p.graphKind === "czx_single_pass"
          ? buildCzxSinglePassGraph(uploadedStub, p.params)
          : graphFactory(
              JSON.parse(JSON.stringify(Object.assign({ optionalFrames: true }, p.params))),
              uploadedStub,
            );
    return {
      id: p.id,
      mode: p.mode,
      title: p.title,
      notes: p.notes,
      requiredModels: p.requiredModels.slice(),
      defaultParams:
        p.graphKind === "wuxian_v2"
          ? wuxianV2.buildWuxianDefaultParams(graph, p)
          : buildPresetDefaultParams(graph, p),
      presetMeta: {
        category: p.category,
        categoryLabel: p.categoryLabel,
        triggerWords: p.triggerWords.slice(),
      },
      graph,
    };
  });
}

/** 扫描 API 图与可选显式列表，提取其中涉及的已知社区额外模型规格 */
function resolveRequiredModelsForGraph(graph, explicitList) {
  const keys = [];
  const seen = new Set();
  const addKey = (raw) => {
    const name = String(raw == null ? "" : raw).trim();
    if (!name) return;
    const base = path.basename(name.replace(/\\/g, "/")).toLowerCase();
    const hit = MODEL_BY_LOWER.get(base);
    if (hit && !seen.has(hit.key)) {
      seen.add(hit.key);
      keys.push(hit);
    }
  };

  if (Array.isArray(explicitList)) {
    for (const item of explicitList) {
      addKey(typeof item === "string" ? item : item && (item.key || item.filename));
    }
  }
  if (graph && typeof graph === "object" && !Array.isArray(graph)) {
    for (const node of Object.values(graph)) {
      if (!node || typeof node !== "object" || !node.inputs || typeof node.inputs !== "object") continue;
      const meta = node._meta && typeof node._meta === "object" ? node._meta : null;
      if (meta && meta.mtnode_optional_t8 === true) continue;
      if (meta && meta.mtnode_optional_lora === true) {
        if (meta.mtnode_fallback_lora) addKey(meta.mtnode_fallback_lora);
        continue;
      }
      for (const field of Object.keys(node.inputs)) {
        if (!MODEL_FIELD_NAMES.has(field)) continue;
        const val = node.inputs[field];
        if (typeof val === "string") addKey(val);
      }
    }
  }
  return keys;
}

/** 校验 .safetensors 文件完整性（字节下限 + little-endian uint64 JSON 头长度 + 首字节 '{'） */
function isValidSafetensorsFile(filePath, minBytes) {
  try {
    const st = fs.statSync(filePath);
    const floor = Number.isFinite(Number(minBytes)) && Number(minBytes) > 0 ? Number(minBytes) : 1024;
    if (!st.isFile() || st.size < floor || st.size < 16) return false;
    const fd = fs.openSync(filePath, "r");
    try {
      const buf = Buffer.alloc(9);
      const n = fs.readSync(fd, buf, 0, 9, 0);
      if (n < 9) return false;
      const headerLen = buf.readBigUInt64LE(0);
      if (headerLen <= 0n || headerLen > BigInt(DEFAULT_MAX_SAFE_HEADER_BYTES)) return false;
      if (BigInt(st.size) < 8n + headerLen) return false;
      return buf[8] === 0x7b; // '{'
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

/** 在 models/<subdir> 下定位已安装的合法模型文件（优先直连路径，再递归扫描子目录如 text_encoders/MiniMax-H3） */
function findInstalledModelFile(modelsRoot, subdir, filename, minBytes) {
  if (!modelsRoot || !subdir || !filename) return "";
  const direct = path.join(modelsRoot, subdir, filename);
  if (isValidSafetensorsFile(direct, minBytes)) return direct;
  const subRoot = path.join(modelsRoot, subdir);
  const targetLow = String(filename).toLowerCase();
  const walk = (dir, depth) => {
    if (depth > 4) return "";
    let ents;
    try {
      ents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return "";
    }
    for (const ent of ents) {
      if (!ent || !ent.name || ent.name.startsWith(".") || ent.name === "_ms_cache") continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        const hit = walk(full, depth + 1);
        if (hit) return hit;
      } else if (ent.isFile() && ent.name.toLowerCase() === targetLow) {
        if (isValidSafetensorsFile(full, minBytes)) return full;
      }
    }
    return "";
  };
  return walk(subRoot, 0);
}

/** 检查指定工作流 / 图中所依赖的社区模型在本地 ComfyUI/models 的安装情况 */
function inspectRequiredModels(comfyModelsDir, modelKeysOrGraph, explicitList) {
  const modelsRoot = comfyModelsDir ? path.resolve(String(comfyModelsDir)) : "";
  let specs = [];
  if (Array.isArray(modelKeysOrGraph)) {
    specs = resolveRequiredModelsForGraph(null, modelKeysOrGraph);
  } else if (typeof modelKeysOrGraph === "string") {
    const preset = getCommunityPreset(modelKeysOrGraph);
    specs = preset
      ? resolveRequiredModelsForGraph(null, preset.requiredModels)
      : resolveRequiredModelsForGraph(null, [modelKeysOrGraph]);
  } else {
    specs = resolveRequiredModelsForGraph(modelKeysOrGraph, explicitList);
  }

  let totalBytes = 0;
  let missingBytes = 0;
  const items = specs.map((spec) => {
    const foundPath = modelsRoot ? findInstalledModelFile(modelsRoot, spec.subdir, spec.filename, spec.minBytes) : "";
    const destPath = foundPath || (modelsRoot ? path.join(modelsRoot, spec.subdir, spec.filename) : "");
    const installed = !!foundPath;
    const partialBytes = !installed && destPath ? assetDl.safeStatSize(destPath + ".part") : 0;
    totalBytes += Number(spec.sizeBytes) || 0;
    if (!installed) missingBytes += Number(spec.sizeBytes) || 0;
    return {
      key: spec.key,
      filename: spec.filename,
      subdir: spec.subdir,
      repo: spec.repo,
      sizeBytes: spec.sizeBytes,
      sizeLabel: spec.sizeLabel,
      description: spec.description,
      destPath,
      installed,
      partialBytes,
      sources: resolveModelSources(spec),
    };
  });

  return {
    ready: items.every((it) => it.installed),
    totalBytes,
    missingBytes,
    items,
  };
}

function makeAbortError() {
  const err = new Error("cancelled");
  err.code = "ABORT_ERR";
  err.name = "AbortError";
  return err;
}

async function downloadSingleModel(spec, comfyModelsDir, opts) {
  const safeSubdir = sanitizeSingleFileName(spec.subdir || "loras");
  const safeFilename = sanitizeSingleFileName(spec.filename);
  if (!safeSubdir || !safeFilename) {
    throw new Error(`非法模型路径参数：${spec.subdir}/${spec.filename}`);
  }
  const existingPath = findInstalledModelFile(comfyModelsDir, safeSubdir, safeFilename, spec.minBytes);
  if (existingPath) {
    const sz = assetDl.safeStatSize(existingPath);
    return { skipped: true, destPath: existingPath, provider: "local", receivedBytes: sz, totalBytes: sz, resumedFromBytes: 0 };
  }
  const targetDir = path.join(comfyModelsDir, safeSubdir);
  const destPath = path.join(targetDir, safeFilename);
  const sources = resolveModelSources(spec);
  if (!sources.length) {
    throw new Error(`模型 ${safeFilename} 没有可用的镜像源配置`);
  }
  return assetDl.downloadResumableFile({
    sources,
    destPath,
    partPath: destPath + ".part",
    minBytes: spec.minBytes,
    expectedBytes: spec.sizeBytes,
    validateFile: (fp) => isValidSafetensorsFile(fp, spec.minBytes),
    signal: opts && opts.signal,
    fetchImpl: opts && opts.fetchImpl,
    stallTimeoutMs: (opts && opts.stallTimeoutMs) || 30000,
    onProgress: opts && opts.onProgress,
    onLog: opts && opts.onLog,
    meta: {
      kind: "model",
      index: (opts && opts.index) || 1,
      total: (opts && opts.total) || 1,
    },
  });
}

/**
 * 批量检查并下载缺失的社区额外模型（支持去重并发 + 多监听进度订阅 + 断点续传 + 多镜像自动回退）
 */
async function ensureModelsDownloaded({ comfyModelsDir, models, onProgress, onLog, signal, fetchImpl, stallTimeoutMs } = {}) {
  const root = String(comfyModelsDir || "").trim();
  if (!root) {
    return {
      ok: false,
      error: "comfy_models_dir_missing",
      message: "ComfyUI models 目录未定位（请先安装并配置 MiniMax H3 插件目录）",
    };
  }
  const checked = inspectRequiredModels(root, models);
  const downloaded = [];
  const skipped = [];
  const missing = checked.items.filter((it) => !it.installed);
  for (const it of checked.items) {
    if (it.installed) skipped.push(it.filename);
  }

  let idx = 0;
  for (const item of missing) {
    idx++;
    const spec = COMMUNITY_MODELS[item.key] || item;
    try {
      const r = await downloadSingleModel(spec, root, {
        onProgress,
        onLog,
        signal,
        fetchImpl,
        stallTimeoutMs,
        index: idx,
        total: missing.length,
      });
      if (r && r.skipped) {
        if (!skipped.includes(item.filename)) skipped.push(item.filename);
      } else if (r) {
        downloaded.push({ filename: item.filename, provider: r.provider, destPath: r.destPath });
      }
    } catch (err) {
      const msg = String((err && err.message) || err);
      const aborted = (signal && signal.aborted) || assetDl.isAbortError(err);
      return {
        ok: false,
        error: aborted ? "cancelled" : "model_download_failed",
        paused: aborted,
        resumable: true,
        message: aborted ? "已暂停模型下载，断点进度已保留" : msg,
        downloaded,
        skipped,
        items: inspectRequiredModels(root, models).items,
      };
    }
  }

  const finalCheck = inspectRequiredModels(root, models);
  return {
    ok: finalCheck.ready,
    downloaded,
    skipped,
    items: finalCheck.items,
  };
}

module.exports = {
  COMMUNITY_MODELS,
  COMMUNITY_PRESETS,
  resolveModelSources,
  getCommunityPreset,
  buildCommunityBuiltinTemplates,
  resolveRequiredModelsForGraph,
  isValidSafetensorsFile,
  inspectRequiredModels,
  ensureModelsDownloaded,
};
