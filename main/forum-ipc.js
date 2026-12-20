"use strict";
/* main/forum-ipc.js — 内置讨论区本地缓存、图片压缩与 IPC */
function registerForumIpc({
  ipcMain, BrowserWindow, dialog, nativeImage, fs, join, DATA, mk, readJson, writeJson,
  loadConfigText, authStore, openWindowPlugin, getMainWin, win, I18n,
}) {
const FORUM_IMG_MAX = 1080;
const FORUM_IMG_BYTES = 3 * 1024 * 1024;

function forumDir() {
  return mk(join(DATA(), "forum"));
}
function forumLocalPath() {
  return join(forumDir(), "messages.json");
}
function forumCachePath(id) {
  const sid = String(id || "").replace(/[^\w.-]/g, "_");
  return join(mk(join(forumDir(), "img")), sid + ".jpg");
}
function compressForumJpeg(raw) {
  if (!raw || !raw.length) return { ok: false, error: I18n.t("无法读取该文件路径") };
  if (raw.length > 20 * 1024 * 1024) return { ok: false, error: I18n.t("图片过大") };
  let img;
  try {
    img = nativeImage.createFromBuffer(raw);
  } catch {
    return { ok: false, error: I18n.t("无法读取该文件路径") };
  }
  if (!img || img.isEmpty()) return { ok: false, error: I18n.t("无法读取该文件路径") };
  const sz = img.getSize();
  const maxSide = Math.max(sz.width || 0, sz.height || 0);
  if (maxSide > FORUM_IMG_MAX) {
    const scale = FORUM_IMG_MAX / maxSide;
    img = img.resize({
      width: Math.max(1, Math.round((sz.width || 1) * scale)),
      height: Math.max(1, Math.round((sz.height || 1) * scale)),
    });
  }
  let jpg = img.toJPEG(82);
  if (jpg.length > FORUM_IMG_BYTES) jpg = img.toJPEG(70);
  if (jpg.length > FORUM_IMG_BYTES) jpg = img.toJPEG(55);
  if (jpg.length > FORUM_IMG_BYTES) return { ok: false, error: I18n.t("图片过大") };
  const out = nativeImage.createFromBuffer(jpg);
  const osz = out && !out.isEmpty() ? out.getSize() : sz;
  return {
    ok: true,
    base64: jpg.toString("base64"),
    mime: "image/jpeg",
    bytes: jpg.length,
    width: osz.width,
    height: osz.height,
  };
}
ipcMain.handle("forum:open", () => openWindowPlugin("forum"));
ipcMain.handle("forum:close", (e) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (w && !w.isDestroyed()) {
    try { w.close(); } catch {}
  }
  return { ok: true };
});
ipcMain.handle("forum:mainFocus", () => {
  /* 插件窗（内置讨论区）请求把主窗口亮出来：讨论区已不再自带登录入口（全 MTNode 唯一 */
  try {
    const mw = mainWin;
    if (!mw || mw.isDestroyed()) return { ok: false, error: "no_main_window" };
    if (mw.isMinimized()) mw.restore();
    if (!mw.isVisible()) mw.show();
    mw.focus();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
ipcMain.handle("forum:getAuth", () => {
  /* 登录态统一来自 auth-store（与顶栏 / 商店同源）；config.storeAuth 已废弃。 */
  /* 只为拿一个 locale 字段，没必要再整份读 + parse 几十 MB：走 config 缓存 */
  const c = loadConfigText(join(DATA(), "config.json"));
  const cfg = (c && c.obj) || {};
  const st = authStore.state();
  return {
    ok: true,
    signedIn: !!st.loggedIn,
    user: st.user || null,
    locale: cfg.locale === "en" ? "en" : "zh",
  };
});
ipcMain.handle("forum:setAuth", () => {
  /* 兼容旧调用：会话不再写 config.json（避免两份 token 打架），登录态走 auth:* 通道。 */
  return { ok: true, deprecated: true };
});
/* 论坛本地缓存结构：{ topics:[仅元数据], details:{[topicId]:{...}}, ui:{status,sort,q,lastReadAt} }。
   旧版三房间（rooms{general,bug,improve}）文件视为过期缓存，读到即忽略并覆盖为新结构。 */
const FORUM_TOPICS_MAX = 500;
const FORUM_DETAILS_MAX = 200;
const FORUM_TEXT_MAX = 20000;
const FORUM_IMG_CACHE_MAX = 200;
const FORUM_META_TEXT_MAX = 300;
const FORUM_BODY_KEYS = ["text", "body", "content", "html", "messages", "posts", "replies"];

function forumLocalDefault() {
  return { topics: [], details: {}, ui: { status: "", sort: "", q: "", lastReadAt: 0 } };
}
function forumTopicMeta(t) {
  if (!t || typeof t !== "object") return null;
  const id = String(t.id || t.topicId || "");
  if (!id) return null;
  const meta = { id };
  for (const k of Object.keys(t)) {
    if (k === "id" || FORUM_BODY_KEYS.includes(k)) continue;
    const v = t[k];
    if (v === undefined || typeof v === "function") continue;
    meta[k] = typeof v === "string" ? v.slice(0, FORUM_META_TEXT_MAX) : v;
  }
  return meta;
}
function forumDetailObj(d) {
  if (!d || typeof d !== "object" || Array.isArray(d)) return null;
  try {
    const out = JSON.parse(JSON.stringify(d, (k, v) =>
      typeof v === "string" && v.length > FORUM_TEXT_MAX ? v.slice(0, FORUM_TEXT_MAX) : v));
    return out && typeof out === "object" && !Array.isArray(out) ? out : null;
  } catch {
    return null;
  }
}
function forumNormalizeLocal(data) {
  const out = forumLocalDefault();
  const src = data && typeof data === "object" ? data : {};
  const topics = Array.isArray(src.topics) ? src.topics : [];
  out.topics = topics.map(forumTopicMeta).filter(Boolean).slice(0, FORUM_TOPICS_MAX);
  const details = src.details && typeof src.details === "object" ? src.details : {};
  for (const key of Object.keys(details)) {
    const d = forumDetailObj(details[key]);
    if (d) out.details[String(key)] = d;
  }
  const ui = src.ui && typeof src.ui === "object" ? src.ui : {};
  out.ui = {
    status: String(ui.status || "").slice(0, 32),
    sort: String(ui.sort || "").slice(0, 32),
    q: String(ui.q || "").slice(0, 200),
    lastReadAt: Number(ui.lastReadAt || 0) || 0,
  };
  return out;
}
function forumPruneImageCache() {
  /* 图片缓存按 imageId 存 forum/img/*.jpg；只保留最近 FORUM_IMG_CACHE_MAX 张（按 mtime） */
  try {
    const dir = join(forumDir(), "img");
    if (!fs.existsSync(dir)) return;
    const files = [];
    for (const name of fs.readdirSync(dir)) {
      if (!/\.jpg$/i.test(name)) continue;
      const fp = join(dir, name);
      let mtime = 0;
      try { mtime = fs.statSync(fp).mtimeMs || 0; } catch {}
      files.push({ fp, mtime });
    }
    if (files.length <= FORUM_IMG_CACHE_MAX) return;
    files.sort((a, b) => b.mtime - a.mtime);
    for (const f of files.slice(FORUM_IMG_CACHE_MAX)) {
      try { fs.unlinkSync(f.fp); } catch {}
    }
  } catch {}
}
ipcMain.handle("forum:localLoad", () => {
  try {
    const p = forumLocalPath();
    const data = readJson(p, null);
    /* 旧结构（带 rooms）或损坏文件：忽略内容并覆盖为新结构 */
    const isCurrent = data && typeof data === "object" && Array.isArray(data.topics) && !data.rooms;
    if (!isCurrent) {
      const empty = forumLocalDefault();
      try { writeJson(p, empty); } catch {}
      return { ok: true, data: empty };
    }
    return { ok: true, data: forumNormalizeLocal(data) };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
ipcMain.handle("forum:localSave", (e, data) => {
  try {
    const clean = forumNormalizeLocal(data);
    const ids = Object.keys(clean.details);
    if (ids.length > FORUM_DETAILS_MAX) {
      const keep = new Set(ids.slice(-FORUM_DETAILS_MAX));
      for (const k of ids) if (!keep.has(k)) delete clean.details[k];
    }
    writeJson(forumLocalPath(), clean);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
ipcMain.handle("forum:cacheImage", (e, opts) => {
  try {
    const id = String((opts && opts.id) || "");
    const b64 = String((opts && opts.base64) || "");
    if (!id || !b64) return { ok: false };
    fs.writeFileSync(forumCachePath(id), Buffer.from(b64, "base64"));
    forumPruneImageCache();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
ipcMain.handle("forum:readCachedImage", async (e, id) => {
  try {
    const fp = forumCachePath(id);
    const buf = await fs.promises.readFile(fp);
    return { ok: true, dataUrl: "data:image/jpeg;base64," + buf.toString("base64") };
  } catch {
    return { ok: false };
  }
});
ipcMain.handle("forum:compressImage", (e, opts) => {
  try {
    const raw = Buffer.from(String((opts && opts.base64) || ""), "base64");
    return compressForumJpeg(raw);
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
ipcMain.handle("forum:pickImage", async (e) => {
  try {
    const parent = BrowserWindow.fromWebContents(e.sender) || win();
    const r = await dialog.showOpenDialog(parent, {
      title: I18n.t("选择图像"),
      properties: ["openFile"],
      filters: [{ name: I18n.t("图像"), extensions: ["png", "jpg", "jpeg", "webp", "gif"] }],
    });
    if (r.canceled || !r.filePaths[0]) return { ok: false, error: "cancelled" };
    const raw = fs.readFileSync(r.filePaths[0]);
    return compressForumJpeg(raw);
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
}
module.exports = { registerForumIpc };
