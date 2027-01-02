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
  const LS_HEADS_W = "mtnode_dr_nle_heads_w";
  const LS_SHOW_MARKERS = "mtnode_dr_nle_show_markers";

  function readStoredBool(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      if (v === "0" || v === "false") return false;
      if (v === "1" || v === "true") return true;
    } catch (_) {}
    return fallback;
  }

  const DEFAULT_TOP_RATIO = 0.46;
  const DEFAULT_BIN_W = 308;
  const DEFAULT_INSP_W = 280;
  const DEFAULT_HEADS_W = 168;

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
    beatSnap: true,
    beatSubdiv: 1, // 1 | 2 (half-beat)
    audioSyncLock: true,
    rulerMode: "time", // time | bars
    waveColorMode: "rgb3", // rgb3 | mono
    waveBandFocus: "all", // all | low | mid | high
    waveShowEnergyLine: true,
    markerKindFilter: "all",
    showMarkers: readStoredBool(LS_SHOW_MARKERS, true),
    selectedSectionId: "",
    selectedMarkerKey: "",
    selectedInstCue: null,
    selectedLyricCue: null,
    selectedPrevizItem: null,
    live3dCanvas: null,
    live3dPlayer: null,
    playStopAtSec: null,
    showPreviewLyrics: true,
    showPreviewNotes: true,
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
    bgTimerId: 0,
    playAnchorSec: 0,
    playAnchorPerfMs: 0,
    lastClockTickMs: 0,
    lastTs: 0,
    selectedClipId: "",
    selectedClipIds: new Set(),
    selectedSubShotId: "",
    selectedGap: null, // { trackId, startSec, endSec, durationSec }
    binTab: "shots", // shots | assets | audio | export
    binAssetCat: "all", // all | character | scene | prop | video
    binQuery: "",
    expandedBinKey: "",
    aspectOverride: "",
    undoStack: [],
    redoStack: [],
    snapGuideSec: null,
    razorHoverSec: null,
    activeVideoPath: "",
    videoSlots: [],
    activeVideoSlot: 0,
    pendingVideoSlot: -1,
    holdingVideoSlot: -1,
    holdReleaseToken: 0,
    pendingVideoOpacity: 1,
    activeVideoKey: "",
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
    headsWidth: readStoredNum(LS_HEADS_W, DEFAULT_HEADS_W, 124, 340),
    lastViewportW: 920,
    scrollLeft: 0,
    scrollTop: 0,
    pendingScrollLeft: null,
    zoomRefs: null,
    viewRefs: null,
    nativeDragEndBound: false,
    lastRawExportDir: "",
  };

  function clearNleDragUi() {
    nle.draggingBinItem = null;
    document.querySelectorAll(".dr-nle-tile.is-dragging").forEach((t) => t.classList.remove("is-dragging"));
    document.querySelectorAll(".dr-nle-inner.is-dragging").forEach((n) => n.classList.remove("is-dragging"));
    document.querySelectorAll(".dr-nle-drop-ghost").forEach((g) => { g.style.display = "none"; });
    document.querySelectorAll(".dr-nle-move-ghost").forEach((g) => { if (g.parentNode) g.parentNode.removeChild(g); });
    document.querySelectorAll(".dr-nle-clip.is-dragging-src").forEach((c) => c.classList.remove("is-dragging-src"));
    document.querySelectorAll(".dr-nle-snap-guide").forEach((g) => { g.style.display = "none"; });
    document.querySelectorAll(".dr-nle-lane.drag-over").forEach((l) => l.classList.remove("drag-over"));
    document.querySelectorAll(".dr-nle-edge-zone.active").forEach((z) => z.classList.remove("active"));
    if (typeof window.__drFlushAfterNleDrag === "function") {
      try { window.__drFlushAfterNleDrag(); } catch (_) {}
    }
  }

  function ensureNativeDragEndHook() {
    if (nle.nativeDragEndBound) return;
    const eng = window.MTDirectorEngine;
    if (!eng || typeof eng.onNativeFileDragEnd !== "function") return;
    nle.nativeDragEndBound = true;
    eng.onNativeFileDragEnd(clearNleDragUi);
  }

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
    img.draggable = false;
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

  // 高密度 Peak + RMS + 级联双极点三频段（Low/Mid/High）+ Transient Flux 包络（150 桶/秒）
  function percentile95(arr) {
    const nonZero = [];
    for (let i = 0; i < arr.length; i++) if (arr[i] > 1e-6) nonZero.push(arr[i]);
    if (!nonZero.length) return 1e-4;
    nonZero.sort((a, b) => a - b);
    const idx = Math.min(nonZero.length - 1, Math.floor(nonZero.length * 0.95));
    return Math.max(1e-4, nonZero[idx]);
  }

  function computeWaveEnvelope(audioBuf) {
    const dur = Math.max(0.01, Number(audioBuf.duration) || 0.01);
    const count = Math.max(512, Math.min(65536, Math.ceil(dur * 150)));
    const peaks = new Uint8Array(count);
    const rms = new Uint8Array(count);
    const low = new Uint8Array(count);
    const mid = new Uint8Array(count);
    const high = new Uint8Array(count);
    const flux = new Uint8Array(count);
    const chs = [];
    for (let i = 0; i < audioBuf.numberOfChannels; i++) chs.push(audioBuf.getChannelData(i));
    const len = audioBuf.length || 0;
    if (!len || !chs.length) return { peaks, rms, low, mid, high, flux, count, duration: dur };
    const sr = Math.max(8000, Number(audioBuf.sampleRate) || 44100);
    // 级联双极点 IIR 分频（~220Hz 分离底鼓/贝斯，~3500Hz 分离踩镲/弦乐亮部，避免频段串扰发浑）
    const aLow = 1 - Math.exp((-2 * Math.PI * 220) / sr);
    const aHigh = 1 - Math.exp((-2 * Math.PI * 3500) / sr);
    const lowRaw = new Float32Array(count);
    const midRaw = new Float32Array(count);
    const highRaw = new Float32Array(count);
    let lpL1 = 0; let lpL2 = 0;
    let lpH1 = 0; let lpH2 = 0;
    let maxFlux = 1e-4;
    const fluxRaw = new Float32Array(count);
    let prevRms = 0;
    const per = len / count;
    const chCnt = chs.length;
    for (let i = 0; i < count; i++) {
      const s = Math.floor(i * per);
      const e = i === count - 1 ? len : Math.max(s + 1, Math.floor((i + 1) * per));
      let peak = 0;
      let sumSq = 0;
      let sumL = 0;
      let sumM = 0;
      let sumH = 0;
      let n = 0;
      const step = e - s > 2048 ? Math.floor((e - s) / 1024) : 1;
      for (let j = s; j < e; j += step) {
        let mono = 0;
        for (let c = 0; c < chCnt; c++) mono += chs[c][j];
        mono /= chCnt;
        const a = mono < 0 ? -mono : mono;
        if (a > peak) peak = a;
        sumSq += mono * mono;
        lpL1 += aLow * (mono - lpL1);
        lpL2 += aLow * (lpL1 - lpL2);
        lpH1 += aHigh * (mono - lpH1);
        lpH2 += aHigh * (lpH1 - lpH2);
        const lv = lpL2;
        const hv = mono - lpH2;
        const mv = mono - lv - hv;
        sumL += lv * lv;
        sumM += mv * mv;
        sumH += hv * hv;
        n++;
      }
      const inv = n > 0 ? 1 / n : 0;
      const rVal = Math.sqrt(sumSq * inv);
      lowRaw[i] = Math.sqrt(sumL * inv);
      midRaw[i] = Math.sqrt(sumM * inv);
      highRaw[i] = Math.sqrt(sumH * inv);
      const df = Math.max(0, rVal - prevRms);
      fluxRaw[i] = df;
      if (df > maxFlux) maxFlux = df;
      prevRms = rVal;
      peaks[i] = Math.min(255, Math.round(Math.min(1, peak) * 255));
      rms[i] = Math.min(255, Math.round(Math.min(1, rVal) * 255));
    }
    // 95 分位归一化：防止单次爆音把整首歌的颜色对比压暗
    const invL = 1 / percentile95(lowRaw);
    const invM = 1 / percentile95(midRaw);
    const invH = 1 / percentile95(highRaw);
    const invF = 1 / maxFlux;
    for (let i = 0; i < count; i++) {
      low[i] = Math.min(255, Math.round(Math.min(1, lowRaw[i] * invL) * 255));
      mid[i] = Math.min(255, Math.round(Math.min(1, midRaw[i] * invM) * 255));
      high[i] = Math.min(255, Math.round(Math.min(1, highRaw[i] * invH) * 255));
      flux[i] = Math.min(255, Math.round(Math.min(1, fluxRaw[i] * invF) * 255));
    }
    return { peaks, rms, low, mid, high, flux, count, duration: dur };
  }

  function sampleWaveAtTime(entry, srcSec) {
    if (!entry || !entry.peaks || !entry.count) return null;
    const dur = Math.max(0.01, Number(entry.duration) || 1);
    const t = Math.max(0, Math.min(dur, Number(srcSec) || 0));
    const idx = Math.max(0, Math.min(entry.count - 1, Math.floor((t / dur) * entry.count)));
    const peak = (entry.peaks[idx] || 0) / 255;
    const rms = (entry.rms[idx] || 0) / 255;
    const low = entry.low ? (entry.low[idx] || 0) / 255 : 0;
    const mid = entry.mid ? (entry.mid[idx] || 0) / 255 : 0;
    const high = entry.high ? (entry.high[idx] || 0) / 255 : 0;
    const sum = low + mid + high;
    const lowPct = sum > 1e-4 ? Math.round((low / sum) * 100) : 0;
    const midPct = sum > 1e-4 ? Math.round((mid / sum) * 100) : 0;
    const highPct = sum > 1e-4 ? Math.max(0, 100 - lowPct - midPct) : 0;
    const energyPct = Math.round(Math.min(1, rms) * 100);
    return { peak, rms, low, mid, high, lowPct, midPct, highPct, energyPct };
  }

  function describeSpectralMoment(s) {
    if (!s) return "";
    if (s.rms < 0.06) return "静默/抽空";
    if (s.lowPct >= 46) return "底鼓/重低音";
    if (s.midPct >= 46) return "人声/钢琴主导";
    if (s.highPct >= 38) return "高频镲/弦乐";
    return "全频满编";
  }

  // 纯色三层堆叠绘制器（低=红 / 中=金黄 / 高=青，支持单独高亮某一频段 & RMS 平滑能量线）
  function paintThreeBandColumns(g, opts) {
    const { W, baseY, usableH, dpr, peakYs, rmsYs, lowVals, midVals, highVals, fluxVals, effVols, bandFocus, showEnergyLine } = opts;
    const focus = bandFocus === "low" || bandFocus === "mid" || bandFocus === "high" ? bandFocus : "all";
    const C_LOW = "#f85149";  // 低频：底鼓 / 贝斯
    const C_MID = "#f5b82e";  // 中频：人声 / 钢琴 / 吉他
    const C_HIGH = "#22d3ee"; // 高频：踩镲 / 吊镲 / 弦乐

    if (focus !== "all") {
      // 单频段独显模式：总波形淡灰底影 + 所选频段纯色高亮
      g.fillStyle = "rgba(148,163,184,0.16)";
      g.globalAlpha = 1;
      for (let x = 0; x < W; x++) {
        const y = peakYs[x];
        if (y < baseY) g.fillRect(x, y, 1, baseY - y);
      }
      const arr = focus === "low" ? lowVals : focus === "mid" ? midVals : highVals;
      const col = focus === "low" ? C_LOW : focus === "mid" ? C_MID : C_HIGH;
      g.fillStyle = col;
      g.globalAlpha = 0.88;
      for (let x = 0; x < W; x++) {
        const v = effVols ? arr[x] * effVols[x] : arr[x];
        const h = Math.min(usableH, Math.round(Math.min(1, v) * usableH));
        if (h > 0) g.fillRect(x, baseY - h, 1, h);
      }
      g.globalAlpha = 1;
    } else {
      // 全频三层纯色垂直堆叠（永不混色发浑）
      g.fillStyle = "rgba(148,163,184,0.14)";
      g.globalAlpha = 1;
      for (let x = 0; x < W; x++) {
        const y = peakYs[x];
        if (y < baseY) g.fillRect(x, y, 1, baseY - y);
      }
      for (let x = 0; x < W; x++) {
        const pH = Math.max(0, baseY - peakYs[x]);
        const rH = Math.max(0, baseY - rmsYs[x]);
        if (pH <= 0) continue;
        // 轻微拉开频段权重对比（pow 1.35）
        const lw = Math.pow(Math.max(0, lowVals[x]), 1.35);
        const mw = Math.pow(Math.max(0, midVals[x]), 1.35);
        const hw = Math.pow(Math.max(0, highVals[x]), 1.35);
        const sum = lw + mw + hw + 1e-4;
        const lFrac = lw / sum;
        const mFrac = mw / sum;

        // 半透明峰值冠部
        if (pH > rH) {
          const pL = Math.round(pH * lFrac);
          const pM = Math.round(pH * mFrac);
          const pHi = Math.max(0, pH - pL - pM);
          g.globalAlpha = 0.28;
          if (pL > 0) { g.fillStyle = C_LOW; g.fillRect(x, baseY - pL, 1, pL); }
          if (pM > 0) { g.fillStyle = C_MID; g.fillRect(x, baseY - pL - pM, 1, pM); }
          if (pHi > 0) { g.fillStyle = C_HIGH; g.fillRect(x, baseY - pH, 1, pHi); }
        }
        // 高饱和 RMS 实体三层
        if (rH > 0) {
          const rL = Math.round(rH * lFrac);
          const rM = Math.round(rH * mFrac);
          const rHi = Math.max(0, rH - rL - rM);
          g.globalAlpha = 0.9;
          if (rL > 0) { g.fillStyle = C_LOW; g.fillRect(x, baseY - rL, 1, rL); }
          if (rM > 0) { g.fillStyle = C_MID; g.fillRect(x, baseY - rL - rM, 1, rM); }
          if (rHi > 0) { g.fillStyle = C_HIGH; g.fillRect(x, baseY - rH, 1, rHi); }
        }
        // 瞬态冲击亮点（鼓点/进段一眼可见）
        if (fluxVals && fluxVals[x] > 0.45 && pH > 6) {
          g.globalAlpha = 0.85;
          g.fillStyle = "#ffffff";
          g.fillRect(x, peakYs[x], 1, Math.max(2, Math.round(2 * dpr)));
        }
      }
      g.globalAlpha = 1;
    }

    // 3 列平滑 RMS 能量包络线（深影 + 白线，一眼看出 Drop 与抽空段）
    if (showEnergyLine !== false && W > 2) {
      const drawCurve = (color, lw, yOff) => {
        g.strokeStyle = color;
        g.lineWidth = lw;
        g.beginPath();
        for (let x = 0; x < W; x++) {
          const yPrev = x > 0 ? rmsYs[x - 1] : rmsYs[x];
          const yNext = x < W - 1 ? rmsYs[x + 1] : rmsYs[x];
          const ys = (yPrev + rmsYs[x] * 2 + yNext) * 0.25 + yOff;
          if (x === 0) g.moveTo(x + 0.5, ys);
          else g.lineTo(x + 0.5, ys);
        }
        g.stroke();
      };
      drawCurve("rgba(0,0,0,0.55)", Math.max(1.5, dpr * 1.6), Math.max(1, Math.round(dpr * 0.5)));
      drawCurve("rgba(255,255,255,0.86)", Math.max(1, dpr), 0);
    }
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
  function readWavePalette() {
    const cs = getComputedStyle(document.documentElement);
    return {
      cGreen: (cs.getPropertyValue("--green") || "#34d399").trim(),
      cMuted: (cs.getPropertyValue("--muted") || "#94a3b8").trim(),
      cOrange: (cs.getPropertyValue("--orange") || "#fb923c").trim(),
      cRed: (cs.getPropertyValue("--red") || "#f87171").trim(),
    };
  }

  function drawAudioClipWaveform(clipEl, entry, clip, tr, lanesWrap, opts) {
    if (!clipEl || !clip) return;
    const canvas = clipEl.querySelector(".dr-nle-clip-wave");
    if (!canvas) return;
    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    const px = Math.max(0.1, Number(nle.pxPerSec) || 48);
    const clipLeft = (Number(clip.timelineStartSec) || 0) * px;
    const clipW = Math.max(6, (Number(clip.durationSec) || 0) * px);
    const cssH = Math.max(20, (opts && opts.clipHeightPx) || clipEl.clientHeight || 46);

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

    const pal = (opts && opts.palette) || readWavePalette();
    const { cGreen, cMuted, cOrange, cRed } = pal;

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
      const lowArr = entry.low || null;
      const midArr = entry.mid || null;
      const highArr = entry.high || null;
      const fluxArr = entry.flux || null;
      const useRgb3 = nle.waveColorMode !== "mono" && !isMuted && !!(lowArr && midArr && highArr);
      const lastIdx = entry.count - 1;

      const peakYs = new Float32Array(W);
      const rmsYs = new Float32Array(W);
      const lowVals = useRgb3 ? new Float32Array(W) : null;
      const midVals = useRgb3 ? new Float32Array(W) : null;
      const highVals = useRgb3 ? new Float32Array(W) : null;
      const fluxVals = useRgb3 ? new Float32Array(W) : null;
      const effVols = useRgb3 ? new Float32Array(W) : null;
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
        let lVal = 0;
        let mVal = 0;
        let hVal = 0;
        let flVal = 0;
        const i0 = Math.floor(f0);
        const i1 = Math.floor(f1);
        if (i1 <= i0) {
          // 放大超过桶密度：线性插值消除锯齿阶梯
          const frac = f0 - i0;
          const j = Math.min(lastIdx, i0 + 1);
          pVal = (peakArr[i0] * (1 - frac) + peakArr[j] * frac) / 255;
          rVal = (rmsArr[i0] * (1 - frac) + rmsArr[j] * frac) / 255;
          if (useRgb3) {
            lVal = (lowArr[i0] * (1 - frac) + lowArr[j] * frac) / 255;
            mVal = (midArr[i0] * (1 - frac) + midArr[j] * frac) / 255;
            hVal = (highArr[i0] * (1 - frac) + highArr[j] * frac) / 255;
            flVal = fluxArr ? (fluxArr[i0] || 0) / 255 : 0;
          }
        } else {
          let cntB = 0;
          for (let k = i0; k <= i1; k++) {
            const pk = peakArr[k];
            if (pk > pVal) pVal = pk;
            const rm = rmsArr[k];
            if (rm > rVal) rVal = rm;
            if (useRgb3) {
              lVal += lowArr[k];
              mVal += midArr[k];
              hVal += highArr[k];
              if (fluxArr && fluxArr[k] > flVal) flVal = fluxArr[k];
            }
            cntB++;
          }
          pVal /= 255;
          rVal /= 255;
          if (useRgb3 && cntB > 0) {
            lVal = lVal / (cntB * 255);
            mVal = mVal / (cntB * 255);
            hVal = hVal / (cntB * 255);
            flVal /= 255;
          }
        }

        const cVol = colClipVolAt(localCssX / px);
        const colEffVol = isMuted ? 0.14 : Math.max(0, Math.min(2.0, cVol * trVol));
        if (useRgb3) {
          lowVals[x] = lVal;
          midVals[x] = mVal;
          highVals[x] = hVal;
          fluxVals[x] = flVal;
          effVols[x] = colEffVol;
        }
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

      if (useRgb3) {
        paintThreeBandColumns(g, {
          W,
          baseY,
          usableH,
          dpr,
          peakYs,
          rmsYs,
          lowVals,
          midVals,
          highVals,
          fluxVals,
          effVols,
          bandFocus: nle.waveBandFocus || "all",
          showEnergyLine: nle.waveShowEnergyLine !== false,
        });
      } else {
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
      }

      // 顶部 1 物理像素 Peak 锐利包络描边 + 削波标红/橙
      g.globalAlpha = isMuted ? 0.45 : 0.92;
      for (let x = 0; x < W; x++) {
        const y = peakYs[x];
        if (y >= baseY) continue;
        if (hotFlags[x] === 2) g.fillStyle = cRed;
        else if (hotFlags[x] === 1) g.fillStyle = cOrange;
        else if (useRgb3) g.fillStyle = "rgba(255,255,255,0.45)";
        else g.fillStyle = isMuted ? cMuted : cGreen;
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

  function paintAudioWavesNow(targetInner, targetLanesWrap, tl, clipHeightLookup) {
    if (!targetInner || !tl) return;
    const palette = readWavePalette();
    const clipMap = new Map();
    const trMap = new Map();
    for (const c of (tl.clips || [])) if (c) clipMap.set(c.id, c);
    for (const t of (tl.tracks || [])) if (t) trMap.set(t.id, t);
    targetInner.querySelectorAll(".dr-nle-clip.kind-audio[data-clip-id]").forEach((clipEl) => {
      const c = clipMap.get(clipEl.dataset.clipId);
      if (!c) return;
      const tr = trMap.get(c.trackId);
      const entry = c.path ? nle.waveDataCache.get(c.path) : null;
      if (!entry) return;
      const activeGain = !!clipEl.querySelector(".dr-nle-vol-overlay.dragging, .dr-nle-vol-hit-path:hover, .dr-nle-vol-kf:hover, .dr-nle-vol-hit.dragging, .dr-nle-vol-hit:hover");
      const clipHeightPx = clipHeightLookup ? clipHeightLookup(tr) : undefined;
      drawAudioClipWaveform(clipEl, entry, c, tr, targetLanesWrap, { activeGain, palette, clipHeightPx });
    });
  }

  function scheduleWaveRepaint() {
    if (nle.waveRafId) return;
    nle.waveRafId = requestAnimationFrame(() => {
      nle.waveRafId = 0;
      const zr = nle.zoomRefs;
      const ctx = nle.ctxRef;
      if (!zr || !zr.inner || !zr.inner.isConnected || !ctx || !ctx.chapter) return;
      const tl = ensureTimeline(ctx.chapter, ctx.project);
      paintAudioWavesNow(zr.inner, zr.lanesWrap, tl);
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

  function resolveClipInstrumentInfo(clip, project, chapter) {
    if (!clip || clip.kind !== "audio") return { cues: [], asset: null };
    const asset = findAudioAssetByPath(project, chapter, clip.path);
    const ap = asset && asset.audioProfile && typeof asset.audioProfile === "object" ? asset.audioProfile : null;
    const hasClip = Array.isArray(clip.instrumentCues) && clip.instrumentCues.length > 0;
    const hasAsset = !!(ap && Array.isArray(ap.instrumentCues) && ap.instrumentCues.length > 0);
    const raw = hasClip ? clip.instrumentCues : (hasAsset ? ap.instrumentCues : []);
    const srcDur = Number(clip.sourceDurationSec) > 0 ? Number(clip.sourceDurationSec) : undefined;
    const cues = C().normalizeInstrumentCues ? C().normalizeInstrumentCues(raw, srcDur) : raw;
    return { cues, asset };
  }

  function hasInstrumentCuesOnTrack(tr, tl, project, chapter) {
    if (!tr || tr.kind !== "audio") return false;
    return (tl.clips || []).some((c) => c && c.trackId === tr.id && resolveClipInstrumentInfo(c, project, chapter).cues.length > 0);
  }

  function shouldShowInstrumentLane(tr, tl, project, chapter) {
    if (!tr || tr.kind !== "audio") return false;
    if (tr.showInstruments === false) return false;
    if (tr.showInstruments === true) return true;
    return hasInstrumentCuesOnTrack(tr, tl, project, chapter);
  }

  function hasAudioClipsOnTrack(tr, tl) {
    if (!tr || tr.kind !== "audio") return false;
    return (tl.clips || []).some((c) => c && c.trackId === tr.id && c.kind === "audio");
  }

  function escHtmlNote(s) {
    return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  let _refTipEl = null;
  function hideAudioRefTip() {
    if (_refTipEl && _refTipEl.parentNode) _refTipEl.parentNode.removeChild(_refTipEl);
    _refTipEl = null;
  }

  function showAudioRefTip(ref, anchorRect, tl, project, chapter) {
    if (!ref || !anchorRect) { hideAudioRefTip(); return; }
    hideAudioRefTip();
    const tip = el("div", "dr-nle-ref-tip");
    const hd = el("div", "dr-nle-ref-tip-hd");
    const isInst = ref.refType === "instrument";
    const badge = el("span", `dr-nle-at-item-tag ${isInst ? "is-inst" : "is-lyric"}`, isInst ? (ref.instrument || "乐器") : "歌词");
    hd.append(badge, el("span", "", ref.resolved ? (isInst ? ref.label : `句 #${ref.index}`) : (ref.outOfRange ? "超出当前时段" : "未匹配引用")));
    tip.appendChild(hd);
    if (ref.resolved) {
      const beatCfg = C().resolveTimelineBeatConfig ? C().resolveTimelineBeatConfig(tl, chapter, project) : null;
      const barTxt = beatCfg && C().formatBarBeat ? ` · 拍位 ${C().formatBarBeat(ref.timelineStartSec, beatCfg)}` : "";
      tip.appendChild(el("div", "dr-nle-ref-tip-time dr-mono", `${Number(ref.timelineStartSec).toFixed(3)}s – ${Number(ref.timelineEndSec).toFixed(3)}s (${Number(ref.durationSec).toFixed(2)}s)${barTxt}`));
      tip.appendChild(el("div", "dr-nle-ref-tip-body", isInst ? (ref.label || "") : (ref.text || ref.label || "")));
      if (isInst && ref.detail) tip.appendChild(el("div", "dr-nle-ref-tip-detail", ref.detail));
      tip.appendChild(el("div", "dr-nle-ref-tip-hint", "双击播放此片段 · 单击胶囊跳转播放头"));
    } else if (ref.outOfRange) {
      tip.appendChild(el("div", "dr-nle-ref-tip-detail", "该引用不在当前注释时间段范围内，请调整注释区间或改引本时段内容。"));
    } else {
      tip.appendChild(el("div", "dr-nle-ref-tip-detail", "当前时间轴上未找到对应的歌词句或乐器片段，可能已被删除或裁切。"));
    }
    document.body.appendChild(tip);
    const tr = tip.getBoundingClientRect();
    let left = anchorRect.left;
    let top = anchorRect.top - tr.height - 8;
    if (top < 8) top = anchorRect.bottom + 8;
    if (left + tr.width > window.innerWidth - 8) left = window.innerWidth - tr.width - 8;
    if (left < 8) left = 8;
    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(top)}px`;
    _refTipEl = tip;
  }

  let _atPopEl = null;
  let _atPopCleanup = null;
  function closeNoteAtPop() {
    if (_atPopCleanup) { try { _atPopCleanup(); } catch (_) {} _atPopCleanup = null; }
    if (_atPopEl && _atPopEl.parentNode) _atPopEl.parentNode.removeChild(_atPopEl);
    _atPopEl = null;
  }

  function openNoteAtPop(ta, atStartIdx, query, tl, ctx, onPick, noteRange) {
    closeNoteAtPop();
    const hasRange = noteRange && Number.isFinite(Number(noteRange.startSec)) && Number.isFinite(Number(noteRange.endSec)) && Number(noteRange.endSec) > Number(noteRange.startSec);
    const cat = C().collectTimelineAudioRefItems ? C().collectTimelineAudioRefItems(tl, ctx.chapter, ctx.project, hasRange ? noteRange : undefined) : { lyrics: [], instruments: [], all: [] };
    const q = String(query || "").trim().toLowerCase();
    const items = cat.all.filter((it) => {
      if (!q) return true;
      return `${it.token} ${it.instrument} ${it.label} ${it.detail} ${it.refType === "instrument" ? "乐器" : "歌词"}`.toLowerCase().includes(q);
    });
    const pop = el("div", "dr-nle-at-pop");
    const hd = el("div", "dr-nle-at-hd");
    const hdLbl = hasRange
      ? `当前时段 ${Number(noteRange.startSec).toFixed(1)}–${Number(noteRange.endSec).toFixed(1)}s 可引用 (${items.length})`
      : `引用歌词 / 乐器 (${items.length})`;
    hd.append(el("span", "", hdLbl), el("span", "dr-mono", "↑↓ Enter · Esc"));
    pop.appendChild(hd);
    const listEl = el("div", "dr-nle-at-list");
    let activeIdx = 0;

    const renderList = () => {
      listEl.innerHTML = "";
      if (!items.length) {
        const emptyMsg = cat.all.length
          ? "无匹配项，换个关键词试试"
          : (hasRange
            ? `当前注释时间段 (${Number(noteRange.startSec).toFixed(1)}s–${Number(noteRange.endSec).toFixed(1)}s) 内无重叠的歌词或乐器片段`
            : "当前时间轴暂无对轨歌词或乐器片段");
        const empty = el("div", "dr-mu", emptyMsg);
        empty.style.padding = "8px";
        listEl.appendChild(empty);
        return;
      }
      items.forEach((it, idx) => {
        const row = el("div", "dr-nle-at-item" + (idx === activeIdx ? " active" : ""));
        const isInst = it.refType === "instrument";
        row.appendChild(el("span", `dr-nle-at-item-tag ${isInst ? "is-inst" : "is-lyric"}`, isInst ? (it.instrument || "乐") : "词"));
        row.appendChild(el("span", "dr-nle-at-item-txt", `${isInst ? "#" + it.index + " " : "#" + it.index + " "}${it.label}`));
        row.appendChild(el("span", "dr-nle-at-item-time dr-mono", `${it.timelineStartSec.toFixed(1)}s`));
        const playB = el("button", "dr-nle-at-play", "▶");
        playB.type = "button";
        playB.title = "试听此片段";
        playB.addEventListener("pointerdown", (ev) => { ev.preventDefault(); ev.stopPropagation(); });
        playB.addEventListener("mousedown", (ev) => { ev.preventDefault(); ev.stopPropagation(); });
        playB.onclick = (ev) => {
          ev.preventDefault(); ev.stopPropagation();
          playTimelineRange(it.timelineStartSec, it.timelineEndSec);
        };
        row.appendChild(playB);
        row.addEventListener("pointerdown", (ev) => { ev.preventDefault(); });
        row.addEventListener("mousedown", (ev) => { ev.preventDefault(); });
        row.addEventListener("mouseenter", () => {
          activeIdx = idx;
          listEl.querySelectorAll(".dr-nle-at-item").forEach((n, i) => n.classList.toggle("active", i === activeIdx));
          showAudioRefTip(Object.assign({ resolved: true }, it), pop.getBoundingClientRect(), tl, ctx.project, ctx.chapter);
        });
        row.addEventListener("mouseleave", hideAudioRefTip);
        row.addEventListener("click", (ev) => {
          ev.preventDefault(); ev.stopPropagation();
          hideAudioRefTip();
          closeNoteAtPop();
          onPick(it, atStartIdx);
        });
        listEl.appendChild(row);
      });
    };
    renderList();
    pop.appendChild(listEl);
    document.body.appendChild(pop);

    const taRect = ta.getBoundingClientRect();
    const popH = Math.min(240, pop.offsetHeight || 200);
    const popW = pop.offsetWidth || 300;
    // 优先放在输入行上方，否则下方，避免遮挡当前编辑内容
    let left = taRect.left;
    let top = taRect.top - popH - 6;
    if (top < 8) top = taRect.bottom + 6;
    if (left + popW > window.innerWidth - 8) left = window.innerWidth - popW - 8;
    if (left < 8) left = 8;
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
    _atPopEl = pop;

    const onKey = (ev) => {
      if (!_atPopEl || !items.length) {
        if (ev.key === "Escape") { ev.preventDefault(); closeNoteAtPop(); }
        return;
      }
      if (ev.key === "ArrowDown") {
        ev.preventDefault();
        activeIdx = (activeIdx + 1) % items.length;
        renderList();
      } else if (ev.key === "ArrowUp") {
        ev.preventDefault();
        activeIdx = (activeIdx - 1 + items.length) % items.length;
        renderList();
      } else if (ev.key === "Enter" || ev.key === "Tab") {
        ev.preventDefault();
        const picked = items[activeIdx];
        hideAudioRefTip();
        closeNoteAtPop();
        if (picked) onPick(picked, atStartIdx);
      } else if (ev.key === "Escape") {
        ev.preventDefault();
        hideAudioRefTip();
        closeNoteAtPop();
      }
    };
    ta.addEventListener("keydown", onKey);
    _atPopCleanup = () => {
      ta.removeEventListener("keydown", onKey);
      hideAudioRefTip();
    };
  }

  function overlayBaseOf(clip) {
    if (!clip) return 0;
    return C().audioOverlayBaseSec
      ? C().audioOverlayBaseSec(clip)
      : ((Number(clip.timelineStartSec) || 0) + (Number(clip.overlayOffsetSec) || 0));
  }

  function paintLyricsSpanCues(spanEl, clip, cues, px, playheadSec, onSeek, refCtx) {
    if (!spanEl || !clip) return;
    spanEl.innerHTML = "";
    const spanBase = Math.max(0, overlayBaseOf(clip));
    spanEl.style.left = `${spanBase * px}px`;
    spanEl.style.width = `${Math.max(1, (Number(clip.durationSec) || 0) * px)}px`;
    const projCues = C().projectClipLyricsToTimeline ? C().projectClipLyricsToTimeline(clip, cues) : [];
    if (!projCues.length) {
      spanEl.appendChild(el("div", "dr-nle-lyrics-empty", "待写入时间戳歌词（禁用提示词估算 · 可用 MCP / SRT / 语音对轨）"));
      return;
    }
    const copyRefTokForCue = (qc) => {
      const cat = refCtx && C().collectTimelineAudioRefItems
        ? C().collectTimelineAudioRefItems(refCtx.tl, refCtx.chapter, refCtx.project)
        : { lyrics: [] };
      const hit = cat.lyrics.find((x) => x.clipId === clip.id && (x.id === qc.id || Math.abs(x.timelineStartSec - qc.timelineStartSec) < 0.02));
      const tok = hit ? hit.token : (C().formatAudioRefToken ? C().formatAudioRefToken("lyric", 1, qc.text) : `@词「${qc.text}」`);
      if (typeof appClipboardWrite === "function") appClipboardWrite(tok);
      if (refCtx && refCtx.notify) refCtx.notify(`已复制 ${tok}`, "ok");
    };
    projCues.forEach((qc) => {
      const relLeft = Math.max(0, (qc.timelineStartSec - spanBase) * px);
      const cueW = Math.max(1, qc.durationSec * px);
      const hasWords = Array.isArray(qc.words) && qc.words.length > 0;
      const isSelLyr = !!(nle.selectedLyricCue && nle.selectedLyricCue.clipId === clip.id && nle.selectedLyricCue.cueId === qc.id);
      const qEl = el("div", "dr-nle-lyric-cue" + (playheadSec >= qc.timelineStartSec && playheadSec < qc.timelineEndSec ? " is-active" : "") + (isSelLyr ? " is-selected" : "") + (hasWords ? " has-words" : ""), hasWords ? "" : qc.text);
      qEl.style.left = `${relLeft}px`;
      qEl.style.width = `${cueW}px`;
      qEl.dataset.startSec = String(qc.timelineStartSec);
      qEl.dataset.endSec = String(qc.timelineEndSec);
      qEl.dataset.clipId = clip.id;
      qEl.dataset.cueId = qc.id || "";
      qEl.title = `${qc.text} (${qc.timelineStartSec.toFixed(3)}s – ${qc.timelineEndSec.toFixed(3)}s) · 单击右侧编辑 · 双击播放 · 右键复制 @引用`;
      if (hasWords) {
        qc.words.forEach((w) => {
          const wAct = playheadSec >= w.timelineStartSec && playheadSec < w.timelineEndSec;
          const wEl = el("span", "dr-nle-lyric-word" + (wAct ? " is-active" : "") + (w.accent ? " is-accent" : ""), w.text);
          wEl.dataset.startSec = String(w.timelineStartSec);
          wEl.dataset.endSec = String(w.timelineEndSec);
          wEl.title = `${w.text} (${w.timelineStartSec.toFixed(3)}s – ${w.timelineEndSec.toFixed(3)}s)`;
          if (typeof onSeek === "function") {
            wEl.addEventListener("click", (ev) => {
              ev.stopPropagation();
              onSeek({ timelineStartSec: w.timelineStartSec, timelineEndSec: w.timelineEndSec, text: w.text, id: qc.id });
            });
          }
          qEl.appendChild(wEl);
        });
      }
      if (typeof onSeek === "function") {
        qEl.addEventListener("click", (ev) => {
          ev.stopPropagation();
          onSeek(qc);
        });
      }
      qEl.addEventListener("dblclick", (ev) => {
        ev.stopPropagation();
        playTimelineRange(qc.timelineStartSec, qc.timelineEndSec);
      });
      qEl.addEventListener("contextmenu", (ev) => {
        if (!ST() || typeof ST().openContextMenu !== "function") return;
        ev.preventDefault();
        ev.stopPropagation();
        ST().openContextMenu(ev, [
          { header: `歌词 · ${qc.timelineStartSec.toFixed(2)}s – ${qc.timelineEndSec.toFixed(2)}s` },
          { label: "▶ 播放此句歌词", onClick: () => playTimelineRange(qc.timelineStartSec, qc.timelineEndSec) },
          { label: "复制 @引用（粘贴到注释）", onClick: () => copyRefTokForCue(qc) },
        ], { anchorEl: qEl });
      });
      spanEl.appendChild(qEl);
    });
  }

  function paintInstrumentSpanCues(spanEl, clip, cues, px, playheadSec, refCtx) {
    if (!spanEl || !clip) return;
    spanEl.innerHTML = "";
    const spanBase = Math.max(0, overlayBaseOf(clip));
    spanEl.style.left = `${spanBase * px}px`;
    spanEl.style.width = `${Math.max(1, (Number(clip.durationSec) || 0) * px)}px`;
    const projCues = C().projectClipInstrumentsToTimeline ? C().projectClipInstrumentsToTimeline(clip, cues) : [];
    if (!projCues.length) {
      const empty = el("div", "dr-nle-inst-empty", "双击或右键添加乐器片段（钢琴华彩 / 吉他 Solo 等）");
      spanEl.appendChild(empty);
      return;
    }
    const selInst = nle.selectedInstCue;
    const copyRefTokForInst = (ic) => {
      const cat = refCtx && C().collectTimelineAudioRefItems
        ? C().collectTimelineAudioRefItems(refCtx.tl, refCtx.chapter, refCtx.project)
        : { instruments: [] };
      const hit = cat.instruments.find((x) => x.clipId === clip.id && (x.id === ic.id || Math.abs(x.timelineStartSec - ic.timelineStartSec) < 0.02));
      const tok = hit ? hit.token : (C().formatAudioRefToken ? C().formatAudioRefToken("instrument", 1, ic.label) : `@乐「${ic.label}」`);
      if (typeof appClipboardWrite === "function") appClipboardWrite(tok);
      if (refCtx && refCtx.notify) refCtx.notify(`已复制 ${tok}`, "ok");
    };
    const deleteInstCue = (ic) => {
      if (!refCtx) return;
      const vInfo = resolveClipInstrumentInfo(clip, refCtx.project, refCtx.chapter);
      const next = vInfo.cues.filter((x) => x && x.id !== ic.id);
      runOp({ type: "update_clip", clipId: clip.id, instrumentCues: next });
      if (vInfo.asset && vInfo.asset.audioProfile) {
        vInfo.asset.audioProfile.instrumentCues = C().clone(next);
        refCtx.saveProject();
      }
      if (nle.selectedInstCue && nle.selectedInstCue.cueId === ic.id) nle.selectedInstCue = null;
      if (refCtx.notify) refCtx.notify(`已删除乐器片段「${ic.label}」`, "ok");
    };
    projCues.forEach((ic) => {
      const relLeft = Math.max(0, (ic.timelineStartSec - spanBase) * px);
      const cueW = Math.max(4, ic.durationSec * px);
      const isAct = playheadSec >= ic.timelineStartSec && playheadSec < ic.timelineEndSec;
      const isSel = !!(selInst && selInst.clipId === clip.id && selInst.cueId === ic.id);
      const dispTxt = ic.instrument ? `${ic.instrument} · ${ic.label}` : ic.label;
      const cEl = el("div", "dr-nle-inst-cue" + (isAct ? " is-active" : "") + (isSel ? " is-selected" : ""), dispTxt);
      cEl.style.left = `${relLeft}px`;
      cEl.style.width = `${cueW}px`;
      cEl.style.setProperty("--inst-color", ic.color || "#f5b82e");
      cEl.dataset.startSec = String(ic.timelineStartSec);
      cEl.dataset.endSec = String(ic.timelineEndSec);
      cEl.dataset.clipId = clip.id;
      cEl.dataset.cueId = ic.id || "";
      cEl.title = `${dispTxt} (${ic.timelineStartSec.toFixed(3)}s – ${ic.timelineEndSec.toFixed(3)}s)${ic.detail ? "\n" + ic.detail : ""}\n单击查看 · 双击播放 · 右键管理/复制 @引用`;
      cEl.addEventListener("click", (ev) => {
        ev.stopPropagation();
        setSingleSelection("");
        nle.selectedGap = null;
        nle.selectedMarkerKey = "";
        nle.selectedLyricCue = null;
        nle.selectedPrevizItem = null;
        nle.selectedInstCue = { clipId: clip.id, cueId: ic.id };
        nle.playheadSec = ic.timelineStartSec;
        syncMonitorAt(ic.timelineStartSec);
        softRefreshCurrentNle({ selectionOnly: true });
      });
      cEl.addEventListener("dblclick", (ev) => {
        ev.stopPropagation();
        playTimelineRange(ic.timelineStartSec, ic.timelineEndSec);
      });
      cEl.addEventListener("contextmenu", (ev) => {
        if (!ST() || typeof ST().openContextMenu !== "function") return;
        ev.preventDefault();
        ev.stopPropagation();
        ST().openContextMenu(ev, [
          { header: `${dispTxt} · ${ic.timelineStartSec.toFixed(2)}s – ${ic.timelineEndSec.toFixed(2)}s` },
          { label: "▶ 播放此乐器片段", onClick: () => playTimelineRange(ic.timelineStartSec, ic.timelineEndSec) },
          { label: "复制 @引用（粘贴到注释）", onClick: () => copyRefTokForInst(ic) },
          { label: "编辑乐器片段…", onClick: () => refCtx && openAddInstrumentCueModal(refCtx, clip, ic.srcStartSec, ic) },
          { sep: true },
          { label: "删除此乐器片段", danger: true, onClick: () => deleteInstCue(ic) },
        ], { anchorEl: cEl });
      });
      spanEl.appendChild(cEl);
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

  function markerKeyOf(m) {
    if (!m) return "";
    return `${m.source || "timeline"}:${m.assetId || ""}:${m.id || ""}:${C().round3(Number(m.timeSec) || 0)}`;
  }

  function findAssetByIdForMarker(project, chapter, assetId) {
    if (!assetId) return null;
    const chAssets = (chapter && Array.isArray(chapter.assets)) ? chapter.assets : [];
    const glAssets = (project && project.global && Array.isArray(project.global.assets)) ? project.global.assets : [];
    return chAssets.find((a) => a && a.id === assetId) || glAssets.find((a) => a && a.id === assetId) || null;
  }

  function addNoteAt(ctx, timeSec, preferredTrackId) {
    const { project, chapter, saveProject, rerender, notify } = ctx;
    const tl = ensureTimeline(chapter, project);
    const startSec = C().round3(Math.max(0, Number(timeSec) || 0));
    const wantDur = 2.5;

    // 严格落在指定时间戳位置；若当前注释轨在该处被占用，优先换空闲注释轨或自动新建注释轨，绝不甩到时间轴末尾
    const fitDurOnTrack = (tlObj, trId) => {
      let nextStart = Infinity;
      for (const c of (tlObj.clips || [])) {
        if (!c || c.trackId !== trId) continue;
        const cs = Math.max(0, Number(c.timelineStartSec) || 0);
        const ce = cs + Math.max(0.05, Number(c.durationSec) || 0);
        if (cs <= startSec + 0.005 && ce > startSec + 0.005) return 0;
        if (cs > startSec + 0.005 && cs < nextStart) nextStart = cs;
      }
      const avail = Number.isFinite(nextStart) ? (nextStart - startSec) : wantDur;
      if (avail < 0.5) return 0;
      return C().round3(Math.min(wantDur, avail));
    };

    const unlockedTexts = (tl.tracks || []).filter((t) => t && t.kind === "text" && !t.locked);
    const orderedCandidates = [];
    if (preferredTrackId) {
      const pref = unlockedTexts.find((t) => t.id === preferredTrackId);
      if (pref) orderedCandidates.push(pref);
    }
    unlockedTexts.forEach((t) => {
      if (!orderedCandidates.includes(t)) orderedCandidates.push(t);
    });

    pushUndo(tl);
    let targetTrackId = "";
    let fitDur = 0;
    for (const tr of orderedCandidates) {
      const d = fitDurOnTrack(tl, tr.id);
      if (d > 0) {
        targetTrackId = tr.id;
        fitDur = d;
        break;
      }
    }
    if (!targetTrackId) {
      const addTr = applyLocalOp({ type: "add_track", kind: "text", position: "bottom" });
      if (!addTr || !addTr.ok || !addTr.track) {
        nle.undoStack.pop();
        notify((addTr && addTr.error) || "新建注释轨失败", "err");
        return false;
      }
      targetTrackId = addTr.track.id;
      fitDur = wantDur;
    }

    const r = applyLocalOp({
      type: "add_clip",
      trackId: targetTrackId,
      kind: "text",
      text: "输入注释",
      timelineStartSec: startSec,
      durationSec: fitDur,
      showInPreview: true,
    });
    if (!r || !r.ok || !r.clip) {
      nle.undoStack.pop();
      notify((r && r.error) || "新建注释失败", "err");
      return false;
    }
    setSingleSelection(r.clip.id);
    nle.playheadSec = startSec;
    saveProject();
    rerender();
    requestAnimationFrame(() => {
      const ta = document.getElementById("drNleNoteText");
      if (ta) {
        try { ta.focus(); ta.select(); } catch (_) {}
      }
    });
    notify(`已在 ${startSec.toFixed(2)}s 新建注释`, "ok");
    return true;
  }

  function setShowMarkers(next) {
    nle.showMarkers = !!next;
    try { localStorage.setItem(LS_SHOW_MARKERS, nle.showMarkers ? "1" : "0"); } catch (_) {}
    if (!nle.showMarkers) nle.selectedMarkerKey = "";
  }

  function quickAddMarkerAt(ctx, timeSec, kind, label) {
    const { project, chapter, saveProject, rerender, notify } = ctx;
    const tl = ensureTimeline(chapter, project);
    const t = C().round3(Math.max(0, Number(timeSec) || 0));
    pushUndo(tl);
    if (!Array.isArray(tl.markers)) tl.markers = [];
    const km = (C().AUDIO_MARKER_KINDS || []).find((k) => k.id === kind);
    const newMrk = {
      id: C().uid("mrk"),
      timeSec: t,
      kind: kind || "hit",
      label: String(label || (km && km.label) || "标针").trim(),
    };
    tl.markers.push(newMrk);
    tl.markers = C().normalizeAudioMarkers ? C().normalizeAudioMarkers(tl.markers) : tl.markers;
    if (!nle.showMarkers) setShowMarkers(true);
    setSingleSelection("");
    nle.selectedGap = null;
    nle.selectedSubShotId = "";
    nle.selectedMarkerKey = markerKeyOf(Object.assign({}, newMrk, { source: "timeline" }));
    nle.playheadSec = t;
    saveProject();
    rerender();
    notify(`已在 ${t.toFixed(3)}s 添加标针「${newMrk.label}」`, "ok");
  }

  function mutateMarker(ctx, markerObj, action, patch) {
    const { project, chapter, saveProject, rerender, notify } = ctx;
    const tl = ensureTimeline(chapter, project);
    if (!markerObj) return false;
    const p = patch && typeof patch === "object" ? patch : {};
    const matchEntry = (arr, refTime) => {
      let idx = markerObj.id ? arr.findIndex((x) => x && x.id === markerObj.id) : -1;
      if (idx < 0) {
        idx = arr.findIndex((x) => x && Math.abs((Number(x.timeSec) || 0) - refTime) < 0.01 && String(x.label || "") === String(markerObj.label || ""));
      }
      return idx;
    };

    if (markerObj.source === "asset" && markerObj.assetId) {
      const ast = findAssetByIdForMarker(project, chapter, markerObj.assetId);
      if (!ast || !ast.audioProfile || !Array.isArray(ast.audioProfile.markers)) {
        notify("未找到对应的音频资产标针", "err");
        return false;
      }
      const refSrcTime = Number.isFinite(Number(markerObj.sourceTimeSec)) ? Number(markerObj.sourceTimeSec) : Number(markerObj.timeSec) || 0;
      const idx = matchEntry(ast.audioProfile.markers, refSrcTime);
      if (idx < 0) {
        notify("未匹配到该音频资产标针", "err");
        return false;
      }
      if (action === "delete") {
        ast.audioProfile.markers.splice(idx, 1);
        ast.audioProfile.markers = C().normalizeAudioMarkers ? C().normalizeAudioMarkers(ast.audioProfile.markers) : ast.audioProfile.markers;
        nle.selectedMarkerKey = "";
        saveProject();
        rerender();
        notify(`已删除标针「${markerObj.label || ""}」`, "ok");
        return true;
      }
      if (action === "update") {
        const cur = Object.assign({}, ast.audioProfile.markers[idx]);
        if (p.timeSec !== undefined && Number.isFinite(Number(p.timeSec))) {
          const newTlSec = Math.max(0, Number(p.timeSec));
          const linkedClip = markerObj.clipId ? (tl.clips || []).find((c) => c && c.id === markerObj.clipId) : null;
          if (linkedClip) {
            const spd = normSpeed(linkedClip.speed);
            const srcIn = Math.max(0, Number(linkedClip.sourceInSec) || 0);
            const tlSt = overlayBaseOf(linkedClip);
            cur.timeSec = C().round3(Math.max(0, srcIn + (newTlSec - tlSt) * spd));
          } else {
            cur.timeSec = C().round3(newTlSec);
          }
        }
        if (p.kind !== undefined) cur.kind = String(p.kind || cur.kind || "hit");
        if (p.label !== undefined) cur.label = String(p.label || "").trim() || cur.label;
        if (p.instrument !== undefined) {
          const iv = String(p.instrument || "").trim();
          if (iv) cur.instrument = iv;
          else delete cur.instrument;
        }
        ast.audioProfile.markers[idx] = cur;
        ast.audioProfile.markers = C().normalizeAudioMarkers ? C().normalizeAudioMarkers(ast.audioProfile.markers) : ast.audioProfile.markers;
        const nextTlSec = p.timeSec !== undefined && Number.isFinite(Number(p.timeSec)) ? C().round3(Math.max(0, Number(p.timeSec))) : markerObj.timeSec;
        nle.selectedMarkerKey = markerKeyOf(Object.assign({}, cur, { source: "asset", assetId: markerObj.assetId, timeSec: nextTlSec }));
        saveProject();
        rerender();
        notify("已保存标针修改", "ok");
        return true;
      }
      return false;
    }

    if (!Array.isArray(tl.markers)) tl.markers = [];
    const idx = matchEntry(tl.markers, Number(markerObj.timeSec) || 0);
    if (idx < 0) {
      notify("未匹配到该时间轴标针", "err");
      return false;
    }
    pushUndo(tl);
    if (action === "delete") {
      tl.markers.splice(idx, 1);
      tl.markers = C().normalizeAudioMarkers ? C().normalizeAudioMarkers(tl.markers) : tl.markers;
      nle.selectedMarkerKey = "";
      saveProject();
      rerender();
      notify(`已删除标针「${markerObj.label || ""}」`, "ok");
      return true;
    }
    if (action === "update") {
      const cur = Object.assign({}, tl.markers[idx]);
      if (p.timeSec !== undefined && Number.isFinite(Number(p.timeSec))) cur.timeSec = C().round3(Math.max(0, Number(p.timeSec)));
      if (p.kind !== undefined) cur.kind = String(p.kind || cur.kind || "hit");
      if (p.label !== undefined) cur.label = String(p.label || "").trim() || cur.label;
      if (p.instrument !== undefined) {
        const iv = String(p.instrument || "").trim();
        if (iv) cur.instrument = iv;
        else delete cur.instrument;
      }
      tl.markers[idx] = cur;
      tl.markers = C().normalizeAudioMarkers ? C().normalizeAudioMarkers(tl.markers) : tl.markers;
      nle.selectedMarkerKey = markerKeyOf(Object.assign({}, cur, { source: "timeline" }));
      saveProject();
      rerender();
      notify("已保存标针修改", "ok");
      return true;
    }
    nle.undoStack.pop();
    return false;
  }

  function setSingleSelection(clipId, opts) {
    nle.selectedClipIds.clear();
    if (clipId) {
      nle.selectedClipId = clipId;
      nle.selectedClipIds.add(clipId);
      nle.selectedGap = null;
      nle.selectedMarkerKey = "";
      nle.selectedInstCue = null;
      nle.selectedLyricCue = null;
      nle.selectedPrevizItem = null;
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
    // 全局 MTDirector.undo 接管撤销栈时跳过冗余整轨深拷贝，避免拖拽起手卡顿
    if (window.MTDirector && typeof window.MTDirector.undo === "function") return;
    nle.undoStack.push(C().clone(tl));
    if (nle.undoStack.length > 50) nle.undoStack.shift();
    nle.redoStack = [];
  }

  // 拖拽 pointermove 合帧：每个 rAF 最多执行一次重活；松手前 flush 保证最终位置不丢
  function makeRafBatcher(run) {
    let pending = null;
    let rafId = 0;
    const flush = () => {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      if (pending == null) return;
      const ev = pending;
      pending = null;
      run(ev);
    };
    const schedule = (ev) => {
      pending = ev;
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        if (pending == null) return;
        const p = pending;
        pending = null;
        run(p);
      });
    };
    return { schedule, flush };
  }

  function saveNleChange(ctx, immediate) {
    const c = ctx || nle.ctxRef;
    if (!c || typeof c.saveProject !== "function") return;
    if (immediate) c.saveProject();
    else c.saveProject({ debounce: true, coalesceHistory: false, delayMs: 450 });
  }

  function softRefreshCurrentNle(opts) {
    const vr = nle.viewRefs;
    if (vr && vr.root && vr.root.isConnected && typeof vr.softRefreshNle === "function") {
      vr.softRefreshNle(opts);
      return true;
    }
    const ctx = nle.ctxRef;
    if (ctx && typeof ctx.rerender === "function") ctx.rerender();
    return false;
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

  function applyLocalOp(op) {
    const ctx = nle.ctxRef;
    if (!ctx || !ctx.chapter) return { ok: false, error: "当前无活动章节" };
    const tl = ensureTimeline(ctx.chapter, ctx.project);
    const res = C().applyTimelineOp(tl, op);
    if (res && res.ok && res.timeline) {
      ctx.chapter.timeline = res.timeline;
    }
    return res;
  }

  function runOp(op, opts) {
    const ctx = nle.ctxRef;
    if (!ctx || !ctx.chapter) return false;
    const tl = ensureTimeline(ctx.chapter, ctx.project);
    if (!opts || !opts.noUndo) pushUndo(tl);
    const r = applyLocalOp(op);
    if (!r.ok) {
      ctx.notify(r.error || "操作失败", "err");
      if (!opts || !opts.noUndo) nle.undoStack.pop();
      return false;
    }
    ctx.chapter.timeline = r.timeline;
    if (r.clip) setSingleSelection(r.clip.id, { keepSubShot: !!(opts && opts.keepSubShot) });
    else if (r.left) setSingleSelection(r.left.id);
    saveNleChange(ctx, !!(opts && opts.immediateSave));
    if (!opts || !opts.skipRender) {
      if (opts && opts.fullRender) ctx.rerender();
      else softRefreshCurrentNle();
    }
    return r;
  }

  function syncPlayBtnUi() {
    const btn = document.getElementById("drNlePlayBtn");
    if (btn) btn.textContent = nle.playing ? "⏸ 暂停" : "▶ 播放";
  }

  function getMonitorVideoSlots() {
    const v0 = document.getElementById("drNleVideo");
    const v1 = document.getElementById("drNleVideoB");
    const out = [];
    if (v0 && v0.isConnected) out.push(v0);
    if (v1 && v1.isConnected) out.push(v1);
    return out;
  }

  function setVideoSlotVisualState(vid, state, opacityVal) {
    if (!vid) return;
    vid.classList.add("dr-nle-vid-layer");
    vid.classList.remove("is-front", "is-holding", "is-loading", "is-back");
    const mode = state === "front" || state === "holding" || state === "loading" ? state : "back";
    vid.classList.add(`is-${mode}`);
    vid.style.display = "block";
    if (mode === "front") {
      vid.style.opacity = String(opacityVal == null ? 1 : opacityVal);
    } else if (mode === "holding") {
      vid.style.opacity = "1";
    } else {
      vid.style.opacity = "0";
    }
  }

  function hideAllMonitorVideos() {
    nle.holdReleaseToken++;
    nle.pendingVideoSlot = -1;
    nle.holdingVideoSlot = -1;
    nle.activeVideoKey = "";
    const slots = getMonitorVideoSlots();
    for (const v of slots) {
      v.dataset.wantPlay = "0";
      v.dataset.slotRole = "idle";
      v.muted = true;
      try { v.pause(); } catch (_) {}
      setVideoSlotVisualState(v, "back", 0);
    }
  }

  function scheduleHoldSlotRelease(frontVid, holdSlotIdx) {
    nle.holdingVideoSlot = holdSlotIdx;
    const token = ++nle.holdReleaseToken;
    let done = false;
    const release = () => {
      if (done) return;
      done = true;
      if (nle.holdReleaseToken !== token) return;
      const slots = getMonitorVideoSlots();
      const holdVid = slots[holdSlotIdx];
      if (holdVid && holdSlotIdx !== nle.activeVideoSlot) {
        holdVid.dataset.slotRole = "idle";
        setVideoSlotVisualState(holdVid, "back", 0);
      }
      if (nle.holdingVideoSlot === holdSlotIdx) nle.holdingVideoSlot = -1;
    };
    if (nle.playing && frontVid && typeof frontVid.requestVideoFrameCallback === "function") {
      try { frontVid.requestVideoFrameCallback(() => release()); } catch (_) {}
      setTimeout(release, 120);
    } else {
      requestAnimationFrame(() => requestAnimationFrame(release));
      setTimeout(release, 80);
    }
  }

  function promotePendingVideoIfReady(triggerVid) {
    const pIdx = nle.pendingVideoSlot;
    if (pIdx < 0) return false;
    const slots = getMonitorVideoSlots();
    const pVid = slots[pIdx];
    if (!pVid || (triggerVid && triggerVid !== pVid)) return false;
    if (pVid.readyState < 2 || pVid.seeking) return false;
    const oldIdx = nle.activeVideoSlot === pIdx ? -1 : nle.activeVideoSlot;
    const fadeAlpha = nle.pendingVideoOpacity == null ? 1 : nle.pendingVideoOpacity;
    nle.activeVideoSlot = pIdx;
    nle.pendingVideoSlot = -1;
    pVid.dataset.slotRole = "active";
    pVid.dataset.preloadKey = "";
    pVid.dataset.preloadClipKey = "";
    setVideoSlotVisualState(pVid, "front", fadeAlpha);
    if (nle.playing && pVid.dataset.wantPlay === "1" && pVid.paused) {
      pVid.play().catch(() => {});
    }
    const oldVid = oldIdx >= 0 ? slots[oldIdx] : null;
    if (oldVid) {
      oldVid.dataset.wantPlay = "0";
      oldVid.muted = true;
      try { oldVid.pause(); } catch (_) {}
      const oldHasFrame = fadeAlpha >= 0.999 && oldVid.dataset.src && oldVid.readyState >= 2 && oldVid.videoWidth > 0;
      if (oldHasFrame) {
        oldVid.dataset.slotRole = "holding";
        setVideoSlotVisualState(oldVid, "holding", 1);
        scheduleHoldSlotRelease(pVid, oldIdx);
      } else {
        oldVid.dataset.slotRole = "idle";
        setVideoSlotVisualState(oldVid, "back", 0);
        if (nle.holdingVideoSlot === oldIdx) nle.holdingVideoSlot = -1;
      }
    }
    return true;
  }

  function seekVideoSafely(vidEl, url, targetT, shouldPlay) {
    if (!vidEl || !url) return;
    const want = Math.max(0, Number(targetT) || 0);
    vidEl.dataset.pendingSeek = String(want);
    vidEl.dataset.wantPlay = shouldPlay ? "1" : "0";
    if (!vidEl._onMetaSeekWired) {
      vidEl._onMetaSeekWired = true;
      vidEl.addEventListener("loadedmetadata", () => {
        const raw = Number(vidEl.dataset.pendingSeek);
        if (Number.isFinite(raw)) {
          const maxT = Number.isFinite(vidEl.duration) && vidEl.duration > 0 ? Math.max(0, vidEl.duration - 0.02) : raw;
          const clamped = Math.max(0, Math.min(maxT, raw));
          if (Math.abs((vidEl.currentTime || 0) - clamped) > 0.015) {
            vidEl.dataset.seekingTarget = String(clamped);
            try { vidEl.currentTime = clamped; } catch (_) {}
          }
        }
        if (nle.playing && vidEl.dataset.wantPlay === "1" && vidEl.dataset.slotRole === "active" && vidEl.paused) {
          vidEl.play().catch(() => {});
        }
      });
      const onReady = (ev) => {
        if (ev && ev.type === "seeked") vidEl.dataset.seekingTarget = "";
        promotePendingVideoIfReady(vidEl);
        if (nle.playing && vidEl.dataset.wantPlay === "1" && vidEl.dataset.slotRole === "active" && vidEl.paused && vidEl.readyState >= 2) {
          vidEl.play().catch(() => {});
        }
      };
      vidEl.addEventListener("loadeddata", onReady);
      vidEl.addEventListener("canplay", onReady);
      vidEl.addEventListener("seeked", onReady);
    }
    if (vidEl.dataset.src !== url) {
      vidEl.dataset.seekingTarget = "";
      vidEl.src = url;
      vidEl.dataset.src = url;
      try { vidEl.load(); } catch (_) {}
    } else if (vidEl.readyState >= 1) {
      const maxT = Number.isFinite(vidEl.duration) && vidEl.duration > 0 ? Math.max(0, vidEl.duration - 0.02) : want;
      const clamped = Math.max(0, Math.min(maxT, want));
      const tol = shouldPlay ? 0.25 : 0.04;
      if (vidEl.seeking) {
        const prevTarget = Number(vidEl.dataset.seekingTarget);
        if (Number.isFinite(prevTarget) && Math.abs(prevTarget - clamped) <= (shouldPlay ? 0.35 : 0.04)) {
          return;
        }
      }
      if (Math.abs((vidEl.currentTime || 0) - clamped) > tol) {
        vidEl.dataset.seekingTarget = String(clamped);
        try { vidEl.currentTime = clamped; } catch (_) {}
      }
    }
  }

  function presentMonitorVideo(opts) {
    const slots = getMonitorVideoSlots();
    if (!slots.length) return;
    const { url, targetT, speed, muted, volume, fadeAlpha, shouldPlay, clipKey } = opts;
    const effAlpha = fadeAlpha == null ? 1 : fadeAlpha;
    const nextKey = clipKey || url;

    if (slots.length === 1) {
      const v0 = slots[0];
      v0.dataset.slotRole = "active";
      nle.activeVideoSlot = 0;
      nle.pendingVideoSlot = -1;
      nle.activeVideoKey = nextKey;
      seekVideoSafely(v0, url, targetT, shouldPlay);
      v0.playbackRate = speed;
      v0.muted = !!muted;
      v0.volume = Math.max(0, Math.min(1, Number(volume) || 0));
      setVideoSlotVisualState(v0, "front", effAlpha);
      if (shouldPlay && v0.paused && v0.readyState >= 1) v0.play().catch(() => {});
      if (!shouldPlay && !v0.paused) { try { v0.pause(); } catch (_) {} }
      return;
    }

    const curIdx = nle.activeVideoSlot === 1 ? 1 : 0;
    const otherIdx = 1 - curIdx;
    const curVid = slots[curIdx];
    const otherVid = slots[otherIdx];
    const isPreloadedJumpCut = otherVid.dataset.src === url
      && otherVid.dataset.preloadClipKey === (clipKey || "")
      && Math.abs((curVid.currentTime || 0) - targetT) > 0.35;

    // Case A: 继续播放当前 slot 内的同一视频文件
    if (curVid.dataset.src === url && !isPreloadedJumpCut) {
      if (nle.pendingVideoSlot === otherIdx) {
        nle.pendingVideoSlot = -1;
        otherVid.dataset.wantPlay = "0";
        otherVid.muted = true;
        try { otherVid.pause(); } catch (_) {}
        if (nle.holdingVideoSlot !== otherIdx) {
          otherVid.dataset.slotRole = "idle";
          setVideoSlotVisualState(otherVid, "back", 0);
        }
      }
      if (nle.holdingVideoSlot === curIdx) {
        nle.holdReleaseToken++;
        nle.holdingVideoSlot = -1;
      }
      curVid.dataset.slotRole = "active";
      nle.activeVideoKey = nextKey;
      seekVideoSafely(curVid, url, targetT, shouldPlay);
      curVid.playbackRate = speed;
      curVid.muted = !!muted;
      curVid.volume = Math.max(0, Math.min(1, Number(volume) || 0));
      setVideoSlotVisualState(curVid, "front", effAlpha);
      if (shouldPlay && curVid.paused && curVid.readyState >= 1) curVid.play().catch(() => {});
      if (!shouldPlay && !curVid.paused) { try { curVid.pause(); } catch (_) {} }
      return;
    }

    // Case B1: 首次加载（当前 slot 为空且备用 slot 未预加载目标文件）
    if (!curVid.dataset.src && otherVid.dataset.src !== url) {
      nle.activeVideoSlot = curIdx;
      nle.pendingVideoSlot = -1;
      nle.activeVideoKey = nextKey;
      curVid.dataset.slotRole = "active";
      seekVideoSafely(curVid, url, targetT, shouldPlay);
      curVid.playbackRate = speed;
      curVid.muted = !!muted;
      curVid.volume = Math.max(0, Math.min(1, Number(volume) || 0));
      setVideoSlotVisualState(curVid, "front", effAlpha);
      if (shouldPlay && curVid.paused && curVid.readyState >= 1) curVid.play().catch(() => {});
      if (!shouldPlay && !curVid.paused) { try { curVid.pause(); } catch (_) {} }
      return;
    }

    const curHasFrame = !!(curVid.dataset.src && curVid.readyState >= 2 && curVid.videoWidth > 0 && effAlpha >= 0.999);
    const hitTol = shouldPlay ? 0.35 : 0.06;

    // Case B2: 预加载命中！立即切换并让旧帧短暂停留垫底 1 帧防闪黑
    if (otherVid.dataset.src === url && otherVid.readyState >= 2 && !otherVid.seeking && Math.abs((otherVid.currentTime || 0) - targetT) <= hitTol) {
      nle.holdReleaseToken++;
      nle.activeVideoSlot = otherIdx;
      nle.pendingVideoSlot = -1;
      nle.activeVideoKey = nextKey;
      otherVid.dataset.slotRole = "active";
      otherVid.dataset.preloadKey = "";
      otherVid.dataset.preloadClipKey = "";
      otherVid.dataset.wantPlay = shouldPlay ? "1" : "0";
      otherVid.dataset.pendingSeek = String(Math.max(0, Number(targetT) || 0));
      otherVid.playbackRate = speed;
      otherVid.muted = !!muted;
      otherVid.volume = Math.max(0, Math.min(1, Number(volume) || 0));
      setVideoSlotVisualState(otherVid, "front", effAlpha);
      if (shouldPlay) otherVid.play().catch(() => {});
      else if (!otherVid.paused) { try { otherVid.pause(); } catch (_) {} }

      curVid.dataset.wantPlay = "0";
      curVid.muted = true;
      try { curVid.pause(); } catch (_) {}
      if (curHasFrame) {
        curVid.dataset.slotRole = "holding";
        setVideoSlotVisualState(curVid, "holding", 1);
        scheduleHoldSlotRelease(otherVid, curIdx);
      } else {
        curVid.dataset.slotRole = "idle";
        setVideoSlotVisualState(curVid, "back", 0);
        if (nle.holdingVideoSlot === curIdx) nle.holdingVideoSlot = -1;
      }
      return;
    }

    // Case B3: 未命中预加载或备用 slot 仍在解码——保留旧帧垫底，等新 slot readyState>=2 后再提升
    curVid.dataset.wantPlay = "0";
    curVid.muted = true;
    try { curVid.pause(); } catch (_) {}
    if (curHasFrame) {
      curVid.dataset.slotRole = "holding";
      setVideoSlotVisualState(curVid, "holding", 1);
      nle.holdingVideoSlot = curIdx;
    } else {
      curVid.dataset.slotRole = "idle";
      setVideoSlotVisualState(curVid, "back", 0);
      if (nle.holdingVideoSlot === curIdx) nle.holdingVideoSlot = -1;
    }

    nle.pendingVideoSlot = otherIdx;
    nle.pendingVideoOpacity = effAlpha;
    nle.activeVideoKey = nextKey;
    otherVid.dataset.slotRole = "pending";
    otherVid.dataset.preloadKey = "";
    otherVid.dataset.preloadClipKey = "";
    otherVid.playbackRate = speed;
    otherVid.muted = !!muted;
    otherVid.volume = Math.max(0, Math.min(1, Number(volume) || 0));
    setVideoSlotVisualState(otherVid, curHasFrame ? "loading" : "front", effAlpha);
    seekVideoSafely(otherVid, url, targetT, shouldPlay);
    promotePendingVideoIfReady(otherVid);
  }

  function findNextUpcomingVideo(tl, pvDataMon, pvActiveMode, sec, curClip, curEndSec) {
    const LOOKAHEAD = 4.0;
    const maxStart = sec + LOOKAHEAD;
    if (pvActiveMode && pvActiveMode !== "none" && pvDataMon) {
      const list = pvActiveMode === "3d" ? pvDataMon.items3d : pvDataMon.itemsSketch;
      if (!Array.isArray(list) || !list.length) return null;
      const minStart = curClip ? Math.max(0, (Number(curEndSec) || sec) - 0.05) : sec + 0.001;
      let best = null;
      for (const it of list) {
        if (!it || it.mediaKind !== "video" || !it.path) continue;
        if (curClip && it === curClip) continue;
        const st = Number(it.timelineStartSec) || 0;
        if (st < minStart || st > maxStart) continue;
        if (!best || st < best.startSec) {
          best = {
            clipId: "pv:" + (it.shotId || it.path) + "@" + st.toFixed(3),
            url: mediaUrlOf(it.path),
            sourceInSec: Math.max(0, Number(it.sourceInSec) || 0),
            startSec: st,
          };
        }
      }
      return best ? { clipId: best.clipId, url: best.url, sourceInSec: best.sourceInSec } : null;
    }
    if (!tl || !Array.isArray(tl.tracks) || !Array.isArray(tl.clips)) return null;
    const vTrackOrder = new Map();
    let orderIdx = 0;
    for (const tr of tl.tracks) {
      if (tr && tr.kind === "video" && tr.visible !== false) {
        vTrackOrder.set(tr.id, orderIdx++);
      }
    }
    if (!vTrackOrder.size) return null;
    const minStart = curClip ? Math.max(0, (Number(curEndSec) || sec) - 0.05) : sec + 0.001;
    let best = null;
    for (const c of tl.clips) {
      if (!c || !vTrackOrder.has(c.trackId) || !c.path) continue;
      if (curClip && c.id === curClip.id) continue;
      if (c.kind === "image" || isImgPath(c.path)) continue;
      const st = Number(c.timelineStartSec) || 0;
      if (st < minStart || st > maxStart) continue;
      const trIdx = vTrackOrder.get(c.trackId);
      if (!best || st < best.startSec - 0.0005 || (Math.abs(st - best.startSec) <= 0.0005 && trIdx < best.trIdx)) {
        best = { clip: c, startSec: st, trIdx };
      }
    }
    if (!best) return null;
    const nextC = best.clip;
    if (curClip && curClip.path && nextC.path === curClip.path) {
      const curSpd = normSpeed(curClip.speed);
      const nextSpd = normSpeed(nextC.speed);
      const curDur = Math.max(0.05, Number(curClip.durationSec) || 0);
      const curEndSrc = (Number(curClip.sourceInSec) || 0) + curDur * curSpd;
      const nextSrcIn = Math.max(0, Number(nextC.sourceInSec) || 0);
      if (Math.abs(curSpd - nextSpd) <= 0.001 && Math.abs(curEndSrc - nextSrcIn) <= 0.08) {
        return null;
      }
    }
    return {
      clipId: nextC.id || "",
      url: mediaUrlOf(nextC.path),
      sourceInSec: Math.max(0, Number(nextC.sourceInSec) || 0),
    };
  }

  function preloadUpcomingVideo(nextCand) {
    if (!nextCand || !nextCand.url || nle.pendingVideoSlot >= 0 || nle.holdingVideoSlot >= 0) return;
    const slots = getMonitorVideoSlots();
    if (slots.length < 2) return;
    const standbyIdx = nle.activeVideoSlot === 1 ? 0 : 1;
    const standbyVid = slots[standbyIdx];
    if (!standbyVid) return;
    const key = `${nextCand.clipId || ""}|${nextCand.url}|${nextCand.sourceInSec.toFixed(3)}`;
    if (standbyVid.dataset.preloadKey === key && standbyVid.dataset.src === nextCand.url) return;
    standbyVid.dataset.preloadKey = key;
    standbyVid.dataset.preloadClipKey = nextCand.clipId || "";
    standbyVid.dataset.slotRole = "preload";
    standbyVid.dataset.wantPlay = "0";
    standbyVid.muted = true;
    try { standbyVid.pause(); } catch (_) {}
    setVideoSlotVisualState(standbyVid, "back", 0);
    seekVideoSafely(standbyVid, nextCand.url, nextCand.sourceInSec, false);
  }

  function stopPlayback() {
    nle.playing = false;
    nle.playStopAtSec = null;
    if (nle.rafId) {
      cancelAnimationFrame(nle.rafId);
      nle.rafId = 0;
    }
    if (nle.bgTimerId) {
      clearInterval(nle.bgTimerId);
      nle.bgTimerId = 0;
    }
    for (const vid of getMonitorVideoSlots()) {
      vid.dataset.wantPlay = "0";
      try { vid.pause(); } catch (_) {}
    }
    for (const a of nle.audioEls.values()) { try { a.pause(); } catch (_) {} }
    syncPlayBtnUi();
  }

  function effectiveTimelineTotalSec(tl, chapter) {
    const base = Math.max(0, C().timelineDurationSec(tl));
    if (!chapter || !C().collectTimelinePrevizTracks) return base;
    const pv = C().collectTimelinePrevizTracks(chapter, tl);
    return pv && (pv.has3d || pv.hasSketch) ? Math.max(base, Number(pv.maxEndSec) || 0) : base;
  }

  function syncMonitorAt(sec, opts) {
    const ctx = nle.ctxRef;
    if (!ctx || !ctx.chapter) return;
    if (nle.playing && !(opts && opts.fromClock)) {
      nle.playAnchorSec = Math.max(0, Number(sec) || 0);
      nle.playAnchorPerfMs = performance.now();
      nle.lastClockTickMs = nle.playAnchorPerfMs;
    }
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
    const canvas3d = document.getElementById("drNle3dCanvas") || nle.live3dCanvas;
    const sbEl = document.getElementById("drNleSbOverlay");
    const emptyEl = document.getElementById("drNleEmpty");
    const subEl = document.getElementById("drNleSub");
    const tcEl = document.getElementById("drNleTc");
    const phEl = document.getElementById("drNlePlayhead");

    if (tcEl) {
      const total = effectiveTimelineTotalSec(tl, ctx.chapter);
      tcEl.textContent = `${C().fmtTc(sec, tl.fps || 24)} / ${C().fmtTc(total, tl.fps || 24)}`;
    }
    const fsSeekEl = document.getElementById("drNleFsSeek");
    const fsTcEl = document.getElementById("drNleFsTc");
    if (fsSeekEl || fsTcEl) {
      const total = effectiveTimelineTotalSec(tl, ctx.chapter);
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

    const pvBadgeEl = document.getElementById("drNlePrevizBadge");
    const pvDataMon = C().collectTimelinePrevizTracks ? C().collectTimelinePrevizTracks(ctx.chapter, tl) : null;
    const pvActiveMode = pvDataMon ? pvDataMon.effectiveActiveMode : "none";
    const pvHit = (pvActiveMode !== "none" && C().resolvePrevizItemAt)
      ? C().resolvePrevizItemAt(pvDataMon, pvActiveMode, sec)
      : null;

    let sbMode = vClip && isStoryboardClip(vClip, ctx.chapter);
    if (pvHit) {
      const pvPrefix = pvHit.mode === "3d" ? "🧊 3D 预演" : "✎ 漫画预演";
      if (pvBadgeEl) {
        pvBadgeEl.style.display = "inline-flex";
        pvBadgeEl.className = `dr-nle-previz-badge kind-${pvHit.mode}`;
        pvBadgeEl.textContent = `${pvPrefix} · ${pvHit.label || pvHit.shotCode || ""}`;
      }
      if (emptyEl) emptyEl.style.display = "none";
      if (pvHit.mediaKind === "video" && pvHit.path) {
        if (canvas3d) canvas3d.style.display = "none";
        if (imgEl) { imgEl.style.display = "none"; imgEl.style.opacity = "1"; }
        if (sbEl) { sbEl.style.display = "none"; sbEl.innerHTML = ""; }
        const url = mediaUrlOf(pvHit.path);
        const pvSpeed = normSpeed(pvHit.speed);
        const pvTargetT = Math.max(0, (Number(pvHit.sourceInSec) || 0) + (sec - (Number(pvHit.timelineStartSec) || 0)) * pvSpeed);
        presentMonitorVideo({
          url,
          targetT: pvTargetT,
          speed: pvSpeed,
          muted: true,
          volume: 0,
          fadeAlpha: 1,
          shouldPlay: nle.playing,
          clipKey: "pv:" + (pvHit.shotId || pvHit.path),
        });
        preloadUpcomingVideo(findNextUpcomingVideo(tl, pvDataMon, pvActiveMode, sec, pvHit, Number(pvHit.timelineEndSec) || sec));
        sbMode = false;
      } else if (pvHit.mediaKind === "3d_live" && pvHit.glbPath) {
        const sh3d = (ctx.chapter && Array.isArray(ctx.chapter.shots))
          ? ctx.chapter.shots.find((s) => s && s.id === pvHit.shotId)
          : null;
        const curShade3d = (pvDataMon && pvDataMon.state && pvDataMon.state.shadeMode3d) || "shaded";
        const shadeLbl = curShade3d === "clay" ? "白模" : curShade3d === "wire" ? "线框" : curShade3d === "depth" ? "深度" : "原色";
        const pvSpeed = normSpeed(pvHit.speed);
        const localSec3d = Math.max(0, (Number(pvHit.sourceInSec) || 0) + (sec - (Number(pvHit.timelineStartSec) || 0)) * pvSpeed);
        if (pvBadgeEl) {
          const subHit = (sh3d && C().getSubShotAtTime) ? C().getSubShotAtTime(sh3d, localSec3d) : null;
          pvBadgeEl.textContent = `🧊 3D 预演 · ${shadeLbl} · ${pvHit.shotCode || ""}${subHit && subHit.order ? ` #${subHit.order}` : ""}`;
        }
        hideAllMonitorVideos();
        if (sbEl) { sbEl.style.display = "none"; sbEl.innerHTML = ""; }
        const curAr = nle.aspectOverride || tl.aspectRatio || (ctx.project && ctx.project.look && ctx.project.look.aspectRatio) || "16:9";
        let liveReady = false;
        if (sh3d && canvas3d && window.MTDirectorPreviz && typeof window.MTDirectorPreviz.createLive3dPlayer === "function") {
          if (!nle.live3dPlayer) {
            nle.live3dPlayer = window.MTDirectorPreviz.createLive3dPlayer({ canvas: canvas3d, aspectRatio: curAr });
          }
          const r3d = nle.live3dPlayer.renderShotAt({
            workId: ctx.project && ctx.project.id,
            shot: sh3d,
            localSec: localSec3d,
            aspectRatio: curAr,
            shadeMode: curShade3d,
            onReady: () => {
              if (nle.ctxRef === ctx) syncMonitorAt(nle.playheadSec, { fromClock: true });
            },
          });
          liveReady = !!(r3d && r3d.ready);
        }
        if (liveReady && canvas3d) {
          canvas3d.style.display = "block";
          if (imgEl) { imgEl.style.display = "none"; imgEl.style.opacity = "1"; }
        } else {
          if (canvas3d) canvas3d.style.display = "none";
          if (pvHit.path && imgEl) {
            imgEl.style.display = "block";
            imgEl.style.opacity = "1";
            const url = mediaUrlOf(pvHit.path);
            if (imgEl.dataset.src !== url) { imgEl.src = url; imgEl.dataset.src = url; }
          } else if (imgEl) {
            imgEl.style.display = "none"; imgEl.style.opacity = "1";
          }
        }
        sbMode = false;
      } else if (pvHit.mediaKind === "image" && pvHit.path) {
        if (canvas3d) canvas3d.style.display = "none";
        hideAllMonitorVideos();
        if (sbEl) { sbEl.style.display = "none"; sbEl.innerHTML = ""; }
        if (imgEl) {
          imgEl.style.display = "block";
          imgEl.style.opacity = "1";
          const url = mediaUrlOf(pvHit.path);
          if (imgEl.dataset.src !== url) { imgEl.src = url; imgEl.dataset.src = url; }
        }
        sbMode = false;
      } else {
        // 3D 已建模但尚未出图/视频
        if (canvas3d) canvas3d.style.display = "none";
        hideAllMonitorVideos();
        if (imgEl) { imgEl.style.display = "none"; imgEl.style.opacity = "1"; }
        if (sbEl) {
          sbEl.innerHTML = "";
          sbEl.style.display = "flex";
          sbEl.appendChild(el("div", "dr-nle-sb-badge", `${pvPrefix} · ${pvHit.shotCode || ""}`));
          sbEl.appendChild(el("div", "dr-nle-sb-title", "3D 白模已建模（尚未出图或渲染视频）"));
          sbEl.appendChild(el("div", "dr-nle-sb-desc", "请在 3D 预演弹窗中出图/录制预演视频，此处将自动实时对轨播放。"));
        }
        sbMode = false;
      }
    } else {
      if (canvas3d) canvas3d.style.display = "none";
      if (pvBadgeEl) pvBadgeEl.style.display = "none";
      if (vClip && vClip.path) {
        if (emptyEl) emptyEl.style.display = "none";
        const isImg = vClip.kind === "image" || isImgPath(vClip.path);
        const fadeLocalSec = Math.max(0, sec - (Number(vClip.timelineStartSec) || 0));
        const fadeAlpha = C().evaluateClipFadeOpacity ? C().evaluateClipFadeOpacity(vClip, fadeLocalSec) : 1;
        if (isImg) {
          hideAllMonitorVideos();
          if (imgEl) {
            imgEl.style.display = "block";
            imgEl.style.opacity = String(fadeAlpha);
            const url = mediaUrlOf(vClip.path);
            if (imgEl.dataset.src !== url) { imgEl.src = url; imgEl.dataset.src = url; }
          }
        } else {
          if (imgEl) { imgEl.style.display = "none"; imgEl.style.opacity = "1"; }
          const url = mediaUrlOf(vClip.path);
          const speed = normSpeed(vClip.speed);
          const rawTargetT = Math.max(0, (Number(vClip.sourceInSec) || 0) + (sec - (Number(vClip.timelineStartSec) || 0)) * speed);
          const fps = Math.max(1, Number(tl.fps) || 24);
          const srcOutCap = Number(vClip.sourceOutSec) > 0 ? Math.max(0, Number(vClip.sourceOutSec) - 1 / fps) : rawTargetT;
          const targetT = holdAtEnd ? Math.min(rawTargetT, srcOutCap) : rawTargetT;
          const vLocalSec = Math.max(0, sec - (Number(vClip.timelineStartSec) || 0));
          const vTrVol = numOr(trackById.get(vClip.trackId)?.volume, 1);
          const vClipVol = C().evaluateClipVolumeAt(vClip, vLocalSec);
          const vEff = Math.max(0, Math.min(1, vClipVol * vTrVol));
          const vMuted = !!trackById.get(vClip.trackId)?.muted || !!vClip.muted || vEff <= 0.0005;
          presentMonitorVideo({
            url,
            targetT,
            speed,
            muted: vMuted,
            volume: vEff,
            fadeAlpha,
            shouldPlay: nle.playing,
            clipKey: vClip.id || url,
          });
          const vClipEnd = (Number(vClip.timelineStartSec) || 0) + Math.max(0.05, Number(vClip.durationSec) || 0);
          preloadUpcomingVideo(findNextUpcomingVideo(tl, pvDataMon, "none", sec, vClip, vClipEnd));
        }
      } else {
        hideAllMonitorVideos();
        if (imgEl) { imgEl.style.display = "none"; imgEl.style.opacity = "1"; }
        if (emptyEl) emptyEl.style.display = sbMode ? "none" : "flex";
        if (pvActiveMode === "none") {
          preloadUpcomingVideo(findNextUpcomingVideo(tl, pvDataMon, "none", sec, null, sec));
        }
      }
    }

    // 未生成视频段落：实时叠加当前激活分镜文字卡，方便对准音频调时
    if (sbEl && !pvHit) {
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
      if (!nle.showPreviewNotes) {
        subEl.innerHTML = "";
        subEl.style.display = "none";
      } else {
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
                softRefreshCurrentNle({ selectionOnly: true });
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
    // 实时高亮对轨歌词条与乐器轨中当前播放片段
    document.querySelectorAll(".dr-nle-lyric-cue[data-start-sec], .dr-nle-lyric-word[data-start-sec], .dr-nle-inst-cue[data-start-sec]").forEach((cueEl) => {
      const cs = Number(cueEl.dataset.startSec);
      const ce = Number(cueEl.dataset.endSec);
      cueEl.classList.toggle("is-active", Number.isFinite(cs) && Number.isFinite(ce) && sec >= cs && sec < ce);
    });

    // 预览区底部居中歌词字幕（支持 v1.0 句级 & v1.1 词级卡拉OK高亮）
    const pvLyrEl = document.getElementById("drNleLyricsOverlay");
    if (pvLyrEl) {
      if (!nle.showPreviewLyrics) {
        pvLyrEl.style.display = "none";
        pvLyrEl.dataset.cueSig = "";
      } else {
        const activeLines = [];
        for (const c of tl.clips || []) {
          if (!c || c.kind !== "audio") continue;
          const tr = trackById.get(c.trackId);
          if (!tr || tr.visible === false || tr.showLyrics === false) continue;
          const ovSt = overlayBaseOf(c);
          const ovEd = ovSt + Math.max(0.05, Number(c.durationSec) || 0);
          if (sec < Math.max(0, ovSt) || sec >= ovEd) continue;
          const vInfo = resolveClipVocalInfo(c, ctx.project, ctx.chapter);
          if (!vInfo || !Array.isArray(vInfo.cues) || !vInfo.cues.length) continue;
          const proj = C().projectClipLyricsToTimeline ? C().projectClipLyricsToTimeline(c, vInfo.cues) : [];
          for (const qc of proj) {
            if (sec >= qc.timelineStartSec && sec < qc.timelineEndSec) {
              activeLines.push({ clipId: c.id, cue: qc });
            }
          }
        }
        if (!activeLines.length) {
          pvLyrEl.style.display = "none";
          pvLyrEl.dataset.cueSig = "";
        } else {
          const sig = activeLines.map((x) => `${x.clipId}:${x.cue.id}:${x.cue.timelineStartSec}:${x.cue.text}`).join("|");
          if (pvLyrEl.dataset.cueSig !== sig) {
            pvLyrEl.dataset.cueSig = sig;
            pvLyrEl.innerHTML = "";
            activeLines.forEach(({ cue: qc }) => {
              const hasWords = Array.isArray(qc.words) && qc.words.length > 0;
              const lineText = String(qc.text || "").replace(/\r?\n+/g, " ").trim();
              const lineEl = el("div", "dr-nle-pv-line" + (hasWords ? " has-words" : ""), hasWords ? "" : lineText);
              if (hasWords) {
                qc.words.forEach((w) => {
                  const wordText = String(w.text || "").replace(/\r?\n+/g, " ");
                  const wEl = el("span", "dr-nle-pv-word" + (w.accent ? " is-accent" : ""), wordText);
                  wEl.dataset.startSec = String(w.timelineStartSec);
                  wEl.dataset.endSec = String(w.timelineEndSec);
                  lineEl.appendChild(wEl);
                });
              }
              pvLyrEl.appendChild(lineEl);
            });
          }
          pvLyrEl.style.display = "flex";
          const availW = Math.max(120, (pvLyrEl.clientWidth || 0) - 24);
          if (pvLyrEl.clientWidth > 0) {
            pvLyrEl.querySelectorAll(".dr-nle-pv-line").forEach((lineEl) => {
              lineEl.style.transform = "";
              const sw = lineEl.scrollWidth || 0;
              if (sw > availW + 1) {
                lineEl.style.transform = `scale(${Math.max(0.55, availW / sw).toFixed(4)})`;
              }
            });
          }
          pvLyrEl.querySelectorAll(".dr-nle-pv-word[data-start-sec]").forEach((wEl) => {
            const ws = Number(wEl.dataset.startSec);
            const we = Number(wEl.dataset.endSec);
            const isAct = Number.isFinite(ws) && Number.isFinite(we) && sec >= ws && sec < we;
            const isPast = Number.isFinite(we) && sec >= we;
            wEl.classList.toggle("is-active", isAct);
            wEl.classList.toggle("is-past", !isAct && isPast);
          });
        }
      }
    }
  }

  function startPlayback() {
    const ctx = nle.ctxRef;
    if (!ctx || !ctx.chapter) return;
    const tl = ensureTimeline(ctx.chapter, ctx.project);
    const total = effectiveTimelineTotalSec(tl, ctx.chapter);
    if (total <= 0) return;
    if (nle.playheadSec >= total - 0.05) nle.playheadSec = 0;
    nle.playing = true;
    const startNow = performance.now();
    nle.playAnchorSec = nle.playheadSec;
    nle.playAnchorPerfMs = startNow;
    nle.lastClockTickMs = startNow;
    nle.lastTs = startNow;

    const stepClock = (fromInterval) => {
      if (!nle.playing) return;
      const now = performance.now();
      // 前台 rAF 正常工作时不让后台定时器重复刷新
      if (fromInterval && (now - nle.lastClockTickMs) < 60) return;
      nle.lastClockTickMs = now;
      nle.lastTs = now;
      nle.playheadSec = nle.playAnchorSec + Math.max(0, (now - nle.playAnchorPerfMs) / 1000);
      const stopCap = (Number.isFinite(nle.playStopAtSec) && nle.playStopAtSec > 0) ? Math.min(total, nle.playStopAtSec) : total;
      if (nle.playheadSec >= stopCap) {
        nle.playheadSec = stopCap;
        nle.playStopAtSec = null;
        stopPlayback();
        syncMonitorAt(nle.playheadSec, { fromClock: true });
        return;
      }
      syncMonitorAt(nle.playheadSec, { autoFollow: !fromInterval, fromClock: true });
    };

    const tick = () => {
      if (!nle.playing) return;
      stepClock(false);
      if (nle.playing) nle.rafId = requestAnimationFrame(tick);
    };
    if (nle.bgTimerId) { clearInterval(nle.bgTimerId); nle.bgTimerId = 0; }
    // 窗口失焦 / 后台挂起时由真实时间锚点驱动，避免 rAF 降频后回跳暂停
    nle.bgTimerId = setInterval(() => stepClock(true), 80);
    syncPlayBtnUi();
    syncMonitorAt(nle.playheadSec, { fromClock: true });
    nle.rafId = requestAnimationFrame(tick);
  }

  function playTimelineRange(startSec, endSec) {
    const s = Math.max(0, Number(startSec) || 0);
    const e = Math.max(s + 0.1, Number(endSec) || (s + 2));
    stopPlayback();
    nle.playheadSec = s;
    nle.playStopAtSec = e;
    syncMonitorAt(s, { autoFollow: true });
    startPlayback();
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
    return !!runOp({ type: "delete_gap", trackId: g.trackId, startSec: g.startSec, endSec: g.endSec, syncLock: !!nle.audioSyncLock });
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
      runOp({ type: ripple ? "ripple_delete" : "delete_clip", clipId: ids[0], syncLock: !!nle.audioSyncLock });
    } else {
      runOp({ type: ripple ? "ripple_delete_clips" : "delete_clips", clipIds: ids, syncLock: !!nle.audioSyncLock });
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
          softRefreshCurrentNle({ selectionOnly: true });
        }
      } else if ((e.key === "f" || e.key === "F") && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (hasBlockingOverlay()) return;
        e.preventDefault();
        setNleFullscreen(!nle.fullscreen);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
        if (nle.selectedClipId) { e.preventDefault(); duplicateSelected(); }
      } else if (e.key === "v" || e.key === "V") { nle.tool = "select"; softRefreshCurrentNle({ skipInspector: true, skipMonitor: true }); }
      else if (e.key === "b" || e.key === "B") { nle.tool = "razor"; softRefreshCurrentNle({ skipInspector: true, skipMonitor: true }); }
      else if (e.key === "s" || e.key === "S") { e.preventDefault(); splitAtPlayhead(); }
      else if (e.key === "n" || e.key === "N") { nle.snap = !nle.snap; softRefreshCurrentNle({ skipTimeline: true, skipInspector: true, skipMonitor: true }); }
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

  function buildMediaTile({ item, badge, durationSec, isAudio, mediaPath, onQuickAdd, onDoubleAdd, onClick, multiCount, isExpanded, isSelectedTake, extraDragPayload, allowTimelineAdd = true, ctx }) {
    const canAdd = allowTimelineAdd !== false;
    const hasMulti = Number(multiCount) > 1;
    const tile = el(
      "div",
      "dr-nle-tile" +
        (canAdd ? "" : " is-ref-only") +
        (hasMulti ? " has-multi-takes" : "") +
        (isExpanded ? " is-expanded" : "") +
        (isSelectedTake ? " is-selected-take" : ""),
    );
    tile.draggable = canAdd || !!mediaPath;
    if (mediaPath) tile.dataset.mediaPath = mediaPath;
    tile.title = !canAdd
      ? `${item.label}\n参考图像（仅预览参考，不可拖入视频剪辑）`
      : hasMulti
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
    if (mediaPath) {
      const pv = el("button", "dr-nle-tile-btn", "👁");
      pv.type = "button";
      pv.title = "预览文件";
      pv.onclick = (e) => {
        e.stopPropagation();
        if (ST() && typeof ST().peekMediaFile === "function") ST().peekMediaFile(mediaPath, ctx && ctx.project, ctx && ctx.notify, { name: item.label || "" });
        else if (typeof window.openFilePeek === "function") window.openFilePeek(mediaPath);
      };
      acts.appendChild(pv);
    }
    if (canAdd) {
      const addB = el("button", "dr-nle-tile-btn pri", "+");
      addB.type = "button";
      addB.title = item.addTitle || "加入时间轴";
      addB.onclick = (e) => { e.stopPropagation(); onQuickAdd && onQuickAdd(); };
      acts.appendChild(addB);
    }
    thumb.appendChild(acts);

    const name = el("div", "dr-nle-tile-name", item.label || "未命名");
    tile.append(thumb, name);

    if (typeof onClick === "function") {
      tile.addEventListener("click", (e) => {
        if (e.target && e.target.closest && e.target.closest("button")) return;
        onClick(e);
      });
    }
    tile.addEventListener("dblclick", () => {
      if (!canAdd) {
        if (mediaPath) {
          if (ST() && typeof ST().peekMediaFile === "function") ST().peekMediaFile(mediaPath, ctx && ctx.project, ctx && ctx.notify, { name: item.label || "", promptInfo: item.promptInfo || null });
          else if (typeof window.openFilePeek === "function") window.openFilePeek(mediaPath);
        }
        return;
      }
      onDoubleAdd ? onDoubleAdd() : (onQuickAdd && onQuickAdd());
    });
    tile.addEventListener("contextmenu", (ev) => {
      if (!ST() || typeof ST().openContextMenu !== "function") return;
      ST().openContextMenu(ev, [
        { header: item.label || "素材" },
        canAdd ? { label: "加入时间轴", onClick: () => (onQuickAdd && onQuickAdd()) } : null,
        mediaPath ? {
          label: "预览文件",
          onClick: () => {
            if (ST() && typeof ST().peekMediaFile === "function") ST().peekMediaFile(mediaPath, ctx && ctx.project, ctx && ctx.notify, { name: item.label || "", promptInfo: item.promptInfo || null });
            else if (typeof window.openFilePeek === "function") window.openFilePeek(mediaPath);
          },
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
      ensureNativeDragEndHook();
      const eng = window.MTDirectorEngine;
      const workId = (ctx && ctx.project && ctx.project.id) || "";
      if (!canAdd) {
        if (mediaPath && eng && typeof eng.startNativeFileDrag === "function") {
          e.preventDefault();
          e.stopPropagation();
          eng.startNativeFileDrag(mediaPath, { workId, source: "nle-ref" });
          return;
        }
        e.preventDefault();
        return;
      }
      const clipPath = extraDragPayload && extraDragPayload.clipPath !== undefined ? extraDragPayload.clipPath : (mediaPath || "");
      const liveDur = clipPath ? (getKnownMediaDuration(clipPath, null) || Number(durationSec) || 0) : (Number(durationSec) || 3);
      nle.draggingBinItem = Object.assign({
        kind: item.kind,
        path: clipPath,
        label: item.label || "片段",
        durationSec: liveDur > 0 ? liveDur : 3,
        sourceDurationSec: (isAudio || (item.kind === "video" && clipPath && isVidPath(clipPath))) && liveDur > 0 ? liveDur : 0,
        fromShotId: item.fromShotId || "",
        defaultTrackId: item.defaultTrackId || (isAudio ? "a1" : "v1"),
        isVocal: item.isVocal,
        lyricsText: item.lyricsText,
        lyricsCues: item.lyricsCues,
        lyricsAligned: item.lyricsAligned,
      }, extraDragPayload || {});
      tile.classList.add("is-dragging");
      document.querySelectorAll(".dr-nle-inner").forEach((n) => n.classList.add("is-dragging"));
      if (clipPath && eng && typeof eng.startNativeFileDrag === "function") {
        e.preventDefault();
        e.stopPropagation();
        if (eng.startNativeFileDrag(clipPath, { workId, source: "nle-bin" })) {
          return;
        }
      }
      if (e.dataTransfer) {
        try {
          e.dataTransfer.effectAllowed = "copy";
          e.dataTransfer.setData("application/x-mtnode-dr-clip", JSON.stringify(nle.draggingBinItem));
          e.dataTransfer.setData("text/plain", item.label || "clip");
        } catch (_) {}
      }
    });
    tile.addEventListener("dragend", clearNleDragUi);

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

    if (nle.selectedMarkerKey && !ids.size && !nle.selectedGap) {
      const mStruct = C().collectTimelineAudioStructure ? C().collectTimelineAudioStructure(tl, chapter, project) : { markers: [] };
      const selMrk = (mStruct.markers || []).find((m) => markerKeyOf(m) === nle.selectedMarkerKey) || null;
      if (selMrk) {
        const km = (C().AUDIO_MARKER_KINDS || []).find((k) => k.id === selMrk.kind) || { label: selMrk.kind || "标针", color: "#f87171" };
        const beatCfg = C().resolveTimelineBeatConfig ? C().resolveTimelineBeatConfig(tl, chapter, project) : null;
        const sec = el("div", "dr-sec");
        sec.dataset.markerInspector = "1";
        const hd = el("div", "dr-row dr-between");
        hd.style.marginBottom = "8px";
        const hdLt = el("div", "dr-row-nw");
        hdLt.style.gap = "6px";
        const dot = document.createElement("span");
        dot.style.cssText = `width:8px;height:8px;border-radius:50%;background:${km.color};display:inline-block;flex:0 0 auto;`;
        hdLt.append(dot, el("span", "dr-lbl", "标针详情"));
        const srcBadge = el("span", "dr-mu", selMrk.source === "asset" ? "音频资产标针" : "时间轴标针");
        hd.append(hdLt, srcBadge);
        sec.appendChild(hd);

        const kv = el("div", "dr-kv");
        kv.style.alignItems = "start";
        kv.appendChild(el("span", "dr-mu", "时间 (s)"));
        const tWrap = el("div", "dr-col");
        tWrap.style.gap = "2px";
        const tInp = el("input", "dr-input sm dr-mono");
        tInp.type = "number"; tInp.step = "0.001"; tInp.min = "0";
        tInp.value = String(C().round3(Number(selMrk.timeSec) || 0));
        tWrap.appendChild(tInp);
        if (beatCfg && C().formatBarBeat) {
          tWrap.appendChild(el("span", "dr-mu dr-mono", `拍位 ${C().formatBarBeat(selMrk.timeSec, beatCfg)}`));
        }
        kv.appendChild(tWrap);

        kv.appendChild(el("span", "dr-mu", "类型"));
        const kSel = el("select", "dr-select sm");
        (C().AUDIO_MARKER_KINDS || []).forEach((k) => {
          const o = el("option", "", k.label);
          o.value = k.id;
          if (selMrk.kind === k.id) o.selected = true;
          kSel.appendChild(o);
        });
        kv.appendChild(kSel);

        kv.appendChild(el("span", "dr-mu", "内容 / 名称"));
        const lTa = makeAutoTa("dr-textarea sm dr-auto-ta", {
          rows: 3,
          value: selMrk.label || "",
          placeholder: "输入标针说明内容…",
        });
        kv.appendChild(lTa);

        kv.appendChild(el("span", "dr-mu", "乐器 / 备注"));
        const iInp = el("input", "dr-input sm");
        iInp.value = selMrk.instrument || "";
        iInp.placeholder = "可选，如 kick / piano / snare";
        kv.appendChild(iInp);
        sec.appendChild(kv);

        const acts = el("div", "dr-row");
        acts.style.cssText = "gap:6px;flex-wrap:wrap;margin-top:10px;";
        const saveBtn = el("button", "dr-btn pri sm", "保存修改");
        saveBtn.type = "button";
        saveBtn.onclick = () => mutateMarker(ctx, selMrk, "update", {
          timeSec: Number(tInp.value),
          kind: kSel.value,
          label: lTa.value,
          instrument: iInp.value,
        });
        const jumpBtn = el("button", "dr-btn sm", "跳转至此");
        jumpBtn.type = "button";
        jumpBtn.onclick = () => {
          nle.playheadSec = Number(selMrk.timeSec) || 0;
          syncMonitorAt(nle.playheadSec);
        };
        const delBtn = el("button", "dr-btn sm bad", "删除标针");
        delBtn.type = "button";
        delBtn.onclick = () => mutateMarker(ctx, selMrk, "delete");
        acts.append(saveBtn, jumpBtn, delBtn);
        sec.appendChild(acts);
        inspBd.appendChild(sec);
        return;
      }
      nle.selectedMarkerKey = "";
    }

    if (nle.selectedLyricCue && !ids.size && !nle.selectedGap && !nle.selectedMarkerKey && !nle.selectedInstCue) {
      const refClip = (tl.clips || []).find((c) => c && c.id === nle.selectedLyricCue.clipId);
      const vInfo = refClip ? resolveClipVocalInfo(refClip, project, chapter) : { cues: [], asset: null };
      const rawCue = vInfo.cues.find((x) => x && x.id === nle.selectedLyricCue.cueId);
      if (refClip && rawCue) {
        const spd = normSpeed(refClip.speed);
        const tlStBase = overlayBaseOf(refClip);
        const srcInBase = Number(refClip.sourceInSec) || 0;
        const toTl = (srcSec) => C().round3(tlStBase + (Number(srcSec) - srcInBase) / spd);
        const toSrc = (tlSec) => C().round3(Math.max(0, srcInBase + (Number(tlSec) - tlStBase) * spd));
        const curTlSt = toTl(rawCue.startSec);
        const curTlEd = toTl(rawCue.endSec);
        const cat = C().collectTimelineAudioRefItems ? C().collectTimelineAudioRefItems(tl, chapter, project) : { lyrics: [] };
        const catHit = cat.lyrics.find((x) => x.clipId === refClip.id && x.id === rawCue.id);
        const refTok = catHit ? catHit.token : (C().formatAudioRefToken ? C().formatAudioRefToken("lyric", 1, rawCue.text) : `@词「${rawCue.text}」`);

        const sec = el("div", "dr-sec");
        sec.dataset.lyricInspector = "1";
        const hd = el("div", "dr-row dr-between");
        hd.style.marginBottom = "8px";
        const hdRt = el("div", "dr-row");
        hdRt.style.gap = "6px";
        const statusEl = el("span", "dr-mu", "自动保存");
        statusEl.style.fontSize = "11px";
        hdRt.append(statusEl, el("span", "dr-mu dr-mono", catHit ? `#${catHit.index}` : "对轨歌词"));
        hd.append(el("span", "dr-lbl", "歌词句编辑"), hdRt);
        sec.appendChild(hd);

        const kv = el("div", "dr-kv");
        kv.style.alignItems = "start";
        kv.appendChild(el("span", "dr-mu", "歌词内容"));
        const txtTa = makeAutoTa("dr-textarea sm dr-auto-ta", { rows: 3, value: rawCue.text || "", placeholder: "输入歌词内容…" });
        kv.appendChild(txtTa);

        kv.appendChild(el("span", "dr-mu", "起始 (s)"));
        const sRow = el("div", "dr-row"); sRow.style.gap = "4px";
        const sInp = el("input", "dr-input sm dr-mono"); sInp.type = "number"; sInp.step = "0.05"; sInp.min = "0"; sInp.style.flex = "1"; sInp.value = String(curTlSt);
        const sPhB = el("button", "dr-btn xs", "播放头"); sPhB.type = "button"; sPhB.title = "设为当前播放头位置";
        sRow.append(sInp, sPhB);
        kv.appendChild(sRow);

        kv.appendChild(el("span", "dr-mu", "终止 (s)"));
        const eRow = el("div", "dr-row"); eRow.style.gap = "4px";
        const eInp = el("input", "dr-input sm dr-mono"); eInp.type = "number"; eInp.step = "0.05"; eInp.min = "0"; eInp.style.flex = "1"; eInp.value = String(curTlEd);
        const ePhB = el("button", "dr-btn xs", "播放头"); ePhB.type = "button"; ePhB.title = "设为当前播放头位置";
        eRow.append(eInp, ePhB);
        kv.appendChild(eRow);

        const durVal = el("span", "dr-mono", `${Math.max(0, curTlEd - curTlSt).toFixed(2)}s`);
        const updDurLbl = () => { durVal.textContent = `${Math.max(0, (Number(eInp.value) || 0) - (Number(sInp.value) || 0)).toFixed(2)}s`; };

        let undoPushed = false;
        const commitLyricAutoSave = (opts) => {
          const flush = !!(opts && opts.flush);
          const newText = txtTa.value.trim();
          const nTlSt = Number(sInp.value);
          const nTlEd = Number(eInp.value);
          if (!newText) { statusEl.textContent = "歌词不能为空"; return false; }
          if (!Number.isFinite(nTlSt) || !Number.isFinite(nTlEd) || nTlSt < 0) {
            statusEl.textContent = "请输入有效时间";
            return false;
          }
          if (nTlEd <= nTlSt + 0.02) { statusEl.textContent = "终止须大于起始"; return false; }

          const curTl = ensureTimeline(chapter, project);
          const liveClip = (curTl.clips || []).find((c) => c && c.id === refClip.id);
          const liveInfo = liveClip ? resolveClipVocalInfo(liveClip, project, chapter) : null;
          if (!liveClip || !liveInfo || !Array.isArray(liveInfo.cues)) return false;

          const liveSpd = normSpeed(liveClip.speed);
          const liveBase = overlayBaseOf(liveClip);
          const liveSrcIn = Number(liveClip.sourceInSec) || 0;
          const liveToSrc = (tlSec) => C().round3(Math.max(0, liveSrcIn + (Number(tlSec) - liveBase) * liveSpd));
          const nextSrcSt = liveToSrc(nTlSt);
          const nextSrcEd = liveToSrc(nTlEd);
          const nextCues = liveInfo.cues.map((x) => {
            if (!x || x.id !== rawCue.id) return x;
            const upd = Object.assign({}, x, { text: newText, startSec: nextSrcSt, endSec: nextSrcEd });
            // 若词级时间超出新范围则一并按比例映射
            if (Array.isArray(x.words) && x.words.length) {
              const oldSpan = Math.max(0.01, (Number(x.endSec) || nextSrcEd) - (Number(x.startSec) || nextSrcSt));
              const newSpan = Math.max(0.01, nextSrcEd - nextSrcSt);
              upd.words = x.words.map((w) => Object.assign({}, w, {
                startSec: C().round3(nextSrcSt + ((Number(w.startSec) - Number(x.startSec)) / oldSpan) * newSpan),
                endSec: C().round3(nextSrcSt + ((Number(w.endSec) - Number(x.startSec)) / oldSpan) * newSpan),
              }));
            }
            return upd;
          }).sort((a, b) => a.startSec - b.startSec);

          const srcDur = Number(liveClip.sourceDurationSec) > 0 ? Number(liveClip.sourceDurationSec) : undefined;
          const vRes = C().validateLyricsCues ? C().validateLyricsCues(nextCues, srcDur) : { ok: true, cues: nextCues };
          if (!vRes.ok) { statusEl.textContent = vRes.error || "校验未通过"; return false; }

          if (!undoPushed) {
            pushUndo(curTl);
            undoPushed = true;
          }
          const okRes = applyLocalOp({ type: "update_clip", clipId: liveClip.id, isVocal: true, lyricsCues: vRes.cues, lyricsAligned: true });
          if (!okRes || !okRes.ok) {
            statusEl.textContent = (okRes && okRes.error) || "自动保存失败";
            return false;
          }
          if (liveInfo.asset) {
            if (!liveInfo.asset.audioProfile || typeof liveInfo.asset.audioProfile !== "object") {
              liveInfo.asset.audioProfile = C().createDefaultAudioProfile({ role: "bgm", instrumental: false });
            }
            liveInfo.asset.audioProfile.lyricsCues = C().clone(vRes.cues);
          }
          saveProject(!flush);
          if (nle.zoomRefs && typeof nle.zoomRefs.refreshTimelineInner === "function") {
            nle.zoomRefs.refreshTimelineInner();
          }
          syncMonitorAt(nle.playheadSec);
          statusEl.textContent = "已自动保存";
          return true;
        };

        sPhB.onclick = () => { sInp.value = String(C().round3(nle.playheadSec)); updDurLbl(); commitLyricAutoSave({ flush: true }); };
        ePhB.onclick = () => { eInp.value = String(C().round3(nle.playheadSec)); updDurLbl(); commitLyricAutoSave({ flush: true }); };
        sInp.oninput = () => { updDurLbl(); commitLyricAutoSave(); };
        sInp.onchange = () => { updDurLbl(); commitLyricAutoSave({ flush: true }); };
        eInp.oninput = () => { updDurLbl(); commitLyricAutoSave(); };
        eInp.onchange = () => { updDurLbl(); commitLyricAutoSave({ flush: true }); };
        txtTa.oninput = () => { commitLyricAutoSave(); };
        txtTa.onchange = () => { commitLyricAutoSave({ flush: true }); };

        kv.append(el("span", "dr-mu", "时长"), durVal);
        kv.append(el("span", "dr-mu", "@引用"), el("span", "dr-mono", refTok));
        sec.appendChild(kv);

        const acts = el("div", "dr-row");
        acts.style.cssText = "gap:6px;flex-wrap:wrap;margin-top:10px;";
        const playB = el("button", "dr-btn sm", "▶ 播放此句");
        playB.type = "button"; playB.onclick = () => playTimelineRange(Number(sInp.value) || curTlSt, Number(eInp.value) || curTlEd);
        const cpB = el("button", "dr-btn sm", "复制 @引用");
        cpB.type = "button"; cpB.onclick = () => { if (typeof appClipboardWrite === "function") appClipboardWrite(refTok); notify(`已复制 ${refTok}`, "ok"); };
        const delB = el("button", "dr-btn sm bad", "删除");
        delB.type = "button";
        delB.onclick = () => {
          const curTl = ensureTimeline(chapter, project);
          const liveClip = (curTl.clips || []).find((c) => c && c.id === refClip.id);
          const liveInfo = liveClip ? resolveClipVocalInfo(liveClip, project, chapter) : null;
          const baseCues = (liveInfo && Array.isArray(liveInfo.cues)) ? liveInfo.cues : vInfo.cues;
          const next = baseCues.filter((x) => x && x.id !== rawCue.id);
          runOp({ type: "update_clip", clipId: refClip.id, lyricsCues: next, lyricsAligned: next.length > 0 });
          const targetAsset = (liveInfo && liveInfo.asset) || vInfo.asset;
          if (targetAsset && targetAsset.audioProfile) {
            targetAsset.audioProfile.lyricsCues = C().clone(next);
            saveProject();
          }
          nle.selectedLyricCue = null;
          notify("已删除歌词句", "ok");
        };
        acts.append(playB, cpB, delB);
        sec.appendChild(acts);
        inspBd.appendChild(sec);
        return;
      }
      nle.selectedLyricCue = null;
    }

    if (nle.selectedInstCue && !ids.size && !nle.selectedGap && !nle.selectedMarkerKey) {
      const refClip = (tl.clips || []).find((c) => c && c.id === nle.selectedInstCue.clipId);
      const iInfo = refClip ? resolveClipInstrumentInfo(refClip, project, chapter) : { cues: [], asset: null };
      const rawCue = iInfo.cues.find((x) => x && x.id === nle.selectedInstCue.cueId);
      if (refClip && rawCue) {
        const spd = normSpeed(refClip.speed);
        const tlStBase = overlayBaseOf(refClip);
        const srcInBase = Number(refClip.sourceInSec) || 0;
        const toTl = (srcSec) => C().round3(tlStBase + (Number(srcSec) - srcInBase) / spd);
        const toSrc = (tlSec) => C().round3(Math.max(0, srcInBase + (Number(tlSec) - tlStBase) * spd));
        const curTlSt = toTl(rawCue.startSec);
        const curTlEd = toTl(rawCue.endSec);
        const cat = C().collectTimelineAudioRefItems ? C().collectTimelineAudioRefItems(tl, chapter, project) : { instruments: [] };
        const catHit = cat.instruments.find((x) => x.clipId === refClip.id && x.id === rawCue.id);
        const refTok = catHit ? catHit.token : (C().formatAudioRefToken ? C().formatAudioRefToken("instrument", 1, rawCue.label) : `@乐「${rawCue.label}」`);

        const sec = el("div", "dr-sec");
        sec.dataset.instInspector = "1";
        const hd = el("div", "dr-row dr-between");
        hd.style.marginBottom = "8px";
        const hdLt = el("div", "dr-row-nw"); hdLt.style.gap = "6px";
        const dot = document.createElement("span");
        dot.style.cssText = `width:8px;height:8px;border-radius:50%;background:${rawCue.color || "#f5b82e"};display:inline-block;flex:0 0 auto;`;
        hdLt.append(dot, el("span", "dr-lbl", "乐器片段编辑"));
        hd.append(hdLt, el("span", "dr-mu", catHit ? `#${catHit.index}` : (rawCue.instrument || "乐器")));
        sec.appendChild(hd);

        const kv = el("div", "dr-kv");
        kv.style.alignItems = "start";
        kv.appendChild(el("span", "dr-mu", "乐器"));
        const iWrap = el("div", "dr-col"); iWrap.style.gap = "4px";
        const instInp = el("input", "dr-input sm"); instInp.value = rawCue.instrument || ""; instInp.placeholder = "例如：钢琴 / 吉他 / 弦乐";
        const colorInp = document.createElement("input"); colorInp.type = "color"; colorInp.value = rawCue.color || "#f5b82e";
        const pChips = el("div", "dr-row"); pChips.style.cssText = "gap:3px;flex-wrap:wrap;";
        (C().INSTRUMENT_PRESET_COLORS || []).slice(0, 7).forEach((p) => {
          const cb = el("button", "dr-btn xs", p.key); cb.type = "button";
          cb.onclick = () => { instInp.value = p.key; colorInp.value = p.color; dot.style.background = p.color; };
          pChips.appendChild(cb);
        });
        iWrap.append(instInp, pChips);
        kv.appendChild(iWrap);

        kv.appendChild(el("span", "dr-mu", "片段名称"));
        const lblInp = el("input", "dr-input sm"); lblInp.value = rawCue.label || ""; lblInp.placeholder = "例如：钢琴华彩 / 吉他Solo";
        kv.appendChild(lblInp);

        kv.appendChild(el("span", "dr-mu", "起始 (s)"));
        const sRow = el("div", "dr-row"); sRow.style.gap = "4px";
        const sInp = el("input", "dr-input sm dr-mono"); sInp.type = "number"; sInp.step = "0.01"; sInp.min = "0"; sInp.style.flex = "1"; sInp.value = String(curTlSt);
        const sPhB = el("button", "dr-btn xs", "播放头"); sPhB.type = "button"; sPhB.title = "设为当前播放头位置";
        sPhB.onclick = () => { sInp.value = String(C().round3(nle.playheadSec)); updDurLbl(); };
        sRow.append(sInp, sPhB);
        kv.appendChild(sRow);

        kv.appendChild(el("span", "dr-mu", "终止 (s)"));
        const eRow = el("div", "dr-row"); eRow.style.gap = "4px";
        const eInp = el("input", "dr-input sm dr-mono"); eInp.type = "number"; eInp.step = "0.01"; eInp.min = "0"; eInp.style.flex = "1"; eInp.value = String(curTlEd);
        const ePhB = el("button", "dr-btn xs", "播放头"); ePhB.type = "button"; ePhB.title = "设为当前播放头位置";
        ePhB.onclick = () => { eInp.value = String(C().round3(nle.playheadSec)); updDurLbl(); };
        eRow.append(eInp, ePhB);
        kv.appendChild(eRow);

        const durVal = el("span", "dr-mono", `${Math.max(0, curTlEd - curTlSt).toFixed(2)}s`);
        const updDurLbl = () => { durVal.textContent = `${Math.max(0, (Number(eInp.value) || 0) - (Number(sInp.value) || 0)).toFixed(2)}s`; };
        sInp.oninput = updDurLbl;
        eInp.oninput = updDurLbl;
        kv.append(el("span", "dr-mu", "时长"), durVal);

        kv.appendChild(el("span", "dr-mu", "详细说明"));
        const dTa = makeAutoTa("dr-textarea sm dr-auto-ta", { rows: 3, value: rawCue.detail || "", placeholder: "供悬停查看与 AI 读取…" });
        kv.appendChild(dTa);

        kv.append(el("span", "dr-mu", "颜色"), colorInp);
        kv.append(el("span", "dr-mu", "@引用"), el("span", "dr-mono", refTok));
        sec.appendChild(kv);

        const acts = el("div", "dr-row");
        acts.style.cssText = "gap:6px;flex-wrap:wrap;margin-top:10px;";
        const saveB = el("button", "dr-btn pri sm", "保存修改");
        saveB.type = "button";
        saveB.onclick = () => {
          const nTlSt = Math.max(0, Number(sInp.value) || 0);
          const nTlEd = Number(eInp.value) || 0;
          if (nTlEd <= nTlSt + 0.02) { notify("终止时间必须大于起始时间", "warn"); return; }
          const instName = instInp.value.trim();
          const lbl = lblInp.value.trim() || (instName ? `${instName}片段` : "乐器片段");
          const item = {
            id: rawCue.id,
            startSec: toSrc(nTlSt),
            endSec: toSrc(nTlEd),
            instrument: instName,
            label: lbl,
            detail: dTa.value.trim(),
            color: colorInp.value || "#f5b82e",
          };
          const next = iInfo.cues.map((x) => (x && x.id === rawCue.id ? item : x));
          const srcDur = Number(refClip.sourceDurationSec) > 0 ? Number(refClip.sourceDurationSec) : undefined;
          const norm = C().normalizeInstrumentCues(next, srcDur);
          const r = runOp({ type: "update_clip", clipId: refClip.id, instrumentCues: norm });
          if (r && r.ok && iInfo.asset) {
            if (!iInfo.asset.audioProfile || typeof iInfo.asset.audioProfile !== "object") {
              iInfo.asset.audioProfile = C().createDefaultAudioProfile({ role: "bgm" });
            }
            iInfo.asset.audioProfile.instrumentCues = C().clone(norm);
            saveProject();
          }
          if (r && r.ok) notify(`已保存乐器片段「${lbl}」`, "ok");
        };
        const pB = el("button", "dr-btn sm", "▶ 播放此片段");
        pB.type = "button"; pB.onclick = () => playTimelineRange(Number(sInp.value) || curTlSt, Number(eInp.value) || curTlEd);
        const cpB = el("button", "dr-btn sm", "复制 @引用");
        cpB.type = "button"; cpB.onclick = () => { if (typeof appClipboardWrite === "function") appClipboardWrite(refTok); notify(`已复制 ${refTok}`, "ok"); };
        const delB = el("button", "dr-btn sm bad", "删除");
        delB.type = "button";
        delB.onclick = () => {
          const next = iInfo.cues.filter((x) => x && x.id !== rawCue.id);
          runOp({ type: "update_clip", clipId: refClip.id, instrumentCues: next });
          if (iInfo.asset && iInfo.asset.audioProfile) {
            iInfo.asset.audioProfile.instrumentCues = C().clone(next);
            saveProject();
          }
          nle.selectedInstCue = null;
          notify(`已删除乐器片段「${rawCue.label}」`, "ok");
        };
        acts.append(saveB, pB, cpB, delB);
        sec.appendChild(acts);
        inspBd.appendChild(sec);
        return;
      }
      nle.selectedInstCue = null;
    }

    if (nle.selectedPrevizItem && !ids.size && !nle.selectedGap && !nle.selectedMarkerKey && !nle.selectedLyricCue && !nle.selectedInstCue) {
      const pvAll = C().collectTimelinePrevizTracks ? C().collectTimelinePrevizTracks(chapter, tl) : null;
      const pvPool = pvAll ? (nle.selectedPrevizItem.mode === "3d" ? pvAll.items3d : pvAll.itemsSketch) : [];
      const pvItem = pvPool.find((x) => x && x.id === nle.selectedPrevizItem.id);
      if (pvItem && pvAll) {
        const isActive = pvAll.effectiveActiveMode === pvItem.mode;
        const sec = el("div", "dr-sec");
        sec.dataset.previzInspector = "1";
        const hd = el("div", "dr-row dr-between");
        hd.style.marginBottom = "8px";
        hd.append(
          el("span", "dr-lbl", pvItem.mode === "3d" ? "🧊 3D 预演片段" : "✎ 漫画分镜预演"),
          el("span", isActive ? "dr-chip ok" : "dr-chip", isActive ? "已激活" : "未激活"),
        );
        sec.appendChild(hd);
        if (pvItem.path && pvItem.mediaKind === "image") {
          const thumb = document.createElement("img");
          thumb.src = mediaUrlOf(pvItem.path);
          thumb.style.cssText = "width:100%;max-height:160px;object-fit:contain;border-radius:6px;background:#0a0b0e;margin-bottom:8px;cursor:pointer;";
          thumb.onclick = () => {
            if (ST() && typeof ST().peekMediaFile === "function") ST().peekMediaFile(pvItem.path, project, notify, { name: pvItem.label, promptInfo: pvItem.prompt ? { prompt: pvItem.prompt, source: "预演提示词" } : null });
            else if (typeof openFilePeek === "function") openFilePeek(pvItem.path);
          };
          sec.appendChild(thumb);
        }
        const kv = el("div", "dr-kv");
        kv.append(el("span", "dr-mu", "片段"), el("span", "", pvItem.label || pvItem.shotCode || "—"));
        kv.append(el("span", "dr-mu", "区间"), el("span", "dr-mono", `${pvItem.timelineStartSec.toFixed(2)}s – ${pvItem.timelineEndSec.toFixed(2)}s (${pvItem.durationSec.toFixed(2)}s)`));
        kv.append(el("span", "dr-mu", "类型"), el("span", "", pvItem.mediaKind === "video" ? "预演视频" : pvItem.mediaKind === "3d_live" ? "3D 实时动画预演" : pvItem.mediaKind === "image" ? "预演图像" : "3D 白模占位（未出图）"));
        if (pvItem.prompt) {
          kv.append(el("span", "dr-mu", "提示词"), el("span", "dr-mu", String(pvItem.prompt).slice(0, 260)));
        }
        sec.appendChild(kv);
        const acts = el("div", "dr-row");
        acts.style.cssText = "gap:6px;flex-wrap:wrap;margin-top:10px;";
        const actB = el("button", "dr-btn sm " + (isActive ? "" : "pri"), isActive ? "关闭此预演" : `激活${pvItem.mode === "3d" ? " 3D " : "漫画"}预演`);
        actB.type = "button";
        actB.onclick = () => runOp({ type: "set_previz_track", toggleActive: pvItem.mode });
        acts.appendChild(actB);
        const playB = el("button", "dr-btn sm", "▶ 播放此段");
        playB.type = "button";
        playB.onclick = () => {
          if (!isActive) runOp({ type: "set_previz_track", activeMode: pvItem.mode });
          playTimelineRange(pvItem.timelineStartSec, pvItem.timelineEndSec);
        };
        acts.appendChild(playB);
        if (pvItem.path) {
          const pkB = el("button", "dr-btn sm", "预览大图");
          pkB.type = "button";
          pkB.onclick = () => {
            if (ST() && typeof ST().peekMediaFile === "function") ST().peekMediaFile(pvItem.path, project, notify, { name: pvItem.label, promptInfo: pvItem.prompt ? { prompt: pvItem.prompt, source: "预演提示词" } : null });
            else if (typeof openFilePeek === "function") openFilePeek(pvItem.path);
          };
          acts.appendChild(pkB);
        }
        if (pvItem.path && ST() && typeof ST().revealFileInExplorer === "function") {
          const rvB = el("button", "dr-btn sm", "打开位置");
          rvB.type = "button";
          rvB.onclick = () => ST().revealFileInExplorer(pvItem.path, notify);
          acts.appendChild(rvB);
        }
        sec.appendChild(acts);
        inspBd.appendChild(sec);
        return;
      }
      nle.selectedPrevizItem = null;
    }

    if (ids.size > 1) {
      const group = tl.clips.filter((c) => c && ids.has(c.id));
      const minSt = Math.min(...group.map((c) => Number(c.timelineStartSec) || 0));
      const maxEd = Math.max(...group.map((c) => (Number(c.timelineStartSec) || 0) + (Number(c.durationSec) || 0)));
      const textGroup = group.filter((c) => c.kind === "text");
      const vidGroup = group.filter((c) => c.kind === "video" || c.kind === "image");
      const audGroup = group.filter((c) => c.kind === "audio");
      const avGroup = group.filter((c) => c.kind === "video" || c.kind === "audio");
      const textIds = textGroup.map((c) => c.id);
      const avIds = avGroup.map((c) => c.id);

      const summaryParts = [];
      if (textGroup.length) summaryParts.push(`注释 ${textGroup.length}`);
      if (vidGroup.length) summaryParts.push(`视频 ${vidGroup.length}`);
      if (audGroup.length) summaryParts.push(`音频 ${audGroup.length}`);

      const sec = el("div", "dr-sec");
      sec.appendChild(el("div", "dr-lbl", `已群选 ${group.length} 个片段`));
      const kv = el("div", "dr-kv");
      if (summaryParts.length) {
        kv.append(el("span", "dr-mu", "类型分布"), el("span", "", summaryParts.join(" · ")));
      }
      kv.append(el("span", "dr-mu", "覆盖区间"), el("span", "dr-mono", `${minSt.toFixed(2)}s ~ ${maxEd.toFixed(2)}s`));
      kv.append(el("span", "dr-mu", "跨度"), el("span", "dr-mono", `${(maxEd - minSt).toFixed(2)}s`));
      sec.appendChild(kv);
      inspBd.appendChild(sec);

      const sharedVal = (arr, getter) => {
        if (!arr.length) return { mixed: false, val: null };
        const first = getter(arr[0]);
        for (let i = 1; i < arr.length; i++) {
          if (getter(arr[i]) !== first) return { mixed: true, val: null };
        }
        return { mixed: false, val: first };
      };

      const applyBatchPatch = (clipIds, patch, okMsg) => {
        const r = runOp({ type: "batch_update_clips", clipIds, patch });
        if (!r || !r.ok) {
          if (r && r.error) notify(r.error, "err");
          return r;
        }
        if (r.skippedMoveCount > 0) {
          notify(`已更新 ${r.updatedCount} 个片段，但有 ${r.skippedMoveCount} 个因目标轨区间重叠已保留原轨`, "warn");
        } else if (okMsg) {
          notify(okMsg.replace("{n}", String(r.updatedCount || clipIds.length)), "ok");
        }
        return r;
      };

      if (textGroup.length) {
        const tSec = el("div", "dr-sec");
        tSec.dataset.batchSection = "text";
        tSec.style.marginTop = "10px";
        tSec.appendChild(el("div", "dr-lbl", `注释批量设置（${textGroup.length} 个）`));

        const shownCnt = textGroup.filter((c) => !c.muted && c.showInPreview !== false).length;
        const tKv = el("div", "dr-kv");
        tKv.style.alignItems = "start";

        // 预览显示（三态复选 + 快捷按钮）
        tKv.appendChild(el("span", "dr-mu", "预览显示"));
        const pvBox = el("div", "dr-col");
        pvBox.style.gap = "5px";
        const pvRow = el("label", "dr-row");
        const pvCb = document.createElement("input");
        pvCb.type = "checkbox";
        pvCb.checked = shownCnt === textGroup.length;
        pvCb.indeterminate = shownCnt > 0 && shownCnt < textGroup.length;
        const pvLbl = shownCnt === textGroup.length
          ? "全部显示"
          : shownCnt === 0
            ? "全部隐藏"
            : `部分显示 (${shownCnt}/${textGroup.length})`;
        pvCb.onchange = () => {
          const show = !!pvCb.checked;
          applyBatchPatch(
            textIds,
            show ? { showInPreview: true, muted: false } : { showInPreview: false },
            show ? "已设为预览显示 {n} 个注释" : "已隐藏 {n} 个注释的画面叠加",
          );
        };
        pvRow.append(pvCb, el("span", "", pvLbl));
        const pvBtns = el("div", "dr-row");
        pvBtns.style.cssText = "gap:4px;flex-wrap:wrap;";
        const showAllBtn = el("button", "dr-btn xs", "全部画面显示");
        showAllBtn.type = "button";
        showAllBtn.onclick = () => applyBatchPatch(textIds, { showInPreview: true, muted: false }, "已设为预览显示 {n} 个注释");
        const hideAllBtn = el("button", "dr-btn xs", "全部隐藏");
        hideAllBtn.type = "button";
        hideAllBtn.onclick = () => applyBatchPatch(textIds, { showInPreview: false }, "已隐藏 {n} 个注释的画面叠加");
        pvBtns.append(showAllBtn, hideAllBtn);
        pvBox.append(pvRow, pvBtns);
        tKv.appendChild(pvBox);

        // 画面位置
        const shX = sharedVal(textGroup, (c) => (Number.isFinite(Number(c.posX)) ? String(Number(c.posX)) : "3"));
        const shY = sharedVal(textGroup, (c) => (Number.isFinite(Number(c.posY)) ? String(Number(c.posY)) : "5"));
        tKv.appendChild(el("span", "dr-mu", "画面位置"));
        const posWrap = el("div", "dr-col");
        posWrap.style.gap = "5px";
        const posRow = el("div", "dr-row");
        posRow.style.gap = "4px";
        const xInp = document.createElement("input");
        xInp.type = "number"; xInp.className = "dr-input sm dr-mono"; xInp.style.width = "52px";
        xInp.min = "0"; xInp.max = "95"; xInp.step = "1";
        xInp.placeholder = "保持";
        if (!shX.mixed && shX.val !== null) xInp.value = shX.val;
        const yInp = document.createElement("input");
        yInp.type = "number"; yInp.className = "dr-input sm dr-mono"; yInp.style.width = "52px";
        yInp.min = "0"; yInp.max = "92"; yInp.step = "1";
        yInp.placeholder = "保持";
        if (!shY.mixed && shY.val !== null) yInp.value = shY.val;
        posRow.append(el("span", "dr-mu", "X"), xInp, el("span", "dr-mu", "Y"), yInp);
        const posBtns = el("div", "dr-row");
        posBtns.style.cssText = "gap:4px;flex-wrap:wrap;";
        const applyPosBtn = el("button", "dr-btn xs", "应用位置");
        applyPosBtn.type = "button";
        applyPosBtn.onclick = () => {
          const patch = {};
          if (xInp.value.trim() !== "") patch.posX = Number(xInp.value);
          if (yInp.value.trim() !== "") patch.posY = Number(yInp.value);
          if (!Object.keys(patch).length) {
            notify("请输入 X 或 Y 位置", "warn");
            return;
          }
          applyBatchPatch(textIds, patch, "已批量更新 {n} 个注释位置");
        };
        const rstPosBtn = el("button", "dr-btn xs", "重置左上角");
        rstPosBtn.type = "button";
        rstPosBtn.onclick = () => applyBatchPatch(textIds, { posX: null, posY: null }, "已重置 {n} 个注释至左上角");
        posBtns.append(applyPosBtn, rstPosBtn);
        posWrap.append(posRow, posBtns);
        tKv.appendChild(posWrap);

        // 统一时长
        const shDur = sharedVal(textGroup, (c) => String(Number(c.durationSec) || 0));
        tKv.appendChild(el("span", "dr-mu", "统一时长"));
        const durRow = el("div", "dr-row");
        durRow.style.gap = "4px";
        const dInp = document.createElement("input");
        dInp.type = "number"; dInp.className = "dr-input sm dr-mono"; dInp.style.width = "68px";
        dInp.min = "0.2"; dInp.step = "0.1"; dInp.placeholder = "秒";
        if (!shDur.mixed && shDur.val !== null) dInp.value = shDur.val;
        const dBtn = el("button", "dr-btn xs", "应用");
        dBtn.type = "button";
        dBtn.onclick = () => {
          const v = Number(dInp.value);
          if (!Number.isFinite(v) || v < 0.2) { notify("请输入有效时长（≥ 0.2s）", "warn"); return; }
          applyBatchPatch(textIds, { durationSec: v }, "已批量调整 {n} 个注释时长（重叠处已自动钳制）");
        };
        durRow.append(dInp, el("span", "dr-mu", "s"), dBtn);
        tKv.appendChild(durRow);

        // 移至轨道
        const textTracks = tl.tracks.filter((t) => t && t.kind === "text" && !t.locked);
        if (textTracks.length > 1) {
          tKv.appendChild(el("span", "dr-mu", "移至轨道"));
          const trRow = el("div", "dr-row");
          trRow.style.gap = "4px";
          const trSel = document.createElement("select");
          trSel.className = "dr-select sm";
          trSel.style.flex = "1";
          textTracks.forEach((tr) => {
            const opt = document.createElement("option");
            opt.value = tr.id;
            opt.textContent = tr.name || tr.id;
            trSel.appendChild(opt);
          });
          const trBtn = el("button", "dr-btn xs", "移至该轨");
          trBtn.type = "button";
          trBtn.onclick = () => applyBatchPatch(textIds, { trackId: trSel.value }, "已批量移动 {n} 个注释至目标轨");
          trRow.append(trSel, trBtn);
          tKv.appendChild(trRow);
        }

        tSec.appendChild(tKv);
        inspBd.appendChild(tSec);
      }

      if (avGroup.length) {
        const aSec = el("div", "dr-sec");
        aSec.dataset.batchSection = "av";
        aSec.style.marginTop = "10px";
        aSec.appendChild(el("div", "dr-lbl", `音视频批量设置（${avGroup.length} 个）`));

        const aKv = el("div", "dr-kv");
        aKv.style.alignItems = "start";

        // 静音
        const mutedCnt = avGroup.filter((c) => c.muted).length;
        aKv.appendChild(el("span", "dr-mu", "静音"));
        const mBox = el("div", "dr-col");
        mBox.style.gap = "5px";
        const mRow = el("label", "dr-row");
        const mCb = document.createElement("input");
        mCb.type = "checkbox";
        mCb.checked = mutedCnt === avGroup.length;
        mCb.indeterminate = mutedCnt > 0 && mutedCnt < avGroup.length;
        mCb.onchange = () => {
          applyBatchPatch(avIds, { muted: !!mCb.checked }, mCb.checked ? "已静音 {n} 个片段" : "已取消静音 {n} 个片段");
        };
        mRow.append(mCb, el("span", "", mutedCnt === avGroup.length ? "全部静音" : mutedCnt === 0 ? "全部有声" : `部分静音 (${mutedCnt}/${avGroup.length})`));
        const mBtns = el("div", "dr-row");
        mBtns.style.cssText = "gap:4px;flex-wrap:wrap;";
        const muteAllB = el("button", "dr-btn xs", "全部静音");
        muteAllB.type = "button";
        muteAllB.onclick = () => applyBatchPatch(avIds, { muted: true }, "已静音 {n} 个片段");
        const unmuteAllB = el("button", "dr-btn xs", "取消静音");
        unmuteAllB.type = "button";
        unmuteAllB.onclick = () => applyBatchPatch(avIds, { muted: false }, "已取消静音 {n} 个片段");
        mBtns.append(muteAllB, unmuteAllB);
        mBox.append(mRow, mBtns);
        aKv.appendChild(mBox);

        // 统一音量
        const avgVol = avGroup.reduce((s, c) => s + (Number.isFinite(Number(c.volume)) ? Number(c.volume) : 1), 0) / avGroup.length;
        aKv.appendChild(el("span", "dr-mu", "统一音量"));
        const volWrap = el("div", "dr-col");
        volWrap.style.gap = "4px";
        const volRow = el("div", "dr-nle-insp-vol-row");
        const vl = document.createElement("input");
        vl.type = "range"; vl.min = "0"; vl.max = "2"; vl.step = "0.02";
        vl.value = String(Math.round(avgVol * 50) / 50);
        const vlLbl = el("span", "dr-nle-insp-vol-lbl dr-mono", `${Math.round(Number(vl.value) * 100)}% (${fmtVolumeDb(Number(vl.value))})`);
        vl.oninput = () => {
          const nv = Number(vl.value);
          vlLbl.textContent = `${Math.round(nv * 100)}% (${fmtVolumeDb(nv)})`;
        };
        const volApplyBtn = el("button", "dr-btn xs", "应用音量");
        volApplyBtn.type = "button";
        volApplyBtn.onclick = () => applyBatchPatch(avIds, { volume: Number(vl.value) }, "已批量设置 {n} 个片段音量");
        volRow.append(vl, vlLbl);
        volWrap.append(volRow, volApplyBtn);
        aKv.appendChild(volWrap);

        // 统一倍速
        const shSpd = sharedVal(avGroup, (c) => String(Number(c.speed) || 1));
        aKv.appendChild(el("span", "dr-mu", "统一倍速"));
        const spdWrap = el("div", "dr-col");
        spdWrap.style.gap = "4px";
        const spdRow = el("div", "dr-row");
        spdRow.style.gap = "4px";
        const sInp = document.createElement("input");
        sInp.type = "number"; sInp.className = "dr-input sm dr-mono"; sInp.style.width = "64px";
        sInp.min = "0.1"; sInp.max = "16"; sInp.step = "0.1";
        sInp.placeholder = "1.0";
        if (!shSpd.mixed && shSpd.val !== null) sInp.value = shSpd.val;
        const sApply = el("button", "dr-btn xs", "应用");
        sApply.type = "button";
        sApply.onclick = () => {
          const sv = Number(sInp.value);
          if (!Number.isFinite(sv) || sv < 0.1 || sv > 16) { notify("请输入 0.1 ~ 16 之间的倍速", "warn"); return; }
          applyBatchPatch(avIds, { speed: sv }, "已批量调整 {n} 个片段倍速");
        };
        spdRow.append(sInp, el("span", "dr-mu", "x"), sApply);
        const spdPresets = el("div", "dr-row");
        spdPresets.style.cssText = "gap:3px;flex-wrap:wrap;";
        [0.5, 1, 1.5, 2].forEach((pv) => {
          const pb = el("button", "dr-btn xs", `${pv}x`);
          pb.type = "button";
          pb.onclick = () => applyBatchPatch(avIds, { speed: pv }, `已批量设为 ${pv}x 倍速（{n} 个）`);
          spdPresets.appendChild(pb);
        });
        spdWrap.append(spdRow, spdPresets);
        aKv.appendChild(spdWrap);

        // 同类型移至轨道
        const allAudioOnly = avGroup.every((c) => c.kind === "audio");
        const allVideoOnly = avGroup.every((c) => c.kind === "video");
        if (allAudioOnly || allVideoOnly) {
          const kind = allAudioOnly ? "audio" : "video";
          const tracksOfKind = tl.tracks.filter((t) => t && t.kind === kind && !t.locked);
          if (tracksOfKind.length > 1) {
            aKv.appendChild(el("span", "dr-mu", "移至轨道"));
            const trRow = el("div", "dr-row");
            trRow.style.gap = "4px";
            const trSel = document.createElement("select");
            trSel.className = "dr-select sm";
            trSel.style.flex = "1";
            tracksOfKind.forEach((tr) => {
              const opt = document.createElement("option");
              opt.value = tr.id;
              opt.textContent = tr.name || tr.id;
              trSel.appendChild(opt);
            });
            const trBtn = el("button", "dr-btn xs", "移至该轨");
            trBtn.type = "button";
            trBtn.onclick = () => applyBatchPatch(avIds, { trackId: trSel.value }, "已批量移动 {n} 个片段至目标轨");
            trRow.append(trSel, trBtn);
            aKv.appendChild(trRow);
          }
        }

        aSec.appendChild(aKv);
        inspBd.appendChild(aSec);
      }

      if (vidGroup.length) {
        const vFadeSec = el("div", "dr-sec");
        vFadeSec.style.marginTop = "10px";
        vFadeSec.appendChild(el("div", "dr-lbl", `视频淡入 / 淡出（${vidGroup.length} 个）`));
        const vfBtns = el("div", "dr-row");
        vfBtns.style.cssText = "gap:4px;flex-wrap:wrap;";
        const vidIds = vidGroup.map((c) => c.id);
        const mkVfB = (lbl, patch) => {
          const b = el("button", "dr-btn xs", lbl); b.type = "button";
          b.onclick = () => applyBatchPatch(vidIds, patch, `已批量应用${lbl}（{n} 个）`);
          return b;
        };
        vfBtns.append(
          mkVfB("淡入 0.5s", { fadeInSec: 0.5 }),
          mkVfB("淡入 1.0s", { fadeInSec: 1.0 }),
          mkVfB("淡出 0.5s", { fadeOutSec: 0.5 }),
          mkVfB("淡出 1.0s", { fadeOutSec: 1.0 }),
          mkVfB("清除淡入淡出", { fadeInSec: 0, fadeOutSec: 0 }),
        );
        vFadeSec.appendChild(vfBtns);
        inspBd.appendChild(vFadeSec);
      }

      const fSec = el("div", "dr-sec");
      fSec.style.marginTop = "12px";
      const fBtns = el("div", "dr-row");
      fBtns.style.cssText = "gap:6px;flex-wrap:wrap;";
      const delB = el("button", "dr-btn sm bad", "删除选中");
      delB.type = "button";
      delB.onclick = () => deleteSelected(false);
      const ripB = el("button", "dr-btn sm bad", "波纹删");
      ripB.type = "button";
      ripB.onclick = () => deleteSelected(true);
      const clrSelB = el("button", "dr-btn sm", "取消选中");
      clrSelB.type = "button";
      clrSelB.onclick = () => { setSingleSelection(""); rerender(); };
      fBtns.append(delB, ripB, clrSelB);
      fSec.appendChild(fBtns);
      const hint = el("div", "dr-mu", "Ctrl+A 全选，Esc 取消选中；可按住任意已选片段整体拖动移位；Delete 删除，Shift+Delete 波纹删。");
      hint.style.marginTop = "6px";
      fSec.appendChild(hint);
      inspBd.appendChild(fSec);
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
      const noteHd = el("div", "dr-row dr-between");
      noteHd.style.marginBottom = "4px";
      noteHd.appendChild(el("div", "dr-lbl", "注释内容"));
      const atBtn = el("button", "dr-btn xs", "+ @引用");
      atBtn.type = "button";
      atBtn.title = "引用当前注释时间段覆盖的歌词句或乐器片段（输入 @ 也可自动弹出）";
      noteHd.appendChild(atBtn);
      inspBd.appendChild(noteHd);

      const getNoteRange = () => {
        const ns = Math.max(0, Number(selClip.timelineStartSec) || 0);
        return { startSec: ns, endSec: ns + Math.max(0.05, Number(selClip.durationSec) || 0) };
      };

      const edWrap = el("div", "dr-nle-note-ed-wrap");
      const hl = el("div", "dr-nle-note-hl");
      const tta = document.createElement("textarea");
      tta.className = "dr-nle-note-ta";
      tta.id = "drNleNoteText";
      tta.rows = 4;
      tta.value = selClip.text || selClip.label || "";
      tta.placeholder = "输入导演注释内容，输入 @ 可引用当前时段歌词/乐器片段（悬停看详情、双击播放）…";

      let curRefs = [];
      const chipsWrap = el("div", "dr-nle-ref-chips");

      const syncNoteHlAndChips = () => {
        const val = tta.value || "";
        curRefs = C().resolveNoteAudioRefs ? C().resolveNoteAudioRefs(val, tl, chapter, project, getNoteRange()) : [];
        let html = "";
        let cursor = 0;
        const sorted = curRefs.slice().sort((a, b) => a.startOffset - b.startOffset);
        sorted.forEach((r, idx) => {
          if (r.startOffset < cursor) return;
          html += escHtmlNote(val.slice(cursor, r.startOffset));
          const cls = `dr-nle-ref-tok ${r.refType === "instrument" ? "is-inst" : "is-lyric"}${r.resolved ? "" : " is-unresolved"}`;
          html += `<span class="${cls}" data-ref-idx="${idx}">${escHtmlNote(val.slice(r.startOffset, r.endOffset))}</span>`;
          cursor = r.endOffset;
        });
        html += escHtmlNote(val.slice(cursor));
        if (val.endsWith("\n")) html += " ";
        hl.innerHTML = html;
        hl.scrollTop = tta.scrollTop;

        chipsWrap.innerHTML = "";
        if (sorted.length) {
          chipsWrap.style.display = "flex";
          sorted.forEach((r) => {
            const isInst = r.refType === "instrument";
            const chip = el("span", `dr-nle-ref-chip ${isInst ? "is-inst" : "is-lyric"}${r.resolved ? "" : " is-unresolved"}`, `${isInst ? "🎹" : "♪"} ${r.token}`);
            chip.addEventListener("pointerenter", () => showAudioRefTip(r, chip.getBoundingClientRect(), tl, project, chapter));
            chip.addEventListener("pointerleave", hideAudioRefTip);
            chip.addEventListener("click", (ev) => {
              ev.stopPropagation();
              if (!r.resolved) return;
              nle.playheadSec = r.timelineStartSec;
              syncMonitorAt(r.timelineStartSec, { autoFollow: true });
            });
            chip.addEventListener("dblclick", (ev) => {
              ev.stopPropagation();
              if (!r.resolved) return;
              playTimelineRange(r.timelineStartSec, r.timelineEndSec);
              notify(`▶ 播放 ${r.token} (${r.timelineStartSec.toFixed(2)}s – ${r.timelineEndSec.toFixed(2)}s)`, "ok");
            });
            chipsWrap.appendChild(chip);
          });
        } else {
          chipsWrap.style.display = "none";
        }
      };

      const insertPickedRef = (picked, atStartIdx) => {
        const val = tta.value || "";
        const caret = Number.isFinite(tta.selectionStart) ? tta.selectionStart : val.length;
        const from = Number.isFinite(atStartIdx) && atStartIdx >= 0 ? atStartIdx : caret;
        const before = val.slice(0, from);
        const after = val.slice(caret);
        const ins = picked.token + " ";
        tta.value = before + ins + after;
        const nextPos = before.length + ins.length;
        selClip.text = tta.value;
        selClip.label = "";
        syncNoteHlAndChips();
        const cEl = document.querySelector(`.dr-nle-clip[data-clip-id="${selClip.id}"] .dr-nle-clip-lbl`);
        if (cEl) cEl.textContent = `${selClip.showInPreview === false ? "[隐] " : ""}${String(tta.value || "（空注释）").trim()}`;
        runOp({ type: "update_clip", clipId: selClip.id, text: tta.value }, { skipRender: true });
        syncMonitorAt(nle.playheadSec);
        try { tta.focus(); tta.setSelectionRange(nextPos, nextPos); } catch (_) {}
      };

      const maybeTriggerAtPop = () => {
        const val = tta.value || "";
        const caret = Number.isFinite(tta.selectionStart) ? tta.selectionStart : val.length;
        const before = val.slice(0, caret);
        const m = before.match(/(?:^|[\s，。、；：（(])@([^@\s「」\n]*)$/);
        if (m) {
          const atIdx = before.lastIndexOf("@");
          openNoteAtPop(tta, atIdx, m[1] || "", tl, ctx, insertPickedRef, getNoteRange());
        } else {
          closeNoteAtPop();
        }
      };

      const hitRefAtPointer = (ev) => {
        const spans = hl.querySelectorAll(".dr-nle-ref-tok[data-ref-idx]");
        const x = ev.clientX;
        const y = ev.clientY;
        const sorted = curRefs.slice().sort((a, b) => a.startOffset - b.startOffset);
        for (const sp of spans) {
          const rects = sp.getClientRects();
          for (const rc of rects) {
            if (x >= rc.left - 2 && x <= rc.right + 2 && y >= rc.top - 2 && y <= rc.bottom + 2) {
              const ref = sorted[Number(sp.dataset.refIdx)];
              if (ref) return { ref, rect: rc };
            }
          }
        }
        return null;
      };

      tta.addEventListener("scroll", () => { hl.scrollTop = tta.scrollTop; hideAudioRefTip(); });
      tta.addEventListener("input", () => {
        selClip.text = tta.value;
        selClip.label = "";
        syncNoteHlAndChips();
        maybeTriggerAtPop();
        const cEl = document.querySelector(`.dr-nle-clip[data-clip-id="${selClip.id}"] .dr-nle-clip-lbl`);
        if (cEl) cEl.textContent = `${selClip.showInPreview === false ? "[隐] " : ""}${String(tta.value || "（空注释）").trim()}`;
        syncMonitorAt(nle.playheadSec);
      });
      tta.addEventListener("keyup", (ev) => {
        if (["ArrowLeft", "ArrowRight"].includes(ev.key)) maybeTriggerAtPop();
      });
      tta.addEventListener("pointermove", (ev) => {
        const hit = hitRefAtPointer(ev);
        if (hit) showAudioRefTip(hit.ref, hit.rect, tl, project, chapter);
        else hideAudioRefTip();
      });
      tta.addEventListener("pointerleave", hideAudioRefTip);
      tta.addEventListener("dblclick", (ev) => {
        const hit = hitRefAtPointer(ev);
        if (hit && hit.ref && hit.ref.resolved) {
          ev.preventDefault();
          ev.stopPropagation();
          playTimelineRange(hit.ref.timelineStartSec, hit.ref.timelineEndSec);
          notify(`▶ 播放 ${hit.ref.token} (${hit.ref.timelineStartSec.toFixed(2)}s – ${hit.ref.timelineEndSec.toFixed(2)}s)`, "ok");
        }
      });
      tta.addEventListener("blur", () => {
        setTimeout(() => { if (document.activeElement !== tta) closeNoteAtPop(); }, 160);
      });
      tta.onchange = () => runOp({ type: "update_clip", clipId: selClip.id, text: tta.value });

      atBtn.addEventListener("pointerdown", (ev) => ev.preventDefault());
      atBtn.onclick = () => {
        const val = tta.value || "";
        const pos = Number.isFinite(tta.selectionStart) ? tta.selectionStart : val.length;
        const needSpace = pos > 0 && !/[\s，。、；：（(]/.test(val[pos - 1]);
        const ins = (needSpace ? " " : "") + "@";
        tta.value = val.slice(0, pos) + ins + val.slice(pos);
        const atIdx = pos + (needSpace ? 1 : 0);
        try { tta.focus(); tta.setSelectionRange(atIdx + 1, atIdx + 1); } catch (_) {}
        syncNoteHlAndChips();
        openNoteAtPop(tta, atIdx, "", tl, ctx, insertPickedRef, getNoteRange());
      };

      syncNoteHlAndChips();
      edWrap.append(hl, tta);
      inspBd.append(edWrap, chipsWrap);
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
    stI.onchange = () => runOp({
      type: "move_clip",
      clipId: selClip.id,
      timelineStartSec: Number(stI.value),
      decoupleAudioOverlays: selClip.kind === "audio" ? !nle.audioSyncLock : undefined,
    });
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
        const curOvOff = Number(selClip.overlayOffsetSec) || 0;
        if (Math.abs(curOvOff) > 0.005) {
          kv.appendChild(el("span", "dr-mu", "对轨偏移"));
          const ovRow = el("div", "dr-row");
          ovRow.style.cssText = "gap:6px;flex-wrap:wrap;align-items:center;";
          const ovTxt = `${curOvOff > 0 ? "+" : ""}${curOvOff.toFixed(2)}s`;
          ovRow.appendChild(el("span", "dr-mono", ovTxt));
          const rstOvB = el("button", "dr-btn xs", "重置对齐");
          rstOvB.type = "button";
          rstOvB.title = "清除音频与歌词/乐器/标针/拍点间的相对偏移，恢复与音频起点对齐";
          rstOvB.onclick = () => runOp({ type: "update_clip", clipId: selClip.id, overlayOffsetSec: 0 });
          ovRow.appendChild(rstOvB);
          kv.appendChild(ovRow);
        }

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

        // 乐器轨片段管理（钢琴华彩 / 吉他 Solo 等，可在注释中 @乐 引用）
        const iInfo = resolveClipInstrumentInfo(selClip, project, chapter);
        kv.appendChild(el("span", "dr-mu", "乐器轨"));
        const iRow = el("div", "dr-row");
        iRow.style.cssText = "gap:6px;flex-wrap:wrap;align-items:center;";
        iRow.appendChild(el("span", "dr-mu", iInfo.cues.length ? `${iInfo.cues.length} 段（可 @乐 引用）` : "暂无乐器片段"));
        const addInstB = el("button", "dr-btn xs", "+ 添加乐器片段");
        addInstB.type = "button";
        addInstB.onclick = () => {
          const localStart = Math.max(0, (nle.playheadSec - overlayBaseOf(selClip)) * normSpeed(selClip.speed) + (Number(selClip.sourceInSec) || 0));
          openAddInstrumentCueModal(ctx, selClip, C().round3(localStart), null);
        };
        iRow.appendChild(addInstB);
        kv.appendChild(iRow);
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
    if (selClip.kind === "video" || selClip.kind === "image") {
      kv.appendChild(el("span", "dr-mu", "淡入 / 淡出"));
      const fdWrap = el("div", "dr-col"); fdWrap.style.gap = "4px";
      const fdRow = el("div", "dr-row"); fdRow.style.gap = "4px";
      const fInI = document.createElement("input");
      fInI.type = "number"; fInI.className = "dr-input sm dr-mono"; fInI.style.width = "52px";
      fInI.min = "0"; fInI.max = String(selClip.durationSec); fInI.step = "0.1";
      fInI.value = String(Number(selClip.fadeInSec) || 0);
      const fOutI = document.createElement("input");
      fOutI.type = "number"; fOutI.className = "dr-input sm dr-mono"; fOutI.style.width = "52px";
      fOutI.min = "0"; fOutI.max = String(selClip.durationSec); fOutI.step = "0.1";
      fOutI.value = String(Number(selClip.fadeOutSec) || 0);
      fInI.onchange = () => runOp({ type: "update_clip", clipId: selClip.id, fadeInSec: Number(fInI.value) || 0 });
      fOutI.onchange = () => runOp({ type: "update_clip", clipId: selClip.id, fadeOutSec: Number(fOutI.value) || 0 });
      fdRow.append(el("span", "dr-mu", "入"), fInI, el("span", "dr-mu", "出"), fOutI, el("span", "dr-mu", "s"));
      const fdBtns = el("div", "dr-row"); fdBtns.style.cssText = "gap:4px;flex-wrap:wrap;";
      const qIn = el("button", "dr-btn xs", "入 0.5s"); qIn.type = "button"; qIn.onclick = () => runOp({ type: "update_clip", clipId: selClip.id, fadeInSec: 0.5 });
      const qOut = el("button", "dr-btn xs", "出 0.5s"); qOut.type = "button"; qOut.onclick = () => runOp({ type: "update_clip", clipId: selClip.id, fadeOutSec: 0.5 });
      const qClr = el("button", "dr-btn xs", "清除"); qClr.type = "button"; qClr.onclick = () => runOp({ type: "update_clip", clipId: selClip.id, fadeInSec: 0, fadeOutSec: 0 });
      fdBtns.append(qIn, qOut, qClr);
      fdWrap.append(fdRow, fdBtns);
      kv.appendChild(fdWrap);
    }
    inspBd.appendChild(kv);

    // 视频成片版本与状态（超分/补帧统一从素材库或候选 Takes 发起，剪辑台保留版本切换、对比与还原原片）
    if (selClip.kind === "video" && selClip.path && isVidPath(selClip.path)) {
      const ppSec = el("div", "dr-sec");
      ppSec.style.marginTop = "12px";
      ppSec.appendChild(el("div", "dr-lbl", "画质与版本"));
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
      if (clipVers.length > 1) {
        const cmpBtn = el("button", "dr-btn sm pri", "👁 预览对比");
        cmpBtn.type = "button";
        cmpBtn.dataset.drPeekTrigger = "1";
        cmpBtn.title = "默认打开最新高清版本，可在预览顶部一键切换原版对比";
        cmpBtn.onclick = () => {
          if (ST() && typeof ST().peekMediaFile === "function") ST().peekMediaFile(clipVers[0].path, project, notify, { name: selClip.label, versions: clipVers });
          else if (typeof openFilePeek === "function") openFilePeek(clipVers[0].path, { versions: clipVers });
        };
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
      if (ppActs.childElementCount > 0) ppSec.appendChild(ppActs);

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
    if (Array.isArray(nle.videoSlots)) {
      for (const oldV of nle.videoSlots) {
        if (oldV) {
          oldV.dataset.wantPlay = "0";
          oldV.muted = true;
          try { oldV.pause(); } catch (_) {}
        }
      }
    }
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
    // 捕获阶段：点击剪辑台内非输入框区域时立即让右侧/表单文本框失焦，避免空格等快捷键误输入
    root.addEventListener("pointerdown", (ev) => {
      const act = document.activeElement;
      if (!act || act === document.body) return;
      const tag = act.tagName;
      const isEditable = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || act.isContentEditable;
      if (!isEditable) return;
      const target = ev.target;
      if (!target || (target !== act && !act.contains(target))) {
        try { act.blur(); } catch (_) {}
      }
    }, true);
    host.appendChild(root);

    /* ── 上半区：可视化素材箱 | 实时监视器 | 属性检查器 ──────────────────── */
    const top = el("div", "dr-nle-top");
    top.style.gridTemplateColumns = `${Math.round(nle.binWidth)}px 5px minmax(260px, 1fr) 5px ${Math.round(nle.inspWidth)}px`;
    root.appendChild(top);

    // 1. 左上：可视化缩略图素材箱
    const bin = el("div", "dr-pn");
    const binPh = el("div", "dr-ph");
    const binSeg = el("div", "dr-seg");
    [["shots", "片段"], ["assets", "素材"], ["audio", "音频/配乐"], ["export", "导出"]].forEach(([id, lbl]) => {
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
    impMediaBtn.title = "导入本地视频或音频到本章素材库";
    impMediaBtn.onclick = async () => {
      const pick = await api().directorPickFile({
        title: "导入视频或音频到素材箱",
        filters: [{ name: "Video / Audio", extensions: ["mp4", "mov", "webm", "mkv", "wav", "mp3", "m4a", "flac", "ogg"] }],
      });
      if (!pick || pick.canceled || !pick.path) return;
      if (isImgPath(pick.path)) {
        notify("静态图像不可加入视频剪辑素材箱，请在人物/场景/物品库中管理", "warn");
        return;
      }
      const isAud = isAudPath(pick.path);
      const imp = await api().directorImportMedia({ projectId: project.id, srcPath: pick.path, category: isAud ? "audio" : "chapter_assets" });
      if (!imp || !imp.ok) { notify((imp && imp.error) || "导入失败", "err"); return; }
      const realDur = (isAud || isVidPath(imp.path)) ? await probeMediaDuration(imp.path) : 0;
      if (!Array.isArray(chapter.assets)) chapter.assets = [];
      chapter.assets.push(C().createDefaultAsset({
        kind: isAud ? "audio" : "video",
        name: imp.name || "导入素材",
        mediaPath: imp.path,
        durationSec: realDur || undefined,
      }));
      saveProject();
      nle.binTab = isAud ? "audio" : "assets";
      if (!isAud) nle.binAssetCat = "video";
      notify("已导入至素材箱，可直接拖入时间轴", "ok");
      rerender();
    };
    binBar.append(searchInp, impMediaBtn);
    if (nle.binTab === "export") binBar.style.display = "none";
    bin.appendChild(binBar);

    const binBody = el("div", "dr-scroll dr-nle-bin-body");
    binBody.dataset.drScroll = "nle-bin";
    if (window.MTDirectorEngine && typeof window.MTDirectorEngine.bindExternalFileDropZone === "function") {
      window.MTDirectorEngine.bindExternalFileDropZone(binBody, {
        allowedKinds: ["video", "audio"],
        canAccept: () => nle.binTab !== "export",
        notify,
        onDropFiles: async (accepted, rejected) => {
          if (!api().directorImportMedia) { notify("导入接口未就绪", "err"); return; }
          if (!Array.isArray(chapter.assets)) chapter.assets = [];
          let addedVid = 0;
          let addedAud = 0;
          for (const f of accepted) {
            const isAud = f.kind === "audio";
            const imp = await api().directorImportMedia({
              projectId: project.id,
              srcPath: f.path,
              category: isAud ? "audio" : "chapter_assets",
              chapterIndex: Number(chapter.index) || 1,
              isChapter: true,
            });
            if (!imp || !imp.ok || !imp.path) continue;
            const realDur = await probeMediaDuration(imp.path);
            chapter.assets.push(C().createDefaultAsset({
              kind: isAud ? "audio" : "video",
              name: imp.name || f.name.replace(/\.[^.]+$/, "") || "导入素材",
              mediaPath: imp.path,
              durationSec: realDur || undefined,
              audioProfile: isAud ? { role: "bgm" } : undefined,
              videoRole: !isAud ? "ref_clip" : undefined,
            }));
            if (isAud) addedAud++;
            else addedVid++;
          }
          const total = addedVid + addedAud;
          if (!total) { notify("未成功导入任何音视频文件", "err"); return; }
          saveProject();
          nle.binTab = addedVid > 0 ? "assets" : "audio";
          if (addedVid > 0) nle.binAssetCat = "video";
          notify(`已拖入 ${total} 个素材至素材箱（视频 ${addedVid} · 音频 ${addedAud}${rejected.length ? ` · 忽略 ${rejected.length} 个不支持文件` : ""}）`, rejected.length ? "warn" : "ok");
          rerender();
        },
      });
    }
    const grid = el("div", "dr-nle-bin-grid");
    const q = nle.binQuery.trim().toLowerCase();

    const fillBinGrid = () => {
      grid.innerHTML = "";
      grid.className = nle.binTab === "assets" ? "dr-nle-bin-groups" : "dr-nle-bin-grid";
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
          const hasVid = !!(take && take.path && isVidPath(take.path));
          const thumbPath = (take && take.path) || (sh.continuity && sh.continuity.startFramePath) || "";
          const clipPath = hasVid ? take.path : "";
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
              kind: "video",
              label: `${sh.code}${sh.title ? " · " + sh.title : ""}`,
              path: clipPath,
              timelineStartSec: end,
              durationSec: dur,
            });
          };
          grid.appendChild(buildMediaTile({
            item: {
              kind: "video",
              label: `${sh.code}${sh.title ? " · " + sh.title : ""}`,
              fromShotId: sh.id,
              defaultTrackId: defTr,
              placeholder: clipPath ? sh.code : `分镜×${(sh.subShots || []).length || 1}`,
              addTitle: "追加至视频轨道末尾",
              isShot: true,
            },
            badge: sh.code,
            durationSec: dur,
            isAudio: false,
            mediaPath: thumbPath,
            multiCount: vidTakes.length,
            isExpanded: isExp,
            extraDragPayload: { clipPath },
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
        const catOfAsset = (a) => {
          const pth = C().assetThumbPathOf(a) || a.mediaPath || "";
          if (a.kind === "video" || (pth && isVidPath(pth))) return "video";
          if (a.kind === "character") return "character";
          if (a.kind === "scene") return "scene";
          return "prop";
        };
        const CAT_META = [
          ["character", "人物", "仅预览参考", false],
          ["scene", "场景", "仅预览参考", false],
          ["prop", "物品", "仅预览参考", false],
          ["video", "视频", "可拖入时间轴", true],
        ];
        const catBar = el("div", "dr-nle-bin-cats");
        [["all", "全部"], ["character", "人物"], ["scene", "场景"], ["prop", "物品"], ["video", "视频"]].forEach(([cid, clbl]) => {
          const cb = el("button", "dr-nle-bin-cat-btn" + (nle.binAssetCat === cid ? " on" : ""), clbl);
          cb.type = "button";
          cb.onclick = () => {
            nle.binAssetCat = cid;
            fillBinGrid();
          };
          catBar.appendChild(cb);
        });
        grid.appendChild(catBar);

        if (!eff.length) {
          grid.appendChild(el("div", "dr-mu", "暂无匹配素材，可点击右上「+ 导入」视频/音频，或在「章节与片段」激活全局素材。"));
          return;
        }
        const buckets = { character: [], scene: [], prop: [], video: [] };
        eff.forEach((a) => {
          const c = catOfAsset(a);
          if (buckets[c]) buckets[c].push(a);
          else buckets.prop.push(a);
        });
        const renderCatOrder = nle.binAssetCat === "all"
          ? CAT_META.filter(([cid]) => buckets[cid] && buckets[cid].length > 0)
          : CAT_META.filter(([cid]) => cid === nle.binAssetCat);

        if (!renderCatOrder.length) {
          grid.appendChild(el("div", "dr-mu", "当前筛选分类下暂无素材。"));
          return;
        }

        renderCatOrder.forEach(([cid, clbl, tagTxt, allowAdd]) => {
          const items = buckets[cid] || [];
          const grpEl = el("div", "dr-nle-bin-group");
          grpEl.dataset.binCat = cid;
          const hdEl = el("div", "dr-nle-bin-group-hd");
          hdEl.append(
            el("span", "", `${clbl} (${items.length})`),
            el("span", "dr-nle-bin-group-tag", tagTxt),
          );
          grpEl.appendChild(hdEl);
          if (!items.length) {
            grpEl.appendChild(el("div", "dr-mu", `暂无${clbl}素材。`));
            grid.appendChild(grpEl);
            return;
          }
          const subGrid = el("div", "dr-nle-bin-grid");
          items.forEach((a) => {
            const pth = C().assetThumbPathOf(a) || a.mediaPath || "";
            const isVideoItem = cid === "video" || a.kind === "video" || (pth && isVidPath(pth));
            const vidGal = isVideoItem && Array.isArray(a.refGallery)
              ? a.refGallery.filter((g) => g && g.path && isVidPath(g.path))
              : [];
            const hasMulti = isVideoItem && vidGal.length > 1;
            const expKey = "asset:" + a.id;
            const isExp = hasMulti && nle.expandedBinKey === expKey;
            const isStaticRef = !allowAdd || !isVideoItem;
            const knownDur = isStaticRef ? 0 : getKnownMediaDuration(pth, a);
            const defTr = firstTrackIdOfKind(tl, "video");
            const pInfo = !isVideoItem && ST() && typeof ST().resolveAssetPromptInfo === "function"
              ? ST().resolveAssetPromptInfo(a)
              : null;
            const addAtPh = isStaticRef ? null : async () => {
              if (isExp) nle.expandedBinKey = "";
              const realDur = knownDur > 0 ? knownDur : (await probeMediaDuration(pth)) || 5;
              if (realDur > 0 && !a.durationSec) a.durationSec = realDur;
              runOp({
                type: "add_clip",
                trackId: defTr,
                kind: "video",
                label: a.name || "视频",
                path: pth,
                timelineStartSec: nle.playheadSec,
                durationSec: realDur,
                sourceDurationSec: realDur > 0 ? realDur : undefined,
              });
            };
            subGrid.appendChild(buildMediaTile({
              item: {
                kind: isStaticRef ? "image" : "video",
                label: a.name || "素材",
                defaultTrackId: defTr,
                placeholder: clbl,
                addTitle: "插入到播放头位置",
                promptInfo: pInfo,
              },
              badge: a._source === "global" ? "全局" : "本章",
              durationSec: isStaticRef ? 0 : (pth ? knownDur : 0),
              isAudio: false,
              mediaPath: pth,
              multiCount: isStaticRef ? 0 : vidGal.length,
              isExpanded: isExp,
              allowTimelineAdd: !isStaticRef,
              onClick: hasMulti
                ? () => { nle.expandedBinKey = isExp ? "" : expKey; fillBinGrid(); }
                : null,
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
              subGrid.appendChild(drawer);
            }
          });
          grpEl.appendChild(subGrid);
          grid.appendChild(grpEl);
        });
        const needProbe = buckets.video.map((a) => C().assetThumbPathOf(a) || a.mediaPath || "").filter((p) => p && !isImgPath(p));
        probeMediaDurationsBatch(needProbe, () => {
          buckets.video.forEach((a) => {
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
      syncBtn.title = "仅补入尚未入轨的镜头，不删除音轨音乐或注释，也不修改已入轨镜头";
      syncBtn.style.cssText = "width:100%;margin-bottom:8px;";
      syncBtn.onclick = () => {
        const beforeIds = new Set((tl.clips || []).map((c) => c && c.id).filter(Boolean));
        const nextTl = C().syncTimelineFromShots(chapter, project, "upsert");
        const addedCount = (nextTl.clips || []).filter((c) => c && !beforeIds.has(c.id)).length;
        if (addedCount === 0) {
          notify("全部镜头均已在时间轴中，未修改现有内容", "ok");
          return;
        }
        pushUndo(tl);
        chapter.timeline = nextTl;
        saveProject();
        notify(`已补入 ${addedCount} 个缺失镜头（原有音轨与已入轨镜头均已保留）`, "ok");
        rerender();
      };
      binBody.appendChild(syncBtn);
    }

    if (nle.binTab === "export") {
      const expPanel = el("div", "dr-nle-export-panel");
      const totalDur = Math.max(0, C().timelineDurationSec(tl));
      const vCnt = (tl.clips || []).filter((c) => c && (c.kind === "video" || c.kind === "image")).length;
      const aCnt = (tl.clips || []).filter((c) => c && c.kind === "audio").length;
      const stat = el("div", "dr-mu dr-mono", `总时长 ${C().fmtTc(totalDur, tl.fps || 24)} · 视频 ${vCnt} · 音频 ${aCnt}`);
      expPanel.appendChild(stat);

      const cMp4 = el("div", "dr-nle-export-card");
      cMp4.appendChild(el("div", "dr-lbl", "成片渲染 (MP4)"));
      cMp4.appendChild(el("div", "dr-mu", "将当前多轨时间轴（含淡入淡出与混音）渲染导出为 MP4 视频文件。"));
      const bMp4 = el("button", "dr-btn pri sm", "导出 MP4");
      bMp4.type = "button";
      bMp4.onclick = () => openExportModal(ctx, "mp4");
      cMp4.appendChild(bMp4);

      const cRaw = el("div", "dr-nle-export-card");
      cRaw.appendChild(el("div", "dr-lbl", "导出原素材（视频 / 音频）"));
      cRaw.appendChild(el("div", "dr-mu", "勾选时间轴、分镜或素材库中的视频与音频原文件，批量拷贝到指定文件夹（不修改源文件）。"));
      const bRaw = el("button", "dr-btn sm cyan", "导出原素材");
      bRaw.id = "drNleExportRawBtn";
      bRaw.type = "button";
      bRaw.onclick = () => openExportRawMediaModal(ctx);
      cRaw.appendChild(bRaw);

      const cToAsset = el("div", "dr-nle-export-card");
      cToAsset.appendChild(el("div", "dr-lbl", "剪辑成片导入素材"));
      cToAsset.appendChild(el("div", "dr-mu", "将当前完整时间轴或选中片段渲染后导入回视频素材库，供 HappyWan / Wan 3.0 作为 @视频1 进行参考修复。"));
      const bToAsset = el("button", "dr-btn sm cyan", "渲染成片并导入素材");
      bToAsset.id = "drNleImportCutAssetBtn";
      bToAsset.type = "button";
      bToAsset.onclick = () => openImportCutToAssetModal(ctx);
      cToAsset.appendChild(bToAsset);

      const cNle = el("div", "dr-nle-export-card");
      cNle.appendChild(el("div", "dr-lbl", "剪辑工程包 (NLE)"));
      cNle.appendChild(el("div", "dr-mu", "导出剪映草稿、FCPXML、OTIO、EDL 与 SRT 字幕工程文件。"));
      const bNle = el("button", "dr-btn sm", "导出 NLE");
      bNle.type = "button";
      bNle.onclick = () => openExportModal(ctx, "nle");
      cNle.appendChild(bNle);

      const cDvr = el("div", "dr-nle-export-card");
      cDvr.appendChild(el("div", "dr-lbl", "DaVinci Resolve 联动"));
      cDvr.appendChild(el("div", "dr-mu", "打包多轨时间轴并复制/派发 MCP 任务给 Agent 在达芬奇中自动建项导入。"));
      const bDvr = el("button", "dr-btn sm cyan", "导入达芬奇 (MCP)");
      bDvr.id = "drNleDavinciBtn";
      bDvr.type = "button";
      bDvr.onclick = () => openDavinciImportModal(ctx);
      cDvr.appendChild(bDvr);

      expPanel.append(cMp4, cRaw, cToAsset, cNle, cDvr);
      binBody.appendChild(expPanel);
    } else {
      fillBinGrid();
      binBody.appendChild(grid);
    }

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
    vid.className = "dr-nle-vid-layer is-back";
    vid.preload = "auto";
    vid.playsInline = true;
    vid.style.display = "block";
    vid.style.opacity = "0";
    const vidB = document.createElement("video");
    vidB.id = "drNleVideoB";
    vidB.className = "dr-nle-vid-layer is-back";
    vidB.preload = "auto";
    vidB.playsInline = true;
    vidB.style.display = "block";
    vidB.style.opacity = "0";
    const img = document.createElement("img");
    img.id = "drNleImg";
    img.style.display = "none";
    if (!nle.live3dCanvas) {
      const c3d = document.createElement("canvas");
      c3d.id = "drNle3dCanvas";
      c3d.className = "dr-nle-3d-canvas";
      c3d.style.display = "none";
      nle.live3dCanvas = c3d;
    }
    const canvas3dEl = nle.live3dCanvas;
    canvas3dEl.style.display = "none";
    const sbOverlay = el("div", "dr-nle-sb-overlay");
    sbOverlay.id = "drNleSbOverlay";
    sbOverlay.style.display = "none";
    const empty = el("div", "dr-mu", "拖入素材到下方时间轴，或点击「一键同步全部镜头入轨」");
    empty.id = "drNleEmpty";
    empty.style.cssText = "display:flex;align-items:center;justify-content:center;padding:12px;text-align:center;";
    const sub = el("div", "dr-nle-subtitle");
    sub.id = "drNleSub";
    sub.style.display = "none";
    const lyrOv = el("div", "dr-nle-lyrics-overlay");
    lyrOv.id = "drNleLyricsOverlay";
    lyrOv.style.display = "none";
    const pvBadge = el("div", "dr-nle-previz-badge");
    pvBadge.id = "drNlePrevizBadge";
    pvBadge.style.display = "none";
    mon.append(vid, img, canvas3dEl, sbOverlay, empty, pvBadge, sub, lyrOv);
    mon.insertBefore(vidB, img);
    nle.videoSlots = [vid, vidB];
    nle.activeVideoSlot = 0;
    nle.pendingVideoSlot = -1;
    nle.holdingVideoSlot = -1;
    nle.holdReleaseToken++;
    nle.activeVideoKey = "";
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
      if (nle.live3dPlayer && typeof nle.live3dPlayer.setAspectRatio === "function") {
        nle.live3dPlayer.setAspectRatio(arSel.value);
      }
      saveProject();
      if (nle.fullscreen) {
        mon.style.aspectRatio = arSel.value === "9:16" ? "9 / 16" : arSel.value === "1:1" ? "1 / 1" : arSel.value === "21:9" ? "21 / 9" : "16 / 9";
        nle.pendingRerenderAfterFs = true;
        return;
      }
      rerender();
    };
    const fsBtn = el("button", "dr-btn sm", nle.fullscreen ? "✕ 退出全屏" : "⛶ 全屏");
    fsBtn.id = "drNleFsBtn";
    fsBtn.title = nle.fullscreen ? "退出全屏播放 (F / Esc)" : "全屏播放 (F / 双击画面)";
    fsBtn.onclick = () => setNleFullscreen(!nle.fullscreen);
    ctrl.append(goStart, prevF, playBtn, nextF, tc, arSel, fsBtn);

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
    tSel.onclick = () => { nle.tool = "select"; softRefreshCurrentNle({ skipInspector: true, skipMonitor: true }); };
    const tRaz = el("button", "dr-btn sm" + (nle.tool === "razor" ? " on" : ""), "剃刀(B)");
    tRaz.onclick = () => { nle.tool = "razor"; softRefreshCurrentNle({ skipInspector: true, skipMonitor: true }); };
    const bSpl = el("button", "dr-btn sm", "分割(S)");
    bSpl.onclick = splitAtPlayhead;
    const bDel = el("button", "dr-btn sm bad", "删除");
    bDel.disabled = !hasDelTarget;
    bDel.onclick = () => deleteSelected(false);
    const bRipple = el("button", "dr-btn sm bad", "波纹删");
    bRipple.disabled = !hasDelTarget;
    bRipple.onclick = () => deleteSelected(true);
    const bSnap = el("button", "dr-btn sm" + (nle.snap ? " on" : ""), "磁吸(N)");
    bSnap.onclick = () => { nle.snap = !nle.snap; softRefreshCurrentNle({ skipTimeline: true, skipInspector: true, skipMonitor: true }); };
    const beatCfgTop = C().resolveTimelineBeatConfig ? C().resolveTimelineBeatConfig(tl, chapter, project) : null;
    const structTop = C().collectTimelineAudioStructure ? C().collectTimelineAudioStructure(tl, chapter, project) : { sections: [], markers: [] };
    const bRuler = el("button", "dr-btn sm" + (nle.rulerMode === "bars" ? " on" : ""), nle.rulerMode === "bars" ? "小节:拍" : "秒/帧");
    bRuler.title = beatCfgTop ? `切换时间标尺：秒/帧 ↔ 小节:拍（当前 ${beatCfgTop.bpm} BPM）` : "切换小节:拍标尺（请先在音频资产设置浮点 BPM 或由外部 MCP 写入）";
    bRuler.onclick = () => {
      if (!beatCfgTop && nle.rulerMode === "time") {
        notify("当前时间轴尚未关联 BPM / Beat Grid，请先在音频资产或通过 MCP 设置", "warn");
        return;
      }
      nle.rulerMode = nle.rulerMode === "bars" ? "time" : "bars";
      softRefreshCurrentNle({ skipInspector: true, skipMonitor: true });
    };
    const bBeatSnap = el("button", "dr-btn sm" + (nle.beatSnap ? " on" : ""), nle.beatSubdiv === 2 ? "吸附半拍" : "吸附拍");
    bBeatSnap.title = "点击切换拍点吸附（有 BPM 时生效），右键切换 1拍 / 半拍";
    bBeatSnap.onclick = () => { nle.beatSnap = !nle.beatSnap; softRefreshCurrentNle({ skipInspector: true, skipMonitor: true }); };
    bBeatSnap.oncontextmenu = (ev) => {
      ev.preventDefault();
      nle.beatSubdiv = nle.beatSubdiv === 2 ? 1 : 2;
      nle.beatSnap = true;
      softRefreshCurrentNle({ skipInspector: true, skipMonitor: true });
    };
    const bWaveMode = el("button", "dr-btn sm" + (nle.waveColorMode === "rgb3" ? " on" : ""), nle.waveColorMode === "rgb3" ? "三频彩波" : "单色波形");
    bWaveMode.title = "切换分层三频段波形（低频红=鼓/贝斯 · 中频黄=人声/琴 · 高频青=镲/弦乐 + 能量线）与单色波形";
    bWaveMode.onclick = () => {
      nle.waveColorMode = nle.waveColorMode === "rgb3" ? "mono" : "rgb3";
      scheduleWaveRepaint();
      rerender();
    };
    const bMrk = el("button", "dr-btn sm", "+ 标针");
    bMrk.title = "在播放头位置添加瞬态/卡点标针";
    bMrk.onclick = () => openAddMarkerModal(ctx);
    let bMrkToggle = null;
    if (structTop.markers.length > 0 || !nle.showMarkers) {
      bMrkToggle = el("button", "dr-btn sm" + (nle.showMarkers ? " on" : ""), nle.showMarkers ? "👁 标针" : "隐 标针");
      bMrkToggle.id = "drNleToggleMarkersBtn";
      bMrkToggle.title = nle.showMarkers
        ? "点击隐藏时间轴上的全部标针（不影响已保存的标针数据）"
        : "标针已隐藏，点击重新显示";
      bMrkToggle.onclick = () => {
        setShowMarkers(!nle.showMarkers);
        rerender();
      };
    }
    let mrkFilterSel = null;
    if (nle.showMarkers && structTop.markers.length > 0) {
      mrkFilterSel = el("select", "dr-select sm");
      mrkFilterSel.title = "按类型筛选瞬态标针";
      mrkFilterSel.style.maxWidth = "96px";
      const allO = el("option", "", `标针: 全部(${structTop.markers.length})`);
      allO.value = "all";
      if (nle.markerKindFilter === "all") allO.selected = true;
      mrkFilterSel.appendChild(allO);
      (C().AUDIO_MARKER_KINDS || []).forEach((k) => {
        const cnt = structTop.markers.filter((m) => m.kind === k.id).length;
        if (!cnt) return;
        const o = el("option", "", `${k.label} (${cnt})`);
        o.value = k.id;
        if (nle.markerKindFilter === k.id) o.selected = true;
        mrkFilterSel.appendChild(o);
      });
      mrkFilterSel.onchange = () => {
        nle.markerKindFilter = mrkFilterSel.value || "all";
        rerender();
      };
    }
    const bUndo = el("button", "dr-btn sm", "撤销");
    bUndo.id = "drNleUndoBtn";
    bUndo.disabled = !canUndoAny();
    bUndo.onclick = doUndo;
    const bRedo = el("button", "dr-btn sm", "重做");
    bRedo.id = "drNleRedoBtn";
    bRedo.disabled = !canRedoAny();
    bRedo.onclick = doRedo;
    const bSub = el("button", "dr-btn sm", "+ 注释");
    bSub.title = "在播放头位置新增注释（注释轨，Agent 可通过 MCP 读取）";
    bSub.onclick = () => addNoteAt(ctx, nle.playheadSec);
    const pvBarData = C().collectTimelinePrevizTracks ? C().collectTimelinePrevizTracks(chapter, tl) : null;
    const bTracks = el("button", "dr-btn sm", "轨道 ▾");
    bTracks.title = "新建多条注释轨 / 视频轨 / 音频轨，或同类轨道批量设置参数";
    bTracks.onclick = (ev) => {
      if (!ST() || typeof ST().openContextMenu !== "function") return;
      const pvMenuItems = [];
      if (pvBarData && (pvBarData.has3d || pvBarData.hasSketch)) {
        pvMenuItems.push({ sep: true }, { header: "下方预演轨显示" });
        if (pvBarData.has3d) {
          pvMenuItems.push({
            label: pvBarData.state.show3d ? "隐藏 3D 预演轨" : "显示 3D 预演轨",
            onClick: () => runOp({ type: "set_previz_track", show3d: !pvBarData.state.show3d }),
          });
        }
        if (pvBarData.hasSketch) {
          pvMenuItems.push({
            label: pvBarData.state.showSketch ? "隐藏 漫画分镜预演轨" : "显示 漫画分镜预演轨",
            onClick: () => runOp({ type: "set_previz_track", showSketch: !pvBarData.state.showSketch }),
          });
        }
      }
      ST().openContextMenu(ev, [
        { header: "新建轨道（均支持多轨）" },
        {
          label: "+ 新建注释轨",
          onClick: () => runOp({ type: "add_track", kind: "text", position: "bottom" }),
        },
        {
          label: "+ 新建视频轨",
          onClick: () => runOp({ type: "add_track", kind: "video", position: "top" }),
        },
        {
          label: "+ 新建音频轨",
          onClick: () => runOp({ type: "add_track", kind: "audio", position: "bottom" }),
        },
        { sep: true },
        { header: "同类轨道批量设置" },
        {
          label: "批量设置注释轨参数…",
          onClick: () => openBatchTrackSettingsModal(ctx, "text"),
        },
        {
          label: "批量设置视频轨参数…",
          onClick: () => openBatchTrackSettingsModal(ctx, "video"),
        },
        {
          label: "批量设置音频轨参数…",
          onClick: () => openBatchTrackSettingsModal(ctx, "audio"),
        },
        ...pvMenuItems,
      ], { anchorEl: bTracks });
    };
    let bPrevizBar = null;
    if (pvBarData && (pvBarData.has3d || pvBarData.hasSketch)) {
      const pvModeLbl = pvBarData.effectiveActiveMode === "3d"
        ? "🧊 预演: 3D"
        : pvBarData.effectiveActiveMode === "sketch"
          ? "✎ 预演: 漫画"
          : "预演轨";
      const allHidden = (!pvBarData.has3d || !pvBarData.state.show3d) && (!pvBarData.hasSketch || !pvBarData.state.showSketch);
      bPrevizBar = el("button", "dr-btn sm" + (pvBarData.effectiveActiveMode !== "none" ? " on" : ""), pvModeLbl + (allHidden ? "(隐)" : "") + " ▾");
      bPrevizBar.type = "button";
      bPrevizBar.id = "drNlePrevizBarBtn";
      bPrevizBar.title = "切换下方预演轨（3D 预演 / 漫画分镜预演互斥激活），或显示/隐藏预演轨";
      bPrevizBar.onclick = (ev) => {
        if (!ST() || typeof ST().openContextMenu !== "function") return;
        const items = [{ header: "激活预览（每次仅激活一种）" }];
        if (pvBarData.has3d) {
          items.push({
            label: `${pvBarData.effectiveActiveMode === "3d" ? "● " : "○ "}激活 3D 预演`,
            onClick: () => runOp({ type: "set_previz_track", activeMode: "3d" }),
          });
        }
        if (pvBarData.hasSketch) {
          items.push({
            label: `${pvBarData.effectiveActiveMode === "sketch" ? "● " : "○ "}激活 漫画分镜预演`,
            onClick: () => runOp({ type: "set_previz_track", activeMode: "sketch" }),
          });
        }
        items.push({
          label: `${pvBarData.effectiveActiveMode === "none" ? "● " : "○ "}关闭预演（显示成片视频轨）`,
          onClick: () => runOp({ type: "set_previz_track", activeMode: "none" }),
        });
        if (pvBarData.has3d) {
          const curSh3d = pvBarData.state.shadeMode3d || "shaded";
          items.push({ sep: true }, { header: "3D 着色模式（实时）" });
          [["shaded", "原色"], ["clay", "白模"], ["wire", "线框"], ["depth", "深度"]].forEach(([sid, slbl]) => {
            items.push({
              label: `${curSh3d === sid ? "● " : "○ "}${slbl}`,
              onClick: () => runOp({ type: "set_previz_track", shadeMode3d: sid }),
            });
          });
        }
        items.push({ sep: true }, { header: "轨道显示 / 隐藏" });
        if (pvBarData.has3d) {
          items.push({
            label: pvBarData.state.show3d ? "👁 隐藏 3D 预演轨" : "隐 显示 3D 预演轨",
            onClick: () => runOp({ type: "set_previz_track", show3d: !pvBarData.state.show3d }),
          });
        }
        if (pvBarData.hasSketch) {
          items.push({
            label: pvBarData.state.showSketch ? "👁 隐藏 漫画分镜预演轨" : "隐 显示 漫画分镜预演轨",
            onClick: () => runOp({ type: "set_previz_track", showSketch: !pvBarData.state.showSketch }),
          });
        }
        ST().openContextMenu(ev, items, { anchorEl: bPrevizBar });
      };
    }
    const bAudioLock = el("button", "dr-btn sm dr-nle-lock-btn " + (nle.audioSyncLock ? "on is-locked" : "is-unlocked"));
    bAudioLock.type = "button";
    bAudioLock.id = "drNleAudioLockBtn";
    const renderAudioLockBtnState = () => {
      bAudioLock.className = "dr-btn sm dr-nle-lock-btn " + (nle.audioSyncLock ? "on is-locked" : "is-unlocked");
      bAudioLock.dataset.audioSyncLock = nle.audioSyncLock ? "1" : "0";
      bAudioLock.title = nle.audioSyncLock
        ? "音频联动已锁定：移动音频时，歌词轨、乐器轨、段落/标针与拍点网格将同步移动。点击解锁以单独移动音频对轨。"
        : "音频联动已解锁：移动音频时仅移动音频片段本身，歌词/乐器/段落/标针/拍点保持原位不动，方便对轨。点击重新锁定。";
      bAudioLock.innerHTML = nle.audioSyncLock
        ? '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1.6"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg><span>联动</span>'
        : '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1.6"/><path d="M5.5 7V5a2.5 2.5 0 0 1 4.8-1"/></svg><span>已解锁</span>';
    };
    renderAudioLockBtnState();
    bAudioLock.onclick = () => {
      nle.audioSyncLock = !nle.audioSyncLock;
      softRefreshCurrentNle({ skipTimeline: true, skipInspector: true, skipMonitor: true });
      notify(
        nle.audioSyncLock
          ? "已锁定音频联动：移动音频时附属内容将保持当前偏移同步移动"
          : "已解锁音频联动：移动音频时歌词/乐器/标针/拍点将保持原位不动",
        nle.audioSyncLock ? "ok" : "warn",
      );
    };
    const postVidClips = getPostProcessableVideoClips(tl);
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

    bar.append(tSel, tRaz, bSpl, bDel, bRipple, bSnap, bRuler, bBeatSnap, bAudioLock, bWaveMode, bUndo, bRedo, bSub, bTracks);
    if (bPrevizBar) bar.appendChild(bPrevizBar);
    bar.appendChild(bMrk);
    if (bMrkToggle) bar.appendChild(bMrkToggle);
    if (mrkFilterSel) bar.appendChild(mrkFilterSel);
    bar.append(bDetach, sp, zOut, zInp, zIn, zLbl, zFit);
    tlWrap.appendChild(bar);

    // 三频彩色波形图例 + 单频段独显切换 + 悬停实时占比读数
    const hasAudioOnTl = (tl.clips || []).some((c) => c && c.kind === "audio" && c.path);
    const WAVE_IDLE_HINT = "悬停波形看频段占比 · 点色块可单独高亮某一频段";
    if (nle.waveColorMode === "rgb3" && hasAudioOnTl) {
      const leg = el("div", "dr-nle-wave-legend");
      const chipsWrap = el("div", "dr-row-nw");
      chipsWrap.style.gap = "4px";
      const makeBandChip = (id, label, color) => {
        const active = (nle.waveBandFocus || "all") === id;
        const btn = el("button", "dr-wave-chip" + (active ? " on" : ""));
        btn.type = "button";
        if (color) {
          const dot = el("span", "dr-wave-dot");
          dot.style.background = color;
          btn.appendChild(dot);
        }
        btn.appendChild(el("span", "", label));
        btn.title = id === "all" ? "显示低/中/高三频段垂直堆叠波形" : `仅高亮 ${label}（再次点击恢复全部）`;
        btn.onclick = () => {
          nle.waveBandFocus = (id !== "all" && nle.waveBandFocus === id) ? "all" : id;
          chipsWrap.querySelectorAll(".dr-wave-chip[data-band]").forEach((c) => {
            c.classList.toggle("on", c.dataset.band === nle.waveBandFocus);
          });
          scheduleWaveRepaint();
        };
        btn.dataset.band = id;
        return btn;
      };
      chipsWrap.append(
        makeBandChip("all", "全部", ""),
        makeBandChip("low", "低频 鼓/贝斯", "#f85149"),
        makeBandChip("mid", "中频 人声/琴", "#f5b82e"),
        makeBandChip("high", "高频 镲/弦乐", "#22d3ee"),
      );
      const eBtn = el("button", "dr-wave-chip" + (nle.waveShowEnergyLine !== false ? " on" : ""), "〰 能量线");
      eBtn.type = "button";
      eBtn.title = "开关白色平滑 RMS 能量折线（用于识别爆发 Drop 与抽空段）";
      eBtn.onclick = () => {
        nle.waveShowEnergyLine = nle.waveShowEnergyLine === false;
        eBtn.classList.toggle("on", nle.waveShowEnergyLine);
        scheduleWaveRepaint();
      };
      chipsWrap.appendChild(eBtn);
      const readout = el("span", "dr-wave-readout dr-mono", WAVE_IDLE_HINT);
      readout.id = "drNleWaveReadout";
      leg.append(chipsWrap, readout);
      tlWrap.appendChild(leg);
    }

    const tlBody = el("div", "dr-nle-tl-body");
    tlBody.style.gridTemplateColumns = `${Math.round(nle.headsWidth)}px 5px minmax(0, 1fr)`;
    const heads = el("div", "dr-nle-heads");
    heads.dataset.drScroll = "nle-heads";
    tlBody.appendChild(heads);

    const vSplitHeads = el("div", "dr-nle-vsplit dr-nle-heads-split");
    vSplitHeads.title = "拖动调整左侧轨道区宽度（双击恢复默认）";
    vSplitHeads.addEventListener("dblclick", () => {
      nle.headsWidth = DEFAULT_HEADS_W;
      writeStoredNum(LS_HEADS_W, nle.headsWidth);
      tlBody.style.gridTemplateColumns = `${Math.round(nle.headsWidth)}px 5px minmax(0, 1fr)`;
      scheduleWaveRepaint();
    });
    vSplitHeads.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      vSplitHeads.classList.add("is-dragging");
      const startX = ev.clientX;
      const origW = nle.headsWidth;
      const onMove = (e2) => {
        nle.headsWidth = Math.max(124, Math.min(340, origW + (e2.clientX - startX)));
        tlBody.style.gridTemplateColumns = `${Math.round(nle.headsWidth)}px 5px minmax(0, 1fr)`;
      };
      const onUp = () => {
        vSplitHeads.classList.remove("is-dragging");
        writeStoredNum(LS_HEADS_W, Math.round(nle.headsWidth));
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        scheduleWaveRepaint();
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });
    tlBody.appendChild(vSplitHeads);

    const lanesWrap = el("div", "dr-nle-lanes");
    lanesWrap.dataset.drScroll = "nle-lanes";
    if (nle.pendingScrollLeft !== null) {
      lanesWrap.dataset.drScrollTargetLeft = String(Math.max(0, Math.round(nle.pendingScrollLeft)));
      nle.scrollLeft = Math.max(0, Math.round(nle.pendingScrollLeft));
      nle.pendingScrollLeft = null;
    }
    const syncHeadsScrollPad = () => {
      const sbH = Math.max(0, Math.round(lanesWrap.offsetHeight - lanesWrap.clientHeight));
      const padEl = heads.querySelector(".dr-nle-heads-sb-pad");
      if (padEl) padEl.style.height = `${sbH}px`;
      heads.scrollTop = lanesWrap.scrollTop;
    };
    lanesWrap.addEventListener("scroll", () => {
      syncHeadsScrollPad();
      nle.scrollLeft = lanesWrap.scrollLeft;
      nle.scrollTop = lanesWrap.scrollTop;
      scheduleWaveRepaint();
    });
    heads.addEventListener("wheel", (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.18 : 0.85;
        applyLiveZoom(nle.pxPerSec * factor, null, null);
        return;
      }
      if (e.shiftKey && Math.abs(e.deltaY) > 0) {
        e.preventDefault();
        lanesWrap.scrollLeft += e.deltaY;
        nle.scrollLeft = lanesWrap.scrollLeft;
        return;
      }
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && Math.abs(e.deltaX) > 0) {
        e.preventDefault();
        lanesWrap.scrollLeft += e.deltaX;
        nle.scrollLeft = lanesWrap.scrollLeft;
        return;
      }
      syncHeadsScrollPad();
      const maxTop = Math.max(0, lanesWrap.scrollHeight - lanesWrap.clientHeight);
      if (maxTop > 0 && Math.abs(e.deltaY) > 0) {
        e.preventDefault();
        const nextTop = Math.max(0, Math.min(maxTop, lanesWrap.scrollTop + e.deltaY));
        lanesWrap.scrollTop = nextTop;
        heads.scrollTop = nextTop;
        nle.scrollTop = nextTop;
      }
    }, { passive: false });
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
    inner.addEventListener("dragstart", (e) => {
      if (!nle.draggingBinItem) {
        e.preventDefault();
        e.stopPropagation();
      }
    });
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
      if (sameGroup.length > 1) {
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
      if (isAud && hasAudioClipsOnTrack(tr, tl)) {
        const showInst = shouldShowInstrumentLane(tr, tl, project, chapter);
        const instBtn = el("button", "dr-btn xs" + (showInst ? " on" : ""), "器");
        instBtn.dataset.trackInstBtn = "1";
        instBtn.title = showInst ? "隐藏乐器轨" : "显示乐器轨（钢琴华彩 / 吉他 Solo 等）";
        instBtn.onclick = () => runOp({ type: "update_track", trackId: tr.id, showInstruments: !showInst });
        btns.appendChild(instBtn);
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
      } else if (tr.kind === "text") {
        const isHidden = tr.visible === false || !!tr.muted;
        const vBtn = el("button", "dr-btn xs" + (isHidden ? " bad" : ""), isHidden ? "隐" : "👁");
        vBtn.dataset.trackVis = "1";
        vBtn.title = isHidden ? "显示注释轨画面叠加" : "隐藏注释轨画面叠加";
        vBtn.onclick = () => runOp({ type: "update_track", trackId: tr.id, visible: isHidden, muted: !isHidden });
        btns.appendChild(vBtn);
      } else {
        const mBtn = el("button", "dr-btn xs" + (tr.muted ? " bad" : ""), tr.muted ? "隐" : "👁");
        mBtn.dataset.trackVis = "1";
        mBtn.title = tr.muted ? "开启音频轨（取消静音）" : "关闭音频轨（静音）";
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
        const kindCn = tr.kind === "audio" ? "音频轨" : tr.kind === "text" ? "注释轨" : "视频轨";
        ST().openContextMenu(ev, [
          { header: `轨道 · ${tr.name}` },
          {
            label: `+ 新建${kindCn}`,
            onClick: () => runOp({
              type: "add_track",
              kind: tr.kind,
              position: tr.kind === "video" ? "top" : "bottom",
            }),
          },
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
          (idxInGroup > 0) ? {
            label: "上移轨道",
            onClick: () => runOp({ type: "reorder_tracks", trackId: tr.id, targetIndex: idxInGroup - 1 }),
          } : null,
          (idxInGroup >= 0 && idxInGroup < sameKindCnt - 1) ? {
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
          } : tr.kind === "text" ? {
            label: (tr.visible === false || !!tr.muted) ? "显示注释轨画面" : "隐藏注释轨画面",
            onClick: () => {
              const isHidden = tr.visible === false || !!tr.muted;
              runOp({ type: "update_track", trackId: tr.id, visible: isHidden, muted: !isHidden });
            },
          } : {
            label: tr.muted ? "取消静音" : "静音轨道",
            onClick: () => runOp({ type: "update_track", trackId: tr.id, muted: !tr.muted }),
          },
          tr.kind === "video" ? {
            label: tr.visible === false ? "显示视频轨画面" : "隐藏视频轨画面",
            onClick: () => runOp({ type: "update_track", trackId: tr.id, visible: tr.visible === false }),
          } : null,
          tr.kind === "audio" && hasVocal ? {
            label: tr.visible === false ? "在预览显示歌词字幕" : "在预览隐藏歌词字幕",
            onClick: () => runOp({ type: "update_track", trackId: tr.id, visible: tr.visible === false }),
          } : null,
          tr.kind === "audio" && hasAudioClipsOnTrack(tr, tl) ? {
            label: shouldShowInstrumentLane(tr, tl, project, chapter) ? "隐藏乐器轨" : "显示乐器轨",
            onClick: () => runOp({ type: "update_track", trackId: tr.id, showInstruments: !shouldShowInstrumentLane(tr, tl, project, chapter) }),
          } : null,
          {
            label: tr.locked ? "解锁轨道" : "锁定轨道",
            onClick: () => runOp({ type: "update_track", trackId: tr.id, locked: !tr.locked }),
          },
          { sep: true },
          tr.kind === "text" ? {
            label: "全部注释轨设为隐藏",
            onClick: () => runOp({ type: "batch_update_tracks", kind: "text", patch: { muted: true, visible: false } }),
          } : tr.kind === "video" ? {
            label: "全部视频轨静音原声",
            onClick: () => runOp({ type: "batch_update_tracks", kind: "video", patch: { muted: true } }),
          } : {
            label: "全部音频轨静音",
            onClick: () => runOp({ type: "batch_update_tracks", kind: "audio", patch: { muted: true } }),
          },
          tr.kind === "text" ? {
            label: "全部注释轨设为显示",
            onClick: () => runOp({ type: "batch_update_tracks", kind: "text", patch: { muted: false, visible: true } }),
          } : tr.kind === "video" ? {
            label: "全部视频轨显示画面",
            onClick: () => runOp({ type: "batch_update_tracks", kind: "video", patch: { visible: true } }),
          } : {
            label: "全部音频轨取消静音",
            onClick: () => runOp({ type: "batch_update_tracks", kind: "audio", patch: { muted: false } }),
          },
          tr.kind === "audio" && hasVocal ? {
            label: "全部歌词轨隐藏预览",
            onClick: () => runOp({ type: "batch_update_tracks", kind: "audio", patch: { visible: false } }),
          } : null,
          tr.kind === "audio" && hasVocal ? {
            label: "全部歌词轨显示预览",
            onClick: () => runOp({ type: "batch_update_tracks", kind: "audio", patch: { visible: true } }),
          } : null,
          {
            label: `批量设置全部${kindCn}参数…`,
            onClick: () => openBatchTrackSettingsModal(ctx, tr.kind),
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
      const isLyrHidden = tr.visible === false;
      const vBtn = el("button", "dr-btn xs" + (isLyrHidden ? " bad" : ""), isLyrHidden ? "隐" : "👁");
      vBtn.dataset.trackVis = "1";
      vBtn.dataset.lyricsVis = "1";
      vBtn.title = isLyrHidden ? "显示此歌词轨预览字幕" : "隐藏此歌词轨预览字幕（保留时间轴歌词条）";
      vBtn.onclick = () => runOp({ type: "update_track", trackId: tr.id, visible: isLyrHidden });
      btns.appendChild(vBtn);
      const hideB = el("button", "dr-btn xs", "✕");
      hideB.title = "隐藏此音轨的歌词条（可在音轨头点「词」重新显示）";
      hideB.onclick = () => runOp({ type: "update_track", trackId: tr.id, showLyrics: false });
      btns.appendChild(hideB);
      lh.append(lbl, btns);
      heads.appendChild(lh);
    }

    function renderInstrumentHeadItem(tr) {
      const ih = el("div", "dr-nle-inst-head");
      ih.dataset.instForTrack = tr.id;
      const lbl = el("span", "", "🎹 乐器");
      const btns = el("div", "dr-row-nw");
      const firstAud = (tl.clips || []).find((c) => c && c.trackId === tr.id && c.kind === "audio");
      if (firstAud) {
        const addB = el("button", "dr-btn xs", "+");
        addB.title = "在当前播放头处添加乐器片段";
        addB.onclick = () => {
          const localStart = Math.max(0, (nle.playheadSec - overlayBaseOf(firstAud)) * normSpeed(firstAud.speed) + (Number(firstAud.sourceInSec) || 0));
          openAddInstrumentCueModal(ctx, firstAud, C().round3(localStart), null);
        };
        btns.appendChild(addB);
      }
      const hideB = el("button", "dr-btn xs", "✕");
      hideB.title = "隐藏乐器轨（可在音轨头点「器」重新显示）";
      hideB.onclick = () => runOp({ type: "update_track", trackId: tr.id, showInstruments: false });
      btns.appendChild(hideB);
      ih.append(lbl, btns);
      heads.appendChild(ih);
    }

    const PREVIZ_3D_SHADES = [["shaded", "原色"], ["clay", "白模"], ["wire", "线框"], ["depth", "深度"]];

    function renderPrevizHeadItem(kind, pvData) {
      const is3d = kind === "3d";
      const isActive = pvData.effectiveActiveMode === kind;
      const isHidden = is3d ? !pvData.state.show3d : !pvData.state.showSketch;
      const curShade3d = (pvData.state && pvData.state.shadeMode3d) || "shaded";
      const count = (is3d ? pvData.items3d : pvData.itemsSketch).length;
      const h = el("div", `dr-nle-previz-head kind-${kind}${isActive ? " is-active" : ""}${isHidden ? " is-hidden-track" : ""}`);
      h.dataset.previzHead = kind;
      h.title = `${is3d ? "3D 预演轨" : "漫画分镜预演轨"}（共 ${count} 段${isHidden ? " · 已隐藏" : ""}）· 每次仅可激活一种预演`;
      const topRow = el("div", "dr-nle-previz-head-top");
      const lbl = el("span", "dr-nle-previz-head-lbl", is3d ? "🧊 3D预演" : "✎ 漫画预演");
      const btns = el("div", "dr-row-nw");
      const actBtn = el("button", "dr-btn xs" + (isActive ? " on" : ""), isActive ? "● 已激活" : "激活");
      actBtn.type = "button";
      actBtn.dataset.previzActivate = kind;
      actBtn.title = isActive ? "点击关闭预演（恢复成片视频轨预览）" : `激活${is3d ? " 3D " : "漫画分镜"}预演（互斥关闭另一种预演并自动取消隐藏）`;
      actBtn.onclick = () => runOp({ type: "set_previz_track", toggleActive: kind });
      const hideBtn = el("button", "dr-btn xs" + (isHidden ? " bad" : ""), isHidden ? "隐" : "👁");
      hideBtn.type = "button";
      hideBtn.dataset.previzHide = kind;
      hideBtn.title = isHidden ? `取消隐藏${is3d ? " 3D " : "漫画分镜"}预演轨（恢复可见）` : `隐藏${is3d ? " 3D " : "漫画分镜"}预演轨（保留在时间轴，可随时再点恢复）`;
      hideBtn.onclick = () => runOp({
        type: "set_previz_track",
        [is3d ? "show3d" : "showSketch"]: isHidden,
      });
      btns.append(actBtn, hideBtn);
      topRow.append(lbl, btns);
      h.appendChild(topRow);
      if (is3d) {
        const shadeRow = el("div", "dr-nle-previz-shades");
        PREVIZ_3D_SHADES.forEach(([sid, slbl]) => {
          const sb = el("button", "dr-btn xs" + (curShade3d === sid ? " on" : ""), slbl);
          sb.type = "button";
          sb.dataset.previzShade = sid;
          sb.title = `切换 3D 实时预演为「${slbl}」着色模式`;
          sb.onclick = () => runOp({ type: "set_previz_track", shadeMode3d: sid });
          shadeRow.appendChild(sb);
        });
        h.appendChild(shadeRow);
      }
      h.addEventListener("contextmenu", (ev) => {
        if (!ST() || typeof ST().openContextMenu !== "function") return;
        const other = is3d ? "sketch" : "3d";
        const hasOther = is3d ? pvData.hasSketch : pvData.has3d;
        const shadeMenuItems = is3d
          ? [{ sep: true }, { header: "3D 着色模式（实时）" }].concat(PREVIZ_3D_SHADES.map(([sid, slbl]) => ({
              label: `${curShade3d === sid ? "● " : "○ "}${slbl}`,
              onClick: () => runOp({ type: "set_previz_track", shadeMode3d: sid }),
            })))
          : [];
        ST().openContextMenu(ev, [
          { header: is3d ? "3D 预演轨" : "漫画分镜预演轨" },
          {
            label: isActive ? "关闭此预演（显示成片）" : `激活${is3d ? " 3D " : "漫画分镜"}预演`,
            onClick: () => runOp({ type: "set_previz_track", toggleActive: kind }),
          },
          hasOther ? {
            label: `切换为${other === "3d" ? " 3D " : "漫画分镜"}预演`,
            onClick: () => runOp({ type: "set_previz_track", activeMode: other }),
          } : null,
          ...shadeMenuItems,
          { sep: true },
          {
            label: isHidden ? `取消隐藏${is3d ? " 3D " : "漫画分镜"}预演轨` : `隐藏${is3d ? " 3D " : "漫画分镜"}预演轨`,
            onClick: () => runOp({ type: "set_previz_track", [is3d ? "show3d" : "showSketch"]: isHidden }),
          },
        ], { anchorEl: h });
      });
      heads.appendChild(h);
    }

    function renderHeads() {
      heads.innerHTML = "";
      heads.appendChild(el("div", "dr-nle-heads-corner", "轨道"));
      const structCur = C().collectTimelineAudioStructure ? C().collectTimelineAudioStructure(tl, chapter, project) : { sections: [], markers: [] };
      if (structCur.sections.length > 0) {
        const sh = el("div", "dr-nle-head-section", "段落");
        sh.title = "音频段落区段层（点击段落可跳转并选中）";
        heads.appendChild(sh);
      }
      const { textTracks, videoTracks, audioTracks } = getOrderedTracks();
      textTracks.forEach(renderTrackHeadItem);
      // 顶部建轨边界占位与 .dr-nle-edge-zone.top 精确对齐
      heads.appendChild(el("div", "dr-nle-head-edge", ""));
      videoTracks.forEach(renderTrackHeadItem);
      audioTracks.forEach((tr) => {
        if (hasVocalClipsOnTrack(tr, tl, project, chapter) && tr.showLyrics !== false) {
          renderLyricsHeadItem(tr);
        }
        if (shouldShowInstrumentLane(tr, tl, project, chapter)) {
          renderInstrumentHeadItem(tr);
        }
        renderTrackHeadItem(tr);
      });
      // 底部建轨边界占位始终与右侧 .dr-nle-edge-zone.bottom 一一对应
      heads.appendChild(el("div", "dr-nle-head-edge", ""));
      const pvDataH = C().collectTimelinePrevizTracks ? C().collectTimelinePrevizTracks(chapter, tl) : null;
      if (pvDataH && pvDataH.has3d) renderPrevizHeadItem("3d", pvDataH);
      if (pvDataH && pvDataH.hasSketch) renderPrevizHeadItem("sketch", pvDataH);
      heads.appendChild(el("div", "dr-nle-heads-sb-pad", ""));
    }

    let laneRenderers = null;

    function refreshTimelineInner() {
      let renderClipEl = null;
      let renderGapsInto = null;
      tl = ensureTimeline(chapter, project);
      const px = nle.pxPerSec;
      const totalSec = Math.max(10, effectiveTimelineTotalSec(tl, chapter) + 6);
      const beatCfg = C().resolveTimelineBeatConfig ? C().resolveTimelineBeatConfig(tl, chapter, project) : null;
      const audioStruct = C().collectTimelineAudioStructure ? C().collectTimelineAudioStructure(tl, chapter, project) : { sections: [], markers: [] };
      const snapOpts = {
        beatCfg,
        beatSnap: !!(nle.snap && nle.beatSnap),
        beatSubdiv: nle.beatSubdiv || 1,
        markers: audioStruct.markers,
        sections: audioStruct.sections,
      };
      renderHeads();
      inner.innerHTML = "";
      inner.style.width = `${Math.max(lanesWrap.clientWidth || nle.lastViewportW || 400, Math.ceil(totalSec * px) + 80)}px`;

      // 自适应时间标尺（支持 秒/帧 ↔ 小节:拍 切换）
      const ruler = el("div", "dr-nle-ruler");
      if (nle.rulerMode === "bars" && beatCfg && C().computeBeatTimesInRange) {
        const beats = C().computeBeatTimesInRange(beatCfg, 0, totalSec, 1);
        const minBarGap = 36;
        let lastBarLblX = -999;
        beats.forEach((b) => {
          const bx = b.timeSec * px;
          if (b.isDownbeat) {
            const showLbl = bx - lastBarLblX >= minBarGap;
            const tk = el("div", "dr-nle-tick is-downbeat", showLbl ? `${b.bar}:1` : "");
            tk.style.left = `${bx}px`;
            ruler.appendChild(tk);
            if (showLbl) lastBarLblX = bx;
          } else if (px * (60 / Math.max(20, beatCfg.bpm || 120)) >= 14) {
            const stk = el("div", "dr-nle-tick-sub is-beat");
            stk.style.left = `${bx}px`;
            ruler.appendChild(stk);
          }
        });
      } else {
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
      }
      const scrub = (ev) => {
        const rect = inner.getBoundingClientRect();
        const sec = Math.max(0, (ev.clientX - rect.left) / px);
        nle.playheadSec = sec;
        syncMonitorAt(sec);
      };
      ruler.addEventListener("pointerdown", (ev) => {
        if (ev.button !== 0) return;
        ev.preventDefault();
        scrub(ev);
        const onMove = (e2) => scrub(e2);
        const onUp = () => { window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp); };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
      });
      ruler.addEventListener("contextmenu", (ev) => {
        if (ev.target && ev.target.closest && ev.target.closest(".dr-nle-marker-pin")) return;
        if (!ST() || typeof ST().openContextMenu !== "function") return;
        const rect = inner.getBoundingClientRect();
        const clickSec = C().round3(Math.max(0, (ev.clientX - rect.left) / px));
        ST().openContextMenu(ev, [
          { header: `时间轴 · ${clickSec.toFixed(3)}s` },
          {
            label: `✎ 在此处新建注释 (${clickSec.toFixed(2)}s)`,
            onClick: () => addNoteAt(ctx, clickSec),
          },
          { sep: true },
          {
            label: `📍 在此处添加标针 (${clickSec.toFixed(2)}s)…`,
            onClick: () => openAddMarkerModal(ctx, clickSec),
          },
          {
            label: `⚡ 快速添加：重击 / 卡点 (${clickSec.toFixed(2)}s)`,
            onClick: () => quickAddMarkerAt(ctx, clickSec, "hit", "卡点"),
          },
          {
            label: `🎬 快速添加：切镜点 (${clickSec.toFixed(2)}s)`,
            onClick: () => quickAddMarkerAt(ctx, clickSec, "cut", "切镜"),
          },
          (audioStruct.markers.length > 0 || !nle.showMarkers) ? {
            label: nle.showMarkers ? "隐藏全部标针" : "显示全部标针",
            onClick: () => { setShowMarkers(!nle.showMarkers); rerender(); },
          } : null,
          { sep: true },
          {
            label: `跳转播放头至此 (${clickSec.toFixed(2)}s)`,
            onClick: () => { nle.playheadSec = clickSec; syncMonitorAt(clickSec); },
          },
        ]);
      });
      inner.appendChild(ruler);

      // 段落区段彩色条（sections）
      if (audioStruct.sections.length > 0) {
        const secBar = el("div", "dr-nle-section-bar");
        audioStruct.sections.forEach((secItem) => {
          const blk = el("div", "dr-nle-section-blk" + (nle.selectedSectionId === secItem.id ? " is-selected" : ""));
          blk.style.left = `${secItem.startSec * px}px`;
          blk.style.width = `${Math.max(4, (secItem.endSec - secItem.startSec) * px)}px`;
          blk.style.setProperty("--sec-color", secItem.color || "#38bdf8");
          blk.title = `${secItem.label} (${secItem.startSec.toFixed(3)}s – ${secItem.endSec.toFixed(3)}s · ${(secItem.endSec - secItem.startSec).toFixed(2)}s)${secItem.energy != null ? ` · 能量 ${Math.round(secItem.energy * 100)}%` : ""} · 点击跳转播放头`;
          blk.appendChild(el("span", "dr-nle-section-lbl", secItem.label));
          blk.addEventListener("click", (ev) => {
            ev.stopPropagation();
            nle.selectedSectionId = secItem.id;
            nle.playheadSec = secItem.startSec;
            syncMonitorAt(secItem.startSec);
            refreshTimelineInner();
          });
          secBar.appendChild(blk);
        });
        inner.appendChild(secBar);
      }

      // 拍点垂直辅助网格线（仅小节:拍模式下叠加，pointer-events:none）
      if (nle.rulerMode === "bars" && beatCfg && C().computeBeatTimesInRange) {
        const gridLayer = el("div", "dr-nle-beat-grid");
        const beatsG = C().computeBeatTimesInRange(beatCfg, 0, totalSec, nle.beatSubdiv || 1);
        beatsG.slice(0, 800).forEach((b) => {
          const ln = el("div", "dr-nle-beat-line" + (b.isDownbeat ? " is-downbeat" : b.isHalfBeat ? " is-half" : ""));
          ln.style.left = `${b.timeSec * px}px`;
          gridLayer.appendChild(ln);
        });
        inner.appendChild(gridLayer);
      }

      // 瞬态标针（markers）：钉在标尺底沿不遮挡时间刻度；悬停高亮、单击右侧看详情、拖动不阻挡移时间、右键删除
      if (nle.showMarkers && audioStruct.markers.length > 0) {
        const kindMetaMap = new Map((C().AUDIO_MARKER_KINDS || []).map((k) => [k.id, k]));
        const visibleMrks = audioStruct.markers.filter((m) => nle.markerKindFilter === "all" || m.kind === nle.markerKindFilter);
        visibleMrks.forEach((m) => {
          const km = kindMetaMap.get(m.kind) || { label: m.kind, color: "#f87171" };
          const mx = m.timeSec * px;
          const mKey = markerKeyOf(m);
          const isSelMrk = nle.selectedMarkerKey === mKey;
          const pin = el("div", "dr-nle-marker-pin" + (isSelMrk ? " is-selected" : ""));
          pin.dataset.markerKey = mKey;
          pin.style.left = `${mx}px`;
          pin.style.setProperty("--mrk-color", km.color);
          pin.title = `[${km.label}] ${m.label}${m.instrument ? " · " + m.instrument : ""} @ ${m.timeSec.toFixed(3)}s · 单击右侧查看 · 拖动移时间 · 右键删除`;

          const mLine = el("div", "dr-nle-marker-line" + (isSelMrk ? " is-selected" : ""));
          mLine.dataset.markerKey = mKey;
          mLine.style.left = `${mx}px`;
          mLine.style.setProperty("--mrk-color", km.color);

          pin.addEventListener("pointerenter", () => {
            pin.classList.add("is-hover");
            mLine.classList.add("is-hover");
          });
          pin.addEventListener("pointerleave", () => {
            pin.classList.remove("is-hover");
            mLine.classList.remove("is-hover");
          });
          pin.addEventListener("pointerdown", (ev) => {
            if (ev.button !== 0) return;
            ev.stopPropagation();
            ev.preventDefault();
            const startX = ev.clientX;
            let dragged = false;
            const onMove = (e2) => {
              if (!dragged && Math.abs(e2.clientX - startX) > 4) dragged = true;
              if (dragged) scrub(e2);
            };
            const onUp = () => {
              window.removeEventListener("pointermove", onMove);
              window.removeEventListener("pointerup", onUp);
              if (!dragged) {
                setSingleSelection("");
                nle.selectedGap = null;
                nle.selectedSubShotId = "";
                nle.selectedMarkerKey = mKey;
                nle.playheadSec = m.timeSec;
                syncMonitorAt(m.timeSec);
                softRefreshCurrentNle({ selectionOnly: true });
              }
            };
            window.addEventListener("pointermove", onMove);
            window.addEventListener("pointerup", onUp);
          });
          pin.addEventListener("contextmenu", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            if (!ST() || typeof ST().openContextMenu !== "function") return;
            ST().openContextMenu(ev, [
              { header: `[${km.label}] ${m.label} · ${m.timeSec.toFixed(3)}s` },
              {
                label: "在右侧查看 / 编辑",
                onClick: () => {
                  setSingleSelection("");
                  nle.selectedGap = null;
                  nle.selectedSubShotId = "";
                  nle.selectedMarkerKey = mKey;
                  nle.playheadSec = m.timeSec;
                  syncMonitorAt(m.timeSec);
                  softRefreshCurrentNle({ selectionOnly: true });
                },
              },
              {
                label: "跳转播放头至此",
                onClick: () => { nle.playheadSec = m.timeSec; syncMonitorAt(m.timeSec); },
              },
              {
                label: "隐藏全部标针",
                onClick: () => { setShowMarkers(false); rerender(); },
              },
              { sep: true },
              {
                label: "删除此标针",
                danger: true,
                onClick: () => mutateMarker(ctx, m, "delete"),
              },
            ], { anchorEl: pin });
          });

          ruler.appendChild(pin);
          inner.appendChild(mLine);
        });
      }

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

      const isBlockedStaticImagePayload = (payload) => {
        if (!payload) return false;
        if (payload.kind === "image") return true;
        if (payload.kind !== "audio" && payload.kind !== "text" && payload.path && isImgPath(payload.path)) return true;
        return false;
      };

      const isExternalDrop = (e) => {
        const eng = window.MTDirectorEngine;
        return !!(eng && typeof eng.hasExternalFileDrag === "function" && eng.hasExternalFileDrag(e));
      };

      const importExternalFilesToTrack = async (targetTrInput, edgeKind, e) => {
        const eng = window.MTDirectorEngine;
        if (!eng || typeof eng.extractDroppedFilePaths !== "function") return;
        const paths = eng.extractDroppedFilePaths(e);
        if (!paths.length) return;
        const { accepted, rejected } = eng.partitionDroppedFiles(paths, ["video", "audio"]);
        if (!accepted.length) {
          const sample = rejected.slice(0, 3).map((x) => x.name).join("、");
          const onlyImg = rejected.length > 0 && rejected.every((x) => x.kind === "image");
          const hint = eng.formatAllowedKindsHint(["video", "audio"]);
          notify(
            onlyImg
              ? `静态图片不可拖入剪辑轨道（${sample}）：仅支持 ${hint}`
              : `不支持的文件格式（${sample}${rejected.length > 3 ? " 等" : ""}）：仅支持 ${hint}`,
            "warn",
          );
          return;
        }
        if (!api().directorImportMedia) { notify("导入接口未就绪", "err"); return; }
        const innerRect = inner.getBoundingClientRect();
        let cursorSec = Math.max(0, (e.clientX - innerRect.left) / px);
        if (nle.snap) {
          const sn = C().computeSnapTime(tl, cursorSec, px, "", nle.playheadSec, 8, snapOpts);
          if (sn.snapped) cursorSec = sn.timeSec;
        }
        if (!Array.isArray(chapter.assets)) chapter.assets = [];
        tl = ensureTimeline(chapter, project);
        pushUndo(tl);
        let addedCount = 0;
        let lastClipId = "";
        for (const f of accepted) {
          const isAud = f.kind === "audio";
          const imp = await api().directorImportMedia({
            projectId: project.id,
            srcPath: f.path,
            category: isAud ? "audio" : "chapter_assets",
            chapterIndex: Number(chapter.index) || 1,
            isChapter: true,
          });
          if (!imp || !imp.ok || !imp.path) continue;
          const realDur = (await probeMediaDuration(imp.path)) || 3;
          const normImp = String(imp.path).replace(/\\/g, "/").toLowerCase();
          if (!chapter.assets.some((a) => a && a.mediaPath && String(a.mediaPath).replace(/\\/g, "/").toLowerCase() === normImp)) {
            chapter.assets.push(C().createDefaultAsset({
              kind: isAud ? "audio" : "video",
              name: imp.name || f.name.replace(/\.[^.]+$/, "") || "导入素材",
              mediaPath: imp.path,
              durationSec: realDur,
              audioProfile: isAud ? { role: "bgm" } : undefined,
              videoRole: !isAud ? "ref_clip" : undefined,
            }));
          }
          let destTr = null;
          if (edgeKind) {
            const addTrRes = applyLocalOp({
              type: "add_track",
              kind: isAud ? "audio" : "video",
              position: isAud ? "bottom" : "top",
            });
            if (addTrRes && addTrRes.ok) destTr = addTrRes.track;
          } else {
            destTr = resolveTargetTrack(tl, targetTrInput ? targetTrInput.id : "", isAud ? "audio" : "video");
            if (!destTr) {
              const addTrRes = applyLocalOp({
                type: "add_track",
                kind: isAud ? "audio" : "video",
                position: isAud ? "bottom" : "top",
              });
              if (addTrRes && addTrRes.ok) destTr = addTrRes.track;
            }
          }
          if (!destTr) continue;
          const addClipRes = applyLocalOp({
            type: "add_clip",
            trackId: destTr.id,
            kind: isAud ? "audio" : "video",
            label: f.name.replace(/\.[^.]+$/, "") || "导入片段",
            path: imp.path,
            timelineStartSec: C().round3(cursorSec),
            durationSec: realDur,
            sourceDurationSec: realDur,
            rippleIntoGap: false,
            showInPreview: true,
          });
          if (addClipRes && addClipRes.clip) {
            lastClipId = addClipRes.clip.id;
            cursorSec = Number(addClipRes.clip.timelineStartSec || cursorSec) + Number(addClipRes.clip.durationSec || realDur);
            addedCount++;
          }
        }
        if (!addedCount) {
          nle.undoStack.pop();
          notify("未能将任何外部文件导入轨道", "err");
          return;
        }
        if (lastClipId) setSingleSelection(lastClipId);
        saveProject();
        rerender();
        notify(
          `已拖入 ${addedCount} 个文件到时间轴${rejected.length ? `（已忽略 ${rejected.length} 个不支持的文件）` : ""}`,
          rejected.length ? "warn" : "ok",
        );
      };

      const handleEdgeDrop = async (edgeKind, e) => {
        const payload = parseDragPayload(e);
        if (!payload) {
          if (isExternalDrop(e)) {
            e.preventDefault();
            e.stopPropagation();
            clearDropPreview();
            inner.classList.remove("is-dragging");
            await importExternalFilesToTrack(null, edgeKind, e);
          }
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        clearDropPreview();
        inner.classList.remove("is-dragging");
        if (isBlockedStaticImagePayload(payload)) {
          nle.draggingBinItem = null;
          notify("静态图像不可拖入视频剪辑轨道", "warn");
          return;
        }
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
          const snStart = C().computeSnapTime(tl, targetSec, px, "", nle.playheadSec, 8, snapOpts);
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
        saveNleChange(ctx);
        softRefreshCurrentNle();
      };

      const previewDropOnTrack = (tr, e) => {
        const payload = parseDragPayload(e);
        if (!payload) {
          if (!isExternalDrop(e)) return;
          e.preventDefault();
          e.stopPropagation();
          if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
          inner.classList.add("is-dragging");
          const innerRect = inner.getBoundingClientRect();
          const sec = Math.max(0, (e.clientX - innerRect.left) / px);
          const laneEl = tr ? inner.querySelector(`.dr-nle-lane[data-track-id="${tr.id}"]`) : null;
          inner.querySelectorAll(".dr-nle-lane.drag-over").forEach((ln) => ln.classList.remove("drag-over"));
          if (laneEl) {
            laneEl.classList.add("drag-over");
            dropGhost.style.display = "flex";
            dropGhost.style.left = `${sec * px}px`;
            dropGhost.style.top = `${laneEl.offsetTop + 4}px`;
            dropGhost.style.height = `${Math.max(24, laneEl.offsetHeight - 8)}px`;
            dropGhost.style.width = `${Math.max(96, 3 * px)}px`;
            dropGhost.textContent = "拖入视频 / 音频到此位置";
          } else {
            dropGhost.style.display = "none";
          }
          return;
        }
        if (isBlockedStaticImagePayload(payload)) return;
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
          const snStart = C().computeSnapTime(tl, targetSec, px, "", nle.playheadSec, 8, snapOpts);
          const snEnd = C().computeSnapTime(tl, targetSec + dur, px, "", nle.playheadSec, 8, snapOpts);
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
          const insPt = C().findInsertPoint ? C().findInsertPoint(tl, targetTr.id, targetSec) : null;
          if (insPt && insPt.overlapped) {
            previewSec = insPt.startSec;
            ghostTxt = `${payload.label || "素材"} → ${targetTr.name}（插入，后方内容右移 +${dur.toFixed(1)}s）`;
          } else {
            previewSec = C().findNonOverlappingStart(tl, targetTr.id, targetSec, dur, null);
          }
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
        if (!payload) {
          if (isExternalDrop(e)) {
            e.preventDefault();
            e.stopPropagation();
            clearDropPreview();
            inner.classList.remove("is-dragging");
            await importExternalFilesToTrack(tr, "", e);
          }
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        if (isBlockedStaticImagePayload(payload)) {
          clearDropPreview();
          inner.classList.remove("is-dragging");
          nle.draggingBinItem = null;
          notify("静态图像不可拖入视频剪辑轨道", "warn");
          return;
        }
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
          const snStart = C().computeSnapTime(tl, targetSec, px, "", nle.playheadSec, 8, snapOpts);
          const snEnd = C().computeSnapTime(tl, targetSec + dur, px, "", nle.playheadSec, 8, snapOpts);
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
          insertPush: true,
          syncLock: !!nle.audioSyncLock,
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
        if (!parseDragPayload(e) && !isExternalDrop(e)) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
        clearDropPreview();
        topEdge.classList.add("active");
      });
      topEdge.addEventListener("drop", (e) => handleEdgeDrop("video", e));

      botEdge.addEventListener("dragover", (e) => {
        if (!parseDragPayload(e) && !isExternalDrop(e)) return;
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
        let clipRectsCache = null;

        const runMarqueeMove = (e2) => {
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
          if (!clipRectsCache) {
            clipRectsCache = Array.from(inner.querySelectorAll(".dr-nle-clip[data-clip-id]")).map((node) => {
              const nr = node.getBoundingClientRect();
              return {
                node,
                id: node.dataset.clipId,
                left: nr.left - innerRect.left,
                right: nr.right - innerRect.left,
                top: nr.top - innerRect.top,
                bottom: nr.bottom - innerRect.top,
              };
            });
          }
          const nextSet = new Set(baseIds);
          for (const it of clipRectsCache) {
            const hit = it.left < x2 && it.right > x1 && it.top < y2 && it.bottom > y1;
            if (hit) nextSet.add(it.id);
            it.node.classList.toggle("selected", nextSet.has(it.id));
          }
          nle.selectedClipIds = nextSet;
          nle.selectedClipId = Array.from(nextSet).pop() || "";
        };
        const marqueeBatch = makeRafBatcher(runMarqueeMove);
        const onMove = (e2) => {
          if (e2.buttons === 0) { onUp(); return; }
          marqueeBatch.schedule(e2);
        };

        let marqueeEnded = false;
        const onUp = () => {
          if (marqueeEnded) return;
          marqueeBatch.flush();
          marqueeEnded = true;
          marquee.style.display = "none";
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          window.removeEventListener("pointercancel", onUp);
          window.removeEventListener("blur", onUp);
          if (moved) {
            nle.selectedGap = null;
            nle.selectedMarkerKey = "";
            nle.selectedSubShotId = "";
            softRefreshCurrentNle({ selectionOnly: true });
          } else if (clickedGap) {
            setSingleSelection("");
            nle.selectedMarkerKey = "";
            nle.selectedGap = clickedGap;
            softRefreshCurrentNle({ selectionOnly: true });
          } else {
            if (!additive) {
              setSingleSelection("");
              nle.selectedGap = null;
              nle.selectedMarkerKey = "";
            }
            scrub(ev);
            softRefreshCurrentNle({ selectionOnly: true });
          }
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
        window.addEventListener("blur", onUp);
      };

      const renderLyricsLane = (tr) => {
        const lyrLane = el("div", "dr-nle-lyrics-lane" + (tr.visible === false ? " is-hidden-track" : ""));
        lyrLane.dataset.lyricsForTrack = tr.id;
        const vClips = (tl.clips || []).filter((c) => c && c.trackId === tr.id && resolveClipVocalInfo(c, project, chapter).isVocal);
        vClips.forEach((c) => {
          const vInfo = resolveClipVocalInfo(c, project, chapter);
          const spanEl = el("div", "dr-nle-lyrics-span");
          spanEl.dataset.lyricsClipId = c.id;
          paintLyricsSpanCues(spanEl, c, vInfo.cues, px, nle.playheadSec, (qc) => {
            setSingleSelection("");
            nle.selectedGap = null;
            nle.selectedMarkerKey = "";
            nle.selectedInstCue = null;
            nle.selectedPrevizItem = null;
            nle.selectedLyricCue = qc && qc.id ? { clipId: c.id, cueId: qc.id } : null;
            nle.playheadSec = qc.timelineStartSec;
            syncMonitorAt(qc.timelineStartSec);
            softRefreshCurrentNle({ selectionOnly: true });
          }, { tl, project, chapter, notify });
          if (!vInfo.cues.length) {
            spanEl.onclick = () => { setSingleSelection(c.id); softRefreshCurrentNle({ selectionOnly: true }); };
          }
          lyrLane.appendChild(spanEl);
        });
        return lyrLane;
      };

      const renderInstrumentLane = (tr) => {
        const instLane = el("div", "dr-nle-inst-lane");
        instLane.dataset.instForTrack = tr.id;
        const aClips = (tl.clips || []).filter((c) => c && c.trackId === tr.id && c.kind === "audio");
        instLane.addEventListener("dblclick", (ev) => {
          if (ev.target.closest && ev.target.closest(".dr-nle-inst-cue")) return;
          if (!aClips.length) return;
          const rect = inner.getBoundingClientRect();
          const clickSec = Math.max(0, (ev.clientX - rect.left) / px);
          const hitClip = aClips.find((c) => {
            const bs = overlayBaseOf(c);
            return clickSec >= bs && clickSec <= bs + (Number(c.durationSec) || 0);
          }) || aClips[0];
          const localStart = Math.max(0, (clickSec - overlayBaseOf(hitClip)) * normSpeed(hitClip.speed) + (Number(hitClip.sourceInSec) || 0));
          openAddInstrumentCueModal(ctx, hitClip, C().round3(localStart), null);
        });
        instLane.addEventListener("contextmenu", (ev) => {
          if (ev.target.closest && ev.target.closest(".dr-nle-inst-cue")) return;
          if (!aClips.length || !ST() || typeof ST().openContextMenu !== "function") return;
          ev.preventDefault();
          ev.stopPropagation();
          const rect = inner.getBoundingClientRect();
          const clickSec = Math.max(0, (ev.clientX - rect.left) / px);
          const hitClip = aClips.find((c) => {
            const bs = overlayBaseOf(c);
            return clickSec >= bs && clickSec <= bs + (Number(c.durationSec) || 0);
          }) || aClips[0];
          const localStart = Math.max(0, (clickSec - overlayBaseOf(hitClip)) * normSpeed(hitClip.speed) + (Number(hitClip.sourceInSec) || 0));
          ST().openContextMenu(ev, [
            { header: `乐器轨 · ${clickSec.toFixed(2)}s` },
            { label: "🎹 在此处添加乐器片段…", onClick: () => openAddInstrumentCueModal(ctx, hitClip, C().round3(localStart), null) },
          ]);
        });
        aClips.forEach((c) => {
          const iInfo = resolveClipInstrumentInfo(c, project, chapter);
          const spanEl = el("div", "dr-nle-inst-span");
          spanEl.dataset.instClipId = c.id;
          paintInstrumentSpanCues(spanEl, c, iInfo.cues, px, nle.playheadSec, { tl, project, chapter, saveProject, rerender, notify, openModal: ctx.openModal, closeModal: ctx.closeModal });
          instLane.appendChild(spanEl);
        });
        return instLane;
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
        // 空白处右键：快速添加标针或跳转播放头
        lane.addEventListener("contextmenu", (ev) => {
          if (ev.target && ev.target.closest && ev.target.closest(".dr-nle-clip, .dr-nle-gap")) return;
          if (!ST() || typeof ST().openContextMenu !== "function") return;
          const rect = inner.getBoundingClientRect();
          const clickSec = C().round3(Math.max(0, (ev.clientX - rect.left) / px));
          ST().openContextMenu(ev, [
            { header: `时间轴 · ${clickSec.toFixed(3)}s` },
            {
              label: `✎ 在此处新建注释 (${clickSec.toFixed(2)}s)`,
              onClick: () => addNoteAt(ctx, clickSec, tr.kind === "text" ? tr.id : undefined),
            },
            { sep: true },
            {
              label: `📍 在此处添加标针 (${clickSec.toFixed(2)}s)…`,
              onClick: () => openAddMarkerModal(ctx, clickSec),
            },
            {
              label: `⚡ 快速添加卡点标针 (${clickSec.toFixed(2)}s)`,
              onClick: () => quickAddMarkerAt(ctx, clickSec, "hit", "卡点"),
            },
            { sep: true },
            {
              label: `跳转播放头至此 (${clickSec.toFixed(2)}s)`,
              onClick: () => { nle.playheadSec = clickSec; syncMonitorAt(clickSec); },
            },
          ]);
        });

        // 注释轨双击空白处新建注释（严格落在点击位置）
        if (tr.kind === "text") {
          lane.addEventListener("dblclick", (ev) => {
            if (tr.locked || ev.target !== lane) return;
            const rect = inner.getBoundingClientRect();
            const sec = Math.max(0, (ev.clientX - rect.left) / px);
            addNoteAt(ctx, sec, tr.id);
          });
        }

        // 支持从素材箱直接拖拽入轨（带实时磁吸落点幽灵框 + 空隙占位插入）
        lane.addEventListener("dragover", (e) => previewDropOnTrack(tr, e));
        lane.addEventListener("drop", (e) => commitDropOnTrack(tr, e));

        // 渲染可选空隙阴影（删除空隙 = 波纹删）
        renderGapsInto = (laneArg, trArg, opts) => {
          const gaps = C().computeTrackGaps ? C().computeTrackGaps(tl, trArg.id) : [];
          const reuse = !!(opts && opts.reuse);
          const existingEls = reuse ? Array.from(laneArg.querySelectorAll(".dr-nle-gap")) : [];
          let made = 0;
          gaps.forEach((g, idx) => {
            const gW = g.durationSec * px;
            if (gW < 5) return;
            const isSelGap = !!(
              nle.selectedGap &&
              nle.selectedGap.trackId === g.trackId &&
              Math.abs(nle.selectedGap.startSec - g.startSec) < 0.02 &&
              Math.abs(nle.selectedGap.endSec - g.endSec) < 0.02
            );
            const reusedEl = existingEls[made] || null;
            const gEl = reusedEl || el("div", "dr-nle-gap");
            made++;
            const gapCls = "dr-nle-gap" + (isSelGap ? " selected" : "");
            if (gEl.className !== gapCls) gEl.className = gapCls;
            gEl.__gap = g;
            const gapKey = `${g.trackId}:${g.startSec.toFixed(3)}:${g.endSec.toFixed(3)}`;
            if (gEl.dataset.gapKey !== gapKey) gEl.dataset.gapKey = gapKey;
            const gapLeft = `${g.startSec * px}px`;
            const gapWpx = `${gW}px`;
            if (gEl.style.left !== gapLeft) gEl.style.left = gapLeft;
            if (gEl.style.width !== gapWpx) gEl.style.width = gapWpx;
            const gapTitle = `空隙 ${g.startSec.toFixed(2)}s ~ ${g.endSec.toFixed(2)}s（${g.durationSec.toFixed(2)}s）· 点击选中，Delete 删除（波纹前移）`;
            if (gEl.title !== gapTitle) gEl.title = gapTitle;
            if (!reusedEl) gEl.addEventListener("pointerdown", (ev) => {
              if (ev.button !== 0) return;
              ev.stopPropagation();
              startMarquee(ev, gEl.__gap || g);
            });
            if (!reusedEl) gEl.addEventListener("contextmenu", (ev) => {
              if (!ST() || typeof ST().openContextMenu !== "function") return;
              const rect = inner.getBoundingClientRect();
              const clickSec = C().round3(Math.max(0, (ev.clientX - rect.left) / px));
              setSingleSelection("");
              nle.selectedMarkerKey = "";
              const curG = gEl.__gap || g;
              nle.selectedGap = curG;
              ST().openContextMenu(ev, [
                { header: `空隙 · ${curG.durationSec.toFixed(2)}s` },
                {
                  label: "删除空隙（波纹前移）",
                  shortcut: "Del",
                  danger: true,
                  onClick: () => deleteSelectedGap(),
                },
                { sep: true },
                {
                  label: `✎ 在此处新建注释 (${clickSec.toFixed(2)}s)`,
                  onClick: () => addNoteAt(ctx, clickSec, trArg.kind === "text" ? trArg.id : undefined),
                },
                {
                  label: `📍 在此处添加标针 (${clickSec.toFixed(2)}s)…`,
                  onClick: () => openAddMarkerModal(ctx, clickSec),
                },
              ], { anchorEl: gEl });
            });
            if (!reusedEl) laneArg.appendChild(gEl);
          });
          for (let i = made; i < existingEls.length; i++) {
            if (existingEls[i] && existingEls[i].parentNode) existingEls[i].parentNode.removeChild(existingEls[i]);
          }
        };
        renderGapsInto(lane, tr);

        // 渲染片段（构建函数暴露给局部刷新复用，提交后只重建受影响节点）
        const tClips = tl.clips.filter((c) => c && c.trackId === tr.id);
        renderClipEl = (c, trArg) => {
          const tr = trArg;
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
          if ((c.kind === "video" || c.kind === "image") && Number(c.fadeInSec) > 0.01) {
            const fInEl = el("div", "dr-nle-fade-overlay is-in");
            fInEl.style.width = `${Math.max(4, Math.min(wPx, Number(c.fadeInSec) * px))}px`;
            fInEl.appendChild(el("span", "dr-nle-fade-tag", `↗ ${Number(c.fadeInSec).toFixed(1)}s`));
            clipEl.appendChild(fInEl);
          }
          if ((c.kind === "video" || c.kind === "image") && Number(c.fadeOutSec) > 0.01) {
            const fOutEl = el("div", "dr-nle-fade-overlay is-out");
            fOutEl.style.width = `${Math.max(4, Math.min(wPx, Number(c.fadeOutSec) * px))}px`;
            fOutEl.appendChild(el("span", "dr-nle-fade-tag", `↘ ${Number(c.fadeOutSec).toFixed(1)}s`));
            clipEl.appendChild(fOutEl);
          }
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
              segEl.dataset.subshotId = ss.id || "";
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
                    const liveClip = (tl.clips || []).find((x) => x && x.id === c.id) || c;
                    const spd = normSpeed(liveClip.speed);
                    const sp = subTl && subTl.spans[idx];
                    if (sp) nle.playheadSec = C().round3(liveClip.timelineStartSec + sp.startSec / spd);
                    syncMonitorAt(nle.playheadSec);
                    softRefreshCurrentNle({ selectionOnly: true });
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
                    saveNleChange(ctx);
                    softRefreshCurrentNle({ localRefresh: { clips: [c.id] } });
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

                const runVolMove = (e2) => {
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
                const volMoveBatch = makeRafBatcher(runVolMove);
                const onMove = (e2) => { volMoveBatch.schedule(e2); };
                const onUp = () => {
                  volMoveBatch.flush();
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
                  saveNleChange(ctx);
                  softRefreshCurrentNle({ localRefresh: { clips: [c.id] } });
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
                  const runKfMove = (e2) => {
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
                  const kfMoveBatch = makeRafBatcher(runKfMove);
                  const onMove = (e2) => { kfMoveBatch.schedule(e2); };
                  const onUp = () => {
                    kfMoveBatch.flush();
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
                    saveNleChange(ctx);
                    softRefreshCurrentNle({ localRefresh: { clips: [c.id] } });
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
                const clipThumbImg = makeThumbImg(c.path, { edge: Math.max(160, trH * 2), container: ct, fallbackText: "" });
                if (clipThumbImg) clipThumbImg.draggable = false;
                ct.appendChild(clipThumbImg);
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
                const liveClip = (tl.clips || []).find((x) => x && x.id === c.id) || c;
                const liveTr = (tl.tracks || []).find((t) => t && t.id === liveClip.trackId) || tr;
                if (liveTr.locked) return;
                ev.preventDefault();
                ev.stopPropagation();
                setSingleSelection(liveClip.id, { keepSubShot: true });
                pushUndo(tl);
                const startX = ev.clientX;
                const origSec = side === "left" ? liveClip.timelineStartSec : liveClip.timelineStartSec + liveClip.durationSec;
                const bounds = C().getNonOverlapBounds(tl, liveClip.trackId, liveClip.timelineStartSec, liveClip.timelineStartSec + liveClip.durationSec, liveClip.id);
                const lyrSpanEl = liveClip.kind === "audio" ? inner.querySelector(`.dr-nle-lyrics-span[data-lyrics-clip-id="${liveClip.id}"]`) : null;
                const instSpanEl = liveClip.kind === "audio" ? inner.querySelector(`.dr-nle-inst-span[data-inst-clip-id="${liveClip.id}"]`) : null;
                let trimEnded = false;
                let lastTrimTarget = null;
                const runTrimMove = (e2) => {
                  let target = origSec + (e2.clientX - startX) / px;
                  if (nle.snap) {
                    const sn = C().computeSnapTime(tl, target, px, liveClip.id, nle.playheadSec, 8, snapOpts);
                    target = sn.timeSec;
                    if (sn.snapped) { snapGuide.style.display = "block"; snapGuide.style.left = `${sn.guideSec * px}px`; }
                    else snapGuide.style.display = "none";
                  }
                  if (side === "left") target = Math.max(bounds.minStart, target);
                  else {
                    if (Number.isFinite(bounds.maxEnd)) target = Math.min(bounds.maxEnd, target);
                    const curClip = tl.clips.find((x) => x && x.id === liveClip.id) || liveClip;
                    const maxMediaDur = C().maxMediaDurationSec ? C().maxMediaDurationSec(curClip) : Infinity;
                    if (Number.isFinite(maxMediaDur)) target = Math.min(curClip.timelineStartSec + maxMediaDur, target);
                  }
                  if (lastTrimTarget !== null && Math.abs(target - lastTrimTarget) < 1e-4) return;
                  lastTrimTarget = target;
                  const tRes = applyLocalOp({ type: "trim_clip", clipId: liveClip.id, side, toSec: target });
                  const updated = (tRes && tRes.clip) || liveClip;
                  clipEl.style.left = `${updated.timelineStartSec * px}px`;
                  clipEl.style.width = `${Math.max(6, updated.durationSec * px)}px`;
                  if (updated.kind === "audio") {
                    if (lyrSpanEl) {
                      const vInf = resolveClipVocalInfo(updated, project, chapter);
                      paintLyricsSpanCues(lyrSpanEl, updated, vInf.cues, px, nle.playheadSec, null, { tl, project, chapter, notify });
                    }
                    if (instSpanEl) {
                      const iInf = resolveClipInstrumentInfo(updated, project, chapter);
                      paintInstrumentSpanCues(instSpanEl, updated, iInf.cues, px, nle.playheadSec, { tl, project, chapter, saveProject, rerender, notify, openModal: ctx.openModal, closeModal: ctx.closeModal });
                    }
                  }
                };
                const trimMoveBatch = makeRafBatcher(runTrimMove);
                const onMove = (e2) => {
                  if (e2.buttons === 0) { onUp(); return; }
                  trimMoveBatch.schedule(e2);
                };
                const onUp = () => {
                  if (trimEnded) return;
                  trimMoveBatch.flush();
                  trimEnded = true;
                  snapGuide.style.display = "none";
                  window.removeEventListener("pointermove", onMove);
                  window.removeEventListener("pointerup", onUp);
                  window.removeEventListener("pointercancel", onUp);
                  window.removeEventListener("blur", onUp);
                  const latestClip = tl.clips.find((x) => x && x.id === liveClip.id) || liveClip;
                  if (side === "right" && isStoryboardClip(latestClip, chapter)) {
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
                  saveNleChange(ctx);
                  softRefreshCurrentNle({ localRefresh: { clips: [latestClip.id], tracks: [latestClip.trackId || liveTr.id] } });
                };
                window.addEventListener("pointermove", onMove);
                window.addEventListener("pointerup", onUp);
                window.addEventListener("pointercancel", onUp);
                window.addEventListener("blur", onUp);
              });
            };
            attachTrim(hl, "left");
            attachTrim(hr, "right");
            clipEl.append(hl, hr);

            clipEl.addEventListener("pointerdown", (ev) => {
              if (ev.button !== 0) return;
              const liveClip = (tl.clips || []).find((x) => x && x.id === c.id) || c;
              const liveTr = (tl.tracks || []).find((t) => t && t.id === liveClip.trackId) || tr;
              if (liveTr.locked || ev.target === hl || ev.target === hr) return;
              if (ev.target && ev.target.classList && ev.target.classList.contains("dr-nle-subshot-div")) return;
              if (ev.target && ev.target.closest && ev.target.closest(".dr-nle-vol-hit, .dr-nle-vol-hit-path, .dr-nle-vol-kf")) return;
              ev.preventDefault();
              ev.stopPropagation();
              inner.querySelectorAll(".dr-nle-move-ghost").forEach((g) => { if (g.parentNode) g.parentNode.removeChild(g); });
              try {
                const sel = window.getSelection && window.getSelection();
                if (sel && sel.rangeCount) sel.removeAllRanges();
              } catch (_) {}

              const multiKey = ev.ctrlKey || ev.metaKey || ev.shiftKey;
              if (multiKey) {
                toggleSelection(liveClip.id);
                softRefreshCurrentNle({ selectionOnly: true });
                return;
              }

              // 若点在未选中片段上则切为单选；若点在已群选片段上则保留群选以便整体拖动
              if (!nle.selectedClipIds.has(liveClip.id)) {
                setSingleSelection(liveClip.id);
              } else {
                nle.selectedClipId = liveClip.id;
                nle.selectedGap = null;
              }
              const lockedTrackIds = new Set((tl.tracks || []).filter((t) => t && t.locked).map((t) => t.id));
              const rawIds = getSelectedIds(tl);
              const movingClips = tl.clips.filter((x) => x && rawIds.has(x.id) && !lockedTrackIds.has(x.trackId));
              if (!movingClips.length) return;
              const groupIds = new Set(movingClips.map((m) => m.id));
              const origMap = new Map(movingClips.map((m) => [m.id, { start: m.timelineStartSec, trackId: m.trackId }]));
              const sameTrackGroup = movingClips.every((m) => m.trackId === liveTr.id);

              const minNegDelta = Math.max(...movingClips.map((m) => -(Number(origMap.get(m.id).start) || 0)));

              const startX = ev.clientX;
              const startY = ev.clientY;
              let hoverTrackId = liveTr.id;
              let edgeCreateKind = "";
              let lastDelta = 0;
              let lastRawDelta = 0;
              let lastProbeSec = 0;
              let lastInsertPlan = null;
              let moved = false;
              let dragGeomCache = null;
              const moveGhosts = new Map();
              const clearMoveGhosts = () => {
                moveGhosts.forEach((g) => { if (g && g.parentNode) g.parentNode.removeChild(g); });
                moveGhosts.clear();
                if (dragGeomCache) {
                  dragGeomCache.srcNodes.forEach((n) => n && n.classList.remove("is-dragging-src"));
                } else {
                  inner.querySelectorAll(".dr-nle-clip.is-dragging-src").forEach((n) => n.classList.remove("is-dragging-src"));
                }
              };

              const clearDragOver = () => {
                if (dragGeomCache) {
                  dragGeomCache.laneRects.forEach((lr) => lr.el && lr.el.classList.remove("drag-over"));
                } else {
                  inner.querySelectorAll(".dr-nle-lane.drag-over").forEach((ln) => ln.classList.remove("drag-over"));
                }
                topEdge.classList.remove("active");
                botEdge.classList.remove("active");
              };

              const ensureDragGeomCache = () => {
                if (dragGeomCache) return dragGeomCache;
                const innerRect = inner.getBoundingClientRect();
                const allLaneNodes = Array.from(inner.querySelectorAll(".dr-nle-lane[data-track-id]"));
                const laneRects = allLaneNodes.map((ln) => {
                  const r = ln.getBoundingClientRect();
                  const tid = ln.dataset.trackId;
                  return {
                    el: ln,
                    id: tid,
                    kind: ln.dataset.trackKind || "",
                    top: r.top,
                    bottom: r.bottom,
                    offsetTop: r.top - innerRect.top,
                    offsetHeight: r.height || 40,
                    candTr: tl.tracks.find((t) => t && t.id === tid) || null,
                  };
                });
                const laneById = new Map(laneRects.map((x) => [x.id, x]));
                const srcNodes = new Map();
                const lyrSpans = new Map();
                const instSpans = new Map();
                movingClips.forEach((m) => {
                  srcNodes.set(m.id, inner.querySelector(`.dr-nle-clip[data-clip-id="${m.id}"]`));
                  if (nle.audioSyncLock) {
                    lyrSpans.set(m.id, inner.querySelector(`.dr-nle-lyrics-span[data-lyrics-clip-id="${m.id}"]`));
                    instSpans.set(m.id, inner.querySelector(`.dr-nle-inst-span[data-inst-clip-id="${m.id}"]`));
                  }
                });
                const topEdgeRect = topEdge.getBoundingClientRect();
                const botEdgeRect = botEdge.getBoundingClientRect();
                dragGeomCache = {
                  innerLeft: innerRect.left,
                  laneRects,
                  laneById,
                  firstVidLane: laneRects.find((x) => x.kind === "video") || laneRects[0] || null,
                  lastAudLane: [...laneRects].reverse().find((x) => x.kind === "audio") || laneRects[laneRects.length - 1] || null,
                  firstTxtLane: laneRects.find((x) => x.kind === "text") || null,
                  topEdgeGeom: { offsetTop: topEdgeRect.top - innerRect.top, offsetHeight: topEdgeRect.height || 22 },
                  botEdgeGeom: { offsetTop: botEdgeRect.top - innerRect.top, offsetHeight: botEdgeRect.height || 22 },
                  srcNodes,
                  lyrSpans,
                  instSpans,
                };
                return dragGeomCache;
              };

              const runDragMove = (e2) => {
                const dx = e2.clientX - startX;
                const dy = e2.clientY - startY;
                if ((Math.abs(dx) > 3 || Math.abs(dy) > 3) && !moved) {
                  moved = true;
                  pushUndo(tl);
                  ensureDragGeomCache();
                  inner.classList.add("is-dragging");
                }
                if (!moved) return;
                const cache = ensureDragGeomCache();

                let rawDelta = dx / px;
                if (nle.snap) {
                  const leadOrig = origMap.get(liveClip.id).start;
                  const snStart = C().computeSnapTime(tl, Math.max(0, leadOrig + rawDelta), px, groupIds, nle.playheadSec, 8, snapOpts);
                  const snEnd = C().computeSnapTime(tl, Math.max(0, leadOrig + liveClip.durationSec + rawDelta), px, groupIds, nle.playheadSec, 8, snapOpts);
                  if (snStart.snapped) {
                    rawDelta = snStart.timeSec - leadOrig;
                    snapGuide.style.display = "block"; snapGuide.style.left = `${snStart.guideSec * px}px`;
                  } else if (snEnd.snapped) {
                    rawDelta = snEnd.timeSec - liveClip.durationSec - leadOrig;
                    snapGuide.style.display = "block"; snapGuide.style.left = `${snEnd.guideSec * px}px`;
                  } else {
                    snapGuide.style.display = "none";
                  }
                }

                // 跨轨检测（同轨组支持）与上下边界建轨检测（基于一次性缓存的几何信息，零强制回流）
                clearDragOver();
                hoverTrackId = liveTr.id;
                edgeCreateKind = "";
                if (sameTrackGroup && liveTr.kind === "text" && cache.firstTxtLane && e2.clientY < cache.firstTxtLane.top + 4) {
                  edgeCreateKind = "text";
                  topEdge.classList.add("active");
                } else if (sameTrackGroup && liveTr.kind === "video" && cache.firstVidLane && e2.clientY < cache.firstVidLane.top + 6) {
                  edgeCreateKind = "video";
                  topEdge.classList.add("active");
                } else if (sameTrackGroup && liveTr.kind === "audio" && cache.lastAudLane && e2.clientY > cache.lastAudLane.bottom - 6) {
                  edgeCreateKind = "audio";
                  botEdge.classList.add("active");
                } else if (sameTrackGroup) {
                  for (const lr of cache.laneRects) {
                    if (e2.clientY >= lr.top && e2.clientY <= lr.bottom) {
                      const candTr = lr.candTr;
                      if (candTr && !candTr.locked && candTr.kind === liveTr.kind) {
                        hoverTrackId = candTr.id;
                        if (candTr.id !== liveTr.id) lr.el.classList.add("drag-over");
                      }
                      break;
                    }
                  }
                }

                const probeSec = Math.max(0, (e2.clientX - (Number.isFinite(cache.innerLeft) ? cache.innerLeft : inner.getBoundingClientRect().left)) / px);
                lastProbeSec = probeSec;
                lastRawDelta = rawDelta;
                if (edgeCreateKind) {
                  lastInsertPlan = { ok: true, deltaSec: C().round3(Math.max(minNegDelta, rawDelta)), inserted: false, rippledShiftSec: 0, mode: "new-track", targetTrackId: "" };
                  lastDelta = lastInsertPlan.deltaSec;
                } else {
                  const targetTrackId = sameTrackGroup && hoverTrackId !== liveTr.id ? hoverTrackId : undefined;
                  const planned = C().planTimelineMoveInsertion
                    ? C().planTimelineMoveInsertion(tl, {
                      clipIds: Array.from(groupIds),
                      targetTrackId,
                      deltaSec: rawDelta,
                      probeSec,
                      leadClipId: liveClip.id,
                    })
                    : null;
                  if (planned && planned.ok) {
                    lastInsertPlan = planned;
                    lastDelta = planned.deltaSec;
                  } else {
                    // 兼容回退：规划失败时至少保证不压到左侧边界/锁定片段
                    lastInsertPlan = {
                      ok: true,
                      deltaSec: C().round3(Math.max(minNegDelta, rawDelta)),
                      inserted: false,
                      rippledShiftSec: 0,
                      mode: "fallback",
                      targetTrackId: "",
                    };
                    lastDelta = lastInsertPlan.deltaSec;
                  }
                }
                movingClips.forEach((m) => {
                  const nextSt = Math.max(0, origMap.get(m.id).start + lastDelta);
                  const node = cache.srcNodes.get(m.id);
                  if (node) node.classList.add("is-dragging-src");
                  let targetGeom = null;
                  if (edgeCreateKind === "video" || edgeCreateKind === "text") targetGeom = cache.topEdgeGeom;
                  else if (edgeCreateKind === "audio") targetGeom = cache.botEdgeGeom;
                  else {
                    const dstTid = (lastInsertPlan && lastInsertPlan.targetTrackId)
                      ? lastInsertPlan.targetTrackId
                      : ((sameTrackGroup && hoverTrackId !== liveTr.id) ? hoverTrackId : m.trackId);
                    targetGeom = cache.laneById.get(dstTid) || null;
                  }
                  let ghost = moveGhosts.get(m.id);
                  if (!ghost) {
                    ghost = el("div", "dr-nle-move-ghost");
                    inner.appendChild(ghost);
                    moveGhosts.set(m.id, ghost);
                  }
                  ghost.style.left = `${nextSt * px}px`;
                  ghost.style.width = `${Math.max(8, m.durationSec * px)}px`;
                  if (targetGeom) {
                    const topOff = targetGeom.offsetTop + 2;
                    const hOff = Math.max(18, (targetGeom.offsetHeight || 40) - 4);
                    ghost.style.top = `${topOff}px`;
                    ghost.style.height = `${hOff}px`;
                  }
                  const isInsertPreview = !!(lastInsertPlan && lastInsertPlan.inserted && (lastInsertPlan.betweenClips || Number(lastInsertPlan.rippledShiftSec) > 0.0005));
                  const isInsertPush = isInsertPreview && Number(lastInsertPlan.rippledShiftSec) > 0.0005;
                  ghost.classList.toggle("is-insert-preview", isInsertPreview);
                  ghost.classList.toggle("is-insert-push", isInsertPush);
                  const baseLabel = `${nextSt.toFixed(2)}s – ${(nextSt + m.durationSec).toFixed(2)}s`;
                  const insertSuffix = m.id === liveClip.id && isInsertPreview
                    ? (isInsertPush ? ` · 波纹插入 +${Number(lastInsertPlan.rippledShiftSec).toFixed(1)}s` : " · 插入")
                    : "";
                  ghost.textContent = baseLabel + insertSuffix;
                  if (nle.audioSyncLock) {
                    const ovLeft = Math.max(0, nextSt + (Number(m.overlayOffsetSec) || 0)) * px;
                    const lyrSpan = cache.lyrSpans.get(m.id);
                    if (lyrSpan) lyrSpan.style.left = `${ovLeft}px`;
                    const instSpan = cache.instSpans.get(m.id);
                    if (instSpan) instSpan.style.left = `${ovLeft}px`;
                  }
                });
              };
              const dragMoveBatch = makeRafBatcher(runDragMove);
              const onMove = (e2) => {
                if (e2.buttons === 0) { onUp(); return; }
                dragMoveBatch.schedule(e2);
              };

              let dragEnded = false;
              const onUp = () => {
                if (dragEnded) return;
                dragMoveBatch.flush();
                dragEnded = true;
                snapGuide.style.display = "none";
                clearDragOver();
                clearMoveGhosts();
                inner.classList.remove("is-dragging");
                window.removeEventListener("pointermove", onMove);
                window.removeEventListener("pointerup", onUp);
                window.removeEventListener("pointercancel", onUp);
                window.removeEventListener("blur", onUp);
                if (moved) {
                  let localSpec = null;
                  let moveRes = null;
                  if (edgeCreateKind) {
                    const addTrRes = applyLocalOp({
                      type: "add_track",
                      kind: edgeCreateKind,
                      position: edgeCreateKind === "audio" ? "bottom" : "top",
                    });
                    if (addTrRes && addTrRes.ok && addTrRes.track) {
                      moveRes = applyLocalOp({
                        type: "move_clips",
                        clipIds: Array.from(groupIds),
                        deltaSec: lastDelta,
                        targetTrackId: addTrRes.track.id,
                      });
                      notify(`已新建轨道「${addTrRes.track.name}」`, "ok");
                    }
                  } else if (groupIds.size === 1 && hoverTrackId !== liveTr.id) {
                    moveRes = applyLocalOp({
                      type: "move_clip",
                      clipId: liveClip.id,
                      timelineStartSec: Math.max(0, origMap.get(liveClip.id).start + lastRawDelta),
                      trackId: hoverTrackId,
                      rippleIntoGap: true,
                      insertPush: true,
                      insertAtSec: lastProbeSec,
                      leadClipId: liveClip.id,
                      syncLock: !!nle.audioSyncLock,
                      decoupleAudioOverlays: !nle.audioSyncLock,
                    });
                  } else {
                    moveRes = applyLocalOp({
                      type: "move_clips",
                      clipIds: Array.from(groupIds),
                      deltaSec: lastRawDelta,
                      targetTrackId: sameTrackGroup && hoverTrackId !== liveTr.id ? hoverTrackId : undefined,
                      rippleIntoGap: true,
                      insertPush: true,
                      insertAtSec: lastProbeSec,
                      leadClipId: liveClip.id,
                      syncLock: !!nle.audioSyncLock,
                      decoupleAudioOverlays: !nle.audioSyncLock,
                    });
                  }
                  if (!edgeCreateKind) {
                    const affectedTracks = new Set();
                    for (const m of movingClips) {
                      const orig = origMap.get(m.id);
                      if (orig && orig.trackId) affectedTracks.add(orig.trackId);
                      const cur = (tl.clips || []).find((x) => x && x.id === m.id);
                      if (cur && cur.trackId) affectedTracks.add(cur.trackId);
                    }
                    if (hoverTrackId) affectedTracks.add(hoverTrackId);
                    const shiftedClipIds = moveRes && Array.isArray(moveRes.shiftedClipIds) ? moveRes.shiftedClipIds : [];
                    const shiftedTrackIds = moveRes && Array.isArray(moveRes.shiftedTrackIds) ? moveRes.shiftedTrackIds : [];
                    for (const tid of shiftedTrackIds) if (tid) affectedTracks.add(tid);
                    const refreshClipIds = Array.from(new Set(Array.from(groupIds).concat(shiftedClipIds)));
                    localSpec = { positionOnly: true, clips: refreshClipIds, tracks: Array.from(affectedTracks) };
                  }
                  saveNleChange(ctx);
                  if (localSpec) softRefreshCurrentNle({ localRefresh: localSpec, deferInspector: !!localSpec.positionOnly });
                  else softRefreshCurrentNle();
                } else if (!isStoryboardClip(liveClip, chapter)) {
                  softRefreshCurrentNle({ selectionOnly: true });
                }
              };
              window.addEventListener("pointermove", onMove);
              window.addEventListener("pointerup", onUp);
              window.addEventListener("pointercancel", onUp);
              window.addEventListener("blur", onUp);
            });
          }
          clipEl.addEventListener("contextmenu", (ev) => {
            if (!ST() || typeof ST().openContextMenu !== "function") return;
            if (!nle.selectedClipIds.has(c.id)) setSingleSelection(c.id);
            const rect = inner.getBoundingClientRect();
            const clickSec = Math.max(0, (ev.clientX - rect.left) / px);
            const liveClip = (tl.clips || []).find((x) => x && x.id === c.id) || c;
            const canSplitHere = !tr.locked && clickSec >= liveClip.timelineStartSec + 0.15 && clickSec <= liveClip.timelineStartSec + liveClip.durationSec - 0.15;
            const isAv = c.kind === "video" || c.kind === "audio";
            const selCnt = getSelectedIds(tl).size;
            const selClips = selCnt > 1 ? tl.clips.filter((x) => x && getSelectedIds(tl).has(x.id)) : [];
            const selTexts = selClips.filter((x) => x.kind === "text");
            const selAv = selClips.filter((x) => x.kind === "video" || x.kind === "audio");
            ST().openContextMenu(ev, [
              { header: selCnt > 1 ? `已选 ${selCnt} 个片段` : (c.kind === "text" ? String(c.text || c.label || "注释").trim().slice(0, 28) : (c.label || c.text || "片段")) },
              selTexts.length > 0 ? {
                label: `批量在预览显示 (${selTexts.length})`,
                onClick: () => runOp({ type: "batch_update_clips", clipIds: selTexts.map((x) => x.id), patch: { showInPreview: true, muted: false } }),
              } : null,
              selTexts.length > 0 ? {
                label: `批量在预览隐藏 (${selTexts.length})`,
                onClick: () => runOp({ type: "batch_update_clips", clipIds: selTexts.map((x) => x.id), patch: { showInPreview: false } }),
              } : null,
              selTexts.length > 0 ? {
                label: `批量重置画面位置 (${selTexts.length})`,
                onClick: () => runOp({ type: "batch_update_clips", clipIds: selTexts.map((x) => x.id), patch: { posX: null, posY: null } }),
              } : null,
              selAv.length > 0 && !selAv.every((x) => x.muted) ? {
                label: `批量静音 (${selAv.length})`,
                onClick: () => runOp({ type: "batch_update_clips", clipIds: selAv.map((x) => x.id), patch: { muted: true } }),
              } : null,
              selAv.length > 0 && selAv.some((x) => x.muted) ? {
                label: `批量取消静音 (${selAv.length})`,
                onClick: () => runOp({ type: "batch_update_clips", clipIds: selAv.map((x) => x.id), patch: { muted: false } }),
              } : null,
              ...(() => {
                const fadeVids = (selCnt > 1 ? selClips : [c]).filter((x) => x && (x.kind === "video" || x.kind === "image"));
                if (!fadeVids.length) return [];
                const applyFade = (patch) => {
                  if (fadeVids.length === 1) runOp(Object.assign({ type: "update_clip", clipId: fadeVids[0].id }, patch));
                  else runOp({ type: "batch_update_clips", clipIds: fadeVids.map((x) => x.id), patch });
                };
                const hasFade = fadeVids.some((x) => Number(x.fadeInSec) > 0.01 || Number(x.fadeOutSec) > 0.01);
                const sfx = fadeVids.length > 1 ? ` (${fadeVids.length})` : "";
                return [
                  { label: `🌅 淡入 Fade In (0.5s)${sfx}`, onClick: () => applyFade({ fadeInSec: 0.5 }) },
                  { label: `🌅 淡入 Fade In (1.0s)${sfx}`, onClick: () => applyFade({ fadeInSec: 1.0 }) },
                  { label: `🌇 淡出 Fade Out (0.5s)${sfx}`, onClick: () => applyFade({ fadeOutSec: 0.5 }) },
                  { label: `🌇 淡出 Fade Out (1.0s)${sfx}`, onClick: () => applyFade({ fadeOutSec: 1.0 }) },
                  hasFade ? { label: `清除淡入淡出${sfx}`, onClick: () => applyFade({ fadeInSec: 0, fadeOutSec: 0 }) } : null,
                ];
              })(),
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
              c.path ? {
                label: "预览源文件",
                onClick: () => {
                  if (ST() && typeof ST().peekMediaFile === "function") ST().peekMediaFile(c.path, project, notify, { name: c.label });
                  else if (typeof window.openFilePeek === "function") window.openFilePeek(c.path);
                },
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
          if (c.kind === "audio" && c.path) {
            clipEl.addEventListener("pointermove", (ev) => {
              const rEl = document.getElementById("drNleWaveReadout");
              if (!rEl) return;
              const liveClip = (tl.clips || []).find((x) => x && x.id === c.id) || c;
              const entry = nle.waveDataCache.get(liveClip.path);
              if (!entry) { rEl.textContent = "波形解码中…"; return; }
              const rect = clipEl.getBoundingClientRect();
              const frac = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
              const localSec = frac * (Number(liveClip.durationSec) || 0);
              const absSec = (Number(liveClip.timelineStartSec) || 0) + localSec;
              const srcSec = (Number(liveClip.sourceInSec) || 0) + localSec * normSpeed(liveClip.speed);
              const s = sampleWaveAtTime(entry, srcSec);
              if (!s) return;
              const tag = describeSpectralMoment(s);
              rEl.textContent = `${absSec.toFixed(2)}s · 能量 ${s.energyPct}% · 低 ${s.lowPct}% / 中 ${s.midPct}% / 高 ${s.highPct}% · ${tag}`;
            });
            clipEl.addEventListener("pointerleave", () => {
              const rEl = document.getElementById("drNleWaveReadout");
              if (rEl) rEl.textContent = WAVE_IDLE_HINT;
            });
          }
          return clipEl;
        };
        tClips.forEach((c) => lane.appendChild(renderClipEl(c, tr)));
        attachTrackResizeHandle(lane, tr);
        inner.appendChild(lane);
      };

      // 渲染顺序：顶端「注释」细轨 → 上边界新建视频轨 → 视频轨组 → (Vocal歌词条 + 音频轨组) → 下边界新建音频轨
      textTracks.forEach(renderTrackLane);
      inner.appendChild(topEdge);
      videoTracks.forEach(renderTrackLane);
      audioTracks.forEach((tr) => {
        if (hasVocalClipsOnTrack(tr, tl, project, chapter) && tr.showLyrics !== false) {
          inner.appendChild(renderLyricsLane(tr));
        }
        if (shouldShowInstrumentLane(tr, tl, project, chapter)) {
          inner.appendChild(renderInstrumentLane(tr));
        }
        renderTrackLane(tr);
      });
      const renderPrevizLane = (kind, pvData) => {
        const is3d = kind === "3d";
        const isActive = pvData.effectiveActiveMode === kind;
        const isHidden = is3d ? !pvData.state.show3d : !pvData.state.showSketch;
        const items = is3d ? pvData.items3d : pvData.itemsSketch;
        const lane = el("div", `dr-nle-previz-lane kind-${kind}${isActive ? " is-active" : " is-inactive"}${isHidden ? " is-hidden-track" : ""}`);
        lane.dataset.previzLane = kind;
        items.forEach((it) => {
          const isSel = !!(nle.selectedPrevizItem && nle.selectedPrevizItem.mode === kind && nle.selectedPrevizItem.id === it.id);
          const itemEl = el("div", `dr-nle-previz-item kind-${kind}${isSel ? " is-selected" : ""}${it.mediaKind === "model" ? " is-placeholder" : ""}`);
          itemEl.style.left = `${it.timelineStartSec * px}px`;
          itemEl.style.width = `${Math.max(8, it.durationSec * px)}px`;
          itemEl.dataset.previzItemId = it.id;
          itemEl.title = `${it.label} (${it.timelineStartSec.toFixed(2)}s – ${it.timelineEndSec.toFixed(2)}s)\n单击定位 · 双击激活并播放 · 右键操作`;
          if (it.path && (it.mediaKind === "image" || it.mediaKind === "3d_live")) {
            const img = document.createElement("img");
            img.className = "dr-nle-previz-thumb";
            img.src = mediaUrlOf(it.path);
            img.draggable = false;
            itemEl.appendChild(img);
          } else {
            itemEl.appendChild(el("span", "dr-nle-previz-ico", it.mediaKind === "video" ? "🎬" : (is3d ? "🧊" : "✎")));
          }
          itemEl.appendChild(el("span", "dr-nle-previz-lbl", it.label || it.shotCode));
          itemEl.addEventListener("click", (ev) => {
            ev.stopPropagation();
            setSingleSelection("");
            nle.selectedGap = null;
            nle.selectedMarkerKey = "";
            nle.selectedLyricCue = null;
            nle.selectedInstCue = null;
            nle.selectedPrevizItem = { mode: kind, id: it.id };
            nle.playheadSec = it.timelineStartSec;
            syncMonitorAt(it.timelineStartSec);
            softRefreshCurrentNle({ selectionOnly: true });
          });
          itemEl.addEventListener("dblclick", (ev) => {
            ev.stopPropagation();
            if (!isActive) runOp({ type: "set_previz_track", activeMode: kind });
            playTimelineRange(it.timelineStartSec, it.timelineEndSec);
          });
          itemEl.addEventListener("contextmenu", (ev) => {
            if (!ST() || typeof ST().openContextMenu !== "function") return;
            ev.preventDefault();
            ev.stopPropagation();
            ST().openContextMenu(ev, [
              { header: `${is3d ? "3D 预演" : "漫画预演"} · ${it.label}` },
              {
                label: isActive ? "关闭此预演（显示成片）" : `激活${is3d ? " 3D " : "漫画分镜"}预演`,
                onClick: () => runOp({ type: "set_previz_track", toggleActive: kind }),
              },
              {
                label: "▶ 激活并播放此段",
                onClick: () => {
                  if (!isActive) runOp({ type: "set_previz_track", activeMode: kind });
                  playTimelineRange(it.timelineStartSec, it.timelineEndSec);
                },
              },
              it.path ? {
                label: "预览大图 / 视频",
                onClick: () => {
                  if (ST() && typeof ST().peekMediaFile === "function") ST().peekMediaFile(it.path, project, notify, { name: it.label });
                  else if (typeof openFilePeek === "function") openFilePeek(it.path);
                },
              } : null,
              it.path && ST().revealFileInExplorer ? {
                label: "在资源管理器中显示",
                onClick: () => ST().revealFileInExplorer(it.path, notify),
              } : null,
              { sep: true },
              {
                label: isHidden ? `取消隐藏${is3d ? " 3D " : "漫画分镜"}预演轨` : `隐藏${is3d ? " 3D " : "漫画分镜"}预演轨`,
                onClick: () => runOp({ type: "set_previz_track", [is3d ? "show3d" : "showSketch"]: isHidden }),
              },
            ], { anchorEl: itemEl });
          });
          lane.appendChild(itemEl);
        });
        inner.appendChild(lane);
      };

      inner.appendChild(botEdge);
      const pvDataL = C().collectTimelinePrevizTracks ? C().collectTimelinePrevizTracks(chapter, tl) : null;
      if (pvDataL && pvDataL.has3d) renderPrevizLane("3d", pvDataL);
      if (pvDataL && pvDataL.hasSketch) renderPrevizLane("sketch", pvDataL);
      inner.append(dropGhost, snapGuide, razorGhost, marquee, ph);
      syncHeadsScrollPad();
      // 对已缓存波形同步绘制当前视口，彻底消除刷新时 1 帧白闪
      paintAudioWavesNow(inner, lanesWrap, tl, (trItem) => Math.max(20, getTrackHeightPx(trItem) - 6));
      laneRenderers = { px, renderClipEl, renderGapsInto, renderTrackLane, renderLyricsLane, renderInstrumentLane };
    }

    const syncToolbar = () => {
      const curTl = ensureTimeline(chapter, project);
      const hasSel = !!(nle.selectedClipIds.size || nle.selectedClipId || nle.selectedGap);
      tSel.classList.toggle("on", nle.tool === "select");
      tRaz.classList.toggle("on", nle.tool === "razor");
      bDel.disabled = !hasSel;
      bRipple.disabled = !hasSel;
      bSnap.classList.toggle("on", !!nle.snap);
      bRuler.classList.toggle("on", nle.rulerMode === "bars");
      bRuler.textContent = nle.rulerMode === "bars" ? "小节:拍" : "秒/帧";
      bBeatSnap.classList.toggle("on", !!nle.beatSnap);
      bBeatSnap.textContent = nle.beatSubdiv === 2 ? "吸附半拍" : "吸附拍";
      bWaveMode.classList.toggle("on", nle.waveColorMode === "rgb3");
      bWaveMode.textContent = nle.waveColorMode === "rgb3" ? "三频彩波" : "单色波形";
      bUndo.disabled = !canUndoAny();
      bRedo.disabled = !canRedoAny();
      renderAudioLockBtnState();
      const postVids = getPostProcessableVideoClips(curTl);
      const selSet = getSelectedIds(curTl);
      const det = postVids.filter((c) => selSet.has(c.id));
      bDetach.disabled = !det.length;
      bDetach.title = det.length
        ? `提取选中 ${det.length} 个视频片段的音轨至独立音频轨，并将原视频自动静音`
        : "请先选中包含真实视频文件的片段";
      bDetach.onclick = () => { void detachAudioForClips(ctx, det); };
      if (bPrevizBar && C().collectTimelinePrevizTracks) {
        const pvNow = C().collectTimelinePrevizTracks(chapter, curTl);
        if (pvNow && (pvNow.has3d || pvNow.hasSketch)) {
          const pvLbl = pvNow.effectiveActiveMode === "3d"
            ? "🧊 预演: 3D"
            : pvNow.effectiveActiveMode === "sketch"
              ? "✎ 预演: 漫画"
              : "预演轨";
          const allHid = (!pvNow.has3d || !pvNow.state.show3d) && (!pvNow.hasSketch || !pvNow.state.showSketch);
          bPrevizBar.classList.toggle("on", pvNow.effectiveActiveMode !== "none");
          bPrevizBar.textContent = pvLbl + (allHid ? "(隐)" : "") + " ▾";
        }
      }
      if (bMrkToggle) {
        bMrkToggle.classList.toggle("on", !!nle.showMarkers);
        bMrkToggle.textContent = nle.showMarkers ? "👁 标针" : "隐 标针";
      }
    };

    let deferredInspRaf = 0;
    const refreshInspector = () => {
      if (deferredInspRaf) { cancelAnimationFrame(deferredInspRaf); deferredInspRaf = 0; }
      const prevTop = inspBd.scrollTop;
      inspBd.innerHTML = "";
      renderInspector(inspBd, ensureTimeline(chapter, project), ctx);
      if (prevTop > 0) inspBd.scrollTop = prevTop;
    };
    const scheduleRefreshInspector = () => {
      if (deferredInspRaf) return;
      deferredInspRaf = requestAnimationFrame(() => {
        deferredInspRaf = 0;
        if (root.isConnected) refreshInspector();
      });
    };

    const syncSelectionDom = () => {
      const curTl = ensureTimeline(chapter, project);
      const selIds = getSelectedIds(curTl);
      inner.querySelectorAll(".dr-nle-clip[data-clip-id]").forEach((node) => {
        node.classList.toggle("selected", selIds.has(node.dataset.clipId));
      });
      inner.querySelectorAll(".dr-nle-subshot[data-subshot-id]").forEach((node) => {
        const hostClip = node.closest(".dr-nle-clip[data-clip-id]");
        const on = !!(hostClip && selIds.has(hostClip.dataset.clipId) && nle.selectedSubShotId && node.dataset.subshotId === nle.selectedSubShotId);
        node.classList.toggle("on", on);
      });
      const gapKey = nle.selectedGap
        ? `${nle.selectedGap.trackId}:${Number(nle.selectedGap.startSec).toFixed(3)}:${Number(nle.selectedGap.endSec).toFixed(3)}`
        : "";
      inner.querySelectorAll(".dr-nle-gap[data-gap-key]").forEach((node) => {
        node.classList.toggle("selected", !!gapKey && node.dataset.gapKey === gapKey);
      });
      inner.querySelectorAll(".dr-nle-marker-pin[data-marker-key], .dr-nle-marker-line[data-marker-key]").forEach((node) => {
        node.classList.toggle("is-selected", !!nle.selectedMarkerKey && node.dataset.markerKey === nle.selectedMarkerKey);
      });
      inner.querySelectorAll(".dr-nle-lyric-cue[data-cue-id]").forEach((node) => {
        const on = !!(nle.selectedLyricCue && node.dataset.clipId === nle.selectedLyricCue.clipId && node.dataset.cueId === nle.selectedLyricCue.cueId);
        node.classList.toggle("is-selected", on);
      });
      inner.querySelectorAll(".dr-nle-inst-cue[data-cue-id]").forEach((node) => {
        const on = !!(nle.selectedInstCue && node.dataset.clipId === nle.selectedInstCue.clipId && node.dataset.cueId === nle.selectedInstCue.cueId);
        node.classList.toggle("is-selected", on);
      });
      inner.querySelectorAll(".dr-nle-previz-item[data-previz-item-id]").forEach((node) => {
        const laneEl = node.closest("[data-previz-lane]");
        const on = !!(nle.selectedPrevizItem && laneEl && laneEl.dataset.previzLane === nle.selectedPrevizItem.mode && node.dataset.previzItemId === nle.selectedPrevizItem.id);
        node.classList.toggle("is-selected", on);
      });
    };

    // 局部刷新：只重建受影响片段/轨道的 DOM 节点，不整条时间轴重建
    const applyLocalTimelinePatch = (spec) => {
      if (!spec || typeof spec !== "object" || !laneRenderers ||
        typeof laneRenderers.renderClipEl !== "function" ||
        typeof laneRenderers.renderGapsInto !== "function" ||
        typeof laneRenderers.renderTrackLane !== "function") return false;
      if (laneRenderers.px !== nle.pxPerSec) return false;
      const pxNow = nle.pxPerSec;
      const clipIds = Array.isArray(spec.clips) ? spec.clips : [];
      const trackIds = Array.isArray(spec.tracks) ? spec.tracks : [];
      const rebuildTrackIds = Array.isArray(spec.rebuildTracks) ? spec.rebuildTracks : [];
      const rebuildTrackSet = new Set(rebuildTrackIds);
      const trackById = new Map((tl.tracks || []).filter((t) => t && t.id).map((t) => [t.id, t]));
      const laneOf = (tid) => inner.querySelector(`.dr-nle-lane[data-track-id="${tid}"]`);
      for (const tid of trackIds.concat(rebuildTrackIds)) {
        if (!trackById.get(tid) || !laneOf(tid)) return false;
      }
      for (const cid of clipIds) {
        const clip = (tl.clips || []).find((x) => x && x.id === cid);
        if (!clip) continue;
        const tr = trackById.get(clip.trackId);
        if (!tr || !laneOf(tr.id)) return false;
      }
      const totalSec = Math.max(10, effectiveTimelineTotalSec(tl, chapter) + 6);
      const wantW = Math.max(lanesWrap.clientWidth || nle.lastViewportW || 400, Math.ceil(totalSec * pxNow) + 80);
      let paletteCache = null;
      const updateClipNodeInPlace = (elNode, clip, tr) => {
        const wPx = Math.max(6, (Number(clip.durationSec) || 0) * pxNow);
        const leftPx = `${(Number(clip.timelineStartSec) || 0) * pxNow}px`;
        const widthPx = `${wPx}px`;
        const cur = nle.tool === "razor" ? "crosshair" : "grab";
        if (elNode.style.left !== leftPx) elNode.style.left = leftPx;
        if (elNode.style.width !== widthPx) elNode.style.width = widthPx;
        if (elNode.style.cursor !== cur) elNode.style.cursor = cur;
        const upMetaTxt = Number(clip.upscaleFactor) > 1 ? ` · 超分 ${clip.upscaleFactor}x` : "";
        const fpsMetaTxt = Number(clip.fps) > 0 ? ` · ${Math.round(clip.fps)}fps` : "";
        const isSb = isStoryboardClip(clip, chapter);
        const title = `${clip.label || clip.text || "片段"} · ${fmtDurShort(clip.timelineStartSec)} ~ ${fmtDurShort(clip.timelineStartSec + clip.durationSec)} (${fmtDurShort(clip.durationSec)})${upMetaTxt}${fpsMetaTxt}${isSb ? " · 未生成视频（含分镜分段）" : ""}`;
        if (elNode.title !== title) elNode.title = title;
      };
      const paintClipWave = (elNode, clip, tr, hPx) => {
        if (!clip || clip.kind !== "audio" || !clip.path) return;
        const entry = nle.waveDataCache.get(clip.path);
        if (!entry) return;
        if (!paletteCache) paletteCache = readWavePalette();
        drawAudioClipWaveform(elNode, entry, clip, tr, lanesWrap, { clipHeightPx: hPx, palette: paletteCache });
      };
      const rebuildAuxLanes = (tr, mainLane) => {
        const tid = tr.id;
        inner.querySelectorAll(`.dr-nle-lyrics-lane[data-lyrics-for-track="${tid}"], .dr-nle-inst-lane[data-inst-for-track="${tid}"]`).forEach((n) => n.remove());
        if (tr.kind !== "audio") return;
        if (hasVocalClipsOnTrack(tr, tl, project, chapter) && tr.showLyrics !== false) {
          mainLane.parentNode.insertBefore(laneRenderers.renderLyricsLane(tr), mainLane);
        }
        if (shouldShowInstrumentLane(tr, tl, project, chapter)) {
          mainLane.parentNode.insertBefore(laneRenderers.renderInstrumentLane(tr), mainLane);
        }
      };
      for (const tid of rebuildTrackIds) {
        const tr = trackById.get(tid);
        const oldLane = laneOf(tid);
        const newLane = laneRenderers.renderTrackLane(tr);
        oldLane.replaceWith(newLane);
        rebuildAuxLanes(tr, newLane);
        if (tr.kind === "audio") {
          const hPx = Math.max(20, getTrackHeightPx(tr) - 6);
          newLane.querySelectorAll(".dr-nle-clip.kind-audio[data-clip-id]").forEach((ce) => {
            paintClipWave(ce, (tl.clips || []).find((x) => x && x.id === ce.dataset.clipId), tr, hPx);
          });
        }
      }
      for (const cid of clipIds) {
        const clip = (tl.clips || []).find((x) => x && x.id === cid);
        const oldEl = inner.querySelector(`.dr-nle-clip[data-clip-id="${cid}"]`);
        if (!clip) { if (oldEl) oldEl.remove(); continue; }
        if (rebuildTrackSet.has(clip.trackId)) continue;
        const tr = trackById.get(clip.trackId);
        const laneEl = laneOf(tr.id);
        const sameKind = oldEl && oldEl.classList.contains(`kind-${clip.kind || "video"}`);
        if (spec.positionOnly && oldEl && oldEl.parentNode === laneEl && sameKind) {
          updateClipNodeInPlace(oldEl, clip, tr);
          continue;
        }
        const newEl = laneRenderers.renderClipEl(clip, tr);
        if (oldEl && oldEl.parentNode === laneEl) {
          oldEl.replaceWith(newEl);
        } else {
          if (oldEl) oldEl.remove();
          laneEl.appendChild(newEl);
        }
        paintClipWave(newEl, clip, tr, Math.max(20, getTrackHeightPx(tr) - 6));
      }
      for (const tid of trackIds) {
        const tr = trackById.get(tid);
        const laneEl = laneOf(tid);
        if (spec.positionOnly) {
          laneRenderers.renderGapsInto(laneEl, tr, { reuse: true });
        } else {
          laneEl.querySelectorAll(".dr-nle-gap").forEach((n) => n.remove());
          laneRenderers.renderGapsInto(laneEl, tr);
        }
        rebuildAuxLanes(tr, laneEl);
      }
      if (Math.abs((parseFloat(inner.style.width) || 0) - wantW) > 1) inner.style.width = `${wantW}px`;
      syncSelectionDom();
      return true;
    };

    const softRefreshNle = (opts) => {
      if (!root.isConnected || !inner.isConnected) {
        rerender();
        return;
      }
      const o = opts && typeof opts === "object" ? opts : {};
      tl = ensureTimeline(chapter, project);
      if (o.selectionOnly) {
        syncSelectionDom();
        if (o.skipInspector !== true) refreshInspector();
        syncToolbar();
        return;
      }
      const prevLeft = lanesWrap.scrollLeft;
      const prevTop = lanesWrap.scrollTop;
      if (o.skipTimeline !== true) {
        const patched = !!(o.localRefresh && applyLocalTimelinePatch(o.localRefresh));
        if (!patched) refreshTimelineInner();
        const targetLeft = nle.pendingScrollLeft !== null ? nle.pendingScrollLeft : prevLeft;
        nle.pendingScrollLeft = null;
        lanesWrap.scrollLeft = targetLeft;
        lanesWrap.scrollTop = prevTop;
        heads.scrollTop = prevTop;
        nle.scrollLeft = lanesWrap.scrollLeft;
        nle.scrollTop = lanesWrap.scrollTop;
      }
      if (o.skipInspector !== true) {
        if (o.deferInspector) scheduleRefreshInspector();
        else refreshInspector();
      }
      syncToolbar();
      if (o.skipMonitor !== true) syncMonitorAt(nle.playheadSec);
    };

    nle.zoomRefs = { tlBody, lanesWrap, inner, heads, zInp, zLbl, refreshTimelineInner };
    nle.viewRefs = { root, inspBd, lanesWrap, inner, heads, softRefreshNle, refreshInspector, syncSelectionDom, syncToolbar };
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
        const freshTotal = Math.max(10, effectiveTimelineTotalSec(tl, chapter) + 6);
        const freshInnerW = Math.max(lanesWrap.clientWidth, Math.ceil(freshTotal * nle.pxPerSec) + 80);
        inner.style.width = `${freshInnerW}px`;
      }
      syncHeadsScrollPad();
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

  function openImportCutToAssetModal(ctx, opts) {
    const { project, chapter, notify, openModal, closeModal, saveProjectNow, reloadCurrentWork, rerender } = ctx;
    const o = opts && typeof opts === "object" ? opts : {};
    const hasExisting = !!String(o.existingPath || "").trim();
    const tl = ensureTimeline(chapter, project);
    const totalDur = Math.max(0, Number(C().timelineDurationSec(tl)) || 0);
    const selIds = getSelectedIds(tl);
    const selClips = (tl.clips || []).filter((c) => c && selIds.has(c.id));
    let selStart = Infinity;
    let selEnd = 0;
    selClips.forEach((c) => {
      const cs = Math.max(0, Number(c.timelineStartSec) || 0);
      const ce = cs + Math.max(0.05, Number(c.durationSec) || 0);
      if (cs < selStart) selStart = cs;
      if (ce > selEnd) selEnd = ce;
    });
    const hasSelRange = selClips.length > 0 && Number.isFinite(selStart) && selEnd > selStart;
    const selDur = hasSelRange ? Math.max(0, selEnd - selStart) : 0;

    const body = el("div", "dr-col");
    body.style.gap = "8px";
    body.appendChild(el("div", "dr-mu", hasExisting
      ? "将已渲染的 MP4 成片导入为视频素材（剪辑成片），便于后续用 HappyWan / Wan 3.0 的 @视频1 进行参考修复。"
      : "将当前时间轴（或选中片段范围）渲染为 MP4 并导入回视频素材库（类型：剪辑成片），可直接用于 HappyWan / Wan 3.0 视频参考修复。"));

    const nameKv = el("div", "dr-kv");
    nameKv.appendChild(el("span", "", "素材名称"));
    const nameInp = document.createElement("input");
    nameInp.type = "text";
    nameInp.className = "dr-input";
    nameInp.value = String(o.defaultName || `${chapter.title || "chapter"}_剪辑成片`);
    nameInp.placeholder = "例如：第01集_初剪修复源";
    nameKv.appendChild(nameInp);
    body.appendChild(nameKv);

    const scopeKv = el("div", "dr-kv");
    scopeKv.appendChild(el("span", "", "导入位置"));
    const scopeSel = el("select", "dr-select");
    [["chapter", "本章节素材"], ["global", "全局素材（并激活到本章节）"]].forEach(([v, lbl]) => {
      const opt = el("option", "", lbl);
      opt.value = v;
      if ((o.scope || "chapter") === v) opt.selected = true;
      scopeSel.appendChild(opt);
    });
    scopeKv.appendChild(scopeSel);
    body.appendChild(scopeKv);

    let rangeSel = null;
    let resSel = null;
    const warnEl = el("div", "dr-mu");
    warnEl.style.fontSize = "12px";

    const updateDurWarn = (dur) => {
      const d = Math.max(0, Number(dur) || 0);
      if (d > 45) {
        warnEl.style.color = "var(--dr-wa, #f59e0b)";
        warnEl.textContent = `⚠ 当前时长 ${d.toFixed(1)}s，超过 HappyWan 上限（45s）与 Wan 3.0 上限（30s）。建议仅导出选中片段范围或拆分后再进行视频修复。`;
      } else if (d > 30) {
        warnEl.style.color = "var(--dr-wa, #f59e0b)";
        warnEl.textContent = `提示：当前时长 ${d.toFixed(1)}s，可用于 HappyWan（上限 45s）；超过 Wan 3.0 参考视频上限（30s）。`;
      } else {
        warnEl.style.color = "";
        warnEl.textContent = d > 0 ? `预计时长：${d.toFixed(1)}s（HappyWan 上限 45s / Wan 3.0 上限 30s）。` : "";
      }
    };

    if (hasExisting) {
      const pathRow = el("div", "dr-mu dr-mono", `源文件：${o.existingPath}`);
      pathRow.style.wordBreak = "break-all";
      body.appendChild(pathRow);
      updateDurWarn(o.durationSec);
    } else {
      const rangeKv = el("div", "dr-kv");
      rangeKv.appendChild(el("span", "", "导出范围"));
      rangeSel = el("select", "dr-select");
      const optAll = el("option", "", `完整时间轴（${totalDur.toFixed(1)}s）`);
      optAll.value = "all";
      const optSel = el("option", "", hasSelRange ? `仅选中片段范围（${selStart.toFixed(1)}s - ${selEnd.toFixed(1)}s，共 ${selDur.toFixed(1)}s）` : "仅选中片段范围（当前未选中片段）");
      optSel.value = "selected";
      optSel.disabled = !hasSelRange;
      rangeSel.append(optAll, optSel);
      rangeSel.onchange = () => updateDurWarn(rangeSel.value === "selected" && hasSelRange ? selDur : totalDur);
      rangeKv.appendChild(rangeSel);
      body.appendChild(rangeKv);

      const resKv = el("div", "dr-kv");
      resKv.appendChild(el("span", "", "分辨率"));
      resSel = el("select", "dr-select");
      ["480p", "720p", "1080p"].forEach((r) => {
        const opt = el("option", "", r);
        opt.value = r;
        if (((project.look && project.look.resolution) || "720p") === r) opt.selected = true;
        resSel.appendChild(opt);
      });
      resKv.appendChild(resSel);
      body.appendChild(resKv);
      updateDurWarn(totalDur);
    }
    body.appendChild(warnEl);

    const outMsg = el("div", "dr-mu dr-mono");
    body.appendChild(outMsg);

    let busy = false;
    openModal("剪辑成片导入素材", body, [
      { label: "关闭", onClick: closeModal },
      {
        label: hasExisting ? "导入回素材库" : "渲染并导入素材",
        primary: true,
        onClick: async () => {
          if (busy) return;
          busy = true;
          const nm = nameInp.value.trim() || `${chapter.title || "chapter"}_剪辑成片`;
          outMsg.textContent = hasExisting ? "正在导入素材目录…" : "正在渲染成片并导入素材目录，请稍候…";
          try {
            if (typeof saveProjectNow === "function") await saveProjectNow();
            const useSelected = !hasExisting && rangeSel && rangeSel.value === "selected" && hasSelRange;
            const r = await api().directorAgentOp({
              action: "timeline_render_to_asset",
              params: {
                workId: project.id,
                chapterId: chapter.id,
                data: Object.assign(
                  {
                    name: nm,
                    scope: scopeSel.value,
                    videoRole: "edited_cut",
                    activateInChapter: true,
                  },
                  hasExisting ? { existingPath: o.existingPath, durationSec: Number(o.durationSec) || 0 } : {},
                ),
                options: hasExisting
                  ? {}
                  : Object.assign(
                    { resolution: resSel ? resSel.value : "720p" },
                    useSelected ? { startSec: selStart, endSec: selEnd } : {},
                  ),
              },
            });
            if (!r || !r.ok) {
              outMsg.textContent = "失败：" + ((r && r.error) || "未知错误");
              notify((r && r.error) || "导入失败", "err");
              return;
            }
            if (typeof reloadCurrentWork === "function") await reloadCurrentWork();
            nle.binTab = "assets";
            nle.binAssetCat = "video";
            closeModal();
            if (typeof rerender === "function") rerender();
            const hd = (r.asset && r.asset.handle) || nm;
            notify(`已导入剪辑成片素材 @${hd}`, "ok");
          } finally {
            busy = false;
          }
        },
      },
    ]);
  }

  function openExportRawMediaModal(ctx) {
    const { project, chapter, notify, openModal, closeModal } = ctx;
    const tl = ensureTimeline(chapter, project);
    const normKey = (p) => String(p || "").replace(/\\/g, "/").toLowerCase().trim();
    const seen = new Set();
    const items = [];
    const pushItem = (rec) => {
      const fp = String((rec && rec.path) || "").trim();
      if (!fp) return;
      const isVid = rec.kind === "video" || isVidPath(fp);
      const isAud = rec.kind === "audio" || isAudPath(fp);
      const kind = isVid ? "video" : isAud ? "audio" : "";
      if (!kind) return;
      const k = normKey(fp);
      if (seen.has(k)) return;
      seen.add(k);
      items.push({
        key: k,
        path: fp,
        kind,
        label: String(rec.label || fp.split(/[\\/]/).pop() || "素材").trim(),
        fileName: fp.split(/[\\/]/).pop() || fp,
        sourceTag: String(rec.sourceTag || ""),
        onTimeline: !!rec.onTimeline,
        isSelectedTake: !!rec.isSelectedTake,
        extraTag: String(rec.extraTag || ""),
        orderSec: Number.isFinite(Number(rec.orderSec)) ? Number(rec.orderSec) : 99999,
      });
    };

    // 1. 时间轴在轨视频/音频片段（按时间顺序）
    const tlClips = (Array.isArray(tl.clips) ? tl.clips : [])
      .filter((c) => c && c.path && (c.kind === "video" || c.kind === "audio" || isVidPath(c.path) || isAudPath(c.path)))
      .slice()
      .sort((a, b) => (Number(a.timelineStartSec) || 0) - (Number(b.timelineStartSec) || 0));
    tlClips.forEach((c) => {
      pushItem({
        path: c.path,
        kind: (c.kind === "audio" || isAudPath(c.path)) ? "audio" : "video",
        label: c.label || c.path.split(/[\\/]/).pop(),
        sourceTag: "在轨",
        onTimeline: true,
        extraTag: c.upscaleFactor > 1 ? `超分${c.upscaleFactor}x` : "",
        orderSec: Number(c.timelineStartSec) || 0,
      });
    });

    // 2. 本章片段视频 Take 与对白音频
    (Array.isArray(chapter && chapter.shots) ? chapter.shots : []).forEach((sh) => {
      if (!sh) return;
      (Array.isArray(sh.takes) ? sh.takes : []).forEach((tk) => {
        if (!tk || !tk.path) return;
        const isV = tk.kind === "video" || isVidPath(tk.path);
        const isA = tk.kind === "audio" || isAudPath(tk.path);
        if (!isV && !isA) return;
        const sel = tk.id && tk.id === sh.selectedTakeId;
        const stageTag = String(tk.stage || "").toLowerCase().includes("upscaled")
          ? "高清"
          : String(tk.stage || "").toLowerCase().includes("interp")
            ? "补帧"
            : "";
        pushItem({
          path: tk.path,
          kind: isV ? "video" : "audio",
          label: `${sh.code || "片段"} · Take ${tk.suffix || "1#"}${sh.title ? " · " + sh.title : ""}`,
          sourceTag: sel ? "已采用" : "候选",
          isSelectedTake: sel,
          extraTag: stageTag,
        });
      });
      if (sh.dialogue && sh.dialogue.audioPath) {
        pushItem({
          path: sh.dialogue.audioPath,
          kind: "audio",
          label: `${sh.code || "片段"} · 对白配音`,
          sourceTag: "片段",
          isSelectedTake: true,
        });
      }
    });

    // 3. 作品素材库中的视频与音频
    const workAssets = C().collectAllWorkAssets(project, { includeGenerated: true })
      .filter((e) => e && (e.mediaDomain === "video" || e.mediaDomain === "audio"));
    workAssets.forEach((e) => {
      const a = e.asset;
      const fp = (a && (C().assetThumbPathOf(a) || a.mediaPath)) || "";
      if (!fp) return;
      pushItem({
        path: fp,
        kind: e.mediaDomain,
        label: (a && a.name) || fp.split(/[\\/]/).pop(),
        sourceTag: e.scope === "global" ? "全局" : e.scope === "generated" ? "产物" : `第${e.chapterIndex || 1}章`,
      });
    });

    if (!items.length) {
      notify("当前作品暂无可导出的视频或音频原素材", "warn");
      return;
    }

    const hasTimelineItems = items.some((x) => x.onTimeline);
    const selected = new Set();
    items.forEach((it) => {
      if (hasTimelineItems) {
        if (it.onTimeline) selected.add(it.key);
      } else if (it.kind === "audio" || it.isSelectedTake || it.sourceTag === "全局") {
        selected.add(it.key);
      }
    });
    if (!selected.size) items.forEach((it) => selected.add(it.key));

    let exportDir = String(nle.lastRawExportDir || "").trim();
    let splitByKind = false;
    let prefixOrder = true;
    let openAfter = true;
    let exporting = false;

    const body = el("div", "dr-col");
    body.style.gap = "10px";

    const dirRow = el("div", "dr-row-nw");
    dirRow.style.gap = "6px";
    const dirInp = document.createElement("input");
    dirInp.type = "text";
    dirInp.readOnly = true;
    dirInp.className = "dr-input sm dr-mono";
    dirInp.style.flex = "1";
    dirInp.placeholder = "请选择导出目标文件夹…";
    dirInp.value = exportDir;
    const pickDirB = el("button", "dr-btn sm cyan", "选择文件夹…");
    pickDirB.type = "button";
    const doPickDir = async () => {
      const pick = await api().directorPickDir({ title: "选择原素材导出文件夹" });
      if (!pick || pick.canceled || !pick.path) return "";
      exportDir = String(pick.path).trim();
      nle.lastRawExportDir = exportDir;
      dirInp.value = exportDir;
      return exportDir;
    };
    pickDirB.onclick = () => { void doPickDir(); };
    dirRow.append(el("span", "dr-mu", "目标目录"), dirInp, pickDirB);
    body.appendChild(dirRow);

    const optRow = el("div", "dr-row");
    optRow.style.cssText = "gap:12px;flex-wrap:wrap;";
    const mkChk = (lbl, init, onChange) => {
      const l = el("label", "dr-row-nw");
      l.style.cursor = "pointer";
      const c = document.createElement("input");
      c.type = "checkbox";
      c.checked = !!init;
      c.onchange = () => onChange(c.checked);
      l.append(c, el("span", "", lbl));
      return l;
    };
    optRow.append(
      mkChk("按 video/ 与 audio/ 分目录", splitByKind, (v) => { splitByKind = v; }),
      mkChk("保留序号与可读名称", prefixOrder, (v) => { prefixOrder = v; }),
      mkChk("导出后打开文件夹", openAfter, (v) => { openAfter = v; }),
    );
    body.appendChild(optRow);

    const toolBar = el("div", "dr-row dr-between");
    toolBar.style.cssText = "flex-wrap:wrap;gap:6px;";
    const qBtns = el("div", "dr-row-nw");
    qBtns.style.cssText = "gap:4px;flex-wrap:wrap;";
    const cntChip = el("span", "dr-chip ok dr-mono", "");
    const listHost = el("div", "dr-rawexp-list");
    const outMsg = el("div", "dr-mu dr-mono");
    outMsg.style.whiteSpace = "pre-wrap";

    let exportBtnRef = null;
    const updateCount = () => {
      let vCnt = 0;
      let aCnt = 0;
      items.forEach((it) => {
        if (!selected.has(it.key)) return;
        if (it.kind === "video") vCnt++;
        else aCnt++;
      });
      const total = vCnt + aCnt;
      cntChip.textContent = `已选 ${vCnt} 视频 · ${aCnt} 音频`;
      if (exportBtnRef) {
        exportBtnRef.disabled = exporting || total === 0;
        exportBtnRef.textContent = exporting ? "导出中…" : `导出选中 (${total} 个)`;
      }
    };

    const drawList = () => {
      listHost.innerHTML = "";
      [
        ["video", "🎬 视频原素材"],
        ["audio", "🎧 音频原素材"],
      ].forEach(([k, heading]) => {
        const groupItems = items.filter((x) => x.kind === k);
        if (!groupItems.length) return;
        const grp = el("div", "dr-rawexp-group");
        const grpHd = el("div", "dr-rawexp-group-hd");
        grpHd.append(el("span", "", `${heading} (${groupItems.length})`));
        grp.appendChild(grpHd);
        groupItems.forEach((it) => {
          const row = el("label", "dr-rawexp-row" + (selected.has(it.key) ? " on" : ""));
          const cb = document.createElement("input");
          cb.type = "checkbox";
          cb.checked = selected.has(it.key);
          cb.onchange = () => {
            if (cb.checked) selected.add(it.key);
            else selected.delete(it.key);
            row.classList.toggle("on", cb.checked);
            updateCount();
          };
          const meta = el("div", "dr-rawexp-meta");
          meta.append(
            el("span", "dr-rawexp-name", it.label),
            el("span", "dr-rawexp-sub dr-mono", it.fileName),
          );
          meta.title = it.path;
          const tags = el("div", "dr-rawexp-tags");
          if (it.sourceTag) {
            tags.appendChild(el("span", it.onTimeline ? "dr-chip run" : it.isSelectedTake ? "dr-chip ok" : "dr-chip", it.sourceTag));
          }
          if (it.extraTag) tags.appendChild(el("span", "dr-chip or", it.extraTag));
          row.append(cb, meta, tags);
          grp.appendChild(row);
        });
        listHost.appendChild(grp);
      });
      updateCount();
    };

    const mkQuick = (lbl, fn) => {
      const b = el("button", "dr-btn xs", lbl);
      b.type = "button";
      b.onclick = () => { fn(); drawList(); };
      return b;
    };
    if (hasTimelineItems) {
      qBtns.appendChild(mkQuick("仅在轨", () => {
        selected.clear();
        items.forEach((it) => { if (it.onTimeline) selected.add(it.key); });
      }));
    }
    qBtns.append(
      mkQuick("全选", () => { items.forEach((it) => selected.add(it.key)); }),
      mkQuick("仅视频", () => {
        selected.clear();
        items.forEach((it) => { if (it.kind === "video") selected.add(it.key); });
      }),
      mkQuick("仅音频", () => {
        selected.clear();
        items.forEach((it) => { if (it.kind === "audio") selected.add(it.key); });
      }),
      mkQuick("全不选", () => { selected.clear(); }),
    );
    toolBar.append(qBtns, cntChip);
    body.append(toolBar, listHost, outMsg);
    drawList();

    openModal("导出原素材（视频 / 音频）", body, [
      { label: "关闭", onClick: closeModal },
      {
        label: `导出选中 (${selected.size} 个)`,
        primary: true,
        className: "dr-rawexp-go-btn",
        onClick: async () => {
          if (exporting) return;
          const chosen = items.filter((it) => selected.has(it.key));
          if (!chosen.length) {
            notify("请至少勾选 1 个视频或音频文件", "warn");
            return;
          }
          if (!exportDir) {
            const picked = await doPickDir();
            if (!picked) return;
          }
          exporting = true;
          outMsg.textContent = `正在拷贝 ${chosen.length} 个文件至 ${exportDir}…`;
          updateCount();
          try {
            const r = await api().directorAgentOp({
              action: "export_raw_media",
              params: {
                workId: project.id,
                chapterId: chapter && chapter.id,
                options: {
                  exportDir,
                  splitByKind,
                  prefixOrder,
                  items: chosen.map((it) => ({ path: it.path, kind: it.kind, name: it.label })),
                },
              },
            });
            if (!r || !r.ok) {
              const errMsg = (r && r.error) || "导出原素材失败";
              outMsg.textContent = `导出失败：${errMsg}`;
              notify(errMsg, "err");
              return;
            }
            const skipCnt = Array.isArray(r.skipped) ? r.skipped.length : 0;
            const summary = `已导出 ${r.exportedCount} 个原素材（视频 ${r.videoCount} · 音频 ${r.audioCount}${skipCnt ? ` · 跳过 ${skipCnt}` : ""}）\n目录：${r.exportDir}`;
            outMsg.textContent = summary;
            notify(`已导出 ${r.exportedCount} 个原素材至指定文件夹`, skipCnt ? "warn" : "ok");
            if (openAfter && typeof api().shellOpenPath === "function") {
              Promise.resolve(api().shellOpenPath(r.exportDir)).catch(() => {});
            }
          } catch (err) {
            const errMsg = (err && err.message) || String(err);
            outMsg.textContent = `导出异常：${errMsg}`;
            notify(errMsg, "err");
          } finally {
            exporting = false;
            updateCount();
          }
        },
      },
    ], { wide: true, width: "680px" });
    exportBtnRef = document.querySelector(".dr-rawexp-go-btn");
    updateCount();
  }

  function openExportModal(ctx, kind) {
    const { project, chapter, notify, openModal, closeModal, saveProjectNow, reloadCurrentWork, rerender } = ctx;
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

      const impRow = el("div", "dr-row");
      impRow.style.cssText = "margin-top:8px;align-items:center;gap:8px;flex-wrap:wrap;";
      const impLbl = el("label", "dr-row");
      impLbl.style.cssText = "gap:6px;align-items:center;cursor:pointer;";
      const impChk = document.createElement("input");
      impChk.type = "checkbox";
      impChk.checked = false;
      impLbl.append(impChk, el("span", "", "渲染后同步导入回素材库（剪辑成片）"));
      const impScopeSel = el("select", "dr-select");
      impScopeSel.style.cssText = "width:auto;min-width:110px;";
      [["chapter", "本章节素材"], ["global", "全局素材"]].forEach(([v, lbl]) => {
        const o = el("option", "", lbl);
        o.value = v;
        impScopeSel.appendChild(o);
      });
      impScopeSel.style.display = "none";
      impChk.onchange = () => { impScopeSel.style.display = impChk.checked ? "" : "none"; };
      impRow.append(impLbl, impScopeSel);
      body.appendChild(impRow);

      const outMsg = el("div", "dr-mu dr-mono");
      outMsg.style.cssText = "margin-top:8px;white-space:pre-line;word-break:break-all;";
      body.appendChild(outMsg);

      const afterWrap = el("div", "dr-row");
      afterWrap.style.cssText = "margin-top:8px;display:none;";
      body.appendChild(afterWrap);

      let busy = false;
      openModal("导出成片 MP4", body, [
        { label: "关闭", onClick: closeModal },
        {
          label: "开始渲染 MP4",
          primary: true,
          onClick: async () => {
            if (busy) return;
            busy = true;
            afterWrap.style.display = "none";
            afterWrap.innerHTML = "";
            outMsg.textContent = impChk.checked ? "正在渲染并导入素材库，请稍候…" : "正在渲染中，请稍候…";
            try {
              if (typeof saveProjectNow === "function") await saveProjectNow();
              if (impChk.checked) {
                const r = await api().directorAgentOp({
                  action: "timeline_render_to_asset",
                  params: {
                    workId: project.id,
                    chapterId: chapter.id,
                    data: { scope: impScopeSel.value, videoRole: "edited_cut", activateInChapter: true },
                    options: { resolution: resSel.value },
                  },
                });
                if (!r || !r.ok) {
                  outMsg.textContent = "失败：" + ((r && r.error) || "未知错误");
                  notify((r && r.error) || "渲染失败", "err");
                  return;
                }
                if (typeof reloadCurrentWork === "function") await reloadCurrentWork();
                nle.binTab = "assets";
                nle.binAssetCat = "video";
                if (typeof rerender === "function") rerender();
                const hd = (r.asset && r.asset.handle) || "剪辑成片";
                outMsg.textContent = `完成：${r.renderPath || r.mediaPath}\n已导入素材：@${hd}`;
                notify(`成片渲染并已导入素材 @${hd}`, "ok");
                return;
              }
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
              const impBtn = el("button", "dr-btn sm cyan", "导入此成片回素材库");
              impBtn.type = "button";
              impBtn.onclick = () => {
                closeModal();
                openImportCutToAssetModal(ctx, { existingPath: r.path, durationSec: r.durationSec });
              };
              afterWrap.appendChild(impBtn);
              afterWrap.style.display = "flex";
            } finally {
              busy = false;
            }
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
      const jyInstall = { on: false };
      const jyL = el("label", "dr-row");
      const jyC = document.createElement("input"); jyC.type = "checkbox"; jyC.checked = false;
      jyC.onchange = () => { jyInstall.on = jyC.checked; };
      jyL.append(jyC, el("span", "", "同时写入本机剪映专业版草稿箱（新建草稿，不覆盖已有工程）"));
      body.appendChild(jyL);
      const skAuto = { on: true };
      const skL = el("label", "dr-row");
      const skC = document.createElement("input"); skC.type = "checkbox"; skC.checked = true;
      skC.onchange = () => { skAuto.on = skC.checked; };
      skL.append(skC, el("span", "", "无视频成片时自动带入漫画分镜预演轨"));
      body.appendChild(skL);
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
              params: {
                workId: project.id,
                chapterId: chapter.id,
                options: {
                  exportDir: pick.path,
                  formats: fmts,
                  copyStems: copyStems.on,
                  installToJianying: jyInstall.on,
                  includePrevizSketches: skAuto.on ? "auto" : false,
                  includeLyrics: true,
                },
              },
            });
            if (!r || !r.ok) { notify((r && r.error) || "导出失败", "err"); return; }
            let msg = `已导出 ${(r.written || []).length} 个工程文件至 ${r.exportDir}`;
            if (r.jianyingInstalledDir) {
              msg += `\n已新建剪映草稿：${r.jianyingInstalledName || r.jianyingInstalledDir}${r.jianyingRootRegistered ? "（重启剪映即可见；12.1 也可直接导入 timeline.fcpxml + subtitles.srt）" : ""}`;
            }
            outMsg.textContent = msg;
            notify("NLE 工程包导出完成", "ok");
          },
        },
      ]);
    }
  }

  function openAddMarkerModal(ctx, initialSec) {
    const { project, chapter, saveProject, rerender, notify, openModal, closeModal } = ctx;
    const tl = ensureTimeline(chapter, project);
    const bd = el("div", "dr-col");
    bd.style.gap = "8px";
    const kv = el("div", "dr-kv");
    kv.appendChild(el("span", "dr-mu", "时间 (s)"));
    const tInp = el("input", "dr-input sm dr-mono");
    tInp.type = "number"; tInp.step = "0.001"; tInp.min = "0";
    tInp.value = String(C().round3(Number.isFinite(Number(initialSec)) ? Math.max(0, Number(initialSec)) : nle.playheadSec));
    kv.appendChild(tInp);
    kv.appendChild(el("span", "dr-mu", "类型"));
    const kSel = el("select", "dr-select sm");
    (C().AUDIO_MARKER_KINDS || []).forEach((k) => {
      const o = el("option", "", k.label); o.value = k.id; kSel.appendChild(o);
    });
    kv.appendChild(kSel);
    kv.appendChild(el("span", "dr-mu", "名称"));
    const lInp = el("input", "dr-input sm");
    lInp.placeholder = "例如：四拍破壁重底鼓 / 钢琴瀑布";
    kv.appendChild(lInp);
    kv.appendChild(el("span", "dr-mu", "乐器/备注"));
    const iInp = el("input", "dr-input sm");
    iInp.placeholder = "可选，如 kick / piano / snare";
    kv.appendChild(iInp);
    bd.appendChild(kv);

    openModal("添加瞬态标针", bd, [
      { label: "取消", onClick: closeModal },
      {
        label: "添加标针",
        primary: true,
        onClick: () => {
          const t = C().round3(Math.max(0, Number(tInp.value) || 0));
          pushUndo(tl);
          if (!Array.isArray(tl.markers)) tl.markers = [];
          const newMrk = {
            id: C().uid("mrk"),
            timeSec: t,
            kind: kSel.value || "hit",
            label: lInp.value.trim() || (kSel.options[kSel.selectedIndex] && kSel.options[kSel.selectedIndex].text) || "标针",
            instrument: iInp.value.trim() || undefined,
          };
          tl.markers.push(newMrk);
          tl.markers = C().normalizeAudioMarkers(tl.markers);
          if (!nle.showMarkers) setShowMarkers(true);
          setSingleSelection("");
          nle.selectedGap = null;
          nle.selectedSubShotId = "";
          nle.selectedMarkerKey = markerKeyOf(Object.assign({}, newMrk, { source: "timeline" }));
          saveProject();
          closeModal();
          rerender();
          notify(`已在 ${t.toFixed(3)}s 添加标针`, "ok");
        },
      },
    ]);
  }

  function openAddInstrumentCueModal(ctx, clip, initStartSec, editCue) {
    const { project, chapter, saveProject, rerender, notify, openModal, closeModal } = ctx;
    if (!clip) return;
    const isEdit = !!(editCue && editCue.id);
    const iInfo = resolveClipInstrumentInfo(clip, project, chapter);
    const srcDur = Number(clip.sourceDurationSec) > 0 ? Number(clip.sourceDurationSec) : 0;
    const defStart = C().round3(Math.max(0, isEdit ? Number(editCue.srcStartSec !== undefined ? editCue.srcStartSec : editCue.startSec) || 0 : (Number(initStartSec) || 0)));
    const defEnd = C().round3(Math.max(defStart + 0.5, isEdit ? Number(editCue.srcEndSec !== undefined ? editCue.srcEndSec : editCue.endSec) || (defStart + 4) : (srcDur > 0 ? Math.min(srcDur, defStart + 4) : defStart + 4)));

    const bd = el("div", "dr-col");
    bd.style.gap = "8px";
    const kv = el("div", "dr-kv");

    kv.appendChild(el("span", "dr-mu", "乐器"));
    const instWrap = el("div", "dr-col"); instWrap.style.gap = "4px";
    const instInp = el("input", "dr-input sm");
    instInp.placeholder = "例如：钢琴 / 吉他 / 弦乐 / 合成器";
    instInp.value = isEdit ? (editCue.instrument || "") : "钢琴";
    const chips = el("div", "dr-row"); chips.style.cssText = "gap:3px;flex-wrap:wrap;";
    (C().INSTRUMENT_PRESET_COLORS || []).slice(0, 7).forEach((p) => {
      const cb = el("button", "dr-btn xs", p.key);
      cb.type = "button";
      cb.onclick = () => {
        instInp.value = p.key;
        if (colorInp) colorInp.value = p.color;
      };
      chips.appendChild(cb);
    });
    instWrap.append(instInp, chips);
    kv.appendChild(instWrap);

    kv.appendChild(el("span", "dr-mu", "片段名称"));
    const lblInp = el("input", "dr-input sm");
    lblInp.placeholder = "例如：钢琴华彩 / 吉他Solo / 弦乐铺底";
    lblInp.value = isEdit ? (editCue.label || "") : "";
    kv.appendChild(lblInp);

    kv.appendChild(el("span", "dr-mu", "起止(原音频s)"));
    const tmRow = el("div", "dr-row"); tmRow.style.gap = "6px";
    const sInp = el("input", "dr-input sm dr-mono"); sInp.type = "number"; sInp.step = "0.01"; sInp.min = "0"; sInp.style.width = "88px"; sInp.value = String(defStart);
    const eInp = el("input", "dr-input sm dr-mono"); eInp.type = "number"; eInp.step = "0.01"; eInp.min = "0"; eInp.style.width = "88px"; eInp.value = String(defEnd);
    tmRow.append(sInp, el("span", "dr-mu", "–"), eInp, el("span", "dr-mu", "s"));
    kv.appendChild(tmRow);

    kv.appendChild(el("span", "dr-mu", "详细说明"));
    const dTa = makeAutoTa("dr-textarea sm dr-auto-ta", {
      rows: 3,
      value: isEdit ? (editCue.detail || "") : "",
      placeholder: "供悬停查看与 AI 理解（如情绪、演奏技法、节奏特点）…",
    });
    kv.appendChild(dTa);

    kv.appendChild(el("span", "dr-mu", "颜色"));
    const colorInp = document.createElement("input");
    colorInp.type = "color";
    colorInp.value = (isEdit && editCue.color) || (C().defaultInstrumentColor ? C().defaultInstrumentColor(instInp.value) : "#f5b82e");
    kv.appendChild(colorInp);

    bd.appendChild(kv);

    openModal(isEdit ? "编辑乐器片段" : "添加乐器片段", bd, [
      { label: "取消", onClick: closeModal },
      {
        label: isEdit ? "保存修改" : "添加片段",
        primary: true,
        onClick: () => {
          const st = Math.max(0, Number(sInp.value) || 0);
          const ed = Math.max(st + 0.05, Number(eInp.value) || (st + 1));
          const inst = instInp.value.trim();
          const lbl = lblInp.value.trim() || (inst ? `${inst}片段` : "乐器片段");
          const item = {
            id: isEdit ? editCue.id : C().uid("inst"),
            startSec: C().round3(st),
            endSec: C().round3(ed),
            instrument: inst,
            label: lbl,
            detail: dTa.value.trim(),
            color: colorInp.value || "#f5b82e",
          };
          const next = iInfo.cues.slice();
          if (isEdit) {
            const idx = next.findIndex((x) => x && x.id === editCue.id);
            if (idx >= 0) next[idx] = item;
            else next.push(item);
          } else {
            next.push(item);
          }
          const norm = C().normalizeInstrumentCues(next, srcDur || undefined);
          const r = runOp({ type: "update_clip", clipId: clip.id, instrumentCues: norm }, { skipRender: true });
          if (r && r.ok) {
            const trObj = (r.timeline.tracks || []).find((t) => t && t.id === clip.trackId);
            if (trObj) trObj.showInstruments = true;
            if (iInfo.asset) {
              if (!iInfo.asset.audioProfile || typeof iInfo.asset.audioProfile !== "object") {
                iInfo.asset.audioProfile = C().createDefaultAudioProfile({ role: "bgm" });
              }
              iInfo.asset.audioProfile.instrumentCues = C().clone(norm);
            }
            saveProject();
            closeModal();
            rerender();
            notify(isEdit ? `已更新乐器片段「${lbl}」` : `已添加乐器片段「${lbl}」`, "ok");
          }
        },
      },
    ]);
  }

  function openSplitToShotsModal(ctx) {
    const { project, chapter, saveProject, rerender, notify, openModal, closeModal } = ctx;
    const tl = ensureTimeline(chapter, project);
    const struct = C().collectTimelineAudioStructure(tl, chapter, project);
    if (!struct.sections.length && !struct.markers.length) {
      notify("暂无可用于拆镜的段落区段或标针", "warn");
      return;
    }
    let srcMode = struct.sections.length ? "sections" : "markers";
    const bd = el("div", "dr-col");
    bd.style.gap = "8px";

    const kv = el("div", "dr-kv");
    kv.appendChild(el("span", "dr-mu", "拆分来源"));
    const srcSel = el("select", "dr-select sm");
    [["sections", `段落区段 (${struct.sections.length})`], ["markers", `标针切分 (${struct.markers.length})`]].forEach(([v, l]) => {
      const o = el("option", "", l); o.value = v; if (v === srcMode) o.selected = true; srcSel.appendChild(o);
    });
    kv.appendChild(srcSel);

    kv.appendChild(el("span", "dr-mu", "分镜编号前缀"));
    const pfxInp = el("input", "dr-input sm dr-mono");
    pfxInp.value = "OP_";
    kv.appendChild(pfxInp);

    const optRow = el("div", "dr-row");
    optRow.style.gap = "12px";
    const syncLbl = el("label", "dr-row-nw");
    const syncChk = document.createElement("input"); syncChk.type = "checkbox"; syncChk.checked = true;
    syncLbl.append(syncChk, el("span", "dr-mu", "同步到时间轴精确对位"));
    const audLbl = el("label", "dr-row-nw");
    const audChk = document.createElement("input"); audChk.type = "checkbox"; audChk.checked = false;
    audLbl.append(audChk, el("span", "dr-mu", "勾选对轨音频参考"));
    optRow.append(syncLbl, audLbl);
    bd.append(kv, optRow);

    const listWrap = el("div", "dr-col");
    listWrap.style.cssText = "max-height:240px;overflow-y:auto;gap:4px;padding:6px;border:1px solid var(--bd1);border-radius:6px;background:var(--bg1);";
    let currentRows = [];

    const rebuildList = () => {
      listWrap.innerHTML = "";
      currentRows = [];
      let rawIvs = [];
      if (srcMode === "sections") {
        rawIvs = struct.sections.map((s) => ({ startSec: s.startSec, endSec: s.endSec, label: s.label, checked: true }));
      } else {
        const pts = struct.markers.slice().sort((a, b) => a.timeSec - b.timeSec);
        const maxEnd = Math.max(C().timelineDurationSec(tl), pts.length ? pts[pts.length - 1].timeSec + 2 : 0);
        const bounds = [0].concat(pts.map((m) => m.timeSec));
        if (maxEnd > bounds[bounds.length - 1] + 0.5) bounds.push(maxEnd);
        for (let i = 0; i + 1 < bounds.length; i++) {
          if (bounds[i + 1] - bounds[i] < 0.5) continue;
          const mrk = pts.find((m) => Math.abs(m.timeSec - bounds[i]) < 0.02);
          rawIvs.push({ startSec: bounds[i], endSec: bounds[i + 1], label: mrk ? mrk.label : `段 ${i + 1}`, checked: true });
        }
      }
      rawIvs.forEach((iv) => {
        const row = el("label", "dr-row dr-between");
        row.style.cssText = "padding:4px 6px;border-radius:4px;background:var(--bg2);cursor:pointer;";
        const lt = el("div", "dr-row-nw");
        lt.style.gap = "6px";
        const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = true;
        cb.onchange = () => { iv.checked = cb.checked; };
        lt.append(cb, el("span", "", iv.label));
        row.append(lt, el("span", "dr-mu dr-mono", `${iv.startSec.toFixed(2)}s–${iv.endSec.toFixed(2)}s (${(iv.endSec - iv.startSec).toFixed(2)}s)`));
        listWrap.appendChild(row);
        currentRows.push(iv);
      });
    };
    srcSel.onchange = () => { srcMode = srcSel.value; rebuildList(); };
    rebuildList();
    bd.appendChild(listWrap);

    openModal("从音频结构拆分生成分镜卡", bd, [
      { label: "取消", onClick: closeModal },
      {
        label: "确认生成分镜卡",
        primary: true,
        onClick: () => {
          const picked = currentRows.filter((x) => x.checked);
          if (!picked.length) { notify("请至少勾选一个区间", "warn"); return; }
          const startIdx = Array.isArray(chapter.shots) ? chapter.shots.length + 1 : 1;
          const built = C().buildShotsFromAudioIntervals({
            intervals: picked,
            chapter,
            work: project,
            timeline: tl,
            prefix: pfxInp.value.trim() || "OP_",
            startIndex: startIdx,
            useAlignedAudioRef: audChk.checked,
          });
          if (!Array.isArray(chapter.shots)) chapter.shots = [];
          built.forEach((b) => chapter.shots.push(b.shot));
          if (syncChk.checked) {
            const v1 = (tl.tracks || []).find((t) => t && t.kind === "video");
            if (v1) {
              built.forEach((b) => {
                tl.clips.push({
                  id: C().uid("clp"),
                  trackId: v1.id,
                  kind: "video",
                  label: `${b.shot.code} ${b.shot.title}`.trim(),
                  fromShotId: b.shot.id,
                  path: "",
                  timelineStartSec: b.startSec,
                  durationSec: C().round3(Math.max(0.2, b.endSec - b.startSec)),
                  sourceInSec: 0,
                  sourceOutSec: C().round3(Math.max(0.2, b.endSec - b.startSec)),
                  speed: 1,
                  volume: 1,
                  muted: false,
                });
              });
            }
          }
          saveProject();
          closeModal();
          rerender();
          notify(`已生成 ${built.length} 个分镜卡${syncChk.checked ? "并精确对位到时间轴" : ""}`, "ok");
        },
      },
    ], { wide: true });
  }

  function openBatchTrackSettingsModal(ctx, initialKind) {
    const { project, chapter, saveProject, rerender, notify, openModal, closeModal } = ctx;
    let tl = ensureTimeline(chapter, project);
    let curKind = initialKind === "audio" || initialKind === "video" || initialKind === "text" ? initialKind : "text";
    const selectedIds = new Set();

    const bd = el("div", "dr-col");
    bd.style.gap = "10px";
    const kindTabs = el("div", "dr-seg");
    const tracksBox = el("div", "dr-col");
    tracksBox.style.cssText = "max-height:150px;overflow-y:auto;gap:4px;padding:6px;border:1px solid var(--bd1);border-radius:6px;background:var(--bg1);";
    const paramsBox = el("div", "dr-kv");
    paramsBox.style.gridTemplateColumns = "116px minmax(0,1fr)";

    const ctrlState = {
      muted: "keep",
      visible: "keep",
      locked: "keep",
      showLyrics: "keep",
      clipShowInPreview: "keep",
      applyVol: false,
      volume: 1.0,
      heightMode: "keep",
      heightPx: 56,
    };

    const makeTriSelect = (key, labels) => {
      const sel = el("select", "dr-select sm");
      [["keep", labels[0] || "不修改"], ["true", labels[1]], ["false", labels[2]]].forEach(([v, l]) => {
        const o = el("option", "", l);
        o.value = v;
        if (ctrlState[key] === v) o.selected = true;
        sel.appendChild(o);
      });
      sel.onchange = () => { ctrlState[key] = sel.value; };
      return sel;
    };

    const renderBody = () => {
      kindTabs.innerHTML = "";
      [["text", "注释轨"], ["video", "视频轨"], ["audio", "音频轨"]].forEach(([k, lbl]) => {
        const cnt = tl.tracks.filter((t) => t && t.kind === k).length;
        const b = el("button", curKind === k ? "on" : "", `${lbl} (${cnt})`);
        b.type = "button";
        b.onclick = () => {
          curKind = k;
          selectedIds.clear();
          tl.tracks.filter((t) => t && t.kind === curKind).forEach((t) => selectedIds.add(t.id));
          renderBody();
        };
        kindTabs.appendChild(b);
      });

      const list = tl.tracks.filter((t) => t && t.kind === curKind);
      if (!selectedIds.size) list.forEach((t) => selectedIds.add(t.id));
      tracksBox.innerHTML = "";
      const selTool = el("div", "dr-row dr-between");
      selTool.style.marginBottom = "2px";
      const allBtn = el("button", "dr-btn xs", "全选");
      allBtn.type = "button";
      allBtn.onclick = () => { list.forEach((t) => selectedIds.add(t.id)); renderBody(); };
      const invBtn = el("button", "dr-btn xs", "反选");
      invBtn.type = "button";
      invBtn.onclick = () => {
        list.forEach((t) => { if (selectedIds.has(t.id)) selectedIds.delete(t.id); else selectedIds.add(t.id); });
        renderBody();
      };
      const addSameB = el("button", "dr-btn xs pri", `+ 新建${curKind === "audio" ? "音频" : curKind === "text" ? "注释" : "视频"}轨`);
      addSameB.type = "button";
      addSameB.onclick = () => {
        const r = applyLocalOp({ type: "add_track", kind: curKind, position: curKind === "video" ? "top" : "bottom" });
        if (r && r.ok && r.track) {
          if (r.timeline) tl = r.timeline;
          selectedIds.add(r.track.id);
          saveProject();
          rerender();
          renderBody();
        }
      };
      const toolLt = el("div", "dr-row-nw"); toolLt.style.gap = "4px"; toolLt.append(allBtn, invBtn);
      selTool.append(toolLt, addSameB);
      tracksBox.appendChild(selTool);

      list.forEach((tr) => {
        const row = el("label", "dr-row dr-between");
        row.style.cssText = "padding:3px 6px;border-radius:4px;background:var(--bg2);cursor:pointer;";
        const lt = el("div", "dr-row-nw"); lt.style.gap = "6px";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = selectedIds.has(tr.id);
        cb.onchange = () => { if (cb.checked) selectedIds.add(tr.id); else selectedIds.delete(tr.id); };
        lt.append(cb, el("span", "", tr.name));
        const stTxt = `${tr.muted ? (curKind === "text" ? "隐" : "静音") : "显"} · ${tr.locked ? "锁" : "开"}`;
        row.append(lt, el("span", "dr-mu", stTxt));
        tracksBox.appendChild(row);
      });

      paramsBox.innerHTML = "";
      if (curKind === "text") {
        paramsBox.appendChild(el("span", "dr-mu", "轨道显隐"));
        paramsBox.appendChild(makeTriSelect("muted", ["不修改", "全部隐藏", "全部显示"]));
        paramsBox.appendChild(el("span", "dr-mu", "画面叠加显示"));
        paramsBox.appendChild(makeTriSelect("clipShowInPreview", ["不修改", "全部在预览显示", "全部仅时间轴注释"]));
        paramsBox.appendChild(el("span", "dr-mu", "轨道锁定"));
        paramsBox.appendChild(makeTriSelect("locked", ["不修改", "全部锁定", "全部解锁"]));
      } else if (curKind === "video") {
        paramsBox.appendChild(el("span", "dr-mu", "画面显隐"));
        paramsBox.appendChild(makeTriSelect("visible", ["不修改", "全部显示画面", "全部隐藏画面"]));
        paramsBox.appendChild(el("span", "dr-mu", "原声静音"));
        paramsBox.appendChild(makeTriSelect("muted", ["不修改", "全部静音", "全部取消静音"]));
        paramsBox.appendChild(el("span", "dr-mu", "轨道锁定"));
        paramsBox.appendChild(makeTriSelect("locked", ["不修改", "全部锁定", "全部解锁"]));
        paramsBox.appendChild(el("span", "dr-mu", "轨道高度"));
        const hWrap = el("div", "dr-row-nw"); hWrap.style.gap = "6px";
        const hSel = el("select", "dr-select sm");
        [["keep", "不修改"], ["default", "恢复默认"], ["custom", "自定义 px"]].forEach(([v, l]) => {
          const o = el("option", "", l); o.value = v; if (ctrlState.heightMode === v) o.selected = true; hSel.appendChild(o);
        });
        const hInp = el("input", "dr-input sm dr-mono");
        hInp.type = "number"; hInp.min = "36"; hInp.max = "200"; hInp.style.width = "64px";
        hInp.value = String(ctrlState.heightPx);
        hInp.disabled = ctrlState.heightMode !== "custom";
        hSel.onchange = () => { ctrlState.heightMode = hSel.value; hInp.disabled = ctrlState.heightMode !== "custom"; };
        hInp.onchange = () => { ctrlState.heightPx = Math.max(36, Math.min(200, Number(hInp.value) || 52)); };
        hWrap.append(hSel, hInp);
        paramsBox.appendChild(hWrap);
      } else {
        paramsBox.appendChild(el("span", "dr-mu", "轨道静音"));
        paramsBox.appendChild(makeTriSelect("muted", ["不修改", "全部静音", "全部取消静音"]));
        paramsBox.appendChild(el("span", "dr-mu", "统一音量"));
        const vWrap = el("div", "dr-row-nw"); vWrap.style.gap = "6px";
        const vCb = document.createElement("input"); vCb.type = "checkbox"; vCb.checked = !!ctrlState.applyVol;
        const vRng = document.createElement("input"); vRng.type = "range"; vRng.min = "0"; vRng.max = "2"; vRng.step = "0.02";
        vRng.value = String(ctrlState.volume); vRng.disabled = !ctrlState.applyVol; vRng.style.flex = "1";
        const vLbl = el("span", "dr-mu dr-mono", `${Math.round(ctrlState.volume * 100)}%`);
        vCb.onchange = () => { ctrlState.applyVol = vCb.checked; vRng.disabled = !ctrlState.applyVol; };
        vRng.oninput = () => { ctrlState.volume = Number(vRng.value); vLbl.textContent = `${Math.round(ctrlState.volume * 100)}%`; };
        vWrap.append(vCb, vRng, vLbl);
        paramsBox.appendChild(vWrap);
        paramsBox.appendChild(el("span", "dr-mu", "对轨歌词条"));
        paramsBox.appendChild(makeTriSelect("showLyrics", ["不修改", "全部显示", "全部隐藏"]));
        paramsBox.appendChild(el("span", "dr-mu", "轨道锁定"));
        paramsBox.appendChild(makeTriSelect("locked", ["不修改", "全部锁定", "全部解锁"]));
        paramsBox.appendChild(el("span", "dr-mu", "轨道高度"));
        const hWrap = el("div", "dr-row-nw"); hWrap.style.gap = "6px";
        const hSel = el("select", "dr-select sm");
        [["keep", "不修改"], ["default", "恢复默认"], ["custom", "自定义 px"]].forEach(([v, l]) => {
          const o = el("option", "", l); o.value = v; if (ctrlState.heightMode === v) o.selected = true; hSel.appendChild(o);
        });
        const hInp = el("input", "dr-input sm dr-mono");
        hInp.type = "number"; hInp.min = "40"; hInp.max = "200"; hInp.style.width = "64px";
        hInp.value = String(ctrlState.heightPx);
        hInp.disabled = ctrlState.heightMode !== "custom";
        hSel.onchange = () => { ctrlState.heightMode = hSel.value; hInp.disabled = ctrlState.heightMode !== "custom"; };
        hInp.onchange = () => { ctrlState.heightPx = Math.max(40, Math.min(200, Number(hInp.value) || 56)); };
        hWrap.append(hSel, hInp);
        paramsBox.appendChild(hWrap);
      }
    };

    tl.tracks.filter((t) => t && t.kind === curKind).forEach((t) => selectedIds.add(t.id));
    renderBody();
    bd.append(kindTabs, tracksBox, paramsBox);

    openModal("批量设置同类轨道参数", bd, [
      { label: "取消", onClick: closeModal },
      {
        label: "应用批量修改",
        primary: true,
        onClick: () => {
          const ids = Array.from(selectedIds);
          if (!ids.length) { notify("请至少勾选一条轨道", "warn"); return; }
          const patch = {};
          if (ctrlState.muted !== "keep") patch.muted = ctrlState.muted === "true";
          if (ctrlState.visible !== "keep" && curKind === "video") patch.visible = ctrlState.visible === "true";
          if (ctrlState.locked !== "keep") patch.locked = ctrlState.locked === "true";
          if (curKind === "text" && ctrlState.clipShowInPreview !== "keep") patch.clipShowInPreview = ctrlState.clipShowInPreview === "true";
          if (curKind === "audio" && ctrlState.showLyrics !== "keep") patch.showLyrics = ctrlState.showLyrics === "true";
          if (curKind === "audio" && ctrlState.applyVol) patch.volume = ctrlState.volume;
          if (curKind !== "text" && ctrlState.heightMode !== "keep") {
            patch.height = ctrlState.heightMode === "default" ? null : ctrlState.heightPx;
          }
          if (!Object.keys(patch).length) { notify("请至少选择一项要修改的参数", "warn"); return; }
          const r = runOp({ type: "batch_update_tracks", kind: curKind, trackIds: ids, patch });
          closeModal();
          if (r && r.ok) {
            notify(`已批量更新 ${r.updatedCount} 条轨道${r.updatedClipCount ? `及 ${r.updatedClipCount} 个片段` : ""}`, "ok");
          }
        },
      },
    ]);
  }

  window.MTDirectorNLE = {
    renderNleView,
    stopPlayback,
    zoomToFitAll,
    loadAudioWaveData,
    computeWaveEnvelope,
    sampleWaveAtTime,
    describeSpectralMoment,
    paintThreeBandColumns,
    openSplitToShotsModal,
    openBatchTrackSettingsModal,
    isDragging: () => !!nle.draggingBinItem,
    isFullscreen: () => !!nle.fullscreen,
    exitFullscreen: () => setNleFullscreen(false),
  };
})();
