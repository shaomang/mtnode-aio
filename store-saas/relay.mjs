import { hotAppendRows } from "./hot-store.mjs";
"use strict";
/**
 * MTNode 中转站（服务端 · 内部测试用）—— DeepSeek 文本/识图 + gpt-image-2.5 图像。
 *
 * 对外就是一套 OpenAI 兼容接口（客户端「提供商」的 Base URL 填
 * `https://www.mt-agent.com/mtnode/store-api/relay/v1`、Key 填账号 token 即可）：
 *   GET  /relay/v1/models                    → 白名单内的模型清单（客户端拉列表用）
 *   POST /relay/v1/chat/completions          → 文本 / 识图（支持 stream，SSE 原样转发）
 *   POST /relay/v1/images/generations        → 文生图（JSON）
 *   POST /relay/v1/images/edits              → 图生图 / 蒙版局部重绘（multipart，整包转发）
 *   POST /relay/v1/files                     → 文件上传（multipart，整包转发；上限 100MiB）
 *   GET  /relay/v1/files/{id}                → 取回 / 查单个文件（原样透传上游）
 *   GET  /relay/v1/usage                     → 本账号用量自查（余额 + 最近调用明细）
 *
 * 本轮共识（内部测试口径）：
 *   · **鉴权** = 账号登录 token（`Authorization: Bearer <token>`，与客户端同一套 30 天会话）。
 *     管理员用 `node relay-key.mjs --user <用户名>` 给测试账号发一张新票（明文只打印一次）。
 *   · **门禁** = 文本「可用余额 > 0」（不加额外账号名单）；**图像 = 可用余额（已扣掉在途预留）
 *     必须 ≥ 本次应付额（张数 × 元/张）**，不足即 402 且**不转上游**（见 handleImages 的
 *     reserveImageCharge）。修正前图像也只按「余额 > 0」放行、扣费再按可用额夹紧
 *     （chargeYuan 的 cap），于是余额 0.10 也能出一张 0.21 的图，扣完只归零、不会变负。
 *   · **计费单位 = 元**（不含「分」）：费用按元算到底（文本 = 元/百万 token × tokens，
 *     图像 = 元/张 × 张数），**元保留 8 位小数（= 1e-8 元）**，
 *     **换算成整数分只为写进钱包账本**（账户行的 balanceCents + relaySubCents 是钱包内部存储，
 *     见 wallet.mjs §亚分精度，界面与接口不出现它）。
 *     本模块对外（/relay/v1/usage、管理台的用量明细与配置）一律回 **元**：
 *     `costYuan` / `chargedYuan` / `shortfallYuan` / `balanceYuan` / `totalYuan` / `spentYuan`
 *     / `perImageYuan`，明细给足 8 位小数、余额与卡片按 4 位小数显示（客户端按
 *     `yuanPrecision` 自适应）。
 *     修正前是 4 位小数（1e-4 元），小额调用被四舍五入吃掉 —— 这就是「计费不准」的根因。
 *   · **上游 usage**：文本用上游 usage（中转给 DeepSeek 自动注入 `stream_options.include_usage`，
 *     无 usage 一律不扣只记日志）；**同时统计 output tokens / input cache hit tokens /
 *     input cache miss tokens 三项**（明细字段 outputTokens / cacheHitTokens / cacheMissTokens，
 *     另有 inputTokens = 命中 + 未命中 与 promptTokens 兼容旧口径）；
 *     图像按张 × 单价（上游不回 usage）。
 *     上游报错 / 超时 / 被拒一律不扣。
 *   · **上游凭据** = 只从服务器环境文件 `/etc/mtnode-store.env` 读（MTNODE_RELAY_DEEPSEEK_KEY /
 *     MTNODE_RELAY_IMAGE_KEY 等），代码里不出现任何 Key；缺 Key 时接口回 503，不静默假成功。
 *   · **限流** = 每账号 60 次/分、图像 10 次/分、单 IP 120 次/分（env 可调可关）。
 *   · 本模块不碰路由（server.mjs 只做一行转发）、不碰账户存储（写余额一律经 wallet），
 *     所以它可以被冒烟脚本拿一个 mock 上游直接验证。
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { subCentsOf, totalCentsOf, round8, yuanOfCents, centsOfYuan } from "./wallet.mjs";

/* ========================================================================== *
 * 一、默认口径（全部可被 MTNODE_RELAY_CONFIG 指向的 JSON 文件与 env 覆盖）
 * ========================================================================== */

/** 模型白名单：模型名默认原样透传（要换上游名时写 upstreamModel）。 */
const DEFAULT_MODELS = [
  { id: "deepseek-flash", upstream: "text", upstreamId: "deepseek" },
  { id: "deepseek-v4-pro", upstream: "text", upstreamId: "deepseek" },
  // 旧模型名（官方文档：deepseek-v4-flash / -vision-exp 仍可调用，按 Flash 计费）
  { id: "deepseek-v4-flash", upstream: "text", upstreamId: "deepseek", upstreamModel: "deepseek-flash" },
  { id: "gpt-image-2.5-vip", upstream: "image", upstreamId: "image" },
  { id: "gpt-image-2.5-sunburst-vip", upstream: "image", upstreamId: "image" },
  { id: "gpt-image-2.5-flare-vip", upstream: "image", upstreamId: "image" },
  { id: "gpt-image-2-vip", upstream: "image", upstreamId: "image" },
  { id: "qwen-image-3.5", upstream: "image", upstreamId: "happywan" },
  { id: "happywan", upstream: "video", upstreamId: "happywan", allowUsers: ["ms2308"] },
  { id: "happywan-prime", upstream: "video", upstreamId: "happywan", allowUsers: ["ms2308"] },
  { id: "wan3.0", upstream: "video", upstreamId: "happywan", upstreamModel: "wan3.0-video", allowUsers: ["ms2308"] },
  { id: "wan3.0-prime", upstream: "video", upstreamId: "happywan", upstreamModel: "wan3.0-video-prime", allowUsers: ["ms2308"] },
];

/**
 * 默认价表（**元 / 百万 tokens**、**元 / 张** 与 **鲸圆币 / 元 每秒**）—— 数字取自官方价目页，改价不必改代码：
 *   · DeepSeek（https://api-docs.deepseek.com/zh-cn/quick_start/pricing）：
 *     deepseek-flash 缓存命中 0.02 / 未命中 1 / 输出 4；deepseek-v4-pro 0.15 / 4.5 / 13.5。
 *     高峰价为空闲价的 2 倍；高峰时段 = 北京时间周一至周五 9:00-12:00、14:00-18:00
 *     （中国法定节假日官方算空闲价，代码无法自行判断，用 MTNODE_RELAY_PEAK_OFF 列日期补上）。
 *   · gpt-image-2.5-vip 家族：上游报价 0.03 美元/张，按固定 1 美元 = 7 元折成 **0.21 元/张**
 *     （每次调用即计费，与尺寸无关）；界面与接口只出现元，不再出现美元与汇率。
 *   · 千问按量付费视频（1 鲸圆币 = ¥0.02，折后每秒鲸圆币向上取整 ceil，等价元 = coinsPerSec × 0.02）：
 *     - happywan（官方 0.30/0.60/1.20，折扣 0.81）→ 13(¥0.26) / 25(¥0.50) / 49(¥0.98)
 *     - happywan-prime（官方 0.45/0.90/1.80，折扣 0.91）→ 21(¥0.42) / 41(¥0.82) / 82(¥1.64)
 *     - wan3.0（上游 wan3.0-video，官方 0.30/0.60/1.20，折扣 0.61）→ 10(¥0.20) / 19(¥0.38) / 37(¥0.74)
 *     - wan3.0-prime（上游 wan3.0-video-prime，官方 0.45/0.90/1.80，折扣 0.71）→ 16(¥0.32) / 32(¥0.64) / 64(¥1.28)
 */
const LEGACY_USD_CNY = 7; // 只用于把旧配置里的 perImageUsd 读成元/张（一次性兼容），新配置不含美元
const COIN_YUAN_DEF = 0.02;
function ceilCoinsOfYuan(yuan) {
  const n = Number(yuan);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.ceil(n / COIN_YUAN_DEF - 1e-9);
}
function buildVideoPrice(discount, b480, b720, b1080) {
  const d = Number.isFinite(Number(discount)) && Number(discount) > 0 ? Number(discount) : 1;
  const c480 = ceilCoinsOfYuan(b480 * d);
  const c720 = ceilCoinsOfYuan(b720 * d);
  const c1080 = ceilCoinsOfYuan(b1080 * d);
  return {
    kind: "video",
    discount: d,
    basePerSec480p: round8(b480),
    basePerSec720p: round8(b720),
    basePerSec1080p: round8(b1080),
    coinsPerSec480p: c480,
    coinsPerSec720p: c720,
    coinsPerSec1080p: c1080,
    perSec480p: round8(c480 * COIN_YUAN_DEF),
    perSec720p: round8(c720 * COIN_YUAN_DEF),
    perSec1080p: round8(c1080 * COIN_YUAN_DEF),
  };
}
const DEFAULT_PRICES = {
  "deepseek-flash": { kind: "text", cacheHit: 0.02, cacheMiss: 1, output: 4, peakMultiplier: 2 },
  "deepseek-v4-pro": { kind: "text", cacheHit: 0.15, cacheMiss: 4.5, output: 13.5, peakMultiplier: 2 },
  "deepseek-v4-flash": { kind: "text", cacheHit: 0.02, cacheMiss: 1, output: 4, peakMultiplier: 2 },
  "gpt-image-2.5-vip": { kind: "image", perImageYuan: 0.21 },
  "gpt-image-2.5-sunburst-vip": { kind: "image", perImageYuan: 0.21 },
  "gpt-image-2.5-flare-vip": { kind: "image", perImageYuan: 0.21 },
  "gpt-image-2-vip": { kind: "image", perImageYuan: 0.21 },
  // 千问官方定价（cn-beijing）：1K输入 ¥0.05/张，1K生成 ¥0.08/张，2K输入 ¥0.05/张，2K生成 ¥0.16/张
  "qwen-image-3.5": { kind: "image", perImageYuan: 0.08, perImage2kYuan: 0.16, perInputImageYuan: 0.05 },
  "happywan": buildVideoPrice(0.81, 0.30, 0.60, 1.20),
  "happywan-prime": buildVideoPrice(0.91, 0.45, 0.90, 1.80),
  "wan3.0": buildVideoPrice(0.61, 0.30, 0.60, 1.20),
  "wan3.0-prime": buildVideoPrice(0.71, 0.45, 0.90, 1.80),
};

/** 默认上游列表（管理台可增删改；env 只作首次缺省与 Key 兜底，见 loadConfig）。 */
const DEFAULT_UPSTREAM_LIST = [
  {
    id: "deepseek",
    name: "DeepSeek",
    kind: "text",
    base: "https://api.deepseek.com",
    key: "",
    keyEnv: "MTNODE_RELAY_DEEPSEEK_KEY",
    baseEnv: "MTNODE_RELAY_DEEPSEEK_BASE",
    timeoutMs: 300000,
  },
  {
    id: "image",
    /* 显示名只作管理台可读标签；这一路的上游是第三方图像聚合服务（地址与 Key 由部署侧
       用 MTNODE_RELAY_IMAGE_BASE / MTNODE_RELAY_IMAGE_KEY 给，见 relay.env.example）。 */
    name: "第三方图像聚合",
    kind: "image",
    base: "https://api.apiyi.com/v1",
    key: "",
    keyEnv: "MTNODE_RELAY_IMAGE_KEY",
    baseEnv: "MTNODE_RELAY_IMAGE_BASE",
    timeoutMs: 600000,
  },
  {
    id: "happywan",
    name: "千问 · 按量付费（视频）",
    kind: "video",
    base: "https://maas.qianwenaiapi.com/api/v1",
    key: "",
    keyEnv: "MTNODE_RELAY_VIDEO_KEY",
    baseEnv: "MTNODE_RELAY_VIDEO_BASE",
    timeoutMs: 300000,
  },
];

/* 鲸圆币汇率（1 币 = ¥0.02）：客户端把中转费用按币显示靠它换算。
   它是**中转侧的计费单位口径**，所以由中转站随快照下发（唯一真源），
   客户端 renderer/app-whalecoin.js 里的同值只作模块缺席时的兜底。 */
const COIN_YUAN = 0.02;

/* 金额精度（对外元的小数位）：**8 位 = 1e-8 元**。
   修正前是 4 位（1e-4 元），低于 1e-4 元的费用会被 round 掉、且小请求计费偏差明显
   （deepseek-flash 缓存命中价 0.02 元/百万 token，一次小额调用本就算得出 1e-7 量级）。
   随 describeAdmin / 管理台配置一起下发，客户端据此决定按几位小数显示（旧服务端不给也无妨）。 */
const YUAN_PRECISION = 8;

const DEFAULT_QUOTA = { accountPerMin: 60, imagePerMin: 10, ipPerMin: 120 };
const USAGE_KEEP = 5000; // relayUsage 全局保留条数（明细只用于自查与排查，不参与对账）
const AUDIT_KEEP = 500; // relayAudit 保留条数（谁 / 何时 / 改了哪项）
const TEST_KEY_TTL_MS = 30 * 60 * 1000; // 管理台会话测试的临时 Key 有效期（30 分钟）
const TEST_KEY_PREFIX = "mtr_test_"; // 前缀便于日志里一眼认出是测试流量
/* 文件路由（/relay/v1/files）的请求体上限 = 100MiB：上游文件接口的文档上限就是这个数。
   server.mjs 的 readBody 默认 40MB（MAX_BODY），这里**只给这两条文件路由**单独放宽
   （readBody 支持第二参数 maxBytes，其它端点一个字节不动），超限时由 readBody 回 413。
   入口还有一道 nginx：`location ^~ /mtnode/store-api/relay/` 的 client_max_body_size
   由 store-saas/patch-nginx.py 跟着这个常量对齐（105m，留 multipart 信封余量）——
   只改这里不改 nginx，稍大的文件会在入口就被掐成 nginx 的 413 HTML 页。 */
const RELAY_FILES_MAX_BODY = 100 * 1024 * 1024;

function envName(v) {
  return String(process.env[v] == null ? "" : process.env[v]).trim();
}
function envInt(v, dflt) {
  const s = envName(v);
  if (!s) return dflt; // 未配置 ≠ 0：0 在这些键上是「关闭」的意思，不能靠 Number("") === 0 误判
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : dflt;
}
function stripSlash(s) {
  return String(s || "").trim().replace(/\/+$/, "");
}
// round8 来自 wallet.mjs：计费精度 = 8 位小数（1e-8 元），元与分共用同一套口径，不在这里再定义一份
function parseJsonLoose(raw, dflt) {
  const s = String(raw == null ? "" : raw).trim();
  if (!s) return dflt;
  try {
    return JSON.parse(s);
  } catch {
    return dflt;
  }
}
/** 上游 id / 模型 id 的公共形状（宽松，缺省补 slug）。 */
function slug(s, dflt) {
  const t = String(s == null ? "" : s).trim().toLowerCase().replace(/[^a-z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "");
  return t || dflt;
}
/** Key 只留后四位用于界面辨认（明文永不出库）。 */
function keyTail(key) {
  const s = String(key || "").trim();
  return s ? s.slice(-4) : "";
}

/** 灰度白名单归一：接受数组或逗号/空白分隔字符串；空数组 = 全部用户可用。 */
function normAllowUsers(raw) {
  const arr = Array.isArray(raw)
    ? raw
    : typeof raw === "string"
      ? raw.split(/[,，;\s]+/)
      : [];
  const seen = new Set();
  const out = [];
  for (const v of arr) {
    const s = String(v == null ? "" : v).trim();
    if (!s) continue;
    const k = s.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
  }
  return out;
}

/** 该模型是否对当前用户可见/可用（allowUsers 为空表示全量开放）。 */
function modelAllowedForUser(m, user) {
  const list = m && Array.isArray(m.allowUsers) ? m.allowUsers : [];
  if (!list.length) return true;
  if (!user) return false;
  const uname = String(user.username || "").trim().toLowerCase();
  const uid = String(user.id || "").trim().toLowerCase();
  for (const raw of list) {
    const want = String(raw || "").trim().toLowerCase();
    if (!want) continue;
    if ((uname && uname === want) || (uid && uid === want)) return true;
  }
  return false;
}

/** 模型条目归一：字符串 = 模型名（按家族特征词判文字 / 图像 / 视频）。 */
function normModel(entry) {
  const o = typeof entry === "string" ? { id: entry } : entry && typeof entry === "object" ? entry : null;
  if (!o) return null;
  const id = String(o.id || o.model || "").trim();
  if (!id) return null;
  const upstream = o.upstream === "image" || o.upstream === "text" || o.upstream === "video"
    ? o.upstream
    : /happywan|happyhorse|wan3|wan2\.|sora|veo|kling|seedance|magi-2/i.test(id)
      ? "video"
      : /gpt-image|dall-e|dalle|flux|seedream|qwen-image/i.test(id) ? "image" : "text";
  const allowUsers = normAllowUsers(o.allowUsers != null ? o.allowUsers : o.allow_users);
  const out = {
    id,
    upstream,
    upstreamModel: String(o.upstreamModel || o.upstream_model || id).trim() || id,
    note: String(o.note || "").trim(),
    enabled: o.enabled === false || o.off === true ? false : true,
    allowUsers,
  };
  const uid = slug(o.upstreamId || o.upstream_id, "");
  if (uid) out.upstreamId = uid;
  return out;
}

/** 价表条目归一：文本价 元/百万 token，图像价 **元/张**，视频价 **元/秒**（480P / 720P / 1080P）。 */
function normPrice(entry, kind) {
  const o = entry && typeof entry === "object" ? entry : {};
  const k = o.kind === "image" || o.kind === "text" || o.kind === "video" ? o.kind : kind;
  const num = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : 0);
  if (k === "image") {
    /* 兼容旧配置：老字段 perImageUsd（美元/张）按 1 美元 = 7 元换算成元/张读入，
       之后一律只认 perImageYuan；界面与接口都不再出现美元。 */
    const legacy = o.perImageUsd != null ? o.perImageUsd : o.per_image_usd;
    const yuan = o.perImageYuan != null ? o.perImageYuan : (o.per_image_yuan != null ? o.per_image_yuan : null);
    const outImg = { kind: "image", perImageYuan: yuan != null ? num(yuan) : round8(num(legacy) * LEGACY_USD_CNY) };
    const y2k = num(o.perImage2kYuan != null ? o.perImage2kYuan : o.per_image_2k_yuan);
    const yIn = num(o.perInputImageYuan != null ? o.perInputImageYuan : o.per_input_image_yuan);
    if (y2k > 0) outImg.perImage2kYuan = y2k;
    if (yIn > 0) outImg.perInputImageYuan = yIn;
    return outImg;
  }
  if (k === "video") {
    const b480 = num(o.basePerSec480p != null ? o.basePerSec480p : o.base_per_sec_480p);
    const b720 = num(o.basePerSec720p != null ? o.basePerSec720p : o.base_per_sec_720p);
    const b1080 = num(o.basePerSec1080p != null ? o.basePerSec1080p : o.base_per_sec_1080p);
    const hasBase = b480 > 0 || b720 > 0 || b1080 > 0;
    if (hasBase) {
      const discount = num(o.discount) > 0 ? num(o.discount) : 1;
      return buildVideoPrice(discount, b480, b720, b1080);
    }
    const fallback = num(o.perSecYuan != null ? o.perSecYuan : o.per_sec_yuan);
    const p480 = num(o.perSec480p != null ? o.perSec480p : (o.per_sec_480p != null ? o.per_sec_480p : fallback));
    const p720 = num(o.perSec720p != null ? o.perSec720p : (o.per_sec_720p != null ? o.per_sec_720p : fallback));
    const p1080 = num(o.perSec1080p != null ? o.perSec1080p : (o.per_sec_1080p != null ? o.per_sec_1080p : fallback));
    const c480 = ceilCoinsOfYuan(p480);
    const c720 = ceilCoinsOfYuan(p720);
    const c1080 = ceilCoinsOfYuan(p1080);
    const d = num(o.discount) > 0 ? num(o.discount) : 1;
    return {
      kind: "video",
      discount: d,
      basePerSec480p: 0,
      basePerSec720p: 0,
      basePerSec1080p: 0,
      coinsPerSec480p: c480,
      coinsPerSec720p: c720,
      coinsPerSec1080p: c1080,
      perSec480p: p480,
      perSec720p: p720,
      perSec1080p: p1080,
    };
  }
  return {
    kind: "text",
    cacheHit: num(o.cacheHit != null ? o.cacheHit : o.cache_hit),
    cacheMiss: num(o.cacheMiss != null ? o.cacheMiss : o.cache_miss),
    output: num(o.output),
    peakMultiplier: num(o.peakMultiplier != null ? o.peakMultiplier : o.peak_multiplier) || 1,
  };
}

/**
 * 上游归一。key 的来路三选一（优先级从低到高）：默认空 → env(keyEnv) → db 行上的 key。
 * env 的 Key 只读，**绝不写回 db.json、绝不回传界面**；界面只显示「已配 + 后四位」。
 */
function normUpstream(entry, cur) {
  const o = entry && typeof entry === "object" ? entry : {};
  const id = slug(o.id, "");
  if (!id) return null;
  const kind = o.kind === "image" || o.kind === "text" || o.kind === "video"
    ? o.kind
    : cur && (cur.kind === "image" || cur.kind === "video") ? cur.kind : "text";
  const keyEnv = String(o.keyEnv || (cur && cur.keyEnv) || "").trim();
  const baseEnv = String(o.baseEnv || (cur && cur.baseEnv) || "").trim();
  const dbKey = String(o.key != null ? o.key : (cur && cur.key) || "").trim();
  const envKey = keyEnv ? envName(keyEnv) : "";
  const key = dbKey || envKey;
  const baseEnvVal = baseEnv ? envName(baseEnv) : "";
  return {
    id,
    name: String(o.name || (cur && cur.name) || id).trim() || id,
    kind,
    base: stripSlash(String(o.base != null ? o.base : (cur && cur.base) || "").trim() || baseEnvVal),
    key,
    keyFrom: dbKey ? "db" : envKey ? "env" : "",
    keyTail: keyTail(key),
    keyEnv,
    baseEnv,
    timeoutMs: Math.max(1000, Math.floor(Number(o.timeoutMs != null ? o.timeoutMs : (cur && cur.timeoutMs)) || 300000)),
    enabled: o.enabled === false ? false : true,
  };
}

/** 组装最终配置：默认 → env（首次缺省 / Key 兜底）→ db.relayConfig（权威，热生效）。 */
function loadConfig(db) {
  const cfg = {
    upstreams: DEFAULT_UPSTREAM_LIST.map((u) => normUpstream(u, null)).filter(Boolean),
    models: DEFAULT_MODELS.map(normModel).filter(Boolean),
    prices: Object.assign({}, DEFAULT_PRICES),
    quota: Object.assign({}, DEFAULT_QUOTA),
    peaks: [],
    configFile: "",
    source: "default",
    /* 对外金额精度（元的小数位 = 8 = 1e-8 元）：配置层的只读常量，随 describeAdmin /
       /api/relay/me / /relay/v1/usage 下发给管理台与客户端。 */
    yuanPrecision: YUAN_PRECISION,
    coinYuan: COIN_YUAN,
  };

  // ── 旧版整包 JSON（MTNODE_RELAY_CONFIG）仍然兼容：只作缺省层。
  const file = envName("MTNODE_RELAY_CONFIG");
  if (file) {
    cfg.configFile = file;
    const j = parseJsonLoose(fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "", null);
    if (j && typeof j === "object") {
      applyConfigDoc(cfg, j, { keepKeys: true });
    } else {
      console.warn("[relay] MTNODE_RELAY_CONFIG 读不到或不是 JSON，已忽略：" + file);
    }
  }

  // ── env：上游地址 / Key / 超时
  //    base 与 timeout：env 是「缺省层」，永远生效（旧口径就是 env 覆盖默认地址）。
  //    key：env 只兜底（db 行上没填才用）；env 的 Key 绝不写回 db.json、绝不回传界面。
  for (const u of cfg.upstreams) {
    if (u.baseEnv) {
      const b = envName(u.baseEnv);
      if (b) u.base = stripSlash(b);
    }
    if (u.keyEnv && !u.key) {
      const k = envName(u.keyEnv);
      if (k) {
        u.key = k;
        u.keyFrom = "env";
        u.keyTail = keyTail(k);
      }
    }
    const to = envInt("MTNODE_RELAY_" + u.id.toUpperCase().replace(/[^A-Z0-9]+/g, "_") + "_TIMEOUT_MS", 0);
    if (to > 0) u.timeoutMs = to;
  }

  // ── env：模型白名单 / 价表 / 限流
  const modelsEnv = envName("MTNODE_RELAY_MODELS");
  if (modelsEnv) {
    const raw = modelsEnv.startsWith("[") ? parseJsonLoose(modelsEnv, null) : modelsEnv.split(/[,;\s]+/).filter(Boolean);
    const list = (Array.isArray(raw) ? raw : []).map(normModel).filter(Boolean);
    if (list.length) cfg.models = list;
    else console.warn("[relay] MTNODE_RELAY_MODELS 解析为空，沿用默认白名单");
  }
  const pricesEnv = parseJsonLoose(envName("MTNODE_RELAY_PRICES"), null);
  if (pricesEnv && typeof pricesEnv === "object") {
    for (const [id, p] of Object.entries(pricesEnv)) {
      const kind = (cfg.models.find((m) => m.id === id) || {}).upstream || (cfg.prices[id] || {}).kind || "text";
      cfg.prices[id] = normPrice(p, kind);
    }
  }
  const usd = Number(envName("MTNODE_RELAY_USD_CNY"));
  if (Number.isFinite(usd) && usd > 0) {
    console.warn("[relay] MTNODE_RELAY_USD_CNY 已废弃（图像价目改为直接填元/张，不再用汇率），该变量被忽略");
  }
  cfg.quota.accountPerMin = envInt("MTNODE_RELAY_ACCOUNT_PER_MIN", cfg.quota.accountPerMin);
  cfg.quota.imagePerMin = envInt("MTNODE_RELAY_IMAGE_PER_MIN", cfg.quota.imagePerMin);
  cfg.quota.ipPerMin = envInt("MTNODE_RELAY_IP_PER_MIN", cfg.quota.ipPerMin);
  const peaks = envName("MTNODE_RELAY_PEAK_OFF");
  if (peaks) cfg.peaks = cfg.peaks.concat(peaks.split(/[,;\s]+/).filter(Boolean));

  // ── db.relayConfig（管理台保存的那份）：权威层，覆盖上面所有缺省。
  const saved = db && db.relayConfig && typeof db.relayConfig === "object" ? db.relayConfig : null;
  if (saved) {
    cfg.source = "db";
    applyConfigDoc(cfg, saved, { keepKeys: false });
  }

  // 价目兜底：白名单里没有价目的模型补 0 价（能调、不扣费，只在日志里提示）
  for (const m of cfg.models) {
    if (!cfg.prices[m.id]) cfg.prices[m.id] = normPrice({}, m.upstream);
  }
  // 模型行绑定的上游 id 缺失（老配置 / 手写 JSON）→ 按通道挑第一个可用的
  for (const m of cfg.models) {
    if (!m.upstreamId) m.upstreamId = defaultUpstreamId(cfg, m.upstream);
  }
  // 上游 id 重名去重（手写配置 / 并发保存的兜底）
  const seen = new Set();
  cfg.upstreams = cfg.upstreams.filter((u) => (seen.has(u.id) ? false : (seen.add(u.id), true)));
  return cfg;
}

/** 挑该通道缺省上游：优先启用且配了 Key 的，其次第一个同通道的。 */
function defaultUpstreamId(cfg, kind) {
  const same = (cfg.upstreams || []).filter((u) => u.kind === kind);
  const pick = same.find((u) => u.enabled !== false && u.key) || same.find((u) => u.enabled !== false) || same[0];
  return pick ? pick.id : "";
}

/**
 * 把一份配置文档（旧版 JSON 或 db.relayConfig）合进 cfg。
 * keepKeys=true 时只填补空白（env / 文件作缺省层）；false 时整份替换（db 作权威层）。
 */
function applyConfigDoc(cfg, doc, opts) {
  const keepKeys = !!(opts && opts.keepKeys);
  // 权威层（db.relayConfig）：价目整份换成这一份的值，不留旧模型的陈价
  if (!keepKeys) cfg.prices = {};
  // 上游：数组形态（新）或 {text:…, image:…} 对象形态（旧）
  const incoming = [];
  if (Array.isArray(doc.upstreams)) {
    for (const u of doc.upstreams) incoming.push(u);
  } else if (doc.upstreams && typeof doc.upstreams === "object") {
    for (const [k, u] of Object.entries(doc.upstreams)) {
      if (u && typeof u === "object") {
        const uk = k === "image" ? "image" : (k === "video" || k === "happywan") ? "video" : "text";
        incoming.push(Object.assign({ id: k, kind: uk, name: u.label }, u));
      }
    }
  }
  if (incoming.length) {
    if (!keepKeys) cfg.upstreams = [];
    const list = [];
    for (const raw of incoming) {
      const id = slug(raw && (raw.id || raw.name), "");
      if (!id) continue;
      const cur = cfg.upstreams.find((x) => x.id === id) || null;
      const next = normUpstream(raw, cur);
      if (!next) continue;
      // 缺省层：不覆盖已经由默认 / env 定好的地址与 Key
      if (keepKeys && cur) {
        if (!next.base) next.base = cur.base;
        if (!next.key) {
          next.key = cur.key;
          next.keyFrom = cur.keyFrom;
          next.keyTail = cur.keyTail;
        }
      }
      list.push(next);
    }
    if (list.length) {
      if (!keepKeys) cfg.upstreams = list;
      else {
        for (const u of list) {
          const i = cfg.upstreams.findIndex((x) => x.id === u.id);
          if (i >= 0) cfg.upstreams[i] = Object.assign(cfg.upstreams[i], u);
          else cfg.upstreams.push(u);
        }
      }
    }
  }
  if (Array.isArray(doc.models)) {
    const list = doc.models.map(normModel).filter(Boolean);
    if (list.length || !keepKeys) cfg.models = list;
  }
  if (doc.prices && typeof doc.prices === "object") {
    for (const [id, p] of Object.entries(doc.prices)) {
      const kind = (cfg.models.find((m) => m.id === id) || {}).upstream || (cfg.prices[id] || {}).kind || "text";
      cfg.prices[id] = normPrice(p, kind);
    }
  }
  // 价目也允许直接挂在模型行上（管理台保存的形态就是 models[].price）
  if (Array.isArray(doc.models) && !keepKeys) {
    for (const m of doc.models) {
      const o = m && typeof m === "object" ? m : {};
      const id = String(o.id || o.model || "").trim();
      if (!id || !o.price || typeof o.price !== "object") continue;
      const kind = (o.upstream === "image" || o.upstream === "video") ? o.upstream : (cfg.models.find((x) => x.id === id) || {}).upstream || "text";
      cfg.prices[id] = normPrice(o.price, kind);
    }
  }
  if (doc.quota && typeof doc.quota === "object") {
    for (const k of ["accountPerMin", "imagePerMin", "ipPerMin"]) {
      if (Number.isFinite(Number(doc.quota[k])) && Number(doc.quota[k]) >= 0) cfg.quota[k] = Math.floor(Number(doc.quota[k]));
    }
  }
  if (Array.isArray(doc.peaks)) {
    const list = doc.peaks.map((s) => String(s).trim()).filter(Boolean);
    if (list.length || !keepKeys) cfg.peaks = list;
  }
}

/** 配置文档的即时校验（管理台保存前跑；返回 [] 表示可存）。 */
function validateConfigDoc(doc) {
  const errs = [];
  const list = Array.isArray(doc.upstreams) ? doc.upstreams : [];
  if (!list.length) errs.push("至少保留一个上游");
  const ids = new Set();
  list.forEach((u, i) => {
    const at = "上游 #" + (i + 1);
    const id = slug(u && (u.id || u.name), "");
    if (!id) errs.push(at + "：缺少 id / 名称");
    else if (ids.has(id)) errs.push(at + "：id 重复（" + id + "）");
    else ids.add(id);
    if (!stripSlash(u && u.base)) errs.push(at + "（" + (id || "?") + "）：Base URL 不能为空");
    if (!String((u && u.key) || "").trim() && !String((u && u.keyEnv) || "").trim()) {
      errs.push(at + "（" + (id || "?") + "）：既没有 Key，也没有可兜底的环境变量名");
    }
    if (u && u.kind !== "text" && u.kind !== "image" && u.kind !== "video") errs.push(at + "（" + (id || "?") + "）：通道只能是 text / image / video");
  });
  const models = Array.isArray(doc.models) ? doc.models : [];
  const mids = new Set();
  models.forEach((m, i) => {
    const at = "模型 #" + (i + 1);
    const id = String((m && (m.id || m.model)) || "").trim();
    if (!id) errs.push(at + "：缺少模型 id");
    else if (mids.has(id)) errs.push(at + "：模型 id 重复（" + id + "）");
    else mids.add(id);
    if (m && !String(m.upstreamModel || "").trim()) errs.push("模型 " + (id || "?") + "：缺少上游模型名");
    if (m && !slug(m.upstreamId, "")) errs.push("模型 " + (id || "?") + "：未绑定上游");
    else if (m && slug(m.upstreamId, "") && !ids.has(slug(m.upstreamId, ""))) {
      errs.push("模型 " + (id || "?") + "：绑定的上游 " + m.upstreamId + " 不存在");
    }
  });
  return errs;
}

/* ========================================================================== *
 * 二、高峰时段判定（只影响 DeepSeek 文本价）
 * ========================================================================== */

/** 北京时间周一至周五 9:00-12:00 / 14:00-18:00（可用 MTNODE_RELAY_PEAK_OFF 列节假日）。 */
function isPeak(atMs, peaks) {
  const bj = new Date(Number(atMs) + 8 * 3600 * 1000);
  const day = bj.getUTCDay(); // 0=周日
  if (day === 0 || day === 6) return false;
  const ymd = bj.toISOString().slice(0, 10);
  if ((peaks || []).indexOf(ymd) >= 0) return false;
  const h = bj.getUTCHours();
  return (h >= 9 && h < 12) || (h >= 14 && h < 18);
}

/* ========================================================================== *
 * 三、费用计算（按「元」算到底，**8 位小数 = 1e-8 元**；写账本时才换算成分）
 * ========================================================================== */

/**
 * 文本费用：上游 usage → 元。没有 usage 返回 null（= 不扣费）。
 *
 * **三项 token 口径**（需求 2）：输出 `outputTokens`、缓存命中 `cacheHitTokens`、
 * 缓存未命中 `cacheMissTokens`，并给出 `inputTokens = hit + miss`（= prompt 总量）。
 * 上游拆分字段的兼容（DeepSeek 官方 → 主流 OpenAI 兼容服务商）：
 *   · 命中：prompt_cache_hit_tokens / cache_hit_tokens / cache_read_input_tokens / prompt_cache_hit
 *   · 未命中：prompt_cache_miss_tokens / cache_miss_tokens / cache_creation_input_tokens / prompt_cache_miss
 *   · 总量：prompt_tokens / input_tokens
 * 只给了总量（没拆缓存）时未命中 = 总量（全部按未命中价，与修正前一致）；
 * 只给了命中时未命中 = 总量 − 命中（**不再把命中重复计一遍** —— 修正前缺总量兜底，
 * 会出现「miss=0、hit=全部」而漏扣未命中部分）。三者都是 0 且总量为 0 → 不扣费。
 */
function textCostYuan(cfg, model, usage, atMs) {
  if (!usage || typeof usage !== "object") return null;
  const price = cfg.prices[model] || normPrice({}, "text");
  const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);
  const pick = (a, b, c, d) => {
    for (const k of [a, b, c, d]) if (usage[k] != null) return usage[k];
    return null;
  };
  const out = num(pick("completion_tokens", "output_tokens", null, null));
  const prompt = num(pick("prompt_tokens", "input_tokens", null, null));
  const hitRaw = pick("prompt_cache_hit_tokens", "cache_hit_tokens", "cache_read_input_tokens", "prompt_cache_hit");
  const missRaw = pick("prompt_cache_miss_tokens", "cache_miss_tokens", "cache_creation_input_tokens", "prompt_cache_miss");
  let hit = num(hitRaw);
  let miss = num(missRaw);
  if (!hitRaw && !missRaw) miss = prompt; // 上游不拆缓存：全部按未命中价
  else if (!missRaw) miss = prompt > hit ? prompt - hit : 0; // 只给了命中：未命中 = 总量 − 命中
  else if (!hitRaw) hit = prompt > miss ? prompt - miss : 0; // 只给了未命中：命中 = 总量 − 未命中
  if (!hit && !miss && !out) return null;
  const peak = isPeak(atMs, cfg.peaks) ? price.peakMultiplier || 1 : 1;
  const yuan = ((hit * price.cacheHit + miss * price.cacheMiss + out * price.output) / 1e6) * peak;
  return {
    yuan: round8(yuan),
    detail: {
      cacheHitTokens: hit,
      cacheMissTokens: miss,
      inputTokens: hit + miss,
      outputTokens: out,
      peak: peak > 1,
      yuan: round8(yuan),
    },
  };
}

/** 判断图像尺寸是否属于 2K 档（>1.8M 像素或最大边 >=1920 或显式含 2k）。 */
function is2KImageSize(sizeStr, width, height) {
  const s = String(sizeStr || "").trim().toLowerCase();
  let w = Number(width) || 0;
  let h = Number(height) || 0;
  if (!(w > 0 && h > 0) && s) {
    const m = /^(\d{2,5})\s*[x*×]\s*(\d{2,5})$/i.exec(s);
    if (m) {
      w = Number(m[1]) || 0;
      h = Number(m[2]) || 0;
    }
  }
  if (w > 0 && h > 0) {
    return w * h > 1800000 || Math.max(w, h) >= 1920;
  }
  return /\b2k\b/i.test(s);
}

/** 图像费用：普通模型按「张数 × 元/张」；支持 2K 与输入图单价的模型（如 qwen-image-3.5）精确叠加输入图与档位价。 */
function imageCostYuan(cfg, model, images, opts) {
  const price = cfg.prices[model] || normPrice({}, "image");
  const o = opts && typeof opts === "object" ? opts : {};
  const n = Math.max(1, Math.floor(Number(images) || 1));
  const inputImages = Math.max(0, Math.floor(Number(o.inputImages) || 0));
  const has2k = Number(price.perImage2kYuan) > 0;
  const is2k = has2k && is2KImageSize(o.size, o.width, o.height);
  const outUnit = is2k ? Number(price.perImage2kYuan) : (Number(price.perImageYuan) || 0);
  const inUnit = Number(price.perInputImageYuan) > 0 ? Number(price.perInputImageYuan) : 0;
  const yuan = n * outUnit + inputImages * inUnit;
  const detail = { images: n, perImageYuan: round8(outUnit) };
  if (has2k) detail.tier = is2k ? "2k" : "1k";
  if (inputImages > 0 || inUnit > 0) {
    detail.inputImages = inputImages;
    detail.perInputImageYuan = round8(inUnit);
  }
  return { yuan: round8(yuan), detail };
}

/** 判断图像上游是否走千问 / 阿里云百炼 DashScope multimodal-generation 原生协议。 */
function isDashscopeImageUpstream(up, m) {
  if (isDashscopeVideoUpstream(up)) return true;
  if (up && up.id === "happywan") return true;
  if (m && /^qwen-image/i.test(String(m.upstreamModel || m.id || "")) && up && up.kind === "video") return true;
  return false;
}

/** 纯 Node multipart/form-data 解析器：提取文本字段与二进制文件段（供 DashScope 图像编辑协议转换）。 */
function parseMultipartFormData(rawBuf, contentType) {
  const fields = {};
  const files = [];
  const ct = String(contentType || "");
  const bm = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(ct);
  if (!bm || !Buffer.isBuffer(rawBuf) || !rawBuf.length) return { fields, files };
  const boundary = "--" + (bm[1] || bm[2] || "").trim();
  if (boundary.length <= 2) return { fields, files };
  const sep = Buffer.from(boundary, "latin1");
  let pos = 0;
  const crlf = Buffer.from("\r\n\r\n", "latin1");
  while (pos < rawBuf.length) {
    const start = rawBuf.indexOf(sep, pos);
    if (start < 0) break;
    const afterSep = start + sep.length;
    if (rawBuf[afterSep] === 45 && rawBuf[afterSep + 1] === 45) break; // --
    let partStart = afterSep;
    if (rawBuf[partStart] === 13 && rawBuf[partStart + 1] === 10) partStart += 2;
    else if (rawBuf[partStart] === 10) partStart += 1;
    const nextStart = rawBuf.indexOf(sep, partStart);
    if (nextStart < 0) break;
    let partEnd = nextStart;
    if (rawBuf[partEnd - 2] === 13 && rawBuf[partEnd - 1] === 10) partEnd -= 2;
    else if (rawBuf[partEnd - 1] === 10) partEnd -= 1;
    pos = nextStart;

    const hdrEnd = rawBuf.indexOf(crlf, partStart);
    if (hdrEnd < 0 || hdrEnd > partEnd) continue;
    const hdrText = rawBuf.slice(partStart, hdrEnd).toString("utf8");
    const bodyBuf = rawBuf.slice(hdrEnd + 4, partEnd);
    const nm = /name="([^"]+)"/i.exec(hdrText);
    if (!nm) continue;
    const name = nm[1];
    const fnm = /filename="([^"]*)"/i.exec(hdrText);
    if (fnm) {
      const ctm = /content-type:\s*([^\r\n;]+)/i.exec(hdrText);
      let mime = ctm ? ctm[1].trim().toLowerCase() : "";
      if (!mime || mime === "application/octet-stream") {
        const ext = (path.extname(fnm[1] || "").slice(1) || "png").toLowerCase();
        mime = VIDEO_MEDIA_MIME[ext] || "image/png";
      }
      files.push({ name, filename: fnm[1] || "image.png", mime, buf: bodyBuf });
    } else {
      const val = bodyBuf.toString("utf8");
      if (fields[name] === undefined) fields[name] = val;
      else if (Array.isArray(fields[name])) fields[name].push(val);
      else fields[name] = [fields[name], val];
    }
  }
  return { fields, files };
}

/**
 * 这一次图像请求要出几张（**调用前估算用**，与出图后 imageCostYuan 的张数口径一致）：
 * 上游 OpenAI 兼容接口用 `n` 指定张数（缺省 1）；客户端也可能直接传 `count`。
 * multipart（images/edits）的 `n` 在表单字段里，按 name 取，找不到按 1 张。
 * 出图后仍以上游真实返回的 data.length 为准（见 handleImages）。
 */
function imageCountOf(raw, isEdit) {
  const one = (v) => {
    const n = Math.floor(Number(v) || 0);
    return n > 1 ? n : 1;
  };
  if (isEdit) {
    const m = /name="(?:n|count)"\r?\n\r?\n([^\r\n]+)/.exec(raw.toString("latin1"));
    return one(m ? m[1].trim() : 1);
  }
  try {
    const j = JSON.parse(raw.toString("utf8") || "{}") || {};
    return one(j.n != null ? j.n : j.count);
  } catch {
    return 1;
  }
}

/** 判断视频上游是否走千问 / 阿里云百炼 DashScope 原生异步协议。 */
function isDashscopeVideoUpstream(up) {
  const base = String((up && up.base) || "").trim();
  return /maas\.qianwenaiapi\.com|aliyuncs\.com|\/api\/v\d+$/i.test(base);
}

/** 将 DashScope 原生响应归一成统一 /v1/videos 结构（兼容客户端与结算器）。 */
function normalizeDashscopeVideoResp(rawJson, fallbackModel) {
  const j = rawJson && typeof rawJson === "object" ? rawJson : {};
  const out = j.output && typeof j.output === "object" ? j.output : {};
  const usage = j.usage && typeof j.usage === "object" ? j.usage : {};
  const rawSt = String(out.task_status || j.task_status || j.status || "").trim().toUpperCase();
  let status = "queued";
  if (rawSt === "PENDING" || rawSt === "QUEUED") status = "queued";
  else if (rawSt === "RUNNING" || rawSt === "IN_PROGRESS") status = "in_progress";
  else if (rawSt === "SUCCEEDED" || rawSt === "COMPLETED") status = "completed";
  else if (rawSt === "FAILED" || rawSt === "CANCELED" || rawSt === "CANCELLED" || rawSt === "ERROR" || rawSt === "UNKNOWN") status = "failed";
  else if (rawSt) status = rawSt.toLowerCase();

  const taskId = String(out.task_id || j.task_id || j.id || "").trim();
  const videoUrl = String(out.video_url || out.result_url || j.video_url || j.url || "").trim();
  const lastFrameUrl = String(out.last_frame_url || j.last_frame_url || "").trim();
  const outSec = Number(usage.output_video_duration || usage.video_duration || usage.duration || out.duration || j.seconds || 0) || 0;
  const inSec = Number(usage.input_video_duration || 0) || 0;
  const servedModel = String(usage.served_model || out.served_model || "").trim();
  const errMsg = String(out.message || j.message || (j.error && (j.error.message || j.error)) || "").trim();
  const res = {
    id: taskId,
    task_id: taskId,
    object: "video",
    model: fallbackModel || servedModel || "",
    status,
    video_url: videoUrl,
    url: videoUrl,
    last_frame_url: lastFrameUrl,
    seconds: outSec,
    input_seconds: inSec,
    served_model: servedModel,
    usage: j.usage || null,
    output: out,
    request_id: j.request_id || "",
  };
  if (status === "failed" && errMsg) res.error = { message: errMsg, code: out.code || j.code || "failed" };
  return res;
}

/** 该模型在指定分辨率（480P / 720P / 1080P，缺省 1080P）下的计费信息（鲸圆币 ceil + 等价元）。 */
function videoRateInfo(cfg, model, resolution) {
  const price = cfg.prices[model] || normPrice({}, "video");
  const r = String(resolution || "1080P").toUpperCase();
  const suffix = r === "480P" ? "480p" : r === "720P" ? "720p" : "1080p";
  const basePerSec = round8(Number(price["basePerSec" + suffix]) || 0);
  const rawPerSec = round8(Number(price["perSec" + suffix]) || 0);
  const coinsPerSec = Number(price["coinsPerSec" + suffix]) > 0
    ? Math.ceil(Number(price["coinsPerSec" + suffix]) - 1e-9)
    : ceilCoinsOfYuan(rawPerSec);
  const yuanPerSec = basePerSec > 0 || Number(price["coinsPerSec" + suffix]) > 0
    ? round8(coinsPerSec * COIN_YUAN)
    : rawPerSec;
  return {
    coinsPerSec,
    yuanPerSec,
    discount: Number(price.discount) > 0 ? Number(price.discount) : 1,
    basePerSec,
  };
}

/** 该模型在指定分辨率（480P / 720P / 1080P，缺省 1080P）下的每秒单价（元/秒）。 */
function videoRateYuan(cfg, model, resolution) {
  return videoRateInfo(cfg, model, resolution).yuanPerSec;
}

/** 媒体文件扩展名 → MIME（只收白名单内的图/视频/音频格式）。 */
const VIDEO_MEDIA_MIME = {
  mp4: "video/mp4",
  mov: "video/quicktime",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  wav: "audio/wav",
  mp3: "audio/mpeg",
};

function videoMediaExtFrom(extHeader, contentType) {
  const h = String(extHeader || "").trim().toLowerCase().replace(/^\./, "");
  if (VIDEO_MEDIA_MIME[h]) return h;
  const ct = String(contentType || "").toLowerCase();
  if (ct.includes("quicktime")) return "mov";
  if (ct.includes("mp4")) return "mp4";
  if (ct.includes("jpeg") || ct.includes("jpg")) return "jpg";
  if (ct.includes("png")) return "png";
  if (ct.includes("webp")) return "webp";
  if (ct.includes("wav")) return "wav";
  if (ct.includes("mpeg") || ct.includes("mp3")) return "mp3";
  return "";
}

const VIDEO_HOLD_TTL_MS = 60 * 60 * 1000;
const VIDEO_TASK_KEEP_MS = 48 * 60 * 60 * 1000;
const VIDEO_TASK_KEEP_MAX = 2000;
const VIDEO_MEDIA_TTL_MS = 2 * 60 * 60 * 1000;
const VALID_VIDEO_RES = new Set(["480P", "720P", "1080P"]);
const VALID_VIDEO_RATIO = new Set(["adaptive", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"]);
const VALID_VIDEO_TASK_TYPES = new Set(["auto", "reference", "edit", "extend"]);
const VALID_VIDEO_FORMATS = new Set(["mp4", "mov"]);

/* ========================================================================== *
 * 四、中转站本体
 * ========================================================================== */

/**
 * @param {object} deps
 * @param {object} deps.db          server.mjs 的内存库（读写 relayConfig / relayUsage / relayAudit，落盘交给 saveDb）
 * @param {() => Promise<void>} deps.saveDb
 * @param {object} deps.wallet      createWallet 的实例（写余额 / 记 relay 流水唯一入口）
 * @param {(req) => Promise<Buffer>} deps.readBody  原样读请求体（multipart 也要）
 * @param {(user, opt) => Promise<{token,expiresAt}>} deps.issueSession 管理台测试 Key 的发放入口（server.mjs 注入）
 * @param {string} deps.publicBase  对外 Base URL（下发给客户端，如 https://www.mt-agent.com/mtnode/store-api）
 */
export function createRelay(deps) {
  const db = deps.db;
  const saveDb = typeof deps.saveDb === "function" ? deps.saveDb : async () => {};
  const wallet = deps.wallet;
  const readBody = typeof deps.readBody === "function" ? deps.readBody : null;
  if (!readBody) throw new Error("createRelay 需要注入 readBody");

  const cfg = loadConfig(db);
  const modelBy = new Map(cfg.models.map((m) => [m.id, m]));

  /** 重算配置并刷新模型索引（管理台保存后热生效，不重启服务）。 */
  function reload() {
    const next = loadConfig(db);
    for (const k of Object.keys(cfg)) delete cfg[k];
    Object.assign(cfg, next);
    modelBy.clear();
    for (const m of cfg.models) modelBy.set(m.id, m);
    return cfg;
  }

  /** 找模型绑定的上游（缺省按通道挑一个启用的；没有就报可执行的错）。 */
  function upstreamOf(m) {
    const list = cfg.upstreams || [];
    if (m && m.upstreamId) {
      const hit = list.find((u) => u.id === m.upstreamId);
      if (hit) return hit;
    }
    const same = list.filter((u) => u.kind === m.upstream);
    return same.find((u) => u.enabled !== false && u.key) || same.find((u) => u.enabled !== false) || same[0] || null;
  }
  const UID_RE = /^[a-z0-9][a-z0-9_.-]{0,39}$/;
  const OK_TIMEOUT = (n) => Math.max(1000, Math.min(3600000, Math.floor(Number(n) || 0)));

  /* ---------- 在途预留（图像调用的原子门禁） ----------
     图像费用在**调用前**就算得出来（张数 × 元/张），所以门禁必须按应付额拦，而不是
     只看「余额 > 0」：否则余额 0.10 也能出一张 0.21 的图，结算时只能按可用额夹紧，
     余额被扣到 0 就不再是「欠着」而是「白出一张」。
     并发也不能只靠「读一次余额」：两张图同时进来会各自看到同一个余额、双双通过。
     这里给每账号做**原子预留**（同一 tick 内 computeLiveCents → 写入 reserved 之间没有 await，
     所以 Node 单线程下不会穿插）：预留成功才转上游，结算时本次扣除上限 = 预留额，
     上游失败 / 报错立即释放。纯内存：预留只活在一次请求的几十秒内，进程重启即清空。 */
  const reserved = new Map(); // userId -> [{ id, cents, at }]
  const RESERVE_STALE_MS = 10 * 60 * 1000;

  function videoTaskList() {
    if (!Array.isArray(db.relayVideoTasks)) db.relayVideoTasks = [];
    return db.relayVideoTasks;
  }

  function pruneVideoTasks(atMs) {
    const t = Number(atMs) || Date.now();
    const list = videoTaskList();
    let keep = list.filter((x) => x && t - (Number(x.createdAt) || 0) <= VIDEO_TASK_KEEP_MS);
    if (keep.length > VIDEO_TASK_KEEP_MAX) keep = keep.slice(-VIDEO_TASK_KEEP_MAX);
    if (keep.length !== list.length) db.relayVideoTasks = keep;
    return keep;
  }

  /** 该账号已预留的在途费用（分）：内存图像/视频提交前暂存 + db.relayVideoTasks 中未结算的视频任务预扣。 */
  function reservedCentsOf(userId, atMs) {
    const t = Number(atMs) || Date.now();
    const arr = reserved.get(userId) || [];
    let sum = 0;
    for (const r of arr) {
      if (t - (Number(r.at) || 0) > RESERVE_STALE_MS) continue; // 过期：视作已释放（下面顺手清）
      sum += Number(r.cents) || 0;
    }
    for (const vt of videoTaskList()) {
      if (!vt || vt.settled || vt.userId !== userId) continue;
      if (vt.status !== "queued" && vt.status !== "in_progress") continue;
      if (t - (Number(vt.createdAt) || 0) > VIDEO_HOLD_TTL_MS) continue;
      sum += Number(vt.holdCents) || 0;
    }
    return round8(sum);
  }
  function sweepReserved(atMs) {
    const t = Number(atMs) || Date.now();
    for (const [uid, arr] of reserved) {
      const keep = arr.filter((r) => t - (Number(r.at) || 0) <= RESERVE_STALE_MS);
      if (keep.length) reserved.set(uid, keep);
      else reserved.delete(uid);
    }
  }

  /** **可用**余额（分）= 账上可用总额 − 在途预留。门禁与结算上限都读它。 */
  function liveCentsOf(user) {
    const u = (db.users || []).find((x) => x.id === (user && user.id)) || user;
    return round8(totalCentsOf(u) - reservedCentsOf(u && u.id));
  }

  /**
   * 原子预留一笔应付额（分）：成功回 { ok:true, id, cents }，不足回 { ok:false, ... }。
   * 调用方必须配 try/finally 调 releaseReserve（上游报错 / 客户端断开 / 结算异常都要释放）。
   */
  function reserveImageCharge(userId, cents) {
    sweepReserved();
    const uid = String(userId || "");
    const need = round8(cents);
    if (!uid || !(need > 0)) return { ok: true, id: "", cents: 0 };
    const avail = liveCentsOf((db.users || []).find((u) => u.id === uid) || { id: uid });
    if (avail < need) return { ok: false, id: "", cents: need, availCents: avail };
    const hold = { id: "rs" + Date.now().toString(36) + crypto.randomBytes(3).toString("hex"), cents: need, at: Date.now() };
    const arr = reserved.get(uid) || [];
    arr.push(hold);
    reserved.set(uid, arr);
    return { ok: true, id: hold.id, cents: need };
  }

  /** 释放预留（按 id 精确删，重复释放无副作用）。 */
  function releaseReserve(userId, reserveId) {
    const uid = String(userId || "");
    const id = String(reserveId || "");
    if (!uid || !id) return;
    const arr = reserved.get(uid);
    if (!arr) return;
    const keep = arr.filter((r) => r.id !== id);
    if (keep.length) reserved.set(uid, keep);
    else reserved.delete(uid);
  }

  /** 图像调用的应付额（元）：张数 × 元/张（缺省 1 张）。为 0（没配价目）时不拦。 */
  /** 图像调用前应付额估算（按张数、分辨率档位与输入参考图张数；仅用于原子余额预留）。 */
  function imageReserveYuan(model, images, opts) {
    return imageCostYuan(cfg, model, images, opts).yuan;
  }

  /** 余额不足的统一文案（余额 / 应付额都按元给，用户一眼知道还差多少）。 */
  function imageShortMessage(user, needYuan) {
    return "账号余额不足（当前可用 " + yuanText(yuanOfCents(liveCentsOf(user)), 4) +
      " 元，本次需 " + yuanText(needYuan, 4) + " 元）：请充值后再试";
  }

  /** 管理台读配置：绝不含任何 Key 材料（只有 keyFrom / keyTail）。 */
  function describeAdmin() {
    return {
      upstreams: (cfg.upstreams || []).map((u) => ({
        id: u.id,
        name: u.name,
        kind: u.kind,
        base: u.base,
        timeoutMs: u.timeoutMs,
        enabled: u.enabled !== false,
        keyFrom: u.keyFrom,
        keyTail: u.keyTail,
        keyEnv: u.keyEnv,
        baseEnv: u.baseEnv,
        models: (cfg.models || []).filter((m) => m.upstreamId === u.id).map((m) => m.id),
      })),
      models: (cfg.models || []).map((m) => {
        const p = cfg.prices[m.id] || normPrice({}, m.upstream);
        return Object.assign({}, m, { price: p, priceDefault: priceEqualsDefault(m.id, p) });
      }),
      quota: Object.assign({}, cfg.quota),
      peaks: (cfg.peaks || []).slice(),
      source: cfg.source,
      configFile: cfg.configFile,
      modelsEndpoint: "/relay/v1/models",
      /* 对外金额精度（元的小数位 = 8）：管理台据此决定表格显示几位、
         且不把小于 1e-8 元的费用写成 3e-9 这种科学计数法。 */
      yuanPrecision: YUAN_PRECISION,
      coinYuan: COIN_YUAN,
    };
  }

  function priceEqualsDefault(id, p) {
    const d = DEFAULT_PRICES[id];
    if (!d) return false;
    return JSON.stringify(normPrice(d, p.kind)) === JSON.stringify(normPrice(p, p.kind));
  }

  function auditArr() {
    if (!Array.isArray(db.relayAudit)) db.relayAudit = [];
    return db.relayAudit;
  }

  /**
   * 管理台保存整份配置（先校验，再落 db.relayConfig 并热生效）。
   * @param {object} docRaw  {upstreams, models, prices, quota, peaks}
   * @param {object} who     {id, username, nickname}
   */
  async function adminSaveConfig(docRaw, who) {
    const doc = docRaw && typeof docRaw === "object" ? docRaw : {};
    const upstreams = (Array.isArray(doc.upstreams) ? doc.upstreams : []).map((u) => {
      const o = u && typeof u === "object" ? u : {};
      const id = slug(o.id, "");
      const cur = (cfg.upstreams || []).find((x) => x.id === id) || null;
      // 界面不回传明文：没给新 key 就沿用库里那份（绝不用 env 的 Key 去顶替）
      const dbKey = String(o.key || "").trim() || (cur ? cur.keyFrom === "db" ? cur.key : "" : "");
      /* 界面既拿不到 Key 明文，也不回传环境变量名：没动过的上游必须把「兜底环境变量名」从
         当前生效配置里接过来，否则「只更新模型列表」也会被校验判成「上游缺 Key」整份拒掉。 */
      const keyEnv = String(o.keyEnv || (cur && cur.keyEnv) || "").trim();
      const baseEnv = String(o.baseEnv || (cur && cur.baseEnv) || "").trim();
      return Object.assign({}, o, { id: id, key: dbKey, keyEnv: keyEnv, baseEnv: baseEnv, enabled: o.enabled !== false });
    });
    const models = (Array.isArray(doc.models) ? doc.models : []).map((m) => {
      const o = m && typeof m === "object" ? m : {};
      const kind = (o.upstream === "image" || o.upstream === "video") ? o.upstream : "text";
      const price = normPrice(o.price, kind);
      const allowUsers = normAllowUsers(o.allowUsers != null ? o.allowUsers : o.allow_users);
      return Object.assign({}, o, { id: String(o.id || "").trim(), upstream: kind, price: price, enabled: o.enabled !== false, allowUsers: allowUsers });
    });
    const clean = {
      upstreams: upstreams,
      models: models,
      quota: Object.assign({}, cfg.quota, doc.quota && typeof doc.quota === "object" ? doc.quota : {}),
      peaks: Array.isArray(doc.peaks) ? doc.peaks.map((s) => String(s).trim()).filter(Boolean) : cfg.peaks,
    };
    const errs = validateConfigDoc(clean);
    if (errs.length) return { ok: false, errs: errs };
    const before = JSON.stringify(summarizeConfig());
    db.relayConfig = clean;
    await saveDb();
    reload();
    const after = JSON.stringify(summarizeConfig());
    if (before !== after) await pushAudit(who, "保存中转配置", before, after);
    return { ok: true, changed: before !== after, config: describeAdmin() };
  }

  /** 只记「改了哪些项」的摘要（不落 Key 材料）。 */
  function summarizeConfig() {
    return {
      upstreams: (cfg.upstreams || []).map((u) => ({ id: u.id, name: u.name, kind: u.kind, base: u.base, enabled: u.enabled !== false, hasKey: !!u.key, keyFrom: u.keyFrom, timeoutMs: u.timeoutMs })),
      models: (cfg.models || []).map((m) => ({ id: m.id, upstreamId: m.upstreamId, upstream: m.upstream, upstreamModel: m.upstreamModel, enabled: m.enabled !== false, allowUsers: m.allowUsers || [], price: cfg.prices[m.id] })),
      quota: cfg.quota,
      peaks: cfg.peaks,
    };
  }

  function diffConfig(before, after) {
    const a = parseJsonLoose(before, {}) || {};
    const b = parseJsonLoose(after, {}) || {};
    const out = [];
    const pick = (x) => (Array.isArray(x) ? x : []);
    const upA = new Map(pick(a.upstreams).map((u) => [u.id, u]));
    const upB = new Map(pick(b.upstreams).map((u) => [u.id, u]));
    for (const [id, u] of upB) {
      const p = upA.get(id);
      if (!p) out.push("新增上游 " + id + "（" + u.name + "）");
      else if (JSON.stringify(p) !== JSON.stringify(u)) out.push("修改上游 " + id);
    }
    for (const [id, u] of upA) if (!upB.has(id)) out.push("删除上游 " + id);
    const mA = new Map(pick(a.models).map((m) => [m.id, m]));
    const mB = new Map(pick(b.models).map((m) => [m.id, m]));
    for (const [id, m] of mB) {
      const p = mA.get(id);
      if (!p) out.push("上架模型 " + id);
      else if (JSON.stringify(p) !== JSON.stringify(m)) out.push("修改模型 " + id);
    }
    for (const [id] of mA) if (!mB.has(id)) out.push("下架模型 " + id);
    if (JSON.stringify(a.quota) !== JSON.stringify(b.quota)) out.push("修改限流");
    if (JSON.stringify(a.peaks) !== JSON.stringify(b.peaks)) out.push("修改高峰节假日");
    return out;
  }

  async function pushAudit(who, action, before, after) {
    const arr = auditArr();
    const rec = {
      at: Date.now(),
      userId: (who && who.id) || "",
      username: (who && (who.username || who.nickname)) || "",
      action: action,
      changes: diffConfig(before, after),
    };
    arr.push(rec);
    if (arr.length > AUDIT_KEEP) db.relayAudit = arr.slice(-AUDIT_KEEP);
    await saveDb();
    return rec;
  }

  /** 用某个上游（或直填地址 / Key）拉上游 /models 候选，供管理台勾选导入。 */
  async function adminListUpstreamModels(opts) {
    const o = opts || {};
    const up = o.upstreamId ? (cfg.upstreams || []).find((u) => u.id === o.upstreamId) : null;
    const base = stripSlash(o.base || (up && up.base) || "");
    const key = String(o.key || "").trim() || (up && up.key) || "";
    if (!base) return { ok: false, error: "上游 Base URL 为空" };
    if (!key) return { ok: false, error: "该上游还没有 Key（先在界面里填一次）" };
    try {
      const r = await fetch(base + "/models", { headers: { Authorization: "Bearer " + key, Accept: "application/json" } });
      const text = await r.text();
      if (!r.ok) return { ok: false, error: "上游 /models 回 HTTP " + r.status + "：" + text.slice(0, 300) };
      const j = parseJsonLoose(text, null);
      const list = j && Array.isArray(j.data) ? j.data : j && Array.isArray(j.models) ? j.models : [];
      const ids = list.map((x) => String((x && (x.id || x.name)) || x || "").trim()).filter(Boolean);
      const mine = new Set((cfg.models || []).map((m) => m.id));
      return { ok: true, base: base, count: ids.length, items: ids.map((id) => ({ id: id, added: mine.has(id) })) };
    } catch (e) {
      return { ok: false, error: "拉取上游模型失败：" + ((e && e.message) || e) };
    }
  }

  /** 给管理台会话测试发一张短时 Key（只对该管理员有效，30 分钟过期）。 */
  async function issueTestKey(user) {
    const issue = deps && deps.issueSession;
    if (typeof issue !== "function") return { ok: false, error: "服务端未注入发 Key 入口" };
    const out = await issue(user, { ttlMs: TEST_KEY_TTL_MS, prefix: TEST_KEY_PREFIX, relayTest: true });
    return Object.assign({ ok: true, expiresInSec: Math.floor(TEST_KEY_TTL_MS / 1000) }, out || {});
  }

  /** 该用户当前可用的模型清单（余额 ≤ 0 时为空数组：与门禁口径一致）。
   *  kind = **通道形态** text / image（不是上游 id）：客户端「MTNode 中转服务」这一张
   *  只读服务商卡靠它把每个模型分到文本 / 图像节点，别再把上游 id 当形态用
   *  （生产配置里上游 id 是 deepseek / image，客户端判不出来）。
   *
   *  price = **这个模型真正会按它扣费的价目**（normPrice 归一后的那一份）：客户端
   *  本地计价（Token 统计里的「中转按币」）与这里同源 —— 后台改价 / 改高峰倍率，
   *  客户端跟着变，不必发版。字段见 normPrice：文本 cacheHit / cacheMiss / output
   *  （元每百万 token）+ peakMultiplier（高峰倍率），图像 perImageYuan（元/张）。 */
  function userCatalogModels(user) {
    const fresh = (db.users || []).find((u) => u.id === (user && user.id)) || user;
    return (cfg.models || [])
      .filter((m) => m.enabled !== false && modelAllowedForUser(m, fresh) && upstreamOf(m) && upstreamOf(m).enabled !== false)
      .map((m) => {
        const up = upstreamOf(m) || {};
        return {
          id: m.id,
          kind: m.upstream === "video" ? "video" : m.upstream === "image" ? "image" : (up.kind === "video" ? "video" : up.kind === "image" ? "image" : "text"),
          upstream: m.upstream,
          price: Object.assign({}, cfg.prices[m.id] || normPrice({}, m.upstream)),
        };
      });
  }

  function userModels(user) {
    const fresh = (db.users || []).find((u) => u.id === (user && user.id)) || user;
    const total = totalCentsOf(fresh);
    if (total <= 0) return [];
    return userCatalogModels(fresh);
  }

  /** 该账号**一张图的最低门槛**（元）：可用余额 < 它 ⇒ 图像调用必然 402（文本不受影响）。
   *  客户端拿它做前置置灰（额度为正但不够一张图时，不再等云端 402 才知道）。
   *  没有可用的图像模型（没配 / 没上架 / 没绑上游）时回 0 = 不用拦。 */
  function minImageYuan() {
    let min = 0;
    for (const m of cfg.models || []) {
      if (m.enabled === false || m.upstream !== "image") continue;
      const up = upstreamOf(m);
      if (!up || up.enabled === false) continue;
      const per = Number((cfg.prices[m.id] || normPrice({}, "image")).perImageYuan) || 0;
      if (!(per > 0)) continue;
      if (!min || per < min) min = per;
    }
    return round8(min);
  }

  /* ---------- 限流（60 秒滑窗，与 server.mjs 的单 IP 小时桶同思路） ---------- */
  const win = new Map(); // key -> number[]
  function take(key, max) {
    if (!max || max <= 0) return { ok: true, key, arr: null };
    const t = Date.now();
    const arr = (win.get(key) || []).filter((x) => t - x < 60000);
    if (arr.length >= max) return { ok: false, retryAfter: Math.max(1, Math.ceil((arr[0] + 60000 - t) / 1000)) };
    return { ok: true, key, arr };
  }
  function commit(g) {
    if (!g || !g.ok || !g.arr) return;
    g.arr.push(Date.now());
    win.set(g.key, g.arr);
    if (win.size > 4000) {
      const t = Date.now();
      for (const [k, arr] of win) {
        const keep = arr.filter((x) => t - x < 60000);
        if (keep.length) win.set(k, keep);
        else win.delete(k);
      }
    }
  }

  /* ---------- 响应小工具（一律 OpenAI 兼容错误体） ---------- */
  function corsHeaders() {
    return {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    };
  }
  function sendJson(res, status, obj) {
    const body = JSON.stringify(obj);
    res.writeHead(status, Object.assign({ "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(body), "Cache-Control": "no-store" }, corsHeaders()));
    res.end(body);
  }
  function sendError(res, status, message, code, type) {
    sendJson(res, status, { error: { message, type: type || "invalid_request_error", code: code || "", param: null } });
  }

  /* ---------- 用量明细（自查接口与排查用） ---------- */
  function usageList() {
    if (!Array.isArray(db.relayUsage)) db.relayUsage = [];
    return db.relayUsage;
  }
  function pushUsage(rec) {
    const arr = usageList();
    arr.push(rec);
    if (arr.length > USAGE_KEEP) arr.splice(0, arr.length - USAGE_KEEP);
    /* 用量明细**当场追加落盘 + fsync**：不再靠 saveDb 把整份 db.json 重写一遍
       （见 store-saas/hot-store.mjs 顶部注释）。落盘失败只记日志，不影响这一次调用。 */
    try {
      const w = hotAppendRows("relayUsage", [rec]);
      if (w && typeof w.catch === "function") w.catch(() => {});
    } catch (e) {
      console.error("[relay] 用量落盘失败：" + ((e && e.message) || String(e)));
    }
  }

  /* ---------- 金额文案（对外一律元；余额与卡片 4 位、明细 8 位、小于最小位给下限文案） ---------- */

  /** 金额的文本形态（**给流水备注与管理台用的唯一入口**）：
   *   · 0（含极小浮点噪声）→ "0"
   *   · 小于最小位 1e-8 元 → "<0.00000001"（**绝不写成 3e-9 这种科学计数法**）
   *   · 其余 → 定长小数、去掉末尾多余的 0（8 位 → "0.00000001"、4 位 → "0.005"、"5"）。
   *  digits 只允许 4（余额与统计卡片）或 8（明细与备注）。 */
  function yuanText(yuan, digits) {
    const n = Number(yuan);
    if (!Number.isFinite(n) || n === 0) return "0";
    const d = digits === 4 ? 4 : YUAN_PRECISION;
    const abs = Math.abs(n);
    const floor = Math.pow(10, -d);
    if (abs < floor) return "<" + floor.toFixed(d);
    const neg = n < 0 ? "-" : "";
    return neg + abs.toFixed(d).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  }

  /** 一笔文本调用的 token 文案：三项分开列（命中 / 未命中 / 输出）。 */
  function tokenText(detail) {
    const d = detail && typeof detail === "object" ? detail : {};
    const hit = Number(d.cacheHitTokens) || 0;
    const miss = Number(d.cacheMissTokens) || 0;
    const out = Number(d.outputTokens) || 0;
    return "命中 " + hit + " / 未命中 " + miss + " / 出 " + out + " tokens";
  }

  /**
   * 扣费：入参是**本次费用（元，8 位小数 = 1e-8 元）**，换算成「分（可含亚分零头）」交给钱包；
   * 整数分 / 零头的拆分由 wallet.chargeRelayUsage 负责（金额口径只在一处实现）。
   * 扣除上限：`capCents` 给了就用它（**图像调用传预留额**：门禁已按应付额拦过，
   * 在途的其它预留不该把这一次的钱挪走），没给才按当前可用总额夹紧 ——
   * 文本按 token 计费、调用前算不出应付额，只能事后按余额夹紧（差额记进 shortfall，
   * 见 usage 明细与流水备注：**不允许出现负余额 / 欠费**）。
   * @param {object} [opt] { capCents } 本次扣除上限（分，含亚分）
   * @returns {Promise<{ok:boolean, chargedYuan:number, shortfallYuan:number, balanceYuan:number}>}
   */
  async function chargeYuan(userId, costYuan, note, meta, opt) {
    const user = (db.users || []).find((u) => u.id === userId);
    if (!user) return { ok: false, chargedYuan: 0, shortfallYuan: 0, balanceYuan: 0, code: "USER_NOT_FOUND" };
    const capGiven = opt && opt.capCents != null && Number.isFinite(Number(opt.capCents));
    const availCents = capGiven ? round8(Math.max(0, Number(opt.capCents))) : totalCentsOf(user); // 内部账（分，含亚分零头）
    const chargeCents = Math.max(0, centsOfYuan(costYuan));
    const payCents = Math.min(chargeCents, availCents);
    const shortfallCents = round8(chargeCents - payCents);
    if (!(payCents > 0)) {
      return {
        ok: true,
        skipped: true,
        idempotent: false,
        chargedYuan: 0,
        shortfallYuan: yuanOfCents(shortfallCents),
        balanceYuan: yuanOfCents(totalCentsOf(user)),
        wholeYuan: 0,
      };
    }
    const out = await wallet.chargeRelayUsage({
      user,
      amountCents: payCents,
      note: shortfallCents > 0 ? note + "（余额不足，按本次上限扣减，欠 " + yuanText(yuanOfCents(shortfallCents)) + " 元未计）" : note,
      meta,
      idempotencyKey: opt && opt.idempotencyKey ? String(opt.idempotencyKey) : "",
    });
    if (out && out.ok === false) {
      console.warn("[relay] 扣费失败 " + (out.code || "") + " " + (out.error || "") + " userId=" + userId);
      return { ok: false, chargedYuan: 0, shortfallYuan: yuanOfCents(shortfallCents), balanceYuan: yuanOfCents(totalCentsOf(user)), code: out.code || "CHARGE_FAILED" };
    }
    const afterCents = round8((Number(out.balanceCents) || 0) + (Number(out.subCents) || 0));
    return {
      ok: true,
      skipped: !!out.skipped,
      idempotent: !!out.idempotent,
      chargedYuan: yuanOfCents(Number(out.chargedCents) || 0),
      shortfallYuan: yuanOfCents(shortfallCents),
      balanceYuan: yuanOfCents(afterCents),
      wholeYuan: yuanOfCents(Number(out.wholeCents) || 0),
    };
  }

  /**
   * 一笔用量记录的对外形态：内部记录是分，出接口一律换成元（兼容读旧记录，且不回内部字段）。
   * **三项 token 一定都给**：新记录直接带 cacheMissTokens；**旧记录没有该字段**时按
   * `promptTokens − cacheHitTokens` 推算（与当初「没拆分就全按未命中价」的计费口径一致），
   * 并补齐 inputTokens = 命中 + 未命中 —— 旧记录不重算、不打标，只在读的时候推一次。
   */
  function usagePublic(rec) {
    const o = rec && typeof rec === "object" ? rec : {};
    const out = {};
    for (const [k, v] of Object.entries(o)) {
      // 内部的分字段一律不出接口（对外只有元）：costCents / chargedCents / shortfallCents / balanceCents / subCents
      if (/Cents$/.test(k)) continue;
      out[k] = v;
    }
    const hit = Number(o.cacheHitTokens) || 0;
    const outTok = Number(o.outputTokens) || 0;
    const prompt = Number(o.promptTokens) || (hit + (Number(o.cacheMissTokens) || 0));
    const miss = o.cacheMissTokens != null ? Number(o.cacheMissTokens) || 0 : Math.max(0, prompt - hit);
    out.cacheHitTokens = hit;
    out.cacheMissTokens = miss;
    out.inputTokens = hit + miss;
    out.promptTokens = prompt || hit + miss;
    out.outputTokens = outTok;
    out.costYuan = yuanOfCents(o.costCents);
    out.chargedYuan = yuanOfCents(o.chargedCents);
    out.shortfallYuan = yuanOfCents(o.shortfallCents);
    out.balanceYuan = yuanOfCents((Number(o.balanceCents) || 0) + (Number(o.subCents) || 0));
    return out;
  }

  /** 计费 + 写用量明细（上游成功才算）。 */
  async function settle(ctx, info) {
    const user = ctx.user;
    const cost = info.cost; // 元
    const rec = {
      id: "ru" + Date.now().toString(36) + crypto.randomBytes(3).toString("hex"),
      at: Date.now(),
      userId: user.id,
      username: user.username || "",
      kind: info.kind,
      model: info.model,
      upstreamModel: info.upstreamModel,
      endpoint: info.endpoint,
      images: info.kind === "image" ? (info.detail.images || 1) : 0,
      videoSeconds: info.kind === "video" ? (Number(info.detail.videoSeconds) || 0) : 0,
      resolution: info.kind === "video" ? String(info.detail.resolution || "") : "",
      taskId: info.kind === "video" ? String(info.detail.taskId || "") : "",
      /* 三项 token（需求 2）：输入命中 / 输入未命中 / 输出。
         promptTokens 与 inputTokens 是同一份总量的两个名字（promptTokens 供旧读法兼容）。 */
      cacheHitTokens: info.detail.cacheHitTokens || 0,
      cacheMissTokens: info.detail.cacheMissTokens || 0,
      inputTokens: (info.detail.cacheHitTokens || 0) + (info.detail.cacheMissTokens || 0),
      promptTokens: (info.detail.cacheHitTokens || 0) + (info.detail.cacheMissTokens || 0),
      outputTokens: info.detail.outputTokens || 0,
      peak: !!info.detail.peak,
      // 内部记录仍按「分」落库（口径不动），出接口由 usagePublic 换成元
      costCents: centsOfYuan(cost),
      chargedCents: 0,
      subCents: subCentsOf(user),
      balanceCents: Number(user.balanceCents) || 0,
      shortfallCents: 0,
      ms: info.ms,
      ip: ctx.clientIp || "",
    };
    try {
      const chargeOpt = {};
      if (info.capCents != null) chargeOpt.capCents = info.capCents;
      if (info.idempotencyKey) chargeOpt.idempotencyKey = info.idempotencyKey;
      const r = await chargeYuan(user.id, cost, info.note, {
        model: info.model,
        endpoint: info.endpoint,
        costYuan: round8(cost),
      }, Object.keys(chargeOpt).length ? chargeOpt : null);
      rec.chargedCents = centsOfYuan(r.chargedYuan);
      const afterCents = centsOfYuan(r.balanceYuan);
      rec.balanceCents = Math.floor(afterCents + 1e-9);
      rec.subCents = round8(afterCents - rec.balanceCents);
      rec.shortfallCents = centsOfYuan(r.shortfallYuan);
      /* 明细也留一句金额话（实扣 + 欠额）：管理台表格与客户端自查都能直接读，
         余额不足被夹紧时不会只看到一个「实扣 0」而不知欠了多少。 */
      const short = Number(r.shortfallYuan) || 0;
      rec.note = info.note + " · 实扣 " + yuanText(Number(r.chargedYuan) || 0) + " 元" + (short > 0 ? "（余额不足，欠 " + yuanText(short) + " 元未计）" : "");
      if (!r.ok) await saveDb();
      if (r.ok && (r.idempotent || !(rec.chargedCents > 0))) {
        rec.skipped = true;
        rec.idempotent = !!r.idempotent;
        return rec;
      }
    } catch (e) {
      // 扣费失败不改变「上游已成功」的事实：接口照常回，账留痕等人工核。
      console.error("[relay] 扣费异常：" + ((e && e.message) || e) + " userId=" + user.id);
      rec.chargeError = String((e && e.message) || e);
      await saveDb();
    }
    /* **扣完才落盘**：pushUsage 是「当场追加 + fsync」的（见上面的注释），
       先 push 再扣费会把 chargedCents / balanceCents / subCents 写成 0（盘上留一条
       「上游成功但实扣 0」的假记录，管理台与对账都会读错）。代价是「上游成功 + 进程
       在扣费前崩」的那一瞬不再有明细行 —— 钱包那两笔写库是原子的，真账不会错。 */
    pushUsage(rec);
    return rec;
  }

  /* ---------- 上游转发 ---------- */

  /** 上游请求：长超时 + 客户端断开不丢计费（图像上游「断了也计费」，所以继续等到上游回包）。 */
  async function callUpstream(ctx, up, path, init, timeoutMs) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new Error("upstream timeout")), timeoutMs || up.timeoutMs || 300000);
    let clientGone = false;
    // 挂在响应对象上（客户端中途断开时 res 的 close 才代表真断开；
    // req 的 close 在请求体读完/响应结束后也会发，拿来判「客户端跑了」会误伤流式输出）。
    const onClose = () => { clientGone = true; };
    ctx.res.on("close", onClose);
    try {
      const res = await fetch(stripSlash(up.base) + path, Object.assign({}, init, { signal: ctrl.signal }));
      return { res, clientGone: () => clientGone || ctx.res.destroyed };
    } finally {
      clearTimeout(timer);
      ctx.res.removeListener("close", onClose);
    }
  }

  /** 把上游响应（含状态码与主体）原样回给客户端。 */
  async function passthrough(ctx, up, res) {
    const buf = Buffer.from(await res.arrayBuffer());
    const ct = res.headers.get("content-type") || "application/json; charset=utf-8";
    const headers = Object.assign({ "Content-Type": ct, "Content-Length": buf.length, "Cache-Control": "no-store" }, corsHeaders());
    if (!ctx.res.headersSent && !ctx.res.destroyed) ctx.res.writeHead(res.status, headers);
    if (ctx.res.destroyed) return buf; // 客户端已断开：钱照扣（上游已计费），只是没人收结果
    ctx.res.end(buf);
    return buf;
  }

  /* ---------- 端点：模型清单 ---------- */
  function handleModels(res, user) {
    const created = 1700000000;
    return sendJson(res, 200, {
      object: "list",
      /* 价目随清单下发（客户端本地「中转按币」计价要用服务端真价，别再靠内置表猜）：
         文本 = cacheHit / cacheMiss / output（元每百万 token）+ peakMultiplier；
         图像 = perImageYuan（元/张）。yuanPrecision = 对外元的小数位（8 = 1e-8 元）。 */
      mtnode_yuan_precision: YUAN_PRECISION,
      mtnode_peaks: (cfg.peaks || []).slice(),
      mtnode_coin_yuan: COIN_YUAN,
      /* 一张图的最低门槛（元）：客户端拿它做「余额够不够出图」的前置判断，
         与 door 的判据同源（见 minImageYuan）。0 = 没有可用的图像模型，不用拦。 */
      mtnode_min_image_yuan: minImageYuan(),
      data: cfg.models
        .filter((m) => m.enabled !== false && modelAllowedForUser(m, user) && upstreamOf(m) && upstreamOf(m).enabled !== false)
        .map((m) => ({
          id: m.id,
          object: "model",
          created,
          owned_by: "mtnode-relay",
          mtnode_kind: m.upstream,
          mtnode_price: Object.assign({}, cfg.prices[m.id] || normPrice({}, m.upstream)),
        })),
    });
  }

  /* ---------- 端点：本账号用量自查 ---------- */
  function handleUsage(res, user) {
    const mine = usageList().filter((r) => r.userId === user.id);
    const spent = yuanOfCents(mine.reduce((s, r) => s + (Number(r.chargedCents) || 0), 0));
    const recent = mine.slice(-50).reverse().map(usagePublic);
    const totalCents = totalCentsOf(user);
    return sendJson(res, 200, {
      ok: true,
      user: { id: user.id, username: user.username || "", nickname: user.nickname || "" },
      balanceYuan: yuanOfCents(totalCents),
      totalYuan: yuanOfCents(totalCents),
      /* 金额精度随自查接口一起给：客户端据此按 8 位小数显示（旧服务端不给就按 4 位兜底）。 */
      yuanPrecision: YUAN_PRECISION,
      coinYuan: COIN_YUAN,
      calls: mine.length,
      spentYuan: spent,
      recent,
    });
  }

  /* ---------- 端点：文本 / 识图 ---------- */
  async function handleChat(ctx) {
    const raw = await readBody(ctx.req);
    let body = null;
    try {
      body = raw.length ? JSON.parse(raw.toString("utf8")) : null;
    } catch {
      return sendError(ctx.res, 400, "请求体不是合法 JSON", "invalid_json");
    }
    if (!body || typeof body !== "object") return sendError(ctx.res, 400, "请求体为空", "invalid_request");

    const model = String(body.model || "").trim();
    const hit = pickModel(ctx, model, "text");
    if (hit.error) return hit.error;
    const up = hit.up;
    if (!up.key) return notConfigured(ctx.res, hit.m, up);

    // 计费要 usage：流式请求自动给 DeepSeek 注入 include_usage（客户端已自带则尊重原值）。
    const stream = body.stream === true;
    const outBody = Object.assign({}, body, { model: hit.m.upstreamModel });
    if (stream) {
      const so = outBody.stream_options && typeof outBody.stream_options === "object" ? outBody.stream_options : {};
      outBody.stream_options = Object.assign({}, so, { include_usage: true });
    }

    const started = Date.now();
    let upres;
    try {
      upres = await callUpstream(ctx, up, "/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + up.key, Accept: stream ? "text/event-stream" : "application/json" },
        body: Buffer.from(JSON.stringify(outBody), "utf8"),
      }, up.timeoutMs);
    } catch (e) {
      return sendError(ctx.res, 502, "上游请求失败：" + ((e && e.message) || e), "upstream_error", "api_error");
    }
    const { res: ur, clientGone } = upres;
    if (!ur.ok) return passthrough(ctx, up, ur); // 上游失败：原样透传，不计费

    if (!stream) {
      const buf = Buffer.from(await ur.arrayBuffer());
      let j = null;
      try {
        j = JSON.parse(buf.toString("utf8"));
      } catch { /* 非 JSON 就照原样回，不扣费 */ }
      if (j && j.usage) {
        const cost = textCostYuan(cfg, hit.m.id, j.usage, started);
        if (cost) {
          await settle(ctx, {
            kind: "text", model: hit.m.id, upstreamModel: hit.m.upstreamModel, endpoint: "chat/completions",
            cost: cost.yuan, detail: cost.detail, ms: Date.now() - started,
            note: "中转扣费 · " + hit.m.id + " · " + tokenText(cost.detail) + " · 计费 " + yuanText(cost.yuan) + " 元",
          });
        }
      }
      const headers = Object.assign({ "Content-Type": ur.headers.get("content-type") || "application/json; charset=utf-8", "Content-Length": buf.length, "Cache-Control": "no-store" }, corsHeaders());
      if (ctx.res.destroyed) return undefined;
      if (!ctx.res.headersSent) ctx.res.writeHead(ur.status, headers);
      return ctx.res.end(buf);
    }

    // 流式：逐事件转发，顺手把「只有 usage 没有 choices」的收尾事件拿掉（客户端看到的流与直连一致）。
    if (!ctx.res.headersSent) {
      ctx.res.writeHead(200, Object.assign({
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      }, corsHeaders()));
    }
    const reader = ur.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    let usage = null;
    const eat = (evt) => {
      const m = /^data:\s*(\{[\s\S]*\})\s*$/m.exec(evt);
      if (m) {
        try {
          const j = JSON.parse(m[1]);
          if (j && j.usage && typeof j.usage === "object") usage = j.usage;
          if (j && j.usage && (!Array.isArray(j.choices) || j.choices.length === 0)) return ""; // 纯 usage 事件不下发
        } catch { /* 非 JSON 事件照发 */ }
      }
      return evt;
    };
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const evt = buf.slice(0, i + 2);
          buf = buf.slice(i + 2);
          const keep = eat(evt);
          if (keep && !clientGone()) ctx.res.write(keep);
        }
      }
      if (buf) {
        const keep = eat(buf);
        if (keep && !clientGone()) ctx.res.write(keep);
      }
    } catch (e) {
      if (!clientGone() && !ctx.res.writableEnded) ctx.res.write("data: " + JSON.stringify({ error: { message: "上游流中断：" + ((e && e.message) || e), type: "api_error" } }) + "\n\n");
    }
    if (!ctx.res.writableEnded) ctx.res.end();
    const cost = textCostYuan(cfg, hit.m.id, usage, started);
    if (cost) {
      await settle(ctx, {
        kind: "text", model: hit.m.id, upstreamModel: hit.m.upstreamModel, endpoint: "chat/completions",
        cost: cost.yuan, detail: cost.detail, ms: Date.now() - started,
        note: "中转扣费 · " + hit.m.id + " · " + tokenText(cost.detail) + " · 计费 " + yuanText(cost.yuan) + " 元",
      });
    } else {
      console.warn("[relay] 上游未回 usage，本次不扣费：model=" + hit.m.id + " user=" + (ctx.user.username || ctx.user.id));
    }
    return undefined;
  }

  /* ---------- 端点：图像（generations 走 JSON；edits 走 multipart；DashScope 图像上游自动转换协议） ---------- */
  async function handleImages(ctx, kind) {
    const raw = await readBody(ctx.req);
    const isEdit = kind === "edits";
    let model = "";
    let parsedJson = null;
    let parsedMp = null;
    if (isEdit) {
      const m = /name="model"\r?\n\r?\n([^\r\n]+)/.exec(raw.toString("latin1"));
      model = m ? m[1].trim() : "";
    } else {
      try {
        parsedJson = JSON.parse(raw.toString("utf8") || "{}") || {};
        model = String(parsedJson.model || "").trim();
      } catch {
        return sendError(ctx.res, 400, "请求体不是合法 JSON", "invalid_json");
      }
    }
    const hit = pickModel(ctx, model || (cfg.models.find((x) => x.upstream === "image" && x.enabled !== false) || {}).id || "", "image");
    if (hit.error) return hit.error;
    const up = hit.up;
    if (!up.key) return notConfigured(ctx.res, hit.m, up);

    const isDsImg = isDashscopeImageUpstream(up, hit.m);
    let dsPayload = null;
    let reserveOpts = {};
    if (isDsImg) {
      let prompt = "";
      let size = "";
      let reqN = 1;
      let background = "";
      let forceRgba = false;
      let consistentEdit = undefined;
      let promptExtend = true;
      let seed = undefined;
      const inputImgs = [];
      const pushImgStr = (s) => {
        const val = String(s || "").trim();
        if (val && inputImgs.length < 10) inputImgs.push(val);
      };
      if (isEdit) {
        parsedMp = parseMultipartFormData(raw, ctx.req.headers["content-type"]);
        const f = parsedMp.fields || {};
        prompt = String(Array.isArray(f.prompt) ? f.prompt[0] : (f.prompt || "")).trim();
        size = String(Array.isArray(f.size) ? f.size[0] : (f.size || "")).trim();
        reqN = Math.max(1, Math.min(4, Math.floor(Number(Array.isArray(f.n) ? f.n[0] : (f.n || f.count || 1)) || 1)));
        background = String(Array.isArray(f.background) ? f.background[0] : (f.background || "")).trim().toLowerCase();
        const fr = String(Array.isArray(f.force_rgba) ? f.force_rgba[0] : (f.force_rgba || "")).trim().toLowerCase();
        if (fr === "true" || fr === "1" || background === "transparent") forceRgba = true;
        const ce = String(Array.isArray(f.consistent_edit) ? f.consistent_edit[0] : (f.consistent_edit || "")).trim().toLowerCase();
        if (ce === "true" || ce === "1") consistentEdit = true;
        else if (ce === "false" || ce === "0") consistentEdit = false;
        const pe = String(Array.isArray(f.prompt_extend) ? f.prompt_extend[0] : (f.prompt_extend || "")).trim().toLowerCase();
        if (pe === "false" || pe === "0") promptExtend = false;
        const sd = Number(Array.isArray(f.seed) ? f.seed[0] : f.seed);
        if (Number.isFinite(sd) && sd >= 0) seed = Math.floor(sd);
        for (const fl of parsedMp.files || []) {
          if (/^image(\[\])?$/i.test(fl.name) && fl.buf && fl.buf.length && inputImgs.length < 10) {
            inputImgs.push("data:" + (fl.mime || "image/png") + ";base64," + fl.buf.toString("base64"));
          }
        }
        const imgField = f.image || f.images;
        if (typeof imgField === "string") pushImgStr(imgField);
        else if (Array.isArray(imgField)) imgField.forEach(pushImgStr);
      } else {
        const j = parsedJson || {};
        prompt = String(j.prompt || "").trim();
        size = String(j.size || "").trim();
        reqN = Math.max(1, Math.min(4, Math.floor(Number(j.n != null ? j.n : (j.count != null ? j.count : 1)) || 1)));
        background = String(j.background || "").trim().toLowerCase();
        if (j.force_rgba === true || background === "transparent") forceRgba = true;
        if (j.consistent_edit === true) consistentEdit = true;
        else if (j.consistent_edit === false) consistentEdit = false;
        if (j.prompt_extend === false) promptExtend = false;
        if (Number.isFinite(Number(j.seed)) && Number(j.seed) >= 0) seed = Math.floor(Number(j.seed));
        if (typeof j.image === "string") pushImgStr(j.image);
        else if (Array.isArray(j.image)) j.image.forEach(pushImgStr);
        if (Array.isArray(j.images)) j.images.forEach(pushImgStr);
      }
      if (!prompt) return sendError(ctx.res, 400, "缺少 prompt 参数", "invalid_request");
      const content = [];
      for (const imgVal of inputImgs) content.push({ image: imgVal });
      content.push({ text: prompt });
      const params = { prompt_extend: promptExtend };
      if (reqN > 1) params.n = reqN;
      if (size && size.toLowerCase() !== "auto") {
        const dsSize = size.replace(/[x×]/i, "*");
        if (/^\d{2,5}\*\d{2,5}$/.test(dsSize)) params.size = dsSize;
      }
      if (forceRgba) {
        params.force_rgba = true;
      } else if (inputImgs.length > 0 && consistentEdit !== false) {
        params.consistent_edit = consistentEdit === undefined ? true : consistentEdit;
      }
      if (seed !== undefined) params.seed = seed;
      dsPayload = {
        model: hit.m.upstreamModel,
        input: { messages: [{ role: "user", content }] },
        parameters: params,
      };
      reserveOpts = { size: size || params.size || "", inputImages: inputImgs.length };
    } else {
      const mPrice = cfg.prices[hit.m.id] || {};
      if (Number(mPrice.perImage2kYuan) > 0 || Number(mPrice.perInputImageYuan) > 0) {
        if (isEdit) {
          parsedMp = parseMultipartFormData(raw, ctx.req.headers["content-type"]);
          const f = parsedMp.fields || {};
          const szVal = String(Array.isArray(f.size) ? f.size[0] : (f.size || "")).trim();
          let inCnt = (parsedMp.files || []).filter((fl) => /^image(\[\])?$/i.test(fl.name) && fl.buf && fl.buf.length).length;
          const imgField = f.image || f.images;
          if (typeof imgField === "string" && imgField.trim()) inCnt++;
          else if (Array.isArray(imgField)) inCnt += imgField.filter(Boolean).length;
          reserveOpts = { size: szVal, inputImages: inCnt };
        } else if (parsedJson) {
          let inCnt = 0;
          if (typeof parsedJson.image === "string" && parsedJson.image.trim()) inCnt = 1;
          else if (Array.isArray(parsedJson.image)) inCnt = parsedJson.image.filter(Boolean).length;
          if (Array.isArray(parsedJson.images)) inCnt += parsedJson.images.filter(Boolean).length;
          reserveOpts = { size: String(parsedJson.size || "").trim(), inputImages: inCnt };
        }
      }
    }

    /* 余额门禁（图像）：按**本次应付额**原子预留，不足即 402 且不转上游 */
    const needYuan = imageReserveYuan(
      hit.m.id,
      isDsImg ? (Number(dsPayload.parameters && dsPayload.parameters.n) || 1) : imageCountOf(raw, isEdit),
      reserveOpts,
    );
    const hold = reserveImageCharge(ctx.user.id, centsOfYuan(needYuan));
    if (!hold.ok) {
      return sendError(
        ctx.res,
        402,
        imageShortMessage(ctx.user, needYuan),
        "insufficient_quota",
        "insufficient_quota",
      );
    }

    const started = Date.now();
    try {
      let upres;
      try {
        if (isDsImg) {
          upres = await callUpstream(ctx, up, "/services/aigc/multimodal-generation/generation", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: "Bearer " + up.key,
              Accept: "application/json",
            },
            body: Buffer.from(JSON.stringify(dsPayload), "utf8"),
          }, up.timeoutMs);
        } else {
          upres = await callUpstream(ctx, up, "/images/" + kind, {
            method: "POST",
            headers: {
              "Content-Type": ctx.req.headers["content-type"] || (isEdit ? "multipart/form-data" : "application/json"),
              Authorization: "Bearer " + up.key,
              Accept: "application/json",
            },
            body: raw,
          }, up.timeoutMs);
        }
      } catch (e) {
        return sendError(ctx.res, 502, "上游请求失败：" + ((e && e.message) || e), "upstream_error", "api_error");
      }
      const { res: ur } = upres;
      const buf = Buffer.from(await ur.arrayBuffer());
      if (isDsImg) {
        if (!ur.ok) {
          const headers = Object.assign({ "Content-Type": ur.headers.get("content-type") || "application/json; charset=utf-8", "Content-Length": buf.length, "Cache-Control": "no-store" }, corsHeaders());
          if (ctx.res.destroyed) return undefined;
          if (!ctx.res.headersSent) ctx.res.writeHead(ur.status, headers);
          return ctx.res.end(buf);
        }
        const rawJ = parseJsonLoose(buf.toString("utf8"), null);
        const outObj = rawJ && rawJ.output && typeof rawJ.output === "object" ? rawJ.output : {};
        const usageObj = rawJ && rawJ.usage && typeof rawJ.usage === "object" ? rawJ.usage : {};
        const imgUrls = [];
        const choices = Array.isArray(outObj.choices) ? outObj.choices : [];
        for (const ch of choices) {
          const parts = ch && ch.message && Array.isArray(ch.message.content) ? ch.message.content : [];
          for (const pt of parts) {
            if (pt && typeof pt.image === "string" && pt.image.trim()) imgUrls.push(pt.image.trim());
          }
        }
        if (!imgUrls.length && Array.isArray(outObj.results)) {
          for (const rr of outObj.results) {
            if (rr && typeof rr.url === "string" && rr.url.trim()) imgUrls.push(rr.url.trim());
          }
        }
        if (!imgUrls.length) {
          return sendError(ctx.res, 502, "上游未返回图像内容", "upstream_error", "api_error");
        }
        const dataItems = [];
        for (const u of imgUrls) {
          if (/^data:image\//i.test(u)) {
            const b64 = u.split(",")[1] || "";
            dataItems.push({ b64_json: b64 });
          } else {
            let b64 = "";
            try {
              const dl = await fetch(u);
              if (dl.ok) {
                const db = Buffer.from(await dl.arrayBuffer());
                if (db.length) b64 = db.toString("base64");
              }
            } catch { /* 拉取失败仍返回 url 给客户端兜底 */ }
            const row = { url: u };
            if (b64) row.b64_json = b64;
            dataItems.push(row);
          }
        }
        const costOpts = {
          size: reserveOpts.size,
          width: Number(usageObj.width) || 0,
          height: Number(usageObj.height) || 0,
          inputImages: reserveOpts.inputImages || 0,
        };
        const cost = imageCostYuan(cfg, hit.m.id, dataItems.length, costOpts);
        const tierLabel = cost.detail.tier ? (" · " + cost.detail.tier.toUpperCase()) : "";
        const inLabel = cost.detail.inputImages ? (" · 输入 " + cost.detail.inputImages + " 张") : "";
        await settle(ctx, {
          kind: "image", model: hit.m.id, upstreamModel: hit.m.upstreamModel, endpoint: "images/" + kind,
          cost: cost.yuan, detail: cost.detail, ms: Date.now() - started,
          capCents: hold.cents > 0 ? hold.cents : null,
          note: "中转扣费 · " + hit.m.id + tierLabel + " · 出图 " + cost.detail.images + " 张" + inLabel + " · 计费 " + yuanText(cost.yuan) + " 元",
        });
        return sendJson(ctx.res, 200, {
          created: Math.floor(Date.now() / 1000),
          model: hit.m.id,
          data: dataItems,
          usage: usageObj,
        });
      }
      if (ur.ok) {
        let images = 1;
        try {
          const j = JSON.parse(buf.toString("utf8"));
          if (j && Array.isArray(j.data) && j.data.length) images = j.data.length;
        } catch { /* 非 JSON：按 1 张计 */ }
        const cost = imageCostYuan(cfg, hit.m.id, images, reserveOpts);
        await settle(ctx, {
          kind: "image", model: hit.m.id, upstreamModel: hit.m.upstreamModel, endpoint: "images/" + kind,
          cost: cost.yuan, detail: cost.detail, ms: Date.now() - started,
          /* 本次扣除上限 = 预留额：在途的**其它**预留不该被这一次的结算吃掉。
             上游多出了几张（超出预留）或没配价目（预留 0）时差额按余额夹紧，
             差额记 shortfall，不把余额扣成负数。 */
          capCents: hold.cents > 0 ? hold.cents : null,
          note: "中转扣费 · " + hit.m.id + " · " + cost.detail.images + " 张 · 计费 " + yuanText(cost.yuan) + " 元",
        });
      }
      const headers = Object.assign({ "Content-Type": ur.headers.get("content-type") || "application/json; charset=utf-8", "Content-Length": buf.length, "Cache-Control": "no-store" }, corsHeaders());
      if (ctx.res.destroyed) return undefined;
      if (!ctx.res.headersSent) ctx.res.writeHead(ur.status, headers);
      return ctx.res.end(buf);
    } finally {
      /* 上游报错 / 非 2xx / 客户端断开 / 结算异常：一律释放预留（否则这笔钱会被永久占住） */
      releaseReserve(ctx.user.id, hold.id);
    }
  }

  /* ---------- 端点：视频临时媒体托管（供 APIYI /v1/videos 读取公网 URL） ---------- */
  const videoMediaDir = deps.dataDir ? path.join(String(deps.dataDir), "relay-video-media") : "";
  const mediaFiles = new Map(); // tok -> { tok, ext, filePath, contentType, size, expiresAt, userId }

  function sweepVideoMedia(atMs) {
    const t = Number(atMs) || Date.now();
    for (const [key, item] of mediaFiles) {
      if (item.expiresAt <= t) {
        mediaFiles.delete(key);
        try { if (item.filePath && fs.existsSync(item.filePath)) fs.unlinkSync(item.filePath); } catch {}
      }
    }
    if (videoMediaDir && fs.existsSync(videoMediaDir)) {
      try {
        for (const name of fs.readdirSync(videoMediaDir)) {
          const fp = path.join(videoMediaDir, name);
          try {
            const st = fs.statSync(fp);
            if (st.isFile() && t - st.mtimeMs > VIDEO_MEDIA_TTL_MS) fs.unlinkSync(fp);
          } catch {}
        }
      } catch {}
    }
  }
  sweepVideoMedia();
  const mediaSweepTimer = setInterval(() => sweepVideoMedia(), 10 * 60 * 1000);
  if (mediaSweepTimer.unref) mediaSweepTimer.unref();

  function videoPublicBaseUrl() {
    const b = stripSlash(deps && deps.publicBase);
    return b || "";
  }

  async function handleVideoMediaUpload(ctx) {
    const allowedVideoModels = (cfg.models || []).filter(
      (m) => m.upstream === "video" && m.enabled !== false && modelAllowedForUser(m, ctx.user),
    );
    if (!allowedVideoModels.length) {
      return sendError(ctx.res, 403, "视频中转功能当前仅面向内测账号开放", "model_access_denied", "permission_error");
    }
    const ext = videoMediaExtFrom(ctx.req.headers["x-media-ext"], ctx.req.headers["content-type"]);
    if (!ext || !VIDEO_MEDIA_MIME[ext]) {
      return sendError(ctx.res, 400, "不支持的媒体格式（仅支持 mp4 / mov / jpg / jpeg / png / webp / wav / mp3）", "invalid_media_type");
    }
    let raw;
    try {
      raw = await readBody(ctx.req, RELAY_FILES_MAX_BODY);
    } catch (e) {
      const tooBig = Number(e && e.status) === 413;
      return sendError(
        ctx.res,
        tooBig ? 413 : 400,
        tooBig
          ? "媒体文件太大：单次上传上限 " + Math.round(RELAY_FILES_MAX_BODY / 1024 / 1024) + "MB"
          : "读取上传媒体失败：" + ((e && e.message) || e),
        tooBig ? "file_too_large" : "invalid_request",
      );
    }
    if (!raw || !raw.length) {
      return sendError(ctx.res, 400, "上传媒体内容为空", "invalid_request");
    }
    const contentType = VIDEO_MEDIA_MIME[ext];
    const reqModelId = String(ctx.req.headers["x-media-model"] || "").trim();
    const targetModel = (reqModelId && allowedVideoModels.find((m) => m.id === reqModelId)) || allowedVideoModels[0];
    const targetUp = targetModel ? upstreamOf(targetModel) : null;
    if (targetUp && targetUp.key && isDashscopeVideoUpstream(targetUp)) {
      const upModel = String(targetModel.upstreamModel || targetModel.id || "happywan").trim();
      const policyUrl = stripSlash(targetUp.base) + "/uploads?action=getPolicy&model=" + encodeURIComponent(upModel);
      let polRes;
      try {
        polRes = await fetch(policyUrl, {
          method: "GET",
          headers: { Authorization: "Bearer " + targetUp.key, "Content-Type": "application/json" },
        });
      } catch (e) {
        return sendError(ctx.res, 502, "获取百炼 OSS 上传凭证失败：" + ((e && e.message) || e), "upstream_error", "api_error");
      }
      const polText = await polRes.text();
      const polJson = parseJsonLoose(polText, null);
      if (!polRes.ok || !polJson) {
        return sendError(ctx.res, 502, "获取百炼 OSS 上传凭证失败：HTTP " + polRes.status, "upstream_error", "api_error");
      }
      const d = polJson.data || polJson;
      if (!d || !d.upload_host || !d.upload_dir || !d.policy || !d.signature || !d.oss_access_key_id) {
        return sendError(ctx.res, 502, "百炼 OSS 上传凭证缺少必要字段", "upstream_error", "api_error");
      }
      const safeName = ("media_" + crypto.randomBytes(6).toString("hex") + "." + ext);
      const key = String(d.upload_dir).replace(/\/+$/, "") + "/" + Date.now() + "_" + safeName;
      const fd = new FormData();
      fd.append("OSSAccessKeyId", String(d.oss_access_key_id));
      fd.append("Signature", String(d.signature));
      fd.append("policy", String(d.policy));
      if (d.x_oss_object_acl != null) fd.append("x-oss-object-acl", String(d.x_oss_object_acl));
      if (d.x_oss_forbid_overwrite != null) fd.append("x-oss-forbid-overwrite", String(d.x_oss_forbid_overwrite));
      fd.append("key", key);
      fd.append("success_action_status", "200");
      fd.append("file", new Blob([raw], { type: contentType }), safeName);
      let ossRes;
      try {
        ossRes = await fetch(String(d.upload_host), { method: "POST", body: fd });
      } catch (e) {
        return sendError(ctx.res, 502, "上传媒体至百炼 OSS 失败：" + ((e && e.message) || e), "upstream_error", "api_error");
      }
      if (!ossRes.ok) {
        return sendError(ctx.res, 502, "上传媒体至百炼 OSS 失败：HTTP " + ossRes.status, "upstream_error", "api_error");
      }
      return sendJson(ctx.res, 200, {
        ok: true,
        url: "oss://" + key,
        expiresAt: Date.now() + VIDEO_MEDIA_TTL_MS,
        size: raw.length,
      });
    }
    if (!videoMediaDir) {
      return sendError(ctx.res, 503, "中转站未配置临时媒体存储目录（dataDir）", "relay_not_configured", "api_error");
    }
    const tok = crypto.randomBytes(24).toString("hex");
    const fileName = tok + "." + ext;
    fs.mkdirSync(videoMediaDir, { recursive: true });
    const filePath = path.join(videoMediaDir, fileName);
    fs.writeFileSync(filePath, raw);
    const expiresAt = Date.now() + VIDEO_MEDIA_TTL_MS;
    mediaFiles.set(fileName, { tok, ext, filePath, contentType, size: raw.length, expiresAt, userId: ctx.user.id });
    const base = videoPublicBaseUrl();
    return sendJson(ctx.res, 200, {
      ok: true,
      url: base + "/videos/media/" + fileName,
      expiresAt,
      size: raw.length,
    });
  }

  function handleVideoMediaGet(ctx, name) {
    const m = /^([a-f0-9]{48})\.(mp4|mov|jpg|jpeg|png|webp|wav|mp3)$/i.exec(String(name || ""));
    if (!m) return sendError(ctx.res, 404, "媒体文件不存在", "not_found");
    const fileName = m[1].toLowerCase() + "." + m[2].toLowerCase();
    const ext = m[2].toLowerCase();
    const t = Date.now();
    let item = mediaFiles.get(fileName);
    if (!item && videoMediaDir) {
      const fp = path.join(videoMediaDir, fileName);
      try {
        const st = fs.statSync(fp);
        if (st.isFile() && t - st.mtimeMs <= VIDEO_MEDIA_TTL_MS) {
          item = { tok: m[1].toLowerCase(), ext, filePath: fp, contentType: VIDEO_MEDIA_MIME[ext] || "application/octet-stream", size: st.size, expiresAt: st.mtimeMs + VIDEO_MEDIA_TTL_MS };
        }
      } catch {}
    }
    if (!item || item.expiresAt <= t || !fs.existsSync(item.filePath)) {
      mediaFiles.delete(fileName);
      return sendError(ctx.res, 404, "媒体文件不存在或已过期", "not_found");
    }
    let st;
    try {
      st = fs.statSync(item.filePath);
    } catch {
      return sendError(ctx.res, 404, "媒体文件不存在", "not_found");
    }
    const total = st.size;
    const baseHeaders = Object.assign({
      "Content-Type": item.contentType || "application/octet-stream",
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    }, corsHeaders());
    const range = String(ctx.req.headers.range || "");
    const rm = /^bytes=(\d*)-(\d*)$/i.exec(range);
    if (rm) {
      let start = rm[1] ? parseInt(rm[1], 10) : 0;
      let end = rm[2] ? parseInt(rm[2], 10) : total - 1;
      if (!rm[1] && rm[2]) {
        const tail = parseInt(rm[2], 10);
        start = Math.max(0, total - tail);
        end = total - 1;
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= total || end < start) {
        ctx.res.writeHead(416, Object.assign({ "Content-Range": "bytes */" + total }, baseHeaders));
        return ctx.res.end();
      }
      end = Math.min(end, total - 1);
      ctx.res.writeHead(206, Object.assign({
        "Content-Range": "bytes " + start + "-" + end + "/" + total,
        "Content-Length": end - start + 1,
      }, baseHeaders));
      return fs.createReadStream(item.filePath, { start, end }).pipe(ctx.res);
    }
    ctx.res.writeHead(200, Object.assign({ "Content-Length": total }, baseHeaders));
    return fs.createReadStream(item.filePath).pipe(ctx.res);
  }

  /* ---------- 端点：视频（APIYI HappyWan /v1/videos 兼容 + 持久化预扣结算 + 任务找回） ---------- */

  function sanitizeVideoPayload(body, upstreamModel, isDashscope) {
    const inp = body && body.input && typeof body.input === "object" ? body.input : {};
    const prm = body && body.parameters && typeof body.parameters === "object" ? body.parameters : {};
    const prompt = inp.prompt != null ? String(inp.prompt) : (body && body.prompt != null ? String(body.prompt) : "");
    if (prompt.length > 25000) {
      return { error: "prompt 长度不能超过 25000 个字符（当前 " + prompt.length + " 字符）" };
    }
    const rawMedia = Array.isArray(inp.media) ? inp.media : [];
    const media = [];
    let hasFrames = false;
    let hasRefs = false;
    let hasRefVideo = false;
    let hasOssMedia = false;
    for (const item of rawMedia) {
      if (!item || typeof item !== "object") continue;
      const t = String(item.type || "").trim();
      const u = String(item.url || "").trim();
      if (!t || !u) continue;
      if (u.startsWith("oss://")) hasOssMedia = true;
      if (t === "first_frame" || t === "last_frame") hasFrames = true;
      else if (t === "reference_image" || t === "reference_video" || t === "reference_audio") {
        hasRefs = true;
        if (t === "reference_video") hasRefVideo = true;
      } else {
        return { error: "不支持的素材类型：" + t };
      }
      media.push({ type: t, url: u });
    }
    if (hasFrames && hasRefs) {
      return { error: "first_frame / last_frame 不能与 reference_* 混用" };
    }
    if (!prompt.trim() && !media.length) {
      return { error: "prompt 与 media 至少需要提供一项" };
    }

    const outInput = {};
    if (prompt.trim()) outInput.prompt = prompt.trim();
    const negPrompt = inp.negative_prompt != null ? String(inp.negative_prompt).trim() : "";
    if (isDashscope && negPrompt) outInput.negative_prompt = negPrompt;
    if (media.length) outInput.media = media;

    const maxDur = /wan3\.0/i.test(String(upstreamModel || "")) ? 30 : 45;
    const rawTaskType = String(prm.reference_task_type || "auto").trim();
    const taskType = VALID_VIDEO_TASK_TYPES.has(rawTaskType) ? rawTaskType : "auto";
    const rawRes = String(prm.resolution || "1080P").trim().toUpperCase();
    const resolution = VALID_VIDEO_RES.has(rawRes) ? rawRes : "1080P";
    let ratio = String(prm.ratio || "adaptive").trim();
    if (!VALID_VIDEO_RATIO.has(ratio)) ratio = "adaptive";
    let duration = prm.duration != null ? Math.round(Number(prm.duration)) : -1;
    if (!Number.isFinite(duration) || (duration !== -1 && (duration < 2 || duration > maxDur))) {
      duration = duration > maxDur ? maxDur : -1;
    }
    if (taskType === "edit") {
      ratio = "adaptive";
      duration = -1;
    } else if (taskType === "extend") {
      ratio = "adaptive";
    }
    const fmt = String(prm.output_format || "mp4").trim().toLowerCase();
    const outputFormat = VALID_VIDEO_FORMATS.has(fmt) ? fmt : "mp4";

    const outParams = {
      reference_task_type: taskType,
      resolution,
      ratio,
      duration,
      audio: prm.audio !== false,
      return_last_frame: !!prm.return_last_frame,
      output_format: outputFormat,
      watermark: !!prm.watermark,
    };
    if (isDashscope) {
      const shotType = String(prm.shot_type || "").trim().toLowerCase();
      if (shotType === "single" || shotType === "multi") outParams.shot_type = shotType;
    }
    return {
      payload: { model: upstreamModel, input: outInput, parameters: outParams },
      resolution,
      duration,
      maxDur,
      hasRefVideo,
      hasOssMedia,
      promptHead: prompt.trim().slice(0, 120),
    };
  }

  const settlingVideoTasks = new Map();

  /** 幂等结算一条视频任务：failed 零扣费；completed 按实际输出秒数 + 参考视频秒数按鲸圆币 ceil 结算（上限 = 预扣 holdCents）。 */
  async function settleVideoTask(task, upstreamJson, clientIp) {
    if (!task || task.settled) return task;
    const tid = String(task.taskId || "");
    if (tid && settlingVideoTasks.has(tid)) {
      return await settlingVideoTasks.get(tid);
    }
    const run = (async () => {
      if (task.settled) return task;
      const j = upstreamJson && typeof upstreamJson === "object" ? upstreamJson : {};
      const st = String(j.status || "").trim().toLowerCase();
      task.updatedAt = Date.now();
      if (st === "queued" || st === "in_progress") {
        task.status = st;
        return task;
      }
      if (st === "failed" || st === "error" || st === "canceled" || st === "cancelled") {
        task.status = "failed";
        task.settled = true;
        task.holdCents = 0;
        task.chargedYuan = 0;
        task.errorMsg = String((j.error && (j.error.message || j.error)) || j.message || "failed");
        await saveDb();
        console.log("[relay][video] settled taskId=" + task.taskId + " status=failed sec=0 chargedYuan=0");
        return task;
      }
      if (st === "completed" || st === "succeeded") {
        const outSec = Number(j.seconds) > 0
          ? Number(j.seconds)
          : (Number(task.reqDuration) > 0 ? Number(task.reqDuration) : 5);
        const inSec = Number(j.input_seconds) > 0
          ? Number(j.input_seconds)
          : Math.max(0, Number(task.inputVideoSec) || 0);
        const billedSec = Math.round((outSec + inSec) * 100) / 100;

        // 若上游 Prime 自动降级为标准版，按实际 served_model 对应的标准版费率结算
        let effectiveModel = task.model;
        let rateInfo = {
          coinsPerSec: Number(task.rateCoinsPerSec) || ceilCoinsOfYuan(Number(task.ratePerSec) || 0),
          yuanPerSec: Number(task.ratePerSec) || 0,
        };
        const servedModel = String(j.served_model || "").trim().toLowerCase();
        if (servedModel && /-prime$/i.test(String(task.upstreamModel || "")) && !/-prime$/i.test(servedModel)) {
          const stdHit = (cfg.models || []).find(
            (m) => m && m.upstream === "video" && String(m.upstreamModel || m.id).toLowerCase() === servedModel,
          );
          if (stdHit) {
            effectiveModel = stdHit.id;
            rateInfo = videoRateInfo(cfg, stdHit.id, task.resolution);
          }
        }
        const billedCoins = rateInfo.coinsPerSec > 0
          ? Math.ceil(billedSec * rateInfo.coinsPerSec - 1e-9)
          : ceilCoinsOfYuan(billedSec * rateInfo.yuanPerSec);
        const costYuan = rateInfo.coinsPerSec > 0
          ? round8(billedCoins * COIN_YUAN)
          : round8(billedSec * rateInfo.yuanPerSec);
        const videoUrl = String(j.video_url || j.url || "");
        const lastFrameUrl = String(j.last_frame_url || "");
        const expiresAt = Number(j.expires_at) || 0;
        const capCents = Number(task.holdCents) > 0 ? Number(task.holdCents) : null;
        task.status = "completed";
        task.settled = true;
        task.actualSeconds = billedSec;
        task.videoUrl = videoUrl;
        task.lastFrameUrl = lastFrameUrl;
        task.expiresAt = expiresAt;
        task.holdCents = 0;

        const user = (db.users || []).find((u) => u.id === task.userId) || { id: task.userId, username: task.username || "" };
        const rec = await settle(
          { user, clientIp: clientIp || task.ip || "" },
          {
            kind: "video",
            model: effectiveModel,
            upstreamModel: servedModel || task.upstreamModel,
            endpoint: "videos",
            cost: costYuan,
            idempotencyKey: tid ? "relay_video:" + tid : "",
            detail: {
              videoSeconds: billedSec,
              outSeconds: outSec,
              inputVideoSec: inSec,
              resolution: task.resolution,
              ratePerSec: rateInfo.yuanPerSec,
              rateCoinsPerSec: rateInfo.coinsPerSec,
              billedCoins,
              taskId: task.taskId,
            },
            ms: Math.max(0, Date.now() - (Number(task.createdAt) || Date.now())),
            capCents,
            note: "中转扣费 · " + effectiveModel + " · " + task.resolution + " " + billedSec + "s · " + billedCoins + " 币（" + yuanText(costYuan, 2) + " 元）",
          },
        );
        task.chargedYuan = yuanOfCents(rec && rec.chargedCents);
        await saveDb();
        console.log("[relay][video] settled taskId=" + task.taskId + " status=completed sec=" + billedSec + " chargedYuan=" + task.chargedYuan);
        return task;
      }
      return task;
    })();
    if (tid) settlingVideoTasks.set(tid, run);
    try {
      return await run;
    } finally {
      if (tid) settlingVideoTasks.delete(tid);
    }
  }

  function videoUpstreamForTask(task) {
    const m = modelBy.get(task.model);
    if (m) {
      const up = upstreamOf(m);
      if (up && up.key) return up;
    }
    const list = cfg.upstreams || [];
    return (
      list.find((u) => u.id === task.upstreamId && u.key) ||
      list.find((u) => u.kind === "video" && u.enabled !== false && u.key) ||
      null
    );
  }

  async function pollOneVideoTask(task, timeoutMs) {
    if (!task || task.settled) return null;
    const up = videoUpstreamForTask(task);
    if (!up || !up.key) return null;
    const isDs = isDashscopeVideoUpstream(up);
    const pollPath = isDs
      ? "/tasks/" + encodeURIComponent(task.taskId)
      : "/videos/" + encodeURIComponent(task.taskId);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new Error("poll timeout")), timeoutMs || 15000);
    try {
      const res = await fetch(stripSlash(up.base) + pollPath, {
        method: "GET",
        headers: { Authorization: "Bearer " + up.key, Accept: "application/json" },
        signal: ctrl.signal,
      });
      if (!res.ok) return null;
      const raw = parseJsonLoose(await res.text(), null);
      if (!raw || typeof raw !== "object") return null;
      const norm = isDs ? normalizeDashscopeVideoResp(raw, task.model) : raw;
      await settleVideoTask(task, norm, task.ip || "");
      return norm;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  let videoPolling = false;
  const videoPollTimer = setInterval(async () => {
    if (videoPolling) return;
    videoPolling = true;
    try {
      const now = Date.now();
      const pending = videoTaskList().filter(
        (vt) =>
          vt &&
          !vt.settled &&
          (vt.status === "queued" || vt.status === "in_progress") &&
          now - (Number(vt.createdAt) || 0) <= VIDEO_HOLD_TTL_MS &&
          now - (Number(vt.updatedAt) || 0) >= 25000,
      );
      for (const vt of pending.slice(0, 5)) {
        await pollOneVideoTask(vt, 15000);
      }
      // 超过 60 分钟仍未终态：自动释放预扣，避免永远冻结用户余额
      let released = false;
      for (const vt of videoTaskList()) {
        if (
          vt &&
          !vt.settled &&
          (vt.status === "queued" || vt.status === "in_progress") &&
          now - (Number(vt.createdAt) || 0) > VIDEO_HOLD_TTL_MS
        ) {
          vt.holdCents = 0;
          vt.updatedAt = now;
          released = true;
        }
      }
      if (released) await saveDb();
    } catch {
    } finally {
      videoPolling = false;
    }
  }, 30000);
  if (videoPollTimer.unref) videoPollTimer.unref();

  async function handleVideoCreate(ctx) {
    let raw;
    try {
      raw = await readBody(ctx.req, RELAY_FILES_MAX_BODY);
    } catch (e) {
      const tooBig = Number(e && e.status) === 413;
      return sendError(
        ctx.res,
        tooBig ? 413 : 400,
        tooBig ? "请求体过大（上限 " + Math.round(RELAY_FILES_MAX_BODY / 1024 / 1024) + "MB）" : "读取请求体失败",
        tooBig ? "payload_too_large" : "invalid_request",
      );
    }
    let body = null;
    try {
      body = raw.length ? JSON.parse(raw.toString("utf8")) : null;
    } catch {
      return sendError(ctx.res, 400, "请求体不是合法 JSON", "invalid_json");
    }
    if (!body || typeof body !== "object") return sendError(ctx.res, 400, "请求体为空", "invalid_request");

    const model = String(body.model || "").trim();
    const hit = pickModel(ctx, model, "video");
    if (hit.error) return hit.error;
    const up = hit.up;
    if (!up.key) return notConfigured(ctx.res, hit.m, up);

    const metaIn = body._mtnode && typeof body._mtnode === "object" ? body._mtnode : {};
    const inputVideoSec = Math.max(0, Math.min(45, Number(metaIn.inputVideoSec) || 0));

    const isDs = isDashscopeVideoUpstream(up);
    const san = sanitizeVideoPayload(body, hit.m.upstreamModel, isDs);
    if (san.error) return sendError(ctx.res, 400, san.error, "invalid_request");

    const rateInfo = videoRateInfo(cfg, hit.m.id, san.resolution);
    const estOutSec = san.duration >= 2 && san.duration <= san.maxDur ? san.duration : san.maxDur;
    const estInSec = san.hasRefVideo ? (inputVideoSec > 0 ? Math.ceil(inputVideoSec) : san.maxDur) : 0;
    const holdCoins = rateInfo.coinsPerSec > 0
      ? Math.ceil((estOutSec + estInSec) * rateInfo.coinsPerSec - 1e-9)
      : ceilCoinsOfYuan((estOutSec + estInSec) * rateInfo.yuanPerSec);
    const holdYuan = rateInfo.coinsPerSec > 0
      ? round8(holdCoins * COIN_YUAN)
      : round8((estOutSec + estInSec) * rateInfo.yuanPerSec);
    const holdCents = centsOfYuan(holdYuan);

    const hold = reserveImageCharge(ctx.user.id, holdCents);
    if (!hold.ok) {
      const availYuan = yuanOfCents(liveCentsOf(ctx.user));
      const coinRate = COIN_YUAN > 0 ? COIN_YUAN : 0.02;
      const availCoins = Math.round(availYuan / coinRate);
      const durNote = san.duration === -1 ? "（duration=-1 按 " + san.maxDur + " 秒上限预扣，完成后按实际秒数退差）" : "";
      return sendError(
        ctx.res,
        402,
        "账号鲸圆币余额不足（可用 " + availCoins + " 币 / " + yuanText(availYuan, 4) +
          " 元，本次预扣需 " + holdCoins + " 币 / " + yuanText(holdYuan, 4) + " 元）" + durNote + "：请充值后再试",
        "insufficient_quota",
        "insufficient_quota",
      );
    }

    try {
      const createPath = isDs ? "/services/aigc/video-generation/video-synthesis" : "/videos";
      const reqHeaders = {
        "Content-Type": "application/json",
        Authorization: "Bearer " + up.key,
        Accept: "application/json",
      };
      if (isDs) {
        reqHeaders["X-DashScope-Async"] = "enable";
        if (san.hasOssMedia) reqHeaders["X-DashScope-OssResourceResolve"] = "enable";
      }
      let upres;
      try {
        upres = await callUpstream(ctx, up, createPath, {
          method: "POST",
          headers: reqHeaders,
          body: Buffer.from(JSON.stringify(san.payload), "utf8"),
        }, up.timeoutMs);
      } catch (e) {
        return sendError(ctx.res, 502, "上游请求失败：" + ((e && e.message) || e), "upstream_error", "api_error");
      }
      const { res: ur } = upres;
      const buf = Buffer.from(await ur.arrayBuffer());
      if (!ur.ok) {
        const ct = ur.headers.get("content-type") || "application/json; charset=utf-8";
        if (!ctx.res.headersSent && !ctx.res.destroyed) {
          ctx.res.writeHead(ur.status, Object.assign({ "Content-Type": ct, "Content-Length": buf.length, "Cache-Control": "no-store" }, corsHeaders()));
        }
        return ctx.res.destroyed ? undefined : ctx.res.end(buf);
      }
      const rawJ = parseJsonLoose(buf.toString("utf8"), null);
      const j = isDs && rawJ ? normalizeDashscopeVideoResp(rawJ, hit.m.id) : rawJ;
      const taskId = String((j && (j.id || j.task_id)) || "").trim();
      if (taskId) {
        const now = Date.now();
        pruneVideoTasks(now);
        videoTaskList().push({
          taskId,
          userId: ctx.user.id,
          username: ctx.user.username || "",
          model: hit.m.id,
          upstreamId: up.id,
          upstreamModel: hit.m.upstreamModel,
          resolution: san.resolution,
          reqDuration: san.duration,
          inputVideoSec,
          ratePerSec: rateInfo.yuanPerSec,
          rateCoinsPerSec: rateInfo.coinsPerSec,
          holdCents: hold.cents,
          status: String((j && j.status) || "queued").toLowerCase(),
          settled: false,
          videoUrl: "",
          lastFrameUrl: "",
          expiresAt: 0,
          actualSeconds: 0,
          chargedYuan: 0,
          errorMsg: "",
          promptHead: san.promptHead,
          ip: ctx.clientIp || "",
          createdAt: now,
          updatedAt: now,
        });
        await saveDb();
        console.log("[relay][video] submitted user=" + (ctx.user.username || ctx.user.id) + " model=" + hit.m.id + " res=" + san.resolution + " taskId=" + taskId);
      }
      const outObj = j && typeof j === "object" ? Object.assign({}, j) : { raw: buf.toString("utf8") };
      const fresh = (db.users || []).find((u) => u.id === ctx.user.id) || ctx.user;
      releaseReserve(ctx.user.id, hold.id);
      outObj.mtnode_balance_yuan = yuanOfCents(liveCentsOf(fresh));
      return sendJson(ctx.res, ur.status, outObj);
    } finally {
      releaseReserve(ctx.user.id, hold.id);
    }
  }

  async function handleVideoGet(ctx, taskId) {
    const id = decodeURIComponent(String(taskId || "")).trim();
    if (!id) return sendError(ctx.res, 400, "缺少任务 id", "invalid_request");
    const task = videoTaskList().find((x) => x && x.taskId === id);
    if (!task) return sendError(ctx.res, 404, "未找到该视频任务：" + id, "task_not_found");
    if (task.userId !== ctx.user.id) {
      return sendError(ctx.res, 403, "无权访问他人的视频任务", "forbidden", "permission_error");
    }
    const fresh = (db.users || []).find((u) => u.id === ctx.user.id) || ctx.user;
    const up = videoUpstreamForTask(task);
    if (!up || !up.key) {
      if (task.settled) {
        return sendJson(ctx.res, 200, {
          id: task.taskId,
          object: "video",
          model: task.model,
          status: task.status,
          video_url: task.videoUrl,
          url: task.videoUrl,
          last_frame_url: task.lastFrameUrl,
          expires_at: task.expiresAt,
          seconds: task.actualSeconds,
          error: task.errorMsg ? { message: task.errorMsg } : undefined,
          mtnode_balance_yuan: yuanOfCents(liveCentsOf(fresh)),
          mtnode_charged_yuan: task.chargedYuan || 0,
        });
      }
      return notConfigured(ctx.res, null, up);
    }

    const isDs = isDashscopeVideoUpstream(up);
    const pollPath = isDs
      ? "/tasks/" + encodeURIComponent(id)
      : "/videos/" + encodeURIComponent(id);
    let upres;
    try {
      upres = await callUpstream(ctx, up, pollPath, {
        method: "GET",
        headers: { Authorization: "Bearer " + up.key, Accept: "application/json" },
      }, 30000);
    } catch (e) {
      if (task.settled) {
        return sendJson(ctx.res, 200, {
          id: task.taskId,
          object: "video",
          model: task.model,
          status: task.status,
          video_url: task.videoUrl,
          url: task.videoUrl,
          last_frame_url: task.lastFrameUrl,
          expires_at: task.expiresAt,
          seconds: task.actualSeconds,
          error: task.errorMsg ? { message: task.errorMsg } : undefined,
          mtnode_balance_yuan: yuanOfCents(liveCentsOf(fresh)),
          mtnode_charged_yuan: task.chargedYuan || 0,
        });
      }
      return sendError(ctx.res, 502, "上游查询失败：" + ((e && e.message) || e), "upstream_error", "api_error");
    }
    const { res: ur } = upres;
    const buf = Buffer.from(await ur.arrayBuffer());
    if (!ur.ok) {
      const ct = ur.headers.get("content-type") || "application/json; charset=utf-8";
      if (!ctx.res.headersSent && !ctx.res.destroyed) {
        ctx.res.writeHead(ur.status, Object.assign({ "Content-Type": ct, "Content-Length": buf.length, "Cache-Control": "no-store" }, corsHeaders()));
      }
      return ctx.res.destroyed ? undefined : ctx.res.end(buf);
    }
    const rawJ = parseJsonLoose(buf.toString("utf8"), null) || {};
    const j = isDs ? normalizeDashscopeVideoResp(rawJ, task.model) : rawJ;
    if (!task.settled) await settleVideoTask(task, j, ctx.clientIp);
    const outObj = Object.assign({}, j, {
      mtnode_balance_yuan: yuanOfCents(liveCentsOf(fresh)),
      mtnode_charged_yuan: task.chargedYuan || 0,
    });
    return sendJson(ctx.res, 200, outObj);
  }

  async function handleVideoList(ctx) {
    const q = ctx && ctx.url && ctx.url.searchParams ? ctx.url.searchParams : null;
    const pageNo = Math.max(1, Math.round(Number(q && q.get("page_no")) || 1));
    const pageSize = Math.min(50, Math.max(1, Math.round(Number(q && q.get("page_size")) || 20)));
    const mine = videoTaskList()
      .filter((x) => x && x.userId === ctx.user.id)
      .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
    const total = mine.length;
    const totalPage = Math.max(1, Math.ceil(total / pageSize));
    const slice = mine.slice((pageNo - 1) * pageSize, pageNo * pageSize);

    // 顺手刷新本页最近 5 条未终态任务，让「断点续联」列表状态保持新鲜
    const toRefresh = slice.filter((t) => !t.settled && (t.status === "queued" || t.status === "in_progress")).slice(0, 5);
    await Promise.all(toRefresh.map((t) => pollOneVideoTask(t, 8000)));

    const rows = slice.map((t) => ({
      id: t.taskId,
      task_id: t.taskId,
      status: t.status,
      model: t.model,
      resolution: t.resolution,
      created_at: t.createdAt,
      gmt_create: t.createdAt,
      video_url: t.videoUrl || "",
      expires_at: t.expiresAt || 0,
      prompt_head: t.promptHead || "",
      charged_yuan: t.chargedYuan || 0,
      actual_seconds: t.actualSeconds || 0,
    }));
    return sendJson(ctx.res, 200, {
      ok: true,
      data: rows,
      tasks: rows,
      total,
      page_no: pageNo,
      page_size: pageSize,
      total_page: totalPage,
    });
  }

  /* ---------- 端点：文件（OpenAI Files 兼容：POST /files 上传、GET /files/{id} 取回） ----------
     为什么要有它：客户端把整份文件交给模型（对话附件 / 批量任务）时走的是 Files 接口，
     中转站不补这一层，用户就得自己去填一个能上传文件的 Key。
     口径：
       · 鉴权 / 余额门禁 / 限流 / 错误体 = 与对话路由完全一致（都在 handle 的公共段里做完）；
       · 转发 = **整包透传**（Content-Type 连 boundary 一起照抄、body 一个字节不改，
         与 /relay/v1/images/edits 同一写法），所以文件既不被解析也不落盘；
       · 用量记账 = 与对话路由同一口径：上游不回 usage 就**不扣费**，成功那次只记服务端日志
         （文件接口没有 token / 张数可计，硬写一条 0 元用量会把「文本调用数」统计带偏）；
       · 路由体的上限单独放宽到 100MiB（RELAY_FILES_MAX_BODY），其余端点仍旧 40MB。
     上游选择：文件本身不绑模型 → 缺省走文本通道那一路（与对话路由同一上游），
     需要时用 ?channel=image 或 ?model=<已上架模型 id> 指定；都不是就回 503，不猜。 */

  /** 文件路由走哪条上游（见上面的口径注释）；找不到可用上游时回 null。 */
  function filesUpstream(ctx) {
    const q = ctx && ctx.url && ctx.url.searchParams ? ctx.url.searchParams : null;
    const wantModel = String((q && q.get("model")) || "").trim();
    if (wantModel) {
      const m = modelBy.get(wantModel);
      const up = m && m.enabled !== false ? upstreamOf(m) : null;
      if (up && up.enabled !== false) return up;
    }
    const kind = String((q && q.get("channel")) || "").trim() === "image" ? "image" : "text";
    const m = (cfg.models || []).find((x) => x.upstream === kind && x.enabled !== false && upstreamOf(x) && upstreamOf(x).enabled !== false);
    return m ? upstreamOf(m) : null;
  }

  async function handleFiles(ctx, fileId) {
    const up = filesUpstream(ctx);
    if (!up) {
      return sendError(ctx.res, 503, "中转站没有可用的文件上游：请在管理台「中转服务」里绑定一个上游（缺省走文本通道）", "relay_not_configured", "api_error");
    }
    if (!up.key) return notConfigured(ctx.res, null, up);

    const started = Date.now();
    let raw = null;
    let upres;
    try {
      if (fileId) {
        // 取回 / 查单个文件：GET /files/{id}（id 原样进路径，不解析、不校验形状）
        upres = await callUpstream(ctx, up, "/files/" + encodeURIComponent(fileId), {
          method: "GET",
          headers: { Authorization: "Bearer " + up.key, Accept: String(ctx.req.headers["accept"] || "application/json") },
        }, up.timeoutMs);
      } else {
        /* multipart 整包读：上限 100MiB。超限时 readBody 回 413（报文自带「上限多少 / 收到多少」），
           这里换成本路由自己的文案，别把「减小应用包或截图数量」那句带给调文件接口的人。 */
        try {
          raw = await readBody(ctx.req, RELAY_FILES_MAX_BODY);
        } catch (e) {
          const tooBig = Number(e && e.status) === 413;
          return sendError(
            ctx.res,
            tooBig ? 413 : 400,
            tooBig
              ? "文件太大：单次上传上限 " + Math.round(RELAY_FILES_MAX_BODY / 1024 / 1024) + "MB（上游文件接口的文档上限），请压缩或切分后再传"
              : "读取上传内容失败：" + ((e && e.message) || e),
            tooBig ? "file_too_large" : "invalid_request",
            tooBig ? "invalid_request_error" : "api_error",
          );
        }
        if (!raw.length) return sendError(ctx.res, 400, "请求体为空：文件上传要用 multipart/form-data 带 file 字段", "invalid_request");
        upres = await callUpstream(ctx, up, "/files", {
          method: "POST",
          headers: {
            /* Content-Type 必须连 boundary 一起照抄，否则上游解不出 multipart */
            "Content-Type": ctx.req.headers["content-type"] || "multipart/form-data",
            Authorization: "Bearer " + up.key,
            Accept: "application/json",
          },
          body: raw,
        }, up.timeoutMs);
      }
    } catch (e) {
      return sendError(ctx.res, 502, "上游请求失败：" + ((e && e.message) || e), "upstream_error", "api_error");
    }

    const { res: ur } = upres;
    const buf = Buffer.from(await ur.arrayBuffer());
    if (ur.ok) {
      /* 不扣费（上游文件接口不回 usage）——与对话路由「无 usage 不扣只记日志」同一口径：
         成功那次只留一行服务端日志，不写用量明细（写进去会让「文本调用数」虚高）。 */
      console.log(
        "[relay] 文件" + (fileId ? "取回" : "上传") + "成功，按「无 usage 不扣费」口径只记日志："
          + "user=" + (ctx.user.username || ctx.user.id) + " upstream=" + up.id
          + (fileId ? " file=" + fileId : " bytes=" + (raw ? raw.length : 0)) + " ms=" + (Date.now() - started),
      );
    }
    const headers = Object.assign({ "Content-Type": ur.headers.get("content-type") || "application/json; charset=utf-8", "Content-Length": buf.length, "Cache-Control": "no-store" }, corsHeaders());
    if (ctx.res.destroyed) return undefined;
    if (!ctx.res.headersSent) ctx.res.writeHead(ur.status, headers);
    return ctx.res.end(buf);
  }

  /* ---------- 鉴权 / 门禁 / 白名单 ---------- */

  function pickModel(ctx, model, kind) {
    if (!model) return { error: sendError(ctx.res, 400, "缺少 model 参数", "invalid_request") };
    const m = modelBy.get(model);
    if (!m) return { error: sendError(ctx.res, 404, "中转站未开放该模型：" + model, "model_not_found") };
    if (m.enabled === false) return { error: sendError(ctx.res, 404, "中转站已下架该模型：" + model, "model_not_found") };
    if (!modelAllowedForUser(m, ctx.user)) {
      return { error: sendError(ctx.res, 403, "模型 " + model + " 当前仅面向内测账号开放", "model_access_denied", "permission_error") };
    }
    if (kind && m.upstream !== kind) {
      return { error: sendError(ctx.res, 400, "模型 " + model + " 属于「" + m.upstream + "」通道，端点不匹配", "invalid_request") };
    }
    if (!m.upstreamModel) return { error: sendError(ctx.res, 400, "模型 " + model + " 未配置上游名", "invalid_request") };
    const up = upstreamOf(m);
    if (!up) return { error: sendError(ctx.res, 503, "模型 " + model + " 绑定的上游不存在：" + (m.upstreamId || "（未绑定）") + "：请在管理台「中转服务」里绑定一个上游", "relay_not_configured", "api_error") };
    if (up.enabled === false) return { error: sendError(ctx.res, 503, "模型 " + model + " 绑定的上游已停用：" + up.id, "relay_not_configured", "api_error") };
    return { m, up };
  }

  /** 上游缺 Key / 地址：给出可执行的处置（管理台「中转服务」页），不回显任何 Key 材料。 */
  function notConfigured(res, m, up) {
    const label = up ? up.name + "（" + up.id + "）" : "（未绑定上游）";
    const tail = up && up.keyEnv ? "，或用服务器环境变量 " + up.keyEnv + " 兜底" : "";
    return sendError(res, 503, "中转站上游未配置完整（" + label + "）：请在管理台「中转服务」里补齐 Base URL 与 Key" + tail, "relay_not_configured", "api_error");
  }

  /** 唯一入口：server.mjs 在路由最前面把 /relay/v1/* 交给它。 */
  async function handle(ctx) {
    const { res, p, method, user, clientIp } = ctx;
    if (method === "OPTIONS") {
      res.writeHead(204, corsHeaders());
      return res.end();
    }
    /* 视频临时参考媒体 GET 必须公开（APIYI/百炼服务器拉取 reference_video 不带 MTNode Bearer）；
       安全性由 48 位十六进制随机 token + 2 小时自动过期保障。 */
    if (method === "GET" && p.startsWith("/relay/v1/videos/media/")) {
      return handleVideoMediaGet(ctx, p.slice("/relay/v1/videos/media/".length));
    }
    if (!user) {
      /* 两种情形分开说（旧文案把用户往「去提供商填 Key」推，而那张卡是只读的：
         客户端只会去「设置 · 提供商」里白找一圈，问题其实在登录态上）：
           · 请求里根本没带凭据 → 未登录；
           · 带了凭据但服务端不认（独立票过期 / 已换账号 / 老客户端拿登录 token 来打）
             → 凭据已失效，请重新登录一次领取新的中转 Key。
         前缀 MTNODE_RELAY_AUTH 是给客户端识别的标记（客户端据此清本机凭据并提示重登，
         见 main.js 的 relayAuthFailed / providerAuthKey）—— 客户端会把前缀从文案里去掉。 */
      const hasAuth = !!(ctx && ctx.req && ctx.req.headers && String(ctx.req.headers.authorization || "").trim());
      return sendError(
        res,
        401,
        hasAuth
          ? "MTNODE_RELAY_AUTH 中转 Key 已失效（有效期到了，或账号已更换）：请重新登录一次 MTNode 账号，客户端会自动领取新的中转 Key"
          : "MTNODE_RELAY_AUTH 未提供中转 Key：请先登录 MTNode 账号（客户端在「设置 · 提供商」里自动带凭据，无需手填）",
        "invalid_api_key",
        "authentication_error",
      );
    }

    const kind = p.startsWith("/relay/v1/images/") ? "image" : "account";

    /* 余额门禁（先于限流：钱不够的请求不该白占一次配额，也不该走到上游）。
       文本按 token 计费、调用前算不出应付额 → 维持「可用余额 > 0 才放行」；
       图像的费用调用前就知道 → 由 handleImages 按**本次应付额**原子预留后再转上游
       （这里的 > 0 只作粗筛，省掉一次注定 402 的解析）。
       「可用」一律扣掉在途预留（liveCentsOf）：并发时不会把已经许给别人的钱再许一次。 */
    const fresh = (db.users || []).find((u) => u.id === user.id) || user;
    const liveCents = liveCentsOf(fresh);
    /* 视频任务轮询 / 列表属于只读找回：即使预扣把可用余额压到 0，也必须放行以便结算与取回成片。 */
    const isVideoRead = method === "GET" && (p === "/relay/v1/videos" || p.startsWith("/relay/v1/videos/"));
    if (!isVideoRead && liveCents <= 0) {
      return sendError(res, 402, "账号余额不足（当前 " + yuanText(yuanOfCents(totalCentsOf(fresh)), 4) + " 元）：中转站只对余额 > 0 的账号开放", "insufficient_quota", "insufficient_quota");
    }

    // 限流：账号级（图像单独一档）+ 单 IP（命中即 429，OpenAI 兼容错误体）
    const gates = [
      take("acct:" + user.id, cfg.quota.accountPerMin),
      kind === "image" ? take("img:" + user.id, cfg.quota.imagePerMin) : { ok: true },
      take("ip:" + String(clientIp || "-"), cfg.quota.ipPerMin),
    ];
    const blocked = gates.find((g) => !g.ok);
    if (blocked) {
      res.writeHead(429, Object.assign({ "Content-Type": "application/json; charset=utf-8", "Retry-After": String(blocked.retryAfter || 1), "Cache-Control": "no-store" }, corsHeaders()));
      return res.end(JSON.stringify({ error: { message: "请求过于频繁，请 " + (blocked.retryAfter || 1) + " 秒后重试", type: "rate_limit_error", code: "rate_limit_exceeded", param: null } }));
    }
    gates.forEach(commit);

    if (method === "GET" && p === "/relay/v1/models") return handleModels(res, fresh);
    if (method === "GET" && p === "/relay/v1/usage") return handleUsage(res, fresh);
    if (method === "POST" && p === "/relay/v1/chat/completions") return handleChat(ctx);
    if (method === "POST" && p === "/relay/v1/images/generations") return handleImages(ctx, "generations");
    if (method === "POST" && p === "/relay/v1/images/edits") return handleImages(ctx, "edits");
    if (method === "POST" && p === "/relay/v1/videos/media") return handleVideoMediaUpload(ctx);
    if (method === "POST" && p === "/relay/v1/videos") return handleVideoCreate(ctx);
    if (method === "GET" && p === "/relay/v1/videos") return handleVideoList(ctx);
    if (method === "GET" && p.startsWith("/relay/v1/videos/")) return handleVideoGet(ctx, p.slice("/relay/v1/videos/".length));
    /* 文件（Files 兼容）：POST /relay/v1/files 上传（multipart 整包透传）、
       GET /relay/v1/files/{id} 取回 / 查状态。该路由体量上限放宽到 100MiB（RELAY_FILES_MAX_BODY）。 */
    if (method === "POST" && p === "/relay/v1/files") return handleFiles(ctx, "");
    if (method === "GET" && p.startsWith("/relay/v1/files/")) return handleFiles(ctx, p.slice("/relay/v1/files/".length));
    return sendError(res, 404, "中转站没有这个端点：" + p, "not_found");
  }

  /** 启动日志用：一眼看出上游凭据是否就位（不含任何 Key 材料）。 */
  function describe() {
    return {
      endpoints: ["/relay/v1/models", "/relay/v1/usage", "/relay/v1/chat/completions", "/relay/v1/images/generations", "/relay/v1/images/edits", "/relay/v1/videos", "/relay/v1/videos/{id}", "/relay/v1/videos/media", "/relay/v1/files", "/relay/v1/files/{id}"],
      upstreams: (cfg.upstreams || []).map((u) => ({
        id: u.id,
        label: u.name,
        kind: u.kind,
        base: u.base,
        configured: !!u.key,
        keyFrom: u.keyFrom,
        keyEnv: u.keyEnv,
        enabled: u.enabled !== false,
      })),
      models: cfg.models.filter((m) => m.enabled !== false).map((m) => m.id),
      quota: cfg.quota,
      configFile: cfg.configFile,
      configSource: cfg.source,
      auditRecords: auditArr().length,
      usageRecords: usageList().length,
    };
  }

  /* ---------- 管理台：调用流水的筛选与统计（**只读**：不碰计费 / 扣费 / 写入 / 保留策略） ----------
     为什么要在服务端聚合：relayUsage 全局只留最近 USAGE_KEEP 条、管理台一次最多取 USAGE_QUERY_MAX 条，
     前端按 500 条明细自己加出来的「今日 / 近 7 天」会在忙时偏小 —— 统计口径必须在全量记录上算。
     未计费口径：明细里**实扣为 0** 的那几次（余额不足被夹紧 / 零费用）。
     上游没回 usage 的调用**不写用量记录**（只进服务端日志），所以统计里没有它们，界面要写明这一点。
     时间窗口按**服务器本地时区**的自然日（与「换 Key 每日 5 次」同一口径）。 */

  const USAGE_QUERY_MAX = 1000;

  /** 一组用量记录 → 统计口径（内部字段是分，出接口一律换成元；
   *  token 三项分别合计：输入缓存命中 / 输入缓存未命中 / 输出，promptTokens 是前两项之和）。
   *  旧记录没有 cacheMissTokens 字段 → 按 `promptTokens − cacheHitTokens` 推算（不标旧记录）。 */
  function usageAgg(rows) {
    let promptTokens = 0;
    let cacheHitTokens = 0;
    let cacheMissTokens = 0;
    let outputTokens = 0;
    let images = 0;
    let videoSeconds = 0;
    let chargedCents = 0;
    let costCents = 0;
    let shortfallCents = 0;
    let unbilled = 0;
    let textCalls = 0;
    let imageCalls = 0;
    let videoCalls = 0;
    for (const r of rows) {
      const hit = Number(r.cacheHitTokens) || 0;
      const prompt = Number(r.promptTokens) || 0;
      const miss = r.cacheMissTokens != null ? Number(r.cacheMissTokens) || 0 : Math.max(0, prompt - hit);
      cacheHitTokens += hit;
      cacheMissTokens += miss;
      promptTokens += prompt || hit + miss;
      outputTokens += Number(r.outputTokens) || 0;
      images += Number(r.images) || 0;
      videoSeconds += Number(r.videoSeconds) || 0;
      chargedCents += Number(r.chargedCents) || 0;
      costCents += Number(r.costCents) || 0;
      shortfallCents += Number(r.shortfallCents) || 0;
      if (r.kind === "image") imageCalls += 1;
      else if (r.kind === "video") videoCalls += 1;
      else textCalls += 1;
      if (!(Number(r.chargedCents) > 0)) unbilled += 1;
    }
    return {
      calls: rows.length,
      textCalls,
      imageCalls,
      videoCalls,
      /* promptTokens = 命中 + 未命中（旧字段名保留，客户端与管理台老读法都能用） */
      promptTokens: promptTokens || cacheHitTokens + cacheMissTokens,
      inputTokens: cacheHitTokens + cacheMissTokens,
      cacheHitTokens,
      cacheMissTokens,
      outputTokens,
      images,
      videoSeconds: Math.round(videoSeconds * 100) / 100,
      unbilled,
      chargedYuan: yuanOfCents(chargedCents),
      costYuan: yuanOfCents(costCents),
      shortfallYuan: yuanOfCents(shortfallCents),
    };
  }

  /** 三档统计窗口（全站口径）：key → [标签, 往前几天]。 */
  const USAGE_WINDOWS = [["today", "今日", 0], ["7d", "近 7 天", 6], ["30d", "近 30 天", 29]];

  /** 某档窗口的起点（本地自然日 00:00，往前 N 天）。 */
  function windowFrom(key) {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    const hit = USAGE_WINDOWS.find((w) => w[0] === key);
    return hit ? d.getTime() - hit[2] * 86400000 : 0;
  }

  /**
   * 管理台调用流水：筛选 + 明细 + 统计一次给全（只读）。
   * @param {{window?:string,from?:string|number,to?:string|number,model?:string,userId?:string,kind?:string,limit?:string|number}} q
   * @returns {{ok:true,window:string,from:number,to:number,limit:number,matched:number,
   *            scope:object,windows:object[],models:string[],items:object[]}}
   *   · items     = 命中记录里**最近 limit 条**（倒序，元口径）
   *   · scope     = 本次筛选口径的合计（列表上方那行「本次筛选合计」）
   *   · windows   = 今日 / 近 7 天 / 近 30 天的**全站**合计（卡片口径，不受筛选影响）
   *   · models    = 明细里出现过的模型 id（界面下拉的候选，与当前上架清单合并）
   */
  function usageQuery(q) {
    const src = usageList();
    const o = q && typeof q === "object" ? q : {};
    const from = Number(o.from) > 0 ? Number(o.from) : windowFrom(String(o.window || ""));
    const to = Number(o.to) > 0 ? Number(o.to) : Date.now();
    const model = String(o.model || "");
    const user = String(o.userId || "");
    const kind = String(o.kind || "");
    const limit = Math.max(1, Math.min(USAGE_QUERY_MAX, Math.floor(Number(o.limit) || 200)));
    const hit = src.filter((r) => {
      const at = Number(r.at) || 0;
      if (at < from || at > to) return false;
      if (model && r.model !== model) return false;
      if (kind && r.kind !== kind) return false;
      // 账号筛选用精确匹配：账号 ID 或用户名（不做子串匹配，避免同名账号串账）
      if (user && r.userId !== user && r.username !== user) return false;
      return true;
    });
    return {
      ok: true,
      window: String(o.window || ""),
      from,
      to,
      limit,
      /* 金额精度随查询一起给管理台：表格按它显示 8 位小数（旧服务端不给就按 8 位兜底）。 */
      yuanPrecision: YUAN_PRECISION,
      coinYuan: COIN_YUAN,
      matched: hit.length,
      scope: usageAgg(hit),
      windows: USAGE_WINDOWS.map(([key, label]) => {
        const wf = windowFrom(key);
        return Object.assign({ key, label, from: wf }, usageAgg(src.filter((r) => (Number(r.at) || 0) >= wf)));
      }),
      models: Array.from(new Set(src.map((r) => r.model).filter(Boolean))).sort(),
      items: hit.slice(-limit).reverse().map((r) => {
        const pub = usagePublic(r);
        /* 管理台账号列统一「昵称 + 账号ID」：用量记录写的时候只留了用户名，
           这里按 userId 回查当前昵称补给界面（账号已删则不给，界面回落成账号ID）。 */
        const u = (db.users || []).find((x) => x.id === r.userId);
        pub.nickname = (u && u.nickname) || "";
        return pub;
      }),
    };
  }

  /** 管理台挂进来的那组接口（server.mjs 的 /api/admin/relay/* 与 /api/relay/me 直调）。 */
  const adminApi = {
    describe: describeAdmin,
    save: adminSaveConfig,
    listUpstreamModels: adminListUpstreamModels,
    issueTestKey: issueTestKey,
    userModels: userModels,
    userCatalogModels: userCatalogModels,
    /* 峰谷判据的两半：客户端本地对账要用与云端**完全相同**的公式（见 textCostYuan），
       所以把「节假日豁免日期」与「鲸圆币汇率」也随快照一起给出去（只读、不含凭据）。
       yuanPrecision = 对外元的小数位（8 = 1e-8 元）：客户端按它决定显示精度，
       旧服务端不给这个字段时客户端按 4 位兜底（见 renderer/app-relay.js 的精度自适应）。 */
    peaks: () => (cfg.peaks || []).slice(),
    coinYuan: () => COIN_YUAN,
    yuanPrecision: () => YUAN_PRECISION,
    /* 一张图的最低门槛（元）：/api/relay/me 随快照下发给客户端做「余额够不够出图」的预判。 */
    minImageYuan: minImageYuan,
    audit: (limit) =>
      auditArr()
        .slice(-Math.max(1, Math.min(500, Math.floor(Number(limit) || 100))))
        .reverse()
        .map((r) => {
          /* 管理台「管理员」列统一「昵称 + 账号ID」：记录里只有用户名，按 userId 回查当前昵称。 */
          const u = (db.users || []).find((x) => x.id === r.userId);
          return Object.assign({}, r, { nickname: (u && u.nickname) || "" });
        }),
    usage: (limit) => usageList().slice(-Math.max(1, Math.min(500, Math.floor(Number(limit) || 100)))).reverse().map(usagePublic),
    /* 调用流水的筛选 + 统计（只读，见上面 usageQuery 的口径注释）。 */
    usageQuery: usageQuery,
    baseUrl: () => String((deps && deps.publicBase) || "").replace(/\/+$/, ""),
    reload: reload,
  };

  return { handle, describe, admin: adminApi, reload, config: cfg };
}

export default { createRelay };