"use strict";
/* ============ dsh agent 能力（契约见 dsh/DESIGN.md）============
   ⚠ 本段（dshProvider … dshRunMaxTokens 共 46 个全局函数）在 renderer/app.js 里
   有一份**逐字同步的第二份**，两份的唯一差别是加载次序：index.html 里 app.js 先加载、
   本文件后加载 → 运行期生效的是本文件这一份。改这里必须同步改 app.js 那一份。
   历史上两边漂移过一次（图像节点的图像输入、isSuperLikeNode 的 tool 变体、
   save_pdf 默认名三处只写在 app.js 侧 → 三个修复运行期完全没生效），修好后由
   test/smoke-workspace-project.js [7] 与 test/smoke-resume-on-retry.js [6c] 钉住「两份逐字一致」。
   行尾一律 LF（本目录其余渲染层文件都是 LF，行尾不同会让上面那条闸门恒红）。 */

/* agent 能力走 DeepSeek 路由：取第一个 **未停用** 的 DeepSeek 兼容文本服务商。
   返回的是一份浅拷贝，models 已过白 / 黑名单 —— 拿到的模型清单就是「真正可选」的那份，
   会话 / 助手 / 开发节点的下拉不必各自再过滤；这家服务商被停用时返回 null（该路由不出现，
   设置里它照旧可见、可编辑、可恢复）。 */
function dshProvider() {
  const provs = (S.config && S.config.providers) || [];
  const pf =
    typeof providerSelectableModels === "function" ? providerSelectableModels : null;
  const off = typeof providerDisabled === "function" ? providerDisabled : null;
  for (const p of provs) {
    if (p.type !== "text_openai" || !p.baseUrl) continue;
    if (off && off(p)) continue;
    try {
      const host = new URL(p.baseUrl).hostname.toLowerCase();
      if (host.includes("deepseek"))
        return pf ? Object.assign({}, p, { models: pf(p) }) : p;
    } catch {}
  }
  return null;
}

/* 智能路由 → 配置里的文本服务商（校验 API Key / 展示名称） */
function providerForAgentRoute(route) {
  const r = String(route || "deepseek-official").trim() || "deepseek-official";
  if (r === "deepseek-official") return dshProvider();
  if (r.startsWith("mtnode_")) {
    const id = r.slice("mtnode_".length);
    return (
      ((S.config && S.config.providers) || []).find(
        (p) => p.id === id && p.type === "text_openai",
      ) || null
    );
  }
  return null;
}

/* 默认智能路由：优先其它文本服务商；无可用时再回退 DeepSeek 官方 */
function defaultAgentProviderRoute() {
  const mt = mtnodePiProviders();
  if (mt.length) return "mtnode_" + mt[0].route;
  const dp = dshProvider();
  if (dp && String(dp.apiKey || "").trim()) return "deepseek-official";
  return "deepseek-official";
}

/** 与画布助手一致：优先 assistProvider，再 API 模式 providerId，最后默认路由 */
function preferredAgentProviderRoute() {
  const routes = agentRouteOptions();
  const assist = String(
    S.assistProvider || (S.config && S.config.assistProvider) || "",
  ).trim();
  if (assist && routes.has(assist)) return assist;
  const firstText = (S.config.providers || []).find(
    (p) => p && p.type === "text_openai",
  );
  const fromApi = agentRouteFromProviderId(firstText && firstText.id);
  if (fromApi && routes.has(fromApi)) return fromApi;
  return defaultAgentProviderRoute();
}

function preferredAgentModelForRoute(route) {
  const assistModel = String(
    S.assistModel || (S.config && S.config.assistModel) || "",
  ).trim();
  if (assistModel && agentModelFitsRoute(route, assistModel)) return assistModel;
  const models = agentModelsForRoute(route);
  return models[0] || "";
}

/* ── 设置 · 默认模型的那几格（本次需求：那块已挪到设置整页第一块）────────────
   真源 = S.config.dsh.provider / model / effort（preset / compact 也在那一块里，
   各有自己的旧入口，不在这里解析）。这几个函数是「设置里到底选了什么」的唯一读法：
   设置页回显、新建会话播种、运行期兜底、助手栏镜像都走它们，别处不再各自翻 config 的键。

   · provider 为空 = 没选过 → 跟随本机生效的默认智能路由（preferredAgentProviderRoute，
     与旧口径一致，不硬编码 deepseek）；选过但已不可用（服务商被停用 / 删掉）同样跟随。
   · model 为空 = 没选过 → 由调用点决定（运行期落到该服务商清单第一只，设置页回显同一只）。
   · effort 缺省 high（与会话 / 助手的历史默认一致）。 */
function dshDefaultProviderRoute() {
  const cfg = (S && S.config && S.config.dsh) || {};
  const want = String(cfg.provider || "").trim();
  if (want) {
    try {
      if (agentRouteOptions().has(want)) return want;
    } catch (_) {}
  }
  try {
    return String(preferredAgentProviderRoute() || "") || "deepseek-official";
  } catch (_) {
    return "deepseek-official";
  }
}
function dshDefaultModelValue() {
  const cfg = (S && S.config && S.config.dsh) || {};
  return String(cfg.model || "").trim();
}
function dshDefaultEffortValue() {
  const cfg = (S && S.config && S.config.dsh) || {};
  const v = String(cfg.effort || "").trim();
  try {
    return normalizeAgentEffort(v || "high");
  } catch (_) {
    return v || "high";
  }
}
function dshDefaultPresetValue() {
  const cfg = (S && S.config && S.config.dsh) || {};
  const v = String(cfg.preset || "").trim();
  if (v) return v;
  return typeof AGENT_PRESET_DEFAULT === "string" ? AGENT_PRESET_DEFAULT : "";
}

/* ═══════════ 「默认模型」（设置 · 整页第一块）—— 全应用唯一一份解析 ═══════════
   用户在设置 · 默认模型（设置整页第一块）里填的提供商 / 模型 / 思考强度 = S.config.dsh.provider / model / effort（
   app-settings.js 的 modelSel 写的就是这一格），这里给出「此刻到底用哪一只」与
   「用不了时该说什么」的唯一口径。工具构建（方案生成 / 开发会话 / 工具运行 / 节点
   头部 🤖 按钮）一律按它取值，不再各拿 preferredAgentModelForRoute（那条链读的是
   S.assistModel，与设置里的默认模型可以不一致 —— 这正是「工具用的模型与设置不符」）。

   三条纪律（用户口径）：
     · 不静默回落：这一格为空、或那只模型在本机任何服务商里都找不到、或它能挂的服务商
       全被停用 / 没填 Key —— 一律报错并指路「设置 · 默认模型」，绝不偷偷
       换成别的模型；
     · 只在运行期算生效值：不往节点写 aiModel / aiProvider（改设置后所有未自选的节点
       立刻跟着变，不会留下「新建时补种的那一份旧默认」）；
     · 路由优先用设置里选的提供商（没选过 → 本机默认智能路由 preferredAgentProviderRoute），
       只有当这只模型压根不属于那条路由时才改成它所属的路由。 */

/* 这只模型能不能挂在这条路由上：路由不在本机 / 该路由清单里没有它 → 不能。 */
function dshModelFitsRouteNow(route, model) {
  const m = String(model || "").trim();
  if (!m) return false;
  let models = [];
  try {
    models =
      typeof agentModelsForRoute === "function"
        ? agentModelsForRoute(route) || []
        : [];
  } catch (_) {
    models = [];
  }
  if (!models.length) return false;
  const low = m.toLowerCase();
  return models.some((x) => {
    const s = String(x);
    return s === m || s.toLowerCase() === low || s.endsWith("/" + low) || s.endsWith(low);
  });
}

/* 本机此刻「可挂这只模型的智能路由」清单（同一条路由只出一次，顺序 = 候选优先级）：
   ① 设置里的提供商（没选过 / 已不可用 → 本机生效的默认智能路由，不改用户的服务商）；
   ② 路由反查真源 devRouteOfModel（模型只登记在别家时把服务商一并拨正）；
   ③ 兜底：本机默认路由。 */
function dshDefaultModelRoutes(model) {
  const m = String(model || "").trim();
  const out = [];
  const push = (r) => {
    const s = String(r || "").trim();
    if (!s || out.indexOf(s) >= 0) return;
    if (!dshModelFitsRouteNow(s, m)) return;
    out.push(s);
  };
  try {
    if (typeof dshDefaultProviderRoute === "function")
      push(dshDefaultProviderRoute());
    else if (typeof preferredAgentProviderRoute === "function")
      push(preferredAgentProviderRoute());
  } catch (_) {}
  try {
    if (typeof devRouteOfModel === "function") push(devRouteOfModel(m));
  } catch (_) {}
  try {
    if (typeof defaultAgentProviderRoute === "function") push(defaultAgentProviderRoute());
  } catch (_) {}
  return out;
}

/* 解析结果（不抛）：{ ok, route, model, reason } —— reason 只在 ok=false 时有值，
   是给用户看的一句话（含指路）。凡是「要真的拿默认模型去跑」的入口都走这里。 */
function dshDefaultModelPick() {
  const cfg = (S && S.config && S.config.dsh) || {};
  const model = String(cfg.model || "").trim();
  if (!model)
    return {
      ok: false,
      route: "",
      model: "",
      reason: I18n.t(
        "默认模型还没设置：请到 设置 · 默认模型 里选一只模型（工具构建、工具开发会话与工具运行都用它）。",
      ),
    };
  const routes = dshDefaultModelRoutes(model);
  if (!routes.length)
    return {
      ok: false,
      route: "",
      model: model,
      reason: I18n.t(
        "默认模型「{model}」在本机不可用（服务商里没有这只模型，或它所属的服务商被停用 / 没填 API Key）：请到 设置 · 默认模型 里重选。",
        { model: model },
      ),
    };
  return { ok: true, route: routes[0], model: model, reason: "" };
}

/* 同上，ok=false 时抛错（消息里已指路）。需要「拿到就用」的调用点走这个。 */
function dshDefaultModelRoute() {
  const pick = dshDefaultModelPick();
  if (!pick.ok) throw new Error(pick.reason || I18n.t("默认模型不可用"));
  return { provider: pick.route, model: pick.model };
}

/* 是否为 OpenAI Codex CLI Agent 服务商（engine === "codex_cli"） */
function isCodexCliProvider(p) {
  return !!(p && String(p.engine || "").trim() === "codex_cli");
}
/* 文本服务商是否具备 Agent 调用凭据（Codex CLI 的 cli_login 模式可免填 API Key） */
function providerHasAgentCreds(p) {
  if (!p) return false;
  if (isCodexCliProvider(p) && String(p.authMode || "").trim() === "cli_login") return true;
  return !!String(p.apiKey || "").trim();
}

/** 原 API 模式 providerId → 智能路由（DeepSeek 配置走官方路由，其余走 mtnode_） */
function agentRouteFromProviderId(providerId) {
  const id = String(providerId || "").trim();
  if (!id) return "";
  const p = (S.config.providers || []).find(
    (x) => x.id === id && x.type === "text_openai",
  );
  if (!p || !providerHasAgentCreds(p)) return "";
  const isCodex = isCodexCliProvider(p);
  let host = "";
  try {
    host = new URL(p.baseUrl || "").hostname.toLowerCase();
  } catch {}
  if (!isCodex && host.includes("deepseek")) return "deepseek-official";
  const needBase = !(isCodex && String(p.authMode || "").trim() === "cli_login");
  if ((needBase && !String(p.baseUrl || "").trim()) || !(p.models || []).length) return "";
  return "mtnode_" + (p.id || "");
}

function agentRouteOptions() {
  const routes = new Set();
  /* DeepSeek 官方路由：配置里那家 DeepSeek 服务商被停用时它一并消失 */
  const dsOk =
    typeof deepseekRouteSelectable === "function"
      ? deepseekRouteSelectable(S.config)
      : true;
  if (dsOk) routes.add("deepseek-official");
  for (const p of mtnodePiProviders()) routes.add("mtnode_" + p.route);
  /* 余额中转兜底：官方没 Key 且中转可用 → 把中转路由排到最前（本 Set 的顺序 =
     候选优先级，取首个路由的调用点因此缺省落到中转，而不是官方）。
     判据只写在 renderer/app-deepseek-onboard.js 的 relayDefaultRoute。 */
  let relayRoute = "";
  try {
    relayRoute =
      typeof relayDefaultRoute === "function" ? String(relayDefaultRoute() || "") : "";
  } catch (_) {
    relayRoute = "";
  }
  if (relayRoute && routes.has(relayRoute)) {
    const ordered = new Set([relayRoute]);
    routes.forEach((r) => ordered.add(r));
    return ordered;
  }
  return routes;
}

/* 这条路由对应的服务商只是被「停用」，而不是被删掉 / 改名。
   停用只把它从选择器里收起来：节点上早就绑着它的**不能因此被改到别家** ——
   syncAgentProviderRoute 只在路由真的不存在时才兜底换路由，这里把「停用」摘出去，
   用户取消勾选后原样生效（配置与密钥一直都在）。 */
function agentRouteDisabled(route) {
  const r = String(route || "").trim();
  if (!r) return false;
  if (r === "deepseek-official")
    return (
      typeof deepseekRouteSelectable === "function" &&
      !deepseekRouteSelectable(S.config)
    );
  if (r.indexOf("mtnode_") !== 0) return false;
  const id = r.slice("mtnode_".length);
  const p = ((S.config && S.config.providers) || []).find(
    (x) => x && String(x.id || "") === id,
  );
  return !!(
    p &&
    typeof providerDisabled === "function" &&
    providerDisabled(p)
  );
}

/* 全部可选「模型提供商 / 服务商」分组：[{ id: 智能路由, name: 服务商显示名, models: [模型 id] }]。
   模型选择处加「模型提供商」选项的唯一真源（会话输入区菜单 / 开发节点 Agent 设定 /
   AI 调用弹层都取它）：同一批服务商只在这里列一次，别处不再各拼一份名单。
   deepseek-official 的显示名 = 配置里那家 DeepSeek 服务商的名字，取不到才退回「DeepSeek 官方」；
   没配 API Key / 没模型的 mtnode 服务商不进清单（与 agentRouteOptions 同口径）。 */
function agentRouteGroupsNow() {
  const out = [];
  try {
    const dp = dshProvider();
    /* 官方路由被停用（配置里那家 DeepSeek 服务商 disabled）时整条不进清单 */
    const dsOk =
      typeof deepseekRouteSelectable === "function"
        ? deepseekRouteSelectable(S.config)
        : true;
    if (dsOk)
      out.push({
        id: "deepseek-official",
        name: (dp && dp.name) || I18n.t("DeepSeek 官方"),
        models: agentModelsForRoute("deepseek-official").map(String),
      });
  } catch (_) {}
  try {
    for (const p of mtnodePiProviders()) {
      out.push({
        id: "mtnode_" + p.route,
        name: p.name || p.route,
        models: (p.models || []).map(String),
      });
    }
  } catch (_) {}
  return out;
}

function agentModelFitsRoute(route, model) {
  const m = String(model || "").trim();
  if (!m) return false;
  const models = agentModelsForRoute(route);
  if (!models.length) return true;
  if (models.includes(m)) return true;
  return models.some(
    (x) =>
      x.toLowerCase() === m.toLowerCase() ||
      x.endsWith("/" + m) ||
      x.endsWith(m),
  );
}

/**
 * 智能节点：仅补全空路由；DeepSeek 路由与模型明显不匹配时改路由（非改模型）。
 * 不强行把已选本地/其它模型换成 DeepSeek。
 */
function syncAgentProviderRoute(node, opts) {
  opts = opts || {};
  if (!node || !isDshTask(node)) return null;
  const routes = agentRouteOptions();
  const fromApi = agentRouteFromProviderId(node.providerId);
  const prevRoute = String(node.provider || "").trim();
  const prevModel = String(node.model || "").trim();
  let route = prevRoute;

  if (!route || !routes.has(route)) {
    /* 只是被停用 ⇒ 保持原路由不动（运行时照旧按原配置走），也不动模型；
       路由真的不存在（服务商被删 / 改 id）才回退到可用路由 */
    if (route && agentRouteDisabled(route)) {
      /* 保持 route 不变 */
    } else if (fromApi && routes.has(fromApi)) route = fromApi;
    else route = preferredAgentProviderRoute();
  }

  if (
    route === "deepseek-official" &&
    prevModel &&
    !agentModelFitsRoute("deepseek-official", prevModel) &&
    fromApi &&
    fromApi !== "deepseek-official" &&
    routes.has(fromApi)
  ) {
    route = fromApi;
  }

  let dirty = false;
  if (route && node.provider !== route) {
    node.provider = route;
    node.vision = null;
    dirty = true;
  }
  if (!prevModel) {
    const pick =
      preferredAgentModelForRoute(node.provider || route) ||
      (agentModelsForRoute(node.provider || route)[0] || "");
    if (pick && node.model !== pick) {
      node.model = pick;
      node.vision = null;
      dirty = true;
    }
  }

  if (dirty && opts.save) scheduleSave(true);
  return { route: node.provider, model: node.model };
}

/* 智能能力永久启用(1.1.0 起不再提供关闭开关) */
function dshEnabled() {
  return true;
}

/* 能否使用 agent 能力；不可用时给出面向用户的原因(其他文本服务商同样支持) */
function dshSupported() {
  const provs = (S.config && S.config.providers) || [];
  const hasKey = provs.some(
    (p) => p.type === "text_openai" && providerHasAgentCreds(p),
  );
  if (!hasKey) {
    /* 一个带 Key 的文本服务商都没有（典型：DeepSeek 官方还没填 Key）→ 就地弹图文引导窗
       （renderer/app-deepseek-onboard.js）。以前这里只回一句 reason，调用方 toast 一下就完了，
       用户看不到该去哪儿拿 Key；会话发送 / 节点运行 / 助手全都先撞这条闸，引导必须在这里弹。 */
    try {
      if (typeof dsEnsureModelReady === "function")
        dsEnsureModelReady("deepseek-official");
      else if (typeof dsOpenOnboard === "function") dsOpenOnboard();
    } catch (_) {}
    return {
      ok: false,
      reason: I18n.t("未配置带 API Key 的文本服务商（设置 · API/配置 → 模型服务）"),
    };
  }
  return { ok: true, provider: dshProvider() };
}

/* 模型下拉标签:视觉模型带「图」标记 */
function modelLabel(m, vis) {
  const base = m.name && m.name !== m.id ? m.id + " · " + m.name : m.id;
  return base + (vis && vis.has(m.id) ? I18n.t(" 图") : "");
}

/* 节点默认工作目录，优先级：节点/会话手填目录 > 画布项目根（开发节点 devPath 单一真源，
   见 devProjectRootOf；多根歧义时另置 S.devProjectRootAmbiguous = true 供 UI 提示）>
   画布统一目录 wf.workspace > 应用默认数据目录。
   ⚠ 同名副本有两份：renderer/app.js 与 renderer/app-agent.js（后者后加载生效），
   两份必须与 devProjectRootOf 保持同一逻辑，任何改动都要逐字同步。 */
function dshWorkspaceOf(node) {
  const manual = node && (node.agentWorkspace || node.workspace);
  if (manual) return manual;
  const projRoot = devProjectRootOf();
  if (projRoot) return projRoot;
  if (S.wf && S.wf.workspace) return S.wf.workspace;
  return S.dshWorkspaceFallback || "";
}

/* ── 图像输入与视觉模型(智能任务节点连接图像时) ── */
function modelIsVision(m) {
  return !!(m && Array.isArray(m.input) && m.input.includes("image"));
}
/* 供应商的目录来源(与网关 catalogIdOf 同款判定):优先用保存的 source,
   缺失时按 baseURL + 模型集回查 pi-ai 目录(老配置/手填目录服务商也能识别)。 */
function catalogSourceOf(p) {
  if (!p) return "";
  if (p.source) return p.source;
  const base = String(p.baseUrl || "").trim().toLowerCase().replace(/\/+$/, "");
  const ids = new Set((Array.isArray(p.models) ? p.models : []).map((m) => String(m)));
  if (!base || !ids.size) return "";
  const c = S.providerCatalog || { deepseek: [], piai: [] };
  let best = "";
  let bestCount = 0;
  for (const prov of c.piai || []) {
    let hit = false;
    let count = 0;
    for (const m of prov.models || []) {
      if ((m.api || "openai-completions") !== "openai-completions") continue;
      const mb = String(m.baseUrl || "").trim().toLowerCase().replace(/\/+$/, "");
      if (mb && mb === base) hit = true;
      if (ids.has(m.id)) count++;
    }
    /* 部分命中即可（用户可能另加了目录外自定义模型），取重合最多的目录源 */
    if (!hit || count === 0) continue;
    if (count > bestCount) {
      best = prov.id;
      bestCount = count;
    }
  }
  return best;
}
/* 全目录视觉模型索引：id → 目录条目（跨服务商回查） */
function visionModelIndex() {
  const c = S.providerCatalog || { deepseek: [], piai: [] };
  const map = new Map();
  for (const m of c.deepseek || []) {
    if (modelIsVision(m)) map.set(m.id, m);
  }
  for (const prov of c.piai || []) {
    for (const m of prov.models || []) {
      if (modelIsVision(m)) map.set(m.id, m);
    }
  }
  return map;
}
/* 该供应商可用的视觉模型（顺序 = 用户模型列表优先级）：
   1) 目录源中的视觉模型 ∩ 已保存模型列表（按已保存顺序）
   2) 已保存模型 id 在任意目录中标为视觉
   3) 服务商自带 vision 标记时，已保存模型全部作为候选（手填服务商） */
function visionModelsForProvider(providerId) {
  const c = S.providerCatalog || { deepseek: [], piai: [] };
  if (providerId === "deepseek-official")
    return (c.deepseek || []).filter(modelIsVision);
  const pid = String(providerId || "").replace(/^mtnode_/, "");
  const p = (S.config.providers || []).find((x) => x.id === pid);
  if (!p) return [];
  const modelIds = Array.isArray(p.models) ? p.models.map(String) : [];
  const byId = new Map();
  const src = catalogSourceOf(p);
  const pp = src ? (c.piai || []).find((x) => x.id === src) : null;
  for (const m of (pp && pp.models) || []) {
    if (modelIsVision(m) && m.id) byId.set(String(m.id), m);
  }
  if (!byId.size) {
    const idx = visionModelIndex();
    for (const id of modelIds) {
      const m = idx.get(id);
      if (m) byId.set(String(id), m);
    }
  }
  const out = [];
  const seen = new Set();
  for (const id of modelIds) {
    const m = byId.get(id);
    if (!m || seen.has(id)) continue;
    seen.add(id);
    out.push(m);
  }
  if (!out.length && p.vision && modelIds.length) {
    for (const id of modelIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ id, name: id, input: ["text", "image"] });
    }
  }
  return out;
}

/* 节点已连接的图像输入节点（含全局节点广播） */
function imageInputsOf(node, idx) {
  const out = [];
  const seen = new Set();
  const pushImg = (src) => {
    if (!src || seen.has(src.id)) return;
    if (
      src.kind !== "input_image" &&
      src.kind !== "proc_image" &&
      src.kind !== "flux3klein_gen" &&
      src.kind !== "qwenimage_gen" &&
      src.kind !== "krea2_gen" &&
      src.kind !== "mossimage_gen" &&
      src.kind !== "image_upscale"
    )
      return;
    seen.add(src.id);
    out.push({
      id: src.id,
      title: itemTitleOf(src, idx == null ? 0 : idx) || src.title || I18n.t("图像"),
    });
  };
  for (const w of wiresTo(node.id)) pushImg(nodeById(w.from));
  /* 全局广播图像：只有任务/提示词里明文 @ 命中的来源才算已连接图像输入 */
  for (const src of globalRefSourcesForRun(node, procPromptForRun(node)))
    pushImg(src);
  return out;
}

/* 智能任务实际携带的图像路径。
   批量逐条运行时只带「当前条目」对应图像，避免 N 次运行各塞入全部 N 张 → N² token。
   聚合 / 非批量：可带上已连接源的全部图像。 */
function collectTaskImagePaths(node, spec, idx) {
  const out = [];
  const push = (p) => {
    if (p && typeof p === "string" && !out.includes(p)) out.push(p);
  };
  const i = idx == null ? 0 : idx;
  const perItem = !!(node && isBatch(node) && node.batchMode !== "agg");
  for (const w of wiresTo(node.id)) {
    const src = nodeById(w.from);
    if (!src) continue;
    if (isSuperLikeNode(src)) {
      const portIdx = Number(w.fromIndex || 0);
      if (perItem) {
        const v = valueForInput(src, portIdx, node);
        if (v && v.kind === "image" && v.path) push(v.path);
      } else {
        for (const it of allImageItems(src, node, portIdx)) push(it.path);
      }
      continue;
    }
  }
  for (const n of imageInputsOf(node, i)) {
    const src = nodeById(n.id);
    if (!src) continue;
    if (perItem) {
      const v = valueForInput(src, i, node);
      if (v && v.kind === "image" && v.path) push(v.path);
      continue;
    }
    for (const it of allImageItems(src, node)) push(it.path);
  }
  for (const p of (spec && spec.images) || []) push(p);
  return out;
}

/* 其他已配置供应商中的视觉模型候选(排除当前供应商；含 DeepSeek 官方) */
function visionCandidatesForNode(node) {
  const curProv = node.provider || "deepseek-official";
  const out = [];
  const pushRoute = (provider, providerName) => {
    if (provider === curProv) return;
    for (const m of visionModelsForProvider(provider)) {
      out.push({
        provider,
        providerName: providerName || provider,
        model: m.id,
        modelName: m.name || m.id,
      });
    }
  };
  /* 官方路由对应的 DeepSeek 服务商被停用 ⇒ 这条候选整体不列（与各处选择器同口径） */
  const dsOk =
    typeof deepseekRouteSelectable === "function"
      ? deepseekRouteSelectable(S.config)
      : true;
  if (dsOk)
    pushRoute(
      "deepseek-official",
      providerDisplayName("deepseek-official"),
    );
  for (const p of S.config.providers || []) {
    if (p.type && p.type !== "text_openai") continue;
    /* 停用的服务商不进这张候选表（设置里它照旧可见、可编辑、可恢复） */
    if (typeof providerDisabled === "function" && providerDisabled(p)) continue;
    /* 无 Key 的不列入（无法实际调用）；与 mtnode 路由一致 */
    if (!String(p.apiKey || "").trim()) continue;
    pushRoute("mtnode_" + p.id, p.name || p.id);
  }
  return out;
}

/* 确认改用视觉模型(确认后写入 node.vision 持续使用,不再询问) */
function confirmVisionSwitch(node, cands, curModel) {
  return new Promise((resolve) => {
    openOverlay(I18n.t("图像输入需要视觉模型"));
    overlayPersistent = true;
    const body = $("#ovBody");
    const hint = document.createElement("div");
    hint.className = "settings-hint";
    hint.textContent =
      I18n.t("当前选择的模型「") +
      (curModel || I18n.t("未选择")) +
      I18n.t("」不支持识图。以下已保存的视觉模型可选，是否改用？");
    body.appendChild(hint);
    const sel = document.createElement("select");
    sel.className = "n-field";
    sel.style.width = "100%";
    for (let i = 0; i < cands.length; i++) {
      const cd = cands[i];
      const o = document.createElement("option");
      o.value = String(i);
      o.textContent =
        cd.providerName + " · " + (cd.modelName || cd.model) + I18n.t(" 图");
      sel.appendChild(o);
    }
    body.appendChild(sel);
    const note = document.createElement("div");
    note.className = "settings-hint";
    note.textContent =
      I18n.t("确认后将一直使用该供应商 / 模型处理本节点的图像任务（在节点 API 面板更换供应商或模型后重新询问）。");
    body.appendChild(note);
    const foot = $("#ovFoot");
    const cancel = document.createElement("button");
    cancel.className = "mini";
    cancel.textContent = I18n.t("不使用");
    cancel.onclick = () => {
      node.vision = { declined: true };
      scheduleSave();
      closeOverlay();
      resolve(false);
    };
    const ok = document.createElement("button");
    ok.className = "mini primary";
    ok.textContent = I18n.t("确认使用");
    ok.onclick = () => {
      const cd = cands[Number(sel.value)] || cands[0];
      if (!cd) {
        closeOverlay();
        resolve(false);
        return;
      }
      node.vision = { provider: cd.provider, model: cd.model };
      scheduleSave(true);
      closeOverlay();
      resolve(true);
    };
    foot.appendChild(cancel);
    foot.appendChild(ok);
  });
}

/* 供应商显示名(用于视觉询问文案) */
function providerDisplayName(provider) {
  if (provider === "deepseek-official") {
    const dp = dshProvider();
    return (dp && dp.name) || I18n.t("DeepSeek 官方");
  }
  if (String(provider || "").startsWith("mtnode_")) {
    const mp = mtnodePiProviders().find(
      (x) => "mtnode_" + x.route === provider,
    );
    return (mp && mp.name) || provider;
  }
  return provider || I18n.t("当前");
}

/* 图像运行决策（去闸）：默认就相信当前模型能识图，直接把它交给本轮请求。
   - 不再判「有没有已保存的视觉模型」，也不再弹「切到视觉模型」窗、不自动改 node.provider / node.model；
   - 真不吃图片时由上游 API 报错，调用方按原样带出（「当前模型不支持图片输入」+ 上游报错）；
   - 智能节点(agent_task / 文本智能模式) → 靠 mtnode_vision 识图，不下发视觉路由（不把图片塞进主模型提示词）；
   - 返回 null = 没有可指定的当前模型（按调用方的默认路由跑）。 */
async function resolveVisionForRun(node) {
  /* 智能节点：靠 mtnode_vision 识图，不切换主模型、不弹窗 */
  if (isDshTask(node)) return null;
  const curProv = node.provider || "deepseek-official";
  const cur = String(node.model || "").trim();
  if (!cur) return null;
  return { provider: curProv, model: cur };
}

/* 工作流级统一工作目录(设置后所有智能节点只读继承) */
function wfWorkspace() {
  return (S.wf && S.wf.workspace) || "";
}

/* 保存路径：绝对路径原样使用；相对路径相对于顶栏工作目录解析。
   有工作目录时新建保存节点默认写相对路径，改工作目录即可统一切换落盘位置。 */
function isAbsPath(p) {
  try {
    return !!(window.api && window.api.pathIsAbsolute && window.api.pathIsAbsolute(p));
  } catch {
    const s = String(p || "");
    return /^[a-zA-Z]:[\\/]/.test(s) || s.startsWith("\\\\") || (s.startsWith("/") && !s.startsWith("//"));
  }
}
function joinPath(...parts) {
  if (window.api && window.api.pathJoin) return window.api.pathJoin(...parts);
  return parts.filter((x) => x != null && String(x) !== "").join("/").replace(/\/+/g, "/");
}
function relPath(from, to) {
  if (window.api && window.api.pathRelative) return window.api.pathRelative(from, to);
  return String(to || "");
}
function resolveSavePath(p, node) {
  const raw = String(p || "").trim();
  if (!raw) return { ok: false, code: "empty" };
  const applyBatchPath = (abs) => {
    if (
      node &&
      typeof window !== "undefined" &&
      window.MTBatch &&
      typeof window.MTBatch.activeBatchCtxFor === "function"
    ) {
      const bctx = window.MTBatch.activeBatchCtxFor(node);
      if (bctx) return window.MTBatch.resolveBatchOutputPath(abs, bctx);
    }
    return abs;
  };
  if (isAbsPath(raw)) return { ok: true, path: applyBatchPath(raw) };
  const rel = node
    ? applySuperRelToPath(node, raw)
    : raw.replace(/\\/g, "/");
  const base = String(wfWorkspace() || "").trim();
  if (!base) return { ok: false, code: "no_ws", path: rel };
  return { ok: true, path: applyBatchPath(joinPath(base, rel)) };
}
/* 若绝对路径落在工作目录内，存成相对路径（正斜杠），便于换工作目录时统一切换 */
function preferRelativeSavePath(p) {
  const raw = String(p || "").trim();
  if (!raw) return "";
  if (!isAbsPath(raw)) return raw.replace(/\\/g, "/");
  const base = String(wfWorkspace() || "").trim();
  if (!base) return raw;
  const rel = relPath(base, raw);
  if (!rel || rel === "" || rel.startsWith("..") || isAbsPath(rel)) return raw;
  return String(rel).replace(/\\/g, "/");
}
function ensureDefaultSavePath(node) {
  if (!isSaveNode(node)) return;
  if (String(node.savePath || "").trim()) {
    applySavePathExt(node);
    return;
  }
  /* PDF 生成不预填路径：它的默认名 = **输入节点**的标题，而且接上之前根本取不到那个名字
     （见 saveDestBaseAbs / pdfDefaultNameOf）。预填成「PDF生成.pdf」反而盖住正确默认名。 */
  if (node.kind === "save_pdf") return;
  if (!String(wfWorkspace() || "").trim() && !mediaGenOfBoundSave(node)) return;
  /* 默认文件名不带后缀：后缀等输入内容类型定下来再决定（未定就写原样，落盘前不猜） */
  const base = safeFile(node.title || "output");
  node.savePath = applySuperRelToPath(node, base);
}
function savePathResolveError(code) {
  if (code === "no_ws")
    return I18n.t("相对路径需要先设置工作目录（顶栏），或改用绝对路径");
  return I18n.t("请先指定保存路径（可用「浏览」选择）");
}

/* dsh 指标格式化：与 dsh 客户端一致的表达,如
   "6 轮 · 329 步 | LLM 63m49s · 工具调用 10m46s | 首 token 平均 3.5s · 91 tok/s | 缓存命中 100% | 输入 90.5M tok · 输出 243K tok · 子代理 2 · 后台任务 1" */
function fmtDur(ms) {
  if (!(ms > 0)) return "0s";
  const s = Math.round(ms / 1000);
  if (s < 60) return s + "s";
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? m + "m" + r + "s" : m + "m";
}
function fmtTok(n) {
  n = Number(n) || 0;
  if (n >= 1e6) return (n / 1e6).toFixed(1) + "M";
  if (n >= 1e3) return Math.round(n / 1e3) + "K";
  return String(n);
}
function fmtDshMetrics(m) {
  if (!m) return "";
  const parts = [];
  parts.push((m.turns || 0) + I18n.t(" 轮 · ") + (m.steps || 0) + I18n.t(" 步"));
  parts.push("LLM " + fmtDur(m.llmMs) + I18n.t(" · 工具调用 ") + fmtDur(m.toolMs));
  if (m.firstTokenAvgMs > 0)
    parts.push(
      I18n.t("首 token 平均 ") + (m.firstTokenAvgMs / 1000).toFixed(1) + "s · " + Math.round(m.tokPerSec || 0) + " tok/s",
    );
  parts.push(I18n.t("缓存命中 ") + Math.round(m.cacheHitPct || 0) + "%");
  parts.push(
    I18n.t("输入 ") + fmtTok(m.inputTokens) + I18n.t(" tok · 输出 ") + fmtTok(m.outputTokens) + " tok",
  );
  if (m.subagents) parts.push(I18n.t("子代理 ") + m.subagents);
  if (m.jobs) parts.push(I18n.t("后台任务 ") + m.jobs);
  return parts.join(" | ");
}

/* footer:当前会话本轮 token 消耗统计。
   运行中按网关 usage 事件实时累积;完成后以 d.metrics 为准。 */
function currentSessionOrNull() {
  const list = agentSessions();
  const id = activeAgentId();
  return list.find((s) => s.id === id) || list[0] || null;
}
function fmtSessionFooterStat(m, running) {
  if (!m) return "";
  const parts = [];
  parts.push(
    I18n.t("输入 ") +
      fmtTok(m.inputTokens) +
      " · " +
      I18n.t("输出 ") +
      fmtTok(m.outputTokens) +
      " · " +
      I18n.t("推理 ") +
      fmtTok(m.reasoningTokens) +
      " tok",
  );
  if (!running) {
    if ((m.llmMs || 0) > 0) parts.push("LLM " + fmtDur(m.llmMs));
    if (m.tools && m.tools.length)
      parts.push(I18n.t("工具 ") + m.tools.length + I18n.t(" 次"));
  }
  return parts.join(" · ");
}
function sessionFooterTitle(st, m, running) {
  const rows = [];
  if (m) {
    rows.push((m.turns || 0) + I18n.t(" 轮 · ") + (m.steps || 0) + I18n.t(" 步"));
    if ((m.llmMs || 0) > 0)
      rows.push(
        "LLM " + fmtDur(m.llmMs) + I18n.t(" · 工具调用 ") + fmtDur(m.toolMs),
      );
    if ((m.firstTokenAvgMs || 0) > 0)
      rows.push(
        I18n.t("首 token 平均 ") + (m.firstTokenAvgMs / 1000).toFixed(1) + "s",
      );
    rows.push(I18n.t("缓存命中 ") + Math.round(m.cacheHitPct || 0) + "%");
    rows.push(
      I18n.t("输入 ") +
        fmtTok(m.inputTokens) +
        " · " +
        I18n.t("输出 ") +
        fmtTok(m.outputTokens) +
        " · " +
        I18n.t("推理 ") +
        fmtTok(m.reasoningTokens) +
        " tok",
    );
    /* 「上下文 X / Y tok」这行已移除（本次需求）：与 Token 报告重复。报告里的明细
       （逐轮 + 逐模型）自带 contextWindow，不必在这里再写一份「已用 / 窗口」。 */
    if (m.subagents) rows.push(I18n.t("子代理 ") + m.subagents);
    if (m.jobs) rows.push(I18n.t("后台任务 ") + m.jobs);
  }
  if (running) rows.push(I18n.t("运行中"));
  return rows.join("\n");
}
function renderSessionFooterStat() {
  const el = $("#statSession");
  if (!el) return;
  const st = currentSessionOrNull();
  if (!st) {
    el.textContent = "";
    el.title = I18n.t("当前会话本轮 token 消耗（运行会话后显示）");
    return;
  }
  const running = !!(st.running || liveNodeForSession(st));
  const m = st.metrics || st._usageLive || null;
  /* 会话累计（全部模型合计）后缀：状态栏一眼看到「这会话已经烧了多少」 */
  let cum = "";
  if (typeof tokViewTotals === "function") {
    const t = tokViewTotals(st);
    if (t.totalTokens > 0)
      cum =
        "  ·  " +
        I18n.t("本会话累计 ") +
        fmtTok(t.totalTokens) +
        " tok · " +
        I18n.t("缓存命中 ") +
        Math.round(t.cacheHitPct) +
        "% · ⏱ " +
        fmtDurLong(t.wallMs || t.spanMs);
  }
  if (!running && !m) {
    el.textContent = cum ? I18n.t("会话 · ") + cum.trim().replace(/^·\s*/, "") : "";
    el.title = cum
      ? tokBadgeTitleText(st)
      : I18n.t("当前会话本轮 token 消耗（运行会话后显示）");
    return;
  }
  const prefix =
    I18n.t("会话 · ") + (running ? I18n.t("运行中") + " · " : I18n.t("本轮 "));
  const txt = m
    ? prefix + fmtSessionFooterStat(m, running) + cum
    : prefix + I18n.t("输入 ") + "0 tok" + cum;
  el.textContent = txt;
  el.title =
    sessionFooterTitle(st, m, running) +
    (cum ? "\n" + tokBadgeTitleText(st) : "");
}
function recordDshMetrics(node, m) {
  if (!m) return;
  if (node) {
    node.dshMetrics = m;
    if (m.tools && m.tools.length) node.dshTools = m.tools;
  }
  S.lastDshMetrics = m;
  renderStatus();
}

/* 思考强度映射（下发网关前的最后归一，词汇与 dsh/gateway/reasoning-effort.mjs 对齐）:
   - 会话 / 助手 / 智能节点：off/low/medium/high/xhigh/max 全档原样下发（off = 「无」＝
     关闭思考，网关侧命中路由能力即下发 thinking disabled；medium/xhigh 不再拍平）
   - 空串 / none 与未知值 → high（兜底默认，兼容已存工作流）
   - 智能文本节点（proc_text agent，自带 无/低/中/高/最强 五档，fromProcText=true）：
     off（无）→ high（agent 链上思考不能关闭）；高 → max（历史口径：文本节点顶档 = dsh
     顶档，已存节点语义不变）；低 → low、中 → medium、最强 → max（跟随档位词汇原样） */
function dshEffortOf(v, fromProcText) {
  let raw = String(v == null || v === "" ? "high" : v).toLowerCase();
  if (raw === "off" || raw === "none" || raw === "无") return fromProcText ? "high" : "off";
  if (raw === "high") return fromProcText ? "max" : "high";
  return AGENT_EFFORT_ORDER.includes(raw) ? raw : "high";
}

/* 中断智能运行:dsh 线协议无逐轮取消,只能关掉该次运行自己的运行时进程。
   runKey = 那次运行登记的 cancelTag(会话 agent:<id> / 节点 node.id / 助手 assist),
   网关据此精确关闭,不会波及同工作目录里其它并行会话;缺省 = 中断全部在途运行。 */
function dshCancelActive(runKey, opts) {
  const map = (S && S._runCancels) || {};
  const keys = runKey ? [String(runKey)] : Object.keys(map);
  /* 判死这一轮：盖终止代号（自增），重发闸据此一次都不重发 —— 需求「停止模型或会话时
     应当立即停止，而不是进入 5 次重试」。为什么不能只靠删句柄：句柄是本轮运行自己登记的，
     本轮还没起 runtime（正在异步装配）或被 finish 抢先删掉时，删句柄这条信号就丢了；
     不带 runKey 的「全部终止」更要盖全局 '*'，连还没占上句柄的在途轮一并判死。
     （真源判据与消费方见 app-db.js dshStopMark / dshRunTask。） */
  if (typeof dshStopMark === "function") {
    try {
      /* opts.auto = 看门狗自己收的摊（不是用户按的停）：文案要走「自动终止」那一档 */
      dshStopMark(runKey ? String(runKey) : "", opts && opts.auto ? { auto: true } : undefined);
    } catch (_) {}
  }
  const list = [];
  for (const k of keys) {
    const h = map[k];
    if (!h) continue;
    delete map[k];
    list.push({ cancelTag: h.cancelTag || k, workspace: h.workspace });
    /* 用户点「终止」= 这一轮的宿主确认框立刻作废：先本地自毁，不等网关回帧
       （否则框还挂着，点「确认」只会写进一个即将被关掉的 socket） */
    if (typeof canvasConfirmDropRun === "function") canvasConfirmDropRun(k);
  }
  if (!list.length) return Promise.resolve();
  return Promise.all(list.map((p) => window.api.dshCancel(p).catch(() => {})));
}

function isCancelishError(msg) {
  return /中止|取消|cancel|abort|aborted|已终止|已手动停止|已请求终止|已请求中断|手动终止|自动终止/i.test(
    String(msg || ""),
  );
}

function stripStreamErrors(text) {
  return String(text || "")
    .replace(/(?:^|\n)⚠[^\n]*/g, "")
    .trim();
}

/* mtnode 服务商(非 DeepSeek 官方)同步给引擎:经 pi-ai 手写 profile 路由。
   停用的服务商不进这张表 = 不出现在任何模型选择器里（设置里仍可见 / 可编辑 / 可恢复）；
   models 过白 / 黑名单：白名单先收窄、黑名单再剔除，两份都留空就是原来的清单。 */
function mtnodePiProviders() {
  const out = [];
  const provs = (S.config && S.config.providers) || [];
  const pf =
    typeof providerSelectableModels === "function" ? providerSelectableModels : null;
  const off = typeof providerDisabled === "function" ? providerDisabled : null;
  provs.forEach((p, i) => {
    if (p.type !== "text_openai" || !providerHasAgentCreds(p)) return;
    if (off && off(p)) return;
    const isCodex = isCodexCliProvider(p);
    let host = "";
    try { host = new URL(p.baseUrl || "").hostname.toLowerCase(); } catch {}
    if (!isCodex && host.includes("deepseek")) return; /* DeepSeek 走官方路由 */
    /* 引擎只注册 baseUrl 与模型齐全的服务商（Codex cli_login 可缺省 baseUrl） */
    const models = pf ? pf(p) : p.models || [];
    const baseUrl = String(p.baseUrl || "").trim() || (isCodex ? "https://api.openai.com/v1" : "");
    if (!baseUrl || !models.length) return;
    out.push({
      route: p.id || "p" + (i + 1),
      name: p.name || p.id,
      baseUrl,
      apiKey: p.apiKey || "",
      /* source 必须带上：主进程靠它认出中转卡（source="mtnode-relay"）并把配置里的
         占位串换成账号真 token（见 main.js 的 dshParamsWithRelayKey）。丢了它，
         网关会把占位串写进 settings.yaml 的 apiKeyEnv，会话请求就回
         「缺少或已失效的中转 Key」401。 */
      source: String(p.source || ""),
      api: p.api || (isCodex ? "openai-responses" : "openai-completions"),
      engine: String(p.engine || ""),
      authMode: String(p.authMode || ""),
      codexBin: String(p.codexBin || ""),
      codexReasoningSummary: String(p.codexReasoningSummary || ""),
      codexVerbosity: String(p.codexVerbosity || ""),
      codexWebSearch: String(p.codexWebSearch || ""),
      models,
    });
  });
  return out;
}

/** 0 或未设正数 = 不限制单次输出 maxTokens */
function effectiveDshMaxTokens(raw) {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}
function dshRunMaxTokens() {
  return effectiveDshMaxTokens(
    (S.config && S.config.dsh && S.config.dsh.maxTokens) || 0,
  );
}

/* ── 联网搜索（DeepSeek 服务端工具）：宿主侧唯一判据 ──────────────────────────
   协议与事件形状的唯一依据是 docs/deepseek-web-tools-probe.md（真 key 实测）：
   deepseek_web_search / deepseek_read_url 只在 OpenAI 兼容的 /chat/completions 面
   被验过，type 写错上游直接 422。所以「这一家能不能吃」必须在宿主侧判死，不能指望
   上游容错 —— 第三方 OpenAI 兼容服务商 / Anthropic 面 / 本地模型一律不声明。

   设置里只有**一枚全局开关**（默认开，只有显式存过 false 才算关，见 app-settings.js
   的「联网搜索」小节）；会话下发（app-db.js 的 runParams.webTools）与设置面板的
   置灰说明共用本文件的这两枚函数，避免两处各写一条 if 各漂各的。 */

/* 全局开关：默认开 */
function dshWebSearchOn() {
  const d = (S.config && S.config.dsh) || {};
  return d.webSearch !== false;
}

/* 这条智能路由能不能吃 DeepSeek 服务端工具（与网关 deepseek-web-tools.mjs 的
   isDeepSeekWebToolsProvider 同口径）：
   · deepseek-official（网关官方路由名）；
   · 中转卡（source === "mtnode-relay"：实测原样透传这两条声明）；
   · baseUrl 主机名含 deepseek 的文本服务商（自建 / 代理到官方端点）。 */
function providerSupportsServerWebTools(route) {
  const r = String(route || "").trim();
  if (!r) return false;
  if (r === "deepseek-official" || r === "deepseek") return true;
  const p =
    typeof providerForAgentRoute === "function" ? providerForAgentRoute(r) : null;
  if (!p) return false;
  if (String(p.source || "") === "mtnode-relay") return true;
  const base = String(p.baseUrl || "").trim();
  if (!base) return false;
  try {
    return new URL(base).hostname.toLowerCase().includes("deepseek");
  } catch (_) {
    return base.toLowerCase().includes("deepseek");
  }
}

/* ══════════════ 会话 Token 消耗累积报告（报告 Badge）══════════════
 * 每次智能运行结束（会话 / 绑定节点 / 画布助手），把网关回传的 metrics 按
 * 「服务商 · 模型」并入所属会话的累计台账 st.tokenReport；运行中则由逐次 usage
 * 事件驱动临时台账，让 Badge 实时增长。全部数字都是累计值：
 * 输入 / 缓存读 / 缓存写 / 输出 / 推理、缓存命中率、LLM / 工具 / 墙钟时间、轮次步数。
 * 会话末尾渲染一个可点击展开的报告 Badge（<details>），展开是按模型的明细表。 */
const TOK_FIELDS = [
  "inputTokens",
  "outputTokens",
  "cacheReadTokens",
  "cacheWriteTokens",
  "reasoningTokens",
  /* 中转图像模型的「按张」计数（一次调用 = 一张，与 token 无关）：
     图像出图后由 app-nodes.js 登记（tokAddImages），费用走 app-cost.js 的 costOfImages。
     老台账没有这一项 → 补 0，不影响任何既有数字。 */
  "images",
];
/* token 之外的累加型性能字段（网关 metrics.models 逐模型下发）：
 *   ttftMs        首 Token 延迟累计（毫秒）
 *   ttftSamples   有效 TTFT 样本数（只计 >0 的采样）
 *   prefillTokens 预处理（Prefill）输入 token 累计 = 计费输入 input+cacheRead+cacheWrite
 *   genMs         纯生成时间累计（llmMs 扣掉 TTFT）
 * 老台账没有这四项：读取时按 0 补齐，不产生 NaN。 */
const TOK_SUM_FIELDS = ["ttftMs", "ttftSamples", "prefillTokens", "genMs"];
/* 台账桶字段缺省补 0（兼容老台账） */
function tokBucketFill(b) {
  for (const f of TOK_FIELDS) b[f] = tokNum(b[f]);
  for (const f of TOK_SUM_FIELDS) b[f] = tokNum(b[f]);
  b.calls = tokNum(b.calls);
  b.steps = tokNum(b.steps);
  b.llmMs = tokNum(b.llmMs);
  b.toolMs = tokNum(b.toolMs);
  b.at = tokNum(b.at);
  return b;
}
function tokNum(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}
function tokKey(provider, model) {
  return String(provider || "?") + "|" + String(model || "?");
}
function tokBucketNew(provider, model) {
  const b = {
    provider: String(provider || ""),
    model: String(model || ""),
    calls: 0,
    steps: 0,
    llmMs: 0,
    toolMs: 0,
    at: 0, /* 该桶最近一次记账时刻：费用按此判峰谷（app-cost.js），老台账为 0 */
  };
  for (const f of TOK_FIELDS) b[f] = 0;
  for (const f of TOK_SUM_FIELDS) b[f] = 0;
  return b;
}
function tokReportNew() {
  return {
    v: 1,
    rounds: 0,
    startedAt: 0,
    lastAt: 0,
    wallMs: 0,
    llmMs: 0,
    toolMs: 0,
    turns: 0,
    steps: 0,
    subagents: 0,
    jobs: 0,
    maxCtx: 0,
    byModel: {},
    roundList: [], /* 逐轮次明细（additive）：老台账缺字段按 [] 补，不炸 */
    roundSeq: 0, /* 轮次序号：每入账一轮 +1 */
  };
}
function tokReportEnsure(owner) {
  if (!owner) return null;
  let r = owner.tokenReport;
  if (!r || typeof r !== "object") {
    r = tokReportNew();
    owner.tokenReport = r;
  } else {
    const base = tokReportNew();
    for (const k in base) if (r[k] == null) r[k] = base[k];
    if (!r.byModel || typeof r.byModel !== "object") r.byModel = {};
  }
  return r;
}
/* 画布助手的 Token 台账归属（本轮需求 · 会话为主体）：只有「当前那条助手会话」这一位，
   台账挂会话自己的 tokenReport（清空 / 换会话自然就是新的账）。空白态没有会话 →
   返回 null = 没有可记账的对象，也就不显示任何 Token 报告（不再有伪宿主那份临时台账）。 */
function assistTokOwner() {
  return typeof assistBoundSession === "function" ? assistBoundSession() : null;
}
/* 本轮运行归属的「会话」（只认会话，不含画布助手与裸节点运行）：
   · runKey = agent:<会话id>          → 该会话（会话自己发起的一轮）
   · runKey = planpar:<归属>:<步序号> → 归属是会话时 = 该会话：计划的并行子任务不另起炉灶，
     它继承 owner 会话的一切（含「所属画布」与工作区口径）
   · 节点运行且节点绑了会话（node.agentSessionId）→ 该会话
   取不到返回 null。tokOwnerForRun 与本函数同一口径 —— Token 台账归属与画布归属
   绝不分叉成两套判定。 */
function agentSessionOfRun(opts) {
  const byId = (id) => {
    const sid = String(id || "").trim();
    if (!sid) return null;
    const list = typeof agentSessions === "function" ? agentSessions() : [];
    return list.find((s) => s && s.id === sid) || null;
  };
  const key = String((opts && opts.runKey) || "");
  if (key.indexOf("agent:") === 0) return byId(key.slice("agent:".length));
  if (key.indexOf("planpar:") === 0)
    return byId(key.slice("planpar:".length).split(":")[0]);
  const node = opts && opts.node;
  if (node && node.agentSessionId) return byId(node.agentSessionId);
  return null;
}
/* 一次运行归属谁：会话 agent:<id> → 该会话；节点运行 → 节点绑定的会话（无则挂节点）；助手 → 伪会话 */
function tokOwnerForRun(opts) {
  const sess = agentSessionOfRun(opts);
  if (sess) return sess;
  if (String((opts && opts.runKey) || "") === "assist") return assistTokOwner();
  return (opts && opts.node) || null;
}
function tokOwnerId(owner) {
  return String((owner && owner.id) || "run").replace(/[^A-Za-z0-9_-]/g, "_");
}
/* 运行中的临时台账（按模型），只用于实时显示；结束时被正式台账取代。
 * opts（可省，additive）：{ runKey, title, titleFrom, startedAt } —— 用于在途轮次归属与标题。 */
function tokLiveAdd(owner, data, opts) {
  if (!owner || !data) return;
  const live = (owner._tokLive = owner._tokLive || {});
  const key = tokKey(data.provider, data.model);
  const b = live[key] || (live[key] = tokBucketNew(data.provider, data.model));
  for (const f of TOK_FIELDS) b[f] = tokNum(b[f]) + tokNum(data[f]);
  for (const f of TOK_SUM_FIELDS) b[f] = tokNum(b[f]) + tokNum(data[f]);
  b.calls++;
  if (!b.at) b.at = Date.now(); /* 在途桶带时刻：费用按它判峰谷（老台账无时刻） */
  /* 在途轮次：按 runKey 分开存放，避免计划并行子任务共用同一 owner 时互相串味 */
  const runKey = String((opts && opts.runKey) || (data && data.runKey) || "default");
  const rounds = (owner._tokLiveRound = owner._tokLiveRound || {});
  const rr = rounds[runKey] || (rounds[runKey] = { runKey: runKey, title: "", titleFrom: "", at: 0, byModel: {} });
  if (opts && opts.title && !rr.title) {
    rr.title = String(opts.title);
    rr.titleFrom = String(opts.titleFrom || "");
  }
  if (!rr.at) rr.at = tokNum(opts && opts.startedAt) || Date.now();
  const rm = rr.byModel[key] || (rr.byModel[key] = tokBucketNew(data.provider, data.model));
  for (const f of TOK_FIELDS) rm[f] = tokNum(rm[f]) + tokNum(data[f]);
  for (const f of TOK_SUM_FIELDS) rm[f] = tokNum(rm[f]) + tokNum(data[f]);
  rm.calls++;
  if (!rm.at) rm.at = Date.now();
  tokBadgeTouch(owner);
}
/* ── 图像「按张」入账（中转图像模型专用）────────────────────────────
 * 中转站的图像计费与 token 无关：**每次调用即计费**（云端 imageCostYuan：张数 × 元/张）。
 * 图像节点出图后由 app-nodes.js 调本函数，把张数记进归属台账的那一行；
 * 费用在展示时由 app-cost.js 的 costOfImages 现算（价目来自云端快照）。
 * owner 口径与文本一致：节点绑了会话就挂会话，没绑才挂节点自己（tokOwnerForRun）。
 * data：{ provider, model, images, at }；非中转图像模型调用本函数会被计价侧忽略
 * （costOfImages 对非中转返回 null），所以这里不做路由判断 —— 记的是事实，算不算在计价侧。 */
function tokAddImages(owner, data) {
  if (!owner || !data) return;
  const n = tokNum(data.images);
  if (!n) return;
  const provider = String(data.provider || "");
  const model = String(data.model || "");
  if (!model) return;
  const live = (owner._tokLive = owner._tokLive || {});
  const key = tokKey(provider, model);
  const b = live[key] || (live[key] = tokBucketNew(provider, model));
  b.images = tokNum(b.images) + n;
  b.calls += n;
  if (!b.at) b.at = tokNum(data.at) || Date.now();
  const runKey = String(data.runKey || "default");
  const rounds = (owner._tokLiveRound = owner._tokLiveRound || {});
  const rr =
    rounds[runKey] ||
    (rounds[runKey] = { runKey: runKey, title: "", titleFrom: "", at: 0, byModel: {} });
  if (data.title && !rr.title) {
    rr.title = String(data.title);
    rr.titleFrom = String(data.titleFrom || "");
  }
  if (!rr.at) rr.at = tokNum(data.at) || Date.now();
  const rm = rr.byModel[key] || (rr.byModel[key] = tokBucketNew(provider, model));
  rm.images = tokNum(rm.images) + n;
  rm.calls += n;
  if (!rm.at) rm.at = tokNum(data.at) || Date.now();
  tokBadgeTouch(owner);
}

/* 一轮运行结束：并入累计台账（幂等一次一页账，不重复计） */
function tokMergeRun(owner, metrics, opts) {
  if (!owner) return;
  const hasLive = !!(owner._tokLive && Object.keys(owner._tokLive).length);
  /* 空运行（没有真正发起过一次模型调用）不入账，避免凭空多一「次」 */
  if (!metrics && !hasLive) return;
  const r = tokReportEnsure(owner);
  const startedAt = (metrics && metrics.startedAt) || (opts && opts.startedAt) || Date.now();
  const endedAt = (metrics && metrics.endedAt) || Date.now();
  const wallMs = tokNum(metrics && metrics.wallMs) || Math.max(0, endedAt - startedAt);
  const src =
    metrics && Array.isArray(metrics.models) && metrics.models.length
      ? metrics.models
      : owner._tokLive
        ? Object.keys(owner._tokLive).map((k) => owner._tokLive[k])
        : [];
  let sumLlm = 0;
  let sumTool = 0;
  for (const m of src) {
    const key = tokKey(m.provider, m.model);
    const b = r.byModel[key] || (r.byModel[key] = tokBucketNew(m.provider, m.model));
    for (const f of TOK_FIELDS) b[f] = tokNum(b[f]) + tokNum(m[f]);
    for (const f of TOK_SUM_FIELDS) b[f] = tokNum(b[f]) + tokNum(m[f]);
    b.calls += tokNum(m.calls);
    b.steps += tokNum(m.steps);
    b.llmMs += tokNum(m.llmMs);
    b.toolMs += tokNum(m.toolMs);
    /* 记账时刻跟到最近一次入账：峰谷判定用「最近时刻」而非首轮时刻。
     * 老写法只在首次写入（!b.at），一旦会话跨了峰谷时段，累计桶会把所有轮的
     * token 都按首轮时刻计价，与「按轮次」逐轮按各自时刻计价的口径分裂 ——
     * 合计与逐轮之和能差到 2 倍（空闲半价）。这里始终跟新，两处口径对齐。 */
    if (endedAt > 0) b.at = endedAt;
    sumLlm += tokNum(m.llmMs);
    sumTool += tokNum(m.toolMs);
  }
  r.rounds += 1;
  r.turns += tokNum(metrics && metrics.turns);
  r.steps += tokNum(metrics && metrics.steps);
  r.subagents += tokNum(metrics && metrics.subagents);
  r.jobs += tokNum(metrics && metrics.jobs);
  r.llmMs += tokNum(metrics && metrics.llmMs) || sumLlm;
  r.toolMs += tokNum(metrics && metrics.toolMs) || sumTool;
  r.wallMs += wallMs;
  r.maxCtx = Math.max(tokNum(r.maxCtx), tokNum(metrics && metrics.contextWindow));
  if (!r.startedAt) r.startedAt = startedAt;
  r.lastAt = Math.max(tokNum(r.lastAt), endedAt);
  /* 逐轮次明细（additive）：所有既有调用点无需改动，合计口径继续按原样累加 */
  try {
    const recOpts = Object.assign({}, opts || {});
    if (recOpts.startedAt == null) recOpts.startedAt = startedAt;
    if (recOpts.endedAt == null) recOpts.endedAt = endedAt;
    tokRoundRec(owner, metrics, recOpts);
  } catch {}
  /* 清掉本轮的在途轮次条目（余下的是其它并行子任务/其它运行的在途轮） */
  if (owner._tokLiveRound) {
    const rk = String((opts && opts.runKey) || "default");
    try { delete owner._tokLiveRound[rk]; } catch {}
  }
  owner._tokLive = null;
  tokPersist(owner);
  tokBadgeTouch(owner, true);
  tokBalanceRefresh(owner);
  if (typeof renderSessionFooterStat === "function") renderSessionFooterStat();
}
/* 上下文压缩（手动 / 自动）单独入账一条「上下文压缩」轮次（本次需求 · 任务 5/8）。
 * 与 tokMergeRun 的关键差别：**不碰 owner._tokLive / _tokLiveRound** —— 压缩常常发生在
 * 会话运行途中，tokMergeRun 收尾会把在途台账整份清空，踩掉正在跑那一轮的实时数字。
 * 这里只做三件事：合计（rounds / 起止时刻 / 墙钟）、按模型桶（provider / model + usage）、
 * roundList 一条明细（标题缺省「上下文压缩」）。手动压缩传压缩轮 metrics（可带 models），
 * 自动压缩传网关 summary 帧的 usage + provider / model。
 * opts：{ provider, model, usage, startedAt, endedAt, wallMs, rid, title, runKey }；
 * rid 给定时幂等去重；title 给定时用它当轮次标题（「简报模型」的一次性调用就用这一条，
 * 见 renderer/app-brief-model.js 的 briefAccountUsage —— 记账口径与压缩轮完全同一套）。 */
function tokAddCompactionRound(owner, metrics, opts) {
  if (!owner) return null;
  opts = opts || {};
  const r = tokReportEnsure(owner);
  if (!r) return null;
  if (!Array.isArray(r.roundList)) r.roundList = [];
  const src =
    metrics && Array.isArray(metrics.models) && metrics.models.length
      ? metrics.models
      : (() => {
          const usage = (opts.usage || (metrics && metrics.usage) || metrics || {});
          const row = Object.assign({}, usage);
          row.provider =
            opts.provider || (metrics && metrics.provider) || row.provider || "";
          row.model = opts.model || (metrics && metrics.model) || row.model || "";
          return [row];
        })();
  /* 一次压缩没报回任何用量就不立账（避免多一条 0 tok 的空轮次） */
  const hasTok = src.some((m) =>
    TOK_FIELDS.some((f) => f !== "images" && tokNum(m && m[f]) > 0),
  );
  if (!hasTok) return null;
  const startedAt =
    tokNum(opts.startedAt) || tokNum(metrics && metrics.startedAt) || Date.now();
  const endedAt =
    tokNum(opts.endedAt) || tokNum(metrics && metrics.endedAt) || Date.now();
  const rid = String(opts.rid || "") || "compact:" + tokOwnerId(owner) + ":" + endedAt;
  if (Array.isArray(r.roundList) && r.roundList.some((x) => x && x.rid === rid)) return null;
  const byModel = {};
  let sumLlm = 0;
  let sumTool = 0;
  for (const m of src) {
    const key = tokKey(m.provider, m.model);
    const b = r.byModel[key] || (r.byModel[key] = tokBucketNew(m.provider, m.model));
    const rb = byModel[key] || (byModel[key] = tokBucketNew(m.provider, m.model));
    for (const f of TOK_FIELDS) {
      b[f] = tokNum(b[f]) + tokNum(m[f]);
      rb[f] = tokNum(rb[f]) + tokNum(m[f]);
    }
    for (const f of TOK_SUM_FIELDS) {
      b[f] = tokNum(b[f]) + tokNum(m[f]);
      rb[f] = tokNum(rb[f]) + tokNum(m[f]);
    }
    const ncalls = tokNum(m.calls) || 1;
    b.calls += ncalls;
    rb.calls += ncalls;
    b.llmMs += tokNum(m.llmMs);
    rb.llmMs += tokNum(m.llmMs);
    b.toolMs += tokNum(m.toolMs);
    rb.toolMs += tokNum(m.toolMs);
    if (endedAt > 0) b.at = endedAt;
    rb.at = endedAt;
    sumLlm += tokNum(m.llmMs);
    sumTool += tokNum(m.toolMs);
  }
  const wallMs = tokNum(opts.wallMs) || tokNum(metrics && metrics.wallMs) || 0;
  /* 标题缺省「上下文压缩」；其它一次性调用（简报模型）传 opts.title 就用自己的标题 */
  const title = I18n.t(String(opts.title || "上下文压缩"));
  const rec = {
    rid: rid,
    runKey: String(opts.runKey || "compact"),
    title: title,
    titleFrom: "",
    at: startedAt,
    endedAt: endedAt,
    turns: 0,
    steps: 0,
    subagents: 0,
    jobs: 0,
    wallMs: wallMs,
    llmMs: tokNum(metrics && metrics.llmMs) || sumLlm,
    toolMs: tokNum(metrics && metrics.toolMs) || sumTool,
    maxCtx: 0,
    byModel: byModel,
  };
  r.rounds += 1;
  r.llmMs += rec.llmMs;
  r.toolMs += rec.toolMs;
  r.wallMs += wallMs;
  if (!r.startedAt) r.startedAt = startedAt;
  r.lastAt = Math.max(tokNum(r.lastAt), endedAt);
  r.roundList.push(rec);
  r.roundSeq = tokNum(r.roundSeq) + 1;
  tokPersist(owner);
  tokBadgeTouch(owner, true);
  tokBalanceRefresh(owner);
  if (typeof renderSessionFooterStat === "function") renderSessionFooterStat();
  return rec;
}
/* 一轮次的逐模型数据源：metrics.models 优先，其次在途轮次桶，再次在途模型桶 */
function tokRoundSrc(owner, metrics, runKey) {
  if (metrics && Array.isArray(metrics.models) && metrics.models.length) return metrics.models;
  const rounds = owner && owner._tokLiveRound;
  const rr = rounds && rounds[runKey];
  if (rr && rr.byModel && Object.keys(rr.byModel).length)
    return Object.keys(rr.byModel).map((k) => rr.byModel[k]);
  if (owner && owner._tokLive) return Object.keys(owner._tokLive).map((k) => owner._tokLive[k]);
  return [];
}
/* 入账一条「会话轮次」明细（纯函数，只写 owner.tokenReport.roundList）。
 * rid = runKey + ':' + endedAt，幂等：同 rid 已存在则跳过（429 重发 / 重复收尾不重复计轮）。
 * 返回新记录，重复或宿主缺失返回 null。老台账缺 roundList 自动按 [] 补。 */
function tokRoundRec(owner, metrics, opts) {
  const r = tokReportEnsure(owner);
  if (!r) return null;
  if (!Array.isArray(r.roundList)) r.roundList = [];
  const runKey = String((opts && opts.runKey) || "default");
  const startedAt = (metrics && metrics.startedAt) || (opts && opts.startedAt) || Date.now();
  const endedAt = (metrics && metrics.endedAt) || (opts && opts.endedAt) || Date.now();
  const rid = runKey + ":" + endedAt;
  if (r.roundList.some((x) => x && x.rid === rid)) return null; /* 幂等 */
  const live = owner && owner._tokLiveRound && owner._tokLiveRound[runKey];
  const byModel = {};
  let sumLlm = 0;
  let sumTool = 0;
  for (const m of tokRoundSrc(owner, metrics, runKey)) {
    const key = tokKey(m.provider, m.model);
    const b = byModel[key] || (byModel[key] = tokBucketNew(m.provider, m.model));
    for (const f of TOK_FIELDS) b[f] = tokNum(b[f]) + tokNum(m[f]);
    for (const f of TOK_SUM_FIELDS) b[f] = tokNum(b[f]) + tokNum(m[f]);
    b.calls += tokNum(m.calls);
    b.steps += tokNum(m.steps);
    b.llmMs += tokNum(m.llmMs);
    b.toolMs += tokNum(m.toolMs);
    if (!b.at) b.at = endedAt; /* 该轮首次入账时刻 → 费用按此判峰谷（轮内同一时刻，无需跟新） */
    sumLlm += tokNum(m.llmMs);
    sumTool += tokNum(m.toolMs);
  }
  const rec = {
    rid: rid,
    runKey: runKey,
    title: String((opts && opts.title) || (live && live.title) || ""),
    titleFrom: String((opts && opts.titleFrom) || (live && live.titleFrom) || ""),
    at: startedAt,
    endedAt: endedAt,
    turns: tokNum(metrics && metrics.turns),
    steps: tokNum(metrics && metrics.steps),
    subagents: tokNum(metrics && metrics.subagents),
    jobs: tokNum(metrics && metrics.jobs),
    wallMs: tokNum(metrics && metrics.wallMs) || Math.max(0, endedAt - startedAt),
    llmMs: tokNum(metrics && metrics.llmMs) || sumLlm,
    toolMs: tokNum(metrics && metrics.toolMs) || sumTool,
    maxCtx: tokNum(metrics && metrics.contextWindow),
    byModel: byModel,
  };
  r.roundList.push(rec);
  r.roundSeq = tokNum(r.roundSeq) + 1;
  return rec;
}
/* ── 台账自愈：tokenReport 丢了就从消息里的 usageSteps 重建（真机 bug · 重启后统计丢失）──
   累计台账 tokenReport 只是**派生值**，它的原始事实（每一步的 token 出入）随每条助手消息
   落盘（m.usageSteps，见 app-assist.js 的收尾落盘），所以丢账能原样重建、不用猜：
     · 逐模型桶 / 合计：按步的 provider|model 累加 input/output/cacheRead/cacheWrite/reasoning，
       calls 取该步记的调用次数，steps = 步数；
     · 逐轮明细：按 usageSteps 的 round 分组，时刻取该轮首末消息的 at。
   只重建「token 事实」：wallMs / llmMs / toolMs / ttft 这些运行期性能量上游本就没落盘，
   一律留 0（展示层见 0 不显示那一行），绝不编一个数出来。
   返回 true = 真建出了一份；没有 usageSteps 的会话返回 false（不留空台账）。 */
function tokReportRebuild(st) {
  if (!st || st.tokenReport) return false;
  const msgs = Array.isArray(st.messages) ? st.messages : [];
  const byModel = {};
  const rounds = new Map();
  let steps = 0;
  let at0 = 0;
  let at1 = 0;
  for (const m of msgs) {
    const list = m && Array.isArray(m.usageSteps) ? m.usageSteps : null;
    if (!list || !list.length) continue;
    const at = tokNum(m.at || m.createdAt || m.ts);
    for (const s of list) {
      if (!s || typeof s !== "object") continue;
      const provider = String(s.provider || "");
      const model = String(s.model || "");
      const key = tokKey(provider, model);
      const add = (bucket) => {
        bucket.inputTokens = tokNum(bucket.inputTokens) + tokNum(s.input);
        bucket.outputTokens = tokNum(bucket.outputTokens) + tokNum(s.output);
        bucket.cacheReadTokens = tokNum(bucket.cacheReadTokens) + tokNum(s.cacheRead);
        bucket.cacheWriteTokens = tokNum(bucket.cacheWriteTokens) + tokNum(s.cacheWrite);
        bucket.reasoningTokens = tokNum(bucket.reasoningTokens) + tokNum(s.reasoning);
        bucket.calls = tokNum(bucket.calls) + (tokNum(s.calls) || 1);
        bucket.steps = tokNum(bucket.steps) + 1;
        if (at && !bucket.at) bucket.at = at;
      };
      const b = byModel[key] || (byModel[key] = tokBucketNew(provider, model));
      add(b);
      const rk = String(s.round == null ? "" : s.round);
      let rr = rounds.get(rk);
      if (!rr) {
        rr = { at: at, endedAt: at, turns: new Set(), steps: 0, byModel: {} };
        rounds.set(rk, rr);
      }
      if (at) {
        if (!rr.at || at < rr.at) rr.at = at;
        if (at > rr.endedAt) rr.endedAt = at;
      }
      rr.steps += 1;
      rr.turns.add(String(s.turn == null ? rk : s.turn));
      const rb = rr.byModel[key] || (rr.byModel[key] = tokBucketNew(provider, model));
      add(rb);
      steps++;
      if (at) {
        if (!at0 || at < at0) at0 = at;
        if (at > at1) at1 = at;
      }
    }
  }
  if (!Object.keys(byModel).length) return false;
  const r = tokReportNew();
  r.byModel = byModel;
  r.rounds = rounds.size;
  r.steps = steps;
  let turns = 0;
  const roundList = [];
  for (const [rk, rr] of rounds) {
    turns += rr.turns.size;
    let sum = 0;
    for (const k of Object.keys(rr.byModel)) sum += tokNum(rr.byModel[k].calls);
    roundList.push({
      rid: "rebuild:" + rk + ":" + tokNum(rr.endedAt),
      runKey: "rebuild",
      title: "",
      titleFrom: "",
      at: tokNum(rr.at),
      endedAt: tokNum(rr.endedAt),
      turns: rr.turns.size,
      steps: rr.steps,
      subagents: 0,
      jobs: 0,
      wallMs: 0,
      llmMs: 0,
      toolMs: 0,
      maxCtx: 0,
      byModel: rr.byModel,
    });
  }
  r.turns = turns;
  r.roundSeq = roundList.length;
  r.roundList = roundList;
  r.startedAt = at0;
  r.lastAt = at1;
  st.tokenReport = r;
  return true;
}

/* 轮次标题（纯函数）：优先调用方给的「计划任务标题」(opts.tokTitle)，否则取输入文本
 * 前 n 个字符（默认 24）。清洗口径：折掉 \r、去行首块头噪声（【…】标记 / Markdown
 * 标题与引用符）、把换行与连续空白折成单空格、去首尾空白。
 * 返回 { title, from }：from = 'plan'（计划任务标题）/ 'input'（用户输入截断）/
 * ''（两者都没有 → 展示层回落「未命名轮次」）。永不返回 undefined。 */
const TOK_ROUND_TITLE_MAX = 24;
function tokRoundTitleOf(text, opts) {
  const given = String((opts && opts.tokTitle) || "").trim();
  if (given) return { title: given, from: "plan" };
  const n = Math.max(1, tokNum(opts && opts.n) || TOK_ROUND_TITLE_MAX);
  let s = String(text == null ? "" : text);
  s = s.replace(/\r/g, "");
  /* 会话输入是「历史 + 用户(最新)：<本轮输入>」的拼串：标题只认最后一段用户输入 */
  const um = s.lastIndexOf("用户(最新)：");
  if (um >= 0) s = s.slice(um + "用户(最新)：".length);
  /* 块头噪声：开头的【执行已确认计划 · 任务 1/6】/【系统设定】一类块标记 */
  s = s.replace(/^\s*(?:【[^】\n]{0,40}】\s*)+/, "");
  /* 行首 Markdown 标题 / 引用 / 列表 / 水平线符号 */
  s = s.replace(/^\s*(?:[#>*+-]+\s*)+/, "");
  s = s.replace(/\s+/g, " ").trim();
  if (!s) return { title: "", from: "" };
  return { title: s.length > n ? s.slice(0, n) : s, from: "input" };
}

/* 台账持久化：会话走 agent-sessions/（persistAgentSession → session:save），
   节点进工作流。画布助手就是一条会话（台账挂在它自己身上），没有单独的分支。 */
function tokPersist(owner) {
  if (!owner) return;
  try {
    if (Array.isArray(S.agentSessions) && S.agentSessions.some((s) => s.id === owner.id)) {
      if (typeof persistAgentSession === "function") persistAgentSession();
      return;
    }
    if (owner.kind && typeof scheduleSave === "function") scheduleSave();
  } catch {}
}
/* 展示口径：累计台账 + 在途临时台账 */
function tokViewModels(owner) {
  const r = (owner && owner.tokenReport) || null;
  const out = {};
  if (r && r.byModel)
    for (const k of Object.keys(r.byModel)) {
      const b = r.byModel[k];
      out[k] = tokBucketFill(Object.assign({}, b)); /* 老台账缺性能字段 → 补 0 */
    }
  const live = owner && owner._tokLive;
  if (live)
    for (const k of Object.keys(live)) {
      const m = live[k];
      const b = out[k] || (out[k] = tokBucketNew(m.provider, m.model));
      for (const f of TOK_FIELDS) b[f] = tokNum(b[f]) + tokNum(m[f]);
      for (const f of TOK_SUM_FIELDS) b[f] = tokNum(b[f]) + tokNum(m[f]);
      b.calls += tokNum(m.calls);
    }
  const arr = Object.keys(out).map((k) => out[k]);
  arr.sort((a, b) => {
    const ta = a.inputTokens + a.cacheReadTokens + a.cacheWriteTokens + a.outputTokens;
    const tb = b.inputTokens + b.cacheReadTokens + b.cacheWriteTokens + b.outputTokens;
    return tb - ta;
  });
  return arr;
}
function tokViewTotals(owner) {
  const r = (owner && owner.tokenReport) || null;
  const t = {
    inputTokens: 0, outputTokens: 0, cacheReadTokens: 0,
    cacheWriteTokens: 0, reasoningTokens: 0, calls: 0,
    models: 0, llmMs: 0, toolMs: 0,
  };
  /* 图像「按张」：TOK_FIELDS 里有 images，累加前必须先把这个键补出来（否则 += 出 NaN） */
  for (const f of TOK_FIELDS) t[f] = 0;
  for (const b of tokViewModels(owner)) {
    t.models++;
    for (const f of TOK_FIELDS) t[f] += tokNum(b[f]);
    t.calls += tokNum(b.calls);
    t.llmMs += tokNum(b.llmMs);
    t.toolMs += tokNum(b.toolMs);
  }
  /* 图像的「张」是 calls 之外的独立量（中转按张计费）：token 合计里不掺它，
     面板单列一列显示；上面的 TOK_FIELDS 已把 images 累进 t.images。 */
  const billed = t.inputTokens + t.cacheReadTokens + t.cacheWriteTokens;
  t.billedInput = billed;
  t.cacheHitPct = billed > 0 ? (t.cacheReadTokens / billed) * 100 : 0;
  t.totalTokens = billed + t.outputTokens;
  t.rounds = (r && tokNum(r.rounds)) || 0;
  t.turns = (r && tokNum(r.turns)) || 0;
  t.steps = (r && tokNum(r.steps)) || 0;
  t.wallMs = (r && tokNum(r.wallMs)) || 0;
  t.spanMs = r && r.startedAt && r.lastAt ? r.lastAt - r.startedAt : 0;
  return t;
}
/* 逐轮次视图（倒序 = 最新在前）：累计 roundList（补 0、逐桶补齐）+ 在途轮（标 live:true）。
 * 合计口径仍在 tokViewTotals / tokViewModels，本函数只做展示。 */
function tokViewRounds(owner) {
  const r = (owner && owner.tokenReport) || null;
  const out = [];
  const list = r && Array.isArray(r.roundList) ? r.roundList : [];
  for (const rec of list) {
    if (!rec) continue;
    const byModel = {};
    const bm = rec.byModel && typeof rec.byModel === "object" ? rec.byModel : {};
    for (const k of Object.keys(bm)) byModel[k] = tokBucketFill(Object.assign({}, bm[k]));
    out.push(Object.assign({}, rec, { byModel: byModel, live: false }));
  }
  const liveRounds = owner && owner._tokLiveRound;
  if (liveRounds)
    for (const rk of Object.keys(liveRounds)) {
      const lr = liveRounds[rk] || {};
      const byModel = {};
      const bm = lr.byModel && typeof lr.byModel === "object" ? lr.byModel : {};
      for (const k of Object.keys(bm)) byModel[k] = tokBucketFill(Object.assign({}, bm[k]));
      out.push({
        rid: "",
        runKey: rk,
        title: String(lr.title || ""),
        titleFrom: String(lr.titleFrom || ""),
        at: tokNum(lr.at),
        endedAt: 0,
        turns: 0, steps: 0, subagents: 0, jobs: 0,
        wallMs: 0, llmMs: 0, toolMs: 0, maxCtx: 0,
        byModel: byModel,
        live: true,
      });
    }
  const keyOf = (x) =>
    x.live ? Number.MAX_SAFE_INTEGER : tokNum(x.endedAt) || tokNum(x.at);
  out.sort((a, b) => keyOf(b) - keyOf(a));
  return out;
}

/* ── 逐轮次汇总（按轮次细分统计：与「合计 / 按模型」共用同一台账，只做展示）──
 * 一轮 = 一次运行入账（tokRoundRec 记的一条），byModel 即该轮的逐模型明细。 */
/* 一轮的 token / 用时合计：把该轮 byModel 各桶相加（老桶缺字段自动补 0，不产生 NaN） */
function tokRoundTotals(rec) {
  const t = {
    inputTokens: 0, outputTokens: 0, cacheReadTokens: 0,
    cacheWriteTokens: 0, reasoningTokens: 0, calls: 0, llmMs: 0, toolMs: 0,
  };
  const bm = rec && rec.byModel && typeof rec.byModel === "object" ? rec.byModel : {};
  for (const k of Object.keys(bm)) {
    const b = bm[k] || {};
    for (const f of TOK_FIELDS) t[f] += tokNum(b[f]);
    t.calls += tokNum(b.calls);
    t.llmMs += tokNum(b.llmMs);
    t.toolMs += tokNum(b.toolMs);
  }
  const billed = t.inputTokens + t.cacheReadTokens + t.cacheWriteTokens;
  t.billedInput = billed;
  t.cacheHitPct = billed > 0 ? (t.cacheReadTokens / billed) * 100 : 0;
  t.totalTokens = billed + t.outputTokens;
  return t;
}
/* 一轮的逐模型桶并成一个桶，再走 tokPerfLine / tokPerfOf（口径与按模型完全一致） */
function tokRoundPerfBucket(rec) {
  const agg = tokBucketNew("", "");
  const bm = rec && rec.byModel && typeof rec.byModel === "object" ? rec.byModel : {};
  for (const k of Object.keys(bm)) {
    const b = bm[k] || {};
    for (const f of TOK_FIELDS) agg[f] = tokNum(agg[f]) + tokNum(b[f]);
    for (const f of TOK_SUM_FIELDS) agg[f] = tokNum(agg[f]) + tokNum(b[f]);
    agg.calls += tokNum(b.calls);
    agg.llmMs += tokNum(b.llmMs);
    agg.toolMs += tokNum(b.toolMs);
  }
  return agg;
}
function tokRoundPerfLine(rec) {
  return tokPerfLine(tokRoundPerfBucket(rec));
}
/* 一轮的费用：该轮各模型桶按该轮自身记账时刻（endedAt → at）判峰谷，
 * 与合计（tokCostOf）同源；第三方服务商转售的 DeepSeek 也照常算（带 apiPrice 标「API 价」），
 * 桶带 images（中转「按张」）时一并算进这一轮。
 * 注意不要再退到宿主台账 lastAt：那是整段会话的最近时刻，会把某一轮的峰谷判错。 */
function tokRoundCost(owner, rec) {
  const bm = rec && rec.byModel && typeof rec.byModel === "object" ? rec.byModel : {};
  const at = tokNum(rec && rec.endedAt) || tokNum(rec && rec.at);
  /* 这一轮的计价区间（起始 → 结束）：压在峰谷边界上的轮次由 app-cost.js 按时间
     占比切两段各自算；落在同一档内与旧口径逐字一致。 */
  const from = tokNum(rec && rec.at) || tokNum(rec && rec.startedAt) || at;
  const acc = { amount: 0, currency: "" };
  const byCur = {};
  for (const k of Object.keys(bm))
    tokCostAdd(acc, bm[k] || {}, at, { byCur: byCur, spanStart: from, spanEnd: at });
  if (!acc.amount && !acc.currency) return null;
  const out = {
    currency: acc.currency || "CNY",
    amount: acc.amount,
    estimated: !!acc.estimated,
    peak: !!acc.peak,
    offPeak: !!acc.offPeak,
  };
  if (Object.keys(byCur).length > 1) out.byCur = byCur;
  /* 价目真源要「服务商 + 模型」：这一轮可能挂了多个模型，取第一个（悬停里的价位
     简要只说明「这一档的价目」，多模型逐项列出来反而看不清），逐模型行各查各的。 */
  const firstKey = Object.keys(bm)[0];
  if (firstKey) {
    out.provider = (bm[firstKey] || {}).provider;
    out.model = (bm[firstKey] || {}).model;
  }
  return out;
}
/* 一轮的计费用量合计（只判「逐轮之和」是否完整覆盖累计台账，不参与计价） */
function tokRoundUsage(rec) {
  const u = { billed: 0, output: 0, reads: 0, writes: 0 };
  const bm = rec && rec.byModel && typeof rec.byModel === "object" ? rec.byModel : {};
  for (const k of Object.keys(bm)) {
    const b = bm[k] || {};
    u.billed += tokNum(b.inputTokens) + tokNum(b.cacheReadTokens) + tokNum(b.cacheWriteTokens);
    u.output += tokNum(b.outputTokens);
    u.reads += tokNum(b.cacheReadTokens);
    u.writes += tokNum(b.cacheWriteTokens);
  }
  return u;
}
/* 轮次标题展示值：没标题 → 「未命名轮次」（超长由 CSS 省略号截断，title 属性给全称） */
function tokRoundTitle(rec) {
  const s = String((rec && rec.title) || "").trim();
  return s || I18n.t("未命名轮次");
}
function tokRoundTitleFromLabel(from) {
  if (from === "plan") return I18n.t("计划任务");
  if (from === "input") return I18n.t("用户输入");
  return "";
}

/* ── 逐模型性能指标（Token 报告下钻口径）──────────────────────────
 * 纯函数：只读一个台账桶里的累计值，算 输出吞吐 / 端到端 / （TTFT 与预处理吞吐
 * 的计算**保留**但界面已按用户口径移除，见 openModelPerfDialog 的说明）。
 * 每个指标都带来源标记，供 UI 标明「推算」：
 *   measured  由实测累计字段直接得出（分子分母都是真累计量）
 *   estimated 缺实测字段，用既有累计量按公式推算（如缺 genMs 用 llmMs 兜）
 *   none      连推算依据都没有（老台账 / 零样本）→ UI 显示 —
 * 除零、非法值、老台账缺字段全部守住：绝不产生 NaN / Infinity。 */
function tokPerfOf(b) {
  const x = tokBucketFill(Object.assign({}, b || {}));
  const calls = x.calls;
  const llmMs = x.llmMs;
  const outTok = x.outputTokens;
  const billedInput = x.inputTokens + x.cacheReadTokens + x.cacheWriteTokens;
  const hasTtft = x.ttftSamples > 0 && x.ttftMs > 0;
  const out = {
    calls: calls,
    samples: x.ttftSamples,
    llmMs: llmMs,
    outputTokens: outTok,
    billedInput: billedInput,
    /* 首 Token 延迟（TTFT）：无样本 → none */
    ttftAvgMs: null, ttftSource: "none",
    /* 输出吞吐：tokens/s 与每 token 耗时（TPOT） */
    outTokPerSec: null, tpotMs: null, outSource: "none",
    /* 端到端延迟：单次均值与累计（= LLM 用时累计） */
    e2eAvgMs: null, e2eTotalMs: null, e2eSource: "none",
    /* 预处理（Prefill）吞吐 */
    prefillTokPerSec: null, prefillSource: "none",
  };
  if (hasTtft) {
    out.ttftAvgMs = x.ttftMs / x.ttftSamples;
    out.ttftSource = "measured";
  }
  /* 输出吞吐：优先纯生成时间 genMs；缺 genMs 时用 llmMs 估算（含 TTFT，吞吐会偏低） */
  let genMs = 0;
  let genSrc = "none";
  if (x.genMs > 0) { genMs = x.genMs; genSrc = "measured"; }
  else if (llmMs > 0) { genMs = llmMs; genSrc = "estimated"; }
  if (genMs > 0 && outTok > 0) {
    out.outTokPerSec = outTok / (genMs / 1000);
    out.tpotMs = genMs / outTok;
    out.outSource = genSrc;
  }
  /* 端到端：单次均值 = llmMs / calls；累计 = llmMs */
  if (llmMs > 0) {
    out.e2eTotalMs = llmMs;
    if (calls > 0) { out.e2eAvgMs = llmMs / calls; out.e2eSource = "measured"; }
  }
  /* 预处理吞吐 = 预处理 token / TTFT 秒；缺 prefillTokens 用计费输入估算 */
  const pfTok = x.prefillTokens > 0 ? x.prefillTokens : billedInput;
  if (hasTtft && pfTok > 0) {
    out.prefillTokPerSec = pfTok / (x.ttftMs / 1000);
    out.prefillSource = x.prefillTokens > 0 ? "measured" : "estimated";
  }
  return out;
}
/* 毫秒可读化：<1s 用 ms —— TTFT / TPOT 常是几百毫秒，fmtDur 会四舍五入成 0s */
function tokFmtMs(ms) {
  ms = Number(ms) || 0;
  if (!(ms > 0)) return "—";
  if (ms < 1000) return Math.round(ms) + " ms";
  return fmtDurLong(ms);
}
/* 一行性能摘要（Badge tooltip 与复制报告共用）：缺样本显示 —，推算值前加 ≈ */
/* 一行性能摘要（Token Badge 悬停 / 可复制报告共用）：
 * 本轮需求把 TTFT 与 Prefill 从这一行**去掉**（当前运行时无首 Token 样本，
 * 两项恒为「—」，见 openModelPerfDialog 里的同款说明）；其余口径一字未改。 */
function tokPerfLine(b) {
  const p = tokPerfOf(b);
  const est = (v, src, txt) => (v == null ? "—" : (src === "estimated" ? "≈" : "") + txt);
  return (
    I18n.t("出") + " " + est(p.outTokPerSec, p.outSource, Math.round(p.outTokPerSec || 0) + " tok/s") +
    " · TPOT " + est(p.tpotMs, p.outSource, tokFmtMs(p.tpotMs)) +
    " · " + I18n.t("端到端") + " " + est(p.e2eAvgMs, p.e2eSource, tokFmtMs(p.e2eAvgMs))
  );
}
/* ── 逐模型性能下钻弹窗 ──────────────────────────────────────────
 * 从 Token 报告的模型明细行（或「上下文分布 · 本次运行 · 按模型」行）点开。
 * owner 可以为空（本次运行桶没有宿主台账）：那时峰谷时刻取 opts.atFallback
 * （与 openMetricsDistribution 里单桶费用同一口径）。 */
function openModelPerfDialog(owner, bucket, opts) {
  opts = opts || {};
  const b = tokBucketFill(Object.assign({}, bucket || {}));
  const p = tokPerfOf(b);
  const rep = (owner && owner.tokenReport) || null;
  /* 费用：桶自带记账时刻优先，其次宿主台账 lastAt，再其次调用方给的时刻（缺则按高峰） */
  const at = b.at || (rep && Number(rep.lastAt)) || Number(opts.atFallback) || 0;
  let bc = null;
  try {
    if (typeof costOfBucket === "function") bc = costOfBucket(b.provider, b.model, b, at);
  } catch {}
  /* 图像「按张」的模型（中转图像模型没有 token）：单桶口径补一笔图像费用 */
  if (!bc && b.images) {
    try {
      if (typeof costOfImages === "function") bc = costOfImages(b.provider, b.model, b.images);
    } catch {}
  }
  openOverlay(
    I18n.t("模型性能") + " · " + ((b.provider ? b.provider + " · " : "") + (b.model || "?")),
    { persistent: true },
  );
  const body = $("#ovBody");
  /* 推算值加「(推算)」后缀；无样本一律 — */
  const val = (v, src, txt) =>
    v == null ? "—" : txt + (src === "estimated" ? " " + I18n.t("(推算)") : "");
  const table = document.createElement("table");
  table.className = "tok-badge-table model-perf-table";
  const rows = [
    /* 本轮需求：首 Token 延迟（TTFT）与预处理吞吐（Prefill）从界面上**移除** ——
       当前运行时采不到首 Token 样本（dsh 0.2 不再发增量 usage 帧），这两项永远是
       「— / 0」，留着只是噪声。台账字段与 tokPerfOf 的计算逻辑照旧保留，
       将来运行时能采样了再加回这两行即可（口径一行都不用改）。 */
    [I18n.t("输出吞吐"), val(p.outTokPerSec, p.outSource, Math.round(p.outTokPerSec || 0) + " tok/s")],
    [I18n.t("每输出 Token 耗时 (TPOT)"), val(p.tpotMs, p.outSource, tokFmtMs(p.tpotMs))],
    [I18n.t("端到端延迟 · 单次均值"), val(p.e2eAvgMs, p.e2eSource, tokFmtMs(p.e2eAvgMs))],
    [I18n.t("端到端延迟 · 累计"), p.e2eTotalMs == null ? "—" : fmtDurLong(p.e2eTotalMs)],
    [I18n.t("调用次数"), String(p.calls)],
    [I18n.t("输出 token"), fmtTok(p.outputTokens)],
    [I18n.t("图像张数"), b.images ? String(b.images) + I18n.t(" 张") : "—"],
    [I18n.t("LLM 用时"), fmtDurLong(p.llmMs)],
    /* 费用列是**节点**（中转的币值带金币图标）→ 走 appendChild，见 tokCostMarkEl */
    [I18n.t("费用"), bc ? tokCostMarkEl(bc) : "—"],
  ];
  for (const [k, v] of rows) {
    const tr = document.createElement("tr");
    const td1 = document.createElement("td");
    td1.textContent = k;
    const td2 = document.createElement("td");
    if (v && typeof v === "object" && typeof v.nodeType === "number") td2.appendChild(v);
    else td2.textContent = v;
    tr.appendChild(td1);
    tr.appendChild(td2);
    table.appendChild(tr);
  }
  body.appendChild(table);
  const foot = $("#ovFoot");
  const ok = document.createElement("button");
  ok.className = "mini primary";
  ok.textContent = I18n.t("关闭");
  ok.onclick = () => closeOverlay();
  foot.appendChild(ok);
}

function tokFmtPct(n) {
  return (Math.round((Number(n) || 0) * 10) / 10).toString() + "%";
}
/* 墙钟/长时段的可读表达（超过 1 小时用 h） */
function fmtDurLong(ms) {
  ms = Number(ms) || 0;
  if (ms <= 0) return "0s";
  const s = Math.round(ms / 1000);
  if (s < 60) return s + "s";
  if (s < 3600) return fmtDur(ms);
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  return m ? h + "h" + m + "m" : h + "h";
}
/* ── 费用 / 余额（DeepSeek 官方计价）──────────────────────────────
 * 单价与余额接口都在 renderer/app-cost.js 里。本文件对它们**只做可选调用**：
 * 每个入口都带 typeof 守卫，模块没加载 / 非官方路由 / 未知单价时，行为与
 * 今天完全一致（旧 smoke 断言不会因本改动而变）。
 * 会话合计走 tokCostReduce（逐轮之和 + 未覆盖尾段），保证与「按轮次」一致。 */
/* 一个逐模型桶在给定时刻的费用，累加进 acc（空时刻 = 该桶不带记账时刻 → 不计价）。
 * 峰谷（app-cost.js 的空闲半价 / 中转的高峰倍率）只认一个时刻，所以「这一刻」必须
 * 一路传到底：逐轮传该轮 endedAt，合计尾段传累计桶自己的 at。
 * 桶上还带 images（中转「按张」）时，另加一笔图像费用 —— 同一行里 token 与张数各记各的。
 * opts.byCur（可省）：把这一笔同时折进「按币种」的累加表（元 / 币并列显示用）。 */
function tokCostAdd(acc, b, at, opts) {
  if (!acc) return acc;
  const t = tokNum(at) || tokNum(b && b.at);
  if (!(t > 0)) return acc;
  const addOne = (c) => {
    if (!c || !Number.isFinite(Number(c.amount))) return;
    acc.amount += Number(c.amount);
    if (!acc.currency) acc.currency = c.currency || "CNY";
    /* 单价是兜底猜的（价格表里没有的模型按 flash 价）→ 整笔带「估算」标记，
       展示层用 * 标出，别让人把猜的单价当官方价（见 app-cost.js 口径说明） */
    if (c.estimated) acc.estimated = true;
    if (c.peak) acc.peak = true;
    if (c.offPeak) acc.offPeak = true;
    /* 第三方服务商转售的 DeepSeek（opencode 等）：这笔是按 API 价格折算的，
       标记沿着合计一路带上去，展示层才标得出「按 API 价格计费」（见 tokCostMarkEl）。 */
    if (c.apiPrice) acc.apiPrice = true;
    if (opts && opts.byCur && typeof costAddCur === "function") costAddCur(opts.byCur, c);
  };
  if (typeof costOfBucket === "function") {
    let c = null;
    /* 计价区间：一轮的起止时刻（opts.spanStart / opts.spanEnd）。跨了峰谷边界时
       app-cost.js 按时间占比把两档各自计价再相加；同一档内与旧口径逐字一致。 */
    const span = { start: tokNum(opts && opts.spanStart) || t, end: tokNum(opts && opts.spanEnd) || 0 };
    try { c = costOfBucket(b && b.provider, b && b.model, b, t, span); } catch {}
    addOne(c);
  }
  const n = tokNum(b && b.images);
  if (n && typeof costOfImages === "function") {
    let ic = null;
    try { ic = costOfImages(b && b.provider, b && b.model, n); } catch {}
    addOne(ic);
  }
  return acc;
}
/* ⚠ 别再拿 tokCostOfBucket 去算「明细」行（本轮修复）：那是「整个会话的累计桶按
 * 一个时刻判峰谷」的口径，跨了峰谷的会话只能得出一档折扣，与合计（逐轮各自时刻）
 * 打架 —— 明细之和 ≠ 合计，看着就是「明细没加峰谷折扣」。明细一律走
 * tokModelCostOf（按轮次累加，与合计同源）。本函数只给老台账兜底。 */
function tokCostFallback(owner) {
  try {
    if (typeof costOfOwner === "function") return costOfOwner(owner);
  } catch {}
  return null;
}
function tokCostOf(owner) {
  try {
    return tokCostReduce(owner);
  } catch {}
  return tokCostFallback(owner);
}
/* ── 费用曲线：**全报告唯一的一遍计价**（合计 / 按模型明细 / 按轮次共用）──
 * 本轮修复的根子就在这里：过去「合计」按轮次（各轮自己的记账时刻）逐轮计价，
 * 「明细」却拿累计桶 + 一个时刻（桶最近一次入账的 at）整体判峰谷 —— 跨峰谷的
 * 会话里这两条路必然对不上（明细要么全价、要么全程半价），用户看到的就是
 * 「明细没加峰谷折扣，只有总计加了」。
 * 现在两侧共用本函数：一遍走完，同时给出
 *   · 合计：逐轮之和 + 未覆盖尾段（老台账没有 roundList 时的兜底）
 *   · 逐模型：各模型分到的那部分（同理逐轮计价），累加起来 = 合计
 *   · 峰谷标记：这一遍里是否有未被折扣的（peak）/ 已被折扣的（offPeak）份量，
 *     供明细行标「峰 / 谷」—— 只在真算出费用时给，算不出费用的路由不带标记。
 * allAt / atOf 是同一趟里的两个视图：allAt = 合计，atOf[k] = 某个模型键，
 * 两者都由同一份成本曲线派生，所以「明细之和 = 合计」是本函数的恒等式。 */
function tokCostCurve(owner, atOf) {
  if (!owner || typeof costOfBucket !== "function") return null;
  const rounds = tokViewRounds(owner);
  const models = tokViewModels(owner);
  const rep = (owner && owner.tokenReport) || null;
  const acc = { amount: 0, currency: "", estimated: false };
  /* 按币种各记各的（键 = "CNY" / "COIN"）：混合会话里官方 ¥ 与中转币并列显示，
     绝不把币折进 ¥。合计 / 明细 / 逐轮三条路都往这里折同一份，口径不会分叉。 */
  const byCur = {};
  const allAt = {};
  /* 峰谷标记只按**逐轮记账时刻**记（尾段兜底那一遍不算：老台账按 lastAt 猜出来的
     折扣不当结论展示）。合计与逐模型各记各的，明细行的「峰 / 谷」才与该行金额同源。
     时刻一律取轮次自己的 endedAt / at —— 不读桶上的 at：那是「最近一次入账」，跟新到
     最后一轮，会把早先的高峰轮也当成谷时（正是本 bug 的来源，标记不能重蹈）。 */
  const markPeak = (bucket, at) => {
    if (!(tokNum(at) > 0) || typeof costIsPeakAt !== "function") return;
    if (costIsPeakAt(tokNum(at))) bucket.peak = true;
    else bucket.offPeak = true;
  };
  for (const rec of rounds) {
    const at = tokNum(rec && rec.endedAt) || tokNum(rec && rec.at);
    if (!(at > 0)) continue;
    /* 这一轮的计价区间：起始时刻（rec.at / startedAt）→ 结束时刻。正好压在峰谷
       边界上的轮次由计价侧按时间占比切两段各自算，不再拿一个时刻覆盖整轮。 */
    const from = tokNum(rec && rec.at) || tokNum(rec && rec.startedAt) || at;
    markPeak(allAt, at);
    const bm = rec && rec.byModel && typeof rec.byModel === "object" ? rec.byModel : {};
    for (const k of Object.keys(bm)) {
      const part = tokCostAdd({ amount: 0, currency: "" }, bm[k] || {}, at, {
        byCur: byCur,
        spanStart: from,
        spanEnd: at,
      });
      const aux = atOf && atOf[k];
      tokCostFoldAux(part, aux, at);
      if (part.amount || part.currency) {
        if (part.peak) allAt.peak = true;
        if (part.offPeak) allAt.offPeak = true;
        acc.amount += part.amount;
        if (part.currency && !acc.currency) acc.currency = part.currency;
        if (part.estimated) acc.estimated = true;
        if (part.peak) acc.peak = true;
        if (part.offPeak) acc.offPeak = true;
        if (part.apiPrice) acc.apiPrice = true;
      }
    }
  }
  /* 尾段：累计台账里没被任何一轮记到的量（老台账没有 roundList；轮次被清过也会走到这里） */
  const covered = { billed: 0, output: 0, reads: 0, writes: 0 };
  for (const rec of rounds) {
    const u = tokRoundUsage(rec);
    covered.billed += u.billed;
    covered.output += u.output;
    covered.reads += u.reads;
    covered.writes += u.writes;
  }
  let tbilled = 0, toutput = 0, treads = 0, twrites = 0;
  for (const b of models) {
    tbilled += tokNum(b.inputTokens) + tokNum(b.cacheReadTokens) + tokNum(b.cacheWriteTokens);
    toutput += tokNum(b.outputTokens);
    treads += tokNum(b.cacheReadTokens);
    twrites += tokNum(b.cacheWriteTokens);
  }
  const restBilled = Math.max(0, tbilled - covered.billed);
  const restOut = Math.max(0, toutput - covered.output);
  if (restBilled > 0 || restOut > 0) {
    const restM = {
      billed: restBilled, output: restOut,
      reads: Math.max(0, treads - covered.reads),
      writes: Math.max(0, twrites - covered.writes),
    };
    const repAt = tokNum(rep && rep.lastAt) || 0;
    for (const b of models) {
      const at = tokNum(b.at) || repAt;
      if (!(at > 0)) continue;
      const share = tbilled + toutput > 0
        ? (tokNum(b.inputTokens) + tokNum(b.cacheReadTokens) + tokNum(b.cacheWriteTokens) + tokNum(b.outputTokens)) /
          (tbilled + toutput)
        : 0;
      if (!(share > 0)) continue;
      const part = tokCostAdd({ amount: 0, currency: "" }, {
        provider: b.provider, model: b.model,
        inputTokens: restM.billed * share,
        cacheReadTokens: restM.reads * share,
        cacheWriteTokens: restM.writes * share,
        outputTokens: restM.output * share,
      }, at, { byCur: byCur });
      const key = tokKey(b.provider, b.model);
      tokCostFoldAux(part, atOf && atOf[key], at);
      if (part.amount || part.currency) {
        acc.amount += part.amount;
        if (part.currency && !acc.currency) acc.currency = part.currency;
        if (part.estimated) acc.estimated = true;
        if (part.peak) acc.peak = true;
        if (part.offPeak) acc.offPeak = true;
        if (part.apiPrice) acc.apiPrice = true;
      }
    }
  }
  /* 图像「按张」的尾段：累计台账里有张数、但逐轮没覆盖到的那些
     （老台账 / 轮次被清过 / 图像条目直接入的累计账）。
     逐轮已覆盖的张数由上面的轮循环按各轮时刻计价，这里只补差额，不重复计。 */
  const roundImgs = {};
  for (const rec of rounds) {
    const bm = rec && rec.byModel && typeof rec.byModel === "object" ? rec.byModel : {};
    for (const k of Object.keys(bm)) roundImgs[k] = tokNum(roundImgs[k]) + tokNum(bm[k] && bm[k].images);
  }
  const repAt = tokNum(rep && rep.lastAt) || 0;
  for (const b of models) {
    const key = tokKey(b.provider, b.model);
    const rest = tokNum(b.images) - tokNum(roundImgs[key]);
    if (!(rest > 0) || typeof costOfImages !== "function") continue;
    const at = tokNum(b.at) || repAt;
    if (!(at > 0)) continue;
    let ic = null;
    try { ic = costOfImages(b.provider, b.model, rest); } catch {}
    if (!ic || !Number.isFinite(Number(ic.amount))) continue;
    acc.amount += Number(ic.amount);
    if (!acc.currency) acc.currency = ic.currency || "CNY";
    if (typeof costAddCur === "function") costAddCur(byCur, ic);
    tokCostFoldAux(ic, atOf && atOf[key], at);
  }
  const any = acc.amount !== 0 || !!acc.currency;
  if (!any) return { total: null, allAt: allAt, byCur: byCur };
  return {
    total: {
      currency: acc.currency || "CNY",
      amount: acc.amount,
      estimated: acc.estimated,
      /* 第三方服务商转售的 DeepSeek 那一份（按 API 价格折算）→ 合计也要标口径 */
      apiPrice: !!acc.apiPrice,
    },
    byCur: byCur,
    allAt: allAt,
  };
}
/* 把一趟计价的结果折进辅助累加器（合计总额之外的那一份：某个模型键）：
 * 金额永远相加（同模型可能多笔拼出来 —— 多轮各一笔），峰谷与估算标记按「有过即真」
 * 合并，且只在**这一笔真算出费用**时记（算不出费用的路由 / 未知单价是空账 → 不误标峰谷）。
 * 峰谷档直接取 costOfBucket（app-cost.js）返回的 peak / offPeak —— 它按该笔自己的
 * 记账时刻判，官方与中转两条路都已给全；这里只在两者都缺（老口径 / 单独切片跑）
 * 时按时刻兜底一次，保证「算得出费用的行一定有档位」（圆点悬停据此上色）。 */
function tokCostFoldAux(part, aux, at) {
  if (!part || !aux) return;
  if (!(part.amount || part.currency)) return;
  aux.amount = (aux.amount || 0) + tokNum(part.amount);
  if (part.currency && !aux.currency) aux.currency = part.currency;
  if (part.estimated) aux.estimated = true;
  /* 第三方服务商转售的 DeepSeek：这一行的钱是按 API 价格折算的（展示层标注口径） */
  if (part.apiPrice) aux.apiPrice = true;
  /* 图像「按张」：金额之外把张数也留在这一行（明细表要显示「N 张」） */
  if (part.images) aux.images = tokNum(aux.images) + tokNum(part.images);
  if (part.peak || part.offPeak) {
    if (part.peak) aux.peak = true;
    if (part.offPeak) aux.offPeak = true;
    return;
  }
  if (typeof costIsPeakAt === "function" && tokNum(at) > 0) {
    if (costIsPeakAt(at)) aux.peak = true;
    else aux.offPeak = true;
  }
}
/* 会话合计费用（只读展示；与「按轮次」逐轮费用同源，保证合计 = 逐轮之和）：
 *   · 已入账轮 + 在途轮 → 逐轮按各自时刻计价求和（各轮峰谷互不串味）
 *   · 老台账 / 逐轮没覆盖到的尾段 → 剩下的量按累计桶自己的时刻补一段
 *   · 峰谷标记随返回值一起给出（offPeak = 这一遍里确有被折扣的份量） */
function tokCostReduce(owner) {
  const curve = tokCostCurve(owner, null);
  if (!curve) return null;
  if (!curve.total) return null;
  const out = { currency: curve.total.currency, amount: curve.total.amount, estimated: curve.total.estimated };
  if (curve.total.apiPrice) out.apiPrice = true;
  if (curve.allAt && (curve.allAt.peak || curve.allAt.offPeak)) {
    out.peak = !!curve.allAt.peak;
    out.offPeak = !!curve.allAt.offPeak;
  }
  /* 混合会话（官方 ¥ + 中转币）：把「按币种」那一份一起交出去，展示层并列显示。 */
  if (curve.byCur && Object.keys(curve.byCur).length > 1) out.byCur = curve.byCur;
  return out;
}
/* 「按模型」明细行的费用（本轮修复的主战场）：
 * 与合计**同一趟**逐轮计价，取该模型分到的那一份 —— 明细逐行相加 = 合计行，
 * 峰谷按各轮自己的记账时刻判，不再拿累计桶的最近时刻给整段会话定一个折扣档。
 * 老台账（没有 roundList）没有「逐轮」可依，仍回落单桶口径（桶 at → 台账 lastAt），
 * 这是唯一的例外，与合计的尾段兜底同一口径。 */
function tokModelCostOf(b, owner) {
  if (!b) return null;
  const key = tokKey(b.provider, b.model);
  const aux = { amount: 0, currency: "", estimated: false };
  const curve = tokCostCurve(owner, { [key]: aux });
  if (curve && aux.currency) {
    return {
      currency: aux.currency,
      amount: aux.amount,
      estimated: !!aux.estimated,
      peak: !!aux.peak,
      offPeak: !!aux.offPeak,
      /* 这一行的钱是按 API 价格折算的（第三方服务商转售的 DeepSeek）→ 展示层标注 */
      apiPrice: !!aux.apiPrice,
      images: tokNum(aux.images),
      /* 价目真源要「服务商 + 模型」两个字段：挂在费用对象上，展示层（圆点悬停的
         价位简要 / 金额格 title）才查得到单价，不必再各自回查一遍桶。 */
      provider: b.provider,
      model: b.model,
    };
  }
  /* 逐轮这一层没算出费用时：只有图像张数的模型（纯出图、无 token）走单桶口径，
     其余（非官方路由 / 未知单价）与旧行为一致 —— 交给 tokCostOfBucket 收尾。 */
  return tokCostOfBucket(b, owner);
}
/* 单桶费用：桶自带 at 优先；老台账（桶无 at）用宿主台账 lastAt 兜底判峰谷。
 * 图像「按张」的桶在 token 侧算不出费用，这里补一笔图像费用（否则明细会显示 —）。 */
function tokCostOfBucket(b, owner) {
  const bb = b || {};
  const t = tokNum(bb.at) || tokNum(owner && owner.tokenReport && owner.tokenReport.lastAt);
  let c = null;
  try {
    if (typeof costOfBucket === "function") c = costOfBucket(bb.provider, bb.model, bb, t);
  } catch {}
  if (c) return c;
  const n = tokNum(bb.images);
  if (n && typeof costOfImages === "function") {
    try { return costOfImages(bb.provider, bb.model, n); } catch {}
  }
  return null;
}
/* 费用金额的「统一进账口径」：COIN 的 amount 已经是币值，¥ 的原样。
 * 之所以要这一步：fmtMoney(amount, "COIN") 与「元值换算后再格式化」必须得到同一个字符串，
 * 免得两处（列表与合计）算法分叉。 */
function tokMoney(c) {
  if (!c) return "—";
  try {
    if (typeof fmtMoney === "function") return fmtMoney(c.amount, c.currency);
  } catch {}
  return "—";
}
/* 分币种并列显示：混合会话返回 "¥1.23 + 61.5 币"，单币种与旧行为逐字一致。
 * 中转（COIN）走币口径、官方（CNY）走 ¥ 口径，两边都保留自己的真账。 */
function tokMoneyMulti(c) {
  if (!c) return "—";
  const parts = c.byCur && typeof c.byCur === "object" ? c.byCur : null;
  const keys = parts ? Object.keys(parts).filter((k) => parts[k]) : [];
  if (keys.length < 2) return tokMoney(c);
  const out = [];
  for (const k of ["CNY", "COIN"]) {
    /* 只认这两种已知币种：未知键（USD 等）按原样跟在后面，不吞 */
    if (keys.indexOf(k) < 0) continue;
    const seg = tokMoney({ currency: k, amount: parts[k].amount });
    out.push(seg + (parts[k].estimated ? "*" : ""));
  }
  for (const k of keys) {
    if (k === "CNY" || k === "COIN") continue;
    const seg = tokMoney({ currency: k, amount: parts[k].amount });
    out.push(seg + (parts[k].estimated ? "*" : ""));
  }
  return out.join(" + ");
}
/* 费用展示值：单价是兜底猜的（价格表里没有的模型按 flash 价）→ 追加 * 标记。
 * 第三方服务商（opencode 等）转售的 DeepSeek → 追加「（API 价）」：这笔是按 API 价目
 * 折算出来的，实际扣费在第三方那边（用户口径：也正常计费，但要标注是按 API 价格计费）。
 * 混合会话（官方 ¥ + 中转币）经 tokMoneyMulti 并列显示成「¥1.23 + 61.5 币」。 */
function tokCostMark(c) {
  if (!c) return "—";
  return tokMoneyMulti(c) + (c.estimated ? "*" : "") + (c.apiPrice ? I18n.t("（API 价）") : "");
}
/* ── 费用单元格的 **DOM 版**（表格 / 弹窗用；纯文本入口继续用 tokCostMark）────
 * 中转的币值要带金币图标（需求口径：与设置里中转余额同一套元件），而图标是节点、
 * 没法拼进字符串，所以表格格外走这一套：
 *   · tokMoneyEl(c)  金额节点：COIN → 「0.62 + 金币」（app-cost.js 的 costMoneyEl），
 *                    ¥ → 纯文本，混合会话 → 「¥1.23 + 61.5币」（两个节点拼一串）
 *   · tokCostMarkEl(c)  在金额后面补上估算 * 与峰谷标记（与文本版口径逐条对齐） */
function tokMoneyEl(c) {
  const seg = (currency, amount) =>
    typeof costMoneyEl === "function"
      ? costMoneyEl(amount, currency)
      : document.createTextNode(tokMoney({ currency: currency, amount: amount }));
  const wrap = document.createElement("span");
  wrap.className = "tok-cost-amt";
  if (!c) {
    wrap.textContent = "—";
    return wrap;
  }
  const parts = c.byCur && typeof c.byCur === "object" ? c.byCur : null;
  const keys = parts ? Object.keys(parts).filter((k) => parts[k]) : [];
  if (keys.length < 2) {
    wrap.appendChild(seg(c.currency, c.amount));
  } else {
    const order = ["CNY", "COIN"].filter((k) => keys.indexOf(k) >= 0).concat(
      keys.filter((k) => k !== "CNY" && k !== "COIN"),
    );
    order.forEach((k, i) => {
      if (i) wrap.appendChild(document.createTextNode(" + "));
      wrap.appendChild(seg(k, parts[k].amount));
      if (parts[k].estimated) wrap.appendChild(document.createTextNode("*"));
    });
  }
  return wrap;
}
/* 「按 API 价格计费」的完整口径（悬停 / title 用）：金额是拿 DeepSeek 官方价目折算的，
 * 但服务的钱实际付给第三方（opencode 这类），其单价 / 套餐与官方不一定相同 ——
 * 所以这一笔只能当参考，不等于第三方那边的真实账单。 */
function tokApiPriceTip() {
  return I18n.t("按 API 价格计费：第三方服务商的 DeepSeek 模型按其官方 API 价目折算，实际单价可能不同");
}
function tokCostMarkEl(c, owner) {
  const wrap = document.createElement("span");
  wrap.className = "tok-cost-mark";
  if (!c) {
    wrap.textContent = "—";
    return wrap;
  }
  wrap.appendChild(tokMoneyEl(c));
  if (c.estimated) wrap.appendChild(document.createTextNode("*"));
  /* 第三方服务商那份费用：金额后面挂一枚「（API 价）」标签，悬停给完整口径 */
  if (c.apiPrice) {
    const tag = document.createElement("span");
    tag.className = "tok-cost-api";
    tag.textContent = I18n.t("（API 价）");
    tag.title = tokApiPriceTip();
    wrap.appendChild(tag);
  }
  return wrap;
}
/* 峰谷位（口径沿用）：从计价那一趟按**各轮记账时刻**记下的 peak / offPeak 给出
 * 这一行到底落了哪一档 —— { peak: 有全价份量, offPeak: 有折扣份量 }。
 * 两者都为真 = 这一行跨了峰谷两个时段（展示层按「峰」处理 —— 全价是默认档）。
 * **只认这一行自己的费用对象**：算不出费用（null / 两个标记都空）就返回空档 ——
 * 不拿台账里的其它轮次「借」一档过来（非官方路由的行会被借出一个凭空的档）。 */
function tokPeakBands(c) {
  const out = { peak: false, offPeak: false };
  if (!c) return out;
  out.peak = !!c.peak;
  out.offPeak = !!c.offPeak;
  return out;
}
/* ── 峰谷标记：**整段文字的颜色**（用户口径「移除会话里的峰 / 谷文字标记，改成
 * 给左侧的模型（名字）上色：谷 = 绿、峰 = 橙红，鼠标 hover 显示峰谷与价位简要」）──
 *   · 谷（只有折扣份量 offPeak）→ 整段模型名染绿（--green）；
 *   · 峰（有全价份量 peak，含跨峰谷的混合行 —— 全价是默认档）→ 整段染橙红（--orange）；
 *   · 都没算出峰谷（非官方路由 / 未知单价 / 未计价）→ 不上色、不给悬停（不凭空染一档）。
 * 判据与该行金额同一来源（计价那一趟记下的 peak / offPeak），不是另算一遍。
 * 上一版用的是名字旁一枚 6px 圆点（.tok-peak-dot），按最新口径已整体下线：
 * 现在染的是模型名 / 轮次标题这**一段文字**本身（色卡仍只取主题变量，浅色主题
 * 有自己的 --green / --orange，不必另写色板）。
 * 只返回档位与悬停文案，DOM 由调用方按各自的单元格结构上色 —— 三处（按模型表、
 * 按轮次表、轮次下钻的该轮按模型表）共用这一份判据。 */
function tokPeakMark(c) {
  const g = tokPeakBands(c);
  /* 第三方服务商的 DeepSeek：金额是按 API 价格折算的，必须有悬停口径（哪怕没有峰谷档） */
  const api = !!(c && c.apiPrice);
  if (!g.peak && !g.offPeak && !api) return { cls: "", tip: "" };
  return {
    cls: g.peak ? "tok-peak-peak" : g.offPeak ? "tok-peak-off" : "",
    tip: tokPeakHoverText(c),
  };
}
/* 悬停文案：峰谷口径 + 价位简要（两段都缺就空串 → 调用方不写 title） */
function tokPeakHoverText(c) {
  return [tokPeakTip(c), tokPriceBrief(c)].filter(Boolean).join(" · ");
}
/* 悬停里的「价位简要」：这一行的模型在**当前这一档**的单价（元 / 百万 token，三项）。
 * 价目真源一律走 app-cost.js 的 costPriceFor（中转 = 随快照下发的真价目，缺席退回
 * 内置表；官方 = DS_PRICE + 配置覆盖），**缺失就不写**，绝不猜价。
 * 官方路由的价目表是**高峰表价**：整行都在谷时还要乘上折扣比例（costOffPeakRatio，
 * 默认半价），否则悬停会写着高峰价、帐却是半价 —— 两边对不上。
 * 跨峰谷的混合行不带折扣（两档都发生过，标一个折后价只会误导）。 */
function tokPriceTierOf(provider, model, offOnly) {
  try {
    if (typeof costPriceFor !== "function") return null;
    const p = costPriceFor(provider, model);
    if (!p) return null;
    let hit = Number(p.cacheHit) || 0;
    let miss = Number(p.cacheMiss) || 0;
    let out = Number(p.output) || 0;
    if (!hit && !miss && !out) return null;
    let discounted = false;
    if (offOnly) {
      let ratio = 1;
      try {
        if (typeof costOffPeakRatio === "function") ratio = costOffPeakRatio();
      } catch {}
      if (Number.isFinite(ratio) && ratio > 0 && ratio < 1) {
        hit *= ratio;
        miss *= ratio;
        out *= ratio;
        discounted = true;
      }
    }
    return { cacheHit: hit, cacheMiss: miss, output: out, estimated: !!p.estimated, discounted: discounted };
  } catch {}
  return null;
}
/* 单价文本：至少两位小数、最多三位（0.04 → 0.04、2 → 2.00、0.3 → 0.30），
 * 免得 ¥2 与 ¥2.0 这种同一档价在界面上写成两种样子。 */
function tokNum3(v) {
  const n = Number(v) || 0;
  if (!n) return "0";
  return n.toFixed(3).replace(/\.?0+$/, "") || "0";
}
function tokPriceText(pr, coin, peak) {
  if (!pr) return "";
  const unit = I18n.t(" 元/百万 token");
  return (
    I18n.t("价目：缓存命中 ") + tokNum3(pr.cacheHit) +
    I18n.t(" · 未命中 ") + tokNum3(pr.cacheMiss) +
    I18n.t(" · 输出 ") + tokNum3(pr.output) + unit +
    (pr.discounted ? I18n.t("（谷时折扣价）") : "") +
    (coin ? (peak ? I18n.t("（高峰 × 高峰倍率）") : I18n.t("（空闲价，无高峰倍率）")) : "") +
    (pr.estimated ? I18n.t("（估算单价）") : "")
  );
}
function tokPriceBrief(c) {
  if (!c) return "";
  const coin = String(c.currency || "").toUpperCase() === "COIN";
  /* 价目只认这两项：费用对象自带（tokModelCostOf / tokRoundCost 都挂上）优先，
     缺席时退回桶本身（单桶口径的调用方传的就是桶）。 */
  const b = c.bucket || c;
  const prov = b && b.provider != null ? b.provider : c.provider;
  const model = b && b.model != null ? b.model : c.model;
  if (prov == null || !model) return "";
  /* 档位从**计价那一趟**的标记取（与金额同源）：只有折扣份量才按折后价显示 */
  const g = tokPeakBands(c);
  const pr = tokPriceTierOf(prov, model, g.offPeak && !g.peak);
  if (!pr) return "";
  return tokPriceText(pr, coin, !!c.peak);
}
/* 峰谷的悬停解释（纯高峰行也说明一句，让「橙红 = 高峰全价」有据可依）。
 * 中转（币）那一档与官方口径不同，所以先按币种给专门的说法：
 *   · 中转：空闲 1 倍、高峰 × peakMultiplier（内置价目 + 与云端同源的时段判据，
 *     见 app-cost.js 的 RELAY_PRICE / costRelayIsPeak）；
 *   · 官方：空闲 = 谷时半价（DS_OFFPEAK_RATIO）。
 * 币行的 peak/offPeak 标记由 app-cost.js 给出（不在 tokCostFoldAux 里另判）。 */
function tokPeakTip(c) {
  if (!c) return "";
  const g = tokPeakBands(c);
  const coin = String(c.currency || "").toUpperCase() === "COIN";
  const peak = g.peak;
  const off = g.offPeak;
  let tip = "";
  if (coin) {
    if (peak)
      tip = I18n.t("中转计费：高峰时段单价 × 高峰倍率（价目取中转站随快照下发的那份，缺席退回客户端内置表）");
    else if (off) tip = I18n.t("中转计费：当前为空闲时段，按价目原价（无高峰倍率）");
  } else if (peak && off)
    tip = I18n.t("该行含高峰（全价）与空闲（谷时半价）两个时段的用量：已按各轮各自的记账时刻分别计价");
  else if (off) tip = I18n.t("该行按空闲时段计价（谷时半价）");
  else if (peak) tip = I18n.t("高峰时段全价（空闲时段半价）");
  /* 第三方服务商（opencode 等）转售的 DeepSeek：口径必须跟着金额走（用户需求：
     也按正常计费，但要标注是按 API 价格计费）*/
  if (c.apiPrice) return [tokApiPriceTip(), tip].filter(Boolean).join(" · ");
  return tip;
}
/* 摘要里的费用片段：算不出费用时返回空串（不显示） */
function tokCostText(owner) {
  const c = tokCostOf(owner);
  return c ? "≈" + tokCostMark(c) : "";
}
/* 余额纯文本：读 app-cost.js 的缓存，没查过 / 非官方路由返回空串 */
function tokBalanceText() {
  try {
    if (typeof _dsBal === "undefined" || !_dsBal || !_dsBal.data) return "";
    const main = _dsBal.data.main;
    if (!main) return "";
    return (
      fmtMoney(main.total, main.currency) + " · " + I18n.t("更新于") + " " + fmtTime(_dsBal.data.at)
    );
  } catch {
    return "";
  }
}
/* 一轮运行结束后节流刷新余额（60s 内不重复请求），拿到结果再重画本会话 Badge */
let _tokBalRefreshedAt = 0;
function tokBalanceRefresh(owner) {
  if (typeof balanceGet !== "function") return;
  const now = Date.now();
  if (now - _tokBalRefreshedAt < 60000) return;
  _tokBalRefreshedAt = now;
  try {
    Promise.resolve(balanceGet(true)).then(
      () => {
        if (owner) tokBadgeTouch(owner, true);
      },
      () => {},
    );
  } catch {}
}
function tokBadgeSummary(rep, t, running, owner) {
  const parts = [];
  parts.push("Σ " + fmtTok(t.totalTokens) + " tok");
  parts.push(
    I18n.t("入") + fmtTok(t.billedInput) + I18n.t(" · 出") + fmtTok(t.outputTokens),
  );
  parts.push(I18n.t("缓存命中 ") + Math.round(t.cacheHitPct) + "%");
  if (t.models > 1) parts.push(t.models + I18n.t(" 模型"));
  /* 图像「张」：只有真有图像用量时才出现（普通会话不多个 0 张的噪声） */
  if (t.images) parts.push(t.images + I18n.t(" 张图"));
  if (t.rounds) parts.push(t.rounds + I18n.t(" 轮"));
  parts.push("⏱ " + fmtDurLong(t.wallMs || t.spanMs));
  const cost = tokCostText(owner);
  if (cost) parts.push(cost);
  let s = parts.join(" · ");
  if (running) s = I18n.t("运行中 · ") + s;
  return s;
}
/* 「入 X · 出 Y」两段带色（本次需求 · 用户口径「token 输入输出用更醒目的绿色和蓝色」）：
   容器类名取 **.dsh-tok-io**（不是 .dsh-tok）—— .dsh-tok-in / .dsh-tok-out 是**色类**，
   容器再挂色类会让 `querySelector(".dsh-tok-in")` 先命中容器（取色 / 断言都拿错节点，
   实测拿到的是「182K · 出」这串拼起来的文本）。
   **色只上数码，标签「入 / 出」一律中性墨色**（用户报「入和出中的『出』字被错误上色」）：
   两段传进来的是**完整片段文本**（inTxt = "182K"、outTxt 自带分隔标签「 · 出」），
   tokIoParts 在「首个数码」处切开成「标签 + 值」——标签走 .dsh-tok-label（inherit 墨色），
   只有数码值落进 .dsh-tok-in / .dsh-tok-out 色类。切法只用正则，不认死中文，
   免得哪天标签换成别的字又被一起染上色。
   （此前 outTxt 把 ioMid「 · 出」拼在数码后面、整段塞进绿色 span，"出" 跟着变绿。）
   颜色定义只在 css/dsh-tokens.css 一处（这里不另写色值）。
   拿不到 DOM 时降级成纯文本（本函数只被渲染层调用，降级只为稳妥）。 */
/* 片段拆成 { label, value }：label = 前导标签（"入" / " · 出" / "Out" …）；
   首字符就是数码（没有标签）时 label 为空串；整段无标签时 value = 整段，一字不丢。
   识别口径：value 从**首个数字（或正负号）**起算，标签只吃它前面的部分。 */
function tokIoParts(txt) {
  const s = String(txt == null ? "" : txt);
  const m = /[-+]?\d/.exec(s);
  if (!m || m.index === 0) return { label: "", value: s };
  return { label: s.slice(0, m.index), value: s.slice(m.index) };
}
/* 追加一段「标签（中性墨色）+ 值（色类）」。真 DOM 路；返回 false = 该环境建不出节点。 */
function tokIoAppendSeg(el, txt, cls) {
  if (!el || typeof el.appendChild !== "function") return false;
  if (
    typeof document === "undefined" ||
    !document.createElement ||
    typeof document.createTextNode !== "function"
  )
    return false;
  const p = tokIoParts(txt);
  if (p.label) {
    const lab = document.createElement("span");
    lab.className = "dsh-tok-label";
    lab.textContent = p.label;
    el.appendChild(lab);
  }
  const v = document.createElement("span");
  v.className = cls;
  v.textContent = p.value;
  el.appendChild(v);
  return true;
}
function tokInOutNode(inv, outv) {
  const wrap =
    typeof document !== "undefined" && document.createElement
      ? document.createElement("span")
      : null;
  /* 无 DOM 的降级路：两段原样串起来（文本口径与真 DOM 路逐字一致，色自然没有）。 */
  if (!wrap || typeof wrap.appendChild !== "function")
    return String(inv) + " · " + String(outv);
  wrap.className = "dsh-tok-io";
  if (!tokIoAppendSeg(wrap, inv, "dsh-tok-in")) return String(inv) + " · " + String(outv);
  /* 两段之间的分隔符与旧文案逐字一致（「 · 」）—— 复制报告与冒烟都按旧文案比对。
     第二段自带标签（ioMid = 「 · 出」）时分隔符就在标签里，不再另插一枚（免得「 · · 出」）；
     拿不到 ioMid（词条缺失 / 桩环境返回空串）时两段直接相接，与 tokBadgeSummaryEl
     的降级路 `inTxt + ioMid + outTxt` 文本一致 —— 降级路与真路不许拼出两种文本。 */
  if (typeof document.createTextNode === "function" && !tokIoParts(outv).label)
    wrap.appendChild(document.createTextNode(" · "));
  tokIoAppendSeg(wrap, outv, "dsh-tok-out");
  return wrap;
}
/* 与上面同源的一段纯文本（tooltip / 复制报告里仍然只认字符串）。 */
function tokInOutText(inv, outv) {
  return String(inv) + " · " + String(outv);
}
/* 带色版的摘要（Token 报告折叠态那一行）：与 tokBadgeSummary **逐项同源、同一顺序** ——
   「Σ X tok」纯文本 +「入 X · 出 Y」两段带色（输入蓝 / 输出绿，中间按旧文案的「 · 」分隔）
   + 其余（缓存命中 / 模型数 / 轮数 / 耗时 / 费用）照旧。
   文本口径与 tokBadgeSummary 逐字一致（差别只在那两段被拆成带色节点）。
   **标签不染色**（本轮修复）：色只落在两段数码上，「入」与「 · 出」由 .dsh-tok-label 承载。 */
function tokBadgeSummaryEl(rep, t, running, owner) {
  const box =
    typeof document !== "undefined" && document.createElement
      ? document.createElement("span")
      : null;
  /* 旧摘要里「入 …」与「出 …」之间在中文界面是「 · 」（英文界面是「 · out」的形式：
     I18n.t(" · 出") 本身就带前导分隔符，这里照它的原文取用，不自己拼分隔符）。 */
  const ioMid = I18n.t(" · 出");
  const parts = [];
  if (running) parts.push(I18n.t("运行中"));
  parts.push("Σ " + fmtTok(t.totalTokens) + " tok");
  const tail = [];
  tail.push(I18n.t("缓存命中 ") + Math.round(t.cacheHitPct) + "%");
  if (t.models > 1) tail.push(t.models + I18n.t(" 模型"));
  if (t.rounds) tail.push(t.rounds + I18n.t(" 轮"));
  tail.push("⏱ " + fmtDurLong(t.wallMs || t.spanMs));
  const cost = tokCostText(owner);
  if (cost) tail.push(cost);
  const inTxt = fmtTok(t.billedInput);
  const outTxt = fmtTok(t.outputTokens);
  if (!box || typeof box.appendChild !== "function") {
    parts.push(I18n.t("入") + inTxt + (ioMid || " / ") + outTxt);
    for (const x of tail) parts.push(x);
    return parts.join(" · ");
  }
  /* 与 tokBadgeSummary 的文本逐字一致：标签「入」与「 · 出」都中性墨色，
     只有两段数码落进色类（.dsh-tok-in / .dsh-tok-out）。 */
  box.appendChild(document.createTextNode(parts.join(" · ")));
  box.appendChild(tokInOutNode(I18n.t("入") + inTxt, (ioMid || " / ") + outTxt));
  box.appendChild(document.createTextNode(" · " + tail.join(" · ")));
  return box;
}

/* 「按轮次」文本段（Badge tooltip 与复制报告共用）：
 * 序号 / 标题（含来源与在途标记）/ 轮步 / 计费输入·输出 / LLM 用时 / 费用 / 性能摘要。
 * 只读展示，合计口径仍在上面的合计段；列全部轮次（不再截断）。 */
function tokRoundsLines(owner, indent) {
  const rounds = tokViewRounds(owner);
  const L = [];
  if (!rounds.length) return L;
  const pad = indent || "  ";
  L.push(I18n.t("按轮次") + " (" + rounds.length + "):");
  for (let i = 0; i < rounds.length; i++) {
    const rec = rounds[i] || {};
    const rt = tokRoundTotals(rec);
    const rc = tokRoundCost(owner, rec);
    const fromLabel = tokRoundTitleFromLabel(rec.titleFrom);
    L.push(
      pad + "#" + (rounds.length - i) + " " + tokRoundTitle(rec) +
        (fromLabel ? " [" + fromLabel + "]" : "") +
        (rec.live ? " [" + I18n.t("运行中") + "]" : "") +
        ": " + (rec.turns || 0) + I18n.t(" 轮 · ") + (rec.steps || 0) + I18n.t(" 步") +
        ", " + I18n.t("入") + fmtTok(rt.billedInput) + I18n.t(" · 出") + fmtTok(rt.outputTokens) +
        ", LLM " + fmtDurLong(rt.llmMs) +
        /* 本轮口径：峰 / 谷不再以文字跟金额（标记改成界面上的颜色圆点）→ 纯文本行只报数 */
        (rc ? ", " + I18n.t("费用") + " ≈" + tokCostMark(rc) : "") +
        ", " + tokRoundPerfLine(rec),
    );
  }
  return L;
}
function tokBadgeTitleText(owner) {
  const t = tokViewTotals(owner);
  const lines = [];
  lines.push(I18n.t("本会话累计 Token 消耗") + " · " + tokBadgeSummary(owner.tokenReport, t, false, owner));
  for (const b of tokViewModels(owner)) {
    const bt = b.inputTokens + b.cacheReadTokens + b.cacheWriteTokens;
    const hit = bt > 0 ? (b.cacheReadTokens / bt) * 100 : 0;
    const bc = tokModelCostOf(b, owner);
    lines.push(
      (b.provider ? b.provider + " · " : "") + b.model +
        ": " + I18n.t("入") + " " + fmtTok(bt) + " (" + I18n.t("缓存读") + " " + fmtTok(b.cacheReadTokens) + ", " + I18n.t("命中") + " " + Math.round(hit) + "%)" +
        ", " + I18n.t("出") + " " + fmtTok(b.outputTokens) +
        (b.reasoningTokens ? ", " + I18n.t("推理") + " " + fmtTok(b.reasoningTokens) : "") +
        ", " + b.calls + I18n.t(" 次调用, LLM ") + fmtDurLong(b.llmMs) +
        (b.toolMs ? " · " + I18n.t("工具") + " " + fmtDurLong(b.toolMs) : "") +
        (bc ? ", " + I18n.t("费用") + " ≈" + tokCostMark(bc) : "") +
        ", " + tokPerfLine(b),
    );
  }
  const rl = tokRoundsLines(owner, "  ");
  if (rl.length) {
    lines.push("");
    for (const x of rl) lines.push(x);
  }
  return lines.join("\n");
}
/* 纯文本报告（Badge 上的「复制」用） */
function tokReportPlain(owner) {
  const r = owner && owner.tokenReport;
  const t = tokViewTotals(owner);
  const L = [];
  L.push(I18n.t("Token 消耗累计报告") + " · " + ((owner && owner.title) || ""));
  L.push(
    I18n.t("合计") + ": " + I18n.t("计费输入") + " " + t.billedInput +
      " (" + I18n.t("未命中") + " " + t.inputTokens + " + " + I18n.t("缓存读") + " " + t.cacheReadTokens +
      " + " + I18n.t("缓存写") + " " + t.cacheWriteTokens + ")" +
      ", " + I18n.t("输出") + " " + t.outputTokens + ", " + I18n.t("推理") + " " + t.reasoningTokens +
      ", " + I18n.t("缓存命中") + " " + tokFmtPct(t.cacheHitPct) +
      (t.images ? ", " + I18n.t("图像") + " " + t.images + I18n.t(" 张") : ""),
  );
  L.push(
    I18n.t("时间") + ": LLM " + fmtDurLong(t.llmMs) + " · " + I18n.t("工具") + " " + fmtDurLong(t.toolMs) +
      " · " + I18n.t("墙钟") + " " + fmtDurLong(t.wallMs) + " · " + I18n.t("跨度") + " " + fmtDurLong(t.spanMs),
  );
  L.push(
    I18n.t("运行") + " " + t.rounds + " " + I18n.t(" 次 · ") + t.turns + I18n.t(" 轮 · ") + t.steps + I18n.t(" 步"),
  );
  const totalCost = tokCostOf(owner);
  if (totalCost) L.push(I18n.t("费用") + ": ≈" + tokCostMark(totalCost));
  L.push("");
  L.push(I18n.t("按模型") + ":");
  for (const b of tokViewModels(owner)) {
    const bt = b.inputTokens + b.cacheReadTokens + b.cacheWriteTokens;
    const bc = tokModelCostOf(b, owner);
    L.push(
      "  " + ((b.provider ? b.provider + " · " : "") + b.model) +
        ": " + I18n.t("计费输入") + " " + bt + " (" + I18n.t("缓存读") + " " + b.cacheReadTokens +
        ", " + I18n.t("命中") + " " + tokFmtPct(bt > 0 ? (b.cacheReadTokens / bt) * 100 : 0) + ")" +
        " · " + I18n.t("输出") + " " + b.outputTokens + " · " + I18n.t("推理") + " " + b.reasoningTokens +
        (b.images ? " · " + I18n.t("图像") + " " + b.images + I18n.t(" 张") : "") +
        " · " + b.calls + I18n.t(" 次") + " · LLM " + fmtDurLong(b.llmMs) +
        (b.toolMs ? " · " + I18n.t("工具") + " " + fmtDurLong(b.toolMs) : "") +
        (bc ? " · " + I18n.t("费用") + " ≈" + tokCostMark(bc) : "") +
        " · " + tokPerfLine(b),
    );
  }
  const rp = tokRoundsLines(owner, "  ");
  if (rp.length) {
    L.push("");
    for (const x of rp) L.push(x);
  }
  if (r && r.startedAt) L.push(I18n.t("起始") + ": " + fmtTime(r.startedAt));
  if (r && r.lastAt) L.push(I18n.t("最近") + ": " + fmtTime(r.lastAt));
  const bal = tokBalanceText();
  if (bal) L.push(I18n.t("账户余额") + ": " + bal);
  /* 原先这里还随报告复制一段「费用为什么高于实际消费」的口径说明；
     该问题已解决（2026-11），说明与其入口一并移除，报告只报数。 */
  return L.join("\n");
}
/* ── 逐轮性能下钻弹窗 ────────────────────────────────────────────
 * 从 Token 报告「按轮次」表的轮次行点开（app-agent.js 的 tokBadgeEl）：
 * 一轮的概要（轮/步、标题与来源、时刻、该轮 token 与 LLM/工具/墙钟、该轮性能摘要、
 * 费用）+ 该轮的逐模型行（仍可再下钻到模型性能弹窗）。
 * 一轮 = tokRoundRec 记的一条（byModel 即该轮逐模型桶），所以在途轮（live）也能点开。
 * 口径脚注（实测 / 推算 / —）与模型弹窗同源：tokPerfOf 的三态。 */
function openRoundPerfDialog(owner, rec) {
  rec = rec || {};
  const rounds = tokViewRounds(owner);
  const idx = rounds.findIndex((x) => (rec.rid && x.rid === rec.rid) || (!rec.rid && x.live && x.runKey === rec.runKey));
  const no = idx >= 0 ? rounds.length - idx : 0; /* 与轮次表同一编号（最新在前） */
  openOverlay(
    I18n.t("轮次性能") + " · #" + (no || "?") + " " + tokRoundTitle(rec) + (rec.live ? " [" + I18n.t("运行中") + "]" : ""),
    { persistent: true },
  );
  const body = $("#ovBody");
  const rt = tokRoundTotals(rec);
  const rc = tokRoundCost(owner, rec);
  const fromLabel = tokRoundTitleFromLabel(rec.titleFrom);
  const table = document.createElement("table");
  table.className = "tok-badge-table round-perf-table";
  const rows = [
    [I18n.t("标题"), tokRoundTitle(rec) + (fromLabel ? " [" + fromLabel + "]" : "")],
    [I18n.t("轮次 / 步"), String(rec.turns || 0) + " / " + String(rec.steps || 0)],
    [I18n.t("时刻"), rec.at ? fmtTime(rec.at) : "—"],
    [I18n.t("计费输入"), fmtTok(rt.billedInput) + " (" + I18n.t("缓存读") + " " + fmtTok(rt.cacheReadTokens) + ", " + I18n.t("命中") + " " + tokFmtPct(rt.cacheHitPct) + ")"],
    [I18n.t("输出"), fmtTok(rt.outputTokens)],
    [I18n.t("推理"), fmtTok(rt.reasoningTokens)],
    [I18n.t("调用"), String(rt.calls)],
    [I18n.t("LLM 用时"), fmtDurLong(rt.llmMs)],
    [I18n.t("工具"), fmtDurLong(rt.toolMs)],
    [I18n.t("墙钟用时"), fmtDurLong(rec.wallMs || 0)],
    [I18n.t("该轮性能"), tokRoundPerfLine(rec)],
    /* 费用是节点（中转币值带金币图标）→ 走 appendChild 分支，见 tokCostMarkEl */
    [I18n.t("费用"), rc ? tokCostMarkEl(rc, owner) : "—"],
  ];
  for (const [k, v] of rows) {
    const tr = document.createElement("tr");
    const td1 = document.createElement("td");
    td1.textContent = k;
    const td2 = document.createElement("td");
    if (v && typeof v === "object" && typeof v.nodeType === "number") td2.appendChild(v);
    else td2.textContent = v;
    tr.appendChild(td1);
    tr.appendChild(td2);
    table.appendChild(tr);
  }
  body.appendChild(table);
  /* 该轮的逐模型行（桶自带时刻，仍可点开模型性能弹窗） */
  const bm = rec.byModel && typeof rec.byModel === "object" ? rec.byModel : {};
  const keys = Object.keys(bm);
  if (keys.length) {
    const head = document.createElement("div");
    head.className = "tok-sec-head";
    head.textContent = I18n.t("该轮按模型");
    body.appendChild(head);
    const mt = document.createElement("table");
    mt.className = "tok-badge-table round-perf-models tok-round-models";
    const hr = document.createElement("tr");
    for (const h of [I18n.t("模型 / 服务商"), I18n.t("计费输入"), I18n.t("输出"), I18n.t("图像"), I18n.t("调用"), "LLM", I18n.t("费用")]) {
      const th = document.createElement("th");
      th.textContent = h;
      hr.appendChild(th);
    }
    mt.appendChild(hr);
    const at = tokNum(rec.endedAt) || tokNum(rec.at);
    for (const k of keys) {
      const b = tokBucketFill(Object.assign({}, bm[k] || {}));
      const billed = b.inputTokens + b.cacheReadTokens + b.cacheWriteTokens;
      let bc = null;
      try {
        if (typeof costOfBucket === "function") bc = costOfBucket(b.provider, b.model, b, at);
      } catch {}
      if (!bc && b.images && typeof costOfImages === "function") {
        try { bc = costOfImages(b.provider, b.model, b.images); } catch {}
      }
      const tr = document.createElement("tr");
      tr.className = "tok-model-row";
      tr.setAttribute("role", "button");
      tr.tabIndex = 0;
      tr.title = I18n.t("点击查看性能指标");
      const openPerf = () => openModelPerfDialog(owner, b, { atFallback: at });
      tr.addEventListener("click", openPerf);
      tr.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " " || ev.key === "Spacebar") {
          ev.preventDefault();
          openPerf();
        }
      });
      const name = document.createElement("td");
      /* 峰谷颜色标记（用户口径）：染的是**整段模型名**（谷 = 绿、峰 = 橙红），
         悬停给出峰谷口径 + 该档价位简要；与「按模型」明细表同一判据（tokPeakMark） */
      const pk1 = tokPeakMark(bc);
      const nameTxt1 = document.createElement("span");
      nameTxt1.className = "tok-model-name" + (pk1.cls ? " " + pk1.cls : "");
      nameTxt1.textContent = b.model || "?";
      if (pk1.tip) nameTxt1.title = pk1.tip;
      name.appendChild(nameTxt1);
      const prov = document.createElement("span");
      prov.className = "tok-badge-prov";
      prov.textContent = b.provider || "";
      name.appendChild(prov);
      tr.appendChild(name);
      const cells = [
        fmtTok(billed),
        fmtTok(b.outputTokens),
        b.images ? String(b.images) + I18n.t(" 张") : "—",
        String(b.calls),
        fmtDurLong(b.llmMs),
        /* 末位是**占位**（费用由下面循环 appendChild 填节点）；占位不能省，
           否则 cells.length 少一列，费用会落到「LLM」格上。 */
        null,
      ];
      const last = cells.length - 1;
      for (let i = 0; i < cells.length; i++) {
        const td = document.createElement("td");
        if (i === last) {
          td.className = "tok-badge-cost";
          /* 费用列用节点版（中转币值带金币图标） */
          if (bc) td.appendChild(tokCostMarkEl(bc, owner));
          else td.textContent = "—";
        } else {
          td.textContent = cells[i];
        }
        tr.appendChild(td);
      }
      mt.appendChild(tr);
    }
    body.appendChild(mt);
  }
  /* 口径脚注：实测 / 推算 / — 三态（与模型弹窗同一套口径） */
  const note = document.createElement("p");
  note.className = "model-perf-note";
  note.textContent = I18n.t(
    "口径：本轮的 token 与用时按该轮自身的记账时刻（endedAt）计价 —— 峰谷折扣因此逐轮生效，明细逐行相加 = 合计。性能指标里「实测」= 网关逐次采样的累计值直接得出，「(推算)」= 缺纯生成时间时用 LLM 用时近似，「—」= 无样本。",
  );
  body.appendChild(note);
  const foot = $("#ovFoot");
  const okBtn = document.createElement("button");
  okBtn.className = "mini primary";
  okBtn.textContent = I18n.t("关闭");
  okBtn.onclick = () => closeOverlay();
  foot.appendChild(okBtn);
}

/* 报告 Badge：折叠时一行摘要，点击展开是按模型明细表 */
function tokBadgeEl(owner, opts) {
  opts = opts || {};
  if (!owner) return null;
  const r = owner.tokenReport;
  const live = owner._tokLive;
  if (!r && !live) return null;
  const t = tokViewTotals(owner);
  /* 只看张数的中转图像会话（没有 token、没有轮次）同样要有报告：
     否则「图像按张计费」的账在界面上根本看不见（t.images 是独立于 token 的量）。 */
  if (!t.totalTokens && !t.rounds && !t.images) return null;
  const running = !!(live && Object.keys(live).length);
  const det = document.createElement("details");
  det.className = "tok-badge" + (running ? " running" : "");
  det.dataset.tokOwner = tokOwnerId(owner);
  det.title = tokBadgeTitleText(owner);
  const openKey = "tok:" + tokOwnerId(owner);
  if (S.openDshTools && S.openDshTools[openKey]) det.open = true;
  /* 弹窗里的那一份（opts.noPersist）：展开状态只存在于这只窗里，不回写
     S.openDshTools —— 否则点一次弹窗，会话末尾的 Badge 就永久展开在那了 */
  if (!opts.noPersist)
    det.addEventListener("toggle", () => {
      S.openDshTools = S.openDshTools || {};
      if (det.open) S.openDshTools[openKey] = true;
      else delete S.openDshTools[openKey];
    });
  det.addEventListener("mousedown", (ev) => ev.stopPropagation());
  det.addEventListener("click", (ev) => {
    if (ev.target.closest("button")) ev.stopPropagation();
  });
  const sum = document.createElement("summary");
  const chip = document.createElement("span");
  chip.className = "tok-badge-chip";
  chip.textContent = "📊 Token 报告";
  sum.appendChild(chip);
  const sm = document.createElement("span");
  sm.className = "tok-badge-sum";
  /* 本次需求：折叠态那一行里的「入 / 出」两段带色（输入蓝 / 输出绿）——
     tokBadgeSummaryEl 与 tokBadgeSummary 逐项同源、文本逐字一致，只是这两段成了 span。
     拿不到元素（无 DOM 的降级路）时它回字符串，这里照样能收。 */
  const smVal =
    typeof tokBadgeSummaryEl === "function"
      ? tokBadgeSummaryEl(r, t, running, owner)
      : tokBadgeSummary(r, t, running, owner);
  if (smVal && typeof smVal === "object") sm.appendChild(smVal);
  else sm.textContent = String(smVal == null ? "" : smVal);
  sum.appendChild(sm);
  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "tok-badge-copy";
  copy.textContent = I18n.t("复制");
  copy.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    /* 走唯一出口（renderer/app-clipboard.js）：原来是「原生 API 优先 + 桥兜底」，
       原生那一步被权限闸拒时只弹一句「复制失败」，桥明明可用也不会被退到。 */
    try {
      appClipboardCopy(tokReportPlain(owner), I18n.t("报告已复制"));
    } catch (err) {
      toast(appClipboardFailureText({ error: (err && err.message) || "" }), "err");
    }
  });
  sum.appendChild(copy);
  /* 折叠态余额 chip（金额 + ⟳ + 取数时间）；非官方路由 / 没 key 时返回 null，不占位 */
  if (typeof balanceChip === "function") {
    let bc = null;
    try {
      bc = balanceChip();
    } catch {}
    if (bc) {
      bc.classList.add("tok-badge-bal");
      sum.appendChild(bc);
    }
  }
  det.appendChild(sum);
  const wrap = document.createElement("div");
  wrap.className = "tok-badge-body";
  const models = tokViewModels(owner);
  /* 既有「按模型」明细表 + 合计行原样保留，只加一个「按模型 · 合计」小标题 */
  const mHead = document.createElement("div");
  mHead.className = "tok-sec-head";
  mHead.textContent = I18n.t("按模型") + " · " + I18n.t("合计");
  wrap.appendChild(mHead);
  const table = document.createElement("table");
  table.className = "tok-badge-table";
  const thead = document.createElement("tr");
  for (const h of [
    I18n.t("模型 / 服务商"),
    I18n.t("计费输入"),
    I18n.t("缓存读"),
    I18n.t("命中"),
    I18n.t("输出"),
    I18n.t("推理"),
    /* 中转图像模型按「张」计费（与 token 无关）：这一列没有图像用量时整列为 — */
    I18n.t("图像"),
    I18n.t("调用"),
    "LLM",
    I18n.t("工具"),
    I18n.t("费用"),
  ]) {
    const th = document.createElement("th");
    th.textContent = h;
    thead.appendChild(th);
  }
  table.appendChild(thead);
  for (const b of models) {
    const billed = b.inputTokens + b.cacheReadTokens + b.cacheWriteTokens;
    const hit = billed > 0 ? (b.cacheReadTokens / billed) * 100 : 0;
    const tr = document.createElement("tr");
    /* 行即可点击：下钻该模型的性能指标弹窗（键盘可达） */
    tr.className = "tok-model-row";
    tr.setAttribute("role", "button");
    tr.tabIndex = 0;
    tr.title = I18n.t("点击查看性能指标");
    const openPerf = () => openModelPerfDialog(owner, b);
    tr.addEventListener("click", openPerf);
    tr.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " " || ev.key === "Spacebar") {
        ev.preventDefault();
        openPerf();
      }
    });
    const name = document.createElement("td");
    /* 左侧模型名：先写名字，峰谷的颜色染在**这一段模型名文字**上（谷 = 绿、峰 = 橙红），
       悬停给出峰谷口径 + 该档价位简要（用户口径：整段文字上色，不再是圆点）。 */
    const bcName = tokModelCostOf(b, owner);
    const pk = tokPeakMark(bcName);
    const nameTxt = document.createElement("span");
    nameTxt.className = "tok-model-name" + (pk.cls ? " " + pk.cls : "");
    nameTxt.textContent = b.model || "?";
    if (pk.tip) nameTxt.title = pk.tip;
    name.appendChild(nameTxt);
    const prov = document.createElement("span");
    prov.className = "tok-badge-prov";
    prov.textContent = b.provider || "";
    name.appendChild(prov);
    tr.appendChild(name);
    /* 明细行费用 = 与合计同一趟逐轮计价（tokModelCostOf）。本轮之前的写法是
       tokCostOfBucket（累计桶 + 一个时刻），跨峰谷的会话里它给不出逐轮折扣，
       明细之和与合计对不上（用户报的「明细没加峰谷打折」）。 */
    const bc = bcName;
    const cells = [
      fmtTok(billed) + (b.cacheWriteTokens ? " (w" + fmtTok(b.cacheWriteTokens) + ")" : ""),
      fmtTok(b.cacheReadTokens),
      tokFmtPct(hit),
      fmtTok(b.outputTokens),
      fmtTok(b.reasoningTokens),
      b.images ? String(b.images) + I18n.t(" 张") : "—",
      String(b.calls),
      fmtDurLong(b.llmMs),
      fmtDurLong(b.toolMs),
      /* 末位是**占位**：费用是节点（中转币值带金币图标），由下面循环 appendChild 填。
         占位不能省 —— cells.length 就是列数（11），省掉末列会让费用落到「工具」格上。 */
      null,
    ];
    for (let i = 0; i < cells.length; i++) {
      const td = document.createElement("td");
      /* 峰谷的悬停解释 + 价位简要（本轮需求）。文字标记已下线、改标在左侧模型上，
         这一格仍留一句悬停口径：鼠标落在金额上也能看出是峰是谷、单价多少。 */
      const tip = [tokPeakTip(bc), tokPriceBrief(bc)].filter(Boolean).join(" · ");
      if (tip) td.title = tip;
      if (i === cells.length - 1) {
        td.className = "tok-badge-cost";
        /* 费用列用节点版：中转的币值带金币图标（与设置里中转余额同一套元件） */
        if (bc) td.appendChild(tokCostMarkEl(bc, owner));
        else td.textContent = "—";
        tr.appendChild(td);
        continue;
      }
      td.textContent = cells[i];
      /* 本次需求 · token 输入蓝 / 输出绿（与轨迹视图、报告摘要同一套配色）：
         第 1 列「计费输入」= 蓝、第 4 列「输出」= 绿（列序见上面的表头数组）。 */
      if (i === 0) td.className = "dsh-tok-in";
      else if (i === 3) td.className = "dsh-tok-out";
      tr.appendChild(td);
    }
    table.appendChild(tr);
  }
  const tr = document.createElement("tr");
  tr.className = "tok-badge-total";
  const tds = [
    I18n.t("合计") + " · " + t.models + I18n.t(" 模型"),
    fmtTok(t.billedInput),
    fmtTok(t.cacheReadTokens),
    tokFmtPct(t.cacheHitPct),
    fmtTok(t.outputTokens),
    fmtTok(t.reasoningTokens),
    t.images ? String(t.images) + I18n.t(" 张") : "—",
    String(t.calls),
    fmtDurLong(t.llmMs),
    fmtDurLong(t.toolMs),
    /* 末位是**占位**：费用是节点（中转币值带金币图标），由下面的循环 appendChild 填。
       占位不能省 —— tds.length 就是列数（11），省掉末列会让费用落到「工具」格上。 */
    null,
  ];
  for (let i = 0; i < tds.length; i++) {
    const td = document.createElement("td");
    /* 合计行的「计费输入 / 输出」与明细行同一口径（本次需求）：蓝 / 绿 */
    if (i === 1) td.className = "dsh-tok-in";
    else if (i === 4) td.className = "dsh-tok-out";
    if (i === tds.length - 1) {
      td.className = "tok-badge-cost";
      const c = tokCostOf(owner);
      if (c) td.appendChild(tokCostMarkEl(c, owner));
      else td.textContent = "—";
    } else {
      td.textContent = tds[i];
    }
    tr.appendChild(td);
  }
  table.appendChild(tr);
  wrap.appendChild(table);
  /* ── 按轮次：脚部开关（chip）+ 展开后的轮次表；合计仍是上面的合计表 / 合计行 ── */
  const rounds = tokViewRounds(owner);
  const meta = document.createElement("div");
  meta.className = "tok-badge-meta";
  const rr = r || tokReportNew();
  meta.appendChild(document.createTextNode(I18n.t("运行") + " " + t.rounds + " " + I18n.t(" 次")));
  if (rounds.length) {
    meta.appendChild(document.createTextNode(" · "));
    const tog = document.createElement("button");
    tog.type = "button";
    tog.className = "tok-round-toggle";
    tog.textContent = rounds.length + I18n.t(" 轮");
    tog.setAttribute("aria-expanded", owner._tokRoundOpen ? "true" : "false");
    const toggleRound = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      owner._tokRoundOpen = !owner._tokRoundOpen;
      tokBadgeTouch(owner, true);
    };
    tog.addEventListener("click", toggleRound);
    tog.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " " || ev.key === "Spacebar") toggleRound(ev);
    });
    meta.appendChild(tog);
  }
  const bits = [
    (rr.steps || 0) + I18n.t(" 步"),
    I18n.t("墙钟") + " " + fmtDurLong(rr.wallMs || 0),
    I18n.t("跨度") + " " + fmtDurLong(t.spanMs),
  ];
  if (rr.maxCtx) bits.push(I18n.t("上下文窗口") + " " + fmtTok(rr.maxCtx) + " tok");
  if (rr.subagents) bits.push(I18n.t("子代理") + " " + rr.subagents);
  if (rr.startedAt) bits.push(I18n.t("起始") + " " + fmtTime(rr.startedAt));
  if (rr.lastAt) bits.push(I18n.t("最近") + " " + fmtTime(rr.lastAt));
  for (const x of bits) {
    meta.appendChild(document.createTextNode(" · "));
    meta.appendChild(document.createTextNode(x));
  }
  wrap.appendChild(meta);
  /* 展开态：meta 行下方列出全部轮次。行可点击 → 该轮下钻弹窗（openRoundPerfDialog）：
     一轮的概要 + 逐模型性能，与「按模型」表的下钻同一套弹窗体系。 */
  if (owner._tokRoundOpen && rounds.length) {
    const rbox = document.createElement("div");
    rbox.className = "tok-round-list";
    /* 小标题（与「按模型 · 合计」对称；行可点开该轮下钻弹窗） */
    const rHead = document.createElement("div");
    rHead.className = "tok-sec-head";
    rHead.textContent = I18n.t("按轮次") + " · " + rounds.length + I18n.t(" 轮");
    rbox.appendChild(rHead);
    const rtable = document.createElement("table");
    rtable.className = "tok-badge-table tok-round-table";
    const rhead = document.createElement("tr");
    for (const h of [
      I18n.t("轮次"),
      I18n.t("计费输入"),
      I18n.t("缓存读"),
      I18n.t("命中"),
      I18n.t("输出"),
      I18n.t("推理"),
      I18n.t("调用"),
      "LLM",
      I18n.t("工具"),
      I18n.t("费用"),
    ]) {
      const th = document.createElement("th");
      th.textContent = h;
      rhead.appendChild(th);
    }
    rtable.appendChild(rhead);
    for (let i = 0; i < rounds.length; i++) {
      const rec = rounds[i] || {};
      const rt = tokRoundTotals(rec);
      const rc = tokRoundCost(owner, rec);
      const rtr = document.createElement("tr");
      rtr.className = "tok-round-row" + (rec.live ? " tok-round-live" : "");
      /* 行可点：下钻该轮的性能指标弹窗（键盘可达，与模型行同一套交互） */
      rtr.setAttribute("role", "button");
      rtr.tabIndex = 0;
      rtr.title = I18n.t("点击查看该轮性能");
      const openRoundPerf = () => openRoundPerfDialog(owner, rec);
      rtr.addEventListener("click", openRoundPerf);
      rtr.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " " || ev.key === "Spacebar") {
          ev.preventDefault();
          openRoundPerf();
        }
      });
      const tdT = document.createElement("td");
      tdT.className = "tok-round-title";
      tdT.appendChild(document.createTextNode("#" + (rounds.length - i) + " · "));
      /* 峰谷颜色标记（用户口径）：染的是轮次标题这**一段文字** —— 这一轮的记账时刻
         落在谷（折扣）还是峰（全价），与右端该轮费用同一来源（tokRoundCost）；
         悬停 = 峰谷口径 + 价位简要，全文标题排在最前（标题列会省略号截断）。 */
      const rpk = tokPeakMark(rc);
      const tspan = document.createElement("span");
      tspan.className = "tok-round-title-txt" + (rpk.cls ? " " + rpk.cls : "");
      tspan.textContent = tokRoundTitle(rec);
      tspan.title = [String(rec.title || ""), rpk.tip].filter(Boolean).join(" · ");
      tdT.appendChild(tspan);
      rtr.appendChild(tdT);
      const cells = [
        fmtTok(rt.billedInput),
        fmtTok(rt.cacheReadTokens),
        tokFmtPct(rt.cacheHitPct),
        fmtTok(rt.outputTokens),
        fmtTok(rt.reasoningTokens),
        String(rt.calls),
        fmtDurLong(rt.llmMs),
        fmtDurLong(rt.toolMs),
        /* 末位是**占位**（费用由下面循环 appendChild 填节点）；占位不能省，
           否则 cells.length 少一列，费用会落到「工具」格上。 */
        null,
      ];
      for (let c = 0; c < cells.length; c++) {
        const td = document.createElement("td");
        /* 与合计表同一口径（本次需求）：计费输入 = 蓝、输出 = 绿 */
        if (c === 0) td.className = "dsh-tok-in";
        else if (c === 3) td.className = "dsh-tok-out";
        else if (c === cells.length - 1) {
          td.className = "tok-badge-cost";
          /* 费用列用节点版：中转的币值带金币图标（与设置里中转余额同一套元件） */
          if (rc) td.appendChild(tokCostMarkEl(rc, owner));
          else td.textContent = "—";
          rtr.appendChild(td);
          continue;
        }
        td.textContent = cells[c];
        rtr.appendChild(td);
      }
      rtable.appendChild(rtr);
    }
    rbox.appendChild(rtable);
    wrap.appendChild(rbox);
  }
  /* 展开态不再重复余额：余额只在折叠行右端的 chip 上显示一次
   *（app-cost.js 的 balanceLine 仍在「上下文分布」弹窗底部使用） */
  det.appendChild(wrap);
  return det;
}
/* 会话面板的尾部容器 = 输入区（.agent-composer）的父级，也就是消息区 + 输入区下面
   那一格；拿不到（迷你 DOM / 面板还没搭好）退回 .agent-body（同样在输入区之下） */
function tokAgentTailHost() {
  try {
    const inp = document.getElementById("agentInput");
    const composer = inp && inp.closest ? inp.closest(".agent-composer") : null;
    const body = (composer && composer.parentElement) || null;
    if (body) return body;
  } catch (_) {}
  return document.querySelector(".agent-body");
}
/* Badge 该挂到哪个容器：
   会话面板 / 助手栏 → 「输入框下面」的尾部容器（.agent-body / #assistPane）——
   报告不再沉在消息区里（用户报障：要和输入区挤在一起看，长会话还得先拖到底）；
   节点内会话 → **本轮起不挂**（智能任务节点不带下方 token 预算栏：它的会话区只剩
   消息流，账目看会话 / 助手栏 / 设置里那几份），所以这里直接回 null，不再往
   .agent-conv / .chat-list 里塞徽章。
   判定顺序不变：已有 Badge 的父级 → 助手栏 → 当前会话 → （节点会话：无宿主）。 */
function tokBadgeHost(owner) {
  if (!owner) return null;
  const sel = '.tok-badge[data-tok-owner="' + tokOwnerId(owner) + '"]';
  const existing = document.querySelector(sel);
  if (existing) return existing.parentElement;
  const sid = String(owner.id || "");
  if (sid === "assist")
    return document.getElementById("assistPane") || document.getElementById("assistList");
  /* 归属当前正在看的会话（含开发页的显示覆盖）→ 徽标挂到消息流尾 */
  if (typeof agentViewHas === "function" ? agentViewHas(sid) : S.agentActiveId === sid) {
    const list = document.getElementById("agentList");
    if (list && list.style.display !== "none") return tokAgentTailHost();
  }
  if (nodeTokOwnerNoBadge(owner)) return null;
  const conv = document.querySelector(
    '.wf-node[data-nid="' + sid + '"] .agent-conv',
  );
  if (conv) return conv;
  const bound = document.querySelector(
    '.wf-node[data-nid="' + sid + '"] .chat-list',
  );
  return bound || null;
}
/* 节点归属的 owner（画布上的智能节点 / 智能文本）＝ **不在节点内挂 Token 徽章**（见上）。
   本次需求「智能任务节点不必带下方 token 预算栏」：节点里只留消息流，账目看会话 /
   助手栏 / 设置里那几份。会话对象带 messages / title，节点对象带 kind（判定依据）。 */
function nodeTokOwnerNoBadge(owner) {
  if (!owner) return false;
  if (owner.kind) return true;
  return !!(owner.node && owner.node.kind);
}
/* 报告挂载（会话 / 助手两条渲染路径共用）：先把消息区里残留的旧 Badge 清掉
   （搬去输入框下面之后它不该再出现在消息流里），尾部容器也只留当前归属这一枚。
   返回挂好的 Badge；无数据 / 找不到容器时返回 null。 */
function tokBadgeTailMount(owner, list) {
  if (!owner) return null;
  const host = tokBadgeHost(owner);
  if (!host) return null;
  try {
    if (list && list.querySelectorAll) {
      const stale = list.querySelectorAll(".tok-badge");
      for (let i = 0; i < stale.length; i++) stale[i].remove();
    }
    const kids = host.children || [];
    for (let i = kids.length - 1; i >= 0; i--) {
      const c = kids[i];
      if (c && c.classList && c.classList.contains("tok-badge")) c.remove();
    }
  } catch (_) {}
  const badge = tokBadgeEl(owner);
  if (!badge) return null;
  /* 节点内会话：末位外边距归零（报告由 CSS 钉在消息区底部，留缝会让内容从底下露出来） */
  if (host.classList && host.classList.contains("agent-conv"))
    badge.style.margin = "6px 6px 0";
  host.appendChild(badge);
  return badge;
}
/* 局部刷新：找不到宿主就挂到当前可见的会话列表末尾 */
function tokBadgeTouch(owner, force) {
  if (!owner) return;
  const now = Date.now();
  if (!force && owner._tokBadgeAt && now - owner._tokBadgeAt < 400) {
    if (!owner._tokBadgeTimer)
      owner._tokBadgeTimer = setTimeout(() => {
        owner._tokBadgeTimer = null;
        owner._tokBadgeAt = Date.now();
        tokBadgeTouch(owner, true);
      }, 420);
    return;
  }
  owner._tokBadgeAt = now;
  const sel = '.tok-badge[data-tok-owner="' + tokOwnerId(owner) + '"]';
  const found = Array.from(document.querySelectorAll(sel));
  /* 无 Badge 时补挂：与会话 / 助手渲染同一口径（挂到输入框下面的尾部容器）。
     节点归属没有 Badge 宿主（tokBadgeHost 对它返回 null），这里只走小按钮那条路。 */
  if (!found.length) tokBadgeTailMount(owner);
  for (const el of found) {
    const host = el.parentElement;
    const fresh = tokBadgeEl(owner);
    if (!fresh) {
      el.remove();
      continue;
    }
    /* 保留宿主处写入的行内样式（节点内会话的边距等） */
    if (el.style && el.style.cssText) fresh.style.cssText = el.style.cssText;
    if (host) host.replaceChild(fresh, el);
  }
  /* 智能任务节点 / 助手栏那枚小按钮：同一份台账，收尾与运行中都跟着刷新 / 补挂 */
  tokStatButtonMount(owner);
}

/* ── 小按钮 + 报告弹窗（本次需求 · 智能任务节点 / 画布助手）────────────────────
   过去只有会话视图末尾那枚 <details> 报告，节点里干脆不挂（见 nodeTokOwnerNoBadge）：
   智能任务节点跑完一轮，节点里看不到这一轮花了多少 token、折多少钱。
   这里补一枚小按钮：折叠态只写「token 合计 · 预估费用」，点开是完整的 Token 报告
   弹窗 —— 表格 / 费用 / 峰谷口径与 tokBadgeEl 完全同一份，不另算一套账。 */
function tokStatButtonEl(owner) {
  if (!owner || typeof document === "undefined") return null;
  const t = tokViewTotals(owner);
  /* 没有账（一次模型调用都没有）= 不显示，不拿 0 冒充「这一轮没花钱」 */
  if (!t.totalTokens && !t.rounds && !t.images) return null;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "tok-stat-btn";
  btn.dataset.tokOwner = tokOwnerId(owner);
  const cost = tokCostText(owner);
  btn.textContent = "📊 " + fmtTok(t.totalTokens) + " tok" + (cost ? " · " + cost : "");
  btn.title = tokBadgeSummary(owner.tokenReport, t, false, owner);
  /* 节点里点它不能拖动节点 / 不能触发行点击 */
  btn.addEventListener("mousedown", (ev) => ev.stopPropagation());
  btn.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    openTokReportDialog(owner);
  });
  return btn;
}
/* Token 统计**跟随会话**（本次需求）：一个容器里只留当前这条会话的账。
   会话被清空 / 删除 / 换成另一条时，上一份（小按钮 + 报告 Badge）必须一起撤下，
   否则空白态还挂着上一条会话的数字。keepId 为空 = 当前没有会话 → 全清。 */
function tokStatsPrune(scope, keepId) {
  if (!scope || !scope.querySelectorAll) return;
  const keep = String(keepId || "");
  const nodes = scope.querySelectorAll(".tok-stat-btn, .tok-badge");
  for (let i = 0; i < nodes.length; i++) {
    const el = nodes[i];
    const own = String((el.dataset && el.dataset.tokOwner) || "");
    if (keep && own === keep) continue;
    el.remove();
  }
}
/* 小按钮挂哪儿：节点 → 状态行下方；助手会话 → 助手栏最底部（输入行下面）。
   已有同归属按钮就地替换（幂等），返回挂好的按钮 / null。 */
function tokStatButtonMount(owner, host) {
  if (typeof document === "undefined") return null;
  /* 助手栏底部：按**当前绑定的助手会话**收口（不看 owner 是谁 —— 节点 / 普通会话
     的刷新也会走到这里，不能把助手栏那枚误删）。会话清空 / 删除后这里没有归属 →
     上一轮那份一并撤下。 */
  const assistPaneEl = document.getElementById("assistPane");
  if (assistPaneEl) {
    const cur = typeof assistTokOwner === "function" ? assistTokOwner() : null;
    tokStatsPrune(assistPaneEl, cur ? tokOwnerId(cur) : "");
  }
  if (!owner) return null;
  const sel = '.tok-stat-btn[data-tok-owner="' + tokOwnerId(owner) + '"]';
  const fresh = tokStatButtonEl(owner);
  const existing = document.querySelector(sel);
  if (existing) {
    if (!fresh) {
      existing.remove();
      return null;
    }
    if (existing.parentElement) existing.parentElement.replaceChild(fresh, existing);
    return fresh;
  }
  if (!fresh) return null;
  if (host) {
    host.appendChild(fresh);
    return fresh;
  }
  const nid = String(owner.id || "");
  if (owner.kind || (owner.node && owner.node.kind)) {
    /* 节点侧同一口径：节点改绑别的会话后，旧会话那份一并撤下 */
    const box = document.querySelector('.wf-node[data-nid="' + nid + '"]');
    if (box) tokStatsPrune(box, tokOwnerId(owner));
    const st = document.getElementById("st-" + nid);
    if (st && st.insertAdjacentElement) {
      st.insertAdjacentElement("afterend", fresh);
      return fresh;
    }
    const col = document.querySelector('.wf-node[data-nid="' + nid + '"] .n-proc-left');
    if (!col) return null;
    col.appendChild(fresh);
    return fresh;
  }
  /* 助手会话（st.assist）：助手栏底部；其它会话不在这里挂（会话末尾已有报告） */
  if (!owner.assist) return null;
  const pane = document.getElementById("assistPane");
  if (!pane) return null;
  pane.appendChild(fresh);
  return fresh;
}
function openTokReportDialog(owner) {
  if (!owner) return;
  openOverlay(I18n.t("Token 消耗 · 费用预估"), { persistent: true });
  const body = $("#ovBody");
  if (!body) return;
  const badge = tokBadgeEl(owner, { noPersist: true });
  if (badge) {
    /* 弹窗里这份是快照：摘掉归属标记，运行中的实时刷新不会把它换成未展开的折叠态 */
    delete badge.dataset.tokOwner;
    badge.open = true;
    badge.classList.add("tok-badge-dialog");
    body.appendChild(badge);
  }
  const foot = $("#ovFoot");
  const ok = document.createElement("button");
  ok.className = "mini primary";
  ok.textContent = I18n.t("关闭");
  ok.onclick = () => closeOverlay();
  foot.appendChild(ok);
}

/* 内置技能索引缓存：索引正文来自安装包内的 mtnode-agent-skills/（只有应用更新才会变），
 * 而每次 IPC 主进程都要 syncMtnodeAgentSkills()（整库 rm + copy + 重建索引），代价极高。
 * 因此取消 60s TTL，改为**按内容哈希长期缓存**：命中就直接返回，不再走 IPC、不再重复构造；
 * 只有技能库确实更新时由 mtnodeInternalSkillIndexInvalidate() 显式失效后重读，
 * 重读若内容一字未改也沿用旧条目。哈希与分节内核同一算法（promptSectionHash · FNV-1a32），
 * 所以 mtnodeInternalSkillIndexHash() 可直接交给内核做同轮去重。
 * 索引条目按档位裁剪（见 MTNODE_SKILL_CANVAS_ONLY），但不内联 SKILL.md 全文
 * （全文仍由引擎技能机制自载）。 */
let _mtnodeSkillIndexCache = { hash: "", text: "", at: 0 };
let _mtnodeSkillIndexPending = null;
/* 裁剪档变体：按「整档文本的哈希」缓存（源哈希变了才重算），两份变体互不干扰 */
let _mtnodeSkillIndexTrimCache = { src: "", hash: "", text: "", at: 0 };
/* 档位名：无读画布档（开发绑定会话 / 「与画布无关」会话） */
const MTNODE_SKILL_INDEX_TRIM = "noCanvas";
/* 档位名：快速热修轮（会话 st.hotfix / 小窗这一轮 hotfixOverride）——
   热修契约里明写「不加载内置技能 mtnode-grill-me、不走整轮前沿拷问」，
   索引里再挂一条「需求拷问：动手前用 ask_user_question 按轮问完整个决策前沿」，
   同一轮就是两份相反的指令（用户实报：选了热修的会话仍像被塞了 grill 指示）。
   档位可以叠加（热修 + 与画布无关）→ 组合档名 "noCanvas+hotfix"。 */
const MTNODE_SKILL_INDEX_HOTFIX = "hotfix";
/* 该档位要裁掉的内置技能：条目全是「怎么在画布上建块 / 排版 / 接线 / 生成」的操作规范。
   本轮没有读画布工具，留着只会诱导模型去调不存在的工具，还白占前缀。
   与画布无关的条目（数据库事实 mtnode-db-facts、需求拷问 mtnode-grill-me 等）照常下发。 */
const MTNODE_SKILL_CANVAS_ONLY = [
  "mtnode-canvas-batch-safety",
  "mtnode-canvas-edit-rules",
  "mtnode-canvas-layout-ux",
  "mtnode-dev-architect",
  "mtnode-media-gen-nodes",
];
/* 快速热修档要裁掉的内置技能：热修契约与之互斥，留着只会让模型两头为难 */
const MTNODE_SKILL_HOTFIX_OFF = ["mtnode-grill-me"];

/* 从紧凑索引里摘掉本档位不该出现的技能行；整类目被摘空 → 连类目标题一起丢。
   tier 缺省 = 老口径（只裁画布类），供需要「无读画布」变体的调用方沿用。 */
function mtnodeSkillIndexTrimmed(text, tier) {
  const src = String(text == null ? "" : text);
  if (!src) return "";
  const t = String(tier == null ? MTNODE_SKILL_INDEX_TRIM : tier);
  const hidden =
    t.indexOf(MTNODE_SKILL_INDEX_TRIM) >= 0 ? MTNODE_SKILL_CANVAS_ONLY.slice() : [];
  if (t.indexOf(MTNODE_SKILL_INDEX_HOTFIX) >= 0)
    hidden.push.apply(hidden, MTNODE_SKILL_HOTFIX_OFF);
  const isHead = (l) => /^\[[^\]]*\]\s*$/.test(l);
  const isSkill = (l) => /^\s*-\s*[^|]+\|/.test(l);
  const skillName = (l) => String(l).replace(/^\s*-\s*/, "").split("|")[0].trim();
  const cut = (l) => hidden.indexOf(skillName(l)) >= 0;
  const out = [];
  let buf = null;
  const flush = () => {
    if (!buf) return;
    const kept = buf.lines.filter((l) => !(isSkill(l) && cut(l)));
    if (kept.some((l) => isSkill(l))) out.push(buf.head);
    for (const l of kept) out.push(l);
    buf = null;
  };
  for (const l of src.split(/\r?\n/)) {
    if (isHead(l)) {
      flush();
      buf = { head: l, lines: [] };
      continue;
    }
    if (buf) buf.lines.push(l);
    else out.push(l);
  }
  flush();
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/* 与 app-prompt-sections.js 逐字同算法；内核脚本在本文件之后加载，运行期取不到时本地兜底 */
function skillIndexContentHash(text) {
  const s = String(text == null ? "" : text);
  if (!s) return "";
  if (typeof promptSectionHash === "function") return String(promptSectionHash(s));
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16);
}

/* 整档索引的内容哈希（未缓存 = ""）：供分节内核做同轮去重。
   裁剪变体按档位各有一份（_mtnodeSkillIndexTrimCache.bytier[档位].hash），
   本轮实际下发哪一份由调用点档位决定。 */
function mtnodeInternalSkillIndexHash() {
  return _mtnodeSkillIndexCache.hash || "";
}

/* 技能库更新后点名失效（清哈希缓存 + 丢弃在途请求），下一次运行重读 */
function mtnodeInternalSkillIndexInvalidate() {
  _mtnodeSkillIndexCache = { hash: "", text: "", at: 0 };
  _mtnodeSkillIndexTrimCache = { src: "", bytier: {} };
  _mtnodeSkillIndexPending = null;
}

/* 整份索引（IPC 只在此处发生一次，命中缓存不再走主进程） */
function mtnodeInternalSkillIndexFull() {
  if (!window.api || !window.api.mtnodeAgentSkillIndex) return Promise.resolve("");
  if (_mtnodeSkillIndexCache.hash && _mtnodeSkillIndexCache.text) {
    return Promise.resolve(_mtnodeSkillIndexCache.text);
  }
  /* 同轮并发（多会话同时起跑）合并成一次 IPC */
  if (_mtnodeSkillIndexPending) return _mtnodeSkillIndexPending;
  const req = (async () => {
    try {
      const r = await Promise.resolve().then(() => window.api.mtnodeAgentSkillIndex());
      const text = String((r && r.ok && (r.compact || r.indexMd)) || "");
      const hash = skillIndexContentHash(text);
      if (!hash) return ""; /* 读盘失败 / 空索引：与今天一致，回落空串且不污染缓存 */
      if (hash === _mtnodeSkillIndexCache.hash) {
        _mtnodeSkillIndexCache.at = Date.now();
        return _mtnodeSkillIndexCache.text; /* 内容未变 → 不重复构造 */
      }
      _mtnodeSkillIndexCache = { hash, text, at: Date.now() };
      return text;
    } catch {
      return "";
    }
  })();
  _mtnodeSkillIndexPending = req;
  const clear = () => {
    if (_mtnodeSkillIndexPending === req) _mtnodeSkillIndexPending = null;
  };
  req.then(clear, clear);
  return req;
}

/* 注入系统提示的技能索引块。tier 为空 = 整份；"noCanvas" = 裁掉画布类条目
   （无读画布档位：开发绑定会话 / 「与画布无关」会话）；"hotfix" = 再裁掉需求拷问
   （快速热修轮的契约与之互斥，见 MTNODE_SKILL_INDEX_HOTFIX）；两者可叠加
   （"noCanvas+hotfix"）。
   裁剪变体是纯字符串派生，不再走第二次 IPC；按「源哈希 → 档位」长期缓存，
   同一份技能库每个档位各自只构造一次，且同档位每轮字节一致（不破提示缓存）。 */
async function mtnodeInternalSkillIndexBlock(tier) {
  const full = await mtnodeInternalSkillIndexFull();
  if (!full) return "";
  const key = String(tier == null ? "" : tier).trim();
  if (!key) return full;
  if (_mtnodeSkillIndexTrimCache.src !== _mtnodeSkillIndexCache.hash)
    _mtnodeSkillIndexTrimCache = { src: _mtnodeSkillIndexCache.hash, bytier: {} };
  const hit = _mtnodeSkillIndexTrimCache.bytier[key];
  if (hit && hit.text) {
    hit.at = Date.now();
    return hit.text;
  }
  const text = mtnodeSkillIndexTrimmed(full, key);
  _mtnodeSkillIndexTrimCache.bytier[key] = {
    hash: skillIndexContentHash(text),
    text,
    at: Date.now(),
  };
  return text;
}

/* ── OpenAI Codex CLI 思考强度对齐（7 档完整透传，不改动 app.js 的 AGENT_EFFORT_* 契约）──
   Codex CLI 0.180.0 原生支持 none / minimal / low / medium / high / xhigh / max。 */
const CODEX_EFFORT_UI_ORDER = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
const CODEX_EFFORT_LABELS = {
  off: "无 (none)",
  minimal: "极轻 (minimal)",
  low: "轻 (low)",
  medium: "中 (medium)",
  high: "标准 (high)",
  xhigh: "强 (xhigh)",
  max: "最强 (max)",
};
function isCodexAgentRoute(route) {
  if (!route) return false;
  try {
    const p = typeof providerForAgentRoute === "function" ? providerForAgentRoute(route) : null;
    return !!(p && typeof isCodexCliProvider === "function" && isCodexCliProvider(p));
  } catch (_) {
    return false;
  }
}
function agentEffortOrderForRoute(route) {
  if (isCodexAgentRoute(route)) return CODEX_EFFORT_UI_ORDER;
  return typeof AGENT_EFFORT_UI_ORDER !== "undefined" && Array.isArray(AGENT_EFFORT_UI_ORDER)
    ? AGENT_EFFORT_UI_ORDER
    : ["off", "low", "high", "xhigh", "max"];
}
function normalizeAgentEffortForRoute(v, route) {
  if (!isCodexAgentRoute(route)) {
    return typeof normalizeAgentEffort === "function" ? normalizeAgentEffort(v) : String(v || "high");
  }
  const raw = String(v == null ? "" : v).trim().toLowerCase();
  if (raw === "off" || raw === "none" || raw === "无") return "off";
  if (CODEX_EFFORT_UI_ORDER.includes(raw)) return raw;
  return "high";
}
function agentEffortLabelForRoute(v, route) {
  if (isCodexAgentRoute(route)) {
    const norm = normalizeAgentEffortForRoute(v, route);
    const key = CODEX_EFFORT_LABELS[norm] || CODEX_EFFORT_LABELS.high;
    return typeof I18n !== "undefined" && I18n.t ? I18n.t(key) : key;
  }
  return typeof agentEffortLabelOf === "function" ? agentEffortLabelOf(v) : String(v || "");
}
function syncEffortSelectForRoute(sel, route, curVal) {
  if (!sel) return "high";
  const order = agentEffortOrderForRoute(route);
  const norm = normalizeAgentEffortForRoute(curVal, route);
  const pick = order.includes(norm) ? norm : "high";
  const sig = order.join(",") + "|" + (isCodexAgentRoute(route) ? "codex" : "std");
  if (sel.dataset.effortSig !== sig) {
    sel.innerHTML = "";
    for (const v of order) {
      const o = document.createElement("option");
      o.value = v;
      o.textContent = agentEffortLabelForRoute(v, route);
      sel.appendChild(o);
    }
    sel.dataset.effortSig = sig;
  }
  sel.value = pick;
  return pick;
}


