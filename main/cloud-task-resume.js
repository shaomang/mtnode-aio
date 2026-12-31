"use strict";
/**
 * main/cloud-task-resume.js — 运行中云端任务持久化台账（重启自动续接）
 * ============================================================================
 * 仅写入 <DATA_DIR>/inflight-cloud-tasks.json（原子写），严禁写入应用安装目录。
 * 当导演台或画布节点拿到云端任务 taskId 时登记；任务完成或明确终态失败时移除。
 * 若应用在轮询途中关闭或崩溃，下次启动后据此自动发起 resumeTaskId 续接（不重新提交、不重复计费）。
 */

const fs = require("fs");
const path = require("path");

const STORE_FILE = "inflight-cloud-tasks.json";
const TASK_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_RESUME_ATTEMPTS = 8;

const TRANSIENT_ERR_RE =
  /fetch failed|econnreset|etimedout|enotfound|eai_again|socket hang up|other side closed|terminated|network|timeout|aborted by network|too many requests|throttl|rate limit|408|429|500|502|503|504|bad gateway|service unavailable|gateway timeout|超时|限流|过于频繁|系统繁忙|下载.*失败|文件为空/i;

/* 仅当明确确认上游终态失败或本地不可恢复业务错误时才返回 true。
   未知错误/网络抖动/限流/5xx/下载失败一律返回 false，确保未收回的 taskId 不被误删。 */
const TERMINAL_FAILURE_RE =
  /请求已中止|(?:任务失败|生成失败)[^）)]*?(?:FAILED|ERROR|CANCELED|CANCELLED)|\b(?:TASK_FAILED|TASK_CANCELED|TASK_CANCELLED)\b|task[_\s-]*not[_\s-]*found|任务不存在|任务已过期|HTTP\s*404\b|InvalidParameter|ContentViolation|内容安全|审核未通过|违规|敏感词|余额不足|HTTP\s*(?:400|402|403|422)\b|找不到目标分镜|找不到修复目标|作品不存在|E_NOT_FOUND/i;

function isTransientResumeError(errMsg) {
  const s = String(errMsg || "").trim();
  if (!s) return false;
  return TRANSIENT_ERR_RE.test(s);
}

function isTerminalTaskFailure(errMsg) {
  const s = String(errMsg || "").trim();
  if (!s) return false;
  return TERMINAL_FAILURE_RE.test(s);
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (_) {
    return fallback;
  }
}

function atomicWriteJson(filePath, obj) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = filePath + ".tmp." + process.pid + "." + Date.now();
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), "utf8");
  fs.renameSync(tmp, filePath);
}

function genRecId(scope, taskId) {
  const s = String(scope || "cloud").replace(/[^a-z0-9_-]/gi, "").slice(0, 12) || "cloud";
  const t = String(taskId || "").replace(/[^a-z0-9_-]/gi, "").slice(0, 24) || Date.now().toString(36);
  return `ct_${s}_${t}`;
}

function createCloudTaskStore(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const getDataDir = typeof o.getDataDir === "function" ? o.getDataDir : () => "";
  const log = typeof o.log === "function" ? o.log : () => {};

  function filePath() {
    const dir = String(getDataDir() || "").trim();
    if (!dir) return "";
    return path.join(dir, STORE_FILE);
  }

  function loadRaw() {
    const fp = filePath();
    if (!fp) return [];
    const data = readJsonSafe(fp, null);
    if (Array.isArray(data)) return data;
    if (data && Array.isArray(data.tasks)) return data.tasks;
    return [];
  }

  function saveRaw(tasks) {
    const fp = filePath();
    if (!fp) return;
    atomicWriteJson(fp, {
      schema: 1,
      updatedAt: Date.now(),
      tasks: Array.isArray(tasks) ? tasks : [],
    });
  }

  function pruneExpired(tasks, nowMs) {
    const now = Number.isFinite(nowMs) ? nowMs : Date.now();
    const kept = [];
    let pruned = 0;
    for (const t of Array.isArray(tasks) ? tasks : []) {
      if (!t || !t.taskId || !t.scope) { pruned++; continue; }
      const started = Number(t.startedAt) || Number(t.updatedAt) || now;
      const attempts = Number(t.resumeAttempts) || 0;
      if (now - started > TASK_TTL_MS || attempts >= MAX_RESUME_ATTEMPTS) {
        pruned++;
        continue;
      }
      kept.push(t);
    }
    return { kept, pruned };
  }

  function list(filter) {
    try {
      const f = filter && typeof filter === "object" ? filter : {};
      const { kept, pruned } = pruneExpired(loadRaw());
      if (pruned > 0) saveRaw(kept);
      const out = kept.filter((t) => {
        if (f.scope && t.scope !== f.scope) return false;
        if (f.workId && t.workId !== f.workId) return false;
        if (f.wfId && t.wfId !== f.wfId) return false;
        if (f.shotId && t.shotId !== f.shotId) return false;
        if (f.nodeId && t.nodeId !== f.nodeId) return false;
        return true;
      });
      return { ok: true, tasks: out };
    } catch (e) {
      log("[cloud-tasks] list err: " + ((e && e.message) || e));
      return { ok: false, error: String((e && e.message) || e), tasks: [] };
    }
  }

  function upsert(rec) {
    try {
      const r = rec && typeof rec === "object" ? rec : {};
      const taskId = String(r.taskId || "").trim();
      const scope = String(r.scope || "").trim().toLowerCase();
      if (!taskId) return { ok: false, error: "缺少 taskId" };
      if (scope !== "director" && scope !== "canvas") {
        return { ok: false, error: "无效 scope：" + scope };
      }
      const now = Date.now();
      const { kept } = pruneExpired(loadRaw(), now);
      const idx = kept.findIndex((t) => t && t.scope === scope && String(t.taskId) === taskId);
      const prev = idx >= 0 ? kept[idx] : {};
      const merged = {
        id: String(prev.id || r.id || genRecId(scope, taskId)),
        scope,
        kind: String(r.kind || prev.kind || "video"),
        taskId,
        providerId: String(r.providerId !== undefined ? r.providerId : (prev.providerId || "")),
        providerType: String(r.providerType !== undefined ? r.providerType : (prev.providerType || "")),
        model: String(r.model !== undefined ? r.model : (prev.model || "")),
        workId: String(r.workId !== undefined ? r.workId : (prev.workId || "")),
        chapterId: String(r.chapterId !== undefined ? r.chapterId : (prev.chapterId || "")),
        shotId: String(r.shotId !== undefined ? r.shotId : (prev.shotId || "")),
        shotCode: String(r.shotCode !== undefined ? r.shotCode : (prev.shotCode || "")),
        wfId: String(r.wfId !== undefined ? r.wfId : (prev.wfId || "")),
        nodeId: String(r.nodeId !== undefined ? r.nodeId : (prev.nodeId || "")),
        nodeTitle: String(r.nodeTitle !== undefined ? r.nodeTitle : (prev.nodeTitle || "")),
        takeId: String(r.takeId !== undefined ? r.takeId : (prev.takeId || "")),
        assetId: String(r.assetId !== undefined ? r.assetId : (prev.assetId || "")),
        assetScope: String(r.assetScope !== undefined ? r.assetScope : (prev.assetScope || "")),
        assetName: String(r.assetName !== undefined ? r.assetName : (prev.assetName || "")),
        sourceImagePath: String(r.sourceImagePath !== undefined ? r.sourceImagePath : (prev.sourceImagePath || "")),
        engineId: String(r.engineId !== undefined ? r.engineId : (prev.engineId || "")),
        prompt: String(r.prompt !== undefined ? r.prompt : (prev.prompt || "")),
        negative: String(r.negative !== undefined ? r.negative : (prev.negative || "")),
        size: String(r.size !== undefined ? r.size : (prev.size || "")),
        count: Number.isFinite(Number(r.count)) ? Math.max(1, Math.min(4, Math.round(Number(r.count)))) : (Number(prev.count) || 1),
        imgQuality: String(r.imgQuality !== undefined ? r.imgQuality : (prev.imgQuality || "")),
        imgBackground: String(r.imgBackground !== undefined ? r.imgBackground : (prev.imgBackground || "")),
        consistentEdit: r.consistentEdit !== undefined ? !!r.consistentEdit : (prev.consistentEdit !== undefined ? !!prev.consistentEdit : true),
        useCloudCompute: r.useCloudCompute !== undefined ? !!r.useCloudCompute : !!prev.useCloudCompute,
        steps: r.steps !== undefined ? r.steps : (prev.steps !== undefined ? prev.steps : ""),
        cfg: r.cfg !== undefined ? r.cfg : (prev.cfg !== undefined ? prev.cfg : ""),
        seed: Number.isFinite(Number(r.seed)) ? Math.floor(Number(r.seed)) : (Number.isFinite(Number(prev.seed)) ? Math.floor(Number(prev.seed)) : -1),
        resumeMode: String(r.resumeMode !== undefined ? r.resumeMode : (prev.resumeMode || "")),
        videoPath: String(r.videoPath !== undefined ? r.videoPath : (prev.videoPath || "")),
        clipId: String(r.clipId !== undefined ? r.clipId : (prev.clipId || "")),
        startedAt: Number(prev.startedAt) || Number(r.startedAt) || now,
        updatedAt: now,
        resumeAttempts: Number(r.resumeAttempts !== undefined ? r.resumeAttempts : (prev.resumeAttempts || 0)) || 0,
        lastError: String(r.lastError !== undefined ? r.lastError : (prev.lastError || "")),
      };
      if (idx >= 0) kept[idx] = merged;
      else kept.push(merged);
      saveRaw(kept);
      return { ok: true, task: merged };
    } catch (e) {
      log("[cloud-tasks] upsert err: " + ((e && e.message) || e));
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  function markAttempt(idOrQuery) {
    try {
      const q = typeof idOrQuery === "string"
        ? { id: idOrQuery }
        : (idOrQuery && typeof idOrQuery === "object" ? idOrQuery : {});
      const now = Date.now();
      const tasks = loadRaw();
      const idx = tasks.findIndex((t) => {
        if (!t) return false;
        if (q.id && t.id === q.id) return true;
        if (q.taskId && String(t.taskId) === String(q.taskId) && (!q.scope || t.scope === q.scope)) return true;
        return false;
      });
      if (idx < 0) return { ok: false, error: "任务记录不存在" };
      const next = Object.assign({}, tasks[idx], {
        resumeAttempts: (Number(tasks[idx].resumeAttempts) || 0) + 1,
        updatedAt: now,
        lastError: q.lastError !== undefined ? String(q.lastError || "") : (tasks[idx].lastError || ""),
      });
      tasks[idx] = next;
      saveRaw(tasks);
      return { ok: true, task: next };
    } catch (e) {
      log("[cloud-tasks] markAttempt err: " + ((e && e.message) || e));
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  function remove(query) {
    try {
      const q = typeof query === "string"
        ? { id: query }
        : (query && typeof query === "object" ? query : {});
      const tasks = loadRaw();
      const next = tasks.filter((t) => {
        if (!t) return false;
        if (q.id && t.id === q.id) return false;
        if (q.taskId && String(t.taskId) === String(q.taskId) && (!q.scope || t.scope === q.scope)) return false;
        if (!q.id && !q.taskId && q.scope === "director" && q.shotId && t.scope === "director" && t.shotId === q.shotId) return false;
        if (!q.id && !q.taskId && q.scope === "canvas" && q.nodeId && t.scope === "canvas" && t.nodeId === q.nodeId) return false;
        return true;
      });
      const removed = tasks.length - next.length;
      if (removed > 0) saveRaw(next);
      return { ok: true, removed };
    } catch (e) {
      log("[cloud-tasks] remove err: " + ((e && e.message) || e));
      return { ok: false, error: String((e && e.message) || e), removed: 0 };
    }
  }

  function clear() {
    try {
      saveRaw([]);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  return { list, upsert, markAttempt, remove, clear };
}

module.exports = {
  createCloudTaskStore,
  isTransientResumeError,
  isTerminalTaskFailure,
  TASK_TTL_MS,
  MAX_RESUME_ATTEMPTS,
  STORE_FILE,
};
