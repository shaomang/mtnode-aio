"use strict";
/* mcp/sse.js — 会话实时流（GET /session/stream）与工具面通知流（GET /mcp）SSE 枢纽 */

const { randHex } = require("./constants.js");

function createSseHub({
  sessionBridge,
  assertSessionAllowed,
  watchInRenderer,
  sendJson,
  log,
  heartbeatMs,
  getStateClientId,
  scopeKeys,
}) {
  const sseClients = new Map();
  const mcpStreams = new Map();

  function sseWrite(res, text) {
    try {
      res.write(text);
      return true;
    } catch {
      return false;
    }
  }

  function closeSse(streamId, why) {
    const rec = sseClients.get(streamId);
    if (!rec) return false;
    sseClients.delete(streamId);
    clearInterval(rec.timer);
    try {
      rec.res.end();
    } catch {}
    if (sessionBridge) {
      sessionBridge.unwatch(streamId);
      if (sessionBridge.countWatchers(rec.sessionId) === 0) watchInRenderer(rec.sessionId, false);
    }
    log("[mcp] 会话流关闭 stream=" + streamId + (why ? "（" + why + "）" : ""));
    return true;
  }

  function openSse(req, res, url) {
    const q = new URLSearchParams(String(url.split("?")[1] || ""));
    const sid = String(q.get("sessionId") || "").trim();
    if (!sessionBridge) {
      return sendJson(res, 503, { ok: false, error: "会话桥不可用（主进程没有注入 session-bridge.js）" });
    }
    try {
      assertSessionAllowed();
    } catch (e) {
      return sendJson(res, 403, { ok: false, error: (e && e.message) || "远程接管已关闭" });
    }
    if (!sid) return sendJson(res, 400, { ok: false, error: "缺少 sessionId" });
    const first = sessionBridge.countWatchers(sid) === 0;
    const streamId = "sse-" + randHex(12);
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    sseWrite(res, ": mtnode session stream " + streamId + " session=" + sid + "\n\n");
    const sink = (text) => {
      if (!sseWrite(res, text)) closeSse(streamId, "写失败");
    };
    sessionBridge.watch(sid, streamId, sink);
    const timer = setInterval(() => {
      if (!sseWrite(res, ": ping " + Date.now() + "\n\n")) closeSse(streamId, "心跳失败");
    }, heartbeatMs);
    if (timer && typeof timer.unref === "function") timer.unref();
    sseClients.set(streamId, { sessionId: sid, res, timer });
    if (String(q.get("replay") || "1") !== "0") {
      for (const ev of sessionBridge.replay(sid)) sseWrite(res, "data: " + JSON.stringify(ev) + "\n\n");
    }
    if (first) watchInRenderer(sid, true);
    const bye = () => closeSse(streamId, "客户端断开");
    req.on("close", bye);
    req.on("error", bye);
    return undefined;
  }

  function openMcpStream(req, res) {
    const sid = String(req.headers["mcp-session-id"] || "").trim();
    const clientId = String(req.headers["x-mtnode-client"] || getStateClientId() || "").trim();
    const key = sid ? "s:" + sid : clientId ? "c:" + clientId : "anon";
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    res.write(": mtnode mcp stream " + key + "\n\n");
    if (!mcpStreams.has(key)) mcpStreams.set(key, new Set());
    mcpStreams.get(key).add(res);
    const timer = setInterval(() => {
      try {
        res.write(": ping " + Date.now() + "\n\n");
      } catch {}
    }, heartbeatMs);
    if (timer && typeof timer.unref === "function") timer.unref();
    const bye = () => {
      clearInterval(timer);
      const set = mcpStreams.get(key);
      if (set) {
        set.delete(res);
        if (!set.size) mcpStreams.delete(key);
      }
    };
    req.on("close", bye);
    req.on("error", bye);
    log("[mcp] 工具面通知流已接上（" + key + "）");
    return undefined;
  }

  function notifyToolsChanged(ctx) {
    const keys = scopeKeys(ctx);
    const msg = "data: " + JSON.stringify({ jsonrpc: "2.0", method: "notifications/tools/list_changed" }) + "\n\n";
    let sent = 0;
    for (const [key, set] of mcpStreams) {
      if (keys.length && keys.indexOf(key) < 0) continue;
      for (const res of set) {
        try {
          res.write(msg);
          sent++;
        } catch {}
      }
    }
    return sent;
  }

  function dropSessionStreams(why) {
    let closed = 0;
    for (const id of [...sseClients.keys()]) {
      if (closeSse(id, String(why || "主动断开"))) closed++;
    }
    return { ok: true, closed };
  }

  function closeSessionStreamsFor(sid, why) {
    const removed = [];
    for (const [id, rec] of sseClients) {
      if (rec.sessionId !== sid) continue;
      closeSse(id, why);
      removed.push(id);
    }
    return removed;
  }

  function closeAll() {
    for (const id of [...sseClients.keys()]) closeSse(id, "服务端关闭");
    for (const [key, set] of [...mcpStreams]) {
      for (const res of set) {
        try {
          res.end();
        } catch {}
      }
      mcpStreams.delete(key);
    }
  }

  return {
    openSse,
    closeSse,
    openMcpStream,
    notifyToolsChanged,
    dropSessionStreams,
    closeSessionStreamsFor,
    closeAll,
    sessionStreamCount: () => sseClients.size,
  };
}

module.exports = { createSseHub };
