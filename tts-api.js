"use strict";

/**
 * tts-api.js
 * ─────────────────────────────────────────────────────────────────────────────
 * 中国境内 6 大云端语音合成（TTS）提供商 + MiniMax 官方 MCP + 自定义 OpenAI 兼容
 * 语音 API 统一适配层（零外部依赖，纯 Node 内置 crypto / http / https / fs）。
 *
 * 覆盖类型：
 *   1. tts_volc        : 火山引擎 · 豆包语音大模型（Seed-TTS 2.0 · v3 单向流 / v1 HTTP）
 *   2. tts_minimax     : MiniMax · 海螺语音 API（Speech-2.8 / v1/t2a_v2）
 *   3. tts_minimax_mcp : MiniMax · 海螺语音官方 MCP（远程 Streamable HTTP MCP 或直连回退）
 *   4. tts_bailian     : 阿里云百炼 · CosyVoice / Qwen-TTS（DashScope / 专属 Workspace 域名）
 *   5. tts_tencent     : 腾讯云 · 语音合成大模型（TC3-HMAC-SHA256 TextToVoice）
 *   6. tts_iflytek     : 科大讯飞 · 星火超拟人语音（WebSocket HMAC-SHA256）
 *   7. tts_stepfun     : 阶跃星辰 · Step-TTS（OpenAI 兼容 /audio/speech）
 *   8. tts_custom      : 自定义语音 API（OpenAI /audio/speech 兼容）
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const http = require("http");
const https = require("https");

const TTS_PROVIDER_TYPES = new Set([
  "tts_volc",
  "tts_minimax",
  "tts_minimax_mcp",
  "tts_bailian",
  "tts_tencent",
  "tts_iflytek",
  "tts_stepfun",
  "tts_custom",
]);

function isMcpTtsProviderType(t) {
  return String(t || "").trim().toLowerCase() === "tts_minimax_mcp";
}

const TTS_DEFAULT_MODELS = {
  tts_volc: ["doubao-seed-tts-2.0", "seed-tts-2.0", "doubao-seed-audio-1-5-261128", "seed-tts-1.0", "volc-mega-tts"],
  tts_minimax: ["speech-2.8-hd", "speech-2.8-turbo", "speech-2.6-hd", "speech-2.6-turbo", "speech-02-hd"],
  tts_minimax_mcp: ["speech-2.8-hd", "speech-2.8-turbo", "speech-2.6-hd", "speech-2.6-turbo", "speech-02-hd"],
  tts_bailian: [
    "qwen-audio-3.1-tts-flash",
    "qwen-audio-3.1-tts-plus",
    "qwen-audio-3.1-tts-next",
    "qwen-audio-3.0-tts-plus",
    "qwen-audio-3.0-tts-flash",
    "qwen3-tts-flash",
    "cosyvoice-v3.5-plus",
    "cosyvoice-v3.5-flash",
    "cosyvoice-v3-plus",
    "cosyvoice-v3-flash",
    "cosyvoice-v2",
  ],
  tts_tencent: ["tencent-tts-llm", "tencent-tts-standard"],
  tts_iflytek: ["spark-super-tts", "xfyun-tts-v2"],
  tts_stepfun: ["step-tts-2", "step-tts-mini", "step-tts-vivid"],
  tts_custom: ["tts-1", "tts-1-hd"],
};

const TTS_PRESET_VOICES = {
  tts_volc: [
    { id: "zh_female_vv_uranus_bigtts", label: "Vivi（女 · Seed-TTS 2.0 官方默认 · 支持方言）" },
    { id: "zh_female_tianmeixiaoyuan_moon_bigtts", label: "甜美小源（女 · 大模型）" },
    { id: "zh_male_aojiaobazong_moon_bigtts", label: "傲娇霸总（男 · 大模型）" },
    { id: "zh_female_shuangkuaisisi_moon_bigtts", label: "爽快思思（女 · 大模型）" },
    { id: "zh_male_wennuanahu_moon_bigtts", label: "温暖阿虎（男 · 大模型）" },
    { id: "zh_female_wanwanxiaohe_moon_bigtts", label: "湾湾小何（女 · 大模型）" },
    { id: "zh_male_shaonianzixin_moon_bigtts", label: "少年梓辛（男 · 大模型）" },
  ],
  tts_minimax: [
    { id: "male-qn-qingse", label: "青涩青年（男）" },
    { id: "female-shaonv", label: "少女（女）" },
    { id: "female-yujie", label: "御姐（女）" },
    { id: "male-qn-jingying", label: "精英青年（男）" },
    { id: "presenter_male", label: "男性主持人" },
    { id: "presenter_female", label: "女性主持人" },
    { id: "audiobook_male_1", label: "有声书男声" },
    { id: "audiobook_female_1", label: "有声书女声" },
  ],
  tts_minimax_mcp: [
    { id: "male-qn-qingse", label: "青涩青年（男）" },
    { id: "female-shaonv", label: "少女（女）" },
    { id: "female-yujie", label: "御姐（女）" },
    { id: "male-qn-jingying", label: "精英青年（男）" },
    { id: "presenter_male", label: "男性主持人" },
    { id: "presenter_female", label: "女性主持人" },
    { id: "audiobook_male_1", label: "有声书男声" },
    { id: "audiobook_female_1", label: "有声书女声" },
  ],
  tts_bailian: [
    { id: "Cherry", label: "Cherry（芊悦 · 女）" },
    { id: "Serena", label: "Serena（苏瑶 · 女）" },
    { id: "Ethan", label: "Ethan（晨煦 · 男）" },
    { id: "Chelsie", label: "Chelsie（千雪 · 女）" },
    { id: "longxiaochun_v2", label: "龙小淳 v2（女 · CosyVoice）" },
    { id: "longwan_v2", label: "龙婉 v2（女 · CosyVoice）" },
    { id: "longcheng_v2", label: "龙橙 v2（男 · CosyVoice）" },
    { id: "longshu_v2", label: "龙书 v2（男 · 旁白）" },
  ],
  tts_tencent: [
    { id: "501000", label: "智逍遥（大模型男声）" },
    { id: "501001", label: "智瑜（大模型女声）" },
    { id: "501002", label: "智聆（大模型女声）" },
    { id: "501003", label: "智美（大模型女声）" },
    { id: "101001", label: "智瑜（精品女声）" },
    { id: "101002", label: "智聆（精品女声）" },
    { id: "101004", label: "智云（精品男声）" },
  ],
  tts_iflytek: [
    { id: "x5_lingxiaoxuan_flow", label: "聆小璇（星火超拟人 · 女）" },
    { id: "x5_lingfeiyi_flow", label: "聆飞逸（星火超拟人 · 男）" },
    { id: "x5_lingyuyan_flow", label: "聆玉言（星火超拟人 · 女）" },
    { id: "x4_yezi", label: "小露（超拟人 · 女）" },
    { id: "xiaoyan", label: "讯飞小燕（经典女声）" },
    { id: "aisjiuxu", label: "许久（经典男声）" },
  ],
  tts_stepfun: [
    { id: "cixingnansheng", label: "磁性男声" },
    { id: "zhengpaiqingnian", label: "正派青年（男）" },
    { id: "wenrounvsheng", label: "温柔女声" },
    { id: "tianmeinvsheng", label: "甜美女声" },
    { id: "ganliannvsheng", label: "干练女声" },
    { id: "huopogirl", label: "活泼女孩" },
  ],
  tts_custom: [
    { id: "alloy", label: "alloy" },
    { id: "echo", label: "echo" },
    { id: "fable", label: "fable" },
    { id: "onyx", label: "onyx" },
    { id: "nova", label: "nova" },
    { id: "shimmer", label: "shimmer" },
  ],
};

function isSharedMultimodalTtsProvider(provider) {
  const p = provider || {};
  const t = String(p.type || "").trim().toLowerCase();
  if (t === "video_bailian_mcp" || t === "video_minimax_mcp") return true;
  if (t === "video_jimeng_mcp") {
    return String(p.videoChannel || "").trim().toLowerCase() === "ark_cli";
  }
  return false;
}

function getVoicesForProvider(providerOrType) {
  const raw = typeof providerOrType === "string"
    ? providerOrType.trim().toLowerCase()
    : String((providerOrType && providerOrType.type) || "").trim().toLowerCase();
  const alias = {
    video_bailian_mcp: "tts_bailian",
    video_minimax_mcp: "tts_minimax",
    video_jimeng_mcp: "tts_volc",
  };
  const t = alias[raw] || raw;
  const list = TTS_PRESET_VOICES[t] || TTS_PRESET_VOICES.tts_custom;
  return list.map((x) => Object.assign({}, x));
}

function listTtsProviderModels(provider) {
  const p = provider || {};
  const t = String(p.type || "").trim().toLowerCase();
  if (!TTS_PROVIDER_TYPES.has(t)) return null;
  const models = (TTS_DEFAULT_MODELS[t] || TTS_DEFAULT_MODELS.tts_custom).slice();
  return {
    ok: true,
    models,
    meta: models.map((id) => ({ id, name: id, kind: "tts", tts: true })),
    voices: getVoicesForProvider(t),
    endpoint: String(p.baseUrl || "").trim() || t,
  };
}

function sha256Hex(str) {
  return crypto.createHash("sha256").update(str, "utf8").digest("hex");
}

function hmacBuf(key, msg) {
  return crypto.createHmac("sha256", key).update(msg, "utf8").digest();
}

function sanitizeFileBase(name) {
  const s = String(name || "tts")
    .replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return (s || "tts").slice(0, 64);
}

function normAudioFormat(fmt) {
  const f = String(fmt || "mp3").trim().toLowerCase();
  if (f === "wav" || f === "ogg" || f === "ogg_opus" || f === "opus" || f === "flac" || f === "pcm" || f === "aac") return f;
  return "mp3";
}

function clampNum(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function parseExtraJson(raw) {
  if (!raw) return {};
  if (typeof raw === "object" && !Array.isArray(raw)) return Object.assign({}, raw);
  const s = String(raw || "").trim();
  if (!s) return {};
  try {
    const parsed = JSON.parse(s);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function httpRequestBuffer(urlStr, opts, timeoutMs = 120000, redirects = 0) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(urlStr);
    } catch (e) {
      return reject(new Error("无效的 TTS 接口地址：" + urlStr));
    }
    const mod = parsed.protocol === "http:" ? http : https;
    const reqOpts = {
      method: (opts && opts.method) || "GET",
      hostname: parsed.hostname,
      port: parsed.port || (parsed.protocol === "http:" ? 80 : 443),
      path: parsed.pathname + parsed.search,
      headers: Object.assign({}, (opts && opts.headers) || {}),
      timeout: timeoutMs,
    };
    const req = mod.request(reqOpts, (res) => {
      const code = res.statusCode || 0;
      if (code >= 300 && code < 400 && res.headers.location && redirects < 5) {
        res.resume();
        const nextUrl = new URL(res.headers.location, parsed).toString();
        return httpRequestBuffer(nextUrl, { method: "GET" }, timeoutMs, redirects + 1).then(resolve, reject);
      }
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        resolve({
          status: code,
          headers: res.headers || {},
          buffer: Buffer.concat(chunks),
        });
      });
      res.on("error", reject);
    });
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("TTS 请求超时（" + Math.round(timeoutMs / 1000) + "s）")));
    if (opts && opts.body != null) {
      req.write(opts.body);
    }
    req.end();
  });
}

async function downloadAudioBuffer(url, timeoutMs = 120000) {
  const r = await httpRequestBuffer(url, { method: "GET" }, timeoutMs);
  if (r.status < 200 || r.status >= 300) {
    throw new Error(`下载 TTS 音频失败 HTTP ${r.status}`);
  }
  return r.buffer;
}

function saveAudioBuffer(destDir, outName, ext, buf) {
  if (!buf || !buf.length) throw new Error("TTS 服务端未返回有效音频数据");
  const safeExt = normAudioFormat(ext);
  fs.mkdirSync(destDir, { recursive: true });
  const base = sanitizeFileBase(outName || "tts_" + Date.now().toString(36));
  const fileName = `${base}_${Date.now().toString(36)}.${safeExt}`;
  const fullPath = path.join(destDir, fileName);
  fs.writeFileSync(fullPath, buf);
  return {
    path: fullPath,
    bytes: buf.length,
    ext: safeExt,
  };
}

function apiKeyOfHelper(provider, deps) {
  if (deps && typeof deps.apiKeyOf === "function") {
    const v = String(deps.apiKeyOf(provider) || "").trim();
    if (v) return v;
  }
  return String((provider && provider.apiKey) || "").trim();
}

/* ── 腾讯云 TC3-HMAC-SHA256 签名（纯 Node 导出供单测真跑） ─────────────────── */
function buildTencentTc3Headers({ secretId, secretKey, service = "tts", host = "tts.tencentcloudapi.com", action = "TextToVoice", version = "2019-08-23", region = "ap-beijing", payload = "{}", timestamp = Math.floor(Date.now() / 1000) }) {
  const sid = String(secretId || "").trim();
  const skey = String(secretKey || "").trim();
  if (!sid || !skey) throw new Error("腾讯云 TTS 缺少 SecretId 或 SecretKey");
  const bodyStr = typeof payload === "string" ? payload : JSON.stringify(payload || {});
  const d = new Date(timestamp * 1000);
  const date = d.toISOString().slice(0, 10);
  const contentType = "application/json; charset=utf-8";
  const signedHeaders = "content-type;host;x-tc-action";
  const canonicalHeaders = `content-type:${contentType}\nhost:${host}\nx-tc-action:${action.toLowerCase()}\n`;
  const canonicalRequest = [
    "POST",
    "/",
    "",
    canonicalHeaders,
    signedHeaders,
    sha256Hex(bodyStr),
  ].join("\n");
  const credentialScope = `${date}/${service}/tc3_request`;
  const stringToSign = [
    "TC3-HMAC-SHA256",
    String(timestamp),
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");
  const secretDate = hmacBuf("TC3" + skey, date);
  const secretService = hmacBuf(secretDate, service);
  const secretSigning = hmacBuf(secretService, "tc3_request");
  const signature = crypto.createHmac("sha256", secretSigning).update(stringToSign, "utf8").digest("hex");
  const authorization = `TC3-HMAC-SHA256 Credential=${sid}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return {
    "Authorization": authorization,
    "Content-Type": contentType,
    "Host": host,
    "X-TC-Action": action,
    "X-TC-Version": version,
    "X-TC-Timestamp": String(timestamp),
    "X-TC-Region": region || "ap-beijing",
  };
}

/* ── 科大讯飞 WebSocket HMAC-SHA256 鉴权 URL（纯 Node 导出供单测真跑） ─────── */
function buildIflytekAuthUrl({ wsUrl, apiKey, apiSecret, date }) {
  const u = new URL(wsUrl);
  const ak = String(apiKey || "").trim();
  const as = String(apiSecret || "").trim();
  if (!ak || !as) throw new Error("科大讯飞 TTS 缺少 API Key 或 API Secret");
  const rfcDate = date || new Date().toUTCString();
  const signatureOrigin = `host: ${u.host}\ndate: ${rfcDate}\nGET ${u.pathname} HTTP/1.1`;
  const signature = crypto.createHmac("sha256", as).update(signatureOrigin, "utf8").digest("base64");
  const authOrigin = `api_key="${ak}", algorithm="hmac-sha256", headers="host date request-line", signature="${signature}"`;
  const authorization = Buffer.from(authOrigin, "utf8").toString("base64");
  u.searchParams.set("authorization", authorization);
  u.searchParams.set("date", rfcDate);
  u.searchParams.set("host", u.host);
  return u.toString();
}

/* ── 1. 火山引擎 · 豆包语音大模型 ──────────────────────────────────────────── */
async function callVolcTts(provider, apiKey, text, opts, destDir, outName) {
  const appId = String(provider.ttsAppId || provider.appId || "").trim();
  if (!appId) throw new Error("火山引擎 TTS 缺少 AppID（请在「设置 → 语音模型」中填写）");
  if (!apiKey) throw new Error("火山引擎 TTS 缺少 Access Token / API Key");
  const channel = String(provider.ttsChannel || "v3").toLowerCase();
  const model = String(opts.model || "seed-tts-2.0").trim();
  const voice = String(opts.voice || TTS_PRESET_VOICES.tts_volc[0].id).trim();
  const format = normAudioFormat(opts.format) === "wav" ? "wav" : "mp3";
  const speed = clampNum(opts.speed, 0.5, 2.0, 1.0);
  const volume = clampNum(opts.volume, 0.1, 2.0, 1.0);
  const pitch = clampNum(opts.pitch, -12, 12, 0);
  const base = String(provider.baseUrl || "https://openspeech.bytedance.com").trim().replace(/\/+$/, "");

  if (channel === "v1") {
    const payload = JSON.stringify({
      app: { appid: appId, token: apiKey, cluster: String(provider.ttsCluster || "volcano_tts") },
      user: { uid: "mtnode_user" },
      audio: {
        voice_type: voice,
        encoding: format,
        speed_ratio: speed,
        volume_ratio: volume,
        pitch_ratio: clampNum(1 + pitch / 24, 0.5, 1.5, 1.0),
      },
      request: {
        reqid: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
        text,
        text_type: "plain",
        operation: "query",
      },
    });
    const res = await httpRequestBuffer(`${base}/api/v1/tts`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer;${apiKey}`,
      },
      body: payload,
    });
    let j = null;
    try { j = JSON.parse(res.buffer.toString("utf8")); } catch {}
    if (res.status >= 400 || (j && j.code && j.code !== 3000)) {
      throw new Error(`火山引擎 TTS(v1) 失败：${(j && j.message) || res.buffer.toString("utf8").slice(0, 240)}`);
    }
    if (!j || !j.data) throw new Error("火山引擎 TTS(v1) 未返回音频数据");
    const audioBuf = Buffer.from(j.data, "base64");
    const saved = saveAudioBuffer(destDir, outName, format, audioBuf);
    return Object.assign({ ok: true, model, voice, provider: provider.name || "火山引擎豆包语音" }, saved);
  }

  // 默认 v3 单向流式 HTTP 接口（逐行 JSON chunk 返回 base64）
  const resourceId = String(provider.ttsResourceId || model || "seed-tts-2.0").trim();
  const sampleRate = Number(opts.sampleRate) > 0 ? Math.round(Number(opts.sampleRate)) : 24000;
  const audioParams = {
    format,
    sample_rate: sampleRate,
    speech_rate: Math.round((speed - 1) * 100),
    loudness_rate: Math.round((volume - 1) * 100),
  };
  if (Number(opts.bitrate) > 0) audioParams.bit_rate = Math.round(Number(opts.bitrate));
  if (opts.emotion) {
    audioParams.emotion = String(opts.emotion).trim();
    const es = Number(opts.emotionScale);
    if (Number.isFinite(es) && es >= 1 && es <= 5) audioParams.emotion_scale = Math.round(es);
  }
  if (opts.enableSubtitle) audioParams.enable_subtitle = true;
  const additions = {};
  if (opts.instruction) additions.context_texts = [String(opts.instruction).trim()];
  if (opts.language) additions.explicit_language = String(opts.language).trim();
  if (opts.dialect) additions.explicit_dialect = String(opts.dialect).trim();
  if (Number(opts.silenceMs) > 0) additions.silence_duration = Math.max(0, Math.min(30000, Math.round(Number(opts.silenceMs))));
  if (opts.textNorm) {
    additions.enable_latex_tn = true;
    additions.disable_markdown_filter = true;
  }
  const reqParams = {
    text,
    speaker: voice,
    audio_params: audioParams,
  };
  if (Object.keys(additions).length) reqParams.additions = JSON.stringify(additions);
  const bodyObj = { user: { uid: "mtnode_user" }, req_params: reqParams };
  const payload = JSON.stringify(bodyObj);
  const res = await httpRequestBuffer(`${base}/api/v3/tts/unidirectional`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Api-App-Id": appId,
      "X-Api-Access-Key": apiKey,
      "X-Api-Resource-Id": resourceId,
      "X-Api-Request-Id": crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
    },
    body: payload,
  });
  const textBody = res.buffer.toString("utf8");
  if (res.status >= 400) {
    throw new Error(`火山引擎 TTS(v3) 失败 HTTP ${res.status}：${textBody.slice(0, 300)}`);
  }
  const audioChunks = [];
  const subtitles = [];
  for (const line of textBody.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed);
      if (obj && obj.code && obj.code !== 0 && obj.code !== 20000000) {
        throw new Error(`火山引擎 TTS(v3) 错误 ${obj.code}：${obj.message || ""}`);
      }
      if (obj && typeof obj.data === "string" && obj.data) {
        audioChunks.push(Buffer.from(obj.data, "base64"));
      }
      if (obj && obj.sentence) subtitles.push(obj.sentence);
    } catch (e) {
      if (e && String(e.message || "").includes("火山引擎 TTS(v3) 错误")) throw e;
    }
  }
  if (!audioChunks.length) {
    throw new Error(`火山引擎 TTS(v3) 未返回音频分片：${textBody.slice(0, 240)}`);
  }
  const saved = saveAudioBuffer(destDir, outName, format, Buffer.concat(audioChunks));
  const out = Object.assign({ ok: true, model, voice, provider: provider.name || "火山引擎豆包语音" }, saved);
  if (subtitles.length) out.subtitles = subtitles;
  return out;
}

/* ── 2. MiniMax · 海螺语音 REST API (/v1/t2a_v2) ───────────────────────────── */
async function callMiniMaxTts(provider, apiKey, text, opts, destDir, outName) {
  if (!apiKey) throw new Error("MiniMax TTS 缺少 API Key（请在「设置 → 语音模型」中填写）");
  const base = String(provider.baseUrl || "https://api.minimaxi.com").trim().replace(/\/+$/, "");
  const groupId = String(provider.ttsGroupId || provider.groupId || "").trim();
  const model = String(opts.model || "speech-2.8-hd").trim();
  const voice = String(opts.voice || TTS_PRESET_VOICES.tts_minimax[0].id).trim();
  const fmtRaw = normAudioFormat(opts.format);
  const format = ["mp3", "wav", "flac", "pcm", "opus"].includes(fmtRaw) ? fmtRaw : "mp3";
  const speed = clampNum(opts.speed, 0.5, 2.0, 1.0);
  const vol = clampNum(opts.volume, 0.1, 2.0, 1.0);
  const pitch = Math.round(clampNum(opts.pitch, -12, 12, 0));
  const voiceSetting = { voice_id: voice, speed, vol, pitch };
  if (opts.emotion) voiceSetting.emotion = String(opts.emotion).trim();
  if (opts.textNorm) voiceSetting.text_normalization = true;
  const ch = Number(opts.channels);
  const audioSetting = {
    sample_rate: Number(opts.sampleRate) > 0 ? Math.round(Number(opts.sampleRate)) : 32000,
    bitrate: Number(opts.bitrate) > 0 ? Math.round(Number(opts.bitrate)) : 128000,
    format,
    channel: ch === 2 ? 2 : 1,
  };
  const bodyObj = {
    model,
    text,
    stream: false,
    output_format: "url",
    voice_setting: voiceSetting,
    audio_setting: audioSetting,
  };
  if (opts.pronunciation) {
    const rawList = Array.isArray(opts.pronunciation)
      ? opts.pronunciation
      : String(opts.pronunciation).split(/\r?\n/);
    const tone = rawList.map((x) => String(x || "").trim()).filter((x) => x.includes("/"));
    if (tone.length) bodyObj.pronunciation_dict = { tone };
  }
  if (opts.latexRead) voiceSetting.latex_read = true;
  if (opts.language) bodyObj.language_boost = String(opts.language).trim();
  if (opts.enableSubtitle) bodyObj.subtitle_enable = true;
  const payload = JSON.stringify(bodyObj);
  const url = `${base}/v1/t2a_v2${groupId ? `?GroupId=${encodeURIComponent(groupId)}` : ""}`;
  const res = await httpRequestBuffer(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiKey}`,
    },
    body: payload,
  });
  let j = null;
  try { j = JSON.parse(res.buffer.toString("utf8")); } catch {}
  if (res.status >= 400 || (j && j.base_resp && j.base_resp.status_code && j.base_resp.status_code !== 0)) {
    const msg = (j && j.base_resp && j.base_resp.status_msg) || res.buffer.toString("utf8").slice(0, 260);
    throw new Error(`MiniMax TTS 失败：${msg}`);
  }
  const data = (j && j.data) || {};
  let buf = null;
  if (typeof data.audio === "string" && data.audio) {
    if (/^https?:\/\//i.test(data.audio)) buf = await downloadAudioBuffer(data.audio);
    else buf = Buffer.from(data.audio, "hex");
  } else if (typeof data.audio_url === "string" && data.audio_url) {
    buf = await downloadAudioBuffer(data.audio_url);
  }
  if (!buf || !buf.length) throw new Error("MiniMax TTS 未返回音频数据");
  const saved = saveAudioBuffer(destDir, outName, format, buf);
  const out = Object.assign({ ok: true, model, voice, provider: provider.name || "MiniMax 海螺语音" }, saved);
  if (data.subtitle_file || data.subtitles) out.subtitles = data.subtitles || data.subtitle_file;
  return out;
}

/* ── 3. MiniMax · 海螺语音官方 MCP（远程 Streamable HTTP MCP 或直连回退） ──── */
async function callMiniMaxMcpTts(provider, apiKey, text, opts, destDir, outName) {
  const mcpUrl = String(provider.mcpUrl || "").trim() ||
    (/^https?:\/\/.*\/mcp(\/|$|\?)/i.test(String(provider.baseUrl || "")) ? String(provider.baseUrl).trim() : "");
  if (!mcpUrl) {
    // 仅配置了 MiniMax API Key 未配置远程 MCP 网关时，自动直连官方 t2a_v2 接口确保即填即用
    return await callMiniMaxTts(provider, apiKey, text, opts, destDir, outName);
  }
  const { createRemoteMcpClient, extractJsonFieldDeep } = require("./remote-mcp-core.js");
  const client = createRemoteMcpClient({
    label: "MiniMax TTS MCP",
    baseUrl: mcpUrl,
    authMode: "bearer",
    bearerToken: apiKey,
  });
  const pWithKey = Object.assign({}, provider, { baseUrl: mcpUrl, apiKey });
  const toolsByName = await client.listAllTools(pWithKey, {});
  const candidates = ["text_to_audio", "text_to_speech", "tts", "synthesize_speech"];
  const chosen = candidates.find((name) => toolsByName.has(name)) || Array.from(toolsByName.keys()).find((k) => /tts|audio|speech/i.test(k));
  if (!chosen) {
    throw new Error("MiniMax MCP 网关未暴露 TTS 工具（available: " + Array.from(toolsByName.keys()).join(", ") + "）");
  }
  const model = String(opts.model || "speech-2.8-hd").trim();
  const voice = String(opts.voice || TTS_PRESET_VOICES.tts_minimax_mcp[0].id).trim();
  const fmtRaw = normAudioFormat(opts.format);
  const format = ["mp3", "wav", "flac", "pcm", "opus"].includes(fmtRaw) ? fmtRaw : "mp3";
  const toolArgs = {
    text,
    model,
    voice_id: voice,
    voice,
    speed: clampNum(opts.speed, 0.5, 2.0, 1.0),
    vol: clampNum(opts.volume, 0.1, 2.0, 1.0),
    pitch: Math.round(clampNum(opts.pitch, -12, 12, 0)),
    format,
  };
  if (Number(opts.sampleRate) > 0) toolArgs.sample_rate = Math.round(Number(opts.sampleRate));
  if (Number(opts.bitrate) > 0) toolArgs.bitrate = Math.round(Number(opts.bitrate));
  if (opts.emotion) toolArgs.emotion = String(opts.emotion).trim();
  if (opts.language) toolArgs.language_boost = String(opts.language).trim();
  if (opts.textNorm) toolArgs.text_normalization = true;
  if (opts.enableSubtitle) toolArgs.subtitle_enable = true;
  const raw = await client.callTool(pWithKey, chosen, toolArgs, 120000, {});
  const audioUrl = extractJsonFieldDeep(raw, ["audio_url", "audioUrl", "url", "file_url"], 5);
  let buf = null;
  if (audioUrl && /^https?:\/\//i.test(audioUrl)) {
    buf = await downloadAudioBuffer(audioUrl);
  } else {
    const audioHexOrB64 = extractJsonFieldDeep(raw, ["audio", "audio_base64", "data"], 5);
    if (audioHexOrB64 && typeof audioHexOrB64 === "string") {
      if (/^[0-9a-fA-F]{32,}$/.test(audioHexOrB64.trim())) buf = Buffer.from(audioHexOrB64.trim(), "hex");
      else buf = Buffer.from(audioHexOrB64.trim(), "base64");
    }
  }
  if (!buf || !buf.length) {
    // 远端 MCP 返回非预期结构时，尝试读取文本中的 URL
    const textMatch = JSON.stringify(raw || {}).match(/https?:\/\/[^\s"'\\]+\.(?:mp3|wav|m4a|ogg|flac)(?:\?[^\s"'\\]*)?/i);
    if (textMatch && textMatch[0]) buf = await downloadAudioBuffer(textMatch[0]);
  }
  if (!buf || !buf.length) throw new Error("MiniMax MCP 未返回有效音频 URL 或数据");
  const saved = saveAudioBuffer(destDir, outName, format, buf);
  return Object.assign({ ok: true, model, voice, provider: provider.name || "MiniMax MCP", viaMcp: true }, saved);
}

/* ── 4. 阿里云百炼 · CosyVoice / Qwen-TTS ──────────────────────────────────── */
async function callBailianTts(provider, apiKey, text, opts, destDir, outName) {
  if (!apiKey) throw new Error("阿里云百炼 TTS 缺少 DashScope API Key");
  const wsId = String(provider.ttsWorkspaceId || provider.workspaceId || "").trim();
  const base = String(
    provider.baseUrl || (wsId ? `https://${wsId}.cn-beijing.maas.aliyuncs.com` : "https://dashscope.aliyuncs.com"),
  ).trim().replace(/\/+$/, "");
  const model = String(opts.model || "qwen3-tts-flash").trim();
  const voice = String(opts.voice || TTS_PRESET_VOICES.tts_bailian[0].id).trim();
  const format = normAudioFormat(opts.format) === "wav" ? "wav" : "mp3";
  const speed = clampNum(opts.speed, 0.5, 2.0, 1.0);

  // qwen*-tts* 使用多模态原生 HTTP 端点
  const bailianInstr = String(opts.instruction || opts.emotion || "").trim();
  if (/^qwen/i.test(model)) {
    const parameters = {};
    if (bailianInstr) parameters.instructions = bailianInstr;
    if (opts.enableSsml) parameters.enable_ssml = true;
    if (opts.seed != null && Number.isFinite(Number(opts.seed)) && Number(opts.seed) >= 0) {
      parameters.seed = Math.max(0, Math.min(65535, Math.round(Number(opts.seed))));
    }
    if (Number(opts.sampleRate) > 0) parameters.sample_rate = Math.round(Number(opts.sampleRate));
    const payload = JSON.stringify({
      model,
      input: {
        text,
        voice,
        language_type: String(opts.language || "Auto").trim() || "Auto",
      },
      parameters,
    });
    const res = await httpRequestBuffer(`${base}/api/v1/services/aigc/multimodal-generation/generation`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`,
      },
      body: payload,
    });
    let j = null;
    try { j = JSON.parse(res.buffer.toString("utf8")); } catch {}
    if (res.status >= 400 || (j && j.code)) {
      throw new Error(`阿里云百炼 TTS 失败：${(j && (j.message || j.code)) || res.buffer.toString("utf8").slice(0, 260)}`);
    }
    const aud = j && j.output && j.output.audio;
    let buf = null;
    let outExt = format;
    if (aud && aud.url) {
      buf = await downloadAudioBuffer(aud.url);
      if (/\.wav(\?|$)/i.test(aud.url)) outExt = "wav";
      else if (/\.mp3(\?|$)/i.test(aud.url)) outExt = "mp3";
    } else if (aud && aud.data) {
      buf = Buffer.from(aud.data, "base64");
    }
    if (!buf || !buf.length) throw new Error("阿里云百炼 TTS 未返回音频数据");
    const saved = saveAudioBuffer(destDir, outName, outExt, buf);
    return Object.assign({ ok: true, model, voice, provider: provider.name || "阿里云百炼 TTS" }, saved);
  }

  // CosyVoice 走兼容模式 /compatible-mode/v1/audio/speech
  const bodyObj = {
    model,
    input: text,
    voice,
    response_format: format,
    speed,
  };
  if (bailianInstr) bodyObj.instructions = bailianInstr;
  if (Number(opts.sampleRate) > 0) bodyObj.sample_rate = Math.round(Number(opts.sampleRate));
  if (opts.language) bodyObj.language = String(opts.language).trim();
  if (opts.seed != null && Number.isFinite(Number(opts.seed)) && Number(opts.seed) >= 0) {
    bodyObj.seed = Math.max(0, Math.min(65535, Math.round(Number(opts.seed))));
  }
  const res = await httpRequestBuffer(`${base}/compatible-mode/v1/audio/speech`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiKey}`,
    },
    body: JSON.stringify(bodyObj),
  });
  if (res.status >= 400) {
    throw new Error(`阿里云百炼 CosyVoice 失败 HTTP ${res.status}：${res.buffer.toString("utf8").slice(0, 260)}`);
  }
  const saved = saveAudioBuffer(destDir, outName, format, res.buffer);
  return Object.assign({ ok: true, model, voice, provider: provider.name || "阿里云百炼 CosyVoice" }, saved);
}

/* ── 5. 腾讯云 · 语音合成大模型（TC3-HMAC-SHA256） ─────────────────────────── */
async function callTencentTts(provider, apiKey, text, opts, destDir, outName) {
  const secretId = String(provider.ttsSecretId || provider.secretId || "").trim();
  const secretKey = String(apiKey || provider.secretKey || "").trim();
  if (!secretId || !secretKey) throw new Error("腾讯云 TTS 缺少 SecretId 或 SecretKey");
  const region = String(provider.ttsRegion || "ap-beijing").trim() || "ap-beijing";
  const model = String(opts.model || "tencent-tts-llm").trim();
  const voiceRaw = String(opts.voice || TTS_PRESET_VOICES.tts_tencent[0].id).trim();
  const voiceType = Number.isFinite(Number(voiceRaw)) ? Math.round(Number(voiceRaw)) : 501000;
  const format = normAudioFormat(opts.format) === "wav" ? "wav" : "mp3";
  // 语速 0.5~2.0 映射到腾讯云 [-2, 6]
  const speed = clampNum((clampNum(opts.speed, 0.5, 2.0, 1.0) - 1.0) * 4, -2, 6, 0);
  const volume = clampNum((clampNum(opts.volume, 0.1, 2.0, 1.0) - 1.0) * 5, -10, 10, 0);
  const bodyObj = {
    Text: text,
    SessionId: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
    VoiceType: voiceType,
    Speed: speed,
    Volume: volume,
    Codec: format,
    SampleRate: [8000, 16000, 24000].includes(Math.round(Number(opts.sampleRate))) ? Math.round(Number(opts.sampleRate)) : 24000,
    EnableSubtitle: !!opts.enableSubtitle,
  };
  if (opts.language != null && ["1", "2", "3"].includes(String(opts.language))) {
    bodyObj.PrimaryLanguage = Number(opts.language);
  }
  if (opts.emotion) {
    bodyObj.EmotionCategory = String(opts.emotion).trim();
    const ei = Number(opts.emotionScale);
    if (Number.isFinite(ei) && ei >= 50 && ei <= 200) bodyObj.EmotionIntensity = Math.round(ei);
  }
  if (opts.fastVoiceType) bodyObj.FastVoiceType = String(opts.fastVoiceType).trim();
  if (opts.segmentRate != null && ["0", "1", "2"].includes(String(opts.segmentRate)) && Number(opts.segmentRate) > 0) {
    bodyObj.SegmentRate = Math.round(Number(opts.segmentRate));
  }
  if (opts.textNorm) bodyObj.EnableLatex = true;
  const payload = JSON.stringify(bodyObj);
  const headers = buildTencentTc3Headers({
    secretId,
    secretKey,
    service: "tts",
    host: "tts.tencentcloudapi.com",
    action: "TextToVoice",
    version: "2019-08-23",
    region,
    payload,
  });
  const res = await httpRequestBuffer("https://tts.tencentcloudapi.com/", {
    method: "POST",
    headers,
    body: payload,
  });
  let j = null;
  try { j = JSON.parse(res.buffer.toString("utf8")); } catch {}
  const resp = j && j.Response;
  if (res.status >= 400 || (resp && resp.Error)) {
    const errMsg = resp && resp.Error ? `${resp.Error.Code}: ${resp.Error.Message}` : res.buffer.toString("utf8").slice(0, 260);
    throw new Error(`腾讯云 TTS 失败：${errMsg}`);
  }
  if (!resp || !resp.Audio) throw new Error("腾讯云 TTS 未返回 Audio 数据");
  const saved = saveAudioBuffer(destDir, outName, format, Buffer.from(resp.Audio, "base64"));
  const out = Object.assign({ ok: true, model, voice: String(voiceType), provider: provider.name || "腾讯云语音合成" }, saved);
  if (Array.isArray(resp.Subtitles) && resp.Subtitles.length) out.subtitles = resp.Subtitles;
  return out;
}

/* ── 6. 科大讯飞 · 星火超拟人语音（WebSocket HMAC-SHA256） ────────────────── */
async function callIflytekTts(provider, apiKey, text, opts, destDir, outName) {
  const appId = String(provider.ttsAppId || provider.appId || "").trim();
  const apiSecret = String(provider.ttsApiSecret || provider.apiSecret || "").trim();
  if (!appId || !apiKey || !apiSecret) {
    throw new Error("科大讯飞 TTS 缺少 AppID / API Key / API Secret");
  }
  const WS = typeof WebSocket === "function" ? WebSocket : null;
  if (!WS) throw new Error("当前运行环境不支持内置 WebSocket，无法调用科大讯飞 TTS");
  const model = String(opts.model || "spark-super-tts").trim();
  const isSuper = model === "spark-super-tts";
  const rawWsUrl = String(provider.baseUrl || "").trim().startsWith("ws")
    ? String(provider.baseUrl).trim()
    : isSuper
      ? "wss://cbm01.cn-huabei-1.xf-yun.com/v1/private/mcd9m97e6"
      : "wss://tts-api.xfyun.cn/v2/tts";
  const authUrl = buildIflytekAuthUrl({ wsUrl: rawWsUrl, apiKey, apiSecret });
  const voice = String(opts.voice || (isSuper ? "x5_lingxiaoxuan_flow" : "xiaoyan")).trim();
  const speedInt = Math.round(clampNum(clampNum(opts.speed, 0.5, 2.0, 1.0) * 50, 0, 100, 50));
  const volInt = Math.round(clampNum(clampNum(opts.volume, 0.1, 2.0, 1.0) * 50, 0, 100, 50));
  const pitchInt = Math.round(clampNum(50 + clampNum(opts.pitch, -12, 12, 0) * 4, 0, 100, 50));
  const format = "mp3";

  const sampleRate = Number(opts.sampleRate) > 0
    ? Math.round(Number(opts.sampleRate))
    : (isSuper ? 24000 : 16000);
  const audioBuf = await new Promise((resolve, reject) => {
    const chunks = [];
    let settled = false;
    const ws = new WS(authUrl);
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { ws.close(); } catch {}
      reject(new Error("科大讯飞 TTS WebSocket 超时（90s）"));
    }, 90000);
    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch {}
      reject(err instanceof Error ? err : new Error(String(err)));
    };
    ws.addEventListener("open", () => {
      const frame = isSuper
        ? {
            header: { app_id: appId, status: 2 },
            parameter: {
              tts: {
                vcn: voice,
                volume: volInt,
                rhy: 0,
                speed: speedInt,
                pitch: pitchInt,
                bgs: 0,
                reg: 0,
                rdn: 0,
                audio: { encoding: "lame", sample_rate: sampleRate, channels: 1, bit_depth: 16, frame_size: 0 },
              },
            },
            payload: {
              text: {
                encoding: "utf8",
                compress: "raw",
                format: "plain",
                status: 2,
                seq: 0,
                text: Buffer.from(text, "utf8").toString("base64"),
              },
            },
          }
        : {
            common: { app_id: appId },
            business: {
              aue: "lame",
              sfl: 1,
              auf: `audio/L16;rate=${sampleRate}`,
              vcn: voice,
              speed: speedInt,
              volume: volInt,
              pitch: pitchInt,
              tte: "UTF8",
            },
            data: { status: 2, text: Buffer.from(text, "utf8").toString("base64") },
          };
      ws.send(JSON.stringify(frame));
    });
    ws.addEventListener("message", (ev) => {
      try {
        const j = JSON.parse(String(ev.data || ""));
        const code = isSuper ? (j.header && j.header.code) : j.code;
        if (code && code !== 0) {
          const msg = isSuper ? (j.header && j.header.message) : j.message;
          return fail(new Error(`科大讯飞 TTS 错误 ${code}：${msg || ""}`));
        }
        const b64 = isSuper
          ? (j.payload && j.payload.audio && j.payload.audio.audio)
          : (j.data && j.data.audio);
        if (b64) chunks.push(Buffer.from(b64, "base64"));
        const status = isSuper ? (j.header && j.header.status) : (j.data && j.data.status);
        if (status === 2) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          try { ws.close(); } catch {}
          resolve(Buffer.concat(chunks));
        }
      } catch (e) {
        fail(e);
      }
    });
    ws.addEventListener("error", () => fail(new Error("科大讯飞 TTS WebSocket 连接失败")));
    ws.addEventListener("close", () => {
      if (!settled) {
        clearTimeout(timer);
        if (chunks.length) {
          settled = true;
          resolve(Buffer.concat(chunks));
        } else {
          settled = true;
          reject(new Error("科大讯飞 TTS 连接已关闭但未收到音频"));
        }
      }
    });
  });

  const saved = saveAudioBuffer(destDir, outName, format, audioBuf);
  return Object.assign({ ok: true, model, voice, provider: provider.name || "科大讯飞超拟人语音" }, saved);
}

/* ── 7. 阶跃星辰 · Step-TTS（OpenAI 兼容 /audio/speech） ──────────────────── */
async function callStepfunTts(provider, apiKey, text, opts, destDir, outName) {
  if (!apiKey) throw new Error("阶跃星辰 TTS 缺少 API Key");
  const base = String(provider.baseUrl || "https://api.stepfun.com/v1").trim().replace(/\/+$/, "");
  const model = String(opts.model || "step-tts-2").trim();
  const voice = String(opts.voice || TTS_PRESET_VOICES.tts_stepfun[0].id).trim();
  const fmtRaw = normAudioFormat(opts.format);
  const format = ["mp3", "wav", "flac", "opus", "pcm"].includes(fmtRaw) ? fmtRaw : "mp3";
  const speed = clampNum(opts.speed, 0.5, 2.0, 1.0);
  const bodyObj = {
    model,
    input: text,
    voice,
    response_format: format,
    speed,
    volume: clampNum(opts.volume, 0.1, 2.0, 1.0),
  };
  const vLabel = {};
  if (opts.emotion) vLabel.emotion = String(opts.emotion).trim();
  if (opts.instruction) vLabel.style = String(opts.instruction).trim();
  if (opts.language) vLabel.language = String(opts.language).trim();
  if (Object.keys(vLabel).length) bodyObj.voice_label = vLabel;
  const res = await httpRequestBuffer(`${base}/audio/speech`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiKey}`,
    },
    body: JSON.stringify(bodyObj),
  });
  if (res.status >= 400) {
    throw new Error(`阶跃星辰 TTS 失败 HTTP ${res.status}：${res.buffer.toString("utf8").slice(0, 260)}`);
  }
  const saved = saveAudioBuffer(destDir, outName, bodyObj.response_format, res.buffer);
  return Object.assign({ ok: true, model, voice, provider: provider.name || "阶跃星辰 Step-TTS" }, saved);
}

/* ── 8. 自定义语音 API（OpenAI /audio/speech 兼容） ───────────────────────── */
async function callCustomTts(provider, apiKey, text, opts, destDir, outName) {
  const base = String(provider.baseUrl || "").trim().replace(/\/+$/, "");
  if (!base) throw new Error("自定义 TTS 缺少 Base URL");
  const epPath = String(provider.ttsPath || "/audio/speech").trim();
  const url = epPath.startsWith("http") ? epPath : base + (epPath.startsWith("/") ? epPath : "/" + epPath);
  const model = String(opts.model || "tts-1").trim();
  const voice = String(opts.voice || "alloy").trim();
  const format = normAudioFormat(opts.format);
  const extra = parseExtraJson(opts.extraParams);
  const bodyObj = Object.assign(
    {
      model,
      input: text,
      voice,
      response_format: format,
      speed: clampNum(opts.speed, 0.25, 4.0, 1.0),
    },
    opts.instruction ? { instructions: String(opts.instruction).trim() } : {},
    extra,
  );
  const headers = { "Content-Type": "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const res = await httpRequestBuffer(url, {
    method: "POST",
    headers,
    body: JSON.stringify(bodyObj),
  });
  if (res.status >= 400) {
    throw new Error(`自定义 TTS 失败 HTTP ${res.status}：${res.buffer.toString("utf8").slice(0, 260)}`);
  }
  const saved = saveAudioBuffer(destDir, outName, format, res.buffer);
  return Object.assign({ ok: true, model, voice, provider: provider.name || "自定义 TTS" }, saved);
}

/* ── 凭据校验与 MCP 状态探测 ───────────────────────────────────────────────── */
const { isCliTtsProviderType } = require("./cloud-cli-platforms.js");

function isCliFirstTtsMode(provider) {
  const p = provider || {};
  const t = String(p.type || "").trim().toLowerCase();
  if (isSharedMultimodalTtsProvider(p)) return true;
  if (!isCliTtsProviderType(t)) return false;
  if (t === "video_jimeng_mcp") return false;
  const ch = String(p.ttsChannel || "").trim().toLowerCase();
  if (ch === "api") return false;
  return true;
}

function resolveCloudCliHub(deps) {
  if (!deps) return null;
  if (deps.cloudCliHub) return deps.cloudCliHub;
  if (typeof deps.getCloudCliHub === "function") return deps.getCloudCliHub();
  return null;
}

async function validateTtsProviderKey(provider, apiKey, deps) {
  const p = provider || {};
  const t = String(p.type || "").trim().toLowerCase();
  const key = String(apiKey || p.apiKey || "").trim();
  if (!TTS_PROVIDER_TYPES.has(t)) return { ok: false, error: "未知语音服务商类型：" + t };
  const hub = resolveCloudCliHub(deps);
  if (hub && isCliFirstTtsMode(p)) {
    const st = await hub.getTtsStatus(Object.assign({}, p, { refresh: true }));
    if (st && st.loggedIn) {
      return { ok: true, message: st.message || `${p.name || t} 官方 CLI 已登录` };
    }
    return { ok: false, error: (st && (st.error || st.message)) || "请先通过官方 CLI 登录授权" };
  }
  if (t === "tts_volc") {
    if (!String(p.ttsAppId || p.appId || "").trim()) return { ok: false, error: "请先填写火山引擎 AppID" };
    if (!key) return { ok: false, error: "请先填写 Access Token / API Key" };
    return { ok: true, unsupported: true, message: "火山引擎豆包语音凭据格式已就绪（该服务商暂未提供无消耗在线 Key 校验接口，请以试听/实际合成为准）" };
  }
  if (t === "tts_tencent") {
    if (!String(p.ttsSecretId || p.secretId || "").trim()) return { ok: false, error: "请先填写腾讯云 SecretId" };
    if (!key) return { ok: false, error: "请先填写腾讯云 SecretKey" };
    return { ok: true, unsupported: true, message: "腾讯云语音凭据格式已就绪（该服务商暂未提供无消耗在线 Key 校验接口，请以试听/实际合成为准）" };
  }
  if (t === "tts_iflytek") {
    if (!String(p.ttsAppId || p.appId || "").trim() || !String(p.ttsApiSecret || p.apiSecret || "").trim() || !key) {
      return { ok: false, error: "请填写完整的讯飞 AppID、API Key 与 API Secret" };
    }
    return { ok: true, unsupported: true, message: "科大讯飞凭据格式已就绪（该服务商暂未提供无消耗在线 Key 校验接口，请以试听/实际合成为准）" };
  }
  if (t === "tts_minimax_mcp") {
    const mcpUrl = String(p.mcpUrl || "").trim() ||
      (/^https?:\/\/.*\/mcp(\/|$|\?)/i.test(String(p.baseUrl || "")) ? String(p.baseUrl).trim() : "");
    if (!mcpUrl && !key) return { ok: false, error: "请填写 MiniMax API Key 或远程 MCP URL" };
    return {
      ok: true,
      unsupported: true,
      message: (mcpUrl ? "MiniMax 远程 MCP 网关已配置" : "MiniMax API Key 已配置") + "（暂未提供无消耗在线校验接口，请以试听/实际合成为准）",
    };
  }
  if (!key) return { ok: false, error: "请先填写 API Key" };
  if (t === "tts_custom" && !String(p.baseUrl || "").trim()) return { ok: false, error: "请先填写自定义 TTS Base URL" };
  return { ok: true, unsupported: true, message: `${p.name || t} 凭据格式校验通过（该语音服务商暂未提供无消耗在线校验接口，请以试听/实际合成为准）` };
}

function maskCredentialHint(val) {
  const s = String(val || "").trim();
  if (!s) return "";
  if (s.length <= 4) return "****";
  if (s.length < 8) return s.slice(0, 2) + "****";
  return s.slice(0, 4) + "****" + s.slice(-4);
}

async function getTtsMcpStatus(provider, apiKey, deps) {
  const p = provider || {};
  const t = String(p.type || "").trim().toLowerCase();
  const key = String(apiKey || p.apiKey || "").trim();
  const models = (TTS_DEFAULT_MODELS[t] || []).slice();
  const voiceCount = getVoicesForProvider(t).length;
  const updatedAt = Date.now();
  const baseEndpoint = String(p.baseUrl || "").trim();

  if (!TTS_PROVIDER_TYPES.has(t)) {
    return { ok: false, loggedIn: false, authMode: "unknown", models: [], voiceCount: 0, error: "未知语音服务商类型：" + t, updatedAt };
  }
  const hub = resolveCloudCliHub(deps);
  if (hub && isCliFirstTtsMode(p)) {
    const st = await hub.getTtsStatus(p);
    if (st) return st;
  }

  if (t === "tts_volc") {
    const appId = String(p.ttsAppId || p.appId || "").trim();
    const channel = String(p.ttsChannel || "v3").toLowerCase();
    const endpoint = baseEndpoint || "https://openspeech.bytedance.com";
    if (!appId || !key) {
      return {
        ok: true,
        loggedIn: false,
        authMode: "api",
        channel,
        endpoint,
        models,
        voiceCount,
        message: "请填写 AppID 与 Access Token",
        updatedAt,
      };
    }
    return {
      ok: true,
      loggedIn: true,
      authMode: "api",
      channel,
      endpoint,
      account: {
        name: "AppID " + maskCredentialHint(appId),
        tier: channel === "v3" ? "Seed-TTS v3" : "HTTP v1",
      },
      models,
      voiceCount,
      message: "火山豆包语音已绑定",
      updatedAt,
    };
  }

  if (t === "tts_minimax_mcp" || t === "tts_minimax") {
    const mcpUrl = String(p.mcpUrl || "").trim() ||
      (/^https?:\/\/.*\/mcp(\/|$|\?)/i.test(baseEndpoint) ? baseEndpoint : "");
    const isGlobal = /minimax\.io/i.test(baseEndpoint);
    const channel = mcpUrl ? "remote_mcp" : (isGlobal ? "global" : "cn");
    const endpoint = mcpUrl || baseEndpoint || (isGlobal ? "https://api.minimax.io" : "https://api.minimaxi.com");
    if (!mcpUrl && !key) {
      return {
        ok: true,
        loggedIn: false,
        authMode: t === "tts_minimax_mcp" ? "mcp" : "api",
        channel,
        endpoint,
        models,
        voiceCount,
        message: "未配置 MiniMax API Key 或远程 MCP URL",
        updatedAt,
      };
    }
    if (mcpUrl) {
      try {
        const { createRemoteMcpClient } = require("./remote-mcp-core.js");
        const client = createRemoteMcpClient({ label: "MiniMax TTS MCP", baseUrl: mcpUrl, authMode: "bearer", bearerToken: key });
        const tools = await client.listAllTools(Object.assign({}, p, { baseUrl: mcpUrl, apiKey: key }), {});
        return {
          ok: true,
          loggedIn: true,
          authMode: "mcp",
          channel: "remote_mcp",
          endpoint: mcpUrl,
          toolCount: tools.size,
          account: {
            name: "MiniMax MCP",
            tier: `${tools.size} 工具`,
          },
          models: TTS_DEFAULT_MODELS.tts_minimax_mcp.slice(),
          voiceCount,
          message: `已连接远程 MCP（${tools.size} 个工具）`,
          updatedAt,
        };
      } catch (e) {
        return {
          ok: false,
          loggedIn: false,
          authMode: "mcp",
          channel: "remote_mcp",
          endpoint: mcpUrl,
          models,
          voiceCount,
          error: (e && e.message) || String(e),
          updatedAt,
        };
      }
    }
    return {
      ok: true,
      loggedIn: true,
      authMode: t === "tts_minimax_mcp" ? "api_fallback" : "api",
      channel,
      endpoint,
      account: {
        name: p.ttsGroupId ? "Group " + maskCredentialHint(p.ttsGroupId) : "Key " + maskCredentialHint(key),
        tier: isGlobal ? "国际站" : "国内站",
      },
      models: (TTS_DEFAULT_MODELS[t] || TTS_DEFAULT_MODELS.tts_minimax_mcp).slice(),
      voiceCount,
      message: t === "tts_minimax_mcp"
        ? "已配置 MiniMax Key（直连官方 t2a_v2 通道）"
        : `MiniMax 语音 API 已绑定（${isGlobal ? "国际站" : "国内站"}）`,
      updatedAt,
    };
  }

  if (t === "tts_bailian") {
    const wsId = String(p.ttsWorkspaceId || "").trim();
    const endpoint = baseEndpoint || "https://dashscope.aliyuncs.com";
    if (!key) {
      return { ok: true, loggedIn: false, authMode: "api", channel: wsId ? "workspace" : "dashscope", endpoint, models, voiceCount, message: "请填写 DashScope API Key", updatedAt };
    }
    return {
      ok: true,
      loggedIn: true,
      authMode: "api",
      channel: wsId ? "workspace" : "dashscope",
      endpoint,
      account: {
        name: wsId ? "WS " + maskCredentialHint(wsId) : "Key " + maskCredentialHint(key),
        tier: "DashScope",
      },
      models,
      voiceCount,
      message: "阿里云百炼语音已绑定",
      updatedAt,
    };
  }

  if (t === "tts_tencent") {
    const sid = String(p.ttsSecretId || p.secretId || "").trim();
    const region = String(p.ttsRegion || "ap-beijing").trim();
    const endpoint = baseEndpoint || "https://tts.tencentcloudapi.com";
    if (!sid || !key) {
      return { ok: true, loggedIn: false, authMode: "tc3", channel: region, endpoint, models, voiceCount, message: "请填写 SecretId 与 SecretKey", updatedAt };
    }
    return {
      ok: true,
      loggedIn: true,
      authMode: "tc3",
      channel: region,
      endpoint,
      account: {
        name: "SID " + maskCredentialHint(sid),
        tier: region,
      },
      models,
      voiceCount,
      message: "腾讯云语音合成已绑定（TC3-HMAC-SHA256）",
      updatedAt,
    };
  }

  if (t === "tts_iflytek") {
    const appId = String(p.ttsAppId || p.appId || "").trim();
    const apiSecret = String(p.ttsApiSecret || p.apiSecret || "").trim();
    const endpoint = baseEndpoint || "wss://cbm01.cn-huabei-1.xf-yun.com/v1/private/mcd9m97e6";
    if (!appId || !key || !apiSecret) {
      return { ok: true, loggedIn: false, authMode: "ws_hmac", channel: "wss", endpoint, models, voiceCount, message: "请填写完整的 AppID、API Key 与 API Secret", updatedAt };
    }
    return {
      ok: true,
      loggedIn: true,
      authMode: "ws_hmac",
      channel: "wss",
      endpoint,
      account: {
        name: "AppID " + maskCredentialHint(appId),
        tier: "星火超拟人",
      },
      models,
      voiceCount,
      message: "科大讯飞星火超拟人语音已绑定（WebSocket HMAC）",
      updatedAt,
    };
  }

  if (t === "tts_stepfun") {
    const endpoint = baseEndpoint || "https://api.stepfun.com/v1";
    if (!key) {
      return { ok: true, loggedIn: false, authMode: "api", channel: "openai_compat", endpoint, models, voiceCount, message: "请填写 StepFun API Key", updatedAt };
    }
    return {
      ok: true,
      loggedIn: true,
      authMode: "api",
      channel: "openai_compat",
      endpoint,
      account: {
        name: "Key " + maskCredentialHint(key),
        tier: "Step-TTS",
      },
      models,
      voiceCount,
      message: "阶跃星辰 Step-TTS 已绑定",
      updatedAt,
    };
  }

  // tts_custom
  const okCustom = !!baseEndpoint;
  return {
    ok: true,
    loggedIn: okCustom,
    authMode: "api",
    channel: "custom",
    endpoint: baseEndpoint,
    account: okCustom ? { name: baseEndpoint, tier: "OpenAI 兼容" } : undefined,
    models,
    voiceCount,
    message: okCustom ? "自定义语音 API 已配置" : "请填写 Base URL",
    updatedAt,
  };
}

/* ── 统一入口 ──────────────────────────────────────────────────────────────── */
async function callTtsApi(spec, deps) {
  const s = spec && typeof spec === "object" ? spec : {};
  const provider = s.provider || {};
  const t = String(provider.type || "").trim().toLowerCase();
  if (!TTS_PROVIDER_TYPES.has(t) && !isSharedMultimodalTtsProvider(provider)) {
    throw new Error("不支持的云端语音服务商类型：" + t);
  }
  const text = String(s.prompt || (s.ttsOpts && s.ttsOpts.text) || "").trim();
  const isDubbing = s.ttsOpts && String(s.ttsOpts.audioTask || "").trim().toLowerCase() === "dubbing" && /seed-audio/i.test(String(s.model || ""));
  if (!text && !isDubbing) throw new Error("没有可合成的文本（请输入台词或连接上游文本节点）");
  const hub = resolveCloudCliHub(deps);
  if (hub && isCliFirstTtsMode(provider)) {
    return await hub.callTts(s, deps);
  }
  const apiKey = apiKeyOfHelper(provider, deps);
  const to = Object.assign({}, s.ttsOpts || {}, { model: s.model || (s.ttsOpts && s.ttsOpts.model) || "" });
  const destDir = (deps && typeof deps.assetsDirForWf === "function")
    ? deps.assetsDirForWf(s.wfId || "default")
    : path.join(process.cwd(), "tts_out");
  const outName = s.outName || `tts_${s.nodeId || "node"}`;

  switch (t) {
    case "tts_volc": return await callVolcTts(provider, apiKey, text, to, destDir, outName);
    case "tts_minimax": return await callMiniMaxTts(provider, apiKey, text, to, destDir, outName);
    case "tts_minimax_mcp": return await callMiniMaxMcpTts(provider, apiKey, text, to, destDir, outName);
    case "tts_bailian": return await callBailianTts(provider, apiKey, text, to, destDir, outName);
    case "tts_tencent": return await callTencentTts(provider, apiKey, text, to, destDir, outName);
    case "tts_iflytek": return await callIflytekTts(provider, apiKey, text, to, destDir, outName);
    case "tts_stepfun": return await callStepfunTts(provider, apiKey, text, to, destDir, outName);
    default: return await callCustomTts(provider, apiKey, text, to, destDir, outName);
  }
}

module.exports = {
  TTS_PROVIDER_TYPES,
  isMcpTtsProviderType,
  isSharedMultimodalTtsProvider,
  isCliFirstTtsMode,
  TTS_PRESET_VOICES,
  TTS_DEFAULT_MODELS,
  getVoicesForProvider,
  listTtsProviderModels,
  validateTtsProviderKey,
  getTtsMcpStatus,
  callTtsApi,
  buildTencentTc3Headers,
  buildIflytekAuthUrl,
};
