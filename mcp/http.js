"use strict";
/* mcp/http.js — MCP HTTP 路由、鉴权、请求体读取与 JSON-RPC 分发外壳 */

const { randHex, mcpFail } = require("./constants.js");

function sendJson(res, code, obj, extraHeaders) {
  const body = JSON.stringify(obj);
  res.writeHead(
    code,
    Object.assign(
      {
        "content-type": "application/json; charset=utf-8",
        "content-length": Buffer.byteLength(body),
        "cache-control": "no-store",
      },
      extraHeaders || {},
    ),
  );
  res.end(body);
}

function createHttpRouter({
  bodyLimit,
  getState,
  getPort,
  status,
  authorized,
  tokenEquals,
  openSse,
  openMcpStream,
  readAudit,
  dispatch,
  noteCapture,
  onSessionTouch,
}) {
  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on("data", (c) => {
        size += c.length;
        if (size > bodyLimit) {
          reject(mcpFail(-32600, "请求体过大"));
          req.destroy();
          return;
        }
        chunks.push(c);
      });
      req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      req.on("error", reject);
    });
  }

  function ctxOf(req, body) {
    const state = getState();
    const sessionId =
      String(req.headers["mcp-session-id"] || "") ||
      (body && body._session) ||
      "s" + randHex(12);
    const clientId = String(
      req.headers["x-mtnode-client"] || (body && body._client) || (state && state.clientId) || "",
    ).slice(0, 64);
    const selfcheck = String(req.headers["x-mtnode-selfcheck"] || "") === "1";
    const wantFull = (() => {
      try {
        const u = new URL(String(req.url || "/"), "http://127.0.0.1");
        return String(u.searchParams.get("surface") || "") === "full";
      } catch {
        return false;
      }
    })();
    return { sessionId, clientId, selfcheck, surfaceFull: wantFull };
  }

  async function handleRpc(msg, ctx) {
    const id = msg.id;
    const isNotification = id === undefined || id === null;
    try {
      noteCapture("in", msg);
      const result = await dispatch(String(msg.method || ""), msg.params || {}, ctx);
      if (isNotification) return { kind: "notification" };
      noteCapture("out", { id, ok: true, result });
      return { kind: "result", body: { jsonrpc: "2.0", id, result } };
    } catch (e) {
      if (isNotification) return { kind: "notification" };
      const err = {
        code: typeof e.code === "number" ? e.code : -32603,
        message: (e && e.message) || String(e),
      };
      noteCapture("out", { id, ok: false, error: err });
      return { kind: "result", body: { jsonrpc: "2.0", id, error: err } };
    }
  }

  async function route(req, res) {
    const url = String(req.url || "").split("?")[0];
    if (url === "/meta") {
      const pub = Object.assign({}, status());
      delete pub.token;
      return sendJson(res, 200, pub);
    }
    if (url === "/health") {
      return sendJson(res, 200, { ok: true, port: getPort(), pid: process.pid });
    }
    if (req.method === "GET" && url === "/session/stream") {
      const q = new URLSearchParams(String(req.url || "").split("?")[1] || "");
      const t = String(q.get("token") || "");
      if (!authorized(req) && !(t && tokenEquals(t))) {
        return sendJson(res, 401, { ok: false, error: "缺少或错误的 Bearer token" });
      }
      return openSse(req, res, req.url);
    }
    if (!authorized(req)) {
      return sendJson(res, 401, { ok: false, error: "缺少或错误的 Bearer token" });
    }
    if (req.method === "GET" && url === "/ctl/audit") {
      return sendJson(res, 200, { ok: true, entries: readAudit(50) });
    }
    if (req.method === "GET" && url === "/mcp") {
      return openMcpStream(req, res);
    }
    if (req.method !== "POST") {
      return sendJson(res, 405, { ok: false, error: "只接受 POST" });
    }
    let raw = "";
    try {
      raw = await readBody(req);
    } catch (e) {
      return sendJson(res, 413, { ok: false, error: (e && e.message) || String(e) });
    }
    let body;
    try {
      body = JSON.parse(raw || "{}");
    } catch {
      return sendJson(res, 400, { ok: false, error: "请求体不是合法 JSON" });
    }
    if (url === "/ctl") {
      const ctx = ctxOf(req, body);
      try {
        const result = await dispatch(String(body.method || ""), body.params || {}, ctx);
        noteCapture("in", { method: body.method, params: body.params });
        noteCapture("out", { method: body.method, ok: true, result });
        return sendJson(res, 200, { ok: true, result });
      } catch (e) {
        noteCapture("in", { method: body.method, params: body.params });
        noteCapture("out", { method: body.method, ok: false, error: (e && e.message) || String(e) });
        return sendJson(res, 200, {
          ok: false,
          error: (e && e.message) || String(e),
          code: typeof e.code === "number" ? e.code : -32603,
        });
      }
    }
    if (url !== "/mcp") return sendJson(res, 404, { ok: false, error: "未知路径：" + url });
    const ctx = ctxOf(req, body);
    onSessionTouch(ctx);
    const headers = { "mcp-session-id": ctx.sessionId };
    if (Array.isArray(body)) {
      const out = [];
      for (const msg of body) {
        const r = await handleRpc(msg || {}, ctx);
        if (r.kind === "result") out.push(r.body);
      }
      if (!out.length) {
        res.writeHead(202, headers);
        return res.end();
      }
      return sendJson(res, 200, out, headers);
    }
    if (!body || typeof body !== "object" || !body.method) {
      return sendJson(
        res,
        200,
        { jsonrpc: "2.0", id: (body && body.id) || null, error: { code: -32600, message: "无效请求" } },
        headers,
      );
    }
    const r = await handleRpc(body, ctx);
    if (r.kind === "notification") {
      res.writeHead(202, headers);
      return res.end();
    }
    return sendJson(res, 200, r.body, headers);
  }

  return { sendJson, readBody, ctxOf, handleRpc, route };
}

module.exports = { createHttpRouter, sendJson };
