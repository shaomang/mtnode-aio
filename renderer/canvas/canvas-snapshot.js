"use strict";
/* renderer/canvas/canvas-snapshot.js — 高清画布总览图与 Agent 拍照引擎
 * 配合 canvas-doc/canvas-tile-plan.js（纯几何整数对齐规划）与 main/canvas-capture.js：
 *   1. 精确补偿 fractional viewportRect 偏移 + 视口内缩裁边，彻底消除拼接接缝与边框渗漏；
 *   2. 小/中画布与 Agent 识图路径优先单张直拍（0 拼接）；
 *   3. 等字体与全部 <img> 解码完毕、刷新连线与分组框，并在瓦片切换后做重复帧检测与自动重试；
 *   4. 按当前主题读取真实画布背景色（兼容 Daylight 亮色主题）；
 *   5. revealCanvasForShot 覆盖所有全屏视图（agent / team / research / director）。
 */

function safeOverviewName() {
  const raw = String((S.wf && S.wf.name) || "canvas");
  const cleaned = raw.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").trim() || "canvas";
  return cleaned.slice(0, 60) + "-overview.png";
}

/* 「画布拍照」在智能会话 / 团队 / 研究 / 导演视图下也要能用：这些视图把 #wfWrap 收成 display:none */
function revealCanvasForShot() {
  const wrap = $("#wfWrap");
  const panes = [$("#agentPane"), $("#teamPane"), $("#researchPane"), $("#directorPane")].filter(Boolean);
  const saved = {
    wrap: wrap ? wrap.style.display : "",
    panes: panes.map((p) => p.style.display),
  };
  if (wrap) wrap.style.display = "";
  for (const p of panes) p.style.display = "none";
  flushCamTransform();
  return () => {
    if (typeof applyViewChrome === "function") applyViewChrome(S.view);
    else {
      if (wrap) wrap.style.display = saved.wrap;
      panes.forEach((p, i) => {
        p.style.display = saved.panes[i];
      });
    }
    flushCamTransform();
  };
}

function resolveSnapshotBgColor(canvasEl) {
  try {
    const raw = canvasEl ? getComputedStyle(canvasEl).backgroundColor : "";
    const m = raw && raw.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/i);
    if (m) {
      const a = m[4] === undefined ? 1 : Number(m[4]);
      if (a >= 0.99) return raw;
    }
  } catch (_) {}
  const isLight =
    (typeof window !== "undefined" &&
      window.MTTheme &&
      typeof window.MTTheme.isLight === "function" &&
      window.MTTheme.isLight()) ||
    (typeof document !== "undefined" &&
      ((document.documentElement &&
        document.documentElement.dataset &&
        document.documentElement.dataset.themeMode === "light") ||
        (document.body &&
          document.body.classList &&
          document.body.classList.contains("theme-light"))));
  return isLight ? "#f4f6f9" : "#0a0e13";
}

function settleCanvasFrame(canvasEl, extraMs) {
  const delay = Number(extraMs) >= 0 ? Number(extraMs) : 28;
  return new Promise((resolve) => {
    try {
      if (canvasEl) void canvasEl.offsetHeight;
    } catch (_) {}
    requestAnimationFrame(() => {
      requestAnimationFrame(() => setTimeout(resolve, delay));
    });
  });
}

function waitImagesDecoded(rootEl, timeoutMs) {
  if (!rootEl || typeof rootEl.querySelectorAll !== "function") return Promise.resolve();
  const imgs = Array.from(rootEl.querySelectorAll("img")).filter((im) => {
    const src = im.getAttribute("src") || im.currentSrc || "";
    return !!src;
  });
  if (!imgs.length) return Promise.resolve();
  const waits = imgs.map((im) => {
    if (im.complete && im.naturalWidth > 0) {
      return typeof im.decode === "function" ? im.decode().catch(() => {}) : Promise.resolve();
    }
    return new Promise((resolve) => {
      const done = () => {
        im.removeEventListener("load", done);
        im.removeEventListener("error", done);
        resolve();
      };
      im.addEventListener("load", done);
      im.addEventListener("error", done);
      if (typeof im.decode === "function") im.decode().then(done, done);
    });
  });
  const limit = Number(timeoutMs) > 0 ? Number(timeoutMs) : 2500;
  return Promise.race([
    Promise.all(waits),
    new Promise((resolve) => setTimeout(resolve, limit)),
  ]);
}

function tileFingerprint(img, sampleCanvas) {
  try {
    const sc = sampleCanvas || document.createElement("canvas");
    sc.width = 16;
    sc.height = 16;
    const sg = sc.getContext("2d", { willReadFrequently: true });
    if (!sg) return { hash: "", solid: true };
    sg.drawImage(img, 0, 0, 16, 16);
    const data = sg.getImageData(0, 0, 16, 16).data;
    let h = 2166136261;
    let r0 = data[0], g0 = data[1], b0 = data[2];
    let solid = true;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (Math.abs(r - r0) > 2 || Math.abs(g - g0) > 2 || Math.abs(b - b0) > 2) solid = false;
      h ^= (r << 16) | (g << 8) | b;
      h = Math.imul(h, 16777619);
    }
    return { hash: (h >>> 0).toString(16), solid };
  } catch (_) {
    return { hash: "", solid: true };
  }
}

async function captureCanvasTile(cssX, cssY, cssW, cssH) {
  const r = await window.api.captureRect({
    x: cssX,
    y: cssY,
    width: cssW,
    height: cssH,
  });
  if (!r || r.ok === false || !r.dataUrl) {
    throw new Error((r && r.error) || I18n.t("未知错误"));
  }
  return loadDataUrlImage(r.dataUrl);
}

async function exportCanvasOverviewPng(opts) {
  /* opts.fromAgent = 智能体工具路径（mtnode_app 的 export_canvas_png，见 app-nodes.js
     captureCanvasForAgent）：没有确认框也没有保存框，拍完回 PNG base64 由调用方落盘。
     页脚相机按钮不传参，保持确认 → 拍 → 保存框 → 打开所在目录交互。 */
  const o = opts || {};
  const fromAgent = !!o.fromAgent;
  if (!fromAgent && S.view === "agent") {
    toast(I18n.t("请先切换到画布"), "warn");
    return;
  }
  if (!S.wf) {
    if (fromAgent) throw new Error(I18n.t("当前没有打开的画布"));
    toast(I18n.t("当前没有打开的画布"), "err");
    return;
  }
  const bounds = canvasWorldBounds();
  if (!bounds) {
    if (fromAgent) throw new Error(I18n.t("当前没有可导出的画布内容"));
    toast(I18n.t("当前没有可导出的画布内容"), "warn");
    return;
  }
  /* 一次只拍一张：截图期间相机会被瓦片循环反复指定，重叠进来必然拍歪 */
  if (S._capturingCanvas) {
    const busy = I18n.t("正在生成总览图，请稍后重试。");
    if (fromAgent) throw new Error(busy);
    toast(busy, "warn");
    return;
  }
  if (!fromAgent) {
    const ok = await confirmDialog(
      I18n.t("将导出当前画布全部节点、连线与标注的高清总览图。生成时画面会短暂移动，完成后恢复你的视角。是否继续？"),
      { title: I18n.t("生成高清总览图") },
    );
    if (!ok) return;
  }

  const btn = $("#btnCanvasShot");
  if (btn) btn.disabled = true;
  const canvasEl = $("#canvas");
  const rq = $("#runQueue");
  const rqWasHidden = !rq || rq.hidden;
  const savedCam = { x: S.cam.x, y: S.cam.y, z: S.cam.z };
  const stEl = $("#saveState");
  let veil = null;
  S._capturingCanvas = true;
  if (typeof syncCanvasViewportCull === "function") syncCanvasViewportCull(true);
  try {
    if (typeof closeNodePopsExcept === "function") closeNodePopsExcept(null);
    if (rq) rq.hidden = true;
    if (canvasEl) canvasEl.classList.add("is-snapshot");
    const tip = $("#portTip");
    if (tip) tip.hidden = true;
    const helpTip = $("#nodeHelpTip");
    if (helpTip) helpTip.hidden = true;
    const ctxMenu = $("#ctx");
    if (ctxMenu) ctxMenu.style.display = "none";
    veil = document.createElement("div");
    veil.style.cssText =
      "position:fixed;inset:0;z-index:5000;background:transparent;cursor:wait";
    document.body.appendChild(veil);

    const pad = 72;
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const view = canvasEl.getBoundingClientRect();
    const planner =
      (typeof globalThis !== "undefined" && globalThis.MTCanvasTilePlan) ||
      (typeof window !== "undefined" && window.MTCanvasTilePlan) ||
      null;
    if (!planner || typeof planner.planCanvasCapture !== "function") {
      throw new Error(I18n.t("未知错误"));
    }
    const plan = planner.planCanvasCapture({
      bounds,
      viewportRect: {
        left: view.left,
        top: view.top,
        right: view.right,
        bottom: view.bottom,
        width: view.width,
        height: view.height,
      },
      dpr,
      camZMin: CAM_Z_MIN,
      camZMax: CAM_Z_MAX,
      maxPx: 16384,
      pad,
      inset: 16,
      fromAgent,
    });
    const total = plan.tiles.length;
    const pixW = plan.outPixW;
    const pixH = plan.outPixH;

    // 切到快照倍率后刷新连线与分组框，再等字体和图片解码完毕
    flushCamTransform();
    S.cam.z = plan.scale;
    S.cam.x = plan.tiles[0].camX;
    S.cam.y = plan.tiles[0].camY;
    applyTransform();
    if (typeof updateWires === "function") updateWires();
    if (typeof updateGroupFrames === "function") updateGroupFrames();
    if (document.fonts && document.fonts.ready) {
      await Promise.race([document.fonts.ready.catch(() => {}), new Promise((r) => setTimeout(r, 800))]);
    }
    await waitImagesDecoded(canvasEl, 2500);
    await settleCanvasFrame(canvasEl, 36);

    const out = document.createElement("canvas");
    out.width = pixW;
    out.height = pixH;
    const g = out.getContext("2d");
    if (!g) throw new Error(I18n.t("未知错误"));
    g.fillStyle = resolveSnapshotBgColor(canvasEl);
    g.fillRect(0, 0, pixW, pixH);

    const fpCanvas = document.createElement("canvas");
    let prevFp = null;
    let done = 0;

    for (const tile of plan.tiles) {
      if (tile.index > 0) {
        S.cam.z = plan.scale;
        S.cam.x = tile.camX;
        S.cam.y = tile.camY;
        applyTransform();
        if (typeof updateWires === "function") updateWires();
        await settleCanvasFrame(canvasEl, 28);
      }
      let img = await captureCanvasTile(tile.reqX, tile.reqY, tile.reqW, tile.reqH);
      const fp = tileFingerprint(img, fpCanvas);
      // 防合成器滞后：镜头移动后抓到与上一块完全一致的非纯色帧，多等一拍重抓一次
      if (tile.index > 0 && prevFp && !fp.solid && fp.hash && fp.hash === prevFp.hash) {
        await settleCanvasFrame(canvasEl, 90);
        img = await captureCanvasTile(tile.reqX, tile.reqY, tile.reqW, tile.reqH);
      }
      prevFp = tileFingerprint(img, fpCanvas);

      // 若实际抓回的位图密度与 dpr 偏差显著（如 Electron zoomFactor != 1），以实际像素比例裁切
      const measuredDprX = img.width / Math.max(1, tile.reqW);
      const measuredDprY = img.height / Math.max(1, tile.reqH);
      const useFracW = Math.abs(measuredDprX - dpr) > 0.02 ? tile.tw / Math.max(1, tile.reqW) : tile.srcFracW;
      const useFracH = Math.abs(measuredDprY - dpr) > 0.02 ? tile.th / Math.max(1, tile.reqH) : tile.srcFracH;
      const sw = Math.max(1, Math.min(img.width, Math.round(img.width * useFracW)));
      const sh = Math.max(1, Math.min(img.height, Math.round(img.height * useFracH)));
      g.drawImage(img, 0, 0, sw, sh, tile.dx, tile.dy, tile.dw, tile.dh);

      done += 1;
      if (stEl) {
        stEl.textContent = I18n.t("正在生成高清总览图 {cur}/{total}…", {
          cur: done,
          total,
        });
        if (done === 1) stEl.className = "warn";
      }
    }

    const blob = await new Promise((resolve, reject) => {
      out.toBlob((b) => (b ? resolve(b) : reject(new Error("png"))), "image/png");
    });

    /* 瓦片取完先撤标志，再恢复视角：恢复这一步回到常态（clampCam 生效） */
    S._capturingCanvas = false;
    S.cam.x = savedCam.x;
    S.cam.y = savedCam.y;
    S.cam.z = savedCam.z;
    applyTransform();
    if (canvasEl) canvasEl.classList.remove("is-snapshot");
    if (rq && !rqWasHidden) rq.hidden = false;
    if (stEl) {
      stEl.textContent = "";
      stEl.className = "";
    }
    if (veil && veil.parentNode) veil.parentNode.removeChild(veil);
    veil = null;

    if (fromAgent) {
      const shotBuf = await blob.arrayBuffer();
      return {
        ok: true,
        base64: bytesToBase64(new Uint8Array(shotBuf)),
        width: pixW,
        height: pixH,
      };
    }

    const dest = await window.api.fileSaveDialog({
      title: I18n.t("生成高清总览图"),
      defaultName: safeOverviewName(),
      filters: [{ name: I18n.t("PNG 图像"), extensions: ["png"] }],
    });
    if (!dest || !dest.path) {
      toast(I18n.t("已取消"), "warn");
      return;
    }
    const buf = await blob.arrayBuffer();
    const wr = await window.api.fileWriteBytes(dest.path, new Uint8Array(buf));
    if (wr && wr.ok === false) throw new Error(wr.error || I18n.t("保存失败"));
    toast(I18n.t("已保存总览图：") + dest.path, "ok");
    try {
      await window.api.shellShowItem(dest.path);
    } catch (_) {}
  } catch (e) {
    if (fromAgent) throw e;
    toast(I18n.t("生成总览图失败：") + ((e && e.message) || String(e)), "err");
  } finally {
    S._capturingCanvas = false;
    S.cam.x = savedCam.x;
    S.cam.y = savedCam.y;
    S.cam.z = savedCam.z;
    applyTransform();
    if (canvasEl) canvasEl.classList.remove("is-snapshot");
    if (rq && !rqWasHidden) rq.hidden = false;
    if (veil && veil.parentNode) veil.parentNode.removeChild(veil);
    if (btn) btn.disabled = false;
    renderStatus();
  }
}
