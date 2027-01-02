"use strict";
/* ============================================================================
 * renderer/app-director.js — MTNode 导演台 v3 主工作台
 * ----------------------------------------------------------------------------
 * 硬门禁：仅测试管理员账号 ms2308 可见、可进入（主进程 + 渲染层双重校验）。
 * 架构：作品 (Work) → 全局资产 (Docs/Assets) → 章节 (Chapter) → 分镜 (Shot) → NLE
 * 4 大工作区：作品全局 | 章节与分镜（结构化代码高亮+Hover+覆盖率自查+视频节点复用+引用筛选置灰） | 剪辑台 | 画布与中控
 * ========================================================================== */
(function () {
  /* 导演台已对所有账户全面开放 */
  const C = () => window.MTDirectorCore;
  const E = () => window.MTDirectorEngine;
  const ST = () => window.MTDirectorStudio;
  const AU = () => window.MTDirectorAudio;
  const NLE = () => window.MTDirectorNLE;
  const api = () => window.api || {};

  const TABS = [
    ["global", "作品首页"],
    ["chapter", "章节与片段"],
  ];

  const CHAPTER_SUBTABS = [
    ["storyboard", "分镜与视频生成"],
    ["audio", "音频处理台"],
    ["nle", "剪辑台"],
  ];

  const LS_REF_TILE_SIZE = "mtnode_dr_ref_tile_size";
  function readRefTileSize() {
    try {
      const v = Number(localStorage.getItem(LS_REF_TILE_SIZE));
      if (Number.isFinite(v)) return Math.max(64, Math.min(180, Math.round(v)));
    } catch (_) {}
    return 96;
  }

  const REF_GROUP_LABELS = {
    character: "人物参考",
    scene: "场景参考",
    prop: "道具参考",
    style: "风格参考",
    image: "图片素材",
    video_frame: "视频首帧",
    video: "视频素材",
    audio: "音频素材",
  };
  const REF_GROUP_ORDER = ["character", "scene", "prop", "style", "image", "video_frame", "video", "audio"];

  const state = {
    entered: false,
    loading: false,
    tab: "global",
    chapterSubTab: "storyboard", // storyboard | audio | nle
    audioStudioTab: "voice", // voice | music
    prevWorkTab: "global",
    projects: [],
    project: null,
    projectDir: "",
    chapterId: "",
    selectedShotId: "",
    globalMode: "dashboard", // dashboard | docs | characters | props | scenes | audio | video | settings
    entityLibQuery: "",
    dashboardEditMode: false,
    prefs: null,
    refTileSize: readRefTileSize(),
    historyByWork: new Map(),
    inHistoryApply: false,
    peekOutsideBound: false,
    shortcutsBound: false,
    globalDocCat: "all",
    globalAssetKind: "all",
    selectedGlobalDocId: "",
    selectedGlobalAssetId: "",
    refFilterMode: "all_dim", // all_dim | only_ref
    refKindFilter: "all",
    chapterPanelMode: "shots", // shots | docs
    selectedChDocId: "",
    docEditMode: "rich", // rich | source
    scriptEditMode: "rich", // rich | source
    showMoreVideoOpts: false,
    videoProviders: [],
    h3Workflows: [],
    modelMatrix: [],
    breezePresets: [],
    audioProviders: { voice: [], bgm: [], sfx: [], breezePresets: [] },
    ffmpegStatus: { available: false },
    mcpLive: { status: {}, audit: [], jobs: [] },
    activeRunText: "",
    activeRunKind: "",
    copilotOpen: false,
    copilotDraft: "",
    saveTimer: 0,
    historyTimer: 0,
    changedTimer: 0,
    pendingChangedEvs: [],
    unsubProgress: null,
    unsubChanged: null,
    modalEl: null,
    modalOnClose: null,
    modalEscHandler: null,
    hoverEl: null,
    acEl: null,
    acIndex: 0,
    acItems: [],
  };

  function qid(id) { return document.getElementById(id); }

  function el(tag, cls, txt) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt != null) n.textContent = txt;
    return n;
  }

  function escHtml(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function notify(msg, kind) {
    try { if (typeof toast === "function") toast(msg, kind || "ok"); } catch (_) {}
  }

  function mediaUrlOf(p) {
    if (!p) return "";
    try { if (api().toFileUrl) return api().toFileUrl(p); } catch (_) {}
    return p;
  }

  function encodeThumbPathSegs(p) {
    return String(p || "")
      .replace(/\\/g, "/")
      .split("/")
      .filter((s) => s !== "")
      .map((s) => encodeURIComponent(s))
      .join("/");
  }

  function thumbUrlOf(p, edge) {
    if (!p) return "";
    const s = String(p).trim();
    if (!s) return "";
    if (/^(?:mtnode-thumb:|data:|blob:|https?:|file:)/i.test(s)) return s;
    const e = Number(edge) > 0 ? Math.round(Number(edge)) : 320;
    if (/\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(s)) {
      if (typeof mediaPosterUrl === "function") return mediaPosterUrl(s, "", e);
      return "mtnode-thumb://video/" + encodeThumbPathSegs(s) + "?e=" + e;
    }
    if (typeof thumbUrlWithBust === "function") return thumbUrlWithBust(s, null, e);
    return "mtnode-thumb://img/" + encodeThumbPathSegs(s) + "?e=" + e;
  }

  function createThumbImg(p, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const img = document.createElement("img");
    img.draggable = false;
    const isVid = /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(String(p || ""));
    const url = thumbUrlOf(p, o.edge || 320);
    const loadedSet = window.__drLoadedThumbUrls || (window.__drLoadedThumbUrls = new Set());
    const markLoaded = (u) => {
      if (!u) return;
      if (loadedSet.size > 2000) {
        const it = loadedSet.values();
        for (let i = 0; i < 400; i++) {
          const v = it.next();
          if (v.done) break;
          loadedSet.delete(v.value);
        }
      }
      loadedSet.add(u);
    };
    if (url && loadedSet.has(url)) {
      img.decoding = "sync";
    } else {
      img.loading = "lazy";
      img.decoding = "async";
    }
    img.addEventListener("load", () => {
      markLoaded(url);
      if (img.currentSrc) markLoaded(img.currentSrc);
      else if (img.src) markLoaded(img.src);
    });
    img.src = url;
    img.onerror = () => {
      if (!isVid && !img.dataset.fb) {
        img.dataset.fb = "1";
        const fbUrl = mediaUrlOf(p);
        if (fbUrl && fbUrl !== img.src) {
          img.src = fbUrl;
          return;
        }
      }
      if (o.container && o.fallbackText !== undefined) {
        img.replaceWith(el("span", "dr-mu dr-thumb-fb", String(o.fallbackText || "")));
      } else {
        img.style.display = "none";
      }
    };
    return img;
  }

  function bindFileDrag(node, pathOrGetter, extra) {
    const eng = E();
    if (!node || !eng || typeof eng.bindNativeFileDrag !== "function") return node;
    const workId = (state && state.project && state.project.id) || "";
    return eng.bindNativeFileDrag(node, pathOrGetter, Object.assign({ workId, source: "director" }, extra || {}));
  }

  /* ── 管理员双重门禁 ─────────────────────────────────────────────────────── */
  function directorOwnerOk() {
    return true;
  }

  function directorSyncEntry() {
    const ok = directorOwnerOk();
    const btn = qid("btnDirector");
    if (btn) {
      btn.hidden = !ok;
      btn.setAttribute("aria-hidden", ok ? "false" : "true");
    }
    if (!ok) {
      if (NLE()) NLE().stopPlayback();
      closeModal();
      hideHoverCard();
      hideAcPop();
      if (state.unsubProgress) { try { state.unsubProgress(); } catch (_) {} state.unsubProgress = null; }
      if (state.unsubChanged) { try { state.unsubChanged(); } catch (_) {} state.unsubChanged = null; }
      state.project = null;
      state.projects = [];
      state.entered = false;
      try {
        if (typeof S !== "undefined" && S && S.view === "director" && typeof setView === "function") setView("workflow");
      } catch (_) {}
    }
    return ok;
  }

  /* ── 数据定位与保存 ─────────────────────────────────────────────────────── */
  function curChapter() {
    const w = state.project;
    if (!w || !Array.isArray(w.chapters) || !w.chapters.length) return null;
    return w.chapters.find((c) => c.id === state.chapterId) || w.chapters[0];
  }

  function curShot() {
    const ch = curChapter();
    if (!ch || !Array.isArray(ch.shots) || !ch.shots.length) return null;
    return ch.shots.find((s) => s.id === state.selectedShotId) || ch.shots[0];
  }

  function ensureSelection() {
    const ch = curChapter();
    if (ch) {
      state.chapterId = ch.id;
      const sh = curShot();
      if (sh) state.selectedShotId = sh.id;
      else state.selectedShotId = "";
    }
  }

  const HISTORY_MAX = 60;

  function historyOf(workId) {
    const id = String(workId || "");
    if (!state.historyByWork.has(id)) {
      state.historyByWork.set(id, { past: [], future: [], lastSnap: "", lastPushAt: 0, lastDebounced: false });
    }
    return state.historyByWork.get(id);
  }

  function syncHistoryBaseline(work) {
    if (!work || !work.id) return;
    const h = historyOf(work.id);
    try { h.lastSnap = JSON.stringify(work); } catch (_) {}
    h.lastDebounced = false;
  }

  function canUndoDirector() {
    if (!state.project) return false;
    const h = historyOf(state.project.id);
    return h.past.length > 0;
  }

  function canRedoDirector() {
    if (!state.project) return false;
    const h = historyOf(state.project.id);
    return h.future.length > 0;
  }

  function syncUndoRedoButtons() {
    const canU = canUndoDirector();
    const canR = canRedoDirector();
    const ub = qid("btnDirectorUndo");
    if (ub) ub.disabled = !canU;
    const rb = qid("btnDirectorRedo");
    if (rb) rb.disabled = !canR;
    const nub = qid("drNleUndoBtn");
    if (nub) nub.disabled = !canU;
    const nrb = qid("drNleRedoBtn");
    if (nrb) nrb.disabled = !canR;
  }

  function recordHistoryIfChanged(debounce) {
    if (!state.project || state.inHistoryApply) return;
    const h = historyOf(state.project.id);
    let nextSnap = "";
    try { nextSnap = JSON.stringify(state.project); } catch (_) { return; }
    if (!h.lastSnap) {
      h.lastSnap = nextSnap;
      return;
    }
    if (nextSnap === h.lastSnap) return;
    const now = Date.now();
    if (debounce && h.lastDebounced && now - h.lastPushAt < 900) {
      h.lastSnap = nextSnap;
      h.lastPushAt = now;
      return;
    }
    h.past.push(h.lastSnap);
    if (h.past.length > HISTORY_MAX) h.past.shift();
    h.future = [];
    h.lastSnap = nextSnap;
    h.lastDebounced = !!debounce;
    h.lastPushAt = now;
    syncUndoRedoButtons();
  }

  async function undoDirector() {
    if (!state.project || !directorOwnerOk()) return false;
    if (state.saveTimer || state.historyTimer) {
      clearDeferredSaveTimers();
      recordHistoryIfChanged(false);
    }
    const h = historyOf(state.project.id);
    if (!h.past.length) {
      notify("没有可撤销的操作", "warn");
      return false;
    }
    let curSnap = "";
    try { curSnap = JSON.stringify(state.project); } catch (_) {}
    const prevSnap = h.past.pop();
    if (curSnap) {
      h.future.push(curSnap);
      if (h.future.length > HISTORY_MAX) h.future.shift();
    }
    state.inHistoryApply = true;
    try {
      state.project = C().normalizeWork(JSON.parse(prevSnap));
      h.lastSnap = prevSnap;
      h.lastDebounced = false;
      await saveProjectNow({ skipHistory: true });
      ensureSelection();
      render();
      notify("已撤销", "ok");
      return true;
    } finally {
      state.inHistoryApply = false;
    }
  }

  async function redoDirector() {
    if (!state.project || !directorOwnerOk()) return false;
    if (state.saveTimer || state.historyTimer) {
      clearDeferredSaveTimers();
      recordHistoryIfChanged(false);
    }
    const h = historyOf(state.project.id);
    if (!h.future.length) {
      notify("没有可重做的操作", "warn");
      return false;
    }
    let curSnap = "";
    try { curSnap = JSON.stringify(state.project); } catch (_) {}
    const nextSnap = h.future.pop();
    if (curSnap) {
      h.past.push(curSnap);
      if (h.past.length > HISTORY_MAX) h.past.shift();
    }
    state.inHistoryApply = true;
    try {
      state.project = C().normalizeWork(JSON.parse(nextSnap));
      h.lastSnap = nextSnap;
      h.lastDebounced = false;
      await saveProjectNow({ skipHistory: true });
      ensureSelection();
      render();
      notify("已重做", "ok");
      return true;
    } finally {
      state.inHistoryApply = false;
    }
  }

  function ensurePeekOutsideClose() {
    if (state.peekOutsideBound) return;
    state.peekOutsideBound = true;
    document.addEventListener("pointerdown", (ev) => {
      if (typeof S === "undefined" || !S || S.view !== "director") return;
      if (typeof filePeekIsOpen !== "function" || !filePeekIsOpen()) return;
      const t = ev.target;
      if (!t || !t.closest) return;
      if (t.closest("#filePeek,#sbSpeak,#overlay,.mt-dialog,.dr-modal-mask,.dr-file-link,.dr-rg-thumb,.dr-take-media,.dr-video-play-btn,[data-dr-peek-trigger],.sf-peek,.sf-row")) return;
      if (typeof closeFilePeek === "function") closeFilePeek();
    }, true);
  }

  function ensureDirectorShortcuts() {
    if (state.shortcutsBound) return;
    state.shortcutsBound = true;
    document.addEventListener("keydown", (ev) => {
      if (typeof S === "undefined" || !S || S.view !== "director") return;
      if (!directorOwnerOk()) return;
      if (ev.isComposing) return;
      const mod = ev.ctrlKey || ev.metaKey;
      if (!mod || ev.altKey) return;
      const key = String(ev.key || "").toLowerCase();
      if (key !== "z" && key !== "y") return;
      const t = ev.target;
      if (t && t.nodeType === 1) {
        const tag = String(t.tagName || "").toUpperCase();
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || t.isContentEditable) return;
        if (t.closest && t.closest('[contenteditable="true"],[contenteditable=""],[role="textbox"]')) return;
      }
      if (state.modalEl) return;
      if (typeof filePeekIsOpen === "function" && filePeekIsOpen()) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
      if (key === "y" || (key === "z" && ev.shiftKey)) redoDirector();
      else undoDirector();
    }, true);
  }

  function applyLocalizedPathMapInMemory(rootObj, pathMap) {
    if (!rootObj || !pathMap || typeof pathMap !== "object") return;
    const normMap = new Map();
    const normKey = (s) => String(s || "").trim().replace(/\\/g, "/").replace(/\/+/g, "/").toLowerCase();
    for (const k of Object.keys(pathMap)) {
      if (pathMap[k]) normMap.set(normKey(k), pathMap[k]);
    }
    if (!normMap.size) return;
    const seen = new WeakSet();
    const walk = (node) => {
      if (!node || typeof node !== "object") return;
      if (seen.has(node)) return;
      seen.add(node);
      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) {
          const v = node[i];
          if (typeof v === "string" && v.length > 0 && v.length < 520) {
            const hit = normMap.get(normKey(v));
            if (hit) node[i] = hit;
          } else if (v && typeof v === "object") {
            walk(v);
          }
        }
        return;
      }
      for (const k of Object.keys(node)) {
        const v = node[k];
        if (typeof v === "string" && v.length > 0 && v.length < 520) {
          const hit = normMap.get(normKey(v));
          if (hit) node[k] = hit;
        } else if (v && typeof v === "object") {
          walk(v);
        }
      }
    };
    walk(rootObj);
  }

  function clearDeferredSaveTimers() {
    if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = 0; }
    if (state.historyTimer) { clearTimeout(state.historyTimer); state.historyTimer = 0; }
  }

  async function saveProjectNow(opts) {
    if (!state.project || !directorOwnerOk()) return;
    clearDeferredSaveTimers();
    if (!(opts && opts.skipHistory)) recordHistoryIfChanged(false);
    const r = await api().directorSaveProject(state.project);
    if (r && r.ok) {
      if (r.localizedCount > 0 && r.pathMap && typeof r.pathMap === "object") {
        applyLocalizedPathMapInMemory(state.project, r.pathMap);
      }
      if (r.summary) {
        const idx = state.projects.findIndex((x) => x.id === r.summary.id);
        if (idx >= 0) state.projects[idx] = r.summary;
      }
    }
    syncUndoRedoButtons();
  }

  function saveProject(debounce) {
    clearDeferredSaveTimers();
    if (debounce && typeof debounce === "object") {
      const delayMs = Math.max(80, Number(debounce.delayMs) || 450);
      const coalesceHistory = debounce.coalesceHistory !== undefined ? !!debounce.coalesceHistory : false;
      state.historyTimer = setTimeout(() => {
        state.historyTimer = 0;
        recordHistoryIfChanged(coalesceHistory);
      }, 40);
      state.saveTimer = setTimeout(() => { saveProjectNow(); }, delayMs);
    } else if (debounce) {
      state.historyTimer = setTimeout(() => {
        state.historyTimer = 0;
        recordHistoryIfChanged(true);
      }, 40);
      state.saveTimer = setTimeout(() => { saveProjectNow(); }, 350);
    } else {
      saveProjectNow();
    }
  }

  function isDirectorViewActive() {
    return typeof S === "undefined" || !S || S.view === "director";
  }

  async function reloadCurrentWork() {
    if (!state.project || !directorOwnerOk()) return;
    const got = await api().directorGetProject(state.project.id);
    if (got && got.ok && got.project) {
      state.project = C().normalizeWork(got.project);
      state.projectDir = got.projectDir || state.projectDir || "";
      syncHistoryBaseline(state.project);
      try {
        if (window.MTNodeSideFiles && typeof window.MTNodeSideFiles.setDirectorRoot === "function") {
          window.MTNodeSideFiles.setDirectorRoot(state.projectDir, state.project.name || "");
        }
      } catch (_) {}
      ensureSelection();
      if (isDirectorViewActive()) render();
    }
  }

  async function loadProject(id) {
    if (!id) {
      state.project = null;
      state.projectDir = "";
      try {
        if (window.MTNodeSideFiles && typeof window.MTNodeSideFiles.setDirectorRoot === "function") {
          window.MTNodeSideFiles.setDirectorRoot("", "");
        }
      } catch (_) {}
      if (isDirectorViewActive()) render();
      return;
    }
    const got = await api().directorGetProject(id);
    if (got && got.ok && got.project) {
      state.project = C().normalizeWork(got.project);
      state.projectDir = got.projectDir || "";
      syncHistoryBaseline(state.project);
      try {
        if (window.MTNodeSideFiles && typeof window.MTNodeSideFiles.setDirectorRoot === "function") {
          window.MTNodeSideFiles.setDirectorRoot(state.projectDir, state.project.name || "");
        }
      } catch (_) {}
      state.chapterId = (state.project.chapters[0] && state.project.chapters[0].id) || "";
      state.selectedShotId = (state.project.chapters[0] && state.project.chapters[0].shots[0] && state.project.chapters[0].shots[0].id) || "";
      if (isDirectorViewActive()) render();
    } else {
      notify((got && got.error) || "读取作品失败", "err");
    }
  }

  async function refreshProjects() {
    if (!directorOwnerOk()) return;
    const r = await api().directorListProjects();
    state.projects = (r && r.ok && Array.isArray(r.projects)) ? r.projects : [];
    if (state.projects.length) {
      const keep = state.project && state.projects.some((x) => x.id === state.project.id);
      if (!keep) await loadProject(state.projects[0].id);
      else if (isDirectorViewActive()) render();
    } else {
      state.project = null;
      if (isDirectorViewActive()) render();
    }
  }

  async function flushChangedEvents() {
    const evs = state.pendingChangedEvs.slice();
    state.pendingChangedEvs = [];
    if (!evs.length || !directorOwnerOk()) return;
    if (window.MTDirectorNLE && typeof window.MTDirectorNLE.isDragging === "function" && window.MTDirectorNLE.isDragging()) {
      state.pendingChangedEvs.unshift(...evs);
      let fallbackTimer = 0;
      const resume = () => {
        if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = 0; }
        window.__drFlushAfterNleDrag = null;
        if (state.pendingChangedEvs.length) {
          flushChangedEvents();
        }
      };
      window.__drFlushAfterNleDrag = resume;
      fallbackTimer = setTimeout(() => {
        if (window.__drFlushAfterNleDrag === resume) resume();
      }, 400);
      return;
    }
    if (window.MTDirectorNLE && typeof window.MTDirectorNLE.isFullscreen === "function" && window.MTDirectorNLE.isFullscreen()) {
      state.pendingChangedEvs.unshift(...evs);
      window.__drFlushAfterNleFullscreen = () => {
        window.__drFlushAfterNleFullscreen = null;
        if (state.pendingChangedEvs.length) flushChangedEvents();
      };
      return;
    }
    const listActions = new Set(["create_work", "delete_work", "update_work", "fs_sync", "refresh_ui"]);
    const prevKey = JSON.stringify(state.projects.map((p) => `${p.id}:${p.name || ""}:${p.updatedAt || ""}`));
    const hasUnknownWork = evs.some((e) => e && e.workId && !state.projects.some((p) => p.id === e.workId));
    const needList = !state.project || hasUnknownWork || evs.some((e) => !e || listActions.has(String(e.action || "")));
    if (needList) {
      const r = await api().directorListProjects();
      if (r && r.ok && Array.isArray(r.projects)) state.projects = r.projects;
    }
    const nextKey = JSON.stringify(state.projects.map((p) => `${p.id}:${p.name || ""}:${p.updatedAt || ""}`));
    const listChanged = prevKey !== nextKey;

    if (!state.project && state.projects.length) {
      const createdEv = evs.find((e) => e && e.workId && state.projects.some((p) => p.id === e.workId));
      await loadProject(createdEv ? createdEv.workId : state.projects[0].id);
      return;
    }
    if (state.project && !state.projects.some((p) => p.id === state.project.id)) {
      await loadProject(state.projects[0] ? state.projects[0].id : "");
      return;
    }
    const hitActive = evs.some((e) => {
      if (!e) return true;
      const act = String(e.action || "");
      return !e.workId || e.workId === state.project.id || act === "fs_sync" || act === "refresh_ui";
    });
    if (hitActive) {
      const hasNonExternal = evs.some((e) => !e || !e.external);
      if (hasNonExternal) {
        clearDeferredSaveTimers();
        await reloadCurrentWork();
      } else if (!state.saveTimer && !state.historyTimer) {
        await reloadCurrentWork();
      }
      return;
    }
    if (listChanged && isDirectorViewActive()) render();
  }

  function ensureChangedSubscription() {
    if (!state.unsubChanged && api().onDirectorChanged) {
      state.unsubChanged = api().onDirectorChanged((ev) => {
        state.pendingChangedEvs.push(ev && typeof ev === "object" ? ev : {});
        if (state.changedTimer) clearTimeout(state.changedTimer);
        state.changedTimer = setTimeout(() => {
          state.changedTimer = 0;
          flushChangedEvents();
        }, 120);
      });
    }
  }

  async function refreshUi(opts) {
    if (!directorOwnerOk()) {
      return { ok: false, error: "仅测试管理员账号 ms2308 可使用导演台", code: "E_ADMIN_ONLY" };
    }
    const o = opts && typeof opts === "object" ? opts : {};
    if (o.switchView && typeof setView === "function" && typeof S !== "undefined" && S && S.view !== "director") {
      setView("director");
    }
    const r = await api().directorListProjects();
    state.projects = (r && r.ok && Array.isArray(r.projects)) ? r.projects : [];
    const wantWorkId = String(o.workId || "").trim();
    if (wantWorkId && state.projects.some((x) => x.id === wantWorkId)) {
      if (!state.project || state.project.id !== wantWorkId) {
        clearDeferredSaveTimers();
        await loadProject(wantWorkId);
      } else {
        await reloadCurrentWork();
      }
    } else if (state.project && state.projects.some((x) => x.id === state.project.id)) {
      await reloadCurrentWork();
    } else if (state.projects.length) {
      await loadProject(state.projects[0].id);
    } else {
      await loadProject("");
    }
    const validTabs = ["global", "chapter", "nle", "hub", "info"];
    if (o.tab && validTabs.includes(String(o.tab))) {
      const t = String(o.tab);
      if (t === "nle") {
        state.tab = "chapter";
        state.chapterSubTab = "nle";
      } else if (t === "hub" || t === "info") {
        if (state.tab !== "info") state.prevWorkTab = state.tab;
        state.tab = "info";
      } else {
        state.tab = t;
      }
    }
    const validSubTabs = ["storyboard", "audio", "nle"];
    if (o.chapterSubTab && validSubTabs.includes(String(o.chapterSubTab))) {
      state.tab = "chapter";
      state.chapterSubTab = String(o.chapterSubTab);
    }
    const validAudioTabs = ["voice", "music"];
    if (o.audioStudioTab && validAudioTabs.includes(String(o.audioStudioTab))) {
      state.audioStudioTab = String(o.audioStudioTab);
    }
    const validModes = ["dashboard", "docs", "characters", "props", "scenes", "video_frames", "audio", "video", "settings"];
    if (o.globalMode) {
      const gm = String(o.globalMode);
      if (gm === "assets") {
        state.globalMode = o.domain === "audio" ? "audio" : o.domain === "video" ? "video" : "characters";
      } else if (validModes.includes(gm)) {
        state.globalMode = gm;
      }
    }
    if (state.project) {
      const chs = state.project.chapters || [];
      if (o.chapterId && chs.some((c) => c.id === o.chapterId)) {
        state.chapterId = o.chapterId;
      }
      if (o.shotId) {
        const curCh = chs.find((c) => c.id === state.chapterId);
        if (curCh && (curCh.shots || []).some((s) => s.id === o.shotId)) {
          state.selectedShotId = o.shotId;
        } else {
          const hitCh = chs.find((c) => (c.shots || []).some((s) => s.id === o.shotId));
          if (hitCh) {
            if (!o.chapterId) state.chapterId = hitCh.id;
            state.selectedShotId = o.shotId;
          }
        }
      }
    }
    ensureSelection();
    render();
    if (o.refreshBackends || state.tab === "info" || state.chapterSubTab === "audio") {
      refreshBackends();
      refreshMcp();
    }
    return {
      ok: true,
      view: (typeof S !== "undefined" && S && S.view) || "",
      workId: (state.project && state.project.id) || "",
      workName: (state.project && state.project.name) || "",
      workCount: state.projects.length,
      tab: state.tab,
      chapterSubTab: state.chapterSubTab,
      audioStudioTab: state.audioStudioTab,
      globalMode: state.globalMode,
      chapterId: state.chapterId,
      shotId: state.selectedShotId,
    };
  }

  function freshVideoProviders() {
    if (E() && typeof E().listVideoProvidersAndModels === "function") {
      state.videoProviders = E().listVideoProvidersAndModels();
    }
    return state.videoProviders || [];
  }

  let _relaySubWired = false;
  function ensureRelayVideoSub() {
    if (_relaySubWired) return;
    if (typeof MtRelay !== "undefined" && MtRelay && typeof MtRelay.onChange === "function") {
      _relaySubWired = true;
      MtRelay.onChange(() => {
        if (!state.entered) return;
        freshVideoProviders();
        try { render(); } catch (_) {}
      });
    }
  }

  async function refreshBackends() {
    if (!E()) return;
    ensureRelayVideoSub();
    const res = await E().probeAllBackends();
    state.modelMatrix = res.matrix || [];
    state.breezePresets = res.breezePresets || [];
    state.audioProviders = typeof E().listAudioProviders === "function"
      ? E().listAudioProviders(res)
      : { voice: [], bgm: [], sfx: [], breezePresets: state.breezePresets };
    state.ffmpegStatus = res.ffmpeg || { available: false };
    freshVideoProviders();
    state.h3Workflows = typeof E().listH3Workflows === "function" ? await E().listH3Workflows() : [];
    render();
  }

  async function refreshMcp() {
    if (!E()) return;
    state.mcpLive = await E().readMcpLiveState();
    render();
  }

  function setRunPill(text, kind) {
    const t = String(text || "").trim();
    const k = t ? String(kind || "run") : "";
    state.activeRunText = t;
    state.activeRunKind = k;
    const pill = qid("drRunPill");
    if (!pill) return;
    pill.textContent = t;
    pill.style.display = t ? "inline-flex" : "none";
    pill.classList.toggle("is-done", k === "done");
    pill.classList.toggle("is-err", k === "err");
    if (k === "done" || k === "err") {
      pill.title = `${t}（点击隐藏）`;
      pill.onclick = () => setRunPill("", "");
    } else {
      pill.title = t;
      pill.onclick = null;
    }
  }

  function findCanvasNodeTitle(nodeId) {
    const id = String(nodeId || "").trim();
    if (!id || typeof S === "undefined" || !S || !S.wf || !Array.isArray(S.wf.nodes)) return "";
    const nd = S.wf.nodes.find((x) => x && x.id === id);
    return String((nd && nd.title) || "").trim();
  }

  function formatJobDisplayLabel(job) {
    if (!job) return "";
    if (job.shotLabel) return String(job.shotLabel).trim();
    const c = String(job.shotCode || "").trim();
    const t = String(job.shotTitle || "").trim();
    if (c && t && t !== c) return `${c} · ${t}`;
    return c || t || "";
  }

  function matchDirectorVideoJobByNodeId(nodeId) {
    const jobs = window.__drVideoGenJobs;
    if (!jobs || typeof jobs.values !== "function" || !jobs.size) return null;
    const nid = String(nodeId || "").trim();
    if (nid.startsWith("dir_vid_")) {
      for (const j of jobs.values()) {
        if (j && j.shotId && nid.startsWith(`dir_vid_${j.shotId}_`)) return j;
      }
    } else if (nid.startsWith("dir_vfix_")) {
      for (const j of jobs.values()) {
        if (j && j.isFix) return j;
      }
    }
    return jobs.values().next().value || null;
  }

  async function enterDirector() {
    if (!directorSyncEntry()) {
      notify("仅测试管理员账号 ms2308 可进入导演台", "err");
      return false;
    }
    const acc = await api().directorAccess();
    if (!acc || !acc.allowed) {
      notify("主进程门禁拒绝：仅 ms2308 可使用导演台", "err");
      return false;
    }
    state.entered = true;
    ensureVideoGenListener();
    if (!state.unsubProgress && E()) {
      state.unsubProgress = E().subscribeProgress((kind, d) => {
        const nodeId = String((d && d.nodeId) || "").trim();
        const stage = String((d && d.stage) || "").toLowerCase();
        const msg = String((d && (d.message || d.stage || d.status)) || "").trim();
        const isDirectorVidNode = /^dir_(?:vid|vfix)_/.test(nodeId);
        const hasActiveDirVid = !!(window.__drVideoGenJobs && window.__drVideoGenJobs.size > 0);
        if (stage === "done") {
          if (isDirectorVidNode) {
            if (state.activeRunKind !== "done" && !hasActiveDirVid && state.activeRunKind === "run") {
              setRunPill("✓ 已完成视频下载", "done");
            }
            return;
          }
          const ndTitle = findCanvasNodeTitle(nodeId);
          setRunPill(`✓ 已完成 ${ndTitle || "视频下载"}`, "done");
          return;
        }
        if (isDirectorVidNode) {
          if (!hasActiveDirVid) return;
          const matched = matchDirectorVideoJobByNodeId(nodeId);
          const lbl = formatJobDisplayLabel(matched);
          if (msg) setRunPill(`[video] ${lbl ? lbl + " · " : ""}${msg}`, "run");
          return;
        }
        if (kind === "h3") {
          if (d && (d.done || stage === "done" || d.phase === "done")) {
            if (!hasActiveDirVid && state.activeRunKind === "run" && state.activeRunText.startsWith("[h3]")) {
              setRunPill("✓ 已完成视频生成", "done");
            }
            return;
          }
          if (d && (d.cancelled || d.error)) {
            if (!hasActiveDirVid) {
              if (d.cancelled) setRunPill("", "");
              else setRunPill(`✗ ${String(d.error || "生成失败").slice(0, 60)}`, "err");
            }
            return;
          }
          if (msg) setRunPill(`[h3] ${msg}`, "run");
          return;
        }
        if (msg) {
          const ndTitle = findCanvasNodeTitle(nodeId);
          setRunPill(`[${kind}] ${ndTitle ? ndTitle + " · " : ""}${msg}`, "run");
        }
      });
    }
    ensureChangedSubscription();
    ensurePeekOutsideClose();
    ensureDirectorShortcuts();
    await loadDirectorPrefs();
    await refreshProjects();
    refreshBackends();
    refreshMcp();
    return true;
  }

  function currentPrefs() {
    const def = C().DEFAULT_DIRECTOR_PREFS || {
      cameraAngles: C().CAMERA_ANGLES || [],
      focalLengths: C().FOCAL_LENGTHS || [],
      lightingPresets: C().LIGHTING_PRESETS || [],
    };
    return state.prefs ? C().normalizeDirectorPrefs(state.prefs) : C().normalizeDirectorPrefs(def);
  }

  async function loadDirectorPrefs() {
    try {
      if (api().directorGetPrefs) {
        const r = await api().directorGetPrefs();
        if (r && r.ok && r.prefs) {
          state.prefs = C().normalizeDirectorPrefs(r.prefs);
          return state.prefs;
        }
      }
    } catch (_) {}
    state.prefs = C().normalizeDirectorPrefs(null);
    return state.prefs;
  }

  function openGlobalVocabModal() {
    const draft = C().clone(currentPrefs());
    const SECTIONS = [
      ["cameraAngles", "视角 (Camera Angles)", "例如：低机位仰拍 / 虫视 / 越肩俯拍"],
      ["focalLengths", "焦段 (Focal Lengths)", "例如：18mm / 40mm / 70mm / 200mm"],
      ["lightingPresets", "光影 (Lighting Presets)", "例如：赛博紫青侧光 / 篝火暖光"],
    ];

    const draw = () => {
      const bd = el("div", "dr-col");
      bd.appendChild(el("div", "dr-mu", "以下视角、焦段与光影选项为全局设置，跨全部作品生效，也可同步至 3D 白模预演灯光预设。"));

      SECTIONS.forEach(([key, title, placeholder]) => {
        const grp = el("div", "dr-vocab-group");
        grp.appendChild(el("div", "dr-lbl", `${title} (${(draft[key] || []).length})`));
        const tags = el("div", "dr-vocab-tags");
        (draft[key] || []).forEach((val, idx) => {
          const tag = el("span", "dr-vocab-tag");
          tag.appendChild(el("span", "", val));
          const rm = el("button", "dr-vocab-x", "×");
          rm.type = "button";
          rm.title = `删除「${val}」`;
          rm.onclick = () => { draft[key].splice(idx, 1); draw(); };
          tag.appendChild(rm);
          tags.appendChild(tag);
        });
        if (!(draft[key] || []).length) {
          tags.appendChild(el("span", "dr-mu", "（空）"));
        }
        grp.appendChild(tags);

        const addRow = el("div", "dr-row-nw");
        addRow.style.marginTop = "6px";
        const inp = el("input", "dr-input sm");
        inp.style.flex = "1";
        inp.placeholder = placeholder;
        const addB = el("button", "dr-btn xs pri", "+ 添加");
        addB.type = "button";
        const doAdd = () => {
          const v = inp.value.trim();
          if (!v) return;
          if (!draft[key].includes(v)) draft[key].push(v);
          draw();
        };
        addB.onclick = doAdd;
        inp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); doAdd(); } };
        addRow.append(inp, addB);
        grp.appendChild(addRow);
        bd.appendChild(grp);
      });

      openModal("全局词库设置（视角 / 焦段 / 光影）", bd, [
        {
          label: "恢复默认",
          onClick: async () => {
            const r = api().directorSavePrefs ? await api().directorSavePrefs({ reset: true }) : { ok: true, prefs: C().normalizeDirectorPrefs(null) };
            if (r && r.ok) {
              state.prefs = C().normalizeDirectorPrefs(r.prefs);
              closeModal();
              render();
              notify("已恢复默认全局词库", "ok");
            }
          },
        },
        { label: "取消", onClick: closeModal },
        {
          label: "保存（跨作品生效）",
          primary: true,
          onClick: async () => {
            const r = api().directorSavePrefs ? await api().directorSavePrefs(draft) : { ok: true, prefs: draft };
            if (!r || !r.ok) { notify((r && r.error) || "保存全局词库失败", "err"); return; }
            state.prefs = C().normalizeDirectorPrefs(r.prefs);
            closeModal();
            render();
            notify("全局视角/焦段/光影设置已保存", "ok");
          },
        },
      ], { wide: true });
    };
    draw();
  }

  /* ── Persistent 弹窗（严禁点蒙层关闭）──────────────────────────────────── */
  function closeModal(opts) {
    if (state.modalEscHandler) {
      document.removeEventListener("keydown", state.modalEscHandler);
      state.modalEscHandler = null;
    }
    if (state.modalEl) {
      try {
        state.modalEl.querySelectorAll("audio, video").forEach((m) => {
          try { m.pause(); m.removeAttribute("src"); m.load(); } catch (_) {}
        });
      } catch (_) {}
      if (state.modalEl.parentNode) state.modalEl.parentNode.removeChild(state.modalEl);
    }
    state.modalEl = null;
    const cb = state.modalOnClose;
    state.modalOnClose = null;
    if (cb && !(opts && opts.silent)) {
      try { cb(); } catch (_) {}
    }
  }

  function openModal(title, contentEl, buttons, opts) {
    let prevScroll = null;
    let prevWidth = "";
    let prevHeight = "";
    let prevMax = false;
    if (state.modalEl && state.modalEl.dataset && state.modalEl.dataset.drModalTitle === String(title || "")) {
      const oldBox = state.modalEl.querySelector(".dr-modal");
      const oldBd = state.modalEl.querySelector(".dr-modal-bd");
      if (oldBox) {
        prevWidth = oldBox.style.width || "";
        prevHeight = oldBox.style.height || "";
        prevMax = oldBox.classList.contains("is-max");
      }
      if (oldBd) {
        prevScroll = { top: oldBd.scrollTop, left: oldBd.scrollLeft };
      }
    }
    closeModal({ silent: true });
    const o = opts && typeof opts === "object" ? opts : {};
    state.modalOnClose = typeof o.onClose === "function" ? o.onClose : null;
    const mask = el("div", "dr-modal-mask");
    mask.dataset.drModalTitle = String(title || "");
    if (o.zIndex) mask.style.zIndex = String(o.zIndex);
    const box = el("div", "dr-modal" + (o.wide ? " wide" : "") + (prevMax ? " is-max" : ""));
    if (o.width) box.style.width = String(o.width);
    else if (prevWidth) box.style.width = prevWidth;
    if (o.height) box.style.height = String(o.height);
    else if (prevHeight) box.style.height = prevHeight;
    const hd = el("div", "dr-modal-hd");
    hd.appendChild(el("span", "", title));
    const hdActs = el("div", "dr-row-nw");
    const maxBtn = el("button", "dr-btn xs", prevMax ? "❐" : "⛶");
    maxBtn.type = "button";
    maxBtn.title = "最大化 / 还原弹窗";
    maxBtn.onclick = () => {
      const isMax = box.classList.toggle("is-max");
      maxBtn.textContent = isMax ? "❐" : "⛶";
    };
    const xBtn = el("button", "dr-btn xs", "✕");
    xBtn.type = "button";
    xBtn.onclick = () => closeModal();
    hdActs.append(maxBtn, xBtn);
    hd.appendChild(hdActs);
    const bd = el("div", "dr-modal-bd");
    if (contentEl) bd.appendChild(contentEl);
    const ft = el("div", "dr-modal-ft");
    (buttons || []).forEach((b) => {
      if (!b) return;
      const cls = "dr-btn" + (b.primary ? " pri" : "") + (b.danger ? " bad" : "") + (b.className ? " " + b.className : "");
      const btn = el("button", cls, b.label);
      btn.type = "button";
      if (b.disabled) btn.disabled = true;
      if (b.title) btn.title = b.title;
      if (b.style) btn.style.cssText = b.style;
      btn.onclick = () => { if (b.disabled) return; b.onClick && b.onClick(); };
      ft.appendChild(btn);
    });
    box.append(hd, bd, ft);
    mask.appendChild(box);
    const onEsc = (e) => {
      if (e.key !== "Escape") return;
      if (typeof filePeekIsOpen === "function" && filePeekIsOpen()) {
        e.preventDefault();
        if (typeof closeFilePeek === "function") closeFilePeek();
        return;
      }
      closeModal();
    };
    state.modalEscHandler = onEsc;
    document.addEventListener("keydown", onEsc);
    document.body.appendChild(mask);
    state.modalEl = mask;
    if (prevScroll) {
      const restoreModalScroll = () => {
        bd.scrollTop = prevScroll.top;
        bd.scrollLeft = prevScroll.left;
      };
      restoreModalScroll();
      requestAnimationFrame(restoreModalScroll);
    }
  }

  function openNewWorkModal(presetTplId, defaultTab) {
    let tab = defaultTab === "import" ? "import" : "create";
    let nameVal = "";
    let loglineVal = "";
    let tplVal = presetTplId || "short_drama";
    let arVal = "16:9";
    let fpsVal = 24;
    let pendingCoverPath = "";
    let targetDirVal = "";
    let sourceDirVal = "";
    let inspectInfo = null;
    let busy = false;

    const buildAgentPromptForCopiedDir = (workId, copiedDir, workName) => [
      `[MTNode 导演台导入任务]`,
      `我已将项目素材全量拷贝至独立新文件夹（请勿访问或修改任何旧源目录）：`,
      `- workId: ${workId}`,
      `- 作品名称: ${workName}`,
      `- 项目文件夹（唯一工作区）: ${copiedDir}`,
      ``,
      `请使用 mtnode_director 工具完成以下步骤：`,
      `1. 扫描 ${copiedDir} 内的文档、剧本、设定、素材图、视频/音频与工程文件；`,
      `2. 写入全局文档（global_doc_upsert，含总方案/设定集/铁律）与素材库（global_asset_upsert，引用 ${copiedDir} 内路径）；`,
      `3. 创建章节（chapter_create）并编排片段（shot_batch_upsert，含分镜列表 subShots 与按品牌 promptTargets）。注意：**1 个章节 = 1 条完整独立成片视频（例如短剧 1 集；若是单条完整短片/广告/MV，整部作品只建 1 个章节），严禁把单条视频内部的幕次/段落（第一幕/第二幕、Act 1/2/3）拆成多个章节**，内部幕次请用同一个章节下片段的 sceneTag 标注；`,
      `4. 完成后调用 refresh_ui（workId="${workId}", switchView:true）刷新 MTNode 界面。`,
    ].join("\n");

    const activateCreatedWork = async (project) => {
      closeModal();
      state.project = C().normalizeWork(project);
      state.chapterId = (state.project.chapters[0] && state.project.chapters[0].id) || "";
      state.selectedShotId = (state.project.chapters[0] && state.project.chapters[0].shots[0] && state.project.chapters[0].shots[0].id) || "";
      state.tab = "global";
      state.globalMode = "dashboard";
      await refreshProjects();
      await loadProject(state.project.id);
    };

    const draw = () => {
      const bd = el("div", "dr-col");
      const seg = el("div", "dr-seg");
      const bCreate = el("button", tab === "create" ? "on" : "", "新建作品");
      const bImport = el("button", tab === "import" ? "on" : "", "导入项目文件夹");
      bCreate.type = bImport.type = "button";
      bCreate.onclick = () => { tab = "create"; draw(); };
      bImport.onclick = () => { tab = "import"; draw(); };
      seg.append(bCreate, bImport);
      bd.appendChild(seg);

      if (tab === "create") {
        bd.appendChild(el("div", "dr-lbl", "作品名称"));
        const nm = el("input", "dr-input");
        nm.placeholder = "例如：深海迷踪 / 品牌年度短片";
        nm.value = nameVal;
        nm.oninput = () => { nameVal = nm.value; };
        bd.appendChild(nm);

        bd.appendChild(el("div", "dr-lbl", "目标项目文件夹（必填，建议使用独立新目录）"));
        const tRow = el("div", "dr-row-nw");
        const tInp = el("input", "dr-input");
        tInp.style.flex = "1";
        tInp.placeholder = "选择或新建独立的项目文件夹…";
        tInp.value = targetDirVal;
        tInp.oninput = () => { targetDirVal = tInp.value.trim(); };
        const tBtn = el("button", "dr-btn sm", "选择文件夹");
        tBtn.type = "button";
        tBtn.onclick = async () => {
          const pick = await api().directorPickDir({ title: "指定新建作品的项目文件夹（建议新建空目录）" });
          if (pick && !pick.canceled && pick.path) { targetDirVal = pick.path; tInp.value = targetDirVal; }
        };
        tRow.append(tInp, tBtn);
        bd.appendChild(tRow);
        bd.appendChild(el("div", "dr-mu", "作品索引、文档与镜像文件将同步至该目录，避免污染其他原目录。"));

        bd.appendChild(el("div", "dr-lbl", "一句话梗概（可选）"));
        const lg = ST() && ST().createAutoTextarea
          ? ST().createAutoTextarea("dr-textarea sm dr-auto-ta", { rows: 2, value: loglineVal, placeholder: "用一句话概括核心故事、卖点或视觉方向…" })
          : el("textarea", "dr-textarea sm dr-auto-ta");
        lg.rows = 2;
        lg.placeholder = "用一句话概括核心故事、卖点或视觉方向…";
        lg.value = loglineVal;
        lg.oninput = () => { loglineVal = lg.value; };
        bd.appendChild(lg);

        bd.appendChild(el("div", "dr-lbl", "作品模板"));
        const tplSel = el("select", "dr-select");
        C().PROJECT_TEMPLATES.forEach((t) => {
          const o = el("option", "", `${t.name} — ${t.desc}`);
          o.value = t.id;
          if (tplVal === t.id) o.selected = true;
          tplSel.appendChild(o);
        });
        tplSel.onchange = () => { tplVal = tplSel.value; };
        bd.appendChild(tplSel);

        const row = el("div", "dr-row");
        const arSel = el("select", "dr-select");
        ["16:9", "9:16", "1:1", "21:9"].forEach((r) => { const o = el("option", "", r); o.value = r; if (arVal === r) o.selected = true; arSel.appendChild(o); });
        arSel.onchange = () => { arVal = arSel.value; };
        const fpsSel = el("select", "dr-select");
        ["24", "25", "30"].forEach((f) => { const o = el("option", "", f + " fps"); o.value = f; if (String(fpsVal) === f) o.selected = true; fpsSel.appendChild(o); });
        fpsSel.onchange = () => { fpsVal = Number(fpsSel.value); };
        const covBtn = el("button", "dr-btn sm", "选择封面图（可选）");
        covBtn.type = "button";
        const covLbl = el("span", "dr-mu", pendingCoverPath ? pendingCoverPath.split(/[\\/]/).pop() : "未选择");
        covBtn.onclick = async () => {
          const pick = await api().directorPickFile({ title: "选择作品封面", filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp"] }] });
          if (pick && !pick.canceled && pick.path) {
            pendingCoverPath = pick.path;
            covLbl.textContent = pick.path.split(/[\\/]/).pop();
          }
        };
        row.append(el("span", "dr-mu", "画幅"), arSel, el("span", "dr-mu", "帧率"), fpsSel, covBtn, covLbl);
        bd.appendChild(row);

        openModal("新建作品", bd, [
          { label: "取消", onClick: closeModal },
          {
            label: "创建作品",
            primary: true,
            onClick: async () => {
              if (busy) return;
              const targetDir = targetDirVal.trim();
              if (!targetDir) { notify("请先指定目标项目文件夹", "warn"); return; }
              busy = true;
              try {
                const name = nameVal.trim() || "未命名作品";
                const work = C().createStarterWork(tplVal, name, {
                  logline: loglineVal.trim(),
                  aspectRatio: arVal,
                  fps: Number(fpsVal),
                  workspaceDir: targetDir,
                });
                const cr = await api().directorCreateProject(work);
                if (!cr || !cr.ok) { notify((cr && cr.error) || "创建失败", "err"); return; }
                if (pendingCoverPath) {
                  const imp = await api().directorImportMedia({ projectId: cr.project.id, srcPath: pendingCoverPath, category: "cover" });
                  if (imp && imp.ok) {
                    cr.project.dashboard = Object.assign(C().createDefaultDashboard(cr.project.dashboard), { coverPath: imp.path, showCover: true });
                    await api().directorSaveProject(cr.project);
                  }
                }
                await activateCreatedWork(cr.project);
                notify("已创建作品：" + name, "ok");
              } finally {
                busy = false;
              }
            },
          },
        ], { wide: true });
        return;
      }

      // 导入项目文件夹 Tab
      bd.appendChild(el("div", "dr-lbl", "源项目文件夹（只读读取，不会修改或污染原目录）"));
      const sRow = el("div", "dr-row-nw");
      const sInp = el("input", "dr-input");
      sInp.style.flex = "1";
      sInp.placeholder = "选择要导入的源项目文件夹…";
      sInp.value = sourceDirVal;
      sInp.onchange = async () => {
        sourceDirVal = sInp.value.trim();
        if (!sourceDirVal) { inspectInfo = null; draw(); return; }
        const r = await api().directorInspectFolder({ dir: sourceDirVal });
        inspectInfo = r && r.ok ? r : { ok: false, error: (r && r.error) || "检查目录失败" };
        if (inspectInfo.ok && !nameVal.trim()) nameVal = inspectInfo.workName || "";
        draw();
      };
      const sBtn = el("button", "dr-btn sm", "选择源目录");
      sBtn.type = "button";
      sBtn.onclick = async () => {
        const pick = await api().directorPickDir({ title: "选择要导入的源项目文件夹" });
        if (!pick || pick.canceled || !pick.path) return;
        sourceDirVal = pick.path;
        const r = await api().directorInspectFolder({ dir: sourceDirVal });
        inspectInfo = r && r.ok ? r : { ok: false, error: (r && r.error) || "检查目录失败" };
        if (inspectInfo.ok && !nameVal.trim()) nameVal = inspectInfo.workName || "";
        draw();
      };
      sRow.append(sInp, sBtn);
      bd.appendChild(sRow);

      if (inspectInfo) {
        if (!inspectInfo.ok) {
          const card = el("div", "dr-import-card is-warn", `⚠ ${inspectInfo.error || "无法识别源目录"}`);
          bd.appendChild(card);
        } else if (inspectInfo.isDirectorFormat) {
          const card = el("div", "dr-import-card is-ok",
            `✓ 检测到 MTNode 导演台格式作品（${inspectInfo.workName || "未命名"} · ${inspectInfo.chapterCount || 0} 章节 · 共 ${inspectInfo.fileCount || 0} 个文件），全量拷贝后可直接创建。`);
          bd.appendChild(card);
        } else {
          const card = el("div", "dr-import-card is-warn",
            `⚠ 该目录不是 MTNode 导演台格式（共 ${inspectInfo.fileCount || 0} 个文件）。将全量拷贝到独立新目录后，建议交由本地 Agent 或第三方 Agent 自动整理并创建作品。`);
          bd.appendChild(card);
        }
      }

      bd.appendChild(el("div", "dr-lbl", "新建目标项目文件夹（必填，禁止与源目录相同或嵌套）"));
      const tRow = el("div", "dr-row-nw");
      const tInp = el("input", "dr-input");
      tInp.style.flex = "1";
      tInp.placeholder = "请选择一个新的独立空文件夹作为拷贝目标…";
      tInp.value = targetDirVal;
      tInp.oninput = () => { targetDirVal = tInp.value.trim(); };
      const tBtn = el("button", "dr-btn sm", "选择目标目录");
      tBtn.type = "button";
      tBtn.onclick = async () => {
        const pick = await api().directorPickDir({ title: "选择独立的新目标项目文件夹（全量拷贝至此）" });
        if (pick && !pick.canceled && pick.path) { targetDirVal = pick.path; tInp.value = targetDirVal; }
      };
      tRow.append(tInp, tBtn);
      bd.appendChild(tRow);
      bd.appendChild(el("div", "dr-mu", "安全机制：源文件夹全部内容会被完整拷贝到目标目录，不直接引用原目录文件，避免污染原项目。"));

      bd.appendChild(el("div", "dr-lbl", "作品名称（可选，默认取源目录作品名）"));
      const nm = el("input", "dr-input");
      nm.placeholder = (inspectInfo && inspectInfo.workName) || "例如：算力终战";
      nm.value = nameVal;
      nm.oninput = () => { nameVal = nm.value; };
      bd.appendChild(nm);

      const doImport = async (mode, agentDispatch) => {
        if (busy) return;
        if (!sourceDirVal.trim()) { notify("请先选择源项目文件夹", "warn"); return; }
        if (!targetDirVal.trim()) { notify("请先指定独立的新目标项目文件夹", "warn"); return; }
        busy = true;
        try {
          notify("正在全量拷贝项目文件到独立新目录…", "ok");
          const r = await api().directorImportFolder({
            sourceDir: sourceDirVal.trim(),
            targetDir: targetDirVal.trim(),
            name: nameVal.trim() || undefined,
            mode,
            template: tplVal,
            aspectRatio: arVal,
            fps: Number(fpsVal),
          });
          if (!r || !r.ok) {
            notify((r && r.error) || "导入项目文件夹失败", "err");
            return;
          }
          await activateCreatedWork(r.project);
          if (agentDispatch === "local") {
            const prompt = buildAgentPromptForCopiedDir(r.workId, r.targetDir, r.project.name);
            if (typeof agentSessionSend === "function") {
              agentSessionSend(prompt);
              notify(`已拷贝 ${r.copiedFiles || 0} 个文件并派发给本地 Agent 创建`, "ok");
            } else if (typeof appClipboardWrite === "function") {
              appClipboardWrite(prompt);
              notify(`已拷贝 ${r.copiedFiles || 0} 个文件并复制 Agent 指令`, "ok");
            }
          } else if (agentDispatch === "third_party") {
            const prompt = buildAgentPromptForCopiedDir(r.workId, r.targetDir, r.project.name);
            if (ST() && ST().showMcpPromptPopover) {
              ST().showMcpPromptPopover({ title: "导入作品 MCP 创建指令", text: prompt, notify });
            } else if (typeof appClipboardWrite === "function") {
              appClipboardWrite(prompt);
              notify(`已拷贝 ${r.copiedFiles || 0} 个文件至新目录，并复制第三方 Agent 指令`, "ok");
            }
          } else {
            notify(`已全量拷贝 ${r.copiedFiles || 0} 个文件并直接导入作品：${r.project.name}`, "ok");
          }
        } finally {
          busy = false;
        }
      };

      const btns = [{ label: "取消", onClick: closeModal }];
      if (inspectInfo && inspectInfo.ok && inspectInfo.isDirectorFormat) {
        btns.push({
          label: "拷贝并直接创建作品",
          primary: true,
          onClick: () => doImport("auto", ""),
        });
      } else {
        btns.push({
          label: "拷贝并复制第三方 Agent 指令",
          onClick: () => doImport("copy_only", "third_party"),
        });
        btns.push({
          label: "拷贝并由本地 Agent 创建",
          primary: true,
          onClick: () => doImport("copy_only", "local"),
        });
      }
      openModal("导入项目文件夹", bd, btns, { wide: true });
    };

    draw();
  }

  function openActivateGlobalModal() {
    const ch = curChapter();
    const w = state.project;
    if (!ch || !w) return;
    const docIds = new Set(ch.activatedGlobalDocIds || []);
    const astIds = new Set(ch.activatedGlobalAssetIds || []);

    const bd = el("div", "dr-col");
    bd.appendChild(el("div", "dr-lbl", "激活全局文档到本章节（铁律文档激活后可自动注入提示词）"));
    if (!(w.global.docs || []).length) bd.appendChild(el("div", "dr-mu", "全局暂无文档。"));
    (w.global.docs || []).forEach((d) => {
      const l = el("label", "dr-row");
      const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = docIds.has(d.id);
      cb.onchange = () => { if (cb.checked) docIds.add(d.id); else docIds.delete(d.id); };
      l.append(cb, el("span", "", d.title), el("span", d.category === "iron_rules" ? "dr-chip er" : "dr-chip", (C().GLOBAL_DOC_CATS.find((c) => c.id === d.category) || {}).label || d.category));
      bd.appendChild(l);
    });

    bd.appendChild(el("div", "dr-lbl", "激活全局素材到本章节（激活后即可在右侧筛选并引用到分镜）"));
    if (!(w.global.assets || []).length) bd.appendChild(el("div", "dr-mu", "全局暂无素材。"));
    (w.global.assets || []).forEach((a) => {
      const l = el("label", "dr-row");
      const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = astIds.has(a.id);
      cb.onchange = () => { if (cb.checked) astIds.add(a.id); else astIds.delete(a.id); };
      l.append(cb, el("span", "", a.name), el("span", "dr-chip", `@${a.handle || a.name}`));
      bd.appendChild(l);
    });

    openModal(`激活全局资产 → ${ch.title}`, bd, [
      {
        label: "全部激活",
        onClick: () => {
          ch.activatedGlobalDocIds = (w.global.docs || []).map((d) => d.id);
          ch.activatedGlobalAssetIds = (w.global.assets || []).map((a) => a.id);
          saveProject();
          closeModal();
          render();
          notify("已激活全部全局文档与素材", "ok");
        },
      },
      { label: "取消", onClick: closeModal },
      {
        label: "保存激活",
        primary: true,
        onClick: () => {
          ch.activatedGlobalDocIds = Array.from(docIds);
          ch.activatedGlobalAssetIds = Array.from(astIds);
          saveProject();
          closeModal();
          render();
          notify("章节激活列表已更新", "ok");
        },
      },
    ]);
  }

  /* ── Hover 预览卡 & @联想补全 ───────────────────────────────────────────── */
  function hideHoverCard() {
    if (state.hoverEl && state.hoverEl.parentNode) state.hoverEl.parentNode.removeChild(state.hoverEl);
    state.hoverEl = null;
  }

  function showHoverCard(asset, x, y, isReferenced, opts) {
    hideHoverCard();
    if (!asset) return;
    const o = opts && typeof opts === "object" ? opts : {};
    const card = el("div", "dr-hover-card");
    const kindMeta = (C().ASSET_KINDS || []).find((k) => k.id === asset.kind) || {};
    const dom = typeof C().mediaDomainOfAsset === "function" ? C().mediaDomainOfAsset(asset) : "image";
    const head = el("div", "dr-hover-head");
    head.appendChild(el("span", "", o.badgeText ? `${o.badgeText} · @${asset.handle || asset.name}` : `@${asset.handle || asset.name}`));
    const tags = el("div", "dr-hover-head-tags");
    tags.appendChild(el("span", "dr-chip", o.kindLabel || kindMeta.label || (dom === "video" ? "视频" : dom === "audio" ? "音频" : asset.kind || "素材")));
    const stCls = o.statusTone === "er" ? "dr-chip er" : o.statusTone === "wa" ? "dr-chip wa" : o.statusTone === "ok" ? "dr-chip ok" : (isReferenced ? "dr-chip ok" : "dr-chip wa");
    tags.appendChild(el("span", stCls, o.statusText || (isReferenced ? "已引用" : "未引用")));
    head.appendChild(tags);
    card.appendChild(head);

    const tp = o.overridePath || C().assetThumbPathOf(asset) || asset.mediaPath || "";
    const isImg = tp && /\.(png|jpe?g|webp|bmp|gif|avif|svg)$/i.test(tp);
    const isVid = tp && /\.(mp4|webm|mov|mkv|m4v|avi)$/i.test(tp);
    const isAud = tp && /\.(mp3|wav|m4a|ogg|flac|aac)$/i.test(tp);
    if (isImg) {
      const img = document.createElement("img");
      img.className = "dr-hover-img";
      img.alt = asset.name || asset.handle || "";
      img.src = mediaUrlOf(tp);
      img.onerror = () => {
        try { img.replaceWith(createThumbImg(tp, { edge: 320 })); } catch (_) {}
      };
      card.appendChild(img);
    } else if (isVid) {
      const vid = document.createElement("video");
      vid.className = "dr-hover-video";
      vid.src = mediaUrlOf(tp);
      vid.muted = true;
      vid.playsInline = true;
      vid.preload = "metadata";
      card.appendChild(vid);
    } else if (isAud) {
      const ap = asset.audioProfile || {};
      const roleLbl = ((C().AUDIO_ROLES || []).find((r) => r.id === (typeof C().audioRoleOfAsset === "function" ? C().audioRoleOfAsset(asset) : "")) || {}).label || "音频";
      const meta = [roleLbl, ap.voiceName || ap.style || ap.category || ""].filter(Boolean).join(" · ");
      if (meta) card.appendChild(el("div", "dr-mu", meta));
    }

    const scopeText = o.scopeText || (asset._source === "global" ? "全局素材" : "本章素材");
    const desc = String(asset.appearancePrompt || asset.description || "").trim();
    card.appendChild(el("div", "dr-mu", `${scopeText}${desc ? " · " + desc.slice(0, 140) + (desc.length > 140 ? "…" : "") : ""}`));
    if (tp) card.appendChild(el("div", "dr-hover-path", tp));

    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    card.style.left = `${Math.max(8, Math.min((x || 0) + 14, vw - 296))}px`;
    card.style.top = `${Math.max(8, Math.min((y || 0) + 14, vh - 240))}px`;
    document.body.appendChild(card);
    state.hoverEl = card;
  }

  /* 逐段命中 @引用 token（对齐画布 vpeHitAtSpan：同步滚动 + getClientRects + 2px 容差） */
  function hitRefSpan(hl, ta, clientX, clientY) {
    if (!hl) return null;
    if (ta && typeof ta.scrollTop === "number" && hl.scrollTop !== ta.scrollTop) hl.scrollTop = ta.scrollTop;
    if (ta && typeof ta.scrollLeft === "number" && hl.scrollLeft !== ta.scrollLeft) hl.scrollLeft = ta.scrollLeft;
    const spans = hl.querySelectorAll(".dr-tok-ref[data-asset-id], .dr-tok-ref[data-first-frame='1'], .dr-tok-ref[data-aligned='1']");
    let bestFuzzy = null;
    let bestDist = Infinity;
    for (const sp of spans) {
      if (!sp || !sp.dataset) continue;
      if (!sp.dataset.assetId && sp.dataset.firstFrame !== "1" && sp.dataset.aligned !== "1") continue;
      const rects = typeof sp.getClientRects === "function" ? Array.from(sp.getClientRects()) : [sp.getBoundingClientRect()];
      for (const r of rects) {
        if (!r || r.width <= 0 || r.height <= 0) continue;
        if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) return sp;
        if (clientX >= r.left - 2 && clientX <= r.right + 2 && clientY >= r.top - 2 && clientY <= r.bottom + 2) {
          const dx = clientX < r.left ? r.left - clientX : clientX > r.right ? clientX - r.right : 0;
          const dy = clientY < r.top ? r.top - clientY : clientY > r.bottom ? clientY - r.bottom : 0;
          const dist = dx * dx + dy * dy;
          if (dist < bestDist) { bestDist = dist; bestFuzzy = sp; }
        }
      }
    }
    return bestFuzzy;
  }

  function bindPromptRefHover(ta, hl, effAssets, shot, chapter) {
    if (!ta || !hl) return;
    ta.addEventListener("mousemove", (e) => {
      const hit = hitRefSpan(hl, ta, e.clientX, e.clientY);
      if (hit && hit.dataset.firstFrame === "1") {
        const ds = hit.dataset;
        const isPrevTail = ds.prevTail === "1";
        const srcCode = ds.sourceShot || "";
        const fp = ds.previewPath || "";
        const slotTag = ds.slotTag || ("@" + (ds.handle || "图1"));
        const hasVid = ds.prevHasVideo === "1";
        const desc = isPrevTail
          ? (fp
              ? `生成时将使用 ${srcCode || "上一片段"} 的尾帧作为本片段首帧。`
              : hasVid
                ? `已衔接 ${srcCode || "上一片段"} 尾帧，生成时自动抽取该视频尾帧作为首帧。`
                : `已勾选衔接上一片段尾帧，但${srcCode ? " " + srcCode : "前序片段"} 尚无视频/尾帧。`)
          : (fp ? "本片段首帧参考图。" : "本片段首帧参考图尚未就绪。");
        showHoverCard(
          {
            kind: "video_frame",
            name: ds.previewName || (isPrevTail ? "上一片段尾帧" : "首帧参考"),
            handle: ds.previewHandle || (isPrevTail ? "上一镜尾帧" : "首帧"),
            mediaPath: fp,
            description: desc,
          },
          e.clientX,
          e.clientY,
          true,
          {
            overridePath: fp,
            badgeText: slotTag,
            kindLabel: isPrevTail ? "首帧衔接" : "视频首帧",
            statusText: fp ? (isPrevTail ? "尾帧已就绪" : "已就绪") : (hasVid ? "待抽尾帧" : "尚无视频"),
            statusTone: fp ? "ok" : (hasVid ? "wa" : "er"),
            scopeText: isPrevTail ? "前序片段尾帧" : "本片段首帧",
          },
        );
        return;
      }
      if (hit && hit.dataset.aligned === "1") {
        const ds = hit.dataset;
        showHoverCard(
          {
            name: ds.previewName || "剪辑台对轨音频",
            handle: ds.previewHandle || "对轨音频",
            kind: "audio",
            description: "将在提交生成时按当前片段时间区间精确截取混音传入。",
            _source: "chapter",
          },
          e.clientX,
          e.clientY,
          true,
          {
            badgeText: ds.slotTag || "@音频1",
            kindLabel: "对轨音频",
            statusText: "已绑定",
            statusTone: "ok",
            scopeText: "剪辑台音频轨",
          },
        );
        return;
      }
      if (hit && hit.dataset.assetId) {
        const ast = (effAssets || []).find((a) => a && a.id === hit.dataset.assetId);
        if (ast) {
          const refKey = hit.dataset.refId || hit.dataset.variant || "";
          let picked = null;
          let isRef = false;
          if (refKey && typeof C().resolveAssetRefItem === "function") {
            picked = C().resolveAssetRefItem(ast, refKey);
            isRef = C().shotIsRefActive(shot, ast.id, refKey, ast);
          } else {
            const refsFor = (shot && Array.isArray(shot.refs) ? shot.refs : []).filter((r) => r && r.assetId === ast.id);
            if (refsFor.length === 1 && typeof C().resolveAssetRefItem === "function") {
              picked = C().resolveAssetRefItem(ast, refsFor[0].refId || refsFor[0].variant || "");
            }
            isRef = C().shotIsRefActive(shot, ast.id);
          }
          const baseBadge = picked && picked.refToken ? picked.refToken : (picked && (picked.label || picked.subKey)) || "";
          const slotTag = hit.dataset.slotTag || "";
          const badgeText = slotTag ? (baseBadge ? `${slotTag} · ${baseBadge}` : slotTag) : baseBadge;
          showHoverCard(
            ast,
            e.clientX,
            e.clientY,
            isRef,
            picked && picked.path ? { overridePath: picked.path, badgeText } : (badgeText ? { badgeText } : undefined),
          );
          return;
        }
      }
      hideHoverCard();
    });
    ta.addEventListener("mouseleave", hideHoverCard);
    ta.addEventListener("scroll", hideHoverCard);
  }

  function hideAcPop() {
    if (state.acEl && state.acEl.parentNode) state.acEl.parentNode.removeChild(state.acEl);
    state.acEl = null;
    state.acItems = [];
  }

  function measureAcCaretLine(ta, atIdx) {
    if (typeof window.caretXY === "function") {
      try {
        const p = window.caretXY(ta, atIdx);
        if (p && typeof p.x === "number" && typeof p.y === "number") {
          const lineH = p.lineH || 20;
          return {
            x: p.x,
            top: typeof p.top === "number" ? p.top : (p.y - lineH),
            bottom: typeof p.bottom === "number" ? p.bottom : p.y,
            lineH,
          };
        }
      } catch (_) {}
    }
    const r = ta.getBoundingClientRect();
    const cs = getComputedStyle(ta);
    const kx = ta.offsetWidth > 0 ? r.width / ta.offsetWidth : 1;
    const ky = ta.offsetHeight > 0 ? r.height / ta.offsetHeight : 1;
    const mirror = document.createElement("div");
    mirror.style.cssText =
      "position:absolute;visibility:hidden;box-sizing:border-box;white-space:pre-wrap;" +
      `word-break:${cs.wordBreak};overflow-wrap:${cs.overflowWrap};` +
      `font-family:${cs.fontFamily};font-size:${cs.fontSize};line-height:${cs.lineHeight};` +
      `padding:${cs.paddingTop} ${cs.paddingRight} ${cs.paddingBottom} ${cs.paddingLeft};` +
      `width:${ta.clientWidth}px;letter-spacing:${cs.letterSpacing};tab-size:${cs.tabSize || "4"};`;
    mirror.textContent = String(ta.value || "").slice(0, Math.max(0, atIdx == null ? (ta.selectionStart || 0) : atIdx));
    const span = document.createElement("span");
    span.textContent = "|";
    mirror.appendChild(span);
    document.body.appendChild(mirror);
    const bl = parseFloat(cs.borderLeftWidth) || 0;
    const bt = parseFloat(cs.borderTopWidth) || 0;
    const lineH = span.offsetHeight || parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) || 12) * 1.4;
    const lx = span.offsetLeft + bl - (ta.scrollLeft || 0);
    const lyTop = span.offsetTop + bt - (ta.scrollTop || 0);
    const lyBot = lyTop + lineH;
    mirror.remove();
    return {
      x: r.left + lx * kx,
      top: r.top + lyTop * ky,
      bottom: r.top + lyBot * ky,
      lineH: lineH * ky,
    };
  }

  function placeAcPopForTextarea(popEl, ta, atIdx) {
    if (!popEl || !ta) return;
    const r = ta.getBoundingClientRect();
    const pos = measureAcCaretLine(ta, atIdx);
    const GAP = 6;
    const MARGIN = 8;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const lineTop = Math.max(r.top, Math.min(r.bottom, pos.top));
    const lineBottom = Math.max(lineTop, Math.min(r.bottom, pos.bottom));
    const spaceBelow = Math.max(0, vh - lineBottom - GAP - MARGIN);
    const spaceAbove = Math.max(0, lineTop - GAP - MARGIN);

    popEl.style.maxHeight = "220px";
    popEl.style.maxWidth = "420px";
    popEl.style.visibility = "hidden";
    popEl.style.display = "block";
    const actualW = popEl.offsetWidth || 260;
    const rawH = popEl.offsetHeight || 180;
    const placeBelow = spaceBelow >= rawH || spaceBelow >= spaceAbove;
    const maxH = Math.max(96, Math.min(220, placeBelow ? spaceBelow : spaceAbove));
    popEl.style.maxHeight = `${maxH}px`;
    const actualH = popEl.offsetHeight || Math.min(rawH, maxH);
    const topPx = placeBelow
      ? Math.max(lineBottom + GAP, MARGIN)
      : Math.max(MARGIN, lineTop - GAP - actualH);
    popEl.style.left = `${Math.max(MARGIN, Math.min(pos.x, vw - actualW - MARGIN))}px`;
    popEl.style.top = `${topPx}px`;
    popEl.style.visibility = "";
  }

  function handleAcPopKeydown(e, ta, shot, onCommit) {
    if (!state.acEl || !state.acItems.length) return false;
    if (e.key === "Escape") {
      hideAcPop();
      e.preventDefault();
      return true;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const len = state.acItems.length;
      const step = e.key === "ArrowDown" ? 1 : -1;
      state.acIndex = ((state.acIndex || 0) + step + len) % len;
      const nodes = state.acEl.querySelectorAll(".dr-ac-item");
      nodes.forEach((n, idx) => n.classList.toggle("on", idx === state.acIndex));
      const cur = nodes[state.acIndex];
      if (cur && typeof cur.scrollIntoView === "function") cur.scrollIntoView({ block: "nearest" });
      return true;
    }
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      insertAtHandle(ta, shot, state.acItems[state.acIndex] || state.acItems[0], onCommit);
      hideAcPop();
      return true;
    }
    return false;
  }

  function showAcPop(ta, query, effAssets, shot, onCommit) {
    const q = String(query || "").toLowerCase();
    const cands = [];
    for (const a of (effAssets || [])) {
      if (!a) continue;
      const baseHandle = String(a.handle || a.name || "").trim().replace(/^@+/, "");
      const refList = (typeof C().listAssetRefTokens === "function") ? C().listAssetRefTokens(a) : [];
      if (refList.length > 1) {
        for (const rt of refList) {
          const tok = rt.token || ("@" + baseHandle);
          const subLbl = rt.isPrimary ? `主图 · ${rt.label}` : rt.label;
          cands.push({
            asset: a,
            refItem: rt.item,
            refId: rt.refId || "",
            variant: rt.isPrimary ? "" : (rt.label || rt.subKey || ""),
            token: tok,
            isPrimary: !!rt.isPrimary,
            subLabel: subLbl,
            searchKey: `${tok} ${rt.subToken || ""} ${a.name || ""} ${baseHandle} ${rt.label || ""} ${rt.handle || ""}`.toLowerCase(),
          });
        }
      } else {
        const tok = "@" + baseHandle;
        cands.push({
          asset: a,
          refItem: refList[0] ? refList[0].item : null,
          refId: refList[0] ? (refList[0].refId || "") : "",
          variant: "",
          token: tok,
          isPrimary: true,
          subLabel: a.name || "",
          searchKey: `${tok} ${a.name || ""} ${baseHandle}`.toLowerCase(),
        });
      }
    }
    const items = cands.filter((c) => !q || c.searchKey.includes(q)).slice(0, 12);
    if (!items.length) { hideAcPop(); return; }
    state.acItems = items;
    state.acIndex = 0;
    if (!state.acEl) {
      state.acEl = el("div", "dr-ac-pop");
      document.body.appendChild(state.acEl);
    }
    state.acEl.innerHTML = "";
    items.forEach((cand, idx) => {
      const a = cand.asset;
      const it = el("div", "dr-ac-item" + (idx === state.acIndex ? " on" : ""));
      const tokEl = el("span", "dr-mono", cand.token);
      tokEl.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:210px;";
      const subEl = el("span", "dr-mu", cand.subLabel);
      subEl.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";
      it.title = `${cand.token}\n${cand.subLabel}`;
      it.append(el("span", "dr-chip", a._source === "global" ? "全" : "章"), tokEl, subEl);
      it.onmousedown = (ev) => {
        ev.preventDefault();
        insertAtHandle(ta, shot, cand, onCommit);
        hideAcPop();
      };
      state.acEl.appendChild(it);
    });
    const atIdx = Math.max(0, (ta.selectionStart || 0) - String(query || "").length - 1);
    placeAcPopForTextarea(state.acEl, ta, atIdx);
  }

  function insertAtHandle(ta, shot, assetOrCand, onCommit) {
    const isCand = assetOrCand && assetOrCand.asset && typeof assetOrCand.asset === "object";
    const asset = isCand ? assetOrCand.asset : assetOrCand;
    if (!asset) return;
    const refId = isCand ? String(assetOrCand.refId || "") : "";
    const variant = isCand ? String(assetOrCand.variant || "") : "";
    const rawTok = isCand && assetOrCand.token ? String(assetOrCand.token) : ("@" + (asset.handle || asset.name));
    const token = rawTok.startsWith("@") ? rawTok : ("@" + rawTok);
    const pos = ta.selectionStart || 0;
    const before = ta.value.slice(0, pos).replace(/@[^\s@]*$/, "");
    const after = ta.value.slice(pos);
    const ins = token + " ";
    ta.value = before + ins + after;
    if (typeof onCommit === "function") {
      onCommit(ta.value);
    } else {
      shot.promptText = ta.value;
      shot.visualPrompt = ta.value;
    }
    if (!Array.isArray(shot.refs)) shot.refs = [];
    const activeCheckKey = refId || variant || "";
    const alreadyActive = (activeCheckKey || (isCand && assetOrCand.isPrimary))
      ? C().shotIsRefActive(shot, asset.id, activeCheckKey, asset)
      : C().shotIsRefActive(shot, asset.id);
    if (!alreadyActive) {
      shot.refs.push({
        assetId: asset.id,
        source: asset._source || "global",
        role: C().defaultRefRoleForAsset(asset),
        refId,
        variant,
      });
    }
    saveProject(true);
    ta.focus();
    ta.selectionStart = ta.selectionEnd = before.length + ins.length;
    render();
  }

  function refTokenDataAttrs(tok) {
    return (
      ` data-handle="${escHtml(tok.handle || "")}"` +
      ` data-asset-id="${escHtml(tok.assetId || "")}"` +
      ` data-ref-id="${escHtml(tok.refId || "")}"` +
      ` data-variant="${escHtml(tok.variant || "")}"` +
      ` data-slot-tag="${escHtml(tok.slotTag || "")}"` +
      ` data-slot-role="${escHtml(tok.slotRole || "")}"` +
      ` data-first-frame="${tok.isFirstFrame ? "1" : ""}"` +
      ` data-prev-tail="${tok.isPrevTail ? "1" : ""}"` +
      ` data-aligned="${tok.isAlignedAudio ? "1" : ""}"` +
      ` data-preview-path="${escHtml(tok.previewPath || "")}"` +
      ` data-preview-name="${escHtml(tok.previewName || "")}"` +
      ` data-preview-handle="${escHtml(tok.previewHandle || "")}"` +
      ` data-source-shot="${escHtml(tok.sourceShotCode || "")}"` +
      ` data-prev-ready="${tok.prevTailReady ? "1" : ""}"` +
      ` data-prev-has-video="${tok.prevTailHasVideo ? "1" : ""}"`
    );
  }

  /* ── 结构化代码高亮分镜提示词编辑器 ───────────────────────────────────── */
  function buildHighlightedHtml(text, effAssets, shot, chapter) {
    const tokens = C().tokenizeStructuredPrompt(text, effAssets, shot, chapter);
    let html = "";
    for (const tok of tokens) {
      const txt = escHtml(tok.text);
      if (tok.type === "section_tag") html += `<span class="dr-tok-tag">${txt}</span>`;
      else if (tok.type === "time_seg") html += `<span class="dr-tok-time">${txt}</span>`;
      else if (tok.type === "asset_ref") {
        const cls = !tok.resolved ? "dr-tok-ref missing" : tok.referenced ? "dr-tok-ref" : "dr-tok-ref unlinked";
        html += `<span class="${cls}"${refTokenDataAttrs(tok)}>${txt}</span>`;
      } else if (tok.type === "camera_kw") html += `<span class="dr-tok-cam">${txt}</span>`;
      else if (tok.type === "audio_kw") html += `<span class="dr-tok-aud">${txt}</span>`;
      else if (tok.type === "rule_kw") html += `<span class="dr-tok-rule">${txt}</span>`;
      else html += txt;
    }
    if (String(text || "").endsWith("\n")) html += " ";
    return html;
  }

  function buildPseudoDescHtml(text, effAssets, shot, chapter) {
    const tokens = C().tokenizePseudoShotDesc(text, effAssets, shot, chapter);
    let html = "";
    for (const tk of tokens) {
      if (tk.type === "nl") html += "\n";
      else if (tk.type === "comment") html += `<span class="dr-tok-cmt">${escHtml(tk.text)}</span>`;
      else if (tk.type === "kw") html += `<span class="dr-tok-kw">${escHtml(tk.text)}</span>`;
      else if (tk.type === "time") html += `<span class="dr-tok-time">${escHtml(tk.text)}</span>`;
      else if (tk.type === "camera") html += `<span class="dr-tok-cam">${escHtml(tk.text)}</span>`;
      else if (tk.type === "str") html += `<span class="dr-tok-str">${escHtml(tk.text)}</span>`;
      else if (tk.type === "ref") {
        const cls = tk.resolved ? (tk.referenced ? "dr-tok-ref" : "dr-tok-ref unlinked") : "dr-tok-ref broken";
        html += `<span class="${cls}"${refTokenDataAttrs(tk)}>${escHtml(tk.text)}</span>`;
      } else html += escHtml(tk.text);
    }
    return html + "\n";
  }

  function renderShotDescEditor(shot, _work, chapter, effAssets) {
    const wrap = el("div", "dr-pe-wrap");
    const stage = el("div", "dr-pe-stage");
    stage.style.minHeight = "110px";
    const hl = el("div", "dr-pe-hl");
    const ta = document.createElement("textarea");
    ta.className = "dr-pe-ta";
    ta.spellcheck = false;
    ta.placeholder = "编写与模型品牌无关的通用分镜剧情：交代本段起承转合、主体动作、情绪节拍与 @素材引用…";
    ta.value = shot.storyDesc || "";
    hl.innerHTML = buildPseudoDescHtml(ta.value, effAssets, shot, chapter);
    const commitStory = (v) => { shot.storyDesc = v; };

    ta.addEventListener("scroll", () => { hl.scrollTop = ta.scrollTop; hl.scrollLeft = ta.scrollLeft; hideAcPop(); });
    ta.addEventListener("input", () => {
      shot.storyDesc = ta.value;
      hl.innerHTML = buildPseudoDescHtml(ta.value, effAssets, shot, chapter);
      saveProject(true);
      const pos = ta.selectionStart || 0;
      const m = ta.value.slice(0, pos).match(/@([^\s@]{0,48})$/);
      if (m) showAcPop(ta, m[1], effAssets, shot, commitStory);
      else hideAcPop();
    });
    ta.addEventListener("blur", () => { setTimeout(hideAcPop, 180); });
    ta.addEventListener("keydown", (e) => {
      handleAcPopKeydown(e, ta, shot, commitStory);
    });
    bindPromptRefHover(ta, hl, effAssets, shot, chapter);
    stage.append(hl, ta);
    wrap.appendChild(stage);
    return wrap;
  }

  function renderSubShotCardEditor(subShot, segShot, _work, chapter, effAssets) {
    const wrap = el("div", "dr-pe-wrap dr-subshot-pe");
    const stage = el("div", "dr-pe-stage dr-subshot-stage");
    const hl = el("div", "dr-pe-hl");
    const ta = document.createElement("textarea");
    ta.className = "dr-pe-ta";
    ta.spellcheck = false;
    ta.placeholder = "分镜画面动作、构图与 @引用…";
    ta.value = subShot.description || "";
    hl.innerHTML = buildPseudoDescHtml(ta.value, effAssets, segShot, chapter);
    const commitSub = (v) => { subShot.description = v; };

    ta.addEventListener("scroll", () => { hl.scrollTop = ta.scrollTop; hl.scrollLeft = ta.scrollLeft; hideAcPop(); });
    ta.addEventListener("input", () => {
      subShot.description = ta.value;
      hl.innerHTML = buildPseudoDescHtml(ta.value, effAssets, segShot, chapter);
      saveProject(true);
      const pos = ta.selectionStart || 0;
      const m = ta.value.slice(0, pos).match(/@([^\s@]{0,48})$/);
      if (m) showAcPop(ta, m[1], effAssets, segShot, commitSub);
      else hideAcPop();
    });
    ta.addEventListener("blur", () => { setTimeout(hideAcPop, 180); });
    ta.addEventListener("keydown", (e) => {
      handleAcPopKeydown(e, ta, segShot, commitSub);
    });
    bindPromptRefHover(ta, hl, effAssets, segShot, chapter);
    stage.append(hl, ta);
    wrap.appendChild(stage);
    return wrap;
  }

  function renderPromptEditor(shot, work, chapter, effAssets, activeTargetArg) {
    const wrap = el("div", "dr-pe-wrap");
    const fps = Number(work.look && work.look.fps) || 24;
    const tb = el("div", "dr-pe-toolbar");
    const activeTarget = activeTargetArg !== undefined
      ? activeTargetArg
      : (Array.isArray(shot.promptTargets)
        ? shot.promptTargets.find((t) => t.targetId === shot.activePromptTargetId && t.category === "video") || null
        : null);
    const hasVideoTarget = !!(activeTarget && activeTarget.category === "video");

    const covChip = el("span", "dr-chip", "");
    const unusedRefChip = el("span", "dr-chip wa", "");
    unusedRefChip.style.display = "none";
    const alignBtn = el("button", "dr-btn xs", "");
    alignBtn.type = "button";
    alignBtn.style.display = "none";

    const polishBtn = el("button", "dr-btn xs cyan", "AI 润色");
    polishBtn.type = "button";
    polishBtn.title = "打开视频提示词编辑器（Skill 自检 / @引用预览 / 批注与 Diff）";
    polishBtn.onclick = async () => {
      if (typeof window.openVideoPromptEditor === "function") {
        const vn = shot.videoNode || {};
        const vNode = {
          id: "dr_vpe_" + shot.id,
          kind: "proc_video",
          title: `${shot.code}${shot.title ? " · " + shot.title : ""}`,
          prompt: String(hasVideoTarget ? (activeTarget.prompt || "") : (shot.promptText || "")),
          negativePrompt: String(hasVideoTarget ? (activeTarget.negativePrompt || "") : (shot.negativePrompt || "")),
          providerId: vn.providerId || "",
          model: vn.model || "",
          videoDuration: Number(shot.durationSec) || 5,
          videoRatio: vn.ratio || (work.look && work.look.aspectRatio) || "16:9",
          videoResolution: vn.resolution || "1080P",
          videoPromptReview: shot.videoPromptReview && typeof shot.videoPromptReview === "object"
            ? C().clone(shot.videoPromptReview)
            : null,
        };
        const buildRefCandidates = () => {
          const out = [];
          const seen = new Set();
          const pushCand = (title, ast, refId) => {
            const t = String(title || "").trim().replace(/^@+/, "");
            if (!t || seen.has(t.toLowerCase())) return;
            seen.add(t.toLowerCase());
            const dom = typeof C().mediaDomainOfAsset === "function" ? C().mediaDomainOfAsset(ast) : "image";
            out.push({
              id: ast.id + ":" + (refId || t),
              title: t,
              kind: dom === "video" ? "input_video" : dom === "audio" ? "input_audio" : "input_image",
              __directorAsset: ast,
            });
          };
          (effAssets || []).forEach((a) => {
            if (!a) return;
            const h = String(a.handle || a.name || "").trim().replace(/^@+/, "");
            pushCand(h, a);
            if (typeof C().listAssetRefTokens === "function") {
              const rts = C().listAssetRefTokens(a);
              if (rts.length > 1) {
                rts.forEach((rt) => {
                  if (rt.token) pushCand(rt.token, a, rt.refId);
                });
              }
            }
            // 同步投放短编号前缀（如 S01_border_forest_calm -> S01）
            const prefixM = /^([A-Za-z0-9]+)[_·\-\s]/.exec(h);
            if (prefixM && prefixM[1].length >= 2) pushCand(prefixM[1], a);
            if (a.name && a.name !== h) pushCand(a.name, a);
          });
          // 动态衔接候选：生成时自动提取上一镜视频尾帧作为本镜首帧（默认不自动接）
          out.push({
            id: "__prev_tail_dynamic__",
            title: "上一镜尾帧",
            kind: "input_image",
            __isPrevTailDynamic: true,
          });
          return out;
        };
        const hostAdapter = {
          workspaceDir: String(work.workspaceDir || ""),
          getRefCandidates: buildRefCandidates,
          resolveAtPreview: (tokenText) => {
            const key = String(tokenText || "").trim().replace(/^@+/, "");
            if (!key) return null;
            if (typeof C().hasPrevTailPromptToken === "function" && C().hasPrevTailPromptToken("@" + key)) {
              const dep = typeof C().detectShotPrevTailDependency === "function"
                ? C().detectShotPrevTailDependency(shot, chapter)
                : null;
              return {
                kind: "image",
                kindLabel: "动态首帧衔接",
                title: "@上一镜尾帧",
                path: (dep && dep.existingLastFramePath) || "",
                url: (dep && dep.existingLastFramePath) ? mediaUrlOf(dep.existingLastFramePath) : "",
                excerpt: dep && dep.sourceShotCode
                  ? `生成时自动取 ${dep.sourceShotCode} 的视频尾帧作为首帧。批量并发时将提示改为串行生成或取消首帧参考。`
                  : "生成时自动提取上一镜视频尾帧作为首帧（默认不自动连接）。批量并发时将提示改为串行生成或取消首帧参考。",
              };
            }
            const rh = typeof C().findAssetRefByToken === "function" ? C().findAssetRefByToken(key, effAssets, shot, chapter) : null;
            if (rh && rh.isFirstFrame) {
              const fp = rh.previewPath || "";
              const isPrevTail = !!rh.isPrevTail;
              const srcCode = rh.sourceShotCode || "";
              const slotTag = rh.slotTag || "@图1";
              return {
                kind: "image",
                kindLabel: isPrevTail ? "首帧衔接" : "视频首帧",
                title: `${slotTag} · ${rh.previewName || (isPrevTail ? "上一片段尾帧" : "首帧参考")}`,
                path: fp,
                url: fp ? mediaUrlOf(fp) : "",
                excerpt: isPrevTail
                  ? (fp
                      ? `生成时将使用 ${srcCode || "上一片段"} 的尾帧作为本片段首帧。`
                      : rh.prevTailHasVideo
                        ? `已衔接 ${srcCode || "上一片段"} 尾帧，生成时自动抽取该视频尾帧作为首帧。`
                        : `已勾选衔接上一片段尾帧，但${srcCode ? " " + srcCode : "前序片段"} 尚无视频/尾帧。`)
                  : "本片段首帧参考图。",
              };
            }
            if (rh && rh.isAlignedAudio) {
              return {
                kind: "audio",
                kindLabel: "对轨音频",
                title: `${rh.slotTag || "@音频1"} · ${rh.previewName || "剪辑台对轨音频"}`,
                path: "",
                url: "",
                excerpt: "将在提交生成时按当前片段时间区间精确截取混音传入。",
              };
            }
            const ast = (rh && rh.asset) || C().findAssetByHandle(key, effAssets, shot, chapter);
            if (!ast) return null;
            const picked = (rh && (rh.refId || rh.variant) && typeof C().resolveAssetRefItem === "function")
              ? C().resolveAssetRefItem(ast, rh.refId || rh.variant)
              : null;
            const thumb = (picked && picked.path) || C().assetThumbPathOf(ast) || ast.mediaPath || "";
            const isImg = thumb && /\.(png|jpe?g|webp|bmp|gif|avif|svg)$/i.test(thumb);
            const isVid = thumb && /\.(mp4|webm|mov|mkv|m4v|avi)$/i.test(thumb);
            const isAud = thumb && /\.(mp3|wav|m4a|ogg|flac|aac)$/i.test(thumb);
            const isRef = (rh && rh.isSubRef)
              ? C().shotIsRefActive(shot, ast.id, rh.refId || rh.variant, ast)
              : C().shotIsRefActive(shot, ast.id);
            const kindMeta = (C().ASSET_KINDS || []).find((k) => k.id === ast.kind) || {};
            return {
              kind: isImg ? "image" : isVid ? "video" : isAud ? "audio" : "text",
              kindLabel: `${kindMeta.label || "素材"} · ${isRef ? "已引用" : "未引用"}`,
              title: (picked && picked.refToken) || ast.handle || ast.name || key,
              path: thumb,
              url: thumb ? mediaUrlOf(thumb) : "",
              excerpt: String(ast.appearancePrompt || ast.description || "").slice(0, 320),
            };
          },
          onSave: (savedNode) => {
            const nextText = String(savedNode.prompt || "");
            const nextNeg = String(savedNode.negativePrompt || "");
            const prevP = String(shot.promptText || "");
            shot.promptText = nextText;
            shot.visualPrompt = nextText;
            shot.negativePrompt = nextNeg;
            if (savedNode.videoPromptReview && typeof savedNode.videoPromptReview === "object") {
              shot.videoPromptReview = C().clone(savedNode.videoPromptReview);
            }
            if (activeTarget) {
              activeTarget.prompt = nextText;
              activeTarget.negativePrompt = nextNeg;
              activeTarget.source = "local_ai";
              activeTarget.updatedAt = C().nowIso();
            }
            markShotPromptChangedInUi(shot, prevP, nextText);
            saveProject();
            render();
          },
        };
        await saveProjectNow();
        await window.openVideoPromptEditor(vNode, { hostAdapter });
        return;
      }
      notify("正在调用文本模型润色…", "ok");
      const prevPolishP = String(shot.promptText || "");
      const r = await E().polishShotPromptWithAi(shot, work);
      if (!r || !r.ok) { notify((r && r.error) || "润色失败", "err"); return; }
      shot.promptText = r.text;
      shot.visualPrompt = r.text;
      markShotPromptChangedInUi(shot, prevPolishP, r.text);
      saveProject();
      render();
    };

    const compBtn = el("button", "dr-btn xs cyan dr-gen-preview-btn", "生成视频");
    compBtn.type = "button";
    tagGenPreviewBtn(compBtn, "inline", shot, work, "预览本次视频生成的全部参数与提示词并确认生成");
    compBtn.onclick = () => openVideoGenPreviewModal(shot, work, chapter, effAssets);

    tb.append(covChip, unusedRefChip, alignBtn, polishBtn, compBtn);
    wrap.appendChild(tb);

    // 未引用参考图实时提醒条（仅存在已绑定但未在提示词中引用的参考图时显示）
    const unusedBar = el("div", "dr-pe-unused-bar");
    unusedBar.style.display = "none";
    wrap.appendChild(unusedBar);

    // 同步双层高亮编辑区
    const stage = el("div", "dr-pe-stage");
    const hl = el("div", "dr-pe-hl");
    const ta = document.createElement("textarea");
    ta.className = "dr-pe-ta";
    ta.spellcheck = false;
    ta.placeholder = "输入结构化分镜提示词：支持 <标签>、【块】、[0s-3s] / 镜头1 · 2.50秒（60帧）、@素材引用 与铁律高亮…";
    ta.value = hasVideoTarget ? String(activeTarget.prompt || "") : String(shot.promptText || "");
    let origPromptText = ta.value;
    hl.innerHTML = buildHighlightedHtml(ta.value, effAssets, shot, chapter);
    const commitPrompt = (v) => {
      if (hasVideoTarget) {
        activeTarget.prompt = v;
        activeTarget.source = "manual";
        activeTarget.updatedAt = C().nowIso();
      }
      shot.promptText = v;
      shot.visualPrompt = v;
    };

    const updateCoverage = () => {
      const rep = C().parsePromptSegments(ta.value, shot.durationSec, fps);
      covChip.className = rep.status === "complete" ? "dr-chip ok" : rep.status === "none" ? "dr-chip" : rep.status === "overflow" ? "dr-chip er" : "dr-chip wa";
      covChip.textContent =
        rep.status === "complete"
          ? `覆盖 100%`
          : rep.status === "none"
            ? "未识别时间段"
            : rep.status === "overflow"
              ? `溢出 +${rep.overflowSec}s`
              : `覆盖 ${rep.coveragePct}%`;
      covChip.title = `${rep.coveredSec.toFixed(1)}s / ${rep.targetDurationSec.toFixed(1)}s (${rep.totalFrames}f @ ${fps}fps)`;
      if (rep.totalParsedSec > 0 && Math.abs(rep.totalParsedSec - rep.targetDurationSec) > 0.1) {
        alignBtn.style.display = "";
        alignBtn.textContent = `对齐 ${rep.totalParsedSec.toFixed(1)}s`;
        alignBtn.onclick = () => {
          shot.durationSec = rep.totalParsedSec;
          if (shot.videoNode) shot.videoNode.duration = rep.totalParsedSec;
          saveProject();
          render();
        };
      } else {
        alignBtn.style.display = "none";
      }
    };
    const updateRefUsage = () => {
      if (typeof C().findUnusedShotRefs !== "function") {
        unusedRefChip.style.display = "none";
        unusedBar.style.display = "none";
        return;
      }
      const rep = C().findUnusedShotRefs(shot, ta.value, effAssets, chapter);
      const list = rep && Array.isArray(rep.unused) ? rep.unused : [];
      if (!list.length) {
        unusedRefChip.style.display = "none";
        unusedBar.style.display = "none";
        unusedBar.innerHTML = "";
        return;
      }
      unusedRefChip.style.display = "";
      unusedRefChip.textContent = `⚠ ${list.length} 张参考图未引用`;
      unusedRefChip.title = `以下已绑定参考图未在提示词中出现：\n${list.map((u) => `${u.tag} ${u.refToken}（${u.label}）`).join("\n")}`;

      unusedBar.style.display = "";
      unusedBar.innerHTML = "";
      const head = el("span", "dr-pe-unused-lbl", "⚠ 未在提示词引用的参考图：");
      unusedBar.appendChild(head);
      list.forEach((u) => {
        const pill = el("span", "dr-pe-unused-pill");
        pill.title = `${u.tag} · ${u.refToken}\n点击插入到提示词末尾，点 ✕ 取消绑定`;
        const ins = el("button", "dr-pe-unused-ins", `+ ${u.refToken}`);
        ins.type = "button";
        ins.onclick = () => {
          const cur = String(ta.value || "");
          const next = (cur && !/\s$/.test(cur) ? cur + " " : cur) + u.refToken + " ";
          ta.value = next;
          commitPrompt(next);
          hl.innerHTML = buildHighlightedHtml(next, effAssets, shot, chapter);
          updateCoverage();
          updateRefUsage();
          saveProject(true);
          ta.focus();
        };
        const rm = el("button", "dr-pe-unused-rm", "✕");
        rm.type = "button";
        rm.title = `从当前片段移除此参考图绑定（${u.label}）`;
        rm.onclick = () => {
          shot.refs = (shot.refs || []).filter((r) => r !== u.ref);
          saveProject();
          render();
        };
        pill.append(ins, rm);
        unusedBar.appendChild(pill);
      });
    };
    updateCoverage();
    updateRefUsage();

    ta.addEventListener("scroll", () => { hl.scrollTop = ta.scrollTop; hl.scrollLeft = ta.scrollLeft; hideAcPop(); });
    ta.addEventListener("input", () => {
      commitPrompt(ta.value);
      hl.innerHTML = buildHighlightedHtml(ta.value, effAssets, shot, chapter);
      updateCoverage();
      updateRefUsage();
      saveProject(true);
      const pos = ta.selectionStart || 0;
      const m = ta.value.slice(0, pos).match(/@([^\s@]{0,48})$/);
      if (m) showAcPop(ta, m[1], effAssets, shot, commitPrompt);
      else hideAcPop();
    });
    ta.addEventListener("blur", () => {
      setTimeout(hideAcPop, 180);
      if (ta.value !== origPromptText) {
        const res = markShotPromptChangedInUi(shot, origPromptText, ta.value);
        origPromptText = ta.value;
        if (res && res.changed) {
          saveProject(true);
          syncShotReviewCardDom(shot);
        }
      }
    });
    ta.addEventListener("keydown", (e) => {
      handleAcPopKeydown(e, ta, shot, commitPrompt);
    });
    bindPromptRefHover(ta, hl, effAssets, shot, chapter);

    stage.append(hl, ta);
    wrap.append(stage);
    return wrap;
  }

  /* ── 反向提示词输入（双向同步 vn / shot / active video target）────────── */
  function renderVideoNegativePromptField(shot, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const vn = shot.videoNode || (shot.videoNode = C().createDefaultVideoNode({}, state.project && state.project.look));
    const activeVidTargetAlways = Array.isArray(shot.promptTargets)
      ? shot.promptTargets.find((t) => t && t.targetId === shot.activePromptTargetId && t.category === "video") || null
      : null;
    const negWrapAlways = el("div", "dr-col-xs");
    negWrapAlways.style.marginTop = o.marginTop || "8px";
    const negLblRow = el("div", "dr-row dr-between");
    negLblRow.appendChild(el("span", "dr-lbl", "反向提示词（Negative Prompt）"));
    negLblRow.appendChild(el("span", "dr-mu", "原生声音默认开启，可在此限制旁白/配乐/文字水印/闪烁"));
    negWrapAlways.appendChild(negLblRow);
    const curNegVal = String(
      vn.negativePrompt ||
      (activeVidTargetAlways && activeVidTargetAlways.negativePrompt) ||
      shot.negativePrompt ||
      "",
    );
    const negTaAlways = ST() && ST().createAutoTextarea
      ? ST().createAutoTextarea("dr-textarea sm dr-auto-ta", {
          rows: 2,
          value: curNegVal,
          placeholder: "例如：无旁白、无背景配乐、无文字水印、避免肢体畸变与画面闪烁…",
        })
      : el("textarea", "dr-textarea sm dr-auto-ta");
    negTaAlways.rows = 2;
    negTaAlways.dataset.drVideoNeg = "1";
    negTaAlways.value = curNegVal;
    negTaAlways.placeholder = "例如：无旁白、无背景配乐、无文字水印、避免肢体畸变与画面闪烁…";
    negTaAlways.oninput = () => {
      const next = negTaAlways.value;
      vn.negativePrompt = next;
      shot.negativePrompt = next;
      if (activeVidTargetAlways) activeVidTargetAlways.negativePrompt = next;
      saveProject(true);
    };
    negWrapAlways.appendChild(negTaAlways);
    return negWrapAlways;
  }

  /* ── 视频生成只读预览：引用解析、蓝色高亮与 Hover 预览卡 ────────────────── */
  const VGP_REF_RE = /@([^\s@，。！？；：、“”‘’（）()\[\],.;:!?"'<>【】|]{1,64})/g;

  function resolvePreviewRefToken(rawHandle, allAssets, shot, submitImages, refTagMap) {
    const handle = String(rawHandle || "").trim().replace(/^@+/, "");
    // 1. 优先命中 HappyWan 编译槽位映射（@图N / @视频N / @音频N）
    if (refTagMap && typeof refTagMap === "object") {
      const idxM = /^(?:图|图片|image|img|参考图|参考)\s*(\d+)$/i.exec(handle);
      const vidM = /^(?:视频|video)\s*(\d+)$/i.exec(handle);
      const audM = /^(?:音频|audio)\s*(\d+)$/i.exec(handle);
      const tagKey = idxM ? `@图${idxM[1]}` : vidM ? `@视频${vidM[1]}` : audM ? `@音频${audM[1]}` : "";
      const b = tagKey && refTagMap[tagKey];
      if (b) {
        const ast = b.assetId ? (allAssets || []).find((a) => a && a.id === b.assetId) || null : null;
        return {
          handle: b.handle || handle,
          badgeText: b.refToken ? `${b.tag} · ${b.refToken}` : (b.tag || tagKey),
          variant: b.variant || "",
          refId: b.refId || "",
          kind: b.kind || "image",
          asset: ast,
          name: b.name || (ast && ast.name) || handle,
          refImg: b.path && !/^aligned:\/\//i.test(b.path) ? b.path : (ast ? C().assetThumbPathOf(ast) || ast.mediaPath || "" : ""),
          isAlignedAudio: !!b.isAlignedAudio,
          isFirstFrame: b.role === "first_frame",
        };
      }
    }
    const rh = typeof C().findAssetRefByToken === "function" ? C().findAssetRefByToken(handle, allAssets, shot) : null;
    const asset = (rh && rh.asset) || (handle ? (C().findAssetByHandle(handle, allAssets, shot) || null) : null);
    const refRec = (!rh || !rh.isSubRef) && asset && shot && Array.isArray(shot.refs)
      ? shot.refs.find((r) => r && r.assetId === asset.id)
      : null;
    const wantKey = (rh && rh.isSubRef) ? (rh.refId || rh.variant || "") : (refRec ? (refRec.refId || refRec.variant || "") : "");
    const picked = asset && typeof C().resolveAssetRefItem === "function"
      ? C().resolveAssetRefItem(asset, wantKey)
      : null;
    let refImg = (picked && picked.path) || (asset ? (C().assetThumbPathOf(asset) || asset.mediaPath || "") : "");
    if (!refImg && Array.isArray(submitImages) && submitImages.length) {
      const idxM = /^(?:图|图片|image|img|参考|参考图)\s*(\d+)$/i.exec(handle);
      if (idxM) {
        const idx = Number(idxM[1]) - 1;
        if (idx >= 0 && submitImages[idx]) refImg = submitImages[idx];
      }
    }
    return {
      handle,
      badgeText: (picked && picked.refToken) || (picked && picked.label) || "",
      variant: (picked && picked.label) || (refRec && refRec.variant) || "",
      refId: (picked && picked.id) || (refRec && refRec.refId) || "",
      asset,
      refImg,
    };
  }

  function buildPreviewPromptHtml(text, allAssets, shot, submitImages, refTagMap) {
    const src = String(text || "");
    if (!src) return "";
    const mkSpan = (rawText, info) => {
      const missingCls = !info.asset && !info.refImg && !info.isAlignedAudio ? " is-missing" : "";
      return `<span class="dr-vgp-ref${missingCls}" data-handle="${escHtml(info.handle)}" data-badge="${escHtml(info.badgeText || "")}" data-asset-id="${escHtml(info.asset ? info.asset.id : "")}" data-ref-id="${escHtml(info.refId || "")}" data-variant="${escHtml(info.variant || "")}" data-ref-img="${escHtml(info.refImg || "")}" data-aligned="${info.isAlignedAudio ? "1" : ""}" data-first-frame="${info.isFirstFrame ? "1" : ""}" data-ref-name="${escHtml(info.name || "")}">${escHtml(rawText)}</span>`;
    };
    const wrapRefs = (chunk) => {
      const re = new RegExp(VGP_REF_RE.source, "g");
      let out = "";
      let last = 0;
      let m;
      while ((m = re.exec(chunk))) {
        if (!m[0]) break;
        if (m.index > last) out += escHtml(chunk.slice(last, m.index));
        out += mkSpan(m[0], resolvePreviewRefToken(m[1], allAssets, shot, submitImages, refTagMap));
        last = m.index + m[0].length;
      }
      if (last < chunk.length) out += escHtml(chunk.slice(last));
      return out;
    };
    const tokens = C().tokenizeStructuredPrompt(src, allAssets, shot);
    let html = "";
    for (const tok of tokens) {
      if (tok.type === "asset_ref") {
        html += mkSpan(tok.text, resolvePreviewRefToken(tok.handle || tok.text, allAssets, shot, submitImages, refTagMap));
      } else if (tok.type === "section_tag") {
        html += `<span class="dr-tok-tag">${wrapRefs(tok.text)}</span>`;
      } else if (tok.type === "time_seg") {
        html += `<span class="dr-tok-time">${wrapRefs(tok.text)}</span>`;
      } else if (tok.type === "camera_kw") {
        html += `<span class="dr-tok-cam">${wrapRefs(tok.text)}</span>`;
      } else if (tok.type === "audio_kw") {
        html += `<span class="dr-tok-aud">${wrapRefs(tok.text)}</span>`;
      } else if (tok.type === "rule_kw") {
        html += `<span class="dr-tok-rule">${wrapRefs(tok.text)}</span>`;
      } else {
        html += wrapRefs(tok.text);
      }
    }
    return html;
  }

  function bindPreviewRefHover(containerEl, allAssets, shot, submitImages, refTagMap) {
    if (!containerEl) return;
    const findAstForEl = (sp) => {
      const ds = sp.dataset || {};
      const aid = ds.assetId || "";
      const handle = ds.handle || "";
      let ast = aid ? (allAssets || []).find((a) => a && a.id === aid) : null;
      if (!ast && handle && !ds.aligned && ds.firstFrame !== "1") ast = C().findAssetByHandle(handle, allAssets, shot) || null;
      return {
        ast,
        handle,
        badgeText: ds.badge || "",
        refImg: ds.refImg || "",
        isAligned: ds.aligned === "1",
        refName: ds.refName || "",
      };
    };
    const showFor = (sp, ev) => {
      const { ast, handle, badgeText, refImg, isAligned, refName } = findAstForEl(sp);
      if (isAligned) {
        showHoverCard({ name: refName || "剪辑台对轨音频", handle: handle || "音频1", kind: "audio", description: "将在提交生成时按当前片段时间区间精确截取混音传入", _source: "chapter" }, ev.clientX, ev.clientY, true, { badgeText: badgeText || "@音频1" });
        return;
      }
      if (ast) {
        showHoverCard(ast, ev.clientX, ev.clientY, C().shotIsRefActive(shot, ast.id), { overridePath: refImg || "", badgeText });
        return;
      }
      if (refImg) {
        showHoverCard({ name: refName || handle || "参考图", handle: handle || "ref", kind: "scene", mediaPath: refImg, _source: "chapter" }, ev.clientX, ev.clientY, true, { overridePath: refImg, badgeText });
        return;
      }
      hideHoverCard();
    };
    containerEl.addEventListener("mousemove", (ev) => {
      const sp = ev.target && ev.target.closest ? ev.target.closest(".dr-vgp-ref") : null;
      if (!sp || !containerEl.contains(sp)) { hideHoverCard(); return; }
      showFor(sp, ev);
    });
    containerEl.addEventListener("mouseleave", hideHoverCard);
    containerEl.addEventListener("scroll", hideHoverCard);
    containerEl.addEventListener("click", (ev) => {
      const sp = ev.target && ev.target.closest ? ev.target.closest(".dr-vgp-ref") : null;
      if (!sp || !containerEl.contains(sp)) return;
      const { ast, refImg } = findAstForEl(sp);
      const fp = refImg || (ast && (C().assetThumbPathOf(ast) || ast.mediaPath)) || "";
      if (!fp || /^aligned:\/\//i.test(fp)) return;
      if (ST() && typeof ST().peekMediaFile === "function") ST().peekMediaFile(fp, state.project, notify);
      else if (typeof openFilePeek === "function") openFilePeek(fp);
    });
  }

  function openVideoGenPreviewModal(shot, work, chapter, effAssets) {
    if (!shot) return;
    const w = work || state.project || {};
    const ch = chapter || curChapter() || null;
    const assetMap = new Map();
    const pushAst = (a, srcTag) => {
      if (!a || !a.id) return;
      if (!assetMap.has(a.id)) assetMap.set(a.id, a._source ? a : Object.assign({}, a, { _source: srcTag || "global" }));
    };
    (Array.isArray(effAssets) ? effAssets : []).forEach((a) => pushAst(a, a && a._source));
    ((w.global && w.global.assets) || []).forEach((a) => pushAst(a, "global"));
    ((ch && ch.assets) || []).forEach((a) => pushAst(a, "chapter"));
    const allAssets = Array.from(assetMap.values());

    const shotCopy = C().clone(shot);
    shotCopy.videoNode = Object.assign({}, C().createDefaultVideoNode({}, w.look), shotCopy.videoNode || {});
    shotCopy.videoNode.audio = true;
    const vn = shotCopy.videoNode;

    let brandNote = "默认提示词";
    if (typeof C().brandOfModel === "function" && typeof C().resolvePromptForBrand === "function") {
      const engBrand = C().brandOfModel(vn.model, vn.providerId, "video");
      const br = C().resolvePromptForBrand(shotCopy, engBrand, "video");
      if ((br.status === "exact" || br.status === "shared") && br.target && br.target.prompt) {
        shotCopy.promptText = br.target.prompt;
        shotCopy.visualPrompt = br.target.prompt;
        shotCopy.activePromptTargetId = br.target.targetId;
        brandNote = br.status === "exact"
          ? `${br.desiredBrand ? br.desiredBrand.label : br.target.label}（精确匹配）`
          : `共用 ${br.sharedFromBrand ? br.sharedFromBrand.label : br.target.label}（${br.familyLabel || "同类型"}）`;
      } else if (br && br.desiredBrand) {
        brandNote = `${br.desiredBrand.label}（未绑定专属词，回退当前文本）`;
      }
    }

    const previewPrevDep = typeof C().detectShotPrevTailDependency === "function"
      ? C().detectShotPrevTailDependency(shotCopy, ch)
      : null;
    const previewOverrideFirstFrame = (
      previewPrevDep &&
      previewPrevDep.enabled &&
      !String((shotCopy.continuity && shotCopy.continuity.startFramePath) || "").trim() &&
      previewPrevDep.existingLastFramePath
    )
      ? previewPrevDep.existingLastFramePath
      : "";
    const compiled = C().compileShotPrompt(
      shotCopy,
      w,
      ch,
      shotCopy.promptFormat,
      Object.assign(
        { includeAlignedAudio: !!vn.useAlignedAudioRef },
        previewOverrideFirstFrame ? { overrideFirstFrame: previewOverrideFirstFrame } : null,
      ),
    );
    const req = (E() && typeof E().buildShotVideoRequest === "function")
      ? E().buildShotVideoRequest(shotCopy, w, ch, compiled)
      : { videoOpts: {}, firstFrame: compiled.firstFrame || "", lastFrame: compiled.lastFrame || "", refImgs: compiled.refImages || [], refVids: compiled.refVideos || [], refAuds: compiled.refAudios || [], vn };
    const vo = req.videoOpts || {};

    const engineType = vn.engineType || "cloud";
    const provs = freshVideoProviders();
    const cfgProvs = (typeof S !== "undefined" && S && S.config && Array.isArray(S.config.providers)) ? S.config.providers : [];
    const targetProvId = vn.providerId || (w.look && w.look.defaultVideoProviderId) || "";
    let resolvedProv = null;
    let rawCfgProv = null;
    if (engineType === "cloud") {
      if (targetProvId) {
        resolvedProv = provs.find((p) => p && p.id === targetProvId) || null;
        rawCfgProv = resolvedProv
          ? cfgProvs.find((x) => x && x.id === resolvedProv.id) || resolvedProv._virtualProv || null
          : cfgProvs.find((p) => p && p.id === targetProvId) || null;
      } else {
        resolvedProv = provs.find((p) => p && p.healthy) || provs[0] || null;
        rawCfgProv = resolvedProv
          ? cfgProvs.find((x) => x && x.id === resolvedProv.id) || resolvedProv._virtualProv || null
          : null;
      }
    }
    const pType = String((resolvedProv && resolvedProv.type) || (rawCfgProv && rawCfgProv.type) || "").toLowerCase();
    const pChannel = String((rawCfgProv && (rawCfgProv.videoChannel || rawCfgProv.channel || rawCfgProv.jimengChannel)) || (resolvedProv && resolvedProv.channel) || "").toLowerCase();
    const isKlingMcp = pType === "video_kling_mcp";
    const isHappyWan =
      pType === "video_happywan" ||
      pType === "video_bailian_mcp" ||
      (typeof isHappywanLikeProvider === "function" && isHappywanLikeProvider(typeof S !== "undefined" && S ? S.config : null, rawCfgProv || resolvedProv, vn.model));
    const isMiniMaxMcp = pType === "video_minimax_mcp";
    const isMagi2 = pType === "video_magi2";
    const isJimengMcp = pType === "video_jimeng_mcp";
    const isUpdreamMcp = pType === "video_updream_mcp";
    const isGenericMcp =
      isMiniMaxMcp ||
      pType === "video_libtv_mcp" ||
      pType === "video_runninghub_mcp" ||
      pType === "video_vidu_mcp" ||
      pType === "video_tapnow_mcp";

    const useFirstLast = engineType === "cloud"
      ? (vo.mediaMode === "first_last")
      : (vn.h3Mode !== "r2v" && !!(req.firstFrame || req.lastFrame));
    const maxPreviewImgs = isHappyWan ? 50 : isMagi2 ? 20 : 12;
    const maxPreviewVids = isHappyWan ? 10 : isMagi2 ? 5 : 3;
    const maxPreviewAuds = isHappyWan ? 10 : isMagi2 ? 5 : 3;
    const submitImages = [];
    if (useFirstLast) {
      if (req.firstFrame) submitImages.push({ path: req.firstFrame, badge: "首帧" });
      if (req.lastFrame) submitImages.push({ path: req.lastFrame, badge: "尾帧" });
      if (!submitImages.length && (req.refImgs || []).length) submitImages.push({ path: req.refImgs[0], badge: "首帧" });
    } else {
      const binds = Array.isArray(compiled.refImageBindings) ? compiled.refImageBindings : [];
      (req.refImgs || []).slice(0, maxPreviewImgs).forEach((fp, i) => {
        const bd = binds[i];
        submitImages.push({
          path: fp,
          badge: (bd && bd.tag) || `@图${i + 1}`,
          assetId: (bd && bd.assetId) || "",
          refId: (bd && bd.refId) || "",
          variant: (bd && bd.variant) || "",
          handle: (bd && bd.handle) || "",
          refToken: (bd && bd.refToken) || "",
          name: (bd && bd.name) || "",
          unusedInPrompt: !!(bd && bd.usedInPrompt === false),
        });
      });
    }
    const submitImgPaths = submitImages.map((x) => x.path);
    const submitVids = useFirstLast ? [] : (req.refVids || []).slice(0, maxPreviewVids);
    const submitAuds = (useFirstLast && !vn.useAlignedAudioRef)
      ? []
      : (req.refAudios || []).filter((fp) => fp && !/^aligned:\/\//i.test(fp)).slice(0, maxPreviewAuds);
    const refTagMap = compiled.refTagMap || {};
    const alignedRes = (typeof C().resolveShotAlignedAudio === "function")
      ? C().resolveShotAlignedAudio(ch, shotCopy, { trackIds: Array.isArray(vn.alignedAudioTrackIds) ? vn.alignedAudioTrackIds : [] })
      : { ok: true, onTimeline: false, spanSource: "estimated", shotStartSec: 0, shotEndSec: Number(shotCopy.durationSec) || 5, shotDurationSec: Number(shotCopy.durationSec) || 5, availableTracks: [], items: [] };
    const alignedTrackNames = Array.isArray(vn.alignedAudioTrackIds) && vn.alignedAudioTrackIds.length
      ? alignedRes.availableTracks.filter((t) => vn.alignedAudioTrackIds.includes(t.id)).map((t) => t.name).join("、") || "指定音轨"
      : "全部音轨混音";

    const pathToAsset = new Map();
    allAssets.forEach((a) => {
      const tp = C().assetThumbPathOf(a) || a.mediaPath || "";
      if (tp && !pathToAsset.has(tp)) pathToAsset.set(tp, a);
      if (Array.isArray(a.refImages)) a.refImages.forEach((fp) => { if (fp && !pathToAsset.has(fp)) pathToAsset.set(fp, a); });
    });

    // 原始带 @引用 提示词（保留 @引用 以便蓝色高亮 & Hover 预览）
    const activeTarget = Array.isArray(shotCopy.promptTargets)
      ? (shotCopy.promptTargets.find((t) => t && t.targetId === shotCopy.activePromptTargetId && String(t.prompt || "").trim()) || null)
      : null;
    const rawFromShot = String((shotCopy.promptText !== undefined ? shotCopy.promptText : shotCopy.visualPrompt) || "").trim();
    let rawRefPrompt = String((shotCopy.compiledPromptOverride) || "").trim();
    if (!rawRefPrompt) {
      rawRefPrompt = activeTarget
        ? String(activeTarget.prompt).trim()
        : rawFromShot || String(shotCopy.storyDesc || "").trim();
    }

    const wrap = el("div", "dr-vgp-wrap");
    const activePreviewJobs = findActiveVideoGenJobs(shot.id, w.id);
    const previewNextTake = describeNextTakeForShot(shot, activePreviewJobs);
    const isRelayZeroBlocked = !!(engineType === "cloud" && resolvedProv && resolvedProv.isRelay && resolvedProv.zeroBalance);
    if (isRelayZeroBlocked) {
      const zeroWarn = el("div", "dr-vgp-warn is-running");
      zeroWarn.textContent = "⚠ MTNode 当前余额为 0，请充值后再生成视频。";
      wrap.appendChild(zeroWarn);
    }
    if (activePreviewJobs.length > 0) {
      const runningElapsed = formatGenElapsed(Date.now() - (Number(activePreviewJobs[0].startedAt) || Date.now()));
      const runWarn = el("div", "dr-vgp-warn is-running");
      runWarn.textContent = `⚠ 该片段当前已有 ${activePreviewJobs.length} 个视频任务正在生成中（已耗时 ${runningElapsed}）。再次提交会重复生成一个全新的并行任务（预计 ${previewNextTake.nextLabel}），完成后独立保存为新 Take，不会取消或覆盖进行中的任务，且会产生独立计费/算力消耗。`;
      wrap.appendChild(runWarn);
    }

    // 区块 1：视频生成配置参数（只读）
    const secCfg = el("div", "dr-vgp-sec");
    const cfgHd = el("div", "dr-vgp-sec-hd");
    cfgHd.append(
      el("span", "dr-lbl", "视频生成配置参数（只读）"),
      el("span", "dr-chip ok", engineType === "local_h3" ? "本地 H3" : engineType === "cloud_compute" ? "云算力 H3" : "云端视频模型"),
    );
    secCfg.appendChild(cfgHd);

    const grid = el("div", "dr-vgp-params");
    const addParam = (k, v, cls) => {
      const box = el("div", "dr-vgp-param");
      box.append(el("span", "dr-vgp-k", k), el("span", "dr-vgp-v" + (cls ? " " + cls : ""), String(v)));
      grid.appendChild(box);
    };

    const engLabel = engineType === "local_h3" ? "本地 MiniMax H3" : engineType === "cloud_compute" ? "云算力 H3" : "云端视频模型";
    addParam("执行引擎", engLabel);

    if (engineType === "cloud") {
      const provText = resolvedProv
        ? `${resolvedProv.name}${resolvedProv.healthy ? "（就绪）" : `（${resolvedProv.stateText || "未就绪"}）`}`
        : (targetProvId ? `指定服务商不可用（${targetProvId}）` : (rawCfgProv ? `${rawCfgProv.name || rawCfgProv.id}` : "未找到可用视频服务商"));
      addParam("服务商 / 通道", provText + (pChannel ? ` · ${pChannel}` : ""), !resolvedProv ? "is-warn" : "");
      const modelVal = vn.model || (resolvedProv && Array.isArray(resolvedProv.models) && resolvedProv.models[0]) || (rawCfgProv && rawCfgProv.defaultModel) || "（默认模型）";
      addParam("视频模型", modelVal, "dr-mono");
      const modeMap = { auto: "自动模式 (auto)", reference: "多参考 (reference)", first_last: "首尾帧 (first_last)" };
      addParam("输入模式", modeMap[vo.mediaMode || vn.mediaMode || "auto"] || String(vn.mediaMode || "auto"));
    } else {
      addParam("H3 模式", (vn.h3Mode || "fl2va") === "r2v" ? "R2V 多参考" : "FL2VA 首末帧");
      const wfObj = (state.h3Workflows || []).find((x) => x && x.id === vn.customWorkflowId);
      addParam("H3 工作流", wfObj ? (wfObj.title || wfObj.name || wfObj.id) : "内置工作流");
      addParam("采样步数 Steps", String(vn.steps || 20), "dr-mono");
      addParam("帧率 FPS", String(vn.fps || (w.look && w.look.fps) || 24), "dr-mono");
    }

    addParam("提示词适配品牌", brandNote);
    addParam("分辨率", isMagi2 ? "1080P（固定）" : String(vo.resolution || vn.resolution || "720P").toUpperCase(), "dr-mono");
    addParam("画幅比例", String(vo.ratio || vn.ratio || (w.look && w.look.aspectRatio) || "16:9"), "dr-mono");
    const durVal = vo.duration == null ? (vn.duration == null ? (shotCopy.durationSec || 5) : vn.duration) : vo.duration;
    addParam("视频时长", Number(durVal) < 0 ? "-1（模型自动）" : `${durVal} s`, "dr-mono");
    addParam("原生音频", "已开启");
    const alignedParamTxt = !vn.useAlignedAudioRef
      ? "未启用"
      : alignedRes.items.length
        ? `已启用（${alignedTrackNames} · ${alignedRes.shotStartSec.toFixed(1)}–${alignedRes.shotEndSec.toFixed(1)}s · ${alignedRes.items.length} 段${engineType !== "cloud" && (vn.h3Mode || "fl2va") !== "r2v" ? " · 需切 R2V" : ""}）`
        : "已启用（当前时段无对轨音频）";
    addParam("对轨音频参考", alignedParamTxt, vn.useAlignedAudioRef && !alignedRes.items.length ? "is-warn" : "");
    if (!isHappyWan) {
      addParam("Seed", Number(vn.seed) >= 0 ? String(vn.seed) : "-1（随机）", "dr-mono");
    }

    if (engineType === "cloud" && rawCfgProv && String(rawCfgProv.source || "") === "mtnode-relay" && typeof window.costRelayVideoQuote === "function") {
      const prevModelId = vn.model || (resolvedProv && Array.isArray(resolvedProv.models) && resolvedProv.models[0]) || "";
      const rq = window.costRelayVideoQuote(rawCfgProv, prevModelId, vo.resolution || vn.resolution || "720P", durVal);
      if (rq) {
        addParam("中转费率（区分分辨率）", rq.tierLine, "dr-mono");
        addParam(
          "本次预计费用",
          rq.estimateLine + (submitVids.length > 0 ? "（含参考视频秒数另计）" : ""),
          rq.insufficient ? "is-warn dr-mono" : "dr-mono",
        );
        addParam(
          "账户剩余余额",
          `${rq.balCoins} 鲸圆币（等价 ¥${rq.totalYuan.toFixed(2)}）${rq.insufficient ? " · 余额不足" : ""}`,
          rq.insufficient ? "is-warn dr-mono" : "dr-mono",
        );
      }
    }

    if (engineType === "cloud") {
      if (isKlingMcp) {
        addParam("MCP 工具路由", String(vn.klingToolMode || "auto"), "dr-mono");
        addParam("镜头类型", vn.shotType || "默认（不传）");
        addParam("动态范围 HDR", vn.klingHdr || "默认（SDR）");
        addParam("保留参考视频原声", vn.klingKeepOriginalSound ? "已开启" : "未开启");
      } else if (isHappyWan) {
        addParam("参考任务类型", String(vn.taskType || "auto"), "dr-mono");
        addParam("镜头类型", vn.shotType || "默认（不传）");
        addParam("输出封装", String(vn.outputFormat || "mp4"), "dr-mono");
        addParam("返回尾帧图", vn.returnLastFrame !== false ? "已开启" : "未开启");
        addParam("添加 AI 水印", vn.watermark ? "已开启" : "未开启");
      } else if (isMagi2) {
        addParam("提示词增强", vn.enhancePrompt ? "已开启" : "未开启");
      } else if (isJimengMcp) {
        if (pChannel === "ark" || pChannel === "ark_cli") {
          addParam("返回尾帧图", vn.returnLastFrame !== false ? "已开启" : "未开启");
          addParam("添加 AI 水印", vn.watermark ? "已开启" : "未开启");
          addParam("提示词增强", vn.enhancePrompt ? "已开启" : "未开启");
        } else if (pChannel === "remote_mcp") {
          addParam("添加 AI 水印", vn.watermark ? "已开启" : "未开启");
        }
      } else if (isUpdreamMcp) {
        addParam("CLI 透传说明", "仅透传公共参数与参考素材");
      } else if (isGenericMcp) {
        addParam("返回尾帧图", vn.returnLastFrame !== false ? "已开启" : "未开启");
        addParam("添加 AI 水印", vn.watermark ? "已开启" : "未开启");
        addParam("提示词增强", vn.enhancePrompt ? "已开启" : "未开启");
      } else if (C().formatExtraParamsJson(vn.extraParams)) {
        addParam("附加参数 JSON", C().formatExtraParamsJson(vn.extraParams), "dr-mono");
      }
    }
    secCfg.appendChild(grid);
    wrap.appendChild(secCfg);

    // 区块 2：参考图与参考素材（只读）
    const unusedImgs = useFirstLast ? [] : submitImages.filter((x) => x.unusedInPrompt);
    const secRefs = el("div", "dr-vgp-sec");
    const refsHd = el("div", "dr-vgp-sec-hd");
    const refsHdLt = el("div", "dr-row");
    refsHdLt.append(el("span", "dr-lbl", `参考图 (${submitImages.length})`));
    if (unusedImgs.length) {
      refsHdLt.append(el("span", "dr-chip wa", `⚠ ${unusedImgs.length} 张未在提示词引用`));
    }
    refsHd.append(
      refsHdLt,
      el("span", "dr-mu", submitImages.length ? "点击缩略图可查看大图预览" : "纯文本模式（无参考图）"),
    );
    secRefs.appendChild(refsHd);

    if (unusedImgs.length) {
      const warnBox = el("div", "dr-vgp-warn");
      const names = unusedImgs.map((u) => `${u.badge}${u.refToken ? `（${u.refToken}）` : ""}`).join("、");
      warnBox.textContent = `⚠ 以下已绑定的参考图未在当前提示词中引用，模型可能忽略或误用：${names}。建议在提示词中补写引用，或在右侧取消多余绑定。`;
      secRefs.appendChild(warnBox);
    }

    if (!submitImages.length) {
      secRefs.appendChild(el("div", "dr-mu", "无参考图（将以纯文本方式提交生成）"));
    } else {
      const refGrid = el("div", "dr-vgp-refs");
      submitImages.forEach(({ path: fp, badge, assetId, variant, handle, refToken, name, unusedInPrompt }) => {
        const ast = (assetId && allAssets.find((a) => a && a.id === assetId)) || pathToAsset.get(fp) || null;
        const baseName = String(fp || "").split(/[\\/]/).pop() || fp;
        const dispHandle = refToken || (handle ? `@${handle}` : (ast ? `@${ast.handle || ast.name}` : baseName));
        const card = el("div", "dr-vgp-ref-card" + (unusedInPrompt ? " is-unused" : ""));
        card.title = `${badge} · ${dispHandle}${variant ? " · " + variant : ""}${unusedInPrompt ? "\n⚠ 未在当前提示词中引用" : ""}\n${baseName}\n${fp}`;
        const thumb = el("div", "dr-vgp-ref-thumb");
        thumb.dataset.drPeekTrigger = "1";
        thumb.appendChild(createThumbImg(fp, { edge: 240, container: thumb, fallbackText: badge }));
        thumb.appendChild(el("span", "dr-vgp-ref-badge", badge));
        if (unusedInPrompt) {
          thumb.appendChild(el("span", "dr-vgp-ref-unused", "未引用"));
        }
        thumb.onclick = () => {
          if (ST() && typeof ST().peekMediaFile === "function") ST().peekMediaFile(fp, w, notify);
          else if (typeof openFilePeek === "function") openFilePeek(fp);
        };
        const meta = el("div", "dr-vgp-ref-meta");
        const nameEl = el("div", "dr-vgp-ref-name", dispHandle);
        nameEl.title = dispHandle;
        meta.appendChild(nameEl);
        meta.appendChild(el("div", "dr-mu dr-ellip", variant || (ast && ast.name && ast.name !== ast.handle ? ast.name : name || baseName)));
        card.append(thumb, meta);
        refGrid.appendChild(card);
      });
      secRefs.appendChild(refGrid);
    }
    if (compiled && compiled.prevTailDependency && compiled.prevTailDependency.enabled && !req.firstFrame) {
      const pDep = compiled.prevTailDependency;
      secRefs.appendChild(el(
        "div",
        "dr-chip " + (pDep.needsSourceVideo ? "er" : "wa"),
        pDep.sourceShotCode
          ? (pDep.needsSourceVideo
            ? `⚠ 引用上一镜尾帧，但 ${pDep.sourceShotCode} 尚无视频`
            : `⏳ 生成时自动提取 ${pDep.sourceShotCode} 视频尾帧作为首帧`)
          : "⚠ 引用上一镜尾帧，但当前无前序片段",
      ));
    }
    if (vn.useAlignedAudioRef) {
      const aCard = el("div", "dr-vgp-audio-card");
      const aHd = el("div", "dr-row dr-between");
      const aTitle = el("div", "dr-row");
      aTitle.append(
        el("span", "dr-lbl", "对轨音频参考（可试听）"),
        el("span", "dr-chip ok dr-mono", `${alignedRes.shotStartSec.toFixed(2)}s – ${alignedRes.shotEndSec.toFixed(2)}s (${alignedRes.shotDurationSec.toFixed(2)}s)`),
        el("span", "dr-chip", alignedRes.onTimeline ? "按剪辑台入轨区间" : "按片段顺延推算"),
      );
      if (engineType !== "cloud" && (vn.h3Mode || "fl2va") !== "r2v") {
        aTitle.appendChild(el("span", "dr-chip wa", "H3 需切至 R2V 模式才会传给模型"));
      }
      aHd.appendChild(aTitle);
      aCard.appendChild(aHd);

      if (!alignedRes.items.length) {
        aCard.appendChild(el("div", "dr-mu", "剪辑台当前时段暂无未静音的对轨音频。"));
      } else {
        const playerHost = el("div", "dr-vgp-audio-player-wrap");
        const statusEl = el("div", "dr-mu", "正在通过 FFmpeg 截取并混音对轨音频片段…");
        playerHost.appendChild(statusEl);
        aCard.appendChild(playerHost);

        const itemList = el("div", "dr-vgp-audio-items");
        alignedRes.items.forEach((it, idx) => {
          const rowIt = el("div", "dr-vgp-audio-item");
          const speedTag = Math.abs((Number(it.speed) || 1) - 1) > 0.01 ? ` · ${it.speed}x` : "";
          const volPct = Math.round((Number(it.clipVol) ?? 1) * (Number(it.trackVol) ?? 1) * 100);
          rowIt.append(
            el("span", "dr-chip dr-mono", `#${idx + 1} ${it.trackName}`),
            el("span", "dr-vgp-audio-lbl", it.label),
            el("span", "dr-mu dr-mono", `源 ${it.sourceStartSec.toFixed(2)}–${it.sourceEndSec.toFixed(2)}s · 镜内 +${it.offsetInShotSec.toFixed(2)}s · ${volPct}%${speedTag}`),
          );
          itemList.appendChild(rowIt);
        });
        aCard.appendChild(itemList);

        const renderAudioFallback = (errMsg) => {
          playerHost.innerHTML = "";
          playerHost.appendChild(el("div", "dr-chip er", errMsg || "截取混音失败，以下为源音频试听"));
          alignedRes.items.forEach((it) => {
            const fbRow = el("div", "dr-col-xs");
            fbRow.appendChild(el("span", "dr-mu", `${it.trackName} · ${it.label}（将从 ${it.sourceStartSec.toFixed(2)}s 起试听）`));
            const au = document.createElement("audio");
            au.controls = true;
            au.preload = "metadata";
            au.className = "dr-vgp-audio-player";
            au.src = mediaUrlOf(it.path);
            au.addEventListener("loadedmetadata", () => {
              try {
                if (it.sourceStartSec > 0 && (!Number.isFinite(au.duration) || it.sourceStartSec < au.duration)) {
                  au.currentTime = it.sourceStartSec;
                }
              } catch (_) {}
            }, { once: true });
            fbRow.appendChild(au);
            playerHost.appendChild(fbRow);
          });
        };

        if (E() && typeof E().prepareAlignedAudioRef === "function") {
          E().prepareAlignedAudioRef(w, ch, shotCopy).then((prep) => {
            if (!playerHost.isConnected) return;
            if (!prep || !prep.ok || !prep.path) {
              renderAudioFallback((prep && prep.error) || "对轨音频截取失败");
              return;
            }
            playerHost.innerHTML = "";
            const metaLine = el("div", "dr-row dr-between");
            metaLine.append(
              el("span", "dr-mu dr-mono", `混音就绪 · ${Number(prep.durationSec || alignedRes.shotDurationSec).toFixed(2)}s${prep.cached ? " · 已命中缓存" : ""}`),
              el("span", "dr-mu dr-ellip", String(prep.path).split(/[\\/]/).pop() || prep.path),
            );
            const au = document.createElement("audio");
            au.controls = true;
            au.preload = "metadata";
            au.className = "dr-vgp-audio-player";
            au.src = mediaUrlOf(prep.path);
            playerHost.append(metaLine, au);

            if (window.MTWavePreview && typeof window.MTWavePreview.decodePeaks === "function") {
              const cv = document.createElement("canvas");
              cv.className = "dr-vgp-audio-wave";
              playerHost.appendChild(cv);
              window.MTWavePreview.decodePeaks(prep.path).then((res) => {
                if (!cv.isConnected || !res || !res.peaks || !res.peaks.length) {
                  if (cv.parentNode) cv.parentNode.removeChild(cv);
                  return;
                }
                const cw = Math.max(200, Math.round(cv.clientWidth || 520));
                const chPx = Math.max(28, Math.round(cv.clientHeight || 36));
                const dpr = Math.min(2, window.devicePixelRatio || 1);
                cv.width = Math.round(cw * dpr);
                cv.height = Math.round(chPx * dpr);
                const g = cv.getContext("2d");
                if (!g) return;
                g.setTransform(dpr, 0, 0, dpr, 0, 0);
                g.clearRect(0, 0, cw, chPx);
                const cs = getComputedStyle(document.documentElement);
                g.fillStyle = (cs.getPropertyValue("--cyan") || "#38d6ff").trim();
                const bars = Math.max(40, Math.min(180, Math.floor(cw / 3)));
                const bw = cw / bars;
                const barW = Math.max(1.2, bw * 0.6);
                const step = res.peaks.length / bars;
                const mid = chPx / 2;
                const maxAmp = Math.max(4, mid - 3);
                for (let i = 0; i < bars; i++) {
                  const pIdx = Math.min(res.peaks.length - 1, Math.floor(i * step));
                  const amp = Math.max(1.5, (Number(res.peaks[pIdx]) || 0) * maxAmp);
                  g.fillRect(i * bw + (bw - barW) / 2, mid - amp, barW, amp * 2);
                }
              }).catch(() => {
                if (cv.parentNode) cv.parentNode.removeChild(cv);
              });
            }
          }).catch((err) => {
            if (!playerHost.isConnected) return;
            renderAudioFallback(err && err.message ? err.message : "对轨音频截取异常");
          });
        } else {
          renderAudioFallback("引擎未提供 prepareAlignedAudioRef");
        }
      }
      secRefs.appendChild(aCard);
    }

    if (submitVids.length || submitAuds.length) {
      const avList = el("div", "dr-vgp-av-list");
      submitVids.forEach((fp, i) => {
        const ast = pathToAsset.get(fp) || null;
        avList.appendChild(el("div", "dr-mu dr-mono", `参考视频 #${i + 1}: ${ast ? "@" + (ast.handle || ast.name) + " · " : ""}${String(fp).split(/[\\/]/).pop()}`));
      });
      submitAuds.forEach((fp, i) => {
        const ast = pathToAsset.get(fp) || null;
        const rowA = el("div", "dr-vgp-ref-aud-row");
        rowA.appendChild(el("div", "dr-mu dr-mono", `素材参考音频 #${i + 1}: ${ast ? "@" + (ast.handle || ast.name) + " · " : ""}${String(fp).split(/[\\/]/).pop()}`));
        const au = document.createElement("audio");
        au.controls = true;
        au.preload = "metadata";
        au.className = "dr-vgp-audio-player";
        au.src = mediaUrlOf(fp);
        rowA.appendChild(au);
        avList.appendChild(rowA);
      });
      secRefs.appendChild(avList);
    }
    wrap.appendChild(secRefs);

    // 区块 3：提示词（只读，所有引用蓝色高亮 + Hover 预览图）
    const secPrompt = el("div", "dr-vgp-sec");
    const prHd = el("div", "dr-vgp-sec-hd");
    const prHdLeft = el("div", "dr-row");
    prHdLeft.append(el("span", "dr-lbl", "提示词（只读）"), el("span", "dr-chip", compiled.dialect));
    if (compiled.unresolvedHandles && compiled.unresolvedHandles.length) {
      prHdLeft.appendChild(el("span", "dr-chip er", `未解析引用：@${compiled.unresolvedHandles.join("、@")}`));
    }
    prHd.appendChild(prHdLeft);

    const hasRawDiff = compiled.prompt && rawRefPrompt && compiled.prompt.trim() !== rawRefPrompt.trim();
    let showRawSource = false;
    const promptBox = el("div", "dr-vgp-prompt-box");
    const renderPromptBox = () => {
      hideHoverCard();
      const txt = showRawSource ? rawRefPrompt : compiled.prompt;
      promptBox.innerHTML = txt
        ? buildPreviewPromptHtml(txt, allAssets, shotCopy, submitImgPaths, refTagMap)
        : '<span class="dr-mu">（空提示词）</span>';
    };
    if (hasRawDiff) {
      const togBtn = el("button", "dr-btn xs", "查看编辑原文（@素材名）");
      togBtn.type = "button";
      togBtn.onclick = () => {
        showRawSource = !showRawSource;
        togBtn.textContent = showRawSource ? "返回提交提示词（@图N）" : "查看编辑原文（@素材名）";
        renderPromptBox();
      };
      prHd.appendChild(togBtn);
    }
    secPrompt.appendChild(prHd);
    secPrompt.appendChild(el("div", "dr-mu", "默认显示实际提交给模型的提示词（按 HappyWan 规范以 @图N / @视频N / @音频N 引用），蓝色引用悬停即可预览对应参考图。"));
    renderPromptBox();
    bindPreviewRefHover(promptBox, allAssets, shotCopy, submitImgPaths, refTagMap);
    secPrompt.appendChild(promptBox);

    const finalNeg = String(vo.negativePrompt || compiled.negative || "").trim();
    const negLbl = el("div", "dr-lbl", "反向提示词（只读）");
    negLbl.style.marginTop = "6px";
    const negBox = el("div", "dr-vgp-neg-box", finalNeg || "（无）");
    secPrompt.append(negLbl, negBox);
    wrap.appendChild(secPrompt);

    const videoGenButtons = [
      {
        label: "复制提示词",
        onClick: (ev) => {
          const toCopy = showRawSource ? rawRefPrompt : compiled.prompt;
          if (typeof appClipboardWrite === "function") appClipboardWrite(toCopy);
          if (ST() && typeof ST().showCopyTooltip === "function") {
            ST().showCopyTooltip((ev && ev.currentTarget) || null, "✓ 已复制提示词");
          }
          notify("已复制提示词", "copy");
        },
      },
    ];
    if (shotVideoResumeSupported(shot, w)) {
      const hasLast = !!(shot.videoNode && shot.videoNode.lastVideoTaskId);
      videoGenButtons.push({
        label: hasLast ? "断点续联…（有记录）" : "断点续联…",
        title: hasLast
          ? `上次记录任务：${shot.videoNode.lastVideoTaskId}`
          : "断线或关闭应用后接回云端视频任务（不重复计费）",
        onClick: () => openShotVideoResumeModal(shot, w, ch),
      });
    }
    videoGenButtons.push(
      {
        label: isRelayZeroBlocked
          ? "中转余额为 0（请充值）"
          : activePreviewJobs.length > 0
            ? `再次生成新 Take（预计 ${previewNextTake.nextLabel}）`
            : "确认并生成视频",
        primary: true,
        disabled: isRelayZeroBlocked,
        onClick: () => {
          if (isRelayZeroBlocked) return;
          closeModal();
          requestShotVideoGenWithDupCheck(shot, w, ch);
        },
      },
      { label: "关闭", onClick: closeModal },
    );

    openModal(`${shot.code}${shot.title ? " · " + shot.title : ""} 视频生成预览`, wrap, videoGenButtons, { wide: true, width: "880px", onClose: hideHoverCard });
  }

  /* ── 视频生成进行中：呼吸灯按钮 + 实时计时器（原地刷新，不重绘整页）──────── */
  let _videoGenTimerId = null;
  let _videoGenListenerWired = false;

  function formatGenElapsed(ms) {
    const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  function findActiveVideoGenJobs(shotId, workId) {
    const jobs = window.__drVideoGenJobs;
    if (!jobs || typeof jobs.values !== "function" || !jobs.size) return [];
    const out = [];
    for (const job of jobs.values()) {
      if (!job) continue;
      if (shotId && job.shotId !== shotId) continue;
      if (workId && job.workId && job.workId !== workId) continue;
      out.push(job);
    }
    out.sort((a, b) => (Number(a.startedAt) || 0) - (Number(b.startedAt) || 0));
    return out;
  }

  function findActiveVideoGenJob(shotId, workId) {
    return findActiveVideoGenJobs(shotId, workId)[0] || null;
  }

  function describeNextTakeForShot(shot, activeJobs) {
    const existCnt = Array.isArray(shot && shot.takes) ? shot.takes.length : 0;
    const activeCnt = Array.isArray(activeJobs) ? activeJobs.length : 0;
    const nextIdx = existCnt + activeCnt + 1;
    const nextSuffix = `${nextIdx}#`;
    return { nextIdx, nextSuffix, nextLabel: `Take ${nextSuffix}` };
  }

  async function executeShotVideoGen(shot, w, ch) {
    if (!shot || !w) return;
    if (!window.MTDirectorMcp || typeof window.MTDirectorMcp.execute !== "function") {
      notify("导演台执行桥未就绪", "err");
      return;
    }
    const nextInfo = describeNextTakeForShot(shot, findActiveVideoGenJobs(shot.id, w.id));
    await saveProjectNow();
    notify(`正在为 ${shot.code} 发起视频生成（预计 ${nextInfo.nextLabel}）…`, "ok");
    const r = await window.MTDirectorMcp.execute(
      "generate_shot_video",
      { workId: w.id, chapterId: ch && ch.id, shotId: shot.id },
      { fromUi: true },
    );
    if (!r || !r.ok) {
      notify((r && r.error) || "视频生成失败", "err");
      return;
    }
    const shotName = shot.title && shot.title !== shot.code ? `${shot.code} · ${shot.title}` : shot.code;
    const tkSuffix = r.take && r.take.suffix ? ` · Take ${r.take.suffix}` : "";
    const tlMsg = r.timelineAction === "inserted" ? "，已自动入轨剪辑台" : r.timelineAction === "updated" ? "，已自动更新剪辑台片段" : "";
    notify(`已完成 ${shotName}${tkSuffix}${tlMsg}`, "ok");
    await reloadCurrentWork();
  }

  function requestShotVideoGenWithDupCheck(shot, w, ch) {
    if (!shot || !w) return;
    const liveJobs = findActiveVideoGenJobs(shot.id, w.id);
    if (liveJobs.length > 0 && ST() && typeof ST().openConfirmModal === "function") {
      const nextInfo = describeNextTakeForShot(shot, liveJobs);
      const elapsed = formatGenElapsed(Date.now() - (Number(liveJobs[0].startedAt) || Date.now()));
      ST().openConfirmModal({
        openModal,
        closeModal,
        title: `再次生成新 Take（${shot.code}）`,
        message:
          `片段 ${shot.code} 当前已有 ${liveJobs.length} 个视频任务正在生成中（已耗时 ${elapsed}）。\n\n` +
          `继续将会重复提交一个全新的并行生成任务：完成后会按完成顺序自动独立编号（预计 ${nextInfo.nextLabel}）并保存为新的候选 Take（不会覆盖或取消进行中的任务），同时会产生独立计费/算力消耗。\n\n` +
          `确认要再次生成新 Take 吗？`,
        confirmLabel: `确认再次生成（${nextInfo.nextLabel}）`,
        onConfirm: () => { void executeShotVideoGen(shot, w, ch); },
      });
      return;
    }
    void executeShotVideoGen(shot, w, ch);
  }

  function applyGenPreviewBtnState(btn, jobOrList, shotCode) {
    if (!btn) return;
    const mode = (btn.dataset && btn.dataset.drGenPreview) || "inline";
    const idleTitle = (btn.dataset && btn.dataset.drIdleTitle) || "";
    const unusedCnt = Number((btn.dataset && btn.dataset.drUnusedCnt) || 0) || 0;
    const code = String(shotCode || (btn.dataset && btn.dataset.drShotCode) || "").trim();
    const list = Array.isArray(jobOrList) ? jobOrList.filter(Boolean) : (jobOrList ? [jobOrList] : []);
    const cnt = list.length;
    const job = list[0] || null;

    if (job) {
      const elapsed = formatGenElapsed(Date.now() - (Number(job.startedAt) || Date.now()));
      const activeCode = String(job.shotCode || code || "").trim();
      const stageTxt = String(job.stageMsg || (job.isResume ? "断点续联中" : "正在生成中")).trim();
      const railTxt = cnt > 1 ? `正在生成 ×${cnt}` : (job.isResume ? "断点续联中" : "正在生成中");
      const inlineTxt = cnt > 1 ? `生成中 ×${cnt} ${elapsed}` : `${job.isResume ? "续联中" : "正在生成中"} ${elapsed}`;
      btn.classList.add("is-generating");
      if (mode === "rail") {
        btn.title = `${activeCode ? activeCode + " · " : ""}${cnt > 1 ? `并行 ${cnt} 个任务 · ` : ""}${stageTxt} · 已生成 ${elapsed}（点击可查看预览或再次生成新 Take）`;
        btn.innerHTML = "";
        btn.append(
          el("span", "dr-preview-rail-dot", ""),
          el("span", "dr-preview-rail-txt", railTxt),
          el("span", "dr-preview-rail-elapsed", elapsed),
        );
      } else {
        btn.classList.add("is-breathe");
        btn.title = `${activeCode ? activeCode + " · " : ""}${cnt > 1 ? `并行 ${cnt} 个任务 · ` : ""}${stageTxt} · 已生成 ${elapsed}（点击可查看预览或再次生成新 Take）`;
        btn.innerHTML = "";
        btn.append(
          el("span", "dr-gen-dot", ""),
          el("span", "", inlineTxt),
        );
      }
      return;
    }

    btn.classList.remove("is-generating");
    btn.classList.remove("is-breathe");
    btn.title = idleTitle;
    if (mode === "rail") {
      btn.innerHTML = "";
      btn.append(
        el("span", "dr-preview-rail-ico", "▶"),
        el("span", "dr-preview-rail-txt", "生成视频"),
      );
      if (unusedCnt > 0) btn.appendChild(el("span", "dr-preview-rail-warn", `⚠${unusedCnt} 未引用`));
    } else {
      btn.textContent = "生成视频";
    }
  }

  function applyShotItemGenState(item, activeJobs) {
    if (!item) return;
    const list = Array.isArray(activeJobs) ? activeJobs.filter(Boolean) : (activeJobs ? [activeJobs] : []);
    const cnt = list.length;
    const job = list[0] || null;
    const row = item.querySelector ? item.querySelector("[data-dr-shot-gen-row]") : null;
    if (cnt > 0 && job) {
      const elapsed = formatGenElapsed(Date.now() - (Number(job.startedAt) || Date.now()));
      const stageTxt = String(job.stageMsg || (job.isResume ? "断点续联中" : "正在生成中")).trim();
      const labelTxt = cnt > 1 ? `生成中 ×${cnt} ${elapsed}` : `${job.isResume ? "续联中" : "生成中"} ${elapsed}`;
      item.classList.add("is-generating");
      item.title = `${job.shotCode || ""} · ${cnt > 1 ? `并行 ${cnt} 个任务 · ` : ""}${stageTxt} · 已耗时 ${elapsed}`;
      if (row) {
        row.style.display = "";
        row.innerHTML = "";
        row.append(
          el("span", "dr-gen-dot", ""),
          el("span", "dr-shot-gen-txt", labelTxt),
        );
      }
      return;
    }
    item.classList.remove("is-generating");
    if (item.dataset && item.dataset.drIdleTitle) item.title = item.dataset.drIdleTitle;
    else if (item.title && item.title.includes("已耗时")) item.title = "";
    if (row) {
      row.style.display = "none";
      row.innerHTML = "";
    }
  }

  function syncVideoGenButtonsDom() {
    const btns = document.querySelectorAll("[data-dr-gen-preview]");
    btns.forEach((btn) => {
      const ds = btn.dataset || {};
      const jobs = findActiveVideoGenJobs(ds.drShotId || "", ds.drWorkId || "");
      applyGenPreviewBtnState(btn, jobs, ds.drShotCode || "");
    });
    const shotItems = document.querySelectorAll("[data-dr-shot-gen-item]");
    shotItems.forEach((item) => {
      const ds = item.dataset || {};
      const jobs = findActiveVideoGenJobs(ds.drShotId || "", ds.drWorkId || "");
      applyShotItemGenState(item, jobs);
    });
    const hasJobs = !!(window.__drVideoGenJobs && window.__drVideoGenJobs.size > 0);
    if (hasJobs && !_videoGenTimerId) {
      _videoGenTimerId = setInterval(syncVideoGenButtonsDom, 1000);
    } else if (!hasJobs && _videoGenTimerId) {
      clearInterval(_videoGenTimerId);
      _videoGenTimerId = null;
    }
  }

  function ensureVideoGenListener() {
    if (_videoGenListenerWired) return;
    _videoGenListenerWired = true;
    const syncAssetBreathingDom = () => {
      const refJobs = window.__drImageRefineJobs;
      const voiceJobs = window.__drVoiceGenJobs;
      const refIds = new Set();
      const voiceJobByAsset = new Map();
      let anyVoice = false;
      const curWorkId = (state.project && state.project.id) || "";
      if (refJobs && typeof refJobs.values === "function") {
        for (const j of refJobs.values()) {
          if (j && j.assetId && (!curWorkId || !j.workId || j.workId === curWorkId)) refIds.add(String(j.assetId));
        }
      }
      if (voiceJobs && typeof voiceJobs.values === "function") {
        for (const j of voiceJobs.values()) {
          if (!j || (curWorkId && j.workId && j.workId !== curWorkId)) continue;
          anyVoice = true;
          if (j.assetId) voiceJobByAsset.set(String(j.assetId), j);
        }
      }
      document.querySelectorAll("[data-dr-refine-asset-id], [data-dr-voice-asset-id]").forEach((node) => {
        const rid = node.dataset.drRefineAssetId || "";
        const vid = node.dataset.drVoiceAssetId || "";
        const isRef = !!(rid && refIds.has(rid));
        const isVoice = !!(vid && voiceJobByAsset.has(vid));
        node.classList.toggle("is-generating", isRef || isVoice);
        node.classList.toggle("is-voice-generating", isVoice);
      });
      document.querySelectorAll("[data-dr-voice-bar-asset-id]").forEach((bar) => {
        const vid = bar.dataset.drVoiceBarAssetId || "";
        const job = vid ? voiceJobByAsset.get(vid) : null;
        if (!job) return;
        bar.innerHTML = "";
        const chip = document.createElement("div");
        chip.className = "dr-entity-voice-chip is-running";
        chip.textContent = `◉ ${job.engineLabel || "Breeze TTS 2"} · ${job.stageMsg || "配音中…"}`;
        bar.appendChild(chip);
      });
      document.querySelectorAll("[data-dr-voice-banner-slot]").forEach((slot) => {
        const vid = slot.dataset.drVoiceBannerSlot || "";
        const job = vid ? voiceJobByAsset.get(vid) : null;
        slot.innerHTML = "";
        if (!job) return;
        const wrap = document.createElement("div");
        wrap.className = "dr-voice-running-banner";
        const main = document.createElement("div");
        main.className = "dr-voice-running-banner-main";
        const dot = document.createElement("span");
        dot.className = "dr-voice-running-dot";
        const txt = document.createElement("span");
        txt.className = "dr-voice-running-text";
        txt.textContent = `正在运行 ${job.engineLabel || "Breeze TTS 2"} · ${job.stageMsg || "配音生成中…"}`;
        main.appendChild(dot);
        main.appendChild(txt);
        const hint = document.createElement("span");
        hint.className = "dr-mu";
        hint.textContent = "可在左下角中断";
        wrap.appendChild(main);
        wrap.appendChild(hint);
        slot.appendChild(wrap);
      });
      const bBtn = document.getElementById("btnCharBatchBreeze");
      if (bBtn) {
        bBtn.classList.toggle("is-generating", anyVoice);
        bBtn.textContent = anyVoice ? "🎙 批量配音中…" : "🎙 一键 Breeze 2 配音";
      }
    };
    window.addEventListener("mtnode:director-video-gen", (ev) => {
      syncVideoGenButtonsDom();
      const det = ev && ev.detail;
      if (!det || !det.type) return;
      const lbl = String(det.shotLabel || (det.shotCode && det.shotTitle && det.shotTitle !== det.shotCode ? `${det.shotCode} · ${det.shotTitle}` : (det.shotCode || det.shotTitle || ""))).trim();
      const jobs = window.__drVideoGenJobs;
      if (det.type === "start") {
        setRunPill(`[video] ${lbl ? lbl + " · " : ""}${det.isResume ? "断点续联中…" : "正在生成…"}`, "run");
      } else if (det.type === "progress") {
        const job = jobs && typeof jobs.get === "function" ? jobs.get(det.jobId) : null;
        if (job && job.stageMsg) {
          setRunPill(`[video] ${lbl ? lbl + " · " : ""}${job.stageMsg}`, "run");
        }
      } else if (det.type === "end") {
        const rem = Number.isFinite(Number(det.remainingCount))
          ? Number(det.remainingCount)
          : (jobs && typeof jobs.size === "number" ? jobs.size : 0);
        if (det.ok) {
          const tkPart = det.takeSuffix ? ` · Take ${det.takeSuffix}` : (det.fixLabel ? ` · ${det.fixLabel}` : "");
          const remPart = rem > 0 ? `（另有 ${rem} 个生成中）` : "";
          setRunPill(`✓ 已完成 ${lbl || "视频"}${tkPart}${remPart}`, "done");
        } else if (rem > 0 && jobs && typeof jobs.values === "function") {
          const nextJob = jobs.values().next().value || null;
          const nextLbl = formatJobDisplayLabel(nextJob);
          const nextMsg = (nextJob && nextJob.stageMsg) || "正在生成中…";
          setRunPill(`[video] ${nextLbl ? nextLbl + " · " : ""}${nextMsg}`, "run");
        } else {
          const errShort = String(det.error || "").replace(/\s+/g, " ").trim().slice(0, 60);
          setRunPill(`✗ ${lbl || "视频"} 失败${errShort ? "：" + errShort : ""}`, "err");
        }
      }
    });
    window.addEventListener("mtnode:director-image-refine", (ev) => {
      syncAssetBreathingDom();
      if (ev && ev.detail && ev.detail.phase === "end" && ev.detail.ok && state.project && ev.detail.workId === state.project.id) {
        void reloadCurrentWork();
      }
    });
    window.addEventListener("mtnode:director-voice-gen", (ev) => {
      syncAssetBreathingDom();
      const ph = ev && ev.detail && ev.detail.phase;
      if ((ph === "item_done" || ph === "end") && state.project && ev.detail.workId === state.project.id) {
        void reloadCurrentWork();
      }
    });
  }

  function tagGenPreviewBtn(btn, mode, shot, work, idleTitle, unusedCnt) {
    if (!btn) return;
    ensureVideoGenListener();
    btn.dataset.drGenPreview = mode;
    btn.dataset.drShotId = (shot && shot.id) || "";
    btn.dataset.drShotCode = (shot && shot.code) || "";
    btn.dataset.drWorkId = (work && work.id) || "";
    btn.dataset.drIdleTitle = idleTitle || "";
    if (unusedCnt !== undefined) btn.dataset.drUnusedCnt = String(unusedCnt || 0);
    const jobs = findActiveVideoGenJobs(btn.dataset.drShotId, btn.dataset.drWorkId);
    applyGenPreviewBtnState(btn, jobs, btn.dataset.drShotCode);
    if (jobs.length > 0 && !_videoGenTimerId) {
      _videoGenTimerId = setInterval(syncVideoGenButtonsDom, 1000);
    }
  }

  /* ── 断点续联：解析服务商、任务列表与接回弹窗（与画布视频节点同源）──────── */
  function resolveShotVideoProvider(shot, work, opts) {
    const vn = (shot && shot.videoNode) || {};
    if (vn.engineType && vn.engineType !== "cloud") return null;
    const cfgObj = (typeof S !== "undefined" && S && S.config) ? S.config : {};
    const cfgProvs = Array.isArray(cfgObj.providers) ? cfgObj.providers : [];
    const preferLast = !!(opts && opts.preferLastTaskProvider && vn.lastVideoProviderId);
    const targetProvId = String(
      (preferLast ? vn.lastVideoProviderId : "") ||
      vn.providerId ||
      (work && work.look && work.look.defaultVideoProviderId) ||
      "",
    ).trim();
    if (targetProvId) {
      const hit = cfgProvs.find((p) => p && p.id === targetProvId);
      if (hit) return hit;
      if (targetProvId === "mtnode-relay" && typeof relayVideoPickerState === "function") {
        const rv = relayVideoPickerState(cfgObj);
        if (rv && rv.prov) return rv.prov;
      }
      // 明确指定了服务商但当前不可用：绝不静默回退到其他视频服务商（避免误走直连或错查任务）
      return null;
    }
    return cfgProvs.find((p) => p && (typeof providerSupportsVideo === "function" ? providerSupportsVideo(cfgObj, p) : String(p.type || "").toLowerCase().startsWith("video_"))) || null;
  }

  async function importShotVideosFromPaths(shot, work, chapter, rawPaths) {
    if (!shot) return { ok: false, error: "未选中片段" };
    const w = work || state.project;
    const ch = chapter || curChapter();
    if (!w || !ch) return { ok: false, error: "请先打开作品章节" };
    const list = (Array.isArray(rawPaths) ? rawPaths : [rawPaths])
      .map((x) => String(x || "").trim())
      .filter(Boolean);
    if (!list.length) return { ok: false, error: "未获取到视频文件路径" };
    const validPaths = list.filter((fp) => /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(fp));
    const skipped = list.length - validPaths.length;
    if (!validPaths.length) {
      notify("请导入 mp4 / mov / webm / mkv / avi / m4v 格式的视频文件", "warn");
      return { ok: false, error: "不支持的文件格式" };
    }
    if (skipped > 0) {
      notify(`已忽略 ${skipped} 个非视频文件，正在导入 ${validPaths.length} 段视频…`, "warn");
    }
    const r = await api().directorAgentOp({
      action: "shot_add_take",
      params: {
        workId: w.id,
        chapterId: ch.id,
        shotId: shot.id,
        data: {
          kind: "video",
          paths: validPaths,
          imported: true,
          source: "imported",
          stage: "raw",
          select: true,
          addToTimeline: true,
        },
      },
    });
    if (!r || !r.ok) {
      notify(`导入视频失败：${(r && r.error) || "未知错误"}`, "err");
      return r || { ok: false, error: "导入视频失败" };
    }
    const cnt = Number(r.importedCount) || (Array.isArray(r.takes) ? r.takes.length : 1);
    const tlMsg = r.timelineAction === "inserted" ? "，已自动入轨剪辑台" : r.timelineAction === "updated" ? "，已自动更新剪辑台片段" : "";
    notify(`已为 ${shot.code} 导入 ${cnt} 段视频（已独立拷贝至作品目录）${tlMsg}`, "ok");
    await reloadCurrentWork();
    return r;
  }

  async function importShotVideosFromDisk(shot, work, chapter) {
    if (!shot) return null;
    if (!api() || typeof api().directorPickFile !== "function") {
      notify("文件选择接口未就绪", "err");
      return null;
    }
    const pick = await api().directorPickFile({
      title: `为片段 ${shot.code} 导入视频`,
      multi: true,
      filters: [{ name: "视频文件", extensions: ["mp4", "mov", "webm", "mkv", "avi", "m4v"] }],
    });
    if (!pick || !pick.ok || pick.canceled) return null;
    const picked = Array.isArray(pick.paths) && pick.paths.length ? pick.paths : (pick.path ? [pick.path] : []);
    if (!picked.length) return null;
    return await importShotVideosFromPaths(shot, work, chapter, picked);
  }

  function shotVideoResumeSupported(shot, work) {
    const prov = resolveShotVideoProvider(shot, work);
    if (!prov) return false;
    const model = (shot && shot.videoNode && shot.videoNode.model) || "";
    if (E() && typeof E().isResumeSupportedProvider === "function") {
      return E().isResumeSupportedProvider(prov, model);
    }
    if (String(prov.source || "") === "mtnode-relay") {
      if (typeof isHappywanLikeProvider === "function" && isHappywanLikeProvider(typeof S !== "undefined" && S ? S.config : null, prov, model)) {
        return true;
      }
      return typeof providerSupportsVideo === "function"
        ? providerSupportsVideo(typeof S !== "undefined" && S ? S.config : null, prov)
        : false;
    }
    if (E() && typeof E().isResumeSupportedProviderType === "function") {
      return E().isResumeSupportedProviderType(prov.type);
    }
    return [
      "video_happywan", "video_bailian_mcp", "video_kling_mcp", "video_libtv_mcp",
      "video_runninghub_mcp", "video_vidu_mcp", "video_jimeng_mcp", "video_tapnow_mcp", "video_updream_mcp",
    ].includes(String(prov.type || "").toLowerCase());
  }

  function openShotVideoResumeModal(shot, work, chapter) {
    if (!shot) return;
    const w = work || state.project;
    const ch = chapter || curChapter();
    const prov = resolveShotVideoProvider(shot, w);
    if (!prov || !shotVideoResumeSupported(shot, w)) {
      notify("当前服务商暂不支持断点续联（支持 HappyWan / 百炼 MCP / 可灵 / LibTV / RunningHub / Vidu / 即梦 / TapNow / Updream）", "warn");
      return;
    }

    const wrap = el("div", "dr-col");
    wrap.style.minWidth = "min(640px, 84vw)";
    wrap.appendChild(el(
      "div",
      "dr-mu",
      `应用意外退出或网络中断后，云端任务仍在运行（${prov.name || prov.id} · task_id 通常 24 小时内可查）。选中任务直接接着轮询并取回成片——不会重新提交、不会重复计费。`,
    ));

    const runResume = async (taskId) => {
      const cleanId = String(taskId || "").trim();
      if (!cleanId) return;
      if (!window.MTDirectorMcp || typeof window.MTDirectorMcp.execute !== "function") {
        notify("导演台执行桥未就绪", "err");
        return;
      }
      if (!shot.videoNode) shot.videoNode = C().createDefaultVideoNode({}, w && w.look);
      shot.videoNode.lastVideoTaskId = cleanId;
      await saveProjectNow();
      closeModal();
      notify(`正在断点续联 ${shot.code} · ${cleanId}…`, "ok");
      const r = await window.MTDirectorMcp.execute(
        "generate_shot_video",
        { workId: w.id, chapterId: ch && ch.id, shotId: shot.id, data: { resumeTaskId: cleanId } },
        { fromUi: true },
      );
      if (!r || !r.ok) {
        notify(`断点续联失败：${(r && r.error) || "未知错误"}`, "err");
        return;
      }
      const shotName = shot.title && shot.title !== shot.code ? `${shot.code} · ${shot.title}` : shot.code;
      const tlMsg = r.timelineAction === "inserted" ? "，已自动入轨剪辑台" : r.timelineAction === "updated" ? "，已自动更新剪辑台片段" : "";
      notify(`已完成 ${shotName}${tlMsg}`, "ok");
      await reloadCurrentWork();
    };

    const lastId = String((shot.videoNode && shot.videoNode.lastVideoTaskId) || "").trim();
    const lastProvId = String((shot.videoNode && shot.videoNode.lastVideoProviderId) || "").trim();
    if (lastId && lastProvId && lastProvId !== prov.id) {
      const cfgProvs = (typeof S !== "undefined" && S && S.config && Array.isArray(S.config.providers)) ? S.config.providers : [];
      const origProv = cfgProvs.find((x) => x && x.id === lastProvId);
      const warn = el("div", "dr-mu");
      warn.style.cssText = "color:var(--dr-wa,#f59e0b);font-size:12px;";
      warn.textContent = `⚠ 上次任务由「${(origProv && origProv.name) || lastProvId}」提交，与当前所选服务商「${prov.name || prov.id}」不同。如需接回上次任务，请切回原服务商。`;
      wrap.appendChild(warn);
    }
    if (lastId) {
      const lastCard = el("div", "dr-resume-last");
      const lab = el("div", "dr-col-xs");
      lab.style.cssText = "flex:1;min-width:0;";
      lab.append(
        el("span", "dr-mu", "上次记录的任务："),
        el("span", "dr-mono dr-ellip", lastId),
      );
      const goLast = el("button", "dr-btn sm cyan", "接回这条");
      goLast.type = "button";
      goLast.onclick = () => runResume(lastId);
      lastCard.append(lab, goLast);
      wrap.appendChild(lastCard);
    }

    const listHd = el("div", "dr-row dr-between");
    listHd.appendChild(el("span", "dr-lbl", `最近云端任务（${prov.name || prov.id}）`));
    const refBtn = el("button", "dr-btn xs", "刷新列表");
    refBtn.type = "button";
    listHd.appendChild(refBtn);
    wrap.appendChild(listHd);

    const listEl = el("div", "dr-resume-list");
    wrap.appendChild(listEl);

    const manualRow = el("div", "dr-row-nw");
    const manualInp = el("input", "dr-input sm dr-mono");
    manualInp.style.flex = "1";
    manualInp.spellcheck = false;
    manualInp.placeholder = "或直接粘贴 task_id / generationId…";
    const manualBtn = el("button", "dr-btn sm pri", "接回");
    manualBtn.type = "button";
    manualBtn.onclick = () => {
      const id = manualInp.value.trim();
      if (!id) { manualInp.focus(); return; }
      runResume(id);
    };
    manualRow.append(manualInp, manualBtn);
    wrap.appendChild(manualRow);

    const loadTasks = async () => {
      listEl.innerHTML = "";
      listEl.appendChild(el("div", "dr-mu", "正在读取云端任务列表…"));
      const r = E() && typeof E().listCloudVideoTasks === "function"
        ? await E().listCloudVideoTasks(prov, { pageNo: 1, pageSize: 20 })
        : (typeof api().videoListTasks === "function"
          ? await api().videoListTasks({ provider: prov, pageNo: 1, pageSize: 20 })
          : { ok: false, error: "任务列表接口未就绪" });
      if (!listEl.isConnected) return;
      listEl.innerHTML = "";
      if (!r || !r.ok) {
        listEl.appendChild(el("div", "dr-mu", `读取任务列表失败：${(r && r.error) || "未知错误"}`));
        return;
      }
      const tasks = Array.isArray(r.tasks) ? r.tasks : [];
      if (!tasks.length) {
        listEl.appendChild(el(
          "div",
          "dr-mu",
          prov.type === "video_kling_mcp"
            ? "暂无本机记录的可灵任务（可在下方直接粘贴 generationId 接回）"
            : "最近 24 小时没有可接回的任务（也可在下方直接粘贴 task_id）",
        ));
        return;
      }
      tasks.forEach((t) => {
        if (!t || !t.taskId) return;
        const row = el("div", "dr-resume-row");
        const info = el("div", "dr-col-xs");
        info.style.cssText = "flex:1;min-width:0;";
        const idEl = el("div", "dr-mono dr-ellip", t.taskId);
        idEl.title = t.taskId;
        const metaTxt = [
          t.status || "",
          t.model || "",
          t.createdAt ? new Date(t.createdAt).toLocaleString() : "",
        ].filter(Boolean).join(" · ");
        info.append(idEl, el("div", "dr-mu dr-ellip", metaTxt || "—"));
        const isDone = String(t.status || "").toUpperCase() === "SUCCEEDED" || String(t.status || "").toUpperCase() === "COMPLETED";
        const pickB = el("button", "dr-btn xs " + (isDone ? "pri" : "cyan"), isDone ? "取回成片" : "接着轮询");
        pickB.type = "button";
        pickB.onclick = () => runResume(t.taskId);
        row.append(info, pickB);
        listEl.appendChild(row);
      });
    };
    refBtn.onclick = loadTasks;
    loadTasks();

    openModal(`断点续联 · ${shot.code}（接回云端视频任务）`, wrap, [
      { label: "关闭", onClick: closeModal },
    ], { wide: true, width: "680px" });
  }

  /* ── 审片与重做建议（0–5 级，≥3 级批量生成自动勾选）──────────────────────── */
  function markShotPromptChangedInUi(shot, prevText, nextText) {
    if (!shot || String(prevText || "") === String(nextText || "")) return { changed: false };
    if (typeof C().markShotPromptModifiedForRedo !== "function") return { changed: false };
    return C().markShotPromptModifiedForRedo(shot, { source: "prompt_changed" });
  }

  function buildShotReviewMcpPrompt(work, chapter, shot) {
    const chId = (chapter && chapter.id) || "";
    const wId = (work && work.id) || "";
    const lvDesc = (C().SHOT_REVIEW_LEVELS || []).map((x) => `${x.level}=${x.label}`).join(" / ");
    return [
      `请通过 MCP 工具 \`mtnode_director\` 对作品「${(work && work.name) || wId}」${shot ? `片段 ${shot.code}` : `章节「${(chapter && chapter.title) || chId}」全部片段`}进行审片，并写入评价与重做建议等级：`,
      `- workId: \`${wId}\``,
      `- chapterId: \`${chId}\``,
      shot ? `- shotId: \`${shot.id}\`（${shot.code}${shot.title ? " · " + shot.title : ""}）` : `- action: \`shot_review\`（支持 \`data.reviews\` 批量写入）`,
      `- 等级定义：${lvDesc}（≥3 级在批量生成时将自动勾选重做）`,
      `- 若你修改了已有成片片段的提示词，系统也会自动将其标记为 ≥3 级建议重做。`,
      `调用示例：`,
      "```json",
      JSON.stringify({
        action: "shot_review",
        workId: wId,
        chapterId: chId,
        ...(shot ? { shotId: shot.id } : {}),
        data: shot
          ? { redoLevel: 3, comment: "请填写具体审片评价与修改建议", reason: "visual_defect" }
          : { reviews: [{ code: "S01", redoLevel: 0, comment: "画面与节奏达标" }] },
      }, null, 2),
      "```",
    ].join("\n");
  }

  function syncShotReviewCardDom(shot) {
    if (!shot) return;
    const card = document.querySelector(`.dr-review-card[data-dr-review-shot="${shot.id}"]`);
    if (!card) return;
    const meta = C().shotReviewMetaOf(shot);
    const pill = card.querySelector("[data-dr-review-pill]");
    if (pill) {
      pill.className = meta.reviewed ? `dr-review-pill lv-${meta.redoLevel}` : "dr-review-pill is-empty";
      pill.textContent = meta.reviewed ? meta.levelMeta.short : "未审片";
    }
    card.querySelectorAll(".dr-review-lvl-btn[data-lv]").forEach((btn) => {
      const lv = Number(btn.dataset.lv);
      btn.classList.toggle("on", meta.reviewed && meta.redoLevel === lv);
    });
    const ta = card.querySelector("[data-dr-review-comment]");
    if (ta && document.activeElement !== ta) ta.value = meta.comment || "";
    const srcEl = card.querySelector("[data-dr-review-src]");
    if (srcEl) {
      srcEl.textContent = meta.promptChanged
        ? "⚠ 提示词已修改"
        : meta.reviewed
          ? (meta.source === "manual" ? "✎ 人工审片" : "🤖 Agent 审片")
          : "";
    }
    const sideItem = document.querySelector(`.dr-shot-item[data-dr-shot-id="${shot.id}"] [data-dr-shot-rev-pill]`);
    if (sideItem) {
      if (meta.reviewed) {
        sideItem.style.display = "inline-flex";
        sideItem.className = `dr-review-pill lv-${meta.redoLevel}`;
        sideItem.textContent = `${meta.levelMeta.short}${meta.promptChanged ? "·词改" : ""}`;
      } else {
        sideItem.style.display = "none";
      }
    }
  }

  function renderShotReviewCard(sh, w, ch) {
    const meta = C().shotReviewMetaOf(sh);
    const levels = C().SHOT_REVIEW_LEVELS || [];
    const card = el("div", "dr-review-card");
    card.dataset.drReviewCard = "1";
    card.dataset.drReviewShot = sh.id;

    const hd = el("div", "dr-row dr-between");
    hd.style.flexWrap = "wrap";
    const hdL = el("div", "dr-row");
    hdL.style.gap = "6px";
    hdL.appendChild(el("span", "dr-layer-badge", "审片与重做建议"));
    const pill = el("span", meta.reviewed ? `dr-review-pill lv-${meta.redoLevel}` : "dr-review-pill is-empty", meta.reviewed ? meta.levelMeta.short : "未审片");
    pill.dataset.drReviewPill = "1";
    hdL.appendChild(pill);
    const srcBadge = el("span", "dr-mu", meta.promptChanged ? "⚠ 提示词已修改" : (meta.reviewed ? (meta.source === "manual" ? "✎ 人工审片" : "🤖 Agent 审片") : ""));
    srcBadge.dataset.drReviewSrc = "1";
    srcBadge.style.fontSize = "11px";
    hdL.appendChild(srcBadge);
    if (meta.autoSelectForBatch) {
      hdL.appendChild(el("span", "dr-chip wa", "批量自动勾选"));
    }

    const hdR = el("div", "dr-row-nw");
    const mcpB = el("button", "dr-btn xs cyan", "MCP 审片");
    mcpB.type = "button";
    mcpB.title = "复制单片段 MCP 审片指令";
    mcpB.onclick = () => {
      const msg = buildShotReviewMcpPrompt(w, ch, sh);
      if (ST() && ST().showMcpPromptPopover) ST().showMcpPromptPopover({ title: `${sh.code} · 审片 MCP 指令`, text: msg, notify });
      else if (typeof appClipboardWrite === "function") { appClipboardWrite(msg); notify("已复制审片 MCP 指令", "ok"); }
    };
    hdR.appendChild(mcpB);
    if (meta.reviewed) {
      const clrB = el("button", "dr-btn xs", "清除");
      clrB.type = "button";
      clrB.title = "清除当前审片标记（旧记录保留在历史中）";
      clrB.onclick = () => {
        C().applyShotReview(sh, { clear: true });
        saveProject();
        render();
      };
      hdR.appendChild(clrB);
    }
    hd.append(hdL, hdR);

    const lvlBar = el("div", "dr-review-lvl-bar");
    levels.forEach((lvMeta) => {
      const b = el("button", `dr-review-lvl-btn lv-${lvMeta.level}${meta.reviewed && meta.redoLevel === lvMeta.level ? " on" : ""}`, `${lvMeta.level} ${lvMeta.label}`);
      b.type = "button";
      b.dataset.lv = String(lvMeta.level);
      b.title = lvMeta.autoCheck ? `${lvMeta.level}级：批量生成时自动勾选重做` : `${lvMeta.level}级：批量生成默认不自动勾选`;
      b.onclick = () => {
        C().applyShotReview(sh, {
          redoLevel: lvMeta.level,
          comment: sh.review ? sh.review.comment : "",
          source: "manual",
          promptChanged: lvMeta.level === 0 ? false : !!(sh.review && sh.review.promptChanged),
        });
        saveProject();
        render();
      };
      lvlBar.appendChild(b);
    });

    const cTa = document.createElement("textarea");
    cTa.className = "dr-textarea sm dr-review-comment";
    cTa.dataset.drReviewComment = "1";
    cTa.rows = 2;
    cTa.placeholder = "审片评价与修改意见（Agent 可通过 MCP shot_review 写入，人工也可直接编辑）…";
    cTa.value = meta.comment || "";
    cTa.onchange = () => {
      const val = cTa.value.trim();
      const curLv = sh.review ? sh.review.redoLevel : 0;
      if (!val && !sh.review) return;
      C().applyShotReview(sh, {
        redoLevel: curLv,
        comment: val,
        source: "manual",
        promptChanged: !!(sh.review && sh.review.promptChanged),
      });
      saveProject();
      syncShotReviewCardDom(sh);
    };

    card.append(hd, lvlBar, cTa);
    return card;
  }

  function openChapterReviewModal(work, chapter, effAssets) {
    const w = work || state.project;
    const ch = chapter || curChapter();
    if (!w || !ch) return;
    const shots = Array.isArray(ch.shots) ? ch.shots : [];
    const assets = Array.isArray(effAssets) ? effAssets : C().getChapterEffectiveAssets(w, ch);
    const levels = C().SHOT_REVIEW_LEVELS || [];
    let filterMode = "all"; // all | redo | pass | none

    const wrap = el("div", "dr-col");
    wrap.style.minWidth = "min(860px, 88vw)";
    const topBar = el("div", "dr-row dr-between");
    topBar.style.flexWrap = "wrap";
    const filterSeg = el("div", "dr-seg");
    const summaryEl = el("span", "dr-mu dr-mono");
    const listEl = el("div", "dr-review-board-list");
    const mcpAllB = el("button", "dr-btn xs cyan", "MCP 批量审片指令");
    mcpAllB.type = "button";
    mcpAllB.onclick = () => {
      const msg = buildShotReviewMcpPrompt(w, ch, null);
      if (ST() && ST().showMcpPromptPopover) ST().showMcpPromptPopover({ title: `${ch.title} · 批量审片 MCP 指令`, text: msg, notify });
      else if (typeof appClipboardWrite === "function") { appClipboardWrite(msg); notify("已复制批量审片 MCP 指令", "ok"); }
    };

    const drawBoard = () => {
      let passCnt = 0; let redoCnt = 0; let noneCnt = 0;
      shots.forEach((s) => {
        const m = C().shotReviewMetaOf(s);
        if (!m.reviewed) noneCnt++;
        else if (m.redoLevel === 0) passCnt++;
        else if (m.redoLevel >= 3) redoCnt++;
      });
      summaryEl.textContent = `通过 ${passCnt} · 建议重做(≥3) ${redoCnt} · 未审 ${noneCnt}`;
      filterSeg.innerHTML = "";
      [["all", "全部"], ["redo", `建议重做≥3 (${redoCnt})`], ["pass", `通过 (${passCnt})`], ["none", `未审 (${noneCnt})`]].forEach(([id, lbl]) => {
        const b = el("button", filterMode === id ? "on" : "", lbl);
        b.type = "button";
        b.onclick = () => { filterMode = id; drawBoard(); };
        filterSeg.appendChild(b);
      });

      listEl.innerHTML = "";
      const filtered = shots.filter((s) => {
        const m = C().shotReviewMetaOf(s);
        if (filterMode === "redo") return m.reviewed && m.redoLevel >= 3;
        if (filterMode === "pass") return m.reviewed && m.redoLevel === 0;
        if (filterMode === "none") return !m.reviewed;
        return true;
      });
      if (!filtered.length) {
        listEl.appendChild(el("div", "dr-mu", "当前筛选下暂无片段。"));
        return;
      }
      filtered.forEach((s) => {
        const m = C().shotReviewMetaOf(s);
        const take = C().selectedTakeOf(s);
        const tp = (take && take.path) || (s.continuity && s.continuity.startFramePath) || "";
        const row = el("div", "dr-review-board-row" + (m.autoSelectForBatch ? " is-redo" : ""));

        const th = el("div", "dr-review-board-thumb");
        if (tp) {
          th.appendChild(createThumbImg(tp, { edge: 200, container: th, fallbackText: s.code }));
          th.title = "点击预览当前片段素材";
          th.onclick = () => { if (typeof window.openFilePeek === "function") window.openFilePeek(tp); };
        } else {
          th.textContent = s.code;
        }

        const mid = el("div", "dr-col");
        mid.style.cssText = "flex:1;min-width:0;gap:5px;";
        const r1 = el("div", "dr-row dr-between");
        r1.style.flexWrap = "wrap";
        const lt = el("div", "dr-row");
        lt.style.gap = "6px";
        lt.appendChild(el("strong", "dr-mono", `${s.code}${s.title ? " · " + s.title : ""}`));
        if (m.promptChanged) lt.appendChild(el("span", "dr-chip wa", "⚠ 提示词已改"));
        if (m.reviewed && !m.promptChanged) lt.appendChild(el("span", "dr-mu", m.source === "manual" ? "人工" : "Agent"));
        const lvSel = el("select", "dr-select sm");
        const oNone = el("option", "", "未审片");
        oNone.value = "-1";
        if (!m.reviewed) oNone.selected = true;
        lvSel.appendChild(oNone);
        levels.forEach((lvMeta) => {
          const o = el("option", "", `${lvMeta.level}级 · ${lvMeta.label}${lvMeta.autoCheck ? "（自动重做）" : ""}`);
          o.value = String(lvMeta.level);
          if (m.reviewed && m.redoLevel === lvMeta.level) o.selected = true;
          lvSel.appendChild(o);
        });
        lvSel.onchange = () => {
          const nv = Number(lvSel.value);
          if (nv < 0) C().applyShotReview(s, { clear: true });
          else C().applyShotReview(s, { redoLevel: nv, comment: s.review ? s.review.comment : "", source: "manual", promptChanged: nv === 0 ? false : !!(s.review && s.review.promptChanged) });
          saveProject();
          drawBoard();
          render();
        };
        r1.append(lt, lvSel);

        const cInp = document.createElement("input");
        cInp.type = "text";
        cInp.className = "dr-input sm";
        cInp.placeholder = "审片评价 / 重做原因…";
        cInp.value = m.comment || "";
        cInp.onchange = () => {
          const curLv = s.review ? s.review.redoLevel : 0;
          C().applyShotReview(s, { redoLevel: curLv, comment: cInp.value.trim(), source: "manual", promptChanged: !!(s.review && s.review.promptChanged) });
          saveProject();
          syncShotReviewCardDom(s);
        };
        mid.append(r1, cInp);
        row.append(th, mid);
        listEl.appendChild(row);
      });
    };

    const rt = el("div", "dr-row-nw");
    rt.append(summaryEl, mcpAllB);
    topBar.append(filterSeg, rt);
    wrap.append(topBar, listEl);
    drawBoard();

    openModal(`审片总览 · ${ch.title}（${shots.length} 片段）`, wrap, [
      { label: "关闭", onClick: closeModal },
      {
        label: "打开批量生成预览（自动勾选 ≥3 级）",
        primary: true,
        onClick: () => {
          closeModal();
          openBatchVideoGenPreviewModal(w, ch, assets);
        },
      },
    ], { wide: true, width: "min(920px, 92vw)" });
  }

  /* ── 批量生成预览弹窗（汇总本章全部/选定片段编译结果并一键并发生成）──────── */
  function openBatchVideoGenPreviewModal(work, chapter, effAssets) {
    const w = work || state.project;
    const ch = chapter || curChapter();
    if (!w || !ch) return;
    const shots = Array.isArray(ch.shots) ? ch.shots : [];
    const assets = Array.isArray(effAssets) ? effAssets : C().getChapterEffectiveAssets(w, ch);
    const hasVideoTake = (s) => Array.isArray(s && s.takes) && s.takes.some((t) => t && t.kind === "video" && t.path);
    const shouldAutoRedo = (s) => C().shotReviewMetaOf(s).autoSelectForBatch;

    // 每个片段的「生成前健康检查」：未解析 @引用 / 绑定资产无参考图 / 参考图本地文件缺失 / 上镜尾帧前序未就绪
    const healthCache = new Map();
    const missingFilePathSet = new Set();
    let userTouchedSel = false;
    const shotHealth = (s) => {
      if (!s) return { unresolved: [], missingAssets: [], missingFiles: [], prevTailBlocked: false, prevTailSrc: "", refPaths: [], bad: false };
      const cached = healthCache.get(s.id);
      if (cached) return cached;
      const vn0 = s.videoNode || {};
      let compiled0 = null;
      try {
        const copy0 = C().clone(s);
        if (typeof C().brandOfModel === "function" && typeof C().resolvePromptForBrand === "function") {
          const br0 = C().resolvePromptForBrand(copy0, C().brandOfModel(vn0.model, vn0.providerId, "video"), "video");
          if ((br0.status === "exact" || br0.status === "shared") && br0.target && br0.target.prompt) {
            copy0.promptText = br0.target.prompt;
            copy0.visualPrompt = br0.target.prompt;
          }
        }
        compiled0 = C().compileShotPrompt(copy0, w, ch, copy0.promptFormat, { includeAlignedAudio: !!vn0.useAlignedAudioRef });
      } catch (_) {}
      let dep0 = null;
      try { dep0 = C().detectShotPrevTailDependency(s, ch); } catch (_) {}
      const refPaths = [];
      if (compiled0) {
        (compiled0.refImageBindings || []).forEach((b) => { if (b && b.path) refPaths.push({ path: b.path, name: b.name || b.handle || b.tag }); });
        [compiled0.firstFrame, compiled0.lastFrame].forEach((fp) => { if (fp) refPaths.push({ path: fp, name: "首/尾帧" }); });
      }
      const h = {
        unresolved: compiled0 && Array.isArray(compiled0.unresolvedHandles) ? compiled0.unresolvedHandles.slice() : [],
        missingAssets: compiled0 && Array.isArray(compiled0.missingRefAssets) ? compiled0.missingRefAssets.map((m) => m.name) : [],
        missingFiles: refPaths.filter((r) => missingFilePathSet.has(r.path)).map((r) => r.name),
        prevTailBlocked: !!(dep0 && dep0.enabled && !dep0.ready),
        prevTailSrc: dep0 && dep0.sourceShotCode ? dep0.sourceShotCode : "",
        refPaths,
      };
      h.bad = !!(h.unresolved.length || h.missingAssets.length || h.missingFiles.length || h.prevTailBlocked);
      healthCache.set(s.id, h);
      return h;
    };
    const refIssueOf = (s) => {
      const h = shotHealth(s);
      const parts = [];
      if (h.unresolved.length) parts.push(`未解析引用 ${h.unresolved.map((x) => "@" + x).join("、")}`);
      if (h.missingAssets.length) parts.push(`缺参考图（${h.missingAssets.join("、")}）`);
      if (h.missingFiles.length) parts.push(`参考图文件丢失（${h.missingFiles.join("、")}）`);
      if (h.prevTailBlocked) parts.push(`上镜尾帧未就绪${h.prevTailSrc ? `（← ${h.prevTailSrc}）` : ""}`);
      return parts;
    };

    const selectedIds = new Set(
      shots.filter((s) => s && (!hasVideoTake(s) || shouldAutoRedo(s)) && !shotHealth(s).bad).map((s) => s.id),
    );
    const chapterHasPrevTail = shots.some((s) => {
      try { return !!(s && C().detectShotPrevTailDependency(s, ch).enabled); } catch (_) { return false; }
    });
    const defaultConc = chapterHasPrevTail ? "1" : "0";

    const rowStates = new Map(); // shotId -> { status: idle|running|done|error, msg, taskId, canResume }
    let running = false;
    let aborted = false;

    const getRecoverableEntries = () => {
      const out = [];
      for (const s of shots) {
        if (!s) continue;
        const st = rowStates.get(s.id);
        if (st && st.status === "error" && st.canResume && st.taskId) {
          out.push({ shot: s, taskId: st.taskId });
        }
      }
      return out;
    };

    const wrap = el("div", "dr-col");
    wrap.style.minWidth = "min(860px, 88vw)";

    const topBar = el("div", "dr-row dr-between");
    const selBtns = el("div", "dr-row");
    const countChip = el("span", "dr-chip ok dr-mono", "");
    const statusTxt = el("span", "dr-mu", "");
    const concSel = el("select", "dr-select sm");
    concSel.title = "批量生成并发数（本地 H3 单卡仍自动排队避免显存冲突）";
    [["0", "全部并发"], ["4", "并发 4"], ["3", "并发 3"], ["2", "并发 2"], ["1", "串行 1"]].forEach(([v, lbl]) => {
      const opt = el("option", "", lbl);
      opt.value = v;
      if (v === defaultConc) opt.selected = true;
      concSel.appendChild(opt);
    });
    const abortBtn = el("button", "dr-btn xs bad", "停止派发剩余");
    abortBtn.type = "button";
    abortBtn.style.display = "none";
    abortBtn.onclick = () => {
      aborted = true;
      abortBtn.disabled = true;
      statusTxt.textContent = "已停止派发剩余任务（已提交任务继续在后台运行）…";
    };

    const resumeAllBtn = el("button", "dr-btn xs pri", "🔄 续连全部未收回");
    resumeAllBtn.type = "button";
    resumeAllBtn.style.display = "none";
    const syncResumeAllBtn = () => {
      const rec = getRecoverableEntries();
      if (!running && rec.length > 0) {
        resumeAllBtn.style.display = "";
        resumeAllBtn.textContent = `🔄 续连全部未收回 (${rec.length})`;
      } else {
        resumeAllBtn.style.display = "none";
      }
    };

    const listEl = el("div", "dr-bvg-list");
    const warnBar = el("div", "dr-bvg-warn-bar");
    warnBar.style.display = "none";
    const refWarnBar = el("div", "dr-bvg-warn-bar");
    refWarnBar.style.display = "none";
    const refreshRefWarnBar = () => {
      refWarnBar.innerHTML = "";
      const badSel = shots.filter((s) => s && selectedIds.has(s.id) && shotHealth(s).bad);
      if (!badSel.length) { refWarnBar.style.display = "none"; return; }
      refWarnBar.style.display = "flex";
      const txt = el("div", "dr-bvg-warn-txt");
      txt.textContent = `⚠ 已勾选的 ${badSel.length} 个片段存在参考素材问题：` + badSel.slice(0, 4).map((s) => `${s.code || s.id}（${refIssueOf(s).join("；")}）`).join("、") + (badSel.length > 4 ? ` 等` : "");
      const act = el("div", "dr-row-nw");
      const skipB = el("button", "dr-btn xs warn", "取消勾选这些片段");
      skipB.type = "button";
      skipB.onclick = () => {
        if (running) return;
        userTouchedSel = true;
        badSel.forEach((s) => selectedIds.delete(s.id));
        drawList();
      };
      act.appendChild(skipB);
      refWarnBar.append(txt, act);
    };

    let confirmBtnRef = null;
    const syncConfirmBtnLabel = () => {
      if (!confirmBtnRef) return;
      confirmBtnRef.textContent = Number(concSel.value) === 1 ? "批量确认并串行生成" : "批量确认并并发生成";
    };

    const getBatchPrevTailConflict = () => (
      typeof C().analyzeBatchPrevTailConflicts === "function"
        ? C().analyzeBatchPrevTailConflicts(shots, selectedIds, ch)
        : { hasDependency: false, hasConcurrencyConflict: false, dependentShots: [], conflictShots: [], missingSourceShots: [] }
    );

    const clearPrevTailForShots = async (targetShotIds) => {
      const idSet = new Set(targetShotIds || []);
      let cnt = 0;
      for (const s of shots) {
        if (!s || !idSet.has(s.id)) continue;
        const r = C().clearShotPrevTailDependency(s);
        if (r && r.changed) cnt++;
      }
      if (cnt > 0) {
        saveProject();
        await saveProjectNow();
        notify(`已取消 ${cnt} 个片段的上一镜尾帧首帧参考`, "ok");
      }
      return cnt;
    };

    const refreshWarnBar = () => {
      const cf = getBatchPrevTailConflict();
      const isSerial = Number(concSel.value) === 1;
      const showWarn = (cf.hasConcurrencyConflict && !isSerial) || cf.missingSourceShots.length > 0;
      warnBar.innerHTML = "";
      if (!showWarn) {
        warnBar.style.display = "none";
        return;
      }
      warnBar.style.display = "flex";
      const txtWrap = el("div", "dr-bvg-warn-txt");
      const parts = [];
      if (cf.hasConcurrencyConflict && !isSerial) {
        const names = cf.conflictShots.filter((x) => x.sourceInBatch).map((x) => `${x.shotCode}←${x.sourceShotCode || "?"}`);
        if (names.length) parts.push(`并发冲突：${names.join("、")} 依赖本批前序视频尾帧，并发将无法提取首帧，请改为串行生成`);
      }
      if (cf.missingSourceShots.length) {
        const miss = cf.missingSourceShots.map((x) => `${x.shotCode}(缺 ${x.sourceShotCode || "前序"})`);
        parts.push(`缺失前序视频：${miss.join("、")}（即使串行也无法提取尾帧）`);
      }
      txtWrap.textContent = `⚠ ${parts.join("；")}`;
      const actWrap = el("div", "dr-row-nw");
      if (!isSerial && cf.conflictShots.some((x) => x.sourceInBatch)) {
        const toSerialB = el("button", "dr-btn xs warn", "切换为串行生成");
        toSerialB.type = "button";
        toSerialB.onclick = () => {
          concSel.value = "1";
          syncConfirmBtnLabel();
          refreshWarnBar();
        };
        actWrap.appendChild(toSerialB);
      }
      const clrB = el("button", "dr-btn xs", "一键取消首帧参考");
      clrB.type = "button";
      clrB.onclick = async () => {
        if (running) return;
        await clearPrevTailForShots(cf.dependentShots.map((x) => x.shotId));
        drawList();
      };
      actWrap.appendChild(clrB);
      warnBar.append(txtWrap, actWrap);
    };

    const showPrevTailConflictConfirm = (cf, isSerial) => new Promise((resolve) => {
      const mask = el("div", "dr-mask");
      mask.style.zIndex = "10020";
      const box = el("div", "dr-modal");
      box.style.width = "min(560px, 92vw)";
      const hd = el("div", "dr-modal-hd");
      hd.appendChild(el("span", "dr-modal-title", "检测到首帧衔接依赖（需串行生成）"));
      const xB = el("button", "dr-btn xs", "✕");
      xB.type = "button";
      hd.appendChild(xB);

      const bd = el("div", "dr-modal-bd dr-col");
      bd.style.gap = "10px";
      const reason = el("div", "", "以下片段通过 MCP 或提示词要求使用上一镜视频尾帧作为首帧。并发生成时前序视频尚未产出，将无法提取首帧：");
      bd.appendChild(reason);
      const ul = el("div", "dr-col");
      ul.style.gap = "4px";
      (cf.conflictShots.length ? cf.conflictShots : cf.dependentShots).forEach((item) => {
        const tags = [];
        if (item.byContinuity) tags.push("MCP衔接");
        if (item.byPrompt) tags.push(item.matchedTokens.join("/"));
        const stateTxt = !item.sourceShotId
          ? "无前序片段"
          : item.sourceInBatch
            ? `依赖本批 ${item.sourceShotCode}`
            : item.needsSourceVideo
              ? `${item.sourceShotCode} 尚无视频`
              : `依赖 ${item.sourceShotCode}`;
        ul.appendChild(el("div", "dr-chip wa dr-mono", `${item.shotCode} · ${stateTxt}（${tags.join(" + ")}）`));
      });
      bd.appendChild(ul);
      if (cf.missingSourceShots.length) {
        bd.appendChild(el("div", "dr-mu", "注意：部分依赖的前序片段不在本批且尚无视频，即使串行也无法提取尾帧，请先生成前序片段或一键取消首帧参考。"));
      }

      const ft = el("div", "dr-modal-ft");
      const cleanup = (ans) => {
        document.removeEventListener("keydown", onKey, true);
        if (mask.parentNode) mask.parentNode.removeChild(mask);
        resolve(ans);
      };
      const onKey = (ev) => {
        if (ev.key === "Escape") {
          ev.stopPropagation();
          cleanup("cancel");
        }
      };
      document.addEventListener("keydown", onKey, true);
      xB.onclick = () => cleanup("cancel");

      const bCancel = el("button", "dr-btn", "返回调整");
      bCancel.type = "button";
      bCancel.onclick = () => cleanup("cancel");
      const bClear = el("button", "dr-btn warn", cf.missingSourceShots.length || isSerial ? "一键取消首帧参考并继续" : "一键取消首帧参考并继续并发");
      bClear.type = "button";
      bClear.onclick = () => cleanup("clear_and_parallel");
      const bSerial = el("button", "dr-btn pri", isSerial ? "仍按串行继续" : "改为串行生成（推荐）");
      bSerial.type = "button";
      bSerial.onclick = () => cleanup("serial");

      // 前序片段不在本批且尚无视频时，串行也无法提取首帧：不提供放行按钮
      if (cf.missingSourceShots.length) ft.append(bCancel, bClear);
      else ft.append(bCancel, bClear, bSerial);
      box.append(hd, bd, ft);
      mask.appendChild(box);
      document.body.appendChild(mask);
    });

    const showRefHealthConfirm = (badList) => new Promise((resolve) => {
      const mask = el("div", "dr-mask");
      mask.style.zIndex = "10020";
      const box = el("div", "dr-modal");
      box.style.width = "min(600px, 92vw)";
      const hd = el("div", "dr-modal-hd");
      hd.appendChild(el("span", "dr-modal-title", "检测到参考素材缺失，仍要生成吗？"));
      const xB = el("button", "dr-btn xs", "✕");
      xB.type = "button";
      hd.appendChild(xB);
      const bd = el("div", "dr-modal-bd dr-col");
      bd.style.gap = "8px";
      bd.appendChild(el("div", "", "以下片段的提示词引用了不存在的素材、绑定素材没有参考图、参考图文件丢失，或上镜尾帧前序未就绪；直接生成可能浪费额度且结果与预期不符："));
      const ul = el("div", "dr-col");
      ul.style.cssText = "gap:4px;max-height:40vh;overflow-y:auto;";
      badList.forEach((s) => {
        ul.appendChild(el("div", "dr-chip wa", `${s.code || s.id}${s.title ? " · " + s.title : ""}：${refIssueOf(s).join("；")}`));
      });
      bd.appendChild(ul);
      const ft = el("div", "dr-modal-ft");
      const cleanup = (ans) => {
        document.removeEventListener("keydown", onKey, true);
        if (mask.parentNode) mask.parentNode.removeChild(mask);
        resolve(ans);
      };
      const onKey = (ev) => {
        if (ev.key === "Escape") { ev.stopPropagation(); cleanup("cancel"); }
      };
      document.addEventListener("keydown", onKey, true);
      xB.onclick = () => cleanup("cancel");
      const bCancel = el("button", "dr-btn", "返回调整");
      bCancel.type = "button";
      bCancel.onclick = () => cleanup("cancel");
      const bForce = el("button", "dr-btn warn", "仍然生成全部");
      bForce.type = "button";
      bForce.onclick = () => cleanup("force");
      const bSkip = el("button", "dr-btn pri", "跳过这些片段并继续");
      bSkip.type = "button";
      bSkip.onclick = () => cleanup("skip");
      ft.append(bCancel, bForce, bSkip);
      box.append(hd, bd, ft);
      mask.appendChild(box);
      document.body.appendChild(mask);
    });

    const refreshCount = () => {
      let sumCoins = 0;
      let sumYuan = 0;
      let hasRelay = false;
      const cfgProvs = (typeof S !== "undefined" && S && S.config && Array.isArray(S.config.providers)) ? S.config.providers : [];
      const provs = freshVideoProviders();
      if (typeof window.costRelayVideoQuote === "function") {
        shots.forEach((s) => {
          if (!s || !selectedIds.has(s.id)) return;
          const vn = s.videoNode || {};
          if ((vn.engineType || "cloud") !== "cloud") return;
          const pid = vn.providerId || (w.look && w.look.defaultVideoProviderId);
          const pvEntry = provs.find((p) => p && p.id === pid);
          const pObj = cfgProvs.find((p) => p && p.id === pid) || (pvEntry && pvEntry._virtualProv) || null;
          if (!pObj || String(pObj.source || "") !== "mtnode-relay") return;
          const q = window.costRelayVideoQuote(pObj, vn.model, vn.resolution || "720P", vn.duration == null ? (s.durationSec || 5) : vn.duration);
          if (q) {
            hasRelay = true;
            sumCoins += q.estCoins;
            sumYuan += q.estYuan;
          }
        });
      }
      countChip.textContent = hasRelay
        ? `已选 ${selectedIds.size} / ${shots.length} 片段 · 预计 ${sumCoins} 鲸圆币 (¥${sumYuan.toFixed(2)})`
        : `已选 ${selectedIds.size} / ${shots.length} 片段`;
      refreshWarnBar();
      refreshRefWarnBar();
    };

    const drawList = () => {
      const prevScroll = listEl.scrollTop;
      listEl.innerHTML = "";
      refreshCount();
      if (!shots.length) {
        listEl.appendChild(el("div", "dr-mu", "当前章节暂无片段。"));
        return;
      }
      const provs = freshVideoProviders();
      shots.forEach((s) => {
        if (!s) return;
        const vn = s.videoNode || {};
        const shotCopy = C().clone(s);
        if (typeof C().brandOfModel === "function" && typeof C().resolvePromptForBrand === "function") {
          const engBrand = C().brandOfModel(vn.model, vn.providerId, "video");
          const br = C().resolvePromptForBrand(shotCopy, engBrand, "video");
          if ((br.status === "exact" || br.status === "shared") && br.target && br.target.prompt) {
            shotCopy.promptText = br.target.prompt;
            shotCopy.visualPrompt = br.target.prompt;
          }
        }
        const compiled = C().compileShotPrompt(shotCopy, w, ch, shotCopy.promptFormat, { includeAlignedAudio: !!vn.useAlignedAudioRef });
        const st = rowStates.get(s.id) || { status: "idle", msg: "" };
        const row = el("div", "dr-bvg-row" + (st.status !== "idle" ? ` is-${st.status}` : ""));

        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = selectedIds.has(s.id);
        cb.disabled = running;
        cb.style.marginTop = "4px";
        cb.onchange = () => {
          userTouchedSel = true;
          if (cb.checked) selectedIds.add(s.id);
          else selectedIds.delete(s.id);
          refreshCount();
        };

        const body = el("div", "dr-bvg-body");
        const hd = el("div", "dr-row dr-between");
        const hdLt = el("div", "dr-row");
        hdLt.style.flexWrap = "wrap";
        hdLt.appendChild(el("strong", "dr-mono", `${s.code}${s.title ? " · " + s.title : ""}`));
        const engType = vn.engineType || "cloud";
        const wantedPid = vn.providerId || (w.look && w.look.defaultVideoProviderId) || "";
        const provObj = engType === "cloud"
          ? (wantedPid ? (provs.find((p) => p && p.id === wantedPid) || null) : (provs[0] || null))
          : null;
        const modelLabel = engType === "local_h3"
          ? `本地 H3 (${vn.h3Mode || "fl2va"})`
          : engType === "cloud_compute"
            ? "云算力 H3"
            : `${(provObj && provObj.name) || (wantedPid ? `不可用(${wantedPid})` : "云端")} · ${vn.model || "默认"}`;
        hdLt.append(
          el("span", "dr-chip", modelLabel),
          el("span", "dr-chip dr-mono", `${String(vn.resolution || "720P").toUpperCase()} · ${vn.ratio || (w.look && w.look.aspectRatio) || "16:9"} · ${vn.duration == null ? (s.durationSec || 5) : vn.duration}s`),
          el("span", "dr-chip", `图 ${(compiled.refImages || []).length}`),
        );
        if (engType === "cloud" && typeof window.costRelayVideoQuote === "function") {
          const cfgProvs = (typeof S !== "undefined" && S && S.config && Array.isArray(S.config.providers)) ? S.config.providers : [];
          const pid = vn.providerId || (w.look && w.look.defaultVideoProviderId);
          const pvEntry = provs.find((p) => p && p.id === pid);
          const pObj = cfgProvs.find((p) => p && p.id === pid) || (pvEntry && pvEntry._virtualProv) || null;
          const q = pObj ? window.costRelayVideoQuote(pObj, vn.model, vn.resolution || "720P", vn.duration == null ? (s.durationSec || 5) : vn.duration) : null;
          if (q) {
            const cChip = el("span", "dr-chip dr-mono" + (q.insufficient ? " wa" : " ok"), `${q.estCoins}币 / ¥${q.estYuan.toFixed(2)}`);
            cChip.title = `${q.tierLine}\n${q.estimateLine}`;
            hdLt.appendChild(cChip);
          }
        }
        const revMeta = C().shotReviewMetaOf(s);
        if (hasVideoTake(s)) hdLt.appendChild(el("span", "dr-chip ok", "已有 Take"));
        if (revMeta.reviewed) {
          hdLt.appendChild(el("span", `dr-review-pill lv-${revMeta.redoLevel}`, `${revMeta.levelMeta.short}${revMeta.promptChanged ? "·词改" : ""}`));
        }
        if (st.status === "idle" && findActiveVideoGenJobs(s.id, w.id).length > 0) {
          hdLt.appendChild(el("span", "dr-chip wa", "⏳ 已有任务生成中"));
        }
        if (vn.useAlignedAudioRef) hdLt.appendChild(el("span", "dr-chip ok", "🎵 对轨音频"));
        const ptDep = typeof C().detectShotPrevTailDependency === "function" ? C().detectShotPrevTailDependency(s, ch) : null;
        if (ptDep && ptDep.enabled) {
          hdLt.appendChild(el("span", "dr-chip " + (ptDep.needsSourceVideo ? "er" : "wa"), `🔗 接上镜尾帧（← ${ptDep.sourceShotCode || "无前序"}）`));
        }
        const unusedCnt = Array.isArray(compiled.unusedRefImages) ? compiled.unusedRefImages.length : 0;
        if (unusedCnt > 0) hdLt.appendChild(el("span", "dr-chip wa", `⚠ ${unusedCnt} 未引用`));
        const hh = shotHealth(s);
        if (hh.unresolved.length) {
          const c1 = el("span", "dr-chip er", `⚠ 未解析 ${hh.unresolved.map((x) => "@" + x).join(" ")}`);
          c1.title = "提示词引用了不存在或未激活的 @素材";
          hdLt.appendChild(c1);
        }
        if (hh.missingAssets.length) {
          const c2 = el("span", "dr-chip er", `⚠ 缺参考图 ${hh.missingAssets.join("、")}`);
          c2.title = "绑定/引用的素材没有可用的参考图像";
          hdLt.appendChild(c2);
        }
        if (hh.missingFiles.length) {
          const c3 = el("span", "dr-chip er", `⚠ 参考图文件丢失 ${hh.missingFiles.join("、")}`);
          c3.title = "参考图的本地文件不存在或已被移动";
          hdLt.appendChild(c3);
        }
        if (hh.prevTailBlocked) {
          const c4 = el("span", "dr-chip wa", `⚠ 上镜尾帧未就绪${hh.prevTailSrc ? "（← " + hh.prevTailSrc + "）" : ""}`);
          c4.title = "前序片段尚无视频，无法提取尾帧作为首帧";
          hdLt.appendChild(c4);
        }

        const hdRt = el("div", "dr-row-nw");
        if (st.status === "running") hdRt.appendChild(el("span", "dr-chip run", st.msg || "生成中…"));
        else if (st.status === "done") hdRt.appendChild(el("span", "dr-chip ok", st.msg || "✓ 完成"));
        else if (st.status === "error") {
          const eChip = el("span", "dr-chip er", "✗ 失败");
          eChip.title = st.msg || "";
          hdRt.appendChild(eChip);
          if (st.canResume && st.taskId) {
            const rBtn = el("button", "dr-btn xs", "🔄 断点续连");
            rBtn.type = "button";
            rBtn.disabled = running;
            rBtn.title = `不重新提交，直接断点续连拉回任务 ${st.taskId}`;
            rBtn.onclick = () => { void resumeSingleShot(s, st.taskId); };
            hdRt.appendChild(rBtn);
          }
        }
        const lvSel = document.createElement("select");
        lvSel.className = "dr-select sm dr-bvg-lv-sel";
        lvSel.disabled = running;
        lvSel.title = "人工调整审片重做建议等级（≥3 级自动勾选）";
        const oUn = el("option", "", "未审");
        oUn.value = "-1";
        if (!revMeta.reviewed) oUn.selected = true;
        lvSel.appendChild(oUn);
        (C().SHOT_REVIEW_LEVELS || []).forEach((lm) => {
          const o = el("option", "", `${lm.level}·${lm.label}`);
          o.value = String(lm.level);
          if (revMeta.reviewed && revMeta.redoLevel === lm.level) o.selected = true;
          lvSel.appendChild(o);
        });
        lvSel.onchange = () => {
          const nv = Number(lvSel.value);
          if (nv < 0) C().applyShotReview(s, { clear: true });
          else C().applyShotReview(s, { redoLevel: nv, comment: s.review ? s.review.comment : "", source: "manual", promptChanged: nv === 0 ? false : !!(s.review && s.review.promptChanged) });
          if (nv >= 3) selectedIds.add(s.id);
          else if (hasVideoTake(s)) selectedIds.delete(s.id);
          saveProject();
          drawList();
        };
        const detailB = el("button", "dr-btn xs", "单镜详情");
        detailB.type = "button";
        detailB.disabled = running;
        detailB.onclick = () => openVideoGenPreviewModal(s, w, ch, assets);
        hdRt.append(lvSel, detailB);
        hd.append(hdLt, hdRt);

        const pTxt = el("div", "dr-bvg-prompt", compiled.prompt || "（空提示词）");
        body.append(hd);
        if (revMeta.comment) {
          body.appendChild(el("div", "dr-bvg-review", `审片意见：${revMeta.comment}`));
        }
        body.appendChild(pTxt);
        if (st.status === "error" && st.msg) {
          body.appendChild(el("div", "dr-mu", `错误：${st.msg}${st.taskId ? `（任务号：${st.taskId}）` : ""}`));
        }
        row.append(cb, body);
        listEl.appendChild(row);
      });
      syncResumeAllBtn();
      if (prevScroll > 0) listEl.scrollTop = prevScroll;
    };

    const resumeSingleShot = async (s, taskId, opts) => {
      const o = opts && typeof opts === "object" ? opts : {};
      const tid = String(taskId || "").trim();
      if (!s || !tid) return { ok: false, error: "缺少任务号" };
      if (!window.MTDirectorMcp || typeof window.MTDirectorMcp.execute !== "function") {
        notify("导演台执行桥未就绪", "err");
        return { ok: false, error: "导演台执行桥未就绪" };
      }
      if (!o.batchMode && running) return { ok: false, error: "当前已有任务运行中" };
      if (!o.batchMode) {
        running = true;
        concSel.disabled = true;
      }
      rowStates.set(s.id, { status: "running", msg: `断点续连中 · ${tid}`, taskId: tid, canResume: true });
      drawList();
      try {
        const r = await window.MTDirectorMcp.execute(
          "generate_shot_video",
          { workId: w.id, chapterId: ch.id, shotId: s.id, data: { resumeTaskId: tid } },
          { fromUi: true },
        );
        if (r && r.ok) {
          const tkTag = r.take && r.take.suffix ? ` · ${r.take.suffix}` : "";
          const tlTag = r.timelineAction === "inserted" ? " · 已入轨" : r.timelineAction === "updated" ? " · 已更新轨道" : "";
          rowStates.set(s.id, { status: "done", msg: `✓ 已续连收回${tkTag}${tlTag}`, taskId: tid, canResume: false });
          if (!o.batchMode) {
            notify(`已成功断点续连收回 ${s.code || s.id}`, "ok");
            await reloadCurrentWork();
          }
          return { ok: true };
        }
        const errMsg = (r && r.error) || "断点续连失败";
        const nextTid = String((r && r.taskId) || tid).trim();
        const stillCan = r && r.canResume === false ? false : !!nextTid;
        rowStates.set(s.id, { status: "error", msg: errMsg, taskId: nextTid, canResume: stillCan });
        if (!o.batchMode) notify(`${s.code || s.id} 断点续连失败：${errMsg}`, "warn");
        return { ok: false, error: errMsg };
      } catch (err) {
        const errMsg = (err && err.message) || "断点续连异常";
        const nextTid = String((err && err.taskId) || tid).trim();
        rowStates.set(s.id, { status: "error", msg: errMsg, taskId: nextTid, canResume: !!nextTid });
        if (!o.batchMode) notify(`${s.code || s.id} 断点续连异常：${errMsg}`, "warn");
        return { ok: false, error: errMsg };
      } finally {
        if (!o.batchMode) {
          running = false;
          concSel.disabled = false;
        }
        drawList();
      }
    };

    resumeAllBtn.onclick = async () => {
      if (running) return;
      const entries = getRecoverableEntries();
      if (!entries.length) return;
      running = true;
      aborted = false;
      concSel.disabled = true;
      abortBtn.disabled = false;
      abortBtn.style.display = "";
      syncResumeAllBtn();
      const limit = Number(concSel.value) || 0;
      const maxWorkers = limit > 0 ? Math.min(limit, entries.length) : entries.length;
      let nextIdx = 0;
      let okCnt = 0;
      let failCnt = 0;
      let inFlight = 0;
      const updateResumeStatus = () => {
        statusTxt.textContent = `断点续连中：进行中 ${inFlight} · 收回 ${okCnt} · 仍失败 ${failCnt} / 共 ${entries.length}`;
        drawList();
      };
      const workers = Array.from({ length: maxWorkers }, async () => {
        while (!aborted) {
          const idx = nextIdx++;
          if (idx >= entries.length) break;
          const item = entries[idx];
          if (idx > 0 && idx < maxWorkers) {
            await new Promise((res) => setTimeout(res, 350 * Math.min(idx, 12)));
          }
          if (aborted) break;
          inFlight += 1;
          updateResumeStatus();
          const res = await resumeSingleShot(item.shot, item.taskId, { batchMode: true });
          if (res && res.ok) okCnt += 1;
          else failCnt += 1;
          inFlight = Math.max(0, inFlight - 1);
          updateResumeStatus();
        }
      });
      await Promise.all(workers);
      running = false;
      concSel.disabled = false;
      abortBtn.style.display = "none";
      statusTxt.textContent = `续连完成：收回 ${okCnt} · 仍失败 ${failCnt}`;
      notify(`断点续连结束：成功收回 ${okCnt} · 仍失败 ${failCnt}`, failCnt ? "warn" : "ok");
      drawList();
      await reloadCurrentWork();
    };

    const mkSelBtn = (lbl, fn) => {
      const b = el("button", "dr-btn xs", lbl);
      b.type = "button";
      b.onclick = () => {
        if (running) return;
        userTouchedSel = true;
        fn();
        drawList();
      };
      return b;
    };
    selBtns.append(
      mkSelBtn("全选", () => shots.forEach((s) => { if (s) selectedIds.add(s.id); })),
      mkSelBtn("建议重做(≥3级)", () => {
        selectedIds.clear();
        shots.forEach((s) => { if (s && shouldAutoRedo(s)) selectedIds.add(s.id); });
      }),
      mkSelBtn("未生成+重做", () => {
        selectedIds.clear();
        shots.forEach((s) => { if (s && (!hasVideoTake(s) || shouldAutoRedo(s))) selectedIds.add(s.id); });
      }),
      mkSelBtn("仅未生成", () => {
        selectedIds.clear();
        shots.forEach((s) => { if (s && !hasVideoTake(s)) selectedIds.add(s.id); });
      }),
      mkSelBtn("反选", () => {
        shots.forEach((s) => {
          if (!s) return;
          if (selectedIds.has(s.id)) selectedIds.delete(s.id);
          else selectedIds.add(s.id);
        });
      }),
      mkSelBtn("全不选", () => selectedIds.clear()),
      countChip,
    );
    const rtInfo = el("div", "dr-row");
    rtInfo.append(concSel, statusTxt, resumeAllBtn, abortBtn);
    topBar.append(selBtns, rtInfo);
    wrap.append(topBar, warnBar, refWarnBar, listEl);
    concSel.onchange = () => {
      syncConfirmBtnLabel();
      refreshWarnBar();
    };
    drawList();

    openModal(`批量生成预览 · ${ch.title}（${shots.length} 片段）`, wrap, [
      {
        label: Number(concSel.value) === 1 ? "批量确认并串行生成" : "批量确认并并发生成",
        primary: true,
        onClick: async () => {
          if (running) return;
          let targets = shots.filter((s) => s && selectedIds.has(s.id));
          if (!targets.length) { notify("请先勾选至少 1 个片段", "warn"); return; }
          if (!window.MTDirectorMcp || typeof window.MTDirectorMcp.execute !== "function") {
            notify("导演台执行桥未就绪", "err");
            return;
          }
          const badTargets = targets.filter((s) => shotHealth(s).bad);
          if (badTargets.length) {
            const rc = await showRefHealthConfirm(badTargets);
            if (rc === "cancel") return;
            if (rc === "skip") {
              badTargets.forEach((s) => selectedIds.delete(s.id));
              targets = targets.filter((s) => selectedIds.has(s.id));
              drawList();
              if (!targets.length) { notify("已跳过全部有问题的片段，没有可生成的片段", "warn"); return; }
            }
          }
          const cf = getBatchPrevTailConflict();
          const isSerialNow = Number(concSel.value) === 1;
          if ((cf.hasConcurrencyConflict && !isSerialNow) || cf.missingSourceShots.length > 0) {
            const choice = await showPrevTailConflictConfirm(cf, isSerialNow);
            if (choice === "cancel") return;
            if (choice === "serial") {
              if (cf.missingSourceShots.length > 0) { notify("前序片段尚无视频，串行也无法提取尾帧，请先生成前序片段", "warn"); return; }
              concSel.value = "1";
              syncConfirmBtnLabel();
              refreshWarnBar();
            } else if (choice === "clear_and_parallel") {
              await clearPrevTailForShots(cf.dependentShots.map((x) => x.shotId));
              drawList();
            }
          }
          running = true;
          aborted = false;
          concSel.disabled = true;
          abortBtn.disabled = false;
          abortBtn.style.display = "";
          await saveProjectNow();

          const limit = Number(concSel.value) || 0;
          const maxWorkers = limit > 0 ? Math.min(limit, targets.length) : targets.length;
          let nextIdx = 0;
          let inFlight = 0;
          let okCnt = 0;
          let failCnt = 0;
          let localGpuChain = Promise.resolve();

          const updateStatus = () => {
            statusTxt.textContent = `并发中：进行中 ${inFlight} · 完成 ${okCnt} · 失败 ${failCnt} / 共 ${targets.length}`;
            drawList();
          };
          const runOne = async (s, idx) => {
            const isLocalH3 = ((s.videoNode && s.videoNode.engineType) || "cloud") === "local_h3";
            if (!isLocalH3 && idx > 0 && idx < maxWorkers) {
              await new Promise((res) => setTimeout(res, 350 * Math.min(idx, 12)));
            }
            if (aborted) return;
            rowStates.set(s.id, { status: "running", msg: isLocalH3 ? "本地队列中…" : "并发生成中…" });
            inFlight += 1;
            updateStatus();
            try {
              const execCall = () => window.MTDirectorMcp.execute("generate_shot_video", { workId: w.id, chapterId: ch.id, shotId: s.id }, { fromUi: true });
              const r = isLocalH3
                ? await new Promise((resolve, reject) => {
                    localGpuChain = localGpuChain.then(
                      () => {
                        rowStates.set(s.id, { status: "running", msg: "本地生成中…" });
                        drawList();
                        return execCall().then(resolve, reject);
                      },
                      () => execCall().then(resolve, reject),
                    );
                  })
                : await execCall();
              if (r && r.ok) {
                okCnt += 1;
                const tkTag = r.take && r.take.suffix ? ` · ${r.take.suffix}` : "";
                const tlTag = r.timelineAction === "inserted" ? " · 已入轨" : r.timelineAction === "updated" ? " · 已更新轨道" : "";
                rowStates.set(s.id, { status: "done", msg: `✓ 完成${tkTag}${tlTag}` });
                if (maxWorkers === 1) await reloadCurrentWork();
                else void reloadCurrentWork();
              } else {
                failCnt += 1;
                const failedTid = String((r && r.taskId) || "").trim();
                const canRes = !!(r && r.canResume && failedTid);
                rowStates.set(s.id, { status: "error", msg: (r && r.error) || "生成失败", taskId: failedTid, canResume: canRes });
              }
            } catch (err) {
              failCnt += 1;
              const failedTid = String((err && err.taskId) || "").trim();
              rowStates.set(s.id, { status: "error", msg: (err && err.message) || "生成异常", taskId: failedTid, canResume: !!failedTid });
            } finally {
              inFlight = Math.max(0, inFlight - 1);
              updateStatus();
            }
          };

          const workers = Array.from({ length: maxWorkers }, async () => {
            while (!aborted) {
              const idx = nextIdx++;
              if (idx >= targets.length) break;
              await runOne(targets[idx], idx);
            }
          });
          await Promise.all(workers);

          running = false;
          concSel.disabled = false;
          abortBtn.style.display = "none";
          const skippedCnt = Math.max(0, targets.length - okCnt - failCnt);
          const endSummary = `${aborted ? "已停止派发" : "已完成"}：成功 ${okCnt} · 失败 ${failCnt}${skippedCnt ? ` · 未派发 ${skippedCnt}` : ""}`;
          statusTxt.textContent = endSummary;
          notify(`批量并发生成结束：成功 ${okCnt} · 失败 ${failCnt}${skippedCnt ? ` · 未派发 ${skippedCnt}` : ""}`, failCnt ? "warn" : "ok");
          await reloadCurrentWork();
        },
      },
      { label: "关闭", onClick: () => { closeModal(); } },
    ], { wide: true, width: "920px" });
    if (state.modalEl) {
      const btns = state.modalEl.querySelectorAll(".dr-modal-ft button");
      if (btns.length) confirmBtnRef = btns[0];
      syncConfirmBtnLabel();
    }

    // 异步校验参考图本地文件是否存在；发现缺失后自动取消勾选（用户已手动操作勾选则不再改动勾选）
    (async () => {
      const a = api();
      if (!a || typeof a.directorResolveFile !== "function") return;
      const uniq = new Set();
      shots.forEach((s) => {
        shotHealth(s).refPaths.forEach((r) => {
          if (r.path && !/^(?:https?:|data:|blob:|mtnode-thumb:|aligned:)/i.test(r.path)) uniq.add(r.path);
        });
      });
      if (!uniq.size) return;
      const list = Array.from(uniq);
      const res = await Promise.all(list.map(async (fp) => {
        try {
          const r = await a.directorResolveFile({ workId: w.id, ref: fp });
          return !!(r && r.ok);
        } catch (_) { return true; }
      }));
      let any = false;
      list.forEach((fp, i) => { if (!res[i]) { missingFilePathSet.add(fp); any = true; } });
      if (!any || !wrap.isConnected) return;
      healthCache.clear();
      if (!userTouchedSel && !running) {
        shots.forEach((s) => { if (s && shotHealth(s).bad) selectedIds.delete(s.id); });
      }
      drawList();
    })();
  }

  /* ── 批量参数更改弹窗（稀疏补丁：全部一致时直接显示该值，仅不一致时出现「保持原值不变」）──── */
  function openBatchVideoConfigModal(work, chapter) {
    const w = work || state.project;
    const ch = chapter || curChapter();
    if (!w || !ch) return;
    const shots = Array.isArray(ch.shots) ? ch.shots : [];
    const curSh = curShot();
    const hasVideoTake = (s) => Array.isArray(s && s.takes) && s.takes.some((t) => t && t.kind === "video" && t.path);
    const selectedIds = new Set(shots.map((s) => s && s.id).filter(Boolean));
    const provs = freshVideoProviders();
    const KEEP_SENTINEL = "__KEEP__";
    const dirtyFields = new Set();

    const wrap = el("div", "dr-col");
    wrap.style.minWidth = "min(720px, 84vw)";

    // 作用范围
    const scopeHd = el("div", "dr-row dr-between");
    const cntEl = el("span", "dr-chip ok dr-mono", "");
    const pillsWrap = el("div", "dr-bvc-shots");
    const hintEl = el("div", "dr-mu", "");
    let syncFormFromSelection = () => {};

    const drawPills = () => {
      cntEl.textContent = `作用于 ${selectedIds.size} / ${shots.length} 片段`;
      pillsWrap.innerHTML = "";
      shots.forEach((s) => {
        if (!s) return;
        const on = selectedIds.has(s.id);
        const pill = el("label", "dr-bvc-shot-pill" + (on ? " is-on" : ""));
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = on;
        cb.onchange = () => {
          if (cb.checked) selectedIds.add(s.id);
          else selectedIds.delete(s.id);
          pill.classList.toggle("is-on", cb.checked);
          cntEl.textContent = `作用于 ${selectedIds.size} / ${shots.length} 片段`;
          syncFormFromSelection();
        };
        pill.append(cb, el("span", "dr-mono", s.code));
        pillsWrap.appendChild(pill);
      });
      syncFormFromSelection();
    };
    const scopeBtns = el("div", "dr-row");
    const mkScopeB = (lbl, fn) => {
      const b = el("button", "dr-btn xs", lbl);
      b.type = "button";
      b.onclick = () => { fn(); drawPills(); };
      return b;
    };
    scopeBtns.append(
      el("span", "dr-lbl", "作用范围"),
      mkScopeB("全选", () => shots.forEach((s) => { if (s) selectedIds.add(s.id); })),
      mkScopeB("仅当前", () => { selectedIds.clear(); if (curSh) selectedIds.add(curSh.id); }),
      mkScopeB("仅未生成", () => { selectedIds.clear(); shots.forEach((s) => { if (s && !hasVideoTake(s)) selectedIds.add(s.id); }); }),
      mkScopeB("全不选", () => selectedIds.clear()),
    );
    scopeHd.append(scopeBtns, cntEl);
    wrap.append(scopeHd, pillsWrap, hintEl);

    const baseForm = el("div", "dr-bvc-grid");
    const modelDivider = el("div", "dr-bvc-divider");
    const modelDividerLbl = el("span", "", "模型专属参数");
    modelDivider.appendChild(modelDividerLbl);
    const modelForm = el("div", "dr-bvc-grid");
    const fieldUpdaters = new Map();
    const fieldPairs = new Map(); // key -> { lblEl, ctrlEl, isVisible }

    const syncSelect = (sel, baseOpts, st, emptyLabel) => {
      const opts = Array.isArray(baseOpts) ? baseOpts.slice() : [];
      sel.innerHTML = "";
      if (!st || !st.uniform) {
        const oKeep = el("option", "", "— 保持原值不变 —");
        oKeep.value = KEEP_SENTINEL;
        sel.appendChild(oKeep);
        opts.forEach(([v, l, disabled]) => {
          const o = el("option", "", l);
          o.value = v;
          if (disabled) { o.disabled = true; o.style.color = "var(--muted, #888)"; }
          sel.appendChild(o);
        });
        sel.value = KEEP_SENTINEL;
        return;
      }
      const valStr = st.selectValue !== undefined ? st.selectValue : String(st.value ?? "");
      const hasVal = opts.some(([v]) => v === valStr);
      if (!hasVal) {
        if (valStr === "") {
          const oEmpty = el("option", "", emptyLabel || "（未设置）");
          oEmpty.value = "";
          sel.appendChild(oEmpty);
        } else {
          opts.push([valStr, valStr, false]);
        }
      }
      opts.forEach(([v, l, disabled]) => {
        const o = el("option", "", l);
        o.value = v;
        if (disabled) { o.disabled = true; o.style.color = "var(--muted, #888)"; }
        sel.appendChild(o);
      });
      sel.value = valStr;
    };

    const syncNum = (inp, defaultPlaceholder, st) => {
      if (st && st.uniform) {
        inp.value = st.value !== null && st.value !== undefined ? String(st.value) : "";
        inp.placeholder = defaultPlaceholder;
      } else {
        inp.value = "";
        inp.placeholder = "存在不一致 · 保持原值不变（留空）";
      }
    };

    const setFieldVisible = (key, show) => {
      const pair = fieldPairs.get(key);
      if (!pair) return;
      pair.isVisible = !!show;
      pair.lblEl.style.display = show ? "" : "none";
      pair.ctrlEl.style.display = show ? "" : "none";
    };
    const isFieldVisible = (key) => {
      const pair = fieldPairs.get(key);
      return pair ? pair.isVisible !== false : true;
    };

    const mkKeepSelect = (host, fieldKey, label, opts, extraOpts) => {
      const lblEl = el("span", "dr-mu", label);
      host.appendChild(lblEl);
      const sel = el("select", "dr-select sm");
      sel.dataset.bvcField = fieldKey;
      const emptyLabel = extraOpts && extraOpts.emptyLabel;
      sel.addEventListener("change", () => {
        if (sel.value === KEEP_SENTINEL) dirtyFields.delete(fieldKey);
        else dirtyFields.add(fieldKey);
      });
      fieldUpdaters.set(fieldKey, (st) => syncSelect(sel, opts, st, emptyLabel));
      fieldPairs.set(fieldKey, { lblEl, ctrlEl: sel, isVisible: true });
      host.appendChild(sel);
      return sel;
    };

    const mkKeepNum = (host, fieldKey, label, defaultPlaceholder, min, max) => {
      const lblEl = el("span", "dr-mu", label);
      host.appendChild(lblEl);
      const inp = el("input", "dr-input sm dr-mono");
      inp.type = "number";
      inp.dataset.bvcField = fieldKey;
      if (min != null) inp.min = String(min);
      if (max != null) inp.max = String(max);
      inp.placeholder = defaultPlaceholder || "留空表示不修改";
      inp.addEventListener("input", () => {
        if (inp.value.trim() === "") dirtyFields.delete(fieldKey);
        else dirtyFields.add(fieldKey);
      });
      fieldUpdaters.set(fieldKey, (st) => syncNum(inp, defaultPlaceholder, st));
      fieldPairs.set(fieldKey, { lblEl, ctrlEl: inp, isVisible: true });
      host.appendChild(inp);
      return inp;
    };

    // ── 通用基础参数（上方） ──
    const engSel = mkKeepSelect(baseForm, "engineType", "执行引擎", [
      ["cloud", "云端视频模型"],
      ["local_h3", "本地 MiniMax H3"],
      ["cloud_compute", "云算力 H3"],
    ]);
    const provOpts = provs.map((p) => [
      p.id,
      p.isRelay && p.zeroBalance ? `${p.name}（余额为 0）` : `${p.name}${p.healthy ? "" : "（未就绪）"}`,
      !!(p.isRelay && p.zeroBalance),
    ]);
    const provSel = mkKeepSelect(baseForm, "providerId", "云端视频服务商", provOpts, { emptyLabel: "（默认/未指定）" });

    const modelLblEl = el("span", "dr-mu", "视频模型");
    baseForm.appendChild(modelLblEl);
    const modelSel = el("select", "dr-select sm");
    modelSel.dataset.bvcField = "model";
    modelSel.addEventListener("change", () => {
      if (modelSel.value === KEEP_SENTINEL) dirtyFields.delete("model");
      else dirtyFields.add("model");
    });
    fieldPairs.set("model", { lblEl: modelLblEl, ctrlEl: modelSel, isVisible: true });
    baseForm.appendChild(modelSel);

    const rebuildModelOpts = (modelState) => {
      const pv = provSel.value && provSel.value !== KEEP_SENTINEL
        ? (provs.find((p) => p && p.id === provSel.value) || null)
        : null;
      const ms = pv && Array.isArray(pv.models) ? pv.models : [];
      const isZero = !!(pv && pv.isRelay && pv.zeroBalance);
      const mOpts = ms.map((m) => [m, m, isZero]);
      if (modelState) {
        syncSelect(modelSel, mOpts, modelState, "（默认/未指定）");
      } else {
        const curVal = modelSel.value;
        syncSelect(modelSel, mOpts, { uniform: false, value: null }, "（默认/未指定）");
        if (curVal && curVal !== KEEP_SENTINEL && mOpts.some(([v]) => v === curVal)) {
          modelSel.value = curVal;
        } else if (pv && ms.length && !isZero) {
          modelSel.value = ms[0];
          dirtyFields.add("model");
        }
      }
    };
    fieldUpdaters.set("model", (st) => rebuildModelOpts(st));

    const resSel = mkKeepSelect(baseForm, "resolution", "分辨率", [["480P", "480P"], ["720P", "720P"], ["1080P", "1080P"]]);
    const ratioSel = mkKeepSelect(baseForm, "ratio", "画幅比例", [
      ["adaptive", "adaptive（自适应）"], ["16:9", "16:9"], ["9:16", "9:16"],
      ["1:1", "1:1"], ["21:9", "21:9"], ["4:3", "4:3"], ["3:4", "3:4"],
    ]);
    const durInp = mkKeepNum(baseForm, "duration", "统一时长（秒）", "留空不修改（-1 为模型自动）", -1, 45);
    const audRefSel = mkKeepSelect(baseForm, "useAlignedAudioRef", "对轨音频参考", [["true", "开启"], ["false", "关闭"]]);

    baseForm.appendChild(el("span", "dr-mu", "反向提示词操作"));
    const negModeSel = el("select", "dr-select sm");
    [["keep", "— 保持原值不变 —"], ["replace", "覆盖替换"], ["append", "末尾追加"]].forEach(([v, l]) => {
      const o = el("option", "", l);
      o.value = v;
      negModeSel.appendChild(o);
    });
    baseForm.appendChild(negModeSel);

    baseForm.appendChild(el("span", "dr-mu", "反向提示词内容"));
    const negTa = ST() && ST().createAutoTextarea
      ? ST().createAutoTextarea("dr-textarea sm dr-auto-ta", { rows: 2, placeholder: "选择上方操作模式后生效…" })
      : el("textarea", "dr-textarea sm dr-auto-ta");
    negTa.rows = 2;
    negTa.placeholder = "选择上方操作模式后生效…";
    baseForm.appendChild(negTa);

    // ── 模型专属参数（分割线下方，按所选引擎/服务商/模型动态显隐） ──
    const h3ModeSel = mkKeepSelect(modelForm, "h3Mode", "H3 模式", [["fl2va", "FL2VA 首末帧"], ["r2v", "R2V 多参考"]]);
    const stepsInp = mkKeepNum(modelForm, "steps", "H3 步数 Steps", "留空不修改（1–60）", 1, 60);
    const fpsInp = mkKeepNum(modelForm, "fps", "帧率 FPS", "留空不修改（8–60）", 8, 60);
    const modeSel = mkKeepSelect(modelForm, "mediaMode", "输入模式", [
      ["auto", "auto（自动模式）"],
      ["reference", "reference（多参考）"],
      ["first_last", "first_last（首尾帧）"],
    ]);
    const taskTypeSel = mkKeepSelect(modelForm, "taskType", "参考任务类型", [
      ["auto", "auto"], ["reference", "reference"], ["edit", "edit"], ["extend", "extend"],
    ]);
    const shotTypeSel = mkKeepSelect(modelForm, "shotType", "镜头类型", [["single", "single（单镜头）"], ["multi", "multi（多镜头）"]], { emptyLabel: "（默认/未指定）" });
    const fmtSel = mkKeepSelect(modelForm, "outputFormat", "输出封装", [["mp4", "mp4"], ["mov", "mov"]]);
    const klingToolSel = mkKeepSelect(modelForm, "klingToolMode", "MCP 工具路由", [
      ["auto", "auto（自动按素材选择）"],
      ["text_to_video", "text_to_video（文生视频）"],
      ["image_to_video", "image_to_video（图生·首尾帧）"],
      ["omni_ref_video", "omni_ref_video（全能多模态参考）"],
      ["motion_control", "motion_control（动作控制）"],
    ]);
    const klingHdrSel = mkKeepSelect(modelForm, "klingHdr", "动态范围 HDR", [
      ["", "默认（SDR）"],
      ["hdr", "hdr（高动态范围）"],
    ], { emptyLabel: "默认（SDR）" });
    const klingKeepSndSel = mkKeepSelect(modelForm, "klingKeepOriginalSound", "保留参考视频原声", [["true", "开启"], ["false", "关闭"]]);
    const lastFrameSel = mkKeepSelect(modelForm, "returnLastFrame", "返回尾帧图", [["true", "开启"], ["false", "关闭"]]);
    const wmSel = mkKeepSelect(modelForm, "watermark", "添加 AI 水印", [["true", "开启"], ["false", "关闭"]]);
    const enhSel = mkKeepSelect(modelForm, "enhancePrompt", "提示词增强", [["true", "开启"], ["false", "关闭"]]);
    const seedInp = mkKeepNum(modelForm, "seed", "Seed", "留空不修改（-1 随机）", -1, 4294967295);

    wrap.append(baseForm, modelDivider, modelForm);

    const resolveEffectiveTargetFlags = (targets) => {
      const engVal = engSel.value;
      const hasH3 = engVal === "local_h3" || engVal === "cloud_compute" ||
        (engVal === KEEP_SENTINEL && targets.some((s) => ((s.videoNode && s.videoNode.engineType) || "cloud") !== "cloud"));
      const hasCloud = engVal === "cloud" ||
        (engVal === KEEP_SENTINEL && (!targets.length || targets.some((s) => ((s.videoNode && s.videoNode.engineType) || "cloud") === "cloud")));
      const cfgProvs = (typeof S !== "undefined" && S && S.config && Array.isArray(S.config.providers)) ? S.config.providers : [];
      const classifyCloud = (pid, mid) => {
        const pv = provs.find((p) => p && p.id === pid) || null;
        const rawP = cfgProvs.find((x) => x && x.id === pid) || (pv && pv._virtualProv) || null;
        const pType = String((pv && pv.type) || (rawP && rawP.type) || "").toLowerCase();
        if (pType === "video_kling_mcp") return "kling";
        if (pType === "video_magi2") return "magi2";
        if (
          pType === "video_happywan" ||
          pType === "video_bailian_mcp" ||
          (typeof isHappywanLikeProvider === "function" && isHappywanLikeProvider(typeof S !== "undefined" && S ? S.config : null, rawP || pv, mid))
        ) return "happywan";
        return "generic";
      };
      const cloudKinds = new Set();
      if (hasCloud) {
        if (provSel.value && provSel.value !== KEEP_SENTINEL) {
          const effM = modelSel.value && modelSel.value !== KEEP_SENTINEL ? modelSel.value : "";
          cloudKinds.add(classifyCloud(provSel.value, effM));
        } else {
          const cShots = targets.filter((s) => ((s.videoNode && s.videoNode.engineType) || "cloud") === "cloud");
          if (cShots.length) {
            cShots.forEach((s) => {
              const svn = s.videoNode || {};
              cloudKinds.add(classifyCloud(svn.providerId || (w.look && w.look.defaultVideoProviderId) || "", svn.model || ""));
            });
          } else {
            cloudKinds.add("generic");
          }
        }
      }
      return {
        hasH3,
        hasCloud,
        isHappyWan: cloudKinds.has("happywan"),
        isKling: cloudKinds.has("kling"),
        isMagi2: cloudKinds.has("magi2"),
        isGeneric: cloudKinds.has("generic"),
        cloudKinds,
      };
    };

    const syncModelSectionVisibility = () => {
      const targets = shots.filter((s) => s && selectedIds.has(s.id));
      const f = resolveEffectiveTargetFlags(targets);
      setFieldVisible("providerId", f.hasCloud);
      setFieldVisible("model", f.hasCloud);
      // H3 专属参数仅在 MiniMax H3 选型时出现
      setFieldVisible("h3Mode", f.hasH3);
      setFieldVisible("steps", f.hasH3);
      setFieldVisible("fps", f.hasH3);
      // 云端专属参数
      setFieldVisible("mediaMode", f.hasCloud);
      setFieldVisible("taskType", f.isHappyWan);
      setFieldVisible("outputFormat", f.isHappyWan);
      setFieldVisible("shotType", f.isHappyWan || f.isKling);
      setFieldVisible("klingToolMode", f.isKling);
      setFieldVisible("klingHdr", f.isKling);
      setFieldVisible("klingKeepOriginalSound", f.isKling);
      setFieldVisible("returnLastFrame", f.isHappyWan || f.isGeneric);
      setFieldVisible("watermark", f.isHappyWan || f.isGeneric);
      // HappyWan 协议严禁传 seed 与 prompt_extend
      setFieldVisible("enhancePrompt", f.isMagi2 || f.isGeneric);
      setFieldVisible("seed", f.hasH3 || f.isKling || f.isMagi2 || f.isGeneric);

      const tags = [];
      if (f.hasH3) tags.push("MiniMax H3");
      if (f.isHappyWan) tags.push("HappyWan / Wan 3.0");
      if (f.isKling) tags.push("可灵 MCP");
      if (f.isMagi2) tags.push("MAGI-2");
      if (f.isGeneric) tags.push("云端模型");
      modelDividerLbl.textContent = tags.length ? `${tags.join(" · ")} 专属参数` : "模型专属参数";
      const anyVisible = Array.from(fieldPairs.entries()).some(([k, p]) => k !== "providerId" && k !== "model" && p.ctrlEl.parentNode === modelForm && p.isVisible);
      modelDivider.style.display = anyVisible ? "flex" : "none";
      modelForm.style.display = anyVisible ? "" : "none";
    };

    engSel.addEventListener("change", () => syncModelSectionVisibility());
    provSel.addEventListener("change", () => {
      dirtyFields.delete("model");
      rebuildModelOpts(null);
      syncModelSectionVisibility();
    });
    modelSel.addEventListener("change", () => syncModelSectionVisibility());

    syncFormFromSelection = () => {
      const targets = shots.filter((s) => s && selectedIds.has(s.id));
      const cons = C().computeBatchVideoConfigConsensus(targets, w.look);
      if (!targets.length) {
        hintEl.textContent = "请先勾选至少 1 个片段。";
      } else if (!cons.hasMixed) {
        hintEl.textContent = "当前已选片段参数完全一致，已直接显示当前值；仅修改过的字段会被批量应用。";
      } else {
        hintEl.textContent = "当前已选片段部分参数不一致（仅不一致项显示「保持原值不变」），仅显式修改的字段会批量覆盖。";
      }
      fieldUpdaters.forEach((updateFn, fieldKey) => {
        if (dirtyFields.has(fieldKey)) return;
        updateFn(cons.fields[fieldKey]);
      });
      const negSt = cons.fields.negativePrompt;
      if (negSt && negSt.uniform && negSt.value) {
        negTa.placeholder = `当前一致：${String(negSt.value).slice(0, 80)}`;
      } else {
        negTa.placeholder = negSt && !negSt.uniform ? "存在不一致 · 选择操作模式后生效…" : "选择上方操作模式后生效…";
      }
      syncModelSectionVisibility();
    };

    drawPills();

    openModal(`批量参数更改 · ${ch.title}`, wrap, [
      {
        label: "应用到选中片段",
        primary: true,
        onClick: async () => {
          const targets = shots.filter((s) => s && selectedIds.has(s.id));
          if (!targets.length) { notify("请先勾选至少 1 个片段", "warn"); return; }
          const patch = {};
          if (dirtyFields.has("engineType") && engSel.value && engSel.value !== KEEP_SENTINEL) patch.engineType = engSel.value;
          if (isFieldVisible("providerId") && dirtyFields.has("providerId") && provSel.value !== KEEP_SENTINEL) patch.providerId = provSel.value;
          if (isFieldVisible("model") && dirtyFields.has("model") && modelSel.value !== KEEP_SENTINEL) patch.model = modelSel.value;
          if (isFieldVisible("mediaMode") && dirtyFields.has("mediaMode") && modeSel.value && modeSel.value !== KEEP_SENTINEL) patch.mediaMode = modeSel.value;
          if (dirtyFields.has("resolution") && resSel.value && resSel.value !== KEEP_SENTINEL) patch.resolution = resSel.value;
          if (dirtyFields.has("ratio") && ratioSel.value && ratioSel.value !== KEEP_SENTINEL) patch.ratio = ratioSel.value;
          if (dirtyFields.has("duration") && durInp.value.trim() !== "" && Number.isFinite(Number(durInp.value))) patch.duration = Math.round(Number(durInp.value));
          if (dirtyFields.has("useAlignedAudioRef") && audRefSel.value !== "" && audRefSel.value !== KEEP_SENTINEL) patch.useAlignedAudioRef = audRefSel.value === "true";
          if (isFieldVisible("h3Mode") && dirtyFields.has("h3Mode") && h3ModeSel.value && h3ModeSel.value !== KEEP_SENTINEL) patch.h3Mode = h3ModeSel.value;
          if (isFieldVisible("steps") && dirtyFields.has("steps") && stepsInp.value.trim() !== "" && Number.isFinite(Number(stepsInp.value))) patch.steps = Math.round(Number(stepsInp.value));
          if (isFieldVisible("fps") && dirtyFields.has("fps") && fpsInp.value.trim() !== "" && Number.isFinite(Number(fpsInp.value))) patch.fps = Math.round(Number(fpsInp.value));
          if (isFieldVisible("seed") && dirtyFields.has("seed") && seedInp.value.trim() !== "" && Number.isFinite(Number(seedInp.value))) patch.seed = Math.round(Number(seedInp.value));
          if (isFieldVisible("taskType") && dirtyFields.has("taskType") && taskTypeSel.value && taskTypeSel.value !== KEEP_SENTINEL) patch.taskType = taskTypeSel.value;
          if (isFieldVisible("shotType") && dirtyFields.has("shotType") && shotTypeSel.value !== KEEP_SENTINEL) patch.shotType = shotTypeSel.value;
          if (isFieldVisible("outputFormat") && dirtyFields.has("outputFormat") && fmtSel.value && fmtSel.value !== KEEP_SENTINEL) patch.outputFormat = fmtSel.value;
          if (isFieldVisible("klingToolMode") && dirtyFields.has("klingToolMode") && klingToolSel.value && klingToolSel.value !== KEEP_SENTINEL) patch.klingToolMode = klingToolSel.value;
          if (isFieldVisible("klingHdr") && dirtyFields.has("klingHdr") && klingHdrSel.value !== KEEP_SENTINEL) patch.klingHdr = klingHdrSel.value;
          if (isFieldVisible("klingKeepOriginalSound") && dirtyFields.has("klingKeepOriginalSound") && klingKeepSndSel.value !== "" && klingKeepSndSel.value !== KEEP_SENTINEL) patch.klingKeepOriginalSound = klingKeepSndSel.value === "true";
          if (isFieldVisible("returnLastFrame") && dirtyFields.has("returnLastFrame") && lastFrameSel.value !== "" && lastFrameSel.value !== KEEP_SENTINEL) patch.returnLastFrame = lastFrameSel.value === "true";
          if (isFieldVisible("watermark") && dirtyFields.has("watermark") && wmSel.value !== "" && wmSel.value !== KEEP_SENTINEL) patch.watermark = wmSel.value === "true";
          if (isFieldVisible("enhancePrompt") && dirtyFields.has("enhancePrompt") && enhSel.value !== "" && enhSel.value !== KEEP_SENTINEL) patch.enhancePrompt = enhSel.value === "true";
          const negMode = negModeSel.value || "keep";
          const negVal = negTa.value.trim();
          if (!Object.keys(patch).length && negMode === "keep") {
            notify("未选择任何需要修改的参数", "warn");
            return;
          }
          targets.forEach((s) => {
            if (!s.videoNode || typeof s.videoNode !== "object") {
              s.videoNode = C().createDefaultVideoNode({}, w.look);
            }
            const vn = s.videoNode;
            Object.entries(patch).forEach(([k, v]) => {
              vn[k] = v;
              if (k === "duration" && v > 0) s.durationSec = v;
            });
            if (negMode === "replace" || negMode === "append") {
              const curNeg = String(vn.negativePrompt || s.negativePrompt || "").trim();
              const nextNeg = negMode === "replace"
                ? negVal
                : (!negVal ? curNeg : curNeg ? (curNeg.includes(negVal) ? curNeg : `${curNeg}，${negVal}`) : negVal);
              vn.negativePrompt = nextNeg;
              s.negativePrompt = nextNeg;
              const activeVidT = Array.isArray(s.promptTargets)
                ? s.promptTargets.find((t) => t && t.targetId === s.activePromptTargetId && t.category === "video") || null
                : null;
              if (activeVidT) activeVidT.negativePrompt = nextNeg;
            }
          });
          await saveProjectNow();
          render();
          closeModal();
          notify(`已批量更新 ${targets.length} 个片段的视频生成参数`, "ok");
        },
      },
      { label: "取消", onClick: closeModal },
    ], { wide: true, width: "760px" });
  }

  /* ── 漫画分镜预演板弹窗（导演手绘分镜图）& 批量生成预演弹窗 ────────────── */
  function listImageEngineOptions() {
    const list = Array.isArray(state.modelMatrix) ? state.modelMatrix.filter((m) => m && m.category === "image") : [];
    return list;
  }

  function sendTextToLocalAgent(promptText, title, notifyOk) {
    if (typeof agentSessionSend === "function") {
      agentSessionSend(promptText);
      notify(notifyOk || `已派发「${title}」给本地 Agent`, "ok");
      return true;
    }
    if (ST() && ST().showMcpPromptPopover) {
      ST().showMcpPromptPopover({ title: title || "MCP 指令", text: promptText, badge: "未检测到活跃本地会话 · 已自动复制", notify });
      return false;
    }
    if (typeof appClipboardWrite === "function") {
      appClipboardWrite(promptText);
      notify("未检测到活跃本地会话，已复制 MCP 指令", "warn");
      return false;
    }
    notify("剪贴板不可用，未能发送指令", "warn");
    return false;
  }

  function openSketchPromptEditorModal(ss, shot, work, chapter, effAssets, styleId, onDone) {
    const curSk = C().createDefaultSubShotSketch(ss.sketch || {});
    const autoPrompt = C().buildSubShotSketchPrompt({ work, chapter, shot, subShot: ss, effAssets, style: styleId });
    const bd = el("div", "dr-col");
    bd.appendChild(el("div", "dr-mu", "留空将按分镜景别、运镜、视角、焦段、光影与当前画风自动生成；可在此微调或填入自定义描述。"));
    const ta = ST() && ST().createAutoTextarea
      ? ST().createAutoTextarea("dr-textarea dr-auto-ta", { rows: 6, value: curSk.prompt || autoPrompt, placeholder: autoPrompt })
      : el("textarea", "dr-textarea dr-auto-ta");
    ta.rows = 6;
    ta.value = curSk.prompt || autoPrompt;
    bd.appendChild(ta);
    openModal(`${shot.code} 分镜 #${ss.order || 1} 漫画预演提示词`, bd, [
      { label: "重置为自动提示词", onClick: () => { ta.value = autoPrompt; } },
      { label: "取消", onClick: () => { if (onDone) onDone(null); } },
      {
        label: "保存提示词",
        primary: true,
        onClick: () => {
          ss.sketch = C().createDefaultSubShotSketch(Object.assign({}, curSk, { style: styleId, prompt: ta.value.trim(), updatedAt: C().nowIso() }));
          saveProject();
          notify("已保存漫画分镜提示词", "ok");
          if (onDone) onDone(ta.value.trim());
        },
      },
    ], { wide: true, width: "680px" });
  }

  function openSketchPrevizModal({ work, chapter, shot, effAssets, focusSubShotId }) {
    const w = work || state.project;
    const ch = chapter || curChapter();
    if (!w || !ch || !shot) return;
    if (!Array.isArray(shot.subShots) || !shot.subShots.length) {
      shot.subShots = [C().createDefaultSubShot({ title: "分镜 1", durationSec: shot.durationSec, shotSize: shot.shotSize, cameraMove: shot.cameraMove, cameraAngle: shot.cameraAngle, focalLength: shot.focalLength, lighting: shot.lighting, description: shot.storyDesc || "" }, 0)];
    }
    const assets = Array.isArray(effAssets) ? effAssets : C().getChapterEffectiveAssets(w, ch);
    const styles = C().SKETCH_STYLES || [{ id: "storyboard_bw", label: "黑白导演线稿" }];
    let curStyle = (shot.subShots[0] && shot.subShots[0].sketch && shot.subShots[0].sketch.style) || "storyboard_bw";
    let curEngineId = (shot.videoNode && shot.videoNode.imageEngineId) || (w.look && w.look.defaultImageEngineId) || "";
    let useRefs = true;
    let runningAbort = null;
    let progState = null;

    const wrap = el("div", "dr-sketch-board-wrap");
    const tb = el("div", "dr-sketch-toolbar");
    const progHost = el("div", "");
    const board = el("div", "dr-sketch-board");
    wrap.append(tb, progHost, board);

    const renderProg = () => {
      progHost.innerHTML = "";
      if (!progState) return;
      const box = el("div", "dr-batch-pv-prog");
      const pct = progState.total ? Math.round((progState.current / progState.total) * 100) : 0;
      const bar = el("div", "dr-batch-pv-bar");
      const fill = el("div", "dr-batch-pv-bar-fill");
      fill.style.width = `${pct}%`;
      bar.appendChild(fill);
      box.append(
        el("span", "dr-mono", `${progState.current}/${progState.total}`),
        el("span", "", progState.text || "生成中…"),
        bar,
      );
      if (runningAbort) {
        const stopB = el("button", "dr-btn xs bad", "中止");
        stopB.type = "button";
        stopB.onclick = () => { try { runningAbort.abort(); } catch (_) {} };
        box.appendChild(stopB);
      }
      progHost.appendChild(box);
    };

    const renderToolbar = () => {
      tb.innerHTML = "";
      const stSel = el("select", "dr-select sm");
      styles.forEach((s) => {
        const o = el("option", "", s.label); o.value = s.id;
        if (s.id === curStyle) o.selected = true;
        stSel.appendChild(o);
      });
      stSel.onchange = () => { curStyle = stSel.value; };

      const engSel = el("select", "dr-select sm");
      const oAuto = el("option", "", "自动生图引擎"); oAuto.value = ""; engSel.appendChild(oAuto);
      listImageEngineOptions().forEach((m) => {
        const o = el("option", "", `${m.label}${m.healthy ? "" : "（未就绪）"}`);
        o.value = m.id;
        if (curEngineId === m.id) o.selected = true;
        engSel.appendChild(o);
      });
      engSel.onchange = () => { curEngineId = engSel.value; };

      const refLbl = el("label", "dr-row-nw");
      refLbl.style.cursor = "pointer";
      const refCb = document.createElement("input");
      refCb.type = "checkbox";
      refCb.checked = useRefs;
      refCb.onchange = () => { useRefs = refCb.checked; };
      refLbl.append(refCb, el("span", "dr-mu", "附带参考图"));

      const batchB = el("button", "dr-btn sm pri", "批量生成本段全部分镜");
      batchB.type = "button";
      batchB.disabled = !!runningAbort;
      batchB.onclick = async () => {
        if (!window.MTDirectorMcp || typeof window.MTDirectorMcp.execute !== "function") { notify("导演台执行桥未就绪", "err"); return; }
        await saveProjectNow();
        runningAbort = new AbortController();
        progState = { current: 0, total: shot.subShots.length, text: "准备批量生图…" };
        renderToolbar(); renderProg();
        try {
          const r = await window.MTDirectorMcp.execute("previz_sketch_batch_generate", {
            workId: w.id,
            chapterId: ch.id,
            shotId: shot.id,
            data: { style: curStyle, imageEngineId: curEngineId, useRefs, skipExisting: false },
          }, {
            fromUi: true,
            signal: runningAbort.signal,
            onProgress: (ev) => {
              progState = {
                current: ev.current || 0,
                total: ev.total || shot.subShots.length,
                text: `${ev.label || ""} · ${ev.status === "done" ? "已完成" : ev.status === "skipped" ? "已跳过" : ev.status === "failed" ? "失败" : "绘制中…"}`,
              };
              renderProg();
              if (ev.status === "done" && ev.path) {
                const hit = shot.subShots.find((x) => `${shot.code} #${shot.subShots.indexOf(x) + 1}` === ev.label);
                if (hit) hit.sketch = Object.assign(C().createDefaultSubShotSketch(hit.sketch), { path: ev.path, style: curStyle });
                renderBoard();
              }
            },
          });
          await reloadCurrentWork();
          const fresh = C().findShot(state.project, shot.id);
          if (fresh && fresh.shot) shot = fresh.shot;
          if (r && r.ok) notify(`批量漫画分镜完成：生成 ${r.generated} · 跳过 ${r.skipped} · 失败 ${r.failed}${r.aborted ? "（已中止）" : ""}`, r.failed ? "warn" : "ok");
          else notify((r && r.error) || "批量漫画分镜失败", "err");
        } finally {
          runningAbort = null;
          progState = null;
          renderToolbar(); renderProg(); renderBoard();
        }
      };

      const agB = el("button", "dr-btn sm", "本地 Agent");
      agB.type = "button";
      agB.onclick = () => {
        const msg = C().buildSketchPrevizMcpPrompt({ work: w, chapter: ch, shot, effAssets: assets, style: curStyle });
        sendTextToLocalAgent(msg, `${shot.code} 漫画分镜预演`, `已派发 ${shot.code} 漫画分镜任务给本地 Agent`);
      };

      const mcpB = el("button", "dr-btn sm cyan", "MCP 生成");
      mcpB.type = "button";
      mcpB.onclick = () => {
        const msg = C().buildSketchPrevizMcpPrompt({ work: w, chapter: ch, shot, effAssets: assets, style: curStyle });
        if (ST() && ST().showMcpPromptPopover) ST().showMcpPromptPopover({ title: `${shot.code} · 漫画分镜 MCP 指令`, text: msg, notify });
        else if (typeof appClipboardWrite === "function") { appClipboardWrite(msg); notify("已复制漫画分镜 MCP 指令", "ok"); }
      };

      tb.append(el("span", "dr-mu", "画风"), stSel, engSel, refLbl, el("div", "dr-spacer", ""), batchB, agB, mcpB);
    };

    const runSingleSketch = async (ss, idx) => {
      if (!window.MTDirectorMcp || typeof window.MTDirectorMcp.execute !== "function") { notify("导演台执行桥未就绪", "err"); return; }
      await saveProjectNow();
      notify(`正在绘制 ${shot.code} 分镜 #${idx + 1} 漫画预演…`, "ok");
      const r = await window.MTDirectorMcp.execute("previz_sketch_generate", {
        workId: w.id,
        chapterId: ch.id,
        shotId: shot.id,
        data: { subShotId: ss.id, style: curStyle, imageEngineId: curEngineId, useRefs, prompt: (ss.sketch && ss.sketch.prompt) || "" },
      }, { fromUi: true });
      if (!r || !r.ok) { notify((r && r.error) || "生成漫画分镜失败", "err"); return; }
      ss.sketch = r.sketch || C().createDefaultSubShotSketch({ path: r.path, style: curStyle, prompt: r.prompt, model: r.model, updatedAt: C().nowIso() });
      await reloadCurrentWork();
      const fresh = C().findShot(state.project, shot.id);
      if (fresh && fresh.shot) shot = fresh.shot;
      notify(`${shot.code} 分镜 #${idx + 1} 漫画预演已完成`, "ok");
      renderBoard();
    };

    const renderBoard = () => {
      board.innerHTML = "";
      const tl = C().computeSubShotTimeline(shot);
      (shot.subShots || []).forEach((ss, idx) => {
        const sp = tl.spans[idx] || { startSec: 0, endSec: Number(ss.durationSec) || 2 };
        const sk = C().createDefaultSubShotSketch(ss.sketch || {});
        const panel = el("div", "dr-sketch-panel" + (focusSubShotId === ss.id ? " is-focus" : ""));
        const hd = el("div", "dr-row dr-between");
        hd.append(
          el("span", "dr-chip run dr-mono", `#${idx + 1} · ${sp.startSec.toFixed(1)}–${sp.endSec.toFixed(1)}s`),
          el("span", "dr-mu dr-ellip", ss.title || `分镜 ${idx + 1}`),
        );
        panel.appendChild(hd);

        const frame = el("div", "dr-sketch-frame");
        if (sk.path) {
          bindFileDrag(frame, sk.path, { source: "sketch-modal" });
          frame.dataset.drPeekTrigger = "1";
          frame.appendChild(createThumbImg(sk.path, { edge: 480, container: frame, fallbackText: `#${idx + 1}` }));
          const stMeta = styles.find((s) => s.id === sk.style);
          frame.appendChild(el("span", "dr-sketch-frame-badge", stMeta ? stMeta.label : "手绘分镜"));
          frame.onclick = () => {
            const skSubs = (shot.subShots || []).filter((x) => x && x.sketch && x.sketch.path);
            const skItems = skSubs.map((x) => {
              const oi = (shot.subShots || []).indexOf(x) + 1;
              return {
                id: x.id,
                path: x.sketch.path,
                name: `${shot.code} · 分镜 #${oi}${x.title ? " · " + x.title : ""}`,
                mediaType: "image",
                isPrimary: !!(shot.continuity && shot.continuity.startFramePath === x.sketch.path),
                primaryLabel: "设为首帧",
                promptInfo: x.sketch.prompt ? { prompt: x.sketch.prompt, model: x.sketch.model || "", source: "漫画分镜预演" } : null,
                onSetPrimary: () => {
                  shot.continuity = Object.assign({}, shot.continuity, { startFramePath: x.sketch.path });
                  saveProject();
                  notify(`已将分镜 #${oi} 漫画预演设为首帧`, "ok");
                  return true;
                },
                onDelete: () => {
                  x.sketch.path = "";
                  saveProject();
                  renderAll();
                  rerender();
                  return true;
                },
                deleteLabel: "清除分镜图",
              };
            });
            const sIdx = Math.max(0, skItems.findIndex((x) => x.id === ss.id));
            if (ST() && typeof ST().openDirectorPreview === "function") ST().openDirectorPreview({ items: skItems, index: sIdx, project: w, notify });
            else if (ST() && typeof ST().peekMediaFile === "function") ST().peekMediaFile(sk.path, w, notify, { items: skItems, index: sIdx });
            else if (typeof openFilePeek === "function") openFilePeek(sk.path, { promptInfo: sk.prompt ? { prompt: sk.prompt, model: sk.model || "", source: "漫画分镜预演" } : null });
          };
        } else {
          const emp = el("div", "dr-sketch-empty");
          emp.append(el("span", "", "尚未生成手绘分镜图"), el("span", "dr-mu", "点击下方「生图」或「MCP」生成"));
          frame.appendChild(emp);
        }
        panel.appendChild(frame);

        const tagRow = el("div", "dr-row");
        tagRow.append(
          el("span", "dr-chip", C().shotSizeInfo(ss.shotSize).label),
          el("span", "dr-chip", C().cameraMoveInfo(ss.cameraMove).label),
          el("span", "dr-mu dr-mono", `${ss.cameraAngle || "平视"} · ${ss.focalLength || "50mm"}`),
        );
        panel.appendChild(tagRow);

        const descTxt = String(ss.description || "").trim();
        if (descTxt) {
          const dEl = el("div", "dr-mu");
          dEl.style.cssText = "font-size:11.5px;line-height:1.45;max-height:3.2em;overflow:hidden;text-overflow:ellipsis;";
          dEl.textContent = descTxt;
          panel.appendChild(dEl);
        }

        const acts = el("div", "dr-sketch-acts");
        const gB = el("button", "dr-btn xs pri", sk.path ? "重绘" : "生图");
        gB.type = "button";
        gB.onclick = () => runSingleSketch(ss, idx);
        const pB = el("button", "dr-btn xs", "提示词");
        pB.type = "button";
        pB.onclick = () => openSketchPromptEditorModal(ss, shot, w, ch, assets, curStyle, () => {
          openSketchPrevizModal({ work: state.project || w, chapter: curChapter() || ch, shot, effAssets: assets, focusSubShotId: ss.id });
        });
        const aB = el("button", "dr-btn xs", "Agent");
        aB.type = "button";
        aB.onclick = () => {
          const msg = C().buildSketchPrevizMcpPrompt({ work: w, chapter: ch, shot, subShot: ss, effAssets: assets, style: curStyle });
          sendTextToLocalAgent(msg, `${shot.code} #${idx + 1} 漫画分镜`, `已派发 ${shot.code} #${idx + 1} 给本地 Agent`);
        };
        const mB = el("button", "dr-btn xs cyan", "MCP");
        mB.type = "button";
        mB.onclick = () => {
          const msg = C().buildSketchPrevizMcpPrompt({ work: w, chapter: ch, shot, subShot: ss, effAssets: assets, style: curStyle });
          if (ST() && ST().showMcpPromptPopover) ST().showMcpPromptPopover({ title: `${shot.code} #${idx + 1} · MCP 指令`, text: msg, notify });
          else if (typeof appClipboardWrite === "function") { appClipboardWrite(msg); notify("已复制 MCP 指令", "ok"); }
        };
        acts.append(gB, pB, aB, mB);
        if (sk.path) {
          const ffB = el("button", "dr-btn xs", "设首帧");
          ffB.type = "button";
          ffB.onclick = () => {
            shot.continuity = Object.assign({}, shot.continuity, { startFramePath: sk.path });
            saveProject();
            notify(`已设为 ${shot.code} 首帧`, "ok");
          };
          const refB = el("button", "dr-btn xs", "加参考");
          refB.type = "button";
          refB.onclick = () => {
            const ast = C().createDefaultAsset({ kind: "image", name: `${shot.code}_分镜${idx + 1}_漫画预演`, mediaPath: sk.path, description: "漫画分镜预演图" });
            ch.assets.push(ast);
            shot.refs = Array.isArray(shot.refs) ? shot.refs : [];
            shot.refs.push({ assetId: ast.id, source: "chapter", role: "ref_image", variant: "" });
            saveProject();
            render();
            notify("已加入本章素材并引用到当前片段", "ok");
          };
          acts.append(ffB, refB);
        }
        panel.appendChild(acts);
        if (sk.history && sk.history.length > 1) {
          const hRow = el("div", "dr-row");
          hRow.appendChild(el("span", "dr-mu", `历史 (${sk.history.length})：`));
          sk.history.slice(0, 5).forEach((hi, hiIdx) => {
            const hb = el("button", "dr-btn xs" + (hi.path === sk.path ? " on" : ""), `v${sk.history.length - hiIdx}`);
            hb.type = "button";
            hb.onclick = () => {
              ss.sketch.path = hi.path;
              ss.sketch.style = hi.style || ss.sketch.style;
              ss.sketch.prompt = hi.prompt || ss.sketch.prompt;
              saveProject();
              renderBoard();
            };
            hRow.appendChild(hb);
          });
          panel.appendChild(hRow);
        }
        board.appendChild(panel);
      });
    };

    renderToolbar();
    renderBoard();

    openModal(`漫画分镜预演 · ${shot.code}${shot.title ? " · " + shot.title : ""}（${shot.subShots.length} 镜）`, wrap, [
      { label: "完成并关闭", primary: true, onClick: () => { if (runningAbort) try { runningAbort.abort(); } catch (_) {} closeModal(); render(); } },
    ], { wide: true, width: "min(1100px, 95vw)", height: "min(84vh, 800px)" });
  }

  function openBatchPrevizModal({ work, chapter, shot, effAssets, initialMode, initialScope }) {
    const w = work || state.project;
    const ch = chapter || curChapter();
    if (!w || !ch) return;
    const allShots = Array.isArray(ch.shots) ? ch.shots : [];
    if (!allShots.length) { notify("本章暂无片段，请先新建片段", "info"); return; }

    let mode = initialMode === "3d" ? "3d" : "sketch";
    let curStyle = "storyboard_bw";
    let curEngineId = (w.look && w.look.defaultImageEngineId) || "";
    let useRefs = true;
    let skipExisting = true;
    let runningAbort = null;
    let progState = null;
    const selectedIds = new Set(
      initialScope === "shot" && shot ? [shot.id] : allShots.map((s) => s.id),
    );

    const wrap = el("div", "dr-batch-pv-wrap");
    const topBar = el("div", "dr-sketch-toolbar");
    const optBar = el("div", "dr-sketch-toolbar");
    const progHost = el("div", "");
    const listEl = el("div", "dr-batch-pv-list");
    wrap.append(topBar, optBar, progHost, listEl);

    const getShotStats = (sh) => {
      const subs = Array.isArray(sh.subShots) && sh.subShots.length ? sh.subShots : [];
      const sketchDone = subs.filter((x) => x && x.sketch && x.sketch.path).length;
      const pv = C().resolveSegmentPreviz(sh);
      const has3d = !!(pv && (pv.glbPath || pv.lastImagePath || (Array.isArray(pv.parts) && pv.parts.length)));
      return { totalSubs: subs.length, sketchDone, has3d };
    };

    const buildTargets = () => {
      const out = [];
      allShots.forEach((sh) => {
        if (!selectedIds.has(sh.id)) return;
        const st = getShotStats(sh);
        if (mode === "3d") {
          if (skipExisting && st.has3d) return;
          out.push({ shot: sh, subShots: sh.subShots || [] });
        } else {
          const subs = (sh.subShots || []).filter((ss) => ss && (!skipExisting || !(ss.sketch && ss.sketch.path)));
          if (subs.length) out.push({ shot: sh, subShots: subs });
        }
      });
      return out;
    };

    const renderProg = () => {
      progHost.innerHTML = "";
      if (!progState) return;
      const box = el("div", "dr-batch-pv-prog");
      const pct = progState.total ? Math.round((progState.current / progState.total) * 100) : 0;
      const bar = el("div", "dr-batch-pv-bar");
      const fill = el("div", "dr-batch-pv-bar-fill");
      fill.style.width = `${pct}%`;
      bar.appendChild(fill);
      box.append(el("span", "dr-mono", `${progState.current}/${progState.total}`), el("span", "", progState.text || "执行中…"), bar);
      if (runningAbort) {
        const stopB = el("button", "dr-btn xs bad", "中止");
        stopB.type = "button";
        stopB.onclick = () => { try { runningAbort.abort(); } catch (_) {} };
        box.appendChild(stopB);
      }
      progHost.appendChild(box);
    };

    const renderAll = () => {
      topBar.innerHTML = "";
      const seg = el("div", "dr-seg");
      [["sketch", "漫画分镜预演"], ["3d", "3D 白模预演"]].forEach(([id, lbl]) => {
        const b = el("button", mode === id ? "on" : "", lbl);
        b.type = "button";
        b.onclick = () => { mode = id; renderAll(); };
        seg.appendChild(b);
      });
      const scCur = el("button", "dr-btn xs", "当前片段");
      scCur.onclick = () => { selectedIds.clear(); if (shot) selectedIds.add(shot.id); renderList(); };
      const scAll = el("button", "dr-btn xs", "全选本章");
      scAll.onclick = () => { allShots.forEach((s) => selectedIds.add(s.id)); renderList(); };
      const scMiss = el("button", "dr-btn xs", "仅勾选未生成");
      scMiss.onclick = () => {
        selectedIds.clear();
        allShots.forEach((s) => {
          const st = getShotStats(s);
          if (mode === "3d" ? !st.has3d : st.sketchDone < st.totalSubs) selectedIds.add(s.id);
        });
        renderList();
      };
      const scNone = el("button", "dr-btn xs", "全不选");
      scNone.onclick = () => { selectedIds.clear(); renderList(); };
      topBar.append(seg, el("div", "dr-spacer", ""), scCur, scAll, scMiss, scNone);

      optBar.innerHTML = "";
      if (mode === "sketch") {
        const stSel = el("select", "dr-select sm");
        (C().SKETCH_STYLES || []).forEach((s) => {
          const o = el("option", "", s.label); o.value = s.id;
          if (s.id === curStyle) o.selected = true;
          stSel.appendChild(o);
        });
        stSel.onchange = () => { curStyle = stSel.value; };
        const engSel = el("select", "dr-select sm");
        const o0 = el("option", "", "自动生图引擎"); o0.value = ""; engSel.appendChild(o0);
        listImageEngineOptions().forEach((m) => {
          const o = el("option", "", `${m.label}${m.healthy ? "" : "（未就绪）"}`);
          o.value = m.id;
          if (curEngineId === m.id) o.selected = true;
          engSel.appendChild(o);
        });
        engSel.onchange = () => { curEngineId = engSel.value; };
        const refL = el("label", "dr-row-nw");
        const refCb = document.createElement("input"); refCb.type = "checkbox"; refCb.checked = useRefs;
        refCb.onchange = () => { useRefs = refCb.checked; };
        refL.append(refCb, el("span", "dr-mu", "附带参考图"));
        optBar.append(el("span", "dr-mu", "画风"), stSel, engSel, refL);
      }
      const skipL = el("label", "dr-row-nw");
      const skipCb = document.createElement("input"); skipCb.type = "checkbox"; skipCb.checked = skipExisting;
      skipCb.onchange = () => { skipExisting = skipCb.checked; renderList(); };
      skipL.append(skipCb, el("span", "dr-mu", mode === "3d" ? "跳过已有白模片段" : "跳过已有分镜图"));
      optBar.appendChild(skipL);
      renderList();
    };

    const renderList = () => {
      listEl.innerHTML = "";
      allShots.forEach((sh) => {
        const st = getShotStats(sh);
        const row = el("label", "dr-batch-pv-row");
        const lt = el("div", "dr-row-nw");
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = selectedIds.has(sh.id);
        cb.onchange = () => { if (cb.checked) selectedIds.add(sh.id); else selectedIds.delete(sh.id); };
        lt.append(cb, el("span", "dr-mono", sh.code), el("span", "dr-ellip", sh.title || "未命名片段"));
        const rt = el("div", "dr-row-nw");
        rt.appendChild(el("span", "dr-mu dr-mono", `${st.totalSubs} 镜`));
        if (mode === "3d") {
          rt.appendChild(el("span", st.has3d ? "dr-chip ok" : "dr-chip", st.has3d ? "已有白模" : "未建白模"));
        } else {
          const allDone = st.totalSubs > 0 && st.sketchDone >= st.totalSubs;
          rt.appendChild(el("span", allDone ? "dr-chip ok dr-mono" : (st.sketchDone ? "dr-chip wa dr-mono" : "dr-chip dr-mono"), `漫画 ${st.sketchDone}/${st.totalSubs}`));
        }
        row.append(lt, rt);
        listEl.appendChild(row);
      });
    };

    renderAll();

    openModal(`批量生成预演 · ${ch.title || "当前章节"}`, wrap, [
      {
        label: "复制 MCP 批量指令",
        onClick: () => {
          const targets = buildTargets();
          if (!targets.length) { notify("没有待生成的目标（请检查勾选或取消「跳过已有」）", "info"); return; }
          const msg = C().buildBatchPrevizMcpPrompt({ mode, work: w, chapter: ch, targets, effAssets, style: curStyle });
          if (ST() && ST().showMcpPromptPopover) ST().showMcpPromptPopover({ title: `批量${mode === "3d" ? "3D白模" : "漫画分镜"} MCP 指令`, text: msg, notify });
          else if (typeof appClipboardWrite === "function") { appClipboardWrite(msg); notify("已复制 MCP 批量指令", "ok"); }
        },
      },
      {
        label: "本地 Agent 批量制作",
        onClick: () => {
          const targets = buildTargets();
          if (!targets.length) { notify("没有待生成的目标（请检查勾选或取消「跳过已有」）", "info"); return; }
          const msg = C().buildBatchPrevizMcpPrompt({ mode, work: w, chapter: ch, targets, effAssets, style: curStyle });
          sendTextToLocalAgent(msg, `批量${mode === "3d" ? "3D白模" : "漫画分镜"}预演`, `已派发 ${targets.length} 个片段给本地 Agent`);
        },
      },
      {
        label: "直接批量生图（漫画分镜）",
        primary: true,
        onClick: async () => {
          if (mode !== "sketch") {
            notify("3D 白模需由本地 Agent 或 MCP 调用 Sculta 建模；可点左侧按钮派发", "info");
            return;
          }
          const targets = buildTargets();
          if (!targets.length) { notify("没有待生成的分镜（请检查勾选或取消「跳过已有」）", "info"); return; }
          if (!window.MTDirectorMcp || typeof window.MTDirectorMcp.execute !== "function") { notify("导演台执行桥未就绪", "err"); return; }
          await saveProjectNow();
          const subIds = [];
          targets.forEach((t) => (t.subShots || []).forEach((ss) => { if (ss && ss.id) subIds.push(ss.id); }));
          runningAbort = new AbortController();
          progState = { current: 0, total: subIds.length, text: "准备批量生图…" };
          renderProg();
          try {
            const r = await window.MTDirectorMcp.execute("previz_sketch_batch_generate", {
              workId: w.id,
              chapterId: ch.id,
              data: {
                shotIds: targets.map((t) => t.shot.id),
                subShotIds: subIds,
                style: curStyle,
                imageEngineId: curEngineId,
                useRefs,
                skipExisting,
              },
            }, {
              fromUi: true,
              signal: runningAbort.signal,
              onProgress: (ev) => {
                progState = {
                  current: ev.current || 0,
                  total: ev.total || subIds.length,
                  text: `${ev.label || ""} · ${ev.status === "done" ? "已完成" : ev.status === "skipped" ? "已跳过" : ev.status === "failed" ? "失败" : "绘制中…"}`,
                };
                renderProg();
              },
            });
            await reloadCurrentWork();
            if (r && r.ok) notify(`批量漫画分镜完成：生成 ${r.generated} · 跳过 ${r.skipped} · 失败 ${r.failed}${r.aborted ? "（已中止）" : ""}${r.generated > 0 ? "（可在剪辑台下方「漫画预演轨」查看）" : ""}`, r.failed ? "warn" : "ok");
            else notify((r && r.error) || "批量漫画分镜失败", "err");
          } finally {
            runningAbort = null;
            progState = null;
            renderProg();
            renderList();
          }
        },
      },
      { label: "关闭", onClick: () => { if (runningAbort) try { runningAbort.abort(); } catch (_) {} closeModal(); } },
    ], { wide: true, width: "min(820px, 94vw)" });
  }

  /* ── 视频生成配置面板（按实际视频平台/MCP 能力定制参数）──────────────── */
  function renderVideoNodeConfig(shot, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const vn = shot.videoNode || (shot.videoNode = C().createDefaultVideoNode({}, state.project.look));
    vn.audio = true; // 原生声音默认必开，如需制约请用负向提示词或提示词约束
    const card = el("div", o.embedded ? "dr-vidgen-cfg" : "dr-card dr-vidgen-cfg-shell");
    if (!o.embedded) card.style.marginTop = "10px";
    const cfgMain = el("div", "dr-vidgen-cfg-main");

    const engineType = vn.engineType || "cloud";
    const provs = freshVideoProviders();
    const curProv = engineType === "cloud"
      ? (provs.find((x) => x.id === vn.providerId) || null)
      : null;
    const rawCfgProv = curProv && typeof S !== "undefined" && S && S.config && Array.isArray(S.config.providers)
      ? (S.config.providers.find((x) => x && x.id === curProv.id) || curProv._virtualProv || null)
      : (curProv && curProv._virtualProv) || null;
    const pType = String((curProv && curProv.type) || (rawCfgProv && rawCfgProv.type) || "").toLowerCase();
    const pChannel = String((rawCfgProv && (rawCfgProv.videoChannel || rawCfgProv.channel || rawCfgProv.jimengChannel)) || (curProv && curProv.channel) || "").toLowerCase();

    const isKlingMcp = pType === "video_kling_mcp";
    const isHappyWan =
      pType === "video_happywan" ||
      pType === "video_bailian_mcp" ||
      (typeof isHappywanLikeProvider === "function" && isHappywanLikeProvider(typeof S !== "undefined" && S ? S.config : null, rawCfgProv || curProv, vn.model));
    const isMiniMaxMcp = pType === "video_minimax_mcp";
    const isMagi2 = pType === "video_magi2";
    const isJimengMcp = pType === "video_jimeng_mcp";
    const isUpdreamMcp = pType === "video_updream_mcp";
    const isGenericMcp =
      isMiniMaxMcp ||
      pType === "video_libtv_mcp" ||
      pType === "video_runninghub_mcp" ||
      pType === "video_vidu_mcp" ||
      pType === "video_tapnow_mcp";

    const advTitle = engineType !== "cloud"
      ? "H3 参数"
      : isKlingMcp
        ? "可灵 MCP 参数"
        : pType === "video_bailian_mcp"
          ? "百炼 / HappyWan 参数"
          : isHappyWan
            ? "HappyWan 参数"
            : isMiniMaxMcp
              ? "MiniMax MCP 参数"
              : isMagi2
                ? "MAGI-2 参数"
                : isJimengMcp
                  ? (pChannel === "ark" || pChannel === "ark_cli" ? "即梦 · 火山方舟参数" : pChannel === "remote_mcp" ? "即梦 · 远程 MCP 参数" : "即梦 · CLI 说明")
                  : isUpdreamMcp
                    ? "Updream CLI 说明"
                    : isGenericMcp
                      ? "平台 MCP 参数"
                      : "厂商参数";

    const hdr = el("div", "dr-row dr-between");
    hdr.appendChild(el("span", "dr-lbl", "视频生成配置"));
    const hdrBtns = el("div", "dr-row-nw");
    if (
      engineType === "cloud" &&
      rawCfgProv &&
      String(rawCfgProv.source || "") === "mtnode-relay" &&
      typeof providerSupportsVideo === "function" &&
      providerSupportsVideo(typeof S !== "undefined" && S ? S.config : null, rawCfgProv)
    ) {
      const rm = (rawCfgProv.relay) || {};
      const totalYuan = Number(rm.totalYuan != null ? rm.totalYuan : rm.balanceYuan) || 0;
      const coinPill = el("span", "dr-chip" + (rm.blocked ? " bad" : " ok"));
      coinPill.style.cssText = "display:inline-flex;align-items:center;gap:4px;";
      coinPill.appendChild(document.createTextNode("剩余 "));
      if (window.MtCoin && typeof window.MtCoin.balanceEl === "function") {
        const b = window.MtCoin.balanceEl(totalYuan);
        b.style.fontSize = "inherit";
        coinPill.appendChild(b);
      } else {
        coinPill.appendChild(document.createTextNode(String(Math.round(totalYuan / 0.02))));
      }
      coinPill.appendChild(document.createTextNode(` (¥${totalYuan.toFixed(2)})`));
      coinPill.title = `剩余鲸圆币（¥${totalYuan.toFixed(4)}）`;
      const refCoinBtn = el("button", "dr-btn xs", "↻");
      refCoinBtn.type = "button";
      refCoinBtn.title = "刷新鲸圆币余额";
      refCoinBtn.onclick = async () => {
        refCoinBtn.disabled = true;
        try {
          if (typeof MtRelay !== "undefined" && typeof MtRelay.sync === "function") {
            await MtRelay.sync({ force: true });
          }
        } finally {
          refCoinBtn.disabled = false;
          render();
        }
      };
      hdrBtns.append(coinPill, refCoinBtn);
    }
    if (shotVideoResumeSupported(shot, o.work || state.project)) {
      const hasLastTid = !!(vn && vn.lastVideoTaskId);
      const resB = el("button", "dr-btn xs" + (hasLastTid ? " cyan" : ""), "断点续联…");
      resB.type = "button";
      resB.title = hasLastTid
        ? `上次记录任务：${vn.lastVideoTaskId}（点击可接回或查看最近云端任务）`
        : "应用关闭或断线后接回云端视频任务，不重复计费";
      resB.onclick = () => openShotVideoResumeModal(shot, o.work || state.project, o.chapter || curChapter());
      hdrBtns.appendChild(resB);
    }
    const moreB = el("button", "dr-btn xs", state.showMoreVideoOpts ? `收起${advTitle}` : advTitle);
    moreB.type = "button";
    moreB.onclick = () => { state.showMoreVideoOpts = !state.showMoreVideoOpts; render(); };
    hdrBtns.appendChild(moreB);
    hdr.appendChild(hdrBtns);
    cfgMain.appendChild(hdr);

    const row = el("div", "dr-row");
    const engSel = el("select", "dr-select sm");
    [["cloud", "云端视频模型"], ["local_h3", "本地 MiniMax H3"], ["cloud_compute", "云算力 H3"]].forEach(([v, lbl]) => {
      const o = el("option", "", lbl); o.value = v; if (engineType === v) o.selected = true; engSel.appendChild(o);
    });
    engSel.onchange = () => { vn.engineType = engSel.value; vn.useCloudCompute = engSel.value === "cloud_compute"; saveProject(); render(); };
    row.appendChild(engSel);

    if (engineType === "cloud") {
      const pSel = el("select", "dr-select sm");
      const o0 = el("option", "", "（自动选择服务商）"); o0.value = ""; pSel.appendChild(o0);
      provs.forEach((p) => {
        const isZeroRelay = !!(p.isRelay && p.zeroBalance);
        const o = el(
          "option",
          "",
          isZeroRelay
            ? `${p.name} · 余额为 0（请充值）`
            : `${p.name}${p.healthy ? "" : ` · ${p.stateText || "未就绪"}`}`,
        );
        o.value = p.id;
        if (isZeroRelay) {
          o.disabled = true;
          o.style.color = "var(--muted, #888)";
        }
        if (vn.providerId === p.id) o.selected = true;
        pSel.appendChild(o);
      });
      pSel.onchange = () => {
        vn.providerId = pSel.value;
        const hit = provs.find((x) => x.id === vn.providerId);
        vn.model = (hit && hit.models && hit.models[0]) || "";
        void saveProjectNow();
        render();
      };
      row.appendChild(pSel);

      const mSel = el("select", "dr-select sm");
      const ms = (curProv && curProv.models) || [];
      const isCurZeroRelay = !!(curProv && curProv.isRelay && curProv.zeroBalance);
      if (!ms.length) { const om = el("option", "", "（默认模型）"); om.value = ""; mSel.appendChild(om); }
      ms.forEach((m) => {
        const o = el("option", "", m);
        o.value = m;
        if (isCurZeroRelay) {
          o.disabled = true;
          o.style.color = "var(--muted, #888)";
        }
        if (vn.model === m) o.selected = true;
        mSel.appendChild(o);
      });
      if (isCurZeroRelay) mSel.style.opacity = "0.6";
      mSel.onchange = () => { vn.model = mSel.value; void saveProjectNow(); render(); };
      row.appendChild(mSel);

      const modeSel = el("select", "dr-select sm");
      [["auto", "自动模式"], ["reference", "多参考"], ["first_last", "首尾帧"]].forEach(([v, lbl]) => {
        const o = el("option", "", lbl); o.value = v; if ((vn.mediaMode || "auto") === v) o.selected = true; modeSel.appendChild(o);
      });
      modeSel.onchange = () => { vn.mediaMode = modeSel.value; saveProject(); };
      row.appendChild(modeSel);
    } else {
      const hmSel = el("select", "dr-select sm");
      [["fl2va", "FL2VA 首末帧"], ["r2v", "R2V 多参考"]].forEach(([v, lbl]) => {
        const o = el("option", "", lbl); o.value = v; if ((vn.h3Mode || "fl2va") === v) o.selected = true; hmSel.appendChild(o);
      });
      hmSel.onchange = () => { vn.h3Mode = hmSel.value; saveProject(); };
      row.appendChild(hmSel);
      if ((state.h3Workflows || []).length) {
        const wfSel = el("select", "dr-select sm");
        const o0 = el("option", "", "内置工作流"); o0.value = ""; wfSel.appendChild(o0);
        state.h3Workflows.forEach((wf) => {
          const o = el("option", "", wf.title || wf.name || wf.id);
          o.value = wf.id;
          if (vn.customWorkflowId === wf.id) o.selected = true;
          wfSel.appendChild(o);
        });
        wfSel.onchange = () => { vn.customWorkflowId = wfSel.value; saveProject(); };
        row.appendChild(wfSel);
      }
    }

    const relayQuoteNow =
      engineType === "cloud" && rawCfgProv && String(rawCfgProv.source || "") === "mtnode-relay" && typeof window.costRelayVideoQuote === "function"
        ? window.costRelayVideoQuote(rawCfgProv, vn.model || ((curProv && curProv.models && curProv.models[0]) || ""), vn.resolution || "720P", vn.duration == null ? (shot.durationSec || 5) : vn.duration)
        : null;

    const resSel = el("select", "dr-select sm");
    ["480P", "720P", "1080P"].forEach((r) => {
      const lbl = relayQuoteNow ? relayQuoteNow.resOptionLabel(r) : r;
      const o = el("option", "", lbl); o.value = r;
      if ((isMagi2 ? "1080P" : String(vn.resolution || "720P").toUpperCase()) === r) o.selected = true;
      resSel.appendChild(o);
    });
    if (isMagi2) { resSel.disabled = true; resSel.title = "MAGI-2 固定输出 1080P"; vn.resolution = "1080P"; }
    const relayPriceLine = relayQuoteNow ? el("div", "dr-mu dr-mono") : null;
    if (relayPriceLine) {
      relayPriceLine.style.cssText = "font-size:11px;line-height:1.45;padding:3px 6px;border-radius:4px;background:rgba(56,214,255,0.06);border:1px solid var(--bd);margin-top:4px;";
    }
    const syncRelayPriceLine = () => {
      if (!relayPriceLine || !rawCfgProv || typeof window.costRelayVideoQuote !== "function") return;
      const q = window.costRelayVideoQuote(rawCfgProv, vn.model || ((curProv && curProv.models && curProv.models[0]) || ""), vn.resolution || "720P", vn.duration == null ? (shot.durationSec || 5) : vn.duration);
      if (!q) return;
      relayPriceLine.textContent = `中转定价：${q.tierLine} · 本次预计：${q.estimateLine}`;
      relayPriceLine.style.color = q.insufficient ? "var(--orange2, #ffb066)" : "";
    };
    resSel.onchange = () => { vn.resolution = resSel.value; saveProject(); syncRelayPriceLine(); };

    const ratioSel = el("select", "dr-select sm");
    const ratios = isMagi2
      ? ["16:9", "9:16", "1:1", "21:9", "4:3", "3:4"]
      : ["adaptive", "16:9", "9:16", "1:1", "21:9", "4:3", "3:4"];
    if (isMagi2 && vn.ratio === "adaptive") vn.ratio = "16:9";
    ratios.forEach((r) => {
      const o = el("option", "", r === "adaptive" ? "adaptive（自适应）" : r);
      o.value = r;
      if ((vn.ratio || state.project.look.aspectRatio) === r) o.selected = true;
      ratioSel.appendChild(o);
    });
    ratioSel.onchange = () => { vn.ratio = ratioSel.value; saveProject(); };

    const durInpV = el("input", "dr-input sm dr-mono");
    durInpV.type = "number";
    durInpV.min = isMagi2 ? "4" : "-1";
    durInpV.max = isMagi2 ? "30" : "45";
    durInpV.step = "1";
    durInpV.style.width = "64px";
    durInpV.title = isMagi2 ? "视频时长（秒 · 4–30）" : "视频时长（秒 · -1 为模型自动）";
    durInpV.value = String(vn.duration == null ? (shot.durationSec || 5) : vn.duration);
    durInpV.onchange = () => {
      const v = Number(durInpV.value);
      vn.duration = Number.isFinite(v) ? Math.round(v) : (shot.durationSec || 5);
      if (vn.duration > 0) shot.durationSec = vn.duration;
      durInpV.value = String(vn.duration);
      saveProject();
      syncRelayPriceLine();
    };
    row.append(resSel, ratioSel, durInpV, el("span", "dr-mu", "s"));
    cfgMain.appendChild(row);
    if (relayPriceLine) {
      syncRelayPriceLine();
      cfgMain.appendChild(relayPriceLine);
    }

    // 对轨音频参考开关（将剪辑台对应时段的配乐/配音/音效截取混音作为音频参考）
    const curChForAud = o.chapter || curChapter();
    const audRefRow = el("div", "dr-vidgen-audio-ref");
    const audRefLbl = el("label", "dr-row-nw");
    audRefLbl.style.cursor = "pointer";
    const audRefCb = document.createElement("input");
    audRefCb.type = "checkbox";
    audRefCb.checked = !!vn.useAlignedAudioRef;
    audRefCb.onchange = () => {
      vn.useAlignedAudioRef = audRefCb.checked;
      saveProject();
      render();
    };
    audRefLbl.append(audRefCb, el("span", "", "加入对轨音频作为音频参考"));
    audRefRow.appendChild(audRefLbl);

    const alignedInfo = (typeof C().resolveShotAlignedAudio === "function")
      ? C().resolveShotAlignedAudio(curChForAud, shot, { trackIds: Array.isArray(vn.alignedAudioTrackIds) ? vn.alignedAudioTrackIds : [] })
      : null;
    if (alignedInfo) {
      if (alignedInfo.availableTracks.length) {
        const spanTxt = `${alignedInfo.shotStartSec.toFixed(1)}–${alignedInfo.shotEndSec.toFixed(1)}s`;
        const chipTxt = alignedInfo.items.length
          ? `${alignedInfo.onTimeline ? "已对轨" : "顺延区间"} ${alignedInfo.items.length} 段 · ${spanTxt}`
          : `筛选后 0 段 · ${spanTxt}`;
        audRefRow.appendChild(el("span", alignedInfo.items.length ? "dr-chip ok dr-mono" : "dr-chip wa dr-mono", chipTxt));
        if (vn.useAlignedAudioRef && alignedInfo.availableTracks.length > 1) {
          const selTrackIds = Array.isArray(vn.alignedAudioTrackIds) ? vn.alignedAudioTrackIds : [];
          const allChip = el("button", "dr-btn xs" + (!selTrackIds.length ? " on" : ""), "全部音轨");
          allChip.type = "button";
          allChip.onclick = () => { vn.alignedAudioTrackIds = []; saveProject(); render(); };
          audRefRow.appendChild(allChip);
          alignedInfo.availableTracks.forEach((tr) => {
            const on = selTrackIds.includes(tr.id);
            const tb = el("button", "dr-btn xs" + (on ? " on" : ""), tr.name);
            tb.type = "button";
            tb.title = `仅包含/切换音轨「${tr.name}」（重叠 ${tr.clipCount} 段）`;
            tb.onclick = () => {
              const cur = Array.isArray(vn.alignedAudioTrackIds) ? vn.alignedAudioTrackIds.slice() : [];
              const idx = cur.indexOf(tr.id);
              if (idx >= 0) cur.splice(idx, 1);
              else cur.push(tr.id);
              vn.alignedAudioTrackIds = cur;
              saveProject();
              render();
            };
            audRefRow.appendChild(tb);
          });
        }
      } else {
        audRefRow.appendChild(el("span", "dr-mu", "剪辑台该时段暂无对轨音频"));
      }
      if (vn.useAlignedAudioRef && engineType !== "cloud" && (vn.h3Mode || "fl2va") !== "r2v") {
        audRefRow.appendChild(el("span", "dr-chip wa", "H3 需切至 R2V 模式生效"));
      }
    }
    cfgMain.appendChild(audRefRow);

    // 上一片段尾帧衔接开关 + 尾帧实时预览（默认关闭，支持开关与提示词 @上一镜尾帧）
    const ptWorkRef = o.work || state.project;
    const allChShots = curChForAud && Array.isArray(curChForAud.shots) ? curChForAud.shots : [];
    const curShotIdx = allChShots.findIndex((s) => s && s.id === shot.id);
    const prevCandidates = curShotIdx > 0
      ? allChShots.slice(0, curShotIdx).filter(Boolean)
      : allChShots.filter((s) => s && s.id !== shot.id);
    const defaultPrevShot = curShotIdx > 0 ? allChShots[curShotIdx - 1] : null;
    const prevDep = typeof C().detectShotPrevTailDependency === "function"
      ? C().detectShotPrevTailDependency(shot, curChForAud)
      : null;
    const prevEnabled = !!(prevDep && prevDep.enabled);

    const ptWrap = el("div", "dr-vidgen-prevtail-ref" + (prevEnabled ? " is-on" : ""));
    const ptHead = el("div", "dr-prevtail-head");
    const ptLbl = el("label", "dr-row-nw");
    ptLbl.style.cursor = (!prevCandidates.length && !prevEnabled) ? "not-allowed" : "pointer";
    const ptCb = document.createElement("input");
    ptCb.type = "checkbox";
    ptCb.checked = prevEnabled;
    ptCb.disabled = !prevCandidates.length && !prevEnabled;
    ptCb.onchange = () => {
      if (ptCb.checked) {
        const curCont = shot.continuity && typeof shot.continuity === "object" ? shot.continuity : {};
        const keepFrom = String(curCont.fromShotId || "").trim();
        shot.continuity = Object.assign({}, curCont, {
          mode: "prev_tail",
          fromShotId: keepFrom || (defaultPrevShot ? String(defaultPrevShot.id || "") : ""),
        });
      } else if (typeof C().clearShotPrevTailDependency === "function") {
        C().clearShotPrevTailDependency(shot);
      } else {
        shot.continuity = Object.assign({}, shot.continuity || {}, {
          mode: "none",
          fromShotId: "",
          startFramePath: "",
        });
      }
      saveProject();
      render();
    };
    ptLbl.append(ptCb, el("span", "", "接入上一片段尾帧作为首帧"));
    ptHead.appendChild(ptLbl);

    if (prevEnabled) {
      if (prevCandidates.length) {
        const srcSel = el("select", "dr-select sm");
        srcSel.title = "选择要衔接尾帧的前序片段";
        const autoOpt = el("option", "", defaultPrevShot ? `自动（上一片段：${defaultPrevShot.code || defaultPrevShot.title || defaultPrevShot.id}）` : "自动（无上一片段）");
        autoOpt.value = "";
        const explicitFromId = String((shot.continuity && shot.continuity.fromShotId) || "").trim();
        if (!explicitFromId) autoOpt.selected = true;
        srcSel.appendChild(autoOpt);
        prevCandidates.forEach((cand) => {
          const opt = el("option", "", `${cand.code || cand.id}${cand.title ? " · " + cand.title : ""}`);
          opt.value = String(cand.id || "");
          if (explicitFromId && (explicitFromId === cand.id || explicitFromId === cand.code)) opt.selected = true;
          srcSel.appendChild(opt);
        });
        srcSel.onchange = () => {
          const curCont = shot.continuity && typeof shot.continuity === "object" ? shot.continuity : {};
          shot.continuity = Object.assign({}, curCont, {
            mode: "prev_tail",
            fromShotId: srcSel.value || "",
            startFramePath: "",
          });
          saveProject();
          render();
        };
        ptHead.appendChild(srcSel);
      }
      if (prevDep && prevDep.byPrompt) {
        ptHead.appendChild(el("span", "dr-chip", "提示词含 @上一镜尾帧"));
      }
      if (prevDep && prevDep.existingLastFramePath) {
        ptHead.appendChild(el("span", "dr-chip ok", "尾帧已就绪"));
      } else if (prevDep && prevDep.sourceVideoPath) {
        ptHead.appendChild(el("span", "dr-chip wa", "待抽尾帧"));
      } else {
        ptHead.appendChild(el("span", "dr-chip er", "尚无视频"));
      }
    } else if (defaultPrevShot) {
      ptHead.appendChild(el("span", "dr-mu", `默认关闭（勾选后可复用 ${defaultPrevShot.code || "上一片段"} 尾帧）`));
    } else {
      ptHead.appendChild(el("span", "dr-mu", "当前为首片段，无上一片段"));
    }
    ptWrap.appendChild(ptHead);

    if (prevEnabled && prevDep) {
      const pvCard = el("div", "dr-prevtail-preview");
      const pvMeta = el("div", "dr-prevtail-meta");
      const srcCode = prevDep.sourceShotCode || "上一片段";

      const runExtractTail = async (btnEl, forceExtract) => {
        if (!ptWorkRef || !prevDep.sourceShotId || !prevDep.sourceVideoPath) return;
        const oldText = btnEl.textContent;
        btnEl.disabled = true;
        btnEl.textContent = "抽取中…";
        try {
          const r = await api().directorAgentOp({
            action: "extract_last_frame",
            params: {
              workId: ptWorkRef.id,
              shotId: prevDep.sourceShotId,
              data: { videoPath: prevDep.sourceVideoPath, forceExtract: !!forceExtract },
            },
          });
          if (!r || !r.ok) {
            notify((r && r.error) || "抽取尾帧失败", "err");
            return;
          }
          notify(`已抽取 ${srcCode} 尾帧并归档到视频首帧`, "ok");
          await reloadCurrentWork();
        } catch (err) {
          notify(String((err && err.message) || err || "抽取尾帧失败"), "err");
        } finally {
          btnEl.disabled = false;
          btnEl.textContent = oldText;
        }
      };

      if (prevDep.existingLastFramePath) {
        const thumbBox = el("div", "dr-prevtail-thumb");
        bindFileDrag(thumbBox, prevDep.existingLastFramePath, { source: "prev-tail" });
        thumbBox.title = `点击查看大图（来自 ${srcCode} 尾帧，可拖出到文件夹）`;
        thumbBox.dataset.drPeekTrigger = "1";
        thumbBox.appendChild(createThumbImg(prevDep.existingLastFramePath, { edge: 240, container: thumbBox, fallbackText: srcCode }));
        thumbBox.appendChild(el("span", "dr-prevtail-badge", "首帧"));
        thumbBox.onclick = () => {
          if (ST() && typeof ST().peekMediaFile === "function") ST().peekMediaFile(prevDep.existingLastFramePath, ptWorkRef, notify);
          else if (typeof openFilePeek === "function") openFilePeek(prevDep.existingLastFramePath);
        };
        const baseName = String(prevDep.existingLastFramePath).split(/[\\/]/).pop() || prevDep.existingLastFramePath;
        const topLine = el("div", "dr-row-nw");
        topLine.append(
          el("span", "dr-lbl", `← ${srcCode} 尾帧`),
          el("span", "dr-chip ok", "已就绪"),
        );
        const fileLine = el("div", "dr-mu dr-mono dr-ellip", baseName);
        fileLine.title = prevDep.existingLastFramePath;
        const tipLine = el("div", "dr-mu", "批量生成涉及该衔接时将提示切换为串行或取消首帧参考。");
        pvMeta.append(topLine, fileLine, tipLine);
        if (prevDep.sourceVideoPath) {
          const reBtn = el("button", "dr-btn xs", "↻ 重新抽取尾帧");
          reBtn.type = "button";
          reBtn.onclick = () => { void runExtractTail(reBtn, true); };
          const actRow = el("div", "dr-row-nw");
          actRow.appendChild(reBtn);
          pvMeta.appendChild(actRow);
        }
        pvCard.append(thumbBox, pvMeta);
      } else if (prevDep.sourceVideoPath) {
        const emptyBox = el("div", "dr-prevtail-thumb is-empty", "待抽取");
        const topLine = el("div", "dr-row-nw");
        topLine.append(
          el("span", "dr-lbl", `← ${srcCode} 尾帧`),
          el("span", "dr-chip wa", "尚未抽帧"),
        );
        const descLine = el("div", "dr-mu", `${srcCode} 已有成片视频，但尚未缓存尾帧图（生成时会自动抽取）。`);
        const exBtn = el("button", "dr-btn xs cyan", "立即抽取并预览尾帧");
        exBtn.type = "button";
        exBtn.onclick = () => { void runExtractTail(exBtn, false); };
        const actRow = el("div", "dr-row-nw");
        actRow.appendChild(exBtn);
        pvMeta.append(topLine, descLine, actRow);
        pvCard.append(emptyBox, pvMeta);
      } else {
        const warnBox = el("div", "dr-prevtail-thumb is-warn", "无视频");
        const topLine = el("div", "dr-row-nw");
        topLine.append(
          el("span", "dr-lbl", `← ${srcCode} 尾帧`),
          el("span", "dr-chip er", "尚无视频"),
        );
        const warnLine = el("div", "dr-mu", prevDep.sourceShotId
          ? `⚠ ${srcCode} 尚未生成视频，请先生成上一片段（或在批量生成时切换串行）。`
          : "⚠ 当前无可用前序片段，请先新增前序片段或取消首帧衔接。");
        pvMeta.append(topLine, warnLine);
        pvCard.append(warnBox, pvMeta);
      }
      ptWrap.appendChild(pvCard);
    }
    cfgMain.appendChild(ptWrap);

    // 反向提示词（独立渲染函数；当嵌入统一视频生成卡片时由卡片在提示词下方统一渲染，避免重复）
    if (o.showNegative !== false) {
      cfgMain.appendChild(renderVideoNegativePromptField(shot));
    }

    if (state.showMoreVideoOpts) {
      const cfgDivider = el("div", "dr-cfg-divider");
      cfgDivider.appendChild(el("span", "", advTitle));
      cfgMain.appendChild(cfgDivider);
      const adv = el("div", "dr-kv");
      adv.style.marginTop = "4px";
      let hasAdvRows = false;

      const addSeedField = () => {
        hasAdvRows = true;
        adv.appendChild(el("span", "dr-mu", "Seed (-1随机)"));
        const sd = el("input", "dr-input sm dr-mono"); sd.type = "number"; sd.min = "-1"; sd.max = "4294967295"; sd.step = "1";
        sd.value = String(vn.seed ?? -1);
        sd.onchange = () => { const v = Number(sd.value); vn.seed = Number.isFinite(v) ? Math.round(v) : -1; sd.value = String(vn.seed); saveProject(); };
        adv.appendChild(sd);
      };
      const addCheckField = (label, checked, onChange) => {
        hasAdvRows = true;
        adv.appendChild(el("span", "dr-mu", label));
        const wrapC = el("label", "dr-row-nw");
        const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = !!checked;
        cb.onchange = () => { onChange(cb.checked); saveProject(); };
        wrapC.append(cb, el("span", "dr-mu", checked ? "已开启" : "未开启"));
        adv.appendChild(wrapC);
      };
      const addSelectField = (label, options, value, onChange) => {
        hasAdvRows = true;
        adv.appendChild(el("span", "dr-mu", label));
        const sel = el("select", "dr-select sm");
        options.forEach(([v, l]) => { const o = el("option", "", l); o.value = v; if (String(value || "") === v) o.selected = true; sel.appendChild(o); });
        sel.onchange = () => { onChange(sel.value); saveProject(); };
        adv.appendChild(sel);
      };

      if (engineType !== "cloud") {
        hasAdvRows = true;
        adv.appendChild(el("span", "dr-mu", "采样步数 Steps"));
        const stInp = el("input", "dr-input sm dr-mono"); stInp.type = "number"; stInp.min = "1"; stInp.max = "60"; stInp.step = "1";
        stInp.value = String(vn.steps || 20);
        stInp.onchange = () => { vn.steps = Math.max(1, Math.min(60, Math.round(Number(stInp.value) || 20))); stInp.value = String(vn.steps); saveProject(); };
        adv.appendChild(stInp);
        hasAdvRows = true;
        adv.appendChild(el("span", "dr-mu", "帧率 FPS"));
        const fpsInp = el("input", "dr-input sm dr-mono"); fpsInp.type = "number"; fpsInp.min = "8"; fpsInp.max = "60"; fpsInp.step = "1";
        fpsInp.value = String(vn.fps || (state.project && state.project.look && state.project.look.fps) || 24);
        fpsInp.onchange = () => { vn.fps = Math.max(8, Math.min(60, Math.round(Number(fpsInp.value) || 24))); fpsInp.value = String(vn.fps); saveProject(); };
        adv.appendChild(fpsInp);
        addSeedField();
      } else if (isKlingMcp) {
        const curKlingTool = ["auto", "text_to_video", "image_to_video", "omni_ref_video", "motion_control"].includes(vn.klingToolMode)
          ? vn.klingToolMode
          : "auto";
        addSelectField("MCP 工具路由", [
          ["auto", "auto（自动按素材选择）"],
          ["text_to_video", "text_to_video（文生视频）"],
          ["image_to_video", "image_to_video（图生·首尾帧）"],
          ["omni_ref_video", "omni_ref_video（全能多模态参考）"],
          ["motion_control", "motion_control（动作控制）"],
        ], curKlingTool, (v) => { vn.klingToolMode = v; });
        addSelectField("镜头类型", [
          ["", "默认（不传）"],
          ["single", "single（单镜头）"],
          ["multi", "multi（多镜头分镜）"],
        ], vn.shotType || "", (v) => { vn.shotType = v; });
        addSelectField("动态范围 HDR", [
          ["", "默认（SDR）"],
          ["hdr", "hdr（高动态范围，需模型支持）"],
        ], vn.klingHdr || "", (v) => { vn.klingHdr = v; });
        addCheckField("保留参考视频原声", !!vn.klingKeepOriginalSound, (v) => { vn.klingKeepOriginalSound = v; render(); });
        addSeedField();
      } else if (isHappyWan) {
        addSelectField("参考任务类型", [
          ["auto", "auto（自动识别）"],
          ["reference", "reference（多参考）"],
          ["edit", "edit（编辑）"],
          ["extend", "extend（续写）"],
        ], vn.taskType || "auto", (v) => { vn.taskType = v; });
        addSelectField("镜头类型", [
          ["", "默认（不传）"],
          ["single", "single（单镜头）"],
          ["multi", "multi（多镜头分镜）"],
        ], vn.shotType || "", (v) => { vn.shotType = v; });
        addSelectField("输出封装", [["mp4", "mp4"], ["mov", "mov"]], vn.outputFormat || "mp4", (v) => { vn.outputFormat = v; });
        addCheckField("返回尾帧图", vn.returnLastFrame !== false, (v) => { vn.returnLastFrame = v; render(); });
        addCheckField("添加 AI 水印", !!vn.watermark, (v) => { vn.watermark = v; render(); });
      } else if (isMagi2) {
        addCheckField("提示词增强", !!vn.enhancePrompt, (v) => { vn.enhancePrompt = v; render(); });
        addSeedField();
        const mTip = el("div", "dr-mu", "分辨率固定 1080P；首尾帧自动路由 Ark（不传 watermark）。");
        mTip.style.marginTop = "6px";
        cfgMain.appendChild(mTip);
      } else if (isJimengMcp) {
        if (pChannel === "ark" || pChannel === "ark_cli") {
          addSeedField();
          addCheckField("返回尾帧图", vn.returnLastFrame !== false, (v) => { vn.returnLastFrame = v; render(); });
          addCheckField("添加 AI 水印", !!vn.watermark, (v) => { vn.watermark = v; render(); });
          addCheckField("提示词增强", !!vn.enhancePrompt, (v) => { vn.enhancePrompt = v; render(); });
        } else if (pChannel === "remote_mcp") {
          addSeedField();
          addCheckField("添加 AI 水印", !!vn.watermark, (v) => { vn.watermark = v; render(); });
        } else {
          const cliTip = el("div", "dr-mu", "即梦本机 CLI 仅使用上方公共参数（画幅 / 分辨率 / 时长）与参考素材，无需额外参数。");
          cliTip.style.marginTop = "6px";
          cfgMain.appendChild(cliTip);
        }
      } else if (isUpdreamMcp) {
        const upTip = el("div", "dr-mu", "Updream CLI 仅透传公共参数（时长 / 分辨率 / 画幅）与参考素材，无额外参数。");
        upTip.style.marginTop = "6px";
        cfgMain.appendChild(upTip);
      } else if (isGenericMcp) {
        addSeedField();
        addCheckField("返回尾帧图", vn.returnLastFrame !== false, (v) => { vn.returnLastFrame = v; render(); });
        addCheckField("添加 AI 水印", !!vn.watermark, (v) => { vn.watermark = v; render(); });
        addCheckField("提示词增强", !!vn.enhancePrompt, (v) => { vn.enhancePrompt = v; render(); });
      } else {
        addSeedField();
        hasAdvRows = true;
        adv.appendChild(el("span", "dr-mu", "附加参数 JSON"));
        const cleanExtra = C().formatExtraParamsJson(vn.extraParams);
        const ep = ST() && ST().createAutoTextarea
          ? ST().createAutoTextarea("dr-textarea sm dr-mono dr-auto-ta", { rows: 2, value: cleanExtra, placeholder: "可选，透传给自定义视频 API" })
          : el("textarea", "dr-textarea sm dr-mono dr-auto-ta");
        ep.rows = 2;
        ep.value = cleanExtra;
        ep.placeholder = "可选，透传给自定义视频 API";
        ep.onchange = () => { vn.extraParams = C().formatExtraParamsJson(ep.value); ep.value = vn.extraParams; saveProject(); };
        adv.appendChild(ep);
      }

      if (hasAdvRows) cfgMain.appendChild(adv);
    }

    const workRef = o.work || state.project;
    const chRef = o.chapter || curChapter();
    const railUnusedCnt = (() => {
      const av = Array.isArray(shot.promptTargets)
        ? shot.promptTargets.find((t) => t && t.targetId === shot.activePromptTargetId && t.category === "video") || null
        : null;
      const pTxt = av && String(av.prompt || "").trim() ? String(av.prompt) : String(shot.promptText || "");
      const r = typeof C().findUnusedShotRefs === "function" ? C().findUnusedShotRefs(shot, pTxt, o.effAssets, chRef) : null;
      return r && Array.isArray(r.unused) ? r.unused.length : 0;
    })();
    const previewRailBtn = el("button", "dr-preview-rail-btn");
    previewRailBtn.type = "button";
    const railIdleTitle = `预览 ${shot.code || "本片段"} 视频生成的全部配置参数、参考图与只读提示词（@引用蓝色高亮并可悬停看图）${railUnusedCnt ? ` · ⚠ ${railUnusedCnt} 张参考图未引用` : ""}`;
    previewRailBtn.onclick = () => {
      if (typeof o.onPreview === "function") o.onPreview();
      else openVideoGenPreviewModal(shot, workRef, chRef, o.effAssets);
    };
    tagGenPreviewBtn(previewRailBtn, "rail", shot, workRef, railIdleTitle, railUnusedCnt);
    card.append(cfgMain, previewRailBtn);
    return card;
  }

  /* ── 工作区 2：章节与分镜（三栏）────────────────────────────────────────── */
  function renderChapterView(host) {
    const ch = curChapter();
    const w = state.project;
    if (!ch) { host.appendChild(el("div", "dr-mu", "暂无章节")); return; }
    const effAssets = C().getChapterEffectiveAssets(w, ch);
    const sh = curShot();

    host.style.gridTemplateColumns = "244px minmax(0, 1fr) 334px";

    // 左栏：章节切换 + 片段列表 / 章节文档
    const left = el("div", "dr-pn dr-bdr");
    const lPh = el("div", "dr-ph");
    const seg = el("div", "dr-seg");
    [["shots", "片段"], ["docs", "章节文档"]].forEach(([id, lbl]) => {
      const b = el("button", state.chapterPanelMode === id ? "on" : "", lbl);
      b.onclick = () => { state.chapterPanelMode = id; render(); };
      seg.appendChild(b);
    });
    lPh.appendChild(seg);
    left.appendChild(lPh);

    const lSc = el("div", "dr-scroll");
    lSc.dataset.drScroll = "ch-left";
    if (state.chapterPanelMode === "docs") {
      const addD = el("button", "dr-btn sm", "+ 新建章节文档");
      addD.style.cssText = "width:100%;margin-bottom:8px;";
      addD.onclick = () => {
        const d = C().createDefaultDoc({ category: "chapter_plan", title: `${ch.title} 文档 ${(ch.docs || []).length + 1}` });
        ch.docs.push(d);
        state.selectedChDocId = d.id;
        saveProject();
        render();
      };
      lSc.appendChild(addD);
      (ch.docs || []).forEach((d) => {
        const it = el("div", "dr-nav-item" + (d.id === state.selectedChDocId ? " on" : ""));
        it.appendChild(el("span", "", d.title));
        it.onclick = () => { state.selectedChDocId = d.id; render(); };
        it.addEventListener("contextmenu", (ev) => {
          ST().openContextMenu(ev, [
            { header: d.title || "章节文档" },
            {
              label: "重命名",
              onClick: () => ST().openRenameModal({
                openModal,
                closeModal,
                title: "重命名章节文档",
                label: "输入新的文档标题：",
                value: d.title || "",
                onConfirm: (next) => { d.title = next; d.updatedAt = C().nowIso(); saveProject(); render(); notify("已重命名文档", "ok"); },
              }),
            },
            {
              label: "复制文档",
              onClick: () => {
                const cp = C().clone(d);
                cp.id = C().uid("doc");
                cp.title = `${d.title || "文档"} 副本`;
                cp.updatedAt = C().nowIso();
                const i = ch.docs.indexOf(d);
                ch.docs.splice(i >= 0 ? i + 1 : ch.docs.length, 0, cp);
                state.selectedChDocId = cp.id;
                saveProject();
                render();
                notify(`已复制为「${cp.title}」`, "ok");
              },
            },
            { sep: true },
            {
              label: "删除文档",
              danger: true,
              onClick: () => ST().openConfirmModal({
                openModal,
                closeModal,
                title: "删除章节文档",
                message: `确定删除章节文档「${d.title}」吗？可通过撤销恢复。`,
                confirmLabel: "删除",
                danger: true,
                onConfirm: () => {
                  ch.docs = (ch.docs || []).filter((x) => x.id !== d.id);
                  if (state.selectedChDocId === d.id) state.selectedChDocId = (ch.docs[0] && ch.docs[0].id) || "";
                  saveProject();
                  render();
                  notify("已删除章节文档", "ok");
                },
              }),
            },
          ], { anchorEl: it });
        });
        lSc.appendChild(it);
      });
    } else {
      const topShotBtns = el("div", "dr-row-nw");
      topShotBtns.style.cssText = "gap:6px;margin-bottom:8px;";
      const addSh = el("button", "dr-btn pri sm", "+ 新建片段");
      addSh.style.flex = "1";
      addSh.onclick = () => {
        const code = "S" + String(ch.shots.length + 1).padStart(2, "0");
        const ns = C().createEmptyShot({ code, order: ch.shots.length + 1, title: "" }, w.look);
        ch.shots.push(ns);
        state.selectedShotId = ns.id;
        saveProject();
        render();
      };
      const batchPvTopB = el("button", "dr-btn sm cyan", "批量预演");
      batchPvTopB.type = "button";
      batchPvTopB.title = "批量为本章所有分镜生成漫画分镜预演或 3D 白模预演";
      batchPvTopB.onclick = () => openBatchPrevizModal({ work: w, chapter: ch, shot: sh, effAssets, initialScope: "chapter" });
      topShotBtns.append(addSh, batchPvTopB);
      lSc.appendChild(topShotBtns);
      const batchVidBtns = el("div", "dr-row-nw");
      batchVidBtns.style.cssText = "gap:6px;margin-bottom:8px;";
      const batchGenPrevB = el("button", "dr-btn sm cyan", "批量生成预览");
      batchGenPrevB.type = "button";
      batchGenPrevB.style.flex = "1";
      batchGenPrevB.title = "汇总预览本章各片段最终编译结果与参数，并支持一键批量生成视频";
      batchGenPrevB.onclick = () => openBatchVideoGenPreviewModal(w, ch, effAssets);
      const batchCfgB = el("button", "dr-btn sm", "批量参数更改");
      batchCfgB.type = "button";
      batchCfgB.style.flex = "1";
      batchCfgB.title = "批量统一修改本章选定片段的模型、分辨率、画幅、时长、对轨音频参考等参数";
      batchCfgB.onclick = () => openBatchVideoConfigModal(w, ch);
      batchVidBtns.append(batchGenPrevB, batchCfgB);
      lSc.appendChild(batchVidBtns);
      const reviewPostBtns = el("div", "dr-row-nw");
      reviewPostBtns.style.cssText = "gap:6px;margin-bottom:8px;";
      const redoNeedCnt = (ch.shots || []).filter((s) => C().shotReviewMetaOf(s).autoSelectForBatch).length;
      const revAllBtn = el("button", "dr-btn sm" + (redoNeedCnt > 0 ? " wa" : ""), redoNeedCnt > 0 ? `审片总览 · ${redoNeedCnt} 待重做` : "审片总览");
      revAllBtn.id = "drChapterReviewBtn";
      revAllBtn.type = "button";
      revAllBtn.style.cssText = "flex:1;min-width:0;";
      revAllBtn.title = "查看/修改本章全部片段的审片评价与 0–5 重做建议等级（≥3 级在批量生成时自动勾选）";
      revAllBtn.onclick = () => openChapterReviewModal(w, ch, effAssets);
      const batchPostBtn = el("button", "dr-btn sm", "批量超分补帧");
      batchPostBtn.id = "drChapterBatchPostBtn";
      batchPostBtn.type = "button";
      batchPostBtn.style.cssText = "flex:1;min-width:0;";
      batchPostBtn.title = "一键打开批量超分 / 批量补帧窗口（弹窗顶部可切换模式，自动替换剪辑台对应片段）";
      batchPostBtn.onclick = () => {
        if (!ST() || typeof ST().openVideoLibBatchPostModal !== "function") {
          notify("批量超分补帧工具未就绪", "err");
          return;
        }
        const allVids = C().collectAllWorkAssets(w, { includeGenerated: true }).filter((e) => e && e.mediaDomain === "video");
        const chVids = allVids.filter((e) => e.chapterId === ch.id);
        const targetEntries = chVids.length ? chVids : allVids;
        const studioCtx = {
          state,
          project: w,
          chapter: ch,
          saveProject,
          saveProjectNow,
          rerender: render,
          notify,
          openModal,
          closeModal,
        };
        ST().openVideoLibBatchPostModal(studioCtx, "upscale", targetEntries, {
          batchMode: true,
          scopeLabel: chVids.length ? (ch.title || "本章视频") : "视频素材库",
        });
      };
      reviewPostBtns.append(revAllBtn, batchPostBtn);
      lSc.appendChild(reviewPostBtns);
      (ch.shots || []).forEach((s, shotIdx) => {
        const take = C().selectedTakeOf(s);
        const tp = (take && take.path) || (s.continuity && s.continuity.startFramePath) || "";
        const subCnt = Array.isArray(s.subShots) ? s.subShots.length : 1;
        const takeCnt = Array.isArray(s.takes) ? s.takes.length : 0;
        const item = el("div", "dr-shot-item" + (sh && sh.id === s.id ? " on" : ""));
        const th = el("div", "dr-shot-thumb");
        if (tp && /\.(png|jpe?g|webp|bmp|gif|avif|svg|mp4|mov|webm|mkv|avi|m4v)$/i.test(tp)) {
          const sName = `${s.code}${s.title ? " · " + s.title : ""}`;
          th.dataset.imgName = sName;
          th.title = sName;
          th.appendChild(createThumbImg(tp, { edge: 240, container: th, fallbackText: s.code }));
        } else {
          th.textContent = s.code;
        }
        const meta = el("div");
        meta.style.cssText = "flex:1;min-width:0;";
        const r1 = el("div", "dr-row dr-between");
        r1.append(el("span", "dr-mono", s.code));
        if (s.title) {
          const ttl = el("span", "dr-mu dr-ellip", s.title);
          ttl.style.cssText = "font-size:10.5px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";
          r1.appendChild(ttl);
        }
        const r2 = el("div", "dr-mu dr-mono");
        r2.style.cssText = "font-size:10.5px;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;";
        r2.textContent = `${s.durationSec}s · ${subCnt} 镜 · ${takeCnt} Take`;
        const sRev = C().shotReviewMetaOf(s);
        const revPill = el("span", sRev.reviewed ? `dr-review-pill lv-${sRev.redoLevel}` : "dr-review-pill is-empty", sRev.reviewed ? `${sRev.levelMeta.short}${sRev.promptChanged ? "·词改" : ""}` : "");
        revPill.dataset.drShotRevPill = "1";
        revPill.style.marginTop = "3px";
        if (!sRev.reviewed) revPill.style.display = "none";
        if (sRev.comment) revPill.title = sRev.comment;
        const genRow = el("div", "dr-shot-gen-row");
        genRow.dataset.drShotGenRow = "1";
        genRow.style.display = "none";
        meta.append(r1, r2, revPill, genRow);
        item.append(th, meta);
        ensureVideoGenListener();
        item.dataset.drShotGenItem = "1";
        item.dataset.drShotId = s.id;
        item.dataset.drWorkId = w.id;
        item.dataset.drShotCode = s.code || "";
        item.dataset.drIdleTitle = "";
        const itemJobs = findActiveVideoGenJobs(s.id, w.id);
        applyShotItemGenState(item, itemJobs);
        if (itemJobs.length > 0 && !_videoGenTimerId) {
          _videoGenTimerId = setInterval(syncVideoGenButtonsDom, 1000);
        }
        item.onclick = () => { state.selectedShotId = s.id; render(); };
        item.addEventListener("contextmenu", (ev) => {
          const isApproved = s.status === "approved";
          ST().openContextMenu(ev, [
            { header: `${s.code}${s.title ? " · " + s.title : ""}` },
            {
              label: "重命名标题",
              onClick: () => ST().openRenameModal({
                openModal,
                closeModal,
                title: "重命名片段标题",
                label: `为片段 ${s.code} 输入新标题：`,
                value: s.title || "",
                allowEmpty: true,
                onConfirm: (next) => { s.title = next; saveProject(); render(); notify("已更新片段标题", "ok"); },
              }),
            },
            {
              label: "修改编号",
              onClick: () => ST().openRenameModal({
                openModal,
                closeModal,
                title: "修改片段编号",
                label: "输入新的片段编号：",
                value: s.code || "",
                onConfirm: (next) => { s.code = next; saveProject(); render(); notify("已更新片段编号", "ok"); },
              }),
            },
            {
              label: isApproved ? "取消通过标记" : "标记为已通过",
              onClick: () => { s.status = isApproved ? "draft" : "approved"; saveProject(); render(); },
            },
            { sep: true },
            {
              label: "审片评价 / 修改等级…",
              onClick: () => { state.selectedShotId = s.id; openChapterReviewModal(w, ch, effAssets); },
            },
            {
              label: "审片通过 (0级)",
              onClick: () => { C().applyShotReview(s, { redoLevel: 0, source: "manual", promptChanged: false }); saveProject(); render(); },
            },
            {
              label: "建议重做 (3级)",
              onClick: () => { C().applyShotReview(s, { redoLevel: 3, source: "manual" }); saveProject(); render(); },
            },
            {
              label: "强烈建议重做 (5级)",
              onClick: () => { C().applyShotReview(s, { redoLevel: 5, source: "manual" }); saveProject(); render(); },
            },
            { sep: true },
            {
              label: "复制片段",
              onClick: () => {
                const cp = C().clone(s);
                cp.id = C().uid("shot");
                cp.code = `${s.code}_COPY`;
                cp.title = s.title ? `${s.title} 副本` : "副本";
                cp.status = "draft";
                if (Array.isArray(cp.subShots)) cp.subShots.forEach((ss) => { if (ss) ss.id = C().uid("sub"); });
                if (Array.isArray(cp.takes)) cp.takes.forEach((tk) => { if (tk) tk.id = C().uid("take"); });
                cp.selectedTakeId = (cp.takes && cp.takes[0] && cp.takes[0].id) || "";
                ch.shots.splice(shotIdx + 1, 0, cp);
                ch.shots.forEach((x, i) => { if (x) x.order = i + 1; });
                state.selectedShotId = cp.id;
                saveProject();
                render();
                notify(`已复制为 ${cp.code}`, "ok");
              },
            },
            {
              label: "上移",
              disabled: shotIdx === 0,
              onClick: () => {
                const tmp = ch.shots[shotIdx - 1];
                ch.shots[shotIdx - 1] = s;
                ch.shots[shotIdx] = tmp;
                ch.shots.forEach((x, i) => { if (x) x.order = i + 1; });
                saveProject();
                render();
              },
            },
            {
              label: "下移",
              disabled: shotIdx >= ch.shots.length - 1,
              onClick: () => {
                const tmp = ch.shots[shotIdx + 1];
                ch.shots[shotIdx + 1] = s;
                ch.shots[shotIdx] = tmp;
                ch.shots.forEach((x, i) => { if (x) x.order = i + 1; });
                saveProject();
                render();
              },
            },
            { sep: true },
            {
              label: "打开 3D 白模预演",
              onClick: () => {
                if (!window.MTDirectorPreviz || typeof window.MTDirectorPreviz.openPrevizModal !== "function") {
                  notify("3D 白模预演模块未加载", "err");
                  return;
                }
                window.MTDirectorPreviz.openPrevizModal({
                  work: w, chapter: ch, shot: s, startTimeSec: 0,
                  saveProject, rerender: render, notify, openModal, closeModal,
                });
              },
            },
            {
              label: "导入视频到该片段…",
              onClick: () => { void importShotVideosFromDisk(s, w, ch); },
            },
            tp ? { label: "预览主 Take / 首帧", onClick: () => { if (typeof openFilePeek === "function") openFilePeek(tp); } } : null,
            { sep: true },
            {
              label: "删除片段",
              danger: true,
              onClick: () => ST().openConfirmModal({
                openModal,
                closeModal,
                title: "删除片段",
                message: `确定删除片段「${s.code}${s.title ? " · " + s.title : ""}」吗？可通过撤销恢复。`,
                confirmLabel: "删除片段",
                danger: true,
                onConfirm: () => {
                  ch.shots = ch.shots.filter((x) => x.id !== s.id);
                  ch.shots.forEach((x, i) => { if (x) x.order = i + 1; });
                  if (state.selectedShotId === s.id) state.selectedShotId = (ch.shots[0] && ch.shots[0].id) || "";
                  saveProject();
                  render();
                  notify(`已删除片段 ${s.code}`, "ok");
                },
              }),
            },
          ], { anchorEl: item });
        });
        lSc.appendChild(item);
      });
    }
    left.appendChild(lSc);
    host.appendChild(left);

    // 中栏：章节文档编辑器 OR 分镜详情编辑器
    const mid = el("div", "dr-pn bg");
    if (state.chapterPanelMode === "docs") {
      const mPh = el("div", "dr-ph");
      mPh.appendChild(el("span", "dr-pt", `${ch.title} · 章节文档与剧本`));
      mid.appendChild(mPh);
      const mSc = el("div", "dr-scroll");
      mSc.dataset.drScroll = "ch-mid";
      const doc = (ch.docs || []).find((d) => d.id === state.selectedChDocId) || (ch.docs || [])[0] || null;
      if (doc) {
        mSc.appendChild(el("div", "dr-lbl", doc.title));
        const dEd = ST().createMarkdownEditor({
          value: doc.content || "",
          minHeight: 220,
          defaultMode: state.docEditMode || "rich",
          placeholder: "在此直接编辑章节文档（支持 Markdown，右上角可切换源码）…",
          project: w,
          notify,
          openModal,
          closeModal,
          onModeChange: (m) => { state.docEditMode = m; },
          onChange: (val) => { doc.content = val; doc.updatedAt = C().nowIso(); saveProject(true); },
        });
        mSc.appendChild(dEd.el);
      }
      const scLbl = el("div", "dr-lbl", "章节剧本（支持 场 1-1 / S01: / 角色：对白 自动拆镜）");
      scLbl.style.marginTop = "10px";
      mSc.appendChild(scLbl);
      const sEd = ST().createMarkdownEditor({
        value: ch.scriptText || "",
        minHeight: 260,
        defaultMode: state.scriptEditMode || "rich",
        placeholder: "在此编写章节剧本（默认 Markdown 编辑，右上角可切换源码）…",
        project: w,
        notify,
        openModal,
        closeModal,
        onModeChange: (m) => { state.scriptEditMode = m; },
        onChange: (val) => { ch.scriptText = val; saveProject(true); },
      });
      mSc.appendChild(sEd.el);
      mid.appendChild(mSc);
    } else if (!sh) {
      mid.appendChild(el("div", "dr-scroll", "请点击左侧「+ 新建片段」开始创作。"));
    } else {
      const mPh = el("div", "dr-ph");
      const codeInp = el("input", "dr-input sm dr-mono"); codeInp.value = sh.code; codeInp.style.width = "64px";
      codeInp.onchange = () => { sh.code = codeInp.value.trim() || sh.code; saveProject(); render(); };
      const titleInp = el("input", "dr-input sm"); titleInp.value = sh.title || ""; titleInp.placeholder = "片段标题"; titleInp.style.width = "160px";
      titleInp.onchange = () => { sh.title = titleInp.value; saveProject(); };
      const durInp = el("input", "dr-input sm dr-mono"); durInp.type = "number"; durInp.step = "0.5"; durInp.min = "0.5"; durInp.value = String(sh.durationSec); durInp.style.width = "60px";
      durInp.onchange = () => {
        sh.durationSec = Math.max(0.5, Number(durInp.value) || 4);
        if (sh.videoNode) sh.videoNode.duration = sh.durationSec;
        saveProject();
        render();
      };

      const stagePvB = el("button", "dr-btn sm cyan", "3D 白模预演");
      stagePvB.type = "button";
      stagePvB.title = "打开当前片段的 3D 白模预演（覆盖全部镜头，Sculta + Three.js）";
      stagePvB.onclick = () => {
        if (!window.MTDirectorPreviz || typeof window.MTDirectorPreviz.openPrevizModal !== "function") {
          notify("3D 白模预演模块未加载", "err");
          return;
        }
        window.MTDirectorPreviz.openPrevizModal({
          work: w, chapter: ch, shot: sh, startTimeSec: 0,
          saveProject, rerender: render, notify, openModal, closeModal,
        });
      };
      const sketchPvB = el("button", "dr-btn sm", "漫画预演");
      sketchPvB.type = "button";
      sketchPvB.title = "打开当前片段的漫画分镜预演板（Agent/生图绘制导演手绘分镜图）";
      sketchPvB.onclick = () => openSketchPrevizModal({ work: w, chapter: ch, shot: sh, effAssets });

      const genImgB = el("button", "dr-btn sm", "生首帧图");
      genImgB.onclick = async () => {
        if (!window.MTDirectorMcp || typeof window.MTDirectorMcp.execute !== "function") {
          notify("导演台执行桥未就绪", "err");
          return;
        }
        notify(`正在为 ${sh.code} 生成首帧图…`, "ok");
        const r = await window.MTDirectorMcp.execute("generate_shot_image", { workId: w.id, chapterId: ch.id, shotId: sh.id }, { fromUi: true });
        if (!r || !r.ok) { notify((r && r.error) || "生图失败", "err"); return; }
        notify(`${sh.code} 首帧图生成完成`, "ok");
        await reloadCurrentWork();
      };
      const prevVidB = el("button", "dr-btn pri sm dr-gen-preview-btn", "生成视频");
      prevVidB.type = "button";
      tagGenPreviewBtn(prevVidB, "inline", sh, w, "预览本次视频生成的全部配置参数、参考图与只读提示词并确认生成");
      prevVidB.onclick = () => openVideoGenPreviewModal(sh, w, ch, effAssets);
      const delShB = el("button", "dr-btn xs bad", "删");
      delShB.title = "删除该片段";
      delShB.onclick = () => {
        ch.shots = ch.shots.filter((x) => x.id !== sh.id);
        state.selectedShotId = (ch.shots[0] && ch.shots[0].id) || "";
        saveProject();
        render();
      };
      mPh.append(codeInp, titleInp, durInp, el("span", "dr-mu", "s"), el("div", "dr-spacer", ""), stagePvB, sketchPvB, genImgB, prevVidB, delShB);
      mid.appendChild(mPh);

      const mSc = el("div", "dr-scroll");
      mSc.dataset.drScroll = "ch-mid";
      if (!Array.isArray(sh.spec)) sh.spec = C().createDefaultSpecForShot(sh, null);
      if (!Array.isArray(sh.promptTargets)) sh.promptTargets = [];
      if (!Array.isArray(sh.subShots) || !sh.subShots.length) {
        sh.subShots = [C().createDefaultSubShot({ title: "分镜 1", durationSec: sh.durationSec, shotSize: sh.shotSize, cameraMove: sh.cameraMove, cameraAngle: sh.cameraAngle, focalLength: sh.focalLength, lighting: sh.lighting, description: sh.storyDesc || "" }, 0)];
      }
      if (!sh.previzStage) sh.previzStage = C().createDefaultPrevizStage({});

      const prefs = currentPrefs();
      const fillSelect = (sel, opts, curVal) => {
        const list = Array.isArray(opts) ? opts.slice() : [];
        const cv = String(curVal || "");
        if (cv && !list.includes(cv)) list.unshift(cv);
        list.forEach((v) => { const o = el("option", "", v); o.value = v; if (cv === v) o.selected = true; sel.appendChild(o); });
      };

      // 1. 通用分镜剧情（与模型不绑定，位于最上方）
      const l0 = el("div", "dr-layer-card dr-shot-plot-card");
      const l0Hd = el("div", "dr-layer-hd");
      const l0Left = el("div", "dr-row");
      l0Left.append(
        el("span", "dr-layer-badge", "通用分镜剧情"),
        el("span", "dr-mu", "与模型无关 · 整段剧情、节奏与核心动作（支持 @素材引用）"),
      );
      l0Hd.appendChild(l0Left);
      l0.append(l0Hd, renderShotDescEditor(sh, w, ch, effAssets));
      mSc.appendChild(l0);

      // 2. 片段内多镜头分镜拆解（大卡片 Grid，每个分镜独立时长/视角/焦段/光影/3D白模预演）
      const sumSubDur = C().round2(sh.subShots.reduce((acc, x) => acc + (Number(x && x.durationSec) || 0), 0));
      const l1 = el("div", "dr-layer-card");
      const l1Hd = el("div", "dr-layer-hd");
      const l1Left = el("div", "dr-row");
      l1Left.append(
        el("span", "dr-layer-badge", "分镜拆解"),
        el("span", "dr-mu dr-mono", `${sh.subShots.length} 镜 · 合计 ${sumSubDur}s / 片段 ${sh.durationSec}s`),
      );
      if (Math.abs(sumSubDur - Number(sh.durationSec || 0)) > 0.05) {
        const syncDurB = el("button", "dr-btn xs", `同步片段为 ${sumSubDur}s`);
        syncDurB.type = "button";
        syncDurB.onclick = () => {
          sh.durationSec = Math.max(0.5, sumSubDur);
          if (sh.videoNode) sh.videoNode.duration = sh.durationSec;
          saveProject();
          render();
        };
        l1Left.appendChild(syncDurB);
      }
      const l1Right = el("div", "dr-row-nw");
      const vocabB = el("button", "dr-btn xs", "⚙ 词库");
      vocabB.type = "button";
      vocabB.title = "自定义全局视角 / 焦段 / 光影（跨作品生效）";
      vocabB.onclick = openGlobalVocabModal;
      const addSubB = el("button", "dr-btn xs pri", "+ 添加分镜");
      addSubB.type = "button";
      addSubB.onclick = () => {
        const nextIdx = sh.subShots.length;
        sh.subShots.push(C().createDefaultSubShot({
          order: nextIdx + 1,
          title: `分镜 ${nextIdx + 1}`,
          durationSec: 2,
          cameraAngle: (prefs.cameraAngles && prefs.cameraAngles[0]) || "平视",
          focalLength: (prefs.focalLengths && prefs.focalLengths[2]) || (prefs.focalLengths && prefs.focalLengths[0]) || "50mm",
          lighting: (prefs.lightingPresets && prefs.lightingPresets[0]) || "自然柔和日光",
        }, nextIdx));
        saveProject();
        render();
      };
      l1Right.append(vocabB, addSubB);
      l1Hd.append(l1Left, l1Right);
      l1.appendChild(l1Hd);

      const subTimeline = C().computeSubShotTimeline(sh);
      const segPv = C().resolveSegmentPreviz(sh);
      const segPvBar = el("div", "dr-seg-previz-bar");
      const segPvLeft = el("div", "dr-row-nw");
      const segPvThumbPath = segPv.lastImagePath || segPv.scultaPngPath || "";
      if (segPvThumbPath) {
        const tbBox = el("div", "dr-subshot-pv-thumb");
        tbBox.dataset.imgName = `${sh.code} · 3D 白模预演`;
        tbBox.title = `${sh.code} · 3D 白模预演 · 点击右侧预览`;
        tbBox.appendChild(createThumbImg(segPvThumbPath, { edge: 160, container: tbBox, fallbackText: "3D" }));
        tbBox.onclick = () => { if (typeof openFilePeek === "function") openFilePeek(segPvThumbPath); };
        segPvLeft.appendChild(tbBox);
      }
      const segPvParts = Array.isArray(segPv.parts) ? segPv.parts.length : 0;
      const segPvKfs = Array.isArray(segPv.cameraTrack) ? segPv.cameraTrack.length : 0;
      const segStatus = [];
      if (segPvParts) segStatus.push(`已建模 ${segPvParts} 部件`);
      if (segPvKfs) segStatus.push(`${segPvKfs} 个机位关键帧`);
      if (segPv.lastImagePath) segStatus.push("已出图");
      if (segPv.lastVideoPath) segStatus.push("已出视频");
      const sketchDoneCnt = (sh.subShots || []).filter((x) => x && x.sketch && x.sketch.path).length;
      segPvLeft.append(
        el("span", "dr-mu", "预演："),
        el("span", segStatus.length ? "dr-chip ok" : "dr-chip", segStatus.length ? `3D · ${segStatus.join(" · ")}` : "3D · 未建白模"),
        el("span", sketchDoneCnt >= sh.subShots.length && sketchDoneCnt > 0 ? "dr-chip ok dr-mono" : "dr-chip dr-mono", `漫画 ${sketchDoneCnt}/${sh.subShots.length}`),
      );
      const segPvBtns = el("div", "dr-row-nw");
      const segPvOpenB = el("button", "dr-btn xs cyan", "3D 白模预演");
      segPvOpenB.type = "button";
      segPvOpenB.onclick = () => {
        if (!window.MTDirectorPreviz || typeof window.MTDirectorPreviz.openPrevizModal !== "function") {
          notify("3D 白模预演模块未加载", "err");
          return;
        }
        window.MTDirectorPreviz.openPrevizModal({
          work: w, chapter: ch, shot: sh, startTimeSec: 0,
          saveProject, rerender: render, notify, openModal, closeModal,
        });
      };
      const segSkOpenB = el("button", "dr-btn xs", "漫画分镜预演");
      segSkOpenB.type = "button";
      segSkOpenB.onclick = () => openSketchPrevizModal({ work: w, chapter: ch, shot: sh, effAssets });
      const segBatchB = el("button", "dr-btn xs", "批量预演");
      segBatchB.type = "button";
      segBatchB.onclick = () => openBatchPrevizModal({ work: w, chapter: ch, shot: sh, effAssets, initialScope: "chapter" });
      segPvBtns.append(segPvOpenB, segSkOpenB, segBatchB);
      segPvBar.append(segPvLeft, segPvBtns);
      l1.appendChild(segPvBar);

      const subGrid = el("div", "dr-subshot-grid");
      const subCardRefs = [];
      const subSegRefs = [];
      const syncSubShotHighlight = (activeId) => {
        state.highlightedSubShotId = activeId || "";
        subCardRefs.forEach((cEl, i) => {
          const sp = subTimeline.spans[i];
          cEl.classList.toggle("is-selected", !!(sp && sp.subShot && sp.subShot.id === state.highlightedSubShotId));
        });
        subSegRefs.forEach((sEl, i) => {
          const sp = subTimeline.spans[i];
          sEl.classList.toggle("is-selected", !!(sp && sp.subShot && sp.subShot.id === state.highlightedSubShotId));
        });
      };

      const openSubShotCtx = (ev, ss, idx, span, anchorEl) => {
        ST().openContextMenu(ev, [
          { header: `分镜 #${idx + 1}${ss.title ? " · " + ss.title : ""}` },
          {
            label: "重命名分镜标题",
            onClick: () => ST().openRenameModal({
              openModal,
              closeModal,
              title: "重命名分镜",
              label: `输入分镜 #${idx + 1} 的新标题：`,
              value: ss.title || "",
              onConfirm: (next) => { ss.title = next; saveProject(); render(); notify("已重命名分镜", "ok"); },
            }),
          },
          {
            label: "在 3D 预演中定位至此分镜",
            onClick: () => {
              if (!window.MTDirectorPreviz || typeof window.MTDirectorPreviz.openPrevizModal !== "function") {
                notify("3D 白模预演模块未加载", "err");
                return;
              }
              window.MTDirectorPreviz.openPrevizModal({
                work: w, chapter: ch, shot: sh, startTimeSec: span.startSec,
                saveProject, rerender: render, notify, openModal, closeModal,
              });
            },
          },
          {
            label: "漫画分镜预演",
            onClick: () => openSketchPrevizModal({ work: w, chapter: ch, shot: sh, effAssets, focusSubShotId: ss.id }),
          },
          {
            label: "复制分镜",
            onClick: () => {
              const cp = C().createDefaultSubShot(Object.assign({}, C().clone(ss), { id: undefined, title: (ss.title || `分镜 ${idx + 1}`) + " 副本" }), sh.subShots.length);
              sh.subShots.splice(idx + 1, 0, cp);
              saveProject();
              render();
              notify("已复制分镜", "ok");
            },
          },
          {
            label: "前移",
            disabled: idx === 0,
            onClick: () => {
              const tmp = sh.subShots[idx - 1]; sh.subShots[idx - 1] = ss; sh.subShots[idx] = tmp;
              saveProject(); render();
            },
          },
          {
            label: "后移",
            disabled: idx >= sh.subShots.length - 1,
            onClick: () => {
              const tmp = sh.subShots[idx + 1]; sh.subShots[idx + 1] = ss; sh.subShots[idx] = tmp;
              saveProject(); render();
            },
          },
          { sep: true },
          {
            label: "删除分镜",
            danger: true,
            disabled: sh.subShots.length <= 1,
            onClick: () => { sh.subShots.splice(idx, 1); saveProject(); render(); },
          },
        ], { anchorEl });
      };

      let dragFromIdx = -1;
      sh.subShots.forEach((ss, idx) => {
        ss.order = idx + 1;
        const span = subTimeline.spans[idx] || { startSec: 0, endSec: Number(ss.durationSec) || 2, durationSec: Number(ss.durationSec) || 2 };
        const card = el("div", "dr-subshot-card" + (state.highlightedSubShotId === ss.id ? " is-selected" : ""));
        card.dataset.subShotId = ss.id;
        subCardRefs.push(card);
        card.addEventListener("mouseenter", () => {
          if (subSegRefs[idx]) subSegRefs[idx].classList.add("is-hover");
        });
        card.addEventListener("mouseleave", () => {
          if (subSegRefs[idx]) subSegRefs[idx].classList.remove("is-hover");
        });
        card.addEventListener("click", (ev) => {
          if (ev.target && ev.target.closest && ev.target.closest("button,input,select,textarea")) return;
          syncSubShotHighlight(ss.id);
        });
        card.addEventListener("contextmenu", (ev) => {
          openSubShotCtx(ev, ss, idx, span, card);
        });
        // 支持直接拖拽分镜卡片调换顺序（避开输入框/按钮区域以保留文字选区）
        card.addEventListener("pointerdown", (ev) => {
          const hitInput = ev.target && ev.target.closest && ev.target.closest("input,textarea,select,button,[contenteditable]");
          card.draggable = !hitInput && sh.subShots.length > 1;
        });
        card.addEventListener("dragstart", (ev) => {
          if (!card.draggable) { ev.preventDefault(); return; }
          dragFromIdx = idx;
          card.classList.add("is-dragging");
          if (ev.dataTransfer) {
            ev.dataTransfer.effectAllowed = "move";
            try { ev.dataTransfer.setData("text/plain", String(idx)); } catch (_) {}
          }
        });
        card.addEventListener("dragover", (ev) => {
          if (dragFromIdx < 0 || dragFromIdx === idx) return;
          ev.preventDefault();
          if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
          card.classList.add("is-drop-target");
        });
        card.addEventListener("dragleave", () => {
          card.classList.remove("is-drop-target");
        });
        card.addEventListener("drop", (ev) => {
          card.classList.remove("is-drop-target");
          if (dragFromIdx < 0 || dragFromIdx === idx) return;
          ev.preventDefault();
          const moved = sh.subShots.splice(dragFromIdx, 1)[0];
          sh.subShots.splice(idx, 0, moved);
          sh.subShots.forEach((item, i) => { item.order = i + 1; });
          dragFromIdx = -1;
          saveProject();
          render();
        });
        card.addEventListener("dragend", () => {
          dragFromIdx = -1;
          card.draggable = false;
          subCardRefs.forEach((c) => { c.classList.remove("is-dragging", "is-drop-target"); });
        });

        const hd = el("div", "dr-subshot-hd");
        hd.title = sh.subShots.length > 1 ? "拖动卡片可调整分镜顺序（右键可复制/前移/后移）" : "";
        const ordChip = el("span", "dr-chip run dr-mono", `#${idx + 1}`);
        ordChip.title = sh.subShots.length > 1 ? "拖动卡片可调整分镜顺序" : "";
        hd.appendChild(ordChip);
        const tcChip = el("span", "dr-chip dr-mono", `${span.startSec.toFixed(1)}–${span.endSec.toFixed(1)}s`);
        tcChip.title = "在片段内的累计时间区间";
        hd.appendChild(tcChip);
        const stInp = el("input", "dr-input sm");
        stInp.style.cssText = "flex:1;min-width:80px;";
        stInp.placeholder = `分镜 ${idx + 1} 标题`;
        stInp.value = ss.title || "";
        stInp.onchange = () => { ss.title = stInp.value; saveProject(); };
        const dInp = el("input", "dr-input sm dr-mono");
        dInp.type = "number"; dInp.step = "0.5"; dInp.min = "0.5"; dInp.style.cssText = "flex:0 0 50px;width:50px;";
        dInp.value = String(ss.durationSec || 2);
        dInp.onchange = () => { ss.durationSec = Math.max(0.5, Number(dInp.value) || 2); saveProject(); render(); };

        const jumpPvB = el("button", "dr-btn xs cyan", "3D");
        jumpPvB.type = "button";
        jumpPvB.title = "在片段 3D 预演中跳转至此分镜";
        jumpPvB.onclick = () => {
          if (!window.MTDirectorPreviz || typeof window.MTDirectorPreviz.openPrevizModal !== "function") {
            notify("3D 白模预演模块未加载", "err");
            return;
          }
          window.MTDirectorPreviz.openPrevizModal({
            work: w, chapter: ch, shot: sh, startTimeSec: span.startSec,
            saveProject, rerender: render, notify, openModal, closeModal,
          });
        };
        const jumpSkB = el("button", "dr-btn xs", "漫");
        jumpSkB.type = "button";
        jumpSkB.title = "打开此分镜的漫画分镜预演（手绘图示）";
        jumpSkB.onclick = () => openSketchPrevizModal({ work: w, chapter: ch, shot: sh, effAssets, focusSubShotId: ss.id });
        const openCamStudioModal = () => {
          if (!window.MTDirectorCameraModal || typeof window.MTDirectorCameraModal.open !== "function") {
            notify("相机可视化预览模块尚未就绪", "warn");
            return;
          }
          window.MTDirectorCameraModal.open({
            title: `${sh.code || ""} · ${ss.title || `分镜 ${idx + 1}`}`.trim(),
            value: {
              shotSize: ss.shotSize || "fs",
              cameraMove: ss.cameraMove || "static",
              cameraAngle: ss.cameraAngle || "平视",
              focalLength: ss.focalLength || "35mm",
              lighting: ss.lighting || "自然柔和日光",
            },
            prefs,
            onApply: (next) => {
              if (!next) return;
              ss.shotSize = next.shotSize;
              ss.cameraMove = next.cameraMove;
              ss.cameraAngle = next.cameraAngle;
              ss.focalLength = next.focalLength;
              ss.lighting = next.lighting;
              saveProject();
              render();
              notify(`已更新分镜 #${idx + 1} 相机参数`, "ok");
            },
          });
        };
        const rmB = el("button", "dr-btn xs bad", "✕");
        rmB.type = "button"; rmB.disabled = sh.subShots.length <= 1; rmB.title = "删除该分镜";
        rmB.onclick = () => { sh.subShots.splice(idx, 1); saveProject(); render(); };
        hd.append(stInp, dInp, el("span", "dr-mu", "s"), jumpPvB, jumpSkB, rmB);
        card.appendChild(hd);

        // 分镜独立摄影参数（景别 / 运镜 / 视角 / 焦段 / 光影）
        const attrs = el("div", "dr-subshot-attrs");
        const mkAttr = (lbl, sel) => {
          const box = el("label", "dr-subshot-attr");
          box.append(el("span", "dr-mu", lbl), sel);
          return box;
        };
        const szSel = el("select", "dr-select sm");
        C().SHOT_SIZES.forEach((s) => { const o = el("option", "", s.label); o.value = s.id; if (ss.shotSize === s.id) o.selected = true; szSel.appendChild(o); });
        szSel.onchange = () => { ss.shotSize = szSel.value; saveProject(); };
        const mvSel = el("select", "dr-select sm");
        C().CAMERA_MOVES.forEach((m) => { const o = el("option", "", m.label); o.value = m.id; if (ss.cameraMove === m.id) o.selected = true; mvSel.appendChild(o); });
        mvSel.onchange = () => { ss.cameraMove = mvSel.value; saveProject(); };
        const angSel = el("select", "dr-select sm");
        fillSelect(angSel, prefs.cameraAngles, ss.cameraAngle || "平视");
        angSel.onchange = () => { ss.cameraAngle = angSel.value; saveProject(); };
        const focSel = el("select", "dr-select sm");
        fillSelect(focSel, prefs.focalLengths, ss.focalLength || "50mm");
        focSel.onchange = () => { ss.focalLength = focSel.value; saveProject(); };
        const ltSel = el("select", "dr-select sm");
        fillSelect(ltSel, prefs.lightingPresets, ss.lighting || "自然柔和日光");
        ltSel.onchange = () => { ss.lighting = ltSel.value; saveProject(); };
        const camOpenBtn = el("button", "dr-btn xs dr-cam-open-btn", "相机可视化预览");
        camOpenBtn.type = "button";
        camOpenBtn.title = "在 1:1 木质假人摄影棚中可视化预览景别、视角、焦段、运镜与光影";
        camOpenBtn.onclick = openCamStudioModal;
        attrs.append(
          mkAttr("景别", szSel),
          mkAttr("运镜", mvSel),
          mkAttr("视角", angSel),
          mkAttr("焦段", focSel),
          mkAttr("光影", ltSel),
          camOpenBtn,
        );
        card.appendChild(attrs);

        // 分镜描述编辑（带语法上色、@联想与 Hover）
        card.appendChild(renderSubShotCardEditor(ss, sh, w, ch, effAssets));
        if (ss.sketch && ss.sketch.path) {
          const skStrip = el("div", "dr-subshot-sketch-strip");
          const skTb = el("div", "dr-subshot-sketch-thumb");
          bindFileDrag(skTb, ss.sketch.path, { source: "subshot-sketch" });
          skTb.dataset.drPeekTrigger = "1";
          skTb.dataset.imgName = `${sh.code} · 分镜 #${idx + 1} 漫画预演`;
          skTb.appendChild(createThumbImg(ss.sketch.path, { edge: 200, container: skTb, fallbackText: "漫" }));
          skTb.onclick = () => {
            const skSubs = (sh.subShots || []).filter((x) => x && x.sketch && x.sketch.path);
            const skItems = skSubs.map((x) => {
              const oi = (sh.subShots || []).indexOf(x) + 1;
              return {
                id: x.id,
                path: x.sketch.path,
                name: `${sh.code} · 分镜 #${oi}${x.title ? " · " + x.title : ""}`,
                mediaType: "image",
                isPrimary: !!(sh.continuity && sh.continuity.startFramePath === x.sketch.path),
                primaryLabel: "设为首帧",
                promptInfo: x.sketch.prompt ? { prompt: x.sketch.prompt, model: x.sketch.model || "", source: "漫画分镜预演" } : null,
                onSetPrimary: () => {
                  sh.continuity = Object.assign({}, sh.continuity, { startFramePath: x.sketch.path });
                  saveProject();
                  notify(`已将分镜 #${oi} 漫画预演设为首帧`, "ok");
                  return true;
                },
                onDelete: () => {
                  x.sketch.path = "";
                  saveProject();
                  render();
                  return true;
                },
                deleteLabel: "清除分镜图",
              };
            });
            const sIdx = Math.max(0, skItems.findIndex((x) => x.id === ss.id));
            if (ST() && typeof ST().peekMediaFile === "function") ST().peekMediaFile(ss.sketch.path, w, notify, { items: skItems, index: sIdx });
            else if (typeof openFilePeek === "function") openFilePeek(ss.sketch.path, { promptInfo: ss.sketch.prompt ? { prompt: ss.sketch.prompt, model: ss.sketch.model || "", source: "漫画分镜预演" } : null });
          };
          const skInfo = el("div", "dr-row");
          skInfo.style.flex = "1";
          const stMeta = (C().SKETCH_STYLES || []).find((s) => s.id === ss.sketch.style);
          skInfo.appendChild(el("span", "dr-chip ok", stMeta ? stMeta.label : "漫画预演"));
          const skOpenB = el("button", "dr-btn xs", "重绘/管理");
          skOpenB.type = "button";
          skOpenB.onclick = () => openSketchPrevizModal({ work: w, chapter: ch, shot: sh, effAssets, focusSubShotId: ss.id });
          const skFfB = el("button", "dr-btn xs", "设首帧");
          skFfB.type = "button";
          skFfB.onclick = () => {
            sh.continuity = Object.assign({}, sh.continuity, { startFramePath: ss.sketch.path });
            saveProject();
            notify(`已将分镜 #${idx + 1} 漫画预演设为首帧`, "ok");
          };
          skStrip.append(skTb, skInfo, skOpenB, skFfB);
          card.appendChild(skStrip);
        }
        subGrid.appendChild(card);
      });
      l1.appendChild(subGrid);

      // 分镜时间条（置于分镜拆解区，与上方分镜卡双向 Hover / 点击高亮联动）
      const tbarWrap = el("div", "dr-subshot-tbar");
      const fpsVal = Number(w.look && w.look.fps) || 24;
      const tbarHd = el("div", "dr-row dr-between");
      tbarHd.append(
        el("span", "dr-mu", `分镜时间条 · ${subTimeline.spans.length} 镜 · 合计 ${subTimeline.totalDurationSec.toFixed(1)}s (${Math.round(subTimeline.totalDurationSec * fpsVal)}f @ ${fpsVal}fps)`),
        el("span", "dr-mu", "点击时间段高亮对应分镜，悬停双向联动"),
      );
      const tbarTrack = el("div", "dr-subshot-tbar-track");
      subTimeline.spans.forEach((sp, idx) => {
        const ss = sp.subShot;
        const segEl = el("button", "dr-subshot-tseg" + (state.highlightedSubShotId === ss.id ? " is-selected" : ""));
        segEl.type = "button";
        segEl.style.flexGrow = String(Math.max(0.5, sp.durationSec));
        segEl.style.flexBasis = "0";
        segEl.title = `#${sp.order} ${ss.title || ""} (${sp.startSec.toFixed(1)}–${sp.endSec.toFixed(1)}s / ${sp.durationSec.toFixed(1)}s)`;
        segEl.textContent = `#${sp.order} ${sp.durationSec.toFixed(1)}s`;
        subSegRefs.push(segEl);
        segEl.addEventListener("mouseenter", () => {
          if (subCardRefs[idx]) subCardRefs[idx].classList.add("is-hover");
        });
        segEl.addEventListener("mouseleave", () => {
          if (subCardRefs[idx]) subCardRefs[idx].classList.remove("is-hover");
        });
        segEl.addEventListener("click", () => {
          syncSubShotHighlight(ss.id);
          if (subCardRefs[idx] && typeof subCardRefs[idx].scrollIntoView === "function") {
            subCardRefs[idx].scrollIntoView({ behavior: "smooth", block: "nearest" });
          }
        });
        segEl.addEventListener("contextmenu", (ev) => {
          openSubShotCtx(ev, ss, idx, sp, segEl);
        });
        tbarTrack.appendChild(segEl);
      });
      tbarWrap.append(tbarHd, tbarTrack);
      l1.appendChild(tbarWrap);
      mSc.appendChild(l1);

      // 3. 视频生成（配置前置，与模型选择及提示词合并在同一张卡片）
      const l2 = el("div", "dr-layer-card dr-vidgen-card");
      l2.appendChild(renderVideoNodeConfig(sh, {
        work: w,
        chapter: ch,
        effAssets,
        embedded: true,
        showNegative: false,
        onPreview: () => openVideoGenPreviewModal(sh, w, ch, effAssets),
      }));
      const l2Hd = el("div", "dr-layer-hd");
      const l2Left = el("div", "dr-row");
      l2Left.append(el("span", "dr-layer-badge l2", "模型提示词（按品牌）"));
      const workBrandId = typeof C().resolveWorkTargetVideoBrand === "function" ? C().resolveWorkTargetVideoBrand(w) : "";
      if (workBrandId) {
        const wbm = C().brandMetaOf(workBrandId, "video");
        l2Left.appendChild(el("span", "dr-chip ok", `作品目标：${wbm.label}`));
      }
      l2Left.appendChild(el("span", "dr-mu", "支持同一剧情绑定多品牌 · 同类型共用"));
      l2Hd.appendChild(l2Left);
      l2.appendChild(l2Hd);

      const engBrandId = typeof C().resolveShotDesiredBrand === "function"
        ? C().resolveShotDesiredBrand(sh, w)
        : (typeof C().brandOfModel === "function"
          ? C().brandOfModel(sh.videoNode && sh.videoNode.model, sh.videoNode && sh.videoNode.providerId, "video")
          : "generic");
      const compat = typeof C().resolvePromptForBrand === "function"
        ? C().resolvePromptForBrand(sh, engBrandId, "video")
        : null;
      if (!sh.activePromptTargetId || !sh.promptTargets.some((t) => t.targetId === sh.activePromptTargetId)) {
        sh.activePromptTargetId = (compat && compat.target && compat.target.targetId)
          || (sh.promptTargets[0] && sh.promptTargets[0].targetId)
          || "";
      }
      if (compat && compat.desiredBrand) {
        const cb = el("div", "dr-brand-compat " + (compat.status === "exact" ? "is-exact" : compat.status === "shared" ? "is-shared" : "is-warn"));
        const msg = compat.status === "exact"
          ? `✓ 目标品牌「${compat.desiredBrand.label}」已绑定专属提示词`
          : compat.status === "shared"
            ? `⇄ 目标品牌「${compat.desiredBrand.label}」共用同类型提示词（来自 ${compat.sharedFromBrand.label} · ${compat.familyLabel}）`
            : `⚠ 目标品牌「${compat.desiredBrand.label}」尚未绑定兼容提示词，可新增绑定并由 Agent 或本地 AI 编写`;
        cb.appendChild(el("span", "", msg));
        if (compat.status !== "exact") {
          const addBrandB = el("button", "dr-btn xs" + (compat.status === "needs_regen" ? " pri" : ""), compat.status === "shared" ? "单独定制" : `+ 绑定「${compat.desiredBrand.label}」品牌`);
          addBrandB.type = "button";
          addBrandB.onclick = () => {
            const hit = {
              id: "pt_" + compat.desiredBrand.id + "_" + Date.now().toString(36).slice(-3),
              targetId: compat.desiredBrand.id,
              label: compat.desiredBrand.label,
              category: "video",
              prompt: "",
              negativePrompt: "",
              params: "",
              source: "manual",
              updatedAt: C().nowIso(),
            };
            sh.promptTargets.push(hit);
            sh.activePromptTargetId = hit.targetId;
            saveProject();
            render();
            notify(`已添加品牌「${compat.desiredBrand.label}」，可派发 Agent 或调用本地 AI 编写`, "ok");
          };
          cb.appendChild(addBrandB);
        }
        l2.appendChild(cb);
      }

      const activeShotTarget = sh.promptTargets.find((t) => t.targetId === sh.activePromptTargetId) || null;
      l2.appendChild(ST().renderPromptTargetsBar({
        targets: sh.promptTargets,
        catalog: C().SHOT_PROMPT_TARGETS,
        activeTargetId: sh.activePromptTargetId,
        entityLabel: "视频生成模型",
        notify,
        openModal,
        closeModal,
        onSelect: (tid) => {
          const hit = sh.promptTargets.find((t) => t.targetId === tid);
          sh.activePromptTargetId = tid;
          if (hit && hit.category === "video") {
            sh.promptText = hit.prompt;
            sh.visualPrompt = hit.prompt;
            if (["kling45", "h3", "seedance", "veo", "generic"].includes(hit.targetId)) sh.promptFormat = hit.targetId;
          }
          saveProject(true);
          render();
        },
        onRename: (t, nextLabel) => {
          t.label = nextLabel;
          t.updatedAt = C().nowIso();
          saveProject();
          render();
          notify("已重命名模型", "ok");
        },
        onAdd: ({ targetId, label, category }) => {
          let hit = sh.promptTargets.find((t) => t.targetId === targetId);
          if (!hit) {
            hit = { id: "pt_" + targetId + "_" + Date.now().toString(36).slice(-3), targetId, label, category, prompt: "", negativePrompt: "", params: "", source: "manual", updatedAt: C().nowIso() };
            sh.promptTargets.push(hit);
          }
          sh.activePromptTargetId = hit.targetId;
          if (hit.category === "video") {
            sh.promptText = hit.prompt;
            sh.visualPrompt = hit.prompt;
            if (["kling45", "h3", "seedance", "veo", "generic"].includes(hit.targetId)) sh.promptFormat = hit.targetId;
          }
          saveProject();
          render();
        },
        onDelete: (t) => {
          sh.promptTargets = sh.promptTargets.filter((x) => x.targetId !== t.targetId);
          sh.activePromptTargetId = (sh.promptTargets[0] && sh.promptTargets[0].targetId) || "";
          saveProject();
          render();
        },
        onLocalAgent: (t) => {
          const msg = C().buildTargetPromptMcpPrompt({ entityType: "shot", work: w, chapter: ch, shot: sh, target: t, effAssets });
          if (typeof agentSessionSend === "function") { agentSessionSend(msg); notify(`已派发给本地 Agent 生成 ${t.label} 提示词`, "ok"); }
          else if (ST() && ST().showMcpPromptPopover) ST().showMcpPromptPopover({ title: `${t.label} MCP 指令`, text: msg, badge: "未检测到活跃本地会话 · 已自动复制", notify });
          else if (typeof appClipboardWrite === "function") { appClipboardWrite(msg); notify(`未检测到活跃本地会话，已复制 ${t.label} MCP 指令`, "warn"); }
        },
        onMcpGenerate: (t) => {
          const msg = C().buildTargetPromptMcpPrompt({ entityType: "shot", work: w, chapter: ch, shot: sh, target: t, effAssets });
          if (ST() && ST().showMcpPromptPopover) ST().showMcpPromptPopover({ title: `${t.label} · MCP 提示词`, text: msg, notify });
          else if (typeof appClipboardWrite === "function") { appClipboardWrite(msg); notify(`已生成并复制 ${t.label} 的第三方 Agent MCP 提示词`, "ok"); }
          else { notify("剪贴板不可用，未能复制提示词", "warn"); }
        },
      }));

      if (activeShotTarget && activeShotTarget.category === "image") {
        const imgPeWrap = el("div", "dr-pe-wrap");
        const imgStage = el("div", "dr-pe-stage");
        imgStage.style.minHeight = "120px";
        const imgHl = el("div", "dr-pe-hl");
        const pta = document.createElement("textarea");
        pta.className = "dr-pe-ta";
        pta.spellcheck = false;
        pta.value = activeShotTarget.prompt || "";
        pta.placeholder = `输入针对 ${activeShotTarget.label} 的首帧提示词（支持 @引用 高亮与预览）…`;
        imgHl.innerHTML = buildHighlightedHtml(pta.value, effAssets, sh, ch);
        pta.addEventListener("scroll", () => { imgHl.scrollTop = pta.scrollTop; imgHl.scrollLeft = pta.scrollLeft; hideAcPop(); });
        const commitImgPrompt = (v) => { activeShotTarget.prompt = v; activeShotTarget.source = "manual"; activeShotTarget.updatedAt = C().nowIso(); };
        pta.addEventListener("input", () => {
          commitImgPrompt(pta.value);
          imgHl.innerHTML = buildHighlightedHtml(pta.value, effAssets, sh, ch);
          saveProject(true);
          const pos = pta.selectionStart || 0;
          const m = pta.value.slice(0, pos).match(/@([^\s@]{0,48})$/);
          if (m) showAcPop(pta, m[1], effAssets, sh, commitImgPrompt);
          else hideAcPop();
        });
        pta.addEventListener("blur", () => { setTimeout(hideAcPop, 180); });
        pta.addEventListener("keydown", (e) => {
          handleAcPopKeydown(e, pta, sh, commitImgPrompt);
        });
        bindPromptRefHover(pta, imgHl, effAssets, sh, ch);
        imgStage.append(imgHl, pta);
        imgPeWrap.appendChild(imgStage);
        const nta = ST() && ST().createAutoTextarea
          ? ST().createAutoTextarea("dr-textarea sm dr-auto-ta", { rows: 2, value: activeShotTarget.negativePrompt || "", placeholder: "反向提示词（可选）" })
          : el("textarea", "dr-textarea sm dr-auto-ta");
        nta.rows = 2;
        nta.value = activeShotTarget.negativePrompt || "";
        nta.placeholder = "反向提示词（可选）";
        nta.oninput = () => { activeShotTarget.negativePrompt = nta.value; saveProject(true); };
        l2.append(imgPeWrap, nta);
        if (C().brandSupportsInlineParams(activeShotTarget.targetId, "image")) {
          const cleanP = C().formatBrandParamsText(activeShotTarget.params, activeShotTarget.targetId);
          if (cleanP !== activeShotTarget.params) activeShotTarget.params = cleanP;
          const phTxt = /midjourney|\bmj\b/i.test(activeShotTarget.targetId)
            ? "模型参数（如 --ar 16:9 --v 6.1）"
            : /\bsd/i.test(activeShotTarget.targetId)
              ? "模型参数（如 steps=30 cfg=7）"
              : "自定义品牌参数（可选）";
          const parInp = ST() && ST().createAutoTextarea
            ? ST().createAutoTextarea("dr-textarea sm dr-mono dr-auto-ta", { rows: 2, value: cleanP, placeholder: phTxt })
            : el("textarea", "dr-textarea sm dr-mono dr-auto-ta");
          parInp.rows = 2;
          parInp.value = cleanP;
          parInp.placeholder = phTxt;
          parInp.oninput = () => { activeShotTarget.params = parInp.value; saveProject(true); };
          l2.appendChild(parInp);
        }
      } else {
        if (!activeShotTarget) {
          l2.appendChild(el("div", "dr-mu", "点击上方「+ 添加视频生成模型」或绑定作品目标品牌；同一片段剧情支持同时绑定多个品牌提示词。"));
        }
        if (activeShotTarget || String(sh.promptText || "").trim()) {
          const pe = renderPromptEditor(sh, w, ch, effAssets, activeShotTarget);
          l2.appendChild(pe);
          l2.appendChild(renderVideoNegativePromptField(sh, { marginTop: "4px" }));
          if (activeShotTarget && activeShotTarget.category === "video" && C().brandSupportsInlineParams(activeShotTarget.targetId, "video")) {
            const cleanP = C().formatBrandParamsText(activeShotTarget.params, activeShotTarget.targetId);
            if (cleanP !== activeShotTarget.params) activeShotTarget.params = cleanP;
            const parInp = ST() && ST().createAutoTextarea
              ? ST().createAutoTextarea("dr-textarea sm dr-mono dr-auto-ta", { rows: 1, value: cleanP, placeholder: "自定义品牌参数（可选）" })
              : el("textarea", "dr-textarea sm dr-mono dr-auto-ta");
            parInp.rows = 1;
            parInp.value = cleanP;
            parInp.placeholder = "自定义品牌参数（可选）";
            parInp.oninput = () => { activeShotTarget.params = parInp.value; saveProject(true); };
            l2.appendChild(parInp);
          }
        } else {
          l2.appendChild(renderVideoNegativePromptField(sh, { marginTop: "4px" }));
        }
      }
      mSc.appendChild(l2);

      // Take 选片区（视频下方仅留「超分」「补帧」两颗状态按钮，其余操作走点击/右键菜单）
      const tkSec = el("div", "dr-sec");
      tkSec.style.marginTop = "12px";
      if (!sh.postProcess || typeof sh.postProcess !== "object") {
        sh.postProcess = { upscaleScale: 2, upscaleTargetLongSide: 1920, upscaleModel: "", interpMultiplier: 2, useCloudCompute: false };
      }

      const tkHdr = el("div", "dr-take-sec-hdr");
      const tkTitle = el("div", "dr-lbl", "候选 Takes (0)");
      const impVidB = el("button", "dr-btn xs cyan", "+ 导入视频");
      impVidB.type = "button";
      impVidB.title = "从本地导入其他渠道生成或现成的视频作为候选 Take（支持多选，自动独立拷贝至作品目录并入轨）";
      impVidB.onclick = () => { void importShotVideosFromDisk(sh, w, ch); };
      tkHdr.append(tkTitle, impVidB);
      tkSec.appendChild(tkHdr);

      tkSec.addEventListener("dragover", (e) => {
        if (E() && typeof E().isInternalFileDragActive === "function" && E().isInternalFileDragActive()) return;
        if (e.dataTransfer && e.dataTransfer.types && Array.from(e.dataTransfer.types).includes("Files")) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          tkSec.classList.add("dr-drop-active");
        }
      });
      tkSec.addEventListener("dragleave", (e) => {
        if (!e.relatedTarget || !tkSec.contains(e.relatedTarget)) {
          tkSec.classList.remove("dr-drop-active");
        }
      });
      tkSec.addEventListener("drop", (e) => {
        tkSec.classList.remove("dr-drop-active");
        if (E() && typeof E().isInternalFileDragActive === "function" && E().isInternalFileDragActive()) return;
        const files = e.dataTransfer && e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
        if (!files.length) return;
        e.preventDefault();
        e.stopPropagation();
        const paths = files
          .map((f) => {
            try {
              if (api() && typeof api().getPathForFile === "function") return api().getPathForFile(f);
            } catch (_) {}
            return (f && f.path) || "";
          })
          .filter(Boolean);
        void importShotVideosFromPaths(sh, w, ch, paths);
      });

      if (!(sh.takes || []).length) {
        tkSec.appendChild(el("div", "dr-mu", "暂无生成结果，可点击上方「生首帧图」「生成视频」，点击右上角「+ 导入视频」，或直接拖入本地视频文件。"));
      } else {
        const strip = el("div", "dr-take-strip");
        strip.dataset.drScroll = "shot-takes";
        if (!state.takeFamilyView || typeof state.takeFamilyView !== "object") state.takeFamilyView = {};
        const takeById = new Map((sh.takes || []).map((t) => [t.id, t]));
        const families = C().groupShotTakesIntoFamilies
          ? C().groupShotTakesIntoFamilies(sh.takes, sh.selectedTakeId)
          : (sh.takes || []).map((t) => ({
              key: t.id,
              isVideo: t.kind === "video" || /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(String(t.path || "")),
              rootTake: t,
              defaultTake: t,
              hasSelected: t.id === sh.selectedTakeId,
              hasHd: false,
              versions: [{ take: t, path: t.path, label: "原片", isHd: false, isLatestHd: false, isOriginal: true }],
            }));
        tkTitle.textContent = `候选 Takes (${families.length})`;
        const studioCtx = {
          state,
          project: w,
          chapter: ch,
          saveProject,
          saveProjectNow,
          rerender: render,
          notify,
          openModal,
          closeModal,
        };
        families.forEach((fam) => {
          const pickedId = state.takeFamilyView[fam.key] || "";
          const pickedVer = pickedId ? fam.versions.find((v) => v.take && v.take.id === pickedId) : null;
          const activeVer = pickedVer || fam.versions.find((v) => v.take && v.take.id === (fam.defaultTake && fam.defaultTake.id)) || fam.versions[0];
          const tk = activeVer.take;
          const isSel = tk.id === sh.selectedTakeId;
          const famHasUp = fam.versions.some((v) => v && ((Number(v.upscaleCount) || 0) > 0 || (Number(v.upscaleFactor) || 1) > 1 || String((v.take && v.take.stage) || "").toLowerCase().includes("upscaled")));
          const famUpFac = Math.max(1, ...fam.versions.map((v) => Number(v && v.upscaleFactor) || 1));
          const famHasIp = fam.versions.some((v) => v && ((Number(v.interpCount) || 0) > 0 || (Number(v.interpMultiplier) || 1) > 1 || String((v.take && v.take.stage) || "").toLowerCase().includes("interp")));
          const famFps = Math.max(0, ...fam.versions.map((v) => Number(v && v.fps) || 0));
          const famIpMult = Math.max(1, ...fam.versions.map((v) => Number(v && v.interpMultiplier) || 1));
          const openPostCfgModal = (opKind) => {
            const normP = String(tk.path || "").replace(/\\/g, "/").toLowerCase().trim();
            const takeEnt = {
              key: `gen:${sh.id}:${normP}`,
              scope: "generated",
              mediaDomain: "video",
              chapterId: ch.id,
              chapterIndex: Number(ch.index) || 1,
              chapterTitle: String(ch.title || ""),
              shotId: sh.id,
              shotCode: sh.code || "",
              takeId: tk.id,
              takeSuffix: tk.suffix || "1#",
              takeStage: tk.stage || "",
              postProcess: tk.postProcess || null,
              asset: {
                id: `gen_${sh.id}_${tk.id}`,
                name: `${sh.code} · ${(fam.rootTake && fam.rootTake.suffix) || tk.suffix || "1#"}`,
                kind: "video",
                mediaPath: tk.path,
                videoPostMeta: C().normalizeVideoPostMeta(tk.postProcess),
              },
            };
            if (ST() && typeof ST().openVideoLibBatchPostModal === "function") {
              ST().openVideoLibBatchPostModal(studioCtx, opKind, [takeEnt], {
                singleMode: true,
                titlePrefix: `${sh.code} · ${(fam.rootTake && fam.rootTake.suffix) || tk.suffix || "1#"}`,
                onItemDone: () => {
                  if (state.takeFamilyView) delete state.takeFamilyView[fam.key];
                },
              });
            }
          };
          const peekVers = fam.isVideo && fam.versions.length > 1
            ? fam.versions.map((v) => ({
                path: v.path,
                label: v.label,
                isHd: v.isHd,
                isLatestHd: v.isLatestHd,
                isOriginal: v.isOriginal,
                upscaleFactor: v.upscaleFactor,
                upscaleCount: v.upscaleCount,
                interpCount: v.interpCount,
                fps: v.fps,
                width: v.width,
                height: v.height,
              }))
            : null;
          const card = el("div", "dr-take-card" + (isSel || fam.hasSelected ? " selected" : ""));
          if (tk.path) bindFileDrag(card, () => tk.path, { source: "take-card" });
          const med = el("div", "dr-take-media");
          if (tk.path) {
            const isVid = /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(tk.path);
            const tkName = `${sh.code} · ${activeVer.label}${tk.suffix ? " (" + tk.suffix + ")" : ""}`;
            med.dataset.drPeekTrigger = "1";
            med.dataset.imgName = tkName;
            med.style.cursor = "pointer";
            med.title = `${tkName} · 点击居中预览${peekVers ? "（可切换高清/原版）" : ""}`;
            med.appendChild(createThumbImg(tk.path, { edge: 360, container: med, fallbackText: tk.suffix || (isVid ? "视频" : "图") }));
            if (isVid) med.appendChild(el("span", "dr-take-play-badge", "▶"));
            const tkPrompt = String(tk.prompt || sh.promptText || "").trim();
            const tkPInfo = tkPrompt ? { prompt: tkPrompt, negativePrompt: String(sh.negativePrompt || "").trim(), model: String(tk.model || "").trim(), source: tk.prompt ? "Take 提示词" : "片段提示词" } : null;
            const buildTakePreviewOpts = () => {
              const takeItems = families.map((f2) => {
                const pid2 = state.takeFamilyView[f2.key] || "";
                const pv2 = pid2 ? f2.versions.find((v) => v.take && v.take.id === pid2) : null;
                const av2 = pv2 || f2.versions.find((v) => v.take && v.take.id === (f2.defaultTake && f2.defaultTake.id)) || f2.versions[0];
                const t2 = av2 && av2.take;
                if (!t2 || !t2.path) return null;
                const tp2 = String(t2.prompt || sh.promptText || "").trim();
                return {
                  id: t2.id,
                  path: t2.path,
                  name: `${sh.code} · ${av2.label}${t2.suffix ? " (" + t2.suffix + ")" : ""}`,
                  mediaType: /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(t2.path) ? "video" : /\.(mp3|wav|ogg|flac|aac|m4a)$/i.test(t2.path) ? "audio" : "image",
                  isPrimary: t2.id === sh.selectedTakeId || !!f2.hasSelected,
                  primaryLabel: "设为采用",
                  versions: f2.isVideo && f2.versions.length > 1 ? f2.versions : null,
                  promptInfo: tp2 ? { prompt: tp2, negativePrompt: String(sh.negativePrompt || "").trim(), model: String(t2.model || "").trim(), source: t2.prompt ? "Take 提示词" : "片段提示词" } : null,
                  onSetPrimary: () => {
                    sh.selectedTakeId = t2.id;
                    sh.takes.forEach((x) => { x.status = x.id === t2.id ? "selected" : "candidate"; });
                    if (t2.kind === "video" && t2.path && !/\.(png|jpe?g|webp|bmp|gif|avif|svg)$/i.test(t2.path) && typeof C().upsertShotVideoClipOnTimeline === "function") {
                      C().upsertShotVideoClipOnTimeline(ch, sh, w, { take: t2 });
                    }
                    saveProject();
                    render();
                    return true;
                  },
                  onPublish: () => {
                    if (ST() && typeof ST().publishToShowcase === "function") {
                      ST().publishToShowcase({
                        mediaType: t2.kind === "video" ? "video" : t2.kind === "audio" ? "audio" : "image",
                        project: w, shot: sh, take: t2, filePath: t2.path,
                      }, notify);
                    }
                  },
                  onDelete: () => {
                    const rmIds = new Set((f2.versions || []).map((v) => v && v.take && v.take.id).filter(Boolean));
                    if (!rmIds.size) rmIds.add(t2.id);
                    sh.takes = (sh.takes || []).filter((x) => x && !rmIds.has(x.id));
                    if (rmIds.has(sh.selectedTakeId)) sh.selectedTakeId = (sh.takes[0] && sh.takes[0].id) || "";
                    saveProject();
                    render();
                    return true;
                  },
                  deleteLabel: "删除 Take",
                };
              }).filter(Boolean);
              const tIdx = Math.max(0, takeItems.findIndex((x) => x.id === tk.id));
              return Object.assign({}, tkPInfo ? { promptInfo: tkPInfo } : {}, peekVers ? { versions: peekVers } : {}, takeItems.length ? { items: takeItems, index: tIdx } : {});
            };
            med.onclick = () => {
              const pOpts = buildTakePreviewOpts();
              if (ST() && typeof ST().peekMediaFile === "function") ST().peekMediaFile(tk.path, w, notify, pOpts);
              else if (typeof openFilePeek === "function") openFilePeek(tk.path, pOpts);
            };
          }
          const ft = el("div");
          ft.style.padding = "5px 6px";

          const r1 = el("div", "dr-take-badges");
          const adoptChip = el("span", isSel || fam.hasSelected ? "dr-chip ok" : "dr-chip", isSel || fam.hasSelected ? "已采用" : "候选");
          if (!isSel && !fam.hasSelected) {
            adoptChip.style.cursor = "pointer";
            adoptChip.title = "点击将此 Take 设为采用";
            adoptChip.onclick = (ev) => {
              ev.stopPropagation();
              sh.selectedTakeId = tk.id;
              sh.takes.forEach((x) => { x.status = x.id === tk.id ? "selected" : "candidate"; });
              if (tk.kind === "video" && tk.path && !/\.(png|jpe?g|webp|bmp|gif|avif|svg)$/i.test(tk.path) && typeof C().upsertShotVideoClipOnTimeline === "function") {
                C().upsertShotVideoClipOnTimeline(ch, sh, w, { take: tk });
              }
              saveProject();
              render();
            };
          }
          r1.append(
            el("span", "dr-chip run dr-mono", (fam.rootTake && fam.rootTake.suffix) || tk.suffix || "1#"),
            adoptChip,
          );
          if (tk.useCloud) r1.appendChild(el("span", "dr-chip or", "☁云"));
          if (tk.source === "imported" || String(tk.model || "").startsWith("外部导入")) {
            const impChip = el("span", "dr-chip", "导入");
            impChip.title = tk.model || "外部导入视频";
            r1.appendChild(impChip);
          }
          if (tk.path) {
            const scTkB = el("button", "dr-btn xs", "↑");
            scTkB.type = "button";
            scTkB.style.cssText = "margin-left:auto;height:18px;padding:0 5px;font-size:10px;";
            scTkB.title = "一键上传到展示区（携带关键提示词）";
            scTkB.onclick = (ev) => {
              ev.stopPropagation();
              if (ST() && typeof ST().publishToShowcase === "function") {
                ST().publishToShowcase({
                  mediaType: tk.kind === "video" ? "video" : tk.kind === "audio" ? "audio" : "image",
                  project: w,
                  shot: sh,
                  take: tk,
                  filePath: tk.path,
                }, notify);
              }
            };
            r1.appendChild(scTkB);
          }

          const stRow = el("div", "dr-row dr-between");
          stRow.style.marginTop = "4px";
          if (fam.isVideo) {
            if (fam.versions.length > 1) {
              // 只展示实际存在的版本（例如：超分 4x、原片），不再列出不存在的空档
              const stSel = el("select", "dr-select sm");
              stSel.style.cssText = "height:20px;font-size:10px;padding:0 4px;flex:1;";
              stSel.title = "切换该视频实际已生成的版本";
              fam.versions.forEach((v) => {
                const detail = [];
                if (v.width > 0 && v.height > 0) detail.push(`${v.width}×${v.height}`);
                const optTxt = `${v.isHd ? "✨ " : ""}${v.label}${detail.length ? " · " + detail.join(" ") : ""}`;
                const o = el("option", "", optTxt);
                o.value = v.take.id;
                if (v.take.id === tk.id) o.selected = true;
                stSel.appendChild(o);
              });
              stSel.onchange = () => {
                const nextId = stSel.value;
                state.takeFamilyView[fam.key] = nextId;
                const nextVer = fam.versions.find((v) => v.take && v.take.id === nextId);
                if (nextVer && nextVer.take && fam.hasSelected) {
                  sh.selectedTakeId = nextVer.take.id;
                  sh.takes.forEach((x) => { x.status = x.id === nextVer.take.id ? "selected" : "candidate"; });
                  if (nextVer.take.path && typeof C().upsertShotVideoClipOnTimeline === "function") {
                    C().upsertShotVideoClipOnTimeline(ch, sh, w, { take: nextVer.take });
                  }
                  saveProject();
                }
                render();
              };
              stRow.appendChild(stSel);
            } else {
              const singleTag = el("span", "dr-chip dr-mono", activeVer.label);
              singleTag.title = "当前仅此一个版本，超分或补帧后可在此切换";
              stRow.appendChild(singleTag);
            }
          } else {
            stRow.appendChild(el("span", "dr-chip", activeVer.label || "原图"));
          }

          if (tk.parentTakeId && takeById.has(tk.parentTakeId) && fam.versions.length === 1) {
            const par = takeById.get(tk.parentTakeId);
            stRow.appendChild(el("span", "dr-mu dr-mono", `←${par.suffix || ""}`));
          }

          const actR = el("div", "dr-row");
          actR.style.cssText = "margin-top:4px;gap:4px;";
          if (tk.kind === "video" && tk.path) {
            const upB = el("button", "dr-btn xs dr-pp-btn " + (famHasUp ? "is-done" : "is-idle"), famHasUp ? `x${famUpFac > 1 ? famUpFac : 2}` : "超分");
            upB.type = "button";
            upB.style.flex = "1";
            upB.title = famHasUp ? `已超分 x${famUpFac > 1 ? famUpFac : 2}（点击配置并继续叠加超分）` : "点击配置并执行视频超分";
            upB.onclick = () => openPostCfgModal("upscale");
            const ipB = el("button", "dr-btn xs dr-pp-btn " + (famHasIp ? "is-done" : "is-idle"), famHasIp ? (famFps > 0 ? `${famFps}fps` : `x${famIpMult > 1 ? famIpMult : 2}`) : "补帧");
            ipB.type = "button";
            ipB.style.flex = "1";
            ipB.title = famHasIp ? "已补帧（点击配置并继续补帧）" : "点击配置并执行视频补帧";
            ipB.onclick = () => openPostCfgModal("interp");
            actR.append(upB, ipB);
          } else if (!isSel) {
            const selB = el("button", "dr-btn xs pri", "采用");
            selB.onclick = () => {
              sh.selectedTakeId = tk.id;
              sh.takes.forEach((x) => { x.status = x.id === tk.id ? "selected" : "candidate"; });
              saveProject();
              render();
            };
            actR.appendChild(selB);
          }
          card.addEventListener("contextmenu", (ev) => {
            ST().openContextMenu(ev, [
              { header: `${sh.code} · ${activeVer.label}${isSel ? " · 已采用" : ""}` },
              tk.path ? {
                label: "预览",
                onClick: () => {
                  if (ST() && typeof ST().peekMediaFile === "function") ST().peekMediaFile(tk.path, w, notify, peekVers ? { versions: peekVers } : undefined);
                  else if (typeof openFilePeek === "function") openFilePeek(tk.path, peekVers ? { versions: peekVers } : undefined);
                },
              } : null,
              !isSel ? {
                label: "设为采用",
                onClick: () => {
                  sh.selectedTakeId = tk.id;
                  sh.takes.forEach((x) => { x.status = x.id === tk.id ? "selected" : "candidate"; });
                  if (tk.kind === "video" && tk.path && !/\.(png|jpe?g|webp|bmp|gif|avif|svg)$/i.test(tk.path) && typeof C().upsertShotVideoClipOnTimeline === "function") {
                    C().upsertShotVideoClipOnTimeline(ch, sh, w, { take: tk });
                  }
                  saveProject();
                  render();
                },
              } : null,
              {
                label: "重命名后缀",
                onClick: () => ST().openRenameModal({
                  openModal,
                  closeModal,
                  title: "重命名 Take 后缀",
                  label: "输入新的 Take 后缀标记（如 1#、2#精修）：",
                  value: tk.suffix || "1#",
                  onConfirm: (next) => { tk.suffix = next; saveProject(); render(); notify("已更新 Take 后缀", "ok"); },
                }),
              },
              (tk.kind === "video" && tk.path) ? { sep: true } : null,
              (tk.kind === "video" && tk.path) ? { label: famHasUp ? `超分… (当前 x${famUpFac > 1 ? famUpFac : 2})` : "超分…", onClick: () => openPostCfgModal("upscale") } : null,
              (tk.kind === "video" && tk.path) ? { label: famHasIp ? `补帧… (当前 ${famFps > 0 ? `${famFps}fps` : `x${famIpMult > 1 ? famIpMult : 2}`})` : "补帧…", onClick: () => openPostCfgModal("interp") } : null,
              (tk.kind === "video" && tk.path) ? {
                label: "尾帧接下一镜",
                onClick: async () => {
                  const curIdx = ch.shots.findIndex((x) => x.id === sh.id);
                  const nextSh = ch.shots[curIdx + 1];
                  const r = await api().directorAgentOp({
                    action: "extract_last_frame",
                    params: { workId: w.id, shotId: sh.id, data: { videoPath: tk.path, applyToNextShotId: nextSh ? nextSh.id : "" } },
                  });
                  if (!r || !r.ok) { notify((r && r.error) || "抽帧失败", "err"); return; }
                  notify(nextSh ? `已抽取尾帧并设为 ${nextSh.code} 首帧` : `尾帧已保存：${r.path}`, "ok");
                  await reloadCurrentWork();
                },
              } : null,
              tk.path ? { sep: true } : null,
              tk.path ? {
                label: "↑ 上传到展示区…",
                onClick: () => {
                  if (ST() && typeof ST().publishToShowcase === "function") {
                    ST().publishToShowcase({
                      mediaType: tk.kind === "video" ? "video" : tk.kind === "audio" ? "audio" : "image",
                      project: w,
                      shot: sh,
                      take: tk,
                      filePath: tk.path,
                    }, notify);
                  }
                },
              } : null,
              tk.path ? { label: "在资源管理器中显示", onClick: () => ST().revealFileInExplorer(tk.path, notify) } : null,
              tk.path ? {
                label: "复制文件路径",
                onClick: () => {
                  if (typeof appClipboardWrite === "function") { appClipboardWrite(tk.path); notify("已复制文件路径", "ok"); }
                },
              } : null,
              { sep: true },
              {
                label: "删除此 Take",
                danger: true,
                onClick: () => {
                  sh.takes = (sh.takes || []).filter((x) => x.id !== tk.id);
                  if (sh.selectedTakeId === tk.id) {
                    const nextTk = sh.takes[0] || null;
                    sh.selectedTakeId = nextTk ? nextTk.id : "";
                    if (nextTk) nextTk.status = "selected";
                  }
                  saveProject();
                  render();
                  notify("已删除该 Take", "ok");
                },
              },
            ], { anchorEl: card });
          });
          ft.append(r1, stRow, actR);
          card.append(med, ft);
          strip.appendChild(card);
        });
        tkSec.appendChild(strip);
      }
      tkSec.appendChild(renderShotReviewCard(sh, w, ch));
      mSc.appendChild(tkSec);
      mid.appendChild(mSc);
    }
    host.appendChild(mid);

    // 右栏：章节素材与分镜引用筛选（未引用自动置灰 + 快捷引用）
    const right = el("div", "dr-pn dr-bdl");
    const rPh = el("div", "dr-ph dr-between");
    const refCount = sh ? effAssets.filter((a) => C().shotIsRefActive(sh, a.id)).length : 0;
    const rTitleWrap = el("div", "dr-row-nw");
    rTitleWrap.append(
      el("span", "dr-pt", "章节素材 / 引用"),
      el("span", sh && refCount ? "dr-chip run" : "dr-chip", sh ? `已引 ${refCount} / 共 ${effAssets.length}` : `${effAssets.length}`),
    );
    rPh.appendChild(rTitleWrap);
    right.appendChild(rPh);

    const fBar = el("div", "dr-bdb dr-ref-toolbar");
    const fRow1 = el("div", "dr-row-nw dr-between");
    const modeSeg = el("div", "dr-seg");
    [["all_dim", "全部(未引置灰)"], ["only_ref", "仅已引用"]].forEach(([id, lbl]) => {
      const b = el("button", state.refFilterMode === id ? "on" : "", lbl);
      b.style.cssText = "padding:2px 6px;font-size:10.5px;";
      b.onclick = () => { state.refFilterMode = id; render(); };
      modeSeg.appendChild(b);
    });
    const kSel = el("select", "dr-select sm");
    [["all", "全部"], ...C().ASSET_KINDS.map((k) => [k.id, REF_GROUP_LABELS[k.id] || k.label])].forEach(([id, lbl]) => {
      const o = el("option", "", lbl); o.value = id; if (state.refKindFilter === id) o.selected = true; kSel.appendChild(o);
    });
    kSel.onchange = () => { state.refKindFilter = kSel.value; render(); };
    fRow1.append(modeSeg, kSel);

    const fRow2 = el("div", "dr-row-nw");
    const szSlider = document.createElement("input");
    szSlider.type = "range";
    szSlider.min = "64";
    szSlider.max = "180";
    szSlider.step = "8";
    szSlider.value = String(state.refTileSize);
    szSlider.className = "dr-ref-size-slider";
    szSlider.title = "调整素材网格缩略图大小";
    const szVal = el("span", "dr-mono dr-mu", `${state.refTileSize}px`);
    szVal.style.minWidth = "34px";
    szVal.style.textAlign = "right";
    fRow2.append(el("span", "dr-mu", "网格"), szSlider, szVal);
    fBar.append(fRow1, fRow2);
    right.appendChild(fBar);

    const rSc = el("div", "dr-scroll");
    rSc.dataset.drScroll = "ch-right";
    if (E() && typeof E().bindExternalFileDropZone === "function") {
      E().bindExternalFileDropZone(rSc, {
        allowedKinds: ["image", "video", "audio"],
        notify,
        onDropFiles: async (accepted, rejected) => {
          if (!ch || !api().directorImportMedia) { notify("导入接口未就绪", "err"); return; }
          if (!Array.isArray(ch.assets)) ch.assets = [];
          let added = 0;
          for (const f of accepted) {
            const impCat = f.kind === "audio" ? "audio" : "chapter_assets";
            const kind = f.kind === "audio" ? "audio" : f.kind === "video" ? "video" : "prop";
            const imp = await api().directorImportMedia({
              projectId: w.id,
              srcPath: f.path,
              category: impCat,
              assetKind: kind,
              chapterIndex: Number(ch.index) || 1,
              isChapter: true,
            });
            if (!imp || !imp.ok || !imp.path) continue;
            const stem = f.name.replace(/\.[^.]+$/, "") || "导入素材";
            const ast = C().createDefaultAsset({
              kind,
              name: stem,
              mediaPath: imp.path,
              placeholder: false,
              audioProfile: kind === "audio" ? { role: "sfx" } : undefined,
              videoRole: kind === "video" ? "ref_clip" : undefined,
              refGallery: [{
                id: C().uid("rg"),
                label: stem,
                role: kind === "audio" ? "master" : kind === "video" ? "ref_clip" : "ref",
                path: imp.path,
                isPrimary: true,
              }],
            });
            C().syncAssetRefFields(ast);
            ch.assets.push(ast);
            added++;
          }
          if (!added) { notify("未成功导入任何文件", "err"); return; }
          saveProject();
          render();
          notify(`已拖入并导入 ${added} 个章节素材${rejected.length ? `（已忽略 ${rejected.length} 个不支持的文件）` : ""}`, rejected.length ? "warn" : "ok");
        },
      });
    }
    const groupsWrap = el("div", "dr-ref-groups");
    groupsWrap.style.setProperty("--ref-tile-w", `${state.refTileSize}px`);
    szSlider.oninput = () => {
      const v = Math.max(64, Math.min(180, Number(szSlider.value) || 96));
      state.refTileSize = v;
      groupsWrap.style.setProperty("--ref-tile-w", `${v}px`);
      szVal.textContent = `${v}px`;
      try { localStorage.setItem(LS_REF_TILE_SIZE, String(v)); } catch (_) {}
    };

    if (!effAssets.length) {
      groupsWrap.appendChild(el("div", "dr-mu", "当前章节尚无可用的参考素材，可前往角色库、场景库、物品库或素材库维护并启用。"));
    } else {
      const filtered = effAssets
        .filter((a) => state.refKindFilter === "all" || a.kind === state.refKindFilter)
        .filter((a) => state.refFilterMode !== "only_ref" || (sh && C().shotIsRefActive(sh, a.id)));

      const bucketMap = new Map();
      filtered.forEach((a) => {
        const k = String(a.kind || "image");
        if (!bucketMap.has(k)) bucketMap.set(k, []);
        bucketMap.get(k).push(a);
      });
      const orderedKeys = REF_GROUP_ORDER.filter((k) => bucketMap.has(k))
        .concat(Array.from(bucketMap.keys()).filter((k) => !REF_GROUP_ORDER.includes(k)));

      if (!orderedKeys.length) {
        groupsWrap.appendChild(el("div", "dr-mu", "当前筛选条件下暂无素材。"));
      }

      const usageMap = C().collectAssetUsageMap(w);
      const activeVidTargetForRefs = sh && Array.isArray(sh.promptTargets)
        ? sh.promptTargets.find((t) => t && t.targetId === sh.activePromptTargetId && t.category === "video") || null
        : null;
      const activePromptForRefs = sh
        ? (activeVidTargetForRefs && String(activeVidTargetForRefs.prompt || "").trim()
          ? String(activeVidTargetForRefs.prompt)
          : String(sh.promptText || ""))
        : "";
      const unusedRefRep = (sh && typeof C().findUnusedShotRefs === "function")
        ? C().findUnusedShotRefs(sh, activePromptForRefs, effAssets, ch)
        : { unused: [] };
      const unusedRefKeys = new Set((unusedRefRep.unused || []).map((u) => u.key));
      const unusedByAssetId = new Map();
      (unusedRefRep.unused || []).forEach((u) => {
        if (!unusedByAssetId.has(u.asset.id)) unusedByAssetId.set(u.asset.id, []);
        unusedByAssetId.get(u.asset.id).push(u);
      });

      orderedKeys.forEach((kindKey) => {
        const items = (bucketMap.get(kindKey) || []).sort((a, b) => {
          const ra = sh && C().shotIsRefActive(sh, a.id) ? 1 : 0;
          const rb = sh && C().shotIsRefActive(sh, b.id) ? 1 : 0;
          return rb - ra;
        });
        const grpRefCnt = sh ? items.filter((a) => C().shotIsRefActive(sh, a.id)).length : 0;
        const grp = el("div", "dr-ref-group");
        const gHd = el("div", "dr-ref-group-hd");
        const gLabel = REF_GROUP_LABELS[kindKey] || ((C().ASSET_KINDS.find((k) => k.id === kindKey) || {}).label) || kindKey;
        gHd.append(
          el("span", "dr-ref-group-title", gLabel),
          el("span", grpRefCnt ? "dr-chip run dr-mono" : "dr-chip dr-mono", sh ? `${grpRefCnt}/${items.length}` : String(items.length)),
        );
        grp.appendChild(gHd);

        const grid = el("div", "dr-ref-grid");
        items.forEach((a) => {
          if (!sh || !Array.isArray(sh.refs)) { /* noop */ }
          const matchedRefs = sh ? (sh.refs || []).filter((r) => r && r.assetId === a.id) : [];
          const isRef = matchedRefs.length > 0;
          const refTokens = (typeof C().listAssetRefTokens === "function") ? C().listAssetRefTokens(a) : [];
          const hasMultiRefs = refTokens.length > 1;
          const tile = el("div", "dr-ref-tile " + (isRef ? "is-referenced" : "is-unreferenced"));
          const th = el("div", "dr-ref-tile-thumb");
          const tp = C().assetThumbPathOf(a);
          if (tp) bindFileDrag(tile, tp, { source: "ref-tile" });
          const kindShort = (C().ASSET_KINDS.find((k) => k.id === a.kind) || {}).label || a.kind;
          if (tp && /\.(png|jpe?g|webp|bmp|gif|avif|svg|mp4|mov|webm|mkv|avi|m4v)$/i.test(tp)) {
            th.dataset.imgName = a.name || a.handle || kindShort;
            th.title = hasMultiRefs
              ? `${a.name || a.handle}（共 ${refTokens.length} 张参考图，点击浏览并通过「插入 @」引用）`
              : `${a.name || a.handle || kindShort}（点击预览，仅可通过「@」插入引用）`;
            th.appendChild(createThumbImg(tp, { edge: 280, container: th, fallbackText: kindShort }));
            if (a.kind === "video" || /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(tp)) {
              const vPlay = el("button", "dr-video-play-btn is-sm", "▶");
              vPlay.type = "button";
              vPlay.dataset.drPeekTrigger = "1";
              vPlay.title = "点击预览视频";
              vPlay.onclick = (ev) => {
                ev.stopPropagation();
                if (ST() && typeof ST().peekMediaFile === "function") ST().peekMediaFile(tp, w, notify);
                else if (typeof openFilePeek === "function") openFilePeek(tp);
              };
              th.appendChild(vPlay);
            }
          } else if (C().isAssetPlaceholder(a)) {
            th.textContent = `${kindShort}·占位`;
          } else {
            th.textContent = kindShort;
          }
          th.appendChild(el("span", "dr-ref-tile-src", a._source === "global" ? "全" : "章"));
          if (hasMultiRefs) {
            const multiEl = el("span", "dr-ref-tile-multi" + (isRef ? " is-active" : ""), isRef ? `${matchedRefs.length}/${refTokens.length}图` : `${refTokens.length}图`);
            th.appendChild(multiEl);
          }
          const assetUnusedList = unusedByAssetId.get(a.id) || [];
          if (isRef && assetUnusedList.length) {
            const unEl = el(
              "span",
              "dr-ref-tile-unused",
              hasMultiRefs ? `${assetUnusedList.length}未引` : "未引用",
            );
            unEl.title = `以下已绑定参考图未在当前提示词中引用：\n${assetUnusedList.map((u) => `${u.tag} ${u.refToken}`).join("\n")}`;
            th.appendChild(unEl);
          }

          if (sh && isRef) {
            const tog = el("button", "dr-ref-tile-tog on", "✓");
            tog.type = "button";
            tog.title = hasMultiRefs ? "查看已绑定参考图并管理" : "取消引用";
            tog.onclick = (ev) => {
              ev.stopPropagation();
              if (hasMultiRefs) {
                openShotAssetRefPickerModal(sh, a, w);
                return;
              }
              sh.refs = (sh.refs || []).filter((r) => r.assetId !== a.id);
              saveProject();
              render();
            };
            th.appendChild(tog);
          }

          const ov = el("div", "dr-ref-tile-ov");
          if (sh && hasMultiRefs) {
            const pickB = el("button", "dr-btn xs pri", "选图");
            pickB.type = "button";
            pickB.title = `从 ${refTokens.length} 张参考图中勾选绑定或插入唯一 @引用`;
            pickB.onclick = (ev) => {
              ev.stopPropagation();
              openShotAssetRefPickerModal(sh, a, w);
            };
            ov.appendChild(pickB);
          }
          if (tp) {
            const peekB = el("button", "dr-btn xs", "👁");
            peekB.type = "button";
            peekB.dataset.drPeekTrigger = "1";
            peekB.title = "预览素材";
            peekB.onclick = (ev) => {
              ev.stopPropagation();
              const aPInfo = ST() && typeof ST().resolveAssetPromptInfo === "function" ? ST().resolveAssetPromptInfo(a) : null;
              if (ST() && typeof ST().peekMediaFile === "function") ST().peekMediaFile(tp, w, notify, { promptInfo: aPInfo });
              else if (typeof openFilePeek === "function") openFilePeek(tp, { promptInfo: aPInfo });
            };
            ov.appendChild(peekB);
          }
          if (sh) {
            const insB = el("button", "dr-btn xs cyan", "@");
            insB.type = "button";
            insB.title = hasMultiRefs ? "打开参考图选择并插入唯一 @引用" : "插入 @引用到提示词";
            insB.onclick = (ev) => {
              ev.stopPropagation();
              if (hasMultiRefs) {
                openShotAssetRefPickerModal(sh, a, w);
                return;
              }
              if (!isRef) sh.refs.push({ assetId: a.id, source: a._source || "global", role: C().defaultRefRoleForAsset(a), refId: "", variant: "" });
              insertTokenIntoShotPrompt(sh, `@${a.handle || a.name}`);
            };
            ov.appendChild(insB);
            if (!isRef && a.kind !== "audio" && a.kind !== "video") {
              const ffB = el("button", "dr-btn xs", "首");
              ffB.type = "button";
              ffB.title = "设为首帧";
              ffB.onclick = (ev) => {
                ev.stopPropagation();
                sh.refs = sh.refs.filter((r) => r.role !== "first_frame");
                sh.refs.push({ assetId: a.id, source: a._source || "global", role: "first_frame", refId: "", variant: "" });
                if (tp) sh.continuity.startFramePath = tp;
                saveProject();
                render();
              };
              ov.appendChild(ffB);
            }
          }
          if (a._source === "chapter") {
            const edB = el("button", "dr-btn xs", "✎");
            edB.type = "button";
            edB.title = "编辑本章素材";
            edB.onclick = (ev) => { ev.stopPropagation(); openChapterAssetModal(ch, a); };
            ov.appendChild(edB);
          }
          th.appendChild(ov);
          if (!hasMultiRefs && tp) th.dataset.drPeekTrigger = "1";
          th.onclick = () => {
            if (sh && hasMultiRefs) {
              openShotAssetRefPickerModal(sh, a, w);
              return;
            }
            if (tp) {
              const aPInfo = ST() && typeof ST().resolveAssetPromptInfo === "function" ? ST().resolveAssetPromptInfo(a) : null;
              if (ST() && typeof ST().peekMediaFile === "function") ST().peekMediaFile(tp, w, notify, { promptInfo: aPInfo });
              else if (typeof openFilePeek === "function") openFilePeek(tp, { promptInfo: aPInfo });
            }
          };

          const nameEl = el("div", "dr-ref-tile-name", a.name);
          nameEl.title = `${a.name} (@${a.handle || a.name})`;
          const usage = C().formatAssetUsageLine(usageMap.get(a.id) || [], 2);
          const refEl = el("div", "dr-ref-tile-refs", usage.text);
          refEl.title = usage.title;
          tile.append(th, nameEl);

          // 多参考图资产：在卡片下方紧凑列出已绑定的每条子图及其唯一 @插入 / 移除按钮
          if (sh && hasMultiRefs && matchedRefs.length) {
            const subList = el("div", "dr-ref-sub-list");
            matchedRefs.forEach((mr) => {
              const picked = C().resolveAssetRefItem(a, mr.refId || mr.variant || "");
              const mKey = C().shotRefMatchKey(mr, a);
              const isSubUnused = unusedRefKeys.has(mKey);
              const subTok = picked.refToken || C().formatAssetRefToken(a, picked.item);
              const subLbl = picked.isPrimary ? `主图 · ${picked.label || a.name}` : (picked.label || picked.subKey || mr.variant || "参考图");
              const chip = el("div", "dr-ref-sub-chip" + (isSubUnused ? " is-unused" : ""));
              if (picked && picked.path) bindFileDrag(chip, picked.path, { source: "ref-sub-chip" });
              chip.title = `${subTok}\n${subLbl}${isSubUnused ? "\n⚠ 尚未在当前提示词中引用" : ""}`;
              chip.appendChild(el("span", "dr-ref-sub-chip-lbl", (isSubUnused ? "⚠ " : "") + subLbl));
              const atBtn = el("button", "dr-ref-sub-chip-btn", "@");
              atBtn.type = "button";
              atBtn.title = `插入 ${subTok} 到当前提示词`;
              atBtn.onclick = (ev) => {
                ev.stopPropagation();
                insertTokenIntoShotPrompt(sh, subTok);
              };
              const rmBtn = el("button", "dr-ref-sub-chip-btn is-rm", "✕");
              rmBtn.type = "button";
              rmBtn.title = `仅移除此参考图绑定（${subLbl}）`;
              rmBtn.onclick = (ev) => {
                ev.stopPropagation();
                sh.refs = (sh.refs || []).filter((r) => r !== mr);
                saveProject();
                render();
              };
              chip.append(atBtn, rmBtn);
              subList.appendChild(chip);
            });
            tile.appendChild(subList);
          }

          tile.appendChild(refEl);
          tile.addEventListener("contextmenu", (ev) => {
            const isChSrc = a._source === "chapter";
            ST().openContextMenu(ev, [
              { header: a.name || "素材" },
              (sh && hasMultiRefs) ? {
                label: `查看参考图并插入 @（${refTokens.length} 张）…`,
                onClick: () => openShotAssetRefPickerModal(sh, a, w),
              } : null,
              (sh && isRef) ? {
                label: "取消引用",
                onClick: () => {
                  sh.refs = (sh.refs || []).filter((r) => r.assetId !== a.id);
                  saveProject();
                  render();
                },
              } : null,
              sh ? {
                label: `插入 @${a.handle || a.name} 到提示词`,
                onClick: () => {
                  if (!isRef) sh.refs.push({ assetId: a.id, source: a._source || "global", role: C().defaultRefRoleForAsset(a), refId: "", variant: "" });
                  insertTokenIntoShotPrompt(sh, `@${a.handle || a.name}`);
                },
              } : null,
              (sh && a.kind !== "audio" && a.kind !== "video") ? {
                label: "设为当前片段首帧",
                onClick: () => {
                  sh.refs = sh.refs.filter((r) => r.role !== "first_frame");
                  sh.refs.push({ assetId: a.id, source: a._source || "global", role: "first_frame", variant: "" });
                  if (tp) sh.continuity.startFramePath = tp;
                  saveProject();
                  render();
                },
              } : null,
              tp ? { label: "预览素材", onClick: () => { if (typeof openFilePeek === "function") openFilePeek(tp); } } : null,
              { sep: true },
              {
                label: isChSrc ? "编辑本章素材" : "在素材库中查看",
                onClick: () => {
                  if (isChSrc) {
                    openChapterAssetModal(ch, a);
                  } else {
                    state.tab = "global";
                    state.globalMode = ST() && typeof ST().globalModeForAsset === "function"
                      ? ST().globalModeForAsset(a)
                      : (C().mediaDomainOfAsset(a) === "audio" ? "audio" : C().mediaDomainOfAsset(a) === "video" ? "video" : "characters");
                    state.globalAssetDomain = C().mediaDomainOfAsset(a);
                    state.selectedGlobalAssetKey = "global:" + a.id;
                    state.selectedGlobalAssetId = a.id;
                    render();
                  }
                },
              },
              {
                label: "重命名",
                onClick: () => ST().openRenameModal({
                  openModal,
                  closeModal,
                  title: "重命名素材",
                  label: "输入新的素材名称：",
                  value: a.name || "",
                  onConfirm: (next) => {
                    const prev = a.name;
                    a.name = next;
                    if (!a.handle || a.handle === prev) a.handle = next;
                    saveProject();
                    render();
                    notify("已重命名素材", "ok");
                  },
                }),
              },
              {
                label: "复制 @引用名",
                onClick: () => {
                  if (typeof appClipboardWrite === "function") { appClipboardWrite(`@${a.handle || a.name}`); notify(`已复制 @${a.handle || a.name}`, "ok"); }
                },
              },
              tp ? { label: "在资源管理器中显示", onClick: () => ST().revealFileInExplorer(tp, notify) } : null,
              { sep: true },
              isChSrc ? {
                label: "提升为全局素材",
                onClick: () => {
                  ch.assets = (ch.assets || []).filter((x) => x.id !== a.id);
                  w.global.assets.push(a);
                  (w.chapters || []).forEach((c) => {
                    if (!c.activatedGlobalAssetIds.includes(a.id)) c.activatedGlobalAssetIds.push(a.id);
                  });
                  saveProject();
                  render();
                  notify("已提升为全局素材", "ok");
                },
              } : {
                label: "在本章取消激活",
                onClick: () => {
                  ch.activatedGlobalAssetIds = (ch.activatedGlobalAssetIds || []).filter((x) => x !== a.id);
                  (ch.shots || []).forEach((s) => { s.refs = (s.refs || []).filter((r) => r.assetId !== a.id); });
                  saveProject();
                  render();
                  notify(`已在本章取消激活 @${a.handle || a.name}`, "ok");
                },
              },
              isChSrc ? {
                label: "删除本章素材",
                danger: true,
                onClick: () => ST().openConfirmModal({
                  openModal,
                  closeModal,
                  title: "删除本章素材",
                  message: `确定删除本章素材「${a.name}」吗？`,
                  confirmLabel: "删除",
                  danger: true,
                  onConfirm: () => {
                    ch.assets = (ch.assets || []).filter((x) => x.id !== a.id);
                    (ch.shots || []).forEach((s) => { s.refs = (s.refs || []).filter((r) => r.assetId !== a.id); });
                    saveProject();
                    render();
                    notify("已删除本章素材", "ok");
                  },
                }),
              } : null,
            ], { anchorEl: tile });
          });
          grid.appendChild(tile);
        });
        grp.appendChild(grid);
        groupsWrap.appendChild(grp);
      });
    }
    rSc.appendChild(groupsWrap);
    right.appendChild(rSc);
    host.appendChild(right);
  }

  function insertTokenIntoShotPrompt(sh, rawToken) {
    if (!sh || !rawToken) return;
    const tok = String(rawToken).startsWith("@") ? String(rawToken) : ("@" + rawToken);
    const activeTarget = Array.isArray(sh.promptTargets)
      ? sh.promptTargets.find((t) => t && t.targetId === sh.activePromptTargetId && t.category === "video") || null
      : null;
    if (activeTarget) {
      const cur = String(activeTarget.prompt || "");
      const next = (cur && !/\s$/.test(cur) ? cur + " " : cur) + tok + " ";
      activeTarget.prompt = next;
      activeTarget.source = "manual";
      activeTarget.updatedAt = C().nowIso();
      sh.promptText = next;
      sh.visualPrompt = next;
      markShotPromptChangedInUi(sh, cur, next);
    } else {
      const cur = String(sh.promptText || "");
      const next = (cur && !/\s$/.test(cur) ? cur + " " : cur) + tok + " ";
      sh.promptText = next;
      sh.visualPrompt = next;
      markShotPromptChangedInUi(sh, cur, next);
    }
    saveProject();
    render();
    notify(`已插入 ${tok}`, "ok");
  }

  function openShotAssetRefPickerModal(sh, asset, work) {
    if (!sh || !asset) return;
    const refTokens = (typeof C().listAssetRefTokens === "function") ? C().listAssetRefTokens(asset) : [];
    const wrap = el("div", "dr-col");
    wrap.style.minWidth = "min(760px, 84vw)";
    const draw = () => {
      const prevGrid = wrap.querySelector(".dr-refpick-grid");
      const prevScroll = prevGrid ? prevGrid.scrollTop : 0;
      wrap.innerHTML = "";
      if (!Array.isArray(sh.refs)) sh.refs = [];
      const curMatches = sh.refs.filter((r) => r && r.assetId === asset.id);
      const top = el("div", "dr-row dr-between");
      top.append(
        el("div", "dr-mu", `浏览「${asset.name}」的参考图，点击「插入 @」绑定并插入当前片段（${sh.code}）提示词；点击缩略图仅预览，不会直接引用。`),
        el("span", "dr-chip ok dr-mono", `已绑定 ${curMatches.length} / ${refTokens.length}`),
      );
      wrap.appendChild(top);

      const grid = el("div", "dr-refpick-grid");
      refTokens.forEach((rt) => {
        const keyForMatch = rt.isPrimary ? "" : (rt.refId || rt.label || rt.subKey);
        const matchEntry = curMatches.find((r) => {
          const picked = C().resolveAssetRefItem(asset, r.refId || r.variant || "");
          if (rt.refId && picked.id) return picked.id === rt.refId;
          if (rt.path && picked.path) return picked.path.replace(/\\/g, "/").toLowerCase() === rt.path.replace(/\\/g, "/").toLowerCase();
          return false;
        }) || null;
        const isBound = !!matchEntry;
        const card = el("div", "dr-refpick-card" + (isBound ? " is-selected" : ""));

        const th = el("div", "dr-refpick-thumb");
        th.dataset.drPeekTrigger = "1";
        th.title = "点击预览大图（引用请点击「插入 @」）";
        if (rt.path) th.appendChild(createThumbImg(rt.path, { edge: 300, container: th, fallbackText: rt.label || "图" }));
        const roleMeta = (C().ASSET_REF_ROLES || []).find((x) => x.id === rt.role);
        const badge = el("span", "dr-refpick-badge" + (rt.isPrimary ? " is-primary" : ""), rt.isPrimary ? "主图" : ((roleMeta && roleMeta.label) || "变体"));
        th.appendChild(badge);
        if (isBound) {
          const chk = el("button", "dr-refpick-check on", "✓");
          chk.type = "button";
          chk.title = "取消引用此参考图";
          chk.onclick = (ev) => {
            ev.stopPropagation();
            sh.refs = (sh.refs || []).filter((r) => r !== matchEntry);
            saveProject();
            render();
            draw();
          };
          th.appendChild(chk);
        }
        const openRefPickPreview = () => {
          if (!rt.path) return;
          const validRefs = refTokens.filter((x) => x && x.path);
          const rIdx = Math.max(0, validRefs.findIndex((x) => (x.refId && rt.refId) ? x.refId === rt.refId : x.path === rt.path));
          const items = validRefs.map((x) => ({
            id: x.refId || x.path,
            path: x.path,
            name: `${asset.name || ""} · ${x.label || x.subKey}`.replace(/^ · /, ""),
            mediaType: "image",
            isPrimary: !!x.isPrimary,
            promptInfo: () => (ST() && typeof ST().resolveAssetPromptInfo === "function" ? ST().resolveAssetPromptInfo(asset, x.item) : null),
          }));
          if (ST() && typeof ST().peekMediaFile === "function") ST().peekMediaFile(rt.path, work, notify, { items, index: rIdx });
          else if (typeof openFilePeek === "function") openFilePeek(rt.path);
        };
        th.onclick = openRefPickPreview;

        const body = el("div", "dr-refpick-body");
        const nm = el("div", "dr-refpick-name", rt.label || rt.subKey);
        nm.title = rt.label || rt.subKey;
        const tokPill = el("div", "dr-refpick-tok", rt.token);
        tokPill.title = `点击复制唯一引用：${rt.token}`;
        tokPill.onclick = (ev) => {
          ev.stopPropagation();
          if (typeof appClipboardWrite === "function") appClipboardWrite(rt.token);
          notify(`已复制 ${rt.token}`, "ok");
        };

        const acts = el("div", "dr-refpick-acts");
        const insB = el("button", "dr-btn xs cyan", "插入 @");
        insB.type = "button";
        insB.title = `绑定并插入 ${rt.token} 到当前提示词`;
        insB.onclick = (ev) => {
          ev.stopPropagation();
          if (!isBound) {
            sh.refs.push({
              assetId: asset.id,
              source: asset._source || "global",
              role: C().defaultRefRoleForAsset(asset),
              refId: rt.refId || "",
              variant: rt.isPrimary ? "" : (rt.label || rt.subKey || ""),
            });
          }
          insertTokenIntoShotPrompt(sh, rt.token);
          draw();
        };
        const ffB = el("button", "dr-btn xs", "设首帧");
        ffB.type = "button";
        ffB.onclick = (ev) => {
          ev.stopPropagation();
          sh.refs = (sh.refs || []).filter((r) => r.role !== "first_frame");
          sh.refs.push({
            assetId: asset.id,
            source: asset._source || "global",
            role: "first_frame",
            refId: rt.refId || "",
            variant: rt.isPrimary ? "" : (rt.label || rt.subKey || ""),
          });
          if (!sh.continuity) sh.continuity = {};
          if (rt.path) sh.continuity.startFramePath = rt.path;
          saveProject();
          render();
          draw();
          notify(`已设为首帧：${rt.label || keyForMatch}`, "ok");
        };
        const peekB = el("button", "dr-btn xs", "👁");
        peekB.type = "button";
        peekB.dataset.drPeekTrigger = "1";
        peekB.title = "放大预览图片";
        peekB.onclick = (ev) => {
          ev.stopPropagation();
          openRefPickPreview();
        };
        acts.append(insB, ffB, peekB);
        body.append(nm, tokPill, acts);
        card.append(th, body);
        grid.appendChild(card);
      });
      wrap.appendChild(grid);
      if (prevScroll > 0) grid.scrollTop = prevScroll;
    };
    draw();
    openModal(`选择参考图 · ${asset.name} (@${asset.handle || asset.name})`, wrap, [
      {
        label: "清空此角色绑定",
        onClick: () => {
          sh.refs = (sh.refs || []).filter((r) => r && r.assetId !== asset.id);
          saveProject();
          render();
          draw();
        },
      },
      { label: "完成", primary: true, onClick: () => closeModal() },
    ]);
  }

  function openChapterAssetModal(ch, assetObj) {
    const w = state.project;
    if (!ch || !w || !assetObj) return;
    const target = (ch.assets || []).find((x) => x && x.id === assetObj.id);
    if (!target) return;
    if (!Array.isArray(target.spec)) {
      target.spec = C().createDefaultSpecForAsset(target.kind, null, target.appearancePrompt || target.description, target.kind === "audio" ? C().audioRoleOfAsset(target) : "");
    }
    if (!Array.isArray(target.promptTargets)) target.promptTargets = [];

    const draw = () => {
      const bd = el("div", "dr-col");
      const kv = el("div", "dr-kv");

      kv.appendChild(el("span", "dr-mu", "名称"));
      const nm = el("input", "dr-input sm");
      nm.value = target.name || "";
      nm.oninput = () => { target.name = nm.value; };
      kv.appendChild(nm);

      kv.appendChild(el("span", "dr-mu", "@引用名"));
      const hd = el("input", "dr-input sm dr-mono");
      hd.value = target.handle || target.name || "";
      hd.oninput = () => { target.handle = hd.value.replace(/^@+/, ""); };
      kv.appendChild(hd);

      kv.appendChild(el("span", "dr-mu", "类型"));
      const kd = el("select", "dr-select sm");
      C().ASSET_KINDS.forEach((k) => {
        const o = el("option", "", k.label);
        o.value = k.id;
        if (target.kind === k.id) o.selected = true;
        kd.appendChild(o);
      });
      kd.onchange = () => {
        target.kind = kd.value;
        if (target.kind === "audio" && !target.audioProfile) target.audioProfile = C().createDefaultAudioProfile({ role: "voice" }, target.voiceBinding);
        draw();
      };
      kv.appendChild(kd);
      if (target.kind === "audio") {
        if (!target.audioProfile) target.audioProfile = C().createDefaultAudioProfile({ role: C().audioRoleOfAsset(target) }, target.voiceBinding);
        kv.appendChild(el("span", "dr-mu", "音频定位"));
        const arSel = el("select", "dr-select sm");
        (C().AUDIO_ROLES || []).forEach((r) => {
          const o = el("option", "", `${r.icon} ${r.label}`);
          o.value = r.id;
          if (target.audioProfile.role === r.id) o.selected = true;
          arSel.appendChild(o);
        });
        arSel.onchange = () => { target.audioProfile.role = arSel.value; saveProject(); draw(); };
        kv.appendChild(arSel);
      }
      bd.appendChild(kv);

      // 多版本画廊（音频走音频版本列表，其余走图片画廊）
      if (target.kind === "audio" && ST() && typeof ST().renderAudioRefGallery === "function") {
        bd.appendChild(ST().renderAudioRefGallery({
          asset: target,
          project: w,
          saveProject,
          rerender: draw,
          notify,
          openModal,
          closeModal,
          isChapterAsset: true,
        }));
      } else {
        bd.appendChild(ST().renderAssetRefGallery({
          asset: target,
          project: w,
          saveProject,
          rerender: draw,
          notify,
          openModal,
          closeModal,
        }));
      }

      // 基础设定
      const l1 = el("div", "dr-layer-card");
      l1.appendChild(el("div", "dr-layer-hd")).append(el("span", "dr-layer-badge", "基础设定"), el("span", "dr-mu", "标准表单 + 自定义键值"));
      l1.appendChild(ST().renderSpecForm({
        spec: target.spec,
        onChange: (nextSpec, flush, needRedraw) => {
          target.spec = nextSpec;
          const plain = C().specToPlainText(nextSpec);
          if (plain) { target.appearancePrompt = plain; target.description = plain; }
          saveProject(!flush);
          if (needRedraw) draw();
        },
      }));
      bd.appendChild(l1);

      // 模型提示词（图像类参考图已在上方画廊下方直接展示并标注品牌，此处仅保留音频/视频）
      const isAudModal = target.kind === "audio";
      const isVidModal = target.kind === "video";
      if (isAudModal || isVidModal) {
        const modalCatalog = isAudModal
          ? C().audioPromptTargetsForRole((target.audioProfile && target.audioProfile.role) || "all")
          : C().SHOT_PROMPT_TARGETS;
        const l2 = el("div", "dr-layer-card");
        l2.appendChild(el("div", "dr-layer-hd")).append(
          el("span", "dr-layer-badge l2", isAudModal ? "音频模型提示词" : "视频模型提示词"),
          el("span", "dr-mu", isAudModal ? "Suno / YuE2 / Breeze / DeepSeek" : "可灵 / Wan / H3 / Veo"),
        );
        const activeT = target.promptTargets.find((t) => t.targetId === target.activePromptTargetId) || target.promptTargets[0] || null;
        if (activeT) target.activePromptTargetId = activeT.targetId;
        l2.appendChild(ST().renderPromptTargetsBar({
          targets: target.promptTargets,
          catalog: modalCatalog,
          activeTargetId: target.activePromptTargetId,
          entityLabel: isAudModal ? "音频生成模型" : "视频生成模型",
          notify,
          openModal,
          closeModal,
          onSelect: (tid) => { target.activePromptTargetId = tid; draw(); },
          onRename: (t, nextLabel) => { t.label = nextLabel; t.updatedAt = C().nowIso(); saveProject(); draw(); notify("已重命名模型", "ok"); },
          onAdd: ({ targetId, label, category }) => {
            let hit = target.promptTargets.find((t) => t.targetId === targetId);
            if (!hit) {
              hit = { id: "pt_" + targetId + "_" + Date.now().toString(36).slice(-3), targetId, label, category, prompt: "", negativePrompt: "", params: "", source: "manual", updatedAt: C().nowIso() };
              target.promptTargets.push(hit);
            }
            target.activePromptTargetId = hit.targetId;
            saveProject();
            draw();
          },
          onDelete: (t) => {
            target.promptTargets = target.promptTargets.filter((x) => x.targetId !== t.targetId);
            target.activePromptTargetId = (target.promptTargets[0] && target.promptTargets[0].targetId) || "";
            saveProject();
            draw();
          },
          onLocalAgent: (t) => {
            const msg = C().buildTargetPromptMcpPrompt({ entityType: "chapter_asset", work: w, chapter: ch, asset: target, target: t });
            if (typeof agentSessionSend === "function") { agentSessionSend(msg); notify(`已派发给本地 Agent 生成 ${t.label} 提示词`, "ok"); }
            else if (ST() && ST().showMcpPromptPopover) ST().showMcpPromptPopover({ title: `${t.label} MCP 指令`, text: msg, badge: "未检测到活跃本地会话 · 已自动复制", notify });
            else if (typeof appClipboardWrite === "function") { appClipboardWrite(msg); notify(`未检测到活跃本地会话，已复制 ${t.label} MCP 指令`, "warn"); }
          },
          onMcpGenerate: (t) => {
            const msg = C().buildTargetPromptMcpPrompt({ entityType: "chapter_asset", work: w, chapter: ch, asset: target, target: t });
            if (ST() && ST().showMcpPromptPopover) ST().showMcpPromptPopover({ title: `${t.label} · MCP 提示词`, text: msg, notify });
            else if (typeof appClipboardWrite === "function") { appClipboardWrite(msg); notify(`已生成并复制 ${t.label} 的第三方 Agent MCP 提示词`, "ok"); }
            else { notify("剪贴板不可用，未能复制提示词", "warn"); }
          },
        }));
        if (activeT) {
          const pta = el("textarea", "dr-textarea dr-mono"); pta.rows = 4; pta.value = activeT.prompt || "";
          pta.oninput = () => { activeT.prompt = pta.value; activeT.source = "manual"; saveProject(true); };
          const nta = ST() && ST().createAutoTextarea
            ? ST().createAutoTextarea("dr-textarea sm dr-auto-ta", { rows: 2, value: activeT.negativePrompt || "", placeholder: "反向提示词（可选）" })
            : el("textarea", "dr-textarea sm dr-auto-ta");
          nta.rows = 2; nta.value = activeT.negativePrompt || ""; nta.placeholder = "反向提示词（可选）";
          nta.oninput = () => { activeT.negativePrompt = nta.value; saveProject(true); };
          l2.append(pta, nta);
          if (C().brandSupportsInlineParams(activeT.targetId, activeT.category || "image")) {
            const cleanP = C().formatBrandParamsText(activeT.params, activeT.targetId);
            if (cleanP !== activeT.params) activeT.params = cleanP;
            const phTxt = /midjourney|\bmj\b/i.test(activeT.targetId)
              ? "模型参数（如 --ar 16:9 --v 6.1）"
              : /\bsd/i.test(activeT.targetId)
                ? "模型参数（如 steps=30 cfg=7）"
                : "自定义品牌参数（可选）";
            const parInp = ST() && ST().createAutoTextarea
              ? ST().createAutoTextarea("dr-textarea sm dr-mono dr-auto-ta", { rows: 2, value: cleanP, placeholder: phTxt })
              : el("textarea", "dr-textarea sm dr-mono dr-auto-ta");
            parInp.rows = 2; parInp.value = cleanP; parInp.placeholder = phTxt;
            parInp.oninput = () => { activeT.params = parInp.value; saveProject(true); };
            l2.appendChild(parInp);
          }
        }
        bd.appendChild(l2);
      }

      const fileInfo = el("div", "dr-mu dr-mono", target.mediaPath ? `当前文件：${target.mediaPath}` : "尚未绑定本地文件");
      bd.appendChild(fileInfo);

      const actRow = el("div", "dr-row");
      const impB = el("button", "dr-btn sm", "导入本地文件");
      impB.onclick = async () => {
        const pick = await api().directorPickFile({ title: "导入本章素材文件" });
        if (!pick || pick.canceled || !pick.path) return;
        const imp = await api().directorImportMedia({ projectId: w.id, srcPath: pick.path, category: "chapter_assets" });
        if (!imp.ok) { notify(imp.error, "err"); return; }
        target.mediaPath = imp.path;
        if (/\.(png|jpe?g|webp|bmp|gif)$/i.test(imp.path)) {
          target.turnaround = Object.assign({}, target.turnaround || {}, { front: imp.path });
          if (!target.refImages.includes(imp.path)) target.refImages.unshift(imp.path);
        }
        fileInfo.textContent = `当前文件：${imp.path}`;
        saveProject();
        notify("本章素材文件已导入", "ok");
      };
      const aiB = el("button", "dr-btn cyan sm", "AI 生成参考图");
      aiB.onclick = async () => {
        if (!window.MTDirectorMcp || typeof window.MTDirectorMcp.execute !== "function") { notify("导演台执行桥未就绪", "err"); return; }
        await saveProjectNow();
        notify("正在生成本章素材参考图…", "ok");
        const refInfo = ST() && typeof ST().resolveAssetPromptInfo === "function" ? ST().resolveAssetPromptInfo(target, null, { includeBaseSpec: false }) : null;
        const fallbackT = (target.promptTargets || []).find((t) => t.targetId === target.activePromptTargetId) || (target.promptTargets || [])[0] || null;
        const r = await window.MTDirectorMcp.execute("generate_asset_image", {
          workId: w.id, chapterId: ch.id, assetId: target.id,
          data: { scope: "chapter", targetId: fallbackT ? fallbackT.targetId : "", prompt: (refInfo && refInfo.prompt) || (fallbackT && fallbackT.prompt) || target.appearancePrompt || target.name },
        }, { fromUi: true });
        if (!r || !r.ok) { notify((r && r.error) || "生成失败", "err"); return; }
        closeModal();
        notify("本章素材参考图已生成", "ok");
        await reloadCurrentWork();
      };
      actRow.append(impB, aiB);
      bd.appendChild(actRow);

      openModal(`编辑本章素材 · ${target.name}`, bd, [
        {
          label: "删除素材",
          danger: true,
          onClick: () => {
            ch.assets = (ch.assets || []).filter((x) => x.id !== target.id);
            for (const s of ch.shots || []) s.refs = (s.refs || []).filter((r) => r.assetId !== target.id);
            saveProject();
            closeModal();
            render();
            notify("已删除本章素材", "ok");
          },
        },
        { label: "取消", onClick: closeModal },
        {
          label: "保存",
          primary: true,
          onClick: () => {
            target.name = nm.value.trim() || target.name;
            target.handle = hd.value.replace(/^@+/, "").trim() || target.name;
            target.kind = kd.value;
            const plain = C().specToPlainText(target.spec);
            if (plain) { target.appearancePrompt = plain; target.description = plain; }
            target.updatedAt = C().nowIso();
            saveProject();
            closeModal();
            render();
            notify("本章素材已更新", "ok");
          },
        },
      ], { wide: true });
    };
    draw();
  }

  /* ── Agent 导演助手抽屉（真实 DSH 会话）──────────────────────────────────── */
  function renderCopilotDrawer(container) {
    if (!state.copilotOpen) return;
    const dr = el("div", "dr-drawer");
    const hd = el("div", "dr-ph dr-between");
    hd.appendChild(el("span", "dr-pt", "Agent 导演助手（mtnode_director）"));
    const x = el("button", "dr-btn xs", "✕");
    x.onclick = () => { state.copilotOpen = false; render(); };
    hd.appendChild(x);
    dr.appendChild(hd);

    const bd = el("div", "dr-scroll");
    bd.dataset.drScroll = "copilot-body";
    bd.appendChild(el("div", "dr-mu", "直接下达自然语言导演指令，将通过 MTNode 真实 Agent 会话调用 mtnode_director 完成作品/分镜/提示词/生成/剪辑/导出全流程。"));

    // 模型选型（与主会话 #agentProvSel / #agentModelSel / #agentEffortSel / #agentPresetSel 双向同步）
    const st = typeof agentSessionState === "function" ? agentSessionState() : null;
    const modelCard = el("div", "dr-card");
    modelCard.dataset.copilotModelBar = "1";
    modelCard.style.marginTop = "8px";
    const mKv = el("div", "dr-kv");
    mKv.style.cssText = "grid-template-columns:64px minmax(0,1fr);gap:6px 8px;align-items:center;";

    const provSel = el("select", "dr-select sm");
    provSel.id = "drCopilotProvSel";
    const modelSel = el("select", "dr-select sm");
    modelSel.id = "drCopilotModelSel";
    const effortSel = el("select", "dr-select sm");
    effortSel.id = "drCopilotEffortSel";
    const presetSel = el("select", "dr-select sm");
    presetSel.id = "drCopilotPresetSel";

    const mtnodeList = typeof mtnodePiProviders === "function" ? (mtnodePiProviders() || []) : [];
    const getModelsForProv = (prov) => {
      const catalog = (typeof S !== "undefined" && S && S.providerCatalog) || {
        deepseek: [
          { id: "deepseek-flash", name: "DeepSeek-V4.1-Flash", input: ["text", "image"] },
          { id: "deepseek-v4-pro", name: "DeepSeek-V4-Pro", input: ["text"] },
        ],
        piai: [],
      };
      if (prov === "deepseek-official") {
        const dpNow = typeof dshProvider === "function" ? dshProvider() : null;
        if (dpNow && Array.isArray(dpNow.models) && dpNow.models.length) {
          return dpNow.models.map((m) => ({ id: String(m), name: "" }));
        }
        return (catalog.deepseek || []).map((m) => ({ id: m.id, name: m.name }));
      }
      const mp = mtnodeList.find((x) => "mtnode_" + x.route === prov);
      return ((mp && mp.models) || []).map((id) => ({ id, name: "" }));
    };

    const syncBackToSession = () => {
      try {
        if (typeof agentFlushSessionSaveQuiet === "function") agentFlushSessionSaveQuiet();
      } catch (_) {}
      try {
        if (typeof renderAgentSessionSidebar === "function") renderAgentSessionSidebar();
      } catch (_) {}
      try {
        const sProv = document.getElementById("agentProvSel");
        const sMod = document.getElementById("agentModelSel");
        const sEff = document.getElementById("agentEffortSel");
        const sPre = document.getElementById("agentPresetSel");
        if (st && sProv) sProv.value = st.provider || "";
        if (st && sMod) sMod.value = st.model || "";
        if (st && sEff) sEff.value = st.effort || "";
        if (st && sPre) sPre.value = st.preset || "";
        if (typeof renderAgentSession === "function") renderAgentSession();
      } catch (_) {}
    };

    const addOpt = (sel, value, label) => {
      const o = document.createElement("option");
      o.value = value;
      o.textContent = label;
      sel.appendChild(o);
    };

    // 填充提供商
    const dp = typeof dshProvider === "function" ? dshProvider() : null;
    const dsOk = typeof deepseekRouteSelectable === "function"
      ? deepseekRouteSelectable(typeof S !== "undefined" && S ? S.config : null)
      : true;
    if (dsOk) {
      addOpt(provSel, "deepseek-official", (dp && dp.name) || "DeepSeek 官方");
    }
    for (const p of mtnodeList) {
      addOpt(provSel, "mtnode_" + p.route, p.name);
    }
    let curProv = (st && st.provider) || (typeof preferredAgentProviderRoute === "function" ? preferredAgentProviderRoute() : "deepseek-official");
    if (provSel.options.length && ![...provSel.options].some((o) => o.value === curProv)) {
      curProv = typeof preferredAgentProviderRoute === "function"
        ? preferredAgentProviderRoute()
        : provSel.options[0].value;
      if (st) st.provider = curProv;
    }
    provSel.value = curProv;

    const fillCopilotModels = (prov) => {
      const items = getModelsForProv(prov);
      const list = items.slice();
      const cur = (st && st.model) || (items[0] && items[0].id) || "deepseek-flash";
      modelSel.innerHTML = "";
      if (cur && !list.some((x) => x.id === cur)) list.unshift({ id: cur, name: "" });
      const vis = new Set(
        typeof visionModelsForProvider === "function"
          ? (visionModelsForProvider(prov) || []).map((m) => m.id)
          : [],
      );
      for (const m of list) {
        const lbl = typeof modelLabel === "function" ? modelLabel(m, vis) : (m.name || m.id);
        addOpt(modelSel, m.id, lbl);
      }
      modelSel.value = cur;
      if (st && !st.model && cur) st.model = cur;
    };

    const fillCopilotEffort = (prov) => {
      const want = (st && st.effort) || "high";
      if (typeof syncEffortSelectForRoute === "function") {
        const pick = syncEffortSelectForRoute(effortSel, prov, want);
        if (st && st.effort !== pick) st.effort = pick;
      } else {
        effortSel.innerHTML = "";
        ["off", "low", "high", "xhigh", "max"].forEach((v) => addOpt(effortSel, v, v));
        effortSel.value = want;
      }
    };

    // 填充预设
    const defPreset = typeof AGENT_PRESET_DEFAULT === "string" ? AGENT_PRESET_DEFAULT : "minimal";
    if (typeof syncAssistPresetOptions === "function") {
      syncAssistPresetOptions(presetSel);
    } else if (typeof AGENT_PRESETS !== "undefined" && Array.isArray(AGENT_PRESETS)) {
      presetSel.innerHTML = "";
      AGENT_PRESETS.forEach((p) => addOpt(presetSel, p.id, p.labelKey || p.id));
    } else {
      addOpt(presetSel, defPreset, defPreset);
    }
    presetSel.value = (st && st.preset) || defPreset;

    fillCopilotModels(curProv);
    fillCopilotEffort(curProv);

    provSel.onchange = () => {
      const pv = provSel.value;
      if (st) {
        st.provider = pv;
        const first = getModelsForProv(pv)[0];
        st.model = first ? first.id : "";
      }
      fillCopilotModels(pv);
      fillCopilotEffort(pv);
      syncBackToSession();
    };
    modelSel.onchange = () => {
      if (st) st.model = modelSel.value;
      syncBackToSession();
    };
    effortSel.onchange = () => {
      if (st) st.effort = effortSel.value;
      syncBackToSession();
    };
    presetSel.onchange = () => {
      if (st) st.preset = presetSel.value;
      syncBackToSession();
    };

    mKv.append(
      el("span", "dr-mu", "提供商"), provSel,
      el("span", "dr-mu", "模型"), modelSel,
      el("span", "dr-mu", "思考强度"), effortSel,
      el("span", "dr-mu", "预设"), presetSel,
    );
    modelCard.appendChild(mKv);
    bd.appendChild(modelCard);

    const ta = el("textarea", "dr-textarea");
    ta.rows = 5;
    ta.style.marginTop = "8px";
    ta.placeholder = "例如：为当前章节补齐 3 个可灵 4.5 风格分镜并检查时间段覆盖率，然后同步到时间轴导出 NLE 工程包…";
    ta.value = state.copilotDraft;
    ta.oninput = () => { state.copilotDraft = ta.value; };
    bd.appendChild(ta);

    const sendB = el("button", "dr-btn pri", "发送给 Agent 执行");
    sendB.style.cssText = "width:100%;margin-top:8px;";
    sendB.onclick = async () => {
      const text = ta.value.trim();
      if (!text) return;
      if (st) {
        if (provSel.value) st.provider = provSel.value;
        if (modelSel.value) st.model = modelSel.value;
        if (effortSel.value) st.effort = effortSel.value;
        if (presetSel.value) st.preset = presetSel.value;
        syncBackToSession();
      }
      const w = state.project;
      const ch = curChapter();
      const ctxPrefix = w ? `[导演台上下文] workId=${w.id} (${w.name}), chapterId=${ch ? ch.id : ""} (${ch ? ch.title : ""}), 请使用 mtnode_director 工具操作。\n` : "";
      try {
        if (typeof agentSessionSend === "function") {
          agentSessionSend(ctxPrefix + text);
          notify("已派发至 Agent 会话执行", "ok");
          state.copilotDraft = "";
          ta.value = "";
        } else {
          notify("请在顶部切换到「会话」使用 mtnode_director 工具", "warn");
        }
      } catch (e) {
        notify("发送失败：" + ((e && e.message) || e), "err");
      }
    };
    bd.appendChild(sendB);
    const openSessB = el("button", "dr-btn sm", "打开完整会话");
    openSessB.type = "button";
    openSessB.style.cssText = "width:100%;margin-top:6px;";
    openSessB.onclick = () => {
      if (typeof setView === "function") setView("agent");
      else notify("请在顶部切换到「会话」视图", "warn");
    };
    bd.appendChild(openSessB);
    dr.appendChild(bd);
    container.appendChild(dr);
  }

  /* ── 主渲染入口 ─────────────────────────────────────────────────────────── */
  function render() {
    const pane = qid("directorPane");
    if (!pane) return;
    ensureVideoGenListener();
    if (ST() && typeof ST().closeContextMenu === "function") ST().closeContextMenu();
    if (ST() && typeof ST().stopCardAudio === "function") ST().stopCardAudio();
    if (!directorOwnerOk()) { pane.innerHTML = ""; return; }
    if (state.tab === "nle") {
      state.tab = "chapter";
      state.chapterSubTab = "nle";
    } else if (state.tab === "hub") {
      state.tab = "info";
    }
    const isNleActive = state.tab === "chapter" && state.chapterSubTab === "nle";
    if (!isNleActive && NLE()) NLE().stopPlayback();
    ensureSelection();

    const SCROLL_SEL = ".dr-scroll, .dr-nle-lanes, .dr-nle-heads, .dr-take-strip, .dr-grid-body, .dr-md-rich, .dr-md-src, .dr-pe-ta, [data-dr-scroll]";
    const scrollKeyOf = (n, idx) => n.dataset.drScroll || `${String(n.className || "").split(/\s+/)[0] || n.tagName}:${idx}`;
    const scrollSnap = new Map();
    pane.querySelectorAll(SCROLL_SEL).forEach((n, idx) => {
      scrollSnap.set(scrollKeyOf(n, idx), { top: n.scrollTop, left: n.scrollLeft });
    });

    pane.innerHTML = "";

    // 顶栏控件：优先挂载到 MTNode 全局第二排 #directorTopbarSlot，缺省回退至 #directorPane 顶部
    const hostSlot = qid("directorTopbarSlot");
    const tb = hostSlot || el("div", "dr-topbar");
    if (hostSlot) hostSlot.innerHTML = "";
    const sideOpen = !!(typeof S !== "undefined" && S && S.directorSide);
    const sideBtn = el("button", "dr-btn sm" + (sideOpen ? " on" : ""), "☰");
    sideBtn.id = "btnDirectorSidebar";
    sideBtn.type = "button";
    sideBtn.title = "文件边栏（查看与预览项目文件）";
    sideBtn.style.cssText = "padding:0 8px;min-width:30px;font-size:14px;";
    if (sideOpen) {
      sideBtn.style.borderColor = "var(--orange)";
      sideBtn.style.color = "var(--orange)";
    }
    sideBtn.onclick = () => {
      if (typeof toggleSidebar === "function") toggleSidebar();
      const nowOpen = !!(typeof S !== "undefined" && S && S.directorSide);
      sideBtn.classList.toggle("on", nowOpen);
      sideBtn.style.borderColor = nowOpen ? "var(--orange)" : "";
      sideBtn.style.color = nowOpen ? "var(--orange)" : "";
    };
    tb.appendChild(sideBtn);
    if (!hostSlot) {
      const brand = el("div", "dr-brand");
      brand.append(el("span", "dr-brand-dot"), el("span", "", "导演台"));
      tb.appendChild(brand);
    }

    const wSel = el("select", "dr-select sm");
    wSel.style.maxWidth = "180px";
    if (!state.projects.length) {
      const o = el("option", "", "暂无作品"); o.value = ""; wSel.appendChild(o);
    } else {
      state.projects.forEach((p) => {
        const o = el("option", "", p.name);
        o.value = p.id;
        if (state.project && state.project.id === p.id) o.selected = true;
        wSel.appendChild(o);
      });
    }
    wSel.onchange = () => loadProject(wSel.value);
    const refBtn = el("button", "dr-btn sm", "↻");
    refBtn.id = "btnDirectorRefresh";
    refBtn.type = "button";
    refBtn.title = "刷新作品列表与当前作品";
    refBtn.style.cssText = "padding:0 7px;min-width:28px;";
    refBtn.onclick = async () => {
      await refreshUi({ refreshBackends: state.tab === "info" || state.chapterSubTab === "audio" });
      notify("导演台已刷新", "ok");
    };
    const undoBtn = el("button", "dr-btn sm dr-icon-btn", "↶");
    undoBtn.id = "btnDirectorUndo";
    undoBtn.type = "button";
    undoBtn.title = "撤销（Ctrl+Z · 仅导演台）";
    undoBtn.disabled = !canUndoDirector();
    undoBtn.onclick = () => { undoDirector(); };

    const redoBtn = el("button", "dr-btn sm dr-icon-btn", "↷");
    redoBtn.id = "btnDirectorRedo";
    redoBtn.type = "button";
    redoBtn.title = "重做（Ctrl+Y / Ctrl+Shift+Z · 仅导演台）";
    redoBtn.disabled = !canRedoDirector();
    redoBtn.onclick = () => { redoDirector(); };

    const newW = el("button", "dr-btn pri sm", "+ 新建作品");
    newW.onclick = () => openNewWorkModal("short_drama");
    tb.append(wSel, refBtn, undoBtn, redoBtn, newW);

    if (state.project) {
      const seg = el("div", "dr-seg");
      TABS.forEach(([id, lbl]) => {
        const b = el("button", state.tab === id ? "on" : "", lbl);
        b.onclick = () => {
          state.tab = id;
          render();
        };
        seg.appendChild(b);
      });
      tb.appendChild(seg);

      if (state.tab === "chapter") {
        const chSel = el("select", "dr-select sm");
        chSel.style.maxWidth = "140px";
        (state.project.chapters || []).forEach((c) => {
          const o = el("option", "", c.title);
          o.value = c.id;
          if (state.chapterId === c.id) o.selected = true;
          chSel.appendChild(o);
        });
        chSel.onchange = () => { state.chapterId = chSel.value; state.selectedShotId = ""; render(); };
        const addCh = el("button", "dr-btn xs", "+ 章节");
        addCh.title = "新建章节（每章 = 1 条完整独立成片视频 / 单集）";
        addCh.onclick = () => {
          const idx = state.project.chapters.length + 1;
          const nc = C().createDefaultChapter(idx, `第 ${idx} 章`, {
            look: state.project.look,
            activatedGlobalDocIds: (state.project.global.docs || []).map((d) => d.id),
            activatedGlobalAssetIds: (state.project.global.assets || []).map((a) => a.id),
          });
          state.project.chapters.push(nc);
          state.chapterId = nc.id;
          state.selectedShotId = "";
          saveProject();
          render();
        };
        tb.append(chSel, addCh);
      }
    }

    tb.appendChild(el("div", "dr-spacer", ""));
    const pill = el("span", "dr-run-pill" + (state.activeRunKind === "done" ? " is-done" : state.activeRunKind === "err" ? " is-err" : ""), state.activeRunText || "");
    pill.id = "drRunPill";
    pill.style.display = state.activeRunText ? "inline-flex" : "none";
    if (state.activeRunKind === "done" || state.activeRunKind === "err") {
      pill.title = `${state.activeRunText}（点击隐藏）`;
      pill.onclick = () => setRunPill("", "");
    } else if (state.activeRunText) {
      pill.title = state.activeRunText;
    }
    const copBtn = el("button", "dr-btn sm" + (state.copilotOpen ? " on" : ""), "Agent 助手");
    copBtn.onclick = () => { state.copilotOpen = !state.copilotOpen; render(); };
    const vocabTopB = el("button", "dr-btn sm", "⚙ 词库");
    vocabTopB.id = "btnDirectorVocab";
    vocabTopB.type = "button";
    vocabTopB.title = "全局词库设置（视角 / 焦段 / 光影，跨作品生效）";
    vocabTopB.onclick = openGlobalVocabModal;
    const infoBtn = el("button", "dr-btn sm" + (state.tab === "info" ? " on" : ""), "信息");
    infoBtn.id = "btnDirectorInfo";
    infoBtn.type = "button";
    infoBtn.title = "作品打包导入/导出、画布同步、后端状态与 MCP 审计信息";
    infoBtn.onclick = () => {
      if (state.tab === "info") {
        state.tab = state.prevWorkTab && state.prevWorkTab !== "info" ? state.prevWorkTab : "global";
      } else {
        state.prevWorkTab = state.tab;
        state.tab = "info";
        refreshBackends();
        refreshMcp();
      }
      render();
    };
    tb.append(pill, vocabTopB, copBtn, infoBtn);
    if (!hostSlot) pane.appendChild(tb);

    // 「章节与片段」子页签条（分镜与视频生成 | 音频处理台 | 剪辑台）
    if (state.project && state.tab === "chapter") {
      const subBar = el("div", "dr-subtabs");
      const sSeg = el("div", "dr-seg");
      CHAPTER_SUBTABS.forEach(([id, lbl]) => {
        const b = el("button", state.chapterSubTab === id ? "on" : "", lbl);
        b.type = "button";
        b.onclick = () => {
          state.chapterSubTab = id;
          if (id === "audio") refreshBackends();
          render();
        };
        sSeg.appendChild(b);
      });
      subBar.appendChild(sSeg);
      const ch = curChapter();
      if (ch) {
        subBar.appendChild(el("span", "dr-mu", `${ch.title} · ${(ch.shots || []).length} 个片段`));
      }
      pane.appendChild(subBar);
    }

    // 主体区
    const body = el("div", "dr-body" + (state.project && state.tab === "chapter" ? " has-subtabs" : ""));
    if (!state.project && state.tab !== "info") {
      const ob = el("div", "dr-onboard");
      ob.appendChild(el("div", "", "创建你的第一部导演台作品"));
      ob.appendChild(el("div", "dr-mu", "以「作品」为顶层容器，统一管理全局文档（总方案/设定集/铁律）、素材库、多章节分镜、结构化提示词与轻量 NLE 剪辑。"));
      const grid = el("div", "dr-tpl-grid");
      C().PROJECT_TEMPLATES.forEach((t) => {
        const c = el("div", "dr-tpl-card");
        c.append(el("strong", "", t.name), el("span", "dr-mu", t.desc));
        c.onclick = () => openNewWorkModal(t.id);
        grid.appendChild(c);
      });
      ob.appendChild(grid);
      body.appendChild(ob);
    } else {
      const ctx = {
        state,
        project: state.project,
        projectDir: state.projectDir || "",
        chapter: curChapter(),
        saveProject,
        saveProjectNow,
        rerender: render,
        notify,
        openModal,
        closeModal,
        sendTextToLocalAgent,
        refreshProjects,
        loadProject,
        reloadCurrentWork,
        refreshBackends,
        refreshMcp,
        isActive: () => typeof S !== "undefined" && S && S.view === "director" && state.tab === "chapter" && state.chapterSubTab === "nle",
      };
      const isNleTarget = state.tab === "chapter" && state.chapterSubTab === "nle";
      if (!isNleTarget && window.MTDirectorNLE && typeof window.MTDirectorNLE.isFullscreen === "function" && window.MTDirectorNLE.isFullscreen()) {
        if (typeof window.MTDirectorNLE.exitFullscreen === "function") {
          try { window.MTDirectorNLE.exitFullscreen(); } catch (_) {}
        }
      }
      if (state.tab === "global") ST().renderGlobalView(body, ctx);
      else if (state.tab === "chapter") {
        if (state.chapterSubTab === "audio" && AU() && typeof AU().renderAudioStudioView === "function") {
          AU().renderAudioStudioView(body, ctx);
        } else if (state.chapterSubTab === "nle") {
          NLE().renderNleView(body, ctx);
        } else {
          renderChapterView(body);
        }
      } else {
        ST().renderHubView(body, ctx);
      }
    }
    pane.appendChild(body);
    renderCopilotDrawer(pane);

    const restoreScroll = (clearTarget) => {
      pane.querySelectorAll(SCROLL_SEL).forEach((n, idx) => {
        const k = scrollKeyOf(n, idx);
        const snap = scrollSnap.get(k);
        if (n.dataset.drScrollTargetTop !== undefined) {
          n.scrollTop = Number(n.dataset.drScrollTargetTop) || 0;
          if (clearTarget) delete n.dataset.drScrollTargetTop;
        } else if (snap) {
          n.scrollTop = snap.top;
        }
        if (n.dataset.drScrollTargetLeft !== undefined) {
          n.scrollLeft = Number(n.dataset.drScrollTargetLeft) || 0;
          if (clearTarget) delete n.dataset.drScrollTargetLeft;
        } else if (snap) {
          n.scrollLeft = snap.left;
        }
      });
    };
    restoreScroll(false);
    requestAnimationFrame(() => restoreScroll(true));
  }

  // 导出宿主钩子
  window.directorOwnerOk = directorOwnerOk;
  window.directorSyncEntry = directorSyncEntry;
  window.enterDirector = enterDirector;
  window.renderDirector = render;
  window.MTDirector = {
    isAllowed: directorOwnerOk,
    ownerOk: directorOwnerOk,
    enter: enterDirector,
    sync: directorSyncEntry,
    reload: reloadCurrentWork,
    refreshProjects,
    refreshUi,
    getHostCtx: () => ({
      project: state.project,
      chapter: curChapter(),
      saveProject,
      saveProjectNow,
      reloadCurrentWork,
      rerender: render,
      notify,
      openModal,
      closeModal,
      freshVideoProviders,
      h3Workflows: state.h3Workflows || [],
    }),
    undo: undoDirector,
    redo: redoDirector,
    canUndo: canUndoDirector,
    canRedo: canRedoDirector,
  };

  // 初始同步并监听登录态变化（立即执行一次，若 MTNodeAuth 稍后挂载则 50ms 后兜底订阅）
  let authSubscribed = false;
  function bindAuthOnce() {
    directorSyncEntry();
    ensureChangedSubscription();
    ensurePeekOutsideClose();
    ensureDirectorShortcuts();
    if (!authSubscribed && window.MTNodeAuth && typeof window.MTNodeAuth.onChange === "function") {
      authSubscribed = true;
      window.MTNodeAuth.onChange(() => directorSyncEntry());
    }
  }
  bindAuthOnce();
  setTimeout(bindAuthOnce, 50);
})();
