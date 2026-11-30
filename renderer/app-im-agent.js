/* ══ IM 会话内核（renderer/app-im-agent.js）══════════════════════════════════
   微信 / QQ 远控的那一条**固定会话**。分工：
     · 主进程 im-bridge.js 只做通道（收发）与播报出口；
     · 手机发来的话由 main.js 的 imAskRenderer 广播成 `im:incoming` 事件，
       本文件接着它：自检 → 派给这条固定会话 → 轮结束把结论经 `im:answer` 交回去；
     · 面板（renderer/app-im-bridge.js）只做「看得见 + 点得到」，判据全在这里。

   为什么必须是**一条固定会话**、而不是每次 new：
     ① 上下文：用户手机上说「接着刚才那个」「把上一条再跑一遍」都靠它；
     ② 自动压缩：长命会话才有必要按阈值先压再发（见 maybeAutoCompact）；
     ③ 会话 id 落进 im-bridge 配置（agent.sessionId），重启后还是同一条。

   为什么要注入「最近播报」：播报是**另一个方向**的流量（桌面上跑完一轮 → 推到手机），
   手机那头接着问「刚才怎么样了」时，本会话其实什么都没看到 —— 不注入就等于失忆。
   播报正文只从审计行取（主进程那份才是真发出去的东西），不在渲染层另记一份。

   边界：不复制 guard 提示词（用 window.MTNodeIm.guard，真源在 app-im-bridge.js）、
   不改 assist 链、不自己发通道消息（回执一律经 im:answer 交给主进程）。 */
(() => {
  const T = (s, v) => {
    try {
      if (typeof I18n !== "undefined" && I18n && typeof I18n.t === "function") return I18n.t(s, v);
    } catch (_) {}
    return String(s);
  };

  const TITLE = "微信 / QQ 播报远控"; /* 固定标题：不参与首轮自动命名（titleLocked） */
  const POLL_MS = 700; /* 等一轮结束时的心跳 */
  const START_GRACE_MS = 4000; /* 派活后这么久还没见到「在跑」或新正文，就当成没跑起来 */
  const MAX_WAIT_MS = 20 * 60 * 1000; /* 单条指令最多等 20 分钟（主进程那头 15 分钟就收手了） */
  const DIGEST_MAX = 10; /* 每轮最多注入多少条播报摘要 */
  const DIGEST_CHARS = 80; /* 每条播报摘要的正文上限 */
  const ANSWER_MAX = 4000; /* 只做安全上限（真发出去时由 im-bridge 的 chunkBody 切条发完，不截断） */
  /* 压缩的超时上限：模型不可用 / 请求挂住时，agentCompactRun 会一直不返回 ——
     真机上就出现过面板永远停在「正在压缩…」、手机那头也被一条压缩卡住。宁可超时给一句人话。 */
  const COMPACT_TIMEOUT_MS = 180000;

  /* 人设：只在这里一处定义（PS 单一真源，登记在 agent-prompts/index.json 的 im.agent.persona） */
  const PERSONA_FALLBACK =
    "【IM 播报与远控会话】你正在通过微信 / QQ 和用户对话：他在手机上看你的回复，也在这里给桌面下发指令。\n" +
    "- 你的回复会原样发到手机：纯文字，不要 Markdown 表格 / 代码围栏 / 标题符号；先给结论，再给必要细节，整段尽量 600 字内。\n" +
    "- 内容确实很长时只给要点，并说明完整内容在桌面哪里（会话标题 / 文件路径）。\n" +
    "- 你可以用桌面的全部工具（查状态、读画布、跑任务、改文件都行）；破坏性操作（删文件、覆盖、发布、给外部发消息）先问一句再执行。\n" +
    "- 本轮若带「最近播报」，那是此前已经推到用户手机上的任务完成播报；用户问「刚才怎么样了」就以它为依据，不要凭空编。\n" +
    "- 手机上的话往往很短、可能有错别字：按意图理解，拿不准就问一句，别猜着干大动作。\n" +
    "- 绝不回显任何密钥 / 凭据 / token。";

  function persona() {
    try {
      if (typeof PS === "function") return PS("im.agent.persona", PERSONA_FALLBACK);
    } catch (_) {}
    return PERSONA_FALLBACK;
  }

  /* ── 小工具 ─────────────────────────────────────────────────────────── */
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  /* 给「可能永远不返回」的那一步套个上限（超时抛一个带标记的错，好回一句人话） */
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
  const has = (fn) => typeof globalThis[fn] === "function" || typeof window[fn] === "function";

  function pickFn(name) {
    try {
      if (typeof window !== "undefined" && typeof window[name] === "function") return window[name];
    } catch (_) {}
    try {
      /* 渲染层是普通 <script>：这些函数多为全局词法绑定（不在 window 上），用 eval 取只会更糟；
         直接引用标识符最稳，但名字不存在时会抛 ReferenceError —— 所以用 typeof 判一次。 */
      if (typeof globalThis !== "undefined" && typeof globalThis[name] === "function") return globalThis[name];
    } catch (_) {}
    return null;
  }

  /* 渲染层的这些函数是脚本级 function 声明（既是全局词法绑定，也在 globalThis 上）。
     统一走这里取，取不到就返回 null —— 内核不因为少一个可选依赖就整段崩掉。 */
  function R(name) {
    const f = pickFn(name);
    if (f) return f;
    try {
      switch (name) {
        case "agentSessionById": return typeof agentSessionById === "function" ? agentSessionById : null;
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

  /* 只归一（压行内空白、保留换行），不做渠道级截断：长答复由 im-bridge 的 chunkBody
     切成几条消息发完 —— 手机上收到的是完整内容，不再是半句话 + …。 */
  function clipAnswer(text) {
    const t = String(text == null ? "" : text)
      .replace(/\r\n?/g, "\n")
      .replace(/[ \t\f\v]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    return t.length > ANSWER_MAX ? t.slice(0, ANSWER_MAX - 1) + "…" : t;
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

  /* 模型是否属于这条路由：优先用仓库里的唯一判据 agentModelFitsRoute；它不在时按路由清单自己比一次
     （清单为空 = 不设限，与那个函数同口径）—— 这条兜底防的正是 deepseek-v4.1-flash 这类「清单里没有」的 id。 */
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

  /* 默认模型：先问「设置 · 默认模型」那唯一解析入口；它说不可用（本机没这只 / 服务商停用）时
     退到第一条可用路由的首只，并把原因记下来（面板与回执都要能读到这句人话）。 */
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

  /* 工作目录：数据目录下的 im-agent（会话自己的地盘，别把手机来的活丢进用户项目里） */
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
  let knownSid = ""; /* 已知的固定会话 id（ensure 成功一次就记住，省一次 IPC） */
  let lastAnswer = ""; /* 最近一条交给主进程的答复（面板「最近一轮」用） */
  let lastNote = ""; /* 建会话 / 派活过程中的一句人话（失败原因等） */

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
    const f = R("sessionIsRunning");
    if (!f || !st) return false;
    try {
      return !!f(st);
    } catch (_) {
      return false;
    }
  }

  function lastTextOf(st) {
    const f = R("lastAssistantText");
    if (!f || !st) return "";
    try {
      return String(f(st) || "");
    } catch (_) {
      return "";
    }
  }

  function assistantCount(st) {
    const msgs = (st && Array.isArray(st.messages) && st.messages) || [];
    let n = 0;
    for (const m of msgs) if (m && m.role === "assistant") n++;
    return n;
  }

  function state() {
    const sid = curSid();
    const st = sessionOf(sid);
    /* 上下文用量：会话正文字符数 ÷ 2（COMPACT_CHARS_PER_TOKEN）≈ token；
       与自动压缩用同一个估算口径，面板上显示的数就是「按什么触发压缩」的那个数。 */
    const chars = st ? charsOf(st) : 0;
    return {
      ok: !!st,
      sessionId: sid,
      running: runningOf(st),
      lastText: String(lastAnswer || lastTextOf(st) || ""),
      title: String((st && st.title) || (st ? TITLE : "")),
      provider: String((st && st.provider) || ""),
      model: String((st && st.model) || ""),
      tokens: Math.round(chars / CHARS_PER_TOKEN),
      tokenLimit: compactTriggerTokens(),
      note: lastNote,
    };
  }

  /* ── 建会话（幂等） ─────────────────────────────────────────────────── */
  let ensuring = null;

  async function readStatusSid() {
    const api = apiOf();
    if (!api.imStatus) return "";
    try {
      const st = await api.imStatus();
      const sid = String((st && st.agent && st.agent.sessionId) || "").trim();
      if (sid) {
        try {
          if (typeof S !== "undefined" && S) S._imAgentSid = sid;
        } catch (_) {}
      }
      return sid;
    } catch (_) {
      return "";
    }
  }

  /* 思考强度：IM 会话默认低思考。只补「空档」—— 用户显式选过的档一律不动。 */
  function ensureEffort(st) {
    if (!st) return st;
    if (String(st.effort == null ? "" : st.effort).trim()) return st;
    return setLowEffort(st);
  }

  /* 新建的 IM 会话强制低思考：newAgentSession() 会把「设置 · 默认模型」里的思考强度
     种进来（实测是 high），所以「只补空档」对新建会话永远不生效 —— 真机上量到的就是
     effort=high。这里显式覆盖一次；已有会话不动（用户自己选过的档不该被悄悄改）。 */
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
      st.titleLocked = true; /* 不让首轮自动命名覆盖成「帮我看看…」 */
      st.imAgent = true;
      st.canvasFree = false;
      setLowEffort(st); /* 低思考：手机上一句话的活，不问深层推理（newAgentSession 会种默认档，这里覆盖） */
      if (seed.provider) st.provider = seed.provider;
      if (seed.model) st.model = seed.model;
      if (seed.note) lastNote = seed.note;
      /* 工作目录固定到数据目录下的 im-agent（失败不影响会话本身） */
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

  /* ── 播报摘要（让本会话知道「此前推过什么」） ───────────────────────── */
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
    /* 「第一次注入」的判据 = 这条会话还没记过播报水位（不是「有没有 assistant 消息」：
       一轮只有工具调用时也可能没有 assistant 正文，那种情况不该把旧播报当新的再灌一遍） */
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

  /* ── 自动压缩（长命会话的安全阀） ───────────────────────────────────── */
  /* 触发线 = 全局压缩策略那一档的 token 触发线（主进程真源 dsh-compact-policy.js 的
     TRIGGER_TOKENS，渲染层 require 不到它，这里按同一组数留一份；两边不一致时以主进程
     那份为准 —— 它到点会自己压，这里只是「IM 会话跨轮先压一次」的兜底）。
     ×2 = 1 token ≈ 2 字符（COMPACT_CHARS_PER_TOKEN），再 ×2 留出余量。 */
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
    if (!cp || cp.enabled === false) return 0; /* 关了压缩就别自作主张 */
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
    const before = ((st.compacts || []).length || 0);
    try {
      await withTimeout(run(st), COMPACT_TIMEOUT_MS, "compact");
    } catch (e) {
      if (e && e.__imTimeout) return { ok: false, error: T("压缩超时了（模型没有响应），可以稍后再试") };
      return { ok: false, error: (e && e.message) || String(e) };
    }
    const after = ((st.compacts || []).length || 0);
    return after > before ? { ok: true } : { ok: false, error: T("上下文压缩没有生效（没有可压缩的内容或模型调用失败）") };
  }

  /* ── 派活 ───────────────────────────────────────────────────────────── */
  function turnBody(st, text, digest) {
    const parts = [persona()];
    if (digest) parts.push(digest);
    parts.push(T("【用户从手机发来】") + "\n" + String(text || "").trim());
    /* 会话上挂着清单外的模型（老档 / 手改）：如实提醒，不偷偷换 */
    const model = String((st && st.model) || "");
    if (model && !fitsRoute(String((st && st.provider) || ""), model))
      parts.push(T("（提醒：这条会话挂着的模型不在当前服务商清单里，必要时请用户回面板换一只）"));
    return parts.join("\n\n");
  }

  async function waitTurn(st, baseCount) {
    const t0 = Date.now();
    let started = runningOf(st);
    await sleep(Math.min(START_GRACE_MS, POLL_MS * 3));
    while (Date.now() - t0 < MAX_WAIT_MS) {
      const running = runningOf(st);
      if (running) started = true;
      const grew = assistantCount(st) > baseCount;
      if (!running) {
        if (grew) return lastTextOf(st);
        if (!started && Date.now() - t0 >= START_GRACE_MS) return ""; /* 根本没跑起来 */
        if (started) return lastTextOf(st) || ""; /* 跑完了但没有正文 */
      }
      await sleep(POLL_MS);
    }
    return "";
  }

  async function runTurn(cmd) {
    const id = String(cmd.id || "");
    const text = String(cmd.text || "").trim();
    const answer = (t) => sendAnswer(id, t);
    const st = await ensure();
    if (!st) return answer(T("没跑成：") + (lastNote || T("IM 会话没建起来")));
    if (!text) return answer(T("这一条是空的，没有执行。"));

    /* 一切输入都当插话，不排队：agentSteerNow 忙时塞进本轮下一步、空闲时自己回落成普通发送 */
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
    const body = turnBody(st, text, digest);
    try {
      if (steerNow) await steerNow(st, body);
      else await send(body, { sessionId: st.id });
    } catch (e) {
      return answer(T("没跑成：") + ((e && e.message) || String(e)));
    }

    const out = await waitTurn(st, baseCount);
    if (out) return answer(out);
    /* 没有新正文：先回本轮最后一条 assistant 正文，确实没有才回这句人话 */
    const last = lastTextOf(st);
    if (last) return answer(last);
    return answer(
      T("这一轮没有拿到文字答复（可能没跑起来，或者只有工具调用）：可以打开桌面上的「{title}」看现场。", {
        title: TITLE,
      }),
    );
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

  /* ── 指令自检 / 确认卡 ─────────────────────────────────────────────── */
  const pending = new Map(); /* sender → { text, at }（等「确认」） */

  async function guardOf(text) {
    try {
      const g = window.MTNodeIm;
      if (g && typeof g.guard === "function") return (await g.guard(text)) || { verdict: "ok" };
    } catch (_) {}
    return { verdict: "ok", reason: "" };
  }

  /* ── /指令 ─────────────────────────────────────────────────────────── */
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

  async function handleSlash(cmd, s) {
    const id = String(cmd.id || "");
    const sender = String(cmd.sender || "");
    const answer = (t) => sendAnswer(id, t);
    if (/^(清空|clear|cls)$/.test(s.name)) {
      const r = await clear();
      return answer(r.ok ? T("已清空") : T("清空没成功：") + String(r.error || T("没拿到原因")));
    }
    if (/^(压缩|compact)$/.test(s.name)) {
      const r = await compact();
      return answer(r.ok ? T("已压缩") : T("压缩没成功：") + String(r.error || T("没拿到原因")));
    }
    if (/^(模型|model)$/.test(s.name)) {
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
      /* 带路由就按 route::model，否则在当前路由里找（找不到再跨路由找唯一命中） */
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
    if (/^(播报|mute|push)$/.test(s.name)) {
      const on = /^(开|开启|on|true|1)$/i.test(String(s.arg || ""));
      const off = /^(停|关|关闭|off|false|0)$/i.test(String(s.arg || ""));
      if (!on && !off) return answer(T("用法：/播报 开 或 /播报 停"));
      const api = apiOf();
      try {
        if (api.imConfig) await api.imConfig({ muted: off });
      } catch (e) {
        return answer(T("没设成：") + ((e && e.message) || String(e)));
      }
      return answer(off ? T("播报已暂停") : T("播报已恢复"));
    }
    if (/^(重发|resend)$/.test(s.name)) {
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
    if (/^(确认|ok|yes)$/.test(s.name)) {
      const p = pending.get(sender);
      pending.delete(sender);
      if (!p) return answer(T("没有等你确认的指令"));
      return runTurn(Object.assign({}, cmd, { text: p.text }));
    }
    if (/^(取消|cancel)$/.test(s.name)) {
      pending.delete(sender);
      return answer(T("已取消，这条指令没有执行。"));
    }
    return null; /* 不认识的 /xxx 交给模型当普通指令理解 */
  }

  async function handle(cmd) {
    const c = cmd && typeof cmd === "object" ? cmd : {};
    const raw = String(c.text || "").trim();
    const sender = String(c.sender || "");
    const answer = (t) => sendAnswer(String(c.id || ""), t);
    if (!raw) return answer(T("这一条是空的，没有执行。"));

    /* 纯中文「确认 / 取消」也当确认卡回复（手机上打斜杠不方便） */
    const pend = pending.get(sender);
    if (pend && /^(确认|确定|执行|yes|y)$/i.test(raw)) {
      pending.delete(sender);
      return runTurn(Object.assign({}, c, { text: pend.text }));
    }
    if (pend && /^(取消|不用|算了|no|n)$/i.test(raw)) {
      pending.delete(sender);
      return answer(T("已取消，这条指令没有执行。"));
    }
    if (pend) pending.delete(sender);

    const slash = slashOf(raw);
    if (slash) {
      const done = await handleSlash(c, slash);
      if (done) return done;
    }

    /* 自检：像不像误发 / 高危 —— 可疑就回确认卡（白名单那一层在 im-bridge，不在这里） */
    const g = await guardOf(raw);
    if (g && g.verdict === "suspicious") {
      pending.set(sender, { text: raw, at: Date.now() });
      return answer(
        T("这条指令看着有风险") +
          (g.reason ? "：" + String(g.reason).slice(0, 120) : "") +
          "\n" +
          T("原文：") +
          clipAnswer(raw) +
          "\n" +
          T("回复「确认」执行，回复「取消」丢弃。"),
      );
    }
    return runTurn(c);
  }

  /* ── 面板用的三个动作 ───────────────────────────────────────────────── */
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
    const before = ((st.compacts || []).length || 0);
    try {
      await withTimeout(run(st), COMPACT_TIMEOUT_MS, "compact");
    } catch (e) {
      if (e && e.__imTimeout) return { ok: false, error: T("压缩超时了（模型没有响应），可以稍后再试") };
      return { ok: false, error: (e && e.message) || String(e) };
    }
    const after = ((st.compacts || []).length || 0);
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

  window.MTNodeImAgent = { ensure, handle, state, setModel, compact, clear, open };
  if (typeof document !== "undefined" && document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", init);
  else init();
})();
