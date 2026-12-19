"use strict";
/* ═══════════════════════════════════════════════════════════════════════════
 * MTNode · ComfyUI 自定义工作流四级安全验证与静态能力引擎（comfy/comfy-security.js）
 *
 * 四级信任与安全模型（L0 / L1 / L2 / L3）：
 *   · L0：内置声明式适配器（不传 customWorkflowGraph，零外部风险，原有逻辑）
 *   · L1 (safe_op_custom)：安全算子静态图检验器（免人工审核）：
 *       - 纯白名单原生计算算子（SAFE_COMFY_CLASSES）
 *       - DAG 环检测 + 最大节点数限制
 *       - 零路径穿越（.. / 盘符 / UNC / 前导斜杠）
 *       - Load* 输入严格绑定允许的文件键或单段文件名
 *       - Save* / VHS_VideoCombine 输出强制重写 prefix = compute_<jobId>_out_<nodeId>
 *       - 提供方已装权重匹配（extractRequiredWeights vs installedWeights）
 *       - 静态计算预算 DoS 防护（steps / width / height / batch_size / frames / samplers）
 *   · L2 (signed_allowlist)：Ed25519 签名工作流（验证规范图哈希签名 + 权重/节点包就绪）
 *   · L3 (private_trusted)：仅限私密算力桥（trustContext === "private" && policy.allowL3Private === true），
 *       放宽节点白名单至已安装非危节点，但依然强制拦截 DANGEROUS_CLASS_RE、路径穿越、DAG 环、
 *       预算上限与 Save* 沙箱前缀重写。
 *
 * 纯 Node 实现，零 Electron / DOM 依赖。
 * ═══════════════════════════════════════════════════════════════════════════ */

const crypto = require("crypto");
const path = require("path");

const SAFE_COMFY_CLASSES = new Set([
  // ComfyUI Core Samplers & Guiders & Schedulers
  "KSampler",
  "KSamplerAdvanced",
  "SamplerCustom",
  "SamplerCustomAdvanced",
  "BasicGuider",
  "CFGGuider",
  "DualCFGGuider",
  "BasicScheduler",
  "KarrasScheduler",
  "BetaSamplingScheduler",
  "ExponentialScheduler",
  "PolyexponentialScheduler",
  "RandomNoise",
  "KSamplerSelect",
  "SplitSigmas",
  "FlipSigmas",
  // Conditioning & Prompting
  "CLIPTextEncode",
  "CLIPTextEncodeSDXL",
  "CLIPTextEncodeFlux",
  "ConditioningCombine",
  "ConditioningConcat",
  "ConditioningAverage",
  "ConditioningZeroOut",
  "ConditioningSetArea",
  "ConditioningSetMask",
  "ConditioningSetTimestepRange",
  "ControlNetApply",
  "ControlNetApplyAdvanced",
  "FluxGuidance",
  // Loaders & Model Patches
  "CheckpointLoaderSimple",
  "UNETLoader",
  "DiffusionModelLoader",
  "CLIPLoader",
  "DualCLIPLoader",
  "TripleCLIPLoader",
  "VAELoader",
  "LoraLoader",
  "LoraLoaderModelOnly",
  "ControlNetLoader",
  "CLIPVisionLoader",
  "CLIPVisionEncode",
  "ModelSamplingSD3",
  "ModelSamplingAuraFlow",
  "ModelSamplingFlux",
  "ModelSamplingDiscrete",
  "ModelSamplingContinuousEDM",
  "ModelSamplingContinuousV",
  // Latent & Image Ops
  "VAEEncode",
  "VAEDecode",
  "VAEEncodeTiled",
  "VAEDecodeTiled",
  "VAEEncodeForInpaint",
  "EmptyLatentImage",
  "EmptySD3LatentImage",
  "EmptyHunyuanLatentVideo",
  "EmptyMochiLatentVideo",
  "EmptyLTXVLatentVideo",
  "LatentUpscale",
  "LatentUpscaleBy",
  "LatentComposite",
  "LatentCrop",
  "SetLatentNoiseMask",
  "LoadImage",
  "LoadImageMask",
  "SaveImage",
  "PreviewImage",
  "ImageScale",
  "ImageScaleBy",
  "ImageScaleToTotalPixels",
  "ImageBatch",
  "ImageInvert",
  "ImageBlend",
  "ImagePadForOutpaint",
  "ImageResizeKJ",
  "ImageCrop",
  "MaskToImage",
  "ImageToMask",
  "InvertMask",
  "GrowMask",
  "FeatherMask",
  // Video & Audio I/O & Helpers
  "SaveVideo",
  "CreateVideo",
  "LoadVideo",
  "VHS_LoadVideo",
  "VHS_VideoCombine",
  "LoadAudio",
  "SaveAudio",
  "SaveAudioMP3",
  "SaveAudioOpus",
  "VHS_LoadAudioUpload",
  "Reroute",
  "PrimitiveNode",
  "PrimitiveInt",
  "PrimitiveFloat",
  "PrimitiveString",
  "PrimitiveStringMultiline",
  "PrimitiveBoolean",
  "Note",
  // ComfyUI Core Advanced / Math / Attention / Custom Sampling Nodes
  "BlockSparseAttention",
  "ModelAttentionBackend",
  "ManualSigmas",
  "ResolutionSelector",
  "ComfyMathExpression",
  // Bundled KJNodes Preview Override
  "ModelPreviewOverrideKJ",
  // MiniMax-H3 / Flux3 Klein / Qwen Image 2.1 / InfiniteTalk Native Nodes
  "MiniMaxH3ModelLoader",
  "MiniMaxH3Sampler",
  "MiniMaxH3TextEncode",
  "MiniMaxH3VAEDecode",
  "MiniMaxH3ReferenceEncode",
  "MiniMaxH3ImageToVideo",
  "MiniMaxH3ReferenceToVideo",
  "MiniMaxH3SigmaShift",
  "MiniMaxH3AddGuide",
  "MiniMaxH3AudioGuideFeather",
  "MiniMaxH3ContextTaperNoise",
  "MiniMaxH3MotionContextTrim",
  "MiniMaxH3SemanticBridgeConfigT8",
  "MiniMaxH3SemanticBridgeApplyT8",
  "MiniMaxH3LoRACompatibilityLoaderT8Advanced",
  "MiniMaxLowVRAMAttention",
  "MiniMaxChunkFeedForward",
  "EasyCache",
  "PathchSageAttentionKJ",
  "VRAM_Debug",
  "VAEDecodeAudio",
  "GetVideoComponents",
  "ConcatenateVideo",
  "ImageFromBatch",
  "EmptyImage",
  "ColorTransfer",
  "PainterAudioCut",
  "DisableNoise",
  "RegexExtract",
  "StringFormat",
  "easy forLoopStart",
  "easy forLoopEnd",
  "easy ifElse",
  "easy convertAnything",
  "H3Loader",
  "H3Sampler",
  "ReferenceMultiLatent",
  "TextEncodeQwenImage21",
  "TextEncodeQwenImageEditPlus",
  "FluxKontextMultiReferenceLatentMethod",
  "TextGenerateV2",
  "StringConcatenate",
  "ComfySwitchNode",
  "PreviewAny",
  "GetImageSize",
  "QwenImage21Loader",
  "Flux3KleinLoader",
  "Flux3KleinSampler",
  "InfiniteTalkLoader",
  "InfiniteTalkSampler",
  "WanVideoModelLoader",
  "WanVideoSampler",
  "WanVideoVAELoader",
  "WanVideoTextEncode",
  "WanVideoDecode",
  "WanVideoImageToVideoEncode",
  "WanVideoImageClipEncode",
  "MultiTalkModelLoader",
  "WanVideoAddMultiTalk",
  "Wav2VecModelLoader",
  "MultiTalkWav2VecEmbeds",
  "WanVideoTorchCompileSettings",
  "WanVideoBlockSwap",
  // MOSS Image / FLUX2 Native Nodes
  "EmptyFlux2LatentImage",
  "SkipLayerGuidanceDiT",
  "SkipLayerGuidanceDiTSimple",
  "TemporalScoreRescaling",
  "SamplerER_SDE",
  "TextEncodeMOSSImageEdit",
  "MOSSImageControl",
  "MOSSImageLayoutPrompt",
  "CreateBoundingBoxes",
]);

const DANGEROUS_CLASS_RE =
  /(python|eval|exec|bash|shell|cmd|system|subprocess|os_|http|url|fetch|download|upload|webhook|socket|directory|glob|file_list|save_text|load_text|write_file|read_file|delete_file|script|code_runner)/i;

const SAVE_NODE_CLASSES = new Set([
  "SaveImage",
  "PreviewImage",
  "SaveVideo",
  "VHS_VideoCombine",
  "SaveAudio",
  "SaveAudioMP3",
  "SaveAudioOpus",
]);

const LOAD_MEDIA_FIELDS = {
  LoadImage: ["image"],
  LoadImageMask: ["image"],
  LoadVideo: ["video", "file"],
  VHS_LoadVideo: ["video"],
  LoadAudio: ["audio"],
  VHS_LoadAudioUpload: ["audio"],
};

const WEIGHT_LOADER_FIELDS = [
  "ckpt_name",
  "unet_name",
  "clip_name",
  "clip_name1",
  "clip_name2",
  "clip_name3",
  "vae_name",
  "lora_name",
  "control_net_name",
  "model_name",
  "model",
];

const TEXT_FIELD_NAMES = new Set([
  "text",
  "prompt",
  "negative",
  "negative_prompt",
  "positive",
  "caption",
  "title",
  "string",
  "value",
]);

function isPlainObject(v) {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function sortKeysDeep(val) {
  if (Array.isArray(val)) return val.map(sortKeysDeep);
  if (isPlainObject(val)) {
    const out = {};
    for (const k of Object.keys(val).sort()) {
      const child = val[k];
      if (child !== undefined) out[k] = sortKeysDeep(child);
    }
    return out;
  }
  return val;
}

/** 计算 API 工作流图的规范化 SHA-256 哈希（键序无关） */
function canonicalGraphHash(graph) {
  const canon = JSON.stringify(sortKeysDeep(graph || {}));
  return crypto.createHash("sha256").update(canon, "utf8").digest("hex");
}

function looksLikePathTraversalStr(s) {
  const v = String(s || "");
  if (!v) return false;
  if (v.includes("\0")) return true;
  if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(v)) return true;
  if (/^[a-zA-Z]:[\\/]/.test(v)) return true;
  if (/^\\\\/.test(v)) return true;
  if (/^\//.test(v)) return true;
  return false;
}

/** 提取图中权重依赖项（支持可选/回退 LoRA 与可选 T8 跳过） */
function extractWeightRequirements(graph) {
  const reqs = [];
  const seen = new Set();
  if (!isPlainObject(graph)) return reqs;
  for (const nid of Object.keys(graph)) {
    const node = graph[nid];
    if (!isPlainObject(node)) continue;
    const meta = isPlainObject(node._meta) ? node._meta : null;
    if (meta && meta.mtnode_optional_t8 === true) continue;
    const ct = String(node.class_type || "");
    const inputs = isPlainObject(node.inputs) ? node.inputs : {};
    if (!/(loader|checkpoint|vae|clip|lora|controlnet|unet|wav2vec|multitalk|h3)/i.test(ct)) {
      continue;
    }
    const isOptLora = !!(meta && meta.mtnode_optional_lora === true);
    const fbName = meta && meta.mtnode_fallback_lora ? path.basename(String(meta.mtnode_fallback_lora).trim()) : "";
    if (isOptLora && !fbName) continue;
    for (const f of WEIGHT_LOADER_FIELDS) {
      const val = inputs[f];
      if (typeof val === "string" && val.trim() && !Array.isArray(val)) {
        const clean = val.trim();
        if (/\.(safetensors|ckpt|pt|pth|bin|gguf|sft|onnx)$/i.test(clean) || f !== "model") {
          const primary = path.basename(clean.replace(/\\/g, "/"));
          const key = `${primary.toLowerCase()}|${fbName.toLowerCase()}`;
          if (!seen.has(key)) {
            seen.add(key);
            reqs.push({ primary, fallback: fbName, optional: isOptLora });
          }
        }
      }
    }
  }
  return reqs;
}

/** 扫描图中全部必需权重文件引用，返回去重后的 basename（纯可选 LoRA/T8 自动豁免，带回退的可选 LoRA 优先报回退公开权重） */
function extractRequiredWeights(graph) {
  const out = new Set();
  for (const r of extractWeightRequirements(graph)) {
    const pick = r.optional && r.fallback ? r.fallback : r.primary;
    if (pick) out.add(pick);
  }
  return Array.from(out);
}

/** DAG 校验 + 节点数上限检查 + 循环依赖检测 */
function checkDagAndSize(graph, maxNodes = 180) {
  if (!isPlainObject(graph)) {
    return { ok: false, error: "INVALID_WORKFLOW_GRAPH", message: "工作流图必须是有效的 API 对象" };
  }
  const nodeIds = Object.keys(graph);
  if (!nodeIds.length) {
    return { ok: false, error: "EMPTY_WORKFLOW_GRAPH", message: "工作流图为空" };
  }
  if (nodeIds.length > maxNodes) {
    return {
      ok: false,
      error: "WORKFLOW_TOO_LARGE",
      message: `工作流节点数（${nodeIds.length}）超过安全上限（${maxNodes}）`,
    };
  }
  const idSet = new Set(nodeIds);
  const adj = new Map();
  const indeg = new Map();
  for (const id of nodeIds) {
    adj.set(id, []);
    indeg.set(id, 0);
  }
  for (const id of nodeIds) {
    const node = graph[id];
    if (!isPlainObject(node) || !node.class_type) {
      return { ok: false, error: "INVALID_WORKFLOW_NODE", message: `节点 #${id} 缺少 class_type` };
    }
    const inputs = isPlainObject(node.inputs) ? node.inputs : {};
    for (const key of Object.keys(inputs)) {
      const val = inputs[key];
      if (Array.isArray(val) && val.length >= 2) {
        const srcId = String(val[0]);
        if (!idSet.has(srcId)) {
          return {
            ok: false,
            error: "DANGLING_WORKFLOW_LINK",
            message: `节点 #${id}.${key} 引用了不存在的源节点 #${srcId}`,
          };
        }
        adj.get(srcId).push(id);
        indeg.set(id, (indeg.get(id) || 0) + 1);
      }
    }
  }
  const queue = [];
  for (const [id, deg] of indeg.entries()) {
    if (deg === 0) queue.push(id);
  }
  let visited = 0;
  while (queue.length) {
    const cur = queue.shift();
    visited++;
    for (const next of adj.get(cur) || []) {
      const d = (indeg.get(next) || 0) - 1;
      indeg.set(next, d);
      if (d === 0) queue.push(next);
    }
  }
  if (visited !== nodeIds.length) {
    return { ok: false, error: "GRAPH_CYCLE_DETECTED", message: "工作流图存在循环依赖，禁止执行" };
  }
  return { ok: true, nodeCount: nodeIds.length };
}

function parseWuxianSegmentsDuration(evalGraph, lim) {
  let hasForLoop = false;
  let promptVal = "";
  let startSeg = 1;
  let endSeg = 0;
  let defaultSec = 10;
  for (const nid of Object.keys(evalGraph)) {
    const node = evalGraph[nid];
    if (!isPlainObject(node)) continue;
    const ct = String(node.class_type || "");
    const inputs = isPlainObject(node.inputs) ? node.inputs : {};
    if (/^easy forLoopStart$/i.test(ct)) hasForLoop = true;
    else if (nid === "1" && /^PrimitiveStringMultiline$/i.test(ct) && typeof inputs.value === "string") promptVal = inputs.value;
    else if (nid === "11" && /^PrimitiveInt$/i.test(ct) && Number.isFinite(Number(inputs.value))) startSeg = Math.max(1, Math.round(Number(inputs.value)));
    else if (nid === "10" && /^PrimitiveInt$/i.test(ct) && Number.isFinite(Number(inputs.value))) endSeg = Math.max(0, Math.round(Number(inputs.value)));
    else if (nid === "132" && /^PrimitiveFloat$/i.test(ct) && Number(inputs.value) > 0) defaultSec = Number(inputs.value);
  }
  if (!hasForLoop) return null;
  const text = typeof lim.promptText === "string" ? lim.promptText : promptVal;
  const rawSegs = text.includes("===")
    ? text.split("===").map((s) => s.trim()).filter(Boolean)
    : [text.trim()];
  const nonEmpty = rawSegs.length ? rawSegs : [""];
  const hasTotalSplit =
    isPlainObject(evalGraph["1320"]) &&
    /^ComfyMathExpression$/i.test(String(evalGraph["1320"].class_type || ""));
  let active = [];
  let fallbackPerSeg = defaultSec;
  if (hasTotalSplit) {
    let segCount = 1;
    if (endSeg > 0) {
      const effEnd = Math.min(nonEmpty.length, endSeg);
      segCount = Math.max(1, effEnd - startSeg + 1);
    } else {
      const autoTotal = Math.max(nonEmpty.length, Math.ceil(defaultSec / 15));
      segCount = Math.max(1, autoTotal - startSeg + 1);
    }
    fallbackPerSeg = defaultSec / segCount;
    for (let i = 0; i < segCount; i++) {
      const idx = Math.min(Math.max(0, startSeg - 1) + i, nonEmpty.length - 1);
      active.push(nonEmpty[idx] || "");
    }
  } else {
    const effEnd = endSeg > 0 ? Math.min(nonEmpty.length, endSeg) : nonEmpty.length;
    const sliced = nonEmpty.slice(Math.max(0, startSeg - 1), Math.max(startSeg, effEnd));
    active = sliced.length ? sliced : [nonEmpty[0] || ""];
  }
  const segSecs = active.map((seg) => {
    const m = /^[\s\ufeff]*&\s*([0-9]+(?:\.[0-9]+)?)\s*&/.exec(String(seg || ""));
    const s = m ? Number(m[1]) : fallbackPerSeg;
    return Number.isFinite(s) && s > 0 ? s : fallbackPerSeg;
  });
  const totalDurationSec = Math.round(segSecs.reduce((a, b) => a + b, 0) * 10) / 10;
  const maxSegSec = segSecs.reduce((a, b) => Math.max(a, b), 0);
  return {
    segmentCount: active.length,
    durationSec: totalDurationSec,
    maxSegSec,
  };
}

/** 静态计算预算与防 DoS 护栏 */
function estimateGraphBudget(graph, limits) {
  const lim = Object.assign(
    {
      maxSteps: 100,
      maxWidth: 4096,
      maxHeight: 4096,
      maxBatch: 8,
      maxFrames: 360,
      maxSamplers: 6,
      maxSegments: 8,
      maxTotalDurationSec: 60,
    },
    limits || {},
  );
  const evalGraph = isPlainObject(lim.effectiveGraph) ? lim.effectiveGraph : graph;
  if (!isPlainObject(evalGraph)) {
    return { ok: false, error: "INVALID_WORKFLOW_GRAPH", message: "无效图对象" };
  }
  let maxWidth = 0;
  let maxHeight = 0;
  let maxBatch = 1;
  let maxFrames = 1;
  let totalSteps = 0;
  let totalSamplers = 0;
  const mid = String(lim.modelId || "").trim();
  let hasH3Node = mid === "minimax-h3";
  let hasInfiniteTalkNode = mid === "infinitetalk-local";
  let hasQwen21Node = mid === "qwen-image-local";
  let hasFlux3Node = mid === "flux3-klein-local";
  let hasMossImageNode = mid === "moss-image-local";

  for (const nid of Object.keys(evalGraph)) {
    const node = evalGraph[nid];
    if (!isPlainObject(node)) continue;
    const ct = String(node.class_type || "");
    if (/(MiniMaxH3|H3Loader|H3Sampler|EmptyMiniMaxH3)/i.test(ct)) hasH3Node = true;
    if (/(InfiniteTalk|WanInfiniteTalkToVideo|WanVideoModelLoader)/i.test(ct)) hasInfiniteTalkNode = true;
    if (/(QwenImage21|TextEncodeQwenImage21)/i.test(ct)) hasQwen21Node = true;
    if (/MOSSImage|TextEncodeMOSSImageEdit/i.test(ct)) hasMossImageNode = true;
    if (
      (/(Flux3Klein)/i.test(ct) ||
        (/EmptyFlux2LatentImage/i.test(ct) && mid !== "krea2-local" && mid !== "moss-image-local" && !hasMossImageNode))
    ) {
      hasFlux3Node = true;
    }
    const inputs = isPlainObject(node.inputs) ? node.inputs : {};

    if (/(sampler|ksampler)/i.test(ct)) {
      totalSamplers++;
      const steps = Number(inputs.steps);
      if (Number.isFinite(steps)) {
        if (steps <= 0 || steps > lim.maxSteps) {
          return {
            ok: false,
            error: "BUDGET_EXCEEDED",
            message: `节点 #${nid} steps=${steps} 超出安全上限（1–${lim.maxSteps}）`,
          };
        }
        totalSteps += steps;
      }
    }

    if (/^ManualSigmas$/i.test(ct) && typeof inputs.sigmas === "string") {
      const parts = inputs.sigmas
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && Number.isFinite(Number(s)));
      if (parts.length > 1) {
        const sigSteps = parts.length - 1;
        if (sigSteps > lim.maxSteps) {
          return {
            ok: false,
            error: "BUDGET_EXCEEDED",
            message: `节点 #${nid} ManualSigmas steps=${sigSteps} 超出安全上限（1–${lim.maxSteps}）`,
          };
        }
        totalSteps += sigSteps;
      }
    }

    if (/^ResolutionSelector$/i.test(ct)) {
      const arStr = String(inputs.aspect_ratio || "1:1");
      const mAr = /(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)/.exec(arStr);
      const rw = mAr && Number(mAr[1]) > 0 ? Number(mAr[1]) : 1;
      const rh = mAr && Number(mAr[2]) > 0 ? Number(mAr[2]) : 1;
      const rawMp = inputs.megapixels != null ? Number(inputs.megapixels) : 1.0;
      const mp = Number.isFinite(rawMp) && rawMp > 0 ? Math.min(rawMp, 64) : 1.0;
      const rawMult = inputs.multiple != null ? Number(inputs.multiple) : 32;
      const mult = Math.max(8, Number.isFinite(rawMult) ? Math.round(rawMult) : 32);
      const rsW = Math.max(mult, Math.round(Math.sqrt((mp * 1e6 * rw) / rh) / mult) * mult);
      const rsH = Math.max(mult, Math.round(Math.sqrt((mp * 1e6 * rh) / rw) / mult) * mult);
      if (rsW > lim.maxWidth || rsH > lim.maxHeight) {
        return {
          ok: false,
          error: "BUDGET_EXCEEDED",
          message: `节点 #${nid} ResolutionSelector 分辨率（${rsW}×${rsH}）超出安全上限（${lim.maxWidth}×${lim.maxHeight}）`,
        };
      }
      if (rsW > maxWidth) maxWidth = rsW;
      if (rsH > maxHeight) maxHeight = rsH;
    }

    if (/^ComfyMathExpression$/i.test(ct)) {
      const aVal = Number(inputs["values.a"]);
      const expr = String(inputs.expression || "");
      if (Number.isFinite(aVal) && aVal > 0 && /\ba\s*\*\s*24\b|\b24\s*\*\s*a\b/i.test(expr)) {
        const estFrames = Math.round(aVal * 24) + 1;
        if (estFrames > lim.maxFrames) {
          return {
            ok: false,
            error: "BUDGET_EXCEEDED",
            message: `节点 #${nid} 估算帧数=${estFrames} 超出安全上限（${lim.maxFrames}）`,
          };
        }
        if (estFrames > maxFrames) maxFrames = estFrames;
      }
    }

    const resolveScalarNum = (val) => {
      if (Array.isArray(val) && val.length >= 1) {
        const ref = evalGraph[String(val[0])];
        if (ref && /^(PrimitiveInt|PrimitiveFloat|INTConstant|FloatConstant)$/i.test(String(ref.class_type || "")) && ref.inputs) {
          const n = Number(ref.inputs.value);
          return Number.isFinite(n) ? n : NaN;
        }
        return NaN;
      }
      const n = Number(val);
      return Number.isFinite(n) ? n : NaN;
    };

    const w = resolveScalarNum(inputs.width);
    if (Number.isFinite(w)) {
      if (w <= 0 || w > lim.maxWidth) {
        return {
          ok: false,
          error: "BUDGET_EXCEEDED",
          message: `节点 #${nid} width=${w} 超出安全上限（${lim.maxWidth}）`,
        };
      }
      if (w > maxWidth) maxWidth = w;
    }

    const h = resolveScalarNum(inputs.height);
    if (Number.isFinite(h)) {
      if (h <= 0 || h > lim.maxHeight) {
        return {
          ok: false,
          error: "BUDGET_EXCEEDED",
          message: `节点 #${nid} height=${h} 超出安全上限（${lim.maxHeight}）`,
        };
      }
      if (h > maxHeight) maxHeight = h;
    }

    const batch = Number(inputs.batch_size);
    if (Number.isFinite(batch) && !Array.isArray(inputs.batch_size)) {
      if (batch <= 0 || batch > lim.maxBatch) {
        return {
          ok: false,
          error: "BUDGET_EXCEEDED",
          message: `节点 #${nid} batch_size=${batch} 超出安全上限（${lim.maxBatch}）`,
        };
      }
      if (batch > maxBatch) maxBatch = batch;
    }

    for (const ff of ["length", "frame_load_cap", "num_frames"]) {
      if (ff === "length" && /^ImageFromBatch$/i.test(ct)) continue;
      const f = Number(inputs[ff]);
      if (Number.isFinite(f) && !Array.isArray(inputs[ff])) {
        if (f <= 0 || f > lim.maxFrames) {
          return {
            ok: false,
            error: "BUDGET_EXCEEDED",
            message: `节点 #${nid} ${ff}=${f} 超出安全上限（${lim.maxFrames}）`,
          };
        }
        if (f > maxFrames) maxFrames = f;
      }
    }
  }

  if (totalSamplers > lim.maxSamplers) {
    return {
      ok: false,
      error: "BUDGET_EXCEEDED",
      message: `采样器节点数量（${totalSamplers}）超过上限（${lim.maxSamplers}）`,
    };
  }

  const loopMeta = parseWuxianSegmentsDuration(evalGraph, lim);
  const segmentCount = loopMeta ? loopMeta.segmentCount : 1;
  const durationSec = loopMeta ? loopMeta.durationSec : 0;
  if (loopMeta) {
    if (loopMeta.segmentCount > lim.maxSegments) {
      return {
        ok: false,
        error: "BUDGET_EXCEEDED",
        message: `多段循环段落数（${loopMeta.segmentCount}）超过远端算力安全上限（${lim.maxSegments} 段）`,
      };
    }
    if (loopMeta.durationSec > lim.maxTotalDurationSec) {
      return {
        ok: false,
        error: "BUDGET_EXCEEDED",
        message: `多段循环总时长（${loopMeta.durationSec} 秒）超过远端算力安全上限（${lim.maxTotalDurationSec} 秒）`,
      };
    }
    const maxSegFrames = Math.round(loopMeta.maxSegSec * 24) + 27;
    if (maxSegFrames > maxFrames) maxFrames = maxSegFrames;
    if (segmentCount > 1) totalSteps = totalSteps * segmentCount;
  }

  const maxPixels = (maxWidth || 1024) * (maxHeight || 1024);

  /* 24G 显存安全护栏：默认拦截 >1280×768（仅当提供方显式勾选开启 H3 1080p 时放行至 1920×1088 / 2.15MP） */
  if (hasH3Node) {
    const h3MaxDim = lim.allowH3_1080p === true ? 1920 : 1280;
    const h3MaxPixels = lim.allowH3_1080p === true ? Math.round(2.15 * 1e6) : 1280 * 768;
    if (Math.max(maxWidth, maxHeight) > h3MaxDim || (maxWidth > 0 && maxHeight > 0 && maxWidth * maxHeight > h3MaxPixels)) {
      return {
        ok: false,
        error: "VRAM_UNSAFE_COMBINATION",
        message:
          lim.allowH3_1080p === true
            ? `MiniMax-H3 自定义工作流超出 1080p 安全上限（${maxWidth}×${maxHeight} > 1920×1088）`
            : `MiniMax-H3 自定义工作流超出 720p 安全上限（${maxWidth}×${maxHeight} > 1280×768），如需 1080p 请勾选允许 H3 1080p`,
      };
    }
    const maxF = lim.allowH3_1080p === true && Math.max(maxWidth, maxHeight) > 1280 ? 205 : 365;
    if (maxFrames > maxF) {
      return {
        ok: false,
        error: "VRAM_UNSAFE_COMBINATION",
        message:
          lim.allowH3_1080p === true && Math.max(maxWidth, maxHeight) > 1280
            ? `MiniMax-H3 1080p 单次帧数（${maxFrames}）超过 8 秒（205 帧）安全上限`
            : `MiniMax-H3 单次帧数（${maxFrames}）超过 15 秒（365 帧）安全上限`,
      };
    }
  }
  if (hasInfiniteTalkNode) {
    if (Math.max(maxWidth, maxHeight) > 896 || (maxWidth > 0 && maxHeight > 0 && maxWidth * maxHeight > 832 * 512)) {
      return {
        ok: false,
        error: "VRAM_UNSAFE_COMBINATION",
        message: `InfiniteTalk 自定义工作流超出 24G 安全分辨率上限（${maxWidth}×${maxHeight}，仅开放 480p 档）`,
      };
    }
  }
  if (hasQwen21Node && maxWidth > 0 && maxHeight > 0 && maxWidth * maxHeight > 4.3e6) {
    return {
      ok: false,
      error: "VRAM_UNSAFE_COMBINATION",
      message: `Qwen Image 2.1 自定义工作流超出 2K（4.3 MP）显存安全上限（${maxWidth}×${maxHeight}）`,
    };
  }
  if (hasFlux3Node && maxWidth > 0 && maxHeight > 0 && maxWidth * maxHeight > 2.2e6) {
    return {
      ok: false,
      error: "VRAM_UNSAFE_COMBINATION",
      message: `FLUX 3 Klein 自定义工作流超出 24G 安全像素上限（${maxWidth}×${maxHeight} > 2.2 MP）`,
    };
  }
  if (hasMossImageNode && maxWidth > 0 && maxHeight > 0 && maxWidth * maxHeight > 3.7e6) {
    return {
      ok: false,
      error: "VRAM_UNSAFE_COMBINATION",
      message: `MOSS Image 自定义工作流超出 24G 安全像素上限（${maxWidth}×${maxHeight} > 3.7 MP）`,
    };
  }

  const pixelFactor = Math.max(1, maxPixels / (1024 * 1024));
  const stepUnits = Math.max(1, Math.round((totalSteps || 20) / 10));
  const units = Math.max(
    1,
    Math.round(stepUnits * pixelFactor * maxBatch * Math.max(1, (durationSec || maxFrames / 24))),
  );

  return {
    ok: true,
    units,
    maxWidth,
    maxHeight,
    maxPixels,
    totalSteps,
    totalSamplers,
    maxBatch,
    maxFrames,
    segmentCount,
    durationSec,
  };
}

/** 检查提供方权重集合（严格按文件名精确对比、不区分大小写，仅显式 optional+fallback 任一匹配，不做底座跨模型降级替代） */
function checkProviderWeights(requiredWeights, installedWeights) {
  if (!Array.isArray(installedWeights) || !requiredWeights.length) {
    return { ok: true, missing: [] };
  }
  const have = new Set(installedWeights.map((w) => path.basename(String(w || "").replace(/\\/g, "/")).trim().toLowerCase()));
  const missing = [];
  for (const item of requiredWeights) {
    if (isPlainObject(item)) {
      const pBase = path.basename(String(item.primary || "").replace(/\\/g, "/")).trim().toLowerCase();
      const fbBase = item.fallback ? path.basename(String(item.fallback).replace(/\\/g, "/")).trim().toLowerCase() : "";
      if ((pBase && have.has(pBase)) || (fbBase && have.has(fbBase))) continue;
      missing.push(fbBase || item.primary);
    } else {
      const base = path.basename(String(item || "").replace(/\\/g, "/")).trim().toLowerCase();
      if (base && !have.has(base)) missing.push(String(item));
    }
  }
  if (missing.length) {
    return {
      ok: false,
      error: "MISSING_PROVIDER_WEIGHTS",
      message: `算力节点缺少工作流所需权重：${missing.join(", ")}`,
      missing,
    };
  }
  return { ok: true, missing: [] };
}

/** 验证 L2 Ed25519 签名 */
function verifyEd25519GraphSignature(graphHash, signatureB64, publicKeys) {
  const sigStr = String(signatureB64 || "").trim();
  if (!sigStr) return false;
  const keys = Array.isArray(publicKeys) ? publicKeys : publicKeys ? [publicKeys] : [];
  if (!keys.length) return false;
  let sigBuf;
  try {
    sigBuf = Buffer.from(sigStr, "base64");
  } catch {
    return false;
  }
  if (!sigBuf.length) return false;
  const msgBuf = Buffer.from(String(graphHash || ""), "utf8");
  for (const pk of keys) {
    if (!pk) continue;
    try {
      if (crypto.verify(null, msgBuf, pk, sigBuf)) return true;
    } catch {}
  }
  return false;
}

/** 四级安全验证主入口 */
function verifyCustomGraphSecurity(graph, opts) {
  const o = opts || {};
  const policy = Object.assign(
    { allowL1SafeOp: true, allowL2Signed: true, allowL3Private: false },
    o.policy || {},
  );
  const trustContext = ["private", "friends", "public"].includes(o.trustContext)
    ? o.trustContext
    : "public";
  const jobId = String(o.jobId || "job")
    .replace(/[^A-Za-z0-9_-]/g, "_")
    .slice(0, 32) || "job";

  // 1. DAG & size check
  const dag = checkDagAndSize(graph, Number(o.maxNodes) || 180);
  if (!dag.ok) return dag;

  // 2. Budget guard
  const budget = estimateGraphBudget(
    graph,
    Object.assign({ modelId: o.modelId, allowH3_1080p: !!o.allowH3_1080p }, o.budgetLimits),
  );
  if (!budget.ok) return budget;

  // 3. Clone & scan every node (path traversal, dangerous nodes, Load* bindings, Save* rewrite)
  const sanitized = {};
  const unsafeClasses = [];
  const allowedKeys = o.allowedFileKeys instanceof Set
    ? o.allowedFileKeys
    : Array.isArray(o.allowedFileKeys)
      ? new Set(o.allowedFileKeys.map(String))
      : null;

  for (const nid of Object.keys(graph)) {
    const rawNode = graph[nid];
    const ct = String(rawNode.class_type || "").trim();
    if (DANGEROUS_CLASS_RE.test(ct)) {
      return {
        ok: false,
        error: "DANGEROUS_NODE_FORBIDDEN",
        message: `工作流包含被永久禁用的高危节点类型：${ct}`,
      };
    }
    if (!SAFE_COMFY_CLASSES.has(ct)) {
      unsafeClasses.push(ct);
    }

    const inputs = Object.assign({}, isPlainObject(rawNode.inputs) ? rawNode.inputs : {});
    for (const field of Object.keys(inputs)) {
      const val = inputs[field];
      if (typeof val === "string") {
        // Save* 的 filename_prefix 将在下方被无条件强制重写为沙箱安全前缀 compute_<jobId>_out_<nodeId>
        const willOverwriteSavePrefix = (SAVE_NODE_CLASSES.has(ct) || /^Save/i.test(ct)) && field === "filename_prefix";
        // 即使字段名看起来像 prompt，也不允许携带显式绝对盘符/穿越去加载路径（非 text 字段严格拦截）
        const isPromptText = TEXT_FIELD_NAMES.has(field.toLowerCase()) && !LOAD_MEDIA_FIELDS[ct];
        if (!willOverwriteSavePrefix && !isPromptText && looksLikePathTraversalStr(val)) {
          return {
            ok: false,
            error: "PATH_TRAVERSAL_FORBIDDEN",
            message: `节点 #${nid}.${field} 包含非法路径或穿越片段：${val}`,
          };
        }
        // 对于 Load* 节点上的媒体字段：禁止目录分隔符或强制核对允许列表
        if (LOAD_MEDIA_FIELDS[ct] && LOAD_MEDIA_FIELDS[ct].includes(field)) {
          const vTrim = val.trim();
          if (vTrim && (vTrim.includes("/") || vTrim.includes("\\") || vTrim.includes(".."))) {
            return {
              ok: false,
              error: "PATH_TRAVERSAL_FORBIDDEN",
              message: `Load 节点 #${nid}.${field} 只允许单段上传文件名或绑定键，禁止目录路径：${val}`,
            };
          }
          if (allowedKeys && vTrim && !allowedKeys.has(vTrim)) {
            return {
              ok: false,
              error: "UNBOUND_LOAD_MEDIA_FORBIDDEN",
              message: `节点 #${nid}.${field} 引用的文件 "${vTrim}" 未在本次任务打包文件列表中`,
            };
          }
        }
      }
    }

    // Save* / VHS_VideoCombine 输出前缀强制重写
    if (SAVE_NODE_CLASSES.has(ct) || /^Save/i.test(ct)) {
      inputs.filename_prefix = `compute_${jobId}_out_${String(nid).replace(/[^A-Za-z0-9_-]/g, "_")}`;
    }

    sanitized[nid] = Object.assign({}, rawNode, { inputs });
  }

  const graphHash = canonicalGraphHash(graph);
  const weightReqs = extractWeightRequirements(graph);
  const requiredWeights = extractRequiredWeights(graph);

  // 4. L2 signed verification (takes precedence whenever signature is supplied)
  if (o.signature) {
    if (policy.allowL2Signed === false) {
      return {
        ok: false,
        error: "L2_DISABLED",
        message: "算力提供方已关闭 L2 官方签名工作流执行权限",
      };
    }
    const sigOk = verifyEd25519GraphSignature(graphHash, o.signature, o.signedPublicKeys);
    if (!sigOk) {
      return {
        ok: false,
        error: "INVALID_WORKFLOW_SIGNATURE",
        message: "工作流 Ed25519 签名无效或工作流内容已被篡改",
      };
    }
    const wChk = checkProviderWeights(weightReqs, o.installedWeights);
    if (!wChk.ok) return wChk;
    return {
      ok: true,
      tier: "L2",
      graphHash,
      sanitizedGraph: sanitized,
      requiredWeights,
      budget,
    };
  }

  // 5. L1 safe-op graph
  if (unsafeClasses.length === 0) {
    if (policy.allowL1SafeOp === false) {
      return {
        ok: false,
        error: "L1_DISABLED",
        message: "算力提供方当前未开启 L1 自定义安全算子图",
      };
    }
    const wChk = checkProviderWeights(weightReqs, o.installedWeights);
    if (!wChk.ok) return wChk;
    return {
      ok: true,
      tier: "L1",
      graphHash,
      sanitizedGraph: sanitized,
      requiredWeights,
      budget,
    };
  }

  // 6. L3 private bridge relaxation
  if (trustContext !== "private") {
    return {
      ok: false,
      error: "L3_REQUIRES_PRIVATE_TRUST",
      message: `工作流包含非白名单自定义节点（${unsafeClasses.join(", ")}），仅私密算力桥且提供方显式授权后方可执行`,
      details: { unsafeClasses },
    };
  }
  if (policy.allowL3Private !== true) {
    return {
      ok: false,
      error: "L3_DISABLED",
      message: "算力提供方尚未开启「仅私密算力桥允许 L3 任意自定义节点」",
      details: { unsafeClasses },
    };
  }
  if (Array.isArray(o.installedClasses)) {
    const classSet = new Set(o.installedClasses.map(String));
    const missingClasses = unsafeClasses.filter((c) => !classSet.has(c));
    if (missingClasses.length) {
      return {
        ok: false,
        error: "MISSING_CUSTOM_NODE_CLASS",
        message: `提供方未安装所需自定义节点包：${missingClasses.join(", ")}`,
        details: { missingClasses },
      };
    }
  }
  const wChk = checkProviderWeights(weightReqs, o.installedWeights);
  if (!wChk.ok) return wChk;

  return {
    ok: true,
    tier: "L3",
    graphHash,
    sanitizedGraph: sanitized,
    requiredWeights,
    budget,
  };
}

module.exports = {
  SAFE_COMFY_CLASSES,
  DANGEROUS_CLASS_RE,
  canonicalGraphHash,
  extractWeightRequirements,
  extractRequiredWeights,
  checkProviderWeights,
  checkDagAndSize,
  estimateGraphBudget,
  verifyCustomGraphSecurity,
};
