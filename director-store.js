"use strict";
/**
 * director-store.js — 导演台（Director Console · 镜台）主进程持久化存储层
 * ============================================================================
 * 零外部依赖、纯 Node，可直接被 test/smoke-director.js 引入真跑。
 *
 * 落盘位置（严禁写应用安装目录）：
 *   <DATA_DIR>/director/index.json
 *   <DATA_DIR>/director/projects/<projectId>/project.json
 *   <DATA_DIR>/director/projects/<projectId>/media/<category>/...
 *
 * 硬约束：
 *   · 原子写入（写 tmp 文件 + rename）；
 *   · 资产视觉设定或参考图变更 → asset.rev 自动 +1，并把直接引用该资产的镜头标 stale=true；
 *   · 幂等缓存（cacheIndex）与审计日志（auditLog，上限 500 条）；
 *   · 严格门禁：wrapIpc / assertAllowed 非 ms2308 一律返回 { ok:false, error:"forbidden", code:"E_ADMIN_ONLY" }。
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const INDEX_FILE = "index.json";
const PROJECT_FILE = "project.json";
const MAX_AUDIT = 500;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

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
  const tmp = filePath + ".tmp." + process.pid + "." + Date.now();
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
    negativeTags: Array.isArray(asset.negativeTags) ? asset.negativeTags : [],
    turnaround: asset.turnaround || {},
    expressions: Array.isArray(asset.expressions) ? asset.expressions : [],
    refImages: Array.isArray(asset.refImages) ? asset.refImages : [],
    variants: Array.isArray(asset.variants)
      ? asset.variants.map((v) => ({
          id: v && v.id,
          name: v && v.name,
          prompt: v && v.prompt,
          image: v && v.image,
        }))
      : [],
    lora: asset.lora || null,
  });
}

function defaultProjectShell(payload) {
  const p = payload && typeof payload === "object" ? payload : {};
  const id = safeId(p.id) || genId("proj");
  const ts = nowIso();
  const ratio = String((p.look && p.look.aspectRatio) || p.aspectRatio || "16:9");
  const fps = Number((p.look && p.look.fps) || p.fps) || 24;
  return {
    schema: 1,
    id,
    name: String(p.name || "未命名影片").trim() || "未命名影片",
    template: String(p.template || "short_drama"),
    workspaceDir: String(p.workspaceDir || ""),
    look: Object.assign(
      {
        aspectRatio: ratio,
        resolution: "1080p",
        fps,
        stylePrompt: "电影级质感，自然光影，高细节",
        negativePrompt: "低清晰度，水印，文字乱码，肢体畸形，多余手指",
        palette: ["#0b1430", "#3a1f5c", "#be185d", "#22d3ee", "#f59e0b"],
      },
      p.look || {},
    ),
    budget: Object.assign(
      {
        projectLimit: 20000,
        episodeLimit: 2000,
        singleConfirmThreshold: 20,
        agentSessionLimit: 300,
        onExceed: "confirm", // confirm | pause | deny
      },
      p.budget || {},
    ),
    mcpPolicy: Object.assign(
      {
        enabledToolsets: {
          project: true,
          assets: true,
          generate: true,
          review: true,
          cost: true,
          delivery: true,
          recipes: true,
          destructive: false,
        },
        confirmAboveCost: 20,
        confirmBatchAbove: 10,
        confirmOverwriteSelected: true,
        enforceConsent: true,
        forbidAssetDelete: true,
      },
      p.mcpPolicy || {},
    ),
    episodes: Array.isArray(p.episodes) && p.episodes.length
      ? p.episodes
      : [
          {
            id: genId("ep"),
            index: 1,
            title: "第 1 集",
            scriptText: "",
            scriptVersion: 1,
            scriptLocked: false,
            targetDurationSec: 60,
            beats: [
              { label: "开场钩子", ratio: 1 },
              { label: "冲突升级", ratio: 2 },
              { label: "反转", ratio: 1 },
              { label: "悬念", ratio: 1 },
            ],
            scenes: [
              {
                id: genId("scn"),
                code: "1-1",
                title: "开场",
                location: "",
                timeOfDay: "日",
                intExt: "外",
                summary: "",
                shots: [],
              },
            ],
            audioMix: {
              ducking: true,
              duckDepthDb: -10,
              targetLufs: -14,
              bgmVolume: 0.65,
              sfxVolume: 0.85,
              voiceVolume: 1.0,
            },
            compliance: {
              explicitBadge: true,
              badgeText: "AI 生成",
              introNotice: false,
              implicitMeta: true,
              c2paNote: true,
            },
            timelineExtra: {
              sfxClips: [],
              bgmClips: [],
            },
          },
        ],
    assets: Array.isArray(p.assets) ? p.assets : [],
    recipes: Array.isArray(p.recipes) ? p.recipes : [],
    tasks: Array.isArray(p.tasks) ? p.tasks : [],
    approvals: Array.isArray(p.approvals) ? p.approvals : [],
    auditLog: Array.isArray(p.auditLog) ? p.auditLog : [],
    cacheIndex: p.cacheIndex && typeof p.cacheIndex === "object" ? p.cacheIndex : {},
    createdAt: p.createdAt || ts,
    updatedAt: ts,
  };
}

function summarizeProject(project) {
  let episodeCount = 0;
  let shotCount = 0;
  let approvedCount = 0;
  let costSpent = 0;
  const eps = Array.isArray(project && project.episodes) ? project.episodes : [];
  episodeCount = eps.length;
  for (const ep of eps) {
    const scenes = Array.isArray(ep && ep.scenes) ? ep.scenes : [];
    for (const sc of scenes) {
      const shots = Array.isArray(sc && sc.shots) ? sc.shots : [];
      shotCount += shots.length;
      for (const sh of shots) {
        if (sh && sh.status === "approved") approvedCount++;
        costSpent += Number((sh && sh.costSpent) || 0);
      }
    }
  }
  return {
    id: project.id,
    name: project.name,
    template: project.template || "short_drama",
    aspectRatio: (project.look && project.look.aspectRatio) || "16:9",
    fps: Number((project.look && project.look.fps) || 24),
    budgetLimit: Number((project.budget && project.budget.projectLimit) || 0),
    costSpent: Math.round(costSpent * 100) / 100,
    episodeCount,
    shotCount,
    approvedCount,
    workspaceDir: project.workspaceDir || "",
    updatedAt: project.updatedAt || nowIso(),
  };
}

function propagateAssetRevs(prevProject, nextProject) {
  if (!nextProject || !Array.isArray(nextProject.assets)) return [];
  const prevById = new Map();
  if (prevProject && Array.isArray(prevProject.assets)) {
    for (const a of prevProject.assets) {
      if (a && a.id) prevById.set(a.id, a);
    }
  }
  const changedIds = new Set();
  for (const a of nextProject.assets) {
    if (!a || !a.id) continue;
    const prev = prevById.get(a.id);
    if (!prev) {
      if (!Number.isFinite(Number(a.rev)) || Number(a.rev) < 1) a.rev = 1;
      continue;
    }
    const prevSig = assetVisualSignature(prev);
    const nextSig = assetVisualSignature(a);
    const baseRev = Math.max(1, Number(prev.rev) || 1);
    if (prevSig !== nextSig) {
      a.rev = baseRev + 1;
      a.updatedAt = nowIso();
      changedIds.add(a.id);
    } else if (!Number.isFinite(Number(a.rev)) || Number(a.rev) < baseRev) {
      a.rev = baseRev;
    }
  }
  const staleShotIds = [];
  if (changedIds.size && Array.isArray(nextProject.episodes)) {
    for (const ep of nextProject.episodes) {
      for (const sc of (ep && ep.scenes) || []) {
        for (const sh of (sc && sc.shots) || []) {
          const refs = Array.isArray(sh && sh.assetRefs) ? sh.assetRefs : [];
          if (refs.some((r) => r && changedIds.has(r.assetId))) {
            sh.stale = true;
            staleShotIds.push(sh.id);
          }
        }
      }
    }
  }
  return staleShotIds;
}

function createDirectorStore(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const getDataDir = typeof o.getDataDir === "function" ? o.getDataDir : () => "";
  const isAllowed = typeof o.isAllowed === "function" ? o.isAllowed : () => false;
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

  function projectDir(projectId) {
    const id = safeId(projectId);
    if (!id) throw new Error("非法项目 ID");
    return path.join(rootDir(), "projects", id);
  }

  function projectPath(projectId) {
    return path.join(projectDir(projectId), PROJECT_FILE);
  }

  function readIndex() {
    const raw = readJsonSafe(indexPath(), { schema: 1, projects: [] });
    return Array.isArray(raw && raw.projects) ? raw.projects : [];
  }

  function writeIndex(list) {
    atomicWriteJson(indexPath(), {
      schema: 1,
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
      const list = readIndex();
      return { ok: true, projects: list };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  function getProject(projectId) {
    const denied = guard();
    if (denied) return denied;
    try {
      const id = safeId(projectId);
      if (!id) return { ok: false, error: "非法项目 ID", code: "E_BAD_ID" };
      const fp = projectPath(id);
      if (!fs.existsSync(fp)) return { ok: false, error: "项目不存在", code: "E_NOT_FOUND" };
      const project = readJsonSafe(fp, null);
      if (!project) return { ok: false, error: "项目文件读取失败", code: "E_READ_FAILED" };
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
      // Ensure unique id
      if (fs.existsSync(projectPath(project.id))) {
        project.id = genId("proj");
      }
      const pDir = projectDir(project.id);
      fs.mkdirSync(path.join(pDir, "media"), { recursive: true });
      atomicWriteJson(projectPath(project.id), project);
      const summary = summarizeProject(project);
      upsertIndexEntry(summary);
      return { ok: true, project, summary, projectDir: pDir };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  function saveProject(project) {
    const denied = guard();
    if (denied) return denied;
    try {
      if (!project || typeof project !== "object") {
        return { ok: false, error: "无效项目数据", code: "E_BAD_PAYLOAD" };
      }
      const id = safeId(project.id);
      if (!id) return { ok: false, error: "非法项目 ID", code: "E_BAD_ID" };
      const fp = projectPath(id);
      const prev = fs.existsSync(fp) ? readJsonSafe(fp, null) : null;
      const next = clone(project);
      next.id = id;
      next.updatedAt = nowIso();
      if (!next.createdAt) next.createdAt = (prev && prev.createdAt) || next.updatedAt;
      if (!next.cacheIndex || typeof next.cacheIndex !== "object") {
        next.cacheIndex = (prev && prev.cacheIndex) || {};
      }
      if (!Array.isArray(next.auditLog)) {
        next.auditLog = (prev && Array.isArray(prev.auditLog) ? prev.auditLog : []);
      }
      if (next.auditLog.length > MAX_AUDIT) {
        next.auditLog = next.auditLog.slice(next.auditLog.length - MAX_AUDIT);
      }
      const staleShotIds = propagateAssetRevs(prev, next);
      atomicWriteJson(fp, next);
      const summary = summarizeProject(next);
      upsertIndexEntry(summary);
      return { ok: true, summary, staleShotIds, updatedAt: next.updatedAt };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  function deleteProject(projectId) {
    const denied = guard();
    if (denied) return denied;
    try {
      const id = safeId(projectId);
      if (!id) return { ok: false, error: "非法项目 ID", code: "E_BAD_ID" };
      const dir = projectDir(id);
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
      const list = readIndex().filter((x) => x && x.id !== id);
      writeIndex(list);
      return { ok: true, id };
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
    if (entry && entry.path && fs.existsSync(entry.path)) {
      return { ok: true, hit: true, entry };
    }
    return { ok: true, hit: false, entry: null };
  }

  function cachePut(projectId, key, takeRef) {
    const denied = guard();
    if (denied) return denied;
    const got = getProject(projectId);
    if (!got.ok) return got;
    const k = String(key || "").trim();
    if (!k) return { ok: false, error: "缓存键不能为空" };
    if (!got.project.cacheIndex || typeof got.project.cacheIndex !== "object") {
      got.project.cacheIndex = {};
    }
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
      {
        id: genId("aud"),
        at: nowIso(),
        actor: "ms2308",
        tool: "",
        target: "",
        result: "ok",
        cost: 0,
      },
      entry || {},
    );
    if (!Array.isArray(got.project.auditLog)) got.project.auditLog = [];
    got.project.auditLog.unshift(row);
    if (got.project.auditLog.length > MAX_AUDIT) {
      got.project.auditLog = got.project.auditLog.slice(0, MAX_AUDIT);
    }
    const saved = saveProject(got.project);
    if (!saved.ok) return saved;
    log("[director] audit " + row.tool + " " + row.target + " " + row.result);
    return { ok: true, entry: row };
  }

  return {
    listProjects,
    getProject,
    createProject,
    saveProject,
    deleteProject,
    cacheLookup,
    cachePut,
    appendAudit,
    projectDir: (id) => {
      const denied = guard();
      if (denied) throw new Error(denied.error);
      return projectDir(id);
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
  stableHash,
  genId,
};
