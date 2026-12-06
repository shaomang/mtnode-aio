"use strict";
/**
 * app-standalone-main.js — MTNode 应用独立进程（Standalone）主入口
 *
 * 启动方式：
 *   MTNodeAIO.exe --mtnode-app-standalone --app-id=<id> [--app-kind=<down|dev>] [--app-dir=<dir>] [--canvas-id=<cid>]
 *   或开发态：electron.exe <appPath> --mtnode-app-standalone --app-id=<id> ...
 *
 * 设计口径（彻底 Standalone + 按需桥接 MTNode）：
 *   1. 完全独立于 MTNode 主进程运行：独立 Chromium userData、独立 Windows AppUserModelID、
 *      独立窗口与图标、支持多个应用同时运行；关闭 MTNode 不会影响正在运行的独立应用。
 *   2. 最大化独立能力（不打开 MTNode 即可直接使用）：
 *      · 窗口控制（close / minimize / toggleMaximize / isMaximized / quit / onWillClose）
 *      · 宿主注入 UI（windowChrome / showAuthor / showMediaPlayer / showComplete / AI 活动条）
 *      · 本地存储与数据目录（storage* / dataDir* / dataRead / dataWrite）
 *      · AI 文本流式与图像生成/编辑、模型继承、输入补全（直读 config.json + auth-store.js）
 *      · 系统选图 / 选音频、图片 dataURL、素材库（assets.*）、联网搜索/下载（net.*）、
 *        应用自带本地后端（tools.install / list / call）
 *   3. 依赖 MTNode 主进程/主窗口的能力（agent.* / canvas.* / audio.* / asr* / 无本地工作目录的 fs）：
 *      · 通过 app-standalone-bridge.js 自动探测本机 MTNode：
 *        - 已运行：透明 HTTP + SSE 桥接转发；
 *        - 未运行：弹窗询问用户「立即打开 MTNode」，确认后自动拉起 MTNode 并等待就绪继续执行。
 *   4. 自身提供控制口（AppControlServer）：
 *      · 同一应用二次启动时自动激活并重载已有窗口（绝不双开抢写 data.json）；
 *      · MTNode 里的上架截图（shotAppWindow）、关闭窗口（closeAppWindow）、打开态探测无缝对接。
 */

const fs = require("fs");
const path = require("path");
const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  nativeImage,
  safeStorage,
} = require("electron");

const I18n = require("./renderer/i18n.js");
const { readJson, writeJson } = require("./config-providers.js");
const { createAuthStore } = require("./auth-store.js");
const { IMAGE_MIME } = require("./preview-media.js");
const netDownload = require("./net-download.js");
const mediaGenLock = require("./media-gen-global-lock.js");
const assetsStore = require("./assets-store.js");
const backendReg = require("./main-backend-registry.js");
const appsStore = require("./apps-store.js");
const { createStandaloneAi } = require("./app-standalone-ai.js");
const {
  findAppIconPath,
  safeExeBaseName,
  defaultAppDataRoot,
} = require("./app-standalone-launcher.js");
const {
  createAppControlServer,
  createHostBridgeClient,
  readAppControlRecord,
  sendAppControl,
} = require("./app-standalone-bridge.js");

function s(v) {
  return v == null ? "" : String(v);
}

function isObj(v) {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function argVal(prefix) {
  for (const a of process.argv) {
    if (typeof a === "string" && a.startsWith(prefix)) {
      return a.slice(prefix.length).trim();
    }
  }
  return "";
}

const APP_ID = argVal("--app-id=");
const APP_KIND_ARG = argVal("--app-kind=");
const APP_DIR_ARG = argVal("--app-dir=");
const CANVAS_ID_ARG = argVal("--canvas-id=");
const DATA_DIR_ARG = argVal("--data-dir=");

/* ── 解析共享 DATA 目录（与 main.js / pet/standalone-main.js 同源） ── */
const APP_DATA_ROOT = path.join(app.getPath("appData"), "pipeline-console");
const DATA_ROOT_POINTER = path.join(APP_DATA_ROOT, "data-root.json");

function readDataRootOverride() {
  try {
    const j = JSON.parse(fs.readFileSync(DATA_ROOT_POINTER, "utf8"));
    const p = j && typeof j.path === "string" ? j.path.trim() : "";
    if (p && path.isAbsolute(p)) return path.resolve(p);
  } catch {}
  return null;
}

const DATA_DIR = (() => {
  if (DATA_DIR_ARG && path.isAbsolute(DATA_DIR_ARG)) return path.resolve(DATA_DIR_ARG);
  if (process.env.MTNODE_DATA_DIR) {
    return path.join(path.resolve(process.env.MTNODE_DATA_DIR), "pipeline-console");
  }
  /* 与 main.js:712 同源：默认数据目录在 <APP_DATA_ROOT>/pipeline-console（两层） */
  return readDataRootOverride() || path.join(defaultAppDataRoot(), "pipeline-console");
})();

const DATA = () => DATA_DIR;

/* ── 独立 Chromium userData 与 Windows 任务栏分组（彻底脱离 MTNode 主进程） ── */
const profileId = safeExeBaseName(APP_ID || "app", "app");
try {
  app.setPath("userData", path.join(APP_DATA_ROOT, "standalone-profiles", profileId));
} catch {}
if (process.platform === "win32") {
  try {
    app.setAppUserModelId("com.mtnode.app." + profileId);
  } catch {}
}

/* ── 单实例保护（仅针对同一个应用 id；不同应用可任意多开） ── */
const gotLock = app.requestSingleInstanceLock({ appId: APP_ID });
if (!gotLock) {
  // 已有一个同 id 的独立进程在跑：直接让它前置并退出
  const rec = readAppControlRecord(DATA_DIR, APP_ID);
  if (rec) {
    sendAppControl(rec, "/ctl/focus", { reload: false, canvasId: CANVAS_ID_ARG }, 3000)
      .catch(() => {})
      .finally(() => app.exit(0));
  } else {
    app.exit(0);
  }
  return;
}

/* ── 初始化界面语言 ── */
try {
  const cfg = readJson(path.join(DATA_DIR, "config.json"), {}) || {};
  if (cfg.locale) I18n.setLocale(cfg.locale);
} catch {}
const t = (str, vars) => I18n.t(str, vars);

/* ── 初始化账号存储（与 main.js:6013 同源：auth-store.json 固定在 APP_DATA_ROOT 下） ── */
const authStore = createAuthStore({
  dataDir: APP_DATA_ROOT,
  safeStorage,
  onWarn: () => {},
});

/* ── 初始化独立 AI 内核 ── */
const standaloneAi = createStandaloneAi({
  nativeImage,
  getAuthToken: () => {
    try {
      return authStore.token ? authStore.token() : "";
    } catch {
      return "";
    }
  },
  t,
});

/* ── 工具函数 ── */
const FILE_MAX_BYTES = 8 * 1024 * 1024;
function bad(error, code) {
  return { ok: false, code: code || "failed", error: s(error) };
}
function insideOf(root, p) {
  const a = path.resolve(root).toLowerCase().replace(/\\+$/, "");
  const b = path.resolve(p).toLowerCase();
  return b === a || b.startsWith(a + path.sep);
}

/** 从本地 apps-host.json + save/<canvasId>.json 读取已绑定画布工作目录（不需打开 MTNode） */
function readLocalBoundWorkspace(appId) {
  try {
    const hostState = readJson(path.join(DATA_DIR, "apps-host.json"), null);
    const bind = hostState && hostState.bindings && hostState.bindings["app:" + appId];
    const ids = [];
    if (CANVAS_ID_ARG) ids.push(CANVAS_ID_ARG);
    if (bind && bind.canvasId) ids.push(s(bind.canvasId));
    ids.push(appId);
    for (const cid of ids) {
      if (!cid) continue;
      const wfFile = path.join(DATA_DIR, "save", cid + ".json");
      if (!fs.existsSync(wfFile)) continue;
      const wf = readJson(wfFile, null);
      const wd = s(wf && wf.workspace).trim();
      if (wd && path.isAbsolute(wd)) {
        return { canvasId: cid, canvasName: s((wf && wf.name) || cid), workspace: path.resolve(wd) };
      }
    }
  } catch {}
  return null;
}

/** 兜底独立工作目录（应用既没绑画布、MTNode 又没开时，落在 <DATA>/apps-data/<kind>/<id>/workspace） */
function fallbackLocalWorkspace(appId, appKind) {
  const sub = appKind === "dev" ? "dev" : "downloaded";
  const dir = path.join(DATA_DIR, "apps-data", sub, safeExeBaseName(appId, "app"), "workspace");
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {}
  return dir;
}

let activeAppWin = null;
let appControlServer = null;
let bridgeClient = null;
let resolvedAppDir = APP_DIR_ARG ? path.resolve(APP_DIR_ARG) : "";
let resolvedAppKind = APP_KIND_ARG || "";
let resolvedAppName = APP_ID;
let resolvedAppVersion = "";

/** 需要打开 MTNode 时的用户确认弹窗（每个进程最多弹出一次；选暂不打开后相关功能静默保持禁用态） */
async function confirmOpenMtnode(reasonLabel) {
  const parent = activeAppWin && !activeAppWin.isDestroyed() ? activeAppWin : undefined;
  const featureName = s(reasonLabel || t("MTNode 宿主能力"));
  const res = await dialog.showMessageBox(parent, {
    type: "question",
    title: t("需要打开 MTNode"),
    message: t("「{name}」需要 MTNode AI工作站支持", { name: featureName }),
    detail: t(
      "MTNode 当前未开启，相关功能暂时不可用。点击「立即打开 MTNode」将启动 MTNode 并在就绪后继续；点击「暂不打开」将保持禁用且本次运行不再重复提示。",
    ),
    buttons: [t("立即打开 MTNode"), t("暂不打开")],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  return res && res.response === 0;
}

/** 独立应用内的输入补全总开关（fim:setEnabled / hostkey:run("fim")）：
 *  与 main.js 的 setFimEnabled 同口径 —— 读写同一份 <DATA>/config.json 的 fim.on，
 *  落盘后立刻广播 "fim:changed" 给本进程所有窗口，确保 Ctrl+Tab 与底栏补全开关按钮即时生效。 */
function setStandaloneFimEnabled(on) {
  const fp = path.join(DATA_DIR, "config.json");
  const want = on !== false;
  try {
    const cur = readJson(fp, {}) || {};
    const fim = isObj(cur.fim) ? cur.fim : {};
    const next = Object.assign({}, cur, { fim: Object.assign({}, fim, { on: want }) });
    writeJson(fp, next);
  } catch {}
  for (const w of BrowserWindow.getAllWindows()) {
    try {
      if (!w.isDestroyed()) w.webContents.send("fim:changed", { on: want });
    } catch {}
  }
  return { ok: true, on: want };
}

function registerStandaloneHostIpc() {
  ipcMain.handle("fim:setEnabled", (_e, on) => setStandaloneFimEnabled(on));
  ipcMain.handle("hostkey:run", (_e, key) => {
    const k = s(key).trim();
    if (k === "fim") {
      let curOn = false;
      try {
        const c = readJson(path.join(DATA_DIR, "config.json"), {}) || {};
        curOn = !!(c.fim && c.fim.on === true);
      } catch {}
      return Object.assign({ key: k }, setStandaloneFimEnabled(!curOn));
    }
    return { ok: false, key: k, code: "mtnode_not_running" };
  });
}

/** 构造 Standalone Hybrid Host Bridge：
 *  · 本地直跑：assets.* / ai.report / net.search / fs.*(本地工作目录) / net.download / tools.*(本地自带后端)
 *  · 桥接 MTNode：agent.* / canvas.* / audio.* / net.fetch / 未在本地找到的全局工具 */
function createStandaloneHybridBridge(appId, appKind) {
  const NS_CAP = {
    canvas: "canvasHost",
    agent: "agentHost",
    fs: "canvasHost",
    audio: "voiceGen",
    tools: "canvasHost",
    net: "canvasHost",
    assets: "assetHost",
  };

  function ensureDeclared(ns) {
    const capId = NS_CAP[ns];
    if (!capId) return { ok: true };
    let sum = null;
    try {
      sum = appsStore.appHostSummaryOf(appId);
    } catch {}
    const caps = isObj(sum && sum.capabilities) ? sum.capabilities : {};
    if (caps[capId] === true) return { ok: true };
    return bad(
      t("这个应用没有声明该能力（app.json 的 capabilities.") +
        capId +
        t("）：请在 MTNode 应用设置中开启该能力后再试"),
      "not_declared",
    );
  }

  function resolveWorkdir() {
    const bound = readLocalBoundWorkspace(appId);
    if (bound && bound.workspace) return bound;
    return {
      canvasId: "",
      canvasName: resolvedAppName || appId,
      workspace: fallbackLocalWorkspace(appId, appKind),
    };
  }

  async function localFs(method, args) {
    const a = isObj(args) ? args : {};
    const wdInfo = resolveWorkdir();
    const wd = wdInfo.workspace;
    const rel = s(a.rel == null ? (a.path == null ? "" : a.path) : a.rel).replace(/\\/g, "/");
    const abs = path.isAbsolute(rel) ? path.resolve(rel) : path.resolve(wd, rel || ".");
    const outside = wd ? !insideOf(wd, abs) : false;

    if (method === "exists") {
      try {
        return { ok: true, path: abs, exists: fs.existsSync(abs), outside };
      } catch (err) {
        return bad(t("文件操作失败：") + ((err && err.message) || err), "fs_failed");
      }
    }
    if (method === "imageDataUrl") {
      try {
        if (!fs.existsSync(abs)) return bad(t("这张图不在：") + abs, "no_file");
        const st = fs.statSync(abs);
        if (!st.isFile()) return bad(t("这不是一个文件：") + abs, "not_file");
        const mime = IMAGE_MIME[path.extname(abs).toLowerCase()];
        if (!mime) return bad(t("只认图片（png / jpg / webp / gif / bmp）"), "bad_ext");
        if (st.size > FILE_MAX_BYTES) return bad(t("图片太大（上限 8MB）"), "too_large");
        const buf = fs.readFileSync(abs);
        return {
          ok: true,
          path: abs,
          bytes: buf.length,
          mime,
          outside,
          dataUrl: "data:" + mime + ";base64," + buf.toString("base64"),
        };
      } catch (err) {
        return bad(t("读图失败：") + ((err && err.message) || err), "image_read_failed");
      }
    }
    if (!insideOf(wd, abs)) return bad(t("只能读写工作目录里的文件"), "outside");
    try {
      if (method === "root") return { ok: true, root: wd, canvasId: wdInfo.canvasId, canvasName: wdInfo.canvasName };
      if (method === "readText") {
        const st = fs.statSync(abs);
        if (st.size > FILE_MAX_BYTES) return bad(t("文件太大（上限 8MB）"), "too_large");
        return { ok: true, path: abs, text: fs.readFileSync(abs, "utf8") };
      }
      if (method === "writeText") {
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, s(a.content), "utf8");
        return { ok: true, path: abs };
      }
      if (method === "list") {
        const ents = fs.readdirSync(abs, { withFileTypes: true });
        return {
          ok: true,
          path: abs,
          items: ents.map((e) => ({ name: s(e.name), dir: !!(e.isDirectory && e.isDirectory()) })),
        };
      }
      if (method === "mkdir") {
        fs.mkdirSync(abs, { recursive: true });
        return { ok: true, path: abs };
      }
      if (method === "remove") {
        if (abs === wd) return bad(t("不能删工作目录本身"), "refused");
        fs.rmSync(abs, { recursive: true, force: true });
        return { ok: true, path: abs };
      }
      return bad(t("不认识的文件操作"), "bad_op");
    } catch (err) {
      return bad(t("文件操作失败：") + ((err && err.message) || err), "fs_failed");
    }
  }

  async function localAssets(caller, method, args) {
    const a = isObj(args) ? args : {};
    const actor = { kind: "app", id: s(caller.id || appId), name: s(caller.name || resolvedAppName) };
    const r = await assetsStore.assetActorCall(actor, s(method), a);
    if (!r || r.ok !== true) return isObj(r) ? r : bad(t("素材库操作失败"), "failed");
    if (method === "readItem" && (a.withDataUrl === true || a.dataUrl === true)) {
      const p = s(r.file && r.file.path);
      const mime = p ? IMAGE_MIME[path.extname(p).toLowerCase()] : "";
      if (p && mime) {
        try {
          const st = fs.statSync(p);
          if (st.isFile() && st.size <= FILE_MAX_BYTES) {
            r.dataUrl = "data:" + mime + ";base64," + fs.readFileSync(p).toString("base64");
            r.mime = mime;
          }
        } catch {}
      }
    }
    return r;
  }

  async function localNet(method, args) {
    const a = isObj(args) ? args : {};
    const url = s(a.url);
    if (method === "search") {
      return netDownload.search({ url, headers: a.headers, timeoutMs: a.timeoutMs });
    }
    if (method === "fetch") {
      const r = await netDownload.search({ url, headers: a.headers, timeoutMs: a.timeoutMs });
      if (!r || r.ok !== true) return r || bad(t("网络请求失败"), "net_failed");
      return { ok: true, text: s(r.text), status: r.status };
    }
    if (method === "download") {
      const wdInfo = resolveWorkdir();
      const wd = wdInfo.workspace;
      const rel = s(a.rel == null ? (a.path == null ? "" : a.path) : a.rel).replace(/\\/g, "/");
      if (!rel) return bad(t("没给落盘位置"), "bad_dest");
      const abs = path.resolve(wd, rel);
      if (!insideOf(wd, abs)) return bad(t("只能写进工作目录里"), "outside");
      const ext = path.extname(abs).toLowerCase();
      if (!netDownload.OK_EXT.has(ext)) return bad(t("只认素材扩展名（图 / 音 / 视频）"), "bad_ext");
      return netDownload.download({
        url,
        destPath: abs,
        headers: a.headers,
        maxBytes: a.maxBytes,
        timeoutMs: a.timeoutMs,
      });
    }
    return bad(t("不认识的网络操作"), "bad_method");
  }

  async function localTools(method, args) {
    const a = isObj(args) ? args : {};
    if (method === "list") {
      try {
        return { ok: true, items: backendReg.publicList() };
      } catch (err) {
        return bad((err && err.message) || err, "tools_failed");
      }
    }
    if (method === "install") {
      return await backendReg.installFromApp(appId, s(a.id || a.tool));
    }
    if (method === "call") {
      const id = s(a.id || a.tool);
      const localItems = backendReg.publicList();
      if (localItems.some((it) => it && it.id === id)) {
        return await backendReg.callItem(id, a.args || {});
      }
      // 未在本地后端注册表找到 → 若是 MTNode 托管工具则桥接 MTNode
      return await bridgeClient.callHost("tools", "call", a, t("本机工具调用"));
    }
    return bad(t("不认识的工具操作"), "bad_method");
  }

  function localAiReport(caller, args) {
    const a = isObj(args) ? args : {};
    const frame = {
      key: s(a.key) || "app:" + appId + ":" + s(a.reqId || a.title || "report"),
      appId,
      appName: s((caller && caller.name) || resolvedAppName || appId),
      kind: s(a.kind || "app-text"),
      title: s(a.title),
      model: s(a.model),
      phase: s(a.phase || "queued"),
      detail: s(a.detail == null ? (a.text == null ? "" : a.text) : a.detail),
    };
    const pushed = caller && typeof caller.send === "function" ? caller.send("ai:activity", frame) === true : false;
    return { ok: true, pushed, key: frame.key };
  }

  const MTNODE_LABELS = {
    agent: "Agent 会话调用",
    canvas: "画布读写与节点执行",
    audio: "本机语音合成（Breeze TTS 2）",
  };

  return {
    bindCanvas: () => ({ ok: true }),
    call: async (caller, ns, method, args) => {
      const namespace = s(ns).trim();
      const fn = s(method).trim();
      const decl = ensureDeclared(namespace);
      if (!decl.ok) return decl;

      if (namespace === "ai" && fn === "report") return localAiReport(caller, args);
      if (namespace === "assets") return await localAssets(caller, fn, args);
      if (namespace === "net") return await localNet(fn, args);
      if (namespace === "fs") return await localFs(fn, args);
      if (namespace === "tools") return await localTools(fn, args);

      // 以下能力依赖 MTNode 主进程/主窗口运行态：透明桥接，未运行则弹窗一键打开 MTNode
      if (namespace === "agent" || namespace === "canvas" || namespace === "audio") {
        return await bridgeClient.callHost(
          namespace,
          fn,
          args,
          t(MTNODE_LABELS[namespace] || "MTNode 宿主能力"),
        );
      }
      return bad(t("不认识的能力：") + namespace + "." + fn, "bad_method");
    },
  };
}

/** 根据应用自身图标为独立窗口设置真正的桌面图标 */
function applyAppWindowIcon(win, appDir, manifest) {
  if (!win || win.isDestroyed()) return;
  try {
    const iconPath = findAppIconPath(appDir, manifest);
    if (!iconPath || !fs.existsSync(iconPath)) return;
    const img = nativeImage.createFromPath(iconPath);
    if (img && !img.isEmpty()) win.setIcon(img);
  } catch {}
}

/** 为独立窗口拍截图（与 MTNode 上架窗口 shotAppWindow 同口径） */
async function captureStandaloneShot() {
  const w = activeAppWin;
  if (!w || w.isDestroyed()) {
    return bad(t("应用窗口未打开"), "not_open");
  }
  if (w.isMinimized()) {
    return bad(t("应用窗口已最小化：先还原窗口，再回来拍图"), "minimized");
  }
  try {
    const img = await w.webContents.capturePage();
    if (!img || img.isEmpty()) return bad(t("截图为空：应用窗口可能还没画出来，稍等一下再拍"), "empty_shot");
    const full = img.toPNG();
    if (!full || !full.length) return bad(t("截图为空"), "empty_shot");
    const size = img.getSize ? img.getSize() : { width: 0, height: 0 };
    const ICON_SHOT_MAX_BYTES = 500 * 1024;
    let buf = full;
    let ext = "png";
    if (buf.length > ICON_SHOT_MAX_BYTES) {
      const sw = Math.max(1, Math.min(512, Number(size.width) || 512));
      const resized = img.resize({ width: sw, quality: "good" });
      const small = resized.toPNG();
      if (small && small.length) buf = small;
      if (buf.length > ICON_SHOT_MAX_BYTES) {
        const jpg = resized.toJPEG(85);
        if (jpg && jpg.length && jpg.length < buf.length) {
          buf = jpg;
          ext = "jpg";
        }
      }
    }
    const mime = ext === "jpg" ? "image/jpeg" : "image/png";
    return {
      ok: true,
      id: APP_ID,
      ext,
      mime,
      bytes: buf.length,
      width: size.width,
      height: size.height,
      base64: buf.toString("base64"),
      dataUrl: "data:" + mime + ";base64," + buf.toString("base64"),
    };
  } catch (err) {
    return bad(t("截图失败：") + ((err && err.message) || err), "shot_failed");
  }
}

/* ── 主启动流程 ── */
app.whenReady().then(async () => {
  if (!APP_ID) {
    dialog.showErrorBox("MTNode App", t("缺少 --app-id 参数，无法启动独立应用。"));
    app.exit(1);
    return;
  }

  // 注册独立进程的输入补全开关与宿主快捷键 IPC（fim:setEnabled / hostkey:run）
  try {
    registerStandaloneHostIpc();
  } catch {}

  // 注册本地素材库与本地重后端注册中心（不依赖 MTNode）
  try {
    assetsStore.registerAssetsIpc({ getDataDir: DATA, t });
  } catch {}
  try {
    backendReg.registerBackendRegistryIpc({ getDataDir: DATA, getMainWin: () => null });
  } catch {}

  // 若命令行指定了 --app-dir，确保读取清单拿到应用名和版本
  let manifest = {};
  if (resolvedAppDir && fs.existsSync(path.join(resolvedAppDir, "app.json"))) {
    manifest = readJson(path.join(resolvedAppDir, "app.json"), {}) || {};
    resolvedAppName = s(manifest.title || manifest.name || APP_ID);
    resolvedAppVersion = s(manifest.version || "");
    if (!resolvedAppKind) resolvedAppKind = manifest.dev === true ? "dev" : "down";
  }

  // 构造 MTNode 桥接客户端（仅在调用 agent / canvas / audio / asr 时按需连接或询问打开 MTNode）
  bridgeClient = createHostBridgeClient({
    appId: APP_ID,
    appName: resolvedAppName,
    appKind: resolvedAppKind || "down",
    appDir: resolvedAppDir,
    getDataDir: DATA,
    confirmLaunch: confirmOpenMtnode,
    onEvent: (msg) => {
      try {
        if (!activeAppWin || activeAppWin.isDestroyed()) return;
        if (msg && msg.type === "channel" && msg.channel) {
          activeAppWin.webContents.send(s(msg.channel), msg.payload);
        } else {
          activeAppWin.webContents.send("appHost:stream", msg);
        }
      } catch {}
    },
  });

  const hybridBridge = createStandaloneHybridBridge(APP_ID, resolvedAppKind || "down");

  // 复用 apps-store.js 全部标准应用 IPC（storage / dataDir / textGen / imageGen / hostModels / capabilities / windowChrome / authorTag / mediaWave / asr 等）
  appsStore.registerAppsIpc({
    getDataDir: DATA,
    getMainWin: () => null,
    hostBridge: hybridBridge,
    getAppVersion: () => app.getVersion(),
    t,
    authState: () => authStore.state(),
    aiCall: (spec) => standaloneAi.apiCall(spec),
    aiCallStream: (spec, emit) => standaloneAi.aiCallStream(spec, emit),
    shrinkImage: (buf, ext) => standaloneAi.shrinkImage(buf, ext, 1080),
    getProviderCatalog: () => null,
    /* ASR（SenseVoice）：按需桥接 MTNode 的 dsh 语音通道 */
    getDsh: () => ({
      speech: (payload) => bridgeClient.callAsr("speech", payload),
    }),
    readMediaLock: () => mediaGenLock.refreshStaleLock(),
    locale: () => I18n.getLocale(),
  });

  // 在 standalone 进程内，appHost.quit() 只退出本独立应用，绝不影响 MTNode
  appsStore.setQuitHandler(() => {
    try {
      app.quit();
    } catch {}
  });

  // 启动独立应用窗口（直接走 apps-store 的本地 BrowserWindow 实现）
  const opened = appsStore.openAppWindow(APP_ID, resolvedAppKind, CANVAS_ID_ARG, {
    inProcess: true,
    dirOverride: resolvedAppDir,
  });
  if (!opened || opened.ok === false) {
    dialog.showErrorBox(
      resolvedAppName || APP_ID,
      t("无法启动应用：") + s((opened && opened.error) || t("未知错误")),
    );
    app.exit(1);
    return;
  }

  resolvedAppDir = s(opened.dir || resolvedAppDir);
  resolvedAppKind = s(opened.kind || resolvedAppKind || "down");
  resolvedAppVersion = s(opened.version || resolvedAppVersion);
  if (resolvedAppDir && fs.existsSync(path.join(resolvedAppDir, "app.json"))) {
    manifest = readJson(path.join(resolvedAppDir, "app.json"), manifest) || manifest;
    resolvedAppName = s(manifest.title || manifest.name || APP_ID);
  }

  const wins = BrowserWindow.getAllWindows();
  activeAppWin = wins[0] || null;
  if (activeAppWin) {
    applyAppWindowIcon(activeAppWin, resolvedAppDir, manifest);
    activeAppWin.on("closed", () => {
      activeAppWin = null;
    });
  }

  // 启动自身控制口（供二次双击去重前置 / MTNode 上架截图与远程关闭）
  appControlServer = createAppControlServer({
    appId: APP_ID,
    appKind: resolvedAppKind,
    appDir: resolvedAppDir,
    appName: resolvedAppName,
    version: resolvedAppVersion,
    getDataDir: DATA,
    onFocus: (opts2) => {
      const w = activeAppWin;
      if (!w || w.isDestroyed()) return { ok: false, code: "not_open" };
      if (opts2 && opts2.reload) {
        try {
          if (w.webContents && typeof w.webContents.reloadIgnoringCache === "function") {
            w.webContents.reloadIgnoringCache();
          }
        } catch {}
      }
      try {
        if (w.isMinimized()) w.restore();
        w.show();
        w.focus();
      } catch {}
      return { ok: true, id: APP_ID, title: s(w.getTitle && w.getTitle()) };
    },
    onClose: () => {
      appsStore.closeAppWindow(APP_ID);
      return { ok: true };
    },
    onShot: () => captureStandaloneShot(),
  });
  await appControlServer.start();

  // 若 MTNode 正好在线，静默同步一次打开态（绝不弹窗）
  bridgeClient.notifyWindowState(true).catch(() => {});
});

app.on("second-instance", () => {
  if (activeAppWin && !activeAppWin.isDestroyed()) {
    try {
      if (activeAppWin.isMinimized()) activeAppWin.restore();
      activeAppWin.show();
      activeAppWin.focus();
    } catch {}
  }
});

app.on("window-all-closed", () => {
  app.quit();
});

let cleanedUp = false;
app.on("before-quit", () => {
  if (cleanedUp) return;
  cleanedUp = true;
  try {
    appsStore.shutdownApps();
  } catch {}
  try {
    if (bridgeClient) {
      bridgeClient.disconnectStream();
      bridgeClient.notifyWindowState(false).catch(() => {});
    }
  } catch {}
  try {
    if (appControlServer) appControlServer.stop();
  } catch {}
  try {
    backendReg.shutdownBackendRegistry().catch(() => {});
  } catch {}
});
