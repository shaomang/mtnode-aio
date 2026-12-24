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
  atomicWriteJson(path.join(globalDir, "assets.json"), brief.index.globalAssets);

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

    const chLines = [
      `# ${String(ch.index || idx + 1).padStart(2, "0")}. ${ch.title}`,
      "",
      ch.summary ? `> ${ch.summary}` : "",
      `- **章节 ID**: \`${ch.id}\``,
      `- **片段数**: ${shotsLite.length} 段 · 目标时长 ${Number(ch.targetDurationSec) || 60}s`,
      "",
      "## 激活的全局文档",
      actDocs.length ? actDocs.map((d) => `- ${d.title} (\`../../${d.relPath}\`)`).join("\n") : "_无_",
      "",
      "## 激活的全局素材",
      actAsts.length ? actAsts.map((a) => `- \`@${a.handle}\` (${a.kind})`).join("\n") : "_无_",
      "",
      "## 片段速查",
      shotsLite.length
        ? shotsLite.map((s) => `- **${s.code}** ${s.title || ""} (${s.durationSec}s · ${Array.isArray(s.subShots) ? s.subShots.length : 0} 镜 · ${s.status})`).join("\n")
        : "_暂无片段_",
      "",
    ];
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

function rewriteWorkPaths(work, oldRoots, newRoot) {
  if (!work || typeof work !== "object") return work;
  const rw = (s) => rewriteSinglePath(s, oldRoots, newRoot);
  if (work.dashboard && typeof work.dashboard === "object" && work.dashboard.coverPath) {
    work.dashboard.coverPath = rw(work.dashboard.coverPath);
  }
  const rewriteAsset = (a) => {
    if (!a || typeof a !== "object") return;
    if (a.mediaPath) a.mediaPath = rw(a.mediaPath);
    if (a.turnaround && typeof a.turnaround === "object") {
      if (a.turnaround.front) a.turnaround.front = rw(a.turnaround.front);
      if (a.turnaround.side) a.turnaround.side = rw(a.turnaround.side);
      if (a.turnaround.back) a.turnaround.back = rw(a.turnaround.back);
    }
    if (Array.isArray(a.refImages)) a.refImages = a.refImages.map(rw);
    if (Array.isArray(a.refGallery)) {
      a.refGallery.forEach((g) => { if (g && g.path) g.path = rw(g.path); });
    }
  };
  if (work.global && Array.isArray(work.global.assets)) work.global.assets.forEach(rewriteAsset);
  if (Array.isArray(work.assets)) work.assets.forEach(rewriteAsset);
  for (const ch of work.chapters || []) {
    if (!ch || typeof ch !== "object") continue;
    if (Array.isArray(ch.assets)) ch.assets.forEach(rewriteAsset);
    for (const sh of ch.shots || []) {
      if (!sh || typeof sh !== "object") continue;
      if (sh.continuity && typeof sh.continuity === "object") {
        if (sh.continuity.startFramePath) sh.continuity.startFramePath = rw(sh.continuity.startFramePath);
        if (sh.continuity.endFramePath) sh.continuity.endFramePath = rw(sh.continuity.endFramePath);
      }
      if (sh.dialogue && typeof sh.dialogue === "object" && sh.dialogue.audioPath) {
        sh.dialogue.audioPath = rw(sh.dialogue.audioPath);
      }
      for (const tk of sh.takes || []) {
        if (!tk || typeof tk !== "object") continue;
        if (tk.path) tk.path = rw(tk.path);
        if (tk.lastFramePath) tk.lastFramePath = rw(tk.lastFramePath);
        if (tk.contactSheetPath) tk.contactSheetPath = rw(tk.contactSheetPath);
      }
    }
    if (ch.timeline && Array.isArray(ch.timeline.clips)) {
      for (const cl of ch.timeline.clips) {
        if (cl && cl.path) cl.path = rw(cl.path);
      }
    }
  }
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
      return { ok: true, project, projectDir: projectDir(id) };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  function createProject(payload) {
    const denied = guard();
    if (denied) return denied;
    try {
      const project = defaultProjectShell(payload);
      if (fs.existsSync(projectPath(project.id))) {
        project.id = genId("work");
      }
      const pDir = projectDir(project.id);
      fs.mkdirSync(path.join(pDir, "media"), { recursive: true });
      fs.mkdirSync(path.join(pDir, "exports"), { recursive: true });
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
      const staleShotIds = propagateAssetRevs(prev, next);
      atomicWriteJson(fp, next);
      let files = null;
      try { files = projectWorkFiles(next, projectDir(id)); } catch (e) { log("[director] projectWorkFiles err: " + ((e && e.message) || e)); }
      const summary = summarizeProject(next);
      upsertIndexEntry(summary);
      return { ok: true, summary, staleShotIds, updatedAt: next.updatedAt, project: next, files };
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
        const cr = createProject(loaded);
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
    projectDir: (id) => {
      const denied = guard();
      if (denied) throw new Error(denied.error);
      return projectDir(id);
    },
    projectWorkFiles: (work, pDir) => projectWorkFiles(work, pDir),
    syncWorkspaceMirror: (work, pDir) => syncWorkspaceMirror(work, pDir),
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
  rewriteWorkPaths,
  stableHash,
  genId,
};
