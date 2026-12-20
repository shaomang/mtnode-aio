"use strict";

/**
 * Suno 官方远程 MCP 适配器（零外部依赖 · 按需懒加载）
 * -----------------------------------------------------------------------------
 * - 基于 remote-mcp-core.js（OAuth 2.1 + PKCE + DCR + AES-256-GCM 凭据存储 + Streamable HTTP）
 * - 所有 Suno 请求（OAuth 发现 / 注册 / 换票 / MCP 调用 / 试听流 / 文件下载）一律通过
 *   scoped-proxy.js 注入 Suno 专用代理（scopes: ["suno"]），严禁影响 MTNode 其他节点/模型。
 * - 两段式「先试听再采纳」工作流：
 *   1) generateTracks({ previewFirst: true })：只调 audio-create + audio-wait/retrieve，
 *      返回候选曲目元数据与试听地址，不调用 audio-download、不落盘；
 *   2) mintPreviewUrl(trackUrl)：按需起本机 127.0.0.1 临时流式反代（支持 HTTP Range 拖拽）；
 *   3) downloadTrack({ trackId, format: "mp3"|"wav", destDir })：用户点「采纳」后才调
 *      audio-download 并通过 Suno 专用代理原子落盘。
 */

const fs = require("fs");
const path = require("path");
const http = require("http");
const crypto = require("crypto");

const core = require("./remote-mcp-core.js");
const scopedProxy = require("./scoped-proxy.js");

const SUNO_MCP_ENDPOINT = "https://api.suno.com/mcp";
const SUNO_DEFAULT_SCOPES = Object.freeze([
  "api:v0",
  "credits:spend",
  "download",
  "library:read",
  "library:search",
  "library:write",
  "offline_access",
  "profile:read",
]);

const PREVIEW_TTL_MS = 2 * 60 * 60 * 1000;
const PREVIEW_MAX_TOKENS = 64;
const TOOLS_CACHE_TTL_MS = 10 * 60 * 1000;
const COVER_CACHE_MAX_ENTRIES = 512;
const COVER_MAX_BYTES = 5 * 1024 * 1024;
const LIBRARY_CACHE_MAX_TRACKS = 300;

function isAllowedSunoHost(urlStr) {
  try {
    const u = new URL(String(urlStr || ""));
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    const h = u.hostname.toLowerCase();
    return (
      h === "suno.com" ||
      h.endsWith(".suno.com") ||
      h === "suno.ai" ||
      h.endsWith(".suno.ai")
    );
  } catch {
    return false;
  }
}

function sanitizeFileBase(name) {
  const s = String(name || "suno-track")
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_.]+|[-_.]+$/g, "")
    .slice(0, 60);
  return s || "suno-track";
}

function pickFirstString(obj, keys) {
  if (!obj || typeof obj !== "object") return "";
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return "";
}

function findTool(tools, exactNames, fallbackRegex) {
  const list = Array.isArray(tools) ? tools : [];
  for (const ex of exactNames) {
    const hit = list.find((t) => t && t.name === ex);
    if (hit) return hit;
  }
  if (fallbackRegex) {
    const hit = list.find((t) => t && typeof t.name === "string" && fallbackRegex.test(t.name));
    if (hit) return hit;
  }
  return null;
}

function filterArgsForTool(tool, rawArgs) {
  const props =
    tool && tool.inputSchema && tool.inputSchema.properties && typeof tool.inputSchema.properties === "object"
      ? tool.inputSchema.properties
      : null;
  if (!props || !Object.keys(props).length) return rawArgs;
  const out = {};
  for (const [k, v] of Object.entries(rawArgs || {})) {
    if (v === undefined || v === null || v === "") continue;
    if (Object.prototype.hasOwnProperty.call(props, k)) {
      out[k] = v;
    }
  }
  return out;
}

function buildCreateArgs(tool, opts) {
  const props =
    tool && tool.inputSchema && tool.inputSchema.properties && typeof tool.inputSchema.properties === "object"
      ? tool.inputSchema.properties
      : {};
  const has = (k) => Object.prototype.hasOwnProperty.call(props, k);
  const customMode = opts.mode === "custom" || !!opts.customMode;
  const promptText = String(opts.prompt || opts.lyrics || "").trim();
  const styleText = String(opts.style || opts.tags || "").trim();
  const negativeText = String(opts.negativeTags || opts.negative_tags || opts.negativeStyle || "").trim();
  const titleText = String(opts.title || "").trim();
  const instrumental = !!opts.instrumental;
  const rawModel = String(opts.model || "").trim();
  const model = rawModel === "suno-auto" ? "" : rawModel;
  const vocalGenderRaw = String(opts.vocalGender || opts.vocal_gender || "").trim().toLowerCase();
  const vocalGenderShort =
    vocalGenderRaw === "m" || vocalGenderRaw === "male"
      ? "m"
      : vocalGenderRaw === "f" || vocalGenderRaw === "female"
        ? "f"
        : "";
  const vocalGenderEnum =
    props.vocal_gender && Array.isArray(props.vocal_gender.enum) ? props.vocal_gender.enum : null;
  const vocalGender = !vocalGenderShort
    ? ""
    : vocalGenderEnum && vocalGenderEnum.includes("male")
      ? vocalGenderShort === "m" ? "male" : "female"
      : vocalGenderShort;
  const weirdnessNum = Number(opts.weirdness);
  const weirdness = Number.isFinite(weirdnessNum) && opts.weirdness !== "" && opts.weirdness != null
    ? Math.max(0, Math.min(1, weirdnessNum > 1 ? weirdnessNum / 100 : weirdnessNum))
    : null;
  const styleWeightNum = Number(opts.styleWeight);
  const styleWeight = Number.isFinite(styleWeightNum) && opts.styleWeight !== "" && opts.styleWeight != null
    ? Math.max(0, Math.min(1, styleWeightNum > 1 ? styleWeightNum / 100 : styleWeightNum))
    : null;
  const continueClipId = String(opts.continueClipId || opts.continue_clip_id || opts.id || "").trim();
  const continueAtNum = Number(opts.continueAt ?? opts.continue_at);
  const isExtendTool = !!(tool && tool.name && /extend|extension/i.test(tool.name));
  const continueAt = Number.isFinite(continueAtNum) && continueAtNum >= 0
    ? (isExtendTool ? Math.max(0.4, continueAtNum) : continueAtNum)
    : (isExtendTool ? 0.4 : null);

  const args = {};
  if (has("idempotency_key")) {
    args.idempotency_key = String(opts.idempotencyKey || core.uuidv7());
  }

  // Real official Suno MCP `audio-create` strictly separates Simple vs Custom mode:
  //   Simple: `description` ONLY (no `lyrics`, `style`, or `negative_style`)
  //   Custom: `lyrics` + optional `style` / `title` / `negative_style` (no `description`)
  if (has("description") && !isExtendTool) {
    if (customMode) {
      if (has("lyrics") && promptText) args.lyrics = promptText;
    } else {
      args.description = promptText || (instrumental ? "instrumental music" : "");
    }
  } else {
    if (has("prompt") && promptText) args.prompt = promptText;
    if (has("lyrics") && (customMode || isExtendTool) && promptText) args.lyrics = promptText;
    if (has("gpt_description_prompt") && !customMode && promptText) args.gpt_description_prompt = promptText;
  }

  const allowStyleTags = customMode || isExtendTool || !has("description");
  if (styleText && allowStyleTags) {
    if (has("style")) args.style = styleText;
    else if (has("tags")) args.tags = styleText;
    else if (has("styles")) args.styles = styleText;
    else if (has("genre")) args.genre = styleText;
  }
  if (negativeText && allowStyleTags) {
    if (has("negative_style")) args.negative_style = negativeText;
    else if (has("negative_tags")) args.negative_tags = negativeText;
    else if (has("exclude_styles")) args.exclude_styles = negativeText;
    else if (has("negativeTags")) args.negativeTags = negativeText;
  }
  if (titleText && has("title")) args.title = titleText;

  if (has("instrumental")) {
    // On extend, omit unless explicitly requested so source vocal/instrumental stays intact.
    if (!isExtendTool || opts.instrumental !== undefined) args.instrumental = instrumental;
  } else if (has("make_instrumental")) {
    args.make_instrumental = instrumental;
  }

  if (has("custom_mode")) args.custom_mode = customMode;
  else if (has("custom")) args.custom = customMode;

  if (vocalGender && has("vocal_gender")) args.vocal_gender = vocalGender;
  else if (vocalGender && has("vocalGender")) args.vocalGender = vocalGender;

  // Real Suno MCP nests sliders inside `controls: { weirdness, style_influence }` (0..1 fractions).
  if (has("controls")) {
    const controls = {};
    if (weirdness !== null) controls.weirdness = weirdness;
    if (styleWeight !== null) controls.style_influence = styleWeight;
    if (Object.keys(controls).length) args.controls = controls;
  } else {
    if (weirdness !== null) {
      if (has("weirdness_constraint")) args.weirdness_constraint = weirdness;
      else if (has("weirdness")) args.weirdness = weirdness;
    }
    if (styleWeight !== null) {
      if (has("style_weight")) args.style_weight = styleWeight;
      else if (has("styleWeight")) args.styleWeight = styleWeight;
    }
  }

  if (continueClipId) {
    if (isExtendTool && has("id")) args.id = continueClipId;
    else if (has("continue_clip_id")) args.continue_clip_id = continueClipId;
    else if (has("extend_clip_id")) args.extend_clip_id = continueClipId;
    else if (has("clip_id")) args.clip_id = continueClipId;
  }
  if (continueAt !== null) {
    if (has("continue_at")) args.continue_at = continueAt;
    else if (has("continue_at_sec")) args.continue_at_sec = continueAt;
  }

  if (model) {
    if (has("model")) args.model = model;
    else if (has("mv")) args.mv = model;
  }

  const durNum = Number(opts.duration);
  if (has("duration") && Number.isFinite(durNum) && durNum >= 15 && durNum <= 360) {
    args.duration = Math.round(durNum);
  }

  // Fallback when schema properties are omitted/opaque
  if (!Object.keys(props).length) {
    args.prompt = promptText;
    if (styleText) args.tags = styleText;
    if (negativeText) args.negative_tags = negativeText;
    if (titleText) args.title = titleText;
    args.make_instrumental = instrumental;
    if (vocalGender) args.vocal_gender = vocalGender;
    if (weirdness !== null) args.weirdness_constraint = weirdness;
    if (styleWeight !== null) args.style_weight = styleWeight;
    if (continueClipId) args.continue_clip_id = continueClipId;
    if (continueAt !== null) args.continue_at = continueAt;
    if (model) args.model = model;
  }
  return filterArgsForTool(tool, args);
}

function extractNextCursor(payload) {
  if (!payload || typeof payload !== "object") return "";
  for (const k of ["next_cursor", "nextCursor", "cursor"]) {
    const v = payload[k];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  if (payload.data && typeof payload.data === "object" && !Array.isArray(payload.data)) {
    return extractNextCursor(payload.data);
  }
  return "";
}

function extractUuidsFromText(text, excludeIds) {
  const s = String(text || "");
  if (!s) return [];
  const skip = excludeIds instanceof Set ? excludeIds : new Set();
  const seen = new Set();
  const out = [];
  // Prefer explicit suno.com/song/<uuid> URLs first
  const songRe = /suno\.com\/song\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi;
  let m;
  while ((m = songRe.exec(s)) !== null) {
    const id = m[1].toLowerCase();
    if (!skip.has(id) && !skip.has(m[1]) && !seen.has(id)) {
      seen.add(id);
      out.push({ id: m[1], status: "queued" });
    }
  }
  if (out.length) return out;
  const uuidRe = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
  while ((m = uuidRe.exec(s)) !== null) {
    const raw = m[0];
    const id = raw.toLowerCase();
    if (!skip.has(id) && !skip.has(raw) && !seen.has(id)) {
      seen.add(id);
      out.push({ id: raw, status: "queued" });
    }
  }
  return out;
}

function extractItemsFromPayload(payload, opts, _depth = 0) {
  if (!payload || _depth > 4) return [];
  const excludeIds = opts && opts.excludeIds instanceof Set ? opts.excludeIds : null;

  if (typeof payload === "string") {
    const trimmed = payload.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object") {
        return extractItemsFromPayload(parsed, opts, _depth + 1);
      }
    } catch {}
    const mJson = trimmed.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
    if (mJson) {
      try {
        const parsed = JSON.parse(mJson[1]);
        if (parsed && typeof parsed === "object") {
          const inner = extractItemsFromPayload(parsed, opts, _depth + 1);
          if (inner.length) return inner;
        }
      } catch {}
    }
    return extractUuidsFromText(trimmed, excludeIds);
  }

  if (Array.isArray(payload)) {
    const objs = payload.filter((x) => x && typeof x === "object");
    if (objs.length) return objs;
    const strs = payload.filter((x) => typeof x === "string" && x.trim());
    if (strs.length) {
      return strs
        .filter((x) => !excludeIds || (!excludeIds.has(x.trim()) && !excludeIds.has(x.trim().toLowerCase())))
        .map((x) => ({ id: x.trim(), status: "queued" }));
    }
    return [];
  }

  if (typeof payload !== "object") return [];

  if (payload.structuredContent && typeof payload.structuredContent === "object") {
    const res = extractItemsFromPayload(payload.structuredContent, opts, _depth + 1);
    if (res.length) return res;
  }
  if (payload.parsed !== undefined && payload.parsed !== payload) {
    const res = extractItemsFromPayload(payload.parsed, opts, _depth + 1);
    if (res.length) return res;
  }

  for (const k of ["clips", "tracks", "audios", "audio", "songs", "items", "results", "data", "generations", "created"]) {
    const v = payload[k];
    if (Array.isArray(v) && v.length) {
      const res = extractItemsFromPayload(v, opts, _depth + 1);
      if (res.length) return res;
    }
    if (v && typeof v === "object" && !Array.isArray(v) && (v.id || v.clip_id || v.audio_id || v.audio_url || v.stream_audio_url || v.song_url)) {
      return [v];
    }
  }
  // Real official Suno MCP `audio-create` / `audio-extensions-create` returns `{ clip_ids: ["uuid-1", "uuid-2"], ... }`
  for (const k of ["clip_ids", "clipIds", "audio_ids", "audioIds", "song_ids", "songIds", "ids", "created_ids", "track_ids"]) {
    const v = payload[k];
    if (Array.isArray(v) && v.length) {
      const out = [];
      for (const item of v) {
        if (typeof item === "string" && item.trim()) {
          const cid = item.trim();
          if (excludeIds && (excludeIds.has(cid) || excludeIds.has(cid.toLowerCase()))) continue;
          out.push({
            id: cid,
            status: payload.status || "queued",
            title: payload.title || "",
          });
        } else if (item && typeof item === "object") {
          out.push(item);
        }
      }
      if (out.length) return out;
    }
  }

  if (payload.id || payload.clip_id || payload.audio_id || payload.audio_url || payload.stream_audio_url || payload.song_url) {
    const pid = String(payload.id || payload.clip_id || payload.audio_id || "").trim();
    if (!excludeIds || !pid || (!excludeIds.has(pid) && !excludeIds.has(pid.toLowerCase()))) {
      return [payload];
    }
  }

  for (const k of ["data", "result", "output", "response", "generation", "payload", "job", "task"]) {
    const v = payload[k];
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const res = extractItemsFromPayload(v, opts, _depth + 1);
      if (res.length) return res;
    }
  }

  if (typeof payload.rawText === "string" && payload.rawText.trim()) {
    return extractItemsFromPayload(payload.rawText, opts, _depth + 1);
  }
  return [];
}

function normalizeTrack(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const meta = r.metadata && typeof r.metadata === "object" ? r.metadata : {};
  const id = pickFirstString(r, ["id", "clip_id", "audio_id", "song_id", "task_id"]);
  const title = pickFirstString(r, ["title", "name"]) || pickFirstString(meta, ["title"]) || (id ? `Suno-${id.slice(0, 8)}` : "Suno 曲目");
  const tags = pickFirstString(r, ["tags", "style", "styles", "genre"]) || pickFirstString(meta, ["tags", "style"]);
  const lyrics = pickFirstString(r, ["lyrics", "prompt", "description"]) || pickFirstString(meta, ["lyrics", "prompt", "description"]);
  const durationRaw = r.duration ?? meta.duration ?? r.duration_sec ?? meta.duration_sec;
  const duration = Number.isFinite(Number(durationRaw)) ? Number(durationRaw) : 0;
  const imageUrl = pickFirstString(r, ["cover_image_url", "cover_image_large_url", "image_url", "image_large_url", "cover_url", "thumbnail_url"]);
  const audioUrl = pickFirstString(r, ["audio_url", "download_url", "mp3_url", "url"]);
  const streamUrl = pickFirstString(r, ["stream_audio_url", "stream_url", "preview_url"]) || audioUrl;
  const songUrl = pickFirstString(r, ["song_url", "web_url", "page_url", "share_url"]) || (id ? `https://suno.com/song/${id}` : "");
  const status = String(r.status || r.state || meta.status || "").toLowerCase();
  const model = pickFirstString(r, ["model_name", "model", "mv", "major_model_version"]) || pickFirstString(meta, ["model", "model_name"]);
  const createdAt = pickFirstString(r, ["created_at", "createdAt"]) || pickFirstString(meta, ["created_at", "createdAt"]);
  return {
    id,
    title,
    tags,
    duration,
    lyrics,
    imageUrl,
    audioUrl,
    streamUrl,
    songUrl,
    status: status || (streamUrl || audioUrl ? "complete" : "pending"),
    model,
    createdAt,
  };
}

function isTrackReady(t) {
  if (!t) return false;
  const st = String(t.status || "").toLowerCase();
  if (st === "complete" || st === "completed" || st === "succeeded" || st === "success") {
    return true;
  }
  if (st === "streaming") {
    return !!(t.streamUrl || t.audioUrl);
  }
  if (st === "error" || st === "failed" || st === "cancelled") return false;
  if (st === "queued" || st === "submitted" || st === "pending" || st === "processing") return false;
  return !!(t.streamUrl || t.audioUrl);
}

function isTrackFailed(t) {
  if (!t) return false;
  const st = String(t.status || "").toLowerCase();
  return st === "error" || st === "failed" || st === "cancelled";
}

function createSunoMcpClient(opts) {
  const o = opts || {};
  const dataDirFn = typeof o.dataDir === "function" ? o.dataDir : () => String(o.dataDir || "");
  const getConfigFn = typeof o.getConfig === "function" ? o.getConfig : () => ({});
  const openExternalFn = typeof o.openExternal === "function" ? o.openExternal : async () => {};
  const onWarn = typeof o.onWarn === "function" ? o.onWarn : () => {};
  const endpoint = String(o.endpoint || SUNO_MCP_ENDPOINT).trim();
  const providerObj = { id: "suno_mcp", type: "suno_mcp", baseUrl: endpoint };

  const getSunoProxy = () => {
    try {
      return scopedProxy.proxyForScope(getConfigFn() || {}, "suno");
    } catch {
      return null;
    }
  };

  const client = core.createRemoteMcpClient({
    label: "Suno AI MCP",
    authSettingsHint: "请在「设置 → 网络 → Suno 官方 MCP」中先配置代理并完成浏览器登录授权",
    dataDir: dataDirFn,
    authFileName: "suno-mcp-auth.json",
    keyFileName: "suno-mcp-auth.key",
    tasksFileName: "suno-mcp-tasks.json",
    openExternal: openExternalFn,
    onWarn,
    resolveEndpoint: () => endpoint,
    resolveChannel: () => "oauth21",
    authMode: "oauth21",
    defaultScopes: SUNO_DEFAULT_SCOPES.slice(),
    getFetch: () => scopedProxy.scopedFetch(getSunoProxy()),
  });

  /* ── 活动任务取消控制 ── */
  const activeTasks = new Map();
  function ensureTaskEntry(key) {
    let ent = activeTasks.get(key);
    if (!ent) {
      ent = { cancelled: false, controllers: new Set() };
      activeTasks.set(key, ent);
    }
    return ent;
  }
  function cancel(opts2) {
    const key = String((opts2 && (opts2.nodeId || opts2.taskKey)) || "");
    if (!key) {
      for (const ent of activeTasks.values()) {
        ent.cancelled = true;
        for (const ac of ent.controllers) {
          try { ac.abort(new Error("已取消 Suno 任务")); } catch {}
        }
      }
      return { ok: true, cancelled: true };
    }
    const ent = activeTasks.get(key);
    if (!ent) return { ok: true, cancelled: false };
    ent.cancelled = true;
    for (const ac of ent.controllers) {
      try { ac.abort(new Error("已取消 Suno 任务")); } catch {}
    }
    return { ok: true, cancelled: true };
  }

  /* ── 本机 127.0.0.1 临时流式试听反代 + 磁盘缓存封面反代（/img/<hash>）── */
  let previewServer = null;
  let previewPort = 0;
  const previewTokens = new Map(); // token -> { url, createdAt }
  const registeredMediaUrls = new Set();
  const coverMap = new Map(); // sha256 -> remote image URL
  let toolsCache = null; // { list, fetchedAt }
  let quotaCache = null; // { data, fetchedAt }
  const QUOTA_CACHE_TTL_MS = 60 * 1000;

  function coverCacheDir() {
    const base = String(dataDirFn() || ".");
    return path.join(base, "suno-cover-cache");
  }

  function libraryCachePath() {
    const base = String(dataDirFn() || ".");
    return path.join(base, "suno-library-cache.json");
  }

  function readLibraryCache() {
    try {
      const fp = libraryCachePath();
      if (!fs.existsSync(fp)) {
        return { tracks: [], nextCursor: "", syncedAt: 0, downloadedIds: [], downloadedSyncedAt: 0 };
      }
      const raw = JSON.parse(fs.readFileSync(fp, "utf8"));
      return {
        tracks: Array.isArray(raw && raw.tracks) ? raw.tracks : [],
        nextCursor: typeof (raw && raw.nextCursor) === "string" ? raw.nextCursor : "",
        syncedAt: Number(raw && raw.syncedAt) || 0,
        downloadedIds: Array.isArray(raw && raw.downloadedIds)
          ? raw.downloadedIds.filter((x) => typeof x === "string" && x.trim())
          : [],
        downloadedSyncedAt: Number(raw && raw.downloadedSyncedAt) || 0,
      };
    } catch {
      return { tracks: [], nextCursor: "", syncedAt: 0, downloadedIds: [], downloadedSyncedAt: 0 };
    }
  }

  function writeLibraryCache(cache) {
    try {
      const fp = libraryCachePath();
      fs.mkdirSync(path.dirname(fp), { recursive: true });
      const dlSet = new Set(Array.isArray(cache && cache.downloadedIds) ? cache.downloadedIds : []);
      const payload = {
        tracks: (Array.isArray(cache && cache.tracks) ? cache.tracks : []).slice(0, LIBRARY_CACHE_MAX_TRACKS).map((t) => {
          const copy = Object.assign({}, t);
          if (copy.id && dlSet.has(copy.id)) copy.downloaded = true;
          // Re-mint ephemeral localhost port URL on read
          delete copy.coverProxyUrl;
          return copy;
        }),
        nextCursor: String((cache && cache.nextCursor) || ""),
        syncedAt: Number(cache && cache.syncedAt) || Date.now(),
        downloadedIds: Array.from(dlSet),
        downloadedSyncedAt: Number(cache && cache.downloadedSyncedAt) || 0,
      };
      const tmp = `${fp}.tmp.${process.pid}.${Date.now()}`;
      fs.writeFileSync(tmp, JSON.stringify(payload), "utf8");
      fs.renameSync(tmp, fp);
    } catch {}
  }

  function applyDownloadedFlags(tracks, downloadedSet) {
    const set = downloadedSet instanceof Set ? downloadedSet : new Set(downloadedSet || []);
    for (const t of tracks || []) {
      if (!t) continue;
      if (t.id && set.has(t.id)) t.downloaded = true;
      else t.downloaded = !!t.downloaded;
    }
    return tracks;
  }

  function markTrackDownloaded(trackId) {
    const id = String(trackId || "").trim();
    if (!id) return;
    const cache = readLibraryCache();
    const set = new Set(cache.downloadedIds || []);
    set.add(id);
    cache.downloadedIds = Array.from(set);
    for (const t of cache.tracks || []) {
      if (t && t.id === id) t.downloaded = true;
    }
    writeLibraryCache(cache);
  }

  function parseTrackTs(t) {
    const s = String((t && (t.createdAt || t.created_at)) || "").trim();
    if (!s) return 0;
    const n = Date.parse(s);
    return Number.isFinite(n) ? n : 0;
  }

  function mergeLibraryTracks(existing, incoming) {
    const byId = new Map();
    const order = [];
    for (const t of existing || []) {
      if (!t || !t.id) continue;
      if (!byId.has(t.id)) order.push(t.id);
      byId.set(t.id, t);
    }
    for (const t of incoming || []) {
      if (!t || !t.id) continue;
      if (!byId.has(t.id)) {
        order.unshift(t.id);
        byId.set(t.id, t);
      } else {
        const prev = byId.get(t.id);
        byId.set(t.id, Object.assign({}, prev, t, {
          lyrics: t.lyrics || prev.lyrics || "",
          tags: t.tags || prev.tags || "",
          imageUrl: t.imageUrl || prev.imageUrl || "",
          songUrl: t.songUrl || prev.songUrl || "",
          createdAt: t.createdAt || prev.createdAt || "",
          duration: t.duration || prev.duration || 0,
        }));
      }
    }
    const merged = order.map((id) => byId.get(id)).filter(Boolean);
    merged.sort((a, b) => {
      const tb = parseTrackTs(b);
      const ta = parseTrackTs(a);
      if (tb && ta && tb !== ta) return tb - ta;
      if (tb && !ta) return 1;
      if (!tb && ta) return -1;
      return 0;
    });
    return merged.slice(0, LIBRARY_CACHE_MAX_TRACKS);
  }

  function recordTracksInLibraryCache(tracks) {
    const valid = (tracks || []).filter((t) => t && t.id);
    if (!valid.length) return;
    const cache = readLibraryCache();
    cache.tracks = mergeLibraryTracks(cache.tracks, valid);
    writeLibraryCache(cache);
  }

  function coverHashForUrl(urlStr) {
    return crypto.createHash("sha256").update(String(urlStr || "")).digest("hex").slice(0, 32);
  }

  function mintCoverUrl(imageUrl, port) {
    const s = String(imageUrl || "").trim();
    if (!s || !port) return "";
    if (!registeredMediaUrls.has(s) && !isAllowedSunoHost(s)) return "";
    const hash = coverHashForUrl(s);
    coverMap.set(hash, s);
    while (coverMap.size > COVER_CACHE_MAX_ENTRIES) {
      const oldest = coverMap.keys().next().value;
      coverMap.delete(oldest);
    }
    return `http://127.0.0.1:${port}/img/${hash}`;
  }

  async function attachCoverProxyUrls(tracks) {
    const list = Array.isArray(tracks) ? tracks : [];
    if (!list.some((t) => t && t.imageUrl)) return list;
    const port = await ensurePreviewServer();
    for (const t of list) {
      if (t && t.imageUrl) {
        registerMediaUrl(t.imageUrl);
        const cu = mintCoverUrl(t.imageUrl, port);
        if (cu) t.coverProxyUrl = cu;
      }
    }
    return list;
  }

  async function handleCoverRequest(hash, res) {
    const dir = coverCacheDir();
    const binPath = path.join(dir, `${hash}.bin`);
    const ctPath = path.join(dir, `${hash}.ct`);
    try {
      if (fs.existsSync(binPath)) {
        const buf = fs.readFileSync(binPath);
        const ct = fs.existsSync(ctPath) ? fs.readFileSync(ctPath, "utf8").trim() : "image/jpeg";
        res.writeHead(200, {
          "Content-Type": ct || "image/jpeg",
          "Content-Length": String(buf.length),
          "Cache-Control": "public, max-age=86400",
          "X-Suno-Cover-Cache": "HIT",
        });
        res.end(buf);
        return;
      }
    } catch {}

    const remoteUrl = coverMap.get(hash);
    if (!remoteUrl) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Cover not found");
      return;
    }
    try {
      const r = await scopedProxy.scopedRequest(getSunoProxy(), remoteUrl, {
        method: "GET",
        timeoutMs: 20000,
        headers: { "User-Agent": "Mozilla/5.0" },
      });
      if (!r.ok) {
        res.writeHead(r.status || 502, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Cover upstream error");
        return;
      }
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > COVER_MAX_BYTES) {
        res.writeHead(413, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Cover too large");
        return;
      }
      const ct = (r.headers && r.headers.get && r.headers.get("content-type")) || "image/jpeg";
      try {
        fs.mkdirSync(dir, { recursive: true });
        const tmpBin = `${binPath}.tmp.${process.pid}.${Date.now()}`;
        const tmpCt = `${ctPath}.tmp.${process.pid}.${Date.now()}`;
        fs.writeFileSync(tmpBin, buf);
        fs.renameSync(tmpBin, binPath);
        fs.writeFileSync(tmpCt, ct, "utf8");
        fs.renameSync(tmpCt, ctPath);
      } catch {}
      res.writeHead(200, {
        "Content-Type": ct,
        "Content-Length": String(buf.length),
        "Cache-Control": "public, max-age=86400",
        "X-Suno-Cover-Cache": "MISS",
      });
      res.end(buf);
    } catch {
      res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Cover fetch failed");
    }
  }

  function prunePreviewTokens() {
    const now = Date.now();
    for (const [k, v] of previewTokens.entries()) {
      if (!v || now - v.createdAt > PREVIEW_TTL_MS) previewTokens.delete(k);
    }
    while (previewTokens.size > PREVIEW_MAX_TOKENS) {
      const oldest = previewTokens.keys().next().value;
      previewTokens.delete(oldest);
    }
  }

  function registerMediaUrl(urlStr) {
    const s = String(urlStr || "").trim();
    if (!s) return;
    try {
      const u = new URL(s);
      if (u.protocol === "https:" || u.protocol === "http:") {
        registeredMediaUrls.add(s);
      }
    } catch {}
  }

  function ensurePreviewServer() {
    if (previewServer && previewPort) return Promise.resolve(previewPort);
    return new Promise((resolve, reject) => {
      const srv = http.createServer((req, res) => {
        const cleanUrl = (req.url || "").split("?")[0];
        const imgM = /^\/img\/([a-f0-9]{32})$/.exec(cleanUrl);
        if (imgM) {
          void handleCoverRequest(imgM[1], res);
          return;
        }
        const m = /^\/preview\/([a-f0-9]{32,64})$/.exec(cleanUrl);
        if (!m) {
          res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("Not found");
          return;
        }
        const entry = previewTokens.get(m[1]);
        if (!entry || Date.now() - entry.createdAt > PREVIEW_TTL_MS) {
          previewTokens.delete(m[1]);
          res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("Preview expired");
          return;
        }
        void scopedProxy.scopedPipeToRes(getSunoProxy(), entry.url, req.headers, res, {
          method: req.method === "HEAD" ? "HEAD" : "GET",
          timeoutMs: 60000,
        });
      });
      srv.on("error", reject);
      srv.listen(0, "127.0.0.1", () => {
        previewServer = srv;
        previewPort = srv.address().port;
        resolve(previewPort);
      });
    });
  }

  async function mintPreviewUrl(trackUrl) {
    const s = String(trackUrl || "").trim();
    if (!s) throw new Error("缺少试听音频地址");
    if (!registeredMediaUrls.has(s) && !isAllowedSunoHost(s)) {
      throw new Error("出于安全限制，仅允许代理 Suno 返回或 Suno 域名的试听地址");
    }
    const port = await ensurePreviewServer();
    prunePreviewTokens();
    // Reuse non-expired token for the exact same URL so Chromium can hit HTTP cache
    const now = Date.now();
    for (const [existingTok, entry] of previewTokens.entries()) {
      if (entry && entry.url === s && now - entry.createdAt <= PREVIEW_TTL_MS) {
        entry.createdAt = now;
        return `http://127.0.0.1:${port}/preview/${existingTok}`;
      }
    }
    const token = crypto.randomBytes(16).toString("hex");
    previewTokens.set(token, { url: s, createdAt: now });
    return `http://127.0.0.1:${port}/preview/${token}`;
  }

  async function mintCoverUrlAsync(imageUrl) {
    const s = String(imageUrl || "").trim();
    if (!s) throw new Error("缺少封面图片地址");
    if (!registeredMediaUrls.has(s) && !isAllowedSunoHost(s)) {
      throw new Error("仅允许代理 Suno 域名封面图");
    }
    const port = await ensurePreviewServer();
    return mintCoverUrl(s, port);
  }

  function closePreviewServer() {
    previewTokens.clear();
    if (previewServer) {
      try { previewServer.close(); } catch {}
      previewServer = null;
      previewPort = 0;
    }
  }

  /* ── 状态 / 登录 / 登出 ── */
  async function getStatus() {
    const rec = client.getAuthRecord(providerObj);
    const proxy = getSunoProxy();
    const base = client.sanitizeStatus(providerObj, rec);
    return Object.assign({}, base, {
      ok: true,
      endpoint,
      proxyConfigured: !!proxy,
      proxyMaskedUrl: proxy ? scopedProxy.maskProxyUrl(proxy.normalized) : "",
    });
  }

  async function login(opts2) {
    const st = await client.login(providerObj, opts2 || {});
    const proxy = getSunoProxy();
    return Object.assign({}, st, {
      ok: true,
      endpoint,
      proxyConfigured: !!proxy,
      proxyMaskedUrl: proxy ? scopedProxy.maskProxyUrl(proxy.normalized) : "",
    });
  }

  function cancelLogin() {
    return client.cancelLogin(providerObj);
  }

  async function logout() {
    toolsCache = null;
    quotaCache = null;
    const st = await client.logout(providerObj);
    return Object.assign({}, st, { ok: true, endpoint });
  }

  async function listTools(opts2) {
    const o2 = opts2 || {};
    if (!o2.forceRefresh && toolsCache && Date.now() - toolsCache.fetchedAt < TOOLS_CACHE_TTL_MS) {
      return toolsCache.list;
    }
    const res = await client.listAllTools(providerObj, o2);
    const list = res instanceof Map ? Array.from(res.values()) : (Array.isArray(res) ? res : (res && res.tools) || []);
    toolsCache = { list, fetchedAt: Date.now() };
    return list;
  }

  async function recoverRecentTracksFromLibrary(optsR) {
    const {
      submittedAt,
      title,
      deadline,
      pollIntervalMs,
      taskKey,
      assertAlive,
      onProgress,
      tools,
    } = optsR;
    const libTool = findTool(tools, ["library-list", "audio-list"], /library.*list|audio.*list/i);
    if (!libTool) return [];
    const wantTitle = String(title || "").trim().toLowerCase();
    const maxTries = 6;
    for (let attempt = 0; attempt < maxTries && Date.now() < deadline; attempt++) {
      assertAlive();
      onProgress({ phase: "recovering", message: "未直接拿到任务 ID，正在从 Suno 曲库自动检索新曲目…" });
      await new Promise((r) => setTimeout(r, Math.max(2500, pollIntervalMs)));
      assertAlive();
      try {
        const args = filterArgsForTool(libTool, { limit: 6, page_size: 6 });
        const rRes = await client.callTool(providerObj, libTool.name, args, 30000, {
          abKey: taskKey,
          ensureTaskEntry,
        });
        const items = extractItemsFromPayload(rRes && rRes.parsed !== undefined ? rRes.parsed : rRes);
        const norm = items.map(normalizeTrack);
        const hits = norm.filter((t) => {
          const ts = parseTrackTs(t);
          if (ts && ts >= submittedAt - 20000) return true;
          if (!ts && wantTitle && String(t.title || "").trim().toLowerCase() === wantTitle) return true;
          return false;
        });
        if (hits.length) return hits;
      } catch {}
    }
    return [];
  }

  function recordTracksMediaUrls(tracks) {
    for (const t of tracks) {
      if (t.audioUrl) registerMediaUrl(t.audioUrl);
      if (t.streamUrl) registerMediaUrl(t.streamUrl);
      if (t.imageUrl) registerMediaUrl(t.imageUrl);
    }
  }

  function mergeTracksById(existing, incoming, orderIds) {
    const byId = new Map();
    for (const t of existing || []) {
      if (t && t.id) byId.set(t.id, t);
    }
    const extras = [];
    for (const t of incoming || []) {
      if (!t) continue;
      if (t.id) byId.set(t.id, t);
      else extras.push(t);
    }
    const out = [];
    const seen = new Set();
    for (const id of orderIds || []) {
      if (byId.has(id) && !seen.has(id)) {
        out.push(byId.get(id));
        seen.add(id);
      }
    }
    for (const [id, t] of byId.entries()) {
      if (!seen.has(id)) out.push(t);
    }
    return out.concat(extras);
  }

  function buildWaitArgs(waitTool, ids, timeoutMs) {
    const props =
      waitTool && waitTool.inputSchema && waitTool.inputSchema.properties && typeof waitTool.inputSchema.properties === "object"
        ? waitTool.inputSchema.properties
        : {};
    const has = (k) => Object.prototype.hasOwnProperty.call(props, k);
    const args = {};
    if (ids.length > 1) {
      if (has("ids")) args.ids = ids;
      else if (has("clip_ids")) args.clip_ids = ids;
      else if (has("id")) args.id = ids[0];
      else if (has("clip_id")) args.clip_id = ids[0];
    } else if (ids.length === 1) {
      if (has("id")) args.id = ids[0];
      else if (has("ids")) args.ids = ids;
      else if (has("clip_id")) args.clip_id = ids[0];
      else if (has("clip_ids")) args.clip_ids = ids;
    }
    if (has("until")) args.until = "complete";
    if (has("timeout_seconds")) args.timeout_seconds = Math.min(180, Math.floor(timeoutMs / 1000));
    return filterArgsForTool(waitTool, args);
  }

  async function waitForTracks(optsW) {
    const {
      tracks: initTracks,
      ids,
      waitTool,
      retrieveTool,
      timeoutMs,
      pollIntervalMs,
      taskKey,
      assertAlive,
      onProgress,
      waitMessage,
      pollMessage,
    } = optsW;
    let tracks = Array.isArray(initTracks) ? initTracks.slice() : [];
    const deadline = Date.now() + timeoutMs;
    let waitFailed = false;

    while (
      ids.length &&
      tracks.some((t) => !isTrackReady(t) && !isTrackFailed(t)) &&
      Date.now() < deadline
    ) {
      assertAlive();
      if (waitTool && !waitFailed) {
        onProgress({ phase: "waiting", message: waitMessage, ids });
        const pendingIds = tracks
          .filter((t) => t && t.id && !isTrackReady(t) && !isTrackFailed(t))
          .map((t) => t.id);
        const queryIds = pendingIds.length ? pendingIds : ids;
        const waitArgs = buildWaitArgs(waitTool, queryIds, Math.max(5000, deadline - Date.now()));
        try {
          const waitRes = await client.callTool(
            providerObj,
            waitTool.name,
            waitArgs,
            Math.min(120000, Math.max(10000, deadline - Date.now())),
            { abKey: taskKey, ensureTaskEntry }
          );
          assertAlive();
          const wp = waitRes && waitRes.parsed !== undefined ? waitRes.parsed : waitRes;
          const wi = extractItemsFromPayload(wp);
          if (wi.length) {
            tracks = mergeTracksById(tracks, wi.map(normalizeTrack), ids);
          }
          if (tracks.some((t) => !isTrackReady(t) && !isTrackFailed(t))) {
            // Official audio-wait returns after ~50s if still pending; loop again briefly.
            await new Promise((r) => setTimeout(r, Math.min(pollIntervalMs, 2000)));
          }
          continue;
        } catch (waitErr) {
          assertAlive();
          waitFailed = true;
          onWarn("audio-wait 失败，回退轮询 audio-retrieve：" + ((waitErr && waitErr.message) || waitErr));
        }
      }

      if (!retrieveTool) break;
      onProgress({ phase: "polling", message: pollMessage, ids });
      await new Promise((r) => setTimeout(r, pollIntervalMs));
      assertAlive();
      const rProps =
        retrieveTool.inputSchema && retrieveTool.inputSchema.properties && typeof retrieveTool.inputSchema.properties === "object"
          ? retrieveTool.inputSchema.properties
          : {};
      const batchRetrieve =
        Object.prototype.hasOwnProperty.call(rProps, "ids") ||
        Object.prototype.hasOwnProperty.call(rProps, "clip_ids");
      if (batchRetrieve) {
        const rArgs = filterArgsForTool(retrieveTool, { ids, clip_ids: ids });
        const rRes = await client.callTool(providerObj, retrieveTool.name, rArgs, 45000, {
          abKey: taskKey,
          ensureTaskEntry,
        });
        const rp = rRes && rRes.parsed !== undefined ? rRes.parsed : rRes;
        const ri = extractItemsFromPayload(rp);
        if (ri.length) tracks = mergeTracksById(tracks, ri.map(normalizeTrack), ids);
      } else {
        const pendingIds = tracks
          .filter((t) => t && t.id && !isTrackReady(t) && !isTrackFailed(t))
          .map((t) => t.id);
        const queryIds = pendingIds.length ? pendingIds : ids;
        const fetched = [];
        for (const cid of queryIds) {
          assertAlive();
          const rArgs = filterArgsForTool(retrieveTool, { id: cid, clip_id: cid });
          const rRes = await client.callTool(providerObj, retrieveTool.name, rArgs, 45000, {
            abKey: taskKey,
            ensureTaskEntry,
          });
          const rp = rRes && rRes.parsed !== undefined ? rRes.parsed : rRes;
          const ri = extractItemsFromPayload(rp);
          for (const it of ri) fetched.push(normalizeTrack(it));
        }
        if (fetched.length) tracks = mergeTracksById(tracks, fetched, ids);
      }
    }
    return tracks;
  }

  /* ── Stage 1: 生成候选曲目（previewFirst=true 时绝不调 audio-download）── */
  async function generateTracks(opts2) {
    const g = opts2 && typeof opts2 === "object" ? opts2 : {};
    const onProgress = typeof g.onProgress === "function" ? g.onProgress : () => {};
    const previewFirst = g.previewFirst !== false;
    const taskKey = String(g.nodeId || g.taskKey || `suno-${Date.now()}`);
    const ent = ensureTaskEntry(taskKey);
    ent.cancelled = false;

    const assertAlive = () => {
      if (ent.cancelled) throw new Error("已取消 Suno 生成任务");
    };

    try {
      onProgress({ phase: "discover", message: "正在连接 Suno MCP 并检查工具列表…" });
      const tools = await listTools({ abKey: taskKey, ensureTaskEntry });
      assertAlive();

      const createTool = findTool(tools, ["audio-create"], /audio.*create|create.*song|generate/i);
      if (!createTool) {
        throw new Error("Suno MCP 未返回 audio-create 工具");
      }
      const waitTool = findTool(tools, ["audio-wait"], /audio.*wait|\bwait\b/i);
      const retrieveTool = findTool(tools, ["audio-retrieve"], /audio.*retrieve|get.*audio|song.*get/i);

      const createArgs = buildCreateArgs(createTool, g);
      const excludeIds = new Set();
      if (createArgs && createArgs.idempotency_key) excludeIds.add(String(createArgs.idempotency_key));
      const submittedAt = Date.now();
      onProgress({ phase: "creating", message: "正在向 Suno 提交音乐生成任务…" });
      const createRes = await client.callTool(providerObj, createTool.name, createArgs, 90000, {
        abKey: taskKey,
        ensureTaskEntry,
      });
      assertAlive();

      const createPayload = createRes && createRes.parsed !== undefined ? createRes.parsed : createRes;
      const rawItems = extractItemsFromPayload(createPayload, { excludeIds });
      let tracks = rawItems.map(normalizeTrack);
      let ids = tracks.map((t) => t.id).filter(Boolean);

      const pollTimeoutMs = Number(g.timeoutMs) > 0 ? Number(g.timeoutMs) : 5 * 60 * 1000;
      const pollIntervalMs = Number(g.pollIntervalMs) > 0 ? Number(g.pollIntervalMs) : 4000;

      if (!ids.length) {
        onWarn("audio-create 返回未提取到 clip_ids，原始响应：" + JSON.stringify(createPayload).slice(0, 800));
        const recovered = await recoverRecentTracksFromLibrary({
          submittedAt,
          title: g.title,
          deadline: Date.now() + Math.min(pollTimeoutMs, 60000),
          pollIntervalMs,
          taskKey,
          assertAlive,
          onProgress,
          tools,
        });
        if (recovered.length) {
          tracks = recovered;
          ids = tracks.map((t) => t.id).filter(Boolean);
        }
      }

      try {
        client.recordLocalTask(providerObj, {
          taskId: ids.join(",") || String(Date.now()),
          title: String(g.title || g.prompt || "").slice(0, 60),
          status: ids.length ? "submitted" : "unknown",
          ids,
          createdAt: Date.now(),
        });
      } catch {}

      tracks = await waitForTracks({
        tracks,
        ids,
        waitTool,
        retrieveTool,
        timeoutMs: pollTimeoutMs,
        pollIntervalMs,
        taskKey,
        assertAlive,
        onProgress,
        waitMessage: "正在等待 Suno 生成完成…",
        pollMessage: "正在获取 Suno 生成进度…",
      });

      assertAlive();
      recordTracksMediaUrls(tracks);

      if (!tracks.length) {
        throw new Error("Suno 未返回任何曲目结果");
      }
      if (tracks.every(isTrackFailed)) {
        throw new Error("Suno 生成失败，请调整提示词或歌词后重试");
      }

      quotaCache = null;
      const dlSet = new Set(readLibraryCache().downloadedIds || []);
      applyDownloadedFlags(tracks, dlSet);
      recordTracksInLibraryCache(tracks);
      await attachCoverProxyUrls(tracks);

      if (previewFirst) {
        onProgress({ phase: "preview_ready", message: "候选曲目已就绪，请试听后采纳", count: tracks.length });
        return {
          ok: true,
          stage: "preview",
          tracks,
        };
      }

      const firstReady = tracks.find(isTrackReady) || tracks[0];
      const dl = await downloadTrack({
        trackId: firstReady.id,
        audioUrl: firstReady.audioUrl || firstReady.streamUrl,
        format: g.format || "mp3",
        title: firstReady.title,
        destDir: g.destDir,
        nodeId: g.nodeId,
        onProgress,
      });
      return {
        ok: true,
        stage: "downloaded",
        tracks,
        selectedTrack: firstReady,
        path: dl.path,
        ext: dl.ext,
        bytes: dl.bytes,
      };
    } finally {
      activeTasks.delete(taskKey);
    }
  }

  /* ── Stage 2: 按需调用 audio-download 并通过 Suno 专用代理流式落盘 ── */
  async function downloadTrack(opts2) {
    const d = opts2 && typeof opts2 === "object" ? opts2 : {};
    const onProgress = typeof d.onProgress === "function" ? d.onProgress : () => {};
    const format = String(d.format || "mp3").toLowerCase() === "wav" ? "wav" : "mp3";
    const trackId = String(d.trackId || "").trim();
    const destDir = String(d.destDir || "").trim();
    if (!destDir) throw new Error("缺少下载目标目录 destDir");
    fs.mkdirSync(destDir, { recursive: true });

    let downloadUrl = String(d.audioUrl || "").trim();
    let inlineBase64 = "";

    // Prefer official MCP audio-download tool when trackId is available.
    if (trackId) {
      onProgress({ phase: "downloading", message: `正在请求 Suno 官方下载链接 (${format.toUpperCase()})…` });
      try {
        const tools = await listTools();
        const dlTool = findTool(tools, ["audio-download"], /audio.*download|download/i);
        if (dlTool) {
          let payload = null;
          for (let attempt = 0; attempt < 4; attempt++) {
            const dlArgs = filterArgsForTool(dlTool, {
              id: trackId,
              clip_id: trackId,
              audio_id: trackId,
              format,
              file_format: format,
              confirm: d.confirm === true,
            });
            const res = await client.callTool(providerObj, dlTool.name, dlArgs, 60000);
            payload = res && res.parsed !== undefined ? res.parsed : res;
            if (payload && typeof payload === "object" && String(payload.status || "").toLowerCase() === "processing" && attempt < 3) {
              onProgress({ phase: "downloading", message: `Suno 正在准备 ${format.toUpperCase()} 文件…` });
              await new Promise((r) => setTimeout(r, 2000));
              continue;
            }
            break;
          }
          if (payload && typeof payload === "object") {
            if (payload.requires_credit && d.confirm !== true) {
              return {
                ok: false,
                requiresCredit: true,
                trackId,
                format,
                error: "该曲目尚未解锁下载，继续下载将消耗 1 个 Suno 下载额度",
              };
            }
            const urlFromTool = pickFirstString(payload, ["download_url", "url", "audio_url", "file_url", "signed_url"]);
            if (urlFromTool) {
              downloadUrl = urlFromTool;
              registerMediaUrl(downloadUrl);
            }
            const b64 = pickFirstString(payload, ["base64", "data_base64", "audio_base64"]);
            if (b64) inlineBase64 = b64;
          } else if (typeof payload === "string" && /^https?:\/\//i.test(payload.trim())) {
            downloadUrl = payload.trim();
            registerMediaUrl(downloadUrl);
          }
        }
      } catch (err) {
        if (!downloadUrl) throw err;
        onWarn("audio-download 调用失败，回退直链下载：" + ((err && err.message) || err));
      }
    }

    const baseName = `${sanitizeFileBase(d.title)}-${(trackId || Date.now().toString(36)).slice(0, 12)}.${format}`;
    const destPath = path.join(destDir, baseName);

    if (inlineBase64) {
      const buf = Buffer.from(inlineBase64.replace(/^data:audio\/[^;]+;base64,/, ""), "base64");
      const tmp = `${destPath}.tmp.${process.pid}.${Date.now()}`;
      fs.writeFileSync(tmp, buf);
      fs.renameSync(tmp, destPath);
      if (trackId) markTrackDownloaded(trackId);
      quotaCache = null;
      return { ok: true, path: destPath, ext: format, format, bytes: buf.length, trackId, title: d.title || "", downloaded: true };
    }

    if (!downloadUrl) {
      throw new Error("未获取到可用的 Suno 音频下载地址");
    }

    onProgress({ phase: "downloading", message: `正在通过 Suno 专用代理下载 ${format.toUpperCase()}…` });
    const dlRes = await scopedProxy.scopedDownloadToFile(getSunoProxy(), downloadUrl, destPath, {
      onProgress: (p) => onProgress({ phase: "downloading", downloaded: p.downloaded, total: p.total }),
      timeoutMs: 180000,
    });
    if (trackId) markTrackDownloaded(trackId);
    quotaCache = null;
    return {
      ok: true,
      path: dlRes.path,
      ext: format,
      format,
      bytes: dlRes.bytes,
      trackId,
      title: d.title || "",
      downloaded: true,
    };
  }

  /* ── Stage 1b: 续写曲目（Extend）：优先调 audio-extend，无则回退 audio-create(continue_clip_id/continue_at) ── */
  async function extendTrack(opts2) {
    const g = opts2 && typeof opts2 === "object" ? opts2 : {};
    const onProgress = typeof g.onProgress === "function" ? g.onProgress : () => {};
    const previewFirst = g.previewFirst !== false;
    const taskKey = String(g.nodeId || g.taskKey || `suno-ext-${Date.now()}`);
    const ent = ensureTaskEntry(taskKey);
    ent.cancelled = false;
    const assertAlive = () => {
      if (ent.cancelled) throw new Error("已取消 Suno 续写任务");
    };
    const clipId = String(g.continueClipId || g.trackId || "").trim();
    if (!clipId) throw new Error("缺少要续写的曲目 ID");

    try {
      onProgress({ phase: "discover", message: "正在检查 Suno 续写工具…" });
      const tools = await listTools({ abKey: taskKey, ensureTaskEntry });
      assertAlive();
      const extendTool =
        findTool(tools, ["audio-extensions-create", "audio-extend"], /audio.*extension|audio.*extend|extend/i) ||
        findTool(tools, ["audio-create"], /audio.*create|create.*song|generate/i);
      if (!extendTool) {
        throw new Error("Suno MCP 未返回 audio-extend 或 audio-create 工具");
      }
      const waitTool = findTool(tools, ["audio-wait"], /audio.*wait|\bwait\b/i);
      const retrieveTool = findTool(tools, ["audio-retrieve"], /audio.*retrieve|get.*audio|song.*get/i);

      const extArgs = buildCreateArgs(extendTool, Object.assign({}, g, { continueClipId: clipId }));
      const excludeIds = new Set([clipId]);
      if (extArgs && extArgs.idempotency_key) excludeIds.add(String(extArgs.idempotency_key));
      const submittedAt = Date.now();
      onProgress({ phase: "extending", message: "正在提交 Suno 续写任务…" });
      const createRes = await client.callTool(providerObj, extendTool.name, extArgs, 90000, {
        abKey: taskKey,
        ensureTaskEntry,
      });
      assertAlive();
      const createPayload = createRes && createRes.parsed !== undefined ? createRes.parsed : createRes;
      let tracks = extractItemsFromPayload(createPayload, { excludeIds }).map(normalizeTrack);
      let ids = tracks.map((t) => t.id).filter(Boolean);

      const pollTimeoutMs = Number(g.timeoutMs) > 0 ? Number(g.timeoutMs) : 5 * 60 * 1000;
      const pollIntervalMs = Number(g.pollIntervalMs) > 0 ? Number(g.pollIntervalMs) : 4000;

      if (!ids.length) {
        onWarn("audio-extensions-create 返回未提取到 clip_ids，原始响应：" + JSON.stringify(createPayload).slice(0, 800));
        const recovered = await recoverRecentTracksFromLibrary({
          submittedAt,
          title: g.title,
          deadline: Date.now() + Math.min(pollTimeoutMs, 60000),
          pollIntervalMs,
          taskKey,
          assertAlive,
          onProgress,
          tools,
        });
        if (recovered.length) {
          tracks = recovered;
          ids = tracks.map((t) => t.id).filter(Boolean);
        }
      }

      tracks = await waitForTracks({
        tracks,
        ids,
        waitTool,
        retrieveTool,
        timeoutMs: pollTimeoutMs,
        pollIntervalMs,
        taskKey,
        assertAlive,
        onProgress,
        waitMessage: "正在等待 Suno 续写完成…",
        pollMessage: "正在获取 Suno 续写进度…",
      });

      assertAlive();
      recordTracksMediaUrls(tracks);
      if (!tracks.length) throw new Error("Suno 续写未返回任何曲目结果");

      quotaCache = null;
      const dlSet = new Set(readLibraryCache().downloadedIds || []);
      applyDownloadedFlags(tracks, dlSet);
      recordTracksInLibraryCache(tracks);
      await attachCoverProxyUrls(tracks);

      if (previewFirst) {
        onProgress({ phase: "preview_ready", message: "续写候选已就绪，请试听并采纳", count: tracks.length });
        return { ok: true, stage: "preview", tracks };
      }
      const firstReady = tracks.find(isTrackReady) || tracks[0];
      const dl = await downloadTrack({
        trackId: firstReady.id,
        audioUrl: firstReady.audioUrl || firstReady.streamUrl,
        format: g.format || "mp3",
        title: firstReady.title,
        destDir: g.destDir,
        nodeId: g.nodeId,
        onProgress,
      });
      return { ok: true, stage: "downloaded", tracks, selectedTrack: firstReady, path: dl.path, ext: dl.ext, bytes: dl.bytes };
    } finally {
      activeTasks.delete(taskKey);
    }
  }

  async function syncDownloadedIds(tools, cache) {
    try {
      const libTool = findTool(tools, ["library-list", "audio-list"], /library.*list|audio.*list/i);
      if (!libTool) return;
      const props =
        libTool.inputSchema && libTool.inputSchema.properties && typeof libTool.inputSchema.properties === "object"
          ? libTool.inputSchema.properties
          : {};
      if (!Object.prototype.hasOwnProperty.call(props, "downloaded")) return;
      const known = new Set(cache.downloadedIds || []);
      const isInitial = !cache.downloadedSyncedAt;
      const maxPages = isInitial ? 4 : 1;
      let cursor = "";
      for (let page = 0; page < maxPages; page++) {
        const args = filterArgsForTool(libTool, {
          downloaded: true,
          limit: 50,
          cursor: cursor || undefined,
        });
        const res = await client.callTool(providerObj, libTool.name, args, 30000);
        const payload = res && res.parsed !== undefined ? res.parsed : res;
        const items = extractItemsFromPayload(payload).map(normalizeTrack);
        if (!items.length) break;
        let sawKnown = false;
        for (const it of items) {
          if (!it || !it.id) continue;
          if (known.has(it.id)) sawKnown = true;
          else known.add(it.id);
        }
        const nextCur = extractNextCursor(payload);
        if (!nextCur || (!isInitial && sawKnown)) break;
        cursor = nextCur;
      }
      cache.downloadedIds = Array.from(known);
      cache.downloadedSyncedAt = Date.now();
    } catch {}
  }

  /* ── 曲库检索（本地磁盘缓存 + 增量同步 + 已解锁标记 + 分页 + 封面代理缓存）── */
  async function listLibrary(opts2) {
    const l = opts2 && typeof opts2 === "object" ? opts2 : {};
    const query = String(l.query || "").trim();
    const limit = Math.max(1, Math.min(100, Number(l.limit) || (query ? 25 : 20)));
    const mode = String(l.mode || (query ? "search" : "incremental")).toLowerCase();
    const cache = readLibraryCache();

    const filterLocal = (arr) => {
      if (!query) return arr;
      const qLow = query.toLowerCase();
      return (arr || []).filter(
        (t) =>
          t &&
          (String(t.title || "").toLowerCase().includes(qLow) ||
            String(t.tags || "").toLowerCase().includes(qLow) ||
            String(t.id || "").toLowerCase().includes(qLow))
      );
    };

    if (mode === "cache") {
      const tracks = filterLocal(cache.tracks).slice(0, Math.max(limit, cache.tracks.length));
      applyDownloadedFlags(tracks, new Set(cache.downloadedIds || []));
      recordTracksMediaUrls(tracks);
      await attachCoverProxyUrls(tracks);
      return {
        ok: true,
        source: "cache",
        tracks,
        hasMore: !!cache.nextCursor,
        nextCursor: cache.nextCursor,
        syncedAt: cache.syncedAt,
        addedCount: 0,
        warning: "",
      };
    }

    let warning = "";
    let addedCount = 0;

    try {
      const tools = await listTools();
      if (query || mode === "search") {
        const searchTool = findTool(tools, ["library-search", "library-list", "audio-list"], /library.*search|library.*list|audio.*list|search.*song/i);
        let remoteTracks = [];
        if (searchTool) {
          const args = filterArgsForTool(searchTool, { query, q: query, keyword: query, limit, page_size: limit });
          const res = await client.callTool(providerObj, searchTool.name, args, 45000);
          const payload = res && res.parsed !== undefined ? res.parsed : res;
          remoteTracks = extractItemsFromPayload(payload).map(normalizeTrack);
        }
        if (remoteTracks.length) {
          const prevIds = new Set(cache.tracks.map((t) => t.id));
          addedCount = remoteTracks.filter((t) => t.id && !prevIds.has(t.id)).length;
          cache.tracks = mergeLibraryTracks(cache.tracks, remoteTracks);
          writeLibraryCache(cache);
        }
        const combined = mergeLibraryTracks(filterLocal(cache.tracks), remoteTracks);
        applyDownloadedFlags(combined, new Set(cache.downloadedIds || []));
        recordTracksMediaUrls(combined);
        await attachCoverProxyUrls(combined);
        return {
          ok: true,
          source: remoteTracks.length ? "remote" : "cache",
          tracks: combined,
          hasMore: !!cache.nextCursor,
          nextCursor: cache.nextCursor,
          syncedAt: cache.syncedAt,
          addedCount,
          warning: "",
        };
      }

      const libTool = findTool(tools, ["library-list", "library-search", "audio-list", "library-get"], /library.*list|audio.*list|library.*get|library.*search/i);
      if (libTool) {
        if (mode === "more") {
          const cur = String(l.cursor || cache.nextCursor || "").trim();
          const args = filterArgsForTool(libTool, { cursor: cur || undefined, limit, page_size: limit });
          const res = await client.callTool(providerObj, libTool.name, args, 45000);
          const payload = res && res.parsed !== undefined ? res.parsed : res;
          const items = extractItemsFromPayload(payload).map(normalizeTrack);
          const prevIds = new Set(cache.tracks.map((t) => t.id));
          addedCount = items.filter((t) => t.id && !prevIds.has(t.id)).length;
          cache.tracks = mergeLibraryTracks(cache.tracks, items);
          cache.nextCursor = extractNextCursor(payload);
          cache.syncedAt = Date.now();
          applyDownloadedFlags(cache.tracks, new Set(cache.downloadedIds || []));
          writeLibraryCache(cache);
          recordTracksMediaUrls(cache.tracks);
          await attachCoverProxyUrls(cache.tracks);
          return {
            ok: true,
            source: "remote",
            tracks: cache.tracks,
            hasMore: !!cache.nextCursor,
            nextCursor: cache.nextCursor,
            syncedAt: cache.syncedAt,
            addedCount,
            warning: "",
          };
        }

        // Incremental (default) or full
        const knownIds = mode === "full" ? new Set() : new Set(cache.tracks.map((t) => t.id));
        const isFirstSync = knownIds.size === 0;
        const pageSize = isFirstSync ? Math.max(12, Math.min(limit, 30)) : 12;
        const fetched = [];
        let cursor = "";
        let lastNextCursor = "";
        const maxPages = isFirstSync ? 1 : 3;

        for (let page = 0; page < maxPages; page++) {
          const args = filterArgsForTool(libTool, {
            cursor: cursor || undefined,
            limit: pageSize,
            page_size: pageSize,
          });
          const res = await client.callTool(providerObj, libTool.name, args, 45000);
          const payload = res && res.parsed !== undefined ? res.parsed : res;
          const pageItems = extractItemsFromPayload(payload).map(normalizeTrack);
          lastNextCursor = extractNextCursor(payload);
          if (!pageItems.length) break;
          fetched.push(...pageItems);
          if (!isFirstSync && pageItems.some((t) => t.id && knownIds.has(t.id))) {
            break; // Reached already-cached tracks — stop incremental scan!
          }
          if (!lastNextCursor) break;
          cursor = lastNextCursor;
        }

        if (fetched.length) {
          const prevIds = new Set(cache.tracks.map((t) => t.id));
          addedCount = fetched.filter((t) => t.id && !prevIds.has(t.id)).length;
          cache.tracks = mode === "full"
            ? mergeLibraryTracks([], fetched)
            : mergeLibraryTracks(cache.tracks, fetched);
          if (isFirstSync || mode === "full" || !cache.nextCursor) {
            cache.nextCursor = lastNextCursor;
          }
          await syncDownloadedIds(tools, cache);
          cache.syncedAt = Date.now();
          applyDownloadedFlags(cache.tracks, new Set(cache.downloadedIds || []));
          writeLibraryCache(cache);
          recordTracksMediaUrls(cache.tracks);
          await attachCoverProxyUrls(cache.tracks);
          return {
            ok: true,
            source: "remote",
            tracks: cache.tracks,
            hasMore: !!cache.nextCursor,
            nextCursor: cache.nextCursor,
            syncedAt: cache.syncedAt,
            addedCount,
            warning: "",
          };
        }
      }
    } catch (err) {
      warning = String((err && err.message) || err);
    }

    if (cache.tracks.length) {
      const tracks = filterLocal(cache.tracks);
      recordTracksMediaUrls(tracks);
      await attachCoverProxyUrls(tracks);
      return {
        ok: true,
        source: "cache",
        tracks,
        hasMore: !!cache.nextCursor,
        nextCursor: cache.nextCursor,
        syncedAt: cache.syncedAt,
        addedCount: 0,
        warning,
      };
    }

    const local = client.listLocalTasks(providerObj) || [];
    const qLow = query.toLowerCase();
    const tracks = local
      .filter((item) => !qLow || String(item.title || "").toLowerCase().includes(qLow) || String(item.taskId || "").toLowerCase().includes(qLow))
      .slice(0, limit)
      .map((item) => ({
        id: Array.isArray(item.ids) && item.ids[0] ? item.ids[0] : String(item.taskId || ""),
        title: String(item.title || item.taskId || "Suno 曲目"),
        tags: "",
        duration: 0,
        lyrics: "",
        imageUrl: "",
        audioUrl: "",
        streamUrl: "",
        songUrl: Array.isArray(item.ids) && item.ids[0] ? `https://suno.com/song/${item.ids[0]}` : "",
        status: String(item.status || "submitted"),
        model: "",
        createdAt: item.createdAt ? new Date(item.createdAt).toISOString() : "",
      }));

    return { ok: true, source: "local", tracks, hasMore: false, nextCursor: "", syncedAt: 0, addedCount: 0, warning };
  }

  async function listModels(opts2) {
    const rec = client.getAuthRecord(providerObj);
    if (!rec || !rec.accessToken) {
      return { ok: false, error: "请先登录 Suno 账号后再获取可用模型列表" };
    }
    try {
      const tools = await listTools(opts2 || {});
      const usageTool = findTool(tools, ["account-usage"], /account.*usage/i);
      if (!usageTool) {
        return { ok: false, error: "Suno MCP 未返回 account-usage 工具，无法读取可用模型列表" };
      }
      const usageRes = await client.callTool(providerObj, usageTool.name, {}, 30000);
      const usage = usageRes && usageRes.parsed !== undefined ? usageRes.parsed : usageRes;
      const rawAllowed = Array.isArray(usage && usage.allowed_models) ? usage.allowed_models : [];
      const cleaned = [];
      const seen = new Set();
      for (const item of rawAllowed) {
        const id = String(item || "").trim();
        if (id && !seen.has(id)) {
          seen.add(id);
          cleaned.push(id);
        }
      }
      // API returns ascending order (e.g. v6-mini, v6, v6-wild, v6.1, v6.1-wild); show newest first
      const newestFirst = cleaned.slice().reverse();
      const models = ["suno-auto", ...newestFirst.filter((id) => id !== "suno-auto")];
      const acct = (usage && usage.suno_account) || null;
      const planName = acct && acct.plan && acct.plan.name ? String(acct.plan.name) : "";
      const meta = models.map((id) => ({
        id,
        name: id === "suno-auto" ? "suno-auto（账号默认）" : id,
        kind: "music",
        note:
          id === "suno-auto"
            ? "账号默认模型（不传 model，由 Suno 自动选择）"
            : planName
              ? `Suno MCP 可用模型 · ${planName}`
              : "Suno MCP 可用模型",
      }));
      return { ok: true, models, meta, account: acct };
    } catch (err) {
      return { ok: false, error: (err && err.message) || String(err) };
    }
  }

  async function getQuota(opts2) {
    const o2 = opts2 || {};
    const rec = client.getAuthRecord(providerObj);
    if (!rec || !rec.accessToken) {
      return { ok: true, loggedIn: false };
    }
    if (!o2.force && quotaCache && Date.now() - quotaCache.fetchedAt < QUOTA_CACHE_TTL_MS) {
      return quotaCache.data;
    }
    try {
      const tools = await listTools();
      const usageTool = findTool(tools, ["account-usage"], /account.*usage/i);
      if (!usageTool) {
        return { ok: false, error: "Suno MCP 未返回 account-usage 工具" };
      }
      const usageRes = await client.callTool(providerObj, usageTool.name, {}, 30000);
      const usage = usageRes && usageRes.parsed !== undefined ? usageRes.parsed : usageRes;
      const acct = (usage && usage.suno_account) || {};
      const data = {
        ok: true,
        loggedIn: true,
        creditsRemaining: acct.credits_remaining ?? null,
        downloadCreditsRemaining: acct.download_credits_remaining ?? null,
        monthlyLimit: acct.monthly_limit ?? null,
        monthlyUsage: acct.monthly_usage ?? null,
        planName: acct.plan && acct.plan.name ? String(acct.plan.name) : "",
        updatedAt: Date.now(),
      };
      quotaCache = { data, fetchedAt: Date.now() };
      return data;
    } catch (err) {
      return { ok: false, error: (err && err.message) || String(err) };
    }
  }

  return {
    getStatus,
    login,
    cancelLogin,
    logout,
    listTools,
    listModels,
    getQuota,
    generateTracks,
    extendTrack,
    listLibrary,
    downloadTrack,
    cancel,
    mintPreviewUrl,
    mintCoverUrl: mintCoverUrlAsync,
    closePreviewServer,
    _internal: {
      isAllowedSunoHost,
      normalizeTrack,
      extractItemsFromPayload,
      extractNextCursor,
      mergeLibraryTracks,
      buildCreateArgs,
      findTool,
      registerMediaUrl,
    },
  };
}

module.exports = {
  SUNO_MCP_ENDPOINT,
  SUNO_DEFAULT_SCOPES,
  createSunoMcpClient,
  isAllowedSunoHost,
  normalizeTrack,
};
