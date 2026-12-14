"use strict";
/* ============ Krea 2（krea2_gen）节点执行体与 LoRA 搭配面板 ============
 *
 * 端子约定（与 flux3klein_gen / qwenimage_gen 同口径）：
 *   · 端子 0 = 提示词入口（接线即提示词，支持 @ 引用 / Tag / 全局广播图）
 *   · 端子 1 = 参考图（可多接，最多 3 张，接了自动走 Style Reference 引导）
 *   · 端子 2 = 控制输入
 *   · 输出 0 = 图像（{kind:"image", path}）
 *   · 输出 1 = 控制输出
 *
 * 特色能力：
 *   · 四档内置原生工作流：Turbo 快出 / Hires 二阶段高清精修 / RAW 40步精绘 / Style Reference 参考引导
 *   · 多 LoRA 堆叠（≤8 个）+ 一键风格预设 + 自动触发词注入 + 缺 LoRA 窗内一键下载
 *   · 算力共享直连（点亮「云」按钮时自动携带 loras 清单匹配云端有对应 LoRA 的节点）
 */

const KREA2_TIERS = {
  "1mp": {
    "1:1": [1024, 1024],
    "16:9": [1344, 768],
    "3:2": [1248, 832],
    "4:3": [1152, 896],
    "2:3": [832, 1248],
    "3:4": [896, 1152],
    "9:16": [768, 1344],
  },
  "1.5k": {
    "1:1": [1536, 1536],
    "16:9": [1920, 1088],
    "3:2": [1728, 1152],
    "4:3": [1600, 1200],
    "2:3": [1152, 1728],
    "3:4": [1200, 1600],
    "9:16": [1088, 1920],
  },
};
const KREA2_DEFAULT_TIER = "1mp";
const KREA2_MAX_REFS = 3;
const KREA2_MAX_LORAS = 8;

const KREA2_MATTE_HEAD = "\n\n[[MTNODE-MATTE-PASS]]";
const KREA2_MATTE_TAIL = "[[/MTNODE-MATTE-PASS]]";
const KREA2_MASK_HEAD = "\n\n[[MTNODE-MASK-PASS]]";
const KREA2_MASK_TAIL = "[[/MTNODE-MASK-PASS]]";

const KREA2_FALLBACK_PRESETS = [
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
  },
];

function krea2TierOf(node) {
  const t = String((node && node.resTier) || "").trim().toLowerCase();
  return KREA2_TIERS[t] ? t : KREA2_DEFAULT_TIER;
}

function krea2RatiosOf(node) {
  return KREA2_TIERS[krea2TierOf(node)];
}

function krea2RatioOf(node) {
  const r = String((node && node.ratioBucket) || "").trim();
  return krea2RatiosOf(node)[r] ? r : "1:1";
}

function krea2WorkflowModeLabel(m) {
  switch (String(m || "")) {
    case "hires": return "二阶段 Hires";
    case "raw": return "RAW 精绘";
    case "style_ref": return "风格参考";
    default: return "Turbo 快出";
  }
}

function krea2PrecisionLabel(p) {
  switch (String(p || "")) {
    case "turbo_fp8": return "Turbo FP8";
    case "raw_int8": return "RAW INT8";
    case "turbo_bf16": return "Turbo BF16";
    default: return "Turbo INT8";
  }
}

function krea2Normalize(node) {
  if (!node) return null;
  const tier = krea2TierOf(node);
  const ratio = krea2RatioOf(node);
  const wh = KREA2_TIERS[tier][ratio];
  node.resTier = tier;
  node.ratioBucket = ratio;
  node.width = wh[0];
  node.height = wh[1];

  const validModes = ["turbo", "hires", "raw", "style_ref"];
  node.workflowMode = validModes.includes(node.workflowMode) ? node.workflowMode : "turbo";

  const validPrecs = ["turbo_int8", "turbo_fp8", "raw_int8", "turbo_bf16"];
  node.precision = validPrecs.includes(node.precision) ? node.precision : "turbo_int8";

  const steps = Number(node.steps);
  node.steps = Number.isFinite(steps)
    ? Math.max(1, Math.min(60, Math.round(steps)))
    : (node.workflowMode === "raw" || node.precision === "raw_int8" ? 40 : 8);

  const cfg = Number(node.cfg);
  node.cfg = Number.isFinite(cfg)
    ? Math.max(0, Math.min(12, cfg))
    : (node.workflowMode === "raw" || node.precision === "raw_int8" ? 3.8 : 1.0);

  const hs = Number(node.hiresScale);
  node.hiresScale = Number.isFinite(hs) ? Math.max(1.2, Math.min(2.0, Math.round(hs * 100) / 100)) : 1.5;

  const hd = Number(node.hiresDenoise);
  node.hiresDenoise = Number.isFinite(hd) ? Math.max(0.2, Math.min(0.75, Math.round(hd * 100) / 100)) : 0.42;

  const hst = Number(node.hiresSteps);
  node.hiresSteps = Number.isFinite(hst) ? Math.max(2, Math.min(30, Math.round(hst))) : 6;

  const srs = Number(node.styleRefStrength);
  node.styleRefStrength = Number.isFinite(srs) ? Math.max(0, Math.min(2, Math.round(srs * 100) / 100)) : 1.0;

  node.promptEnhance = !!node.promptEnhance;
  node.stylePreset = String(node.stylePreset || "");
  if (!Array.isArray(node.loras)) node.loras = [];
  node.loras = node.loras
    .filter((l) => l && typeof l === "object" && String(l.name || "").trim())
    .slice(0, KREA2_MAX_LORAS)
    .map((l) => ({
      name: String(l.name).trim(),
      strength: Number.isFinite(Number(l.strength)) ? Math.max(-2, Math.min(2, Math.round(Number(l.strength) * 100) / 100)) : 0.85,
      enabled: l.enabled !== false,
      autoTrigger: l.autoTrigger !== false,
      triggerWords: String(l.triggerWords || "").trim(),
    }));

  node.rolls = Math.max(1, Math.min(10, Math.round(Number(node.rolls) || 1)));
  if (node.rerollSeed == null) node.rerollSeed = true;
  if (node.maskOn == null) node.maskOn = false;
  if (node.bgRmOn == null) node.bgRmOn = false;
  const tol = Number(node.bgRmTol);
  node.bgRmTol = Number.isFinite(tol) ? Math.max(0, Math.min(128, Math.round(tol))) : 10;
  const soft = Number(node.bgRmSoft);
  node.bgRmSoft = Number.isFinite(soft) ? Math.max(0, Math.min(128, Math.round(soft))) : 32;
  if (node.bgRmAlign == null) node.bgRmAlign = true;
  if (!Array.isArray(node.bgRmPairs)) node.bgRmPairs = [];
  return node;
}

function krea2ExpandTitle(text, title, repl) {
  if (!title) return { text, hit: false };
  const esc = title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const bar = "[\\s，。、；：！？,.;:!?()（）\\[\\]【】]";
  const re = new RegExp("(^|" + bar + ")" + esc + "(?=$|" + bar + ")", "g");
  let hit = false;
  const out = String(text).replace(re, (m, p1) => {
    hit = true;
    return p1 + repl;
  });
  return { text: out, hit };
}

function krea2PromptText(node) {
  const ins = inputValuesFor(node, 0);
  const wired = [];
  for (const it of ins) {
    const v = it && it.value;
    if (v && v.kind === "text" && String(v.text || "").trim())
      wired.push({ title: String((it && it.title) || I18n.t("输入")), text: String(v.text) });
  }
  const own = String(node.prompt || "").trim();
  const base = own || (wired.length ? wired[0].text : "");
  if (!base.trim()) return "";
  let refs = null;
  try {
    refs = resolveRefs(base, node, 0);
  } catch {
    refs = null;
  }
  const norm = (s) => String(s || "").replace(/\s+/g, " ").trim().toLowerCase();
  let core = String((refs && refs.prompt) || base).trim();
  const seen = new Set([norm(core)]);
  const blocks = [];
  const sources = ((refs && refs.textSources) || []).concat(own ? wired : wired.slice(1));
  for (const s of sources) {
    const t = String((s && s.text) || "").trim();
    if (!t) continue;
    const r = krea2ExpandTitle(core, String((s && s.title) || "").trim(), t);
    if (r.hit) {
      core = r.text.trim();
      seen.add(norm(core));
      continue;
    }
    if (seen.has(norm(t))) continue;
    seen.add(norm(t));
    blocks.push(t);
  }
  return blocks.length ? core + "\n\n" + blocks.join("\n\n") : core;
}

function krea2RefPaths(node) {
  const images = [];
  for (const it of inputValuesFor(node, 1)) {
    const v = it && it.value;
    if (v && v.kind === "image" && v.path) images.push(v.path);
  }
  let refs = null;
  try {
    refs = resolveRefs(krea2PromptText(node), node, 1);
  } catch {
    refs = null;
  }
  let list = images;
  try {
    list = runImagePaths(node, 1, refs, images);
  } catch {
    list = images;
  }
  const seen = new Set();
  const out = [];
  for (const p of list || []) {
    const s = String(p || "").trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
    if (out.length >= KREA2_MAX_REFS) break;
  }
  return out;
}

function krea2MaskActive(node) {
  return !!(node && node.maskOn && String(node.maskPath || "").trim());
}

function krea2MatteActive(node) {
  return !!(node && node.bgRmOn) && !krea2MaskActive(node);
}

function krea2MatteSuffix1(node) {
  if (!krea2MatteActive(node)) return "";
  return (
    KREA2_MATTE_HEAD +
    "\n" +
    I18n.t(
      "【透明背景 · 双通道差分抠图｜第 1 通道（基准）：纯黑背景】请把画面中除主体以外的全部背景区域绘制成完全均匀的纯黑 #000000：无渐变、无纹理、无阴影、无暗角。主体保持完整清晰，边缘锐利干净。",
    ) +
    "\n" +
    KREA2_MATTE_TAIL
  );
}

function krea2MatteSuffix2(node) {
  if (!krea2MatteActive(node)) return "";
  return (
    KREA2_MATTE_HEAD +
    "\n" +
    I18n.t(
      "【透明背景 · 双通道差分抠图｜第 2 通道：纯白背景】请把参考图的背景整体替换为完全均匀的纯白 #FFFFFF：无渐变、无纹理、无投影。除背景颜色外，主体位置、大小、姿态、轮廓、颜色、光照与构图必须与参考图完全一致。",
    ) +
    "\n" +
    KREA2_MATTE_TAIL
  );
}

function krea2MaskSuffix(node) {
  if (!krea2MaskActive(node)) return "";
  return (
    KREA2_MASK_HEAD +
    "\n" +
    I18n.t(
      "【蒙版局部重绘 · 只编辑蒙版透明区域】只修改蒙版透明区域内的内容，其余区域保持与原图完全一致。",
    ) +
    "\n" +
    KREA2_MASK_TAIL
  );
}

function krea2ImageSize(path) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth || 0, h: img.naturalHeight || 0 });
    img.onerror = () => resolve({ w: 0, h: 0 });
    img.src = fileUrlWithBust(path, String(Date.now()));
  });
}

function krea2Status(node, msg) {
  node.krea2Status = msg;
}

async function krea2RestickMask(node, outPath, basePath) {
  const maskPath = String(node.maskPath || "").trim();
  if (!maskPath || !basePath || !outPath) return outPath;
  try {
    if (typeof readImageRGBA !== "function") return outPath;
    const base = await readImageRGBA(basePath);
    const gen = await readImageRGBA(outPath);
    const mask = await readImageRGBA(maskPath);
    const w = gen.w;
    const h = gen.h;
    if (!w || !h || base.w !== w || base.h !== h || mask.w !== w || mask.h !== h) return outPath;
    const plane = maskAlphaPlaneOf(mask.id, w, h);
    const editable = new Uint8Array(w * h);
    for (let i = 0; i < editable.length; i++) editable[i] = plane[i] < 128 ? 255 : 0;
    const eroded = boxExtremum(editable, w, h, 2, true);
    const feathered = boxBlurPlane(eroded, w, h);
    for (let i = 0, p = 0; i < feathered.length; i++, p += 4) {
      const a = feathered[i] / 255;
      for (let c = 0; c < 3; c++)
        gen.id.data[p + c] = Math.round(gen.id.data[p + c] * a + base.id.data[p + c] * (1 - a));
      gen.id.data[p + 3] = 255;
    }
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d").putImageData(gen.id, 0, 0);
    const b64 = canvas.toDataURL("image/png").split(",")[1];
    const res = await window.api.assetWriteBase64(
      (S.wf && S.wf.id) || "",
      "krea2_restick_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      b64,
      "png",
    );
    if (!res || !res.ok || !res.path) return outPath;
    return res.path;
  } catch {
    return outPath;
  }
}

function krea2RunOnce(node, params) {
  if (window.MTNodeCompute && window.MTNodeCompute.resolveTargetFor(node, "krea2-local")) {
    return window.MTNodeCompute.runNodeWithCloud("krea2-local", node, params, (ev) => {
      if (ev) {
        const ui = typeof ensureBackendUiState === "function" ? ensureBackendUiState(node) : null;
        if (ui && Number.isFinite(Number(ev.pct))) ui.genPct = Number(ev.pct);
        const msg = (ev.message || ev.stage || I18n.t("云端出图中…")) + (ev.pct ? ` (${ev.pct}%)` : "");
        if (ui) ui.genMsg = msg;
        krea2Status(node, msg);
      }
    });
  }
  return window.api.krea2Generate(params);
}

async function playKrea2Node(node, quiet) {
  const useCloud = !!(
    window.MTNodeCompute && window.MTNodeCompute.resolveTargetFor(node, "krea2-local")
  );
  if (!useCloud && (!window.api || !window.api.krea2Generate)) {
    toast(I18n.t("Krea 2 插件未就绪：请在顶栏「插件」里安装并启用"), "err");
    return;
  }
  if (node.running && !node._prestart) return;
  if (typeof mediaRunStopped === "function" && mediaRunStopped(node)) {
    if (typeof mediaGenMarkDropped === "function") mediaGenMarkDropped(node, false);
    return;
  }
  krea2Normalize(node);
  const forceFresh = !!node._forceFreshRun;
  node._forceFreshRun = false;

  if (!useCloud) {
    try {
      const lk = typeof fetchMediaGenLock === "function" ? await fetchMediaGenLock() : null;
      if (lk && lk.nodeId && lk.nodeId !== node.id) {
        node.error = mediaGenLockBusyMsg(lk);
        node._busyErrAt = Date.now();
        krea2Status(node, node.error);
        if (!quiet) toast(node.error, "warn");
        renderCanvas();
        return;
      }
    } catch {}
  }

  /* ───── 自定义 ComfyUI 工作流分支 ───── */
  if (typeof isCustomComfyNode === "function" && isCustomComfyNode(node) && typeof collectComfyCustomRunPayload === "function") {
    const ui0 = typeof ensureBackendUiState === "function" ? ensureBackendUiState(node) : null;
    if (ui0) {
      ui0.ok = null;
      ui0.genPct = 2;
      ui0.genMsg = useCloud ? I18n.t("正在匹配云端算力…") : I18n.t("启动后端并执行自定义工作流…");
    }
    node.running = true;
    node.error = null;
    if (typeof beginNodeRun === "function") beginNodeRun(node);
    node.genPaths = [];
    krea2Status(node, ui0 ? ui0.genMsg : I18n.t("执行自定义工作流…"));
    if (!useCloud && typeof startMediaBackendRunWatcher === "function") startMediaBackendRunWatcher(node);
    renderCanvas();
    const t0Custom = Date.now();
    let customOk = false;
    try {
      const wfPayload = collectComfyCustomRunPayload(node);
      const r = await krea2RunOnce(
        node,
        Object.assign(
          {
            nodeId: node.id,
            canvasWorkflowId: (typeof S !== "undefined" && S.wf && S.wf.id) || "",
            forceFresh,
          },
          wfPayload,
        ),
      );
      if (node._aborted || (r && (r.error === "cancelled" || r.cancelled))) {
        node.error = null;
        krea2Status(node, I18n.t("已取消"));
        return;
      }
      if (!r || !r.ok) {
        const code = String((r && r.error) || "generate_failed");
        node.error = krea2ErrorText(code, r && (r.message || r.detail));
        krea2Status(node, node.error);
        if (typeof looksLikeBackendConnError === "function" && looksLikeBackendConnError(code)) {
          markMediaBackendDown(node, r);
        }
        if (!quiet) toast(node.error, "err");
        return;
      }
      const outPath = String(r.path || "");
      const outs = Array.isArray(r.outputs) && r.outputs.length
        ? r.outputs
        : outPath
          ? [{ key: "out_0", kind: "image", path: outPath }]
          : [];
      node.wfOutputResults = outs;
      if (outPath) node.genPaths.push(outPath);
      const outKind = (outs[0] && outs[0].kind) || "image";
      node.output = outPath ? { kind: outKind, path: outPath, text: outPath } : null;
      node.ranAt = Date.now();
      customOk = !!outPath;
      krea2Status(node, I18n.t("完成 · ") + ((Date.now() - t0Custom) / 1000).toFixed(1) + "s");
      if (ui0) {
        ui0.genPct = 100;
        ui0.genMsg = I18n.t("完成");
      }
      if (!quiet && outPath) toast(I18n.t("工作流已生成：") + outPath, "ok");
    } catch (e) {
      node.error = (e && e.message) || String(e);
      krea2Status(node, node.error);
      if (!quiet) toast(node.error, "err");
    } finally {
      const wasStopped = typeof mediaRunStopped === "function" && mediaRunStopped(node);
      node.running = false;
      node._aborted = false;
      node._prestart = false;
      if (typeof clearPendingRun === "function") clearPendingRun(node.id);
      if (typeof stopMediaBackendRunWatcher === "function") stopMediaBackendRunWatcher(node.id);
      if (typeof refreshMediaNodeUi === "function") refreshMediaNodeUi(node, { soft: true });
      if (typeof refreshNodeEl === "function") refreshNodeEl(node.id);
      renderCanvas();
      if (typeof updateRunQueuePanel === "function") updateRunQueuePanel();
      if (typeof scheduleSave === "function") scheduleSave();
      const ctrlOut = typeof comfyCustomOutputSpecs === "function" ? comfyCustomOutputSpecs(node).length : 1;
      if (!wasStopped && customOk && !node.error && typeof nodeHasOutputContent === "function" && nodeHasOutputContent(node))
        await fireControlOutgoing(node, ctrlOut, new Set([node.id]));
    }
    return;
  }

  const basePrompt = krea2PromptText(node).trim();
  if (!basePrompt) {
    node.error = I18n.t("提示词为空：请接入文本输入（端子 0）或在节点里填写提示词");
    krea2Status(node, node.error);
    if (!quiet) toast(node.error, "warn");
    renderCanvas();
    return;
  }

  const refs = krea2RefPaths(node);
  const maskOn = krea2MaskActive(node);
  const matteOn = krea2MatteActive(node);
  let width = Number(node.width) || KREA2_TIERS[krea2TierOf(node)][krea2RatioOf(node)][0];
  let height = Number(node.height) || KREA2_TIERS[krea2TierOf(node)][krea2RatioOf(node)][1];

  if (maskOn) {
    if (!refs.length) {
      node.error = I18n.t("蒙版重绘需要一张底图：请把要重绘的图接到端子 1（蒙版按它的原尺寸绘制）");
      krea2Status(node, node.error);
      if (!quiet) toast(node.error, "err");
      renderCanvas();
      return;
    }
    const size = await krea2ImageSize(refs[0]);
    if (size.w > 0 && size.h > 0) {
      width = Math.max(256, Math.min(2048, Math.round(size.w / 16) * 16));
      height = Math.max(256, Math.min(2048, Math.round(size.h / 16) * 16));
      node.width = width;
      node.height = height;
    }
  }

  const nRolls = Math.max(1, Math.min(10, Math.round(Number(node.rolls) || 1)));
  const ui0 = typeof ensureBackendUiState === "function" ? ensureBackendUiState(node) : null;
  if (ui0) {
    ui0.ok = null;
    ui0.genPct = 2;
    ui0.genMsg = useCloud ? I18n.t("匹配云端算力与 LoRA…") : I18n.t("启动后端并生成…");
  }
  node.running = true;
  node.error = null;
  if (typeof beginNodeRun === "function") beginNodeRun(node);
  node.genRollDone = 0;
  node.genPaths = [];
  krea2Status(node, ui0 ? ui0.genMsg : I18n.t("启动后端并生成…"));
  if (!useCloud && typeof startMediaBackendRunWatcher === "function") startMediaBackendRunWatcher(node);
  renderCanvas();

  const t0 = Date.now();
  let okCount = 0;
  let lastPath = "";
  const warnings = [];
  const baseName = "krea2_" + node.id.slice(-6);

  const call = async (prompt, pRefs, seed, withMask) => {
    const r = await krea2RunOnce(node, {
      nodeId: node.id,
      canvasWorkflowId: (S.wf && S.wf.id) || "",
      forceFresh: forceFresh || nRolls > 1,
      prompt,
      negative: String(node.negative || ""),
      width,
      height,
      steps: Number(node.steps) || 8,
      cfg: Number(node.cfg) != null ? Number(node.cfg) : 1.0,
      seed,
      precision: node.precision || "turbo_int8",
      workflowMode: node.workflowMode || "turbo",
      hiresScale: Number(node.hiresScale) || 1.5,
      hiresDenoise: Number(node.hiresDenoise) || 0.42,
      hiresSteps: Number(node.hiresSteps) || 6,
      styleRefStrength: Number(node.styleRefStrength) || 1.0,
      promptEnhance: !!node.promptEnhance,
      loras: (node.loras || []).map((l) => ({
        name: l.name,
        strength: l.strength,
        enabled: l.enabled !== false,
        autoTrigger: l.autoTrigger !== false,
        triggerWords: l.triggerWords || "",
      })),
      refs: pRefs,
      maskPath: withMask ? String(node.maskPath || "") : "",
    });
    return r || { ok: false, error: "generate_failed" };
  };

  try {
    for (let roll = 1; roll <= nRolls; roll++) {
      if (typeof mediaRunStopped === "function" && mediaRunStopped(node)) break;
      const seed =
        typeof nextMediaGenSeed === "function"
          ? nextMediaGenSeed(node)
          : Math.floor(Math.random() * 1e9);
      node.genRollDone = roll - 1;
      {
        const ui = typeof ensureBackendUiState === "function" ? ensureBackendUiState(node) : null;
        if (ui) {
          ui.genPct = 8;
          ui.genMsg =
            (typeof mediaGenRollProgressTag === "function" ? mediaGenRollProgressTag(node) : "") +
            I18n.t("生成中…");
        }
        krea2Status(node, ui ? ui.genMsg : I18n.t("生成中…"));
      }
      renderCanvas();

      const prompt1 = basePrompt + (matteOn ? krea2MatteSuffix1(node) : "") + (maskOn ? krea2MaskSuffix(node) : "");
      const r1 = await call(prompt1, refs, seed, maskOn);
      if (node._aborted || (r1 && (r1.error === "cancelled" || r1.cancelled))) {
        node.error = null;
        krea2Status(node, I18n.t("已取消"));
        return;
      }
      if (!r1 || !r1.ok) {
        const code = String((r1 && r1.error) || "generate_failed");
        node.error = krea2ErrorText(code, r1 && (r1.message || r1.detail));
        krea2Status(node, node.error);
        if (typeof looksLikeBackendConnError === "function" && looksLikeBackendConnError(code))
          markMediaBackendDown(node, r1);
        if (!quiet) toast(node.error, "err");
        return;
      }
      let outPath = String(r1.path || "");
      if (Number(r1.seconds) > 0) {
        const ui = typeof ensureBackendUiState === "function" ? ensureBackendUiState(node) : null;
        if (ui) {
          ui.info = ui.info || {};
          ui.info.lastSeconds = Number(r1.seconds);
        }
      }
      if (!outPath) {
        node.error = I18n.t("后端没有回传图像路径");
        krea2Status(node, node.error);
        if (!quiet) toast(node.error, "err");
        return;
      }

      if (maskOn) outPath = await krea2RestickMask(node, outPath, refs[0]);

      if (matteOn) {
        try {
          const r2 = await call(basePrompt + krea2MatteSuffix2(node), [outPath], seed, false);
          if (!r2 || !r2.ok) throw new Error(String((r2 && (r2.message || r2.error)) || "second_pass_failed"));
          const white = String(r2.path || "");
          if (!white) throw new Error("second_pass_no_path");
          const alphaName = baseName + "_" + roll + "_alpha_" + Date.now().toString(36);
          const alphaPath = await differenceMatteAssetPath(node, white, outPath, alphaName);
          if (typeof rememberMattePair === "function") rememberMattePair(node, white, outPath, alphaPath);
          node.genPaths.push(white);
          outPath = alphaPath;
        } catch (e) {
          warnings.push(I18n.t("透明背景抠图未完成，已交付黑底基准图：") + ((e && e.message) || String(e)));
        }
      }

      okCount++;
      lastPath = outPath;
      node.genPaths.push(outPath);
      node.output = { kind: "image", path: outPath };
      node.ranAt = Date.now();
      node.genRollDone = roll;
      if (Array.isArray(r1.warnings)) for (const w of r1.warnings) if (w) warnings.push(String(w));
    }

    if (node._aborted) {
      node.error = null;
      krea2Status(node, I18n.t("已取消"));
      return;
    }
    if (!okCount) return;
    let done =
      typeof mediaGenDoneMsg === "function"
        ? mediaGenDoneMsg(Date.now() - t0)
        : (Date.now() - t0) / 1000 + "s";
    if (matteOn) done += " · " + I18n.t("透明背景（双通道差分）");
    if (warnings.length) done += " · " + warnings[0];
    krea2Status(node, done);
    const ui = typeof ensureBackendUiState === "function" ? ensureBackendUiState(node) : null;
    if (ui) {
      ui.genPct = 100;
      ui.genMsg = done;
    }
    if (!quiet) {
      toast(
        nRolls > 1
          ? I18n.t("图像已生成：") + okCount + "/" + nRolls + I18n.t(" 次")
          : I18n.t("图像已生成：") + lastPath,
        "ok",
      );
      if (warnings.length) toast(warnings.join(" / "), "warn");
    }
  } catch (e) {
    if (node._aborted) {
      node.error = null;
      krea2Status(node, I18n.t("已取消"));
    } else {
      node.error = (e && e.message) || String(e);
      krea2Status(node, node.error);
      if (!quiet) toast(node.error, "err");
    }
  } finally {
    const wasStopped = typeof mediaRunStopped === "function" && mediaRunStopped(node);
    node.running = false;
    node._aborted = false;
    node._prestart = false;
    if (typeof clearPendingRun === "function") clearPendingRun(node.id);
    if (typeof stopMediaBackendRunWatcher === "function") stopMediaBackendRunWatcher(node.id);
    if (typeof refreshMediaNodeUi === "function") refreshMediaNodeUi(node, { soft: true });
    if (typeof refreshNodeEl === "function") refreshNodeEl(node.id);
    renderCanvas();
    if (typeof updateRunQueuePanel === "function") updateRunQueuePanel();
    if (typeof scheduleSave === "function") scheduleSave();
    if (!wasStopped && okCount > 0 && !node.error && typeof nodeHasOutputContent === "function" && nodeHasOutputContent(node))
      await fireControlOutgoing(node, 1, new Set([node.id]));
  }
}

function krea2ErrorText(code, detail) {
  const d = detail ? "：" + String(detail).slice(0, 200) : "";
  switch (String(code || "")) {
    case "not_installed":
      return I18n.t("Krea 2 未安装或所选精度权重缺失：请在「插件 · Krea 2」里安装后再试");
    case "missing_lora":
      return I18n.t("缺少所选 LoRA") + d;
    case "no_venv":
      return I18n.t("后端依赖未装好（缺 Python 环境）：请在插件控制台重跑安装");
    case "no_cuda":
      return I18n.t("本机没有可用的 NVIDIA 显卡：Krea 2 本机推理需要一张 N 卡");
    case "low_disk":
      return I18n.t("磁盘空间不足：请换一个剩余空间够的安装目录");
    case "backend_start_failed":
      return I18n.t("后端启动失败：请打开插件控制台日志查看具体原因");
    case "backend_unreachable":
      return I18n.t("连不上本地 ComfyUI（127.0.0.1:8195）：请在插件里关闭后重新开启");
    case "backend_start_timeout":
      return I18n.t("后端启动超时（首次加载权重较慢）：请稍后重试 ▶");
    case "generate_timeout":
      return I18n.t("生成超时：步数过大或显存频繁换入换出，请降低步数后重试");
    case "busy_media":
      return I18n.t("已有音视频生成任务进行中（全局仅 1 个，禁止并行），请等待完成后再试");
    case "busy":
      return I18n.t("后端正忙（同时只跑一张图），请等待当前任务结束");
    case "cancelled":
      return I18n.t("已取消");
    case "empty_prompt":
      return I18n.t("提示词为空：请接入文本输入或在节点里填写提示词");
    case "generate_failed":
      return I18n.t("图像生成失败" + d);
    default:
      return String(code || "krea2_error") + d;
  }
}

/* ═══════════ ⚙ 设置窗 & LoRA 挑选/组合面板 ═══════════ */

function krea2ParamSummary(node) {
  if (typeof isCustomComfyNode === "function" && isCustomComfyNode(node)) {
    return (
      I18n.t("自建工作流") +
      " · " +
      ((node.wfMeta && node.wfMeta.title) || node.workflowId || I18n.t("（未选择）"))
    );
  }
  krea2Normalize(node);
  const bits = [
    krea2WorkflowModeLabel(node.workflowMode),
    `${node.width}×${node.height}`,
    `${Number(node.steps) || 8} ${I18n.t("步")}`,
    krea2PrecisionLabel(node.precision),
  ];
  const activeLoras = (node.loras || []).filter((l) => l && l.enabled);
  if (activeLoras.length) bits.push(`LoRA×${activeLoras.length}`);
  if (krea2MaskActive(node)) bits.push(I18n.t("蒙版重绘"));
  if (node.bgRmOn) bits.push(I18n.t("透明背景"));
  if (Number(node.rolls) > 1) bits.push(I18n.t("抽卡 ") + String(node.rolls));
  return bits.join(" · ");
}

function appendKrea2SummaryBody(node, body) {
  if (typeof appendNodeSettingsSummary !== "function") return;
  if (typeof isCustomComfyNode === "function" && isCustomComfyNode(node)) {
    const nIn = typeof comfyCustomPortParams === "function" ? comfyCustomPortParams(node).length : 0;
    const nOut = typeof comfyCustomOutputSpecs === "function" ? comfyCustomOutputSpecs(node).length : 1;
    appendNodeSettingsSummary(node, body, {
      slots: [
        { label: I18n.t("工作流"), value: (node.wfMeta && node.wfMeta.title) || String(node.workflowId || "") },
        { label: I18n.t("输入/输出"), value: nIn + " / " + nOut },
      ],
      cls: "mg-sum",
    });
    return;
  }
  krea2Normalize(node);
  appendNodeSettingsSummary(node, body, {
    slots: [
      { id: "mgbucket-" + node.id, label: I18n.t("模式"), value: krea2WorkflowModeLabel(node.workflowMode) },
      { label: I18n.t("尺寸"), value: `${node.width}×${node.height}` },
      { label: I18n.t("精度"), value: krea2PrecisionLabel(node.precision) },
      { label: I18n.t("步数"), value: String(Number(node.steps) || 8) },
      { id: "mgrolls-" + node.id, label: I18n.t("抽卡"), value: String(Number(node.rolls) || 1) },
    ],
    cls: "mg-sum",
  });
  const activeLoras = (node.loras || []).filter((l) => l && l.enabled);
  const loraTxt = activeLoras.length
    ? activeLoras.map((l) => `${l.name.replace(/\.safetensors$/i, "").slice(0, 18)}(${Number(l.strength).toFixed(2)})`).join(" + ")
    : I18n.t("无");
  appendNodeSettingsSummary(node, body, {
    slots: [
      { label: "LoRA", value: loraTxt },
      { label: I18n.t("蒙版"), value: krea2MaskActive(node) ? "on" : "off" },
      { label: I18n.t("参考图"), value: String(krea2RefPaths(node).length) },
    ],
    cls: "mg-sum",
  });
}

function krea2MattePanel(ctx, node) {
  ctx.section(I18n.t("透明背景（双通道差分）"));
  nsCheck(
    ctx,
    I18n.t("开启透明背景"),
    !!node.bgRmOn,
    (v) => { node.bgRmOn = !!v; },
    null,
  );
  ctx.hint(
    I18n.t("开启后每张图跑两遍（纯黑基准 → 纯白替换），差分提取 Alpha 通道；抽卡 N 次出 2N 张图。"),
  );
  nsNumber(
    ctx,
    I18n.t("抠图噪点地板"),
    Number(node.bgRmTol),
    { min: 0, max: 128, step: 1, fallback: 10 },
    (v) => { node.bgRmTol = Math.max(0, Math.min(128, Math.round(v))); },
  );
  nsNumber(
    ctx,
    I18n.t("边缘羽化"),
    Number(node.bgRmSoft),
    { min: 0, max: 128, step: 1, fallback: 32 },
    (v) => { node.bgRmSoft = Math.max(0, Math.min(128, Math.round(v))); },
  );
  nsCheck(
    ctx,
    I18n.t("自动对齐两通道"),
    node.bgRmAlign !== false,
    (v) => { node.bgRmAlign = !!v; },
    null,
  );
}

function appendKrea2LoraAndPresetBuilder(ctx, node) {
  let catalogItems = [];
  let presets = KREA2_FALLBACK_PRESETS;
  let cloudLorasSet = null;

  /* ── 风格预设区 ── */
  ctx.section(I18n.t("一键风格预设（工作流 + LoRA 组合）"));
  const presetBox = document.createElement("div");
  presetBox.style.cssText = "display:flex;flex-direction:column;gap:6px;margin-bottom:8px;";
  const presetRow = document.createElement("div");
  presetRow.style.cssText = "display:flex;gap:6px;align-items:center;";
  const presetSel = document.createElement("select");
  presetSel.style.cssText = "flex:1;min-width:0;";
  const presetHint = document.createElement("div");
  presetHint.className = "n-hint";
  presetHint.style.cssText = "font-size:11px;opacity:.85;";
  const btnApplyPreset = document.createElement("button");
  btnApplyPreset.type = "button";
  btnApplyPreset.className = "btn";
  btnApplyPreset.textContent = I18n.t("套用预设");
  const btnDlMissingPreset = document.createElement("button");
  btnDlMissingPreset.type = "button";
  btnDlMissingPreset.className = "btn";
  btnDlMissingPreset.hidden = true;
  btnDlMissingPreset.textContent = I18n.t("下载预设缺失 LoRA");

  function syncPresetOptions() {
    presetSel.innerHTML = "";
    const emptyOpt = document.createElement("option");
    emptyOpt.value = "";
    emptyOpt.textContent = I18n.t("— 选择社区 / 官方高质量预设 —");
    presetSel.appendChild(emptyOpt);
    for (const p of presets) {
      const opt = document.createElement("option");
      opt.value = p.id;
      opt.textContent = p.label;
      if (node.stylePreset === p.id) opt.selected = true;
      presetSel.appendChild(opt);
    }
    updatePresetHint();
  }

  function missingLorasForPreset(p) {
    if (!p || !Array.isArray(p.loras) || !catalogItems.length) return [];
    const installed = new Set(catalogItems.filter((x) => x.installed).map((x) => x.filename.toLowerCase()));
    return p.loras.map((l) => l.name).filter((fn) => !installed.has(String(fn).toLowerCase()));
  }

  function updatePresetHint() {
    const p = presets.find((x) => x.id === presetSel.value);
    if (!p) {
      presetHint.textContent = I18n.t("套用预设会自动设置工作流模式、二阶段 Hires 与配套 LoRA 堆叠。");
      btnDlMissingPreset.hidden = true;
      return;
    }
    const missing = missingLorasForPreset(p);
    presetHint.textContent = p.desc + (missing.length ? `（本地缺 ${missing.length} 个 LoRA：${missing.join(", ")}）` : "");
    btnDlMissingPreset.hidden = !missing.length || !!node.useCloudCompute;
  }

  presetSel.addEventListener("change", updatePresetHint);
  btnApplyPreset.addEventListener("click", () => {
    const p = presets.find((x) => x.id === presetSel.value);
    if (!p) return;
    node.stylePreset = p.id;
    node.workflowMode = p.workflowMode || "hires";
    node.precision = p.precision || "turbo_int8";
    node.hiresScale = p.hiresScale || 1.5;
    node.hiresDenoise = p.hiresDenoise || 0.42;
    node.hiresSteps = p.hiresSteps || 6;
    node.steps = p.steps || 8;
    node.cfg = p.cfg != null ? p.cfg : 1.0;
    node.promptEnhance = !!p.promptEnhance;
    node.loras = (p.loras || []).map((l) => {
      const hit = catalogItems.find((x) => x.filename.toLowerCase() === String(l.name).toLowerCase());
      return {
        name: l.name,
        strength: l.strength != null ? l.strength : 0.85,
        enabled: true,
        autoTrigger: l.autoTrigger !== false,
        triggerWords: (hit && hit.triggerWords) || "",
      };
    });
    ctx.commit({ history: true, rerender: true, rebuild: true });
    if (typeof refreshNodeEl === "function") refreshNodeEl(node.id);
    toast(I18n.t("已套用风格预设：") + p.label, "ok");
  });

  btnDlMissingPreset.addEventListener("click", async () => {
    const p = presets.find((x) => x.id === presetSel.value);
    const missing = missingLorasForPreset(p);
    if (!missing.length || !window.api || !window.api.krea2DownloadLora) return;
    btnDlMissingPreset.disabled = true;
    btnDlMissingPreset.textContent = I18n.t("正在下载…");
    let failed = 0;
    for (const fn of missing) {
      const r = await window.api.krea2DownloadLora({ filename: fn }).catch(() => null);
      if (!r || !r.ok) failed++;
    }
    btnDlMissingPreset.disabled = false;
    btnDlMissingPreset.textContent = I18n.t("下载预设缺失 LoRA");
    await reloadLoraCatalog();
    if (failed) toast(I18n.t("部分 LoRA 下载失败，请在控制台「LoRA 库」查看详情"), "warn");
    else toast(I18n.t("预设所需 LoRA 已全部下载完成"), "ok");
  });

  presetRow.appendChild(presetSel);
  presetRow.appendChild(btnApplyPreset);
  presetRow.appendChild(btnDlMissingPreset);
  presetBox.appendChild(presetRow);
  presetBox.appendChild(presetHint);
  ctx.append(presetBox);

  /* ── 多 LoRA 堆叠器 ── */
  ctx.section(I18n.t("LoRA 组合堆叠（最多 8 个 · 自动注入触发词）"));
  const loraHost = document.createElement("div");
  loraHost.style.cssText = "display:flex;flex-direction:column;gap:8px;";
  const loraBar = document.createElement("div");
  loraBar.style.cssText = "display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:4px;";

  const btnAddLora = document.createElement("button");
  btnAddLora.type = "button";
  btnAddLora.className = "btn";
  btnAddLora.textContent = I18n.t("+ 添加 LoRA");

  const btnOpenLib = document.createElement("button");
  btnOpenLib.type = "button";
  btnOpenLib.className = "btn";
  btnOpenLib.textContent = I18n.t("打开 LoRA 管理库");
  btnOpenLib.onclick = () => {
    if (window.api && window.api.krea2Open) window.api.krea2Open({ tab: "loras" });
  };

  const cloudInfo = document.createElement("span");
  cloudInfo.style.cssText = "font-size:11px;opacity:.8;";

  function renderLoraRows() {
    loraHost.innerHTML = "";
    const list = Array.isArray(node.loras) ? node.loras : [];
    btnAddLora.disabled = list.length >= KREA2_MAX_LORAS;

    if (!list.length) {
      const empty = document.createElement("div");
      empty.className = "n-hint";
      empty.textContent = I18n.t("未挂载 LoRA。点击「+ 添加 LoRA」或上方「套用预设」搭配风格与光影。");
      loraHost.appendChild(empty);
    }

    list.forEach((slot, idx) => {
      const row = document.createElement("div");
      row.style.cssText = "display:flex;flex-direction:column;gap:4px;padding:6px 8px;border:1px solid rgba(128,140,160,.28);border-radius:6px;";

      const top = document.createElement("div");
      top.style.cssText = "display:flex;gap:6px;align-items:center;";

      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.checked = slot.enabled !== false;
      chk.title = I18n.t("启用 / 停用该 LoRA");
      chk.onchange = () => {
        slot.enabled = chk.checked;
        ctx.commit();
        if (typeof refreshNodeEl === "function") refreshNodeEl(node.id);
      };

      const sel = document.createElement("select");
      sel.style.cssText = "flex:1;min-width:0;";

      const installedItems = catalogItems.filter((x) => x.installed);
      const otherItems = catalogItems.filter((x) => !x.installed);
      const addGroup = (label, arr) => {
        if (!arr.length) return;
        const grp = document.createElement("optgroup");
        grp.label = label;
        for (const it of arr) {
          const o = document.createElement("option");
          o.value = it.filename;
          const cloudTag = cloudLorasSet && cloudLorasSet.has(it.filename.toLowerCase()) ? " [云]" : "";
          o.textContent = `${it.name}${it.installed ? "" : " (未下载)"}${cloudTag}`;
          if (slot.name.toLowerCase() === it.filename.toLowerCase()) o.selected = true;
          grp.appendChild(o);
        }
        sel.appendChild(grp);
      };
      addGroup(I18n.t("已安装 LoRA"), installedItems);
      addGroup(I18n.t("精选 LoRA 目录（可一键下载）"), otherItems);

      if (slot.name && !catalogItems.some((x) => x.filename.toLowerCase() === slot.name.toLowerCase())) {
        const customOpt = document.createElement("option");
        customOpt.value = slot.name;
        customOpt.textContent = slot.name + " (当前配置)";
        customOpt.selected = true;
        sel.insertBefore(customOpt, sel.firstChild);
      }

      const btnDel = document.createElement("button");
      btnDel.type = "button";
      btnDel.className = "btn";
      btnDel.textContent = "✕";
      btnDel.title = I18n.t("移除");
      btnDel.onclick = () => {
        node.loras.splice(idx, 1);
        ctx.commit();
        if (typeof refreshNodeEl === "function") refreshNodeEl(node.id);
        renderLoraRows();
      };

      top.appendChild(chk);
      top.appendChild(sel);

      const curMeta = catalogItems.find((x) => x.filename.toLowerCase() === String(slot.name).toLowerCase()) || null;
      const isInstalledHere = !!(curMeta && curMeta.installed);
      if (!isInstalledHere && slot.name && !node.useCloudCompute && window.api && window.api.krea2DownloadLora) {
        const dlBtn = document.createElement("button");
        dlBtn.type = "button";
        dlBtn.className = "btn";
        dlBtn.textContent = curMeta && curMeta.downloading ? `${curMeta.downloadPct || 0}%` : I18n.t("下载");
        dlBtn.disabled = !!(curMeta && curMeta.downloading);
        dlBtn.onclick = async () => {
          dlBtn.disabled = true;
          dlBtn.textContent = "…";
          const res = await window.api.krea2DownloadLora({ filename: slot.name }).catch(() => null);
          if (!res || !res.ok) toast((res && res.message) || I18n.t("下载失败"), "err");
          else toast(I18n.t("LoRA 已下载：") + slot.name, "ok");
          await reloadLoraCatalog();
        };
        top.appendChild(dlBtn);
      }
      top.appendChild(btnDel);

      const bottom = document.createElement("div");
      bottom.style.cssText = "display:flex;gap:8px;align-items:center;font-size:11px;";
      const rng = document.createElement("input");
      rng.type = "range";
      rng.min = "0";
      rng.max = "2";
      rng.step = "0.05";
      rng.value = String(slot.strength != null ? slot.strength : 0.85);
      rng.style.cssText = "flex:1;";
      const valSpan = document.createElement("span");
      valSpan.style.cssText = "min-width:34px;text-align:right;font-family:monospace;";
      valSpan.textContent = Number(rng.value).toFixed(2);
      rng.oninput = () => {
        valSpan.textContent = Number(rng.value).toFixed(2);
        slot.strength = Number(rng.value);
      };
      rng.onchange = () => {
        slot.strength = Number(rng.value);
        ctx.commit();
        if (typeof refreshNodeEl === "function") refreshNodeEl(node.id);
      };

      const twLabel = document.createElement("label");
      twLabel.style.cssText = "display:inline-flex;align-items:center;gap:4px;cursor:pointer;";
      const twChk = document.createElement("input");
      twChk.type = "checkbox";
      twChk.checked = slot.autoTrigger !== false;
      twChk.onchange = () => {
        slot.autoTrigger = twChk.checked;
        ctx.commit();
      };
      const twText = slot.triggerWords || (curMeta && curMeta.triggerWords) || "";
      twLabel.title = twText ? `${I18n.t("自动注入触发词：")}${twText}` : I18n.t("该 LoRA 无固定触发词");
      twLabel.appendChild(twChk);
      twLabel.appendChild(document.createTextNode(twText ? I18n.t("自动触发词") : I18n.t("触发词(无)")));

      sel.onchange = () => {
        slot.name = sel.value;
        const m = catalogItems.find((x) => x.filename.toLowerCase() === sel.value.toLowerCase());
        if (m) {
          slot.strength = m.defaultStrength != null ? m.defaultStrength : 0.85;
          slot.triggerWords = m.triggerWords || "";
        }
        ctx.commit();
        if (typeof refreshNodeEl === "function") refreshNodeEl(node.id);
        renderLoraRows();
      };

      bottom.appendChild(document.createTextNode(I18n.t("强度")));
      bottom.appendChild(rng);
      bottom.appendChild(valSpan);
      bottom.appendChild(twLabel);

      row.appendChild(top);
      row.appendChild(bottom);
      loraHost.appendChild(row);
    });
  }

  btnAddLora.onclick = () => {
    if (!Array.isArray(node.loras)) node.loras = [];
    if (node.loras.length >= KREA2_MAX_LORAS) return;
    const picked =
      catalogItems.find((x) => x.installed && !node.loras.some((l) => l.name.toLowerCase() === x.filename.toLowerCase())) ||
      catalogItems.find((x) => !node.loras.some((l) => l.name.toLowerCase() === x.filename.toLowerCase())) ||
      { filename: "luminous-anime-film-comfy.safetensors", defaultStrength: 0.85, triggerWords: "luminous anime film style" };
    node.loras.push({
      name: picked.filename,
      strength: picked.defaultStrength != null ? picked.defaultStrength : 0.85,
      enabled: true,
      autoTrigger: true,
      triggerWords: picked.triggerWords || "",
    });
    ctx.commit();
    if (typeof refreshNodeEl === "function") refreshNodeEl(node.id);
    renderLoraRows();
  };

  async function reloadLoraCatalog() {
    if (window.api && window.api.krea2ListLoras) {
      const r = await window.api.krea2ListLoras().catch(() => null);
      if (r && r.ok) {
        catalogItems = Array.isArray(r.items) ? r.items : [];
        if (Array.isArray(r.presets) && r.presets.length) presets = r.presets;
      }
    }
    if (node.useCloudCompute && window.api && window.api.computeGetMarket) {
      const m = await window.api.computeGetMarket({ modelId: "krea2-local" }).catch(() => null);
      if (m && m.ok && Array.isArray(m.providers)) {
        const s = new Set();
        for (const pv of m.providers) {
          const sv = (pv.services || []).find((x) => x.modelId === "krea2-local");
          const cap = (pv.capabilities || []).find((c) => c.modelId === "krea2-local");
          const loras = (sv && Array.isArray(sv.installedLoras) && sv.installedLoras) || (cap && cap.installedLoras) || [];
          for (const ln of loras) s.add(String(ln).toLowerCase());
        }
        cloudLorasSet = s;
        cloudInfo.textContent = s.size ? `云端在线 LoRA：${s.size} 个` : I18n.t("当前无在线 Krea2 算力节点");
      }
    } else {
      cloudLorasSet = null;
      cloudInfo.textContent = "";
    }
    syncPresetOptions();
    renderLoraRows();
  }

  ctx.append(loraHost);
  loraBar.appendChild(btnAddLora);
  loraBar.appendChild(btnOpenLib);
  loraBar.appendChild(cloudInfo);
  ctx.append(loraBar);

  syncPresetOptions();
  renderLoraRows();
  reloadLoraCatalog();
}

if (typeof registerNodeSettingsForm === "function") {
  registerNodeSettingsForm("krea2_gen", {
    gearTitle: () => I18n.t("工作流 / 风格预设 / LoRA 组合 / 画幅 / 精度 / 步数 / 种子"),
    summary: (node) => krea2ParamSummary(node),
    signature: (node) =>
      typeof comfyCustomSettingsSignature === "function"
        ? comfyCustomSettingsSignature(node)
        : typeof isCustomComfyNode === "function" && isCustomComfyNode(node)
          ? "custom:" + String(node.workflowId || "")
          : "builtin:" + String(node.workflowMode || "turbo") + ":" + String(node.resTier || "1mp"),
    build: (ctx) => {
      const node = ctx.node;
      krea2Normalize(node);
      if (typeof appendComfyWorkflowControls === "function") {
        const wfHost = document.createElement("div");
        ctx.append(wfHost);
        const addField = (label, el) => {
          const f = document.createElement("label");
          f.className = "n-field";
          f.appendChild(document.createTextNode(String(label)));
          f.appendChild(el);
          wfHost.appendChild(f);
        };
        appendComfyWorkflowControls(wfHost, node, addField);
      }
      if (typeof isCustomComfyNode === "function" && isCustomComfyNode(node)) {
        if (typeof appendComfyMappedParamSettings === "function") {
          appendComfyMappedParamSettings(ctx, node);
        }
        ctx.section(I18n.t("生成参数"));
        nsCheck(
          ctx,
          I18n.t("摇数（每次执行种子 +1）"),
          node.rerollSeed !== false,
          (v) => { node.rerollSeed = !!v; },
          null,
        );
        return;
      }

      appendKrea2LoraAndPresetBuilder(ctx, node);

      ctx.section(I18n.t("工作流与生成参数"));
      nsSelect(
        ctx,
        I18n.t("出图模式"),
        [
          ["turbo", "Turbo 快出（8 步极速）"],
          ["hires", "二阶段 Hires 高清精修（推荐高细节 CG）"],
          ["raw", "RAW 无蒸馏精绘（40 步 + 真实负面词 · 需 RAW 权重）"],
          ["style_ref", "风格 / 角色参考引导（连接参考图时自动启用）"],
        ],
        node.workflowMode,
        (v) => {
          node.workflowMode = v;
          if (v === "raw") {
            node.precision = "raw_int8";
            node.steps = 40;
            node.cfg = 3.8;
          } else {
            if (node.precision === "raw_int8") node.precision = "turbo_int8";
            if (node.steps === 40) node.steps = 8;
            if (node.cfg === 3.8) node.cfg = 1.0;
          }
          ctx.commit({ rebuild: true });
        },
      );
      nsSelect(
        ctx,
        I18n.t("底模精度"),
        [
          ["turbo_int8", "Turbo INT8（13.5GB · 默认 · 12G 显存起）"],
          ["turbo_fp8", "Turbo FP8 Scaled（13.1GB · 需在控制台补下）"],
          ["raw_int8", "RAW INT8（13.5GB · 40 步精绘 · 需在控制台补下）"],
          ["turbo_bf16", "Turbo BF16（26.3GB · 24G+ 显存）"],
        ],
        node.precision,
        (v) => { node.precision = v; },
      );
      nsSelect(
        ctx,
        I18n.t("画幅档"),
        [
          ["1mp", "1MP（约 1024² · 默认 · 稳妥高效）"],
          ["1.5k", "1.5K（约 1536² · 搭配二阶段 Hires 推荐）"],
        ],
        node.resTier,
        (v) => {
          const tier = KREA2_TIERS[v] ? v : KREA2_DEFAULT_TIER;
          node.resTier = tier;
          const wh = KREA2_TIERS[tier][krea2RatioOf(node)];
          node.width = wh[0];
          node.height = wh[1];
          ctx.commit({ rebuild: true });
        },
      );
      nsSelect(
        ctx,
        I18n.t("比例"),
        Object.keys(krea2RatiosOf(node)).map((r) => {
          const wh = KREA2_TIERS[node.resTier][r];
          return [r, `${r}（${wh[0]}×${wh[1]}）`];
        }),
        node.ratioBucket,
        (v) => {
          const ratio = KREA2_TIERS[node.resTier][v] ? v : "1:1";
          node.ratioBucket = ratio;
          node.width = KREA2_TIERS[node.resTier][ratio][0];
          node.height = KREA2_TIERS[node.resTier][ratio][1];
        },
      );

      if (node.workflowMode === "hires") {
        nsNumber(
          ctx,
          I18n.t("Hires 放大倍率"),
          Number(node.hiresScale) || 1.5,
          { min: 1.2, max: 2.0, step: 0.1, fallback: 1.5 },
          (v) => { node.hiresScale = Math.max(1.2, Math.min(2.0, Number(v) || 1.5)); },
        );
        nsNumber(
          ctx,
          I18n.t("二阶段重绘强度 (Denoise)"),
          Number(node.hiresDenoise) || 0.42,
          { min: 0.2, max: 0.75, step: 0.02, fallback: 0.42 },
          (v) => { node.hiresDenoise = Math.max(0.2, Math.min(0.75, Number(v) || 0.42)); },
        );
        nsNumber(
          ctx,
          I18n.t("二阶段精修步数"),
          Number(node.hiresSteps) || 6,
          { min: 2, max: 30, step: 1, fallback: 6 },
          (v) => { node.hiresSteps = Math.max(2, Math.min(30, Math.round(v || 6))); },
        );
      }
      if (node.workflowMode === "style_ref") {
        nsNumber(
          ctx,
          I18n.t("Style Reference 强度"),
          Number(node.styleRefStrength) || 1.0,
          { min: 0, max: 2, step: 0.05, fallback: 1.0 },
          (v) => { node.styleRefStrength = Math.max(0, Math.min(2, Number(v) || 1.0)); },
        );
      }

      nsNumber(
        ctx,
        I18n.t("采样步数"),
        Number(node.steps) || 8,
        { min: 1, max: 60, step: 1, fallback: 8 },
        (v) => { node.steps = Math.max(1, Math.min(60, Math.round(v || 8))); },
      );
      nsNumber(
        ctx,
        I18n.t("CFG"),
        node.cfg != null ? Number(node.cfg) : 1.0,
        { min: 0, max: 12, step: 0.1, fallback: 1.0 },
        (v) => { node.cfg = Math.max(0, Math.min(12, Number(v) || 0)); },
      );
      nsCheck(
        ctx,
        I18n.t("内置提示词扩写（Qwen3-VL TextGenerateV2）"),
        !!node.promptEnhance,
        (v) => { node.promptEnhance = !!v; },
        null,
      );
      nsNumber(
        ctx,
        I18n.t("种子"),
        node.seed != null ? node.seed : 42,
        { step: 1, fallback: 42, live: true },
        (v) => { node.seed = Math.floor(v); },
      );
      nsCheck(
        ctx,
        I18n.t("摇数（每次执行种子 +1）"),
        node.rerollSeed !== false,
        (v) => { node.rerollSeed = !!v; },
        null,
      );
      nsNumber(
        ctx,
        I18n.t("抽卡次数"),
        Number(node.rolls) || 1,
        { min: 1, max: 10, step: 1, fallback: 1 },
        (v) => { node.rolls = Math.max(1, Math.min(10, Math.round(v || 1))); },
      );

      ctx.section(I18n.t("提示词"));
      {
        const ta = document.createElement("textarea");
        ta.className = "mini-ta";
        ta.value = String(node.prompt || "");
        ta.placeholder = I18n.t("例如：cinematic anime CG, silver-haired girl leaning against rusty car, dramatic golden sunset rim light");
        ta.addEventListener("change", () => {
          node.prompt = ta.value;
          ctx.commit();
        });
        ctx.field(I18n.t("提示词（端子 0 接文本时以线为准）"), ta);
      }
      nsText(
        ctx,
        I18n.t("负面提示词（RAW 模式生效）"),
        String(node.negative || ""),
        { span: true, live: true, placeholder: I18n.t("Turbo 蒸馏档无需负面词；切到 RAW 模式时用于排除低质构图") },
        (v) => { node.negative = v; },
      );

      ctx.section(I18n.t("蒙版"));
      ctx.hint(I18n.t("蒙版在节点头部小按钮里画；只重绘透明区域，未涂抹区域像素原样回贴。"));
      krea2MattePanel(ctx, node);
    },
  });
}
