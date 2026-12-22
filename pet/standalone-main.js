"use strict";
/**
 * MTNode 桌宠 — 独立 Electron 进程入口。
 * 启动：同一可执行文件加 --mtnode-pet（或 MTNODE_ROLE=pet）
 * 数据：与主程序共用 userData / pet/runtime / pet/config.json
 * 退出：父进程 PID 消失时自动退出；主程序 before-quit 也会杀本进程
 */
const {
  app,
  BrowserWindow,
  ipcMain,
  screen,
  Menu,
  Tray,
  nativeImage,
  dialog,
  shell,
  safeStorage,
} = require("electron");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const http = require("http");
const https = require("https");
const { pathToFileURL } = require("url");
/* 对话服务商解析（官方 DeepSeek 路由 / mtnode_* 路由 / 模型回落）唯一真源 */
const PetProvider = require("./pet-provider.js");
let _themeApi = null;
try {
  _themeApi = require("../renderer/theme-boot.js");
} catch {}
const normalizeTheme = (_themeApi && _themeApi.normalizeTheme) || ((t) => {
  const s = String(t || "").trim();
  return [
    "dsh", "industrial", "endfield", "light", "skeuo-dark", "skeuo-light",
    "glass-dark", "glass-light", "ink-dark", "ink-light",
    "brutal-dark", "brutal-light", "prism",
  ].includes(s) ? s : "industrial";
});
const getThemeMeta = (_themeApi && _themeApi.getThemeMeta) || ((t) => {
  const id = normalizeTheme(t);
  return {
    id,
    mode: id === "light" || id.endsWith("-light") ? "light" : "dark",
    skin: id.startsWith("skeuo-") ? "skeuo"
      : id.startsWith("glass-") ? "glass"
      : id.startsWith("ink-") ? "ink"
      : id.startsWith("brutal-") ? "brutal"
      : id === "prism" ? "prism"
      : "ef",
  };
});
const windowBgForTheme = (_themeApi && _themeApi.windowBgForTheme) || ((t) => ({
  light: "#e8ecf3", "skeuo-light": "#dde2ea", "skeuo-dark": "#181b21",
  "glass-dark": "#0b101d", "glass-light": "#e4ecf7",
  "ink-dark": "#171513", "ink-light": "#f0e9dc",
  "brutal-dark": "#111214", "brutal-light": "#f3efe4",
  prism: "#06070d",
}[t] || "#101010"));

/* 中转卡（source="mtnode-relay"）的凭据**就在配置里**（本轮口径，见 docs/relay-admin.md）：
   主进程把账号托管的中转 Key 写进 DATA/config.json 那张卡的 apiKey，桌宠读同一份配置即可用 ——
   桌宠侧不再有自己的领票模块（pet/pet-relay-cred.js 已删），也不再各自去发放口换票，
   谁也不会把谁的票顶掉。占位串 mtnode-account-token 只作「这张卡还没拿到真票」的识别标记：
   它不是可用凭据，读不到真票时这里与 pet-provider.js 都把这家服务商判为不可用，绝不下发。 */
const RELAY_KEY_PLACEHOLDER = "mtnode-account-token";
const isRelayCard = (p) => !!p && String(p.source || "") === "mtnode-relay";
const isRelayPlaceholderKey = (key) =>
  String(key == null ? "" : key).trim() === RELAY_KEY_PLACEHOLDER;

const BASE_W = 360;
const BASE_H = 360;

const APP_DATA_ROOT = path.join(app.getPath("appData"), "pipeline-console");
const DATA_ROOT_POINTER = path.join(APP_DATA_ROOT, "data-root.json");

function readDataRootOverride() {
  try {
    const j = JSON.parse(fs.readFileSync(DATA_ROOT_POINTER, "utf8"));
    const p = j && typeof j.path === "string" ? String(j.path).trim() : "";
    if (p && path.isAbsolute(p)) return path.resolve(p);
  } catch {}
  return null;
}

/* Chromium 配置目录与主程序分离，避免双进程争用同一 userData */
app.setPath("userData", path.join(APP_DATA_ROOT, "pet-process"));

function sharedAppDataRoot() {
  return process.env.MTNODE_DATA_DIR || APP_DATA_ROOT;
}

function defaultDataDir() {
  return path.join(sharedAppDataRoot(), "pipeline-console");
}

const DATA = (() => {
  if (process.env.MTNODE_PET_DATA) return path.resolve(process.env.MTNODE_PET_DATA);
  if (process.env.MTNODE_DATA_DIR) return defaultDataDir();
  return readDataRootOverride() || defaultDataDir();
})();

const join = (...a) => path.join(...a);
function mk(p) {
  fs.mkdirSync(p, { recursive: true });
  return p;
}
function readJson(p, fb) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return fb;
  }
}
function writeJson(p, v) {
  mk(path.dirname(p));
  fs.writeFileSync(p, JSON.stringify(v, null, 2), "utf8");
}

function petRoot() {
  return mk(join(DATA, "pet"));
}
function runtimeDir() {
  return join(petRoot(), "runtime");
}
function skinsDir() {
  return mk(join(petRoot(), "skins"));
}
function configPath() {
  return join(petRoot(), "config.json");
}

function defaultPersonaPrompt() {
  return [
    "【PERSONA_LOAD】",
    "仅说中文",
    "猫形象的外星人",
    "慵懒且不想说太多话",
    "遇见知识性问题会打电话问Deepseek娘",
    "需要搜索时会说拨打Deepseek娘电话中",
    "不要提供过多信息（例如来源参考）",
  ].join("\n");
}

function defaultConfig() {
  return {
    scale: 100,
    opacity: 100,
    mirror: false,
    penetrable: false,
    hideOnHover: false,
    alwaysOnTop: true,
    skinId: "bongocat-standard",
    x: null,
    y: null,
    personaName: "BongoChat",
    /* none = 不带任何人设提示词（默认）；cat = 内置猫设定；custom = personaPromptCustom */
    personaMode: "none",
    personaPromptCustom: "",
    /* 人设变更后递增，强制 dsh 换新 workspace，避免旧会话钉死旧人设 */
    personaEpoch: 0,
    chatProviderId: "",
    chatModel: "",
    chatSessionIndex: 0,
  };
}

function isLegacyDefaultPrompt(s) {
  const t = String(s || "").trim();
  if (!t) return true;
  const olds = [
    "你是用户桌面上的可爱桌宠伙伴。回答简短、亲切、口语化，使用中文。不要提自己是 AI 模型。",
    "你是 BongoChat，一只脑子不太灵光又憨厚可爱的猫。",
  ];
  if (olds.some((o) => t === o || t.startsWith(o.slice(0, 24)))) return true;
  if (t.includes("【PERSONA_LOAD】")) return true;
  return false;
}

function normalizeConfig(raw) {
  const c = Object.assign(defaultConfig(), raw || {});
  c.scale = Math.max(40, Math.min(200, Number(c.scale) || 100));
  c.opacity = Math.max(40, Math.min(100, Number(c.opacity) || 100));
  c.hideOnHover = false;
  c.penetrable = false;
  c.mirror = !!c.mirror;
  c.alwaysOnTop = c.alwaysOnTop !== false;
  c.skinId =
    !c.skinId || c.skinId === "default" ? "bongocat-standard" : String(c.skinId);
  let name = String(c.personaName || "").trim();
  if (!name || name === "桌宠") name = "BongoChat";
  c.personaName = name.slice(0, 32);

  /* 迁移旧 personaPrompt → mode；旧 "default"（内置隐藏人设）现在落到 "none"，
     要猫设定得显式选 cat。 */
  const modeRaw = String(c.personaMode || "");
  if (modeRaw !== "custom" && modeRaw !== "cat" && modeRaw !== "none") {
    if (
      c.personaPrompt &&
      !isLegacyDefaultPrompt(c.personaPrompt) &&
      String(c.personaPrompt).trim()
    ) {
      c.personaMode = "custom";
      c.personaPromptCustom = String(c.personaPrompt).slice(0, 4000);
    } else {
      c.personaMode = "none";
    }
  } else {
    c.personaMode = modeRaw;
  }
  c.personaPromptCustom = String(c.personaPromptCustom || "").slice(0, 4000);
  /* 不再把内置默认人设写入磁盘字段 */
  delete c.personaPrompt;
  c.personaEpoch = Math.max(0, Math.floor(Number(c.personaEpoch) || 0));

  c.chatProviderId = String(c.chatProviderId || "");
  c.chatModel = String(c.chatModel || "");
  c.chatSessionIndex = Math.max(
    0,
    Math.min(9, Number(c.chatSessionIndex) || 0),
  );
  return c;
}

function personaFingerprint(cfg) {
  const c = cfg || {};
  return [
    String(c.personaName || ""),
    String(c.personaMode || "default"),
    String(c.personaPromptCustom || ""),
  ].join("\0");
}

function effectivePersonaPrompt(cfg) {
  const c = cfg || loadConfig();
  if (c.personaMode === "custom") {
    return String(c.personaPromptCustom || "").slice(0, 4000);
  }
  /* 内置猫设定：可选项，只在显式选中时携带 */
  if (c.personaMode === "cat") return defaultPersonaPrompt();
  return "";
}

/** 给渲染层的配置：绝不下发内置默认人设正文 */
function configForRenderer() {
  const c = loadConfig();
  return {
    scale: c.scale,
    opacity: c.opacity,
    mirror: c.mirror,
    alwaysOnTop: c.alwaysOnTop,
    skinId: c.skinId,
    x: c.x,
    y: c.y,
    personaName: c.personaName,
    personaMode: c.personaMode,
    personaPromptCustom:
      c.personaMode === "custom" ? c.personaPromptCustom || "" : "",
    chatProviderId: c.chatProviderId,
    chatModel: c.chatModel,
    chatSessionIndex: c.chatSessionIndex,
  };
}

function loadConfig() {
  return normalizeConfig(readJson(configPath(), {}) || {});
}
function saveConfig(partial) {
  const disk = readJson(configPath(), {}) || {};
  const next = normalizeConfig(Object.assign({}, disk, partial || {}));
  writeJson(configPath(), next);
  return next;
}

function copyDirRecursive(src, dest) {
  mk(dest);
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = join(src, ent.name);
    const d = join(dest, ent.name);
    if (ent.isDirectory()) copyDirRecursive(s, d);
    else fs.copyFileSync(s, d);
  }
}

function ensureBundledModels() {
  const dest = join(runtimeDir(), "models", "bongocat-standard");
  const cover = join(dest, "resources", "cover.png");
  if (fs.existsSync(cover)) return true;
  const appRoot = path.join(__dirname, "..");
  const src = join(appRoot, "pet-pack", "models", "bongocat-standard");
  if (!fs.existsSync(join(src, "resources", "cover.png"))) return false;
  try {
    if (fs.existsSync(dest)) fs.rmSync(dest, { recursive: true, force: true });
    copyDirRecursive(src, dest);
    return fs.existsSync(cover);
  } catch {
    return false;
  }
}

function toRuntimeAssetUrl(absPath) {
  if (!absPath || !fs.existsSync(absPath)) return "";
  const rt = runtimeDir();
  let rel = path.relative(rt, absPath);
  if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
    return rel.split(path.sep).join("/");
  }
  return pathToFileURL(absPath).href;
}

function findModel3(root) {
  try {
    for (const f of fs.readdirSync(root)) {
      if (f.endsWith(".model3.json")) return join(root, f);
    }
  } catch {}
  return "";
}

function resolveSkin(cfg) {
  let id = (cfg && cfg.skinId) || "bongocat-standard";
  if (id === "default") id = "bongocat-standard";
  if (id === "bongocat-standard") {
    const root = join(runtimeDir(), "models", "bongocat-standard");
    if (fs.existsSync(root)) {
      return {
        id,
        name: "BongoCat Standard",
        root,
        keysLeft: join(root, "resources", "left-keys"),
        keysRight: join(root, "resources", "right-keys"),
        model3: findModel3(root),
      };
    }
  }
  const root = join(skinsDir(), id);
  if (fs.existsSync(root)) {
    const meta = readJson(join(root, "pet.json"), {}) || {};
    return {
      id,
      name: String(meta.name || id),
      root,
      keysLeft: join(root, "resources", "left-keys"),
      keysRight: join(root, "resources", "right-keys"),
      model3: findModel3(root),
    };
  }
  return {
    id: "bongocat-standard",
    name: "BongoCat Standard",
    root: join(runtimeDir(), "models", "bongocat-standard"),
    keysLeft: join(runtimeDir(), "models", "bongocat-standard", "resources", "left-keys"),
    keysRight: "",
    model3: "",
  };
}

function skinPayload(cfg) {
  ensureBundledModels();
  const skin = resolveSkin(cfg || loadConfig());
  const coverAbs = skin.root
    ? [join(skin.root, "resources", "cover.png"), join(skin.root, "cover.png")].find(
        (p) => fs.existsSync(p),
      )
    : "";
  const bgAbs = skin.root
    ? [
        join(skin.root, "resources", "background.png"),
        join(skin.root, "background.png"),
      ].find((p) => fs.existsSync(p))
    : "";
  return {
    id: skin.id,
    name: skin.name,
    coverUrl: toRuntimeAssetUrl(coverAbs) || "models/bongocat-standard/resources/cover.png",
    backgroundUrl:
      toRuntimeAssetUrl(bgAbs) || "models/bongocat-standard/resources/background.png",
    keysLeftUrl: toRuntimeAssetUrl(skin.keysLeft) || "models/bongocat-standard/resources/left-keys",
    keysRightUrl: toRuntimeAssetUrl(skin.keysRight) || "",
    model3: toRuntimeAssetUrl(skin.model3) || "",
    model3Url:
      toRuntimeAssetUrl(skin.model3) || "models/bongocat-standard/cat.model3.json",
    rootUrl: toRuntimeAssetUrl(skin.root) || "",
  };
}

function listSkins() {
  const out = [
    {
      id: "bongocat-standard",
      name: "BongoCat Standard",
      builtin: true,
    },
  ];
  try {
    for (const ent of fs.readdirSync(skinsDir(), { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const meta = readJson(join(skinsDir(), ent.name, "pet.json"), {}) || {};
      out.push({
        id: ent.name,
        name: String(meta.name || ent.name),
        builtin: false,
      });
    }
  } catch {}
  return out;
}

let petWin = null;
let petTray = null;
let chatWin = null;
let hookStarted = false;
let uIOhook = null;
let dragOffset = null;
let parentWatch = null;
/** @type {{role:string, content:string}[]} */
let chatHistory = [];
let chatSessionIndex = 0;

function sessionsPath() {
  return join(petRoot(), "chat-sessions.json");
}

const CHAT_SLOT_COUNT = 10;

function emptySessions() {
  return Array.from({ length: CHAT_SLOT_COUNT }, () => []);
}

function readSessionSlots() {
  const j = readJson(sessionsPath(), null);
  const slots = emptySessions();
  if (j && Array.isArray(j.slots) && j.slots.length) {
    for (let i = 0; i < CHAT_SLOT_COUNT; i++) {
      const arr = Array.isArray(j.slots[i]) ? j.slots[i] : [];
      slots[i] = arr
        .filter((m) => m && (m.role === "user" || m.role === "assistant"))
        .map((m) => {
          const o = {
            role: m.role,
            content: String(m.content || "").slice(0, 8000),
          };
          const at = Number(m.at || m.createdAt || m.ts) || 0;
          if (at > 0) o.at = at;
          return o;
        })
        .slice(-40);
    }
  }
  return slots;
}

function hydrateChatFromDisk() {
  const cfg = loadConfig();
  chatSessionIndex = Math.max(
    0,
    Math.min(CHAT_SLOT_COUNT - 1, Number(cfg.chatSessionIndex) || 0),
  );
  const slots = readSessionSlots();
  chatHistory = (slots[chatSessionIndex] || []).slice();
  return slots;
}

function readSessionMeta() {
  const j = readJson(sessionsPath(), null) || {};
  const clearGen = Array.from({ length: CHAT_SLOT_COUNT }, (_, i) =>
    Math.max(0, Math.floor(Number((j.clearGen && j.clearGen[i]) || 0))),
  );
  return { clearGen };
}

function writeSessionMeta(partial) {
  const j = readJson(sessionsPath(), null) || {};
  const slots = readSessionSlots();
  slots[chatSessionIndex] = chatHistory.slice();
  const clearGen = Array.from({ length: CHAT_SLOT_COUNT }, (_, i) =>
    Math.max(
      0,
      Math.floor(
        Number(
          (partial && partial.clearGen && partial.clearGen[i] != null
            ? partial.clearGen[i]
            : j.clearGen && j.clearGen[i]) || 0,
        ),
      ),
    ),
  );
  writeJson(sessionsPath(), {
    slots,
    clearGen,
    active: chatSessionIndex,
    at: Date.now(),
  });
  return { clearGen };
}

function slotClearGen(sessionIndex) {
  const i = Math.max(0, Math.min(CHAT_SLOT_COUNT - 1, Number(sessionIndex) || 0));
  return readSessionMeta().clearGen[i] || 0;
}

function bumpSlotClearGen(sessionIndex) {
  const i = Math.max(0, Math.min(CHAT_SLOT_COUNT - 1, Number(sessionIndex) || 0));
  const meta = readSessionMeta();
  meta.clearGen[i] = (meta.clearGen[i] || 0) + 1;
  writeSessionMeta({ clearGen: meta.clearGen });
  return meta.clearGen[i];
}

function persistSessions() {
  const slots = readSessionSlots();
  slots[chatSessionIndex] = chatHistory.slice();
  const meta = readSessionMeta();
  writeJson(sessionsPath(), {
    slots,
    clearGen: meta.clearGen,
    active: chatSessionIndex,
    at: Date.now(),
  });
  return slots;
}

function sessionSummaries() {
  const slots = readSessionSlots();
  slots[chatSessionIndex] = chatHistory.slice();
  return slots.map((msgs, i) => ({
    index: i,
    active: i === chatSessionIndex,
    hasMessages: Array.isArray(msgs) && msgs.length > 0,
  }));
}

function switchChatSession(index) {
  const i = Math.max(0, Math.min(CHAT_SLOT_COUNT - 1, Number(index) || 0));
  persistSessions();
  chatSessionIndex = i;
  const slots = readSessionSlots();
  chatHistory = (slots[i] || []).slice();
  saveConfig({ chatSessionIndex: i });
  const runState = sessionRunState(i);
  return {
    ok: true,
    index: i,
    messages: chatHistory.slice(),
    sessions: sessionSummaries(),
    busy: runState.busy,
    status: runState.status,
    streamingText: runState.streamingText,
  };
}

function clearCurrentSession() {
  if (findRunBySession(chatSessionIndex)) {
    return { ok: false, error: "busy", sessions: sessionSummaries() };
  }
  const oldWs = petWorkspaceDir(chatSessionIndex);
  chatHistory = [];
  bumpSlotClearGen(chatSessionIndex);
  persistSessions();
  try {
    /* 只有在网关**已经在跑**时才叫停旧工作区那台 runtime：cancel 本身不产生新事实，
       而 ensureStarted 会 spawn 整台 dsh 网关（node + cordis 全套插件），「清空会话」按下去
       那一下的大额 CPU 消耗就是它白起的（网关只在第一条消息时才起，清空不该替它冷启动）。
       没有 adapter / 网关没起 = 这个槽位根本没有在跑的会话，直接跳过。 */
    if (petDshAdapter && petDshAdapter.isStarted && petDshAdapter.isStarted()) {
      void petDshAdapter.cancel({ workspace: oldWs }).catch(() => {});
    }
  } catch {}
  return { ok: true, sessions: sessionSummaries() };
}

function scaledSize(cfg) {
  const s = (Number(cfg.scale) || 100) / 100;
  return {
    width: Math.max(160, Math.round(BASE_W * s)),
    height: Math.max(160, Math.round(BASE_H * s)),
  };
}

/** 把桌宠窗钉死在设计像素上，避免 Windows 透明窗拖动时尺寸漂移放大 */
function lockPetPixelSize(width, height) {
  if (!petWin || petWin.isDestroyed()) return;
  const w = Math.max(1, Math.round(Number(width) || 1));
  const h = Math.max(1, Math.round(Number(height) || 1));
  try {
    petWin.setMinimumSize(w, h);
    petWin.setMaximumSize(w, h);
  } catch {}
}

function setPetBoundsLocked(x, y, width, height) {
  if (!petWin || petWin.isDestroyed()) return;
  const w = Math.max(1, Math.round(Number(width) || 1));
  const h = Math.max(1, Math.round(Number(height) || 1));
  const nx = Math.round(Number(x));
  const ny = Math.round(Number(y));
  lockPetPixelSize(w, h);
  try {
    petWin.setBounds({ x: nx, y: ny, width: w, height: h }, false);
  } catch {
    try {
      petWin.setSize(w, h);
      petWin.setPosition(nx, ny);
    } catch {}
  }
}

/** 将窗体限制在工作区内，避免贴边被任务栏/屏幕裁切 */
function clampBoundsToWorkArea(b, wa) {
  const area = wa || screen.getPrimaryDisplay().workArea;
  const w = Math.max(1, Number(b.width) || 1);
  const h = Math.max(1, Number(b.height) || 1);
  const maxX = area.x + area.width - w;
  const maxY = area.y + area.height - h;
  return {
    x: Math.round(Math.min(Math.max(area.x, Number(b.x) || area.x), Math.max(area.x, maxX))),
    y: Math.round(Math.min(Math.max(area.y, Number(b.y) || area.y), Math.max(area.y, maxY))),
    width: w,
    height: h,
  };
}

/** 附属窗（对话 / 角色设定等）：屏幕右侧靠边界、垂直居中 */
function rightSidePanelBounds(width, height) {
  const wa = screen.getPrimaryDisplay().workArea;
  const margin = 24;
  return clampBoundsToWorkArea(
    {
      x: wa.x + wa.width - width - margin,
      y: wa.y + Math.round((wa.height - height) / 2),
      width,
      height,
    },
    wa,
  );
}

/** 桌宠本体默认：右下角靠边界 */
function defaultPetBounds(sz) {
  const wa = screen.getPrimaryDisplay().workArea;
  const marginX = 24;
  const marginY = 48;
  return clampBoundsToWorkArea(
    {
      x: wa.x + wa.width - sz.width - marginX,
      y: wa.y + wa.height - sz.height - marginY,
      width: sz.width,
      height: sz.height,
    },
    wa,
  );
}

function resolvePetOpenBounds(cfg, sz) {
  const wa = screen.getPrimaryDisplay().workArea;
  const def = defaultPetBounds(sz);
  const hasX = cfg.x != null && Number.isFinite(Number(cfg.x));
  const hasY = cfg.y != null && Number.isFinite(Number(cfg.y));
  if (!hasX || !hasY) return def;
  return clampBoundsToWorkArea(
    {
      x: Number(cfg.x),
      y: Number(cfg.y),
      width: sz.width,
      height: sz.height,
    },
    wa,
  );
}

function sendToPet(channel, data) {
  try {
    if (petWin && !petWin.isDestroyed()) petWin.webContents.send(channel, data);
  } catch {}
}

function pushPetState(cfg) {
  const c = cfg || loadConfig();
  sendToPet("pet:state", { config: c, skin: skinPayload(c), hook: hookStarted });
}

function applyWindowChrome(cfg, opts) {
  if (!petWin || petWin.isDestroyed()) return;
  if (dragOffset) return; /* 拖拽中跳过，避免与拖拽锁尺寸打架 */
  const c = cfg || loadConfig();
  const onlyPos = opts && opts.onlyPos;
  if (!onlyPos) {
    const sz = scaledSize(c);
    const b = petWin.getBounds();
    lockPetPixelSize(sz.width, sz.height);
    /* 仅在尺寸真正变化时 setBounds，避免触发无意义 resize / Live2D 重算 */
    if (Math.abs(b.width - sz.width) > 1 || Math.abs(b.height - sz.height) > 1) {
      setPetBoundsLocked(b.x, b.y, sz.width, sz.height);
    }
    petWin.setOpacity(Math.max(0.4, c.opacity / 100));
    petWin.setAlwaysOnTop(!!c.alwaysOnTop, "screen-saver");
    petWin.setIgnoreMouseEvents(false);
    if (chatWin && !chatWin.isDestroyed()) {
      chatWin.setAlwaysOnTop(!!c.alwaysOnTop, "screen-saver");
    }
  }
  pushPetState(c);
}

function loadUiohook() {
  const tried = [];
  const tryReq = (id) => {
    tried.push(String(id));
    return require(id);
  };
  const absCandidates = [];
  if (typeof process.resourcesPath === "string" && process.resourcesPath) {
    absCandidates.push(
      join(process.resourcesPath, "uiohook-napi"),
      join(process.resourcesPath, "app.asar.unpacked", "node_modules", "uiohook-napi"),
      join(process.resourcesPath, "node_modules", "uiohook-napi"),
    );
  }
  absCandidates.push(
    join(__dirname, "..", "node_modules", "uiohook-napi"),
    join(__dirname, "..", "uiohook-napi"),
  );
  /* 打包态优先加载解包路径，避免 asar 内 .node 无法加载 */
  for (const p of absCandidates) {
    try {
      if (fs.existsSync(join(p, "package.json"))) return tryReq(p);
    } catch (_) {}
  }
  try {
    return tryReq("uiohook-napi");
  } catch (_) {}
  throw new Error("uiohook-napi not found: " + tried.join(" | "));
}

function buildKeycodeNameMap() {
  const map = Object.create(null);
  try {
    const { UiohookKey } = loadUiohook();
    for (const [name, code] of Object.entries(UiohookKey || {})) {
      if (typeof code !== "number") continue;
      /* 数字键名 "0"…"9" → Num0；字母 → KeyA；其余保持 Uiohook 名 */
      let out = name;
      if (/^[A-Z]$/.test(name)) out = "Key" + name;
      else if (/^[0-9]$/.test(name)) out = "Num" + name;
      else if (name === "Enter") out = "Return";
      else if (name === "Backquote") out = "BackQuote";
      else if (name === "Ctrl") out = "Control";
      else if (name === "CtrlRight") out = "ControlRight";
      map[code] = out;
    }
  } catch {}
  return map;
}

let keycodeNameMap = null;
function keyNameFromEvent(e) {
  if (!e || e.keycode == null) return "";
  if (!keycodeNameMap) keycodeNameMap = buildKeycodeNameMap();
  return keycodeNameMap[e.keycode] || "";
}

function mouseButtonName(button) {
  /* libuiohook: 1=left 2=right 3=middle；部分构建可能 0-based */
  const b = Number(button);
  if (b === 2 || b === 3) {
    /* Win 常见：2=right, 3=middle；也有实现对调，优先 right 给 2 */
    if (b === 2) return "Right";
    return "Middle";
  }
  if (b === 0) return "Left";
  return "Left";
}

function startDeviceHook() {
  if (hookStarted) return true;
  try {
    const mod = loadUiohook();
    uIOhook = mod.uIOhook;
    keycodeNameMap = buildKeycodeNameMap();
    const emit = (kind, value) => sendToPet("pet:device", { kind, value });
    uIOhook.on("keydown", (e) => {
      const name = keyNameFromEvent(e);
      if (name) emit("KeyboardPress", name);
    });
    uIOhook.on("keyup", (e) => {
      const name = keyNameFromEvent(e);
      if (name) emit("KeyboardRelease", name);
    });
    uIOhook.on("mousedown", (e) => {
      emit("MousePress", mouseButtonName(e && e.button));
    });
    uIOhook.on("mouseup", (e) => {
      emit("MouseRelease", mouseButtonName(e && e.button));
    });
    let lastMoveAt = 0;
    let lastX = 0;
    let lastY = 0;
    uIOhook.on("mousemove", (e) => {
      const now = Date.now();
      if (now - lastMoveAt < 66) return; /* ~15fps */
      const x = e.x;
      const y = e.y;
      if (Math.abs(x - lastX) < 2 && Math.abs(y - lastY) < 2) return;
      lastMoveAt = now;
      lastX = x;
      lastY = y;
      emit("MouseMove", { x, y });
    });
    uIOhook.start();
    hookStarted = true;
    console.log("[pet-standalone] uiohook started");
    return true;
  } catch (err) {
    console.error("[pet-standalone] uiohook:", err && err.message ? err.message : err);
    return false;
  }
}

function stopDeviceHook() {
  if (!hookStarted || !uIOhook) return;
  try {
    uIOhook.stop();
    uIOhook.removeAllListeners();
  } catch {}
  hookStarted = false;
}

function buildPetMenu() {
  const cfg = loadConfig();
  return Menu.buildFromTemplate([
    {
      label: "始终置顶",
      type: "checkbox",
      checked: !!cfg.alwaysOnTop,
      click: (item) => applyWindowChrome(saveConfig({ alwaysOnTop: !!item.checked })),
    },
    {
      label: "镜像",
      type: "checkbox",
      checked: !!cfg.mirror,
      click: (item) => {
        const next = saveConfig({ mirror: !!item.checked });
        pushPetState(next);
      },
    },
    {
      label: "缩放",
      submenu: [50, 75, 100, 125, 150].map((v) => ({
        label: v + "%",
        type: "radio",
        checked: Number(cfg.scale) === v,
        click: () => applyWindowChrome(saveConfig({ scale: v })),
      })),
    },
    { type: "separator" },
    {
      label: "角色设定…",
      click: () => openPersonaDialog(),
    },
    {
      label: "打开对话",
      click: () => toggleChatWindow(true),
    },
    { type: "separator" },
    { label: "退出桌宠", click: () => app.quit() },
  ]);
}

function popupPetMenu() {
  /* 不要挂在透明置顶窗上 popup：菜单会出现但无法点击。改用托盘菜单。 */
  try {
    if (petTray) {
      petTray.popUpContextMenu(buildPetMenu());
      return;
    }
  } catch {}
  ensureTray();
  try {
    if (petTray) petTray.popUpContextMenu(buildPetMenu());
  } catch {}
}

function ensureTray() {
  if (petTray) return;
  try {
    const iconPath = join(__dirname, "..", "build", "icon.png");
    let img = fs.existsSync(iconPath)
      ? nativeImage.createFromPath(iconPath)
      : nativeImage.createEmpty();
    if (!img.isEmpty()) img = img.resize({ width: 16, height: 16 });
    petTray = new Tray(img);
    petTray.setToolTip("BongoChat");
    petTray.setContextMenu(buildPetMenu());
    petTray.on("click", () => {
      if (!petWin || petWin.isDestroyed()) return;
      if (petWin.isVisible()) petWin.hide();
      else {
        petWin.show();
        petWin.focus();
      }
    });
  } catch (err) {
    console.error("[pet-standalone] tray:", err && err.message ? err.message : err);
  }
}

function persistPos() {
  if (!petWin || petWin.isDestroyed()) return;
  const b = petWin.getBounds();
  saveConfig({ x: b.x, y: b.y });
}

function appConfigPath() {
  return join(DATA, "config.json");
}

/* 对话服务商解析真源 = pet/pet-provider.js（纯函数，供 smoke-pet-deepseek.js 直测）。
   为什么必须同源：官方 DeepSeek 走 llm-deepseek 路由（"deepseek-official"），
   既不在 mtnode_* 路由表里，也不是普通第三方行 —— 任何一处漏掉它就表现为
   「桌宠里选不到官方供应商 / 选了也被降级成别家」。 */
function readAppConfig() {
  /* 直接读盘：中转 Key 就在配置里那张卡的 apiKey 上（由主进程写入，见文件头口径）——
     桌宠侧不再有「先换票再读配置」这一步，所以这个同步函数读到的就是最新凭据。
     占位串（这张卡还没拿到真票）由 pet-provider.js 的硬闸判为不可用，绝不下发上游。 */
  return readJson(appConfigPath(), {}) || {};
}
function listTextProviders() {
  return PetProvider.listTextProviders(readAppConfig());
}
function resolveChatProvider(cfg) {
  return PetProvider.resolveChatProvider(cfg, readAppConfig());
}
function mtnodePiProvidersFromApp() {
  return PetProvider.mtnodePiProviders(readAppConfig());
}
function dshRouteForProvider(p) {
  return PetProvider.dshRouteForProvider(p);
}

function petWorkspaceDir(sessionIndex, epoch, clearGen) {
  const i = Math.max(
    0,
    Math.min(CHAT_SLOT_COUNT - 1, Number(sessionIndex != null ? sessionIndex : chatSessionIndex) || 0),
  );
  const ep =
    epoch != null
      ? Math.max(0, Math.floor(Number(epoch) || 0))
      : Math.max(0, Math.floor(Number(loadConfig().personaEpoch) || 0));
  const cg =
    clearGen != null
      ? Math.max(0, Math.floor(Number(clearGen) || 0))
      : slotClearGen(i);
  /* 每槽位独立目录：e{人设代}/s{槽位}/c{清空代数}，互不共用会话 */
  /* v6：人设经 MTNODE_HOST_PERSONA 注入后的干净槽位（settings.yaml 不覆盖 system-prompt） */
  return mk(join(petRoot(), "workspace-chat-v6", "e" + ep, "s" + i, "c" + cg));
}

async function resetPetDshAfterPersonaChange(prevEpoch) {
  const oldEp = Math.max(0, Math.floor(Number(prevEpoch) || 0));
  const reqIds = Array.from(petDshRuns.keys());
  for (const reqId of reqIds) {
    const run = petDshRuns.get(reqId);
    if (run) run.aborted = true;
  }
  try {
    const dsh = ensurePetDsh();
    await dsh.ensureStarted();
    for (let i = 0; i < CHAT_SLOT_COUNT; i++) {
      try {
        await dsh.cancel({ workspace: petWorkspaceDir(i, oldEp) });
      } catch {}
      try {
        await dsh.cancel({ workspace: petWorkspaceDir(i) });
      } catch {}
    }
  } catch {}
  for (const reqId of reqIds) {
    if (petDshRuns.has(reqId)) finalizeAbortedRun(reqId);
  }
  sendToChat("pet:config", { config: configForRenderer() });
}

let petDshAdapter = null;
/** @type {Map<string, {acc:string, status:string, sessionIndex:number}>} */
const petDshRuns = new Map();

function findRunBySession(sessionIndex) {
  const idx = Number(sessionIndex);
  for (const [reqId, run] of petDshRuns) {
    if (run && run.sessionIndex === idx) return { reqId, run };
  }
  return null;
}

function sessionRunState(sessionIndex) {
  const hit = findRunBySession(sessionIndex);
  if (!hit) return { busy: false, status: "", streamingText: "" };
  return {
    busy: true,
    status: String(hit.run.status || ""),
    streamingText: String(hit.run.acc || ""),
  };
}

function appendAssistantToSession(sessionIndex, content) {
  const text = String(content || "");
  if (!text) return;
  const idx = Math.max(0, Math.min(CHAT_SLOT_COUNT - 1, Number(sessionIndex) || 0));
  if (idx === chatSessionIndex) {
    chatHistory.push({ role: "assistant", content: text, at: Date.now() });
    persistSessions();
    return;
  }
  const slots = readSessionSlots();
  slots[chatSessionIndex] = chatHistory.slice();
  const msgs = Array.isArray(slots[idx]) ? slots[idx].slice() : [];
  msgs.push({ role: "assistant", content: text, at: Date.now() });
  slots[idx] = msgs.slice(-40);
  writeJson(sessionsPath(), {
    slots,
    clearGen: readSessionMeta().clearGen,
    active: chatSessionIndex,
    at: Date.now(),
  });
}

function isActiveRun(reqId) {
  const run = petDshRuns.get(reqId);
  return !!(run && run.sessionIndex === chatSessionIndex);
}

function finalizeAbortedRun(reqId) {
  const run = petDshRuns.get(reqId);
  if (!run) return;
  petDshRuns.delete(reqId);
  const final = String(run.acc || "");
  if (final && !run.savedOnAbort) {
    appendAssistantToSession(run.sessionIndex, final);
    run.savedOnAbort = true;
  }
  if (run.sessionIndex === chatSessionIndex) {
    sendToChat("pet:chatStatus", { text: "" });
    sendToChat("pet:chatDone", { text: final, stopped: true });
  } else {
    sendToChat("pet:sessionsUpdated", { sessions: sessionSummaries() });
  }
}

async function handleChatStop() {
  const hit = findRunBySession(chatSessionIndex);
  if (!hit) return { ok: true, stopped: false };
  hit.run.aborted = true;
  const ws = hit.run.workspace || petWorkspaceDir(hit.run.sessionIndex);
  try {
    const dsh = ensurePetDsh();
    await dsh.ensureStarted();
    await dsh.cancel({ workspace: ws });
  } catch {}
  if (petDshRuns.has(hit.reqId)) finalizeAbortedRun(hit.reqId);
  return { ok: true, stopped: true };
}

function isWebToolName(name) {
  const n = String(name || "").toLowerCase();
  if (!n) return false;
  if (
    n === "web_search" ||
    n === "web_fetch" ||
    n === "web-search" ||
    n === "web-fetch" ||
    n.includes("web_search") ||
    n.includes("web-search") ||
    n.includes("web_fetch") ||
    n.includes("web-fetch")
  ) {
    return true;
  }
  if (/(^|[_-])(web|search)([_-]|$)/.test(n)) return true;
  if (n.includes("web") && !/(fs|file|bash|pwsh|shell|canvas|mtnode|write|read|edit|skill|job)/.test(n)) {
    return true;
  }
  return false;
}

function resolveDeepseekWebSearchKey() {
  return PetProvider.deepseekWebSearchKey(readAppConfig());
}

function isAskToolName(name) {
  const n = String(name || "").toLowerCase();
  if (!n) return false;
  return (
    n === "ask_user_question" ||
    n === "ask_user" ||
    n.includes("ask_user") ||
    n.includes("ask-user") ||
    n.includes("user_question") ||
    n.includes("user-question")
  );
}

function isForbiddenPetTool(name) {
  const n = String(name || "").toLowerCase();
  if (!n) return true;
  if (isAskToolName(n)) return true;
  if (isWebToolName(n)) return false;
  /* 其它一律拒绝：文件/终端/画布/技能/任务等 */
  return true;
}

function ensurePetDsh() {
  if (petDshAdapter) return petDshAdapter;
  const { createDshAdapter } = require("../dsh/main-dsh.js");
  petDshAdapter = createDshAdapter({
    dataDir: petRoot(),
    errLog: (m) => console.error("[pet-dsh]", m),
    log: (m) => console.log("[pet-dsh]", m),
    onEvent: (ev) => onPetDshEvent(ev),
  });
  return petDshAdapter;
}

function onPetDshEvent(ev) {
  if (!ev || !ev.reqId) return;
  const run = petDshRuns.get(ev.reqId);
  if (!run) return;
  const type = ev.type;
  const data = ev.data || {};
  const active = isActiveRun(ev.reqId);

  if (type === "approval") {
    const toolName = data.toolName || data.name || "";
    const allow = isWebToolName(toolName) && !isForbiddenPetTool(toolName);
    try {
      ensurePetDsh().interact({
        kind: "approval",
        id: data.id,
        outcome: allow ? "allowed-once" : "rejected",
      });
    } catch {}
    if (!allow) return;
    run.status = "求助中…";
    if (active) sendToChat("pet:chatStatus", { text: run.status });
    return;
  }
  if (type === "question") {
    /* BongoChat 禁止 ask_user_question：中止而非空应答 */
    try {
      ensurePetDsh().interact({
        kind: "abort",
        id: data.id,
      });
    } catch {}
    return;
  }
  if (type === "reasoning") {
    /* 不展示思维链正文，仅状态 */
    run.status = "努力思考中…";
    if (active) sendToChat("pet:chatStatus", { text: run.status });
    return;
  }
  if (type === "tool") {
    const toolName = data.toolName || data.name || "";
    if (isForbiddenPetTool(toolName)) {
      /* 被拒工具不展示「求助中」，避免误导为真的在联网 */
      return;
    }
    run.status = "求助中…";
    if (active) sendToChat("pet:chatStatus", { text: run.status });
    return;
  }
  if (type === "text" && data.text) {
    run.acc += String(data.text);
    run.status = "";
    if (active) {
      sendToChat("pet:chatStatus", { text: "" });
      sendToChat("pet:chatDelta", { text: run.acc });
    }
    return;
  }
  if (type === "error") {
    if (run.aborted) {
      finalizeAbortedRun(ev.reqId);
      return;
    }
    const msg = String((data && data.message) || "未知错误");
    if (active) sendToChat("pet:chatError", { error: msg });
    petDshRuns.delete(ev.reqId);
    sendToChat("pet:sessionsUpdated", { sessions: sessionSummaries() });
    return;
  }
  if (type === "done") {
    if (run.aborted) {
      finalizeAbortedRun(ev.reqId);
      return;
    }
    const final =
      (data && data.finalResponse && String(data.finalResponse)) || run.acc || "";
    if (final) appendAssistantToSession(run.sessionIndex, final);
    petDshRuns.delete(ev.reqId);
    if (active) {
      if (final && !run.acc) {
        sendToChat("pet:chatDelta", { reset: true, text: final });
      } else if (final) {
        sendToChat("pet:chatDelta", { text: final });
      }
      sendToChat("pet:chatStatus", { text: "" });
      sendToChat("pet:chatDone", { text: final });
    } else {
      sendToChat("pet:sessionsUpdated", { sessions: sessionSummaries() });
    }
  }
}

function openPersonaDialog() {
  openPersonaEditor();
}

function readHostTheme() {
  try {
    const cfg = readJson(join(DATA, "config.json"), {});
    if (cfg && cfg.theme) return normalizeTheme(cfg.theme);
  } catch {}
  return "industrial";
}

function applyThemeToPetWin(win, transparent, theme) {
  if (!win || win.isDestroyed()) return;
  const t = normalizeTheme(theme || readHostTheme());
  const meta = getThemeMeta(t);
  if (!transparent) {
    try {
      if (typeof win.setBackgroundColor === "function") win.setBackgroundColor(windowBgForTheme(t));
    } catch {}
  }
  try {
    const wc = win.webContents;
    if (wc && !wc.isDestroyed() && typeof wc.executeJavaScript === "function") {
      const js = `(function(){try{var r=document.documentElement;if(!r)return;r.setAttribute("data-theme",${JSON.stringify(t)});r.setAttribute("data-theme-mode",${JSON.stringify(meta.mode)});r.setAttribute("data-theme-skin",${JSON.stringify(meta.skin)});r.style.colorScheme=${JSON.stringify(meta.mode)};if(typeof CustomEvent==="function"){window.dispatchEvent(new CustomEvent("mtnode:theme-change",{detail:{theme:${JSON.stringify(t)},mode:${JSON.stringify(meta.mode)},skin:${JSON.stringify(meta.skin)}}}));}}catch(e){}})();`;
      Promise.resolve(wc.executeJavaScript(js)).catch(() => {});
    }
  } catch {}
}

function attachPetWinTheme(win, transparent) {
  if (!win || win.isDestroyed()) return;
  const sync = () => applyThemeToPetWin(win, transparent);
  try {
    win.webContents.on("dom-ready", sync);
    win.webContents.on("did-finish-load", sync);
  } catch {}
}

function openPersonaEditor() {
  syncRuntimeFromLocalPack();
  const htmlPath = join(runtimeDir(), "persona.html");
  const pos = rightSidePanelBounds(440, 420);
  const win = new BrowserWindow({
    width: pos.width,
    height: pos.height,
    x: pos.x,
    y: pos.y,
    parent: petWin || undefined,
    modal: false,
    frame: true,
    resizable: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    backgroundColor: windowBgForTheme(readHostTheme()),
    title: "角色设定",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      preload: resolvePetPreload(),
    },
  });
  win.setMenu(null);
  win.setBounds(pos);
  attachPetWinTheme(win, false);
  if (fs.existsSync(htmlPath)) win.loadFile(htmlPath);
  else {
    win.loadURL(
      "data:text/html;charset=utf-8," +
        encodeURIComponent(
          "<p style='padding:12px;font-family:sans-serif'>缺少 persona.html</p>",
        ),
    );
  }
  win.on("closed", () => {
    if (personaEditorWin === win) personaEditorWin = null;
  });
  personaEditorWin = win;
}

let personaEditorWin = null;

async function handleChatSend(text) {
  const t = String(text || "").trim();
  if (!t) return { ok: false, error: "empty" };
  if (findRunBySession(chatSessionIndex)) return { ok: false, error: "busy" };
  /* 凭据就在配置里（由主进程写入，见文件头口径）：直接读盘即可，桌宠不再自己换票。 */
  const cfg = loadConfig();
  const resolved = resolveChatProvider(cfg);
  if (!resolved || !String(resolved.provider.apiKey || "").trim()) {
    return {
      ok: false,
      error: "未配置可用的文本服务商 API Key。请在 MTNode 设置里填写后重试。",
    };
  }
  /* 硬闸：选中的是「MTNode 中转服务」卡、而卡上还是占位串（这张卡还没拿到真票）——
     直接给一句明确错误，**绝不把占位串当 Key 下发给网关**（那样只有恒 401，
     报错还完全看不出原因）。不降级到别家：用户选的就是中转，悄悄换一家只是把问题藏起来。 */
  if (
    isRelayCard(resolved.provider) &&
    (isRelayPlaceholderKey(resolved.provider.apiKey) ||
      !String(resolved.provider.apiKey || "").trim())
  ) {
    return {
      ok: false,
      error:
        "MTNode 中转服务当前不可用：请回 MTNode 主程序的「设置 · 提供商」确认中转卡上有 Key，或改用其它服务商",
    };
  }
  chatHistory.push({ role: "user", content: t, at: Date.now() });
  if (chatHistory.length > 24) chatHistory = chatHistory.slice(-24);
  persistSessions();

  /* 上文由宿主自己拼：网关每轮都新铸一条 session（gateway.mjs 的 runSession），
     引擎侧不带上文 —— 原先这里只发最新一句，于是「每一轮都丢上一轮对话」。
     与主程序智能会话同一口径（renderer/app-assist.js 的 agentUserTurnInput），
     只取最近 20 条、跳过空内容，避免 token 随会话长度线性涨。 */
  const prior = chatHistory
    .slice(0, -1)
    .slice(-20)
    .filter((m) => m && String(m.content || "").trim());
  const histText = prior
    .map((m) => (m.role === "user" ? "用户：" : "助手：") + String(m.content || "").trim())
    .join("\n\n");
  const input = histText ? histText + "\n\n用户(最新)：" + t : t;
  /* 独立对话应用：默认不带任何提示词（personaMode=none → hostPersona 空串，
     网关侧 bongochat 档仍走对话隔离，系统提示整份为空）；选了猫设定 / 自定义才拼上。 */
  const personaText = effectivePersonaPrompt(cfg).trim();
  const hostPersona = personaText
    ? "你的名字是「" + cfg.personaName + "」。\n" + personaText
    : "";

  const piProvs = mtnodePiProvidersFromApp();
  const providerRoute = dshRouteForProvider(resolved.provider);
  let apiKey = resolved.provider.apiKey;
  let baseUrl = resolved.provider.baseUrl;
  if (providerRoute !== "deepseek-official") {
    const mp = piProvs.find((x) => "mtnode_" + x.route === providerRoute);
    if (mp) {
      apiKey = mp.apiKey;
      baseUrl = mp.baseUrl;
    }
  }
  /* 联网搜索固定走 DeepSeek 官方 Key（与主程序智能会话一致） */
  const webSearchApiKey =
    resolveDeepseekWebSearchKey() ||
    (providerRoute === "deepseek-official" ? String(apiKey || "").trim() : "");

  const reqId = "pet_" + Date.now().toString(36) + "_" + crypto.randomBytes(3).toString("hex");
  const sessionIndex = chatSessionIndex;
  const workspace = petWorkspaceDir(sessionIndex);
  /* 本槽位 UI 上的第一条消息：先取消旧 runtime，保证干净会话 */
  const isFirstTurn = chatHistory.length === 1;
  petDshRuns.set(reqId, {
    acc: "",
    status: "努力思考中…",
    sessionIndex,
    workspace,
  });
  sendToChat("pet:chatStatus", { text: "努力思考中…" });
  sendToChat("pet:chatDelta", { reset: true, text: "" });

  try {
    const dsh = ensurePetDsh();
    await dsh.ensureStarted();
    if (isFirstTurn) {
      try {
        await dsh.cancel({ workspace });
      } catch {}
    }
    await dsh.run({
      reqId,
      workspace,
      input,
      model: resolved.model,
      maxTokens: 8192,
      apiKey,
      baseUrl,
      webSearchApiKey,
      hostPersona,
      preset: "bongochat",
      effort: "high",
      provider: providerRoute,
      mtnodeProviders: piProvs,
      permissionPreset: "bongochat",
    });
    return { ok: true, streaming: true, reqId };
  } catch (err) {
    const m = String((err && err.message) || err);
    petDshRuns.delete(reqId);
    sendToChat("pet:chatError", { error: m });
    return { ok: false, error: m };
  }
}

function toggleChatWindow(forceOpen) {
  if (chatWin && !chatWin.isDestroyed()) {
    if (forceOpen === true) {
      showChatWindowSafe();
      return;
    }
    if (forceOpen === false || chatWin.isVisible()) {
      chatWin.hide();
      return;
    }
    showChatWindowSafe();
    return;
  }
  createChatWindow();
}

function resolvePetPreload() {
  const candidates = [
    join(petRoot(), "preload-pet.js"),
    join(__dirname, "preload-pet.js"),
  ];
  if (typeof process.resourcesPath === "string" && process.resourcesPath) {
    candidates.unshift(join(process.resourcesPath, "pet-pack", "preload-pet.js"));
  }
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return join(__dirname, "preload-pet.js");
}

/** 把最新 preload 同步到数据目录（优先 pet-pack，避免 asar 旧副本覆盖） */
function syncPetPreload() {
  const candidates = [];
  if (typeof process.resourcesPath === "string" && process.resourcesPath) {
    candidates.push(join(process.resourcesPath, "pet-pack", "preload-pet.js"));
  }
  candidates.push(join(__dirname, "..", "pet-pack", "preload-pet.js"));
  candidates.push(join(__dirname, "preload-pet.js"));
  let src = "";
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      src = p;
      break;
    }
  }
  if (!src) return;
  try {
    fs.copyFileSync(src, join(petRoot(), "preload-pet.js"));
  } catch {}
}

function placeChatWindowRight() {
  if (!chatWin || chatWin.isDestroyed()) return;
  const b = chatWin.getBounds();
  const pos = rightSidePanelBounds(b.width || 360, b.height || 480);
  try {
    chatWin.setBounds(pos);
  } catch {}
}

function showChatWindowSafe() {
  if (!chatWin || chatWin.isDestroyed()) return;
  try {
    /* 每次显示都放到屏幕右侧靠边界，避免沿用旧位置或跟在桌宠旁 */
    placeChatWindowRight();
    chatWin.show();
    chatWin.focus();
    chatWin.moveTop();
  } catch {}
}

function resolveChatHtml() {
  const bundled = join(__dirname, "chat-ui", "chat.html");
  const bundledJs = join(__dirname, "chat-ui", "chat.js");
  const dest = runtimeDir();
  mk(dest);
  const packCandidates = [
    join(__dirname, "chat-ui"),
    join(__dirname, "..", "pet-pack"),
  ];
  if (typeof process.resourcesPath === "string" && process.resourcesPath) {
    packCandidates.push(join(process.resourcesPath, "pet-pack"));
  }
  let srcDir = "";
  for (const p of packCandidates) {
    if (fs.existsSync(join(p, "chat.html")) && fs.existsSync(join(p, "chat.js"))) {
      srcDir = p;
      break;
    }
  }
  if (srcDir) {
    try {
      fs.copyFileSync(join(srcDir, "chat.html"), join(dest, "chat.html"));
      fs.copyFileSync(join(srcDir, "chat.js"), join(dest, "chat.js"));
      const markedSrc = join(srcDir, "vendor", "marked.min.js");
      if (fs.existsSync(markedSrc)) {
        mk(join(dest, "vendor"));
        fs.copyFileSync(markedSrc, join(dest, "vendor", "marked.min.js"));
      }
    } catch {}
  }
  /* 始终从 runtime 加载，避免 asar 内旧 chat-ui 挡住 pet-pack/runtime 更新 */
  const runtimeHtml = join(dest, "chat.html");
  if (fs.existsSync(runtimeHtml) && fs.existsSync(join(dest, "chat.js"))) {
    return runtimeHtml;
  }
  if (fs.existsSync(bundled) && fs.existsSync(bundledJs)) return bundled;
  return runtimeHtml;
}

function createChatWindow() {
  if (chatWin && !chatWin.isDestroyed()) {
    showChatWindowSafe();
    return;
  }
  syncPetPreload();
  const chatW = 360;
  const chatH = 480;
  const pos = rightSidePanelBounds(chatW, chatH);
  chatWin = new BrowserWindow({
    width: pos.width,
    height: pos.height,
    x: pos.x,
    y: pos.y,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: true,
    show: false,
    webPreferences: {
      preload: resolvePetPreload(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: false,
    },
  });
  chatWin.setMenu(null);
  chatWin.setAlwaysOnTop(true, "screen-saver");
  chatWin.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(String(url || ""))) {
      try {
        shell.openExternal(String(url));
      } catch {}
    }
    return { action: "deny" };
  });
  chatWin.webContents.on("will-navigate", (ev, url) => {
    if (url && url !== chatWin.getURL()) ev.preventDefault();
  });
  attachPetWinTheme(chatWin, true);
  const chatHtml = resolveChatHtml();
  if (fs.existsSync(chatHtml)) chatWin.loadFile(chatHtml);
  else {
    chatWin.loadURL(
      "data:text/html;charset=utf-8," +
        encodeURIComponent(
          "<p style='padding:12px;font-family:sans-serif'>缺少 chat.html，请更新桌宠运行时。</p>",
        ),
    );
  }
  /* 透明窗 ready-to-show 偶发不触发，双通道确保显示 */
  chatWin.once("ready-to-show", showChatWindowSafe);
  chatWin.webContents.once("did-finish-load", () => {
    setTimeout(showChatWindowSafe, 30);
  });
  chatWin.webContents.on("context-menu", (ev) => ev.preventDefault());
  chatWin.on("closed", () => {
    chatWin = null;
  });
}

function httpJson(url, opts, bodyBuf) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === "https:" ? https : http;
    const req = lib.request(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || (u.protocol === "https:" ? 443 : 80),
        path: u.pathname + u.search,
        method: opts.method || "POST",
        headers: opts.headers || {},
        timeout: 120000,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const buf = Buffer.concat(chunks);
          resolve({ status: res.statusCode || 0, body: buf.toString("utf8") });
        });
      },
    );
    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("timeout"));
    });
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

function sendToChat(channel, data) {
  try {
    if (chatWin && !chatWin.isDestroyed()) chatWin.webContents.send(channel, data);
  } catch {}
}

/** 开发态或安装包内 pet-pack 存在时，同步关键运行时文件（对话页、拖拽修复等） */
function syncRuntimeFromLocalPack() {
  const candidates = [join(__dirname, "..", "pet-pack")];
  if (typeof process.resourcesPath === "string" && process.resourcesPath) {
    candidates.push(join(process.resourcesPath, "pet-pack"));
  }
  let src = "";
  for (const p of candidates) {
    if (fs.existsSync(join(p, "index.html"))) {
      src = p;
      break;
    }
  }
  if (!src) return;
  const dest = runtimeDir();
  mk(dest);
  const files = [
    "app.js",
    "index.html",
    "style.css",
    "chat.html",
    "chat.js",
    "persona.html",
    "manifest.json",
    "live2d.bundle.js",
  ];
  for (const name of files) {
    const s = join(src, name);
    const d = join(dest, name);
    if (!fs.existsSync(s)) continue;
    try {
      fs.copyFileSync(s, d);
    } catch {}
  }
  const markedSrc = join(src, "vendor", "marked.min.js");
  const markedDestDir = join(dest, "vendor");
  if (fs.existsSync(markedSrc)) {
    try {
      mk(markedDestDir);
      fs.copyFileSync(markedSrc, join(markedDestDir, "marked.min.js"));
    } catch {}
  }
}

function createPetWindow() {
  syncRuntimeFromLocalPack();
  syncPetPreload();
  if (!fs.existsSync(join(runtimeDir(), "index.html"))) {
    dialog.showErrorBox(
      "BongoChat",
      "未找到 BongoChat 运行时。请先在 MTNode「插件」中下载安装。",
    );
    app.quit();
    return;
  }
  ensureBundledModels();
  const cfg = loadConfig();
  const sz = scaledSize(cfg);
  const pos = resolvePetOpenBounds(cfg, sz);
  /* 持久化桌宠位置（默认右下角；用户拖过则保留） */
  writeJson(configPath(), Object.assign({}, cfg, { x: pos.x, y: pos.y }));

  petWin = new BrowserWindow({
    width: pos.width,
    height: pos.height,
    x: pos.x,
    y: pos.y,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    thickFrame: false,
    alwaysOnTop: !!cfg.alwaysOnTop,
    skipTaskbar: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: resolvePetPreload(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: false,
    },
  });
  petWin.setMenu(null);
  lockPetPixelSize(pos.width, pos.height);
  try {
    petWin.setSize(pos.width, pos.height);
  } catch {}
  if (cfg.alwaysOnTop) petWin.setAlwaysOnTop(true, "screen-saver");
  petWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  petWin.setOpacity(Math.max(0.4, cfg.opacity / 100));
  /* 强制可交互：不再启用穿透 */
  petWin.setIgnoreMouseEvents(false);

  /* 彻底禁止右键弹出任何菜单（含系统/Chromium 菜单） */
  petWin.webContents.on("context-menu", (ev) => {
    ev.preventDefault();
  });
  petWin.webContents.on("before-input-event", (ev, input) => {
    if (input.type === "keyDown" && input.key === "F10") ev.preventDefault();
  });

  petWin.loadFile(join(runtimeDir(), "index.html"));
  petWin.once("ready-to-show", () => {
    if (!petWin || petWin.isDestroyed()) return;
    petWin.show();
    petWin.focus();
    pushPetState(loadConfig());
  });
  petWin.webContents.on("did-finish-load", () => pushPetState(loadConfig()));
  /* 拖拽中不写盘：频繁 moved→fs.watch→applyWindowChrome 会放大透明窗 */
  petWin.on("moved", () => {
    if (dragOffset) return;
    persistPos();
  });
  petWin.on("closed", () => {
    petWin = null;
    if (chatWin && !chatWin.isDestroyed()) {
      try {
        chatWin.close();
      } catch {}
    }
    app.quit();
  });

  startDeviceHook();
  ensureTray();
}

function registerIpc() {
  ipcMain.handle("pet:stop", () => {
    app.quit();
    return { ok: true };
  });
  ipcMain.handle("pet:status", () => ({
    ok: true,
    running: true,
    standalone: true,
    hook: hookStarted,
  }));
  ipcMain.handle("pet:getConfig", () => ({ ok: true, config: configForRenderer() }));
  ipcMain.handle("pet:setConfig", async (_e, partial) => {
    const patch = partial || {};
    /* 渲染层不得写入内置默认人设正文 */
    if ("personaPrompt" in patch) delete patch.personaPrompt;
    const prev = loadConfig();
    const prevFp = personaFingerprint(prev);
    const next = saveConfig(patch);
    const personaChanged = personaFingerprint(next) !== prevFp;
    if (personaChanged) {
      const bumped = saveConfig({
        personaEpoch: Math.max(0, Math.floor(Number(prev.personaEpoch) || 0)) + 1,
      });
      await resetPetDshAfterPersonaChange(prev.personaEpoch);
      applyWindowChrome(bumped);
      if (petTray) petTray.setContextMenu(buildPetMenu());
      return { ok: true, config: configForRenderer(), personaChanged: true };
    }
    applyWindowChrome(next);
    if (petTray) petTray.setContextMenu(buildPetMenu());
    return { ok: true, config: configForRenderer(), personaChanged: false };
  });
  ipcMain.handle("pet:getState", () => ({
    ok: true,
    config: loadConfig(),
    skin: skinPayload(loadConfig()),
    hook: hookStarted,
    standalone: true,
  }));
  ipcMain.handle("pet:popupMenu", () => {
    popupPetMenu();
    return { ok: true };
  });
  ipcMain.handle("pet:openChat", () => {
    toggleChatWindow(true);
    return { ok: true };
  });
  ipcMain.handle("pet:toggleChat", () => {
    toggleChatWindow();
    return { ok: true };
  });
  ipcMain.handle("pet:chatSend", async (_e, text) => handleChatSend(text));
  ipcMain.handle("pet:chatStop", () => handleChatStop());
  ipcMain.handle("pet:chatClear", () => clearCurrentSession());
  ipcMain.handle("pet:chatHistory", () => {
    hydrateChatFromDisk();
    const runState = sessionRunState(chatSessionIndex);
    return {
      ok: true,
      messages: chatHistory.slice(),
      sessions: sessionSummaries(),
      index: chatSessionIndex,
      busy: runState.busy,
      status: runState.status,
      streamingText: runState.streamingText,
    };
  });
  ipcMain.handle("pet:listSessions", () => ({
    ok: true,
    sessions: sessionSummaries(),
    index: chatSessionIndex,
    ...sessionRunState(chatSessionIndex),
  }));
  ipcMain.handle("pet:switchSession", (_e, index) => switchChatSession(index));
  /* 先读配置再列服务商：中转 Key 就在配置里那张卡上（主进程写入），
     所以「登录后打开下拉，MTNode 中转服务立刻可用」这件事只取决于主程序有没有写票。 */
  ipcMain.handle("pet:listProviders", async () => {
    const cfg = loadConfig();
    const appCfg = readAppConfig();
    return {
      ok: true,
      providers: PetProvider.listTextProviders(appCfg),
      /* 存的是官方那一行的行 id（真机 "deepseek"）时归一成下拉选项值
         "deepseek-official"，否则面板会把「存的是官方」显示成别家 */
      chatProviderId: PetProvider.routeNameOf(cfg.chatProviderId, appCfg),
      chatModel: cfg.chatModel || "",
    };
  });
  ipcMain.handle("pet:closePersonaEditor", () => {
    if (personaEditorWin && !personaEditorWin.isDestroyed()) {
      try {
        personaEditorWin.close();
      } catch {}
    }
    personaEditorWin = null;
    return { ok: true };
  });
  ipcMain.handle("pet:dragStart", (_e, screenX, screenY) => {
    if (!petWin || petWin.isDestroyed()) return { ok: false };
    const b = petWin.getBounds();
    const sz = scaledSize(loadConfig());
    /* 拖拽全程使用设计尺寸，禁止读回 getBounds 宽高（Windows 会逐帧漂大） */
    dragOffset = {
      x: Number(screenX) - b.x,
      y: Number(screenY) - b.y,
      width: sz.width,
      height: sz.height,
    };
    setPetBoundsLocked(b.x, b.y, sz.width, sz.height);
    return { ok: true };
  });
  ipcMain.handle("pet:dragMove", (_e, screenX, screenY) => {
    if (!petWin || petWin.isDestroyed() || !dragOffset) return { ok: false };
    setPetBoundsLocked(
      Number(screenX) - dragOffset.x,
      Number(screenY) - dragOffset.y,
      dragOffset.width,
      dragOffset.height,
    );
    return { ok: true };
  });
  ipcMain.handle("pet:dragEnd", () => {
    if (petWin && !petWin.isDestroyed() && dragOffset) {
      const b = petWin.getBounds();
      setPetBoundsLocked(b.x, b.y, dragOffset.width, dragOffset.height);
    }
    dragOffset = null;
    persistPos();
    return { ok: true };
  });
  ipcMain.handle("pet:listSkins", () => ({ ok: true, skins: listSkins() }));
  ipcMain.handle("pet:setSkin", (_e, id) => {
    const next = saveConfig({ skinId: String(id || "bongocat-standard") });
    pushPetState(next);
    return { ok: true, config: next, skins: listSkins() };
  });
}

function watchParent() {
  const parentPid = Number(process.env.MTNODE_PARENT_PID || 0);
  if (!parentPid) return;
  parentWatch = setInterval(() => {
    try {
      process.kill(parentPid, 0);
    } catch {
      app.quit();
    }
  }, 1500);
}

/** 主程序改配置时热更新；忽略仅坐标写入，避免拖拽触发尺寸抖动 */
function watchSharedConfig() {
  let lastScale = null;
  let lastOpacity = null;
  let lastPen = null;
  let lastTop = null;
  let lastSkin = null;
  let lastMirror = null;
  let timer = null;
  try {
    const cfg0 = loadConfig();
    lastScale = cfg0.scale;
    lastOpacity = cfg0.opacity;
    lastPen = !!cfg0.penetrable;
    lastTop = !!cfg0.alwaysOnTop;
    lastSkin = cfg0.skinId;
    lastMirror = !!cfg0.mirror;
    fs.watch(configPath(), { persistent: false }, () => {
      if (dragOffset) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (dragOffset) return;
        try {
          const next = loadConfig();
          const chromeChanged =
            next.scale !== lastScale ||
            next.opacity !== lastOpacity ||
            !!next.penetrable !== lastPen ||
            !!next.alwaysOnTop !== lastTop;
          const lookChanged =
            next.skinId !== lastSkin || !!next.mirror !== lastMirror;
          lastScale = next.scale;
          lastOpacity = next.opacity;
          lastPen = !!next.penetrable;
          lastTop = !!next.alwaysOnTop;
          lastSkin = next.skinId;
          lastMirror = !!next.mirror;
          if (chromeChanged) applyWindowChrome(next);
          else if (lookChanged) pushPetState(next);
          if (petTray && (chromeChanged || lookChanged)) {
            petTray.setContextMenu(buildPetMenu());
          }
        } catch {}
      }, 80);
    });
  } catch {}
}

function watchHostThemeConfig() {
  let lastTheme = readHostTheme();
  let timer = null;
  try {
    fs.mkdirSync(DATA, { recursive: true });
    fs.watch(DATA, { persistent: false }, (_ev, filename) => {
      if (filename && String(filename) !== "config.json") return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        try {
          const next = readHostTheme();
          if (next === lastTheme) return;
          lastTheme = next;
          if (chatWin && !chatWin.isDestroyed()) applyThemeToPetWin(chatWin, true, next);
          if (personaEditorWin && !personaEditorWin.isDestroyed()) applyThemeToPetWin(personaEditorWin, false, next);
        } catch {}
      }, 90);
    });
  } catch {}
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  registerIpc();
  watchParent();
  watchSharedConfig();
  watchHostThemeConfig();
  hydrateChatFromDisk();
  createPetWindow();
  writeJson(join(petRoot(), "pet-pid.json"), {
    pid: process.pid,
    parentPid: Number(process.env.MTNODE_PARENT_PID || 0) || null,
    at: Date.now(),
    role: "standalone",
  });
});

app.on("window-all-closed", () => app.quit());
app.on("before-quit", () => {
  if (parentWatch) clearInterval(parentWatch);
  stopDeviceHook();
  if (petDshAdapter) {
    try {
      petDshAdapter.shutdown();
    } catch {}
    petDshAdapter = null;
  }
  if (petTray) {
    try {
      petTray.destroy();
    } catch {}
    petTray = null;
  }
  try {
    fs.unlinkSync(join(petRoot(), "pet-pid.json"));
  } catch {}
});
