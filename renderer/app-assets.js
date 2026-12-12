"use strict";
/* ============ 顶栏「素材库」：跨画布、跨会话的本机内容仓库 ============
 * 素材库＝用户在资源管理器里也能直接整理的一棵目录树（根目录由用户指定，记在
 * config.json 的 assetRoot）。落盘与判定规则的唯一真源在主进程 assets-store.js：
 *   <root>/<分类路径>/<素材夹>/.mtnode-asset.json  ← 有标记文件＝素材，无＝分类
 *   素材夹内 items/ 存实体文件（入库一律复制，库自包含）
 * 「素材」是一种纯内容类节点（kind "asset"，见 app.js / app-canvas.js），内容条目
 * 即它的输入 / 输出端子；节点只存 assetId + 相对路径，正文永远在库里 —— 画布删了
 * 库还在，库里改了所有引用它的画布重开即生效。
 *
 * 本文件负责顶栏入口与「素材库」主对话框（左右栏）：
 *   左＝分类 + 素材一体树（分类行可展开 ▸/▾，展开后列出该类下的素材；点素材＝右栏看它）
 *   右＝所选素材的内容详情（顶部四项动作：设置 / 复制到画布 / 删除 / 打开文件夹，正文＝
 *       可编辑标题、可换文件、可编辑正文、可增删与拖动排序的内容条目）；
 *       没选素材时＝该分类下的素材卡片（设置 / 插入到画布 / 删除 + 右键「移动到分类」）
 *       ＋ 工具条（新建素材 · 上传为新素材 · 刷新 · 更改根目录）
 * 以及「素材设置」框（openAssetSettings）：改显示名 / 描述，内容条目的增删改与重排 ——
 * 条目就是素材节点的一对端子，标题即端子名、顺序即端子序，全部先落库再回贴到画布节点，
 * 所以改名与拖序都不会把已连的数据线甩到别的条目上（口径见 app.js · assetItemPerm）。
 * 首次使用（assetRoot 未配置）先走引导：确认 → 选文件夹 → assets:setRoot；
 * 取消则本次不开库。每次开框都先 scan（用户在资源管理器里的改动即刻可见）。
 *
 * 对话框是独立元素 #assetsDlg（仿 #extManagerDlg，不复用 #overlay）：素材设置、
 * 绑定选择都要在它上面叠二级框，复用 #overlay 会互相冲掉内容。层级：
 *   #assetsDlg 2350  <  #assetSetDlg 2370  <  二级表单框 2380  <  #mtDialog 2400。
 * 同一份左右栏渲染在 mode:"pick" 下即「绑定素材」选择器（openAssetPicker），
 * 供素材节点复用，不再抄第二份目录树。
 *
 * 加载顺序：app-tools.js 之后、app-boot.js 之前（顶栏接线在 app-boot.js · btnAssets）。
 * ─────────────────────────────────────────────────────────────────── */

/* 库的界面状态（单实例：同一时刻只开一个素材库框 · pick 模式复用同一份） */
const ASSET_LIB = {
  open: false,
  mode: "manage", // manage＝顶栏入口 · pick＝素材节点「绑定」选择器
  root: "",
  scan: { tree: [], categories: [], assets: [] },
  selCat: "", // 当前选中分类 rel（"" ＝ 根目录）
  selAssetId: "", // 当前选中的素材 id（"" ＝ 未选素材，右栏回落分类卡片）
  expanded: {}, // 左树已展开的分类 rel（对象当集合用；不引 Set，免得混进快照）
  dragFrom: -1, // 右栏详情条目行的拖动源行号（与设置框的 ASSET_SET.dragFrom 各管一摊）
  order: { cats: {}, assets: {} }, // 左树 / 卡片 / 选择器共用的界面顺序（拖动重排的事实源）
  msel: [], // 多选：["cat:<rel>" | "asset:<id>"]，只允许同父级 + 同类型并存
  mselAnchor: "", // 多选的起点（Shift 连选用）
  treeDrag: null, // 左树拖动中：{ kind:"cat"|"asset", items:[key…], parentRel }
  orderUndo: null, // 重排撤销栈（只有一步）：{ order:重排前的顺序快照, moves:[…磁盘移动…] }
  onPick: null, // pick 模式回调：选中一个素材
  busy: false, // 一次只跑一个写盘动作，避免连点错位
  backupNote: "", // 备份结果一行字（页脚常驻，toast 只留给失败）
  scanned: false, // 本次会话是否成功扫过（失联判定的前提，没扫过不下结论）
  noRoot: false, // 扫过但根目录还没指定
};

const ASSET_TYPE_KEYS = { text: 1, image: 1, audio: 1, video: 1 };

function assetsApiOk() {
  return !!(
    window.api &&
    typeof window.api.assetsScan === "function" &&
    typeof window.api.assetsGetRoot === "function"
  );
}

/* 条目类型短名：与端子 / body 同一份口径（app.js · assetItemTypeLabel），不再各写一套 */
function assetTypeLabel(type) {
  return assetItemTypeLabel(type);
}

/* 素材的内容类型摘要：「文本 2 · 图像 1」（按类型固定顺序，零个不显示） */
function assetItemsSummary(a) {
  const n = assetTypeCounts(a);
  const bits = [];
  for (const k of ASSET_TYPE_ORDER) {
    if (n[k]) bits.push(assetTypeLabel(k) + " " + n[k]);
  }
  return bits.length ? bits.join(" · ") : I18n.t("（暂无内容）");
}

/* ── 素材包「是什么」：文本 / 图像 / 音频 / 视频 / 混合 / 空 ──────────────
   用户挑素材时最想先知道「这一包里装的是文本还是图，还是混在一起」。
   判定只有这一份（左树素材行、素材卡片、详情头共用），不在各处各算一套。 */
const ASSET_TYPE_ORDER = ["text", "image", "audio", "video"];

/* 条目类型计数：非法 type 归 text（与主进程 normItems / 节点快照同一口径） */
function assetTypeCounts(a) {
  const n = { text: 0, image: 0, audio: 0, video: 0 };
  for (const it of (a && a.items) || []) {
    const k = ASSET_TYPE_KEYS[it.type] ? it.type : "text";
    n[k]++;
  }
  return n;
}

/* 归一成一个「包类型」：empty（没内容）/ 单一类型 / mixed（两种以上混装） */
function assetKindOf(a) {
  const n = assetTypeCounts(a);
  const kinds = ASSET_TYPE_ORDER.filter((k) => n[k] > 0);
  if (!kinds.length) return "empty";
  if (kinds.length > 1) return "mixed";
  return kinds[0];
}

/* 徽标文案：单一类型复用条目类型短名（与端子 / body 同一份），混合 / 空走专门词条 */
function assetKindLabel(kind) {
  if (kind === "mixed") return I18n.t("混合");
  if (kind === "empty") return I18n.t("空");
  return assetTypeLabel(kind);
}

/* 类型徽标（.asset-lib-kindchip）：一眼看出这份素材是文本、图像…还是混合；
   tooltip 给出逐类型数量，鼠标一停就知道包里到底有什么。 */
function assetKindChip(a) {
  const kind = assetKindOf(a);
  const chip = assetEl("span", "asset-lib-kindchip " + kind, assetKindLabel(kind));
  chip.title = I18n.t("内容类型：") + assetItemsSummary(a);
  return chip;
}

/* 来源标记（应用 / MCP / 本机 Agent 建的素材）："" = 用户自己建的，不打标记。
   缺字段即「用户所有」—— 归属判定由 assets-store.js 的 assetActorCall 做，
   这里只负责让用户一眼看出「这份不是我自己建的」。 */
function assetCreatorLabel(a) {
  const by = String((a && a.createdBy) || "");
  if (!by) return "";
  const nm = String((a && a.createdByName) || "").trim();
  if (by.indexOf("app:") === 0) return I18n.t("应用创建") + (nm ? " · " + nm : "");
  if (by === "mcp") return I18n.t("MCP 创建") + (nm ? " · " + nm : "");
  if (by === "agent") return I18n.t("Agent 创建") + (nm ? " · " + nm : "");
  return I18n.t("外部创建") + " · " + (nm || by);
}

/* 建元素小工具（本文件所有用户数据一律走 textContent，不拼 innerHTML） */
function assetEl(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = String(text);
  return e;
}

function assetBtn(label, cls, title) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "mini" + (cls ? " " + cls : "");
  b.textContent = label;
  if (title) b.title = title;
  return b;
}

/* ── SVG：允许当图像用（用户口径：光栅化到 360p 就够）──────────────────
   素材库只收真位图：SVG 进库前先在渲染层按「长边 360」画成 PNG 再写进库。
   为什么不在库里留 SVG：预览层（<img>）能画 SVG，可下游一律按 png 贴字节 ——
   参考图 / 识图 / 图像编辑接口拿到的若是 SVG 字节，就是一张静默坏图
   （main.js 那条 vision 通路甚至把它标成 image/png）。 */
const ASSET_SVG_RASTER_EDGE = 360;

function assetSvgIsPath(p) {
  return /\.svg$/i.test(String(p || ""));
}

/* SVG 源码里量尺寸：viewBox 优先，其次 <svg width/height>（都没有 → 0/0） */
function assetSvgDimsOf(text) {
  const src = String(text || "");
  const vb = /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(src);
  if (vb) return { w: Number(vb[1]) || 0, h: Number(vb[2]) || 0 };
  const wm = /<svg[^>]*\swidth\s*=\s*["']\s*([\d.]+)/i.exec(src);
  const hm = /<svg[^>]*\sheight\s*=\s*["']\s*([\d.]+)/i.exec(src);
  if (wm && hm) return { w: Number(wm[1]) || 0, h: Number(hm[1]) || 0 };
  return { w: 0, h: 0 };
}

/** 本机 SVG → PNG base64（长边 ≤360，等比）。读不到 / 画不出 → "" */
function assetSvgPngBase64(absPath) {
  return window.api
    .assetReadDataUrl(absPath)
    .then((r) => {
      const url = r && r.ok ? String(r.dataUrl || "") : "";
      if (!url) return "";
      return new Promise((resolve) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = () => resolve(null);
        im.src = url;
      }).then((im) => {
        if (!im) return "";
        /* 尺寸优先看 SVG 源码（viewBox / width+height）：只有 viewBox 的 SVG 在 <img> 里
           量到的是 Chromium 给的默认 300×150 —— 拿它当长宽比，图会被拉扁。 */
        let txt = "";
        try {
          txt = atob(String(url).split(",")[1] || "");
        } catch (_) {
          txt = "";
        }
        const d = assetSvgDimsOf(txt);
        let w = d.w;
        let h = d.h;
        if (!(w > 0 && h > 0)) {
          w = Number(im.naturalWidth) || 0;
          h = Number(im.naturalHeight) || 0;
        }
        if (!(w > 0 && h > 0)) {
          w = ASSET_SVG_RASTER_EDGE;
          h = ASSET_SVG_RASTER_EDGE;
        }
        const big = Math.max(w, h);
        const k = big > ASSET_SVG_RASTER_EDGE ? ASSET_SVG_RASTER_EDGE / big : 1;
        const cw = Math.max(1, Math.round(w * k));
        const ch = Math.max(1, Math.round(h * k));
        const cv = document.createElement("canvas");
        cv.width = cw;
        cv.height = ch;
        const g = cv.getContext("2d");
        if (!g) return "";
        g.imageSmoothingEnabled = true;
        g.imageSmoothingQuality = "high";
        g.drawImage(im, 0, 0, cw, ch);
        return String(cv.toDataURL("image/png").split(",")[1] || "");
      });
    })
    .catch(() => "");
}

/** 一个 SVG 文件 → 一条图像内容条目（库内落真 PNG）；失败回 null */
async function assetSvgItemAdd(aid, absPath, createdBy) {
  const b64 = await assetSvgPngBase64(absPath);
  if (!b64) return null;
  const title = String(absPath).split(/[\\/]/).pop().replace(/\.[^.]+$/, "");
  const arg = { id: aid, type: "image", title: title, base64: b64 };
  if (createdBy) arg.createdBy = createdBy;
  const r = await window.api.assetsItemAdd(arg);
  return r && r.ok !== false ? { item: r.item, asset: r.asset } : null;
}

/** 收一批本机文件进素材：SVG 先光栅化成 PNG，其余原样走 IPC。
    回执形状与 assetsImportFiles 一致：{ ok, items, skipped, asset } */
async function assetImportFilesInto(aid, paths, createdBy) {
  const list = (Array.isArray(paths) ? paths : [paths]).filter(Boolean).map(String);
  const svgs = list.filter(assetSvgIsPath);
  const rest = list.filter((p) => !assetSvgIsPath(p));
  const items = [];
  const skipped = [];
  let asset = null;
  if (rest.length) {
    const r = await window.api.assetsImportFiles(aid, rest, createdBy);
    if (!r || r.ok === false)
      return { ok: false, error: (r && r.error) || I18n.t("收进素材库失败") };
    for (const it of r.items || []) items.push(it);
    for (const s of r.skipped || []) skipped.push(s);
    if (r.asset) asset = r.asset;
  }
  for (const p of svgs) {
    const one = await assetSvgItemAdd(aid, p, createdBy);
    if (one && one.item) {
      items.push(one.item);
      if (one.asset) asset = one.asset;
    } else {
      skipped.push(p);
    }
  }
  return { ok: true, items: items, skipped: skipped, asset: asset };
}

/* ── 根目录：首次引导 + 事后更改 ─────────────────────────────────────
 * 未指定时不创建任何东西，只回 false（调用方据此放弃开框）；
 * 已指定时只读缓存路径，不弹任何东西。 */
async function assetEnsureRoot(opts) {
  opts = opts || {};
  const api = window.api;
  let g = null;
  try {
    g = await api.assetsGetRoot();
  } catch (_) {
    g = null;
  }
  if (!g || !g.ok) {
    toast(I18n.t("读取素材库位置失败：") + ((g && g.error) || ""), "err");
    return "";
  }
  ASSET_LIB.root = g.path || "";
  if (g.configured && !opts.force) return g.path || "";
  const sure = await confirmDialog(
    I18n.t(
      "素材库还没有指定保存位置。\n\n下一步请选择一个文件夹作为素材库根目录（项目目录）。根目录之后不建议改动：更换后内容会重新扫描，已绑定的素材节点需要手动重新绑定。",
    ),
    {
      title: I18n.t("指定素材库根目录"),
      okText: I18n.t("选择文件夹"),
      cancelText: I18n.t("暂不设置"),
    },
  );
  if (!sure) return "";
  const picked = await api.fileOpenDialog({
    title: I18n.t("选择素材库根目录（项目目录）"),
    directory: true,
  });
  const p = picked && picked.path;
  if (!p) {
    if (!opts.silent) toast(I18n.t("未选择文件夹，素材库暂不打开"), "warn");
    return "";
  }
  const r = await api.assetsSetRoot(p);
  if (!r || !r.ok) {
    toast(I18n.t("设置素材库根目录失败：") + ((r && r.error) || ""), "err");
    return "";
  }
  ASSET_LIB.root = r.path || p;
  toast(I18n.t("素材库根目录：") + ASSET_LIB.root, "ok");
  /* 顶栏「数据不落应用文件夹」警示：素材库也算用户数据，换根后立刻重查一次 */
  if (typeof window.checkAppDirWarn === "function") {
    try { await window.checkAppDirWarn(); } catch (_) {}
  }
  return ASSET_LIB.root;
}

/* 更改根目录：二次确认（会重新扫描 + 失联节点需重绑）→ 选文件夹 → setRoot */
async function assetChangeRoot() {
  if (ASSET_LIB.busy) return false;
  ASSET_LIB.busy = true;
  try {
    const sure = await confirmDialog(
      I18n.t(
        "更换素材库根目录会导致内容重新扫描：\n\n· 新目录里没有的素材，其节点会变成「素材失联」（节点保留，可手动重新绑定）\n· 旧目录里的文件不会被删除，改回原目录即可再次识别\n\n确定更换？",
      ),
      { title: I18n.t("更换素材库根目录"), okText: I18n.t("选择新目录") },
    );
    if (!sure) return false;
    const picked = await window.api.fileOpenDialog({
      title: I18n.t("选择新的素材库根目录"),
      directory: true,
    });
    const p = picked && picked.path;
    if (!p) return false;
    const r = await window.api.assetsSetRoot(p);
    if (!r || !r.ok) {
      toast(I18n.t("设置素材库根目录失败：") + ((r && r.error) || ""), "err");
      return false;
    }
    ASSET_LIB.root = r.path || p;
    /* setRoot 顺手带回新目录的扫描结果：走同一份落库口径（含 scanned 标记），
       再对一遍画布上的素材节点 —— 换了根目录，失联 / 接上的此刻就重判 */
    assetApplyScan({ root: r.path || p, scan: r.scan, configured: true });
    ASSET_LIB.selCat = "";
    assetLinkSyncNodes();
    toast(I18n.t("已更换素材库根目录并重新扫描：") + ASSET_LIB.root, "ok");
    /* 同上：换根后重查顶栏那条警示（新根落在应用文件夹内 / 从里面挪出来都要立刻反映） */
    if (typeof window.checkAppDirWarn === "function") {
      try { await window.checkAppDirWarn(); } catch (_) {}
    }
    return true;
  } finally {
    ASSET_LIB.busy = false;
  }
}

/* 备份：把整个库增量同步一份副本到用户指定的文件夹。
   口径（主进程 assets-store.js · assets:backup）：内容没变的文件只跳过不复制，
   目标里多出来的文件一律不删，.trash / .versions 不进备份。上次目标当选择框默认落点。 */
async function assetBackupLibrary() {
  const api = window.api || {};
  if (typeof api.assetsBackup !== "function" || ASSET_LIB.busy) return false;
  let info = null;
  try {
    info = await api.assetsBackupInfo();
  } catch (_) {
    info = null;
  }
  const picked = await api.fileOpenDialog({
    title: I18n.t("选择素材库备份的目标文件夹"),
    directory: true,
    defaultPath: (info && info.path) || ASSET_LIB.root || "",
  });
  const dest = (picked && picked.path) || "";
  if (!dest) return false;
  const sure = await confirmDialog(
    I18n.t("把素材库同步一份副本到：\n") +
      dest +
      I18n.t(
        "\n\n· 内容没变的文件不会重复复制，只更新新增 / 改动过的\n· 目标文件夹里已有的其它文件不会被删除\n· 回收站与历史版本（.trash / .versions）不进备份\n\n开始备份？",
      ),
    { title: I18n.t("备份素材库"), okText: I18n.t("开始备份") },
  );
  if (!sure) return false;
  ASSET_LIB.busy = true;
  ASSET_LIB.backupNote = I18n.t("正在备份素材库…（文件多时可能需要一会儿）");
  const host = document.getElementById("assetsDlg");
  if (host) paintAssetFoot(host.querySelector("#assetLibFoot"));
  try {
    const r = await api.assetsBackup(dest);
    if (!r || !r.ok) {
      ASSET_LIB.backupNote = "";
      toast(I18n.t("备份失败：") + ((r && r.error) || ""), "err");
      return false;
    }
    const failed = Array.isArray(r.failed) ? r.failed.length : 0;
    ASSET_LIB.backupNote =
      I18n.t("已备份到：") +
      r.path +
      I18n.t("（新复制 {n} 个 / 跳过 {m} 个未变化）", {
        n: Number(r.copied) || 0,
        m: Number(r.skipped) || 0,
      }) +
      (failed ? I18n.t("（{k} 个文件读取失败）", { k: failed }) : "");
    return true;
  } catch (e) {
    ASSET_LIB.backupNote = "";
    toast(I18n.t("备份失败：") + String((e && e.message) || e), "err");
    return false;
  } finally {
    ASSET_LIB.busy = false;
    const h = document.getElementById("assetsDlg");
    if (h) paintAssetFoot(h.querySelector("#assetLibFoot"));
  }
}

/* 一次遍历拿分类树 + 素材摘要（开框即重扫：资源管理器里的手改也能认出来）。
   开着的素材设置框跟着重画 —— 素材在别处被删 / 根目录换了，它会自己收掉并说明。 */
async function assetRescan() {
  const r = await assetScanCall();
  if (r == null) return false;
  if (!r.ok) {
    if (r.needRoot) {
      const p = await assetEnsureRoot();
      if (!p) return false;
      return assetRescan();
    }
    toast(I18n.t("扫描素材库失败：") + ((r && r.error) || ""), "err");
    return false;
  }
  assetApplyScan(r);
  assetLinkSyncNodes();
  if (assetSettingsOpen()) paintAssetSettings();
  return true;
}

function assetScanCall() {
  return window.api
    .assetsScan()
    .then((r) => r)
    .catch((e) => {
      return { ok: false, error: String((e && e.message) || e) };
    });
}
/** 摘要 → 条目绝对路径索引（assetId|itemId → absPath）。
 *  媒体端子取值（assetItemAbsPath）是**同步**的，而摘要要等一次扫描才在；
 *  索引只做「摘要里本来就有的事实」的一次投影，不额外读盘、不进画布存档，
 *  让取值不必依赖「那一刻摘要已经在手上」。每次扫描重投影一遍。
 *  放在 assetApplyScan 之前：本文件是普通脚本（函数声明会提升，const 不会），
 *  顺序反了会在某些调用时序上踩 TDZ。 */
const ASSET_ABS_INDEX = new Map();
function assetLibAbsPathIndex(scan) {
  ASSET_ABS_INDEX.clear();
  const list = (scan && scan.assets) || [];
  for (const a of list) {
    if (!a || !a.id || !Array.isArray(a.items)) continue;
    for (const it of a.items) {
      if (!it || !it.id || it.missing || !it.absPath) continue;
      ASSET_ABS_INDEX.set(String(a.id) + "|" + String(it.id), String(it.absPath));
    }
  }
  return ASSET_ABS_INDEX.size;
}
/** 索引里那一条（没扫描过 / 库里没有 → ""） */
function assetLibAbsPathOf(aid, iid) {
  if (!aid || !iid) return "";
  return ASSET_ABS_INDEX.get(String(aid) + "|" + String(iid)) || "";
}

/** 扫描结果落进界面状态（唯一入口：开框、刷新、静默校验都走这里） */
function assetApplyScan(r) {
  ASSET_LIB.root = String((r && r.root) || ASSET_LIB.root || "");
  ASSET_LIB.scan =
    (r && r.scan) || { tree: [], categories: [], assets: [] };
  /* 顺序清单跟着扫描一起来；没带（旧返回 / 换根空态）就当空清单，回落默认序 */
  ASSET_LIB.order = assetNormOrder(r && r.order);
  ASSET_LIB.scanned = true;
  ASSET_LIB.noRoot = !(r && r.configured);
  assetLibAbsPathIndex(ASSET_LIB.scan);
}

/* 顺序清单净化（与主进程 normLibraryOrder 同一口径，防手改 / 半截写入把界面画崩） */
function assetNormOrder(raw) {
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
        if (typeof v !== "string" || !v || v.length > 255 || seen.has(v)) continue;
        seen.add(v);
        list.push(v);
      }
      dst[k] = list;
    }
  };
  put(out.cats, src.cats);
  put(out.assets, src.assets);
  return out;
}

/** 顺序快照（撤销 / 出错回退用：深拷一份，之后就地改 ASSET_LIB.order） */
function assetOrderSnapshot() {
  const o = ASSET_LIB.order || { cats: {}, assets: {} };
  return {
    cats: JSON.parse(JSON.stringify(o.cats || {})),
    assets: JSON.parse(JSON.stringify(o.assets || {})),
  };
}

/* 顺序整份写回主进程（清单只记界面先后，不动任何文件夹） */
async function assetOrderSave(order) {
  const o = assetNormOrder(order || ASSET_LIB.order);
  ASSET_LIB.order = o;
  const api = window.api || {};
  if (typeof api.assetsSetOrder !== "function") return { ok: false };
  try {
    const r = await api.assetsSetOrder(o);
    if (r && r.ok && r.order) ASSET_LIB.order = assetNormOrder(r.order);
    return r || { ok: false };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

/* ════════════ 节点绑定 ↔ 素材库：失联判定与自动跟随 ════════════
   素材节点上只有 assetId + 相对路径；「库里还有没有这个素材」必须扫过一次才知道。
   · 静默校验：画布里出现已绑定的素材节点、而本会话还没扫过 → 后台扫一次，
     不弹框、不阻塞绘制，扫完按需重画（判定不出一律当作「没失联」，宁可不显示占位
     也不要在读不到目录时误伤正常素材）。
   · 找到素材：清失联标记；条目集与库不一致（在库里加/删/改/重排过内容）就把快照
     同步过来，端子号按标题保号（assetItemPerm）—— 库是事实源，节点跟着走。
   · 找不到：只打标记，items 快照与连线原样保留，body 给「素材失联」占位 +「重新绑定」，
     任何情况下都不删用户的节点。
   node.assetLost 只是「上次同步的判定结果」，用来做这一步的变化检测（要不要重画）；
   界面显示一律走实时派生的 assetNodeIsLost —— 载入时 migrateWf 抹掉这个字段，
   绝不让上一轮的判定跨会话变成事实。 */
let _assetLinkVerify = null;
/** 素材库里按 id 取摘要（没扫过 / 找不到 → null） */
function assetSummaryById(id) {
  const list = ASSET_LIB.scan && ASSET_LIB.scan.assets;
  if (!id || !Array.isArray(list)) return null;
  const k = String(id);
  for (const a of list) if (a && String(a.id) === k) return a;
  return null;
}
/** 只读判定：绑定过 + 扫过一次 + 库里没有 ＝ 失联 */
function assetNodeIsLost(node) {
  if (!isAssetNode(node)) return false;
  const id = String(node.assetId || "").trim();
  if (!id || !ASSET_LIB.scanned) return false;
  return !assetSummaryById(id);
}
/** 把当前画布的素材节点与扫描结果对一遍（改了什么就重画什么） */
function assetLinkSyncNodes() {
  if (!S.wf || !Array.isArray(S.wf.nodes)) return 0;
  let changed = 0;
  for (const n of S.wf.nodes) {
    if (!isAssetNode(n)) continue;
    const id = String(n.assetId || "").trim();
    if (!id) continue;
    const sum = assetSummaryById(id);
    if (!sum) {
      if (!n.assetLost) {
        n.assetLost = true;
        changed++;
      }
      continue;
    }
    if (n.assetLost) {
      delete n.assetLost;
      changed++;
    }
    if (assetApplySummaryToNodes(sum)) changed++;
  }
  if (changed) assetViewRerenderSoon();
  return changed;
}
/** 后台静默校验（同一时刻只飞一次） */
function assetLinkVerify(force) {
  if (!assetsApiOk()) return Promise.resolve(false);
  if (ASSET_LIB.scanned && !force) return Promise.resolve(true);
  if (_assetLinkVerify) return _assetLinkVerify;
  _assetLinkVerify = (async () => {
    try {
      const g = await window.api.assetsGetRoot();
      if (!g || !g.ok) return false; // 连状态都读不到 → 不做任何判定
      if (!g.configured) {
        ASSET_LIB.root = "";
        ASSET_LIB.scan = { tree: [], categories: [], assets: [] };
        ASSET_LIB.scanned = true;
        ASSET_LIB.noRoot = true;
        assetLinkSyncNodes();
        return true;
      }
      ASSET_LIB.root = String(g.path || "");
      const r = await assetScanCall();
      if (!r || !r.ok) return false; // 扫描失败同样不下「失联」结论
      assetApplyScan(r);
      assetLinkSyncNodes();
      return true;
    } catch (_) {
      return false;
    }
  })();
  const p = _assetLinkVerify;
  p.then(
    () => {
      _assetLinkVerify = null;
    },
    () => {
      _assetLinkVerify = null;
    },
  );
  return p;
}
/** body 渲染时调用：本会话还没校验过、画布上确实有绑定节点 → 补一次静默校验。
    _assetLinkAutoTried＝整个会话只自动试一次：根目录插在坏掉的 U 盘上时，
    扫描会一直失败；不加这道闸，每次 renderCanvas（hover / 拖动都算）都会重扫一遍目录。 */
let _assetLinkAutoTried = false;
function assetLinkCheckSoon() {
  if (ASSET_LIB.scanned || _assetLinkVerify || _assetLinkAutoTried) return;
  if (!assetsApiOk()) return;
  const nodes = (S.wf && S.wf.nodes) || [];
  let has = false;
  for (const n of nodes)
    if (isAssetNode(n) && String(n.assetId || "").trim()) {
      has = true;
      break;
    }
  if (!has) return;
  _assetLinkAutoTried = true;
  assetLinkVerify(false);
}

/* ── 二级表单框（新建素材 / 移动到分类） ─────────────────────────────
 * 独立元素，压在 #assetsDlg 之上、#mtDialog 之下；字段渲染与取值一份代码。
 * opts: { title, fields:[{key,label,placeholder,value,multiline,options}], okText }
 * resolve(values) / 取消 → null */
function assetFormDialog(opts) {
  opts = opts || {};
  return new Promise((resolve) => {
    const old = document.getElementById("assetFormDlg");
    if (old) old.remove();
    const host = document.createElement("div");
    host.id = "assetFormDlg";
    host.className = "mt-dialog on asset-form-dlg";
    const box = assetEl("div", "mt-dialog-box asset-form-box");
    /* wide ＝ 正文编辑那一类：框拉宽、正文框吃满高度（长文本不能只在 440px 里挤） */
    if (opts.wide) box.classList.add("asset-form-box-wide");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    const head = assetEl("div", "mt-dialog-head");
    const headB = assetEl("b", null, opts.title || I18n.t("素材库"));
    head.appendChild(headB);
    const body = assetEl("div", "mt-dialog-body asset-form-body");
    const foot = assetEl("div", "mt-dialog-foot asset-form-foot");
    const controls = {};
    for (const f of opts.fields || []) {
      const row = assetEl("div", "asset-form-field");
      const lab = assetEl("label", null, f.label || "");
      if (f.hint) lab.title = f.hint;
      let inp;
      if (Array.isArray(f.options)) {
        inp = document.createElement("select");
        for (const o of f.options) {
          const op = document.createElement("option");
          op.value = String(o.value == null ? "" : o.value);
          op.textContent = String(o.label == null ? o.value : o.label);
          inp.appendChild(op);
        }
        if (f.value != null) inp.value = String(f.value);
      } else if (f.multiline) {
        inp = document.createElement("textarea");
        inp.rows = f.rows || 3;
        inp.value = String(f.value == null ? "" : f.value);
      } else {
        inp = document.createElement("input");
        inp.type = "text";
        inp.value = String(f.value == null ? "" : f.value);
      }
      inp.className = "asset-form-input";
      if (f.placeholder) inp.placeholder = f.placeholder;
      controls[f.key] = inp;
      row.append(lab, inp);
      /* 字段级动作按钮（文本正文的「上传文件…」就走这里）：动作只读写表单值，
         不提交表单 —— 载入后用户可以继续手改，再点「添加 / 保存到素材库」。 */
      if (Array.isArray(f.actions) && f.actions.length) {
        const acts = assetEl("div", "asset-form-actions");
        for (const act of f.actions) {
          const b = assetBtn(act.label, null, act.title || null);
          b.onclick = () => {
            const ctx = {
              get: (k) => (controls[k] ? String(controls[k].value || "") : ""),
              set: (k, v) => {
                if (controls[k]) controls[k].value = String(v == null ? "" : v);
              },
            };
            try {
              act.run(ctx);
            } catch (e) {
              toast(String((e && e.message) || e), "err");
            }
          };
          acts.appendChild(b);
        }
        row.appendChild(acts);
      }
      body.appendChild(row);
    }
    const finish = (val) => {
      if (host._done) return;
      host._done = true;
      document.removeEventListener("keydown", onKey, true);
      host.remove();
      resolve(val);
    };
    const collect = () => {
      const out = {};
      for (const k of Object.keys(controls)) {
        const raw =
          controls[k].value == null ? "" : String(controls[k].value);
        /* raw 字段（正文编辑）不 trim：文本素材尾随换行也是内容 */
        out[k] = (opts.rawKeys || []).indexOf(k) >= 0 ? raw : raw.trim();
      }
      return out;
    };
    const cancel = assetBtn(I18n.t("取消"), null, null);
    cancel.onclick = () => finish(null);
    const ok = assetBtn(opts.okText || I18n.t("确定"), "primary", null);
    ok.onclick = () => finish(collect());
    const onKey = (ev) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        finish(null);
      } else if (
        ev.key === "Enter" &&
        ev.target &&
        ev.target.tagName !== "TEXTAREA"
      ) {
        /* 多行描述里 Enter 是换行；其余字段 Enter ＝ 提交 */
        ev.preventDefault();
        ev.stopPropagation();
        finish(collect());
      }
    };
    foot.append(cancel, ok);
    box.append(head, body, foot);
    host.appendChild(box);
    /* persistent：表单里全是未提交的输入，点蒙层（host 空白）不关，只走「取消 / 确定」/ Esc */
    document.addEventListener("keydown", onKey, true);
    document.body.appendChild(host);
    setTimeout(() => {
      const first = body.querySelector("input, textarea, select");
      if (first) {
        try {
          first.focus();
          if (first.select) first.select();
        } catch (_) {}
      }
    }, 0);
  });
}

/* ── 库内小右键菜单（不用全局 #ctx：它的 z-index 低于本对话框） ─────── */
function assetMenu(x, y, items) {
  assetCloseMenu();
  const list = (items || []).filter(Boolean);
  if (!list.length) return;
  const m = assetEl("div", "asset-lib-menu");
  for (const it of list) {
    const b = assetEl("button", "mini" + (it.danger ? " danger" : ""), it.label);
    b.disabled = !!it.disabled;
    if (it.title) b.title = it.title;
    b.onclick = () => {
      assetCloseMenu();
      if (typeof it.run === "function") it.run();
    };
    m.appendChild(b);
  }
  m.style.left = Math.max(6, Math.min(x, window.innerWidth - 190)) + "px";
  m.style.top = Math.max(6, Math.min(y, window.innerHeight - 30 - list.length * 28)) + "px";
  document.body.appendChild(m);
  const off = (ev) => {
    if (m.contains(ev.target)) return;
    assetCloseMenu();
  };
  m._off = off;
  setTimeout(() => document.addEventListener("mousedown", off, true), 0);
  m.addEventListener("contextmenu", (ev) => {
    ev.preventDefault();
    assetCloseMenu();
  });
}
function assetCloseMenu() {
  document.querySelectorAll(".asset-lib-menu").forEach((el) => {
    if (el._off) document.removeEventListener("mousedown", el._off, true);
    el.remove();
  });
}

/* ── 主对话框外壳（manage / pick 同一份 DOM） ──────────────────────── */
function ensureAssetsDlg() {
  let host = document.getElementById("assetsDlg");
  if (host) return host;
  host = document.createElement("div");
  host.id = "assetsDlg";
  host.className = "mt-dialog asset-lib-dlg";
  host.tabIndex = -1;
  host.innerHTML =
    '<div class="mt-dialog-box asset-lib-box" role="dialog" aria-modal="true">' +
    '<div class="asset-lib-head">' +
    '<b id="assetLibTitle"></b>' +
    '<span class="asset-lib-rootpath" id="assetLibRootPath"></span>' +
    '<span class="asset-lib-spacer"></span>' +
    '<button type="button" class="mini" id="assetLibRootBtn"></button>' +
    '<button type="button" class="mini node-guide-x" id="assetLibClose">✕</button>' +
    "</div>" +
    '<div class="asset-lib-main">' +
    '<div class="asset-lib-side">' +
    '<div class="asset-lib-sidehead"><b id="assetLibCatsLab"></b>' +
    '<button type="button" class="mini" id="assetLibNewCatBtn"></button></div>' +
    '<div class="asset-lib-tree" id="assetLibTree"></div>' +
    "</div>" +
    '<div class="asset-lib-main-body">' +
    '<div class="asset-lib-toolbar" id="assetLibToolbar"></div>' +
    '<div class="asset-lib-cards" id="assetLibCards"></div>' +
    "</div>" +
    "</div>" +
    '<div class="asset-lib-foot" id="assetLibFoot"></div>' +
    "</div>";
  document.body.appendChild(host);
  host.querySelector("#assetLibClose").onclick = () => closeAssetLib();
  /* persistent：素材库带搜索与编辑，点 host 空白不关窗，只走 ✕ / Esc */
  host.addEventListener("keydown", (ev) => {
    if (ev.key !== "Escape") return;
    /* 二级框 / 确认框开着时 Esc 先归它们（#mtDialog 与二级框各自处理） */
    const up = document.getElementById("mtDialog");
    if (up && up.classList.contains("on")) return;
    if (document.getElementById("assetFormDlg")) return;
    if (document.querySelector(".asset-lib-menu")) {
      assetCloseMenu();
      return;
    }
    /* 素材设置框压在上面的话，Esc 先收它（本框留着） */
    if (assetSettingsOpen()) {
      closeAssetSettings();
      return;
    }
    ev.preventDefault();
    closeAssetLib();
  });
  host.addEventListener("contextmenu", (ev) => {
    if (!ev.target || !ev.target.closest || !ev.target.closest(".asset-lib-tree")) return;
    ev.preventDefault();
  });
  /* 外部文件拖入：库框主体与右栏卡片区（详情态＝追加到所选素材，卡片态＝新建素材）。
     里层落点（条目行 / 详情列表）各自的 .asset-set-rows / 行会先接管，这里用 skip 让开。 */
  assetWireFileDrop(host.querySelector(".asset-lib-main-body"), {
    holder: ASSET_LIB,
    target: assetDropLibTarget,
    catRel: () => ASSET_LIB.selCat,
    skip: (t) => !!t.closest("#assetLibCards"),
  });
  assetWireFileDrop(host.querySelector("#assetLibCards"), {
    holder: ASSET_LIB,
    target: assetDropLibTarget,
    catRel: () => ASSET_LIB.selCat,
    /* 卡片与详情条目列表各自有落点（追加到那份素材），空白处才归这一层 */
    skip: (t) => !!t.closest(".asset-set-rows") || !!t.closest(".asset-lib-card"),
  });
  return host;
}

function assetLibOpen() {
  const host = document.getElementById("assetsDlg");
  return !!(host && host.classList.contains("on"));
}

function closeAssetLib() {
  assetCloseMenu();
  /* 悬停浮层与它里面那只播放器不属于框内 DOM（挂在 body 上），关框要自己收 */
  assetPvDropHost();
  const host = document.getElementById("assetsDlg");
  if (host) host.classList.remove("on");
  ASSET_LIB.open = false;
  ASSET_LIB.mode = "manage";
  ASSET_LIB.onPick = null;
  /* 重排撤销栈只在库框这一次会话里有效：关框即清（不给「关掉再开还能撤上一轮」的错觉） */
  ASSET_LIB.orderUndo = null;
  ASSET_LIB.treeDrag = null;
  ASSET_LIB.backupNote = "";
  ASSET_LIB.msel = [];
  ASSET_LIB.mselAnchor = "";
}

/* 顶栏「素材库」入口：首次引导指定根目录 → 扫描 → 开框 */
async function openAssetsLibrary() {
  if (!assetsApiOk()) {
    toast(I18n.t("素材库不可用（本机存储接口未就绪）"), "err");
    return;
  }
  if (assetLibOpen()) closeAssetLib();
  const root = await assetEnsureRoot();
  if (!root) return;
  if (!(await assetRescan())) return;
  ASSET_LIB.mode = "manage";
  ASSET_LIB.onPick = null;
  if (!assetCatExists(ASSET_LIB.selCat)) ASSET_LIB.selCat = "";
  /* 左树默认展开：当前分类 ＋ 所选素材所在分类（选中素材时一眼看见它在哪一层） */
  ASSET_LIB.expanded[String(ASSET_LIB.selCat || "")] = true;
  const selA = ASSET_LIB.selAssetId ? assetSummaryById(ASSET_LIB.selAssetId) : null;
  if (selA) ASSET_LIB.expanded[String(selA.catRel || "")] = true;
  ASSET_LIB.open = true;
  ensureAssetsDlg().classList.add("on");
  paintAssetLib();
}

/* 素材节点「绑定」用的选择器：同一份左右栏，选完回调（T4 复用，不抄第二份目录树） */
async function openAssetPicker(opts) {
  opts = opts || {};
  if (!assetsApiOk()) {
    toast(I18n.t("素材库不可用（本机存储接口未就绪）"), "err");
    return;
  }
  const root = await assetEnsureRoot();
  if (!root) return;
  if (!(await assetRescan())) return;
  ASSET_LIB.mode = "pick";
  ASSET_LIB.onPick = typeof opts.onPick === "function" ? opts.onPick : null;
  if (!assetCatExists(ASSET_LIB.selCat)) ASSET_LIB.selCat = "";
  /* 选择器永远从分类卡片视图开始：详情页那四项动作里没有「绑定」（绑定只从卡片 / 左树点）
     —— 留着上一次的 selAssetId 会开出一个没有绑定入口的页面 */
  ASSET_LIB.selAssetId = "";
  ASSET_LIB.expanded[String(ASSET_LIB.selCat || "")] = true;
  ASSET_LIB.open = true;
  ensureAssetsDlg().classList.add("on");
  paintAssetLib();
}

function assetCatExists(rel) {
  if (!rel) return true; // ""＝根目录，恒存在
  return (ASSET_LIB.scan.categories || []).some((c) => c.rel === rel);
}

/* 展示名：分类 rel 路径 → 「A / B」（左侧菜单与卡片副标题共用） */
function assetParentOfRel(rel) {
  const r = String(rel || "");
  const i = r.lastIndexOf("/");
  return i < 0 ? "" : r.slice(0, i);
}

function assetBaseName(rel) {
  const r = String(rel || "");
  const i = r.lastIndexOf("/");
  return i < 0 ? r : r.slice(i + 1);
}

function assetCatLabel(rel) {
  const r = String(rel || "");
  return r ? r.split("/").join(" / ") : I18n.t("根目录");
}

/* 某分类下的直接素材，按界面顺序清单排（清单里没有的追加到末尾，再按更新时间倒序）。
   拖动重排 / 撤销 / 外部新建都走这一份，左树与右栏卡片才会是同一个先后。 */
function assetsInCat(rel) {
  const r = String(rel || "");
  const list = (ASSET_LIB.scan.assets || []).filter(
    (a) => String(a.catRel || "") === r,
  );
  const ord = ((ASSET_LIB.order && ASSET_LIB.order.assets) || {})[r] || [];
  const idx = new Map(ord.map((id, i) => [String(id), i]));
  const at = (a) => (idx.has(String(a.id)) ? idx.get(String(a.id)) : 1e9);
  return list.sort(
    (a, b) =>
      at(a) - at(b) ||
      (Number(b.updatedAt || b.createdAt) || 0) - (Number(a.updatedAt || a.createdAt) || 0),
  );
}

/* 分类按父级分组并按界面顺序排好（同一个父级一份表）。
   返回 Map<父 rel, 子分类[]>：父级内部按清单排，清单里没有的追加到末尾再按名字排。 */
function assetCatGroups(order) {
  const ord = order || ASSET_LIB.order || { cats: {}, assets: {} };
  const byParent = new Map();
  for (const c of ASSET_LIB.scan.categories || []) {
    const rel = String(c.rel || "");
    const p = assetParentOfRel(rel);
    if (!byParent.has(p)) byParent.set(p, []);
    byParent.get(p).push(c);
  }
  for (const [p, list] of byParent) {
    const names = ((ord.cats || {})[p] || []).map(String);
    const idx = new Map(names.map((n, i) => [n, i]));
    const at = (c) => (idx.has(String(c.name)) ? idx.get(String(c.name)) : 1e9);
    list.sort((a, b) => {
      const d = at(a) - at(b);
      if (d) return d;
      const x = String(a.name || "").toLowerCase();
      const y = String(b.name || "").toLowerCase();
      return x < y ? -1 : x > y ? 1 : 0;
    });
  }
  return byParent;
}

/* ── 绘制 ─────────────────────────────────────────────────────────── */
function paintAssetLib() {
  const host = document.getElementById("assetsDlg");
  if (!host) return;
  const pick = ASSET_LIB.mode === "pick";
  host.querySelector("#assetLibTitle").textContent = pick
    ? I18n.t("绑定素材库内容")
    : I18n.t("素材库");
  const rp = host.querySelector("#assetLibRootPath");
  rp.textContent = ASSET_LIB.root || "";
  rp.title = I18n.t("素材库根目录（在资源管理器里也可直接整理）");
  const rootBtn = host.querySelector("#assetLibRootBtn");
  rootBtn.textContent = I18n.t("更改根目录…");
  rootBtn.title = I18n.t("更换后内容会重新扫描，失联的素材节点需手动重新绑定");
  /* 选择器模式下不给改根目录：那会让正在进行的绑定半途换库，容易误操作 */
  rootBtn.style.display = pick ? "none" : "";
  rootBtn.onclick = async () => {
    if (await assetChangeRoot()) paintAssetLib();
  };
  host.querySelector("#assetLibCatsLab").textContent = I18n.t("分类");
  const newCat = host.querySelector("#assetLibNewCatBtn");
  newCat.textContent = "＋ " + I18n.t("新建文件夹");
  newCat.title = I18n.t("在当前选中的分类下新建文件夹（右键分类可重命名 / 删除）");
  newCat.onclick = () => assetMakeCategory(ASSET_LIB.selCat);
  paintAssetTree(host.querySelector("#assetLibTree"));
  paintAssetToolbar(host.querySelector("#assetLibToolbar"));
  /* 右栏：选中了素材 → 它的内容详情；否则维持分类卡片视图。
     pick 模式（绑定选择器）永远走卡片 —— 详情页的动作里没有「绑定」。 */
  const cardsHost = host.querySelector("#assetLibCards");
  const sel =
    ASSET_LIB.mode === "manage" && ASSET_LIB.selAssetId
      ? assetSummaryById(ASSET_LIB.selAssetId)
      : null;
  /* 详情态给 #assetLibCards 加 is-detail：切掉卡片网格（含 minmax(258px) 那一列），
     让详情独占右栏宽度；回到卡片视图时移除该类，网格规则照旧生效。 */
  if (sel) {
    cardsHost.classList.add("is-detail");
    paintAssetDetail(cardsHost, sel);
  } else {
    cardsHost.classList.remove("is-detail");
    if (ASSET_LIB.selAssetId) ASSET_LIB.selAssetId = ""; // 素材没了（被删 / 换了根目录）→ 回落卡片
    paintAssetCards(cardsHost);
  }
  paintAssetFoot(host.querySelector("#assetLibFoot"));
}

/* 左树：分类行（可展开 ▸/▾）＋ 展开后挂在它下面的素材行（一体树）。
   先后顺序＝界面顺序清单（ASSET_LIB.order）：分类按「父级 → 子名列表」、素材按「分类 → id 列表」，
   清单里没有的追加到末尾（分类按名字、素材按更新时间）—— 用户没拖过的库与以前一模一样。
   拖动：行的上下半格＝插到前后（画插入线），分类行中间＝移进该分类；
   「全部素材（根目录）」整行＝移到根目录；多选（Ctrl 加选 / Shift 连选）整批一起走。
   点分类＝选中该分类（右栏卡片），点素材＝选中它（右栏详情，多选时右栏跟最后点的那一项）。 */
const ASSET_TREE_MIME = "application/x-mtnode-asset-tree";

/* 左树的行模型（显示顺序）：根行 + 分类行 + 展开分类下的素材行 */
function assetTreeRows() {
  const rows = [];
  const groups = assetCatGroups();
  const isOpen = (rel) => !!ASSET_LIB.expanded[String(rel || "")];
  const pushAssets = (catRel, depth) => {
    for (const a of assetsInCat(catRel)) {
      rows.push({
        kind: "asset",
        key: String(a.id || ""),
        parentRel: String(catRel || ""),
        asset: a,
        depth: depth,
      });
    }
  };
  const rootCount = (ASSET_LIB.scan.assets || []).filter(
    (a) => !String(a.catRel || ""),
  ).length;
  rows.push({
    kind: "cat",
    key: "",
    parentRel: "",
    root: true,
    depth: 0,
    name: I18n.t("全部素材（根目录）"),
    count: rootCount,
  });
  if (isOpen("")) pushAssets("", 1);
  const walk = (parent, depth) => {
    for (const c of groups.get(parent) || []) {
      const rel = String(c.rel || "");
      rows.push({
        kind: "cat",
        key: rel,
        parentRel: parent,
        depth: depth,
        name: c.name,
        count: Number(c.assetCount) || 0,
      });
      if (!isOpen(rel)) continue;
      pushAssets(rel, depth + 1);
      walk(rel, depth + 1);
    }
  };
  walk("", 0);
  return rows;
}

function assetMsKey(kind, key) {
  return String(kind) + ":" + String(key == null ? "" : key);
}

function assetMsSplit(k) {
  const s = String(k || "");
  const i = s.indexOf(":");
  return i < 0 ? ["", ""] : [s.slice(0, i), s.slice(i + 1)];
}

function assetMsHas(row) {
  if (row.root) return false;
  return (ASSET_LIB.msel || []).indexOf(assetMsKey(row.kind, row.key)) >= 0;
}

/* 多选的「同父级 + 同类型」判定：分类看父 rel，素材看所属分类 */
function assetMsScopeOk(kind, parentRel) {
  return (ASSET_LIB.msel || []).every((k) => {
    const [kd, ky] = assetMsSplit(k);
    if (kd !== kind) return false;
    if (kind === "cat") return assetParentOfRel(ky) === String(parentRel || "");
    const a = assetSummaryById(ky);
    return !!a && String(a.catRel || "") === String(parentRel || "");
  });
}

/** 已选中的同父级同类型 key（按显示序）——拖动只搬这一批 */
function assetMsItems(kind, parentRel) {
  const out = [];
  for (const k of ASSET_LIB.msel || []) {
    const [kd, ky] = assetMsSplit(k);
    if (kd !== kind) continue;
    if (kind === "cat") {
      if (assetParentOfRel(ky) !== String(parentRel || "")) continue;
    } else {
      const a = assetSummaryById(ky);
      if (!a || String(a.catRel || "") !== String(parentRel || "")) continue;
    }
    out.push(ky);
  }
  const rank = new Map(assetTreeRows().map((r, i) => [assetMsKey(r.kind, r.key), i]));
  out.sort(
    (a, b) =>
      Number(rank.get(assetMsKey(kind, a)) || 0) - Number(rank.get(assetMsKey(kind, b)) || 0),
  );
  return out;
}

/** 右栏跟着「最后点的那一项」走 */
function assetTreeFocus(row) {
  if (row.kind === "cat") {
    ASSET_LIB.selCat = String(row.key || "");
    ASSET_LIB.selAssetId = "";
    ASSET_LIB.expanded[String(row.key || "")] = true;
  } else {
    ASSET_LIB.selAssetId = String(row.key || "");
    ASSET_LIB.selCat = String(row.parentRel || "");
  }
}

/* Ctrl 加选 / Shift 连选：范围只在同一个父级（连选时）或同一组里成立 */
function assetTreeSelect(row, ev) {
  const key = assetMsKey(row.kind, row.key);
  const anchor = String(ASSET_LIB.mselAnchor || "");
  if (ev && ev.shiftKey && anchor) {
    const [akind, akey] = assetMsSplit(anchor);
    const rows = assetTreeRows().filter((r) => r.kind === row.kind && !r.root);
    const aRow = rows.find((r) => String(r.key) === akey);
    const bRow = rows.find((r) => String(r.key) === String(row.key));
    if (akind === row.kind && aRow && bRow && aRow.parentRel === bRow.parentRel) {
      const i = rows.indexOf(aRow);
      const j = rows.indexOf(bRow);
      ASSET_LIB.msel = rows
        .slice(Math.min(i, j), Math.max(i, j) + 1)
        .map((r) => assetMsKey(r.kind, r.key));
      assetTreeFocus(row);
      return;
    }
  }
  if (!assetMsScopeOk(row.kind, row.parentRel)) ASSET_LIB.msel = [key];
  else if ((ASSET_LIB.msel || []).indexOf(key) >= 0)
    ASSET_LIB.msel = ASSET_LIB.msel.filter((k) => k !== key);
  else ASSET_LIB.msel = (ASSET_LIB.msel || []).concat([key]);
  ASSET_LIB.mselAnchor = key;
  assetTreeFocus(row);
}

/* 落点区域：上 28% / 下 28% ＝ 前后插入，中间 ＝ 移进该分类（分类行才分三段） */
function assetTreeDropZone(el, ev, dragKind, row) {
  if (!dragKind || !row) return "";
  const rect = el.getBoundingClientRect();
  const h = Math.max(1, rect.height);
  const y = Number(ev.clientY) - rect.top;
  if (row.root) return "into"; // 「全部素材（根目录）」整行都是「移到根目录」
  if (dragKind === "cat") {
    if (row.kind !== "cat") return ""; // 分类不能落进素材行
    if (y < h * 0.28) return "before";
    if (y > h * 0.72) return "after";
    return "into";
  }
  if (dragKind === "asset") {
    if (row.kind === "asset") return y < h / 2 ? "before" : "after";
    return "into"; // 拖到分类行上＝放进该分类（素材不存在「分类与分类之间」的位置）
  }
  return "";
}

function assetTreeDropPaint(el, zone) {
  const host = document.getElementById("assetLibTree");
  if (host) {
    const hot = host.querySelectorAll(
      ".asset-tree-drop-before,.asset-tree-drop-after,.asset-tree-drop-into",
    );
    for (const x of hot)
      x.classList.remove(
        "asset-tree-drop-before",
        "asset-tree-drop-after",
        "asset-tree-drop-into",
      );
  }
  if (zone && el) el.classList.add("asset-tree-drop-" + zone);
}

function assetWireTreeDrag(el, row) {
  if (ASSET_LIB.mode === "pick") return; // 选择器里的左树只读
  if (row.root) return; // 根行是落点，不是拖动源
  el.draggable = true;
  el.addEventListener("dragstart", (ev) => {
    if (ASSET_LIB.busy) {
      ev.preventDefault();
      return;
    }
    let items = assetMsItems(row.kind, row.parentRel);
    if (items.indexOf(String(row.key)) < 0) {
      /* 拖的是没选中的行：以它为唯一选中项（不重画，免得把拖动源节点换掉） */
      items = [String(row.key)];
      ASSET_LIB.msel = [assetMsKey(row.kind, row.key)];
      ASSET_LIB.mselAnchor = ASSET_LIB.msel[0];
    }
    ASSET_LIB.treeDrag = { kind: row.kind, items: items, parentRel: row.parentRel };
    el.classList.add("asset-tree-dragging");
    if (ev.dataTransfer) {
      ev.dataTransfer.effectAllowed = "move";
      try {
        ev.dataTransfer.setData(ASSET_TREE_MIME, row.kind);
      } catch (_) {}
      try {
        ev.dataTransfer.setData("text/plain", "");
      } catch (_) {}
    }
  });
  el.addEventListener("dragend", () => {
    ASSET_LIB.treeDrag = null;
    el.classList.remove("asset-tree-dragging");
    assetTreeDropPaint(null, "");
  });
}

function assetWireTreeDrop(el, row) {
  if (ASSET_LIB.mode === "pick") return;
  el.addEventListener("dragover", (ev) => {
    const d = ASSET_LIB.treeDrag;
    if (!d || ASSET_LIB.busy) return;
    const zone = assetTreeDropZone(el, ev, d.kind, row);
    if (!zone) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
    assetTreeDropPaint(el, zone);
  });
  el.addEventListener("dragleave", (ev) => {
    if (ev.relatedTarget && el.contains && el.contains(ev.relatedTarget)) return;
    el.classList.remove(
      "asset-tree-drop-before",
      "asset-tree-drop-after",
      "asset-tree-drop-into",
    );
  });
  el.addEventListener("drop", (ev) => {
    const d = ASSET_LIB.treeDrag;
    if (!d || ASSET_LIB.busy) return;
    const zone = assetTreeDropZone(el, ev, d.kind, row);
    assetTreeDropPaint(null, "");
    if (!zone) return; // 不放：交给别的落点（外部文件那条路本来就不认这种拖动）
    ev.preventDefault();
    ev.stopPropagation();
    ASSET_LIB.treeDrag = null;
    assetTreeApplyDrop({
      kind: d.kind,
      items: d.items.slice(),
      srcParent: d.parentRel,
      target: { kind: row.kind, key: row.key, parentRel: row.parentRel, root: !!row.root },
      zone: zone,
    });
  });
}

function paintAssetTree(host) {
  if (!host) return;
  host.innerHTML = "";
  const rows = assetTreeRows();
  const isOpen = (rel) => !!ASSET_LIB.expanded[String(rel || "")];
  const rowEl = (row) => {
    const sel = assetMsHas(row);
    if (row.kind === "cat") {
      const on =
        String(ASSET_LIB.selCat || "") === String(row.key || "") && !ASSET_LIB.selAssetId;
      const cat = assetEl("div", "asset-lib-catrow" + (on ? " on" : "") + (sel ? " sel" : ""));
      cat.style.paddingLeft = 8 + row.depth * 14 + "px";
      /* 右键目标：根行 rel 为空串（属性存在即「是分类行」，值可空） */
      cat.dataset.assetCat = String(row.key || "");
      cat.dataset.assetCatName = String(row.name || "");
      /* ▸/▾ 只管展开 / 收起，不冒泡到「选中这个分类」 */
      const open = isOpen(row.key);
      const caret = assetEl("span", "asset-lib-caret", open ? "▾" : "▸");
      caret.title = open ? I18n.t("收起分类") : I18n.t("展开分类");
      caret.onclick = (ev) => {
        ev.stopPropagation();
        if (open) delete ASSET_LIB.expanded[String(row.key || "")];
        else ASSET_LIB.expanded[String(row.key || "")] = true;
        paintAssetLib();
      };
      cat.appendChild(caret);
      cat.appendChild(assetEl("span", "asset-lib-catname", row.name));
      cat.appendChild(assetEl("span", "asset-lib-catchip", String(row.count)));
      cat.title = row.root
        ? I18n.t("整个素材库的根目录（把分类 / 素材拖到这一行＝移到根目录）")
        : assetCatLabel(row.key);
      cat.onclick = (ev) => {
        if (ASSET_LIB.mode === "pick" || !(ev.ctrlKey || ev.metaKey || ev.shiftKey) || row.root) {
          ASSET_LIB.msel = [];
          ASSET_LIB.mselAnchor = row.root ? "" : assetMsKey("cat", row.key);
          ASSET_LIB.selCat = String(row.key || "");
          ASSET_LIB.selAssetId = "";
          ASSET_LIB.expanded[String(row.key || "")] = true; // 点分类顺手展开，直接看见里面的素材
          paintAssetLib();
          return;
        }
        assetTreeSelect(row, ev);
        paintAssetLib();
      };
      /* 右键菜单不挂在这一行上（见 assetTreeCtxMenu）：以前每个分类行各自挂
         oncontextmenu，行被重画 / 换掉一次就丢掉菜单 —— 子目录行（每次展开父级都要
         重建）尤其容易踩到，就是「子目录右键无效」的来路。整棵树只留一个委托处理器。 */
      /* 外部文件拖到分类行＝在这个分类下新建素材（不是追加到某个已有素材） */
      assetWireFileDrop(cat, { holder: ASSET_LIB, catRel: String(row.key || "") });
      assetWireTreeDrag(cat, row);
      assetWireTreeDrop(cat, row);
      return cat;
    }
    const a = row.asset;
    const on = String(ASSET_LIB.selAssetId || "") === String(row.key || "");
    const ar = assetEl("div", "asset-lib-assetrow" + (on ? " on" : "") + (sel ? " sel" : ""));
    ar.style.paddingLeft = 8 + row.depth * 14 + "px";
    /* 右键目标：素材行以前完全没有右键菜单（只有分类行有），左树里点素材右键＝没反应 */
    ar.dataset.assetId = String(row.key || "");
    ar.appendChild(assetEl("span", "asset-lib-assetname", a.displayName || a.folder || ""));
    /* 类型徽标：文本 / 图像 / 音频 / 视频 / 混合 —— 左树里先看这个再点进去 */
    ar.appendChild(assetKindChip(a));
    ar.appendChild(assetEl("span", "asset-lib-catchip", String(Number(a.itemCount) || 0)));
    ar.title =
      assetItemsSummary(a) +
      "\n" +
      I18n.t("文件夹：") +
      (a.rel || "") +
      "\n" +
      I18n.t("点击查看内容（可编辑 / 更换）");
    ar.onclick = (ev) => {
      /* 选择器里点素材＝直接绑定（与卡片上「绑定这个素材」同一结果） */
      if (ASSET_LIB.mode === "pick") return assetPickAndBind(a);
      if (ev.ctrlKey || ev.metaKey || ev.shiftKey) {
        assetTreeSelect(row, ev);
        paintAssetLib();
        return;
      }
      ASSET_LIB.msel = [];
      ASSET_LIB.mselAnchor = assetMsKey("asset", row.key);
      ASSET_LIB.selAssetId = String(row.key || "");
      ASSET_LIB.selCat = String(a.catRel || "");
      ASSET_LIB.expanded[String(a.catRel || "")] = true;
      paintAssetLib();
    };
    /* 外部文件拖到素材行＝追加成这份素材的内容条目（拖放落点反馈见 assetWireFileDrop） */
    assetWireFileDrop(ar, { holder: ASSET_LIB, target: () => a });
    assetWireTreeDrag(ar, row);
    assetWireTreeDrop(ar, row);
    return ar;
  };
  /* 整棵树一个委托右键处理器（行被重画多少次都不会丢） */
  if (!host.__assetCtxWired) {
    host.__assetCtxWired = true;
    host.addEventListener("contextmenu", assetTreeCtxMenu);
  }
  for (const row of rows) host.appendChild(rowEl(row));
  if (!(ASSET_LIB.scan.categories || []).length) {
    const tip = assetEl(
      "div",
      "asset-lib-treepi",
      I18n.t("还没有分类：点上方「＋ 新建文件夹」，或直接在资源管理器里建目录。"),
    );
    host.appendChild(tip);
  }
}

/* 左树右键：一个委托处理器把「分类行 / 素材行」一起收进来。
   行的身份只认 data 属性（data-asset-cat / data-asset-id），不看元素类型 ——
   行里还有箭头、名字、徽标几颗子元素，右键落在谁身上都算这一行。
   分类行以前是逐行挂 oncontextmenu，子目录行（每次展开父级都要重建）重画一次就丢菜单；
   素材行则压根没有菜单。两处都在这里收口。 */
function assetTreeCtxMenu(ev) {
  const t =
    ev.target && ev.target.closest
      ? ev.target.closest("[data-asset-cat],[data-asset-id]")
      : null;
  if (!t) return;
  ev.preventDefault();
  ev.stopPropagation();
  const catRel = t.getAttribute("data-asset-cat");
  if (catRel !== null) {
    assetCatMenu(
      ev.clientX,
      ev.clientY,
      catRel,
      t.getAttribute("data-asset-cat-name") || assetBaseName(catRel),
    );
    return;
  }
  const a = assetSummaryById(t.getAttribute("data-asset-id"));
  if (a) assetRowMenu(ev.clientX, ev.clientY, a);
}

/* 左树素材行的右键（与右栏卡片菜单同一份动作；选择器里只留「绑定这个素材」） */
function assetRowMenu(x, y, a) {
  if (!a) return;
  if (ASSET_LIB.mode === "pick") {
    assetMenu(x, y, [{ label: I18n.t("绑定这个素材"), run: () => assetPickAndBind(a) }]);
    return;
  }
  assetMenu(x, y, [
    {
      label: I18n.t("设置…"),
      run: () => {
        if (typeof openAssetSettings === "function") openAssetSettings(a);
        else toast(I18n.t("素材设置界面尚未就绪"), "warn");
      },
    },
    { label: I18n.t("插入到画布"), run: () => assetInsertToCanvas(a) },
    { label: I18n.t("移动到分类…"), run: () => assetMoveAsset(a) },
    { label: I18n.t("重新命名（文件夹）"), run: () => assetRenameAssetFolder(a) },
    { label: I18n.t("删除素材"), danger: true, run: () => assetDeleteAsset(a) },
  ]);
}

/* ── 顺序写盘：拖动 / 菜单上移下移 / 撤销共用这一份 ─────────────────── */

/* 取某一级当前的显示序并「固化」进清单（第一次拖动就把整级顺序定下来，
   免得半份清单让新目录插到用户没预期的位置） */
function assetOrderCatsOf(parentRel) {
  const p = String(parentRel || "");
  const names = (assetCatGroups().get(p) || []).map((c) => String(c.name));
  ASSET_LIB.order = ASSET_LIB.order || { cats: {}, assets: {} };
  ASSET_LIB.order.cats = ASSET_LIB.order.cats || {};
  ASSET_LIB.order.cats[p] = names;
  return ASSET_LIB.order.cats[p];
}

function assetOrderAssetsOf(catRel) {
  const c = String(catRel || "");
  const ids = assetsInCat(c).map((a) => String(a.id || ""));
  ASSET_LIB.order = ASSET_LIB.order || { cats: {}, assets: {} };
  ASSET_LIB.order.assets = ASSET_LIB.order.assets || {};
  ASSET_LIB.order.assets[c] = ids;
  return ASSET_LIB.order.assets[c];
}

/* rel 换前缀：目录挪走后，清单里以 rel 当键的部分（分类的父级 / 素材的所属分类）跟着改 */
function assetRelMap(moves) {
  return (rel) => {
    const r = String(rel || "");
    for (const m of moves || []) {
      if (!m.fromRel || !m.toRel) continue;
      if (r === m.fromRel) return m.toRel;
      if (r.startsWith(m.fromRel + "/")) return m.toRel + r.slice(m.fromRel.length);
    }
    return r;
  };
}

function assetOrderReKey(order, moves) {
  if (!order || !moves || !moves.length) return order;
  const map = assetRelMap(moves);
  const cats = {};
  for (const k of Object.keys(order.cats || {})) cats[map(k)] = (order.cats[k] || []).slice();
  const assets = {};
  for (const k of Object.keys(order.assets || {})) assets[map(k)] = (order.assets[k] || []).slice();
  order.cats = cats;
  order.assets = assets;
  return order;
}

/* 移动后选中态跟着走（分类 rel 换了，素材按 id 不变） */
function assetTreeFollow(moves) {
  if (!moves || !moves.length) return;
  const map = assetRelMap(moves);
  ASSET_LIB.selCat = map(ASSET_LIB.selCat);
  ASSET_LIB.msel = (ASSET_LIB.msel || []).map((k) => {
    const [kd, ky] = assetMsSplit(k);
    return kd === "cat" ? assetMsKey("cat", map(ky)) : k;
  });
  const [ak, av] = assetMsSplit(ASSET_LIB.mselAnchor || "");
  if (ak === "cat") ASSET_LIB.mselAnchor = assetMsKey("cat", map(av));
}

/* 一次拖动（含整批）＝一次落盘、一步撤销：
   先把源 / 目标两级清单按当前显示序补齐，再挪磁盘目录，最后整份写回清单。 */
async function assetTreeApplyDrop(p) {
  if (!p || !Array.isArray(p.items) || !p.items.length || ASSET_LIB.busy) return false;
  if (!p.zone || ASSET_LIB.mode === "pick") return false;
  const before = assetOrderSnapshot();
  const moves = [];
  const failed = [];
  const cats = p.kind === "cat";
  const srcParent = String(p.srcParent || "");
  /* 目标父级：into ＝ 目标分类本身；before/after ＝ 目标所在的那一级 */
  const destParent =
    p.zone === "into" ? String((p.target && p.target.key) || "") : String((p.target && p.target.parentRel) || "");
  /* 素材拖到「自己本来就属于的那个分类」＝什么都没变：不写盘、不占一步撤销 */
  if (!cats && p.zone === "into" && destParent === srcParent) return false;
  if (cats) {
    for (const r of p.items) {
      if (destParent === String(r) || String(destParent).startsWith(String(r) + "/")) return false; // 不能拖进自己的子孙
    }
    if (p.zone !== "into" && p.items.indexOf(String((p.target && p.target.key) || "")) >= 0) return false;
  }
  const say = (msg, kind) => {
    if (!p.silent) toast(msg, kind);
  };
  ASSET_LIB.busy = true;
  try {
    /* 源 / 目标同级清单（同一级只补一份） */
    const srcList = cats ? assetOrderCatsOf(srcParent) : assetOrderAssetsOf(srcParent);
    const destList =
      srcParent === destParent
        ? srcList.slice()
        : cats
          ? assetOrderCatsOf(destParent)
          : assetOrderAssetsOf(destParent);
    const removeVals = p.items.map((k) => (cats ? assetBaseName(k) : String(k)));
    const rest = destList.filter((v) => removeVals.indexOf(v) < 0);
    let at = rest.length;
    if (p.zone !== "into") {
      const tv = cats ? assetBaseName(String((p.target && p.target.key) || "")) : String((p.target && p.target.key) || "");
      const i = rest.indexOf(tv);
      if (i >= 0) at = p.zone === "before" ? i : i + 1;
    }
    /* 挪磁盘（同名自动加后缀是既有口径：整批不会因为一个重名整批失败） */
    const newVals = [];
    for (const k of p.items) {
      if (cats) {
        const rel = String(k || "");
        const nm = assetBaseName(rel);
        const r = await window.api.assetsRename(rel, nm, destParent);
        if (!r || !r.ok) {
          failed.push(nm + "：" + ((r && r.error) || ""));
          continue;
        }
        const toRel = String(r.rel || "");
        /* 同级重排时目录其实没挪（rel 不变）：只进顺序清单，不进「要挪回去」的清单 */
        if (toRel !== rel)
          moves.push({ fromRel: rel, toRel: toRel, fromParent: srcParent, fromName: nm });
        newVals.push(String(r.name || assetBaseName(toRel)));
      } else {
        const a = assetSummaryById(k);
        if (!a) {
          failed.push(String(k));
          continue;
        }
        const nm = String(a.folder || a.displayName || "");
        const r = await window.api.assetsRename(a.rel, nm, destParent);
        if (!r || !r.ok) {
          failed.push((a.displayName || nm) + "：" + ((r && r.error) || ""));
          continue;
        }
        if (String(r.rel || "") !== String(a.rel || ""))
          moves.push({
            fromRel: String(a.rel || ""),
            toRel: String(r.rel || ""),
            fromParent: srcParent,
            fromName: nm,
            assetId: String(a.id || ""),
          });
        newVals.push(String(a.id || ""));
      }
    }
    if (!newVals.length) {
      ASSET_LIB.order = before;
      paintAssetLib();
      say(I18n.t("移动失败：") + (failed[0] || ""), "err");
      return false;
    }
    assetOrderReKey(ASSET_LIB.order, moves);
    const keys = cats ? ASSET_LIB.order.cats : ASSET_LIB.order.assets;
    const dst = (keys[destParent] || destList).filter((v) => removeVals.indexOf(v) < 0);
    dst.splice(Math.max(0, Math.min(at, dst.length)), 0, ...newVals);
    keys[destParent] = dst;
    if (srcParent !== destParent) {
      const src = keys[srcParent] || srcList;
      keys[srcParent] = src.filter((v) => removeVals.indexOf(v) < 0);
    }
    await assetOrderSave(ASSET_LIB.order);
    await assetRescan(); // 拿真实的 rel / 名称 / 计数
    assetTreeFollow(moves);
    ASSET_LIB.orderUndo = { order: before, moves: moves };
    paintAssetLib();
    if (failed.length) say(I18n.t("移动失败：") + failed[0], "err");
    else {
      const n = newVals.length;
      say(
        n > 1
          ? I18n.t("已移动 {n} 项（Ctrl+Z 可撤销）", { n: n })
          : p.zone === "into"
            ? I18n.t("已移动（Ctrl+Z 可撤销）")
            : I18n.t("已调整顺序（Ctrl+Z 可撤销）"),
        "ok",
      );
    }
    return true;
  } catch (e) {
    ASSET_LIB.order = before;
    paintAssetLib();
    say(I18n.t("移动失败：") + String((e && e.message) || e), "err");
    return false;
  } finally {
    ASSET_LIB.busy = false;
  }
}

/* 右键「上移 / 下移」：同父级的纯顺序调整（不挪磁盘，只改清单） */
async function assetNudgeOrder(kind, key, delta) {
  if (ASSET_LIB.busy || ASSET_LIB.mode === "pick") return;
  const d = Number(delta) < 0 ? -1 : 1;
  const before = assetOrderSnapshot();
  let list = null;
  let slot = "";
  if (kind === "cat") {
    const parent = assetParentOfRel(key);
    list = assetOrderCatsOf(parent);
    slot = assetBaseName(key);
  } else {
    const a = assetSummaryById(key);
    if (!a) return;
    list = assetOrderAssetsOf(String(a.catRel || ""));
    slot = String(a.id || "");
  }
  const i = list.indexOf(slot);
  const j = i + d;
  if (i < 0 || j < 0 || j >= list.length) return;
  list.splice(j, 0, list.splice(i, 1)[0]);
  ASSET_LIB.busy = true;
  try {
    const r = await assetOrderSave(ASSET_LIB.order);
    if (r && r.ok && !r.error) {
      ASSET_LIB.orderUndo = { order: before, moves: [] };
      toast(I18n.t("已调整顺序（Ctrl+Z 可撤销）"), "ok");
    } else {
      ASSET_LIB.order = before;
      toast(I18n.t("调整顺序失败：") + ((r && r.error) || ""), "err");
    }
  } finally {
    ASSET_LIB.busy = false;
    paintAssetLib();
  }
}

/* 撤销上一次重排（含整批）：顺序回原样，层级移动把目录也挪回去（严格不顺延改名）。
   回滚撞车（目标已存在 / 原目录没了）→ 明说「无法回滚」，保持现状，不自动改名、不静默跳过。 */
async function assetUndoTreeOrder() {
  const u = ASSET_LIB.orderUndo;
  if (!u || ASSET_LIB.busy) return false;
  ASSET_LIB.busy = true;
  ASSET_LIB.orderUndo = null; // 只撤一步
  try {
    const failed = [];
    for (const m of (u.moves || []).slice().reverse()) {
      if (!m.toRel) continue;
      const r = await window.api.assetsRename(m.toRel, m.fromName, m.fromParent, true);
      if (!r || !r.ok) failed.push((m.fromName || m.toRel) + "：" + ((r && r.error) || ""));
    }
    if (failed.length) {
      await assetRescan();
      paintAssetLib();
      toast(I18n.t("无法回滚：目标已存在或原目录已改过，已保持现状。") + failed[0], "err");
      return false;
    }
    ASSET_LIB.order = assetNormOrder(u.order);
    await assetOrderSave(ASSET_LIB.order);
    await assetRescan();
    ASSET_LIB.msel = [];
    ASSET_LIB.mselAnchor = "";
    paintAssetLib();
    toast(I18n.t("已撤销上一次重排"), "ok");
    return true;
  } catch (e) {
    toast(I18n.t("撤销失败：") + String((e && e.message) || e), "err");
    return false;
  } finally {
    ASSET_LIB.busy = false;
  }
}

/* 库框开着时 Ctrl+Z 只撤「重排」：栈空就什么都不做 ——
   绝不回落到画布撤销（用户看到的是素材库，不能撤销背后画布上的东西）。 */
let _assetUndoKeyWired = false;
function assetWireUndoKey() {
  if (_assetUndoKeyWired) return;
  _assetUndoKeyWired = true;
  window.addEventListener(
    "keydown",
    (ev) => {
      if (!ASSET_LIB.open) return;
      if (!(ev.ctrlKey || ev.metaKey) || ev.altKey || ev.shiftKey) return;
      if (String(ev.key || "").toLowerCase() !== "z") return;
      const t = ev.target;
      const tag = String((t && t.tagName) || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      if (t && t.isContentEditable) return;
      ev.preventDefault();
      ev.stopPropagation();
      if (ASSET_LIB.orderUndo) assetUndoTreeOrder();
    },
    true,
  );
}
assetWireUndoKey();

/* pick 模式（素材节点「绑定」选择器）：选中一个素材即回调并收框 */
function assetPickAndBind(a) {
  const cb = ASSET_LIB.onPick;
  closeAssetLib();
  if (cb) {
    try {
      cb(a);
    } catch (_) {}
  }
}

function paintAssetToolbar(host) {
  if (!host) return;
  host.innerHTML = "";
  const pick = ASSET_LIB.mode === "pick";
  const lab = assetEl(
    "span",
    "asset-lib-catlab",
    I18n.t("当前位置：") + assetCatLabel(ASSET_LIB.selCat),
  );
  host.appendChild(lab);
  host.appendChild(assetEl("span", "asset-lib-spacer"));
  const refresh = assetBtn(I18n.t("刷新"), null, I18n.t("重新扫描素材库目录"));
  refresh.onclick = async () => {
    if (ASSET_LIB.busy) return;
    ASSET_LIB.busy = true;
    try {
      if (await assetRescan()) paintAssetLib();
    } finally {
      ASSET_LIB.busy = false;
    }
  };
  if (!pick) {
    const nb = assetBtn(I18n.t("新建素材"), "primary", I18n.t("在当前分类下新建一个素材"));
    nb.onclick = () => assetCreateAsset();
    const ub = assetBtn(
      I18n.t("上传为新素材"),
      null,
      I18n.t("选择一个本机文件夹 → 按文件类型自动变成当前分类下的新素材（内容复制入库）"),
    );
    ub.onclick = () => assetUploadAsAsset();
    const bk = assetBtn(
      I18n.t("备份…"),
      null,
      I18n.t("把素材库增量同步一份副本到指定文件夹（内容没变的文件不重复复制）"),
    );
    bk.onclick = () => assetBackupLibrary();
    host.append(nb, ub, bk);
  }
  host.appendChild(refresh);
}

function paintAssetCards(host) {
  host.innerHTML = "";
  const pick = ASSET_LIB.mode === "pick";
  const list = assetsInCat(ASSET_LIB.selCat);
  /* 只看直接子分类（根目录选中时＝顶层分类），决定空态该说什么 */
  const parent = String(ASSET_LIB.selCat || "");
  const nested = (ASSET_LIB.scan.categories || []).filter((c) => {
    const r = String(c.rel || "");
    return parent ? r.slice(0, parent.length + 1) === parent + "/" : r.indexOf("/") < 0;
  });
  if (!list.length && nested.length) {
    host.appendChild(
      assetEl(
        "div",
        "asset-lib-empty",
        I18n.t("该分类本身没有素材，内容在子分类里（左侧选择子分类查看）。"),
      ),
    );
    host.appendChild(assetDropZoneEl("new"));
    return;
  }
  if (!list.length) {
    host.appendChild(
      assetEl(
        "div",
        "asset-lib-empty",
        pick
          ? I18n.t(
              "该分类下还没有素材：可先在素材库里「新建素材」或「上传为新素材」，再回来绑定。",
            )
          : I18n.t(
              "这里还是空的。点上方「新建素材」建一个空素材，或「上传为新素材」把本机一个文件夹整体收进库里。",
            ),
      ),
    );
    host.appendChild(assetDropZoneEl("new"));
    return;
  }
  for (const a of list) host.appendChild(assetCard(a, pick));
  /* 外部文件拖到这里＝在当前分类下新建素材（提示块，落点接线在 ensureAssetsDlg） */
  host.appendChild(assetDropZoneEl("new"));
}

function assetCard(a, pick) {
  const card = assetEl("div", "asset-lib-card");
  const head = assetEl("div", "asset-lib-cardhead");
  head.appendChild(assetEl("b", "asset-lib-cardname", a.displayName || a.folder));
  /* 类型徽标：卡片上先说明「这包是文本 / 图像…还是混合」 */
  head.appendChild(assetKindChip(a));
  /* 来源标记：应用 / MCP / 本机 Agent 建的素材（用户自己建的没有这一枚） */
  const from = assetCreatorLabel(a);
  if (from) {
    const chip = assetEl("span", "asset-lib-cardfrom", from);
    chip.title =
      I18n.t("来源：") +
      String(a.createdBy || "") +
      I18n.t("（只有创建它的那一方才能改 / 删这份素材；删除进回收站可还原）");
    head.appendChild(chip);
  }
  head.appendChild(
    assetEl("span", "asset-lib-cardcount", String(Number(a.itemCount) || 0)),
  );
  card.appendChild(head);
  card.appendChild(
    assetEl(
      "div",
      "asset-lib-cardsub",
      assetItemsSummary(a) + (a.desc ? "　" + a.desc : ""),
    ),
  );
  card.querySelector(".asset-lib-cardsub").title =
    I18n.t("文件夹：") + (a.rel || "") + "\n" + (a.desc || "");
  /* 外部文件拖到卡片＝追加成这份素材的内容条目（卡片之间的网格空白才是新建素材） */
  assetWireFileDrop(card, { holder: ASSET_LIB, target: () => a });
  const acts = assetEl("div", "asset-lib-cardacts");
  if (pick) {
    const b = assetBtn(I18n.t("绑定这个素材"), "primary", I18n.t("用该素材绑定当前节点"));
    b.onclick = () => assetPickAndBind(a);
    card.appendChild(acts.appendChild(b));
    card.ondblclick = () => b.click();
    return card;
  }
  const st = assetBtn(
    I18n.t("设置"),
    null,
    I18n.t("改显示名称 / 描述，管理内容条目（每条＝节点的一对端子）"),
  );
  st.onclick = () => {
    if (typeof openAssetSettings === "function") openAssetSettings(a);
    else toast(I18n.t("素材设置界面尚未就绪"), "warn");
  };
  const ins = assetBtn(
    I18n.t("插入到画布"),
    "primary",
    I18n.t("在当前画布创建一个绑定该素材的「素材」节点（库内容不变）"),
  );
  ins.onclick = () => assetInsertToCanvas(a);
  const del = assetBtn(I18n.t("删除"), "danger", I18n.t("删除素材（删进系统回收站，可在资源管理器里还原）"));
  del.onclick = () => assetDeleteAsset(a);
  acts.append(st, ins, del);
  card.appendChild(acts);
  card.oncontextmenu = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    assetMenu(ev.clientX, ev.clientY, [
      { label: I18n.t("设置…"), run: () => st.click() },
      { label: I18n.t("插入到画布"), run: () => assetInsertToCanvas(a) },
      { label: I18n.t("移动到分类…"), run: () => assetMoveAsset(a) },
      { label: I18n.t("重新命名（文件夹）"), run: () => assetRenameAssetFolder(a) },
      { label: I18n.t("删除素材"), danger: true, run: () => assetDeleteAsset(a) },
    ]);
  };
  return card;
}

/* 右栏 · 选中素材的内容详情：
   顶部四项动作（设置 / 复制到画布 / 删除 / 打开文件夹，与卡片上那几项同一份实现）；
   正文＝内容条目列表（标题可改、可换文件、可编辑正文、可增删与拖动排序），
   写入一律走与「素材设置」同一份写库路径（assets* IPC），只是编辑目标换成这份素材。 */
function paintAssetDetail(host, a) {
  /* 详情重画＝条目行全部重建：浮层与它的播放器一并作废（同一份口径，见 paintAssetSetBody） */
  assetPvDropHost();
  host.innerHTML = "";
  const wrap = assetEl("div", "asset-detail");
  const head = assetEl("div", "asset-detail-head");
  /* 头部左列：标题 / 副标题 / 文件夹行 —— class 取 components.css 里真实存在的那几个
     （.asset-detail-titlewrap / .asset-detail-title / .asset-detail-sub / .asset-detail-rel） */
  const titleWrap = assetEl("div", "asset-detail-titlewrap");
  const titleRow = assetEl("div", "asset-detail-titlerow");
  titleRow.appendChild(
    assetEl("b", "asset-detail-title", a.displayName || a.folder || ""),
  );
  /* 类型徽标：详情头与左树 / 卡片同一份判定（文本 / 图像 / 音频 / 视频 / 混合） */
  titleRow.appendChild(assetKindChip(a));
  const fromWho = assetCreatorLabel(a);
  if (fromWho) titleRow.appendChild(assetEl("span", "asset-detail-from", fromWho));
  titleWrap.appendChild(titleRow);
  titleWrap.appendChild(
    assetEl(
      "div",
      "asset-detail-sub",
      assetItemsSummary(a) + (a.desc ? "　" + a.desc : ""),
    ),
  );
  const relLine = assetEl(
    "div",
    "asset-detail-rel",
    I18n.t("文件夹：") + (a.rel || ""),
  );
  relLine.title = String(ASSET_LIB.root || "") + "/" + String(a.rel || "");
  titleWrap.appendChild(relLine);
  const acts = assetEl("div", "asset-detail-acts");
  const st = assetBtn(
    I18n.t("设置"),
    null,
    I18n.t("改显示名称 / 描述，管理内容条目（每条＝节点的一对端子）"),
  );
  st.onclick = () => {
    if (typeof openAssetSettings === "function") openAssetSettings(a);
    else toast(I18n.t("素材设置界面尚未就绪"), "warn");
  };
  const ins = assetBtn(
    I18n.t("复制到画布"),
    "primary",
    I18n.t("在当前画布创建一个绑定该素材的「素材」节点（库内容不变）"),
  );
  ins.onclick = () => assetInsertToCanvas(a);
  const del = assetBtn(
    I18n.t("删除"),
    "danger",
    I18n.t("删除素材（删进系统回收站，可在资源管理器里还原）"),
  );
  del.onclick = () => assetDeleteAsset(a);
  const open = assetBtn(
    I18n.t("打开文件夹"),
    null,
    I18n.t("在文件资源管理器中打开这个素材的文件夹"),
  );
  open.onclick = () => assetOpenPath(a.rel);
  acts.append(st, ins, del, open);
  head.append(titleWrap, acts);
  wrap.appendChild(head);

  /* 正文：条目工具条 ＋ 条目列表（行渲染与写库都与「素材设置」共用，只是带上本素材） */
  const body = assetEl("div", "asset-detail-body");
  body.appendChild(assetAddItemBar(a));
  const rows = assetSetRows(a);
  const list = assetEl("div", "asset-set-rows asset-detail-rows");
  if (!rows.length) {
    list.appendChild(
      assetEl(
        "div",
        "asset-lib-empty",
        I18n.t(
          "这个素材还没有内容：点上方「＋ 文本 / ＋ 图像 / ＋ 音频 / ＋ 视频」添加（标题＝节点上的端子名，顺序＝端子顺序）。",
        ),
      ),
    );
  } else {
    const ctx = { asset: a, holder: ASSET_LIB, repaint: () => paintAssetLib() };
    for (let i = 0; i < rows.length; i++)
      list.appendChild(assetSetRow(rows[i], i, rows.length, ctx));
  }
  /* 外部文件拖到条目区＝追加成这份素材的内容条目（提示块 ＋ 落点接线，与设置框同一份） */
  list.appendChild(assetDropZoneEl("add"));
  body.appendChild(list);
  /* 容器空白处落点＝移到末尾（与素材设置框同一口径） */
  assetWireListDrop(
    list,
    ASSET_LIB,
    (from, to) => assetSetMoveItem(from, to, a),
  );
  assetWireFileDrop(list, { holder: ASSET_LIB, target: () => a });
  wrap.appendChild(body);
  host.appendChild(wrap);
}

function paintAssetFoot(host) {
  host.innerHTML = "";
  const cats = (ASSET_LIB.scan.categories || []).length;
  const assets = (ASSET_LIB.scan.assets || []).length;
  host.appendChild(
    assetEl(
      "span",
      "asset-lib-fact",
      I18n.t("分类 ") + cats + " · " + I18n.t("素材 ") + assets,
    ),
  );
  host.appendChild(assetEl("span", "asset-lib-spacer"));
  if (ASSET_LIB.backupNote) {
    const note = assetEl("span", "asset-lib-fact asset-lib-backupnote", ASSET_LIB.backupNote);
    note.title = ASSET_LIB.backupNote;
    host.appendChild(note);
  }
  const cancel = assetBtn(I18n.t("关闭"), null, null);
  cancel.onclick = () => closeAssetLib();
  host.appendChild(cancel);
}

/* ── 左侧分类动作 ─────────────────────────────────────────────────── */
function assetCatMenu(x, y, rel, name) {
  const atRoot = !rel;
  /* 上移 / 下移看同级有没有前一条 / 后一条：到头就置灰（顺序清单里同级＝同一个父级） */
  const sibs = assetTreeRows().filter(
    (r) => r.kind === "cat" && !r.root && r.parentRel === assetParentOfRel(rel),
  );
  const at = sibs.findIndex((r) => String(r.key) === String(rel));
  assetMenu(x, y, [
    {
      label: I18n.t("上移"),
      disabled: at <= 0,
      run: () => assetNudgeOrder("cat", rel, -1),
    },
    {
      label: I18n.t("下移"),
      disabled: at < 0 || at >= sibs.length - 1,
      run: () => assetNudgeOrder("cat", rel, 1),
    },
    atRoot
      ? null
      : { label: I18n.t("移入其它分类…"), run: () => assetMoveCategory(rel, name) },
    {
      label: I18n.t("在此新建子文件夹"),
      run: () => assetMakeCategory(rel),
    },
    atRoot
      ? null
      : { label: I18n.t("重命名「{name}」…", { name: name }), run: () => assetRenameCategory(rel, name) },
    atRoot
      ? null
      : {
          label: I18n.t("删除「{name}」", { name: name }),
          danger: true,
          run: () => assetRemoveCategory(rel, name),
        },
    {
      label: I18n.t("在资源管理器中打开"),
      run: () => assetOpenPath(rel),
    },
  ]);
}

/* 「移入其它分类」（分类版）：整段搬到另一个分类下（或搬回根目录），子分类与素材跟着走 */
async function assetMoveCategory(rel, name) {
  const here = String(rel || "");
  if (!here || ASSET_LIB.mode === "pick") return; // 选择器里的左树只读
  const opts = [{ value: "", label: I18n.t("根目录") }].concat(
    (ASSET_LIB.scan.categories || [])
      .filter((c) => {
        const t = String(c.rel || "");
        return t !== here && !t.startsWith(here + "/"); // 不能搬进自己或自己的子孙
      })
      .map((c) => ({ value: String(c.rel || ""), label: assetCatLabel(c.rel) })),
  );
  const v = await assetFormDialog({
    title: I18n.t("把「{name}」移入分类", { name: name || assetBaseName(here) }),
    okText: I18n.t("移动"),
    fields: [{ key: "cat", label: I18n.t("目标分类"), options: opts, value: "" }],
  });
  if (!v) return;
  const to = String(v.cat || "");
  if (to === assetParentOfRel(here)) return;
  const moved = await assetTreeApplyDrop({
    kind: "cat",
    items: [here],
    srcParent: assetParentOfRel(here),
    target: { kind: "cat", key: to, parentRel: to, root: !to },
    zone: "into",
    silent: true,
  });
  if (!moved) return;
  /* 新位置：目标分类下同名子夹；万一撞名被自动加了后缀，就退回停在目标分类上 */
  const guess = to ? to + "/" + assetBaseName(here) : assetBaseName(here);
  ASSET_LIB.selCat = assetCatExists(guess) ? guess : to;
  ASSET_LIB.selAssetId = "";
  ASSET_LIB.msel = [];
  ASSET_LIB.expanded[to] = true;
  paintAssetLib();
  toast(I18n.t("已移动到：") + assetCatLabel(to), "ok");
}

async function assetMakeCategory(parentRel) {
  if (ASSET_LIB.busy) return;
  const name = await promptDialog(
    I18n.t("新建文件夹（分类）名称："),
    "",
    {
      title: I18n.t("新建分类 · {where}", {
        where: assetCatLabel(parentRel),
      }),
      okText: I18n.t("创建"),
    },
  );
  const v = String(name == null ? "" : name).trim();
  if (!v) return;
  ASSET_LIB.busy = true;
  try {
    const r = await window.api.assetsMkdir(parentRel || "", v);
    if (!r || !r.ok) {
      toast(I18n.t("新建文件夹失败：") + ((r && r.error) || ""), "err");
      return;
    }
    await assetRescan();
    ASSET_LIB.selCat = r.rel || parentRel || "";
    paintAssetLib();
    toast(I18n.t("已新建分类：") + (r.name || v), "ok");
  } finally {
    ASSET_LIB.busy = false;
  }
}

async function assetRenameCategory(rel, name) {
  if (ASSET_LIB.busy) return;
  const v = await promptDialog(I18n.t("新的文件夹名称："), name, {
    title: I18n.t("重命名分类"),
    okText: I18n.t("确定"),
  });
  const nv = String(v == null ? "" : v).trim();
  if (!nv || nv === name) return;
  ASSET_LIB.busy = true;
  try {
    const r = await window.api.assetsRename(rel, nv);
    if (!r || !r.ok) {
      toast(I18n.t("重命名失败：") + ((r && r.error) || ""), "err");
      return;
    }
    await assetRescan();
    if (String(ASSET_LIB.selCat || "").startsWith(String(rel || "") + "/"))
      ASSET_LIB.selCat = "";
    else if (ASSET_LIB.selCat === rel) ASSET_LIB.selCat = r.rel || "";
    paintAssetLib();
    toast(I18n.t("已重命名为：") + (r.name || nv), "ok");
  } finally {
    ASSET_LIB.busy = false;
  }
}

/* 删除分类（文件夹）：**空与非空都能删**（素材 / 子分类 / 手动丢进去的文件一起走，整只文件夹
   进回收站，可在资源管理器里还原，绝不实删）。有内容时不再拦人 —— 拦了用户只能一个个先移走，
   操作起来像「删除失效」；改成确认框把「会一起没掉的东西」逐项数清（素材 / 内容条目 / 子分类），
   并说明引用它们的素材节点会变「素材失联」（节点与连线保留，可手动重绑）。
   计数按 catRel 前缀自己数一遍（assetCount 只算素材，条目数要说清就得连着 items 一起数）。 */
async function assetRemoveCategory(rel, name) {
  if (ASSET_LIB.busy) return;
  const here = String(rel || "");
  const inside = (ASSET_LIB.scan.assets || []).filter((a) => {
    const c = String(a.catRel || "");
    return c === here || c.startsWith(here + "/");
  });
  const nAssets = inside.length;
  const nItems = inside.reduce((s, a) => s + (Number(a.itemCount) || 0), 0);
  const nSubs = (ASSET_LIB.scan.categories || []).filter((c) =>
    String(c.rel || "").startsWith(here + "/"),
  ).length;
  const sure = await confirmDialog(
    nAssets
      ? I18n.t(
          "删除分类「{name}」？\n\n里面还有 {n} 个素材（共 {m} 条内容）和 {k} 个子分类，会一起删进系统回收站（可在资源管理器里还原）。\n· 引用这些素材的「素材」节点会变成「素材失联」（节点与连线保留，可手动重新绑定）\n· 文件夹里手工放进去的其它文件也一并进回收站\n\n确定删除？",
          { name: name, n: nAssets, m: nItems, k: nSubs },
        )
      : I18n.t("删除分类「{name}」？\n\n文件夹会删进系统回收站（可在资源管理器里还原）。", {
          name: name,
        }),
    { title: I18n.t("删除分类"), danger: true, okText: I18n.t("删除") },
  );
  if (!sure) return;
  ASSET_LIB.busy = true;
  try {
    const r = await window.api.assetsRemove(rel);
    if (!r || !r.ok) {
      toast(I18n.t("删除失败：") + ((r && r.error) || ""), "err");
      return;
    }
    await assetRescan();
    /* 选中态收口：被删掉的分类本身、以及它下面那份被选中的素材，都不能留在界面上 */
    if (ASSET_LIB.selCat === here || String(ASSET_LIB.selCat || "").startsWith(here + "/"))
      ASSET_LIB.selCat = "";
    if (ASSET_LIB.selAssetId && !assetSummaryById(ASSET_LIB.selAssetId))
      ASSET_LIB.selAssetId = "";
    paintAssetLib();
    toast(
      nAssets
        ? I18n.t("已删除分类（含 {n} 个素材，进系统回收站）：", { n: nAssets }) + name
        : I18n.t("已删除分类（进系统回收站）：") + name,
      "ok",
    );
  } finally {
    ASSET_LIB.busy = false;
  }
}

async function assetOpenPath(rel) {
  const api = window.api;
  if (!ASSET_LIB.root || typeof api.shellOpenPath !== "function") {
    toast(I18n.t("打不开该目录"), "warn");
    return;
  }
  const p = rel ? ASSET_LIB.root + "/" + rel : ASSET_LIB.root;
  const r = await api.shellOpenPath(p);
  if (r && !r.ok) toast(I18n.t("打开失败：") + ((r && r.error) || ""), "err");
}

/* ── 右侧素材动作 ─────────────────────────────────────────────────── */
async function assetCreateAsset() {
  if (ASSET_LIB.busy) return;
  const v = await assetFormDialog({
    title: I18n.t("新建素材 · {where}", { where: assetCatLabel(ASSET_LIB.selCat) }),
    okText: I18n.t("创建"),
    fields: [
      { key: "name", label: I18n.t("显示名称"), placeholder: I18n.t("例如：主角人设 / 片头音乐") },
      { key: "desc", label: I18n.t("描述"), multiline: true, rows: 3 },
    ],
  });
  if (!v) return;
  if (!v.name) {
    toast(I18n.t("请填写显示名称"), "warn");
    return;
  }
  ASSET_LIB.busy = true;
  try {
    const r = await window.api.assetsCreate({
      catRel: ASSET_LIB.selCat || "",
      displayName: v.name,
      desc: v.desc || "",
    });
    if (!r || !r.ok) {
      toast(I18n.t("新建素材失败：") + ((r && r.error) || ""), "err");
      return;
    }
    await assetRescan();
    paintAssetLib();
    toast(I18n.t("已新建素材：") + v.name, "ok");
    if (typeof openAssetSettings === "function" && r.asset) openAssetSettings(r.asset);
  } finally {
    ASSET_LIB.busy = false;
  }
}

/* 「上传为新素材」：选一个本机文件夹 → 当前分类下的新素材（文件复制入库） */
async function assetUploadAsAsset() {
  if (ASSET_LIB.busy) return;
  const picked = await window.api.fileOpenDialog({
    title: I18n.t("选择要上传为素材的文件夹"),
    directory: true,
  });
  const src = picked && picked.path;
  if (!src) return;
  ASSET_LIB.busy = true;
  try {
    const r = await window.api.assetsImportDir({
      srcPath: src,
      catRel: ASSET_LIB.selCat || "",
    });
    if (!r || !r.ok) {
      toast(I18n.t("上传失败：") + ((r && r.error) || ""), "err");
      return;
    }
    await assetRescan();
    paintAssetLib();
    const nm = (r.asset && r.asset.displayName) || "";
    const n = (r.asset && r.asset.itemCount) || 0;
    const skip = Number(r.skipped) || 0;
    toast(
      skip > 0
        ? I18n.t("已上传为素材：{name}（内容 {n} 条 · 跳过 {s} 个不支持的文件）", {
            name: nm,
            n: n,
            s: skip,
          })
        : I18n.t("已上传为素材：{name}（内容 {n} 条）", { name: nm, n: n }),
      "ok",
    );
  } finally {
    ASSET_LIB.busy = false;
  }
}

async function assetDeleteAsset(a) {
  const sure = await confirmDialog(
    I18n.t(
      "删除素材「{name}」？\n\n素材文件夹会删进系统回收站（可在资源管理器里还原）。已插入画布的「素材」节点会显示为「素材失联」，节点本身保留。",
      { name: a.displayName || a.folder },
    ),
    { title: I18n.t("删除素材"), danger: true, okText: I18n.t("删除") },
  );
  if (!sure) return;
  ASSET_LIB.busy = true;
  try {
    const r = await window.api.assetsDelete(a.id);
    if (!r || !r.ok) {
      toast(I18n.t("删除失败：") + ((r && r.error) || ""), "err");
      return;
    }
    await assetRescan();
    paintAssetLib();
    toast(I18n.t("已删除素材（进系统回收站）：") + (a.displayName || a.folder), "ok");
  } finally {
    ASSET_LIB.busy = false;
  }
}

/* 文件夹名与显示名称是两件事：这里只改磁盘上的文件夹名（.mtnode-asset.json 的 id 不动） */
async function assetRenameAssetFolder(a) {
  const cur = a.folder || "";
  const v = await promptDialog(
    I18n.t("素材文件夹名（资源管理器里看到的名字）："),
    cur,
    { title: I18n.t("重命名素材文件夹"), okText: I18n.t("确定") },
  );
  const nv = String(v == null ? "" : v).trim();
  if (!nv || nv === cur) return;
  ASSET_LIB.busy = true;
  try {
    const r = await window.api.assetsRename(a.rel, nv);
    if (!r || !r.ok) {
      toast(I18n.t("重命名失败：") + ((r && r.error) || ""), "err");
      return;
    }
    await assetRescan();
    paintAssetLib();
    toast(I18n.t("已重命名文件夹：") + (r.name || nv), "ok");
  } finally {
    ASSET_LIB.busy = false;
  }
}

/* 「移动到分类」＝同一次 rename（带 toCatRel）；端子序号不变，连线不受影响 */
async function assetMoveAsset(a) {
  const cats = (ASSET_LIB.scan.categories || []).slice();
  const opts = [{ value: "", label: I18n.t("根目录") }].concat(
    cats
      .filter((c) => c.rel !== a.catRel)
      .sort((x, y) => String(x.rel).length - String(y.rel).length)
      .map((c) => ({ value: c.rel, label: assetCatLabel(c.rel) })),
  );
  const v = await assetFormDialog({
    title: I18n.t("移动素材到分类"),
    okText: I18n.t("移动"),
    fields: [
      { key: "cat", label: I18n.t("目标分类"), options: opts, value: "" },
    ],
  });
  if (!v) return;
  const to = String(v.cat || "");
  if (to === String(a.catRel || "")) return;
  /* 与拖动共用同一条落盘路径：顺序清单跟着挪，Ctrl+Z 一样能撤回来 */
  const moved = await assetTreeApplyDrop({
    kind: "asset",
    items: [String(a.id || "")],
    srcParent: String(a.catRel || ""),
    target: { kind: "cat", key: to, parentRel: to, root: !to },
    zone: "into",
    silent: true,
  });
  if (!moved) return;
  ASSET_LIB.selCat = to;
  ASSET_LIB.selAssetId = String(a.id || "");
  ASSET_LIB.expanded[to] = true;
  paintAssetLib();
  toast(I18n.t("已移动到：") + assetCatLabel(to), "ok");
}

/* ── 插入到画布：创建绑定该素材的「素材」节点（kind "asset" · T3 注册） ── */
/* 连点多次插入时错开位置，避免节点完全重叠（模 4 阶梯，看完就绕回去） */
let _assetInsertStep = 0;

/* 「复制到画布」的入口就在素材库里 —— 素材库是近全屏对话框（宽 min(96vw,1180px)、
   高 min(92vh,820px)），而插入点原本固定取可见画布中心：框体恰好压住中心，新节点整只
   被盖在框后面，观感就是「点了有提示、画布上什么都没有」——用户重开一次素材库（视口 /
   相机微变）或再点一次，才让节点露出边角来，于是被记成「第一次失效、第二次才行」。
   判定与避让只写在这一处：候选点先取可见画布中心，中心被浮层压住就在「可见区减去浮层」
   的空白带里挑一条能整只放下新节点的（兜底回中心）。 */
const ASSET_SPAWN_EDGE = 8; /* 落点距可见区/空白带边缘的最小留白 */
/** 可见画布矩形（屏幕坐标）：插入落点与避让都以它为准 */
function assetCanvasRect() {
  const c = document.getElementById("canvas");
  const r = c && c.getBoundingClientRect();
  if (!r || !r.width || !r.height)
    return { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
  return r;
}
/** 此刻压在画布之上的浮层矩形（屏幕坐标）：对话框框体（#overlay / #assetsDlg / 设置等
    所有 .mt-dialog 宿主里的 .mt-dialog-box）与图片预览灯箱。
    口径说明：这里量的是**矩形**，不与命中测试混用 —— 命中测试的坐标口径受页面缩放
    影响，实测与 getBoundingClientRect 对不上，两边混用会把「明明露着」判成被压住。 */
function assetCoverLayers() {
  const out = [];
  const push = (el) => {
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (!r || r.width < 4 || r.height < 4) return;
    out.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
  };
  document.querySelectorAll(".mt-dialog.on .mt-dialog-box").forEach(push);
  const lb = document.getElementById("imgLb");
  if (lb && lb.offsetParent) push(lb);
  return out;
}
/** 可见画布被浮层切过之后剩下的空白带：与 layers 有交叠才算被切（不相交原样留下） */
function assetFreeBands(layers, box) {
  let bands = [{ left: box.left, top: box.top, right: box.right, bottom: box.bottom }];
  for (const L of layers) {
    const next = [];
    for (const b of bands) {
      if (L.right <= b.left || L.left >= b.right || L.bottom <= b.top || L.top >= b.bottom) {
        next.push(b);
        continue;
      }
      if (L.left > b.left) next.push({ left: b.left, top: b.top, right: L.left, bottom: b.bottom });
      if (L.right < b.right)
        next.push({ left: L.right, top: b.top, right: b.right, bottom: b.bottom });
      if (L.top > b.top) next.push({ left: b.left, top: b.top, right: b.right, bottom: L.top });
      if (L.bottom < b.bottom)
        next.push({ left: b.left, top: L.bottom, right: b.right, bottom: b.bottom });
    }
    bands = next;
  }
  return bands.filter(
    (b) =>
      b.right - b.left >= ASSET_SPAWN_EDGE * 2 && b.bottom - b.top >= ASSET_SPAWN_EDGE * 2,
  );
}
/** 素材节点这里的绘制尺寸（世界坐标）：同 kind 的现成节点最准，没有就用节点默认值 */
function assetSpawnNodeSize(sample) {
  const sz = sample && typeof nodeDrawSize === "function" ? nodeDrawSize(sample) : null;
  const def = (typeof NODE_DEFAULTS !== "undefined" && NODE_DEFAULTS.asset) || {};
  return {
    w: (sz && sz.w) || Number(sample && sample.w) || Number(def.w) || 300,
    h: (sz && sz.h) || Number(sample && sample.h) || Number(def.h) || 240,
  };
}
/** 空白带里能整只放下节点时挑一条（够宽的先看，其次够高低）：返回世界坐标，没地方放返回 null */
function assetSpawnInBand(band, size) {
  const bw = band.right - band.left;
  const bh = band.bottom - band.top;
  const roomW = bw - ASSET_SPAWN_EDGE * 2 - size.w;
  const roomH = bh - ASSET_SPAWN_EDGE * 2 - size.h;
  if (roomW < 0 || roomH < 0) return null;
  /* 空白带正中（多出来的余量对半分）：框体左侧的窄带就贴着左边放，右侧的窄带贴着右边放，
     上下的窄带同理 —— 不要一律顶到带宽的起点，那会在宽屏上把节点甩到最左边 */
  const cx = band.left + ASSET_SPAWN_EDGE + roomW / 2;
  const cy = band.top + ASSET_SPAWN_EDGE + roomH / 2;
  const p = toStage(cx, cy);
  return { x: snap(p.x), y: snap(p.y) };
}
/** 候选落点：可见画布中心（连点阶梯错开），中心被浮层压住就在空白带里挑一条 */
function assetSpawnCandidate() {
  const r = assetCanvasRect();
  const box = { left: r.left, top: r.top, right: r.left + r.width, bottom: r.top + r.height };
  const pt = toStage((box.left + box.right) / 2, (box.top + box.bottom) / 2);
  const step = (_assetInsertStep = (_assetInsertStep + 1) % 4);
  const base = { x: snap(pt.x + (step - 1) * 40), y: snap(pt.y + step * 30) };
  const layers = assetCoverLayers();
  if (!layers.length) return base; /* 没有浮层压着（从别处调进来）：口径与改动前一字不差 */
  const bands = assetFreeBands(layers, box);
  if (!bands.length) return base; /* 浮层占满可见区（实测可见画布 654px < 框体 781px 就是这种）：
                                     无处可躲时保持原行为，绝不把节点丢到看不见的地方 */
  /* 优先挑能整只放下的空白带：够宽的先看（框体两侧的竖向带最常用），其次选面积大的 */
  const sample = (S.wf && S.wf.nodes && S.wf.nodes.filter(isAssetNode)[0]) || null;
  const size = assetSpawnNodeSize(sample);
  const fits = bands
    .map((b) => ({ b, wide: b.right - b.left - ASSET_SPAWN_EDGE * 2 >= size.w }))
    .filter((x) => x.b.bottom - x.b.top - ASSET_SPAWN_EDGE * 2 >= size.h);
  fits.sort((a, b) => {
    if (a.wide !== b.wide) return a.wide ? -1 : 1;
    return (
      (b.b.right - b.b.left) * (b.b.bottom - b.b.top) -
      (a.b.right - a.b.left) * (a.b.bottom - a.b.top)
    );
  });
  for (const f of fits) {
    const hit = assetSpawnInBand(f.b, size);
    if (hit) return hit;
  }
  return base;
}

/* ── 落点层级：素材是「外来内容」，插进来就该待在当前画布这一层 ──
   背景：新节点的父级由 app.js · makeNode 决定 —— ① currentSuperFocus() 有效（全屏进了
   某个节点层内部）时无条件挂进该壳；② 否则 superHostAtWorld(落点) 命中展开的壳就吸附。
   而候选落点只避开浮层、完全不避开壳，于是根画布上「落点正好压着某个展开的壳」时，
   素材节点就被吞进壳里（用户看到的是「插到画布却跑进节点层」）。
   口径（已与用户确认）：
   · 全屏在某个节点层内部插入 → 跟随视图语境，留在该壳内（坐标口径与 makeNode 一致）；
   · 根画布插入 → 一律顶层：落点被壳压住就沿壳的外接矩形四边挪到壳外最近的空白处；
     壳外确实没地方时仍放壳外，并把镜头平移到刚好看得见它（不重新居中，免得又藏到框下）。 */
/** 舞台坐标下的可见画布矩形（扣掉 ASSET_SPAWN_EDGE 的边距） */
function assetStageRect() {
  const r = assetCanvasRect();
  const a = toStage(r.left + ASSET_SPAWN_EDGE, r.top + ASSET_SPAWN_EDGE);
  const b = toStage(
    r.left + Math.max(ASSET_SPAWN_EDGE, r.width - ASSET_SPAWN_EDGE),
    r.top + Math.max(ASSET_SPAWN_EDGE, r.height - ASSET_SPAWN_EDGE),
  );
  return {
    x0: Math.min(a.x, b.x),
    y0: Math.min(a.y, b.y),
    x1: Math.max(a.x, b.x),
    y1: Math.max(a.y, b.y),
  };
}
/** 落点整只（节点左上角 + 绘制尺寸）是否落在矩形里 */
function assetRectIn(p, size, R) {
  return (
    !!R &&
    p.x >= R.x0 &&
    p.y >= R.y0 &&
    p.x + size.w <= R.x1 &&
    p.y + size.h <= R.y1
  );
}
/** 可见画布被浮层切过之后剩下的空白带（舞台坐标）：与 assetFreeBands 同一份判据 */
function assetFreeStageBands() {
  const r = assetCanvasRect();
  const box = { left: r.left, top: r.top, right: r.left + r.width, bottom: r.top + r.height };
  return assetFreeBands(assetCoverLayers(), box).map((b) => {
    const a = toStage(b.left, b.top);
    const c = toStage(b.right, b.bottom);
    return {
      x0: Math.min(a.x, c.x),
      y0: Math.min(a.y, c.y),
      x1: Math.max(a.x, c.x),
      y1: Math.max(a.y, c.y),
    };
  });
}
/** 采样尺寸用的现成素材节点（没有就用 kind 默认值） */
function assetSpawnSampleSize() {
  const sample = (S.wf && S.wf.nodes && S.wf.nodes.filter(isAssetNode)[0]) || null;
  return assetSpawnNodeSize(sample);
}
/** 落点压着壳时，挪到壳外最近的空白处（拿不到几何信息就原样返回 = 与改动前一致） */
function assetSpawnEscapeShell(p) {
  if (typeof superHostAtWorld !== "function" || typeof superOpenHitRect !== "function")
    return p;
  const host = superHostAtWorld(p.x, p.y);
  if (!host) return p;
  const hb = superOpenHitRect(host);
  if (!hb) return p;
  const size = assetSpawnSampleSize();
  const gap = ASSET_SPAWN_EDGE;
  /* 四边都试：壳右侧（列表里最常用）→ 左侧 → 下方 → 上方；最后按代价挑一个 */
  const cands = [
    { x: hb.x1 + gap, y: hb.y0 },
    { x: hb.x0 - gap - size.w, y: hb.y0 },
    { x: hb.x0, y: hb.y1 + gap },
    { x: hb.x0, y: hb.y0 - gap - size.h },
  ].map((c) => ({ x: snap(c.x), y: snap(c.y) }));
  const R = assetStageRect();
  const bands = assetFreeStageBands();
  const pc = { x: p.x + size.w / 2, y: p.y + size.h / 2 };
  let best = null;
  let bestCost = Infinity;
  for (const c of cands) {
    /* makeNode 是按节点左上角落点判归属的，这里必须同一口径 */
    const adopted = !!superHostAtWorld(c.x, c.y);
    const clear = bands.length ? bands.some((b) => assetRectIn(c, size, b)) : false;
    const visible = assetRectIn(c, size, R);
    const d = Math.hypot(c.x + size.w / 2 - pc.x, c.y + size.h / 2 - pc.y);
    const cost =
      (adopted ? 1e9 : 0) + (clear ? 0 : 1e6) + (visible ? 0 : 1e4) + d;
    if (cost < bestCost) {
      best = c;
      bestCost = cost;
    }
  }
  return best || p;
}
/** 素材插入的落点：根画布 → 顶层且不压壳；全屏壳内 → 跟随视图语境（原样） */
function assetSpawnPoint() {
  const p = assetSpawnCandidate();
  const sf = typeof currentSuperFocus === "function" ? currentSuperFocus() : "";
  if (sf) return p;
  return assetSpawnEscapeShell(p);
}
/** 落点不在可见区里（或整个被浮层压着）时，把镜头平移到「刚好把它整只带进来」：
    只补最小位移、不重新居中 —— 素材库框通常还开着，一居中等于又把它塞回框下面。
    目标区优先选能整只放下它的那块空白带（离落点最近的），没有空白带才退回可见区。 */
function assetSpawnReveal(node) {
  if (!node || !S.cam || typeof nodeDrawSize !== "function" || typeof applyTransform !== "function")
    return;
  const R = assetStageRect();
  const size = nodeDrawSize(node);
  const p = { x: Number(node.x) || 0, y: Number(node.y) || 0 };
  const inView = assetRectIn(p, size, R);
  const bands = assetFreeStageBands();
  /* 已经在可见区、又没被浮层压着（或已经落在某块空白带里）→ 一步都不动 */
  if (inView && (!bands.length || bands.some((b) => assetRectIn(p, size, b)))) return;
  const fits = bands.filter((b) => b.x1 - b.x0 >= size.w && b.y1 - b.y0 >= size.h);
  const cx = p.x + size.w / 2;
  const cy = p.y + size.h / 2;
  let target = R;
  let bestD = Infinity;
  for (const b of fits) {
    const d = Math.hypot(
      Math.max(b.x0 - cx, 0, cx - b.x1),
      Math.max(b.y0 - cy, 0, cy - b.y1),
    );
    if (d < bestD) {
      bestD = d;
      target = b;
    }
  }
  let dx = 0;
  let dy = 0;
  if (p.x < target.x0) dx = target.x0 - p.x;
  else if (p.x + size.w > target.x1) dx = target.x1 - (p.x + size.w);
  if (p.y < target.y0) dy = target.y0 - p.y;
  else if (p.y + size.h > target.y1) dy = target.y1 - (p.y + size.h);
  if (!dx && !dy) return;
  const z = Number(S.cam.z) > 0 ? Number(S.cam.z) : 1;
  S.cam.x = (Number(S.cam.x) || 0) + dx * z;
  S.cam.y = (Number(S.cam.y) || 0) + dy * z;
  applyTransform();
}

function assetInsertToCanvas(a) {
  if (!S.wf || !Array.isArray(S.wf.nodes)) {
    toast(I18n.t("请先打开一个画布"), "warn");
    return null;
  }
  if (typeof addNode !== "function" || typeof NODE_DEFAULTS === "undefined" || !NODE_DEFAULTS.asset) {
    toast(I18n.t("素材节点尚未就绪"), "warn");
    return null;
  }
  const p = assetSpawnPoint();
  /* 父级显式交代清楚：全屏在某个节点层内部时跟随视图语境（交给 makeNode 挂到该壳），
     否则钉在顶层 —— 不让落点吸附把外来素材吞进某个展开的壳里。 */
  const sf = typeof currentSuperFocus === "function" ? currentSuperFocus() : "";
  const extra = { title: a.displayName || a.folder || I18n.t("素材") };
  if (!sf) extra.parentSuperId = "";
  const node = addNode("asset", p.x, p.y, extra);
  if (!node) {
    toast(I18n.t("插入失败：无法创建素材节点"), "err");
    return null;
  }
  /* 绑定只有一个口径（assetApplyBinding）；addNode 已经压过撤销栈，这里不再压第二次
     —— 新建素材节点在撤销里应当就是一步。 */
  assetApplyBinding(node, a, { history: false, quiet: true });
  /* 落点被壳挤到可见区外时把镜头跟过去（本来就在可见区里则一步都不动） */
  assetSpawnReveal(node);
  toast(I18n.t("已插入素材：") + (a.displayName || a.folder || ""), "ok");
  return node;
}

/* ── 单条内容 → 画布上的独立节点（文本 / 图像） ──────────────────────────
   与上面的「插入到画布」是两条不同的路：那里建的是**绑定整份素材**的素材节点（内容仍住在
   素材库里）；这里把**一条内容**复制出来，内容内联进独立节点 —— 文本写进 node.text、图像经
   copyImageFromPath 复制进当前画布的资产目录 —— 与素材库彻底脱钩：库里删掉条目 / 换根目录
   都不影响这个节点（与拖外部文件进画布同一口径）。源库只读，复制是单向的。
   音频 / 视频暂无对应的独立节点形态，入口置灰（见 assetSetRow）。 */
const ASSET_ITEM_COPY_KIND = { text: "input_text", image: "input_image" };

/** 条目类型 → 可复制成的节点 kind（空 = 这个类型不支持） */
function assetItemCopyKindOf(type) {
  return ASSET_ITEM_COPY_KIND[String(type || "")] || "";
}

/** 行内按钮 / 右键菜单共用的说明（悬停提示，也是置灰时讲清为什么不能点） */
function assetItemCopyHint(kind) {
  if (kind === "input_text")
    return I18n.t("把这一条正文复制成画布上的独立文本节点（内容内联，与素材库脱钩）");
  if (kind === "input_image")
    return I18n.t("把这一条图像复制成画布上的独立图像节点（图片复制进画布资产，与素材库脱钩）");
  return I18n.t("只支持文本 / 图像：音频、视频条目暂时不能复制为节点");
}

/** 复制一条内容为独立节点：a ＝ 所在素材（不传 = 设置框那份），r ＝ assetSetRow 的行 */
async function assetItemCopyToCanvas(a, r) {
  const kind = assetItemCopyKindOf(r && r.type);
  if (!r || !r.id || !kind) {
    toast(assetItemCopyHint(""), "warn");
    return null;
  }
  if (!S.wf || !Array.isArray(S.wf.nodes)) {
    toast(I18n.t("请先打开一个画布"), "warn");
    return null;
  }
  if (
    typeof makeNode !== "function" ||
    typeof uniqueNodeTitle !== "function" ||
    typeof NODE_DEFAULTS === "undefined" ||
    !NODE_DEFAULTS[kind]
  ) {
    toast(I18n.t("画布节点尚未就绪，无法复制"), "warn");
    return null;
  }
  const aid = assetEditAssetId(a);
  if (!aid) return null;
  /* 库为真源：直读一次（不吃条目视图缓存，也不受「正在输入但还没提交」的正文影响） */
  const rd = await window.api.assetsItemRead(aid, r.id).catch(() => null);
  if (!rd || !rd.ok) {
    toast(
      I18n.t("这条内容在素材库里已经取不到了：") +
        ((rd && rd.error) || I18n.t("读取失败")),
      "err",
    );
    return null;
  }
  const title = String(r.title || rd.title || "").trim() || I18n.t("内容");
  let copied = null;
  /* 图像要复制成画布自己的资产：先把磁盘 IO 做完（失败就什么都不建，不留半个节点） */
  if (kind === "input_image") {
    if (!rd.absPath) {
      toast(I18n.t("这条内容还没有实体文件，无法复制为图像节点"), "warn");
      return null;
    }
    try {
      /* 资产文件名沿用源文件主名（中文标题会被净化成一串下划线，观感很差）；
         源文件没有可用主名时才退回条目标题 */
      const stem = typeof imageStem === "function" ? imageStem(rd.absPath) : "";
      copied = await copyImageFromPath(rd.absPath, stem || title);
    } catch (e) {
      toast(I18n.t("复制失败：") + ((e && e.message) || e), "err");
      return null;
    }
  }
  const p = assetSpawnPoint();
  /* 连着复制好几条时落点可能重合（都被浮层 / 壳挤到同一块空白处）：已被节点占着就斜向
     阶梯错开，别把两个节点叠成一块（口径与「插入到画布」的连点错开一致） */
  if (typeof snap === "function") {
    for (
      let i = 0;
      i < 8 &&
      S.wf.nodes.some(
        (n) => Math.abs(Number(n.x) - p.x) < 8 && Math.abs(Number(n.y) - p.y) < 8,
      );
      i++
    ) {
      p.x = snap(p.x + 30);
      p.y = snap(p.y + 26);
    }
  }
  /* 父级口径与「插入到画布」逐字一致：全屏在节点层内部时跟随视图语境，否则钉在顶层 */
  const sf = typeof currentSuperFocus === "function" ? currentSuperFocus() : "";
  const node = makeNode(kind, p.x, p.y);
  if (!node) {
    toast(I18n.t("复制失败：无法创建画布节点"), "err");
    return null;
  }
  node.title = uniqueNodeTitle(title);
  if (kind === "input_text") node.text = String(rd.text || "");
  else {
    node.imageAsset = copied.path;
    node.sourceName = copied.sourceName;
  }
  if (!sf) node.parentSuperId = "";
  pushHistory();
  S.wf.nodes.push(node);
  S.sel = node.id;
  S.selWire = null;
  renderCanvas();
  scheduleSave(true);
  renderStatus();
  /* 落点被浮层 / 壳挤到可见区外时把镜头跟过去（本来就在可见区里则一步都不动） */
  assetSpawnReveal(node);
  toast(I18n.t("已复制为独立节点：") + node.title, "ok");
  return node;
}

/* ════════════ 素材节点侧：绑定 / 上传 / 失联重绑 / 设置入口 ════════════
   节点上只有 assetId + 相对路径 + 端子快照，内容实体永远在素材夹里：
   · 绑定 ＝ 在素材库左右栏（同一份渲染 · pick 模式）里挑一个素材；
   · 上传 ＝ 选本机一个文件夹 → 复制入库成为新素材 → 自动绑到本节点；
   · 失联（库里找不到这个素材）＝ 节点与端子快照全部保留，只给占位与「重新绑定」；
   · 重绑到别的素材时端子号按标题保号，对不上标题的连线断开 —— 都在一步撤销里。
   任何路径都不会删用户的节点。 */

/** 绑定 / 重绑的统一落地：写绑定 → 清旧素材缓存 → 刷下游 → 落盘重画。
    opts.history＝先压撤销栈（默认 true；刚 addNode 出来的节点传 false）；
    opts.quiet＝不弹 toast（「插入到画布」那一路自己报一句）。返回 false＝参数不合法。 */
function assetApplyBinding(node, summary, opts) {
  opts = opts || {};
  if (!isAssetNode(node) || !summary || !String(summary.id || "").trim())
    return false;
  const oldId = String(node.assetId || "");
  if (opts.history !== false) pushHistory();
  const r = assetBindNode(node, summary);
  delete node.assetLost; // 刚定位到的素材，先把失联标记摘掉
  /* 缓存整份作废：旧素材的视图没用了，新素材的视图也可能是在别处留下的旧值，
     让 body 重新向库读一次，节点上显示的永远是库里此刻的内容 */
  if (oldId && oldId !== String(summary.id)) assetItemsViewInvalidateAll(oldId);
  assetItemsViewInvalidateAll(summary.id);
  if (typeof clearDownstream === "function") clearDownstream(node.id);
  if (typeof scheduleSave === "function") scheduleSave(true);
  if (typeof renderCanvas === "function") renderCanvas();
  else assetViewRerenderSoon();
  if (typeof renderStatus === "function") renderStatus();
  if (!opts.quiet) {
    const nm = String(summary.displayName || summary.folder || "");
    const n = assetItems(node).length;
    if (!n)
      toast(
        I18n.t("已绑定素材：{name}（还没有内容，点节点上的「设置」添加）", {
          name: nm,
        }),
        "warn",
      );
    else if (r && r.dropped)
      toast(
        I18n.t(
          "已重新绑定：{name} · {n} 条对不上标题的连线已断开（Ctrl+Z 可撤销）",
          { name: nm, n: r.dropped },
        ),
        "ok",
      );
    else toast(I18n.t("已绑定素材：") + nm, "ok");
  }
  return true;
}

/** 上传落点：优先放回节点原来那个素材所在的分类（失联重传时挨着放），
    其次用素材库里上次选中的分类，都没有则落根目录。 */
function assetUploadCat(node) {
  const rel = String((node && node.assetRel) || "");
  const own = rel.indexOf("/") < 0 ? "" : rel.slice(0, rel.lastIndexOf("/"));
  if (own && assetCatExists(own)) return own;
  const sel = String(ASSET_LIB.selCat || "");
  return assetCatExists(sel) ? sel : "";
}

/** 「绑定…」：打开素材库选择器（与顶栏素材库同一份左右栏），选中即绑 */
function assetNodeBind(node) {
  if (!isAssetNode(node)) return;
  openAssetPicker({ onPick: (a) => assetApplyBinding(node, a) });
}

/** 「上传…」：选本机文件夹 → importDir 复制入库 → 自动绑定本节点 */
async function assetNodeUpload(node) {
  if (!isAssetNode(node)) return;
  if (!assetsApiOk()) {
    toast(I18n.t("素材库不可用（本机存储接口未就绪）"), "err");
    return;
  }
  if (ASSET_LIB.busy) return;
  const root = await assetEnsureRoot();
  if (!root) return;
  const picked = await window.api.fileOpenDialog({
    title: I18n.t(
      "选择要上传的文件夹（其中的文本 / 图像 / 音频 / 视频会成为素材内容）",
    ),
    directory: true,
  });
  const src = picked && picked.path;
  if (!src) {
    toast(I18n.t("未选择文件夹，取消上传"), "warn");
    return;
  }
  ASSET_LIB.busy = true;
  try {
    /* 先扫一次：确认落点分类还在（资源管理器里可能已被删），顺带刷新失联判定 */
    if (!(await assetRescan())) return;
    const catRel = assetUploadCat(node);
    const r = await window.api.assetsImportDir({ srcPath: src, catRel: catRel });
    if (!r || !r.ok) {
      toast(I18n.t("上传失败：") + ((r && r.error) || ""), "err");
      return;
    }
    await assetRescan();
    if (!assetApplyBinding(node, r.asset)) {
      toast(I18n.t("已上传到素材库，但绑定节点失败"), "err");
      return;
    }
    const skip = Number(r.skipped) || 0;
    if (skip)
      toast(I18n.t("其中 {n} 个文件类型素材库不收，已跳过", { n: skip }), "warn");
  } finally {
    ASSET_LIB.busy = false;
  }
}

/** 根目录还没指定（供 app-canvas.js 的失联文案用） */
function assetLibNoRoot() {
  return !!ASSET_LIB.noRoot;
}
/** 「重新扫描」：找回素材夹 / 换回原根目录后，让画布上的失联节点立刻重新判定 */
function assetNodeRescanNow() {
  if (!assetsApiOk()) {
    toast(I18n.t("素材库不可用（本机存储接口未就绪）"), "err");
    return;
  }
  if (ASSET_LIB.busy) return;
  ASSET_LIB.busy = true;
  assetLinkVerify(true)
    .then((ok) => {
      if (!ok) {
        toast(I18n.t("重新扫描素材库失败"), "err");
        return;
      }
      assetViewRerenderSoon();
      toast(I18n.t("已重新扫描素材库"), "ok");
    })
    .finally(() => {
      ASSET_LIB.busy = false;
    });
}
/** 「重新绑定…」：与绑定同一条路，只是先说清楚为什么 */
function assetNodeRebind(node) {
  if (!isAssetNode(node)) return;
  if (ASSET_LIB.noRoot)
    toast(
      I18n.t("素材库根目录还没指定：先指定位置，或重新绑定到别处的素材"),
      "warn",
    );
  else
    toast(
      I18n.t("该素材在素材库里找不到了：选一个素材重新绑定（连线按标题保留）"),
      "warn",
    );
  assetNodeBind(node);
}

/** 失联时直接去库里处理（更改根目录 / 找回文件夹都在库里） */
function assetNodeOpenLib() {
  openAssetsLibrary();
}

/** 在资源管理器里显示这个素材夹（没扫过先补一次静默扫描） */
async function assetNodeReveal(node) {
  if (!isAssetNode(node)) return;
  const id = String(node.assetId || "").trim();
  if (!id) {
    toast(I18n.t("还没有绑定素材，没有可打开的文件夹"), "warn");
    return;
  }
  if (!ASSET_LIB.scanned) await assetLinkVerify(false);
  const sum = assetSummaryById(id);
  if (!sum) {
    toast(I18n.t("素材已失联：在素材库里找不到对应文件夹"), "warn");
    return;
  }
  const abs = ASSET_LIB.root + "/" + String(sum.rel || "");
  const r = await window.api.shellShowItem(abs);
  if (r && !r.ok) toast(I18n.t("打开失败：") + ((r && r.error) || ""), "err");
}

/** 节点头 ⚙ / 右键「设置」：素材设置框（显示名 / 描述 / 内容条目都在库里维护） */
async function assetNodeOpenSettings(node) {
  if (!isAssetNode(node)) return;
  const id = String(node.assetId || "").trim();
  if (!id) {
    toast(I18n.t("先绑定素材库内容，再设置它"), "warn");
    assetNodeBind(node);
    return;
  }
  if (!ASSET_LIB.scanned) await assetLinkVerify(false);
  const sum = assetSummaryById(id);
  if (!sum) {
    toast(I18n.t("素材已失联，先重新绑定才能设置"), "warn");
    assetNodeBind(node);
    return;
  }
  /* 对着「库里哪份素材」改已经定好了；设置框就落在本文件（openAssetSettings） */
  openAssetSettings(sum);
}

/* ════════════ 素材内容条目的「视图缓存」（素材节点 body 的取数口）════════════
   内容本体只存在素材库里，节点上只存条目身份（id / 标题 / 类型）。body 每帧同步渲染，
   向库读文件是异步的 —— 所以这里按 assetId|itemId 缓存一份读到的形状，
   缺的条目发一次 assets:itemRead，读齐后合并成一次重画（不逐条抖动画布）。
   写盘同样只在这里做：文本编辑（失焦提交）与浏览/更换文件都直接落到库，
   库端覆盖前会把旧文件收进 .versions/，撤销回滚由「执行取数」那一步接上。 */
const ASSET_ITEM_VIEW = new Map();
const ASSET_ITEM_BUSY = new Set();
/* 在飞的读取按 key 存一份 promise：执行前要「读齐再取值」的调用方（素材端子同步）
   靠它 await，body 渲染仍然只发不等。 */
const ASSET_ITEM_LOAD = new Map();
let _assetViewRerender = 0;

function assetViewKey(aid, iid) {
  return String(aid || "") + "|" + String(iid || "");
}
/** 读一次缓存；没有则返回 null（body 据此显示「读取中…」并触发补齐） */
function assetItemViewGet(aid, iid) {
  return ASSET_ITEM_VIEW.get(assetViewKey(aid, iid)) || null;
}
function assetItemViewSet(aid, iid, patch) {
  const k = assetViewKey(aid, iid);
  const cur = ASSET_ITEM_VIEW.get(k) || {};
  const next = Object.assign({}, cur, patch || {});
  if (patch && Object.prototype.hasOwnProperty.call(patch, "text")) {
    next.dirty = String(next.text || "") !== String(next.savedText || "");
  }
  ASSET_ITEM_VIEW.set(k, next);
  return next;
}
/** 让某个条目下次渲染时重新向库读（库内容变了 / 刚覆盖过文件都要调） */
function assetItemViewInvalidate(aid, iid) {
  ASSET_ITEM_VIEW.delete(assetViewKey(aid, iid));
  ASSET_ITEM_BUSY.delete(assetViewKey(aid, iid));
}
function assetItemsViewInvalidateAll(aid) {
  const pre = String(aid || "") + "|";
  for (const k of Array.from(ASSET_ITEM_VIEW.keys()))
    if (k.indexOf(pre) === 0) ASSET_ITEM_VIEW.delete(k);
  for (const k of Array.from(ASSET_ITEM_BUSY))
    if (k.indexOf(pre) === 0) ASSET_ITEM_BUSY.delete(k);
}
/** 库同步后只清「库里已经没有的条目」的缓存：还留着的路径 / 字节继续用，
    正在输入但没提交的文本不会被这次同步打断。 */
function assetItemsViewPrune(summary) {
  if (!summary || !summary.id) return;
  const keep = new Set((summary.items || []).map((it) => String(it.id || "")));
  const pre = String(summary.id) + "|";
  for (const k of Array.from(ASSET_ITEM_VIEW.keys())) {
    if (k.indexOf(pre) !== 0) continue;
    if (!keep.has(k.slice(pre.length))) ASSET_ITEM_VIEW.delete(k);
  }
  for (const k of Array.from(ASSET_ITEM_BUSY)) {
    if (k.indexOf(pre) !== 0) continue;
    if (!keep.has(k.slice(pre.length))) ASSET_ITEM_BUSY.delete(k);
  }
}
/** 多条读取同时到货时，合并成一次重画 */
function assetViewRerenderSoon() {
  if (_assetViewRerender) return;
  _assetViewRerender = setTimeout(() => {
    _assetViewRerender = 0;
    if (typeof renderCanvas === "function") renderCanvas();
  }, 60);
}
/* 条目内容读到了，**编辑态**素材节点的 body 得就地重建一次。
   为什么不能只靠上面那次 renderCanvas：画布复用通道按结构签名（canvasNodeSig）保留旧
   DOM，签名里没有条目内容 —— 素材节点刚插进画布（还处于选中 / 编辑态）时 body 里那批
   「读取中…」占位会一直挂着，点空白再点回来（形态切换触发重建）内容才出来。
   浏览态的占位由 assetBrowseThumbEl / assetBrowseTextEl 自己原地替换，这里不碰（免得白拆一遍
   缩略图）。按 assetId 合流成一次，一趟只重建相关节点各一次。 */
const _assetViewRefreshPend = new Set();
let _assetViewRefresh = 0;
function assetItemsViewRefreshSoon(aid) {
  const id = String(aid || "");
  if (!id) return;
  _assetViewRefreshPend.add(id);
  if (_assetViewRefresh) return;
  _assetViewRefresh = setTimeout(() => {
    _assetViewRefresh = 0;
    const ids = Array.from(_assetViewRefreshPend);
    _assetViewRefreshPend.clear();
    if (typeof refreshNodeBody !== "function") return;
    if (!S.wf || !Array.isArray(S.wf.nodes)) return;
    for (const node of S.wf.nodes) {
      if (!isAssetNode(node) || ids.indexOf(String(node.assetId || "")) < 0) continue;
      if (typeof nodeBrowseMode === "function" && nodeBrowseMode(node)) continue;
      refreshNodeBody(node);
    }
  }, 40);
}
/** 单条目的异步读取（同一 key 只飞一次） */
function assetItemViewLoad(aid, iid) {
  const k = assetViewKey(aid, iid);
  if (!aid || !iid) return Promise.resolve();
  if (ASSET_ITEM_LOAD.has(k)) return ASSET_ITEM_LOAD.get(k);
  if (ASSET_ITEM_BUSY.has(k)) return Promise.resolve();
  /* 只「在飞 / 读失败」允许重读：缓存里已经有内容（含正文）的不再打 IPC ——
     视作已就位的判据与别处同源，别在渲染热路径上反复读盘。 */
  const cur = ASSET_ITEM_VIEW.get(k);
  if (cur && !cur.missing && !cur.loading) return Promise.resolve();
  ASSET_ITEM_BUSY.add(k);
  assetItemViewSet(aid, iid, { loading: true });
  const p = window.api
    .assetsItemRead(aid, iid)
    .then((r) => {
      if (!r || !r.ok) {
        assetItemViewSet(aid, iid, {
          loading: false,
          missing: true,
          error: (r && r.error) || I18n.t("读取失败"),
        });
        return;
      }
      /* 库里读到的内容不能盖掉用户正在输入而未提交的改动：
         本地 dirty 时保留本地正文，只更新 absPath / bytes 等元信息 */
      const prev = ASSET_ITEM_VIEW.get(k);
      const keepLocal = !!(prev && prev.dirty);
      const libText = r.type === "text" ? String(r.text || "") : "";
      assetItemViewSet(aid, iid, {
        loading: false,
        missing: false,
        text: keepLocal ? String(prev.text || "") : libText,
        savedText: libText,
        absPath: r.absPath || "",
        bytes: Number(r.bytes) || 0,
        type: r.type || "",
      });
    })
    .catch((e) => {
      assetItemViewSet(aid, iid, {
        loading: false,
        missing: true,
        error: String((e && e.message) || e),
      });
    })
    .finally(() => {
      ASSET_ITEM_BUSY.delete(k);
      ASSET_ITEM_LOAD.delete(k);
      assetViewRerenderSoon();
      assetItemsViewRefreshSoon(aid);
    });
  ASSET_ITEM_LOAD.set(k, p);
  return p;
}
/** 等到该条目的库内容就位（已经在飞的那次也会等到，不重复发请求） */
function assetItemViewLoaded(aid, iid) {
  if (!aid || !iid) return Promise.resolve();
  if (ASSET_ITEM_LOAD.has(aid + "|" + iid)) return ASSET_ITEM_LOAD.get(aid + "|" + iid);
  return assetItemViewLoad(aid, iid);
}
/** body 渲染完调用：把该节点还没读到内容的条目补齐 */
function assetItemsEnsure(node) {
  if (!node || !String(node.assetId || "").trim()) return;
  for (const it of assetItems(node)) {
    if (!it.id) continue;
    if (assetItemViewGet(node.assetId, it.id)) continue;
    assetItemViewLoad(node.assetId, it.id);
  }
}
/** 库摘要（assets:scan / itemAdd 返回的 asset）→ 刷新所有绑定该素材的节点端子快照。
    端子唯一口径就是 assetBindNode：先 pushHistory 再改，端子号按标题保号，
    对不上标题的连线断开（一步撤销可复原）。库里只是改了显示名 / 描述时不动端子。 */
function assetApplySummaryToNodes(summary) {
  if (!summary || !summary.id || !S.wf || !Array.isArray(S.wf.nodes)) return 0;
  const nextSig = assetSigOfItems(assetItems(summary));
  const name = String(summary.displayName || summary.folder || "");
  const rel = String(summary.rel || "");
  const desc = String(summary.desc || "");
  const hit = [];
  for (const node of S.wf.nodes) {
    if (!isAssetNode(node) || String(node.assetId) !== String(summary.id))
      continue;
    if (
      assetSigOfItems(assetItems(node)) !== nextSig ||
      String(node.assetRel || "") !== rel ||
      String(node.assetName || "") !== name ||
      String(node.assetDesc || "") !== desc
    )
      hit.push(node);
  }
  if (!hit.length) return 0;
  pushHistory();
  let dropped = 0;
  for (const node of hit) {
    const r = assetBindNode(node, summary);
    if (r) dropped += Number(r.dropped) || 0;
    /* 端子集变了才需要重画：清掉这一批节点的缓存视图（本地未提交的 dirty 文本除外，
       读取时自会保留），并按库里的新条目集重新向库取内容 */
    assetItemsViewPrune(summary);
  }
  for (const node of hit)
    if (typeof clearDownstream === "function") clearDownstream(node.id);
  if (typeof scheduleSave === "function") scheduleSave();
  assetViewRerenderSoon();
  if (dropped)
    toast(
      I18n.t("素材库里的内容条目变了：{n} 条对不上标题的连线已断开（可撤销）", {
        n: dropped,
      }),
      "warn",
    );
  return hit.length;
}
/** 文本条目：失焦提交写盘（内容没变就不碰库）。
 *  与端子同步、设置框编辑走同一条 assetWriteItem：先压撤销快照、记下库里旧文件，
 *  Ctrl+Z 才会把库也一起滚回去（只回滚画布等于「撤销后数据仍被改」）。 */
async function assetItemCommitText(node, it) {
  if (!node || !it || !String(it.id || "").trim()) return false;
  if (!String(node.assetId || "").trim()) return false;
  const view = assetItemViewGet(node.assetId, it.id);
  if (!view || !view.dirty) return false;
  const text = String(view.text || "");
  const r = await assetWriteItem(
    node.assetId,
    it.id,
    { content: text },
    {
      type: "text",
      title: it.title,
      msg: I18n.t("已保存到素材库：") + (it.title || ""),
    },
  );
  if (!r.ok) {
    toast(I18n.t("写入素材库失败：") + (r.error || I18n.t("未知错误")), "err");
    return false;
  }
  if (typeof renderStatus === "function") renderStatus();
  return true;
}
/* 文件选择框的扩展名白名单：文本这一族与主进程 EXT_TYPE（assets-store.js）同一份口径，
   两边不一致会出现「选得到、入库被判成不支持」的孤儿文件。 */
const ASSET_TEXT_EXTS = [
  "txt", "md", "markdown", "json", "jsonc", "yaml", "yml", "csv", "tsv", "xml", "html",
  "htm", "css", "js", "mjs", "cjs", "ts", "tsx", "jsx", "py", "lua", "sh", "bat", "ps1",
  "ini", "log", "srt", "ass", "lrc",
];
const ASSET_PICK_FILTERS = {
  text: { name: "文本", extensions: ASSET_TEXT_EXTS },
  /* SVG 也算图像：选中后由 assetImportFilesInto 光栅化成 360p PNG 再进库 */
  image: { name: "图像", extensions: ["png", "jpg", "jpeg", "webp", "gif", "bmp", "svg"] },
  audio: { name: "音频", extensions: ["wav", "mp3", "flac", "ogg", "m4a"] },
  video: { name: "视频", extensions: ["mp4", "webm", "mov", "mkv", "avi"] },
};
/** 图像 / 音频 / 视频条目：浏览（选择本机文件）→ 复制入库并顶掉旧内容。
    文本条目同一条路：主进程按 utf8 读进来、恒落 .txt（见 assets-store.js readTextSrc）。
    节点 body 与素材设置框共用这一条路（前者只有 node，后者只有 assetId）。 */
function assetItemPickFile(node, it, type) {
  if (!node || !it) return;
  assetItemReplaceFile(String(node.assetId || ""), String(it.id || ""), it.title, type);
}
/** 从本机挑一个文本文件、把正文读进内存（表单里「上传文件…」用：填进正文框，
    用户仍可接着改，点「添加 / 保存」才写库）。读不到（二进制 / 编码异常）就报一句。 */
async function assetPickLocalText() {
  let picked = null;
  try {
    picked = await window.api.fileOpenDialog({
      title: I18n.t("选择要上传的文本文件"),
      filters: [ASSET_PICK_FILTERS.text],
      multi: false,
    });
  } catch (e) {
    return null;
  }
  const p =
    picked && picked.paths && picked.paths.length
      ? picked.paths[0]
      : (picked && picked.path) || "";
  if (!p) return null;
  let rd = null;
  try {
    rd = await window.api.fileReadText(p);
  } catch (_) {
    rd = null;
  }
  if (!rd || !rd.exists) {
    toast(I18n.t("读不到这个文件的文本内容：请改选 .txt / .md 这类纯文本文件"), "err");
    return null;
  }
  return { path: p, content: String(rd.content || "") };
}
/** 表单字段动作：选本机文本文件 → 灌进正文框（标题为空时顺手取文件名，去掉扩展名） */
async function assetFormLoadText(ctx) {
  const hit = await assetPickLocalText();
  if (!hit) return;
  ctx.set("text", hit.content);
  if (!String(ctx.get("title") || "").trim())
    ctx.set("title", String(fileName(hit.path) || "").replace(/\.[^.]+$/, ""));
  toast(
    I18n.t("已载入本机文本：{name}（可继续编辑，点确定才写进素材库）", {
      name: fileName(hit.path),
    }),
    "ok",
  );
}
/** 表单里正文字段共用的一颗「上传文件…」按钮 */
function assetTextUploadFieldAction() {
  return {
    label: I18n.t("上传文件…"),
    title: I18n.t("从本机选一个文本文件（.txt / .md / .json …）把正文读进来，不用手打"),
    run: (ctx) => assetFormLoadText(ctx),
  };
}
async function assetItemReplaceFile(aid, itemId, label, type) {
  aid = String(aid || "").trim();
  itemId = String(itemId || "").trim();
  if (!aid || !itemId) return false;
  const f = ASSET_PICK_FILTERS[type] || ASSET_PICK_FILTERS.image;
  let picked = null;
  try {
    picked = await window.api.fileOpenDialog({
      title: I18n.t("选择") + assetItemTypeLabel(type) + I18n.t("文件"),
      filters: [f],
      multi: false,
    });
  } catch (e) {
    return false;
  }
  const p =
    picked && picked.paths && picked.paths.length
      ? picked.paths[0]
      : (picked && picked.path) || "";
  if (!p) return false;
  const r = await assetWriteItem(aid, itemId, { srcPath: p }, {
    type: type,
    title: label,
    msg: I18n.t("已更换内容：") + (label || "") + I18n.t("（Ctrl+Z 可撤销）"),
  });
  if (!r.ok)
    toast(I18n.t("写入素材库失败：") + (r.error || I18n.t("未知错误")), "err");
  return !!r.ok;
}

/* ════════════ 内容写库：撤销记账 · 端子同步 · 库回滚 ════════════
 * 画布快照（snapshotState）只装 nodes/wires/groups/marks，素材库文件在快照之外；
 * 于是「撤销只回滚画布、库里那份仍是被改过的」等于用户数据丢了。这一节把两侧对齐：
 *   ① 写库前 assetHistorySlot() 压一格画布快照，并把这一格的对象拿在手上；
 *   ② 主进程每次覆盖写都回传 prevVersion（旧文件已被搬进 <素材夹>/.versions/ 的绝对路径）
 *      与 prevEmpty（覆盖前这一项本来就是 0 字节）；
 *   ③ assetRecordEdit 把它们记进那一格的 assetEdits；
 *   ④ undo()/redo()（app.js · stepHistory）换完画布后调 assetRollbackEdits，
 *      按 prevFile 复制回去（空则清回空），并把它自己产生的「旧的现在态」
 *      记到对面那一格上 —— 所以 redo 也能原样贴回来，不需要提前留副本。
 * 端子同步（连入永不自动写库；一律只亮提示，必须点节点上的「覆盖」并在二次确认后才写）
 * 的唯一判据是主进程按字节比的 assets:itemSame —— 画布那张图与库里那张图路径永远不同，
 * 猜路径必然常亮。 */
const ASSET_SYNC_PENDING = new Map(); // aid|iid → 连入的写库形状（「覆盖」亮着的依据）
let _assetRollbackBusy = false;
function assetRollbackBusy() {
  return !!_assetRollbackBusy;
}

/** 压一格「操作前」画布快照，并把真正进栈的那个对象交回来。
 *  pushHistory 有闸（后台写非当前画布 / _skipCanvasHistory）：没压进去就返回 null，
 *  这次写库不记账 —— 旧内容仍在 .versions/ 里，只是撤销不回滚库。 */
function assetHistorySlot() {
  if (typeof snapshotState !== "function" || typeof pushHistory !== "function")
    return null;
  const snap = snapshotState();
  pushHistory(snap);
  const st = (S && S.undoStack) || [];
  return st.length && st[st.length - 1] === snap ? snap : null;
}

/** 把「这次覆盖前库里那份文件」记到某一格快照上（见文件头第 ②③ 步） */
function assetRecordEdit(snap, e) {
  if (!snap || !Array.isArray(snap.assetEdits) || !e) return false;
  const aid = String(e.assetId || "");
  const iid = String(e.itemId || "");
  if (!aid || !iid) return false;
  snap.assetEdits.push({
    assetId: aid,
    itemId: iid,
    type: String(e.type || "text"),
    title: String(e.title || ""),
    /* prevFile ＝ .versions/ 里那份旧文件的绝对路径；"" ＝ 改之前本来就是空的 */
    prevFile: String(e.prevFile || ""),
    prevEmpty: e.prevEmpty !== false,
  });
  return true;
}

/** 内容写库的唯一出口（body 编辑、设置框、端子同步都走这里）。
 *  payload：{content:"…"} | {srcPath:"…"} | {base64:"…"} | {empty:true}
 *  opts：{type,title,light,msg,kind} —— light ＝ 只丢缓存不整框重画（批量同步用） */
async function assetWriteItem(aid, itemId, payload, opts) {
  opts = opts || {};
  aid = String(aid || "").trim();
  itemId = String(itemId || "").trim();
  if (!aid || !itemId) return { ok: false, error: I18n.t("素材或条目不存在") };
  if (!assetsApiOk()) return { ok: false, error: I18n.t("素材库不可用") };
  const slot = assetHistorySlot();
  let r = null;
  /* SVG 当图像用：换文件 / 端子同步送进来的若是 SVG，先按 360p 光栅化成 PNG
     （库里只留位图 —— 下游一律按 png 贴字节；扩展名由主进程按字节对齐成 .png）。 */
  if (payload && payload.srcPath && assetSvgIsPath(payload.srcPath)) {
    const b64 = await assetSvgPngBase64(payload.srcPath);
    if (b64) payload = Object.assign({}, payload, { base64: b64, srcPath: "" });
  }
  try {
    r =
      typeof payload.content === "string"
        ? await window.api.assetsItemUpdateText(aid, itemId, payload.content)
        : await window.api.assetsItemUpdateBytes(aid, itemId, payload || {});
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
  if (!r || !r.ok)
    return { ok: false, error: (r && r.error) || I18n.t("未知错误") };
  /* noop ＝ 主进程判定「源就是这一条此刻那份」，什么都没变：不记撤销账，
     并且把刚才为这次写库压的空快照退回去（否则白占一格 Ctrl+Z） */
  if (r.noop) {
    const st = (S && S.undoStack) || [];
    if (slot && st.length && st[st.length - 1] === slot) st.pop();
    return { ok: true, item: r.item, asset: r.asset, noop: true };
  }
  assetRecordEdit(slot, {
    assetId: aid,
    itemId: itemId,
    type: opts.type || (r.item && r.item.type) || "text",
    title: opts.title || (r.item && r.item.title) || "",
    prevFile: r.prevVersion || "",
    prevEmpty: r.prevEmpty !== false,
  });
  /* 落盘后库里那份就是新的：缓存必须作废，body 才会重新向库读一次 */
  assetItemViewInvalidate(aid, itemId);
  /* 行内摘要同理：这一条的实体文件已经换了内容（文本就地改写常是同一路径） */
  assetPvForgetHead(r.item && r.item.absPath);
  ASSET_SYNC_PENDING.delete(assetViewKey(aid, itemId));
  if (opts.light) {
    if (typeof scheduleSave === "function") scheduleSave();
    assetViewRerenderSoon();
  } else await assetAfterLibWrite(r.asset, opts.msg, opts.kind);
  return {
    ok: true,
    item: r.item,
    asset: r.asset,
    prevFile: r.prevVersion || "",
    prevEmpty: r.prevEmpty !== false,
  };
}

/** 该条目端子上此刻有没有「连进来了但库里还没有」的新内容（决定「覆盖」亮不亮） */
function assetItemSyncPending(node, idx) {
  if (!node || !isAssetNode(node)) return false;
  const it = assetItems(node)[Number(idx)];
  if (!it || !it.id || !String(node.assetId || "").trim()) return false;
  return ASSET_SYNC_PENDING.has(assetViewKey(node.assetId, it.id));
}
/** 亮着的那份是什么（tooltip 用；没有则 null） */
function assetItemSyncValue(node, idx) {
  const it = node ? assetItems(node)[Number(idx)] : null;
  if (!it || !it.id) return null;
  return ASSET_SYNC_PENDING.get(assetViewKey(node.assetId, it.id)) || null;
}
/** 一个条目端子的同步检查，返回 "pending"（「覆盖」亮起，等用户确认才写库）/
 *  "same"（连入的就是库里这份）/ "none"（没连线或没值）。
 *  需求口径：连入端子只做检查、永不自动写库 —— 库里这条是空的也一样，必须用户点节点上的
 *  「覆盖」并在二次确认后才换进去（可撤销）；同一条线反复跑不会反复写盘。 */
async function assetSyncCheckPort(node, idx) {
  if (!isAssetNode(node)) return "none";
  const items = assetItems(node);
  const i = Number(idx);
  const it = items[i];
  const aid = String(node.assetId || "").trim();
  if (!it || !it.id || !aid) return "none";
  if (typeof assetNodeIsLost === "function" && assetNodeIsLost(node)) return "none";
  const key = assetViewKey(aid, it.id);
  const inb =
    typeof assetPortInboundValue === "function"
      ? assetPortInboundValue(node, i)
      : null;
  const emptyIn =
    !inb ||
    (inb.kind === "text"
      ? !String(inb.text || "").trim()
      : !String(inb.path || "").trim());
  if (emptyIn) {
    ASSET_SYNC_PENDING.delete(key);
    return "none";
  }
  const payload =
    it.type === "text"
      ? { content: String(inb.text || "") }
      : { srcPath: String(inb.path || "") };
  /* 「库里这一条此刻是不是就是连进来的这份」一律问主进程按字节判。
     不拿扫描摘要 / 视图缓存里的 bytes 猜：那两者都可能滞后（light 写盘只丢缓存、不重扫），
     凭滞后值判同会让「覆盖」提示该亮时亮不起来（或反之常亮）。 */
  let cmp = null;
  try {
    cmp = await window.api.assetsItemSame(aid, it.id, payload);
  } catch (_) {
    cmp = null;
  }
  if (!cmp || !cmp.ok) return "none"; // 素材 / 条目此刻找不到：不亮也不硬写
  /* 库里这条空不空都不写库：空条目原本会自动同步，现已改为只亮提示，等用户点「覆盖」并确认 */
  if (cmp.same) {
    ASSET_SYNC_PENDING.delete(key);
    return "same";
  }
  ASSET_SYNC_PENDING.set(key, inb);
  return "pending";
}
/** 点「覆盖」：把这一条输入端子连入的内容换进素材库
 *  （写盘前由用户二次确认；旧内容进 .versions，可撤销） */
async function assetItemSyncFromPort(node, idx) {
  const items = assetItems(node);
  const i = Number(idx);
  const it = items[i];
  const aid = String((node && node.assetId) || "").trim();
  if (!it || !it.id || !aid) return;
  let inb = ASSET_SYNC_PENDING.get(assetViewKey(aid, it.id));
  /* 没跑过一轮（内存里没记下这份值）也允许直接点：当场按端子连线取一次值 */
  if (!inb && typeof assetPortInboundValue === "function")
    inb = assetPortInboundValue(node, i);
  if (!inb) {
    toast(I18n.t("这个端子目前没有连入内容"), "warn");
    return;
  }
  /* 覆盖是破坏性写库：先由用户二次确认；取消即原样返回，不写盘、不记撤销账 */
  const sure = await confirmDialog(
    I18n.t(
      "用该端子连入的内容覆盖素材库条目「{title}」？原有内容会进历史版本，可 Ctrl+Z 撤销。",
      { title: it.title },
    ),
    {
      title: I18n.t("覆盖素材内容"),
      okText: I18n.t("覆盖"),
      danger: true,
    },
  );
  if (!sure) return;
  const r = await assetWriteItem(
    aid,
    it.id,
    it.type === "text"
      ? { content: String(inb.text || "") }
      : { srcPath: String(inb.path || "") },
    {
      type: it.type,
      title: it.title,
      msg: I18n.t("已覆盖到素材库：") + it.title + I18n.t("（Ctrl+Z 可撤销）"),
    },
  );
  if (!r.ok)
    toast(I18n.t("覆盖失败：") + (r.error || I18n.t("未知错误")), "err");
}
/** 执行前把这条链要用到的素材内容读齐，并做一次端子同步检查。
 *  「读齐」是必须的：valueForInput 是同步取值，库里那份正文得先在缓存里。 */
async function assetRunPrepare(node) {
  if (!isAssetNode(node) || !String(node.assetId || "").trim()) return false;
  if (!assetsApiOk()) return false;
  await assetLinkVerify(false); // 失联判定的前提：至少扫过一次
  if (typeof assetNodeIsLost === "function" && assetNodeIsLost(node)) return false;
  const aid = String(node.assetId);
  const items = assetItems(node);
  await Promise.all(
    items.map((it) => (it.id ? assetItemViewLoaded(aid, it.id) : null)),
  );
  let pend = 0;
  for (let i = 0; i < items.length; i++) {
    const s = await assetSyncCheckPort(node, i);
    if (s === "pending") pend++;
  }
  /* 只做检查、不写库：连入不自动覆写，等用户点节点上的「覆盖」并确认；这里最多重画提示 */
  if (pend) assetViewRerenderSoon();
  return true;
}
/** 引擎在 playNodeBody 里调用：本节点自身 + 喂给它的那些素材节点先备好 */
async function assetPrepareForRun(node) {
  if (!node || !S.wf) return;
  const jobs = [];
  if (isAssetNode(node)) jobs.push(assetRunPrepare(node));
  for (const w of wiresTo(node.id)) {
    const src = nodeById(w.from);
    if (isAssetNode(src)) jobs.push(assetRunPrepare(src));
  }
  if (jobs.length) await Promise.all(jobs);
}
/** 引擎在 playNode 末尾调用：本节点刚产出的值若直接喂进某个素材端子，同步检查一遍。
 *  只点亮「覆盖」提示，绝不自动写库（写库唯一出口是用户点「覆盖」+ 二次确认）。 */
async function assetSyncConsumers(node) {
  if (!node || !S.wf || !Array.isArray(S.wf.wires)) return;
  const jobs = [];
  for (const w of S.wf.wires) {
    if (!w || w.rel || w.from !== node.id) continue;
    if (typeof wireFromIsControl === "function" && wireFromIsControl(w)) continue;
    const to = nodeById(w.to);
    if (!isAssetNode(to) || !String(to.assetId || "").trim()) continue;
    if (typeof assetNodeIsLost === "function" && assetNodeIsLost(to)) continue;
    jobs.push(
      (async () => {
        const i = Number(w.toIndex || 0);
        const items = assetItems(to);
        if (!items[i]) return;
        await assetItemViewLoaded(to.assetId, items[i].id);
        await assetSyncCheckPort(to, i);
      })(),
    );
  }
  if (!jobs.length) return;
  await Promise.all(jobs);
  assetViewRerenderSoon();
}
/** 按快照上记的那笔账，把库里这一条还原成改之前的样子 */
function assetRestoreEdit(e) {
  const aid = String((e && e.assetId) || "");
  const iid = String((e && e.itemId) || "");
  if (!aid || !iid || !assetsApiOk()) return Promise.resolve({ ok: false });
  const abs = String((e && e.prevFile) || "");
  /* 有旧文件 → 从 .versions/ 复制回来（扩展名跟着旧文件走）；
     没有 → 这一条改之前就是空的，清回空（撤销一次「覆盖」的落点） */
  if (abs) return window.api.assetsItemUpdateBytes(aid, iid, { srcPath: abs });
  if (String((e && e.type) || "") === "text")
    return window.api.assetsItemUpdateText(aid, iid, "");
  return window.api.assetsItemUpdateBytes(aid, iid, { empty: true });
}
/** 撤销 / 重做的库侧：倒序回滚这批改动，并把回滚自身产生的「旧的现在态」
 *  记到 targetSnap（对面那一格）上，于是反方向也能原样走回来。 */
async function assetRollbackEdits(edits, targetSnap) {
  const list = (edits || []).filter((e) => e && e.assetId && e.itemId);
  if (!list.length) return { done: 0, failed: 0 };
  _assetRollbackBusy = true;
  let done = 0;
  let failed = 0;
  const touched = new Set();
  try {
    for (let i = list.length - 1; i >= 0; i--) {
      const e = list[i];
      let r = null;
      try {
        r = await assetRestoreEdit(e);
      } catch (_) {
        r = null;
      }
      if (!r || !r.ok) {
        failed++;
        continue;
      }
      done++;
      touched.add(String(e.assetId));
      assetItemViewInvalidate(String(e.assetId), String(e.itemId));
      assetRecordEdit(targetSnap, {
        assetId: e.assetId,
        itemId: e.itemId,
        type: (r.item && r.item.type) || e.type,
        title: e.title,
        prevFile: r.prevVersion || "",
        prevEmpty: r.prevEmpty !== false,
      });
    }
    await assetRescan();
    for (const aid of touched) assetItemsViewInvalidateAll(aid);
    if (assetLibOpen()) paintAssetLib();
    if (assetSettingsOpen()) paintAssetSettings();
    assetViewRerenderSoon();
    if (typeof scheduleSave === "function") scheduleSave();
  } finally {
    _assetRollbackBusy = false;
  }
  return { done: done, failed: failed };
}

/* ════════════════ 素材设置对话框：显示名 / 描述 ＋ 内容条目 CRUD ════════════════
 * 一张表管住「库里那份素材」与「画布上的端子」，写入永远只有一个方向：
 *   ① 先写库（api.assets*）；② 拿库回来的新摘要贴到画布上绑定该素材的每个节点
 *   （assetApplySummaryToNodes → assetBindNode → assetItemPerm → assetRemapItemWires）。
 * 于是端子天然跟着条目走：
 *   · 改标题 → 端子 title 变、序号不变（id 认得出＝同一条目，线不甩）；
 *   · 增条目 → 末尾多一对端子；
 *   · 删条目 → 只断这一对的连线、后面的端子号顺移，整步进撤销栈（Ctrl+Z 复原节点与线）；
 *   · 重排 → perm 口径与 app.js · fnToolMoveParam 逐字一致（把 from 移到 to、中间顺移一格），
 *     不另发明一套数法；条目顺序落盘后，别的画布下次打开 / 刷新按库为准。
 * 画布快照管不到库文件，库那侧的安全垫在 T1：覆盖进 .versions/、删除进 .trash/。 */
const ASSET_SET = {
  open: false,
  id: "", // 正在设置的素材 id（真源在库里，这里只记身份）
  dragFrom: -1, // 行拖动的源行号，-1 = 无拖拽
};

function assetSettingsOpen() {
  return !!ASSET_SET.open;
}
/** 当前设置对象：一律现从扫描结果里取（库为真源），取不到＝素材没了 */
function assetSettingsAsset() {
  return ASSET_SET.id ? assetSummaryById(ASSET_SET.id) : null;
}

/* ── 编辑目标：设置框与素材库右栏详情共用同一套写库动作，只有「改的是哪份素材」不同 ──
   assetEditAssetId(a) ＝ 本次写库该带的素材 id；assetEditAssetFor(a) ＝ 本次编辑目标的完整摘要
   （右栏详情传所选素材 a；设置框不传 → 回落 ASSET_SET 的素材）。 */
function assetEditAssetId(a) {
  const id = a && a.id ? a.id : ASSET_SET.id;
  return String(id || "").trim();
}
function assetEditAssetFor(a) {
  const id = a && a.id ? String(a.id) : String(ASSET_SET.id || "");
  if (!id) return null; // 没有编辑目标：右栏详情与设置框都不该有可改的行
  /* 库为真源：能按 id 取到就用扫描结果里此刻那份，取不到才回落到调用方给的快照 */
  return assetSummaryById(id) || (a && a.id ? a : null);
}
/** 一次库写入的统一收尾（设置框与右栏详情共用）：
    a ＝ 本次编辑目标，summary ＝ 库回来的新摘要；走与 assetAfterLibWrite 同一条路
    （同步绑定节点的端子快照 → 重扫 → 重画素材库 / 设置框 / 画布 → 回执）。 */
async function assetEditAfterWrite(a, summary, msg, kind) {
  const target = assetEditAssetFor(a);
  /* 写完把目标所在分类留在展开态：左树里刚动过的素材别因为重画而缩回去 */
  if (target && target.id) ASSET_LIB.expanded[String(target.catRel || "")] = true;
  return assetAfterLibWrite(summary, msg, kind);
}
/** 设置框正在改的那份摘要（打开时若还没扫过库，先补一次静默扫描） */
async function openAssetSettings(ref) {
  const id = String((ref && ref.id) || "").trim();
  if (!id) return;
  if (!assetsApiOk()) {
    toast(I18n.t("素材库不可用（本机存储接口未就绪）"), "err");
    return;
  }
  ASSET_SET.open = true;
  ASSET_SET.id = id;
  const host = ensureAssetSetDlg();
  host.classList.add("on");
  /* 焦点收进本框：Esc 归最上面这张框（否则会落到下面的素材库框上） */
  try {
    host.focus();
  } catch (_) {}
  paintAssetSettings();
  if (!ASSET_LIB.scanned) {
    await assetLinkVerify(false);
    if (ASSET_SET.open) paintAssetSettings();
  }
}

function closeAssetSettings() {
  ASSET_SET.open = false;
  ASSET_SET.id = "";
  ASSET_SET.dragFrom = -1;
  /* 悬停浮层挂在 body 上（不在设置框内），关框要自己收 */
  assetPvDropHost();
  const host = document.getElementById("assetSetDlg");
  if (host) host.classList.remove("on");
}

function ensureAssetSetDlg() {
  let host = document.getElementById("assetSetDlg");
  if (host) return host;
  host = document.createElement("div");
  host.id = "assetSetDlg";
  host.className = "mt-dialog asset-set-dlg";
  host.tabIndex = -1;
  host.innerHTML =
    '<div class="mt-dialog-box asset-set-box" role="dialog" aria-modal="true">' +
    '<div class="asset-lib-head">' +
    '<b id="assetSetTitle"></b>' +
    '<span class="asset-lib-rootpath" id="assetSetRel"></span>' +
    '<span class="asset-lib-spacer"></span>' +
    '<button type="button" class="mini" id="assetSetRevealBtn"></button>' +
    '<button type="button" class="mini" id="assetSetRefreshBtn"></button>' +
    '<button type="button" class="mini node-guide-x" id="assetSetClose">✕</button>' +
    "</div>" +
    '<div class="asset-set-body" id="assetSetBody"></div>' +
    '<div class="asset-lib-foot" id="assetSetFoot"></div>' +
    "</div>";
  document.body.appendChild(host);
  host.querySelector("#assetSetClose").onclick = () => closeAssetSettings();
  host.querySelector("#assetSetRevealBtn").onclick = () => assetSetReveal();
  host.querySelector("#assetSetRefreshBtn").onclick = () => assetSetRefresh();
  /* persistent：素材库设置窗，点蒙层不关，只走 ✕ / Esc */
  host.addEventListener("keydown", (ev) => {
    if (ev.key !== "Escape") return;
    /* 压在上面的确认框 / 表单框先收 Esc（它们各自处理），这里不抢 */
    const up = document.getElementById("mtDialog");
    if (up && up.classList.contains("on")) return;
    if (document.getElementById("assetFormDlg")) return;
    ev.preventDefault();
    ev.stopPropagation();
    closeAssetSettings();
  });
  return host;
}

/** 一次库写入的统一收尾：新摘要 → 画布节点（含 pushHistory 与端子重映射）→ 重扫 → 重画。
    msg 为成功后的一句回执（不传则不提示）。
    重画不能只挂在 assetApplySummaryToNodes 上：它按「端子集签名」判定，只改正文 / 换文件
    时条目集没变 → 它会提前返回，body 里那条缓存就永远停在旧内容上。 */
async function assetAfterLibWrite(summary, msg, kind) {
  if (summary && summary.id) assetApplySummaryToNodes(summary);
  await assetRescan();
  if (S.wf) scheduleSave();
  if (assetLibOpen()) paintAssetLib();
  if (assetSettingsOpen()) paintAssetSettings();
  assetViewRerenderSoon();
  if (msg) toast(msg, kind || "ok");
  return true;
}

/* 忙闸门：同一时刻只允许一个写库动作在飞（与素材库主框共用一把锁） */
async function assetSetBusyRun(fn) {
  if (ASSET_LIB.busy) return false;
  ASSET_LIB.busy = true;
  try {
    return await fn();
  } finally {
    ASSET_LIB.busy = false;
  }
}

function assetSetReveal() {
  const a = assetSettingsAsset();
  if (!a || !ASSET_LIB.root) {
    toast(I18n.t("素材已失联：在素材库里找不到对应文件夹"), "warn");
    return;
  }
  window.api.shellShowItem(ASSET_LIB.root + "/" + String(a.rel || ""));
}

async function assetSetRefresh() {
  await assetRescan();
  if (assetLibOpen()) paintAssetLib();
  if (ASSET_SET.open) paintAssetSettings();
}

/* ── 条目行：库摘要 items 的展示形状（标题 / 类型口径与端子完全同一份） ── */
function assetSetRows(a) {
  const norm = assetItems(a || {});
  const raw = {};
  for (const it of (a && a.items) || []) if (it) raw[String(it.id)] = it;
  return norm.map((it, i) => {
    const o = raw[it.id] || {};
    return {
      id: it.id,
      title: it.title,
      type: it.type,
      idx: i,
      file: String(o.file || ""),
      absPath: String(o.absPath || ""),
      bytes: Number(o.bytes) || 0,
      missing: !!o.missing,
    };
  });
}

function paintAssetSettings() {
  const host = ensureAssetSetDlg();
  const a = assetSettingsAsset();
  if (!a) {
    /* 还没扫过库：此刻「找不到」并不说明素材没了，先给等待态，别误报成被关闭 */
    if (!ASSET_LIB.scanned) {
      host.classList.add("on");
      host.querySelector("#assetSetTitle").textContent = I18n.t("素材设置");
      host.querySelector("#assetSetRel").textContent = "";
      const wait = host.querySelector("#assetSetBody");
      wait.innerHTML = "";
      wait.appendChild(
        assetEl("div", "asset-lib-empty", I18n.t("正在读取素材库…")),
      );
      host.querySelector("#assetSetFoot").innerHTML = "";
      return;
    }
    /* 素材在别处被删了 / 换了根目录：设置框没有可改的对象，直接收掉并说明 */
    const b = host.querySelector("#assetSetTitle");
    if (b) b.textContent = I18n.t("素材设置");
    if (ASSET_SET.open) {
      ASSET_SET.open = false;
      ASSET_SET.id = "";
      host.classList.remove("on");
      toast(
        I18n.t("该素材已不在素材库里（可能被删除或换了根目录），素材设置已关闭"),
        "warn",
      );
    }
    return;
  }
  ASSET_SET.open = true;
  const pick = ASSET_LIB.mode === "pick";
  host.querySelector("#assetSetTitle").textContent = pick
    ? I18n.t("素材设置（绑定选择中）")
    : I18n.t("素材设置");
  const rel = host.querySelector("#assetSetRel");
  rel.textContent = a.rel || "";
  rel.title = I18n.t("素材文件夹（资源管理器里也能直接整理）") + "\n" + ASSET_LIB.root;
  const rv = host.querySelector("#assetSetRevealBtn");
  rv.textContent = I18n.t("在文件夹中显示");
  rv.title = I18n.t("打开这个素材在素材库里的文件夹");
  const rb = host.querySelector("#assetSetRefreshBtn");
  rb.textContent = I18n.t("刷新");
  rb.title = I18n.t("重新扫描素材库，取库里此刻的内容");
  paintAssetSetBody(host.querySelector("#assetSetBody"), a);
  paintAssetSetFoot(host.querySelector("#assetSetFoot"), a);
}

function paintAssetSetBody(box, a) {
  /* 重画＝行全部重建：先把浮层与里面那只播放器收掉（否则留下看不见声源的声音） */
  assetPvDropHost();
  box.innerHTML = "";
  /* ── 资料区：显示名 / 描述（改动失焦即写库） ── */
  const meta = assetEl("div", "asset-set-meta");
  const nmLab = assetEl("label", null, I18n.t("显示名称"));
  const nm = document.createElement("input");
  nm.type = "text";
  nm.className = "asset-form-input";
  nm.value = String(a.displayName || a.folder || "");
  nm.placeholder = I18n.t("例如：主角人设 / 片头音乐");
  const dsLab = assetEl("label", null, I18n.t("描述"));
  const ds = document.createElement("textarea");
  ds.className = "asset-form-input";
  ds.rows = 2;
  ds.value = String(a.desc || "");
  ds.placeholder = I18n.t("这个素材装的是什么（只给人看，不影响端子）");
  /* 资料改动＝失焦即写库（与节点「设置」跳窗里的字段同一口径） */
  nm.addEventListener("change", () => assetSetSaveMeta(nm.value, ds.value));
  ds.addEventListener("change", () => assetSetSaveMeta(nm.value, ds.value));
  /* 单行框里 Enter ＝ 提交（走 change 同一条路）；多行描述里 Enter 是换行 */
  nm.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      nm.blur();
    }
  });
  const row1 = assetEl("div", "asset-set-mrow");
  row1.append(nmLab, nm);
  const row2 = assetEl("div", "asset-set-mrow");
  row2.append(dsLab, ds);
  meta.append(row1, row2);
  box.appendChild(meta);
  box.appendChild(
    assetEl(
      "div",
      "asset-set-tip",
      I18n.t(
        "内容条目＝节点上的一对端子：这里的标题就是端子名，这里的顺序就是端子顺序。改动直接写进素材库，画布上所有绑定该素材的节点一起跟着变。",
      ),
    ),
  );
  /* ── 条目工具条（与素材库右栏详情共用同一份：assetAddItemBar） ── */
  box.appendChild(assetAddItemBar(a));
  /* ── 条目列表（⠿ 拖动 ＋ ▲▼ 逐格；顺序即端子顺序） ── */
  const rows = assetSetRows(a);
  const list = assetEl("div", "asset-set-rows");
  list.id = "assetSetRows";
  if (!rows.length) {
    list.appendChild(
      assetEl(
        "div",
        "asset-lib-empty",
        I18n.t(
          "还没有内容：点上方「＋ 文本」上传本机文本文件（或手写一条空正文），或「＋ 图像 / 音频 / 视频」从本机选文件入库。",
        ),
      ),
    );
  }
  const ctx = { asset: a, holder: ASSET_SET, repaint: () => paintAssetSettings() };
  for (let i = 0; i < rows.length; i++)
    list.appendChild(assetSetRow(rows[i], i, rows.length, ctx));
  /* 外部文件拖到条目区＝追加成这份素材的内容条目（提示块 ＋ 落点接线，与右栏详情同一份） */
  list.appendChild(assetDropZoneEl("add"));
  box.appendChild(list);
  /* 容器级拖放：拖到列表下方空白 = 移到末尾（与参数面板同一口径） */
  assetWireListDrop(
    list,
    ASSET_SET,
    (from, to) => assetSetMoveItem(from, to, a),
  );
  assetWireFileDrop(list, { holder: ASSET_SET, target: () => a });
}

/* 「内容」条目工具条：＋ 文本（上传 / 手写）/ ＋ 图像 / ＋ 音频 / ＋ 视频
   —— 素材设置框与素材库右栏详情两处共用；a ＝ 本次编辑的素材（不传 → 设置框那份）。 */
function assetAddItemBar(a) {
  const bar = assetEl("div", "asset-set-bar");
  bar.appendChild(assetEl("b", null, I18n.t("内容")));
  bar.appendChild(assetEl("span", "asset-lib-spacer"));
  /* 文本：上传本机文本文件（可多选）或手写一条空正文，两条路并列 —— 不再只有「手动编辑」 */
  assetSetAddTextBtn(bar, a);
  const addMap = [
    ["image", I18n.t("＋ 图像"), I18n.t("从本机选图像文件复制入库（可多选）")],
    ["audio", I18n.t("＋ 音频"), I18n.t("从本机选音频文件复制入库（可多选）")],
    ["video", I18n.t("＋ 视频"), I18n.t("从本机选视频文件复制入库（可多选）")],
  ];
  for (const [type, label, tip] of addMap) {
    const b = assetBtn(label, null, tip);
    b.onclick = () => assetSetAddMedia(type, a);
    bar.appendChild(b);
  }
  return bar;
}

/* ── 条目行的 ⠿ 拖动 + 落点高亮：设置框与右栏详情共用同一套手感 ──
   holder ＝ 拖拽状态宿主（ASSET_SET / ASSET_LIB，各有 dragFrom）；move(from,to) ＝ 落库重排；
   repaint ＝ 「拖到一半松手 / 落点无效」时复位列表。返回的把手由调用方插进行里。 */
function assetWireRowDrag(row, i, holder, repaint, move) {
  const grip = assetEl("span", "asset-set-grip", "⠿");
  grip.draggable = true;
  grip.title = I18n.t(
    "拖动把手调整内容顺序（端子与已连数据线随内容移位 · ▲▼ 可逐格移动）",
  );
  grip.addEventListener("dragstart", (ev) => {
    holder.dragFrom = i;
    row.classList.add("asset-set-dragging");
    if (ev.dataTransfer) {
      ev.dataTransfer.effectAllowed = "move";
      try {
        ev.dataTransfer.setData("text/plain", String(i));
      } catch (_) {}
    }
  });
  grip.addEventListener("dragend", () => {
    /* drop 已经清过拖拽态并触发重画；只有「拖到一半松手 / 落点无效」才需要自己复位 */
    const cancelled = holder.dragFrom >= 0;
    assetClearRowDrag(row.parentElement, holder);
    if (cancelled) repaint();
  });
  row.addEventListener("dragover", (ev) => {
    if (holder.dragFrom < 0 || holder.dragFrom === i) return;
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
    const list = row.parentElement;
    if (list)
      list
        .querySelectorAll(".asset-set-drop-before,.asset-set-drop-after")
        .forEach((el) =>
          el.classList.remove("asset-set-drop-before", "asset-set-drop-after"),
        );
    const rect = row.getBoundingClientRect();
    row.classList.add(
      ev.clientY < rect.top + rect.height / 2
        ? "asset-set-drop-before"
        : "asset-set-drop-after",
    );
  });
  row.addEventListener("dragleave", () =>
    row.classList.remove("asset-set-drop-before", "asset-set-drop-after"),
  );
  row.addEventListener("drop", (ev) => {
    if (holder.dragFrom < 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    const from = holder.dragFrom;
    const rect = row.getBoundingClientRect();
    const before = ev.clientY < rect.top + rect.height / 2;
    const list = row.parentElement;
    assetClearRowDrag(list, holder);
    /* 落点按移动前的行号算：前半＝插到它前面，后半＝插到它后面 */
    let to = i;
    if (from < i) to = before ? i - 1 : i;
    else to = before ? i : i + 1;
    move(from, to);
  });
  return grip;
}

/* 容器级落点：拖到列表空白 = 移到末尾（两个列表同一口径） */
function assetWireListDrop(list, holder, move) {
  list.addEventListener("dragover", (ev) => {
    if (holder.dragFrom < 0) return;
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
  });
  list.addEventListener("drop", (ev) => {
    if (holder.dragFrom < 0) return;
    const rowEl =
      ev.target && ev.target.closest ? ev.target.closest(".asset-set-row") : null;
    if (rowEl) return; // 行内落点由该行处理
    ev.preventDefault();
    const from = holder.dragFrom;
    const n = list.querySelectorAll(".asset-set-row").length;
    assetClearRowDrag(list, holder);
    move(from, n - 1);
  });
}

/* 清拖拽态：复位宿主记的行号，并摘掉行的拖动 / 落点视觉态 */
function assetClearRowDrag(list, holder) {
  holder.dragFrom = -1;
  if (!list) return;
  list
    .querySelectorAll(".asset-set-dragging,.asset-set-drop-before,.asset-set-drop-after")
    .forEach((el) =>
      el.classList.remove(
        "asset-set-dragging",
        "asset-set-drop-before",
        "asset-set-drop-after",
      ),
    );
}

/* ── 从 Windows 资源管理器拖入文件 / 文件夹：素材库与素材设置框统一落点 ──────
   一个入口 assetWireFileDrop(el, opts) 挂 dragenter / dragover / dragleave / drop：
     · 取路径必须走 window.api.getPathForFile（Electron 39 里 File.path 已不存在）；
       桥不在（老壳 / 非桌面环境）就整个不接管，既有内部拖拽照旧。
     · 内部拖拽优先：条目行重排（holder.dragFrom ≥ 0）与侧栏文件拖拽
       （application/x-mtnode-files）一律放过，落点冲突时内部赢。
     · 拖放期间只加 / 去 .asset-drop-hot 视觉态与提示块文案，写库全在 drop 里做。
   opts:
     · target()  → 追加目标的素材摘要（有值＝追加内容条目；空 / 不传＝新建素材）
     · catRel    → 新建素材落进哪个分类（字符串或函数；缺省＝当前选中分类）
     · holder    → 该区域的内部拖拽状态宿主（ASSET_LIB / ASSET_SET）
     · skip(t)   → 真＝这一层不接管（交给更里层的落点，避免套娃高亮）
   返回 true ＝ 已接管。 */
const ASSET_DROP_INTERNAL = "application/x-mtnode-files";

/* DataTransfer.types 的定长快照（类数组，直接 indexOf 用不了） */
function assetDropTypes(ev) {
  const dt = ev && ev.dataTransfer;
  if (!dt || !dt.types) return [];
  const out = [];
  for (let i = 0; i < dt.types.length; i++) out.push(String(dt.types[i]));
  return out;
}
/* 外部文件拖入？（types 缺 Files 时用 files 兜底，兼容壳里 types 不全的情况） */
function assetDropHasFiles(ev) {
  const dt = ev && ev.dataTransfer;
  if (!dt) return false;
  if (dt.files && dt.files.length) return true;
  return assetDropTypes(ev).indexOf("Files") >= 0;
}
/* 内部拖拽？（行重排 / 侧栏文件拖入画布）—— 外部文件落点必须先让开 */
function assetDropIsInternal(ev, holder) {
  if (holder && Number(holder.dragFrom) >= 0) return true;
  const types = assetDropTypes(ev);
  if (types.indexOf(ASSET_DROP_INTERNAL) >= 0) return true;
  /* 左树自己的重排拖动也一律算内部：绝不能顺手当成「外部文件拖入」 */
  return types.indexOf(ASSET_TREE_MIME) >= 0;
}
/* 从 DataTransfer 里取本机绝对路径（去重；缺桥 = 空数组） */
function assetDropPathsOf(ev) {
  const api = window.api || {};
  if (typeof api.getPathForFile !== "function") return [];
  const dt = ev && ev.dataTransfer;
  if (!dt || !dt.files) return [];
  const out = [];
  for (let i = 0; i < dt.files.length; i++) {
    let p = "";
    try {
      p = String(api.getPathForFile(dt.files[i]) || "");
    } catch (_) {
      p = "";
    }
    if (p && out.indexOf(p) < 0) out.push(p);
  }
  return out;
}

/* 落点提示块（.asset-drop-zone）：常态说「拖入…即可添加」，拖到头上时改说「松开即可添加」 */
function assetDropZoneEl(kind) {
  const z = assetEl("div", "asset-drop-zone");
  z.dataset.idle =
    kind === "new"
      ? I18n.t("将新建素材") + " · " + I18n.t("拖入本机文件 / 文件夹即可添加")
      : I18n.t("拖入本机文件 / 文件夹即可添加");
  z.textContent = z.dataset.idle;
  return z;
}
/* 落点高亮：容器与它里面的提示块一起点亮（提示块文案同时切到「松开即可添加」） */
function assetDropHotSet(el, on) {
  if (!el) return;
  el.classList.toggle("asset-drop-hot", !!on);
  const zones = el.querySelectorAll ? el.querySelectorAll(".asset-drop-zone") : [];
  for (let i = 0; i < zones.length; i++) {
    zones[i].classList.toggle("asset-drop-hot", !!on);
    zones[i].textContent = on
      ? I18n.t("松开即可添加")
      : String(zones[i].dataset.idle || "");
  }
}

/** 给一个落点挂外部文件拖放。el ＝ 落点元素；opts 见本节开头。 */
function assetWireFileDrop(el, opts) {
  if (!el) return false;
  opts = opts || {};
  const api = window.api || {};
  /* 桥不在就不接管：内部拖拽 / 老壳照旧 */
  if (
    typeof api.getPathForFile !== "function" ||
    typeof api.assetsPathKind !== "function"
  )
    return false;
  const holder = opts.holder || null;
  /* 更里层有落点时不接管这一层（否则套娃高亮、外层先吃掉事件） */
  const skipAt = (ev) => {
    if (!opts.skip) return false;
    const t = ev && ev.target;
    return !!(t && t.closest && opts.skip(t));
  };
  const live = (ev) =>
    assetDropHasFiles(ev) && !assetDropIsInternal(ev, holder) && !skipAt(ev);
  el.addEventListener("dragenter", (ev) => {
    if (!live(ev)) return;
    ev.preventDefault();
    assetDropHotSet(el, true);
  });
  el.addEventListener("dragover", (ev) => {
    if (!live(ev)) return;
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = "copy";
    assetDropHotSet(el, true);
  });
  el.addEventListener("dragleave", (ev) => {
    /* 移到自己的子元素也算 leave：指针还在里面就不摘高亮 */
    if (ev.relatedTarget && el.contains && el.contains(ev.relatedTarget)) return;
    assetDropHotSet(el, false);
  });
  el.addEventListener("drop", (ev) => {
    assetDropHotSet(el, false);
    if (!live(ev)) return;
    const paths = assetDropPathsOf(ev);
    ev.preventDefault();
    ev.stopPropagation();
    if (!paths.length) return;
    assetDropHandle(paths, opts);
  });
  return true;
}

/* 库右栏此刻的追加目标：详情态＝正在看的那份素材；卡片态＝无目标（落点用来新建素材） */
function assetDropLibTarget() {
  if (ASSET_LIB.mode !== "manage" || !ASSET_LIB.selAssetId) return null;
  return assetSummaryById(ASSET_LIB.selAssetId);
}

/* 一次拖入的总分流：有追加目标＝追加内容条目，否则在指定 / 当前分类下新建素材 */
async function assetDropHandle(paths, opts) {
  if (ASSET_LIB.busy) return; // 写库忙：不重复接管，避免并发写库
  const target = typeof opts.target === "function" ? opts.target() : null;
  if (target && target.id) return assetDropAppend(target, paths);
  let cat = typeof opts.catRel === "function" ? opts.catRel() : opts.catRel;
  if (cat == null) cat = ASSET_LIB.selCat;
  return assetDropNewAsset(paths, String(cat || ""));
}

/* 逐个问主进程「这是文件还是文件夹」（只读判定，不落任何数据） */
async function assetDropPathKinds(paths) {
  const out = [];
  for (const p of paths) {
    let k = { path: p, kind: "", name: "" };
    try {
      const r = await window.api.assetsPathKind(p);
      if (r && r.ok)
        k = { path: p, kind: String(r.kind || ""), name: String(r.name || "") };
    } catch (_) {}
    out.push(k);
  }
  return out;
}
/* 文件名 → 默认素材名（去掉扩展名） */
function assetDropBaseName(n) {
  const s = String(n || "");
  return s.replace(/\.[^./\\]+$/, "") || s;
}

/* 落点①：左树分类行 / 卡片网格空白 / 库框主体 —— 弹命名框，新建一个素材装这批文件 */
async function assetDropNewAsset(paths, catRel) {
  if (ASSET_LIB.busy) return;
  const kinds = await assetDropPathKinds(paths);
  const usable = kinds.filter((k) => k.kind);
  if (!usable.length) {
    toast(
      I18n.t("拖入的内容素材库不收：这里只收文本 / 图像 / 音频 / 视频文件或文件夹"),
      "warn",
    );
    return;
  }
  const first = usable[0];
  const def =
    first.kind === "dir" ? first.name : assetDropBaseName(first.name);
  const v = await assetFormDialog({
    title: I18n.t("将新建素材"),
    okText: I18n.t("创建"),
    fields: [
      {
        key: "name",
        label: I18n.t("显示名称"),
        value: def,
        placeholder: I18n.t("例如：主角人设 / 片头音乐"),
      },
    ],
  });
  if (!v) return;
  const name = String(v.name || "").trim() || def;
  ASSET_LIB.busy = true;
  try {
    let asset = null;
    let added = 0;
    let skipped = 0;
    if (first.kind === "dir") {
      /* 目录整包收进来：复用「上传为新素材」那条 IPC（含命名） */
      const r = await window.api.assetsImportDir({
        srcPath: first.path,
        catRel: catRel,
        displayName: name,
      });
      if (!r || !r.ok) {
        toast(I18n.t("新建素材失败：") + ((r && r.error) || ""), "err");
        return;
      }
      asset = r.asset;
      added = Number(r.found) || 0;
      skipped = Number(r.skipped) || 0;
    } else {
      const r = await window.api.assetsCreate({
        catRel: catRel,
        displayName: name,
      });
      if (!r || !r.ok) {
        toast(I18n.t("新建素材失败：") + ((r && r.error) || ""), "err");
        return;
      }
      asset = r.asset;
    }
    /* 同批其余的：文件逐个追加成内容条目；目录只能一个建一个素材，这里跳过计数 */
    const rest = usable.slice(1);
    const files = rest.filter((k) => k.kind === "file").map((k) => k.path);
    skipped += rest.filter((k) => k.kind === "dir").length;
    if (files.length && asset && asset.id) {
      const r2 = await assetImportFilesInto(asset.id, files);
      if (r2 && r2.ok) {
        added += Number((r2.items && r2.items.length) || 0);
        skipped += Number((r2.skipped && r2.skipped.length) || 0);
        if (r2.asset) asset = r2.asset;
      } else {
        skipped += files.length;
      }
    }
    await assetRescan();
    /* 选择器模式不给切到详情（那里没有「绑定」入口），只把库刷出来 */
    if (asset && asset.id && ASSET_LIB.mode !== "pick") {
      ASSET_LIB.selCat = String(asset.catRel || catRel || "");
      ASSET_LIB.expanded[ASSET_LIB.selCat] = true;
      ASSET_LIB.selAssetId = String(asset.id);
    }
    paintAssetLib();
    const nm = (asset && (asset.displayName || asset.folder)) || name;
    toast(
      skipped
        ? I18n.t("已上传为素材：{name}（内容 {n} 条 · 跳过 {s} 个不支持的文件）", {
            name: nm,
            n: added,
            s: skipped,
          })
        : I18n.t("已上传为素材：{name}（内容 {n} 条）", { name: nm, n: added }),
      "ok",
    );
  } finally {
    ASSET_LIB.busy = false;
  }
}

/* 落点②：左树素材行 / 卡片 / 详情条目列表 / 设置框条目列表 —— 追加成该素材的内容条目 */
async function assetDropAppend(a, paths) {
  const target = assetEditAssetFor(a);
  if (!target || !target.id) return;
  if (ASSET_LIB.busy) return;
  const kinds = await assetDropPathKinds(paths);
  const files = kinds.filter((k) => k.kind === "file").map((k) => k.path);
  const dirs = kinds.filter((k) => k.kind === "dir").length;
  if (!files.length) {
    toast(
      dirs
        ? I18n.t("文件夹请拖到素材库空白处（会新建一个素材）")
        : I18n.t("拖入的内容素材库不收：这里只收文本 / 图像 / 音频 / 视频文件"),
      "warn",
    );
    return;
  }
  ASSET_LIB.busy = true;
  try {
    const r = await assetImportFilesInto(target.id, files);
    if (!r || !r.ok) {
      toast(I18n.t("添加内容失败：") + ((r && r.error) || ""), "err");
      return;
    }
    const added = Number((r.items && r.items.length) || 0);
    const skip = Number((r.skipped && r.skipped.length) || 0) + dirs;
    const nm = target.displayName || target.folder || "";
    await assetEditAfterWrite(
      target,
      r.asset,
      added
        ? skip
          ? I18n.t("已添加 {n} 条内容（{s} 个文件类型素材库不收，已跳过）", {
              n: added,
              s: skip,
            })
          : I18n.t("已添加 {n} 条内容到「{name}」", { n: added, name: nm })
        : I18n.t("没有可添加的文件：素材库只收文本 / 图像 / 音频 / 视频"),
      added ? (skip ? "warn" : "ok") : "warn",
    );
  } finally {
    ASSET_LIB.busy = false;
  }
}

/* ════════════ 条目行的行内预览（renderer/app-assets.js）════════════
   一行只有「端子名 + 文件名」时，图像要逐条点开才看得见、正文一律看不见。
   这里给条目行补上「就地看一眼」的小样，鼠标停一下再浮出放大图 / 全文 / 波形试听。

   口径（与用户确认过的共识）：
     · 行内：图像＝40px 缩略图（惰性加载）· 文本＝正文首行摘要（单行省略）· 音频＝小播放键
     · 悬停浮层：图像放大图 · 文本全文（只读）· 音频完整波形试听 + 「打开原文件」两键
     · 鼠标移开即收，鼠标进浮层内保持，Esc 也能关；全程只读，不写库、不落盘、不改行内任何编辑态
     · 行尾「预览」按钮与文件名按钮的行为一律不变（浮层只是多一条快路）
   repaint（拖拽复位 / 重画）会把浮层与播放器外壳一起丢掉：外壳没了但全局播放引擎还在放，
   所以重画前先停掉那一只，免得留下「看不见声源的声音」。 */
const ASSET_PV_ROW_TEXT_BYTES = 32 * 1024; // 行内正文摘要最多读这么多字节（大文件不顿）
const ASSET_PV_TEXT_MAX = 200000; // 浮层里全文的展示上限（超出给截断提示）
const ASSET_PV_HOVER_MS = 150; // 悬停多久才出场（扫过列表时不闪窗）
/* 行内缩略的档位：40px 方框（2x 屏也不到 110px），用 app-canvas.js 的**小图档**
   PREVIEW_EDGE_THUMB（128）。不跟设置里那三档（低 192 也远大于行内显示尺寸）——
   档位真源仍在 app-canvas.js 的 previewEdge / PREVIEW_EDGE_THUMB，这里只取用、不另立数字。 */
const ASSET_PV_EDGE = typeof PREVIEW_EDGE_THUMB === "number" ? PREVIEW_EDGE_THUMB : 128;
let _assetPvSrc = null; // 正文摘要缓存的当前宿主（只在同一份列表里复用，换列表即清）
let _assetPvIo = null; // 缩略图惰性加载的 IntersectionObserver
let _assetPvHeads = null; // 已读到的正文摘要（absPath → 摘要文本）
let _assetPvHeadBusy = null; // 正在读的摘要（absPath → Promise）
let _assetPvLoading = null; // 正在读全文的浮层序号
let _assetPvSeq = 0; // 浮层序号：异步读回来的内容只贴给「还开着的那一次」
let _assetPvKeyFn = null; // 当前浮层挂的 Esc 监听（收层时摘掉）
let _assetPvMoveFn = null; // 当前浮层挂的滚动 / 缩放监听（行离开原位即收层）

/* 正文摘要的缓存只在同一份列表里复用：换列表（另一个素材 / 另一种模式）即清，
   免得几十份素材的正文摘要一直挂在内存里。
   （缩略图不在这里缓存字节：它按行现取，命中的是浏览器自己的图片缓存 —— 见 assetPvThumb。） */
function assetPvSrc(scope) {
  if (_assetPvSrc !== scope) {
    _assetPvSrc = scope;
    if (_assetPvIo) {
      try {
        _assetPvIo.disconnect();
      } catch (_) {}
    }
    _assetPvIo = null;
    _assetPvHeads = new Map();
    _assetPvHeadBusy = new Map();
  }
  if (!_assetPvHeads) _assetPvHeads = new Map();
  if (!_assetPvHeadBusy) _assetPvHeadBusy = new Map();
}

/* 行内小样：惰性加载（一屏之外的图不取字节，避免一开列表就解码几十张大图）。
   **离屏观察器只有这一只**（_assetPvIo，按 scope 复用 / 换列表时断开重建），
   档位与取图口径见 ASSET_PV_EDGE 与下面的 put()。 */
function assetPvFrame() {
  return new Promise((resolve) => {
    const raf =
      typeof requestAnimationFrame === "function"
        ? requestAnimationFrame
        : (fn) => setTimeout(fn, 16);
    raf(() => resolve());
  });
}
function assetPvThumb(scope, r) {
  assetPvSrc(scope);
  const box = assetEl("div", "asset-pv-thumb");
  const abs = String(r.absPath || "");
  if (!abs || r.missing) {
    const g = assetEl("div", "asset-pv-ghost", "🖼");
    g.title = r.missing
      ? I18n.t("库里的实体文件不在了：换一份内容即可恢复")
      : I18n.t("（还没有内容）");
    box.appendChild(g);
    return box;
  }
  const img = document.createElement("img");
  img.className = "asset-pv-img";
  img.alt = "";
  img.title = abs;
  img.decoding = "async";
  img.loading = "lazy";
  box.appendChild(img);
  const put = () => {
    /* 这一只 <img> 只取一次（观察器与兜底两路都会打进来）；但**重画出来的新元素**
       必须照常拿到 src —— 早先这里拿「这个文件取过没有」当闸，同一份列表重画
       （切素材再回来 / 排序 / 改名 / 拖拽复位）后的新 img 就永远没有 src，
       表现为「小样看过一次，再回来就没了」。同一 URL 的字节由浏览器自己的
       图片缓存兜住，重设 src 不会把文件再读一遍。 */
    if (img.getAttribute("src")) return;
    /* 取图口径与画布预览 / 素材节点浏览态同一套（app-canvas.js）：
       档位 = 小图档 ASSET_PV_EDGE（128），离屏 = 走主进程缩略图协议按档位压好再进 <img>
       —— 40px 的缩略按原图建 GPU 纹理是纯浪费，而这类纹理只有渲染进程销毁才归还。
       协议取不到字节（stat / 读盘瞬时失败）时 setThumbPreviewSrc 自己退回 file:/// 原图，
       预览宁可多解码一次也不会变空白。 */
    try {
      if (typeof setThumbPreviewSrc === "function") {
        setThumbPreviewSrc(img, abs, undefined, ASSET_PV_EDGE);
        return;
      }
      if (typeof previewSrcFor === "function") {
        img.src = previewSrcFor(abs, ASSET_PV_EDGE);
        return;
      }
      img.src = window.api.toFileUrl(abs);
    } catch (_) {}
  };
  if (typeof IntersectionObserver !== "function") {
    assetPvFrame().then(put);
    return box;
  }
  if (!_assetPvIo) {
    _assetPvIo = new IntersectionObserver(
      (ents) => {
        for (const e of ents) {
          if (!e.isIntersecting) continue;
          const fn = e.target && e.target._assetPvLoad;
          try {
            _assetPvIo.unobserve(e.target);
          } catch (_) {}
          if (fn) fn();
        }
      },
      { rootMargin: "220px 0px" },
    );
  }
  box._assetPvLoad = put;
  _assetPvIo.observe(box);
  /* 兜底：这一帧还没被观察器扫到（刚插入）时，下一帧自己再看一眼 —— 已经在视口里的图
     不该等到下次滚动才出现。 */
  assetPvFrame().then(() => {
    const b = box.getBoundingClientRect();
    if (b.width > 0 && b.bottom > -220 && b.top < window.innerHeight + 220) put();
  });
  return box;
}

/* 这一条的正文被改写（编辑文本 / 上传覆盖 / 更换文件）后，行内摘要的缓存当场作废：
   正文是就地写回同一个 .txt 的，路径不变 —— 不清缓存的话，重画回列表时贴的还是改写前那一句。 */
function assetPvForgetHead(absPath) {
  const k = String(absPath || "");
  if (!k) return;
  if (_assetPvHeads) _assetPvHeads.delete(k);
  if (_assetPvHeadBusy) _assetPvHeadBusy.delete(k);
}

/* 行内正文摘要：只读开头一小段（fileStat 先判体积，大文件直接给「大文件 + 体积」），
   整份正文只在悬停浮层里读（见 assetPvOpen）。 */
function assetPvHeadText(r) {
  const abs = String(r.absPath || "");
  const api = window.api || {};
  if (!abs || r.missing || typeof api.fileReadText !== "function")
    return Promise.resolve("");
  const key = abs;
  if (_assetPvHeads && _assetPvHeads.has(key))
    return Promise.resolve(_assetPvHeads.get(key));
  if (_assetPvHeadBusy && _assetPvHeadBusy.has(key))
    return _assetPvHeadBusy.get(key);
  const p = Promise.resolve()
    .then(() =>
      typeof api.fileStat === "function" ? api.fileStat(abs) : null,
    )
    .catch(() => null)
    .then((st) => {
      const size = Number((st && st.size) || r.bytes || 0);
      if (size > ASSET_PV_ROW_TEXT_BYTES)
        return I18n.t("大文件（{size}）：悬停看全文", {
          size: humanBytes(size),
        });
      return Promise.resolve(api.fileReadText(abs)).then(
        (rd) => {
          const t = rd && rd.ok !== false && rd.content != null ? String(rd.content) : "";
          return t ? assetPvLine(t, 120) : "";
        },
        () => "",
      );
    })
    /* 读挂了（桥不在 / 文件被占用 / 意外异常）不写缓存：这是「这一次没读到」，
       不是「这条内容没有摘要」，下次重画该重试。 */
    .then(
      (head) => ({ head: head, ok: true }),
      () => ({ head: "", ok: false }),
    )
    .then((res) => {
      if (res.ok && _assetPvHeads) _assetPvHeads.set(key, res.head);
      if (_assetPvHeadBusy) _assetPvHeadBusy.delete(key);
      return res.head;
    });
  if (_assetPvHeadBusy) _assetPvHeadBusy.set(key, p);
  return p;
}
/* 摘成一行的可读文本：换行 / 制表 / 连续空白都收成一个空格，超长截断加省略号 */
function assetPvLine(t, max) {
  const s = String(t == null ? "" : t).replace(/\s+/g, " ").trim();
  const m = Number(max) > 0 ? Number(max) : 120;
  return s.length > m ? s.slice(0, m) + "…" : s;
}
function assetPvTextCell(scope, r) {
  assetPvSrc(scope);
  /* 单元格只负责占位与宽度（overflow:hidden），正文放里面那层 span 上：
     长行靠 span 的单行省略收掉，绝不会把行撑成两三行。 */
  const cell = assetEl("div", "asset-pv-text");
  const span = assetEl("span", "asset-pv-line");
  cell.appendChild(span);
  /* 贴内容：命中缓存时单元格此刻还没进 DOM（调用方 append 才进树），所以这一支不设
     「是否在树上」的闸 —— 拿到值就写；异步读到的那一支才需要它（行可能已经重画没了）。 */
  const put = (head, force) => {
    if (!force && !cell.isConnected) return;
    span.textContent = head || "";
    cell.classList.toggle("none", !head);
    if (!head) span.textContent = r.missing ? I18n.t("文件缺失") : I18n.t("（还没有内容）");
    cell.title = head || "";
  };
  const cached = _assetPvHeads.get(String(r.absPath || ""));
  if (cached != null) put(cached, true);
  else
    assetPvHeadText(r).then(
      (head) => put(head),
      () => {},
    );
  return cell;
}

/* 同一条内容？—— 注意不能拿对象比：assetSetRows() 每次调用都新建一份行数据，
   行内小样捕获的那一份与浮层里现读的那一份不是同一个对象（比 id 才对得上）。 */
function assetPvItemSame(a, b) {
  if (!a || !b) return false;
  const ia = String(a.id || "");
  const ib = String(b.id || "");
  if (ia || ib) return ia === ib;
  return String(a.absPath || "") === String(b.absPath || "") && String(a.title || "") === String(b.title || "");
}

/* 音频条目：行内只放一个小播放键（完整波形在悬停浮层里展开，列表不被撑高）。
   小键不自己起播：它的状态来自浮层里那只播放器的 n-wave-btn.on（MutationObserver 同步），
   点一下＝展开浮层并起播 / 正在放＝暂停 / 放完＝从头再放。 */
function assetPvAudioCell(scope, r) {
  const cell = assetEl("div", "asset-pv-audio");
  const b = assetEl("button", "asset-pv-play", "▶");
  b.type = "button";
  b.title = I18n.t("展开波形试听这条音频（鼠标停在这个播放键上即出现浮层）");
  cell.appendChild(b);
  const pvBtn = () =>
    _assetPv && _assetPv.audio && assetPvItemSame(_assetPv.audio, r) && _assetPv.el
      ? _assetPv.el.querySelector(".n-wave-btn")
      : null;
  const sync = () => {
    const wb = pvBtn();
    const on = !!(wb && wb.classList.contains("on"));
    b.classList.toggle("on", on);
    b.textContent = on ? "⏸" : "▶";
  };
  b.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const rowEl = cell._assetPvRow || null;
    const playing = b.classList.contains("on");
    /* 浮层还没摆出这一行（按钮是 ▶）：先把播放器摆出来再起播 —— 同一只外壳，
       不用另做一只「行内播放器」，播放状态与波形都由 .n-wave 那一套管。 */
    if (!playing && !(_assetPv.el && _assetPv.row === rowEl)) assetPvShowNow(rowEl);
    const wb = pvBtn();
    if (wb) wb.click();
    setTimeout(sync, 0);
  });
  let mo = null;
  const arm = () => {
    const wb = pvBtn();
    if (!wb || typeof MutationObserver !== "function") return;
    if (mo) mo.disconnect();
    mo = new MutationObserver(sync);
    mo.observe(wb, { attributes: true, attributeFilter: ["class"] });
    sync();
  };
  assetPvFrame().then(arm);
  b.addEventListener("mouseenter", () => setTimeout(arm, 30));
  return cell;
}

/* ── 悬停浮层：一只元素到处复用（不移进行里，所以行不会被它撑开） ──
   浮层开着的期间：鼠标进浮层内保持，移出行与浮层即收；Esc / 打开原文件后也收。
   只读展示，不带任何会写库的动作（改内容仍走「更换文件 / 编辑文本 / 预览」）。 */
const _assetPv = {
  row: null, // 当前悬停 / 浮层归属的那一行（行被重画即整条链自然作废）
  asset: null, // 浮层正在展示的那份素材（拿条目行数据用）
  item: null, // 浮层正在展示的那一条内容
  el: null, // 浮层本体（一只元素到处复用）
  audio: null, // 浮层里正在放的那条音频条目
  timer: 0,
};

/* 鼠标停在小样上：等一小会儿再出场（扫过列表时不闪窗），已经开着的那一行不重开 */
function assetPvShowFor(row) {
  if (!row || row === _assetPv.row) return;
  if (_assetPv.timer) clearTimeout(_assetPv.timer);
  _assetPv.row = row;
  _assetPv.timer = setTimeout(() => {
    _assetPv.timer = 0;
    if (_assetPv.row !== row || !row.isConnected) return;
    assetPvOpen(row);
  }, ASSET_PV_HOVER_MS);
}

/* 行内播放键就地起播：浮层若还没开就直接开（复用同一只播放器，不另起一只） */
function assetPvShowNow(row) {
  if (!row || !row.isConnected) return;
  if (_assetPv.timer) clearTimeout(_assetPv.timer);
  _assetPv.timer = 0;
  if (_assetPv.row === row && _assetPv.el) return;
  _assetPv.row = row;
  assetPvOpen(row);
}

function assetPvCancel() {
  if (_assetPv.timer) clearTimeout(_assetPv.timer);
  _assetPv.timer = 0;
  _assetPv.row = null;
}

function assetPvClose() {
  assetPvCancel();
  if (_assetPvKeyFn) {
    document.removeEventListener("keydown", _assetPvKeyFn, true);
    _assetPvKeyFn = null;
  }
  if (_assetPvMoveFn) {
    window.removeEventListener("scroll", _assetPvMoveFn, true);
    window.removeEventListener("resize", _assetPvMoveFn);
    _assetPvMoveFn = null;
  }
  const el = _assetPv.el;
  if (el && el.querySelector(".n-wave-btn.on"))
    assetPvStopAudio(); // 正在放：先把这一只停掉再拆外壳（全局引擎不会留下看不见的声源）
  if (el && el.parentNode) el.parentNode.removeChild(el);
  _assetPv.el = null;
  _assetPv.item = null;
  _assetPv.asset = null;
  _assetPv.audio = null;
  _assetPvLoading = 0;
  _assetPvSeq++;
}

/* 行被重画（拖拽复位 / 写库后刷新 / 关框）：浮层与播放器外壳一起作废，先停音再拆 */
function assetPvDropHost() {
  assetPvClose();
  _assetPv.row = null;
}

function assetPvStopAudio() {
  const el = _assetPv.el;
  const wb = el ? el.querySelector(".n-wave-btn") : null;
  if (wb) {
    try {
      wb.click();
    } catch (_) {}
  }
  if (typeof wavePreviewStopAll === "function") wavePreviewStopAll();
}

/* 浮层里那一块：图像放大图 / 文本全文（只读）/ 音频波形播放器 */
function assetPvBody(r, a) {
  const box = assetEl("div", "asset-pv-body");
  const abs = String(r.absPath || "");
  if (!abs || r.missing) {
    box.appendChild(
      assetEl(
        "div",
        "asset-pv-ghostline",
        r.missing
          ? I18n.t("库里的实体文件不在了：换一份内容即可恢复")
          : I18n.t("这条内容还没有实体文件"),
      ),
    );
    return box;
  }
  if (r.type === "image") {
    const img = document.createElement("img");
    img.className = "asset-pv-imgbig";
    img.alt = r.title || "";
    img.title = abs;
    img.src = window.api.toFileUrl(abs);
    box.appendChild(img);
    return box;
  }
  if (r.type === "video") {
    /* 视频与图像同口径：file:// 直连原生播放器，不预读字节、不设体积上限 */
    const v = document.createElement("video");
    v.className = "asset-pv-vidbig";
    v.controls = true;
    v.preload = "metadata";
    v.playsInline = true;
    v.title = abs;
    v.src = window.api.toFileUrl(abs);
    v.onerror = () => {
      box.appendChild(
        assetEl("div", "asset-pv-note", I18n.t("这段视频播不了（容器或编码不受支持）：用「打开原文件」看")),
      );
    };
    /* 循环播放：与画布 / 文件面板同一份偏好、同一枚开关（renderer/app-mediaview.js） */
    const vidbox = assetEl("div", "asset-pv-vidbox");
    vidbox.appendChild(v);
    if (typeof mediaViewLoopMount === "function") mediaViewLoopMount(v, vidbox);
    else if (typeof mediaViewLoopApply === "function") mediaViewLoopApply(v);
    box.appendChild(vidbox);
    return box;
  }
  if (r.type === "audio") {
    const media =
      typeof wavePreviewCreate === "function" ? wavePreviewCreate("") : null;
    if (!media) {
      box.appendChild(assetEl("div", "asset-pv-ghostline", I18n.t("音频预览器不可用")));
      return box;
    }
    media.classList.add("asset-pv-wave");
    if (typeof wavePreviewSetSource === "function") wavePreviewSetSource(media, abs, abs);
    box.appendChild(media);
    _assetPv.audio = r;
    return box;
  }
  if (r.type !== "text") {
    box.appendChild(
      assetEl("div", "asset-pv-ghostline", I18n.t("这一类内容没有内嵌预览：用「打开原文件」看")),
    );
    return box;
  }
  const ta = document.createElement("textarea");
  ta.className = "asset-pv-text-full";
  ta.readOnly = true;
  ta.spellcheck = false;
  ta.value = I18n.t("正在读取…");
  box.appendChild(ta);
  const seq = ++_assetPvSeq;
  _assetPvLoading = seq;
  const put = (t, note) => {
    if (_assetPvLoading !== seq || !ta.isConnected) return;
    ta.value = t;
    if (note) box.insertBefore(assetEl("div", "asset-pv-note", note), ta);
  };
  Promise.resolve()
    .then(() => {
      if (a && r.id && window.api.assetsItemRead)
        return window.api.assetsItemRead(a.id, r.id);
      return window.api.fileReadText(abs);
    })
    .then(
      (rd) => {
        if (!rd || rd.ok === false) {
          put("", (rd && rd.error) || I18n.t("读取失败："));
          return;
        }
        const t = rd.text != null ? String(rd.text) : String(rd.content || "");
        const cut = t.length > ASSET_PV_TEXT_MAX;
        put(cut ? t.slice(0, ASSET_PV_TEXT_MAX) : t, cut ? I18n.t("正文过长，这里只显示前 20 万字符") : "");
      },
      (err) => put("", I18n.t("读取失败：") + String((err && err.message) || err || "")),
    );
  return box;
}

function assetPvOpen(row) {
  const itemId = String(row.dataset.iid || "");
  const a = row._assetPvAsset || null;
  if (!a || !itemId) return;
  const r = assetSetRows(a).filter((x) => String(x.id) === itemId)[0];
  if (!r) return;
  /* 换行即换内容：先把上一行那一只的声源停掉，再换壳（同一只外壳到处复用） */
  if (_assetPv.el && _assetPv.item && !assetPvItemSame(_assetPv.item, r)) {
    if (_assetPv.el.querySelector(".n-wave-btn.on")) assetPvStopAudio();
  }
  let el = _assetPv.el;
  if (!el) {
    el = assetEl("div", "asset-pv-pop");
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", I18n.t("内容预览"));
    el.addEventListener("mouseenter", () => {
      if (_assetPv.timer) clearTimeout(_assetPv.timer);
      _assetPv.timer = 0;
    });
    el.addEventListener("mouseleave", assetPvCancelAndClose);
    el.addEventListener("mousedown", (ev) => ev.stopPropagation());
    document.body.appendChild(el);
    _assetPv.el = el;
  }
  _assetPv.item = r;
  _assetPv.asset = a;
  el.className = "asset-pv-pop " + String(r.type || "text");
  el.innerHTML = "";
  el.title = "";
  const head = assetEl("div", "asset-pv-head");
  head.appendChild(assetEl("b", "asset-pv-title", r.title || I18n.t("内容 ")));
  head.appendChild(assetEl("span", "asset-pv-kind", assetItemTypeLabel(r.type)));
  el.appendChild(head);
  el.appendChild(
    assetEl(
      "div",
      "asset-pv-file",
      r.file
        ? fileName(r.absPath) + (r.bytes ? " · " + humanBytes(r.bytes) : "")
        : I18n.t("（还没有内容）"),
    ),
  );
  el.appendChild(assetPvBody(r, a));
  const foot = assetEl("div", "asset-pv-foot");
  const op = assetBtn(
    I18n.t("打开原文件"),
    null,
    I18n.t("用本机默认程序打开这条内容的实体文件"),
  );
  op.onclick = (ev) => {
    ev.stopPropagation();
    if (r.absPath && window.api.shellOpenPath) window.api.shellOpenPath(r.absPath);
    assetPvClose();
  };
  const rv = assetBtn(
    I18n.t("在文件夹中显示"),
    null,
    I18n.t("在资源管理器中定位这条内容的实体文件"),
  );
  rv.onclick = (ev) => {
    ev.stopPropagation();
    if (r.absPath && window.api.shellShowItem) window.api.shellShowItem(r.absPath);
    assetPvClose();
  };
  foot.append(op, rv);
  el.appendChild(foot);
  /* 摆位：优先贴在行的**右侧**（不盖住下面几条内容），右边放不下就退到行的下方；
     下面也放不下就翻到行的上方。宽高都夹在窗口内，超长内容由浮层自己滚。 */
  const b = row.getBoundingClientRect();
  const w = Math.min(520, Math.max(280, Math.round(window.innerWidth * 0.36)));
  el.style.width = w + "px";
  const h = Math.min(
    el.getBoundingClientRect().height || 340,
    Math.round(window.innerHeight * 0.72),
  );
  const gap = 10;
  const pad = 8;
  let top = Math.min(
    Math.max(pad, Math.round(b.top)),
    Math.max(pad, window.innerHeight - h - pad),
  );
  let left = Math.round(b.right + gap);
  if (left + w > window.innerWidth - pad) {
    /* 右边放不下：退回行的下方（下方也放不下就翻到上方） */
    left = Math.min(
      Math.max(pad, Math.round(b.left + 24)),
      Math.max(pad, window.innerWidth - w - pad),
    );
    top = Math.round(b.bottom + 6);
    if (top + h > window.innerHeight - pad)
      top = Math.max(pad, Math.round(b.top - h - 6));
  }
  el.style.left = left + "px";
  el.style.top = top + "px";
  /* Esc 只收这一层（capture ＋ stopPropagation：不惊动底下的素材库 / 设置框）；
     滚动 / 缩放让行离开原位则直接收掉（重新悬停即再开）。 */
  const keyFn = (ev) => {
    if (ev.key !== "Escape") return;
    if (document.fullscreenElement || document.webkitFullscreenElement) return;
    ev.preventDefault();
    ev.stopPropagation();
    assetPvClose();
  };
  const moveFn = () => {
    if (document.fullscreenElement || document.webkitFullscreenElement) return;
    assetPvClose();
  };
  _assetPvKeyFn = keyFn;
  _assetPvMoveFn = moveFn;
  document.addEventListener("keydown", keyFn, true);
  window.addEventListener("scroll", moveFn, true);
  window.addEventListener("resize", moveFn);
}

/* 鼠标离开行 / 浮层：稍等一帧再收（从行移到浮层、或从浮层移回行时不闪） */
function assetPvCancelAndClose() {
  if (_assetPv.timer) clearTimeout(_assetPv.timer);
  _assetPv.timer = setTimeout(() => {
    _assetPv.timer = 0;
    if (document.fullscreenElement || document.webkitFullscreenElement) return;
    if (_assetPv.el && _assetPv.el.matches(":hover")) return;
    assetPvClose();
  }, 120);
}

/* 行内小样（图像缩略图 / 正文摘要 / 音频播放键）—— 放大浮层只从这三块起。
   小样上挂两件事：鼠标停一会儿浮出预览；离开即收（Esc / 滚动另有出口）。
   浮层不再从整行触发：挂在整行上时，鼠标停在标题输入框上也会弹一张压在行上的浮层，
   连名字都点不进去（只在「看得出是预览图」的地方放大才符合直觉）。 */
function assetPvWireRow(row, r, ctx) {
  row.dataset.iid = String(r.id || "");
  row._assetPvAsset = (ctx && ctx.asset) || null;
  const cells = Array.from((row && row.children) || []).filter(
    (el) =>
      el.classList &&
      (el.classList.contains("asset-pv-thumb") ||
        el.classList.contains("asset-pv-text") ||
        el.classList.contains("asset-pv-audio")),
  );
  for (const cell of cells) {
    cell.addEventListener("mouseenter", () => assetPvShowFor(row));
    cell.addEventListener("mouseleave", assetPvCancelAndClose);
  }
  /* 保险：浮层开着时点进标题输入框 / 点行内任何按钮 → 立刻收掉，绝不让它盖住编辑目标。
     小样本身不算（点小样是要看图 / 起播）。 */
  const SAMPLE_SEL = ".asset-pv-thumb, .asset-pv-text, .asset-pv-audio";
  const isSample = (t) => !!(t && t.closest && t.closest(SAMPLE_SEL));
  row.addEventListener("focusin", (ev) => {
    if (!isSample(ev.target)) assetPvClose();
  });
  row.addEventListener("pointerdown", (ev) => {
    if (!isSample(ev.target)) assetPvClose();
  });
}

/** 条目行：素材设置框与素材库右栏详情共用（ctx.asset ＝ 本次编辑的素材；
    ctx.holder ＝ 该列表的拖拽状态宿主；ctx.repaint ＝ 拖拽作废后重画该列表）。
    不传 ctx ＝ 素材设置框（编辑目标回落 ASSET_SET 的素材）。 */
function assetSetRow(r, i, n, ctx) {
  ctx = ctx || { asset: null, holder: ASSET_SET, repaint: () => paintAssetSettings() };
  const row = assetEl("div", "asset-set-row");
  row.dataset.i = String(i);
  /* 「复制为节点」的能力与说明本次渲染只算一次：行内按钮与行右键菜单共用（同一份口径） */
  const copyKind = assetItemCopyKindOf(r.type);
  const copyHint = copyKind
    ? assetItemCopyHint(copyKind)
    : I18n.t("只支持文本 / 图像：音频、视频条目暂时不能复制为节点");
  row.oncontextmenu = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    assetMenu(ev.clientX, ev.clientY, [
      {
        label: I18n.t("复制为节点"),
        disabled: !copyKind,
        title: copyHint,
        run: () => assetItemCopyToCanvas(ctx.asset, r),
      },
      r.absPath
        ? {
            label: I18n.t("在资源管理器中显示"),
            run: () => window.api.shellShowItem(r.absPath),
          }
        : null,
    ]);
  };
  /* ⠿ 把手：只从把手拖起（标题输入框里的选字不会被误判成整行拖拽） */
  row.appendChild(
    assetWireRowDrag(
      row,
      i,
      ctx.holder,
      ctx.repaint,
      (from, to) => assetSetMoveItem(from, to, ctx.asset),
    ),
  );
  const mkArrow = (up) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "mini";
    b.textContent = up ? "▲" : "▼";
    b.title = up
      ? I18n.t("上移一条内容（端子序号一并跟着走）")
      : I18n.t("下移一条内容（端子序号一并跟着走）");
    b.disabled = up ? i <= 0 : i >= n - 1;
    b.onclick = (ev) => {
      ev.stopPropagation();
      assetSetMoveItem(i, up ? i - 1 : i + 1, ctx.asset);
    };
    return b;
  };
  row.appendChild(mkArrow(true));
  row.appendChild(mkArrow(false));
  const title = document.createElement("input");
  title.type = "text";
  title.className = "asset-set-title";
  title.value = r.title;
  title.placeholder = I18n.t("内容 ") + (i + 1);
  title.title = I18n.t("端子名（会显示在节点左右两端的端子上）");
  title.addEventListener("change", () => assetSetSetTitle(r, title.value, ctx.asset));
  title.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      title.blur();
    }
  });
  row.appendChild(title);
  const kind = assetEl("span", "asset-set-kind " + r.type, assetItemTypeLabel(r.type));
  kind.title =
    I18n.t("类型") +
    "：" +
    assetItemTypeLabel(r.type) +
    "\n" +
    I18n.t("类型在建立时定下（要换类型请新建一条并删掉这条）");
  row.appendChild(kind);
  const idx = assetEl("span", "asset-set-idx", "⇄ " + (i + 1));
  idx.title =
    I18n.t("第 {n} 个输入端子 ↔ 第 {n} 个输出端子", { n: i + 1 }) +
    "\n" +
    I18n.t("连入只做检查，点端子上的「覆盖」并确认才写入素材库，输出即读出该条内容");
  row.appendChild(idx);
  /* 行内预览：文本＝正文首行摘要 · 图像＝40px 缩略图（惰性加载）· 音频＝小播放键。
     鼠标停在这块小样上再浮出放大图 / 全文 / 波形试听（见本文件「条目行的行内预览」）：
     只在小样上触发，行的其它位置（标题输入框、类型、序号、文件名、按钮）不弹，
     否则浮层会压住正在编辑的名称。
     只读展示：不改库，也不占行内的编辑态。 */
  if (r.type === "text") row.appendChild(assetPvTextCell(ctx.holder || ASSET_SET, r));
  else if (r.type === "image") row.appendChild(assetPvThumb(ctx.holder || ASSET_SET, r));
  else if (r.type === "audio") row.appendChild(assetPvAudioCell(ctx.holder || ASSET_SET, r));
  assetPvWireRow(row, r, ctx);
  /* 行内那块小样（若有）记一下归属行：音频播放键要按「这一行」开浮层 */
  for (const cell of row.children)
    if (/^asset-pv-(thumb|text|audio)$/.test(String(cell.className || "")))
      cell._assetPvRow = row;
  const file = document.createElement("button");
  file.type = "button";
  file.className =
    "asset-set-file" + (r.missing ? " miss" : "") + (r.absPath ? "" : " none");
  file.textContent = r.file
    ? fileName(r.file) + (r.bytes ? " · " + humanBytes(r.bytes) : "")
    : I18n.t("（还没有内容）");
  file.title = r.missing
    ? I18n.t("库里的实体文件不在了：换一份内容即可恢复") + "\n" + r.absPath
    : r.absPath || I18n.t("库内路径：") + (r.file || "");
  file.onclick = () => {
    if (!r.absPath) return;
    window.api.shellShowItem(r.absPath);
  };
  row.appendChild(file);
  const ed = assetBtn(
    r.type === "text" ? I18n.t("编辑文本") : I18n.t("更换文件"),
    null,
    r.type === "text"
      ? I18n.t("打开正文编辑框（写进素材库该条目的 .txt）")
      : I18n.t("从本机选一个文件复制进来顶掉旧内容（旧内容进版本目录）"),
  );
  ed.onclick = () =>
    r.type === "text"
      ? assetSetEditText(r, ctx.asset)
      : assetItemReplaceFile(assetEditAssetId(ctx.asset), r.id, r.title, r.type);
  row.appendChild(ed);
  /* 图像与文字：除「更换文件 / 编辑文本」外，还能直接预览内容本身
     —— 一行只有一个文件名，看不到图也看不到正文（预览只读，不改库） */
  if (r.type === "image" || r.type === "text") {
    const pv = assetBtn(
      I18n.t("预览"),
      null,
      r.type === "image"
        ? I18n.t("预览这条图像内容（框内看图 · 只读，换图走「更换文件」）")
        : I18n.t("只读预览这条正文（要看全 / 临时看一眼用，改内容走「编辑文本」）"),
    );
    pv.onclick = () => assetPreviewItem(r, ctx.asset);
    row.appendChild(pv);
  }
  if (r.type === "text") {
    /* 文本条目也能直接吃本机文件：与图像 / 音频 / 视频同一颗「更换文件」入口，
       只是主进程按 utf8 收下、恒落 .txt（旧正文进版本目录 · 可撤销） */
    const up = assetBtn(
      I18n.t("上传文件"),
      null,
      I18n.t("从本机选一个文本文件（.txt / .md / .json …）顶掉这条正文（旧内容进版本目录）"),
    );
    up.onclick = () =>
      assetItemReplaceFile(assetEditAssetId(ctx.asset), r.id, r.title, "text");
    row.appendChild(up);
  }
  /* 「复制为节点」：把这一条内容复制成画布上的独立节点（只读库，与素材库脱钩）。
     音频 / 视频暂无对应节点形态 → 按钮置灰并说明原因（不藏起来：用户看得见能力边界）。 */
  const cp = assetBtn(I18n.t("复制为节点"), null, copyHint);
  cp.classList.add("asset-row-copy");
  cp.disabled = !copyKind;
  cp.onclick = () => {
    if (!copyKind) return;
    assetItemCopyToCanvas(ctx.asset, r);
  };
  row.appendChild(cp);
  const rm = assetBtn("✕", "danger", I18n.t("删除这条内容（端子一并消失 · 实体文件进回收站）"));
  rm.onclick = () => assetSetRemoveItem(r, ctx.asset);
  row.appendChild(rm);
  return row;
}

/* ── 写库动作 ─────────────────────────────────────────────────────── */
/** 把当前条目列表按 ids 顺序写成 items:[{id,title}]（同时改标题与顺序） */
function assetSetMetaArg(a, order, titles) {
  return {
    id: a.id,
    items: order.map((it) => ({
      id: it.id,
      title: String((titles && titles[it.id] != null ? titles[it.id] : it.title) || "").trim(),
    })),
  };
}

async function assetSetSaveMeta(displayName, desc) {
  const a = assetSettingsAsset();
  if (!a) return;
  const dn = String(displayName == null ? "" : displayName).trim();
  const ds = String(desc == null ? "" : desc).trim();
  if (dn === String(a.displayName || "") && ds === String(a.desc || "")) return;
  await assetSetBusyRun(async () => {
    const r = await window.api.assetsSaveMeta({
      id: a.id,
      displayName: dn,
      desc: ds,
    });
    if (!r || !r.ok) {
      toast(I18n.t("保存素材资料失败：") + ((r && r.error) || ""), "err");
      return;
    }
    /* 只改名字与描述：端子集没动，节点上的 assetName / assetDesc 由快照同步刷新 */
    await assetAfterLibWrite(r.asset, I18n.t("已保存素材资料"), "ok");
  });
}

async function assetSetSetTitle(r, value, a) {
  a = assetEditAssetFor(a);
  if (!a) return;
  const nv = String(value == null ? "" : value).trim();
  if (!nv || nv === r.title) {
    /* 无效输入 / 没改：把两个可能开着的列表都还原（设置框 · 右栏详情） */
    if (assetSettingsOpen()) paintAssetSettings();
    if (assetLibOpen()) paintAssetLib();
    return;
  }
  const rows = assetSetRows(a);
  const titles = {};
  for (const x of rows) titles[x.id] = x.id === r.id ? nv : x.title;
  await assetSetBusyRun(async () => {
    const res = await window.api.assetsSaveMeta(
      assetSetMetaArg(a, rows, titles),
    );
    if (!res || !res.ok) {
      toast(I18n.t("改内容标题失败：") + ((res && res.error) || ""), "err");
      return;
    }
    await assetEditAfterWrite(
      a,
      res.asset,
      I18n.t("已改端子名：{old} → {now}", { old: r.title, now: nv }),
      "ok",
    );
  });
}

/** 重排：条目顺序走 app.js · assetMoveItem（perm 口径与 fnToolMoveParam 逐字一致：
    把 from 移到 to、中间顺移一格），顺序写进库 → 每个绑定节点的端子号按条目 id 保号
    重映射（线跟着内容走，不漂到别的条目上）。a ＝ 本次编辑的素材（不传＝设置框那份）。 */
async function assetSetMoveItem(from, to, a) {
  a = assetEditAssetFor(a);
  if (!a) return;
  if (typeof assetMoveItem !== "function") return;
  const rows = assetSetRows(a);
  const mv = assetMoveItem(rows, from, to);
  if (!mv) return; // 原地 / 越界：不动库也不动线（与 fnToolMoveParam 同一拒绝口径）
  const next = mv.list;
  await assetSetBusyRun(async () => {
    const r = await window.api.assetsSaveMeta(assetSetMetaArg(a, next));
    if (!r || !r.ok) {
      toast(I18n.t("调整内容顺序失败：") + ((r && r.error) || ""), "err");
      return;
    }
    await assetEditAfterWrite(
      a,
      r.asset,
      I18n.t("已调整内容顺序：端子与已连数据线随内容移位"),
      "ok",
    );
  });
}

async function assetSetRemoveItem(r, a) {
  a = assetEditAssetFor(a);
  if (!a) return;
  const sure = await confirmDialog(
    I18n.t(
      "删除内容「{name}」？\n\n· 节点上这一对端子会消失，挂在它上面的连线一并断开（Ctrl+Z 可复原节点与连线）\n· 实体文件删进系统回收站（可在资源管理器里还原）",
      { name: r.title },
    ),
    { title: I18n.t("删除内容"), danger: true, okText: I18n.t("删除") },
  );
  if (!sure) return;
  await assetSetBusyRun(async () => {
    const res = await window.api.assetsItemRemove(a.id, r.id);
    if (!res || !res.ok) {
      toast(I18n.t("删除内容失败：") + ((res && res.error) || ""), "err");
      return;
    }
    assetItemViewInvalidate(a.id, r.id);
    await assetEditAfterWrite(
      a,
      res.asset,
      I18n.t("已删除内容：{name}（端子与连线可撤销 · 文件进系统回收站）", {
        name: r.title,
      }),
      "ok",
    );
  });
}

/* 「＋ 文本」：上传本机文本文件 与 手写正文 是并列的两条路（多选的走上传，
   每个文件一条内容；单个想再改改的走表单）。与「＋ 图像 / 音频 / 视频」同一手感。
   host ＝ 工具条，a ＝ 本次编辑的素材（不传＝设置框那份）。 */
function assetSetAddTextBtn(host, a) {
  const b = assetBtn(
    I18n.t("＋ 文本"),
    "primary",
    I18n.t("新建文本内容：可从本机上传文本文件（可多选），也可手写一条空的正文"),
  );
  b.onclick = () => {
    const r = b.getBoundingClientRect();
    assetMenu(Math.max(6, r.left), r.bottom + 4, [
      {
        label: I18n.t("上传本机文本文件…（可多选）"),
        title: I18n.t("选一个 / 多个文本文件复制进素材库，每个文件一条内容"),
        run: () => assetSetAddMedia("text", a),
      },
      {
        label: I18n.t("手写一条空正文…"),
        title: I18n.t(
          "新建一条空白的文本内容（库内落一个 .txt），在表单里写或再上传文件",
        ),
        run: () => assetSetAddText(a),
      },
    ]);
  };
  host.appendChild(b);
}

async function assetSetAddText(a) {
  a = assetEditAssetFor(a);
  if (!a) return;
  const rows = assetSetRows(a);
  const v = await assetFormDialog({
    title: I18n.t("添加文本内容"),
    okText: I18n.t("添加"),
    wide: true,
    rawKeys: ["text"],
    fields: [
      {
        key: "title",
        label: I18n.t("标题（＝端子名）"),
        placeholder: I18n.t("内容 ") + (rows.length + 1),
      },
      {
        key: "text",
        label: I18n.t("正文（可留空，用下方「上传文件…」从本机导入）"),
        multiline: true,
        rows: 12,
        actions: [assetTextUploadFieldAction()],
      },
    ],
  });
  if (!v) return;
  await assetSetBusyRun(async () => {
    const r = await window.api.assetsItemAdd({
      id: a.id,
      type: "text",
      title: v.title || "",
      content: v.text || "",
    });
    if (!r || !r.ok) {
      toast(I18n.t("添加内容失败：") + ((r && r.error) || ""), "err");
      return;
    }
    await assetEditAfterWrite(
      a,
      r.asset,
      I18n.t("已添加内容：{name}（末尾多出一对端子）", {
        name: (r.item && r.item.title) || v.title || "",
      }),
      "ok",
    );
  });
}

async function assetSetAddMedia(type, a) {
  a = assetEditAssetFor(a);
  if (!a) return;
  const f = ASSET_PICK_FILTERS[type] || ASSET_PICK_FILTERS.image;
  const picked = await window.api.fileOpenDialog({
    title: I18n.t("选择要添加的") + assetItemTypeLabel(type) + I18n.t("文件（可多选）"),
    filters: [f],
    multi: true,
  });
  const paths = (picked && picked.paths) || [];
  if (!paths.length && picked && picked.path) paths.push(picked.path);
  if (!paths.length) return;
  await assetSetBusyRun(async () => {
    const r = await assetImportFilesInto(a.id, paths);
    if (!r || !r.ok) {
      toast(I18n.t("添加内容失败：") + ((r && r.error) || ""), "err");
      return;
    }
    const added = Number((r.items && r.items.length) || 0);
    const skip = Number((r.skipped && r.skipped.length) || 0);
    await assetEditAfterWrite(
      a,
      r.asset,
      skip
        ? I18n.t("已添加 {n} 条内容（{s} 个文件类型素材库不收，已跳过）", {
            n: added,
            s: skip,
          })
        : I18n.t("已添加 {n} 条内容", { n: added }),
      added ? "ok" : "warn",
    );
  });
}

/* 条目预览：图像与文本都读库内实体，只读展示（改内容走「更换文件 / 编辑文本」）。
   不走 app.js 的图片灯箱：灯箱 z-index 1400 低于素材库框（2350），在库里点开会压在框底下；
   这里用自己的 .mt-dialog 层（2400），与库 / 设置框同族但更高。 */
async function assetPreviewItem(r, a) {
  a = assetEditAssetFor(a);
  if (!a || !r) return;
  if (!r.absPath) {
    toast(I18n.t("这条内容还没有实体文件"), "warn");
    return;
  }
  if (r.type === "image") {
    assetShowPreviewBox(r.title || fileName(r.absPath), r.absPath, null);
    return;
  }
  if (r.type === "video") {
    assetShowPreviewBox(r.title || fileName(r.absPath), r.absPath, null, "video");
    return;
  }
  if (r.type !== "text") {
    window.api.shellShowItem(r.absPath);
    return;
  }
  let cur = "";
  try {
    const rd = await window.api.assetsItemRead(a.id, r.id);
    if (rd && rd.ok) cur = String(rd.text || "");
    else if (rd && rd.error) {
      toast(I18n.t("读取失败：") + rd.error, "err");
      return;
    }
  } catch (_) {}
  assetShowPreviewBox(r.title || "", null, cur);
}

/* 只读预览框：图（imgPath）/ 视频（kind:"video"）/ 文本（text）三选一。
   persistent（点蒙层不关），Esc 只收这一层（capture ＋ stopPropagation，与 assetFormDialog
   同一口径，不会顺手把底下的素材库 / 设置框也关掉）。 */
function assetShowPreviewBox(title, imgPath, text, kind) {
  const isVideo = kind === "video";
  const old = document.getElementById("assetPreviewDlg");
  if (old) old.remove();
  const host = document.createElement("div");
  host.id = "assetPreviewDlg";
  host.className = "mt-dialog on";
  const box = assetEl("div", "mt-dialog-box asset-form-box asset-form-box-wide");
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  const head = assetEl("div", "mt-dialog-head");
  head.appendChild(
    assetEl(
      "b",
      null,
      imgPath
        ? I18n.t(isVideo ? "预览视频内容 · {name}" : "预览图像内容 · {name}", { name: title })
        : I18n.t("预览文本内容 · {name}", { name: title }),
    ),
  );
  const body = assetEl("div", "mt-dialog-body asset-form-body");
  if (imgPath && isVideo) {
    const v = document.createElement("video");
    v.controls = true;
    v.preload = "metadata";
    v.playsInline = true;
    v.title = imgPath;
    v.src = window.api.toFileUrl(imgPath);
    v.style.display = "block";
    v.style.maxWidth = "100%";
    v.style.maxHeight = "60vh";
    v.style.margin = "0 auto";
    v.style.background = "#000";
    const vidbox = assetEl("div", "asset-pv-vidbox");
    vidbox.appendChild(v);
    v.onerror = () => {
      const note = assetEl(
        "div",
        "asset-pv-note",
        I18n.t("这段视频播不了（容器或编码不受支持，或文件读不到）：可用「打开原文件」交给外部播放器"),
      );
      body.insertBefore(note, vidbox);
    };
    /* 循环播放：素材库预览与画布 / 文件面板共用同一份偏好与开关 */
    if (typeof mediaViewLoopMount === "function") mediaViewLoopMount(v, vidbox);
    else if (typeof mediaViewLoopApply === "function") mediaViewLoopApply(v);
    body.appendChild(vidbox);
  } else if (imgPath) {
    const img = document.createElement("img");
    img.alt = title;
    img.src = window.api.toFileUrl(imgPath);
    img.title = imgPath;
    img.style.display = "block";
    img.style.maxWidth = "100%";
    img.style.maxHeight = "60vh";
    img.style.margin = "0 auto";
    img.style.objectFit = "contain";
    body.appendChild(img);
  } else {
    const ta = document.createElement("textarea");
    ta.className = "asset-form-input";
    ta.rows = 16;
    ta.readOnly = true;
    ta.spellcheck = false;
    ta.value = String(text == null ? "" : text);
    body.appendChild(ta);
  }
  const foot = assetEl("div", "mt-dialog-foot asset-form-foot");
  const onKey = (ev) => {
    if (ev.key !== "Escape") return;
    if (document.fullscreenElement || document.webkitFullscreenElement) return;
    ev.preventDefault();
    ev.stopPropagation();
    close();
  };
  const close = () => {
    document.removeEventListener("keydown", onKey, true);
    host.remove();
  };
  const cl = assetBtn(I18n.t("关闭"), null, null);
  cl.onclick = close;
  foot.appendChild(cl);
  box.append(head, body, foot);
  host.appendChild(box);
  document.addEventListener("keydown", onKey, true);
  document.body.appendChild(host);
}

async function assetSetEditText(r, a) {
  a = assetEditAssetFor(a);
  if (!a) return;
  let cur = "";
  try {
    const rd = await window.api.assetsItemRead(a.id, r.id);
    if (rd && rd.ok) cur = String(rd.text || "");
    else if (rd && rd.error) cur = "";
  } catch (_) {
    cur = "";
  }
  const v = await assetFormDialog({
    title: I18n.t("编辑文本内容 · {name}", { name: r.title }),
    okText: I18n.t("保存到素材库"),
    wide: true,
    rawKeys: ["text"],
    fields: [
      { key: "title", label: I18n.t("标题（＝端子名）"), value: r.title },
      {
        key: "text",
        label: I18n.t("正文（可留空，用下方「上传文件…」从本机导入）"),
        multiline: true,
        rows: 16,
        value: cur,
        hint: I18n.t("写进素材库该条目的 .txt（旧内容先进版本目录 · 可撤销）"),
        actions: [assetTextUploadFieldAction()],
      },
    ],
  });
  if (!v) return;
  await assetSetBusyRun(async () => {
    /* 正文走 assetWriteItem：与端子同步同一条路（撤销快照 + 库里旧文件一起记账） */
    const r1 = await assetWriteItem(a.id, r.id, { content: v.text }, {
      type: "text",
      title: r.title,
      msg: I18n.t("已保存到素材库：") + (v.title || r.title),
    });
    if (!r1.ok) {
      toast(I18n.t("写入素材库失败：") + (r1.error || ""), "err");
      return;
    }
    /* 标题（＝端子名）单独一步：改标题要顺带同步所有绑定节点的端子快照 */
    const nt = String(v.title || "").trim();
    if (nt && nt !== String(r.title || "").trim()) await assetSetSetTitle(r, nt, a);
  });
}

function paintAssetSetFoot(foot, a) {
  foot.innerHTML = "";
  foot.appendChild(
    assetEl(
      "span",
      "asset-lib-fact",
      I18n.t("内容 ") +
        assetSetRows(a).length +
        " · " +
        assetItemsSummary(a) +
        (a.desc ? " · " + a.desc : ""),
    ),
  );
  foot.appendChild(assetEl("span", "asset-lib-spacer"));
  const cl = assetBtn(I18n.t("关闭"), null, null);
  cl.onclick = () => closeAssetSettings();
  foot.appendChild(cl);
}

/* ═══════════ 智能体侧的素材库 / 窗口截图（工具 mtnode_assets）════════════
   dsh/gateway/assets-plugin.mjs 那只工具的唯一宿主实现，走 dsh/main-dsh.js
   → 网关 → 渲染层 dshInteract 那条桥（与画布 / 数据库工具同一形状）。

   为什么非走渲染层不可：素材库根目录（config.json 的 assetRoot）与交付目录都在
   Agent 工作区之外，沙箱里的读文件 / 终端一律够不着；而窗口静帧只能是真正把窗口
   画在屏幕上的这一层去拍（主进程 webContents.capturePage），工作区外的落盘也只有
   宿主能写。所以这里读库、拍图、写文件，插件只负责转发与格式化。

   action：list 列库（分类 / 素材 / 条目）、read 取一条内容的绝对路径与正文、
   screenshot 拍窗口静帧 PNG 落盘。三个动作都属「素材库与截图」这一档许可
   （assets_read），在 app-db.js 的分发口统一过闸。 */

async function assetAgentRoot() {
  const r = await window.api.assetsGetRoot();
  if (!r || r.ok === false) throw new Error((r && r.error) || I18n.t("读取素材库位置失败："));
  if (!r.configured)
    throw new Error(
      I18n.t("素材库还没有指定保存位置（顶栏「素材库」→ 指定根目录）"),
    );
  return String(r.path || "");
}

async function assetAgentScan() {
  const r = await assetScanCall();
  if (!r || r.ok === false)
    throw new Error(r && r.needRoot
      ? I18n.t("素材库还没有指定保存位置（顶栏「素材库」→ 指定根目录）")
      : (r && r.error) || I18n.t("扫描素材库失败："));
  return r;
}

/* 分类只回个名字（用于给素材路径定位），不把整棵分类树灌进模型上下文 */
function assetAgentCatNames(scan) {
  return ((scan && scan.categories) || [])
    .slice(0, 60)
    .map((c) => ({ rel: String((c && c.rel) || ""), name: String((c && c.name) || "") }));
}

function assetAgentAssetBrief(a) {
  const createdBy = String((a && a.createdBy) || "");
  return {
    id: String((a && a.id) || ""),
    rel: String((a && a.rel) || ""),
    displayName: String((a && a.displayName) || ""),
    desc: String((a && a.desc) || "").slice(0, 160),
    /* 来源（空 = 用户自己建的）：外部客户端据此判断哪些能改、哪些只读 */
    ...(createdBy
      ? { createdBy, createdByName: String((a && a.createdByName) || "") }
      : {}),
    itemCount: Number((a && a.itemCount) || 0),
    updatedAt: Number((a && a.updatedAt) || 0),
    items: ((a && a.items) || []).map((it, i) => ({
      index: i,
      id: String((it && it.id) || ""),
      title: String((it && it.title) || ""),
      type: String((it && it.type) || "text"),
    })),
  };
}

async function assetAgentList(p) {
  const root = await assetAgentRoot();
  const scan = await assetAgentScan();
  const all = ((scan && scan.scan && scan.scan.assets) || []).filter((a) => a && a.id);
  const filter = String((p && p.filter) || "").trim();
  const type = String((p && p.type) || "").trim();
  let list = all;
  if (type)
    list = list.filter((a) =>
      (a.items || []).some((it) => String((it && it.type) || "") === type),
    );
  if (filter) {
    const q = filter.toLowerCase();
    list = list.filter((a) =>
      [
        String(a.displayName || ""),
        String(a.rel || ""),
        String(a.desc || ""),
      ]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }
  const limit = Math.max(1, Math.min(300, Number((p && p.limit) || 60) || 60));
  return {
    ok: true,
    action: "list",
    kind: "asset-list",
    root: root,
    categories: assetAgentCatNames(scan.scan),
    total: all.length,
    matched: list.length,
    assets: list.slice(0, limit).map(assetAgentAssetBrief),
    ...(list.length > limit ? { truncated: true } : {}),
    ...(list.length === 0
      ? { none: I18n.t("素材库里没有匹配的素材") }
      : {}),
    note: I18n.t(
      "条目 index = 绑定该素材的素材节点上的端子序号；read 可用 id / rel / itemId / index 取具体一条。",
    ),
  };
}

/* id / rel / path 三种定位方式：path 若在库内按相对路径反查，否则直接当本机文件读 */
function assetAgentFindItem(scan, p) {
  const assets = ((scan && scan.scan && scan.scan.assets) || []).filter((a) => a && a.id);
  const id = String((p && p.id) || "").trim();
  const rel = String((p && p.rel) || "")
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "");
  const rawPath = String((p && p.path) || "").trim();
  const norm = (s) => String(s || "").replace(/\\/g, "/").toLowerCase();
  let asset = null;
  let filePath = "";
  if (id) asset = assets.find((a) => String(a.id) === id) || null;
  if (!asset && rel) asset = assets.find((a) => norm(a.rel) === norm(rel)) || null;
  if (!asset && rel) asset = assets.find((a) => norm(a.rel).endsWith("/" + norm(rel))) || null;
  if (!asset && rawPath) {
    const root = norm((scan && scan.root) || "");
    const pth = norm(rawPath);
    if (root && pth.startsWith(root + "/"))
      asset =
        assets.find((a) => (a.items || []).some((it) => norm(it.absPath) === pth)) || null;
    if (!asset) {
      const hit = assets.find((a) => {
        const r = norm(a.rel);
        return r && pth.indexOf("/" + r + "/") >= 0;
      });
      if (hit) asset = hit;
    }
    if (!asset) filePath = rawPath;
  }
  if (!asset && !filePath) return { error: I18n.t("素材库里没有这个素材：") + (id || rel || "") };
  if (!asset) {
    return {
      asset: null,
      items: [
        {
          index: 0,
          id: "",
          title: filePath.split(/[\\/]/).pop() || "",
          type: "",
          absPath: filePath,
          text: "",
          bytes: 0,
          exists: !!filePath,
        },
      ],
    };
  }
  const items = (asset.items || []).map((it, i) => Object.assign({ index: i }, it));
  const itemId = String((p && p.itemId) || "").trim();
  const wantType = String((p && p.type) || "").trim();
  let picked;
  if (itemId) picked = items.filter((it) => String(it.id) === itemId);
  else if (p && p.index !== undefined && p.index !== null && Number.isFinite(Number(p.index)))
    picked = items.filter((it) => Number(it.index) === Math.max(0, Math.floor(Number(p.index))));
  else if (wantType) picked = items.filter((it) => String(it.type) === wantType);
  else picked = items.slice(0, 1);
  if (!picked.length) return { error: I18n.t("该素材里没有匹配的内容条目") };
  return { asset: asset, items: picked };
}

async function assetAgentRead(p) {
  const scan = await assetAgentScan();
  const hit = assetAgentFindItem(scan, p);
  if (hit.error) throw new Error(hit.error);
  const limit = Math.max(1, Math.min(20, Number((p && p.limit) || 3) || 3));
  const asText = !(p && p.asText === false);
  const assetId = hit.asset ? String(hit.asset.id || "") : "";
  const list = [];
  for (const it of hit.items.slice(0, limit)) {
    /* 条目里只有 file（相对素材夹）与 absPath（库扫描给的绝对路径）；正文与缺文件
       判定统一走 assets:itemRead，免得渲染层自己拼路径拼错。 */
    const out = {
      index: Number(it.index) || 0,
      id: String(it.id || ""),
      title: String(it.title || ""),
      type: String(it.type || ""),
      file: String(it.file || ""),
      path: String(it.absPath || ""),
      bytes: Number(it.bytes) || 0,
      exists: !!it.absPath && it.missing !== true,
    };
    if (it.id && assetId && !out.path) {
      const r = await window.api.assetsItemRead(assetId, String(it.id));
      if (r && r.ok !== false) {
        out.path = String(r.absPath || "");
        out.bytes = Number(r.bytes) || out.bytes;
        out.exists = !!out.path;
        out.type = String(r.type || out.type);
        if (asText && out.type === "text") out.text = String(r.text || "");
      } else if (r && r.error) {
        out.error = String(r.error);
        out.exists = false;
      }
    } else if (asText && out.type === "text" && out.path) {
      const tr = await window.api.fileReadText(out.path);
      if (tr && tr.ok !== false) out.text = String(tr.content || "");
    }
    list.push(out);
  }
  return {
    ok: true,
    action: "read",
    kind: "asset-read",
    root: String((scan && scan.root) || ""),
    asset: hit.asset ? assetAgentAssetBrief(hit.asset) : null,
    items: list,
    ...(list.length === 0 ? { none: I18n.t("没有取到内容条目") } : {}),
    note: I18n.t(
      "把 items[].path 交给 mtnode_vision 看图，或直接作为交付端子对应的文件路径。",
    ),
  };
}

/* ── 窗口静帧截图：先收瞬时浮层，再等一帧，然后主进程 capturePage 拍整窗 ── */
function assetAgentShotHide() {
  const saved = [];
  const hideSel = ["#ctx", "#imgLb", "#portTip"];
  for (const sel of hideSel) {
    const el = document.querySelector(sel);
    if (!el) continue;
    saved.push({ el: el, display: el.style.display, visibility: el.style.visibility });
    el.style.display = "none";
  }
  const menus = document.querySelectorAll(".mt-dialog, .asset-lib-menu, .asset-menu");
  for (const el of menus) {
    if (!el || el.offsetParent === null) continue;
    saved.push({ el: el, display: el.style.display, visibility: el.style.visibility });
    el.style.display = "none";
  }
  for (const el of Array.from(document.querySelectorAll(".hover, .is-hover"))) {
    el.classList.remove("hover");
    el.classList.add("is-hover");
    saved.push({ el: el, cls: true });
  }
  return () => {
    for (const s of saved) {
      if (s.cls) s.el.classList.remove("is-hover");
      else {
        s.el.style.display = s.display;
        s.el.style.visibility = s.visibility;
      }
    }
  };
}

function assetAgentWaitPaint() {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 60)));
  });
}

async function assetAgentShot(params) {
  const p = params || {};
  const wf = (typeof canvasTargetWf === "function" && canvasTargetWf()) || S.wf || null;
  const outPath = String(p.path || "").trim();
  if (outPath) {
    if (!isAbsPath(outPath)) throw new Error(I18n.t("path 必须是本机绝对路径：") + outPath);
    if (!/\.(png|jpg|jpeg|webp)$/i.test(outPath))
      throw new Error(I18n.t("截图只能保存为 .png / .jpg / .webp：") + outPath);
  }
  if (!window.api || !window.api.captureRect) throw new Error(I18n.t("当前环境不支持窗口截图"));
  const wantW = Math.max(0, Math.round(Number(p.width) || 0));
  const wantH = Math.max(0, Math.round(Number(p.height) || 0));
  const asCanvas = p.canvasOnly === true;
  const hideUI = p.hideUI !== false;
  if (p.maximize === true && window.api.winMaximize) {
    /* 只有显式 maximize 才动用户的窗口；默认一整轮都不改窗口尺寸（截图不该把
       用户的工作区挪走）。窗口放大的还原交给用户（应用自己也有最大化按钮）。 */
    try {
      await window.api.winMaximize();
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 200));
  }
  const restoreUI = hideUI ? assetAgentShotHide() : null;
  let r = null;
  try {
    await assetAgentWaitPaint();
    let rect;
    if (asCanvas) {
      const el = $("#canvas") || $("#wfWrap");
      if (!el) throw new Error(I18n.t("当前没有打开的画布"));
      const b = el.getBoundingClientRect();
      rect = { x: b.left, y: b.top, width: b.width, height: b.height };
    } else {
      rect = { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
    }
    r = await window.api.captureRect(rect);
  } finally {
    if (restoreUI) restoreUI();
  }
  if (!r || r.ok === false || !r.dataUrl) {
    const msg = String((r && r.error) || I18n.t("未知错误"));
    if (/empty/i.test(msg))
      throw new Error(
        I18n.t(
          "截图失败：主进程没取到画面（MTNode 窗口最小化或不可见）。请先把窗口显示出来再拍。",
        ),
      );
    throw new Error(msg);
  }
  let img;
  try {
    img = await loadDataUrlImage(r.dataUrl);
  } catch (_) {
    throw new Error(I18n.t("截图失败：") + "image");
  }
  const nativeW = img.naturalWidth || img.width;
  const nativeH = img.naturalHeight || img.height;
  let targetW = wantW;
  let targetH = wantH;
  if (targetW > 0 && !(targetH > 0)) targetH = Math.max(1, Math.round((targetW * nativeH) / nativeW));
  if (targetH > 0 && !(targetW > 0)) targetW = Math.max(1, Math.round((targetH * nativeW) / nativeH));
  let buf;
  let outW = nativeW;
  let outH = nativeH;
  if (targetW > 0 && targetH > 0 && (targetW !== nativeW || targetH !== nativeH)) {
    const cv = document.createElement("canvas");
    cv.width = targetW;
    cv.height = targetH;
    const g = cv.getContext("2d");
    if (!g) throw new Error(I18n.t("未知错误"));
    g.fillStyle = "#0a0e13";
    g.fillRect(0, 0, targetW, targetH);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = "high";
    g.drawImage(img, 0, 0, targetW, targetH);
    buf = base64ToBytes(cv.toDataURL("image/png").split(",")[1]);
    outW = targetW;
    outH = targetH;
  } else {
    buf = base64ToBytes(String(r.dataUrl).split(",")[1] || "");
  }
  let dest = outPath;
  let storedIn = "file";
  if (!dest) {
    /* 没给 path = 临时截图（只为当下核对，不是交付物）：落到画布工作目录的
       .mtnode-input/，与会话 / 开发会话的粘贴图同一处，由工作目录清理面板统一回收；
       不进画布资产目录（assets 里只该有真正要复用的图，临时图堆进去会越攒越多）。
       只有画布没有工作目录时才退回老路（资产目录），否则无处可写。 */
    const ws = String((wf && wf.workspace) || "").trim();
    if (ws && typeof joinPath === "function") {
      dest = joinPath(ws, ".mtnode-input", "screenshot-" + Date.now().toString(36) + ".png");
      const wr = await window.api.fileWriteBytes(dest, buf);
      if (wr && wr.ok === false) throw new Error(wr.error || I18n.t("保存失败"));
      storedIn = "workspace";
    } else {
      if (!wf || !wf.id) throw new Error(I18n.t("当前没有打开的画布"));
      const w = await window.api.assetWriteBase64(
        wf.id,
        "screen-shot-" + Date.now().toString(36),
        bytesToBase64(buf),
        "png",
      );
      if (!w || w.ok === false || !w.path)
        throw new Error((w && w.error) || I18n.t("保存失败"));
      dest = String(w.path);
      storedIn = "asset";
    }
  } else {
    const wr = await window.api.fileWriteBytes(dest, buf);
    if (wr && wr.ok === false) throw new Error(wr.error || I18n.t("保存失败"));
  }
  return {
    ok: true,
    action: "screenshot",
    kind: "screenshot",
    path: dest,
    storedIn: storedIn,
    mode: asCanvas ? "canvas" : "window",
    width: outW,
    height: outH,
    native: { width: nativeW, height: nativeH },
    pngKB: Math.round(((buf.length || 0) * 3) / 4 / 1024),
    note: I18n.t(
      "已是宿主写好的静态 PNG（不是录屏）。要核对图里内容，把 path 交给 mtnode_vision；要真的更大更清楚，先让用户把 MTNode 窗口拉大（或传 maximize:true）。",
    ),
  };
}

/* ── 写动作（mtnode_assets 的 create / addItem / importFile / updateText …）────
   2026-11 用户共识：MCP 与本机 Agent 都能往素材库里写（许可项 assets_write 单独一档），
   动作集与应用侧一致；写入的东西在 marker 里记 createdBy="mcp" / "agent"，
   素材库界面据此显示来源标记（应用创建的只能由那个应用自己改删）。
   实现不另写一套：全部走界面同一批 assets:* IPC，只有 createdBy 不同。 */
const ASSET_WRITE_ACTIONS = {
  create: 1,
  addItem: 1,
  importFile: 1,
  importFiles: 1,
  updateText: 1,
  updateMeta: 1,
  removeItem: 1,
  deleteAsset: 1,
};

function assetToolActor(data) {
  const who = String((data && data.actor) || "agent");
  if (who === "mcp") return { createdBy: "mcp", createdByName: "MCP 客户端" };
  return { createdBy: "agent", createdByName: "本机 Agent" };
}

async function assetAgentWrite(data, action) {
  const p = (data && data.params) || {};
  const who = assetToolActor(data);
  if (action === "create") {
    const r = await window.api.assetsCreate({
      catRel: String(p.catRel || p.category || ""),
      displayName: String(p.displayName || p.name || ""),
      desc: String(p.desc || ""),
      createdBy: who.createdBy,
      createdByName: who.createdByName,
    });
    if (!r || r.ok === false) throw new Error((r && r.error) || I18n.t("新建素材失败"));
    return { ok: true, action: action, asset: assetAgentAssetBrief(r.asset) };
  }
  if (action === "addItem") {
    const id = String(p.id || "").trim();
    if (!id) throw new Error(I18n.t("id 必填（素材 id）"));
    const arg = {
      id: id,
      title: String(p.title || ""),
      type: String(p.type || ""),
      createdBy: who.createdBy,
    };
    if (typeof p.content === "string") arg.content = p.content;
    if (p.srcPath) arg.srcPath = String(p.srcPath);
    if (p.base64) arg.base64 = String(p.base64);
    const r = await window.api.assetsItemAdd(arg);
    if (!r || r.ok === false) throw new Error((r && r.error) || I18n.t("添加内容失败"));
    return {
      ok: true,
      action: action,
      item: { id: r.item && r.item.id, title: r.item && r.item.title, type: r.item && r.item.type },
      asset: assetAgentAssetBrief(r.asset),
    };
  }
  if (action === "importFile" || action === "importFiles") {
    const paths = (Array.isArray(p.paths) ? p.paths : [p.path || p.srcPath || ""])
      .map((x) => String(x || "").trim())
      .filter(Boolean);
    if (!paths.length) throw new Error(I18n.t("没有要收进素材库的文件"));
    if (action === "importFiles") {
      const id = String(p.id || "").trim();
      if (!id) throw new Error(I18n.t("importFiles 需要 id（往这个素材追加内容）"));
      const r = await assetImportFilesInto(id, paths, who.createdBy);
      if (!r || r.ok === false) throw new Error((r && r.error) || I18n.t("收进素材库失败"));
      return {
        ok: true,
        action: action,
        asset: assetAgentAssetBrief(r.asset),
        added: (r.items || []).map((it) => ({ id: it.id, title: it.title, type: it.type })),
        skipped: r.skipped || [],
      };
    }
    const made = await window.api.assetsCreate({
      catRel: String(p.category || p.catRel || ""),
      displayName:
        String(p.name || p.displayName || "").trim() ||
        paths[0].split(/[\\/]/).pop().replace(/\.[^.]+$/, ""),
      desc: String(p.desc || ""),
      createdBy: who.createdBy,
      createdByName: who.createdByName,
    });
    if (!made || made.ok === false) throw new Error((made && made.error) || I18n.t("新建素材失败"));
    const wr = await assetImportFilesInto(made.asset.id, paths, who.createdBy);
    if (!wr || wr.ok === false) throw new Error((wr && wr.error) || I18n.t("收进素材库失败"));
    return {
      ok: true,
      action: "importFile",
      asset: assetAgentAssetBrief(wr.asset || made.asset),
      added: (wr.items || []).map((it) => ({ id: it.id, title: it.title, type: it.type })),
      skipped: wr.skipped || [],
    };
  }
  if (action === "updateText") {
    const id = String(p.id || "").trim();
    const itemId = String(p.itemId || "").trim();
    if (!id || !itemId) throw new Error(I18n.t("id 与 itemId 必填"));
    const r = await window.api.assetsItemUpdateText(id, itemId, String(p.content == null ? "" : p.content), String(p.title || ""));
    if (!r || r.ok === false) throw new Error((r && r.error) || I18n.t("写入失败"));
    return {
      ok: true,
      action: action,
      item: { id: r.item && r.item.id, title: r.item && r.item.title, bytes: r.item && r.item.bytes },
      asset: assetAgentAssetBrief(r.asset),
    };
  }
  if (action === "updateMeta") {
    const id = String(p.id || "").trim();
    if (!id) throw new Error(I18n.t("id 必填（素材 id）"));
    if (typeof p.displayName === "string" || typeof p.desc === "string") {
      const r = await window.api.assetsSaveMeta({
        id: id,
        displayName: typeof p.displayName === "string" ? p.displayName : undefined,
        desc: typeof p.desc === "string" ? p.desc : undefined,
      });
      if (!r || r.ok === false) throw new Error((r && r.error) || I18n.t("保存失败"));
    }
    if (typeof p.catRel === "string") {
      const scan = await assetAgentScan();
      const cur = ((scan && scan.scan && scan.scan.assets) || []).find((a) => String(a.id) === id) || null;
      if (!cur) throw new Error(I18n.t("素材不存在"));
      const r2 = await window.api.assetsRename(
        String(cur.rel || ""),
        String(cur.folder || ""),
        String(p.catRel || ""),
      );
      if (!r2 || r2.ok === false) throw new Error((r2 && r2.error) || I18n.t("移动到分类失败"));
    }
    const scan2 = await assetAgentScan();
    const after = ((scan2 && scan2.scan && scan2.scan.assets) || []).find((a) => String(a.id) === id) || null;
    return { ok: true, action: action, asset: after ? assetAgentAssetBrief(after) : null };
  }
  if (action === "removeItem") {
    const id = String(p.id || "").trim();
    const itemId = String(p.itemId || "").trim();
    if (!id || !itemId) throw new Error(I18n.t("id 与 itemId 必填"));
    const r = await window.api.assetsItemRemove(id, itemId);
    if (!r || r.ok === false) throw new Error((r && r.error) || I18n.t("删除内容失败"));
    return {
      ok: true,
      action: action,
      removed: { id: r.removed && r.removed.id, title: r.removed && r.removed.title },
      trash: String(r.trash || ""),
      asset: assetAgentAssetBrief(r.asset),
    };
  }
  if (action === "deleteAsset") {
    const id = String(p.id || "").trim();
    if (!id) throw new Error(I18n.t("id 必填（素材 id）"));
    const r = await window.api.assetsDelete(id);
    if (!r || r.ok === false) throw new Error((r && r.error) || I18n.t("删除素材失败"));
    return { ok: true, action: action, id: id, trash: String(r.trash || ""), rel: String(r.rel || "") };
  }
  throw new Error(I18n.t("未知素材写操作：") + action);
}

/** mtnode_assets 的宿主实现（唯一入口；分发在 renderer/app-db.js）。 */
async function handleAssetEvent(data) {
  const p = (data && data.params) || {};
  const action = String((data && data.action) || p.action || "list").trim();
  if (action === "list") return await assetAgentList(p);
  if (action === "read") return await assetAgentRead(p);
  if (action === "screenshot") return await assetAgentShot(p);
  if (ASSET_WRITE_ACTIONS[action]) return await assetAgentWrite(data, action);
  throw new Error(I18n.t("未知素材操作：") + action);
}

window.__mtnodeAssetOp = handleAssetEvent;

/* ════════════ 应用改库 → 画布刷新（主窗口侧） ════════════
   应用（story2video 这类窗口应用）是经主进程 app-host-bridge.js 的素材库通道直接写库的，
   渲染层那份扫描结果（ASSET_LIB.scan）不会自己变 —— 主进程写完会广播一次 assets:changed，
   这里收到就重扫一遍并刷新绑定了该素材的节点：应用里点「采用」之后，画布上那颗素材节点
   当场就有新条目，用户不用去手动打开素材库。广播只说明「变了」，扫描才是真源。 */
(function () {
  const api = window.api;
  if (!api || typeof api.onAssetsChanged !== "function") return;
  api.onAssetsChanged(() => {
    if (typeof assetsApiOk === "function" && !assetsApiOk()) return;
    if (typeof assetLinkVerify !== "function") return;
    assetLinkVerify(true).then(
      () => {
        if (typeof assetViewRerenderSoon === "function") assetViewRerenderSoon();
      },
      () => {},
    );
  });
})();
