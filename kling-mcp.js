"use strict";

/**
 * 可灵 AI（Kling AI）官方远程 MCP 客户端 + OAuth 2.1 凭据管理（零外部依赖）
 * -----------------------------------------------------------------------------
 * 1. 区域通道：
 *    - cn     : https://klingai.com/mcp/plugin（国内版）
 *    - global : https://kling.ai/mcp/plugin（国际版）
 *    - custom : 用户自填 MCP 端点
 * 2. OAuth 2.1（RFC 9728 / RFC 8414 / RFC 7591 DCR / RFC 7636 PKCE S256 / RFC 8252 回环）：
 *    - 凭据使用 AES-256-GCM + 本机密钥（%APPDATA%\pipeline-console\kling-mcp-auth.key）加密落盘
 *      至 kling-mcp-auth.json；明文 token 只留在主进程，绝不回传渲染层。
 *    - 国内版与国际版账号/token 严格按 endpoint 主机隔离。
 * 3. Streamable HTTP MCP 客户端：
 *    - 兼容 application/json 与 text/event-stream（SSE）响应；
 *    - 自动维护 Mcp-Session-Id、401 自动 refresh_token 重试、404 自动重新 initialize；
 *    - 严格以 live tools/list 与 who_am_i.availableModels 为权威契约执行 file_upload、生成、query_tasks。
 */

const fs = require("fs");
const path = require("path");
const http = require("http");
const crypto = require("crypto");

const KLING_MCP_CHANNELS = [
  {
    id: "cn",
    name: "可灵 AI · 国内版",
    host: "klingai.com",
    baseUrl: "https://klingai.com/mcp/plugin",
    webUrl: "https://klingai.com/app",
    membershipUrl: "https://klingai.com/app/membership/membership-plan?r=26",
  },
  {
    id: "global",
    name: "Kling AI · 国际版",
    host: "kling.ai",
    baseUrl: "https://kling.ai/mcp/plugin",
    webUrl: "https://kling.ai/app",
    membershipUrl: "https://kling.ai/app/membership/membership-plan",
  },
];
const KLING_MCP_CHANNEL_CUSTOM = "custom";
const KLING_MCP_DEFAULT_CHANNEL = "cn";
const KLING_MCP_DEFAULT_BASE_URL = KLING_MCP_CHANNELS[0].baseUrl;

const AUTH_FILE_NAME = "kling-mcp-auth.json";
const KEY_FILE_NAME = "kling-mcp-auth.key";
const TASKS_FILE_NAME = "kling-mcp-tasks.json";
const MCP_PROTOCOL_VERSION = "2025-03-26";
const CAP_CACHE_TTL_MS = 10 * 60 * 1000;
const REFRESH_SKEW_MS = 120 * 1000;
const MAX_TASK_HISTORY = 50;

const VIDEO_TOOLS_ORDER = [
  "text_to_video",
  "image_to_video",
  "omni_ref_video",
  "motion_control",
  "draft_to_final_video",
];

const MODEL_PRIORITY = [
  "kling-video-v4_5_preview",
  "kling-video-v4_0",
  "kling-video-v4_0_flash",
];

function klingMcpChannelById(id) {
  const v = String(id || "").trim().toLowerCase();
  return KLING_MCP_CHANNELS.find((c) => c.id === v) || null;
}

function normalizeKlingMcpBaseUrl(raw) {
  let base = String(raw == null ? "" : raw).trim().replace(/\s+/g, "");
  if (!base) return "";
  if (!/^https?:\/\/[^\s/]+/i.test(base)) return "";
  base = base.replace(/\/+$/, "");
  let parsed = null;
  try {
    parsed = new URL(base);
  } catch {
    return "";
  }
  if (!parsed.pathname || parsed.pathname === "/") {
    return parsed.origin + "/mcp/plugin";
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, "");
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
      if (u.hostname.toLowerCase() === c.host && /^\/mcp(\/plugin)?$/i.test(u.pathname)) {
        return c.id;
      }
    } catch {}
  }
  return KLING_MCP_CHANNEL_CUSTOM;
}

function resolveKlingMcpEndpoint(provider) {
  const p = provider || {};
  const picked = klingMcpChannelById(p.videoChannel);
  if (picked) return picked.baseUrl;
  const norm = normalizeKlingMcpBaseUrl(p.baseUrl);
  if (norm) return norm;
  return KLING_MCP_DEFAULT_BASE_URL;
}

function endpointOriginKey(endpoint) {
  try {
    const u = new URL(String(endpoint || ""));
    return u.origin.toLowerCase();
  } catch {
    return String(endpoint || "").trim().toLowerCase();
  }
}

function atomicWrite(file, content, enc) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp" + process.pid + "-" + Date.now();
  fs.writeFileSync(tmp, content, enc);
  fs.renameSync(tmp, file);
}

function readJsonSafe(file, fallback) {
  try {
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
  const ms = BigInt(Date.now());
  const bytes = crypto.randomBytes(16);
  bytes[0] = Number((ms >> 40n) & 0xffn);
  bytes[1] = Number((ms >> 32n) & 0xffn);
  bytes[2] = Number((ms >> 24n) & 0xffn);
  bytes[3] = Number((ms >> 16n) & 0xffn);
  bytes[4] = Number((ms >> 8n) & 0xffn);
  bytes[5] = Number(ms & 0xffn);
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return (
    hex.slice(0, 8) +
    "-" +
    hex.slice(8, 12) +
    "-" +
    hex.slice(12, 16) +
    "-" +
    hex.slice(16, 20) +
    "-" +
    hex.slice(20)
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
  const raw = String(headerVal || "");
  if (!raw) return {};
  const out = {};
  const re = /([a-zA-Z_][a-zA-Z0-9_-]*)=("([^"]*)"|([^\s,]+))/g;
  let m;
  while ((m = re.exec(raw))) {
    out[m[1].toLowerCase()] = m[3] != null ? m[3] : m[4] || "";
  }
  return out;
}

function parseSseFrames(text, targetId) {
  const normalized = String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const blocks = normalized.split(/\n\n+/);
  const messages = [];
  for (const block of blocks) {
    if (!block.trim()) continue;
    const dataLines = [];
    for (const line of block.split("\n")) {
      if (line.startsWith(":")) continue;
      if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).replace(/^ /, ""));
      }
    }
    if (!dataLines.length) continue;
    const payload = dataLines.join("\n").trim();
    if (!payload || payload === "[DONE]") continue;
    try {
      const parsed = JSON.parse(payload);
      if (Array.isArray(parsed)) {
        for (const item of parsed) messages.push(item);
      } else {
        messages.push(parsed);
      }
    } catch {}
  }
  if (targetId !== undefined && targetId !== null) {
    const hit = messages.find((m) => m && m.id === targetId);
    if (hit) return hit;
  }
  return messages.find((m) => m && (m.result !== undefined || m.error !== undefined)) || messages[0] || null;
}

function extractMcpToolPayload(rpcResult) {
  if (!rpcResult || typeof rpcResult !== "object") return { ok: true, data: {} };
  const isError = !!rpcResult.isError;
  let data = rpcResult.structuredContent && typeof rpcResult.structuredContent === "object"
    ? rpcResult.structuredContent
    : null;
  const textParts = [];
  if (Array.isArray(rpcResult.content)) {
    for (const c of rpcResult.content) {
      if (c && c.type === "text" && typeof c.text === "string") {
        textParts.push(c.text);
      }
    }
  }
  const rawText = textParts.join("\n").trim();
  if (!data && rawText) {
    try {
      const parsed = JSON.parse(rawText);
      if (parsed && typeof parsed === "object") data = parsed;
    } catch {}
  }
  if (isError) {
    const errText =
      (data && (data.message || data.error || data.errMsg || data.detail)) ||
      rawText ||
      "可灵 MCP 工具调用失败";
    return { ok: false, error: String(errText), data: data || {}, rawText };
  }
  return { ok: true, data: data || (rawText ? { text: rawText } : {}), rawText };
}

function formatKlingError(msg, provider) {
  const raw = String(msg || "").trim();
  const ch = klingMcpChannelById(klingMcpChannelOf(provider));
  const memberUrl = (ch && ch.membershipUrl) || KLING_MCP_CHANNELS[0].membershipUrl;
  const webUrl = (ch && ch.webUrl) || KLING_MCP_CHANNELS[0].webUrl;
  if (/AUTH\.MembershipNeed|not available for the current account tier/i.test(raw)) {
    return `${raw}（当前账号会员等级暂不支持该分辨率/时长/模型，可前往 ${memberUrl} 升级会员，或切换为实时可用分辨率如 480p / 10s 或其他可用模型如 kling-video-v4_0）`;
  }
  if (/credit|insufficient|灵感值|余额/i.test(raw) && !/http/i.test(raw)) {
    return `${raw}（可前往 ${webUrl} 查看或充值灵感值后继续）`;
  }
  return raw;
}

function extractVideoModelsFromWhoAmI(whoAmI) {
  const avail = (whoAmI && whoAmI.availableModels) || {};
  const byId = new Map();
  for (const [toolName, toolInfo] of Object.entries(avail)) {
    if (!VIDEO_TOOLS_ORDER.includes(toolName)) continue;
    const models = Array.isArray(toolInfo && toolInfo.models) ? toolInfo.models : [];
    for (const m of models) {
      const id = String((m && (m.model || m.id)) || "").trim();
      if (!id) continue;
      if (!byId.has(id)) {
        byId.set(id, {
          id,
          name: String((m && m.name) || id),
          video: true,
          tools: [],
          description: String((m && m.description) || ""),
          defaults: {},
        });
      }
      const ent = byId.get(id);
      if (!ent.tools.includes(toolName)) ent.tools.push(toolName);
      if (Array.isArray(m && m.arguments)) {
        for (const a of m.arguments) {
          if (a && a.name && a.default !== undefined && ent.defaults[a.name] === undefined) {
            ent.defaults[a.name] = a.default;
          }
        }
      }
    }
  }
  const list = Array.from(byId.values());
  list.sort((a, b) => {
    const ia = MODEL_PRIORITY.indexOf(a.id);
    const ib = MODEL_PRIORITY.indexOf(b.id);
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0) return -1;
    if (ib >= 0) return 1;
    return a.id.localeCompare(b.id);
  });
  return {
    models: list.map((m) => m.id),
    meta: list.map((m) => ({
      id: m.id,
      name: m.name,
      video: true,
      tools: m.tools,
      defaults: m.defaults,
      description: m.description,
    })),
  };
}

function findModelDecl(whoAmI, toolName, modelId) {
  const avail = (whoAmI && whoAmI.availableModels) || {};
  const info = avail[toolName];
  if (!info || !Array.isArray(info.models)) return null;
  const want = String(modelId || "").trim();
  if (!want) {
    const defId = String(info.defaultModel || "").trim();
    return info.models.find((m) => String((m && (m.model || m.id)) || "") === defId) || info.models[0] || null;
  }
  return (
    info.models.find((m) => {
      if (!m) return false;
      if (String(m.model || m.id || "") === want) return true;
      if (Array.isArray(m.aliases) && m.aliases.includes(want)) return true;
      return false;
    }) || null
  );
}

function resolveModelCandidate(specModel, whoAmI, toolsByName) {
  const want = String(specModel || "").trim();
  const avail = (whoAmI && whoAmI.availableModels) || {};
  const availableToolNames = VIDEO_TOOLS_ORDER.filter((t) => toolsByName.has(t) && avail[t]);
  if (!availableToolNames.length) {
    throw new Error("当前可灵账号未返回任何可用的视频生成工具（请检查账号权限或刷新状态）");
  }
  if (!want) {
    const extracted = extractVideoModelsFromWhoAmI(whoAmI);
    if (!extracted.models.length) {
      throw new Error("当前可灵账号未返回可用的视频模型");
    }
    return extracted.models[0];
  }
  for (const t of availableToolNames) {
    const decl = findModelDecl(whoAmI, t, want);
    if (decl) return String(decl.model || decl.id || want);
  }
  const allKnown = extractVideoModelsFromWhoAmI(whoAmI).models;
  throw new Error(
    `当前可灵账号未开放模型「${want}」（实时可用模型：${allKnown.join(", ") || "无"}）`,
  );
}

function selectKlingToolAndModel(spec, media, whoAmI, toolsByName) {
  const vo = (spec && spec.videoOpts) || {};
  const requestedTool = String(vo.klingToolMode || "auto").trim();
  const modelId = resolveModelCandidate(spec && spec.model, whoAmI, toolsByName);

  const hasTool = (t) => toolsByName.has(t) && !!findModelDecl(whoAmI, t, modelId);

  const hasFrames = !!(media.firstFrame || media.lastFrame);
  const hasRefs = media.refImages.length > 0 || media.refVideos.length > 0 || media.refAudios.length > 0;
  if (hasFrames && hasRefs) {
    throw new Error(
      "可灵 AI 不允许在同一请求中混用首尾帧（first_frame/last_frame）与多参考素材（reference_*），请在节点设置中切换素材模式或断开多余参考连线",
    );
  }

  let effectiveMedia = {
    mode: media.mode,
    firstFrame: media.firstFrame,
    lastFrame: media.lastFrame,
    refImages: media.refImages.slice(),
    refVideos: media.refVideos.slice(),
    refAudios: media.refAudios.slice(),
  };

  let chosenTool = "";
  if (requestedTool && requestedTool !== "auto") {
    if (!toolsByName.has(requestedTool)) {
      throw new Error(`当前可灵 MCP 连接未开放工具 ${requestedTool}`);
    }
    if (!findModelDecl(whoAmI, requestedTool, modelId)) {
      throw new Error(`模型 ${modelId} 不支持工具 ${requestedTool}`);
    }
    chosenTool = requestedTool;
    if (
      chosenTool === "image_to_video" &&
      !effectiveMedia.firstFrame &&
      !effectiveMedia.lastFrame &&
      effectiveMedia.refImages.length >= 1
    ) {
      effectiveMedia.firstFrame = effectiveMedia.refImages[0];
      if (effectiveMedia.refImages.length >= 2) effectiveMedia.lastFrame = effectiveMedia.refImages[1];
      effectiveMedia.refImages = [];
    }
    if (chosenTool === "omni_ref_video" && (effectiveMedia.firstFrame || effectiveMedia.lastFrame)) {
      if (effectiveMedia.firstFrame) effectiveMedia.refImages.unshift(effectiveMedia.firstFrame);
      if (effectiveMedia.lastFrame) effectiveMedia.refImages.push(effectiveMedia.lastFrame);
      effectiveMedia.firstFrame = "";
      effectiveMedia.lastFrame = "";
    }
  } else {
    const needOmni =
      effectiveMedia.mode === "reference" ||
      effectiveMedia.refVideos.length > 0 ||
      effectiveMedia.refAudios.length > 0 ||
      effectiveMedia.refImages.length > 1;

    if (effectiveMedia.firstFrame || effectiveMedia.lastFrame) {
      if (!hasTool("image_to_video")) {
        throw new Error(`模型 ${modelId} 不支持首尾帧图生视频（image_to_video）`);
      }
      chosenTool = "image_to_video";
    } else if (needOmni) {
      if (hasTool("omni_ref_video")) {
        chosenTool = "omni_ref_video";
      } else {
        throw new Error(
          `模型 ${modelId} 不支持多图/音视频全能参考（omni_ref_video），请在节点设置切换为 kling-video-v4_0 或改用「首尾帧控制」模式`,
        );
      }
    } else if (effectiveMedia.refImages.length === 1) {
      if (hasTool("image_to_video")) {
        effectiveMedia.firstFrame = effectiveMedia.refImages[0];
        effectiveMedia.refImages = [];
        chosenTool = "image_to_video";
      } else if (hasTool("omni_ref_video")) {
        chosenTool = "omni_ref_video";
      } else {
        throw new Error(`模型 ${modelId} 不支持图生视频`);
      }
    } else {
      if (hasTool("text_to_video")) {
        chosenTool = "text_to_video";
      } else if (hasTool("omni_ref_video")) {
        chosenTool = "omni_ref_video";
      } else {
        throw new Error(`模型 ${modelId} 不支持纯文生视频（text_to_video）`);
      }
    }
  }

  const modelDecl = findModelDecl(whoAmI, chosenTool, modelId);
  if (chosenTool === "image_to_video" && effectiveMedia.lastFrame && !effectiveMedia.firstFrame) {
    const inputsDecl = Array.isArray(modelDecl && modelDecl.inputs) ? modelDecl.inputs : [];
    const firstReq = inputsDecl.some(
      (inp) => inp && /first|start|image_1/i.test(String(inp.name || "")) && inp.required,
    );
    if (firstReq || inputsDecl.length === 0) {
      throw new Error("可灵图生视频（image_to_video）指定尾帧时必须同时提供首帧图片");
    }
  }

  return {
    toolName: chosenTool,
    modelId: String((modelDecl && (modelDecl.model || modelDecl.id)) || modelId),
    modelDecl,
    media: effectiveMedia,
  };
}

function matchEnumCaseInsensitive(enumVals, wanted) {
  if (!Array.isArray(enumVals) || !enumVals.length) return String(wanted);
  const w = String(wanted == null ? "" : wanted).trim();
  const wLow = w.toLowerCase();
  for (const ev of enumVals) {
    const s = String(ev);
    if (s === w || s.toLowerCase() === wLow) return s;
  }
  return null;
}

function argAllowedValues(argDecl) {
  if (!argDecl) return null;
  if (Array.isArray(argDecl.enum) && argDecl.enum.length) return argDecl.enum.map(String);
  if (Array.isArray(argDecl.values) && argDecl.values.length) return argDecl.values.map(String);
  return null;
}

function buildKlingToolCallArgs(toolName, modelDecl, toolSchema, spec, resolvedMedia, taskTraceId) {
  const vo = (spec && spec.videoOpts) || {};
  const prompt = String((spec && spec.prompt) || "").trim();
  const declArgs = Array.isArray(modelDecl && modelDecl.arguments) ? modelDecl.arguments : [];
  const declMap = new Map();
  for (const a of declArgs) {
    if (a && a.name) declMap.set(String(a.name), a);
  }

  const outArgs = [];
  const setArg = (name, value) => {
    if (!declMap.size || declMap.has(name)) {
      const idx = outArgs.findIndex((x) => x.name === name);
      const item = { name, value: String(value) };
      if (idx >= 0) outArgs[idx] = item;
      else outArgs.push(item);
    }
  };

  /* 1. prompt */
  const promptDecl = declMap.get("prompt");
  if (prompt) {
    setArg("prompt", prompt);
  } else if (promptDecl && promptDecl.required) {
    if (toolName === "image_to_video" && resolvedMedia.firstFrame) {
      setArg("prompt", "");
    } else {
      throw new Error("请填写视频提示词（Prompt）");
    }
  }

  /* 2. negative_prompt */
  const neg = String(vo.negativePrompt || "").trim();
  if (neg) {
    if (declMap.has("negative_prompt")) setArg("negative_prompt", neg);
    else if (declMap.has("negativePrompt")) setArg("negativePrompt", neg);
  }

  /* 3. duration */
  const durDecl = declMap.get("duration");
  if (durDecl) {
    const durNum = vo.duration != null ? Math.round(Number(vo.duration)) : -1;
    if (Number.isFinite(durNum) && durNum > 0) {
      const allowed = argAllowedValues(durDecl);
      if (allowed) {
        const hit = matchEnumCaseInsensitive(allowed, String(durNum));
        if (!hit) {
          throw new Error(
            `模型 ${modelDecl.model || spec.model} 当前不支持时长 ${durNum}s（实时可用：${allowed.join(", ")}）`,
          );
        }
        setArg("duration", hit);
      } else {
        setArg("duration", String(durNum));
      }
    } else if (durDecl.required) {
      if (durDecl.default !== undefined) setArg("duration", String(durDecl.default));
      else {
        const allowed = argAllowedValues(durDecl);
        if (allowed && allowed.length) setArg("duration", allowed[0]);
      }
    }
  }

  /* 4. resolution */
  const resDecl = declMap.get("resolution");
  if (resDecl) {
    const wantRes = String(vo.resolution || "").trim();
    const allowed = argAllowedValues(resDecl);
    if (wantRes && wantRes.toLowerCase() !== "auto") {
      if (allowed) {
        const hit = matchEnumCaseInsensitive(allowed, wantRes);
        if (hit) {
          setArg("resolution", hit);
        } else if (resDecl.default !== undefined && vo._resolutionExplicit !== true && !vo.resolution) {
          setArg("resolution", String(resDecl.default));
        } else {
          throw new Error(
            `当前账号下模型 ${modelDecl.model || spec.model} 不支持分辨率 ${wantRes}（实时可用：${allowed.join(", ")}；高分辨率可能需要会员等级）`,
          );
        }
      } else {
        setArg("resolution", wantRes.toLowerCase());
      }
    } else if (resDecl.required) {
      if (resDecl.default !== undefined) setArg("resolution", String(resDecl.default));
      else if (allowed && allowed.length) setArg("resolution", allowed[0]);
    }
  }

  /* 5. aspect_ratio */
  const ratioDecl = declMap.get("aspect_ratio") || declMap.get("aspectRatio");
  const ratioName = declMap.has("aspectRatio") ? "aspectRatio" : "aspect_ratio";
  if (ratioDecl) {
    const allowed = argAllowedValues(ratioDecl);
    const rawRatio = String(vo.ratio || "").trim();
    const mapped = !rawRatio || rawRatio === "adaptive" ? "auto" : rawRatio;
    if (allowed) {
      const hit = matchEnumCaseInsensitive(allowed, mapped);
      if (hit) {
        setArg(ratioName, hit);
      } else if (mapped === "auto" && !ratioDecl.required) {
        /* 留空让模型按输入自动判断 */
      } else if (ratioDecl.default !== undefined) {
        setArg(ratioName, String(ratioDecl.default));
      } else if (ratioDecl.required && allowed.length) {
        setArg(ratioName, allowed[0]);
      }
    } else if (mapped !== "auto" || ratioDecl.required) {
      setArg(ratioName, mapped);
    }
  }

  /* 6. sound / audio / keepOriginalSound (互斥规则：keepOriginalSound 与 enable_audio 不同时启用) */
  const keepOrigDecl = declMap.get("keepOriginalSound") || declMap.get("keep_original_sound");
  const keepOrigName = declMap.has("keep_original_sound") ? "keep_original_sound" : "keepOriginalSound";
  const audioDecl = declMap.get("enable_audio") || declMap.get("generate_audio");
  const audioName = declMap.has("generate_audio") ? "generate_audio" : "enable_audio";
  const wantKeepOrig = !!vo.klingKeepOriginalSound;
  if (wantKeepOrig && keepOrigDecl) {
    const allowed = argAllowedValues(keepOrigDecl);
    const hit = allowed ? matchEnumCaseInsensitive(allowed, "true") : "true";
    if (hit) setArg(keepOrigName, hit);
    if (audioDecl) {
      const offAllowed = argAllowedValues(audioDecl);
      const offHit = offAllowed ? matchEnumCaseInsensitive(offAllowed, "false") : "false";
      if (offHit && audioDecl.required) setArg(audioName, offHit);
    }
  } else if (audioDecl) {
    const wantAudio = vo.audio !== false ? "true" : "false";
    const allowed = argAllowedValues(audioDecl);
    const hit = allowed ? matchEnumCaseInsensitive(allowed, wantAudio) : wantAudio;
    if (hit) setArg(audioName, hit);
  }

  /* 7. shotType -> prefer_multi_shots（严格校验单值枚举） */
  const shotDecl = declMap.get("prefer_multi_shots");
  if (shotDecl) {
    const allowed = argAllowedValues(shotDecl);
    const shot = String(vo.shotType || "").trim().toLowerCase();
    if (shot === "multi" || shot === "single") {
      const wantVal = shot === "multi" ? "true" : "false";
      const hit = allowed ? matchEnumCaseInsensitive(allowed, wantVal) : wantVal;
      if (hit) setArg("prefer_multi_shots", hit);
    } else if (shotDecl.required) {
      if (shotDecl.default !== undefined) setArg("prefer_multi_shots", String(shotDecl.default));
      else if (allowed && allowed.length) setArg("prefer_multi_shots", allowed[0]);
    }
  }

  /* 8. hdr */
  const hdrDecl = declMap.get("hdr");
  if (hdrDecl) {
    const allowed = argAllowedValues(hdrDecl);
    const wantHdr = String(vo.klingHdr || "").trim().toLowerCase();
    if (wantHdr === "hdr") {
      const hit = allowed ? matchEnumCaseInsensitive(allowed, "hdr") : "hdr";
      if (!hit) {
        throw new Error(`模型 ${modelDecl.model || spec.model} 当前不支持 HDR 输出`);
      }
      setArg("hdr", hit);
    } else if (hdrDecl.required) {
      if (hdrDecl.default !== undefined) setArg("hdr", String(hdrDecl.default));
      else if (allowed && allowed.length) setArg("hdr", allowed[0]);
    }
  }

  /* 9. 其余必填参数按 default 或首枚举兜底（如 imageCount） */
  for (const a of declArgs) {
    if (!a || !a.name) continue;
    if (outArgs.some((x) => x.name === a.name)) continue;
    if (a.required) {
      const allowed = argAllowedValues(a);
      if (a.default !== undefined) setArg(a.name, String(a.default));
      else if (allowed && allowed.length) setArg(a.name, allowed[0]);
    }
  }

  /* 10. inputs[] 按声明槽位与 inputType 绑定 */
  const declInputs = Array.isArray(modelDecl && modelDecl.inputs) ? modelDecl.inputs : [];
  const schemaInputType = (() => {
    try {
      const items = toolSchema && toolSchema.properties && toolSchema.properties.inputs && toolSchema.properties.inputs.items;
      const itProp = items && items.properties && items.properties.inputType;
      if (itProp && Array.isArray(itProp.enum) && itProp.enum.length) {
        return itProp.enum.find((v) => String(v).toUpperCase() === "URL") || String(itProp.enum[0]);
      }
    } catch {}
    return "URL";
  })();

  const outInputs = [];
  const pushUrlInput = (name, url) => {
    if (!url) return;
    outInputs.push({ name, inputType: schemaInputType, url: String(url) });
  };

  if (toolName === "image_to_video") {
    const firstSlot =
      (declInputs.find((i) => /first|start|image_1/i.test(String(i.name || ""))) || {}).name || "first_image";
    const tailSlot =
      (declInputs.find((i) => /tail|last|end|image_2/i.test(String(i.name || ""))) || {}).name || "tail_image";
    if (resolvedMedia.firstFrame) pushUrlInput(firstSlot, resolvedMedia.firstFrame);
    if (resolvedMedia.lastFrame) pushUrlInput(tailSlot, resolvedMedia.lastFrame);
  } else if (toolName === "omni_ref_video") {
    resolvedMedia.refImages.forEach((u, idx) => pushUrlInput("image_" + (idx + 1), u));
    resolvedMedia.refVideos.forEach((u, idx) => pushUrlInput("video_" + (idx + 1), u));
    resolvedMedia.refAudios.forEach((u, idx) => pushUrlInput("audio_" + (idx + 1), u));
  } else if (toolName === "motion_control") {
    const imgSrc = resolvedMedia.firstFrame || resolvedMedia.refImages[0] || "";
    const vidSrc = resolvedMedia.refVideos[0] || "";
    if (imgSrc) pushUrlInput("image", imgSrc);
    if (vidSrc) pushUrlInput("video", vidSrc);
  }

  /* 判断外层 schema 是否走 arguments[] 规范还是平铺参数 */
  const props = (toolSchema && toolSchema.properties) || {};
  const usesArrayArgs = !toolSchema || !!props.arguments || !Object.keys(props).length;
  if (!usesArrayArgs) {
    const flat = { model: String((modelDecl && (modelDecl.model || modelDecl.id)) || spec.model) };
    for (const a of outArgs) flat[a.name] = a.value;
    if (outInputs.length) flat.inputs = outInputs;
    if (props.taskTraceId) flat.taskTraceId = taskTraceId;
    return flat;
  }

  const payload = {
    model: String((modelDecl && (modelDecl.model || modelDecl.id)) || spec.model),
    arguments: outArgs,
    rationale: `MTNode proc_video (${toolName})`,
    taskTraceId,
  };
  if (outInputs.length || (Array.isArray(toolSchema && toolSchema.required) && toolSchema.required.includes("inputs"))) {
    payload.inputs = outInputs;
  }
  return payload;
}

function createKlingMcpClient(opts) {
  opts = opts || {};
  const dataDirFn =
    typeof opts.dataDir === "function" ? opts.dataDir : () => String(opts.dataDir || "");
  const openExternalFn = typeof opts.openExternal === "function" ? opts.openExternal : async () => {};
  const onWarn = typeof opts.onWarn === "function" ? opts.onWarn : () => {};

  const sessions = new Map(); // key: `${providerId}::${endpoint}`
  const pendingLogins = new Map(); // key: providerId -> { close, reject }
  let rpcSeq = 1;

  function authFilePath() {
    return path.join(String(dataDirFn() || "."), AUTH_FILE_NAME);
  }

  function keyFilePath() {
    return path.join(String(dataDirFn() || "."), KEY_FILE_NAME);
  }

  function tasksFilePath() {
    return path.join(String(dataDirFn() || "."), TASKS_FILE_NAME);
  }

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

  function loadAllAuth() {
    const raw = readJsonSafe(authFilePath(), null);
    if (!raw || typeof raw !== "object") return {};
    if (raw.enc === "aesgcm" && raw.iv && raw.tag && raw.data) {
      const key = loadKeyOnly();
      if (!key) return {};
      try {
        const d = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(raw.iv, "base64"));
        d.setAuthTag(Buffer.from(raw.tag, "base64"));
        const plain = Buffer.concat([d.update(Buffer.from(raw.data, "base64")), d.final()]).toString("utf8");
        const parsed = JSON.parse(plain);
        return parsed && typeof parsed === "object" ? parsed : {};
      } catch (err) {
        onWarn("解密可灵 MCP 凭据失败：" + String((err && err.message) || err));
        return {};
      }
    }
    if (raw.entries && typeof raw.entries === "object") return raw.entries;
    return {};
  }

  function saveAllAuth(entries) {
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

  function authKeyFor(provider) {
    const pid = String((provider && (provider.id || provider.providerId)) || "default").trim() || "default";
    const endpoint = resolveKlingMcpEndpoint(provider);
    return pid + "::" + endpointOriginKey(endpoint);
  }

  function getAuthRecord(provider) {
    const all = loadAllAuth();
    const k = authKeyFor(provider);
    const rec = all[k];
    if (!rec || !rec.accessToken) return null;
    if (endpointOriginKey(rec.endpoint) !== endpointOriginKey(resolveKlingMcpEndpoint(provider))) {
      return null;
    }
    return rec;
  }

  function setAuthRecord(provider, rec) {
    const all = loadAllAuth();
    all[authKeyFor(provider)] = rec;
    saveAllAuth(all);
  }

  function deleteAuthRecord(provider) {
    const all = loadAllAuth();
    const k = authKeyFor(provider);
    if (all[k]) {
      delete all[k];
      saveAllAuth(all);
    }
  }

  function clearSession(provider) {
    const endpoint = resolveKlingMcpEndpoint(provider);
    const pid = String((provider && (provider.id || provider.providerId)) || "default").trim() || "default";
    sessions.delete(pid + "::" + endpoint);
  }

  function getSessionEntry(provider) {
    const endpoint = resolveKlingMcpEndpoint(provider);
    const pid = String((provider && (provider.id || provider.providerId)) || "default").trim() || "default";
    const key = pid + "::" + endpoint;
    let ent = sessions.get(key);
    if (!ent) {
      ent = {
        endpoint,
        sessionId: "",
        protocolVersion: MCP_PROTOCOL_VERSION,
        toolsByName: new Map(),
        whoAmI: null,
        credits: null,
        capFetchedAt: 0,
      };
      sessions.set(key, ent);
    }
    return ent;
  }

  async function fetchJsonSimple(url, reqOpts, timeoutMs = 20000) {
    const ac = new AbortController();
    const t = timeoutMs > 0 ? setTimeout(() => ac.abort(new Error("请求超时")), timeoutMs) : null;
    try {
      const res = await fetch(url, Object.assign({}, reqOpts || {}, { signal: ac.signal }));
      const text = await res.text();
      let j = null;
      try {
        j = JSON.parse(text);
      } catch {}
      return { status: res.status, headers: res.headers, text, j };
    } finally {
      if (t) clearTimeout(t);
    }
  }

  async function discoverOAuthMetadata(mcpUrl) {
    const u = new URL(mcpUrl);
    const prmCandidates = [];
    try {
      const probe = await fetchJsonSimple(
        mcpUrl,
        {
          method: "GET",
          headers: { Accept: "application/json, text/event-stream", "User-Agent": "MTNode/1.0" },
        },
        15000,
      );
      const www = probe.headers.get("www-authenticate");
      const parsedAuth = parseWwwAuthenticate(www);
      if (parsedAuth.resource_metadata) prmCandidates.push(parsedAuth.resource_metadata);
    } catch {}

    const cleanPath = u.pathname.replace(/\/+$/, "");
    prmCandidates.push(
      u.origin + "/.well-known/oauth-protected-resource" + cleanPath,
      u.origin + "/.well-known/oauth-protected-resource",
    );

    let prm = null;
    for (const c of Array.from(new Set(prmCandidates))) {
      try {
        const r = await fetchJsonSimple(c, { method: "GET", headers: { Accept: "application/json" } }, 15000);
        if (r.status >= 200 && r.status < 300 && r.j && Array.isArray(r.j.authorization_servers)) {
          prm = r.j;
          break;
        }
      } catch {}
    }
    if (!prm || !prm.authorization_servers || !prm.authorization_servers.length) {
      throw new Error("未能从可灵 MCP 发现 OAuth 受保护资源元数据（authorization_servers）");
    }

    const authServer = String(prm.authorization_servers[0]).replace(/\/+$/, "");
    const asUrl = new URL(authServer);
    const asPath = asUrl.pathname.replace(/\/+$/, "");
    const asCandidates = [
      authServer + "/.well-known/oauth-authorization-server",
      authServer + "/.well-known/openid-configuration",
      asUrl.origin + "/.well-known/oauth-authorization-server" + asPath,
      asUrl.origin + "/.well-known/openid-configuration" + asPath,
    ];

    let asMeta = null;
    for (const c of Array.from(new Set(asCandidates))) {
      try {
        const r = await fetchJsonSimple(c, { method: "GET", headers: { Accept: "application/json" } }, 15000);
        if (r.status >= 200 && r.status < 300 && r.j && r.j.authorization_endpoint && r.j.token_endpoint) {
          asMeta = r.j;
          break;
        }
      } catch {}
    }
    if (!asMeta) {
      throw new Error("未能获取可灵 OAuth 授权服务器元数据（authorization_endpoint / token_endpoint）");
    }

    return {
      resource: String(prm.resource || mcpUrl),
      authServer,
      scopesSupported: Array.isArray(prm.scopes_supported)
        ? prm.scopes_supported
        : Array.isArray(asMeta.scopes_supported)
          ? asMeta.scopes_supported
          : ["generation.create", "generation.read", "account.credit.read"],
      authorizationEndpoint: String(asMeta.authorization_endpoint),
      tokenEndpoint: String(asMeta.token_endpoint),
      registrationEndpoint: String(asMeta.registration_endpoint || ""),
      revocationEndpoint: String(asMeta.revocation_endpoint || ""),
    };
  }

  async function refreshAccessToken(provider, rec) {
    if (!rec || !rec.refreshToken || !rec.tokenEndpoint || !rec.clientId) {
      return null;
    }
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: String(rec.refreshToken),
      client_id: String(rec.clientId),
    });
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
    );
    if (r.status < 200 || r.status >= 300 || !r.j || !r.j.access_token) {
      return null;
    }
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
    const o = opt || {};
    const rec = getAuthRecord(provider);
    if (!rec || !rec.accessToken) {
      throw new Error("可灵 AI 未登录，请在「设置 → 视频模型 → 可灵 AI（MCP）」中完成账号登录授权");
    }
    const nearExpiry = rec.expiresAt && Date.now() >= Number(rec.expiresAt) - REFRESH_SKEW_MS;
    if (o.forceRefresh || nearExpiry) {
      if (rec.refreshToken) {
        const refreshed = await refreshAccessToken(provider, rec);
        if (refreshed && refreshed.accessToken) return refreshed.accessToken;
      }
      if (o.forceRefresh || (rec.expiresAt && Date.now() >= Number(rec.expiresAt))) {
        throw new Error("可灵 AI 登录授权已过期，请在「设置 → 视频模型 → 可灵 AI（MCP）」重新登录");
      }
    }
    return rec.accessToken;
  }

  async function mcpRpcRaw(provider, method, params, rpcOpts) {
    const o = rpcOpts || {};
    const endpoint = resolveKlingMcpEndpoint(provider);
    const ent = getSessionEntry(provider);
    const id = rpcSeq++;
    const body = JSON.stringify(
      params === undefined
        ? { jsonrpc: "2.0", id, method }
        : { jsonrpc: "2.0", id, method, params },
    );
    const token = await ensureValidAccessToken(provider, { forceRefresh: false });
    const headers = {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    };
    if (ent.sessionId) headers["Mcp-Session-Id"] = ent.sessionId;
    if (ent.protocolVersion) headers["MCP-Protocol-Version"] = ent.protocolVersion;

    const ac = new AbortController();
    const taskEnt = o.abKey && typeof o.ensureTaskEntry === "function" ? o.ensureTaskEntry(o.abKey) : null;
    if (taskEnt) taskEnt.controllers.add(ac);
    const timeoutMs = Number(o.timeoutMs) > 0 ? Number(o.timeoutMs) : 60000;
    const timer = setTimeout(() => ac.abort(new Error("可灵 MCP 请求超时")), timeoutMs);
    let res;
    let text = "";
    try {
      res = await fetch(endpoint, { method: "POST", headers, body, signal: ac.signal });
      text = await res.text();
    } finally {
      clearTimeout(timer);
      if (taskEnt) taskEnt.controllers.delete(ac);
    }

    const sid = res.headers.get("mcp-session-id");
    if (sid) ent.sessionId = sid;

    if (res.status === 401 && o.retryOnAuth !== false) {
      await ensureValidAccessToken(provider, { forceRefresh: true });
      return await mcpRpcRaw(provider, method, params, Object.assign({}, o, { retryOnAuth: false }));
    }
    if (res.status === 404 && ent.sessionId && o.retryOnSession !== false && method !== "initialize") {
      ent.sessionId = "";
      await ensureInitialized(provider, o);
      return await mcpRpcRaw(provider, method, params, Object.assign({}, o, { retryOnSession: false }));
    }
    if (res.status >= 400) {
      throw new Error(`可灵 MCP HTTP ${res.status}：${text.slice(0, 300) || res.statusText}`);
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
    const o = rpcOpts || {};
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
      { retryOnSession: false, abKey: o.abKey, ensureTaskEntry: o.ensureTaskEntry },
    );
    if (initRes && initRes.protocolVersion) {
      ent.protocolVersion = String(initRes.protocolVersion);
    }
    /* notifications/initialized（不带 id 的通知，忽略服务端 202/204/400） */
    try {
      const token = await ensureValidAccessToken(provider, { forceRefresh: false });
      const headers = {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      };
      if (ent.sessionId) headers["Mcp-Session-Id"] = ent.sessionId;
      if (ent.protocolVersion) headers["MCP-Protocol-Version"] = ent.protocolVersion;
      await fetch(resolveKlingMcpEndpoint(provider), {
        method: "POST",
        headers,
        body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      });
    } catch {}
    return ent;
  }

  async function listAllTools(provider, rpcOpts) {
    const o = rpcOpts || {};
    const ent = await ensureInitialized(provider, o);
    const map = new Map();
    let cursor = undefined;
    for (let page = 0; page < 20; page++) {
      const res = await mcpRpcRaw(provider, "tools/list", cursor ? { cursor } : {}, {
        abKey: o.abKey,
        ensureTaskEntry: o.ensureTaskEntry,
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

  async function callMcpTool(provider, name, args, timeoutMs = 60000, rpcOpts) {
    const o = rpcOpts || {};
    await ensureInitialized(provider, o);
    const res = await mcpRpcRaw(
      provider,
      "tools/call",
      { name, arguments: args || {} },
      { timeoutMs, abKey: o.abKey, ensureTaskEntry: o.ensureTaskEntry },
    );
    const parsed = extractMcpToolPayload(res);
    if (!parsed.ok) {
      throw new Error(formatKlingError(parsed.error, provider));
    }
    return parsed.data;
  }

  async function discoverCapabilities(provider, opt) {
    const o = opt || {};
    const ent = getSessionEntry(provider);
    if (
      !o.force &&
      ent.whoAmI &&
      ent.toolsByName.size > 0 &&
      Date.now() - ent.capFetchedAt < CAP_CACHE_TTL_MS
    ) {
      return { toolsByName: ent.toolsByName, whoAmI: ent.whoAmI };
    }
    const toolsByName = await listAllTools(provider, o);
    let whoArgs = {};
    const whoTool = toolsByName.get("who_am_i");
    if (whoTool && whoTool.inputSchema && whoTool.inputSchema.properties && whoTool.inputSchema.properties.tools) {
      const availVideoTools = VIDEO_TOOLS_ORDER.filter((t) => toolsByName.has(t));
      if (availVideoTools.length) whoArgs = { tools: availVideoTools };
    }
    let whoAmI = {};
    if (whoTool) {
      whoAmI = await callMcpTool(provider, "who_am_i", whoArgs, 30000, o);
    }
    ent.whoAmI = whoAmI;
    ent.capFetchedAt = Date.now();
    return { toolsByName, whoAmI };
  }

  async function queryCredits(provider) {
    const ent = getSessionEntry(provider);
    if (!ent.toolsByName.has("query_membership_and_credits")) return null;
    try {
      const data = await callMcpTool(provider, "query_membership_and_credits", {}, 20000);
      ent.credits = data;
      return data;
    } catch {
      return null;
    }
  }

  function sanitizeStatus(provider, rec, extra) {
    const endpoint = resolveKlingMcpEndpoint(provider);
    const channel = klingMcpChannelOf(provider) || KLING_MCP_DEFAULT_CHANNEL;
    const loggedIn = !!(rec && rec.accessToken);
    const expired = !!(
      loggedIn &&
      rec.expiresAt &&
      Date.now() >= Number(rec.expiresAt) &&
      !rec.refreshToken
    );
    const ex = extra || {};
    const summary = (rec && rec.accountSummary) || {};
    return {
      ok: true,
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

  async function refreshAccountAndCapabilities(provider, opt) {
    const o = opt || {};
    const cap = await discoverCapabilities(provider, { force: !!o.force });
    const extracted = extractVideoModelsFromWhoAmI(cap.whoAmI);
    const credits = await queryCredits(provider);
    const account =
      (cap.whoAmI && (cap.whoAmI.user || cap.whoAmI.account || cap.whoAmI.profile)) ||
      (cap.whoAmI && (cap.whoAmI.nickname || cap.whoAmI.userName || cap.whoAmI.userId)
        ? {
            name: cap.whoAmI.nickname || cap.whoAmI.userName || cap.whoAmI.userId,
            tier: cap.whoAmI.membershipTier || cap.whoAmI.tier || "",
          }
        : null);
    const rec = getAuthRecord(provider);
    if (rec) {
      rec.accountSummary = {
        account,
        credits,
        models: extracted.models,
        meta: extracted.meta,
      };
      setAuthRecord(provider, rec);
    }
    return sanitizeStatus(provider, rec, {
      account,
      credits,
      models: extracted.models,
      meta: extracted.meta,
    });
  }

  async function getStatus(provider) {
    const rec = getAuthRecord(provider);
    if (!rec || !rec.accessToken) {
      return sanitizeStatus(provider, null);
    }
    if (provider && provider.refresh) {
      try {
        await ensureValidAccessToken(provider, { forceRefresh: false });
        return await refreshAccountAndCapabilities(provider, { force: true });
      } catch (err) {
        return Object.assign(sanitizeStatus(provider, getAuthRecord(provider)), {
          ok: false,
          error: String((err && err.message) || err),
        });
      }
    }
    return sanitizeStatus(provider, rec);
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

  async function login(params) {
    const p = params || {};
    const provider = {
      id: String(p.providerId || p.id || "default"),
      baseUrl: p.baseUrl,
      videoChannel: p.videoChannel,
    };
    const pid = provider.id;
    cancelLogin(provider);

    const endpoint = resolveKlingMcpEndpoint(provider);
    const oauthMeta = await discoverOAuthMetadata(endpoint);
    if (!oauthMeta.registrationEndpoint) {
      throw new Error("可灵 OAuth 服务器未提供动态客户端注册端点（registration_endpoint）");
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
              `<!doctype html><meta charset="utf-8"><title>可灵 AI 授权失败</title><body style="font-family:sans-serif;padding:32px;line-height:1.6"><h2>可灵 AI 授权未完成</h2><p>${escapeHtml(errDesc || errCode)}</p><p>请关闭此页面后返回 MTNode 重试。</p></body>`,
            );
            fail(new Error(`可灵授权被拒绝或失败：${errDesc || errCode}`));
            return;
          }
          const code = reqUrl.searchParams.get("code") || "";
          const backState = reqUrl.searchParams.get("state") || "";
          if (!code || backState !== state) {
            res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
            res.end(
              `<!doctype html><meta charset="utf-8"><title>授权校验失败</title><body style="font-family:sans-serif;padding:32px"><h2>授权校验失败（state 不匹配或缺少 code）</h2></body>`,
            );
            fail(new Error("可灵 OAuth 回调校验失败（state 不匹配或缺少授权码）"));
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
            fail(new Error("可灵 OAuth 换取令牌失败：" + msg));
            return;
          }

          const expiresIn = Number(tokRes.j.expires_in) || 3600;
          const record = {
            endpoint,
            channel: klingMcpChannelOf(provider) || KLING_MCP_DEFAULT_CHANNEL,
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
            `<!doctype html><meta charset="utf-8"><title>可灵 AI 登录成功</title><body style="font-family:sans-serif;padding:32px;line-height:1.7"><h2>可灵 AI 登录授权成功</h2><p>已连接到 MTNode，正在同步账号与可用视频模型。你可以关闭此浏览器标签页返回 MTNode。</p></body>`,
          );

          try {
            const st = await refreshAccountAndCapabilities(provider, { force: true });
            succeed(st);
          } catch (capErr) {
            /* 登录本身已成功落盘；即使首次同步能力偶发超时也应把 loggedIn 状态带回去 */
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
            cancel: () => fail(new Error("已取消可灵 AI 登录")),
          });

          const timeoutMs = Number(p.timeoutMs) > 0 ? Number(p.timeoutMs) : 300000;
          timer = setTimeout(() => fail(new Error("可灵 AI 登录超时（5 分钟内未完成浏览器授权）")), timeoutMs);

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
          );
          if (regRes.status < 200 || regRes.status >= 300 || !regRes.j || !regRes.j.client_id) {
            const msg =
              (regRes.j && (regRes.j.error_description || regRes.j.error || regRes.j.message)) ||
              regRes.text ||
              `HTTP ${regRes.status}`;
            throw new Error("可灵 OAuth 动态客户端注册失败：" + msg);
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
    const provider = {
      id: String((params && (params.providerId || params.id)) || "default"),
      baseUrl: params && params.baseUrl,
      videoChannel: params && params.videoChannel,
    };
    const rec = getAuthRecord(provider);
    if (rec && rec.accessToken) {
      try {
        const ent = await ensureInitialized(provider);
        if (ent.toolsByName.size === 0) await listAllTools(provider);
        if (getSessionEntry(provider).toolsByName.has("logout")) {
          await callMcpTool(provider, "logout", {}, 10000);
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
          );
        } catch {}
      }
    }
    deleteAuthRecord(provider);
    clearSession(provider);
    return sanitizeStatus(provider, null);
  }

  async function validateSession(provider) {
    try {
      await ensureValidAccessToken(provider, { forceRefresh: false });
      const st = await refreshAccountAndCapabilities(provider, { force: true });
      return { ok: true, status: st };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  }

  async function listModels(provider) {
    await ensureValidAccessToken(provider, { forceRefresh: false });
    const cap = await discoverCapabilities(provider, { force: true });
    const extracted = extractVideoModelsFromWhoAmI(cap.whoAmI);
    const rec = getAuthRecord(provider);
    if (rec) {
      rec.accountSummary = Object.assign({}, rec.accountSummary || {}, {
        models: extracted.models,
        meta: extracted.meta,
      });
      setAuthRecord(provider, rec);
    }
    return {
      ok: true,
      models: extracted.models,
      meta: extracted.meta,
      endpoint: resolveKlingMcpEndpoint(provider),
    };
  }

  /* ── 本地任务台账（供断点续联列出最近提交的任务） ── */
  function readAllTasks() {
    const raw = readJsonSafe(tasksFilePath(), {});
    return raw && typeof raw === "object" ? raw : {};
  }

  function recordLocalTask(provider, entry) {
    try {
      const all = readAllTasks();
      const key = authKeyFor(provider);
      const list = Array.isArray(all[key]) ? all[key] : [];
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
      all[key] = list.slice(0, MAX_TASK_HISTORY);
      atomicWrite(tasksFilePath(), JSON.stringify(all), "utf8");
    } catch {}
  }

  async function listKlingTasks(provider, opts) {
    await ensureValidAccessToken(provider, { forceRefresh: false });
    const all = readAllTasks();
    const key = authKeyFor(provider);
    const rawList = Array.isArray(all[key]) ? all[key] : [];
    const o = opts || {};
    const pageNo = Math.max(1, Math.round(Number(o.pageNo) || 1));
    const pageSize = Math.min(50, Math.max(1, Math.round(Number(o.pageSize) || 20)));

    /* 对前几条未终态任务顺手刷一次实时状态 */
    let refreshedAny = false;
    for (let i = 0; i < Math.min(5, rawList.length); i++) {
      const row = rawList[i];
      if (!row || !row.taskId) continue;
      if (/^(SUCCEED|SUCCEEDED|COMPLETED|SUCCESS|FAILED|FAIL|ERROR|CANCELED|CANCELLED)$/i.test(String(row.status || ""))) {
        continue;
      }
      try {
        const q = await callMcpTool(provider, "query_tasks", { generationId: row.taskId }, 15000);
        const st = String((q && q.status) || "").toUpperCase();
        if (st && st !== row.status) {
          row.status = st;
          row.updatedAt = Date.now();
          refreshedAny = true;
        }
      } catch {}
    }
    if (refreshedAny) {
      all[key] = rawList;
      try {
        atomicWrite(tasksFilePath(), JSON.stringify(all), "utf8");
      } catch {}
    }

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
      endpoint: resolveKlingMcpEndpoint(provider),
    };
  }

  /* ── 两步 file_upload 上传本地文件 ── */
  async function uploadKlingFile(provider, filePath, taskTraceId, toolsByName, helpers, abKey) {
    if (!filePath) return "";
    if (/^https?:\/\//i.test(filePath)) return filePath;
    if (/^data:/i.test(filePath)) {
      throw new Error("可灵 AI（MCP）不支持直接传 Base64 data URL，请使用本机文件路径或公网 HTTP(S) 地址");
    }
    const abs = helpers.normalizeMediaSource(filePath);
    if (!abs || !fs.existsSync(abs)) {
      throw new Error("参考媒体文件不存在：" + abs);
    }
    if (!toolsByName.has("file_upload")) {
      throw new Error("当前可灵 MCP 连接未开放 file_upload 工具，请使用公网 HTTP(S) 媒体链接");
    }
    const stat = fs.statSync(abs);
    const filename = path.basename(abs) || "media.bin";
    const mimeType = helpers.mimeFromPath(abs);
    const uploadSchema = (toolsByName.get("file_upload") && toolsByName.get("file_upload").inputSchema) || {};
    const props = uploadSchema.properties || {};

    const ticketArgs = {};
    if (props.fileName) ticketArgs.fileName = filename;
    else if (props.name) ticketArgs.name = filename;
    else ticketArgs.filename = filename;

    if (props.contentType) ticketArgs.contentType = mimeType;
    else if (props.mime_type) ticketArgs.mime_type = mimeType;
    else ticketArgs.mimeType = mimeType;

    if (props.fileSize) ticketArgs.fileSize = stat.size;
    else if (props.byteSize) ticketArgs.byteSize = stat.size;
    else ticketArgs.size = stat.size;

    if (props.taskTraceId || !Object.keys(props).length) {
      ticketArgs.taskTraceId = taskTraceId;
    }

    const rpcAbort = { abKey, ensureTaskEntry: helpers.ensureTaskEntry };
    const ticketRes = await callMcpTool(provider, "file_upload", ticketArgs, 30000, rpcAbort);
    const d = (ticketRes && ticketRes.data && typeof ticketRes.data === "object" ? ticketRes.data : ticketRes) || {};
    const ticket = String(d.ticket || ticketRes.ticket || "").trim();
    const uploadUrl = String(d.uploadUrl || d.upload_url || ticketRes.uploadUrl || ticketRes.upload_url || "").trim();
    if (!ticket || !uploadUrl) {
      throw new Error("可灵 file_upload 未返回有效的 ticket 或 uploadUrl");
    }

    helpers.checkAborted(abKey);
    const buf = fs.readFileSync(abs);
    const fd = new FormData();
    fd.append("ticket", ticket);
    fd.append("file", new Blob([buf], { type: mimeType }), filename);

    const ac = new AbortController();
    const taskEnt = abKey && typeof helpers.ensureTaskEntry === "function" ? helpers.ensureTaskEntry(abKey) : null;
    if (taskEnt) taskEnt.controllers.add(ac);
    const timer = setTimeout(() => ac.abort(new Error("上传媒体至可灵超时")), 300000);
    let upRes;
    let upText = "";
    try {
      upRes = await fetch(uploadUrl, { method: "POST", body: fd, signal: ac.signal });
      upText = await upRes.text();
    } finally {
      clearTimeout(timer);
      if (taskEnt) taskEnt.controllers.delete(ac);
    }
    let upJson = null;
    try {
      upJson = JSON.parse(upText);
    } catch {}
    if (upRes.status >= 400) {
      throw new Error(`上传媒体至可灵失败 HTTP ${upRes.status}：${upText.slice(0, 300)}`);
    }
    const mediaUrl = String(
      (upJson && upJson.data && (upJson.data.url || upJson.data.mediaUrl)) ||
        (upJson && (upJson.url || upJson.mediaUrl)) ||
        "",
    ).trim();
    if (!mediaUrl) {
      throw new Error("可灵媒体上传成功但未返回确认 URL（data.url）");
    }
    return mediaUrl;
  }

  function extractKlingWorkVideo(queryRes) {
    const q = (queryRes && queryRes.data && typeof queryRes.data === "object" && !Array.isArray(queryRes.works) ? queryRes.data : queryRes) || {};
    const status = String(q.status || q.taskStatus || "").trim().toUpperCase();
    const works = Array.isArray(q.works) ? q.works : [];
    const first = works.find((w) => w && (w.unwatermarkedUrl || w.noWatermarkUrl || w.url || w.videoUrl || w.mediaUrl)) || works[0] || {};
    const videoUrl = String(
      first.unwatermarkedUrl ||
        first.noWatermarkUrl ||
        first.url ||
        first.videoUrl ||
        first.video_url ||
        first.mediaUrl ||
        q.videoUrl ||
        q.video_url ||
        q.url ||
        "",
    ).trim();
    const errMsg = String(q.errorMessage || q.errMsg || q.message || q.failReason || first.errorMessage || "").trim();
    const duration = Number(first.duration || q.duration || 0) || undefined;
    const resolution = String(first.resolution || q.resolution || "").trim() || undefined;
    return { status, videoUrl, errMsg, duration, resolution, works, raw: q };
  }

  async function callKlingMcpVideo(spec, deps, helpers) {
    const provider = (spec && spec.provider) || {};
    const abKey = String((spec && spec.abKey) || "");
    const nodeId = String((spec && spec.nodeId) || "");
    const emitProgress =
      deps && typeof deps.emitProgress === "function"
        ? deps.emitProgress
        : deps && typeof deps.onProgress === "function"
          ? deps.onProgress
          : null;

    const rpcAbort = { abKey, ensureTaskEntry: helpers.ensureTaskEntry };

    await ensureValidAccessToken(provider, { forceRefresh: false });

    const media = helpers.classifyVideoMedia(spec);
    let taskId = String((spec && spec.resumeTaskId) || "").trim();
    let chosenModel = String((spec && spec.model) || "");
    let chosenTool = "";

    if (taskId) {
      await ensureInitialized(provider, rpcAbort);
      const ent = getSessionEntry(provider);
      if (ent.toolsByName.size === 0) await listAllTools(provider, rpcAbort);
      helpers.recordVideoTask(deps, spec && spec.wfId, {
        phase: "resumed",
        taskId,
        nodeId,
        model: chosenModel,
        providerId: String((spec && spec.providerId) || provider.id || ""),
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
      const { toolsByName, whoAmI } = await discoverCapabilities(provider, { force: false, abKey, ensureTaskEntry: helpers.ensureTaskEntry });
      const sel = selectKlingToolAndModel(spec, media, whoAmI, toolsByName);
      chosenTool = sel.toolName;
      chosenModel = sel.modelId;

      const taskTraceId = uuidv7();
      const totalUploads =
        (sel.media.firstFrame && !/^https?:\/\//i.test(sel.media.firstFrame) ? 1 : 0) +
        (sel.media.lastFrame && !/^https?:\/\//i.test(sel.media.lastFrame) ? 1 : 0) +
        sel.media.refImages.filter((u) => u && !/^https?:\/\//i.test(u)).length +
        sel.media.refVideos.filter((u) => u && !/^https?:\/\//i.test(u)).length +
        sel.media.refAudios.filter((u) => u && !/^https?:\/\//i.test(u)).length;
      let uploadedCount = 0;

      const uploadOne = async (src, label) => {
        if (!src) return "";
        if (/^https?:\/\//i.test(src)) return src;
        uploadedCount++;
        if (emitProgress) {
          emitProgress({
            nodeId,
            stage: "upload",
            message: `上传可灵${label}（${uploadedCount}/${Math.max(uploadedCount, totalUploads)}）…`,
          });
        }
        return await uploadKlingFile(provider, src, taskTraceId, toolsByName, helpers, abKey);
      };

      const resolvedMedia = {
        firstFrame: await uploadOne(sel.media.firstFrame, "首帧图"),
        lastFrame: await uploadOne(sel.media.lastFrame, "尾帧图"),
        refImages: [],
        refVideos: [],
        refAudios: [],
      };
      for (const u of sel.media.refImages) resolvedMedia.refImages.push(await uploadOne(u, "参考图"));
      for (const u of sel.media.refVideos) resolvedMedia.refVideos.push(await uploadOne(u, "参考视频"));
      for (const u of sel.media.refAudios) resolvedMedia.refAudios.push(await uploadOne(u, "参考音频"));

      const toolObj = toolsByName.get(chosenTool) || {};
      const toolArgs = buildKlingToolCallArgs(
        chosenTool,
        sel.modelDecl,
        toolObj.inputSchema,
        spec,
        resolvedMedia,
        taskTraceId,
      );

      if (emitProgress) {
        emitProgress({ nodeId, stage: "submit", message: `提交可灵 ${chosenModel} 任务…` });
      }
      helpers.recordVideoTask(deps, spec && spec.wfId, {
        phase: "submitting",
        nodeId,
        model: chosenModel,
        providerId: String((spec && spec.providerId) || provider.id || ""),
        promptHead: String((spec && spec.prompt) || "").slice(0, 120),
      });

      let submitRes;
      try {
        submitRes = await callMcpTool(provider, chosenTool, toolArgs, 120000, rpcAbort);
      } catch (e) {
        const err = e instanceof Error ? e : new Error(String(e));
        if (helpers.isTransientNetError(err)) {
          err.submitUncertain = true;
          err.hint = "提交请求断在半路，服务端可能已经创建任务，请勿盲目重复提交，可在可灵官网或稍后核实任务记录。";
        }
        throw err;
      }

      const subData = (submitRes && submitRes.data && typeof submitRes.data === "object" && !submitRes.generationId ? submitRes.data : submitRes) || {};
      taskId = String(subData.generationId || subData.taskId || subData.task_id || subData.id || "").trim();
      const immediate = extractKlingWorkVideo(subData);

      if (taskId) {
        helpers.recordVideoTask(deps, spec && spec.wfId, {
          phase: "submitted",
          taskId,
          nodeId,
          model: chosenModel,
          providerId: String((spec && spec.providerId) || provider.id || ""),
        });
        recordLocalTask(provider, {
          taskId,
          model: chosenModel,
          tool: chosenTool,
          endpoint: resolveKlingMcpEndpoint(provider),
          promptHead: String((spec && spec.prompt) || "").slice(0, 120),
          status: immediate.status || "SUBMITTED",
        });
        if (emitProgress) {
          emitProgress({ nodeId, stage: "submitted", taskId, message: "任务已提交 · " + taskId });
        }
      }

      if (immediate.videoUrl) {
        return await finalizeDownload(immediate);
      }
      if (!taskId) {
        throw new Error("可灵 MCP 未返回 generationId 且无成片地址");
      }
    }

    /* 轮询 query_tasks */
    const pollIntervalMs = Math.max(100, Number(provider.videoPollIntervalMs) || 6000);
    const startedAt = Date.now();
    let finalInfo = null;
    while (true) {
      helpers.checkAborted(abKey);
      await helpers.sleepAbortable(pollIntervalMs, abKey);

      let qRes = null;
      for (let netFails = 1; ; netFails++) {
        try {
          qRes = await callMcpTool(provider, "query_tasks", { generationId: taskId }, 60000, rpcAbort);
          break;
        } catch (e) {
          if (!helpers.isTransientNetError(e) || netFails >= 10) throw helpers.tagTaskId(e, taskId);
          const waitSec = Math.min(30, 3 * netFails);
          if (emitProgress) {
            emitProgress({
              nodeId,
              stage: "poll",
              taskId,
              message: `查询断线，${waitSec}s 后重试（${netFails}/10）· ${taskId}`,
            });
          }
          await helpers.sleepAbortable(waitSec * 1000, abKey);
        }
      }

      const info = extractKlingWorkVideo(qRes);
      const st = info.status;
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

      if (st === "FAILED" || st === "FAIL" || st === "ERROR" || st === "CANCELED" || st === "CANCELLED") {
        recordLocalTask(provider, { taskId, status: st });
        throw helpers.tagTaskId(
          new Error("可灵视频生成失败（" + st + "）：" + (info.errMsg || "上游未返回具体原因")),
          taskId,
        );
      }

      if (st === "SUCCEED" || st === "SUCCEEDED" || st === "COMPLETED" || st === "SUCCESS" || st === "DONE" || info.videoUrl) {
        if (!info.videoUrl) {
          throw helpers.tagTaskId(new Error("可灵任务已完成但响应中缺少视频 URL"), taskId);
        }
        finalInfo = info;
        break;
      }
    }

    return await finalizeDownload(finalInfo);

    async function finalizeDownload(info) {
      const wfId = String((spec && spec.wfId) || "default");
      const dir = deps && typeof deps.assetsDirForWf === "function" ? deps.assetsDirForWf(wfId) : "";
      if (!dir) throw new Error("缺少资产存储目录（assetsDirForWf）");
      fs.mkdirSync(dir, { recursive: true });
      const baseName = String((spec && spec.outName) || "video_" + Date.now()).replace(/[^\w.-]/g, "_");
      const ext = helpers.inferVideoExt(info.videoUrl, spec && spec.videoOpts && spec.videoOpts.outputFormat);
      const outPath = path.join(dir, baseName + "." + ext);

      if (emitProgress) {
        emitProgress({ nodeId, stage: "download", taskId, message: "正在下载视频产物…" });
      }
      for (let tries = 1; ; tries++) {
        try {
          await helpers.downloadToFile(info.videoUrl, outPath, abKey);
          break;
        } catch (e) {
          if (!helpers.isTransientNetError(e) || tries >= 3) throw helpers.tagTaskId(e, taskId);
          await helpers.sleepAbortable(5000 * tries, abKey);
        }
      }

      if (taskId) {
        recordLocalTask(provider, { taskId, status: "SUCCEEDED", model: chosenModel });
      }

      return {
        ok: true,
        path: outPath,
        ext,
        lastFramePath: "",
        videoUrl: info.videoUrl,
        lastFrameUrl: "",
        taskId,
        duration: info.duration,
        resolution: info.resolution,
        usage: null,
      };
    }
  }

  return {
    getStatus,
    login,
    cancelLogin,
    logout,
    validateSession,
    listModels,
    listKlingTasks,
    discoverCapabilities,
    callKlingMcpVideo,
    discoverOAuthMetadata,
    ensureValidAccessToken,
  };
}

function buildKlingPreview(spec, helpers) {
  const provider = (spec && spec.provider) || {};
  const vo = (spec && spec.videoOpts) || {};
  const endpoint = resolveKlingMcpEndpoint(provider);
  const media = helpers.classifyVideoMedia(spec);
  const uploadPlan = [];
  const mark = (src, role) => {
    if (!src) return "";
    if (/^https?:\/\//i.test(src)) return src;
    uploadPlan.push({ name: role, value: `[file_upload] ${src}` });
    return "kling-upload://<待上传:" + path.basename(src) + ">";
  };

  const resolved = {
    firstFrame: mark(media.firstFrame, "first_image"),
    lastFrame: mark(media.lastFrame, "tail_image"),
    refImages: media.refImages.map((u, idx) => mark(u, "image_" + (idx + 1))),
    refVideos: media.refVideos.map((u, idx) => mark(u, "video_" + (idx + 1))),
    refAudios: media.refAudios.map((u, idx) => mark(u, "audio_" + (idx + 1))),
  };

  const reqTool = String(vo.klingToolMode || "auto");
  const guessedTool =
    reqTool !== "auto"
      ? reqTool
      : resolved.firstFrame || resolved.lastFrame
        ? "image_to_video"
        : resolved.refVideos.length || resolved.refAudios.length || resolved.refImages.length > 1 || media.mode === "reference"
          ? "omni_ref_video"
          : resolved.refImages.length === 1
            ? "image_to_video"
            : "text_to_video";

  const args = [];
  const prompt = String((spec && spec.prompt) || "").trim();
  if (prompt) args.push({ name: "prompt", value: prompt });
  if (vo.negativePrompt) args.push({ name: "negative_prompt", value: String(vo.negativePrompt) });
  if (vo.duration != null && Number(vo.duration) > 0) args.push({ name: "duration", value: String(Math.round(Number(vo.duration))) });
  if (vo.resolution) args.push({ name: "resolution", value: String(vo.resolution).toLowerCase() });
  if (vo.ratio) args.push({ name: "aspect_ratio", value: vo.ratio === "adaptive" ? "auto" : String(vo.ratio) });
  if (vo.klingKeepOriginalSound) args.push({ name: "keepOriginalSound", value: "true" });
  else if (typeof vo.audio === "boolean") args.push({ name: "enable_audio", value: String(vo.audio) });
  if (vo.shotType === "multi" || vo.shotType === "single") {
    args.push({ name: "prefer_multi_shots", value: String(vo.shotType === "multi") });
  }
  if (vo.klingHdr === "hdr") args.push({ name: "hdr", value: "hdr" });

  const inputs = [];
  if (resolved.firstFrame) inputs.push({ name: "first_image", inputType: "URL", url: resolved.firstFrame });
  if (resolved.lastFrame) inputs.push({ name: "tail_image", inputType: "URL", url: resolved.lastFrame });
  resolved.refImages.forEach((u, i) => inputs.push({ name: "image_" + (i + 1), inputType: "URL", url: u }));
  resolved.refVideos.forEach((u, i) => inputs.push({ name: "video_" + (i + 1), inputType: "URL", url: u }));
  resolved.refAudios.forEach((u, i) => inputs.push({ name: "audio_" + (i + 1), inputType: "URL", url: u }));

  return {
    ok: true,
    request: {
      method: "POST (MCP Streamable HTTP)",
      url: endpoint,
      pollTemplate: "MCP tools/call: query_tasks({ generationId })",
      headers: {
        Authorization: "Bearer <OAuth 2.1 Token (Encrypted in Main Process)>",
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      multipart: uploadPlan.length ? uploadPlan : null,
      body: {
        jsonrpc: "2.0",
        method: "tools/call",
        params: {
          name: guessedTool,
          arguments: {
            model: String((spec && spec.model) || "kling-video-v4_5_preview"),
            arguments: args,
            inputs: inputs.length ? inputs : undefined,
          },
        },
      },
    },
  };
}

module.exports = {
  KLING_MCP_CHANNELS,
  KLING_MCP_CHANNEL_CUSTOM,
  KLING_MCP_DEFAULT_CHANNEL,
  KLING_MCP_DEFAULT_BASE_URL,
  klingMcpChannelById,
  normalizeKlingMcpBaseUrl,
  klingMcpChannelOf,
  resolveKlingMcpEndpoint,
  extractVideoModelsFromWhoAmI,
  selectKlingToolAndModel,
  buildKlingToolCallArgs,
  parseSseFrames,
  extractMcpToolPayload,
  uuidv7,
  buildKlingPreview,
  createKlingMcpClient,
};
