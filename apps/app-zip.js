"use strict";
/* apps/app-zip.js — 应用打包排除规则、zip 导出、窗口截图与变更探针 */
function createAppZipHelpers(ctx) {
  const {
    mk, bad, fail, sha256, isObj, walkFiles, resolveInside, safeBaseName, safeAppId, safeEntry,
    rootsInfo, dirOfApp, readManifest, manifestOf, zipPathOf, appSummary, zipBuffer, fs, path,
    MAX_APP_PACK, SUB, CANVAS_EXT, ZIP_EXT, ICON_SHOT_MAX_BYTES, getDataDir,
    t, cacheDir, APP_KIND_DOWN, APP_KIND_DEV, APP_KINDS, readJson, writeJson,
  } = ctx;
  const getAppWins = () => ctx.getAppWins();
  const standaloneBridge = ctx.standaloneBridge;

/* ── 打包排除规则（本轮需求：应用开发过程中在应用目录里产生的中途内容与数据， */
const APP_PACK_EXCLUDE = {
  /* 任意层级：后缀（小写比较） */
  extAny: [".mtnodes", ".orig", ".bak", ".tmp", ".log"],
  /* 任意层级：相对路径前缀（目录） */
  dirAny: [".mtnode-input/"],
  /* 任意层级：路径里出现任一段即排（调试 / 中转目录） */
  segAny: [SUB.staging, ".dbg-profile"],
  /* 仅应用根目录那一层：精确文件名（小写比较） */
  rootNames: ["agents.md", "delivery.md", "product.md", "notes.md", "todo.md"],
  /* 仅应用根目录那一层：通配（* = 除 "/" 外任意串；匹配小写化后的名字） */
  rootGlobs: [
    "dev-*.js",
    "dev-*.mjs",
    "dev-*.cjs",
    "verify-*.mjs",
    "*-audit.*",
    "smoke*.*",
    "*-probe.*",
    "*-notes.md",
    "*-out.txt",
    "longtask-*.json",
    /* 独立应用可执行入口与快捷方式（本机按需生成，绝不随上架 zip / 导出包分发） */
    "*.exe",
    "*.lnk",
  ],
  /* 仅在 storage/ 之下：通配（Windows 下 storage 名大小写不敏感，命中判断先小写化） */
  storageGlobs: ["probe-*.txt"],
  /* 上架包另剔：app 自己的本机存档（本地导出 zip 保留 —— 换机搬家连存档一起走） */
  uploadOnlyDirs: [SUB.storage],
};
/* excluded 清单回执的条数上限：上架是 IPC 传 JSON，几百条路径会把回执撑大；
   条数另给 excludedCount（永远是真值），界面上写清「只列前 N 条」。 */
const APP_PACK_EXCLUDE_REPORT_MAX = 200;

/* 应用根目录那一层的通配匹配（整串匹配，大小写不敏感；只吃单段名字，不含 "/"） */
function packNameGlobHit(name, glob) {
  const g = String(glob || "").toLowerCase();
  if (!g) return false;
  const rx = g.replace(/[.+^${}()|[\]\\?]/g, "\\$&").replace(/\*/g, "[^/]*");
  return new RegExp("^" + rx + "$").test(String(name || "").toLowerCase());
}
/* 名字只在 storage/ 之下才判的通配（同上，只是作用域不同；storage 段大小写不敏感） */
function packStorageGlobHit(rel, name) {
  return APP_PACK_EXCLUDE.storageGlobs.some((g) => {
    if (!packNameGlobHit(name, g)) return false;
    const parts = rel.split("/");
    return parts.length >= 2 && String(parts[0] || "").toLowerCase() === SUB.storage;
  });
}
/* 这一条相对路径是不是「打包不该带的中途产物」（相对应用目录，"/" 分隔）。
   o.forUpload = true 时另剔 app 自己的本机存档（storage/）。 */
function packExcludedRel(rel, opts) {
  const r = String(rel == null ? "" : rel).replace(/\\/g, "/").replace(/^\/+/, "");
  if (!r) return false;
  const o = isObj(opts) ? opts : {};
  const lower = r.toLowerCase();
  const slash = r.lastIndexOf("/");
  const inRoot = slash < 0;
  const name = inRoot ? r : r.slice(slash + 1);
  const nameLower = name.toLowerCase();
  const segs = r.split("/").map((x) => x.toLowerCase());
  /* 上架包另剔：app 自己的本机存档（见 uploadOnlyDirs） */
  if (o.forUpload === true) {
    for (const d of APP_PACK_EXCLUDE.uploadOnlyDirs) {
      const dl = String(d).toLowerCase();
      if (lower === dl || lower.indexOf(dl + "/") === 0) return true;
    }
  }
  for (const d of APP_PACK_EXCLUDE.dirAny) if (lower.indexOf(String(d).toLowerCase()) === 0) return true;
  /* 路径里出现任一段即排（Windows 下 storage / .staging 等大小写不敏感，比较先小写化） */
  for (const d of APP_PACK_EXCLUDE.segAny) if (segs.indexOf(String(d).toLowerCase()) >= 0) return true;
  for (const e of APP_PACK_EXCLUDE.extAny) if (nameLower.endsWith(e)) return true;
  if (inRoot) {
    if (APP_PACK_EXCLUDE.rootNames.indexOf(nameLower) >= 0) return true;
    if (APP_PACK_EXCLUDE.rootGlobs.some((g) => packNameGlobHit(name, g))) return true;
  }
  if (packStorageGlobHit(r, name)) return true;
  return false;
}
/* 本机自己生成 / 与包无关的文件：打包一律不带它们（名字口径跟着清单走：画布与导出包分别是 */
function packExcludedFiles(dir, man, opts) {
  const name = safeBaseName((man && man.name) || path.basename(dir), "app");
  const out = [SUB.installed, name + CANVAS_EXT, name + ZIP_EXT];
  const extra = isObj(opts) && Array.isArray(opts.excludeExtra) ? opts.excludeExtra : [];
  for (const rel of extra) out.push(String(rel || ""));
  return out.filter((v, i) => v && out.indexOf(v) === i);
}
/* 应用目录 → 包里的文件清单（顺序稳定：按相对路径字典序；唯一读取实现，导出与上架包共用）。
   回 [{ name, data }] + excluded（被排除的中途产物，见 APP_PACK_EXCLUDE）+ excludedCount。 */
function packEntriesOf(dir, sid, opts) {
  const o = isObj(opts) ? opts : {};
  const man = manifestOf(dir, sid);
  const entry = safeEntry(man.entry) || SUB.index;
  const skip = packExcludedFiles(dir, man, o);
  const excluded = [];
  const warnings = [];
  /* 中途产物（规则表）命中即排；命中入口页则**保留**（宁可不排，也不让包因为缺入口页整包打不出来） */
  const devLeftover = (rel) => {
    if (!packExcludedRel(rel, o)) return false;
    if (rel === entry) {
      warnings.push(t("这个文件看起来是开发期产物，但它是 app.json 声明的入口页，已保留：") + rel);
      return false;
    }
    excluded.push(rel);
    return true;
  };
  const files = walkFiles(dir, "", [])
    .filter((rel) => {
      /* excludeExtra 是显式注入点：它说了就排（连入口页也不豁免）—— 冒烟靠它验「真少了一条」 */
      if (skip.indexOf(rel) >= 0) return false;
      if (devLeftover(rel)) return false;
      return true;
    })
    .sort();
  const entries = [];
  for (const rel of files) {
    const abs = resolveInside(dir, rel);
    if (!abs || !fs.existsSync(abs)) continue;
    let data = null;
    if (rel === SUB.manifest) {
      const packMan = Object.assign({}, readManifest(dir) || {});
      delete packMan.dev;
      data = Buffer.from(JSON.stringify(packMan, null, 2), "utf8");
    } else {
      data = fs.readFileSync(abs);
    }
    entries.push({ name: rel, data: data });
  }
  if (!entries.some((e) => e.name === entry)) return { ok: false, error: t("应用缺少入口页"), reason: "missing_entry" };
  /* 排除清单按相对路径字典序（与包内清单同序，界面上读起来稳），条数封顶、另给真值计数 */
  excluded.sort();
  return {
    ok: true,
    entries: entries,
    man: man,
    entry: entry,
    excluded: excluded.slice(0, APP_PACK_EXCLUDE_REPORT_MAX),
    excludedCount: excluded.length,
    warnings: warnings,
  };
}

function exportZip(id, opts) {
  const sid = safeAppId(id);
  if (!sid) return bad(t("应用 id 不合法"), "bad_id");
  const dir = dirOfApp(sid);
  if (!dir || !fs.existsSync(dir)) return Object.assign(bad(t("该应用不在本机"), "missing"), { missing: true, id: sid });
  try {
    const built = packEntriesOf(dir, sid, opts);
    if (built.ok === false) return bad(built.error, built.reason);
    const man = built.man;
    const entries = built.entries;
    const buf = zipBuffer(entries);
    if (buf.length > MAX_APP_PACK) {
      return Object.assign(
        bad(t("应用整包超过 10MB：应用目录只放源码，运行时 / 依赖 / 权重请改成首次启动时自装"), "too_large"),
        { bytes: buf.length, limit: MAX_APP_PACK }
      );
    }
    const out = zipPathOf(dir, man.name);
    const tmp = out + ".tmp" + process.pid;
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, out);
    return {
      ok: true,
      id: sid,
      name: man.name,
      path: out,
      file: path.basename(out),
      bytes: buf.length,
      sha256: sha256(buf),
      files: entries.length,
      version: man.version,
      /* 被排除的中途产物（开发期产物 / 本机生成物，见 APP_PACK_EXCLUDE）：
         上架窗拿它显示「已排除 N 个开发文件」并可展开清单（本条需求 · 可核对）。 */
      excluded: built.excluded || [],
      excludedCount: Number(built.excludedCount) || 0,
      warnings: built.warnings || [],
    };
  } catch (err) {
    return fail(err);
  }
}

/* ---------------- 上架辅助：拍应用窗口 + 现打包读回 base64（§七） */

/* 拍该应用**自己**的窗口（不是整屏）。窗口没开 / 最小化时如实报错让用户先点「启动」， */
async function shotAppWindow(id) {
  const sid = safeAppId(id);
  if (!sid) return bad(t("应用 id 不合法"), "bad_id");
  const w = getAppWins().get(sid);
  if (!w || w.isDestroyed()) {
    /* 若该应用正以独立进程（standalone）运行，经本地控制口请求截图（与内嵌窗口同口径） */
    const rec = standaloneBridge.readAppControlRecord(String(getDataDir() || ""), sid);
    if (rec) {
      try {
        const sr = await standaloneBridge.sendAppControl(rec, "/ctl/shot", {}, 15000);
        if (!sr || sr.ok !== true || !sr.base64) {
          return bad(
            (sr && sr.error) || t("拍应用窗口失败：独立应用未返回截图"),
            (sr && sr.code) || "shot_failed",
          );
        }
        const buf = Buffer.from(String(sr.base64), "base64");
        const ext = String(sr.ext || "png") === "jpg" ? "jpg" : "png";
        const out = path.join(
          mk(path.join(String(getDataDir() || ""), "captures")),
          "app-" + sid + "-" + Date.now().toString(36) + "." + ext,
        );
        fs.writeFileSync(out, buf);
        return {
          ok: true,
          id: sid,
          path: out,
          file: path.basename(out),
          bytes: buf.length,
          ext: ext,
          width: Number(sr.width) || 0,
          height: Number(sr.height) || 0,
          scaled: false,
        };
      } catch (err) {
        return bad(t("拍应用窗口失败：") + ((err && err.message) || err), "shot_failed");
      }
    }
    return bad(t("这个应用的窗口还没打开：先点「启动」，再回来拍图"), "not_open");
  }
  if (w.isMinimized()) return bad(t("应用窗口已最小化：先还原窗口，再回来拍图"), "minimized");
  try {
    const img = await w.webContents.capturePage();
    if (!img || img.isEmpty()) return bad(t("截图为空：应用窗口可能还没画出来，稍等一下再拍"), "empty_shot");
    const full = img.toPNG();
    if (!full || !full.length) return bad(t("截图为空：应用窗口可能还没画出来，稍等一下再拍"), "empty_shot");
    const size = img.getSize ? img.getSize() : { width: 0, height: 0 };
    /* 版本 ①：原图（够小就用它，最清晰） */
    let buf = full;
    let ext = "png";
    if (buf.length > ICON_SHOT_MAX_BYTES) {
      /* 版本 ②：缩到 512 宽（等比）的 PNG */
      let small = null;
      try {
        const sw = Math.max(1, Math.min(512, Number(size.width) || 512));
        small = img.resize({ width: sw, quality: "good" }).toPNG();
      } catch (_) {
        small = null;
      }
      if (small && small.length) {
        buf = small;
      }
      /* 版本 ③：仍超上限 → JPEG(85)，图标口径允许 jpeg */
      if (buf.length > ICON_SHOT_MAX_BYTES) {
        try {
          const jpg = (small ? img.resize({ width: Math.max(1, Math.min(512, Number(size.width) || 512)), quality: "good" }) : img).toJPEG(85);
          if (jpg && jpg.length && jpg.length < buf.length) {
            buf = jpg;
            ext = "jpg";
          }
        } catch (_) {}
      }
    }
    const out = path.join(mk(path.join(String(getDataDir() || ""), "captures")),
      "app-" + sid + "-" + Date.now().toString(36) + "." + ext);
    fs.writeFileSync(out, buf);
    return {
      ok: true, id: sid, path: out, file: path.basename(out), bytes: buf.length, ext: ext,
      width: Number(size.width) || 0, height: Number(size.height) || 0,
      scaled: buf.length !== full.length,
    };
  } catch (err) {
    return bad(t("拍应用窗口失败：") + ((err && err.message) || err), "shot_failed");
  }
}

/* 上架用：**现打一份** zip 再读回 base64（与 exportZip 同一份打包实现：应用目录里的应用文件 */
function readPackBase64(id) {
  const r = exportZip(id, { forUpload: true });
  if (!r || r.ok === false) return r || bad(t("打包失败"), "pack_failed");
  try {
    const buf = fs.readFileSync(r.path);
    return {
      ok: true,
      id: r.id,
      name: r.name,
      version: r.version,
      path: r.path,
      file: r.file,
      files: r.files,
      bytes: buf.length,
      sha256: sha256(buf),
      base64: buf.toString("base64"),
      excluded: r.excluded || [],
      excludedCount: Number(r.excludedCount) || 0,
      warnings: r.warnings || [],
    };
  } catch (err) {
    return fail(err);
  }
}

/* ---------------- 变更探测（mtime 快照比对：预览刷新 + 重打包） ---------------- */

const snapshotPath = () => path.join(cacheDir(), "snapshot.json");

function snapshotOf(root) {
  const apps = Object.create(null);
  if (fs.existsSync(root)) {
    let ents = [];
    try {
      ents = fs.readdirSync(root, { withFileTypes: true });
    } catch {}
    for (const ent of ents) {
      if (!ent.isDirectory() || ent.name.startsWith(".")) continue;
      const id = safeAppId(ent.name);
      if (!id) continue;
      const s = appSummary(root, id);
      if (s) apps[id] = { files: s.files, bytes: s.bytes, mtimeMs: s.mtimeMs, version: s.version };
    }
  }
  return { at: Date.now(), root: root, apps: apps };
}
/* 与上一份快照比对：新增 / 内容变更 / 移除。首次调用（没有上一份）不算「全都变了」，
   只落一份基线并回 changed=[]。 */
function probeChanges() {
  /* 两套根各自快照（下载的 + 开发的），合并成一份按 id 的变更表 */
  const roots = rootsInfo();
  const root = String((roots[APP_KIND_DOWN] || {}).path || "");
  const configured =
    !!(roots[APP_KIND_DOWN] || {}).configured || !!(roots[APP_KIND_DEV] || {}).configured;
  const prev = readJson(snapshotPath(), null);
  const next = (() => {
    const merged = { at: Date.now(), root: root, apps: Object.create(null) };
    for (const k of APP_KINDS) {
      const r = String((roots[k] || {}).path || "");
      if (!r) continue;
      const snap = snapshotOf(r);
      for (const id of Object.keys(snap.apps)) merged.apps[id] = snap.apps[id];
    }
    return merged;
  })();
  let changed = [];
  let added = [];
  let removed = [];
  let unchanged = 0;
  if (!prev || !isObj(prev.apps) || path.resolve(String(prev.root || "")) !== path.resolve(root)) {
    writeJson(snapshotPath(), next);
    return {
      ok: true,
      baseline: true,
      root: root,
      configured: configured,
      at: next.at,
      changed: [],
      added: Object.keys(next.apps),
      removed: [],
      unchanged: 0,
    };
  }
  for (const id of Object.keys(next.apps)) {
    const a = next.apps[id];
    const b = prev.apps[id];
    if (!b) added.push(id);
    else if (b.mtimeMs !== a.mtimeMs || b.files !== a.files || b.bytes !== a.bytes || b.version !== a.version)
      changed.push({ id: id, from: b, to: a });
    else unchanged++;
  }
  for (const id of Object.keys(prev.apps)) if (!next.apps[id]) removed.push(id);
  writeJson(snapshotPath(), next);
  return {
    ok: true,
    baseline: false,
    root: root,
    configured: configured,
    at: next.at,
    previousAt: Number(prev.at) || 0,
    changed: changed,
    added: added,
    removed: removed,
    unchanged: unchanged,
    any: !!(changed.length || added.length || removed.length),
  };
}

  return { APP_PACK_EXCLUDE, packExcludedFiles, packEntriesOf, exportZip, shotAppWindow, readPackBase64, probeChanges, snapshotPath };
}
module.exports = { createAppZipHelpers };
