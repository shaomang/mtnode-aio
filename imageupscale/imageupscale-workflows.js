"use strict";
/**
 * SeedVR2 图像超分辨率工作流生成器与分辨率/图片头解析器（纯 Node，零外部依赖）。
 *
 * 模型真源：Comfy-Org/SeedVR2（Apache-2.0，ModelScope 主源 + hf-mirror 镜像）
 *   · 默认扩散模型：seedvr2_3b_int8_convrot.safetensors（3B INT8，8G+ 显存可跑，单步 4K 极快）
 *   · 可选精锐模型：seedvr2_7b_sharp_int8_convrot.safetensors（7B Sharp INT8，16G+ 显存推荐）
 *   · 专用 EMA VAE：seedvr2_ema_vae_fp16.safetensors
 *
 * 全图完全使用 ComfyUI 官方原生节点（零第三方 custom_nodes）：
 *   LoadImage -> [JoinImageWithAlpha] -> ImageScale(Lanczos) -> SeedVR2Preprocess
 *   -> VAELoader(seedvr2_ema_vae_fp16) + VAEEncode -> UNETLoader(SeedVR2)
 *   -> SeedVR2Conditioning -> KSampler(steps=1, euler/simple) -> VAEDecode
 *   -> SeedVR2PostProcessing(color_correction) -> SaveImage
 */

const fs = require("fs");

const VAE_FILENAME = "seedvr2_ema_vae_fp16.safetensors";

const MODEL_VARIANTS = Object.freeze({
  "3b_int8": {
    id: "3b_int8",
    label: "SeedVR2 3B INT8（默认 · 快速省显存）",
    unet: "seedvr2_3b_int8_convrot.safetensors",
    minVramGb: 8,
  },
  "7b_sharp_int8": {
    id: "7b_sharp_int8",
    label: "SeedVR2 7B Sharp INT8（超高细节 · 需 16G+）",
    unet: "seedvr2_7b_sharp_int8_convrot.safetensors",
    minVramGb: 16,
  },
});

const SCALE_MODES = Object.freeze(["4k", "2k", "2x", "4x"]);
const COLOR_FIX_MODES = Object.freeze(["lab", "wavelet", "adain", "none"]);

const MIN_LONG_SIDE = 512;
const MAX_LONG_SIDE = 4096;
const DEFAULT_LONG_SIDE = 4096;

function clampInt(v, lo, hi, fallback) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, n));
}

function variantOf(v) {
  const s = String(v || "").trim().toLowerCase();
  if (s === "7b" || s === "7b_sharp" || s === "7b_sharp_int8") return "7b_sharp_int8";
  return "3b_int8";
}

function specOf(v) {
  return MODEL_VARIANTS[variantOf(v)] || MODEL_VARIANTS["3b_int8"];
}

function unetName(v) {
  return specOf(v).unet;
}

function scaleModeOf(v) {
  const s = String(v || "").trim().toLowerCase();
  if (SCALE_MODES.includes(s)) return s;
  if (s === "x2") return "2x";
  if (s === "x4") return "4x";
  return "4k";
}

function colorFixOf(v) {
  const s = String(v || "").trim().toLowerCase();
  return COLOR_FIX_MODES.includes(s) ? s : "lab";
}

function cleanSeed(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return Math.floor(Math.random() * 2147483647);
  return Math.floor(n) % 2147483647;
}

/**
 * 纯 Node 读取常见图片（PNG / JPEG / WebP / BMP）宽高与是否含 Alpha 通道。
 */
function probeImageHeader(filePath) {
  try {
    const fd = fs.openSync(String(filePath || ""), "r");
    try {
      const st = fs.fstatSync(fd);
      if (!st || st.size < 24) return null;
      const headLen = Math.min(st.size, 65536);
      const buf = Buffer.alloc(headLen);
      const readBytes = fs.readSync(fd, buf, 0, headLen, 0);
      if (readBytes < 24) return null;

      /* PNG: 89 50 4E 47 0D 0A 1A 0A + IHDR (width, height, bitDepth, colorType) */
      if (
        buf[0] === 0x89 &&
        buf[1] === 0x50 &&
        buf[2] === 0x4e &&
        buf[3] === 0x47 &&
        buf.toString("ascii", 12, 16) === "IHDR"
      ) {
        const width = buf.readUInt32BE(16);
        const height = buf.readUInt32BE(20);
        const colorType = buf[25];
        let hasAlpha = colorType === 4 || colorType === 6;
        if (!hasAlpha && colorType === 3) {
          /* 检查调色板 PNG 是否含 tRNS 块 */
          let off = 8;
          while (off + 12 <= readBytes) {
            const cLen = buf.readUInt32BE(off);
            const cType = buf.toString("ascii", off + 4, off + 8);
            if (cType === "tRNS") {
              hasAlpha = true;
              break;
            }
            if (cType === "IDAT" || cType === "IEND") break;
            off += 12 + cLen;
          }
        }
        return width > 0 && height > 0 ? { format: "png", width, height, hasAlpha } : null;
      }

      /* JPEG: FF D8 ... SOF0(C0)/SOF1(C1)/SOF2(C2) */
      if (buf[0] === 0xff && buf[1] === 0xd8) {
        let i = 2;
        while (i + 9 < readBytes) {
          if (buf[i] !== 0xff) {
            i++;
            continue;
          }
          const marker = buf[i + 1];
          if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
            i += 2;
            continue;
          }
          const segLen = buf.readUInt16BE(i + 2);
          if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb)) {
            const height = buf.readUInt16BE(i + 5);
            const width = buf.readUInt16BE(i + 7);
            return width > 0 && height > 0 ? { format: "jpeg", width, height, hasAlpha: false } : null;
          }
          if (segLen < 2) break;
          i += 2 + segLen;
        }
      }

      /* WEBP: RIFF....WEBP (VP8 / VP8L / VP8X) */
      if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
        const chunk = buf.toString("ascii", 12, 16);
        if (chunk === "VP8X" && readBytes >= 30) {
          const flags = buf[20];
          const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
          const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
          return { format: "webp", width, height, hasAlpha: (flags & 0x10) !== 0 };
        }
        if (chunk === "VP8 " && readBytes >= 30 && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
          const width = buf.readUInt16LE(26) & 0x3fff;
          const height = buf.readUInt16LE(28) & 0x3fff;
          return { format: "webp", width, height, hasAlpha: false };
        }
        if (chunk === "VP8L" && readBytes >= 25 && buf[20] === 0x2f) {
          const bits = buf.readUInt32LE(21);
          const width = (bits & 0x3fff) + 1;
          const height = ((bits >> 14) & 0x3fff) + 1;
          const hasAlpha = ((bits >> 28) & 1) === 1;
          return { format: "webp", width, height, hasAlpha };
        }
      }

      /* BMP: BM */
      if (buf[0] === 0x42 && buf[1] === 0x4d && readBytes >= 26) {
        const dibSize = buf.readUInt32LE(14);
        if (dibSize >= 12) {
          const width = dibSize === 12 ? buf.readUInt16LE(18) : Math.abs(buf.readInt32LE(18));
          const height = dibSize === 12 ? buf.readUInt16LE(20) : Math.abs(buf.readInt32LE(22));
          const bpp = dibSize === 12 ? buf.readUInt16LE(24) : buf.readUInt16LE(28);
          return width > 0 && height > 0 ? { format: "bmp", width, height, hasAlpha: bpp === 32 } : null;
        }
      }
      return null;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

/**
 * 计算超分目标分辨率：
 *   · 4k：默认把长边推到 3840px（例如 16:9 → 3840×2160；1:1 → 3840×3840），受 maxLongSide(上限 4096) 约束；
 *   · 2k：长边推到 2048px；
 *   · 2x / 4x：按倍率放大，长边不超过 maxLongSide；
 *   · 输入本身大于目标时不会缩小，除非超过 maxLongSide 上限；
 *   · 宽高自动对齐偶数（SeedVR2Preprocess 负责 16 像素补边，PostProcessing 精确裁回偶数目标）。
 */
function computeTargetDimensions(origW, origH, opts) {
  const w0 = Math.max(1, Number(origW) || 0);
  const h0 = Math.max(1, Number(origH) || 0);
  if (!(w0 > 0 && h0 > 0)) return null;

  const o = opts || {};
  const mode = scaleModeOf(o.scaleMode);
  const cap = clampInt(o.maxLongSide, MIN_LONG_SIDE, MAX_LONG_SIDE, DEFAULT_LONG_SIDE);
  const curLong = Math.max(w0, h0);

  let targetLong = curLong;
  if (mode === "4k") {
    targetLong = Math.min(cap, Math.max(curLong, Math.min(3840, cap)));
  } else if (mode === "2k") {
    targetLong = Math.min(cap, Math.max(curLong, Math.min(2048, cap)));
  } else if (mode === "4x") {
    targetLong = Math.min(cap, curLong * 4);
  } else {
    targetLong = Math.min(cap, curLong * 2);
  }

  const ratio = targetLong / curLong;
  const roundEven = (n) => Math.max(64, Math.round(n / 2) * 2);
  let targetWidth;
  let targetHeight;
  if (w0 >= h0) {
    targetWidth = roundEven(targetLong);
    targetHeight = roundEven(h0 * ratio);
  } else {
    targetHeight = roundEven(targetLong);
    targetWidth = roundEven(w0 * ratio);
  }
  return {
    origWidth: w0,
    origHeight: h0,
    targetWidth,
    targetHeight,
    scaleMode: mode,
    maxLongSide: cap,
    is4k: Math.max(targetWidth, targetHeight) > 2048,
  };
}

/**
 * 拼装 SeedVR2 单图超分 ComfyUI API 工作流图。
 */
function buildImageUpscaleWorkflow(opts) {
  const o = opts || {};
  const imageName = String(o.inputImageName || "").trim();
  if (!imageName) throw new Error("buildImageUpscaleWorkflow: missing inputImageName");

  const variant = variantOf(o.modelVariant);
  const unetFile = unetName(variant);
  const scaleMode = scaleModeOf(o.scaleMode);
  const colorFix = colorFixOf(o.colorFix);
  const seed = cleanSeed(o.seed);
  const maxLongSide = clampInt(o.maxLongSide, MIN_LONG_SIDE, MAX_LONG_SIDE, DEFAULT_LONG_SIDE);
  const prefix = String(o.filenamePrefix || "mtnode_sr").trim() || "mtnode_sr";
  const hasAlpha = !!o.hasAlpha;

  const dims =
    Number(o.origWidth) > 0 && Number(o.origHeight) > 0
      ? computeTargetDimensions(o.origWidth, o.origHeight, { scaleMode, maxLongSide })
      : null;

  const workflow = {
    "1": {
      class_type: "LoadImage",
      inputs: { image: imageName },
    },
  };

  let resizeInputRef = ["1", 0];
  if (hasAlpha) {
    workflow["2"] = {
      class_type: "JoinImageWithAlpha",
      inputs: {
        image: ["1", 0],
        alpha: ["1", 1],
      },
    };
    resizeInputRef = ["2", 0];
  }

  if (dims) {
    workflow["3"] = {
      class_type: "ImageScale",
      inputs: {
        image: resizeInputRef,
        upscale_method: "lanczos",
        width: dims.targetWidth,
        height: dims.targetHeight,
        crop: "disabled",
      },
    };
  } else {
    workflow["3"] = {
      class_type: "ImageScaleBy",
      inputs: {
        image: resizeInputRef,
        upscale_method: "lanczos",
        scale_by: scaleMode === "4x" ? 4 : 2,
      },
    };
  }

  workflow["4"] = {
    class_type: "SeedVR2Preprocess",
    inputs: {
      resized_images: ["3", 0],
    },
  };
  workflow["5"] = {
    class_type: "VAELoader",
    inputs: {
      vae_name: VAE_FILENAME,
    },
  };
  workflow["6"] = {
    class_type: "VAEEncode",
    inputs: {
      pixels: ["4", 0],
      vae: ["5", 0],
    },
  };
  workflow["7"] = {
    class_type: "UNETLoader",
    inputs: {
      unet_name: unetFile,
      weight_dtype: "default",
    },
  };
  workflow["8"] = {
    class_type: "SeedVR2Conditioning",
    inputs: {
      model: ["7", 0],
      vae_conditioning: ["6", 0],
    },
  };
  workflow["9"] = {
    class_type: "KSampler",
    inputs: {
      model: ["7", 0],
      positive: ["8", 0],
      negative: ["8", 1],
      latent_image: ["6", 0],
      seed,
      steps: 1,
      cfg: 1,
      sampler_name: "euler",
      scheduler: "simple",
      denoise: 1,
    },
  };
  workflow["10"] = {
    class_type: "VAEDecode",
    inputs: {
      samples: ["9", 0],
      vae: ["5", 0],
    },
  };
  workflow["11"] = {
    class_type: "SeedVR2PostProcessing",
    inputs: {
      images: ["10", 0],
      original_resized_images: ["3", 0],
      color_correction_method: colorFix,
    },
  };
  workflow["12"] = {
    class_type: "SaveImage",
    inputs: {
      images: ["11", 0],
      filename_prefix: prefix,
    },
  };

  return {
    workflow,
    meta: {
      modelVariant: variant,
      unetFile,
      vaeFile: VAE_FILENAME,
      scaleMode,
      colorFix,
      seed,
      maxLongSide,
      targetWidth: dims ? dims.targetWidth : 0,
      targetHeight: dims ? dims.targetHeight : 0,
      is4k: dims ? dims.is4k : scaleMode === "4k" || scaleMode === "4x",
    },
  };
}

module.exports = {
  VAE_FILENAME,
  MODEL_VARIANTS,
  SCALE_MODES,
  COLOR_FIX_MODES,
  MIN_LONG_SIDE,
  MAX_LONG_SIDE,
  DEFAULT_LONG_SIDE,
  clampInt,
  variantOf,
  specOf,
  unetName,
  scaleModeOf,
  colorFixOf,
  cleanSeed,
  probeImageHeader,
  computeTargetDimensions,
  buildImageUpscaleWorkflow,
};
