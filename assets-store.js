"use strict";

/* ── 主进程侧「素材库」存储 ───────────────────────────────────────────
 * 素材库是独立于画布的本机内容仓库：画布删了，库里的东西还在；库里改了，所有
 * 引用它的画布下次读取即生效。库落在用户指定的根目录（项目目录）下，根路径写进
 * <数据目录>/config.json 的 assetRoot 字段（默认 <数据目录>/asset-lib —— 不能用
 * <数据目录>/assets，那个目录已被「每画布的图像/媒体资产」按 wfId 占用）。
 *
 * 目录语义（一条规则判定「素材」还是「分类」）：
 *   <root>/<分类路径>/<素材夹>/.mtnode-asset.json   ← 有这个标记文件 ＝ 素材
 *   没有标记文件的子目录                             ＝ 分类（可继续嵌套）
 *   素材夹内 items/ 放实体文件（自包含：入库一律复制，不记原始绝对路径）
 *
 * 标记文件内容（schema 1）：
 *   {
 *     schema: 1, id: "as…",
 *     displayName: "显示名", desc: "描述",
 *     items: [ { id:"it…", title:"端子标题", type:"text"|"image"|"audio"|"video",
 *                file:"items/it….png",        // 相对素材夹、恒用 "/" 分隔
 *                bytes, createdAt, updatedAt,
 *                createdBy:"app:<id>"|"mcp"|"agent" } ],   // 缺省 = 用户自己建的
 *     createdAt, updatedAt,
 *     createdBy: "app:<id>"|"mcp"|"agent", createdByName: "谁建的（界面显示用）"
 *   }
 *
 * 归属（2026-11 新增「应用 ↔ 素材库」）：
 *   应用窗口（appHost.assets）与 MCP（mtnode_assets 的写动作）都能新建素材 / 条目，
 *   建出来的东西在 marker 里记 createdBy。**应用只能改 / 删自己建的素材与条目**
 *   （别人的一律只读，回 forbidden）；MCP 不受归属限制（用户共识）。缺字段 = 用户所有。
 * 条目文件恒为 items/<itemId><扩展名>：标题可改、文件名不动，改名不碰磁盘。
 *
 * 安全垫（都不实删）：
 *   覆盖写盘  → 旧文件先进 <素材夹>/.versions/，同一 itemId 只留最近 5 份（撤销要能回滚）
 *              旧文件是 0 字节（这一项本来还没内容）时不留版本，回写 prevEmpty 由渲染层
 *              把撤销解释成「清回空」
 *   删除任何东西 → 优先交给系统回收站（shell.trashItem，Windows 下可在资源管理器「还原」）；
 *              shell 不可用或抛错时回退到 <root>/.trash/<时间戳>__<名字>/，两种方式都不实删
 *   任何 rel 入参 → 逐段净化 + 前缀校验，绝不允许逃出根目录
 *
 * 内容是否「变了」由 assets:itemSame 在主进程按字节判定（画布里的图与库里的图路径
 * 永远不同，只有内容比得上才叫同一个）—— 素材节点端子的同步提示靠它，不靠猜路径。
 *
 * 渲染层没有 fs：扫描 / 建夹 / 改名 / 删除 / 素材与条目 CRUD / 导入 全部经这里的
 * IPC（preload 白名单桥 api.assets*，方法名与 tools* 同风格）。原子写沿用
 * config-providers 的 readJson / writeJson（tmp + rename）。
 * 媒体条目的字节读取不另开管道：摘要里带 absPath，渲染层用现成 asset:readDataUrl。
 * ─────────────────────────────────────────────────────────────────── */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { ipcMain, shell, protocol, nativeImage } = require("electron");
const { readJson, writeJson } = require("./config-providers.js");

const SCHEMA = 1;
const MARKER = ".mtnode-asset.json";
/* 界面顺序清单（库根下、与各素材夹的 MARKER 同级）：只记「用户拖出来的先后」，
   绝不改任何文件夹名 —— 分类与素材的身份仍是磁盘路径 / 标记文件里的 id。
   结构：{ schema:1, updatedAt, cats:{ "<父 rel>": ["<子分类名>",…] },
          assets:{ "<分类 rel>": ["<素材 id>",…] } }
   清单里没有的（新目录 / 外部新建）由渲染层追加到同级末尾，对不上的静默忽略。 */
const ORDER_FILE = ".mtnode-library-order.json";
const ITEMS_DIR = "items";
const VERSIONS_DIR = ".versions";
const TRASH_DIR = ".trash";
const VERSION_KEEP = 5;
const ASSET_ID_RE = /^[A-Za-z0-9_-]{4,80}$/;
const ITEM_ID_RE = /^[A-Za-z0-9_-]{4,80}$/;
/* 遍历与导入时永不下探的名字（隐藏目录一律跳过） */
const SKIP_DIRS = new Set([TRASH_DIR, VERSIONS_DIR, ".git", "node_modules", "Thumbs.db"]);
const ITEM_TYPES = { text: 1, image: 1, audio: 1, video: 1 };
/* createdBy 的合法形状（app:<应用id> / mcp / agent）：只收 ASCII 安全字符，
   非法值一律丢掉（宁可按「用户所有」处理，也不让脏标记混进库）。 */
const CREATOR_RE = /^[A-Za-z0-9_:.-]{1,120}$/;

function normCreator(v) {
  const s = String(v == null ? "" : v).trim();
  return CREATOR_RE.test(s) ? s : "";
}

const EXT_TYPE = (() => {
  const m = {};
  const put = (type, exts) => {
    for (const e of exts) m[e] = type;
  };
  put("image", ["png", "jpg", "jpeg", "webp", "gif", "bmp", "svg", "avif", "tiff", "ico"]);
  put("audio", ["mp3", "wav", "ogg", "oga", "flac", "aac", "m4a", "opus", "mid", "midi", "amr"]);
  put("video", ["mp4", "mov", "webm", "avi", "mkv", "m4v", "flv", "wmv", "mpeg", "mpg"]);
  put("text", [
    "txt", "md", "markdown", "json", "jsonc", "yaml", "yml", "csv", "tsv", "xml", "html",
    "htm", "css", "js", "mjs", "cjs", "ts", "tsx", "jsx", "py", "lua", "sh", "bat", "ps1",
    "ini", "log", "srt", "ass", "lrc",
  ]);
  return m;
})();
/* 文本条目在库内的落盘扩展名（与 EXT_TYPE 口径一致：文本一律 .txt） */
const EXT_OF_TYPE = { text: ".txt", image: ".png", audio: ".wav", video: ".mp4" };
/* 上传进来的文本先整读成 utf8 再落成 .txt：库内文本条目恒为 .txt（扩展名不跟着源文件漂，
   与 itemAdd / itemUpdateText 同一口径）。上限是必须的 —— 撤销回滚要把整份内容在内存里
   搬来搬去，让用户把一个几百 MB 的日志当「文本」塞进库会把主进程拖死。 */
const TEXT_IMPORT_MAX = 16 * 1024 * 1024;

function statTextSrc(abs) {
  let st = null;
  try {
    st = fs.statSync(abs);
  } catch {
    st = null;
  }
  if (!st || !st.isFile()) throw new Error(t("源文件不存在"));
  if (st.size > TEXT_IMPORT_MAX)
    throw new Error(t("文本文件过大（素材库的文本条目上限 16MB）"));
  return st;
}
/** 上传进来的本机文本：先验存在与体积（statTextSrc），再整读 utf8 —— 文本条目恒落 .txt */
function readTextSrc(abs) {
  statTextSrc(abs);
  return String(fs.readFileSync(abs, "utf8") || "");
}

let getDataDir = () => "";
let t = (s) => String(s == null ? "" : s);

function badArg(msg) {
  return { ok: false, error: msg };
}
function fail(err) {
  return { ok: false, error: String((err && err.message) || err) };
}
function genId(prefix) {
  return (
    String(prefix || "as") +
    Date.now().toString(36) +
    Math.random().toString(36).slice(2, 8)
  );
}

/* ---------------- 根目录 ---------------- */

const configPath = () => path.join(String(getDataDir() || ""), "config.json");

function defaultRoot() {
  const d = String(getDataDir() || "").trim();
  if (!d) throw new Error(t("素材库存储未初始化（缺少数据目录）"));
  return path.join(d, "asset-lib");
}

/* 只读不建：getRoot / 判空态时不该有副作用 */
function rootPath() {
  const cfg = readJson(configPath(), {}) || {};
  const r = typeof cfg.assetRoot === "string" ? cfg.assetRoot.trim() : "";
  return { root: r || defaultRoot(), configured: !!r };
}

function ensureRoot() {
  const { root } = rootPath();
  fs.mkdirSync(root, { recursive: true });
  return root;
}

/* ---------------- 路径安全 ---------------- */

/* 单段名字净化：去分隔符与文件系统非法字符、去首尾点/空格、限长 */
function safeName(s, fb) {
  let v = String(s == null ? "" : s)
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  v = v.replace(/^[.\s]+/, "").replace(/[.\s]+$/, "");
  if (v.length > 80) v = v.slice(0, 80).trim();
  if (!v || v === ".." || v === ".") v = String(fb || "untitled");
  return v;
}

/* rel（"/" 分隔的相对路径）→ 根目录内绝对路径；越界一律抛错 */
function relToAbs(root, rel) {
  const parts = String(rel == null ? "" : rel)
    .split(/[\\/]/)
    .filter((p) => p !== "" && p !== ".");
  let cur = path.resolve(root);
  for (const p of parts) {
    if (p === "..") throw new Error(t("非法路径"));
    cur = path.join(cur, safeName(p, "_"));
  }
  const abs = path.resolve(cur);
  const pre = path.resolve(root) + path.sep;
  if (abs !== path.resolve(root) && !abs.startsWith(pre))
    throw new Error(t("非法路径（越出素材库根目录）"));
  return abs;
}

function toRel(absPath, root) {
  return path
    .relative(path.resolve(root), path.resolve(absPath))
    .split(path.sep)
    .join("/");
}

/* 目录内不重名：base → base、base 2、base 3 …（保留原扩展名） */
function uniqueName(dir, base, ext) {
  const e = String(ext || "");
  let name = safeName(base, "untitled") + e;
  let i = 2;
  while (fs.existsSync(path.join(dir, name))) {
    name = safeName(base, "untitled") + " " + i + e;
    i++;
  }
  return name;
}

function typeOfExt(p) {
  const e = path.extname(String(p || "")).slice(1).toLowerCase();
  return EXT_TYPE[e] || "";
}
function extOf(p, type) {
  const e = path.extname(String(p || "")).slice(1).toLowerCase();
  if (e && EXT_TYPE[e] === type) return "." + e;
  return EXT_OF_TYPE[type] || ".bin";
}

/* 同名文件在 items/ 内的去重（导入整个文件夹时很常见） */
function uniqueItemFile(itemsDir, itemId, ext, taken) {
  let name = itemId + ext;
  let i = 2;
  while (
    fs.existsSync(path.join(itemsDir, name)) ||
    (taken && taken.has(name.toLowerCase()))
  ) {
    name = itemId + "_" + i + ext;
    i++;
  }
  if (taken) taken.add(name.toLowerCase());
  return name;
}

/* ---------------- 回收站 / 版本 ---------------- */

/* 搬进回收站（绝不实删）：优先 await shell.trashItem(abs) 走系统回收站，用户可在资源管理器
 * 「还原」；shell 不可用、抛错、或**兑现了却什么都没搬走**时，回退到库内
 * <root>/.trash/<时间戳>__<名字>（rename，失败再退回复制 + 删除）。
 * 两条路都试过之后东西还留在原地（目录里有文件被别的程序占着）才抛错，由调用方回失败 ——
 * 宁可报「删除失败」，也绝不给一个「已删除」的假成功（删文件夹带内容时踩过这一脚：
 * 系统回收站对这些目录可能只是回一个 fulfilled，实际一个字节都没动）。 */
async function moveToTrash(root, abs, label) {
  const src = path.resolve(abs);
  if (!fs.existsSync(src)) return "";
  if (shell && typeof shell.trashItem === "function") {
    try {
      await shell.trashItem(src);
      if (!fs.existsSync(src)) return "";
    } catch {
      /* 没装 / 被平台拒绝：继续往下走库内 .trash 回退 */
    }
  }
  const td = path.join(root, TRASH_DIR);
  fs.mkdirSync(td, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dest = path.join(td, uniqueName(td, stamp + "__" + safeName(label, "item"), ""));
  try {
    fs.renameSync(src, dest);
  } catch {
    /* 极端情况（占用 / 跨卷）：退回复制 + 删除，保证语义仍是「进回收站」 */
    copyPath(src, dest);
    rmrf(src);
  }
  if (fs.existsSync(src))
    throw new Error(t("删除失败：里面还有文件正被别的程序占用，请关掉它再重试"));
  return dest;
}

function copyPath(src, dest) {
  const st = fs.statSync(src);
  if (st.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const ent of fs.readdirSync(src, { withFileTypes: true }))
      copyPath(path.join(src, ent.name), path.join(dest, ent.name));
  } else fs.copyFileSync(src, dest);
}

function rmrf(p) {
  try {
    fs.rmSync(p, { recursive: true, force: true });
  } catch {
    try {
      fs.rmSync(p, { recursive: true });
    } catch {}
  }
}

/* 覆盖前留版本：<素材夹>/.versions/<itemId>__<时间戳><ext>，同一 itemId 只留最近 VERSION_KEEP 份 */
function stashVersion(assetDir, itemId, absFile) {
  if (!absFile || !fs.existsSync(absFile)) return "";
  const vd = path.join(assetDir, VERSIONS_DIR);
  fs.mkdirSync(vd, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dest = path.join(vd, safeName(itemId, "it") + "__" + stamp + path.extname(absFile));
  try {
    fs.renameSync(absFile, dest);
  } catch {
    try {
      fs.copyFileSync(absFile, dest);
    } catch {
      return "";
    }
  }
  try {
    const pre = safeName(itemId, "it") + "__";
    const olds = fs
      .readdirSync(vd)
      .filter((f) => f.startsWith(pre))
      .map((f) => ({ f, t: fs.statSync(path.join(vd, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const o of olds.slice(VERSION_KEEP)) {
      try {
        fs.unlinkSync(path.join(vd, o.f));
      } catch {}
    }
  } catch {}
  return dest;
}

function listVersions(assetDir, itemId) {
  const vd = path.join(assetDir, VERSIONS_DIR);
  let names = [];
  try {
    names = fs.readdirSync(vd);
  } catch {
    return [];
  }
  const id = String(itemId == null ? "" : itemId).trim();
  const pre = id ? safeName(id, "") + "__" : "";
  return names
    .filter((f) => (!pre || f.startsWith(pre)) && !f.startsWith("."))
    .map((f) => {
      let m = 0;
      try {
        m = fs.statSync(path.join(vd, f)).mtimeMs;
      } catch {}
      return { name: f, path: path.join(vd, f), mtimeMs: m };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
}

/* ---------------- 素材读写 ---------------- */

function markerPath(assetDir) {
  return path.join(assetDir, MARKER);
}
function readMarker(abs) {
  const j = readJson(markerPath(abs), null);
  if (!j || typeof j !== "object" || !Array.isArray(j.items)) return null;
  return j;
}
function writeMarker(assetDir, meta) {
  meta.schema = SCHEMA;
  meta.updatedAt = Date.now();
  writeJson(markerPath(assetDir), meta);
  return meta;
}

function normItems(list) {
  const out = [];
  const seen = new Set();
  for (const e of Array.isArray(list) ? list : []) {
    if (!e || typeof e !== "object") continue;
    const id = String(e.id || "");
    if (!ITEM_ID_RE.test(id) || seen.has(id)) continue;
    seen.add(id);
    const type = ITEM_TYPES[e.type] ? String(e.type) : "text";
    out.push({
      id: id,
      title: String(e.title == null ? "" : e.title).trim() || t("内容 ") + (out.length + 1),
      type: type,
      file: String(e.file || "").split("\\").join("/"),
      bytes: Number(e.bytes) || 0,
      createdAt: Number(e.createdAt) || 0,
      updatedAt: Number(e.updatedAt) || 0,
      createdBy: normCreator(e.createdBy),
    });
  }
  return out;
}

/* 按 id 在库内定位素材夹（scan 的副产品；找不到返回 null） */
function findAssetDir(root, id) {
  if (!ASSET_ID_RE.test(String(id || ""))) return null;
  if (!fs.existsSync(root)) return null;
  let hit = null;
  walkDirs(root, "", (dir, rel) => {
    if (hit) return false;
    const m = readMarker(dir);
    if (m && String(m.id) === String(id)) {
      hit = { dir: dir, rel: rel, meta: m };
      return false;
    }
    return true;
  });
  return hit;
}

/* 逐层遍历库内目录（含任意深度的分类）：cb 返回 false 即整体停止。
   隐藏目录、.trash/.versions、items/ 一律不下探 —— 素材夹因此自然成为叶子。 */
function walkDirs(root, relPrefix, cb) {
  const abs = relPrefix ? relToAbs(root, relPrefix) : root;
  let ents = [];
  try {
    ents = fs.readdirSync(abs, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of ents) {
    if (!ent.isDirectory()) continue;
    const name = ent.name;
    if (name.startsWith(".") || SKIP_DIRS.has(name) || name === ITEMS_DIR) continue;
    const rel = (relPrefix ? relPrefix + "/" : "") + name;
    if (cb(path.join(abs, name), rel) === false) return;
    walkDirs(root, rel, cb);
  }
}

function itemSummary(root, assetDir, it) {
  const abs = it.file ? path.join(assetDir, it.file.split("/").join(path.sep)) : "";
  let exists = false;
  let bytes = Number(it.bytes) || 0;
  if (abs) {
    try {
      const st = fs.statSync(abs);
      exists = !!st.isFile();
      if (exists) bytes = st.size || 0;
    } catch {}
  }
  return {
    id: it.id,
    title: it.title,
    type: it.type,
    file: it.file,
    absPath: abs || "",
    bytes: bytes,
    missing: !exists,
    createdAt: it.createdAt || 0,
    updatedAt: it.updatedAt || 0,
    createdBy: normCreator(it.createdBy),
  };
}

function assetSummary(root, dir, rel, meta) {
  const items = normItems(meta.items).map((it) => itemSummary(root, dir, it));
  return {
    id: String(meta.id || ""),
    rel: rel,
    folder: path.basename(dir),
    catRel: rel.indexOf("/") < 0 ? "" : rel.slice(0, rel.lastIndexOf("/")),
    displayName: String(meta.displayName || ""),
    desc: String(meta.desc || ""),
    itemCount: items.length,
    items: items,
    createdAt: Number(meta.createdAt) || 0,
    updatedAt: Number(meta.updatedAt) || 0,
    /* 来源（界面按它打「来自应用 / MCP」标记）：缺省 = 用户自己建的 */
    createdBy: normCreator(meta.createdBy),
    createdByName: String(meta.createdByName || ""),
  };
}

/* 一次遍历：分类树（嵌套）+ 素材摘要（平铺，带 catRel）。根目录不存在时返回空树。 */
function scanLibrary(root) {
  const categories = [];
  const assets = [];
  const build = (relPrefix) => {
    const abs = relPrefix ? relToAbs(root, relPrefix) : root;
    let ents = [];
    try {
      ents = fs.readdirSync(abs, { withFileTypes: true });
    } catch {
      return [];
    }
    const children = [];
    for (const ent of ents) {
      if (!ent.isDirectory()) continue;
      const name = ent.name;
      if (name.startsWith(".") || SKIP_DIRS.has(name) || name === ITEMS_DIR) continue;
      const dir = path.join(abs, name);
      const rel = (relPrefix ? relPrefix + "/" : "") + name;
      const meta = readMarker(dir);
      if (meta) {
        /* 素材：它自己的子目录不是分类，不再下探 */
        const a = assetSummary(root, dir, rel, meta);
        assets.push(a);
        children.push({ kind: "asset", id: a.id, rel: rel, name: a.displayName || name, asset: a, children: [] });
        continue;
      }
      categories.push({ rel: rel, name: name, assetCount: 0 });
      const node = { kind: "cat", rel: rel, name: name, children: build(rel) };
      children.push(node);
    }
    return children;
  };
  const tree = fs.existsSync(root) ? build("") : [];
  for (const c of categories) {
    c.assetCount = assets.filter(
      (a) => a.catRel === c.rel || a.catRel.startsWith(c.rel + "/"),
    ).length;
  }
  assets.sort(
    (a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0),
  );
  return { tree: tree, categories: categories, assets: assets };
}

/* ---------------- 界面顺序清单（拖动重排的落盘口） ---------------- */

function orderPath(root) {
  return path.join(root, ORDER_FILE);
}

/* 净化：只收「字符串 → 字符串数组」，去重、限长、限条数；别的结构一律丢掉。
   清单是界面偏好，损坏也不该把素材库卡住 —— 读不到 / 解析失败一律当空清单。 */
function normLibraryOrder(raw) {
  const out = { cats: {}, assets: {} };
  const src = raw && typeof raw === "object" ? raw : {};
  const put = (dst, obj) => {
    if (!obj || typeof obj !== "object") return;
    for (const k of Object.keys(obj)) {
      if (typeof k !== "string" || k.length > 1024) continue;
      const arr = Array.isArray(obj[k]) ? obj[k] : null;
      if (!arr) continue;
      const seen = new Set();
      const list = [];
      for (const v of arr) {
        if (typeof v !== "string" || !v || v.length > 255) continue;
        if (seen.has(v)) continue;
        seen.add(v);
        list.push(v);
        if (list.length >= 2000) break;
      }
      dst[k] = list;
    }
  };
  put(out.cats, src.cats);
  put(out.assets, src.assets);
  return out;
}

function readLibraryOrder(root) {
  try {
    return normLibraryOrder(readJson(orderPath(root), null));
  } catch {
    return { cats: {}, assets: {} };
  }
}

function writeLibraryOrder(root, order) {
  const o = normLibraryOrder(order);
  writeJson(orderPath(root), { schema: SCHEMA, updatedAt: Date.now(), cats: o.cats, assets: o.assets });
  return o;
}

/* 新建素材夹 + 标记文件（folder 名与 displayName 同源，重名自动加后缀）
   owner = { createdBy, createdByName }（可省；省 = 用户自己建的） */
function createAssetDir(root, catRel, displayName, desc, owner) {
  const parent = relToAbs(root, catRel || "");
  fs.mkdirSync(parent, { recursive: true });
  const name = safeName(displayName, "asset");
  const dir = path.join(parent, uniqueName(parent, name, ""));
  fs.mkdirSync(path.join(dir, ITEMS_DIR), { recursive: true });
  const now = Date.now();
  const meta = {
    schema: SCHEMA,
    id: genId("as"),
    displayName: name,
    desc: String(desc || ""),
    items: [],
    createdAt: now,
    updatedAt: now,
  };
  const by = normCreator(owner && owner.createdBy);
  if (by) {
    meta.createdBy = by;
    meta.createdByName = String((owner && owner.createdByName) || "");
  }
  writeMarker(dir, meta);
  return { dir: dir, rel: toRel(dir, root), meta: meta };
}

/* MCP 自用回环 / 其它「程序产出」的归档口：把本机文件收进素材库。
   与界面上「拖入 / 添加内容」走同一套内核（createAssetDir + addItemEntry），
   不另写复制与标记逻辑：新建一个素材夹，把 paths 逐个作为内容条目塞进去。
   arg = { paths:[绝对路径], name?, category?, desc? }
   → { ok, asset:{id,rel,displayName,itemCount}, added:[...], skipped:[...] } */
function importPathsIntoLibrary(arg) {
  const a = arg && typeof arg === "object" ? arg : {};
  const list = (Array.isArray(a.paths) ? a.paths : [a.path || a.path])
    .map((p) => String(p || "").trim())
    .filter(Boolean);
  if (!list.length) return { ok: false, error: t("没有要归档的文件") };
  const root = ensureRoot();
  const catRel = safeName(a.category || "MCP 产物", "MCP");
  const first = list[0];
  const name = String(a.name || "").trim() || path.basename(first, path.extname(first));
  const owner = { createdBy: a.createdBy || "mcp", createdByName: a.createdByName || "MCP" };
  const made = createAssetDir(root, catRel, name, String(a.desc || ""), owner);
  const found = { dir: made.dir, rel: made.rel, meta: made.meta };
  const added = [];
  const skipped = [];
  for (const p of list) {
    const abs = path.resolve(p);
    const type = typeOfExt(abs);
    if (!type || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      skipped.push(p);
      continue;
    }
    try {
      added.push(addItemEntry(root, found, { type: type, srcPath: abs }));
    } catch (err) {
      skipped.push(p + "（" + ((err && err.message) || err) + "）");
    }
  }
  return {
    ok: true,
    asset: assetSummary(root, found.dir, found.rel, found.meta),
    added: added,
    skipped: skipped,
  };
}

/* 往素材里塞一个内容条目：text 走 content，媒体走 srcPath 或 base64（一律复制入库） */
function addItemEntry(root, found, arg) {
  const meta = found.meta;
  const itemsDir = path.join(found.dir, ITEMS_DIR);
  fs.mkdirSync(itemsDir, { recursive: true });
  const items = normItems(meta.items);
  const id = genId("it");
  let type = String(arg && arg.type || "");
  if (!ITEM_TYPES[type]) type = "";
  const srcPath = String((arg && arg.srcPath) || "").trim();
  if (!type) type = srcPath ? typeOfExt(srcPath) || "text" : "text";
  const title =
    String((arg && arg.title || "")).trim() ||
    (srcPath ? path.basename(srcPath, path.extname(srcPath)) : t("内容"));
  const taken = new Set(items.map((i) => String(i.file).toLowerCase()));
  let file = "";
  let bytes = 0;
  if (type === "text") {
    const abs = path.join(itemsDir, uniqueItemFile(itemsDir, id, ".txt", taken));
    const text =
      arg && typeof arg.content === "string"
        ? arg.content
        : srcPath
          ? readTextSrc(srcPath)
          : "";
    fs.writeFileSync(abs, text, "utf8");
    file = ITEMS_DIR + "/" + path.basename(abs);
    bytes = Buffer.byteLength(text, "utf8");
  } else {
    const ext = srcPath ? extOf(srcPath, type) : EXT_OF_TYPE[type];
    const abs = path.join(itemsDir, uniqueItemFile(itemsDir, id, ext, taken));
    if (srcPath) {
      if (!fs.existsSync(srcPath) || !fs.statSync(srcPath).isFile())
        throw new Error(t("源文件不存在"));
      fs.copyFileSync(srcPath, abs);
    } else if (arg && arg.base64) {
      fs.writeFileSync(abs, Buffer.from(String(arg.base64), "base64"));
    } else {
      fs.writeFileSync(abs, "");
    }
    file = ITEMS_DIR + "/" + path.basename(abs);
    bytes = fs.statSync(abs).size || 0;
  }
  const now = Date.now();
  const item = {
    id: id,
    title: title,
    type: type,
    file: file,
    bytes: bytes,
    createdAt: now,
    updatedAt: now,
  };
  const by = normCreator(arg && arg.createdBy);
  if (by) item.createdBy = by;
  items.push(item);
  meta.items = items;
  writeMarker(found.dir, meta);
  return item;
}

/* ---------------- 覆盖写内核（IPC 与程序化写入口共用） ----------------
   旧文件先进 .versions/（撤销要能真回滚库文件）。
   preCheck 在「动库里任何东西之前」跑一遍：文本上传用它挡超大 / 不存在的源文件 ——
   先搬走旧正文再抛错，会留下一个文件缺失的条目，用户看到的是素材凭空坏了。 */
function replaceItemFileCore(arg, writeFn, preCheck) {
  const root = ensureRoot();
  const found = findAssetDir(root, String((arg && arg.id) || ""));
  if (!found) return { ok: false, error: t("素材不存在") };
  const items = normItems(found.meta.items);
  const itemId = String((arg && arg.itemId) || "");
  const it = items.find((i) => i.id === itemId);
  if (!it) return { ok: false, error: t("内容条目不存在") };
  if (preCheck) preCheck(it);
  const itemsDir = path.join(found.dir, ITEMS_DIR);
  fs.mkdirSync(itemsDir, { recursive: true });
  /* 条目没有落过盘（历史脏数据）时不能把 items/ 本身当旧文件搬进 .versions/ */
  const oldName = String(it.file || "").split("/").pop();
  const prevAbs = oldName ? path.join(itemsDir, oldName) : "";
  const hadFile = !!prevAbs && fs.existsSync(prevAbs) && fs.statSync(prevAbs).isFile();
  /* 0 字节 ＝ 这一项还没有内容（新建的空文本条目尤其常见）。
     往空条目里写第一份内容不算「覆盖」：不留版本（撤销＝清回空，见 prevEmpty），
     否则每填一条素材都会往 .versions/ 塞一个空文件，把真正有价值的历史挤掉。 */
  let hadContent = false;
  try {
    hadContent = hadFile && (fs.statSync(prevAbs).size || 0) > 0;
  } catch {
    hadContent = false;
  }
  /* 自指保护：源文件就是这一条此刻那份 —— 什么都不做。
     不拦的话：旧文件先被搬进 .versions/，再复制时「源文件不存在」，
     条目反而凭空空掉（用户在文件选择框里挑了素材库自己那份）。 */
  const srcAbs =
    arg && typeof arg.srcPath === "string" && arg.srcPath.trim()
      ? path.resolve(String(arg.srcPath).trim())
      : "";
  if (srcAbs && hadFile && srcAbs === path.resolve(prevAbs)) {
    return {
      ok: true,
      noop: true, // 渲染层据此不记撤销账（什么都没变）
      item: it,
      prevVersion: "",
      prevEmpty: false,
      asset: assetSummary(root, found.dir, found.rel, found.meta),
    };
  }
  const prevVersion = hadContent ? stashVersion(found.dir, itemId, prevAbs) : "";
  /* 位置参数仍传旧路径：文本走就地改写，扩展名与文件名不因此漂移 */
  const nextAbs = writeFn(itemsDir, it, hadFile ? prevAbs : "", prevAbs || "");
  if (!nextAbs || !fs.existsSync(nextAbs)) throw new Error(t("写入失败"));
  it.file = ITEMS_DIR + "/" + path.basename(nextAbs);
  it.bytes = fs.statSync(nextAbs).size || 0;
  it.updatedAt = Date.now();
  if (typeof (arg && arg.title) === "string" && String(arg.title).trim())
    it.title = String(arg.title).trim();
  found.meta.items = items;
  writeMarker(found.dir, found.meta);
  return {
    ok: true,
    item: it,
    /* prevVersion ＝ 覆盖前那份文件的绝对路径（已被搬进 .versions/）；
       prevEmpty ＝ 覆盖前这一项本来就是空的。渲染层把两者记进撤销快照，
       undo 时：有路径 → 从 .versions/ 复制回来；只有 prevEmpty → 清回空。 */
    prevVersion: prevVersion,
    prevEmpty: !hadContent,
    asset: assetSummary(root, found.dir, found.rel, found.meta),
  };
}

/* ---------------- 程序化写入口（应用窗口 ↔ 素材库）----------------
 * 应用窗口的 appHost.assets（主进程 app-host-bridge.js）直接调这里，不绕渲染层 IPC：
 * 归属校验是硬口径，放在库里判，不交给调用方自觉。
 *
 *   actor = { kind:"app"|"mcp"|"agent", id?, name? }
 *   createdBy = "app:<应用id>" / "mcp" / "agent"（"" = 用户自己建的）
 *
 * 归属规则（用户共识）：
 *   · 应用（kind="app"）：只能改 / 删**自己建的**素材与条目，别人的一律只读 → forbidden；
 *   · MCP / 本机 Agent：不受归属限制（删除照旧进回收站、改文本照旧留版本）；
 *   · 界面自己（不传 actor / kind 不是上面三个）：不校验，行为与以前完全一致。
 * 返回一律是结构化回执（ok 字段），绝不 reject —— 桥与工具都直接把它回给调用方。 */
function actorOwner(actor) {
  const a = actor && typeof actor === "object" ? actor : {};
  const kind = String(a.kind || "");
  if (kind === "app") return "app:" + String(a.id || "").trim();
  if (kind === "mcp") return "mcp";
  if (kind === "agent") return "agent";
  return "";
}
function actorDisplayName(actor) {
  const a = actor && typeof actor === "object" ? actor : {};
  const given = String(a.name || "").trim();
  if (given) return given;
  const kind = String(a.kind || "");
  if (kind === "mcp") return "MCP 客户端";
  if (kind === "agent") return "本机 Agent";
  return "";
}
function isAppActor(actor) {
  return String((actor && actor.kind) || "") === "app";
}
/** 归属判定：应用只能动自己建的；别的调用方一律放行（界面 = 用户本人） */
function actorAllowed(actor, createdBy) {
  if (!isAppActor(actor)) return true;
  const own = actorOwner(actor);
  return !!own && normCreator(createdBy) === own;
}
function forbiddenReply() {
  return {
    ok: false,
    code: "forbidden",
    error: t("只能改 / 删这个应用自己创建的内容：别人的素材与条目只读"),
  };
}

/** 应用 / MCP 的素材库调用（唯一入口） */
async function assetActorCall(actor, method, args) {
  const a = args && typeof args === "object" ? args : {};
  const who = { createdBy: actorOwner(actor), createdByName: actorDisplayName(actor) };
  const rootOf = () => {
    const { root, configured } = rootPath();
    if (!configured) {
      if (a.allowDefaultRoot) {
        const ens = ensureRoot();
        return { root: ens, configured: true };
      }
      throw new Error(t("尚未指定素材库根目录"));
    }
    return { root: root, configured: configured };
  };
  try {
    if (method === "root") {
      const { root, configured } = rootPath();
      return { ok: true, path: root, configured: configured, exists: fs.existsSync(root) };
    }
    if (method === "scan") {
      const { root } = rootOf();
      return { ok: true, root: root, scan: scanLibrary(root), order: readLibraryOrder(root) };
    }
    if (method === "mkdir") {
      /* 建分类目录（可嵌套、幂等）：应用按项目名建目录 + 五个子分类，其中「场景图 / 道具图」
         这一轮是空的占位目录 —— 没有这一条，应用就无法让一个空分类存在（create 只会建素材夹）。
         只建目录、不建素材；名字逐段净化，越界（..）由 relToAbs 抛错挡掉。 */
      const { root } = rootOf();
      const raw = String(a.catRel || a.rel || "")
        .split(/[\\/]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (!raw.length) return badArg(t("目录名不能为空"));
      /* 「.」「..」这段一律拒掉，而不是交给净化改名：净化会把「..」变成别的名字，
         结果是在库里悄悄建出一个谁也没要的怪目录（既不报错也不算越界，最难查）。 */
      if (raw.some((s) => s === "." || s === "..")) return badArg(t("目录名不能是 . 或 .."));
      const rel = raw
        .map((s) => safeName(s, ""))
        .filter(Boolean)
        .join("/");
      if (!rel) return badArg(t("目录名不能为空"));
      const abs = relToAbs(root, rel);
      const existed = fs.existsSync(abs);
      if (existed && !fs.statSync(abs).isDirectory()) return { ok: false, error: t("同名文件已存在") };
      fs.mkdirSync(abs, { recursive: true });
      return { ok: true, rel: toRel(abs, root), created: !existed };
    }
    if (method === "create") {
      const { root } = rootOf();
      const name = String(a.displayName || a.name || "").trim();
      if (!name) return badArg(t("素材名称不能为空"));
      const made = createAssetDir(root, String(a.catRel || a.category || ""), name, String(a.desc || ""), who);
      return { ok: true, asset: assetSummary(root, made.dir, made.rel, made.meta) };
    }
    if (method === "addItem") {
      const { root } = rootOf();
      const found = findAssetDir(root, String(a.id || ""));
      if (!found) return { ok: false, error: t("素材不存在") };
      if (!actorAllowed(actor, found.meta.createdBy)) return forbiddenReply();
      const item = addItemEntry(root, found, Object.assign({}, a, { createdBy: who.createdBy }));
      return { ok: true, item: item, asset: assetSummary(root, found.dir, found.rel, found.meta) };
    }
    if (method === "importFile") {
      /* 新建素材并把本机文件收进去（任选分类，不存在自动建） */
      const { root } = rootOf();
      const paths = (Array.isArray(a.paths) ? a.paths : [a.path || a.srcPath || ""])
        .map((p) => String(p || "").trim())
        .filter(Boolean);
      if (!paths.length) return badArg(t("没有要收进素材库的文件"));
      const name =
        String(a.name || a.displayName || "").trim() ||
        path.basename(paths[0], path.extname(paths[0]));
      const made = createAssetDir(root, String(a.category || a.catRel || ""), name, String(a.desc || ""), who);
      const added = [];
      const skipped = [];
      for (const p of paths) {
        const abs = path.resolve(p);
        const type = typeOfExt(abs);
        if (!type || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
          skipped.push(p);
          continue;
        }
        try {
          added.push(addItemEntry(root, made, { type: type, srcPath: abs, createdBy: who.createdBy }));
        } catch (err) {
          skipped.push(p + "（" + ((err && err.message) || err) + "）");
        }
      }
      return {
        ok: true,
        asset: assetSummary(root, made.dir, made.rel, made.meta),
        added: added,
        skipped: skipped,
      };
    }
    if (method === "importFiles") {
      /* 往既有素材追加内容条目（应用只能往自己建的素材里加） */
      const { root } = rootOf();
      const found = findAssetDir(root, String(a.id || ""));
      if (!found) return { ok: false, error: t("素材不存在") };
      if (!actorAllowed(actor, found.meta.createdBy)) return forbiddenReply();
      const paths = (Array.isArray(a.paths) ? a.paths : [a.path || a.srcPath || ""])
        .map((p) => String(p || "").trim())
        .filter(Boolean);
      const added = [];
      const skipped = [];
      for (const p of paths) {
        const abs = path.resolve(p);
        const type = typeOfExt(abs);
        if (!type || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
          skipped.push(p);
          continue;
        }
        try {
          added.push(addItemEntry(root, found, { type: type, srcPath: abs, createdBy: who.createdBy }));
        } catch (err) {
          skipped.push(p + "（" + ((err && err.message) || err) + "）");
        }
      }
      return {
        ok: true,
        items: added,
        skipped: skipped,
        asset: assetSummary(root, found.dir, found.rel, found.meta),
      };
    }
    if (method === "readItem") {
      const { root } = rootOf();
      const found = findAssetDir(root, String(a.id || ""));
      if (!found) return { ok: false, error: t("素材不存在") };
      const items = normItems(found.meta.items);
      const itemId = String(a.itemId || "");
      const idx = Number(a.index);
      const it = itemId
        ? items.find((i) => i.id === itemId)
        : Number.isFinite(idx)
          ? items[Math.max(0, Math.floor(idx))]
          : items[0];
      if (!it) return { ok: false, error: t("内容条目不存在") };
      const abs = it.file ? path.join(found.dir, it.file.split("/").join(path.sep)) : "";
      const exists = !!abs && fs.existsSync(abs);
      return {
        ok: true,
        item: itemSummary(root, found.dir, it),
        asset: { id: String(found.meta.id || ""), rel: found.rel, displayName: String(found.meta.displayName || "") },
        file: {
          path: exists ? abs : "",
          bytes: exists ? fs.statSync(abs).size || 0 : 0,
          exists: exists,
        },
        text: it.type === "text" && exists ? String(fs.readFileSync(abs, "utf8")) : "",
      };
    }
    if (method === "updateText") {
      const { root } = rootOf();
      const found = findAssetDir(root, String(a.id || ""));
      if (!found) return { ok: false, error: t("素材不存在") };
      const it = normItems(found.meta.items).find((i) => i.id === String(a.itemId || ""));
      if (!it) return { ok: false, error: t("内容条目不存在") };
      if (it.type !== "text") return badArg(t("这一条不是文本条目（媒体条目用 importFile 换内容）"));
      if (!actorAllowed(actor, it.createdBy)) return forbiddenReply();
      const text = typeof a.content === "string" ? a.content : "";
      const out = replaceItemFileCore(Object.assign({}, a, { title: a.title }), (itemsDir, cur) => {
        const oldName = String(cur.file || "").split("/").pop();
        const abs = oldName
          ? path.join(itemsDir, oldName)
          : path.join(itemsDir, uniqueItemFile(itemsDir, cur.id, ".txt", null));
        fs.writeFileSync(abs, text, "utf8");
        return abs;
      });
      return out;
    }
    if (method === "updateMeta") {
      const { root } = rootOf();
      const found = findAssetDir(root, String(a.id || ""));
      if (!found) return { ok: false, error: t("素材不存在") };
      if (!actorAllowed(actor, found.meta.createdBy)) return forbiddenReply();
      const meta = found.meta;
      if (typeof a.displayName === "string") {
        const dn = safeName(a.displayName, "");
        if (dn) meta.displayName = dn;
      }
      if (typeof a.desc === "string") meta.desc = a.desc;
      /* 挪分类：只动文件夹位置（id 不变，绑定该素材的节点不受影响） */
      let dir = found.dir;
      let rel = found.rel;
      if (typeof a.catRel === "string") {
        const parent = relToAbs(root, a.catRel);
        fs.mkdirSync(parent, { recursive: true });
        const dest = path.join(parent, path.basename(found.dir));
        if (path.resolve(dest) !== path.resolve(found.dir)) {
          const final = fs.existsSync(dest) ? path.join(parent, uniqueName(parent, path.basename(found.dir), "")) : dest;
          fs.renameSync(found.dir, final);
          dir = final;
          rel = toRel(final, root);
        }
      }
      writeMarker(dir, meta);
      return { ok: true, asset: assetSummary(root, dir, rel, meta) };
    }
    if (method === "removeItem") {
      const { root } = rootOf();
      const found = findAssetDir(root, String(a.id || ""));
      if (!found) return { ok: false, error: t("素材不存在") };
      const items = normItems(found.meta.items);
      const i = items.findIndex((x) => x.id === String(a.itemId || ""));
      if (i < 0) return { ok: false, error: t("内容条目不存在") };
      if (!actorAllowed(actor, items[i].createdBy)) return forbiddenReply();
      const it = items[i];
      const abs = it.file ? path.join(found.dir, it.file.split("/").join(path.sep)) : "";
      let trash = "";
      if (abs && fs.existsSync(abs)) trash = await moveToTrash(root, abs, path.basename(abs));
      items.splice(i, 1);
      found.meta.items = items;
      writeMarker(found.dir, found.meta);
      return { ok: true, removed: it, trash: trash, asset: assetSummary(root, found.dir, found.rel, found.meta) };
    }
    if (method === "deleteAsset") {
      const { root } = rootOf();
      const found = findAssetDir(root, String(a.id || ""));
      if (!found) return { ok: false, error: t("素材不存在") };
      if (!actorAllowed(actor, found.meta.createdBy)) return forbiddenReply();
      const dest = await moveToTrash(root, found.dir, found.meta.displayName || path.basename(found.dir));
      return { ok: true, trash: dest, rel: found.rel };
    }
    return { ok: false, code: "bad_method", error: t("不认识的素材库操作：") + String(method || "") };
  } catch (err) {
    return fail(err);
  }
}

/* ---------------- 备份（向指定位置同步一份副本） ----------------
   备份＝把库的目录树**增量**同步到用户选的目标文件夹：内容一样的不再复制一遍
   （先比字节数 + mtime；大小相同再比内容，超大文件只比大小 —— 与 assets:itemSame
   同一套容忍度），只复制新增 / 改动过的文件，并顺手对齐 mtime，下次开箱即跳过。
   目标里多出来的东西一概不删（备份不是镜像，删错了就没得还原）；.trash / .versions
   这两类回收与历史目录不进备份。目标记在 config.json 的 assetBackupRoot，
   下次默认从那儿开始选。 */
const BACKUP_SKIP_DIRS = new Set([TRASH_DIR, VERSIONS_DIR]);
const BACKUP_MTIME_TOL = 1500;
/* 大小相同才值得整读比对；超过这个数只比大小（与 assets:itemSame 同一容忍度） */
const BACKUP_FULL_READ = 64 * 1024 * 1024;

function savedBackupRoot() {
  const cfg = readJson(configPath(), {}) || {};
  return typeof cfg.assetBackupRoot === "string" ? cfg.assetBackupRoot.trim() : "";
}

/** 一份文件的增量同步：同内容跳过（并把 mtime 对齐），否则整份复制 */
async function syncBackupFile(srcAbs, dstAbs, srcSt, stat) {
  let dstSt = null;
  try {
    dstSt = await fs.promises.stat(dstAbs);
  } catch {
    dstSt = null;
  }
  if (dstSt && dstSt.isFile() && dstSt.size === srcSt.size) {
    if (Math.abs(dstSt.mtimeMs - srcSt.mtimeMs) <= BACKUP_MTIME_TOL) {
      stat.skipped++;
      return;
    }
    if (srcSt.size <= BACKUP_FULL_READ) {
      const [a, b] = await Promise.all([
        fs.promises.readFile(srcAbs),
        fs.promises.readFile(dstAbs),
      ]);
      if (Buffer.compare(a, b) === 0) {
        try {
          await fs.promises.utimes(dstAbs, new Date(), srcSt.mtime);
        } catch {}
        stat.skipped++;
        return;
      }
    }
  }
  await fs.promises.mkdir(path.dirname(dstAbs), { recursive: true });
  await fs.promises.copyFile(srcAbs, dstAbs);
  try {
    await fs.promises.utimes(dstAbs, new Date(), srcSt.mtime);
  } catch {}
  stat.copied++;
  stat.bytes += srcSt.size || 0;
}

async function syncBackupDir(srcDir, dstDir, stat) {
  await fs.promises.mkdir(dstDir, { recursive: true });
  const ents = await fs.promises.readdir(srcDir, { withFileTypes: true });
  for (const ent of ents) {
    const srcAbs = path.join(srcDir, ent.name);
    const dstAbs = path.join(dstDir, ent.name);
    if (ent.isDirectory()) {
      if (BACKUP_SKIP_DIRS.has(ent.name)) continue;
      await syncBackupDir(srcAbs, dstAbs, stat);
    } else if (ent.isFile()) {
      try {
        const st = await fs.promises.stat(srcAbs);
        if (st.isFile()) await syncBackupFile(srcAbs, dstAbs, st, stat);
      } catch (err) {
        /* 单个文件读不到 / 被占用：记下来接着走，不让整次备份白跑 */
        stat.failed.push(ent.name + "（" + ((err && err.message) || err) + "）");
      }
    }
  }
}

/* ---------------- IPC ---------------- */

function registerAssetsIpc(opts) {
  opts = opts || {};
  if (typeof opts.getDataDir === "function") getDataDir = opts.getDataDir;
  if (typeof opts.t === "function") t = opts.t;

  /* 根目录：首次使用需用户指定；未指定时 configured=false（渲染层据此走引导框） */
  ipcMain.handle("assets:getRoot", () => {
    try {
      const { root, configured } = rootPath();
      return {
        ok: true,
        path: root,
        defaultPath: defaultRoot(),
        configured: configured,
        exists: fs.existsSync(root),
      };
    } catch (err) {
      return fail(err);
    }
  });

  /* 改根目录 → 内容重新扫描（失联节点需手动重绑，二次确认在渲染层） */
  ipcMain.handle("assets:setRoot", (e, arg) => {
    try {
      const p = typeof arg === "string" ? arg : String((arg && arg.path) || "").trim();
      if (!p) return badArg(t("请选择素材库根目录"));
      if (!path.isAbsolute(p)) return badArg(t("素材库根目录必须是绝对路径"));
      const abs = path.resolve(p);
      if (fs.existsSync(abs) && !fs.statSync(abs).isDirectory())
        return badArg(t("该路径不是文件夹"));
      fs.mkdirSync(abs, { recursive: true });
      const cfg = readJson(configPath(), {}) || {};
      const prev = typeof cfg.assetRoot === "string" ? cfg.assetRoot : "";
      writeJson(configPath(), Object.assign({}, cfg, { assetRoot: abs }));
      const changed = !!prev && path.resolve(prev) !== abs;
      const s = scanLibrary(abs);
      return {
        ok: true,
        path: abs,
        previous: prev || "",
        changed: changed,
        scan: s,
        order: readLibraryOrder(abs),
      };
    } catch (err) {
      return fail(err);
    }
  });

  ipcMain.handle("assets:scan", () => {
    try {
      const { root, configured } = rootPath();
      if (!configured) return { ok: false, needRoot: true, error: t("尚未指定素材库根目录") };
      return {
        ok: true,
        root: root,
        configured: true,
        scan: scanLibrary(root),
        order: readLibraryOrder(root),
      };
    } catch (err) {
      return fail(err);
    }
  });

  /* 界面顺序清单：渲染层算好整份结构后整份写回（拖动重排 / 撤销都走这一条） */
  ipcMain.handle("assets:setOrder", (e, arg) => {
    try {
      const root = ensureRoot();
      const order = writeLibraryOrder(root, arg);
      return { ok: true, order: order };
    } catch (err) {
      return fail(err);
    }
  });

  /* 新建分类文件夹（可嵌套） */
  ipcMain.handle("assets:mkdir", (e, arg) => {
    try {
      const root = ensureRoot();
      const parent = relToAbs(root, (arg && arg.parentRel) || "");
      const name = safeName(arg && arg.name, "");
      if (!name || name === "untitled") return badArg(t("文件夹名称不能为空"));
      fs.mkdirSync(parent, { recursive: true });
      const dir = path.join(parent, uniqueName(parent, name, ""));
      fs.mkdirSync(dir, { recursive: true });
      return { ok: true, rel: toRel(dir, root), name: path.basename(dir) };
    } catch (err) {
      return fail(err);
    }
  });

  /* 重命名分类 / 素材夹；带 toCatRel 时即「移动到分类」（同一次 rename，端子不受影响） */
  ipcMain.handle("assets:rename", (e, arg) => {
    try {
      const root = ensureRoot();
      const rel = String((arg && arg.rel) || "");
      const abs = relToAbs(root, rel);
      if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory())
        return { ok: false, error: t("目录不存在") };
      const base = safeName(arg && arg.name, "");
      if (!base) return badArg(t("名称不能为空"));
      /* toCatRel 是「移动到哪个分类」，空串 ＝ 移到根目录，必须与「没传这个参数」（只改名）
         区分开：用 || 兜底会把移到根目录当成没移，界面点「移动到根目录」静默不生效。 */
      const toCat = arg && typeof arg.toCatRel === "string" ? arg.toCatRel : null;
      const parentAbs = relToAbs(
        root,
        toCat !== null ? toCat : rel.indexOf("/") < 0 ? "" : rel.slice(0, rel.lastIndexOf("/")),
      );
      fs.mkdirSync(parentAbs, { recursive: true });
      /* strict ＝ 挪回去必须原位（撤销回滚用）：目标已存在就报错，绝不自动加后缀。
         拖动重排的常规移动不带 strict —— 同名自动加后缀是既有口径。 */
      const strict = !!(arg && arg.strict);
      /* 目标就是它自己（同级重排 / 撤销回到同一位置）不算「已存在」，否则会把原地回滚误判成撞车 */
      const same = path.resolve(path.join(parentAbs, base)) === path.resolve(abs);
      if (strict && !same && fs.existsSync(path.join(parentAbs, base))) {
        return { ok: false, code: "exists", error: t("目标已存在") };
      }
      const dest = path.join(parentAbs, strict ? base : uniqueName(parentAbs, base, ""));
      if (path.resolve(dest) === path.resolve(abs)) return { ok: true, rel: rel, name: base };
      fs.renameSync(abs, dest);
      const newRel = toRel(dest, root);
      /* 素材夹改名不改元数据里的 id；分类改名后按 id 定位仍然成立（scan 以 id 为准） */
      return { ok: true, rel: newRel, name: path.basename(dest), oldRel: rel };
    } catch (err) {
      return fail(err);
    }
  });

  /* 删除分类 / 素材：优先进系统回收站，不可用时回退 <root>/.trash，绝不实删
     （返回的 trash 字段只在回退到库内 .trash 时是路径，系统回收站时为空串） */
  ipcMain.handle("assets:remove", async (e, arg) => {
    try {
      const root = rootPath().root;
      const rel = String((arg && arg.rel) || "");
      if (!rel) return badArg(t("缺少路径"));
      const abs = relToAbs(root, rel);
      if (!fs.existsSync(abs)) return { ok: false, error: t("目录不存在") };
      const dest = await moveToTrash(root, abs, path.basename(abs));
      return { ok: true, trash: dest };
    } catch (err) {
      return fail(err);
    }
  });

  /* 素材：新建 / 改元数据 / 删除 */
  ipcMain.handle("assets:create", (e, arg) => {
    try {
      const root = ensureRoot();
      const a = createAssetDir(
        root,
        (arg && arg.catRel) || "",
        (arg && arg.displayName) || (arg && arg.name) || "",
        (arg && arg.desc) || "",
        { createdBy: arg && arg.createdBy, createdByName: arg && arg.createdByName },
      );
      return { ok: true, asset: assetSummary(root, a.dir, a.rel, a.meta) };
    } catch (err) {
      return fail(err);
    }
  });

  /* 改显示名 / 描述；带 items:[{id,title}] 时同步标题与**顺序**（端子名即条目标题、
     端子序号即条目序号 —— 素材设置里改的名与拖好的序都要落盘，否则下次扫描全被冲掉）。
     只在 items 里出现的条目排前面，没点到的按原相对顺序跟在后面：传子集也绝不丢条目。 */
  ipcMain.handle("assets:saveMeta", (e, arg) => {
    try {
      const root = rootPath().root;
      const id = String((arg && arg.id) || "");
      const found = findAssetDir(root, id);
      if (!found) return { ok: false, error: t("素材不存在") };
      const meta = found.meta;
      if (typeof arg.displayName === "string") {
        const dn = safeName(arg.displayName, "");
        if (dn) meta.displayName = dn;
      }
      if (typeof arg.desc === "string") meta.desc = arg.desc;
      if (Array.isArray(arg.items)) {
        const items = normItems(meta.items);
        const byId = new Map(items.map((it) => [it.id, it]));
        const order = [];
        const seen = new Set();
        for (const e2 of arg.items) {
          if (!e2 || !ITEM_ID_RE.test(String(e2.id || ""))) continue;
          const id = String(e2.id);
          if (!byId.has(id) || seen.has(id)) continue; // 未知 id / 重复 id：不参与排序
          seen.add(id);
          order.push(id);
          const title = String(e2.title == null ? "" : e2.title).trim();
          if (title) byId.get(id).title = title;
        }
        const next = order.map((id) => byId.get(id));
        const placed = new Set(order);
        for (const it of items) if (!placed.has(it.id)) next.push(it);
        meta.items = next;
      }
      writeMarker(found.dir, meta);
      return { ok: true, asset: assetSummary(root, found.dir, found.rel, meta) };
    } catch (err) {
      return fail(err);
    }
  });

  ipcMain.handle("assets:delete", async (e, arg) => {
    try {
      const root = rootPath().root;
      const id = String((typeof arg === "string" ? arg : (arg && arg.id)) || "");
      const found = findAssetDir(root, id);
      if (!found) return { ok: false, error: t("素材不存在") };
      const dest = await moveToTrash(root, found.dir, found.meta.displayName || path.basename(found.dir));
      return { ok: true, trash: dest, rel: found.rel };
    } catch (err) {
      return fail(err);
    }
  });

  /* 内容条目：新增 / 读 / 覆盖（文本、字节）/ 删除 */
  ipcMain.handle("assets:itemAdd", (e, arg) => {
    try {
      const root = ensureRoot();
      const found = findAssetDir(root, String((arg && arg.id) || ""));
      if (!found) return { ok: false, error: t("素材不存在") };
      const item = addItemEntry(root, found, arg || {});
      return { ok: true, item: item, asset: assetSummary(root, found.dir, found.rel, found.meta) };
    } catch (err) {
      return fail(err);
    }
  });

  /* 读条目：文本回 text，媒体回 absPath（渲染层用现成 asset:readDataUrl 取缩略图）；
     带 version=<.versions 内文件名> 时读历史版本（撤销回滚用） */
  ipcMain.handle("assets:itemRead", (e, arg) => {
    try {
      const root = rootPath().root;
      const found = findAssetDir(root, String((arg && arg.id) || ""));
      if (!found) return { ok: false, error: t("素材不存在") };
      const itemId = String((arg && arg.itemId) || "");
      const version = String((arg && arg.version) || "");
      if (version) {
        const hit = listVersions(found.dir, itemId).find((v) => v.name === version);
        if (!hit) return { ok: false, error: t("历史版本不存在") };
        const isText = EXT_TYPE[path.extname(hit.name).slice(1).toLowerCase()] === "text";
        return {
          ok: true,
          version: hit.name,
          kind: isText ? "text" : "file",
          text: isText ? String(fs.readFileSync(hit.path, "utf8")) : "",
          absPath: hit.path,
        };
      }
      const it = normItems(found.meta.items).find((i) => i.id === itemId);
      if (!it) return { ok: false, error: t("内容条目不存在") };
      const abs = it.file ? path.join(found.dir, it.file.split("/").join(path.sep)) : "";
      if (!abs || !fs.existsSync(abs)) return { ok: false, error: t("内容文件缺失") };
      return {
        ok: true,
        kind: it.type === "text" ? "text" : "file",
        type: it.type,
        title: it.title,
        text: it.type === "text" ? String(fs.readFileSync(abs, "utf8")) : "",
        absPath: abs,
        bytes: fs.statSync(abs).size || 0,
        versions: listVersions(found.dir, itemId).map((v) => v.name),
      };
    } catch (err) {
      return fail(err);
    }
  });

  /* 覆盖写：旧文件先进 .versions/（撤销要能真回滚库文件）。
     preCheck 在「动库里任何东西之前」跑一遍：文本上传用它挡超大 / 不存在的源文件 ——
     先搬走旧正文再抛错，会留下一个文件缺失的条目，用户看到的是素材凭空坏了。
     实现在模块级（replaceItemFileCore）：应用窗口的写入口与 IPC 共用同一份。 */
  function replaceItemFile(arg, writeFn, preCheck) {
    return replaceItemFileCore(arg, writeFn, preCheck);
  }

  ipcMain.handle("assets:itemUpdateText", (e, arg) => {
    try {
      return replaceItemFile(arg, (itemsDir, it, prevAbs, wantAbs) => {
        const text = arg && typeof arg.content === "string" ? arg.content : "";
        const abs = prevAbs || path.join(itemsDir, uniqueItemFile(itemsDir, it.id, ".txt", null));
        fs.writeFileSync(abs, text, "utf8");
        return abs;
      });
    } catch (err) {
      return fail(err);
    }
  });

  /* 媒体 / 文本覆盖：srcPath（本机文件）优先，其次 base64；
     empty:true = 清回空（撤销「端子无内容 → 自动同步」那一步的落点）。
     文本条目走 readTextSrc → 就地写 .txt（与 itemUpdateText 同一口径，源文件叫什么
     扩展名都不跟着漂）；媒体条目扩展名跟随新内容，旧文件已进 .versions/ 不丢 */
  ipcMain.handle("assets:itemUpdateBytes", (e, arg) => {
    try {
      return replaceItemFile(arg, (itemsDir, it, prevAbs, wantAbs) => {
        const srcPath = String((arg && arg.srcPath) || "").trim();
        if (it.type === "text") {
          const abs =
            prevAbs && fs.existsSync(prevAbs)
              ? prevAbs
              : path.join(itemsDir, uniqueItemFile(itemsDir, it.id, ".txt", null));
          let text = null;
          if (srcPath) text = readTextSrc(srcPath);
          else if (arg && arg.base64)
            text = Buffer.from(String(arg.base64), "base64").toString("utf8");
          else if (arg && arg.empty === true) text = "";
          else throw new Error(t("没有内容可写入"));
          fs.writeFileSync(abs, text, "utf8");
          return abs;
        }
        const ext = srcPath
          ? extOf(srcPath, it.type)
          : path.extname(wantAbs) || EXT_OF_TYPE[it.type] || ".bin";
        /* 只给 base64（没有源文件路径）时扩展名跟着**真实字节**走：渲染层把 SVG
           按 360p 光栅化成 PNG 再送进来，旧文件名若还是 .svg，不能把 PNG 装进 .svg
           （下游按扩展名贴 MIME，装错就是一张静默坏图）。 */
        let fixedExt = ext;
        if (!srcPath && arg && arg.base64) {
          const head = Buffer.from(String(arg.base64).slice(0, 24), "base64");
          if (head.length >= 8 && head.readUInt32BE(0) === 0x89504e47) fixedExt = ".png";
        }
        const nextAbs = path.join(itemsDir, uniqueItemFile(itemsDir, it.id, fixedExt, null));
        if (arg && arg.empty === true && !srcPath && !(arg && arg.base64)) {
          fs.writeFileSync(nextAbs, "");
        } else if (srcPath) {
          if (!fs.existsSync(srcPath) || !fs.statSync(srcPath).isFile())
            throw new Error(t("源文件不存在"));
          fs.copyFileSync(srcPath, nextAbs);
        } else if (arg && arg.base64) {
          fs.writeFileSync(nextAbs, Buffer.from(String(arg.base64), "base64"));
        } else throw new Error(t("没有内容可写入"));
        if (prevAbs && path.resolve(nextAbs) !== path.resolve(prevAbs)) {
          try {
            fs.unlinkSync(prevAbs);
          } catch {}
        }
        return nextAbs;
      }, (it) => {
        /* 动库里任何东西之前先验一遍要上传的文本（不存在 / 超过 16MB 直接拒）：
           先搬走旧正文再抛错，条目会凭空空掉文件（旧那份只在 .versions 里躺着）。 */
        const src = String((arg && arg.srcPath) || "").trim();
        if (it.type === "text" && src) statTextSrc(src);
      });
    } catch (err) {
      return fail(err);
    }
  });

  /* 删除条目：实体文件优先进系统回收站，不可用时回退 .trash（端子序号收缩与断线由渲染层负责） */
  ipcMain.handle("assets:itemRemove", async (e, arg) => {
    try {
      const root = rootPath().root;
      const found = findAssetDir(root, String((arg && arg.id) || ""));
      if (!found) return { ok: false, error: t("素材不存在") };
      const items = normItems(found.meta.items);
      const itemId = String((arg && arg.itemId) || "");
      const i = items.findIndex((x) => x.id === itemId);
      if (i < 0) return { ok: false, error: t("内容条目不存在") };
      const it = items[i];
      const abs = it.file ? path.join(found.dir, it.file.split("/").join(path.sep)) : "";
      let trash = "";
      if (abs && fs.existsSync(abs)) trash = await moveToTrash(root, abs, path.basename(abs));
      items.splice(i, 1);
      found.meta.items = items;
      writeMarker(found.dir, found.meta);
      return { ok: true, removed: it, trash: trash, asset: assetSummary(root, found.dir, found.rel, found.meta) };
    } catch (err) {
      return fail(err);
    }
  });

  /* 「连进来的这份，跟库里这份是不是同一个」—— 端子同步提示的唯一判据。
     不靠路径猜：画布那张图与库里那张图路径永远不同，只有字节说得清。
     文本走 utf8 字节；srcPath 先比大小再比内容（超过 SAME_FULL_READ 的大文件只比
     大小 —— 为一个提示把 2GB 视频整读进内存不值当，宁可少提示一次）。 */
  const SAME_FULL_READ = 64 * 1024 * 1024;
  ipcMain.handle("assets:itemSame", (e, arg) => {
    try {
      const root = rootPath().root;
      const found = findAssetDir(root, String((arg && arg.id) || ""));
      if (!found) return { ok: false, error: t("素材不存在") };
      const it = normItems(found.meta.items).find(
        (x) => x.id === String((arg && arg.itemId) || ""),
      );
      if (!it) return { ok: false, error: t("内容条目不存在") };
      const cur = it.file ? path.join(found.dir, it.file.split("/").join(path.sep)) : "";
      let curSt = null;
      try {
        curSt = cur && fs.statSync(cur).isFile() ? fs.statSync(cur) : null;
      } catch (_) {
        curSt = null;
      }
      const srcPath = String((arg && arg.srcPath) || "").trim();
      let wantBuf = null;
      let wantSize = -1;
      if (typeof (arg && arg.content) === "string") {
        wantBuf = Buffer.from(arg.content, "utf8");
        wantSize = wantBuf.length;
      } else {
        if (!srcPath || !fs.existsSync(srcPath) || !fs.statSync(srcPath).isFile())
          return { ok: true, same: false, bytes: 0, empty: true };
        wantSize = fs.statSync(srcPath).size;
      }
      if (!curSt) return { ok: true, same: false, bytes: 0, empty: true };
      if (wantSize !== curSt.size) return { ok: true, same: false, bytes: curSt.size };
      if (!wantSize) return { ok: true, same: true, bytes: 0, empty: true };
      if (!wantBuf) {
        if (wantSize > SAME_FULL_READ)
          return { ok: true, same: true, bytes: curSt.size };
        wantBuf = fs.readFileSync(srcPath);
      }
      return {
        ok: true,
        same: Buffer.compare(wantBuf, fs.readFileSync(cur)) === 0,
        bytes: curSt.size,
      };
    } catch (err) {
      return fail(err);
    }
  });

  /* 拖入判定：本机路径 → 是文件还是文件夹（只读，不复制任何数据）。
     拖入目录复用 assets:importDir；拖入文件走 assets:create + assets:importFiles。 */
  ipcMain.handle("assets:pathKind", (e, arg) => {
    try {
      ensureRoot();
      const raw = typeof arg === "string" ? arg : String((arg && arg.path) || "");
      const abs = path.resolve(String(raw || "").trim());
      let st = null;
      try {
        st = fs.statSync(abs);
      } catch (_) {
        st = null;
      }
      if (!st) return { ok: true, kind: "", name: path.basename(abs), exists: false };
      const kind = st.isDirectory() ? "dir" : st.isFile() ? "file" : "";
      return { ok: true, kind: kind, name: path.basename(abs), exists: true };
    } catch (err) {
      return fail(err);
    }
  });

  /* 导入：本机文件夹 → 当前分类下的新素材（Q6①「上传为新素材」） */
  ipcMain.handle("assets:importDir", (e, arg) => {
    try {
      const root = ensureRoot();
      const src = path.resolve(String((arg && arg.srcPath) || "").trim());
      if (!src || !fs.existsSync(src) || !fs.statSync(src).isDirectory())
        return badArg(t("请选择一个存在的文件夹"));
      const name = safeName(
        (arg && arg.displayName) || path.basename(src),
        "asset",
      );
      const a = createAssetDir(root, (arg && arg.catRel) || "", name, (arg && arg.desc) || "", {
        createdBy: arg && arg.createdBy,
        createdByName: arg && arg.createdByName,
      });
      const picked = [];
      collectFiles(src, "", 4000, picked);
      let skipped = 0;
      for (const f of picked) {
        const type = typeOfExt(f.abs);
        if (!type) {
          skipped++;
          continue;
        }
        try {
          addItemEntry(root, a, {
            type: type,
            title: f.rel.indexOf("/") < 0 ? path.basename(f.abs, path.extname(f.abs)) : f.rel,
            srcPath: f.abs,
            createdBy: arg && arg.createdBy,
          });
        } catch {
          skipped++;
        }
      }
      const meta = readMarker(a.dir) || a.meta;
      return {
        ok: true,
        asset: assetSummary(root, a.dir, a.rel, meta),
        found: picked.length,
        skipped: skipped,
      };
    } catch (err) {
      return fail(err);
    }
  });

  /* 导入：本机文件 → 追加为既有素材的内容条目（Q6②「添加内容」） */
  ipcMain.handle("assets:importFiles", (e, arg) => {
    try {
      const root = ensureRoot();
      const found = findAssetDir(root, String((arg && arg.id) || ""));
      if (!found) return { ok: false, error: t("素材不存在") };
      const paths = Array.isArray(arg && arg.paths)
        ? arg.paths
        : [String((arg && arg.path) || "")];
      const added = [];
      const skipped = [];
      for (const p of paths) {
        const abs = path.resolve(String(p || "").trim());
        const type = typeOfExt(abs);
        if (!abs || !type || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
          skipped.push(String(p || ""));
          continue;
        }
        try {
          added.push(
            addItemEntry(root, found, {
              type: type,
              srcPath: abs,
              createdBy: arg && arg.createdBy,
            }),
          );
        } catch (err) {
          skipped.push(String(p || "") + "（" + ((err && err.message) || err) + "）");
        }
      }
      return {
        ok: true,
        items: added,
        skipped: skipped,
        asset: assetSummary(root, found.dir, found.rel, found.meta),
      };
    } catch (err) {
      return fail(err);
    }
  });

  /* 上次备份的目标（渲染层用它当选择框的默认落点） */
  ipcMain.handle("assets:backupInfo", () => {
    try {
      return { ok: true, path: savedBackupRoot() };
    } catch (err) {
      return fail(err);
    }
  });

  /* 备份：库 → 指定文件夹，增量同步（同内容跳过，目标里多出来的东西不删） */
  ipcMain.handle("assets:backup", async (e, arg) => {
    try {
      const { root, configured } = rootPath();
      if (!configured) return { ok: false, needRoot: true, error: t("尚未指定素材库根目录") };
      const srcRes = path.resolve(root);
      if (!fs.existsSync(srcRes) || !fs.statSync(srcRes).isDirectory())
        return { ok: false, error: t("素材库根目录不存在") };
      const raw = typeof arg === "string" ? arg : String((arg && arg.path) || "").trim();
      if (!raw) return badArg(t("请选择备份的目标文件夹"));
      if (!path.isAbsolute(raw)) return badArg(t("备份目标必须是绝对路径"));
      const dest = path.resolve(raw);
      if (dest === srcRes || dest.startsWith(srcRes + path.sep))
        return badArg(t("备份目标不能是素材库自身或它里面的文件夹"));
      if (fs.existsSync(dest) && !fs.statSync(dest).isDirectory())
        return badArg(t("该路径不是文件夹"));
      fs.mkdirSync(dest, { recursive: true });
      const stat = { copied: 0, skipped: 0, bytes: 0, failed: [] };
      await syncBackupDir(srcRes, dest, stat);
      const cfg = readJson(configPath(), {}) || {};
      writeJson(
        configPath(),
        Object.assign({}, cfg, { assetBackupRoot: dest, assetBackupAt: Date.now() }),
      );
      return {
        ok: true,
        source: srcRes,
        path: dest,
        copied: stat.copied,
        skipped: stat.skipped,
        bytes: stat.bytes,
        failed: stat.failed,
        at: Date.now(),
      };
    } catch (err) {
      return fail(err);
    }
  });
}

/* 递归收集本机文件夹里的文件（深度有限、数量有上限，防误选大目录卡死） */
function collectFiles(dir, relPrefix, limit, out) {
  let ents = [];
  try {
    ents = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of ents) {
    if (out.length >= limit) return;
    const abs = path.join(dir, ent.name);
    const rel = (relPrefix ? relPrefix + "/" : "") + ent.name;
    if (ent.isDirectory()) {
      if (ent.name.startsWith(".") || SKIP_DIRS.has(ent.name)) continue;
      collectFiles(abs, rel, limit, out);
    } else if (ent.isFile()) {
      if (ent.name.startsWith(".") || ent.name === MARKER) continue;
      out.push({ abs: abs, rel: rel });
    }
  }
}

/* ── 预览缩略图协议（mtnode-thumb://）─────────────────────────────────────
   为什么要它：画布上每个图片预览（节点 body、素材条目、输出预览）都是把**原图**
   直接丢进 <img>。解码后的位图由 Chromium 的 GPU 进程按源分辨率建纹理，而这类纹理
   **只有渲染进程销毁才归还**（同一台机实测：MTNode 的 GPU 进程 3151MB → 重载后
   265MB，整卡 4.4G → 1.5G；最小化只掉二十来兆）。预览位实际只有一两百像素，
   按原图建纹理纯属浪费，所以在「读」这一层就把长边压到 ≤ edge（默认 320，
   与设置里「预览画质 · 中」同一口径；渲染层按调用点显示尺寸自己传 e），
   纹理大小与源图分辨率脱钩。
   URL：mtnode-thumb://img/<encodeURIComponent(绝对路径)>?e=320&t=<防缓存串>
   读不到 / 解不出 / 本来就比 edge 小 → 原样吐回原文件字节（预览绝不因此变空白）。
   不在磁盘留缓存文件：进程内按「路径 + mtime + 字节数 + edge」记少量 PNG（LRU 80），
   重启即清（数据不落应用目录）。 */
const THUMB_SCHEME = "mtnode-thumb";
/* 没带 e 参数时的兜底长边：与渲染层 previewEdge() 的缺省档（中 320）一致 */
const THUMB_DEFAULT_EDGE = 320;
const THUMB_CACHE_MAX = 80;
const thumbCache = new Map(); /* key -> { buf, mime } */

const THUMB_MIME = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
};

function thumbMimeOf(file) {
  return THUMB_MIME[path.extname(String(file || "")).toLowerCase()] || "application/octet-stream";
}

/** 取一份「可进 <img> 的预览字节」；拿不到返回 null */
function thumbEntryFor(rawPath, edge) {
  const p = String(rawPath || "");
  if (!p) return null;
  let st = null;
  try {
    st = fs.statSync(p);
  } catch {
    return null;
  }
  if (!st.isFile()) return null;
  const maxEdge = Math.max(64, Math.min(2048, Math.round(Number(edge) || THUMB_DEFAULT_EDGE)));
  const key = p + "|" + maxEdge + "|" + Math.round(st.mtimeMs) + "|" + st.size;
  const hit = thumbCache.get(key);
  if (hit) {
    /* 命中挪到队尾（LRU） */
    thumbCache.delete(key);
    thumbCache.set(key, hit);
    return hit;
  }
  let out = null;
  try {
    const img = nativeImage.createFromPath(p);
    if (img && !img.isEmpty()) {
      const size = img.getSize() || {};
      const w0 = Number(size.width) || 0;
      const h0 = Number(size.height) || 0;
      const big = Math.max(w0, h0);
      if (big > maxEdge) {
        const r = maxEdge / big;
        const small = img.resize({
          width: Math.max(1, Math.round(w0 * r)),
          height: Math.max(1, Math.round(h0 * r)),
          quality: "good",
        });
        const png = small.toPNG();
        if (png && png.length) out = { buf: png, mime: "image/png" };
      }
    }
  } catch {
    out = null;
  }
  if (!out) {
    /* 解不出（不支持的格式 / 空文件 / 本来就小）→ 原样给原文件，预览照常显示 */
    try {
      out = { buf: fs.readFileSync(p), mime: thumbMimeOf(p) };
    } catch {
      return null;
    }
  }
  thumbCache.set(key, out);
  while (thumbCache.size > THUMB_CACHE_MAX) thumbCache.delete(thumbCache.keys().next().value);
  return out;
}

let thumbProtocolReady = false;

/* 视频首帧（表单卡片墙等处的视频缩略）：同一个 mtnode-thumb:// 协议的另一支
   URL：mtnode-thumb://video/<encodeURIComponent(绝对路径)>?e=320
   ffmpeg 取 0.1s 一帧、长边 ≤ edge，结果进上面那张内存 LRU（重启即清）。
   拿不到（没视频轨 / 没 ffmpeg / 文件坏了）→ null，前端退回类型图标。 */
const VIDEO_EXT_RE = /\.(mp4|mov|mkv|webm|avi|m4v)$/i;
let vthumbSeq = 0;
async function videoThumbEntry(rawPath, edge) {
  const p = String(rawPath || "");
  if (!p || !VIDEO_EXT_RE.test(p)) return null;
  let st = null;
  try {
    st = fs.statSync(p);
  } catch {
    return null;
  }
  if (!st.isFile()) return null;
  const maxEdge = Math.max(64, Math.min(1280, Math.round(Number(edge) || 320)));
  const key = "video|" + p + "|" + maxEdge + "|" + Math.round(st.mtimeMs) + "|" + st.size;
  const hit = thumbCache.get(key);
  if (hit) {
    thumbCache.delete(key);
    thumbCache.set(key, hit);
    return hit;
  }
  let ff = null;
  try {
    /* 同一个主进程里的 ffmpeg 解析器（main-qa-media.js 导出），按调用期取，避免加载顺序耦合 */
    ff = require("./main-qa-media.js").resolveFfmpeg();
  } catch {
    return null;
  }
  const out = path.join(os.tmpdir(), "mtnode-vthumb-" + process.pid + "-" + (vthumbSeq += 1) + ".png");
  try {
    await new Promise((resolve, reject) => {
      execFile(
        ff.ffmpeg,
        [
          "-hide_banner",
          "-nostats",
          "-ss",
          "0.1",
          "-i",
          p,
          "-frames:v",
          "1",
          "-vf",
          "scale='min(" + maxEdge + ",iw)':-2",
          "-y",
          out,
        ],
        { timeout: 20000, windowsHide: true },
        (err) => (err ? reject(err) : resolve()),
      );
    });
  } catch {
    return null;
  }
  let buf = null;
  try {
    buf = fs.readFileSync(out);
  } catch {
    buf = null;
  }
  try {
    fs.unlinkSync(out);
  } catch {}
  if (!buf || !buf.length) return null;
  const entry = { buf, mime: "image/png" };
  thumbCache.set(key, entry);
  while (thumbCache.size > THUMB_CACHE_MAX) thumbCache.delete(thumbCache.keys().next().value);
  return entry;
}

/** 注册 mtnode-thumb://（app ready 之后调；协议权限声明见 apps-store.js 的
 *  registerSchemesAsPrivileged —— Electron 那个 API 只能整体调一次，方案清单集中在那儿） */
function registerThumbProtocol() {
  if (thumbProtocolReady) return;
  thumbProtocolReady = true;
  protocol.handle(THUMB_SCHEME, async (req) => {
    try {
      const u = new URL(String((req && req.url) || ""));
      /* 路径整体塞在 pathname 里（encodeURIComponent 过），standard 协议不会再改它 */
      const p = decodeURIComponent(String(u.pathname || "")).replace(/^\/+/, "");
      const edge = Number(u.searchParams.get("e") || THUMB_DEFAULT_EDGE);
      /* host 区分取图方式：img = 原图缩略（nativeImage），video = ffmpeg 抽首帧 */
      const hit =
        String(u.host || "") === "video" ? await videoThumbEntry(p, edge) : thumbEntryFor(p, edge);
      if (hit) {
        return new Response(hit.buf, {
          status: 200,
          headers: { "content-type": hit.mime, "cache-control": "no-store" },
        });
      }
    } catch {}
    return new Response("", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  });
}

module.exports = {
  registerAssetsIpc,
  importPathsIntoLibrary,
  registerThumbProtocol,
  /* 应用窗口 / MCP 的程序化写入口（带归属校验，见 assetActorCall 的口径） */
  assetActorCall,
};
