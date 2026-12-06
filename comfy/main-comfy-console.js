"use strict";
/**
 * 统一 ComfyUI 插件控制台主进程路由器（Electron Main）。
 *
 * 职责：
 *   1. 管理 4 个 ComfyUI 插件（minimax-h3 / infinitetalk-local / flux3-klein-local / qwen-image-local）
 *      的控制台窗口单例（每款插件同时最多开 1 只，加载 comfy/ui-shell/console.html?plugin=<id>）
 *   2. 统一处理 comfy:* IPC 并按 pluginId 派发给对应宿主的 adapter 回调
 *   3. 统一把安装 / 重装 / 卸载收口到共享安装窗（plugins/main-install.js）
 *   4. 接入 comfy-theme.js，随主界面实时切换 4 档主题
 *   5. 编辑器同步后向主窗口广播 comfy:workflowUpdated，驱动画布节点自动同步参数映射
 */
const path = require("path");
const { BrowserWindow, ipcMain, dialog, shell, session } = require("electron");
const comfyTheme = require("./comfy-theme.js");
const comfyRuntime = require("./comfy-runtime.js");

const COMFY_CONSOLE_PARTITION = "persist:comfy-console";
let _comfySessionReady = false;

function isLoopbackHost(host) {
  const h = String(host || "").toLowerCase().replace(/^\[|\]$/g, "");
  return h === "127.0.0.1" || h === "localhost" || h === "::1";
}

/** 专用于统一 ComfyUI 控制台窗口的 partition：
 *  1. 去掉发往本机 127.0.0.1/localhost 的 Sec-Fetch-Site: cross-site（ComfyUI 0.34+ 对跨站子帧回 403）；
 *  2. 剥掉本机响应的 X-Frame-Options / frame-ancestors CSP，确保 #editorFrame 稳定加载。 */
function ensureComfyConsoleSession() {
  if (_comfySessionReady) return true;
  try {
    const ses = session.fromPartition(COMFY_CONSOLE_PARTITION);
    if (!ses || !ses.webRequest) return false;
    ses.webRequest.onBeforeSendHeaders({ urls: ["http://*/*", "https://*/*"] }, (details, cb) => {
      const headers = Object.assign({}, details.requestHeaders || {});
      let host = "";
      try { host = new URL(details.url).hostname; } catch {}
      if (isLoopbackHost(host)) {
        for (const k of Object.keys(headers)) {
          if (k.toLowerCase() === "sec-fetch-site") delete headers[k];
        }
      }
      cb({ requestHeaders: headers });
    });
    ses.webRequest.onHeadersReceived({ urls: ["http://*/*", "https://*/*"] }, (details, cb) => {
      let host = "";
      try { host = new URL(details.url).hostname; } catch {}
      if (isLoopbackHost(host)) {
        const headers = Object.assign({}, details.responseHeaders || {});
        for (const k of Object.keys(headers)) {
          const lk = k.toLowerCase();
          if (lk === "x-frame-options" || lk === "content-security-policy") delete headers[k];
        }
        cb({ responseHeaders: headers });
        return;
      }
      cb({ responseHeaders: details.responseHeaders });
    });
    _comfySessionReady = true;
    return true;
  } catch {
    return false;
  }
}

const injectSeqByPlugin = new Map();

/** 轮询等待 #editorFrame 内 ComfyUI 启动恢复落定后，按 workflowPath 打开或强制载入目标工作流 */
async function injectWorkflowIntoConsoleFrame(pluginId, port, uiText, viewMeta) {
  const pidKey = String(pluginId || "");
  if (!uiText) return { ok: false, reason: "empty_ui_text" };
  let parsed;
  try {
    parsed = JSON.parse(uiText);
  } catch {
    return { ok: false, reason: "invalid_json" };
  }
  const mySeq = (injectSeqByPlugin.get(pidKey) || 0) + 1;
  injectSeqByPlugin.set(pidKey, mySeq);

  const p = Number(port) || 8188;
  const targetOrigin = `http://127.0.0.1:${p}`;
  const rawRel = String((viewMeta && viewMeta.relPath) || "").replace(/\\/g, "/").replace(/^\/+/, "");
  const wfPathLit = JSON.stringify(rawRel ? `workflows/${rawRel}` : "");
  const wfTitleLit = JSON.stringify(String((viewMeta && viewMeta.title) || ""));
  const uiTextLit = JSON.stringify(String(uiText));
  const titleStr = String((viewMeta && viewMeta.title) || "");
  const deadline = Date.now() + 45000;

  const evalScript =
    `(async () => {
      if (!window.app || typeof window.app.loadGraphData !== "function") return { ready: false };
      let doc = null;
      try { doc = JSON.parse(${uiTextLit}); } catch (e) { return { ready: true, loaded: false, error: "bad_payload:" + String((e && e.message) || e) }; }
      const wfPath = ${wfPathLit};
      const wfTitle = ${wfTitleLit};
      const app = window.app;
      const mgr = app.extensionManager && app.extensionManager.workflow;
      if (wfPath && (!mgr || typeof mgr.openWorkflow !== "function" || typeof mgr.getWorkflowByPath !== "function")) {
        /* 仅在旧版前端完全没有 extensionManager.workflow 时才回退裸 loadGraphData；
           新版 ComfyUI 前端会延迟挂载 extensionManager，短暂等待它就绪。 */
        if (!window.__mtnodeMgrWaitStart) window.__mtnodeMgrWaitStart = Date.now();
        if (Date.now() - window.__mtnodeMgrWaitStart < 4000) return { ready: false };
      }
      if (mgr && (!mgr.activeWorkflow || mgr.isBusy || mgr.isSyncLoading)) {
        if (!window.__mtnodeSettleStart) window.__mtnodeSettleStart = Date.now();
        if (Date.now() - window.__mtnodeSettleStart < 15000) return { ready: false };
      }
      const nap = (ms) => new Promise((r) => setTimeout(r, ms));
      const msg = (e) => String((e && e.message) || e);
      const docNodes = (doc && doc.nodes) || [];
      const docLinks = Array.isArray(doc && doc.links) ? doc.links : [];
      const linkKey = (l) => (Array.isArray(l) ? [l[1], l[2], l[3], l[4]] : [l && l.origin_id, l && l.origin_slot, l && l.target_id, l && l.target_slot]).join(">");
      const docSig = docNodes.map((n) => n.id + ":" + n.type).join("|");
      const docLinkSig = docLinks.map(linkKey).sort().join("|");
      const canvasLinks = () => {
        const g = app && app.graph;
        const m = g && g.links;
        if (!m) return [];
        if (typeof m.forEach === "function") { const out = []; m.forEach((l) => out.push(l)); return out; }
        return Object.values(m);
      };
      const canvasMatches = () => {
        const g = app && app.graph;
        const ns = (g && g._nodes) || [];
        if (ns.map((n) => n.id + ":" + n.type).join("|") !== docSig) return false;
        return canvasLinks().map((l) => [l.origin_id, l.origin_slot, l.target_id, l.target_slot].join(">")).sort().join("|") === docLinkSig;
      };
      const widgetsDiffer = () => {
        try {
          const ns = (app.graph && app.graph._nodes) || [];
          const byId = new Map(ns.map((n) => [String(n.id), n]));
          for (const d of docNodes) {
            const c = byId.get(String(d.id));
            if (!c) return true;
            const a = Array.isArray(d.widgets_values) ? d.widgets_values : [];
            const b = Array.isArray(c.widgets_values) ? c.widgets_values : [];
            if (a.length !== b.length) continue;
            for (let i = 0; i < a.length; i++) {
              const x = a[i], y = b[i];
              if (x && typeof x === "object") continue;
              if (y && typeof y === "object") continue;
              if (String(x) !== String(y)) return true;
            }
          }
          return false;
        } catch { return false; }
      };
      const closeStaleBlank = (m) => {
        try {
          const list = (m.openWorkflows || []).slice();
          for (const w of list) {
            if (!w) continue;
            const wp = String(w.path || "");
            if (wfPath && wp === wfPath) continue;
            if (!/Unsaved Workflow/i.test(wp) && !/Unsaved Workflow/i.test(String(w.key || ""))) continue;
            if (w.isModified) continue;
            Promise.resolve(m.closeWorkflow(w, { warnIfUnsaved: false })).catch(() => {});
          }
        } catch {}
      };
      let note = "";
      if (mgr && wfPath && typeof mgr.openWorkflow === "function" && typeof mgr.getWorkflowByPath === "function") {
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            if (typeof mgr.syncWorkflows === "function") {
              try { await mgr.syncWorkflows(); } catch {}
            }
            const wf = mgr.getWorkflowByPath(wfPath);
            if (!wf) {
              note = "workflow_file_not_listed";
            } else {
              await mgr.openWorkflow(wf);
              await nap(150);
              if (!canvasMatches() || widgetsDiffer()) {
                await app.loadGraphData(doc, true, true, wf, {});
                await nap(150);
              }
              try { wf.isModified = false; } catch {}
              const act = mgr.activeWorkflow;
              if (act && String(act.path || "") === wfPath && canvasMatches()) {
                closeStaleBlank(mgr);
                return { ready: true, loaded: true, mode: "workflow_file", path: wfPath, nodes: docNodes.length };
              }
              note = "open_not_active";
            }
          } catch (e) {
            note = "open_failed:" + msg(e);
          }
          await nap(450);
        }
      }
      try {
        let temp = null;
        if (mgr && wfTitle && typeof mgr.createTemporary === "function") {
          try { temp = mgr.createTemporary(wfTitle); } catch {}
        }
        await app.loadGraphData(doc, true, true, temp, {});
        try { if (temp) temp.isModified = false; } catch {}
        if (mgr) closeStaleBlank(mgr);
        return { ready: true, loaded: canvasMatches(), mode: "graph", note, nodes: docNodes.length };
      } catch (e) {
        return { ready: true, loaded: false, error: msg(e), note };
      }
    })()`;

  while (Date.now() < deadline) {
    if (injectSeqByPlugin.get(pidKey) !== mySeq) return { ok: false, reason: "superseded" };
    const win = windows.get(pidKey);
    if (!win || win.isDestroyed()) return { ok: false, reason: "window_closed" };
    try {
      const frames = (win.webContents && win.webContents.mainFrame && win.webContents.mainFrame.frames) || [];
      const targetFrame = frames.find((f) => {
        try {
          const u = String(f.url || "");
          return u.startsWith(targetOrigin) || u.startsWith(`http://localhost:${p}`);
        } catch {
          return false;
        }
      });
      if (targetFrame && !targetFrame.isDestroyed()) {
        const res = await targetFrame.executeJavaScript(evalScript, true).catch(() => null);
        if (injectSeqByPlugin.get(pidKey) !== mySeq) return { ok: false, reason: "superseded" };
        if (res && res.ready) {
          if (res.loaded) {
            broadcastToPluginWin(pidKey, "comfy:editorViewChanged", {
              pluginId: pidKey,
              view: Object.assign({}, viewMeta || {}, {
                open: true,
                loading: false,
                note: titleStr
                  ? `已在内嵌 ComfyUI 画布自动载入「${titleStr}」，修改后点击「保存并同步回画布」。`
                  : "已在内嵌 ComfyUI 中自动载入工作流。",
              }),
            });
          }
          return { ok: !!res.loaded, ...res };
        }
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 450));
  }
  return { ok: false, reason: "timeout" };
}

const registry = new Map(); // pluginId -> spec
const windows = new Map();  // pluginId -> BrowserWindow

let ctx = {
  getDataDir: () => "",
  getMainWin: () => null,
  appRoot: path.resolve(__dirname, ".."),
  installHost: null,
};
let ipcRegistered = false;

function broadcastToMain(channel, payload) {
  try {
    const mw = ctx.getMainWin && ctx.getMainWin();
    if (mw && !mw.isDestroyed()) mw.webContents.send(channel, payload);
  } catch {}
}

function broadcastToPluginWin(pluginId, channel, payload) {
  const w = windows.get(String(pluginId || ""));
  if (w && !w.isDestroyed()) {
    try {
      w.webContents.send(channel, payload);
    } catch {}
  }
}

function registerComfyPlugin(spec) {
  if (!spec || !spec.pluginId) throw new Error("registerComfyPlugin requires pluginId");
  registry.set(String(spec.pluginId), spec);
  return {
    broadcastEvent: (channel, payload) => broadcastToPluginWin(spec.pluginId, channel, payload),
    notifyWorkflowSynced: (info) => {
      broadcastToMain("comfy:workflowUpdated", {
        pluginId: spec.pluginId,
        workflowId: info && info.workflowId,
        prevWorkflowId: info && info.prevWorkflowId,
        title: info && info.title,
        createdNew: !!(info && info.createdNew),
      });
    },
    openConsoleWindow: () => openConsoleWindow(spec.pluginId),
    closeConsoleWindow: () => closeConsoleWindow(spec.pluginId),
  };
}

function getSpecPublic(spec) {
  if (!spec) return null;
  return {
    pluginId: spec.pluginId,
    title: spec.title,
    subtitle: spec.subtitle || "",
    defaultPort: spec.defaultPort || 8188,
    nodeKind: spec.nodeKind || "",
    defaultOutputKind: spec.defaultOutputKind || "image",
    runtimeFields: Array.isArray(spec.runtimeFields) ? spec.runtimeFields : [],
    specialActions: Array.isArray(spec.specialActions) ? spec.specialActions : [],
    playgroundHint: spec.playgroundHint || "",
  };
}

function openConsoleWindow(pluginId) {
  const id = String(pluginId || "");
  const spec = registry.get(id);
  if (!spec) return { ok: false, error: "unknown_comfy_plugin: " + id };

  const prev = windows.get(id);
  if (prev && !prev.isDestroyed()) {
    try {
      if (prev.isMinimized()) prev.restore();
      prev.show();
      prev.focus();
    } catch {}
    return { ok: true, reused: true };
  }

  ensureComfyConsoleSession();
  const theme = comfyTheme.currentTheme();
  const win = new BrowserWindow({
    width: 960,
    height: 760,
    minWidth: 560,
    minHeight: 540,
    title: spec.title + " · ComfyUI 控制台",
    backgroundColor: comfyTheme.windowBgForTheme(theme),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "ui-shell", "preload-comfy.js"),
      partition: COMFY_CONSOLE_PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      additionalArguments: ["--mtnode-theme=" + theme, "--comfy-plugin=" + id],
    },
  });
  win.setMenuBarVisibility(false);
  windows.set(id, win);
  comfyTheme.registerThemeWindow(win);

  win.webContents.once("did-finish-load", () => {
    try {
      const ed = spec.getEditor && spec.getEditor();
      const v = ed && typeof ed.getView === "function" ? ed.getView() : null;
      if (v && v.open) broadcastToPluginWin(id, "comfy:editorViewChanged", { pluginId: id, view: v });
    } catch {}
  });

  win.on("closed", () => {
    if (windows.get(id) === win) windows.delete(id);
  });

  const htmlPath = path.join(__dirname, "ui-shell", "console.html");
  win.loadFile(htmlPath, { query: { plugin: id, theme } });
  return { ok: true };
}

function closeConsoleWindow(pluginId) {
  const w = windows.get(String(pluginId || ""));
  if (w && !w.isDestroyed()) {
    try { w.close(); } catch {}
  }
  return { ok: true };
}

function shutdownAllConsoles() {
  for (const [, w] of windows.entries()) {
    try {
      if (w && !w.isDestroyed()) w.close();
    } catch {}
  }
  windows.clear();
}

function requireSpec(pluginId) {
  const s = registry.get(String(pluginId || ""));
  if (!s) throw new Error("未知的 ComfyUI 插件：" + String(pluginId || ""));
  return s;
}

function registerIpcOnce() {
  if (ipcRegistered) return;
  ipcRegistered = true;

  ipcMain.handle("comfy:getSpec", async (_e, pluginId) => {
    const s = registry.get(String(pluginId || ""));
    if (!s) return { ok: false, error: "unknown_plugin" };
    return { ok: true, spec: getSpecPublic(s), theme: comfyTheme.currentTheme() };
  });

  ipcMain.handle("comfy:getTheme", async () => ({ ok: true, theme: comfyTheme.currentTheme() }));

  ipcMain.handle("comfy:getStatus", async (_e, pluginId) => {
    const s = requireSpec(pluginId);
    const status = typeof s.getStatus === "function" ? await s.getStatus() : {};
    const comfyDir = typeof s.getComfyDir === "function" ? s.getComfyDir() : "";
    const weights = comfyDir ? comfyRuntime.listInstalledWeights(comfyDir) : { ok: false, totalCount: 0, categories: {} };
    return { ok: true, status, weights };
  });

  ipcMain.handle("comfy:start", async (_e, pluginId) => {
    const s = requireSpec(pluginId);
    return typeof s.start === "function" ? await s.start() : { ok: false, error: "unsupported" };
  });

  ipcMain.handle("comfy:stop", async (_e, pluginId) => {
    const s = requireSpec(pluginId);
    return typeof s.stop === "function" ? await s.stop() : { ok: false, error: "unsupported" };
  });

  ipcMain.handle("comfy:forceKill", async (_e, pluginId) => {
    const s = requireSpec(pluginId);
    if (typeof s.forceKill === "function") return await s.forceKill();
    if (typeof s.stop === "function") return await s.stop();
    return { ok: false, error: "unsupported" };
  });

  ipcMain.handle("comfy:openInstallWindow", async (_e, { pluginId, action } = {}) => {
    const s = requireSpec(pluginId);
    if (!ctx.installHost || typeof ctx.installHost.openInstallWindow !== "function") {
      return { ok: false, error: "install_host_unavailable" };
    }
    const st = typeof s.getStatus === "function" ? await s.getStatus() : {};
    return ctx.installHost.openInstallWindow({
      id: s.pluginId,
      name: s.title,
      installDir: st && st.installDir ? st.installDir : "",
      action: action === "uninstall" ? "uninstall" : "install",
    });
  });

  ipcMain.handle("comfy:setRuntimeConfig", async (_e, { pluginId, patch } = {}) => {
    const s = requireSpec(pluginId);
    return typeof s.setRuntimeConfig === "function" ? await s.setRuntimeConfig(patch || {}) : { ok: false, error: "unsupported" };
  });

  ipcMain.handle("comfy:gpuProbe", async (_e, pluginId) => {
    const s = requireSpec(pluginId);
    return typeof s.gpuProbe === "function" ? await s.gpuProbe() : null;
  });

  ipcMain.handle("comfy:consoleTail", async (_e, { pluginId, lines } = {}) => {
    const s = requireSpec(pluginId);
    if (typeof s.consoleTail !== "function") return { ok: true, text: "" };
    const res = await s.consoleTail(lines || 300);
    if (typeof res === "string") return { ok: true, text: res };
    return res && typeof res === "object" ? res : { ok: true, text: "" };
  });

  ipcMain.handle("comfy:consoleClear", async (_e, pluginId) => {
    const s = requireSpec(pluginId);
    return typeof s.consoleClear === "function" ? await s.consoleClear() : { ok: true };
  });

  ipcMain.handle("comfy:openPath", async (_e, p) => {
    const target = String(p || "").trim();
    if (!target) return { ok: false };
    try {
      await shell.openPath(target);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });

  ipcMain.handle("comfy:openComfyUI", async (_e, { pluginId, start } = {}) => {
    const s = requireSpec(pluginId);
    if (typeof s.openComfyUI === "function") return await s.openComfyUI({ start: !!start });
    const st = typeof s.getStatus === "function" ? await s.getStatus() : {};
    const port = (st && st.port) || s.defaultPort || 8188;
    if (start && typeof s.start === "function") await s.start();
    await shell.openExternal(comfyRuntime.comfyBaseUrl(port));
    return { ok: true, url: comfyRuntime.comfyBaseUrl(port) };
  });

  /* ── 工作流库统一通道 ── */
  ipcMain.handle("comfy:wfList", async (_e, { pluginId, force } = {}) => {
    const s = requireSpec(pluginId);
    const lib = s.getLibrary && s.getLibrary();
    if (!lib) return { ok: false, error: "workflow_library_unavailable" };
    const listed = lib.list({ force: !!force });
    const items =
      typeof s.enrichWorkflowItem === "function"
        ? (listed.items || []).map((it) => s.enrichWorkflowItem(it, lib.get(it.id)))
        : listed.items;
    return { ok: true, ...listed, items };
  });

  ipcMain.handle("comfy:wfGet", async (_e, { pluginId, id } = {}) => {
    const s = requireSpec(pluginId);
    const lib = s.getLibrary && s.getLibrary();
    if (!lib) return { ok: false, error: "workflow_library_unavailable" };
    const port = typeof s.getPort === "function" ? s.getPort() : s.defaultPort || 8188;
    const objInfo = await comfyRuntime.fetchObjectInfo(port, 2000).catch(() => null);
    const scanned = lib.scan(id, objInfo);
    if (!scanned) return { ok: false, error: "工作流不存在：" + String(id || "") };
    const rawRec = lib.get(id);
    const rec = typeof s.enrichWorkflowItem === "function" ? s.enrichWorkflowItem(rawRec, rawRec) : rawRec;
    return { ok: true, record: rec, ...scanned };
  });

  ipcMain.handle("comfy:wfEnsureModels", async (_e, { pluginId, id } = {}) => {
    const s = requireSpec(pluginId);
    if (typeof s.ensureWorkflowModels !== "function") {
      return { ok: true, modelsReady: true, downloaded: [], skipped: [], items: [] };
    }
    return await s.ensureWorkflowModels(String(id || ""));
  });

  ipcMain.handle("comfy:wfImport", async (_e, { pluginId, input } = {}) => {
    const s = requireSpec(pluginId);
    const lib = s.getLibrary && s.getLibrary();
    if (!lib) return { ok: false, error: "workflow_library_unavailable" };
    return lib.importWorkflow(input || {});
  });

  ipcMain.handle("comfy:wfPickJson", async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const r = await dialog.showOpenDialog(win || undefined, {
      title: "选择 ComfyUI 工作流 JSON",
      filters: [{ name: "ComfyUI Workflow JSON", extensions: ["json"] }],
      properties: ["openFile"],
    });
    if (r.canceled || !r.filePaths || !r.filePaths.length) return { ok: false, canceled: true };
    return { ok: true, filePath: r.filePaths[0] };
  });

  ipcMain.handle("comfy:pickFile", async (e, { kind } = {}) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const filters =
      kind === "video"
        ? [{ name: "Video", extensions: ["mp4", "mov", "webm", "mkv"] }]
        : kind === "audio"
          ? [{ name: "Audio", extensions: ["wav", "mp3", "flac", "ogg", "m4a", "aac"] }]
          : [{ name: "Image", extensions: ["png", "jpg", "jpeg", "webp", "bmp"] }];
    const r = await dialog.showOpenDialog(win || undefined, {
      title: "选择素材文件",
      filters,
      properties: ["openFile"],
    });
    if (r.canceled || !r.filePaths || !r.filePaths.length) return { ok: false, canceled: true };
    return { ok: true, filePath: r.filePaths[0] };
  });

  ipcMain.handle("comfy:wfClone", async (_e, { pluginId, id, title } = {}) => {
    const s = requireSpec(pluginId);
    const lib = s.getLibrary && s.getLibrary();
    if (!lib) return { ok: false, error: "workflow_library_unavailable" };
    return lib.duplicateToMine(id, title);
  });

  ipcMain.handle("comfy:wfRename", async (_e, { pluginId, id, title } = {}) => {
    const s = requireSpec(pluginId);
    const lib = s.getLibrary && s.getLibrary();
    if (!lib) return { ok: false, error: "workflow_library_unavailable" };
    return lib.rename(id, title);
  });

  ipcMain.handle("comfy:wfDelete", async (_e, { pluginId, id } = {}) => {
    const s = requireSpec(pluginId);
    const lib = s.getLibrary && s.getLibrary();
    if (!lib) return { ok: false, error: "workflow_library_unavailable" };
    return lib.remove(id);
  });

  ipcMain.handle("comfy:wfExport", async (_e, { pluginId, id } = {}) => {
    const s = requireSpec(pluginId);
    const lib = s.getLibrary && s.getLibrary();
    if (!lib) return { ok: false, error: "workflow_library_unavailable" };
    return lib.exportText(id);
  });

  ipcMain.handle("comfy:wfValidate", async (_e, { pluginId, id } = {}) => {
    const s = requireSpec(pluginId);
    const lib = s.getLibrary && s.getLibrary();
    if (!lib) return { ok: false, error: "workflow_library_unavailable" };
    const rec = lib.get(id);
    if (!rec || !rec.graph) return { ok: false, error: "工作流不存在" };
    const port = typeof s.getPort === "function" ? s.getPort() : s.defaultPort || 8188;
    const objInfo = await comfyRuntime.fetchObjectInfo(port, 4000);
    if (!objInfo) {
      lib.setValidation(id, { status: "skipped" });
      return { ok: true, status: "skipped", missing: [], message: "后端未运行，已跳过节点包校验" };
    }
    const classes = new Set(Object.values(rec.graph).map((n) => String((n && n.class_type) || "")).filter(Boolean));
    const missing = [...classes].filter((c) => !(c in objInfo)).map((c) => ({ classType: c }));
    const status = missing.length ? "missing_nodes" : "ok";
    lib.setValidation(id, { status, missing, nodeCount: Object.keys(rec.graph).length });
    return {
      ok: true,
      status,
      missing,
      message: missing.length ? `缺少 ${missing.length} 个 ComfyUI 节点类：${missing.map((m) => m.classType).join(", ")}` : "节点包校验全部通过",
    };
  });

  ipcMain.handle("comfy:wfSyncParams", async (_e, { pluginId, id, params, outputs } = {}) => {
    const s = requireSpec(pluginId);
    const lib = s.getLibrary && s.getLibrary();
    if (!lib) return { ok: false, error: "workflow_library_unavailable" };
    const rec = lib.get(id);
    if (!rec) return { ok: false, error: "工作流不存在：" + String(id || "") };
    if (rec.executable === false || !rec.graph) {
      return { ok: false, executable: false, error: rec.executableReason || "该工作流不可直接执行" };
    }
    const comfyWf = require("./comfy-workflows.js");
    const port = typeof s.getPort === "function" ? s.getPort() : s.defaultPort || 8188;
    const objInfo = await comfyRuntime.fetchObjectInfo(port, 2000).catch(() => null);
    let scan = comfyWf.scanGraph(rec.graph, { extraScanRules: lib.extraScanRules });
    if (objInfo) scan = comfyWf.enrichScanWithObjectInfo(scan, objInfo);
    const synced = comfyWf.syncParamsWithScan(params, rec.graph, scan);
    const nextOutputs = Array.isArray(outputs) && outputs.length
      ? comfyWf.normalizeOutputs(outputs, rec.graph, scan)
      : [];
    const finalOutputs = nextOutputs.length
      ? nextOutputs
      : comfyWf.defaultOutputsForScan(scan, s.defaultOutputKind || "image");
    return {
      ok: true,
      id: rec.id,
      title: rec.title,
      group: rec.group,
      readOnly: rec.readOnly,
      validation: rec.validation,
      params: synced.params,
      added: synced.added,
      stale: synced.stale,
      outputs: finalOutputs,
      availableOutputs: scan.outputs,
      candidates: scan.candidates,
      seedFields: scan.seedFields,
    };
  });

  ipcMain.handle("comfy:wfObjectInfo", async (_e, pluginId) => {
    const s = requireSpec(pluginId);
    const port = typeof s.getPort === "function" ? s.getPort() : s.defaultPort || 8188;
    const info = await comfyRuntime.fetchObjectInfo(port, 5000);
    return info ? { ok: true, objectInfo: info } : { ok: false, error: "ComfyUI 未运行" };
  });

  ipcMain.handle("comfy:wfOpenInEditor", async (_e, { pluginId, id } = {}) => {
    const s = requireSpec(pluginId);
    const ed = s.getEditor && s.getEditor();
    if (!ed) return { ok: false, error: "editor_unavailable" };
    openConsoleWindow(pluginId);
    const res = await ed.openInEditor({ id });
    if (res && res.ok && res.uiText) {
      injectWorkflowIntoConsoleFrame(pluginId, res.port, res.uiText, res.view).catch(() => {});
    }
    return res;
  });

  ipcMain.handle("comfy:wfEditorSaveSync", async (_e, { pluginId, id, asNewTitle, rawText } = {}) => {
    const s = requireSpec(pluginId);
    const ed = s.getEditor && s.getEditor();
    if (!ed) return { ok: false, error: "editor_unavailable" };
    return ed.saveSyncFromEditor({ id, asNewTitle, rawText });
  });

  ipcMain.handle("comfy:wfEditorClose", async (_e, pluginId) => {
    const s = requireSpec(pluginId);
    const ed = s.getEditor && s.getEditor();
    return ed ? ed.closeEditor() : { ok: true };
  });

  ipcMain.handle("comfy:wfRunTest", async (_e, { pluginId, payload } = {}) => {
    const s = requireSpec(pluginId);
    if (typeof s.runPlayground !== "function") return { ok: false, error: "playground_unsupported" };
    return s.runPlayground(payload || {});
  });

  ipcMain.handle("comfy:cancelGenerate", async (_e, pluginId) => {
    const s = requireSpec(pluginId);
    return typeof s.cancelGenerate === "function" ? await s.cancelGenerate() : { ok: true };
  });

  ipcMain.handle("comfy:specialAction", async (_e, { pluginId, actionId, args } = {}) => {
    const s = requireSpec(pluginId);
    if (typeof s.runSpecialAction !== "function") return { ok: false, error: "unsupported" };
    return s.runSpecialAction(actionId, args || {});
  });
}

function initComfyConsole(opts) {
  if (opts) {
    if (typeof opts.getDataDir === "function") ctx.getDataDir = opts.getDataDir;
    if (typeof opts.getMainWin === "function") ctx.getMainWin = opts.getMainWin;
    if (opts.appRoot) ctx.appRoot = opts.appRoot;
    if (opts.installHost) ctx.installHost = opts.installHost;
  }
  registerIpcOnce();
}

module.exports = {
  initComfyConsole,
  registerComfyPlugin,
  openConsoleWindow,
  closeConsoleWindow,
  shutdownAllConsoles,
  broadcastToPluginWin,
  broadcastToMain,
};
