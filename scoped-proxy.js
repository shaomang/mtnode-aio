"use strict";

/**
 * 定向作用域代理（零外部依赖）
 * -----------------------------------------------------------------------------
 * 仅服务于显式允许的作用域（当前允许 ["suno", "codex"]），严禁修改全局 HTTP_PROXY /
 * HTTPS_PROXY / ALL_PROXY 或 Electron session.defaultSession.setProxy(...)。
 *
 * 支持协议：
 *   - socks5:// / socks5h://  （RFC 1928 + RFC 1929 账密鉴权，域名强制 ATYP=0x03 远端 DNS 解析）
 *   - http:// / https://      （HTTPS 目标走 HTTP CONNECT 隧道；HTTP 目标走绝对 URI 转发）
 */

const net = require("net");
const tls = require("tls");
const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { Readable } = require("stream");
const { execFileSync } = require("child_process");

const ALLOWED_SCOPES = Object.freeze(["suno", "codex"]);
const DEFAULT_SCOPED_PROXY = Object.freeze({
  enabled: false,
  url: "",
  scopes: ["suno", "codex"],
});

const DEFAULT_TEST_URL = "https://www.google.com/generate_204";
const MAX_REDIRECTS = 5;

function parseProxyUrl(rawUrl) {
  const s = String(rawUrl == null ? "" : rawUrl).trim();
  if (!s) {
    return { ok: false, error: "代理地址为空" };
  }
  let u;
  try {
    u = new URL(s);
  } catch {
    return { ok: false, error: "代理地址格式无效，示例：socks5://127.0.0.1:8400 或 http://127.0.0.1:8400" };
  }
  const scheme = u.protocol.toLowerCase();
  let protocol = "";
  if (scheme === "socks5:" || scheme === "socks5h:") {
    protocol = "socks5";
  } else if (scheme === "http:" || scheme === "https:") {
    protocol = "http";
  } else {
    return {
      ok: false,
      error: `不支持的代理协议 "${scheme}"，仅支持 socks5://、socks5h://、http://、https://`,
    };
  }
  const host = String(u.hostname || "").replace(/^\[|\]$/g, "");
  if (!host) {
    return { ok: false, error: "代理地址缺少主机名" };
  }
  const defaultPort = scheme === "https:" ? 443 : scheme === "http:" ? 80 : 1080;
  const port = u.port ? Number(u.port) : defaultPort;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, error: `代理端口无效：${u.port}` };
  }
  let username = "";
  let password = "";
  try {
    username = u.username ? decodeURIComponent(u.username) : "";
    password = u.password ? decodeURIComponent(u.password) : "";
  } catch {
    username = u.username || "";
    password = u.password || "";
  }
  const authPart =
    username || password
      ? `${encodeURIComponent(username)}:${encodeURIComponent(password)}@`
      : "";
  const hostPart = host.includes(":") ? `[${host}]` : host;
  const normalized = `${scheme}//${authPart}${hostPart}:${port}`;
  return {
    ok: true,
    scheme,
    protocol,
    host,
    port,
    username,
    password,
    normalized,
  };
}

function maskProxyUrl(rawUrl) {
  const s = String(rawUrl == null ? "" : rawUrl).trim();
  if (!s) return "";
  const p = parseProxyUrl(s);
  if (!p.ok) return s;
  const hostPart = p.host.includes(":") ? `[${p.host}]` : p.host;
  const authPart = p.username || p.password ? "***:***@" : "";
  return `${p.scheme}//${authPart}${hostPart}:${p.port}`;
}

function normalizeScopedProxyConfig(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const enabled = !!src.enabled;
  const url = String(src.url == null ? "" : src.url).trim();
  let scopes;
  if (Array.isArray(src.scopes) && src.scopes.length > 0) {
    scopes = Array.from(
      new Set(
        src.scopes
          .map((x) => String(x || "").trim().toLowerCase())
          .filter((x) => ALLOWED_SCOPES.includes(x)),
      ),
    );
  } else {
    scopes = ["suno", "codex"];
  }
  if (!scopes.length) scopes = ["suno", "codex"];
  return { enabled, url, scopes };
}

function proxyForScope(config, scope) {
  const sc = String(scope || "").trim().toLowerCase();
  if (!sc || !ALLOWED_SCOPES.includes(sc)) return null;
  const cfg = normalizeScopedProxyConfig(config && config.scopedProxy);
  if (!cfg.enabled || !cfg.url) return null;
  if (!cfg.scopes.includes(sc)) return null;
  const parsed = parseProxyUrl(cfg.url);
  return parsed.ok ? parsed : null;
}

function makeAbortError(msg) {
  const err = new Error(msg || "请求已取消");
  err.name = "AbortError";
  return err;
}

function attachSocketCleanup(socket, timeoutMs, signal) {
  let done = false;
  let timer = null;
  const onAbort = () => {
    if (done) return;
    socket.destroy(makeAbortError("代理请求已取消"));
  };
  if (signal) {
    if (signal.aborted) {
      socket.destroy(makeAbortError("代理请求已取消"));
    } else {
      signal.addEventListener("abort", onAbort, { once: true });
    }
  }
  if (timeoutMs > 0) {
    timer = setTimeout(() => {
      if (done) return;
      socket.destroy(new Error(`代理连接超时（${timeoutMs}ms）`));
    }, timeoutMs);
    if (timer && typeof timer.unref === "function") timer.unref();
  }
  return () => {
    done = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (signal) signal.removeEventListener("abort", onAbort);
  };
}

function encodeSocks5Address(host) {
  const ipVer = net.isIP(host);
  if (ipVer === 4) {
    const parts = host.split(".").map((n) => Number(n) & 0xff);
    return Buffer.from([0x01, parts[0], parts[1], parts[2], parts[3]]);
  }
  if (ipVer === 6) {
    // Expand IPv6 literal to 16 bytes
    const buf = Buffer.alloc(17);
    buf[0] = 0x04;
    const sides = host.split("::");
    const left = sides[0] ? sides[0].split(":").filter(Boolean) : [];
    const right = sides.length > 1 && sides[1] ? sides[1].split(":").filter(Boolean) : [];
    const missing = 8 - (left.length + right.length);
    const full = left.concat(new Array(Math.max(0, missing)).fill("0"), right);
    for (let i = 0; i < 8; i++) {
      buf.writeUInt16BE(parseInt(full[i] || "0", 16) & 0xffff, 1 + i * 2);
    }
    return buf;
  }
  // Always use ATYP=0x03 (domain name) so DNS resolves remotely through the proxy.
  const hostBuf = Buffer.from(host, "utf8");
  if (hostBuf.length > 255) {
    throw new Error("目标域名过长（超过 SOCKS5 上限 255 字节）");
  }
  return Buffer.concat([Buffer.from([0x03, hostBuf.length]), hostBuf]);
}

function createByteReader(socket) {
  let buf = Buffer.alloc(0);
  let waitResolve = null;
  let waitReject = null;
  let waitNeed = 0;
  let ended = false;
  let endErr = null;

  function flush() {
    if (waitResolve && buf.length >= waitNeed) {
      const out = buf.subarray(0, waitNeed);
      buf = buf.subarray(waitNeed);
      const res = waitResolve;
      waitResolve = null;
      waitReject = null;
      waitNeed = 0;
      res(out);
    } else if (waitReject && ended) {
      const rej = waitReject;
      waitResolve = null;
      waitReject = null;
      waitNeed = 0;
      rej(endErr || new Error("代理连接已意外关闭"));
    }
  }

  const onData = (chunk) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : Buffer.from(chunk);
    flush();
  };
  const onEnd = () => {
    ended = true;
    endErr = new Error("代理连接已关闭");
    flush();
  };
  const onError = (err) => {
    ended = true;
    endErr = err;
    flush();
  };

  socket.on("data", onData);
  socket.on("end", onEnd);
  socket.on("close", onEnd);
  socket.on("error", onError);

  return {
    readExact(n) {
      if (buf.length >= n) {
        const out = buf.subarray(0, n);
        buf = buf.subarray(n);
        return Promise.resolve(out);
      }
      if (ended) {
        return Promise.reject(endErr || new Error("代理连接已关闭"));
      }
      return new Promise((resolve, reject) => {
        waitNeed = n;
        waitResolve = resolve;
        waitReject = reject;
      });
    },
    readUntilHeaderEnd(maxBytes = 16384) {
      const marker = Buffer.from("\r\n\r\n");
      const check = () => {
        const idx = buf.indexOf(marker);
        if (idx !== -1) {
          const head = buf.subarray(0, idx + 4);
          buf = buf.subarray(idx + 4);
          return head;
        }
        if (buf.length > maxBytes) {
          throw new Error("代理响应头过长");
        }
        return null;
      };
      const immediate = check();
      if (immediate) return Promise.resolve(immediate);
      if (ended) return Promise.reject(endErr || new Error("代理连接在响应头完成前关闭"));
      return new Promise((resolve, reject) => {
        const step = () => {
          try {
            const h = check();
            if (h) {
              cleanup();
              resolve(h);
              return;
            }
            if (ended) {
              cleanup();
              reject(endErr || new Error("代理连接在响应头完成前关闭"));
            }
          } catch (e) {
            cleanup();
            reject(e);
          }
        };
        const cleanup = () => {
          socket.removeListener("data", step);
          socket.removeListener("end", step);
          socket.removeListener("close", step);
          socket.removeListener("error", step);
        };
        socket.on("data", step);
        socket.on("end", step);
        socket.on("close", step);
        socket.on("error", step);
      });
    },
    detach() {
      socket.removeListener("data", onData);
      socket.removeListener("end", onEnd);
      socket.removeListener("close", onEnd);
      socket.removeListener("error", onError);
      const leftover = buf;
      buf = Buffer.alloc(0);
      return leftover;
    },
  };
}

function connectRawTcp(host, port, useTls, timeoutMs, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(makeAbortError("代理请求已取消"));
      return;
    }
    const socket = useTls
      ? tls.connect({ host, port, servername: host })
      : net.connect({ host, port });
    const cleanup = attachSocketCleanup(socket, timeoutMs, signal);
    const onOk = () => {
      socket.removeListener("error", onErr);
      cleanup();
      resolve(socket);
    };
    const onErr = (err) => {
      socket.removeListener(useTls ? "secureConnect" : "connect", onOk);
      cleanup();
      reject(err);
    };
    socket.once(useTls ? "secureConnect" : "connect", onOk);
    socket.once("error", onErr);
  });
}

function socks5ReplyMessage(rep) {
  switch (rep) {
    case 0x01: return "SOCKS5 一般性服务器错误";
    case 0x02: return "SOCKS5 规则禁止连接";
    case 0x03: return "SOCKS5 网络不可达";
    case 0x04: return "SOCKS5 主机不可达";
    case 0x05: return "SOCKS5 连接被目标拒绝";
    case 0x06: return "SOCKS5 TTL 超时";
    case 0x07: return "SOCKS5 不支持的命令";
    case 0x08: return "SOCKS5 不支持的地址类型";
    default: return `SOCKS5 连接失败（REP=0x${Number(rep).toString(16)}）`;
  }
}

async function openSocks5Tunnel(proxy, targetHost, targetPort, timeoutMs = 15000, signal) {
  const socket = await connectRawTcp(proxy.host, proxy.port, false, timeoutMs, signal);
  const cleanup = attachSocketCleanup(socket, timeoutMs, signal);
  const reader = createByteReader(socket);
  try {
    const hasAuth = !!(proxy.username || proxy.password);
    const greet = hasAuth
      ? Buffer.from([0x05, 0x02, 0x00, 0x02])
      : Buffer.from([0x05, 0x01, 0x00]);
    socket.write(greet);

    const methodResp = await reader.readExact(2);
    if (methodResp[0] !== 0x05) {
      throw new Error(`SOCKS5 协议版本异常：0x${methodResp[0].toString(16)}`);
    }
    const chosen = methodResp[1];
    if (chosen === 0xff) {
      throw new Error("SOCKS5 代理拒绝所有认证方式");
    }
    if (chosen === 0x02) {
      const uBuf = Buffer.from(proxy.username || "", "utf8");
      const pBuf = Buffer.from(proxy.password || "", "utf8");
      if (uBuf.length > 255 || pBuf.length > 255) {
        throw new Error("SOCKS5 用户名或密码过长");
      }
      const authReq = Buffer.concat([
        Buffer.from([0x01, uBuf.length]),
        uBuf,
        Buffer.from([pBuf.length]),
        pBuf,
      ]);
      socket.write(authReq);
      const authResp = await reader.readExact(2);
      if (authResp[1] !== 0x00) {
        throw new Error("SOCKS5 用户名或密码认证失败");
      }
    } else if (chosen !== 0x00) {
      throw new Error(`SOCKS5 选择了不支持的认证方式：0x${chosen.toString(16)}`);
    }

    const addrBuf = encodeSocks5Address(targetHost);
    const portBuf = Buffer.alloc(2);
    portBuf.writeUInt16BE(targetPort, 0);
    socket.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00]), addrBuf, portBuf]));

    const head = await reader.readExact(4);
    if (head[0] !== 0x05) {
      throw new Error("SOCKS5 CONNECT 响应版本异常");
    }
    if (head[1] !== 0x00) {
      throw new Error(socks5ReplyMessage(head[1]));
    }
    const atyp = head[3];
    if (atyp === 0x01) {
      await reader.readExact(4 + 2);
    } else if (atyp === 0x04) {
      await reader.readExact(16 + 2);
    } else if (atyp === 0x03) {
      const lenBuf = await reader.readExact(1);
      await reader.readExact(lenBuf[0] + 2);
    } else {
      throw new Error(`SOCKS5 响应地址类型异常：0x${atyp.toString(16)}`);
    }

    const leftover = reader.detach();
    if (leftover && leftover.length) {
      socket.unshift(leftover);
    }
    cleanup();
    return socket;
  } catch (err) {
    reader.detach();
    cleanup();
    try { socket.destroy(); } catch {}
    throw err;
  }
}

async function openHttpConnectTunnel(proxy, targetHost, targetPort, timeoutMs = 15000, signal) {
  const useTls = proxy.scheme === "https:";
  const socket = await connectRawTcp(proxy.host, proxy.port, useTls, timeoutMs, signal);
  const cleanup = attachSocketCleanup(socket, timeoutMs, signal);
  const reader = createByteReader(socket);
  try {
    const authority = targetHost.includes(":") ? `[${targetHost}]:${targetPort}` : `${targetHost}:${targetPort}`;
    const lines = [
      `CONNECT ${authority} HTTP/1.1`,
      `Host: ${authority}`,
      "Proxy-Connection: keep-alive",
    ];
    if (proxy.username || proxy.password) {
      const cred = Buffer.from(`${proxy.username || ""}:${proxy.password || ""}`, "utf8").toString("base64");
      lines.push(`Proxy-Authorization: Basic ${cred}`);
    }
    lines.push("", "");
    socket.write(lines.join("\r\n"));

    const headBuf = await reader.readUntilHeaderEnd();
    const headStr = headBuf.toString("latin1");
    const statusLine = headStr.split("\r\n")[0] || "";
    const m = /^HTTP\/\d+\.\d+\s+(\d+)/i.exec(statusLine);
    const code = m ? Number(m[1]) : 0;
    if (code < 200 || code >= 300) {
      throw new Error(`HTTP 代理 CONNECT 失败：${statusLine || "未知响应"}`);
    }

    const leftover = reader.detach();
    if (leftover && leftover.length) {
      socket.unshift(leftover);
    }
    cleanup();
    return socket;
  } catch (err) {
    reader.detach();
    cleanup();
    try { socket.destroy(); } catch {}
    throw err;
  }
}

async function openTunnel(proxy, targetHost, targetPort, timeoutMs = 15000, signal) {
  if (proxy.protocol === "socks5") {
    return openSocks5Tunnel(proxy, targetHost, targetPort, timeoutMs, signal);
  }
  return openHttpConnectTunnel(proxy, targetHost, targetPort, timeoutMs, signal);
}

function toHeadersObj(raw) {
  const out = {};
  if (!raw) return out;
  if (typeof Headers !== "undefined" && raw instanceof Headers) {
    raw.forEach((v, k) => { out[k] = v; });
    return out;
  }
  if (Array.isArray(raw)) {
    for (const pair of raw) {
      if (pair && pair.length >= 2) out[String(pair[0])] = String(pair[1]);
    }
    return out;
  }
  if (typeof raw === "object") {
    for (const [k, v] of Object.entries(raw)) {
      if (v !== undefined && v !== null) out[k] = String(v);
    }
  }
  return out;
}

function hasHeaderCaseInsensitive(headers, name) {
  const low = name.toLowerCase();
  return Object.keys(headers).some((k) => k.toLowerCase() === low);
}

function deleteHeaderCaseInsensitive(headers, name) {
  const low = name.toLowerCase();
  for (const k of Object.keys(headers)) {
    if (k.toLowerCase() === low) delete headers[k];
  }
}

function wrapNodeHeaders(nodeHeaders) {
  const h = new Headers();
  for (const [k, v] of Object.entries(nodeHeaders || {})) {
    if (Array.isArray(v)) {
      for (const item of v) h.append(k, String(item));
    } else if (v !== undefined && v !== null) {
      h.set(k, String(v));
    }
  }
  return h;
}

function maybeDecompressStream(res) {
  const enc = String((res.headers && res.headers["content-encoding"]) || "").trim().toLowerCase();
  if (!enc || enc === "identity") return res;
  if (enc === "gzip" || enc === "x-gzip") return res.pipe(zlib.createGunzip());
  if (enc === "deflate") return res.pipe(zlib.createInflate());
  if (enc === "br" && typeof zlib.createBrotliDecompress === "function") {
    return res.pipe(zlib.createBrotliDecompress());
  }
  return res;
}

function normalizeRequestBody(body) {
  if (body == null) return null;
  if (Buffer.isBuffer(body)) return body;
  if (typeof body === "string") return Buffer.from(body, "utf8");
  if (body instanceof URLSearchParams) return Buffer.from(body.toString(), "utf8");
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  if (ArrayBuffer.isView(body)) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  return Buffer.from(String(body), "utf8");
}

function singleProxiedHttpRequest(proxy, targetUrl, opts) {
  return new Promise((resolve, reject) => {
    const u = new URL(targetUrl);
    const isHttps = u.protocol === "https:";
    const targetHost = u.hostname.replace(/^\[|\]$/g, "");
    const targetPort = u.port ? Number(u.port) : isHttps ? 443 : 80;
    const method = String((opts && opts.method) || "GET").toUpperCase();
    const signal = opts && opts.signal;
    const timeoutMs = Number(opts && opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 60000;
    const headers = toHeadersObj(opts && opts.headers);
    const bodyBuf = normalizeRequestBody(opts && opts.body);

    if (bodyBuf && !hasHeaderCaseInsensitive(headers, "content-length")) {
      headers["Content-Length"] = String(bodyBuf.length);
    }
    if (!hasHeaderCaseInsensitive(headers, "host")) {
      headers["Host"] = u.host;
    }
    if (!hasHeaderCaseInsensitive(headers, "connection")) {
      headers["Connection"] = "close";
    }

    if (signal && signal.aborted) {
      reject(makeAbortError("请求已取消"));
      return;
    }

    let settled = false;
    let activeReq = null;
    let activeSocket = null;
    let timer = null;

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (signal) signal.removeEventListener("abort", onAbort);
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      try { if (activeReq) activeReq.destroy(); } catch {}
      try { if (activeSocket) activeSocket.destroy(); } catch {}
      reject(err);
    };

    const onAbort = () => fail(makeAbortError("请求已取消"));
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
    if (timeoutMs > 0) {
      timer = setTimeout(() => fail(new Error(`代理请求超时（${timeoutMs}ms）`)), timeoutMs);
      if (timer && typeof timer.unref === "function") timer.unref();
    }

    // Plain http:// over an HTTP proxy uses absolute-URI proxy forwarding (no CONNECT required).
    if (!isHttps && proxy.protocol === "http") {
      if (proxy.username || proxy.password) {
        const cred = Buffer.from(`${proxy.username || ""}:${proxy.password || ""}`, "utf8").toString("base64");
        headers["Proxy-Authorization"] = `Basic ${cred}`;
      }
      const mod = proxy.scheme === "https:" ? https : http;
      const req = mod.request(
        {
          hostname: proxy.host,
          port: proxy.port,
          method,
          path: u.toString(),
          headers,
        },
        (res) => {
          if (settled) {
            res.resume();
            return;
          }
          settled = true;
          cleanup();
          resolve({ res, url: u.toString() });
        },
      );
      activeReq = req;
      req.on("error", fail);
      if (bodyBuf) req.write(bodyBuf);
      req.end();
      return;
    }

    // HTTPS target (or any target over SOCKS5): open tunnel first.
    openTunnel(proxy, targetHost, targetPort, timeoutMs, signal)
      .then((tunnelSocket) => {
        if (settled) {
          tunnelSocket.destroy();
          return;
        }
        activeSocket = tunnelSocket;
        const transportSocket = isHttps
          ? tls.connect({
              socket: tunnelSocket,
              servername: net.isIP(targetHost) ? undefined : targetHost,
            })
          : tunnelSocket;
        activeSocket = transportSocket;

        const mod = isHttps ? https : http;
        const reqPath = (u.pathname || "/") + (u.search || "");
        const customAgent = new mod.Agent({ keepAlive: false });
        customAgent.createConnection = () => transportSocket;
        const req = mod.request(
          {
            method,
            path: reqPath,
            hostname: targetHost,
            port: targetPort,
            headers,
            agent: customAgent,
          },
          (res) => {
            if (settled) {
              res.resume();
              return;
            }
            settled = true;
            cleanup();
            resolve({ res, url: u.toString() });
          },
        );
        activeReq = req;
        req.on("error", fail);
        transportSocket.on("error", fail);
        if (bodyBuf) req.write(bodyBuf);
        req.end();
      })
      .catch(fail);
  });
}

async function openProxiedStream(proxy, targetUrl, opts = {}) {
  const maxRedirects = opts.maxRedirects !== undefined ? Number(opts.maxRedirects) : MAX_REDIRECTS;
  let currentUrl = String(targetUrl);
  let method = String(opts.method || "GET").toUpperCase();
  let body = opts.body;
  let headers = toHeadersObj(opts.headers);
  const initialOrigin = new URL(currentUrl).origin;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const { res, url } = await singleProxiedHttpRequest(proxy, currentUrl, {
      method,
      headers,
      body,
      signal: opts.signal,
      timeoutMs: opts.timeoutMs,
    });
    const status = Number(res.statusCode) || 0;
    const loc = res.headers && res.headers.location;
    const isRedirect =
      (status === 301 || status === 302 || status === 303 || status === 307 || status === 308) &&
      typeof loc === "string" &&
      loc.length > 0 &&
      opts.redirect !== "manual";

    if (!isRedirect) {
      return { res, url };
    }
    res.resume();
    if (hop >= maxRedirects) {
      throw new Error(`代理请求重定向次数超过上限（${maxRedirects}）`);
    }
    const nextUrl = new URL(loc, url).toString();
    const nextOrigin = new URL(nextUrl).origin;
    if (nextOrigin !== initialOrigin) {
      deleteHeaderCaseInsensitive(headers, "authorization");
      deleteHeaderCaseInsensitive(headers, "cookie");
    }
    deleteHeaderCaseInsensitive(headers, "host");
    if (status === 303 || ((status === 301 || status === 302) && method !== "GET" && method !== "HEAD")) {
      method = "GET";
      body = null;
      deleteHeaderCaseInsensitive(headers, "content-length");
      deleteHeaderCaseInsensitive(headers, "content-type");
    }
    currentUrl = nextUrl;
  }
  throw new Error("代理请求重定向异常");
}

function readStreamToBuffer(stream) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    stream.on("data", (c) => chunks.push(c));
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", reject);
  });
}

async function scopedRequest(proxy, targetUrl, opts = {}) {
  const { res, url } = await openProxiedStream(proxy, targetUrl, opts);
  const status = Number(res.statusCode) || 0;
  const statusText = String(res.statusMessage || "");
  const headers = wrapNodeHeaders(res.headers);
  const decodedStream = maybeDecompressStream(res);
  let consumed = false;
  let bodyBufPromise = null;

  const bufferOnce = () => {
    if (!bodyBufPromise) {
      consumed = true;
      bodyBufPromise = readStreamToBuffer(decodedStream);
    }
    return bodyBufPromise;
  };

  let webBody = null;
  const getWebBody = () => {
    if (webBody) return webBody;
    if (consumed) return null;
    if (typeof Readable.toWeb === "function") {
      webBody = Readable.toWeb(decodedStream);
    }
    return webBody;
  };

  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    url,
    headers,
    get body() {
      return getWebBody();
    },
    get bodyUsed() {
      return consumed;
    },
    async arrayBuffer() {
      const b = await bufferOnce();
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    },
    async text() {
      const b = await bufferOnce();
      return b.toString("utf8");
    },
    async json() {
      const t = await this.text();
      return JSON.parse(t);
    },
    _nodeStream: decodedStream,
  };
}

function scopedFetch(proxy) {
  if (!proxy) {
    return globalThis.fetch;
  }
  return function proxiedFetch(input, init) {
    const targetUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const opts = Object.assign({}, init || {});
    return scopedRequest(proxy, targetUrl, opts);
  };
}

async function scopedDownloadToFile(proxy, targetUrl, destPath, opts = {}) {
  const dir = path.dirname(destPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${destPath}.tmp.${process.pid}.${Date.now()}`;
  const onProgress = typeof opts.onProgress === "function" ? opts.onProgress : null;
  let totalBytes = 0;
  let downloaded = 0;

  try {
    if (!proxy) {
      const res = await globalThis.fetch(targetUrl, {
        method: "GET",
        headers: opts.headers,
        signal: opts.signal,
      });
      if (!res.ok) {
        throw new Error(`下载失败 HTTP ${res.status}`);
      }
      totalBytes = Number(res.headers.get("content-length")) || 0;
      const ws = fs.createWriteStream(tmpPath);
      const nodeStream = res.body && typeof Readable.fromWeb === "function"
        ? Readable.fromWeb(res.body)
        : Readable.from(Buffer.from(await res.arrayBuffer()));
      await new Promise((resolve, reject) => {
        nodeStream.on("data", (chunk) => {
          downloaded += chunk.length;
          if (onProgress) onProgress({ downloaded, total: totalBytes });
        });
        nodeStream.on("error", reject);
        ws.on("error", reject);
        ws.on("finish", resolve);
        nodeStream.pipe(ws);
      });
    } else {
      const { res } = await openProxiedStream(proxy, targetUrl, {
        method: "GET",
        headers: opts.headers,
        signal: opts.signal,
        timeoutMs: opts.timeoutMs || 180000,
      });
      const status = Number(res.statusCode) || 0;
      if (status < 200 || status >= 300) {
        res.resume();
        throw new Error(`代理下载失败 HTTP ${status}`);
      }
      totalBytes = Number(res.headers["content-length"]) || 0;
      const src = maybeDecompressStream(res);
      const ws = fs.createWriteStream(tmpPath);
      await new Promise((resolve, reject) => {
        src.on("data", (chunk) => {
          downloaded += chunk.length;
          if (onProgress) onProgress({ downloaded, total: totalBytes });
        });
        src.on("error", reject);
        ws.on("error", reject);
        ws.on("finish", resolve);
        src.pipe(ws);
      });
    }
    fs.renameSync(tmpPath, destPath);
    return { ok: true, path: destPath, bytes: downloaded };
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}

async function scopedPipeToRes(proxy, targetUrl, reqHeaders, serverRes, opts = {}) {
  const fwdHeaders = {};
  if (reqHeaders && reqHeaders.range) fwdHeaders["Range"] = String(reqHeaders.range);
  if (reqHeaders && reqHeaders["if-range"]) fwdHeaders["If-Range"] = String(reqHeaders["if-range"]);
  if (opts.headers) Object.assign(fwdHeaders, toHeadersObj(opts.headers));
  // Request uncompressed stream so Content-Length / Content-Range stay byte-accurate for Range requests.
  if (!hasHeaderCaseInsensitive(fwdHeaders, "accept-encoding")) {
    fwdHeaders["Accept-Encoding"] = "identity";
  }

  const ac = new AbortController();
  const onClientClose = () => ac.abort();
  if (serverRes && typeof serverRes.once === "function") {
    serverRes.once("close", onClientClose);
  }

  const passHeaderKeys = [
    "content-type",
    "content-length",
    "content-range",
    "accept-ranges",
    "cache-control",
    "etag",
    "last-modified",
  ];

  try {
    if (!proxy) {
      const res = await globalThis.fetch(targetUrl, {
        method: opts.method || "GET",
        headers: fwdHeaders,
        signal: ac.signal,
      });
      const outHeaders = {};
      for (const k of passHeaderKeys) {
        const v = res.headers.get(k);
        if (v) outHeaders[k] = v;
      }
      if (!outHeaders["accept-ranges"]) outHeaders["accept-ranges"] = "bytes";
      serverRes.writeHead(res.status, outHeaders);
      if (opts.method === "HEAD" || !res.body) {
        serverRes.end();
        return;
      }
      const nodeStream = Readable.fromWeb(res.body);
      nodeStream.on("error", () => { try { serverRes.end(); } catch {} });
      nodeStream.pipe(serverRes);
      await new Promise((resolve) => {
        serverRes.once("finish", resolve);
        serverRes.once("close", resolve);
      });
      return;
    }

    const { res } = await openProxiedStream(proxy, targetUrl, {
      method: opts.method || "GET",
      headers: fwdHeaders,
      signal: ac.signal,
      timeoutMs: opts.timeoutMs || 60000,
    });
    const outHeaders = {};
    for (const k of passHeaderKeys) {
      const v = res.headers && res.headers[k];
      if (v) outHeaders[k] = v;
    }
    if (!outHeaders["accept-ranges"]) outHeaders["accept-ranges"] = "bytes";
    serverRes.writeHead(Number(res.statusCode) || 502, outHeaders);
    if (opts.method === "HEAD") {
      res.resume();
      serverRes.end();
      return;
    }
    res.on("error", () => { try { serverRes.end(); } catch {} });
    res.pipe(serverRes);
    await new Promise((resolve) => {
      serverRes.once("finish", resolve);
      serverRes.once("close", resolve);
    });
  } catch (err) {
    if (!serverRes.headersSent) {
      serverRes.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
      serverRes.end(String((err && err.message) || "Proxy preview error"));
    } else {
      try { serverRes.end(); } catch {}
    }
  } finally {
    if (serverRes && typeof serverRes.removeListener === "function") {
      serverRes.removeListener("close", onClientClose);
    }
  }
}

async function testProxy(proxyInput, targetUrl, timeoutMs = 10000) {
  const urlToTest = String(targetUrl || DEFAULT_TEST_URL).trim() || DEFAULT_TEST_URL;
  let parsed = null;
  if (typeof proxyInput === "string") {
    parsed = parseProxyUrl(proxyInput);
  } else if (proxyInput && typeof proxyInput === "object" && proxyInput.ok && proxyInput.host) {
    parsed = proxyInput;
  } else if (proxyInput && typeof proxyInput === "object" && proxyInput.url) {
    parsed = parseProxyUrl(proxyInput.url);
  } else {
    parsed = { ok: false, error: "未提供代理地址" };
  }
  if (!parsed.ok) {
    return {
      ok: false,
      status: 0,
      ms: 0,
      targetUrl: urlToTest,
      maskedUrl: "",
      protocol: "",
      error: parsed.error || "代理地址无效",
    };
  }
  const maskedUrl = maskProxyUrl(parsed.normalized);
  const t0 = Date.now();
  try {
    const res = await scopedRequest(parsed, urlToTest, {
      method: "GET",
      headers: {
        "User-Agent": "MTNode-ProxyCheck/1.0",
        Accept: "*/*",
      },
      timeoutMs,
    });
    // Consume body briefly so sockets close cleanly.
    try { await res.text(); } catch {}
    const ms = Date.now() - t0;
    return {
      ok: res.status >= 200 && res.status < 400,
      status: res.status,
      ms,
      targetUrl: urlToTest,
      maskedUrl,
      protocol: parsed.protocol,
      error: res.status >= 200 && res.status < 400 ? "" : `目标返回 HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      ms: Date.now() - t0,
      targetUrl: urlToTest,
      maskedUrl,
      protocol: parsed.protocol,
      error: String((err && err.message) || err || "代理连接失败"),
    };
  }
}

function detectSystemProxy() {
  const candidates = [];
  const seen = new Set();
  const push = (raw, source) => {
    const p = parseProxyUrl(raw);
    if (p.ok && !seen.has(p.normalized)) {
      seen.add(p.normalized);
      candidates.push({ url: p.normalized, maskedUrl: maskProxyUrl(p.normalized), protocol: p.protocol, source });
    }
  };

  // Read-only env hints (never mutate env).
  for (const key of ["ALL_PROXY", "HTTPS_PROXY", "HTTP_PROXY", "all_proxy", "https_proxy", "http_proxy"]) {
    const val = String(process.env[key] || "").trim();
    if (val) push(val, `env:${key}`);
  }

  // Read-only Windows Internet Settings registry query (works even when ProxyEnable=0 for TUN users).
  if (process.platform === "win32") {
    try {
      const out = execFileSync(
        "reg",
        ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"],
        { encoding: "utf8", timeout: 3000, windowsHide: true },
      );
      let proxyServer = "";
      let proxyEnable = 0;
      for (const line of out.split(/\r?\n/)) {
        const mEnable = /^\s*ProxyEnable\s+REG_\w+\s+(\S+)/i.exec(line);
        if (mEnable) proxyEnable = parseInt(mEnable[1], 16) || parseInt(mEnable[1], 10) || 0;
        const mServer = /^\s*ProxyServer\s+REG_\w+\s+(.+?)\s*$/i.exec(line);
        if (mServer) proxyServer = mServer[1].trim();
      }
      if (proxyServer) {
        const src = proxyEnable ? "windows-registry" : "windows-registry-inactive";
        if (proxyServer.includes("=")) {
          for (const part of proxyServer.split(";")) {
            const eq = part.indexOf("=");
            if (eq === -1) continue;
            const k = part.slice(0, eq).trim().toLowerCase();
            const v = part.slice(eq + 1).trim();
            if (!v) continue;
            if (k === "socks") push(v.includes("://") ? v : `socks5://${v}`, src);
            else if (k === "https" || k === "http") push(v.includes("://") ? v : `http://${v}`, src);
          }
        } else if (proxyServer.includes("://")) {
          push(proxyServer, src);
        } else {
          // Mixed ports (e.g. Clash/Mihomo/v2rayN on 127.0.0.1:8400) often support both HTTP and SOCKS5.
          push(`socks5://${proxyServer}`, src);
          push(`http://${proxyServer}`, src);
        }
      }
    } catch {
      /* ignore registry query errors */
    }
  }

  return {
    candidates,
    primary: candidates.length ? candidates[0].url : "",
  };
}

function tcpProbeLocalPort(host, port, timeoutMs = 200) {
  return new Promise((resolve) => {
    let settled = false;
    const sock = net.connect({ host, port });
    const done = (ok) => {
      if (settled) return;
      settled = true;
      try { sock.destroy(); } catch {}
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    if (timer && typeof timer.unref === "function") timer.unref();
    sock.once("connect", () => {
      clearTimeout(timer);
      done(true);
    });
    sock.once("error", () => {
      clearTimeout(timer);
      done(false);
    });
  });
}

async function detectActiveLocalProxies(timeoutMs = 200) {
  const sys = detectSystemProxy();
  const candidates = [];
  const seen = new Set();
  const add = (raw, source) => {
    const p = parseProxyUrl(raw);
    if (p.ok && !seen.has(p.normalized)) {
      seen.add(p.normalized);
      candidates.push({
        url: p.normalized,
        maskedUrl: maskProxyUrl(p.normalized),
        protocol: p.protocol,
        host: p.host,
        port: p.port,
        source,
      });
    }
  };

  for (const c of sys.candidates) add(c.url, c.source);
  for (const port of [7890, 7891, 7897, 1082, 10808, 10809, 1080]) {
    add(`socks5://127.0.0.1:${port}`, "local-port-scan");
    add(`http://127.0.0.1:${port}`, "local-port-scan");
  }

  // Probe unique host:port pairs once in parallel (read-only TCP connect, no external traffic).
  const hostPortKeys = Array.from(new Set(candidates.map((c) => `${c.host}:${c.port}`)));
  const aliveMap = new Map();
  await Promise.all(
    hostPortKeys.map(async (hp) => {
      const idx = hp.lastIndexOf(":");
      const h = hp.slice(0, idx);
      const p = Number(hp.slice(idx + 1));
      const alive = await tcpProbeLocalPort(h, p, timeoutMs);
      aliveMap.set(hp, alive);
    }),
  );

  const active = [];
  const inactive = [];
  for (const c of candidates) {
    const entry = {
      url: c.url,
      maskedUrl: c.maskedUrl,
      protocol: c.protocol,
      source: c.source,
      active: !!aliveMap.get(`${c.host}:${c.port}`),
    };
    if (entry.active) active.push(entry);
    else if (c.source !== "local-port-scan") inactive.push(entry);
  }
  const ordered = active.concat(inactive);
  return {
    candidates: ordered,
    activeCount: active.length,
    primary: ordered.length ? ordered[0].url : "",
  };
}

module.exports = {
  ALLOWED_SCOPES,
  DEFAULT_SCOPED_PROXY,
  DEFAULT_TEST_URL,
  parseProxyUrl,
  maskProxyUrl,
  normalizeScopedProxyConfig,
  proxyForScope,
  openSocks5Tunnel,
  openHttpConnectTunnel,
  openTunnel,
  scopedRequest,
  scopedFetch,
  scopedDownloadToFile,
  scopedPipeToRes,
  testProxy,
  detectSystemProxy,
  detectActiveLocalProxies,
};
