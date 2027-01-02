"use strict";
/**
 * director-store.js — 导演台（Director Console · 镜台）主进程持久化存储层（schema v3）
 * ============================================================================
 * 零外部依赖、纯 Node，可直接被 test/smoke-director.js 引入真跑。
 *
 * 落盘位置（严禁写应用安装目录）：
 *   <DATA_DIR>/director/index.json
 *   <DATA_DIR>/director/projects/<workId>/project.json
 *   <DATA_DIR>/director/projects/<workId>/media/<category>/...
 *   <DATA_DIR>/director/projects/<workId>/exports/...
 *
 * 硬约束：
 *   · 原子写入（写 tmp 文件 + rename）；
 *   · 全局与章节资产视觉设定/参考图变更 → asset.rev 自动 +1，引用镜头标 stale=true；
 *   · 自动将旧 schema v1/v2 归一化为 v3 作品模型（Work → Chapter → Shot + Timeline）；
 *   · 严格门禁：非 ms2308 一律返回 { ok:false, error:"forbidden", code:"E_ADMIN_ONLY" }。
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const core = require("./renderer/director-core.js");
const directorZip = require("./main/director-zip");

const WORK_ZIP_MANIFEST = "mtnode-director-package.json";
const ZIP_SKIP_NAMES = new Set([".DS_Store", "Thumbs.db", "desktop.ini", "__MACOSX"]);
const ZIP_SKIP_DIRS = new Set([".git", "node_modules", ".dsh-probe", "__pycache__", ".staging", ".zip-import-staging", "__MACOSX"]);

function shouldSkipZipFileName(name) {
  const n = String(name || "");
  if (!n || ZIP_SKIP_NAMES.has(n)) return true;
  if (/\.tmp(?:\.[^.]*)?$/i.test(n) || n.endsWith(".bak") || n.endsWith(".part")) return true;
  return false;
}

function collectFilesForZip(baseDir, relPrefix, outMap, opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const includeExports = !!o.includeExports;
  const skipAbsLower = o.skipAbsLower || "";
  let ents = [];
  try { ents = fs.readdirSync(baseDir, { withFileTypes: true }); } catch (_) { return; }
  for (const ent of ents) {
    const abs = path.join(baseDir, ent.name);
    const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
    const relPosix = rel.replace(/\\/g, "/");
    if (ent.isDirectory()) {
      if (ZIP_SKIP_DIRS.has(ent.name)) continue;
      if (!relPrefix && !includeExports && (ent.name === "exports" || ent.name === "davinci")) continue;
      collectFilesForZip(abs, relPosix, outMap, o);
    } else if (ent.isFile()) {
      if (shouldSkipZipFileName(ent.name)) continue;
      if (!relPrefix && (ent.name === PROJECT_FILE || ent.name === WORK_ZIP_MANIFEST)) continue;
      if (skipAbsLower && normLocalPathKey(abs) === skipAbsLower) continue;
      const key = relPosix.toLowerCase();
      if (!outMap.has(key)) outMap.set(key, { name: relPosix, filePath: abs });
    }
  }
}

function copyExtractedDir(src, dst, counter) {
  const cnt = counter || { importedFiles: 0, importedBytes: 0 };
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dst, ent.name);
    if (ent.isDirectory()) {
      if (ZIP_SKIP_DIRS.has(ent.name) || IMPORT_SKIP_DIRS.has(ent.name)) continue;
      copyExtractedDir(s, d, cnt);
    } else if (ent.isFile()) {
      if (shouldSkipZipFileName(ent.name)) continue;
      if (ent.name === PROJECT_FILE || ent.name === WORK_ZIP_MANIFEST) {
        if (cnt._rootDir && path.resolve(src) === path.resolve(cnt._rootDir)) continue;
      }
      fs.copyFileSync(s, d);
      cnt.importedFiles++;
      try { cnt.importedBytes += fs.statSync(d).size || 0; } catch (_) {}
    }
  }
  return cnt;
}

function hasWorkMarkerDir(dirPath) {
  if (!dirPath || !fs.existsSync(dirPath)) return false;
  return (
    fs.existsSync(path.join(dirPath, PROJECT_FILE)) ||
    fs.existsSync(path.join(dirPath, ".mtnode-director", PROJECT_FILE)) ||
    fs.existsSync(path.join(dirPath, "work.index.json")) ||
    fs.existsSync(path.join(dirPath, ".mtnode-director", "work.index.json"))
  );
}

const INDEX_FILE = "index.json";
const PROJECT_FILE = "project.json";
const MAX_AUDIT = 500;
const AUDIT_KEEP_MS = 7 * 86400000;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

function pruneAuditLog(list) {
  const arr = Array.isArray(list) ? list : [];
  const cutoff = Date.now() - AUDIT_KEEP_MS;
  const kept = arr.filter((x) => {
    if (!x) return false;
    const t = Date.parse(x.at || x.ts || "");
    return !Number.isFinite(t) || t >= cutoff;
  });
  return kept.length > MAX_AUDIT ? kept.slice(0, MAX_AUDIT) : kept;
}

function nowIso() {
  return new Date().toISOString();
}

function genId(prefix) {
  const p = String(prefix || "id").replace(/[^a-z0-9_-]/gi, "");
  return p + "_" + Date.now().toString(36) + "_" + crypto.randomBytes(3).toString("hex");
}

function clone(v) {
  return v == null ? v : JSON.parse(JSON.stringify(v));
}

function stableHash(v) {
  const norm = (x) => {
    if (x === null || typeof x !== "object") return JSON.stringify(x);
    if (Array.isArray(x)) return "[" + x.map(norm).join(",") + "]";
    const keys = Object.keys(x).sort();
    return (
      "{" +
      keys
        .filter((k) => x[k] !== undefined)
        .map((k) => JSON.stringify(k) + ":" + norm(x[k]))
        .join(",") +
      "}"
    );
  };
  return crypto.createHash("sha256").update(norm(v)).digest("hex").slice(0, 16);
}

function atomicWriteJson(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = filePath + ".tmp." + process.pid + "." + Date.now() + "." + Math.random().toString(36).slice(2, 6);
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmp, filePath);
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (_) {
    return fallback;
  }
}

function safeId(id) {
  const s = String(id || "").trim();
  return ID_RE.test(s) ? s : "";
}

function assetVisualSignature(asset) {
  if (!asset || typeof asset !== "object") return "";
  return stableHash({
    appearancePrompt: String(asset.appearancePrompt || ""),
    description: String(asset.description || ""),
    spec: Array.isArray(asset.spec) ? asset.spec : [],
    promptTargets: Array.isArray(asset.promptTargets) ? asset.promptTargets : [],
    mediaPath: String(asset.mediaPath || ""),
    negativeTags: Array.isArray(asset.negativeTags) ? asset.negativeTags : [],
    turnaround: asset.turnaround || {},
    expressions: Array.isArray(asset.expressions) ? asset.expressions : [],
    refImages: Array.isArray(asset.refImages) ? asset.refImages : [],
    refGallery: Array.isArray(asset.refGallery) ? asset.refGallery : [],
    variants: Array.isArray(asset.variants)
      ? asset.variants.map((v) => ({ id: v && v.id, name: v && v.name, prompt: v && v.prompt, image: v && v.image }))
      : [],
    lora: asset.lora || null,
  });
}

function defaultProjectShell(payload) {
  const p = payload && typeof payload === "object" ? payload : {};
  const normalized = core.normalizeWork(p);
  normalized.id = safeId(normalized.id) || genId("work");
  if (!normalized.createdAt) normalized.createdAt = nowIso();
  normalized.updatedAt = nowIso();
  return normalized;
}

function summarizeProject(work) {
  const w = work && typeof work === "object" ? work : {};
  let chapterCount = 0;
  let shotCount = 0;
  let approvedCount = 0;
  let costSpent = 0;
  const globalAssetCount = w.global && Array.isArray(w.global.assets) ? w.global.assets.length : Array.isArray(w.assets) ? w.assets.length : 0;
  const globalDocCount = w.global && Array.isArray(w.global.docs) ? w.global.docs.length : 0;

  if (Array.isArray(w.chapters)) {
    chapterCount = w.chapters.length;
    for (const ch of w.chapters) {
      for (const sh of (ch && ch.shots) || []) {
        shotCount++;
        if (sh && sh.status === "approved") approvedCount++;
        costSpent += Number((sh && sh.costSpent) || 0);
      }
    }
  } else if (Array.isArray(w.episodes)) {
    chapterCount = w.episodes.length;
    for (const ep of w.episodes) {
      for (const sc of (ep && ep.scenes) || []) {
        for (const sh of (sc && sc.shots) || []) {
          shotCount++;
          if (sh && sh.status === "approved") approvedCount++;
          costSpent += Number((sh && sh.costSpent) || 0);
        }
      }
    }
  }

  return {
    schema: Number(w.schema) || 3,
    id: w.id,
    name: w.name || "未命名作品",
    logline: w.logline || "",
    template: w.template || "blank",
    coverPath: (w.dashboard && w.dashboard.coverPath) || "",
    aspectRatio: (w.look && w.look.aspectRatio) || "16:9",
    fps: Number((w.look && w.look.fps) || 24),
    chapterCount,
    episodeCount: chapterCount, // 旧字段别名
    globalAssetCount,
    globalDocCount,
    shotCount,
    approvedCount,
    costSpent: Math.round(costSpent * 100) / 100,
    workspaceDir: w.workspaceDir || "",
    updatedAt: w.updatedAt || nowIso(),
  };
}

function atomicWriteText(filePath, text) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = filePath + ".tmp." + process.pid + "." + Date.now() + "." + Math.random().toString(36).slice(2, 6);
  fs.writeFileSync(tmp, String(text == null ? "" : text), "utf8");
  fs.renameSync(tmp, filePath);
}

function yamlStr(s) {
  return JSON.stringify(String(s == null ? "" : s));
}

function renderDocMarkdown(doc) {
  const fm = [
    "---",
    `id: ${yamlStr(doc.id)}`,
    `title: ${yamlStr(doc.title)}`,
    `category: ${yamlStr(doc.category)}`,
    `categoryLabel: ${yamlStr(core.docCategoryLabelOf(doc))}`,
    `grid: ${JSON.stringify(doc.grid || { x: 0, y: 0, w: 6, h: 4 })}`,
    `showOnDashboard: ${doc.showOnDashboard !== false}`,
    `injectToPrompt: ${!!doc.injectToPrompt}`,
    `rev: ${Math.max(1, Number(doc.rev) || 1)}`,
    `updatedAt: ${yamlStr(doc.updatedAt || nowIso())}`,
    "---",
    "",
  ].join("\n");
  return fm + String(doc.content || "");
}

function projectWorkFiles(work, pDir) {
  const w = core.normalizeWork(work);
  const root = path.resolve(pDir);
  const globalDir = path.join(root, "global");
  const chaptersDir = path.join(root, "chapters");
  fs.mkdirSync(globalDir, { recursive: true });
  fs.mkdirSync(chaptersDir, { recursive: true });

  const brief = core.buildWorkBrief(w, root, { includeContent: false });
  atomicWriteText(path.join(root, "WORK.md"), brief.markdown);
  atomicWriteJson(path.join(root, "work.index.json"), brief.index);

  // 全局文档投影（按首页网格布局顺序，并清理旧残留 .md）
  const sortedDocs = core.sortDocsByGrid((w.global && w.global.docs) || []);
  const keepGlobalFiles = new Set(["assets.json"]);
  sortedDocs.forEach((doc, idx) => {
    const rel = core.globalDocRelPath(doc, idx);
    const fileName = path.basename(rel);
    keepGlobalFiles.add(fileName);
    atomicWriteText(path.join(globalDir, fileName), renderDocMarkdown(doc));
  });
  for (const name of fs.readdirSync(globalDir)) {
    if (/\.md$/i.test(name) && !keepGlobalFiles.has(name)) {
      try { fs.rmSync(path.join(globalDir, name), { force: true }); } catch (_) {}
    }
  }
  atomicWriteJson(path.join(globalDir, "assets.json"), brief.assetsProjection || brief.index.globalAssets);

  // 章节目录投影（清理已删或改名残留的旧章节目录）
  const keepChapterDirs = new Set();
  (w.chapters || []).forEach((ch, idx) => {
    const dirRel = core.chapterDirRelPath(ch, idx);
    const dirName = path.basename(dirRel);
    keepChapterDirs.add(dirName);
    const chDir = path.join(chaptersDir, dirName);
    fs.mkdirSync(chDir, { recursive: true });

    const actDocIds = new Set(ch.activatedGlobalDocIds || []);
    const actAstIds = new Set(ch.activatedGlobalAssetIds || []);
    const actDocs = brief.index.globalDocs.filter((d) => actDocIds.has(d.id));
    const actAsts = brief.index.globalAssets.filter((a) => actAstIds.has(a.id));

    const shotsLite = (ch.shots || []).map((sh) => {
      const tk = core.selectedTakeOf(sh);
      const specObj = {};
      for (const s of Array.isArray(sh.spec) ? sh.spec : []) {
        if (s && s.value && String(s.value).trim()) specObj[s.label || s.key] = String(s.value).trim();
      }
      return {
        id: sh.id,
        code: sh.code,
        title: sh.title || "",
        durationSec: sh.durationSec,
        status: sh.status,
        promptFormat: sh.promptFormat,
        promptText: sh.promptText || "",
        storyDesc: sh.storyDesc || "",
        previzStage: sh.previzStage && sh.previzStage.glbPath
          ? {
              unit: sh.previzStage.unit || "m",
              glbPath: sh.previzStage.glbPath,
              scultaPngPath: sh.previzStage.scultaPngPath || "",
              partCount: Array.isArray(sh.previzStage.parts) ? sh.previzStage.parts.length : 0,
              updatedAt: sh.previzStage.updatedAt || "",
            }
          : null,
        subShots: (Array.isArray(sh.subShots) ? sh.subShots : []).map((ss) => ({
          id: ss.id,
          order: ss.order,
          title: ss.title || "",
          durationSec: ss.durationSec,
          shotSize: ss.shotSize,
          cameraMove: ss.cameraMove,
          cameraAngle: ss.cameraAngle,
          focalLength: ss.focalLength,
          lighting: ss.lighting,
          description: ss.description || "",
          dialogue: ss.dialogue || "",
          previz: ss.previz
            ? {
                useSegmentStage: ss.previz.useSegmentStage !== false,
                glbPath: ss.previz.glbPath || "",
                lastImagePath: ss.previz.lastImagePath || "",
                lastVideoPath: ss.previz.lastVideoPath || "",
                shadeMode: ss.previz.shadeMode || "clay",
                cameraKeyframes: Array.isArray(ss.previz.cameraTrack) ? ss.previz.cameraTrack.length : 0,
              }
            : null,
        })),
        spec: specObj,
        promptTargets: (Array.isArray(sh.promptTargets) ? sh.promptTargets : []).map((t) => ({
          targetId: t.targetId,
          label: t.label,
          category: t.category,
          prompt: t.prompt,
          params: t.params || "",
        })),
        refs: sh.refs || [],
        selectedTakePath: (tk && tk.path) || "",
        takes: (Array.isArray(sh.takes) ? sh.takes : []).map((t) => ({
          id: t.id,
          suffix: t.suffix || "",
          stage: t.stage || "raw",
          path: t.path || "",
          selected: t.id === sh.selectedTakeId,
        })),
      };
    });
    atomicWriteJson(path.join(chDir, "shots.json"), shotsLite);

    const chNotes = typeof core.extractTimelineNotes === "function" ? core.extractTimelineNotes(ch, work) : [];
    const chAssets = Array.isArray(ch.assets) ? ch.assets.filter((a) => a && typeof a === "object") : [];
    const chLines = [
      `# ${String(ch.index || idx + 1).padStart(2, "0")}. ${ch.title}`,
      "",
      ch.summary ? `> ${ch.summary}` : "",
      `- **章节 ID**: \`${ch.id}\`（1 章 = 1 条完整独立成片视频 / 单集，独占 1 条 6 轨剪辑时间轴）`,
      `- **片段数**: ${shotsLite.length} 段 · 目标时长 ${Number(ch.targetDurationSec) || 60}s`,
      "",
      "## 激活的全局文档",
      actDocs.length ? actDocs.map((d) => `- ${d.title} (\`../../${d.relPath}\`)`).join("\n") : "_无_",
      "",
      "## 激活的全局素材",
      actAsts.length ? actAsts.map((a) => `- \`@${a.handle}\` (${a.kind})`).join("\n") : "_无_",
      "",
      "## 本章素材",
      chAssets.length ? chAssets.slice(0, 120).map((a) => `- \`@${a.handle}\` (${a.kind}, \`${a.id}\`)`).join("\n") : "_无_",
      "",
      "## 片段速查",
      shotsLite.length
        ? shotsLite.map((s) => {
            const brands = (Array.isArray(s.promptTargets) ? s.promptTargets : []).map((t) => t.label || t.targetId).filter(Boolean);
            const brandTag = brands.length ? ` · 品牌: ${brands.join(" / ")}` : "";
            const plotSum = String(s.storyDesc || "").replace(/\s+/g, " ").trim().slice(0, 120);
            const head = `- **${s.code}** ${s.title || ""} (${s.durationSec}s · ${Array.isArray(s.subShots) ? s.subShots.length : 0} 镜 · ${s.status}${brandTag})`;
            return plotSum ? `${head}\n  - 通用剧情：${plotSum}` : head;
          }).join("\n")
        : "_暂无片段_",
      "",
    ];
    if (chNotes.length) {
      chLines.push("## 剪辑台注释轨（导演修改意见）");
      chNotes.forEach((n) => {
        const codes = (n.overlappingShots || []).map((s) => s.code || s.title).filter(Boolean);
        const tag = codes.length ? ` [${codes.join(", ")}]` : "";
        chLines.push(`- \`${n.timecode}\`${tag} ${n.expandedContent || n.content || "（空注释）"}`);
      });
      chLines.push("");
    }
    atomicWriteText(path.join(chDir, "CHAPTER.md"), chLines.filter((x, i, a) => !(x === "" && a[i - 1] === "")).join("\n"));

    const scriptPath = path.join(chDir, "script.md");
    if (String(ch.scriptText || "").trim()) atomicWriteText(scriptPath, String(ch.scriptText));
    else if (fs.existsSync(scriptPath)) { try { fs.rmSync(scriptPath, { force: true }); } catch (_) {} }

    const docsDir = path.join(chDir, "docs");
    const chDocs = Array.isArray(ch.docs) ? ch.docs : [];
    if (chDocs.length) {
      fs.mkdirSync(docsDir, { recursive: true });
      const keepChDocs = new Set();
      chDocs.forEach((cd, di) => {
        const fn = `${String(di).padStart(2, "0")}_${core.safeFileSlug(cd.title, cd.id)}.md`;
        keepChDocs.add(fn);
        atomicWriteText(path.join(docsDir, fn), renderDocMarkdown(cd));
      });
      for (const name of fs.readdirSync(docsDir)) {
        if (/\.md$/i.test(name) && !keepChDocs.has(name)) {
          try { fs.rmSync(path.join(docsDir, name), { force: true }); } catch (_) {}
        }
      }
    } else if (fs.existsSync(docsDir)) {
      try { fs.rmSync(docsDir, { recursive: true, force: true }); } catch (_) {}
    }
  });
  for (const ent of fs.readdirSync(chaptersDir, { withFileTypes: true })) {
    if (ent.isDirectory() && !keepChapterDirs.has(ent.name)) {
      try { fs.rmSync(path.join(chaptersDir, ent.name), { recursive: true, force: true }); } catch (_) {}
    }
  }
  return brief.index.files;
}

function copyTreeFiltered(src, dst) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dst, ent.name);
    if (ent.isDirectory()) copyTreeFiltered(s, d);
    else if (ent.isFile()) fs.copyFileSync(s, d);
  }
}

function syncWorkspaceMirror(work, pDir) {
  const ws = String((work && work.workspaceDir) || "").trim();
  if (!ws || !fs.existsSync(ws)) return { ok: false, skipped: true, reason: "未设置工作目录或目录不存在" };
  try {
    const mirrorRoot = path.join(path.resolve(ws), ".mtnode-director");
    fs.mkdirSync(mirrorRoot, { recursive: true });
    for (const f of ["WORK.md", "work.index.json"]) {
      const s = path.join(pDir, f);
      if (fs.existsSync(s)) fs.copyFileSync(s, path.join(mirrorRoot, f));
    }
    for (const d of ["global", "chapters"]) {
      const dst = path.join(mirrorRoot, d);
      if (fs.existsSync(dst)) fs.rmSync(dst, { recursive: true, force: true });
      copyTreeFiltered(path.join(pDir, d), dst);
    }
    return { ok: true, mirrorDir: mirrorRoot };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

function collectAllAssets(work) {
  const map = new Map();
  if (!work || typeof work !== "object") return map;
  if (work.global && Array.isArray(work.global.assets)) {
    for (const a of work.global.assets) if (a && a.id) map.set("global:" + a.id, a);
  }
  if (Array.isArray(work.assets)) {
    for (const a of work.assets) if (a && a.id) map.set("global:" + a.id, a);
  }
  if (Array.isArray(work.chapters)) {
    for (const ch of work.chapters) {
      for (const a of (ch && ch.assets) || []) if (a && a.id) map.set("chapter:" + ch.id + ":" + a.id, a);
    }
  }
  return map;
}

function propagateAssetRevs(prevWork, nextWork) {
  if (!nextWork || typeof nextWork !== "object") return [];
  const prevMap = collectAllAssets(prevWork);
  const changedIds = new Set();

  const checkList = (list, scopePrefix) => {
    if (!Array.isArray(list)) return;
    for (const a of list) {
      if (!a || !a.id) continue;
      const prev = prevMap.get(scopePrefix + a.id);
      if (!prev) {
        if (!Number.isFinite(Number(a.rev)) || Number(a.rev) < 1) a.rev = 1;
        continue;
      }
      const baseRev = Math.max(1, Number(prev.rev) || 1);
      if (assetVisualSignature(prev) !== assetVisualSignature(a)) {
        a.rev = baseRev + 1;
        a.updatedAt = nowIso();
        changedIds.add(a.id);
      } else if (!Number.isFinite(Number(a.rev)) || Number(a.rev) < baseRev) {
        a.rev = baseRev;
      }
    }
  };

  if (nextWork.global && Array.isArray(nextWork.global.assets)) checkList(nextWork.global.assets, "global:");
  if (Array.isArray(nextWork.assets)) checkList(nextWork.assets, "global:");
  if (Array.isArray(nextWork.chapters)) {
    for (const ch of nextWork.chapters) {
      if (ch && Array.isArray(ch.assets)) checkList(ch.assets, "chapter:" + ch.id + ":");
    }
  }

  const staleShotIds = [];
  if (!changedIds.size) return staleShotIds;

  const markShotIfHit = (sh) => {
    if (!sh) return;
    const refs = Array.isArray(sh.refs) ? sh.refs : [];
    const oldRefs = Array.isArray(sh.assetRefs) ? sh.assetRefs : [];
    const hit = refs.some((r) => r && changedIds.has(r.assetId)) || oldRefs.some((r) => r && changedIds.has(r.assetId));
    if (hit) {
      sh.stale = true;
      if (!staleShotIds.includes(sh.id)) staleShotIds.push(sh.id);
    }
  };

  if (Array.isArray(nextWork.chapters)) {
    for (const ch of nextWork.chapters) {
      for (const sh of (ch && ch.shots) || []) markShotIfHit(sh);
    }
  }
  if (Array.isArray(nextWork.episodes)) {
    for (const ep of nextWork.episodes) {
      for (const sc of (ep && ep.scenes) || []) {
        for (const sh of (sc && sc.shots) || []) markShotIfHit(sh);
      }
    }
  }
  return staleShotIds;
}

function isSubOrSamePath(a, b) {
  if (!a || !b) return false;
  let pa = path.resolve(String(a));
  let pb = path.resolve(String(b));
  if (process.platform === "win32") {
    pa = pa.toLowerCase();
    pb = pb.toLowerCase();
  }
  if (pa === pb) return true;
  const sep = path.sep;
  const paSlash = pa.endsWith(sep) ? pa : pa + sep;
  const pbSlash = pb.endsWith(sep) ? pb : pb + sep;
  return pb.startsWith(paSlash) || pa.startsWith(pbSlash);
}

function isDirInside(parentDir, childDir) {
  if (!parentDir || !childDir) return false;
  let pa = path.resolve(String(parentDir));
  let ch = path.resolve(String(childDir));
  if (process.platform === "win32") {
    pa = pa.toLowerCase();
    ch = ch.toLowerCase();
  }
  if (pa === ch) return true;
  const sep = path.sep;
  return ch.startsWith(pa.endsWith(sep) ? pa : pa + sep);
}

const IMPORT_SKIP_DIRS = new Set([".git", "node_modules", ".dsh-probe", "__pycache__"]);

function countFolderStats(rootDir) {
  let fileCount = 0;
  let totalBytes = 0;
  const queue = [{ dir: rootDir, depth: 0 }];
  let visited = 0;
  while (queue.length && visited < 10000) {
    const cur = queue.shift();
    let ents = [];
    try { ents = fs.readdirSync(cur.dir, { withFileTypes: true }); } catch (_) { continue; }
    for (const ent of ents) {
      visited++;
      if (visited > 10000) break;
      const full = path.join(cur.dir, ent.name);
      if (ent.isDirectory()) {
        if (!IMPORT_SKIP_DIRS.has(ent.name)) queue.push({ dir: full, depth: cur.depth + 1 });
      } else if (ent.isFile()) {
        fileCount++;
        try { totalBytes += fs.statSync(full).size || 0; } catch (_) {}
      }
    }
  }
  return { fileCount, totalBytes };
}

function inspectWorkFolder(dirPath) {
  const raw = String(dirPath || "").trim();
  if (!raw) return { ok: false, error: "请提供要检查的文件夹路径" };
  let absDir = path.resolve(raw);
  let st = null;
  try { st = fs.statSync(absDir); } catch (_) {}
  if (!st || !st.isDirectory()) return { ok: false, error: "文件夹不存在或不是目录：" + absDir };

  let isDirectorFormat = false;
  let formatKind = "generic";
  let workName = path.basename(absDir);
  let chapterCount = 0;
  let projectJsonPath = "";
  let workIndexPath = "";

  const rootProj = path.join(absDir, "project.json");
  const mirrorProj = path.join(absDir, ".mtnode-director", "project.json");
  const mirrorIdx = path.join(absDir, ".mtnode-director", "work.index.json");
  const rootIdx = path.join(absDir, "work.index.json");
  const rootWorkMd = path.join(absDir, "WORK.md");

  if (fs.existsSync(rootProj)) {
    const j = readJsonSafe(rootProj, null);
    if (j && typeof j === "object" && (Array.isArray(j.chapters) || Array.isArray(j.episodes) || (j.global && typeof j.global === "object"))) {
      isDirectorFormat = true;
      formatKind = "project_json";
      projectJsonPath = rootProj;
      workName = String(j.name || workName);
      chapterCount = Array.isArray(j.chapters) ? j.chapters.length : Array.isArray(j.episodes) ? j.episodes.length : 0;
    }
  }
  if (!isDirectorFormat && fs.existsSync(mirrorIdx)) {
    const j = readJsonSafe(mirrorIdx, null);
    if (j && typeof j === "object") {
      isDirectorFormat = true;
      formatKind = "mirror_dir";
      workIndexPath = mirrorIdx;
      if (fs.existsSync(mirrorProj)) projectJsonPath = mirrorProj;
      workName = String(j.name || workName);
      chapterCount = Array.isArray(j.chapters) ? j.chapters.length : 0;
    }
  }
  if (!isDirectorFormat && fs.existsSync(rootIdx) && fs.existsSync(rootWorkMd)) {
    const j = readJsonSafe(rootIdx, null);
    if (j && typeof j === "object") {
      isDirectorFormat = true;
      formatKind = "director_index";
      workIndexPath = rootIdx;
      workName = String(j.name || workName);
      chapterCount = Array.isArray(j.chapters) ? j.chapters.length : 0;
    }
  }

  const stats = countFolderStats(absDir);
  return {
    ok: true,
    dir: absDir,
    isDirectorFormat,
    formatKind,
    workName,
    chapterCount,
    projectJsonPath,
    workIndexPath,
    fileCount: stats.fileCount,
    totalBytes: stats.totalBytes,
  };
}

function copyDirNoContaminate(src, dst, counter) {
  const cnt = counter || { copiedFiles: 0, copiedBytes: 0 };
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dst, ent.name);
    if (ent.isDirectory()) {
      if (IMPORT_SKIP_DIRS.has(ent.name)) continue;
      copyDirNoContaminate(s, d, cnt);
    } else if (ent.isFile()) {
      fs.copyFileSync(s, d);
      cnt.copiedFiles++;
      try { cnt.copiedBytes += fs.statSync(d).size || 0; } catch (_) {}
    }
  }
  return cnt;
}

function rewriteSinglePath(pStr, oldRoots, newRoot) {
  if (!pStr || typeof pStr !== "string") return pStr;
  const trimmed = pStr.trim();
  if (!trimmed || /^(?:https?:|data:|blob:|mtnode-thumb:)/i.test(trimmed)) return pStr;
  const resolved = path.resolve(trimmed);
  for (const r of oldRoots) {
    if (!r) continue;
    const base = path.resolve(String(r));
    if (isDirInside(base, resolved)) {
      const rel = path.relative(base, resolved);
      return rel ? path.join(newRoot, rel) : newRoot;
    }
  }
  return pStr;
}

function walkWorkMediaPaths(work, visitor) {
  if (!work || typeof work !== "object" || typeof visitor !== "function") return work;
  const visit = (obj, key, cat, ctx) => {
    if (!obj || typeof obj !== "object") return;
    const val = obj[key];
    if (typeof val === "string" && val.trim()) {
      visitor(val, cat, (nextVal) => { obj[key] = nextVal; }, ctx || null);
    }
  };
  visit(work.dashboard, "coverPath", "cover", { priority: 2, role: "cover" });

  const visitAsset = (a, isChapter, chapterIndex) => {
    if (!a || typeof a !== "object") return;
    const cat = a.kind === "audio"
      ? "audio"
      : a.kind === "video"
        ? "video"
        : (isChapter ? "chapter_assets" : "global_assets");
    const baseCtx = {
      priority: 1,
      role: "asset",
      isChapter: !!isChapter,
      chapterIndex: Number(chapterIndex) || 0,
      assetKind: a.kind || "other",
      assetName: a.handle || a.name || a.id || "asset",
    };
    visit(a, "mediaPath", cat, baseCtx);
    if (a.turnaround && typeof a.turnaround === "object") {
      visit(a.turnaround, "front", cat, Object.assign({}, baseCtx, { role: "front" }));
      visit(a.turnaround, "side", cat, Object.assign({}, baseCtx, { role: "side" }));
      visit(a.turnaround, "back", cat, Object.assign({}, baseCtx, { role: "back" }));
    }
    if (Array.isArray(a.refImages)) {
      for (let i = 0; i < a.refImages.length; i++) {
        const val = a.refImages[i];
        if (typeof val === "string" && val.trim()) {
          const idx = i;
          visitor(val, cat, (nextVal) => { a.refImages[idx] = nextVal; }, Object.assign({}, baseCtx, { role: `ref${idx + 1}` }));
        }
      }
    }
    if (Array.isArray(a.refGallery)) {
      for (let gi = 0; gi < a.refGallery.length; gi++) {
        const g = a.refGallery[gi];
        if (g && typeof g === "object") {
          visit(g, "path", cat, Object.assign({}, baseCtx, {
            role: g.label || g.role || `ref${gi + 1}`,
          }));
        }
      }
    }
    if (Array.isArray(a.imageCandidates)) {
      for (let ci = 0; ci < a.imageCandidates.length; ci++) {
        const cand = a.imageCandidates[ci];
        if (cand && typeof cand === "object") {
          visit(cand, "path", "images", Object.assign({}, baseCtx, {
            role: `cand${ci + 1}`,
          }));
        }
      }
    }
    if (a.audioProfile && typeof a.audioProfile === "object") {
      visit(a.audioProfile, "refAudioPath", "audio", Object.assign({}, baseCtx, { role: "ref_audio" }));
      visit(a.audioProfile, "sourceAudioPath", "audio", Object.assign({}, baseCtx, { role: "src_audio" }));
      if (Array.isArray(a.audioProfile.voiceDesignCandidates)) {
        for (let ci = 0; ci < a.audioProfile.voiceDesignCandidates.length; ci++) {
          const cand = a.audioProfile.voiceDesignCandidates[ci];
          if (cand && typeof cand === "object") {
            visit(cand, "path", "audio", Object.assign({}, baseCtx, { role: `voice_cand_${ci + 1}` }));
          }
        }
      }
      if (Array.isArray(a.audioProfile.voiceEmotions)) {
        for (let ei = 0; ei < a.audioProfile.voiceEmotions.length; ei++) {
          const emo = a.audioProfile.voiceEmotions[ei];
          if (emo && typeof emo === "object") {
            visit(emo, "audioPath", "audio", Object.assign({}, baseCtx, { role: `voice_emo_${emo.emotion || (ei + 1)}` }));
          }
        }
      }
    }
    if (a.voiceBinding && typeof a.voiceBinding === "object") {
      visit(a.voiceBinding, "refAudio", "audio", Object.assign({}, baseCtx, { role: "voice_ref" }));
    }
    if (a.videoPostMeta && typeof a.videoPostMeta === "object") {
      visit(a.videoPostMeta, "originalPath", "takes", Object.assign({}, baseCtx, { priority: 2, role: "raw" }));
      if (Array.isArray(a.videoPostMeta.history)) {
        for (const h of a.videoPostMeta.history) {
          if (!h || typeof h !== "object") continue;
          visit(h, "fromPath", "takes", Object.assign({}, baseCtx, { priority: 2, role: "hist_from" }));
          visit(h, "toPath", "takes", Object.assign({}, baseCtx, { priority: 2, role: h.opKind === "interp" ? "interp" : "up" }));
          visit(h, "outPath", "takes", Object.assign({}, baseCtx, { priority: 2, role: h.opKind === "interp" ? "interp" : "up" }));
        }
      }
    }
  };

  if (work.global && Array.isArray(work.global.assets)) {
    for (const a of work.global.assets) visitAsset(a, false, 0);
  }
  if (Array.isArray(work.assets)) {
    for (const a of work.assets) visitAsset(a, false, 0);
  }
  for (let chi = 0; chi < (work.chapters || []).length; chi++) {
    const ch = work.chapters[chi];
    if (!ch || typeof ch !== "object") continue;
    const chIdx = Number(ch.index) || (chi + 1);
    if (Array.isArray(ch.assets)) {
      for (const a of ch.assets) visitAsset(a, true, chIdx);
    }
    const shotById = new Map();
    for (const sh of ch.shots || []) {
      if (!sh || typeof sh !== "object") continue;
      if (sh.id) shotById.set(sh.id, sh);
      const segCode = String(sh.code || sh.id || "SEG");
      const shCtx = { chapterIndex: chIdx, segCode };
      if (sh.continuity && typeof sh.continuity === "object") {
        visit(sh.continuity, "startFramePath", "frames", Object.assign({ priority: 1, role: "startframe" }, shCtx));
        visit(sh.continuity, "endFramePath", "frames", Object.assign({ priority: 1, role: "endframe" }, shCtx));
      }
      if (sh.dialogue && typeof sh.dialogue === "object") {
        visit(sh.dialogue, "audioPath", "audio", Object.assign({ priority: 1, role: "dialogue" }, shCtx));
      }
      const takes = Array.isArray(sh.takes) ? sh.takes : [];
      const takeById = new Map(takes.filter((t) => t && t.id).map((t) => [t.id, t]));
      const rawNumByTakeId = new Map();
      const rawNumByPath = new Map();
      let rawSeq = 0;
      const isDerived = (tk) => {
        const st = String((tk && tk.stage) || "").toLowerCase();
        if (st.includes("upscaled") || st.includes("interp")) return true;
        const pp = tk && tk.postProcess;
        return !!(pp && (Number(pp.upscaleCount) > 0 || Number(pp.upscaleFactor) > 1 || Number(pp.scale) > 1 || Number(pp.interpCount) > 0));
      };
      for (const tk of takes) {
        if (!tk || typeof tk !== "object") continue;
        if (!isDerived(tk)) {
          rawSeq += 1;
          if (tk.id) rawNumByTakeId.set(tk.id, rawSeq);
          const np = String(tk.path || "").replace(/\\/g, "/").toLowerCase().trim();
          if (np && !rawNumByPath.has(np)) rawNumByPath.set(np, rawSeq);
        }
      }
      const resolveTakeNum = (tk, fallbackIdx) => {
        if (rawNumByTakeId.has(tk.id)) return rawNumByTakeId.get(tk.id);
        let cur = tk;
        const seen = new Set();
        while (cur && cur.parentTakeId && !seen.has(cur.id)) {
          seen.add(cur.id);
          if (rawNumByTakeId.has(cur.parentTakeId)) return rawNumByTakeId.get(cur.parentTakeId);
          cur = takeById.get(cur.parentTakeId);
        }
        const origP = tk && tk.postProcess && tk.postProcess.originalPath
          ? String(tk.postProcess.originalPath).replace(/\\/g, "/").toLowerCase().trim()
          : "";
        if (origP && rawNumByPath.has(origP)) return rawNumByPath.get(origP);
        return fallbackIdx + 1;
      };
      const buildTakeRole = (tk) => {
        const st = String((tk && tk.stage) || "").toLowerCase();
        const pp = (tk && tk.postProcess) || {};
        const normPm = core.normalizeVideoPostMeta(pp);
        const hasUp = st.includes("upscaled") || normPm.upscaleCount > 0 || normPm.upscaleFactor > 1;
        const hasIp = st.includes("interp") || normPm.interpCount > 0 || normPm.interpMultiplier > 1;
        if (hasUp && hasIp) return `up${normPm.upscaleFactor}x_${normPm.fps > 0 ? normPm.fps + "fps" : normPm.interpMultiplier + "x"}`;
        if (hasUp) return `up${normPm.upscaleFactor}x`;
        if (hasIp) return `interp${normPm.fps > 0 ? normPm.fps + "fps" : normPm.interpMultiplier + "x"}`;
        if (st === "alt") return "alt";
        if (st === "final") return "final";
        return tk.kind === "image" ? "frame" : "raw";
      };
      for (let ti = 0; ti < takes.length; ti++) {
        const tk = takes[ti];
        if (!tk || typeof tk !== "object") continue;
        const tNum = resolveTakeNum(tk, ti);
        const tRole = buildTakeRole(tk);
        visit(tk, "path", tk.kind === "image" ? "frames" : "takes", Object.assign({
          priority: 1,
          takeNum: tNum,
          role: tRole,
          isTake: true,
        }, shCtx));
        visit(tk, "lastFramePath", "frames", Object.assign({
          priority: 1,
          takeNum: tNum,
          role: "lastframe",
          isTake: true,
        }, shCtx));
        visit(tk, "contactSheetPath", "frames", Object.assign({
          priority: 1,
          takeNum: tNum,
          role: "contactsheet",
          isTake: true,
        }, shCtx));
        if (tk.postProcess && typeof tk.postProcess === "object") {
          visit(tk.postProcess, "originalPath", "takes", Object.assign({
            priority: 2,
            takeNum: tNum,
            role: "raw",
          }, shCtx));
          if (Array.isArray(tk.postProcess.history)) {
            for (const h of tk.postProcess.history) {
              if (!h || typeof h !== "object") continue;
              visit(h, "fromPath", "takes", Object.assign({ priority: 2, takeNum: tNum, role: "raw" }, shCtx));
              visit(h, "toPath", "takes", Object.assign({ priority: 2, takeNum: tNum, role: tRole }, shCtx));
              visit(h, "outPath", "takes", Object.assign({ priority: 2, takeNum: tNum, role: tRole }, shCtx));
            }
          }
        }
      }
      if (sh.previzStage && typeof sh.previzStage === "object") {
        visit(sh.previzStage, "glbPath", "previz", Object.assign({ priority: 1, isPreviz: true, role: "stage" }, shCtx));
        visit(sh.previzStage, "scultaPngPath", "previz", Object.assign({ priority: 1, isPreviz: true, role: "stage_sculta" }, shCtx));
      }
      if (sh.previz && typeof sh.previz === "object") {
        visit(sh.previz, "glbPath", "previz", Object.assign({ priority: 1, isPreviz: true, role: "stage" }, shCtx));
        visit(sh.previz, "lastImagePath", "previz", Object.assign({ priority: 1, isPreviz: true, role: "clay" }, shCtx));
        visit(sh.previz, "lastVideoPath", "previz", Object.assign({ priority: 1, isPreviz: true, role: "previz" }, shCtx));
      }
      for (let si = 0; si < (sh.subShots || []).length; si++) {
        const ss = sh.subShots[si];
        if (!ss || typeof ss !== "object") continue;
        const subTag = `sub${si + 1}`;
        if (ss.previz && typeof ss.previz === "object") {
          visit(ss.previz, "glbPath", "previz", Object.assign({ priority: 1, isPreviz: true, role: `${subTag}_stage` }, shCtx));
          visit(ss.previz, "lastImagePath", "previz", Object.assign({ priority: 1, isPreviz: true, role: `${subTag}_clay` }, shCtx));
          visit(ss.previz, "lastVideoPath", "previz", Object.assign({ priority: 1, isPreviz: true, role: `${subTag}_previz` }, shCtx));
        }
        if (ss.sketch && typeof ss.sketch === "object") {
          visit(ss.sketch, "imagePath", "previz", Object.assign({ priority: 1, isPreviz: true, role: `${subTag}_sketch` }, shCtx));
          if (Array.isArray(ss.sketch.history)) {
            for (let hi = 0; hi < ss.sketch.history.length; hi++) {
              const h = ss.sketch.history[hi];
              if (h && typeof h === "object") {
                visit(h, "path", "previz", Object.assign({ priority: 1, isPreviz: true, role: `${subTag}_sketch_v${hi + 1}` }, shCtx));
              }
            }
          }
        }
      }
    }
    if (ch.timeline && Array.isArray(ch.timeline.clips)) {
      for (const cl of ch.timeline.clips) {
        if (!cl || typeof cl !== "object") continue;
        const cCat = cl.kind === "audio" ? "audio" : cl.kind === "video" ? "takes" : "timeline";
        const linkedSh = cl.fromShotId ? shotById.get(cl.fromShotId) : null;
        const cCtx = linkedSh
          ? { priority: 2, chapterIndex: chIdx, segCode: String(linkedSh.code || linkedSh.id), role: cl.kind === "video" ? "clip" : "audio" }
          : { priority: 2, chapterIndex: chIdx, role: cl.kind || "clip" };
        visit(cl, "path", cCat, cCtx);
        visit(cl, "originalPath", cCat, Object.assign({}, cCtx, { role: "raw" }));
        if (Array.isArray(cl.postProcessHistory)) {
          for (const h of cl.postProcessHistory) {
            if (!h || typeof h !== "object") continue;
            visit(h, "fromPath", cCat, Object.assign({}, cCtx, { role: "raw" }));
            visit(h, "toPath", cCat, Object.assign({}, cCtx, { role: h.opKind === "interp" ? "interp" : "up" }));
            visit(h, "outPath", cCat, Object.assign({}, cCtx, { role: h.opKind === "interp" ? "interp" : "up" }));
          }
        }
      }
    }
  }
  if (work.cacheIndex && typeof work.cacheIndex === "object") {
    for (const k of Object.keys(work.cacheIndex)) {
      const entry = work.cacheIndex[k];
      if (entry && typeof entry === "object") visit(entry, "path", "takes", { priority: 3, role: "cache" });
    }
  }
  return work;
}

function normLocalPathKey(p) {
  const abs = path.resolve(String(p || ""));
  return process.platform === "win32" ? abs.toLowerCase() : abs;
}

function safeMediaCategory(cat) {
  return String(cat || "misc")
    .replace(/[^a-z0-9_-]/gi, "_")
    .slice(0, 40) || "misc";
}

function fingerprintFileFast(filePath, st) {
  const hash = crypto.createHash("sha256");
  const size = (st && Number(st.size)) || 0;
  if (size <= 8 * 1024 * 1024) {
    hash.update(fs.readFileSync(filePath));
    return hash.digest("hex").slice(0, 12);
  }
  const CHUNK = 128 * 1024;
  hash.update(String(size) + ":");
  const fd = fs.openSync(filePath, "r");
  try {
    const buf = Buffer.allocUnsafe(CHUNK);
    const readChunk = (pos) => {
      const n = fs.readSync(fd, buf, 0, Math.min(CHUNK, Math.max(0, size - pos)), pos);
      if (n > 0) hash.update(n === buf.length ? buf : buf.subarray(0, n));
    };
    readChunk(0);
    readChunk(Math.max(0, Math.floor((size - CHUNK) / 2)));
    readChunk(Math.max(0, size - CHUNK));
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex").slice(0, 12);
}

function applyPathMapToWork(work, pathMap) {
  if (!work || !pathMap || typeof pathMap !== "object") return work;
  walkWorkMediaPaths(work, (rawPath, _cat, setter) => {
    const trimmed = String(rawPath || "").trim();
    if (!trimmed || /^(?:https?:|data:|blob:|mtnode-thumb:|aligned:|file:)/i.test(trimmed)) return;
    const key = normLocalPathKey(trimmed);
    if (Object.prototype.hasOwnProperty.call(pathMap, key)) {
      setter(pathMap[key]);
    }
  });
  return work;
}

const mediaNaming = require("./director-media");

function buildReadableTargetForCtx(pDir, rawPath, category, ctx) {
  const c = ctx && typeof ctx === "object" ? ctx : {};
  const ext = (path.extname(rawPath) || ".bin").toLowerCase();
  const rawBase = path.basename(rawPath, path.extname(rawPath));
  const cleanedSrc = mediaNaming.stripUidNoise(rawBase);

  const destDir = mediaNaming.resolveReadableDestDir(pDir, {
    category: safeMediaCategory(category),
    chapterIndex: c.chapterIndex,
    segCode: c.segCode,
    assetKind: c.assetKind,
    assetName: c.assetName,
    isChapter: c.isChapter,
    isPreviz: c.isPreviz,
  });

  let stem = "";
  if (c.segCode) {
    const seg = mediaNaming.sanitizeSegment(c.segCode, "SEG", 24);
    if (c.isTake || Number(c.takeNum) > 0) {
      const role = mediaNaming.sanitizeSegment(c.role || "raw", "raw", 24);
      stem = `${seg}_t${Math.max(1, Number(c.takeNum) || 1)}_${role}`;
    } else if (c.isPreviz) {
      stem = cleanedSrc && cleanedSrc.length >= 6 && !/^(?:seg\d+_)?(?:clay|stage|previz)/i.test(cleanedSrc)
        ? cleanedSrc
        : `${seg}_${mediaNaming.sanitizeSegment(c.role || "previz", "previz", 28)}`;
    } else {
      stem = `${seg}_${mediaNaming.sanitizeSegment(c.role || "media", "media", 28)}`;
    }
  } else if (c.role === "cover") {
    stem = "cover";
  } else if (c.assetName) {
    const astSlug = mediaNaming.sanitizeSegment(c.assetName, "asset", 36);
    const roleRaw = String(c.role || "").trim();
    const cleanRole = roleRaw && roleRaw !== "asset" && !/^(?:ref\d+)$/i.test(roleRaw)
      ? mediaNaming.sanitizeSegment(roleRaw, "", 24)
      : "";
    const noisyPromptSrc = !cleanedSrc || /^ms\d+_/i.test(cleanedSrc) || cleanedSrc.length > 32;
    if (cleanRole) {
      stem = cleanRole.toLowerCase().includes(astSlug.toLowerCase()) ? cleanRole : `${astSlug}_${cleanRole}`;
    } else if (!noisyPromptSrc && cleanedSrc.length >= 3) {
      const aLow = astSlug.toLowerCase();
      const sLow = cleanedSrc.toLowerCase();
      stem = sLow.includes(aLow) ? cleanedSrc : aLow.includes(sLow) ? astSlug : `${astSlug}_${cleanedSrc}`;
    } else {
      stem = astSlug;
    }
  } else {
    stem = cleanedSrc || mediaNaming.sanitizeSegment(c.role || category || "media", "media", 40);
  }
  return { destDir, stem: mediaNaming.sanitizeSegment(stem, "media", 56), ext };
}

function localizeWorkMedia(work, pDir, opts) {
  const logFn = (opts && typeof opts.log === "function") ? opts.log : () => {};
  const extraOwnedRoots = Array.isArray(opts && opts.ownedRoots)
    ? opts.ownedRoots.map((r) => String(r || "").trim()).filter(Boolean).map((r) => path.resolve(r))
    : [];
  const pathMap = {};
  let localizedCount = 0;
  if (!work || typeof work !== "object" || !pDir) {
    return { localizedCount, pathMap };
  }
  // 只有本项目媒体目录内的文件才视为已归属；workspaceDir 下的外部素材也需要
  // 复制进项目 media/ 并回写路径，避免后续读取/迁移时被路径白名单遗漏。
  // 调用方显式声明已归属的根目录（如 importWorkFolder 的目标目录）除外。
  const ownedRootSet = new Set([path.resolve(String(pDir))].concat(extraOwnedRoots));
  const ownedRoots = Array.from(ownedRootSet);
  const srcToDest = new Map();
  const reserved = new Set();
  // 先索引当前 work 已归属在 pDir/media/ 内的文件（按大小 + 快速指纹），同内容跨次保存自动去重复用
  const ownedByFingerprint = new Map();
  walkWorkMediaPaths(work, (rawPath) => {
    const trimmed = String(rawPath || "").trim();
    if (!trimmed || /^(?:https?:|data:|blob:|mtnode-thumb:|aligned:|file:)/i.test(trimmed)) return;
    let abs = "";
    try { abs = path.resolve(trimmed); } catch (_) { return; }
    if (!ownedRoots.some((r) => isDirInside(r, abs))) return;
    try {
      const st = fs.statSync(abs);
      if (!st || !st.isFile()) return;
      const fpKey = `${st.size}:${fingerprintFileFast(abs, st)}`;
      if (!ownedByFingerprint.has(fpKey)) ownedByFingerprint.set(fpKey, abs);
    } catch (_) {}
  });
  walkWorkMediaPaths(work, (rawPath, category, setter, ctx) => {
    const trimmed = String(rawPath || "").trim();
    if (!trimmed || /^(?:https?:|data:|blob:|mtnode-thumb:|aligned:|file:)/i.test(trimmed)) return;
    let abs = "";
    try { abs = path.resolve(trimmed); } catch (_) { return; }
    if (ownedRoots.some((r) => isDirInside(r, abs))) return;
    const key = normLocalPathKey(abs);
    if (srcToDest.has(key)) {
      const cached = srcToDest.get(key);
      if (cached && cached !== rawPath) {
        setter(cached);
      }
      return;
    }
    let st = null;
    try { st = fs.statSync(abs); } catch (_) { return; }
    if (!st || !st.isFile()) return;
    try {
      const fpKey = `${st.size}:${fingerprintFileFast(abs, st)}`;
      if (ownedByFingerprint.has(fpKey)) {
        const reusedPath = ownedByFingerprint.get(fpKey);
        srcToDest.set(key, reusedPath);
        pathMap[key] = reusedPath;
        localizedCount++;
        setter(reusedPath);
        return;
      }
      const tgt = buildReadableTargetForCtx(pDir, abs, category, ctx);
      fs.mkdirSync(tgt.destDir, { recursive: true });
      const picked = mediaNaming.uniqueReadableFilePath(tgt.destDir, tgt.stem, tgt.ext, abs, reserved);
      if (!picked.reused) {
        fs.copyFileSync(abs, picked.path);
      }
      ownedByFingerprint.set(fpKey, picked.path);
      srcToDest.set(key, picked.path);
      pathMap[key] = picked.path;
      localizedCount++;
      setter(picked.path);
    } catch (e) {
      logFn("[director] localizeWorkMedia err: " + abs + " -> " + ((e && e.message) || e));
    }
  });
  return { localizedCount, pathMap };
}

function voiceRefFileExists(p) {
  try {
    return !!p && fs.statSync(p).isFile();
  } catch (_) {
    return false;
  }
}

function syncVoiceRefAssetsInStore(work) {
  if (!core || typeof core.syncCharacterVoiceAssets !== "function") {
    return { ok: true, created: [], existing: [], skipped: [], activatedChapterIds: [] };
  }
  try {
    return core.syncCharacterVoiceAssets(work, {
      fileExists: voiceRefFileExists,
      activateInChapters: true,
    });
  } catch (e) {
    return { ok: false, created: [], existing: [], skipped: [], activatedChapterIds: [], error: String((e && e.message) || e) };
  }
}

function moveFileSafeSync(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  const srcNorm = normLocalPathKey(src);
  const dstNorm = normLocalPathKey(dst);
  if (src === dst) return;
  if (srcNorm === dstNorm) {
    const tmp = src + ".__ren_" + process.pid + "_" + Date.now();
    fs.renameSync(src, tmp);
    fs.renameSync(tmp, dst);
    return;
  }
  try {
    fs.renameSync(src, dst);
  } catch (_) {
    fs.copyFileSync(src, dst);
    fs.rmSync(src, { force: true });
  }
}

function removeEmptyDirsBottomUp(rootDir, legacyNames) {
  for (const name of legacyNames || []) {
    const dir = path.join(rootDir, name);
    if (!fs.existsSync(dir)) continue;
    const walkClean = (d) => {
      let ents = [];
      try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; }
      for (const e of ents) {
        if (e.isDirectory()) walkClean(path.join(d, e.name));
      }
      try {
        if (fs.readdirSync(d).length === 0) fs.rmdirSync(d);
      } catch (_) {}
    };
    walkClean(dir);
  }
}

function reorganizeWorkMedia(work, pDir, opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const dryRun = !!o.dryRun;
  if (!work || typeof work !== "object" || !pDir) {
    return { ok: false, error: "缺少作品数据或项目目录" };
  }
  const mediaRoot = path.resolve(String(pDir), "media");
  if (!fs.existsSync(mediaRoot)) {
    return { ok: true, movedCount: 0, skippedCount: 0, missingCount: 0, orphanCount: 0, mappings: [], pathMap: {} };
  }

  // 1. 收集所有指向 projectDir/media/ 内的引用，保留最高语义优先级的 ctx
  const entries = new Map();
  const missingKeys = new Set();
  walkWorkMediaPaths(work, (rawPath, category, _setter, ctx) => {
    const trimmed = String(rawPath || "").trim();
    if (!trimmed || /^(?:https?:|data:|blob:|mtnode-thumb:|aligned:|file:)/i.test(trimmed)) return;
    let abs = "";
    try { abs = path.resolve(trimmed); } catch (_) { return; }
    if (!isDirInside(mediaRoot, abs)) return;
    const key = normLocalPathKey(abs);
    if (!fs.existsSync(abs)) {
      missingKeys.add(key);
      return;
    }
    const prio = (ctx && Number(ctx.priority)) || 9;
    const prev = entries.get(key);
    if (!prev || prio < prev.priority) {
      entries.set(key, { abs, category, ctx: ctx || {}, priority: prio });
    }
  });

  // 2. 规划目标路径（按优先级排序，避免碰撞乱序）
  const ordered = Array.from(entries.values()).sort((a, b) => a.priority - b.priority);
  const reserved = new Set();
  const mappings = [];
  const pathMap = {};
  let skippedCount = 0;

  for (const item of ordered) {
    const key = normLocalPathKey(item.abs);
    const tgt = buildReadableTargetForCtx(pDir, item.abs, item.category, item.ctx);
    const desired = path.join(tgt.destDir, `${tgt.stem}${tgt.ext}`);
    const desiredKey = normLocalPathKey(desired);
    if (desiredKey === key) {
      reserved.add(key);
      skippedCount++;
      continue;
    }
    let finalDest = desired;
    let reused = false;
    if (reserved.has(desiredKey) || (fs.existsSync(desired) && normLocalPathKey(desired) !== key)) {
      const picked = mediaNaming.uniqueReadableFilePath(tgt.destDir, tgt.stem, tgt.ext, item.abs, reserved);
      finalDest = picked.path;
      reused = picked.reused;
    } else {
      reserved.add(desiredKey);
    }
    pathMap[key] = finalDest;
    mappings.push({ from: item.abs, to: finalDest, reused, segCode: item.ctx.segCode || "" });
  }

  // 3. 统计 media/ 下未被引用的孤儿文件（绝不自动删除）
  let orphanCount = 0;
  const orphanFiles = [];
  const scanOrphans = (d) => {
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; }
    for (const e of ents) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) scanOrphans(full);
      else if (e.isFile()) {
        const k = normLocalPathKey(full);
        if (!entries.has(k)) {
          orphanCount++;
          orphanFiles.push(full);
        }
      }
    }
  };
  scanOrphans(mediaRoot);

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      movedCount: mappings.length,
      skippedCount,
      missingCount: missingKeys.size,
      orphanCount,
      orphanFiles,
      mappings,
      pathMap,
    };
  }

  // 4. 备份 project.json（若存在）
  let backupPath = "";
  const projJsonPath = path.join(pDir, "project.json");
  if (!o.noBackup && fs.existsSync(projJsonPath)) {
    backupPath = path.join(pDir, `project.pre-reorg.${Date.now()}.json`);
    fs.copyFileSync(projJsonPath, backupPath);
  }

  // 5. 执行文件迁移
  let movedCount = 0;
  for (const m of mappings) {
    if (!fs.existsSync(m.from)) continue;
    if (m.reused && fs.existsSync(m.to)) {
      try { fs.rmSync(m.from, { force: true }); } catch (_) {}
      movedCount++;
      continue;
    }
    moveFileSafeSync(m.from, m.to);
    movedCount++;
  }

  // 6. 全量改写 work 内引用
  applyPathMapToWork(work, pathMap);

  // 7. 仅清理已经空了的旧扁平目录
  removeEmptyDirsBottomUp(mediaRoot, ["takes", "frames", "previz", "global_assets", "chapter_assets", "audio", "video"]);

  return {
    ok: true,
    movedCount,
    skippedCount,
    missingCount: missingKeys.size,
    orphanCount,
    orphanFiles,
    backupPath,
    mappings,
    pathMap,
  };
}

function rewriteWorkPaths(work, oldRoots, newRoot) {
  if (!work || typeof work !== "object") return work;
  walkWorkMediaPaths(work, (rawPath, _cat, setter) => {
    const next = rewriteSinglePath(rawPath, oldRoots, newRoot);
    if (next !== rawPath) setter(next);
  });
  return work;
}

function reconstructWorkFromIndex(targetDir, idxObj, coreRef, nameOverride) {
  const workName = String(nameOverride || idxObj.name || path.basename(targetDir) || "导入作品");
  const w = coreRef.createStarterWork("blank", workName, {
    logline: idxObj.logline || "",
    aspectRatio: idxObj.look && idxObj.look.aspectRatio,
    fps: idxObj.look && idxObj.look.fps,
    resolution: idxObj.look && idxObj.look.resolution,
    workspaceDir: targetDir,
  });
  w.global.docs = [];
  w.global.assets = [];
  w.chapters = [];
  const docBase = fs.existsSync(path.join(targetDir, ".mtnode-director", "work.index.json"))
    ? path.join(targetDir, ".mtnode-director")
    : targetDir;
  for (const gd of idxObj.globalDocs || []) {
    const mdPath = gd.relPath ? path.join(docBase, gd.relPath) : "";
    let content = "";
    if (mdPath && fs.existsSync(mdPath)) {
      try { content = fs.readFileSync(mdPath, "utf8"); } catch (_) {}
    }
    w.global.docs.push(coreRef.createDefaultDoc({
      id: gd.id,
      category: gd.category || "custom",
      categoryLabel: gd.categoryLabel || "",
      title: gd.title || "未命名文档",
      content,
      grid: gd.grid || null,
      showOnDashboard: gd.showOnDashboard !== false,
      injectToPrompt: !!gd.injectToPrompt,
    }));
  }
  const assetsJson = readJsonSafe(path.join(docBase, "global", "assets.json"), []);
  if (Array.isArray(assetsJson)) {
    for (const a of assetsJson) w.global.assets.push(coreRef.createDefaultAsset(a));
  }
  for (const ch of idxObj.chapters || []) {
    const chObj = coreRef.createDefaultChapter(ch.index || w.chapters.length + 1, ch.title || "章节", {
      id: ch.id,
      look: w.look,
    });
    const shotsJson = ch.dirRelPath ? readJsonSafe(path.join(docBase, ch.dirRelPath, "shots.json"), []) : [];
    if (Array.isArray(shotsJson)) {
      chObj.shots = shotsJson.map((s, si) => coreRef.createEmptyShot(Object.assign({ order: si + 1 }, s), w.look));
    }
    w.chapters.push(chObj);
  }
  if (!w.chapters.length) w.chapters.push(coreRef.createDefaultChapter(1, "第 1 章", { look: w.look }));
  return w;
}

function createDirectorStore(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const getDataDir = typeof o.getDataDir === "function" ? o.getDataDir : () => "";
  const isAllowed = typeof o.isAllowed === "function" ? o.isAllowed : () => false;
  const trashItem = typeof o.trashItem === "function" ? o.trashItem : null;
  const log = typeof o.log === "function" ? o.log : () => {};

  function forbidden() {
    return {
      ok: false,
      error: "仅测试管理员账号 ms2308 可使用导演台",
      code: "E_ADMIN_ONLY",
    };
  }

  function guard() {
    if (!isAllowed()) return forbidden();
    return null;
  }

  function rootDir() {
    const d = String(getDataDir() || "").trim();
    if (!d) throw new Error("DATA_DIR 未就绪");
    return path.join(d, "director");
  }

  function indexPath() {
    return path.join(rootDir(), INDEX_FILE);
  }

  function prefsPath() {
    return path.join(rootDir(), "prefs.json");
  }

  function getPrefs() {
    const denied = guard();
    if (denied) return denied;
    try {
      const raw = readJsonSafe(prefsPath(), null);
      return { ok: true, prefs: core.normalizeDirectorPrefs(raw) };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  function savePrefs(patch) {
    const denied = guard();
    if (denied) return denied;
    try {
      const p = patch && typeof patch === "object" ? patch : {};
      if (p.reset) {
        const next = core.normalizeDirectorPrefs({ reset: true });
        atomicWriteJson(prefsPath(), Object.assign({}, next, { updatedAt: nowIso() }));
        return { ok: true, prefs: next };
      }
      const curRaw = readJsonSafe(prefsPath(), null);
      const cur = core.normalizeDirectorPrefs(curRaw);
      const keys = ["cameraAngles", "focalLengths", "lightingPresets"];
      const next = {
        cameraAngles: Array.isArray(p.cameraAngles) ? p.cameraAngles.slice() : cur.cameraAngles.slice(),
        focalLengths: Array.isArray(p.focalLengths) ? p.focalLengths.slice() : cur.focalLengths.slice(),
        lightingPresets: Array.isArray(p.lightingPresets) ? p.lightingPresets.slice() : cur.lightingPresets.slice(),
      };
      if (p.add && typeof p.add === "object") {
        for (const k of keys) {
          const vals = Array.isArray(p.add[k]) ? p.add[k] : (p.add[k] !== undefined ? [p.add[k]] : []);
          for (const v of vals) {
            const s = String(v == null ? "" : v).trim();
            if (s && !next[k].includes(s)) next[k].push(s);
          }
        }
      }
      if (p.remove && typeof p.remove === "object") {
        for (const k of keys) {
          const rm = new Set((Array.isArray(p.remove[k]) ? p.remove[k] : [p.remove[k]]).map((x) => String(x == null ? "" : x).trim()));
          next[k] = next[k].filter((x) => !rm.has(x));
        }
      }
      const normalized = core.normalizeDirectorPrefs(next);
      atomicWriteJson(prefsPath(), Object.assign({}, normalized, { updatedAt: nowIso() }));
      return { ok: true, prefs: normalized };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  function projectDir(projectId) {
    const id = safeId(projectId);
    if (!id) throw new Error("非法作品 ID");
    return path.join(rootDir(), "projects", id);
  }

  function projectPath(projectId) {
    return path.join(projectDir(projectId), PROJECT_FILE);
  }

  function readIndex() {
    const raw = readJsonSafe(indexPath(), { schema: 3, projects: [] });
    return Array.isArray(raw && raw.projects) ? raw.projects : [];
  }

  function writeIndex(list) {
    atomicWriteJson(indexPath(), {
      schema: 3,
      updatedAt: nowIso(),
      projects: Array.isArray(list) ? list : [],
    });
  }

  function upsertIndexEntry(summary) {
    const list = readIndex().filter((x) => x && x.id !== summary.id);
    list.unshift(summary);
    list.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
    writeIndex(list);
  }

  function listProjects() {
    const denied = guard();
    if (denied) return denied;
    try {
      return { ok: true, projects: readIndex() };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  function getProject(projectId) {
    const denied = guard();
    if (denied) return denied;
    try {
      const id = safeId(projectId);
      if (!id) return { ok: false, error: "非法作品 ID", code: "E_BAD_ID" };
      const fp = projectPath(id);
      if (!fs.existsSync(fp)) return { ok: false, error: "作品不存在", code: "E_NOT_FOUND" };
      const raw = readJsonSafe(fp, null);
      if (!raw) return { ok: false, error: "作品文件读取失败", code: "E_READ_FAILED" };
      const project = core.normalizeWork(raw);
      const pDir = projectDir(id);
      const loc = localizeWorkMedia(project, pDir, { log });
      const voiceSync = syncVoiceRefAssetsInStore(project);
      const voiceCreated = voiceSync && Array.isArray(voiceSync.created) ? voiceSync.created.length : 0;
      if (loc.localizedCount > 0 || voiceCreated > 0) {
        try {
          atomicWriteJson(fp, project);
          projectWorkFiles(project, pDir);
        } catch (e) {
          log("[director] getProject localize persist err: " + ((e && e.message) || e));
        }
      }
      return { ok: true, project, projectDir: pDir, localizedCount: loc.localizedCount, voiceRefAssetsCreated: voiceCreated };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  function createProject(payload, optsIn) {
    const denied = guard();
    if (denied) return denied;
    try {
      const createOpts = optsIn && typeof optsIn === "object" ? optsIn : {};
      const project = defaultProjectShell(payload);
      if (fs.existsSync(projectPath(project.id))) {
        project.id = genId("work");
      }
      const pDir = projectDir(project.id);
      fs.mkdirSync(path.join(pDir, "media"), { recursive: true });
      fs.mkdirSync(path.join(pDir, "exports"), { recursive: true });
      syncVoiceRefAssetsInStore(project);
      localizeWorkMedia(project, pDir, { log, ownedRoots: createOpts.ownedRoots });
      atomicWriteJson(projectPath(project.id), project);
      let files = null;
      try { files = projectWorkFiles(project, pDir); } catch (e) { log("[director] projectWorkFiles err: " + ((e && e.message) || e)); }
      if (project.workspaceDir && String(project.workspaceDir).trim()) {
        try {
          fs.mkdirSync(path.resolve(String(project.workspaceDir).trim()), { recursive: true });
          syncWorkspaceMirror(project, pDir);
        } catch (e) {
          log("[director] syncWorkspaceMirror on create err: " + ((e && e.message) || e));
        }
      }
      const summary = summarizeProject(project);
      upsertIndexEntry(summary);
      return { ok: true, project, summary, projectDir: pDir, files };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  function saveProject(project) {
    const denied = guard();
    if (denied) return denied;
    try {
      if (!project || typeof project !== "object") {
        return { ok: false, error: "无效作品数据", code: "E_BAD_PAYLOAD" };
      }
      const id = safeId(project.id);
      if (!id) return { ok: false, error: "非法作品 ID", code: "E_BAD_ID" };
      const fp = projectPath(id);
      const prev = fs.existsSync(fp) ? readJsonSafe(fp, null) : null;
      const next = core.normalizeWork(clone(project));
      next.id = id;
      next.updatedAt = nowIso();
      if (!next.createdAt) next.createdAt = (prev && prev.createdAt) || next.updatedAt;
      if (!next.cacheIndex || typeof next.cacheIndex !== "object") next.cacheIndex = (prev && prev.cacheIndex) || {};
      if (!Array.isArray(next.auditLog)) next.auditLog = (prev && Array.isArray(prev.auditLog) ? prev.auditLog : []);
      next.auditLog = pruneAuditLog(next.auditLog);
      syncVoiceRefAssetsInStore(next);
      const pDir = projectDir(id);
      const loc = localizeWorkMedia(next, pDir, { log });
      const prevForRev = (loc.localizedCount > 0 && prev) ? applyPathMapToWork(clone(prev), loc.pathMap) : prev;
      const staleShotIds = propagateAssetRevs(prevForRev, next);
      atomicWriteJson(fp, next);
      let files = null;
      try { files = projectWorkFiles(next, pDir); } catch (e) { log("[director] projectWorkFiles err: " + ((e && e.message) || e)); }
      const summary = summarizeProject(next);
      upsertIndexEntry(summary);
      return { ok: true, summary, staleShotIds, updatedAt: next.updatedAt, project: next, files, localizedCount: loc.localizedCount, pathMap: loc.pathMap };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  async function deleteProject(arg, extraOpts) {
    const denied = guard();
    if (denied) return denied;
    try {
      const obj = arg && typeof arg === "object" ? arg : { id: arg };
      const extra = extraOpts && typeof extraOpts === "object" ? extraOpts : {};
      const id = safeId(obj.id || obj.workId);
      if (!id) return { ok: false, error: "非法作品 ID", code: "E_BAD_ID" };
      const deleteFiles = !!(obj.deleteFiles || extra.deleteFiles);
      const dir = projectDir(id);
      const trashedPaths = [];

      if (deleteFiles) {
        if (!trashItem) {
          return { ok: false, error: "当前环境不支持移至回收站", code: "E_NO_TRASH" };
        }
        const raw = fs.existsSync(projectPath(id)) ? readJsonSafe(projectPath(id), null) : null;
        const targets = [];
        if (fs.existsSync(dir)) targets.push(dir);
        const ws = raw && typeof raw.workspaceDir === "string" ? raw.workspaceDir.trim() : "";
        if (ws) {
          const mirrorDir = path.join(path.resolve(ws), ".mtnode-director");
          if (fs.existsSync(mirrorDir)) targets.push(mirrorDir);
        }
        for (const t of targets) {
          await trashItem(t);
          trashedPaths.push(t);
        }
      }

      writeIndex(readIndex().filter((x) => x && x.id !== id));
      return { ok: true, id, deletedFiles: deleteFiles, trashedPaths };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  function cacheLookup(projectId, key) {
    const denied = guard();
    if (denied) return denied;
    const got = getProject(projectId);
    if (!got.ok) return got;
    const k = String(key || "").trim();
    if (!k) return { ok: true, hit: false, entry: null };
    const entry = (got.project.cacheIndex && got.project.cacheIndex[k]) || null;
    if (entry && entry.path && fs.existsSync(entry.path)) return { ok: true, hit: true, entry };
    return { ok: true, hit: false, entry: null };
  }

  function cachePut(projectId, key, takeRef) {
    const denied = guard();
    if (denied) return denied;
    const got = getProject(projectId);
    if (!got.ok) return got;
    const k = String(key || "").trim();
    if (!k) return { ok: false, error: "缓存键不能为空" };
    if (!got.project.cacheIndex || typeof got.project.cacheIndex !== "object") got.project.cacheIndex = {};
    got.project.cacheIndex[k] = Object.assign({}, takeRef || {}, { cachedAt: nowIso() });
    const saved = saveProject(got.project);
    if (!saved.ok) return saved;
    return { ok: true, key: k };
  }

  function appendAudit(projectId, entry) {
    const denied = guard();
    if (denied) return denied;
    const got = getProject(projectId);
    if (!got.ok) return got;
    const row = Object.assign(
      { id: genId("aud"), at: nowIso(), actor: "ms2308", tool: "", target: "", result: "ok", cost: 0 },
      entry || {},
    );
    if (!Array.isArray(got.project.auditLog)) got.project.auditLog = [];
    got.project.auditLog.unshift(row);
    got.project.auditLog = pruneAuditLog(got.project.auditLog);
    const saved = saveProject(got.project);
    if (!saved.ok) return saved;
    log("[director] audit " + row.tool + " " + row.target + " " + row.result);
    return { ok: true, entry: row };
  }

  function importWorkFolder(optsIn) {
    const denied = guard();
    if (denied) return denied;
    try {
      const o = optsIn && typeof optsIn === "object" ? optsIn : {};
      const sourceDirRaw = String(o.sourceDir || "").trim();
      const targetDirRaw = String(o.targetDir || "").trim();
      if (!sourceDirRaw) return { ok: false, error: "请选择源项目文件夹" };
      if (!targetDirRaw) return { ok: false, error: "请指定独立的新目标项目文件夹" };
      const sourceDir = path.resolve(sourceDirRaw);
      const targetDir = path.resolve(targetDirRaw);
      if (!fs.existsSync(sourceDir) || !fs.statSync(sourceDir).isDirectory()) {
        return { ok: false, error: "源项目文件夹不存在：" + sourceDir };
      }
      if (isSubOrSamePath(sourceDir, targetDir)) {
        return { ok: false, error: "目标文件夹不能与源文件夹相同或相互嵌套，请指定新的独立文件夹，避免污染原目录" };
      }
      if (o.appRoot && isSubOrSamePath(o.appRoot, targetDir)) {
        return { ok: false, error: "严禁将项目目录建在应用安装目录内" };
      }

      const insp = inspectWorkFolder(sourceDir);
      if (!insp.ok) return insp;
      const cnt = copyDirNoContaminate(sourceDir, targetDir);

      if (insp.isDirectorFormat && o.mode !== "copy_only") {
        let loaded = null;
        const copiedRootProj = path.join(targetDir, "project.json");
        const copiedMirrorProj = path.join(targetDir, ".mtnode-director", "project.json");
        const copiedMirrorIdx = path.join(targetDir, ".mtnode-director", "work.index.json");
        const copiedRootIdx = path.join(targetDir, "work.index.json");

        if (fs.existsSync(copiedRootProj)) {
          loaded = readJsonSafe(copiedRootProj, null);
        } else if (fs.existsSync(copiedMirrorProj)) {
          loaded = readJsonSafe(copiedMirrorProj, null);
        } else if (fs.existsSync(copiedMirrorIdx)) {
          const idxObj = readJsonSafe(copiedMirrorIdx, null);
          if (idxObj) loaded = reconstructWorkFromIndex(targetDir, idxObj, core, o.name);
        } else if (fs.existsSync(copiedRootIdx)) {
          const idxObj = readJsonSafe(copiedRootIdx, null);
          if (idxObj) loaded = reconstructWorkFromIndex(targetDir, idxObj, core, o.name);
        }
        if (!loaded || typeof loaded !== "object") {
          return { ok: false, error: "未能从拷贝后的目录读取有效作品结构" };
        }
        const oldRoots = [sourceDir, loaded.workspaceDir].filter(Boolean);
        loaded.id = genId("work");
        loaded.workspaceDir = targetDir;
        if (o.name && String(o.name).trim()) loaded.name = String(o.name).trim();
        rewriteWorkPaths(loaded, oldRoots, targetDir);
        const cr = createProject(loaded, { ownedRoots: [targetDir] });
        if (!cr.ok) return cr;
        return {
          ok: true,
          importedDirectly: true,
          isDirectorFormat: true,
          formatKind: insp.formatKind,
          workId: cr.project.id,
          project: cr.project,
          projectDir: cr.projectDir,
          targetDir,
          copiedFiles: cnt.copiedFiles,
          copiedBytes: cnt.copiedBytes,
        };
      }

      const work = core.createStarterWork(
        o.template || "short_drama",
        String(o.name || "").trim() || path.basename(targetDir) || path.basename(sourceDir) || "导入作品",
        {
          logline: o.logline || "",
          aspectRatio: o.aspectRatio,
          fps: o.fps,
          workspaceDir: targetDir,
        },
      );
      const cr = createProject(work);
      if (!cr.ok) return cr;
      return {
        ok: true,
        importedDirectly: false,
        isDirectorFormat: !!insp.isDirectorFormat,
        formatKind: insp.formatKind,
        workId: cr.project.id,
        project: cr.project,
        projectDir: cr.projectDir,
        targetDir,
        copiedFiles: cnt.copiedFiles,
        copiedBytes: cnt.copiedBytes,
        suggestion: "agent_required",
      };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  async function exportWorkZip(optsIn) {
    const denied = guard();
    if (denied) return denied;
    try {
      const o = optsIn && typeof optsIn === "object" ? optsIn : {};
      const id = safeId(o.workId || o.id);
      if (!id) return { ok: false, error: "非法作品 ID", code: "E_BAD_ID" };
      const outRaw = String(o.outputPath || "").trim();
      if (!outRaw) return { ok: false, error: "请指定导出 ZIP 文件路径", code: "E_BAD_PATH" };
      const outZip = path.resolve(outRaw);
      if (o.appRoot && isSubOrSamePath(o.appRoot, outZip)) {
        return { ok: false, error: "严禁将作品包导出到应用安装目录内", code: "E_FORBIDDEN_PATH" };
      }
      const includeExports = !!o.includeExports;
      const got = getProject(id);
      if (!got || !got.ok || !got.project) return got || { ok: false, error: "作品不存在", code: "E_NOT_FOUND" };
      const project = got.project;
      const pDir = path.resolve(got.projectDir || projectDir(id));
      const sourceWorkspaceDir = project.workspaceDir ? path.resolve(String(project.workspaceDir).trim()) : "";
      try { projectWorkFiles(project, pDir); } catch (e) { log("[director] exportWorkZip projectWorkFiles err: " + ((e && e.message) || e)); }

      const portable = clone(project);
      portable.workspaceDir = "";

      const entryMap = new Map();
      const skipAbsLower = normLocalPathKey(outZip);
      collectFilesForZip(pDir, "", entryMap, { includeExports, skipAbsLower });

      const extSrcToRel = new Map();
      const usedExtRels = new Set(Array.from(entryMap.keys()));
      let bundledExternalFiles = 0;

      const allocExtRel = (absPath, category) => {
        const catSeg = safeMediaCategory(category || "misc");
        const base = path.basename(absPath) || "media.bin";
        const ext = path.extname(base);
        const stem = path.basename(base, ext) || "media";
        let idx = 1;
        while (idx < 10000) {
          const fname = idx === 1 ? `${stem}${ext}` : `${stem}_${idx}${ext}`;
          const rel = `media/external/${catSeg}/${fname}`.replace(/\\/g, "/");
          const low = rel.toLowerCase();
          if (!usedExtRels.has(low)) {
            usedExtRels.add(low);
            return rel;
          }
          idx++;
        }
        const relFallback = `media/external/${catSeg}/${genId("ext")}${ext}`;
        usedExtRels.add(relFallback.toLowerCase());
        return relFallback;
      };

      walkWorkMediaPaths(portable, (rawPath, category, setter) => {
        const trimmed = String(rawPath || "").trim();
        if (!trimmed || /^(?:https?:|data:|blob:|mtnode-thumb:|aligned:|file:)/i.test(trimmed)) return;
        let abs = "";
        try { abs = path.resolve(trimmed); } catch (_) { return; }
        if (isDirInside(pDir, abs)) {
          const relPosix = path.relative(pDir, abs).replace(/\\/g, "/");
          if (relPosix && !relPosix.startsWith("..")) {
            setter(relPosix);
            const low = relPosix.toLowerCase();
            if (!entryMap.has(low) && normLocalPathKey(abs) !== skipAbsLower) {
              try {
                if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
                  entryMap.set(low, { name: relPosix, filePath: abs });
                }
              } catch (_) {}
            }
          }
          return;
        }
        const srcKey = normLocalPathKey(abs);
        if (extSrcToRel.has(srcKey)) {
          setter(extSrcToRel.get(srcKey));
          return;
        }
        try {
          if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
            const rel = allocExtRel(abs, category);
            extSrcToRel.set(srcKey, rel);
            entryMap.set(rel.toLowerCase(), { name: rel, filePath: abs });
            bundledExternalFiles++;
            setter(rel);
          }
        } catch (_) {}
      });

      const manifestObj = {
        format: "mtnode-director-work-zip",
        schemaVersion: 1,
        exportedAt: nowIso(),
        sourceWorkId: id,
        workName: project.name || id,
        sourceProjectDir: pDir,
        sourceWorkspaceDir,
        includeExports,
      };
      const sortedEntries = Array.from(entryMap.values()).sort((a, b) => a.name.localeCompare(b.name));
      const zipEntries = [
        { name: PROJECT_FILE, buffer: Buffer.from(JSON.stringify(portable, null, 2), "utf8") },
        { name: WORK_ZIP_MANIFEST, buffer: Buffer.from(JSON.stringify(manifestObj, null, 2), "utf8") },
        ...sortedEntries,
      ];
      fs.mkdirSync(path.dirname(outZip), { recursive: true });
      const zr = await directorZip.writeZipFromEntries(outZip, zipEntries);
      return {
        ok: true,
        workId: id,
        workName: project.name || id,
        zipPath: zr.zipPath,
        fileCount: zr.fileCount,
        sizeBytes: zr.sizeBytes,
        totalRawBytes: zr.totalRawBytes,
        bundledExternalFiles,
      };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  async function importWorkZip(optsIn) {
    const denied = guard();
    if (denied) return denied;
    const o = optsIn && typeof optsIn === "object" ? optsIn : {};
    const zipRaw = String(o.zipPath || "").trim();
    if (!zipRaw) return { ok: false, error: "请选择要导入的 ZIP 作品包", code: "E_BAD_PATH" };
    const resolvedZip = path.resolve(zipRaw);
    if (!fs.existsSync(resolvedZip) || !fs.statSync(resolvedZip).isFile()) {
      return { ok: false, error: "ZIP 文件不存在：" + resolvedZip, code: "E_NOT_FOUND" };
    }

    let newId = genId("work");
    while (fs.existsSync(projectDir(newId))) {
      newId = genId("work");
    }
    const stagingDir = path.join(rootDir(), ".zip-import-staging", `${newId}_${Date.now().toString(36)}`);
    const pDir = projectDir(newId);
    let createdTargetDir = false;

    try {
      const ex = await directorZip.extractZipToDir(resolvedZip, stagingDir);
      let workRoot = "";
      if (hasWorkMarkerDir(stagingDir)) {
        workRoot = stagingDir;
      } else {
        const topDirs = fs.readdirSync(stagingDir, { withFileTypes: true })
          .filter((d) => d.isDirectory() && d.name !== "__MACOSX" && !ZIP_SKIP_DIRS.has(d.name));
        const markerHit = topDirs.find((d) => hasWorkMarkerDir(path.join(stagingDir, d.name)));
        if (markerHit) workRoot = path.join(stagingDir, markerHit.name);
        else if (topDirs.length === 1) workRoot = path.join(stagingDir, topDirs[0].name);
      }
      if (!workRoot || !hasWorkMarkerDir(workRoot)) {
        return { ok: false, error: "ZIP 包中未找到有效的导演台作品结构（缺少 project.json 或 work.index.json）" };
      }

      const manifest = readJsonSafe(path.join(workRoot, WORK_ZIP_MANIFEST), null)
        || readJsonSafe(path.join(stagingDir, WORK_ZIP_MANIFEST), null)
        || {};

      let loaded = null;
      const rootProj = path.join(workRoot, PROJECT_FILE);
      const mirrorProj = path.join(workRoot, ".mtnode-director", PROJECT_FILE);
      const mirrorIdx = path.join(workRoot, ".mtnode-director", "work.index.json");
      const rootIdx = path.join(workRoot, "work.index.json");
      if (fs.existsSync(rootProj)) loaded = readJsonSafe(rootProj, null);
      else if (fs.existsSync(mirrorProj)) loaded = readJsonSafe(mirrorProj, null);
      else if (fs.existsSync(mirrorIdx)) {
        const idxObj = readJsonSafe(mirrorIdx, null);
        if (idxObj) loaded = reconstructWorkFromIndex(workRoot, idxObj, core, o.name);
      } else if (fs.existsSync(rootIdx)) {
        const idxObj = readJsonSafe(rootIdx, null);
        if (idxObj) loaded = reconstructWorkFromIndex(workRoot, idxObj, core, o.name);
      }
      if (!loaded || typeof loaded !== "object") {
        return { ok: false, error: "未能从 ZIP 作品包读取有效作品数据" };
      }

      fs.mkdirSync(pDir, { recursive: true });
      createdTargetDir = true;
      const copyCounter = { importedFiles: 0, importedBytes: 0, _rootDir: workRoot };
      copyExtractedDir(workRoot, pDir, copyCounter);

      const oldRoots = [
        manifest && manifest.sourceProjectDir,
        manifest && manifest.sourceWorkspaceDir,
        loaded.workspaceDir,
      ].filter((r) => typeof r === "string" && r.trim());
      let remappedPaths = 0;

      walkWorkMediaPaths(loaded, (rawPath, _cat, setter) => {
        const trimmed = String(rawPath || "").trim();
        if (!trimmed || /^(?:https?:|data:|blob:|mtnode-thumb:|aligned:|file:)/i.test(trimmed)) return;
        const isAbs = path.isAbsolute(trimmed) || /^[a-zA-Z]:[\\/]/.test(trimmed);
        if (!isAbs) {
          const relNorm = trimmed.replace(/\\/g, "/").replace(/^\.\//, "");
          if (!relNorm || relNorm.split("/").some((s) => s === "..")) return;
          const cand = path.resolve(pDir, ...relNorm.split("/"));
          if (isDirInside(pDir, cand)) {
            setter(cand);
            remappedPaths++;
          }
          return;
        }
        const rewritten = rewriteSinglePath(trimmed, oldRoots, pDir);
        if (rewritten !== trimmed) {
          setter(rewritten);
          remappedPaths++;
          return;
        }
        const slashP = trimmed.replace(/\\/g, "/");
        const m = slashP.match(/\/(media|exports|davinci)\/(.+)$/i);
        if (m) {
          const cand = path.resolve(pDir, m[1], ...m[2].split("/").filter((s) => s && s !== "." && s !== ".."));
          if (isDirInside(pDir, cand) && fs.existsSync(cand)) {
            setter(cand);
            remappedPaths++;
          }
        }
      });

      const sourceWorkName = String(loaded.name || "").trim();
      const customName = String(o.name || "").trim();
      if (customName) {
        loaded.name = customName;
      } else if (sourceWorkName) {
        const existingNames = new Set(readIndex().map((x) => x && String(x.name || "").trim()).filter(Boolean));
        loaded.name = existingNames.has(sourceWorkName) ? `${sourceWorkName}（导入）` : sourceWorkName;
      } else {
        loaded.name = path.basename(resolvedZip, path.extname(resolvedZip)) || "导入作品";
      }

      loaded.id = newId;
      loaded.workspaceDir = "";
      if (!loaded.createdAt) loaded.createdAt = nowIso();
      loaded.updatedAt = nowIso();

      const cr = createProject(loaded);
      if (!cr || !cr.ok) {
        try { fs.rmSync(pDir, { recursive: true, force: true }); } catch (_) {}
        return cr || { ok: false, error: "创建导入作品失败" };
      }
      createdTargetDir = false;
      return {
        ok: true,
        workId: cr.project.id,
        project: cr.project,
        summary: cr.summary,
        projectDir: cr.projectDir,
        importedFiles: copyCounter.importedFiles,
        extractedBytes: ex.extractedBytes,
        skippedUnsafe: ex.skippedUnsafe || 0,
        remappedPaths,
        sourceWorkName,
      };
    } catch (e) {
      if (createdTargetDir) {
        try { fs.rmSync(pDir, { recursive: true, force: true }); } catch (_) {}
      }
      return { ok: false, error: String((e && e.message) || e) };
    } finally {
      try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch (_) {}
    }
  }

  return {
    listProjects,
    getProject,
    getPrefs,
    savePrefs,
    createProject,
    saveProject,
    deleteProject,
    cacheLookup,
    cachePut,
    appendAudit,
    inspectWorkFolder: (dirPath) => {
      const denied = guard();
      if (denied) return denied;
      return inspectWorkFolder(dirPath);
    },
    importWorkFolder,
    exportWorkZip,
    importWorkZip,
    projectDir: (id) => {
      const denied = guard();
      if (denied) throw new Error(denied.error);
      return projectDir(id);
    },
    projectWorkFiles: (work, pDir) => projectWorkFiles(work, pDir),
    syncWorkspaceMirror: (work, pDir) => syncWorkspaceMirror(work, pDir),
    walkWorkMediaPaths,
    applyPathMapToWork,
    localizeWorkMedia: (work, pDir, optsIn) => localizeWorkMedia(work, pDir, Object.assign({ log }, optsIn || {})),
    reorganizeWorkMedia: (work, pDir, optsIn) => reorganizeWorkMedia(work, pDir, optsIn),
    reorganizeProject: (id, optsIn) => {
      const denied = guard();
      if (denied) return denied;
      const got = getProject(id);
      if (!got || !got.ok || !got.project) return got || { ok: false, error: "作品不存在" };
      const r = reorganizeWorkMedia(got.project, got.projectDir, optsIn);
      if (!r || !r.ok || r.dryRun) return r;
      const sv = saveProject(got.project);
      return Object.assign({}, r, { saveOk: !!(sv && sv.ok), summary: sv && sv.summary });
    },
    rootDir,
  };
}

module.exports = {
  createDirectorStore,
  summarizeProject,
  propagateAssetRevs,
  assetVisualSignature,
  defaultProjectShell,
  projectWorkFiles,
  syncWorkspaceMirror,
  inspectWorkFolder,
  isSubOrSamePath,
  walkWorkMediaPaths,
  applyPathMapToWork,
  localizeWorkMedia,
  reorganizeWorkMedia,
  buildReadableTargetForCtx,
  rewriteWorkPaths,
  stableHash,
  genId,
};
