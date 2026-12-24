"use strict";
/* ============================================================================
 * renderer/app-director-nle.js — 主流级轻量多轨磁吸剪辑台
 * ----------------------------------------------------------------------------
 * 核心能力：
 *   · 上下 / 左右可拖拽 Split 调整面板高度与宽度（持久化至 localStorage）
 *   · 全片总览缩放（低至 0.15 px/s）+ 对数缩放滑块 + 全片适应 (Shift+Z)
 *   · 自适应时间标尺（0.5s ~ 600s，≥60s 自动 MM:SS）+ Shift+滚轮横移 + Ctrl+滚轮指针锚定缩放
 *   · 可视化缩略图网格素材箱（分镜 / 素材 / 音频）+ 搜索 + 本地导入 + 拖拽直入时间轴
 *   · 拖拽落点磁吸幽灵预览 (.dr-nle-drop-ghost) + 贯通全轨对齐线
 *   · 片段缩略图 / 音频波形纹 / 平移 / 跨轨 / 左右裁切 / 分割 (S) / 剃刀 (B) / 波纹删
 *   · requestAnimationFrame 主时钟同步预览 + 撤销重做与导演台统一栈互通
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
  const DEFAULT_INSP_W = 264;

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
    rafId: 0,
    lastTs: 0,
    selectedClipId: "",
    binTab: "shots", // shots | assets | audio
    binQuery: "",
    aspectOverride: "",
    undoStack: [],
    redoStack: [],
    snapGuideSec: null,
    razorHoverSec: null,
    activeVideoPath: "",
    audioEls: new Map(),
    keyBound: false,
    ctxRef: null,
    dragState: null,
    draggingBinItem: null,
    topRatio: readStoredNum(LS_TOP_RATIO, DEFAULT_TOP_RATIO, 0.2, 0.78),
    binWidth: readStoredNum(LS_BIN_W, DEFAULT_BIN_W, 220, 500),
    inspWidth: readStoredNum(LS_INSP_W, DEFAULT_INSP_W, 210, 420),
    lastViewportW: 920,
    scrollLeft: 0,
    scrollTop: 0,
    pendingScrollLeft: null,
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
    if (r.clip) nle.selectedClipId = r.clip.id;
    else if (r.left) nle.selectedClipId = r.left.id;
    ctx.saveProject();
    if (!opts || !opts.skipRender) ctx.rerender();
    return true;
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
  }

  function syncMonitorAt(sec, opts) {
    const ctx = nle.ctxRef;
    if (!ctx || !ctx.chapter) return;
    const tl = ensureTimeline(ctx.chapter, ctx.project);
    const trackById = new Map(tl.tracks.map((t) => [t.id, t]));
    const isActive = (c) => {
      const tr = trackById.get(c.trackId);
      if (!tr || tr.visible === false || c.muted) return false;
      const st = Number(c.timelineStartSec) || 0;
      const ed = st + Math.max(0.05, Number(c.durationSec) || 0);
      return sec >= st && sec < ed;
    };

    const vClip = tl.clips.find((c) => c && c.trackId === "v1" && isActive(c)) || tl.clips.find((c) => c && c.trackId === "v2" && isActive(c));
    const vidEl = document.getElementById("drNleVideo");
    const imgEl = document.getElementById("drNleImg");
    const emptyEl = document.getElementById("drNleEmpty");
    const subEl = document.getElementById("drNleSub");
    const tcEl = document.getElementById("drNleTc");
    const phEl = document.getElementById("drNlePlayhead");

    if (tcEl) {
      const total = Math.max(0, C().timelineDurationSec(tl));
      tcEl.textContent = `${C().fmtTc(sec, tl.fps || 24)} / ${C().fmtTc(total, tl.fps || 24)}`;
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
          const speed = Math.max(0.25, Math.min(4, Number(vClip.speed) || 1));
          const targetT = Math.max(0, (Number(vClip.sourceInSec) || 0) + (sec - (Number(vClip.timelineStartSec) || 0)) * speed);
          if (vidEl.dataset.src !== url) {
            vidEl.src = url;
            vidEl.dataset.src = url;
            vidEl.currentTime = targetT;
          } else if (Math.abs((vidEl.currentTime || 0) - targetT) > (nle.playing ? 0.25 : 0.06)) {
            try { vidEl.currentTime = targetT; } catch (_) {}
          }
          vidEl.playbackRate = speed;
          vidEl.muted = !!trackById.get(vClip.trackId)?.muted || !!vClip.muted;
          vidEl.volume = Math.max(0, Math.min(1, (Number(vClip.volume) || 1) * (Number(trackById.get(vClip.trackId)?.volume) || 1)));
          if (nle.playing && vidEl.paused) vidEl.play().catch(() => {});
          if (!nle.playing && !vidEl.paused) vidEl.pause();
        }
      }
    } else {
      if (vidEl) { vidEl.style.display = "none"; try { vidEl.pause(); } catch (_) {} }
      if (imgEl) imgEl.style.display = "none";
      if (emptyEl) emptyEl.style.display = "flex";
    }

    const tClip = tl.clips.find((c) => c && (c.kind === "text" || c.trackId === "t1") && isActive(c));
    if (subEl) subEl.textContent = tClip ? String(tClip.text || tClip.label || "") : "";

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
        const speed = Math.max(0.25, Math.min(4, Number(c.speed) || 1));
        const targetT = Math.max(0, (Number(c.sourceInSec) || 0) + (sec - st) * speed);
        aEl.playbackRate = speed;
        aEl.volume = Math.max(0, Math.min(1, (Number(c.volume) || 1) * (Number(tr.volume) || 1)));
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
        ctx.rerender();
        return;
      }
      syncMonitorAt(nle.playheadSec, { autoFollow: true });
      nle.rafId = requestAnimationFrame(tick);
    };
    syncMonitorAt(nle.playheadSec);
    nle.rafId = requestAnimationFrame(tick);
    ctx.rerender();
  }

  function togglePlayback() {
    if (nle.playing) {
      stopPlayback();
      nle.ctxRef && nle.ctxRef.rerender();
    } else {
      startPlayback();
    }
  }

  function zoomToFitAll() {
    const ctx = nle.ctxRef;
    if (!ctx || !ctx.chapter) return;
    const tl = ensureTimeline(ctx.chapter, ctx.project);
    const lw = document.querySelector(".dr-nle-lanes");
    const vw = (lw && lw.clientWidth) || nle.lastViewportW || 920;
    const { fitPx } = computeZoomBounds(tl, vw);
    nle.pxPerSec = fitPx;
    nle.pendingScrollLeft = 0;
    ctx.rerender();
  }

  function zoomAnchored(nextPx, anchorClientX) {
    const ctx = nle.ctxRef;
    if (!ctx || !ctx.chapter) return;
    const tl = ensureTimeline(ctx.chapter, ctx.project);
    const lw = document.querySelector(".dr-nle-lanes");
    const vw = (lw && lw.clientWidth) || nle.lastViewportW || 920;
    const { minPx, maxPx } = computeZoomBounds(tl, vw);
    const clamped = Math.max(minPx, Math.min(maxPx, Number(nextPx) || nle.pxPerSec));
    if (lw) {
      const rect = lw.getBoundingClientRect();
      const offsetX = Number.isFinite(anchorClientX)
        ? Math.max(0, Math.min(rect.width, anchorClientX - rect.left))
        : (nle.playheadSec * nle.pxPerSec >= lw.scrollLeft && nle.playheadSec * nle.pxPerSec <= lw.scrollLeft + rect.width
          ? nle.playheadSec * nle.pxPerSec - lw.scrollLeft
          : rect.width * 0.5);
      const anchorSec = (lw.scrollLeft + offsetX) / Math.max(0.05, nle.pxPerSec);
      nle.pendingScrollLeft = Math.max(0, anchorSec * clamped - offsetX);
    }
    nle.pxPerSec = clamped;
    ctx.rerender();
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
      speed: Number(src.speed) || 1,
      volume: src.volume ?? 1,
    });
  }

  function deleteSelected(ripple) {
    if (!nle.selectedClipId) return;
    const id = nle.selectedClipId;
    nle.selectedClipId = "";
    runOp({ type: ripple ? "ripple_delete" : "delete_clip", clipId: id });
  }

  function resolveTargetTrack(tl, hoveredTrackId, payloadKind) {
    const compat = (tr) => {
      if (!tr || tr.locked) return false;
      if (payloadKind === "audio") return tr.kind === "audio";
      if (payloadKind === "text") return tr.kind === "text";
      return tr.kind === "video";
    };
    const hovered = tl.tracks.find((t) => t.id === hoveredTrackId);
    if (compat(hovered)) return hovered;
    if (payloadKind === "audio") {
      return tl.tracks.find((t) => t.id === "a2" && compat(t))
        || tl.tracks.find((t) => t.id === "a3" && compat(t))
        || tl.tracks.find(compat)
        || null;
    }
    if (payloadKind === "text") {
      return tl.tracks.find(compat) || null;
    }
    return tl.tracks.find((t) => t.id === "v1" && compat(t))
      || tl.tracks.find((t) => t.id === "v2" && compat(t))
      || tl.tracks.find(compat)
      || null;
  }

  function bindKeys() {
    if (nle.keyBound) return;
    nle.keyBound = true;
    document.addEventListener("keydown", (e) => {
      const ctx = nle.ctxRef;
      if (!ctx || !ctx.isActive()) return;
      const tag = (document.activeElement && document.activeElement.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (document.activeElement && document.activeElement.isContentEditable)) return;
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
        if (nle.playing) { stopPlayback(); ctx.rerender(); }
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
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
        if (nle.selectedClipId) { e.preventDefault(); duplicateSelected(); }
      } else if (e.key === "v" || e.key === "V") { nle.tool = "select"; ctx.rerender(); }
      else if (e.key === "b" || e.key === "B") { nle.tool = "razor"; ctx.rerender(); }
      else if (e.key === "s" || e.key === "S") { e.preventDefault(); splitAtPlayhead(); }
      else if (e.key === "n" || e.key === "N") { nle.snap = !nle.snap; ctx.rerender(); }
      else if (e.key === "Delete" || e.key === "Backspace") {
        if (nle.selectedClipId) { e.preventDefault(); deleteSelected(e.shiftKey); }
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

  function buildMediaTile({ item, badge, durationSec, isAudio, mediaPath, onQuickAdd, onDoubleAdd, ctx }) {
    const tile = el("div", "dr-nle-tile");
    tile.draggable = true;
    tile.title = `${item.label}${mediaPath ? "\n拖入下方时间轴任意轨道 · 双击快速入轨" : "\n占位镜头（可先生成或拖入时间轴）"}`;

    const thumb = el("div", "dr-nle-tile-thumb" + (isAudio ? " is-audio" : ""));
    if (isAudio) {
      thumb.appendChild(el("div", "dr-nle-tile-wave", "♪"));
    } else if (mediaPath && (isImgPath(mediaPath) || isVidPath(mediaPath))) {
      thumb.appendChild(makeThumbImg(mediaPath, { edge: 260, container: thumb, fallbackText: item.placeholder || "无预览" }));
    } else {
      thumb.appendChild(el("span", "dr-mu", item.placeholder || "待生成"));
    }

    if (badge) thumb.appendChild(el("span", "dr-nle-tile-badge", badge));
    if (durationSec > 0) thumb.appendChild(el("span", "dr-nle-tile-dur", fmtDurShort(durationSec)));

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
      nle.draggingBinItem = {
        kind: item.kind,
        path: mediaPath || "",
        label: item.label || "片段",
        durationSec: Math.max(0.5, Number(durationSec) || 3),
        fromShotId: item.fromShotId || "",
        defaultTrackId: item.defaultTrackId || (isAudio ? "a2" : "v1"),
      };
      tile.classList.add("is-dragging");
      if (e.dataTransfer) {
        try {
          e.dataTransfer.effectAllowed = "copy";
          e.dataTransfer.setData("application/x-mtnode-dr-clip", JSON.stringify(nle.draggingBinItem));
          e.dataTransfer.setData("text/plain", item.label || "clip");
        } catch (_) {}
      }
    });
    tile.addEventListener("dragend", () => {
      tile.classList.remove("is-dragging");
      nle.draggingBinItem = null;
      document.querySelectorAll(".dr-nle-drop-ghost").forEach((g) => { g.style.display = "none"; });
      document.querySelectorAll(".dr-nle-snap-guide").forEach((g) => { g.style.display = "none"; });
      document.querySelectorAll(".dr-nle-lane.drag-over").forEach((l) => l.classList.remove("drag-over"));
    });

    if (!mediaPath && ctx && item.isShot && !item.placeholder) {
      thumb.title = "尚未生成成片，仍可作为占位镜头拖入时间轴";
    }
    return tile;
  }

  function renderNleView(host, ctx) {
    nle.ctxRef = ctx;
    bindKeys();
    const { project, chapter, saveProject, rerender, notify } = ctx;
    if (!chapter) {
      host.appendChild(el("div", "dr-mu", "暂无章节"));
      return;
    }
    const tl = ensureTimeline(chapter, project);
    const totalSec = Math.max(10, C().timelineDurationSec(tl) + 4);
    const bounds = computeZoomBounds(tl, nle.lastViewportW);
    nle.pxPerSec = Math.max(bounds.minPx, Math.min(bounds.maxPx, nle.pxPerSec));
    const px = nle.pxPerSec;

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
      if (!Array.isArray(chapter.assets)) chapter.assets = [];
      chapter.assets.push(C().createDefaultAsset({
        kind: isAud ? "audio" : isImg ? "image" : "video",
        name: imp.name || "导入素材",
        mediaPath: imp.path,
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
          const mediaPath = (take && take.path) || (sh.continuity && sh.continuity.startFramePath) || "";
          const isImg = isImgPath(mediaPath);
          const dur = Number(sh.durationSec) || 4;
          const addAtEnd = () => {
            const end = C().timelineDurationSec(tl);
            runOp({
              type: "add_clip",
              trackId: "v1",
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
              defaultTrackId: "v1",
              placeholder: mediaPath ? sh.code : "占位",
              addTitle: "追加至 V1 轨道末尾",
              isShot: true,
            },
            badge: sh.code,
            durationSec: dur,
            isAudio: false,
            mediaPath,
            onQuickAdd: addAtEnd,
            onDoubleAdd: addAtEnd,
            ctx,
          }));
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
          const isAud = isAudPath(pth);
          const isImg = isImgPath(pth);
          const dur = isImg ? 3 : 5;
          const addAtPh = () => {
            runOp({
              type: "add_clip",
              trackId: isAud ? "a2" : "v2",
              kind: isAud ? "audio" : isImg ? "image" : "video",
              label: a.name || "素材",
              path: pth,
              timelineStartSec: nle.playheadSec,
              durationSec: dur,
            });
          };
          grid.appendChild(buildMediaTile({
            item: {
              kind: isAud ? "audio" : isImg ? "image" : "video",
              label: a.name || "素材",
              defaultTrackId: isAud ? "a2" : "v2",
              placeholder: (C().ASSET_KINDS.find((k) => k.id === a.kind) || {}).label || "素材",
              addTitle: "插入到播放头位置",
            },
            badge: a._source === "global" ? "全局" : "本章",
            durationSec: pth ? dur : 0,
            isAudio: isAud,
            mediaPath: pth,
            onQuickAdd: addAtPh,
            onDoubleAdd: addAtPh,
            ctx,
          }));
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
          const addAtPh = () => {
            runOp({
              type: "add_clip",
              trackId: "a3",
              kind: "audio",
              label: a.name || "音频",
              path: pth,
              timelineStartSec: nle.playheadSec,
              durationSec: 10,
            });
          };
          grid.appendChild(buildMediaTile({
            item: {
              kind: "audio",
              label: a.name || "音频",
              defaultTrackId: "a3",
              placeholder: "♪",
              addTitle: "插入到 A3 音轨播放头位置",
            },
            badge: a._source === "global" ? "全局" : "音频",
            durationSec: 10,
            isAudio: true,
            mediaPath: pth,
            onQuickAdd: addAtPh,
            onDoubleAdd: addAtPh,
            ctx,
          }));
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
      const genBtn = el("button", "dr-btn pri sm", "生成并入轨 A3");
      genBtn.style.cssText = "width:100%;margin-top:6px;";
      genBtn.onclick = async () => {
        const prompt = ta.value.trim();
        if (!prompt) return;
        notify("正在调用 YuE2 生成配乐…", "ok");
        const r = await E().generateBgmAudio({ prompt, durationSec: 25, projectId: project.id });
        if (!r.ok) { notify(r.error, "err"); return; }
        runOp({ type: "add_clip", trackId: "a3", kind: "audio", label: "YuE2 配乐", path: r.path, timelineStartSec: 0, durationSec: 25 });
        notify("配乐已加入 A3 音轨", "ok");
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
    const stage = el("div", "dr-nle-stage");
    const ar = nle.aspectOverride || tl.aspectRatio || (project.look && project.look.aspectRatio) || "16:9";
    const mon = el("div", "dr-nle-monitor");
    mon.style.cssText =
      ar === "9:16"
        ? "height:100%;aspect-ratio:9/16;"
        : ar === "1:1"
          ? "height:100%;aspect-ratio:1/1;"
          : "width:min(720px,96%);aspect-ratio:16/9;";
    const vid = document.createElement("video");
    vid.id = "drNleVideo";
    vid.style.display = "none";
    const img = document.createElement("img");
    img.id = "drNleImg";
    img.style.display = "none";
    const empty = el("div", "dr-mu", "拖入素材到下方时间轴，或点击「一键同步全部镜头入轨」");
    empty.id = "drNleEmpty";
    empty.style.cssText = "display:flex;align-items:center;justify-content:center;padding:12px;text-align:center;";
    const sub = el("div", "");
    sub.id = "drNleSub";
    sub.className = "dr-nle-subtitle";
    mon.append(vid, img, empty, sub);
    stage.appendChild(mon);

    const ctrl = el("div", "dr-row");
    const goStart = el("button", "dr-btn sm", "⏮");
    goStart.title = "回到开头 (Home)";
    goStart.onclick = () => { nle.playheadSec = 0; syncMonitorAt(0, { autoFollow: true }); };
    const prevF = el("button", "dr-btn sm", "◀");
    prevF.title = "上一帧 (←)";
    prevF.onclick = () => { nle.playheadSec = Math.max(0, nle.playheadSec - 1 / (tl.fps || 24)); syncMonitorAt(nle.playheadSec); };
    const playBtn = el("button", "dr-btn pri sm", nle.playing ? "⏸ 暂停" : "▶ 播放");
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
    arSel.onchange = () => { nle.aspectOverride = arSel.value; tl.aspectRatio = arSel.value; saveProject(); rerender(); };
    const expMp4 = el("button", "dr-btn cyan sm", "导出 MP4");
    expMp4.onclick = () => openExportModal(ctx, "mp4");
    const expNle = el("button", "dr-btn sm", "导出 NLE");
    expNle.onclick = () => openExportModal(ctx, "nle");
    ctrl.append(goStart, prevF, playBtn, nextF, tc, arSel, expMp4, expNle);
    stage.appendChild(ctrl);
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
        nle.inspWidth = Math.max(210, Math.min(420, origW - (e2.clientX - startX)));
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
    const selClip = tl.clips.find((c) => c && c.id === nle.selectedClipId) || null;
    if (!selClip) {
      inspBd.appendChild(el("div", "dr-mu", "在时间轴点击任意片段以编辑入出点、倍速、音量或字幕。"));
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
    } else {
      const kv = el("div", "dr-kv");
      kv.style.alignItems = "start";
      kv.appendChild(el("span", "dr-mu", "名称"));
      const nm = makeAutoTa("dr-textarea sm dr-auto-ta", { rows: 2, value: selClip.label || "", placeholder: "片段名称" });
      nm.onchange = () => runOp({ type: "update_clip", clipId: selClip.id, label: nm.value });
      kv.appendChild(nm);

      kv.appendChild(el("span", "dr-mu", "起点(s)"));
      const stI = el("input", "dr-input sm dr-mono");
      stI.type = "number"; stI.step = "0.1"; stI.value = String(selClip.timelineStartSec);
      stI.onchange = () => runOp({ type: "move_clip", clipId: selClip.id, timelineStartSec: Number(stI.value) });
      kv.appendChild(stI);

      kv.appendChild(el("span", "dr-mu", "时长(s)"));
      const duI = el("input", "dr-input sm dr-mono");
      duI.type = "number"; duI.step = "0.1"; duI.min = "0.2"; duI.value = String(selClip.durationSec);
      duI.onchange = () => runOp({ type: "trim_clip", clipId: selClip.id, side: "right", toSec: selClip.timelineStartSec + Number(duI.value) });
      kv.appendChild(duI);

      if (selClip.kind === "video" || selClip.kind === "audio") {
        kv.appendChild(el("span", "dr-mu", "倍速"));
        const spS = el("select", "dr-select sm");
        [0.5, 0.75, 1, 1.25, 1.5, 2].forEach((s) => {
          const o = el("option", "", s + "x");
          o.value = String(s);
          if (Math.abs((selClip.speed || 1) - s) < 0.01) o.selected = true;
          spS.appendChild(o);
        });
        spS.onchange = () => runOp({ type: "update_clip", clipId: selClip.id, speed: Number(spS.value) });
        kv.appendChild(spS);

        kv.appendChild(el("span", "dr-mu", "音量"));
        const vl = document.createElement("input");
        vl.type = "range"; vl.min = "0"; vl.max = "1.5"; vl.step = "0.05"; vl.value = String(selClip.volume ?? 1);
        vl.onchange = () => runOp({ type: "update_clip", clipId: selClip.id, volume: Number(vl.value) });
        kv.appendChild(vl);

        kv.appendChild(el("span", "dr-mu", "静音"));
        const mc = document.createElement("input"); mc.type = "checkbox"; mc.checked = !!selClip.muted;
        mc.onchange = () => runOp({ type: "update_clip", clipId: selClip.id, muted: mc.checked });
        kv.appendChild(mc);
      }
      inspBd.appendChild(kv);

      if (selClip.kind === "text") {
        inspBd.appendChild(el("div", "dr-lbl", "字幕文本"));
        const tta = makeAutoTa("dr-textarea sm dr-auto-ta", { rows: 3, value: selClip.text || "", placeholder: "输入字幕文本…" });
        tta.onchange = () => runOp({ type: "update_clip", clipId: selClip.id, text: tta.value, label: tta.value.slice(0, 24) });
        inspBd.appendChild(tta);
      }

      const acts = el("div", "dr-row");
      acts.style.marginTop = "12px";
      const spBtn = el("button", "dr-btn sm", "✂ 分割(S)");
      spBtn.onclick = splitAtPlayhead;
      const dupBtn = el("button", "dr-btn sm", "复制");
      dupBtn.title = "复制选中片段 (Ctrl+D)";
      dupBtn.onclick = duplicateSelected;
      const dlBtn = el("button", "dr-btn sm bad", "删除");
      dlBtn.onclick = () => deleteSelected(false);
      const rpBtn = el("button", "dr-btn sm bad", "波纹删");
      rpBtn.onclick = () => deleteSelected(true);
      acts.append(spBtn, dupBtn, dlBtn, rpBtn);
      inspBd.appendChild(acts);
    }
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
    const tSel = el("button", "dr-btn sm" + (nle.tool === "select" ? " on" : ""), "选择(V)");
    tSel.onclick = () => { nle.tool = "select"; rerender(); };
    const tRaz = el("button", "dr-btn sm" + (nle.tool === "razor" ? " on" : ""), "剃刀(B)");
    tRaz.onclick = () => { nle.tool = "razor"; rerender(); };
    const bSpl = el("button", "dr-btn sm", "分割(S)");
    bSpl.onclick = splitAtPlayhead;
    const bDel = el("button", "dr-btn sm bad", "删除");
    bDel.disabled = !nle.selectedClipId;
    bDel.onclick = () => deleteSelected(false);
    const bRipple = el("button", "dr-btn sm bad", "波纹删");
    bRipple.disabled = !nle.selectedClipId;
    bRipple.onclick = () => deleteSelected(true);
    const bSnap = el("button", "dr-btn sm" + (nle.snap ? " on" : ""), "磁吸(N)");
    bSnap.onclick = () => { nle.snap = !nle.snap; rerender(); };
    const bUndo = el("button", "dr-btn sm", "撤销");
    bUndo.disabled = !canUndoAny();
    bUndo.onclick = doUndo;
    const bRedo = el("button", "dr-btn sm", "重做");
    bRedo.disabled = !canRedoAny();
    bRedo.onclick = doRedo;
    const bSub = el("button", "dr-btn sm", "+ 字幕");
    bSub.onclick = () => runOp({ type: "add_clip", trackId: "t1", kind: "text", label: "新字幕", text: "输入字幕", timelineStartSec: nle.playheadSec, durationSec: 2.5 });
    const sp = el("div", "dr-spacer");

    const zOut = el("button", "dr-btn xs", "−");
    zOut.title = "缩小时间轴 (-)";
    zOut.onclick = () => zoomAnchored(nle.pxPerSec / 1.35);

    const zInp = document.createElement("input");
    zInp.type = "range";
    zInp.min = "0";
    zInp.max = "1000";
    zInp.value = String(pxToLogSlider(px, bounds.minPx, bounds.maxPx));
    zInp.style.width = "116px";
    zInp.title = "拖动平滑缩放（支持缩小至总览全片）";
    zInp.oninput = () => {
      const next = logSliderToPx(zInp.value, bounds.minPx, bounds.maxPx);
      zoomAnchored(next);
    };

    const zIn = el("button", "dr-btn xs", "+");
    zIn.title = "放大时间轴 (+)";
    zIn.onclick = () => zoomAnchored(nle.pxPerSec * 1.35);

    const zLbl = el("span", "dr-mu dr-mono dr-nle-zoom-lbl", fmtZoomReadout(px));
    const zFit = el("button", "dr-btn sm", "全片适应");
    zFit.title = "缩放至总览整个短片 (Shift+Z)";
    zFit.onclick = zoomToFitAll;

    bar.append(tSel, tRaz, bSpl, bDel, bRipple, bSnap, bUndo, bRedo, bSub, sp, zOut, zInp, zIn, zLbl, zFit);
    tlWrap.appendChild(bar);

    const tlBody = el("div", "dr-nle-tl-body");
    const heads = el("div", "dr-nle-heads");
    heads.dataset.drScroll = "nle-heads";
    tl.tracks.forEach((tr) => {
      const h = el("div", "dr-nle-head");
      const name = el("span", "", tr.name);
      name.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";
      const btns = el("div", "dr-row-nw");
      const mBtn = el("button", "dr-btn xs" + (tr.muted ? " bad" : ""), "M");
      mBtn.title = "静音/隐藏";
      mBtn.onclick = () => runOp({ type: "update_track", trackId: tr.id, muted: !tr.muted });
      const lBtn = el("button", "dr-btn xs" + (tr.locked ? " on" : ""), tr.locked ? "锁" : "开");
      lBtn.title = "锁定轨道";
      lBtn.onclick = () => runOp({ type: "update_track", trackId: tr.id, locked: !tr.locked });
      btns.append(mBtn, lBtn);
      h.append(name, btns);
      h.addEventListener("contextmenu", (ev) => {
        if (!ST() || typeof ST().openContextMenu !== "function") return;
        const trClipCount = tl.clips.filter((c) => c && c.trackId === tr.id).length;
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
          {
            label: tr.muted ? "取消静音 / 显示" : "静音 / 隐藏轨道",
            onClick: () => runOp({ type: "update_track", trackId: tr.id, muted: !tr.muted }),
          },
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
                if (nle.selectedClipId && !tl.clips.some((c) => c && c.id === nle.selectedClipId)) {
                  nle.selectedClipId = "";
                }
                saveProject();
                rerender();
                notify(`已清空轨道「${tr.name}」`, "ok");
              },
            }),
          },
        ], { anchorEl: h });
      });
      heads.appendChild(h);
    });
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
    });
    lanesWrap.addEventListener("wheel", (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.18 : 0.85;
        zoomAnchored(nle.pxPerSec * factor, e.clientX);
        return;
      }
      if (e.shiftKey && Math.abs(e.deltaY) > 0) {
        e.preventDefault();
        lanesWrap.scrollLeft += e.deltaY;
      }
    }, { passive: false });

    const inner = el("div", "dr-nle-inner");
    inner.style.width = `${Math.max(nle.lastViewportW || 400, Math.ceil(totalSec * px) + 80)}px`;

    // 自适应时间标尺（主刻度 + 辅刻度）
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
    const ph = el("div", "dr-nle-playhead");
    ph.id = "drNlePlayhead";
    ph.style.left = `${nle.playheadSec * px}px`;

    const clearDropPreview = () => {
      dropGhost.style.display = "none";
      snapGuide.style.display = "none";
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

    tl.tracks.forEach((tr) => {
      const lane = el("div", "dr-nle-lane" + (tr.locked ? " is-locked" : ""));
      lane.dataset.trackId = tr.id;

      // 点击空白轨道位置移动播放头
      lane.addEventListener("pointerdown", (ev) => {
        if (ev.button !== 0) return;
        if (ev.target !== lane) return;
        nle.selectedClipId = "";
        scrub(ev);
        rerender();
      });

      // 支持从素材箱直接拖拽入轨（带实时磁吸落点幽灵框）
      lane.addEventListener("dragover", (e) => {
        const payload = parseDragPayload(e);
        if (!payload) return;
        const targetTr = resolveTargetTrack(tl, tr.id, payload.kind);
        if (!targetTr) return;
        e.preventDefault();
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
        inner.querySelectorAll(".dr-nle-lane.drag-over").forEach((ln) => ln.classList.remove("drag-over"));
        const targetLane = inner.querySelector(`.dr-nle-lane[data-track-id="${targetTr.id}"]`) || lane;
        targetLane.classList.add("drag-over");
        dropGhost.style.display = "flex";
        dropGhost.style.left = `${targetSec * px}px`;
        dropGhost.style.top = `${targetLane.offsetTop + 4}px`;
        dropGhost.style.height = `${Math.max(24, targetLane.offsetHeight - 8)}px`;
        dropGhost.style.width = `${Math.max(12, dur * px)}px`;
        dropGhost.textContent = `${payload.label || "素材"} → ${targetTr.name}`;
      });

      lane.addEventListener("dragleave", (e) => {
        if (e.relatedTarget && inner.contains(e.relatedTarget)) return;
        clearDropPreview();
      });

      lane.addEventListener("drop", (e) => {
        const payload = parseDragPayload(e);
        if (!payload) return;
        e.preventDefault();
        const targetTr = resolveTargetTrack(tl, tr.id, payload.kind);
        clearDropPreview();
        nle.draggingBinItem = null;
        if (!targetTr) {
          notify("没有可用的兼容轨道（请先解锁轨道）", "warn");
          return;
        }
        const innerRect = inner.getBoundingClientRect();
        let targetSec = Math.max(0, (e.clientX - innerRect.left) / px);
        const dur = Math.max(0.5, Number(payload.durationSec) || 3);
        if (nle.snap) {
          const snStart = C().computeSnapTime(tl, targetSec, px, "", nle.playheadSec, 8);
          const snEnd = C().computeSnapTime(tl, targetSec + dur, px, "", nle.playheadSec, 8);
          if (snStart.snapped) targetSec = snStart.timeSec;
          else if (snEnd.snapped) targetSec = Math.max(0, snEnd.timeSec - dur);
        }
        runOp({
          type: "add_clip",
          trackId: targetTr.id,
          fromShotId: payload.fromShotId || "",
          kind: payload.kind || "video",
          label: payload.label || "片段",
          path: payload.path || "",
          timelineStartSec: C().round3(targetSec),
          durationSec: dur,
        });
        if (targetTr.id !== tr.id) {
          notify(`已自动放入兼容轨道「${targetTr.name}」`, "ok");
        }
      });

      const tClips = tl.clips.filter((c) => c && c.trackId === tr.id);
      tClips.forEach((c) => {
        const wPx = Math.max(6, c.durationSec * px);
        const clipEl = el("div", `dr-nle-clip kind-${c.kind || "video"}${c.id === nle.selectedClipId ? " selected" : ""}${c.muted || tr.muted ? " muted" : ""}`);
        clipEl.style.left = `${c.timelineStartSec * px}px`;
        clipEl.style.width = `${wPx}px`;
        clipEl.style.cursor = nle.tool === "razor" ? "crosshair" : "grab";
        clipEl.title = `${c.label || c.text || "片段"} · ${fmtDurShort(c.timelineStartSec)} ~ ${fmtDurShort(c.timelineStartSec + c.durationSec)} (${fmtDurShort(c.durationSec)})`;

        if ((c.kind === "video" || c.kind === "image") && c.path && wPx >= 46 && (isImgPath(c.path) || isVidPath(c.path))) {
          const ct = el("span", "dr-nle-clip-thumb");
          ct.appendChild(makeThumbImg(c.path, { edge: 96, container: ct, fallbackText: "" }));
          clipEl.appendChild(ct);
        }
        if (wPx >= 20) {
          clipEl.appendChild(el("span", "dr-nle-clip-lbl", c.label || c.text || "片段"));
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
              nle.selectedClipId = c.id;
              pushUndo(tl);
              const startX = ev.clientX;
              const origSec = side === "left" ? c.timelineStartSec : c.timelineStartSec + c.durationSec;
              const onMove = (e2) => {
                let target = origSec + (e2.clientX - startX) / px;
                if (nle.snap) {
                  const sn = C().computeSnapTime(tl, target, px, c.id, nle.playheadSec, 8);
                  target = sn.timeSec;
                  if (sn.snapped) { snapGuide.style.display = "block"; snapGuide.style.left = `${sn.guideSec * px}px`; }
                  else snapGuide.style.display = "none";
                }
                C().applyTimelineOp(tl, { type: "trim_clip", clipId: c.id, side, toSec: target });
                clipEl.style.left = `${c.timelineStartSec * px}px`;
                clipEl.style.width = `${Math.max(6, c.durationSec * px)}px`;
              };
              const onUp = () => {
                snapGuide.style.display = "none";
                window.removeEventListener("pointermove", onMove);
                window.removeEventListener("pointerup", onUp);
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
            ev.stopPropagation();
            nle.selectedClipId = c.id;
            const startX = ev.clientX;
            const startY = ev.clientY;
            const origStart = c.timelineStartSec;
            let hoverTrackId = tr.id;
            let moved = false;
            const clearDragOver = () => {
              inner.querySelectorAll(".dr-nle-lane.drag-over").forEach((ln) => ln.classList.remove("drag-over"));
            };
            const onMove = (e2) => {
              const dx = e2.clientX - startX;
              const dy = e2.clientY - startY;
              if ((Math.abs(dx) > 3 || Math.abs(dy) > 3) && !moved) { moved = true; pushUndo(tl); }
              if (!moved) return;
              let target = Math.max(0, origStart + dx / px);
              if (nle.snap) {
                const snStart = C().computeSnapTime(tl, target, px, c.id, nle.playheadSec, 8);
                const snEnd = C().computeSnapTime(tl, target + c.durationSec, px, c.id, nle.playheadSec, 8);
                if (snStart.snapped) {
                  target = snStart.timeSec;
                  snapGuide.style.display = "block"; snapGuide.style.left = `${snStart.guideSec * px}px`;
                } else if (snEnd.snapped) {
                  target = Math.max(0, snEnd.timeSec - c.durationSec);
                  snapGuide.style.display = "block"; snapGuide.style.left = `${snEnd.guideSec * px}px`;
                } else {
                  snapGuide.style.display = "none";
                }
              }
              c.timelineStartSec = C().round3(target);
              clipEl.style.left = `${c.timelineStartSec * px}px`;

              clearDragOver();
              hoverTrackId = c.trackId;
              const allLanes = inner.querySelectorAll(".dr-nle-lane[data-track-id]");
              for (const ln of allLanes) {
                const rect = ln.getBoundingClientRect();
                if (e2.clientY >= rect.top && e2.clientY <= rect.bottom) {
                  const candTr = tl.tracks.find((t) => t.id === ln.dataset.trackId);
                  if (candTr && !candTr.locked && candTr.kind === tr.kind) {
                    hoverTrackId = candTr.id;
                    if (candTr.id !== c.trackId) ln.classList.add("drag-over");
                  }
                  break;
                }
              }
            };
            const onUp = () => {
              snapGuide.style.display = "none";
              clearDragOver();
              window.removeEventListener("pointermove", onMove);
              window.removeEventListener("pointerup", onUp);
              if (moved) {
                if (hoverTrackId && hoverTrackId !== c.trackId) c.trackId = hoverTrackId;
                saveProject();
              }
              rerender();
            };
            window.addEventListener("pointermove", onMove);
            window.addEventListener("pointerup", onUp);
          });
        }
        clipEl.addEventListener("contextmenu", (ev) => {
          if (!ST() || typeof ST().openContextMenu !== "function") return;
          nle.selectedClipId = c.id;
          const rect = inner.getBoundingClientRect();
          const clickSec = Math.max(0, (ev.clientX - rect.left) / px);
          const canSplitHere = !tr.locked && clickSec >= c.timelineStartSec + 0.15 && clickSec <= c.timelineStartSec + c.durationSec - 0.15;
          const isAv = c.kind === "video" || c.kind === "audio";
          ST().openContextMenu(ev, [
            { header: c.label || c.text || "片段" },
            {
              label: "重命名",
              onClick: () => ST().openRenameModal({
                openModal: ctx.openModal,
                closeModal: ctx.closeModal,
                title: "重命名时间轴片段",
                label: "输入新的片段名称：",
                value: c.label || c.text || "",
                onConfirm: (next) => runOp({ type: "update_clip", clipId: c.id, label: next }),
              }),
            },
            {
              label: `在此处分割 (${clickSec.toFixed(1)}s)`,
              disabled: !canSplitHere,
              onClick: () => runOp({ type: "split_clip", clipId: c.id, atSec: C().round3(clickSec) }),
            },
            {
              label: "复制片段",
              shortcut: "Ctrl+D",
              onClick: () => duplicateSelected(),
            },
            isAv ? {
              label: c.muted ? "取消静音" : "静音",
              onClick: () => runOp({ type: "update_clip", clipId: c.id, muted: !c.muted }),
            } : null,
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
              label: "删除片段",
              shortcut: "Del",
              danger: true,
              onClick: () => deleteSelected(false),
            },
            {
              label: "波纹删除",
              shortcut: "Shift+Del",
              danger: true,
              onClick: () => deleteSelected(true),
            },
          ], { anchorEl: clipEl });
        });
        lane.appendChild(clipEl);
      });
      inner.appendChild(lane);
    });

    inner.append(dropGhost, snapGuide, razorGhost, ph);
    lanesWrap.appendChild(inner);
    tlBody.appendChild(lanesWrap);
    tlWrap.appendChild(tlBody);
    root.appendChild(tlWrap);

    requestAnimationFrame(() => {
      if (lanesWrap.clientWidth > 120) {
        nle.lastViewportW = lanesWrap.clientWidth;
        const freshInnerW = Math.max(lanesWrap.clientWidth, Math.ceil(totalSec * px) + 80);
        inner.style.width = `${freshInnerW}px`;
      }
      heads.scrollTop = lanesWrap.scrollTop;
    });

    syncMonitorAt(nle.playheadSec);
  }

  function openExportModal(ctx, kind) {
    const { project, chapter, notify, openModal, closeModal } = ctx;
    ensureTimeline(chapter, project);
    const body = el("div", "dr-col");
    if (kind === "mp4") {
      body.appendChild(el("div", "dr-mu", "使用本机 FFmpeg 将当前时间轴多轨画面、对白、音效、配乐渲染为 MP4 + 同名 SRT 字幕。"));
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
  };
})();
