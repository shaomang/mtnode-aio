"use strict";
/* ============ SeedVR2 图像超分辨率（image_upscale）节点执行体与 ⚙ 设置面板 ============
 *
 * 端子约定（单图输入 → 单图输出）：
 *   · 输入 端口 0 = 源图像（{kind:"image", path}）
 *   · 输入 端口 1 = 控制输入（触发执行）
 *   · 输出 端口 0 = 超分图像（{kind:"image", path}）
 *   · 输出 端口 1 = 控制输出
 *
 * 能力特性：
 *   · ByteDance SeedVR2 单步扩散 SOTA 图像超分辨率（3B INT8 默认 / 7B Sharp INT8 可选）
 *   · 支持输出模式：4K（默认，长边 3840px）/ 2K（长边 2048px）/ 2× / 4×（最高封顶 4096px）
 *   · 内置 CIELAB / Wavelet / AdaIN 色彩一致性校正，保留原图色温与光影
 *   · 全面接入算力共享平台（点击右上角「云」即可租用云端算力完成 4K 超分）
 */

const IMAGE_UPSCALE_SCALE_LABELS = {
  "4k": "4K（3840px）",
  "2k": "2K（2048px）",
  "2x": "2×（封顶4K）",
  "4x": "4×（封顶4K）",
};

const IMAGE_UPSCALE_VARIANT_LABELS = {
  "3b_int8": "3B INT8",
  "7b_sharp_int8": "7B Sharp INT8",
};

function imageUpscaleStatus(node, msg) {
  if (node) node.imageupscaleStatus = msg;
}

function imageUpscaleScaleModeOf(v) {
  const s = String(v || "").trim().toLowerCase();
  if (s === "2k" || s === "2x" || s === "4x" || s === "4k") return s;
  return "4k";
}

function imageUpscaleVariantOf(v) {
  const s = String(v || "").trim().toLowerCase();
  if (s === "7b" || s === "7b_sharp" || s === "7b_sharp_int8") return "7b_sharp_int8";
  return "3b_int8";
}

function imageUpscaleColorFixOf(v) {
  const s = String(v || "").trim().toLowerCase();
  return s === "wavelet" || s === "adain" || s === "none" ? s : "lab";
}

function imageUpscaleNormalize(node) {
  if (!node || typeof node !== "object") return node;
  node.scaleMode = imageUpscaleScaleModeOf(node.scaleMode);
  const ml = Math.round(Number(node.maxLongSide));
  node.maxLongSide = Number.isFinite(ml) && ml >= 512 && ml <= 4096 ? ml : 4096;
  node.modelVariant = imageUpscaleVariantOf(node.modelVariant);
  node.colorFix = imageUpscaleColorFixOf(node.colorFix);
  const sd = Math.floor(Number(node.seed));
  node.seed = Number.isFinite(sd) && sd >= 0 ? sd : -1;
  const att = Math.round(Number(node.attempts));
  node.attempts = Number.isFinite(att) && att >= 1 && att <= 10 ? att : 1;
  return node;
}

function imageUpscaleSourceNode(node, slot) {
  return withOwningWf(node, () => {
    const w = wiresTo(node.id).find(
      (x) => Number(x.toIndex) === Number(slot) && !wireFromIsControl(x),
    );
    return w ? nodeById(w.from) || null : null;
  });
}

function imageUpscaleSourcePath(node) {
  return withOwningWf(node, () => {
    for (const it of inputValuesFor(node, 0)) {
      const v = it && it.value;
      if (v && v.kind === "image" && (v.path || v.url)) {
        const p = typeof pathFromMediaValue === "function" ? pathFromMediaValue(v) : String(v.path || v.url || "");
        if (p) return p;
      }
      if (v && v.path) {
        const p = typeof pathFromMediaValue === "function" ? pathFromMediaValue(v) : String(v.path || "");
        if (p) return p;
      }
      if (v && typeof v.text === "string" && /\.(png|jpe?g|webp|bmp)$/i.test(v.text.trim())) {
        return typeof pathFromMediaValue === "function" ? pathFromMediaValue(v.text) : v.text.trim();
      }
    }
    return "";
  });
}

function imageUpscaleImageSize(path) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth || 0, h: img.naturalHeight || 0 });
    img.onerror = () => resolve({ w: 0, h: 0 });
    img.src = fileUrlWithBust(path, String(Date.now()));
  });
}

function imageUpscaleRunOnce(node, params) {
  if (window.MTNodeCompute && window.MTNodeCompute.resolveTargetFor(node, "image-upscale-local")) {
    return window.MTNodeCompute.runNodeWithCloud("image-upscale-local", node, params, (ev) => {
      if (ev) {
        const ui = typeof ensureBackendUiState === "function" ? ensureBackendUiState(node) : null;
        if (ui && Number.isFinite(Number(ev.pct))) ui.genPct = Number(ev.pct);
        const msg = (ev.message || ev.stage || I18n.t("云端超分中…")) + (ev.pct ? ` (${ev.pct}%)` : "");
        if (ui) ui.genMsg = msg;
        imageUpscaleStatus(node, msg);
      }
    });
  }
  return window.api.imageupscaleUpscale(params);
}

function imageUpscaleErrorText(code, detail) {
  const d = detail ? "：" + String(detail).slice(0, 200) : "";
  switch (String(code || "")) {
    case "not_installed":
      return I18n.t("图像超分辨率插件未安装或权重缺失：请在「插件 · SeedVR2 图像超分辨率」里安装后再试");
    case "MODEL_7B_NOT_INSTALLED":
      return I18n.t("尚未下载 SeedVR2 7B Sharp INT8 权重：请在超分控制台一键下载或改用 3B INT8");
    case "missing_input":
      return I18n.t("请把需要超分的图像连到端口 0（图像输入）");
    case "no_cuda":
      return I18n.t("本机没有可用的 NVIDIA 显卡：SeedVR2 本机推理需要一张 N 卡（或启用右上「云」按钮）");
    case "backend_start_failed":
      return I18n.t("后端启动失败：请打开超分插件控制台日志查看具体原因");
    case "backend_start_timeout":
      return I18n.t("后端启动超时：请稍后重试 ▶");
    case "upscale_timeout":
      return I18n.t("超分超时：请检查显存状态或改用 2K / 3B INT8 重试");
    case "busy":
    case "busy_media":
      return I18n.t("后端正忙（全局同时只跑一个媒体任务），请等待当前任务结束");
    case "cancelled":
      return I18n.t("已取消");
    default:
      return String(detail || code || "imageupscale_error");
  }
}

async function playImageUpscaleNode(node, quiet) {
  const useCloud = !!(
    window.MTNodeCompute && window.MTNodeCompute.resolveTargetFor(node, "image-upscale-local")
  );
  if (!useCloud && (!window.api || !window.api.imageupscaleUpscale)) {
    toast(I18n.t("SeedVR2 图像超分辨率插件未就绪：请在顶栏「插件」里安装并启用"), "err");
    return;
  }
  if (node.running && !node._prestart) return;
  if (typeof mediaRunStopped === "function" && mediaRunStopped(node)) {
    if (typeof mediaGenMarkDropped === "function") mediaGenMarkDropped(node, false);
    return;
  }
  imageUpscaleNormalize(node);
  const forceFresh = !!node._forceFreshRun;
  node._forceFreshRun = false;

  const sourcePath = imageUpscaleSourcePath(node).trim();
  if (!sourcePath) {
    const up = imageUpscaleSourceNode(node, 0);
    if (!up) {
      const msg = I18n.t("请将输入图像连接到端口 0（图像输入）");
      node.error = msg;
      imageUpscaleStatus(node, msg);
      if (!quiet) toast(msg, "warn");
    } else {
      const msg = I18n.t("上游图像节点尚未产出结果，请先运行上游节点");
      node.error = msg;
      imageUpscaleStatus(node, msg);
      if (!quiet) toast(msg, "warn");
    }
    renderCanvas();
    return;
  }

  if (!useCloud) {
    try {
      const lk = typeof fetchMediaGenLock === "function" ? await fetchMediaGenLock() : null;
      if (lk && lk.nodeId && lk.nodeId !== node.id) {
        node.error = mediaGenLockBusyMsg(lk);
        node._busyErrAt = Date.now();
        imageUpscaleStatus(node, node.error);
        if (!quiet) toast(node.error, "warn");
        renderCanvas();
        return;
      }
    } catch {}
  }

  const size = await imageUpscaleImageSize(sourcePath);
  const nAttempts = Math.max(1, Math.min(10, Math.round(Number(node.attempts) || 1)));
  const ui0 = typeof ensureBackendUiState === "function" ? ensureBackendUiState(node) : null;
  if (ui0) {
    ui0.ok = null;
    ui0.genPct = 5;
    ui0.genMsg = useCloud ? I18n.t("匹配云端 SeedVR2 算力…") : I18n.t("启动 SeedVR2 超分…");
  }
  node.running = true;
  node.error = null;
  if (typeof beginNodeRun === "function") beginNodeRun(node);
  node.genRollDone = 0;
  node.genPaths = [];
  imageUpscaleStatus(node, ui0 ? ui0.genMsg : I18n.t("超分中…"));
  if (!useCloud && typeof startMediaBackendRunWatcher === "function") startMediaBackendRunWatcher(node);
  renderCanvas();

  const t0 = Date.now();
  let okCount = 0;
  let lastPath = "";
  let lastRes = null;

  try {
    for (let roll = 1; roll <= nAttempts; roll++) {
      if (typeof mediaRunStopped === "function" && mediaRunStopped(node)) break;
      node.genRollDone = roll - 1;
      const seed = Number(node.seed) >= 0 ? Math.floor(Number(node.seed)) + (roll - 1) : -1;
      const r = await imageUpscaleRunOnce(node, {
        nodeId: node.id,
        canvasWorkflowId: (typeof S !== "undefined" && S.wf && S.wf.id) || "",
        forceFresh: forceFresh || nAttempts > 1,
        imagePath: sourcePath,
        origWidth: size.w || 0,
        origHeight: size.h || 0,
        scaleMode: node.scaleMode,
        maxLongSide: node.maxLongSide,
        modelVariant: node.modelVariant,
        colorFix: node.colorFix,
        seed,
      });

      if (node._aborted || (r && (r.cancelled || r.error === "cancelled"))) {
        node.error = null;
        imageUpscaleStatus(node, I18n.t("已取消"));
        return;
      }
      if (!r || !r.ok) {
        const code = String((r && r.error) || "upscale_failed");
        node.error = imageUpscaleErrorText(code, r && (r.message || r.detail));
        imageUpscaleStatus(node, node.error);
        if (typeof looksLikeBackendConnError === "function" && looksLikeBackendConnError(code)) {
          markMediaBackendDown(node, r);
        }
        if (!quiet) toast(node.error, "err");
        return;
      }

      const outPath = String(r.path || "");
      if (!outPath) {
        node.error = I18n.t("后端没有回传图像路径");
        imageUpscaleStatus(node, node.error);
        if (!quiet) toast(node.error, "err");
        return;
      }

      okCount++;
      lastPath = outPath;
      lastRes = r;
      node.genPaths.push(outPath);
      node.output = { kind: "image", path: outPath };
      node.ranAt = Date.now();
      node.genRollDone = roll;
    }

    if (node._aborted) {
      node.error = null;
      imageUpscaleStatus(node, I18n.t("已取消"));
      return;
    }
    if (!okCount) return;

    const secs = ((Date.now() - t0) / 1000).toFixed(1) + "s";
    const resTag = lastRes && lastRes.width && lastRes.height ? ` · ${lastRes.width}×${lastRes.height}` : "";
    const done = I18n.t("超分完成 · ") + secs + resTag;
    imageUpscaleStatus(node, done);
    const ui = typeof ensureBackendUiState === "function" ? ensureBackendUiState(node) : null;
    if (ui) {
      ui.genPct = 100;
      ui.genMsg = done;
    }
    if (!quiet) {
      toast(I18n.t("超分完成：") + lastPath, "ok");
    }
  } catch (e) {
    if (node._aborted) {
      node.error = null;
      imageUpscaleStatus(node, I18n.t("已取消"));
    } else {
      node.error = (e && e.message) || String(e);
      imageUpscaleStatus(node, node.error);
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
    if (!wasStopped && okCount > 0 && !node.error && typeof nodeHasOutputContent === "function" && nodeHasOutputContent(node)) {
      await fireControlOutgoing(node, 1, new Set([node.id]));
    }
  }
}

function imageUpscaleParamSummary(node) {
  imageUpscaleNormalize(node);
  return [
    IMAGE_UPSCALE_SCALE_LABELS[node.scaleMode] || "4K（3840px）",
    IMAGE_UPSCALE_VARIANT_LABELS[node.modelVariant] || "3B INT8",
    I18n.t("长边≤") + String(node.maxLongSide),
    I18n.t("校色 ") + String(node.colorFix || "lab"),
  ].join(" · ");
}

function appendImageUpscaleSummaryBody(node, body) {
  if (typeof appendNodeSettingsSummary !== "function") return;
  imageUpscaleNormalize(node);
  appendNodeSettingsSummary(node, body, {
    slots: [
      { label: I18n.t("档位"), value: IMAGE_UPSCALE_SCALE_LABELS[node.scaleMode] || "4K" },
      { label: I18n.t("模型"), value: IMAGE_UPSCALE_VARIANT_LABELS[node.modelVariant] || "3B INT8" },
      { label: I18n.t("上限"), value: String(node.maxLongSide) + "px" },
      { label: I18n.t("校色"), value: String(node.colorFix || "lab") },
    ],
    cls: "mg-sum",
  });
}

if (typeof registerNodeSettingsForm === "function") {
  registerNodeSettingsForm("image_upscale", {
    gearTitle: () => I18n.t("超分目标 / 模型档位 / 校色 / 上限"),
    summary: (node) => imageUpscaleParamSummary(node),
    build: (ctx) => {
      const node = ctx.node;
      imageUpscaleNormalize(node);
      ctx.section(I18n.t("超分辨率参数（ByteDance SeedVR2 SOTA）"));
      nsSelect(
        ctx,
        I18n.t("目标分辨率档位"),
        [
          ["4k", "4K 超高分辨率（长边 3840px · 默认推荐）"],
          ["2k", "2K 高清分辨率（长边 2048px · 更快）"],
          ["2x", "2× 倍率超分（按源图翻倍 · 封顶 4K）"],
          ["4x", "4× 倍率超分（按源图四倍 · 封顶 4K）"],
        ],
        node.scaleMode,
        (v) => {
          node.scaleMode = imageUpscaleScaleModeOf(v);
        },
        { title: I18n.t("输出尺寸目标：4K 适合任意清晰度直接推到 3840 长边；2×/4× 按源图比例放大") },
      );
      nsNumber(
        ctx,
        I18n.t("最大长边（像素）"),
        node.maxLongSide,
        { min: 512, max: 4096, step: 64, fallback: 4096, title: I18n.t("输出长边安全上限（512–4096，默认 4096）") },
        (v) => {
          node.maxLongSide = Math.max(512, Math.min(4096, Math.round(Number(v) || 4096)));
        },
      );
      nsSelect(
        ctx,
        I18n.t("推理模型"),
        [
          ["3b_int8", "SeedVR2 3B INT8（3.3GB · 8G+ 显存默认极速）"],
          ["7b_sharp_int8", "SeedVR2 7B Sharp INT8（7.9GB · 16G+ 高精锐化 · 需控制台下载）"],
        ],
        node.modelVariant,
        (v) => {
          node.modelVariant = imageUpscaleVariantOf(v);
        },
      );
      nsSelect(
        ctx,
        I18n.t("色彩保持（Color Fix）"),
        [
          ["lab", "CIELAB 色彩匹配（默认 · 忠实保色与细节）"],
          ["wavelet", "Wavelet 小波低频保色（保留高频纹理）"],
          ["adain", "AdaIN 快速全局均值校色"],
          ["none", "关闭色彩匹配"],
        ],
        node.colorFix,
        (v) => {
          node.colorFix = imageUpscaleColorFixOf(v);
        },
      );
      nsNumber(
        ctx,
        I18n.t("随机种子（-1 随机）"),
        node.seed != null ? node.seed : -1,
        { min: -1, step: 1, fallback: -1 },
        (v) => {
          node.seed = Math.floor(Number(v));
        },
      );
      nsNumber(
        ctx,
        I18n.t("抽卡次数"),
        node.attempts || 1,
        { min: 1, max: 10, step: 1, fallback: 1, commit: { rerender: true } },
        (v) => {
          node.attempts = Math.max(1, Math.min(10, Math.round(Number(v) || 1)));
        },
      );
    },
  });
}
