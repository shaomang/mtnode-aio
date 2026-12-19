"use strict";
/**
 * MTNode 通用 ComfyUI 工作流引擎（纯 Node，不 require electron）。
 *
 * 职责（四款 ComfyUI 插件：H3 / FLUX 3 Klein / Qwen Image 2.1 / InfiniteTalk 共用）：
 *  1. 多插件工作流库读写：
 *     - H3 沿用 <dataDir>/h3-workflows/（零破坏老用户库）
 *     - 其余插件落 <dataDir>/comfy-workflows/<pluginId>/
 *  2. 格式判定与双向转换：API 格式 <-> UI 格式（{nodes,links}），含 Reroute 透传 / 常量内联 / 纯前端节点丢弃
 *  3. 参数候选扫描 + /object_info 富化（自动补全枚举下拉 options 与 min/max/step）
 *  4. 升级版 Schema：
 *     - PARAM_TYPES: text | number | boolean | enum | seed | image | mask | video | audio | image_list
 *     - exposure: "port" | "panel"（画布端子 vs 仅节点面板，避免节点长出十几个端口）
 *     - 多输出映射（SaveImage / SaveVideo / SaveAudio / PreviewImage 等多产物输出端子）
 *  5. applyMapping / collectUploads：支持 image_list 多图注入（自动扩展 LoadImage + 点号动态键）
 *  6. 三区目录（内置只读模板 / ComfyUI 用户目录只读镜像 / 我的工作流）+ saveBackWorkflow 一键回写
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DEFAULT_H3_DIRNAME = "h3-workflows";
const COMFY_WORKFLOWS_DIRNAME = "comfy-workflows";
const REGISTRY_FILE = "index.json";
const WORKFLOW_FILE = "workflow.json";
const REGISTRY_VERSION = 1;
const MAX_IMPORT_BYTES = 8 * 1024 * 1024;

const PARAM_TYPES = Object.freeze([
  "text",
  "number",
  "boolean",
  "enum",
  "seed",
  "image",
  "mask",
  "video",
  "audio",
  "image_list",
]);
const PARAM_TYPE_SET = new Set(PARAM_TYPES);
const FILE_PARAM_TYPES = new Set(["image", "mask", "video", "audio", "image_list"]);

const SEED_FIELD_RE = /^(seed|noise_seed|random_seed|video_seed|audio_seed|generator_seed|seed_value)$/i;

const UI_ONLY_WIDGETS = new Set([
  "control_after_generate",
  "upload",
  "callback",
  "sound",
  "toggle",
  "videopreview",
  "audiopreview",
  "guhai_ig",
  "preview",
]);

const UI_ONLY_WIDGET_TYPES = new Set([
  "RESOLUTION_PREVIEW",
  "AUDIO_UI",
  "IMAGEUPLOAD",
  "AUDIOUPLOAD",
  "VIDEO_PREVIEW",
]);

const UI_ONLY_CLASSES = new Set([
  "note",
  "markdownnote",
  "group",
  "comfy.group",
  "setnode",
  "getnode",
  "忽略多组孤海",
  "fast groups bypasser (rgthree)",
  "fast groups muter (rgthree)",
  "bookmark (rgthree)",
  "label (rgthree)",
]);
const PASSTHROUGH_CLASSES = new Set(["reroute"]);
const CONSTANT_CLASSES = /^(primitive(node|int|float|number|string|stringmultiline|boolean)|constant)$/i;

const OUTPUT_CLASS_RE = /^(save|write|store|encode)/i;
const OUTPUT_CLASS_HINT_RE = /(SaveVideo|SaveAnimated|SaveImage|SaveAudio|SaveWebM|SaveGIF|Save3D|VideoCombine|SaveTensor|SaveLatent|StoreVideo|PreviewImage|PreviewAudio)/i;

const LEGACY_WIDGET_ORDER = {
  CheckpointLoaderSimple: ["ckpt_name"],
  CheckpointLoader: ["config_name", "ckpt_name"],
  UNetLoader: ["unet_name", "weight_dtype"],
  UnetLoaderGGUF: ["unet_name"],
  UnetLoader: ["unet_name", "weight_dtype"],
  VAELoader: ["vae_name"],
  CLIPLoader: ["clip_name", "type", "device"],
  DualCLIPLoader: ["clip_name1", "clip_name2", "type", "device"],
  TripleCLIPLoader: ["clip_name1", "clip_name2", "clip_name3", "type", "device"],
  QuadrupleCLIPLoader: ["clip_name1", "clip_name2", "clip_name3", "clip_name4", "type"],
  CLIPSetLastLayer: ["stop_at_clip_layer"],
  CLIPTextEncode: ["text"],
  CLIPTextEncodeSDXL: ["text_g", "text_l", "crop_w", "crop_h"],
  CLIPTextEncodeSD3: ["text_g", "text_l", "tshift"],
  CLIPTextEncodeFlux: ["clip", "guidance"],
  TextEncodeQwenImageEdit: ["prompt"],
  TextEncodeQwenImage21: ["prompt", "negative_prompt", "resolution"],
  "String Literal": ["string"],
  "CR Text": ["text"],
  LoraLoader: ["lora_name", "strength_model", "strength_clip"],
  LoraLoaderModelOnly: ["lora_name", "strength_model"],
  KSampler: ["seed", "control_after_generate", "steps", "cfg", "sampler_name", "scheduler", "denoise"],
  KSamplerAdvanced: [
    "add_noise",
    "noise_seed",
    "control_after_generate",
    "steps",
    "cfg",
    "sampler_name",
    "scheduler",
    "start_at_step",
    "end_at_step",
    "return_with_leftover_noise",
  ],
  "KSampler (Advanced)": [
    "add_noise",
    "noise_seed",
    "control_after_generate",
    "steps",
    "cfg",
    "sampler_name",
    "scheduler",
    "start_at_step",
    "end_at_step",
    "return_with_leftover_noise",
  ],
  RandomNoise: ["noise_seed"],
  BasicScheduler: ["scheduler", "steps", "denoise"],
  KSamplerSelect: ["sampler_name"],
  EmptyLatentImage: ["width", "height", "batch_size"],
  EmptyFlux2LatentImage: ["width", "height", "batch_size"],
  EmptySD3LatentImage: ["width", "height", "batch_size"],
  EmptyHunyuanLatentVideo: ["width", "height", "length", "batch_size"],
  EmptyWanLatentVideo: ["width", "height", "length", "batch_size"],
  LoadImage: ["image", "upload"],
  LoadImageMask: ["image", "channel"],
  LoadVideo: ["file", "audio"],
  LoadAudio: ["audio", "start_time", "duration"],
  CreateVideo: ["fps", "bit_depth"],
  SaveVideo: ["filename_prefix", "format", "codec"],
  SaveImage: ["filename_prefix"],
  SaveAudio: ["filename_prefix"],
  SaveAnimatedWEBP: ["filename_prefix", "fps", "lossless", "quality", "method"],
  VHS_VideoCombine: ["frame_rate", "loop_count", "filename_prefix", "format", "pingpong", "save_output"],
  ImageScale: ["upscale_method", "width", "height", "crop"],
  ImageScaleBy: ["upscale_method", "scale_by"],
  UpscaleModelLoader: ["model_name"],
  "RIFE VFI": ["ckpt_name", "clear_cache_after_n_frames", "multiplier", "fast_mode", "ensemble", "scale_factor", "dtype", "torch_compile", "batch_size"],
  MiniMaxH3ImageToVideo: ["prompt", "width", "height", "length"],
  MiniMaxH3ReferenceToVideo: ["prompt", "width", "height", "length", "ref_image_size"],
  MiniMaxH3SigmaShift: ["shift_video", "shift_audio"],
  EasyCache: ["reuse_threshold", "start_percent", "end_percent", "verbose"],
  MiniMaxLowVRAMAttention: ["head_chunks"],
  MiniMaxChunkFeedForward: ["chunks", "seq_threshold"],
  WanInfiniteTalkToVideo: ["mode", "width", "height", "length", "motion_frame_count", "audio_scale"],
};

const SCAN_RULES = Object.freeze([
  {
    id: "h3_prompt",
    classRe: /MiniMaxH3/i,
    fieldRe: /^prompt$/i,
    type: "text",
    label: "画面提示词",
    role: "prompt",
    suggested: true,
    valueKind: "string",
  },
  {
    id: "qwen_neg_prompt",
    classRe: /TextEncodeQwenImage/i,
    fieldRe: /^negative_prompt$/i,
    type: "text",
    label: "反向提示词",
    role: "negative",
    suggested: false,
    valueKind: "string",
  },
  {
    id: "clip_text",
    classRe: /(CLIPTextEncode|TextEncode|Conditioning|CR Text|Prompt|StringLiteral|Text .*(Node|Literal))/i,
    fieldRe: /^(text|string|value|prompt|negative|positive|caption|description|sampler_prefix)$/i,
    type: "text",
    label: "文本提示词",
    role: "prompt",
    suggested: true,
    valueKind: "string",
  },
  {
    id: "load_mask",
    classRe: /LoadImageMask/i,
    fieldRe: /^(image|mask)$/i,
    type: "mask",
    label: "蒙版图像",
    role: "mask",
    suggested: true,
    valueKind: "string",
  },
  {
    id: "load_image",
    classRe: /(LoadImage|Load.*Image$|ImageLoad)/i,
    fieldRe: /^(image|img|input_image|reference_image)$/i,
    type: "image",
    label: "图像素材",
    role: "image",
    suggested: true,
    valueKind: "string",
  },
  {
    id: "load_video",
    classRe: /(LoadVideo|VHS_LoadVideo|Video.*Load.*File)/i,
    fieldRe: /^(file|video|video_path|input_video|filename)$/i,
    type: "video",
    label: "视频素材",
    role: "video",
    suggested: true,
    valueKind: "string",
  },
  {
    id: "load_audio",
    classRe: /(LoadAudio|VHS_LoadAudio|Audio.*Load)/i,
    fieldRe: /^(audio|audio_file|file|filename|input_audio)$/i,
    type: "audio",
    label: "音频素材",
    role: "audio",
    suggested: true,
    valueKind: "string",
  },
  { id: "seed", fieldRe: SEED_FIELD_RE, type: "seed", label: "随机种子", role: "seed", suggested: true, valueKind: "number" },
  {
    id: "steps",
    classRe: /(Sampler|Scheduler|SamplerCustom|KSampler)/i,
    fieldRe: /^steps$/i,
    type: "number",
    label: "采样步数",
    role: "steps",
    suggested: false,
    valueKind: "number",
  },
  { id: "cfg", fieldRe: /^(cfg|cfg_scale|scale|guider_speed)$/i, type: "number", label: "CFG 强度", role: "cfg", suggested: false, valueKind: "number" },
  { id: "denoise", fieldRe: /^denoise$/i, type: "number", label: "重绘幅度", role: "denoise", suggested: false, valueKind: "number" },
  {
    id: "size",
    classRe: /(Empty.*Latent|Latent|ImageScale|CreateVideo|MiniMaxH3|VideoScale|Upscale|WanInfiniteTalk)/i,
    fieldRe: /^(width|height)$/i,
    type: "number",
    label: "分辨率",
    role: "size",
    suggested: false,
    valueKind: "number",
  },
  {
    id: "length",
    classRe: /(Empty.*Video|MiniMaxH3|Hunyuan|Wan|LatentVideo|CreateVideo)/i,
    fieldRe: /^(length|frames|num_frames|video_length|frame_count|duration)$/i,
    type: "number",
    label: "视频长度",
    role: "length",
    suggested: false,
    valueKind: "number",
  },
  { id: "fps", fieldRe: /^(fps|frame_rate)$/i, type: "number", label: "帧率", role: "fps", suggested: false, valueKind: "number" },
  {
    id: "sampler_pick",
    fieldRe: /^(sampler_name|scheduler)$/i,
    type: "enum",
    label: "采样器 / 调度器",
    role: "enum",
    suggested: false,
    valueKind: "string",
  },
  {
    id: "model_pick",
    fieldRe: /^(ckpt_name|unet_name|clip_name|vae_name|lora_name|model_name|model|upscale_model|diffusion_model)$/i,
    type: "enum",
    label: "模型选择",
    role: "model",
    suggested: false,
    valueKind: "string",
  },
  {
    id: "bool_flag",
    fieldRe: /^(add_noise|return_with_leftover_noise|pingpong|save_output|lossless|verbose|enabled)$/i,
    type: "boolean",
    label: "开关选项",
    role: "boolean",
    suggested: false,
    valueKind: "boolean",
  },
  {
    id: "prefix",
    fieldRe: /^filename_prefix$/i,
    type: "text",
    label: "输出文件名前缀",
    role: "prefix",
    suggested: false,
    valueKind: "string",
  },
  {
    id: "lora_strength",
    classRe: /LoraLoader|MiniMaxH3LoRACompatibilityLoader/i,
    fieldRe: /^strength_model$/i,
    type: "number",
    label: "LoRA 强度",
    role: "lora_strength",
    suggested: true,
    valueKind: "number",
  },
  {
    id: "any_string",
    fieldRe: /^(prompt|text|string|value|caption)$/i,
    type: "text",
    label: "文本参数",
    role: "text",
    suggested: true,
    valueKind: "string",
  },
]);

function isPlainObject(v) {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function isLink(v) {
  return (
    Array.isArray(v) &&
    v.length === 2 &&
    (typeof v[0] === "string" || typeof v[0] === "number") &&
    typeof v[1] === "number"
  );
}

function cloneGraph(graph) {
  return JSON.parse(JSON.stringify(graph || {}));
}

function stableHash(text, n) {
  return crypto.createHash("sha1").update(String(text)).digest("hex").slice(0, n || 8);
}

function normalizeTitle(t) {
  return String(t == null ? "" : t).replace(/\s+/g, " ").trim();
}

function titleKey(t) {
  return normalizeTitle(t).toLowerCase();
}

function sanitizeForFs(text, fallback) {
  const s = String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9_\-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return s || String(fallback || "wf");
}

function comfyWorkflowFileName(title, fallback) {
  const s = String(title || "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/[.\s]+$/, "")
    .trim()
    .slice(0, 80);
  return s || String(fallback || "workflow");
}

function assertSafeId(id) {
  const s = String(id || "");
  if (!/^[A-Za-z0-9._\-]{1,80}$/.test(s) || s === "." || s === ".." || s.includes("..")) {
    const err = new Error("工作流 id 非法：" + s);
    err.code = "bad_id";
    throw err;
  }
  return s;
}

function assertSafeIdSafeArg(id) {
  try {
    return { ok: true, id: assertSafeId(id) };
  } catch (e) {
    return { ok: false, id: "", error: readableError(e) };
  }
}

function readJsonSafe(p, fallback) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(p, obj) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = p + ".tmp-" + process.pid + "-" + Date.now();
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), "utf8");
  try {
    if (fs.existsSync(p)) fs.rmSync(p, { force: true });
  } catch {}
  fs.renameSync(tmp, p);
}

function fmtBytes(n) {
  const v = Number(n) || 0;
  if (v < 1024) return v + " B";
  if (v < 1024 * 1024) return (v / 1024).toFixed(1) + " KB";
  return (v / 1024 / 1024).toFixed(2) + " MB";
}

function stripExt(name) {
  return normalizeTitle(name).replace(/\.json$/i, "");
}

function readableError(e) {
  return String((e && e.message) || e || "unknown_error");
}

/* ───────────── ② 格式判定与 UI ↔ API 转换 ───────────── */

function looksLikeApiGraph(obj) {
  if (!isPlainObject(obj)) return false;
  const keys = Object.keys(obj);
  if (!keys.length) return false;
  for (const k of keys) {
    const node = obj[k];
    if (!isPlainObject(node)) return false;
    if (typeof node.class_type !== "string" || !node.class_type.trim()) return false;
    if (!isPlainObject(node.inputs)) return false;
  }
  return true;
}

function looksLikeUiGraph(obj) {
  if (!isPlainObject(obj)) return false;
  if (!Array.isArray(obj.nodes) || !obj.nodes.length) return false;
  if (!obj.nodes.every((n) => isPlainObject(n) && (n.type || n.class_type))) return false;
  return Array.isArray(obj.links) || isPlainObject(obj.links) || obj.links === null || obj.links === undefined;
}

function detectFormat(parsed) {
  if (!isPlainObject(parsed)) {
    return { format: "unknown", graph: null, reason: "JSON 顶层必须是对象（工作流图），实际不是。" };
  }
  if (looksLikeApiGraph(parsed)) return { format: "api", graph: parsed, reason: "API 格式（{节点id:{class_type,inputs}}）" };
  for (const key of ["prompt", "workflow", "payload"]) {
    const inner = parsed[key];
    if (looksLikeApiGraph(inner)) {
      return { format: "api", graph: inner, reason: "API 格式（外层包了 " + key + "，已自动剥开）" };
    }
  }
  if (isPlainObject(parsed.nodes) && !Array.isArray(parsed.nodes)) {
    if (looksLikeApiGraph(parsed.nodes)) {
      return { format: "api", graph: parsed.nodes, reason: "API 格式（外层包了 nodes 对象，已自动剥开）" };
    }
  }
  if (looksLikeUiGraph(parsed)) return { format: "ui", graph: parsed, reason: "ComfyUI 前端 UI 格式（{nodes,links}）" };
  for (const key of ["workflow", "extra", "data"]) {
    const inner = parsed[key];
    if (looksLikeUiGraph(inner)) {
      return { format: "ui", graph: inner, reason: "UI 格式（外层包了 " + key + "，已自动剥开）" };
    }
  }
  return {
    format: "unknown",
    graph: null,
    reason: "未识别为 ComfyUI 工作流 JSON（既不是 API 格式 {id:{class_type,inputs}}，也不是 UI 格式 {nodes,links}）。",
  };
}

function isUiOnlyClass(cls) {
  return UI_ONLY_CLASSES.has(String(cls || "").toLowerCase());
}

function isSetNodeClass(cls) {
  return /^SetNode$/i.test(String(cls || "").trim());
}

function isGetNodeClass(cls) {
  return /^GetNode$/i.test(String(cls || "").trim());
}

function virtualVarNameOf(node) {
  if (!isPlainObject(node)) return "";
  if (isPlainObject(node.widgets_values_named) && node.widgets_values_named.Constant != null) {
    return String(node.widgets_values_named.Constant).trim();
  }
  if (Array.isArray(node.widgets_values) && node.widgets_values.length) {
    return String(node.widgets_values[0] == null ? "" : node.widgets_values[0]).trim();
  }
  return "";
}

function isPassthroughClass(cls) {
  return PASSTHROUGH_CLASSES.has(String(cls || "").toLowerCase());
}

function constantValueOf(node) {
  const cls = String((node && (node.type || node.class_type)) || "");
  if (!CONSTANT_CLASSES.test(cls)) return { hit: false };
  if (isPlainObject(node.widgets_values_named) && "value" in node.widgets_values_named) {
    return { hit: true, value: node.widgets_values_named.value };
  }
  const wv = Array.isArray(node.widgets_values) ? node.widgets_values : [];
  if (wv.length) return { hit: true, value: wv[0] };
  if (isPlainObject(node.inputs) && "value" in node.inputs) return { hit: true, value: node.inputs.value };
  return { hit: false };
}

function uiToApiGraph(doc) {
  if (!looksLikeUiGraph(doc)) {
    throw new Error("不是合法的 ComfyUI UI 工作流结构（缺少 nodes 数组）。");
  }
  const warnings = [];
  const rawNodes = doc.nodes || [];
  const rawById = new Map();
  for (const n of rawNodes) rawById.set(String(n.id), n);

  const linkMap = new Map();
  if (Array.isArray(doc.links)) {
    for (const l of doc.links) {
      if (Array.isArray(l) && l.length >= 5) {
        linkMap.set(String(l[0]), {
          id: l[0],
          originId: String(l[1]),
          originSlot: Number(l[2]) || 0,
          targetId: String(l[3]),
          targetSlot: Number(l[4]) || 0,
        });
      } else if (isPlainObject(l) && l.id != null) {
        linkMap.set(String(l.id), {
          id: l.id,
          originId: String(l.origin_id),
          originSlot: Number(l.origin_slot) || 0,
          targetId: String(l.target_id),
          targetSlot: Number(l.target_slot) || 0,
        });
      }
    }
  } else if (isPlainObject(doc.links)) {
    for (const [k, l] of Object.entries(doc.links)) {
      if (Array.isArray(l) && l.length >= 5) {
        linkMap.set(String(l[0] != null ? l[0] : k), {
          id: l[0] != null ? l[0] : k,
          originId: String(l[1]),
          originSlot: Number(l[2]) || 0,
          targetId: String(l[3]),
          targetSlot: Number(l[4]) || 0,
        });
      } else if (isPlainObject(l)) {
        linkMap.set(String(l.id != null ? l.id : k), {
          id: l.id != null ? l.id : k,
          originId: String(l.origin_id),
          originSlot: Number(l.origin_slot) || 0,
          targetId: String(l.target_id),
          targetSlot: Number(l.target_slot) || 0,
        });
      }
    }
  }

  /* KJNodes SetNode / GetNode 虚拟无线映射：只收录未静音/未绕过的 SetNode */
  const setNodeMap = new Map();
  for (const n of rawNodes) {
    const cls = String(n.type || n.class_type || "").trim();
    if (!isSetNodeClass(cls)) continue;
    if (Number(n.mode) === 2 || Number(n.mode) === 4) continue;
    const varName = virtualVarNameOf(n);
    if (!varName) continue;
    const firstIn = Array.isArray(n.inputs) ? n.inputs.find((inp) => inp && inp.link != null) : null;
    if (!firstIn || firstIn.link == null) continue;
    const lk = linkMap.get(String(firstIn.link));
    if (!lk) continue;
    setNodeMap.set(varName, { originId: lk.originId, originSlot: lk.originSlot });
  }

  const hasOutputOrFlow = rawNodes.some((x) => {
    if (!isPlainObject(x) || Number(x.mode) === 2 || Number(x.mode) === 4) return false;
    const xCls = String(x.type || x.class_type || "").trim();
    if (isOutputClass(xCls)) return true;
    return Array.isArray(x.outputs) && x.outputs.some((o) => Array.isArray(o && o.links) && o.links.length > 0);
  });

  function resolveSource(nodeId, slot, seen) {
    const visited = seen || new Set();
    const id = String(nodeId);
    if (visited.has(id)) return { kind: "drop" };
    visited.add(id);
    const n = rawById.get(id);
    if (!n) return { kind: "drop" };
    const cls = String(n.type || n.class_type || "");
    if (Number(n.mode) === 2 || Number(n.mode) === 4) return { kind: "drop" };
    if (isGetNodeClass(cls)) {
      const varName = virtualVarNameOf(n);
      const target = varName ? setNodeMap.get(varName) : null;
      if (!target) return { kind: "drop" };
      return resolveSource(target.originId, target.originSlot, visited);
    }
    if (isSetNodeClass(cls)) {
      const firstIn = Array.isArray(n.inputs) ? n.inputs.find((inp) => inp && inp.link != null) : null;
      if (!firstIn || firstIn.link == null) return { kind: "drop" };
      const up = linkMap.get(String(firstIn.link));
      if (!up) return { kind: "drop" };
      return resolveSource(up.originId, up.originSlot, visited);
    }
    if (isPassthroughClass(cls)) {
      const firstIn = Array.isArray(n.inputs) && n.inputs[0];
      if (!firstIn || firstIn.link == null) return { kind: "drop" };
      const up = linkMap.get(String(firstIn.link));
      if (!up) return { kind: "drop" };
      return resolveSource(up.originId, up.originSlot, visited);
    }
    const c = constantValueOf(n);
    if (c.hit) return { kind: "const", value: c.value };
    if (isUiOnlyClass(cls)) return { kind: "drop" };
    return { kind: "link", ref: [id, Number(slot) || 0] };
  }

  const graph = {};
  const nodeHints = {};
  for (const n of rawNodes) {
    const id = String(n.id);
    const cls = String(n.type || n.class_type || "").trim();
    if (!cls) continue;
    if (Number(n.mode) === 2 || Number(n.mode) === 4) {
      warnings.push("已跳过被静音/绕过的节点 #" + id + "（" + cls + "）。");
      continue;
    }
    if (
      isSetNodeClass(cls) ||
      isGetNodeClass(cls) ||
      isUiOnlyClass(cls) ||
      isPassthroughClass(cls) ||
      constantValueOf(n).hit
    ) {
      continue;
    }

    const nodeInputs = Array.isArray(n.inputs) ? n.inputs : [];
    const nodeOutputs = Array.isArray(n.outputs) ? n.outputs : [];
    const hasLinkedInput = nodeInputs.some((inp) => isPlainObject(inp) && inp.link != null);
    const hasOutgoingLink = nodeOutputs.some((outp) => Array.isArray(outp && outp.links) && outp.links.length > 0);
    if (hasOutputOrFlow && !isOutputClass(cls) && !hasLinkedInput && !hasOutgoingLink) {
      continue;
    }

    const inputs = {};
    const widgetInputs = [];
    const linkedFields = new Set();

    for (const inp of nodeInputs) {
      if (!isPlainObject(inp) || !inp.name) continue;
      const inpTypeUpper = String(inp.type || "").toUpperCase();
      if (inp.widget && inp.widget.name && !UI_ONLY_WIDGET_TYPES.has(inpTypeUpper)) {
        widgetInputs.push(inp.widget.name);
      }
      if (inp.link != null) {
        const lk = linkMap.get(String(inp.link));
        if (lk) {
          const res = resolveSource(lk.originId, lk.originSlot);
          if (res.kind === "link") {
            inputs[inp.name] = res.ref;
            linkedFields.add(inp.name);
          } else if (res.kind === "const") {
            inputs[inp.name] = res.value;
            linkedFields.add(inp.name);
          }
        }
      }
    }

    const wv = Array.isArray(n.widgets_values) ? n.widgets_values : [];
    if (isPlainObject(n.widgets_values_named) && Object.keys(n.widgets_values_named).length > 0) {
      for (const [k, v] of Object.entries(n.widgets_values_named)) {
        if (UI_ONLY_WIDGETS.has(String(k).toLowerCase()) || linkedFields.has(k)) continue;
        if (v === "" || isPlainObject(v)) continue;
        if (!(k in inputs)) inputs[k] = v;
      }
    } else if (wv.length) {
      let names = widgetInputs.length ? widgetInputs.slice() : null;
      if (!names && LEGACY_WIDGET_ORDER[cls]) names = LEGACY_WIDGET_ORDER[cls].slice();
      if (names) {
        let vi = 0;
        for (const fname of names) {
          if (vi >= wv.length) break;
          const val = wv[vi++];
          if (UI_ONLY_WIDGETS.has(String(fname).toLowerCase())) continue;
          if (linkedFields.has(fname)) continue;
          if (val === "" || isPlainObject(val)) continue;
          if (!(fname in inputs)) inputs[fname] = val;
        }
        if (vi < wv.length) {
          warnings.push("节点 #" + id + "（" + cls + "）有 " + (wv.length - vi) + " 个未命名控件值无法自动映射。");
        }
      } else {
        let unknownIdx = 0;
        for (let i = 0; i < wv.length; i++) {
          const val = wv[i];
          if (typeof val === "string" && /^(fixed|increment|decrement|randomize|image)$/i.test(val)) continue;
          inputs["_widget_" + unknownIdx++] = val;
        }
        warnings.push(
          "节点 #" + id + "（" + cls + "）为旧版 UI 导出的未知节点，widgets_values 顺序未知（建议在 ComfyUI 里用「导出 (API)」）。",
        );
      }
    } else if (isPlainObject(n.widgets_values)) {
      for (const [k, v] of Object.entries(n.widgets_values)) {
        if (UI_ONLY_WIDGETS.has(String(k).toLowerCase()) || linkedFields.has(k)) continue;
        if (v === "" || isPlainObject(v)) continue;
        if (!(k in inputs)) inputs[k] = v;
      }
    }

    const out = { class_type: cls, inputs };
    const title = normalizeTitle(n.title || (n._meta && n._meta.title));
    if (title) out._meta = { title };
    graph[id] = out;
    if (isPlainObject(n.properties)) {
      const auxId = String(n.properties.aux_id || "").trim();
      const rawCnr = String(n.properties.cnr_id || "").trim();
      const cnrId = rawCnr && rawCnr.toLowerCase() !== "comfy-core" ? rawCnr : "";
      if ((auxId || cnrId) && !nodeHints[cls]) {
        nodeHints[cls] = { auxId, cnrId };
      }
    }
  }

  if (!Object.keys(graph).length) {
    throw new Error("转换后工作流为空：图里没有可执行节点。");
  }
  return { graph, warnings, nodeHints };
}

function apiTopoLayers(graph) {
  const g = isPlainObject(graph) ? graph : {};
  const ids = Object.keys(g);
  const idSet = new Set(ids);
  const deps = new Map();
  for (const id of ids) {
    const s = new Set();
    const ins = isPlainObject(g[id] && g[id].inputs) ? g[id].inputs : {};
    for (const v of Object.values(ins)) {
      if (isLink(v) && idSet.has(String(v[0])) && String(v[0]) !== id) s.add(String(v[0]));
    }
    deps.set(id, s);
  }
  const memo = new Map();
  const stack = new Set();
  function layerOf(id) {
    if (memo.has(id)) return memo.get(id);
    if (stack.has(id)) return 0;
    stack.add(id);
    let maxUp = -1;
    for (const up of deps.get(id) || []) {
      const l = layerOf(up);
      if (l > maxUp) maxUp = l;
    }
    stack.delete(id);
    const cur = maxUp + 1;
    memo.set(id, cur);
    return cur;
  }
  for (const id of ids) layerOf(id);
  const groups = new Map();
  for (const id of ids) {
    const l = memo.get(id) || 0;
    if (!groups.has(l)) groups.set(l, []);
    groups.get(l).push(id);
  }
  const sortedLayers = [...groups.keys()].sort((a, b) => a - b);
  return sortedLayers.map((l) =>
    groups.get(l).sort((a, b) => (Number(a) - Number(b)) || String(a).localeCompare(String(b))),
  );
}

function defaultUISize(type) {
  if (/TextEncode|Prompt|String/i.test(type)) return [360, 140];
  if (/KSampler|SamplerCustom/i.test(type)) return [320, 260];
  if (/MiniMaxH3|WanInfiniteTalk/i.test(type)) return [360, 280];
  if (/SaveVideo|SaveImage|SaveAudio|VideoCombine/i.test(type)) return [320, 220];
  if (/Loader|LoadImage|LoadVideo|LoadAudio/i.test(type)) return [300, 110];
  return [280, 140];
}

function apiToUiGraph(graph) {
  if (!looksLikeApiGraph(graph)) {
    throw new Error("API 格式不合法，无法导出成 ComfyUI 工作流。");
  }
  const shape = validateApiGraphShape(graph);
  if (!shape.ok) {
    throw new Error("工作流校验未通过，无法导出：" + shape.errors.slice(0, 3).join("；"));
  }
  const g = graph;
  const warnings = [];
  const layers = apiTopoLayers(g);
  const idToNum = new Map();
  let nextNum = 1;
  for (const layer of layers) {
    for (const id of layer) {
      const n = Number(id);
      if (Number.isInteger(n) && n > 0 && !new Set(idToNum.values()).has(n)) idToNum.set(id, n);
    }
  }
  for (const layer of layers) {
    for (const id of layer) {
      if (idToNum.has(id)) continue;
      const used = new Set(idToNum.values());
      while (used.has(nextNum)) nextNum++;
      idToNum.set(id, nextNum++);
    }
  }

  const outLinkIdsBySrc = new Map();
  const links = [];
  let nextLinkId = 1;
  const uiNodes = [];

  for (let li = 0; li < layers.length; li++) {
    const layer = layers[li];
    let y = 60;
    for (const id of layer) {
      const node = g[id];
      const cls = String(node.class_type || "");
      const numId = idToNum.get(id);
      const size = defaultUISize(cls);
      const ins = isPlainObject(node.inputs) ? node.inputs : {};
      const uiInputs = [];
      const widgetValues = [];

      const order = LEGACY_WIDGET_ORDER[cls];
      const knownWidgets = new Set(Array.isArray(order) ? order : []);
      const handled = new Set();

      if (Array.isArray(order)) {
        for (const fname of order) {
          if (UI_ONLY_WIDGETS.has(fname)) {
            if (fname === "control_after_generate") widgetValues.push("fixed");
            else if (fname === "upload") widgetValues.push("image");
            continue;
          }
          if (!(fname in ins)) continue;
          handled.add(fname);
          const v = ins[fname];
          if (isLink(v)) {
            const srcNum = idToNum.get(String(v[0]));
            const srcSlot = Number(v[1]) || 0;
            if (srcNum != null) {
              const linkId = nextLinkId++;
              const slotIdx = uiInputs.length;
              links.push([linkId, srcNum, srcSlot, numId, slotIdx, "*"]);
              const key = srcNum + ":" + srcSlot;
              if (!outLinkIdsBySrc.has(key)) outLinkIdsBySrc.set(key, []);
              outLinkIdsBySrc.get(key).push(linkId);
              uiInputs.push({ name: fname, type: "*", link: linkId, widget: { name: fname } });
            }
            widgetValues.push(null);
          } else {
            uiInputs.push({ name: fname, type: "*", link: null, widget: { name: fname } });
            widgetValues.push(v);
          }
        }
      }

      for (const [fname, v] of Object.entries(ins)) {
        if (handled.has(fname)) continue;
        if (isLink(v)) {
          const srcNum = idToNum.get(String(v[0]));
          const srcSlot = Number(v[1]) || 0;
          if (srcNum != null) {
            const linkId = nextLinkId++;
            const slotIdx = uiInputs.length;
            links.push([linkId, srcNum, srcSlot, numId, slotIdx, "*"]);
            const key = srcNum + ":" + srcSlot;
            if (!outLinkIdsBySrc.has(key)) outLinkIdsBySrc.set(key, []);
            outLinkIdsBySrc.get(key).push(linkId);
            uiInputs.push({ name: fname, type: "*", link: linkId });
          }
        } else if (!knownWidgets.has(fname)) {
          if (v === "") continue;
          uiInputs.push({ name: fname, type: "*", link: null, widget: { name: fname } });
          widgetValues.push(v);
        }
      }

      const uiNode = {
        id: numId,
        type: cls,
        pos: [60 + li * 400, y],
        size,
        flags: {},
        order: uiNodes.length,
        mode: 0,
        inputs: uiInputs,
        outputs: [],
        properties: { "Node name for S&R": cls },
        widgets_values: widgetValues,
      };
      const title = normalizeTitle(node._meta && node._meta.title);
      if (title) uiNode.title = title;
      uiNodes.push({ id, numId, node: uiNode });
      y += size[1] + 50;
    }
  }

  for (const item of uiNodes) {
    let maxSlot = -1;
    for (const [k] of outLinkIdsBySrc.entries()) {
      const [srcStr, slotStr] = k.split(":");
      if (Number(srcStr) === item.numId) {
        const s = Number(slotStr);
        if (s > maxSlot) maxSlot = s;
      }
    }
    for (let s = 0; s <= maxSlot; s++) {
      const arr = outLinkIdsBySrc.get(item.numId + ":" + s) || [];
      item.node.outputs.push({
        name: "out_" + s,
        type: "*",
        links: arr.length ? arr : null,
        slot_index: s,
      });
    }
  }

  const idMap = {};
  for (const [k, v] of idToNum.entries()) idMap[k] = v;
  return { nodes: uiNodes.map((u) => u.node), links, idMap, warnings };
}

function uiWorkflowDoc(nodes, links) {
  const list = Array.isArray(nodes) ? nodes : [];
  const ls = Array.isArray(links) ? links : [];
  let lastNodeId = 0;
  for (const n of list) {
    const v = Number(n && n.id);
    if (Number.isFinite(v) && v > lastNodeId) lastNodeId = v;
  }
  let lastLinkId = 0;
  for (const l of ls) {
    const v = Number(Array.isArray(l) ? l[0] : l && l.id);
    if (Number.isFinite(v) && v > lastLinkId) lastLinkId = v;
  }
  return {
    last_node_id: lastNodeId,
    last_link_id: lastLinkId,
    nodes: list,
    links: ls,
    groups: [],
    config: {},
    extra: {},
    version: 0.4,
    state: { lastGroupId: 0, lastNodeId, lastLinkId, lastRerouteId: 0 },
  };
}

function recordToUiWorkflowText(rec) {
  if (!isPlainObject(rec) || !isPlainObject(rec.graph)) return { ok: false, error: "记录缺失或没有 API 图。" };
  try {
    const conv = apiToUiGraph(rec.graph);
    const doc = uiWorkflowDoc(conv.nodes, conv.links);
    return { ok: true, text: JSON.stringify(doc, null, 2), warnings: conv.warnings };
  } catch (e) {
    return { ok: false, error: readableError(e) };
  }
}

function validateApiGraphShape(graph) {
  const errors = [];
  if (!isPlainObject(graph)) return { ok: false, errors: ["图不是对象结构"] };
  const ids = new Set(Object.keys(graph));
  if (!ids.size) errors.push("图里没有任何节点。");
  for (const [id, node] of Object.entries(graph)) {
    if (!isPlainObject(node)) {
      errors.push("节点 " + id + " 不是对象。");
      continue;
    }
    if (typeof node.class_type !== "string" || !node.class_type.trim()) {
      errors.push("节点 " + id + " 缺少 class_type。");
    }
    if (!isPlainObject(node.inputs)) {
      errors.push("节点 " + id + "（" + node.class_type + "）缺少 inputs 对象。");
      continue;
    }
    for (const [field, v] of Object.entries(node.inputs)) {
      if (isLink(v)) {
        if (!ids.has(String(v[0]))) {
          errors.push("节点 " + id + "." + field + " 连向不存在的节点 " + v[0] + "。");
        }
      } else if (Array.isArray(v)) {
        /* ok */
      } else if (v !== null && typeof v !== "object") {
        /* ok */
      } else if (v === null) {
        /* ok */
      } else {
        errors.push("节点 " + id + "." + field + " 的值类型无法提交给 ComfyUI。");
      }
    }
  }
  return { ok: !errors.length, errors };
}

function normalizeGraph(parsed) {
  const det = detectFormat(parsed);
  if (det.format === "api") {
    const shape = validateApiGraphShape(det.graph);
    if (!shape.ok) throw new Error("API 工作流校验未通过：" + shape.errors.slice(0, 3).join("；"));
    return { graph: det.graph, format: "api", warnings: [], nodeHints: {} };
  }
  if (det.format === "ui") {
    const conv = uiToApiGraph(det.graph);
    return { graph: conv.graph, format: "ui", warnings: conv.warnings, nodeHints: conv.nodeHints || {} };
  }
  throw new Error(det.reason);
}

function parseImportText(text) {
  const raw = String(text == null ? "" : text);
  if (!raw.trim()) throw new Error("内容为空：请粘贴 ComfyUI 导出的工作流 JSON。");
  if (Buffer.byteLength(raw, "utf8") > MAX_IMPORT_BYTES) {
    throw new Error("工作流文件过大（" + fmtBytes(Buffer.byteLength(raw, "utf8")) + "），上限 " + fmtBytes(MAX_IMPORT_BYTES) + "。");
  }
  try {
    return JSON.parse(raw);
  } catch (e) {
    throw new Error("JSON 解析失败：" + String((e && e.message) || e));
  }
}

/* ───────────── ③ 参数扫描与 /object_info 富化 ───────────── */

function valueKindOf(v) {
  if (typeof v === "number") return "number";
  if (typeof v === "string") return "string";
  if (typeof v === "boolean") return "boolean";
  if (Array.isArray(v)) return "link";
  if (v === null) return "null";
  return "object";
}

function ruleMatches(rule, classType, field, value) {
  if (rule.classRe && !rule.classRe.test(classType)) return false;
  if (rule.fieldRe && !rule.fieldRe.test(field)) return false;
  if (rule.valueKind) {
    const kind = valueKindOf(value);
    if (rule.valueKind === "string" && kind !== "string") return false;
    if (rule.valueKind === "number" && kind !== "number") return false;
    if (rule.valueKind === "boolean" && kind !== "boolean") return false;
  }
  return true;
}

function isOutputClass(classType) {
  const cls = String(classType || "");
  return OUTPUT_CLASS_RE.test(cls) || OUTPUT_CLASS_HINT_RE.test(cls);
}

function isVideoOutputClass(classType) {
  return /(SaveVideo|SaveWebM|SaveMP4|VideoCombine|SaveAnimated|VHS_VideoCombine|SaveVideoFFmpeg|StoreVideo)/i.test(
    String(classType || ""),
  );
}

function isAudioOutputClass(classType) {
  return /(SaveAudio|SaveAudioMP3|SaveAudioOpus|PreviewAudio)/i.test(String(classType || ""));
}

function outputKindOfClass(classType) {
  if (isVideoOutputClass(classType)) return "video";
  if (isAudioOutputClass(classType)) return "audio";
  return "image";
}

/** 识别多参考图聚合节点（ReferenceMultiLatent / TextEncodeQwenImage21） */
function detectImageListCandidate(id, cls, title, inputs) {
  if (/ReferenceMultiLatent/i.test(cls)) {
    const hasDyn = Object.keys(inputs).some((k) => /^images\.image\d+$/i.test(k));
    if (hasDyn || "positive" in inputs) {
      return {
        nodeId: id,
        field: "images.image*",
        classType: cls,
        nodeTitle: title,
        type: "image_list",
        role: "image_list",
        label: "多参考图列表",
        ruleId: "ref_multi_latent",
        suggested: hasDyn,
        currentValue: [],
        valueKind: "array",
        dynamicPrefix: "images.image",
        dynamicZeroBased: true,
      };
    }
  }
  if (/TextEncodeQwenImage21/i.test(cls)) {
    const hasDyn = Object.keys(inputs).some((k) => /^images\.image_\d+$/i.test(k));
    if (hasDyn || "prompt" in inputs) {
      return {
        nodeId: id,
        field: "images.image_*",
        classType: cls,
        nodeTitle: title,
        type: "image_list",
        role: "image_list",
        label: "参考图列表",
        ruleId: "qwen_ref_list",
        suggested: hasDyn,
        currentValue: [],
        valueKind: "array",
        dynamicPrefix: "images.image_",
        dynamicZeroBased: false,
      };
    }
  }
  return null;
}

function detectH3GraphKind(graph) {
  const g = isPlainObject(graph) ? graph : {};
  const ids = Object.keys(g).sort((a, b) => (Number(a) - Number(b)) || String(a).localeCompare(String(b)));
  for (const id of ids) {
    const cls = String((g[id] && g[id].class_type) || "");
    if (/MiniMaxH3ReferenceToVideo/i.test(cls)) return { h3Kind: "r2v", h3NodeId: id };
  }
  for (const id of ids) {
    const cls = String((g[id] && g[id].class_type) || "");
    if (/MiniMaxH3ImageToVideo/i.test(cls)) return { h3Kind: "fl2va", h3NodeId: id };
  }
  return { h3Kind: "", h3NodeId: "" };
}

function resolveH3MediaSourceInfo(graph, h3NodeId) {
  const g = isPlainObject(graph) ? graph : {};
  const labels = new Map();
  const ranks = new Map();
  const resolveSourceNodeId = (srcId, visited) => {
    const id = String(srcId || "");
    const seen = visited || new Set();
    if (!id || seen.has(id)) return "";
    seen.add(id);
    const n = g[id];
    if (!n || typeof n !== "object") return "";
    const cls = String(n.class_type || "");
    if (/^(LoadImage|LoadImageMask|LoadVideo|VHS_LoadVideo|LoadAudio|VHS_LoadAudio|RH_LoadImage|RH_LoadVideo|RH_LoadAudio)/i.test(cls)) {
      return id;
    }
    const ins = isPlainObject(n.inputs) ? n.inputs : {};
    if (/^(ImageScale|ImageScaleBy|GetVideoComponents|VHS_VideoInfo)/i.test(cls)) {
      for (const k of ["image", "video"]) {
        if (isLink(ins[k])) {
          const hit = resolveSourceNodeId(ins[k][0], seen);
          if (hit) return hit;
        }
      }
    }
    return "";
  };
  for (const [nid, node] of Object.entries(g)) {
    if (!node || !isPlainObject(node.inputs)) continue;
    const cls = String(node.class_type || "");
    if (!/MiniMaxH3(ImageToVideo|ReferenceToVideo)/i.test(cls)) continue;
    if (h3NodeId && String(nid) !== String(h3NodeId)) continue;
    for (const [field, val] of Object.entries(node.inputs)) {
      if (!isLink(val)) continue;
      const srcId = resolveSourceNodeId(val[0]);
      if (!srcId) continue;
      if (/MiniMaxH3ReferenceToVideo/i.test(cls)) {
        const mImg = /^(?:ref_images\.)?ref_image_(\d+)$/i.exec(field);
        if (mImg) {
          const idx = Number(mImg[1]);
          labels.set(srcId, "参考图 " + (idx + 1));
          ranks.set(srcId, idx);
          continue;
        }
        const mVid = /^(?:ref_videos\.)?ref_video_(\d+)$/i.exec(field);
        if (mVid) {
          const idx = Number(mVid[1]);
          labels.set(srcId, "参考视频 " + (idx + 1));
          ranks.set(srcId, 1000 + idx);
          continue;
        }
        const mAud = /^(?:ref_audios\.)?ref_audio_(\d+)$/i.exec(field);
        if (mAud) {
          const idx = Number(mAud[1]);
          labels.set(srcId, "参考音频 " + (idx + 1));
          ranks.set(srcId, 2000 + idx);
          continue;
        }
      }
      if (/MiniMaxH3ImageToVideo/i.test(cls)) {
        if (field === "first_frame") {
          labels.set(srcId, "首帧图像");
          ranks.set(srcId, 0);
        } else if (field === "last_frame") {
          labels.set(srcId, "末帧图像");
          ranks.set(srcId, 1);
        }
      }
    }
  }
  return { labels, ranks };
}

/** 根据下游 H3 节点连线推导 LoadImage / LoadVideo / LoadAudio 的语义化端口标签（如「参考图 1 / 首帧图像 / 末帧图像」） */
function inferH3MediaSlotLabels(graph) {
  return resolveH3MediaSourceInfo(graph).labels;
}

function scanGraph(graph, opts) {
  const g = isPlainObject(graph) ? graph : {};
  const rules = Array.isArray(opts && opts.extraScanRules) && opts.extraScanRules.length
    ? opts.extraScanRules.concat(SCAN_RULES)
    : SCAN_RULES;
  const h3Info = detectH3GraphKind(g);
  const { labels: semanticMediaLabels, ranks: h3MediaRanks } = resolveH3MediaSourceInfo(g, h3Info.h3NodeId);
  const ids = Object.keys(g).sort((a, b) => (Number(a) - Number(b)) || String(a).localeCompare(String(b)));
  const candidates = [];
  const outputs = [];
  const seedFields = [];
  const classTypeSet = new Set();

  for (const id of ids) {
    const node = g[id] || {};
    const cls = String(node.class_type || "");
    classTypeSet.add(cls);
    const title = normalizeTitle(node._meta && node._meta.title);
    const semantic = semanticMediaLabels.get(id) || "";
    const effectiveTitle = title || semantic;
    const inputs = isPlainObject(node.inputs) ? node.inputs : {};

    const listCand = detectImageListCandidate(id, cls, effectiveTitle, inputs);
    if (listCand) candidates.push(listCand);

    for (const [field, value] of Object.entries(inputs)) {
      const kind = valueKindOf(value);
      if (SEED_FIELD_RE.test(field) && kind === "number") {
        seedFields.push({ nodeId: id, field, classType: cls });
      }
      if (kind !== "string" && kind !== "number" && kind !== "boolean") continue;
      let rule = null;
      for (const r of rules) {
        if (ruleMatches(r, cls, field, value)) {
          rule = r;
          break;
        }
      }
      if (!rule) continue;
      const isMediaRule = rule.role === "image" || rule.role === "video" || rule.role === "audio";
      let candLabel = (isMediaRule && semantic && !title) ? semantic : (rule.label || field);
      if (rule.role === "lora_strength" && !title && typeof inputs.lora_name === "string" && inputs.lora_name.trim()) {
        const stem = inputs.lora_name.trim().replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "");
        if (stem) candLabel = "LoRA 强度 · " + stem;
      }
      candidates.push({
        nodeId: id,
        field,
        classType: cls,
        nodeTitle: isMediaRule ? effectiveTitle : title,
        type: rule.type,
        role: rule.role || "",
        label: candLabel,
        ruleId: rule.id,
        suggested: !!rule.suggested,
        currentValue: value,
        valueKind: kind,
      });
    }
    if (isOutputClass(cls)) {
      const outputKind = outputKindOfClass(cls);
      outputs.push({
        nodeId: id,
        classType: cls,
        nodeTitle: title,
        isVideo: outputKind === "video",
        isAudio: outputKind === "audio",
        outputKind,
        filenamePrefix: typeof inputs.filename_prefix === "string" ? inputs.filename_prefix : "",
      });
    }
  }

  if (h3Info.h3Kind) {
    const typeGroup = { image: 0, mask: 1, video: 2, audio: 3 };
    const mediaCands = [];
    const nonMediaPositions = [];
    candidates.forEach((c, idx) => {
      if (c && c.type in typeGroup) mediaCands.push(c);
      else nonMediaPositions.push({ idx, c });
    });
    mediaCands.sort((a, b) => {
      const ra = h3MediaRanks.has(a.nodeId) ? h3MediaRanks.get(a.nodeId) : 5000 + typeGroup[a.type] * 100;
      const rb = h3MediaRanks.has(b.nodeId) ? h3MediaRanks.get(b.nodeId) : 5000 + typeGroup[b.type] * 100;
      if (ra !== rb) return ra - rb;
      return (Number(a.nodeId) - Number(b.nodeId)) || String(a.nodeId).localeCompare(String(b.nodeId));
    });
    const reordered = [];
    let mi = 0;
    let ni = 0;
    for (let i = 0; i < candidates.length; i++) {
      if (nonMediaPositions[ni] && nonMediaPositions[ni].idx === i) {
        reordered.push(nonMediaPositions[ni++].c);
      } else {
        reordered.push(mediaCands[mi++]);
      }
    }
    candidates.length = 0;
    candidates.push(...reordered);
  }

  const suggested = buildSuggestedParams(candidates);
  return {
    nodeCount: ids.length,
    classTypes: [...classTypeSet].sort(),
    h3Kind: h3Info.h3Kind,
    h3NodeId: h3Info.h3NodeId,
    candidates,
    suggested,
    seedFields,
    outputs,
  };
}

/** 结合 ComfyUI /object_info 给候选参数补全枚举 options 与数值 min/max/step */
function enrichScanWithObjectInfo(scan, objectInfo) {
  if (!isPlainObject(scan) || !isPlainObject(objectInfo)) return scan;
  const enrichedCandidates = (scan.candidates || []).map((c) => {
    const info = objectInfo[c.classType];
    const spec =
      (info && info.input && info.input.required && info.input.required[c.field]) ||
      (info && info.input && info.input.optional && info.input.optional[c.field]) ||
      null;
    if (!Array.isArray(spec) || !spec.length) return c;
    const out = { ...c };
    const head = spec[0];
    const meta = isPlainObject(spec[1]) ? spec[1] : {};
    if (Array.isArray(head) && head.length) {
      out.options = head.map((x) => String(x));
      if (out.type === "text") out.type = "enum";
    } else if (head === "INT" || head === "FLOAT") {
      if (Number.isFinite(Number(meta.min))) out.min = Number(meta.min);
      if (Number.isFinite(Number(meta.max))) out.max = Number(meta.max);
      if (Number.isFinite(Number(meta.step))) out.step = Number(meta.step);
    } else if (head === "BOOLEAN") {
      out.type = "boolean";
    }
    return out;
  });
  return {
    ...scan,
    candidates: enrichedCandidates,
    suggested: buildSuggestedParams(enrichedCandidates),
  };
}

function paramKeyFor(c) {
  return (c.type + "_" + c.nodeId + "_" + c.field).replace(/[^A-Za-z0-9_.\-]/g, "_");
}

function paramLabelFor(c, all) {
  const same = all.filter((x) => x.role === c.role && x.type === c.type);
  const label = c.nodeTitle ? c.nodeTitle : c.label;
  if (same.length > 1) {
    const dupLabel = same.filter((x) => (x.nodeTitle ? x.nodeTitle : x.label) === label);
    if (dupLabel.length > 1) return label + "（节点 " + c.nodeId + "）";
  }
  return label;
}

function defaultExposureForType(type) {
  if (FILE_PARAM_TYPES.has(type) || type === "text") return "port";
  return "panel";
}

function buildSuggestedParams(candidates) {
  const used = new Set();
  const params = [];
  const seenRoleAtNode = new Set();
  for (const c of candidates) {
    if (!c.suggested) continue;
    const roleTag = c.nodeId + "|" + c.role;
    if (c.role !== "prompt" && c.role !== "text" && seenRoleAtNode.has(roleTag)) continue;
    seenRoleAtNode.add(roleTag);
    let key = paramKeyFor(c);
    if (used.has(key)) key = key + "_" + stableHash(c.field, 4);
    used.add(key);
    const isOpt = isOptionalPlaceholder(c.currentValue);
    const p = {
      key,
      label: paramLabelFor(c, candidates),
      type: c.type,
      role: c.role,
      exposure: defaultExposureForType(c.type),
      source: { nodeId: String(c.nodeId), field: c.field },
      defaultValue: c.currentValue == null || isOpt ? "" : c.currentValue,
    };
    if (isOpt) p.optional = true;
    if (c.dynamicPrefix) {
      p.source.dynamicPrefix = c.dynamicPrefix;
      p.source.dynamicZeroBased = !!c.dynamicZeroBased;
    }
    if (Array.isArray(c.options) && c.options.length) p.options = c.options.slice();
    if (c.min != null) p.min = c.min;
    if (c.max != null) p.max = c.max;
    if (c.step != null) p.step = c.step;
    params.push(p);
  }
  return params;
}

/* ───────────── ④ 参数与输出 Schema 校验 ───────────── */

function coerceParamValue(type, value) {
  if (type === "number" || type === "seed") {
    const n = Number(value);
    if (!Number.isFinite(n)) return { ok: false, error: "不是有效数字" };
    return { ok: true, value: type === "seed" ? Math.round(n) : n };
  }
  if (type === "boolean") {
    if (typeof value === "boolean") return { ok: true, value };
    const s = String(value == null ? "" : value).trim().toLowerCase();
    if (s === "true" || s === "1" || s === "yes" || s === "on") return { ok: true, value: true };
    if (s === "false" || s === "0" || s === "no" || s === "off" || s === "") return { ok: true, value: false };
    return { ok: true, value: Boolean(value) };
  }
  if (type === "text" || type === "enum") {
    if (value == null) return { ok: true, value: "" };
    if (typeof value === "object") return { ok: false, error: "文本/枚举参数不能是对象" };
    return { ok: true, value: String(value) };
  }
  if (type === "image_list") {
    if (Array.isArray(value)) {
      const list = value
        .map((item) => {
          if (item && typeof item === "object") {
            return String(item.comfyName || item.uploadedName || item.path || item.localPath || item.name || "").trim();
          }
          return String(item == null ? "" : item).trim();
        })
        .filter(Boolean);
      return { ok: true, value: list };
    }
    if (typeof value === "string") {
      const list = value
        .split(/[\r\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      return { ok: true, value: list };
    }
    if (value == null) return { ok: true, value: [] };
    return { ok: false, error: "image_list 参数必须是路径数组" };
  }
  if (type === "image" || type === "mask" || type === "video" || type === "audio") {
    if (value && typeof value === "object") {
      const p = String(value.path || value.localPath || value.comfyName || value.name || "");
      if (!p) return { ok: false, error: "素材参数缺少路径" };
      return { ok: true, value: p };
    }
    return { ok: true, value: String(value == null ? "" : value) };
  }
  return { ok: false, error: "未知参数类型：" + type };
}

function normalizeParams(list, graph) {
  const errors = [];
  const params = [];
  const used = new Set();
  const arr = Array.isArray(list) ? list : [];
  if (!arr.length) return { ok: true, params: [], errors: [] };

  for (let i = 0; i < arr.length; i++) {
    const raw = arr[i];
    const at = "第 " + (i + 1) + " 条参数";
    if (!isPlainObject(raw)) {
      errors.push(at + "：不是对象。");
      continue;
    }
    const key = String(raw.key || "").trim();
    if (!key) errors.push(at + "：缺少 key。");
    else if (!/^[A-Za-z0-9_.\-]{1,64}$/.test(key)) errors.push(at + "：key 只能含字母数字与 _ . -（" + key + "）");
    else if (used.has(key)) errors.push(at + "：key 重复（" + key + "）");
    if (key) used.add(key);

    const type = String(raw.type || "").trim();
    if (!PARAM_TYPE_SET.has(type)) errors.push(at + "：type 必须是 " + PARAM_TYPES.join(" / ") + "（当前：" + (type || "空") + "）");

    const src = isPlainObject(raw.source) ? raw.source : {};
    const nodeId = String(src.nodeId || "").trim();
    const field = String(src.field || "").trim();
    const isDynList = type === "image_list" || !!src.dynamicPrefix;
    const isDynH3 = !!src.dynamicH3Ref;
    if (!nodeId || !field) {
      errors.push(at + "：source 需要 {nodeId, field}。");
    } else if (graph) {
      const node = graph[nodeId];
      if (!node) errors.push(at + "：图里不存在节点 " + nodeId + "。");
      else if (!isDynList && !isDynH3 && (!isPlainObject(node.inputs) || !(field in node.inputs))) {
        errors.push(at + "：节点 " + nodeId + " 没有字段 " + field + "。");
      }
    }

    const label = normalizeTitle(raw.label) || (nodeId && field ? nodeId + "." + field : key);
    let defaultValue = raw.defaultValue;
    if (graph && nodeId && field && !isDynList && !isDynH3 && graph[nodeId] && isPlainObject(graph[nodeId].inputs) && field in graph[nodeId].inputs) {
      const cur = graph[nodeId].inputs[field];
      if (!isLink(cur)) defaultValue = cur;
    }
    if (type && PARAM_TYPE_SET.has(type) && defaultValue != null && defaultValue !== "") {
      const co = coerceParamValue(type, defaultValue);
      if (co.ok) defaultValue = co.value;
      else errors.push(at + "：默认值" + co.error);
    }
    const role = String(raw.role || "").trim();
    const exposure = raw.exposure === "panel" || raw.exposure === "port" ? raw.exposure : defaultExposureForType(type || "text");
    const isOptDefault = isOptionalPlaceholder(defaultValue);
    const outParam = {
      key: key || "p_" + i,
      label,
      type: type || "text",
      role,
      exposure,
      source: { nodeId, field },
      defaultValue: defaultValue == null || isOptDefault ? (type === "image_list" ? [] : "") : defaultValue,
    };
    if (src.dynamicPrefix) {
      outParam.source.dynamicPrefix = String(src.dynamicPrefix);
      outParam.source.dynamicZeroBased = !!src.dynamicZeroBased;
    }
    if (src.dynamicH3Ref) {
      outParam.source.dynamicH3Ref = String(src.dynamicH3Ref);
      outParam.optional = true;
    }
    if (Array.isArray(raw.options) && raw.options.length) outParam.options = raw.options.map(String);
    if (Number.isFinite(Number(raw.min))) outParam.min = Number(raw.min);
    if (Number.isFinite(Number(raw.max))) outParam.max = Number(raw.max);
    if (Number.isFinite(Number(raw.step))) outParam.step = Number(raw.step);
    if (raw.group) outParam.group = String(raw.group);
    if (raw.optional || isOptDefault) outParam.optional = true;
    params.push(outParam);
  }
  return { ok: !errors.length, params, errors };
}

function normalizeOutputs(list, graph, scan) {
  const s = scan || (graph ? scanGraph(graph) : { outputs: [] });
  const arr = Array.isArray(list) ? list : [];
  const byId = new Map((s.outputs || []).map((o) => [String(o.nodeId), o]));
  const out = [];
  const seen = new Set();
  for (let i = 0; i < arr.length; i++) {
    const raw = arr[i];
    if (!isPlainObject(raw)) continue;
    const nodeId = String(raw.nodeId || "").trim();
    if (!nodeId || seen.has(nodeId)) continue;
    const hit = byId.get(nodeId);
    if (graph && !hit) continue;
    seen.add(nodeId);
    const kind =
      raw.kind === "video" || raw.kind === "audio" || raw.kind === "image"
        ? raw.kind
        : hit
          ? hit.outputKind
          : "image";
    out.push({
      key: String(raw.key || "out_" + nodeId).replace(/[^A-Za-z0-9_.\-]/g, "_"),
      label: normalizeTitle(raw.label) || (hit && (hit.nodeTitle || hit.classType)) || "输出 " + nodeId,
      kind,
      nodeId,
      classType: (hit && hit.classType) || String(raw.classType || ""),
    });
  }
  return out;
}

function defaultOutputsForScan(scan, preferredKind) {
  const outs = (scan && Array.isArray(scan.outputs)) ? scan.outputs : [];
  if (!outs.length) return [];
  let pick = null;
  if (preferredKind) {
    pick = outs.filter((o) => o.outputKind === preferredKind).slice(-1)[0];
  }
  if (!pick) {
    const videos = outs.filter((o) => o.isVideo);
    pick = (videos.length ? videos : outs).slice(-1)[0];
  }
  return pick
    ? [
        {
          key: "out_" + pick.nodeId,
          label: pick.nodeTitle || pick.classType || "输出",
          kind: pick.outputKind || (pick.isVideo ? "video" : "image"),
          nodeId: String(pick.nodeId),
          classType: pick.classType || "",
        },
      ]
    : [];
}

function paramSourceExists(graph, param) {
  const src = (param && param.source) || {};
  const node = graph && graph[String(src.nodeId || "")];
  if (!node || !isPlainObject(node.inputs)) return false;
  if (param.type === "image_list" || src.dynamicPrefix || src.dynamicH3Ref) return true;
  return String(src.field || "") in node.inputs;
}

function sameParamSource(a, b) {
  return (
    !!a && !!b &&
    String(a.source && a.source.nodeId) === String(b.source && b.source.nodeId) &&
    String(a.source && a.source.field) === String(b.source && b.source.field)
  );
}

function syncParamsWithScan(params, graph, scan) {
  const s = scan || scanGraph(graph);
  const kept = [];
  const seenSource = new Set();
  for (const p of normalizeParams(Array.isArray(params) ? params : [], null).params) {
    const q = { ...p };
    if (!paramSourceExists(graph, q)) q.stale = true;
    else if (q.type !== "image_list" && !(q.source && (q.source.dynamicPrefix || q.source.dynamicH3Ref))) {
      const cur = graph[String(q.source.nodeId)].inputs[q.source.field];
      if (!isLink(cur)) {
        if (isOptionalPlaceholder(cur)) {
          q.defaultValue = "";
          q.optional = true;
        } else {
          q.defaultValue = cur;
        }
      }
    }
    const candMatch = (s.candidates || []).find((c) => String(c.nodeId) === String(q.source.nodeId) && String(c.field) === String(q.source.field));
    if (candMatch) {
      if (Array.isArray(candMatch.options) && candMatch.options.length) q.options = candMatch.options.slice();
      if (candMatch.min != null) q.min = candMatch.min;
      if (candMatch.max != null) q.max = candMatch.max;
      if (candMatch.step != null) q.step = candMatch.step;
    }
    seenSource.add(String(q.source.nodeId) + "|" + String(q.source.field));
    kept.push(q);
  }
  let added = 0;
  for (const cand of s.candidates) {
    if (!cand.suggested) continue;
    const src = String(cand.nodeId) + "|" + String(cand.field);
    if (seenSource.has(src)) continue;
    seenSource.add(src);
    let key = paramKeyFor(cand);
    if (kept.some((k) => k.key === key)) key = key + "_" + stableHash(cand.field, 4);
    const isOpt = isOptionalPlaceholder(cand.currentValue);
    const p = {
      key,
      label: paramLabelFor(cand, s.candidates),
      type: cand.type,
      role: cand.role,
      exposure: defaultExposureForType(cand.type),
      source: { nodeId: String(cand.nodeId), field: cand.field },
      defaultValue: isOpt ? "" : cand.currentValue,
    };
    if (isOpt) p.optional = true;
    if (cand.dynamicPrefix) {
      p.source.dynamicPrefix = cand.dynamicPrefix;
      p.source.dynamicZeroBased = !!cand.dynamicZeroBased;
    }
    if (Array.isArray(cand.options) && cand.options.length) p.options = cand.options.slice();
    if (cand.min != null) p.min = cand.min;
    if (cand.max != null) p.max = cand.max;
    if (cand.step != null) p.step = cand.step;
    kept.push(p);
    added++;
  }
  return { params: kept, added, stale: kept.filter((k) => k.stale).length };
}

/* ───────────── ④.5 工作流自动修复与 MTNode 变量适配 ───────────── */

/**
 * 纯函数递归下降数学表达式求值器（无 eval / new Function）。
 * 支持加减乘除、Python 语义取模（正余数）、幂(** / ^)、一元正负号，以及常用数学函数。
 */
function evalSafeMathExpr(expr, vars) {
  const src = String(expr || "").trim();
  if (!src || src.length > 512) return null;
  const env = isPlainObject(vars) ? vars : {};
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let end = i;
      let sawDot = false;
      while (end < src.length && (/[0-9]/.test(src[end]) || (src[end] === "." && !sawDot))) {
        if (src[end] === ".") sawDot = true;
        end++;
      }
      if (end < src.length && (src[end] === "e" || src[end] === "E")) {
        let expEnd = end + 1;
        if (src[expEnd] === "+" || src[expEnd] === "-") expEnd++;
        if (/[0-9]/.test(src[expEnd] || "")) {
          while (expEnd < src.length && /[0-9]/.test(src[expEnd])) expEnd++;
          end = expEnd;
        }
      }
      const num = Number(src.slice(i, end));
      if (!Number.isFinite(num)) return null;
      tokens.push({ t: "num", v: num });
      i = end;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let end = i + 1;
      while (end < src.length && /[A-Za-z0-9_]/.test(src[end])) end++;
      tokens.push({ t: "id", v: src.slice(i, end) });
      i = end;
      continue;
    }
    if (ch === "*" && src[i + 1] === "*") {
      tokens.push({ t: "op", v: "**" });
      i += 2;
      continue;
    }
    if ("+-*/%^(),".includes(ch)) {
      tokens.push({ t: ch === "(" || ch === ")" || ch === "," ? ch : "op", v: ch });
      i++;
      continue;
    }
    return null;
  }

  let pos = 0;
  const peek = () => tokens[pos] || null;
  const next = () => tokens[pos++] || null;

  function parseExpr() {
    let left = parseTerm();
    if (left == null) return null;
    while (peek() && peek().t === "op" && (peek().v === "+" || peek().v === "-")) {
      const op = next().v;
      const right = parseTerm();
      if (right == null) return null;
      left = op === "+" ? left + right : left - right;
    }
    return Number.isFinite(left) ? left : null;
  }

  function parseTerm() {
    let left = parsePower();
    if (left == null) return null;
    while (peek() && peek().t === "op" && (peek().v === "*" || peek().v === "/" || peek().v === "%")) {
      const op = next().v;
      const right = parsePower();
      if (right == null) return null;
      if (op === "*") left = left * right;
      else if (op === "/") {
        if (right === 0) return null;
        left = left / right;
      } else {
        if (right === 0) return null;
        left = ((left % right) + right) % right;
      }
    }
    return Number.isFinite(left) ? left : null;
  }

  function parsePower() {
    const base = parseUnary();
    if (base == null) return null;
    if (peek() && peek().t === "op" && (peek().v === "**" || peek().v === "^")) {
      next();
      const exp = parsePower();
      if (exp == null) return null;
      const res = Math.pow(base, exp);
      return Number.isFinite(res) ? res : null;
    }
    return base;
  }

  function parseUnary() {
    if (peek() && peek().t === "op" && (peek().v === "+" || peek().v === "-")) {
      const op = next().v;
      const v = parseUnary();
      if (v == null) return null;
      return op === "-" ? -v : v;
    }
    return parsePrimary();
  }

  function callMathFn(name, args) {
    if (!args.length) return null;
    const key = String(name || "").toLowerCase();
    switch (key) {
      case "max": return Math.max(...args);
      case "min": return Math.min(...args);
      case "round": return args.length === 1 ? Math.round(args[0]) : Number(args[0].toFixed(Math.max(0, Math.min(10, Math.round(args[1])))));
      case "floor": return Math.floor(args[0]);
      case "ceil": return Math.ceil(args[0]);
      case "abs": return Math.abs(args[0]);
      case "int": return Math.trunc(args[0]);
      case "float": return args[0];
      case "sqrt": return args[0] < 0 ? null : Math.sqrt(args[0]);
      case "pow": return args.length >= 2 ? Math.pow(args[0], args[1]) : null;
      case "clamp": return args.length >= 3 ? Math.max(args[1], Math.min(args[2], args[0])) : null;
      default: return null;
    }
  }

  function parsePrimary() {
    const tk = peek();
    if (!tk) return null;
    if (tk.t === "num") {
      next();
      return tk.v;
    }
    if (tk.t === "(") {
      next();
      const v = parseExpr();
      if (v == null || !peek() || peek().t !== ")") return null;
      next();
      return v;
    }
    if (tk.t === "id") {
      next();
      if (peek() && peek().t === "(") {
        next();
        const args = [];
        if (peek() && peek().t !== ")") {
          while (true) {
            const av = parseExpr();
            if (av == null) return null;
            args.push(av);
            if (peek() && peek().t === ",") {
              next();
              continue;
            }
            break;
          }
        }
        if (!peek() || peek().t !== ")") return null;
        next();
        const res = callMathFn(tk.v, args);
        return res != null && Number.isFinite(res) ? res : null;
      }
      if (Object.prototype.hasOwnProperty.call(env, tk.v)) {
        const n = Number(env[tk.v]);
        return Number.isFinite(n) ? n : null;
      }
      if (tk.v === "pi" || tk.v === "PI") return Math.PI;
      if (tk.v === "e" || tk.v === "E") return Math.E;
      return null;
    }
    return null;
  }

  const result = parseExpr();
  if (result == null || pos !== tokens.length || !Number.isFinite(result)) return null;
  return result;
}

function collectGraphLinkCounts(graph) {
  const counts = new Map();
  for (const node of Object.values(graph)) {
    if (!node || !isPlainObject(node.inputs)) continue;
    for (const val of Object.values(node.inputs)) {
      if (!isLink(val)) continue;
      const src = String(val[0]);
      counts.set(src, (counts.get(src) || 0) + 1);
    }
  }
  return counts;
}

function pickInputVal(inputs, keys, fallback) {
  if (!isPlainObject(inputs)) return fallback;
  for (const k of keys) {
    if (Object.prototype.hasOwnProperty.call(inputs, k) && inputs[k] != null && !isLink(inputs[k])) {
      return inputs[k];
    }
  }
  return fallback;
}

function isDeadMediaRef(rawVal, installedInputs) {
  if (rawVal == null) return true;
  if (isLink(rawVal)) return false;
  if (isOptionalPlaceholder(rawVal)) return false;
  const s = String(rawVal).trim();
  if (!s) return true;
  if (/[\\/]/.test(s) || /^[A-Za-z]:/.test(s) || /^https?:\/\//i.test(s)) return true;
  if (/^[0-9a-f]{24,}\.[a-z0-9]{2,6}$/i.test(s)) return true;
  if (/(runninghub|clipspace|comfyui_temp)/i.test(s) || /^example\.(png|jpg|jpeg|webp)$/i.test(s)) return true;
  if (installedInputs instanceof Set && installedInputs.size >= 0 && !installedInputs.has(path.basename(s))) return true;
  return false;
}

function computeResolutionSelectorDims(inputs) {
  const ins = isPlainObject(inputs) ? inputs : {};
  const multiple = Math.max(1, Number(ins.multiple) || 16);
  const wDirect = Number(ins.width);
  const hDirect = Number(ins.height);
  const ratioStr = String(ins.aspect_ratio || ins.ratio || "");
  const mRatio = /(\d+(?:\.\d+)?)\s*[:x×]\s*(\d+(?:\.\d+)?)/i.exec(ratioStr);
  const mp = Number(ins.megapixels);
  if (mRatio && Number.isFinite(mp) && mp > 0) {
    const rw = Number(mRatio[1]);
    const rh = Number(mRatio[2]);
    if (rw > 0 && rh > 0) {
      const total = mp * 1_000_000;
      const hIdeal = Math.sqrt((total * rh) / rw);
      const wIdeal = (hIdeal * rw) / rh;
      const w = Math.max(multiple, Math.round(wIdeal / multiple) * multiple);
      const h = Math.max(multiple, Math.round(hIdeal / multiple) * multiple);
      return [w, h];
    }
  }
  if (Number.isFinite(wDirect) && wDirect > 0 && Number.isFinite(hDirect) && hDirect > 0) {
    return [Math.round(wDirect), Math.round(hDirect)];
  }
  return null;
}

/**
 * 将外部 / RunningHub / 含常量与预览噪声的工作流自动修复为 MTNode 兼容格式：
 *  1. 转换第三方/RunningHub 加载器为标准 LoadImage / LoadImageMask / LoadAudio / LoadVideo（必要时自动补 GetVideoComponents 桥接）
 *  2. 将固定路径、外网 URL、哈希临时文件名或本地不存在的素材替换为可选端口占位，使画布端子可干净覆盖或留空裁剪
 *  3. 内联纯文本包装节点，并把 ResolutionSelector、静态 ComfyMathExpression 及数值常量包装节点解包为目标节点标量变量，让画布能调节分辨率/时长/帧率/步数/种子等参数
 *  4. 升级缺失或非标准输出节点（如 VHS_VideoCombine -> CreateVideo + SaveVideo；孤立 PreviewImage -> SaveImage；移除多余 Preview）
 *  5. 修复常见兼容默认值（如本地无 taeh3.safetensors 时将 ModelPreviewOverrideKJ.tiny_vae 重置为 none）
 *
 * @param {object} graph API 格式工作流图
 * @param {object} [opts]
 * @returns {{ graph: object, changed: boolean, repairs: Array<{kind: string, nodeId: string, text: string}>, scan: object, mappedPorts: object }}
 */
function repairWorkflowForMTNode(graph, opts) {
  const o = isPlainObject(opts) ? opts : {};
  const g = cloneGraph(isPlainObject(graph) ? graph : {});
  const repairs = [];
  const addRepair = (kind, nodeId, text) => repairs.push({ kind, nodeId: String(nodeId || ""), text });

  const missingSet = new Set(
    Array.isArray(o.missingNodes)
      ? o.missingNodes.map((x) => String((x && x.classType) || x || "").trim()).filter(Boolean)
      : [],
  );
  const missingWeightSet = new Set(
    Array.isArray(o.missingWeights)
      ? o.missingWeights.map((x) => String((x && (x.value || x.expectedName)) || x || "").trim().toLowerCase()).filter(Boolean)
      : [],
  );
  const installedInputs = o.installedInputs instanceof Set
    ? o.installedInputs
    : Array.isArray(o.installedInputs)
      ? new Set(o.installedInputs.map((x) => String(x || "")))
      : null;
  let installedWeightNames = null;
  if (o.installedWeights instanceof Set) {
    installedWeightNames = new Set(Array.from(o.installedWeights).map((s) => String(s || "").toLowerCase()));
  } else if (isPlainObject(o.installedWeights)) {
    installedWeightNames = new Set();
    for (const arr of Object.values(o.installedWeights)) {
      if (!Array.isArray(arr)) continue;
      for (const item of arr) {
        const nm = typeof item === "string" ? item : item && (item.name || item.file);
        if (nm) installedWeightNames.add(path.basename(String(nm)).toLowerCase());
      }
    }
  }

  /* ── 1. 第三方 / RunningHub 输入加载器标准化 ── */
  const EXT_IMAGE_RE = /^(RH_LoadImage|LoadImageFromURL|LoadImageBase64|LoadImageOutput|LoadImageKJ|VHS_LoadImagePath|ImageLoad|EasyLoadImage|LoadImageResize)$/i;
  const EXT_MASK_RE = /^(RH_LoadImageMask|LoadMask)$/i;
  const EXT_AUDIO_RE = /^(RH_LoadAudio|VHS_LoadAudio|VHS_LoadAudioUpload|LoadAudioPath|AudioLoad)$/i;
  const EXT_VIDEO_RE = /^(RH_LoadVideo|VHS_LoadVideo|VHS_LoadVideoPath|VHS_LoadVideoFFmpeg|LoadVideoPath)$/i;

  for (const [id, node] of Object.entries(g)) {
    if (!node || !isPlainObject(node.inputs)) continue;
    const cls = String(node.class_type || "");
    const ins = node.inputs;
    if (EXT_IMAGE_RE.test(cls)) {
      const imgVal = pickInputVal(ins, ["image", "img", "url", "image_url", "input_image", "image_path", "file", "filename"], "");
      node.class_type = "LoadImage";
      node.inputs = { image: imgVal, upload: "image" };
      addRepair("loader", id, `节点 #${id}（${cls}）已转换为标准 LoadImage 输入端`);
    } else if (EXT_MASK_RE.test(cls)) {
      const maskVal = pickInputVal(ins, ["image", "mask", "file", "filename"], "");
      node.class_type = "LoadImageMask";
      node.inputs = { image: maskVal, channel: String(ins.channel || "alpha") };
      addRepair("loader", id, `节点 #${id}（${cls}）已转换为标准 LoadImageMask 输入端`);
    } else if (EXT_AUDIO_RE.test(cls)) {
      const audVal = pickInputVal(ins, ["audio", "audio_file", "file", "filename", "audio_path", "input_audio"], "");
      node.class_type = "LoadAudio";
      node.inputs = { audio: audVal };
      addRepair("loader", id, `节点 #${id}（${cls}）已转换为标准 LoadAudio 输入端`);
    } else if (EXT_VIDEO_RE.test(cls)) {
      let feedsRawVideo = false;
      let feedsImagesOrAudio = false;
      for (const target of Object.values(g)) {
        if (!target || !isPlainObject(target.inputs)) continue;
        for (const [f, v] of Object.entries(target.inputs)) {
          if (!isLink(v) || String(v[0]) !== id) continue;
          if (/ref_video_|^video$/i.test(f) || /GetVideoComponents/i.test(String(target.class_type || ""))) {
            feedsRawVideo = true;
          } else {
            feedsImagesOrAudio = true;
          }
        }
      }
      if (/^RH_LoadVideo|LoadVideoPath/i.test(cls) || missingSet.has(cls) || feedsRawVideo || (!o.keepInstalledVhs && /VHS_LoadVideo/i.test(cls))) {
        const vidVal = pickInputVal(ins, ["video", "file", "video_path", "input_video", "filename"], "");
        node.class_type = "LoadVideo";
        node.inputs = { file: vidVal };
        if (feedsImagesOrAudio && /VHS_LoadVideo/i.test(cls)) {
          const gvcId = nextFreeNumericNodeId(g);
          g[gvcId] = {
            class_type: "GetVideoComponents",
            inputs: { video: [id, 0] },
            _meta: { title: "视频拆分" },
          };
          for (const target of Object.values(g)) {
            if (!target || !isPlainObject(target.inputs) || target === g[gvcId]) continue;
            for (const [f, v] of Object.entries(target.inputs)) {
              if (!isLink(v) || String(v[0]) !== id) continue;
              if (/ref_video_|^video$/i.test(f) || /GetVideoComponents/i.test(String(target.class_type || ""))) continue;
              const slot = Number(v[1]) || 0;
              if (slot === 0) target.inputs[f] = [gvcId, 0];
              else if (slot === 2) target.inputs[f] = [gvcId, 1];
            }
          }
        }
        addRepair("loader", id, `节点 #${id}（${cls}）已转换为标准 LoadVideo 输入端`);
      }
    }
  }

  /* ── 2. 清理固定/外部/不存在的素材文件名，使端口可在画布作为变量输入 ── */
  let imgIdx = 0;
  let maskIdx = 0;
  let audIdx = 0;
  let vidIdx = 0;
  for (const id of Object.keys(g).sort((a, b) => (Number(a) - Number(b)) || a.localeCompare(b))) {
    const node = g[id];
    if (!node || !isPlainObject(node.inputs)) continue;
    const cls = String(node.class_type || "");
    if (/^LoadImage$/i.test(cls) && !isLink(node.inputs.image)) {
      if (isDeadMediaRef(node.inputs.image, installedInputs)) {
        const oldVal = String(node.inputs.image || "").trim();
        node.inputs.image = `__optional_img_${imgIdx++}__`;
        addRepair("media_port", id, `图像输入 #${id}${oldVal ? `（原固定文件 ${path.basename(oldVal).slice(0, 24)}）` : ""} 已转为画布可变端口`);
      }
    } else if (/^LoadImageMask$/i.test(cls) && !isLink(node.inputs.image)) {
      if (isDeadMediaRef(node.inputs.image, installedInputs)) {
        node.inputs.image = `__optional_mask_${maskIdx++}__`;
        addRepair("media_port", id, `蒙版输入 #${id} 已转为画布可变端口`);
      }
    } else if (/^LoadAudio$/i.test(cls) && !isLink(node.inputs.audio)) {
      if (isDeadMediaRef(node.inputs.audio, installedInputs)) {
        node.inputs.audio = `__optional_aud_${audIdx++}__`;
        addRepair("media_port", id, `音频输入 #${id} 已转为画布可变端口`);
      }
    } else if (/^LoadVideo$/i.test(cls) && !isLink(node.inputs.file)) {
      if (isDeadMediaRef(node.inputs.file, installedInputs)) {
        node.inputs.file = `__optional_vid_${vidIdx++}__`;
        addRepair("media_port", id, `视频输入 #${id} 已转为画布可变端口`);
      }
    }
  }

  /* ── 3. 内联文本包装 + 解包常量/分辨率/数学计算节点，暴露标量参数为画布变量 ── */
  const TEXT_WRAPPER_RE = /^(PrimitiveString|PrimitiveStringMultiline|CR Prompt Text|Text Multiline|String Literal|StringLiteral|easy string|JWString)$/i;
  const SCALAR_WRAPPER_RE = /^(PrimitiveInt|PrimitiveFloat|INTConstant|FloatConstant|Seed \(rgthree\)|CR Seed|ImpactInt|easy int|easy float|easy seed|Number|Int|Float)$/i;
  const INT_TARGET_FIELD_RE = /^(length|frames|num_frames|video_length|frame_count|width|height|steps|fps|frame_rate|seed|noise_seed|batch_size|bit_depth)$/i;

  const unwrappedHelperIds = new Set();
  for (let pass = 0; pass < 4; pass++) {
    let passChanged = false;
    for (const [id, node] of Object.entries(g)) {
      if (!node || !isPlainObject(node.inputs)) continue;
      const cls = String(node.class_type || "");
      const ins = node.inputs;

      if (/ResolutionSelector/i.test(cls)) {
        if (Object.values(ins).some(isLink)) continue;
        const dims = computeResolutionSelectorDims(ins);
        if (!dims) continue;
        let touched = 0;
        for (const target of Object.values(g)) {
          if (!target || !isPlainObject(target.inputs)) continue;
          for (const [f, v] of Object.entries(target.inputs)) {
            if (!isLink(v) || String(v[0]) !== id) continue;
            const slot = Number(v[1]) || 0;
            if (slot === 0 || slot === 1) {
              target.inputs[f] = slot === 0 ? dims[0] : dims[1];
              touched++;
            }
          }
        }
        if (touched) {
          unwrappedHelperIds.add(id);
          passChanged = true;
          addRepair("unwrap_param", id, `分辨率选择器 #${id} 已解包为标量宽高（${dims[0]}×${dims[1]}），可在 H3 节点中直接调节`);
        }
        continue;
      }

      if (/ComfyMathExpression|MathExpression/i.test(cls)) {
        if (Object.values(ins).some(isLink)) continue;
        const expr = typeof ins.expression === "string" ? ins.expression : "";
        if (!expr.trim()) continue;
        const vars = {};
        for (const [k, v] of Object.entries(ins)) {
          if (k === "expression") continue;
          if (k === "values" && isPlainObject(v)) {
            for (const [vk, vv] of Object.entries(v)) {
              const nv = Number(vv);
              if (Number.isFinite(nv)) vars[vk] = nv;
            }
          } else if (k.startsWith("values.")) {
            const nv = Number(v);
            if (Number.isFinite(nv)) vars[k.slice(7)] = nv;
          } else {
            const nv = Number(v);
            if (Number.isFinite(nv)) vars[k] = nv;
          }
        }
        const computed = evalSafeMathExpr(expr, vars);
        if (computed == null) continue;
        let touched = 0;
        const intVal = Math.round(computed);
        for (const target of Object.values(g)) {
          if (!target || !isPlainObject(target.inputs)) continue;
          for (const [f, v] of Object.entries(target.inputs)) {
            if (!isLink(v) || String(v[0]) !== id) continue;
            const slot = Number(v[1]) || 0;
            target.inputs[f] = (slot === 0 || INT_TARGET_FIELD_RE.test(f)) ? intVal : computed;
            touched++;
          }
        }
        if (touched) {
          unwrappedHelperIds.add(id);
          passChanged = true;
          addRepair("unwrap_param", id, `数学表达式 #${id} 已静态求值解包（${intVal}），时长/数值参数已转为可直接调节的变量`);
        }
        continue;
      }

      if (SCALAR_WRAPPER_RE.test(cls)) {
        if (Object.values(ins).some(isLink)) continue;
        const rawNum = pickInputVal(ins, ["value", "int", "float", "number", "seed", "Number", "a"], undefined);
        const num = Number(rawNum);
        if (rawNum == null || rawNum === "" || !Number.isFinite(num)) continue;
        let touched = 0;
        for (const target of Object.values(g)) {
          if (!target || !isPlainObject(target.inputs)) continue;
          for (const [f, v] of Object.entries(target.inputs)) {
            if (!isLink(v) || String(v[0]) !== id) continue;
            target.inputs[f] = INT_TARGET_FIELD_RE.test(f) ? Math.round(num) : num;
            touched++;
          }
        }
        if (touched) {
          unwrappedHelperIds.add(id);
          passChanged = true;
          addRepair("unwrap_param", id, `数值常量节点 #${id}（${cls}=${num}）已内联为可调变量参数`);
        }
        continue;
      }

      if (TEXT_WRAPPER_RE.test(cls)) {
        if (Object.values(ins).some(isLink)) continue;
        const rawTxt = pickInputVal(ins, ["text", "string", "value", "prompt"], undefined);
        if (typeof rawTxt !== "string") continue;
        let touched = 0;
        let blocked = false;
        for (const target of Object.values(g)) {
          if (!target || !isPlainObject(target.inputs)) continue;
          for (const [f, v] of Object.entries(target.inputs)) {
            if (!isLink(v) || String(v[0]) !== id) continue;
            if (/^(prompt|text|positive|negative|caption|string|description)$/i.test(f)) {
              target.inputs[f] = rawTxt;
              touched++;
            } else {
              blocked = true;
            }
          }
        }
        if (touched && !blocked) {
          unwrappedHelperIds.add(id);
          passChanged = true;
          addRepair("unwrap_text", id, `文本包装节点 #${id}（${cls}）已内联到下游提示词参数`);
        }
      }
    }
    const counts = collectGraphLinkCounts(g);
    for (const hid of unwrappedHelperIds) {
      if (g[hid] && !counts.get(hid)) {
        delete g[hid];
        passChanged = true;
      }
    }
    if (!passChanged) break;
  }

  /* ── 4. 清理仅展示类孤立辅助节点与多余预览，并升级输出节点 ── */
  const DISPLAY_SINK_RE = /^(PreviewAny|ShowText|ShowText\|pysssss|Display Int|Display Text|DisplayAny|Note)$/i;
  const countsAfterUnwrap = collectGraphLinkCounts(g);
  for (const [id, node] of Object.entries(g)) {
    if (!node) continue;
    const cls = String(node.class_type || "");
    if (DISPLAY_SINK_RE.test(cls) && !countsAfterUnwrap.get(id)) {
      delete g[id];
      addRepair("strip_noise", id, `已清理无下游依赖的展示节点 #${id}（${cls}）`);
    }
  }

  const REAL_SAVE_RE = /(SaveVideo|SaveAnimated|SaveImage|SaveAudio|SaveWebM|SaveGIF|Save3D|VideoCombine|SaveTensor|StoreVideo)/i;
  for (const [id, node] of Object.entries(g)) {
    if (!node || !isPlainObject(node.inputs)) continue;
    const cls = String(node.class_type || "");
    const ins = node.inputs;
    if (/^VHS_VideoCombine$/i.test(cls) && (missingSet.has(cls) || o.upgradeVhs !== false)) {
      const cvId = nextFreeNumericNodeId(g);
      const fpsVal = Number(pickInputVal(ins, ["frame_rate", "fps"], 24));
      const cvInputs = {
        images: ins.images,
        fps: Number.isFinite(fpsVal) && fpsVal > 0 ? fpsVal : 24,
        bit_depth: Number.isFinite(Number(ins.bit_depth)) ? Number(ins.bit_depth) : 8,
      };
      if (isLink(ins.audio)) cvInputs.audio = ins.audio;
      g[cvId] = {
        class_type: "CreateVideo",
        inputs: cvInputs,
        _meta: { title: "合成视频" },
      };
      node.class_type = "SaveVideo";
      node.inputs = {
        video: [cvId, 0],
        filename_prefix: String(pickInputVal(ins, ["filename_prefix"], "mtnode_out") || "mtnode_out"),
        format: "auto",
        codec: "auto",
      };
      addRepair("output", id, `输出节点 #${id}（VHS_VideoCombine）已升级为内置 CreateVideo + SaveVideo，帧率 (${cvInputs.fps}) 与编码已对齐变量`);
    } else if (/^RH_SaveVideo$/i.test(cls)) {
      node.class_type = "SaveVideo";
      node.inputs = {
        video: ins.video || ins.images,
        filename_prefix: String(pickInputVal(ins, ["filename_prefix"], "mtnode_out") || "mtnode_out"),
        format: String(ins.format || "auto"),
        codec: String(ins.codec || "auto"),
      };
      addRepair("output", id, `输出节点 #${id}（${cls}）已升级为标准 SaveVideo`);
    } else if (/^RH_SaveImage$/i.test(cls)) {
      node.class_type = "SaveImage";
      node.inputs = {
        images: ins.images || ins.image,
        filename_prefix: String(pickInputVal(ins, ["filename_prefix"], "mtnode_out") || "mtnode_out"),
      };
      addRepair("output", id, `输出节点 #${id}（${cls}）已升级为标准 SaveImage`);
    } else if (/^RH_SaveAudio$/i.test(cls)) {
      node.class_type = "SaveAudio";
      node.inputs = {
        audio: ins.audio,
        filename_prefix: String(pickInputVal(ins, ["filename_prefix"], "mtnode_out") || "mtnode_out"),
      };
      addRepair("output", id, `输出节点 #${id}（${cls}）已升级为标准 SaveAudio`);
    }
  }

  const hasRealSaveOutput = Object.values(g).some(
    (n) => n && REAL_SAVE_RE.test(String(n.class_type || "")) && !/^Preview/i.test(String(n.class_type || "")),
  );
  for (const [id, node] of Object.entries(g)) {
    if (!node) continue;
    const cls = String(node.class_type || "");
    if (/^(PreviewImage|SaveImageWebsocket)$/i.test(cls)) {
      const usedCount = collectGraphLinkCounts(g).get(id) || 0;
      if (hasRealSaveOutput && !usedCount) {
        delete g[id];
        addRepair("strip_noise", id, `已清理仅预览节点 #${id}（${cls}）`);
      } else if (!hasRealSaveOutput && /^PreviewImage$/i.test(cls) && node.inputs && isLink(node.inputs.images)) {
        node.class_type = "SaveImage";
        node.inputs = { images: node.inputs.images, filename_prefix: "mtnode_out" };
        addRepair("output", id, `唯一预览节点 #${id}（PreviewImage）已升级为 SaveImage 产物输出`);
      }
    }
  }

  /* ── 5. 常见组件默认值兼容性修复 ── */
  for (const [id, node] of Object.entries(g)) {
    if (!node || !isPlainObject(node.inputs)) continue;
    const cls = String(node.class_type || "");
    const ins = node.inputs;
    if (/^ModelPreviewOverrideKJ$/i.test(cls)) {
      const tv = String(ins.tiny_vae || "").trim();
      if (tv && tv.toLowerCase() !== "none") {
        const tvBase = path.basename(tv).toLowerCase();
        const missingHere = missingWeightSet.has(tvBase) || (installedWeightNames && !installedWeightNames.has(tvBase));
        if (missingHere) {
          ins.tiny_vae = "none";
          addRepair("compat", id, `预览覆盖节点 #${id} 的缺失轻量 VAE（${tv}）已重置为 none`);
        }
      }
    } else if (/^BlockSparseAttention$/i.test(cls)) {
      const obj = isPlainObject(o.objectInfo) ? o.objectInfo[cls] : null;
      const allowed = obj && obj.input && obj.input.required && Array.isArray(obj.input.required.dense_blocks) && Array.isArray(obj.input.required.dense_blocks[0])
        ? obj.input.required.dense_blocks[0]
        : null;
      if (allowed && allowed.length && ins.dense_blocks != null && !allowed.includes(ins.dense_blocks)) {
        const oldVal = ins.dense_blocks;
        ins.dense_blocks = allowed.includes("Sol-Attn (adaptive tau)") ? "Sol-Attn (adaptive tau)" : allowed[0];
        addRepair("compat", id, `注意力节点 #${id} 的不兼容选项 ${oldVal} 已调整为 ${ins.dense_blocks}`);
      }
    }
  }

  /* ── 6. H3 节点输入端对齐内置 R2V（图/视/音参考）与 FL2VA（首末帧） ── */
  if (o.alignH3Refs !== false) {
    const clampInt = (val, lo, hi, fallback) => {
      const n = Number(val);
      return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n))) : fallback;
    };
    const targetImgCount = clampInt(o.r2vRefImages, 0, 20, 9);
    const targetVidCount = clampInt(o.r2vRefVideos, 0, 6, 3);
    const targetAudCount = clampInt(o.r2vRefAudios, 0, 6, 3);

    for (const [h3Id, h3Node] of Object.entries(g)) {
      if (!h3Node || !isPlainObject(h3Node.inputs)) continue;
      const h3Cls = String(h3Node.class_type || "");
      const ins = h3Node.inputs;

      if (/MiniMaxH3ReferenceToVideo/i.test(h3Cls)) {
        /* 6a. 扁平化 V3 嵌套键（ref_images.ref_image_k → ref_image_k 等），兼容 10+ 路而不触发 Autogrow 上限 */
        let flattened = 0;
        for (const [dottedPrefix, flatPrefix] of [
          ["ref_images.", "ref_image_"],
          ["ref_videos.", "ref_video_"],
          ["ref_video_audios.", "ref_video_audio_"],
          ["ref_audios.", "ref_audio_"],
        ]) {
          for (const k of Object.keys(ins)) {
            if (!k.startsWith(dottedPrefix)) continue;
            const flatKey = k.slice(dottedPrefix.length);
            if (!flatKey.startsWith(flatPrefix)) continue;
            if (!(flatKey in ins)) ins[flatKey] = ins[k];
            delete ins[k];
            flattened++;
          }
        }
        const added = { img: 0, vid: 0, aud: 0 };
        for (let k = 0; k < targetImgCount; k++) {
          const fk = "ref_image_" + k;
          if (isLink(ins[fk])) continue;
          const lid = nextFreeNumericNodeId(g);
          g[lid] = {
            class_type: "LoadImage",
            inputs: { image: `__optional_r2v_img_${k}__`, upload: "image" },
            _meta: { title: "参考图 " + (k + 1) },
          };
          ins[fk] = [lid, 0];
          added.img++;
        }
        for (let k = 0; k < targetVidCount; k++) {
          const fk = "ref_video_" + k;
          if (isLink(ins[fk])) continue;
          const vn = nextFreeNumericNodeId(g);
          g[vn] = {
            class_type: "LoadVideo",
            inputs: { file: `__optional_r2v_vid_${k}__` },
            _meta: { title: "参考视频 " + (k + 1) },
          };
          const gn = nextFreeNumericNodeId(g);
          g[gn] = {
            class_type: "GetVideoComponents",
            inputs: { video: [vn, 0] },
            _meta: { title: "参考视频拆分 " + (k + 1) },
          };
          ins[fk] = [gn, 0];
          ins["ref_video_audio_" + k] = [gn, 1];
          added.vid++;
        }
        for (let k = 0; k < targetAudCount; k++) {
          const fk = "ref_audio_" + k;
          if (isLink(ins[fk])) continue;
          const an = nextFreeNumericNodeId(g);
          g[an] = {
            class_type: "LoadAudio",
            inputs: { audio: `__optional_r2v_aud_${k}__` },
            _meta: { title: "参考音频 " + (k + 1) },
          };
          ins[fk] = [an, 0];
          added.aud++;
        }
        if (flattened || added.img || added.vid || added.aud) {
          addRepair(
            "h3_r2v_align",
            h3Id,
            `已按内置 R2V 对齐工作流 #${h3Id} 参考端子（补充参考图 ${added.img} 路 · 参考视频 ${added.vid} 路 · 参考音频 ${added.aud} 路` +
              (flattened ? ` · 扁平化 ${flattened} 组 V3 槽位` : "") +
              "）",
          );
        }
      } else if (/MiniMaxH3ImageToVideo/i.test(h3Cls)) {
        const addedFrames = [];
        if (!isLink(ins.first_frame)) {
          const fn = nextFreeNumericNodeId(g);
          g[fn] = {
            class_type: "LoadImage",
            inputs: { image: "__optional_first_frame__", upload: "image" },
            _meta: { title: "首帧图像" },
          };
          const sn = nextFreeNumericNodeId(g);
          g[sn] = {
            class_type: "ImageScale",
            inputs: {
              image: [fn, 0],
              upscale_method: "lanczos",
              width: Number(ins.width) || 1280,
              height: Number(ins.height) || 704,
              crop: "center",
            },
            _meta: { title: "首帧等比裁切" },
          };
          ins.first_frame = [sn, 0];
          addedFrames.push("首帧图像");
        }
        if (!isLink(ins.last_frame)) {
          const ln = nextFreeNumericNodeId(g);
          g[ln] = {
            class_type: "LoadImage",
            inputs: { image: "__optional_last_frame__", upload: "image" },
            _meta: { title: "末帧图像" },
            };
          ins.last_frame = [ln, 0];
          addedFrames.push("末帧图像");
        }
        if (addedFrames.length) {
          addRepair("h3_fl2va_align", h3Id, `已按内置首尾帧模式补全 #${h3Id} 端口：${addedFrames.join(" + ")}`);
        }
      }
    }
  }

  const changed = repairs.length > 0 || JSON.stringify(g) !== JSON.stringify(graph);
  const scan = scanGraph(g, { extraScanRules: o.extraScanRules });
  const suggestedParams = normalizeParams(scan.suggested || [], g).params;
  const mappedPorts = {
    mediaInputs: suggestedParams
      .filter((p) => p.exposure === "port" || p.type === "image" || p.type === "mask" || p.type === "video" || p.type === "audio" || p.type === "image_list")
      .map((p) => ({ key: p.key, label: p.label, type: p.type, optional: !!p.optional, nodeId: p.source && p.source.nodeId })),
    params: suggestedParams
      .filter((p) => p.exposure !== "port" && p.type !== "image" && p.type !== "mask" && p.type !== "video" && p.type !== "audio" && p.type !== "image_list")
      .map((p) => ({ key: p.key, label: p.label, type: p.type, role: p.role || "", defaultValue: p.defaultValue, nodeId: p.source && p.source.nodeId })),
    outputs: (scan.outputs || []).map((out) => ({
      nodeId: out.nodeId,
      classType: out.classType,
      outputKind: out.outputKind,
    })),
  };

  return {
    graph: g,
    changed,
    repairs,
    scan,
    suggestedParams,
    mappedPorts,
  };
}

/* ───────────── ⑤ 注入映射 applyMapping ───────────── */

const OPTIONAL_PLACEHOLDER_RE = /^__optional_[a-z0-9_]+__$/i;

function isOptionalPlaceholder(val) {
  return typeof val === "string" && OPTIONAL_PLACEHOLDER_RE.test(val.trim());
}

/** 从克隆图中干净移除未接入的可选 Load* 节点及其独占的 ImageScale / GetVideoComponents 中继节点 */
function pruneUnusedMediaNode(graph, mediaNodeId) {
  const id = String(mediaNodeId || "");
  if (!graph[id]) return;
  const downstreamRelayIds = [];
  for (const [nid, node] of Object.entries(graph)) {
    if (!node || !isPlainObject(node.inputs)) continue;
    for (const [field, val] of Object.entries(node.inputs)) {
      if (isLink(val) && String(val[0]) === id) {
        delete node.inputs[field];
        if (
          (node.class_type === "ImageScale" && field === "image") ||
          (node.class_type === "GetVideoComponents" && field === "video")
        ) {
          downstreamRelayIds.push(nid);
        }
      }
    }
  }
  delete graph[id];
  for (const sid of downstreamRelayIds) {
    for (const [, node] of Object.entries(graph)) {
      if (!node || !isPlainObject(node.inputs)) continue;
      for (const [field, val] of Object.entries(node.inputs)) {
        if (isLink(val) && String(val[0]) === sid) {
          delete node.inputs[field];
        }
      }
    }
    delete graph[sid];
  }
}

/** 紧缩 R2V 多参考槽号：支持扁平 (ref_image_k) 与 V3 嵌套 (ref_images.ref_image_k) 重排为连续 0..N，避免跳号 */
function compactH3RefInputs(graph) {
  for (const node of Object.values(isPlainObject(graph) ? graph : {})) {
    if (!node || !isPlainObject(node.inputs)) continue;
    if (!/MiniMaxH3ReferenceToVideo/i.test(String(node.class_type || ""))) continue;
    for (const [subPrefix, prefix] of [
      ["", "ref_image_"],
      ["ref_images.", "ref_image_"],
      ["", "ref_audio_"],
      ["ref_audios.", "ref_audio_"],
    ]) {
      const pairs = [];
      for (const k of Object.keys(node.inputs)) {
        if (subPrefix ? !k.startsWith(subPrefix) : k.includes(".")) continue;
        const tail = subPrefix ? k.slice(subPrefix.length) : k;
        const m = new RegExp("^" + prefix + "(\\d+)$", "i").exec(tail);
        if (!m) continue;
        pairs.push({ idx: Number(m[1]), key: k, val: node.inputs[k] });
      }
      if (!pairs.length) continue;
      pairs.sort((a, b) => a.idx - b.idx);
      for (const p of pairs) delete node.inputs[p.key];
      pairs.forEach((p, newIdx) => {
        node.inputs[subPrefix + prefix + newIdx] = p.val;
      });
    }
    for (const [vidSub, audSub] of [
      ["", ""],
      ["ref_videos.", "ref_video_audios."],
    ]) {
      const vidPairs = [];
      for (const k of Object.keys(node.inputs)) {
        if (vidSub ? !k.startsWith(vidSub) : k.includes(".")) continue;
        const tail = vidSub ? k.slice(vidSub.length) : k;
        const m = /^ref_video_(\d+)$/i.exec(tail);
        if (!m) continue;
        const oldIdx = Number(m[1]);
        const audKey = audSub + "ref_video_audio_" + oldIdx;
        vidPairs.push({
          idx: oldIdx,
          key: k,
          val: node.inputs[k],
          audVal: node.inputs[audKey],
        });
      }
      if (vidPairs.length) {
        vidPairs.sort((a, b) => a.idx - b.idx);
        for (const k of Object.keys(node.inputs)) {
          if (vidSub && k.startsWith(vidSub) && /^ref_video_\d+$/i.test(k.slice(vidSub.length))) delete node.inputs[k];
          else if (audSub && k.startsWith(audSub) && /^ref_video_audio_\d+$/i.test(k.slice(audSub.length))) delete node.inputs[k];
          else if (!vidSub && !k.includes(".") && /^ref_video_(?:audio_)?\d+$/i.test(k)) delete node.inputs[k];
        }
        vidPairs.forEach((p, newIdx) => {
          node.inputs[vidSub + "ref_video_" + newIdx] = p.val;
          if (p.audVal != null) node.inputs[audSub + "ref_video_audio_" + newIdx] = p.audVal;
        });
      }
    }
  }
}

/** 同步 ImageScale 与下游 MiniMaxH3 节点目标分辨率（用户改宽/高时自动跟上） */
function syncImageScaleDimensions(graph) {
  for (const node of Object.values(graph)) {
    if (!node || !isPlainObject(node.inputs)) continue;
    if (!/MiniMaxH3(ImageToVideo|ReferenceToVideo)/i.test(String(node.class_type || ""))) continue;
    const w = Number(node.inputs.width);
    const h = Number(node.inputs.height);
    if (!Number.isFinite(w) || !Number.isFinite(h)) continue;
    const ff = node.inputs.first_frame;
    if (isLink(ff)) {
      const up = graph[String(ff[0])];
      if (up && up.class_type === "ImageScale" && isPlainObject(up.inputs)) {
        up.inputs.width = w;
        up.inputs.height = h;
      }
    }
  }
}

function setGraphInput(graph, nodeId, field, value) {
  const node = graph[String(nodeId)];
  if (!node) return { ok: false, error: "节点不存在：" + nodeId };
  if (!isPlainObject(node.inputs)) node.inputs = {};
  node.inputs[field] = value;
  return { ok: true };
}

function resolveFileNameValue(param, value, uploaded) {
  const up = uploaded && isPlainObject(uploaded) ? uploaded[param.key] : null;
  if (typeof up === "string" && up.trim()) return { ok: true, value: up.trim() };
  if (value && typeof value === "object") {
    const comfy = String(value.comfyName || value.uploadedName || value.fileName || "");
    if (comfy) return { ok: true, value: comfy };
  }
  const s = String(value == null ? "" : value).trim();
  if (!s) return { ok: false, error: "未提供素材文件" };
  if (!/[\\/]/.test(s) && !/^[A-Za-z]:/.test(s)) return { ok: true, value: s };
  return { ok: false, error: "素材尚未上传到 ComfyUI：" + s };
}

function nextFreeNumericNodeId(graph) {
  let max = 100;
  for (const k of Object.keys(graph)) {
    const n = Number(k);
    if (Number.isInteger(n) && n >= max) max = n + 1;
  }
  while (graph[String(max)]) max++;
  return String(max);
}

function applyImageListMapping(out, param, listVal, uploaded) {
  const src = param.source || {};
  const nodeId = String(src.nodeId || "");
  const target = out[nodeId];
  if (!target || !isPlainObject(target.inputs)) return { ok: false, error: "节点不存在" };
  const prefix = String(src.dynamicPrefix || (/TextEncodeQwenImage21/i.test(target.class_type || "") ? "images.image_" : "images.image"));
  const zeroBased = src.dynamicZeroBased != null ? !!src.dynamicZeroBased : !prefix.endsWith("_");

  /* 清掉原有动态图片键，按新列表重建 LoadImage 节点链 */
  for (const k of Object.keys(target.inputs)) {
    if (k.startsWith(prefix)) delete target.inputs[k];
  }
  const upList = uploaded && Array.isArray(uploaded[param.key]) ? uploaded[param.key] : null;
  const rawArr = Array.isArray(listVal) ? listVal : [];
  const names = [];
  if (upList && upList.length) {
    for (const s of upList) if (String(s || "").trim()) names.push(String(s).trim());
  } else {
    for (const item of rawArr) {
      const s = typeof item === "object" && item ? String(item.comfyName || item.uploadedName || item.fileName || item.path || "") : String(item || "");
      const t = s.trim();
      if (!t) continue;
      if (/[\\/]/.test(t) || /^[A-Za-z]:/.test(t)) {
        return { ok: false, error: "参考图列表中有素材尚未上传到 ComfyUI：" + t };
      }
      names.push(t);
    }
  }
  names.slice(0, 16).forEach((name, idx) => {
    const loadId = nextFreeNumericNodeId(out);
    out[loadId] = { class_type: "LoadImage", inputs: { image: name, upload: "image" } };
    const slotKey = prefix + (zeroBased ? idx : idx + 1);
    target.inputs[slotKey] = [loadId, 0];
  });
  return { ok: true, count: names.length };
}

function applyMapping(graph, values, params, seed, opts) {
  const options = isPlainObject(opts) ? opts : {};
  const out = options.clone === false ? graph : cloneGraph(graph);
  const vals = isPlainObject(values) ? values : {};
  const list = Array.isArray(params) ? params : [];
  const applied = [];
  const skipped = [];
  const errors = [];

  for (const p of list) {
    if (!isPlainObject(p)) continue;
    const nodeId = String((p.source && p.source.nodeId) || "");
    const field = String((p.source && p.source.field) || "");
    if (!nodeId || !field) {
      errors.push({ key: String(p.key || ""), error: "映射缺少 source.nodeId / source.field" });
      continue;
    }
    if (!out[nodeId]) {
      errors.push({ key: p.key, nodeId, field, error: "节点不存在" });
      continue;
    }

    const has = Object.prototype.hasOwnProperty.call(vals, p.key);
    let raw = has ? vals[p.key] : p.defaultValue;

    if (p.type === "image_list") {
      const co = coerceParamValue("image_list", raw);
      if (!co.ok) {
        errors.push({ key: p.key, nodeId, field, error: co.error });
        continue;
      }
      if (!co.value.length && !(options.uploaded && Array.isArray(options.uploaded[p.key]) && options.uploaded[p.key].length)) {
        skipped.push({ key: p.key, nodeId, field, reason: "empty_list" });
        continue;
      }
      const rList = applyImageListMapping(out, p, co.value, options.uploaded);
      if (!rList.ok) errors.push({ key: p.key, nodeId, field, error: rList.error });
      else applied.push({ key: p.key, nodeId, field, type: p.type, value: co.value });
      continue;
    }
    if (p.source && p.source.dynamicH3Ref) {
      const refKind = String(p.source.dynamicH3Ref);
      const refEmpty = raw == null || raw === "" || isOptionalPlaceholder(raw);
      if (refEmpty) {
        skipped.push({ key: p.key, nodeId, field, reason: "optional_pruned" });
        continue;
      }
      const rFile = resolveFileNameValue(p, raw, options.uploaded);
      if (!rFile.ok) {
        errors.push({ key: p.key, nodeId, field, error: rFile.error });
        continue;
      }
      if (!isPlainObject(out[nodeId].inputs)) out[nodeId].inputs = {};
      if (refKind === "video") {
        const vn = nextFreeNumericNodeId(out);
        out[vn] = { class_type: "LoadVideo", inputs: { file: rFile.value } };
        const gn = nextFreeNumericNodeId(out);
        out[gn] = { class_type: "GetVideoComponents", inputs: { video: [vn, 0] } };
        out[nodeId].inputs[field] = [gn, 0];
        const audField = field.replace(/^(?:ref_videos\.)?ref_video_(\d+)$/i, "ref_video_audio_$1");
        if (audField !== field) out[nodeId].inputs[audField] = [gn, 1];
      } else if (refKind === "audio") {
        const an = nextFreeNumericNodeId(out);
        out[an] = { class_type: "LoadAudio", inputs: { audio: rFile.value } };
        out[nodeId].inputs[field] = [an, 0];
      } else {
        const ln = nextFreeNumericNodeId(out);
        out[ln] = { class_type: "LoadImage", inputs: { image: rFile.value, upload: "image" } };
        out[nodeId].inputs[field] = [ln, 0];
      }
      applied.push({ key: p.key, nodeId, field, type: p.type, value: rFile.value });
      continue;
    }

    const empty = raw == null || raw === "" || (typeof raw === "number" && !Number.isFinite(raw)) || isOptionalPlaceholder(raw);
    if (!has && empty) {
      if (p.type === "image" || p.type === "mask" || p.type === "video" || p.type === "audio") {
        const curInput = out[nodeId].inputs ? out[nodeId].inputs[field] : undefined;
        if (p.optional || isOptionalPlaceholder(curInput)) {
          pruneUnusedMediaNode(out, nodeId);
          skipped.push({ key: p.key, nodeId, field, reason: "optional_pruned" });
          continue;
        }
      }
      skipped.push({ key: p.key, nodeId, field, reason: "no_value" });
      continue;
    }
    if (empty && (p.type === "image" || p.type === "mask" || p.type === "video" || p.type === "audio")) {
      const curInput = out[nodeId].inputs ? out[nodeId].inputs[field] : undefined;
      if (p.optional || isOptionalPlaceholder(curInput)) {
        pruneUnusedMediaNode(out, nodeId);
        skipped.push({ key: p.key, nodeId, field, reason: "optional_pruned" });
        continue;
      }
      skipped.push({ key: p.key, nodeId, field, reason: "empty_file" });
      continue;
    }
    if (p.type === "seed" && seed == null && empty) {
      skipped.push({ key: p.key, nodeId, field, reason: "no_value" });
      continue;
    }
    if (p.type === "seed" && seed != null) raw = seed;

    let value;
    if (p.type === "image" || p.type === "mask" || p.type === "video" || p.type === "audio") {
      const r = resolveFileNameValue(p, raw, options.uploaded);
      if (!r.ok) {
        errors.push({ key: p.key, nodeId, field, error: r.error });
        continue;
      }
      value = r.value;
    } else {
      const co = coerceParamValue(p.type || "text", raw);
      if (!co.ok) {
        errors.push({ key: p.key, nodeId, field, error: co.error });
        continue;
      }
      value = co.value;
    }
    const cur = (out[nodeId].inputs || {})[field];
    if (isLink(cur)) {
      errors.push({ key: p.key, nodeId, field, error: "该字段是连线（上游节点的输出），不能当参数写值" });
      continue;
    }
    const set = setGraphInput(out, nodeId, field, value);
    if (!set.ok) errors.push({ key: p.key, nodeId, field, error: set.error });
    else applied.push({ key: p.key, nodeId, field, type: p.type, value });
  }

  if (seed != null && Number.isFinite(Number(seed))) {
    const s = Math.round(Number(seed));
    const targets = Array.isArray(options.seedFields) && options.seedFields.length ? options.seedFields : collectSeedFields(out);
    for (const t of targets) {
      const node = out[String(t.nodeId)];
      if (!node || !isPlainObject(node.inputs)) continue;
      if (!(t.field in node.inputs)) continue;
      if (isLink(node.inputs[t.field])) {
        const srcId = String(node.inputs[t.field][0]);
        const srcNode = out[srcId];
        if (
          srcNode &&
          isPlainObject(srcNode.inputs) &&
          /^(Primitive|Int|Seed|Number|Constant|CR Seed|ImpactInt)/i.test(String(srcNode.class_type || ""))
        ) {
          const valKey = ["value", "seed", "noise_seed", "int", "number"].find(
            (k) => k in srcNode.inputs && typeof srcNode.inputs[k] === "number" && !isLink(srcNode.inputs[k]),
          );
          if (valKey) {
            srcNode.inputs[valKey] = s;
            applied.push({ key: "#seed", nodeId: srcId, field: valKey, type: "seed", value: s });
          }
        }
        continue;
      }
      if (typeof node.inputs[t.field] !== "number") continue;
      node.inputs[t.field] = s;
      applied.push({ key: "#seed", nodeId: String(t.nodeId), field: t.field, type: "seed", value: s });
    }
  }

  compactH3RefInputs(out);
  syncImageScaleDimensions(out);
  return { graph: out, applied, skipped, errors };
}

function collectSeedFields(graph) {
  const out = [];
  for (const [id, node] of Object.entries(isPlainObject(graph) ? graph : {})) {
    const inputs = isPlainObject(node && node.inputs) ? node.inputs : {};
    for (const [field, v] of Object.entries(inputs)) {
      if (SEED_FIELD_RE.test(field) && typeof v === "number") out.push({ nodeId: String(id), field });
    }
  }
  return out;
}

function collectUploads(values, params) {
  const vals = isPlainObject(values) ? values : {};
  const list = Array.isArray(params) ? params : [];
  const out = [];
  for (const p of list) {
    if (!p || !FILE_PARAM_TYPES.has(p.type)) continue;
    const raw = Object.prototype.hasOwnProperty.call(vals, p.key) ? vals[p.key] : p.defaultValue;
    if (p.type === "image_list") {
      const arr = Array.isArray(raw) ? raw : [];
      arr.forEach((item, index) => {
        const s = typeof item === "object" && item ? String(item.path || item.localPath || "") : String(item || "");
        if (s && (/[\\/]/.test(s) || /^[A-Za-z]:/.test(s))) {
          out.push({ key: p.key, index, isList: true, type: "image", path: s });
        }
      });
      continue;
    }
    if (raw == null || raw === "" || isOptionalPlaceholder(raw)) continue;
    const s = typeof raw === "object" ? String(raw.path || raw.localPath || "") : String(raw);
    if (!s || isOptionalPlaceholder(s)) continue;
    if (/[\\/]/.test(s) || /^[A-Za-z]:/.test(s)) out.push({ key: p.key, type: p.type, path: s });
  }
  return out;
}

function pickOutputNode(scan, preferredNodeId) {
  const outputs = (scan && Array.isArray(scan.outputs) && scan.outputs) || [];
  const fallback = () => {
    const videos = outputs.filter((o) => o.isVideo);
    const pick = (videos.length ? videos : outputs).slice(-1)[0];
    return pick
      ? { nodeId: String(pick.nodeId), classType: pick.classType, matched: videos.length ? "last_video" : "last_output" }
      : { nodeId: "", classType: "", matched: "none" };
  };
  const pref = String(preferredNodeId || "").trim();
  if (pref) {
    const hit = outputs.find((o) => String(o.nodeId) === pref);
    if (hit) return { nodeId: hit.nodeId, classType: hit.classType, matched: "preferred" };
    const fb = fallback();
    return { ...fb, matched: outputs.length ? "preferred_missing" : "none" };
  }
  return fallback();
}

function pickOutputNodes(scan, wfOutputs, preferredNodeId, preferredKind) {
  const configured = normalizeOutputs(wfOutputs, null, scan);
  if (configured.length) return configured;
  const p = pickOutputNode(scan, preferredNodeId);
  if (p.nodeId) {
    const hit = (scan && Array.isArray(scan.outputs) ? scan.outputs : []).find((o) => String(o.nodeId) === String(p.nodeId));
    return [
      {
        key: "out_" + p.nodeId,
        label: (hit && (hit.nodeTitle || hit.classType)) || p.classType || "输出",
        kind: (hit && hit.outputKind) || preferredKind || (hit && hit.isVideo ? "video" : "image"),
        nodeId: String(p.nodeId),
        classType: p.classType || "",
      },
    ];
  }
  return defaultOutputsForScan(scan, preferredKind);
}

/* ───────────── ① 库存储与三区目录 ───────────── */

function defaultDataDir() {
  if (process.env.MTNODE_DATA_DIR) return path.resolve(process.env.MTNODE_DATA_DIR);
  const home = process.env.USERPROFILE || process.env.HOME || require("os").homedir();
  const appData =
    process.platform === "win32"
      ? process.env.APPDATA || path.join(home, "AppData", "Roaming")
      : process.platform === "darwin"
        ? path.join(home, "Library", "Application Support")
        : path.join(process.env.XDG_CONFIG_HOME || path.join(home, ".config"));
  return path.join(appData, "pipeline-console", "pipeline-console");
}

function workflowsRootOf(dataDir, pluginId) {
  const base = String(dataDir || "").trim();
  if (!base) return "";
  const pid = String(pluginId || "").trim();
  if (!pid || pid === "h3" || pid === "minimax-h3") {
    return path.join(base, DEFAULT_H3_DIRNAME);
  }
  return path.join(base, COMFY_WORKFLOWS_DIRNAME, sanitizeForFs(pid, "default"));
}

function collectOutputs(graph) {
  return scanGraph(graph).outputs;
}

function summarizeRecord(rec) {
  const g = isPlainObject(rec.graph) ? rec.graph : {};
  const ids = Object.keys(g);
  const classTypes = new Set(ids.map((k) => String(g[k] && g[k].class_type)));
  const outputs = ids
    .filter((k) => isOutputClass(g[k] && g[k].class_type))
    .map((k) => ({
      nodeId: String(k),
      classType: String(g[k].class_type),
      outputKind: outputKindOfClass(g[k].class_type),
    }));
  return {
    id: String(rec.id),
    title: normalizeTitle(rec.title),
    format: rec.format || "api",
    nodeCount: ids.length,
    classCount: classTypes.size,
    outputs,
    validation: isPlainObject(rec.validation) ? rec.validation : { status: "unchecked", checkedAt: "" },
    source: isPlainObject(rec.source) ? rec.source : {},
    createdAt: rec.createdAt || "",
    updatedAt: rec.updatedAt || "",
  };
}

function uniqueTitle(title, items) {
  const base = normalizeTitle(title) || "未命名工作流";
  const taken = new Set((items || []).map((i) => titleKey(i.title)));
  if (!taken.has(titleKey(base))) return base;
  for (let i = 2; i < 999; i++) {
    const cand = base + " (" + i + ")";
    if (!taken.has(titleKey(cand))) return cand;
  }
  return base + " " + stableHash(String(Date.now()), 6);
}

function newIdFor(title, items) {
  const base = sanitizeForFs(title, "wf") + "-" + stableHash(titleKey(title), 6);
  const taken = new Set((items || []).map((i) => String(i.id)));
  if (!taken.has(base)) return base;
  for (let i = 2; i < 999; i++) {
    const cand = base + "-" + i;
    if (!taken.has(cand)) return cand;
  }
  return base + "-" + Date.now();
}

class ComfyWorkflowStore {
  constructor(opts) {
    const o = isPlainObject(opts) ? opts : {};
    this.pluginId = String(o.pluginId || "h3");
    this.root = String(o.root || "").trim() || workflowsRootOf(o.dataDir || defaultDataDir(), this.pluginId);
    this.dirs = {
      index: path.join(this.root, REGISTRY_FILE),
      item: (id) => path.join(this.root, assertSafeId(id), WORKFLOW_FILE),
      itemDir: (id) => path.join(this.root, assertSafeId(id)),
    };
  }

  ensureRoot() {
    fs.mkdirSync(this.root, { recursive: true });
    return this.root;
  }

  readRegistry(options) {
    const opts = isPlainObject(options) ? options : {};
    const raw = readJsonSafe(this.dirs.index, null);
    const items = Array.isArray(raw && raw.items) ? raw.items.filter(isPlainObject) : null;
    if (raw && items) return { version: Number(raw.version) || REGISTRY_VERSION, items };
    if (opts.rebuild === false) return { version: REGISTRY_VERSION, items: [] };
    return this.rebuildRegistry();
  }

  writeRegistry(reg) {
    this.ensureRoot();
    writeJsonAtomic(this.dirs.index, {
      version: REGISTRY_VERSION,
      updatedAt: new Date().toISOString(),
      items: Array.isArray(reg && reg.items) ? reg.items : [],
    });
    return reg;
  }

  rebuildRegistry() {
    const items = [];
    let entries = [];
    try {
      entries = fs.readdirSync(this.root, { withFileTypes: true });
    } catch {
      entries = [];
    }
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const rec = readJsonSafe(path.join(this.root, ent.name, WORKFLOW_FILE), null);
      if (!isPlainObject(rec) || !isPlainObject(rec.graph)) continue;
      items.push(summarizeRecord(rec));
    }
    items.sort((a, b) => String(a.title).localeCompare(String(b.title)));
    return { version: REGISTRY_VERSION, items };
  }

  list() {
    return this.readRegistry().items.map((it) => ({ ...it }));
  }

  get(id) {
    let safe;
    try {
      safe = assertSafeId(id);
    } catch {
      return null;
    }
    const rec = readJsonSafe(this.dirs.item(safe), null);
    if (!isPlainObject(rec) || !isPlainObject(rec.graph)) return null;
    return rec;
  }

  listDetailed() {
    return this.list().map((it) => {
      const rec = this.get(it.id);
      if (!rec) return { ...it, missing: true };
      const outputs = collectOutputs(rec.graph);
      return { ...it, nodeCount: Object.keys(rec.graph || {}).length, outputs, missing: false };
    });
  }

  scan(id) {
    const rec = this.get(id);
    if (!rec) return null;
    const s = scanGraph(rec.graph);
    return {
      id: rec.id,
      title: rec.title,
      format: rec.format,
      validation: rec.validation || { status: "unchecked" },
      scan: s,
      suggestedParams: normalizeParams(s.suggested, rec.graph).params,
    };
  }

  createFromGraph(input) {
    return this._writeRecord(input);
  }

  importWorkflow(input) {
    const o = isPlainObject(input) ? input : {};
    try {
      let rawText = typeof o.text === "string" ? o.text : "";
      let sourceName = normalizeTitle(o.sourceName || "");
      if (!rawText.trim() && o.filePath) {
        const fp = path.resolve(String(o.filePath));
        if (!fs.existsSync(fp)) throw new Error("文件不存在：" + fp);
        rawText = fs.readFileSync(fp, "utf8");
        sourceName = path.basename(fp);
      }
      const parsed = parseImportText(rawText);
      const norm = normalizeGraph(parsed);
      const title = normalizeTitle(o.title) || stripExt(sourceName) || "未命名工作流";
      const written = this._writeRecord({
        id: o.id,
        title,
        graph: norm.graph,
        format: norm.format,
        sourceName,
        overwrite: o.overwrite !== false,
        source: o.source || (o.filePath ? "file" : "paste"),
      });
      return { ...written, warnings: norm.warnings || [], nodeHints: norm.nodeHints || {} };
    } catch (e) {
      return { ok: false, error: readableError(e) };
    }
  }

  _writeRecord(input) {
    const o = isPlainObject(input) ? input : {};
    if (!isPlainObject(o.graph)) throw new Error("graph 必须是 API 格式对象。");
    const shape = validateApiGraphShape(o.graph);
    if (!shape.ok) throw new Error("工作流校验未通过：" + shape.errors.slice(0, 3).join("；"));
    const reg = this.readRegistry();
    const overwrite = o.overwrite !== false;
    let title = normalizeTitle(o.title) || "未命名工作流";
    let id = o.id ? assertSafeId(o.id) : "";
    const existing = id
      ? reg.items.find((it) => String(it.id) === id)
      : reg.items.find((it) => titleKey(it.title) === titleKey(title));
    if (existing && overwrite) {
      id = assertSafeId(existing.id);
      if (!o.title && existing.title) title = existing.title;
    } else if (!id) {
      if (existing) title = uniqueTitle(title, reg.items);
      id = newIdFor(title, reg.items);
    }
    const now = new Date().toISOString();
    const prev = this.get(id);
    const graphChanged = !prev || JSON.stringify(prev.graph) !== JSON.stringify(o.graph);
    const scan = scanGraph(o.graph);
    const record = {
      id,
      title,
      format: o.format || "api",
      source: {
        kind: o.source || (o.filePath ? "file" : "api"),
        name: normalizeTitle(o.sourceName) || "",
        template: !!o.template,
        importedAt: prev && prev.source && prev.source.importedAt ? prev.source.importedAt : now,
        updatedAt: now,
      },
      createdAt: (prev && prev.createdAt) || (existing && existing.createdAt) || now,
      updatedAt: now,
      validation: graphChanged || !isPlainObject(prev && prev.validation)
        ? { status: "unchecked", checkedAt: "" }
        : prev.validation,
      graph: o.graph,
      notes: normalizeTitle(o.notes) || (prev && prev.notes) || "",
    };
    this.ensureRoot();
    writeJsonAtomic(this.dirs.item(id), record);
    const summary = summarizeRecord(record);
    const items = reg.items.filter((it) => String(it.id) !== id).concat([summary]);
    items.sort((a, b) => String(a.title).localeCompare(String(b.title), "zh-Hans-CN"));
    this.writeRegistry({ items });
    return {
      ok: true,
      replaced: !!existing && overwrite,
      record,
      summary,
      scan,
      suggestedParams: normalizeParams(scan.suggested, o.graph).params,
    };
  }

  remove(id) {
    let safe;
    try {
      safe = assertSafeId(id);
    } catch (e) {
      return { ok: false, error: readableError(e) };
    }
    const reg = this.readRegistry();
    const hit = reg.items.find((it) => String(it.id) === safe);
    const title = hit ? hit.title : "";
    try {
      fs.rmSync(this.dirs.itemDir(safe), { recursive: true, force: true });
    } catch (e) {
      return { ok: false, error: readableError(e) };
    }
    this.writeRegistry({ items: reg.items.filter((it) => String(it.id) !== safe) });
    return { ok: true, id: safe, title };
  }

  rename(id, nextTitle) {
    const safe = assertSafeIdSafeArg(id);
    if (!safe.ok) return { ok: false, error: safe.error };
    const rec = this.get(safe.id);
    if (!rec) return { ok: false, error: "工作流不存在：" + safe.id };
    const title = normalizeTitle(nextTitle);
    if (!title) return { ok: false, error: "名称不能为空。" };
    const reg = this.readRegistry();
    const clash = reg.items.find((it) => String(it.id) !== safe.id && titleKey(it.title) === titleKey(title));
    if (clash) return { ok: false, error: "已存在同名工作流：" + clash.title };
    rec.title = title;
    rec.updatedAt = new Date().toISOString();
    writeJsonAtomic(this.dirs.item(safe.id), rec);
    const items = reg.items.map((it) => (String(it.id) === safe.id ? summarizeRecord(rec) : it));
    items.sort((a, b) => String(a.title).localeCompare(String(b.title), "zh-Hans-CN"));
    this.writeRegistry({ items });
    return { ok: true, id: safe.id, title, record: rec };
  }

  setValidation(id, validation) {
    const safeArg = assertSafeIdSafeArg(id);
    if (!safeArg.ok) return { ok: false, error: safeArg.error };
    const safe = safeArg.id;
    const rec = this.get(safe);
    if (!rec) return { ok: false, error: "工作流不存在：" + safe };
    const v = isPlainObject(validation) ? validation : {};
    rec.validation = {
      status: v.status === "ok" || v.status === "missing_nodes" || v.status === "skipped" || v.status === "error" ? v.status : "unchecked",
      checkedAt: v.checkedAt || (v.status ? new Date().toISOString() : ""),
      missing: Array.isArray(v.missing) ? v.missing.filter(isPlainObject) : [],
      unknownClasses: Array.isArray(v.unknownClasses) ? v.unknownClasses.map(String) : [],
      nodeCount: Number(v.nodeCount) || Object.keys(rec.graph || {}).length,
      error: normalizeTitle(v.error),
    };
    rec.updatedAt = new Date().toISOString();
    writeJsonAtomic(this.dirs.item(safe), rec);
    const reg = this.readRegistry();
    this.writeRegistry({ items: reg.items.map((it) => (String(it.id) === safe ? summarizeRecord(rec) : it)) });
    return { ok: true, validation: rec.validation };
  }

  exportText(id) {
    const safeArg = assertSafeIdSafeArg(id);
    if (!safeArg.ok) return { ok: false, error: safeArg.error };
    const rec = this.get(safeArg.id);
    if (!rec) return { ok: false, error: "工作流不存在：" + safeArg.id };
    return { ok: true, filename: sanitizeForFs(rec.title, rec.id) + ".json", text: JSON.stringify(rec.graph, null, 2) };
  }

  exportTo(id, destPath) {
    const r = this.exportText(id);
    if (!r.ok) return r;
    if (!normalizeTitle(destPath)) return { ok: false, error: "导出路径为空。" };
    try {
      const dest = path.resolve(String(destPath));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, r.text, "utf8");
      return { ok: true, path: dest, filename: path.basename(dest) };
    } catch (e) {
      return { ok: false, error: readableError(e) };
    }
  }

  exportComfyUiFile(id, dir, fileNameOverride) {
    const safeArg = assertSafeIdSafeArg(id);
    if (!safeArg.ok) return { ok: false, error: safeArg.error };
    const rec = this.get(safeArg.id);
    if (!rec) return { ok: false, error: "工作流不存在：" + safeArg.id };
    if (!normalizeTitle(dir)) return { ok: false, error: "目标目录为空。" };
    const r = recordToUiWorkflowText(rec);
    if (!r.ok) return { ok: false, error: r.error };
    try {
      const destDir = path.resolve(String(dir));
      fs.mkdirSync(destDir, { recursive: true });
      const filename = fileNameOverride || comfyWorkflowFileName(rec.title, rec.id) + ".json";
      const dest = path.join(destDir, filename);
      fs.writeFileSync(dest, r.text, "utf8");
      return { ok: true, path: dest, filename, warnings: r.warnings || [] };
    } catch (e) {
      return { ok: false, error: readableError(e) };
    }
  }

  duplicate(id, nextTitle) {
    const safeArg = assertSafeIdSafeArg(id);
    if (!safeArg.ok) return { ok: false, error: safeArg.error };
    const rec = this.get(safeArg.id);
    if (!rec) return { ok: false, error: "工作流不存在：" + safeArg.id };
    const title = normalizeTitle(nextTitle) || rec.title + " 副本";
    try {
      const r = this._writeRecord({
        title,
        graph: rec.graph,
        format: rec.format,
        sourceName: rec.source && rec.source.name,
        source: "duplicate",
        overwrite: false,
      });
      return { ...r, warnings: [] };
    } catch (e) {
      return { ok: false, error: readableError(e) };
    }
  }

  stats() {
    const items = this.list();
    const validated = items.filter((i) => i.validation && i.validation.status === "ok").length;
    const warn = items.filter((i) => i.validation && i.validation.status === "missing_nodes").length;
    return { root: this.root, count: items.length, validated, warn, unchecked: items.length - validated - warn };
  }
}

const WF_GROUP_BUILTIN = "builtin";
const WF_GROUP_COMFY = "comfy";
const WF_GROUP_MINE = "mine";
const BUILTIN_ID_PREFIX = "builtin:";
const MIRROR_ID_PREFIX = "comfy:";

const WF_GROUPS = [
  {
    key: WF_GROUP_BUILTIN,
    title: "内置模板",
    readOnly: true,
    hint: "随插件内置的标准工作流模板。可以打开查看、另存为我的副本，不能直接改名或删除。",
  },
  {
    key: WF_GROUP_COMFY,
    title: "ComfyUI 工作流",
    readOnly: true,
    hint: "ComfyUI 的 user/default/workflows 中已有工作流（只读镜像），可直接选中执行或导入为副本。",
  },
  {
    key: WF_GROUP_MINE,
    title: "我的工作流",
    readOnly: false,
    hint: "自己导入 / 另存 / 从编辑器同步的工作流，可自由改名、删除与映射到画布节点。",
  },
];

const READONLY_REFUSAL = "只读条目不能改：内置模板随应用发布，ComfyUI 工作流属于 ComfyUI 自己。想改请先「另存为我的副本」/「导入副本」。";

function isReadOnlyWorkflowId(id) {
  const s = String(id || "");
  return s.indexOf(BUILTIN_ID_PREFIX) === 0 || s.indexOf(MIRROR_ID_PREFIX) === 0;
}

function workflowGroupOf(id) {
  const s = String(id || "");
  if (s.indexOf(BUILTIN_ID_PREFIX) === 0) return WF_GROUP_BUILTIN;
  if (s.indexOf(MIRROR_ID_PREFIX) === 0) return WF_GROUP_COMFY;
  return WF_GROUP_MINE;
}

class ComfyWorkflowLibrary {
  constructor(opts) {
    const o = isPlainObject(opts) ? opts : {};
    this.pluginId = String(o.pluginId || "h3");
    this.store = o.store || new ComfyWorkflowStore({ pluginId: this.pluginId, dataDir: o.dataDir, root: o.root });
    this.mirrorTtlMs = Number(o.mirrorTtlMs) > 0 ? Number(o.mirrorTtlMs) : 15000;
    this.preferredOutputKind = o.preferredOutputKind || "";
    this.extraScanRules = Array.isArray(o.extraScanRules) ? o.extraScanRules : [];
    this.builtins = [];
    this.comfyDir = "";
    this._mirror = { dir: "", at: 0, items: [], warnings: [], scanned: false };
    this._validation = new Map();
    this.setBuiltins(o.builtins);
    this.setComfyDir(o.comfyDir);
  }

  setBuiltins(list) {
    const arr = Array.isArray(list) ? list : [];
    this.builtins = arr
      .filter(isPlainObject)
      .map((b) => {
        const mode = normalizeTitle(b.mode || "");
        const rawId = String(b.id || "").trim();
        const id =
          rawId.indexOf(BUILTIN_ID_PREFIX) === 0
            ? rawId
            : BUILTIN_ID_PREFIX + sanitizeForFs(mode || rawId || "template", "template");
        const entry = {
          id,
          title: normalizeTitle(b.title) || id,
          mode,
          notes: normalizeTitle(b.notes) || "",
          graph: isPlainObject(b.graph) ? b.graph : null,
        };
        if (Array.isArray(b.requiredModels) && b.requiredModels.length) {
          entry.requiredModels = b.requiredModels.slice();
        }
        if (Array.isArray(b.defaultParams) && b.defaultParams.length) {
          entry.defaultParams = b.defaultParams.map((p) => Object.assign({}, p));
        }
        if (isPlainObject(b.presetMeta)) {
          entry.presetMeta = { ...b.presetMeta };
        }
        return entry;
      })
      .filter((b) => b.graph && Object.keys(b.graph).length);
    return this.builtins.length;
  }

  setComfyDir(dir) {
    const next = String(dir || "").trim();
    if (next !== this.comfyDir) {
      this.comfyDir = next;
      this._mirror = { dir: "", at: 0, items: [], warnings: [], scanned: false };
    }
    return this.comfyDir;
  }

  refreshMirror(force) {
    const fresh =
      !!force || this._mirror.scanned !== true || this._mirror.dir !== this.comfyDir || Date.now() - this._mirror.at > this.mirrorTtlMs;
    if (fresh) this._mirror = this._scanMirror();
    return this._mirror;
  }

  _scanMirror() {
    const dir = String(this.comfyDir || "");
    const out = { dir, at: Date.now(), items: [], warnings: [], scanned: true };
    if (!dir) return out;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
      if (e && e.code !== "ENOENT") out.warnings.push("读不到 ComfyUI 工作流目录：" + readableError(e));
      return out;
    }
    const names = entries
      .filter((ent) => ent.isFile() && /\.json$/i.test(ent.name) && !ent.name.startsWith("__mtnode_edit_"))
      .map((ent) => ent.name)
      .sort((a, b) => String(a).localeCompare(String(b), "zh-Hans-CN"));
    for (const name of names) {
      const abs = path.join(dir, name);
      const base = {
        id: MIRROR_ID_PREFIX + stableHash(name.toLowerCase(), 10),
        title: stripExt(name) || name,
        group: WF_GROUP_COMFY,
        readOnly: true,
        file: abs,
        relPath: name,
        format: "unknown",
        graph: null,
        executable: false,
        reason: "",
        notes: "",
        createdAt: "",
        updatedAt: "",
        size: 0,
      };
      let stat = null;
      try {
        stat = fs.statSync(abs);
      } catch {
        continue;
      }
      base.size = Number(stat.size) || 0;
      base.updatedAt = new Date(stat.mtimeMs || Date.now()).toISOString();
      base.createdAt = base.updatedAt;
      if (base.size > MAX_IMPORT_BYTES) {
        base.reason = "文件超过 " + Math.round(MAX_IMPORT_BYTES / 1024 / 1024) + "MB，暂不解析，也不能在节点里直接选。";
        out.items.push(base);
        continue;
      }
      let parsed = null;
      try {
        parsed = JSON.parse(fs.readFileSync(abs, "utf8"));
      } catch (e) {
        base.reason = "JSON 解析失败：" + readableError(e);
        out.items.push(base);
        continue;
      }
      const det = detectFormat(parsed);
      base.format = det.format;
      if (det.format === "unknown") {
        base.reason = det.reason;
        out.items.push(base);
        continue;
      }
      const subgraphs = parsed && parsed.definitions && Array.isArray(parsed.definitions.subgraphs) ? parsed.definitions.subgraphs : [];
      const hasSubgraphNode =
        Array.isArray(parsed && parsed.nodes) &&
        parsed.nodes.some((n) => n && /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(String(n.type || "")));
      if (subgraphs.length || hasSubgraphNode) {
        base.reason = "含子图（subgraph）的新前端格式，当前转不成可执行图；可以在编辑器里打开查看，要执行请另存一份单图工作流。";
        out.items.push(base);
        continue;
      }
      let graph = null;
      let warnings = [];
      try {
        if (det.format === "api") {
          graph = det.graph;
          warnings = [];
        } else {
          const conv = uiToApiGraph(parsed);
          graph = conv.graph;
          warnings = conv.warnings || [];
        }
      } catch (e) {
        base.reason = "转不成可执行图：" + readableError(e);
        out.items.push(base);
        continue;
      }
      const shape = validateApiGraphShape(graph);
      if (!shape.ok) {
        base.reason = "图结构不完整：" + shape.errors.slice(0, 3).join("；");
        out.items.push(base);
        continue;
      }
      const scan = scanGraph(graph, { extraScanRules: this.extraScanRules });
      base.graph = graph;
      base.scan = scan;
      if (!scan.outputs.length) {
        base.reason = "图里没有产物节点（Save*），无法作为生成结果，不能在节点里直接选。";
      } else {
        base.executable = true;
        base.reason = "";
      }
      base.notes = warnings.length ? warnings.slice(0, 2).join("；") : "";
      out.items.push(base);
    }
    return out;
  }

  _validationOf(entry) {
    if (entry.group === WF_GROUP_MINE) {
      return isPlainObject(entry.validation) ? entry.validation : { status: "unchecked", checkedAt: "" };
    }
    const v = this._validation.get(String(entry.id));
    return isPlainObject(v) ? v : { status: "unchecked", checkedAt: "" };
  }

  _summary(entry) {
    const graph = isPlainObject(entry.graph) ? entry.graph : {};
    const ids = Object.keys(graph);
    const outputs = entry.group === WF_GROUP_COMFY && entry.scan
      ? entry.scan.outputs
      : ids.length
        ? scanGraph(graph, { extraScanRules: this.extraScanRules }).outputs
        : [];
    const executable = entry.group === WF_GROUP_MINE ? ids.length > 0 : !!entry.executable;
    const out = {
      id: String(entry.id),
      title: normalizeTitle(entry.title),
      group: entry.group || workflowGroupOf(entry.id),
      readOnly: entry.group !== WF_GROUP_MINE,
      executable,
      executableReason: executable ? "" : String(entry.reason || "这条工作流没有可执行的图。"),
      format: entry.format || "api",
      nodeCount: ids.length,
      classCount: new Set(ids.map((k) => String(graph[k] && graph[k].class_type))).size,
      outputs,
      validation: this._validationOf(entry),
      source: isPlainObject(entry.source)
        ? entry.source
        : { kind: entry.group === WF_GROUP_COMFY ? "comfy" : "builtin", name: String(entry.relPath || entry.mode || ""), template: entry.group === WF_GROUP_BUILTIN },
      createdAt: entry.createdAt || "",
      updatedAt: entry.updatedAt || "",
      file: entry.file || "",
      notes: entry.notes || "",
      missing: false,
    };
    if (Array.isArray(entry.requiredModels) && entry.requiredModels.length) {
      out.requiredModels = entry.requiredModels.slice();
    }
    if (Array.isArray(entry.defaultParams) && entry.defaultParams.length) {
      out.defaultParams = entry.defaultParams.map((p) => Object.assign({}, p));
    }
    if (isPlainObject(entry.presetMeta)) {
      out.presetMeta = { ...entry.presetMeta };
    }
    return out;
  }

  list(opts) {
    const o = isPlainObject(opts) ? opts : {};
    const mirror = this.refreshMirror(!!o.force);
    const items = [];
    const mine = this.store.listDetailed().filter((it) => !(it.source && it.source.template));
    const ownTitles = new Set();
    for (const b of this.builtins) ownTitles.add(titleKey(b.title));
    for (const it of mine) if (it.title) ownTitles.add(titleKey(it.title));

    for (const b of this.builtins) {
      items.push(this._summary({ ...b, group: WF_GROUP_BUILTIN, readOnly: true, executable: true, format: "api" }));
    }
    for (const m of mirror.items) {
      if (ownTitles.has(titleKey(stripExt(m.relPath) || m.title))) continue;
      items.push(this._summary(m));
    }
    for (const it of mine) {
      items.push({ ...it, group: WF_GROUP_MINE, readOnly: false, executable: !it.missing, executableReason: it.missing ? "库里的文件缺失。" : "" });
    }
    return { items, groups: WF_GROUPS, warnings: mirror.warnings.slice(), stats: this.statsOf(items) };
  }

  get(id) {
    const key = String(id || "").trim();
    if (!key) return null;
    const group = workflowGroupOf(key);
    if (group === WF_GROUP_BUILTIN) {
      const b = this.builtins.find((x) => String(x.id) === key);
      if (!b) return null;
      return {
        ...this._summary({ ...b, group: WF_GROUP_BUILTIN, executable: true, format: "api" }),
        graph: b.graph,
      };
    }
    if (group === WF_GROUP_COMFY) {
      this.refreshMirror(false);
      let hit = this._mirror.items.find((x) => String(x.id) === key);
      if (!hit) {
        this.refreshMirror(true);
        hit = this._mirror.items.find((x) => String(x.id) === key);
      }
      if (!hit) return null;
      return { ...this._summary(hit), graph: hit.graph || null };
    }
    const rec = this.store.get(key);
    if (!rec) return null;
    return { ...rec, group: WF_GROUP_MINE, readOnly: false, executable: Object.keys(rec.graph || {}).length > 0, executableReason: "" };
  }

  scan(id, objectInfo) {
    const rec = this.get(id);
    if (!rec) return null;
    const graph = isPlainObject(rec.graph) ? rec.graph : {};
    let s = scanGraph(graph, { extraScanRules: this.extraScanRules });
    if (objectInfo) s = enrichScanWithObjectInfo(s, objectInfo);
    const defaultSuggested =
      Array.isArray(rec.defaultParams) && rec.defaultParams.length
        ? normalizeParams(rec.defaultParams, graph).params
        : normalizeParams(s.suggested, graph).params;
    return {
      id: rec.id,
      title: rec.title,
      group: rec.group,
      readOnly: rec.readOnly,
      executable: rec.executable !== false,
      executableReason: rec.executableReason || "",
      format: rec.format,
      validation: rec.validation || { status: "unchecked" },
      scan: s,
      suggestedParams: defaultSuggested,
      defaultOutputs: defaultOutputsForScan(s, this.preferredOutputKind),
    };
  }

  setValidation(id, validation) {
    const key = String(id || "").trim();
    if (workflowGroupOf(key) !== WF_GROUP_MINE) {
      const v = isPlainObject(validation) ? validation : {};
      this._validation.set(key, {
        status: v.status === "ok" || v.status === "missing_nodes" || v.status === "skipped" || v.status === "error" ? v.status : "unchecked",
        checkedAt: v.checkedAt || (v.status ? new Date().toISOString() : ""),
        missing: Array.isArray(v.missing) ? v.missing.filter(isPlainObject) : [],
        error: normalizeTitle(v.error) || "",
      });
      return { ok: true, validation: this._validation.get(key), readOnly: true };
    }
    return this.store.setValidation(key, validation);
  }

  remove(id) {
    const key = String(id || "").trim();
    if (workflowGroupOf(key) !== WF_GROUP_MINE) {
      return { ok: false, readOnly: true, error: READONLY_REFUSAL };
    }
    return this.store.remove(key);
  }

  rename(id, nextTitle) {
    const key = String(id || "").trim();
    if (workflowGroupOf(key) !== WF_GROUP_MINE) {
      return { ok: false, readOnly: true, error: READONLY_REFUSAL };
    }
    const t = normalizeTitle(nextTitle);
    if (t && this._readOnlyTitles().has(titleKey(t))) {
      return { ok: false, error: "「" + t + "」是只读条目的名字，请换一个。" };
    }
    return this.store.rename(key, nextTitle);
  }

  exportText(id) {
    const key = String(id || "").trim();
    const group = workflowGroupOf(key);
    if (group === WF_GROUP_COMFY) {
      this.refreshMirror(false);
      const hit = this._mirror.items.find((x) => String(x.id) === key);
      if (!hit) return { ok: false, error: "工作流不存在：" + key };
      try {
        return { ok: true, filename: hit.relPath || hit.title + ".json", text: fs.readFileSync(hit.file, "utf8") };
      } catch (e) {
        return { ok: false, error: readableError(e) };
      }
    }
    if (group === WF_GROUP_BUILTIN) {
      const rec = this.get(key);
      if (!rec) return { ok: false, error: "工作流不存在：" + key };
      return { ok: true, filename: sanitizeForFs(rec.title, key) + ".json", text: JSON.stringify(rec.graph, null, 2) };
    }
    return this.store.exportText(key);
  }

  duplicateToMine(id, nextTitle) {
    const rec = this.get(id);
    if (!rec) return { ok: false, error: "工作流不存在：" + String(id || "") };
    if (!rec.executable && !isPlainObject(rec.graph)) {
      return { ok: false, error: rec.executableReason || "这条工作流没有可保存的图。" };
    }
    if (!rec.readOnly) return this.store.duplicate(rec.id, nextTitle);
    return this.store.createFromGraph({
      title: normalizeTitle(nextTitle) || rec.title + " 副本",
      graph: rec.graph,
      format: "api",
      sourceName: (rec.source && rec.source.name) || rec.title,
      source: "duplicate",
      overwrite: false,
    });
  }

  importWorkflow(input) {
    const o = isPlainObject(input) ? input : {};
    const r = this.store.importWorkflow(o);
    if (!r || !r.ok) return r;
    const reserved = this._readOnlyTitles();
    const title = normalizeTitle(r.record && r.record.title);
    if (title && reserved.has(titleKey(title))) {
      const taken = [...this.store.list().map((it) => it.title), ...reserved];
      const next = uniqueTitle(title, taken.map((t) => ({ title: t })));
      const renamed = this.store.rename(r.record.id, next);
      if (renamed && renamed.ok) {
        return {
          ...r,
          record: renamed.record,
          summary: summarizeRecord(renamed.record),
          renamed: true,
          notice: "与只读条目同名的「" + title + "」已另存为「" + next + "」（只读条目不会被覆盖）。",
        };
      }
    }
    return r;
  }

  /** 对库中的工作流执行 MTNode 自动修复适配；mine 原地更新，只读条目按需另存为 mine 副本 */
  repairWorkflow(id, opts) {
    const o = isPlainObject(opts) ? opts : {};
    const key = String(id || "").trim();
    const rec = key ? this.get(key) : null;
    if (!rec || !isPlainObject(rec.graph)) {
      return { ok: false, error: "工作流不存在或没有可执行图：" + key };
    }
    const rep = repairWorkflowForMTNode(rec.graph, {
      ...o,
      extraScanRules: o.extraScanRules || this.extraScanRules,
    });
    const isMine = workflowGroupOf(key) === WF_GROUP_MINE && !o.asNewTitle;
    if (!rep.changed) {
      return {
        ok: true,
        id: rec.id,
        title: rec.title,
        changed: false,
        repairs: [],
        scan: rep.scan,
        suggestedParams: rep.suggestedParams,
        mappedPorts: rep.mappedPorts,
        record: rec,
        createdNew: false,
      };
    }
    if (!isMine && o.allowCopy === false) {
      return { ok: false, readOnly: true, error: READONLY_REFUSAL };
    }
    if (isMine) {
      const written = this.store._writeRecord({
        id: rec.id,
        title: rec.title,
        graph: rep.graph,
        format: rec.format || "api",
        sourceName: (rec.source && rec.source.name) || rec.title,
        source: (rec.source && rec.source.kind) || "repair",
        overwrite: true,
        notes: rec.notes || "",
      });
      return {
        ...written,
        id: rec.id,
        title: rec.title,
        changed: true,
        repairs: rep.repairs,
        scan: rep.scan,
        suggestedParams: rep.suggestedParams,
        mappedPorts: rep.mappedPorts,
        createdNew: false,
      };
    }
    const baseTitle = normalizeTitle(o.asNewTitle) || (rec.title + "（已适配）");
    const reserved = this._readOnlyTitles();
    const taken = [...this.store.list().map((it) => it.title), ...reserved];
    const finalTitle = uniqueTitle(baseTitle, taken.map((t) => ({ title: t })));
    const written = this.store.createFromGraph({
      title: finalTitle,
      graph: rep.graph,
      format: "api",
      sourceName: rec.title,
      source: "repair",
      overwrite: false,
    });
    return {
      ...written,
      id: written && written.record ? written.record.id : finalTitle,
      title: written && written.record ? written.record.title : finalTitle,
      changed: true,
      repairs: rep.repairs,
      scan: rep.scan,
      suggestedParams: rep.suggestedParams,
      mappedPorts: rep.mappedPorts,
      createdNew: true,
    };
  }

  /**
   * 编辑器「保存并同步回画布」：
   *  · 若目标 id 属于 mine 且未指定 asNewTitle，则原地更新该记录（保持 id 不变，画布连线无缝同步）
   *  · 若目标 id 属于只读区（builtin / comfy）或传了 asNewTitle，则自动另存为 mine 副本并返回新 id
   */
  saveBackWorkflow({ id, rawText, graph, asNewTitle } = {}) {
    try {
      const key = String(id || "").trim();
      const orig = key ? this.get(key) : null;
      let norm;
      if (isPlainObject(graph)) {
        const shape = validateApiGraphShape(graph);
        if (!shape.ok) throw new Error("API 工作流校验未通过：" + shape.errors.slice(0, 3).join("；"));
        norm = { graph, format: "api", warnings: [] };
      } else {
        const parsed = parseImportText(rawText);
        norm = normalizeGraph(parsed);
      }
      const isMineTarget = key && workflowGroupOf(key) === WF_GROUP_MINE && orig && !asNewTitle;
      if (isMineTarget) {
        const written = this.store._writeRecord({
          id: orig.id,
          title: orig.title,
          graph: norm.graph,
          format: norm.format,
          sourceName: (orig.source && orig.source.name) || orig.title,
          source: "editor",
          overwrite: true,
        });
        return { ...written, createdNew: false, warnings: norm.warnings || [] };
      }
      const baseTitle = normalizeTitle(asNewTitle) || (orig ? orig.title + "（已编辑）" : "编辑器工作流");
      const reserved = this._readOnlyTitles();
      const taken = [...this.store.list().map((it) => it.title), ...reserved];
      const finalTitle = uniqueTitle(baseTitle, taken.map((t) => ({ title: t })));
      const written = this.store.createFromGraph({
        title: finalTitle,
        graph: norm.graph,
        format: norm.format,
        sourceName: orig ? orig.title : finalTitle,
        source: "editor",
        overwrite: false,
      });
      return { ...written, createdNew: true, warnings: norm.warnings || [] };
    } catch (e) {
      return { ok: false, error: readableError(e) };
    }
  }

  stats() {
    return this.list({ force: false }).stats;
  }

  statsOf(items) {
    const arr = Array.isArray(items) ? items : [];
    const byGroup = {
      [WF_GROUP_BUILTIN]: arr.filter((i) => i.group === WF_GROUP_BUILTIN).length,
      [WF_GROUP_COMFY]: arr.filter((i) => i.group === WF_GROUP_COMFY).length,
      [WF_GROUP_MINE]: arr.filter((i) => i.group === WF_GROUP_MINE).length,
    };
    return {
      root: this.store.root,
      comfyDir: this.comfyDir,
      count: arr.length,
      byGroup,
      executable: arr.filter((i) => i.executable).length,
      blocked: arr.filter((i) => !i.executable).length,
      validated: arr.filter((i) => i.validation && i.validation.status === "ok").length,
      warn: arr.filter((i) => i.validation && i.validation.status === "missing_nodes").length,
    };
  }

  _readOnlyTitles() {
    const set = new Set();
    for (const b of this.builtins) set.add(titleKey(b.title));
    this.refreshMirror(false);
    for (const m of this._mirror.items) set.add(titleKey(m.title));
    return set;
  }
}

function createWorkflowStore(opts) {
  const o = isPlainObject(opts) ? opts : {};
  const store = new ComfyWorkflowStore({
    pluginId: o.pluginId || "h3",
    dataDir: o.dataDir,
    root: o.root,
  });
  const library = new ComfyWorkflowLibrary({
    pluginId: o.pluginId || "h3",
    store,
    builtins: o.builtinTemplates || o.builtins || [],
    comfyDir: o.comfyUserWorkflowsDir || o.comfyDir || "",
    preferredOutputKind: o.defaultOutputKind || o.preferredOutputKind || "",
    extraScanRules: o.extraScanRules || [],
    mirrorTtlMs: o.mirrorTtlMs,
  });
  return { store, library };
}

module.exports = {
  DEFAULT_H3_DIRNAME,
  COMFY_WORKFLOWS_DIRNAME,
  REGISTRY_FILE,
  WORKFLOW_FILE,
  PARAM_TYPES,
  PARAM_TYPE_SET,
  FILE_PARAM_TYPES,
  SEED_FIELD_RE,
  OUTPUT_CLASS_RE,
  OUTPUT_CLASS_HINT_RE,
  UI_ONLY_WIDGETS,
  MAX_IMPORT_BYTES,
  workflowsRootOf,
  defaultDataDir,
  createWorkflowStore,
  ComfyWorkflowStore,
  ComfyWorkflowLibrary,
  WF_GROUPS,
  WF_GROUP_BUILTIN,
  WF_GROUP_COMFY,
  WF_GROUP_MINE,
  READONLY_REFUSAL,
  isReadOnlyWorkflowId,
  workflowGroupOf,
  looksLikeApiGraph,
  looksLikeUiGraph,
  detectFormat,
  uiToApiGraph,
  apiToUiGraph,
  recordToUiWorkflowText,
  uiWorkflowDoc,
  normalizeGraph,
  validateApiGraphShape,
  parseImportText,
  detectH3GraphKind,
  scanGraph,
  enrichScanWithObjectInfo,
  buildSuggestedParams,
  normalizeParams,
  normalizeOutputs,
  defaultOutputsForScan,
  syncParamsWithScan,
  paramSourceExists,
  sameParamSource,
  coerceParamValue,
  collectSeedFields,
  collectUploads,
  collectOutputs,
  isOutputClass,
  isVideoOutputClass,
  isAudioOutputClass,
  outputKindOfClass,
  applyMapping,
  isOptionalPlaceholder,
  repairWorkflowForMTNode,
  evalSafeMathExpr,
  pickOutputNode,
  pickOutputNodes,
  SCAN_RULES,
  LEGACY_WIDGET_ORDER,
  CONSTANT_CLASSES,
  isLink,
  isPlainObject,
  cloneGraph,
  normalizeTitle,
  summarizeRecord,
  fmtBytes,
  sanitizeForFs,
  comfyWorkflowFileName,
  stableHash,
};
