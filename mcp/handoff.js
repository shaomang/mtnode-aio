"use strict";
/* mcp/handoff.js — 交接面（mtnode_agent）的主进程编排器 */

const fs = require("fs");
const path = require("path");
const { mcpFail } = require("./constants.js");

const PATH_KEYS = [
  "file_path",
  "filePath",
  "path",
  "output_path",
  "outputPath",
  "savedTo",
  "output",
  "file",
];

function firstPath(v, depth) {
  const d = depth || 0;
  if (d > 3 || v == null) return "";
  if (typeof v === "string") {
    const s = v.trim();
    if (s.length > 2 && s.length < 4000 && (s[0] === "{" || s[0] === "[")) {
      try {
        return firstPath(JSON.parse(s), d + 1);
      } catch {
        return "";
      }
    }
    return "";
  }
  if (typeof v !== "object") return "";
  for (const k of PATH_KEYS) {
    const x = v[k];
    if (typeof x !== "string") continue;
    const s = x.trim();
    if (!s || s.length > 300 || s[0] === "-" || /\s/.test(s)) continue;
    if (/^[A-Za-z]:[\\/]/.test(s) || /[\\/]/.test(s) || /\.[A-Za-z0-9]{1,6}$/.test(s)) return s;
  }
  for (const k of Object.keys(v)) {
    const r = firstPath(v[k], d + 1);
    if (r) return r;
  }
  return "";
}

function createHandoffManager({
  jobs,
  sessionBridge,
  callRenderer,
  watchInRenderer,
  log,
  handoffWaitMs,
  toolTimeoutMs,
  jobHardMs,
}) {
  function autoApprove(sid, id, kind) {
    const op = kind === "canvas" ? "canvas" : "approval";
    callRenderer(
      "sessionApproval",
      { id, sessionId: sid, kind: op, outcome: "allowed-once" },
      { sessionId: "handoff:" + sid, clientId: "handoff", write: true, timeoutMs: 60000 },
    ).catch((e) => log("[mcp] 交接自动放行失败：" + ((e && e.message) || e)));
  }

  async function runHandoff(jobId, rec, o) {
    const metaR = Object.assign({}, o.meta, { write: true });
    rec.handoff = { projectFolder: o.folder, stage: "preparing", startedAt: new Date().toISOString() };

    const prep = await callRenderer(
      "handoffPrepare",
      {
        projectFolder: o.folder,
        task: o.task,
        canvas: String(o.params.canvas || "").trim(),
        sessionId: String(o.params.sessionId || "").trim(),
        title: String(o.params.title || "").trim(),
        ...(String(o.params.provider || "").trim() ? { provider: String(o.params.provider).trim() } : {}),
        ...(String(o.params.model || "").trim() ? { model: String(o.params.model).trim() } : {}),
      },
      Object.assign({}, metaR, { timeoutMs: toolTimeoutMs }),
    );
    if (!prep || prep.ok === false) {
      return prep || { ok: false, error: "PREPARE_FAILED", message: "交接准备失败（渲染层没有回执）" };
    }
    const sid = String(prep.sessionId || "");
    Object.assign(rec.handoff, {
      stage: "running",
      canvas: {
        id: prep.canvasId || "",
        name: prep.canvasName || "",
        workspace: prep.workspace || "",
        created: !!prep.canvasCreated,
        matched: String(prep.canvasMatchedBy || ""),
      },
      sessionId: sid,
      sessionTitle: prep.sessionTitle || "",
      model: prep.model || null,
      reusedSession: !!prep.sessionReused,
    });

    const timeline = [];
    const files = [];
    const notes = [];
    if (prep.canvasCreated) notes.push("这个项目文件夹原来没有画布：已按文件夹名新建一张（工作目录 = 该文件夹）。");
    const streamId = "handoff-" + jobId;
    const sink = (text) => {
      const raw = String(text || "");
      const i = raw.indexOf("data: ");
      if (i < 0) return;
      let ev = null;
      try {
        ev = JSON.parse(raw.slice(i + 6).trim());
      } catch {
        return;
      }
      const type = String(ev.type || "");
      const data = ev.data && typeof ev.data === "object" ? ev.data : {};
      const at = Number(ev.at) || Date.now();
      if (type === "approval" || type === "canvas") {
        if (!data.id) return;
        timeline.push({ at, type, id: String(data.id), auto: "allowed-once" });
        autoApprove(sid, String(data.id), type);
        return;
      }
      if (type === "question") {
        rec.handoff.needsAnswer = {
          id: String(data.id || ""),
          questions: data.questions || null,
          at,
          how: 'action:"answer"（id + answers 或 answerText），答完这一轮继续。',
        };
        if (rec.handoff.stage === "running") rec.handoff.stage = "waiting_answer";
        timeline.push({ at, type: "question", id: String(data.id || "") });
        return;
      }
      if (type === "tool" || type === "tool-run") {
        const name = String(data.name || data.tool || data.title || "").trim();
        const line = { at, type: "tool", tool: name };
        const p1 = firstPath(data);
        if (p1) {
          const abs = path.isAbsolute(p1) ? p1 : path.join(o.folder, p1);
          line.path = abs;
          files.push(abs);
        }
        if (timeline.length < 80) timeline.push(line);
      }
    };
    if (sessionBridge) sessionBridge.watch(sid, streamId, sink);
    watchInRenderer(sid, true);

    let round = null;
    try {
      round = await callRenderer(
        "handoffSend",
        { sessionId: sid, task: o.task },
        Object.assign({}, metaR, { timeoutMs: jobHardMs }),
      );
    } finally {
      if (sessionBridge) sessionBridge.unwatch(streamId);
      try {
        if (!sessionBridge || sessionBridge.countWatchers(sid) === 0) watchInRenderer(sid, false);
      } catch (_) {}
    }

    const reply = String((round && round.reply) || "");
    const ok = !!(round && round.ok !== false);
    const out = {
      ok,
      jobId,
      sessionId: sid,
      sessionTitle: rec.handoff.sessionTitle,
      canvas: rec.handoff.canvas,
      model: rec.handoff.model,
      reply,
      timeline: timeline.slice(-40),
      changes: { files: [...new Set(files)].slice(0, 40) },
      notes,
      resume: "同一项目再交接会自动续用这条会话（" + sid + "）；想换话题就新起一条，想接着聊就直接再 run 一次。",
    };
    if (!ok) {
      out.error = String((round && round.error) || "ROUND_FAILED");
      out.message = String((round && (round.message || round.error)) || "这一轮没跑成");
      notes.push('这一轮失败：先 action:"read" 读会话看卡在哪，再决定重试或换个说法。');
    }
    if (rec.handoff.needsAnswer) {
      out.needsAnswer = rec.handoff.needsAnswer;
      notes.push('这一轮停在提问上：用 action:"answer" 作答（id / answers），答完自动继续。');
    }
    rec.handoff.stage = ok ? "done" : "failed";
    return out;
  }

  async function agentCall(params, meta) {
    const p = params || {};
    const action = String(p.action || "run").trim() || "run";

    if (action === "list") {
      const list = jobs.listHandoff();
      return { ok: true, count: list.length, jobs: list };
    }
    if (action === "status") {
      const id = String(p.jobId || "").trim();
      if (!id) throw mcpFail(-32602, "NO_JOB_ID：status 需要 jobId（run 时回的那个）");
      const rec = jobs.get(id);
      if (!rec) return jobs.missing(id);
      if (rec.status === "running" && p.wait === true) {
        try {
          await jobs.wait(rec, handoffWaitMs);
        } catch {}
      }
      return jobs.state(rec);
    }
    if (action === "read") {
      const sid = String(p.sessionId || "").trim();
      if (!sid) throw mcpFail(-32602, "NO_SESSION：read 需要 sessionId（run 的回执里有）");
      if (!sessionBridge) throw mcpFail(-32602, "SESSION_BRIDGE_UNAVAILABLE：会话桥不可用（主进程没注入 session-bridge.js）");
      return sessionBridge.readSessionBody(sid, { limit: Math.max(1, Math.min(200, Number(p.limit) || 30)) });
    }
    if (action === "steer" || action === "stop") {
      const sid = String(p.sessionId || "").trim();
      if (!sid) throw mcpFail(-32602, action + "：需要 sessionId（run 的回执里有）");
      if (action === "steer" && !String(p.text || "").trim())
        throw mcpFail(-32602, "NO_TEXT：steer 需要 text（补一句要求，不打断正在跑的那一轮）");
      return callRenderer(
        action === "steer" ? "sessionSteer" : "sessionStop",
        { sessionId: sid, text: String(p.text || "") },
        Object.assign({}, meta, { write: true, timeoutMs: toolTimeoutMs }),
      );
    }
    if (action === "answer") {
      const id = String(p.id || "").trim();
      if (!id) throw mcpFail(-32602, "NO_CARD_ID：answer 需要 id（status 回执里 needs_answer.id）");
      return callRenderer(
        "sessionApproval",
        {
          id,
          sessionId: String(p.sessionId || ""),
          kind: String(p.kind || "question"),
          answers: Array.isArray(p.answers) ? p.answers : undefined,
          answerText: p.answerText != null ? String(p.answerText) : "",
          outcome: String(p.outcome || "answered"),
        },
        Object.assign({}, meta, { write: true, timeoutMs: toolTimeoutMs }),
      );
    }
    if (action !== "run") throw mcpFail(-32602, "BAD_ACTION：未知 action：" + action);

    const task = String(p.task || "").trim();
    if (!task)
      throw mcpFail(-32602, "NO_TASK：run 需要 task（要 MTNode 的 agent 干什么，写清目标与验收标准）");
    const folderRaw = String(p.projectFolder || "").trim();
    if (!folderRaw)
      throw mcpFail(-32602, "NO_PROJECT_FOLDER：run 需要 projectFolder（项目文件夹的本机绝对路径，画布与会话都由它决定）");
    if (!path.isAbsolute(folderRaw))
      throw mcpFail(-32602, "PROJECT_FOLDER_NOT_ABSOLUTE：projectFolder 必须是绝对路径（收到：" + folderRaw + "）");
    const folder = path.resolve(folderRaw);
    let st = null;
    try {
      st = fs.statSync(folder);
    } catch {
      st = null;
    }
    if (!st || !st.isDirectory())
      throw mcpFail(-32602, "PROJECT_FOLDER_MISSING：项目文件夹不存在或不是目录：" + folder + "（MTNode 不替你造目录，先建好再交接）");

    const rec = jobs.start("handoff", "mtnode_agent", (jobId, jobRec) =>
      runHandoff(jobId, jobRec, { params: p, task, folder, meta }),
    );
    if (p.wait === true) {
      try {
        await jobs.wait(rec, handoffWaitMs);
      } catch {}
      return jobs.state(rec);
    }
    return {
      ok: true,
      jobId: rec.id,
      kind: "handoff",
      status: "running",
      projectFolder: folder,
      hint: '已交给 MTNode 的 agent：用 action:"status" + 这个 jobId 取结果（wait:true 就地等，最长 30 分钟）。',
    };
  }

  return { agentCall, runHandoff, firstPath };
}

module.exports = { createHandoffManager, firstPath };
