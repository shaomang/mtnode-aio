"use strict";
/* ============================================================================
 * renderer/app-director-nle.js — 主流级轻量多轨磁吸剪辑台
 * ----------------------------------------------------------------------------
 * 核心能力：
 *   · 默认精简 3 轨（顶端注释轨 / V1 视频 / A1 音频），拖至上下边界自动新建视频/音频轨
 *   · 未生成视频的段落内嵌分镜分段，支持拖拽分隔线/右侧精准调时与文字编辑（绝不重叠后段）
 *   · 无重建 DOM 的实时对数缩放滑块 + Ctrl+滚轮锚定缩放 + 全片适应 (Shift+Z)
 *   · 同轨严格防重叠 + 可选中阴影空隙（删除等价波纹前移）
 *   · 拖拉群选框 (.dr-nle-marquee) + Ctrl/Shift 多选 + 群体拖动 / 批量删除
 *   · 文本标签支持「预览显示」开关，预览区左上角黑边白字叠加显示
 *   · 类指数分段浮点倍速控制（0.1x ~ 16x，1x 附近 0.1x，2x 后 0.5x，4x 后 1x，8x 后 2x）
 *   · 点击片段无内置冗余按钮（分割/复制/删除走工具栏、右键菜单与快捷键）
 * ========================================================================== */
(function () {
  const C = () => window.MTDirectorCore;
  const E = () => window.MTDirectorEngine;
  const ST = () => window.MTDirectorStudio;
  const api = () => window.api || {};

  const LS_TOP_RATIO = "mtnode_dr_nle_top_ratio";
  const LS_BIN_W = "mtnode_dr_nle_bin_w";
  const LS_INSP_W = "mtnode_dr_nle_insp_w";

  const DEFAULT_TOP_RATIO = 0.46;
  const DEFAULT_BIN_W = 308;
  const DEFAULT_INSP_W = 280;

  function readStoredNum(key, fallback, min, max) {
    try {
      const v = Number(localStorage.getItem(key));
      if (Number.isFinite(v)) return Math.max(min, Math.min(max, v));
    } catch (_) {}
    return fallback;
  }

  function writeStoredNum(key, val) {
    try { localStorage.setItem(key, String(val)); } catch (_) {}
  }

  const nle = {
    tool: "select", // select | razor
    snap: true,
    pxPerSec: 48,
    playheadSec: 0,
    playing: false,
    fullscreen: false,
    nativeFsOwned: false,
    nativeFsActive: false,
    pendingRerenderAfterFs: false,
    fsBound: false,
    stageEl: null,
    rafId: 0,
    lastTs: 0,
    selectedClipId: "",
    selectedClipIds: new Set(),
    selectedSubShotId: "",
    selectedGap: null, // { trackId, startSec, endSec, durationSec }
    binTab: "shots", // shots | assets | audio
    binQuery: "",
    expandedBinKey: "",
    aspectOverride: "",
    undoStack: [],
    redoStack: [],
    snapGuideSec: null,
    razorHoverSec: null,
    activeVideoPath: "",
    audioEls: new Map(),
    mediaDurCache: new Map(),
    mediaDurPending: new Map(),
    waveDataCache: new Map(),
    waveDataPending: new Map(),
    waveRafId: 0,
    keyBound: false,
    ctxRef: null,
    dragState: null,
    draggingBinItem: null,
    topRatio: readStoredNum(LS_TOP_RATIO, DEFAULT_TOP_RATIO, 0.2, 0.78),
    binWidth: readStoredNum(LS_BIN_W, DEFAULT_BIN_W, 220, 500),
    inspWidth: readStoredNum(LS_INSP_W, DEFAULT_INSP_W, 220, 460),
    lastViewportW: 920,
    scrollLeft: 0,
    scrollTop: 0,
    pendingScrollLeft: null,
    zoomRefs: null,
  };

  function el(tag, cls, txt) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt != null) n.textContent = txt;
    return n;
  }

  function mediaUrlOf(p) {
    if (!p) return "";
    try {
      if (api().toFileUrl) return api().toFileUrl(p);
    } catch (_) {}
    return p;
  }

  function makeThumbImg(p, opts) {
    const st = ST();
    if (st && typeof st.createThumbImg === "function") return st.createThumbImg(p, opts);
    const o = opts && typeof opts === "object" ? opts : {};
    const img = document.createElement("img");
    img.loading = "lazy";
    img.decoding = "async";
    const segs = String(p || "").replace(/\\/g, "/").split("/").filter(Boolean).map((s) => encodeURIComponent(s)).join("/");
    const isVid = /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(String(p || ""));
    img.src = `mtnode-thumb://${isVid ? "video" : "img"}/${segs}?e=${Number(o.edge) || 280}`;
    img.onerror = () => {
      if (!isVid && !img.dataset.fb) {
        img.dataset.fb = "1";
        const fb = mediaUrlOf(p);
        if (fb && fb !== img.src) { img.src = fb; return; }
      }
      if (o.container && o.fallbackText !== undefined) {
        img.remove();
        o.container.textContent = String(o.fallbackText || "");
      } else {
        img.style.display = "none";
      }
    };
    return img;
  }

  function makeAutoTa(cls, opts) {
    const st = ST();
    if (st && typeof st.createAutoTextarea === "function") return st.createAutoTextarea(cls, opts);
    const o = opts && typeof opts === "object" ? opts : {};
    const ta = document.createElement("textarea");
    ta.className = cls || "dr-textarea sm dr-auto-ta";
    ta.rows = Number(o.rows) > 0 ? Number(o.rows) : 2;
    if (o.placeholder) ta.placeholder = o.placeholder;
    if (o.value !== undefined) ta.value = String(o.value == null ? "" : o.value);
    return ta;
  }

  function ensureTimeline(chapter, work) {
    if (!chapter.timeline || !Array.isArray(chapter.timeline.tracks)) {
      chapter.timeline = C().createDefaultTimeline(work && work.look);
    }
    return chapter.timeline;
  }

  function isImgPath(p) {
    return /\.(png|jpe?g|webp|bmp|gif|avif|svg)$/i.test(String(p || ""));
  }

  function isAudPath(p) {
    return /\.(wav|mp3|m4a|flac|ogg|aac)$/i.test(String(p || ""));
  }

  function isVidPath(p) {
    return /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(String(p || ""));
  }

  function normSpeed(v) {
    if (C() && typeof C().normalizeSpeed === "function") return C().normalizeSpeed(v);
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return 1;
    return Math.round(Math.max(0.1, Math.min(16, n)) * 1000) / 1000;
  }

  function getKnownMediaDuration(p, asset) {
    const key = String(p || "").trim();
    if (key && nle.mediaDurCache.has(key)) {
      const cached = Number(nle.mediaDurCache.get(key));
      if (cached > 0) return cached;
    }
    if (asset && typeof asset === "object") {
      const d1 = Number(asset.durationSec);
      if (d1 > 0) return C().round3(d1);
      const d2 = Number(asset.audioProfile && asset.audioProfile.durationSec);
      if (d2 > 0) return C().round3(d2);
    }
    return 0;
  }

  function probeMediaDurationViaElement(p) {
    return new Promise((resolve) => {
      const url = mediaUrlOf(p);
      if (!url) { resolve(0); return; }
      const isAud = isAudPath(p);
      const elMedia = isAud ? new Audio() : document.createElement("video");
      elMedia.preload = "metadata";
      let done = false;
      const finish = (val) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        elMedia.onloadedmetadata = null;
        elMedia.onerror = null;
        try { elMedia.removeAttribute("src"); elMedia.load(); } catch (_) {}
        resolve(Number.isFinite(val) && val > 0 ? C().round3(val) : 0);
      };
      const timer = setTimeout(() => finish(0), 4000);
      elMedia.onloadedmetadata = () => finish(elMedia.duration);
      elMedia.onerror = () => finish(0);
      elMedia.src = url;
    });
  }

  function probeMediaDuration(p) {
    const key = String(p || "").trim();
    if (!key) return Promise.resolve(0);
    if (nle.mediaDurCache.has(key)) return Promise.resolve(nle.mediaDurCache.get(key));
    if (nle.mediaDurPending.has(key)) return nle.mediaDurPending.get(key);
    const pr = (async () => {
      let dur = 0;
      if (api().mediaMeta) {
        try {
          const metas = await api().mediaMeta([key]);
          const m = Array.isArray(metas) ? metas[0] : null;
          if (m && m.ok && Number(m.durationSec) > 0) dur = C().round3(Number(m.durationSec));
        } catch (_) {}
      }
      if (!(dur > 0) && (isAudPath(key) || isVidPath(key))) {
        dur = await probeMediaDurationViaElement(key);
      }
      if (dur > 0) nle.mediaDurCache.set(key, dur);
      nle.mediaDurPending.delete(key);
      return dur;
    })();
    nle.mediaDurPending.set(key, pr);
    return pr;
  }

  function probeMediaDurationsBatch(paths, onUpdated) {
    const missing = Array.from(new Set((paths || []).map((x) => String(x || "").trim()).filter((p) => p && (isAudPath(p) || isVidPath(p)) && !nle.mediaDurCache.has(p))));
    if (!missing.length) return;
    (async () => {
      let updated = false;
      if (api().mediaMeta) {
        try {
          const metas = await api().mediaMeta(missing);
          if (Array.isArray(metas)) {
            for (const m of metas) {
              if (m && m.ok && m.path && Number(m.durationSec) > 0) {
                nle.mediaDurCache.set(String(m.path).trim(), C().round3(Number(m.durationSec)));
                updated = true;
              }
            }
          }
        } catch (_) {}
      }
      const stillMissing = missing.filter((p) => !nle.mediaDurCache.has(p));
      for (const p of stillMissing) {
        const d = await probeMediaDuration(p);
        if (d > 0) updated = true;
      }
      if (updated && typeof onUpdated === "function") onUpdated();
    })();
  }

  function numOr(v, fb) {
    const n = Number(v);
    return Number.isFinite(n) ? n : fb;
  }

  function fmtVolumeDb(vol) {
    const v = Math.max(0, Number(vol) || 0);
    if (v <= 0.001) return "-∞ dB";
    const db = 20 * Math.log10(v);
    if (Math.abs(db) < 0.05) return "0.0 dB";
    return `${db > 0 ? "+" : ""}${db.toFixed(1)} dB`;
  }

  // dB 感知音量曲线（0..2.0 对应 -∞ dB..+6.0 dB，1.0 = 0.0 dB 落在 0.34）
  function volToNormY(vol) {
    const v = Math.max(0, Math.min(2.0, Number.isFinite(Number(vol)) ? Number(vol) : 1));
    if (v >= 1.0) {
      return 0.34 - ((v - 1.0) / 1.0) * 0.24; // 1.0 -> 0.34, 2.0 -> 0.10
    }
    return 0.92 - Math.sqrt(v) * 0.58; // 0 -> 0.92, 0.25 -> 0.63, 1.0 -> 0.34
  }

  function normYToVol(normY) {
    const ny = Math.max(0.10, Math.min(0.92, Number(normY) || 0.34));
    let v;
    if (ny <= 0.34) {
      v = 1.0 + ((0.34 - ny) / 0.24) * 1.0;
    } else {
      const t = (0.92 - ny) / 0.58;
      v = t * t;
    }
    return Math.round(Math.max(0, Math.min(2.0, v)) * 100) / 100;
  }

  function volToGainY(vol, heightPx) {
    const h = Math.max(18, Number(heightPx) || 46);
    return Math.round(volToNormY(vol) * h);
  }

  // 高密度 Peak + RMS 双包络（150 桶/秒，各 1 字节 Uint8Array）
  function computeWaveEnvelope(audioBuf) {
    const dur = Math.max(0.01, Number(audioBuf.duration) || 0.01);
    const count = Math.max(512, Math.min(65536, Math.ceil(dur * 150)));
    const peaks = new Uint8Array(count);
    const rms = new Uint8Array(count);
    const chs = [];
    for (let i = 0; i < audioBuf.numberOfChannels; i++) chs.push(audioBuf.getChannelData(i));
    const len = audioBuf.length || 0;
    if (!len || !chs.length) return { peaks, rms, count, duration: dur };
    const per = len / count;
    for (let i = 0; i < count; i++) {
      const s = Math.floor(i * per);
      const e = i === count - 1 ? len : Math.max(s + 1, Math.floor((i + 1) * per));
      let peak = 0;
      let sumSq = 0;
      let n = 0;
      const step = e - s > 2048 ? Math.floor((e - s) / 1024) : 1;
      for (let c = 0; c < chs.length; c++) {
        const d = chs[c];
        for (let j = s; j < e; j += step) {
          const v = d[j];
          const a = v < 0 ? -v : v;
          if (a > peak) peak = a;
          sumSq += v * v;
          n++;
        }
      }
      const rVal = n > 0 ? Math.sqrt(sumSq / n) : 0;
      peaks[i] = Math.min(255, Math.round(Math.min(1, peak) * 255));
      rms[i] = Math.min(255, Math.round(Math.min(1, rVal) * 255));
    }
    return { peaks, rms, count, duration: dur };
  }

  function loadAudioWaveData(p) {
    const key = String(p || "").trim();
    if (!key) return Promise.resolve(null);
    if (nle.waveDataCache.has(key)) return Promise.resolve(nle.waveDataCache.get(key));
    if (nle.waveDataPending.has(key)) return nle.waveDataPending.get(key);
    const pr = (async () => {
      try {
        if (!api().fileReadAudio) return null;
        const rd = await api().fileReadAudio(key, 256 * 1024 * 1024);
        if (!rd || !rd.ok || !rd.bytes || !rd.bytes.length) return null;
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        const buf = rd.bytes.buffer.slice(rd.bytes.byteOffset, rd.bytes.byteOffset + rd.bytes.byteLength);
        const ac = new AC();
        const ab = await ac.decodeAudioData(buf);
        const env = computeWaveEnvelope(ab);
        try { ac.close(); } catch (_) {}
        nle.waveDataCache.set(key, env);
        if (env.duration > 0 && !nle.mediaDurCache.has(key)) {
          nle.mediaDurCache.set(key, C().round3(env.duration));
        }
        return env;
      } catch (_) {} finally {
        nle.waveDataPending.delete(key);
      }
      return null;
    })();
    nle.waveDataPending.set(key, pr);
    return pr;
  }

  // 视口虚拟化 1:1 物理像素波形 + Canvas 整数像素音量增益线（永不模糊）
  function drawAudioClipWaveform(clipEl, entry, clip, tr, lanesWrap, opts) {
    if (!clipEl || !clip) return;
    const canvas = clipEl.querySelector(".dr-nle-clip-wave");
    if (!canvas) return;
    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    const px = Math.max(0.1, Number(nle.pxPerSec) || 48);
    const clipLeft = (Number(clip.timelineStartSec) || 0) * px;
    const clipW = Math.max(6, (Number(clip.durationSec) || 0) * px);
    const cssH = Math.max(20, clipEl.clientHeight || 46);

    const scrollLeft = lanesWrap ? lanesWrap.scrollLeft : 0;
    const viewW = (lanesWrap && lanesWrap.clientWidth) ? lanesWrap.clientWidth : Math.max(clipW, 1200);
    const overscan = 64;
    const visStart = Math.max(0, Math.floor(scrollLeft - clipLeft - overscan));
    const visEnd = Math.min(Math.ceil(clipW), Math.ceil(scrollLeft + viewW - clipLeft + overscan));
    if (visEnd <= visStart) {
      canvas.style.display = "none";
      return;
    }
    canvas.style.display = "block";
    const visW = Math.max(1, visEnd - visStart);
    const W = Math.max(1, Math.round(visW * dpr));
    const H = Math.max(1, Math.round(cssH * dpr));

    canvas.style.left = `${visStart}px`;
    canvas.style.top = "0px";
    canvas.style.width = `${visW}px`;
    canvas.style.height = `${cssH}px`;
    if (canvas.width !== W) canvas.width = W;
    if (canvas.height !== H) canvas.height = H;

    const g = canvas.getContext("2d");
    if (!g) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W, H);

    const cs = getComputedStyle(document.documentElement);
    const cGreen = (cs.getPropertyValue("--green") || "#34d399").trim();
    const cMuted = (cs.getPropertyValue("--muted") || "#94a3b8").trim();
    const cOrange = (cs.getPropertyValue("--orange") || "#fb923c").trim();
    const cRed = (cs.getPropertyValue("--red") || "#f87171").trim();

    const isMuted = !!(clip.muted || (tr && tr.muted));
    const clipVol = Math.max(0, Math.min(2.0, numOr(clip.volume, 1)));
    const trVol = tr ? Math.max(0, Math.min(2.0, numOr(tr.volume, 1))) : 1;
    const hasKfs = Array.isArray(clip.volumeKeyframes) && clip.volumeKeyframes.length > 0;
    const colClipVolAt = (localSec) => (hasKfs ? C().evaluateClipVolumeAt(clip, localSec) : clipVol);

    // Bcut/剪映风格：底部整流 Peak + RMS 双层逐物理像素列波形（实时反映动态音量包络）
    const baseY = H;
    const usableH = Math.max(8, H - Math.round(3 * dpr));
    if (entry && entry.peaks && entry.count > 0) {
      const srcDur = Math.max(0.01, Number(entry.duration) || Number(clip.sourceDurationSec) || Number(clip.durationSec) || 1);
      const srcIn = Math.max(0, Number(clip.sourceInSec) || 0);
      const speed = normSpeed(clip.speed);
      const bucketsPerSec = entry.count / srcDur;
      const peakArr = entry.peaks;
      const rmsArr = entry.rms;
      const lastIdx = entry.count - 1;

      const peakYs = new Float32Array(W);
      const rmsYs = new Float32Array(W);
      const hotFlags = new Uint8Array(W); // 0=normal, 1=orange, 2=red

      for (let x = 0; x < W; x++) {
        const localCssX = visStart + x / dpr;
        const localCssX2 = visStart + (x + 1) / dpr;
        const t0 = srcIn + (localCssX / px) * speed;
        const t1 = srcIn + (localCssX2 / px) * speed;
        const f0 = Math.max(0, Math.min(lastIdx, t0 * bucketsPerSec));
        const f1 = Math.max(f0, Math.min(lastIdx, t1 * bucketsPerSec));

        let pVal = 0;
        let rVal = 0;
        const i0 = Math.floor(f0);
        const i1 = Math.floor(f1);
        if (i1 <= i0) {
          // 放大超过桶密度：线性插值消除锯齿阶梯
          const frac = f0 - i0;
          const j = Math.min(lastIdx, i0 + 1);
          pVal = (peakArr[i0] * (1 - frac) + peakArr[j] * frac) / 255;
          rVal = (rmsArr[i0] * (1 - frac) + rmsArr[j] * frac) / 255;
        } else {
          for (let k = i0; k <= i1; k++) {
            const pk = peakArr[k];
            if (pk > pVal) pVal = pk;
            const rm = rmsArr[k];
            if (rm > rVal) rVal = rm;
          }
          pVal /= 255;
          rVal /= 255;
        }

        const cVol = colClipVolAt(localCssX / px);
        const colEffVol = isMuted ? 0.14 : Math.max(0, Math.min(2.0, cVol * trVol));
        const sp = pVal * colEffVol;
        const sr = rVal * colEffVol;
        const pH = Math.min(usableH, Math.round(Math.min(1, sp) * usableH));
        const rH = Math.min(pH, Math.round(Math.min(1, sr) * usableH));
        peakYs[x] = baseY - pH;
        rmsYs[x] = baseY - rH;
        if (!isMuted) {
          if (sp > 1.25) hotFlags[x] = 2;
          else if (sp > 1.0) hotFlags[x] = 1;
        }
      }

      // 外层 Peak 轮廓体
      g.fillStyle = isMuted ? cMuted : cGreen;
      g.globalAlpha = isMuted ? 0.24 : 0.34;
      for (let x = 0; x < W; x++) {
        const y = peakYs[x];
        if (y < baseY) g.fillRect(x, y, 1, baseY - y);
      }

      // 内层 RMS 能量体
      g.globalAlpha = isMuted ? 0.34 : 0.72;
      for (let x = 0; x < W; x++) {
        const y = rmsYs[x];
        if (y < baseY) g.fillRect(x, y, 1, baseY - y);
      }

      // 顶部 1 物理像素 Peak 锐利包络描边 + 削波标红/橙
      g.globalAlpha = isMuted ? 0.45 : 0.92;
      for (let x = 0; x < W; x++) {
        const y = peakYs[x];
        if (y >= baseY) continue;
        g.fillStyle = hotFlags[x] === 2 ? cRed : hotFlags[x] === 1 ? cOrange : (isMuted ? cMuted : cGreen);
        const hEdge = hotFlags[x] > 0 ? Math.max(2, Math.round(2 * dpr)) : 1;
        g.fillRect(x, y, 1, Math.min(baseY - y, hEdge));
      }
    }

    // 整数物理像素 0 dB 参考虚线（当当前音量或任一关键帧偏离 1.0 时提示）
    const activeGain = !!(opts && opts.activeGain);
    const showZeroRef = hasKfs
      ? clip.volumeKeyframes.some((k) => k && Math.abs(numOr(k.v, 1) - 1.0) > 0.01)
      : Math.abs(clipVol - 1.0) > 0.01;
    if (showZeroRef) {
      const y0 = Math.round(volToNormY(1.0) * H);
      g.fillStyle = cMuted;
      g.globalAlpha = 0.42;
      for (let x = 0; x < W; x += 6) g.fillRect(x, y0, 3, 1);
    }

    // 整数物理像素音量增益线 / 动态关键帧折线（1px 实体线 + 1px 暗描边，任意 DPI 锐利不糊）
    const lineH = activeGain ? Math.max(2, Math.round(1.5 * dpr)) : 1;
    const yCurve = new Int32Array(W);
    for (let x = 0; x < W; x++) {
      const vAt = hasKfs ? colClipVolAt((visStart + x / dpr) / px) : clipVol;
      yCurve[x] = Math.max(1, Math.min(H - 2, Math.round(volToNormY(vAt) * H)));
    }
    // 暗描边提升波形上的对比度
    g.fillStyle = "rgba(0,0,0,0.65)";
    g.globalAlpha = 1;
    for (let x = 0; x < W; x++) {
      const y = yCurve[x];
      const yPrev = x > 0 ? yCurve[x - 1] : y;
      const yTop = Math.min(y, yPrev);
      const yBot = Math.max(y, yPrev);
      g.fillRect(x, yBot + lineH, 1, 1);
      if (yBot > yTop) g.fillRect(x, yTop + lineH, 1, yBot - yTop);
    }

    if (isMuted) {
      g.fillStyle = cMuted;
      g.globalAlpha = 0.78;
      for (let x = 0; x < W; x++) {
        if ((x % 8) >= 4) continue;
        const y = yCurve[x];
        const yPrev = x > 0 ? yCurve[x - 1] : y;
        const yTop = Math.min(y, yPrev);
        const yBot = Math.max(y, yPrev);
        g.fillRect(x, yTop, 1, (yBot - yTop) + lineH);
      }
    } else {
      g.fillStyle = activeGain ? cOrange : "rgba(255,255,255,0.94)";
      g.globalAlpha = 1;
      for (let x = 0; x < W; x++) {
        const y = yCurve[x];
        const yPrev = x > 0 ? yCurve[x - 1] : y;
        const yTop = Math.min(y, yPrev);
        const yBot = Math.max(y, yPrev);
        g.fillRect(x, yTop, 1, (yBot - yTop) + lineH);
      }
    }
    g.globalAlpha = 1;
  }

  function sampleTrackLevelAt(tl, trackId, sec) {
    const tr = (tl.tracks || []).find((t) => t && t.id === trackId);
    if (!tr || tr.muted) return 0;
    const trVol = numOr(tr.volume, 1);
    let level = 0;
    for (const c of (tl.clips || [])) {
      if (!c || c.trackId !== trackId || c.kind !== "audio" || c.muted || !c.path) continue;
      const st = Number(c.timelineStartSec) || 0;
      const ed = st + Math.max(0.05, Number(c.durationSec) || 0);
      if (sec < st || sec >= ed) continue;
      const entry = nle.waveDataCache.get(c.path);
      if (!entry || !entry.peaks || !entry.count) continue;
      const srcDur = Math.max(0.01, Number(entry.duration) || 1);
      const localSec = Math.max(0, sec - st);
      const tSrc = (Number(c.sourceInSec) || 0) + localSec * normSpeed(c.speed);
      const idx = Math.max(0, Math.min(entry.count - 1, Math.floor((tSrc / srcDur) * entry.count)));
      const clipVol = C().evaluateClipVolumeAt(c, localSec);
      const pk = (entry.peaks[idx] / 255) * clipVol * trVol;
      if (pk > level) level = pk;
    }
    return Math.max(0, Math.min(1, level));
  }

  function scheduleWaveRepaint() {
    if (nle.waveRafId) return;
    nle.waveRafId = requestAnimationFrame(() => {
      nle.waveRafId = 0;
      const zr = nle.zoomRefs;
      const ctx = nle.ctxRef;
      if (!zr || !zr.inner || !zr.inner.isConnected || !ctx || !ctx.chapter) return;
      const tl = ensureTimeline(ctx.chapter, ctx.project);
      zr.inner.querySelectorAll(".dr-nle-clip.kind-audio[data-clip-id]").forEach((clipEl) => {
        const cid = clipEl.dataset.clipId;
        const c = (tl.clips || []).find((x) => x && x.id === cid);
        if (!c) return;
        const tr = (tl.tracks || []).find((t) => t && t.id === c.trackId);
        const activeGain = !!clipEl.querySelector(".dr-nle-vol-overlay.dragging, .dr-nle-vol-hit-path:hover, .dr-nle-vol-kf:hover, .dr-nle-vol-hit.dragging, .dr-nle-vol-hit:hover");
        drawAudioClipWaveform(clipEl, c.path ? nle.waveDataCache.get(c.path) : null, c, tr, zr.lanesWrap, { activeGain });
      });
    });
  }

  function findShotForClip(chapter, clip) {
    if (!chapter || !clip || !clip.fromShotId) return null;
    return (chapter.shots || []).find((s) => s && s.id === clip.fromShotId) || null;
  }

  function getTrackHeightPx(tr) {
    if (!tr) return 52;
    const defH = tr.kind === "text" ? 26 : tr.kind === "audio" ? 56 : 52;
    if (tr.height !== undefined && Number(tr.height) > 0 && C().clampTrackHeightPx) {
      return C().clampTrackHeightPx(tr.kind, tr.height) || defH;
    }
    return defH;
  }

  function normPathKey(p) {
    return String(p || "").replace(/\\/g, "/").trim().toLowerCase();
  }

  function findAudioAssetByPath(project, chapter, mediaPath) {
    const key = normPathKey(mediaPath);
    if (!key) return null;
    const list = []
      .concat((chapter && Array.isArray(chapter.assets)) ? chapter.assets : [])
      .concat((project && project.global && Array.isArray(project.global.assets)) ? project.global.assets : [])
      .filter(Boolean);
    return list.find((a) => {
      if (!a) return false;
      if (normPathKey(a.mediaPath) === key) return true;
      if (Array.isArray(a.refGallery) && a.refGallery.some((g) => g && normPathKey(g.path) === key)) return true;
      return false;
    }) || null;
  }

  function resolveClipVocalInfo(clip, project, chapter) {
    if (!clip || clip.kind !== "audio") return { isVocal: false, cues: [], aligned: false, asset: null };
    const asset = findAudioAssetByPath(project, chapter, clip.path);
    const ap = asset && asset.audioProfile && typeof asset.audioProfile === "object" ? asset.audioProfile : null;
    const hasClipCues = Array.isArray(clip.lyricsCues) && clip.lyricsCues.length > 0;
    const hasAssetCues = !!(ap && Array.isArray(ap.lyricsCues) && ap.lyricsCues.length > 0);
    const isAssetVocalBgm = !!(ap && ap.role === "bgm" && ap.instrumental === false);
    const isVocal = clip.isVocal === true
      ? true
      : clip.isVocal === false
        ? false
        : (isAssetVocalBgm || hasClipCues || hasAssetCues);
    // 严格规范：歌词轨只允许显示具备显式起止时间戳的已对轨 lyricsCues，严禁读取或估算提示词 audioProfile.lyrics
    const rawCues = hasClipCues ? clip.lyricsCues : (hasAssetCues ? ap.lyricsCues : []);
    const cues = C().normalizeLyricsCues ? C().normalizeLyricsCues(rawCues, Number(clip.sourceDurationSec) > 0 ? Number(clip.sourceDurationSec) : undefined) : rawCues;
    return {
      isVocal,
      cues,
      aligned: cues.length > 0 && (!!clip.lyricsAligned || hasAssetCues),
      asset,
    };
  }

  function hasVocalClipsOnTrack(tr, tl, project, chapter) {
    if (!tr || tr.kind !== "audio") return false;
    return (tl.clips || []).some((c) => c && c.trackId === tr.id && resolveClipVocalInfo(c, project, chapter).isVocal);
  }

  function vocalSeedFromAsset(asset) {
    const ap = asset && asset.audioProfile && typeof asset.audioProfile === "object" ? asset.audioProfile : null;
    if (!ap || ap.role !== "bgm" || ap.instrumental !== false) return {};
    const out = { isVocal: true };
    if (Array.isArray(ap.lyricsCues) && ap.lyricsCues.length) {
      out.lyricsCues = C().clone(ap.lyricsCues);
      out.lyricsAligned = true;
    }
    return out;
  }

  function buildLyricsMcpPrompt(project, chapter, clip) {
    const srcDur = Number(clip.sourceDurationSec) > 0 ? Number(clip.sourceDurationSec).toFixed(3) : "未知（请先探测音频时长）";
    return [
      `# MTNode 对轨歌词写入任务（MCP: \`mtnode_director\`）`,
      ``,
      `请为下方音频片段生成或整理**带精确起止时间戳**的歌词，并严格通过 \`mtnode_director\` 的 \`timeline_lyrics_set\` 写入 MTNode。`,
      `**硬规则：严禁使用提示词文本估算时间；每条 cue 必须包含显式 \`startSec\` 和 \`endSec\`（源音频 0.000s 坐标系、毫秒精度、严格递增且无重叠、不超过音频原长）。**`,
      ``,
      `## 精确标识（原样透传）`,
      `- workId: \`${project.id}\`（${project.name || ""}）`,
      `- chapterId: \`${chapter.id}\`（${chapter.title || ""}）`,
      `- clipId: \`${clip.id}\`（${clip.label || "音频"}）`,
      `- audioPath: \`${clip.path || ""}\``,
      `- sourceDurationSec: \`${srcDur}\``,
      ``,
      `## 调用示例`,
      "```json",
      JSON.stringify({
        action: "timeline_lyrics_set",
        workId: project.id,
        chapterId: chapter.id,
        clipId: clip.id,
        data: {
          timebase: "source",
          mode: "replace",
          syncAsset: true,
          cues: [
            { startSec: 1.2, endSec: 4.5, text: "第一句歌词" },
            { startSec: 4.8, endSec: 8.1, text: "第二句歌词" },
          ],
        },
      }, null, 2),
      "```",
    ].join("\n");
  }

  async function runLyricsAlignForClip(clip, tl, ctx) {
    const { project, chapter, saveProject, rerender, notify } = ctx;
    if (!clip || !clip.path) { notify("该片段暂无音频文件", "warn"); return false; }
    if (!api().directorAlignLyrics) { notify("主进程未提供歌词对轨接口", "err"); return false; }
    const vInfo = resolveClipVocalInfo(clip, project, chapter);
    const ap = vInfo.asset && vInfo.asset.audioProfile && typeof vInfo.asset.audioProfile === "object" ? vInfo.asset.audioProfile : null;
    // 仅作为本地语音 ASR 的参考词表以强制对齐真实时间戳，绝不直接把提示词放上歌词轨
    const refScript = String((ap && ap.lyrics) || "").trim();
    notify(refScript ? "正在调用本地语音引擎强制对齐真实人声时间戳…" : "正在识别人声并提取歌词时间轴…", "ok");
    const r = await api().directorAlignLyrics({ file: clip.path, lyrics: refScript });
    if (!r || !r.ok) {
      notify((r && r.error) || "歌词对轨失败", "err");
      return false;
    }
    const cues = Array.isArray(r.cues) ? r.cues : [];
    if (!cues.length) {
      notify(r.warning || "未识别到可用人声歌词时间轴", "warn");
      return false;
    }
    const vRes = C().validateLyricsCues ? C().validateLyricsCues(cues, Number(clip.sourceDurationSec) > 0 ? Number(clip.sourceDurationSec) : undefined) : { ok: true, cues };
    if (!vRes.ok) {
      notify("对齐结果未通过时间戳校验：" + vRes.error, "err");
      return false;
    }
    pushUndo(tl);
    const patchRes = applyLocalOp({
      type: "update_clip",
      clipId: clip.id,
      isVocal: true,
      lyricsCues: vRes.cues,
      lyricsAligned: true,
    });
    if (!patchRes || !patchRes.ok) {
      nle.undoStack.pop();
      notify((patchRes && patchRes.error) || "写入对轨歌词失败", "err");
      return false;
    }
    if (vInfo.asset) {
      if (!vInfo.asset.audioProfile || typeof vInfo.asset.audioProfile !== "object") {
        vInfo.asset.audioProfile = C().createDefaultAudioProfile({ role: "bgm", instrumental: false });
      }
      vInfo.asset.audioProfile.lyricsCues = C().clone(vRes.cues);
    }
    saveProject();
    rerender();
    notify(`歌词已精准对轨（${vRes.cues.length} 句）`, "ok");
    return true;
  }

  function paintLyricsSpanCues(spanEl, clip, cues, px, playheadSec, onSeek) {
    if (!spanEl || !clip) return;
    spanEl.innerHTML = "";
    spanEl.style.left = `${(Number(clip.timelineStartSec) || 0) * px}px`;
    spanEl.style.width = `${Math.max(1, (Number(clip.durationSec) || 0) * px)}px`;
    const projCues = C().projectClipLyricsToTimeline ? C().projectClipLyricsToTimeline(clip, cues) : [];
    if (!projCues.length) {
      spanEl.appendChild(el("div", "dr-nle-lyrics-empty", "待写入时间戳歌词（禁用提示词估算 · 可用 MCP / SRT / 语音对轨）"));
      return;
    }
    projCues.forEach((qc) => {
      const relLeft = Math.max(0, (qc.timelineStartSec - clip.timelineStartSec) * px);
      const cueW = Math.max(1, qc.durationSec * px);
      const qEl = el("div", "dr-nle-lyric-cue" + (playheadSec >= qc.timelineStartSec && playheadSec < qc.timelineEndSec ? " is-active" : ""), qc.text);
      qEl.style.left = `${relLeft}px`;
      qEl.style.width = `${cueW}px`;
      qEl.dataset.startSec = String(qc.timelineStartSec);
      qEl.dataset.endSec = String(qc.timelineEndSec);
      qEl.title = `${qc.text} (${qc.timelineStartSec.toFixed(3)}s – ${qc.timelineEndSec.toFixed(3)}s) · 点击跳转播放头`;
      if (typeof onSeek === "function") {
        qEl.addEventListener("click", (ev) => {
          ev.stopPropagation();
          onSeek(qc);
        });
      }
      spanEl.appendChild(qEl);
    });
  }

  function isStoryboardClip(clip, chapter) {
    if (!clip || !clip.fromShotId || clip.kind === "audio" || clip.kind === "text") return false;
    const sh = findShotForClip(chapter, clip);
    if (!sh) return false;
    if (clip.path && isVidPath(clip.path)) return false;
    return true;
  }

  function ensureShotSubShots(shot) {
    if (!shot) return [];
    if (!Array.isArray(shot.subShots) || !shot.subShots.length) {
      shot.subShots = [
        C().createDefaultSubShot({
          title: shot.title || "分镜 1",
          durationSec: Number(shot.durationSec) || 2,
          shotSize: shot.shotSize,
          cameraMove: shot.cameraMove,
          cameraAngle: shot.cameraAngle,
          focalLength: shot.focalLength,
          lighting: shot.lighting,
          description: shot.storyDesc || "",
          dialogue: (shot.dialogue && shot.dialogue.text) || "",
        }, 0),
      ];
    }
    return shot.subShots;
  }

  function recalcShotDurationFromSubShots(shot) {
    if (!shot) return 0;
    const list = ensureShotSubShots(shot);
    let total = 0;
    list.forEach((ss, idx) => {
      ss.order = idx + 1;
      const d = Math.max(0.2, C().round2(Number(ss.durationSec) || 0.2));
      ss.durationSec = d;
      total += d;
    });
    shot.durationSec = C().round2(Math.max(0.2, total));
    if (shot.videoNode && typeof shot.videoNode === "object") {
      shot.videoNode.duration = shot.durationSec;
    }
    return shot.durationSec;
  }

  function getSelectedIds(tl) {
    const validIds = new Set(((tl && tl.clips) || []).map((c) => c && c.id).filter(Boolean));
    for (const id of Array.from(nle.selectedClipIds)) {
      if (!validIds.has(id)) nle.selectedClipIds.delete(id);
    }
    if (nle.selectedClipId && !validIds.has(nle.selectedClipId)) {
      nle.selectedClipId = "";
    }
    if (!nle.selectedClipIds.size && nle.selectedClipId) {
      nle.selectedClipIds.add(nle.selectedClipId);
    }
    return nle.selectedClipIds;
  }

  function setSingleSelection(clipId, opts) {
    nle.selectedClipIds.clear();
    if (clipId) {
      nle.selectedClipId = clipId;
      nle.selectedClipIds.add(clipId);
      nle.selectedGap = null;
    } else {
      nle.selectedClipId = "";
    }
    if (!opts || !opts.keepSubShot) nle.selectedSubShotId = "";
  }

  function toggleSelection(clipId) {
    if (!clipId) return;
    nle.selectedGap = null;
    if (nle.selectedClipIds.has(clipId)) {
      nle.selectedClipIds.delete(clipId);
      if (nle.selectedClipId === clipId) {
        nle.selectedClipId = Array.from(nle.selectedClipIds).pop() || "";
      }
    } else {
      nle.selectedClipIds.add(clipId);
      nle.selectedClipId = clipId;
    }
  }

  function selectAllClips() {
    const ctx = nle.ctxRef;
    if (!ctx || !ctx.chapter) return 0;
    const notify = typeof ctx.notify === "function" ? ctx.notify : () => {};
    const tl = ensureTimeline(ctx.chapter, ctx.project);
    const lockedTrackIds = new Set((tl.tracks || []).filter((t) => t && t.locked).map((t) => t.id));
    const allClips = (tl.clips || []).filter((c) => c && c.id);
    const selectable = allClips.filter((c) => !lockedTrackIds.has(c.trackId));
    nle.selectedClipIds.clear();
    nle.selectedGap = null;
    nle.selectedSubShotId = "";
    selectable.forEach((c) => nle.selectedClipIds.add(c.id));
    nle.selectedClipId = selectable.length ? selectable[0].id : "";
    try {
      const sel = window.getSelection && window.getSelection();
      if (sel && sel.removeAllRanges) sel.removeAllRanges();
    } catch (_) {}
    ctx.rerender();
    if (!allClips.length) {
      notify("当前时间轴暂无片段", "info");
    } else if (!selectable.length) {
      notify("所有片段均位于锁定轨道，无法选中", "info");
    } else if (selectable.length < allClips.length) {
      notify(`已全选 ${selectable.length} 个片段（已跳过 ${allClips.length - selectable.length} 个锁定轨道片段）`, "ok");
    } else {
      notify(`已全选 ${selectable.length} 个片段，按住任意片段即可整体拖动移位`, "ok");
    }
    return selectable.length;
  }

  function firstTrackIdOfKind(tl, kind) {
    const found = (tl.tracks || []).find((t) => t && t.kind === kind && !t.locked)
      || (tl.tracks || []).find((t) => t && t.kind === kind);
    return found ? found.id : (kind === "audio" ? "a1" : kind === "text" ? "t1" : "v1");
  }

  function computeZoomBounds(tl, viewportW) {
    const dur = Math.max(8, C().timelineDurationSec(tl) + 2);
    const vw = Math.max(320, Number(viewportW) || nle.lastViewportW || 920);
    const fitPx = Math.max(0.2, Math.min(260, (vw - 44) / dur));
    const minPx = Math.max(0.15, Math.min(2, fitPx * 0.7));
    const maxPx = 260;
    return { minPx, maxPx, fitPx, dur };
  }

  function pxToLogSlider(px, minPx, maxPx) {
    const lo = Math.log(Math.max(0.05, minPx));
    const hi = Math.log(Math.max(minPx + 0.05, maxPx));
    const cur = Math.log(Math.max(minPx, Math.min(maxPx, px)));
    return Math.round(((cur - lo) / (hi - lo)) * 1000);
  }

  function logSliderToPx(val, minPx, maxPx) {
    const lo = Math.log(Math.max(0.05, minPx));
    const hi = Math.log(Math.max(minPx + 0.05, maxPx));
    const t = Math.max(0, Math.min(1, Number(val) / 1000));
    return Math.exp(lo + t * (hi - lo));
  }

  function pickTickStep(px) {
    const candidates = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
    for (const s of candidates) {
      if (s * px >= 68) return s;
    }
    return 600;
  }

  function fmtTickLabel(sec) {
    if (sec >= 60) {
      const m = Math.floor(sec / 60);
      const s = Math.round(sec - m * 60);
      return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    }
    return Number.isInteger(sec) ? `${sec}s` : `${sec.toFixed(1)}s`;
  }

  function fmtDurShort(sec) {
    const n = Math.max(0, Number(sec) || 0);
    if (n >= 60) {
      const m = Math.floor(n / 60);
      const s = Math.floor(n % 60);
      return `${m}:${String(s).padStart(2, "0")}`;
    }
    return `${n.toFixed(1)}s`;
  }

  function fmtZoomReadout(px) {
    if (px >= 10) return `${Math.round(px)}px/s`;
    if (px >= 1) return `${px.toFixed(1)}px/s`;
    return `${px.toFixed(2)}px/s`;
  }

  function pushUndo(tl) {
    nle.undoStack.push(C().clone(tl));
    if (nle.undoStack.length > 50) nle.undoStack.shift();
    nle.redoStack = [];
  }

  function canUndoAny() {
    if (window.MTDirector && typeof window.MTDirector.canUndo === "function") {
      return window.MTDirector.canUndo();
    }
    return nle.undoStack.length > 0;
  }

  function canRedoAny() {
    if (window.MTDirector && typeof window.MTDirector.canRedo === "function") {
      return window.MTDirector.canRedo();
    }
    return nle.redoStack.length > 0;
  }

  function doUndo() {
    if (window.MTDirector && typeof window.MTDirector.undo === "function") {
      window.MTDirector.undo();
      return;
    }
    const ctx = nle.ctxRef;
    if (!ctx || !ctx.chapter || !nle.undoStack.length) return;
    nle.redoStack.push(C().clone(ctx.chapter.timeline));
    ctx.chapter.timeline = nle.undoStack.pop();
    ctx.saveProject();
    ctx.rerender();
  }

  function doRedo() {
    if (window.MTDirector && typeof window.MTDirector.redo === "function") {
      window.MTDirector.redo();
      return;
    }
    const ctx = nle.ctxRef;
    if (!ctx || !ctx.chapter || !nle.redoStack.length) return;
    nle.undoStack.push(C().clone(ctx.chapter.timeline));
    ctx.chapter.timeline = nle.redoStack.pop();
    ctx.saveProject();
    ctx.rerender();
  }

  function runOp(op, opts) {
    const ctx = nle.ctxRef;
    if (!ctx || !ctx.chapter) return false;
    const tl = ensureTimeline(ctx.chapter, ctx.project);
    if (!opts || !opts.noUndo) pushUndo(tl);
    const r = C().applyTimelineOp(tl, op);
    if (!r.ok) {
      ctx.notify(r.error || "操作失败", "err");
      if (!opts || !opts.noUndo) nle.undoStack.pop();
      return false;
    }
    ctx.chapter.timeline = r.timeline;
    if (r.clip) setSingleSelection(r.clip.id, { keepSubShot: !!(opts && opts.keepSubShot) });
    else if (r.left) setSingleSelection(r.left.id);
    ctx.saveProject();
    if (!opts || !opts.skipRender) ctx.rerender();
    return r;
  }

  function syncPlayBtnUi() {
    const btn = document.getElementById("drNlePlayBtn");
    if (btn) btn.textContent = nle.playing ? "⏸ 暂停" : "▶ 播放";
  }

  function seekVideoSafely(vidEl, url, targetT, shouldPlay) {
    if (!vidEl || !url) return;
    const want = Math.max(0, Number(targetT) || 0);
    vidEl.dataset.pendingSeek = String(want);
    if (!vidEl._onMetaSeekWired) {
      vidEl._onMetaSeekWired = true;
      vidEl.addEventListener("loadedmetadata", () => {
        const raw = Number(vidEl.dataset.pendingSeek);
        if (Number.isFinite(raw)) {
          const maxT = Number.isFinite(vidEl.duration) && vidEl.duration > 0 ? Math.max(0, vidEl.duration - 0.02) : raw;
          const clamped = Math.max(0, Math.min(maxT, raw));
          try { vidEl.currentTime = clamped; } catch (_) {}
        }
        if (nle.playing && vidEl.paused) vidEl.play().catch(() => {});
      });
    }
    if (vidEl.dataset.src !== url) {
      vidEl.src = url;
      vidEl.dataset.src = url;
      try { vidEl.load(); } catch (_) {}
    } else if (vidEl.readyState >= 1) {
      const maxT = Number.isFinite(vidEl.duration) && vidEl.duration > 0 ? Math.max(0, vidEl.duration - 0.02) : want;
      const clamped = Math.max(0, Math.min(maxT, want));
      const tol = shouldPlay ? 0.25 : 0.04;
      if (Math.abs((vidEl.currentTime || 0) - clamped) > tol) {
        try { vidEl.currentTime = clamped; } catch (_) {}
      }
    }
  }

  function stopPlayback() {
    nle.playing = false;
    if (nle.rafId) {
      cancelAnimationFrame(nle.rafId);
      nle.rafId = 0;
    }
    const vid = document.getElementById("drNleVideo");
    if (vid) { try { vid.pause(); } catch (_) {} }
    for (const a of nle.audioEls.values()) { try { a.pause(); } catch (_) {} }
    syncPlayBtnUi();
  }

  function syncMonitorAt(sec, opts) {
    const ctx = nle.ctxRef;
    if (!ctx || !ctx.chapter) return;
    const tl = ensureTimeline(ctx.chapter, ctx.project);
    const trackById = new Map(tl.tracks.map((t) => [t.id, t]));
    const isActive = (c) => {
      const tr = trackById.get(c.trackId);
      if (!tr || tr.visible === false) return false;
      if (tr.kind !== "video" && c.muted) return false;
      const st = Number(c.timelineStartSec) || 0;
      const ed = st + Math.max(0.05, Number(c.durationSec) || 0);
      return sec >= st && sec < ed;
    };

    // 自顶向下选取当前可见视频轨的最上方命中片段（停在片段/全片末尾时保留最后一帧画面；静音仅关声音不隐画面）
    let vClip = null;
    let holdAtEnd = false;
    for (const tr of tl.tracks) {
      if (!tr || tr.kind !== "video" || tr.visible === false) continue;
      const hit = tl.clips.find((c) => c && c.trackId === tr.id && isActive(c));
      if (hit) { vClip = hit; break; }
    }
    if (!vClip && sec > 0) {
      for (const tr of tl.tracks) {
        if (!tr || tr.kind !== "video" || tr.visible === false) continue;
        const endHit = tl.clips.find((c) => {
          if (!c || c.trackId !== tr.id) return false;
          const st = Number(c.timelineStartSec) || 0;
          const ed = st + Math.max(0.05, Number(c.durationSec) || 0);
          return sec >= st && sec <= ed + 0.05 && Math.abs(sec - ed) <= 0.05;
        });
        if (endHit) { vClip = endHit; holdAtEnd = true; break; }
      }
    }
    const vidEl = document.getElementById("drNleVideo");
    const imgEl = document.getElementById("drNleImg");
    const sbEl = document.getElementById("drNleSbOverlay");
    const emptyEl = document.getElementById("drNleEmpty");
    const subEl = document.getElementById("drNleSub");
    const tcEl = document.getElementById("drNleTc");
    const phEl = document.getElementById("drNlePlayhead");

    if (tcEl) {
      const total = Math.max(0, C().timelineDurationSec(tl));
      tcEl.textContent = `${C().fmtTc(sec, tl.fps || 24)} / ${C().fmtTc(total, tl.fps || 24)}`;
    }
    const fsSeekEl = document.getElementById("drNleFsSeek");
    const fsTcEl = document.getElementById("drNleFsTc");
    if (fsSeekEl || fsTcEl) {
      const total = Math.max(0, C().timelineDurationSec(tl));
      if (fsTcEl) fsTcEl.textContent = `${C().fmtTc(sec, tl.fps || 24)} / ${C().fmtTc(total, tl.fps || 24)}`;
      if (fsSeekEl && document.activeElement !== fsSeekEl) {
        fsSeekEl.value = total > 0 ? String(Math.round(Math.max(0, Math.min(1, sec / total)) * 1000)) : "0";
      }
    }
    if (phEl) {
      const phX = sec * nle.pxPerSec;
      phEl.style.left = `${phX}px`;
      if (opts && opts.autoFollow) {
        const lw = document.querySelector(".dr-nle-lanes");
        if (lw && lw.clientWidth > 0) {
          const rightEdge = lw.scrollLeft + lw.clientWidth;
          if (phX > rightEdge - 24) {
            lw.scrollLeft = Math.max(0, phX - lw.clientWidth * 0.2);
          } else if (phX < lw.scrollLeft) {
            lw.scrollLeft = Math.max(0, phX - 24);
          }
        }
      }
    }

    const sbMode = vClip && isStoryboardClip(vClip, ctx.chapter);
    if (vClip && vClip.path) {
      if (emptyEl) emptyEl.style.display = "none";
      const isImg = vClip.kind === "image" || isImgPath(vClip.path);
      if (isImg) {
        if (vidEl) { vidEl.style.display = "none"; try { vidEl.pause(); } catch (_) {} }
        if (imgEl) {
          imgEl.style.display = "block";
          const url = mediaUrlOf(vClip.path);
          if (imgEl.dataset.src !== url) { imgEl.src = url; imgEl.dataset.src = url; }
        }
      } else {
        if (imgEl) imgEl.style.display = "none";
        if (vidEl) {
          vidEl.style.display = "block";
          const url = mediaUrlOf(vClip.path);
          const speed = normSpeed(vClip.speed);
          const rawTargetT = Math.max(0, (Number(vClip.sourceInSec) || 0) + (sec - (Number(vClip.timelineStartSec) || 0)) * speed);
          const fps = Math.max(1, Number(tl.fps) || 24);
          const srcOutCap = Number(vClip.sourceOutSec) > 0 ? Math.max(0, Number(vClip.sourceOutSec) - 1 / fps) : rawTargetT;
          const targetT = holdAtEnd ? Math.min(rawTargetT, srcOutCap) : rawTargetT;
          seekVideoSafely(vidEl, url, targetT, nle.playing);
          vidEl.playbackRate = speed;
          const vLocalSec = Math.max(0, sec - (Number(vClip.timelineStartSec) || 0));
          const vTrVol = numOr(trackById.get(vClip.trackId)?.volume, 1);
          const vClipVol = C().evaluateClipVolumeAt(vClip, vLocalSec);
          const vEff = Math.max(0, Math.min(1, vClipVol * vTrVol));
          vidEl.muted = !!trackById.get(vClip.trackId)?.muted || !!vClip.muted || vEff <= 0.0005;
          vidEl.volume = vEff;
          if (nle.playing && vidEl.paused && vidEl.readyState >= 1) vidEl.play().catch(() => {});
          if (!nle.playing && !vidEl.paused) vidEl.pause();
        }
      }
    } else {
      if (vidEl) { vidEl.style.display = "none"; try { vidEl.pause(); } catch (_) {} }
      if (imgEl) imgEl.style.display = "none";
      if (emptyEl) emptyEl.style.display = sbMode ? "none" : "flex";
    }

    // 未生成视频段落：实时叠加当前激活分镜文字卡，方便对准音频调时
    if (sbEl) {
      if (sbMode) {
        const sh = findShotForClip(ctx.chapter, vClip);
        const speed = normSpeed(vClip.speed);
        const localSec = Math.max(0, (sec - (Number(vClip.timelineStartSec) || 0)) * speed);
        const hitSub = sh ? C().getSubShotAtTime(sh, localSec) : null;
        const ss = hitSub && hitSub.subShot;
        sbEl.innerHTML = "";
        sbEl.style.display = "flex";
        sbEl.appendChild(el("div", "dr-nle-sb-badge", `${sh ? sh.code : "段落"}${ss ? ` · 分镜 ${hitSub.order}` : ""}${sh && sh.title ? ` · ${sh.title}` : ""}`));
        if (ss && ss.title) sbEl.appendChild(el("div", "dr-nle-sb-title", ss.title));
        const desc = (ss && ss.description) || (sh && sh.storyDesc) || "";
        if (desc) sbEl.appendChild(el("div", "dr-nle-sb-desc", desc));
        const dlg = (ss && ss.dialogue) || (sh && sh.dialogue && sh.dialogue.text) || "";
        if (dlg) sbEl.appendChild(el("div", "dr-nle-sb-dlg", `「${dlg}」`));
      } else {
        sbEl.style.display = "none";
        sbEl.innerHTML = "";
      }
    }

    // 注释文本：收集所有可见且启用预览显示的注释片段，黑边白字且支持在画面中直接拖拽定位
    if (subEl) {
      const items = [];
      for (const tr of tl.tracks) {
        if (!tr || tr.kind !== "text" || tr.visible === false || tr.muted) continue;
        for (const c of tl.clips) {
          if (!c || c.trackId !== tr.id || c.muted || c.showInPreview === false) continue;
          const st = Number(c.timelineStartSec) || 0;
          const ed = st + Math.max(0.05, Number(c.durationSec) || 0);
          if (sec >= st && sec < ed) {
            const val = String(c.text || c.label || "").trim();
            if (val) items.push({ clip: c, text: val });
          }
        }
      }
      subEl.innerHTML = "";
      if (items.length) {
        subEl.style.display = "block";
        items.forEach(({ clip: c, text: val }, idx) => {
          const itemEl = el("div", "dr-nle-sub-item" + (nle.selectedClipIds.has(c.id) || nle.selectedClipId === c.id ? " selected" : ""), val);
          const pxLeft = Number.isFinite(Number(c.posX)) ? Math.max(0, Math.min(95, Number(c.posX))) : 3;
          const pyTop = Number.isFinite(Number(c.posY)) ? Math.max(0, Math.min(92, Number(c.posY))) : Math.min(82, 5 + idx * 9);
          itemEl.style.left = `${pxLeft}%`;
          itemEl.style.top = `${pyTop}%`;
          itemEl.title = "按住拖动调整注释文字在画面中的位置";
          itemEl.addEventListener("pointerdown", (ev) => {
            if (ev.button !== 0) return;
            ev.stopPropagation();
            ev.preventDefault();
            const monEl = subEl.parentElement;
            if (!monEl) return;
            const mr = monEl.getBoundingClientRect();
            const mw = Math.max(1, mr.width);
            const mh = Math.max(1, mr.height);
            const sx = ev.clientX;
            const sy = ev.clientY;
            let curX = pxLeft;
            let curY = pyTop;
            let moved = false;
            const onMove = (e2) => {
              const dx = ((e2.clientX - sx) / mw) * 100;
              const dy = ((e2.clientY - sy) / mh) * 100;
              if (!moved && (Math.abs(e2.clientX - sx) > 2 || Math.abs(e2.clientY - sy) > 2)) moved = true;
              if (!moved) return;
              curX = Math.max(0, Math.min(94, pxLeft + dx));
              curY = Math.max(0, Math.min(92, pyTop + dy));
              itemEl.style.left = `${curX.toFixed(2)}%`;
              itemEl.style.top = `${curY.toFixed(2)}%`;
            };
            const onUp = () => {
              window.removeEventListener("pointermove", onMove);
              window.removeEventListener("pointerup", onUp);
              setSingleSelection(c.id);
              if (moved) {
                runOp({ type: "update_clip", clipId: c.id, posX: C().round2(curX), posY: C().round2(curY) });
              } else {
                ctx.rerender();
              }
            };
            window.addEventListener("pointermove", onMove);
            window.addEventListener("pointerup", onUp);
          });
          subEl.appendChild(itemEl);
        });
      } else {
        subEl.style.display = "none";
      }
    }

    // 多路音频同步
    const activeAudioIds = new Set();
    for (const c of tl.clips) {
      if (!c || c.kind !== "audio" || !c.path) continue;
      const tr = trackById.get(c.trackId);
      if (!tr || tr.muted || c.muted) continue;
      const st = Number(c.timelineStartSec) || 0;
      const ed = st + Math.max(0.05, Number(c.durationSec) || 0);
      if (sec >= st && sec < ed) {
        activeAudioIds.add(c.id);
        let aEl = nle.audioEls.get(c.id);
        if (!aEl) {
          aEl = new Audio(mediaUrlOf(c.path));
          nle.audioEls.set(c.id, aEl);
        }
        const speed = normSpeed(c.speed);
        const aLocalSec = Math.max(0, sec - st);
        const targetT = Math.max(0, (Number(c.sourceInSec) || 0) + aLocalSec * speed);
        aEl.playbackRate = speed;
        const aTrVol = numOr(tr.volume, 1);
        const aClipVol = C().evaluateClipVolumeAt(c, aLocalSec);
        const aEff = Math.max(0, Math.min(1, aClipVol * aTrVol));
        aEl.muted = aEff <= 0.0005;
        aEl.volume = aEff;
        if (Math.abs((aEl.currentTime || 0) - targetT) > 0.2) {
          try { aEl.currentTime = targetT; } catch (_) {}
        }
        if (nle.playing && aEl.paused) aEl.play().catch(() => {});
        if (!nle.playing && !aEl.paused) aEl.pause();
      }
    }
    for (const [id, aEl] of nle.audioEls.entries()) {
      if (!activeAudioIds.has(id)) {
        try { aEl.pause(); } catch (_) {}
      }
    }
    // 驱动音频轨头实时电平表
    document.querySelectorAll(".dr-nle-meter-fill[data-track-id]").forEach((bar) => {
      const tid = bar.dataset.trackId;
      const lv = sampleTrackLevelAt(tl, tid, sec);
      bar.style.width = `${Math.round(lv * 100)}%`;
    });
    // 实时高亮对轨歌词条中当前唱句
    document.querySelectorAll(".dr-nle-lyric-cue[data-start-sec]").forEach((cueEl) => {
      const cs = Number(cueEl.dataset.startSec);
      const ce = Number(cueEl.dataset.endSec);
      cueEl.classList.toggle("is-active", Number.isFinite(cs) && Number.isFinite(ce) && sec >= cs && sec < ce);
    });
  }

  function startPlayback() {
    const ctx = nle.ctxRef;
    if (!ctx || !ctx.chapter) return;
    const tl = ensureTimeline(ctx.chapter, ctx.project);
    const total = C().timelineDurationSec(tl);
    if (total <= 0) return;
    if (nle.playheadSec >= total - 0.05) nle.playheadSec = 0;
    nle.playing = true;
    nle.lastTs = performance.now();
    const tick = (now) => {
      if (!nle.playing) return;
      const dt = Math.min(0.1, (now - nle.lastTs) / 1000);
      nle.lastTs = now;
      nle.playheadSec += dt;
      if (nle.playheadSec >= total) {
        nle.playheadSec = total;
        stopPlayback();
        syncMonitorAt(nle.playheadSec);
        return;
      }
      syncMonitorAt(nle.playheadSec, { autoFollow: true });
      nle.rafId = requestAnimationFrame(tick);
    };
    syncPlayBtnUi();
    syncMonitorAt(nle.playheadSec);
    nle.rafId = requestAnimationFrame(tick);
  }

  function togglePlayback() {
    if (nle.playing) {
      stopPlayback();
      syncMonitorAt(nle.playheadSec);
    } else {
      startPlayback();
    }
  }

  // 无重建 DOM 的实时缩放（保证滑块拖拽绝不中断）
  function applyLiveZoom(nextPx, anchorClientX, frozenBounds) {
    const ctx = nle.ctxRef;
    if (!ctx || !ctx.chapter) return;
    const tl = ensureTimeline(ctx.chapter, ctx.project);
    const zr = nle.zoomRefs;
    const lw = (zr && zr.lanesWrap && zr.lanesWrap.isConnected) ? zr.lanesWrap : document.querySelector(".dr-nle-lanes");
    const vw = (lw && lw.clientWidth) || nle.lastViewportW || 920;
    const bounds = frozenBounds || computeZoomBounds(tl, vw);
    const clamped = Math.max(bounds.minPx, Math.min(bounds.maxPx, Number(nextPx) || nle.pxPerSec));

    let nextScrollLeft = null;
    if (lw) {
      const rect = lw.getBoundingClientRect();
      const offsetX = Number.isFinite(anchorClientX)
        ? Math.max(0, Math.min(rect.width, anchorClientX - rect.left))
        : (nle.playheadSec * nle.pxPerSec >= lw.scrollLeft && nle.playheadSec * nle.pxPerSec <= lw.scrollLeft + rect.width
          ? nle.playheadSec * nle.pxPerSec - lw.scrollLeft
          : rect.width * 0.5);
      const anchorSec = (lw.scrollLeft + offsetX) / Math.max(0.05, nle.pxPerSec);
      nextScrollLeft = Math.max(0, anchorSec * clamped - offsetX);
    }
    nle.pxPerSec = clamped;

    if (zr && zr.refreshTimelineInner && zr.lanesWrap && zr.lanesWrap.isConnected) {
      if (zr.zLbl) zr.zLbl.textContent = fmtZoomReadout(clamped);
      if (zr.zInp && !frozenBounds) zr.zInp.value = String(pxToLogSlider(clamped, bounds.minPx, bounds.maxPx));
      zr.refreshTimelineInner();
      if (nextScrollLeft !== null) {
        zr.lanesWrap.scrollLeft = nextScrollLeft;
        nle.scrollLeft = nextScrollLeft;
      }
      syncMonitorAt(nle.playheadSec);
      return;
    }

    if (nextScrollLeft !== null) nle.pendingScrollLeft = nextScrollLeft;
    ctx.rerender();
  }

  function zoomToFitAll() {
    const ctx = nle.ctxRef;
    if (!ctx || !ctx.chapter) return;
    const tl = ensureTimeline(ctx.chapter, ctx.project);
    const lw = document.querySelector(".dr-nle-lanes");
    const vw = (lw && lw.clientWidth) || nle.lastViewportW || 920;
    const bounds = computeZoomBounds(tl, vw);
    applyLiveZoom(bounds.fitPx, null, null);
    if (nle.zoomRefs && nle.zoomRefs.lanesWrap) {
      nle.zoomRefs.lanesWrap.scrollLeft = 0;
      nle.scrollLeft = 0;
    } else {
      nle.pendingScrollLeft = 0;
    }
  }

  function zoomAnchored(nextPx, anchorClientX) {
    applyLiveZoom(nextPx, anchorClientX, null);
  }

  function splitAtPlayhead() {
    const ctx = nle.ctxRef;
    if (!ctx || !ctx.chapter) return;
    const tl = ensureTimeline(ctx.chapter, ctx.project);
    let target = tl.clips.find((c) => c.id === nle.selectedClipId);
    const ph = nle.playheadSec;
    if (!target || ph <= target.timelineStartSec + 0.1 || ph >= target.timelineStartSec + target.durationSec - 0.1) {
      target = tl.clips.find((c) => ph > c.timelineStartSec + 0.1 && ph < c.timelineStartSec + c.durationSec - 0.1);
    }
    if (!target) {
      ctx.notify("播放头处没有可分割的片段", "warn");
      return;
    }
    runOp({ type: "split_clip", clipId: target.id, atSec: ph });
  }

  function duplicateSelected() {
    const ctx = nle.ctxRef;
    if (!ctx || !ctx.chapter || !nle.selectedClipId) return;
    const tl = ensureTimeline(ctx.chapter, ctx.project);
    const src = tl.clips.find((c) => c && c.id === nle.selectedClipId);
    if (!src) return;
    runOp({
      type: "add_clip",
      trackId: src.trackId,
      fromShotId: src.fromShotId || "",
      kind: src.kind || "video",
      label: `${src.label || "片段"} (副本)`,
      text: src.text || "",
      path: src.path || "",
      timelineStartSec: C().round3((Number(src.timelineStartSec) || 0) + (Number(src.durationSec) || 0)),
      sourceInSec: Number(src.sourceInSec) || 0,
      sourceOutSec: Number(src.sourceOutSec) || Number(src.durationSec) || 3,
      durationSec: Number(src.durationSec) || 3,
      speed: normSpeed(src.speed),
      volume: src.volume ?? 1,
      showInPreview: src.showInPreview !== false,
    });
  }

  function deleteSelectedGap() {
    const g = nle.selectedGap;
    if (!g) return false;
    nle.selectedGap = null;
    return !!runOp({ type: "delete_gap", trackId: g.trackId, startSec: g.startSec, endSec: g.endSec });
  }

  function deleteSelected(ripple) {
    const ctx = nle.ctxRef;
    if (!ctx || !ctx.chapter) return;
    if (nle.selectedGap && !nle.selectedClipIds.size && !nle.selectedClipId) {
      deleteSelectedGap();
      return;
    }
    const tl = ensureTimeline(ctx.chapter, ctx.project);
    const ids = Array.from(getSelectedIds(tl));
    if (!ids.length) return;
    nle.selectedClipId = "";
    nle.selectedClipIds.clear();
    nle.selectedSubShotId = "";
    if (ids.length === 1) {
      runOp({ type: ripple ? "ripple_delete" : "delete_clip", clipId: ids[0] });
    } else {
      runOp({ type: ripple ? "ripple_delete_clips" : "delete_clips", clipIds: ids });
    }
  }

  function resolveTargetTrack(tl, hoveredTrackId, payloadKind) {
    const wantKind = payloadKind === "audio" ? "audio" : payloadKind === "text" ? "text" : "video";
    const compat = (tr) => tr && !tr.locked && tr.kind === wantKind;
    const hovered = tl.tracks.find((t) => t.id === hoveredTrackId);
    if (compat(hovered)) return hovered;
    return tl.tracks.find(compat) || null;
  }

  function flushDeferredFullscreenEvents() {
    const fn = typeof window !== "undefined" ? window.__drFlushAfterNleFullscreen : null;
    if (typeof fn === "function") {
      window.__drFlushAfterNleFullscreen = null;
      nle.pendingRerenderAfterFs = false;
      try { fn(); } catch (_) {}
      return;
    }
    if (nle.pendingRerenderAfterFs) {
      nle.pendingRerenderAfterFs = false;
      if (nle.ctxRef && typeof nle.ctxRef.rerender === "function") {
        try { nle.ctxRef.rerender(); } catch (_) {}
      }
    }
  }

  function setNleFullscreen(nextOn) {
    const want = !!nextOn;
    nle.fullscreen = want;
    const stage = (nle.stageEl && nle.stageEl.isConnected)
      ? nle.stageEl
      : document.querySelector(".dr-nle-stage");
    if (stage) stage.classList.toggle("is-fullscreen", want);
    const fsBtn = document.getElementById("drNleFsBtn");
    if (fsBtn) {
      fsBtn.textContent = want ? "✕ 退出全屏" : "⛶ 全屏";
      fsBtn.title = want ? "退出全屏播放 (F / Esc)" : "全屏播放 (F / 双击画面)";
    }
    const fsBar = document.getElementById("drNleFsBar");
    if (fsBar) fsBar.style.display = want ? "flex" : "none";
    const fsRoot = document.documentElement;
    if (want) {
      if (fsRoot && typeof fsRoot.requestFullscreen === "function" && !document.fullscreenElement) {
        nle.nativeFsOwned = true;
        nle.nativeFsActive = false;
        try {
          const p = fsRoot.requestFullscreen();
          if (p && typeof p.catch === "function") {
            p.catch(() => {
              nle.nativeFsOwned = false;
              nle.nativeFsActive = false;
            });
          }
        } catch (_) {
          nle.nativeFsOwned = false;
          nle.nativeFsActive = false;
        }
      }
    } else {
      const shouldExitNative = !!(
        nle.nativeFsOwned &&
        fsRoot &&
        document.fullscreenElement === fsRoot &&
        typeof document.exitFullscreen === "function"
      );
      nle.nativeFsOwned = false;
      nle.nativeFsActive = false;
      if (shouldExitNative) {
        try {
          const p = document.exitFullscreen();
          if (p && typeof p.catch === "function") p.catch(() => {});
        } catch (_) {}
      }
      flushDeferredFullscreenEvents();
    }
    syncMonitorAt(nle.playheadSec);
  }

  function bindFullscreenListener() {
    if (nle.fsBound) return;
    nle.fsBound = true;
    document.addEventListener("fullscreenchange", () => {
      const fsRoot = document.documentElement;
      if (fsRoot && document.fullscreenElement === fsRoot && nle.fullscreen) {
        nle.nativeFsActive = true;
        return;
      }
      if (!document.fullscreenElement && nle.fullscreen && nle.nativeFsActive) {
        const stage = (nle.stageEl && nle.stageEl.isConnected)
          ? nle.stageEl
          : document.querySelector(".dr-nle-stage");
        nle.fullscreen = false;
        nle.nativeFsOwned = false;
        nle.nativeFsActive = false;
        if (stage) stage.classList.remove("is-fullscreen");
        const fsBtn = document.getElementById("drNleFsBtn");
        if (fsBtn) {
          fsBtn.textContent = "⛶ 全屏";
          fsBtn.title = "全屏播放 (F / 双击画面)";
        }
        const fsBar = document.getElementById("drNleFsBar");
        if (fsBar) fsBar.style.display = "none";
        flushDeferredFullscreenEvents();
      }
    });
  }

  function getPostProcessableVideoClips(tl) {
    if (!tl || !Array.isArray(tl.tracks) || !Array.isArray(tl.clips)) return [];
    const vTrackIds = new Set(tl.tracks.filter((t) => t && t.kind === "video").map((t) => t.id));
    return tl.clips.filter((c) => c && vTrackIds.has(c.trackId) && c.kind === "video" && c.path && isVidPath(c.path));
  }

  function switchClipToVersion(ctx, clip, ver) {
    if (!ctx || !clip || !ver || !ver.path) return;
    if (String(ver.path).replace(/\\/g, "/").toLowerCase() === String(clip.path || "").replace(/\\/g, "/").toLowerCase()) return;
    const origP = clip.originalPath || clip.path || "";
    const patch = {
      type: "update_clip",
      clipId: clip.id,
      path: ver.path,
      originalPath: origP,
    };
    if (ver.isOriginal) {
      patch.upscaleFactor = 0;
      patch.upscaleCount = 0;
      patch.fps = 0;
      patch.interpMultiplier = 0;
      patch.interpCount = 0;
      patch.width = 0;
      patch.height = 0;
    } else {
      patch.upscaleFactor = Number(ver.upscaleFactor) > 1 ? Number(ver.upscaleFactor) : 0;
      patch.upscaleCount = Number(ver.upscaleCount) || 0;
      patch.fps = Number(ver.fps) > 0 ? Math.round(Number(ver.fps)) : 0;
      patch.interpCount = Number(ver.interpCount) || 0;
      patch.interpMultiplier = Number(ver.interpMultiplier) > 1 ? Number(ver.interpMultiplier) : 0;
      patch.width = Number(ver.width) > 0 ? Math.round(Number(ver.width)) : 0;
      patch.height = Number(ver.height) > 0 ? Math.round(Number(ver.height)) : 0;
    }
    const res = runOp(patch);
    if (res && res.ok) {
      ctx.notify(`已切换「${clip.label || "片段"}」至：${ver.label || (ver.isOriginal ? "原版" : "高清版")}`, "ok");
    }
  }

  function restoreClipOriginal(ctx, clip) {
    if (!ctx || !clip || !clip.originalPath || clip.originalPath === clip.path) return;
    switchClipToVersion(ctx, clip, { path: clip.originalPath, label: "原版", isOriginal: true });
  }

  async function detachAudioForClips(ctx, targetClips) {
    if (!ctx || !ctx.project || !ctx.chapter) return;
    const { project, chapter, notify, saveProject, saveProjectNow, rerender } = ctx;
    const valid = (Array.isArray(targetClips) ? targetClips : [])
      .filter((c) => c && c.kind === "video" && c.path && isVidPath(c.path));
    if (!valid.length) {
      notify("请选择至少一个包含真实视频文件的片段", "warn");
      return;
    }
    const tl = ensureTimeline(chapter, project);
    pushUndo(tl);
    notify(`正在从 ${valid.length} 个视频片段分离音频…`, "ok");
    try {
      if (typeof saveProjectNow === "function") await saveProjectNow();
      const r = await api().directorAgentOp({
        action: "detach_clip_audio",
        params: {
          workId: project.id,
          chapterId: chapter.id,
          data: { clipIds: valid.map((c) => c.id) },
        },
      });
      if (!r || !r.ok) {
        nle.undoStack.pop();
        const code = r && r.code;
        notify((r && r.error) || "分离音频失败", code === "E_NO_AUDIO_STREAM" ? "warn" : "err");
        return;
      }
      if (r.timeline) chapter.timeline = r.timeline;
      const last = Array.isArray(r.results) && r.results[r.results.length - 1];
      if (last && last.audioClipId) setSingleSelection(last.audioClipId);
      saveProject();
      rerender();
      const warnTail = Array.isArray(r.errors) && r.errors.length ? `（跳过 ${r.errors.length} 个无音轨/异常片段）` : "";
      notify(`已分离 ${r.detachedCount} 个视频片段的音频，原视频已自动静音${warnTail}`, warnTail ? "warn" : "ok");
    } catch (err) {
      nle.undoStack.pop();
      notify(String((err && err.message) || err || "分离音频异常"), "err");
    }
  }

  function openClipPostProcessModal(ctx, opKind, preferredClipIds) {
    const { project, chapter, notify, openModal, closeModal, saveProject, rerender } = ctx;
    const isInterp = opKind === "interp";
    const tl = ensureTimeline(chapter, project);
    const allVidClips = getPostProcessableVideoClips(tl);
    if (!allVidClips.length) {
      notify("当前剪辑台暂无可处理的视频成片片段（请先生成或拖入视频文件）", "warn");
      return;
    }
    const prefSet = new Set(Array.isArray(preferredClipIds) ? preferredClipIds.filter(Boolean) : []);
    const selectedVidClips = allVidClips.filter((c) => prefSet.has(c.id));
    const hasCloud = !!(window.MTNodeCompute && typeof window.MTNodeCompute.runNodeWithCloud === "function");

    const cfg = {
      scope: selectedVidClips.length ? "selected" : "all",
      useCloud: false,
      scale: 2,
      targetLongSide: 1920,
      customLongSide: 1920,
      useCustomRes: false,
      upscaleModel: "RealESRGAN_x2plus.pth",
      multiplier: 2,
      lowVram: isInterp,
    };

    const getTargets = () => (cfg.scope === "selected" && selectedVidClips.length ? selectedVidClips : allVidClips);

    const body = el("div", "dr-col");
    body.style.gap = "10px";

    const tip = el(
      "div",
      "dr-mu",
      isInterp
        ? "对剪辑台成片视频单独执行补帧处理。处理完成后将保留原片（并同步归档 Take），同时原地替换剪辑台片段并标记当前帧率。"
        : "对剪辑台成片视频单独执行超分处理。处理完成后将保留原片（并同步归档 Take），同时原地替换剪辑台片段并累计标记超分倍率（支持连续多次超分）。",
    );
    body.appendChild(tip);

    // 作用范围
    const form = el("div", "dr-kv");
    form.style.alignItems = "center";
    form.appendChild(el("span", "dr-mu", "处理范围"));
    const scopeSel = el("select", "dr-select sm");
    if (selectedVidClips.length) {
      const oSel = el("option", "", `当前选中视频片段 (${selectedVidClips.length} 个)`);
      oSel.value = "selected";
      scopeSel.appendChild(oSel);
    }
    const oAll = el("option", "", `剪辑台全部成片视频片段 (${allVidClips.length} 个)`);
    oAll.value = "all";
    scopeSel.appendChild(oAll);
    scopeSel.value = cfg.scope;
    form.appendChild(scopeSel);

    // 计算位置（本地 / 云）
    form.appendChild(el("span", "dr-mu", "运行方式"));
    const engSel = el("select", "dr-select sm");
    const oLoc = el("option", "", "本地显卡（H3 视频后处理）");
    oLoc.value = "local";
    const oCld = el("option", "", hasCloud ? "☁ 云端共享算力（MTNode Cloud）" : "☁ 云端共享算力（当前不可用）");
    oCld.value = "cloud";
    if (!hasCloud) oCld.disabled = true;
    engSel.append(oLoc, oCld);
    engSel.value = cfg.useCloud ? "cloud" : "local";
    form.appendChild(engSel);

    let scSel = null;
    let resSel = null;
    let customResInp = null;
    let modelSel = null;
    let multSel = null;

    if (!isInterp) {
      form.appendChild(el("span", "dr-mu", "超分倍率"));
      scSel = el("select", "dr-select sm");
      [[2, "2x（推荐，速度更快）"], [4, "4x（高倍率放大）"]].forEach(([v, l]) => {
        const o = el("option", "", l);
        o.value = String(v);
        if (cfg.scale === v) o.selected = true;
        scSel.appendChild(o);
      });
      form.appendChild(scSel);

      form.appendChild(el("span", "dr-mu", "目标分辨率"));
      const resWrap = el("div", "dr-row");
      resWrap.style.gap = "6px";
      resSel = el("select", "dr-select sm");
      [
        ["1920", "1080p（长边 1920）"],
        ["2560", "2K（长边 2560）"],
        ["3840", "4K（长边 3840）"],
        ["7680", "8K（长边 7680）"],
        ["custom", "自定义长边…"],
      ].forEach(([v, l]) => {
        const o = el("option", "", l);
        o.value = v;
        if (v === String(cfg.targetLongSide)) o.selected = true;
        resSel.appendChild(o);
      });
      customResInp = document.createElement("input");
      customResInp.type = "number";
      customResInp.className = "dr-input sm dr-mono";
      customResInp.min = "256";
      customResInp.max = "7680";
      customResInp.step = "2";
      customResInp.value = String(cfg.customLongSide);
      customResInp.style.cssText = "width:88px;display:none;";
      resWrap.append(resSel, customResInp);
      form.appendChild(resWrap);

      form.appendChild(el("span", "dr-mu", "超分模型"));
      modelSel = el("select", "dr-select sm");
      [
        ["RealESRGAN_x2plus.pth", "Real-ESRGAN x2plus（原生 x2 推荐）"],
        ["RealESRGAN_x4plus.pth", "Real-ESRGAN x4plus（通用 x4）"],
      ].forEach(([v, l]) => {
        const o = el("option", "", l);
        o.value = v;
        if (cfg.upscaleModel === v) o.selected = true;
        modelSel.appendChild(o);
      });
      form.appendChild(modelSel);
    } else {
      form.appendChild(el("span", "dr-mu", "补帧倍率"));
      multSel = el("select", "dr-select sm");
      [
        [2, "2x（24→48fps / 30→60fps）"],
        [3, "3x（24→72fps）"],
        [4, "4x（24→96fps）"],
      ].forEach(([v, l]) => {
        const o = el("option", "", l);
        o.value = String(v);
        if (cfg.multiplier === v) o.selected = true;
        multSel.appendChild(o);
      });
      form.appendChild(multSel);
    }

    form.appendChild(el("span", "dr-mu", "显存优化"));
    const lvLbl = el("label", "dr-row");
    lvLbl.style.gap = "6px";
    const lvCb = document.createElement("input");
    lvCb.type = "checkbox";
    lvCb.checked = !!cfg.lowVram;
    lvLbl.append(lvCb, el("span", "", "启用低显存安全模式"));
    form.appendChild(lvLbl);
    body.appendChild(form);

    // 待处理片段清单预览
    const listHdr = el("div", "dr-lbl", "待处理片段预览");
    body.appendChild(listHdr);
    const listEl = el("div", "dr-nle-pp-list");
    body.appendChild(listEl);

    const refreshPreviewList = () => {
      const targets = getTargets();
      listHdr.textContent = `待处理片段预览（${targets.length} 个）`;
      listEl.innerHTML = "";
      targets.forEach((c) => {
        const row = el("div", "dr-nle-pp-row");
        const left = el("div", "dr-nle-pp-name", c.label || String(c.path).split(/[\\/]/).pop() || c.id);
        const curW = Number(c.width) || 0;
        const curH = Number(c.height) || 0;
        const resTxt = curW > 0 && curH > 0 ? `${curW}×${curH}` : "";
        let tagTxt = "";
        if (!isInterp) {
          const prevF = Number(c.upscaleFactor) > 1 ? Number(c.upscaleFactor) : 1;
          const nextF = C().round2(prevF * cfg.scale);
          tagTxt = `${prevF > 1 ? `当前超分 ${prevF}x` : "原片"}${resTxt ? ` · ${resTxt}` : ""} → 超分 ${nextF}x`;
        } else {
          const curFps = Number(c.fps) > 0 ? Math.round(Number(c.fps)) : (Number(tl.fps) || 24);
          const nextFps = Math.round(curFps * cfg.multiplier);
          tagTxt = `当前 ${curFps}fps${resTxt ? ` · ${resTxt}` : ""} → ${nextFps}fps`;
        }
        const right = el("span", "dr-mu dr-mono", tagTxt);
        row.append(left, right);
        listEl.appendChild(row);
      });
    };

    scopeSel.onchange = () => { cfg.scope = scopeSel.value; refreshPreviewList(); };
    engSel.onchange = () => { cfg.useCloud = engSel.value === "cloud"; };
    lvCb.onchange = () => { cfg.lowVram = lvCb.checked; };
    if (scSel) {
      scSel.onchange = () => {
        cfg.scale = Number(scSel.value) === 4 ? 4 : 2;
        if (cfg.scale === 2 && modelSel && modelSel.value === "RealESRGAN_x4plus.pth") {
          modelSel.value = "RealESRGAN_x2plus.pth";
          cfg.upscaleModel = modelSel.value;
        } else if (cfg.scale === 4 && modelSel && modelSel.value === "RealESRGAN_x2plus.pth") {
          modelSel.value = "RealESRGAN_x4plus.pth";
          cfg.upscaleModel = modelSel.value;
        }
        refreshPreviewList();
      };
    }
    if (resSel) {
      resSel.onchange = () => {
        if (resSel.value === "custom") {
          cfg.useCustomRes = true;
          customResInp.style.display = "inline-block";
          cfg.targetLongSide = Math.max(256, Math.min(7680, Number(customResInp.value) || 1920));
        } else {
          cfg.useCustomRes = false;
          customResInp.style.display = "none";
          cfg.targetLongSide = Number(resSel.value) || 1920;
        }
      };
    }
    if (customResInp) {
      customResInp.oninput = () => {
        cfg.customLongSide = Math.max(256, Math.min(7680, Number(customResInp.value) || 1920));
        if (cfg.useCustomRes) cfg.targetLongSide = cfg.customLongSide;
      };
    }
    if (modelSel) modelSel.onchange = () => { cfg.upscaleModel = modelSel.value; };
    if (multSel) {
      multSel.onchange = () => {
        cfg.multiplier = Math.max(2, Math.min(4, Number(multSel.value) || 2));
        refreshPreviewList();
      };
    }
    refreshPreviewList();

    const progWrap = el("div", "dr-nle-pp-prog");
    progWrap.style.display = "none";
    const progTxt = el("div", "dr-mu", "");
    const progBar = el("div", "dr-nle-pp-bar");
    const progFill = el("div", "dr-nle-pp-fill");
    progBar.appendChild(progFill);
    progWrap.append(progTxt, progBar);
    body.appendChild(progWrap);

    let running = false;
    let canceled = false;
    let modalDetached = false;
    let activeHandle = null;
    let runKey = "";

    const safeRerender = () => {
      if (nle.isDragging && nle.isDragging()) return;
      if (typeof window !== "undefined" && window.MTDirectorNLE && typeof window.MTDirectorNLE.isDragging === "function" && window.MTDirectorNLE.isDragging()) return;
      if (nle.fullscreen) {
        nle.pendingRerenderAfterFs = true;
        return;
      }
      rerender();
    };

    const getFooterBtns = () => {
      if (modalDetached) return { cancelBtn: null, startBtn: null };
      const mask = document.querySelector(".dr-modal-mask");
      const btns = mask ? mask.querySelectorAll(".dr-modal-ft button") : [];
      return {
        cancelBtn: btns[0] || null,
        startBtn: btns.length > 1 ? btns[btns.length - 1] : null,
      };
    };

    const stopJob = () => {
      if (!running) return;
      canceled = true;
      if (activeHandle && typeof activeHandle.cancel === "function") {
        try { activeHandle.cancel(); } catch (_) {}
      }
      if (!modalDetached) {
        progTxt.textContent = "正在停止当前任务…";
      }
    };

    const runProcess = async () => {
      if (running) {
        // 运行中点击主按钮 = 转入后台运行
        closeModal();
        return;
      }
      const targets = getTargets();
      if (!targets.length) return;
      const eng = E();
      if (typeof eng.runSingleVideoPost !== "function") {
        notify("视频后处理引擎未就绪", "err");
        return;
      }
      running = true;
      canceled = false;
      activeHandle = null;
      const curModelName = isInterp
        ? `RIFE ${Math.max(2, Math.min(4, Number(cfg.multiplier) || 2))}x`
        : String(cfg.upscaleModel || "RealESRGAN_x2plus.pth").replace(/\.pth$/i, "");
      const firstLabel = targets[0].label || String(targets[0].path || "").split(/[\\/]/).pop() || targets[0].id;
      if (typeof eng.beginDirectorRun === "function") {
        runKey = eng.beginDirectorRun({
          title: (isInterp ? "视频补帧" : "视频超分") + (targets.length > 1 ? ` (1/${targets.length})` : ` · ${firstLabel}`),
          kindLabel: (cfg.useCloud ? "☁ " : "") + (isInterp ? "视频补帧" : "视频超分"),
          sub: "导演台 · 剪辑台",
          stateText: `${curModelName} · 准备中…`,
          pct: 2,
          modelName: curModelName,
          useCloud: cfg.useCloud,
          stop: stopJob,
          onJump: () => {
            if (ctx.state) {
              ctx.state.tab = "chapter";
              ctx.state.chapterSubTab = "nle";
            }
            if (typeof window.renderDirector === "function") window.renderDirector();
          },
        });
      }

      [scopeSel, engSel, scSel, resSel, customResInp, modelSel, multSel, lvCb].forEach((x) => { if (x) x.disabled = true; });
      const { cancelBtn, startBtn } = getFooterBtns();
      if (startBtn) {
        startBtn.disabled = false;
        startBtn.textContent = "后台运行";
        startBtn.title = "关闭此窗口并在后台继续执行，进度显示在左下角运行队列";
      }
      if (cancelBtn) {
        cancelBtn.textContent = "停止任务";
        cancelBtn.classList.add("bad");
      }
      progWrap.style.display = "flex";

      let okCnt = 0;
      let errMsg = "";
      let lastOutPath = "";
      const workId = project.id;
      const chapterId = chapter.id;
      const resolveLiveWorkAndChapter = async () => {
        if (ctx.state && ctx.state.project && ctx.state.project.id === workId) {
          const liveProj = ctx.state.project;
          const liveCh = (liveProj.chapters || []).find((c) => c && c.id === chapterId) || null;
          if (liveCh) return { proj: liveProj, ch: liveCh, isLive: true };
        }
        if (api().directorGetProject) {
          try {
            const got = await api().directorGetProject(workId);
            if (got && got.ok && got.project) {
              const diskProj = C().normalizeWork(got.project);
              const diskCh = (diskProj.chapters || []).find((c) => c && c.id === chapterId) || null;
              return { proj: diskProj, ch: diskCh, isLive: false };
            }
          } catch (_) {}
        }
        return { proj: project, ch: chapter, isLive: false };
      };
      try {
        for (let i = 0; i < targets.length; i++) {
          if (canceled) break;
          const clip = (chapter.timeline && chapter.timeline.clips || []).find((x) => x && x.id === targets[i].id) || targets[i];
          const clipName = clip.label || String(clip.path || "").split(/[\\/]/).pop() || clip.id;
          const basePct = (i / targets.length) * 100;
          const spanPct = 100 / targets.length;
          const itemTitle = (isInterp ? "视频补帧" : "视频超分") + (targets.length > 1 ? ` (${i + 1}/${targets.length})` : ` · ${clipName}`);
          if (runKey && typeof eng.updateDirectorRun === "function") {
            eng.updateDirectorRun(runKey, {
              title: itemTitle,
              stateText: `${curModelName} · ${isInterp ? "补帧" : "超分"}「${clipName}」`,
              pct: Math.round(basePct + spanPct * 0.05),
            });
          }
          if (!modalDetached) {
            progTxt.textContent = `[${i + 1}/${targets.length}] 正在${isInterp ? "补帧" : "超分"}「${clipName}」…`;
            progFill.style.width = `${Math.round(basePct + spanPct * 0.1)}%`;
          }

          const r = await eng.runSingleVideoPost({
            kind: opKind,
            sourcePath: clip.path,
            options: {
              useCloud: cfg.useCloud,
              scale: cfg.scale,
              targetLongSide: cfg.targetLongSide,
              upscaleModel: cfg.upscaleModel,
              multiplier: cfg.multiplier,
              lowVram: cfg.lowVram,
              fps: Number(clip.fps) || (project.look && project.look.fps) || 24,
              durationSec: Number(clip.durationSec) || 0,
              registerRunQueue: false,
            },
            onActiveChange: (h) => { activeHandle = h; },
            onProgress: (msg, pct) => {
              const pVal = Number(pct) || 50;
              const totalPct = Math.min(99, Math.round(basePct + (spanPct * pVal) / 100));
              if (runKey && typeof eng.updateDirectorRun === "function") {
                eng.updateDirectorRun(runKey, {
                  title: itemTitle,
                  stateText: `${curModelName} · ${msg || (isInterp ? "补帧中…" : "超分中…")} (${totalPct}%)`,
                  pct: totalPct,
                });
              }
              if (!modalDetached) {
                progTxt.textContent = `[${i + 1}/${targets.length}] ${msg || (isInterp ? "补帧中…" : "超分中…")}`;
                progFill.style.width = `${totalPct}%`;
              }
            },
          });
          if (canceled || (r && r.cancelled)) {
            canceled = true;
            break;
          }
          if (!r || !r.ok) {
            errMsg = (r && r.error) || `片段「${clipName}」${isInterp ? "补帧" : "超分"}失败`;
            notify(errMsg, "err");
            break;
          }
          let finalPath = r.path;
          if (api().directorImportMedia) {
            try {
              const linkedSh = clip.fromShotId
                ? (chapter.shots || []).find((s) => s && s.id === clip.fromShotId)
                : null;
              const nextFac = isInterp ? 0 : Math.round((Number(clip.upscaleFactor) > 1 ? Number(clip.upscaleFactor) : 1) * (Number(cfg.scale) === 4 ? 4 : 2));
              const nextFps = isInterp ? Math.round((Number(clip.fps) || (project.look && project.look.fps) || 24) * (Number(cfg.multiplier) || 2)) : 0;
              const tagPart = isInterp ? `interp${nextFps}fps` : `up${nextFac}x`;
              const readableName = linkedSh
                ? `${linkedSh.code}_${tagPart}`
                : `${String(clip.label || "clip").replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g, "_").slice(0, 32)}_${tagPart}`;
              const imp = await api().directorImportMedia({
                projectId: workId,
                srcPath: r.path,
                category: "takes",
                chapterIndex: Number(chapter.index) || 1,
                segCode: linkedSh ? String(linkedSh.code || linkedSh.id) : "",
                readableName,
              });
              if (imp && imp.ok && imp.path) finalPath = imp.path;
            } catch (_) {}
          }
          lastOutPath = finalPath;
          let outMeta = { width: 0, height: 0, fps: 0, duration: 0 };
          if (typeof probeVideoSourceMeta === "function") {
            try { outMeta = Object.assign(outMeta, await probeVideoSourceMeta(finalPath)); } catch (_) {}
          }
          // 重新获取最新内存态/磁盘态作品，防止后台运行期间 reloadCurrentWork 替换引用导致成片丢失
          const live = await resolveLiveWorkAndChapter();
          const liveProj = live.proj;
          const liveCh = live.ch || chapter;
          const liveClip = (liveCh && liveCh.timeline && Array.isArray(liveCh.timeline.clips))
            ? liveCh.timeline.clips.find((x) => x && x.id === targets[i].id)
            : null;
          const baseClip = liveClip || clip;
          const patch = C().computeClipPostProcessMeta(baseClip, opKind, {
            outPath: finalPath,
            scale: cfg.scale,
            targetLongSide: cfg.targetLongSide,
            upscaleModel: cfg.upscaleModel,
            multiplier: cfg.multiplier,
            useCloud: !!r.useCloud,
            srcFps: Number(r.sourceMeta && r.sourceMeta.fps) || 0,
            outFps: Number(outMeta.fps) || 0,
            width: Number(outMeta.width) || 0,
            height: Number(outMeta.height) || 0,
            defaultFps: (liveProj.look && liveProj.look.fps) || 24,
          });
          // 若片段源自某个镜头，同时归档并采用增强 Take（保留原 Take 不变）
          const prevClipPath = baseClip.path;
          const cumPostMeta = C().computeVideoPostMeta({
            originalPath: patch.originalPath || prevClipPath,
            upscaleCount: baseClip.upscaleCount || 0,
            upscaleFactor: baseClip.upscaleFactor || 1,
            interpCount: baseClip.interpCount || 0,
            interpMultiplier: baseClip.interpMultiplier || 1,
            fps: baseClip.fps || 0,
            width: baseClip.width || 0,
            height: baseClip.height || 0,
            history: Array.isArray(baseClip.postProcessHistory) ? baseClip.postProcessHistory : [],
          }, opKind, {
            fromPath: prevClipPath,
            outPath: finalPath,
            scale: cfg.scale,
            targetLongSide: cfg.targetLongSide,
            upscaleModel: cfg.upscaleModel,
            multiplier: cfg.multiplier,
            useCloud: !!r.useCloud,
            srcFps: Number(r.sourceMeta && r.sourceMeta.fps) || 0,
            outFps: Number(outMeta.fps) || 0,
            width: Number(outMeta.width) || 0,
            height: Number(outMeta.height) || 0,
            defaultFps: (liveProj.look && liveProj.look.fps) || 24,
          });
          if (baseClip.fromShotId && liveCh) {
            const sh = (liveCh.shots || []).find((s) => s && s.id === baseClip.fromShotId);
            if (sh) {
              if (!Array.isArray(sh.takes)) sh.takes = [];
              const newTk = C().normalizeTake({
                kind: "video",
                path: finalPath,
                stage: isInterp ? "interpolated" : "upscaled",
                suffix: C().nextTakeSuffix(sh.takes, isInterp ? `${patch.fps}fps` : `${patch.upscaleFactor}x`),
                parentTakeId: sh.selectedTakeId || "",
                postProcess: cumPostMeta,
                useCloud: !!r.useCloud,
                durationSec: Number(outMeta.duration) || Number(baseClip.sourceDurationSec) || Number(baseClip.durationSec) || 0,
                status: "selected",
              }, sh.takes.length);
              sh.takes.push(newTk);
              sh.selectedTakeId = newTk.id;
              sh.takes.forEach((t) => { if (t) t.status = t.id === newTk.id ? "selected" : "candidate"; });
            }
          }
          // 同步更新同源的全局/章节视频素材（保留原片，新高清设为默认主图/视频）
          const normPathCmp = (p) => String(p || "").replace(/\\/g, "/").toLowerCase().trim();
          const matchOrig = normPathCmp(patch.originalPath || prevClipPath);
          const matchPrev = normPathCmp(prevClipPath);
          const syncLists = [
            (liveProj.global && Array.isArray(liveProj.global.assets)) ? liveProj.global.assets : [],
            ...(Array.isArray(liveProj.chapters) ? liveProj.chapters.map((ch) => (ch && Array.isArray(ch.assets)) ? ch.assets : []) : []),
          ];
          for (const astList of syncLists) {
            for (const ast of astList) {
              if (!ast || ast.kind !== "video") continue;
              const aMediaN = normPathCmp(ast.mediaPath);
              const hitAst = (aMediaN && (aMediaN === matchOrig || aMediaN === matchPrev))
                || (Array.isArray(ast.refGallery) && ast.refGallery.some((g) => g && (normPathCmp(g.path) === matchOrig || normPathCmp(g.path) === matchPrev)));
              if (!hitAst) continue;
              if (!Array.isArray(ast.refGallery)) ast.refGallery = [];
              if (ast.mediaPath && !ast.refGallery.some((g) => g && normPathCmp(g.path) === normPathCmp(ast.mediaPath))) {
                ast.refGallery.push({ id: C().uid("ref"), path: ast.mediaPath, role: "original", label: "原片", isPrimary: false });
              }
              ast.refGallery.forEach((g) => { if (g) g.isPrimary = false; });
              ast.refGallery.push({
                id: C().uid("ref"),
                path: finalPath,
                role: isInterp ? "interpolated" : "upscaled",
                label: isInterp ? `补帧 ${cumPostMeta.fps}fps` : `超分 ${cumPostMeta.upscaleFactor}x`,
                isPrimary: true,
              });
              ast.mediaPath = finalPath;
              ast.videoPostMeta = cumPostMeta;
              ast.rev = (Number(ast.rev) || 1) + 1;
              if (typeof C().syncAssetRefFields === "function") C().syncAssetRefFields(ast);
            }
          }
          if (liveClip) {
            if (live.isLive && nle.ctxRef && nle.ctxRef.chapter === liveCh) {
              const opRes = runOp(Object.assign({ type: "update_clip", clipId: liveClip.id }, patch), { skipRender: true });
              if (opRes && opRes.ok) okCnt++;
            } else {
              Object.assign(liveClip, patch);
              if (typeof C().normalizeTimeline === "function" && liveCh && liveCh.timeline) {
                liveCh.timeline = C().normalizeTimeline(liveCh.timeline);
              }
              okCnt++;
            }
          } else {
            okCnt++;
          }
          if (live.isLive) {
            if (typeof ctx.saveProjectNow === "function") await ctx.saveProjectNow();
            else saveProject();
          } else if (api().directorSaveProject) {
            try { await api().directorSaveProject(liveProj); } catch (_) {}
          }
          safeRerender();
          if (!modalDetached) {
            progFill.style.width = `${Math.round(basePct + spanPct)}%`;
          }
        }
      } finally {
        activeHandle = null;
        running = false;
        if (runKey && typeof eng.endDirectorRun === "function") {
          eng.endDirectorRun(runKey, { aborted: canceled });
          runKey = "";
        }
        saveProject();
        safeRerender();
      }

      if (okCnt > 0) {
        const outBase = lastOutPath ? String(lastOutPath).split(/[\\/]/).pop() : "";
        notify(
          `已完成 ${okCnt} 个片段的${isInterp ? "补帧" : "超分"}${outBase ? `（${outBase}）` : ""}，原片已保留并原地替换剪辑台片段${canceled ? "（已停止）" : ""}`,
          errMsg || canceled ? "warn" : "ok",
        );
      } else if (canceled) {
        notify(`已停止${isInterp ? "补帧" : "超分"}任务`, "warn");
      }

      if (modalDetached) return;
      const curBtns = getFooterBtns();
      if (!errMsg || canceled) {
        closeModal();
      } else {
        progTxt.textContent = `处理中止：${errMsg}`;
        [scopeSel, engSel, scSel, resSel, customResInp, modelSel, multSel, lvCb].forEach((x) => { if (x) x.disabled = false; });
        if (curBtns.startBtn) {
          curBtns.startBtn.disabled = false;
          curBtns.startBtn.textContent = isInterp ? "重试补帧" : "重试超分";
          curBtns.startBtn.title = "";
        }
        if (curBtns.cancelBtn) {
          curBtns.cancelBtn.textContent = "关闭";
          curBtns.cancelBtn.classList.remove("bad");
        }
      }
    };

    openModal(
      isInterp ? "🎞 剪辑台成片补帧" : "✨ 剪辑台成片超分",
      body,
      [
        {
          label: "取消",
          onClick: () => {
            if (running) {
              stopJob();
            } else {
              closeModal();
            }
          },
        },
        {
          label: isInterp ? "开始补帧" : "开始超分",
          primary: true,
          onClick: runProcess,
        },
      ],
      {
        width: "540px",
        onClose: () => {
          if (running) {
            modalDetached = true;
            notify(`${isInterp ? "补帧" : "超分"}已转入后台运行，可在左下角运行队列查看进度或停止`, "ok");
          }
        },
      },
    );
  }

  function bindKeys() {
    if (nle.keyBound) return;
    nle.keyBound = true;
    document.addEventListener("keydown", (e) => {
      const ctx = nle.ctxRef;
      if (!ctx || !ctx.isActive()) return;
      const tag = (document.activeElement && document.activeElement.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (document.activeElement && document.activeElement.isContentEditable)) return;
      const hasBlockingOverlay = () => {
        if (typeof filePeekIsOpen === "function" && filePeekIsOpen()) return true;
        if (document.querySelector(".dr-modal-mask, .mt-dialog, .overlay.open, #overlay.open")) return true;
        const tgt = e.target && e.target.nodeType === 1 ? e.target : null;
        if (tgt && tgt.closest && tgt.closest(".dr-modal-mask, .mt-dialog, #filePeek, .overlay")) return true;
        return false;
      };
      if (e.code === "Space") { e.preventDefault(); togglePlayback(); }
      else if (e.key === "Home") { e.preventDefault(); nle.playheadSec = 0; syncMonitorAt(0, { autoFollow: true }); }
      else if (e.key === "End") {
        e.preventDefault();
        const tl = ensureTimeline(ctx.chapter, ctx.project);
        nle.playheadSec = C().timelineDurationSec(tl);
        syncMonitorAt(nle.playheadSec, { autoFollow: true });
      } else if (e.key === "j" || e.key === "J") {
        e.preventDefault();
        nle.playheadSec = Math.max(0, nle.playheadSec - 1);
        syncMonitorAt(nle.playheadSec, { autoFollow: true });
      } else if (e.key === "k" || e.key === "K") {
        e.preventDefault();
        if (nle.playing) { stopPlayback(); syncMonitorAt(nle.playheadSec); }
      } else if (e.key === "l" || e.key === "L") {
        e.preventDefault();
        if (!nle.playing) startPlayback();
        else { nle.playheadSec += 1; syncMonitorAt(nle.playheadSec, { autoFollow: true }); }
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        zoomAnchored(nle.pxPerSec * 1.28);
      } else if (e.key === "-") {
        e.preventDefault();
        zoomAnchored(nle.pxPerSec / 1.28);
      } else if (e.shiftKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        zoomToFitAll();
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "a") {
        if (hasBlockingOverlay()) return;
        e.preventDefault();
        e.stopPropagation();
        selectAllClips();
      } else if (e.key === "Escape" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (hasBlockingOverlay() || document.querySelector(".dr-ctx-menu")) return;
        if (nle.fullscreen) {
          e.preventDefault();
          setNleFullscreen(false);
          return;
        }
        if (nle.selectedClipIds.size || nle.selectedClipId || nle.selectedGap) {
          e.preventDefault();
          setSingleSelection("");
          nle.selectedGap = null;
          ctx.rerender();
        }
      } else if ((e.key === "f" || e.key === "F") && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (hasBlockingOverlay()) return;
        e.preventDefault();
        setNleFullscreen(!nle.fullscreen);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
        if (nle.selectedClipId) { e.preventDefault(); duplicateSelected(); }
      } else if (e.key === "v" || e.key === "V") { nle.tool = "select"; ctx.rerender(); }
      else if (e.key === "b" || e.key === "B") { nle.tool = "razor"; ctx.rerender(); }
      else if (e.key === "s" || e.key === "S") { e.preventDefault(); splitAtPlayhead(); }
      else if (e.key === "n" || e.key === "N") { nle.snap = !nle.snap; ctx.rerender(); }
      else if (e.key === "Delete" || e.key === "Backspace") {
        if (nle.selectedClipIds.size || nle.selectedClipId || nle.selectedGap) {
          e.preventDefault();
          deleteSelected(e.shiftKey);
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey) {
        e.preventDefault(); doUndo();
      } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === "y" || (e.key.toLowerCase() === "z" && e.shiftKey))) {
        e.preventDefault(); doRedo();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        const fps = (ctx.chapter && ctx.chapter.timeline && ctx.chapter.timeline.fps) || 24;
        nle.playheadSec = Math.max(0, nle.playheadSec - 1 / fps);
        syncMonitorAt(nle.playheadSec, { autoFollow: true });
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        const fps = (ctx.chapter && ctx.chapter.timeline && ctx.chapter.timeline.fps) || 24;
        nle.playheadSec = nle.playheadSec + 1 / fps;
        syncMonitorAt(nle.playheadSec, { autoFollow: true });
      }
    });
  }

  function buildSpeedControl(selClip, ctx) {
    const wrap = el("div", "dr-nle-speed-ctrl");
    const ticks = (C() && Array.isArray(C().SPEED_TICKS) && C().SPEED_TICKS.length)
      ? C().SPEED_TICKS
      : [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 10, 12, 14, 16];
    const curSpd = normSpeed(selClip.speed);

    const row = el("div", "dr-nle-speed-row");
    const decBtn = el("button", "dr-btn xs", "−");
    decBtn.type = "button";
    decBtn.title = "减速一档（1x 附近 0.1x / 2x 后 0.5x / 4x 后 1x / 8x 后 2x）";
    const numInp = document.createElement("input");
    numInp.type = "number";
    numInp.className = "dr-input sm dr-mono dr-nle-speed-inp";
    numInp.min = "0.1";
    numInp.max = "16";
    numInp.step = "any";
    numInp.value = String(curSpd);
    const xLbl = el("span", "dr-mu dr-mono", "x");
    const incBtn = el("button", "dr-btn xs", "+");
    incBtn.type = "button";
    incBtn.title = "加速一档";
    const rstBtn = el("button", "dr-btn xs", "1x");
    rstBtn.type = "button";
    rstBtn.title = "重置为 1x 原速";

    const slider = document.createElement("input");
    slider.type = "range";
    slider.className = "dr-nle-speed-slider";
    slider.min = "0";
    slider.max = String(ticks.length - 1);
    slider.step = "1";
    slider.value = String(C().speedToTickIndex ? C().speedToTickIndex(curSpd) : 9);

    const applySpd = (val, liveOnly) => {
      const s = normSpeed(val);
      numInp.value = String(s);
      if (C().speedToTickIndex) slider.value = String(C().speedToTickIndex(s));
      const res = runOp({ type: "update_clip", clipId: selClip.id, speed: s }, { noUndo: !!liveOnly, skipRender: !!liveOnly });
      if (liveOnly && res && res.clip) {
        if (nle.zoomRefs && nle.zoomRefs.refreshTimelineInner) nle.zoomRefs.refreshTimelineInner();
        syncMonitorAt(nle.playheadSec);
      }
    };

    slider.addEventListener("pointerdown", () => {
      if (ctx.chapter && ctx.chapter.timeline) pushUndo(ctx.chapter.timeline);
    });
    slider.oninput = () => {
      const idx = Math.max(0, Math.min(ticks.length - 1, Math.round(Number(slider.value) || 0)));
      applySpd(ticks[idx], true);
    };
    slider.onchange = () => {
      const idx = Math.max(0, Math.min(ticks.length - 1, Math.round(Number(slider.value) || 0)));
      numInp.value = String(ticks[idx]);
      ctx.saveProject();
      ctx.rerender();
    };
    numInp.onchange = () => {
      const v = parseFloat(numInp.value);
      if (!Number.isFinite(v)) { numInp.value = String(normSpeed(selClip.speed)); return; }
      applySpd(v, false);
    };
    decBtn.onclick = () => applySpd(C().stepSpeed ? C().stepSpeed(selClip.speed, -1) : Math.max(0.1, curSpd - 0.1), false);
    incBtn.onclick = () => applySpd(C().stepSpeed ? C().stepSpeed(selClip.speed, 1) : Math.min(16, curSpd + 0.1), false);
    rstBtn.onclick = () => applySpd(1, false);

    row.append(decBtn, numInp, xLbl, incBtn, rstBtn);
    const tickLabels = el("div", "dr-nle-speed-ticks");
    ["0.1x", "1x", "2x", "4x", "8x", "16x"].forEach((t) => tickLabels.appendChild(el("span", "", t)));
    wrap.append(row, slider, tickLabels);
    return wrap;
  }

  function buildMediaTile({ item, badge, durationSec, isAudio, mediaPath, onQuickAdd, onDoubleAdd, onClick, multiCount, isExpanded, isSelectedTake, extraDragPayload, ctx }) {
    const hasMulti = Number(multiCount) > 1;
    const tile = el(
      "div",
      "dr-nle-tile" +
        (hasMulti ? " has-multi-takes" : "") +
        (isExpanded ? " is-expanded" : "") +
        (isSelectedTake ? " is-selected-take" : ""),
    );
    tile.draggable = true;
    if (mediaPath) tile.dataset.mediaPath = mediaPath;
    tile.title = hasMulti
      ? `${item.label}\n共 ${multiCount} 个 Take · 点击展开选择并拖入下方轨道（拖入后自动收纳）`
      : `${item.label}${mediaPath ? "\n拖入下方时间轴任意轨道 · 双击快速入轨" : "\n占位镜头（可先拖入时间轴调整分镜时长）"}`;

    const thumb = el("div", "dr-nle-tile-thumb" + (isAudio ? " is-audio" : ""));
    if (isAudio) {
      thumb.appendChild(el("div", "dr-nle-tile-wave", "♪"));
    } else if (mediaPath && (isImgPath(mediaPath) || isVidPath(mediaPath))) {
      thumb.dataset.imgName = item.label || String(mediaPath).split(/[\\/]/).pop();
      const thumbImg = makeThumbImg(mediaPath, { edge: 260, container: thumb, fallbackText: item.placeholder || "无预览" });
      if (thumbImg) thumbImg.draggable = false;
      thumb.appendChild(thumbImg);
    } else {
      thumb.appendChild(el("span", "dr-mu", item.placeholder || "待生成"));
    }

    if (badge) thumb.appendChild(el("span", "dr-nle-tile-badge", badge));
    if (hasMulti) {
      thumb.appendChild(el("span", "dr-nle-tile-takes", `${multiCount} Takes ${isExpanded ? "▴" : "▾"}`));
    }
    if (durationSec > 0) {
      thumb.appendChild(el("span", "dr-nle-tile-dur", fmtDurShort(durationSec)));
    } else if (mediaPath && (isAudio || isVidPath(mediaPath))) {
      thumb.appendChild(el("span", "dr-nle-tile-dur", "..."));
    }

    const acts = el("div", "dr-nle-tile-acts");
    if (mediaPath && typeof window.openFilePeek === "function") {
      const pv = el("button", "dr-nle-tile-btn", "👁");
      pv.type = "button";
      pv.title = "预览文件";
      pv.onclick = (e) => { e.stopPropagation(); window.openFilePeek(mediaPath); };
      acts.appendChild(pv);
    }
    const addB = el("button", "dr-nle-tile-btn pri", "+");
    addB.type = "button";
    addB.title = item.addTitle || "加入时间轴";
    addB.onclick = (e) => { e.stopPropagation(); onQuickAdd && onQuickAdd(); };
    acts.appendChild(addB);
    thumb.appendChild(acts);

    const name = el("div", "dr-nle-tile-name", item.label || "未命名");
    tile.append(thumb, name);

    if (typeof onClick === "function") {
      tile.addEventListener("click", (e) => {
        if (e.target && e.target.closest && e.target.closest("button")) return;
        onClick(e);
      });
    }
    tile.addEventListener("dblclick", () => { onDoubleAdd ? onDoubleAdd() : (onQuickAdd && onQuickAdd()); });
    tile.addEventListener("contextmenu", (ev) => {
      if (!ST() || typeof ST().openContextMenu !== "function") return;
      ST().openContextMenu(ev, [
        { header: item.label || "素材" },
        { label: "加入时间轴", onClick: () => (onQuickAdd && onQuickAdd()) },
        (mediaPath && typeof window.openFilePeek === "function") ? {
          label: "预览文件",
          onClick: () => window.openFilePeek(mediaPath),
        } : null,
        (item.fromShotId && ctx && ctx.state) ? {
          label: "跳转到片段编辑",
          onClick: () => {
            ctx.state.selectedShotId = item.fromShotId;
            ctx.state.tab = "chapter";
            ctx.state.chapterSubTab = "storyboard";
            ctx.rerender && ctx.rerender();
          },
        } : null,
        mediaPath ? {
          label: "在资源管理器中显示",
          onClick: () => ST().revealFileInExplorer(mediaPath, ctx && ctx.notify),
        } : null,
      ], { anchorEl: tile });
    });
    tile.addEventListener("dragstart", (e) => {
      const liveDur = mediaPath ? (getKnownMediaDuration(mediaPath, null) || Number(durationSec) || 0) : (Number(durationSec) || 3);
      nle.draggingBinItem = Object.assign({
        kind: item.kind,
        path: mediaPath || "",
        label: item.label || "片段",
        durationSec: liveDur > 0 ? liveDur : 3,
        sourceDurationSec: (isAudio || (item.kind === "video" && mediaPath && isVidPath(mediaPath))) && liveDur > 0 ? liveDur : 0,
        fromShotId: item.fromShotId || "",
        defaultTrackId: item.defaultTrackId || (isAudio ? "a1" : "v1"),
        isVocal: item.isVocal,
        lyricsText: item.lyricsText,
        lyricsCues: item.lyricsCues,
        lyricsAligned: item.lyricsAligned,
      }, extraDragPayload || {});
      if (e.dataTransfer) {
        try {
          e.dataTransfer.effectAllowed = "copy";
          e.dataTransfer.setData("application/x-mtnode-dr-clip", JSON.stringify(nle.draggingBinItem));
          e.dataTransfer.setData("text/plain", item.label || "clip");
        } catch (_) {}
      }
      requestAnimationFrame(() => {
        if (!nle.draggingBinItem) return;
        tile.classList.add("is-dragging");
        document.querySelectorAll(".dr-nle-inner").forEach((n) => n.classList.add("is-dragging"));
      });
    });
    tile.addEventListener("dragend", () => {
      tile.classList.remove("is-dragging");
      nle.draggingBinItem = null;
      document.querySelectorAll(".dr-nle-inner.is-dragging").forEach((n) => n.classList.remove("is-dragging"));
      document.querySelectorAll(".dr-nle-drop-ghost").forEach((g) => { g.style.display = "none"; });
      document.querySelectorAll(".dr-nle-snap-guide").forEach((g) => { g.style.display = "none"; });
      document.querySelectorAll(".dr-nle-lane.drag-over").forEach((l) => l.classList.remove("drag-over"));
      document.querySelectorAll(".dr-nle-edge-zone.active").forEach((z) => z.classList.remove("active"));
      if (typeof window.__drFlushAfterNleDrag === "function") {
        try { window.__drFlushAfterNleDrag(); } catch (_) {}
      }
    });

    if (!mediaPath && ctx && item.isShot && !item.placeholder) {
      thumb.title = "尚未生成成片，可作为分镜段落拖入时间轴";
    }
    return tile;
  }

  function renderInspector(inspBd, tl, ctx) {
    const { project, chapter, saveProject, rerender, notify } = ctx;
    const ids = getSelectedIds(tl);

    if (nle.selectedGap && !ids.size) {
      const g = nle.selectedGap;
      const tr = tl.tracks.find((t) => t && t.id === g.trackId);
      const sec = el("div", "dr-sec");
      sec.appendChild(el("div", "dr-lbl", "空隙区间"));
      const kv = el("div", "dr-kv");
      kv.append(el("span", "dr-mu", "轨道"), el("span", "", tr ? tr.name : g.trackId));
      kv.append(el("span", "dr-mu", "区间"), el("span", "dr-mono", `${g.startSec.toFixed(2)}s ~ ${g.endSec.toFixed(2)}s`));
      kv.append(el("span", "dr-mu", "时长"), el("span", "dr-mono", `${g.durationSec.toFixed(2)}s`));
      sec.appendChild(kv);
      const delGapBtn = el("button", "dr-btn sm bad", "删除空隙（波纹前移）");
      delGapBtn.style.cssText = "width:100%;margin-top:10px;";
      delGapBtn.onclick = () => deleteSelectedGap();
      sec.appendChild(delGapBtn);
      inspBd.appendChild(sec);
      return;
    }

    if (ids.size > 1) {
      const group = tl.clips.filter((c) => c && ids.has(c.id));
      const minSt = Math.min(...group.map((c) => Number(c.timelineStartSec) || 0));
      const maxEd = Math.max(...group.map((c) => (Number(c.timelineStartSec) || 0) + (Number(c.durationSec) || 0)));
      const sec = el("div", "dr-sec");
      sec.appendChild(el("div", "dr-lbl", `已群选 ${group.length} 个片段`));
      const kv = el("div", "dr-kv");
      kv.append(el("span", "dr-mu", "覆盖区间"), el("span", "dr-mono", `${minSt.toFixed(2)}s ~ ${maxEd.toFixed(2)}s`));
      kv.append(el("span", "dr-mu", "跨度"), el("span", "dr-mono", `${(maxEd - minSt).toFixed(2)}s`));
      sec.appendChild(kv);
      const avGroup = group.filter((c) => c.kind === "video" || c.kind === "audio");
      if (avGroup.length) {
        const allMuted = avGroup.every((c) => c.muted);
        const mRow = el("label", "dr-row");
        mRow.style.marginTop = "8px";
        const mCb = document.createElement("input");
        mCb.type = "checkbox";
        mCb.checked = allMuted;
        mCb.onchange = () => {
          pushUndo(tl);
          avGroup.forEach((c) => { c.muted = mCb.checked; });
          saveProject();
          rerender();
        };
        mRow.append(mCb, el("span", "", "全部静音"));
        sec.appendChild(mRow);
      }
      sec.appendChild(el("div", "dr-mu", "Ctrl+A 全选，Esc 取消选中；可直接按住任意已选片段整体拖动移位；Delete 删除，Shift+Delete 波纹删。"));
      inspBd.appendChild(sec);
      return;
    }

    const selClip = tl.clips.find((c) => c && c.id === nle.selectedClipId) || null;
    if (!selClip) {
      inspBd.appendChild(el("div", "dr-mu", "点击片段或分镜分段以编辑内容、精准时间、倍速或文本；空白处拖拉可群选，点击空隙阴影可波纹删除。"));
      const mixSec = el("div", "dr-sec");
      mixSec.style.marginTop = "14px";
      mixSec.appendChild(el("div", "dr-lbl", "全局混音"));
      const dkL = el("label", "dr-row");
      const dkC = document.createElement("input");
      dkC.type = "checkbox";
      dkC.checked = !(tl.audioMix && tl.audioMix.ducking === false);
      dkC.onchange = () => { runOp({ type: "set_mix", audioMix: { ducking: dkC.checked } }, { noUndo: true, skipRender: true }); };
      dkL.append(dkC, el("span", "", "对白出现时压低配乐"));
      mixSec.appendChild(dkL);
      inspBd.appendChild(mixSec);
      return;
    }

    if (selClip.kind === "text") {
      inspBd.appendChild(el("div", "dr-lbl", "注释内容"));
      const tta = makeAutoTa("dr-textarea sm dr-auto-ta", {
        rows: 4,
        value: selClip.text || selClip.label || "",
        placeholder: "输入导演注释内容（Agent 可通过 MCP 读取，用于指导剧情、分镜与提示词修改）…",
      });
      tta.id = "drNleNoteText";
      tta.style.marginBottom = "10px";
      tta.oninput = () => {
        selClip.text = tta.value;
        selClip.label = "";
        const cEl = document.querySelector(`.dr-nle-clip[data-clip-id="${selClip.id}"] .dr-nle-clip-lbl`);
        if (cEl) cEl.textContent = `${selClip.showInPreview === false ? "[隐] " : ""}${String(tta.value || "（空注释）").trim()}`;
        syncMonitorAt(nle.playheadSec);
      };
      tta.onchange = () => runOp({ type: "update_clip", clipId: selClip.id, text: tta.value });
      inspBd.appendChild(tta);
    }

    const kv = el("div", "dr-kv");
    kv.style.alignItems = "start";
    if (selClip.kind !== "text") {
      kv.appendChild(el("span", "dr-mu", "名称"));
      const nm = makeAutoTa("dr-textarea sm dr-auto-ta", { rows: 2, value: selClip.label || "", placeholder: "片段名称" });
      nm.onchange = () => runOp({ type: "update_clip", clipId: selClip.id, label: nm.value });
      kv.appendChild(nm);
    }

    kv.appendChild(el("span", "dr-mu", "起点(s)"));
    const stI = el("input", "dr-input sm dr-mono");
    stI.type = "number"; stI.step = "0.1"; stI.min = "0"; stI.value = String(selClip.timelineStartSec);
    stI.onchange = () => runOp({ type: "move_clip", clipId: selClip.id, timelineStartSec: Number(stI.value) });
    kv.appendChild(stI);

    kv.appendChild(el("span", "dr-mu", "时长(s)"));
    const mediaMaxDur = C().maxMediaDurationSec ? C().maxMediaDurationSec(selClip) : Infinity;
    const durWrap = el("div", "dr-col");
    durWrap.style.gap = "2px";
    const duI = el("input", "dr-input sm dr-mono");
    duI.type = "number"; duI.step = "0.1"; duI.min = "0.2";
    if (Number.isFinite(mediaMaxDur)) duI.max = String(mediaMaxDur);
    duI.value = String(selClip.durationSec);
    duI.onchange = () => {
      const wantDur = Math.max(0.2, Number(duI.value) || selClip.durationSec);
      const r = runOp({ type: "update_clip", clipId: selClip.id, durationSec: wantDur });
      if (r && r.clip && Number(r.clip.durationSec) < wantDur - 0.01) {
        notify(`已限制为最大可用时长 ${Number(r.clip.durationSec).toFixed(2)}s`, "warn");
      }
    };
    durWrap.appendChild(duI);
    if (C().hasBoundedSourceMedia && C().hasBoundedSourceMedia(selClip) && Number(selClip.sourceDurationSec) > 0) {
      durWrap.appendChild(el("span", "dr-mu dr-mono", `原长 ${Number(selClip.sourceDurationSec).toFixed(2)}s（上限 ${Number.isFinite(mediaMaxDur) ? mediaMaxDur.toFixed(2) : "-"}s）`));
    }
    kv.appendChild(durWrap);

    if (selClip.kind === "video" || selClip.kind === "audio") {
      kv.appendChild(el("span", "dr-mu", "倍速"));
      kv.appendChild(buildSpeedControl(selClip, ctx));

      kv.appendChild(el("span", "dr-mu", "音量"));
      const volRow = el("div", "dr-nle-insp-vol-row");
      const vl = document.createElement("input");
      vl.type = "range"; vl.min = "0"; vl.max = "2"; vl.step = "0.02";
      const curV = Number.isFinite(Number(selClip.volume)) ? Number(selClip.volume) : 1;
      vl.value = String(curV);
      const vlLbl = el("span", "dr-nle-insp-vol-lbl dr-mono", `${Math.round(curV * 100)}% (${fmtVolumeDb(curV)})`);
      vl.oninput = () => {
        const nv = Number(vl.value);
        selClip.volume = nv;
        vlLbl.textContent = `${Math.round(nv * 100)}% (${fmtVolumeDb(nv)})`;
        const trObj = tl.tracks.find((t) => t && t.id === selClip.trackId);
        const cEl = document.querySelector(`.dr-nle-clip[data-clip-id="${selClip.id}"]`);
        if (cEl) {
          drawAudioClipWaveform(cEl, nle.waveDataCache.get(selClip.path), selClip, trObj, nle.zoomRefs && nle.zoomRefs.lanesWrap, { activeGain: true });
          const cH = cEl.clientHeight || 46;
          const vHit = cEl.querySelector(".dr-nle-vol-hit");
          if (vHit) vHit.style.top = `${volToGainY(nv, cH)}px`;
          const poly = cEl.querySelector(".dr-nle-vol-hit-path");
          if (poly && (!Array.isArray(selClip.volumeKeyframes) || !selClip.volumeKeyframes.length)) {
            const yf = volToGainY(nv, cH);
            const w = cEl.clientWidth || 100;
            poly.setAttribute("points", `0,${yf} ${w},${yf}`);
          }
          const vTip = cEl.querySelector(".dr-nle-vol-tip");
          if (vTip) vTip.textContent = `${fmtVolumeDb(nv)} · ${Math.round(nv * 100)}%`;
          const vBadge = cEl.querySelector(".dr-nle-audio-badge.is-vol");
          if (vBadge) vBadge.textContent = selClip.muted ? "静音" : `${Math.round(nv * 100)}% · ${fmtVolumeDb(nv).replace(" ", "")}`;
        }
        syncMonitorAt(nle.playheadSec);
      };
      vl.onchange = () => runOp({ type: "update_clip", clipId: selClip.id, volume: Number(vl.value) });
      volRow.append(vl, vlLbl);
      kv.appendChild(volRow);

      kv.appendChild(el("span", "dr-mu", "静音"));
      const mc = document.createElement("input"); mc.type = "checkbox"; mc.checked = !!selClip.muted;
      mc.onchange = () => runOp({ type: "update_clip", clipId: selClip.id, muted: mc.checked });
      kv.appendChild(mc);

      if (selClip.kind === "video" && selClip.path && isVidPath(selClip.path)) {
        kv.appendChild(el("span", "dr-mu", "分离音频"));
        const dtRow = el("div", "dr-row");
        dtRow.style.cssText = "gap:6px;flex-wrap:wrap;align-items:center;";
        const dtBtn = el("button", "dr-btn xs", selClip.audioDetached ? "重新分离音频" : "分离音频（自动静音）");
        dtBtn.type = "button";
        dtBtn.onclick = () => { void detachAudioForClips(ctx, [selClip]); };
        dtRow.appendChild(dtBtn);
        if (selClip.audioDetached) {
          dtRow.appendChild(el("span", "dr-mu", "✓ 已分离（原视频已静音）"));
        }
        kv.appendChild(dtRow);
      }

      if (selClip.kind === "audio") {
        const kfs = Array.isArray(selClip.volumeKeyframes) ? selClip.volumeKeyframes : [];
        kv.appendChild(el("span", "dr-mu", "音量关键帧"));
        const kfRow = el("div", "dr-row");
        kfRow.style.gap = "6px";
        if (kfs.length) {
          kfRow.appendChild(el("span", "dr-mu", `${kfs.length} 个标记点 · 双击线添加 / 双击点删除`));
          const clrB = el("button", "dr-btn xs", "清除关键帧");
          clrB.type = "button";
          clrB.onclick = () => runOp({ type: "update_clip", clipId: selClip.id, volumeKeyframes: [] });
          kfRow.appendChild(clrB);
        } else {
          kfRow.appendChild(el("span", "dr-mu", "双击音量线可添加动态关键帧"));
        }
        kv.appendChild(kfRow);

        // Vocal 配乐与严格时间戳对轨歌词设置（字幕级规范，禁止提示词估算）
        const vInfo = resolveClipVocalInfo(selClip, project, chapter);
        kv.appendChild(el("span", "dr-mu", "配乐歌词"));
        const vRow = el("label", "dr-row");
        const vCb = document.createElement("input");
        vCb.type = "checkbox";
        vCb.checked = !!vInfo.isVocal;
        vCb.onchange = () => runOp({ type: "update_clip", clipId: selClip.id, isVocal: vCb.checked });
        vRow.append(vCb, el("span", "", vInfo.cues.length ? `已对轨 · ${vInfo.cues.length} 句` : "含人声 Vocal（未写入时间戳歌词）"));
        kv.appendChild(vRow);

        if (vInfo.isVocal) {
          kv.appendChild(el("span", "dr-mu", "对轨歌词"));
          const lyrBox = el("div", "dr-col");
          lyrBox.style.gap = "5px";
          const curSrt = C().formatLyricsCuesToSrt ? C().formatLyricsCuesToSrt(vInfo.cues) : "";
          const lyrTa = makeAutoTa("dr-textarea sm dr-mono dr-auto-ta", {
            rows: 4,
            value: curSrt,
            placeholder: "仅接受精确起止时间戳：\n1\n00:00:01,200 --> 00:00:04,500\n第一句歌词\n\n或 JSON: [{\"startSec\":1.2,\"endSec\":4.5,\"text\":\"...\"}]",
          });
          const lyrActs = el("div", "dr-row");
          lyrActs.style.cssText = "gap:4px;flex-wrap:wrap;";
          const applyB = el("button", "dr-btn xs", "应用 SRT/JSON");
          applyB.type = "button";
          applyB.onclick = () => {
            const raw = lyrTa.value.trim();
            if (!raw) { notify("请输入带精确起止时间戳的 SRT/VTT/JSON 或成对起止 LRC", "warn"); return; }
            const srcDur = Number(selClip.sourceDurationSec) > 0 ? Number(selClip.sourceDurationSec) : (getKnownMediaDuration(selClip.path, vInfo.asset) || 0);
            let parsed = [];
            if (raw.startsWith("[") || raw.startsWith("{")) {
              try {
                const j = JSON.parse(raw);
                const arr = Array.isArray(j) ? j : (j && Array.isArray(j.cues) ? j.cues : null);
                if (!arr) { notify("JSON 需为数组或含 cues 字段的对象", "err"); return; }
                const v = C().validateLyricsCues(arr, srcDur || undefined);
                if (!v.ok) { notify("校验失败：" + v.error, "err"); return; }
                parsed = v.cues;
              } catch (e) {
                notify("JSON 解析失败：" + ((e && e.message) || e), "err");
                return;
              }
            } else {
              parsed = C().parseLyricsToCues ? C().parseLyricsToCues(raw, srcDur || undefined) : [];
              if (!parsed.length) {
                notify("缺少精确起止时间戳或存在重叠，禁止使用未对轨纯文本估算", "err");
                return;
              }
            }
            const okRes = runOp({ type: "update_clip", clipId: selClip.id, isVocal: true, lyricsCues: parsed, lyricsAligned: true });
            if (okRes && okRes.ok && vInfo.asset) {
              if (!vInfo.asset.audioProfile || typeof vInfo.asset.audioProfile !== "object") {
                vInfo.asset.audioProfile = C().createDefaultAudioProfile({ role: "bgm", instrumental: false });
              }
              vInfo.asset.audioProfile.lyricsCues = C().clone(parsed);
              saveProject();
            }
            if (okRes && okRes.ok) notify(`已写入 ${parsed.length} 句精确对轨歌词`, "ok");
          };
          const alignB = el("button", "dr-btn xs cyan", "自动语音对轨");
          alignB.type = "button";
          alignB.title = "使用本地 SenseVoice + FFmpeg 按音频真实人声生成精确时间戳";
          alignB.onclick = () => { void runLyricsAlignForClip(selClip, tl, ctx); };
          const mcpB = el("button", "dr-btn xs", "MCP 写入指令");
          mcpB.type = "button";
          mcpB.title = "复制 mtnode_director 的 timeline_lyrics_set 规范化写入指令给第三方 Agent";
          mcpB.onclick = () => {
            const msg = buildLyricsMcpPrompt(project, chapter, selClip);
            if (ST() && typeof ST().showMcpPromptPopover === "function") {
              ST().showMcpPromptPopover({ title: "对轨歌词 MCP 写入指令", text: msg, notify });
            } else if (typeof appClipboardWrite === "function") {
              appClipboardWrite(msg);
              notify("已复制 timeline_lyrics_set MCP 写入指令", "ok");
            }
          };
          const clrLyrB = el("button", "dr-btn xs", "清空");
          clrLyrB.type = "button";
          clrLyrB.onclick = () => {
            runOp({ type: "update_clip", clipId: selClip.id, lyricsCues: [], lyricsAligned: false });
            if (vInfo.asset && vInfo.asset.audioProfile) {
              vInfo.asset.audioProfile.lyricsCues = [];
              saveProject();
            }
          };
          lyrActs.append(applyB, alignB, mcpB, clrLyrB);
          lyrBox.append(lyrTa, lyrActs);
          kv.appendChild(lyrBox);
        }
      }
    }

    if (selClip.kind === "text") {
      kv.appendChild(el("span", "dr-mu", "预览显示"));
      const pvRow = el("label", "dr-row");
      const pvCb = document.createElement("input");
      pvCb.type = "checkbox";
      pvCb.checked = selClip.showInPreview !== false;
      pvCb.onchange = () => runOp({ type: "update_clip", clipId: selClip.id, showInPreview: pvCb.checked });
      pvRow.append(pvCb, el("span", "", "在上方预览画面显示（黑边白字，可拖动摆放）"));
      kv.appendChild(pvRow);

      kv.appendChild(el("span", "dr-mu", "画面位置"));
      const posRow = el("div", "dr-row");
      posRow.style.gap = "4px";
      const xInp = document.createElement("input");
      xInp.type = "number"; xInp.className = "dr-input sm dr-mono"; xInp.style.width = "54px";
      xInp.min = "0"; xInp.max = "95"; xInp.step = "1";
      xInp.value = String(Number.isFinite(Number(selClip.posX)) ? Number(selClip.posX) : 3);
      xInp.title = "水平位置 X (%)";
      const yInp = document.createElement("input");
      yInp.type = "number"; yInp.className = "dr-input sm dr-mono"; yInp.style.width = "54px";
      yInp.min = "0"; yInp.max = "92"; yInp.step = "1";
      yInp.value = String(Number.isFinite(Number(selClip.posY)) ? Number(selClip.posY) : 5);
      yInp.title = "垂直位置 Y (%)";
      const rstPos = el("button", "dr-btn xs", "重置左上角");
      rstPos.type = "button";
      xInp.onchange = () => runOp({ type: "update_clip", clipId: selClip.id, posX: Number(xInp.value) });
      yInp.onchange = () => runOp({ type: "update_clip", clipId: selClip.id, posY: Number(yInp.value) });
      rstPos.onclick = () => runOp({ type: "update_clip", clipId: selClip.id, posX: null, posY: null });
      posRow.append(el("span", "dr-mu", "X"), xInp, el("span", "dr-mu", "Y"), yInp, rstPos);
      kv.appendChild(posRow);
    }
    inspBd.appendChild(kv);

    // 视频成片增强：独立超分（支持连续叠加）与补帧 + 原片保留还原
    if (selClip.kind === "video" && selClip.path && isVidPath(selClip.path)) {
      const ppSec = el("div", "dr-sec");
      ppSec.style.marginTop = "12px";
      ppSec.appendChild(el("div", "dr-lbl", "画质增强 · 超分与补帧"));
      const badges = el("div", "dr-nle-pp-badges");
      const upFactor = Number(selClip.upscaleFactor) > 1 ? Number(selClip.upscaleFactor) : 0;
      const upCount = Number(selClip.upscaleCount) || 0;
      const curFps = Number(selClip.fps) > 0 ? Math.round(Number(selClip.fps)) : 0;
      const curW = Number(selClip.width) || 0;
      const curH = Number(selClip.height) || 0;
      if (upFactor > 1) {
        badges.appendChild(el("span", "dr-nle-clip-tag is-upscale", `超分 ${upFactor}x${upCount > 1 ? ` · ×${upCount}` : ""}`));
      } else {
        badges.appendChild(el("span", "dr-nle-clip-tag", "原片未超分"));
      }
      if (curFps > 0) {
        badges.appendChild(el("span", `dr-nle-clip-tag is-fps${Number(selClip.interpMultiplier) > 1 ? " is-interp" : ""}`, `${curFps}fps`));
      }
      if (curW > 0 && curH > 0) {
        badges.appendChild(el("span", "dr-nle-clip-tag", `${curW}×${curH}`));
      }
      ppSec.appendChild(badges);

      const clipVers = C().collectVideoVersionsForClip ? C().collectVideoVersionsForClip(selClip, chapter, project) : [];
      if (clipVers.length > 1) {
        const verBar = el("div", "dr-vid-ver-bar");
        verBar.style.marginTop = "6px";
        verBar.appendChild(el("span", "dr-vid-ver-lbl", "版本"));
        const curN = String(selClip.path || "").replace(/\\/g, "/").toLowerCase().trim();
        clipVers.forEach((ver) => {
          const isOn = String(ver.path || "").replace(/\\/g, "/").toLowerCase().trim() === curN;
          const vb = el(
            "button",
            "dr-vid-ver-chip" + (ver.isHd ? " is-hd" : "") + (isOn ? " on" : ""),
            (ver.isHd ? "✨ " : "") + ver.label + (ver.isLatestHd ? " · 最新高清" : ""),
          );
          vb.type = "button";
          vb.title = ver.path;
          vb.onclick = () => switchClipToVersion(ctx, selClip, ver);
          verBar.appendChild(vb);
        });
        ppSec.appendChild(verBar);
      }

      const ppActs = el("div", "dr-row");
      ppActs.style.cssText = "gap:6px;margin-top:6px;flex-wrap:wrap;";
      const upBtn = el("button", "dr-btn sm cyan", upFactor > 1 ? "✨ 继续超分…" : "✨ 超分…");
      upBtn.type = "button";
      upBtn.onclick = () => openClipPostProcessModal(ctx, "upscale", [selClip.id]);
      const ipBtn = el("button", "dr-btn sm cyan", "🎞 补帧…");
      ipBtn.type = "button";
      ipBtn.onclick = () => openClipPostProcessModal(ctx, "interp", [selClip.id]);
      ppActs.append(upBtn, ipBtn);
      if (clipVers.length > 1 && typeof openFilePeek === "function") {
        const cmpBtn = el("button", "dr-btn sm pri", "👁 预览对比");
        cmpBtn.type = "button";
        cmpBtn.dataset.drPeekTrigger = "1";
        cmpBtn.title = "默认打开最新高清版本，可在右侧预览顶部一键切换原版对比";
        cmpBtn.onclick = () => openFilePeek(clipVers[0].path, { versions: clipVers });
        ppActs.appendChild(cmpBtn);
      }
      if (ST() && typeof ST().revealFileInExplorer === "function") {
        const revBtn = el("button", "dr-btn sm", "📂 打开位置");
        revBtn.type = "button";
        revBtn.title = `在资源管理器中显示当前视频：${selClip.path}`;
        revBtn.onclick = () => ST().revealFileInExplorer(selClip.path, notify);
        ppActs.appendChild(revBtn);
      }
      if (selClip.originalPath && selClip.originalPath !== selClip.path) {
        const rstBtn = el("button", "dr-btn sm", "↩ 还原原片");
        rstBtn.type = "button";
        rstBtn.title = "将剪辑台此片段切换回原始视频（已增强版本仍保留在作品目录中）";
        rstBtn.onclick = () => restoreClipOriginal(ctx, selClip);
        ppActs.appendChild(rstBtn);
      }
      ppSec.appendChild(ppActs);

      const hist = Array.isArray(selClip.postProcessHistory) ? selClip.postProcessHistory : [];
      if (hist.length) {
        const histBox = el("div", "dr-nle-pp-hist");
        hist.slice(-4).reverse().forEach((h) => {
          const line = h.opKind === "interp"
            ? `补帧 ${h.multiplier || 2}x：${h.fromFps || "?"}→${h.toFps || "?"}fps`
            : `超分 ${h.scale || 2}x（累计 ${h.cumulativeUpscaleFactor || "?"}x）`;
          histBox.appendChild(el("div", "dr-mu dr-mono", `${h.useCloud ? "☁ " : "本地 "}${line}`));
        });
        ppSec.appendChild(histBox);
      }
      inspBd.appendChild(ppSec);
    }

    // 未生成视频段落：嵌套分镜分段文字编辑 + 精准时间控制
    if (isStoryboardClip(selClip, chapter)) {
      const sh = findShotForClip(chapter, selClip);
      if (sh) {
        const subList = ensureShotSubShots(sh);
        const sbSec = el("div", "dr-sec dr-nle-sb-insp");
        sbSec.style.marginTop = "12px";
        const hd = el("div", "dr-row dr-between");
        hd.appendChild(el("div", "dr-lbl", `嵌套分镜 (${subList.length}) · 未生成视频`));
        const addSubB = el("button", "dr-btn xs", "+ 分镜");
        addSubB.type = "button";
        addSubB.onclick = () => {
          const bounds = C().getNonOverlapBounds(tl, selClip.trackId, selClip.timelineStartSec, selClip.timelineStartSec + selClip.durationSec, selClip.id);
          const room = Number.isFinite(bounds.maxEnd) ? bounds.maxEnd - (selClip.timelineStartSec + selClip.durationSec) : 999;
          if (room < 0.25) {
            notify("后方紧邻其他段落，无法继续增加时长", "warn");
            return;
          }
          pushUndo(tl);
          const newDur = Math.min(2, C().round2(room));
          const created = C().createDefaultSubShot({ title: `分镜 ${subList.length + 1}`, durationSec: newDur }, subList.length);
          subList.push(created);
          const total = recalcShotDurationFromSubShots(sh);
          const spd = normSpeed(selClip.speed);
          selClip.durationSec = C().round3(total / spd);
          selClip.sourceOutSec = C().round3((Number(selClip.sourceInSec) || 0) + total);
          nle.selectedSubShotId = created.id;
          saveProject();
          rerender();
        };
        hd.appendChild(addSubB);
        sbSec.appendChild(hd);

        const pills = el("div", "dr-row dr-nle-sb-pills");
        pills.style.cssText = "flex-wrap:wrap;gap:4px;margin:6px 0 8px;";
        let selIdx = subList.findIndex((x) => x && x.id === nle.selectedSubShotId);
        if (selIdx < 0) selIdx = 0;
        const selSub = subList[selIdx];
        if (selSub && nle.selectedSubShotId !== selSub.id) nle.selectedSubShotId = selSub.id;

        const subTl = C().computeSubShotTimeline(sh);
        subList.forEach((ss, idx) => {
          const sp = subTl.spans[idx];
          const b = el("button", "dr-btn xs" + (idx === selIdx ? " on" : ""), `#${idx + 1} · ${Number(ss.durationSec || 2).toFixed(1)}s`);
          b.type = "button";
          b.title = ss.title || ss.description || `分镜 ${idx + 1}`;
          b.onclick = () => {
            nle.selectedSubShotId = ss.id;
            const spd = normSpeed(selClip.speed);
            if (sp) nle.playheadSec = C().round3(selClip.timelineStartSec + sp.startSec / spd);
            rerender();
          };
          pills.appendChild(b);
        });
        sbSec.appendChild(pills);

        if (selSub) {
          const sp = subTl.spans[selIdx];
          const spd = normSpeed(selClip.speed);
          const absStart = C().round2(selClip.timelineStartSec + ((sp && sp.startSec) || 0) / spd);
          const absEnd = C().round2(selClip.timelineStartSec + ((sp && sp.endSec) || 0) / spd);
          const skv = el("div", "dr-kv");
          skv.style.alignItems = "start";
          skv.appendChild(el("span", "dr-mu", "时间区间"));
          skv.appendChild(el("span", "dr-mono dr-mu", `${absStart.toFixed(2)}s ~ ${absEnd.toFixed(2)}s（段内 ${(sp ? sp.startSec : 0).toFixed(2)}~${(sp ? sp.endSec : 0).toFixed(2)}s）`));

          skv.appendChild(el("span", "dr-mu", "分镜时长(s)"));
          const subDurInp = document.createElement("input");
          subDurInp.type = "number";
          subDurInp.className = "dr-input sm dr-mono";
          subDurInp.min = "0.2";
          subDurInp.step = "0.05";
          subDurInp.value = String(Number(selSub.durationSec) || 2);
          subDurInp.onchange = () => {
            const want = Math.max(0.2, C().round2(Number(subDurInp.value) || selSub.durationSec));
            const curDur = Math.max(0.2, Number(selSub.durationSec) || 0.2);
            const delta = want - curDur;
            const bounds = C().getNonOverlapBounds(tl, selClip.trackId, selClip.timelineStartSec, selClip.timelineStartSec + selClip.durationSec, selClip.id);
            const maxClipDur = Number.isFinite(bounds.maxEnd) ? Math.max(0.2, bounds.maxEnd - selClip.timelineStartSec) : Infinity;
            const maxTotal = maxClipDur * spd;
            const otherSum = subList.reduce((acc, item, i) => acc + (i === selIdx ? 0 : Math.max(0.2, Number(item.durationSec) || 0.2)), 0);
            const clamped = Math.max(0.2, C().round2(Math.min(want, maxTotal - otherSum)));
            if (clamped < want - 0.01) {
              notify(`已钳制为 ${clamped.toFixed(2)}s，避免重叠后方段落`, "warn");
            }
            if (Math.abs(delta) < 0.005 && Math.abs(clamped - curDur) < 0.005) return;
            pushUndo(tl);
            selSub.durationSec = clamped;
            const newTotal = recalcShotDurationFromSubShots(sh);
            selClip.durationSec = C().round3(newTotal / spd);
            selClip.sourceOutSec = C().round3((Number(selClip.sourceInSec) || 0) + newTotal);
            saveProject();
            rerender();
          };
          skv.appendChild(subDurInp);

          skv.appendChild(el("span", "dr-mu", "分镜标题"));
          const tInp = makeAutoTa("dr-textarea sm dr-auto-ta", { rows: 1, value: selSub.title || "", placeholder: "例如：全景开场推轨" });
          tInp.oninput = () => { selSub.title = tInp.value; syncMonitorAt(nle.playheadSec); };
          tInp.onchange = () => { selSub.title = tInp.value; saveProject(); rerender(); };
          skv.appendChild(tInp);

          skv.appendChild(el("span", "dr-mu", "画面描述"));
          const dTa = makeAutoTa("dr-textarea sm dr-auto-ta", { rows: 3, value: selSub.description || "", placeholder: "输入本分镜画面内容，便于对准音频调时…" });
          dTa.oninput = () => { selSub.description = dTa.value; syncMonitorAt(nle.playheadSec); };
          dTa.onchange = () => { selSub.description = dTa.value; saveProject(); rerender(); };
          skv.appendChild(dTa);

          skv.appendChild(el("span", "dr-mu", "台词/旁白"));
          const dlgTa = makeAutoTa("dr-textarea sm dr-auto-ta", { rows: 2, value: selSub.dialogue || "", placeholder: "本分镜对应台词或旁白…" });
          dlgTa.oninput = () => { selSub.dialogue = dlgTa.value; syncMonitorAt(nle.playheadSec); };
          dlgTa.onchange = () => { selSub.dialogue = dlgTa.value; saveProject(); rerender(); };
          skv.appendChild(dlgTa);

          sbSec.appendChild(skv);
        }
        inspBd.appendChild(sbSec);
      }
    }
  }

  function renderNleView(host, ctx) {
    nle.ctxRef = ctx;
    bindKeys();
    bindFullscreenListener();
    const { project, chapter, saveProject, rerender, notify } = ctx;
    if (!chapter) {
      host.appendChild(el("div", "dr-mu", "暂无章节"));
      return;
    }
    let tl = ensureTimeline(chapter, project);
    const applyLocalOp = (op) => {
      const res = C().applyTimelineOp(chapter.timeline, op);
      if (res && res.ok && res.timeline) {
        chapter.timeline = res.timeline;
        tl = res.timeline;
      }
      return res;
    };
    getSelectedIds(tl);
    const bounds = computeZoomBounds(tl, nle.lastViewportW);
    nle.pxPerSec = Math.max(bounds.minPx, Math.min(bounds.maxPx, nle.pxPerSec));

    host.style.gridTemplateColumns = "minmax(0,1fr)";
    host.style.gridTemplateRows = "minmax(0,1fr)";
    const root = el("div", "dr-nle-root");
    root.style.gridTemplateRows = `minmax(140px, ${(nle.topRatio * 100).toFixed(2)}%) 6px minmax(160px, 1fr)`;
    host.appendChild(root);

    /* ── 上半区：可视化素材箱 | 实时监视器 | 属性检查器 ──────────────────── */
    const top = el("div", "dr-nle-top");
    top.style.gridTemplateColumns = `${Math.round(nle.binWidth)}px 5px minmax(260px, 1fr) 5px ${Math.round(nle.inspWidth)}px`;
    root.appendChild(top);

    // 1. 左上：可视化缩略图素材箱
    const bin = el("div", "dr-pn");
    const binPh = el("div", "dr-ph");
    const binSeg = el("div", "dr-seg");
    [["shots", "片段"], ["assets", "素材"], ["audio", "音频/配乐"]].forEach(([id, lbl]) => {
      const b = el("button", nle.binTab === id ? "on" : "", lbl);
      b.onclick = () => { nle.binTab = id; rerender(); };
      binSeg.appendChild(b);
    });
    binPh.appendChild(binSeg);
    bin.appendChild(binPh);

    const binBar = el("div", "dr-nle-bin-bar");
    const searchInp = el("input", "dr-input sm dr-nle-bin-search");
    searchInp.placeholder = "筛选名称 / 编号…";
    searchInp.value = nle.binQuery;
    const impMediaBtn = el("button", "dr-btn xs", "+ 导入");
    impMediaBtn.title = "导入本地视频、图片或音频到本章素材库";
    impMediaBtn.onclick = async () => {
      const pick = await api().directorPickFile({
        title: "导入媒体文件到素材箱",
        filters: [{ name: "Media", extensions: ["mp4", "mov", "webm", "mkv", "png", "jpg", "jpeg", "webp", "wav", "mp3", "m4a", "flac", "ogg"] }],
      });
      if (!pick || pick.canceled || !pick.path) return;
      const isAud = isAudPath(pick.path);
      const isImg = isImgPath(pick.path);
      const imp = await api().directorImportMedia({ projectId: project.id, srcPath: pick.path, category: isAud ? "audio" : "chapter_assets" });
      if (!imp || !imp.ok) { notify((imp && imp.error) || "导入失败", "err"); return; }
      const realDur = (isAud || (!isImg && isVidPath(imp.path))) ? await probeMediaDuration(imp.path) : 0;
      if (!Array.isArray(chapter.assets)) chapter.assets = [];
      chapter.assets.push(C().createDefaultAsset({
        kind: isAud ? "audio" : isImg ? "image" : "video",
        name: imp.name || "导入素材",
        mediaPath: imp.path,
        durationSec: realDur || undefined,
      }));
      saveProject();
      nle.binTab = isAud ? "audio" : "assets";
      notify("已导入至素材箱，可直接拖入时间轴", "ok");
      rerender();
    };
    binBar.append(searchInp, impMediaBtn);
    bin.appendChild(binBar);

    const binBody = el("div", "dr-scroll dr-nle-bin-body");
    binBody.dataset.drScroll = "nle-bin";
    const grid = el("div", "dr-nle-bin-grid");
    const q = nle.binQuery.trim().toLowerCase();

    const fillBinGrid = () => {
      grid.innerHTML = "";
      const kw = nle.binQuery.trim().toLowerCase();
      if (nle.binTab === "shots") {
        const shots = (chapter.shots || []).filter((sh) => !kw || `${sh.code} ${sh.title || ""}`.toLowerCase().includes(kw));
        if (!shots.length) {
          grid.appendChild(el("div", "dr-mu", "暂无匹配片段。"));
          return;
        }
        shots.forEach((sh) => {
          const take = C().selectedTakeOf(sh);
          const vidTakes = (Array.isArray(sh.takes) ? sh.takes : []).filter((t) => t && t.path && (t.kind === "video" || isVidPath(t.path)));
          const hasMulti = vidTakes.length > 1;
          const expKey = "shot:" + sh.id;
          const isExp = hasMulti && nle.expandedBinKey === expKey;
          const mediaPath = (take && take.path) || (sh.continuity && sh.continuity.startFramePath) || "";
          const hasVid = !!(take && take.path && isVidPath(take.path));
          const isImg = isImgPath(mediaPath);
          const dur = hasVid
            ? (Number(sh.durationSec) || 4)
            : (C().computeSubShotTimeline(sh).totalDurationSec || Number(sh.durationSec) || 4);
          const defTr = firstTrackIdOfKind(tl, "video");
          const addAtEnd = () => {
            if (isExp) nle.expandedBinKey = "";
            const end = C().timelineDurationSec(tl);
            runOp({
              type: "add_clip",
              trackId: defTr,
              fromShotId: sh.id,
              kind: isImg ? "image" : "video",
              label: `${sh.code}${sh.title ? " · " + sh.title : ""}`,
              path: mediaPath,
              timelineStartSec: end,
              durationSec: dur,
            });
          };
          grid.appendChild(buildMediaTile({
            item: {
              kind: isImg ? "image" : "video",
              label: `${sh.code}${sh.title ? " · " + sh.title : ""}`,
              fromShotId: sh.id,
              defaultTrackId: defTr,
              placeholder: mediaPath ? sh.code : `分镜×${(sh.subShots || []).length || 1}`,
              addTitle: "追加至视频轨道末尾",
              isShot: true,
            },
            badge: sh.code,
            durationSec: dur,
            isAudio: false,
            mediaPath,
            multiCount: vidTakes.length,
            isExpanded: isExp,
            onClick: hasMulti ? () => {
              nle.expandedBinKey = isExp ? "" : expKey;
              fillBinGrid();
            } : null,
            onQuickAdd: addAtEnd,
            onDoubleAdd: addAtEnd,
            ctx,
          }));
          if (isExp) {
            const drawer = el("div", "dr-nle-take-drawer");
            const dHd = el("div", "dr-nle-take-drawer-hd");
            dHd.appendChild(el("span", "dr-mu", `${sh.code}${sh.title ? " · " + sh.title : ""} · 共 ${vidTakes.length} 个 Take（拖入下方轨道后自动收纳）`));
            const closeD = el("button", "dr-btn xs", "收起 ✕");
            closeD.type = "button";
            closeD.onclick = () => { nle.expandedBinKey = ""; fillBinGrid(); };
            dHd.appendChild(closeD);
            const tGrid = el("div", "dr-nle-take-grid");
            vidTakes.forEach((tk, ti) => {
              const tkDur = Number(tk.durationSec) || getKnownMediaDuration(tk.path, null) || dur;
              const tkSuffix = tk.suffix || `${ti + 1}#`;
              const isSel = tk.id === sh.selectedTakeId;
              const addTakeAtEnd = () => {
                nle.expandedBinKey = "";
                const end = C().timelineDurationSec(tl);
                runOp({
                  type: "add_clip",
                  trackId: defTr,
                  fromShotId: sh.id,
                  kind: "video",
                  label: `${sh.code} · ${tkSuffix}`,
                  path: tk.path,
                  timelineStartSec: end,
                  durationSec: tkDur,
                  sourceDurationSec: tkDur,
                });
              };
              tGrid.appendChild(buildMediaTile({
                item: {
                  kind: "video",
                  label: `${sh.code} · Take ${tkSuffix}${isSel ? " (采用)" : ""}`,
                  fromShotId: sh.id,
                  defaultTrackId: defTr,
                  placeholder: tkSuffix,
                  addTitle: "加入视频轨道并收纳",
                  isShot: true,
                },
                badge: isSel ? `${tkSuffix} ✓` : tkSuffix,
                durationSec: tkDur,
                isAudio: false,
                mediaPath: tk.path,
                isSelectedTake: isSel,
                extraDragPayload: { fromExpandedBin: true, takeId: tk.id },
                onQuickAdd: addTakeAtEnd,
                onDoubleAdd: addTakeAtEnd,
                ctx,
              }));
            });
            drawer.append(dHd, tGrid);
            grid.appendChild(drawer);
          }
        });
      } else if (nle.binTab === "assets") {
        const eff = C().getChapterEffectiveAssets(project, chapter).filter((a) => {
          if (a.kind === "audio") return false;
          if (!kw) return true;
          return `${a.name || ""} ${a.handle || ""} ${a.kind || ""}`.toLowerCase().includes(kw);
        });
        if (!eff.length) {
          grid.appendChild(el("div", "dr-mu", "暂无匹配视觉素材，可点击右上「+ 导入」或在「章节与片段」激活全局素材。"));
          return;
        }
        eff.forEach((a) => {
          const pth = C().assetThumbPathOf(a) || a.mediaPath || "";
          const vidGal = a.kind === "video" && Array.isArray(a.refGallery)
            ? a.refGallery.filter((g) => g && g.path && isVidPath(g.path))
            : [];
          const hasMulti = vidGal.length > 1;
          const expKey = "asset:" + a.id;
          const isExp = hasMulti && nle.expandedBinKey === expKey;
          const isAud = isAudPath(pth);
          const isImg = isImgPath(pth);
          const knownDur = isImg ? 3 : getKnownMediaDuration(pth, a);
          const defTr = firstTrackIdOfKind(tl, isAud ? "audio" : "video");
          const addAtPh = async () => {
            if (isExp) nle.expandedBinKey = "";
            const realDur = isImg ? 3 : (knownDur > 0 ? knownDur : (await probeMediaDuration(pth)) || 5);
            if (!isImg && realDur > 0 && !a.durationSec) a.durationSec = realDur;
            const vSeed = isAud ? vocalSeedFromAsset(a) : {};
            runOp(Object.assign({
              type: "add_clip",
              trackId: defTr,
              kind: isAud ? "audio" : isImg ? "image" : "video",
              label: a.name || "素材",
              path: pth,
              timelineStartSec: nle.playheadSec,
              durationSec: realDur,
              sourceDurationSec: !isImg && realDur > 0 ? realDur : undefined,
            }, vSeed));
          };
          grid.appendChild(buildMediaTile({
            item: Object.assign({
              kind: isAud ? "audio" : isImg ? "image" : "video",
              label: a.name || "素材",
              defaultTrackId: defTr,
              placeholder: (C().ASSET_KINDS.find((k) => k.id === a.kind) || {}).label || "素材",
              addTitle: "插入到播放头位置",
            }, isAud ? vocalSeedFromAsset(a) : {}),
            badge: a._source === "global" ? "全局" : "本章",
            durationSec: pth ? knownDur : 0,
            isAudio: isAud,
            mediaPath: pth,
            multiCount: vidGal.length,
            isExpanded: isExp,
            onClick: hasMulti ? () => {
              nle.expandedBinKey = isExp ? "" : expKey;
              fillBinGrid();
            } : null,
            onQuickAdd: addAtPh,
            onDoubleAdd: addAtPh,
            ctx,
          }));
          if (isExp) {
            const drawer = el("div", "dr-nle-take-drawer");
            const dHd = el("div", "dr-nle-take-drawer-hd");
            dHd.appendChild(el("span", "dr-mu", `${a.name || "视频"} · 共 ${vidGal.length} 个版本（拖入下方轨道后自动收纳）`));
            const closeD = el("button", "dr-btn xs", "收起 ✕");
            closeD.type = "button";
            closeD.onclick = () => { nle.expandedBinKey = ""; fillBinGrid(); };
            dHd.appendChild(closeD);
            const tGrid = el("div", "dr-nle-take-grid");
            vidGal.forEach((g, gi) => {
              const gDur = getKnownMediaDuration(g.path, null) || knownDur || 5;
              const gLbl = g.label || `${gi + 1}#`;
              const addVer = async () => {
                nle.expandedBinKey = "";
                const realDur = getKnownMediaDuration(g.path, null) || (await probeMediaDuration(g.path)) || 5;
                runOp({
                  type: "add_clip",
                  trackId: defTr,
                  kind: "video",
                  label: `${a.name || "视频"} · ${gLbl}`,
                  path: g.path,
                  timelineStartSec: nle.playheadSec,
                  durationSec: realDur,
                  sourceDurationSec: realDur,
                });
              };
              tGrid.appendChild(buildMediaTile({
                item: {
                  kind: "video",
                  label: `${a.name || "视频"} · ${gLbl}`,
                  defaultTrackId: defTr,
                  placeholder: gLbl,
                  addTitle: "插入到播放头并收纳",
                },
                badge: g.isPrimary ? `${gLbl} ✓` : gLbl,
                durationSec: gDur,
                isAudio: false,
                mediaPath: g.path,
                isSelectedTake: !!g.isPrimary,
                extraDragPayload: { fromExpandedBin: true, takeId: g.id || "" },
                onQuickAdd: addVer,
                onDoubleAdd: addVer,
                ctx,
              }));
            });
            drawer.append(dHd, tGrid);
            grid.appendChild(drawer);
          }
        });
        const needProbe = eff.map((a) => C().assetThumbPathOf(a) || a.mediaPath || "").filter((p) => p && !isImgPath(p));
        probeMediaDurationsBatch(needProbe, () => {
          eff.forEach((a) => {
            const p = C().assetThumbPathOf(a) || a.mediaPath || "";
            const d = getKnownMediaDuration(p, null);
            if (d > 0) a.durationSec = d;
          });
          if (grid.isConnected && nle.binTab === "assets") {
            grid.querySelectorAll(".dr-nle-tile[data-media-path]").forEach((tile) => {
              const d = getKnownMediaDuration(tile.dataset.mediaPath, null);
              const badge = tile.querySelector(".dr-nle-tile-dur");
              if (d > 0 && badge) badge.textContent = fmtDurShort(d);
            });
          }
        });
      } else {
        const audAssets = C().getChapterEffectiveAssets(project, chapter).filter((a) => {
          const pth = a.mediaPath || C().assetThumbPathOf(a) || "";
          const isAud = a.kind === "audio" || isAudPath(pth);
          if (!isAud) return false;
          return !kw || `${a.name || ""}`.toLowerCase().includes(kw);
        });
        audAssets.forEach((a) => {
          const pth = a.mediaPath || C().assetThumbPathOf(a) || "";
          const knownDur = getKnownMediaDuration(pth, a);
          const defTr = firstTrackIdOfKind(tl, "audio");
          const addAtPh = async () => {
            const realDur = knownDur > 0 ? knownDur : (await probeMediaDuration(pth));
            if (realDur > 0) a.durationSec = realDur;
            const finalDur = realDur > 0 ? realDur : 5;
            const vSeed = vocalSeedFromAsset(a);
            runOp(Object.assign({
              type: "add_clip",
              trackId: defTr,
              kind: "audio",
              label: a.name || "音频",
              path: pth,
              timelineStartSec: nle.playheadSec,
              durationSec: finalDur,
              sourceDurationSec: realDur > 0 ? realDur : undefined,
            }, vSeed));
          };
          grid.appendChild(buildMediaTile({
            item: Object.assign({
              kind: "audio",
              label: a.name || "音频",
              defaultTrackId: defTr,
              placeholder: "♪",
              addTitle: "插入到音频轨播放头位置",
            }, vocalSeedFromAsset(a)),
            badge: a._source === "global" ? "全局" : "音频",
            durationSec: knownDur,
            isAudio: true,
            mediaPath: pth,
            onQuickAdd: addAtPh,
            onDoubleAdd: addAtPh,
            ctx,
          }));
        });
        const needAudProbe = audAssets.map((a) => a.mediaPath || C().assetThumbPathOf(a) || "").filter(Boolean);
        probeMediaDurationsBatch(needAudProbe, () => {
          audAssets.forEach((a) => {
            const p = a.mediaPath || C().assetThumbPathOf(a) || "";
            const d = getKnownMediaDuration(p, null);
            if (d > 0) a.durationSec = d;
          });
          if (grid.isConnected && nle.binTab === "audio") {
            grid.querySelectorAll(".dr-nle-tile[data-media-path]").forEach((tile) => {
              const d = getKnownMediaDuration(tile.dataset.mediaPath, null);
              const badge = tile.querySelector(".dr-nle-tile-dur");
              if (d > 0 && badge) badge.textContent = fmtDurShort(d);
            });
          }
        });
        if (!audAssets.length && q) {
          grid.appendChild(el("div", "dr-mu", "暂无匹配音频素材。"));
        }
      }
    };

    searchInp.oninput = () => {
      nle.binQuery = searchInp.value;
      fillBinGrid();
    };

    if (nle.binTab === "shots") {
      const syncBtn = el("button", "dr-btn pri sm", "一键同步全部镜头入轨");
      syncBtn.style.cssText = "width:100%;margin-bottom:8px;";
      syncBtn.onclick = () => {
        pushUndo(tl);
        chapter.timeline = C().syncTimelineFromShots(chapter, project, "replace");
        saveProject();
        notify(`已同步 ${chapter.timeline.clips.length} 个片段至时间轴`, "ok");
        rerender();
      };
      binBody.appendChild(syncBtn);
    }

    fillBinGrid();
    binBody.appendChild(grid);

    if (nle.binTab === "audio") {
      const bgmBox = el("div", "dr-card");
      bgmBox.style.marginTop = "8px";
      bgmBox.appendChild(el("div", "dr-lbl", "YuE2 生成背景配乐"));
      const ta = makeAutoTa("dr-textarea sm dr-auto-ta", { rows: 2, placeholder: "例如：cinematic warm ambient piano, instrumental" });
      bgmBox.appendChild(ta);
      const genBtn = el("button", "dr-btn pri sm", "生成并入轨");
      genBtn.style.cssText = "width:100%;margin-top:6px;";
      genBtn.onclick = async () => {
        const prompt = ta.value.trim();
        if (!prompt) return;
        notify("正在调用 YuE2 生成配乐…", "ok");
        const r = await E().generateBgmAudio({ prompt, durationSec: 25, projectId: project.id });
        if (!r.ok) { notify(r.error, "err"); return; }
        const realDur = (await probeMediaDuration(r.path)) || Number(r.durationSec) || 25;
        runOp({
          type: "add_clip",
          trackId: firstTrackIdOfKind(tl, "audio"),
          kind: "audio",
          label: "YuE2 配乐",
          path: r.path,
          timelineStartSec: 0,
          durationSec: realDur,
          sourceDurationSec: realDur,
        });
        notify(`配乐已加入音频轨（${realDur.toFixed(1)}s）`, "ok");
      };
      bgmBox.appendChild(genBtn);
      binBody.appendChild(bgmBox);
    }

    bin.appendChild(binBody);
    top.appendChild(bin);

    // 左竖分割条（素材箱 | 监视器）
    const vSplitL = el("div", "dr-nle-vsplit");
    vSplitL.title = "拖动调整素材箱宽度（双击恢复默认）";
    vSplitL.addEventListener("dblclick", () => {
      nle.binWidth = DEFAULT_BIN_W;
      writeStoredNum(LS_BIN_W, nle.binWidth);
      top.style.gridTemplateColumns = `${Math.round(nle.binWidth)}px 5px minmax(260px, 1fr) 5px ${Math.round(nle.inspWidth)}px`;
    });
    vSplitL.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      vSplitL.classList.add("is-dragging");
      const startX = ev.clientX;
      const origW = nle.binWidth;
      const onMove = (e2) => {
        nle.binWidth = Math.max(220, Math.min(500, origW + (e2.clientX - startX)));
        top.style.gridTemplateColumns = `${Math.round(nle.binWidth)}px 5px minmax(260px, 1fr) 5px ${Math.round(nle.inspWidth)}px`;
      };
      const onUp = () => {
        vSplitL.classList.remove("is-dragging");
        writeStoredNum(LS_BIN_W, Math.round(nle.binWidth));
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });
    top.appendChild(vSplitL);

    // 2. 中上：监视器
    const stage = el("div", "dr-nle-stage" + (nle.fullscreen ? " is-fullscreen" : ""));
    nle.stageEl = stage;
    const ar = nle.aspectOverride || tl.aspectRatio || (project.look && project.look.aspectRatio) || "16:9";
    const mon = el("div", "dr-nle-monitor");
    mon.style.aspectRatio = ar === "9:16" ? "9 / 16" : ar === "1:1" ? "1 / 1" : ar === "21:9" ? "21 / 9" : "16 / 9";
    mon.style.cssText += ar === "9:16" || ar === "1:1" ? "height:100%;" : "width:min(720px,96%);";
    mon.addEventListener("dblclick", (ev) => {
      if (ev.target && ev.target.closest && ev.target.closest(".dr-nle-sub-item")) return;
      setNleFullscreen(!nle.fullscreen);
    });
    const vid = document.createElement("video");
    vid.id = "drNleVideo";
    vid.preload = "auto";
    vid.playsInline = true;
    vid.style.display = "none";
    const img = document.createElement("img");
    img.id = "drNleImg";
    img.style.display = "none";
    const sbOverlay = el("div", "dr-nle-sb-overlay");
    sbOverlay.id = "drNleSbOverlay";
    sbOverlay.style.display = "none";
    const empty = el("div", "dr-mu", "拖入素材到下方时间轴，或点击「一键同步全部镜头入轨」");
    empty.id = "drNleEmpty";
    empty.style.cssText = "display:flex;align-items:center;justify-content:center;padding:12px;text-align:center;";
    const sub = el("div", "dr-nle-subtitle");
    sub.id = "drNleSub";
    sub.style.display = "none";
    mon.append(vid, img, sbOverlay, empty, sub);
    stage.appendChild(mon);

    const ctrl = el("div", "dr-row");
    const goStart = el("button", "dr-btn sm", "⏮");
    goStart.title = "回到开头 (Home)";
    goStart.onclick = () => { nle.playheadSec = 0; syncMonitorAt(0, { autoFollow: true }); };
    const prevF = el("button", "dr-btn sm", "◀");
    prevF.title = "上一帧 (←)";
    prevF.onclick = () => { nle.playheadSec = Math.max(0, nle.playheadSec - 1 / (tl.fps || 24)); syncMonitorAt(nle.playheadSec); };
    const playBtn = el("button", "dr-btn pri sm", nle.playing ? "⏸ 暂停" : "▶ 播放");
    playBtn.id = "drNlePlayBtn";
    playBtn.onclick = togglePlayback;
    const nextF = el("button", "dr-btn sm", "▶");
    nextF.title = "下一帧 (→)";
    nextF.onclick = () => { nle.playheadSec += 1 / (tl.fps || 24); syncMonitorAt(nle.playheadSec); };
    const tc = el("span", "dr-mono dr-mu");
    tc.id = "drNleTc";
    const arSel = el("select", "dr-select sm");
    ["16:9", "9:16", "1:1", "21:9"].forEach((r) => {
      const o = el("option", "", r);
      o.value = r;
      if (ar === r) o.selected = true;
      arSel.appendChild(o);
    });
    arSel.onchange = () => {
      nle.aspectOverride = arSel.value;
      tl.aspectRatio = arSel.value;
      saveProject();
      if (nle.fullscreen) {
        mon.style.aspectRatio = arSel.value === "9:16" ? "9 / 16" : arSel.value === "1:1" ? "1 / 1" : arSel.value === "21:9" ? "21 / 9" : "16 / 9";
        nle.pendingRerenderAfterFs = true;
        return;
      }
      rerender();
    };
    const expMp4 = el("button", "dr-btn cyan sm", "导出 MP4");
    expMp4.onclick = () => openExportModal(ctx, "mp4");
    const expNle = el("button", "dr-btn sm", "导出 NLE");
    expNle.onclick = () => openExportModal(ctx, "nle");
    const dvrBtn = el("button", "dr-btn sm cyan", "导入达芬奇 (MCP)");
    dvrBtn.id = "drNleDavinciBtn";
    dvrBtn.title = "导出完整达芬奇工程包到项目文件夹，并复制/派发 MCP 任务给 Agent 在 DaVinci Resolve 中自动建项导入";
    dvrBtn.onclick = () => openDavinciImportModal(ctx);
    const fsBtn = el("button", "dr-btn sm", nle.fullscreen ? "✕ 退出全屏" : "⛶ 全屏");
    fsBtn.id = "drNleFsBtn";
    fsBtn.title = nle.fullscreen ? "退出全屏播放 (F / Esc)" : "全屏播放 (F / 双击画面)";
    fsBtn.onclick = () => setNleFullscreen(!nle.fullscreen);
    ctrl.append(goStart, prevF, playBtn, nextF, tc, arSel, expMp4, expNle, dvrBtn, fsBtn);

    const fsBar = el("div", "dr-nle-fs-bar");
    fsBar.id = "drNleFsBar";
    fsBar.style.display = nle.fullscreen ? "flex" : "none";
    const fsSeek = document.createElement("input");
    fsSeek.type = "range";
    fsSeek.className = "dr-nle-fs-seek";
    fsSeek.id = "drNleFsSeek";
    fsSeek.min = "0";
    fsSeek.max = "1000";
    fsSeek.step = "1";
    const initTotal = Math.max(0, C().timelineDurationSec(tl));
    fsSeek.value = initTotal > 0 ? String(Math.round(Math.max(0, Math.min(1, nle.playheadSec / initTotal)) * 1000)) : "0";
    fsSeek.oninput = () => {
      const total = Math.max(0, C().timelineDurationSec(tl));
      const sec = (Number(fsSeek.value) / 1000) * total;
      nle.playheadSec = sec;
      syncMonitorAt(sec);
    };
    const fsTc = el("span", "dr-mono dr-mu dr-nle-fs-tc");
    fsTc.id = "drNleFsTc";
    fsBar.append(fsSeek, fsTc);

    stage.append(fsBar, ctrl);
    top.appendChild(stage);

    // 右竖分割条（监视器 | 检查器）
    const vSplitR = el("div", "dr-nle-vsplit");
    vSplitR.title = "拖动调整属性栏宽度（双击恢复默认）";
    vSplitR.addEventListener("dblclick", () => {
      nle.inspWidth = DEFAULT_INSP_W;
      writeStoredNum(LS_INSP_W, nle.inspWidth);
      top.style.gridTemplateColumns = `${Math.round(nle.binWidth)}px 5px minmax(260px, 1fr) 5px ${Math.round(nle.inspWidth)}px`;
    });
    vSplitR.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      vSplitR.classList.add("is-dragging");
      const startX = ev.clientX;
      const origW = nle.inspWidth;
      const onMove = (e2) => {
        nle.inspWidth = Math.max(220, Math.min(460, origW - (e2.clientX - startX)));
        top.style.gridTemplateColumns = `${Math.round(nle.binWidth)}px 5px minmax(260px, 1fr) 5px ${Math.round(nle.inspWidth)}px`;
      };
      const onUp = () => {
        vSplitR.classList.remove("is-dragging");
        writeStoredNum(LS_INSP_W, Math.round(nle.inspWidth));
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });
    top.appendChild(vSplitR);

    // 3. 右上：属性检查器
    const insp = el("div", "dr-pn");
    const inspPh = el("div", "dr-ph");
    inspPh.appendChild(el("span", "dr-pt", "片段属性"));
    insp.appendChild(inspPh);
    const inspBd = el("div", "dr-scroll");
    inspBd.dataset.drScroll = "nle-insp";
    renderInspector(inspBd, tl, ctx);
    insp.appendChild(inspBd);
    top.appendChild(insp);

    /* ── 上下可拖拽 Split 分割条 ─────────────────────────────────────────── */
    const hSplit = el("div", "dr-nle-hsplit");
    hSplit.title = "上下拖动调整预览区与时间轴高度（双击恢复默认）";
    hSplit.addEventListener("dblclick", () => {
      nle.topRatio = DEFAULT_TOP_RATIO;
      writeStoredNum(LS_TOP_RATIO, nle.topRatio);
      root.style.gridTemplateRows = `minmax(140px, ${(nle.topRatio * 100).toFixed(2)}%) 6px minmax(160px, 1fr)`;
    });
    hSplit.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      hSplit.classList.add("is-dragging");
      const rootRect = root.getBoundingClientRect();
      const totalH = Math.max(320, rootRect.height);
      const onMove = (e2) => {
        const ratio = (e2.clientY - rootRect.top) / totalH;
        nle.topRatio = Math.max(0.2, Math.min(0.78, ratio));
        root.style.gridTemplateRows = `minmax(140px, ${(nle.topRatio * 100).toFixed(2)}%) 6px minmax(160px, 1fr)`;
      };
      const onUp = () => {
        hSplit.classList.remove("is-dragging");
        writeStoredNum(LS_TOP_RATIO, Number(nle.topRatio.toFixed(4)));
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });
    root.appendChild(hSplit);

    /* ── 下半区：多轨磁吸时间轴 ──────────────────────────────────────────── */
    const tlWrap = el("div", "dr-nle-tl-wrap");
    const bar = el("div", "dr-nle-tl-bar");
    const hasDelTarget = !!(nle.selectedClipIds.size || nle.selectedClipId || nle.selectedGap);
    const tSel = el("button", "dr-btn sm" + (nle.tool === "select" ? " on" : ""), "选择(V)");
    tSel.onclick = () => { nle.tool = "select"; rerender(); };
    const tRaz = el("button", "dr-btn sm" + (nle.tool === "razor" ? " on" : ""), "剃刀(B)");
    tRaz.onclick = () => { nle.tool = "razor"; rerender(); };
    const bSpl = el("button", "dr-btn sm", "分割(S)");
    bSpl.onclick = splitAtPlayhead;
    const bDel = el("button", "dr-btn sm bad", "删除");
    bDel.disabled = !hasDelTarget;
    bDel.onclick = () => deleteSelected(false);
    const bRipple = el("button", "dr-btn sm bad", "波纹删");
    bRipple.disabled = !hasDelTarget;
    bRipple.onclick = () => deleteSelected(true);
    const bSnap = el("button", "dr-btn sm" + (nle.snap ? " on" : ""), "磁吸(N)");
    bSnap.onclick = () => { nle.snap = !nle.snap; rerender(); };
    const bUndo = el("button", "dr-btn sm", "撤销");
    bUndo.disabled = !canUndoAny();
    bUndo.onclick = doUndo;
    const bRedo = el("button", "dr-btn sm", "重做");
    bRedo.disabled = !canRedoAny();
    bRedo.onclick = doRedo;
    const bSub = el("button", "dr-btn sm", "+ 注释");
    bSub.title = "在播放头位置新增注释（注释轨，Agent 可通过 MCP 读取）";
    bSub.onclick = () => runOp({
      type: "add_clip",
      trackId: firstTrackIdOfKind(tl, "text"),
      kind: "text",
      text: "输入注释",
      timelineStartSec: nle.playheadSec,
      durationSec: 2.5,
      showInPreview: true,
    });
    const postVidClips = getPostProcessableVideoClips(tl);
    const bUpscale = el("button", "dr-btn sm cyan", "✨ 超分");
    bUpscale.id = "drNleUpscaleBtn";
    bUpscale.disabled = !postVidClips.length;
    bUpscale.title = postVidClips.length ? "对选中或全部成片视频片段进行超分（保留原片，支持累计倍率叠加）" : "剪辑台暂无可超分的视频成片";
    bUpscale.onclick = () => openClipPostProcessModal(ctx, "upscale", Array.from(getSelectedIds(tl)));
    const bInterp = el("button", "dr-btn sm cyan", "🎞 补帧");
    bInterp.id = "drNleInterpBtn";
    bInterp.disabled = !postVidClips.length;
    bInterp.title = postVidClips.length ? "对选中或全部成片视频片段进行补帧（保留原片，并标记帧率）" : "剪辑台暂无可补帧的视频成片";
    bInterp.onclick = () => openClipPostProcessModal(ctx, "interp", Array.from(getSelectedIds(tl)));
    const selVidClips = getSelectedIds(tl);
    const selDetachable = postVidClips.filter((c) => selVidClips.has(c.id));
    const bDetach = el("button", "dr-btn sm", "分离音频");
    bDetach.id = "drNleDetachAudioBtn";
    bDetach.disabled = !selDetachable.length;
    bDetach.title = selDetachable.length ? `提取选中 ${selDetachable.length} 个视频片段的音轨至独立音频轨，并将原视频自动静音` : "请先选中包含真实视频文件的片段";
    bDetach.onclick = () => { void detachAudioForClips(ctx, selDetachable); };
    const sp = el("div", "dr-spacer");

    // 缩放滑块：拖动期间冻结 bounds 并原地刷新 inner，绝不 rerender 销毁滑块本身
    const zOut = el("button", "dr-btn xs", "−");
    zOut.title = "缩小时间轴 (-)";
    zOut.onclick = () => applyLiveZoom(nle.pxPerSec / 1.35, null, null);

    const zInp = document.createElement("input");
    zInp.type = "range";
    zInp.min = "0";
    zInp.max = "1000";
    zInp.step = "1";
    zInp.value = String(pxToLogSlider(nle.pxPerSec, bounds.minPx, bounds.maxPx));
    zInp.style.width = "116px";
    zInp.title = "拖动平滑缩放（支持缩小至总览全片）";
    let dragZoomBounds = null;
    zInp.addEventListener("pointerdown", () => {
      const lw = nle.zoomRefs && nle.zoomRefs.lanesWrap;
      dragZoomBounds = computeZoomBounds(tl, (lw && lw.clientWidth) || nle.lastViewportW);
    });
    zInp.oninput = () => {
      const b = dragZoomBounds || computeZoomBounds(tl, (nle.zoomRefs && nle.zoomRefs.lanesWrap && nle.zoomRefs.lanesWrap.clientWidth) || nle.lastViewportW);
      const next = logSliderToPx(zInp.value, b.minPx, b.maxPx);
      applyLiveZoom(next, null, b);
    };
    const endZoomDrag = () => { dragZoomBounds = null; };
    zInp.addEventListener("pointerup", endZoomDrag);
    zInp.addEventListener("change", endZoomDrag);

    const zIn = el("button", "dr-btn xs", "+");
    zIn.title = "放大时间轴 (+)";
    zIn.onclick = () => applyLiveZoom(nle.pxPerSec * 1.35, null, null);

    const zLbl = el("span", "dr-mu dr-mono dr-nle-zoom-lbl", fmtZoomReadout(nle.pxPerSec));
    const zFit = el("button", "dr-btn sm", "全片适应");
    zFit.title = "缩放至总览整个短片 (Shift+Z)";
    zFit.onclick = zoomToFitAll;

    bar.append(tSel, tRaz, bSpl, bDel, bRipple, bSnap, bUndo, bRedo, bSub, bUpscale, bInterp, bDetach, sp, zOut, zInp, zIn, zLbl, zFit);
    tlWrap.appendChild(bar);

    const tlBody = el("div", "dr-nle-tl-body");
    const heads = el("div", "dr-nle-heads");
    heads.dataset.drScroll = "nle-heads";
    tlBody.appendChild(heads);

    const lanesWrap = el("div", "dr-nle-lanes");
    lanesWrap.dataset.drScroll = "nle-lanes";
    if (nle.pendingScrollLeft !== null) {
      lanesWrap.dataset.drScrollTargetLeft = String(Math.max(0, Math.round(nle.pendingScrollLeft)));
      nle.scrollLeft = Math.max(0, Math.round(nle.pendingScrollLeft));
      nle.pendingScrollLeft = null;
    }
    lanesWrap.addEventListener("scroll", () => {
      heads.scrollTop = lanesWrap.scrollTop;
      nle.scrollLeft = lanesWrap.scrollLeft;
      nle.scrollTop = lanesWrap.scrollTop;
      scheduleWaveRepaint();
    });
    lanesWrap.addEventListener("wheel", (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.18 : 0.85;
        applyLiveZoom(nle.pxPerSec * factor, e.clientX, null);
        return;
      }
      if (e.shiftKey && Math.abs(e.deltaY) > 0) {
        e.preventDefault();
        lanesWrap.scrollLeft += e.deltaY;
      }
    }, { passive: false });

    const inner = el("div", "dr-nle-inner");
    lanesWrap.appendChild(inner);
    tlBody.appendChild(lanesWrap);
    tlWrap.appendChild(tlBody);
    root.appendChild(tlWrap);

    const tlDropApi = { preview: null, commit: null, clear: null };
    lanesWrap.addEventListener("dragover", (e) => {
      if (tlDropApi.preview) tlDropApi.preview(null, e);
    });
    lanesWrap.addEventListener("dragleave", (e) => {
      const r = lanesWrap.getBoundingClientRect();
      if (e.clientX <= r.left || e.clientX >= r.right || e.clientY <= r.top || e.clientY >= r.bottom) {
        if (tlDropApi.clear) tlDropApi.clear();
      }
    });
    lanesWrap.addEventListener("drop", (e) => {
      if (tlDropApi.commit) tlDropApi.commit(null, e);
    });

    function getOrderedTracks() {
      const textTracks = tl.tracks.filter((t) => t && t.kind === "text");
      const videoTracks = tl.tracks.filter((t) => t && t.kind === "video");
      const audioTracks = tl.tracks.filter((t) => t && t.kind === "audio");
      return { textTracks, videoTracks, audioTracks };
    }

    function attachTrackResizeHandle(targetEl, tr) {
      if (tr.kind === "text") return;
      const rz = el("div", "dr-nle-track-rz");
      rz.title = "上下拖动调整轨道高度（双击恢复默认）";
      rz.addEventListener("dblclick", (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
        runOp({ type: "update_track", trackId: tr.id, height: null });
      });
      rz.addEventListener("pointerdown", (ev) => {
        if (ev.button !== 0) return;
        ev.stopPropagation();
        ev.preventDefault();
        rz.classList.add("is-dragging");
        const startY = ev.clientY;
        const origH = getTrackHeightPx(tr);
        const minH = tr.kind === "audio" ? 42 : 36;
        const maxH = 220;
        let nextH = origH;
        const headNode = heads.querySelector(`.dr-nle-head[data-track-id="${tr.id}"]`);
        const laneNode = inner.querySelector(`.dr-nle-lane[data-track-id="${tr.id}"]`);
        const onMove = (e2) => {
          nextH = Math.round(Math.max(minH, Math.min(maxH, origH + (e2.clientY - startY))));
          if (headNode) headNode.style.height = `${nextH}px`;
          if (laneNode) laneNode.style.height = `${nextH}px`;
          tr.height = nextH;
          if (tr.kind === "audio") {
            if (laneNode) {
              laneNode.querySelectorAll(".dr-nle-clip.kind-audio[data-clip-id]").forEach((ce) => {
                if (typeof ce.__syncVolOverlay === "function") ce.__syncVolOverlay(Math.max(20, nextH - 6));
              });
            }
            scheduleWaveRepaint();
          }
        };
        const onUp = () => {
          rz.classList.remove("is-dragging");
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          if (Math.abs(nextH - origH) >= 1) {
            runOp({ type: "update_track", trackId: tr.id, height: nextH });
          }
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
      });
      targetEl.appendChild(rz);
    }

    function bindTrackReorder(handleEl, headEl, tr) {
      if (tr.kind !== "video" && tr.kind !== "audio") return;
      handleEl.addEventListener("pointerdown", (ev) => {
        if (ev.button !== 0) return;
        ev.stopPropagation();
        ev.preventDefault();
        const sameHeads = Array.from(heads.querySelectorAll(`.dr-nle-head[data-track-kind="${tr.kind}"]`));
        if (sameHeads.length < 2) return;
        const startY = ev.clientY;
        let moved = false;
        let dropTargetId = "";
        let dropAfter = false;

        const clearMarks = () => {
          sameHeads.forEach((n) => n.classList.remove("is-drop-before", "is-drop-after"));
        };
        const onMove = (e2) => {
          if (!moved && Math.abs(e2.clientY - startY) < 4) return;
          if (!moved) {
            moved = true;
            headEl.classList.add("is-reordering");
          }
          clearMarks();
          dropTargetId = "";
          for (const node of sameHeads) {
            if (node === headEl) continue;
            const r = node.getBoundingClientRect();
            if (e2.clientY >= r.top && e2.clientY <= r.bottom) {
              dropTargetId = node.dataset.trackId;
              dropAfter = e2.clientY > r.top + r.height / 2;
              node.classList.add(dropAfter ? "is-drop-after" : "is-drop-before");
              break;
            }
          }
        };
        const onUp = () => {
          headEl.classList.remove("is-reordering");
          clearMarks();
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          if (!moved || !dropTargetId) return;
          const groupIds = tl.tracks.filter((t) => t && t.kind === tr.kind).map((t) => t.id);
          const fromIdx = groupIds.indexOf(tr.id);
          if (fromIdx < 0) return;
          groupIds.splice(fromIdx, 1);
          const toBase = groupIds.indexOf(dropTargetId);
          if (toBase < 0) return;
          groupIds.splice(dropAfter ? toBase + 1 : toBase, 0, tr.id);
          runOp({ type: "reorder_tracks", kind: tr.kind, orderedIds: groupIds });
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
      });
    }

    function renderTrackHeadItem(tr) {
      const isSlim = tr.kind === "text" || !!tr.slim;
      const isAud = tr.kind === "audio";
      const hasVocal = isAud && hasVocalClipsOnTrack(tr, tl, project, chapter);
      const trH = getTrackHeightPx(tr);
      const sameGroup = tl.tracks.filter((t) => t && t.kind === tr.kind);
      const idxInGroup = sameGroup.findIndex((t) => t.id === tr.id);
      const h = el("div", `dr-nle-head kind-${tr.kind || "video"}${isSlim ? " is-slim" : ""}${tr.kind === "video" && tr.muted ? " is-muted" : ""}`);
      h.dataset.trackId = tr.id;
      h.dataset.trackKind = tr.kind;
      h.style.height = `${trH}px`;
      const topRow = isAud ? el("div", "dr-nle-head-top") : h;
      if (!isSlim && sameGroup.length > 1) {
        const grip = el("span", "dr-nle-head-grip", "⋮⋮");
        grip.title = "拖动调整同类型轨道顺序";
        bindTrackReorder(grip, h, tr);
        topRow.appendChild(grip);
      }
      const name = el("span", "", tr.name);
      name.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;flex:1;";
      const btns = el("div", "dr-row-nw");
      if (hasVocal) {
        const showLyr = tr.showLyrics !== false;
        const lyrBtn = el("button", "dr-btn xs" + (showLyr ? " on" : ""), "词");
        lyrBtn.title = showLyr ? "隐藏对轨歌词条" : "显示对轨歌词条";
        lyrBtn.onclick = () => runOp({ type: "update_track", trackId: tr.id, showLyrics: !showLyr });
        btns.appendChild(lyrBtn);
      }
      if (tr.kind === "video") {
        const mBtn = el("button", "dr-btn xs" + (tr.muted ? " bad" : ""), tr.muted ? "🔇" : "🔊");
        mBtn.dataset.trackMute = "1";
        mBtn.title = tr.muted ? "取消视频轨静音" : "静音视频轨原声（保留画面）";
        mBtn.onclick = () => runOp({ type: "update_track", trackId: tr.id, muted: !tr.muted });
        const vBtn = el("button", "dr-btn xs" + (tr.visible === false ? " bad" : ""), tr.visible === false ? "隐" : "👁");
        vBtn.dataset.trackVis = "1";
        vBtn.title = tr.visible === false ? "显示视频轨画面" : "隐藏视频轨画面";
        vBtn.onclick = () => runOp({ type: "update_track", trackId: tr.id, visible: tr.visible === false });
        btns.append(mBtn, vBtn);
      } else {
        const mBtn = el("button", "dr-btn xs" + (tr.muted ? " bad" : ""), "M");
        mBtn.title = tr.kind === "audio" ? "静音轨道" : "隐藏注释轨";
        mBtn.onclick = () => runOp({ type: "update_track", trackId: tr.id, muted: !tr.muted });
        btns.appendChild(mBtn);
      }
      const lBtn = el("button", "dr-btn xs" + (tr.locked ? " on" : ""), tr.locked ? "锁" : "开");
      lBtn.title = "锁定轨道";
      lBtn.onclick = () => runOp({ type: "update_track", trackId: tr.id, locked: !tr.locked });
      btns.appendChild(lBtn);
      topRow.append(name, btns);
      if (isAud) {
        const curVol = Number.isFinite(Number(tr.volume)) ? Number(tr.volume) : 1;
        const dbBadge = el("span", `dr-nle-tr-db${tr.muted ? " is-muted" : ""}`, tr.muted ? "MUTE" : fmtVolumeDb(curVol).replace(" ", ""));
        topRow.insertBefore(dbBadge, btns);
        h.appendChild(topRow);
        const volRow = el("div", "dr-nle-tr-vol-row");
        const ico = el("span", "dr-nle-tr-vol-ico", tr.muted || curVol <= 0.001 ? "🔇" : "♪");
        const rng = document.createElement("input");
        rng.type = "range";
        rng.className = "dr-nle-tr-vol";
        rng.min = "0";
        rng.max = "2";
        rng.step = "0.02";
        rng.value = String(curVol);
        rng.title = `轨道音量：${Math.round(curVol * 100)}% (${fmtVolumeDb(curVol)}) · 双击重置 0.0 dB`;
        const meter = el("div", "dr-nle-meter");
        const meterFill = el("div", "dr-nle-meter-fill");
        meterFill.dataset.trackId = tr.id;
        meter.appendChild(meterFill);
        rng.oninput = () => {
          const nv = Number(rng.value);
          tr.volume = nv;
          dbBadge.textContent = tr.muted ? "MUTE" : fmtVolumeDb(nv).replace(" ", "");
          ico.textContent = tr.muted || nv <= 0.001 ? "🔇" : "♪";
          rng.title = `轨道音量：${Math.round(nv * 100)}% (${fmtVolumeDb(nv)}) · 双击重置 0.0 dB`;
          scheduleWaveRepaint();
          syncMonitorAt(nle.playheadSec);
        };
        rng.onchange = () => runOp({ type: "update_track", trackId: tr.id, volume: Number(rng.value) });
        rng.ondblclick = () => runOp({ type: "update_track", trackId: tr.id, volume: 1.0 });
        volRow.append(ico, rng, meter);
        h.appendChild(volRow);
      }
      h.addEventListener("contextmenu", (ev) => {
        if (!ST() || typeof ST().openContextMenu !== "function") return;
        const trClipCount = tl.clips.filter((c) => c && c.trackId === tr.id).length;
        const sameKindCnt = sameGroup.length;
        ST().openContextMenu(ev, [
          { header: `轨道 · ${tr.name}` },
          {
            label: "重命名轨道",
            onClick: () => ST().openRenameModal({
              openModal: ctx.openModal,
              closeModal: ctx.closeModal,
              title: "重命名轨道",
              label: "输入新的轨道名称：",
              value: tr.name || "",
              onConfirm: (next) => runOp({ type: "update_track", trackId: tr.id, name: next }),
            }),
          },
          hasVocal ? {
            label: tr.showLyrics === false ? "显示对轨歌词条" : "隐藏对轨歌词条",
            onClick: () => runOp({ type: "update_track", trackId: tr.id, showLyrics: tr.showLyrics === false }),
          } : null,
          (!isSlim && idxInGroup > 0) ? {
            label: "上移轨道",
            onClick: () => runOp({ type: "reorder_tracks", trackId: tr.id, targetIndex: idxInGroup - 1 }),
          } : null,
          (!isSlim && idxInGroup >= 0 && idxInGroup < sameKindCnt - 1) ? {
            label: "下移轨道",
            onClick: () => runOp({ type: "reorder_tracks", trackId: tr.id, targetIndex: idxInGroup + 1 }),
          } : null,
          !isSlim ? {
            label: "恢复默认轨道高度",
            onClick: () => runOp({ type: "update_track", trackId: tr.id, height: null }),
          } : null,
          tr.kind === "video" ? {
            label: tr.muted ? "取消视频轨静音" : "静音视频轨原声（保留画面）",
            onClick: () => runOp({ type: "update_track", trackId: tr.id, muted: !tr.muted }),
          } : {
            label: tr.muted ? "取消静音 / 显示" : "静音 / 隐藏轨道",
            onClick: () => runOp({ type: "update_track", trackId: tr.id, muted: !tr.muted }),
          },
          tr.kind === "video" ? {
            label: tr.visible === false ? "显示视频轨画面" : "隐藏视频轨画面",
            onClick: () => runOp({ type: "update_track", trackId: tr.id, visible: tr.visible === false }),
          } : null,
          {
            label: tr.locked ? "解锁轨道" : "锁定轨道",
            onClick: () => runOp({ type: "update_track", trackId: tr.id, locked: !tr.locked }),
          },
          { sep: true },
          {
            label: `清空本轨全部片段 (${trClipCount})`,
            danger: true,
            disabled: trClipCount === 0,
            onClick: () => ST().openConfirmModal({
              openModal: ctx.openModal,
              closeModal: ctx.closeModal,
              title: "清空轨道",
              message: `确定清空轨道「${tr.name}」上的全部 ${trClipCount} 个片段吗？可通过撤销恢复。`,
              confirmLabel: "清空",
              danger: true,
              onConfirm: () => {
                pushUndo(tl);
                tl.clips = tl.clips.filter((c) => !c || c.trackId !== tr.id);
                getSelectedIds(tl);
                saveProject();
                rerender();
                notify(`已清空轨道「${tr.name}」`, "ok");
              },
            }),
          },
          sameKindCnt > 1 ? {
            label: "删除此轨道",
            danger: true,
            onClick: () => runOp({ type: "delete_track", trackId: tr.id }),
          } : null,
        ], { anchorEl: h });
      });
      attachTrackResizeHandle(h, tr);
      heads.appendChild(h);
    }

    function renderLyricsHeadItem(tr) {
      const lh = el("div", "dr-nle-lyrics-head");
      lh.dataset.lyricsForTrack = tr.id;
      const lbl = el("span", "", "♪ 歌词");
      const btns = el("div", "dr-row-nw");
      const firstVocal = (tl.clips || []).find((c) => c && c.trackId === tr.id && resolveClipVocalInfo(c, project, chapter).isVocal);
      if (firstVocal && firstVocal.path) {
        const alignB = el("button", "dr-btn xs", "对齐");
        alignB.title = "调用本地语音引擎对轨 Vocal 歌词";
        alignB.onclick = () => { void runLyricsAlignForClip(firstVocal, tl, ctx); };
        btns.appendChild(alignB);
      }
      const hideB = el("button", "dr-btn xs", "✕");
      hideB.title = "隐藏此音轨的歌词条（可在音轨头点「词」重新显示）";
      hideB.onclick = () => runOp({ type: "update_track", trackId: tr.id, showLyrics: false });
      btns.appendChild(hideB);
      lh.append(lbl, btns);
      heads.appendChild(lh);
    }

    function renderHeads() {
      heads.innerHTML = "";
      const { textTracks, videoTracks, audioTracks } = getOrderedTracks();
      textTracks.forEach(renderTrackHeadItem);
      // 顶部建轨边界占位与 .dr-nle-edge-zone.top 精确对齐
      heads.appendChild(el("div", "dr-nle-head-edge", ""));
      videoTracks.forEach(renderTrackHeadItem);
      audioTracks.forEach((tr) => {
        if (hasVocalClipsOnTrack(tr, tl, project, chapter) && tr.showLyrics !== false) {
          renderLyricsHeadItem(tr);
        }
        renderTrackHeadItem(tr);
      });
    }

    function refreshTimelineInner() {
      tl = ensureTimeline(chapter, project);
      const px = nle.pxPerSec;
      const totalSec = Math.max(10, C().timelineDurationSec(tl) + 6);
      renderHeads();
      inner.innerHTML = "";
      inner.style.width = `${Math.max(lanesWrap.clientWidth || nle.lastViewportW || 400, Math.ceil(totalSec * px) + 80)}px`;

      // 自适应时间标尺
      const ruler = el("div", "dr-nle-ruler");
      const step = pickTickStep(px);
      const subCount = step >= 10 ? 5 : 4;
      const subStep = step / subCount;
      for (let s = 0; s <= Math.ceil(totalSec / step) * step; s += step) {
        const tk = el("div", "dr-nle-tick", fmtTickLabel(s));
        tk.style.left = `${s * px}px`;
        ruler.appendChild(tk);
        if (subStep * px >= 12) {
          for (let i = 1; i < subCount; i++) {
            const stk = el("div", "dr-nle-tick-sub");
            stk.style.left = `${(s + i * subStep) * px}px`;
            ruler.appendChild(stk);
          }
        }
      }
      const scrub = (ev) => {
        const rect = inner.getBoundingClientRect();
        const sec = Math.max(0, (ev.clientX - rect.left) / px);
        nle.playheadSec = sec;
        syncMonitorAt(sec);
      };
      ruler.addEventListener("pointerdown", (ev) => {
        ev.preventDefault();
        scrub(ev);
        const onMove = (e2) => scrub(e2);
        const onUp = () => { window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp); };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
      });
      inner.appendChild(ruler);

      const dropGhost = el("div", "dr-nle-drop-ghost");
      dropGhost.style.display = "none";
      const snapGuide = el("div", "dr-nle-snap-guide");
      snapGuide.style.display = "none";
      const razorGhost = el("div", "dr-nle-razor-ghost");
      razorGhost.style.display = "none";
      const marquee = el("div", "dr-nle-marquee");
      marquee.style.display = "none";
      const ph = el("div", "dr-nle-playhead");
      ph.id = "drNlePlayhead";
      ph.style.left = `${nle.playheadSec * px}px`;

      const topEdge = el("div", "dr-nle-edge-zone top", "+ 松手新建视频轨");
      const botEdge = el("div", "dr-nle-edge-zone bottom", "+ 松手新建音频轨");

      const clearDropPreview = () => {
        dropGhost.style.display = "none";
        snapGuide.style.display = "none";
        topEdge.classList.remove("active");
        botEdge.classList.remove("active");
        inner.querySelectorAll(".dr-nle-lane.drag-over").forEach((ln) => ln.classList.remove("drag-over"));
      };

      const parseDragPayload = (e) => {
        if (nle.draggingBinItem) return nle.draggingBinItem;
        if (e.dataTransfer) {
          try {
            const raw = e.dataTransfer.getData("application/x-mtnode-dr-clip");
            if (raw) return JSON.parse(raw);
          } catch (_) {}
        }
        return null;
      };

      const handleEdgeDrop = async (edgeKind, e) => {
        const payload = parseDragPayload(e);
        if (!payload) return;
        e.preventDefault();
        e.stopPropagation();
        clearDropPreview();
        inner.classList.remove("is-dragging");
        if (payload.fromExpandedBin || nle.expandedBinKey) nle.expandedBinKey = "";
        nle.draggingBinItem = null;
        const innerRect = inner.getBoundingClientRect();
        let targetSec = Math.max(0, (e.clientX - innerRect.left) / px);
        const boundedDrop = payload.path && (payload.kind === "audio" || (payload.kind === "video" && isVidPath(payload.path)));
        const knownSrcDur = Number(payload.sourceDurationSec) > 0 ? Number(payload.sourceDurationSec) : (boundedDrop ? getKnownMediaDuration(payload.path, null) : 0);
        const probedDur = boundedDrop && !(knownSrcDur > 0) ? await probeMediaDuration(payload.path) : knownSrcDur;
        tl = ensureTimeline(chapter, project);
        const dur = probedDur > 0 ? probedDur : Math.max(0.5, Number(payload.durationSec) || 3);
        if (nle.snap) {
          const snStart = C().computeSnapTime(tl, targetSec, px, "", nle.playheadSec, 8);
          if (snStart.snapped) targetSec = snStart.timeSec;
        }
        const payloadKind = payload.kind === "audio" ? "audio" : payload.kind === "text" ? "text" : "video";
        const createKind = payloadKind === "text" ? "text" : payloadKind;
        pushUndo(tl);
        const addTrRes = applyLocalOp({
          type: "add_track",
          kind: createKind,
          position: createKind === "video" ? "top" : "bottom",
        });
        if (!addTrRes || !addTrRes.ok) { nle.undoStack.pop(); return; }
        const addClipRes = applyLocalOp(Object.assign({
          type: "add_clip",
          trackId: addTrRes.track.id,
          fromShotId: payload.fromShotId || "",
          kind: payload.kind || (createKind === "audio" ? "audio" : "video"),
          label: payload.label || "片段",
          path: payload.path || "",
          timelineStartSec: C().round3(targetSec),
          durationSec: dur,
          sourceDurationSec: probedDur > 0 ? probedDur : undefined,
          showInPreview: true,
        }, payload.isVocal !== undefined ? {
          isVocal: !!payload.isVocal,
          lyricsText: payload.lyricsText,
          lyricsCues: payload.lyricsCues,
          lyricsAligned: payload.lyricsAligned,
        } : {}));
        if (addClipRes && addClipRes.clip) {
          setSingleSelection(addClipRes.clip.id);
          const clipLeftPx = addClipRes.clip.timelineStartSec * nle.pxPerSec;
          const viewL = lanesWrap.scrollLeft;
          const viewR = viewL + (lanesWrap.clientWidth || nle.lastViewportW || 600);
          if (clipLeftPx < viewL || clipLeftPx > viewR - 40) {
            nle.pendingScrollLeft = Math.max(0, clipLeftPx - 60);
            lanesWrap.scrollLeft = nle.pendingScrollLeft;
          }
        }
        notify(`已新建轨道「${addTrRes.track.name}」并放入素材`, "ok");
        saveProject();
        rerender();
      };

      const previewDropOnTrack = (tr, e) => {
        const payload = parseDragPayload(e);
        if (!payload) return;
        const targetTr = resolveTargetTrack(tl, tr ? tr.id : "", payload.kind);
        if (!targetTr) return;
        e.preventDefault();
        e.stopPropagation();
        inner.classList.add("is-dragging");
        if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
        const innerRect = inner.getBoundingClientRect();
        let targetSec = Math.max(0, (e.clientX - innerRect.left) / px);
        const dur = Math.max(0.5, Number(payload.durationSec) || 3);
        if (nle.snap) {
          const snStart = C().computeSnapTime(tl, targetSec, px, "", nle.playheadSec, 8);
          const snEnd = C().computeSnapTime(tl, targetSec + dur, px, "", nle.playheadSec, 8);
          if (snStart.snapped) {
            targetSec = snStart.timeSec;
            snapGuide.style.display = "block";
            snapGuide.style.left = `${snStart.guideSec * px}px`;
          } else if (snEnd.snapped) {
            targetSec = Math.max(0, snEnd.timeSec - dur);
            snapGuide.style.display = "block";
            snapGuide.style.left = `${snEnd.guideSec * px}px`;
          } else {
            snapGuide.style.display = "none";
          }
        }
        const gap = C().findTrackGapAt ? C().findTrackGapAt(tl, targetTr.id, targetSec, 0.05) : null;
        let previewSec = targetSec;
        let ghostTxt = `${payload.label || "素材"} → ${targetTr.name}`;
        if (gap) {
          if (dur <= gap.durationSec + 0.005) {
            previewSec = Math.max(gap.startSec, Math.min(gap.endSec - dur, targetSec));
          } else {
            previewSec = gap.startSec;
            ghostTxt = `${payload.label || "素材"} → ${targetTr.name}（插入空隙，后段右移 +${(dur - gap.durationSec).toFixed(1)}s）`;
          }
        } else {
          previewSec = C().findNonOverlappingStart(tl, targetTr.id, targetSec, dur, null);
        }
        inner.querySelectorAll(".dr-nle-lane.drag-over").forEach((ln) => ln.classList.remove("drag-over"));
        topEdge.classList.remove("active");
        botEdge.classList.remove("active");
        const targetLane = inner.querySelector(`.dr-nle-lane[data-track-id="${targetTr.id}"]`);
        if (targetLane) {
          targetLane.classList.add("drag-over");
          dropGhost.style.display = "flex";
          dropGhost.style.left = `${previewSec * px}px`;
          dropGhost.style.top = `${targetLane.offsetTop + 4}px`;
          dropGhost.style.height = `${Math.max(24, targetLane.offsetHeight - 8)}px`;
          dropGhost.style.width = `${Math.max(12, dur * px)}px`;
          dropGhost.textContent = ghostTxt;
        }
      };

      const commitDropOnTrack = async (tr, e) => {
        const payload = parseDragPayload(e);
        if (!payload) return;
        e.preventDefault();
        e.stopPropagation();
        const targetTr = resolveTargetTrack(tl, tr ? tr.id : "", payload.kind);
        clearDropPreview();
        inner.classList.remove("is-dragging");
        nle.draggingBinItem = null;
        if (!targetTr) {
          notify("没有可用的兼容轨道（请先解锁轨道）", "warn");
          return;
        }
        const innerRect = inner.getBoundingClientRect();
        const rawTargetSec = Math.max(0, (e.clientX - innerRect.left) / px);
        const boundedDrop = payload.path && (payload.kind === "audio" || (payload.kind === "video" && isVidPath(payload.path)));
        const knownSrcDur = Number(payload.sourceDurationSec) > 0 ? Number(payload.sourceDurationSec) : (boundedDrop ? getKnownMediaDuration(payload.path, null) : 0);
        const probedDur = boundedDrop && !(knownSrcDur > 0) ? await probeMediaDuration(payload.path) : knownSrcDur;
        tl = ensureTimeline(chapter, project);
        let targetSec = rawTargetSec;
        const dur = probedDur > 0 ? probedDur : Math.max(0.5, Number(payload.durationSec) || 3);
        if (nle.snap) {
          const snStart = C().computeSnapTime(tl, targetSec, px, "", nle.playheadSec, 8);
          const snEnd = C().computeSnapTime(tl, targetSec + dur, px, "", nle.playheadSec, 8);
          if (snStart.snapped) targetSec = snStart.timeSec;
          else if (snEnd.snapped) targetSec = Math.max(0, snEnd.timeSec - dur);
        }
        if (payload.fromExpandedBin || nle.expandedBinKey) nle.expandedBinKey = "";
        const res = runOp(Object.assign({
          type: "add_clip",
          trackId: targetTr.id,
          fromShotId: payload.fromShotId || "",
          kind: payload.kind || "video",
          label: payload.label || "片段",
          path: payload.path || "",
          timelineStartSec: C().round3(targetSec),
          durationSec: dur,
          sourceDurationSec: probedDur > 0 ? probedDur : undefined,
          rippleIntoGap: true,
          showInPreview: true,
        }, payload.isVocal !== undefined ? {
          isVocal: !!payload.isVocal,
          lyricsText: payload.lyricsText,
          lyricsCues: payload.lyricsCues,
          lyricsAligned: payload.lyricsAligned,
        } : {}));
        if (res && res.clip) {
          const clipLeftPx = res.clip.timelineStartSec * nle.pxPerSec;
          const viewL = lanesWrap.scrollLeft;
          const viewR = viewL + (lanesWrap.clientWidth || nle.lastViewportW || 600);
          if (clipLeftPx < viewL || clipLeftPx > viewR - 40) {
            nle.pendingScrollLeft = Math.max(0, clipLeftPx - 60);
            lanesWrap.scrollLeft = nle.pendingScrollLeft;
          }
          if (res.rippledShiftSec > 0.01) {
            notify(`已插入空隙，后续片段自动后移 ${res.rippledShiftSec.toFixed(1)}s`, "ok");
          } else if (Math.abs(res.clip.timelineStartSec - rawTargetSec) > 0.25) {
            notify(`已放入「${targetTr.name}」${fmtDurShort(res.clip.timelineStartSec)} 处（已自动避让）`, "ok");
          } else if (tr && targetTr.id !== tr.id) {
            notify(`已自动放入兼容轨道「${targetTr.name}」`, "ok");
          }
        }
      };

      tlDropApi.preview = previewDropOnTrack;
      tlDropApi.commit = commitDropOnTrack;
      tlDropApi.clear = clearDropPreview;

      topEdge.addEventListener("dragover", (e) => {
        if (!parseDragPayload(e)) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
        clearDropPreview();
        topEdge.classList.add("active");
      });
      topEdge.addEventListener("drop", (e) => handleEdgeDrop("video", e));

      botEdge.addEventListener("dragover", (e) => {
        if (!parseDragPayload(e)) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
        clearDropPreview();
        botEdge.classList.add("active");
      });
      botEdge.addEventListener("drop", (e) => handleEdgeDrop("audio", e));

      // 空白区域拖拉群选框（marquee）；空隙单击只选中空隙，不阻挡拖动
      const startMarquee = (ev, clickedGap) => {
        if (ev.button !== 0 || nle.tool === "razor") return;
        const innerRect = inner.getBoundingClientRect();
        const sx = ev.clientX - innerRect.left;
        const sy = ev.clientY - innerRect.top;
        const additive = ev.shiftKey || ev.ctrlKey || ev.metaKey;
        const baseIds = additive ? new Set(getSelectedIds(tl)) : new Set();
        let moved = false;

        const onMove = (e2) => {
          const cx = e2.clientX - innerRect.left;
          const cy = e2.clientY - innerRect.top;
          if (!moved && (Math.abs(cx - sx) > 4 || Math.abs(cy - sy) > 4)) moved = true;
          if (!moved) return;
          const x1 = Math.min(sx, cx);
          const y1 = Math.min(sy, cy);
          const x2 = Math.max(sx, cx);
          const y2 = Math.max(sy, cy);
          marquee.style.display = "block";
          marquee.style.left = `${x1}px`;
          marquee.style.top = `${y1}px`;
          marquee.style.width = `${x2 - x1}px`;
          marquee.style.height = `${y2 - y1}px`;
          const mLeft = innerRect.left + x1;
          const mRight = innerRect.left + x2;
          const mTop = innerRect.top + y1;
          const mBot = innerRect.top + y2;
          const nextSet = new Set(baseIds);
          inner.querySelectorAll(".dr-nle-clip[data-clip-id]").forEach((node) => {
            const nr = node.getBoundingClientRect();
            const hit = nr.left < mRight && nr.right > mLeft && nr.top < mBot && nr.bottom > mTop;
            if (hit) nextSet.add(node.dataset.clipId);
            node.classList.toggle("selected", nextSet.has(node.dataset.clipId));
          });
          nle.selectedClipIds = nextSet;
          nle.selectedClipId = Array.from(nextSet).pop() || "";
        };

        const onUp = () => {
          marquee.style.display = "none";
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          if (moved) {
            nle.selectedGap = null;
            nle.selectedSubShotId = "";
            rerender();
          } else if (clickedGap) {
            setSingleSelection("");
            nle.selectedGap = clickedGap;
            rerender();
          } else {
            if (!additive) {
              setSingleSelection("");
              nle.selectedGap = null;
            }
            scrub(ev);
            rerender();
          }
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
      };

      const renderLyricsLane = (tr) => {
        const lyrLane = el("div", "dr-nle-lyrics-lane");
        lyrLane.dataset.lyricsForTrack = tr.id;
        const vClips = (tl.clips || []).filter((c) => c && c.trackId === tr.id && resolveClipVocalInfo(c, project, chapter).isVocal);
        vClips.forEach((c) => {
          const vInfo = resolveClipVocalInfo(c, project, chapter);
          const spanEl = el("div", "dr-nle-lyrics-span");
          spanEl.dataset.lyricsClipId = c.id;
          paintLyricsSpanCues(spanEl, c, vInfo.cues, px, nle.playheadSec, (qc) => {
            setSingleSelection(c.id);
            nle.playheadSec = qc.timelineStartSec;
            syncMonitorAt(qc.timelineStartSec);
            rerender();
          });
          if (!vInfo.cues.length) {
            spanEl.onclick = () => { setSingleSelection(c.id); rerender(); };
          }
          lyrLane.appendChild(spanEl);
        });
        inner.appendChild(lyrLane);
      };

      const { textTracks, videoTracks, audioTracks } = getOrderedTracks();
      const renderTrackLane = (tr) => {
        const isSlim = tr.kind === "text" || !!tr.slim;
        const lane = el(
          "div",
          `dr-nle-lane kind-${tr.kind || "video"}${isSlim ? " is-slim" : ""}${tr.locked ? " is-locked" : ""}${tr.visible === false ? " is-hidden-track" : ""}${tr.kind === "video" && tr.muted ? " is-audio-muted" : ""}`,
        );
        lane.dataset.trackId = tr.id;
        lane.dataset.trackKind = tr.kind;
        lane.style.height = `${getTrackHeightPx(tr)}px`;

        // 空白处左键：单击定位播放头 / 拖拉群选
        lane.addEventListener("pointerdown", (ev) => {
          if (ev.button !== 0) return;
          if (ev.target !== lane) return;
          startMarquee(ev);
        });

        // 注释轨双击空白处新建注释
        if (tr.kind === "text") {
          lane.addEventListener("dblclick", (ev) => {
            if (tr.locked || ev.target !== lane) return;
            const rect = inner.getBoundingClientRect();
            const sec = Math.max(0, (ev.clientX - rect.left) / px);
            runOp({
              type: "add_clip",
              trackId: tr.id,
              kind: "text",
              text: "输入注释",
              timelineStartSec: C().round3(sec),
              durationSec: 2.5,
              showInPreview: true,
            });
          });
        }

        // 支持从素材箱直接拖拽入轨（带实时磁吸落点幽灵框 + 空隙占位插入）
        lane.addEventListener("dragover", (e) => previewDropOnTrack(tr, e));
        lane.addEventListener("drop", (e) => commitDropOnTrack(tr, e));

        // 渲染可选空隙阴影（删除空隙 = 波纹删）
        const gaps = C().computeTrackGaps ? C().computeTrackGaps(tl, tr.id) : [];
        gaps.forEach((g) => {
          const gW = g.durationSec * px;
          if (gW < 5) return;
          const isSelGap = !!(
            nle.selectedGap &&
            nle.selectedGap.trackId === g.trackId &&
            Math.abs(nle.selectedGap.startSec - g.startSec) < 0.02 &&
            Math.abs(nle.selectedGap.endSec - g.endSec) < 0.02
          );
          const gEl = el("div", "dr-nle-gap" + (isSelGap ? " selected" : ""));
          gEl.style.left = `${g.startSec * px}px`;
          gEl.style.width = `${gW}px`;
          gEl.title = `空隙 ${g.startSec.toFixed(2)}s ~ ${g.endSec.toFixed(2)}s（${g.durationSec.toFixed(2)}s）· 点击选中，Delete 删除（波纹前移）`;
          gEl.addEventListener("pointerdown", (ev) => {
            if (ev.button !== 0) return;
            ev.stopPropagation();
            startMarquee(ev, g);
          });
          gEl.addEventListener("contextmenu", (ev) => {
            if (!ST() || typeof ST().openContextMenu !== "function") return;
            setSingleSelection("");
            nle.selectedGap = g;
            ST().openContextMenu(ev, [
              { header: `空隙 · ${g.durationSec.toFixed(2)}s` },
              {
                label: "删除空隙（波纹前移）",
                shortcut: "Del",
                danger: true,
                onClick: () => deleteSelectedGap(),
              },
            ], { anchorEl: gEl });
          });
          lane.appendChild(gEl);
        });

        // 渲染片段
        const tClips = tl.clips.filter((c) => c && c.trackId === tr.id);
        tClips.forEach((c) => {
          const wPx = Math.max(6, c.durationSec * px);
          const isSelected = nle.selectedClipIds.has(c.id) || c.id === nle.selectedClipId;
          const isSb = isStoryboardClip(c, chapter);
          const isHiddenTxt = c.kind === "text" && c.showInPreview === false;
          const isVidMuted = c.kind === "video" && !!(c.muted || tr.muted);
          const isNonVidMuted = c.kind !== "video" && !!(c.muted || tr.muted);
          const clipEl = el(
            "div",
            `dr-nle-clip kind-${c.kind || "video"}${isSelected ? " selected" : ""}${isNonVidMuted || tr.visible === false ? " muted" : ""}${isVidMuted ? " is-audio-muted" : ""}${isSb ? " is-storyboard" : ""}${isHiddenTxt ? " is-hidden-preview" : ""}`,
          );
          clipEl.dataset.clipId = c.id;
          clipEl.style.left = `${c.timelineStartSec * px}px`;
          clipEl.style.width = `${wPx}px`;
          clipEl.style.cursor = nle.tool === "razor" ? "crosshair" : "grab";
          const upMetaTxt = Number(c.upscaleFactor) > 1 ? ` · 超分 ${c.upscaleFactor}x` : "";
          const fpsMetaTxt = Number(c.fps) > 0 ? ` · ${Math.round(c.fps)}fps` : "";
          clipEl.title = `${c.label || c.text || "片段"} · ${fmtDurShort(c.timelineStartSec)} ~ ${fmtDurShort(c.timelineStartSec + c.durationSec)} (${fmtDurShort(c.durationSec)})${upMetaTxt}${fpsMetaTxt}${isSb ? " · 未生成视频（含分镜分段）" : ""}`;

          if (isSb) {
            const sh = findShotForClip(chapter, c);
            const subList = sh ? ensureShotSubShots(sh) : [];
            const subTl = sh ? C().computeSubShotTimeline(sh) : null;
            const totalSub = (subTl && subTl.totalDurationSec) || c.durationSec || 1;
            const subWrap = el("div", "dr-nle-subshots");
            subList.forEach((ss, idx) => {
              const frac = Math.max(0.05, (Number(ss.durationSec) || 0.2) / totalSub);
              const segEl = el("div", "dr-nle-subshot" + (isSelected && nle.selectedSubShotId === ss.id ? " on" : ""));
              segEl.style.flex = `${frac} 1 0`;
              segEl.title = `段落 ${sh ? sh.code : ""}${sh && sh.title ? " · " + sh.title : ""}\n分镜 ${idx + 1} · ${ss.title || ss.description || ""} (${Number(ss.durationSec || 0).toFixed(2)}s)`;
              const segLbl = ss.title || ss.description || `#${idx + 1}`;
              segEl.appendChild(el("span", "dr-nle-subshot-lbl", `#${idx + 1} ${segLbl}`));
              segEl.appendChild(el("span", "dr-nle-subshot-dur", `${Number(ss.durationSec || 0).toFixed(1)}s`));
              segEl.addEventListener("pointerdown", (ev) => {
                if (ev.button !== 0 || nle.tool === "razor") return;
                // 若按在分镜内且没有拖动，抬起时选中此分镜
                const sx = ev.clientX;
                const upFn = (ue) => {
                  window.removeEventListener("pointerup", upFn);
                  if (Math.abs(ue.clientX - sx) <= 3 && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey) {
                    setSingleSelection(c.id, { keepSubShot: true });
                    nle.selectedSubShotId = ss.id;
                    const spd = normSpeed(c.speed);
                    const sp = subTl && subTl.spans[idx];
                    if (sp) nle.playheadSec = C().round3(c.timelineStartSec + sp.startSec / spd);
                    rerender();
                  }
                };
                window.addEventListener("pointerup", upFn);
              });
              subWrap.appendChild(segEl);

              // 分镜之间的可拖拽时长分隔线（总时长不变，绝不重叠后段）
              if (idx < subList.length - 1 && !tr.locked && nle.tool !== "razor") {
                const divEl = el("div", "dr-nle-subshot-div");
                divEl.title = "左右拖动调整相邻两个分镜的时长分配";
                divEl.addEventListener("pointerdown", (ev) => {
                  if (ev.button !== 0) return;
                  ev.stopPropagation();
                  ev.preventDefault();
                  pushUndo(tl);
                  const startX = ev.clientX;
                  const origA = Math.max(0.2, Number(subList[idx].durationSec) || 0.2);
                  const origB = Math.max(0.2, Number(subList[idx + 1].durationSec) || 0.2);
                  const sumAB = origA + origB;
                  const spd = normSpeed(c.speed);
                  const onMove = (e2) => {
                    const dt = ((e2.clientX - startX) / px) * spd;
                    const nextA = Math.max(0.2, Math.min(sumAB - 0.2, origA + dt));
                    const nextB = sumAB - nextA;
                    subList[idx].durationSec = C().round2(nextA);
                    subList[idx + 1].durationSec = C().round2(nextB);
                    const segNodes = subWrap.querySelectorAll(".dr-nle-subshot");
                    if (segNodes[idx]) {
                      segNodes[idx].style.flex = `${nextA / totalSub} 1 0`;
                      const d = segNodes[idx].querySelector(".dr-nle-subshot-dur");
                      if (d) d.textContent = `${nextA.toFixed(1)}s`;
                    }
                    if (segNodes[idx + 1]) {
                      segNodes[idx + 1].style.flex = `${nextB / totalSub} 1 0`;
                      const d = segNodes[idx + 1].querySelector(".dr-nle-subshot-dur");
                      if (d) d.textContent = `${nextB.toFixed(1)}s`;
                    }
                  };
                  const onUp = () => {
                    window.removeEventListener("pointermove", onMove);
                    window.removeEventListener("pointerup", onUp);
                    recalcShotDurationFromSubShots(sh);
                    nle.selectedSubShotId = subList[idx].id;
                    setSingleSelection(c.id, { keepSubShot: true });
                    saveProject();
                    rerender();
                  };
                  window.addEventListener("pointermove", onMove);
                  window.addEventListener("pointerup", onUp);
                });
                subWrap.appendChild(divEl);
              }
            });
            clipEl.appendChild(subWrap);
          } else if (c.kind === "audio") {
            const waveCanvas = document.createElement("canvas");
            waveCanvas.className = "dr-nle-clip-wave";
            clipEl.appendChild(waveCanvas);
            const cachedEntry = c.path ? nle.waveDataCache.get(c.path) : null;
            if (c.path && !cachedEntry) {
              loadAudioWaveData(c.path).then((entry) => {
                if (entry && clipEl.isConnected) {
                  drawAudioClipWaveform(clipEl, entry, c, tr, lanesWrap);
                }
              });
            }

            const curVol = Number.isFinite(Number(c.volume)) ? Number(c.volume) : 1;
            const isClipMuted = !!(c.muted || tr.muted);
            const dbTxt = fmtVolumeDb(curVol);
            const volCls = isClipMuted ? " is-muted" : (curVol > 1.05 ? " is-hot" : "");
            if (wPx >= 28) {
              const meta = el("div", "dr-nle-clip-audio-meta");
              const lblEl = el("span", "dr-nle-clip-lbl", `${isClipMuted ? "🔇 " : "♪ "}${c.label || "音频"}`);
              meta.appendChild(lblEl);
              if (wPx >= 96) {
                const badgeTxt = isClipMuted ? "静音" : `${Math.round(curVol * 100)}% · ${dbTxt.replace(" ", "")}`;
                meta.appendChild(el("span", `dr-nle-audio-badge is-vol${volCls}`, badgeTxt));
              }
              const spdVal = normSpeed(c.speed);
              if (wPx >= 132 && Math.abs(spdVal - 1) > 0.01) {
                meta.appendChild(el("span", "dr-nle-audio-badge is-spd", `${spdVal}x`));
              }
              clipEl.appendChild(meta);
            }

            if (!tr.locked && nle.tool !== "razor") {
              const overlay = el("div", "dr-nle-vol-overlay");
              const svgNS = "http://www.w3.org/2000/svg";
              const svg = document.createElementNS(svgNS, "svg");
              svg.setAttribute("class", "dr-nle-vol-svg");
              const hitPoly = document.createElementNS(svgNS, "polyline");
              hitPoly.setAttribute("class", "dr-nle-vol-hit-path");
              hitPoly.setAttribute("fill", "none");
              hitPoly.setAttribute("stroke", "transparent");
              hitPoly.setAttribute("stroke-width", "12");
              hitPoly.setAttribute("stroke-linejoin", "round");
              hitPoly.setAttribute("stroke-linecap", "round");
              svg.appendChild(hitPoly);
              overlay.appendChild(svg);

              const vTip = el("span", "dr-nle-vol-tip", `${dbTxt} · ${Math.round(curVol * 100)}%`);
              overlay.appendChild(vTip);

              const dur = Math.max(0.1, Number(c.durationSec) || 0.1);
              const px = Math.max(0.1, Number(nle.pxPerSec) || 48);
              const getSortedKfs = () => (Array.isArray(c.volumeKeyframes) ? c.volumeKeyframes : [])
                .filter((k) => k && Number.isFinite(Number(k.t)) && Number.isFinite(Number(k.v)))
                .sort((a, b) => Number(a.t) - Number(b.t));

              const kfDots = new Map();

              const buildPointsStr = (clipH) => {
                const kfs = getSortedKfs();
                if (!kfs.length) {
                  const yFlat = volToGainY(numOr(c.volume, 1), clipH);
                  return `0,${yFlat} ${wPx},${yFlat}`;
                }
                const pts = [];
                pts.push(`0,${volToGainY(numOr(kfs[0].v, 1), clipH)}`);
                for (const k of kfs) {
                  pts.push(`${Math.max(0, Math.min(wPx, Number(k.t) * px)).toFixed(1)},${volToGainY(numOr(k.v, 1), clipH)}`);
                }
                pts.push(`${wPx},${volToGainY(numOr(kfs[kfs.length - 1].v, 1), clipH)}`);
                return pts.join(" ");
              };

              const updateAudioBadge = (val) => {
                const vb = clipEl.querySelector(".dr-nle-audio-badge.is-vol");
                if (!vb) return;
                const nextDb = fmtVolumeDb(val);
                vb.className = `dr-nle-audio-badge is-vol${c.muted || tr.muted ? " is-muted" : (val > 1.05 ? " is-hot" : "")}`;
                vb.textContent = c.muted || tr.muted ? "静音" : `${Math.round(val * 100)}% · ${nextDb.replace(" ", "")}`;
              };

              const syncOverlayGeom = (explicitH) => {
                const clipH = Math.max(20, explicitH || clipEl.clientHeight || 46);
                svg.setAttribute("width", String(wPx));
                svg.setAttribute("height", String(clipH));
                svg.setAttribute("viewBox", `0 0 ${wPx} ${clipH}`);
                hitPoly.setAttribute("points", buildPointsStr(clipH));
                const kfs = getSortedKfs();
                for (const k of kfs) {
                  const dEl = kfDots.get(k.id);
                  if (!dEl) continue;
                  dEl.style.left = `${Math.max(0, Math.min(wPx, Number(k.t) * px))}px`;
                  dEl.style.top = `${volToGainY(numOr(k.v, 1), clipH)}px`;
                  dEl.title = `${Number(k.t).toFixed(2)}s · ${fmtVolumeDb(k.v)} (${Math.round(Number(k.v) * 100)}%) · 拖动调整，双击删除`;
                }
              };

              const setTipAt = (localX, localT, vol) => {
                const nextDb = fmtVolumeDb(vol);
                vTip.textContent = `${Number(localT).toFixed(2)}s · ${nextDb} · ${Math.round(vol * 100)}%`;
                vTip.style.left = `${Math.max(4, Math.min(Math.max(4, wPx - 125), localX + 8))}px`;
              };

              const showHoverOn = () => {
                overlay.classList.add("show-tip");
                drawAudioClipWaveform(clipEl, c.path ? nle.waveDataCache.get(c.path) : null, c, tr, lanesWrap, { activeGain: true });
              };
              const showHoverOff = () => {
                overlay.classList.remove("show-tip");
                if (!overlay.classList.contains("dragging")) {
                  drawAudioClipWaveform(clipEl, c.path ? nle.waveDataCache.get(c.path) : null, c, tr, lanesWrap, { activeGain: false });
                }
              };

              hitPoly.addEventListener("pointerenter", (ev) => {
                const cRect = clipEl.getBoundingClientRect();
                const lx = Math.max(0, Math.min(cRect.width, ev.clientX - cRect.left));
                const lt = Math.max(0, Math.min(dur, lx / px));
                setTipAt(lx, lt, C().evaluateClipVolumeAt(c, lt));
                showHoverOn();
              });
              hitPoly.addEventListener("pointermove", (ev) => {
                if (overlay.classList.contains("dragging")) return;
                const cRect = clipEl.getBoundingClientRect();
                const lx = Math.max(0, Math.min(cRect.width, ev.clientX - cRect.left));
                const lt = Math.max(0, Math.min(dur, lx / px));
                setTipAt(lx, lt, C().evaluateClipVolumeAt(c, lt));
              });
              hitPoly.addEventListener("pointerleave", showHoverOff);

              hitPoly.addEventListener("dblclick", (ev) => {
                ev.stopPropagation();
                ev.preventDefault();
                const cRect = clipEl.getBoundingClientRect();
                const lx = Math.max(0, Math.min(cRect.width, ev.clientX - cRect.left));
                const t = C().round3(Math.max(0, Math.min(dur, lx / px)));
                const v = C().round2(C().evaluateClipVolumeAt(c, t));
                const nextKfs = getSortedKfs().map((k) => ({ id: k.id, t: Number(k.t), v: Number(k.v) }));
                nextKfs.push({ id: C().uid("vkf"), t, v });
                runOp({ type: "update_clip", clipId: c.id, volumeKeyframes: nextKfs });
              });

              hitPoly.addEventListener("pointerdown", (ev) => {
                if (ev.button !== 0) return;
                ev.stopPropagation();
                ev.preventDefault();
                const cRect = clipEl.getBoundingClientRect();
                const cH = Math.max(20, clipEl.clientHeight || cRect.height);
                const startY = ev.clientY;
                const startT = Math.max(0, Math.min(dur, (ev.clientX - cRect.left) / px));
                const startVolAtPointer = normYToVol((startY - cRect.top) / cH);
                const preDragTl = C().clone(tl);
                const origKfs = getSortedKfs().map((k) => ({ id: k.id, t: Number(k.t), v: Number(k.v) }));
                const origBaseVol = numOr(c.volume, 1);
                let moved = false;

                // 判断拖动影响哪一段的关键帧
                let segIndices = [];
                if (origKfs.length === 1) {
                  segIndices = [0];
                } else if (origKfs.length >= 2) {
                  if (startT <= origKfs[0].t) segIndices = [0];
                  else if (startT >= origKfs[origKfs.length - 1].t) segIndices = [origKfs.length - 1];
                  else {
                    for (let i = 0; i < origKfs.length - 1; i++) {
                      if (startT >= origKfs[i].t && startT <= origKfs[i + 1].t) {
                        segIndices = [i, i + 1];
                        break;
                      }
                    }
                  }
                }

                const onMove = (e2) => {
                  if (!moved && Math.abs(e2.clientY - startY) < 2) return;
                  if (!moved) {
                    moved = true;
                    setSingleSelection(c.id);
                    overlay.classList.add("dragging");
                  }
                  const curPtrVol = normYToVol((e2.clientY - cRect.top) / cH);
                  if (!origKfs.length) {
                    c.volume = curPtrVol;
                    updateAudioBadge(curPtrVol);
                    setTipAt(e2.clientX - cRect.left, startT, curPtrVol);
                  } else if (origKfs.length === 1) {
                    const nv = curPtrVol;
                    c.volume = nv;
                    c.volumeKeyframes = [{ id: origKfs[0].id, t: origKfs[0].t, v: nv }];
                    updateAudioBadge(nv);
                    setTipAt(e2.clientX - cRect.left, startT, nv);
                  } else {
                    const deltaVol = curPtrVol - startVolAtPointer;
                    const nextKfs = origKfs.map((k, idx) => {
                      if (!segIndices.includes(idx)) return { id: k.id, t: k.t, v: k.v };
                      return { id: k.id, t: k.t, v: C().round2(Math.max(0, Math.min(2.0, k.v + deltaVol))) };
                    });
                    c.volumeKeyframes = nextKfs;
                    const tipVol = C().evaluateClipVolumeAt(c, startT);
                    updateAudioBadge(tipVol);
                    setTipAt(e2.clientX - cRect.left, startT, tipVol);
                  }
                  syncOverlayGeom(cH);
                  drawAudioClipWaveform(clipEl, c.path ? nle.waveDataCache.get(c.path) : null, c, tr, lanesWrap, { activeGain: true });
                  syncMonitorAt(nle.playheadSec);
                };
                const onUp = () => {
                  window.removeEventListener("pointermove", onMove);
                  window.removeEventListener("pointerup", onUp);
                  overlay.classList.remove("dragging");
                  if (!moved) {
                    c.volume = origBaseVol;
                    return;
                  }
                  nle.undoStack.push(preDragTl);
                  if (nle.undoStack.length > 50) nle.undoStack.shift();
                  nle.redoStack = [];
                  applyLocalOp({
                    type: "update_clip",
                    clipId: c.id,
                    volume: c.volume,
                    volumeKeyframes: Array.isArray(c.volumeKeyframes) ? c.volumeKeyframes : [],
                  });
                  saveProject();
                  rerender();
                };
                window.addEventListener("pointermove", onMove);
                window.addEventListener("pointerup", onUp);
              });

              const initialKfs = getSortedKfs();
              initialKfs.forEach((kf) => {
                const dot = el("div", "dr-nle-vol-kf");
                dot.dataset.kfId = kf.id;
                kfDots.set(kf.id, dot);
                dot.addEventListener("pointerenter", () => {
                  const cur = getSortedKfs().find((x) => x.id === kf.id) || kf;
                  setTipAt(Number(cur.t) * px, Number(cur.t), Number(cur.v));
                  showHoverOn();
                });
                dot.addEventListener("pointerleave", showHoverOff);
                dot.addEventListener("dblclick", (ev) => {
                  ev.stopPropagation();
                  ev.preventDefault();
                  const rem = getSortedKfs().filter((x) => x.id !== kf.id);
                  if (!rem.length) {
                    runOp({ type: "update_clip", clipId: c.id, volume: Number(kf.v), volumeKeyframes: [] });
                  } else {
                    runOp({ type: "update_clip", clipId: c.id, volumeKeyframes: rem });
                  }
                });
                dot.addEventListener("pointerdown", (ev) => {
                  if (ev.button !== 0) return;
                  ev.stopPropagation();
                  ev.preventDefault();
                  const cRect = clipEl.getBoundingClientRect();
                  const cH = Math.max(20, clipEl.clientHeight || cRect.height);
                  const startX = ev.clientX;
                  const startY = ev.clientY;
                  const preDragTl = C().clone(tl);
                  let moved = false;
                  const onMove = (e2) => {
                    if (!moved && Math.abs(e2.clientX - startX) < 2 && Math.abs(e2.clientY - startY) < 2) return;
                    if (!moved) {
                      moved = true;
                      setSingleSelection(c.id);
                      overlay.classList.add("dragging");
                      dot.classList.add("dragging");
                    }
                    const nextT = C().round3(Math.max(0, Math.min(dur, (e2.clientX - cRect.left) / px)));
                    const nextV = normYToVol((e2.clientY - cRect.top) / cH);
                    const nextList = getSortedKfs().map((x) => (x.id === kf.id ? { id: x.id, t: nextT, v: nextV } : { id: x.id, t: Number(x.t), v: Number(x.v) }));
                    nextList.sort((a, b) => a.t - b.t);
                    c.volumeKeyframes = nextList;
                    if (nextList.length === 1) c.volume = nextV;
                    kf.t = nextT;
                    kf.v = nextV;
                    syncOverlayGeom(cH);
                    setTipAt(nextT * px, nextT, nextV);
                    updateAudioBadge(nextV);
                    drawAudioClipWaveform(clipEl, c.path ? nle.waveDataCache.get(c.path) : null, c, tr, lanesWrap, { activeGain: true });
                    syncMonitorAt(nle.playheadSec);
                  };
                  const onUp = () => {
                    window.removeEventListener("pointermove", onMove);
                    window.removeEventListener("pointerup", onUp);
                    overlay.classList.remove("dragging");
                    dot.classList.remove("dragging");
                    if (!moved) return;
                    nle.undoStack.push(preDragTl);
                    if (nle.undoStack.length > 50) nle.undoStack.shift();
                    nle.redoStack = [];
                    applyLocalOp({
                      type: "update_clip",
                      clipId: c.id,
                      volume: c.volume,
                      volumeKeyframes: Array.isArray(c.volumeKeyframes) ? c.volumeKeyframes : [],
                    });
                    saveProject();
                    rerender();
                  };
                  window.addEventListener("pointermove", onMove);
                  window.addEventListener("pointerup", onUp);
                });
                overlay.appendChild(dot);
              });

              syncOverlayGeom(Math.max(20, getTrackHeightPx(tr) - 6));
              clipEl.__syncVolOverlay = syncOverlayGeom;
              clipEl.appendChild(overlay);
              requestAnimationFrame(() => {
                if (overlay.isConnected) syncOverlayGeom();
              });
            }
          } else {
            if ((c.kind === "video" || c.kind === "image") && c.path && (isImgPath(c.path) || isVidPath(c.path))) {
              const strip = el("div", "dr-nle-clip-video-strip");
              const trH = getTrackHeightPx(tr);
              const tileW = Math.max(28, Math.round(trH * 16 / 9));
              const maxTiles = Math.max(1, Math.min(12, Math.ceil(wPx / tileW)));
              for (let ti = 0; ti < maxTiles; ti++) {
                const ct = el("span", "dr-nle-clip-thumb");
                ct.style.width = maxTiles === 1 ? "100%" : `${tileW}px`;
                ct.dataset.imgName = c.label || String(c.path).split(/[\\/]/).pop();
                ct.appendChild(makeThumbImg(c.path, { edge: Math.max(160, trH * 2), container: ct, fallbackText: "" }));
                strip.appendChild(ct);
              }
              clipEl.appendChild(strip);
              if (wPx >= 26) {
                const vMeta = el("div", "dr-nle-clip-video-meta");
                vMeta.appendChild(el("span", "dr-nle-clip-lbl", c.label || c.text || "片段"));
                const upF = Number(c.upscaleFactor) > 1 ? Number(c.upscaleFactor) : 0;
                const fpsV = Number(c.fps) > 0 ? Math.round(Number(c.fps)) : 0;
                const showMuteTag = c.kind === "video" && !!(c.muted || tr.muted);
                if (upF > 1 || fpsV > 0 || showMuteTag) {
                  const tags = el("span", "dr-nle-clip-tags");
                  if (showMuteTag) tags.appendChild(el("span", "dr-nle-clip-tag is-muted", c.audioDetached ? "🔇 已分离" : "🔇 静音"));
                  if (upF > 1) tags.appendChild(el("span", "dr-nle-clip-tag is-upscale", `超分 ${upF}x`));
                  if (fpsV > 0) tags.appendChild(el("span", `dr-nle-clip-tag is-fps${Number(c.interpMultiplier) > 1 ? " is-interp" : ""}`, `${fpsV}fps`));
                  vMeta.appendChild(tags);
                }
                clipEl.appendChild(vMeta);
              }
            } else if (wPx >= 20) {
              const txt = c.kind === "text" ? `${c.showInPreview === false ? "[隐] " : ""}${String(c.text || c.label || "（空注释）").trim()}` : (c.label || c.text || "片段");
              clipEl.appendChild(el("span", "dr-nle-clip-lbl", txt));
            }
          }

          if (nle.tool === "razor") {
            clipEl.addEventListener("pointermove", (ev) => {
              const rect = inner.getBoundingClientRect();
              razorGhost.style.display = "block";
              razorGhost.style.left = `${ev.clientX - rect.left}px`;
            });
            clipEl.addEventListener("pointerleave", () => { razorGhost.style.display = "none"; });
            clipEl.addEventListener("click", (ev) => {
              if (tr.locked) return;
              ev.stopPropagation();
              const rect = inner.getBoundingClientRect();
              const at = (ev.clientX - rect.left) / px;
              runOp({ type: "split_clip", clipId: c.id, atSec: at });
            });
          } else {
            const hl = el("div", "dr-nle-clip-h l");
            const hr = el("div", "dr-nle-clip-h r");
            const attachTrim = (handle, side) => {
              handle.addEventListener("pointerdown", (ev) => {
                if (ev.button !== 0) return;
                if (tr.locked) return;
                ev.stopPropagation();
                setSingleSelection(c.id, { keepSubShot: true });
                pushUndo(tl);
                const startX = ev.clientX;
                const origSec = side === "left" ? c.timelineStartSec : c.timelineStartSec + c.durationSec;
                const bounds = C().getNonOverlapBounds(tl, c.trackId, c.timelineStartSec, c.timelineStartSec + c.durationSec, c.id);
                const onMove = (e2) => {
                  let target = origSec + (e2.clientX - startX) / px;
                  if (nle.snap) {
                    const sn = C().computeSnapTime(tl, target, px, c.id, nle.playheadSec, 8);
                    target = sn.timeSec;
                    if (sn.snapped) { snapGuide.style.display = "block"; snapGuide.style.left = `${sn.guideSec * px}px`; }
                    else snapGuide.style.display = "none";
                  }
                  if (side === "left") target = Math.max(bounds.minStart, target);
                  else {
                    if (Number.isFinite(bounds.maxEnd)) target = Math.min(bounds.maxEnd, target);
                    const curClip = tl.clips.find((x) => x && x.id === c.id) || c;
                    const maxMediaDur = C().maxMediaDurationSec ? C().maxMediaDurationSec(curClip) : Infinity;
                    if (Number.isFinite(maxMediaDur)) target = Math.min(curClip.timelineStartSec + maxMediaDur, target);
                  }
                  const tRes = applyLocalOp({ type: "trim_clip", clipId: c.id, side, toSec: target });
                  const updated = (tRes && tRes.clip) || c;
                  clipEl.style.left = `${updated.timelineStartSec * px}px`;
                  clipEl.style.width = `${Math.max(6, updated.durationSec * px)}px`;
                  if (updated.kind === "audio") {
                    const lyrSpan = inner.querySelector(`.dr-nle-lyrics-span[data-lyrics-clip-id="${updated.id}"]`);
                    if (lyrSpan) {
                      const vInf = resolveClipVocalInfo(updated, project, chapter);
                      paintLyricsSpanCues(lyrSpan, updated, vInf.cues, px, nle.playheadSec);
                    }
                  }
                };
                const onUp = () => {
                  snapGuide.style.display = "none";
                  window.removeEventListener("pointermove", onMove);
                  window.removeEventListener("pointerup", onUp);
                  const latestClip = tl.clips.find((x) => x && x.id === c.id) || c;
                  if (side === "right" && isSb) {
                    const sh = findShotForClip(chapter, latestClip);
                    if (sh) {
                      const subList = ensureShotSubShots(sh);
                      const spd = normSpeed(latestClip.speed);
                      const otherSum = subList.slice(0, -1).reduce((acc, s) => acc + Math.max(0.2, Number(s.durationSec) || 0.2), 0);
                      const wantTotal = Math.max(otherSum + 0.2, latestClip.durationSec * spd);
                      subList[subList.length - 1].durationSec = C().round2(wantTotal - otherSum);
                      const realTotal = recalcShotDurationFromSubShots(sh);
                      latestClip.durationSec = C().round3(realTotal / spd);
                      latestClip.sourceOutSec = C().round3((Number(latestClip.sourceInSec) || 0) + realTotal);
                    }
                  }
                  saveProject();
                  rerender();
                };
                window.addEventListener("pointermove", onMove);
                window.addEventListener("pointerup", onUp);
              });
            };
            attachTrim(hl, "left");
            attachTrim(hr, "right");
            clipEl.append(hl, hr);

            clipEl.addEventListener("pointerdown", (ev) => {
              if (ev.button !== 0) return;
              if (tr.locked || ev.target === hl || ev.target === hr) return;
              if (ev.target && ev.target.classList && ev.target.classList.contains("dr-nle-subshot-div")) return;
              if (ev.target && ev.target.closest && ev.target.closest(".dr-nle-vol-hit, .dr-nle-vol-hit-path, .dr-nle-vol-kf")) return;
              ev.stopPropagation();

              const multiKey = ev.ctrlKey || ev.metaKey || ev.shiftKey;
              if (multiKey) {
                toggleSelection(c.id);
                rerender();
                return;
              }

              // 若点在未选中片段上则切为单选；若点在已群选片段上则保留群选以便整体拖动
              if (!nle.selectedClipIds.has(c.id)) {
                setSingleSelection(c.id);
              } else {
                nle.selectedClipId = c.id;
                nle.selectedGap = null;
              }
              const lockedTrackIds = new Set((tl.tracks || []).filter((t) => t && t.locked).map((t) => t.id));
              const rawIds = getSelectedIds(tl);
              const movingClips = tl.clips.filter((x) => x && rawIds.has(x.id) && !lockedTrackIds.has(x.trackId));
              if (!movingClips.length) return;
              const groupIds = new Set(movingClips.map((m) => m.id));
              const origMap = new Map(movingClips.map((m) => [m.id, { start: m.timelineStartSec, trackId: m.trackId }]));
              const sameTrackGroup = movingClips.every((m) => m.trackId === tr.id);

              // 计算整组相对于所有未选中片段的允许偏移区间 [minDelta, maxDelta]
              let minDelta = -Infinity;
              let maxDelta = Infinity;
              for (const m of movingClips) {
                const st = Math.max(0, Number(m.timelineStartSec) || 0);
                const ed = st + Math.max(0.05, Number(m.durationSec) || 0);
                if (-st > minDelta) minDelta = -st;
                const b = C().getNonOverlapBounds(tl, m.trackId, st, ed, groupIds);
                if (b.minStart - st > minDelta) minDelta = b.minStart - st;
                if (Number.isFinite(b.maxEnd) && b.maxEnd - ed < maxDelta) maxDelta = b.maxEnd - ed;
              }

              const startX = ev.clientX;
              const startY = ev.clientY;
              let hoverTrackId = tr.id;
              let edgeCreateKind = "";
              let lastDelta = 0;
              let moved = false;

              const clearDragOver = () => {
                inner.querySelectorAll(".dr-nle-lane.drag-over").forEach((ln) => ln.classList.remove("drag-over"));
                topEdge.classList.remove("active");
                botEdge.classList.remove("active");
              };

              const onMove = (e2) => {
                const dx = e2.clientX - startX;
                const dy = e2.clientY - startY;
                if ((Math.abs(dx) > 3 || Math.abs(dy) > 3) && !moved) {
                  moved = true;
                  pushUndo(tl);
                  inner.classList.add("is-dragging");
                }
                if (!moved) return;

                let rawDelta = dx / px;
                if (nle.snap) {
                  const leadOrig = origMap.get(c.id).start;
                  const snStart = C().computeSnapTime(tl, Math.max(0, leadOrig + rawDelta), px, groupIds, nle.playheadSec, 8);
                  const snEnd = C().computeSnapTime(tl, Math.max(0, leadOrig + c.durationSec + rawDelta), px, groupIds, nle.playheadSec, 8);
                  if (snStart.snapped) {
                    rawDelta = snStart.timeSec - leadOrig;
                    snapGuide.style.display = "block"; snapGuide.style.left = `${snStart.guideSec * px}px`;
                  } else if (snEnd.snapped) {
                    rawDelta = snEnd.timeSec - c.durationSec - leadOrig;
                    snapGuide.style.display = "block"; snapGuide.style.left = `${snEnd.guideSec * px}px`;
                  } else {
                    snapGuide.style.display = "none";
                  }
                }

                // 跨轨检测（同轨组支持）与上下边界建轨检测
                clearDragOver();
                hoverTrackId = tr.id;
                edgeCreateKind = "";
                const vidLanes = Array.from(inner.querySelectorAll('.dr-nle-lane[data-track-kind="video"]'));
                const audLanes = Array.from(inner.querySelectorAll('.dr-nle-lane[data-track-kind="audio"]'));
                const allLanes = Array.from(inner.querySelectorAll(".dr-nle-lane[data-track-id]"));
                const firstVidLane = vidLanes[0] || allLanes[0];
                const lastAudLane = audLanes[audLanes.length - 1] || allLanes[allLanes.length - 1];
                if (sameTrackGroup && tr.kind === "video" && firstVidLane && e2.clientY < firstVidLane.getBoundingClientRect().top + 6) {
                  edgeCreateKind = "video";
                  topEdge.classList.add("active");
                } else if (sameTrackGroup && tr.kind === "audio" && lastAudLane && e2.clientY > lastAudLane.getBoundingClientRect().bottom - 6) {
                  edgeCreateKind = "audio";
                  botEdge.classList.add("active");
                } else if (sameTrackGroup) {
                  for (const ln of allLanes) {
                    const rect = ln.getBoundingClientRect();
                    if (e2.clientY >= rect.top && e2.clientY <= rect.bottom) {
                      const candTr = tl.tracks.find((t) => t.id === ln.dataset.trackId);
                      if (candTr && !candTr.locked && candTr.kind === tr.kind) {
                        hoverTrackId = candTr.id;
                        if (candTr.id !== tr.id) ln.classList.add("drag-over");
                      }
                      break;
                    }
                  }
                }

                // 若悬停在同轨（未换轨未建轨），严格钳制 [minDelta, maxDelta] 防重叠
                if (!edgeCreateKind && hoverTrackId === tr.id && minDelta <= maxDelta) {
                  lastDelta = Math.max(minDelta, Math.min(maxDelta, rawDelta));
                } else {
                  const minNeg = Math.max(...movingClips.map((m) => -origMap.get(m.id).start));
                  lastDelta = Math.max(minNeg, rawDelta);
                }
                movingClips.forEach((m) => {
                  const nextSt = Math.max(0, origMap.get(m.id).start + lastDelta);
                  const node = inner.querySelector(`.dr-nle-clip[data-clip-id="${m.id}"]`);
                  if (node) node.style.left = `${nextSt * px}px`;
                  const lyrSpan = inner.querySelector(`.dr-nle-lyrics-span[data-lyrics-clip-id="${m.id}"]`);
                  if (lyrSpan) lyrSpan.style.left = `${nextSt * px}px`;
                });
              };

              const onUp = () => {
                snapGuide.style.display = "none";
                clearDragOver();
                inner.classList.remove("is-dragging");
                window.removeEventListener("pointermove", onMove);
                window.removeEventListener("pointerup", onUp);
                if (moved) {
                  if (edgeCreateKind) {
                    const addTrRes = applyLocalOp({
                      type: "add_track",
                      kind: edgeCreateKind,
                      position: edgeCreateKind === "video" ? "top" : "bottom",
                    });
                    if (addTrRes && addTrRes.ok && addTrRes.track) {
                      applyLocalOp({
                        type: "move_clips",
                        clipIds: Array.from(groupIds),
                        deltaSec: lastDelta,
                        targetTrackId: addTrRes.track.id,
                      });
                      notify(`已新建轨道「${addTrRes.track.name}」`, "ok");
                    }
                  } else if (groupIds.size === 1 && hoverTrackId !== tr.id) {
                    applyLocalOp({
                      type: "move_clip",
                      clipId: c.id,
                      timelineStartSec: Math.max(0, origMap.get(c.id).start + lastDelta),
                      trackId: hoverTrackId,
                    });
                  } else {
                    applyLocalOp({
                      type: "move_clips",
                      clipIds: Array.from(groupIds),
                      deltaSec: lastDelta,
                      targetTrackId: sameTrackGroup && hoverTrackId !== tr.id ? hoverTrackId : undefined,
                    });
                  }
                  saveProject();
                  rerender();
                } else if (!isSb) {
                  rerender();
                }
              };
              window.addEventListener("pointermove", onMove);
              window.addEventListener("pointerup", onUp);
            });
          }
          clipEl.addEventListener("contextmenu", (ev) => {
            if (!ST() || typeof ST().openContextMenu !== "function") return;
            if (!nle.selectedClipIds.has(c.id)) setSingleSelection(c.id);
            const rect = inner.getBoundingClientRect();
            const clickSec = Math.max(0, (ev.clientX - rect.left) / px);
            const canSplitHere = !tr.locked && clickSec >= c.timelineStartSec + 0.15 && clickSec <= c.timelineStartSec + c.durationSec - 0.15;
            const isAv = c.kind === "video" || c.kind === "audio";
            const selCnt = getSelectedIds(tl).size;
            ST().openContextMenu(ev, [
              { header: selCnt > 1 ? `已选 ${selCnt} 个片段` : (c.kind === "text" ? String(c.text || c.label || "注释").trim().slice(0, 28) : (c.label || c.text || "片段")) },
              selCnt === 1 && c.kind !== "text" ? {
                label: "重命名",
                onClick: () => ST().openRenameModal({
                  openModal: ctx.openModal,
                  closeModal: ctx.closeModal,
                  title: "重命名时间轴片段",
                  label: "输入新的片段名称：",
                  value: c.label || c.text || "",
                  onConfirm: (next) => runOp({ type: "update_clip", clipId: c.id, label: next }),
                }),
              } : null,
              selCnt === 1 && c.kind === "text" ? {
                label: "编辑注释内容",
                onClick: () => {
                  setSingleSelection(c.id);
                  rerender();
                  requestAnimationFrame(() => {
                    const elTa = document.getElementById("drNleNoteText");
                    if (elTa) { elTa.focus(); elTa.select(); }
                  });
                },
              } : null,
              selCnt === 1 ? {
                label: `在此处分割 (${clickSec.toFixed(1)}s)`,
                disabled: !canSplitHere,
                onClick: () => runOp({ type: "split_clip", clipId: c.id, atSec: C().round3(clickSec) }),
              } : null,
              selCnt === 1 ? {
                label: "复制片段",
                shortcut: "Ctrl+D",
                onClick: () => duplicateSelected(),
              } : null,
              c.kind === "text" && selCnt === 1 ? {
                label: c.showInPreview === false ? "在预览左上角显示" : "在预览中隐藏",
                onClick: () => runOp({ type: "update_clip", clipId: c.id, showInPreview: c.showInPreview === false }),
              } : null,
              isAv && selCnt === 1 ? {
                label: c.muted ? "取消静音" : "静音",
                onClick: () => runOp({ type: "update_clip", clipId: c.id, muted: !c.muted }),
              } : null,
              selCnt === 1 && c.kind === "video" && c.path && isVidPath(c.path) ? {
                label: Number(c.upscaleFactor) > 1 ? `✨ 继续超分（当前 ${c.upscaleFactor}x）…` : "✨ 视频超分…",
                onClick: () => openClipPostProcessModal(ctx, "upscale", [c.id]),
              } : null,
              selCnt === 1 && c.kind === "video" && c.path && isVidPath(c.path) ? {
                label: Number(c.fps) > 0 ? `🎞 视频补帧（当前 ${Math.round(c.fps)}fps）…` : "🎞 视频补帧…",
                onClick: () => openClipPostProcessModal(ctx, "interp", [c.id]),
              } : null,
              selCnt === 1 && c.originalPath && c.originalPath !== c.path ? {
                label: "↩ 还原原片",
                onClick: () => restoreClipOriginal(ctx, c),
              } : null,
              (() => {
                const detTargets = tl.clips.filter((x) => x && getSelectedIds(tl).has(x.id) && x.kind === "video" && x.path && isVidPath(x.path));
                if (!detTargets.length) return null;
                return {
                  label: detTargets.length > 1 ? `分离音频 (${detTargets.length} 个，原视频自动静音)` : "分离音频（原视频自动静音）",
                  onClick: () => { void detachAudioForClips(ctx, detTargets); },
                };
              })(),
              (c.path && typeof window.openFilePeek === "function") ? {
                label: "预览源文件",
                onClick: () => window.openFilePeek(c.path),
              } : null,
              c.path ? {
                label: "在资源管理器中显示",
                onClick: () => ST().revealFileInExplorer(c.path, notify),
              } : null,
              { sep: true },
              {
                label: selCnt > 1 ? `删除选中 (${selCnt})` : "删除片段",
                shortcut: "Del",
                danger: true,
                onClick: () => deleteSelected(false),
              },
              {
                label: selCnt > 1 ? `波纹删除选中 (${selCnt})` : "波纹删除",
                shortcut: "Shift+Del",
                danger: true,
                onClick: () => deleteSelected(true),
              },
            ], { anchorEl: clipEl });
          });
          lane.appendChild(clipEl);
        });
        attachTrackResizeHandle(lane, tr);
        inner.appendChild(lane);
      };

      // 渲染顺序：顶端「注释」细轨 → 上边界新建视频轨 → 视频轨组 → (Vocal歌词条 + 音频轨组) → 下边界新建音频轨
      textTracks.forEach(renderTrackLane);
      inner.appendChild(topEdge);
      videoTracks.forEach(renderTrackLane);
      audioTracks.forEach((tr) => {
        if (hasVocalClipsOnTrack(tr, tl, project, chapter) && tr.showLyrics !== false) {
          renderLyricsLane(tr);
        }
        renderTrackLane(tr);
      });
      inner.appendChild(botEdge);
      inner.append(dropGhost, snapGuide, razorGhost, marquee, ph);
      scheduleWaveRepaint();
    }

    nle.zoomRefs = { tlBody, lanesWrap, inner, heads, zInp, zLbl, refreshTimelineInner };
    refreshTimelineInner();

    // 兼容旧工程：异步探测已入轨音视频真实原长，自动修正 sourceDurationSec 并钳制超出原长的片段
    const clipMediaPaths = (tl.clips || [])
      .filter((c) => c && c.path && C().hasBoundedSourceMedia && C().hasBoundedSourceMedia(c))
      .map((c) => c.path);
    probeMediaDurationsBatch(clipMediaPaths, () => {
      if (!ctx.isActive || !ctx.isActive() || !inner.isConnected) return;
      let changed = false;
      for (const c of (chapter.timeline && chapter.timeline.clips) || []) {
        if (!c || !c.path || !C().hasBoundedSourceMedia || !C().hasBoundedSourceMedia(c)) continue;
        const realDur = getKnownMediaDuration(c.path, null);
        if (!(realDur > 0)) continue;
        const prevSrcDur = Number(c.sourceDurationSec) || 0;
        const prevOut = Number(c.sourceOutSec) || 0;
        if (Math.abs(prevSrcDur - realDur) > 0.05 || prevOut > realDur + 0.05) {
          const r = applyLocalOp({ type: "update_clip", clipId: c.id, sourceDurationSec: realDur });
          if (r && r.ok) changed = true;
        }
      }
      if (changed) {
        saveProject();
        if (!nle.draggingBinItem) {
          refreshTimelineInner();
          syncMonitorAt(nle.playheadSec);
        }
      }
    });

    requestAnimationFrame(() => {
      if (lanesWrap.clientWidth > 120) {
        nle.lastViewportW = lanesWrap.clientWidth;
        const freshTotal = Math.max(10, C().timelineDurationSec(tl) + 6);
        const freshInnerW = Math.max(lanesWrap.clientWidth, Math.ceil(freshTotal * nle.pxPerSec) + 80);
        inner.style.width = `${freshInnerW}px`;
      }
      heads.scrollTop = lanesWrap.scrollTop;
      scheduleWaveRepaint();
    });

    syncMonitorAt(nle.playheadSec);
  }

  function openDavinciImportModal(ctx) {
    const { project, chapter, notify, openModal, closeModal, saveProjectNow } = ctx;
    if (!project || !chapter) return;
    const tl = ensureTimeline(chapter, project);
    const workDir = String(ctx.projectDir || "").trim();
    const defaultName = `${project.name || "MTNode"}_${chapter.title || "Chapter"}`
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
      .replace(/\s+/g, "_")
      .slice(0, 64) || "MTNode_DaVinci";

    let projectName = defaultName;
    let includeAllTakes = true;
    let copyStems = false;
    let busy = false;

    const body = el("div", "dr-col");
    body.style.gap = "10px";
    body.appendChild(el(
      "div",
      "dr-mu",
      "将在当前作品的项目文件夹内创建独立达芬奇目录（davinci/<项目名>/），导出多轨 timeline.fcpxml、timeline.otio、subtitles.srt、manifest.json 与自动建项脚本 import_to_resolve.py，再由 Agent 在 DaVinci Resolve 中创建新项目并导入全部相关内容。",
    ));

    const vCnt = (tl.clips || []).filter((c) => c && c.kind === "video").length;
    const aCnt = (tl.clips || []).filter((c) => c && c.kind === "audio").length;
    const iCnt = (tl.clips || []).filter((c) => c && c.kind === "image").length;
    const nCnt = (tl.clips || []).filter((c) => c && c.kind === "text").length;
    const dur = C().round3(C().timelineDurationSec(tl));
    const fps = Number(tl.fps) || (project.look && Number(project.look.fps)) || 24;
    const ar = tl.aspectRatio || (project.look && project.look.aspectRatio) || "16:9";

    const sumRow = el("div", "dr-row");
    sumRow.style.flexWrap = "wrap";
    sumRow.append(
      el("span", "dr-chip run dr-mono", `${ar} · ${fps}fps · ${dur.toFixed(1)}s`),
      el("span", "dr-chip", `${(tl.tracks || []).length} 轨道`),
      el("span", "dr-chip", `视频 ${vCnt}`),
      el("span", "dr-chip", `音频 ${aCnt}`),
      iCnt ? el("span", "dr-chip", `图片 ${iCnt}`) : el("span", "dr-mu", ""),
      el("span", "dr-chip", `注释标记 ${nCnt}`),
    );
    body.appendChild(sumRow);

    const form = el("div", "dr-kv");
    form.style.alignItems = "center";
    form.appendChild(el("span", "dr-mu", "达芬奇项目名"));
    const nameInp = document.createElement("input");
    nameInp.type = "text";
    nameInp.className = "dr-input sm";
    nameInp.value = projectName;
    nameInp.placeholder = "例如：我的短片_EP01";
    form.appendChild(nameInp);

    form.appendChild(el("span", "dr-mu", "目标目录"));
    const dirLbl = el("span", "dr-mu dr-mono");
    dirLbl.style.cssText = "font-size:11px;word-break:break-all;";
    form.appendChild(dirLbl);
    body.appendChild(form);

    const takeLbl = el("label", "dr-row");
    const takeCb = document.createElement("input");
    takeCb.type = "checkbox";
    takeCb.checked = includeAllTakes;
    takeLbl.append(takeCb, el("span", "", "同时导入所有镜头历史 Take 与原片（归类至 04_Original_Takes 分箱）"));
    body.appendChild(takeLbl);

    const stemLbl = el("label", "dr-row");
    const stemCb = document.createElement("input");
    stemCb.type = "checkbox";
    stemCb.checked = copyStems;
    stemLbl.append(stemCb, el("span", "", "额外复制一份媒体文件到 stems/ 目录（便携离线包，占用额外磁盘空间）"));
    body.appendChild(stemLbl);

    body.appendChild(el("div", "dr-lbl", "即将发送给 Agent 的 MCP 指令预览"));
    const promptTa = document.createElement("textarea");
    promptTa.className = "dr-textarea sm dr-mono";
    promptTa.readOnly = true;
    promptTa.rows = 10;
    body.appendChild(promptTa);

    const outMsg = el("div", "dr-mu dr-mono");
    outMsg.style.fontSize = "11px";
    body.appendChild(outMsg);

    const safeNameOf = (v) => String(v || defaultName).trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/\s+/g, "_").slice(0, 64) || "MTNode_DaVinci";
    const refreshPreview = () => {
      projectName = safeNameOf(nameInp.value);
      const estDir = workDir ? `${workDir.replace(/[\\/]+$/, "")}/davinci/${projectName}` : `<作品项目目录>/davinci/${projectName}`;
      dirLbl.textContent = estDir;
      promptTa.value = C().buildDavinciResolveMcpPrompt({
        work: project,
        chapter,
        workDir,
        projectName,
        davinciDir: estDir,
        includeAllTakes,
      });
    };
    nameInp.oninput = refreshPreview;
    takeCb.onchange = () => { includeAllTakes = takeCb.checked; refreshPreview(); };
    stemCb.onchange = () => { copyStems = stemCb.checked; refreshPreview(); };
    refreshPreview();

    const ensureBundleExported = async () => {
      if (busy) return null;
      busy = true;
      outMsg.textContent = "正在保存作品并导出 DaVinci Resolve 导入包…";
      try {
        if (typeof saveProjectNow === "function") await saveProjectNow();
        const r = await api().directorAgentOp({
          action: "export_davinci_bundle",
          params: {
            workId: project.id,
            chapterId: chapter.id,
            options: {
              projectName: safeNameOf(nameInp.value),
              includeAllTakes,
              copyStems,
            },
          },
        });
        if (!r || !r.ok) {
          const err = (r && r.error) || "导出达芬奇导入包失败";
          outMsg.textContent = `失败：${err}`;
          notify(err, "err");
          return null;
        }
        outMsg.textContent = `已写入：${r.davinciDir}（${(r.written || []).length} 个工程文件）`;
        return r;
      } catch (e) {
        const err = String((e && e.message) || e || "导出异常");
        outMsg.textContent = `失败：${err}`;
        notify(err, "err");
        return null;
      } finally {
        busy = false;
      }
    };

    const buildMsgWithBundle = (res) => C().buildDavinciResolveMcpPrompt({
      work: project,
      chapter,
      workDir: (res && res.workDir) || workDir,
      projectName: (res && res.projectName) || safeNameOf(nameInp.value),
      davinciDir: res && res.davinciDir,
      includeAllTakes,
      bundleResult: res,
    });

    openModal("导入到 DaVinci Resolve（MCP）", body, [
      { label: "关闭", onClick: closeModal },
      {
        label: "复制到 Agent (MCP)",
        className: "cyan",
        onClick: async () => {
          const res = await ensureBundleExported();
          if (!res) return;
          const msg = buildMsgWithBundle(res);
          closeModal();
          if (ST() && typeof ST().showMcpPromptPopover === "function") {
            ST().showMcpPromptPopover({ title: "导入 DaVinci Resolve · MCP 指令", text: msg, notify });
          } else if (typeof appClipboardWrite === "function") {
            appClipboardWrite(msg);
            notify("已导出工程包并复制 DaVinci Resolve MCP 指令", "ok");
          }
        },
      },
      {
        label: "发给本地 Agent 执行",
        primary: true,
        onClick: async () => {
          const res = await ensureBundleExported();
          if (!res) return;
          const msg = buildMsgWithBundle(res);
          closeModal();
          if (typeof ctx.sendTextToLocalAgent === "function") {
            ctx.sendTextToLocalAgent(msg, "导入 DaVinci Resolve", `已导出至 ${res.davinciDir} 并派发本地 Agent`);
          } else if (ST() && typeof ST().showMcpPromptPopover === "function") {
            ST().showMcpPromptPopover({ title: "导入 DaVinci Resolve · MCP 指令", text: msg, badge: "未检测到活跃本地会话 · 已自动复制", notify });
          }
        },
      },
    ], { wide: true, width: "680px" });
  }

  function openExportModal(ctx, kind) {
    const { project, chapter, notify, openModal, closeModal } = ctx;
    ensureTimeline(chapter, project);
    const body = el("div", "dr-col");
    if (kind === "mp4") {
      body.appendChild(el("div", "dr-mu", "使用本机 FFmpeg 将当前时间轴多轨画面、对白、音效、配乐渲染为 MP4 成片。"));
      const kv = el("div", "dr-kv");
      kv.style.marginTop = "8px";
      kv.appendChild(el("span", "", "分辨率"));
      const resSel = el("select", "dr-select");
      ["480p", "720p", "1080p"].forEach((r) => {
        const o = el("option", "", r);
        o.value = r;
        if ((project.look.resolution || "720p") === r) o.selected = true;
        resSel.appendChild(o);
      });
      kv.appendChild(resSel);
      body.appendChild(kv);
      const outMsg = el("div", "dr-mu dr-mono");
      outMsg.style.marginTop = "8px";
      body.appendChild(outMsg);

      openModal("导出成片 MP4", body, [
        { label: "关闭", onClick: closeModal },
        {
          label: "开始渲染 MP4",
          primary: true,
          onClick: async () => {
            outMsg.textContent = "正在渲染中，请稍候…";
            const r = await api().directorAgentOp({
              action: "render_final",
              params: { workId: project.id, chapterId: chapter.id, options: { resolution: resSel.value } },
            });
            if (!r || !r.ok) {
              outMsg.textContent = "失败：" + ((r && r.error) || "未知错误");
              notify((r && r.error) || "渲染失败", "err");
              return;
            }
            outMsg.textContent = `完成：${r.path}`;
            notify("成片渲染完成：" + r.path, "ok");
          },
        },
      ]);
    } else {
      body.appendChild(el("div", "dr-mu", "导出标准非编工程包，供剪映 / Premiere / DaVinci / FCP 继续精修："));
      const fmts = { jianying: true, fcpxml: true, otio: true, edl: true, srt: true };
      const copyStems = { on: false };
      [["jianying", "剪映草稿 (draft_content.json)"], ["fcpxml", "Final Cut Pro / 达芬奇 (FCPXML)"], ["otio", "OpenTimelineIO (.otio)"], ["edl", "CMX3600 EDL (.edl)"], ["srt", "字幕 (.srt)"]].forEach(([k, lbl]) => {
        const l = el("label", "dr-row");
        const c = document.createElement("input"); c.type = "checkbox"; c.checked = true;
        c.onchange = () => { fmts[k] = c.checked; };
        l.append(c, el("span", "", lbl));
        body.appendChild(l);
      });
      const stL = el("label", "dr-row");
      const stC = document.createElement("input"); stC.type = "checkbox"; stC.checked = false;
      stC.onchange = () => { copyStems.on = stC.checked; };
      stL.append(stC, el("span", "", "同时复制媒体文件到 stems/ 目录"));
      body.appendChild(stL);
      const outMsg = el("div", "dr-mu dr-mono");
      body.appendChild(outMsg);

      openModal("导出 NLE 工程包", body, [
        { label: "关闭", onClick: closeModal },
        {
          label: "导入到 DaVinci Resolve (MCP)…",
          className: "cyan",
          onClick: () => {
            closeModal();
            openDavinciImportModal(ctx);
          },
        },
        {
          label: "选择目录并导出",
          primary: true,
          onClick: async () => {
            const pick = await api().directorPickDir({ title: "选择 NLE 导出目录" });
            if (!pick || pick.canceled || !pick.path) return;
            const r = await api().directorAgentOp({
              action: "export_nle",
              params: { workId: project.id, chapterId: chapter.id, options: { exportDir: pick.path, formats: fmts, copyStems: copyStems.on } },
            });
            if (!r || !r.ok) { notify((r && r.error) || "导出失败", "err"); return; }
            outMsg.textContent = `已导出 ${(r.written || []).length} 个工程文件至 ${r.exportDir}`;
            notify("NLE 工程包导出完成", "ok");
          },
        },
      ]);
    }
  }

  window.MTDirectorNLE = {
    renderNleView,
    stopPlayback,
    zoomToFitAll,
    isDragging: () => !!nle.draggingBinItem,
    isFullscreen: () => !!nle.fullscreen,
    exitFullscreen: () => setNleFullscreen(false),
  };
})();
