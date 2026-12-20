"use strict";
/* canvas-doc/canvas-tile-plan.js — 画布总览图纯几何瓦片规划内核
 * 渲染层 (<script> -> globalThis.MTCanvasTilePlan) 与 Node 测试共用同一份实现。
 * 解决的问题：
 *   1. fractional viewportRect (view.left / view.top) 与 main.js captureRect 取整产生的亚像素偏移；
 *   2. Windows 非整数 DPI (1.25 / 1.5 / 1.75) 下瓦片步长未对齐导致的 1–3px 接缝 / 重叠条；
 *   3. 小/中画布与 Agent 识图场景优先走单张直拍（0 拼接），仅超大画布才切瓦片；
 *   4. 所有瓦片目标像素区间严格首尾相接 (dx_next === dx_prev + dw_prev)，零缝零重叠。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.MTCanvasTilePlan = api;
})(typeof globalThis !== "undefined" ? globalThis : typeof window !== "undefined" ? window : this, function () {
  const EPS = 1e-4;

  function isNearInt(v) {
    return Math.abs(v - Math.round(v)) < EPS;
  }

  /** 求最小正整数步长 q，使 q * dpr 在浮点误差内为整数。 */
  function dprStepQuantum(dpr) {
    const d = Number(dpr);
    if (!isFinite(d) || d <= 0) return 1;
    if (isNearInt(d)) return 1;
    if (isNearInt(d * 2)) return 2;
    if (isNearInt(d * 4)) return 4;
    if (isNearInt(d * 8)) return 8;
    for (let q = 3; q <= 20; q++) {
      if (isNearInt(d * q)) return q;
    }
    return 20;
  }

  /**
   * 规划整图截图的视口安全裁切窗口、缩放倍率与瓦片列表。
   * @param {object} opts
   * @param {{minX:number,minY:number,maxX?:number,maxY?:number,w:number,h:number}} opts.bounds
   * @param {{left:number,top:number,right?:number,bottom?:number,width:number,height:number}} opts.viewportRect
   * @param {number} [opts.dpr=1]
   * @param {number} [opts.camZMin=0.1]
   * @param {number} [opts.camZMax=2.5]
   * @param {number} [opts.maxPx=16384]
   * @param {number} [opts.pad=72]
   * @param {number} [opts.inset=16]
   * @param {boolean} [opts.fromAgent=false]
   * @param {number} [opts.agentMaxPx=2800]
   * @param {number} [opts.agentMinSingleScale=0.45]
   * @param {number} [opts.userTargetScale=1.7]
   * @param {number} [opts.userMinSingleScale=1.0]
   */
  function planCanvasCapture(opts) {
    const o = opts || {};
    const bounds = o.bounds || { minX: 0, minY: 0, w: 1, h: 1 };
    const vr = o.viewportRect || { left: 0, top: 0, width: 800, height: 600 };
    const vrLeft = Number(vr.left) || 0;
    const vrTop = Number(vr.top) || 0;
    const vrW = Math.max(64, Number(vr.width) || 0);
    const vrH = Math.max(64, Number(vr.height) || 0);
    const vrRight = isFinite(Number(vr.right)) ? Number(vr.right) : vrLeft + vrW;
    const vrBottom = isFinite(Number(vr.bottom)) ? Number(vr.bottom) : vrTop + vrH;

    const dpr = Math.max(1, Number(o.dpr) || 1);
    const camZMin = Number(o.camZMin) > 0 ? Number(o.camZMin) : 0.1;
    const camZMax = Number(o.camZMax) > 0 ? Number(o.camZMax) : 2.5;
    const maxPx = Math.max(256, Math.floor(Number(o.maxPx) || 16384));
    const pad = Math.max(0, Number(o.pad != null ? o.pad : 72));
    const reqInset = Math.max(0, Number(o.inset != null ? o.inset : 16));
    const fromAgent = !!o.fromAgent;
    const agentMaxPx = Math.max(512, Math.floor(Number(o.agentMaxPx) || 2800));
    const agentMinSingleScale = Math.max(camZMin, Number(o.agentMinSingleScale) || 0.45);
    const userTargetScale = Math.min(camZMax, Math.max(camZMin, Number(o.userTargetScale) || 1.7));
    const userMinSingleScale = Math.max(camZMin, Number(o.userMinSingleScale) || 1.0);

    // 1. 自适应内缩 + 整数像素边界对齐，避开视口边框 / 滚动条 / 抗锯齿毛边
    const safeInset = Math.min(reqInset, Math.floor(Math.min(vrW, vrH) * 0.1));
    let capLeft = Math.ceil(vrLeft + safeInset);
    let capTop = Math.ceil(vrTop + safeInset);
    let capRight = Math.floor(vrRight - safeInset);
    let capBottom = Math.floor(vrBottom - safeInset);
    if (capRight - capLeft < 64) {
      capLeft = Math.ceil(vrLeft);
      capRight = Math.floor(vrRight);
    }
    if (capBottom - capTop < 64) {
      capTop = Math.ceil(vrTop);
      capBottom = Math.floor(vrBottom);
    }
    const safeW = Math.max(64, capRight - capLeft);
    const safeH = Math.max(64, capBottom - capTop);
    // 亚像素补偿：#canvas 原点到整数抓取框左上角的精确偏移
    const offsetX = capLeft - vrLeft;
    const offsetY = capTop - vrTop;

    const worldW = Math.max(1, Number(bounds.w) + pad * 2);
    const worldH = Math.max(1, Number(bounds.h) + pad * 2);
    const quantum = dprStepQuantum(dpr);
    const stepW = Math.max(1, Math.min(safeW, Math.floor(safeW / quantum) * quantum || safeW));
    const stepH = Math.max(1, Math.min(safeH, Math.floor(safeH / quantum) * quantum || safeH));

    // 2. 缩放倍率规划：优先单张直拍（0 拼接，按对齐后的 stepW/stepH 判定）
    const fitScale = Math.min(stepW / worldW, stepH / worldH);
    const maxCssDim = Math.max(1, Math.floor(maxPx / dpr));
    const effMaxPx = fromAgent ? Math.min(maxPx, agentMaxPx) : maxPx;
    const maxScaleByPx = Math.min(effMaxPx / (worldW * dpr), effMaxPx / (worldH * dpr));
    let scale;
    if (fromAgent) {
      if (fitScale >= agentMinSingleScale) {
        scale = Math.min(camZMax, userTargetScale, fitScale, maxScaleByPx);
      } else {
        scale = Math.min(camZMax, 1.0, maxScaleByPx);
      }
      scale = Math.max(camZMin, scale);
    } else {
      if (worldW * userTargetScale <= stepW && worldH * userTargetScale <= stepH) {
        scale = Math.min(userTargetScale, maxScaleByPx);
      } else if (fitScale >= userMinSingleScale) {
        // 小/中画布在 1.0× 以上即可整张装入视口：走单帧免拼接
        scale = Math.min(userTargetScale, fitScale, maxScaleByPx);
      } else {
        scale = Math.min(userTargetScale, maxScaleByPx);
      }
      scale = Math.max(camZMin, scale);
    }

    // 再次用安全极限封顶，确保绝不超过 maxPx 物理像素上限
    if (Math.ceil(worldW * scale) > maxCssDim) {
      scale = Math.max(0.05, maxCssDim / worldW);
    }
    if (Math.ceil(worldH * scale) > maxCssDim) {
      scale = Math.max(0.05, maxCssDim / worldH);
    }

    let outCssW = Math.max(1, Math.ceil(worldW * scale));
    let outCssH = Math.max(1, Math.ceil(worldH * scale));
    // 消除浮点 ceil 带来的 1px 尾边（若原本应单帧装下）
    if (worldW * scale <= stepW + 1e-6 && outCssW > stepW) outCssW = stepW;
    if (worldH * scale <= stepH + 1e-6 && outCssH > stepH) outCssH = stepH;
    while (Math.round(outCssW * dpr) > maxPx && outCssW > 1) outCssW -= 1;
    while (Math.round(outCssH * dpr) > maxPx && outCssH > 1) outCssH -= 1;
    const outPixW = Math.max(1, Math.round(outCssW * dpr));
    const outPixH = Math.max(1, Math.round(outCssH * dpr));
    const baseOriginX = -(Number(bounds.minX) - pad) * scale;
    const baseOriginY = -(Number(bounds.minY) - pad) * scale;

    // 3. 瓦片网格：目标像素区间严格首尾相接，零缝零重叠
    const tiles = [];
    for (let ty = 0; ty < outCssH; ty += stepH) {
      const th = Math.min(stepH, outCssH - ty);
      const dy = Math.round(ty * dpr);
      const dh = Math.max(1, Math.round((ty + th) * dpr) - dy);
      const alignedH = Math.ceil(th / quantum) * quantum;
      const reqH = alignedH <= safeH ? Math.max(1, alignedH) : Math.max(1, Math.min(safeH, Math.ceil(th)));
      const srcFracH = Math.min(1, th / reqH);

      for (let tx = 0; tx < outCssW; tx += stepW) {
        const tw = Math.min(stepW, outCssW - tx);
        const dx = Math.round(tx * dpr);
        const dw = Math.max(1, Math.round((tx + tw) * dpr) - dx);
        const alignedW = Math.ceil(tw / quantum) * quantum;
        const reqW = alignedW <= safeW ? Math.max(1, alignedW) : Math.max(1, Math.min(safeW, Math.ceil(tw)));
        const srcFracW = Math.min(1, tw / reqW);

        tiles.push({
          index: tiles.length,
          tx,
          ty,
          tw,
          th,
          reqX: capLeft,
          reqY: capTop,
          reqW,
          reqH,
          camX: baseOriginX - tx + offsetX,
          camY: baseOriginY - ty + offsetY,
          dx,
          dy,
          dw,
          dh,
          srcFracW,
          srcFracH,
        });
      }
    }

    return {
      scale,
      dpr,
      quantum,
      pad,
      inset: safeInset,
      singleShot: tiles.length === 1,
      capLeft,
      capTop,
      safeW,
      safeH,
      offsetX,
      offsetY,
      outCssW,
      outCssH,
      outPixW,
      outPixH,
      tiles,
    };
  }

  return {
    dprStepQuantum,
    planCanvasCapture,
  };
});
