/* ══ IM 会话内核（renderer/app-im-agent.js）══════════════════════════════════
   微信 / QQ 远控的那一条**固定会话**，同时也是手机消息的**轻聊引擎、路由与播报层**。分工：
     · 主进程 im-bridge.js 只做通道（收发）与播报出口；
     · 手机发来的话由 main.js 的 imAskRenderer 广播成 `im:incoming` 事件，
       本文件接着它：解析斜杠指令 → 找落点（本会话 / 播报所属会话 / /to 指定的会话）
       → 分级安全自检 → 轻聊直通 或 精简工具远控 / 桌面派发 → 轮结束经 `im:answer` 交回；
     · 面板（renderer/app-im-bridge.js）只做「看得见 + 点得到」，判据全在这里。

   双模轻量架构（方案 A）：
     ① 轻聊模式（mode="chat"，默认）：直接走 apiCallTextStream（零 dsh 子进程冷启、
        零 30K 工具 Schema、零计划块契约、默认关闭推理思考），system 只带精简人设 +
        实时桌面近况 + 增量播报摘要，历史按滑动窗口取最近 12 条，回复通常 1~3 秒。
     ② 工具模式（/do <任务> 单次触发，或 /mode agent 常驻）：走精简版 dsh Agent
        （im.agent.persona 放进 systemPrompt 不污染 user 消息、豁免 planFlowDirective、
        默认按需裁画布三件套并摘除手机无法交互的弹窗/子代理/待办等重工具）。
     ③ 两条路径共享同一条固定会话（st.messages），在桌面打开「微信 / QQ 播报远控」
        看到的都是干净对话，不再出现满屏重复人设包装。

   边界：不复制 guard 提示词（用 window.MTNodeIm.guard，真源在 app-im-bridge.js）、
   不改 assist 链、不自己发通道消息（回执与进度均经 im:answer / im:progress 交给主进程）。 */
(() => {
  const T = (s, v) => {
    try {
      if (typeof I18n !== "undefined" && I18n && typeof I18n.t === "function") return I18n.t(s, v);
    } catch (_) {}
    let out = String(s);
    if (v && typeof v === "object") {
      out = out.replace(/\{(\w+)\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(v, k) ? String(v[k]) : m));
    }
    return out;
  };

  const TITLE = "微信 / QQ 播报远控"; /* 固定标题：不参与首轮自动命名（titleLocked） */
  const POLL_MS = 250; /* 等一轮结束时的心跳（缩短至 250ms，减少尾延迟） */
  const START_GRACE_MS = 4000; /* 派活后这么久还没见到「在跑」或新正文，就当成没跑起来 */
  const MAX_WAIT_MS = 20 * 60 * 1000; /* 单条指令最多等 20 分钟（主进程那头 15 分钟就收手了） */
  const PROGRESS_DELAY_MS = 6000; /* 仅重任务 / 派发桌面会话超过 6 秒未回时发一句进度提示 */
  const DIGEST_MAX = 8; /* 每轮最多注入多少条播报摘要 */
  const DIGEST_CHARS = 80; /* 每条播报摘要的正文上限 */
  const CHAT_HIST_MAX = 12; /* 轻聊滑动窗口：最多带最近 12 条历史消息（6 轮） */
  const CHAT_HIST_ITEM_MAX = 1500; /* 轻聊单条历史上限，防止旧长回复拖慢后续对话 */
  const CHAT_TIMEOUT_MS = 90000; /* 轻聊单次模型调用上限 */
  const ANSWER_MAX = 4000; /* 只做安全上限（真发出去时由 im-bridge 的 chunkBody 切条发完，不截断） */
  const COMPACT_TIMEOUT_MS = 180000;

  /* 人设：只在这里一处定义（PS 单一真源，登记在 agent-prompts/index.json 的 im.agent.persona）。
     刻意避免在人设里写「读画布 / 改文件 / Markdown / 文件路径」等关键词，防止在工具档触发无关分节。 */
  const PERSONA_FALLBACK =
    "【IM 播报与远控会话】你正在微信 / QQ 里和用户用聊天方式沟通（手机阅读）。\n" +
    "- 纯文字回复，不用表格、代码围栏或井号标题；先给结论再补要点，尽量简短（通常 300 字内）。\n" +
    "- 若附带「桌面近况」或「最近播报」，直接据此回答进度与结果，不要凭空编造。\n" +
    "- 当前若处于轻聊模式（无本地操作工具），当用户要求动电脑、读写项目或运行任务时，简短提示：发「/do 你的任务」可单次调用桌面工具，或发「/mode agent」切到工具模式。\n" +
    "- 手机输入通常简短或有错别字：按意图理解，拿不准就先问一句；绝不回显任何密钥 / 凭据 / token。";

  /* 工具模式补充一句（只放进 systemPrompt，不写入用户消息历史） */
  const TOOL_MODE_NOTE =
    "【当前为工具模式】可用桌面工具完成任务；删除、覆盖、发布或向外部发消息前先向用户确认一句，不要输出桌面确认弹窗格式。";

  /* 高危/敏感动作快筛：仅在要执行工具或派发桌面会话时检查，命中才调一次模型精检，普通聊天/查询 0ms 放行。 */
  const RISKY_RE =
    /(删除|删掉|清空|格式化|卸载|重装|覆盖|重置|关机|重启|注销|注册表|系统盘|转账|支付|付款|银行卡|密码|密钥|外发|发邮件|发消息|群发|发布|上线|推送|\brm\b|\bdel\b|\brmdir\b|\bformat\b|\bshutdown\b|\breboot\b|\breg\s|\bdrop\s+table\b|\btruncate\b|curl\s+.*\|\s*(?:ba)?sh|powershell.*-enc|invoke-expression|\biex\b)/i;

  function persona() {
    try {
      if (typeof PS === "function") return PS("im.agent.persona", PERSONA_FALLBACK);
    } catch (_) {}
    return PERSONA_FALLBACK;
  }

  /* ── 小工具 ─────────────────────────────────────────────────────────── */
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function withTimeout(p, ms, label) {
    let timer = 0;
    const guard = new Promise((_, reject) => {
      timer = setTimeout(() => {
        const e = new Error(String(label || "timeout"));
        e.__imTimeout = true;
        reject(e);
      }, Math.max(1, Number(ms) || 1));
    });
    return Promise.race([Promise.resolve(p), guard]).finally(() => clearTimeout(timer));
  }

  function apiOf() {
    return (typeof window !== "undefined" && window.api) || {};
  }

  function pickFn(name) {
    try {
      if (typeof window !== "undefined" && typeof window[name] === "function") return window[name];
    } catch (_) {}
    try {
      if (typeof globalThis !== "undefined" && typeof globalThis[name] === "function") return globalThis[name];
    } catch (_) {}
    return null;
  }

  /* 渲染层的脚本级 function 声明：统一经这里取，缺失返回 null，绝不因缺可选依赖整段崩掉。 */
  function R(name) {
    const f = pickFn(name);
    if (f) return f;
    try {
      switch (name) {
        case "agentSessionById": return typeof agentSessionById === "function" ? agentSessionById : null;
        case "agentSessions": return typeof agentSessions === "function" ? agentSessions : null;
        case "agentEnsureSessionBody": return typeof agentEnsureSessionBody === "function" ? agentEnsureSessionBody : null;
        case "newAgentSession": return typeof newAgentSession === "function" ? newAgentSession : null;
        case "sessionIsRunning": return typeof sessionIsRunning === "function" ? sessionIsRunning : null;
        case "lastAssistantText": return typeof lastAssistantText === "function" ? lastAssistantText : null;
        case "agentMarkSessionDirty": return typeof agentMarkSessionDirty === "function" ? agentMarkSessionDirty : null;
        case "persistAgentSession": return typeof persistAgentSession === "function" ? persistAgentSession : null;
        case "agentSetSessionWorkspace": return typeof agentSetSessionWorkspace === "function" ? agentSetSessionWorkspace : null;
        case "agentSessionSend": return typeof agentSessionSend === "function" ? agentSessionSend : null;
        case "agentSteerNow": return typeof agentSteerNow === "function" ? agentSteerNow : null;
        case "normalizeAgentEffort": return typeof normalizeAgentEffort === "function" ? normalizeAgentEffort : null;
        case "agentCompactRun": return typeof agentCompactRun === "function" ? agentCompactRun : null;
        case "compactPolicyOf": return typeof compactPolicyOf === "function" ? compactPolicyOf : null;
        case "agentModelFitsRoute": return typeof agentModelFitsRoute === "function" ? agentModelFitsRoute : null;
        case "agentRouteGroupsNow": return typeof agentRouteGroupsNow === "function" ? agentRouteGroupsNow : null;
        case "dshDefaultModelPick": return typeof dshDefaultModelPick === "function" ? dshDefaultModelPick : null;
        case "agentSelectSession": return typeof agentSelectSession === "function" ? agentSelectSession : null;
        case "setView": return typeof setView === "function" ? setView : null;
        case "providerForAgentRoute": return typeof providerForAgentRoute === "function" ? providerForAgentRoute : null;
        case "apiCallTextStream": return typeof apiCallTextStream === "function" ? apiCallTextStream : null;
        case "apiProvidersForKind": return typeof apiProvidersForKind === "function" ? apiProvidersForKind : null;
        case "agentViewIs": return typeof agentViewIs === "function" ? agentViewIs : null;
        case "renderAgentSession": return typeof renderAgentSession === "function" ? renderAgentSession : null;
        case "renderAgentSessionSidebar": return typeof renderAgentSessionSidebar === "function" ? renderAgentSessionSidebar : null;
        default: return null;
      }
    } catch (_) {
      return null;
    }
  }

  function cfgOf() {
    try {
      if (typeof S !== "undefined" && S && S.config) return S.config;
    } catch (_) {}
    return null;
  }

  /* 轻量纯文本清洗：剥离微信/QQ 不渲染的 Markdown 装饰符（围栏、井号标题、粗体、行内反引号、链接语法），
     保留代码内容与清晰换行，让手机聊天阅读更顺眼。 */
  function stripImMarkdown(text) {
    let s = String(text == null ? "" : text).replace(/\r\n?/g, "\n");
    s = s.replace(/^```[^\n]*\n?/gm, "").replace(/^```\s*$/gm, "");
    s = s.replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, "");
    s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, "$1 ($2)");
    s = s.replace(/\*\*([^*\n]+)\*\*/g, "$1");
    s = s.replace(/__([^_\n]+)__/g, "$1");
    s = s.replace(/`([^`\n]+)`/g, "$1");
    s = s.replace(/^[ \t]*\*[ \t]+/gm, "· ");
    return s;
  }

  /* 只归一（压行内空白、去 Markdown 符号、保留换行），不做渠道级截断：长答复由 im-bridge 的 chunkBody 切条发完。 */
  function clipAnswer(text) {
    const t = stripImMarkdown(text)
      .replace(/[ \t\f\v]+/g, " ")
      .replace(/ *\n */g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    return t.length > ANSWER_MAX ? t.slice(0, ANSWER_MAX - 1) + "…" : t;
  }

  /* 清理旧版历史消息里可能残留的人设/来源包装，避免带进轻聊上下文 */
  function unwrapLegacyUserText(raw) {
    const s = String(raw == null ? "" : raw).trim();
    const mark = "【用户从手机发来】";
    const i = s.lastIndexOf(mark);
    if (i >= 0) {
      return s
        .slice(i + mark.length)
        .replace(/^\s+/, "")
        .replace(/\n+（提醒：这条会话挂着的模型不在当前服务商清单里[\s\S]*$/, "")
        .trim();
    }
    return s;
  }

  function routesNow() {
    const f = R("agentRouteGroupsNow");
    if (!f) return [];
    try {
      return f() || [];
    } catch (_) {
      return [];
    }
  }

  function fitsRoute(route, model) {
    const m = String(model || "").trim();
    if (!m) return false;
    const f = R("agentModelFitsRoute");
    if (f) {
      try {
        return !!f(route, m);
      } catch (_) {}
    }
    const g = routesNow().find((x) => x && String(x.id) === String(route));
    const list = ((g && g.models) || []).map(String);
    if (!list.length) return true;
    return list.some(
      (x) => x === m || x.toLowerCase() === m.toLowerCase() || x.endsWith("/" + m) || x.endsWith(m),
    );
  }

  function routeName(route) {
    const g = routesNow().find((x) => x && String(x.id) === String(route));
    return String((g && (g.name || g.id)) || route || "");
  }

  function modelsOf(route) {
    const g = routesNow().find((x) => x && String(x.id) === String(route));
    return ((g && g.models) || []).map(String);
  }

  function seedModel() {
    const pick = R("dshDefaultModelPick");
    if (pick) {
      try {
        const p = pick();
        if (p && p.ok && p.route && p.model) return { provider: String(p.route), model: String(p.model), note: "" };
        const note = String((p && p.reason) || "").trim();
        const first = routesNow().find((g) => g && (g.models || []).length) || null;
        if (first) return { provider: String(first.id), model: String(first.models[0]), note };
        return { provider: "", model: "", note };
      } catch (_) {}
    }
    const first = routesNow().find((g) => g && (g.models || []).length) || null;
    return first
      ? { provider: String(first.id), model: String(first.models[0]), note: "" }
      : { provider: "", model: "", note: "" };
  }

  function imWorkspace() {
    let fb = "";
    try {
      if (typeof S !== "undefined" && S) fb = String(S.dshWorkspaceFallback || "").trim();
    } catch (_) {}
    if (!fb) return "";
    const sep = fb.indexOf("\\") >= 0 ? "\\" : "/";
    return fb.replace(/[\\/]+$/, "") + sep + "im-agent";
  }

  /* ── 状态 ───────────────────────────────────────────────────────────── */
  let knownSid = "";
  let lastAnswer = "";
  let lastNote = "";
  let modePick = null; /* null = 读配置 / "chat" = 轻聊直通 / "agent" = 精简工具档 */

  function normMode(m) {
    return String(m || "").trim().toLowerCase() === "agent" ? "agent" : "chat";
  }

  function statusCacheSid() {
    try {
      if (typeof S !== "undefined" && S && S._imAgentSid) return String(S._imAgentSid || "");
    } catch (_) {}
    return "";
  }

  function curSid() {
    return String(knownSid || statusCacheSid() || "").trim();
  }

  function sessionOf(sid) {
    const f = R("agentSessionById");
    if (!f || !sid) return null;
    try {
      return f(sid) || null;
    } catch (_) {
      return null;
    }
  }

  function runningOf(st) {
    if (!st) return false;
    if (st._imChatRunning) return true;
    const f = R("sessionIsRunning");
    if (!f) return false;
    try {
      return !!f(st);
    } catch (_) {
      return false;
    }
  }

  function lastTextOf(st) {
    const f = R("lastAssistantText");
    if (f && st) {
      try {
        const t = String(f(st) || "");
        if (t) return t;
      } catch (_) {}
    }
    const msgs = (st && Array.isArray(st.messages) && st.messages) || [];
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (m && m.role === "assistant" && String(m.content || "").trim()) return String(m.content);
    }
    return "";
  }

  function assistantCount(st) {
    const msgs = (st && Array.isArray(st.messages) && st.messages) || [];
    let n = 0;
    for (const m of msgs) if (m && m.role === "assistant") n++;
    return n;
  }

  function curMode() {
    return modePick ? normMode(modePick) : "chat";
  }

  function state() {
    const sid = curSid();
    const st = sessionOf(sid);
    const chars = st ? charsOf(st) : 0;
    return {
      ok: !!st,
      sessionId: sid,
      running: runningOf(st),
      lastText: String(lastAnswer || lastTextOf(st) || ""),
      title: String((st && st.title) || (st ? TITLE : "")),
      provider: String((st && st.provider) || ""),
      model: String((st && st.model) || ""),
      mode: curMode(),
      tokens: Math.round(chars / CHARS_PER_TOKEN),
      tokenLimit: compactTriggerTokens(),
      note: lastNote,
    };
  }

  /* ── 建会话（幂等） ─────────────────────────────────────────────────── */
  let ensuring = null;

  async function readAgentCfg() {
    const api = apiOf();
    if (!api.imStatus) return { sid: "", route: "", mode: "chat" };
    try {
      const st = await api.imStatus();
      const sid = String((st && st.agent && st.agent.sessionId) || "").trim();
      const route = String((st && st.agent && st.agent.route) || "").trim();
      const mode = normMode(st && st.agent && st.agent.mode);
      if (modePick == null) modePick = mode;
      if (sid) {
        try {
          if (typeof S !== "undefined" && S) S._imAgentSid = sid;
        } catch (_) {}
      }
      return { sid, route, mode };
    } catch (_) {
      return { sid: "", route: "", mode: "chat" };
    }
  }

  async function readStatusSid() {
    return (await readAgentCfg()).sid;
  }

  function ensureEffort(st) {
    if (!st) return st;
    /* 兼容老会话：复用已有 IM 会话时顺手补齐 imAgent / noPlanFlow 标记 */
    st.imAgent = true;
    st.noPlanFlow = true;
    if (String(st.effort == null ? "" : st.effort).trim()) return st;
    return setLowEffort(st);
  }

  function setLowEffort(st) {
    if (!st) return st;
    const norm = R("normalizeAgentEffort");
    let v = "low";
    if (norm) {
      try {
        v = String(norm("low") || "low");
      } catch (_) {}
    }
    st.effort = v;
    const dirty = R("agentMarkSessionDirty");
    if (dirty && st.id) {
      try {
        dirty(st.id);
      } catch (_) {}
    }
    return st;
  }

  async function ensure() {
    if (knownSid && sessionOf(knownSid)) return ensureEffort(sessionOf(knownSid));
    if (ensuring) return ensuring;
    ensuring = (async () => {
      let sid = await readStatusSid();
      let st = sessionOf(sid);
      if (st) {
        knownSid = String(st.id || sid);
        return ensureEffort(st);
      }
      const make = R("newAgentSession");
      if (!make) {
        lastNote = T("会话接口不可用（newAgentSession 缺失），IM 会话没建起来");
        return null;
      }
      st = make();
      if (!st || !st.id) {
        lastNote = T("IM 会话没建起来");
        return null;
      }
      const seed = seedModel();
      st.title = T(TITLE);
      st.titleLocked = true;
      st.imAgent = true;
      st.noPlanFlow = true;
      st.canvasFree = false;
      setLowEffort(st);
      if (seed.provider) st.provider = seed.provider;
      if (seed.model) st.model = seed.model;
      if (seed.note) lastNote = seed.note;
      const ws = imWorkspace();
      const setWs = R("agentSetSessionWorkspace");
      if (ws && setWs) {
        try {
          const api = apiOf();
          if (api.fileMkdir) await api.fileMkdir(ws);
        } catch (_) {}
        try {
          await setWs(st, ws);
        } catch (_) {}
      }
      const dirty = R("agentMarkSessionDirty");
      if (dirty) {
        try {
          dirty(st.id);
        } catch (_) {}
      }
      const persist = R("persistAgentSession");
      if (persist) {
        try {
          await persist();
        } catch (_) {}
      }
      const api = apiOf();
      if (api.imConfig) {
        try {
          await api.imConfig({ agent: { sessionId: st.id } });
        } catch (_) {}
      }
      knownSid = String(st.id);
      try {
        if (typeof S !== "undefined" && S) S._imAgentSid = knownSid;
      } catch (_) {}
      return st;
    })().finally(() => {
      ensuring = null;
    });
    return ensuring;
  }

  /* ── 播报摘要与桌面实时近况（只进 systemPrompt，不污染用户消息） ─────── */
  function fmtClock(ts) {
    const d = new Date(ts);
    if (!Number.isFinite(d.getTime())) return "";
    const p = (n) => String(n).padStart(2, "0");
    return p(d.getHours()) + ":" + p(d.getMinutes());
  }

  async function broadcastDigest(st) {
    const api = apiOf();
    if (!api.imAudit) return "";
    let rows = null;
    try {
      rows = await api.imAudit();
    } catch (_) {
      return "";
    }
    if (!Array.isArray(rows)) return "";
    const seenTs = Number((st && st._imSeenTs) || 0);
    const pushes = rows
      .filter((r) => r && r.dir === "out" && r.kind === "push")
      .map((r) => Object.assign({}, r, { _t: new Date(r.ts || 0).getTime() }))
      .filter((r) => Number.isFinite(r._t) && r._t > 0)
      .sort((a, b) => a._t - b._t);
    if (!pushes.length) return "";
    const fresh = pushes.filter((r) => r._t > seenTs).slice(-DIGEST_MAX);
    const newest = pushes[pushes.length - 1]._t;
    const firstTurn = !seenTs;
    if (st) st._imSeenTs = newest;
    if (!fresh.length) return "";
    const lines = fresh.map((r) => {
      const ch = r.channel === "qq" ? "QQ" : r.channel === "wechat" ? T("微信") : String(r.channel || "");
      const state_ = r.ok === false ? T("失败：") + String(r.error || "") : T("已送达");
      const body = String(r.text || "").replace(/\s+/g, " ").trim().slice(0, DIGEST_CHARS);
      return "- " + (fmtClock(r.ts) || "") + " " + ch + " · " + state_ + "：" + body;
    });
    return (
      (firstTurn
        ? T("【最近播报】下面这些任务完成播报已经发到你的手机上了（不是本轮新发生的事）：")
        : T("【最近播报】自上一轮之后又推到你手机上的：")) +
      "\n" +
      lines.join("\n")
    );
  }

  function desktopSnapshotLine(imSid) {
    const list = sessionsNow().filter((s) => String(s.id) !== String(imSid || ""));
    if (!list.length) return "";
    const running = list.filter((s) => runningOf(s)).map((s) => String(s.title || "").trim() || T("未命名会话"));
    const recent = list.slice(0, 5).map((s) => String(s.title || "").trim() || T("未命名会话"));
    const parts = [];
    if (running.length) parts.push(T("正在运行的桌面会话：") + running.slice(0, 5).join("、"));
    else parts.push(T("当前没有正在运行的桌面会话"));
    if (recent.length) parts.push(T("最近会话：") + recent.join("、"));
    return T("【桌面近况】") + parts.join("；");
  }

  /* ── 自动压缩（长命会话的安全阀） ───────────────────────────────────── */
  const TIER_TRIGGER_TOKENS = { frugal: 150000, mid: 300000, late: 450000 };
  const CHARS_PER_TOKEN = 2;

  function compactTriggerTokens() {
    const cf = R("compactPolicyOf");
    const cfg = cfgOf();
    if (!cf || !cfg) return 0;
    let cp = null;
    try {
      cp = cf(cfg);
    } catch (_) {
      return 0;
    }
    if (!cp || cp.enabled === false) return 0;
    if (cp.tier === "custom") return Number(cp.customTriggerTokens) || 0;
    return Number(TIER_TRIGGER_TOKENS[cp.tier] || TIER_TRIGGER_TOKENS.mid);
  }

  function compactLimitChars() {
    const tokens = compactTriggerTokens();
    if (!tokens) return 0;
    return tokens * CHARS_PER_TOKEN * 2;
  }

  function charsOf(st) {
    const msgs = (st && Array.isArray(st.messages) && st.messages) || [];
    let n = 0;
    for (const m of msgs) n += String((m && m.content) || "").length;
    return n;
  }

  async function maybeAutoCompact(st) {
    if (!st || st._imAuto === false) return { ok: true, skipped: "off" };
    const limit = compactLimitChars();
    if (!limit) return { ok: true, skipped: "no_policy" };
    if (charsOf(st) < limit) return { ok: true, skipped: "under" };
    const run = R("agentCompactRun");
    if (!run) return { ok: true, skipped: "no_runner" };
    const before = (st.compacts || []).length || 0;
    try {
      await withTimeout(run(st), COMPACT_TIMEOUT_MS, "compact");
    } catch (e) {
      if (e && e.__imTimeout) return { ok: false, error: T("压缩超时了（模型没有响应），可以稍后再试") };
      return { ok: false, error: (e && e.message) || String(e) };
    }
    const after = (st.compacts || []).length || 0;
    return after > before ? { ok: true } : { ok: false, error: T("上下文压缩没有生效（没有可压缩的内容或模型调用失败）") };
  }

  /* ── 路由：手机消息派给哪条会话 ──────────────────────────────────────── */
  const LIST_MAX = 10;
  const LIST_TTL_MS = 10 * 60 * 1000;
  let routePick = null;
  let listCache = { ids: [], at: 0 };

  function sessionsNow() {
    const f = R("agentSessions");
    if (!f) return [];
    try {
      const list = f();
      return Array.isArray(list) ? list.filter((s) => s && s.id) : [];
    } catch (_) {
      return [];
    }
  }

  async function lastPushSid() {
    const api = apiOf();
    if (!api.imAudit) return "";
    try {
      const rows = await api.imAudit();
      if (!Array.isArray(rows)) return "";
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        if (!r || r.dir !== "out" || r.kind !== "push" || r.ok === false) continue;
        const sid = String(r.sessionId || "").trim();
        if (sid) return sid;
      }
    } catch (_) {}
    return "";
  }

  async function resolveTarget(imSt) {
    const imSid = String((imSt && imSt.id) || curSid() || "");
    let route = routePick;
    if (route == null) route = String((await readAgentCfg()).route || "").trim();
    const self = { mode: "self", sid: imSid, st: imSt, title: T(TITLE), note: "" };
    let sid = "";
    if (route && route !== "self") sid = String(route);
    else if (route === "self") return self;
    else {
      sid = await lastPushSid();
      if (!sid) return self;
    }
    if (!sid || sid === imSid) return self;
    const st = sessionOf(sid);
    if (!st) return Object.assign({}, self, { note: T("接活会话已经不是现有会话了（可能被删了），这一条交给本会话处理") });
    return { mode: "fixed", sid, st, title: String(st.title || "").trim() || T("未命名会话"), note: "" };
  }

  async function listSessions() {
    const list = sessionsNow();
    const imSid = curSid();
    if (!list.length) return T("会话列表还没加载出来（刚启动那几秒是空的），等一会儿再发 /list。");
    const rows = list.slice(0, LIST_MAX);
    listCache = { ids: rows.map((s) => String(s.id)), at: Date.now() };
    const lines = rows.map((s, i) => {
      const t = String(s.title || "").trim() || T("未命名会话");
      const mark = String(s.id) === imSid ? T("（本会话）") : runningOf(s) ? T("（在跑）") : "";
      return "[" + (i + 1) + "] " + t + mark;
    });
    return (
      T("现在这些会话：") +
      "\n" +
      lines.join("\n") +
      "\n" +
      T("发 /to 序号 或 /to 名字 指过去；/back 交回本会话；/to follow 恢复跟随最近播报。")
    );
  }

  /* 唯一指令表：统一简洁英文命令，兼顾易记与用法示范，告诉用户如何上手。 */
  function helpText() {
    const m = curMode() === "agent" ? T("工具模式（agent）") : T("轻聊模式（chat）");
    return [
      T("MTNode 微信 / QQ 使用指南（当前：{mode}）：", { mode: m }),
      T("直接发文字 = 轻聊对话（秒回，可问桌面近况与播报）"),
      T("/do 任务 = 单次调用桌面工具干活（如：/do 查下项目版本）"),
      T("/mode chat | /mode agent = 切换默认模式（也可直接发 /chat 或 /agent）"),
      T("/status = 查看当前模式、接活会话与桌面运行状态"),
      T("/list = 查看有哪些桌面会话可派活"),
      T("/to 2 = 把消息派给第 2 条会话（也支持 /to 名字、/to follow 跟随播报）"),
      T("/back = 交回 IM 本会话"),
      T("/model [名字] = 查看或切换当前模型"),
      T("/push on | /push off = 开启或暂停完成播报；/resend 重发上一条"),
      T("/compact = 压缩上下文；/clear = 清空本会话"),
      T("/ok 或 /cancel = 确认或取消高危指令（直接回「确认 / 取消」也行）"),
    ].join("\n");
  }

  function pickByArg(arg) {
    const a = String(arg || "").trim();
    if (!a) return null;
    const list = sessionsNow();
    if (/^\d+$/.test(a)) {
      const n = Number(a);
      let ids = listCache.at && Date.now() - listCache.at < LIST_TTL_MS ? listCache.ids : [];
      if (!ids.length) ids = list.slice(0, LIST_MAX).map((s) => String(s.id));
      const sid = String(ids[n - 1] || "");
      return sid ? sessionOf(sid) : null;
    }
    const byId = list.find((s) => String(s.id) === a) || list.find((s) => String(s.id).indexOf(a) === 0);
    if (byId) return byId;
    const exact = list.find((s) => String(s.title || "").trim() === a);
    if (exact) return exact;
    const hits = list.filter((s) => String(s.title || "").indexOf(a) >= 0);
    return hits.length === 1 ? hits[0] : null;
  }

  async function setRoute(value) {
    routePick = String(value == null ? "" : value);
    const api = apiOf();
    if (api.imConfig) {
      try {
        await api.imConfig({ agent: { route: routePick } });
      } catch (_) {}
    }
    return routePick;
  }

  async function setMode(value) {
    const m = normMode(value);
    modePick = m;
    const api = apiOf();
    if (api.imConfig) {
      try {
        await api.imConfig({ agent: { mode: m } });
      } catch (_) {}
    }
    return { ok: true, mode: m };
  }

  /* ── 进度提示（仅慢任务 > 6s 才发，轻聊不刷屏） ──────────────────────── */
  function armProgress(id, msg) {
    const api = apiOf();
    if (!id || !msg || !api.imProgress) return () => {};
    let timer = setTimeout(() => {
      timer = 0;
      try {
        Promise.resolve(api.imProgress({ id, text: msg })).catch(() => {});
      } catch (_) {}
    }, PROGRESS_DELAY_MS);
    return () => {
      if (timer) clearTimeout(timer);
      timer = 0;
    };
  }

  /* ── 轻聊直通：复用 apiCallTextStream，零工具 Schema、零子进程冷启 ────── */
  function resolveChatProvider(st) {
    const streamFn = R("apiCallTextStream");
    if (!streamFn) return null;
    const route = String((st && st.provider) || "").trim() || "deepseek-official";
    const model = String((st && st.model) || "").trim();
    const provFn = R("providerForAgentRoute");
    let prov = null;
    if (provFn) {
      try {
        prov = provFn(route);
      } catch (_) {
        prov = null;
      }
    }
    if (!prov) {
      const listFn = R("apiProvidersForKind");
      if (listFn) {
        try {
          prov = (listFn("proc_text") || [])[0] || null;
        } catch (_) {
          prov = null;
        }
      }
    }
    if (!prov || !model) return null;
    return { streamFn, prov, model };
  }

  function buildChatMessages(st, text, digest) {
    const sysParts = [persona()];
    const snap = desktopSnapshotLine(st && st.id);
    if (snap) sysParts.push(snap);
    if (digest) sysParts.push(digest);
    const compacts = (st && Array.isArray(st.compacts) && st.compacts) || [];
    const lastCompact = compacts.length ? compacts[compacts.length - 1] : null;
    const compactText = String((lastCompact && (lastCompact.summary || lastCompact.text)) || "").trim();
    if (compactText) sysParts.push(T("【早期对话摘要】\n") + compactText.slice(0, 2000));
    const model = String((st && st.model) || "");
    if (model && !fitsRoute(String((st && st.provider) || ""), model)) {
      sysParts.push(T("（提醒：当前模型不在服务商清单里，必要时请发 /model 换一只）"));
    }

    const msgs = [{ role: "system", content: sysParts.join("\n\n") }];
    const src = (st && Array.isArray(st.messages) && st.messages) || [];
    const recent = [];
    for (let i = src.length - 1; i >= 0 && recent.length < CHAT_HIST_MAX; i--) {
      const m = src[i];
      if (!m || (m.role !== "user" && m.role !== "assistant")) continue;
      let c = String(m.content || "").trim();
      if (!c) continue;
      if (m.role === "user") c = unwrapLegacyUserText(c);
      if (!c) continue;
      if (c.length > CHAT_HIST_ITEM_MAX) c = c.slice(0, CHAT_HIST_ITEM_MAX) + "…";
      recent.push({ role: m.role, content: c });
    }
    recent.reverse();
    for (const r of recent) msgs.push(r);
    msgs.push({ role: "user", content: String(text || "").trim() });
    return msgs;
  }

  async function runSelfChat(st, cmd) {
    const id = String(cmd.id || "");
    const text = String(cmd.text || "").trim();
    const answer = (t) => sendAnswer(id, t);

    const chat = resolveChatProvider(st);
    /* 拿不到直连文本流（如单测沙箱或未配置 provider）时平滑退回精简 Agent */
    if (!chat) return runSelfAgent(st, cmd);

    const load = R("agentEnsureSessionBody");
    if (load && st && !st._lcLoaded && !st._lcMissing) {
      try {
        await load(st);
      } catch (_) {}
    }

    let digest = "";
    try {
      digest = await broadcastDigest(st);
    } catch (_) {}

    const chatMessages = buildChatMessages(st, text, digest);
    if (!Array.isArray(st.messages)) st.messages = [];
    st.messages.push({ role: "user", content: text, at: Date.now() });
    st.updatedAt = Date.now();
    st._imChatRunning = true;

    let out = "";
    try {
      const spec = {
        provider: chat.prov,
        kind: "text",
        model: chat.model,
        temperature: 0.6,
        effort: "off",
        size: "",
        prompt: text,
        chatMessages,
        texts: [],
        images: [],
        refImage: "",
      };
      await withTimeout(
        chat.streamFn(spec, null, (d) => {
          out += String(d || "");
        }),
        CHAT_TIMEOUT_MS,
        "chat_timeout",
      );
    } catch (e) {
      st._imChatRunning = false;
      const errMsg = e && e.__imTimeout ? T("轻聊回复超时了，请稍后再试或发 /model 换一只更快的模型。") : (e && e.message) || String(e);
      return answer(T("没跑成：") + errMsg);
    } finally {
      st._imChatRunning = false;
    }

    const reply = String(out || "").trim();
    if (reply) {
      st.messages.push({ role: "assistant", content: reply, at: Date.now() });
      st.updatedAt = Date.now();
    }
    const dirty = R("agentMarkSessionDirty");
    if (dirty) {
      try {
        dirty(st.id);
      } catch (_) {}
    }
    const persist = R("persistAgentSession");
    if (persist) {
      try {
        await persist();
      } catch (_) {}
    }
    try {
      const viewIs = R("agentViewIs");
      const render = R("renderAgentSession");
      const sidebar = R("renderAgentSessionSidebar");
      if (viewIs && viewIs(st) && render) render({ forceStick: true });
      else if (sidebar) sidebar();
    } catch (_) {}

    void maybeAutoCompact(st).catch(() => {});
    return answer(reply || T("（这一轮没有文字输出）"));
  }

  /* ── 精简工具档（/do 或 mode="agent"）：人设进 systemPrompt，不再塞 user 正文 ── */
  function agentSystemPrompt(st, digest) {
    const parts = [persona(), TOOL_MODE_NOTE];
    if (digest) parts.push(digest);
    const model = String((st && st.model) || "");
    if (model && !fitsRoute(String((st && st.provider) || ""), model)) {
      parts.push(T("（提醒：这条会话挂着的模型不在当前服务商清单里，必要时请用户发 /model 或回面板换一只）"));
    }
    return parts.join("\n\n");
  }

  /* ── 目标会话是不是卡在「计划确认」卡上（只读判据 · 不模拟点击） ───────── */
  function planWaitOf(st) {
    if (!st) return false;
    try {
      if ((Number(st._planDlgWait) || 0) > 0) return true;
      if ((Number(st._planOfferLive) || 0) > 0) return true;
      return st._planDlgPending === true;
    } catch (_) {
      return false;
    }
  }

  function looksPlan(text) {
    const s = String(text || "");
    if (!s) return false;
    const parse = pickFn("planParseFromText");
    if (parse) {
      try {
        if (parse(s)) return true;
      } catch (_) {}
    }
    return /MTNODE[\s\-–—_]*PLAN/i.test(s);
  }

  function planWaitHint(name, before) {
    return before
      ? T("「{name}」正卡在计划确认卡上（那张卡在桌面）：先回桌面点「确认执行」或「取消」，这句我先不发过去（否则会在确认背后白跑一轮）。想换个落点就发 /list 或 /back。", {
          name,
        })
      : T("「{name}」这一轮只交了一份计划，正等你确认（确认卡在桌面，手机点不到）：回桌面点「确认执行」它才开始跑，跑完会自动播报到手机。", {
          name,
        });
  }

  async function waitTurn(st, baseCount) {
    /* 空闲派发时 agentSteerNow / agentSessionSend 已经 await 跑完本轮：已有新正文且不在跑，立即返回（0ms 等待） */
    if (!runningOf(st) && assistantCount(st) > baseCount) return lastTextOf(st);
    const t0 = Date.now();
    let started = runningOf(st);
    while (Date.now() - t0 < MAX_WAIT_MS) {
      const running = runningOf(st);
      if (running) started = true;
      const grew = assistantCount(st) > baseCount;
      if (!running) {
        if (grew) return lastTextOf(st);
        if (!started && Date.now() - t0 >= START_GRACE_MS) return "";
        if (started) return lastTextOf(st) || "";
      }
      await sleep(POLL_MS);
    }
    return "";
  }

  async function runSelfAgent(st, cmd) {
    const id = String(cmd.id || "");
    const text = String(cmd.text || "").trim();
    const answer = (t) => sendAnswer(id, t);

    const baseCount = assistantCount(st);
    const auto = await maybeAutoCompact(st);
    if (auto && auto.ok === false && auto.error) lastNote = auto.error;

    let digest = "";
    try {
      digest = await broadcastDigest(st);
    } catch (_) {}

    const steerNow = R("agentSteerNow");
    const send = R("agentSessionSend");
    if (!steerNow && !send) return answer(T("没跑成：会话发送入口不可用（agentSessionSend 缺失）"));

    const imSystemPrompt = agentSystemPrompt(st, digest);
    const sendOpts = { sessionId: st.id, imSystemPrompt, imSlim: true };
    const disarm = armProgress(id, T("正在调用桌面工具处理，稍等…"));
    try {
      try {
        if (steerNow) await steerNow(st, text, sendOpts);
        else await send(text, sendOpts);
      } catch (e) {
        return answer(T("没跑成：") + ((e && e.message) || String(e)));
      }

      const out = await waitTurn(st, baseCount);
      if (out) return answer(out);
      const last = lastTextOf(st);
      if (last) return answer(last);
      return answer(
        T("这一轮没有拿到文字答复（可能没跑起来，或者只有工具调用）：可以打开桌面上的「{title}」看现场。", {
          title: TITLE,
        }),
      );
    } finally {
      disarm();
    }
  }

  /* 派给别的会话时只标一句来源，不注入 IM 人设 */
  function dispatchBody(channel, text) {
    const c = String(channel || "").toLowerCase();
    const ch = c === "qq" ? "QQ" : c === "wechat" ? T("微信") : T("手机");
    return "【来自手机·" + ch + "】\n" + String(text || "").trim();
  }

  async function runDispatch(tgt, cmd) {
    const id = String(cmd.id || "");
    const text = String(cmd.text || "").trim();
    const answer = (t) => sendAnswer(id, t);
    const st = tgt.st;
    const name = String(tgt.title || "").trim() || T("未命名会话");
    const steerNow = R("agentSteerNow");
    const send = R("agentSessionSend");
    if (!steerNow && !send) return answer(T("没跑成：会话发送入口不可用（agentSessionSend 缺失）"));
    const body = dispatchBody(cmd.channel, text);
    const load = R("agentEnsureSessionBody");
    if (load && st && !st._lcLoaded && !st._lcMissing) {
      try {
        await load(st);
      } catch (_) {}
    }
    const baseCount = assistantCount(st);
    if (planWaitOf(st)) return answer(planWaitHint(name, true));

    /* 目标正在跑：插话进本轮，不挂 _imDispatchSilent（跑完由播报通知手机） */
    if (runningOf(st)) {
      if (!steerNow) return answer(T("「") + name + T("」正在跑，这个引擎不支持轮内插话：等它跑完再发。"));
      try {
        const r = await steerNow(st, body);
        if (r === false) return answer(T("「") + name + T("」正在跑，这句没插进去：等它跑完再发一次。"));
        return answer(T("已插话到「") + name + T("」正在跑的这一轮，跑完会播报到手机。"));
      } catch (e) {
        return answer(T("没派成：") + ((e && e.message) || String(e)));
      }
    }

    /* 空闲派发：本轮由手机直等结果回推，期间置 _imDispatchSilent 防止 app-notify 重复播报同一条结果 */
    const disarm = armProgress(id, T("已交给「{name}」处理中，完成后会回复你…", { name }));
    if (st) st._imDispatchSilent = true;
    let answeredDirect = false;
    try {
      try {
        if (steerNow) await steerNow(st, body);
        else await send(body, { sessionId: st.id });
      } catch (e) {
        return answer(T("没派成：") + ((e && e.message) || String(e)));
      }

      const t0 = Date.now();
      const out = await waitTurn(st, baseCount);
      if (planWaitOf(st) || looksPlan(out)) {
        answeredDirect = true;
        return answer(planWaitHint(name, false));
      }
      if (out) {
        answeredDirect = true;
        return answer(out);
      }
      if (Date.now() - t0 >= MAX_WAIT_MS - 2000) {
        return answer(T("已派给「") + name + T("」，它还在跑；跑完这一轮会自动播报到手机。"));
      }
      if (assistantCount(st) > baseCount) {
        const last = lastTextOf(st);
        answeredDirect = true;
        if (last) return answer(last);
        return answer(T("「") + name + T("」这一轮没有文字答复（可能只有工具调用）：可以在桌面上打开那条会话看现场。"));
      }
      return answer(
        T("已经发给「") + name + T("」但那一轮没跑起来（没有新正文，可能是模型或网关没就绪）：可以在桌面上打开那条会话看现场。"),
      );
    } finally {
      disarm();
      if (st) {
        st._imDispatchSilent = false;
        if (answeredDirect) st._imAnsweredAt = Date.now();
      }
    }
  }

  async function runTurn(cmd, opts) {
    const o = opts || {};
    const id = String(cmd.id || "");
    const text = String(cmd.text || "").trim();
    const answer = (t) => sendAnswer(id, t);
    const st = await ensure();
    if (!st) return answer(T("没跑成：") + (lastNote || T("IM 会话没建起来")));
    if (!text) return answer(T("这一条是空的，没有执行。"));
    /* /do 明确针对 IM 工具档（若当前已路由到桌面会话则仍尊重用户选定的目标，否则走 IM 精简工具档） */
    if (o.forceAgent) {
      return runSelfAgent(st, cmd);
    }
    const tgt = await resolveTarget(st);
    if (tgt.note) lastNote = tgt.note;
    if (!tgt.st || tgt.mode === "self") {
      if (curMode() === "agent") return runSelfAgent(st, cmd);
      return runSelfChat(st, cmd);
    }
    return runDispatch(tgt, cmd);
  }

  async function sendAnswer(id, text) {
    const body = clipAnswer(text) || T("（这一轮没有文字输出）");
    lastAnswer = body;
    const api = apiOf();
    if (!api.imAnswer || !id) return { ok: false, error: "no_answer_channel" };
    try {
      return await api.imAnswer({ id, text: body });
    } catch (e) {
      return { ok: false, error: (e && e.message) || String(e) };
    }
  }

  /* ── 分级安全自检 / 确认卡（单一真源，不再与 main.js 重复跑两遍） ─────── */
  const pending = new Map(); /* sender → { text, forceAgent, at } */

  function needsGuard(text) {
    const s = String(text || "").trim();
    if (!s) return false;
    if (s.length > 1500) return true;
    return RISKY_RE.test(s);
  }

  async function guardOf(text) {
    try {
      const g = window.MTNodeIm;
      if (g && typeof g.guard === "function") return (await g.guard(text)) || { verdict: "ok" };
    } catch (_) {}
    return { verdict: "ok", reason: "" };
  }

  /* ── /指令（统一简洁英文为主，完整兼容旧中文别名） ─────────────────────── */
  function slashOf(raw) {
    const m = /^\/([^\s]+)\s*([\s\S]*)$/.exec(String(raw || "").trim());
    if (!m) return null;
    return { name: String(m[1] || "").toLowerCase(), arg: String(m[2] || "").trim() };
  }

  async function lastPushText() {
    const api = apiOf();
    if (!api.imAudit) return "";
    try {
      const rows = await api.imAudit();
      if (!Array.isArray(rows)) return "";
      const pushes = rows.filter((r) => r && r.dir === "out" && r.kind === "push" && r.ok !== false);
      const last = pushes[pushes.length - 1];
      return last ? String(last.text || "") : "";
    } catch (_) {
      return "";
    }
  }

  async function statusText(cmd) {
    const st = await ensure();
    const tgt = await resolveTarget(st);
    const list = sessionsNow();
    const running = list.filter((s) => runningOf(s)).length;
    const ch = String((cmd && cmd.channel) || "").toLowerCase() === "qq" ? "QQ" : T("微信");
    const m = curMode() === "agent" ? T("工具模式（agent）") : T("轻聊模式（chat）");
    const routeDesc =
      tgt.mode === "self"
        ? T("IM 本会话")
        : T("「{name}」", { name: tgt.title });
    const model = String((st && st.model) || "—");
    return [
      T("MTNode 在线 · 通道：{ch}", { ch }),
      T("当前模式：{mode}（/do 单次调工具，/mode chat|agent 切换）", { mode: m }),
      T("接活会话：{route} · 桌面运行中 {n} 项", { route: routeDesc, n: running }),
      T("当前模型：{model}", { model }),
    ].join("\n");
  }

  async function handleSlash(cmd, s) {
    const id = String(cmd.id || "");
    const sender = String(cmd.sender || "");
    const answer = (t) => sendAnswer(id, t);

    if (/^(help|\?|？|帮助|指令|菜单)$/.test(s.name)) return answer(helpText());
    if (/^(status|状态)$/.test(s.name)) return answer(await statusText(cmd));

    /* /do <任务>：单次调用桌面精简工具档，不改默认模式 */
    if (/^(do|run|exec|做)$/.test(s.name)) {
      const task = String(s.arg || "").trim();
      if (!task) {
        return answer(
          T("用法：/do 你的任务（例如：/do 查一下项目当前版本号）\n说明：单次调用桌面工具干活，执行完仍保持当前模式；发 /mode agent 可切为常驻工具模式。"),
        );
      }
      if (needsGuard(task)) {
        const g = await guardOf(task);
        if (g && g.verdict === "suspicious") {
          pending.set(sender, { text: task, forceAgent: true, at: Date.now() });
          return answer(
            T("这条指令看着有风险") +
              (g.reason ? "：" + String(g.reason).slice(0, 120) : "") +
              "\n" +
              T("原文：") +
              clipAnswer(task) +
              "\n" +
              T("回复「/ok」或「确认」执行，回复「/cancel」或「取消」丢弃。"),
          );
        }
      }
      return runTurn(Object.assign({}, cmd, { text: task }), { forceAgent: true });
    }

    /* /mode [chat|agent] 以及快捷指令 /chat /agent */
    if (/^(chat|轻聊)$/.test(s.name)) {
      await setMode("chat");
      return answer(T("已切到轻聊模式（chat）：直接发消息秒回；需要桌面调用工具时发 /do 你的任务。"));
    }
    if (/^(agent|工具)$/.test(s.name)) {
      await setMode("agent");
      return answer(T("已切到工具模式（agent）：后续消息会直接调用精简桌面工具；发 /chat 或 /mode chat 可切回轻聊。"));
    }
    if (/^(mode|模式)$/.test(s.name)) {
      const arg = String(s.arg || "").trim().toLowerCase();
      if (!arg) {
        const m = curMode() === "agent" ? T("工具模式（agent）") : T("轻聊模式（chat）");
        return answer(
          T("当前模式：{mode}\n发 /mode chat 切回轻聊（秒回），发 /mode agent 切到工具模式，或随时用 /do 任务 单次调用工具。", {
            mode: m,
          }),
        );
      }
      if (/^(chat|轻聊|fast|lite)$/.test(arg)) {
        await setMode("chat");
        return answer(T("已切到轻聊模式（chat）：直接发消息秒回；需要桌面调用工具时发 /do 你的任务。"));
      }
      if (/^(agent|工具|tool|tools|do)$/.test(arg)) {
        await setMode("agent");
        return answer(T("已切到工具模式（agent）：后续消息会直接调用精简桌面工具；发 /mode chat 可切回轻聊。"));
      }
      return answer(T("用法：/mode chat（轻聊秒回）或 /mode agent（桌面工具）"));
    }

    /* 路由指令：/list /to /back（兼容 /切 /给 /回） */
    if (/^(list|sessions?|切|会话)$/.test(s.name)) return answer(await listSessions());
    if (/^(to|use|给|派)$/.test(s.name)) {
      const arg = String(s.arg || "").trim();
      if (!arg) return answer(await listSessions());
      if (/^(follow|auto|跟随|自动)$/i.test(arg)) {
        await setRoute("");
        return answer(T("已改成跟随最近一条播报的会话（默认口径）。"));
      }
      const st = pickByArg(arg);
      if (!st) return answer(T("没找到这条会话：") + arg + "\n" + (await listSessions()));
      await setRoute(String(st.id));
      const name = String(st.title || "").trim() || T("未命名会话");
      return answer(
        T("以后手机消息都派给「") +
          name +
          "」" +
          (runningOf(st) ? T("（现在正在跑，会先插话）") : T("（现在空闲）")) +
          "。\n" +
          T("发 /back 交回本会话；/to follow 恢复跟随最近播报。"),
      );
    }
    if (/^(back|self|回)$/.test(s.name)) {
      await setRoute("self");
      return answer(T("已改回本会话自己处理（不再派给别的会话）。"));
    }
    if (/^(clear|cls|清空)$/.test(s.name)) {
      const r = await clear();
      return answer(r.ok ? T("已清空") : T("清空没成功：") + String(r.error || T("没拿到原因")));
    }
    if (/^(compact|压缩)$/.test(s.name)) {
      const r = await compact();
      return answer(r.ok ? T("已压缩") : T("压缩没成功：") + String(r.error || T("没拿到原因")));
    }
    if (/^(model|模型)$/.test(s.name)) {
      const st = await ensure();
      if (!st) return answer(T("这条会话还没建出来"));
      const arg = String(s.arg || "").trim();
      if (!arg) {
        const cur = String(st.model || "");
        const list = modelsOf(String(st.provider || ""));
        return answer(
          T("当前模型：") + (cur || "—") + (list.length ? "\n" + T("可选：") + list.join(" / ") : ""),
        );
      }
      let route = String(st.provider || "");
      let model = arg;
      const i = arg.indexOf("::");
      if (i > 0) {
        route = arg.slice(0, i);
        model = arg.slice(i + 2);
      } else if (!fitsRoute(route, arg)) {
        const hit = routesNow().filter((g) => (g.models || []).map(String).includes(arg));
        if (hit.length === 1) route = String(hit[0].id);
      }
      const r = await setModel(route, model);
      return answer(r.ok ? T("已切换模型：") + model : T("没换成：") + String(r.error || ""));
    }
    if (/^(push|mute|播报)$/.test(s.name)) {
      const on = /^(on|true|1|开|开启)$/i.test(String(s.arg || ""));
      const off = /^(off|false|0|停|关|关闭)$/i.test(String(s.arg || ""));
      if (!on && !off) return answer(T("用法：/push on 或 /push off"));
      const api = apiOf();
      try {
        if (api.imConfig) await api.imConfig({ muted: off });
      } catch (e) {
        return answer(T("没设成：") + ((e && e.message) || String(e)));
      }
      return answer(off ? T("播报已暂停") : T("播报已恢复"));
    }
    if (/^(resend|重发)$/.test(s.name)) {
      const last = await lastPushText();
      if (!last) return answer(T("还没有可重发的播报"));
      const api = apiOf();
      try {
        if (api.imPush) await api.imPush({ body: last });
      } catch (e) {
        return answer(T("重发失败：") + ((e && e.message) || String(e)));
      }
      return answer(T("已重发上一条"));
    }
    if (/^(ok|yes|确认)$/.test(s.name)) {
      const p = pending.get(sender);
      pending.delete(sender);
      if (!p) return answer(T("没有等你确认的指令"));
      return runTurn(Object.assign({}, cmd, { text: p.text }), { forceAgent: !!p.forceAgent });
    }
    if (/^(cancel|取消)$/.test(s.name)) {
      pending.delete(sender);
      return answer(T("已取消，这条指令没有执行。"));
    }
    return null; /* 不认识的 /xxx 交给模型当普通消息理解 */
  }

  async function handle(cmd) {
    const c = cmd && typeof cmd === "object" ? cmd : {};
    const raw = String(c.text || "").trim();
    const sender = String(c.sender || "");
    const answer = (t) => sendAnswer(String(c.id || ""), t);
    if (!raw) return answer(T("这一条是空的，没有执行。"));

    /* 纯中文或斜杠「确认 / 取消」都作为确认卡回复（不能在 handleSlash 前把 pending 清掉） */
    const pend = pending.get(sender);
    if (pend && /^\/?(确认|确定|执行|yes|y|ok)$/i.test(raw)) {
      pending.delete(sender);
      return runTurn(Object.assign({}, c, { text: pend.text }), { forceAgent: !!pend.forceAgent });
    }
    if (pend && /^\/?(取消|不用|算了|no|n|cancel)$/i.test(raw)) {
      pending.delete(sender);
      return answer(T("已取消，这条指令没有执行。"));
    }
    if (pend) pending.delete(sender);

    /* 斜杠指令先解（0ms，永不走安全自检） */
    const slash = slashOf(raw);
    if (slash) {
      const done = await handleSlash(c, slash);
      if (done) return done;
    }

    /* 先确认落点与模式：轻聊模式不碰本地工具，0ms 直通；工具模式或派发桌面会话仅命中敏感特征才调一次精检 */
    const st = await ensure();
    if (!st) return answer(T("没跑成：") + (lastNote || T("IM 会话没建起来")));
    const tgt = await resolveTarget(st);
    const willRunAgent = tgt.mode !== "self" || curMode() === "agent";
    if (willRunAgent && needsGuard(raw)) {
      const g = await guardOf(raw);
      if (g && g.verdict === "suspicious") {
        pending.set(sender, { text: raw, forceAgent: false, at: Date.now() });
        return answer(
          T("这条指令看着有风险") +
            (g.reason ? "：" + String(g.reason).slice(0, 120) : "") +
            "\n" +
            T("原文：") +
            clipAnswer(raw) +
            "\n" +
            T("回复「/ok」或「确认」执行，回复「/cancel」或「取消」丢弃。"),
        );
      }
    }
    if (tgt.note) lastNote = tgt.note;
    if (!tgt.st || tgt.mode === "self") {
      if (curMode() === "agent") return runSelfAgent(st, c);
      return runSelfChat(st, c);
    }
    return runDispatch(tgt, c);
  }

  /* ── 面板用的动作 ───────────────────────────────────────────────────── */
  async function setModel(route, model) {
    const st = await ensure();
    if (!st) return { ok: false, error: lastNote || T("这条会话还没建出来") };
    const r = String(route || "").trim();
    const m = String(model || "").trim();
    if (!m) return { ok: false, error: T("没选模型") };
    if (!fitsRoute(r, m)) {
      const list = modelsOf(r);
      return {
        ok: false,
        error:
          T("这只模型不属于当前服务商") +
          "：" +
          m +
          (list.length ? "（" + routeName(r) + " " + T("只有：") + list.join(" / ") + "）" : ""),
      };
    }
    st.provider = r;
    st.model = m;
    const dirty = R("agentMarkSessionDirty");
    if (dirty) {
      try {
        dirty(st.id);
      } catch (_) {}
    }
    const persist = R("persistAgentSession");
    if (persist) {
      try {
        await persist();
      } catch (_) {}
    }
    return { ok: true, provider: r, model: m };
  }

  async function compact() {
    const st = await ensure();
    if (!st) return { ok: false, error: lastNote || T("这条会话还没建出来") };
    if (runningOf(st)) return { ok: false, error: T("正在跑，等这一轮结束再清空") };
    const run = R("agentCompactRun");
    if (!run) return { ok: false, error: T("压缩入口不可用（agentCompactRun 缺失）") };
    const before = (st.compacts || []).length || 0;
    try {
      await withTimeout(run(st), COMPACT_TIMEOUT_MS, "compact");
    } catch (e) {
      if (e && e.__imTimeout) return { ok: false, error: T("压缩超时了（模型没有响应），可以稍后再试") };
      return { ok: false, error: (e && e.message) || String(e) };
    }
    const after = (st.compacts || []).length || 0;
    if (after <= before) return { ok: false, error: T("上下文压缩没有生效（没有可压缩的内容或模型调用失败）") };
    return { ok: true, compacts: after };
  }

  async function clear() {
    const st = await ensure();
    if (!st) return { ok: false, error: lastNote || T("这条会话还没建出来") };
    if (runningOf(st)) return { ok: false, error: T("正在跑，等这一轮结束再清空") };
    st.messages = [];
    st.compacts = [];
    st.foldOpen = {};
    st._imSeenTs = 0;
    lastAnswer = "";
    const dirty = R("agentMarkSessionDirty");
    if (dirty) {
      try {
        dirty(st.id);
      } catch (_) {}
    }
    const persist = R("persistAgentSession");
    if (persist) {
      try {
        await persist();
      } catch (_) {}
    }
    return { ok: true };
  }

  async function open() {
    const st = await ensure();
    if (!st) return { ok: false, error: lastNote || T("这条会话还没建出来") };
    const sel = R("agentSelectSession");
    const view = R("setView");
    try {
      if (sel) sel(st.id);
      if (view) view("agent");
    } catch (e) {
      return { ok: false, error: (e && e.message) || String(e) };
    }
    return { ok: true, sessionId: st.id };
  }

  /* ── 入站接线 ───────────────────────────────────────────────────────── */
  function init() {
    const api = apiOf();
    if (!api.onImIncoming) return;
    api.onImIncoming((payload) => {
      handle(payload).catch((e) => {
        sendAnswer(String((payload && payload.id) || ""), T("没跑成：") + ((e && e.message) || String(e)));
      });
    });
  }

  window.MTNodeImAgent = { ensure, handle, state, setModel, setMode, mode: curMode, compact, clear, open };
  if (typeof document !== "undefined" && document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", init);
  else init();
})();
