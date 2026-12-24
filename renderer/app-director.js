"use strict";
/* ============================================================================
 * renderer/app-director.js — MTNode 导演台 v3 主工作台
 * ----------------------------------------------------------------------------
 * 硬门禁：仅测试管理员账号 ms2308 可见、可进入（主进程 + 渲染层双重校验）。
 * 架构：作品 (Work) → 全局资产 (Docs/Assets) → 章节 (Chapter) → 分镜 (Shot) → NLE
 * 4 大工作区：作品全局 | 章节与分镜（结构化代码高亮+Hover+覆盖率自查+视频节点复用+引用筛选置灰） | 剪辑台 | 画布与中控
 * ========================================================================== */
(function () {
  const DIRECTOR_ALLOWED_ACCOUNTS = new Set(["ms2308", "tester"]);
  const DIRECTOR_ALLOWED_USER_IDS = new Set(["u_1c3d28284bd8f77a"]); // Nighteen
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
    video: "视频素材",
    audio: "音频素材",
  };
  const REF_GROUP_ORDER = ["character", "scene", "prop", "style", "image", "video", "audio"];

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
    globalMode: "dashboard", // dashboard | docs | assets | settings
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
    copilotOpen: false,
    copilotDraft: "",
    saveTimer: 0,
    changedTimer: 0,
    pendingChangedEvs: [],
    unsubProgress: null,
    unsubChanged: null,
    modalEl: null,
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
    img.loading = "lazy";
    img.decoding = "async";
    const isVid = /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(String(p || ""));
    img.src = thumbUrlOf(p, o.edge || 320);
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

  /* ── 管理员双重门禁 ─────────────────────────────────────────────────────── */
  function directorOwnerOk() {
    try {
      const A = window.MTNodeAuth;
      if (!A) return false;
      const snap = typeof A.state === "function" ? A.state() : A.state;
      const u = snap && snap.user;
      if (!u) return false;
      const uid = String(u.id || "").trim().toLowerCase();
      if (uid && DIRECTOR_ALLOWED_USER_IDS.has(uid)) return true;
      const username = String(u.username || "").trim().toLowerCase();
      if (username && DIRECTOR_ALLOWED_ACCOUNTS.has(username)) return true;
      const nickname = String(u.nickname || "").trim().toLowerCase();
      if (nickname && DIRECTOR_ALLOWED_ACCOUNTS.has(nickname)) return true;
      return false;
    } catch (_) {
      return false;
    }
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
    const ub = qid("btnDirectorUndo");
    if (ub) ub.disabled = !canUndoDirector();
    const rb = qid("btnDirectorRedo");
    if (rb) rb.disabled = !canRedoDirector();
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
    if (state.saveTimer) {
      clearTimeout(state.saveTimer);
      state.saveTimer = 0;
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
    if (state.saveTimer) {
      clearTimeout(state.saveTimer);
      state.saveTimer = 0;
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
      if (t.closest("#filePeek,#overlay,.mt-dialog,.dr-modal-mask,.dr-file-link,.dr-rg-thumb,.dr-take-media,.dr-video-play-btn,[data-dr-peek-trigger],.sf-peek,.sf-row")) return;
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

  async function saveProjectNow(opts) {
    if (!state.project || !directorOwnerOk()) return;
    if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = 0; }
    if (!(opts && opts.skipHistory)) recordHistoryIfChanged(false);
    const r = await api().directorSaveProject(state.project);
    if (r && r.ok && r.summary) {
      const idx = state.projects.findIndex((x) => x.id === r.summary.id);
      if (idx >= 0) state.projects[idx] = r.summary;
    }
    syncUndoRedoButtons();
  }

  function saveProject(debounce) {
    if (state.saveTimer) clearTimeout(state.saveTimer);
    if (debounce) {
      recordHistoryIfChanged(true);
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
        if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = 0; }
        await reloadCurrentWork();
      } else if (!state.saveTimer) {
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
        if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = 0; }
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
    const validModes = ["dashboard", "docs", "assets", "settings"];
    if (o.globalMode && validModes.includes(String(o.globalMode))) state.globalMode = String(o.globalMode);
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

  async function refreshBackends() {
    if (!E()) return;
    const res = await E().probeAllBackends();
    state.modelMatrix = res.matrix || [];
    state.breezePresets = res.breezePresets || [];
    state.audioProviders = typeof E().listAudioProviders === "function"
      ? E().listAudioProviders(res)
      : { voice: [], bgm: [], sfx: [], breezePresets: state.breezePresets };
    state.ffmpegStatus = res.ffmpeg || { available: false };
    state.videoProviders = typeof E().listVideoProvidersAndModels === "function" ? E().listVideoProvidersAndModels() : [];
    state.h3Workflows = typeof E().listH3Workflows === "function" ? await E().listH3Workflows() : [];
    render();
  }

  async function refreshMcp() {
    if (!E()) return;
    state.mcpLive = await E().readMcpLiveState();
    render();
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
    if (!state.unsubProgress && E()) {
      state.unsubProgress = E().subscribeProgress((kind, d) => {
        const msg = (d && (d.message || d.stage || d.status)) || "";
        if (msg) {
          state.activeRunText = `[${kind}] ${msg}`;
          const pill = qid("drRunPill");
          if (pill) { pill.textContent = state.activeRunText; pill.style.display = "inline-flex"; }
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
  function closeModal() {
    if (state.modalEl && state.modalEl.parentNode) state.modalEl.parentNode.removeChild(state.modalEl);
    state.modalEl = null;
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
    closeModal();
    const o = opts && typeof opts === "object" ? opts : {};
    const mask = el("div", "dr-modal-mask");
    mask.dataset.drModalTitle = String(title || "");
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
    xBtn.onclick = closeModal;
    hdActs.append(maxBtn, xBtn);
    hd.appendChild(hdActs);
    const bd = el("div", "dr-modal-bd");
    if (contentEl) bd.appendChild(contentEl);
    const ft = el("div", "dr-modal-ft");
    (buttons || []).forEach((b) => {
      const btn = el("button", "dr-btn" + (b.primary ? " pri" : "") + (b.danger ? " bad" : ""), b.label);
      btn.type = "button";
      btn.onclick = () => b.onClick && b.onClick();
      ft.appendChild(btn);
    });
    box.append(hd, bd, ft);
    mask.appendChild(box);
    const onEsc = (e) => { if (e.key === "Escape") { closeModal(); document.removeEventListener("keydown", onEsc); } };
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
      `3. 创建章节（chapter_create）并编排片段（shot_batch_upsert，含分镜列表 subShots 与按品牌 promptTargets）；`,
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

  function showHoverCard(asset, x, y, isReferenced) {
    hideHoverCard();
    if (!asset) return;
    const card = el("div", "dr-hover-card");
    const kindMeta = (C().ASSET_KINDS || []).find((k) => k.id === asset.kind) || {};
    const dom = typeof C().mediaDomainOfAsset === "function" ? C().mediaDomainOfAsset(asset) : "image";
    const head = el("div", "dr-hover-head");
    head.appendChild(el("span", "", `@${asset.handle || asset.name}`));
    const tags = el("div", "dr-hover-head-tags");
    tags.appendChild(el("span", "dr-chip", kindMeta.label || (dom === "video" ? "视频" : dom === "audio" ? "音频" : asset.kind || "素材")));
    tags.appendChild(el("span", isReferenced ? "dr-chip ok" : "dr-chip wa", isReferenced ? "已引用" : "未引用"));
    head.appendChild(tags);
    card.appendChild(head);

    const tp = C().assetThumbPathOf(asset) || asset.mediaPath || "";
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

    const scopeText = asset._source === "global" ? "全局素材" : "本章素材";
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
    const spans = hl.querySelectorAll(".dr-tok-ref[data-asset-id]");
    let bestFuzzy = null;
    let bestDist = Infinity;
    for (const sp of spans) {
      if (!sp || !sp.dataset || !sp.dataset.assetId) continue;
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

  function bindPromptRefHover(ta, hl, effAssets, shot) {
    if (!ta || !hl) return;
    ta.addEventListener("mousemove", (e) => {
      const hit = hitRefSpan(hl, ta, e.clientX, e.clientY);
      if (hit && hit.dataset.assetId) {
        const ast = (effAssets || []).find((a) => a && a.id === hit.dataset.assetId);
        if (ast) {
          showHoverCard(ast, e.clientX, e.clientY, C().shotIsRefActive(shot, ast.id));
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

  function showAcPop(ta, query, effAssets, shot) {
    const q = String(query || "").toLowerCase();
    const items = effAssets.filter((a) => !q || String(a.handle || a.name).toLowerCase().includes(q) || String(a.name).toLowerCase().includes(q)).slice(0, 8);
    if (!items.length) { hideAcPop(); return; }
    state.acItems = items;
    state.acIndex = 0;
    if (!state.acEl) {
      state.acEl = el("div", "dr-ac-pop");
      document.body.appendChild(state.acEl);
    }
    const r = ta.getBoundingClientRect();
    state.acEl.style.left = `${Math.min(window.innerWidth - 250, r.left + 14)}px`;
    state.acEl.style.top = `${Math.min(window.innerHeight - 230, r.top + 38)}px`;
    state.acEl.innerHTML = "";
    items.forEach((a, idx) => {
      const it = el("div", "dr-ac-item" + (idx === state.acIndex ? " on" : ""));
      it.append(el("span", "dr-chip", a._source === "global" ? "全" : "章"), el("span", "", "@" + (a.handle || a.name)), el("span", "dr-mu", a.name));
      it.onmousedown = (ev) => {
        ev.preventDefault();
        insertAtHandle(ta, shot, a);
        hideAcPop();
      };
      state.acEl.appendChild(it);
    });
  }

  function insertAtHandle(ta, shot, asset) {
    const pos = ta.selectionStart || 0;
    const before = ta.value.slice(0, pos).replace(/@[^\s@]*$/, "");
    const after = ta.value.slice(pos);
    const ins = "@" + (asset.handle || asset.name) + " ";
    ta.value = before + ins + after;
    shot.promptText = ta.value;
    shot.visualPrompt = ta.value;
    if (!C().shotIsRefActive(shot, asset.id)) {
      shot.refs.push({ assetId: asset.id, source: asset._source || "global", role: C().defaultRefRoleForAsset(asset), variant: "" });
    }
    saveProject(true);
    ta.focus();
    ta.selectionStart = ta.selectionEnd = before.length + ins.length;
    render();
  }

  /* ── 结构化代码高亮分镜提示词编辑器 ───────────────────────────────────── */
  function buildHighlightedHtml(text, effAssets, shot) {
    const tokens = C().tokenizeStructuredPrompt(text, effAssets, shot);
    let html = "";
    for (const tok of tokens) {
      const txt = escHtml(tok.text);
      if (tok.type === "section_tag") html += `<span class="dr-tok-tag">${txt}</span>`;
      else if (tok.type === "time_seg") html += `<span class="dr-tok-time">${txt}</span>`;
      else if (tok.type === "asset_ref") {
        const cls = !tok.resolved ? "dr-tok-ref missing" : tok.referenced ? "dr-tok-ref" : "dr-tok-ref unlinked";
        html += `<span class="${cls}" data-handle="${escHtml(tok.handle)}" data-asset-id="${escHtml(tok.assetId)}">${txt}</span>`;
      } else if (tok.type === "camera_kw") html += `<span class="dr-tok-cam">${txt}</span>`;
      else if (tok.type === "audio_kw") html += `<span class="dr-tok-aud">${txt}</span>`;
      else if (tok.type === "rule_kw") html += `<span class="dr-tok-rule">${txt}</span>`;
      else html += txt;
    }
    if (String(text || "").endsWith("\n")) html += " ";
    return html;
  }

  function buildPseudoDescHtml(text, effAssets, shot) {
    const tokens = C().tokenizePseudoShotDesc(text, effAssets, shot);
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
        html += `<span class="${cls}" data-asset-id="${escHtml(tk.assetId || "")}">${escHtml(tk.text)}</span>`;
      } else html += escHtml(tk.text);
    }
    return html + "\n";
  }

  function renderShotDescEditor(shot, _work, _chapter, effAssets) {
    const wrap = el("div", "dr-pe-wrap");
    const stage = el("div", "dr-pe-stage");
    stage.style.minHeight = "110px";
    const hl = el("div", "dr-pe-hl");
    const ta = document.createElement("textarea");
    ta.className = "dr-pe-ta";
    ta.spellcheck = false;
    ta.placeholder = "描述画面节奏、主体动作与 @素材引用…";
    ta.value = shot.storyDesc || "";
    hl.innerHTML = buildPseudoDescHtml(ta.value, effAssets, shot);

    ta.addEventListener("scroll", () => { hl.scrollTop = ta.scrollTop; hl.scrollLeft = ta.scrollLeft; });
    ta.addEventListener("input", () => {
      shot.storyDesc = ta.value;
      hl.innerHTML = buildPseudoDescHtml(ta.value, effAssets, shot);
      saveProject(true);
      const pos = ta.selectionStart || 0;
      const m = ta.value.slice(0, pos).match(/@([^\s@]{0,24})$/);
      if (m) showAcPop(ta, m[1], effAssets, shot);
      else hideAcPop();
    });
    ta.addEventListener("blur", () => { setTimeout(hideAcPop, 180); });
    ta.addEventListener("keydown", (e) => {
      if (state.acEl && state.acItems.length) {
        if (e.key === "Escape") { hideAcPop(); e.preventDefault(); }
        else if (e.key === "Enter" || e.key === "Tab") {
          e.preventDefault();
          insertAtHandle(ta, shot, state.acItems[state.acIndex] || state.acItems[0]);
          hideAcPop();
        }
      }
    });
    bindPromptRefHover(ta, hl, effAssets, shot);
    stage.append(hl, ta);
    wrap.appendChild(stage);
    return wrap;
  }

  function renderSubShotCardEditor(subShot, segShot, _work, _chapter, effAssets) {
    const wrap = el("div", "dr-pe-wrap dr-subshot-pe");
    const stage = el("div", "dr-pe-stage dr-subshot-stage");
    const hl = el("div", "dr-pe-hl");
    const ta = document.createElement("textarea");
    ta.className = "dr-pe-ta";
    ta.spellcheck = false;
    ta.placeholder = "分镜画面动作、构图与 @引用…";
    ta.value = subShot.description || "";
    hl.innerHTML = buildPseudoDescHtml(ta.value, effAssets, segShot);

    ta.addEventListener("scroll", () => { hl.scrollTop = ta.scrollTop; hl.scrollLeft = ta.scrollLeft; });
    ta.addEventListener("input", () => {
      subShot.description = ta.value;
      hl.innerHTML = buildPseudoDescHtml(ta.value, effAssets, segShot);
      saveProject(true);
      const pos = ta.selectionStart || 0;
      const m = ta.value.slice(0, pos).match(/@([^\s@]{0,24})$/);
      if (m) showAcPop(ta, m[1], effAssets, segShot);
      else hideAcPop();
    });
    ta.addEventListener("blur", () => { setTimeout(hideAcPop, 180); });
    ta.addEventListener("keydown", (e) => {
      if (state.acEl && state.acItems.length) {
        if (e.key === "Escape") { hideAcPop(); e.preventDefault(); }
        else if (e.key === "Enter" || e.key === "Tab") {
          e.preventDefault();
          insertAtHandle(ta, segShot, state.acItems[state.acIndex] || state.acItems[0]);
          hideAcPop();
        }
      }
    });
    bindPromptRefHover(ta, hl, effAssets, segShot);
    stage.append(hl, ta);
    wrap.appendChild(stage);
    return wrap;
  }

  function renderPromptEditor(shot, work, chapter, effAssets) {
    const wrap = el("div", "dr-pe-wrap");
    const fps = Number(work.look && work.look.fps) || 24;
    const tb = el("div", "dr-pe-toolbar");

    const fmtSel = el("select", "dr-select sm");
    C().PROMPT_FORMATS.forEach((f) => {
      const o = el("option", "", f.label);
      o.value = f.id;
      if ((shot.promptFormat || "auto") === f.id) o.selected = true;
      fmtSel.appendChild(o);
    });
    const effFmt = C().resolveEffectivePromptFormat(shot);
    fmtSel.onchange = () => { shot.promptFormat = fmtSel.value; saveProject(); render(); };

    const covChip = el("span", "dr-chip", "");
    const alignBtn = el("button", "dr-btn xs", "");
    alignBtn.type = "button";
    alignBtn.style.display = "none";

    const polishBtn = el("button", "dr-btn xs cyan", "AI 润色");
    polishBtn.type = "button";
    polishBtn.title = "打开视频提示词编辑器（Skill 自检 / @引用预览 / 批注与 Diff）";
    polishBtn.onclick = async () => {
      if (typeof window.openVideoPromptEditor === "function") {
        const activeTarget = Array.isArray(shot.promptTargets)
          ? shot.promptTargets.find((t) => t.targetId === shot.activePromptTargetId && t.category === "video") || null
          : null;
        const vn = shot.videoNode || {};
        const vNode = {
          id: "dr_vpe_" + shot.id,
          kind: "proc_video",
          title: `${shot.code}${shot.title ? " · " + shot.title : ""}`,
          prompt: String((activeTarget && activeTarget.prompt) || shot.promptText || ""),
          negativePrompt: String((activeTarget && activeTarget.negativePrompt) || shot.negativePrompt || ""),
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
          const pushCand = (title, ast) => {
            const t = String(title || "").trim().replace(/^@+/, "");
            if (!t || seen.has(t.toLowerCase())) return;
            seen.add(t.toLowerCase());
            const dom = typeof C().mediaDomainOfAsset === "function" ? C().mediaDomainOfAsset(ast) : "image";
            out.push({
              id: ast.id + ":" + t,
              title: t,
              kind: dom === "video" ? "input_video" : dom === "audio" ? "input_audio" : "input_image",
              __directorAsset: ast,
            });
          };
          (effAssets || []).forEach((a) => {
            if (!a) return;
            const h = String(a.handle || a.name || "").trim().replace(/^@+/, "");
            pushCand(h, a);
            // 同步投放短编号前缀（如 S01_border_forest_calm -> S01）
            const prefixM = /^([A-Za-z0-9]+)[_·\-\s]/.exec(h);
            if (prefixM && prefixM[1].length >= 2) pushCand(prefixM[1], a);
            if (a.name && a.name !== h) pushCand(a.name, a);
          });
          return out;
        };
        const hostAdapter = {
          workspaceDir: String(work.workspaceDir || ""),
          getRefCandidates: buildRefCandidates,
          resolveAtPreview: (tokenText) => {
            const key = String(tokenText || "").trim().replace(/^@+/, "");
            if (!key) return null;
            const ast = C().findAssetByHandle(key, effAssets, shot);
            if (!ast) return null;
            const thumb = C().assetThumbPathOf(ast) || ast.mediaPath || "";
            const isImg = thumb && /\.(png|jpe?g|webp|bmp|gif|avif|svg)$/i.test(thumb);
            const isVid = thumb && /\.(mp4|webm|mov|mkv|m4v|avi)$/i.test(thumb);
            const isAud = thumb && /\.(mp3|wav|m4a|ogg|flac|aac)$/i.test(thumb);
            const isRef = C().shotIsRefActive(shot, ast.id);
            const kindMeta = (C().ASSET_KINDS || []).find((k) => k.id === ast.kind) || {};
            return {
              kind: isImg ? "image" : isVid ? "video" : isAud ? "audio" : "text",
              kindLabel: `${kindMeta.label || "素材"} · ${isRef ? "已引用" : "未引用"}`,
              title: ast.handle || ast.name || key,
              path: thumb,
              url: thumb ? mediaUrlOf(thumb) : "",
              excerpt: String(ast.appearancePrompt || ast.description || "").slice(0, 320),
            };
          },
          onSave: (savedNode) => {
            const nextText = String(savedNode.prompt || "");
            const nextNeg = String(savedNode.negativePrompt || "");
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
            saveProject();
            render();
          },
        };
        await saveProjectNow();
        await window.openVideoPromptEditor(vNode, { hostAdapter });
        return;
      }
      notify("正在调用文本模型润色…", "ok");
      const r = await E().polishShotPromptWithAi(shot, work);
      if (!r || !r.ok) { notify((r && r.error) || "润色失败", "err"); return; }
      shot.promptText = r.text;
      shot.visualPrompt = r.text;
      saveProject();
      render();
    };

    const compBtn = el("button", "dr-btn xs", "预览编译结果");
    compBtn.onclick = () => {
      const comp = C().compileShotPrompt(shot, work, chapter, shot.promptFormat);
      const bd = el("div", "dr-col");
      bd.appendChild(el("div", "dr-chip or", `适配格式：${comp.dialect} · 参考图 ${comp.refImages.length} 张 · 注入铁律 ${comp.activeIronRules.length} 条`));
      if (comp.unresolvedHandles.length) bd.appendChild(el("div", "dr-chip er", "未解析引用：@" + comp.unresolvedHandles.join("、@")));
      const pre = el("textarea", "dr-textarea dr-mono"); pre.rows = 10; pre.readOnly = true; pre.value = comp.prompt;
      bd.appendChild(pre);
      openModal(`${shot.code} 编译预览`, bd, [
        { label: "复制", onClick: () => { if (typeof appClipboardWrite === "function") appClipboardWrite(comp.prompt); notify("已复制编译结果", "ok"); } },
        { label: "关闭", primary: true, onClick: closeModal },
      ]);
    };

    tb.append(el("span", "dr-mu", "提示词格式"), fmtSel, el("span", "dr-chip run", effFmt), covChip, alignBtn, polishBtn, compBtn);
    wrap.appendChild(tb);

    // 同步双层高亮编辑区
    const stage = el("div", "dr-pe-stage");
    const hl = el("div", "dr-pe-hl");
    const ta = document.createElement("textarea");
    ta.className = "dr-pe-ta";
    ta.spellcheck = false;
    ta.placeholder = "输入结构化分镜提示词：支持 <标签>、【块】、[0s-3s] / 镜头1 · 2.50秒（60帧）、@素材引用 与铁律高亮…";
    ta.value = shot.promptText || "";
    hl.innerHTML = buildHighlightedHtml(ta.value, effAssets, shot);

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
    updateCoverage();

    ta.addEventListener("scroll", () => { hl.scrollTop = ta.scrollTop; hl.scrollLeft = ta.scrollLeft; });
    ta.addEventListener("input", () => {
      shot.promptText = ta.value;
      shot.visualPrompt = ta.value;
      hl.innerHTML = buildHighlightedHtml(ta.value, effAssets, shot);
      updateCoverage();
      saveProject(true);
      const pos = ta.selectionStart || 0;
      const m = ta.value.slice(0, pos).match(/@([^\s@]{0,24})$/);
      if (m) showAcPop(ta, m[1], effAssets, shot);
      else hideAcPop();
    });
    ta.addEventListener("blur", () => { setTimeout(hideAcPop, 180); });
    ta.addEventListener("keydown", (e) => {
      if (state.acEl && state.acItems.length) {
        if (e.key === "Escape") { hideAcPop(); e.preventDefault(); }
        else if (e.key === "Enter" || e.key === "Tab") {
          e.preventDefault();
          insertAtHandle(ta, shot, state.acItems[state.acIndex] || state.acItems[0]);
          hideAcPop();
        }
      }
    });
    bindPromptRefHover(ta, hl, effAssets, shot);

    stage.append(hl, ta);
    wrap.append(stage);
    return wrap;
  }

  /* ── 视频节点等价配置面板（按实际视频平台/MCP 能力定制参数）──────────── */
  function renderVideoNodeConfig(shot) {
    const vn = shot.videoNode || (shot.videoNode = C().createDefaultVideoNode({}, state.project.look));
    vn.audio = true; // 原生声音默认必开，如需制约请用负向提示词或提示词约束
    const card = el("div", "dr-card");
    card.style.marginTop = "10px";

    const engineType = vn.engineType || "cloud";
    const provs = state.videoProviders || [];
    const curProv = engineType === "cloud"
      ? (provs.find((x) => x.id === vn.providerId) || null)
      : null;
    const rawCfgProv = curProv && typeof S !== "undefined" && S && S.config && Array.isArray(S.config.providers)
      ? S.config.providers.find((x) => x && x.id === curProv.id)
      : null;
    const pType = String((curProv && curProv.type) || (rawCfgProv && rawCfgProv.type) || "").toLowerCase();
    const pChannel = String((rawCfgProv && (rawCfgProv.videoChannel || rawCfgProv.channel || rawCfgProv.jimengChannel)) || (curProv && curProv.channel) || "").toLowerCase();

    const isKlingMcp = pType === "video_kling_mcp";
    const isHappyWan = pType === "video_happywan" || pType === "video_bailian_mcp";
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
    hdr.appendChild(el("span", "dr-lbl", "视频生成配置（与画布视频节点等价）"));
    const moreB = el("button", "dr-btn xs", state.showMoreVideoOpts ? `收起${advTitle}` : advTitle);
    moreB.onclick = () => { state.showMoreVideoOpts = !state.showMoreVideoOpts; render(); };
    hdr.appendChild(moreB);
    card.appendChild(hdr);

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
        const o = el("option", "", `${p.name}${p.healthy ? "" : ` · ${p.stateText || "未就绪"}`}`);
        o.value = p.id;
        if (vn.providerId === p.id) o.selected = true;
        pSel.appendChild(o);
      });
      pSel.onchange = () => {
        vn.providerId = pSel.value;
        const hit = provs.find((x) => x.id === vn.providerId);
        vn.model = (hit && hit.models && hit.models[0]) || "";
        saveProject();
        render();
      };
      row.appendChild(pSel);

      const mSel = el("select", "dr-select sm");
      const ms = (curProv && curProv.models) || [];
      if (!ms.length) { const om = el("option", "", "（默认模型）"); om.value = ""; mSel.appendChild(om); }
      ms.forEach((m) => { const o = el("option", "", m); o.value = m; if (vn.model === m) o.selected = true; mSel.appendChild(o); });
      mSel.onchange = () => { vn.model = mSel.value; saveProject(); render(); };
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

    const resSel = el("select", "dr-select sm");
    ["480P", "720P", "1080P"].forEach((r) => {
      const o = el("option", "", r); o.value = r;
      if ((isMagi2 ? "1080P" : String(vn.resolution || "720P").toUpperCase()) === r) o.selected = true;
      resSel.appendChild(o);
    });
    if (isMagi2) { resSel.disabled = true; resSel.title = "MAGI-2 固定输出 1080P"; vn.resolution = "1080P"; }
    resSel.onchange = () => { vn.resolution = resSel.value; saveProject(); };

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
    };
    row.append(resSel, ratioSel, durInpV, el("span", "dr-mu", "s"));
    card.appendChild(row);

    // 反向提示词（始终显示，双向同步 shot.negativePrompt / vn.negativePrompt / activeVidTarget.negativePrompt）
    const activeVidTargetAlways = Array.isArray(shot.promptTargets)
      ? shot.promptTargets.find((t) => t && t.targetId === shot.activePromptTargetId && t.category === "video") || null
      : null;
    const negWrapAlways = el("div", "dr-col-xs");
    negWrapAlways.style.marginTop = "8px";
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
    card.appendChild(negWrapAlways);

    if (state.showMoreVideoOpts) {
      const adv = el("div", "dr-kv");
      adv.style.marginTop = "8px";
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
        addCheckField("提示词增强", !!vn.enhancePrompt, (v) => { vn.enhancePrompt = v; render(); });
        addSeedField();
      } else if (isMagi2) {
        addCheckField("提示词增强", !!vn.enhancePrompt, (v) => { vn.enhancePrompt = v; render(); });
        addSeedField();
        const mTip = el("div", "dr-mu", "分辨率固定 1080P；首尾帧自动路由 Ark（不传 watermark）。");
        mTip.style.marginTop = "6px";
        card.appendChild(mTip);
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
          card.appendChild(cliTip);
        }
      } else if (isUpdreamMcp) {
        const upTip = el("div", "dr-mu", "Updream CLI 仅透传公共参数（时长 / 分辨率 / 画幅）与参考素材，无额外参数。");
        upTip.style.marginTop = "6px";
        card.appendChild(upTip);
      } else if (isGenericMcp) {
        addSeedField();
        addCheckField("返回尾帧图", vn.returnLastFrame !== false, (v) => { vn.returnLastFrame = v; render(); });
        addCheckField("添加 AI 水印", !!vn.watermark, (v) => { vn.watermark = v; render(); });
        addCheckField("提示词增强", !!vn.enhancePrompt, (v) => { vn.enhancePrompt = v; render(); });
      } else {
        addSeedField();
        hasAdvRows = true;
        adv.appendChild(el("span", "dr-mu", "附加参数 JSON"));
        const ep = ST() && ST().createAutoTextarea
          ? ST().createAutoTextarea("dr-textarea sm dr-mono dr-auto-ta", { rows: 2, value: vn.extraParams || "", placeholder: "可选，透传给自定义视频 API" })
          : el("textarea", "dr-textarea sm dr-mono dr-auto-ta");
        ep.rows = 2;
        ep.value = vn.extraParams || "";
        ep.placeholder = "可选，透传给自定义视频 API";
        ep.onchange = () => { vn.extraParams = ep.value; saveProject(); };
        adv.appendChild(ep);
      }

      if (hasAdvRows) card.appendChild(adv);
    }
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
      const addSh = el("button", "dr-btn pri sm", "+ 新建片段");
      addSh.style.cssText = "width:100%;margin-bottom:8px;";
      addSh.onclick = () => {
        const code = "S" + String(ch.shots.length + 1).padStart(2, "0");
        const ns = C().createEmptyShot({ code, order: ch.shots.length + 1, title: "" }, w.look);
        ch.shots.push(ns);
        state.selectedShotId = ns.id;
        saveProject();
        render();
      };
      lSc.appendChild(addSh);
      (ch.shots || []).forEach((s, shotIdx) => {
        const take = C().selectedTakeOf(s);
        const tp = (take && take.path) || (s.continuity && s.continuity.startFramePath) || "";
        const subCnt = Array.isArray(s.subShots) ? s.subShots.length : 1;
        const takeCnt = Array.isArray(s.takes) ? s.takes.length : 0;
        const item = el("div", "dr-shot-item" + (sh && sh.id === s.id ? " on" : ""));
        const th = el("div", "dr-shot-thumb");
        if (tp && /\.(png|jpe?g|webp|bmp|gif|avif|svg|mp4|mov|webm|mkv|avi|m4v)$/i.test(tp)) {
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
        meta.append(r1, r2);
        item.append(th, meta);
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
      const genVidB = el("button", "dr-btn pri sm", "生成视频");
      genVidB.onclick = async () => {
        if (!window.MTDirectorMcp || typeof window.MTDirectorMcp.execute !== "function") {
          notify("导演台执行桥未就绪", "err");
          return;
        }
        notify(`正在为 ${sh.code} 生成视频…`, "ok");
        const r = await window.MTDirectorMcp.execute("generate_shot_video", { workId: w.id, chapterId: ch.id, shotId: sh.id }, { fromUi: true });
        if (!r || !r.ok) { notify((r && r.error) || "视频生成失败", "err"); return; }
        notify(`${sh.code} 视频生成完成`, "ok");
        await reloadCurrentWork();
      };
      const delShB = el("button", "dr-btn xs bad", "删");
      delShB.title = "删除该片段";
      delShB.onclick = () => {
        ch.shots = ch.shots.filter((x) => x.id !== sh.id);
        state.selectedShotId = (ch.shots[0] && ch.shots[0].id) || "";
        saveProject();
        render();
      };
      mPh.append(codeInp, titleInp, durInp, el("span", "dr-mu", "s"), el("div", "dr-spacer", ""), stagePvB, genImgB, genVidB, delShB);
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

      // 片段内多镜头分镜拆解（大卡片 Grid，每个分镜独立时长/视角/焦段/光影/3D白模预演）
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
        tbBox.title = "点击右侧预览白模图";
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
      segPvLeft.append(
        el("span", "dr-mu", "片段 3D 白模预演："),
        el("span", segStatus.length ? "dr-chip ok" : "dr-chip", segStatus.length ? segStatus.join(" · ") : "未建白模"),
      );
      const segPvOpenB = el("button", "dr-btn xs cyan", "打开 3D 白模预演");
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
      segPvBar.append(segPvLeft, segPvOpenB);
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

        const hd = el("div", "dr-subshot-hd");
        hd.appendChild(el("span", "dr-chip run dr-mono", `#${idx + 1}`));
        const tcChip = el("span", "dr-chip dr-mono", `${span.startSec.toFixed(1)}–${span.endSec.toFixed(1)}s`);
        tcChip.title = "在片段内的累计时间区间";
        hd.appendChild(tcChip);
        const stInp = el("input", "dr-input sm");
        stInp.style.cssText = "flex:1;min-width:80px;";
        stInp.placeholder = `分镜 ${idx + 1} 标题`;
        stInp.value = ss.title || "";
        stInp.onchange = () => { ss.title = stInp.value; saveProject(); };
        const dInp = el("input", "dr-input sm dr-mono");
        dInp.type = "number"; dInp.step = "0.5"; dInp.min = "0.5"; dInp.style.width = "52px";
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
        const mvL = el("button", "dr-btn xs", "◀");
        mvL.type = "button"; mvL.disabled = idx === 0; mvL.title = "前移";
        mvL.onclick = () => {
          const tmp = sh.subShots[idx - 1]; sh.subShots[idx - 1] = ss; sh.subShots[idx] = tmp;
          saveProject(); render();
        };
        const mvR = el("button", "dr-btn xs", "▶");
        mvR.type = "button"; mvR.disabled = idx === sh.subShots.length - 1; mvR.title = "后移";
        mvR.onclick = () => {
          const tmp = sh.subShots[idx + 1]; sh.subShots[idx + 1] = ss; sh.subShots[idx] = tmp;
          saveProject(); render();
        };
        const dupB = el("button", "dr-btn xs", "复制");
        dupB.type = "button";
        dupB.onclick = () => {
          const cp = C().createDefaultSubShot(Object.assign({}, C().clone(ss), { id: undefined, title: (ss.title || `分镜 ${idx + 1}`) + " 副本" }), sh.subShots.length);
          sh.subShots.splice(idx + 1, 0, cp);
          saveProject(); render();
        };
        const rmB = el("button", "dr-btn xs bad", "✕");
        rmB.type = "button"; rmB.disabled = sh.subShots.length <= 1; rmB.title = "删除该分镜";
        rmB.onclick = () => { sh.subShots.splice(idx, 1); saveProject(); render(); };
        hd.append(stInp, dInp, el("span", "dr-mu", "s"), jumpPvB, mvL, mvR, dupB, rmB);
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
        attrs.append(
          mkAttr("景别", szSel),
          mkAttr("运镜", mvSel),
          mkAttr("视角", angSel),
          mkAttr("焦段", focSel),
          mkAttr("光影", ltSel),
        );
        card.appendChild(attrs);

        // 分镜描述编辑（带语法上色、@联想与 Hover）
        card.appendChild(renderSubShotCardEditor(ss, sh, w, ch, effAssets));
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

      // 模型提示词（按品牌划分，同类型品牌共用，跨类型提示重新生成）
      const l2 = el("div", "dr-layer-card");
      const l2Hd = el("div", "dr-layer-hd");
      l2Hd.append(el("span", "dr-layer-badge l2", "模型提示词（按品牌）"), el("span", "dr-mu", "同类型模型共用 · 跨类型需重生成"));
      l2.appendChild(l2Hd);

      const engBrandId = typeof C().brandOfModel === "function"
        ? C().brandOfModel(sh.videoNode && sh.videoNode.model, sh.videoNode && sh.videoNode.providerId, "video")
        : "generic";
      const compat = typeof C().resolvePromptForBrand === "function"
        ? C().resolvePromptForBrand(sh, engBrandId, "video")
        : null;
      if (compat && compat.desiredBrand) {
        const cb = el("div", "dr-brand-compat " + (compat.status === "exact" ? "is-exact" : compat.status === "shared" ? "is-shared" : "is-warn"));
        const msg = compat.status === "exact"
          ? `✓ 当前引擎品牌「${compat.desiredBrand.label}」已有专属提示词`
          : compat.status === "shared"
            ? `⇄ 当前品牌「${compat.desiredBrand.label}」共用同类型提示词（来自 ${compat.sharedFromBrand.label} · ${compat.familyLabel}）`
            : `⚠ 当前品牌「${compat.desiredBrand.label}」与已有提示词类型不兼容，需由 Agent 或本地 AI 重新生成`;
        cb.appendChild(el("span", "", msg));
        if (compat.status !== "exact") {
          const addBrandB = el("button", "dr-btn xs" + (compat.status === "needs_regen" ? " pri" : ""), compat.status === "shared" ? "单独定制" : `添加「${compat.desiredBrand.label}」品牌`);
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
        imgHl.innerHTML = buildHighlightedHtml(pta.value, effAssets, sh);
        pta.addEventListener("scroll", () => { imgHl.scrollTop = pta.scrollTop; imgHl.scrollLeft = pta.scrollLeft; });
        pta.addEventListener("input", () => {
          activeShotTarget.prompt = pta.value;
          activeShotTarget.source = "manual";
          imgHl.innerHTML = buildHighlightedHtml(pta.value, effAssets, sh);
          saveProject(true);
          const pos = pta.selectionStart || 0;
          const m = pta.value.slice(0, pos).match(/@([^\s@]{0,24})$/);
          if (m) showAcPop(pta, m[1], effAssets, sh);
          else hideAcPop();
        });
        pta.addEventListener("blur", () => { setTimeout(hideAcPop, 180); });
        pta.addEventListener("keydown", (e) => {
          if (state.acEl && state.acItems.length) {
            if (e.key === "Escape") { hideAcPop(); e.preventDefault(); }
            else if (e.key === "Enter" || e.key === "Tab") {
              e.preventDefault();
              insertAtHandle(pta, sh, state.acItems[state.acIndex] || state.acItems[0]);
              hideAcPop();
            }
          }
        });
        bindPromptRefHover(pta, imgHl, effAssets, sh);
        imgStage.append(imgHl, pta);
        imgPeWrap.appendChild(imgStage);
        const nta = ST() && ST().createAutoTextarea
          ? ST().createAutoTextarea("dr-textarea sm dr-auto-ta", { rows: 2, value: activeShotTarget.negativePrompt || "", placeholder: "反向提示词（可选）" })
          : el("textarea", "dr-textarea sm dr-auto-ta");
        nta.rows = 2;
        nta.value = activeShotTarget.negativePrompt || "";
        nta.placeholder = "反向提示词（可选）";
        nta.oninput = () => { activeShotTarget.negativePrompt = nta.value; saveProject(true); };
        const parInp = ST() && ST().createAutoTextarea
          ? ST().createAutoTextarea("dr-textarea sm dr-mono dr-auto-ta", { rows: 2, value: activeShotTarget.params || "", placeholder: "模型参数（如 --ar 16:9）" })
          : el("textarea", "dr-textarea sm dr-mono dr-auto-ta");
        parInp.rows = 2;
        parInp.value = activeShotTarget.params || "";
        parInp.placeholder = "模型参数（如 --ar 16:9）";
        parInp.oninput = () => { activeShotTarget.params = parInp.value; saveProject(true); };
        l2.append(imgPeWrap, nta, parInp);
      } else {
        const pe = renderPromptEditor(sh, w, ch, effAssets);
        if (activeShotTarget) {
          const taInside = pe.querySelector(".dr-pe-ta");
          if (taInside) {
            taInside.addEventListener("input", () => {
              activeShotTarget.prompt = taInside.value;
              activeShotTarget.source = "manual";
              activeShotTarget.updatedAt = C().nowIso();
            });
          }
        }
        l2.appendChild(pe);
      }
      mSc.appendChild(l2);
      mSc.appendChild(renderVideoNodeConfig(sh));

      // Take 选片与后处理管线区（超分 / 补帧，本地节点或云算力）
      const tkSec = el("div", "dr-sec");
      tkSec.style.marginTop = "12px";
      if (!sh.postProcess || typeof sh.postProcess !== "object") {
        sh.postProcess = { upscaleScale: 2, upscaleTargetLongSide: 1920, upscaleModel: "", interpMultiplier: 2, useCloudCompute: false };
      }
      tkSec.appendChild(el("div", "dr-lbl", `候选 Takes (${(sh.takes || []).length})`));

      const postBar = el("div", "dr-post-bar");
      const scSel = el("select", "dr-select sm");
      [[2, "超分 2x"], [4, "超分 4x"]].forEach(([v, l]) => {
        const o = el("option", "", l); o.value = String(v); if (Number(sh.postProcess.upscaleScale || 2) === v) o.selected = true; scSel.appendChild(o);
      });
      scSel.onchange = () => { sh.postProcess.upscaleScale = Number(scSel.value); saveProject(); };
      const resSel = el("select", "dr-select sm");
      [[1920, "目标 1080p"], [2560, "目标 2K"], [3840, "目标 4K"]].forEach(([v, l]) => {
        const o = el("option", "", l); o.value = String(v); if (Number(sh.postProcess.upscaleTargetLongSide || 1920) === v) o.selected = true; resSel.appendChild(o);
      });
      resSel.onchange = () => { sh.postProcess.upscaleTargetLongSide = Number(resSel.value); saveProject(); };
      const ipSel = el("select", "dr-select sm");
      [[2, "补帧 2x"], [4, "补帧 4x"]].forEach(([v, l]) => {
        const o = el("option", "", l); o.value = String(v); if (Number(sh.postProcess.interpMultiplier || 2) === v) o.selected = true; ipSel.appendChild(o);
      });
      ipSel.onchange = () => { sh.postProcess.interpMultiplier = Number(ipSel.value); saveProject(); };
      const cloudLbl = el("label", "dr-row-nw");
      const cloudCb = document.createElement("input");
      cloudCb.type = "checkbox";
      cloudCb.checked = !!sh.postProcess.useCloudCompute;
      cloudCb.onchange = () => { sh.postProcess.useCloudCompute = cloudCb.checked; saveProject(); };
      cloudLbl.append(cloudCb, el("span", "", "☁ 后处理走云算力"));
      postBar.append(el("span", "dr-mu", "后处理默认"), scSel, resSel, ipSel, cloudLbl);
      tkSec.appendChild(postBar);

      if (!(sh.takes || []).length) {
        tkSec.appendChild(el("div", "dr-mu", "暂无生成结果，点击上方「生首帧图」或「生成视频」。"));
      } else {
        const strip = el("div", "dr-take-strip");
        strip.dataset.drScroll = "shot-takes";
        const takeById = new Map((sh.takes || []).map((t) => [t.id, t]));
        sh.takes.forEach((tk) => {
          const isSel = tk.id === sh.selectedTakeId;
          const card = el("div", "dr-take-card" + (isSel ? " selected" : ""));
          const med = el("div", "dr-take-media");
          if (tk.path) {
            const isVid = /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(tk.path);
            med.dataset.drPeekTrigger = "1";
            med.style.cursor = "pointer";
            med.title = "点击打开右侧预览";
            med.appendChild(createThumbImg(tk.path, { edge: 360, container: med, fallbackText: tk.suffix || (isVid ? "视频" : "图") }));
            if (isVid) med.appendChild(el("span", "dr-take-play-badge", "▶"));
            med.onclick = () => {
              if (ST() && typeof ST().peekMediaFile === "function") ST().peekMediaFile(tk.path, w, notify);
              else if (typeof openFilePeek === "function") openFilePeek(tk.path);
            };
          }
          const ft = el("div");
          ft.style.padding = "5px 6px";

          const r1 = el("div", "dr-take-badges");
          r1.append(
            el("span", "dr-chip run dr-mono", tk.suffix || "1#"),
            el("span", isSel ? "dr-chip ok" : "dr-chip", isSel ? "已采用" : "候选"),
          );
          if (tk.useCloud) r1.appendChild(el("span", "dr-chip or", "☁云"));

          const stRow = el("div", "dr-row dr-between");
          stRow.style.marginTop = "4px";
          const stSel = el("select", "dr-select sm");
          stSel.style.cssText = "height:20px;font-size:10px;padding:0 4px;flex:1;";
          (C().TAKE_STAGES || []).forEach((st) => {
            const o = el("option", "", st.label); o.value = st.id;
            if ((tk.stage || "raw") === st.id) o.selected = true;
            stSel.appendChild(o);
          });
          stSel.onchange = () => { tk.stage = stSel.value; saveProject(); render(); };
          stRow.appendChild(stSel);

          if (tk.parentTakeId && takeById.has(tk.parentTakeId)) {
            const par = takeById.get(tk.parentTakeId);
            stRow.appendChild(el("span", "dr-mu dr-mono", `←${par.suffix || ""}`));
          }

          const actR = el("div", "dr-row");
          actR.style.marginTop = "4px";
          if (!isSel) {
            const selB = el("button", "dr-btn xs pri", "采用");
            selB.onclick = () => { sh.selectedTakeId = tk.id; sh.takes.forEach((x) => { x.status = x.id === tk.id ? "selected" : "candidate"; }); saveProject(); render(); };
            actR.appendChild(selB);
          }
          if (tk.kind === "video" && tk.path) {
            const runPost = async (opKind, label) => {
              if (!window.MTDirectorMcp || typeof window.MTDirectorMcp.execute !== "function") { notify("导演台执行桥未就绪", "err"); return; }
              await saveProjectNow();
              const useCloud = !!sh.postProcess.useCloudCompute;
              notify(`正在${useCloud ? "云端" : "本地"}执行${label}（${tk.suffix || "Take"}）…`, "ok");
              const r = await window.MTDirectorMcp.execute("postprocess_take", {
                workId: w.id,
                chapterId: ch.id,
                shotId: sh.id,
                takeId: tk.id,
                data: {
                  opKind,
                  scale: Number(sh.postProcess.upscaleScale) || 2,
                  targetLongSide: Number(sh.postProcess.upscaleTargetLongSide) || 1920,
                  multiplier: Number(sh.postProcess.interpMultiplier) || 2,
                  useCloud,
                },
              }, { fromUi: true });
              if (!r || !r.ok) { notify((r && r.error) || `${label}失败`, "err"); return; }
              notify(`${label}完成，已生成新 Take`, "ok");
              await reloadCurrentWork();
            };
            const upB = el("button", "dr-btn xs cyan", "超分");
            upB.onclick = () => runPost("upscale", "视频超分");
            const ipB = el("button", "dr-btn xs cyan", "补帧");
            ipB.onclick = () => runPost("interp", "视频补帧");
            const bothB = el("button", "dr-btn xs", "超分+补帧");
            bothB.onclick = () => runPost("upscale_and_interp", "超分+补帧");
            const tailB = el("button", "dr-btn xs", "尾帧接下镜");
            tailB.onclick = async () => {
              const curIdx = ch.shots.findIndex((x) => x.id === sh.id);
              const nextSh = ch.shots[curIdx + 1];
              const r = await api().directorAgentOp({
                action: "extract_last_frame",
                params: { workId: w.id, shotId: sh.id, data: { videoPath: tk.path, applyToNextShotId: nextSh ? nextSh.id : "" } },
              });
              if (!r || !r.ok) { notify((r && r.error) || "抽帧失败", "err"); return; }
              notify(nextSh ? `已抽取尾帧并设为 ${nextSh.code} 首帧` : `尾帧已保存：${r.path}`, "ok");
              await reloadCurrentWork();
            };
            const openB = el("button", "dr-btn xs", "预览");
            openB.onclick = () => { if (typeof openFilePeek === "function") openFilePeek(tk.path); };
            actR.append(upB, ipB, bothB, tailB, openB);
          }
          card.addEventListener("contextmenu", (ev) => {
            const runPostCtx = async (opKind, label) => {
              if (!window.MTDirectorMcp || typeof window.MTDirectorMcp.execute !== "function") { notify("导演台执行桥未就绪", "err"); return; }
              await saveProjectNow();
              const useCloud = !!sh.postProcess.useCloudCompute;
              notify(`正在${useCloud ? "云端" : "本地"}执行${label}（${tk.suffix || "Take"}）…`, "ok");
              const r = await window.MTDirectorMcp.execute("postprocess_take", {
                workId: w.id,
                chapterId: ch.id,
                shotId: sh.id,
                takeId: tk.id,
                data: {
                  opKind,
                  scale: Number(sh.postProcess.upscaleScale) || 2,
                  targetLongSide: Number(sh.postProcess.upscaleTargetLongSide) || 1920,
                  multiplier: Number(sh.postProcess.interpMultiplier) || 2,
                  useCloud,
                },
              }, { fromUi: true });
              if (!r || !r.ok) { notify((r && r.error) || `${label}失败`, "err"); return; }
              notify(`${label}完成，已生成新 Take`, "ok");
              await reloadCurrentWork();
            };
            ST().openContextMenu(ev, [
              { header: `Take ${tk.suffix || "1#"}${isSel ? " · 已采用" : ""}` },
              tk.path ? { label: "预览", onClick: () => { if (typeof openFilePeek === "function") openFilePeek(tk.path); } } : null,
              !isSel ? {
                label: "设为采用",
                onClick: () => {
                  sh.selectedTakeId = tk.id;
                  sh.takes.forEach((x) => { x.status = x.id === tk.id ? "selected" : "candidate"; });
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
              (tk.kind === "video" && tk.path) ? { label: "超分", onClick: () => runPostCtx("upscale", "视频超分") } : null,
              (tk.kind === "video" && tk.path) ? { label: "补帧", onClick: () => runPostCtx("interp", "视频补帧") } : null,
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
    const actBtn = el("button", "dr-btn xs cyan", "激活全局");
    actBtn.onclick = openActivateGlobalModal;
    const addChAst = el("button", "dr-btn xs", "+ 本章");
    addChAst.onclick = () => {
      const a = C().createDefaultAsset({ kind: "image", name: `本章素材${(ch.assets || []).length + 1}` });
      ch.assets.push(a);
      saveProject();
      openChapterAssetModal(ch, a);
    };
    const rBtns = el("div", "dr-row-nw");
    rBtns.append(actBtn, addChAst);
    rPh.appendChild(rBtns);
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
      groupsWrap.appendChild(el("div", "dr-mu", "当前章节尚无激活的全局素材或章节素材。点击右上「激活全局」或「+ 本章」。"));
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
          const refEntry = sh ? (sh.refs || []).find((r) => r.assetId === a.id) : null;
          const isRef = !!refEntry;
          const tile = el("div", "dr-ref-tile " + (isRef ? "is-referenced" : "is-unreferenced"));
          const th = el("div", "dr-ref-tile-thumb");
          const tp = C().assetThumbPathOf(a);
          const kindShort = (C().ASSET_KINDS.find((k) => k.id === a.kind) || {}).label || a.kind;
          if (tp && /\.(png|jpe?g|webp|bmp|gif|avif|svg|mp4|mov|webm|mkv|avi|m4v)$/i.test(tp)) {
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

          if (sh) {
            const tog = el("button", "dr-ref-tile-tog" + (isRef ? " on" : ""), isRef ? "✓" : "+");
            tog.type = "button";
            tog.title = isRef ? "取消引用" : "快速引用到当前片段";
            tog.onclick = (ev) => {
              ev.stopPropagation();
              if (isRef) {
                sh.refs = (sh.refs || []).filter((r) => r.assetId !== a.id);
              } else {
                sh.refs.push({ assetId: a.id, source: a._source || "global", role: C().defaultRefRoleForAsset(a), variant: "" });
              }
              saveProject();
              render();
            };
            th.appendChild(tog);
          }

          const ov = el("div", "dr-ref-tile-ov");
          if (tp) {
            const peekB = el("button", "dr-btn xs", "👁");
            peekB.type = "button";
            peekB.dataset.drPeekTrigger = "1";
            peekB.title = "预览素材";
            peekB.onclick = (ev) => {
              ev.stopPropagation();
              if (ST() && typeof ST().peekMediaFile === "function") ST().peekMediaFile(tp, w, notify);
              else if (typeof openFilePeek === "function") openFilePeek(tp);
            };
            ov.appendChild(peekB);
          }
          if (sh) {
            const insB = el("button", "dr-btn xs cyan", "@");
            insB.type = "button";
            insB.title = "插入 @引用到提示词";
            insB.onclick = (ev) => {
              ev.stopPropagation();
              if (!isRef) sh.refs.push({ assetId: a.id, source: a._source || "global", role: C().defaultRefRoleForAsset(a), variant: "" });
              sh.promptText = (sh.promptText || "") + ` @${a.handle || a.name}`;
              sh.visualPrompt = sh.promptText;
              saveProject();
              render();
            };
            ov.appendChild(insB);
            if (!isRef && a.kind !== "audio" && a.kind !== "video") {
              const ffB = el("button", "dr-btn xs", "首");
              ffB.type = "button";
              ffB.title = "设为首帧";
              ffB.onclick = (ev) => {
                ev.stopPropagation();
                sh.refs = sh.refs.filter((r) => r.role !== "first_frame");
                sh.refs.push({ assetId: a.id, source: a._source || "global", role: "first_frame", variant: "" });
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
          th.onclick = () => {
            if (!sh) return;
            if (isRef) {
              sh.refs = (sh.refs || []).filter((r) => r.assetId !== a.id);
            } else {
              sh.refs.push({ assetId: a.id, source: a._source || "global", role: C().defaultRefRoleForAsset(a), variant: "" });
            }
            saveProject();
            render();
          };

          const nameEl = el("div", "dr-ref-tile-name", a.name);
          nameEl.title = `${a.name} (@${a.handle || a.name})`;
          const usage = C().formatAssetUsageLine(usageMap.get(a.id) || [], 2);
          const refEl = el("div", "dr-ref-tile-refs", usage.text);
          refEl.title = usage.title;
          tile.append(th, nameEl, refEl);
          tile.addEventListener("contextmenu", (ev) => {
            const isChSrc = a._source === "chapter";
            ST().openContextMenu(ev, [
              { header: a.name || "素材" },
              sh ? {
                label: isRef ? "取消引用" : "引用到当前片段",
                onClick: () => {
                  if (isRef) sh.refs = (sh.refs || []).filter((r) => r.assetId !== a.id);
                  else sh.refs.push({ assetId: a.id, source: a._source || "global", role: C().defaultRefRoleForAsset(a), variant: "" });
                  saveProject();
                  render();
                },
              } : null,
              sh ? {
                label: `插入 @${a.handle || a.name} 到提示词`,
                onClick: () => {
                  if (!isRef) sh.refs.push({ assetId: a.id, source: a._source || "global", role: C().defaultRefRoleForAsset(a), variant: "" });
                  sh.promptText = (sh.promptText || "") + ` @${a.handle || a.name}`;
                  sh.visualPrompt = sh.promptText;
                  saveProject();
                  render();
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
                    state.globalMode = "assets";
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

      // 模型提示词（按品牌）
      const isAudModal = target.kind === "audio";
      const modalCatalog = isAudModal
        ? C().audioPromptTargetsForRole((target.audioProfile && target.audioProfile.role) || "all")
        : C().IMAGE_PROMPT_TARGETS;
      const l2 = el("div", "dr-layer-card");
      l2.appendChild(el("div", "dr-layer-hd")).append(el("span", "dr-layer-badge l2", isAudModal ? "音频模型提示词" : "模型提示词（按品牌）"), el("span", "dr-mu", isAudModal ? "Suno / YuE2 / Breeze / DeepSeek" : "MJ / GPT / FLUX / 自定义"));
      const activeT = target.promptTargets.find((t) => t.targetId === target.activePromptTargetId) || target.promptTargets[0] || null;
      if (activeT) target.activePromptTargetId = activeT.targetId;
      l2.appendChild(ST().renderPromptTargetsBar({
        targets: target.promptTargets,
        catalog: modalCatalog,
        activeTargetId: target.activePromptTargetId,
        entityLabel: isAudModal ? "音频生成模型" : target.kind === "video" ? "视频生成模型" : "生图模型",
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
        const parInp = ST() && ST().createAutoTextarea
          ? ST().createAutoTextarea("dr-textarea sm dr-mono dr-auto-ta", { rows: 2, value: activeT.params || "", placeholder: "模型参数（如 --ar 16:9）" })
          : el("textarea", "dr-textarea sm dr-mono dr-auto-ta");
        parInp.rows = 2; parInp.value = activeT.params || ""; parInp.placeholder = "模型参数（如 --ar 16:9）";
        parInp.oninput = () => { activeT.params = parInp.value; saveProject(true); };
        l2.append(pta, nta, parInp);
      }
      bd.appendChild(l2);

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
        const r = await window.MTDirectorMcp.execute("generate_asset_image", {
          workId: w.id, chapterId: ch.id, assetId: target.id,
          data: { scope: "chapter", targetId: activeT ? activeT.targetId : "", prompt: (activeT && activeT.prompt) || target.appearancePrompt || target.name },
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
    dr.appendChild(bd);
    container.appendChild(dr);
  }

  /* ── 主渲染入口 ─────────────────────────────────────────────────────────── */
  function render() {
    const pane = qid("directorPane");
    if (!pane) return;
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
    const pill = el("span", "dr-run-pill", state.activeRunText || "");
    pill.id = "drRunPill";
    pill.style.display = state.activeRunText ? "inline-flex" : "none";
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
    infoBtn.title = "画布同步、后端状态与 MCP 审计信息";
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
    if (!state.project) {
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
        chapter: curChapter(),
        saveProject,
        saveProjectNow,
        rerender: render,
        notify,
        openModal,
        closeModal,
        refreshProjects,
        reloadCurrentWork,
        refreshBackends,
        refreshMcp,
        isActive: () => typeof S !== "undefined" && S && S.view === "director" && state.tab === "chapter" && state.chapterSubTab === "nle",
      };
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
