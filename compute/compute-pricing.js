"use strict";
/**
 * MTNode 算力共享 — 服务目录、参数附加费与多规则白名单「最低价优先」计价引擎（纯 Node，零依赖）。
 *
 * 契约真源：docs/compute-sharing/three-tab-market-ux.md
 * 汇率口径：1 鲸圆币 = ¥0.02 = 2 分（与 renderer/app-whalecoin.js / store-saas/wallet.mjs 完全同源）。
 * 规则冲突口径（已拍板）：同一用户命中多条规则时，自动取本次任务总价最低的一条；同账号自有设备永远 0 币优先。
 */

const YUAN_PER_COIN = 0.02;
const CENTS_PER_COIN = 2;

/* 云端中转流量计费口径（P2P 打洞失败降级走服务器中转时按往来总流量计费）：
   阿里云中国内地 ECS 按流量出网基准成本 ¥0.80 / GB（1024 MiB）→ 每 10 MiB 成本 ¥0.0078125；
   成本 × 110% = ¥0.00859375 / 10 MiB ≈ 0.4297 鲸圆币 → 向上取整至 1 分（¥0.01 = 0.5 鲸圆币 / 10 MB）。 */
const RELAY_UNIT_MB = 10;
const RELAY_UNIT_BYTES = RELAY_UNIT_MB * 1024 * 1024;
const RELAY_CENTS_PER_10MB = 1;
const RELAY_COINS_PER_10MB = RELAY_CENTS_PER_10MB / CENTS_PER_COIN; // 0.5 鲸圆币 / 10 MB

function calculateRelayFee(totalBytes) {
  const bytes = Math.max(0, Math.floor(Number(totalBytes) || 0));
  if (bytes <= 0) {
    return {
      totalBytes: 0,
      totalMb: 0,
      unitMb: RELAY_UNIT_MB,
      units10Mb: 0,
      cents: 0,
      coins: 0,
      yuan: 0,
    };
  }
  const units10Mb = Math.ceil(bytes / RELAY_UNIT_BYTES);
  const cents = units10Mb * RELAY_CENTS_PER_10MB;
  const coins = round4(units10Mb * RELAY_COINS_PER_10MB);
  const yuan = round8(cents / 100);
  const totalMb = Math.round((bytes / (1024 * 1024)) * 100) / 100;
  return {
    totalBytes: bytes,
    totalMb,
    unitMb: RELAY_UNIT_MB,
    units10Mb,
    cents,
    coins,
    yuan,
  };
}

const round2 = (n) => Math.round(Number(n) * 100) / 100;
const round4 = (n) => Math.round(Number(n) * 1e4) / 1e4;
const round8 = (n) => Math.round(Number(n) * 1e8) / 1e8;

function clampCoins(v, fallback = 0) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return round2(Math.min(10000, Math.max(0, n)));
}

function clampPct(v, fallback = 0) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return round2(Math.min(1000, Math.max(0, n)));
}

/** 全量 8 款支持算力共享的画布本地模型服务目录（单一真源 · 标准 1h=¥5=250 币参考标定）。 */
const SERVICE_CATALOG = Object.freeze([
  {
    modelId: "minimax-h3",
    nodeKind: "video_gen",
    category: "video",
    label: "MiniMax-H3 视频生成",
    shortLabel: "H3 视频",
    unitLabel: "秒",
    unitPriceLabel: "币/秒",
    minFreeVramGb: 18,
    defaultBaseCoins: 1.15,
    defaultMaxRentCoins: 3.5,
    addons: [
      { key: "res720p", label: "720p 标准档（限 ≤10s / 无参考视频）", mode: "pct_base", unitText: "%", defaultCoins: 145 },
      { key: "res1080p", label: "1080p 原生高清（需提供方授权 · 限 ≤8s / 无参考视频）", mode: "pct_base", unitText: "%", defaultCoins: 650 },
      { key: "refImage", label: "含参考图 / 首尾帧", mode: "per_job", unitText: "币/次", defaultCoins: 0.18 },
      { key: "refVideo", label: "含参考视频 / 衔接视频（限 480p）", mode: "per_job", unitText: "币/次", defaultCoins: 6.1 },
      { key: "refAudio", label: "含参考音频", mode: "per_job", unitText: "币/次", defaultCoins: 0.05 },
      { key: "highSteps", label: "高步数（>20步，限 480p）", mode: "per_job", unitText: "币/次", defaultCoins: 0.98 },
    ],
  },
  {
    modelId: "qwen-image-local",
    nodeKind: "qwenimage_gen",
    category: "image",
    label: "Qwen Image 2.1 出图",
    shortLabel: "Qwen 2.1",
    unitLabel: "张",
    unitPriceLabel: "币/张",
    minFreeVramGb: 12,
    defaultBaseCoins: 1.76,
    defaultMaxRentCoins: 16.0,
    addons: [
      { key: "tier2k", label: "2K 原生高清档", mode: "per_unit", unitText: "币/张", defaultCoins: 1.75 },
      { key: "int8", label: "INT8 40步（相对 Turbo 8步）", mode: "per_unit", unitText: "币/张", defaultCoins: 2.16 },
      { key: "refImages", label: "多参考图编辑", mode: "per_job", unitText: "币/次", defaultCoins: 0.7 },
      { key: "maskInpaint", label: "蒙版局部重绘", mode: "per_job", unitText: "币/次", defaultCoins: 0.07 },
    ],
  },
  {
    modelId: "flux3-klein-local",
    nodeKind: "flux3klein_gen",
    category: "image",
    label: "FLUX 3 Image Klein 出图",
    shortLabel: "FLUX 3 Klein",
    unitLabel: "张",
    unitPriceLabel: "币/张",
    minFreeVramGb: 14,
    defaultBaseCoins: 1.72,
    defaultMaxRentCoins: 6.0,
    addons: [
      { key: "tier2k", label: "高清画幅（>1.5MP，最高 2.1MP）", mode: "per_unit", unitText: "币/张", defaultCoins: 1.75 },
      { key: "bf16", label: "BF16 全精度档（≤1.35MP）", mode: "per_unit", unitText: "币/张", defaultCoins: 0.15 },
      { key: "refImages", label: "多参考图编辑", mode: "per_job", unitText: "币/次", defaultCoins: 1.68 },
      { key: "maskInpaint", label: "蒙版局部重绘", mode: "per_job", unitText: "币/次", defaultCoins: 0.05 },
    ],
  },
  {
    modelId: "breeze-tts-local",
    nodeKind: "breeze_gen",
    category: "speech",
    label: "Breeze TTS 2 语音合成",
    shortLabel: "Breeze 语音",
    unitLabel: "千字",
    unitPriceLabel: "币/千字",
    minFreeVramGb: 12,
    defaultBaseCoins: 33.33,
    defaultMaxRentCoins: 65.0,
    addons: [
      { key: "voiceClone", label: "自定义参考音色克隆", mode: "per_job", unitText: "币/次", defaultCoins: 0.25 },
    ],
  },
  {
    modelId: "yue2-local",
    nodeKind: "yue_gen",
    category: "music",
    label: "YuE2 音乐生成",
    shortLabel: "YuE2 音乐",
    unitLabel: "分钟",
    unitPriceLabel: "币/分钟",
    minFreeVramGb: 12,
    defaultBaseCoins: 2.0,
    defaultMaxRentCoins: 5.0,
    addons: [
      { key: "cotFull", label: "完整思维链（full CoT）", mode: "per_job", unitText: "币/次", defaultCoins: 0.1 },
      { key: "abcMelody", label: "ABC 乐谱旋律引导", mode: "per_job", unitText: "币/次", defaultCoins: 0.18 },
    ],
  },
  {
    modelId: "infinitetalk-local",
    nodeKind: "infinitetalk_gen",
    category: "video",
    label: "InfiniteTalk 数字人",
    shortLabel: "InfiniteTalk",
    unitLabel: "秒",
    unitPriceLabel: "币/秒",
    minFreeVramGb: 18,
    defaultBaseCoins: 1.78,
    defaultMaxRentCoins: 4.0,
    addons: [
      { key: "v2vMode", label: "视频口型替换（V2V）", mode: "per_unit", unitText: "币/秒", defaultCoins: 0.03 },
    ],
  },
  {
    modelId: "soulxflashhead-local",
    nodeKind: "soulxflashhead_gen",
    category: "video",
    label: "SoulX-FlashHead 实时数字人",
    shortLabel: "SoulX 数字人",
    unitLabel: "秒",
    unitPriceLabel: "币/秒",
    minFreeVramGb: 10,
    defaultBaseCoins: 0.05,
    defaultMaxRentCoins: 0.5,
    addons: [
      { key: "highSteps", label: "高步数精绘（>4步）", mode: "per_job", unitText: "币/次", defaultCoins: 0.05 },
    ],
  },
  {
    modelId: "moss-music",
    nodeKind: "moss_music",
    category: "music",
    label: "MOSS-Music 8B 音乐理解",
    shortLabel: "MOSS 理解",
    unitLabel: "次",
    unitPriceLabel: "币/次",
    minFreeVramGb: 12,
    defaultBaseCoins: 0.7,
    defaultMaxRentCoins: 4.0,
    addons: [
      { key: "int8", label: "INT8 高精度档", mode: "per_job", unitText: "币/次", defaultCoins: 0.85 },
      { key: "longAudio", label: "长音频分块精析", mode: "per_job", unitText: "币/次", defaultCoins: 1.1 },
    ],
  },
  {
    modelId: "video-upscale-local",
    nodeKind: "video_upscale",
    category: "video",
    label: "视频超分（Real-ESRGAN）",
    shortLabel: "视频超分",
    unitLabel: "秒",
    unitPriceLabel: "币/秒",
    minFreeVramGb: 12,
    defaultBaseCoins: 0.25,
    defaultMaxRentCoins: 2.0,
    addons: [
      { key: "scale4x", label: "4× 超分 / 4K 高清输出", mode: "pct_base", unitText: "%", defaultCoins: 120 },
      { key: "highResInput", label: "高清源视频（>720p）", mode: "pct_base", unitText: "%", defaultCoins: 80 },
    ],
  },
  {
    modelId: "video-interp-local",
    nodeKind: "video_interp",
    category: "video",
    label: "视频补帧（RIFE）",
    shortLabel: "视频补帧",
    unitLabel: "秒",
    unitPriceLabel: "币/秒",
    minFreeVramGb: 12,
    defaultBaseCoins: 0.12,
    defaultMaxRentCoins: 1.5,
    addons: [
      { key: "mult4x", label: "4× 高倍补帧（>2×）", mode: "pct_base", unitText: "%", defaultCoins: 150 },
      { key: "highResInput", label: "高清源视频（>720p）", mode: "pct_base", unitText: "%", defaultCoins: 80 },
    ],
  },
  {
    modelId: "krea2-local",
    nodeKind: "krea2_gen",
    category: "image",
    label: "Krea 2 图像生成",
    shortLabel: "Krea 2",
    unitLabel: "张",
    unitPriceLabel: "币/张",
    minFreeVramGb: 14,
    defaultBaseCoins: 1.65,
    defaultMaxRentCoins: 12.0,
    addons: [
      { key: "hires", label: "二阶段 Hires 高清精修", mode: "per_unit", unitText: "币/张", defaultCoins: 1.45 },
      { key: "raw", label: "RAW 40步无蒸馏精绘", mode: "per_unit", unitText: "币/张", defaultCoins: 2.35 },
      { key: "styleRef", label: "风格 / 角色参考引导", mode: "per_job", unitText: "币/次", defaultCoins: 0.65 },
      { key: "loras", label: "多 LoRA 组合堆叠", mode: "per_job", unitText: "币/次", defaultCoins: 0.35 },
      { key: "maskInpaint", label: "蒙版局部重绘", mode: "per_job", unitText: "币/次", defaultCoins: 0.06 },
    ],
  },
  {
    modelId: "moss-image-local",
    nodeKind: "mossimage_gen",
    category: "image",
    label: "MOSS Image 图像生成",
    shortLabel: "MOSS Image",
    unitLabel: "张",
    unitPriceLabel: "币/张",
    minFreeVramGb: 12,
    defaultBaseCoins: 1.55,
    defaultMaxRentCoins: 12.0,
    addons: [
      { key: "hires", label: "二阶段 Hires+TSR 高清精修", mode: "per_unit", unitText: "币/张", defaultCoins: 1.35 },
      { key: "proTsr", label: "Pro-TSR 电影光影排版", mode: "per_unit", unitText: "币/张", defaultCoins: 0.95 },
      { key: "edit", label: "多图指令编辑（Edit r64）", mode: "per_job", unitText: "币/次", defaultCoins: 0.55 },
      { key: "loras", label: "多 LoRA 组合堆叠", mode: "per_job", unitText: "币/次", defaultCoins: 0.35 },
      { key: "maskInpaint", label: "蒙版局部重绘", mode: "per_job", unitText: "币/次", defaultCoins: 0.06 },
    ],
  },
  {
    modelId: "image-upscale-local",
    nodeKind: "image_upscale",
    category: "image",
    label: "SeedVR2 图像超分辨率（4K）",
    shortLabel: "图像超分",
    unitLabel: "张",
    unitPriceLabel: "币/张",
    minFreeVramGb: 10,
    defaultBaseCoins: 0.85,
    defaultMaxRentCoins: 6.0,
    addons: [
      { key: "tier4k", label: "4K 高分档（2049px–4096px）", mode: "per_unit", unitText: "币/张", defaultCoins: 0.95 },
      { key: "model7b", label: "7B Sharp 精锐模型", mode: "per_unit", unitText: "币/张", defaultCoins: 1.25 },
    ],
  },
]);

const CATALOG_BY_MODEL = new Map(SERVICE_CATALOG.map((s) => [s.modelId, s]));
const CATALOG_BY_KIND = new Map(SERVICE_CATALOG.map((s) => [s.nodeKind, s]));

function getServiceSpec(modelId) {
  return CATALOG_BY_MODEL.get(String(modelId || "").trim()) || null;
}

function getServiceByNodeKind(kind) {
  return CATALOG_BY_KIND.get(String(kind || "").trim()) || null;
}

function makeDefaultServicesMap(zeroPrices = false) {
  const out = {};
  for (const s of SERVICE_CATALOG) {
    const addons = {};
    for (const a of s.addons) {
      addons[a.key] = zeroPrices ? 0 : (a.defaultCoins != null ? a.defaultCoins : 0);
    }
    out[s.modelId] = {
      enabled: true,
      baseCoins: zeroPrices ? 0 : s.defaultBaseCoins,
      addons,
    };
  }
  return out;
}

function defaultPricingConfig() {
  return {
    defaultPublic: false,
    rules: [
      {
        id: "default",
        name: "默认规则",
        isDefault: true,
        whitelistUids: [],
        services: makeDefaultServicesMap(false),
      },
    ],
  };
}

function defaultRentConfig() {
  const maxUnitCoins = {};
  for (const s of SERVICE_CATALOG) maxUnitCoins[s.modelId] = s.defaultMaxRentCoins;
  return {
    mode: "auto", // "auto" | "manual"
    preferFavorites: true,
    sortBy: "best", // "best" | "cheapest"
    confirmThresholdCoins: 20, // 单笔超过此鲸圆币弹窗确认；0=每次确认；-1=关闭确认
    relayPolicy: "confirm", // "confirm"（打洞失败弹窗确认中转费）| "auto"（自动中转并扣流量费）| "deny"（仅限 P2P 直连）
    maxUnitCoins,
  };
}

function normalizeServiceRule(raw, spec, zeroDefault = false) {
  const r = raw && typeof raw === "object" ? raw : {};
  const addons = {};
  const rawAddons = r.addons && typeof r.addons === "object" ? r.addons : {};
  for (const a of spec.addons) {
    const defVal = zeroDefault ? 0 : (a.defaultCoins != null ? a.defaultCoins : 0);
    addons[a.key] = a.mode === "pct_base" ? clampPct(rawAddons[a.key], defVal) : clampCoins(rawAddons[a.key], defVal);
  }
  const defBase = zeroDefault ? 0 : spec.defaultBaseCoins;
  return {
    enabled: r.enabled !== false,
    baseCoins: clampCoins(r.baseCoins, defBase),
    addons,
  };
}

function normalizePricingConfig(raw) {
  const o = raw && typeof raw === "object" ? raw : {};
  const rawRules = Array.isArray(o.rules) ? o.rules : [];
  const rules = [];
  const seen = new Set();

  for (const rr of rawRules.slice(0, 20)) {
    if (!rr || typeof rr !== "object") continue;
    const isDefault = rr.id === "default" || rr.isDefault === true;
    const id = isDefault ? "default" : String(rr.id || "").trim().replace(/[^a-zA-Z0-9_-]/g, "") || "rule_" + rules.length;
    if (seen.has(id)) continue;
    seen.add(id);

    const services = {};
    const rawSvcs = rr.services && typeof rr.services === "object" ? rr.services : {};
    const zeroDef = rr.zeroPrices === true;
    for (const spec of SERVICE_CATALOG) {
      services[spec.modelId] = normalizeServiceRule(rawSvcs[spec.modelId], spec, zeroDef);
    }

    const uids = [];
    if (!isDefault && Array.isArray(rr.whitelistUids)) {
      for (const u of rr.whitelistUids) {
        const s = String(u || "").trim();
        if (s && !uids.includes(s) && uids.length < 200) uids.push(s);
      }
    }

    rules.push({
      id,
      name: String(rr.name || (isDefault ? "默认规则" : "自定义规则")).trim().slice(0, 40) || "规则",
      isDefault,
      whitelistUids: uids,
      services,
    });
  }

  if (!seen.has("default")) {
    rules.unshift({
      id: "default",
      name: "默认规则",
      isDefault: true,
      whitelistUids: [],
      services: makeDefaultServicesMap(false),
    });
  }

  const rawMaxQ = Number(o.maxQueue);
  const maxQueue = Number.isFinite(rawMaxQ) ? Math.max(0, Math.min(5, Math.round(rawMaxQ))) : 3;

  return {
    defaultPublic: !!o.defaultPublic,
    maxQueue,
    rules,
  };
}

function normalizeRentConfig(raw) {
  const def = defaultRentConfig();
  const o = raw && typeof raw === "object" ? raw : {};
  const maxUnitCoins = Object.assign({}, def.maxUnitCoins);
  if (o.maxUnitCoins && typeof o.maxUnitCoins === "object") {
    for (const s of SERVICE_CATALOG) {
      if (Object.prototype.hasOwnProperty.call(o.maxUnitCoins, s.modelId)) {
        const v = o.maxUnitCoins[s.modelId];
        maxUnitCoins[s.modelId] = v === null || v === "" ? null : clampCoins(v, s.defaultMaxRentCoins);
      }
    }
  }
  const thresh = Number(o.confirmThresholdCoins);
  const rp = String(o.relayPolicy || "confirm");
  return {
    mode: o.mode === "manual" ? "manual" : "auto",
    preferFavorites: o.preferFavorites !== false,
    sortBy: o.sortBy === "cheapest" ? "cheapest" : "best",
    confirmThresholdCoins: Number.isFinite(thresh) ? (thresh < 0 ? -1 : round2(Math.min(10000, thresh))) : 20,
    relayPolicy: rp === "auto" || rp === "deny" ? rp : "confirm",
    maxUnitCoins,
  };
}

/**
 * 按单条规则与本次任务计费明细计算精确费用（币 / 元 / 分）。
 * billingDetail: { units: number, activeAddons: string[] }
 */
function calcRulePrice(rule, modelId, billingDetail) {
  const spec = getServiceSpec(modelId);
  if (!spec || !rule || !rule.services || !rule.services[modelId]) return null;
  const svc = rule.services[modelId];
  if (!svc.enabled) return null;

  const units = Math.max(0.001, Number(billingDetail && billingDetail.units) || 1);
  const activeSet = new Set(Array.isArray(billingDetail && billingDetail.activeAddons) ? billingDetail.activeAddons : []);
  const baseCoins = clampCoins(svc.baseCoins, 0);
  const rawBaseSubtotal = round4(baseCoins * units);
  const baseSubtotal = round2(rawBaseSubtotal);

  let rawAddonsSubtotal = 0;
  let addonsSubtotal = 0;
  const addonsBreakdown = [];
  for (const a of spec.addons) {
    if (!activeSet.has(a.key)) continue;
    if (a.mode === "pct_base") {
      const pct = clampPct(svc.addons && svc.addons[a.key], 0);
      if (pct <= 0) continue;
      const rawSub = round4(rawBaseSubtotal * (pct / 100));
      const sub = round2(rawSub);
      if (rawSub <= 0) continue;
      rawAddonsSubtotal = round4(rawAddonsSubtotal + rawSub);
      addonsSubtotal = round2(addonsSubtotal + sub);
      addonsBreakdown.push({
        key: a.key,
        label: a.label,
        mode: a.mode,
        percent: pct,
        unitCoins: round2(baseCoins * (pct / 100)),
        subtotalCoins: sub,
      });
      continue;
    }
    const price = clampCoins(svc.addons && svc.addons[a.key], 0);
    if (price <= 0) continue;
    const rawSub = a.mode === "per_unit" ? round4(price * units) : price;
    const sub = round2(rawSub);
    rawAddonsSubtotal = round4(rawAddonsSubtotal + rawSub);
    addonsSubtotal = round2(addonsSubtotal + sub);
    addonsBreakdown.push({ key: a.key, label: a.label, mode: a.mode, unitCoins: price, subtotalCoins: sub });
  }

  const rawTotal = round4(rawBaseSubtotal + rawAddonsSubtotal);
  let totalCoins = round2(baseSubtotal + addonsSubtotal);
  /* 非零收费订单最低按 0.01 币计费，避免极短文本四舍五入变 0 */
  if (rawTotal > 0 && totalCoins < 0.01) totalCoins = 0.01;
  const totalYuan = round8(totalCoins * YUAN_PER_COIN);
  const totalCents = round8(totalCoins * CENTS_PER_COIN);
  const effectiveUnitCoins = round2(totalCoins / units);

  return {
    modelId,
    units,
    unitLabel: spec.unitLabel,
    unitPriceLabel: spec.unitPriceLabel,
    baseCoins,
    baseSubtotal,
    addonsSubtotal,
    addonsBreakdown,
    totalCoins,
    effectiveUnitCoins,
    totalYuan,
    totalCents,
  };
}

/**
 * 为指定需求方解析其在某提供方下实际生效的价格规则（多规则命中自动取最低总价）。
 */
function resolveEffectivePrice({ providerUserId, pricingConfig, requesterUid, modelId, billingDetail }) {
  const spec = getServiceSpec(modelId);
  if (!spec) return { allowed: false, reason: "unsupported_model" };
  const units = Math.max(0.001, Number(billingDetail && billingDetail.units) || 1);

  /* 1. 同账号自有设备：永远 0 币、最高优先级 */
  if (requesterUid && providerUserId && String(requesterUid) === String(providerUserId)) {
    return {
      allowed: true,
      ruleId: "_own",
      ruleName: "我的设备（免费）",
      isOwnDevice: true,
      isExclusive: true,
      modelId,
      units,
      unitLabel: spec.unitLabel,
      unitPriceLabel: spec.unitPriceLabel,
      baseCoins: 0,
      baseSubtotal: 0,
      addonsSubtotal: 0,
      addonsBreakdown: [],
      totalCoins: 0,
      effectiveUnitCoins: 0,
      totalYuan: 0,
      totalCents: 0,
    };
  }

  const cfg = normalizePricingConfig(pricingConfig);
  const candidates = [];

  for (const r of cfg.rules) {
    const matched = r.isDefault
      ? cfg.defaultPublic === true
      : Array.isArray(r.whitelistUids) && r.whitelistUids.includes(String(requesterUid || ""));
    if (!matched) continue;
    const calc = calcRulePrice(r, modelId, billingDetail);
    if (!calc) continue;
    candidates.push({ rule: r, calc });
  }

  if (!candidates.length) return { allowed: false, reason: "not_visible_or_disabled" };

  /* 已拍板口径：取总价最低的一条规则；同价时优先自定义白名单规则 */
  candidates.sort((a, b) => {
    if (a.calc.totalCoins !== b.calc.totalCoins) return a.calc.totalCoins - b.calc.totalCoins;
    if (a.rule.isDefault !== b.rule.isDefault) return a.rule.isDefault ? 1 : -1;
    return 0;
  });

  const best = candidates[0];
  return Object.assign(
    {
      allowed: true,
      ruleId: best.rule.id,
      ruleName: best.rule.name,
      isOwnDevice: false,
      isExclusive: !best.rule.isDefault,
    },
    best.calc,
  );
}

/** 计算某分发者在「市场」大厅里对指定用户展示的摘要价目表（不泄露任何其他用户的白名单）。 */
function summarizeProviderServicesForUser({ providerUserId, pricingConfig, installedModelIds, requesterUid }) {
  const installedSet = new Set(Array.isArray(installedModelIds) ? installedModelIds : []);
  const out = [];
  for (const spec of SERVICE_CATALOG) {
    if (!installedSet.has(spec.modelId)) continue;
    const eff = resolveEffectivePrice({
      providerUserId,
      pricingConfig,
      requesterUid,
      modelId: spec.modelId,
      billingDetail: { units: 1, activeAddons: [] },
    });
    if (!eff.allowed) continue;
    /* 取该命中规则的附加费配置用于展示“含可选附加费 / 附加项全免” */
    const cfg = normalizePricingConfig(pricingConfig);
    const hitRule = cfg.rules.find((r) => r.id === eff.ruleId);
    const addonsObj = hitRule && hitRule.services && hitRule.services[spec.modelId] ? hitRule.services[spec.modelId].addons : {};
    const hasPaidAddons = !eff.isOwnDevice && Object.values(addonsObj || {}).some((v) => Number(v) > 0);
    out.push({
      modelId: spec.modelId,
      nodeKind: spec.nodeKind,
      category: spec.category,
      label: spec.label,
      shortLabel: spec.shortLabel,
      unitLabel: spec.unitLabel,
      unitPriceLabel: spec.unitPriceLabel,
      baseCoins: eff.baseCoins,
      ruleId: eff.ruleId,
      ruleName: eff.ruleName,
      isOwnDevice: eff.isOwnDevice,
      isExclusive: eff.isExclusive,
      hasPaidAddons,
      addons: eff.isOwnDevice ? {} : addonsObj,
    });
  }
  return out;
}

module.exports = {
  YUAN_PER_COIN,
  CENTS_PER_COIN,
  RELAY_UNIT_MB,
  RELAY_UNIT_BYTES,
  RELAY_CENTS_PER_10MB,
  RELAY_COINS_PER_10MB,
  calculateRelayFee,
  SERVICE_CATALOG,
  getServiceSpec,
  getServiceByNodeKind,
  defaultPricingConfig,
  defaultRentConfig,
  normalizePricingConfig,
  normalizeRentConfig,
  calcRulePrice,
  resolveEffectivePrice,
  summarizeProviderServicesForUser,
};
