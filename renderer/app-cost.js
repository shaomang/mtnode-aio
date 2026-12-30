"use strict";
/* ============================================================
 * 费用估算（DeepSeek 单价） + DeepSeek 余额查询 / 展示
 * 渲染层 · 纯自研，零第三方依赖。
 * ------------------------------------------------------------
 * 前段（DS_PRICE / costIsDeepseekOfficial / costOfBucket / costOfOwner /
 * fmtMoney）完全不碰 DOM，只吃 token 台账、只吐数字，所以 test/ 下的
 * 冒烟脚本能直接切片喂给 vm 真跑：
 *   · DS_PRICE                    官方单价表（¥ / 百万 token）
 *   · costIsDeepseekOfficial(p)   p 是否走 DeepSeek 官方路由
 *   · costOfBucket(prov, model, bucket, atFallback)  单桶费用 → { currency, amount, offPeak, estimated, apiPrice? } | null
 *   · costOfOwner(owner)          按 tokViewModels(owner) 汇总费用 → 同上 | null
 *     （渲染层会话合计走 app-agent.js 的 tokCostReduce：逐轮之和 + 未覆盖尾段，
 *      保证与「按轮次」逐轮费用一致；本函数是它算不出时的兜底）
 *   · fmtMoney(n, currency)       统一两位小数（currency="COIN" 时走币口径）
 *   · costMoneyEl(n, currency)    DOM 口径的同款格式化：币值带金币图标（app-whalecoin.js
 *     的 MtCoin.coinIcon），¥ 仍是纯文本；模块缺席 / 非浏览器环境退回纯文本
 *
 * **两条计价路线（2026 中转换币）**：
 *   · DeepSeek 官方路由 → ¥（本文件 DS_PRICE + 官方峰谷半价），一分不改；
 *   · MTNode 中转服务（source=mtnode-relay）→ **鲸圆币**，计算方式与官方路由一致
 *     （同一套 hit/miss/output × 单价、同一套峰谷判定），**只把费用单位换成币**：
 *     **价目取服务端快照下发的那一份**（卡上 `relay.prices[模型 id]`，来自 /api/relay/me
 *     的 models[].price，见 app-relay.js 的 pricesOf）；快照没给（老服务端 / 尚未同步过）
 *     才退回本文件内置的 RELAY_PRICE（同值兜底）。
 *     公式与云端 store-saas/relay.mjs 的 textCostYuan / isPeak 逐字同源
 *     （空闲 1 倍、高峰 × peakMultiplier；节假日豁免取快照的 relay.peaks）；
 *     图像按「张数 × 元/张」（云端 imageCostYuan）。
 *     账目内部一律元，只在显示层换成币（1 币 = ¥0.02，汇率取快照的 relay.coinYuan，缺席兜底 0.02）。
 *     没有价目的中转模型不猜价（返回 null → 界面显示 —）。
 *     金额精度 = 快照的 `relay.yuanPrecision`（服务端真源 = relay.mjs 的 YUAN_PRECISION，
 *     8 位 = 1e-8 元）：小于 1e-8 元的显示成「<0.00000001」/「<0.01」币，
 *     绝不显示成 3e-9 这种科学计数法，也不把真实花费抹成 0。
 *     归属归一：会话台账里的服务商串是**网关路由名** `mtnode_<卡 id>`（记账那趟的
 *     provider 由 dsh/gateway/gateway.mjs 的 routeOfProvider 给出，与设置里的卡 id
 *     不是同一个串），所以 costIsRelay 会摘掉 `mtnode_` 前缀回查一次卡；
 *     台账本身存原始串、不改写，判据与展示同源。
 *   混合会话里两条路线各记各的（costOfOwner 的 byCur），展示层并列显示。
 *
 * **第三方服务商转售的 DeepSeek（opencode 等）**：照常出费用 —— 与官方路由同一张
 *   DS_PRICE、同一套峰谷判定，差别只在返回值多一个 `apiPrice:true`：
 *   这笔钱实际付给第三方，他们的单价 / 套餐与 DeepSeek 官方不一定相同，
 *   所以界面上必须标出「按 API 价格计费」（app-agent.js 的 tokCostMarkEl / tokPeakTip）。
 *   判据 = 不是中转、也不是官方路由，但模型 id 本身是 DeepSeek 的（表内命中 / 名字认得出）；
 *   非 DeepSeek 模型（gpt-4o 这类）仍旧不猜价（null → 显示 —）。
 *
 * 后段才是 DOM：balanceGet(force) 取余额（模块级 60s 缓存 + 失败退避），
 * balanceChip() / balanceLine() 生成「金额 + 刷新按钮 + 取数时间」。
 * 无 API Key 或非官方路由时这两个函数返回 null（不显示）。
 *
 * 单价真源：DeepSeek 官方「模型 & 价格」页
 *   https://api-docs.deepseek.com/zh-cn/quick_start/pricing
 * 官方为峰谷计价：高峰时段（北京时间周一至周五 9:00-12:00、14:00-18:00）
 * 即下表数值，空闲时段为其一半。本表取高峰（列表价）作为基准；要按其它
 * 口径估算，用 S.config.deepseekPricing[modelId] 覆盖即可。
 *
 * 两条兜底口径（会话统计计费）：
 *   · 未知 DeepSeek 模型（表里没有、配置也没覆盖）→ 按 flash 价计，结果带
 *     estimated:true（宁可给个偏低估算，也不显示「—」）；非 DeepSeek 模型
 *     仍返回 null（不猜价）。
 *   · 峰谷：桶里带时刻（合并台账时写入 at）就按该时刻判峰谷——高峰 = 全价、
 *     空闲 = ×DS_OFFPEAK_RATIO（0.5）；没有时刻信息一律按高峰表内价。
 *     折扣比例可用 S.config.deepseekOffPeakRatio 覆盖。
 *
 * 「显示比实际消费高」的口径核对结论（2026-09-11 排查，不改计价公式）：
 *   · 台账 token 侧不存在重复计：会话 Badge 的 计费输入 / 缓存读 / 输出 与本机
 *     dsh 会话日志 session.jsonl(.zstd) 里逐请求 usage 之和逐位相等
 *     （scripts/audit-token-usage.mjs 可复核；日志里 assistant/chunk 与
 *     assistant/message 两处 usage 数值相同，网关只累计 chunk 一次，故不是 2×）。
 *   · 上游适配器已把 prompt_tokens 里的缓存命中减掉（命中/未命中互斥），
 *     所以「未命中 + 缓存读 + 缓存写」= 真实 prompt 量，也没有把缓存读算两遍。
 *   · 剩下的偏差来自单价侧：估算未计入官方活动折扣与赠送余额抵扣；价格表里
 *     没有的模型按 flash 价兜底（estimated:true）；估算按「每一次模型请求」
 *     累加，含重试 / 预热等已发出而平台可能不计费的请求。峰谷本身不构成偏差：
 *     桶带时刻就按峰谷计价（谷时半价），与官方按实际调用时刻计费的口径一致。
 *     **该问题已解决（2026-11）：原先挂在会话统计「合计计费」旁的「？」口径说明
 *     入口（费用为什么高于实际消费）连同它的弹窗一并整体移除，不再有这类解释
 *     入口；本节只留计价公式与上面这份核对结论。**
 * ============================================================ */

/* ============================================================
 * 一、单价与费用（纯函数，不碰 DOM）
 * ============================================================ */

/* DeepSeek 官方单价：¥ / 百万 token（高峰时段）
   deepseek-flash（V4.1-Flash）= 现行 flash 档；deepseek-v4-flash 与
   deepseek-v4-flash-vision-exp 已下线，请求由 V4.1-Flash 承接并按 Flash 价计费
   （旧 id 仍按前缀命中本表 flash 行），所以两行同价。 */
const DS_PRICE = {
  "deepseek-flash": { cacheHit: 0.04, cacheMiss: 2.0, output: 8.0 },
  "deepseek-v4-flash": { cacheHit: 0.04, cacheMiss: 2.0, output: 8.0 },
  "deepseek-v4-pro": { cacheHit: 0.3, cacheMiss: 9.0, output: 27.0 },
};

/* 未知 DeepSeek 模型的兜底档（按 flash 价） */
const DS_FLASH_ID = "deepseek-flash";

/* ── MTNode 中转服务（鲸圆币计价）──────────────────────────────
   中转模型的费用**按币显示**（1 币 = ¥0.02），这是本文件唯一一处不按 ¥ 的分支：
     · 计算方式与 DeepSeek 官方路由**一致**（同一套 hit / miss / output × 单价），
       差别只在两处：**费用单位换成币**、单价取中转价目（不走官方 DS_PRICE）；
     · 价目**首选服务端快照** `relay.prices`（真正扣费的那份，后台改价即时生效）；
       下面是客户端内置兜底表 RELAY_PRICE（键 = 中转站对外的模型 id，精确命中，不认前缀 /
       后缀；数值取自 store-saas/relay.mjs 的 DEFAULT_PRICES），只在快照没给时用；
     · 公式与云端**完全相同**（store-saas/relay.mjs 的 textCostYuan / isPeak）：
       (命中×cacheHit + 未命中×cacheMiss + 输出×output)/1e6，高峰再 × peakMultiplier，
       高峰时段 = 北京时间周一至周五 9:00-12:00 / 14:00-18:00（节假日豁免取快照 peaks）；
     · 图像按「张数 × 元/张」（云端 imageCostYuan：每次调用即计费，与尺寸无关）；
     · 没有价目的模型**不猜价**（显示 —）：宁可空着，也不拿官方价冒充中转价。
   账目内部一律元（与云端账本同源），只在显示层换算成币（costCoinText）。 */
const RELAY_PRICE_ID = "mtnode-relay";
const RELAY_SOURCE = "mtnode-relay";
const COIN_YUAN_FALLBACK = 0.02; /* 1 币 = ¥0.02（固定汇率，不再读云端快照） */

/* 中转站模型价目（内置真源）：元 / 百万 token（文本）与元 / 张（图像）。
   kind:"text" 三项 = 缓存命中 / 缓存未命中 / 输出；kind:"image" = 每次调用的单价。
   peakMultiplier 只对文本生效（高峰期整体倍率）。 */
const RELAY_PRICE = {
  "deepseek-v4-flash": { kind: "text", cacheHit: 0.02, cacheMiss: 1, output: 4, peakMultiplier: 2 },
  "gpt-image-2.5-all": { kind: "image", perImageYuan: 0.21 },
  "qwen-image-3.5": { kind: "image", perImageYuan: 0.08, perImage2kYuan: 0.16, perInputImageYuan: 0.05 },
};

/* 峰谷：空闲时段单价 = 高峰 × 该比例（官方为空闲半价） */
const DS_OFFPEAK_RATIO = 0.5;
const DS_BJ_OFFSET = 8 * 3600000; /* 北京时间 = UTC+8，用 UTC getter 读 */

/* 官方路由的两个约定 id */
const DS_OFFICIAL_IDS = ["deepseek", "deepseek-official"];

function costNum(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function costProviders() {
  try {
    if (typeof S !== "undefined" && S && S.config && Array.isArray(S.config.providers))
      return S.config.providers;
  } catch {}
  return [];
}

function costBaseUrl(p) {
  return String((p && (p.baseUrl || p.base_url)) || "").trim();
}

/* 服务商串 → 配置里那张卡：id / route / name 三种写法都收（route 与 id 不同名时也认）。
 * 判据只在这一处，避免每个调用方各写一套匹配。 */
function costCardOf(provider) {
  if (provider == null) return null;
  if (typeof provider === "object") return provider;
  const s = String(provider).trim();
  if (!s) return null;
  const list = costProviders();
  return (
    list.find(
      (p) =>
        p &&
        (String(p.id || "") === s ||
          String(p.route || "") === s ||
          String(p.name || "") === s),
    ) || null
  );
}

/* 是否走 MTNode 中转服务：单看配置里那张 source=mtnode-relay 的卡（也认它的保留 id）。
 *
 * **必须认网关的服务商串（route 名）** —— 运行中记账用的是引擎路由名，形如
 * `mtnode_<卡 id>`（见 dsh/gateway/gateway.mjs 的 routeOfProvider / applySettings：
 * `'mtnode_' + (p.route || 'p' + n)`，而渲染层下发的 route 就是服务商卡的 id）。
 * 不摘这个前缀就认不出中转：会话台账里存的是 mtnode_mtnode-relay，于是中标模型
 * 白记了 token、费用列却永远显示「—」（本次需求修的正是这条）。 */
function costIsRelay(provider) {
  if (provider == null) return false;
  if (typeof provider === "string") {
    const s = provider.trim();
    if (!s) return false;
    const low = s.toLowerCase();
    if (low === RELAY_PRICE_ID || low === RELAY_SOURCE) return true;
    const hit = costCardOf(s);
    if (hit) return costIsRelay(hit);
    /* mtnode_<卡 id>：网关路由名 → 摘掉前缀再回查一次 */
    if (low.indexOf("mtnode_") === 0) {
      const bare = costCardOf(s.slice("mtnode_".length));
      if (bare) return costIsRelay(bare);
      if (low.slice("mtnode_".length) === RELAY_PRICE_ID) return true;
    }
    return false;
  }
  if (String(provider.source || "").trim().toLowerCase() === RELAY_SOURCE) return true;
  for (const f of [provider.id, provider.route]) {
    const v = String(f || "").trim().toLowerCase();
    if (v === RELAY_PRICE_ID || v === RELAY_SOURCE) return true;
  }
  const route = String(provider.route || "").trim();
  if (route.indexOf("mtnode_") === 0) {
    const hit = costCardOf(route.slice("mtnode_".length));
    if (hit) return costIsRelay(hit);
  }
  return false;
}

/* 这个模型在**中转站**的价目（未见价目 → null，绝不猜）。
 * **服务端真价优先**：快照里 `relay.prices[模型 id]`（store-saas/relay.mjs 的 userModels.price，
 * 由 /api/relay/me 下发、app-relay.js 的 pricesOf 落进卡上）就是**这一次真正扣费用的那份价目** ——
 * 后台改价 / 改高峰倍率后，客户端这一次同步就跟着变，不必发版。
 * 键按模型 id 精确命中（与云端 cfg.prices[model] 同一口径：中转不认前缀 / 后缀）；
 * 快照没给（老服务端 / 还没同步过）才退回下面的内置表 RELAY_PRICE（同值兜底，不再当权威）；
 * 两处都没有的中转模型一律显示「—」，不拿官方价兜底。 */
function relaySnapshotOf(provider) {
  const card = costCardOf(provider);
  const meta = (card && card.relay) || null;
  return meta && typeof meta === "object" ? meta : null;
}
function relayPriceOf(provider, model) {
  if (!costIsRelay(provider)) return null;
  const id = String(model || "").trim();
  if (!id) return null;
  const meta = relaySnapshotOf(provider);
  const fromCloud = meta && meta.prices && typeof meta.prices === "object" ? meta.prices[id] : null;
  if (fromCloud && typeof fromCloud === "object") {
    const kind = String(fromCloud.kind || "");
    if (kind === "image") {
      const imgP = { kind: "image", perImageYuan: costNum(fromCloud.perImageYuan) };
      if (costNum(fromCloud.perImage2kYuan) > 0) imgP.perImage2kYuan = costNum(fromCloud.perImage2kYuan);
      if (costNum(fromCloud.perInputImageYuan) > 0) imgP.perInputImageYuan = costNum(fromCloud.perInputImageYuan);
      return imgP;
    }
    if (kind === "video") {
      return {
        kind: "video",
        perSec480p: costNum(fromCloud.perSec480p),
        perSec720p: costNum(fromCloud.perSec720p),
        perSec1080p: costNum(fromCloud.perSec1080p),
        source: "cloud",
      };
    }
    return {
      kind: "text",
      cacheHit: costNum(fromCloud.cacheHit),
      cacheMiss: costNum(fromCloud.cacheMiss),
      output: costNum(fromCloud.output),
      peakMultiplier: costNum(fromCloud.peakMultiplier) || 1,
      source: "cloud",
    };
  }
  const p = RELAY_PRICE[id] || null;
  return p && typeof p === "object" ? Object.assign({ source: "builtin" }, p) : null;
}

/* 中转的峰谷判据：与云端 isPeak 同源（北京时间周一至周五 9:00-12:00 / 14:00-18:00）。
 * 节假日豁免名单取**快照下发的那一份**（`relay.peaks`，与云端 cfg.peaks 同一份数据）：
 * 法定节假日不按高峰计；快照没给（老服务端）时名单为空 —— 节假日会按高峰计（偏高，已知偏差）。 */
function costRelayIsPeak(provider, ts) {
  const t = Number(ts);
  if (!Number.isFinite(t) || t <= 0) return true;
  const d = new Date(t + DS_BJ_OFFSET);
  const wd = d.getUTCDay();
  if (wd === 0 || wd === 6) return false;
  const meta = relaySnapshotOf(provider);
  const peaks = (meta && Array.isArray(meta.peaks) ? meta.peaks : []).map((s) => String(s || "").trim());
  if (peaks.indexOf(d.toISOString().slice(0, 10)) >= 0) return false;
  const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  return (mins >= 540 && mins < 720) || (mins >= 840 && mins < 1080);
}

/* 鲸圆币换算（1 币 = ¥0.02）：汇率取快照下发的 coinYuan（app-relay.js 落在卡上），
 * 快照没给时用固定兜底值。这个汇率只用于**显示**：账目内部一律元，与云端账单对得上。 */
function costCoinPerYuan(provider) {
  const meta = relaySnapshotOf(provider);
  const y = Number(meta && meta.coinYuan);
  const per = Number.isFinite(y) && y > 0 ? y : COIN_YUAN_FALLBACK;
  return 1 / per;
}

/* 金额显示精度（元的小数位）：快照下发的 yuanPrecision（服务端真源 = relay.mjs 的
 * YUAN_PRECISION，8 位 = 1e-8 元）；旧服务端不给就按 8 位兜底。
 * **精度只影响显示**：计价本身用 JS 数字原值，不做四舍五入到 1e-4 元那种截断。 */
function costYuanDigits(provider) {
  const meta = relaySnapshotOf(provider);
  const d = Number(meta && meta.yuanPrecision);
  return Number.isFinite(d) && d > 0 && d <= 12 ? Math.floor(d) : 8;
}

/* 元金额的文本形态（**元口径**的显示助手，与云端 relay.mjs 的 yuanText 同口径）：
 * 小于最小位 1e-8 元 → 「<0.00000001」，绝不写成 3e-9 这种科学计数法。 */
function costYuanText(yuan, provider, digits) {
  const n = Number(yuan);
  const d = Number.isFinite(Number(digits)) && Number(digits) > 0 ? Math.floor(Number(digits)) : costYuanDigits(provider);
  if (!Number.isFinite(n) || n === 0) return "0";
  const floor = Math.pow(10, -d);
  if (Math.abs(n) < floor) return "<" + floor.toFixed(d);
  return Number(n).toFixed(d).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

/* 币金额格式：中转费用按币显示时统一走它 ——
 *   <0.01 币 → 「<0.01 币」（别把一次真实花费显示成 0）
 *   <100 币  → 最多 2 位小数（0.05 / 61.5，无小数不带点）
 *   ≥100 币  → 整数（会话长跑动辄几千币，小数位是噪声）
 * 走 renderer/app-whalecoin.js 的 coinCostText（本模块加载在它之前，故调用期取）。
 * **单位文字只在英文界面出现**（本轮口径：中文界面把「币」字换成鲸圆币图标；
 * 这里是纯文本函数，没有插图标的余地，所以中文下不再补单位词 —— 调用方若要带图标，
 * 请用 window.MtCoin.coinEl / coinIcon 那套元件）。 */
function costCoinUnit() {
  try {
    const MC = typeof window !== "undefined" && window ? window.MtCoin : null;
    if (MC && typeof MC.unitText === "function") return MC.unitText();
  } catch {}
  return "";
}
function costCoinText(coins) {
  const n = Number(coins);
  if (!Number.isFinite(n)) return "0" + costCoinUnit();
  if (n > 0 && n < 0.01) return "<0.01" + costCoinUnit();
  try {
    const MC = typeof window !== "undefined" && window ? window.MtCoin : null;
    if (MC && typeof MC.coinCostText === "function") return MC.coinCostText(n) + costCoinUnit();
  } catch {}
  const v = n >= 100 ? Math.round(n) : Math.round(n * 100) / 100;
  /* 兜底分支（MtCoin 缺席，例如预览页单独加载本模块）：同样不许把真实花费显示成 0。 */
  if (n > 0 && v === 0) return "<0.01" + costCoinUnit();
  return String(v) + costCoinUnit();
}

/* 统一的单价取用：中转 → **服务端快照价目**（缺席退回内置表；拿不到 → null）；
 * 其余 → 官方表 + 配置覆盖（**第三方服务商转售的 DeepSeek 走的也是这张表**：
 * 金额照常算，只在 costOfBucket 的返回值上带 apiPrice 让展示层标注口径）。
 * 两边都只回「每一百万 token 的元价」，峰谷判据由各自分支自己处理。 */
function costPriceFor(provider, model) {
  const p = relayPriceOf(provider, model);
  if (p) {
    if (String(p.kind || "") === "image") return null;
    return {
      cacheHit: costNum(p.cacheHit),
      cacheMiss: costNum(p.cacheMiss),
      output: costNum(p.output),
      estimated: false,
    };
  }
  if (costIsRelay(provider)) return null; /* 中转但没内置价目：不猜价 */
  /* 非中转：官方路由与第三方服务商共用这份价目表。
     模型本身不是 DeepSeek 的（gpt-4o / vision-model 之类）costPriceOf 返回 null —— 仍旧不猜价。 */
  return costPriceOf(model);
}

/* 元 → 币（只用于显示口径；账目内部一律元）。
 * 汇率取快照下发的 relay.coinYuan（1 币 = ¥0.02），缺席时用固定兜底值。
 * 币值只保留 4 位小数（显示用的中间量，最终文案由 costCoinText / MtCoin 定精度）。 */
function costCoinOfYuan(provider, yuan) {
  const n = Number(yuan);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * costCoinPerYuan(provider) * 1e4) / 1e4;
}

function costIs2KImageSize(sizeStr) {
  const s = String(sizeStr || "").trim().toLowerCase();
  if (!s) return false;
  const m = /^(\d{2,5})\s*[x*×]\s*(\d{2,5})$/i.exec(s);
  if (m) {
    const w = Number(m[1]) || 0;
    const h = Number(m[2]) || 0;
    return w * h > 1800000 || Math.max(w, h) >= 1920;
  }
  return /\b2k\b/i.test(s);
}

/* 中转图像模型：普通按「张数 × 元/张」；支持 2K 与输入图单价的模型（如 qwen-image-3.5）按可选 opts.size / opts.inputImages 计算。
 * 非中转 / 没价目 → null。张数由 Token 台账的 images 字段给出（图像出图后登记）。 */
function costOfImages(provider, model, count, opts) {
  if (!costIsRelay(provider)) return null;
  const p = relayPriceOf(provider, model);
  if (!p || String(p.kind || "") !== "image") return null;
  const o = opts && typeof opts === "object" ? opts : {};
  const n = Math.max(1, Math.floor(Number(count) || 1));
  const inputImages = Math.max(0, Math.floor(Number(o.inputImages) || 0));
  const is2k = costNum(p.perImage2kYuan) > 0 && costIs2KImageSize(o.size);
  const outUnit = is2k ? costNum(p.perImage2kYuan) : costNum(p.perImageYuan);
  const inUnit = costNum(p.perInputImageYuan);
  const yuan = n * outUnit + inputImages * inUnit;
  return {
    currency: "COIN",
    amount: costCoinOfYuan(provider, yuan),
    yuan: yuan,
    images: n,
    inputImages,
    tier: costNum(p.perImage2kYuan) > 0 ? (is2k ? "2k" : "1k") : undefined,
    estimated: false,
  };
}

/* 是否走 DeepSeek 官方：provider 为 deepseek / deepseek-official，或 baseUrl 含 deepseek。
 * provider 允许传服务商对象、配置里的 id / 名称 / 路由字符串。
 * **中转卡先排除**：中转站也可以转发 DeepSeek 模型，但那是按币计价的中转路由，
 * 不能被这里的 /deepseek/i 名字匹配抢走（判据见 costIsRelay）。 */
function costIsDeepseekOfficial(provider) {
  if (provider == null) return false;
  if (costIsRelay(provider)) return false;
  if (typeof provider === "string") {
    const s = provider.trim();
    if (!s) return false;
    const low = s.toLowerCase();
    if (DS_OFFICIAL_IDS.indexOf(low) >= 0) return true;
    if (/deepseek/i.test(s)) return true; /* baseUrl 形式的字符串 */
    const hit = costProviders().find(
      (p) =>
        p &&
        (String(p.id || "") === s ||
          String(p.name || "") === s ||
          String(p.route || "") === s),
    );
    return hit ? costIsDeepseekOfficial(hit) : false;
  }
  for (const f of [provider.id, provider.name, provider.provider, provider.route]) {
    const v = String(f || "").trim().toLowerCase();
    if (DS_OFFICIAL_IDS.indexOf(v) >= 0) return true;
  }
  if (/deepseek/i.test(costBaseUrl(provider))) return true;
  /* mtnode_<id> 路由 → 回查配置里的服务商 */
  const route = String(provider.route || "").trim();
  if (route.indexOf("mtnode_") === 0) {
    const id = route.slice("mtnode_".length);
    const hit = costProviders().find((p) => p && String(p.id || "") === id);
    if (hit) return costIsDeepseekOfficial(hit);
  }
  return false;
}

/* 模型 id 归一：容忍 "deepseek/deepseek-v4-pro" 这类带前缀写法 */
function costModelId(model) {
  let id = String(model || "").trim().toLowerCase();
  if (!id) return "";
  if (DS_PRICE[id]) return id;
  const cut = id.lastIndexOf("/");
  if (cut >= 0 && DS_PRICE[id.slice(cut + 1)]) return id.slice(cut + 1);
  /* 带版本后缀（deepseek-v4-pro-0813）→ 取最长匹配前缀 */
  let best = "";
  for (const k of Object.keys(DS_PRICE)) if (id.indexOf(k) === 0 && k.length > best.length) best = k;
  return best || id;
}

/* 这个模型 id 是不是 DeepSeek 家的（决定未知时能否按 flash 兜底）。
 * 认 "deepseek" 字样，也认纯版本号写法（v4-pro / v4-flash-0813）；gpt-4o 这类不认。 */
function costLooksDeepseek(model) {
  const id = costModelId(model);
  if (!id) return false;
  return /deepseek/i.test(id) || /^v\d/.test(id);
}

/* 单价（¥ / 百万 token）：官方表 + S.config.deepseekPricing[modelId] 覆盖。
 * 未知的 DeepSeek 模型 → 按 flash 兜底（price.estimated = true）；非 DeepSeek 未知 → null */
function costPriceOf(model) {
  const id = costModelId(model);
  if (!id) return null;
  let base = DS_PRICE[id] || null;
  let estimated = false;
  let ov = null;
  try {
    const map = (typeof S !== "undefined" && S && S.config && S.config.deepseekPricing) || null;
    if (map && typeof map === "object") ov = map[id] || map[model] || null;
  } catch {}
  if (!base && !ov && costLooksDeepseek(id)) {
    base = DS_PRICE[DS_FLASH_ID];
    estimated = true;
  }
  if (!base && !ov) return null;
  const price = {
    cacheHit: base ? base.cacheHit : 0,
    cacheMiss: base ? base.cacheMiss : 0,
    output: base ? base.output : 0,
  };
  if (ov && typeof ov === "object")
    for (const k of ["cacheHit", "cacheMiss", "output"])
      if (Number.isFinite(Number(ov[k]))) price[k] = Number(ov[k]);
  price.estimated = estimated;
  return price;
}

/* 桶的记账时刻：合并台账时写入的 at（老台账可能没有，返回 0 = 未知） */
function costBucketAt(bucket) {
  if (!bucket) return 0;
  for (const f of ["at", "ts", "time", "endedAt", "lastAt", "startedAt"]) {
    const v = Number(bucket[f]);
    if (Number.isFinite(v) && v > 0) return v;
  }
  return 0;
}

/* 是否高峰（北京时间周一至周五 9:00-12:00、14:00-18:00）。
 * 无时刻信息 → 按高峰：表内数值就是高峰价，不给无依据的折扣。 */
function costIsPeakAt(ts) {
  const t = Number(ts);
  if (!Number.isFinite(t) || t <= 0) return true;
  const d = new Date(t + DS_BJ_OFFSET);
  const wd = d.getUTCDay();
  if (wd === 0 || wd === 6) return false;
  const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  return (mins >= 540 && mins < 720) || (mins >= 840 && mins < 1080);
}

/* 空闲折扣比例：S.config.deepseekOffPeakRatio 可覆盖（默认 0.5） */
function costOffPeakRatio() {
  try {
    const r = Number(S && S.config && S.config.deepseekOffPeakRatio);
    if (Number.isFinite(r) && r >= 0 && r <= 1) return r;
  } catch {}
  return DS_OFFPEAK_RATIO;
}

/* 一段计价区间的「高峰占比」（0 = 整段空闲 / 1 = 整段高峰）。
 * 一轮运行正好压在峰谷边界上时，过去是拿**一个时刻**给整轮定档：整轮的 token
 * 全按结束时刻那一档计价（谷时结束 → 全轮半价，高峰结束 → 全轮全价），把真正
 * 落在另一档里的那部分也一起覆盖掉了。这里按分钟积分给出两档各自的占比，
 * 由 costOfBucket 分别乘各自的价 —— 同一档内的区间结果仍是 0 / 1，与旧口径逐字一致。
 * 判据（官方 / 中转 + 节假日豁免）由调用方以 isPeak(t) 传入，与单点判定同源。
 * 没有开始时刻（老台账）→ 1：该时刻自己那一档，不做无依据的拆分。 */
function costPeakShare(startAt, endAt, isPeak) {
  const s = Number(startAt) || 0;
  if (!(s > 0)) return 1;
  const f = typeof isPeak === "function" ? isPeak : costIsPeakAt;
  const e = Number(endAt) || 0;
  if (!(e > s)) return f(s) ? 1 : 0;
  const STEP = 60 * 1000; /* 时段判据本来就是分钟粒度 */
  const CAP = 7 * 24 * 60; /* 极端值不空转：超过 7 天按起点那一档算 */
  if ((e - s) / STEP > CAP) return f(s) ? 1 : 0;
  let peak = 0;
  let total = 0;
  for (let t = s; t < e; t += STEP) {
    const d = Math.min(STEP, e - t);
    total += d;
    if (f(t)) peak += d;
  }
  return total > 0 ? peak / total : f(s) ? 1 : 0;
}

/* 单个 token 桶的费用（返回 { currency, amount, … }；currency = "CNY" | "COIN"）：
 *   缓存命中 = cacheReadTokens，未命中 = inputTokens + cacheWriteTokens，输出 = outputTokens。
 *   · MTNode 中转（provider 命中 source=mtnode-relay）：按**币**，公式与云端 textCostYuan
 *     逐字同源（空闲 1 倍、高峰 × peakMultiplier；价目取快照 relay.prices，缺席退回内置表；
 *     没有价目 → null）。
 *   · DeepSeek 官方：按 ¥，峰谷 = 桶自带时刻（或第 4 参 atFallback，如台账 lastAt）
 *     落在空闲时段 → ×半价（S.config.deepseekOffPeakRatio）。
 *   · 第三方服务商（opencode 等）转售的 DeepSeek：同样按 ¥ / 同一套峰谷算，
 *     但返回对象带 **apiPrice:true** —— 这笔只是「按 API 价格」的折算，展示层要标注。
 * 其余路由 / 未知单价（且不是 DeepSeek） → null（不猜价）。 */
/* span（可省）：这笔用量真正发生的时间区间 { start, end }。给了且跨了峰谷边界 →
 * 按 costPeakShare 的占比把高峰 / 空闲两段各自计价再相加；不给或落在同一档 →
 * 与旧口径（at 一个时刻定档）逐字一致。 */
function costOfBucket(provider, model, bucket, atFallback, span) {
  if (!bucket) return null;
  const relay = costIsRelay(provider);
  const price = costPriceFor(provider, model);
  const fb = Number(atFallback);
  const at = costBucketAt(bucket) || (Number.isFinite(fb) && fb > 0 ? fb : 0);
  /* 计价区间：span.start 缺省 = 这笔的记账时刻；span.end 缺省 = 无跨度（单点定档） */
  const spanStart = Number(span && span.start) || at;
  const spanEnd = Number(span && span.end) || 0;
  if (relay) {
    /* ── MTNode 中转：按币 ──────────────────────────────────────
       有价目才计价（没有 → null，不猜）：与云端 textCostYuan 同一公式，
       只是把云端内部记的 hit / miss 拆成上游 usage 的三项 ——
       两者相加相等，乘上同一份单价即同一个数。峰谷也同源：
       空闲 = 1 倍，高峰 = × peakMultiplier（**不是**官方的空闲半价）。 */
    if (!price) return null;
    const rp = relayPriceOf(provider, model) || {};
    /* 高峰 = 「贵的那一档」；share 是**时间占比**（跨边界时 0<share<1）：
       高峰份量 × peakMultiplier、空闲份量 × 1 —— 「正好在峰谷边界」不再让一个
       时刻的档位覆盖整笔。同一档内 share 仍是 0 / 1，与旧口径一致。
       peakMultiplier 为 1 时 peak 倍数仍是 1，但档位标记（peak / offPeak）照样给全。 */
    const pm = costNum(rp.peakMultiplier) || 1;
    const share = costPeakShare(spanStart, spanEnd, (t) => costRelayIsPeak(provider, t));
    const factor = share * pm + (1 - share);
    const hit = costNum(bucket.cacheReadTokens);
    const miss = costNum(bucket.inputTokens) + costNum(bucket.cacheWriteTokens);
    const out = costNum(bucket.outputTokens);
    const yuan = ((hit * price.cacheHit + miss * price.cacheMiss + out * price.output) / 1e6) * factor;
    return {
      currency: "COIN",
      amount: costCoinOfYuan(provider, yuan),
      yuan: yuan,
      peak: share > 0, /* 展示层据此标峰谷（谷 = 绿、峰 = 橙红） */
      offPeak: share < 1,
      estimated: false,
    };
  }
  if (!price) return null;
  const hit = costNum(bucket.cacheReadTokens);
  const miss = costNum(bucket.inputTokens) + costNum(bucket.cacheWriteTokens);
  const out = costNum(bucket.outputTokens);
  /* 无时刻信息 → 按高峰（表内就是高峰价）：costPeakShare 对 start<=0 回 1 */
  const share = costPeakShare(spanStart, spanEnd, costIsPeakAt);
  const ratio = costOffPeakRatio();
  const factor = share + (1 - share) * ratio;
  const amount =
    ((hit * price.cacheHit + miss * price.cacheMiss + out * price.output) / 1e6) * factor;
  /* peak 与 offPeak 都给全：调用方（tokCostFoldAux / tokRoundCost / 圆点）不必各自再判一次
     时段 —— 两档都能从费用对象上读出来，行与行之间也不会一个有一档、另一个什么都没有。
     跨了边界的行两个标记都为真（这一笔里两档都发生过）。 */
  return {
    currency: "CNY",
    amount,
    peak: share > 0,
    offPeak: share < 1,
    estimated: !!price.estimated,
    /* **官方路由不标；第三方服务商（opencode 等）转售的 DeepSeek 标 apiPrice:true** ——
       金额是拿 DeepSeek 官方 API 价目折算的（同一张 DS_PRICE + 同一套峰谷），但钱付给
       第三方，他们的单价 / 套餐（比如订阅制）与官方不一定相同，所以界面必须写
       「按 API 价格计费」（见 app-agent.js 的 tokCostMarkEl / tokPeakTip）。 */
    apiPrice: !costIsDeepseekOfficial(provider),
  };
}

/* 台账取数：优先 app-agent.js 的 tokViewModels；单独切片跑时退回等价实现
 * （累计 byModel + 在途 _tokLive 逐字段相加），口径与它保持一致。 */
function costViewModels(owner) {
  if (typeof tokViewModels === "function") {
    const arr = tokViewModels(owner);
    if (Array.isArray(arr)) return arr;
  }
  const out = {};
  const rep = (owner && owner.tokenReport) || null;
  if (rep && rep.byModel)
    for (const k of Object.keys(rep.byModel))
      out[k] = Object.assign({}, rep.byModel[k]);
  const live = owner && owner._tokLive;
  if (live)
    for (const k of Object.keys(live)) {
      const m = live[k] || {};
      const b = out[k] || (out[k] = { provider: m.provider || "", model: m.model || "" });
      for (const f of ["inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens", "images"])
        b[f] = costNum(b[f]) + costNum(m[f]);
    }
  return Object.keys(out).map((k) => out[k]);
}

/* 按会话 / 节点台账汇总费用（口径与 tokViewModels 一致）；一笔都算不出 → null。
 * **分币种各记各的**：中转的桶算币、官方的桶算 ¥，混合会话两笔都在 byCur 里
 * （展示层并列显示，绝不把币折进 ¥ —— 官方对账口径不能被动）。 */
function costOfOwner(owner) {
  if (!owner) return null;
  const models = costViewModels(owner);
  if (!Array.isArray(models) || !models.length) return null;
  const rep = owner.tokenReport || null;
  const fallbackAt = (rep && Number(rep.lastAt)) || 0;
  const byCur = {};
  let imgCount = 0;
  for (const b of models) {
    if (!b) continue;
    imgCount += costNum(b.images);
    const c = costOfBucket(b.provider, b.model, b, fallbackAt);
    if (c && c.currency) costAddCur(byCur, c);
  }
  if (imgCount > 0) {
    for (const b of models) {
      const n = costNum(b && b.images);
      if (!n) continue;
      const c = costOfImages(b.provider, b.model, n);
      if (c && c.currency) costAddCur(byCur, c);
    }
  }
  const keys = Object.keys(byCur);
  if (!keys.length) return null;
  const main = byCur[keys.indexOf("CNY") >= 0 ? "CNY" : keys[0]];
  const out = { currency: main.currency, amount: main.amount, estimated: !!main.estimated };
  if (main.peak) out.peak = true;
  if (main.offPeak) out.offPeak = true;
  /* 只要有第三方服务商的份量（按 API 价格折算的那笔），整笔就带上标注标记 */
  if (main.apiPrice) out.apiPrice = true;
  if (keys.length > 1) out.byCur = byCur;
  return out;
}

/* 把一笔计价结果折进「按币种」的累加表（键 = "CNY" / "COIN"） */
function costAddCur(byCur, c) {
  if (!byCur || !c || !c.currency) return byCur;
  const cur = String(c.currency).toUpperCase();
  const e = byCur[cur] || (byCur[cur] = { currency: cur, amount: 0, estimated: false });
  e.amount += costNum(c.amount);
  if (c.estimated) e.estimated = true;
  if (c.peak) e.peak = true;
  if (c.offPeak) e.offPeak = true;
  if (c.apiPrice) e.apiPrice = true;
  return byCur;
}

/* 币种符号：币这一档**不留文字单位**（本轮口径：中文界面单位是鲸圆币图标，英文才是 "W coins"）。
   这里只用于纯文本拼接，取值走同一个出口（costCoinUnit），避免两处各写一份。 */
const COST_SYMBOL = {
  CNY: "¥",
  RMB: "¥",
  USD: "$",
  get COIN() {
    return costCoinUnit();
  },
};

/* 金额格式：
 *   · ¥（官方路由）：两位小数 + 千分位（**必须保住这个口径**，官方对账靠它）
 *   · 币（MTNode 中转）：走 costCoinText（<0.01 / 两位小数 / 整数三档）
 * 中转虽然 currency 标记为 COIN，但 money 字段可能拿到元值（云端账本同源），
 * 所以金额一律先用币值喂进来（见 app-agent.js 的 tokCoinAmountOf）。 */
function fmtMoney(n, currency) {
  if (n === null || n === undefined || n === "") return "—";
  const v = Number(n);
  if (!Number.isFinite(v)) return "—";
  const cur = String(currency || "CNY").toUpperCase();
  if (cur === "COIN") return costCoinText(v);
  const sym = COST_SYMBOL[cur] || (cur ? cur + " " : "");
  const body = Math.abs(v)
    .toFixed(2)
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return (v < 0 ? "-" : "") + sym + body;
}

/* 同一份格式化的 **DOM 版**：中转的币值额外挂一枚金币图标（需求口径「与设置里
 * 中转余额同一套元件」——统一走 app-whalecoin.js 的 MtCoin.coinIcon，图标换了
 * 两处一起换）。返回值是**节点**，不是字符串：
 *   · COIN 且 MtCoin 在 → <span class="coin-amt sm">0.62<span class="coin-ico sm">…
 *     数字仍由本文件的 fmtMoney 说了算（千分位 / <0.01 档一字不差），只是把尾部的
 *     「币」字换成图标 —— 图标本身就是币名，不必再写一遍。
 *   · 其余（¥ / 模块缺席 / 非浏览器环境）→ 纯文本节点，文案与 fmtMoney 逐字相同
 * 调用方一律 appendChild，别再当字符串拼。 */
function costMoneyEl(n, currency) {
  const txt = fmtMoney(n, currency);
  const cur = String(currency || "CNY").toUpperCase();
  if (typeof document === "undefined") return txt;
  if (cur !== "COIN") return document.createTextNode(txt);
  try {
    const MC = typeof window !== "undefined" && window ? window.MtCoin : null;
    if (MC && typeof MC.coinEl === "function")
      return MC.coinEl(Number(n) || 0, {
        size: "sm",
        /* txt 里已经不写「币」了（见 costCoinText）；这里仍兜一层剥离：
           老包 / 英文界面可能带上单位词，剥掉中文「币」后由元件自己决定要不要补单位。 */
        text: txt.replace(/\s*(币|W coins)$/, ""),
      });
  } catch {}
  try {
    return document.createTextNode(txt);
  } catch {
    return txt;
  }
}

/* ============================================================
 * 二、DeepSeek 余额（官方路由 + 本机 API Key）
 * ============================================================ */

const DS_BAL_TTL = 60000; /* 成功结果缓存 60s */
const DS_BAL_BACKOFF_BASE = 5000; /* 失败退避基数 */
const DS_BAL_BACKOFF_MAX = 5 * 60 * 1000; /* 退避上限 5min */

let _dsBal = { at: 0, data: null, err: "", failAt: 0, failCount: 0, inflight: null };

/* 当前可用于查余额的官方路由；没有 key / 非官方 → null */
function balanceHost() {
  const dp = typeof dshProvider === "function" ? dshProvider() : null;
  if (!dp) return null;
  const baseUrl = costBaseUrl(dp);
  const apiKey = String(dp.apiKey || "").trim();
  if (!baseUrl || !apiKey) return null;
  if (!costIsDeepseekOfficial(dp)) return null;
  return { baseUrl: baseUrl, apiKey: apiKey, provider: dp };
}

/* 余额是否值得展示 */
function balanceVisible() {
  return !!balanceHost();
}

/* 官方返回归一：兼容三种包装
 *   · 官方原始：{ is_available, balance_infos:[{ total_balance, … }] }
 *   · 包装：    { ok, data:{ … } }
 *   · 主进程归一：{ ok, isAvailable, balances:[{ totalBalance, … }] }
 * 主进程 api:deepseekBalance 一度只回第三种（camelCase），渲染层只认前两种，
 * 结果每次都被判成「余额返回为空」→ 界面永远显示查询失败。这里 snake_case /
 * camelCase 都收，哪一侧先改都不会再断。 */
function balanceNorm(res) {
  if (!res) return null;
  if (res.ok === false) return null;
  let d = res;
  if (res.data && typeof res.data === "object" && !Array.isArray(res.data)) d = res.data;
  const pick = (b, snake, camel) => (b && (b[snake] != null ? b[snake] : b[camel]));
  const arr = (x) => (Array.isArray(x) ? x : null);
  const raw =
    arr(d.balance_infos) || arr(res.balance_infos) || arr(d.balances) || arr(res.balances) || [];
  const list = raw.map((b) => ({
    currency: String((b && b.currency) || "CNY").toUpperCase(),
    total: Number(pick(b, "total_balance", "totalBalance")) || 0,
    granted: Number(pick(b, "granted_balance", "grantedBalance")) || 0,
    toppedUp: Number(pick(b, "topped_up_balance", "toppedUpBalance")) || 0,
  }));
  const totalRaw =
    d.total_balance != null
      ? d.total_balance
      : res.total_balance != null
        ? res.total_balance
        : d.totalBalance != null
          ? d.totalBalance
          : res.totalBalance;
  if (!list.length && totalRaw == null) return null;
  if (!list.length)
    list.push({
      currency: "CNY",
      total: Number(totalRaw) || 0,
      granted: Number(d.granted_balance != null ? d.granted_balance : d.grantedBalance) || 0,
      toppedUp: Number(d.topped_up_balance != null ? d.topped_up_balance : d.toppedUpBalance) || 0,
    });
  const main = list.find((x) => x.currency === "CNY") || list[0];
  const availRaw =
    res.isAvailable !== undefined
      ? res.isAvailable
      : d.is_available !== undefined
        ? d.is_available
        : res.is_available;
  return { available: availRaw !== false, list: list, main: main, at: Date.now() };
}

/* 取余额：force=true 跳过缓存；60s 内直接复用；失败按 5s→10s→…→5min 退避 */
function balanceGet(force) {
  const host = balanceHost();
  if (!host) return Promise.resolve(null);
  const api = (typeof window !== "undefined" && window && window.api) || null;
  if (!api || typeof api.apiDeepseekBalance !== "function") return Promise.resolve(null);
  const now = Date.now();
  if (!force && _dsBal.data && now - _dsBal.at < DS_BAL_TTL)
    return Promise.resolve(_dsBal.data);
  if (_dsBal.inflight) return _dsBal.inflight;
  if (!force && _dsBal.failCount) {
    const wait = Math.min(
      DS_BAL_BACKOFF_MAX,
      DS_BAL_BACKOFF_BASE * Math.pow(2, _dsBal.failCount - 1),
    );
    if (now - _dsBal.failAt < wait) return Promise.resolve(_dsBal.data || null);
  }
  const p = Promise.resolve()
    .then(() => api.apiDeepseekBalance({ baseUrl: host.baseUrl, apiKey: host.apiKey }))
    .then((res) => {
      const data = balanceNorm(res);
      if (!data) throw new Error("余额返回为空");
      _dsBal = { at: Date.now(), data: data, err: "", failAt: 0, failCount: 0, inflight: null };
      return data;
    })
    .catch((e) => {
      const cur = _dsBal || {};
      cur.inflight = null;
      cur.err = String((e && e.message) || e || "查询失败");
      cur.failAt = Date.now();
      cur.failCount = (costNum(cur.failCount) || 0) + 1;
      _dsBal = cur;
      return cur.data || null;
    });
  _dsBal.inflight = p;
  return p;
}

/* ============================================================
 * 三、DOM：余额 chip / line（无官方路由或没 key 时不显示）
 * ============================================================ */

function costI18n(s) {
  try {
    if (typeof I18n !== "undefined" && I18n && typeof I18n.t === "function") return I18n.t(s);
  } catch {}
  return s;
}

function balanceTimeText(ts) {
  const d = new Date(Number(ts) || Date.now());
  const p = (n) => (n < 10 ? "0" : "") + n;
  return p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
}

/* 把当前缓存状态画进 el（mode: 'chip' 紧凑 / 'line' 带赠送·充值明细） */
function renderBalance(el, mode) {
  if (!el || typeof document === "undefined") return;
  const b = _dsBal.data;
  const err = _dsBal.err;
  el.textContent = "";
  el.classList.toggle("err", !!err && !b);
  el.classList.toggle("loading", !b && !err);

  const label = document.createElement("span");
  label.className = "ds-bal-label";
  label.textContent = mode === "line" ? costI18n("DeepSeek 余额") : costI18n("余额");
  el.appendChild(label);

  const amt = document.createElement("span");
  amt.className = "ds-bal-amount";
  if (b && b.main) amt.textContent = fmtMoney(b.main.total, b.main.currency);
  else if (err) amt.textContent = "—";
  else amt.textContent = "…";
  if (err && !b) amt.title = err;
  el.appendChild(amt);

  if (mode === "line" && b && b.main) {
    const sub = document.createElement("span");
    sub.className = "ds-bal-sub";
    sub.textContent =
      costI18n("赠送") +
      " " +
      fmtMoney(b.main.granted, b.main.currency) +
      " · " +
      costI18n("充值") +
      " " +
      fmtMoney(b.main.toppedUp, b.main.currency);
    el.appendChild(sub);
  }

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "ds-bal-refresh";
  btn.title = costI18n("刷新余额");
  btn.textContent = "⟳";
  btn.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    amt.textContent = "…";
    balanceGet(true).then(
      () => renderBalance(el, mode),
      () => renderBalance(el, mode),
    );
  });
  el.appendChild(btn);

  const time = document.createElement("span");
  time.className = "ds-bal-time";
  if (b && b.at) time.textContent = costI18n("更新于") + " " + balanceTimeText(b.at);
  else if (err) time.textContent = costI18n("查询失败");
  else time.textContent = costI18n("未查询");
  el.appendChild(time);
}

/* 紧凑 chip：金额 + 刷新 + 取数时间 */
function balanceChip() {
  if (typeof document === "undefined" || !balanceHost()) return null;
  const el = document.createElement("span");
  el.className = "ds-bal-chip";
  renderBalance(el, "chip");
  balanceGet(false).then(
    () => renderBalance(el, "chip"),
    () => renderBalance(el, "chip"),
  );
  return el;
}

/* 整行：金额 + 赠送/充值明细 + 刷新 + 取数时间 */
function balanceLine() {
  if (typeof document === "undefined" || !balanceHost()) return null;
  const el = document.createElement("div");
  el.className = "ds-bal-line";
  renderBalance(el, "line");
  balanceGet(false).then(
    () => renderBalance(el, "line"),
    () => renderBalance(el, "line"),
  );
  return el;
}

/* ── 中转视频（HappyWan / Wan 3.0）按分辨率鲸圆币 + 人民币等价报价 ──────────────
 * 唯一计算口径：1 鲸圆币 = ¥0.02（或快照 coinYuan），折后每秒鲸圆币向上取整 ceil，
 * 等价人民币 = coinsPerSec * coinYuan；480P / 720P / 1080P 分别返回并展示。 */
function costRelayVideoQuote(prov, modelId, resolution, durationSec) {
  if (!prov || String(prov.source || "") !== "mtnode-relay") return null;
  const meta =
    (typeof MtRelay !== "undefined" && MtRelay && typeof MtRelay.meta === "function"
      ? MtRelay.meta(prov)
      : (prov.relay || {})) || {};
  const prices = meta.prices && typeof meta.prices === "object" ? meta.prices : {};
  const mid = String(modelId || "").trim();
  const pInfo = mid ? prices[mid] : null;
  if (!pInfo || pInfo.kind !== "video") return null;

  const coinYuan = Number(meta.coinYuan) > 0 ? Number(meta.coinYuan) : COIN_YUAN_FALLBACK;
  const ceilCoins = (y) => {
    const n = Number(y);
    return Number.isFinite(n) && n > 0 ? Math.ceil(n / coinYuan - 1e-9) : 0;
  };
  const tierOf = (resKey) => {
    const suf = resKey === "480P" ? "480p" : resKey === "720P" ? "720p" : "1080p";
    const explicitCoins = Number(pInfo["coinsPerSec" + suf]);
    const rawYuan = Number(pInfo["perSec" + suf]) || 0;
    const baseYuan = Number(pInfo["basePerSec" + suf]) || 0;
    const coinsPerSec = explicitCoins > 0 ? Math.ceil(explicitCoins - 1e-9) : ceilCoins(rawYuan);
    const yuanPerSec = baseYuan > 0 || explicitCoins > 0 ? coinsPerSec * coinYuan : rawYuan;
    return {
      res: resKey,
      coinsPerSec,
      yuanPerSec,
      yuanStr: yuanPerSec.toFixed(2),
      label: resKey + " " + coinsPerSec + " 鲸圆币/秒（¥" + yuanPerSec.toFixed(2) + "/秒）",
      shortLabel: resKey + " " + coinsPerSec + "币/s(¥" + yuanPerSec.toFixed(2) + ")",
    };
  };
  const tiers = {
    "480P": tierOf("480P"),
    "720P": tierOf("720P"),
    "1080P": tierOf("1080P"),
  };
  const resNorm = String(resolution || "720P").toUpperCase();
  const selRes = tiers[resNorm] ? resNorm : "720P";
  const sel = tiers[selRes];
  const rawDur = durationSec == null || durationSec === "" ? 5 : Number(durationSec);
  const maxDur = /wan3\.0/i.test(mid) ? 30 : 45;
  const isAuto = !Number.isFinite(rawDur) || rawDur <= 0;
  const dur = isAuto ? maxDur : Math.max(2, Math.min(maxDur, Math.round(rawDur)));
  const estCoins = sel.coinsPerSec * dur;
  const estYuan = estCoins * coinYuan;
  const totalYuan = Number(meta.totalYuan != null ? meta.totalYuan : meta.balanceYuan) || 0;
  const balCoins =
    typeof MtCoin !== "undefined" && MtCoin && typeof MtCoin.balanceTextOfYuan === "function"
      ? MtCoin.balanceTextOfYuan(totalYuan)
      : String(Math.round(totalYuan / coinYuan));
  const discount = Number(pInfo.discount) > 0 ? Number(pInfo.discount) : 1;
  const tierLine = tiers["480P"].shortLabel + " · " + tiers["720P"].shortLabel + " · " + tiers["1080P"].shortLabel;
  const estimateLine = isAuto
    ? selRes + " 自动时长（按上限 " + maxDur + "s 预扣 " + estCoins + " 鲸圆币 / 等价 ¥" + estYuan.toFixed(2) + "，完结按实秒退差）"
    : selRes + " × " + dur + "s = " + estCoins + " 鲸圆币（等价 ¥" + estYuan.toFixed(2) + "）";
  return {
    modelId: mid,
    discount,
    coinYuan,
    tiers,
    selRes,
    sel,
    durationSec: dur,
    isAuto,
    maxDur,
    estCoins,
    estYuan,
    totalYuan,
    balCoins,
    insufficient: totalYuan + 1e-9 < estYuan,
    blocked: !!meta.blocked,
    tierLine,
    selectedRateLine: sel.label,
    estimateLine,
    resOptionLabel: (r) => {
      const t = tiers[String(r || "").toUpperCase()];
      return t ? t.res + "（" + t.coinsPerSec + " 鲸圆币/秒 · ¥" + t.yuanStr + "/秒）" : String(r || "");
    },
  };
}
if (typeof window !== "undefined") {
  window.costRelayVideoQuote = costRelayVideoQuote;
}
