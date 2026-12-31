"use strict";

/**
 * 中国主流 AIGC 视频平台 MCP 统一适配层（基于 remote-mcp-core.js，零外部依赖）
 * -----------------------------------------------------------------------------
 * 覆盖 4 大平台：
 *   1. LibTV（哩布哩布 · video_libtv_mcp）      — OAuth 2.1 + PKCE（mcp.liblib.tv/mcp）
 *   2. RunningHub（rhTV · video_runninghub_mcp） — OAuth 2.1 或 Bearer API Key（runninghub.cn / .ai）
 *   3. Vidu（生数科技 · video_vidu_mcp）         — Token 鉴权（service.vidu.cn / .com）
 *   4. 即梦 AI（Dreamina · video_jimeng_mcp）    — 三通道融合：
 *        · ark        ：火山方舟官方 API（纯 HTTP 零子进程，Seedance 系列）
 *        · remote_mcp ：远程 Streamable HTTP MCP URL（火山 MCP 广场云部署 / 自建）
 *        · cli        ：本机即梦官方 dreamina CLI（按需短命调用，空闲 0 进程）
 *
 * 所有大文件上传一律走 remote-mcp-core.js 的 streamUploadPut / streamUploadMultipart，
 * 不把整文件读进 Buffer。主进程按需懒 require 本文件，未配置的用户 0 ms 启动开销、0 KB 内存。
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const http = require("http");
const https = require("https");
const { spawn } = require("child_process");
const {
  extractJsonFieldDeep,
  streamUploadMultipart,
  streamUploadPut,
  createRemoteMcpClient,
  createTaskHistoryStore,
} = require("./remote-mcp-core.js");

/* ═══════════════════ CLI 非敏感状态磁盘缓存（异步读写，禁止 fs.readFileSync） ═══════════════════ */

const CLI_STATUS_SECRET_KEY_RE = /token|secret|apikey|api_key|password|cookie|authorization/i;

/* 可安全重试的瞬时 HTTP 状态码（限流 / 超时 / 网关波动 / 服务端瞬时错误） */
function isRetryablePollStatus(status) {
  const s = Number(status) || 0;
  return s === 408 || s === 429 || s === 500 || s === 502 || s === 503 || s === 504;
}

/* 给轮询/退避间隔加随机抖动（0.85x–1.20x），消除并发任务锁步齐发 */
function jitterPollMs(ms) {
  const n = Number(ms) || 0;
  if (n < 500) return Math.max(0, n);
  return Math.max(100, Math.round(n * (0.85 + Math.random() * 0.35)));
}

function resolveCliStatusCacheFile(dataDir, filename) {
  const base = typeof dataDir === "function" ? dataDir() : String(dataDir || "");
  if (!base || !filename) return "";
  return path.join(base, filename);
}

function sanitizeCliStatusPlainObj(obj, maxDepth = 2) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj) || maxDepth < 0) return null;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (CLI_STATUS_SECRET_KEY_RE.test(k)) continue;
    if (v === undefined || v === null || typeof v === "function") continue;
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      out[k] = v;
    } else if (typeof v === "object" && !Array.isArray(v) && maxDepth > 0) {
      const sub = sanitizeCliStatusPlainObj(v, maxDepth - 1);
      if (sub && Object.keys(sub).length) out[k] = sub;
    }
  }
  return Object.keys(out).length ? out : null;
}

async function readCliStatusCacheMap(filePath) {
  if (!filePath) return {};
  try {
    const raw = await fs.promises.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

async function readCliStatusDiskCache(dataDir, filename, key) {
  const filePath = resolveCliStatusCacheFile(dataDir, filename);
  if (!filePath || !key) return null;
  const map = await readCliStatusCacheMap(filePath);
  const hit = map[key];
  return hit && typeof hit === "object" && hit.loggedIn ? hit : null;
}

async function writeCliStatusDiskCache(dataDir, filename, key, st) {
  const filePath = resolveCliStatusCacheFile(dataDir, filename);
  if (!filePath || !key || !st || !st.loggedIn) return;
  const entry = {
    loggedIn: true,
    authMode: st.authMode || "cli",
    cliInstalled: true,
    channel: st.channel || "cli",
    endpoint: st.endpoint || "",
    account: sanitizeCliStatusPlainObj(st.account, 2),
    credits: sanitizeCliStatusPlainObj(st.credits, 2),
    models: Array.isArray(st.models) ? st.models.map(String).filter(Boolean) : undefined,
    meta: Array.isArray(st.meta)
      ? st.meta
          .filter((m) => m && typeof m === "object" && m.id)
          .map((m) => sanitizeCliStatusPlainObj(m, 1))
          .filter(Boolean)
      : undefined,
    savedAt: Date.now(),
  };
  try {
    const map = await readCliStatusCacheMap(filePath);
    map[key] = entry;
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
    await fs.promises.writeFile(filePath, JSON.stringify(map, null, 2), "utf8");
  } catch {}
}

async function deleteCliStatusDiskCache(dataDir, filename, key) {
  const filePath = resolveCliStatusCacheFile(dataDir, filename);
  if (!filePath || !key) return;
  try {
    const map = await readCliStatusCacheMap(filePath);
    if (!Object.prototype.hasOwnProperty.call(map, key)) return;
    delete map[key];
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
    await fs.promises.writeFile(filePath, JSON.stringify(map, null, 2), "utf8");
  } catch {}
}

/* ═══════════════════ 静态通道定义（与渲染层同步） ═══════════════════ */

const LIBTV_MCP_CHANNELS = [
  {
    id: "cn",
    name: "LibTV 官方（国内）",
    host: "mcp.liblib.tv",
    baseUrl: "https://mcp.liblib.tv/mcp",
  },
];
const LIBTV_MCP_DEFAULT_CHANNEL = "cn";
const LIBTV_MCP_DEFAULT_BASE_URL = LIBTV_MCP_CHANNELS[0].baseUrl;

const RUNNINGHUB_MCP_CHANNELS = [
  {
    id: "cn",
    name: "RunningHub 国内站",
    host: "www.runninghub.cn",
    baseUrl: "https://www.runninghub.cn/canvas-api/v1/mcp",
  },
];
const RUNNINGHUB_MCP_DEFAULT_CHANNEL = "cn";
const RUNNINGHUB_MCP_DEFAULT_BASE_URL = RUNNINGHUB_MCP_CHANNELS[0].baseUrl;

const VIDU_MCP_CHANNELS = [
  {
    id: "cn",
    name: "Vidu 中国站",
    host: "service.vidu.cn",
    baseUrl: "https://service.vidu.cn/vidu/mcp",
  },
];
const VIDU_MCP_DEFAULT_CHANNEL = "cn";
const VIDU_MCP_DEFAULT_BASE_URL = VIDU_MCP_CHANNELS[0].baseUrl;

const JIMENG_CHANNELS = [
  {
    id: "ark_cli",
    name: "火山方舟官方 CLI（arkcli · SSO 免 Key）",
    host: "local-cli",
    baseUrl: "",
  },
  {
    id: "ark",
    name: "火山方舟官方 API（推荐 · 纯 HTTP）",
    host: "ark.cn-beijing.volces.com",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
  },
  {
    id: "remote_mcp",
    name: "远程 MCP URL（火山 MCP 广场 / 自建）",
    host: "custom-mcp",
    baseUrl: "",
  },
  {
    id: "cli",
    name: "本机即梦官方 CLI（dreamina）",
    host: "local-cli",
    baseUrl: "",
  },
];
const JIMENG_DEFAULT_CHANNEL = "ark";
const JIMENG_DEFAULT_BASE_URL = JIMENG_CHANNELS[1].baseUrl;

const LIBTV_FALLBACK_MODELS = [
  { id: "star-video2.6", name: "Seedance 2.6", kind: "video", video: true },
  { id: "star-video2.6-flash", name: "Seedance 2.6 Flash", kind: "video", video: true },
  { id: "star-video2.5", name: "Seedance 2.5", kind: "video", video: true },
  { id: "star-video2.5-flash", name: "Seedance 2.5 Flash", kind: "video", video: true },
  { id: "kling-v4-5", name: "Kling 4.5 Preview", kind: "video", video: true },
  { id: "happywan", name: "HappyWan", kind: "video", video: true },
  { id: "happywan-prime", name: "HappyWan-Prime", kind: "video", video: true },
  { id: "magi-2", name: "MAGI-2", kind: "video", video: true },
  { id: "pixverse-v7", name: "PixVerse V7", kind: "video", video: true },
  { id: "nebula-3", name: "General Image 3", kind: "image", image: true },
  { id: "lib-image-2.6-s", name: "Lib Image 2.6 Pro", kind: "image", image: true },
  { id: "lib-image-2.6-a", name: "Lib Image 2.6 Fast", kind: "image", image: true },
  { id: "kling-image-4.0", name: "Kling Image 4.0", kind: "image", image: true },
  { id: "doubao-seedream-5-5", name: "Seedream 5.5", kind: "image", image: true },
];

const RUNNINGHUB_FALLBACK_MODELS = [
  { id: "text-video-bytedance-seedance-2.6-token", name: "Seedance2.6", kind: "video", video: true },
  { id: "text-video-bytedance-seedance-2.6-flash-token", name: "Seedance2.6-Flash", kind: "video", video: true },
  { id: "text-video-seedance-2.5-token", name: "Seedance2.5", kind: "video", video: true },
  { id: "text-video-seedance-2.5-flash-token", name: "Seedance2.5-Flash", kind: "video", video: true },
  { id: "text-video-sparkvideo-2.0", name: "Seedance2.0", kind: "video", video: true },
  { id: "text-video-alibaba-wan-3.0-prime-reference-to-video", name: "万相3.0高速版", kind: "video", video: true },
  { id: "image-video-alibaba-wan-3.0-reference-to-video", name: "万相3.0", kind: "video", video: true },
  { id: "text-video-kling-v4", name: "Kling4.0", kind: "video", video: true },
  { id: "text-video-kling-video-o3-pro", name: "可灵O3-Pro", kind: "video", video: true },
  { id: "text-image-seedream-v5.5", name: "Seedream 5.5", kind: "image", image: true },
  { id: "text-image-rhart-image-g-2.6-official-token-sunburst", name: "全能图片G2.6-高品质版", kind: "image", image: true },
];

const VIDU_FALLBACK_MODELS = [
  { id: "viduq3-pro", name: "Vidu Q3 Pro（旗舰音画）", kind: "video", video: true },
  { id: "viduq3-turbo", name: "Vidu Q3 Turbo（高速）", kind: "video", video: true },
  { id: "viduq2-pro", name: "Vidu Q2 Pro", kind: "video", video: true },
  { id: "viduq2-turbo", name: "Vidu Q2 Turbo", kind: "video", video: true },
  { id: "viduq2", name: "Vidu Q2", kind: "video", video: true },
  { id: "viduq1", name: "Vidu Q1", kind: "video", video: true },
  { id: "vidu2.0", name: "Vidu 2.0", kind: "video", video: true },
];

const JIMENG_ARK_FALLBACK_MODELS = [
  { id: "doubao-seedance-2-0-260128", name: "Seedance 2.0（火山方舟官方）", kind: "video", video: true },
  { id: "doubao-seedance-1-5-pro-251215", name: "Seedance 1.5 Pro", kind: "video", video: true },
  { id: "doubao-seedance-1-0-pro-250528", name: "Seedance 1.0 Pro", kind: "video", video: true },
  { id: "doubao-seedance-1-0-lite-i2v-250428", name: "Seedance 1.0 Lite I2V", kind: "video", video: true },
  { id: "doubao-seedream-4-5-251128", name: "Seedream 4.5（火山方舟官方）", kind: "image", image: true },
  { id: "doubao-seedream-3-0-t2i-250415", name: "Seedream 3.0 T2I（火山方舟官方）", kind: "image", image: true },
];

/* 即梦画布 CLI (dreamina-canvas v1.6.0) 全量模型兜底表：22 视频 + 17 图像 */
const JIMENG_CLI_FALLBACK_MODELS = [
  // 视频（22）
  { id: "seedance_2.6", name: "即梦 Seedance 2.6", kind: "video", video: true },
  { id: "seedance_2.6_flash", name: "即梦 Seedance 2.6 Flash", kind: "video", video: true },
  { id: "seedance_2.5", name: "即梦 Seedance 2.5", kind: "video", video: true },
  { id: "seedance_2.5_flash", name: "即梦 Seedance 2.5 Flash", kind: "video", video: true },
  { id: "seedance_2.5_draft", name: "即梦 Seedance 2.5（样片模式）", kind: "video", video: true },
  { id: "seedance_2.0_vip", name: "即梦 Seedance 2.0 VIP", kind: "video", video: true },
  { id: "seedance_2.0_fast_vip", name: "即梦 Seedance 2.0 Fast VIP", kind: "video", video: true },
  { id: "seedance_2.0_mini", name: "即梦 Seedance 2.0 mini", kind: "video", video: true },
  { id: "seedance_1.0_fast", name: "即梦 Seedance 1.0 Fast", kind: "video", video: true },
  { id: "vidu_q4", name: "Vidu Q4", kind: "video", video: true },
  { id: "vidu_q3", name: "Vidu Q3", kind: "video", video: true },
  { id: "vidu_q2", name: "Vidu Q2", kind: "video", video: true },
  { id: "happywan", name: "HappyWan", kind: "video", video: true },
  { id: "happywan_prime", name: "HappyWan Prime", kind: "video", video: true },
  { id: "kling_4.5_preview", name: "Kling 4.5 Preview", kind: "video", video: true },
  { id: "kling_4.5_preview_draft", name: "Kling 4.5 Preview（样片模式）", kind: "video", video: true },
  { id: "kling_4.0", name: "Kling 4.0", kind: "video", video: true },
  { id: "pixverse_v7", name: "PixVerse V7", kind: "video", video: true },
  { id: "happyhorse_1.1", name: "HappyHorse 1.1", kind: "video", video: true },
  { id: "happyhorse_1.0", name: "HappyHorse 1.0", kind: "video", video: true },
  { id: "wan_3.0_prime", name: "Wan 3.0 Prime", kind: "video", video: true },
  { id: "wan_3.0", name: "Wan 3.0", kind: "video", video: true },
  // 图像（17）
  { id: "seedream_5.5", name: "Seedream 5.5", kind: "image", image: true },
  { id: "seedream_5.0_pro", name: "Seedream 5.0 Pro", kind: "image", image: true },
  { id: "seedream_5.0_flash", name: "Seedream 5.0 Flash", kind: "image", image: true },
  { id: "seedream_5.0_lite", name: "Seedream 5.0 Lite", kind: "image", image: true },
  { id: "seedream_4.7", name: "Seedream 4.7", kind: "image", image: true },
  { id: "seedream_4.5", name: "Seedream 4.5", kind: "image", image: true },
  { id: "jimeng_imagemax_1.0", name: "即梦 ImageMax 1.0", kind: "image", image: true },
  { id: "anycook_1.0", name: "Anycook 1.0", kind: "image", image: true },
  { id: "image_n_pro", name: "图片模型 N-Pro", kind: "image", image: true },
  { id: "image_n_3.0", name: "图片模型 N-3.0", kind: "image", image: true },
  { id: "image_n_2.1", name: "图片模型 N-2.1", kind: "image", image: true },
  { id: "image_2.6_pro", name: "图片模型 2.6 Pro", kind: "image", image: true },
  { id: "image_2.6_flash", name: "图片模型 2.6 Flash", kind: "image", image: true },
  { id: "image_2.5_pro", name: "图片模型 2.5 Pro", kind: "image", image: true },
  { id: "image_2.5_flash", name: "图片模型 2.5 Flash", kind: "image", image: true },
  { id: "image_2", name: "图片模型 2", kind: "image", image: true },
  { id: "image_v8.2", name: "图片美学模型 V8.2", kind: "image", image: true },
];

const TAPNOW_MCP_CHANNELS = [
  {
    id: "general",
    name: "TapNow 官方 MCP（国内直连）",
    host: "mcp.tapnow.media",
    baseUrl: "https://mcp.tapnow.media/api/agent-gateway/mcp/general/mcp",
  },
  {
    id: "claude",
    name: "TapNow 官方 MCP（Claude 网关 · 国内直连）",
    host: "mcp.tapnow.media",
    baseUrl: "https://mcp.tapnow.media/api/agent-gateway/mcp/claude/mcp",
  },
];
const TAPNOW_MCP_DEFAULT_CHANNEL = "general";
const TAPNOW_MCP_DEFAULT_BASE_URL = TAPNOW_MCP_CHANNELS[0].baseUrl;

const TAPNOW_FALLBACK_MODELS = [
  { id: "tapnow-auto", name: "TapNow 自动推荐视频模型", video: true },
  { id: "kling", name: "Kling（TapNow）", video: true },
  { id: "seedance", name: "Seedance（TapNow）", video: true },
  { id: "veo", name: "Veo（TapNow）", video: true },
  { id: "sora", name: "Sora（TapNow）", video: true },
];

const UPDREAM_CLI_BASE_URL = "https://boss.hdslb.com/updream/cli/0.2.0";
const UPDREAM_CLI_WIN_URL = UPDREAM_CLI_BASE_URL + "/updream-windows-amd64.exe";
const UPDREAM_CLI_DOC_URL = "https://www.bilibili.com/aka/cli/";
const UPDREAM_API_KEY_URL = "https://www.updream.cn/settings?tab=apikeys";
const DREAMINA_CLI_PS1_URL = "https://jimeng.jianying.com/canvas-cli/install.ps1";
const DREAMINA_CLI_SH_URL = "https://jimeng.jianying.com/canvas-cli/install.sh";

function resolveManagedCliDir(dataDir) {
  const base = typeof dataDir === "function" ? dataDir() : String(dataDir || "");
  if (!base) return "";
  return path.join(String(base), "cli-bin");
}

function parseSha256Sums(text, filename) {
  const target = String(filename || "").trim();
  if (!target) return "";
  for (const line of String(text || "").split(/\r?\n/)) {
    const m = line.trim().match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (m && path.basename(m[2].trim()) === target) {
      return m[1].toLowerCase();
    }
  }
  return "";
}

function fetchTextWithRedirect(url, timeoutMs = 20000, redirects = 0) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch (e) {
      return reject(e);
    }
    const mod = parsed.protocol === "http:" ? http : https;
    const req = mod.get(
      parsed,
      { headers: { "User-Agent": "MTNode/1.0" }, timeout: timeoutMs },
      (res) => {
        const code = res.statusCode || 0;
        if (code >= 300 && code < 400 && res.headers.location && redirects < 5) {
          res.resume();
          const next = new URL(res.headers.location, parsed).toString();
          return fetchTextWithRedirect(next, timeoutMs, redirects + 1).then(resolve, reject);
        }
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolve({ status: code, text: Buffer.concat(chunks).toString("utf8") }));
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("下载请求超时：" + url)));
  });
}

function downloadFileWithSha256(url, destPath, expectedSha256, timeoutMs = 180000, redirects = 0) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch (e) {
      return reject(e);
    }
    const mod = parsed.protocol === "http:" ? http : https;
    const req = mod.get(
      parsed,
      { headers: { "User-Agent": "MTNode/1.0" }, timeout: timeoutMs },
      (res) => {
        const code = res.statusCode || 0;
        if (code >= 300 && code < 400 && res.headers.location && redirects < 5) {
          res.resume();
          const next = new URL(res.headers.location, parsed).toString();
          return downloadFileWithSha256(next, destPath, expectedSha256, timeoutMs, redirects + 1).then(resolve, reject);
        }
        if (code < 200 || code >= 300) {
          res.resume();
          return reject(new Error(`下载失败 HTTP ${code}：${url}`));
        }
        fs.mkdirSync(path.dirname(destPath), { recursive: true });
        const tmpPath = destPath + ".tmp." + process.pid + "." + Date.now();
        const ws = fs.createWriteStream(tmpPath);
        const hash = crypto.createHash("sha256");
        let settled = false;
        const cleanupTmp = () => {
          try {
            if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
          } catch {}
        };
        const fail = (err) => {
          if (settled) return;
          settled = true;
          try {
            ws.destroy();
          } catch {}
          cleanupTmp();
          reject(err instanceof Error ? err : new Error(String(err)));
        };
        res.on("data", (chunk) => hash.update(chunk));
        res.on("error", fail);
        ws.on("error", fail);
        ws.on("finish", () => {
          if (settled) return;
          const actual = hash.digest("hex").toLowerCase();
          const expected = String(expectedSha256 || "").trim().toLowerCase();
          if (expected && actual !== expected) {
            settled = true;
            cleanupTmp();
            return reject(new Error(`CLI 文件校验失败（SHA-256 不匹配：期望 ${expected.slice(0, 12)}…，实际 ${actual.slice(0, 12)}…）`));
          }
          try {
            fs.renameSync(tmpPath, destPath);
            if (process.platform !== "win32") {
              try {
                fs.chmodSync(destPath, 0o755);
              } catch {}
            }
            settled = true;
            resolve({ path: destPath, sha256: actual });
          } catch (renameErr) {
            fail(renameErr);
          }
        });
        res.pipe(ws);
      },
    );
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("下载超时：" + url)));
  });
}

const UPDREAM_CHANNELS = [
  {
    id: "cli",
    name: "Updream 官方 CLI（updream · 推荐）",
    host: "local-cli",
    baseUrl: "",
  },
  {
    id: "remote_mcp",
    name: "远程 MCP URL（官方 / 自建）",
    host: "custom-mcp",
    baseUrl: "",
  },
];
const UPDREAM_DEFAULT_CHANNEL = "cli";
const UPDREAM_DEFAULT_BASE_URL = "";

const UPDREAM_FALLBACK_MODELS = [
  { id: "updream-auto", name: "Updream 自动推荐视频模型", video: true },
  { id: "seedance-2.6", name: "Seedance 2.6（Updream）", video: true },
  { id: "kling-4.5", name: "Kling 4.5（Updream）", video: true },
  { id: "vidu", name: "Vidu（Updream）", video: true },
  { id: "hailuo", name: "Hailuo（Updream）", video: true },
];

const CHANNEL_CUSTOM = "custom";

function normUrl(raw) {
  const s = String(raw == null ? "" : raw).trim().replace(/\s+/g, "");
  if (!s || !/^https?:\/\/[^\s/]+/i.test(s)) return "";
  try {
    const u = new URL(s);
    return (u.origin + u.pathname).replace(/\/+$/, "");
  } catch {
    return "";
  }
}

function resolveChannelEndpoint(provider, channels, defaultBase) {
  const p = provider || {};
  const chId = String(p.videoChannel || "").trim().toLowerCase();
  const hit = channels.find((c) => c.id === chId);
  if (hit && hit.baseUrl) return hit.baseUrl;
  let u = normUrl(p.baseUrl);
  if (u) {
    // 兼容旧版 TapNow 国际域名，自动迁移至境内腾讯云直连网关 mcp.tapnow.media
    if (/^https?:\/\/mcp\.tapnow\.ai(\/|$)/i.test(u)) {
      u = u.replace(/^https?:\/\/mcp\.tapnow\.ai/i, "https://mcp.tapnow.media");
    }
    return u;
  }
  return defaultBase;
}

function detectChannelId(provider, channels) {
  const p = provider || {};
  const chId = String(p.videoChannel || "").trim().toLowerCase();
  if (chId === CHANNEL_CUSTOM) return CHANNEL_CUSTOM;
  const hit = channels.find((c) => c.id === chId);
  if (hit) return hit.id;
  const u = normUrl(p.baseUrl);
  if (u) {
    const byUrl = channels.find((c) => c.baseUrl && normUrl(c.baseUrl) === u);
    if (byUrl) return byUrl.id;
    return CHANNEL_CUSTOM;
  }
  return channels[0].id;
}

/* ═══════════════════ 通用 live Schema 适配工具 ═══════════════════ */

function pickTool(toolsByName, candidates) {
  if (!toolsByName || !toolsByName.size) return "";
  for (const name of candidates) {
    if (toolsByName.has(name)) return name;
  }
  for (const [k] of toolsByName.entries()) {
    const low = k.toLowerCase();
    if (candidates.some((c) => low.includes(c.toLowerCase()))) return k;
  }
  return "";
}

function findVideoModelsInList(raw) {
  const out = [];
  const arr = Array.isArray(raw)
    ? raw
    : Array.isArray(raw && raw.models)
      ? raw.models
      : Array.isArray(raw && raw.data)
        ? raw.data
        : Array.isArray(raw && raw.items)
          ? raw.items
          : [];
  const seen = new Set();
  for (const item of arr) {
    const id = String(
      typeof item === "string" ? item : item && (item.id || item.model || item.modelId || item.code || item.name) || "",
    ).trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const name = String((typeof item === "object" && item && (item.name || item.title || item.label)) || id);
    out.push({ id, name, video: true });
  }
  return out;
}

function extractModelsFromToolSchemas(toolsByName, fallback) {
  const found = [];
  const seen = new Set();
  if (toolsByName && toolsByName.size) {
    for (const tool of toolsByName.values()) {
      const props = (tool && tool.inputSchema && tool.inputSchema.properties) || {};
      const mProp = props.model || props.model_id || props.modelId;
      if (mProp && Array.isArray(mProp.enum)) {
        for (const v of mProp.enum) {
          const id = String(v || "").trim();
          if (id && !seen.has(id)) {
            seen.add(id);
            found.push({ id, name: id, video: true });
          }
        }
      }
    }
  }
  return found.length ? found : fallback.slice();
}

function extractTaskStatusNorm(obj) {
  const raw = extractJsonFieldDeep(obj, ["status", "taskStatus", "task_status", "state"], 4);
  return String(raw || "").trim().toUpperCase();
}

function extractVideoUrlDeep(obj) {
  if (!obj || typeof obj !== "object") return "";
  const primaryKeys = [
    "unwatermarkedUrl",
    "noWatermarkUrl",
    "videoUrl",
    "video_url",
    "mp4_url",
    "output_url",
    "download_url",
    "downloadUrl",
  ];
  const hit1 = extractJsonFieldDeep(obj, primaryKeys, 5);
  if (hit1 && /^https?:\/\//i.test(hit1)) return hit1;
  if (Array.isArray(obj.creations)) {
    for (const c of obj.creations) {
      const u = c && (c.url || c.video_url || c.videoUrl);
      if (u && /^https?:\/\//i.test(String(u))) return String(u);
    }
  }
  if (Array.isArray(obj.outputs)) {
    for (const o of obj.outputs) {
      const u = o && (o.url || o.video_url || o.videoUrl || o.fileUrl);
      if (u && /^https?:\/\//i.test(String(u))) return String(u);
    }
  }
  const hit2 = extractJsonFieldDeep(obj, ["url", "mediaUrl", "media_url", "uri"], 5);
  if (hit2 && /^https?:\/\//i.test(hit2) && !/\.(png|jpe?g|webp|gif|svg|wav|mp3|flac)(\?|$)/i.test(hit2)) {
    return hit2;
  }
  return "";
}

function extractImageUrlDeep(obj) {
  if (!obj || typeof obj !== "object") return "";
  const primaryKeys = [
    "imageUrl",
    "image_url",
    "imgUrl",
    "img_url",
    "output_url",
    "download_url",
    "downloadUrl",
  ];
  const hit1 = extractJsonFieldDeep(obj, primaryKeys, 5);
  if (hit1 && /^https?:\/\//i.test(hit1) && !/\.(mp4|mov|webm|mkv)(\?|$)/i.test(hit1)) return hit1;
  for (const listKey of ["images", "creations", "outputs", "works", "data"]) {
    const arr = obj[listKey];
    if (!Array.isArray(arr)) continue;
    for (const item of arr) {
      if (typeof item === "string" && /^https?:\/\//i.test(item) && !/\.(mp4|mov|webm|mkv)(\?|$)/i.test(item)) {
        return item;
      }
      if (item && typeof item === "object") {
        const u = item.imageUrl || item.image_url || item.url || (item.resource && (item.resource.imageUrl || item.resource.url));
        if (u && /^https?:\/\//i.test(String(u)) && !/\.(mp4|mov|webm|mkv)(\?|$)/i.test(String(u))) {
          return String(u);
        }
      }
    }
  }
  const hit2 = extractJsonFieldDeep(obj, ["url", "mediaUrl", "media_url", "uri"], 5);
  if (hit2 && /^https?:\/\//i.test(hit2) && !/\.(mp4|mov|webm|mkv|wav|mp3|flac)(\?|$)/i.test(hit2)) {
    return hit2;
  }
  return "";
}

function extractImageBase64Deep(obj) {
  if (!obj || typeof obj !== "object") return "";
  const b = extractJsonFieldDeep(obj, ["b64_json", "b64Json", "base64", "imageBase64"], 4);
  if (typeof b === "string" && b.trim()) {
    return b.trim().replace(/^data:[^;]+;base64,/i, "");
  }
  return "";
}

function mapSizeToAspectAndRes(sizeStr) {
  const raw = String(sizeStr || "").trim().toLowerCase();
  const m = raw.match(/^(\d{2,5})\s*[x×*]\s*(\d{2,5})$/);
  if (!m) return { aspect: "auto", resolution: "2k", size: "" };
  const w = Number(m[1]);
  const h = Number(m[2]);
  if (!(w > 0 && h > 0)) return { aspect: "auto", resolution: "2k", size: "" };
  const ratio = w / h;
  const presets = [
    ["1:1", 1],
    ["4:3", 4 / 3],
    ["3:4", 3 / 4],
    ["3:2", 3 / 2],
    ["2:3", 2 / 3],
    ["16:9", 16 / 9],
    ["9:16", 9 / 16],
    ["21:9", 21 / 9],
  ];
  let best = presets[0][0];
  let bestDiff = Infinity;
  for (const [label, r] of presets) {
    const diff = Math.abs(Math.log(ratio / r));
    if (diff < bestDiff) {
      bestDiff = diff;
      best = label;
    }
  }
  const maxEdge = Math.max(w, h);
  const resolution = maxEdge >= 5000 ? "4k" : maxEdge >= 3000 ? "4k" : maxEdge >= 1500 ? "2k" : "1k";
  return { aspect: best, resolution, size: `${w}x${h}` };
}

function findTypedModelsInList(raw, kind) {
  const out = [];
  const arr = Array.isArray(raw)
    ? raw
    : Array.isArray(raw && raw.matches)
      ? raw.matches
      : Array.isArray(raw && raw.models)
        ? raw.models
        : Array.isArray(raw && raw.items)
          ? raw.items
          : Array.isArray(raw && raw.list)
            ? raw.list
            : Array.isArray(raw && raw.data)
              ? raw.data
              : raw && raw.data && typeof raw.data === "object"
                ? Array.isArray(raw.data.items)
                  ? raw.data.items
                  : Array.isArray(raw.data.models)
                    ? raw.data.models
                    : Array.isArray(raw.data.matches)
                      ? raw.data.matches
                      : Array.isArray(raw.data.list)
                        ? raw.data.list
                        : []
                : [];
  const seen = new Set();
  for (const item of arr) {
    if (item && typeof item === "object" && item.available === false) continue;
    const id = String(
      typeof item === "string"
        ? item
        : (item &&
            (item.modelCode ||
              item.modelKey ||
              item.modelId ||
              item.model_id ||
              item.id ||
              item.model ||
              item.code ||
              item.value ||
              item.name)) ||
            "",
    ).trim();
    if (!id || seen.has(id)) continue;
    let itemKind = kind;
    if (item && typeof item === "object") {
      const typesArr = Array.isArray(item.types)
        ? item.types.map((t) => String(t || "").toLowerCase())
        : Array.isArray(item.nodeTypes)
          ? item.nodeTypes.map((t) => String(t || "").toLowerCase())
          : [];
      const single = String(
        item.supportModality || item.type || item.modality || item.kind || "",
      ).toLowerCase();
      if (typesArr.length) {
        if (typesArr.includes("image") && !typesArr.includes("video")) itemKind = "image";
        else if (typesArr.includes("video")) itemKind = "video";
        else continue;
      } else if (single) {
        if (single === "image") itemKind = "image";
        else if (single === "video") itemKind = "video";
        else if (/^(audio|text|script|storyboard|music|tts|3d|model3d)$/.test(single)) continue;
      }
    }
    if (itemKind !== "image" && itemKind !== "video") continue;
    seen.add(id);
    const name = String(
      (typeof item === "object" &&
        item &&
        (item.displayName || item.display_name || item.modelName || item.name || item.title || item.label)) ||
        id,
    ).trim();
    const entry = { id, name: name || id, kind: itemKind };
    if (itemKind === "image") entry.image = true;
    else entry.video = true;
    out.push(entry);
  }
  return out;
}

function isTerminalFailure(st) {
  return /^(FAILED|FAIL|ERROR|CANCELED|CANCELLED|REJECTED|TIMEOUT|EXPIRED)$/.test(String(st || "").toUpperCase());
}

function isTerminalSuccess(st) {
  return /^(SUCCEED|SUCCEEDED|COMPLETED|COMPLETE|SUCCESS|DONE|FINISHED)$/.test(String(st || "").toUpperCase());
}

const SENSITIVE_CREDIT_KEY_RE = /token|secret|apikey|api_key|password|cookie|authorization/i;

function sanitizeRawCreditObj(obj, depth = 0) {
  if (!obj || typeof obj !== "object" || depth > 2) return null;
  if (Array.isArray(obj)) {
    return obj.slice(0, 12).map((item) =>
      item && typeof item === "object" ? sanitizeRawCreditObj(item, depth + 1) : item,
    );
  }
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (SENSITIVE_CREDIT_KEY_RE.test(k)) continue;
    if (v === null || v === undefined || typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      out[k] = v;
    } else if (depth < 2 && typeof v === "object") {
      const cleaned = sanitizeRawCreditObj(v, depth + 1);
      if (cleaned !== null) out[k] = cleaned;
    }
  }
  return Object.keys(out).length ? out : null;
}

const CREDIT_META_SKIP_RE = /^(?:user_?id|id|code|status|version|limit|count|port|time|timestamp|at|max|min|membership.*|tier.*)$/i;
const CREDIT_BALANCE_KEY_RE =
  /(?:remain|avail|left|curr|total|usable|wallet|balance).*(?:credit|point|coin|tapie|balance|quota)|(?:credit|point|coin|tapie|balance|quota).*(?:remain|avail|left|balance)/i;
const CREDIT_DAILY_KEY_RE = /(?:daily|today).*(?:credit|point|coin|tapie|quota|free)/i;

function findNumericCreditByRegex(obj, re, maxDepth = 3) {
  if (!obj || typeof obj !== "object" || maxDepth < 0) return "";
  for (const [k, v] of Object.entries(obj)) {
    if (SENSITIVE_CREDIT_KEY_RE.test(k) || CREDIT_META_SKIP_RE.test(k)) continue;
    if (re.test(k) && (typeof v === "number" || (typeof v === "string" && /^-?\d+(?:\.\d+)?$/.test(v.trim())))) {
      return String(v).trim();
    }
  }
  for (const [k, v] of Object.entries(obj)) {
    if (SENSITIVE_CREDIT_KEY_RE.test(k)) continue;
    if (v && typeof v === "object") {
      const hit = findNumericCreditByRegex(v, re, maxDepth - 1);
      if (hit !== "") return hit;
    }
  }
  return "";
}

function extractStructuredCredits(obj, defaultUnit) {
  if (!obj || typeof obj !== "object") return null;
  const pickStr = (keys, depth = 4) => {
    const v = extractJsonFieldDeep(obj, keys, depth);
    return v === undefined || v === null ? "" : String(v).trim();
  };
  let balance = pickStr([
    "availableRemainCredits",
    "available_remain_credits",
    "availableCredits",
    "available_credits",
    "remainCredits",
    "remain_credits",
    "remainingCredits",
    "remaining_credits",
    "balanceCredits",
    "balance_credits",
    "permanentCredits",
    "permanent_credits",
    "creditBalance",
    "credit_balance",
    "creditsBalance",
    "credits_balance",
    "tapiesBalance",
    "tapies_balance",
    "remainingTapies",
    "remaining_tapies",
    "availableTapies",
    "available_tapies",
    "totalTapies",
    "total_tapies",
    "tapies",
    "rhCoin",
    "rh_coin",
    "coinBalance",
    "coin_balance",
    "totalCredits",
    "total_credits",
    "totalCredit",
    "total_credit",
    "remainCredit",
    "remain_credit",
    "generalCredits",
    "general_credits",
    "credits",
    "balance",
    "points",
    "quota",
  ]);
  let daily = pickStr([
    "dailyRemainCredits",
    "daily_remain_credits",
    "dailyFreeCredits",
    "daily_free_credits",
    "dailyCredits",
    "daily_credits",
    "todayCredits",
    "today_credits",
    "dailyRemaining",
    "daily_remaining",
    "freeDaily",
    "dailyTapies",
    "daily_tapies",
  ]);
  const free = pickStr([
    "freeQuotaRemaining",
    "free_quota_remaining",
    "freeRemainCredits",
    "free_remain_credits",
    "giftRemainCredits",
    "gift_remain_credits",
    "freeCredits",
    "free_credits",
    "freeCredit",
    "free_credit",
    "giftCredits",
    "gift_credits",
    "giftCredit",
    "gift_credit",
    "bonusCredits",
    "bonus_credits",
    "exclusiveCredits",
    "exclusive_credits",
    "promoCredits",
    "promo_credits",
    "activityCredits",
    "activity_credits",
    "freeTapies",
    "free_tapies",
    "freeQuota",
    "free_quota",
  ]);
  if (!daily) daily = findNumericCreditByRegex(obj, CREDIT_DAILY_KEY_RE, 3);
  if (!balance) balance = findNumericCreditByRegex(obj, CREDIT_BALANCE_KEY_RE, 3);
  const monthly = pickStr([
    "monthlyCredits",
    "monthly_credits",
    "monthlyRemaining",
    "monthly_remaining",
  ]);
  const monthlyLimit = pickStr(["monthlyLimit", "monthly_limit"]);
  const promo = pickStr(["promo", "promotion", "discount", "benefit", "coupon", "vipBenefit"]);
  const expiresAt = pickStr(["expireAt", "expires_at", "expireTime", "resetAt", "reset_at"]);
  if (!balance && !daily && !free && !monthly && !promo) return null;
  const res = {
    unit: String(defaultUnit || "积分"),
  };
  if (balance !== "") res.balance = balance;
  if (daily !== "") res.daily = daily;
  if (free !== "") res.free = free;
  if (monthly !== "") res.monthly = monthly;
  if (monthlyLimit !== "") res.monthlyLimit = monthlyLimit;
  if (promo !== "") res.promo = promo;
  if (expiresAt !== "") res.expiresAt = expiresAt;
  const raw = sanitizeRawCreditObj(obj, 0);
  if (raw) res.raw = raw;
  return res;
}

function mapArgsToSchema(schema, candidates) {
  const props = (schema && schema.properties) || {};
  const hasSchema = Object.keys(props).length > 0;
  const out = {};
  for (const [keys, value] of candidates) {
    if (value === undefined || value === null || value === "") continue;
    const keyList = Array.isArray(keys) ? keys : [keys];
    let target = "";
    if (hasSchema) {
      target = keyList.find((k) => Object.prototype.hasOwnProperty.call(props, k)) || "";
    } else {
      target = keyList[0];
    }
    if (!target) continue;
    const pDecl = props[target];
    if (pDecl && Array.isArray(pDecl.enum) && pDecl.enum.length) {
      const w = String(value).toLowerCase();
      const matched = pDecl.enum.find((ev) => String(ev).toLowerCase() === w);
      if (matched !== undefined) {
        out[target] = matched;
      } else if (typeof value === "number" && pDecl.enum.some((ev) => Number(ev) === value)) {
        out[target] = pDecl.enum.find((ev) => Number(ev) === value);
      }
      continue;
    }
    if (pDecl && pDecl.type === "string" && typeof value !== "string") {
      out[target] = String(value);
    } else if (pDecl && (pDecl.type === "integer" || pDecl.type === "number") && typeof value === "string") {
      const n = Number(value);
      if (Number.isFinite(n)) out[target] = pDecl.type === "integer" ? Math.round(n) : n;
    } else if (pDecl && pDecl.type === "boolean") {
      out[target] = !!value;
    } else {
      out[target] = value;
    }
  }
  return out;
}

async function finalizeVideoDownload(spec, deps, helpers, taskId, videoUrl, extra, emitProgress, recordFn) {
  const wfId = String((spec && spec.wfId) || "default");
  const nodeId = String((spec && spec.nodeId) || "");
  const abKey = String((spec && spec.abKey) || "");
  const dir = deps && typeof deps.assetsDirForWf === "function" ? deps.assetsDirForWf(wfId) : "";
  if (!dir) throw new Error("缺少资产存储目录（assetsDirForWf）");
  fs.mkdirSync(dir, { recursive: true });
  const baseName = String((spec && spec.outName) || "video_" + Date.now()).replace(/[^\w.-]/g, "_");
  const ext = helpers.inferVideoExt(videoUrl, spec && spec.videoOpts && spec.videoOpts.outputFormat);
  const outPath = path.join(dir, baseName + "." + ext);

  if (emitProgress) {
    emitProgress({ nodeId, stage: "download", taskId, message: "正在下载视频产物…" });
  }
  for (let tries = 1; ; tries++) {
    try {
      await helpers.downloadToFile(videoUrl, outPath, abKey);
      break;
    } catch (e) {
      if (!helpers.isTransientNetError(e) || tries >= 5) throw helpers.tagTaskId(e, taskId);
      await helpers.sleepAbortable(jitterPollMs(Math.min(20000, 4000 * tries)), abKey);
    }
  }
  if (taskId && typeof recordFn === "function") {
    recordFn({ taskId, status: "SUCCEEDED", model: String((spec && spec.model) || "") });
  }
  if (emitProgress) {
    emitProgress({ nodeId, stage: "done", taskId, message: "视频下载完成" });
  }
  return {
    ok: true,
    path: outPath,
    ext,
    lastFramePath: (extra && extra.lastFramePath) || "",
    videoUrl,
    lastFrameUrl: (extra && extra.lastFrameUrl) || "",
    taskId,
    duration: extra && extra.duration,
    resolution: extra && extra.resolution,
    usage: (extra && extra.usage) || null,
  };
}

async function uploadMediaViaMcp(core, provider, toolsByName, filePath, helpers, abKey, label) {
  if (!filePath) return "";
  if (/^https?:\/\//i.test(filePath)) return filePath;
  if (/^data:/i.test(filePath)) return filePath;
  const abs = helpers.normalizeMediaSource(filePath);
  if (!abs || !fs.existsSync(abs)) throw new Error("参考媒体文件不存在：" + abs);
  const stat = fs.statSync(abs);
  const filename = path.basename(abs) || "media.bin";
  const mimeType = helpers.mimeFromPath(abs);
  const rpcAbort = { abKey, ensureTaskEntry: helpers.ensureTaskEntry };

  const ticketTool = pickTool(toolsByName, [
    "upload_ticket",
    "file_upload",
    "get_upload_url",
    "upload_media",
    "upload_file",
    "upload_asset",
    "create_upload",
    "upload_image",
  ]);
  if (ticketTool) {
    const schema = (toolsByName.get(ticketTool) && toolsByName.get(ticketTool).inputSchema) || {};
    const args = mapArgsToSchema(schema, [
      [["fileName", "filename", "name", "file_name"], filename],
      [["contentType", "mimeType", "mime_type", "content_type"], mimeType],
      [["fileSize", "size", "byteSize", "file_size"], stat.size],
      [["filePath", "file_path", "path"], abs],
    ]);
    const res = await core.callTool(provider, ticketTool, args, 30000, rpcAbort);
    const directUrl = extractJsonFieldDeep(res, ["publicUrl", "fileUrl", "mediaUrl", "assetUrl", "downloadUrl"], 4);
    const uploadUrl = extractJsonFieldDeep(res, ["uploadUrl", "upload_url", "presignedUrl", "putUrl", "signedUrl"], 4);
    const ticket = extractJsonFieldDeep(res, ["ticket", "token", "uploadToken"], 4);
    const uploadId = extractJsonFieldDeep(res, ["uploadId", "upload_id", "fileId", "file_id", "assetId", "asset_id"], 4);

    if (uploadUrl && /^https?:\/\//i.test(uploadUrl)) {
      helpers.checkAborted(abKey);
      let upRes;
      if (ticket) {
        upRes = await streamUploadMultipart(uploadUrl, { ticket }, "file", abs, mimeType, {
          filename,
          abKey,
          ensureTaskEntry: helpers.ensureTaskEntry,
          timeoutMs: 300000,
          timeoutMessage: `上传媒体至 ${label} 超时`,
        });
      } else {
        upRes = await streamUploadPut(
          uploadUrl,
          abs,
          { "Content-Type": mimeType },
          {
            abKey,
            ensureTaskEntry: helpers.ensureTaskEntry,
            timeoutMs: 300000,
            timeoutMessage: `上传媒体至 ${label} 超时`,
          },
        );
      }
      if (upRes.status >= 400) {
        throw new Error(`上传媒体至 ${label} 失败 HTTP ${upRes.status}：${String(upRes.text || "").slice(0, 300)}`);
      }
      const completeTool = pickTool(toolsByName, ["upload_complete", "complete_upload"]);
      if (completeTool && uploadId) {
        const cSchema = (toolsByName.get(completeTool) && toolsByName.get(completeTool).inputSchema) || {};
        const cArgs = mapArgsToSchema(cSchema, [
          [["uploadId", "upload_id", "fileId", "file_id", "assetId", "asset_id", "id"], uploadId],
          [["ticket"], ticket],
        ]);
        try {
          const cRes = await core.callTool(provider, completeTool, cArgs, 30000, rpcAbort);
          const cUrl = extractJsonFieldDeep(cRes, ["url", "fileUrl", "mediaUrl", "publicUrl", "assetUrl"], 4);
          if (cUrl) return cUrl;
        } catch {}
      }
      const returnedUrl = extractJsonFieldDeep(upRes.j || {}, ["url", "mediaUrl", "fileUrl", "publicUrl"], 4);
      if (returnedUrl) return returnedUrl;
      if (directUrl) return directUrl;
      // 去掉 presigned query 兜底
      return uploadUrl.split("?")[0];
    }
    if (directUrl) return directUrl;
  }

  // 小文件无上传工具时回退 data URI（仅图像且 <= 10MB，避免大文件占内存）
  if (/^image\//i.test(mimeType) && stat.size <= 10 * 1024 * 1024 && typeof helpers.fileToDataUri === "function") {
    return helpers.fileToDataUri(abs);
  }
  throw new Error(`${label} 当前连接未开放可用的文件上传工具，请提供公网 HTTP(S) 链接或 ≤10MB 图片`);
}

function buildGenericMcpVideoAdapter(cfg) {
  const {
    label,
    providerType,
    authMode,
    authFileName,
    keyFileName,
    tasksFileName,
    defaultScopes,
    channels,
    defaultBaseUrl,
    fallbackModels,
    submitTools,
    imageSubmitTools = [
      "generate_image",
      "text_to_image",
      "image_to_image",
      "create_image",
      "image_generation",
      "txt2img",
      "img2img",
      "gen_image",
    ],
    imageAutoModel = "",
    queryTools,
    accountTool,
    modelListTool,
    omitAutoModel,
    creditUnit,
    previewMethod,
    authHeaderHint,
    routeTool,
    dataDir,
    openExternal,
    onWarn,
    resolveApiKey,
  } = cfg;

  const resolveEndpoint = (p) => resolveChannelEndpoint(p, channels, defaultBaseUrl);
  const resolveChannel = (p) => detectChannelId(p, channels);

  const core = createRemoteMcpClient({
    label,
    authSettingsHint: `请在「设置 → 视频模型 → ${label}」中完成授权或填写密钥`,
    dataDir,
    openExternal,
    onWarn,
    authMode,
    authFileName,
    keyFileName,
    tasksFileName,
    defaultScopes,
    resolveEndpoint,
    resolveChannel,
    resolveApiKey: (p) =>
      typeof resolveApiKey === "function" ? resolveApiKey(p) : String((p && p.apiKey) || "").trim(),
  });

  async function syncAccountAndModels(provider, opt) {
    const o = opt || {};
    const toolsByName = await core.listAllTools(provider, { abKey: o.abKey, ensureTaskEntry: o.ensureTaskEntry });
    let account = null;
    let credits = null;
    const accToolName = Array.isArray(accountTool)
      ? pickTool(toolsByName, accountTool)
      : accountTool && toolsByName.has(accountTool)
        ? accountTool
        : "";
    if (accToolName) {
      try {
        const uRes = await core.callTool(provider, accToolName, {}, 20000);
        const userId = extractJsonFieldDeep(uRes, ["userId", "user_id"], 3);
        const rawName = extractJsonFieldDeep(uRes, ["nickname", "userName", "username", "name", "email"], 3);
        const name = rawName || (userId ? "ID " + userId : "");
        let tier = extractJsonFieldDeep(
          uRes,
          [
            "membershipTypeDescription",
            "membershipType",
            "membership_type",
            "memberName",
            "subscriptionPlan",
            "subscription_plan",
            "subscription_tier",
            "tier",
            "membershipTier",
            "vipLevel",
            "plan",
            "planName",
            "plan_name",
          ],
          5,
        );
        const site = extractJsonFieldDeep(uRes, ["site"], 3);
        const idName = extractJsonFieldDeep(uRes, ["nickname", "userName", "username", "accountName", "name", "email"], 4);
        const idUid = extractJsonFieldDeep(uRes, ["userId", "user_id"], 4);
        const finalName = idName || name || (idUid ? "ID " + idUid : "");
        const finalUid = idUid || userId;
        if (!tier && site) tier = String(site).toUpperCase();
        if (finalName || tier || finalUid) {
          account = { name: finalName || label, tier: tier || "" };
          if (finalUid) account.userId = finalUid;
        }
        credits = extractStructuredCredits(uRes, creditUnit || "积分");
      } catch {}
    }

    const buildModelListArgs = (mSchema, wantKind) => {
      const props = (mSchema && mSchema.properties) || {};
      const args = {};
      if (Object.prototype.hasOwnProperty.call(props, "action")) {
        const aEnum = props.action && Array.isArray(props.action.enum) ? props.action.enum : null;
        if (!aEnum || aEnum.includes("search")) args.action = "search";
      }
      if (wantKind) {
        const typeKey = ["type", "nodeType", "category", "modality", "kind"].find((k) =>
          Object.prototype.hasOwnProperty.call(props, k),
        );
        if (typeKey) args[typeKey] = wantKind;
      }
      const sizeKey = ["size", "limit", "pageSize", "page_size"].find((k) =>
        Object.prototype.hasOwnProperty.call(props, k),
      );
      if (sizeKey) {
        const maxVal = Number(props[sizeKey] && props[sizeKey].maximum);
        args[sizeKey] = Number.isFinite(maxVal) && maxVal > 0 ? Math.min(200, maxVal) : 200;
      }
      if (Object.prototype.hasOwnProperty.call(props, "page")) {
        args.page = 1;
      }
      return args;
    };

    let modelsMeta = [];
    let imgModelsMeta = [];
    const mListToolName = Array.isArray(modelListTool)
      ? pickTool(toolsByName, modelListTool)
      : modelListTool && toolsByName.has(modelListTool)
        ? modelListTool
        : "";
    if (mListToolName) {
      const mSchema = (toolsByName.get(mListToolName) && toolsByName.get(mListToolName).inputSchema) || {};
      const mProps = (mSchema && mSchema.properties) || {};
      const hasTypeParam = ["type", "nodeType", "category", "modality", "kind"].some((k) =>
        Object.prototype.hasOwnProperty.call(mProps, k),
      );
      try {
        const mArgs = buildModelListArgs(mSchema, "video");
        const mRes = await core.callTool(provider, mListToolName, mArgs, 25000);
        modelsMeta = findTypedModelsInList(mRes, "video");
      } catch {}
      if (hasTypeParam) {
        try {
          const iArgs = buildModelListArgs(mSchema, "image");
          const iRes = await core.callTool(provider, mListToolName, iArgs, 25000);
          imgModelsMeta = findTypedModelsInList(iRes, "image");
        } catch {}
      }
      if (!modelsMeta.length && !imgModelsMeta.length) {
        try {
          const allArgs = buildModelListArgs(mSchema, "");
          const aRes = await core.callTool(provider, mListToolName, allArgs, 25000);
          const mixed = findTypedModelsInList(aRes, "video");
          modelsMeta = mixed.filter((m) => m.kind === "video");
          imgModelsMeta = mixed.filter((m) => m.kind === "image");
        } catch {}
      }
    }
    if (!modelsMeta.length) {
      modelsMeta = extractModelsFromToolSchemas(toolsByName, fallbackModels).map((m) =>
        Object.assign({ kind: m.kind || (m.image ? "image" : "video") }, m),
      );
    }

    const imgToolNames = imageSubmitTools.filter((t) => toolsByName.has(t));
    if (!imgModelsMeta.length && imgToolNames.length) {
      const seenImg = new Set();
      for (const tn of imgToolNames) {
        const props = (toolsByName.get(tn) && toolsByName.get(tn).inputSchema && toolsByName.get(tn).inputSchema.properties) || {};
        const mProp = props.model || props.model_id || props.modelId;
        if (mProp && Array.isArray(mProp.enum)) {
          for (const v of mProp.enum) {
            const id = String(v || "").trim();
            if (id && !seenImg.has(id)) {
              seenImg.add(id);
              imgModelsMeta.push({ id, name: id, kind: "image", image: true });
            }
          }
        }
      }
      if (!imgModelsMeta.length && imageAutoModel) {
        imgModelsMeta.push({ id: imageAutoModel, name: `${label} 自动推荐图像模型`, kind: "image", image: true });
      }
    }
    const mergedMeta = [];
    const seenAll = new Set();
    for (const m of modelsMeta.concat(imgModelsMeta)) {
      if (!m || !m.id || seenAll.has(m.id)) continue;
      seenAll.add(m.id);
      mergedMeta.push(m);
    }

    const models = mergedMeta.map((m) => m.id);
    const rec = core.getAuthRecord(provider);
    if (rec) {
      rec.accountSummary = { catalogVersion: 2, account, credits, models, meta: mergedMeta };
      core.setAuthRecord(provider, rec);
    }
    return core.sanitizeStatus(provider, rec, { account, credits, models, meta: mergedMeta });
  }

  async function getStatus(provider) {
    const mode = core.effectiveAuthMode(provider);
    const rec = core.getAuthRecord(provider);
    if (mode === "oauth21" && (!rec || !rec.accessToken)) {
      return core.sanitizeStatus(provider, null);
    }
    if ((mode === "bearer" || mode === "token") && !core.sanitizeStatus(provider, rec).loggedIn) {
      return core.sanitizeStatus(provider, null);
    }
    const staleCatalog =
      rec &&
      rec.accessToken &&
      (!rec.accountSummary || rec.accountSummary.catalogVersion !== 2);
    if ((provider && provider.refresh) || staleCatalog) {
      try {
        await core.ensureValidAccessToken(provider, { forceRefresh: false });
        return await syncAccountAndModels(provider, {});
      } catch (err) {
        if (staleCatalog && !(provider && provider.refresh)) {
          return core.sanitizeStatus(provider, rec);
        }
        return Object.assign(core.sanitizeStatus(provider, rec), {
          ok: false,
          error: String((err && err.message) || err),
        });
      }
    }
    return core.sanitizeStatus(provider, rec);
  }

  async function login(params) {
    return await core.login(params, (provider) => syncAccountAndModels(provider, {}));
  }

  async function validateSession(provider) {
    try {
      await core.ensureValidAccessToken(provider, { forceRefresh: false });
      const st = await syncAccountAndModels(provider, {});
      return { ok: true, status: st };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  }

  async function listModels(provider, apiKey) {
    const p = Object.assign({}, provider, apiKey ? { apiKey } : {});
    await core.ensureValidAccessToken(p, { forceRefresh: false });
    const st = await syncAccountAndModels(p, {});
    const hasLive = !!(st.models && st.models.length);
    return {
      ok: true,
      models: hasLive ? st.models : fallbackModels.map((m) => m.id),
      meta: st.meta && st.meta.length ? st.meta : fallbackModels.slice(),
      modelsFromFallback: !hasLive,
      endpoint: resolveEndpoint(p),
    };
  }

  async function listTasks(provider, opts) {
    await core.ensureValidAccessToken(provider, { forceRefresh: false });
    const rawList = core.listLocalTasks(provider);
    const o = opts || {};
    const pageNo = Math.max(1, Math.round(Number(o.pageNo) || 1));
    const pageSize = Math.min(50, Math.max(1, Math.round(Number(o.pageSize) || 20)));
    const start = (pageNo - 1) * pageSize;
    const sliced = rawList.slice(start, start + pageSize).map((r) => ({
      taskId: String(r.taskId),
      status: String(r.status || "SUBMITTED").toUpperCase(),
      model: String(r.model || ""),
      createdAt: Number(r.createdAt || 0),
      tool: String(r.tool || ""),
      promptHead: String(r.promptHead || ""),
    }));
    return {
      ok: true,
      tasks: sliced,
      total: rawList.length,
      pageNo,
      pageSize,
      totalPage: Math.max(1, Math.ceil(rawList.length / pageSize)),
      endpoint: resolveEndpoint(provider),
    };
  }

  async function callVideo(spec, deps, helpers) {
    const provider = (spec && spec.provider) || {};
    const vo = (spec && spec.videoOpts) || {};
    const abKey = String((spec && spec.abKey) || "");
    const nodeId = String((spec && spec.nodeId) || "");
    const emitProgress =
      deps && typeof deps.emitProgress === "function"
        ? deps.emitProgress
        : deps && typeof deps.onProgress === "function"
          ? deps.onProgress
          : null;
    const rpcAbort = { abKey, ensureTaskEntry: helpers.ensureTaskEntry };

    // 允许外部 apiKeyOf 覆盖（如主进程从加密库取出 key）
    const pWithKey = Object.assign({}, provider);
    if (deps && typeof deps.apiKeyOf === "function") {
      const k = deps.apiKeyOf(provider);
      if (k) pWithKey.apiKey = k;
    }

    await core.ensureValidAccessToken(pWithKey, { forceRefresh: false });
    const toolsByName = await core.listAllTools(pWithKey, rpcAbort);

    let taskId = String((spec && spec.resumeTaskId) || "").trim();
    const chosenModel = String((spec && spec.model) || (fallbackModels[0] && fallbackModels[0].id) || "");
    let immediateUrl = "";
    let immediateRaw = null;

    const queryToolName = pickTool(toolsByName, queryTools);

    if (taskId) {
      helpers.recordVideoTask(deps, spec && spec.wfId, {
        phase: "resumed",
        taskId,
        nodeId,
        model: chosenModel,
        providerId: String((spec && spec.providerId) || pWithKey.id || ""),
      });
      if (emitProgress) {
        emitProgress({ nodeId, stage: "resume", taskId, message: "断点续联 · 接着轮询 " + taskId });
      }
    } else {
      const media = helpers.classifyVideoMedia(spec);
      const chosenTool =
        (typeof routeTool === "function" && routeTool(toolsByName, media, spec)) ||
        pickTool(toolsByName, submitTools);
      if (!chosenTool) {
        throw new Error(`${label} 当前 MCP 连接未找到可用的视频生成工具（tools: ${Array.from(toolsByName.keys()).join(", ") || "空"}）`);
      }

      const uploadOne = async (src, roleLabel) => {
        if (!src) return "";
        if (/^https?:\/\//i.test(src)) return src;
        if (emitProgress) {
          emitProgress({ nodeId, stage: "upload", message: `上传${label}${roleLabel}…` });
        }
        return await uploadMediaViaMcp(core, pWithKey, toolsByName, src, helpers, abKey, label);
      };

      const firstFrame = await uploadOne(media.firstFrame, "首帧图");
      const lastFrame = await uploadOne(media.lastFrame, "尾帧图");
      const refImages = [];
      for (const u of media.refImages) refImages.push(await uploadOne(u, "参考图"));
      const refVideos = [];
      for (const u of media.refVideos) refVideos.push(await uploadOne(u, "参考视频"));
      const refAudios = [];
      for (const u of media.refAudios) refAudios.push(await uploadOne(u, "参考音频"));

      const allImages = [firstFrame, lastFrame, ...refImages].filter(Boolean);
      const toolSchema = (toolsByName.get(chosenTool) && toolsByName.get(chosenTool).inputSchema) || {};
      const dur = vo.duration != null && Number(vo.duration) > 0 ? Math.round(Number(vo.duration)) : undefined;
      const ratio = vo.ratio && vo.ratio !== "adaptive" ? String(vo.ratio) : undefined;
      const res = vo.resolution ? String(vo.resolution).toLowerCase() : undefined;

      const modelArg = omitAutoModel && /-auto$/i.test(chosenModel) ? undefined : chosenModel || undefined;
      const args = mapArgsToSchema(toolSchema, [
        [["prompt", "text", "description"], String((spec && spec.prompt) || "").trim()],
        [["negative_prompt", "negativePrompt"], String(vo.negativePrompt || "").trim() || undefined],
        [["model", "model_id", "modelId"], modelArg],
        [["duration", "seconds", "length"], dur],
        [["aspect_ratio", "aspectRatio", "ratio"], ratio],
        [["resolution", "size"], res],
        [["generate_audio", "enable_audio", "audio", "with_audio"], typeof vo.audio === "boolean" ? vo.audio : undefined],
        [["first_frame", "firstFrame", "first_frame_url", "firstFrameUrl", "image", "image_url", "start_image"], firstFrame || (refImages[0] && !allImages.slice(1).length ? refImages[0] : undefined)],
        [["last_frame", "lastFrame", "last_frame_url", "lastFrameUrl", "end_image", "tail_image"], lastFrame || undefined],
        [["images", "reference_images", "referenceImages", "image_urls", "imageUrls"], allImages.length ? allImages : undefined],
        [["videos", "reference_videos", "referenceVideos"], refVideos.length ? refVideos : undefined],
        [["audios", "reference_audios", "referenceAudios"], refAudios.length ? refAudios : undefined],
        [["seed"], vo.seed != null && vo.seed !== "" && Number.isFinite(Number(vo.seed)) && Number(vo.seed) >= 0 ? Math.round(Number(vo.seed)) : undefined],
        [["watermark"], typeof vo.watermark === "boolean" ? vo.watermark : undefined],
      ]);

      if (emitProgress) {
        emitProgress({ nodeId, stage: "submit", message: `提交 ${label}（${chosenTool}）任务…` });
      }
      let submitRes;
      try {
        submitRes = await core.callTool(pWithKey, chosenTool, args, 120000, rpcAbort);
      } catch (e) {
        const err = e instanceof Error ? e : new Error(String(e));
        if (helpers.isTransientNetError(err)) {
          err.submitUncertain = true;
          err.hint = `提交请求断在半路，${label} 服务端可能已创建任务，请勿盲目重复提交。`;
        }
        throw err;
      }

      immediateRaw = submitRes;
      immediateUrl = extractVideoUrlDeep(submitRes);
      taskId = extractJsonFieldDeep(
        submitRes,
        ["taskId", "task_id", "generationId", "generation_id", "creation_id", "jobId", "job_id", "id"],
        4,
      );

      if (taskId) {
        helpers.recordVideoTask(deps, spec && spec.wfId, {
          phase: "submitted",
          taskId,
          nodeId,
          model: chosenModel,
          providerId: String((spec && spec.providerId) || pWithKey.id || ""),
        });
        core.recordLocalTask(pWithKey, {
          taskId,
          model: chosenModel,
          tool: chosenTool,
          endpoint: resolveEndpoint(pWithKey),
          promptHead: String((spec && spec.prompt) || "").slice(0, 120),
          status: extractTaskStatusNorm(submitRes) || "SUBMITTED",
        });
        if (emitProgress) {
          emitProgress({ nodeId, stage: "submitted", taskId, message: "任务已提交 · " + taskId });
        }
      }
      if (immediateUrl) {
        return await finalizeVideoDownload(
          spec,
          deps,
          helpers,
          taskId,
          immediateUrl,
          { raw: immediateRaw },
          emitProgress,
          (entry) => core.recordLocalTask(pWithKey, entry),
        );
      }
      if (!taskId) {
        throw new Error(`${label} 未返回 taskId 且无成片 URL`);
      }
    }

    if (!queryToolName) {
      throw helpers.tagTaskId(
        new Error(`${label} 当前 MCP 连接未开放任务查询工具（tools: ${Array.from(toolsByName.keys()).join(", ")}）`),
        taskId,
      );
    }

    const qSchema = (toolsByName.get(queryToolName) && toolsByName.get(queryToolName).inputSchema) || {};
    const qArgs = mapArgsToSchema(qSchema, [
      [["taskId", "task_id", "generationId", "generation_id", "creation_id", "jobId", "job_id", "id"], taskId],
    ]);

    const pollIntervalMs = Math.max(100, Number(pWithKey.videoPollIntervalMs) || 5000);
    const startedAt = Date.now();
    while (true) {
      helpers.checkAborted(abKey);
      await helpers.sleepAbortable(pollIntervalMs, abKey);

      let qRes = null;
      for (let netFails = 1; ; netFails++) {
        try {
          qRes = await core.callTool(pWithKey, queryToolName, qArgs, 60000, rpcAbort);
          break;
        } catch (e) {
          if (!helpers.isTransientNetError(e) || netFails >= 10) throw helpers.tagTaskId(e, taskId);
          await helpers.sleepAbortable(Math.min(30000, 3000 * netFails), abKey);
        }
      }

      const st = extractTaskStatusNorm(qRes);
      const vidUrl = extractVideoUrlDeep(qRes);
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
      if (isTerminalFailure(st)) {
        const msg = extractJsonFieldDeep(qRes, ["errorMessage", "errMsg", "failReason", "message", "error"], 4);
        core.recordLocalTask(pWithKey, { taskId, status: st });
        throw helpers.tagTaskId(new Error(`${label} 视频生成失败（${st}）：${msg || "上游未返回原因"}`), taskId);
      }
      if (isTerminalSuccess(st) || vidUrl) {
        if (!vidUrl) {
          throw helpers.tagTaskId(new Error(`${label} 任务已完成但未返回视频 URL`), taskId);
        }
        return await finalizeVideoDownload(
          spec,
          deps,
          helpers,
          taskId,
          vidUrl,
          { raw: qRes },
          emitProgress,
          (entry) => core.recordLocalTask(pWithKey, entry),
        );
      }
    }
  }

  function buildPreview(spec, helpers) {
    const provider = (spec && spec.provider) || {};
    const vo = (spec && spec.videoOpts) || {};
    const media = helpers.classifyVideoMedia(spec);
    return {
      ok: true,
      request: {
        method: previewMethod || "POST (MCP Streamable HTTP)",
        url: resolveEndpoint(provider),
        pollTemplate: `MCP tools/call: ${queryTools[0] || "task_status"}({ task_id })`,
        headers: {
          Authorization: authHeaderHint || (authMode === "token" ? "Token <Vidu Token>" : "Bearer <OAuth / API Key>"),
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        multipart: null,
        body: {
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            name: submitTools[0],
            arguments: {
              model: String((spec && spec.model) || (fallbackModels[0] && fallbackModels[0].id) || ""),
              prompt: String((spec && spec.prompt) || ""),
              duration: vo.duration,
              resolution: vo.resolution,
              aspect_ratio: vo.ratio,
              mediaMode: media.mode,
            },
          },
        },
      },
    };
  }

  async function callImage(spec, deps, helpers) {
    const provider = (spec && spec.provider) || {};
    const abKey = String((spec && spec.abKey) || "");
    const rpcAbort = { abKey, ensureTaskEntry: helpers.ensureTaskEntry };

    const pWithKey = Object.assign({}, provider);
    if (deps && typeof deps.apiKeyOf === "function") {
      const k = deps.apiKeyOf(provider);
      if (k) pWithKey.apiKey = k;
    }

    await core.ensureValidAccessToken(pWithKey, { forceRefresh: false });
    const toolsByName = await core.listAllTools(pWithKey, rpcAbort);

    const rawImages = Array.isArray(spec && spec.images) ? spec.images.filter(Boolean) : [];
    const preferList = rawImages.length
      ? ["image_to_image", "img2img", ...imageSubmitTools]
      : imageSubmitTools;
    const chosenTool = pickTool(toolsByName, preferList);
    if (!chosenTool) {
      throw new Error(`${label} 当前 MCP 连接未开放图像生成工具（tools: ${Array.from(toolsByName.keys()).join(", ") || "空"}）`);
    }

    const uploadedImages = [];
    for (const src of rawImages) {
      if (!src) continue;
      if (/^https?:\/\//i.test(src)) uploadedImages.push(src);
      else uploadedImages.push(await uploadMediaViaMcp(core, pWithKey, toolsByName, src, helpers, abKey, label));
    }

    const chosenModel = String((spec && spec.model) || "").trim();
    const modelArg = omitAutoModel && /-auto$/i.test(chosenModel) ? undefined : chosenModel || undefined;
    const mapped = mapSizeToAspectAndRes(spec && spec.size);
    const toolSchema = (toolsByName.get(chosenTool) && toolsByName.get(chosenTool).inputSchema) || {};
    const args = mapArgsToSchema(toolSchema, [
      [["prompt", "text", "description"], String((spec && spec.prompt) || "").trim()],
      [["model", "model_id", "modelId"], modelArg],
      [["aspect_ratio", "aspectRatio", "ratio"], mapped.aspect !== "auto" ? mapped.aspect : undefined],
      [["size"], mapped.size || undefined],
      [["resolution", "img_resolution"], mapped.resolution || undefined],
      [["image", "image_url", "init_image"], uploadedImages[0] || undefined],
      [["images", "reference_images", "referenceImages", "image_urls"], uploadedImages.length ? uploadedImages : undefined],
    ]);

    const submitRes = await core.callTool(pWithKey, chosenTool, args, 120000, rpcAbort);
    const immB64 = extractImageBase64Deep(submitRes);
    if (immB64) {
      return { ok: true, base64: immB64, ext: "png" };
    }
    const immUrl = extractImageUrlDeep(submitRes);
    const taskId = extractJsonFieldDeep(
      submitRes,
      ["taskId", "task_id", "generationId", "generation_id", "creation_id", "jobId", "job_id", "id"],
      4,
    );
    if (taskId) {
      core.recordLocalTask(pWithKey, {
        taskId,
        model: chosenModel,
        tool: chosenTool,
        endpoint: resolveEndpoint(pWithKey),
        promptHead: String((spec && spec.prompt) || "").slice(0, 120),
        status: extractTaskStatusNorm(submitRes) || "SUBMITTED",
      });
    }
    if (immUrl) {
      const got = await helpers.fetchBuffer(immUrl, abKey);
      if (taskId) core.recordLocalTask(pWithKey, { taskId, status: "SUCCEEDED", model: chosenModel });
      return { ok: true, base64: got.buf.toString("base64"), ext: got.ext || "png", imageUrl: immUrl, taskId };
    }
    if (!taskId) {
      throw new Error(`${label} 图像任务未返回 taskId 且无图片 URL`);
    }

    const queryToolName = pickTool(toolsByName, queryTools);
    if (!queryToolName) {
      throw helpers.tagTaskId(new Error(`${label} 当前 MCP 连接未开放任务查询工具`), taskId);
    }
    const qSchema = (toolsByName.get(queryToolName) && toolsByName.get(queryToolName).inputSchema) || {};
    const qArgs = mapArgsToSchema(qSchema, [
      [["taskId", "task_id", "generationId", "generation_id", "creation_id", "jobId", "job_id", "id"], taskId],
    ]);
    const pollIntervalMs = Math.max(100, Number(pWithKey.imagePollIntervalMs || pWithKey.videoPollIntervalMs) || 3000);
    while (true) {
      helpers.checkAborted(abKey);
      await helpers.sleepAbortable(pollIntervalMs, abKey);
      let qRes = null;
      for (let netFails = 1; ; netFails++) {
        try {
          qRes = await core.callTool(pWithKey, queryToolName, qArgs, 60000, rpcAbort);
          break;
        } catch (e) {
          if (!helpers.isTransientNetError(e) || netFails >= 10) throw helpers.tagTaskId(e, taskId);
          await helpers.sleepAbortable(Math.min(30000, 3000 * netFails), abKey);
        }
      }
      const b64 = extractImageBase64Deep(qRes);
      if (b64) {
        core.recordLocalTask(pWithKey, { taskId, status: "SUCCEEDED", model: chosenModel });
        return { ok: true, base64: b64, ext: "png", taskId };
      }
      const st = extractTaskStatusNorm(qRes);
      const imgUrl = extractImageUrlDeep(qRes);
      if (isTerminalFailure(st)) {
        const msg = extractJsonFieldDeep(qRes, ["errorMessage", "errMsg", "failReason", "message", "error"], 4);
        core.recordLocalTask(pWithKey, { taskId, status: st });
        throw helpers.tagTaskId(new Error(`${label} 图像生成失败（${st}）：${msg || "上游未返回原因"}`), taskId);
      }
      if (isTerminalSuccess(st) || imgUrl) {
        if (!imgUrl) {
          throw helpers.tagTaskId(new Error(`${label} 图像任务已完成但未返回图片 URL`), taskId);
        }
        const got = await helpers.fetchBuffer(imgUrl, abKey);
        core.recordLocalTask(pWithKey, { taskId, status: "SUCCEEDED", model: chosenModel });
        return { ok: true, base64: got.buf.toString("base64"), ext: got.ext || "png", imageUrl: imgUrl, taskId };
      }
    }
  }

  function buildImagePreview(spec) {
    const provider = (spec && spec.provider) || {};
    const mapped = mapSizeToAspectAndRes(spec && spec.size);
    return {
      ok: true,
      request: {
        method: previewMethod || "POST (MCP Streamable HTTP · 图像)",
        url: resolveEndpoint(provider),
        pollTemplate: `MCP tools/call: ${queryTools[0] || "task_status"}({ task_id })`,
        headers: {
          Authorization: authHeaderHint || (authMode === "token" ? "Token <Vidu Token>" : "Bearer <OAuth / API Key>"),
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        multipart: null,
        body: {
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            name: imageSubmitTools[0] || "generate_image",
            arguments: {
              model: String((spec && spec.model) || ""),
              prompt: String((spec && spec.prompt) || ""),
              aspect_ratio: mapped.aspect,
              size: mapped.size || undefined,
            },
          },
        },
      },
    };
  }

  return {
    providerType,
    core,
    getStatus,
    login,
    cancelLogin: core.cancelLogin,
    logout: core.logout,
    validateSession,
    listModels,
    listTasks,
    callVideo,
    callImage,
    buildPreview,
    buildImagePreview,
  };
}

/* ═══════════════════ 即梦 AI（火山方舟 / 远程 MCP / 本机 CLI） ═══════════════════ */

function resolveJimengArkBase(provider) {
  const u = normUrl(provider && provider.baseUrl);
  return u || JIMENG_DEFAULT_BASE_URL;
}

function findDreaminaCliBinary(provider, managedDataDir) {
  const custom = String((provider && provider.baseUrl) || "").trim();
  if (custom && !/^https?:\/\//i.test(custom) && fs.existsSync(custom)) return custom;
  const exts = process.platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""];
  const names = ["dreamina-canvas", "dreamina"];
  const dirs = [];
  const managedDir = resolveManagedCliDir(managedDataDir);
  if (managedDir) dirs.push(managedDir);
  if (process.env.LOCALAPPDATA) {
    dirs.push(
      path.join(process.env.LOCALAPPDATA, "dreamina-canvas"),
      path.join(process.env.LOCALAPPDATA, "Programs", "dreamina-canvas"),
    );
  }
  if (process.env.PATH) dirs.push(...process.env.PATH.split(path.delimiter));
  const home = process.env.USERPROFILE || process.env.HOME || "";
  if (home) {
    dirs.push(
      path.join(home, ".local", "bin"),
      path.join(home, "bin"),
      path.join(home, ".dreamina_cli"),
      path.join(home, ".dreamina-canvas"),
    );
  }
  for (const d of dirs) {
    if (!d) continue;
    for (const n of names) {
      for (const ext of exts) {
        const cand = path.join(d, n + ext);
        try {
          if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand;
        } catch {}
      }
    }
  }
  return "";
}

function isDreaminaCanvasCli(bin) {
  return /dreamina-canvas/i.test(path.basename(String(bin || "")));
}

function parseDreaminaJson(stdout) {
  const txt = String(stdout || "").trim();
  if (!txt) return null;
  try {
    return JSON.parse(txt);
  } catch {}
  const lines = txt.split(/\r?\n/).reverse();
  for (const line of lines) {
    const t = line.trim();
    if (!t || (t[0] !== "{" && t[0] !== "[")) continue;
    try {
      return JSON.parse(t);
    } catch {}
  }
  return null;
}

function extractDreaminaCanvasModels(raw, kind) {
  const parsed = typeof raw === "string" ? parseDreaminaJson(raw) : raw;
  const arr = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed && parsed.models)
      ? parsed.models
      : Array.isArray(parsed && parsed.items)
        ? parsed.items
        : Array.isArray(parsed && parsed.list)
          ? parsed.list
          : Array.isArray(parsed && parsed.data)
            ? parsed.data
            : parsed && parsed.data && typeof parsed.data === "object"
              ? Array.isArray(parsed.data.models)
                ? parsed.data.models
                : Array.isArray(parsed.data.items)
                  ? parsed.data.items
                  : Array.isArray(parsed.data.list)
                    ? parsed.data.list
                    : []
              : [];
  const out = [];
  const seen = new Set();
  for (const item of arr) {
    if (item && typeof item === "object" && item.available === false) continue;
    const id = String(
      typeof item === "string"
        ? item
        : (item &&
            (item.model ||
              item.model_id ||
              item.modelId ||
              item.id ||
              item.key ||
              item.code ||
              item.slug ||
              item.value)) ||
            "",
    ).trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const name = String(
      (typeof item === "object" &&
        item &&
        (item.name || item.display_name || item.displayName || item.label || item.title)) ||
        id,
    ).trim();
    const entry = { id, name: name || id, kind };
    if (kind === "image") entry.image = true;
    else entry.video = true;
    out.push(entry);
  }
  return out;
}

function runShortCli(bin, args, opts) {
  const o = opts || {};
  const hasStdin = o.stdin !== undefined && o.stdin !== null;
  const cliLabel = o.cliLabel || "dreamina CLI";
  return new Promise((resolve, reject) => {
    const useShell = process.platform === "win32" && /\.(cmd|bat)$/i.test(bin);
    const child = spawn(bin, args, {
      shell: useShell,
      windowsHide: true,
      stdio: [hasStdin ? "pipe" : "ignore", "pipe", "pipe"],
      env: Object.assign({}, process.env, o.env || {}),
    });
    if (hasStdin && child.stdin) {
      child.stdin.on("error", () => {});
      try {
        child.stdin.write(String(o.stdin));
        child.stdin.end();
      } catch {}
    }
    const outChunks = [];
    const errChunks = [];
    let done = false;
    const finish = (fn, val) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      if (taskEnt) taskEnt.controllers.delete(ac);
      fn(val);
    };
    const ac = new AbortController();
    const abKey = String(o.abKey || "");
    const taskEnt =
      abKey && typeof o.ensureTaskEntry === "function" ? o.ensureTaskEntry(abKey) : null;
    if (taskEnt) taskEnt.controllers.add(ac);
    ac.signal.addEventListener(
      "abort",
      () => {
        try {
          child.kill();
        } catch {}
        finish(reject, ac.signal.reason || new Error("CLI 任务已中止"));
      },
      { once: true },
    );
    const timeoutMs = Number(o.timeoutMs) > 0 ? Number(o.timeoutMs) : 120000;
    const subCmd = Array.isArray(args) && args.length ? " · " + args.slice(0, 2).join(" ") : "";
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {}
      finish(reject, new Error(`${cliLabel} 执行超时（${Math.round(timeoutMs / 1000)}s${subCmd}）`));
    }, timeoutMs);

    child.stdout.on("data", (c) => {
      outChunks.push(c);
      if (typeof o.onStdout === "function") o.onStdout(c.toString("utf8"));
    });
    child.stderr.on("data", (c) => errChunks.push(c));
    child.on("error", (err) => finish(reject, err));
    child.on("close", (code) => {
      const stdout = Buffer.concat(outChunks).toString("utf8");
      const stderr = Buffer.concat(errChunks).toString("utf8");
      finish(resolve, { code: code == null ? -1 : code, stdout, stderr });
    });
  });
}

function buildJimengAdapter(opts) {
  const { dataDir, openExternal, onWarn, cloudCliHub } = opts;
  const taskStore = createTaskHistoryStore({
    dataDir,
    tasksFileName: "jimeng-tasks.json",
  });
  const remoteMcp = buildGenericMcpVideoAdapter({
    label: "即梦 AI（远程 MCP）",
    providerType: "video_jimeng_mcp",
    authMode: "oauth21_or_bearer",
    authFileName: "jimeng-mcp-auth.json",
    keyFileName: "jimeng-mcp-auth.key",
    tasksFileName: "jimeng-mcp-tasks.json",
    defaultScopes: [],
    channels: [{ id: "remote_mcp", name: "远程 MCP URL", host: "custom", baseUrl: "" }],
    defaultBaseUrl: "",
    fallbackModels: JIMENG_ARK_FALLBACK_MODELS,
    submitTools: ["generate_video", "text_to_video", "image_to_video", "video_gen", "jimeng_video"],
    queryTools: ["query_task", "task_status", "get_task", "query_tasks"],
    accountTool: ["user_info", "account_info", "user_credit", "get_credits", "get_balance", "whoami"],
    modelListTool: "list_models",
    creditUnit: "积分",
    dataDir,
    openExternal,
    onWarn,
  });

  const pendingCliLogins = new Map();
  const cliStatusCache = new Map();
  const modelsCache = new Map();
  const arkModelsCache = new Map();
  const projectCache = new Map();
  const CLI_STATUS_TTL_MS = 30 * 1000;
  const CLI_MODELS_TTL_MS = 120 * 1000;
  const ARK_MODELS_TTL_MS = 120 * 1000;
  const JIMENG_CLI_STATUS_CACHE_FILE = "jimeng-cli-status.json";

  async function runDreaminaCliWithRetry(bin, args, opts) {
    try {
      return await runShortCli(bin, args, opts);
    } catch (e) {
      const msg = String((e && e.message) || e);
      if (/执行超时/.test(msg)) {
        return await runShortCli(bin, args, opts);
      }
      throw e;
    }
  }

  async function fetchDreaminaCanvasModels(bin, cacheKey, forceRefresh) {
    const cached = modelsCache.get(cacheKey);
    if (cached && !forceRefresh && Date.now() - cached.fetchedAt < CLI_MODELS_TTL_MS) {
      return { models: cached.models.slice(), meta: cached.meta.slice() };
    }
    const baseArgs = (tp) => {
      const a = ["model", "ls", "--type", tp];
      if (forceRefresh) a.push("--refresh");
      a.push("--format", "json");
      return a;
    };
    const [vidRes, imgRes] = await Promise.allSettled([
      runShortCli(bin, baseArgs("video"), { timeoutMs: 45000, cliLabel: "dreamina-canvas CLI" }),
      runShortCli(bin, baseArgs("image"), { timeoutMs: 45000, cliLabel: "dreamina-canvas CLI" }),
    ]);
    let vidMeta =
      vidRes.status === "fulfilled" && vidRes.value && vidRes.value.code === 0
        ? extractDreaminaCanvasModels(vidRes.value.stdout, "video")
        : [];
    let imgMeta =
      imgRes.status === "fulfilled" && imgRes.value && imgRes.value.code === 0
        ? extractDreaminaCanvasModels(imgRes.value.stdout, "image")
        : [];
    if (!vidMeta.length) {
      vidMeta = JIMENG_CLI_FALLBACK_MODELS.filter((m) => m.kind === "video").map((m) => Object.assign({}, m));
    }
    if (!imgMeta.length) {
      imgMeta = JIMENG_CLI_FALLBACK_MODELS.filter((m) => m.kind === "image").map((m) => Object.assign({}, m));
    }
    const meta = [];
    const seen = new Set();
    for (const m of vidMeta.concat(imgMeta)) {
      if (!m || !m.id || seen.has(m.id)) continue;
      seen.add(m.id);
      meta.push(m);
    }
    const models = meta.map((m) => m.id);
    modelsCache.set(cacheKey, { models, meta, fetchedAt: Date.now() });
    return { models, meta };
  }

  async function ensureDreaminaCanvasProject(bin, cacheKey, abKey, ensureTaskEntry) {
    if (projectCache.has(cacheKey)) return projectCache.get(cacheKey);
    const ls = await runShortCli(bin, ["canvas", "ls", "--format", "json"], {
      abKey,
      ensureTaskEntry,
      timeoutMs: 30000,
      cliLabel: "dreamina-canvas CLI",
    });
    if (ls.code === 0) {
      const pj = parseDreaminaJson(ls.stdout);
      const arr = Array.isArray(pj)
        ? pj
        : Array.isArray(pj && pj.projects)
          ? pj.projects
          : Array.isArray(pj && pj.items)
            ? pj.items
            : Array.isArray(pj && pj.data)
              ? pj.data
              : Array.isArray(pj && pj.data && pj.data.items)
                ? pj.data.items
                : Array.isArray(pj && pj.data && pj.data.projects)
                  ? pj.data.projects
                  : [];
      const found = arr.find((x) => x && String(x.title || x.name || "").trim() === "MTNode") || arr[0];
      const pid = found && String(found.projectId || found.project_id || found.id || "").trim();
      if (pid) {
        projectCache.set(cacheKey, pid);
        return pid;
      }
    }
    const cr = await runShortCli(bin, ["canvas", "create", "MTNode", "--use", "--format", "json"], {
      abKey,
      ensureTaskEntry,
      timeoutMs: 30000,
      cliLabel: "dreamina-canvas CLI",
    });
    if (cr.code !== 0) {
      throw new Error("创建即梦画布项目失败：" + String(cr.stderr || cr.stdout || `exit ${cr.code}`).slice(0, 300));
    }
    const cPj = parseDreaminaJson(cr.stdout);
    const pid = String(extractJsonFieldDeep(cPj, ["projectId", "project_id", "id"], 4) || "").trim();
    if (!pid) {
      throw new Error("创建即梦画布项目后未返回 projectId：" + String(cr.stdout || "").slice(0, 200));
    }
    projectCache.set(cacheKey, pid);
    return pid;
  }

  async function uploadDreaminaCanvasResource(bin, projectId, mediaSrc, abKey, ensureTaskEntry) {
    const raw = String(mediaSrc || "").trim();
    if (!raw) throw new Error("素材路径为空");
    const isUrl = /^https?:\/\//i.test(raw);
    const args = isUrl
      ? ["resource", "upload", "--project-id", projectId, "--source-url", raw, "--format", "json"]
      : ["resource", "upload", "--project-id", projectId, "--file", path.resolve(raw), "--format", "json"];
    const r = await runShortCli(bin, args, {
      abKey,
      ensureTaskEntry,
      timeoutMs: 120000,
      cliLabel: "dreamina-canvas CLI",
    });
    if (r.code !== 0) {
      throw new Error("即梦 CLI 上传素材失败：" + String(r.stderr || r.stdout || `exit ${r.code}`).slice(0, 300));
    }
    const pj = parseDreaminaJson(r.stdout);
    const rid = String(extractJsonFieldDeep(pj, ["resourceId", "resource_id", "id"], 4) || "").trim();
    if (!rid) {
      throw new Error("即梦 CLI 上传素材未返回 resourceId：" + String(r.stdout || "").slice(0, 200));
    }
    return "res:" + rid;
  }

  async function runDreaminaCanvasNodeWithWait(bin, createArgs, projectId, opts) {
    const o = opts || {};
    const runArgs = createArgs.concat(["--run", "--wait", "--format", "json"]);
    let r = await runShortCli(bin, runArgs, {
      abKey: o.abKey,
      ensureTaskEntry: o.ensureTaskEntry,
      timeoutMs: 600000,
      cliLabel: "dreamina-canvas CLI",
    });
    let pj = parseDreaminaJson(r.stdout);
    if (r.code === 10) {
      const est = Number(
        extractJsonFieldDeep(pj || {}, ["estimatedCredits", "estimated_credits", "requiredCredits", "credits", "quote"], 4),
      );
      const ceiling = Number.isFinite(est) && est > 0 ? Math.ceil(est * 1.2) : 10000;
      r = await runShortCli(bin, runArgs.concat(["--credit-ceiling", String(ceiling)]), {
        abKey: o.abKey,
        ensureTaskEntry: o.ensureTaskEntry,
        timeoutMs: 600000,
        cliLabel: "dreamina-canvas CLI",
      });
      pj = parseDreaminaJson(r.stdout);
    }
    if (r.code !== 0 && r.code !== 20) {
      throw new Error("dreamina-canvas CLI 执行失败：" + String(r.stderr || r.stdout || `exit ${r.code}`).slice(0, 300));
    }
    let submitId = String(extractJsonFieldDeep(pj, ["submitId", "submit_id", "operationRef", "operation_ref", "taskId", "task_id"], 4) || "").trim();
    let nodeId = String(extractJsonFieldDeep(pj, ["nodeId", "node_id"], 4) || "").trim();
    let resourceId = String(extractJsonFieldDeep(pj, ["resourceId", "resource_id", "outputResourceId", "output_resource_id"], 5) || "").trim();
    let mediaUrl = o.mediaKind === "image" ? (pj && extractImageUrlDeep(pj)) || "" : (pj && extractVideoUrlDeep(pj)) || "";

    if ((r.code === 20 || (!resourceId && !mediaUrl)) && submitId) {
      const wr = await runShortCli(
        bin,
        ["operation", "wait", submitId, "--project-id", projectId, "--format", "json"],
        {
          abKey: o.abKey,
          ensureTaskEntry: o.ensureTaskEntry,
          timeoutMs: 600000,
          cliLabel: "dreamina-canvas CLI",
        },
      );
      if (wr.code !== 0) {
        throw new Error("dreamina-canvas 等待任务完成失败：" + String(wr.stderr || wr.stdout || `exit ${wr.code}`).slice(0, 300));
      }
      const wpj = parseDreaminaJson(wr.stdout);
      if (!nodeId) nodeId = String(extractJsonFieldDeep(wpj, ["nodeId", "node_id"], 4) || "").trim();
      if (!resourceId) resourceId = String(extractJsonFieldDeep(wpj, ["resourceId", "resource_id", "outputResourceId", "output_resource_id"], 5) || "").trim();
      if (!mediaUrl) mediaUrl = o.mediaKind === "image" ? (wpj && extractImageUrlDeep(wpj)) || "" : (wpj && extractVideoUrlDeep(wpj)) || "";
    }

    if (!resourceId && !mediaUrl && nodeId) {
      const sr = await runShortCli(
        bin,
        ["node", "show", "--node-id", nodeId, "--project-id", projectId, "--format", "json"],
        {
          abKey: o.abKey,
          ensureTaskEntry: o.ensureTaskEntry,
          timeoutMs: 30000,
          cliLabel: "dreamina-canvas CLI",
        },
      );
      if (sr.code === 0) {
        const spj = parseDreaminaJson(sr.stdout);
        resourceId = String(extractJsonFieldDeep(spj, ["resourceId", "resource_id", "outputResourceId", "output_resource_id"], 6) || "").trim();
        mediaUrl = o.mediaKind === "image" ? (spj && extractImageUrlDeep(spj)) || "" : (spj && extractVideoUrlDeep(spj)) || "";
      }
    }
    return { submitId, nodeId, resourceId, mediaUrl, raw: String(r.stdout || "").trim() };
  }

  function channelOf(provider) {
    const ch = String((provider && provider.videoChannel) || "").trim().toLowerCase();
    if (ch === "ark_cli" || ch === "remote_mcp" || ch === "cli" || ch === "ark") return ch;
    return JIMENG_DEFAULT_CHANNEL;
  }

  function bucketKey(provider) {
    const pid = String((provider && (provider.id || provider.providerId)) || "default");
    return pid + "::" + channelOf(provider);
  }

  async function arkFetchJson(url, reqOpts, abKey, ensureTaskEntry, timeoutMs = 60000) {
    const ac = new AbortController();
    const taskEnt = abKey && typeof ensureTaskEntry === "function" ? ensureTaskEntry(abKey) : null;
    if (taskEnt) taskEnt.controllers.add(ac);
    const t = setTimeout(() => ac.abort(new Error("火山方舟请求超时")), timeoutMs);
    try {
      const res = await fetch(url, Object.assign({}, reqOpts || {}, { signal: ac.signal }));
      const text = await res.text();
      let j = null;
      try {
        j = text ? JSON.parse(text) : null;
      } catch {}
      return { status: res.status, text, j };
    } finally {
      clearTimeout(t);
      if (taskEnt) taskEnt.controllers.delete(ac);
    }
  }

  async function getStatus(provider) {
    const ch = channelOf(provider);
    if (ch === "ark_cli" && cloudCliHub && cloudCliHub.ark) return await cloudCliHub.ark.getStatus(provider, "video");
    if (ch === "remote_mcp") return await remoteMcp.getStatus(provider);
    if (ch === "ark") {
      const key = String((provider && provider.apiKey) || "").trim();
      const base = resolveJimengArkBase(provider);
      if (!key) {
        return {
          ok: true,
          authMode: "bearer",
          loggedIn: false,
          channel: "ark",
          endpoint: base,
          models: JIMENG_ARK_FALLBACK_MODELS.map((m) => m.id),
          meta: JIMENG_ARK_FALLBACK_MODELS.slice(),
          modelsFromFallback: true,
        };
      }
      const cacheKey = bucketKey(provider);
      const forceRefresh = !!(provider && provider.refresh);
      const cached = arkModelsCache.get(cacheKey);
      if (cached && !forceRefresh && Date.now() - cached.fetchedAt < ARK_MODELS_TTL_MS) {
        return {
          ok: true,
          authMode: "bearer",
          loggedIn: true,
          channel: "ark",
          endpoint: cached.endpoint || base,
          models: cached.models.slice(),
          meta: cached.meta.slice(),
          modelsFromFallback: !!cached.modelsFromFallback,
        };
      }
      try {
        const res = await listModels(provider, key);
        if (res && res.ok === false) {
          return {
            ok: true,
            authMode: "bearer",
            loggedIn: false,
            channel: "ark",
            endpoint: base,
            error: res.error || "API Key 验证失败",
            models: JIMENG_ARK_FALLBACK_MODELS.map((m) => m.id),
            meta: JIMENG_ARK_FALLBACK_MODELS.slice(),
            modelsFromFallback: true,
          };
        }
        return {
          ok: true,
          authMode: "bearer",
          loggedIn: true,
          channel: "ark",
          endpoint: (res && res.endpoint) || base,
          models: res && Array.isArray(res.models) ? res.models : JIMENG_ARK_FALLBACK_MODELS.map((m) => m.id),
          meta: res && Array.isArray(res.meta) ? res.meta : JIMENG_ARK_FALLBACK_MODELS.slice(),
          modelsFromFallback: !!(res && res.modelsFromFallback),
        };
      } catch {
        return {
          ok: true,
          authMode: "bearer",
          loggedIn: true,
          channel: "ark",
          endpoint: base,
          models: JIMENG_ARK_FALLBACK_MODELS.map((m) => m.id),
          meta: JIMENG_ARK_FALLBACK_MODELS.slice(),
          modelsFromFallback: true,
        };
      }
    }
    // cli
    const bin = findDreaminaCliBinary(provider, dataDir);
    if (!bin) {
      return {
        ok: true,
        authMode: "cli",
        loggedIn: false,
        cliInstalled: false,
        canAutoInstall: true,
        channel: "cli",
        endpoint: "dreamina (待自动安装)",
        error: "",
        hint: "点击「自动安装并登录」将自动安装官方即梦 CLI 并打开浏览器授权，无需手动操作",
        models: JIMENG_CLI_FALLBACK_MODELS.map((m) => m.id),
        meta: JIMENG_CLI_FALLBACK_MODELS.slice(),
        modelsFromFallback: true,
      };
    }
    const cliKey = String((provider && (provider.id || provider.providerId)) || "default") + "::cli";
    const forceRefresh = !!(provider && provider.refresh);
    if (!forceRefresh) {
      const mem = cliStatusCache.get(cliKey);
      if (mem && Date.now() - mem.fetchedAt < CLI_STATUS_TTL_MS) return mem.st;
      const disk = await readCliStatusDiskCache(dataDir, JIMENG_CLI_STATUS_CACHE_FILE, cliKey);
      if (disk && disk.loggedIn) {
        const stCached = {
          ok: true,
          fromDiskCache: true,
          authMode: "cli",
          cliInstalled: true,
          loggedIn: true,
          channel: "cli",
          endpoint: bin,
          account: disk.account || null,
          credits: disk.credits || null,
          error: "",
          models:
            Array.isArray(disk.models) && disk.models.length
              ? disk.models.slice()
              : JIMENG_CLI_FALLBACK_MODELS.map((m2) => m2.id),
          meta:
            Array.isArray(disk.meta) && disk.meta.length
              ? disk.meta.slice()
              : JIMENG_CLI_FALLBACK_MODELS.slice(),
        };
        cliStatusCache.set(cliKey, { st: stCached, fetchedAt: Date.now() });
        return stCached;
      }
    }
    const isCanvasCli = isDreaminaCanvasCli(bin);
    try {
      const r = isCanvasCli
        ? await runDreaminaCliWithRetry(bin, ["auth", "account", "--format", "json"], {
            timeoutMs: 30000,
            cliLabel: "dreamina-canvas CLI",
          })
        : await runShortCli(bin, ["user_credit"], { timeoutMs: 15000 });
      const txt = (r.stdout + "\n" + r.stderr).trim();
      const loggedIn =
        r.code === 0 &&
        r.code !== 11 &&
        !/not logged in|please login|unauthorized|未登录|请先登录/i.test(txt);
      let account = null;
      let credits = null;
      let models = JIMENG_CLI_FALLBACK_MODELS.map((m2) => m2.id);
      let meta = JIMENG_CLI_FALLBACK_MODELS.slice();
      if (loggedIn) {
        const parsedCredit = parseDreaminaJson(r.stdout || txt);
        if (parsedCredit && typeof parsedCredit === "object") {
          const acctSrc =
            (parsedCredit.data && typeof parsedCredit.data === "object" && parsedCredit.data) ||
            parsedCredit;
          const uid = extractJsonFieldDeep(acctSrc, ["user_id", "userId"], 4);
          const rawName = extractJsonFieldDeep(acctSrc, ["nickname", "username", "userName", "name"], 4);
          const tier = extractJsonFieldDeep(
            acctSrc,
            ["subscription_tier", "tier", "membershipTypeDescription", "membership_level", "memberLevel", "plan", "planName"],
            4,
          );
          if (rawName || tier || uid) {
            account = { name: rawName || (uid ? "ID " + uid : ""), tier: tier || "" };
            if (uid) account.userId = uid;
          }
          credits = extractStructuredCredits(parsedCredit, "积分");
        }
        if (!credits) {
          const availMatch = txt.match(/(?:可用积分|剩余积分|credits?|balance)[^\d\n]{0,12}(\d+(?:\.\d+)?)/i);
          const dailyMatch = txt.match(/(?:每日|今日|daily)[^\d\n]{0,12}(\d+(?:\.\d+)?)/i);
          const m = availMatch || txt.match(/(\d+(?:\.\d+)?)/);
          if (m || dailyMatch) {
            credits = { unit: "积分" };
            if (m) credits.balance = m[1];
            if (dailyMatch) credits.daily = dailyMatch[1];
          }
        }
        if (!account && isCanvasCli) {
          const tierM = txt.match(/(?:会员等级|会员)[：:\s]+([^\r\n]+)/);
          if (tierM) account = { name: "即梦账号", tier: tierM[1].trim() };
        }
        let hasLiveModels = false;
        if (isCanvasCli) {
          try {
            const ml = await fetchDreaminaCanvasModels(bin, cliKey, forceRefresh);
            if (ml.models.length) {
              models = ml.models;
              meta = ml.meta;
              hasLiveModels = true;
            }
          } catch {}
        }
        const stOut = {
          ok: true,
          authMode: "cli",
          cliInstalled: true,
          loggedIn,
          channel: "cli",
          endpoint: bin,
          account,
          credits,
          error: loggedIn ? "" : txt.slice(0, 200),
          models,
          meta,
          modelsFromFallback: !hasLiveModels,
        };
        cliStatusCache.set(cliKey, { st: stOut, fetchedAt: Date.now() });
        await writeCliStatusDiskCache(dataDir, JIMENG_CLI_STATUS_CACHE_FILE, cliKey, stOut);
        return stOut;
      }
      const stOut = {
        ok: true,
        authMode: "cli",
        cliInstalled: true,
        loggedIn,
        channel: "cli",
        endpoint: bin,
        account,
        credits,
        error: loggedIn ? "" : txt.slice(0, 200),
        models,
        meta,
        modelsFromFallback: true,
      };
      cliStatusCache.delete(cliKey);
      await deleteCliStatusDiskCache(dataDir, JIMENG_CLI_STATUS_CACHE_FILE, cliKey);
      return stOut;
    } catch (err) {
      return {
        ok: false,
        authMode: "cli",
        cliInstalled: true,
        loggedIn: false,
        channel: "cli",
        endpoint: bin,
        error: String((err && err.message) || err),
      };
    }
  }

  async function installCli(params) {
    if (channelOf(params) === "ark_cli" && cloudCliHub && cloudCliHub.ark) {
      return await cloudCliHub.ark.installCli(params);
    }
    const existing = !(params && params.force) ? findDreaminaCliBinary(params, dataDir) : "";
    if (existing) {
      return { ok: true, installed: true, alreadyInstalled: true, bin: existing };
    }
    const baseDataDir = typeof dataDir === "function" ? dataDir() : String(dataDir || "");
    if (!baseDataDir) throw new Error("缺少应用数据目录，无法自动安装即梦 CLI");
    const cliDir = path.join(baseDataDir, "cli-bin");
    const skillDir = path.join(baseDataDir, "cli-skills");
    fs.mkdirSync(cliDir, { recursive: true });
    fs.mkdirSync(skillDir, { recursive: true });

    const isWin = process.platform === "win32";
    const installerUrl = String(
      (params && params.installerUrl) || (isWin ? DREAMINA_CLI_PS1_URL : DREAMINA_CLI_SH_URL),
    );
    const fetched = await fetchTextWithRedirect(installerUrl, 30000);
    if (fetched.status < 200 || fetched.status >= 300 || !fetched.text) {
      throw new Error(`下载即梦官方安装脚本失败 HTTP ${fetched.status}`);
    }
    const tmpScript = path.join(cliDir, isWin ? "install-dreamina.ps1" : "install-dreamina.sh");
    fs.writeFileSync(tmpScript, fetched.text, "utf8");
    try {
      const env = {
        DREAMINA_CANVAS_INSTALL_DIR: cliDir,
        DREAMINA_CANVAS_SKILL_DIR: skillDir,
      };
      const r = isWin
        ? await runShortCli(
            "powershell.exe",
            ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", tmpScript],
            { env, timeoutMs: 240000, cliLabel: "即梦 CLI 安装器" },
          )
        : await runShortCli("sh", [tmpScript], {
            env,
            timeoutMs: 240000,
            cliLabel: "即梦 CLI 安装器",
          });
      if (r.code !== 0) {
        throw new Error("自动安装即梦 CLI 失败：" + String(r.stderr || r.stdout || `exit ${r.code}`).slice(0, 300));
      }
    } finally {
      try {
        if (fs.existsSync(tmpScript)) fs.unlinkSync(tmpScript);
      } catch {}
    }
    const installed = findDreaminaCliBinary(params, dataDir);
    if (!installed) {
      throw new Error("即梦 CLI 安装脚本已执行，但未在应用数据目录检测到可执行文件");
    }
    return { ok: true, installed: true, bin: installed };
  }

  async function login(params) {
    const ch = channelOf(params);
    if (ch === "ark_cli" && cloudCliHub && cloudCliHub.ark) {
      return await cloudCliHub.ark.login(Object.assign({}, params, { kindHint: "video" }));
    }
    if (ch === "remote_mcp") return await remoteMcp.login(params);
    if (ch === "ark") {
      return await getStatus(params);
    }
    // cli: 若未安装则自动安装，再走 OAuth Device Flow
    let bin = findDreaminaCliBinary(params, dataDir);
    if (!bin && !(params && params.autoInstall === false)) {
      const inst = await installCli(params);
      bin = inst.bin;
    }
    if (!bin) {
      throw new Error("即梦 CLI 尚未安装，请点击「自动安装并登录」重试");
    }
    const pid = String((params && (params.providerId || params.id)) || "default");
    cancelLogin({ providerId: pid });

    let opened = false;
    let userCode = "";
    const ac = new AbortController();
    pendingCliLogins.set(pid, { cancel: () => ac.abort(new Error("已取消即梦 CLI 登录")) });
    try {
      const isCanvasCli = isDreaminaCanvasCli(bin);
      const loginArgs = isCanvasCli ? ["auth", "login", "--format", "json"] : ["login"];
      const onChunk = (chunk) => {
        if (!opened) {
          const urlMatch = String(chunk || "").match(/https?:\/\/[^\s"'<>]+/i);
          if (urlMatch) {
            opened = true;
            try {
              Promise.resolve(openExternal(urlMatch[0])).catch(() => {});
            } catch {}
          }
        }
        const codeMatch = String(chunk || "").match(/(?:user_code|device_code|deviceCode)["':=\s]+([A-Za-z0-9-]+)/i);
        if (codeMatch) userCode = codeMatch[1];
      };
      const r = await runShortCli(bin, loginArgs, {
        timeoutMs: 300000,
        onStdout: onChunk,
      });
      if (isCanvasCli) {
        const lpj = parseDreaminaJson(r.stdout);
        const deviceCode = String(extractJsonFieldDeep(lpj, ["deviceCode", "device_code"], 4) || "").trim();
        if (deviceCode) {
          const wRes = await runShortCli(
            bin,
            ["auth", "wait", "--device-code", deviceCode, "--format", "json"],
            { timeoutMs: 300000, cliLabel: "dreamina-canvas CLI" },
          );
          if (wRes.code !== 0) {
            throw new Error("即梦画布 CLI 登录授权超时或失败：" + String(wRes.stderr || wRes.stdout || `exit ${wRes.code}`).slice(0, 300));
          }
        } else if (r.code !== 0) {
          throw new Error("即梦画布 CLI 登录失败：" + String(r.stderr || r.stdout || `exit ${r.code}`).slice(0, 300));
        }
      } else if (r.code !== 0) {
        throw new Error("即梦 CLI 登录失败：" + String(r.stderr || r.stdout || `exit ${r.code}`).slice(0, 300));
      }
      const st = await getStatus(Object.assign({}, params, { refresh: true }));
      if (userCode) st.userCode = userCode;
      return st;
    } finally {
      pendingCliLogins.delete(pid);
    }
  }

  function cancelLogin(p) {
    if (channelOf(p) === "ark_cli" && cloudCliHub && cloudCliHub.ark) {
      return cloudCliHub.ark.cancelLogin(p);
    }
    const pid = String((p && (p.providerId || p.id)) || "").trim();
    const hit = pendingCliLogins.get(pid);
    if (hit) {
      pendingCliLogins.delete(pid);
      try {
        hit.cancel();
      } catch {}
      return { ok: true, cancelled: true };
    }
    return remoteMcp.cancelLogin(p);
  }

  async function logout(params) {
    const ch = channelOf(params);
    if (ch === "ark_cli" && cloudCliHub && cloudCliHub.ark) {
      return await cloudCliHub.ark.logout(Object.assign({}, params, { kindHint: "video" }));
    }
    if (ch === "remote_mcp") return await remoteMcp.logout(params);
    if (ch === "cli") {
      const cliKey = String((params && (params.providerId || params.id)) || "default") + "::cli";
      cliStatusCache.delete(cliKey);
      modelsCache.delete(cliKey);
      projectCache.delete(cliKey);
      await deleteCliStatusDiskCache(dataDir, JIMENG_CLI_STATUS_CACHE_FILE, cliKey);
      const bin = findDreaminaCliBinary(params, dataDir);
      if (bin) {
        try {
          const outArgs = isDreaminaCanvasCli(bin) ? ["auth", "logout"] : ["logout"];
          await runShortCli(bin, outArgs, { timeoutMs: 15000 });
        } catch {}
      }
      return await getStatus(Object.assign({}, params, { refresh: true }));
    }
    return await getStatus(params);
  }

  async function validateSession(provider, apiKey) {
    const ch = channelOf(provider);
    if (ch === "ark_cli" && cloudCliHub && cloudCliHub.ark) {
      const st = await cloudCliHub.ark.getStatus(provider, "video");
      return { ok: !!st.loggedIn, error: st.loggedIn ? "" : (st.message || "未登录"), status: st };
    }
    if (ch === "remote_mcp") {
      const p = Object.assign({}, provider, apiKey ? { apiKey } : {});
      return await remoteMcp.validateSession(p);
    }
    if (ch === "cli") {
      const st = await getStatus(provider);
      return { ok: !!st.loggedIn, error: st.error || "", status: st };
    }
    const key = String(apiKey || (provider && provider.apiKey) || "").trim();
    if (!key) return { ok: false, error: "未配置火山方舟 API Key" };
    const base = resolveJimengArkBase(provider);
    const got = await arkFetchJson(base + "/models", {
      method: "GET",
      headers: { Authorization: "Bearer " + key, Accept: "application/json" },
    });
    if (got.status === 401 || got.status === 403) return { ok: false, error: "API Key 验证失败" };
    if (got.status >= 500) return { ok: false, error: `HTTP ${got.status}` };
    return { ok: true };
  }

  async function listModels(provider, apiKey) {
    const ch = channelOf(provider);
    if (ch === "ark_cli" && cloudCliHub && cloudCliHub.ark) {
      const st = await cloudCliHub.ark.getStatus(provider, "video");
      return { ok: true, models: st.models || [], meta: st.meta || [], endpoint: st.endpoint || "arkcli" };
    }
    if (ch === "remote_mcp") {
      const p = Object.assign({}, provider, apiKey ? { apiKey } : {});
      return await remoteMcp.listModels(p);
    }
    if (ch === "cli") {
      const bin = findDreaminaCliBinary(provider, dataDir);
      if (bin && isDreaminaCanvasCli(bin)) {
        const cliKey = String((provider && (provider.id || provider.providerId)) || "default") + "::cli";
        const ml = await fetchDreaminaCanvasModels(bin, cliKey, true);
        return {
          ok: true,
          models: ml.models,
          meta: ml.meta,
          endpoint: bin,
        };
      }
      return {
        ok: true,
        models: JIMENG_CLI_FALLBACK_MODELS.map((m) => m.id),
        meta: JIMENG_CLI_FALLBACK_MODELS.slice(),
        modelsFromFallback: true,
        endpoint: bin || "dreamina-canvas",
      };
    }
    const key = String(apiKey || (provider && provider.apiKey) || "").trim();
    if (!key) return { ok: false, error: "未配置火山方舟 API Key" };
    const base = resolveJimengArkBase(provider);
    const cacheKey = bucketKey(provider);
    try {
      const got = await arkFetchJson(base + "/models", {
        method: "GET",
        headers: { Authorization: "Bearer " + key, Accept: "application/json" },
      });
      if (got.status === 401 || got.status === 403) return { ok: false, error: "API Key 验证失败" };
      if (got.status < 400 && got.j && Array.isArray(got.j.data)) {
        const meta = [];
        const seen = new Set();
        for (const m of got.j.data) {
          const id = String((m && m.id) || "").trim();
          if (!id || seen.has(id)) continue;
          if (/seedance|video|i2v|t2v/i.test(id)) {
            seen.add(id);
            meta.push({ id, name: id, kind: "video", video: true });
          } else if (/seedream|image|t2i|i2i/i.test(id)) {
            seen.add(id);
            meta.push({ id, name: id, kind: "image", image: true });
          }
        }
        if (meta.length) {
          const models = meta.map((m) => m.id);
          arkModelsCache.set(cacheKey, {
            models,
            meta,
            endpoint: base + "/models",
            modelsFromFallback: false,
            fetchedAt: Date.now(),
          });
          return {
            ok: true,
            models,
            meta,
            modelsFromFallback: false,
            endpoint: base + "/models",
          };
        }
      }
    } catch {}
    const fbModels = JIMENG_ARK_FALLBACK_MODELS.map((m) => m.id);
    const fbMeta = JIMENG_ARK_FALLBACK_MODELS.slice();
    return {
      ok: true,
      models: fbModels,
      meta: fbMeta,
      modelsFromFallback: true,
      endpoint: base + "/contents/generations/tasks",
    };
  }

  async function listTasks(provider, opts) {
    const ch = channelOf(provider);
    if (ch === "remote_mcp") return await remoteMcp.listTasks(provider, opts);
    const rawList = taskStore.list(bucketKey(provider));
    const o = opts || {};
    const pageNo = Math.max(1, Math.round(Number(o.pageNo) || 1));
    const pageSize = Math.min(50, Math.max(1, Math.round(Number(o.pageSize) || 20)));
    const start = (pageNo - 1) * pageSize;
    return {
      ok: true,
      tasks: rawList.slice(start, start + pageSize),
      total: rawList.length,
      pageNo,
      pageSize,
      totalPage: Math.max(1, Math.ceil(rawList.length / pageSize)),
      endpoint: ch === "ark" ? resolveJimengArkBase(provider) : findDreaminaCliBinary(provider, dataDir) || "dreamina",
    };
  }

  async function callArkVideo(spec, deps, helpers) {
    const provider = (spec && spec.provider) || {};
    const vo = (spec && spec.videoOpts) || {};
    const abKey = String((spec && spec.abKey) || "");
    const nodeId = String((spec && spec.nodeId) || "");
    const emitProgress =
      deps && typeof deps.emitProgress === "function"
        ? deps.emitProgress
        : deps && typeof deps.onProgress === "function"
          ? deps.onProgress
          : null;
    const apiKey = String(
      (deps && typeof deps.apiKeyOf === "function" ? deps.apiKeyOf(provider) : provider.apiKey) || "",
    ).trim();
    if (!apiKey) throw new Error("未配置火山方舟 API Key（请在「设置 → 视频模型 → 即梦 AI」填写）");

    const base = resolveJimengArkBase(provider);
    const chosenModel = String((spec && spec.model) || JIMENG_ARK_FALLBACK_MODELS[0].id);
    const headers = {
      Authorization: "Bearer " + apiKey,
      "Content-Type": "application/json",
      Accept: "application/json",
    };

    let taskId = String((spec && spec.resumeTaskId) || "").trim();
    if (taskId) {
      if (emitProgress) {
        emitProgress({ nodeId, stage: "resume", taskId, message: "断点续联 · 接着轮询 " + taskId });
      }
    } else {
      const media = helpers.classifyVideoMedia(spec);
      const toMediaUrl = (src) => {
        if (!src) return "";
        if (/^(https?|data):/i.test(src)) return src;
        const abs = helpers.normalizeMediaSource(src);
        if (!abs || !fs.existsSync(abs)) throw new Error("参考媒体文件不存在：" + abs);
        return helpers.fileToDataUri(abs);
      };

      const content = [];
      let promptText = String((spec && spec.prompt) || "").trim();
      const flags = [];
      if (vo.resolution) flags.push(`--rs ${String(vo.resolution).toLowerCase()}`);
      if (vo.ratio && vo.ratio !== "adaptive") flags.push(`--rt ${String(vo.ratio)}`);
      if (vo.duration != null && Number(vo.duration) > 0) flags.push(`--dur ${Math.round(Number(vo.duration))}`);
      if (vo.seed != null && vo.seed !== "" && Number.isFinite(Number(vo.seed)) && Number(vo.seed) >= 0) {
        flags.push(`--seed ${Math.round(Number(vo.seed))}`);
      }
      if (typeof vo.watermark === "boolean") flags.push(`--wm ${vo.watermark}`);
      if (promptText || flags.length) {
        content.push({ type: "text", text: [promptText, ...flags].filter(Boolean).join(" ") });
      }
      if (media.firstFrame) {
        content.push({ type: "image_url", image_url: { url: toMediaUrl(media.firstFrame) }, role: "first_frame" });
      }
      if (media.lastFrame) {
        content.push({ type: "image_url", image_url: { url: toMediaUrl(media.lastFrame) }, role: "last_frame" });
      }
      for (const img of media.refImages) {
        content.push({ type: "image_url", image_url: { url: toMediaUrl(img) }, role: "reference_image" });
      }

      const body = { model: chosenModel, content };
      if (typeof vo.audio === "boolean") body.generate_audio = vo.audio;
      if (vo.returnLastFrame) body.return_last_frame = true;

      if (emitProgress) {
        emitProgress({ nodeId, stage: "submit", message: `提交火山方舟 ${chosenModel} 任务…` });
      }
      const subRes = await arkFetchJson(
        base + "/contents/generations/tasks",
        { method: "POST", headers, body: JSON.stringify(body) },
        abKey,
        helpers.ensureTaskEntry,
        120000,
      );
      if (subRes.status >= 400) {
        const msg =
          (subRes.j && subRes.j.error && subRes.j.error.message) ||
          (subRes.j && subRes.j.message) ||
          subRes.text;
        throw new Error(`火山方舟提交失败 HTTP ${subRes.status}：${String(msg || "").slice(0, 300)}`);
      }
      taskId = extractJsonFieldDeep(subRes.j || {}, ["id", "task_id", "taskId"], 3);
      if (!taskId) throw new Error("火山方舟未返回任务 id");

      taskStore.record(bucketKey(provider), {
        taskId,
        status: "SUBMITTED",
        model: chosenModel,
        tool: "ark",
        promptHead: promptText.slice(0, 120),
      });
      helpers.recordVideoTask(deps, spec && spec.wfId, {
        phase: "submitted",
        taskId,
        nodeId,
        model: chosenModel,
        providerId: String((spec && spec.providerId) || provider.id || ""),
      });
      if (emitProgress) {
        emitProgress({ nodeId, stage: "submitted", taskId, message: "任务已提交 · " + taskId });
      }
    }

    const pollIntervalMs = Math.max(100, Number(provider.videoPollIntervalMs) || 5000);
    const startedAt = Date.now();
    const pollMaxRetries = 12;
    while (true) {
      helpers.checkAborted(abKey);
      await helpers.sleepAbortable(jitterPollMs(pollIntervalMs), abKey);

      let qRes = null;
      for (let netFails = 1; ; netFails++) {
        try {
          qRes = await arkFetchJson(
            base + "/contents/generations/tasks/" + encodeURIComponent(taskId),
            { method: "GET", headers },
            abKey,
            helpers.ensureTaskEntry,
            60000,
          );
        } catch (e) {
          if (!helpers.isTransientNetError(e) || netFails >= pollMaxRetries) throw helpers.tagTaskId(e, taskId);
          const waitSec = Math.min(30, 3 * netFails);
          if (emitProgress) {
            emitProgress({
              nodeId,
              stage: "poll",
              taskId,
              message: `查询断线，${waitSec}s 后重试（${netFails}/${pollMaxRetries}）· ${taskId}`,
            });
          }
          await helpers.sleepAbortable(jitterPollMs(waitSec * 1000), abKey);
          continue;
        }
        if (isRetryablePollStatus(qRes.status)) {
          if (netFails >= pollMaxRetries) {
            throw helpers.tagTaskId(
              new Error(`火山方舟轮询失败 HTTP ${qRes.status}：${String(qRes.text || "").slice(0, 300)}`),
              taskId,
            );
          }
          const waitSec = Math.min(30, 3 * netFails);
          if (emitProgress) {
            emitProgress({
              nodeId,
              stage: "poll",
              taskId,
              message: `查询遇限流/波动(HTTP ${qRes.status})，${waitSec}s 后重试（${netFails}/${pollMaxRetries}）· ${taskId}`,
            });
          }
          await helpers.sleepAbortable(jitterPollMs(waitSec * 1000), abKey);
          continue;
        }
        break;
      }
      if (qRes.status >= 400) {
        throw helpers.tagTaskId(
          new Error(`火山方舟轮询失败 HTTP ${qRes.status}：${String(qRes.text || "").slice(0, 300)}`),
          taskId,
        );
      }
      const j = qRes.j || {};
      const st = String(j.status || "").toUpperCase();
      const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
      if (emitProgress) {
        emitProgress({
          nodeId,
          stage: "poll",
          status: st || "RUNNING",
          taskId,
          elapsedSec,
          message: `生成中（${st || "RUNNING"} · ${elapsedSec}s）…`,
        });
      }
      if (isTerminalFailure(st)) {
        taskStore.record(bucketKey(provider), { taskId, status: st });
        const errMsg = (j.error && (j.error.message || j.error.code)) || j.message || "上游未返回原因";
        throw helpers.tagTaskId(new Error(`即梦（火山方舟）生成失败（${st}）：${errMsg}`), taskId);
      }
      if (isTerminalSuccess(st)) {
        const videoUrl =
          (j.content && (j.content.video_url || j.content.url)) ||
          extractVideoUrlDeep(j);
        const lastFrameUrl = String((j.content && j.content.last_frame_url) || "");
        if (!videoUrl) {
          throw helpers.tagTaskId(new Error("即梦（火山方舟）任务已完成但缺少 video_url"), taskId);
        }
        return await finalizeVideoDownload(
          spec,
          deps,
          helpers,
          taskId,
          videoUrl,
          { lastFrameUrl, duration: j.duration, usage: j.usage || null },
          emitProgress,
          (entry) => taskStore.record(bucketKey(provider), entry),
        );
      }
    }
  }

  async function callCliVideo(spec, deps, helpers) {
    const provider = (spec && spec.provider) || {};
    const vo = (spec && spec.videoOpts) || {};
    const abKey = String((spec && spec.abKey) || "");
    const nodeId = String((spec && spec.nodeId) || "");
    const emitProgress =
      deps && typeof deps.emitProgress === "function"
        ? deps.emitProgress
        : deps && typeof deps.onProgress === "function"
          ? deps.onProgress
          : null;
    const bin = findDreaminaCliBinary(provider, dataDir);
    if (!bin) {
      throw new Error(
        "未检测到本机 dreamina CLI。请在「设置 → 视频模型 → 即梦 AI」安装官方 CLI，或改用「火山方舟官方 API」通道。",
      );
    }

    const wfId = String((spec && spec.wfId) || "default");
    const dir = deps && typeof deps.assetsDirForWf === "function" ? deps.assetsDirForWf(wfId) : "";
    if (!dir) throw new Error("缺少资产存储目录（assetsDirForWf）");
    fs.mkdirSync(dir, { recursive: true });

    const media = helpers.classifyVideoMedia(spec);
    const prompt = String((spec && spec.prompt) || "").trim();

    if (isDreaminaCanvasCli(bin)) {
      const cliKey = String((provider && (provider.id || provider.providerId)) || "default") + "::cli";
      const projectId = await ensureDreaminaCanvasProject(bin, cliKey, abKey, helpers.ensureTaskEntry);
      const hasMultiOrAv =
        media.mode === "reference" ||
        media.mode === "multi_ref" ||
        media.refVideos.length > 0 ||
        media.refAudios.length > 0 ||
        media.refImages.length > 1;
      let mode = "t2v";
      const rawRefs = [];
      if (hasMultiOrAv) {
        mode = "m2v";
        const imgs = media.firstFrame ? [media.firstFrame, ...(media.lastFrame ? [media.lastFrame] : []), ...media.refImages] : media.refImages;
        for (const x of imgs) rawRefs.push(x);
        for (const x of media.refVideos) rawRefs.push(x);
        for (const x of media.refAudios) rawRefs.push(x);
      } else if (media.firstFrame || media.refImages.length === 1) {
        mode = "first_last_frame";
        rawRefs.push(media.firstFrame || media.refImages[0]);
        if (media.lastFrame) rawRefs.push(media.lastFrame);
      }
      if (emitProgress && rawRefs.length) {
        emitProgress({ nodeId, stage: "upload", message: `上传 ${rawRefs.length} 个素材到即梦画布…` });
      }
      const refArgs = [];
      for (const mr of rawRefs) {
        const resRef = await uploadDreaminaCanvasResource(bin, projectId, helpers.normalizeMediaSource(mr), abKey, helpers.ensureTaskEntry);
        refArgs.push("--ref", resRef);
      }
      const modelId = String((spec && spec.model) || "seedance_2.5").trim();
      const createArgs = ["node", "create", "video", "--project-id", projectId, "--mode", mode, "--model", modelId];
      if (prompt) createArgs.push("--prompt", prompt);
      if (vo.ratio && vo.ratio !== "adaptive") createArgs.push("--ratio", String(vo.ratio));
      if (vo.resolution) createArgs.push("--resolution", String(vo.resolution).toLowerCase());
      if (vo.duration != null && Number(vo.duration) > 0) createArgs.push("--duration", String(Math.round(Number(vo.duration))));
      if (refArgs.length) createArgs.push(...refArgs);
      if (emitProgress) {
        emitProgress({ nodeId, stage: "submit", message: `调用即梦画布 CLI（${mode} · ${modelId}）生成视频…` });
      }
      const res = await runDreaminaCanvasNodeWithWait(bin, createArgs, projectId, {
        abKey,
        ensureTaskEntry: helpers.ensureTaskEntry,
        mediaKind: "video",
      });
      const taskId = res.submitId || res.nodeId || "";
      if (res.resourceId) {
        const baseName = String((spec && spec.outName) || "video_" + Date.now()).replace(/[^\w.-]/g, "_");
        const ext = helpers.inferVideoExt("", vo.outputFormat || "mp4");
        const outPath = path.join(dir, baseName + "." + ext);
        const dl = await runShortCli(
          bin,
          ["resource", "download", res.resourceId, "--project-id", projectId, "--output", outPath],
          { abKey, ensureTaskEntry: helpers.ensureTaskEntry, timeoutMs: 180000, cliLabel: "dreamina-canvas CLI" },
        );
        if (dl.code !== 0 || !fs.existsSync(outPath)) {
          throw new Error("即梦画布 CLI 下载视频失败：" + String(dl.stderr || dl.stdout || `exit ${dl.code}`).slice(0, 300));
        }
        if (taskId) taskStore.record(bucketKey(provider), { taskId, status: "SUCCEEDED", model: modelId });
        return { ok: true, path: outPath, ext, lastFramePath: "", videoUrl: "", lastFrameUrl: "", taskId, usage: null };
      }
      if (res.mediaUrl) {
        return await finalizeVideoDownload(
          spec,
          deps,
          helpers,
          taskId,
          res.mediaUrl,
          {},
          emitProgress,
          (entry) => taskStore.record(bucketKey(provider), entry),
        );
      }
      throw new Error("dreamina-canvas CLI 执行完成，但未解析出视频资源 ID 或 URL：" + res.raw.slice(0, 200));
    }

    const args = [];
    if (media.firstFrame) {
      args.push("image2video", "--image", helpers.normalizeMediaSource(media.firstFrame));
      if (media.lastFrame) args.push("--end_image", helpers.normalizeMediaSource(media.lastFrame));
    } else if (media.refImages.length) {
      args.push("image2video", "--image", helpers.normalizeMediaSource(media.refImages[0]));
    } else {
      args.push("text2video");
    }
    if (prompt) args.push("--prompt", prompt);
    if (vo.ratio && vo.ratio !== "adaptive") args.push("--ratio", String(vo.ratio));
    if (vo.duration != null && Number(vo.duration) > 0) args.push("--duration", String(Math.round(Number(vo.duration))));
    if (spec && spec.model) args.push("--model", String(spec.model));

    if (emitProgress) {
      emitProgress({ nodeId, stage: "submit", message: "调用本机 dreamina CLI 生成视频…" });
    }
    const r = await runShortCli(bin, args, {
      abKey,
      ensureTaskEntry: helpers.ensureTaskEntry,
      timeoutMs: 600000,
    });
    if (r.code !== 0) {
      throw new Error("dreamina CLI 执行失败：" + String(r.stderr || r.stdout || `exit ${r.code}`).slice(0, 300));
    }
    const combined = (r.stdout || "").trim();
    let parsed = null;
    try {
      parsed = JSON.parse(combined);
    } catch {}
    const videoUrl =
      (parsed && extractVideoUrlDeep(parsed)) ||
      (combined.match(/https?:\/\/[^\s"'<>]+\.mp4[^\s"'<>]*/i) || [""])[0];
    const localFile =
      (parsed && extractJsonFieldDeep(parsed, ["output_path", "outputPath", "path", "file"], 3)) || "";
    const taskId =
      (parsed && extractJsonFieldDeep(parsed, ["taskId", "task_id", "submit_id", "id"], 3)) || "";

    if (localFile && fs.existsSync(localFile)) {
      const baseName = String((spec && spec.outName) || "video_" + Date.now()).replace(/[^\w.-]/g, "_");
      const ext = helpers.inferVideoExt(localFile, vo.outputFormat);
      const outPath = path.join(dir, baseName + "." + ext);
      if (path.resolve(localFile) !== path.resolve(outPath)) fs.copyFileSync(localFile, outPath);
      if (taskId) taskStore.record(bucketKey(provider), { taskId, status: "SUCCEEDED", model: String(spec.model || "") });
      return { ok: true, path: outPath, ext, lastFramePath: "", videoUrl: "", lastFrameUrl: "", taskId, usage: null };
    }
    if (videoUrl) {
      return await finalizeVideoDownload(
        spec,
        deps,
        helpers,
        taskId,
        videoUrl,
        {},
        emitProgress,
        (entry) => taskStore.record(bucketKey(provider), entry),
      );
    }
    throw new Error("dreamina CLI 执行完成，但未解析出视频 URL 或本地输出文件路径：" + combined.slice(0, 200));
  }

  async function callVideo(spec, deps, helpers) {
    const ch = channelOf(spec && spec.provider);
    if (ch === "ark_cli" && cloudCliHub && cloudCliHub.ark) {
      return await cloudCliHub.ark.callVideo(spec, deps, helpers);
    }
    if (ch === "remote_mcp") return await remoteMcp.callVideo(spec, deps, helpers);
    if (ch === "cli") return await callCliVideo(spec, deps, helpers);
    return await callArkVideo(spec, deps, helpers);
  }

  function buildPreview(spec, helpers) {
    const provider = (spec && spec.provider) || {};
    const ch = channelOf(provider);
    if (ch === "remote_mcp") return remoteMcp.buildPreview(spec, helpers);
    if (ch === "cli") {
      const bin = findDreaminaCliBinary(provider, dataDir) || "dreamina-canvas";
      const isCanvas = isDreaminaCanvasCli(bin);
      return {
        ok: true,
        request: {
          method: isCanvas ? "CLI (dreamina-canvas · node create video)" : "CLI (dreamina · 短命子进程)",
          url: bin,
          headers: {},
          multipart: null,
          body: { prompt: String((spec && spec.prompt) || ""), model: spec && spec.model, videoOpts: spec && spec.videoOpts },
        },
      };
    }
    const vo = (spec && spec.videoOpts) || {};
    return {
      ok: true,
      request: {
        method: "POST",
        url: resolveJimengArkBase(provider) + "/contents/generations/tasks",
        pollTemplate: resolveJimengArkBase(provider) + "/contents/generations/tasks/{task_id}",
        headers: {
          Authorization: "Bearer <ARK_API_KEY>",
          "Content-Type": "application/json",
        },
        multipart: null,
        body: {
          model: String((spec && spec.model) || JIMENG_ARK_FALLBACK_MODELS[0].id),
          content: [{ type: "text", text: String((spec && spec.prompt) || "") }],
          generate_audio: typeof vo.audio === "boolean" ? vo.audio : true,
        },
      },
    };
  }

  async function callImage(spec, deps, helpers) {
    const provider = (spec && spec.provider) || {};
    const ch = channelOf(provider);
    if (ch === "ark_cli" && cloudCliHub && cloudCliHub.ark) {
      return await cloudCliHub.ark.callImage(spec, deps);
    }
    if (ch === "remote_mcp") return await remoteMcp.callImage(spec, deps, helpers);
    const abKey = String((spec && spec.abKey) || "");
    if (ch === "cli") {
      const bin = findDreaminaCliBinary(provider, dataDir);
      if (!bin) throw new Error("未检测到本机 dreamina-canvas CLI，请先在「设置 → 视频模型 → 即梦 AI」自动安装");
      const rawImages = Array.isArray(spec && spec.images) ? spec.images.filter(Boolean) : [];
      if (isDreaminaCanvasCli(bin)) {
        const cliKey = String((provider && (provider.id || provider.providerId)) || "default") + "::cli";
        const projectId = await ensureDreaminaCanvasProject(bin, cliKey, abKey, helpers.ensureTaskEntry);
        const mode = rawImages.length ? "i2i" : "t2i";
        const modelId = String((spec && spec.model) || "seedream_5.5").trim();
        const prompt = String((spec && spec.prompt) || "").trim();
        const createArgs = ["node", "create", "image", "--project-id", projectId, "--mode", mode, "--model", modelId];
        if (prompt) createArgs.push("--prompt", prompt);
        const mapped = mapSizeToAspectAndRes(spec && spec.size);
        if (mapped.aspect && mapped.aspect !== "auto") createArgs.push("--ratio", mapped.aspect);
        if (mapped.resolution) createArgs.push("--resolution", mapped.resolution.toUpperCase());
        if (/v8[._]2/i.test(modelId)) createArgs.push("--count", "4");
        for (const img of rawImages) {
          const resRef = await uploadDreaminaCanvasResource(bin, projectId, helpers.normalizeMediaSource(img), abKey, helpers.ensureTaskEntry);
          createArgs.push("--ref", resRef);
        }
        const res = await runDreaminaCanvasNodeWithWait(bin, createArgs, projectId, {
          abKey,
          ensureTaskEntry: helpers.ensureTaskEntry,
          mediaKind: "image",
        });
        if (res.resourceId) {
          const baseDataDir = typeof dataDir === "function" ? dataDir() : String(dataDir || ".");
          const tmpPath = path.join(baseDataDir, "dreamina-img-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8) + ".png");
          try {
            const dl = await runShortCli(
              bin,
              ["resource", "download", res.resourceId, "--project-id", projectId, "--output", tmpPath],
              { abKey, ensureTaskEntry: helpers.ensureTaskEntry, timeoutMs: 120000, cliLabel: "dreamina-canvas CLI" },
            );
            if (dl.code !== 0 || !fs.existsSync(tmpPath)) {
              throw new Error("即梦画布 CLI 下载图像失败：" + String(dl.stderr || dl.stdout || `exit ${dl.code}`).slice(0, 300));
            }
            const buf = await fs.promises.readFile(tmpPath);
            return { ok: true, base64: buf.toString("base64"), ext: "png", imageUrl: "" };
          } finally {
            try {
              if (fs.existsSync(tmpPath)) await fs.promises.unlink(tmpPath);
            } catch {}
          }
        }
        if (res.mediaUrl) {
          const got = await helpers.fetchBuffer(res.mediaUrl, abKey);
          return { ok: true, base64: got.buf.toString("base64"), ext: got.ext || "png", imageUrl: res.mediaUrl };
        }
        throw new Error("dreamina-canvas CLI 未返回图像资源 ID 或 URL：" + res.raw.slice(0, 200));
      }
      const args = rawImages.length
        ? ["image2image", "--image", helpers.normalizeMediaSource(rawImages[0])]
        : ["text2image"];
      const prompt = String((spec && spec.prompt) || "").trim();
      if (prompt) args.push("--prompt", prompt);
      if (spec && spec.model) args.push("--model", String(spec.model));
      const r = await runShortCli(bin, args, { abKey, ensureTaskEntry: helpers.ensureTaskEntry, timeoutMs: 300000 });
      if (r.code !== 0) throw new Error("dreamina CLI 图像生成失败：" + String(r.stderr || r.stdout || `exit ${r.code}`).slice(0, 300));
      let parsed = null;
      try { parsed = JSON.parse(String(r.stdout || "").trim()); } catch {}
      const imgUrl = (parsed && extractImageUrlDeep(parsed)) || (String(r.stdout || "").match(/https?:\/\/[^\s"'<>]+\.(?:png|jpe?g|webp)[^\s"'<>]*/i) || [""])[0];
      if (!imgUrl) throw new Error("dreamina CLI 未返回图片 URL");
      const got = await helpers.fetchBuffer(imgUrl, abKey);
      return { ok: true, base64: got.buf.toString("base64"), ext: got.ext || "png", imageUrl: imgUrl };
    }
    const apiKey = String(
      (deps && typeof deps.apiKeyOf === "function" ? deps.apiKeyOf(provider) : provider.apiKey) || "",
    ).trim();
    if (!apiKey) throw new Error("未配置火山方舟 API Key");
    const base = resolveJimengArkBase(provider);
    const body = {
      model: String((spec && spec.model) || "doubao-seedream-3-0-t2i-250415"),
      prompt: String((spec && spec.prompt) || "").trim(),
      response_format: "b64_json",
    };
    const mapped = mapSizeToAspectAndRes(spec && spec.size);
    if (mapped.size) body.size = mapped.size;
    if (spec && Array.isArray(spec.images) && spec.images[0]) {
      body.image = /^https?:\/\//i.test(spec.images[0])
        ? spec.images[0]
        : helpers.fileToDataUri(spec.images[0]);
    }
    const got = await arkFetchJson(
      base + "/images/generations",
      {
        method: "POST",
        headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      abKey,
      helpers.ensureTaskEntry,
      180000,
    );
    if (got.status >= 400) {
      throw new Error(`即梦（火山方舟）出图失败 HTTP ${got.status}：${String(got.text || "").slice(0, 300)}`);
    }
    const b64 = extractImageBase64Deep(got.j);
    if (b64) return { ok: true, base64: b64, ext: "png" };
    const imgUrl = extractImageUrlDeep(got.j);
    if (imgUrl) {
      const dl = await helpers.fetchBuffer(imgUrl, abKey);
      return { ok: true, base64: dl.buf.toString("base64"), ext: dl.ext || "png", imageUrl: imgUrl };
    }
    throw new Error("即梦（火山方舟）未返回图像数据");
  }

  function buildImagePreview(spec) {
    const provider = (spec && spec.provider) || {};
    const ch = channelOf(provider);
    if (ch === "remote_mcp") return remoteMcp.buildImagePreview(spec);
    if (ch === "cli") {
      const bin = findDreaminaCliBinary(provider, dataDir) || "dreamina-canvas";
      const isCanvas = isDreaminaCanvasCli(bin);
      return {
        ok: true,
        request: {
          method: isCanvas ? "CLI (dreamina-canvas · node create image)" : "CLI (dreamina · 图像)",
          url: bin,
          headers: {},
          multipart: null,
          body: { prompt: String((spec && spec.prompt) || ""), model: spec && spec.model, size: spec && spec.size },
        },
      };
    }
    return {
      ok: true,
      request: {
        method: "POST",
        url: resolveJimengArkBase(provider) + "/images/generations",
        headers: { Authorization: "Bearer <ARK_API_KEY>", "Content-Type": "application/json" },
        multipart: null,
        body: { model: spec && spec.model, prompt: spec && spec.prompt, size: spec && spec.size },
      },
    };
  }

  return {
    providerType: "video_jimeng_mcp",
    getStatus,
    installCli,
    login,
    cancelLogin,
    logout,
    validateSession,
    listModels,
    listTasks,
    callVideo,
    callImage,
    buildPreview,
    buildImagePreview,
  };
}

/* ═══════════════════ Updream（B站官方 CLI / 远程 MCP） ═══════════════════ */

function findUpdreamCliBinary(provider, managedDataDir) {
  const custom = String((provider && provider.baseUrl) || "").trim();
  if (custom && !/^https?:\/\//i.test(custom) && fs.existsSync(custom)) return custom;
  const exts = process.platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""];
  const dirs = [];
  const managedDir = resolveManagedCliDir(managedDataDir);
  if (managedDir) dirs.push(managedDir);
  if (process.env.PATH) dirs.push(...process.env.PATH.split(path.delimiter));
  const home = process.env.USERPROFILE || process.env.HOME || "";
  if (home) {
    dirs.push(path.join(home, "bin"), path.join(home, ".local", "bin"));
  }
  if (process.platform !== "win32") dirs.push("/usr/local/bin");
  for (const d of dirs) {
    if (!d) continue;
    for (const ext of exts) {
      const cand = path.join(d, "updream" + ext);
      try {
        if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand;
      } catch {}
    }
  }
  return "";
}

function parseUpdreamJson(stdout) {
  const raw = String(stdout || "").trim();
  if (!raw) return { parsed: null, ok: false, data: null, error: null };
  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    const start = raw.lastIndexOf("\n{");
    const candidate = start >= 0 ? raw.slice(start + 1).trim() : raw.slice(raw.indexOf("{"));
    if (candidate) {
      try {
        parsed = JSON.parse(candidate);
      } catch {}
    }
  }
  if (!parsed || typeof parsed !== "object") {
    return { parsed: null, ok: false, data: null, error: null };
  }
  const ok = parsed.ok === true;
  const data = parsed.data !== undefined ? parsed.data : parsed;
  const error = parsed.error || null;
  return { parsed, ok, data, error };
}

const UPDREAM_ERROR_LABELS = {
  AUTH_INVALID: "API Key 无效、未配置或已吊销",
  UPGRADE_REQUIRED: "当前 updream CLI 版本已停止支持，请重新下载最新版",
  INSUFFICIENT_CREDIT: "Updream 积分或模型额度不足",
  PERMISSION_DENIED: "无权限、模型未开放或该接口不支持 API Key 调用",
  TASK_TIMEOUT: "等待任务超时（服务端任务仍在运行，可稍后断点续联）",
  INVALID_ARGUMENT: "参数错误",
  NOT_FOUND: "资源不存在或无权访问",
  CONFLICT: "幂等键冲突或资源已存在",
  UPSTREAM_ERROR: "Updream 服务端异常或生成失败",
  NETWORK_ERROR: "连接失败或请求超时",
};

function formatUpdreamError(parsed, stderr, code) {
  const errObj = parsed && parsed.error && typeof parsed.error === "object" ? parsed.error : null;
  if (errObj) {
    const ec = String(errObj.code || "").trim();
    const label = UPDREAM_ERROR_LABELS[ec] || ec;
    const msg = String(errObj.message || "").trim();
    if (label && msg) return `Updream 错误（${ec}）：${label} — ${msg}`;
    if (label) return `Updream 错误（${ec}）：${label}`;
    if (msg) return `Updream 错误：${msg}`;
  }
  const tail = String(stderr || "").trim() || `exit ${code}`;
  return "updream CLI 执行失败：" + tail.slice(0, 300);
}

function updreamEnv(provider, apiKey) {
  const env = {};
  const key = String(apiKey !== undefined && apiKey !== null ? apiKey : (provider && provider.apiKey) || "").trim();
  if (key) env.UPDREAM_API_KEY = key;
  const proj = String((provider && provider.updreamProject) || "").trim();
  if (proj) env.UPDREAM_PROJECT = proj;
  return env;
}

function firstUpdreamResultUrl(data) {
  if (!data || typeof data !== "object") return "";
  const taskUrls = data.task && Array.isArray(data.task.result_urls) ? data.task.result_urls : [];
  for (const u of taskUrls) {
    if (typeof u === "string" && /^https?:\/\//i.test(u)) return u;
  }
  if (Array.isArray(data.result_urls)) {
    for (const u of data.result_urls) {
      if (typeof u === "string" && /^https?:\/\//i.test(u)) return u;
    }
  }
  return extractVideoUrlDeep(data);
}

function extractUpdreamModels(data, kind) {
  const arr = Array.isArray(data)
    ? data
    : Array.isArray(data && data.models)
      ? data.models
      : Array.isArray(data && data.items)
        ? data.items
        : Array.isArray(data && data.list)
          ? data.list
          : [];
  const out = [];
  const seen = new Set();
  const targetKind = kind === "image" ? "image" : "video";
  for (const item of arr) {
    const id = String(
      typeof item === "string"
        ? item
        : (item && (item.value || item.key || item.id || item.model || item.code || item.name)) || "",
    ).trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const name = String((typeof item === "object" && item && (item.label || item.name || item.title)) || id);
    const entry = { id, name, kind: targetKind };
    if (targetKind === "image") entry.image = true;
    else entry.video = true;
    out.push(entry);
  }
  return out;
}

function extractUpdreamAllModels(data) {
  if (data && typeof data === "object" && (data.video || data.image)) {
    const vids = data.video ? extractUpdreamModels(data.video, "video") : [];
    const imgs = data.image ? extractUpdreamModels(data.image, "image") : [];
    const merged = [];
    const seen = new Set();
    for (const m of vids.concat(imgs)) {
      if (!m || !m.id || seen.has(m.id)) continue;
      seen.add(m.id);
      merged.push(m);
    }
    return { merged, hasTypedSections: true };
  }
  return { merged: extractUpdreamModels(data, "video"), hasTypedSections: false };
}

function buildUpdreamAdapter(opts) {
  const { dataDir, openExternal, onWarn } = opts;
  const taskStore = createTaskHistoryStore({
    dataDir,
    tasksFileName: "updream-tasks.json",
  });
  const remoteMcp = buildGenericMcpVideoAdapter({
    label: "Updream（远程 MCP）",
    providerType: "video_updream_mcp",
    authMode: "oauth21_or_bearer",
    authFileName: "updream-mcp-auth.json",
    keyFileName: "updream-mcp-auth.key",
    tasksFileName: "updream-mcp-tasks.json",
    defaultScopes: [],
    channels: [{ id: "remote_mcp", name: "远程 MCP URL", host: "custom", baseUrl: "" }],
    defaultBaseUrl: "",
    fallbackModels: UPDREAM_FALLBACK_MODELS,
    omitAutoModel: true,
    submitTools: ["generate_video", "create_video", "text_to_video", "image_to_video", "video_gen"],
    queryTools: ["query_task", "task_status", "get_task", "query_tasks"],
    accountTool: ["account_info", "user_info", "auth_status"],
    modelListTool: ["list_models", "get_models"],
    dataDir,
    openExternal,
    onWarn,
  });

  const projectCache = new Map();
  const statusCache = new Map(); // bucketKey -> { st, fetchedAt }
  const modelsCache = new Map(); // bucketKey -> { models, meta, fetchedAt }
  const STATUS_CACHE_TTL_MS = 30 * 1000;
  const MODELS_CACHE_TTL_MS = 120 * 1000;
  const UPDREAM_CLI_STATUS_CACHE_FILE = "updream-cli-status.json";

  async function runUpdreamCliWithRetry(bin, args, opts) {
    try {
      return await runShortCli(bin, args, opts);
    } catch (e) {
      const msg = String((e && e.message) || e);
      if (/执行超时/.test(msg)) {
        return await runShortCli(bin, args, opts);
      }
      throw e;
    }
  }

  function channelOf(provider) {
    const ch = String((provider && provider.videoChannel) || "").trim().toLowerCase();
    if (ch === "remote_mcp") return "remote_mcp";
    if (ch === "cli") return "cli";
    const u = String((provider && provider.baseUrl) || "").trim();
    if (/^https?:\/\//i.test(u)) return "remote_mcp";
    return UPDREAM_DEFAULT_CHANNEL;
  }

  function bucketKey(provider) {
    const pid = String((provider && (provider.id || provider.providerId)) || "default");
    return pid + "::" + channelOf(provider);
  }

  function missingCliMessage() {
    return (
      `未检测到本机 updream CLI。请按教程安装（${UPDREAM_CLI_DOC_URL}），` +
      `Windows：Invoke-WebRequest ${UPDREAM_CLI_WIN_URL} -OutFile "$env:USERPROFILE\\bin\\updream.exe"`
    );
  }

  async function installCli(params) {
    const existing = !(params && params.force) ? findUpdreamCliBinary(params, dataDir) : "";
    if (existing) {
      return { ok: true, installed: true, alreadyInstalled: true, bin: existing, version: "0.2.0" };
    }
    const cliDir = resolveManagedCliDir(dataDir);
    if (!cliDir) throw new Error("缺少应用数据目录，无法自动安装 Updream CLI");
    let assetName = "";
    if (process.platform === "win32") {
      assetName = "updream-windows-amd64.exe";
    } else if (process.platform === "darwin" && process.arch === "arm64") {
      assetName = "updream-darwin-arm64";
    } else if (process.platform === "darwin") {
      assetName = "updream-darwin-amd64";
    } else {
      throw new Error(`Updream CLI 暂未提供当前系统（${process.platform}/${process.arch}）的官方安装包，可改用「远程 MCP URL」通道`);
    }
    const base = String((params && params.downloadBaseUrl) || UPDREAM_CLI_BASE_URL).replace(/\/+$/, "");
    let expectedSha256 = "";
    try {
      const sumsRes = await fetchTextWithRedirect(base + "/SHA256SUMS", 15000);
      if (sumsRes.status >= 200 && sumsRes.status < 300) {
        expectedSha256 = parseSha256Sums(sumsRes.text, assetName);
      }
    } catch {}
    const destPath = path.join(cliDir, process.platform === "win32" ? "updream.exe" : "updream");
    await downloadFileWithSha256(base + "/" + assetName, destPath, expectedSha256, 180000);
    return { ok: true, installed: true, bin: destPath, version: "0.2.0" };
  }

  async function getStatus(provider) {
    const ch = channelOf(provider);
    if (ch === "remote_mcp") return await remoteMcp.getStatus(provider);
    const bin = findUpdreamCliBinary(provider, dataDir);
    if (!bin) {
      return {
        ok: true,
        authMode: "cli",
        cliInstalled: false,
        canAutoInstall: true,
        loggedIn: false,
        channel: "cli",
        endpoint: "updream (待自动安装)",
        error: "",
        hint: "点击「自动安装并接入」将自动下载安装官方 Updream CLI，无需手动操作",
        models: UPDREAM_FALLBACK_MODELS.map((m) => m.id),
        meta: UPDREAM_FALLBACK_MODELS.slice(),
        modelsFromFallback: true,
      };
    }
    const key = bucketKey(provider);
    const forceRefresh = !!(provider && provider.refresh);
    const cachedSt = statusCache.get(key);
    if (cachedSt && !forceRefresh && Date.now() - cachedSt.fetchedAt < STATUS_CACHE_TTL_MS) {
      return cachedSt.st;
    }
    if (!forceRefresh) {
      const disk = await readCliStatusDiskCache(dataDir, UPDREAM_CLI_STATUS_CACHE_FILE, key);
      if (disk && disk.loggedIn) {
        const cachedM = modelsCache.get(key);
        const hasDiskModels = Array.isArray(disk.models) && disk.models.length > 0;
        const hasCachedModels = !!(cachedM && cachedM.models.length);
        const stDisk = {
          ok: true,
          fromDiskCache: true,
          authMode: "cli",
          cliInstalled: true,
          loggedIn: true,
          channel: "cli",
          endpoint: bin,
          account: disk.account || null,
          credits: disk.credits || null,
          error: "",
          models: hasCachedModels
            ? cachedM.models.slice()
            : hasDiskModels
              ? disk.models.slice()
              : UPDREAM_FALLBACK_MODELS.map((m) => m.id),
          meta:
            cachedM && cachedM.meta.length
              ? cachedM.meta.slice()
              : Array.isArray(disk.meta) && disk.meta.length
                ? disk.meta.slice()
                : UPDREAM_FALLBACK_MODELS.slice(),
          modelsFromFallback: !hasCachedModels && !hasDiskModels,
        };
        statusCache.set(key, { st: stDisk, fetchedAt: Date.now() });
        return stDisk;
      }
    }
    try {
      // updream auth status 串行请求 /api/auth/me 与 /api/user/account，CDN 抖动时易超 15s
      const r = await runUpdreamCliWithRetry(bin, ["auth", "status"], {
        timeoutMs: 45000,
        env: updreamEnv(provider, provider && provider.apiKey),
        cliLabel: "updream CLI",
      });
      const pj = parseUpdreamJson(r.stdout);
      const loggedIn = r.code === 0 && pj.ok === true;
      let account = null;
      let credits = null;
      if (loggedIn && pj.data && typeof pj.data === "object") {
        const acctSrc =
          (pj.data.account && typeof pj.data.account === "object" && pj.data.account) ||
          (pj.data.user && typeof pj.data.user === "object" && pj.data.user) ||
          pj.data;
        const uid = extractJsonFieldDeep(acctSrc, ["user_id", "userId"], 2);
        const rawName = extractJsonFieldDeep(
          acctSrc,
          ["nickname", "username", "userName", "name", "user_name", "email_masked", "email"],
          2,
        );
        const tier = extractJsonFieldDeep(
          acctSrc,
          ["subscription_tier", "tier", "plan", "planName", "membershipTypeDescription"],
          2,
        ) || extractJsonFieldDeep(pj.data, ["subscription_tier", "tier", "plan", "planName"], 2);
        if (rawName || tier || uid) {
          account = { name: rawName || (uid ? "ID " + uid : ""), tier: tier || "" };
          if (uid) account.userId = uid;
        }
        const creditSrc =
          pj.data.credits && typeof pj.data.credits === "object" ? pj.data.credits : pj.data;
        credits = extractStructuredCredits(creditSrc, "积分");
      }
      const cachedM = modelsCache.get(key);
      const hasCachedM = !!(cachedM && cachedM.models.length);
      const stOut = {
        ok: true,
        authMode: "cli",
        cliInstalled: true,
        loggedIn,
        channel: "cli",
        endpoint: bin,
        account,
        credits,
        error: loggedIn ? "" : formatUpdreamError(pj.parsed, r.stderr || r.stdout, r.code),
        models: hasCachedM ? cachedM.models.slice() : UPDREAM_FALLBACK_MODELS.map((m) => m.id),
        meta: hasCachedM ? cachedM.meta.slice() : UPDREAM_FALLBACK_MODELS.slice(),
        modelsFromFallback: !hasCachedM,
      };
      if (loggedIn) {
        statusCache.set(key, { st: stOut, fetchedAt: Date.now() });
        await writeCliStatusDiskCache(dataDir, UPDREAM_CLI_STATUS_CACHE_FILE, key, stOut);
      } else {
        statusCache.delete(key);
        await deleteCliStatusDiskCache(dataDir, UPDREAM_CLI_STATUS_CACHE_FILE, key);
      }
      return stOut;
    } catch (err) {
      return {
        ok: false,
        authMode: "cli",
        cliInstalled: true,
        loggedIn: false,
        channel: "cli",
        endpoint: bin,
        error: String((err && err.message) || err),
      };
    }
  }

  async function listModels(provider, apiKey) {
    const ch = channelOf(provider);
    if (ch === "remote_mcp") {
      const p = Object.assign({}, provider, apiKey ? { apiKey } : {});
      return await remoteMcp.listModels(p);
    }
    const bin = findUpdreamCliBinary(provider, dataDir);
    if (!bin) {
      return {
        ok: false,
        error: missingCliMessage(),
        models: UPDREAM_FALLBACK_MODELS.map((m) => m.id),
        meta: UPDREAM_FALLBACK_MODELS.slice(),
        modelsFromFallback: true,
      };
    }
    const key = bucketKey(provider);
    const cachedM = modelsCache.get(key);
    if (cachedM && !(provider && provider.refresh) && Date.now() - cachedM.fetchedAt < MODELS_CACHE_TTL_MS) {
      return { ok: true, models: cachedM.models.slice(), meta: cachedM.meta.slice(), endpoint: bin };
    }
    try {
      const env = updreamEnv(provider, apiKey);
      // 优先单次调用 model list 一次性拉取 video + image（减少一半子进程与 HTTP 往返）
      const allR = await runUpdreamCliWithRetry(bin, ["model", "list"], {
        timeoutMs: 60000,
        env,
        cliLabel: "updream CLI",
      });
      const allPj = parseUpdreamJson(allR.stdout);
      if (allR.code === 0 && allPj.ok && allPj.data) {
        const parsedAll = extractUpdreamAllModels(allPj.data);
        if (parsedAll.hasTypedSections && parsedAll.merged.length) {
          const models = parsedAll.merged.map((m) => m.id);
          modelsCache.set(key, { models, meta: parsedAll.merged, fetchedAt: Date.now() });
          return { ok: true, models, meta: parsedAll.merged, endpoint: bin };
        }
        if (parsedAll.merged.length) {
          // 扁平结构（如旧版 mock CLI）：再补查一次 --type image
          let imgMeta = [];
          try {
            const ir = await runShortCli(bin, ["model", "list", "--type", "image"], {
              timeoutMs: 30000,
              env,
              cliLabel: "updream CLI",
            });
            const ipj = parseUpdreamJson(ir.stdout);
            if (ir.code === 0 && ipj.ok && ipj.data) {
              imgMeta = extractUpdreamModels(ipj.data, "image");
            }
          } catch {}
          const merged = [];
          const seen = new Set();
          for (const m of parsedAll.merged.concat(imgMeta)) {
            if (!m || !m.id || seen.has(m.id)) continue;
            seen.add(m.id);
            merged.push(m);
          }
          const models = merged.map((m) => m.id);
          modelsCache.set(key, { models, meta: merged, fetchedAt: Date.now() });
          return { ok: true, models, meta: merged, endpoint: bin };
        }
      }
      // 兼容退回：--type video
      const vr = await runShortCli(bin, ["model", "list", "--type", "video"], {
        timeoutMs: 45000,
        env,
        cliLabel: "updream CLI",
      });
      const vpj = parseUpdreamJson(vr.stdout);
      const vidMeta = vr.code === 0 && vpj.ok && vpj.data ? extractUpdreamModels(vpj.data, "video") : [];
      if (vidMeta.length) {
        const models = vidMeta.map((m) => m.id);
        modelsCache.set(key, { models, meta: vidMeta, fetchedAt: Date.now() });
        return { ok: true, models, meta: vidMeta, endpoint: bin };
      }
    } catch {}
    return {
      ok: true,
      models: UPDREAM_FALLBACK_MODELS.map((m) => m.id),
      meta: UPDREAM_FALLBACK_MODELS.slice(),
      modelsFromFallback: true,
      endpoint: bin,
    };
  }

  async function login(params) {
    const ch = channelOf(params);
    if (ch === "remote_mcp") return await remoteMcp.login(params);
    let bin = findUpdreamCliBinary(params, dataDir);
    if (!bin && !(params && params.autoInstall === false)) {
      const inst = await installCli(params);
      bin = inst.bin;
    }
    if (!bin) {
      throw new Error("Updream CLI 尚未安装，请点击「自动安装并接入」重试");
    }
    const apiKey = String((params && params.apiKey) || "").trim();
    const key = bucketKey(params);
    if (apiKey) {
      // 使用 --no-verify 仅做本地写入（~80ms），后续由一次 getStatus 统一校验并拉取账号与额度，避免重复远端校验超时
      const lr = await runShortCli(bin, ["auth", "login", "--api-key", "-", "--no-verify"], {
        stdin: apiKey,
        timeoutMs: 15000,
        cliLabel: "updream CLI",
      });
      const lpj = parseUpdreamJson(lr.stdout);
      if (lr.code !== 0 || (lpj.parsed && lpj.ok === false)) {
        throw new Error(formatUpdreamError(lpj.parsed, lr.stderr || lr.stdout, lr.code));
      }
      statusCache.delete(key);
      modelsCache.delete(key);
      const st = await getStatus(Object.assign({}, params, { refresh: true }));
      if (st && st.loggedIn) {
        try {
          const ml = await listModels(Object.assign({}, params, { refresh: true }), apiKey);
          if (ml && Array.isArray(ml.models) && ml.models.length) {
            st.models = ml.models;
            st.meta = ml.meta;
          }
        } catch {}
      }
      return st;
    }
    const st = await getStatus(Object.assign({}, params, { refresh: true }));
    if (st && st.loggedIn) {
      try {
        const ml = await listModels(Object.assign({}, params, { refresh: true }), "");
        if (ml && Array.isArray(ml.models) && ml.models.length) {
          st.models = ml.models;
          st.meta = ml.meta;
        }
      } catch {}
      return st;
    }
    return {
      ok: false,
      cliInstalled: true,
      loggedIn: false,
      needsApiKey: true,
      apiKeyUrl: UPDREAM_API_KEY_URL,
      endpoint: bin,
      error: "Updream CLI 已自动安装就绪，请点击「获取 Updream Key ↗」复制 sk- 密钥并粘贴后再点接入。",
    };
  }

  function cancelLogin(p) {
    return remoteMcp.cancelLogin(p);
  }

  async function logout(params) {
    const ch = channelOf(params);
    if (ch === "remote_mcp") return await remoteMcp.logout(params);
    const key = bucketKey(params);
    projectCache.delete(key);
    statusCache.delete(key);
    modelsCache.delete(key);
    await deleteCliStatusDiskCache(dataDir, UPDREAM_CLI_STATUS_CACHE_FILE, key);
    return await getStatus(Object.assign({}, params, { refresh: true }));
  }

  async function validateSession(provider, apiKey) {
    const p = Object.assign({}, provider, apiKey ? { apiKey } : {});
    const ch = channelOf(p);
    if (ch === "remote_mcp") return await remoteMcp.validateSession(p);
    const st = await getStatus(p);
    return { ok: !!st.loggedIn, error: st.error || "", status: st };
  }

  async function listTasks(provider, opts) {
    const ch = channelOf(provider);
    if (ch === "remote_mcp") return await remoteMcp.listTasks(provider, opts);
    const rawList = taskStore.list(bucketKey(provider));
    const o = opts || {};
    const pageNo = Math.max(1, Math.round(Number(o.pageNo) || 1));
    const pageSize = Math.min(50, Math.max(1, Math.round(Number(o.pageSize) || 20)));
    const start = (pageNo - 1) * pageSize;
    return {
      ok: true,
      tasks: rawList.slice(start, start + pageSize),
      total: rawList.length,
      pageNo,
      pageSize,
      totalPage: Math.max(1, Math.ceil(rawList.length / pageSize)),
      endpoint: findUpdreamCliBinary(provider, dataDir) || "updream",
    };
  }

  async function ensureUpdreamProject(bin, env, provider, abKey, ensureTaskEntry) {
    const configured = String((provider && provider.updreamProject) || "").trim();
    if (configured) return configured;
    const key = bucketKey(provider);
    const cached = projectCache.get(key);
    if (cached) return cached;

    const r = await runUpdreamCliWithRetry(bin, ["project", "list", "--page", "1", "--size", "20"], {
      env,
      abKey,
      ensureTaskEntry,
      timeoutMs: 45000,
      cliLabel: "updream CLI",
    });
    const pj = parseUpdreamJson(r.stdout);
    if (r.code !== 0 || (pj.parsed && pj.ok === false)) {
      throw new Error(formatUpdreamError(pj.parsed, r.stderr || r.stdout, r.code));
    }
    const list =
      (pj.data && (Array.isArray(pj.data.projects) ? pj.data.projects : Array.isArray(pj.data.items) ? pj.data.items : Array.isArray(pj.data.list) ? pj.data.list : Array.isArray(pj.data) ? pj.data : [])) ||
      [];
    const match = list.find((it) => String((it && it.name) || "").trim().toLowerCase() === "mtnode") || list[0];
    let projectId = match ? String(match.project_id || match.id || "").trim() : "";
    if (!projectId) {
      const cr = await runUpdreamCliWithRetry(bin, ["project", "create", "--name", "MTNode", "--use"], {
        env,
        abKey,
        ensureTaskEntry,
        timeoutMs: 45000,
        cliLabel: "updream CLI",
      });
      const cpj = parseUpdreamJson(cr.stdout);
      if (cr.code !== 0 || (cpj.parsed && cpj.ok === false)) {
        throw new Error(formatUpdreamError(cpj.parsed, cr.stderr || cr.stdout, cr.code));
      }
      projectId = String(
        extractJsonFieldDeep(cpj.data || {}, ["project_id", "projectId", "id"], 3) || "",
      ).trim();
    }
    if (!projectId) {
      throw new Error("未能获取或创建 Updream 项目（project_id）");
    }
    projectCache.set(key, projectId);
    return projectId;
  }

  async function callCliVideo(spec, deps, helpers) {
    const provider = (spec && spec.provider) || {};
    const vo = (spec && spec.videoOpts) || {};
    const abKey = String((spec && spec.abKey) || "");
    const nodeId = String((spec && spec.nodeId) || "");
    const emitProgress =
      deps && typeof deps.emitProgress === "function"
        ? deps.emitProgress
        : deps && typeof deps.onProgress === "function"
          ? deps.onProgress
          : null;
    const bin = findUpdreamCliBinary(provider, dataDir);
    if (!bin) {
      throw new Error(missingCliMessage());
    }
    const apiKey = String(
      (deps && typeof deps.apiKeyOf === "function" ? deps.apiKeyOf(provider) : provider.apiKey) || "",
    ).trim();
    const env = updreamEnv(provider, apiKey);
    const chosenModel = String((spec && spec.model) || UPDREAM_FALLBACK_MODELS[0].id);

    let taskId = String((spec && spec.resumeTaskId) || "").trim();
    if (taskId) {
      if (emitProgress) {
        emitProgress({ nodeId, stage: "resume", taskId, message: "断点续联 · 接着轮询 " + taskId });
      }
    } else {
      const projectId = await ensureUpdreamProject(bin, env, provider, abKey, helpers.ensureTaskEntry);
      const media = helpers.classifyVideoMedia(spec);

      const uploadOne = async (src, roleLabel) => {
        if (!src) return "";
        if (/^https?:\/\//i.test(src)) return src;
        const abs = helpers.normalizeMediaSource(src);
        if (!abs || !fs.existsSync(abs)) throw new Error("参考媒体文件不存在：" + abs);
        if (emitProgress) {
          emitProgress({ nodeId, stage: "upload", message: `上传 Updream ${roleLabel}…` });
        }
        const ur = await runShortCli(bin, ["asset", "upload", abs, "--project", projectId], {
          env,
          abKey,
          ensureTaskEntry: helpers.ensureTaskEntry,
          timeoutMs: 300000,
          cliLabel: "updream CLI",
        });
        const upj = parseUpdreamJson(ur.stdout);
        if (ur.code !== 0 || (upj.parsed && upj.ok === false)) {
          throw new Error(formatUpdreamError(upj.parsed, ur.stderr || ur.stdout, ur.code));
        }
        const uploadedUrl =
          (upj.data && upj.data.asset && upj.data.asset.url) ||
          extractJsonFieldDeep(upj.data || {}, ["url", "asset_url", "file_url"], 4);
        if (!uploadedUrl) {
          throw new Error(`Updream 上传${roleLabel}成功，但未返回素材 URL`);
        }
        return String(uploadedUrl);
      };

      const firstFrame = await uploadOne(media.firstFrame, "首帧图");
      const lastFrame = await uploadOne(media.lastFrame, "尾帧图");
      const refImages = [];
      for (const u of media.refImages) refImages.push(await uploadOne(u, "参考图"));

      const args = ["generate", "video", "--project", projectId, "--new-node"];
      if (chosenModel && chosenModel !== "updream-auto") {
        args.push("--model", chosenModel);
      }
      const prompt = String((spec && spec.prompt) || "").trim();
      if (prompt) args.push("--prompt", prompt);
      if (vo.duration != null && Number(vo.duration) > 0) {
        args.push("--param", `duration=${Math.round(Number(vo.duration))}`);
      }
      if (vo.resolution) {
        args.push("--param", `resolution=${String(vo.resolution).toLowerCase()}`);
      }
      if (vo.ratio && vo.ratio !== "adaptive") {
        args.push("--param", `aspect_ratio=${String(vo.ratio)}`);
      }
      const imageParam = firstFrame || (refImages.length === 1 && !lastFrame ? refImages[0] : "");
      if (imageParam) {
        args.push("--param", `image=${imageParam}`);
      }
      if (lastFrame) {
        args.push("--param", `last_image=${lastFrame}`);
      }
      if (refImages.length > 1 || (refImages.length > 0 && (firstFrame || lastFrame))) {
        args.push("--param", `ref_images=${JSON.stringify(refImages)}`);
      }

      if (emitProgress) {
        emitProgress({ nodeId, stage: "submit", message: "提交 Updream 视频生成任务…" });
      }
      const sr = await runShortCli(bin, args, {
        env,
        abKey,
        ensureTaskEntry: helpers.ensureTaskEntry,
        timeoutMs: 120000,
        cliLabel: "updream CLI",
      });
      const spj = parseUpdreamJson(sr.stdout);
      if (sr.code !== 0 || (spj.parsed && spj.ok === false)) {
        const err = new Error(formatUpdreamError(spj.parsed, sr.stderr || sr.stdout, sr.code));
        const errCode = String((spj.error && spj.error.code) || "");
        const idempKey = extractJsonFieldDeep(
          (spj.error && spj.error.data) || spj.data || {},
          ["idempotency_key", "idempotencyKey"],
          3,
        );
        if ((errCode === "NETWORK_ERROR" || errCode === "UPSTREAM_ERROR") && idempKey) {
          err.submitUncertain = true;
          err.hint = `提交结果不确定，请勿盲目重复扣费；幂等键：${idempKey}`;
        }
        throw err;
      }

      const data = spj.data || {};
      taskId = String(extractJsonFieldDeep(data, ["task_id", "taskId", "id"], 3) || "").trim();
      const immediateUrl = firstUpdreamResultUrl(data);
      if (taskId) {
        taskStore.record(bucketKey(provider), {
          taskId,
          status: extractTaskStatusNorm(data) || "SUBMITTED",
          model: chosenModel,
          tool: "updream-cli",
          promptHead: prompt.slice(0, 120),
        });
        helpers.recordVideoTask(deps, spec && spec.wfId, {
          phase: "submitted",
          taskId,
          nodeId,
          model: chosenModel,
          providerId: String((spec && spec.providerId) || provider.id || ""),
        });
        if (emitProgress) {
          emitProgress({ nodeId, stage: "submitted", taskId, message: "任务已提交 · " + taskId });
        }
      }
      if (immediateUrl) {
        return await finalizeVideoDownload(
          spec,
          deps,
          helpers,
          taskId,
          immediateUrl,
          { raw: data },
          emitProgress,
          (entry) => taskStore.record(bucketKey(provider), entry),
        );
      }
      if (!taskId) {
        throw new Error("Updream CLI 未返回 task_id 且无成片 URL");
      }
    }

    const pollIntervalMs = Math.max(100, Number(provider.videoPollIntervalMs) || 5000);
    const startedAt = Date.now();
    while (true) {
      helpers.checkAborted(abKey);
      await helpers.sleepAbortable(pollIntervalMs, abKey);

      let qr = null;
      for (let netFails = 1; ; netFails++) {
        try {
          qr = await runShortCli(bin, ["task", "get", taskId], {
            env,
            abKey,
            ensureTaskEntry: helpers.ensureTaskEntry,
            timeoutMs: 60000,
            cliLabel: "updream CLI",
          });
          break;
        } catch (e) {
          if (!helpers.isTransientNetError(e) || netFails >= 10) throw helpers.tagTaskId(e, taskId);
          await helpers.sleepAbortable(Math.min(30000, 3000 * netFails), abKey);
        }
      }

      const qpj = parseUpdreamJson(qr.stdout);
      if (qr.code !== 0 || (qpj.parsed && qpj.ok === false)) {
        throw helpers.tagTaskId(new Error(formatUpdreamError(qpj.parsed, qr.stderr || qr.stdout, qr.code)), taskId);
      }
      const data = qpj.data || {};
      const st = extractTaskStatusNorm(data);
      const vidUrl = firstUpdreamResultUrl(data);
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
      if (isTerminalFailure(st)) {
        const msg = extractJsonFieldDeep(data, ["error", "error_message", "message", "failReason"], 3);
        taskStore.record(bucketKey(provider), { taskId, status: st });
        throw helpers.tagTaskId(new Error(`Updream 视频生成失败（${st}）：${msg || "上游未返回原因"}`), taskId);
      }
      if (isTerminalSuccess(st) || vidUrl) {
        if (!vidUrl) {
          throw helpers.tagTaskId(new Error("Updream 任务已完成但未返回视频 URL"), taskId);
        }
        return await finalizeVideoDownload(
          spec,
          deps,
          helpers,
          taskId,
          vidUrl,
          { raw: data },
          emitProgress,
          (entry) => taskStore.record(bucketKey(provider), entry),
        );
      }
    }
  }

  async function callVideo(spec, deps, helpers) {
    const ch = channelOf(spec && spec.provider);
    if (ch === "remote_mcp") return await remoteMcp.callVideo(spec, deps, helpers);
    return await callCliVideo(spec, deps, helpers);
  }

  function buildPreview(spec, helpers) {
    const provider = (spec && spec.provider) || {};
    const ch = channelOf(provider);
    if (ch === "remote_mcp") return remoteMcp.buildPreview(spec, helpers);
    return {
      ok: true,
      request: {
        method: "CLI (updream · 短命子进程)",
        url: findUpdreamCliBinary(provider, dataDir) || "updream",
        headers: {},
        multipart: null,
        body: {
          command: "updream generate video --new-node",
          prompt: String((spec && spec.prompt) || ""),
          model: spec && spec.model,
          videoOpts: spec && spec.videoOpts,
        },
      },
    };
  }

  async function callImage(spec, deps, helpers) {
    const provider = (spec && spec.provider) || {};
    const ch = channelOf(provider);
    if (ch === "remote_mcp") return await remoteMcp.callImage(spec, deps, helpers);
    const bin = findUpdreamCliBinary(provider, dataDir);
    if (!bin) throw new Error(missingCliMessage());
    const abKey = String((spec && spec.abKey) || "");
    const apiKey =
      (deps && typeof deps.apiKeyOf === "function" ? deps.apiKeyOf(provider) : "") ||
      String(provider.apiKey || "").trim();
    const env = updreamEnv(provider, apiKey);
    const projectId = await ensureUpdreamProject(bin, env, provider, abKey, helpers.ensureTaskEntry);
    const rawImages = Array.isArray(spec && spec.images) ? spec.images.filter(Boolean) : [];
    const args = ["generate", "image", "--project", projectId, "--new-node"];
    const chosenModel = String((spec && spec.model) || "").trim();
    if (chosenModel && !/-auto$/i.test(chosenModel)) args.push("--model", chosenModel);
    const prompt = String((spec && spec.prompt) || "").trim();
    if (prompt) args.push("--prompt", prompt);
    const mapped = mapSizeToAspectAndRes(spec && spec.size);
    if (mapped.aspect && mapped.aspect !== "auto") args.push("--param", `aspect_ratio=${mapped.aspect}`);
    if (rawImages[0]) {
      if (/^https?:\/\//i.test(rawImages[0])) {
        args.push("--param", `image=${rawImages[0]}`);
      } else {
        const abs = helpers.normalizeMediaSource(rawImages[0]);
        const ur = await runShortCli(bin, ["asset", "upload", abs, "--project", projectId], { env, abKey, ensureTaskEntry: helpers.ensureTaskEntry, timeoutMs: 300000, cliLabel: "updream CLI" });
        const upj = parseUpdreamJson(ur.stdout);
        const url =
          (upj.data && upj.data.asset && upj.data.asset.url) ||
          (upj.ok && upj.data ? extractJsonFieldDeep(upj.data, ["url", "asset_url", "file_url"], 4) : "");
        if (url) args.push("--param", `image=${url}`);
      }
    }
    const sr = await runShortCli(bin, args, { env, abKey, ensureTaskEntry: helpers.ensureTaskEntry, timeoutMs: 120000, cliLabel: "updream CLI" });
    const spj = parseUpdreamJson(sr.stdout);
    if (sr.code !== 0 || (spj.parsed && spj.ok === false)) {
      throw new Error(formatUpdreamError(spj.parsed, sr.stderr || sr.stdout, sr.code));
    }
    const data = spj.data || {};
    const taskId = String(extractJsonFieldDeep(data, ["task_id", "taskId", "id"], 3) || "").trim();
    let imgUrl = extractImageUrlDeep(data) || firstUpdreamResultUrl(data);
    if (!imgUrl) {
      if (!taskId) throw new Error("Updream CLI 图像任务未返回 task_id 且无图片 URL");
      const pollIntervalMs = Math.max(100, Number(provider.imagePollIntervalMs || provider.videoPollIntervalMs) || 3000);
      while (true) {
        helpers.checkAborted(abKey);
        await helpers.sleepAbortable(pollIntervalMs, abKey);
        const qr = await runShortCli(bin, ["task", "get", taskId], { env, abKey, ensureTaskEntry: helpers.ensureTaskEntry, timeoutMs: 60000, cliLabel: "updream CLI" });
        const qpj = parseUpdreamJson(qr.stdout);
        if (qr.code !== 0 || (qpj.parsed && qpj.ok === false)) {
          throw helpers.tagTaskId(new Error(formatUpdreamError(qpj.parsed, qr.stderr || qr.stdout, qr.code)), taskId);
        }
        const qData = qpj.data || {};
        const st = extractTaskStatusNorm(qData);
        imgUrl = extractImageUrlDeep(qData) || firstUpdreamResultUrl(qData);
        if (isTerminalFailure(st)) {
          throw helpers.tagTaskId(new Error(`Updream 图像生成失败（${st}）`), taskId);
        }
        if (isTerminalSuccess(st) || imgUrl) {
          if (!imgUrl) throw helpers.tagTaskId(new Error("Updream 图像任务已完成但未返回图片 URL"), taskId);
          break;
        }
      }
    }
    const got = await helpers.fetchBuffer(imgUrl, abKey);
    if (taskId) taskStore.record(bucketKey(provider), { taskId, status: "SUCCEEDED", model: chosenModel });
    return { ok: true, base64: got.buf.toString("base64"), ext: got.ext || "png", imageUrl: imgUrl, taskId };
  }

  function buildImagePreview(spec) {
    const provider = (spec && spec.provider) || {};
    const ch = channelOf(provider);
    if (ch === "remote_mcp") return remoteMcp.buildImagePreview(spec);
    return {
      ok: true,
      request: {
        method: "CLI (updream · 图像)",
        url: findUpdreamCliBinary(provider, dataDir) || "updream",
        headers: {},
        multipart: null,
        body: {
          command: "updream generate image --new-node",
          prompt: String((spec && spec.prompt) || ""),
          model: spec && spec.model,
          size: spec && spec.size,
        },
      },
    };
  }

  return {
    providerType: "video_updream_mcp",
    getStatus,
    installCli,
    login,
    cancelLogin,
    logout,
    validateSession,
    listModels,
    listTasks,
    callVideo,
    callImage,
    buildPreview,
    buildImagePreview,
  };
}

/* ═══════════════════ Vidu（开放平台 API vda_ + 创作平台 MCP 双通道） ═══════════════════ */

function normalizeViduKey(raw) {
  return String(raw || "")
    .trim()
    .replace(/^["']|["']$/g, "")
    .replace(/^(?:Token|Bearer)\s+/i, "")
    .trim();
}

function isViduEntProvider(provider, apiKey) {
  const key = normalizeViduKey(apiKey !== undefined ? apiKey : provider && provider.apiKey);
  if (/^vda_/i.test(key)) return true;
  const u = String((provider && provider.baseUrl) || "").trim();
  if (/^https?:\/\/api\.vidu\.(cn|com)(\/|$)/i.test(u)) return true;
  return false;
}

function resolveViduEntBase(provider) {
  const u = normUrl(provider && provider.baseUrl);
  if (/^https?:\/\/api\.vidu\.(cn|com)$/i.test(u)) return u;
  const ch = String((provider && provider.videoChannel) || "").trim().toLowerCase();
  if (ch === "global" || ch === "com" || /vidu\.com/i.test(u)) {
    return "https://api.vidu.com";
  }
  return "https://api.vidu.cn";
}

function parseViduEntCredits(j) {
  let total = 0;
  let found = false;
  const lists = [
    j && j.remains,
    j && j.general_remains,
    j && j.exclusive_remains,
    j && j.packages,
  ];
  for (const arr of lists) {
    if (!Array.isArray(arr)) continue;
    for (const item of arr) {
      if (!item || typeof item !== "object") continue;
      for (const field of ["credit_remain", "remain", "remaining", "credits", "balance"]) {
        const v = Number(item[field]);
        if (Number.isFinite(v)) {
          total += v;
          found = true;
          break;
        }
      }
    }
  }
  if (!found && j && typeof j === "object") {
    for (const field of ["credit_remain", "remain", "remaining", "credits", "balance"]) {
      const v = Number(j[field]);
      if (Number.isFinite(v)) {
        total = v;
        break;
      }
    }
  }
  return { balance: String(Math.round(total * 100) / 100), unit: "积分" };
}

function viduMcpAuthHintMessage(err) {
  const msg = String((err && err.message) || err || "");
  if (/401|AUTH_REQUIRED|Authentication required|未授权|鉴权失败/i.test(msg)) {
    return (
      msg +
      "（提示：service.vidu.cn/vidu/mcp 仅接受 Vidu 创作平台 www.vidu.cn 头像菜单的 MCP Token；若使用 platform.vidu.cn 开放平台密钥，请填写 vda_ 开头的完整 API Key）"
    );
  }
  return msg;
}

function buildViduAdapter(common) {
  const remoteMcp = buildGenericMcpVideoAdapter(
    Object.assign({}, common, {
      label: "Vidu（生数科技）",
      providerType: "video_vidu_mcp",
      authMode: "token",
      authFileName: "vidu-mcp-auth.json",
      keyFileName: "vidu-mcp-auth.key",
      tasksFileName: "vidu-mcp-tasks.json",
      channels: VIDU_MCP_CHANNELS,
      defaultBaseUrl: VIDU_MCP_DEFAULT_BASE_URL,
      fallbackModels: VIDU_FALLBACK_MODELS,
      submitTools: ["text2video", "img2video", "start_end2video", "reference2video"],
      queryTools: ["get_generation", "query_task", "task_status", "get_task"],
      accountTool: ["get_server_info", "account_info", "get_credits", "user_info", "get_balance"],
      modelListTool: ["list_models", "get_models", "search_models", "get_model_list"],
      creditUnit: "积分",
      authHeaderHint: "Token <Vidu Token>",
      routeTool: (toolsByName, media) => {
        if ((media.firstFrame && media.lastFrame) || media.mode === "first_last") {
          return pickTool(toolsByName, ["start_end2video", "img2video"]);
        }
        if (media.mode === "reference" || media.refImages.length > 1) {
          return pickTool(toolsByName, ["reference2video", "img2video"]);
        }
        if (media.firstFrame || media.refImages.length === 1) {
          return pickTool(toolsByName, ["img2video", "reference2video"]);
        }
        return pickTool(toolsByName, ["text2video", "img2video"]);
      },
    }),
  );

  const entStatusCache = new Map();
  const ENT_STATUS_TTL_MS = 120 * 1000;

  function entCacheKey(provider) {
    return String((provider && (provider.id || provider.providerId)) || "default") + "::ent::" + resolveViduEntBase(provider);
  }

  async function viduEntFetchJson(url, reqOpts, abKey, ensureTaskEntry, timeoutMs = 30000) {
    const ac = new AbortController();
    const taskEnt = abKey && typeof ensureTaskEntry === "function" ? ensureTaskEntry(abKey) : null;
    if (taskEnt) taskEnt.controllers.add(ac);
    const t = setTimeout(() => ac.abort(new Error("Vidu 开放平台请求超时")), timeoutMs);
    try {
      const res = await fetch(url, Object.assign({}, reqOpts || {}, { signal: ac.signal }));
      const text = await res.text();
      let j = null;
      try {
        j = text ? JSON.parse(text) : null;
      } catch {}
      return { status: res.status, text, j };
    } finally {
      clearTimeout(t);
      if (taskEnt) taskEnt.controllers.delete(ac);
    }
  }

  async function entGetStatus(provider) {
    const key = normalizeViduKey(provider && provider.apiKey);
    const base = resolveViduEntBase(provider);
    if (!key) {
      return {
        ok: true,
        authMode: "token",
        loggedIn: false,
        channel: "ent_api",
        endpoint: base + "/ent/v2",
        error: "请填写 Vidu API Key（vda_ 开头）",
        models: VIDU_FALLBACK_MODELS.map((m) => m.id),
        meta: VIDU_FALLBACK_MODELS.slice(),
        modelsFromFallback: true,
      };
    }
    const ck = entCacheKey(provider);
    const forceRefresh = !!(provider && provider.refresh);
    const cached = entStatusCache.get(ck);
    if (cached && !forceRefresh && Date.now() - cached.fetchedAt < ENT_STATUS_TTL_MS) {
      return cached.st;
    }
    try {
      const got = await viduEntFetchJson(base + "/ent/v2/credits?show_detail=true", {
        method: "GET",
        headers: { Authorization: "Token " + key, Accept: "application/json" },
      });
      if (got.status === 401 || got.status === 403) {
        entStatusCache.delete(ck);
        return {
          ok: true,
          authMode: "token",
          loggedIn: false,
          channel: "ent_api",
          endpoint: base + "/ent/v2",
          error: "Vidu 开放平台 API Key（vda_）无效或区域不匹配（请核对国内/国际站）",
        };
      }
      if (got.status >= 400) {
        return {
          ok: false,
          authMode: "token",
          loggedIn: false,
          channel: "ent_api",
          endpoint: base + "/ent/v2",
          error: `Vidu 开放平台请求失败 HTTP ${got.status}：${String(got.text || "").slice(0, 200)}`,
        };
      }
      const st = {
        ok: true,
        authMode: "token",
        loggedIn: true,
        channel: "ent_api",
        endpoint: base + "/ent/v2",
        account: {
          name: "Vidu 开放平台",
          tier: /vidu\.com/i.test(base) ? "国际站" : "国内站",
        },
        credits: parseViduEntCredits(got.j),
        models: VIDU_FALLBACK_MODELS.map((m) => m.id),
        meta: VIDU_FALLBACK_MODELS.slice(),
      };
      entStatusCache.set(ck, { st, fetchedAt: Date.now() });
      return st;
    } catch (err) {
      return {
        ok: false,
        authMode: "token",
        loggedIn: false,
        channel: "ent_api",
        endpoint: base + "/ent/v2",
        error: String((err && err.message) || err),
      };
    }
  }

  async function entValidateSession(provider, apiKey) {
    const key = normalizeViduKey(apiKey !== undefined ? apiKey : provider && provider.apiKey);
    const base = resolveViduEntBase(provider);
    if (!key) return { ok: false, error: "未配置 Vidu API Key" };
    try {
      const got = await viduEntFetchJson(base + "/ent/v2/credits", {
        method: "GET",
        headers: { Authorization: "Token " + key, Accept: "application/json" },
      });
      if (got.status === 401 || got.status === 403) {
        return { ok: false, error: "Vidu 开放平台 API Key（vda_）无效或区域不匹配（请核对国内/国际站）" };
      }
      if (got.status >= 400) {
        return { ok: false, error: `HTTP ${got.status}` };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  }

  async function entListModels(provider, apiKey) {
    const key = normalizeViduKey(apiKey !== undefined ? apiKey : provider && provider.apiKey);
    const base = resolveViduEntBase(provider);
    const v = await entValidateSession(provider, key);
    if (!v.ok) return { ok: false, error: v.error || "Vidu 开放平台鉴权失败" };
    return {
      ok: true,
      models: VIDU_FALLBACK_MODELS.map((m) => m.id),
      meta: VIDU_FALLBACK_MODELS.slice(),
      endpoint: base + "/ent/v2/credits",
    };
  }

  function entFormatImage(src, helpers) {
    const raw = String(src || "").trim();
    if (!raw) return "";
    if (/^https?:\/\//i.test(raw) || /^data:/i.test(raw)) return raw;
    const abs = typeof helpers.normalizeMediaSource === "function" ? helpers.normalizeMediaSource(raw) : raw;
    if (/^https?:\/\//i.test(abs) || /^data:/i.test(abs)) return abs;
    if (typeof helpers.fileToDataUri === "function") return helpers.fileToDataUri(abs);
    return abs;
  }

  async function entCallVideo(spec, deps, helpers) {
    const provider = (spec && spec.provider) || {};
    const vo = (spec && spec.videoOpts) || {};
    const abKey = String((spec && spec.abKey) || "");
    const nodeId = String((spec && spec.nodeId) || "");
    const emitProgress =
      deps && typeof deps.emitProgress === "function"
        ? deps.emitProgress
        : deps && typeof deps.onProgress === "function"
          ? deps.onProgress
          : null;
    const rawKey = deps && typeof deps.apiKeyOf === "function" ? deps.apiKeyOf(provider) : provider.apiKey;
    const key = normalizeViduKey(rawKey || provider.apiKey);
    if (!key) throw new Error("未配置 Vidu 开放平台 API Key（vda_ 开头）");
    const base = resolveViduEntBase(provider);
    const headers = {
      Authorization: "Token " + key,
      "Content-Type": "application/json",
      Accept: "application/json",
    };
    const chosenModel = String((spec && spec.model) || VIDU_FALLBACK_MODELS[0].id).trim();
    let taskId = String((spec && spec.resumeTaskId) || "").trim();

    if (taskId) {
      if (emitProgress) {
        emitProgress({ nodeId, stage: "resume", taskId, message: "断点续联 · 接着轮询 " + taskId });
      }
    } else {
      const media = helpers.classifyVideoMedia(spec);
      let ep = "/ent/v2/text2video";
      const body = { model: chosenModel };
      const prompt = String((spec && spec.prompt) || "").trim();
      if (prompt) body.prompt = prompt;
      if (vo.duration != null && Number(vo.duration) > 0) body.duration = Math.round(Number(vo.duration));
      if (vo.resolution) body.resolution = String(vo.resolution).toLowerCase();

      if ((media.firstFrame && media.lastFrame) || media.mode === "first_last") {
        ep = "/ent/v2/start-end2video";
        body.images = [entFormatImage(media.firstFrame, helpers), entFormatImage(media.lastFrame, helpers)].filter(Boolean);
      } else if (media.mode === "reference" || (media.refImages && media.refImages.length > 1)) {
        ep = "/ent/v2/reference2video";
        body.images = (media.refImages || []).map((u) => entFormatImage(u, helpers)).filter(Boolean);
        if (vo.ratio && vo.ratio !== "adaptive") body.aspect_ratio = String(vo.ratio);
      } else if (media.firstFrame || (media.refImages && media.refImages.length === 1)) {
        ep = "/ent/v2/img2video";
        body.images = [entFormatImage(media.firstFrame || media.refImages[0], helpers)].filter(Boolean);
      } else {
        ep = "/ent/v2/text2video";
        if (vo.ratio && vo.ratio !== "adaptive") body.aspect_ratio = String(vo.ratio);
      }

      if (emitProgress) {
        emitProgress({ nodeId, stage: "submit", message: `提交 Vidu 开放平台任务（${chosenModel}）…` });
      }
      const sub = await viduEntFetchJson(
        base + ep,
        { method: "POST", headers, body: JSON.stringify(body) },
        abKey,
        helpers.ensureTaskEntry,
        60000,
      );
      if (sub.status >= 400) {
        throw new Error(
          `Vidu 开放平台提交失败 HTTP ${sub.status}：${String((sub.j && (sub.j.message || sub.j.err_code)) || sub.text || "").slice(0, 300)}`,
        );
      }
      taskId = String((sub.j && (sub.j.task_id || sub.j.id)) || "").trim();
      if (!taskId) {
        throw new Error("Vidu 开放平台提交成功但未返回 task_id");
      }
      remoteMcp.core.recordLocalTask(provider, {
        taskId,
        model: chosenModel,
        tool: ep,
        endpoint: base + ep,
        promptHead: prompt.slice(0, 120),
        status: String((sub.j && sub.j.state) || "SUBMITTED").toUpperCase(),
      });
      if (emitProgress) {
        emitProgress({ nodeId, stage: "submitted", taskId, message: "任务已提交 · " + taskId });
      }
    }

    const pollIntervalMs = Math.max(100, Number(provider.videoPollIntervalMs) || 5000);
    const startedAt = Date.now();
    const pollMaxRetries = 12;
    while (true) {
      helpers.checkAborted(abKey);
      await helpers.sleepAbortable(jitterPollMs(pollIntervalMs), abKey);

      let qRes = null;
      for (let netFails = 1; ; netFails++) {
        try {
          qRes = await viduEntFetchJson(
            `${base}/ent/v2/tasks/${encodeURIComponent(taskId)}/creations`,
            { method: "GET", headers },
            abKey,
            helpers.ensureTaskEntry,
            30000,
          );
        } catch (e) {
          if (!helpers.isTransientNetError(e) || netFails >= pollMaxRetries) throw helpers.tagTaskId(e, taskId);
          const waitSec = Math.min(30, 3 * netFails);
          if (emitProgress) {
            emitProgress({
              nodeId,
              stage: "poll",
              taskId,
              message: `查询断线，${waitSec}s 后重试（${netFails}/${pollMaxRetries}）· ${taskId}`,
            });
          }
          await helpers.sleepAbortable(jitterPollMs(waitSec * 1000), abKey);
          continue;
        }
        if (isRetryablePollStatus(qRes.status)) {
          if (netFails >= pollMaxRetries) {
            throw helpers.tagTaskId(
              new Error(`Vidu 任务查询失败 HTTP ${qRes.status}：${String(qRes.text || "").slice(0, 200)}`),
              taskId,
            );
          }
          const waitSec = Math.min(30, 3 * netFails);
          if (emitProgress) {
            emitProgress({
              nodeId,
              stage: "poll",
              taskId,
              message: `查询遇限流/波动(HTTP ${qRes.status})，${waitSec}s 后重试（${netFails}/${pollMaxRetries}）· ${taskId}`,
            });
          }
          await helpers.sleepAbortable(jitterPollMs(waitSec * 1000), abKey);
          continue;
        }
        break;
      }
      if (qRes.status >= 400) {
        throw helpers.tagTaskId(
          new Error(`Vidu 任务查询失败 HTTP ${qRes.status}：${String(qRes.text || "").slice(0, 200)}`),
          taskId,
        );
      }
      const j = qRes.j || {};
      const st = String(j.state || "").toLowerCase();
      const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
      if (emitProgress) {
        emitProgress({
          nodeId,
          stage: "poll",
          status: st.toUpperCase() || "RUNNING",
          taskId,
          elapsedSec,
          message: `生成中（${st || "processing"} · ${elapsedSec}s）…`,
        });
      }
      if (st === "failed") {
        remoteMcp.core.recordLocalTask(provider, { taskId, status: "FAILED", model: chosenModel });
        throw helpers.tagTaskId(
          new Error(`Vidu 视频生成失败：${j.err_code || j.message || "上游未返回原因"}`),
          taskId,
        );
      }
      if (st === "success") {
        const creations = Array.isArray(j.creations) ? j.creations : [];
        const vidUrl = String((creations[0] && creations[0].url) || "").trim();
        if (!vidUrl) {
          throw helpers.tagTaskId(new Error("Vidu 任务已完成但未返回视频 URL"), taskId);
        }
        return await finalizeVideoDownload(
          spec,
          deps,
          helpers,
          taskId,
          vidUrl,
          { raw: j },
          emitProgress,
          (entry) => remoteMcp.core.recordLocalTask(provider, entry),
        );
      }
    }
  }

  function entBuildPreview(spec, helpers) {
    const provider = (spec && spec.provider) || {};
    const vo = (spec && spec.videoOpts) || {};
    const media = helpers.classifyVideoMedia(spec);
    const base = resolveViduEntBase(provider);
    const ep =
      (media.firstFrame && media.lastFrame) || media.mode === "first_last"
        ? "/ent/v2/start-end2video"
        : media.mode === "reference" || (media.refImages && media.refImages.length > 1)
          ? "/ent/v2/reference2video"
          : media.firstFrame || (media.refImages && media.refImages.length === 1)
            ? "/ent/v2/img2video"
            : "/ent/v2/text2video";
    return {
      ok: true,
      request: {
        method: "POST",
        url: base + ep,
        pollTemplate: `GET ${base}/ent/v2/tasks/{task_id}/creations`,
        headers: {
          Authorization: "Token <Vidu vda_ API Key>",
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        multipart: null,
        body: {
          model: String((spec && spec.model) || VIDU_FALLBACK_MODELS[0].id),
          prompt: String((spec && spec.prompt) || ""),
          duration: vo.duration,
          resolution: vo.resolution,
          aspect_ratio: vo.ratio,
        },
      },
    };
  }

  return {
    providerType: "video_vidu_mcp",
    core: remoteMcp.core,
    async getStatus(provider) {
      if (isViduEntProvider(provider)) return await entGetStatus(provider);
      const st = await remoteMcp.getStatus(provider);
      if (st && st.error) st.error = viduMcpAuthHintMessage(st.error);
      return st;
    },
    async login(params) {
      if (isViduEntProvider(params)) {
        return await entGetStatus(Object.assign({}, params, { refresh: true }));
      }
      return await remoteMcp.login(params);
    },
    cancelLogin: remoteMcp.cancelLogin,
    async logout(params) {
      entStatusCache.delete(entCacheKey(params));
      return await remoteMcp.logout(params);
    },
    async validateSession(provider, apiKey) {
      if (isViduEntProvider(provider, apiKey)) return await entValidateSession(provider, apiKey);
      const res = await remoteMcp.validateSession(
        Object.assign({}, provider, apiKey ? { apiKey } : {}),
      );
      if (res && !res.ok && res.error) res.error = viduMcpAuthHintMessage(res.error);
      return res;
    },
    async listModels(provider, apiKey) {
      if (isViduEntProvider(provider, apiKey)) return await entListModels(provider, apiKey);
      try {
        return await remoteMcp.listModels(provider, apiKey);
      } catch (err) {
        throw new Error(viduMcpAuthHintMessage(err));
      }
    },
    async listTasks(provider, opts) {
      if (isViduEntProvider(provider)) {
        const rawList = remoteMcp.core.listLocalTasks(provider);
        const o = opts || {};
        const pageNo = Math.max(1, Math.round(Number(o.pageNo) || 1));
        const pageSize = Math.min(50, Math.max(1, Math.round(Number(o.pageSize) || 20)));
        const start = (pageNo - 1) * pageSize;
        return {
          ok: true,
          tasks: rawList.slice(start, start + pageSize),
          total: rawList.length,
          pageNo,
          pageSize,
          totalPage: Math.max(1, Math.ceil(rawList.length / pageSize)),
          endpoint: resolveViduEntBase(provider) + "/ent/v2",
        };
      }
      return await remoteMcp.listTasks(provider, opts);
    },
    async callVideo(spec, deps, helpers) {
      const provider = (spec && spec.provider) || {};
      const key = deps && typeof deps.apiKeyOf === "function" ? deps.apiKeyOf(provider) : provider.apiKey;
      if (isViduEntProvider(provider, key || provider.apiKey)) {
        return await entCallVideo(spec, deps, helpers);
      }
      return await remoteMcp.callVideo(spec, deps, helpers);
    },
    callImage: remoteMcp.callImage,
    buildPreview(spec, helpers) {
      const provider = (spec && spec.provider) || {};
      if (isViduEntProvider(provider)) return entBuildPreview(spec, helpers);
      return remoteMcp.buildPreview(spec, helpers);
    },
    buildImagePreview: remoteMcp.buildImagePreview,
  };
}

/* ═══════════════════ 统一平台 Hub 工厂 ═══════════════════ */

function createAigcMcpHub(opts) {
  const o = opts || {};
  const cloudCliHub = o.cloudCliHub || require("./cloud-cli-platforms.js").createCloudCliHub({
    dataDir: o.dataDir,
    openExternal: o.openExternal,
    onWarn: o.onWarn,
  });
  const common = {
    dataDir: o.dataDir,
    openExternal: o.openExternal,
    onWarn: o.onWarn,
    cloudCliHub,
  };

  const libtv = buildGenericMcpVideoAdapter(
    Object.assign({}, common, {
      label: "LibTV（哩布哩布）",
      providerType: "video_libtv_mcp",
      authMode: "oauth21",
      authFileName: "libtv-mcp-auth.json",
      keyFileName: "libtv-mcp-auth.key",
      tasksFileName: "libtv-mcp-tasks.json",
      defaultScopes: [
        "libtv:account:read",
        "libtv:project:read",
        "libtv:project:write",
        "libtv:media:write",
        "libtv:task:write",
        "libtv:export:write",
      ],
      channels: LIBTV_MCP_CHANNELS,
      defaultBaseUrl: LIBTV_MCP_DEFAULT_BASE_URL,
      fallbackModels: LIBTV_FALLBACK_MODELS,
      submitTools: ["generate_video", "generation_submit"],
      queryTools: ["task_status", "get_task", "query_task", "read_project"],
      accountTool: ["doctor", "account_user", "account_info", "user_info", "whoami", "get_balance"],
      modelListTool: ["search_models", "list_models", "get_models"],
      imageAutoModel: "libtv-image-auto",
      creditUnit: "积分",
      authHeaderHint: "Bearer <LibTV OAuth 2.1 Token (Encrypted)>",
    }),
  );

  const runninghub = buildGenericMcpVideoAdapter(
    Object.assign({}, common, {
      label: "RunningHub（rhTV）",
      providerType: "video_runninghub_mcp",
      authMode: "oauth21_or_bearer",
      authFileName: "runninghub-mcp-auth.json",
      keyFileName: "runninghub-mcp-auth.key",
      tasksFileName: "runninghub-mcp-tasks.json",
      defaultScopes: ["canvas:read", "canvas:edit", "canvas:create", "canvas:run", "canvas:cancel"],
      channels: RUNNINGHUB_MCP_CHANNELS,
      defaultBaseUrl: RUNNINGHUB_MCP_DEFAULT_BASE_URL,
      fallbackModels: RUNNINGHUB_FALLBACK_MODELS,
      submitTools: ["generate_video", "submit_task", "create_video", "rh_run_node"],
      queryTools: ["query_task", "get_task", "task_status", "rh_get_node"],
      accountTool: [
        "canvas_account",
        "account_info",
        "get_account",
        "user_info",
        "get_wallet",
        "wallet_info",
        "account_status",
        "get_balance",
        "whoami",
      ],
      modelListTool: ["canvas_model_search", "list_models", "get_models"],
      imageAutoModel: "rhtv-image-auto",
      creditUnit: "RH币",
      authHeaderHint: "Bearer <RunningHub OAuth Token or API Key>",
    }),
  );

  const vidu = buildViduAdapter(common);

  const jimeng = buildJimengAdapter(common);

  const tapnow = buildGenericMcpVideoAdapter(
    Object.assign({}, common, {
      label: "TapNow",
      providerType: "video_tapnow_mcp",
      authMode: "oauth21",
      authFileName: "tapnow-mcp-auth.json",
      keyFileName: "tapnow-mcp-auth.key",
      tasksFileName: "tapnow-mcp-tasks.json",
      defaultScopes: ["mcp.tools.invoke", "mcp.tools.read"],
      channels: TAPNOW_MCP_CHANNELS,
      defaultBaseUrl: TAPNOW_MCP_DEFAULT_BASE_URL,
      fallbackModels: TAPNOW_FALLBACK_MODELS,
      omitAutoModel: true,
      submitTools: [
        "generate_video",
        "create_video",
        "video_generation",
        "text_to_video",
        "image_to_video",
        "submit_video",
        "video_gen",
        "create_task",
      ],
      queryTools: [
        "get_task",
        "query_task",
        "task_status",
        "check_task",
        "get_generation",
        "poll_task",
        "get_job",
      ],
      accountTool: [
        "account_info",
        "get_account",
        "get_balance",
        "tapies_balance",
        "get_tapies",
        "tapies",
        "account_status",
        "user_info",
        "whoami",
        "me",
        "credits",
      ],
      modelListTool: ["list_models", "get_models", "search_models", "list_video_models", "models"],
      imageAutoModel: "tapnow-image-auto",
      creditUnit: "Tapies",
      authHeaderHint: "Bearer <TapNow OAuth 2.1 Token (Encrypted)>",
    }),
  );

  const updream = buildUpdreamAdapter(common);

  const bailianCli = cloudCliHub.getVideoAdapter("video_bailian_mcp");
  const minimaxCli = cloudCliHub.getVideoAdapter("video_minimax_mcp");

  const byType = {
    video_bailian_mcp: bailianCli,
    video_minimax_mcp: minimaxCli,
    video_libtv_mcp: libtv,
    video_runninghub_mcp: runninghub,
    video_vidu_mcp: vidu,
    video_jimeng_mcp: jimeng,
    video_tapnow_mcp: tapnow,
    video_updream_mcp: updream,
  };

  function get(providerOrType) {
    const t =
      typeof providerOrType === "string"
        ? providerOrType
        : String((providerOrType && providerOrType.type) || "");
    return byType[t] || null;
  }

  return { libtv, runninghub, vidu, jimeng, tapnow, updream, get };
}

module.exports = {
  LIBTV_MCP_CHANNELS,
  LIBTV_MCP_DEFAULT_CHANNEL,
  LIBTV_MCP_DEFAULT_BASE_URL,
  RUNNINGHUB_MCP_CHANNELS,
  RUNNINGHUB_MCP_DEFAULT_CHANNEL,
  RUNNINGHUB_MCP_DEFAULT_BASE_URL,
  VIDU_MCP_CHANNELS,
  VIDU_MCP_DEFAULT_CHANNEL,
  VIDU_MCP_DEFAULT_BASE_URL,
  JIMENG_CHANNELS,
  JIMENG_DEFAULT_CHANNEL,
  JIMENG_DEFAULT_BASE_URL,
  TAPNOW_MCP_CHANNELS,
  TAPNOW_MCP_DEFAULT_CHANNEL,
  TAPNOW_MCP_DEFAULT_BASE_URL,
  UPDREAM_CLI_WIN_URL,
  UPDREAM_CLI_DOC_URL,
  UPDREAM_API_KEY_URL,
  UPDREAM_CHANNELS,
  UPDREAM_DEFAULT_CHANNEL,
  UPDREAM_DEFAULT_BASE_URL,
  CHANNEL_CUSTOM,
  LIBTV_FALLBACK_MODELS,
  RUNNINGHUB_FALLBACK_MODELS,
  VIDU_FALLBACK_MODELS,
  JIMENG_ARK_FALLBACK_MODELS,
  JIMENG_CLI_FALLBACK_MODELS,
  TAPNOW_FALLBACK_MODELS,
  UPDREAM_FALLBACK_MODELS,
  findDreaminaCliBinary,
  findUpdreamCliBinary,
  extractStructuredCredits,
  parseSha256Sums,
  downloadFileWithSha256,
  createAigcMcpHub,
};
