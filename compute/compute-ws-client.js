"use strict";
/**
 * 零依赖 RFC 6455 WebSocket 客户端 + JSON HTTP 请求封装（纯 Node http/https/crypto）。
 * 兼容 Node 18+ 与 Electron 主进程，无需引入第三方 ws 依赖。
 */

const http = require("http");
const https = require("https");
const crypto = require("crypto");
const { EventEmitter } = require("events");

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

function encodeClientFrame(opcode, payloadBuf) {
  const payload = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(String(payloadBuf || ""), "utf8");
  const len = payload.length;
  const mask = crypto.randomBytes(4);
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 0x80 | len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  const masked = Buffer.alloc(len);
  for (let i = 0; i < len; i++) masked[i] = payload[i] ^ mask[i & 3];
  return Buffer.concat([header, mask, masked]);
}

function createWsFrameParser(onFrame) {
  let buf = Buffer.alloc(0);
  let fragOpcode = 0;
  let fragChunks = [];

  return function push(chunk) {
    buf = buf.length ? Buffer.concat([buf, chunk]) : Buffer.from(chunk);
    while (buf.length >= 2) {
      const b0 = buf[0];
      const b1 = buf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (buf.length < 4) return;
        payloadLen = buf.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (buf.length < 10) return;
        const bigLen = buf.readBigUInt64BE(2);
        if (bigLen > BigInt(64 * 1024 * 1024)) throw new Error("ws_frame_too_large");
        payloadLen = Number(bigLen);
        offset = 10;
      }

      const maskLen = masked ? 4 : 0;
      if (buf.length < offset + maskLen + payloadLen) return;

      let payload = buf.subarray(offset + maskLen, offset + maskLen + payloadLen);
      if (masked) {
        const maskKey = buf.subarray(offset, offset + 4);
        const unmasked = Buffer.alloc(payloadLen);
        for (let i = 0; i < payloadLen; i++) unmasked[i] = payload[i] ^ maskKey[i & 3];
        payload = unmasked;
      } else {
        payload = Buffer.from(payload);
      }
      buf = buf.subarray(offset + maskLen + payloadLen);

      /* 控制帧不参与分片拼接 */
      if (opcode >= 0x8) {
        onFrame(opcode, payload);
        continue;
      }
      if (opcode !== 0) {
        fragOpcode = opcode;
        fragChunks = [payload];
      } else {
        fragChunks.push(payload);
      }
      if (fin) {
        const full = fragChunks.length === 1 ? fragChunks[0] : Buffer.concat(fragChunks);
        const op = fragOpcode || 1;
        fragOpcode = 0;
        fragChunks = [];
        onFrame(op, full);
      }
    }
  };
}

class ComputeWsClient extends EventEmitter {
  constructor(opts) {
    super();
    this.url = String((opts && opts.url) || "");
    this.token = String((opts && opts.token) || "");
    this.autoReconnect = !opts || opts.autoReconnect !== false;
    this.socket = null;
    this.connected = false;
    this.closedByUser = false;
    this.reconnectTimer = null;
    this.pingTimer = null;
    this.backoffMs = 1000;
    this.lastActivityAt = 0;
    this.pongTimeoutMs = Number(opts && opts.pongTimeoutMs) || 55000;
  }

  connect() {
    if (!this.url) return;
    this.closedByUser = false;
    this._dial();
  }

  _dial() {
    if (this.closedByUser) return;
    this._clearTimers();
    let u;
    try {
      u = new URL(this.url);
    } catch (e) {
      this.emit("error", e);
      return;
    }
    const isSecure = u.protocol === "wss:" || u.protocol === "https:";
    const mod = isSecure ? https : http;
    const key = crypto.randomBytes(16).toString("base64");
    const expectedAccept = crypto.createHash("sha1").update(key + WS_GUID).digest("base64");

    const headers = {
      Connection: "Upgrade",
      Upgrade: "websocket",
      "Sec-WebSocket-Version": "13",
      "Sec-WebSocket-Key": key,
    };
    if (this.token) headers.Authorization = "Bearer " + this.token;

    const req = mod.request({
      hostname: u.hostname,
      port: u.port || (isSecure ? 443 : 80),
      path: u.pathname + u.search,
      method: "GET",
      headers,
      timeout: 15000,
    });

    req.on("upgrade", (res, socket, head) => {
      const accept = String(res.headers["sec-websocket-accept"] || "");
      if (accept !== expectedAccept) {
        try { socket.destroy(); } catch {}
        this._scheduleReconnect(new Error("ws_bad_accept"));
        return;
      }
      this.socket = socket;
      this.connected = true;
      this.backoffMs = 1000;
      this.lastActivityAt = Date.now();

      const parse = createWsFrameParser((opcode, payload) => {
        if (opcode === 0x1) {
          const text = payload.toString("utf8");
          try {
            const msg = JSON.parse(text);
            this.emit("message", msg);
          } catch {
            this.emit("text", text);
          }
        } else if (opcode === 0x9) {
          /* Ping -> Pong */
          try { socket.write(encodeClientFrame(0xA, payload)); } catch {}
        } else if (opcode === 0x8) {
          try { socket.end(); } catch {}
        }
      });

      socket.on("data", (chunk) => {
        this.lastActivityAt = Date.now();
        try { parse(chunk); } catch (e) {
          this.emit("error", e);
          try { socket.destroy(); } catch {}
        }
      });
      socket.on("error", (err) => this.emit("error", err));
      socket.on("close", () => {
        const was = this.connected;
        this.connected = false;
        this.socket = null;
        this._clearTimers();
        if (was) this.emit("close");
        if (!this.closedByUser && this.autoReconnect) this._scheduleReconnect();
      });

      this.pingTimer = setInterval(() => {
        if (this.connected && this.socket && !this.socket.destroyed) {
          if (this.pongTimeoutMs > 0 && this.lastActivityAt > 0 && Date.now() - this.lastActivityAt > this.pongTimeoutMs) {
            try { this.socket.destroy(new Error("ws_pong_timeout")); } catch {}
            return;
          }
          try { this.socket.write(encodeClientFrame(0x9, Buffer.alloc(0))); } catch {}
          this.sendJson({ type: "PING", ts: Date.now() });
        }
      }, 20000);
      if (this.pingTimer.unref) this.pingTimer.unref();

      this.emit("open");
      if (head && head.length) {
        try { parse(head); } catch {}
      }
    });

    req.on("response", (res) => {
      const chunks = [];
      res.on("data", (d) => chunks.push(d));
      res.on("end", () => {
        const err = new Error(`ws_http_${res.statusCode}: ${Buffer.concat(chunks).toString("utf8").slice(0, 200)}`);
        this.emit("error", err);
        if (!this.closedByUser && this.autoReconnect) this._scheduleReconnect();
      });
    });

    req.on("error", (err) => {
      this.emit("error", err);
      if (!this.closedByUser && this.autoReconnect) this._scheduleReconnect();
    });
    req.on("timeout", () => {
      req.destroy(new Error("ws_connect_timeout"));
    });
    req.end();
  }

  _clearTimers() {
    if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
  }

  _scheduleReconnect() {
    if (this.closedByUser || this.reconnectTimer) return;
    const wait = this.backoffMs;
    this.backoffMs = Math.min(30000, this.backoffMs * 2);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this._dial();
    }, wait);
    if (this.reconnectTimer.unref) this.reconnectTimer.unref();
  }

  sendJson(obj) {
    if (!this.connected || !this.socket || this.socket.destroyed) return false;
    try {
      this.socket.write(encodeClientFrame(0x1, Buffer.from(JSON.stringify(obj), "utf8")));
      return true;
    } catch {
      return false;
    }
  }

  close() {
    this.closedByUser = true;
    this.connected = false;
    this._clearTimers();
    if (this.socket) {
      try { this.socket.write(encodeClientFrame(0x8, Buffer.alloc(0))); } catch {}
      try { this.socket.destroy(); } catch {}
      this.socket = null;
    }
  }
}

/** 轻量 JSON HTTP 客户端（自动带 Bearer token）。 */
function httpJson(urlStr, opts) {
  const o = opts || {};
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const isSecure = u.protocol === "https:";
    const mod = isSecure ? https : http;
    const bodyBuf = o.body != null ? Buffer.from(JSON.stringify(o.body), "utf8") : null;
    const headers = Object.assign({ Accept: "application/json" }, o.headers || {});
    if (o.token) headers.Authorization = "Bearer " + o.token;
    if (bodyBuf) {
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = String(bodyBuf.length);
    }

    const req = mod.request(
      {
        hostname: u.hostname,
        port: u.port || (isSecure ? 443 : 80),
        path: u.pathname + u.search,
        method: o.method || (bodyBuf ? "POST" : "GET"),
        headers,
        timeout: Number(o.timeoutMs) || 30000,
      },
      (res) => {
        const chunks = [];
        res.on("data", (d) => chunks.push(d));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try { json = JSON.parse(text); } catch {}
          resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, json, text });
        });
      },
    );
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("http_timeout")));
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

module.exports = {
  ComputeWsClient,
  httpJson,
  encodeClientFrame,
  createWsFrameParser,
};
