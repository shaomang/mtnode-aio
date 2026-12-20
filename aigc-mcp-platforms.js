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
const { spawn } = require("child_process");
const {
  extractJsonFieldDeep,
  streamUploadMultipart,
  streamUploadPut,
  createRemoteMcpClient,
  createTaskHistoryStore,
} = require("./remote-mcp-core.js");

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
  {
    id: "global",
    name: "RunningHub 国际站",
    host: "www.runninghub.ai",
    baseUrl: "https://www.runninghub.ai/canvas-api/v1/mcp",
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
  {
    id: "global",
    name: "Vidu 国际站",
    host: "service.vidu.com",
    baseUrl: "https://service.vidu.com/vidu/mcp",
  },
];
const VIDU_MCP_DEFAULT_CHANNEL = "cn";
const VIDU_MCP_DEFAULT_BASE_URL = VIDU_MCP_CHANNELS[0].baseUrl;

const JIMENG_CHANNELS = [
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
const JIMENG_DEFAULT_BASE_URL = JIMENG_CHANNELS[0].baseUrl;

const LIBTV_FALLBACK_MODELS = [
  { id: "libtv-auto", name: "LibTV 自动推荐视频模型", video: true },
  { id: "wan2.6", name: "Wan 2.6（通义万相）", video: true },
  { id: "seedance", name: "Seedance（即梦）", video: true },
  { id: "kling", name: "Kling（可灵）", video: true },
];

const RUNNINGHUB_FALLBACK_MODELS = [
  { id: "rhtv-auto", name: "RunningHub 自动推荐视频工作流", video: true },
  { id: "wan2.2-i2v", name: "Wan 2.2 视频生成", video: true },
  { id: "seedance-2.0", name: "Seedance 2.0", video: true },
];

const VIDU_FALLBACK_MODELS = [
  { id: "viduq2-pro", name: "Vidu Q2 Pro（旗舰音画）", video: true },
  { id: "viduq2-turbo", name: "Vidu Q2 Turbo（高速）", video: true },
  { id: "viduq1", name: "Vidu Q1", video: true },
  { id: "vidu2.0", name: "Vidu 2.0", video: true },
];

const JIMENG_ARK_FALLBACK_MODELS = [
  { id: "doubao-seedance-2-0-260128", name: "Seedance 2.0（火山方舟官方）", video: true },
  { id: "doubao-seedance-1-5-pro-251215", name: "Seedance 1.5 Pro", video: true },
  { id: "doubao-seedance-1-0-pro-250528", name: "Seedance 1.0 Pro", video: true },
  { id: "doubao-seedance-1-0-lite-i2v-250428", name: "Seedance 1.0 Lite I2V", video: true },
];

const JIMENG_CLI_FALLBACK_MODELS = [
  { id: "jimeng-video-3.0", name: "即梦视频 3.0（CLI）", video: true },
  { id: "seedance-2.0", name: "Seedance 2.0（CLI）", video: true },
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
  const u = normUrl(p.baseUrl);
  if (u) return u;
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

function isTerminalFailure(st) {
  return /^(FAILED|FAIL|ERROR|CANCELED|CANCELLED|REJECTED|TIMEOUT|EXPIRED)$/.test(String(st || "").toUpperCase());
}

function isTerminalSuccess(st) {
  return /^(SUCCEED|SUCCEEDED|COMPLETED|COMPLETE|SUCCESS|DONE|FINISHED)$/.test(String(st || "").toUpperCase());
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
      if (!helpers.isTransientNetError(e) || tries >= 3) throw helpers.tagTaskId(e, taskId);
      await helpers.sleepAbortable(5000 * tries, abKey);
    }
  }
  if (taskId && typeof recordFn === "function") {
    recordFn({ taskId, status: "SUCCEEDED", model: String((spec && spec.model) || "") });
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

  const ticketTool = pickTool(toolsByName, ["upload_ticket", "file_upload", "get_upload_url", "upload_media", "upload_file"]);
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
    queryTools,
    accountTool,
    modelListTool,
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
    if (accountTool && toolsByName.has(accountTool)) {
      try {
        const uRes = await core.callTool(provider, accountTool, {}, 20000);
        const name = extractJsonFieldDeep(uRes, ["nickname", "userName", "username", "name", "email", "userId"], 3);
        const tier = extractJsonFieldDeep(uRes, ["tier", "membershipTier", "vipLevel", "plan"], 3);
        if (name || tier) account = { name: name || label, tier: tier || "" };
        const crVal = extractJsonFieldDeep(uRes, ["credits", "availableCredits", "balance", "points", "quota", "remainCredits"], 3);
        if (crVal !== "") credits = { balance: crVal };
      } catch {}
    }

    let modelsMeta = [];
    if (modelListTool && toolsByName.has(modelListTool)) {
      try {
        const mSchema = (toolsByName.get(modelListTool) && toolsByName.get(modelListTool).inputSchema) || {};
        const mArgs = mapArgsToSchema(mSchema, [
          [["type", "category", "modality", "kind"], "video"],
          [["limit", "pageSize", "page_size"], 50],
        ]);
        const mRes = await core.callTool(provider, modelListTool, mArgs, 20000);
        modelsMeta = findVideoModelsInList(mRes);
      } catch {}
    }
    if (!modelsMeta.length) {
      modelsMeta = extractModelsFromToolSchemas(toolsByName, fallbackModels);
    }

    const models = modelsMeta.map((m) => m.id);
    const rec = core.getAuthRecord(provider);
    if (rec) {
      rec.accountSummary = { account, credits, models, meta: modelsMeta };
      core.setAuthRecord(provider, rec);
    }
    return core.sanitizeStatus(provider, rec, { account, credits, models, meta: modelsMeta });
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
    if (provider && provider.refresh) {
      try {
        await core.ensureValidAccessToken(provider, { forceRefresh: false });
        return await syncAccountAndModels(provider, {});
      } catch (err) {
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

  async function listModels(provider) {
    await core.ensureValidAccessToken(provider, { forceRefresh: false });
    const st = await syncAccountAndModels(provider, {});
    return {
      ok: true,
      models: st.models && st.models.length ? st.models : fallbackModels.map((m) => m.id),
      meta: st.meta && st.meta.length ? st.meta : fallbackModels.slice(),
      endpoint: resolveEndpoint(provider),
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

      const args = mapArgsToSchema(toolSchema, [
        [["prompt", "text", "description"], String((spec && spec.prompt) || "").trim()],
        [["negative_prompt", "negativePrompt"], String(vo.negativePrompt || "").trim() || undefined],
        [["model", "model_id", "modelId"], chosenModel || undefined],
        [["duration", "seconds", "length"], dur],
        [["aspect_ratio", "aspectRatio", "ratio"], ratio],
        [["resolution", "size"], res],
        [["generate_audio", "enable_audio", "audio", "with_audio"], typeof vo.audio === "boolean" ? vo.audio : undefined],
        [["first_frame", "firstFrame", "first_frame_url", "firstFrameUrl", "image", "image_url", "start_image"], firstFrame || (refImages[0] && !allImages.slice(1).length ? refImages[0] : undefined)],
        [["last_frame", "lastFrame", "last_frame_url", "lastFrameUrl", "end_image", "tail_image"], lastFrame || undefined],
        [["images", "reference_images", "referenceImages", "image_urls", "imageUrls"], allImages.length ? allImages : undefined],
        [["videos", "reference_videos", "referenceVideos"], refVideos.length ? refVideos : undefined],
        [["audios", "reference_audios", "referenceAudios"], refAudios.length ? refAudios : undefined],
        [["seed"], vo.seed != null && vo.seed !== "" ? Number(vo.seed) : undefined],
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
    buildPreview,
  };
}

/* ═══════════════════ 即梦 AI（火山方舟 / 远程 MCP / 本机 CLI） ═══════════════════ */

function resolveJimengArkBase(provider) {
  const u = normUrl(provider && provider.baseUrl);
  return u || JIMENG_DEFAULT_BASE_URL;
}

function findDreaminaCliBinary(provider) {
  const custom = String((provider && provider.baseUrl) || "").trim();
  if (custom && !/^https?:\/\//i.test(custom) && fs.existsSync(custom)) return custom;
  const exts = process.platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""];
  const names = ["dreamina", "dreamina-canvas"];
  const dirs = [];
  if (process.env.PATH) dirs.push(...process.env.PATH.split(path.delimiter));
  const home = process.env.USERPROFILE || process.env.HOME || "";
  if (home) {
    dirs.push(path.join(home, "bin"), path.join(home, ".dreamina_cli"), path.join(home, ".local", "bin"));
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

function runShortCli(bin, args, opts) {
  const o = opts || {};
  return new Promise((resolve, reject) => {
    const useShell = process.platform === "win32" && /\.(cmd|bat)$/i.test(bin);
    const child = spawn(bin, args, {
      shell: useShell,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: Object.assign({}, process.env, o.env || {}),
    });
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
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {}
      finish(reject, new Error("dreamina CLI 执行超时"));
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
  const { dataDir, openExternal, onWarn } = opts;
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
    accountTool: "user_info",
    modelListTool: "list_models",
    dataDir,
    openExternal,
    onWarn,
  });

  const pendingCliLogins = new Map();

  function channelOf(provider) {
    const ch = String((provider && provider.videoChannel) || "").trim().toLowerCase();
    if (ch === "remote_mcp" || ch === "cli" || ch === "ark") return ch;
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
    if (ch === "remote_mcp") return await remoteMcp.getStatus(provider);
    if (ch === "ark") {
      const key = String((provider && provider.apiKey) || "").trim();
      return {
        ok: true,
        authMode: "bearer",
        loggedIn: !!key,
        channel: "ark",
        endpoint: resolveJimengArkBase(provider),
        models: JIMENG_ARK_FALLBACK_MODELS.map((m) => m.id),
        meta: JIMENG_ARK_FALLBACK_MODELS.slice(),
      };
    }
    // cli
    const bin = findDreaminaCliBinary(provider);
    if (!bin) {
      return {
        ok: true,
        authMode: "cli",
        loggedIn: false,
        cliInstalled: false,
        channel: "cli",
        endpoint: "dreamina (未安装)",
        error: "未检测到本机 dreamina CLI。可在终端执行官方安装：irm https://jimeng.jianying.com/canvas-cli/install.ps1 | iex",
        models: JIMENG_CLI_FALLBACK_MODELS.map((m) => m.id),
        meta: JIMENG_CLI_FALLBACK_MODELS.slice(),
      };
    }
    try {
      const r = await runShortCli(bin, ["user_credit"], { timeoutMs: 15000 });
      const txt = (r.stdout + "\n" + r.stderr).trim();
      const loggedIn = r.code === 0 && !/login|unauthorized|未登录/i.test(txt);
      let credits = null;
      const m = txt.match(/(\d+(?:\.\d+)?)/);
      if (loggedIn && m) credits = { balance: m[1] };
      return {
        ok: true,
        authMode: "cli",
        cliInstalled: true,
        loggedIn,
        channel: "cli",
        endpoint: bin,
        credits,
        error: loggedIn ? "" : txt.slice(0, 200),
        models: JIMENG_CLI_FALLBACK_MODELS.map((m2) => m2.id),
        meta: JIMENG_CLI_FALLBACK_MODELS.slice(),
      };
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

  async function login(params) {
    const ch = channelOf(params);
    if (ch === "remote_mcp") return await remoteMcp.login(params);
    if (ch === "ark") {
      return await getStatus(params);
    }
    // cli: OAuth Device Flow（按需短命进程，结束即退出）
    const bin = findDreaminaCliBinary(params);
    if (!bin) {
      throw new Error(
        "未检测到本机 dreamina CLI。请先安装官方 CLI（Windows: irm https://jimeng.jianying.com/canvas-cli/install.ps1 | iex；macOS/Linux: curl -fsSL https://jimeng.jianying.com/cli | bash）",
      );
    }
    const pid = String((params && (params.providerId || params.id)) || "default");
    cancelLogin({ providerId: pid });

    let opened = false;
    let userCode = "";
    const ac = new AbortController();
    pendingCliLogins.set(pid, { cancel: () => ac.abort(new Error("已取消即梦 CLI 登录")) });
    try {
      const r = await runShortCli(bin, ["login"], {
        timeoutMs: 300000,
        onStdout: (chunk) => {
          if (!opened) {
            const urlMatch = chunk.match(/https?:\/\/[^\s"'<>]+/i);
            if (urlMatch) {
              opened = true;
              try {
                Promise.resolve(openExternal(urlMatch[0])).catch(() => {});
              } catch {}
            }
          }
          const codeMatch = chunk.match(/user_code[:=\s]+([A-Za-z0-9-]+)/i);
          if (codeMatch) userCode = codeMatch[1];
        },
      });
      if (r.code !== 0) {
        throw new Error("即梦 CLI 登录失败：" + String(r.stderr || r.stdout || `exit ${r.code}`).slice(0, 300));
      }
      const st = await getStatus(params);
      if (userCode) st.userCode = userCode;
      return st;
    } finally {
      pendingCliLogins.delete(pid);
    }
  }

  function cancelLogin(p) {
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
    if (ch === "remote_mcp") return await remoteMcp.logout(params);
    if (ch === "cli") {
      const bin = findDreaminaCliBinary(params);
      if (bin) {
        try {
          await runShortCli(bin, ["logout"], { timeoutMs: 15000 });
        } catch {}
      }
      return await getStatus(params);
    }
    return await getStatus(params);
  }

  async function validateSession(provider, apiKey) {
    const ch = channelOf(provider);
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
    if (ch === "remote_mcp") {
      const p = Object.assign({}, provider, apiKey ? { apiKey } : {});
      return await remoteMcp.listModels(p);
    }
    if (ch === "cli") {
      return {
        ok: true,
        models: JIMENG_CLI_FALLBACK_MODELS.map((m) => m.id),
        meta: JIMENG_CLI_FALLBACK_MODELS.slice(),
        endpoint: findDreaminaCliBinary(provider) || "dreamina",
      };
    }
    const key = String(apiKey || (provider && provider.apiKey) || "").trim();
    if (!key) return { ok: false, error: "未配置火山方舟 API Key" };
    const base = resolveJimengArkBase(provider);
    try {
      const got = await arkFetchJson(base + "/models", {
        method: "GET",
        headers: { Authorization: "Bearer " + key, Accept: "application/json" },
      });
      if (got.status === 401 || got.status === 403) return { ok: false, error: "API Key 验证失败" };
      if (got.status < 400 && got.j && Array.isArray(got.j.data)) {
        const vidIds = got.j.data
          .map((m) => String((m && m.id) || "").trim())
          .filter((id) => /seedance|video|i2v|t2v/i.test(id));
        if (vidIds.length) {
          return {
            ok: true,
            models: vidIds,
            meta: vidIds.map((id) => ({ id, name: id, video: true })),
            endpoint: base + "/models",
          };
        }
      }
    } catch {}
    return {
      ok: true,
      models: JIMENG_ARK_FALLBACK_MODELS.map((m) => m.id),
      meta: JIMENG_ARK_FALLBACK_MODELS.slice(),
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
      endpoint: ch === "ark" ? resolveJimengArkBase(provider) : findDreaminaCliBinary(provider) || "dreamina",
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
      if (vo.seed != null && vo.seed !== "" && Number.isFinite(Number(vo.seed))) {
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
    while (true) {
      helpers.checkAborted(abKey);
      await helpers.sleepAbortable(pollIntervalMs, abKey);

      const qRes = await arkFetchJson(
        base + "/contents/generations/tasks/" + encodeURIComponent(taskId),
        { method: "GET", headers },
        abKey,
        helpers.ensureTaskEntry,
        60000,
      );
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
    const bin = findDreaminaCliBinary(provider);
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
    if (ch === "remote_mcp") return await remoteMcp.callVideo(spec, deps, helpers);
    if (ch === "cli") return await callCliVideo(spec, deps, helpers);
    return await callArkVideo(spec, deps, helpers);
  }

  function buildPreview(spec, helpers) {
    const provider = (spec && spec.provider) || {};
    const ch = channelOf(provider);
    if (ch === "remote_mcp") return remoteMcp.buildPreview(spec, helpers);
    if (ch === "cli") {
      return {
        ok: true,
        request: {
          method: "CLI (dreamina · 短命子进程)",
          url: findDreaminaCliBinary(provider) || "dreamina",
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

  return {
    providerType: "video_jimeng_mcp",
    getStatus,
    login,
    cancelLogin,
    logout,
    validateSession,
    listModels,
    listTasks,
    callVideo,
    buildPreview,
  };
}

/* ═══════════════════ 统一平台 Hub 工厂 ═══════════════════ */

function createAigcMcpHub(opts) {
  const o = opts || {};
  const common = {
    dataDir: o.dataDir,
    openExternal: o.openExternal,
    onWarn: o.onWarn,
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
      accountTool: "account_user",
      modelListTool: "search_models",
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
      accountTool: "account_info",
      modelListTool: "list_models",
      authHeaderHint: "Bearer <RunningHub OAuth Token or API Key>",
    }),
  );

  const vidu = buildGenericMcpVideoAdapter(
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
      accountTool: "get_server_info",
      modelListTool: "",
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

  const jimeng = buildJimengAdapter(common);

  const byType = {
    video_libtv_mcp: libtv,
    video_runninghub_mcp: runninghub,
    video_vidu_mcp: vidu,
    video_jimeng_mcp: jimeng,
  };

  function get(providerOrType) {
    const t =
      typeof providerOrType === "string"
        ? providerOrType
        : String((providerOrType && providerOrType.type) || "");
    return byType[t] || null;
  }

  return { libtv, runninghub, vidu, jimeng, get };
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
  CHANNEL_CUSTOM,
  LIBTV_FALLBACK_MODELS,
  RUNNINGHUB_FALLBACK_MODELS,
  VIDU_FALLBACK_MODELS,
  JIMENG_ARK_FALLBACK_MODELS,
  JIMENG_CLI_FALLBACK_MODELS,
  findDreaminaCliBinary,
  createAigcMcpHub,
};
