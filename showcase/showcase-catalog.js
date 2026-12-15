"use strict";
/**
 * MTNode 展示区分类目录与安全参数提取真源（纯 Node CommonJS，零依赖，前后端/测试共用）。
 */

const USER_CATEGORY_QUOTA = 100;

const CATEGORIES = Object.freeze([
  { id: "image", label: "图像", icon: "🖼", desc: "文生图 / 图生图 / 局部重绘" },
  { id: "video", label: "视频", icon: "🎬", desc: "视频生成 / 数字人 / 超分补帧" },
  { id: "speech", label: "语音", icon: "🎙", desc: "语音合成 / 音色克隆" },
  { id: "music", label: "音乐", icon: "🎵", desc: "音乐创作 / 旋律引导" },
]);

const CATEGORY_MAP = new Map(CATEGORIES.map((c) => [c.id, c]));

const NODES = Object.freeze([
  /* ── 图像（本地模型） ── */
  {
    kind: "qwenimage_gen",
    category: "image",
    cloud: false,
    canvasPublishable: true,
    label: "Qwen Image 2.1",
    shortLabel: "Qwen 2.1",
    outputKind: "image",
    comfyPluginId: "qwen-image-local",
    workflows: [
      { key: "builtin:turbo_8", label: "Turbo 8步", builtin: true },
      { key: "builtin:int8_40", label: "INT8 40步", builtin: true },
      { key: "builtin:ref_edit", label: "多参考图编辑", builtin: true },
      { key: "builtin:mask_inpaint", label: "蒙版重绘", builtin: true },
    ],
  },
  {
    kind: "flux3klein_gen",
    category: "image",
    cloud: false,
    canvasPublishable: true,
    label: "FLUX 3 Klein",
    shortLabel: "FLUX 3",
    outputKind: "image",
    comfyPluginId: "flux3-klein-local",
    workflows: [
      { key: "builtin:fp8", label: "FP8 标准", builtin: true },
      { key: "builtin:bf16", label: "BF16 全精度", builtin: true },
      { key: "builtin:ref_edit", label: "多参考图编辑", builtin: true },
      { key: "builtin:mask_inpaint", label: "蒙版重绘", builtin: true },
    ],
  },
  {
    kind: "krea2_gen",
    category: "image",
    cloud: false,
    canvasPublishable: true,
    label: "Krea 2",
    shortLabel: "Krea 2",
    outputKind: "image",
    comfyPluginId: "krea2-local",
    workflows: [
      { key: "builtin:turbo", label: "Turbo 快速", builtin: true },
      { key: "builtin:hires", label: "Hires 二阶段精修", builtin: true },
      { key: "builtin:raw", label: "RAW 40步", builtin: true },
      { key: "builtin:style_ref", label: "风格 / 角色参考", builtin: true },
      { key: "builtin:loras", label: "多 LoRA 组合", builtin: true },
    ],
  },
  {
    kind: "mossimage_gen",
    category: "image",
    cloud: false,
    canvasPublishable: true,
    label: "MOSS Image",
    shortLabel: "MOSS Image",
    outputKind: "image",
    comfyPluginId: "moss-image-local",
    workflows: [
      { key: "builtin:standard", label: "标准出图", builtin: true },
      { key: "builtin:hires_tsr", label: "Hires+TSR 精修", builtin: true },
      { key: "builtin:pro_tsr", label: "Pro-TSR 电影光影", builtin: true },
      { key: "builtin:edit_r64", label: "Edit r64 多图编辑", builtin: true },
    ],
  },
  {
    kind: "image_upscale",
    category: "image",
    cloud: false,
    canvasPublishable: true,
    label: "超分辨率节点（SeedVR2）",
    shortLabel: "图像超分",
    outputKind: "image",
    comfyPluginId: "image-upscale-local",
    workflows: [
      { key: "builtin:4k", label: "4K 超高分辨率", builtin: true },
      { key: "builtin:2k", label: "2K 高清", builtin: true },
      { key: "builtin:2x", label: "2× 超分", builtin: true },
      { key: "builtin:4x", label: "4× 超分", builtin: true },
    ],
  },
  /* ── 图像（云模型：仅可通过展示区页面添加） ── */
  {
    kind: "cloud:gpt-image",
    category: "image",
    cloud: true,
    canvasPublishable: false,
    reproduceNodeKind: "proc_image",
    label: "GPT-Image",
    shortLabel: "GPT-Image",
    outputKind: "image",
    workflows: [
      { key: "cloud:t2i", label: "文生图", builtin: true },
      { key: "cloud:i2i", label: "图生图参考", builtin: true },
      { key: "cloud:inpaint", label: "局部重绘", builtin: true },
    ],
  },
  {
    kind: "cloud:nanobanana",
    category: "image",
    cloud: true,
    canvasPublishable: false,
    label: "NanoBanana",
    shortLabel: "NanoBanana",
    outputKind: "image",
    workflows: [
      { key: "cloud:t2i", label: "文生图", builtin: true },
      { key: "cloud:multi_ref", label: "多图参考编辑", builtin: true },
      { key: "cloud:style_blend", label: "风格融合", builtin: true },
    ],
  },
  {
    kind: "cloud:midjourney",
    category: "image",
    cloud: true,
    canvasPublishable: false,
    label: "Midjourney",
    shortLabel: "Midjourney",
    outputKind: "image",
    workflows: [
      { key: "cloud:t2i", label: "文生图", builtin: true },
      { key: "cloud:img_prompt", label: "垫图参考", builtin: true },
      { key: "cloud:cref_sref", label: "角色 / 风格一致 (--cref / --sref)", builtin: true },
    ],
  },

  /* ── 视频（本地模型） ── */
  {
    kind: "video_gen",
    category: "video",
    cloud: false,
    canvasPublishable: true,
    label: "MiniMax-H3 视频",
    shortLabel: "H3 视频",
    outputKind: "video",
    comfyPluginId: "minimax-h3",
    workflows: [
      { key: "builtin:r2v", label: "R2V 多参考生成", builtin: true },
      { key: "builtin:fl2va", label: "FL2VA 首尾帧", builtin: true },
    ],
  },
  {
    kind: "infinitetalk_gen",
    category: "video",
    cloud: false,
    canvasPublishable: true,
    label: "InfiniteTalk 数字人",
    shortLabel: "InfiniteTalk",
    outputKind: "video",
    comfyPluginId: "infinitetalk-local",
    workflows: [
      { key: "builtin:i2v", label: "图像驱动 I2V", builtin: true },
      { key: "builtin:v2v", label: "视频口型替换 V2V", builtin: true },
    ],
  },
  {
    kind: "soulxflashhead_gen",
    category: "video",
    cloud: false,
    canvasPublishable: true,
    label: "SoulX 数字人",
    shortLabel: "SoulX",
    outputKind: "video",
    workflows: [
      { key: "builtin:fast", label: "快速 4步", builtin: true },
      { key: "builtin:high_steps", label: "高步数精绘", builtin: true },
    ],
  },
  {
    kind: "video_upscale",
    category: "video",
    cloud: false,
    canvasPublishable: true,
    label: "视频超分",
    shortLabel: "视频超分",
    outputKind: "video",
    workflows: [
      { key: "builtin:2x", label: "2× 超分", builtin: true },
      { key: "builtin:4x", label: "4× 超分", builtin: true },
    ],
  },
  {
    kind: "video_interp",
    category: "video",
    cloud: false,
    canvasPublishable: true,
    label: "视频补帧",
    shortLabel: "视频补帧",
    outputKind: "video",
    workflows: [
      { key: "builtin:2x", label: "2× 补帧", builtin: true },
      { key: "builtin:4x", label: "4× 补帧", builtin: true },
    ],
  },
  {
    kind: "remotion",
    category: "video",
    cloud: false,
    canvasPublishable: true,
    label: "Remotion 动效",
    shortLabel: "Remotion",
    outputKind: "video",
    workflows: [
      { key: "builtin:code", label: "代码动效", builtin: true },
    ],
  },
  /* ── 视频（云模型：仅可通过展示区页面添加） ── */
  {
    kind: "cloud:minimax-h3",
    category: "video",
    cloud: true,
    canvasPublishable: false,
    reproduceNodeKind: "video_gen",
    label: "Minimax H3",
    shortLabel: "Minimax H3",
    outputKind: "video",
    workflows: [
      { key: "cloud:t2v", label: "文生视频", builtin: true },
      { key: "cloud:fl", label: "首尾帧", builtin: true },
      { key: "cloud:subject_ref", label: "主体参考", builtin: true },
    ],
  },
  {
    kind: "cloud:seedance",
    category: "video",
    cloud: true,
    canvasPublishable: false,
    label: "Seedance",
    shortLabel: "Seedance",
    outputKind: "video",
    workflows: [
      { key: "cloud:t2v", label: "文生视频", builtin: true },
      { key: "cloud:i2v", label: "图生视频", builtin: true },
      { key: "cloud:fl_camera", label: "首尾帧运镜", builtin: true },
    ],
  },
  {
    kind: "cloud:happywan",
    category: "video",
    cloud: true,
    canvasPublishable: false,
    reproduceNodeKind: "proc_video",
    label: "HappyWan",
    shortLabel: "HappyWan",
    outputKind: "video",
    workflows: [
      { key: "cloud:t2v", label: "文生视频", builtin: true },
      { key: "cloud:fl", label: "首尾帧", builtin: true },
      { key: "cloud:multi_ref", label: "多参考生成", builtin: true },
    ],
  },
  {
    kind: "cloud:kling",
    category: "video",
    cloud: true,
    canvasPublishable: false,
    label: "Kling",
    shortLabel: "Kling",
    outputKind: "video",
    workflows: [
      { key: "cloud:t2v", label: "文生视频", builtin: true },
      { key: "cloud:i2v", label: "图生视频", builtin: true },
      { key: "cloud:fl_camera", label: "首尾帧 / 运镜控制", builtin: true },
    ],
  },

  /* ── 语音 ── */
  {
    kind: "breeze_gen",
    category: "speech",
    cloud: false,
    canvasPublishable: true,
    label: "Breeze TTS 2",
    shortLabel: "Breeze 语音",
    outputKind: "audio",
    workflows: [
      { key: "builtin:preset", label: "预设音色", builtin: true },
      { key: "builtin:clone", label: "参考音色克隆", builtin: true },
      { key: "builtin:instruct", label: "情绪指令控制", builtin: true },
    ],
  },
  {
    kind: "deepseek_tts",
    category: "speech",
    cloud: false,
    canvasPublishable: true,
    label: "DeepSeek TTS",
    shortLabel: "DeepSeek 语音",
    outputKind: "audio",
    workflows: [
      { key: "builtin:standard", label: "标准合成", builtin: true },
    ],
  },

  /* ── 音乐 ── */
  {
    kind: "yue_gen",
    category: "music",
    cloud: false,
    canvasPublishable: true,
    label: "YuE2 音乐生成",
    shortLabel: "YuE2 音乐",
    outputKind: "audio",
    workflows: [
      { key: "builtin:standard", label: "标准生成", builtin: true },
      { key: "builtin:cot_full", label: "Full CoT 思维链", builtin: true },
      { key: "builtin:abc_melody", label: "ABC 旋律引导", builtin: true },
    ],
  },
]);

const NODE_MAP = new Map(NODES.map((n) => [n.kind, n]));

function getCategory(id) {
  return CATEGORY_MAP.get(String(id || "").trim()) || null;
}

function getNodeSpec(kind) {
  return NODE_MAP.get(String(kind || "").trim()) || null;
}

function nodesForCategory(catId) {
  const c = String(catId || "").trim();
  return NODES.filter((n) => n.category === c);
}

/* ── 安全参数白名单（只保留生成相关标量参数，绝不收录 Key / Token / 本地绝对路径） ── */
const COMMON_SAFE_KEYS = [
  "model",
  "size",
  "ratio",
  "ratioBucket",
  "resTier",
  "width",
  "height",
  "seed",
  "rerollSeed",
  "steps",
  "numSteps",
  "cfgScale",
  "imgCfgScale",
  "denoise",
  "sampler",
  "scheduler",
  "vramMode",
  "workflowId",
  "workflowMode",
  "attempts",
];

const KIND_EXTRA_SAFE_KEYS = {
  proc_image: ["imgQuality", "imgBackground", "ratioLockOn", "ratioLockMode", "ratioPadFill", "ratioPadColor", "ratioLockExact", "bgRmOn", "bgRmTol", "bgRmSoft", "maskOn"],
  qwenimage_gen: ["precision", "int8Mode", "maskOn"],
  flux3klein_gen: ["precision", "bf16", "maskOn"],
  krea2_gen: ["hiresScale", "hiresSteps", "hiresDenoise", "loras", "styleWeight", "maskOn"],
  mossimage_gen: ["hiresScale", "proTsr", "editStrength", "loras", "maskOn"],
  video_gen: ["videoMode", "duration", "fps", "outputRes", "shiftVideo", "shiftAudio", "easyReuse", "easyStart", "easyEnd", "optEasyCache", "optSageAttn", "optLowVramAttn", "optChunkFfn", "optVramBarrier", "refImageSize", "bitDepth", "videoFormat", "videoCodec", "chainEnabled", "chainFrames", "chainDenoise", "sageMode"],
  infinitetalk_gen: ["talkMode", "duration", "fps", "outputRes"],
  soulxflashhead_gen: ["duration", "fps", "outputRes"],
  video_upscale: ["scale", "targetLongSide", "perBatch", "tile", "lowVram"],
  video_interp: ["multiplier", "batchSize", "scaleFactor", "precision", "clearCacheEvery"],
  remotion: ["duration", "fps", "bgColor"],
  proc_video: ["videoMediaMode", "videoDuration", "videoResolution", "videoRatio", "videoAudio", "videoOutputFormat", "videoWatermark", "videoReturnLastFrame", "videoTaskType", "videoShotType", "videoEnhancePrompt", "videoSeed", "videoExtraParams"],
  breeze_gen: ["voice", "voiceMode", "breezePreset", "breezeGroup", "ttsFormat", "instruction", "refText"],
  deepseek_tts: ["voice", "ttsFormat"],
  yue_gen: ["audioDuration", "style", "lyrics", "abc", "cot"],
};

const SENSITIVE_KEY_RE = /(apikey|api_key|token|secret|password|passwd|auth|cookie|credential|privatekey|filepath|localpath|savepath|outputpath|workspace|dirpath|maskpath|execpath|abspath)/i;

function looksLikeLocalPath(val) {
  if (typeof val !== "string") return false;
  const s = val.trim();
  if (!s) return false;
  if (/^[A-Za-z]:[\\/]/.test(s)) return true;
  if (/^\\\\[^\\]/.test(s)) return true;
  if (/^file:\/\//i.test(s)) return true;
  if (/^\/(?:Users|home|var|etc|opt|tmp|mnt|Volumes|root|data|app)\//i.test(s)) return true;
  return false;
}

function sanitizeScalar(v) {
  if (v == null) return undefined;
  const t = typeof v;
  if (t === "number") return Number.isFinite(v) ? v : undefined;
  if (t === "boolean") return v;
  if (t === "string") {
    const s = v.trim();
    if (!s || looksLikeLocalPath(s)) return undefined;
    return s.length > 4000 ? s.slice(0, 4000) : s;
  }
  return undefined;
}

function sanitizeWfParams(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (count >= 64) break;
    if (!k || SENSITIVE_KEY_RE.test(k)) continue;
    const sv = sanitizeScalar(v);
    if (sv !== undefined) {
      out[k] = sv;
      count++;
    }
  }
  return count > 0 ? out : undefined;
}

function sanitizeLoras(raw) {
  if (!Array.isArray(raw)) return undefined;
  const out = [];
  for (const it of raw.slice(0, 12)) {
    if (!it || typeof it !== "object") continue;
    const name = sanitizeScalar(it.name || it.lora || it.id);
    if (!name) continue;
    const item = { name };
    if (typeof it.weight === "number" && Number.isFinite(it.weight)) item.weight = it.weight;
    if (typeof it.strength === "number" && Number.isFinite(it.strength)) item.strength = it.strength;
    out.push(item);
  }
  return out.length ? out : undefined;
}

function sanitizeNodeParams(nodeKind, rawParams) {
  const src = rawParams && typeof rawParams === "object" ? rawParams : {};
  const isCloud = String(nodeKind || "").startsWith("cloud:");
  const allowed = new Set([...COMMON_SAFE_KEYS, ...(KIND_EXTRA_SAFE_KEYS[nodeKind] || [])]);
  const out = {};
  if (isCloud) {
    let count = 0;
    for (const [k, v] of Object.entries(src)) {
      if (count >= 48) break;
      if (!k || SENSITIVE_KEY_RE.test(k)) continue;
      if (k === "wfParams" && v && typeof v === "object") {
        const wp = sanitizeWfParams(v);
        if (wp) { out.wfParams = wp; count++; }
        continue;
      }
      const sv = sanitizeScalar(v);
      if (sv !== undefined) {
        out[k] = sv;
        count++;
      }
    }
    return out;
  }
  for (const k of allowed) {
    if (!Object.prototype.hasOwnProperty.call(src, k)) continue;
    if (SENSITIVE_KEY_RE.test(k)) continue;
    if (k === "loras") {
      const l = sanitizeLoras(src[k]);
      if (l) out.loras = l;
      continue;
    }
    const sv = sanitizeScalar(src[k]);
    if (sv !== undefined) out[k] = sv;
  }
  if (src.wfParams && typeof src.wfParams === "object") {
    const wp = sanitizeWfParams(src.wfParams);
    if (wp) out.wfParams = wp;
  }
  return out;
}

function extractWorkflowFromNode(node) {
  if (!node || typeof node !== "object") return { workflowKey: "", workflowLabel: "" };
  const kind = String(node.kind || "").trim();
  const wfId = String(node.workflowId || "").trim();
  if (wfId) {
    const title = String((node.wfMeta && node.wfMeta.title) || wfId).trim();
    const key = wfId.startsWith("builtin:") || wfId.startsWith("comfy:") ? wfId : "comfy:" + wfId;
    return { workflowKey: key, workflowLabel: title };
  }
  if (kind === "video_gen") {
    const vm = String(node.videoMode || "r2v").trim().toLowerCase();
    if (vm === "fl2va") return { workflowKey: "builtin:fl2va", workflowLabel: "FL2VA 首尾帧" };
    return { workflowKey: "builtin:r2v", workflowLabel: "R2V 多参考生成" };
  }
  if (kind === "qwenimage_gen") {
    if (node.maskOn) return { workflowKey: "builtin:mask_inpaint", workflowLabel: "蒙版重绘" };
    if (String(node.precision || "").toLowerCase().includes("int8") || Number(node.numSteps || 0) >= 20) {
      return { workflowKey: "builtin:int8_40", workflowLabel: "INT8 40步" };
    }
    return { workflowKey: "builtin:turbo_8", workflowLabel: "Turbo 8步" };
  }
  if (kind === "flux3klein_gen") {
    if (node.maskOn) return { workflowKey: "builtin:mask_inpaint", workflowLabel: "蒙版重绘" };
    if (node.bf16 || String(node.precision || "").toLowerCase() === "bf16") {
      return { workflowKey: "builtin:bf16", workflowLabel: "BF16 全精度" };
    }
    return { workflowKey: "builtin:fp8", workflowLabel: "FP8 标准" };
  }
  if (kind === "krea2_gen") {
    const wm = String(node.workflowMode || "turbo").trim().toLowerCase();
    const spec = NODE_MAP.get(kind);
    const hit = spec && spec.workflows.find((w) => w.key === "builtin:" + wm);
    if (hit) return { workflowKey: hit.key, workflowLabel: hit.label };
    return { workflowKey: "builtin:turbo", workflowLabel: "Turbo 快速" };
  }
  if (kind === "mossimage_gen") {
    const wm = String(node.workflowMode || "standard").trim().toLowerCase();
    const spec = NODE_MAP.get(kind);
    const hit = spec && spec.workflows.find((w) => w.key === "builtin:" + wm);
    if (hit) return { workflowKey: hit.key, workflowLabel: hit.label };
    return { workflowKey: "builtin:standard", workflowLabel: "标准出图" };
  }
  if (kind === "infinitetalk_gen") {
    const tm = String(node.talkMode || "i2v").trim().toLowerCase();
    return tm === "v2v"
      ? { workflowKey: "builtin:v2v", workflowLabel: "视频口型替换 V2V" }
      : { workflowKey: "builtin:i2v", workflowLabel: "图像驱动 I2V" };
  }
  if (kind === "soulxflashhead_gen") {
    return Number(node.steps || node.numSteps || 4) > 4
      ? { workflowKey: "builtin:high_steps", workflowLabel: "高步数精绘" }
      : { workflowKey: "builtin:fast", workflowLabel: "快速 4步" };
  }
  if (kind === "video_upscale") {
    return Number(node.scale) === 4
      ? { workflowKey: "builtin:4x", workflowLabel: "4× 超分" }
      : { workflowKey: "builtin:2x", workflowLabel: "2× 超分" };
  }
  if (kind === "image_upscale") {
    const sm = String(node.scaleMode || "4k").trim().toLowerCase();
    const spec = NODE_MAP.get(kind);
    const hit = spec && spec.workflows.find((w) => w.key === "builtin:" + sm);
    if (hit) return { workflowKey: hit.key, workflowLabel: hit.label };
    return { workflowKey: "builtin:4k", workflowLabel: "4K 超高分辨率" };
  }
  if (kind === "video_interp") {
    return Number(node.multiplier) === 4
      ? { workflowKey: "builtin:4x", workflowLabel: "4× 补帧" }
      : { workflowKey: "builtin:2x", workflowLabel: "2× 补帧" };
  }
  if (kind === "proc_video") {
    const mm = String(node.videoMediaMode || "auto").toLowerCase();
    if (mm === "first_last") return { workflowKey: "builtin:fl", workflowLabel: "首尾帧" };
    if (mm === "reference") return { workflowKey: "builtin:ref", workflowLabel: "参考视频" };
    return { workflowKey: "builtin:t2v", workflowLabel: "文生视频" };
  }
  if (kind === "breeze_gen") {
    if (node.breezePreset || node.voice) return { workflowKey: "builtin:preset", workflowLabel: "预设音色" };
    if (node.instruction) return { workflowKey: "builtin:instruct", workflowLabel: "情绪指令控制" };
    return { workflowKey: "builtin:clone", label: "参考音色克隆", workflowLabel: "参考音色克隆" };
  }
  if (kind === "yue_gen") {
    if (node.abc) return { workflowKey: "builtin:abc_melody", workflowLabel: "ABC 旋律引导" };
    if (node.cot === "full") return { workflowKey: "builtin:cot_full", workflowLabel: "Full CoT 思维链" };
    return { workflowKey: "builtin:standard", workflowLabel: "标准生成" };
  }
  const spec = NODE_MAP.get(kind);
  if (spec && spec.workflows && spec.workflows[0]) {
    return { workflowKey: spec.workflows[0].key, workflowLabel: spec.workflows[0].label };
  }
  return { workflowKey: "", workflowLabel: "" };
}

module.exports = {
  USER_CATEGORY_QUOTA,
  CATEGORIES,
  NODES,
  getCategory,
  getNodeSpec,
  nodesForCategory,
  sanitizeNodeParams,
  extractWorkflowFromNode,
  looksLikeLocalPath,
};
