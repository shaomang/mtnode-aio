"use strict";

/**
 * 可灵 AI（Kling AI）官方远程 MCP 适配器（基于 remote-mcp-core.js，零外部依赖）
 * -----------------------------------------------------------------------------
 * 1. 区域通道（面向中国境内直连）：
 *    - cn     : https://klingai.com/mcp/plugin（国内版）
 *    - custom : 用户自填 MCP 端点
 * 2. 鉴权 / 传输 / 凭据加密 / 任务台账 / 流式上传均由 remote-mcp-core.js 提供：
 *    - OAuth 2.1（AES-256-GCM 加密存 kling-mcp-auth.json，兼容旧档）；
 *    - 本地媒体通过 streamUploadMultipart 流式直传（消除大文件 readFileSync 内存峰值）。
 */

const fs = require("fs");
const path = require("path");
const {
  uuidv7,
  parseSseFrames,
  extractMcpToolPayload,
  streamUploadMultipart,
  createRemoteMcpClient,
} = require("./remote-mcp-core.js");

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

const AUTH_FILE_NAME = "kling-mcp-auth.json";
const KEY_FILE_NAME = "kling-mcp-auth.key";
const TASKS_FILE_NAME = "kling-mcp-tasks.json";

const VIDEO_TOOLS_ORDER = [
  "text_to_video",
  "image_to_video",
  "omni_ref_video",
  "motion_control",
  "draft_to_final_video",
];

const IMAGE_TOOLS_ORDER = [
  "text_to_image",
  "image_to_image",
];

const MODEL_PRIORITY = [
  "kling-video-v4_5_preview",
  "kling-video-v4_0",
  "kling-video-v4_0_flash",
  "kling-video-v3_0_omni",
  "kling-video-v3_0",
  "kling-video-v3_0_turbo",
  "kling-video-o1",
  "kling-video-v2_6",
  "kling-video-v2_5",
];

const IMAGE_MODEL_PRIORITY = [
  "kling-image-v4_0",
  "kling-image-v3_0_omni",
  "kling-image-o1",
  "kling-image-v3_0",
  "kling-image-v2_1",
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
      kind: "video",
      video: true,
      tools: m.tools,
      defaults: m.defaults,
      description: m.description,
    })),
  };
}

function extractImageModelsFromWhoAmI(whoAmI) {
  const avail = (whoAmI && whoAmI.availableModels) || {};
  const byId = new Map();
  for (const [toolName, toolInfo] of Object.entries(avail)) {
    if (!IMAGE_TOOLS_ORDER.includes(toolName)) continue;
    const models = Array.isArray(toolInfo && toolInfo.models) ? toolInfo.models : [];
    for (const m of models) {
      const id = String((m && (m.model || m.id)) || "").trim();
      if (!id) continue;
      if (!byId.has(id)) {
        byId.set(id, {
          id,
          name: String((m && m.name) || id),
          kind: "image",
          image: true,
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
    const ia = IMAGE_MODEL_PRIORITY.indexOf(a.id);
    const ib = IMAGE_MODEL_PRIORITY.indexOf(b.id);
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
      kind: "image",
      image: true,
      tools: m.tools,
      defaults: m.defaults,
      description: m.description,
    })),
  };
}

function extractAllModelsFromWhoAmI(whoAmI) {
  const vid = extractVideoModelsFromWhoAmI(whoAmI);
  const img = extractImageModelsFromWhoAmI(whoAmI);
  const seen = new Set();
  const models = [];
  const meta = [];
  for (const m of vid.meta.concat(img.meta)) {
    if (!m || !m.id || seen.has(m.id)) continue;
    seen.add(m.id);
    models.push(m.id);
    meta.push(m);
  }
  return { models, meta, video: vid, image: img };
}

function mapSizeToAspectAndRes(sizeStr, aspectAllowed, resAllowed) {
  const raw = String(sizeStr || "").trim().toLowerCase();
  const m = raw.match(/^(\d{2,5})\s*[x×*]\s*(\d{2,5})$/);
  let aspect = "auto";
  let res = "2k";
  if (m) {
    const w = Number(m[1]);
    const h = Number(m[2]);
    if (w > 0 && h > 0) {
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
      aspect = best;
      const maxEdge = Math.max(w, h);
      if (maxEdge >= 5000) res = "8k";
      else if (maxEdge >= 3000) res = "4k";
      else if (maxEdge >= 1500) res = "2k";
      else res = "1k";
    }
  }
  if (Array.isArray(aspectAllowed) && aspectAllowed.length) {
    const hit = matchEnumCaseInsensitive(aspectAllowed, aspect);
    if (hit) aspect = hit;
    else if (matchEnumCaseInsensitive(aspectAllowed, "auto")) aspect = matchEnumCaseInsensitive(aspectAllowed, "auto");
    else aspect = aspectAllowed[0];
  }
  if (Array.isArray(resAllowed) && resAllowed.length) {
    const hit = matchEnumCaseInsensitive(resAllowed, res);
    if (hit) res = hit;
    else {
      const pref = ["2k", "1k", "4k", "8k"].find((cand) => matchEnumCaseInsensitive(resAllowed, cand));
      res = pref ? matchEnumCaseInsensitive(resAllowed, pref) : resAllowed[0];
    }
  }
  return { aspect, res };
}

function extractKlingWorkImage(raw) {
  const obj = (raw && raw.data && typeof raw.data === "object" && !raw.status ? raw.data : raw) || {};
  const status = String(obj.status || obj.taskStatus || obj.task_status || obj.state || "").toUpperCase();
  const errMsg = String(obj.errorMessage || obj.errMsg || obj.message || obj.failReason || "").trim();
  const candidates = [];
  const pushUrl = (v) => {
    const s = String(v || "").trim();
    if (/^https?:\/\//i.test(s) && !/\.(mp4|mov|webm|mkv)(\?|$)/i.test(s)) candidates.push(s);
  };
  if (Array.isArray(obj.works)) {
    for (const w of obj.works) {
      if (!w || typeof w !== "object") continue;
      pushUrl(w.resource && (w.resource.imageUrl || w.resource.url || w.resource.resource));
      pushUrl(w.imageUrl || w.image_url || w.url || w.coverUrl);
    }
  }
  if (Array.isArray(obj.images)) {
    for (const img of obj.images) {
      if (typeof img === "string") pushUrl(img);
      else if (img && typeof img === "object") pushUrl(img.url || img.imageUrl || img.image_url);
    }
  }
  if (Array.isArray(obj.outputs)) {
    for (const o of obj.outputs) {
      if (typeof o === "string") pushUrl(o);
      else if (o && typeof o === "object") pushUrl(o.url || o.imageUrl || o.image_url);
    }
  }
  pushUrl(obj.imageUrl || obj.image_url || obj.url);
  return {
    status,
    imageUrl: candidates[0] || "",
    errMsg,
  };
}

function findModelDecl(whoAmI, toolName, modelId) {
  const avail = (whoAmI && whoAmI.availableModels) || {};
  const info = avail[toolName];
  if (!info || !Array.isArray(info.models)) return null;
  const want = String(modelId || "").trim();
  if (!want) {
    const defId = String(info.defaultModel || "").trim();
    return (
      info.models.find((m) => String((m && (m.model || m.id)) || "") === defId) ||
      info.models[0] ||
      null
    );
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
  const hasRefs =
    media.refImages.length > 0 || media.refVideos.length > 0 || media.refAudios.length > 0;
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
        } else if (
          resDecl.default !== undefined &&
          vo._resolutionExplicit !== true &&
          !vo.resolution
        ) {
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
        /* 留空让模型自动判断 */
      } else if (ratioDecl.default !== undefined) {
        setArg(ratioName, String(ratioDecl.default));
      } else if (ratioDecl.required && allowed.length) {
        setArg(ratioName, allowed[0]);
      }
    } else if (mapped !== "auto" || ratioDecl.required) {
      setArg(ratioName, mapped);
    }
  }

  /* 6. sound / audio / keepOriginalSound（互斥） */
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

  /* 9. 其余必填参数按 default 或首枚举兜底 */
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
      const items =
        toolSchema &&
        toolSchema.properties &&
        toolSchema.properties.inputs &&
        toolSchema.properties.inputs.items;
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
      (declInputs.find((i) => /first|start|image_1/i.test(String(i.name || ""))) || {}).name ||
      "first_image";
    const tailSlot =
      (declInputs.find((i) => /tail|last|end|image_2/i.test(String(i.name || ""))) || {}).name ||
      "tail_image";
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
  if (
    outInputs.length ||
    (Array.isArray(toolSchema && toolSchema.required) && toolSchema.required.includes("inputs"))
  ) {
    payload.inputs = outInputs;
  }
  return payload;
}

function createKlingMcpClient(opts) {
  opts = opts || {};
  const core = createRemoteMcpClient({
    label: "可灵 AI",
    authSettingsHint: "请在「设置 → 视频模型 → 可灵 AI（MCP）」中完成账号登录授权",
    dataDir: opts.dataDir,
    openExternal: opts.openExternal,
    onWarn: opts.onWarn,
    authMode: "oauth21",
    authFileName: AUTH_FILE_NAME,
    keyFileName: KEY_FILE_NAME,
    tasksFileName: TASKS_FILE_NAME,
    defaultScopes: ["generation.create", "generation.read", "account.credit.read"],
    resolveEndpoint: resolveKlingMcpEndpoint,
    resolveChannel: (p) => klingMcpChannelOf(p) || KLING_MCP_DEFAULT_CHANNEL,
    formatToolError: formatKlingError,
  });

  async function discoverCapabilities(provider, opt) {
    const o = opt || {};
    const ent = core.getSessionEntry(provider);
    if (
      !o.force &&
      ent.whoAmI &&
      ent.toolsByName.size > 0 &&
      Date.now() - ent.capFetchedAt < core.capCacheTtlMs
    ) {
      return { toolsByName: ent.toolsByName, whoAmI: ent.whoAmI };
    }
    const toolsByName = await core.listAllTools(provider, o);
    let whoArgs = {};
    const whoTool = toolsByName.get("who_am_i");
    if (whoTool && whoTool.inputSchema && whoTool.inputSchema.properties && whoTool.inputSchema.properties.tools) {
      const availGenTools = VIDEO_TOOLS_ORDER.concat(IMAGE_TOOLS_ORDER).filter((t) => toolsByName.has(t));
      if (availGenTools.length) whoArgs = { tools: availGenTools };
    }
    let whoAmI = {};
    if (whoTool) {
      whoAmI = await core.callTool(provider, "who_am_i", whoArgs, 30000, o);
    }
    ent.whoAmI = whoAmI;
    ent.capFetchedAt = Date.now();
    return { toolsByName, whoAmI };
  }

  async function queryCredits(provider) {
    const ent = core.getSessionEntry(provider);
    if (!ent.toolsByName.has("query_membership_and_credits")) return null;
    try {
      const data = await core.callTool(provider, "query_membership_and_credits", {}, 20000);
      ent.credits = data;
      return data;
    } catch {
      return null;
    }
  }

  function normalizeKlingAccount(rawAccount, whoAmI, credits) {
    const a = rawAccount && typeof rawAccount === "object" ? rawAccount : {};
    const w = whoAmI && typeof whoAmI === "object" ? whoAmI : {};
    const c = credits && typeof credits === "object" ? credits : {};
    const userId = a.userId ?? w.userId ?? c.userId ?? "";
    const rawName = String(
      a.nickname || a.userName || a.username || a.name || w.nickname || w.userName || w.username || "",
    ).trim();
    const name = rawName || (userId !== "" && userId !== null ? "ID " + String(userId) : "");
    const tier = String(
      c.membershipTypeDescription ||
        c.membershipType ||
        a.tier ||
        a.membershipTypeDescription ||
        w.membershipTier ||
        w.tier ||
        "",
    ).trim();
    const tierCode = String(c.membershipType || a.tierCode || "").trim();
    if (!name && !tier && userId === "") return null;
    const out = {};
    if (name) out.name = name;
    if (tier) out.tier = tier;
    if (tierCode) out.tierCode = tierCode;
    if (userId !== "" && userId !== null) out.userId = userId;
    return out;
  }

  async function refreshAccountAndCapabilities(provider, opt) {
    const o = opt || {};
    const cap = await discoverCapabilities(provider, { force: !!o.force });
    const extracted = extractAllModelsFromWhoAmI(cap.whoAmI);
    const credits = await queryCredits(provider);
    const rawAccount =
      (cap.whoAmI && (cap.whoAmI.user || cap.whoAmI.account || cap.whoAmI.profile)) ||
      (cap.whoAmI && (cap.whoAmI.nickname || cap.whoAmI.userName || cap.whoAmI.userId)
        ? {
            name: cap.whoAmI.nickname || cap.whoAmI.userName || "",
            userId: cap.whoAmI.userId,
            tier: cap.whoAmI.membershipTier || cap.whoAmI.tier || "",
          }
        : null);
    const account = normalizeKlingAccount(rawAccount, cap.whoAmI, credits);
    const rec = core.getAuthRecord(provider);
    if (rec) {
      rec.accountSummary = {
        account,
        credits,
        models: extracted.models,
        meta: extracted.meta,
      };
      core.setAuthRecord(provider, rec);
    }
    return core.sanitizeStatus(provider, rec, {
      account,
      credits,
      models: extracted.models,
      meta: extracted.meta,
    });
  }

  async function getStatus(provider) {
    const rec = core.getAuthRecord(provider);
    if (!rec || !rec.accessToken) return core.sanitizeStatus(provider, null);
    if (provider && provider.refresh) {
      try {
        await core.ensureValidAccessToken(provider, { forceRefresh: false });
        return await refreshAccountAndCapabilities(provider, { force: true });
      } catch (err) {
        const curRec = core.getAuthRecord(provider);
        const curSum = (curRec && curRec.accountSummary) || {};
        return Object.assign(
          core.sanitizeStatus(provider, curRec, {
            account: normalizeKlingAccount(curSum.account, null, curSum.credits),
            credits: curSum.credits || null,
          }),
          {
            ok: false,
            error: String((err && err.message) || err),
          },
        );
      }
    }
    const sum = rec.accountSummary || {};
    return core.sanitizeStatus(provider, rec, {
      account: normalizeKlingAccount(sum.account, null, sum.credits),
      credits: sum.credits || null,
    });
  }

  async function login(params) {
    return await core.login(params, (provider) =>
      refreshAccountAndCapabilities(provider, { force: true }),
    );
  }

  async function validateSession(provider) {
    try {
      await core.ensureValidAccessToken(provider, { forceRefresh: false });
      const st = await refreshAccountAndCapabilities(provider, { force: true });
      return { ok: true, status: st };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  }

  async function listModels(provider) {
    await core.ensureValidAccessToken(provider, { forceRefresh: false });
    const cap = await discoverCapabilities(provider, { force: true });
    const extracted = extractAllModelsFromWhoAmI(cap.whoAmI);
    const rec = core.getAuthRecord(provider);
    if (rec) {
      rec.accountSummary = Object.assign({}, rec.accountSummary || {}, {
        models: extracted.models,
        meta: extracted.meta,
      });
      core.setAuthRecord(provider, rec);
    }
    return {
      ok: true,
      models: extracted.models,
      meta: extracted.meta,
      endpoint: resolveKlingMcpEndpoint(provider),
    };
  }

  async function listKlingTasks(provider, opts) {
    await core.ensureValidAccessToken(provider, { forceRefresh: false });
    const rawList = core.listLocalTasks(provider);
    const o = opts || {};
    const pageNo = Math.max(1, Math.round(Number(o.pageNo) || 1));
    const pageSize = Math.min(50, Math.max(1, Math.round(Number(o.pageSize) || 20)));

    let refreshedAny = false;
    for (let i = 0; i < Math.min(5, rawList.length); i++) {
      const row = rawList[i];
      if (!row || !row.taskId) continue;
      if (
        /^(SUCCEED|SUCCEEDED|COMPLETED|SUCCESS|FAILED|FAIL|ERROR|CANCELED|CANCELLED)$/i.test(
          String(row.status || ""),
        )
      ) {
        continue;
      }
      try {
        const q = await core.callTool(provider, "query_tasks", { generationId: row.taskId }, 15000);
        const st = String((q && q.status) || "").toUpperCase();
        if (st && st !== row.status) {
          row.status = st;
          row.updatedAt = Date.now();
          refreshedAny = true;
        }
      } catch {}
    }
    if (refreshedAny) core.replaceLocalTasks(provider, rawList);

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

  /* 两步 file_upload（流式 multipart 直传，零整文件 Buffer 峰值） */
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
    const ticketRes = await core.callTool(provider, "file_upload", ticketArgs, 30000, rpcAbort);
    const d = (ticketRes && ticketRes.data && typeof ticketRes.data === "object" ? ticketRes.data : ticketRes) || {};
    const ticket = String(d.ticket || ticketRes.ticket || "").trim();
    const uploadUrl = String(d.uploadUrl || d.upload_url || ticketRes.uploadUrl || ticketRes.upload_url || "").trim();
    if (!ticket || !uploadUrl) {
      throw new Error("可灵 file_upload 未返回有效的 ticket 或 uploadUrl");
    }

    helpers.checkAborted(abKey);
    const upRes = await streamUploadMultipart(
      uploadUrl,
      { ticket },
      "file",
      abs,
      mimeType,
      {
        filename,
        abKey,
        ensureTaskEntry: helpers.ensureTaskEntry,
        timeoutMs: 300000,
        timeoutMessage: "上传媒体至可灵超时",
      },
    );
    if (upRes.status >= 400) {
      throw new Error(`上传媒体至可灵失败 HTTP ${upRes.status}：${String(upRes.text || "").slice(0, 300)}`);
    }
    const upJson = upRes.j;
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
    const q =
      (queryRes && queryRes.data && typeof queryRes.data === "object" && !Array.isArray(queryRes.works)
        ? queryRes.data
        : queryRes) || {};
    const status = String(q.status || q.taskStatus || "").trim().toUpperCase();
    const works = Array.isArray(q.works) ? q.works : [];
    const first =
      works.find((w) => w && (w.unwatermarkedUrl || w.noWatermarkUrl || w.url || w.videoUrl || w.mediaUrl)) ||
      works[0] ||
      {};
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
    await core.ensureValidAccessToken(provider, { forceRefresh: false });

    const media = helpers.classifyVideoMedia(spec);
    let taskId = String((spec && spec.resumeTaskId) || "").trim();
    let chosenModel = String((spec && spec.model) || "");
    let chosenTool = "";

    if (taskId) {
      await core.ensureInitialized(provider, rpcAbort);
      const ent = core.getSessionEntry(provider);
      if (ent.toolsByName.size === 0) await core.listAllTools(provider, rpcAbort);
      helpers.recordVideoTask(deps, spec && spec.wfId, {
        phase: "resumed",
        taskId,
        nodeId,
        model: chosenModel,
        providerId: String((spec && spec.providerId) || provider.id || ""),
      });
      if (emitProgress) {
        emitProgress({ nodeId, stage: "resume", taskId, message: "断点续联 · 接着轮询 " + taskId });
      }
    } else {
      const { toolsByName, whoAmI } = await discoverCapabilities(provider, {
        force: false,
        abKey,
        ensureTaskEntry: helpers.ensureTaskEntry,
      });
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
        submitRes = await core.callTool(provider, chosenTool, toolArgs, 120000, rpcAbort);
      } catch (e) {
        const err = e instanceof Error ? e : new Error(String(e));
        if (helpers.isTransientNetError(err)) {
          err.submitUncertain = true;
          err.hint = "提交请求断在半路，服务端可能已经创建任务，请勿盲目重复提交，可在可灵官网或稍后核实任务记录。";
        }
        throw err;
      }

      const subData =
        (submitRes && submitRes.data && typeof submitRes.data === "object" && !submitRes.generationId
          ? submitRes.data
          : submitRes) || {};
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
        core.recordLocalTask(provider, {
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

      if (immediate.videoUrl) return await finalizeDownload(immediate);
      if (!taskId) throw new Error("可灵 MCP 未返回 generationId 且无成片地址");
    }

    const pollIntervalMs = Math.max(100, Number(provider.videoPollIntervalMs) || 6000);
    const startedAt = Date.now();
    let finalInfo = null;
    while (true) {
      helpers.checkAborted(abKey);
      await helpers.sleepAbortable(pollIntervalMs, abKey);

      let qRes = null;
      for (let netFails = 1; ; netFails++) {
        try {
          qRes = await core.callTool(provider, "query_tasks", { generationId: taskId }, 60000, rpcAbort);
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
        core.recordLocalTask(provider, { taskId, status: st });
        throw helpers.tagTaskId(
          new Error("可灵视频生成失败（" + st + "）：" + (info.errMsg || "上游未返回具体原因")),
          taskId,
        );
      }

      if (
        st === "SUCCEED" ||
        st === "SUCCEEDED" ||
        st === "COMPLETED" ||
        st === "SUCCESS" ||
        st === "DONE" ||
        info.videoUrl
      ) {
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
        core.recordLocalTask(provider, { taskId, status: "SUCCEEDED", model: chosenModel });
      }

      if (emitProgress) {
        emitProgress({ nodeId, stage: "done", taskId, message: "视频下载完成" });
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

  async function callKlingMcpImage(spec, deps, helpers) {
    const provider = (spec && spec.provider) || {};
    const abKey = String((spec && spec.abKey) || "");
    const rpcAbort = { abKey, ensureTaskEntry: helpers.ensureTaskEntry };

    await core.ensureValidAccessToken(provider, { forceRefresh: false });
    const cap = await discoverCapabilities(provider, { force: false, abKey, ensureTaskEntry: helpers.ensureTaskEntry });
    const toolsByName = cap.toolsByName;
    const whoAmI = cap.whoAmI;
    const rawImages = Array.isArray(spec && spec.images) ? spec.images.filter(Boolean) : [];
    const wantRef = rawImages.length > 0;

    const imgExtracted = extractImageModelsFromWhoAmI(whoAmI);
    const chosenModel = String((spec && spec.model) || imgExtracted.models[0] || "kling-image-v4_0").trim();
    const canI2I = toolsByName.has("image_to_image") && !!findModelDecl(whoAmI, "image_to_image", chosenModel);
    const canT2I = toolsByName.has("text_to_image") && !!findModelDecl(whoAmI, "text_to_image", chosenModel);

    let chosenTool = "";
    if (wantRef && canI2I) chosenTool = "image_to_image";
    else if (!wantRef && canT2I) chosenTool = "text_to_image";
    else if (canI2I && wantRef) chosenTool = "image_to_image";
    else if (canT2I) chosenTool = "text_to_image";
    else if (canI2I) chosenTool = "image_to_image";
    else {
      throw new Error(`当前可灵账号未开放图像模型「${chosenModel}」（可用图像模型：${imgExtracted.models.join(", ") || "无"}）`);
    }

    const modelDecl = findModelDecl(whoAmI, chosenTool, chosenModel);
    const toolSchema = (toolsByName.get(chosenTool) && toolsByName.get(chosenTool).inputSchema) || {};
    const traceId = uuidv7();
    const declArgs = Array.isArray(modelDecl && modelDecl.arguments) ? modelDecl.arguments : [];
    const declMap = new Map(declArgs.filter((a) => a && a.name).map((a) => [String(a.name), a]));
    const outArgs = [];
    const setArg = (name, value) => {
      if (!declMap.size || declMap.has(name)) {
        const idx = outArgs.findIndex((x) => x.name === name);
        const item = { name, value: String(value) };
        if (idx >= 0) outArgs[idx] = item;
        else outArgs.push(item);
      }
    };

    const prompt = String((spec && spec.prompt) || "").trim();
    if (prompt) setArg("prompt", prompt);
    else if (declMap.get("prompt") && declMap.get("prompt").required) {
      throw new Error("请填写图像提示词（Prompt）");
    }

    const aspectDecl = declMap.get("aspect_ratio");
    const resDecl = declMap.get("img_resolution") || declMap.get("resolution");
    const mapped = mapSizeToAspectAndRes(spec && spec.size, argAllowedValues(aspectDecl), argAllowedValues(resDecl));
    if (aspectDecl) setArg("aspect_ratio", mapped.aspect);
    if (resDecl) setArg(resDecl.name, mapped.res);
    if (declMap.has("imageCount")) setArg("imageCount", "1");

    for (const a of declArgs) {
      if (!a || !a.name || outArgs.some((x) => x.name === a.name)) continue;
      if (a.required) {
        const allowed = argAllowedValues(a);
        if (a.default !== undefined) setArg(a.name, String(a.default));
        else if (allowed && allowed.length) setArg(a.name, allowed[0]);
      }
    }

    const outInputs = [];
    if (chosenTool === "image_to_image" && rawImages.length) {
      const declInputs = Array.isArray(modelDecl && modelDecl.inputs) ? modelDecl.inputs : [];
      const slotNames = declInputs.map((i) => String((i && i.name) || "")).filter(Boolean);
      const maxSlots = slotNames.length || 10;
      const toUpload = rawImages.slice(0, maxSlots);
      for (let i = 0; i < toUpload.length; i++) {
        helpers.checkAborted(abKey);
        const url = await uploadKlingFile(provider, toUpload[i], traceId, toolsByName, helpers, abKey);
        const slotName = slotNames[i] || `image_${i + 1}`;
        outInputs.push({ name: slotName, inputType: "URL", url: String(url) });
      }
    }

    const callArgs = {
      model: String((modelDecl && (modelDecl.model || modelDecl.id)) || chosenModel),
      arguments: outArgs,
    };
    if (outInputs.length) callArgs.inputs = outInputs;
    if (toolSchema && toolSchema.properties && toolSchema.properties.taskTraceId) {
      callArgs.taskTraceId = traceId;
    }

    const submitRes = await core.callTool(provider, chosenTool, callArgs, 120000, rpcAbort);
    const subData =
      (submitRes && submitRes.data && typeof submitRes.data === "object" && !submitRes.generationId
        ? submitRes.data
        : submitRes) || {};
    const taskId = String(subData.generationId || subData.taskId || subData.task_id || subData.id || "").trim();
    let imgInfo = extractKlingWorkImage(subData);

    if (taskId) {
      core.recordLocalTask(provider, {
        taskId,
        model: chosenModel,
        tool: chosenTool,
        endpoint: resolveKlingMcpEndpoint(provider),
        promptHead: prompt.slice(0, 120),
        status: imgInfo.status || "SUBMITTED",
      });
    }

    if (!imgInfo.imageUrl) {
      if (!taskId) throw new Error("可灵 MCP 图像任务未返回 generationId 且无图片 URL");
      const pollIntervalMs = Math.max(100, Number(provider.imagePollIntervalMs || provider.videoPollIntervalMs) || 3000);
      while (true) {
        helpers.checkAborted(abKey);
        await helpers.sleepAbortable(pollIntervalMs, abKey);
        let qRes = null;
        for (let netFails = 1; ; netFails++) {
          try {
            qRes = await core.callTool(provider, "query_tasks", { generationId: taskId }, 60000, rpcAbort);
            break;
          } catch (e) {
            if (!helpers.isTransientNetError(e) || netFails >= 10) throw helpers.tagTaskId(e, taskId);
            await helpers.sleepAbortable(Math.min(30000, 3000 * netFails), abKey);
          }
        }
        imgInfo = extractKlingWorkImage(qRes);
        const st = imgInfo.status;
        if (st === "FAILED" || st === "FAIL" || st === "ERROR" || st === "CANCELED" || st === "CANCELLED") {
          core.recordLocalTask(provider, { taskId, status: st });
          throw helpers.tagTaskId(
            new Error("可灵图像生成失败（" + st + "）：" + (imgInfo.errMsg || "上游未返回具体原因")),
            taskId,
          );
        }
        if (
          st === "SUCCEED" ||
          st === "SUCCEEDED" ||
          st === "COMPLETED" ||
          st === "SUCCESS" ||
          st === "DONE" ||
          imgInfo.imageUrl
        ) {
          if (!imgInfo.imageUrl) {
            throw helpers.tagTaskId(new Error("可灵图像任务已完成但响应中缺少图片 URL"), taskId);
          }
          break;
        }
      }
    }

    const got = await helpers.fetchBuffer(imgInfo.imageUrl, abKey);
    if (taskId) {
      core.recordLocalTask(provider, { taskId, status: "SUCCEEDED", model: chosenModel });
    }
    return {
      ok: true,
      base64: got.buf.toString("base64"),
      ext: got.ext || "png",
      imageUrl: imgInfo.imageUrl,
      taskId,
    };
  }

  return {
    getStatus,
    login,
    cancelLogin: core.cancelLogin,
    logout: core.logout,
    validateSession,
    listModels,
    listKlingTasks,
    discoverCapabilities,
    callKlingMcpVideo,
    callKlingMcpImage,
    discoverOAuthMetadata: core.discoverOAuthMetadata,
    ensureValidAccessToken: core.ensureValidAccessToken,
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
  if (vo.duration != null && Number(vo.duration) > 0) {
    args.push({ name: "duration", value: String(Math.round(Number(vo.duration))) });
  }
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

function buildKlingImagePreview(spec) {
  const provider = (spec && spec.provider) || {};
  const endpoint = resolveKlingMcpEndpoint(provider);
  const rawImages = Array.isArray(spec && spec.images) ? spec.images.filter(Boolean) : [];
  const guessedTool = rawImages.length ? "image_to_image" : "text_to_image";
  const mapped = mapSizeToAspectAndRes(spec && spec.size);
  const args = [];
  const prompt = String((spec && spec.prompt) || "").trim();
  if (prompt) args.push({ name: "prompt", value: prompt });
  args.push({ name: "aspect_ratio", value: mapped.aspect });
  args.push({ name: "img_resolution", value: mapped.res });
  args.push({ name: "imageCount", value: "1" });
  const inputs = rawImages.map((src, i) => ({
    name: `image_${i + 1}`,
    inputType: "URL",
    url: /^https?:\/\//i.test(src) ? src : `kling-upload://<待上传:${path.basename(src)}>`,
  }));
  return {
    ok: true,
    request: {
      method: "POST (MCP Streamable HTTP · 图像)",
      url: endpoint,
      pollTemplate: "MCP tools/call: query_tasks({ generationId })",
      headers: {
        Authorization: "Bearer <OAuth 2.1 Token (Encrypted in Main Process)>",
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      multipart: rawImages
        .filter((s) => !/^https?:\/\//i.test(s))
        .map((s, i) => ({ name: `image_${i + 1}`, value: `[file_upload] ${s}` }))
        .concat([]),
      body: {
        jsonrpc: "2.0",
        method: "tools/call",
        params: {
          name: guessedTool,
          arguments: {
            model: String((spec && spec.model) || "kling-image-v4_0"),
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
  IMAGE_TOOLS_ORDER,
  klingMcpChannelById,
  normalizeKlingMcpBaseUrl,
  klingMcpChannelOf,
  resolveKlingMcpEndpoint,
  extractVideoModelsFromWhoAmI,
  extractImageModelsFromWhoAmI,
  extractAllModelsFromWhoAmI,
  mapSizeToAspectAndRes,
  selectKlingToolAndModel,
  buildKlingToolCallArgs,
  parseSseFrames,
  extractMcpToolPayload,
  uuidv7,
  buildKlingPreview,
  buildKlingImagePreview,
  createKlingMcpClient,
};
