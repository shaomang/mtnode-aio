/**
 * MTNode MCP 服务端（主进程 · 零依赖入口门面）
 *
 * 子模块分工（mcp/）：
 *   constants.js — 协议常量、工具提示词与通用纯函数（含 withTimeout）
 *   audit.js     — 非阻塞异步串行审计日志（按天轮转 + 内存环形缓冲即时可读）
 *   jobs.js      — 异步作业表（mtnode_generate / mtnode_run）
 *   handoff.js   — 交接编排器（mtnode_agent）
 *   sse.js       — 会话实时流与工具面通知流（SSE）
 *   http.js      — HTTP 路由、鉴权与 JSON-RPC 分发外壳
 */
"use strict";

const fs = require("fs");
const path = require("path");
const http = require("http");
const crypto = require("crypto");

const codec = require("./mcp-canvas-codec.js");
const PROMPT_BUILDERS = require("./mcp-prompts.js");
const { SESSION_TOOLS, SESSION_TOOL_BY_NAME } = require("./session-tools.js");
const CONTRACT = JSON.parse(
  fs.readFileSync(path.join(__dirname, "mcp-tools.json"), "utf8"),
);

const {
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
} = require("./mcp/constants.js");
const { createAuditStore } = require("./mcp/audit.js");
const { createJobManager } = require("./mcp/jobs.js");
const { createHandoffManager } = require("./mcp/handoff.js");
const { createSseHub } = require("./mcp/sse.js");
const { createHttpRouter, sendJson } = require("./mcp/http.js");

const TOOL_OPS = {
  mtnode_canvas_list: { op: "canvasManage", family: "canvas", write: false },
  mtnode_canvas_get: { op: "canvasRead", family: "canvas", write: false },
  mtnode_canvas_edit: { op: "edit", family: "canvas", write: true },
  mtnode_app: { op: "app", family: "canvas", write: true },
  mtnode_vision: { op: "vision", family: "canvas", write: false },
  mtnode_db: { op: "db", family: "db", write: true },
  mtnode_manifest: { op: "manifest", family: "manifest", write: true },
  mtnode_director: { op: "director", family: "director", write: true },
  mtnode_research: { op: "research", family: "research", write: true },
  mtnode_facts: { op: "facts", family: "facts", write: true },
  mtnode_assets: { op: "asset", family: "asset", write: true },
  mtnode_screenshot: { op: "shot", family: "shot", write: true },
  mtnode_gui: { op: "gui", family: "gui", local: true, write: true },
  mtnode_dev: { op: "dev", family: "dev", local: true, write: true },
  mtnode_agent: { op: "agent", family: "agent", write: true, job: true },
  mtnode_catalog: { op: "catalog", family: "catalog", write: false, local: true },
  mtnode_generate: { op: "gen", family: "gen", write: true, local: true, job: true },
  mtnode_run: { op: "run", family: "run", write: true, job: true },
  mtnode_tools: { op: "tool", family: "tool", write: false },
  mtnode_session: { op: "sessionTask", family: "sessionTask", write: true },
  mtnode_media: { op: "media", family: "media", local: true, write: false },
};

const HANDOFF_TOOLS = codec.SLIM_TOOLS;
const SELF_LOOP_TOOLS = ["mtnode_generate", "mtnode_run", "mtnode_tools", "mtnode_session"];
const SELF_LOOP_NAME = "mtnode-self";

/* ── 预计算工具索引与精简/全量工具表（避免每次 tools/list / tools/call 重复排序与压缩） ── */
const CONTRACT_TOOLS = Array.isArray(CONTRACT.tools) ? CONTRACT.tools : [];
const TOOL_BY_NAME = new Map(CONTRACT_TOOLS.map((t) => [t.name, t]));
const ALL_TOOLS_SORTED = CONTRACT_TOOLS.slice().sort((a, b) => {
  const ia = HANDOFF_TOOLS.indexOf(a.name);
  const ib = HANDOFF_TOOLS.indexOf(b.name);
  return (ia >= 0 ? ia : HANDOFF_TOOLS.length) - (ib >= 0 ? ib : HANDOFF_TOOLS.length);
});
const COMPACT_TOOLS_ALL = ALL_TOOLS_SORTED.map((t) =>
  Object.assign(codec.compactToolDef(t), {
    annotations: {
      readOnlyHint: !(TOOL_OPS[t.name] && TOOL_OPS[t.name].write),
      destructiveHint: t.name === "mtnode_canvas_edit" || t.name === "mtnode_app",
      openWorldHint: false,
    },
  }),
);
const COMPACT_TOOLS_SLIM = COMPACT_TOOLS_ALL.filter((t) => HANDOFF_TOOLS.indexOf(t.name) >= 0);

const writeQueues = new Map();

function createMcpHost(o) {
  const dataDir = o.dataDir;
  const appRoot = o.appRoot;
  const resourcesDir = o.resourcesDir || o.appRoot;
  const packaged = !!o.packaged;
  const sendToRenderer = o.sendToRenderer;
  const guiRun = typeof o.gui === "function" ? o.gui : null;
  const devRun = typeof o.dev === "function" ? o.dev : null;
  const media = o.media && typeof o.media.run === "function" ? o.media : null;
  const mediaRead = typeof o.mediaRead === "function" ? o.mediaRead : null;
  const directorRead = typeof o.directorRead === "function" ? o.directorRead : null;
  const sessionBridge = o.sessionBridge || null;
  const sessionGate = typeof o.sessionGate === "function" ? o.sessionGate : null;
  const log = typeof o.log === "function" ? o.log : () => {};
  const applySelfLoop = typeof o.selfLoop === "function" ? o.selfLoop : null;

  const statePath = path.join(dataDir, "mcp-server.json");
  const auditDir = path.join(dataDir, "mcp-audit");

  let state = null;
  let server = null;
  let port = 0;
  let startedAt = 0;
  const pending = new Map();
  const canvasHashes = new Map();
  const sessionGetCache = new Map();
  const sessions = new Map();
  const expandedScopes = new Set();
  let expandedAt = 0;
  let capture = [];
  let calls = 0;
  let lastError = "";

  const auditStore = createAuditStore({
    auditDir,
    keepDays: AUDIT_KEEP_DAYS,
    onError: (msg) => {
      lastError = msg;
    },
  });

  /* ── 状态文件 ─────────────────────────────────────────────────────────── */

  function defaultState() {
    return {
      enabled: true,
      token: randHex(48),
      clientId: "",
      createdAt: nowIso(),
      capture: false,
      port: 0,
      selfLoop: true,
      toolSurface: TOOL_SURFACE_SLIM,
    };
  }

  function loadState() {
    try {
      const j = JSON.parse(fs.readFileSync(statePath, "utf8"));
      if (j && typeof j === "object") {
        state = Object.assign(defaultState(), j);
        if (!state.token || String(state.token).length < 24) state.token = randHex(48);
        return;
      }
    } catch {}
    state = defaultState();
    saveState();
  }

  function saveState() {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      const tmp = statePath + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
      fs.renameSync(tmp, statePath);
    } catch (e) {
      lastError = "写入 mcp-server.json 失败：" + ((e && e.message) || e);
      log("[mcp] " + lastError);
    }
  }

  function loadStateIfNeeded() {
    if (!state) loadState();
  }

  /* ── 渲染层调用 ───────────────────────────────────────────────────────── */

  function callRenderer(op, params, meta) {
    const id = meta.sessionId + ":" + randHex(10);
    const waitMs = Number(meta.timeoutMs) > 0 ? Number(meta.timeoutMs) : TOOL_TIMEOUT_MS;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error("渲染层未回执（超时 " + Math.round(waitMs / 1000) + "s）：" + op));
      }, waitMs);
      if (timer && typeof timer.unref === "function") timer.unref();
      pending.set(id, { resolve, reject, timer, meta });
      try {
        sendToRenderer({
          id,
          sessionId: meta.sessionId,
          clientId: meta.clientId,
          op,
          params: params || {},
          write: !!meta.write,
          timeoutMs: waitMs,
        });
      } catch (e) {
        clearTimeout(timer);
        pending.delete(id);
        reject(new Error("推帧给渲染层失败：" + ((e && e.message) || e)));
      }
    });
  }

  function settle(frame) {
    const id = frame && frame.id;
    const p = id ? pending.get(id) : null;
    if (!p) return { ok: false, error: "这条调用已失效（超时或已回执）" };
    pending.delete(id);
    clearTimeout(p.timer);
    if (frame.error) p.reject(new Error(String(frame.error)));
    else p.resolve(frame.result === undefined ? null : frame.result);
    return { ok: true };
  }

  /* ── 能力表与会话闸门 ─────────────────────────────────────────────────── */

  function scopeKeys(ctx) {
    const out = [];
    if (ctx && ctx.sessionId) out.push("s:" + ctx.sessionId);
    if (ctx && ctx.clientId) out.push("c:" + ctx.clientId);
    return out;
  }

  function isExpanded(ctx) {
    if (ctx && ctx.surfaceFull) return true;
    return scopeKeys(ctx).some((k) => expandedScopes.has(k));
  }

  function markExpanded(ctx) {
    for (const k of scopeKeys(ctx)) expandedScopes.add(k);
    expandedAt = Date.now();
    if (expandedScopes.size > 200) {
      const keep = [...expandedScopes].slice(-100);
      expandedScopes.clear();
      for (const k of keep) expandedScopes.add(k);
    }
  }

  function surfaceWanted() {
    return state && state.toolSurface === TOOL_SURFACE_FULL ? TOOL_SURFACE_FULL : TOOL_SURFACE_SLIM;
  }

  function toolList(ctx) {
    const slim = surfaceWanted() === TOOL_SURFACE_SLIM && !isExpanded(ctx);
    return slim ? COMPACT_TOOLS_SLIM : COMPACT_TOOLS_ALL;
  }

  function resourceList() {
    const out = { resources: [], resourceTemplates: [] };
    out.resources.push({
      uri: "mtnode://guide/agent-handoff",
      name: "agent-handoff",
      title: "把活交给 MTNode 的 agent（交接入口 + 底层工具面 + 规范）",
      description: "mtnode_agent / mtnode_catalog 的用法、底层工具的分组与硬规则摘要。",
      mimeType: "text/markdown",
    });
    for (const r of CONTRACT.resources || []) {
      if (r.uri) {
        out.resources.push({
          uri: r.uri,
          name: r.name,
          title: r.title,
          description: r.description,
          mimeType: r.mimeType,
        });
      } else if (r.uriTemplate) {
        out.resourceTemplates.push({
          uriTemplate: r.uriTemplate,
          name: r.name,
          title: r.title,
          description: r.description,
          mimeType: r.mimeType,
        });
      }
    }
    return out;
  }

  function promptList() {
    return (CONTRACT.prompts || []).map((p) => ({
      name: p.name,
      title: p.title,
      description: p.description,
      arguments: p.arguments || [],
    }));
  }

  function promptGet(name, args) {
    const spec = (CONTRACT.prompts || []).find((p) => p.name === name);
    if (!spec) throw mcpFail(-32602, "未知提示词：" + name);
    const builder = PROMPT_BUILDERS[spec.builder];
    if (typeof builder !== "function") throw mcpFail(-32603, "提示词构造器缺失：" + spec.builder);
    const text = builder(args || {});
    return {
      description: spec.description,
      messages: [{ role: "user", content: { type: "text", text } }],
    };
  }

  function sessionBridgeOf(opName) {
    if (!sessionBridge) {
      throw mcpFail(
        -32603,
        "会话桥不可用：" + opName + " 需要主进程注入 session-bridge.js（见 main.js 的 createMcpHost）",
      );
    }
    return sessionBridge;
  }

  function assertSessionAllowed() {
    if (!sessionGate) return;
    let g = null;
    try {
      g = sessionGate() || {};
    } catch {
      g = { allowed: true };
    }
    if (g.allowed === false) throw mcpFail(-32001, g.reason || "远程接管已关闭");
  }

  function watchInRenderer(sessionId, on) {
    try {
      callRenderer("sessionWatch", { sessionId, on: !!on }, {
        sessionId: "sse:" + sessionId,
        clientId: "paseo-bridge",
        write: true,
      }).catch(() => {});
    } catch {}
  }

  /* ── 子系统装配（jobs / sse / handoff） ───────────────────────────────── */

  const jobs = createJobManager({
    log,
    media,
    callRenderer,
    jobWaitMs: JOB_WAIT_MS,
    jobHardMs: JOB_HARD_MS,
    jobsMax: JOBS_MAX,
  });

  const sseHub = createSseHub({
    sessionBridge,
    assertSessionAllowed,
    watchInRenderer,
    sendJson,
    log,
    heartbeatMs: SSE_HEARTBEAT_MS,
    getStateClientId: () => (state && state.clientId) || "",
    scopeKeys,
  });

  const handoff = createHandoffManager({
    jobs,
    sessionBridge,
    callRenderer,
    watchInRenderer,
    log,
    handoffWaitMs: HANDOFF_WAIT_MS,
    toolTimeoutMs: TOOL_TIMEOUT_MS,
    jobHardMs: JOB_HARD_MS,
  });

  /* ── catalogCall ──────────────────────────────────────────────────────── */

  function catalogCall(params, ctx) {
    const p = params || {};
    const all = ALL_TOOLS_SORTED;
    const useRaw = p.raw === true;
    const formatTool = (t, raw) =>
      raw
        ? { name: t.name, family: t.family, description: t.description, inputSchema: t.inputSchema || {} }
        : Object.assign({ family: t.family }, codec.compactToolDef(t));

    const wantTool = String(p.tool || "").trim();
    const wantTools = Array.isArray(p.tools) ? p.tools.map((x) => String(x || "").trim()).filter(Boolean) : [];
    const wantFamily = String(p.family || "").trim();
    if (wantTool || wantTools.length || wantFamily) {
      const wantSet = new Set(wantTool ? [wantTool].concat(wantTools) : wantTools);
      const matched = all.filter(
        (t) => (wantSet.size && wantSet.has(t.name)) || (wantFamily && t.family === wantFamily),
      );
      const rawLookup = useRaw || wantSet.size > 0;
      return {
        ok: true,
        count: matched.length,
        tools: matched.map((t) => formatTool(t, rawLookup)),
      };
    }

    const brief = String(p.detail || "brief") === "brief";
    if (brief) {
      return {
        ok: true,
        surface: surfaceWanted(),
        expanded: isExpanded(ctx),
        count: all.length,
        tools: all.map((t) => ({
          name: t.name,
          family: t.family,
          summary: oneLine(codec.compactToolDef(t).description, 120),
        })),
        hint: '传 tool:"<name>" 或 family:"..." 查单个工具完整参数；传 detail:"full" 展开全部工具面。',
      };
    }

    markExpanded(ctx);
    const pushed = sseHub.notifyToolsChanged(ctx);
    const tools = all.map((t) => formatTool(t, useRaw));
    const r = resourceList();
    return {
      ok: true,
      surface: TOOL_SURFACE_FULL,
      expanded: true,
      count: tools.length,
      tools,
      resources: r.resources,
      resourceTemplates: r.resourceTemplates,
      prompts: promptList(),
      guide: ["# MTNode 完整工具面", "", FULL_GUIDE].join("\n"),
      notifications: pushed,
      note:
        "已展开：本连接后续 tools/list 回完整工具面" +
        (pushed ? "（已推 tools/list_changed）" : "（客户端没接通知流，按上面的清单直接 tools/call 也行）") +
        "。换连接或重启 MTNode 回到精简档。",
    };
  }

  /* ── 工具调用与画布级写串行队列 ───────────────────────────────────────── */

  async function toolCall(name, args, ctx) {
    const auditBase = {
      session: ctx.sessionId,
      client: ctx.clientId || (state && state.clientId) || "",
      method: "tools/call",
      tool: String(name || ""),
      args: safeJson(args, 200),
    };
    const t0 = Date.now();
    const sesSpec = SESSION_TOOL_BY_NAME[name] || null;
    const spec = sesSpec || TOOL_BY_NAME.get(name) || null;
    if (!spec) {
      const ex = EXCLUDED_TOOLS.find((x) => String(name).startsWith(x.prefix));
      const msg = ex ? `本轮不导出 ${name}：${ex.reason}` : `未知工具：${name}`;
      auditStore.record(Object.assign({}, auditBase, { ok: false, ms: Date.now() - t0, error: msg }));
      throw mcpFail(-32601, msg);
    }
    const op = TOOL_OPS[name] || (sesSpec ? {
      op: sesSpec.op,
      family: "session",
      write: !!sesSpec.write,
      local: true,
      session: true,
    } : null);
    if (!op) {
      const msg = `工具 ${name} 没有接线（TOOL_OPS 缺条目）`;
      auditStore.record(Object.assign({}, auditBase, { ok: false, ms: Date.now() - t0, error: msg }));
      throw mcpFail(-32603, msg);
    }
    const schemaForCheck = sesSpec ? spec.inputSchema : codec.mcpSchemaOf(spec);
    const [ok, why] = checkArgs(schemaForCheck, args);
    if (!ok) {
      auditStore.record(Object.assign({}, auditBase, { ok: false, ms: Date.now() - t0, error: why }));
      throw mcpFail(-32602, why);
    }

    const { rest, route } = splitRoute(args);
    const target = String(route.canvas || "").trim();
    const baseHash = String(route.baseHash || "").trim();
    const meta = { sessionId: ctx.sessionId, clientId: ctx.clientId, write: op.write };
    auditBase.canvas = target;
    auditBase.args = safeJson(rest, 200);

    const sessionKey = ctx.sessionId || "default";
    const clearGetCache = () => {
      sessionGetCache.clear();
    };

    const run = async () => {
      const params = Object.assign({}, rest);
      if (op.session) return sessionToolCall(sesSpec, params, ctx);
      if (op.family === "agent") return handoff.agentCall(params, meta);
      if (op.family === "catalog") return catalogCall(params, ctx);
      if (op.family === "canvas") {
        if (target) params.canvas = target;
        if (op.write && baseHash) params.baseHash = baseHash;
      }
      if (op.job) {
        if (op.family === "run") clearGetCache();
        if (target) params.canvas = target;
        if (baseHash) params.baseHash = baseHash;
        return jobs.call(op, name, params, meta);
      }
      if (op.family === "director") {
        const dirMeta = Object.assign({}, meta, { timeoutMs: 600000 });
        return callRenderer(op.op, params, dirMeta);
      }
      if (op.family === "research") {
        const act = String(params.action || "");
        const heavy = act === "render_remotion_video" || act === "export_document" || act === "parse_document";
        const rsMeta = heavy ? Object.assign({}, meta, { timeoutMs: 600000 }) : meta;
        return callRenderer(op.op, params, rsMeta);
      }
      if (op.family === "tool") {
        if (target) params.canvas = target;
        return callRenderer(op.op, params, meta);
      }
      if (op.family === "sessionTask") return callRenderer(op.op, params, meta);
      if (op.local) {
        const isDev = op.family === "dev";
        const isMedia = op.family === "media";
        const runner = isDev ? devRun : isMedia ? mediaRead : guiRun;
        if (isDev && !runner) throw mcpFail(-32603, "开发调试执行器不可用（主进程没有注入 dev-agent）");
        if (isMedia && !runner) throw mcpFail(-32603, "媒体读取执行器不可用（主进程没有注入 mcpMediaRead）");
        if (!runner) throw mcpFail(-32603, "GUI 执行器不可用（主进程没有注入 mcp-gui-agent）");
        const action = String(params.action || "").trim();
        if (!action) {
          throw mcpFail(-32602, isDev ? "mtnode_dev 需要 action" : isMedia ? "mtnode_media 需要 action" : "mtnode_gui 需要 action");
        }
        const actionLabel = isDev ? "调试" : isMedia ? "媒体" : "GUI";
        const started = Date.now();
        const result = await withTimeout(
          runner(action, params),
          TOOL_TIMEOUT_MS,
          () => new Error(actionLabel + "动作超时（" + Math.round(TOOL_TIMEOUT_MS / 1000) + "s）：" + action),
        );
        log("[mcp] " + (isDev ? "dev " : isMedia ? "media " : "gui ") + action + " " + (Date.now() - started) + "ms");
        return result;
      }

      if (name === "mtnode_canvas_list") {
        const act = String(params.action || "list");
        const listWrite = act === "create" || act === "rename";
        if (listWrite) clearGetCache();
        const result = await callRenderer("canvasManage", params, Object.assign({}, meta, { write: listWrite }));
        if (result && result.contentHash && result.canvas && result.canvas.id) {
          canvasHashes.set(String(result.canvas.id), result.contentHash);
        }
        return result;
      }

      if (name === "mtnode_canvas_get") {
        const norm = codec.normalizeGetArgs(rest);
        const cacheKey = codec.getCacheKey(target, norm);
        let sesMap = sessionGetCache.get(sessionKey);
        if (!sesMap) {
          if (sessionGetCache.size >= GET_CACHE_MAX_SESSIONS) {
            const oldest = sessionGetCache.keys().next();
            if (!oldest.done) sessionGetCache.delete(oldest.value);
          }
          sesMap = new Map();
          sessionGetCache.set(sessionKey, sesMap);
        }
        const cachedHash = !norm.force ? sesMap.get(cacheKey) || "" : "";
        const readParams = Object.assign({}, norm, {
          canvas: target || undefined,
          cachedHash: cachedHash || undefined,
        });
        const raw = await callRenderer("canvasRead", readParams, meta);
        const result = codec.compactGetResult(raw, norm);
        const cid = canvasRef(result) || target;
        if (result && result.contentHash) {
          const key = String((result.workflow && result.workflow.id) || cid || "");
          if (key) canvasHashes.set(key, result.contentHash);
          if (cid) canvasHashes.set(cid, result.contentHash);
          if (sesMap.size > 200) sesMap.clear();
          sesMap.set(cacheKey, result.contentHash);
        }
        return result;
      }

      if (name === "mtnode_canvas_edit") {
        clearGetCache();
        const raw = await callRenderer(op.op, params, meta);
        const receipt = codec.compactEditReceipt(raw, rest);
        const cid = canvasRef(receipt) || target;
        if (receipt && receipt.contentHash) {
          const key = String((receipt.workflow && receipt.workflow.id) || cid || "");
          if (key) canvasHashes.set(key, receipt.contentHash);
          if (cid) canvasHashes.set(cid, receipt.contentHash);
        }
        return receipt;
      }

      if (name === "mtnode_app") {
        const act = String(rest.action || "");
        if (
          act !== "list_workflows" &&
          act !== "status" &&
          act !== "list_dsh_plugins" &&
          act !== "export_canvas_png" &&
          act !== "get_proxy" &&
          act !== "test_proxy"
        ) {
          clearGetCache();
        }
        const raw = await callRenderer(op.op, params, meta);
        return codec.compactAppResult(act, raw);
      }

      const result = await callRenderer(op.op, params, meta);
      const cid = canvasRef(result) || target;
      if (cid) canvasHashes.set(cid, (result && result.contentHash) || canvasHashes.get(cid) || "");
      return result;
    };

    calls++;
    try {
      let result;
      const canvasManageWrite =
        name === "mtnode_canvas_list" && (rest.action === "create" || rest.action === "rename");
      /* 写队列按画布真源串行化（防止两个不同会话并发写坏同一张渲染层画布），
         且尾节点完成后自动删除 key，避免长时间运行后 writeQueues 泄漏。 */
      const queueKey = op.family === "canvas" || canvasManageWrite
        ? "__canvas_write__"
        : (op.family || "misc") + ":" + sessionKey;
      const enqueueWrite = () => {
        const prev = writeQueues.get(queueKey) || Promise.resolve();
        const next = prev.then(run, run);
        const tail = next.then(
          () => {},
          () => {},
        );
        writeQueues.set(queueKey, tail);
        tail.finally(() => {
          if (writeQueues.get(queueKey) === tail) writeQueues.delete(queueKey);
        });
        return next;
      };
      if (op.write && !op.job) {
        result = await enqueueWrite();
      } else if (canvasManageWrite) {
        result = await enqueueWrite();
      } else {
        result = await run();
      }
      auditStore.record(
        Object.assign({}, auditBase, {
          ok: true,
          ms: Date.now() - t0,
          canvas: canvasRef(result) || target,
        }),
      );
      return result;
    } catch (e) {
      const msg = (e && e.message) || String(e);
      lastError = msg;
      auditStore.record(Object.assign({}, auditBase, { ok: false, ms: Date.now() - t0, error: oneLine(msg, 300) }));
      throw e;
    }
  }

  /* ── 会话族与资源读取 ─────────────────────────────────────────────────── */

  async function sessionToolCall(spec, args, ctx) {
    assertSessionAllowed();
    const b = sessionBridgeOf(spec.name);
    const a = args && typeof args === "object" ? args : {};
    switch (spec.op) {
      case "sessionList": {
        const out = b.listSessions();
        const limit = Math.max(1, Math.min(200, Number(a.limit) || 60));
        const list = (out.sessions || [])
          .filter((s) => (a.includeArchived ? true : !s.archived))
          .slice(0, limit);
        return { ok: true, activeId: out.activeId, count: list.length, total: out.count, sessions: list };
      }
      case "sessionRead":
        return b.readSessionBody(a.sessionId, a);
      case "sessionWatch": {
        const on = a.on === undefined ? true : !!a.on;
        const sid = String(a.sessionId || "");
        if (!on) {
          const removed = sseHub.closeSessionStreamsFor(sid, "客户端要求停止观察");
          return { ok: true, watching: false, sessionId: sid, closed: removed };
        }
        return {
          ok: true,
          watching: true,
          sessionId: sid,
          watchers: b.countWatchers(sid),
          hint: "实时事件在 GET /session/stream?sessionId=" + sid + "（SSE，带同一枚 Bearer token）",
        };
      }
      case "sessionState":
        return b.stats();
      case "sessionModels":
        return callRenderer("sessionModels", {}, {
          sessionId: ctx.sessionId,
          clientId: ctx.clientId,
          write: false,
        });
      case "sessionSend":
      case "sessionCreate":
      case "sessionSteer":
      case "sessionStop":
      case "sessionModel":
      case "sessionApproval": {
        const reply = await callRenderer(spec.op, a, {
          sessionId: ctx.sessionId,
          clientId: ctx.clientId,
          write: true,
        });
        if (spec.op === "sessionApproval" && a.id) {
          b.markAnswered(a.id, a.sessionId);
          if (Array.isArray(a.answers)) b.markAnswer(a.id, a.answers, a.sessionId);
        }
        return reply;
      }
      default:
        throw mcpFail(-32603, "会话族没有接线：" + spec.name + " → " + spec.op);
    }
  }

  async function resourceRead(uri, ctx) {
    const u = String(uri || "").trim();
    const meta = { sessionId: ctx.sessionId, clientId: ctx.clientId, write: false };
    const local = (p) => safeJson(p);
    if (u === "mtnode://canvases") {
      const wfs = await callRenderer("canvasList", {}, meta);
      return { uri: u, mimeType: "application/json", text: local(wfs) };
    }
    if (u === "mtnode://skills") {
      const list = await callRenderer("skillList", {}, meta);
      return { uri: u, mimeType: "application/json", text: local(list) };
    }
    let m = /^mtnode:\/\/canvas\/([^/]+)\/snapshot$/.exec(u);
    if (m) {
      const norm = codec.normalizeGetArgs({ view: "index" });
      const snap = await callRenderer(
        "canvasRead",
        Object.assign({ canvas: decodeURIComponent(m[1]) }, norm),
        meta,
      );
      return { uri: u, mimeType: "application/json", text: local(codec.compactGetResult(snap, norm)) };
    }
    m = /^mtnode:\/\/canvas\/([^/]+)\/node\/([^/]+)$/.exec(u);
    if (m) {
      const norm = codec.normalizeGetArgs({ ids: [decodeURIComponent(m[2])], view: "full" });
      const snap = await callRenderer(
        "canvasRead",
        Object.assign({ canvas: decodeURIComponent(m[1]) }, norm),
        meta,
      );
      return { uri: u, mimeType: "application/json", text: local(codec.compactGetResult(snap, norm)) };
    }
    if (u === "mtnode://guide/agent-handoff") {
      return {
        uri: u,
        mimeType: "text/markdown",
        text: ["# 把活交给 MTNode 的 agent", "", INSTRUCTIONS, "", "## 第二层：完整规范（与 mtnode_catalog 同一份）", "", FULL_GUIDE].join("\n"),
      };
    }
    m = /^mtnode:\/\/skill\/([^/]+)$/.exec(u);
    if (m) {
      const body = await callRenderer("skillBody", { name: decodeURIComponent(m[1]) }, meta);
      const text = typeof body === "string" ? body : safeJson(body);
      return { uri: u, mimeType: "text/markdown", text };
    }
    if (u === "mtnode://director/works") {
      if (!directorRead) throw mcpFail(-32603, "导演台只读桥不可用");
      const data = await directorRead("works");
      if (data && data.ok === false) throw mcpFail(-32001, data.error || "无权访问导演台");
      return { uri: u, mimeType: "application/json", text: local(data) };
    }
    m = /^mtnode:\/\/director\/work\/([^/]+)\/brief$/.exec(u);
    if (m) {
      if (!directorRead) throw mcpFail(-32603, "导演台只读桥不可用");
      const data = await directorRead("brief", decodeURIComponent(m[1]));
      if (data && data.ok === false) throw mcpFail(-32001, data.error || "无权访问作品简报");
      return { uri: u, mimeType: "text/markdown", text: String((data && data.markdown) || "") };
    }
    if (u === "mtnode://research/overview") {
      const data = await callRenderer("research", { action: "status" }, meta);
      return { uri: u, mimeType: "application/json", text: local(data) };
    }
    if (u === "mtnode://research/library") {
      const data = await callRenderer("research", { action: "list_library" }, meta);
      return { uri: u, mimeType: "application/json", text: local(data) };
    }
    if (u === "mtnode://research/audit") {
      const data = await callRenderer("research", { action: "audit_evidence" }, meta);
      return { uri: u, mimeType: "application/json", text: local(data) };
    }
    throw mcpFail(-32602, "未知资源 URI：" + u);
  }

  /* ── JSON-RPC 分发 ────────────────────────────────────────────────────── */

  async function dispatch(method, params, ctx) {
    switch (method) {
      case "initialize": {
        const want = String((params && params.protocolVersion) || "");
        const version = SUPPORTED_PROTOCOL_VERSIONS.includes(want) ? want : PROTOCOL_VERSION;
        return {
          protocolVersion: version,
          capabilities: {
            tools: { listChanged: true },
            resources: { subscribe: false, listChanged: false },
            prompts: { listChanged: false },
            logging: {},
          },
          serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
          instructions: INSTRUCTIONS,
        };
      }
      case "ping":
        return {};
      case "tools/list":
        return { tools: toolList(ctx) };
      case "session/tools":
        return { tools: SESSION_TOOLS.map((t) => ({ name: t.name, description: t.description })) };
      case "session/list":
        return sessionToolCall(SESSION_TOOL_BY_NAME.mtnode_session_list, params || {}, ctx);
      case "session/read":
        return sessionToolCall(SESSION_TOOL_BY_NAME.mtnode_session_read, params || {}, ctx);
      case "session/watch":
        return sessionToolCall(SESSION_TOOL_BY_NAME.mtnode_session_watch, params || {}, ctx);
      case "session/send":
        return sessionToolCall(SESSION_TOOL_BY_NAME.mtnode_session_send, params || {}, ctx);
      case "session/create":
        return sessionToolCall(SESSION_TOOL_BY_NAME.mtnode_session_create, params || {}, ctx);
      case "session/steer":
        return sessionToolCall(SESSION_TOOL_BY_NAME.mtnode_session_steer, params || {}, ctx);
      case "session/stop":
        return sessionToolCall(SESSION_TOOL_BY_NAME.mtnode_session_stop, params || {}, ctx);
      case "session/approval":
        return sessionToolCall(SESSION_TOOL_BY_NAME.mtnode_session_approval, params || {}, ctx);
      case "session/model":
        return sessionToolCall(SESSION_TOOL_BY_NAME.mtnode_session_model, params || {}, ctx);
      case "session/models":
        return sessionToolCall(SESSION_TOOL_BY_NAME.mtnode_session_models, params || {}, ctx);
      case "session/state":
        return sessionToolCall(SESSION_TOOL_BY_NAME.mtnode_session_state, params || {}, ctx);
      case "session/probe-question": {
        if (!ctx || ctx.selfcheck !== true) {
          throw mcpFail(-32601, "未知的方法：session/probe-question（只有桥的提问通道自检会用它）");
        }
        assertSessionAllowed();
        return sessionBridgeOf("session/probe-question").probeQuestion(
          String((params && params.sessionId) || ""),
          params || {},
        );
      }
      case "session/probe-answer": {
        if (!ctx || ctx.selfcheck !== true) {
          throw mcpFail(-32601, "未知的方法：session/probe-answer（只有桥的提问通道自检会用它）");
        }
        assertSessionAllowed();
        return sessionBridgeOf("session/probe-answer").probeAnswer(String((params && params.id) || ""));
      }
      case "tools/call": {
        const name = String((params && params.name) || "");
        try {
          const result = await toolCall(name, (params && params.arguments) || {}, ctx);
          const textLimit = name === "mtnode_catalog" ? 300000 : 120000;
          return {
            content: [{ type: "text", text: codec.safeJsonPayload(result, textLimit) }],
            isError: false,
          };
        } catch (e) {
          const msg = (e && e.message) || String(e);
          return { content: [{ type: "text", text: msg }], isError: true };
        }
      }
      case "resources/list":
        return resourceList();
      case "resources/templates/list":
        return { resourceTemplates: resourceList().resourceTemplates };
      case "resources/read": {
        const one = await resourceRead((params && params.uri) || "", ctx);
        return { contents: [one] };
      }
      case "prompts/list":
        return { prompts: promptList() };
      case "prompts/get":
        return promptGet((params && params.name) || "", (params && params.arguments) || {});
      case "logging/setLevel":
        return {};
      case "completion/complete":
        return { completion: { values: [], total: 0, hasMore: false } };
      case "notifications/initialized":
      case "notifications/cancelled":
      case "notifications/roots/list_changed":
      case "notifications/progress":
        return null;
      default:
        throw mcpFail(-32601, "不支持的方法：" + method);
    }
  }

  /* ── HTTP 鉴权与路由装配 ──────────────────────────────────────────────── */

  function tokenEquals(got) {
    const a = Buffer.from(String(got || ""));
    const b = Buffer.from(String((state && state.token) || ""));
    if (!a.length || a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  function authorized(req) {
    const h = String(req.headers["authorization"] || "");
    const m = /^Bearer\s+(.+)$/i.exec(h);
    if (m && tokenEquals(m[1])) return true;
    try {
      const u = new URL(String(req.url || "/"), "http://127.0.0.1");
      const q = u.searchParams.get("token");
      if (q && tokenEquals(q)) return true;
    } catch {}
    return false;
  }

  function noteCapture(kind, payload) {
    if (!state || !state.capture) return;
    capture.push({ ts: nowIso(), kind, payload });
    if (capture.length > 200) capture.shift();
  }

  const httpRouter = createHttpRouter({
    bodyLimit: BODY_LIMIT,
    getState: () => state,
    getPort: () => port,
    status,
    authorized,
    tokenEquals,
    openSse: (req, res, url) => sseHub.openSse(req, res, url),
    openMcpStream: (req, res) => sseHub.openMcpStream(req, res),
    readAudit: (n) => auditStore.read(n),
    dispatch,
    noteCapture,
    onSessionTouch: (ctx) => {
      if (sessions.size >= SESSIONS_MAX && !sessions.has(ctx.sessionId)) {
        const oldest = sessions.keys().next();
        if (!oldest.done) sessions.delete(oldest.value);
      }
      sessions.set(ctx.sessionId, { at: Date.now(), clientId: ctx.clientId });
    },
  });

  /* ── 生命周期 ─────────────────────────────────────────────────────────── */

  function stdioCommand() {
    const packagedScript = path.join(resourcesDir, "mcp-stdio.js");
    const script = fs.existsSync(packagedScript) ? packagedScript : path.join(appRoot, "mcp-stdio.js");
    const node = process.execPath;
    const env = packaged ? { ELECTRON_RUN_AS_NODE: "1" } : {};
    const display =
      (env.ELECTRON_RUN_AS_NODE ? "ELECTRON_RUN_AS_NODE=1 " : "") +
      quoteForDisplay(node) + " " + quoteForDisplay(script);
    return { script, node, env, display };
  }

  function status() {
    const age = startedAt ? Date.now() - startedAt : 0;
    return {
      enabled: !!(state && state.enabled),
      running: !!server,
      url: server ? "http://127.0.0.1:" + port + "/mcp" : "",
      port,
      host: "127.0.0.1",
      token: (state && state.token) || "",
      clientId: (state && state.clientId) || "",
      capture: !!(state && state.capture),
      startedAt: startedAt ? new Date(startedAt).toISOString() : "",
      uptimeMs: age,
      calls,
      sessions: sessions.size,
      pending: pending.size,
      tools: toolList({}).length,
      toolsTotal: CONTRACT_TOOLS.length,
      toolSurface: surfaceWanted(),
      toolSurfaceExpanded: expandedScopes.size,
      toolSurfaceExpandedAt: expandedAt ? new Date(expandedAt).toISOString() : "",
      resources: (CONTRACT.resources || []).length,
      prompts: (CONTRACT.prompts || []).length,
      auditDir,
      statePath,
      stdioCommand: stdioCommand(),
      sessionTools: SESSION_TOOLS.length,
      sessionStreams: sseHub.sessionStreamCount(),
      sessionBridge: sessionBridge ? sessionBridge.stats() : null,
      jobs: jobs.size(),
      jobsRunning: jobs.countRunning(),
      media: !!media,
      selfLoop: !!(state && state.selfLoop !== false),
      selfLoopActive: !!(applySelfLoop && state && state.enabled && state.selfLoop !== false && server),
      selfLoopTools: SELF_LOOP_TOOLS.slice(),
      lastError,
    };
  }

  function start() {
    if (server) return Promise.resolve(status());
    if (!state) loadState();
    if (!state.enabled) return Promise.resolve(status());
    auditStore.prune();
    return new Promise((resolve, reject) => {
      server = http.createServer((req, res) => {
        httpRouter.route(req, res).catch((e) => {
          lastError = (e && e.message) || String(e);
          try {
            sendJson(res, 500, { ok: false, error: lastError });
          } catch {}
        });
      });
      server.on("error", (e) => {
        server = null;
        lastError = "MCP 服务端启动失败：" + ((e && e.message) || e);
        log("[mcp] " + lastError);
        reject(new Error(lastError));
      });
      server.listen(0, "127.0.0.1", () => {
        port = server.address().port;
        state.port = port;
        saveState();
        startedAt = Date.now();
        log("[mcp] 服务端已监听 http://127.0.0.1:" + port + "/mcp（token 见 " + statePath + "）");
        syncSelfLoop();
        resolve(status());
      });
    });
  }

  async function stop() {
    for (const [, p] of pending) {
      clearTimeout(p.timer);
      p.reject(new Error("MCP 服务端已关闭"));
    }
    pending.clear();
    sseHub.closeAll();
    const s = server;
    server = null;
    port = 0;
    startedAt = 0;
    if (state) {
      state.port = 0;
      saveState();
    }
    syncSelfLoop();
    await auditStore.flush();
    if (!s) return status();
    return new Promise((resolve) => {
      try {
        s.close(() => resolve(status()));
        s.closeAllConnections && s.closeAllConnections();
      } catch {
        resolve(status());
      }
    });
  }

  function setEnabled(on) {
    loadStateIfNeeded();
    state.enabled = !!on;
    saveState();
    return on ? start() : stop();
  }

  let selfLoopRetry = null;
  let selfLoopTries = 0;
  function syncSelfLoop() {
    if (!applySelfLoop) return;
    if (selfLoopRetry) {
      clearTimeout(selfLoopRetry);
      selfLoopRetry = null;
    }
    const on = !!(state && state.enabled && state.selfLoop !== false && server);
    Promise.resolve()
      .then(() =>
        applySelfLoop(
          on
            ? {
                enabled: true,
                serverName: SELF_LOOP_NAME,
                url:
                  "http://127.0.0.1:" + port + "/mcp?token=" + encodeURIComponent((state && state.token) || "") + "&surface=full",
                tools: SELF_LOOP_TOOLS.slice(),
              }
            : { enabled: false, serverName: SELF_LOOP_NAME },
        ),
      )
      .then((r) => {
        if (r && r.ok === false) throw new Error(r.error || "注册失败");
        selfLoopTries = 0;
        if (String(lastError).startsWith("自用回环注册失败：")) lastError = "";
      })
      .catch((e) => {
        lastError = "自用回环注册失败：" + ((e && e.message) || e);
        log("[mcp] " + lastError);
        if (selfLoopTries < 5) {
          selfLoopTries += 1;
          selfLoopRetry = setTimeout(() => {
            selfLoopRetry = null;
            syncSelfLoop();
          }, Math.min(30000, 2000 * selfLoopTries));
          if (selfLoopRetry.unref) selfLoopRetry.unref();
        }
      });
  }

  function setSelfLoop(on) {
    loadStateIfNeeded();
    state.selfLoop = !!on;
    saveState();
    syncSelfLoop();
    return { ok: true, selfLoop: !!state.selfLoop, running: !!server };
  }

  function setToolSurface(v) {
    loadStateIfNeeded();
    state.toolSurface = String(v || "") === TOOL_SURFACE_FULL ? TOOL_SURFACE_FULL : TOOL_SURFACE_SLIM;
    saveState();
    return { ok: true, toolSurface: state.toolSurface, tools: toolList({}).length };
  }

  function resetToken() {
    loadStateIfNeeded();
    state.token = randHex(48);
    saveState();
    return state.token;
  }

  function setClientId(id) {
    loadStateIfNeeded();
    state.clientId = String(id || "").slice(0, 64);
    saveState();
    return state.clientId;
  }

  function setCapture(on) {
    loadStateIfNeeded();
    state.capture = !!on;
    capture = [];
    saveState();
    return state.capture;
  }

  async function selfTest() {
    const out = { ok: false, steps: [] };
    const step = (name, ok, detail) => out.steps.push({ name, ok, detail: detail || "" });
    try {
      if (!server) await start();
      step("listening", !!server, "port=" + port);
      const h = { authorization: "Bearer " + state.token, "content-type": "application/json" };
      const post = (p, obj) =>
        fetch("http://127.0.0.1:" + port + p, {
          method: "POST",
          headers: h,
          body: JSON.stringify(obj),
        }).then((r) => r.json());
      const init = await post("/mcp", {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "mtnode-self-test", version: "1" } },
      });
      step("initialize", !!(init.result && init.result.serverInfo), safeJson(init.result && init.result.serverInfo));
      const tools = await post("/mcp", { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
      const n = tools.result && tools.result.tools ? tools.result.tools.length : 0;
      step("tools/list", n > 0, n + " 个工具");
      const res = await post("/mcp", { jsonrpc: "2.0", id: 3, method: "resources/list", params: {} });
      step(
        "resources/list",
        !!(res.result && res.result.resources && res.result.resources.length),
        ((res.result && res.result.resources) || []).length + " 个资源",
      );
      const pr = await post("/mcp", { jsonrpc: "2.0", id: 4, method: "prompts/list", params: {} });
      step(
        "prompts/list",
        !!(pr.result && pr.result.prompts && pr.result.prompts.length),
        ((pr.result && pr.result.prompts) || []).length + " 个提示词",
      );
      const call = await post("/mcp", {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "mtnode_canvas_get", arguments: { detail: "minimal" } },
      });
      const ok = !!(call.result && !call.result.isError);
      step("mtnode_canvas_get", ok, ok ? "拿到画布快照" : safeJson(call.error || call.result));
      out.ok = out.steps.every((s) => s.ok);
      out.status = status();
      return out;
    } catch (e) {
      out.error = (e && e.message) || String(e);
      out.status = status();
      return out;
    }
  }

  loadState();

  return {
    start,
    stop,
    status,
    setEnabled,
    setSelfLoop,
    setToolSurface,
    resetToken,
    setClientId,
    setCapture,
    readAudit: (n) => auditStore.read(n),
    listJobs: () => jobs.list(),
    readCapture: (limit) => capture.slice(-Math.max(1, Math.min(200, limit || 100))),
    settle,
    onSessionEvent: (ev) => {
      if (!sessionBridge) return { ok: false, error: "会话桥不可用" };
      return sessionBridge.emitEvent(ev);
    },
    dropSessionStreams: (why) => sseHub.dropSessionStreams(why),
    selfTest,
    dispose: () => stop(),
  };
}

module.exports = { createMcpHost, MCP_PROTOCOL_VERSION: PROTOCOL_VERSION };
