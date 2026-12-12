"use strict";
/**
 * MOSS Image LoRA 目录、一键风格预设与安全校验工具（纯 Node · 零 Electron 依赖）。
 *
 * 覆盖：
 *   1. 官方 2 款适配器（Edit Rank-64 / Color & Depth Control，Comfy-Org/MOSS-Image 仓库）
 *   2. 社区精选（Anime / Beauty 人像 / Gouache 厚涂 / 5 款结构控制 LoRA，均已校验 HF 镜像文件名）
 *   3. 7 套一键风格预设（联动 SFT / Hires+TSR / Pro-TSR 电影海报 / Edit 修图工作流 + 自动触发词）
 *   4. 纯函数安全校验（防路径穿越）、触发词去重拼装、本地 loras/ 扫描与元数据合并
 */

const fs = require("fs");
const path = require("path");

const MAX_LORAS = 5;

const CURATED_LORAS = Object.freeze([
  /* ── 官方功能适配器 ── */
  {
    id: "moss_image_edit_lora_rank_64_bf16",
    filename: "moss_image_edit_lora_rank_64_bf16.safetensors",
    name: "MOSS-Image 智能修图与参考一致性 LoRA (r64)",
    category: "functional",
    role: "edit",
    repo: "Comfy-Org/MOSS-Image",
    msRepo: "Comfy-Org/MOSS-Image",
    relPath: "loras/moss_image_edit_lora_rank_64_bf16.safetensors",
    sizeMb: 297,
    triggerWords: "",
    defaultStrength: 1.0,
    tags: ["edit", "reference", "official"],
    description: "官方随包修图/一致性适配器（chinoll/Moss-Image-Edit r64），连接参考图后配合 TextEncodeMOSSImageEdit 精准局部编辑。",
  },
  {
    id: "moss_image_color_depth_control",
    filename: "moss_image_color_depth_control.safetensors",
    name: "MOSS-Image 色彩区块与深度图控制 LoRA",
    category: "functional",
    role: "control",
    repo: "Comfy-Org/MOSS-Image",
    msRepo: "Comfy-Org/MOSS-Image",
    relPath: "loras/moss_image_color_depth_control.safetensors",
    sizeMb: 313,
    triggerWords: "",
    defaultStrength: 1.0,
    tags: ["depth", "color", "control", "official"],
    description: "官方 Color & Depth Control 适配器，配合 MOSSImageControl 节点精准锁定构图空间与色块分布。",
  },

  /* ── 社区高审美画风 LoRA ── */
  {
    id: "moss_image_anime",
    filename: "MOSS-Image-Anime-LoRA-ComfyUI.safetensors",
    name: "MOSS 二次元高精插画 (Anime CG)",
    category: "community",
    role: "style",
    repo: "axiomofmind/Moss-image-anime-lora",
    msRepo: "axiomofmind/Moss-image-anime-lora",
    relPath: "MOSS-Image-Anime-LoRA-ComfyUI.safetensors",
    sizeMb: 180,
    triggerWords: "anime illustration, vibrant cel shading, detailed eyes",
    defaultStrength: 0.85,
    tags: ["anime", "illustration", "cg"],
    description: "社区热门二次元精绘 LoRA，增强赛璐璐光影、精细发丝与通透色彩层次，推荐配合 Hires 二阶段精修。",
  },
  {
    id: "moss_image_beauty",
    filename: "MOSS-Image-Beauty-LoRA-ComfyUI.safetensors",
    name: "MOSS 电影感人像与肌理精拍 (Beauty Portrait)",
    category: "community",
    role: "style",
    repo: "axiomofmind/Moss-image-beauty-lora",
    msRepo: "axiomofmind/Moss-image-beauty-lora",
    relPath: "MOSS-Image-Beauty-LoRA-ComfyUI.safetensors",
    sizeMb: 180,
    triggerWords: "editorial portrait photography, soft skin texture, cinematic bokeh",
    defaultStrength: 0.8,
    tags: ["portrait", "photorealistic", "cinema"],
    description: "提升人物面部五官立体度、真实皮肤质感与大光圈电影感氛围，适合近景/半身人像写真。",
  },
  {
    id: "moss_image_gouache",
    filename: "MOSS-Image-Gouache-LoRA-ComfyUI.safetensors",
    name: "MOSS 水粉厚涂绘本画风 (Gouache Paint)",
    category: "community",
    role: "style",
    repo: "axiomofmind/Moss-image-gouache-lora",
    msRepo: "axiomofmind/Moss-image-gouache-lora",
    relPath: "MOSS-Image-Gouache-LoRA-ComfyUI.safetensors",
    sizeMb: 180,
    triggerWords: "gouache painting, rich impasto brushwork, matte canvas texture",
    defaultStrength: 0.85,
    tags: ["gouache", "painting", "art"],
    description: "营造温暖厚重的水粉笔触、哑光画布肌理与绘本叙事感色彩。",
  },

  /* ── 社区结构控制 Control LoRA（thedeoxen 系列）── */
  {
    id: "moss_image_lineart_ctrl",
    filename: "moss_image_sft_lineart_control_lora.safetensors",
    name: "Lineart 线稿结构控制 LoRA",
    category: "community",
    role: "control",
    repo: "thedeoxen/MOSS-Image-lineart-control-lora",
    msRepo: "thedeoxen/MOSS-Image-lineart-control-lora",
    relPath: "moss_image_sft_lineart_control_lora.safetensors",
    sizeMb: 280,
    triggerWords: "",
    defaultStrength: 0.9,
    tags: ["lineart", "control", "sketch"],
    description: "thedeoxen 线稿控图 LoRA，适合二次元上色与线稿精准约束。",
  },
  {
    id: "moss_image_canny_ctrl",
    filename: "moss_image_sft_canny_control_lora.safetensors",
    name: "Canny 边缘结构控制 LoRA",
    category: "community",
    role: "control",
    repo: "thedeoxen/MOSS-Image-canny-control-lora",
    msRepo: "thedeoxen/MOSS-Image-canny-control-lora",
    relPath: "moss_image_sft_canny_control_lora.safetensors",
    sizeMb: 280,
    triggerWords: "",
    defaultStrength: 0.9,
    tags: ["canny", "control", "edge"],
    description: "thedeoxen Canny 边缘约束 LoRA，严格保留画面几何轮廓与建筑细节。",
  },
  {
    id: "moss_image_scribble_ctrl",
    filename: "moss_image_sft_scribble_control_lora.safetensors",
    name: "Scribble 涂鸦构图控制 LoRA",
    category: "community",
    role: "control",
    repo: "thedeoxen/MOSS-Image-scribble-control-lora",
    msRepo: "thedeoxen/MOSS-Image-scribble-control-lora",
    relPath: "moss_image_sft_scribble_control_lora.safetensors",
    sizeMb: 280,
    triggerWords: "",
    defaultStrength: 0.9,
    tags: ["scribble", "control", "draft"],
    description: "thedeoxen 简笔草图控图 LoRA，根据自由涂鸦快速生成高完整度画面。",
  },
  {
    id: "moss_image_normal_ctrl",
    filename: "moss_image_sft_normal_control_lora.safetensors",
    name: "Normal 法线光照控制 LoRA",
    category: "community",
    role: "control",
    repo: "thedeoxen/MOSS-Image-normal-control-lora",
    msRepo: "thedeoxen/MOSS-Image-normal-control-lora",
    relPath: "moss_image_sft_normal_control_lora.safetensors",
    sizeMb: 280,
    triggerWords: "",
    defaultStrength: 0.9,
    tags: ["normal", "control", "3d"],
    description: "thedeoxen 法线贴图控制 LoRA，控制立体雕塑感、三维曲面与受光方向。",
  },
  {
    id: "moss_image_seg_ctrl",
    filename: "moss_image_sft_segmentation_control_lora.safetensors",
    name: "Segmentation 语义分割控制 LoRA",
    category: "community",
    role: "control",
    repo: "thedeoxen/MOSS-Image-segmentation-control-lora",
    msRepo: "thedeoxen/MOSS-Image-segmentation-control-lora",
    relPath: "moss_image_sft_segmentation_control_lora.safetensors",
    sizeMb: 280,
    triggerWords: "",
    defaultStrength: 0.9,
    tags: ["segmentation", "control", "layout"],
    description: "thedeoxen 语义分割图控图 LoRA，按色块掩码精确排布前景人物与背景元素。",
  },
]);

/* ── 7 套一键高画质工作流风格预设（联动 4 档工作流与多 LoRA 组合）── */
const STYLE_PRESETS = Object.freeze([
  {
    id: "cinematic_poster_tsr",
    label: "电影海报 & 双语排版精绘（推荐 · TSR 细节增强）",
    desc: "SkipLayerGuidance + AuraFlow(shift=5) + TemporalScoreRescaling + ER-SDE + 提示词智能扩写，擅长超长描述与中英大字排版",
    workflowMode: "pro_tsr",
    precision: "sft_int8",
    steps: 30,
    cfg: 3.0,
    hiresScale: 1.5,
    hiresDenoise: 0.38,
    hiresSteps: 12,
    promptEnhance: true,
    loras: [],
  },
  {
    id: "anime_hires_cg",
    label: "二次元精绘 · Hires 二阶段特写 CG",
    desc: "二阶段 Hires + TemporalScoreRescaling + MOSS-Image-Anime LoRA，强化发丝光影与通透质感",
    workflowMode: "hires",
    precision: "sft_int8",
    steps: 22,
    cfg: 2.5,
    hiresScale: 1.5,
    hiresDenoise: 0.38,
    hiresSteps: 12,
    promptEnhance: false,
    loras: [
      { name: "MOSS-Image-Anime-LoRA-ComfyUI.safetensors", strength: 0.85, autoTrigger: true },
    ],
  },
  {
    id: "portrait_editorial",
    label: "电影感人像精拍（Beauty + Hires TSR）",
    desc: "MOSS-Image-Beauty LoRA + Hires 二阶段 + TSR(k=0.95) 细节纹理微调",
    workflowMode: "hires",
    precision: "sft_int8",
    steps: 22,
    cfg: 2.5,
    hiresScale: 1.5,
    hiresDenoise: 0.36,
    hiresSteps: 12,
    promptEnhance: false,
    loras: [
      { name: "MOSS-Image-Beauty-LoRA-ComfyUI.safetensors", strength: 0.8, autoTrigger: true },
    ],
  },
  {
    id: "gouache_storybook",
    label: "水粉厚涂艺术插画 (Gouache Paint)",
    desc: "MOSS-Image-Gouache LoRA + SLG 跳层引导，温暖手绘与画布质感",
    workflowMode: "sft",
    precision: "sft_int8",
    steps: 25,
    cfg: 2.5,
    hiresScale: 1.5,
    hiresDenoise: 0.38,
    hiresSteps: 12,
    promptEnhance: false,
    loras: [
      { name: "MOSS-Image-Gouache-LoRA-ComfyUI.safetensors", strength: 0.85, autoTrigger: true },
    ],
  },
  {
    id: "sft_bilingual_fast",
    label: "标准 SFT 极速出图（25步 · 中英文字直出）",
    desc: "官方默认 SFT INT8 + er_sde/simple（25步 / CFG 2.5），无需额外 LoRA",
    workflowMode: "sft",
    precision: "sft_int8",
    steps: 25,
    cfg: 2.5,
    hiresScale: 1.5,
    hiresDenoise: 0.38,
    hiresSteps: 12,
    promptEnhance: false,
    loras: [],
  },
  {
    id: "image_edit_pro",
    label: "智能指令修图 / 局部换装（Edit Rank-64）",
    desc: "自动挂载 moss_image_edit_lora_rank_64_bf16 + TextEncodeMOSSImageEdit，接参考图实现精准局部改图",
    workflowMode: "edit",
    precision: "sft_int8",
    steps: 30,
    cfg: 4.0,
    hiresScale: 1.5,
    hiresDenoise: 0.38,
    hiresSteps: 12,
    promptEnhance: false,
    loras: [
      { name: "moss_image_edit_lora_rank_64_bf16.safetensors", strength: 1.0, autoTrigger: false },
    ],
  },
  {
    id: "base_creative_lora",
    label: "Base 底座高自由度精绘（30步 Pro-TSR）",
    desc: "需选下载 moss_image_base_int8_convrot，适合强风格创作与多 LoRA 探索",
    workflowMode: "pro_tsr",
    precision: "base_int8",
    steps: 30,
    cfg: 3.0,
    hiresScale: 1.5,
    hiresDenoise: 0.38,
    hiresSteps: 12,
    promptEnhance: false,
    loras: [],
  },
]);

function getCuratedByFilename(filename) {
  const f = String(filename || "").trim().toLowerCase();
  return CURATED_LORAS.find((x) => x.filename.toLowerCase() === f) || null;
}

function getCuratedById(idOrName) {
  const k = String(idOrName || "").trim().toLowerCase();
  return CURATED_LORAS.find((x) => x.id.toLowerCase() === k || x.filename.toLowerCase() === k) || null;
}

function getPresetById(id) {
  const k = String(id || "").trim().toLowerCase();
  return STYLE_PRESETS.find((x) => x.id.toLowerCase() === k) || null;
}

function isSafeLoraFilename(name) {
  const s = String(name || "").trim();
  if (!s || s.length > 200) return false;
  if (/[\\/:*?"<>|\x00]/.test(s)) return false;
  if (s.includes("..")) return false;
  if (!/\.safetensors$/i.test(s)) return false;
  if (path.basename(s) !== s) return false;
  return true;
}

function sanitizeLoraList(rawLoras, maxCount = MAX_LORAS) {
  if (!Array.isArray(rawLoras)) return [];
  const out = [];
  const seen = new Set();
  for (const item of rawLoras) {
    if (!item || typeof item !== "object") continue;
    const name = String(item.name || item.filename || "").trim();
    if (!isSafeLoraFilename(name)) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const rawStr = Number(item.strength);
    const strength = Number.isFinite(rawStr) ? Math.round(Math.max(-2, Math.min(2, rawStr)) * 100) / 100 : 0.85;
    out.push({
      name,
      strength,
      enabled: item.enabled !== false,
      autoTrigger: item.autoTrigger !== false,
    });
    if (out.length >= maxCount) break;
  }
  return out;
}

function mergeTriggerWords(prompt, loras, userMetaMap) {
  const base = String(prompt || "").trim();
  const list = sanitizeLoraList(loras).filter((l) => l.enabled && l.autoTrigger !== false);
  if (!list.length) return base;
  const meta = userMetaMap && typeof userMetaMap === "object" ? userMetaMap : {};
  const parts = [];
  const lowerPrompt = base.toLowerCase();

  for (const l of list) {
    const custom = meta[l.name] || meta[l.name.toLowerCase()] || null;
    const curated = getCuratedByFilename(l.name);
    const tw = String((custom && custom.triggerWords) || (curated && curated.triggerWords) || "").trim();
    if (!tw) continue;
    for (const seg of tw.split(",").map((s) => s.trim()).filter(Boolean)) {
      if (!lowerPrompt.includes(seg.toLowerCase()) && !parts.some((p) => p.toLowerCase() === seg.toLowerCase())) {
        parts.push(seg);
      }
    }
  }
  if (!parts.length) return base;
  return base ? `${parts.join(", ")}, ${base}` : parts.join(", ");
}

function scanLocalLoras(lorasDir) {
  if (!lorasDir) return [];
  let ents = [];
  try {
    ents = fs.readdirSync(lorasDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out = [];
  for (const ent of ents) {
    if (!ent.isFile() || !isSafeLoraFilename(ent.name)) continue;
    const full = path.join(lorasDir, ent.name);
    try {
      const st = fs.statSync(full);
      if (!st || st.size < 1024 * 1024) continue;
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
