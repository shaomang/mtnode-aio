"use strict";

/**
 * 云端视频生成 API 引擎（主进程纯 Node 模块，零外部依赖）
 * ------------------------------------------------------------------
 * 支持三类视频提供商：
 *   1. video_happywan : 千问 HappyWan（阿里云百炼 DashScope 异步 video-synthesis + OSS getPolicy 直传）
 *   2. video_magi2    : Sand.ai MAGI-2（原生 /v2/generations + Ark 兼容首尾帧 + /v1/assets 上传）
 *   3. video_custom   : 自定义视频 API（支持异步轮询与同步返回、自定义路径/请求头/额外 JSON 参数）
 */

const fs = require("fs");
const path = require("path");
const http = require("http");
const https = require("https");
const { fileURLToPath } = require("url");
const { execFileSync } = require("child_process");

/* 轻量通道常量内联导出，避免启动期强制加载远程 MCP 协议实现（真正执行时懒 require） */
const KLING_MCP_CHANNELS = [
  {
    id: "cn",
    name: "可灵 AI · 国内版",
    host: "klingai.com",
    baseUrl: "https://klingai.com/mcp/plugin",
    webUrl: "https://klingai.com/app",
    membershipUrl: "https://klingai.com/app/membership/membership-plan?r=26",
  },
];
const KLING_MCP_CHANNEL_CUSTOM = "custom";
const KLING_MCP_DEFAULT_CHANNEL = "cn";
const KLING_MCP_DEFAULT_BASE_URL = KLING_MCP_CHANNELS[0].baseUrl;

function loadKlingMcpMod() {
  return require("./kling-mcp.js");
}

function klingMcpChannelById(id) {
  const v = String(id || "").trim().toLowerCase();
  return KLING_MCP_CHANNELS.find((c) => c.id === v) || null;
}
function normalizeKlingMcpBaseUrl(raw) {
  let base = String(raw == null ? "" : raw).trim().replace(/\s+/g, "");
  if (!base || !/^https?:\/\/[^\s/]+/i.test(base)) return "";
  base = base.replace(/\/+$/, "");
  try {
    const parsed = new URL(base);
    if (!parsed.pathname || parsed.pathname === "/") return parsed.origin + "/mcp/plugin";
    return parsed.origin + parsed.pathname.replace(/\/+$/, "");
  } catch {
    return "";
  }
}
function klingMcpChannelOf(provider) {
  const p = provider || {};
  const picked = klingMcpChannelById(p.videoChannel);
  if (picked) return picked.id;
  const base = normalizeKlingMcpBaseUrl(p.baseUrl);
  if (!base) return "";
  for (const c of KLING_MCP_CHANNELS) {
    if (base === normalizeKlingMcpBaseUrl(c.baseUrl)) return c.id;
    try {
      const u = new URL(base);
      if (u.hostname.toLowerCase() === c.host && /^\/mcp(\/plugin)?$/i.test(u.pathname)) return c.id;
    } catch {}
  }
  return KLING_MCP_CHANNEL_CUSTOM;
}
function resolveKlingMcpEndpoint(provider) {
  const p = provider || {};
  const picked = klingMcpChannelById(p.videoChannel);
  if (picked) return picked.baseUrl;
  return normalizeKlingMcpBaseUrl(p.baseUrl) || KLING_MCP_DEFAULT_BASE_URL;
}

const VIDEO_PROVIDER_TYPES = new Set([
  "video_happywan",
  "video_bailian_mcp",
  "video_minimax_mcp",
  "video_kling_mcp",
  "video_libtv_mcp",
  "video_runninghub_mcp",
  "video_vidu_mcp",
  "video_jimeng_mcp",
  "video_tapnow_mcp",
  "video_updream_mcp",
  "video_magi2",
  "video_custom",
]);

const MCP_VIDEO_PROVIDER_TYPES = new Set([
  "video_bailian_mcp",
  "video_minimax_mcp",
  "video_kling_mcp",
  "video_libtv_mcp",
  "video_runninghub_mcp",
  "video_vidu_mcp",
  "video_jimeng_mcp",
  "video_tapnow_mcp",
  "video_updream_mcp",
]);

function isMcpVideoProviderType(t) {
  return MCP_VIDEO_PROVIDER_TYPES.has(String(t || "").trim());
}

const AIGC_MCP_STRATEGY_BY_TYPE = {
  video_bailian_mcp: "bailian_mcp",
  video_minimax_mcp: "minimax_mcp",
  video_libtv_mcp: "libtv_mcp",
  video_runninghub_mcp: "runninghub_mcp",
  video_vidu_mcp: "vidu_mcp",
  video_jimeng_mcp: "jimeng_mcp",
  video_tapnow_mcp: "tapnow_mcp",
  video_updream_mcp: "updream_mcp",
};

const AIGC_MCP_STRATEGIES = new Set(Object.values(AIGC_MCP_STRATEGY_BY_TYPE));

function resolveKlingMcpInstance(deps) {
  if (!deps) return null;
  if (deps.klingMcp) return deps.klingMcp;
  if (typeof deps.getKlingMcp === "function") return deps.getKlingMcp();
  return null;
}

function resolveAigcAdapter(provider, deps) {
  if (!deps) return null;
  const hub =
    deps.aigcMcpHub ||
    (typeof deps.getAigcMcpHub === "function" ? deps.getAigcMcpHub() : null);
  if (!hub || typeof hub.get !== "function") return null;
  return hub.get(provider);
}

const HAPPYWAN_REGIONS = [
  "cn-beijing",
  "ap-southeast-1",
  "cn-hongkong",
  "ap-northeast-1",
  "eu-central-1",
  "us-east-1",
];

const VALID_RATIOS = new Set(["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"]);
const VALID_HAPPYWAN_RATIOS = new Set([
  "adaptive",
  "21:9",
  "16:9",
  "4:3",
  "1:1",
  "3:4",
  "9:16",
]);
const VALID_HAPPYWAN_RES = new Set(["480P", "720P", "1080P"]);
const VALID_HAPPYWAN_TASKS = new Set(["auto", "reference", "edit", "extend"]);
const VALID_HAPPYWAN_FORMATS = new Set(["mp4", "mov"]);

const MIME_BY_EXT = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  bmp: "image/bmp",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mkv: "video/x-matroska",
  m4v: "video/mp4",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  flac: "audio/flac",
  m4a: "audio/mp4",
  aac: "audio/aac",
};

const activeVideoTasks = new Map();

function ensureTaskEntry(abKey) {
  if (!abKey) return null;
  let ent = activeVideoTasks.get(abKey);
  if (!ent) {
    ent = { aborted: false, controllers: new Set(), timer: null, onAbortSleep: null };
    activeVideoTasks.set(abKey, ent);
  }
  return ent;
}

function abortVideoTask(abKey) {
  if (!abKey) return false;
  const ent = activeVideoTasks.get(abKey);
  if (!ent) return false;
  ent.aborted = true;
  if (ent.timer) {
    clearTimeout(ent.timer);
    ent.timer = null;
  }
  if (typeof ent.onAbortSleep === "function") {
    const fn = ent.onAbortSleep;
    ent.onAbortSleep = null;
    try {
      fn(new Error("请求已中止"));
    } catch {}
  }
  for (const ac of Array.from(ent.controllers)) {
    try {
      ac.abort(new Error("请求已中止"));
    } catch {}
  }
  ent.controllers.clear();
  return true;
}

function cleanupTaskEntry(abKey) {
  if (!abKey) return;
  const ent = activeVideoTasks.get(abKey);
  if (ent && ent.timer) clearTimeout(ent.timer);
  if (ent) ent.onAbortSleep = null;
  activeVideoTasks.delete(abKey);
}

function checkAborted(abKey) {
  if (abKey) {
    const ent = activeVideoTasks.get(abKey);
    if (ent && ent.aborted) throw new Error("请求已中止");
  }
}

function sleepAbortable(ms, abKey) {
  checkAborted(abKey);
  return new Promise((resolve, reject) => {
    const ent = ensureTaskEntry(abKey);
    const t = setTimeout(() => {
      if (ent) {
        if (ent.timer === t) ent.timer = null;
        ent.onAbortSleep = null;
      }
      try {
        checkAborted(abKey);
        resolve();
      } catch (e) {
        reject(e);
      }
    }, Math.max(50, Number(ms) || 1000));
    if (ent) {
      ent.timer = t;
      ent.onAbortSleep = reject;
    }
  });
}

function normalizeMediaSource(src) {
  const s = String(src == null ? "" : src).trim();
  if (!s) return "";
  if (/^file:\/\//i.test(s)) {
    try {
      return fileURLToPath(s);
    } catch {
      return s;
    }
  }
  return s;
}

function isRemoteOrDataUrl(s) {
  return /^(https?:\/\/|oss:\/\/|asset:\/\/|data:)/i.test(String(s || ""));
}

function mimeFromPath(filePath) {
  const ext = path
    .extname(String(filePath || ""))
    .replace(/^\./, "")
    .toLowerCase();
  return MIME_BY_EXT[ext] || "application/octet-stream";
}

function fileToDataUri(filePath) {
  const abs = normalizeMediaSource(filePath);
  if (!abs || !fs.existsSync(abs)) {
    throw new Error("媒体文件不存在：" + abs);
  }
  const buf = fs.readFileSync(abs);
  const mime = mimeFromPath(abs);
  return "data:" + mime + ";base64," + buf.toString("base64");
}

function parseJsonSafe(raw, label) {
  const s = String(raw == null ? "" : raw).trim();
  if (!s) return null;
  try {
    const parsed = JSON.parse(s);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error((label || "JSON") + " 必须是对象");
    }
    return parsed;
  } catch (err) {
    throw new Error((label || "JSON") + " 解析失败：" + (err && err.message ? err.message : String(err)));
  }
}

function resolveUrl(baseUrl, relOrFull) {
  const base = String(baseUrl || "").trim().replace(/\/+$/, "");
  const p = String(relOrFull || "").trim();
  if (!p) return base;
  if (/^https?:\/\//i.test(p)) return p;
  if (!base) return p;
  if (p.startsWith("/")) {
    /* 若 base 已带 /v1 且 rel 也以 /v1 开头，避免拼出 /v1/v1/... */
    if (/\/v1$/i.test(base) && /^\/v1(\/|$)/i.test(p)) {
      return base.replace(/\/v1$/i, "") + p;
    }
    if (/\/api\/v1$/i.test(base) && /^\/api\/v1(\/|$)/i.test(p)) {
      return base.replace(/\/api\/v1$/i, "") + p;
    }
    return base + p;
  }
  return base + "/" + p;
}

/* HappyWan 的接口地址：老配置里的 {WorkspaceId} 占位符照样替换；
   没填接口地址时直接走内置通道 —— 不再强制用户填地域、业务空间与接口地址。

   千问官方只有两种计费通道（外加阿里云百炼公网），三者协议完全一样，
   差别只在主机名，都是 DashScope 原生 /api/v1 异步链路：

     metered    按量付费  maas.qianwenaiapi.com
     token-plan Token Plan（预付费包）  token-plan.maas.qianwenaiapi.com
     dashscope  阿里云百炼公网（老默认值，直接用阿里云官方 Key 的账号走这条）

   **绝不能填** OpenAI 兼容入口 `/compatible-mode/v1`：那条前缀只代理模型类接口，
   不代理 `services/aigc/*`，建单会回一个**空响应体的 404**（不是鉴权、不是额度、
   也不是模型名的问题）。粘错的地址由 normalizeHappywanBaseUrl 当场剥掉兼容尾巴。 */
const HAPPYWAN_CHANNELS = [
  {
    id: "metered",
    name: "千问 · 按量付费",
    host: "maas.qianwenaiapi.com",
    baseUrl: "https://maas.qianwenaiapi.com/api/v1",
  },
  {
    id: "token-plan",
    name: "千问 · Token Plan",
    host: "token-plan.maas.qianwenaiapi.com",
    baseUrl: "https://token-plan.maas.qianwenaiapi.com/api/v1",
  },
  {
    id: "dashscope",
    name: "阿里云百炼 · 公网",
    host: "dashscope.aliyuncs.com",
    baseUrl: "https://dashscope.aliyuncs.com/api/v1",
  },
];
const HAPPYWAN_CHANNEL_CUSTOM = "custom";
const HAPPYWAN_DEFAULT_CHANNEL = "metered";
const HAPPYWAN_DEFAULT_BASE_URL = HAPPYWAN_CHANNELS[0].baseUrl;

function happywanChannelById(id) {
  const v = String(id || "").trim().toLowerCase();
  return HAPPYWAN_CHANNELS.find((c) => c.id === v) || null;
}

/* 把历史 / 误填的地址收敛成「能真正建单」的形态（纯字符串处理，不联网）：
     1) 去掉误粘进来的 API Key（"URL+Key" 拼接事故，见 config-backups 历史）；
     2) 剥掉 OpenAI 兼容尾巴 /compatible-mode/v1 —— 该前缀不代理 services/aigc/*，
        建单必 404（响应体为空，最容易被误判成鉴权或额度问题）；
     3) 补 /api/v1（只填了裸域名 / origin 时）。
   认不出来（整串不是 URL）就返回空串，交给调用方兜底，绝不拼出半截地址。 */
function normalizeHappywanBaseUrl(raw) {
  let base = String(raw == null ? "" : raw).trim().replace(/\s+/g, "");
  if (!base) return "";
  /* "https://host/api/v1sk-ws-xxx" 这种把 Key 粘在 URL 尾巴上的写法 */
  const glued = base.match(/^(https?:\/\/[^\s]*?)(sk-[A-Za-z0-9._-]{8,}.*)$/i);
  if (glued) base = glued[1];
  if (!/^https?:\/\/[^\s/]+/i.test(base)) return "";
  base = base.replace(/\/+$/, "");
  base = base.replace(/\/compatible-mode(\/v\d+)?$/i, "");
  base = base.replace(/\/+$/, "");
  if (!/^https?:\/\/[^\s/]+/i.test(base)) return "";
  if (/\/services\/aigc\/video-generation\/video-synthesis$/i.test(base)) return base;
  if (/\/api\/v\d+$/i.test(base) || /\/v\d+$/i.test(base)) return base;
  return base + "/api/v1";
}

/* 当前配置落在哪条通道上：内置通道 id / "custom"（自建或代理地址）/ ""（没配） */
function happywanChannelOf(provider) {
  const p = provider || {};
  const picked = happywanChannelById(p.videoChannel);
  if (picked) return picked.id;
  const base = normalizeHappywanBaseUrl(p.baseUrl);
  if (!base) return "";
  for (const c of HAPPYWAN_CHANNELS) {
    if (base === normalizeHappywanBaseUrl(c.baseUrl)) return c.id;
  }
  return HAPPYWAN_CHANNEL_CUSTOM;
}

function resolveHappywanBaseUrl(provider) {
  const p = provider || {};
  const region = String(p.videoRegion || "cn-beijing").trim() || "cn-beijing";
  const ws = String(p.workspaceId || "").trim();
  /* 选了内置通道就以通道为准：地址由内置表提供，用户不必也不该再手填 */
  const picked = happywanChannelById(p.videoChannel);
  let raw = picked ? picked.baseUrl : String(p.baseUrl || "").trim();
  if (raw && /\{workspaceid\}/i.test(raw)) raw = ws ? raw.replace(/\{workspaceid\}/gi, ws) : "";
  const base = normalizeHappywanBaseUrl(raw);
  if (base) return base;
  /* 只剩业务空间的老配置：还原成它自己的专属域名（不要求新用户填）。
     workspaceId 被误填成 URL 时这条不成立 —— 那种脏值一律丢掉，别拼出双协议地址。 */
  if (ws && /^[a-z0-9-]+$/i.test(ws)) {
    return `https://${ws}.${region}.maas.aliyuncs.com/api/v1`;
  }
  return HAPPYWAN_DEFAULT_BASE_URL;
}

function isRelayHappywanProvider(provider, model) {
  const p = provider || {};
  if (String(p.source || "") !== "mtnode-relay") return false;
  const m = String(model || "").trim().toLowerCase();
  if (m) return /happywan|wan3\.0/.test(m);
  const models = Array.isArray(p.models) ? p.models : [];
  if (models.some((id) => /happywan|wan3\.0/.test(String(id || "").toLowerCase()))) return true;
  const snap = p.relay && Array.isArray(p.relay.models) ? p.relay.models : [];
  return snap.some((id) => /happywan|wan3\.0/.test(String(id || "").toLowerCase()));
}

function happywanEndpoints(provider) {
  if (provider && String(provider.source || "") === "mtnode-relay") {
    const apiRoot = String(provider.baseUrl || "").trim().replace(/\/+$/, "");
    return {
      base: apiRoot,
      apiRoot,
      createUrl: apiRoot + "/videos",
      pollTemplate: apiRoot + "/videos/{task_id}",
      listUrl: apiRoot + "/videos",
      mediaUploadUrl: apiRoot + "/videos/media",
      uploadUrl: apiRoot + "/videos/media",
      isRelayV1: true,
    };
  }
  const base = resolveHappywanBaseUrl(provider);
  let createUrl;
  let apiRoot;
  if (/\/services\/aigc\/video-generation\/video-synthesis$/i.test(base)) {
    createUrl = base;
    apiRoot = base.replace(/\/services\/aigc\/video-generation\/video-synthesis$/i, "");
  } else if (/\/api\/v1$/i.test(base) || /\/v\d+$/i.test(base)) {
    apiRoot = base;
    createUrl = base + "/services/aigc/video-generation/video-synthesis";
  } else {
    apiRoot = base + "/api/v1";
    createUrl = apiRoot + "/services/aigc/video-generation/video-synthesis";
  }
  const pollTemplate = apiRoot + "/tasks/{task_id}";

  let uploadUrl = String((provider && provider.videoUploadUrl) || "").trim();
  if (!uploadUrl) {
    let parsed = null;
    try {
      parsed = new URL(base);
    } catch {}
    const host = (parsed && parsed.hostname ? parsed.hostname : "").toLowerCase();
    const reg = String((provider && provider.videoRegion) || "").toLowerCase();
    if (host && !host.includes("aliyuncs.com")) {
      uploadUrl = parsed.origin + "/api/v1/uploads";
    } else if (
      reg === "ap-southeast-1" ||
      reg === "us-east-1" ||
      reg === "eu-central-1" ||
      reg === "ap-northeast-1" ||
      host.includes("ap-southeast-1") ||
      host.includes("us-east-1") ||
      host.includes("eu-central-1") ||
      host.includes("ap-northeast-1") ||
      host.includes("dashscope-intl")
    ) {
      uploadUrl = "https://dashscope-intl.aliyuncs.com/api/v1/uploads";
    } else {
      uploadUrl = "https://dashscope.aliyuncs.com/api/v1/uploads";
    }
  }
  return { base, apiRoot, createUrl, pollTemplate, uploadUrl };
}

function resolveMagi2BaseUrl(provider) {
  const base = String((provider && provider.baseUrl) || "").trim().replace(/\/+$/, "");
  return base || "https://api.sandai.cn";
}

function magi2Endpoints(provider, useArk) {
  const base = resolveMagi2BaseUrl(provider);
  const stripRoot = base
    .replace(/\/compatible\/ark\/api\/v3(?:\/contents\/generations\/tasks)?$/i, "")
    .replace(/\/v2\/generations$/i, "")
    .replace(/\/+$/, "");
  const uploadUrl = stripRoot + "/v1/assets";
  if (useArk) {
    return {
      base: stripRoot,
      createUrl: stripRoot + "/compatible/ark/api/v3/contents/generations/tasks",
      pollTemplate: stripRoot + "/compatible/ark/api/v3/contents/generations/tasks/{task_id}",
      uploadUrl,
      mode: "ark",
    };
  }
  return {
    base: stripRoot,
    createUrl: stripRoot + "/v2/generations",
    pollTemplate: stripRoot + "/v2/generations/{task_id}",
    uploadUrl,
    mode: "native",
  };
}

function customVideoEndpoints(provider) {
  const p = provider || {};
  const base = String(p.baseUrl || "").trim().replace(/\/+$/, "");
  const createPath =
    p.videoCreatePath != null ? String(p.videoCreatePath).trim() : "/v1/videos/generations";
  const pollPath =
    p.videoPollPath != null ? String(p.videoPollPath).trim() : "/v1/videos/{task_id}";
  const createUrl = createPath ? resolveUrl(base, createPath) : base;
  const pollTemplate = pollPath ? resolveUrl(base, pollPath) : "";
  return { base, createUrl, pollTemplate };
}

function formatApiError(status, j, text) {
  const msg =
    (j && j.error && (j.error.message || (typeof j.error === "string" ? j.error : ""))) ||
    (j && (j.message || j.error_message || j.err_msg)) ||
    "";
  const code = (j && (j.code || (j.error && j.error.code))) || "";
  if (msg) {
    return `HTTP ${status}${code ? " (" + code + ")" : ""}：${String(msg).slice(0, 400)}`;
  }
  const t = String(text || "").trim().slice(0, 400);
  return `HTTP ${status}${t ? "：" + t : ""}`;
}

async function httpJson(url, opts, abKey, timeoutMs = 120000) {
  checkAborted(abKey);
  const ent = ensureTaskEntry(abKey);
  const ac = new AbortController();
  if (ent) ent.controllers.add(ac);
  let timer = null;
  if (timeoutMs > 0) {
    timer = setTimeout(() => {
      try {
        ac.abort(new Error("请求超时"));
      } catch {}
    }, timeoutMs);
  }
  try {
    const res = await fetch(url, Object.assign({}, opts || {}, { signal: ac.signal }));
    const text = await res.text();
    let j = null;
    try {
      j = JSON.parse(text);
    } catch {}
    return { status: res.status, j, text, headers: res.headers };
  } finally {
    if (timer) clearTimeout(timer);
    if (ent) ent.controllers.delete(ac);
  }
}

/* ---------------- 出片任务的落地台账 ----------------
   断线时最贵的东西不是错误信息，是 task_id：上游已经计费、多半也已经生成完成，
   只要 id 还在就能按 id 把成片拉回来（video_url 有效 24 小时）。
   所以「解析出 taskId」的那一刻就写盘，不等成功；失败时再把 id 挂到错误对象上，
   一路传到节点上，下次谁看到这条 error 都能知道该去拉哪个任务。 */
const NET_TRANSIENT_RE =
  /fetch failed|ECONNRESET|ECONNREFUSED|ECONNABORTED|ETIMEDOUT|EAI_AGAIN|EPIPE|socket hang up|other side closed|network|terminated|aborted|too many requests|throttl|rate limit|bad gateway|service unavailable|gateway timeout|限流|请求过于频繁|系统繁忙|请求超时|超时|下载的视频文件为空|HTTP\s*(?:408|429|500|502|503|504)\b/i;

/* 可安全重试的瞬时 HTTP 状态码（限流 / 超时 / 网关波动 / 服务端瞬时错误） */
function isRetryableHttpStatus(status) {
  const s = Number(status) || 0;
  return s === 408 || s === 429 || s === 500 || s === 502 || s === 503 || s === 504;
}

/* 解析 Retry-After 响应头（兼容 Fetch Headers 与普通对象），钳制在 [2, 60] 秒 */
function retryAfterWaitSec(headers, fallbackSec) {
  const fb = Math.max(2, Math.min(60, Math.round(Number(fallbackSec) || 5)));
  if (!headers) return fb;
  let raw = "";
  try {
    if (typeof headers.get === "function") raw = headers.get("retry-after") || "";
    else if (typeof headers === "object") raw = headers["retry-after"] || headers["Retry-After"] || "";
  } catch {}
  const s = String(raw || "").trim();
  if (!s) return fb;
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    const n = Math.ceil(Number(s));
    if (Number.isFinite(n) && n > 0) return Math.max(2, Math.min(60, n));
  }
  const ts = Date.parse(s);
  if (Number.isFinite(ts)) {
    const sec = Math.ceil((ts - Date.now()) / 1000);
    if (sec > 0) return Math.max(2, Math.min(60, sec));
  }
  return fb;
}

/* 给轮询/退避间隔加随机抖动（0.85x–1.20x），消除并发任务锁步雪崩 */
function jitterMs(baseMs) {
  const n = Number(baseMs) || 0;
  if (n <= 0) return 0;
  return Math.max(100, Math.round(n * (0.85 + Math.random() * 0.35)));
}

/* 连接级抖动（不是业务错误，也不是用户点停止）：可以退避重试，不该判死任务 */
function isTransientNetError(e) {
  const m = String((e && e.message) || e || "");
  if (!m || /请求已中止/.test(m)) return false;
  return NET_TRANSIENT_RE.test(m);
}

function tagTaskId(e, taskId, taskUrl) {
  const err = e instanceof Error ? e : new Error(String(e || "未知错误"));
  if (taskId) err.taskId = String(taskId);
  if (taskUrl) err.taskUrl = String(taskUrl);
  return err;
}

/* 追加一行 JSON 到 <资产目录>/_video_tasks.jsonl：谁提交的、哪一段、什么时候、什么状态。
   写不进去也绝不影响出片主流程（台账是保险，不是依赖）。 */
function recordVideoTask(deps, wfId, rec) {
  try {
    const dir =
      deps && typeof deps.assetsDirForWf === "function"
        ? deps.assetsDirForWf(String(wfId || "default"))
        : "";
    if (!dir) return;
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(
      path.join(dir, "_video_tasks.jsonl"),
      JSON.stringify(Object.assign({ at: Date.now() }, rec)) + "\n",
      "utf8",
    );
  } catch {}
}

function downloadToFile(url, destPath, abKey, hops = 0) {
  checkAborted(abKey);
  if (hops > 5) return Promise.reject(new Error("下载视频重定向次数过多"));
  return new Promise((resolve, reject) => {
    let u;
    try {
      u = new URL(url);
    } catch {
      return reject(new Error("无效的下载地址：" + url));
    }
    const lib = u.protocol === "https:" ? https : http;
    const ent = ensureTaskEntry(abKey);
    const ac = new AbortController();
    if (ent) ent.controllers.add(ac);
    const tmp = destPath + ".tmp" + process.pid + "_" + Date.now();
    const cleanup = () => {
      try {
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      } catch {}
    };
    const rq = lib.get(u, { signal: ac.signal, headers: { Connection: "close" } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers && res.headers.location) {
        res.resume();
        if (ent) ent.controllers.delete(ac);
        const nextUrl = new URL(res.headers.location, u).toString();
        downloadToFile(nextUrl, destPath, abKey, hops + 1).then(resolve, reject);
        return;
      }
      if (res.statusCode >= 400) {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (c) => {
          if (body.length < 512) body += c;
        });
        res.on("end", () => {
          if (ent) ent.controllers.delete(ac);
          cleanup();
          reject(new Error(`下载产物失败 HTTP ${res.statusCode}${body ? "：" + body.slice(0, 200) : ""}`));
        });
        return;
      }
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      const ws = fs.createWriteStream(tmp);
      let bytes = 0;
      res.on("data", (chunk) => {
        bytes += chunk.length;
      });
      res.pipe(ws);
      ws.on("finish", () => {
        if (ent) ent.controllers.delete(ac);
        try {
          if (bytes <= 0) {
            cleanup();
            return reject(new Error("下载的视频文件为空"));
          }
          fs.renameSync(tmp, destPath);
          resolve({ path: destPath, bytes });
        } catch (err) {
          cleanup();
          reject(err);
        }
      });
      ws.on("error", (err) => {
        if (ent) ent.controllers.delete(ac);
        cleanup();
        reject(err);
      });
    });
    rq.on("error", (err) => {
      if (ent) ent.controllers.delete(ac);
      cleanup();
      reject(err);
    });
  });
}

function probeVideoDurationSec(filePath) {
  try {
    const abs = normalizeMediaSource(filePath);
    if (!abs || !fs.existsSync(abs)) return 0;
    const out = execFileSync(
      "ffprobe",
      ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", abs],
      { timeout: 5000, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
    const sec = Number(String(out || "").trim());
    return Number.isFinite(sec) && sec > 0 ? Math.round(sec * 100) / 100 : 0;
  } catch {
    return 0;
  }
}

async function uploadRelayVideoMedia(filePath, uploadUrl, apiKey, abKey, model) {
  const abs = normalizeMediaSource(filePath);
  if (!abs || !fs.existsSync(abs)) throw new Error("待上传文件不存在：" + abs);
  const ext = (path.extname(abs).replace(/^\./, "") || "mp4").toLowerCase();
  const mime = mimeFromPath(abs);
  const buf = fs.readFileSync(abs);
  const headers = {
    Authorization: "Bearer " + apiKey,
    "Content-Type": mime,
    "X-Media-Ext": ext,
    Accept: "application/json",
  };
  if (model) headers["X-Media-Model"] = String(model).trim();
  const maxAttempts = 3;
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    checkAborted(abKey);
    try {
      const res = await httpJson(
        uploadUrl,
        {
          method: "POST",
          headers,
          body: buf,
        },
        abKey,
        300000,
      );
      if (isRetryableHttpStatus(res.status) && attempt < maxAttempts) {
        const waitSec = retryAfterWaitSec(res.headers, 2 * attempt);
        await sleepAbortable(jitterMs(waitSec * 1000), abKey);
        continue;
      }
      if (res.status >= 400 || !res.j || !res.j.url) {
        throw new Error("上传参考媒体至中转站失败：" + formatApiError(res.status, res.j, res.text));
      }
      return String(res.j.url).trim();
    } catch (e) {
      lastErr = e;
      if (!isTransientNetError(e) || attempt >= maxAttempts) throw e;
      await sleepAbortable(jitterMs(2000 * attempt), abKey);
    }
  }
  throw lastErr || new Error("上传参考媒体至中转站失败");
}

async function uploadDashscopeOss(filePath, model, endpoints, apiKey, abKey) {
  const abs = normalizeMediaSource(filePath);
  if (!abs || !fs.existsSync(abs)) throw new Error("待上传文件不存在：" + abs);
  const policyUrl =
    endpoints.uploadUrl +
    "?action=getPolicy&model=" +
    encodeURIComponent(model || "happywan");
  const maxAttempts = 3;
  let pol = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    checkAborted(abKey);
    try {
      pol = await httpJson(
        policyUrl,
        {
          method: "GET",
          headers: {
            Authorization: "Bearer " + apiKey,
            "Content-Type": "application/json",
          },
        },
        abKey,
        60000,
      );
      if (isRetryableHttpStatus(pol.status) && attempt < maxAttempts) {
        const waitSec = retryAfterWaitSec(pol.headers, 2 * attempt);
        await sleepAbortable(jitterMs(waitSec * 1000), abKey);
        continue;
      }
      break;
    } catch (e) {
      if (!isTransientNetError(e) || attempt >= maxAttempts) throw e;
      await sleepAbortable(jitterMs(2000 * attempt), abKey);
    }
  }
  if (!pol || pol.status >= 400 || !pol.j) {
    throw new Error("获取百炼 OSS 上传凭证失败：" + formatApiError(pol && pol.status, pol && pol.j, pol && pol.text));
  }
  const d = pol.j.data || pol.j;
  if (!d || !d.upload_host || !d.upload_dir || !d.policy || !d.signature || !d.oss_access_key_id) {
    throw new Error("百炼 OSS 上传凭证缺少必要字段");
  }
  const fileName = path.basename(abs).replace(/[^\w.-]/g, "_") || "media.bin";
  const key = String(d.upload_dir).replace(/\/+$/, "") + "/" + Date.now() + "_" + fileName;
  const buf = fs.readFileSync(abs);
  const mime = mimeFromPath(abs);

  let up = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    checkAborted(abKey);
    const fd = new FormData();
    fd.append("OSSAccessKeyId", String(d.oss_access_key_id));
    fd.append("Signature", String(d.signature));
    fd.append("policy", String(d.policy));
    if (d.x_oss_object_acl != null) fd.append("x-oss-object-acl", String(d.x_oss_object_acl));
    if (d.x_oss_forbid_overwrite != null) {
      fd.append("x-oss-forbid-overwrite", String(d.x_oss_forbid_overwrite));
    }
    fd.append("key", key);
    fd.append("success_action_status", "200");
    fd.append("file", new Blob([buf], { type: mime }), fileName);
    try {
      up = await httpJson(String(d.upload_host), { method: "POST", body: fd }, abKey, 300000);
      if (isRetryableHttpStatus(up.status) && attempt < maxAttempts) {
        const waitSec = retryAfterWaitSec(up.headers, 2 * attempt);
        await sleepAbortable(jitterMs(waitSec * 1000), abKey);
        continue;
      }
      break;
    } catch (e) {
      if (!isTransientNetError(e) || attempt >= maxAttempts) throw e;
      await sleepAbortable(jitterMs(2000 * attempt), abKey);
    }
  }
  if (!up || up.status >= 400) {
    throw new Error("上传媒体至百炼 OSS 失败：" + formatApiError(up && up.status, up && up.j, up && up.text));
  }
  return "oss://" + key;
}

async function uploadSandaiAsset(filePath, uploadUrl, apiKey, abKey) {
  const abs = normalizeMediaSource(filePath);
  if (!abs || !fs.existsSync(abs)) throw new Error("待上传文件不存在：" + abs);
  const buf = fs.readFileSync(abs);
  const mime = mimeFromPath(abs);
  const fileName = path.basename(abs) || "asset.bin";
  const fd = new FormData();
  fd.append("file", new Blob([buf], { type: mime }), fileName);
  const res = await httpJson(
    uploadUrl,
    {
      method: "POST",
      headers: { Authorization: "Bearer " + apiKey },
      body: fd,
    },
    abKey,
    300000,
  );
  if (res.status >= 400) {
    throw new Error("上传 MAGI-2 素材失败：" + formatApiError(res.status, res.j, res.text));
  }
  const id = res.j && (res.j.id != null ? res.j.id : res.j.data && res.j.data.id);
  if (id == null || String(id).trim() === "") {
    throw new Error("MAGI-2 素材上传成功但未返回 assetId");
  }
  return String(id).trim();
}

function classifyVideoMedia(spec) {
  const vo = (spec && spec.videoOpts) || {};
  const mode = String(vo.mediaMode || "auto").trim().toLowerCase() || "auto";
  const imgs = (Array.isArray(spec && spec.images) ? spec.images : [])
    .map(normalizeMediaSource)
    .filter(Boolean);
  const vids = (Array.isArray(spec && spec.videos) ? spec.videos : [])
    .map(normalizeMediaSource)
    .filter(Boolean);
  const auds = (Array.isArray(spec && spec.audios) ? spec.audios : [])
    .map(normalizeMediaSource)
    .filter((u) => u && !/^aligned:\/\//i.test(u));

  let firstFrame = normalizeMediaSource(vo.firstFrameUrl || "");
  let lastFrame = normalizeMediaSource(vo.lastFrameUrl || "");
  let refImages = [];
  const refVideos = vids.slice();
  const refAudios = auds.slice();

  if (mode === "frames" || mode === "first_last") {
    if (!firstFrame && !lastFrame) {
      if (imgs[0]) firstFrame = imgs[0];
      if (imgs[1]) lastFrame = imgs[1];
    }
  } else if (mode === "first_only") {
    if (!firstFrame && imgs[0]) firstFrame = imgs[0];
  } else if (mode === "last_only") {
    if (!lastFrame && imgs[0]) lastFrame = imgs[0];
  } else {
    refImages = imgs.slice();
  }

  return {
    mode,
    firstFrame,
    lastFrame,
    refImages,
    refVideos,
    refAudios,
  };
}

function validateHappywanMedia(media) {
  const hasFrames = !!(media.firstFrame || media.lastFrame);
  const hasRefs =
    media.refImages.length > 0 ||
    media.refVideos.length > 0 ||
    media.refAudios.length > 0;
  if (hasFrames && hasRefs) {
    throw new Error(
      "HappyWan 不允许在同一请求中混用首尾帧（first_frame/last_frame）与全能参考素材（reference_*），请在节点设置中切换素材模式或断开多余参考连线",
    );
  }
  if (media.refImages.length > 50) {
    throw new Error("HappyWan 最多支持 50 张参考图片（当前 " + media.refImages.length + " 张）");
  }
  if (media.refVideos.length > 10) {
    throw new Error("HappyWan 最多支持 10 个参考视频（当前 " + media.refVideos.length + " 个）");
  }
  if (media.refAudios.length > 10) {
    throw new Error("HappyWan 最多支持 10 个参考音频（当前 " + media.refAudios.length + " 个）");
  }
  const total = media.refImages.length + media.refVideos.length + media.refAudios.length;
  if (total > 70) {
    throw new Error("HappyWan 全能参考素材总数上限为 70 个（当前 " + total + " 个）");
  }
}

function validateMagi2MediaAndPrompt(media, prompt) {
  if (!String(prompt || "").trim()) {
    throw new Error("MAGI-2 需要非空文本提示词（Prompt）");
  }
  if (String(prompt).length > 15000) {
    throw new Error("MAGI-2 提示词长度不能超过 15000 个字符");
  }
  const hasFrames = !!(media.firstFrame || media.lastFrame);
  const hasRefs =
    media.refImages.length > 0 ||
    media.refVideos.length > 0 ||
    media.refAudios.length > 0;
  if (hasFrames && hasRefs) {
    throw new Error(
      "MAGI-2 不允许在同一请求中混用首尾帧（first_frame/last_frame）与多模态参考素材（reference_*）",
    );
  }
  if (media.lastFrame && !media.firstFrame) {
    throw new Error("MAGI-2 指定尾帧时必须同时提供首帧");
  }
  if (media.refImages.length > 10) {
    throw new Error("MAGI-2 最多支持 10 张参考图片（当前 " + media.refImages.length + " 张）");
  }
  if (media.refVideos.length > 5) {
    throw new Error("MAGI-2 最多支持 5 个参考视频（当前 " + media.refVideos.length + " 个）");
  }
  if (media.refAudios.length > 5) {
    throw new Error("MAGI-2 最多支持 5 个参考音频（当前 " + media.refAudios.length + " 个）");
  }
  const total = media.refImages.length + media.refVideos.length + media.refAudios.length;
  if (total > 20) {
    throw new Error("MAGI-2 参考素材总数上限为 20 个（当前 " + total + " 个）");
  }
}

function buildHappywanRequest(spec, resolvedMedia, endpoints, apiKey) {
  const vo = (spec && spec.videoOpts) || {};
  const prompt = String((spec && spec.prompt) || "").trim();
  const negPrompt = String(vo.negativePrompt || "").trim();
  const mediaArr = [];
  if (resolvedMedia.firstFrame) mediaArr.push({ type: "first_frame", url: resolvedMedia.firstFrame });
  if (resolvedMedia.lastFrame) mediaArr.push({ type: "last_frame", url: resolvedMedia.lastFrame });
  for (const u of resolvedMedia.refImages) mediaArr.push({ type: "reference_image", url: u });
  for (const u of resolvedMedia.refVideos) mediaArr.push({ type: "reference_video", url: u });
  for (const u of resolvedMedia.refAudios) mediaArr.push({ type: "reference_audio", url: u });

  const isRelayV1 = !!(endpoints && endpoints.isRelayV1);
  if (isRelayV1 && prompt.length > 25000) {
    throw new Error("HappyWan 提示词长度不能超过 25000 个字符（当前 " + prompt.length + " 字符）");
  }
  const input = {};
  if (prompt) input.prompt = prompt;
  if (negPrompt) input.negative_prompt = negPrompt;
  if (mediaArr.length) input.media = mediaArr;

  const modelName = String((spec && spec.model) || "happywan").trim() || "happywan";
  const maxDur = /wan3\.0/i.test(modelName) ? 30 : 45;
  const taskType = VALID_HAPPYWAN_TASKS.has(String(vo.taskType || ""))
    ? String(vo.taskType)
    : "auto";
  const resUpper = String(vo.resolution || "1080P").toUpperCase();
  const resolution = VALID_HAPPYWAN_RES.has(resUpper) ? resUpper : "1080P";
  const ratioRaw = String(vo.ratio || "adaptive").trim();
  let ratio = VALID_HAPPYWAN_RATIOS.has(ratioRaw) ? ratioRaw : "adaptive";
  const durRaw = vo.duration != null ? Math.round(Number(vo.duration)) : -1;
  let duration =
    durRaw === -1 || !Number.isFinite(durRaw)
      ? -1
      : Math.max(2, Math.min(maxDur, durRaw));
  if (isRelayV1) {
    if (taskType === "edit") {
      ratio = "adaptive";
      duration = -1;
    } else if (taskType === "extend") {
      ratio = "adaptive";
    }
  }
  const fmtRaw = String(vo.outputFormat || "mp4").toLowerCase();
  const outputFormat = VALID_HAPPYWAN_FORMATS.has(fmtRaw) ? fmtRaw : "mp4";

  const parameters = {
    reference_task_type: taskType,
    resolution,
    ratio,
    duration,
    audio: vo.audio !== false,
    output_format: outputFormat,
    return_last_frame: !!vo.returnLastFrame,
    watermark: !!vo.watermark,
  };
  const shot = String(vo.shotType || "").trim().toLowerCase();
  if (shot === "single" || shot === "multi") {
    parameters.shot_type = shot;
  }
  /* 铁律：HappyWan 严禁下发 seed 与 prompt_extend（上游返回 HTTP 400） */

  const headers = isRelayV1
    ? {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
      }
    : {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
        "X-DashScope-Async": "enable",
      };
  if (!isRelayV1 && mediaArr.some((m) => String(m.url || "").startsWith("oss://"))) {
    headers["X-DashScope-OssResourceResolve"] = "enable";
  }

  const body = {
    model: String((spec && spec.model) || "happywan").trim() || "happywan",
    input,
    parameters,
  };
  if (isRelayV1 && Number(resolvedMedia && resolvedMedia._inputVideoSec) > 0) {
    body._mtnode = { inputVideoSec: Math.round(Number(resolvedMedia._inputVideoSec) * 100) / 100 };
  }

  return {
    method: "POST",
    url: endpoints.createUrl,
    pollTemplate: endpoints.pollTemplate,
    headers,
    body,
  };
}

function buildMagi2Request(spec, resolvedMedia, endpoints, apiKey) {
  const vo = (spec && spec.videoOpts) || {};
  const prompt = String((spec && spec.prompt) || "").trim();
  const durNum = Number(vo.duration);
  const duration =
    Number.isFinite(durNum) && durNum >= 4
      ? Math.max(4, Math.min(30, Math.round(durNum)))
      : 5;
  const ratioRaw = String(vo.ratio || "16:9").trim();
  const ratio = VALID_RATIOS.has(ratioRaw) ? ratioRaw : "16:9";
  const generateAudio = vo.audio !== false;
  const seedRaw = vo.seed != null ? Math.round(Number(vo.seed)) : -1;
  const hasSeed = Number.isFinite(seedRaw) && seedRaw >= 0 && seedRaw <= 4294967295;
  const headers = {
    Authorization: "Bearer " + apiKey,
    "Content-Type": "application/json",
  };

  if (endpoints.mode === "ark") {
    const content = [{ type: "text", text: prompt }];
    const toArkUrl = (item) =>
      item && item.assetId ? "asset://" + item.assetId : String((item && item.url) || item || "");
    if (resolvedMedia.firstFrame) {
      content.push({
        type: "image_url",
        role: "first_frame",
        image_url: { url: toArkUrl(resolvedMedia.firstFrame) },
      });
    }
    if (resolvedMedia.lastFrame) {
      content.push({
        type: "image_url",
        role: "last_frame",
        image_url: { url: toArkUrl(resolvedMedia.lastFrame) },
      });
    }
    for (const r of resolvedMedia.refImages) {
      content.push({
        type: "image_url",
        role: "reference_image",
        image_url: { url: toArkUrl(r) },
      });
    }
    for (const r of resolvedMedia.refVideos) {
      content.push({
        type: "video_url",
        role: "reference_video",
        video_url: { url: toArkUrl(r) },
      });
    }
    for (const r of resolvedMedia.refAudios) {
      content.push({
        type: "audio_url",
        role: "reference_audio",
        audio_url: { url: toArkUrl(r) },
      });
    }
    const body = {
      model: String((spec && spec.model) || "magi-2").trim() || "magi-2",
      content,
      duration,
      ratio,
      resolution: "1080p",
      generate_audio: generateAudio,
    };
    if (hasSeed) body.seed = seedRaw;
    /* 铁律：MAGI-2 Ark 严禁传入 watermark 字段（含 false 也会 400） */
    return {
      method: "POST",
      url: endpoints.createUrl,
      pollTemplate: endpoints.pollTemplate,
      headers,
      body,
    };
  }

  /* Native V2 /v2/generations */
  const parts = [{ type: "text", text: prompt }];
  const refObj = (item) =>
    item && item.assetId ? { assetId: String(item.assetId) } : { url: String((item && item.url) || item || "") };
  for (const r of resolvedMedia.refImages) {
    parts.push({ type: "reference_image", image: refObj(r) });
  }
  for (const r of resolvedMedia.refVideos) {
    parts.push({ type: "reference_video", video: refObj(r) });
  }
  for (const r of resolvedMedia.refAudios) {
    parts.push({ type: "reference_audio", audio: refObj(r) });
  }
  const body = {
    model: String((spec && spec.model) || "magi-2").trim() || "magi-2",
    parts,
    duration,
    aspectRatio: ratio,
    resolution: "1080p",
    generateAudio,
  };
  if (vo.enhancePrompt === true || vo.enhancePrompt === "true") body.enhancePrompt = true;
  else if (vo.enhancePrompt === false || vo.enhancePrompt === "false") body.enhancePrompt = false;
  if (hasSeed) body.seed = seedRaw;
  /* 铁律：MAGI-2 严禁传入 watermark 字段 */
  return {
    method: "POST",
    url: endpoints.createUrl,
    pollTemplate: endpoints.pollTemplate,
    headers,
    body,
  };
}

function buildCustomVideoRequest(spec, resolvedMedia, endpoints, apiKey, provider) {
  const vo = (spec && spec.videoOpts) || {};
  const prompt = String((spec && spec.prompt) || "").trim();
  const headers = {
    Authorization: "Bearer " + apiKey,
    "Content-Type": "application/json",
  };
  const extraHdrs = parseJsonSafe(provider && provider.videoHeadersJson, "自定义请求头 JSON");
  if (extraHdrs) {
    for (const [k, v] of Object.entries(extraHdrs)) {
      if (v != null) headers[String(k)] = String(v);
    }
  }
  const body = {
    model: String((spec && spec.model) || "").trim() || undefined,
    prompt,
  };
  const neg = String(vo.negativePrompt || "").trim();
  if (neg) body.negative_prompt = neg;
  const dur = Number(vo.duration);
  if (Number.isFinite(dur) && dur > 0) body.duration = Math.round(dur);
  const res = String(vo.resolution || "").trim();
  if (res && res.toLowerCase() !== "auto") body.resolution = res;
  const ratio = String(vo.ratio || "").trim();
  if (ratio && ratio !== "adaptive") body.aspect_ratio = ratio;
  if (typeof vo.audio === "boolean") body.generate_audio = vo.audio;
  const seed = Number(vo.seed);
  if (Number.isFinite(seed) && seed >= 0) body.seed = Math.round(seed);
  if (resolvedMedia.firstFrame) body.first_frame_url = resolvedMedia.firstFrame;
  if (resolvedMedia.lastFrame) body.last_frame_url = resolvedMedia.lastFrame;
  if (resolvedMedia.refImages.length) body.image_urls = resolvedMedia.refImages;
  if (resolvedMedia.refVideos.length) body.video_urls = resolvedMedia.refVideos;
  if (resolvedMedia.refAudios.length) body.audio_urls = resolvedMedia.refAudios;

  const provExtra = parseJsonSafe(provider && provider.videoExtraBodyJson, "服务商额外请求体 JSON");
  if (provExtra) Object.assign(body, provExtra);
  const nodeExtra = parseJsonSafe(vo.extraParams, "节点额外参数 JSON");
  if (nodeExtra) Object.assign(body, nodeExtra);

  return {
    method: "POST",
    url: endpoints.createUrl,
    pollTemplate: endpoints.pollTemplate,
    headers,
    body,
  };
}

function extractTaskId(j) {
  if (!j || typeof j !== "object") return "";
  return String(
    (j.output && j.output.task_id) ||
      (j.data && (j.data.task_id || j.data.id)) ||
      j.task_id ||
      j.taskId ||
      j.id ||
      "",
  ).trim();
}

function extractTaskStatus(j) {
  if (!j || typeof j !== "object") return "";
  return String(
    (j.output && j.output.task_status) ||
      (j.data && (j.data.status || j.data.task_status)) ||
      j.task_status ||
      j.status ||
      "",
  )
    .trim()
    .toUpperCase();
}

function extractVideoResultFields(j) {
  if (!j || typeof j !== "object") return {};
  const out = j.output || {};
  const data = j.data || {};
  const res = data.result || j.result || {};
  const content = j.content || {};
  const outArr = Array.isArray(j.outputs) ? j.outputs : [];
  const firstOut = outArr[0] || {};
  const videoUrl = String(
    out.video_url ||
      out.result_url ||
      out.videoUrl ||
      content.video_url ||
      content.videoUrl ||
      res.video_url ||
      res.videoUrl ||
      data.video_url ||
      data.videoUrl ||
      firstOut.video_url ||
      firstOut.videoUrl ||
      (firstOut.video && firstOut.video.url) ||
      firstOut.url ||
      j.video_url ||
      j.videoUrl ||
      j.result_url ||
      (Array.isArray(j.data) && j.data[0] && (j.data[0].url || j.data[0].video_url)) ||
      j.url ||
      "",
  ).trim();
  const lastFrameUrl = String(
    out.last_frame_url ||
      out.lastFrameUrl ||
      content.last_frame_url ||
      res.last_frame_url ||
      data.last_frame_url ||
      data.lastFrameUrl ||
      j.last_frame_url ||
      j.lastFrameUrl ||
      "",
  ).trim();
  const videoBase64 = String(
    out.video_base64 ||
      data.b64_json ||
      data.video_base64 ||
      j.video_base64 ||
      j.b64_json ||
      "",
  ).trim();
  const errMsg = String(
    out.message ||
      (j.error && (j.error.message || (typeof j.error === "string" ? j.error : ""))) ||
      data.error_message ||
      j.error_message ||
      j.message ||
      "",
  ).trim();
  const actualPrompt = String(out.actual_prompt || j.actual_prompt || "").trim();
  const duration = Number(out.duration || res.duration || j.duration || j.seconds || 0) || undefined;
  const resolution = String(out.resolution || res.resolution || j.resolution || "").trim() || undefined;
  return {
    videoUrl,
    lastFrameUrl,
    videoBase64,
    errMsg,
    actualPrompt,
    duration,
    resolution,
    usage: j.usage || null,
  };
}

function inferVideoExt(videoUrl, outputFormat) {
  const m = String(videoUrl || "").match(/\.([a-z0-9]{2,5})(?:[?#].*)?$/i);
  if (m) {
    const e = m[1].toLowerCase();
    if (e === "mp4" || e === "mov" || e === "webm" || e === "mkv") return e;
  }
  const f = String(outputFormat || "mp4").toLowerCase();
  return f === "mov" ? "mov" : "mp4";
}

function providerStrategyOf(provider, model) {
  const t = String((provider && provider.type) || "").toLowerCase();
  if (t === "video_happywan") return "happywan";
  if (isRelayHappywanProvider(provider, model)) return "happywan";
  if (t === "video_kling_mcp") return "kling_mcp";
  if (AIGC_MCP_STRATEGY_BY_TYPE[t]) return AIGC_MCP_STRATEGY_BY_TYPE[t];
  if (t === "video_magi2") return "magi2";
  if (t === "video_custom") return "custom";
  const m = String(model || "").toLowerCase();
  if (/happywan|wan3\.0/.test(m)) return "happywan";
  if (m.includes("magi-2") || m.includes("magi2")) return "magi2";
  return "custom";
}

async function resolveHappywanMedia(media, model, endpoints, apiKey, abKey, emitProgress, nodeId) {
  const total =
    (media.firstFrame ? 1 : 0) +
    (media.lastFrame ? 1 : 0) +
    media.refImages.length +
    media.refVideos.length +
    media.refAudios.length;
  let done = 0;

  const isRelayV1 = !!(endpoints && endpoints.isRelayV1);
  const totalImgCount =
    (media.firstFrame ? 1 : 0) + (media.lastFrame ? 1 : 0) + media.refImages.length;
  let inputVideoSec = 0;

  const resolveOne = async (src, kind) => {
    if (!src || isRemoteOrDataUrl(src)) return src;
    const abs = normalizeMediaSource(src);
    if (!fs.existsSync(abs)) throw new Error("参考媒体文件不存在：" + abs);
    const stat = fs.statSync(abs);
    if (isRelayV1) {
      if (kind === "video") {
        inputVideoSec += probeVideoDurationSec(abs);
        done++;
        if (emitProgress) {
          emitProgress({
            nodeId,
            stage: "upload",
            message: `上传参考视频（${done}/${Math.max(done, total)}）…`,
          });
        }
        return await uploadRelayVideoMedia(abs, endpoints.mediaUploadUrl, apiKey, abKey, model);
      }
      const maxInlineBytes = 4 * 1024 * 1024;
      if (kind === "image" && stat.size <= maxInlineBytes && totalImgCount <= 8) {
        return fileToDataUri(abs);
      }
      if (kind === "audio" && stat.size <= maxInlineBytes) {
        return fileToDataUri(abs);
      }
      done++;
      if (emitProgress) {
        emitProgress({
          nodeId,
          stage: "upload",
          message: `上传参考${kind === "audio" ? "音频" : "图片"}（${done}/${Math.max(done, total)}）…`,
        });
      }
      return await uploadRelayVideoMedia(abs, endpoints.mediaUploadUrl, apiKey, abKey, model);
    }
    if (kind === "image" && stat.size <= 10 * 1024 * 1024) {
      return fileToDataUri(abs);
    }
    done++;
    if (emitProgress) {
      emitProgress({
        nodeId,
        stage: "upload",
        message: `上传参考${kind === "video" ? "视频" : kind === "audio" ? "音频" : "图片"}（${done}/${Math.max(done, total)}）…`,
      });
    }
    try {
      return await uploadDashscopeOss(abs, model, endpoints, apiKey, abKey);
    } catch (err) {
      if (kind !== "video" && stat.size <= 10 * 1024 * 1024) {
        return fileToDataUri(abs);
      }
      throw err;
    }
  };

  return {
    firstFrame: await resolveOne(media.firstFrame, "image"),
    lastFrame: await resolveOne(media.lastFrame, "image"),
    refImages: await Promise.all(media.refImages.map((u) => resolveOne(u, "image"))),
    refVideos: await Promise.all(media.refVideos.map((u) => resolveOne(u, "video"))),
    refAudios: await Promise.all(media.refAudios.map((u) => resolveOne(u, "audio"))),
    _inputVideoSec: inputVideoSec,
  };
}

async function resolveMagi2Media(media, endpoints, apiKey, abKey, emitProgress, nodeId) {
  let count = 0;
  const resolveOne = async (src, label) => {
    if (!src) return null;
    if (/^https?:\/\//i.test(src) || /^asset:\/\//i.test(src)) {
      return { url: src };
    }
    if (/^data:/i.test(src)) {
      throw new Error("MAGI-2 不支持直接传 Base64 data URL，请提供本机文件路径或公网 HTTP(S) 地址");
    }
    count++;
    if (emitProgress) {
      emitProgress({
        nodeId,
        stage: "upload",
        message: `上传 MAGI-2 ${label}（${count}）…`,
      });
    }
    const assetId = await uploadSandaiAsset(src, endpoints.uploadUrl, apiKey, abKey);
    return { assetId };
  };

  const out = {
    firstFrame: await resolveOne(media.firstFrame, "首帧图"),
    lastFrame: await resolveOne(media.lastFrame, "尾帧图"),
    refImages: [],
    refVideos: [],
    refAudios: [],
  };
  for (const r of media.refImages) out.refImages.push(await resolveOne(r, "参考图"));
  for (const r of media.refVideos) out.refVideos.push(await resolveOne(r, "参考视频"));
  for (const r of media.refAudios) out.refAudios.push(await resolveOne(r, "参考音频"));
  return out;
}

function resolveCustomMedia(media) {
  const conv = (src) => {
    if (!src || isRemoteOrDataUrl(src)) return src;
    return fileToDataUri(src);
  };
  return {
    firstFrame: conv(media.firstFrame),
    lastFrame: conv(media.lastFrame),
    refImages: media.refImages.map(conv),
    refVideos: media.refVideos.map(conv),
    refAudios: media.refAudios.map(conv),
  };
}

async function callVideoApi(spec, deps) {
  const provider = (spec && spec.provider) || {};
  const strategy = providerStrategyOf(provider, spec && spec.model);
  if (strategy === "kling_mcp") {
    const abKey = String((spec && spec.abKey) || "");
    try {
      const km = resolveKlingMcpInstance(deps);
      if (!km || typeof km.callKlingMcpVideo !== "function") {
        throw new Error("未初始化可灵 MCP 客户端");
      }
      return await km.callKlingMcpVideo(spec, deps, {
        ensureTaskEntry,
        checkAborted,
        sleepAbortable,
        isTransientNetError,
        tagTaskId,
        recordVideoTask,
        downloadToFile,
        inferVideoExt,
        normalizeMediaSource,
        mimeFromPath,
        classifyVideoMedia,
      });
    } finally {
      cleanupTaskEntry(abKey);
    }
  }
  if (AIGC_MCP_STRATEGIES.has(strategy)) {
    const abKey = String((spec && spec.abKey) || "");
    try {
      const adapter = resolveAigcAdapter(provider, deps);
      if (!adapter || typeof adapter.callVideo !== "function") {
        throw new Error("未初始化平台 MCP 适配器：" + String(provider.type || strategy));
      }
      return await adapter.callVideo(spec, deps, {
        ensureTaskEntry,
        checkAborted,
        sleepAbortable,
        isTransientNetError,
        tagTaskId,
        recordVideoTask,
        downloadToFile,
        inferVideoExt,
        normalizeMediaSource,
        mimeFromPath,
        fileToDataUri,
        classifyVideoMedia,
      });
    } finally {
      cleanupTaskEntry(abKey);
    }
  }
  const apiKey = String(
    (deps && typeof deps.apiKeyOf === "function" ? deps.apiKeyOf(provider) : provider.apiKey) || "",
  ).trim();
  if (!apiKey) {
    throw new Error("未配置 API Key（请在「设置 · 提供商」中填写）");
  }
  const abKey = String((spec && spec.abKey) || "");
  const nodeId = String((spec && spec.nodeId) || "");
  const emitProgress =
    deps && typeof deps.emitProgress === "function"
      ? deps.emitProgress
      : deps && typeof deps.onProgress === "function"
        ? deps.onProgress
        : null;
  const media = classifyVideoMedia(spec);

  try {
    let req;
    let pollIntervalMs = 5000;
    let finalJson = {};
    let extracted = {};
    let taskId = "";
    /* 断点续联：应用意外退出后本地轮询状态没了，但云端任务还在跑（task_id 24 小时内可查）。
       带上 resumeTaskId 时**不重新提交、不重传素材、不重复计费**，直接接着轮询同一条任务
       并下载成片 —— 走的就是下面那段一模一样的轮询 / 下载 / 落盘。 */
    const resumeTaskId = String((spec && spec.resumeTaskId) || "").trim();

    if (resumeTaskId) {
      if (strategy !== "happywan") {
        throw new Error("断点续联目前只支持 HappyWan（当前服务商策略：" + strategy + "）");
      }
      const endpoints = happywanEndpoints(provider);
      req = {
        url: "",
        method: "GET",
        pollTemplate: endpoints.pollTemplate,
        headers: { Authorization: "Bearer " + apiKey, Accept: "application/json" },
      };
      pollIntervalMs = endpoints.isRelayV1
        ? Math.max(5000, Number(provider.videoPollIntervalMs) || 10000)
        : Math.max(50, Number(provider.videoPollIntervalMs) || 8000);
      taskId = resumeTaskId;
      recordVideoTask(deps, spec && spec.wfId, {
        phase: "resumed",
        taskId,
        nodeId,
        model: String((spec && spec.model) || ""),
        providerId: String((spec && spec.providerId) || ""),
      });
      if (emitProgress) {
        emitProgress({
          nodeId,
          stage: "resume",
          taskId,
          message: "断点续联 · 接着轮询 " + taskId,
        });
      }
    } else {

      if (strategy === "happywan") {
        validateHappywanMedia(media);
        const endpoints = happywanEndpoints(provider);
        const resolved = await resolveHappywanMedia(
          media,
          spec && spec.model,
          endpoints,
          apiKey,
          abKey,
          emitProgress,
          nodeId,
        );
        req = buildHappywanRequest(spec, resolved, endpoints, apiKey);
        pollIntervalMs = endpoints.isRelayV1
          ? Math.max(5000, Number(provider.videoPollIntervalMs) || 10000)
          : Math.max(50, Number(provider.videoPollIntervalMs) || 8000);
      } else if (strategy === "magi2") {
        validateMagi2MediaAndPrompt(media, spec && spec.prompt);
        const epMode = String(provider.videoEndpointMode || "auto").trim().toLowerCase();
        const useArk =
          epMode === "ark" || (epMode === "auto" && !!(media.firstFrame || media.lastFrame));
        const endpoints = magi2Endpoints(provider, useArk);
        const resolved = await resolveMagi2Media(
          media,
          endpoints,
          apiKey,
          abKey,
          emitProgress,
          nodeId,
        );
        req = buildMagi2Request(spec, resolved, endpoints, apiKey);
        pollIntervalMs = Math.max(50, Number(provider.videoPollIntervalMs) || 8000);
      } else {
        const endpoints = customVideoEndpoints(provider);
        if (!endpoints.createUrl) {
          throw new Error("未配置自定义视频 API 接口地址（设置 · 提供商）");
        }
        const resolved = resolveCustomMedia(media);
        req = buildCustomVideoRequest(spec, resolved, endpoints, apiKey, provider);
        const sec = Number(provider.videoPollIntervalSec);
        pollIntervalMs = Number.isFinite(sec) && sec > 0 ? sec * 1000 : Number(provider.videoPollIntervalMs) || 5000;
      }

      if (emitProgress) {
        emitProgress({ nodeId, stage: "submit", message: "提交视频生成任务…" });
      }
      /* 提交前先记一笔：万一这一 POST 断在半路，服务端可能已经下单而客户端没有 id，
         这条记录至少留下「哪一段、什么时候提交的」，便于事后按账号认领（见 _tools/happywan_recover.js） */
      recordVideoTask(deps, spec && spec.wfId, {
        phase: "submitting",
        nodeId,
        model: String((spec && spec.model) || ""),
        providerId: String((spec && spec.providerId) || ""),
        promptHead: String((spec && spec.prompt) || "").slice(0, 120),
      });
      let created;
      const submitBackoffs = [2, 5, 10];
      for (let subAttempt = 1; ; subAttempt++) {
        try {
          created = await httpJson(
            req.url,
            {
              method: req.method,
              headers: req.headers,
              body: JSON.stringify(req.body),
            },
            abKey,
            120000,
          );
        } catch (e) {
          /* 提交阶段网络断线可能已经下单计费（submitUncertain），严禁自动重试提交 */
          const err = e instanceof Error ? e : new Error(String(e));
          err.submitUncertain = true;
          err.hint =
            "提交请求断在半路，服务端可能已经下单计费。稍后可用 _tools/happywan_recover.js 按账号认领这条成片，不要急着重跑。";
          throw err;
        }
        /* 仅对服务端明确拒单（未建单）的可重试 HTTP 408/429/5xx 退避重试 */
        if (isRetryableHttpStatus(created.status) && subAttempt <= submitBackoffs.length) {
          const waitSec = retryAfterWaitSec(created.headers, submitBackoffs[subAttempt - 1]);
          if (emitProgress) {
            emitProgress({
              nodeId,
              stage: "submit",
              message: `提交遇限流/繁忙(HTTP ${created.status})，${waitSec}s 后重试（${subAttempt}/${submitBackoffs.length}）…`,
            });
          }
          await sleepAbortable(jitterMs(waitSec * 1000), abKey);
          continue;
        }
        break;
      }
      if (created.status >= 400) {
        throw new Error(formatApiError(created.status, created.j, created.text));
      }

      finalJson = created.j || {};
      extracted = extractVideoResultFields(finalJson);
      taskId = extractTaskId(finalJson);

      /* 拿到 id 立刻落盘 + 报给渲染层：从这一刻起，无论轮询怎么抖、下载怎么断、
         应用怎么被关，这条任务都还找得回来（task_id 能查 24 小时）。 */
      if (taskId) {
        recordVideoTask(deps, spec && spec.wfId, {
          phase: "submitted",
          taskId,
          nodeId,
          model: String((spec && spec.model) || ""),
          providerId: String((spec && spec.providerId) || ""),
        });
        if (emitProgress) {
          emitProgress({ nodeId, stage: "submitted", taskId, message: "任务已提交 · " + taskId });
        }
      }
    } /* end: 新提交（非断点续联） */

    /* 若创建接口直接回出成品（同步自定义 API），无需轮询 */
    if (!extracted.videoUrl && !extracted.videoBase64) {
      if (!taskId) {
        throw new Error("视频接口未返回 task_id 且无视频结果");
      }
      if (!req.pollTemplate) {
        throw new Error("服务商未配置轮询路径模板（videoPollPath），无法查询任务 " + taskId);
      }
      const pollUrl = req.pollTemplate.replace(/\{(?:task_id|id|taskId)\}/g, encodeURIComponent(taskId));
      const pollHeaders = {
        Authorization: req.headers.Authorization,
        Accept: "application/json",
      };
      const startedAt = Date.now();
      /* 视频生成不设轮询超时：上游任务已经计费，超时放弃等于把已花的钱丢掉。
         只有「用户点停止（checkAborted）」或任务真的失败/完成才收场。 */
      const pollMaxRetries = 12;
      while (true) {
        checkAborted(abKey);
        const sleepStep = pollIntervalMs >= 500 ? jitterMs(pollIntervalMs) : pollIntervalMs;
        await sleepAbortable(sleepStep, abKey);
        /* 一次网络抖动或限流 429/5xx 不该判死一个已经计费的任务：
           按退避 + 抖动重试（12 次，最长间隔 30s），只有「用户点停止」
           或上游真的回终态 4xx 错误才收场。 */
        let pol = null;
        for (let netFails = 1; ; netFails++) {
          try {
            pol = await httpJson(pollUrl, { method: "GET", headers: pollHeaders }, abKey, 60000);
          } catch (e) {
            if (!isTransientNetError(e) || netFails >= pollMaxRetries) throw tagTaskId(e, taskId, pollUrl);
            const waitSec = Math.min(30, 3 * netFails);
            if (emitProgress) {
              emitProgress({
                nodeId,
                stage: "poll",
                taskId,
                message: `查询断线，${waitSec}s 后重试（${netFails}/${pollMaxRetries}）· ${taskId}`,
              });
            }
            await sleepAbortable(jitterMs(waitSec * 1000), abKey);
            continue;
          }
          if (isRetryableHttpStatus(pol.status)) {
            if (netFails >= pollMaxRetries) {
              throw tagTaskId(new Error(formatApiError(pol.status, pol.j, pol.text)), taskId, pollUrl);
            }
            const waitSec = retryAfterWaitSec(pol.headers, Math.min(30, 3 * netFails));
            if (emitProgress) {
              emitProgress({
                nodeId,
                stage: "poll",
                taskId,
                message: `查询遇限流/波动(HTTP ${pol.status})，${waitSec}s 后重试（${netFails}/${pollMaxRetries}）· ${taskId}`,
              });
            }
            await sleepAbortable(jitterMs(waitSec * 1000), abKey);
            continue;
          }
          break;
        }
        if (pol.status >= 400) {
          throw tagTaskId(new Error(formatApiError(pol.status, pol.j, pol.text)), taskId, pollUrl);
        }
        finalJson = pol.j || {};
        const st = extractTaskStatus(finalJson);
        extracted = extractVideoResultFields(finalJson);
        const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
        if (emitProgress) {
          emitProgress({
            nodeId,
            stage: "poll",
            status: st || "RUNNING",
            taskId,
            elapsedSec,
            message: `生成中（${st || "PROCESSING"} · ${elapsedSec}s）…`,
          });
        }
        if (st === "FAILED" || st === "ERROR" || st === "CANCELED" || st === "CANCELLED") {
          throw tagTaskId(
            new Error("视频生成任务失败（" + st + "）：" + (extracted.errMsg || "上游未返回具体原因")),
            taskId,
            pollUrl,
          );
        }
        if (
          st === "SUCCEEDED" ||
          st === "COMPLETED" ||
          st === "SUCCESS" ||
          st === "DONE" ||
          extracted.videoUrl ||
          extracted.videoBase64
        ) {
          if (!extracted.videoUrl && !extracted.videoBase64 && (st === "SUCCEEDED" || st === "COMPLETED")) {
            throw tagTaskId(
              new Error("任务已完成但响应中缺少 video_url / videoUrl"),
              taskId,
              pollUrl,
            );
          }
          if (extracted.videoUrl || extracted.videoBase64) break;
        }
      }
    }

    const wfId = String((spec && spec.wfId) || "default");
    const dir = deps && typeof deps.assetsDirForWf === "function" ? deps.assetsDirForWf(wfId) : "";
    if (!dir) throw new Error("缺少资产存储目录（assetsDirForWf）");
    fs.mkdirSync(dir, { recursive: true });
    const baseName = String((spec && spec.outName) || "video_" + Date.now()).replace(/[^\w.-]/g, "_");
    const ext = inferVideoExt(extracted.videoUrl, spec && spec.videoOpts && spec.videoOpts.outputFormat);
    const outPath = path.join(dir, baseName + "." + ext);

    if (emitProgress) {
      emitProgress({ nodeId, stage: "download", taskId, message: "正在下载视频产物…" });
    }
    if (extracted.videoUrl) {
      /* 下载同样可能被网络掐断或遇瞬时限流：重试 5 次；实在不行也要把 task_id 带出去 ——
         让用户知道「片子还在云端，按 id 就能拉」，而不是以为这笔钱白花了。 */
      for (let tries = 1; ; tries++) {
        try {
          await downloadToFile(extracted.videoUrl, outPath, abKey);
          break;
        } catch (e) {
          if (!isTransientNetError(e) || tries >= 5) throw tagTaskId(e, taskId);
          await sleepAbortable(jitterMs(Math.min(20000, 4000 * tries)), abKey);
        }
      }
    } else if (extracted.videoBase64) {
      const b64 = String(extracted.videoBase64).replace(/^data:[^;]+;base64,/i, "");
      const buf = Buffer.from(b64, "base64");
      if (!buf.length) throw new Error("视频 base64 数据为空");
      fs.writeFileSync(outPath, buf);
    } else {
      throw new Error("未获取到视频下载地址或数据");
    }

    let lastFramePath = "";
    if (extracted.lastFrameUrl) {
      const lfPath = path.join(dir, baseName + "_lastframe.jpg");
      try {
        await downloadToFile(extracted.lastFrameUrl, lfPath, abKey);
        lastFramePath = lfPath;
      } catch {
        lastFramePath = "";
      }
    }

    if (emitProgress) {
      emitProgress({ nodeId, stage: "done", taskId, message: "视频下载完成" });
    }

    return {
      ok: true,
      path: outPath,
      ext,
      lastFramePath,
      videoUrl: extracted.videoUrl,
      lastFrameUrl: extracted.lastFrameUrl,
      taskId,
      actualPrompt: extracted.actualPrompt,
      duration: extracted.duration,
      resolution: extracted.resolution,
      usage: extracted.usage,
    };
  } finally {
    cleanupTaskEntry(abKey);
  }
}

function buildVideoPreview(spec, deps) {
  const provider = (spec && spec.provider) || {};
  const strategy = providerStrategyOf(provider, spec && spec.model);
  if (strategy === "kling_mcp") {
    return loadKlingMcpMod().buildKlingPreview(spec, { classifyVideoMedia });
  }
  if (AIGC_MCP_STRATEGIES.has(strategy)) {
    const adapter = resolveAigcAdapter(provider, deps);
    if (adapter && typeof adapter.buildPreview === "function") {
      return adapter.buildPreview(spec, { classifyVideoMedia });
    }
    return {
      ok: true,
      request: {
        method: "POST (MCP Streamable HTTP)",
        url: String(provider.baseUrl || ""),
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        multipart: null,
        body: { model: spec && spec.model, prompt: spec && spec.prompt, videoOpts: spec && spec.videoOpts },
      },
    };
  }
  const apiKey = String(
    (deps && typeof deps.apiKeyOf === "function" ? deps.apiKeyOf(provider) : provider.apiKey) || "",
  ).trim();
  if (!apiKey) {
    throw new Error("未配置 API Key（请在「设置 · 提供商」中填写）");
  }
  const media = classifyVideoMedia(spec);

  const uploadPlan = [];
  const markPreview = (src, role, modeTag) => {
    if (!src) return "";
    if (isRemoteOrDataUrl(src)) return src;
    uploadPlan.push({ role, mode: modeTag, path: src });
    return modeTag === "oss"
      ? "oss://<待上传:" + path.basename(src) + ">"
      : modeTag === "sandai"
        ? { assetId: "<待上传:" + path.basename(src) + ">" }
        : "data:<base64:" + path.basename(src) + ">";
  };

  let req;
  if (strategy === "happywan") {
    validateHappywanMedia(media);
    const endpoints = happywanEndpoints(provider);
    const vidMode = endpoints.isRelayV1 ? "relay_media" : "oss";
    const resolved = {
      firstFrame: markPreview(media.firstFrame, "first_frame", "base64_or_" + vidMode),
      lastFrame: markPreview(media.lastFrame, "last_frame", "base64_or_" + vidMode),
      refImages: media.refImages.map((u) => markPreview(u, "reference_image", "base64_or_" + vidMode)),
      refVideos: media.refVideos.map((u) => markPreview(u, "reference_video", vidMode)),
      refAudios: media.refAudios.map((u) => markPreview(u, "reference_audio", endpoints.isRelayV1 ? "base64_or_relay_media" : "oss")),
    };
    req = buildHappywanRequest(spec, resolved, endpoints, apiKey);
    if (!endpoints.isRelayV1 && uploadPlan.some((u) => u.mode === "oss")) {
      req.headers["X-DashScope-OssResourceResolve"] = "enable";
    }
  } else if (strategy === "magi2") {
    validateMagi2MediaAndPrompt(media, spec && spec.prompt);
    const epMode = String(provider.videoEndpointMode || "auto").trim().toLowerCase();
    const useArk =
      epMode === "ark" || (epMode === "auto" && !!(media.firstFrame || media.lastFrame));
    const endpoints = magi2Endpoints(provider, useArk);
    const resolved = {
      firstFrame: markPreview(media.firstFrame, "first_frame", "sandai"),
      lastFrame: markPreview(media.lastFrame, "last_frame", "sandai"),
      refImages: media.refImages.map((u) => markPreview(u, "reference_image", "sandai")),
      refVideos: media.refVideos.map((u) => markPreview(u, "reference_video", "sandai")),
      refAudios: media.refAudios.map((u) => markPreview(u, "reference_audio", "sandai")),
    };
    req = buildMagi2Request(spec, resolved, endpoints, apiKey);
  } else {
    const endpoints = customVideoEndpoints(provider);
    if (!endpoints.createUrl) {
      throw new Error("未配置自定义视频 API 接口地址（设置 · 提供商）");
    }
    const resolved = {
      firstFrame: markPreview(media.firstFrame, "first_frame", "base64"),
      lastFrame: markPreview(media.lastFrame, "last_frame", "base64"),
      refImages: media.refImages.map((u) => markPreview(u, "reference_image", "base64")),
      refVideos: media.refVideos.map((u) => markPreview(u, "reference_video", "base64")),
      refAudios: media.refAudios.map((u) => markPreview(u, "reference_audio", "base64")),
    };
    req = buildCustomVideoRequest(spec, resolved, endpoints, apiKey, provider);
  }

  return {
    ok: true,
    request: {
      method: req.method,
      url: req.url,
      pollTemplate: req.pollTemplate || "",
      headers: req.headers,
      multipart: uploadPlan.length
        ? uploadPlan.map((u) => ({ name: u.role, value: `[${u.mode}] ${u.path}` }))
        : null,
      body: req.body,
    },
  };
}

async function validateVideoProviderKey(provider, apiKey, deps) {
  const t = String((provider && provider.type) || "").toLowerCase();
  if (t === "video_kling_mcp") {
    const km = resolveKlingMcpInstance(deps);
    if (!km || typeof km.validateSession !== "function") {
      return { ok: false, error: "未初始化可灵 MCP 客户端" };
    }
    return await km.validateSession(provider);
  }
  if (AIGC_MCP_STRATEGY_BY_TYPE[t]) {
    const adapter = resolveAigcAdapter(provider, deps);
    if (!adapter || typeof adapter.validateSession !== "function") {
      return { ok: false, error: "未初始化平台 MCP 适配器：" + t };
    }
    return await adapter.validateSession(provider, apiKey);
  }
  const key = String(apiKey || "").trim();
  if (!key) return { ok: false, error: "未配置 API Key" };
  const headers = {
    Authorization: "Bearer " + key,
    Accept: "application/json",
  };
  let url = "";
  if (t === "video_happywan") {
    const ep = happywanEndpoints(provider);
    url = ep.uploadUrl + "?action=getPolicy&model=happywan";
  } else if (t === "video_magi2") {
    url = resolveMagi2BaseUrl(provider) + "/v2/generations";
  } else {
    const ep = customVideoEndpoints(provider);
    url = ep.base ? ep.base + "/models" : ep.createUrl;
  }
  const got = await httpJson(url, { method: "GET", headers }, "", 20000);
  if (got.status === 401 || got.status === 403) {
    return { ok: false, error: "API Key 验证失败" };
  }
  /* 部分平台对 GET /v2/generations 或 /models 返回 400/404/405/501 说明未提供无消耗校验接口 */
  if (got.status >= 500) {
    return { ok: false, error: "API Key 验证失败：" + formatApiError(got.status, got.j, got.text) };
  }
  if (t !== "video_happywan" && (got.status === 400 || got.status === 404 || got.status === 405 || got.status === 501)) {
    return {
      ok: true,
      unsupported: true,
      message: "该视频接口未提供无消耗的 Key 校验端点（仅确认网络可达，HTTP " + got.status + "），请以实际生成为准",
    };
  }
  return { ok: true, message: "API Key 验证成功（无 Token 消耗）" };
}

async function listVideoProviderModels(provider, apiKey, deps) {
  const t = String((provider && provider.type) || "").toLowerCase();
  if (t === "video_kling_mcp") {
    const km = resolveKlingMcpInstance(deps);
    if (!km || typeof km.listModels !== "function") {
      return { ok: false, error: "未初始化可灵 MCP 客户端" };
    }
    return await km.listModels(provider);
  }
  if (AIGC_MCP_STRATEGY_BY_TYPE[t]) {
    const adapter = resolveAigcAdapter(provider, deps);
    if (!adapter || typeof adapter.listModels !== "function") {
      return { ok: false, error: "未初始化平台 MCP 适配器：" + t };
    }
    return await adapter.listModels(provider, apiKey);
  }
  if (t === "video_happywan") {
    const check = await validateVideoProviderKey(provider, apiKey);
    if (!check.ok) return check;
    return {
      ok: true,
      models: ["happywan", "happywan-prime"],
      meta: [
        { id: "happywan", name: "HappyWan 标准版（480P/720P/1080P · 最长45s · 70全模态参考）", video: true },
        { id: "happywan-prime", name: "HappyWan 优速版（更低延迟）", video: true },
      ],
      endpoint: happywanEndpoints(provider).createUrl,
    };
  }
  if (t === "video_magi2") {
    const base = resolveMagi2BaseUrl(provider);
    const key = String(apiKey || "").trim();
    if (!key) return { ok: false, error: "未配置 API Key" };
    try {
      const got = await httpJson(
        base + "/v1/models",
        { method: "GET", headers: { Authorization: "Bearer " + key, Accept: "application/json" } },
        "",
        20000,
      );
      if (got.status === 401 || got.status === 403) {
        return { ok: false, error: "API Key 验证失败" };
      }
      if (got.status < 400 && got.j) {
        const pool = got.j.data || got.j.models || (Array.isArray(got.j) ? got.j : []);
        const ids = pool
          .map((m) => String(typeof m === "object" ? m.id || m.model || m.name || "" : m).trim())
          .filter(Boolean);
        if (ids.length) {
          return {
            ok: true,
            models: ids,
            meta: ids.map((id) => ({ id, name: id, video: true })),
            endpoint: base + "/v1/models",
          };
        }
      }
    } catch {}
    return {
      ok: true,
      models: ["magi-2"],
      meta: [{ id: "magi-2", name: "MAGI-2（1080p 原生音视频 · 4-30s · 20全模态参考）", video: true }],
      endpoint: base + "/v2/generations",
    };
  }
  return null;
}

/* 任务列表的路径尾巴：DashScope 只认**带尾斜杠**的 /tasks/ ——
   写成 /tasks 会回 400 InvalidParameter「url error, please check url！」（真实 Key 在两处网关实测：
   /tasks 恒 400、/tasks/ 恒 200，且 /tasks/?page_no=1&page_size=5 确实只回 5 条）。
   为了兼容将来可能改回无斜杠的部署，两种写法都试；谁成功就把尾巴记在这个 apiRoot 上，
   同一个 base 不再重复试错（失败一次也只是一次多余的请求，不影响正确性）。 */
const happywanTaskListTail = new Map();

function happywanTaskListUrls(apiRoot, qs) {
  const known = happywanTaskListTail.get(apiRoot);
  const tails = known ? [known] : ["/tasks/", "/tasks"];
  return tails.map((tail) => apiRoot + tail + "?" + qs);
}

/* 断点续联用的任务列表（DashScope 异步任务管理 API）：
   GET {apiRoot}/tasks/?page_no=&page_size=&start_time=&end_time=&status=&model_name=
   时间窗最长 24 小时（都不传 = 最近 24 小时），返回 { total, total_page, data:[{task_id, status,
   model_name, gmt_create, start_time, end_time, user_api_unique_key, ...}] }。
   用途：应用意外退出后，用户按账号看到自己最近提交过哪些任务，挑一条接着轮询 / 取回成片。 */
async function listHappywanTasks(provider, apiKey, opts) {
  const key = String(apiKey || "").trim();
  if (!key) throw new Error("未配置 API Key（请在「设置 · 提供商」中填写）");
  const isRelay = isRelayHappywanProvider(provider);
  if (String((provider && provider.type) || "") !== "video_happywan" && !isRelay) {
    throw new Error("断点续联目前只支持 HappyWan 服务商");
  }
  const o = opts || {};
  const ep = happywanEndpoints(provider);
  const pageNo = Math.max(1, Math.round(Number(o.pageNo) || 1));
  const pageSize = Math.min(50, Math.max(1, Math.round(Number(o.pageSize) || 20)));
  const qs = new URLSearchParams({ page_no: String(pageNo), page_size: String(pageSize) });
  if (ep.isRelayV1) {
    const url = ep.listUrl + "?" + qs.toString();
    const headers = { Authorization: "Bearer " + key, Accept: "application/json" };
    const r = await httpJson(url, { method: "GET", headers }, "", 30000);
    if (r.status >= 400) {
      throw new Error("获取任务列表失败：" + formatApiError(r.status, r.j, r.text) + "（接口 " + ep.listUrl + "）");
    }
    const j = r.j || {};
    const rows = Array.isArray(j.tasks) ? j.tasks : (Array.isArray(j.data) ? j.data : []);
    const tasks = rows
      .map((row) => ({
        taskId: String((row && (row.task_id || row.taskId || row.id)) || ""),
        status: String((row && row.status) || ""),
        model: String((row && (row.model || row.model_name)) || ""),
        createdAt: Number((row && (row.created_at || row.gmt_create)) || 0),
        startedAt: Number((row && row.start_time) || 0),
        endedAt: Number((row && row.end_time) || 0),
        key: "",
      }))
      .filter((t) => t.taskId)
      .sort((a, b) => b.createdAt - a.createdAt);
    return {
      ok: true,
      tasks,
      total: Number(j.total) || tasks.length,
      pageNo: Number(j.page_no) || pageNo,
      pageSize: Number(j.page_size) || pageSize,
      totalPage: Number(j.total_page) || 1,
      endpoint: ep.listUrl,
    };
  }
  /* 时间窗按文档是 YYYYMMDDhhmmss（本地时间），最长 24 小时；都不传即最近 24 小时 */
  if (o.startTime) qs.set("start_time", String(o.startTime));
  if (o.endTime) qs.set("end_time", String(o.endTime));
  if (o.status) qs.set("status", String(o.status));
  if (o.modelName) qs.set("model_name", String(o.modelName));
  const query = qs.toString();
  const headers = { Authorization: "Bearer " + key, Accept: "application/json" };
  let got = null;
  let workingTail = "";
  for (const url of happywanTaskListUrls(ep.apiRoot, query)) {
    const r = await httpJson(url, { method: "GET", headers }, "", 30000);
    got = r;
    if (r.status < 400) {
      workingTail = url.slice(ep.apiRoot.length).split("?")[0];
      happywanTaskListTail.set(ep.apiRoot, workingTail);
      break;
    }
    /* 只有「这条路径不被认」才换下一种写法；鉴权 / 限流 / 服务端错误换写法也没用，直接判死 */
    const code = (r.j && (r.j.code || (r.j.error && r.j.error.code))) || "";
    const looksLikeUrlError = r.status === 404 || (r.status === 400 && /url|InvalidParameter/i.test(String(code) + " " + String(r.text || "")));
    if (!looksLikeUrlError) break;
  }
  if (!got || got.status >= 400) {
    const r = got || { status: 0, j: null, text: "" };
    throw new Error(
      "获取任务列表失败：" +
        formatApiError(r.status, r.j, r.text) +
        "（接口 " + ep.apiRoot + "/tasks/）",
    );
  }
  const j = got.j || {};
  const rows = Array.isArray(j.data) ? j.data : [];
  const tasks = rows
    .map((r) => ({
      taskId: String((r && (r.task_id || r.taskId)) || ""),
      status: String((r && r.status) || ""),
      model: String((r && r.model_name) || ""),
      createdAt: Number((r && r.gmt_create) || 0),
      startedAt: Number((r && r.start_time) || 0),
      endedAt: Number((r && r.end_time) || 0),
      key: String((r && r.user_api_unique_key) || ""),
    }))
    .filter((t) => t.taskId)
    /* 列表本身就是按时间倒序，这里再兜一层：弹窗里第一条永远是最近的任务 */
    .sort((a, b) => b.createdAt - a.createdAt);
  return {
    ok: true,
    tasks,
    total: Number(j.total) || tasks.length,
    pageNo: Number(j.page_no) || pageNo,
    pageSize: Number(j.page_size) || pageSize,
    totalPage: Number(j.total_page) || 1,
    endpoint: ep.apiRoot + (workingTail || "/tasks/"),
  };
}

function inferImageExtFromTypeOrUrl(contentType, urlStr) {
  const ct = String(contentType || "").toLowerCase();
  if (ct.includes("jpeg") || ct.includes("jpg")) return "jpg";
  if (ct.includes("webp")) return "webp";
  if (ct.includes("gif")) return "gif";
  if (ct.includes("png")) return "png";
  const u = String(urlStr || "").split("?")[0].toLowerCase();
  if (u.endsWith(".jpg") || u.endsWith(".jpeg")) return "jpg";
  if (u.endsWith(".webp")) return "webp";
  if (u.endsWith(".gif")) return "gif";
  return "png";
}

function fetchBuffer(urlStr, abKey, redirects = 0) {
  checkAborted(abKey);
  return new Promise((resolve, reject) => {
    let u;
    try {
      u = new URL(String(urlStr || ""));
    } catch (e) {
      reject(new Error("无效的图片 URL：" + String(urlStr || "")));
      return;
    }
    const mod = u.protocol === "http:" ? http : https;
    const req = mod.get(
      u,
      { headers: { "User-Agent": "MTNode/1.0" }, timeout: 120000 },
      (res) => {
        const code = res.statusCode || 0;
        if (code >= 300 && code < 400 && res.headers.location && redirects < 5) {
          res.resume();
          const next = new URL(res.headers.location, u).toString();
          fetchBuffer(next, abKey, redirects + 1).then(resolve, reject);
          return;
        }
        if (code < 200 || code >= 300) {
          res.resume();
          reject(new Error(`下载图像失败 HTTP ${code}`));
          return;
        }
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const buf = Buffer.concat(chunks);
          if (!buf.length) {
            reject(new Error("下载的图像为空"));
            return;
          }
          resolve({
            buf,
            contentType: String(res.headers["content-type"] || ""),
            ext: inferImageExtFromTypeOrUrl(res.headers["content-type"], urlStr),
          });
        });
        res.on("error", reject);
      },
    );
    const ent = ensureTaskEntry(abKey);
    const ac = new AbortController();
    if (ent) ent.controllers.add(ac);
    const onAbort = () => req.destroy(new Error("请求已中止"));
    ac.signal.addEventListener("abort", onAbort, { once: true });
    req.on("close", () => {
      ac.signal.removeEventListener("abort", onAbort);
      if (ent) ent.controllers.delete(ac);
    });
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("下载图像超时")));
  });
}

async function callMcpImageApi(spec, deps) {
  const provider = (spec && spec.provider) || {};
  const abKey = String((spec && spec.abKey) || "");
  const t = String(provider.type || "").trim();
  const helpers = {
    fetchBuffer,
    normalizeMediaSource,
    mimeFromPath,
    fileToDataUri,
    checkAborted,
    sleepAbortable,
    isTransientNetError,
    ensureTaskEntry,
    tagTaskId,
  };
  try {
    if (t === "video_kling_mcp") {
      const km = resolveKlingMcpInstance(deps);
      if (!km || typeof km.callKlingMcpImage !== "function") {
        throw new Error("未初始化可灵 MCP 图像客户端");
      }
      return await km.callKlingMcpImage(spec, deps, helpers);
    }
    if (AIGC_MCP_STRATEGY_BY_TYPE[t]) {
      const adapter = resolveAigcAdapter(provider, deps);
      if (!adapter || typeof adapter.callImage !== "function") {
        throw new Error(`该 MCP 平台（${t}）暂不支持图像生成调用`);
      }
      return await adapter.callImage(spec, deps, helpers);
    }
    throw new Error("未知的 MCP 平台类型：" + t);
  } finally {
    cleanupTaskEntry(abKey);
  }
}

function buildMcpImagePreview(spec, deps) {
  const provider = (spec && spec.provider) || {};
  const t = String(provider.type || "").trim();
  if (t === "video_kling_mcp") {
    return loadKlingMcpMod().buildKlingImagePreview(spec);
  }
  if (AIGC_MCP_STRATEGY_BY_TYPE[t]) {
    const adapter = resolveAigcAdapter(provider, deps);
    if (adapter && typeof adapter.buildImagePreview === "function") {
      return adapter.buildImagePreview(spec);
    }
  }
  return {
    ok: true,
    request: {
      method: "POST (MCP Streamable HTTP · 图像)",
      url: String(provider.baseUrl || ""),
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      multipart: null,
      body: { model: spec && spec.model, prompt: spec && spec.prompt, size: spec && spec.size },
    },
  };
}

module.exports = {
  VIDEO_PROVIDER_TYPES,
  MCP_VIDEO_PROVIDER_TYPES,
  isMcpVideoProviderType,
  HAPPYWAN_REGIONS,
  HAPPYWAN_CHANNELS,
  HAPPYWAN_CHANNEL_CUSTOM,
  HAPPYWAN_DEFAULT_CHANNEL,
  HAPPYWAN_DEFAULT_BASE_URL,
  happywanChannelById,
  happywanChannelOf,
  normalizeHappywanBaseUrl,
  resolveHappywanBaseUrl,
  happywanEndpoints,
  isRelayHappywanProvider,
  resolveMagi2BaseUrl,
  magi2Endpoints,
  customVideoEndpoints,
  classifyVideoMedia,
  validateHappywanMedia,
  validateMagi2MediaAndPrompt,
  buildHappywanRequest,
  buildMagi2Request,
  buildCustomVideoRequest,
  callVideoApi,
  buildVideoPreview,
  callMcpImageApi,
  buildMcpImagePreview,
  fetchBuffer,
  abortVideoTask,
  validateVideoProviderKey,
  listVideoProviderModels,
  listHappywanTasks,
  isTransientNetError,
  isRetryableHttpStatus,
  KLING_MCP_CHANNELS,
  KLING_MCP_CHANNEL_CUSTOM,
  KLING_MCP_DEFAULT_CHANNEL,
  KLING_MCP_DEFAULT_BASE_URL,
  klingMcpChannelById,
  normalizeKlingMcpBaseUrl,
  klingMcpChannelOf,
  resolveKlingMcpEndpoint,
};
