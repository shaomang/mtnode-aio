"use strict";

/**
 * 远程 Streamable HTTP MCP 公共核心（零外部依赖）
 * -----------------------------------------------------------------------------
 * 统一封装供可灵、LibTV、RunningHub、Vidu、即梦远程 MCP 等平台复用的底层能力：
 *   1. AES-256-GCM 凭据加密存储（%APPDATA%\pipeline-console，明文 token 不出主进程）；
 *   2. 本地任务台账（断点续联列出最近提交的任务）；
 *   3. 真流式文件上传（streamUploadMultipart / streamUploadPut，消除大文件 readFileSync 内存峰值）；
 *   4. OAuth 2.1（RFC 9728 / RFC 8414 / RFC 7591 DCR / RFC 7636 PKCE S256 / RFC 8252 回环）；
 *   5. Streamable HTTP MCP 客户端（JSON/SSE 解析、Mcp-Session-Id、401 刷新、404 重建、分页 tools/list）。
 *
 * 鉴权模式 authMode（可按 provider 动态决定）：
 *   - "oauth21"         : OAuth 2.1（Authorization: Bearer <oauthToken>）
 *   - "bearer"          : 静态 API Key（Authorization: Bearer <apiKey>）
 *   - "token"           : Vidu 等规范（Authorization: Token <apiKey>）
 *   - "oauth21_or_bearer": 有 apiKey 走 Bearer，否则走 OAuth 2.1
 */

const fs = require("fs");
const path = require("path");
const http = require("http");
const https = require("https");
const crypto = require("crypto");

const MCP_PROTOCOL_VERSION = "2025-03-26";
const CAP_CACHE_TTL_MS = 10 * 60 * 1000;
const REFRESH_SKEW_MS = 120 * 1000;
const DEFAULT_MAX_TASK_HISTORY = 50;

function endpointOriginKey(endpoint) {
  try {
    const u = new URL(String(endpoint || ""));
    return u.origin.toLowerCase();
  } catch {
    return String(endpoint || "").toLowerCase();
  }
}

function atomicWrite(file, content, enc) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = file + ".tmp." + process.pid + "." + Date.now();
  fs.writeFileSync(tmp, content, enc || "utf8");
  fs.renameSync(tmp, file);
}

function readJsonSafe(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function base64url(buf) {
  return Buffer.from(buf)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function uuidv7() {
  const now = BigInt(Date.now());
  const bytes = crypto.randomBytes(16);
  bytes[0] = Number((now >> 40n) & 0xffn);
  bytes[1] = Number((now >> 32n) & 0xffn);
  bytes[2] = Number((now >> 24n) & 0xffn);
  bytes[3] = Number((now >> 16n) & 0xffn);
  bytes[4] = Number((now >> 8n) & 0xffn);
  bytes[5] = Number(now & 0xffn);
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const h = bytes.toString("hex");
  return (
    h.slice(0, 8) +
    "-" +
    h.slice(8, 12) +
    "-" +
    h.slice(12, 16) +
    "-" +
    h.slice(16, 20) +
    "-" +
    h.slice(20)
  );
}

function escapeHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function parseWwwAuthenticate(headerVal) {
  const out = {};
  const s = String(headerVal || "");
  const re = /([a-z_]+)\s*=\s*(?:"([^"]*)"|([^\s,]+))/gi;
  let m;
  while ((m = re.exec(s)) !== null) {
    out[m[1].toLowerCase()] = m[2] !== undefined ? m[2] : m[3];
  }
  return out;
}

function parseSseFrames(text, targetId) {
  const raw = String(text || "").replace(/\r\n/g, "\n");
  const blocks = raw.split(/\n\n+/);
  let lastParsed = null;
  for (const blk of blocks) {
    const dataLines = [];
    for (const line of blk.split("\n")) {
      if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).replace(/^ /, ""));
      }
    }
    if (!dataLines.length) continue;
    const payload = dataLines.join("\n").trim();
    if (!payload || payload === "[DONE]") continue;
    let obj = null;
    try {
      obj = JSON.parse(payload);
    } catch {
      continue;
    }
    if (obj && typeof obj === "object") {
      lastParsed = obj;
      if (targetId !== undefined && targetId !== null && obj.id === targetId) {
        return obj;
      }
    }
  }
  return lastParsed;
}

function tryParseFirstJsonBlock(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  try {
    const p = JSON.parse(s);
    if (p && typeof p === "object") return p;
  } catch {}
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    try {
      const p = JSON.parse(fenced[1].trim());
      if (p && typeof p === "object") return p;
    } catch {}
  }
  // Scan balanced {...} or [...] substrings in prose responses
  for (let start = 0; start < s.length; start++) {
    const ch = s[start];
    if (ch !== "{" && ch !== "[") continue;
    const open = ch;
    const close = ch === "{" ? "}" : "]";
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = start; i < s.length; i++) {
      const c = s[i];
      if (inStr) {
        if (esc) esc = false;
        else if (c === "\\") esc = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') inStr = true;
      else if (c === open) depth++;
      else if (c === close) {
        depth--;
        if (depth === 0) {
          const cand = s.slice(start, i + 1);
          try {
            const p = JSON.parse(cand);
            if (p && typeof p === "object") return p;
          } catch {}
          break;
        }
      }
    }
  }
  return null;
}

function extractMcpToolPayload(rpcResult) {
  const res = rpcResult || {};
  const sc = res.structuredContent;
  const content = Array.isArray(res.content) ? res.content : [];
  let textData = "";
  const textBlocks = [];
  for (const c of content) {
    if (c && c.type === "text" && typeof c.text === "string") {
      textBlocks.push(c.text);
      textData += (textData ? "\n" : "") + c.text;
    }
  }
  let parsedText = null;
  if (textData.trim()) {
    try {
      parsedText = JSON.parse(textData);
    } catch {
      parsedText = null;
    }
  }
  if (!(parsedText && typeof parsedText === "object") && textBlocks.length > 1) {
    for (const blk of textBlocks) {
      const trimmed = blk.trim();
      if (!trimmed) continue;
      try {
        const p = JSON.parse(trimmed);
        if (p && typeof p === "object") {
          parsedText = p;
          break;
        }
      } catch {}
    }
  }
  if (!(parsedText && typeof parsedText === "object") && textData.trim()) {
    parsedText = tryParseFirstJsonBlock(textData);
  }
  const data =
    sc && typeof sc === "object"
      ? sc
      : parsedText && typeof parsedText === "object"
        ? parsedText
        : { rawText: textData };
  if (res.isError) {
    const msg =
      (data && (data.errorMessage || data.message || data.error || data.detail)) ||
      textData ||
      "MCP 工具执行失败";
    return {
      ok: false,
      error: String(typeof msg === "object" ? JSON.stringify(msg) : msg),
      data,
    };
  }
  return { ok: true, data };
}

function matchEnumCaseInsensitive(enumVals, wanted) {
  if (!Array.isArray(enumVals) || !enumVals.length) return wanted;
  const w = String(wanted).toLowerCase();
  for (const v of enumVals) {
    if (String(v).toLowerCase() === w) return v;
  }
  return null;
}

function argAllowedValues(argDecl) {
  if (!argDecl) return [];
  if (Array.isArray(argDecl.allowedValues)) return argDecl.allowedValues;
  if (Array.isArray(argDecl.values)) return argDecl.values;
  if (Array.isArray(argDecl.enum)) return argDecl.enum;
  return [];
}

function extractJsonFieldDeep(obj, keys, maxDepth = 5) {
  if (!obj || typeof obj !== "object" || maxDepth < 0) return "";
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null && obj[k] !== "") {
      if (typeof obj[k] === "string" || typeof obj[k] === "number") {
        return String(obj[k]).trim();
      }
    }
  }
  for (const v of Object.values(obj)) {
    if (v && typeof v === "object") {
      const hit = extractJsonFieldDeep(v, keys, maxDepth - 1);
      if (hit) return hit;
    }
  }
  return "";
}

/* ── AES-256-GCM 凭据加密存储 ── */
function createEncryptedStore(opts) {
  const o = opts || {};
  const dataDirFn = typeof o.dataDir === "function" ? o.dataDir : () => String(o.dataDir || "");
  const authFileName = String(o.authFileName || "remote-mcp-auth.json");
  const keyFileName = String(o.keyFileName || "remote-mcp-auth.key");
  const label = String(o.label || "远程 MCP");
  const onWarn = typeof o.onWarn === "function" ? o.onWarn : () => {};

  const authFilePath = () => path.join(String(dataDirFn() || "."), authFileName);
  const keyFilePath = () => path.join(String(dataDirFn() || "."), keyFileName);

  function loadOrEnsureKey() {
    const kp = keyFilePath();
    try {
      const b = Buffer.from(fs.readFileSync(kp, "utf8").trim(), "base64");
      if (b.length === 32) return b;
    } catch {}
    const key = crypto.randomBytes(32);
    atomicWrite(kp, key.toString("base64"), "utf8");
    try {
      fs.chmodSync(kp, 0o600);
    } catch {}
    return key;
  }

  function loadKeyOnly() {
    try {
      const b = Buffer.from(fs.readFileSync(keyFilePath(), "utf8").trim(), "base64");
      return b.length === 32 ? b : null;
    } catch {
      return null;
    }
  }

  function loadAll() {
    const raw = readJsonSafe(authFilePath(), null);
    if (!raw || typeof raw !== "object") return {};
    if (raw.enc === "aesgcm" && raw.iv && raw.tag && raw.data) {
      const key = loadKeyOnly();
      if (!key) return {};
      try {
        const d = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(raw.iv, "base64"));
        d.setAuthTag(Buffer.from(raw.tag, "base64"));
        const plain = Buffer.concat([
          d.update(Buffer.from(raw.data, "base64")),
          d.final(),
        ]).toString("utf8");
        const parsed = JSON.parse(plain);
        return parsed && typeof parsed === "object" ? parsed : {};
      } catch (err) {
        onWarn(`解密 ${label} 凭据失败：` + String((err && err.message) || err));
        return {};
      }
    }
    if (raw.entries && typeof raw.entries === "object") return raw.entries;
    return {};
  }

  function saveAll(entries) {
    const key = loadOrEnsureKey();
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv("aes-256-gcm", key, iv);
    const json = JSON.stringify(entries || {});
    const body = Buffer.concat([c.update(json, "utf8"), c.final()]);
    const envelope = {
      v: 1,
      enc: "aesgcm",
      iv: iv.toString("base64"),
      tag: c.getAuthTag().toString("base64"),
      data: body.toString("base64"),
    };
    atomicWrite(authFilePath(), JSON.stringify(envelope), "utf8");
  }

  function get(key) {
    const all = loadAll();
    return all[key] || null;
  }

  function set(key, record) {
    const all = loadAll();
    all[key] = record;
    saveAll(all);
  }

  function remove(key) {
    const all = loadAll();
    if (all[key]) {
      delete all[key];
      saveAll(all);
    }
  }

  return { authFilePath, keyFilePath, loadAll, saveAll, get, set, remove };
}

/* ── 本地任务台账（供断点续联列出最近提交的任务） ── */
function createTaskHistoryStore(opts) {
  const o = opts || {};
  const dataDirFn = typeof o.dataDir === "function" ? o.dataDir : () => String(o.dataDir || "");
  const tasksFileName = String(o.tasksFileName || "remote-mcp-tasks.json");
  const maxItems = Math.max(1, Number(o.maxItems) || DEFAULT_MAX_TASK_HISTORY);
  const filePath = () => path.join(String(dataDirFn() || "."), tasksFileName);

  function readAll() {
    const raw = readJsonSafe(filePath(), {});
    return raw && typeof raw === "object" ? raw : {};
  }

  function saveAll(all) {
    try {
      atomicWrite(filePath(), JSON.stringify(all || {}), "utf8");
    } catch {}
  }

  function record(bucketKey, entry) {
    try {
      const all = readAll();
      const list = Array.isArray(all[bucketKey]) ? all[bucketKey] : [];
      const tid = String((entry && entry.taskId) || "").trim();
      if (!tid) return;
      const idx = list.findIndex((x) => x && x.taskId === tid);
      const merged = Object.assign(
        idx >= 0 ? list[idx] : { createdAt: Date.now() },
        entry,
        { taskId: tid, updatedAt: Date.now() },
      );
      if (idx >= 0) list.splice(idx, 1);
      list.unshift(merged);
      all[bucketKey] = list.slice(0, maxItems);
      saveAll(all);
    } catch {}
  }

  function list(bucketKey) {
    const all = readAll();
    return Array.isArray(all[bucketKey]) ? all[bucketKey] : [];
  }

  function replace(bucketKey, rows) {
    const all = readAll();
    all[bucketKey] = Array.isArray(rows) ? rows.slice(0, maxItems) : [];
    saveAll(all);
  }

  return { filePath, readAll, saveAll, record, list, replace };
}

/* ── 真流式 HTTP 上传（消除 fs.readFileSync 大文件内存峰值） ── */
function transportForUrl(urlStr) {
  const u = new URL(urlStr);
  return { u, mod: u.protocol === "https:" ? https : http };
}

function attachAbortAndTimer(req, opts, defaultLabel) {
  const o = opts || {};
  const ac = new AbortController();
  const abKey = String(o.abKey || "");
  const taskEnt =
    abKey && typeof o.ensureTaskEntry === "function" ? o.ensureTaskEntry(abKey) : null;
  if (taskEnt) taskEnt.controllers.add(ac);
  const timeoutMs = Number(o.timeoutMs) > 0 ? Number(o.timeoutMs) : 300000;
  const label = String(o.timeoutMessage || defaultLabel || "上传超时");

  const onAbort = () => {
    req.destroy(ac.signal.reason || new Error("请求已中止"));
  };
  ac.signal.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => {
    ac.abort(new Error(label));
  }, timeoutMs);

  const cleanup = () => {
    clearTimeout(timer);
    ac.signal.removeEventListener("abort", onAbort);
    if (taskEnt) taskEnt.controllers.delete(ac);
  };
  return { ac, cleanup };
}

function safeMultipartName(s) {
  return String(s || "").replace(/["\r\n]/g, "_");
}

function streamUploadMultipart(uploadUrl, fields, fileField, filePath, mimeType, opts) {
  const o = opts || {};
  const stat = fs.statSync(filePath);
  const filename = safeMultipartName(o.filename || path.basename(filePath) || "media.bin");
  const safeMime = String(mimeType || "application/octet-stream").replace(/[\r\n]/g, "");
  const boundary = "----MTNodeBoundary" + crypto.randomBytes(12).toString("hex");

  const headParts = [];
  for (const [k, v] of Object.entries(fields || {})) {
    if (v === undefined || v === null) continue;
    headParts.push(
      Buffer.from(
        `--${boundary}\r\n` +
          `Content-Disposition: form-data; name="${safeMultipartName(k)}"\r\n\r\n` +
          `${String(v)}\r\n`,
        "utf8",
      ),
    );
  }
  headParts.push(
    Buffer.from(
      `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="${safeMultipartName(fileField || "file")}"; filename="${filename}"\r\n` +
        `Content-Type: ${safeMime}\r\n\r\n`,
      "utf8",
    ),
  );
  const tailBuf = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
  const headLen = headParts.reduce((s, b) => s + b.length, 0);
  const totalLen = headLen + stat.size + tailBuf.length;

  return new Promise((resolve, reject) => {
    const { u, mod } = transportForUrl(uploadUrl);
    const headers = Object.assign({}, o.headers || {}, {
      "Content-Type": `multipart/form-data; boundary=${boundary}`,
      "Content-Length": String(totalLen),
    });
    let fileStream = null;
    let done = false;
    const req = mod.request(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || (u.protocol === "https:" ? 443 : 80),
        path: u.pathname + u.search,
        method: o.method || "POST",
        headers,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          finish();
          const text = Buffer.concat(chunks).toString("utf8");
          let j = null;
          try {
            j = text ? JSON.parse(text) : null;
          } catch {}
          resolve({ status: res.statusCode || 0, headers: res.headers || {}, text, j });
        });
        res.on("error", fail);
      },
    );

    const { cleanup } = attachAbortAndTimer(req, o, o.timeoutMessage || "流式上传超时");
    const finish = () => {
      if (done) return;
      done = true;
      cleanup();
    };
    const fail = (err) => {
      if (done) return;
      done = true;
      cleanup();
      if (fileStream) {
        try {
          fileStream.destroy();
        } catch {}
      }
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    req.on("error", fail);
    for (const part of headParts) req.write(part);
    fileStream = fs.createReadStream(filePath);
    fileStream.on("error", (err) => {
      req.destroy(err);
      fail(err);
    });
    fileStream.on("end", () => {
      if (!done && !req.destroyed) req.end(tailBuf);
    });
    fileStream.pipe(req, { end: false });
  });
}

function streamUploadPut(uploadUrl, filePath, headers, opts) {
  const o = opts || {};
  const stat = fs.statSync(filePath);
  return new Promise((resolve, reject) => {
    const { u, mod } = transportForUrl(uploadUrl);
    const reqHeaders = Object.assign({}, headers || {}, {
      "Content-Length": String(stat.size),
    });
    let fileStream = null;
    let done = false;
    const req = mod.request(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || (u.protocol === "https:" ? 443 : 80),
        path: u.pathname + u.search,
        method: o.method || "PUT",
        headers: reqHeaders,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          finish();
          const text = Buffer.concat(chunks).toString("utf8");
          let j = null;
          try {
            j = text ? JSON.parse(text) : null;
          } catch {}
          resolve({ status: res.statusCode || 0, headers: res.headers || {}, text, j });
        });
        res.on("error", fail);
      },
    );

    const { cleanup } = attachAbortAndTimer(req, o, o.timeoutMessage || "流式上传超时");
    const finish = () => {
      if (done) return;
      done = true;
      cleanup();
    };
    const fail = (err) => {
      if (done) return;
      done = true;
      cleanup();
      if (fileStream) {
        try {
          fileStream.destroy();
        } catch {}
      }
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    req.on("error", fail);
    fileStream = fs.createReadStream(filePath);
    fileStream.on("error", (err) => {
      req.destroy(err);
      fail(err);
    });
    fileStream.pipe(req);
  });
}

/* ── 统一远程 Streamable HTTP MCP + OAuth 2.1 客户端工厂 ── */
function createRemoteMcpClient(opts) {
  const o = opts || {};
  const label = String(o.label || "远程 MCP");
  const authSettingsHint = String(o.authSettingsHint || `请在「设置 → 视频模型 → ${label}」中完成登录授权`);
  const dataDirFn = typeof o.dataDir === "function" ? o.dataDir : () => String(o.dataDir || "");
  const openExternalFn = typeof o.openExternal === "function" ? o.openExternal : async () => {};
  const onWarn = typeof o.onWarn === "function" ? o.onWarn : () => {};
  const resolveEndpoint = typeof o.resolveEndpoint === "function"
    ? o.resolveEndpoint
    : (p) => String((p && p.baseUrl) || "").trim();
  const resolveChannel = typeof o.resolveChannel === "function"
    ? o.resolveChannel
    : (p) => String((p && p.videoChannel) || "default");
  const resolveApiKey = typeof o.resolveApiKey === "function"
    ? o.resolveApiKey
    : (p) => String((p && p.apiKey) || "").trim();
  const authMode = String(o.authMode || "oauth21"); // oauth21 | bearer | token | oauth21_or_bearer
  const getFetchFn = typeof o.getFetch === "function" ? o.getFetch : null;
  const resolveFetch = (provider) => (getFetchFn ? getFetchFn(provider) || globalThis.fetch : globalThis.fetch);
  const defaultScopes = Array.isArray(o.defaultScopes) ? o.defaultScopes : [];
  const formatToolError = typeof o.formatToolError === "function" ? o.formatToolError : (msg) => String(msg || "");
  const capCacheTtlMs = Number(o.capCacheTtlMs) > 0 ? Number(o.capCacheTtlMs) : CAP_CACHE_TTL_MS;

  const store = o.store || createEncryptedStore({
    dataDir: dataDirFn,
    authFileName: o.authFileName || "remote-mcp-auth.json",
    keyFileName: o.keyFileName || "remote-mcp-auth.key",
    label,
    onWarn,
  });

  const taskStore = o.taskStore || (o.tasksFileName
    ? createTaskHistoryStore({
        dataDir: dataDirFn,
        tasksFileName: o.tasksFileName,
        maxItems: o.maxTaskHistory || DEFAULT_MAX_TASK_HISTORY,
      })
    : null);

  const sessions = new Map();
  const pendingLogins = new Map();
  let rpcSeq = 1;

  function authKeyFor(provider) {
    const pid =
      String((provider && (provider.id || provider.providerId)) || "default").trim() || "default";
    return pid + "::" + endpointOriginKey(resolveEndpoint(provider));
  }

  function effectiveAuthMode(provider) {
    if (authMode === "oauth21_or_bearer") {
      return resolveApiKey(provider) ? "bearer" : "oauth21";
    }
    return authMode;
  }

  function getAuthRecord(provider) {
    return store.get(authKeyFor(provider));
  }

  function setAuthRecord(provider, rec) {
    store.set(authKeyFor(provider), rec);
  }

  function deleteAuthRecord(provider) {
    store.remove(authKeyFor(provider));
  }

  function getSessionEntry(provider) {
    const key = authKeyFor(provider);
    let ent = sessions.get(key);
    if (!ent) {
      ent = {
        sessionId: "",
        protocolVersion: MCP_PROTOCOL_VERSION,
        toolsByName: new Map(),
        meta: null,
        capFetchedAt: 0,
      };
      sessions.set(key, ent);
    }
    return ent;
  }

  function clearSession(provider) {
    sessions.delete(authKeyFor(provider));
  }

  async function fetchJsonSimple(url, reqOpts, timeoutMs = 20000, provider = null) {
    const ac = new AbortController();
    const t = timeoutMs > 0 ? setTimeout(() => ac.abort(new Error("请求超时")), timeoutMs) : null;
    try {
      const f = resolveFetch(provider);
      const res = await f(url, Object.assign({}, reqOpts || {}, { signal: ac.signal }));
      const text = await res.text();
      let j = null;
      try {
        j = text ? JSON.parse(text) : null;
      } catch {}
      return { status: res.status, headers: res.headers, text, j };
    } finally {
      if (t) clearTimeout(t);
    }
  }

  async function discoverOAuthMetadata(mcpUrl, provider = null) {
    const u = new URL(mcpUrl);
    const prmCandidates = [];
    // 先试 GET；若未返回 resource_metadata，再试 POST initialize（RunningHub/LibTV 等仅在 POST 401 时附带）
    for (const probeMethod of ["GET", "POST"]) {
      try {
        const probeOpts =
          probeMethod === "GET"
            ? {
                method: "GET",
                headers: { Accept: "application/json, text/event-stream", "User-Agent": "MTNode/1.0" },
              }
            : {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Accept: "application/json, text/event-stream",
                  "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
                  "User-Agent": "MTNode/1.0",
                },
                body: JSON.stringify({
                  jsonrpc: "2.0",
                  id: 1,
                  method: "initialize",
                  params: {
                    protocolVersion: MCP_PROTOCOL_VERSION,
                    capabilities: {},
                    clientInfo: { name: "MTNode", version: "1.0.0" },
                  },
                }),
              };
        const probe = await fetchJsonSimple(mcpUrl, probeOpts, 15000, provider);
        const parsedAuth = parseWwwAuthenticate(probe.headers.get("www-authenticate"));
        if (parsedAuth.resource_metadata) {
          prmCandidates.push(parsedAuth.resource_metadata);
          break;
        }
      } catch {}
    }

    const cleanPath = u.pathname.replace(/\/+$/, "");
    prmCandidates.push(
      u.origin + "/.well-known/oauth-protected-resource" + cleanPath,
      u.origin + "/.well-known/oauth-protected-resource",
    );

    let prm = null;
    for (const c of Array.from(new Set(prmCandidates))) {
      try {
        const r = await fetchJsonSimple(c, { method: "GET", headers: { Accept: "application/json" } }, 15000, provider);
        if (r.status >= 200 && r.status < 300 && r.j && Array.isArray(r.j.authorization_servers)) {
          prm = r.j;
          break;
        }
      } catch {}
    }
    if (!prm || !prm.authorization_servers || !prm.authorization_servers.length) {
      throw new Error(`未能从 ${label} 发现 OAuth 受保护资源元数据（authorization_servers）`);
    }

    const authServer = String(prm.authorization_servers[0]).replace(/\/+$/, "");
    const asUrl = new URL(authServer);
    const asPath = asUrl.pathname.replace(/\/+$/, "");
    const asCandidates = [
      authServer + "/.well-known/oauth-authorization-server",
      authServer + "/.well-known/openid-configuration",
      asUrl.origin + "/.well-known/oauth-authorization-server" + asPath,
      asUrl.origin + "/.well-known/openid-configuration" + asPath,
      asUrl.origin + "/.well-known/oauth-authorization-server",
    ];

    let asMeta = null;
    for (const c of Array.from(new Set(asCandidates))) {
      try {
        const r = await fetchJsonSimple(c, { method: "GET", headers: { Accept: "application/json" } }, 15000, provider);
        if (r.status >= 200 && r.status < 300 && r.j && r.j.authorization_endpoint && r.j.token_endpoint) {
          asMeta = r.j;
          break;
        }
      } catch {}
    }
    if (!asMeta) {
      throw new Error(`未能获取 ${label} OAuth 授权服务器元数据（authorization_endpoint / token_endpoint）`);
    }

    return {
      resource: String(prm.resource || mcpUrl),
      authServer,
      scopesSupported: Array.isArray(prm.scopes_supported)
        ? prm.scopes_supported
        : Array.isArray(asMeta.scopes_supported)
          ? asMeta.scopes_supported
          : defaultScopes.slice(),
      authorizationEndpoint: String(asMeta.authorization_endpoint),
      tokenEndpoint: String(asMeta.token_endpoint),
      registrationEndpoint: String(asMeta.registration_endpoint || ""),
      revocationEndpoint: String(asMeta.revocation_endpoint || ""),
    };
  }

  async function refreshAccessToken(provider, rec) {
    if (!rec || !rec.refreshToken || !rec.tokenEndpoint || !rec.clientId) return null;
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: String(rec.refreshToken),
      client_id: String(rec.clientId),
    });
    if (rec.clientSecret) body.set("client_secret", String(rec.clientSecret));
    if (rec.resource) body.set("resource", String(rec.resource));
    const r = await fetchJsonSimple(
      rec.tokenEndpoint,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: body.toString(),
      },
      20000,
      provider,
    );
    if (r.status < 200 || r.status >= 300 || !r.j || !r.j.access_token) return null;
    const expiresIn = Number(r.j.expires_in) || 3600;
    const next = Object.assign({}, rec, {
      accessToken: String(r.j.access_token),
      refreshToken: String(r.j.refresh_token || rec.refreshToken),
      tokenType: String(r.j.token_type || rec.tokenType || "Bearer"),
      scope: String(r.j.scope || rec.scope || ""),
      expiresAt: Date.now() + expiresIn * 1000,
      updatedAt: Date.now(),
    });
    setAuthRecord(provider, next);
    return next;
  }

  async function ensureValidAccessToken(provider, opt) {
    const o2 = opt || {};
    const mode = effectiveAuthMode(provider);
    if (mode === "bearer" || mode === "token") {
      const k = resolveApiKey(provider);
      if (!k) throw new Error(`${label} 未配置 API Key / Token`);
      return k;
    }
    const rec = getAuthRecord(provider);
    if (!rec || !rec.accessToken) {
      throw new Error(`${label} 未登录，${authSettingsHint}`);
    }
    const nearExpiry = rec.expiresAt && Date.now() >= Number(rec.expiresAt) - REFRESH_SKEW_MS;
    if (o2.forceRefresh || nearExpiry) {
      if (rec.refreshToken) {
        const refreshed = await refreshAccessToken(provider, rec);
        if (refreshed && refreshed.accessToken) return refreshed.accessToken;
      }
      if (o2.forceRefresh || (rec.expiresAt && Date.now() >= Number(rec.expiresAt))) {
        throw new Error(`${label} 登录授权已过期，${authSettingsHint}`);
      }
    }
    return rec.accessToken;
  }

  async function buildAuthHeader(provider, forceRefresh) {
    const mode = effectiveAuthMode(provider);
    const tok = await ensureValidAccessToken(provider, { forceRefresh: !!forceRefresh });
    const clean = String(tok || "")
      .trim()
      .replace(/^["']|["']$/g, "")
      .replace(/^(?:Token|Bearer)\s+/i, "")
      .trim();
    return mode === "token" ? "Token " + clean : "Bearer " + clean;
  }

  async function mcpRpcRaw(provider, method, params, rpcOpts) {
    const ro = rpcOpts || {};
    const endpoint = resolveEndpoint(provider);
    if (!endpoint) throw new Error(`${label} 未配置有效的 MCP 服务地址`);
    const ent = getSessionEntry(provider);
    const id = rpcSeq++;
    const body = JSON.stringify(
      params === undefined
        ? { jsonrpc: "2.0", id, method }
        : { jsonrpc: "2.0", id, method, params },
    );
    const authHeader = await buildAuthHeader(provider, false);
    const headers = {
      Authorization: authHeader,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    };
    if (ent.sessionId) headers["Mcp-Session-Id"] = ent.sessionId;
    if (ent.protocolVersion) headers["MCP-Protocol-Version"] = ent.protocolVersion;

    const ac = new AbortController();
    const taskEnt =
      ro.abKey && typeof ro.ensureTaskEntry === "function" ? ro.ensureTaskEntry(ro.abKey) : null;
    if (taskEnt) taskEnt.controllers.add(ac);
    const timeoutMs = Number(ro.timeoutMs) > 0 ? Number(ro.timeoutMs) : 60000;
    const timer = setTimeout(() => ac.abort(new Error(`${label} 请求超时`)), timeoutMs);
    let res;
    let text = "";
    try {
      const f = resolveFetch(provider);
      res = await f(endpoint, { method: "POST", headers, body, signal: ac.signal });
      text = await res.text();
    } finally {
      clearTimeout(timer);
      if (taskEnt) taskEnt.controllers.delete(ac);
    }

    const sid = res.headers.get("mcp-session-id");
    if (sid) ent.sessionId = sid;

    if (res.status === 401 && ro.retryOnAuth !== false && effectiveAuthMode(provider) === "oauth21") {
      await ensureValidAccessToken(provider, { forceRefresh: true });
      return await mcpRpcRaw(provider, method, params, Object.assign({}, ro, { retryOnAuth: false }));
    }
    if (res.status === 404 && ent.sessionId && ro.retryOnSession !== false && method !== "initialize") {
      ent.sessionId = "";
      await ensureInitialized(provider, ro);
      return await mcpRpcRaw(provider, method, params, Object.assign({}, ro, { retryOnSession: false }));
    }
    if (res.status >= 400) {
      throw new Error(`${label} HTTP ${res.status}：${text.slice(0, 300) || res.statusText}`);
    }

    const ct = String(res.headers.get("content-type") || "").toLowerCase();
    let msg = null;
    if (ct.includes("text/event-stream") || /^event:|^data:/m.test(text)) {
      msg = parseSseFrames(text, id);
    } else if (text.trim()) {
      msg = JSON.parse(text);
    }
    if (!msg) return {};
    if (msg.error) {
      throw new Error(String(msg.error.message || JSON.stringify(msg.error)));
    }
    return msg.result || {};
  }

  async function ensureInitialized(provider, rpcOpts) {
    const ro = rpcOpts || {};
    const ent = getSessionEntry(provider);
    if (ent.sessionId && ent.toolsByName.size > 0) return ent;
    const initRes = await mcpRpcRaw(
      provider,
      "initialize",
      {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "MTNode", version: "1.0.0" },
      },
      { retryOnSession: false, abKey: ro.abKey, ensureTaskEntry: ro.ensureTaskEntry },
    );
    if (initRes && initRes.protocolVersion) {
      ent.protocolVersion = String(initRes.protocolVersion);
    }
    try {
      const authHeader = await buildAuthHeader(provider, false);
      const headers = {
        Authorization: authHeader,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      };
      if (ent.sessionId) headers["Mcp-Session-Id"] = ent.sessionId;
      if (ent.protocolVersion) headers["MCP-Protocol-Version"] = ent.protocolVersion;
      const f = resolveFetch(provider);
      await f(resolveEndpoint(provider), {
        method: "POST",
        headers,
        body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      });
    } catch {}
    return ent;
  }

  async function listAllTools(provider, rpcOpts) {
    const ro = rpcOpts || {};
    const ent = await ensureInitialized(provider, ro);
    const map = new Map();
    let cursor = undefined;
    for (let page = 0; page < 20; page++) {
      const res = await mcpRpcRaw(provider, "tools/list", cursor ? { cursor } : {}, {
        abKey: ro.abKey,
        ensureTaskEntry: ro.ensureTaskEntry,
      });
      const tools = Array.isArray(res && res.tools) ? res.tools : [];
      for (const t of tools) {
        if (t && t.name) map.set(String(t.name), t);
      }
      if (!res || !res.nextCursor) break;
      cursor = String(res.nextCursor);
    }
    ent.toolsByName = map;
    return map;
  }

  async function callTool(provider, name, args, timeoutMs = 60000, rpcOpts) {
    const ro = rpcOpts || {};
    await ensureInitialized(provider, ro);
    const res = await mcpRpcRaw(
      provider,
      "tools/call",
      { name, arguments: args || {} },
      { timeoutMs, abKey: ro.abKey, ensureTaskEntry: ro.ensureTaskEntry },
    );
    const parsed = extractMcpToolPayload(res);
    if (!parsed.ok) {
      throw new Error(formatToolError(parsed.error, provider));
    }
    return parsed.data;
  }

  function sanitizeStatus(provider, rec, extra) {
    const endpoint = resolveEndpoint(provider);
    const channel = resolveChannel(provider);
    const mode = effectiveAuthMode(provider);
    const loggedIn =
      mode === "bearer" || mode === "token"
        ? !!resolveApiKey(provider)
        : !!(rec && rec.accessToken);
    const expired = !!(
      mode === "oauth21" &&
      loggedIn &&
      rec &&
      rec.expiresAt &&
      Date.now() >= Number(rec.expiresAt) &&
      !rec.refreshToken
    );
    const ex = extra || {};
    const summary = (rec && rec.accountSummary) || {};
    return {
      ok: true,
      authMode: mode,
      loggedIn: loggedIn && !expired,
      expired,
      hasRefreshToken: !!(rec && rec.refreshToken),
      endpoint,
      channel,
      expiresAt: (rec && rec.expiresAt) || 0,
      updatedAt: (rec && rec.updatedAt) || 0,
      account: ex.account || summary.account || null,
      credits: ex.credits !== undefined ? ex.credits : summary.credits || null,
      models: ex.models || summary.models || [],
      meta: ex.meta || summary.meta || [],
    };
  }

  function cancelLogin(p) {
    const pid = String((p && (p.providerId || p.id)) || "").trim();
    const hit = pendingLogins.get(pid);
    if (hit) {
      pendingLogins.delete(pid);
      try {
        hit.cancel();
      } catch {}
      return { ok: true, cancelled: true };
    }
    return { ok: true, cancelled: false };
  }

  async function login(params, onAfterLogin) {
    const p = params || {};
    const provider = Object.assign({}, p, {
      id: String(p.providerId || p.id || "default"),
      baseUrl: p.baseUrl,
      videoChannel: p.videoChannel,
    });
    const pid = provider.id;
    cancelLogin(provider);

    const endpoint = resolveEndpoint(provider);
    const oauthMeta = await discoverOAuthMetadata(endpoint, provider);
    if (!oauthMeta.registrationEndpoint) {
      throw new Error(`${label} OAuth 服务器未提供动态客户端注册端点（registration_endpoint）`);
    }

    let srv = null;
    let settled = false;
    let timer = null;

    return await new Promise((resolve, reject) => {
      const cleanup = () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        pendingLogins.delete(pid);
        if (srv) {
          try {
            if (typeof srv.closeAllConnections === "function") srv.closeAllConnections();
          } catch {}
          try {
            srv.close();
          } catch {}
          srv = null;
        }
      };

      const fail = (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err instanceof Error ? err : new Error(String(err)));
      };

      const succeed = (val) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(val);
      };

      const state = crypto.randomBytes(24).toString("hex");
      const codeVerifier = base64url(crypto.randomBytes(32));
      const codeChallenge = base64url(crypto.createHash("sha256").update(codeVerifier).digest());

      let clientId = "";
      let clientSecret = "";
      let redirectUri = "";

      srv = http.createServer(async (req, res) => {
        try {
          const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
          if (reqUrl.pathname !== "/callback") {
            res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
            res.end("Not Found");
            return;
          }
          const errCode = reqUrl.searchParams.get("error");
          const errDesc = reqUrl.searchParams.get("error_description");
          if (errCode) {
            res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
            res.end(
              `<!doctype html><meta charset="utf-8"><title>${escapeHtml(label)} 授权失败</title><body style="font-family:sans-serif;padding:32px;line-height:1.6"><h2>${escapeHtml(label)} 授权未完成</h2><p>${escapeHtml(errDesc || errCode)}</p><p>请关闭此页面后返回 MTNode 重试。</p></body>`,
            );
            fail(new Error(`${label} 授权被拒绝或失败：${errDesc || errCode}`));
            return;
          }
          const code = reqUrl.searchParams.get("code") || "";
          const backState = reqUrl.searchParams.get("state") || "";
          if (!code || backState !== state) {
            res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
            res.end(
              `<!doctype html><meta charset="utf-8"><title>授权校验失败</title><body style="font-family:sans-serif;padding:32px"><h2>授权校验失败（state 不匹配或缺少 code）</h2></body>`,
            );
            fail(new Error(`${label} OAuth 回调校验失败（state 不匹配或缺少授权码）`));
            return;
          }

          const tokenBody = new URLSearchParams({
            grant_type: "authorization_code",
            code,
            redirect_uri: redirectUri,
            client_id: clientId,
            code_verifier: codeVerifier,
            resource: oauthMeta.resource,
          });
          if (clientSecret) tokenBody.set("client_secret", clientSecret);

          const tokRes = await fetchJsonSimple(
            oauthMeta.tokenEndpoint,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/x-www-form-urlencoded",
                Accept: "application/json",
              },
              body: tokenBody.toString(),
            },
            20000,
            provider,
          );
          if (tokRes.status < 200 || tokRes.status >= 300 || !tokRes.j || !tokRes.j.access_token) {
            const msg =
              (tokRes.j && (tokRes.j.error_description || tokRes.j.error || tokRes.j.message)) ||
              tokRes.text ||
              `HTTP ${tokRes.status}`;
            res.writeHead(500, { "Content-Type": "text/html; charset=utf-8" });
            res.end(
              `<!doctype html><meta charset="utf-8"><title>换取令牌失败</title><body style="font-family:sans-serif;padding:32px"><h2>换取访问令牌失败</h2><p>${escapeHtml(msg)}</p></body>`,
            );
            fail(new Error(`${label} OAuth 换取令牌失败：` + msg));
            return;
          }

          const expiresIn = Number(tokRes.j.expires_in) || 3600;
          const record = {
            endpoint,
            channel: resolveChannel(provider),
            clientId,
            clientSecret: clientSecret || undefined,
            accessToken: String(tokRes.j.access_token),
            refreshToken: String(tokRes.j.refresh_token || ""),
            tokenType: String(tokRes.j.token_type || "Bearer"),
            scope: String(tokRes.j.scope || oauthMeta.scopesSupported.join(" ")),
            expiresAt: Date.now() + expiresIn * 1000,
            resource: oauthMeta.resource,
            authServer: oauthMeta.authServer,
            tokenEndpoint: oauthMeta.tokenEndpoint,
            revocationEndpoint: oauthMeta.revocationEndpoint,
            updatedAt: Date.now(),
          };
          setAuthRecord(provider, record);
          clearSession(provider);

          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end(
            `<!doctype html><meta charset="utf-8"><title>${escapeHtml(label)} 登录成功</title><body style="font-family:sans-serif;padding:32px;line-height:1.7"><h2>${escapeHtml(label)} 登录授权成功</h2><p>已连接到 MTNode，正在同步账号与可用视频模型。你可以关闭此浏览器标签页返回 MTNode。</p></body>`,
          );

          try {
            const st =
              typeof onAfterLogin === "function"
                ? await onAfterLogin(provider)
                : sanitizeStatus(provider, getAuthRecord(provider));
            succeed(st);
          } catch (capErr) {
            succeed(
              Object.assign(sanitizeStatus(provider, getAuthRecord(provider)), {
                warning: String((capErr && capErr.message) || capErr),
              }),
            );
          }
        } catch (cbErr) {
          fail(cbErr);
        }
      });

      srv.on("error", fail);
      srv.listen(0, "127.0.0.1", async () => {
        try {
          const addr = srv.address();
          redirectUri = `http://127.0.0.1:${addr.port}/callback`;

          pendingLogins.set(pid, {
            cancel: () => fail(new Error(`已取消 ${label} 登录`)),
          });

          const timeoutMs = Number(p.timeoutMs) > 0 ? Number(p.timeoutMs) : 300000;
          timer = setTimeout(
            () => fail(new Error(`${label} 登录超时（5 分钟内未完成浏览器授权）`)),
            timeoutMs,
          );

          const regRes = await fetchJsonSimple(
            oauthMeta.registrationEndpoint,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Accept: "application/json",
              },
              body: JSON.stringify({
                client_name: "MTNode",
                redirect_uris: [redirectUri],
                grant_types: ["authorization_code", "refresh_token"],
                response_types: ["code"],
                token_endpoint_auth_method: "none",
              }),
            },
            20000,
            provider,
          );
          if (regRes.status < 200 || regRes.status >= 300 || !regRes.j || !regRes.j.client_id) {
            const msg =
              (regRes.j && (regRes.j.error_description || regRes.j.error || regRes.j.message)) ||
              regRes.text ||
              `HTTP ${regRes.status}`;
            throw new Error(`${label} OAuth 动态客户端注册失败：` + msg);
          }
          clientId = String(regRes.j.client_id);
          clientSecret = String(regRes.j.client_secret || "");

          const authUrl = new URL(oauthMeta.authorizationEndpoint);
          authUrl.searchParams.set("response_type", "code");
          authUrl.searchParams.set("client_id", clientId);
          authUrl.searchParams.set("redirect_uri", redirectUri);
          authUrl.searchParams.set("code_challenge", codeChallenge);
          authUrl.searchParams.set("code_challenge_method", "S256");
          authUrl.searchParams.set("state", state);
          if (oauthMeta.scopesSupported && oauthMeta.scopesSupported.length) {
            authUrl.searchParams.set("scope", oauthMeta.scopesSupported.join(" "));
          }
          if (oauthMeta.resource) {
            authUrl.searchParams.set("resource", oauthMeta.resource);
          }

          await Promise.resolve(openExternalFn(authUrl.toString()));
        } catch (initErr) {
          fail(initErr);
        }
      });
    });
  }

  async function logout(params) {
    const provider = Object.assign({}, params || {}, {
      id: String((params && (params.providerId || params.id)) || "default"),
      baseUrl: params && params.baseUrl,
      videoChannel: params && params.videoChannel,
    });
    const rec = getAuthRecord(provider);
    if (rec && rec.accessToken) {
      try {
        const ent = await ensureInitialized(provider);
        if (ent.toolsByName.size === 0) await listAllTools(provider);
        if (getSessionEntry(provider).toolsByName.has("logout")) {
          await callTool(provider, "logout", {}, 10000);
        }
      } catch {}
      if (rec.revocationEndpoint) {
        try {
          const body = new URLSearchParams({
            token: rec.refreshToken || rec.accessToken,
            client_id: rec.clientId || "",
          });
          await fetchJsonSimple(
            rec.revocationEndpoint,
            {
              method: "POST",
              headers: { "Content-Type": "application/x-www-form-urlencoded" },
              body: body.toString(),
            },
            10000,
            provider,
          );
        } catch {}
      }
    }
    deleteAuthRecord(provider);
    clearSession(provider);
    return sanitizeStatus(provider, null);
  }

  return {
    capCacheTtlMs,
    store,
    taskStore,
    authKeyFor,
    effectiveAuthMode,
    getAuthRecord,
    setAuthRecord,
    deleteAuthRecord,
    getSessionEntry,
    clearSession,
    fetchJsonSimple,
    discoverOAuthMetadata,
    refreshAccessToken,
    ensureValidAccessToken,
    mcpRpcRaw,
    ensureInitialized,
    listAllTools,
    callTool,
    sanitizeStatus,
    cancelLogin,
    login,
    logout,
    recordLocalTask: (provider, entry) => {
      if (taskStore) taskStore.record(authKeyFor(provider), entry);
    },
    listLocalTasks: (provider) => (taskStore ? taskStore.list(authKeyFor(provider)) : []),
    replaceLocalTasks: (provider, rows) => {
      if (taskStore) taskStore.replace(authKeyFor(provider), rows);
    },
  };
}

module.exports = {
  MCP_PROTOCOL_VERSION,
  CAP_CACHE_TTL_MS,
  REFRESH_SKEW_MS,
  endpointOriginKey,
  atomicWrite,
  readJsonSafe,
  base64url,
  uuidv7,
  escapeHtml,
  parseWwwAuthenticate,
  parseSseFrames,
  extractMcpToolPayload,
  matchEnumCaseInsensitive,
  argAllowedValues,
  extractJsonFieldDeep,
  createEncryptedStore,
  createTaskHistoryStore,
  streamUploadMultipart,
  streamUploadPut,
  createRemoteMcpClient,
};
