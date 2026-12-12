"use strict";
/* ============ MOSS Image（mossimage_gen）节点执行体与 LoRA 搭配面板 ============
 *
 * 端子约定（与 krea2_gen / qwenimage_gen / flux3klein_gen 同口径）：
 *   · 端子 0 = 提示词入口（接线即提示词，支持 @ 引用 / Tag / 长文本与中英双语文字）
 *   · 端子 1 = 参考图（可多接，最多 3 张，接了自动走 Edit Rank-64 指令修图 / 参考模式）
 *   · 端子 2 = 控制输入
 *   · 输出 0 = 图像（{kind:"image", path}）
 *   · 输出 1 = 控制输出
 *
 * 特色能力：
 *   · 四档内置原生工作流：SFT 极速 / Hires+TSR 二阶段精修 / Pro-TSR 电影光影排版 / Edit r64 修图
 *   · 多 LoRA 堆叠（≤5 个）+ 7 套高审美预设 + 自动触发词注入 + 缺 LoRA 窗内一键下载
 *   · 算力共享直连（点亮「云」按钮时自动携带 loras 清单匹配云端有对应 LoRA 的节点）
 */

const MOSSIMAGE_TIERS = {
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
const MOSSIMAGE_DEFAULT_TIER = "1mp";
const MOSSIMAGE_MAX_REFS = 3;
const MOSSIMAGE_MAX_LORAS = 5;

const MOSSIMAGE_MATTE_HEAD = "\n\n[[MTNODE-MATTE-PASS]]";
const MOSSIMAGE_MATTE_TAIL = "[[/MTNODE-MATTE-PASS]]";
const MOSSIMAGE_MASK_HEAD = "\n\n[[MTNODE-MASK-PASS]]";
const MOSSIMAGE_MASK_TAIL = "[[/MTNODE-MASK-PASS]]";

const MOSSIMAGE_FALLBACK_PRESETS = [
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
];

function mossimageTierOf(node) {
  const t = String((node && node.resTier) || "").trim().toLowerCase();
  return MOSSIMAGE_TIERS[t] ? t : MOSSIMAGE_DEFAULT_TIER;
}

function mossimageRatiosOf(node) {
  return MOSSIMAGE_TIERS[mossimageTierOf(node)];
}

function mossimageRatioOf(node) {
  const r = String((node && node.ratioBucket) || "").trim();
  return mossimageRatiosOf(node)[r] ? r : "1:1";
}

function mossimageWorkflowModeLabel(m) {
  switch (String(m || "")) {
    case "hires": return "Hires+TSR";
    case "pro_tsr": return "Pro-TSR";
    case "edit": return "Edit 修图";
    default: return "SFT 极速";
  }
}

function mossimagePrecisionLabel(p) {
  switch (String(p || "")) {
    case "sft_bf16": return "SFT BF16";
    case "base_int8": return "Base INT8";
    case "base_bf16": return "Base BF16";
    default: return "SFT INT8";
  }
}

function mossimageNormalize(node) {
  if (!node) return null;
  const tier = mossimageTierOf(node);
  const ratio = mossimageRatioOf(node);
  const wh = MOSSIMAGE_TIERS[tier][ratio];
  node.resTier = tier;
  node.ratioBucket = ratio;
  node.width = wh[0];
  node.height = wh[1];

  const validModes = ["sft", "hires", "pro_tsr", "edit"];
  node.workflowMode = validModes.includes(node.workflowMode) ? node.workflowMode : "sft";

  const validPrecs = ["sft_int8", "sft_bf16", "base_int8", "base_bf16"];
  node.precision = validPrecs.includes(node.precision) ? node.precision : "sft_int8";

  const steps = Number(node.steps);
  node.steps = Number.isFinite(steps)
    ? Math.max(1, Math.min(80, Math.round(steps)))
    : (node.workflowMode === "pro_tsr" || node.workflowMode === "edit" ? 30 : 25);

  const cfg = Number(node.cfg);
  node.cfg = Number.isFinite(cfg)
    ? Math.max(0.5, Math.min(20, cfg))
    : (node.workflowMode === "edit" ? 4.0 : node.workflowMode === "pro_tsr" ? 3.0 : 2.5);

  const hs = Number(node.hiresScale);
  node.hiresScale = Number.isFinite(hs) ? Math.max(1.2, Math.min(2.0, Math.round(hs * 100) / 100)) : 1.5;

  const hd = Number(node.hiresDenoise);
  node.hiresDenoise = Number.isFinite(hd) ? Math.max(0.2, Math.min(0.75, Math.round(hd * 100) / 100)) : 0.38;

  const hst = Number(node.hiresSteps);
  node.hiresSteps = Number.isFinite(hst) ? Math.max(4, Math.min(30, Math.round(hst))) : 12;

  const eds = Number(node.editLoraStrength);
  node.editLoraStrength = Number.isFinite(eds) ? Math.max(0, Math.min(2, Math.round(eds * 100) / 100)) : 1.0;

  node.promptEnhance = !!node.promptEnhance;
  node.stylePreset = String(node.stylePreset || "");
  if (!Array.isArray(node.loras)) node.loras = [];
  node.loras = node.loras
    .filter((l) => l && typeof l === "object" && String(l.name || "").trim())
    .slice(0, MOSSIMAGE_MAX_LORAS)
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

function mossimageExpandTitle(text, title, repl) {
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

function mossimagePromptText(node) {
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
    const r = mossimageExpandTitle(core, String((s && s.title) || "").trim(), t);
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

function mossimageRefPaths(node) {
  const images = [];
  for (const it of inputValuesFor(node, 1)) {
    const v = it && it.value;
    if (v && v.kind === "image" && v.path) images.push(v.path);
  }
  let refs = null;
  try {
    refs = resolveRefs(mossimagePromptText(node), node, 1);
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
    if (out.length >= MOSSIMAGE_MAX_REFS) break;
  }
  return out;
}

function mossimageMaskActive(node) {
  return !!(node && node.maskOn && String(node.maskPath || "").trim());
}

function mossimageMatteActive(node) {
  return !!(node && node.bgRmOn) && !mossimageMaskActive(node);
}

function mossimageMatteSuffix1(node) {
  if (!mossimageMatteActive(node)) return "";
  return (
    MOSSIMAGE_MATTE_HEAD +
    "\n" +
    I18n.t(
      "【透明背景 · 双通道差分抠图｜第 1 通道（基准）：纯黑背景】请把画面中除主体以外的全部背景区域绘制成完全均匀的纯黑 #000000：无渐变、无纹理、无阴影、无暗角。主体保持完整清晰，边缘锐利干净。",
    ) +
    "\n" +
    MOSSIMAGE_MATTE_TAIL
  );
}

function mossimageMatteSuffix2(node) {
  if (!mossimageMatteActive(node)) return "";
  return (
    MOSSIMAGE_MATTE_HEAD +
    "\n" +
    I18n.t(
      "【透明背景 · 双通道差分抠图｜第 2 通道：纯白背景】请把参考图的背景整体替换为完全均匀的纯白 #FFFFFF：无渐变、无纹理、无投影。除背景颜色外，主体位置、大小、姿态、轮廓、颜色、光照与构图必须与参考图完全一致。",
    ) +
    "\n" +
    MOSSIMAGE_MATTE_TAIL
  );
}

function mossimageMaskSuffix(node) {
  if (!mossimageMaskActive(node)) return "";
  return (
    MOSSIMAGE_MASK_HEAD +
    "\n" +
    I18n.t(
      "【蒙版局部重绘 · 只编辑蒙版透明区域】只修改蒙版透明区域内的内容，其余区域保持与原图完全一致。",
    ) +
    "\n" +
    MOSSIMAGE_MASK_TAIL
  );
}

function mossimageImageSize(path) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth || 0, h: img.naturalHeight || 0 });
    img.onerror = () => resolve({ w: 0, h: 0 });
    img.src = fileUrlWithBust(path, String(Date.now()));
  });
}

function mossimageStatus(node, msg) {
  node.mossimageStatus = msg;
}

async function mossimageRestickMask(node, outPath, basePath) {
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
      "mossimage_restick_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      b64,
      "png",
    );
    if (!res || !res.ok || !res.path) return outPath;
    return res.path;
  } catch {
    return outPath;
  }
}

function mossimageRunOnce(node, params) {
  if (window.MTNodeCompute && window.MTNodeCompute.resolveTargetFor(node, "moss-image-local")) {
    return window.MTNodeCompute.runNodeWithCloud("moss-image-local", node, params, (ev) => {
      if (ev) {
        const ui = typeof ensureBackendUiState === "function" ? ensureBackendUiState(node) : null;
        if (ui && Number.isFinite(Number(ev.pct))) ui.genPct = Number(ev.pct);
        const msg = (ev.message || ev.stage || I18n.t("云端出图中…")) + (ev.pct ? ` (${ev.pct}%)` : "");
        if (ui) ui.genMsg = msg;
        mossimageStatus(node, msg);
      }
    });
  }
  return window.api.mossimageGenerate(params);
}

async function playMossImageNode(node, quiet) {
  const useCloud = !!(
    window.MTNodeCompute && window.MTNodeCompute.resolveTargetFor(node, "moss-image-local")
  );
  if (!useCloud && (!window.api || !window.api.mossimageGenerate)) {
    toast(I18n.t("MOSS Image 插件未就绪：请在顶栏「插件」里安装并启用"), "err");
    return;
  }
  if (node.running && !node._prestart) return;
  if (typeof mediaRunStopped === "function" && mediaRunStopped(node)) {
    if (typeof mediaGenMarkDropped === "function") mediaGenMarkDropped(node, false);
    return;
  }
  mossimageNormalize(node);
  const forceFresh = !!node._forceFreshRun;
  node._forceFreshRun = false;

  if (!useCloud) {
    try {
      const lk = typeof fetchMediaGenLock === "function" ? await fetchMediaGenLock() : null;
      if (lk && lk.nodeId && lk.nodeId !== node.id) {
        node.error = mediaGenLockBusyMsg(lk);
        node._busyErrAt = Date.now();
        mossimageStatus(node, node.error);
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
    mossimageStatus(node, ui0 ? ui0.genMsg : I18n.t("执行自定义工作流…"));
    if (!useCloud && typeof startMediaBackendRunWatcher === "function") startMediaBackendRunWatcher(node);
    renderCanvas();
    const t0Custom = Date.now();
    let customOk = false;
    try {
      const wfPayload = collectComfyCustomRunPayload(node);
      const r = await mossimageRunOnce(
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
        mossimageStatus(node, I18n.t("已取消"));
        return;
      }
      if (!r || !r.ok) {
        const code = String((r && r.error) || "generate_failed");
        node.error = mossimageErrorText(code, r && (r.message || r.detail));
        mossimageStatus(node, node.error);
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
      mossimageStatus(node, I18n.t("完成 · ") + ((Date.now() - t0Custom) / 1000).toFixed(1) + "s");
      if (ui0) {
        ui0.genPct = 100;
        ui0.genMsg = I18n.t("完成");
      }
      if (!quiet && outPath) toast(I18n.t("工作流已生成：") + outPath, "ok");
    } catch (e) {
      node.error = (e && e.message) || String(e);
      mossimageStatus(node, node.error);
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

  const basePrompt = mossimagePromptText(node).trim();
  if (!basePrompt) {
    node.error = I18n.t("提示词为空：请接入文本输入（端子 0）或在节点里填写提示词");
    mossimageStatus(node, node.error);
    if (!quiet) toast(node.error, "warn");
    renderCanvas();
    return;
  }

  const refs = mossimageRefPaths(node);
  const maskOn = mossimageMaskActive(node);
  const matteOn = mossimageMatteActive(node);
  let width = Number(node.width) || MOSSIMAGE_TIERS[mossimageTierOf(node)][mossimageRatioOf(node)][0];
  let height = Number(node.height) || MOSSIMAGE_TIERS[mossimageTierOf(node)][mossimageRatioOf(node)][1];

  if (maskOn) {
    if (!refs.length) {
      node.error = I18n.t("蒙版重绘需要一张底图：请把要重绘的图接到端子 1（蒙版按它的原尺寸绘制）");
      mossimageStatus(node, node.error);
      if (!quiet) toast(node.error, "err");
      renderCanvas();
      return;
    }
    const size = await mossimageImageSize(refs[0]);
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
  mossimageStatus(node, ui0 ? ui0.genMsg : I18n.t("启动后端并生成…"));
  if (!useCloud && typeof startMediaBackendRunWatcher === "function") startMediaBackendRunWatcher(node);
  renderCanvas();

  const t0 = Date.now();
  let okCount = 0;
  let lastPath = "";
  const warnings = [];
  const baseName = "mossimage_" + node.id.slice(-6);

  const call = async (prompt, pRefs, seed, withMask) => {
    const r = await mossimageRunOnce(node, {
      nodeId: node.id,
      canvasWorkflowId: (S.wf && S.wf.id) || "",
      forceFresh: forceFresh || nRolls > 1,
      prompt,
      negative: String(node.negative || ""),
      width,
      height,
      steps: Number(node.steps) || 25,
      cfg: Number(node.cfg) != null ? Number(node.cfg) : 2.5,
      seed,
      precision: node.precision || "sft_int8",
      workflowMode: node.workflowMode || "sft",
      hiresScale: Number(node.hiresScale) || 1.5,
      hiresDenoise: Number(node.hiresDenoise) || 0.38,
      hiresSteps: Number(node.hiresSteps) || 12,
      editLoraStrength: Number(node.editLoraStrength) || 1.0,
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
        mossimageStatus(node, ui ? ui.genMsg : I18n.t("生成中…"));
      }
      renderCanvas();

      const prompt1 = basePrompt + (matteOn ? mossimageMatteSuffix1(node) : "") + (maskOn ? mossimageMaskSuffix(node) : "");
      const r1 = await call(prompt1, refs, seed, maskOn);
      if (node._aborted || (r1 && (r1.error === "cancelled" || r1.cancelled))) {
        node.error = null;
        mossimageStatus(node, I18n.t("已取消"));
        return;
      }
      if (!r1 || !r1.ok) {
        const code = String((r1 && r1.error) || "generate_failed");
        node.error = mossimageErrorText(code, r1 && (r1.message || r1.detail));
        mossimageStatus(node, node.error);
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
        mossimageStatus(node, node.error);
        if (!quiet) toast(node.error, "err");
        return;
      }

      if (maskOn) outPath = await mossimageRestickMask(node, outPath, refs[0]);

      if (matteOn) {
        try {
          const r2 = await call(basePrompt + mossimageMatteSuffix2(node), [outPath], seed, false);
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
      mossimageStatus(node, I18n.t("已取消"));
      return;
    }
    if (!okCount) return;
    let done =
      typeof mediaGenDoneMsg === "function"
        ? mediaGenDoneMsg(Date.now() - t0)
        : (Date.now() - t0) / 1000 + "s";
    if (matteOn) done += " · " + I18n.t("透明背景（双通道差分）");
    if (warnings.length) done += " · " + warnings[0];
    mossimageStatus(node, done);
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
      mossimageStatus(node, I18n.t("已取消"));
    } else {
      node.error = (e && e.message) || String(e);
      mossimageStatus(node, node.error);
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

function mossimageErrorText(code, detail) {
  const d = detail ? "：" + String(detail).slice(0, 200) : "";
  switch (String(code || "")) {
    case "not_installed":
      return I18n.t("MOSS Image 未安装或所选精度权重缺失：请在「插件 · MOSS Image」里安装后再试");
    case "missing_lora":
      return I18n.t("缺少所选 LoRA") + d;
    case "no_venv":
      return I18n.t("后端依赖未装好（缺 Python 环境）：请在插件控制台重跑安装");
    case "no_cuda":
      return I18n.t("本机没有可用的 NVIDIA 显卡：MOSS Image 本机推理需要一张 N 卡");
    case "low_disk":
      return I18n.t("磁盘空间不足：请换一个剩余空间够的安装目录");
    case "backend_start_failed":
      return I18n.t("后端启动失败：请打开插件控制台日志查看具体原因");
    case "backend_unreachable":
      return I18n.t("连不上本地 ComfyUI（127.0.0.1:8194）：请在插件里关闭后重新开启");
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
      return String(code || "mossimage_error") + d;
  }
}

/* ═══════════ ⚙ 设置窗 & LoRA 挑选/组合面板 ═══════════ */

function mossimageParamSummary(node) {
  if (typeof isCustomComfyNode === "function" && isCustomComfyNode(node)) {
    return (
      I18n.t("自建工作流") +
      " · " +
      ((node.wfMeta && node.wfMeta.title) || node.workflowId || I18n.t("（未选择）"))
    );
  }
  mossimageNormalize(node);
  const bits = [
    mossimageWorkflowModeLabel(node.workflowMode),
    `${node.width}×${node.height}`,
    `${Number(node.steps) || 25} ${I18n.t("步")}`,
    mossimagePrecisionLabel(node.precision),
  ];
  const activeLoras = (node.loras || []).filter((l) => l && l.enabled);
  if (activeLoras.length) bits.push(`LoRA×${activeLoras.length}`);
  if (mossimageMaskActive(node)) bits.push(I18n.t("蒙版重绘"));
  if (node.bgRmOn) bits.push(I18n.t("透明背景"));
  if (Number(node.rolls) > 1) bits.push(I18n.t("抽卡 ") + String(node.rolls));
  return bits.join(" · ");
}

function appendMossImageSummaryBody(node, body) {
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
  mossimageNormalize(node);
  appendNodeSettingsSummary(node, body, {
    slots: [
      { id: "mgbucket-" + node.id, label: I18n.t("模式"), value: mossimageWorkflowModeLabel(node.workflowMode) },
      { label: I18n.t("尺寸"), value: `${node.width}×${node.height}` },
      { label: I18n.t("精度"), value: mossimagePrecisionLabel(node.precision) },
      { label: I18n.t("步数"), value: String(Number(node.steps) || 25) },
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
      { label: I18n.t("蒙版"), value: mossimageMaskActive(node) ? "on" : "off" },
      { label: I18n.t("参考图"), value: String(mossimageRefPaths(node).length) },
    ],
    cls: "mg-sum",
  });
}

function mossimageMattePanel(ctx, node) {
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

function appendMossImageLoraAndPresetBuilder(ctx, node) {
  let catalogItems = [];
  let presets = MOSSIMAGE_FALLBACK_PRESETS;
  let cloudLorasSet = null;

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
      presetHint.textContent = I18n.t("套用预设会自动设置工作流模式、二阶段 Hires+TSR 与配套 LoRA 堆叠。");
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
    node.workflowMode = p.workflowMode || "sft";
    node.precision = p.precision || "sft_int8";
    node.hiresScale = p.hiresScale || 1.5;
    node.hiresDenoise = p.hiresDenoise || 0.38;
    node.hiresSteps = p.hiresSteps || 12;
    node.steps = p.steps || 25;
    node.cfg = p.cfg != null ? p.cfg : 2.5;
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
    if (!missing.length || !window.api || !window.api.mossimageDownloadLora) return;
    btnDlMissingPreset.disabled = true;
    btnDlMissingPreset.textContent = I18n.t("正在下载…");
    let failed = 0;
    for (const fn of missing) {
      const r = await window.api.mossimageDownloadLora({ filename: fn }).catch(() => null);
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

  ctx.section(I18n.t("LoRA 组合堆叠（最多 5 个 · 自动注入触发词）"));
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
    if (window.api && window.api.mossimageOpen) window.api.mossimageOpen({ tab: "loras" });
  };

  const cloudInfo = document.createElement("span");
  cloudInfo.style.cssText = "font-size:11px;opacity:.8;";

  function renderLoraRows() {
    loraHost.innerHTML = "";
    const list = Array.isArray(node.loras) ? node.loras : [];
    btnAddLora.disabled = list.length >= MOSSIMAGE_MAX_LORAS;

    if (!list.length) {
      const empty = document.createElement("div");
      empty.className = "n-hint";
      empty.textContent = I18n.t("未挂载 LoRA。点击「+ 添加 LoRA」或上方「套用预设」搭配画风与控制。");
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
      if (!isInstalledHere && slot.name && !node.useCloudCompute && window.api && window.api.mossimageDownloadLora) {
        const dlBtn = document.createElement("button");
        dlBtn.type = "button";
        dlBtn.className = "btn";
        dlBtn.textContent = curMeta && curMeta.downloading ? `${curMeta.downloadPct || 0}%` : I18n.t("下载");
        dlBtn.disabled = !!(curMeta && curMeta.downloading);
        dlBtn.onclick = async () => {
          dlBtn.disabled = true;
          dlBtn.textContent = "…";
          const res = await window.api.mossimageDownloadLora({ filename: slot.name }).catch(() => null);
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
    if (node.loras.length >= MOSSIMAGE_MAX_LORAS) return;
    const picked =
      catalogItems.find((x) => x.installed && !node.loras.some((l) => l.name.toLowerCase() === x.filename.toLowerCase())) ||
      catalogItems.find((x) => !node.loras.some((l) => l.name.toLowerCase() === x.filename.toLowerCase())) ||
      { filename: "MOSS-Image-Anime-LoRA-ComfyUI.safetensors", defaultStrength: 0.85, triggerWords: "anime illustration, vibrant cel shading, detailed eyes" };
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
    if (window.api && window.api.mossimageListLoras) {
      const r = await window.api.mossimageListLoras().catch(() => null);
      if (r && r.ok) {
        catalogItems = Array.isArray(r.items) ? r.items : [];
        if (Array.isArray(r.presets) && r.presets.length) presets = r.presets;
      }
    }
    if (node.useCloudCompute && window.api && window.api.computeGetMarket) {
      const m = await window.api.computeGetMarket({ modelId: "moss-image-local" }).catch(() => null);
      if (m && m.ok && Array.isArray(m.providers)) {
        const s = new Set();
        for (const pv of m.providers) {
          const sv = (pv.services || []).find((x) => x.modelId === "moss-image-local");
          const cap = (pv.capabilities || []).find((c) => c.modelId === "moss-image-local");
          const loras = (sv && Array.isArray(sv.installedLoras) && sv.installedLoras) || (cap && cap.installedLoras) || [];
          for (const ln of loras) s.add(String(ln).toLowerCase());
        }
        cloudLorasSet = s;
        cloudInfo.textContent = s.size ? `云端在线 LoRA：${s.size} 个` : I18n.t("当前无在线 MOSS Image 算力节点");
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
  registerNodeSettingsForm("mossimage_gen", {
    gearTitle: () => I18n.t("工作流 / 风格预设 / LoRA 组合 / 画幅 / 精度 / 步数 / 种子"),
    summary: (node) => mossimageParamSummary(node),
    signature: (node) =>
      typeof comfyCustomSettingsSignature === "function"
        ? comfyCustomSettingsSignature(node)
        : typeof isCustomComfyNode === "function" && isCustomComfyNode(node)
          ? "custom:" + String(node.workflowId || "")
          : "builtin:" + String(node.workflowMode || "sft") + ":" + String(node.resTier || "1mp"),
    build: (ctx) => {
      const node = ctx.node;
      mossimageNormalize(node);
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

      appendMossImageLoraAndPresetBuilder(ctx, node);

      ctx.section(I18n.t("工作流与生成参数"));
      nsSelect(
        ctx,
        I18n.t("出图模式"),
        [
          ["sft", "标准 SFT（25 步 · 中英文字直出）"],
          ["hires", "二阶段 Hires + TSR 精修（推荐高细节 CG）"],
          ["pro_tsr", "Pro-TSR 电影光影与排版精绘（AuraFlow shift=5 + ER-SDE）"],
          ["edit", "指令修图 / 参考融合（自动挂载 Edit r64 LoRA）"],
        ],
        node.workflowMode,
        (v) => {
          node.workflowMode = v;
          if (v === "edit") {
            node.steps = 30;
            node.cfg = 4.0;
          } else if (v === "pro_tsr") {
            node.steps = 30;
            node.cfg = 3.0;
          } else if (v === "hires") {
            node.steps = 22;
            node.cfg = 2.5;
          } else {
            node.steps = 25;
            node.cfg = 2.5;
          }
          ctx.commit({ rebuild: true });
        },
      );
      nsSelect(
        ctx,
        I18n.t("底模精度"),
        [
          ["sft_int8", "SFT INT8（5.4GB · 默认 · 12G 显存起）"],
          ["sft_bf16", "SFT BF16（10.2GB · 24G+ 显存 · 需控制台补下）"],
          ["base_int8", "Base INT8（5.4GB · 底座扩展 · 需控制台补下）"],
          ["base_bf16", "Base BF16（10.2GB · 24G+ 显存 · 需控制台补下）"],
        ],
        node.precision,
        (v) => { node.precision = v; },
      );
      nsSelect(
        ctx,
        I18n.t("画幅档"),
        [
          ["1mp", "1MP（约 1024² · 默认 · 稳妥高效）"],
          ["1.5k", "1.5K（约 1536² · 搭配 Hires+TSR 推荐）"],
        ],
        node.resTier,
        (v) => {
          const tier = MOSSIMAGE_TIERS[v] ? v : MOSSIMAGE_DEFAULT_TIER;
          node.resTier = tier;
          const wh = MOSSIMAGE_TIERS[tier][mossimageRatioOf(node)];
          node.width = wh[0];
          node.height = wh[1];
          ctx.commit({ rebuild: true });
        },
      );
      nsSelect(
        ctx,
        I18n.t("比例"),
        Object.keys(mossimageRatiosOf(node)).map((r) => {
          const wh = MOSSIMAGE_TIERS[node.resTier][r];
          return [r, `${r}（${wh[0]}×${wh[1]}）`];
        }),
        node.ratioBucket,
        (v) => {
          const ratio = MOSSIMAGE_TIERS[node.resTier][v] ? v : "1:1";
          node.ratioBucket = ratio;
          node.width = MOSSIMAGE_TIERS[node.resTier][ratio][0];
          node.height = MOSSIMAGE_TIERS[node.resTier][ratio][1];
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
          Number(node.hiresDenoise) || 0.38,
          { min: 0.2, max: 0.75, step: 0.02, fallback: 0.38 },
          (v) => { node.hiresDenoise = Math.max(0.2, Math.min(0.75, Number(v) || 0.38)); },
        );
        nsNumber(
          ctx,
          I18n.t("二阶段精修步数"),
          Number(node.hiresSteps) || 12,
          { min: 4, max: 30, step: 1, fallback: 12 },
          (v) => { node.hiresSteps = Math.max(4, Math.min(30, Math.round(v || 12))); },
        );
      }
      if (node.workflowMode === "edit") {
        nsNumber(
          ctx,
          I18n.t("Edit LoRA 强度"),
          Number(node.editLoraStrength) || 1.0,
          { min: 0, max: 2, step: 0.05, fallback: 1.0 },
          (v) => { node.editLoraStrength = Math.max(0, Math.min(2, Number(v) || 1.0)); },
        );
      }

      nsNumber(
        ctx,
        I18n.t("采样步数"),
        Number(node.steps) || 25,
        { min: 1, max: 80, step: 1, fallback: 25 },
        (v) => { node.steps = Math.max(1, Math.min(80, Math.round(v || 25))); },
      );
      nsNumber(
        ctx,
        I18n.t("CFG"),
        node.cfg != null ? Number(node.cfg) : 2.5,
        { min: 0.5, max: 20, step: 0.1, fallback: 2.5 },
        (v) => { node.cfg = Math.max(0.5, Math.min(20, Number(v) || 2.5)); },
      );
      nsCheck(
        ctx,
        I18n.t("内置提示词扩写（Qwen3.5-9B TextGenerateV2）"),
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
        ta.placeholder = I18n.t("例如：电影海报，霓虹雨夜街头招牌写着 \"MOSS IMAGE 新境\"，85mm 浅景深戏剧光影");
        ta.addEventListener("change", () => {
          node.prompt = ta.value;
          ctx.commit();
        });
        ctx.field(I18n.t("提示词（端子 0 接文本时以线为准）"), ta);
      }
      nsText(
        ctx,
        I18n.t("负面提示词"),
        String(node.negative || ""),
        { span: true, live: true, placeholder: I18n.t("排除模糊、低质、水印或畸变元素") },
        (v) => { node.negative = v; },
      );

      ctx.section(I18n.t("蒙版"));
      ctx.hint(I18n.t("蒙版在节点头部小按钮里画；只重绘透明区域，未涂抹区域像素原样回贴。"));
      mossimageMattePanel(ctx, node);
    },
  });
}
