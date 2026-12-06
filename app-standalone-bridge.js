"use strict";
/**
 * app-standalone-bridge.js — 独立应用进程 ↔ MTNode 主进程的本地桥接与控制协议
 *
 * 三部分（纯 Node 标准库，零第三方依赖）：
 *   1. HostBridgeServer（运行在 MTNode 主进程内）：
 *      - 监听 127.0.0.1 随机空闲端口 + 256-bit Bearer token，状态写 `<DATA>/standalone-bridge.json`；
 *      - 为独立运行的应用按需提供依赖 MTNode 主进程/主窗口的重能力：
 *        agent.* / canvas.* / audio.* / asr* / tools.* / 窗态同步；
 *      - 通过 SSE（GET /bridge/stream）把 agent 流式事件实时推回对应的 standalone 应用进程。
 *
 *   2. AppControlServer（运行在每个 standalone 应用进程内）：
 *      - 监听 127.0.0.1 随机空闲端口 + 随机 token，状态写 `<DATA>/standalone-apps/<appId>.json`；
 *      - 让 MTNode 主进程或二次双击能够探活（ping）、激活/重载（focus）、正常关闭（close）、
 *        上架截图（shot）—— 且 MTNode 退出时绝不杀掉独立应用。
 *
 *   3. HostBridgeClient（运行在 standalone 应用进程内）：
 *      - 探测 MTNode 是否在线；在线即透明转发；
 *      - MTNode 未运行时，弹窗询问用户是否「立即打开 MTNode」（并发调用合并为一次弹窗），
 *        用户确认后拉起 MTNode 主程序并等待就绪，随后自动继续完成本次调用。
 */

const fs = require("fs");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const { spawn } = require("child_process");
const { readRuntimeManifest, safeExeBaseName } = require("./app-standalone-launcher.js");

const BRIDGE_FILE = "standalone-bridge.json";
const APPS_REG_DIR = "standalone-apps";
const BODY_MAX_BYTES = 32 * 1024 * 1024;
const SSE_PING_MS = 15000;
const HOST_WAIT_MS = 45000;

function s(v) {
  return v == null ? "" : String(v);
}

function isObj(v) {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function mk(p) {
  fs.mkdirSync(p, { recursive: true });
  return p;
}

function readJson(p, fb) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return fb;
  }
}

function atomicWriteJson(p, obj) {
  mk(path.dirname(p));
  const tmp = p + ".tmp." + process.pid + "." + Date.now();
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), "utf8");
  fs.renameSync(tmp, p);
}

function isPidAlive(pid) {
  const n = Number(pid);
  if (!Number.isFinite(n) || n <= 0) return false;
  try {
    process.kill(n, 0);
    return true;
  } catch (err) {
    // EPERM 说明进程存在但无权发信号（也算活着）
    return !!(err && err.code === "EPERM");
  }
}

function bridgeFileOf(dataDir) {
  return path.join(s(dataDir), BRIDGE_FILE);
}

function appRegFileOf(dataDir, appId) {
  return path.join(s(dataDir), APPS_REG_DIR, safeExeBaseName(appId, "app") + ".json");
}

function readBodyJson(req, limitBytes) {
  const max = Number(limitBytes) || BODY_MAX_BYTES;
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let done = false;
    req.on("data", (c) => {
      if (done) return;
      total += c.length;
      if (total > max) {
        done = true;
        reject(new Error("request body too large"));
        try {
          req.destroy();
        } catch {}
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (done) return;
      done = true;
      const text = Buffer.concat(chunks).toString("utf8");
      if (!text.trim()) return resolve({});
      try {
        resolve(JSON.parse(text));
      } catch (err) {
        reject(new Error("invalid json"));
      }
    });
    req.on("error", (err) => {
      if (done) return;
      done = true;
      reject(err);
    });
  });
}

function sendJson(res, status, obj) {
  try {
    const body = Buffer.from(JSON.stringify(obj == null ? {} : obj), "utf8");
    res.writeHead(status || 200, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": body.length,
      "Cache-Control": "no-store",
    });
    res.end(body);
  } catch {}
}

function httpJsonRequest(opts) {
  const o = opts || {};
  const port = Number(o.port);
  if (!port) return Promise.resolve({ ok: false, code: "no_port", error: "invalid port" });
  const method = s(o.method || "GET").toUpperCase();
  const pathname = s(o.pathname || "/");
  const token = s(o.token || "");
  const timeoutMs = o.timeoutMs === 0 ? 0 : Number(o.timeoutMs) > 0 ? Number(o.timeoutMs) : 30000;
  const payload =
    o.body !== undefined ? Buffer.from(JSON.stringify(o.body), "utf8") : null;
  const headers = { Accept: "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  if (payload) {
    headers["Content-Type"] = "application/json; charset=utf-8";
    headers["Content-Length"] = payload.length;
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (v) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(v);
    };
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: pathname,
        method,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try {
            json = raw ? JSON.parse(raw) : null;
          } catch {}
          if (json && typeof json === "object") {
            finish(json);
          } else {
            finish({
              ok: res.statusCode >= 200 && res.statusCode < 300,
              status: res.statusCode,
              text: raw,
            });
          }
        });
        res.on("error", (err) => {
          finish({ ok: false, code: "net_error", error: (err && err.message) || String(err) });
        });
      },
    );
    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            try {
              req.destroy();
            } catch {}
            finish({ ok: false, code: "timeout", error: "bridge request timeout" });
          }, timeoutMs)
        : null;
    if (timer && typeof timer.unref === "function") timer.unref();
    req.on("error", (err) => {
      finish({ ok: false, code: "unreachable", error: (err && err.message) || String(err) });
    });
    if (payload) req.write(payload);
    req.end();
  });
}

/* ============================================================================
 * 1. MTNode 主进程侧 · 宿主桥接服务端
 * ========================================================================== */

function createHostBridgeServer(opts) {
  const o = opts || {};
  const getDataDir = typeof o.getDataDir === "function" ? o.getDataDir : () => s(o.dataDir);
  const getMainWin = typeof o.getMainWin === "function" ? o.getMainWin : () => null;
  const getHostBridge = typeof o.getHostBridge === "function" ? o.getHostBridge : () => null;
  const getAsrHandlers = typeof o.getAsrHandlers === "function" ? o.getAsrHandlers : () => null;
  const onAppWindowChanged = typeof o.onAppWindowChanged === "function" ? o.onAppWindowChanged : () => {};
  const log = typeof o.log === "function" ? o.log : () => {};

  const token = crypto.randomBytes(32).toString("hex");
  let server = null;
  let port = 0;
  let started = false;
  /** appId → Set<http.ServerResponse> */
  const sseClients = new Map();
  let pingTimer = null;

  function isMainWinReady() {
    try {
      const w = getMainWin();
      return !!(w && !(typeof w.isDestroyed === "function" && w.isDestroyed()));
    } catch {
      return false;
    }
  }

  function pushToApp(appId, frame) {
    const id = s(appId).trim();
    const set = id ? sseClients.get(id) : null;
    if (!set || !set.size) return false;
    const line = "data: " + JSON.stringify(frame || {}) + "\n\n";
    let sent = false;
    for (const res of Array.from(set)) {
      try {
        if (res.writableEnded || res.destroyed) {
          set.delete(res);
          continue;
        }
        res.write(line);
        sent = true;
      } catch {
        set.delete(res);
      }
    }
    if (!set.size) sseClients.delete(id);
    return sent;
  }

  function authed(req) {
    const hdr = s(req.headers && req.headers.authorization).trim();
    if (hdr === "Bearer " + token) return true;
    try {
      const u = new URL(req.url || "/", "http://127.0.0.1");
      if (u.searchParams.get("token") === token) return true;
    } catch {}
    return false;
  }

  async function handleReq(req, res) {
    if (!authed(req)) {
      return sendJson(res, 401, { ok: false, code: "unauthorized", error: "unauthorized" });
    }
    const u = new URL(req.url || "/", "http://127.0.0.1");
    const pathname = u.pathname;
    const method = s(req.method || "GET").toUpperCase();

    if (method === "GET" && pathname === "/bridge/health") {
      return sendJson(res, 200, {
        ok: true,
        pid: process.pid,
        mainWinReady: isMainWinReady(),
      });
    }

    if (method === "GET" && pathname === "/bridge/stream") {
      const appId = s(u.searchParams.get("appId")).trim();
      if (!appId) {
        return sendJson(res, 400, { ok: false, code: "bad_arg", error: "missing appId" });
      }
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });
      res.write(": connected\n\n");
      let set = sseClients.get(appId);
      if (!set) {
        set = new Set();
        sseClients.set(appId, set);
      }
      set.add(res);
      const cleanup = () => {
        const cur = sseClients.get(appId);
        if (cur) {
          cur.delete(res);
          if (!cur.size) sseClients.delete(appId);
        }
      };
      req.on("close", cleanup);
      res.on("close", cleanup);
      return;
    }

    if (method === "POST" && pathname === "/bridge/notify") {
      try {
        const body = await readBodyJson(req);
        const appId = s(body.appId).trim();
        if (appId) onAppWindowChanged(appId, !!body.open);
        return sendJson(res, 200, { ok: true });
      } catch (err) {
        return sendJson(res, 400, { ok: false, code: "bad_body", error: (err && err.message) || String(err) });
      }
    }

    if (method === "POST" && pathname === "/bridge/host") {
      try {
        const body = await readBodyJson(req);
        const bridge = getHostBridge();
        if (!bridge || typeof bridge.call !== "function") {
          return sendJson(res, 503, { ok: false, code: "not_ready", error: "MTNode 宿主桥未就绪" });
        }
        const appId = s(body.appId).trim();
        const appName = s(body.appName || appId).trim();
        const ns = s(body.ns).trim();
        const fn = s(body.method).trim();
        const args = isObj(body.args) ? body.args : {};
        const caller = {
          kind: "app",
          id: appId,
          name: appName,
          push: (ev) => pushToApp(appId, ev),
          send: (channel, payload) =>
            pushToApp(appId, { type: "channel", channel: s(channel), payload }),
        };
        const r = await bridge.call(caller, ns, fn, args);
        return sendJson(res, 200, isObj(r) ? r : { ok: true, result: r });
      } catch (err) {
        return sendJson(res, 500, { ok: false, code: "failed", error: (err && err.message) || String(err) });
      }
    }

    if (method === "POST" && pathname === "/bridge/asr") {
      try {
        const body = await readBodyJson(req);
        const handlers = getAsrHandlers();
        if (!handlers) {
          return sendJson(res, 503, { ok: false, code: "not_ready", error: "MTNode 语音通道未就绪" });
        }
        const op = s(body.op).trim();
        const fn = handlers[op];
        if (typeof fn !== "function") {
          return sendJson(res, 400, { ok: false, code: "bad_op", error: "未知语音操作：" + op });
        }
        const r = await fn({
          appId: s(body.appId).trim(),
          appDir: s(body.appDir).trim(),
          appKind: s(body.appKind).trim(),
          opts: isObj(body.opts) ? body.opts : {},
        });
        return sendJson(res, 200, isObj(r) ? r : { ok: true, result: r });
      } catch (err) {
        return sendJson(res, 500, { ok: false, code: "failed", error: (err && err.message) || String(err) });
      }
    }

    return sendJson(res, 404, { ok: false, code: "not_found", error: "not found" });
  }

  function writeStateFile() {
    const dir = s(getDataDir()).trim();
    if (!dir || !port) return;
    const rt = typeof o.runtimeInfo === "function" ? o.runtimeInfo() : o.runtimeInfo || {};
    atomicWriteJson(bridgeFileOf(dir), {
      pid: process.pid,
      port,
      token,
      execPath: s(rt.execPath || process.execPath),
      appPath: s(rt.appPath || __dirname),
      isPackaged: !!rt.isPackaged,
      startedAt: Date.now(),
    });
  }

  function removeStateFile() {
    const dir = s(getDataDir()).trim();
    if (!dir) return;
    const file = bridgeFileOf(dir);
    try {
      const cur = readJson(file, null);
      if (cur && Number(cur.pid) === process.pid) {
        fs.unlinkSync(file);
      }
    } catch {}
  }

  function start() {
    if (started && server) return Promise.resolve({ ok: true, port });
    return new Promise((resolve) => {
      server = http.createServer((req, res) => {
        handleReq(req, res).catch((err) => {
          sendJson(res, 500, { ok: false, code: "internal", error: (err && err.message) || String(err) });
        });
      });
      server.on("error", (err) => {
        log("[standalone-bridge] server error: " + ((err && err.message) || err));
        resolve({ ok: false, error: (err && err.message) || String(err) });
      });
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        port = addr && typeof addr === "object" ? addr.port : 0;
        started = true;
        try {
          writeStateFile();
        } catch (err) {
          log("[standalone-bridge] write state failed: " + ((err && err.message) || err));
        }
        pingTimer = setInterval(() => {
          for (const [, set] of sseClients.entries()) {
            for (const res of Array.from(set)) {
              try {
                if (res.writableEnded || res.destroyed) set.delete(res);
                else res.write(": ping\n\n");
              } catch {
                set.delete(res);
              }
            }
          }
        }, SSE_PING_MS);
        if (typeof pingTimer.unref === "function") pingTimer.unref();
        resolve({ ok: true, port, token });
      });
    });
  }

  function stop() {
    started = false;
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    for (const [, set] of sseClients.entries()) {
      for (const res of Array.from(set)) {
        try {
          res.end();
        } catch {}
      }
    }
    sseClients.clear();
    removeStateFile();
    if (server) {
      try {
        server.close();
      } catch {}
      server = null;
    }
    port = 0;
  }

  return {
    start,
    stop,
    pushToApp,
    getInfo: () => ({ port, token, pid: process.pid, started }),
  };
}

/* ============================================================================
 * 2. Standalone 应用进程侧 · 自身控制服务端 + 外部控制助手
 * ========================================================================== */

function createAppControlServer(opts) {
  const o = opts || {};
  const appId = s(o.appId).trim();
  const getDataDir = typeof o.getDataDir === "function" ? o.getDataDir : () => s(o.dataDir);
  const onFocus = typeof o.onFocus === "function" ? o.onFocus : () => ({ ok: true });
  const onClose = typeof o.onClose === "function" ? o.onClose : () => ({ ok: true });
  const onShot = typeof o.onShot === "function" ? o.onShot : async () => ({ ok: false, code: "no_shot" });

  const token = crypto.randomBytes(24).toString("hex");
  let server = null;
  let port = 0;

  function writeReg() {
    const dir = s(getDataDir()).trim();
    if (!dir || !appId || !port) return;
    atomicWriteJson(appRegFileOf(dir, appId), {
      pid: process.pid,
      port,
      token,
      id: appId,
      kind: s(o.appKind || "down"),
      dir: s(o.appDir || ""),
      name: s(o.appName || appId),
      version: s(o.version || ""),
      startedAt: Date.now(),
    });
  }

  function removeReg() {
    const dir = s(getDataDir()).trim();
    if (!dir || !appId) return;
    const f = appRegFileOf(dir, appId);
    try {
      const cur = readJson(f, null);
      if (cur && Number(cur.pid) === process.pid) fs.unlinkSync(f);
    } catch {}
  }

  function start() {
    return new Promise((resolve) => {
      server = http.createServer(async (req, res) => {
        const hdr = s(req.headers && req.headers.authorization).trim();
        if (hdr !== "Bearer " + token) {
          return sendJson(res, 401, { ok: false, code: "unauthorized" });
        }
        const u = new URL(req.url || "/", "http://127.0.0.1");
        const method = s(req.method || "GET").toUpperCase();
        try {
          if (method === "GET" && u.pathname === "/ctl/ping") {
            return sendJson(res, 200, {
              ok: true,
              pid: process.pid,
              id: appId,
              kind: s(o.appKind || "down"),
              dir: s(o.appDir || ""),
              version: s(o.version || ""),
            });
          }
          if (method === "POST" && u.pathname === "/ctl/focus") {
            const body = await readBodyJson(req);
            const r = await onFocus(body || {});
            return sendJson(res, 200, isObj(r) ? r : { ok: true });
          }
          if (method === "POST" && u.pathname === "/ctl/close") {
            const r = await onClose();
            return sendJson(res, 200, isObj(r) ? r : { ok: true });
          }
          if (method === "POST" && u.pathname === "/ctl/shot") {
            const r = await onShot();
            return sendJson(res, 200, isObj(r) ? r : { ok: false, code: "empty_shot" });
          }
          return sendJson(res, 404, { ok: false, code: "not_found" });
        } catch (err) {
          return sendJson(res, 500, { ok: false, code: "failed", error: (err && err.message) || String(err) });
        }
      });
      server.on("error", (err) => {
        resolve({ ok: false, error: (err && err.message) || String(err) });
      });
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        port = addr && typeof addr === "object" ? addr.port : 0;
        try {
          writeReg();
        } catch {}
        resolve({ ok: true, port, token });
      });
    });
  }

  function stop() {
    removeReg();
    if (server) {
      try {
        server.close();
      } catch {}
      server = null;
    }
    port = 0;
  }

  return {
    start,
    stop,
    getInfo: () => ({ port, token, pid: process.pid }),
  };
}

/** 读取某个 standalone 应用的控制记录；若对应 PID 已死则自动清理陈旧文件 */
function readAppControlRecord(dataDir, appId) {
  const dir = s(dataDir).trim();
  const id = s(appId).trim();
  if (!dir || !id) return null;
  const f = appRegFileOf(dir, id);
  const rec = readJson(f, null);
  if (!rec || !rec.port || !rec.token) return null;
  if (!isPidAlive(rec.pid)) {
    try {
      fs.unlinkSync(f);
    } catch {}
    return null;
  }
  return rec;
}

function isStandaloneAppAliveSync(dataDir, appId) {
  return !!readAppControlRecord(dataDir, appId);
}

function listRunningStandaloneApps(dataDir) {
  const dir = path.join(s(dataDir).trim(), APPS_REG_DIR);
  if (!dir || !fs.existsSync(dir)) return [];
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith(".json")) continue;
    const f = path.join(dir, name);
    const rec = readJson(f, null);
    if (!rec || !rec.id) continue;
    if (!isPidAlive(rec.pid)) {
      try { fs.unlinkSync(f); } catch {}
      continue;
    }
    out.push(rec);
  }
  return out;
}

function sendAppControl(rec, pathname, body, timeoutMs) {
  if (!rec || !rec.port) return Promise.resolve({ ok: false, code: "not_open" });
  const method = pathname === "/ctl/ping" ? "GET" : "POST";
  return httpJsonRequest({
    port: rec.port,
    token: rec.token,
    method,
    pathname,
    body: method === "POST" ? body || {} : undefined,
    timeoutMs: timeoutMs || 5000,
  });
}

/* ============================================================================
 * 3. Standalone 应用进程侧 · MTNode 桥接客户端（含按需弹窗拉起 MTNode）
 * ========================================================================== */

function defaultLaunchMtnode(dataDir) {
  const rt = readRuntimeManifest(dataDir);
  if (!rt || !rt.execPath || !fs.existsSync(rt.execPath)) {
    return {
      ok: false,
      code: "runtime_missing",
      error: "找不到 MTNode 主程序可执行文件，请先手动打开 MTNode AI工作站",
    };
  }
  const args = [];
  if (!rt.isPackaged && rt.appPath) args.push(rt.appPath);
  try {
    const child = spawn(rt.execPath, args, {
      detached: true,
      stdio: "ignore",
      windowsHide: false,
      cwd: rt.isPackaged ? path.dirname(rt.execPath) : rt.appPath || undefined,
    });
    child.unref();
    return { ok: true, pid: child.pid || 0 };
  } catch (err) {
    return {
      ok: false,
      code: "launch_failed",
      error: "启动 MTNode 失败：" + ((err && err.message) || String(err)),
    };
  }
}

function createHostBridgeClient(opts) {
  const o = opts || {};
  const appId = s(o.appId).trim();
  const appName = s(o.appName || appId).trim();
  const appKind = s(o.appKind || "down").trim();
  const appDir = s(o.appDir || "").trim();
  const getDataDir = typeof o.getDataDir === "function" ? o.getDataDir : () => s(o.dataDir);
  const onEvent = typeof o.onEvent === "function" ? o.onEvent : () => {};
  const confirmLaunch = typeof o.confirmLaunch === "function" ? o.confirmLaunch : null;
  const launchMtnode = typeof o.launchMtnode === "function" ? o.launchMtnode : () => defaultLaunchMtnode(getDataDir());
  const waitMs = Number(o.waitMs) > 0 ? Number(o.waitMs) : HOST_WAIT_MS;
  const log = typeof o.log === "function" ? o.log : () => {};

  let sseReq = null;
  let ssePort = 0;
  let sseToken = "";
  let ensurePromise = null;
  /* 进程内最多弹窗询问一次：MTNode 未开启时相关功能自然禁用，绝不反复强制弹窗打扰用户 */
  let offlinePrompted = false;

  /* 后台探活 / 状态查询类只读方法：MTNode 未开启时直接静默返回 mtnode_not_running（不弹窗） */
  function isSilentProbe(ns, method, opts2) {
    const n = s(ns).trim();
    const m = s(method).trim();
    if (n === "asr") {
      const act = s(opts2 && opts2.action).trim();
      return act === "state" || act === "status";
    }
    if (n === "agent") return m === "bound" || m === "sessions";
    if (n === "canvas") return m === "info" || m === "list";
    if (n === "audio") return m === "status" || m === "presets";
    if (n === "tools") return m === "list";
    return false;
  }

  function readBridgeState() {
    const dir = s(getDataDir()).trim();
    if (!dir) return null;
    const st = readJson(bridgeFileOf(dir), null);
    if (!st || !st.port || !st.token) return null;
    if (!isPidAlive(st.pid)) return null;
    return st;
  }

  async function probeHost() {
    const st = readBridgeState();
    if (!st) return { alive: false, mainWinReady: false, info: null };
    const r = await httpJsonRequest({
      port: st.port,
      token: st.token,
      method: "GET",
      pathname: "/bridge/health",
      timeoutMs: 1800,
    });
    if (r && r.ok === true) {
      return { alive: true, mainWinReady: !!r.mainWinReady, info: st };
    }
    return { alive: false, mainWinReady: false, info: null };
  }

  function disconnectStream() {
    if (sseReq) {
      try {
        sseReq.destroy();
      } catch {}
      sseReq = null;
    }
    ssePort = 0;
    sseToken = "";
  }

  function connectStream(info) {
    if (!info || !info.port || !info.token || !appId) return;
    if (sseReq && ssePort === info.port && sseToken === info.token) return;
    disconnectStream();
    ssePort = info.port;
    sseToken = info.token;
    const pathname = "/bridge/stream?appId=" + encodeURIComponent(appId);
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: info.port,
        path: pathname,
        method: "GET",
        headers: {
          Authorization: "Bearer " + info.token,
          Accept: "text/event-stream",
        },
      },
      (res) => {
        let buf = "";
        res.on("data", (chunk) => {
          buf += chunk.toString("utf8");
          let idx;
          while ((idx = buf.indexOf("\n\n")) >= 0) {
            const block = buf.slice(0, idx);
            buf = buf.slice(idx + 2);
            const lines = block.split(/\r?\n/);
            for (const line of lines) {
              if (!line.startsWith("data:")) continue;
              const raw = line.slice(5).trim();
              if (!raw) continue;
              try {
                const msg = JSON.parse(raw);
                onEvent(msg);
              } catch {}
            }
          }
        });
        res.on("end", () => {
          if (sseReq === req) disconnectStream();
        });
        res.on("error", () => {
          if (sseReq === req) disconnectStream();
        });
      },
    );
    req.on("error", () => {
      if (sseReq === req) disconnectStream();
    });
    req.end();
    sseReq = req;
  }

  async function ensureHostOnline(reasonLabel, opts2) {
    const silent = !!(opts2 && opts2.silent);
    const first = await probeHost();
    if (first.alive && first.mainWinReady) {
      connectStream(first.info);
      return { ok: true, info: first.info };
    }
    if (silent || offlinePrompted) {
      return {
        ok: false,
        code: "mtnode_not_running",
        mtnodeOffline: true,
        error: "MTNode 未开启，该功能当前不可用（打开 MTNode 后自动恢复）",
      };
    }
    if (ensurePromise) return ensurePromise;
    ensurePromise = (async () => {
      try {
        // 如果进程活着但主窗口还在初始化，先短等 4 秒看看是否就绪
        if (first.alive && !first.mainWinReady) {
          const until = Date.now() + 4000;
          while (Date.now() < until) {
            await new Promise((r) => setTimeout(r, 350));
            const p = await probeHost();
            if (p.alive && p.mainWinReady) {
              connectStream(p.info);
              return { ok: true, info: p.info };
            }
          }
        }
        // 未运行：仅弹窗询问一次（之后保持禁用态，不再强制弹窗）
        offlinePrompted = true;
        let allowed = true;
        if (confirmLaunch) {
          allowed = !!(await confirmLaunch(s(reasonLabel || "MTNode 宿主能力")));
        }
        if (!allowed) {
          return {
            ok: false,
            code: "mtnode_not_running",
            mtnodeOffline: true,
            error: "MTNode 未开启，该功能已禁用（打开 MTNode 后自动恢复）",
          };
        }
        // 二次探测（防止用户弹框期间自己手动打开了 MTNode）
        const again = await probeHost();
        if (again.alive && again.mainWinReady) {
          connectStream(again.info);
          return { ok: true, info: again.info };
        }
        const launched = await Promise.resolve(launchMtnode());
        if (!launched || launched.ok === false) {
          return {
            ok: false,
            code: (launched && launched.code) || "mtnode_launch_failed",
            mtnodeOffline: true,
            error: (launched && launched.error) || "无法自动打开 MTNode，请手动启动 MTNode 后重试",
          };
        }
        // 等待 MTNode 桥接服务与主窗口就绪
        const deadline = Date.now() + waitMs;
        while (Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 450));
          const p = await probeHost();
          if (p.alive && p.mainWinReady) {
            connectStream(p.info);
            return { ok: true, info: p.info };
          }
        }
        return {
          ok: false,
          code: "mtnode_start_timeout",
          mtnodeOffline: true,
          error: "已尝试启动 MTNode，但等待就绪超时，请确认 MTNode 主窗口已打开后重试",
        };
      } catch (err) {
        log("[standalone-client] ensureHostOnline failed: " + ((err && err.message) || err));
        return {
          ok: false,
          code: "mtnode_not_running",
          mtnodeOffline: true,
          error: (err && err.message) || String(err),
        };
      } finally {
        ensurePromise = null;
      }
    })();
    return ensurePromise;
  }

  async function callHost(ns, method, args, reasonLabel) {
    const ready = await ensureHostOnline(reasonLabel || ns + "." + method, {
      silent: isSilentProbe(ns, method, args),
    });
    if (!ready.ok) return ready;
    const isLong =
      (ns === "canvas" && method === "runNode") ||
      (ns === "agent" && method === "send") ||
      (ns === "tools" && method === "install");
    const r = await httpJsonRequest({
      port: ready.info.port,
      token: ready.info.token,
      method: "POST",
      pathname: "/bridge/host",
      body: {
        appId,
        appName,
        appKind,
        appDir,
        ns,
        method,
        args: isObj(args) ? args : {},
      },
      timeoutMs: isLong ? 0 : 15 * 60 * 1000,
    });
    return isObj(r) ? r : { ok: false, code: "failed", error: "MTNode 宿主未返回有效结果" };
  }

  async function callAsr(op, opts2) {
    const ready = await ensureHostOnline("语音转写（SenseVoice）", {
      silent: isSilentProbe("asr", op, opts2),
    });
    if (!ready.ok) return ready;
    const r = await httpJsonRequest({
      port: ready.info.port,
      token: ready.info.token,
      method: "POST",
      pathname: "/bridge/asr",
      body: {
        appId,
        appDir,
        appKind,
        op,
        opts: isObj(opts2) ? opts2 : {},
      },
      timeoutMs: 10 * 60 * 1000,
    });
    return isObj(r) ? r : { ok: false, code: "failed", error: "MTNode 语音通道未返回有效结果" };
  }

  async function notifyWindowState(open) {
    try {
      const p = await probeHost();
      if (!p.alive || !p.info) return false;
      await httpJsonRequest({
        port: p.info.port,
        token: p.info.token,
        method: "POST",
        pathname: "/bridge/notify",
        body: { appId, open: !!open },
        timeoutMs: 2000,
      });
      return true;
    } catch {
      return false;
    }
  }

  return {
    probeHost,
    ensureHostOnline,
    callHost,
    callAsr,
    notifyWindowState,
    disconnectStream,
  };
}

module.exports = {
  BRIDGE_FILE,
  APPS_REG_DIR,
  isPidAlive,
  bridgeFileOf,
  appRegFileOf,
  createHostBridgeServer,
  createAppControlServer,
  readAppControlRecord,
  isStandaloneAppAliveSync,
  listRunningStandaloneApps,
  sendAppControl,
  defaultLaunchMtnode,
  createHostBridgeClient,
};
