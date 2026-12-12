"use strict";
/* ============ MOSS Image 的 ComfyUI 图（API 格式）============
 *
 * 节点类型与端口严格对齐 Comfy-Org 官方模板（image_moss_image_t2i / edit / color_depth_control）：
 *   1. sft（标准 SFT · 25 步 · er_sde / simple）：
 *      UNETLoader → (LoraLoaderModelOnly ×N) → SkipLayerGuidanceDiTSimple("", "22", 0, 0.5)
 *      → KSampler(er_sde, simple, CFG 2.5) → VAEDecode(flux2-vae) → SaveImage
 *      CLIPLoader(type="moss_image") → CLIPTextEncode (pos / neg)
 *   2. hires（二阶段高清精修 + TSR 锐化）：
 *      Pass 1 构图采样 → VAEDecode → ImageScale(lanczos) → VAEEncode
 *      → TemporalScoreRescaling(k=0.95, sigma=1.0) → Pass 2 精修重绘 → VAEDecode → SaveImage
 *   3. pro_tsr（社区 Pro-TSR 电影海报 / 复杂排印精绘）：
 *      SkipLayerGuidanceDiTSimple("", "22", 0, 0.7) → ModelSamplingAuraFlow(shift=5.0, flow)
 *      → TemporalScoreRescaling(0.95, 1.0) → BasicScheduler(simple, steps) + SamplerER_SDE
 *      → SamplerCustom(add_noise=true) → VAEDecode → SaveImage
 *   4. edit（多参考图指令修图 · ≤3 张）：
 *      自动挂载 moss_image_edit_lora_rank_64_bf16.safetensors + 用户 LoRA 链
 *      → LoadImage → ImageScaleToTotalPixels(lanczos, 1MP, 16) → TextEncodeMOSSImageEdit(pos / neg)
 *      → SkipLayerGuidanceDiTSimple("", "22", 0, 1.0) → KSampler(30 steps, cfg 4, euler/normal) → VAEDecode → SaveImage
 *   5. 蒙版局部重绘 & 可选内置 Qwen3.5-9B TextGenerateV2 提示词扩写（支持中英双语画面与排版展开）。
 */

const lorasLib = require("./mossimage-loras.js");

const VARIANTS = {
  sft_int8: {
    label: "SFT INT8",
    unet: "moss_image_sft_int8_convrot.safetensors",
    clip: "qwen3.5_9b_w4a8_gptq.safetensors",
    vae: "flux2-vae_small.safetensors",
    steps: 25,
    cfg: 2.5,
    isBase: false,
  },
  sft_bf16: {
    label: "SFT BF16",
    unet: "moss_image_sft_bf16.safetensors",
    clip: "qwen3.5_9b_int8_convrot.safetensors",
    vae: "flux2-vae.safetensors",
    steps: 25,
    cfg: 2.5,
    isBase: false,
  },
  base_int8: {
    label: "Base INT8",
    unet: "moss_image_base_int8_convrot.safetensors",
    clip: "qwen3.5_9b_w4a8_gptq.safetensors",
    vae: "flux2-vae_small.safetensors",
    steps: 30,
    cfg: 3.0,
    isBase: true,
  },
  base_bf16: {
    label: "Base BF16",
    unet: "moss_image_base_bf16.safetensors",
    clip: "qwen3.5_9b_int8_convrot.safetensors",
    vae: "flux2-vae.safetensors",
    steps: 30,
    cfg: 3.0,
    isBase: true,
  },
};

const WORKFLOW_MODES = ["sft", "hires", "pro_tsr", "edit"];
const EDIT_LORA = "moss_image_edit_lora_rank_64_bf16.safetensors";
const MAX_REFS = 3;
const DEFAULT_NEG = "nsfw, worst quality, bad anatomy, watermark, jpeg artifact";

const PROMPT_ENHANCE_SYSTEM =
  "You are a prompt engineer for MOSS-Image. Expand the user's request (Chinese or English, possibly with quoted brand names or visible text copy) into a detailed, self-contained English caption.\n" +
  "Rules:\n" +
  "1. Preserve every subject, count, action, composition, palette, and keep visible Chinese/English quoted text verbatim inside double quotes.\n" +
  "2. Start directly with medium and subject (e.g. \"Cinematic photograph of ...\", \"Anime digital illustration of ...\").\n" +
  "3. Output only plain flowing prose in one cohesive paragraph — no preamble, markdown, bullets, or instructions.\n\nUser Input:\n";

function variantOf(v) {
  const k = String(v || "").trim().toLowerCase();
  if (VARIANTS[k]) return k;
  if (k === "bf16" || k === "sft_bf16") return "sft_bf16";
  if (k === "base" || k === "base_int8") return "base_int8";
  if (k === "base_bf16") return "base_bf16";
  return "sft_int8";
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

function workflowModeOf(mode, hasRefs) {
  const m = String(mode || "").trim().toLowerCase();
  if (hasRefs) return "edit";
  if (WORKFLOW_MODES.includes(m)) return m;
  return "sft";
}

function loaderNodes(variant) {
  return {
    1: { class_type: "UNETLoader", inputs: { unet_name: unetName(variant), weight_dtype: "default" } },
    2: {
      class_type: "CLIPLoader",
      inputs: { clip_name: clipName(variant), type: "moss_image", device: "default" },
    },
    3: { class_type: "VAELoader", inputs: { vae_name: vaeName(variant) } },
  };
}

/**
 * 拼一张 MOSS Image ComfyUI API 图。
 * @param {object} o
 *   prompt / negative / width / height / steps / cfg / seed / denoise
 *   precision / variant: "sft_int8" | "sft_bf16" | "base_int8" | "base_bf16"
 *   workflowMode: "sft" | "hires" | "pro_tsr" | "edit"
 *   hiresScale (1.2..2.0) / hiresDenoise (0.2..0.75) / hiresSteps (4..30)
 *   editLora / editLoraStrength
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
  const variant = variantOf(opt.precision || opt.variant || "sft_int8");
  const mode = mask && refs.length ? "mask" : workflowModeOf(opt.workflowMode, refs.length > 0);

  const width = align16(opt.width);
  const height = align16(opt.height);
  const seed = Math.max(0, Math.floor(Number(opt.seed) || 0));
  const defSteps = mode === "edit" ? 30 : mode === "pro_tsr" ? 30 : VARIANTS[variant].steps;
  const defCfg = mode === "edit" ? 4.0 : mode === "pro_tsr" ? 3.0 : VARIANTS[variant].cfg;
  const steps = Math.max(1, Math.min(80, Math.round(Number(opt.steps) || defSteps)));
  const cfg = Math.max(0.5, Math.min(20, Number(opt.cfg != null ? opt.cfg : defCfg) || defCfg));
  const denoise = Math.max(0.05, Math.min(1, Number(opt.denoise) || 1));
  const prefix = String(opt.filenamePrefix || "mossimage").replace(/[^\w.-]/g, "_") || "mossimage";
  const promptText = String(opt.prompt || "").trim() || "aesthetic high quality photograph";
  const negText = String(opt.negative != null ? opt.negative : DEFAULT_NEG).trim() || DEFAULT_NEG;

  const nodes = loaderNodes(variant);
  let nextId = 10;
  const alloc = () => String(nextId++);

  // 1) Multi-LoRA 链：edit 模式自动前置 Moss-Image-Edit r64 适配器
  let modelRef = ["1", 0];
  const userLoras = lorasLib.sanitizeLoraList(opt.loras).filter((l) => l.enabled);
  const loraChain = userLoras.slice();
  if (mode === "edit") {
    const editLoraName = lorasLib.isSafeLoraFilename(opt.editLora) ? opt.editLora : EDIT_LORA;
    const editStrength = Number.isFinite(Number(opt.editLoraStrength))
      ? Math.max(-2, Math.min(2, Number(opt.editLoraStrength)))
      : 1.0;
    if (!loraChain.some((l) => l.name.toLowerCase() === editLoraName.toLowerCase())) {
      loraChain.unshift({ name: editLoraName, strength: editStrength, enabled: true });
    }
  }
  for (const lora of loraChain.slice(0, lorasLib.MAX_LORAS + 1)) {
    const lid = alloc();
    nodes[lid] = {
      class_type: "LoraLoaderModelOnly",
      inputs: {
        model: modelRef,
        lora_name: lora.name,
        strength_model: lora.strength,
      },
    };
    modelRef = [lid, 0];
  }

  // 2) 可选内置 Qwen3.5-9B 提示词扩写（TextGenerateV2）
  let posTextInput = promptText;
  if (opt.promptEnhance === true && mode !== "edit") {
    const sysId = alloc();
    nodes[sysId] = {
      class_type: "PrimitiveStringMultiline",
      inputs: { value: PROMPT_ENHANCE_SYSTEM },
    };
    const usrId = alloc();
    nodes[usrId] = {
      class_type: "PrimitiveStringMultiline",
      inputs: { value: promptText },
    };
    const catId = alloc();
    nodes[catId] = {
      class_type: "StringConcatenate",
      inputs: { string_a: [sysId, 0], string_b: [usrId, 0], delimiter: "" },
    };
    const tgId = alloc();
    nodes[tgId] = {
      class_type: "TextGenerateV2",
      inputs: {
        clip: ["2", 0],
        prompt: [catId, 0],
        system_prompt: "",
        max_length: 1024,
        do_sample: true,
        temperature: 0.7,
        top_k: 64,
        top_p: 0.95,
        min_p: 0.05,
        repetition_penalty: 1.0,
        seed,
      },
    };
    posTextInput = [tgId, 0];
  }

  // 3) 分支工作流
  if (mode === "edit") {
    const slgId = alloc();
    nodes[slgId] = {
      class_type: "SkipLayerGuidanceDiTSimple",
      inputs: {
        model: modelRef,
        double_layers: "",
        single_layers: "22",
        start_percent: 0.0,
        end_percent: 1.0,
      },
    };
    modelRef = [slgId, 0];

    const scaledImgs = refs.map((imgName) => {
      const li = alloc();
      nodes[li] = { class_type: "LoadImage", inputs: { image: imgName } };
      const sc = alloc();
      nodes[sc] = {
        class_type: "ImageScaleToTotalPixels",
        inputs: { image: [li, 0], upscale_method: "lanczos", megapixels: 1.0, resolution_steps: 16 },
      };
      return [sc, 0];
    });

    const editPosInputs = {
      clip: ["2", 0],
      prompt: posTextInput,
      vae: ["3", 0],
      edit_format: "Moss-Image-Edit",
      image_strength: 1.0,
    };
    const editNegInputs = {
      clip: ["2", 0],
      prompt: negText,
      vae: ["3", 0],
      edit_format: "Moss-Image-Edit",
      image_strength: 1.0,
    };
    scaledImgs.forEach((imgRef, idx) => {
      editPosInputs[`images.image_${idx}`] = imgRef;
      editNegInputs[`images.image_${idx}`] = imgRef;
    });

    const posId = alloc();
    nodes[posId] = { class_type: "TextEncodeMOSSImageEdit", inputs: editPosInputs };
    const negId = alloc();
    nodes[negId] = { class_type: "TextEncodeMOSSImageEdit", inputs: editNegInputs };

    const latId = alloc();
    nodes[latId] = {
      class_type: "EmptyFlux2LatentImage",
      inputs: { width, height, batch_size: 1 },
    };
    const samId = alloc();
    nodes[samId] = {
      class_type: "KSampler",
      inputs: {
        model: modelRef,
        positive: [posId, 0],
        negative: [negId, 0],
        latent_image: [latId, 0],
        seed,
        steps,
        cfg,
        sampler_name: "euler",
        scheduler: "normal",
        denoise: 1.0,
      },
    };
    const decId = alloc();
    nodes[decId] = { class_type: "VAEDecode", inputs: { samples: [samId, 0], vae: ["3", 0] } };
    const savId = alloc();
    nodes[savId] = { class_type: "SaveImage", inputs: { images: [decId, 0], filename_prefix: prefix } };
    return nodes;
  }

  const posId = alloc();
  nodes[posId] = { class_type: "CLIPTextEncode", inputs: { clip: ["2", 0], text: posTextInput } };
  const negId = alloc();
  nodes[negId] = { class_type: "CLIPTextEncode", inputs: { clip: ["2", 0], text: negText } };

  if (mode === "mask") {
    const slgId = alloc();
    nodes[slgId] = {
      class_type: "SkipLayerGuidanceDiTSimple",
      inputs: { model: modelRef, double_layers: "", single_layers: "22", start_percent: 0.0, end_percent: 0.5 },
    };
    const imgId = alloc();
    nodes[imgId] = { class_type: "LoadImage", inputs: { image: refs[0] } };
    const mskId = alloc();
    nodes[mskId] = { class_type: "LoadImageMask", inputs: { image: mask, channel: "alpha" } };
    const encId = alloc();
    nodes[encId] = { class_type: "VAEEncode", inputs: { pixels: [imgId, 0], vae: ["3", 0] } };
    const setId = alloc();
    nodes[setId] = { class_type: "SetLatentNoiseMask", inputs: { samples: [encId, 0], mask: [mskId, 0] } };
    const samId = alloc();
    nodes[samId] = {
      class_type: "KSampler",
      inputs: {
        model: [slgId, 0],
        positive: [posId, 0],
        negative: [negId, 0],
        latent_image: [setId, 0],
        seed,
        steps,
        cfg,
        sampler_name: "er_sde",
        scheduler: "simple",
        denoise,
      },
    };
    const decId = alloc();
    nodes[decId] = { class_type: "VAEDecode", inputs: { samples: [samId, 0], vae: ["3", 0] } };
    const savId = alloc();
    nodes[savId] = { class_type: "SaveImage", inputs: { images: [decId, 0], filename_prefix: prefix } };
    return nodes;
  }

  if (mode === "hires") {
    const scaleFactor = Math.max(1.2, Math.min(2.0, Number(opt.hiresScale) || 1.5));
    const p1W = Math.max(512, Math.round(width / scaleFactor / 16) * 16);
    const p1H = Math.max(512, Math.round(height / scaleFactor / 16) * 16);
    const p2Steps = Math.max(4, Math.min(30, Math.round(Number(opt.hiresSteps) || 12)));
    const p2Denoise = Math.max(0.2, Math.min(0.75, Number(opt.hiresDenoise) || 0.38));

    const slgId = alloc();
    nodes[slgId] = {
      class_type: "SkipLayerGuidanceDiTSimple",
      inputs: { model: modelRef, double_layers: "", single_layers: "22", start_percent: 0.0, end_percent: 0.5 },
    };
    const lat1Id = alloc();
    nodes[lat1Id] = { class_type: "EmptyFlux2LatentImage", inputs: { width: p1W, height: p1H, batch_size: 1 } };
    const sam1Id = alloc();
    nodes[sam1Id] = {
      class_type: "KSampler",
      inputs: {
        model: [slgId, 0],
        positive: [posId, 0],
        negative: [negId, 0],
        latent_image: [lat1Id, 0],
        seed,
        steps,
        cfg,
        sampler_name: "er_sde",
        scheduler: "simple",
        denoise: 1.0,
      },
    };
    const dec1Id = alloc();
    nodes[dec1Id] = { class_type: "VAEDecode", inputs: { samples: [sam1Id, 0], vae: ["3", 0] } };
    const upId = alloc();
    nodes[upId] = {
      class_type: "ImageScale",
      inputs: { image: [dec1Id, 0], upscale_method: "lanczos", width, height, crop: "disabled" },
    };
    const enc2Id = alloc();
    nodes[enc2Id] = { class_type: "VAEEncode", inputs: { pixels: [upId, 0], vae: ["3", 0] } };
    const tsrId = alloc();
    nodes[tsrId] = {
      class_type: "TemporalScoreRescaling",
      inputs: { model: [slgId, 0], tsr_k: 0.95, tsr_sigma: 1.0 },
    };
    const sam2Id = alloc();
    nodes[sam2Id] = {
      class_type: "KSampler",
      inputs: {
        model: [tsrId, 0],
        positive: [posId, 0],
        negative: [negId, 0],
        latent_image: [enc2Id, 0],
        seed: seed + 1,
        steps: p2Steps,
        cfg,
        sampler_name: "er_sde",
        scheduler: "simple",
        denoise: p2Denoise,
      },
    };
    const dec2Id = alloc();
    nodes[dec2Id] = { class_type: "VAEDecode", inputs: { samples: [sam2Id, 0], vae: ["3", 0] } };
    const savId = alloc();
    nodes[savId] = { class_type: "SaveImage", inputs: { images: [dec2Id, 0], filename_prefix: prefix } };
    return nodes;
  }

  if (mode === "pro_tsr") {
    const slgId = alloc();
    nodes[slgId] = {
      class_type: "SkipLayerGuidanceDiTSimple",
      inputs: { model: modelRef, double_layers: "", single_layers: "22", start_percent: 0.0, end_percent: 0.7 },
    };
    const msId = alloc();
    nodes[msId] = {
      class_type: "ModelSamplingAuraFlow",
      inputs: { model: [slgId, 0], shift: 5.0, sampling: "flow" },
    };
    const tsrId = alloc();
    nodes[tsrId] = {
      class_type: "TemporalScoreRescaling",
      inputs: { model: [msId, 0], tsr_k: 0.95, tsr_sigma: 1.0 },
    };
    const schId = alloc();
    nodes[schId] = {
      class_type: "BasicScheduler",
      inputs: { model: [tsrId, 0], scheduler: "simple", steps, denoise: 1.0 },
    };
    const smpSelId = alloc();
    nodes[smpSelId] = {
      class_type: "SamplerER_SDE",
      inputs: { solver_type: "ER-SDE", max_stage: 3, eta: 1.0, s_noise: 1.05 },
    };
    const latId = alloc();
    nodes[latId] = { class_type: "EmptyFlux2LatentImage", inputs: { width, height, batch_size: 1 } };
    const customSamId = alloc();
    nodes[customSamId] = {
      class_type: "SamplerCustom",
      inputs: {
        model: [tsrId, 0],
        add_noise: true,
        noise_seed: seed,
        cfg,
        positive: [posId, 0],
        negative: [negId, 0],
        sampler: [smpSelId, 0],
        sigmas: [schId, 0],
        latent_image: [latId, 0],
      },
    };
    const decId = alloc();
    nodes[decId] = { class_type: "VAEDecode", inputs: { samples: [customSamId, 0], vae: ["3", 0] } };
    const savId = alloc();
    nodes[savId] = { class_type: "SaveImage", inputs: { images: [decId, 0], filename_prefix: prefix } };
    return nodes;
  }

  // 默认 sft 极速模式（官方默认：SkipLayerGuidanceDiTSimple + er_sde / simple）
  const slgId = alloc();
  nodes[slgId] = {
    class_type: "SkipLayerGuidanceDiTSimple",
    inputs: { model: modelRef, double_layers: "", single_layers: "22", start_percent: 0.0, end_percent: 0.5 },
  };
  const latId = alloc();
  nodes[latId] = { class_type: "EmptyFlux2LatentImage", inputs: { width, height, batch_size: 1 } };
  const samId = alloc();
  nodes[samId] = {
    class_type: "KSampler",
    inputs: {
      model: [slgId, 0],
      positive: [posId, 0],
      negative: [negId, 0],
      latent_image: [latId, 0],
      seed,
      steps,
      cfg,
      sampler_name: "er_sde",
      scheduler: "simple",
      denoise: 1.0,
    },
  };
  const decId = alloc();
  nodes[decId] = { class_type: "VAEDecode", inputs: { samples: [samId, 0], vae: ["3", 0] } };
  const savId = alloc();
  nodes[savId] = { class_type: "SaveImage", inputs: { images: [decId, 0], filename_prefix: prefix } };
  return nodes;
}

module.exports = {
  VARIANTS,
  WORKFLOW_MODES,
  EDIT_LORA,
  MAX_REFS,
  DEFAULT_NEG,
  variantOf,
  unetName,
  clipName,
  vaeName,
  defaultSteps,
  defaultCfg,
  align16,
  workflowModeOf,
  buildGraph,
};
