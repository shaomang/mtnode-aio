"use strict";
/**
 * MTNode 算力共享（服务端 ESM）— 服务目录、参数附加费与多规则白名单「最低价优先」计价引擎。
 * 与客户端 compute/compute-pricing.js 保持逐字节等价口径（零跨目录依赖，可独立部署至 /opt/mtnode-store）。
 */

export const YUAN_PER_COIN = 0.02;
export const CENTS_PER_COIN = 2;

export const RELAY_UNIT_MB = 10;
export const RELAY_UNIT_BYTES = RELAY_UNIT_MB * 1024 * 1024;
export const RELAY_CENTS_PER_10MB = 1;
export const RELAY_COINS_PER_10MB = RELAY_CENTS_PER_10MB / CENTS_PER_COIN;

const round2 = (n) => Math.round(Number(n) * 100) / 100;
const round4 = (n) => Math.round(Number(n) * 1e4) / 1e4;
const round8 = (n) => Math.round(Number(n) * 1e8) / 1e8;

export function calculateRelayFee(totalBytes) {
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

export const SERVICE_CATALOG = Object.freeze([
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

export function getServiceSpec(modelId) {
  return CATALOG_BY_MODEL.get(String(modelId || "").trim()) || null;
}

function makeDefaultServicesMap(zeroPrices = false) {
  const out = {};
  for (const s of SERVICE_CATALOG) {
    const addons = {};
    for (const a of s.addons) addons[a.key] = zeroPrices ? 0 : (a.defaultCoins != null ? a.defaultCoins : 0);
    out[s.modelId] = { enabled: true, baseCoins: zeroPrices ? 0 : s.defaultBaseCoins, addons };
  }
  return out;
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

export function normalizePricingConfig(raw) {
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

  return { defaultPublic: !!o.defaultPublic, maxQueue, rules };
}

export function calcRulePrice(rule, modelId, billingDetail) {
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

export function resolveEffectivePrice({ providerUserId, pricingConfig, requesterUid, modelId, billingDetail, groupMatched }) {
  const spec = getServiceSpec(modelId);
  if (!spec) return { allowed: false, reason: "unsupported_model" };
  const units = Math.max(0.001, Number(billingDetail && billingDetail.units) || 1);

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

  /* 兼容 Phase 0 好友共享组：若未配置显式白名单规则但属于同一好友共享组，按免费好友规则兜底 */
  if (!candidates.length && groupMatched) {
    return {
      allowed: true,
      ruleId: "_group",
      ruleName: "好友共享组（免费）",
      isOwnDevice: false,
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

  if (!candidates.length) return { allowed: false, reason: "not_visible_or_disabled" };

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

export function summarizeProviderServicesForUser({ providerUserId, pricingConfig, installedModelIds, requesterUid, groupMatched }) {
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
      groupMatched,
    });
    if (!eff.allowed) continue;
    const cfg = normalizePricingConfig(pricingConfig);
    const hitRule = cfg.rules.find((r) => r.id === eff.ruleId);
    const addonsObj = hitRule && hitRule.services && hitRule.services[spec.modelId] ? hitRule.services[spec.modelId].addons : {};
    const hasPaidAddons = !eff.isOwnDevice && eff.ruleId !== "_group" && Object.values(addonsObj || {}).some((v) => Number(v) > 0);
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
      addons: eff.isOwnDevice || eff.ruleId === "_group" ? {} : addonsObj,
    });
  }
  return out;
}
