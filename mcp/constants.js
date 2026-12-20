"use strict";
/* mcp/constants.js — MCP 服务端公共常量与纯函数工具 */

const crypto = require("crypto");

const SSE_HEARTBEAT_MS = 15000;
const PROTOCOL_VERSION = "2025-06-18";
const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const SERVER_NAME = "mtnode";
const SERVER_VERSION = "1.0.0";
const TOOL_TIMEOUT_MS = 15 * 60 * 1000;
const JOB_WAIT_MS = TOOL_TIMEOUT_MS;
const HANDOFF_WAIT_MS = 30 * 60 * 1000;
const JOB_HARD_MS = 6 * 60 * 60 * 1000;
const JOBS_MAX = 50;
const AUDIT_KEEP_DAYS = 7;
const BODY_LIMIT = 32 * 1024 * 1024;
const TOOL_SURFACE_SLIM = "slim";
const TOOL_SURFACE_FULL = "full";
const SESSIONS_MAX = 200;
const GET_CACHE_MAX_SESSIONS = 100;
const ROUTE_KEYS = { canvas: true, baseHash: true };

const EXCLUDED_TOOLS = Object.freeze([
  {
    prefix: "browser_",
    reason: "会话自己的浏览器控制面（13 个工具）本轮不开给第三方客户端。",
  },
]);

const FULL_GUIDE = [
  "MTNode 桌面端（本机）的 MCP 服务端。工具名一律以 mtnode_ 开头。",
  "快速读写画布：先用 mtnode_canvas_list 找/建/切换画布；用 mtnode_canvas_get（默认 view:\"index\" 纯节点索引 + contentHash）按 ids/kinds/query/scope/offset+limit 精准取数；用 mtnode_canvas_edit（带 baseHash）批量 create/upsert/update(支持 appendText/replaceText)/connect/arrange/focus，回执含新 contentHash，可直接链式编辑。",
  "工作流硬规则（仅搭复杂自动化流时需要）见资源 mtnode://skill/mtnode-canvas-edit-rules。",
  "按需能力：mtnode_generate（出图/音视频）、mtnode_run（跑节点/整图）、mtnode_vision（识图）、mtnode_assets（素材库/截图）、mtnode_db/mtnode_facts/mtnode_manifest、mtnode_media（探针/转写/抽帧）。",
].join("\n");

const INSTRUCTIONS = [
  "MTNode 桌面端本机 MCP 服务端。默认暴露 5 个高频工具：",
  "① 画布直读直写（低消耗、所见即所得）：mtnode_canvas_list（列/建/开/居中画布）、mtnode_canvas_get（默认 view:\"index\" 轻量索引 + contentHash；支持 ids/kinds/query/group/scope/offset+limit 与 view:\"layout\"|\"config\"|\"full\"）、mtnode_canvas_edit（带 baseHash，支持 create/upsert/update(appendText/replaceText)/connect/arrange/focus，回执只回紧凑 diff + 新 contentHash）。",
  "② 复杂整包任务交接：mtnode_agent（需 task + projectFolder，由 MTNode 内置 Agent 调全部本地技能与后端完成）。",
  "③ 其余能力按需发现：mtnode_catalog（默认 brief 列全部 19 工具；传 tool:\"...\" 查单个工具参数，或 detail:\"full\" 展开）。",
].join("\n");

function nowIso() {
  return new Date().toISOString();
}

function randHex(n) {
  return crypto.randomBytes(Math.ceil(n / 2)).toString("hex").slice(0, n);
}

function safeJson(v, limit) {
  let s;
  try {
    s = JSON.stringify(v);
  } catch {
    s = String(v);
  }
  if (typeof s !== "string") s = String(s);
  return limit && s.length > limit ? s.slice(0, limit) + "…" : s;
}

function oneLine(s, limit) {
  const t = String(s == null ? "" : s)
    .replace(/\s+/g, " ")
    .trim();
  return limit && t.length > limit ? t.slice(0, limit) + "…" : t;
}

function mcpFail(code, message, data) {
  const e = new Error(message);
  e.code = code;
  if (data !== undefined) e.data = data;
  return e;
}

/** 轻量 schema 校验：返回 [ok, message]。 */
function checkArgs(schema, args) {
  if (!schema || !schema.properties) return [true, ""];
  const a = args && typeof args === "object" && !Array.isArray(args) ? args : {};
  const requirement = Array.isArray(schema.required) ? schema.required : [];
  for (const key of requirement) {
    const v = a[key];
    if (v === undefined || v === null || v === "") {
      return [false, `缺少必填参数：${key}`];
    }
  }
  for (const [key, spec] of Object.entries(schema.properties)) {
    const v = a[key];
    if (v === undefined || v === null) continue;
    const want = spec && spec.type;
    if (!want) continue;
    const got = Array.isArray(v) ? "array" : typeof v;
    const okType =
      want === "array"
        ? got === "array"
        : want === "object"
          ? got === "object" && !Array.isArray(v)
          : want === "number"
            ? got === "number" || (typeof v === "string" && v.trim() !== "" && !isNaN(Number(v)))
            : want === "boolean"
              ? got === "boolean"
              : want === "string"
                ? got === "string" || got === "number" || got === "boolean"
                : true;
    if (!okType) return [false, `参数 ${key} 需要 ${want}，收到 ${got}`];
  }
  return [true, ""];
}

/** 带清理的超时包装器（杜绝 Promise.race 遗留悬空定时器）。 */
function withTimeout(promise, ms, onTimeout) {
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(typeof onTimeout === "function" ? onTimeout() : new Error("timeout"));
    }, ms);
    if (timer && typeof timer.unref === "function") timer.unref();
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function splitRoute(args) {
  const rest = {};
  const route = {};
  for (const [k, v] of Object.entries(args && typeof args === "object" ? args : {})) {
    if (ROUTE_KEYS[k]) route[k] = v;
    else rest[k] = v;
  }
  return { rest, route };
}

function canvasRef(result) {
  try {
    const wf = result && result.workflow;
    if (wf && typeof wf === "object") return String(wf.id || wf.name || "");
    if (typeof wf === "string") return wf;
  } catch {
    /* 回执形状变了也只是审计少一个字段 */
  }
  return "";
}

function quoteForDisplay(p) {
  const s = String(p || "");
  return /\s/.test(s) ? '"' + s + '"' : s;
}

module.exports = {
  SSE_HEARTBEAT_MS,
  PROTOCOL_VERSION,
  SUPPORTED_PROTOCOL_VERSIONS,
  SERVER_NAME,
  SERVER_VERSION,
  TOOL_TIMEOUT_MS,
  JOB_WAIT_MS,
  HANDOFF_WAIT_MS,
  JOB_HARD_MS,
  JOBS_MAX,
  AUDIT_KEEP_DAYS,
  BODY_LIMIT,
  TOOL_SURFACE_SLIM,
  TOOL_SURFACE_FULL,
  SESSIONS_MAX,
  GET_CACHE_MAX_SESSIONS,
  ROUTE_KEYS,
  EXCLUDED_TOOLS,
  FULL_GUIDE,
  INSTRUCTIONS,
  nowIso,
  randHex,
  safeJson,
  oneLine,
  mcpFail,
  checkArgs,
  withTimeout,
  splitRoute,
  canvasRef,
  quoteForDisplay,
};
