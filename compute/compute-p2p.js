"use strict";
/**
 * MTNode 算力共享 — 双轨密文传输层（主进程）：
 *   · Tier 1（首选，0 ECS 带宽）：隐藏 Electron Chromium WebRTC RTCDataChannel（64KiB 分片 + 背压）
 *   · Tier 2（对称型 NAT 5s 超时自动兜底）：预签名临时加密对象存储直传密文（HTTP PUT / GET）
 *
 * 说明：本模块只传输已完成端到端加密的 CipherFile，绝不接触明文。
 * 在纯 Node 单元测试环境（无 Electron BrowserWindow）下可自动退化为直接走 Tier 2 兜底或注入假体。
 */

const fs = require("fs");
const path = require("path");
const http = require("http");
const https = require("https");
const crypto = require("crypto");

const CHUNK_BYTES = 64 * 1024; // 64 KiB
const DEFAULT_P2P_CONNECT_TIMEOUT_MS = 12000;

/** 轻量流式 HTTP PUT/GET（支持 HTTPS/HTTP，零外部依赖，用于预签名 OSS/兜底密文槽）。 */
function httpStreamPut(urlStr, filePath, headers, onProgress) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const stat = fs.statSync(filePath);
    const mod = u.protocol === "https:" ? https : http;
    const req = mod.request(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || (u.protocol === "https:" ? 443 : 80),
        path: u.pathname + u.search,
        method: "PUT",
        headers: Object.assign(
          {
            "Content-Type": "application/octet-stream",
            "Content-Length": String(stat.size),
          },
          headers || {},
        ),
        timeout: 300000,
      },
      (res) => {
        const chunks = [];
        res.on("data", (d) => chunks.push(d));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve({ ok: true, status: res.statusCode, text });
          } else {
            reject(new Error(`relay_put_http_${res.statusCode}: ${text.slice(0, 200)}`));
          }
        });
      },
    );
    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy(new Error("relay_put_timeout"));
    });

    const rs = fs.createReadStream(filePath, { highWaterMark: CHUNK_BYTES });
    let sent = 0;
    rs.on("data", (chunk) => {
      sent += chunk.length;
      if (typeof onProgress === "function") {
        try { onProgress(sent, stat.size); } catch {}
      }
    });
    rs.on("error", (e) => {
      req.destroy(e);
      reject(e);
    });
    rs.pipe(req);
  });
}

function httpStreamGet(urlStr, outPath, headers, onProgress) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const mod = u.protocol === "https:" ? https : http;
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const req = mod.request(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || (u.protocol === "https:" ? 443 : 80),
        path: u.pathname + u.search,
        method: "GET",
        headers: Object.assign({}, headers || {}),
        timeout: 300000,
      },
      (res) => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          const errChunks = [];
          res.on("data", (d) => errChunks.push(d));
          res.on("end", () =>
            reject(new Error(`relay_get_http_${res.statusCode}: ${Buffer.concat(errChunks).toString("utf8").slice(0, 200)}`)),
          );
          return;
        }
        const total = Number(res.headers["content-length"]) || 0;
        const ws = fs.createWriteStream(outPath);
        const hash = crypto.createHash("sha256");
        let got = 0;
        res.on("data", (chunk) => {
          got += chunk.length;
          hash.update(chunk);
          if (typeof onProgress === "function") {
            try { onProgress(got, total); } catch {}
          }
        });
        res.on("error", (e) => {
          ws.destroy();
          reject(e);
        });
        ws.on("error", reject);
        ws.on("finish", () => {
          resolve({ ok: true, size: got, hashCipher: hash.digest("hex") });
        });
        res.pipe(ws);
      },
    );
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("relay_get_timeout")));
    req.end();
  });
}

/**
 * 创建 WebRTC P2P 桥管理器（按需懒拉起隐藏 BrowserWindow，退出时销毁）。
 */
const IDLE_BRIDGE_TTL_MS = 3 * 60 * 1000;

function createP2pManager(opts) {
  const o = opts || {};
  let bridgeWin = null;
  let bridgeReady = null;
  let bridgeIdleTimer = null;
  let ipcBound = false;
  const sessions = new Map(); // sessionId -> handlers

  function cancelBridgeIdleDestroy() {
    if (bridgeIdleTimer) {
      clearTimeout(bridgeIdleTimer);
      bridgeIdleTimer = null;
    }
  }

  function scheduleBridgeIdleDestroy() {
    cancelBridgeIdleDestroy();
    if (sessions.size > 0 || !bridgeWin || bridgeWin.isDestroyed()) return;
    bridgeIdleTimer = setTimeout(() => {
      bridgeIdleTimer = null;
      if (sessions.size > 0 || !bridgeWin || bridgeWin.isDestroyed()) return;
      try {
        bridgeWin.destroy();
      } catch {}
      bridgeWin = null;
      bridgeReady = null;
    }, IDLE_BRIDGE_TTL_MS);
    if (bridgeIdleTimer.unref) bridgeIdleTimer.unref();
  }

  function tryElectron() {
    try {
      const e = require("electron");
      if (e && e.BrowserWindow && e.ipcMain) return e;
      return null;
    } catch {
      return null;
    }
  }

  function ensureIpc(electron) {
    if (ipcBound) return;
    ipcBound = true;
    electron.ipcMain.on("compute:p2p:fromBridge", (_e, msg) => {
      if (!msg || !msg.event) return;
      if (msg.event === "ready") {
        if (bridgeReady && typeof bridgeReady._resolve === "function") bridgeReady._resolve();
        return;
      }
      const p = msg.payload || {};
      const sess = p.sessionId ? sessions.get(p.sessionId) : null;
      if (!sess) return;
      if (msg.event === "sdp" && sess.onSdp) sess.onSdp(p.signalKind, p.sdp);
      else if (msg.event === "ice" && sess.onIce) sess.onIce(p.candidate);
      else if (msg.event === "dc_open" && sess.onOpen) sess.onOpen();
      else if (msg.event === "dc_close" && sess.onClose) sess.onClose();
      else if (msg.event === "dc_error" && sess.onError) sess.onError(new Error(p.message || "dc_error"));
      else if (msg.event === "dc_backpressure" && sess.onBackpressure) sess.onBackpressure();
      else if (msg.event === "dc_drain" && sess.onDrain) sess.onDrain();
      else if (msg.event === "dc_chunk" && sess.onChunk) sess.onChunk(Buffer.from(p.data));
      else if (msg.event === "dc_text" && sess.onText) sess.onText(p.text);
    });
  }

  async function ensureBridge() {
    if (o.disableWebRtc) return false;
    const electron = tryElectron();
    if (!electron) return false;
    ensureIpc(electron);
    if (bridgeWin && !bridgeWin.isDestroyed()) {
      if (bridgeReady) await bridgeReady;
      return true;
    }
    let resolveReady;
    bridgeReady = new Promise((r) => { resolveReady = r; });
    bridgeReady._resolve = resolveReady;

    bridgeWin = new electron.BrowserWindow({
      show: false,
      width: 120,
      height: 80,
      webPreferences: {
        preload: path.join(__dirname, "preload-compute-p2p.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        backgroundThrottling: false,
      },
    });
    bridgeWin.on("closed", () => {
      cancelBridgeIdleDestroy();
      bridgeWin = null;
      bridgeReady = null;
      for (const [, s] of sessions) {
        if (s.onError) s.onError(new Error("p2p_bridge_closed"));
      }
      sessions.clear();
    });
    await bridgeWin.loadFile(path.join(__dirname, "compute-p2p-bridge.html"));
    await Promise.race([bridgeReady, new Promise((r) => setTimeout(r, 3000))]);
    return true;
  }

  function toBridge(cmd) {
    if (!bridgeWin || bridgeWin.isDestroyed()) return false;
    bridgeWin.webContents.send("compute:p2p:toBridge", cmd);
    return true;
  }

  /** 建立单个 P2P 传输会话（5s 未连通自动 reject，交调用方无感降级至 OSS 兜底）。 */
  async function openSession({ sessionId, role, iceServers, sendSignal, timeoutMs }) {
    const ok = await ensureBridge();
    if (!ok) throw new Error("webrtc_unavailable");

    const waitMs = Number(timeoutMs) || DEFAULT_P2P_CONNECT_TIMEOUT_MS;
    let paused = false;
    let drainResolve = null;
    let drainReject = null;
    let yieldCounter = 0;

    const sess = {
      sessionId,
      opened: false,
      closed: false,
      onSdp: (signalKind, sdp) => sendSignal(signalKind, sdp),
      onIce: (candidate) => sendSignal("ice", candidate),
      onBackpressure: () => { paused = true; },
      onDrain: () => {
        paused = false;
        if (drainResolve) {
          const r = drainResolve;
          drainResolve = null;
          drainReject = null;
          r();
        }
      },
      onChunk: null,
      onText: null,
      onClose: null,
      onError: null,
    };
    cancelBridgeIdleDestroy();
    sessions.set(sessionId, sess);

    let openTimer = null;
    let rejectOpen = null;
    const openPromise = new Promise((resolve, reject) => {
      rejectOpen = reject;
      openTimer = setTimeout(() => {
        openTimer = null;
        cleanup();
        reject(new Error("p2p_connect_timeout"));
      }, waitMs);

      sess.onOpen = () => {
        if (openTimer) { clearTimeout(openTimer); openTimer = null; }
        sess.opened = true;
        resolve();
      };
      sess.onError = (err) => {
        if (openTimer) { clearTimeout(openTimer); openTimer = null; }
        if (drainReject) {
          const rej = drainReject;
          drainResolve = null;
          drainReject = null;
          rej(err || new Error("p2p_error"));
        }
        if (!sess.opened) reject(err);
      };
    });
    openPromise.catch(() => {});

    function cleanup() {
      if (sess.closed) return;
      sess.closed = true;
      if (openTimer) { clearTimeout(openTimer); openTimer = null; }
      if (drainReject) {
        const rej = drainReject;
        drainResolve = null;
        drainReject = null;
        rej(new Error("p2p_closed"));
      }
      sessions.delete(sessionId);
      if (sessions.size === 0) scheduleBridgeIdleDestroy();
      toBridge({ op: "closePeer", sessionId });
      if (!sess.opened && typeof rejectOpen === "function") {
        const rej = rejectOpen;
        rejectOpen = null;
        rej(new Error("p2p_closed"));
      }
      if (typeof sess.onClose === "function") {
        try { sess.onClose(); } catch {}
      }
    }

    async function waitDrain() {
      if (sess.closed) throw new Error("p2p_closed");
      if (paused) {
        await new Promise((resolve, reject) => {
          drainResolve = resolve;
          drainReject = reject;
        });
      } else if ((++yieldCounter & 3) === 0) {
        await new Promise((r) => setImmediate(r));
      }
    }

    toBridge({ op: "createPeer", sessionId, role, iceServers });

    return {
      handleRemoteSignal(signalKind, payload) {
        if (sess.closed) return;
        if (signalKind === "offer" || signalKind === "answer") {
          toBridge({ op: "setRemote", sessionId, sdp: payload });
        } else if (signalKind === "ice") {
          toBridge({ op: "addIce", sessionId, candidate: payload });
        }
      },
      waitOpen() {
        return openPromise;
      },
      /** 流式发送密文文件（64KiB 分片 + 背压控制 + 显式 file_ack 确认，杜绝提前 close 截断 SCTP 缓冲）。 */
      async sendFile(filePath, expectedHashCipher, onProgress) {
        const stat = fs.statSync(filePath);
        let ackResolve = null;
        let ackReject = null;
        const ackPromise = new Promise((resolve, reject) => {
          ackResolve = resolve;
          ackReject = reject;
        });

        const prevOnText = sess.onText;
        const prevOnClose = sess.onClose;
        const prevOnError = sess.onError;
        sess.onText = (txt) => {
          try {
            const m = JSON.parse(txt);
            if (m && m.kind === "file_ack") {
              if (Number(m.size) !== stat.size) {
                ackReject(new Error(`p2p_ack_size_mismatch:${m.size}/${stat.size}`));
              } else if (expectedHashCipher && m.hashCipher && m.hashCipher !== expectedHashCipher) {
                ackReject(new Error("p2p_ack_hash_mismatch"));
              } else {
                ackResolve(m);
              }
              return;
            }
          } catch {}
          if (prevOnText) prevOnText(txt);
        };
        sess.onClose = () => {
          ackReject(new Error("p2p_closed_before_ack"));
          if (prevOnClose) prevOnClose();
        };
        sess.onError = (err) => {
          ackReject(err || new Error("p2p_error_before_ack"));
          if (prevOnError) prevOnError(err);
        };

        toBridge({
          op: "sendChunk",
          sessionId,
          text: JSON.stringify({ kind: "file_begin", size: stat.size, hashCipher: expectedHashCipher || "" }),
        });

        const fd = fs.openSync(filePath, "r");
        const buf = Buffer.alloc(CHUNK_BYTES);
        let offset = 0;
        let ackTimer = null;
        try {
          while (offset < stat.size) {
            if (sess.closed) throw new Error("p2p_closed_during_send");
            await waitDrain();
            const toRead = Math.min(CHUNK_BYTES, stat.size - offset);
            const n = fs.readSync(fd, buf, 0, toRead, offset);
            if (n <= 0) break;
            const slice = Buffer.from(buf.subarray(0, n));
            toBridge({ op: "sendChunk", sessionId, data: slice });
            offset += n;
            if (typeof onProgress === "function") onProgress(offset, stat.size);
          }
          toBridge({ op: "sendChunk", sessionId, text: JSON.stringify({ kind: "file_end", size: stat.size }) });
          /* 关键：必须等对端写盘并回传 file_ack 才算发送完成，绝不抢在 SCTP 刷出前 close() */
          await Promise.race([
            ackPromise,
            new Promise((_, reject) => {
              ackTimer = setTimeout(() => reject(new Error("p2p_file_ack_timeout")), 45000);
            }),
          ]);
          return { ok: true, size: stat.size };
        } finally {
          if (ackTimer) clearTimeout(ackTimer);
          sess.onText = prevOnText;
          sess.onClose = prevOnClose;
          sess.onError = prevOnError;
          try { fs.closeSync(fd); } catch {}
        }
      },
      /** 流式接收密文文件并边收边算 SHA-256，落盘后立即回发 file_ack。 */
      receiveFile(outPath, onProgress) {
        return new Promise((resolve, reject) => {
          fs.mkdirSync(path.dirname(outPath), { recursive: true });
          const ws = fs.createWriteStream(outPath);
          const hash = crypto.createHash("sha256");
          let expectedSize = 0;
          let got = 0;
          let finished = false;

          const fail = (err) => {
            if (finished) return;
            finished = true;
            try { ws.destroy(); } catch {}
            reject(err);
          };

          sess.onText = (txt) => {
            try {
              const m = JSON.parse(txt);
              if (m.kind === "file_begin") expectedSize = Number(m.size) || 0;
              else if (m.kind === "file_end") {
                ws.end(() => {
                  if (finished) return;
                  finished = true;
                  const digest = hash.digest("hex");
                  /* 立刻向发送方回传 file_ack，确认全部密文已安全落盘 */
                  toBridge({
                    op: "sendChunk",
                    sessionId,
                    text: JSON.stringify({ kind: "file_ack", size: got, hashCipher: digest }),
                  });
                  resolve({ ok: true, size: got, hashCipher: digest });
                });
              }
            } catch {}
          };
          sess.onChunk = (chunk) => {
            if (finished) return;
            got += chunk.length;
            hash.update(chunk);
            ws.write(chunk);
            if (typeof onProgress === "function") onProgress(got, expectedSize);
          };
          sess.onError = fail;
          sess.onClose = () => {
            if (!finished) fail(new Error("p2p_closed_before_eof"));
          };
        });
      },
      isClosed() {
        return sess.closed;
      },
      sendText(text) {
        if (sess.closed) return false;
        return toBridge({ op: "sendChunk", sessionId, text: String(text) });
      },
      sendBinary(buf) {
        if (sess.closed) return false;
        const payload = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
        return toBridge({ op: "sendChunk", sessionId, data: payload });
      },
      waitDrain,
      setHandlers(handlers = {}) {
        if ("onText" in handlers) sess.onText = handlers.onText;
        if ("onChunk" in handlers) sess.onChunk = handlers.onChunk;
        if ("onClose" in handlers) sess.onClose = handlers.onClose;
        if ("onError" in handlers) sess.onError = handlers.onError;
      },
      close: cleanup,
    };
  }

  function shutdown() {
    cancelBridgeIdleDestroy();
    for (const [sid] of sessions) {
      toBridge({ op: "closePeer", sessionId: sid });
    }
    sessions.clear();
    try {
      if (bridgeWin && !bridgeWin.isDestroyed()) bridgeWin.destroy();
    } catch {}
    bridgeWin = null;
    bridgeReady = null;
  }

  return {
    warmUp: () => ensureBridge().catch(() => false),
    openSession,
    httpStreamPut,
    httpStreamGet,
    shutdown,
  };
}

module.exports = {
  CHUNK_BYTES,
  DEFAULT_P2P_CONNECT_TIMEOUT_MS,
  httpStreamPut,
  httpStreamGet,
  createP2pManager,
};
