"use strict";
/* mcp/jobs.js — MCP 内存异步作业表与作业类工具入口（mtnode_generate / mtnode_run） */

const { randHex, oneLine, mcpFail, withTimeout } = require("./constants.js");

function createJobManager({ log, media, callRenderer, jobWaitMs, jobHardMs, jobsMax }) {
  const jobs = new Map();

  function prune() {
    while (jobs.size > jobsMax) {
      const first = jobs.keys().next();
      if (first.done) break;
      jobs.delete(first.value);
    }
  }

  function state(rec) {
    const out = {
      ok: rec.status !== "failed",
      jobId: rec.id,
      kind: rec.kind,
      tool: rec.tool,
      status: rec.status,
      startedAt: new Date(rec.startedAt).toISOString(),
      ms: (rec.endedAt || Date.now()) - rec.startedAt,
    };
    if (rec.status === "running") {
      out.hint = '还在跑：稍后用 action:"status" 带同一个 jobId 再查（不会阻塞）。';
    }
    if (rec.status === "failed") out.error = rec.error;
    if (rec.status !== "running" && rec.result !== undefined) out.result = rec.result;
    if (rec.note) out.note = rec.note;
    if (rec.handoff) out.agent = rec.handoff;
    return out;
  }

  function missing(id) {
    return {
      ok: false,
      error: "JOB_GONE",
      jobId: id,
      message: "作业不在了：作业表只活在 MTNode 这次运行的内存里（重启即丢），请重新发起一次。",
    };
  }

  function start(kind, tool, runner) {
    const id = "job-" + randHex(8);
    const rec = {
      id,
      kind: String(kind || ""),
      tool: String(tool || ""),
      status: "running",
      startedAt: Date.now(),
      endedAt: 0,
      result: undefined,
      error: "",
      note: "",
    };
    jobs.set(id, rec);
    prune();
    rec.done = (async () => {
      try {
        const r = await runner(id, rec);
        rec.result = r === undefined ? null : r;
        const failed = !!(r && typeof r === "object" && r.ok === false);
        rec.status = failed ? "failed" : "ok";
        if (failed) rec.error = String(r.error || r.message || "failed");
      } catch (e) {
        rec.status = "failed";
        rec.error = (e && e.message) || String(e);
      } finally {
        rec.endedAt = Date.now();
        log("[mcp] job " + id + " " + rec.status + " " + (rec.endedAt - rec.startedAt) + "ms" + (rec.error ? " " + oneLine(rec.error, 120) : ""));
      }
      return rec;
    })();
    return rec;
  }

  function wait(rec, waitMs) {
    const ms = Number(waitMs) > 0 ? Number(waitMs) : jobWaitMs;
    return withTimeout(rec.done, ms, () =>
      mcpFail(-32603, "作业超时（" + Math.round(ms / 1000) + "s）未完成：jobId=" + rec.id + "（稍后用 status 再查）"),
    );
  }

  async function call(op, name, params, meta) {
    const action = String(params.action || (op.family === "run" ? "node" : "run")).trim();
    if (action === "status" || action === "wait") {
      const id = String(params.jobId || "").trim();
      if (!id) return { ok: false, error: "NO_JOB_ID", message: "status 需要 jobId（发起时回的那个）" };
      const rec = jobs.get(id);
      if (!rec) return missing(id);
      if (rec.status === "running" && params.wait === true) await wait(rec);
      return state(rec);
    }
    if (action === "list") {
      const list = [...jobs.values()].reverse().map((r) => ({
        jobId: r.id,
        kind: r.kind,
        tool: r.tool,
        status: r.status,
        ms: (r.endedAt || Date.now()) - r.startedAt,
      }));
      return { ok: true, count: list.length, jobs: list };
    }
    if (action === "cancel") {
      const id = String(params.jobId || "").trim();
      if (!id) return { ok: false, error: "NO_JOB_ID", message: "cancel 需要 jobId" };
      const rec = jobs.get(id);
      if (!rec) return missing(id);
      if (rec.status !== "running") return Object.assign({ cancelled: false }, state(rec));
      let r = null;
      if (op.family === "gen" && media && typeof media.cancel === "function") {
        r = media.cancel(id);
      } else if (op.family === "run") {
        r = { ok: false, error: "cancel_unsupported", message: "跑节点没有取消口：到界面按 ■ 停，或让它跑完。" };
      }
      return Object.assign({ jobId: id, kind: rec.kind, status: rec.status }, r && typeof r === "object" ? r : {});
    }

    if (op.family === "gen") {
      if (!media) throw mcpFail(-32603, "媒体生成执行器不可用（主进程没有注入 mcp-media-agent）");
      const kind = String(params.kind || "").trim();
      if (!kind) throw mcpFail(-32602, "mtnode_generate 需要 kind（image / speech / video）");
      const rec = start(kind, name, async (jobId) => {
        const out = await media.run(kind, params, { jobId });
        if (!out || !out.ok) return out;
        if (params.createNode !== true) return out;
        const target = String(params.canvas || "").trim();
        const wantHash = String(params.baseHash || "").trim();
        if (!target || !wantHash) {
          out.warnings = (out.warnings || []).concat([
            "createNode 需要同时给 canvas 与 baseHash（先 canvas_get 拿哈希），本次没有建节点。",
          ]);
          return out;
        }
        try {
          const made = await callRenderer(
            "mediaNode",
            { canvas: target, baseHash: wantHash, kind, path: out.path, title: params.title || "" },
            Object.assign({}, meta, { write: false }),
          );
          if (made && made.ok) {
            out.node = { nodeId: made.nodeId, title: made.title, kind: made.kind };
            if (Array.isArray(made.warnings) && made.warnings.length)
              out.warnings = (out.warnings || []).concat(made.warnings.slice(0, 4));
          } else {
            out.warnings = (out.warnings || []).concat([
              "节点没建成：" + String((made && (made.message || made.error)) || "未知原因"),
            ]);
          }
        } catch (e) {
          out.warnings = (out.warnings || []).concat(["节点没建成：" + ((e && e.message) || e)]);
        }
        return out;
      });
      if (params.wait === true) {
        await wait(rec);
        return state(rec);
      }
      return {
        ok: true,
        jobId: rec.id,
        kind,
        status: "running",
        hint: '已开始：用 action:"status" + 同一个 jobId 取结果（产物是本机绝对路径）。',
      };
    }

    const runMeta = Object.assign({}, meta, { write: false, timeoutMs: jobHardMs });
    const rec = start(action, name, () => callRenderer(op.op, params, runMeta));
    if (params.wait === true) {
      await wait(rec);
      return state(rec);
    }
    return {
      ok: true,
      jobId: rec.id,
      kind: action,
      status: "running",
      hint: '已开始：用 action:"status" + 同一个 jobId 取节点输出（跑整图可能要很久）。',
    };
  }

  function list() {
    return [...jobs.values()].reverse().map((r) => ({
      jobId: r.id,
      kind: r.kind,
      tool: r.tool,
      status: r.status,
      startedAt: new Date(r.startedAt).toISOString(),
      ms: (r.endedAt || Date.now()) - r.startedAt,
      error: r.error,
    }));
  }

  function listHandoff() {
    return [...jobs.values()]
      .filter((r) => r.tool === "mtnode_agent")
      .reverse()
      .map((r) => ({
        jobId: r.id,
        status: r.status,
        sessionId: (r.handoff && r.handoff.sessionId) || "",
        projectFolder: (r.handoff && r.handoff.projectFolder) || "",
        needsAnswer: !!(r.handoff && r.handoff.needsAnswer),
        ms: (r.endedAt || Date.now()) - r.startedAt,
      }));
  }

  return {
    get: (id) => jobs.get(id),
    size: () => jobs.size,
    countRunning: () => [...jobs.values()].filter((r) => r.status === "running").length,
    start,
    wait,
    state,
    missing,
    call,
    list,
    listHandoff,
  };
}

module.exports = { createJobManager };
