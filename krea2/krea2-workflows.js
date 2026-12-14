"use strict";
/* ============ Krea 2 的 ComfyUI 图（API 格式）============
 *
 * 节点类型与端口取自 Comfy-Org 官方模板（image_krea2_turbo_t2i_int8.json /
 * image_krea2_turbo_int8_image_style_reference.json）与社区高质量多阶段工作流：
 *   1. Turbo / RAW 单遍：
 *      UNETLoader → (LoraLoaderModelOnly ×N) → KSampler → VAEDecode → SaveImage
 *      CLIPLoader(type="krea2") → CLIPTextEncode (RAW) / ConditioningZeroOut (Turbo)
 *      VAELoader(qwen_image_vae)
 *   2. Hires 二阶段高清精修（对标社区高质量 CG 细节出图）：
 *      Pass 1 低/中分基础采样 → VAEDecode → ImageScale(lanczos) → VAEEncode →
 *      Pass 2 精修重绘 KSampler(denoise=0.35~0.55) → VAEDecode → SaveImage
 *   3. Style Reference 风格/角色参考引导：
 *      自动挂载 krea2_style_reference.safetensors + 用户 LoRA 链 → ModelSamplingFlux(1.15, 0.5)
 *      LoadImage(≤3 张) → TextEncodeQwenImageEditPlus → FluxKontextMultiReferenceLatentMethod
 *      → RandomNoise + CFGGuider + KSamplerSelect(euler) + BasicScheduler(simple) → SamplerCustomAdvanced
 *   4. 蒙版局部重绘（有 mask + refs[0]）：
 *      LoadImage + LoadImageMask(alpha) → VAEEncode → SetLatentNoiseMask → KSampler → VAEDecode → SaveImage
 *   5. 可选内置提示词扩写（promptEnhance=true）：
 *      PrimitiveStringMultiline(官方系统提示) + StringConcatenate → TextGenerateV2 → CLIPTextEncode
 *
 * 这里只产纯 JSON API 图，不碰文件系统；LoRA 文件校验与触发词合并由宿主/调用方处理。
 */

const lorasLib = require("./krea2-loras.js");

const VARIANTS = {
  turbo_int8: {
    label: "Turbo INT8",
    unet: "krea2_turbo_int8_convrot.safetensors",
    clip: "qwen3vl_4b_fp8_scaled.safetensors",
    vae: "qwen_image_vae.safetensors",
    steps: 8,
    cfg: 1.0,
    isRaw: false,
  },
  turbo_fp8: {
    label: "Turbo FP8",
    unet: "krea2_turbo_fp8_scaled.safetensors",
    clip: "qwen3vl_4b_fp8_scaled.safetensors",
    vae: "qwen_image_vae.safetensors",
    steps: 8,
    cfg: 1.0,
    isRaw: false,
  },
  raw_int8: {
    label: "RAW INT8",
    unet: "krea2_raw_int8_convrot.safetensors",
    clip: "qwen3vl_4b_fp8_scaled.safetensors",
    vae: "qwen_image_vae.safetensors",
    steps: 40,
    cfg: 3.8,
    isRaw: true,
  },
  turbo_bf16: {
    label: "Turbo BF16",
    unet: "krea2_turbo_bf16.safetensors",
    clip: "qwen3vl_4b_bf16.safetensors",
    vae: "qwen_image_vae.safetensors",
    steps: 8,
    cfg: 1.0,
    isRaw: false,
  },
};

const WORKFLOW_MODES = ["turbo", "hires", "raw", "style_ref"];
const STYLE_REF_LORA = "krea2_style_reference.safetensors";
const MAX_REFS = 3;

const PROMPT_ENHANCE_SYSTEM =
  "You are an expert prompt engineer for text-to-image models. Your task is to expand the user's prompt into a highly effective image-generation prompt.\n\n" +
  "Think step by step about the request before writing the answer:\n" +
  "- What is the subject and mood?\n" +
  "- What visual styles, mediums, and lighting options would fit?\n" +
  "- What composition, framing, and grounded details will help the text-to-image model?\n\n" +
  "Then output a single expanded prompt paragraph.\n" +
  "Follow these rules strictly:\n" +
  "1. Faithfulness First: Preserve all original subjects, actions, colors, and spatial relationships.\n" +
  "2. Practical T2I Structure: Group subjects with their own attributes, poses, and spatial layout.\n" +
  "3. Plain Prose Only: One cohesive paragraph, no bullets, no JSON, no markdown.\n" +
  "4. Respect User Medium: Honor explicit medium requests.\n" +
  "5. Never Echo Instructions: Output only the final image prompt.\n\nUser's Input:\n";

function variantOf(v) {
  const k = String(v || "").trim().toLowerCase();
  if (VARIANTS[k]) return k;
  if (k === "raw") return "raw_int8";
  if (k === "fp8") return "turbo_fp8";
  if (k === "bf16") return "turbo_bf16";
  return "turbo_int8";
}

function unetName(v) {
  return VARIANTS[variantOf(v)].unet;
}

function clipName(v) {
  return VARIANTS[variantOf(v)].clip;
}

function vaeName(v) {
  return VARIANTS[variantOf(v)].vae;
}

function defaultSteps(v) {
  return VARIANTS[variantOf(v)].steps;
}

function defaultCfg(v) {
  return VARIANTS[variantOf(v)].cfg;
}

function align16(v) {
  const n = Math.max(256, Math.min(2048, Math.round(Number(v) || 1024)));
  return Math.max(256, Math.round(n / 16) * 16);
}

function workflowModeOf(mode, variant, hasRefs) {
  const m = String(mode || "").trim().toLowerCase();
  if (hasRefs && m !== "raw") return "style_ref";
  if (WORKFLOW_MODES.includes(m)) return m;
  return VARIANTS[variantOf(variant)].isRaw ? "raw" : "turbo";
}

function loaderNodes(variant) {
  return {
    1: { class_type: "UNETLoader", inputs: { unet_name: unetName(variant), weight_dtype: "default" } },
    2: {
      class_type: "CLIPLoader",
      inputs: { clip_name: clipName(variant), type: "krea2", device: "default" },
    },
    3: { class_type: "VAELoader", inputs: { vae_name: vaeName(variant) } },
  };
}

/**
 * 拼一张 Krea 2 ComfyUI API 图。
 * @param {object} o
 *   prompt / negative / width / height / steps / cfg / seed / denoise
 *   precision / variant: "turbo_int8" | "turbo_fp8" | "raw_int8" | "turbo_bf16"
 *   workflowMode: "turbo" | "hires" | "raw" | "style_ref"
 *   hiresScale (1.2..2.0) / hiresDenoise (0.2..0.75) / hiresSteps (2..20)
 *   styleRefLora / styleRefStrength
 *   promptEnhance: boolean
 *   loras: Array<{ name, strength, enabled }>
 *   refs: string[] (最多 3 张，已上传进 ComfyUI input 目录)
 *   mask: string (蒙版文件名，仅 inpaint 用)
 *   filenamePrefix: string
 */
function buildGraph(o) {
  const opt = o || {};
  const refs = (Array.isArray(opt.refs) ? opt.refs : []).filter(Boolean).slice(0, MAX_REFS);
  const mask = String(opt.mask || "").trim();
  const rawModeReq = String(opt.workflowMode || "").trim().toLowerCase() === "raw";
  const variant = variantOf(opt.precision || opt.variant || (rawModeReq ? "raw_int8" : "turbo_int8"));
  const vInfo = VARIANTS[variant];
  const mode = mask && refs.length ? "mask" : workflowModeOf(opt.workflowMode, variant, refs.length > 0);
  const isRaw = mode === "raw" || vInfo.isRaw;

  const width = align16(opt.width);
  const height = align16(opt.height);
  const steps = Math.max(
    1,
    Math.min(60, Math.round(Number(opt.steps) || (isRaw ? 40 : vInfo.steps))),
  );
  const cfgNum = Number(opt.cfg);
  const cfg = Number.isFinite(cfgNum) ? Math.max(0, Math.min(12, cfgNum)) : (isRaw ? 3.8 : vInfo.cfg);
  const seed = Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Math.round(Number(opt.seed) || 0)));
  const denoiseNum = Number(opt.denoise);
  const denoise = Number.isFinite(denoiseNum) ? Math.max(0.05, Math.min(1, denoiseNum)) : 1;
  const prefix = String(opt.filenamePrefix || "krea2");

  const g = Object.assign({}, loaderNodes(variant));

  /* ── 1. 构建模型与多 LoRA 串联链 ── */
  let modelRef = ["1", 0];
  let nextLoraId = 60;
  const userLoras = lorasLib.sanitizeLoraList(opt.loras).filter((l) => l.enabled);

  if (mode === "style_ref") {
    const refLoraName = lorasLib.isSafeLoraFilename(opt.styleRefLora) ? String(opt.styleRefLora) : STYLE_REF_LORA;
    const alreadyInUser = userLoras.some((l) => l.name.toLowerCase() === refLoraName.toLowerCase());
    if (!alreadyInUser) {
      const refStrNum = Number(opt.styleRefStrength);
      const refStr = Number.isFinite(refStrNum) ? Math.max(0, Math.min(2, refStrNum)) : 1.0;
      const nid = String(nextLoraId++);
      g[nid] = {
        class_type: "LoraLoaderModelOnly",
        inputs: {
          model: modelRef,
          lora_name: refLoraName,
          strength_model: refStr,
        },
      };
      modelRef = [nid, 0];
    }
  }

  for (const l of userLoras) {
    const nid = String(nextLoraId++);
    g[nid] = {
      class_type: "LoraLoaderModelOnly",
      inputs: {
        model: modelRef,
        lora_name: l.name,
        strength_model: l.strength,
      },
      _meta: { title: "LoRA · " + l.name.replace(/\.safetensors$/i, "") },
    };
    modelRef = [nid, 0];
  }

  /* ── 2. 提示词（可选官方 TextGenerateV2 扩写） ── */
  let promptSource = String(opt.prompt || "");
  if (opt.promptEnhance) {
    g[70] = { class_type: "PrimitiveStringMultiline", inputs: { value: PROMPT_ENHANCE_SYSTEM } };
    g[71] = { class_type: "PrimitiveStringMultiline", inputs: { value: promptSource } };
    g[72] = {
      class_type: "StringConcatenate",
      inputs: { string_a: ["70", 0], string_b: ["71", 0], delimiter: "" },
    };
    g[73] = {
      class_type: "TextGenerateV2",
      inputs: {
        clip: ["2", 0],
        prompt: ["72", 0],
        max_length: 512,
        do_sample: "on",
        temperature: 0.7,
        top_k: 64,
        top_p: 0.95,
        min_p: 0.05,
        repetition_penalty: 1.05,
        seed,
        use_cache: true,
        thinking: false,
        precision: "auto",
      },
    };
    promptSource = ["73", 0];
  }

  /* ── 3. 分支一：蒙版局部重绘 ── */
  if (mode === "mask") {
    g[4] = { class_type: "CLIPTextEncode", inputs: { clip: ["2", 0], text: promptSource } };
    if (isRaw && String(opt.negative || "").trim()) {
      g[5] = { class_type: "CLIPTextEncode", inputs: { clip: ["2", 0], text: String(opt.negative || "") } };
    } else {
      g[5] = { class_type: "ConditioningZeroOut", inputs: { conditioning: ["4", 0] } };
    }
    g[40] = { class_type: "LoadImage", inputs: { image: refs[0], upload: "image" } };
    g[41] = { class_type: "LoadImageMask", inputs: { image: mask, channel: "alpha" } };
    g[42] = { class_type: "VAEEncode", inputs: { pixels: ["40", 0], vae: ["3", 0] } };
    g[43] = { class_type: "SetLatentNoiseMask", inputs: { samples: ["42", 0], mask: ["41", 0] } };
    g[7] = {
      class_type: "KSampler",
      inputs: {
        model: modelRef,
        seed,
        steps,
        cfg,
        sampler_name: "euler",
        scheduler: "simple",
        denoise,
        positive: ["4", 0],
        negative: ["5", 0],
        latent_image: ["43", 0],
      },
    };
    g[8] = { class_type: "VAEDecode", inputs: { samples: ["7", 0], vae: ["3", 0] } };
    g[9] = { class_type: "SaveImage", inputs: { images: ["8", 0], filename_prefix: prefix } };
    return g;
  }

  /* ── 4. 分支二：Style Reference 参考图风格/角色引导 ── */
  if (mode === "style_ref") {
    const refInputs = {};
    refs.forEach((name, i) => {
      const id = String(20 + i);
      g[id] = { class_type: "LoadImage", inputs: { image: name, upload: "image" } };
      refInputs["image" + (i + 1)] = [id, 0];
    });
    g[30] = {
      class_type: "TextEncodeQwenImageEditPlus",
      inputs: Object.assign(
        {
          clip: ["2", 0],
          vae: ["3", 0],
          prompt: promptSource,
        },
        refInputs,
      ),
    };
    g[31] = {
      class_type: "FluxKontextMultiReferenceLatentMethod",
      inputs: {
        conditioning: ["30", 0],
        reference_latents_method: "index_timestep_zero",
      },
    };
    g[32] = {
      class_type: "ConditioningZeroOut",
      inputs: { conditioning: ["31", 0] },
    };
    g[33] = {
      class_type: "ModelSamplingFlux",
      inputs: {
        model: modelRef,
        max_shift: 1.15,
        base_shift: 0.5,
        width,
        height,
      },
    };
    g[50] = {
      class_type: "RandomNoise",
      inputs: { noise_seed: seed, control_after_generate: "fixed" },
    };
    g[51] = {
      class_type: "CFGGuider",
      inputs: {
        model: ["33", 0],
        positive: ["31", 0],
        negative: ["32", 0],
        cfg: 1,
      },
    };
    g[52] = { class_type: "KSamplerSelect", inputs: { sampler_name: "euler" } };
    g[53] = {
      class_type: "BasicScheduler",
      inputs: { model: ["33", 0], scheduler: "simple", steps, denoise },
    };
    g[54] = {
      class_type: "EmptyLatentImage",
      inputs: { width, height, batch_size: 1 },
    };
    g[55] = {
      class_type: "SamplerCustomAdvanced",
      inputs: {
        noise: ["50", 0],
        guider: ["51", 0],
        sampler: ["52", 0],
        sigmas: ["53", 0],
        latent_image: ["54", 0],
      },
    };
    g[8] = { class_type: "VAEDecode", inputs: { samples: ["55", 0], vae: ["3", 0] } };
    g[9] = { class_type: "SaveImage", inputs: { images: ["8", 0], filename_prefix: prefix } };
    return g;
  }

  /* ── 5. 文本条件编码（Turbo 用 ZeroOut，RAW 用真实负面词） ── */
  g[4] = { class_type: "CLIPTextEncode", inputs: { clip: ["2", 0], text: promptSource } };
  if (isRaw) {
    g[5] = { class_type: "CLIPTextEncode", inputs: { clip: ["2", 0], text: String(opt.negative || "") } };
  } else {
    g[5] = { class_type: "ConditioningZeroOut", inputs: { conditioning: ["4", 0] } };
  }

  /* ── 6. 分支三：Hires 二阶段高清精修 ── */
  if (mode === "hires") {
    const scaleNum = Number(opt.hiresScale);
    const hiresScale = Number.isFinite(scaleNum) ? Math.max(1.2, Math.min(2.0, scaleNum)) : 1.5;
    const hDenoiseNum = Number(opt.hiresDenoise);
    const hiresDenoise = Number.isFinite(hDenoiseNum) ? Math.max(0.2, Math.min(0.75, hDenoiseNum)) : 0.42;
    const hStepsNum = Number(opt.hiresSteps);
    const hiresSteps = Number.isFinite(hStepsNum) ? Math.max(2, Math.min(30, Math.round(hStepsNum))) : 6;
    const baseW = Math.max(512, align16(Math.round(width / hiresScale)));
    const baseH = Math.max(512, align16(Math.round(height / hiresScale)));

    g[6] = { class_type: "EmptyLatentImage", inputs: { width: baseW, height: baseH, batch_size: 1 } };
    g[7] = {
      class_type: "KSampler",
      inputs: {
        model: modelRef,
        seed,
        steps,
        cfg,
        sampler_name: "euler",
        scheduler: "simple",
        denoise: 1,
        positive: ["4", 0],
        negative: ["5", 0],
        latent_image: ["6", 0],
      },
    };
    g[10] = { class_type: "VAEDecode", inputs: { samples: ["7", 0], vae: ["3", 0] } };
    g[11] = {
      class_type: "ImageScale",
      inputs: {
        image: ["10", 0],
        upscale_method: "lanczos",
        width,
        height,
        crop: "disabled",
      },
    };
    g[12] = { class_type: "VAEEncode", inputs: { pixels: ["11", 0], vae: ["3", 0] } };
    g[13] = {
      class_type: "KSampler",
      inputs: {
        model: modelRef,
        seed: (seed + 1) % Number.MAX_SAFE_INTEGER,
        steps: hiresSteps,
        cfg: isRaw ? cfg : 1,
        sampler_name: "euler",
        scheduler: "simple",
        denoise: hiresDenoise,
        positive: ["4", 0],
        negative: ["5", 0],
        latent_image: ["12", 0],
      },
    };
    g[8] = { class_type: "VAEDecode", inputs: { samples: ["13", 0], vae: ["3", 0] } };
    g[9] = { class_type: "SaveImage", inputs: { images: ["8", 0], filename_prefix: prefix } };
    return g;
  }

  /* ── 7. 分支四：Turbo / RAW 单遍文生图 ── */
  g[6] = { class_type: "EmptyLatentImage", inputs: { width, height, batch_size: 1 } };
  g[7] = {
    class_type: "KSampler",
    inputs: {
      model: modelRef,
      seed,
      steps,
      cfg,
      sampler_name: "euler",
      scheduler: "simple",
      denoise,
      positive: ["4", 0],
      negative: ["5", 0],
      latent_image: ["6", 0],
    },
  };
  g[8] = { class_type: "VAEDecode", inputs: { samples: ["7", 0], vae: ["3", 0] } };
  g[9] = { class_type: "SaveImage", inputs: { images: ["8", 0], filename_prefix: prefix } };
  return g;
}

module.exports = {
  VARIANTS,
  WORKFLOW_MODES,
  STYLE_REF_LORA,
  MAX_REFS,
  PROMPT_ENHANCE_SYSTEM,
  variantOf,
  unetName,
  clipName,
  vaeName,
  defaultSteps,
  defaultCfg,
  align16,
  buildGraph,
};
