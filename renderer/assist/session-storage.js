/* renderer/assist/session-storage.js — 自 renderer/app-assist.js 拆分 */
/* ── 会话正文的懒加载（本次需求 · 用户已确认口径） */
const AGENT_BODY_BATCH = 4; /* 后台批量读的每次请求条数：一份 5 MB 的会话解析要几十毫秒，
                               4 条一批 + 让出一帧，界面不会因为加载会话而卡顿 */
S._sessionBodyWait = S._sessionBodyWait instanceof Map ? S._sessionBodyWait : new Map();
/* 「占位名」判据：空串 / 「新会话」/「New session」都只是占位，用户在左栏看见的真名不长这样。
   与 agent-sessions-store.js 的 PLACEHOLDER_TITLES 同口径（主进程那份决定对账时谁更权威，
   渲染层这份决定读回正文时护不护内存里的名字，两边不一致就会出现「一边认、一边盖」。） */
function sessionTitleIsPlaceholder(t) {
  const s = String(t == null ? "" : t).trim();
  if (!s) return true;
  if (s === "新会话" || s === "New session") return true;
  try {
    if (s === I18n.t("新会话")) return true;
  } catch (_) {}
  return false;
}
/* ── 简报按轮存档（任务 4/8：简报随会话落盘，每轮一份，重启仍在） */
const ROUND_BRIEF_MAX = 24; /* 存档最多留最近 24 轮（键是毫秒时间戳，多的从最旧那头丢） */
const ROUND_BRIEF_ITEM_CAP = 12; /* 单轮要点条数上限 */
const ROUND_BRIEF_TEXT_CAP = 400; /* 单条要点正文上限（简报一条本来就只有一两句） */
/* ── 这一窗里「已经给用户看过的那一版简报」（id → { 该轮存档键 → 简报 }） */
S._roundBriefSeen = S._roundBriefSeen instanceof Map ? S._roundBriefSeen : new Map();
function agentRoundBriefSeenMap(id) {
  const k = String(id || "");
  let m = S._roundBriefSeen.get(k);
  if (!(m instanceof Map)) {
    m = new Map();
    S._roundBriefSeen.set(k, m);
  }
  return m;
}
/* 记一版（key = 该轮末助手消息的时间戳，与存档同一个键）。空键不记：记错了会把别的轮盖掉。 */
function agentRoundBriefRemember(id, key, b) {
  const k = String(key || "");
  if (!id || !k || !b) return;
  const m = agentRoundBriefSeenMap(id);
  m.delete(k);
  m.set(k, b); /* 重新插入 = 记成最新一档，淘汰时先丢最旧的 */
  while (m.size > ROUND_BRIEF_MAX) {
    const first = m.keys().next();
    if (first.done) break;
    m.delete(first.value);
  }
}
function agentRoundBriefSeenTry(id, key) {
  const k = String(key || "");
  if (!id || !k) return null;
  const m = S._roundBriefSeen.get(String(id));
  return m instanceof Map ? m.get(k) || null : null;
}
S._roundBriefKey = S._roundBriefKey instanceof Map ? S._roundBriefKey : new Map();
/* id → Set<存档键>：已经写进会话文件的那几轮（同一个键只写一次，见 agentRoundBriefSavedOf） */
S._roundBriefSaved = S._roundBriefSaved instanceof Map ? S._roundBriefSaved : new Map();
/* 这一轮的存档键 = 本轮末助手消息的 at。必须在**轮末那一刻**取下来存进 S._roundBriefKey：
   定稿版最长要等一次模型调用（20s），这期间用户可能已经发了下一句，messages 末尾就不再是
   这一轮的答复了 —— 等到定稿落地再去翻 messages 就会记错轮。 */
function agentRoundBriefKeyOf(st) {
  const msgs = st && Array.isArray(st.messages) ? st.messages : [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (!m || m.role !== "assistant") continue;
    const at = Number(m.at) || 0;
    if (at) return String(at);
  }
  return "";
}
/* 只留最近 ROUND_BRIEF_MAX 轮（返回**新对象**：写盘那一份与内存那一份各自独立，别互相带改） */
function agentRoundBriefsTrim(v) {
  const src = v && typeof v === "object" ? v : null;
  if (!src) return {};
  const out = {};
  const keys = Object.keys(src).sort((a, b) => (Number(b) || 0) - (Number(a) || 0));
  for (const k of keys.slice(0, ROUND_BRIEF_MAX)) {
    const r = src[k];
    if (r && typeof r === "object") out[k] = r;
  }
  return out;
}
/* 盘上那份与内存那份合并（读回正文时用）：同键以**内存**为准（本窗口刚落的那一份比盘上新），
   盘上独有的轮次补进来 —— 重启后把它们读回内存就是靠这一步。 */
function agentRoundBriefsMerge(disk, mem) {
  const out = Object.assign({}, disk && typeof disk === "object" ? disk : {});
  const m = mem && typeof mem === "object" ? mem : null;
  if (m) for (const k of Object.keys(m)) out[k] = m[k];
  return agentRoundBriefsTrim(out);
}
/* 调度器那一份 state() → 存档里的一条记录。形状归一与卡片同源（agentBriefNormShape），
   再按上面三个上限夹一次 —— 存档是要跟着会话文件一直留着的，不能把整份简报原样塞进去。 */
function agentRoundBriefRecordOf(x) {
  const n =
    typeof agentBriefNormShape === "function"
      ? agentBriefNormShape({ summary: x && x.summary, items: x && x.items, stale: x && x.stale })
      : null;
  if (!n) return null;
  const items = [];
  for (const it of n.items.slice(0, ROUND_BRIEF_ITEM_CAP)) {
    items.push({
      text: String(it.text || "").slice(0, ROUND_BRIEF_TEXT_CAP),
      stepIds: Array.isArray(it.stepIds) ? it.stepIds.slice(0, 12).map((v) => String(v)) : [],
      status: String(it.status || ""),
    });
  }
  return {
    at: Number((x && x.at) || 0) || Date.now(),
    summary: String(n.summary || "").slice(0, ROUND_BRIEF_TEXT_CAP * 2),
    items: items,
    stale: !!n.stale,
  };
}
/* 定稿版落地 → 写一次存档（唯一写入口，调用点 = 简报画笔那一支，见 agentBriefPainterBind）。 */
function agentRoundBriefPersist(sid, x, keyOverride) {
  const id = String(sid || "");
  if (!id || !x || x.final !== true) return false; /* ① 只认定稿版（回填那一份也标 final） */
  const rec = agentRoundBriefRecordOf(x);
  if (!rec) return false;
  const st = typeof agentSessionById === "function" ? agentSessionById(id) : null;
  if (!st) return false;
  const key =
    String(keyOverride || "") ||
    (S._roundBriefKey.get(id) || "") ||
    agentRoundBriefKeyOf(st) ||
    String(Number(x.at) || 0);
  if (!key) return false;
  /* ② 一轮（键）只写一次：paint 会来好几帧，回填也会反复读到同一份补好的结论。
     按 **id → 已写过的键集合** 记账（T4 的定稿与 T5 的回填共用这一份账，互不覆盖）。 */
  const done = agentRoundBriefSavedOf(id);
  if (done.has(key)) return true;
  done.add(key);
  const prev = st.roundBriefs && typeof st.roundBriefs === "object" ? st.roundBriefs : {};
  const next = Object.assign({}, prev);
  next[key] = rec;
  st.roundBriefs = agentRoundBriefsTrim(next);
  /* ③ 主进程字段级通道。没有通道（老宿主）→ 只留内存，下一次整份落盘带上 */
  const api = window.api && window.api.sessionPatch;
  if (!api) {
    try {
      agentMarkSessionDirty(id);
    } catch (_) {}
    return true;
  }
  return Promise.resolve(api({ id: id, patch: { roundBriefs: st.roundBriefs } })).then(
    (r) => {
      if (r && r.ok !== false) return true;
      /* 失败 / 盘上还没有这份文件：降级为「本次内存可见」，如实记一行，不打扰用户 */
      try {
        console.error(
          "[brief] 本轮简报没能写进会话文件（已保留在内存里）: " +
            id +
            " " +
            String((r && r.error) || ""),
        );
      } catch (_) {}
      try {
        agentMarkSessionDirty(id); /* 下一次整份落盘会把这个键一起带上 */
      } catch (_) {}
      done.delete(key); /* 没写进盘：下一次整份落盘 / 再试时还可以重来 */
      return false;
    },
    (e) => {
      try {
        console.error("[brief] 本轮简报写盘异常（已保留在内存里）: " + id, e);
      } catch (_) {}
      try {
        agentMarkSessionDirty(id);
      } catch (_) {}
      done.delete(key);
      return false;
    },
  );
}
/* 某一会话「已写过的存档键」那份账（id → Set<key>）。老值是单个字符串（T4 早期的形状）
   一并收编成集合，免得换版那一刻把同一个键写第二遍。 */
function agentRoundBriefSavedOf(id) {
  const k = String(id || "");
  let set = S._roundBriefSaved.get(k);
  if (typeof set === "string") set = new Set(set ? [set] : []);
  if (!(set instanceof Set)) set = new Set();
  S._roundBriefSaved.set(k, set);
  return set;
}
/* 回填的结果写回存档（任务 5/8 ③：与 T4 同一条通道 —— 同一个 session:patch、同一个键位）。
   调度器补好的那几轮由这里按 key 显式写：写过的键记在同一份账上，所以这一句每帧跑
   也只会写「刚补成的那几条」；补败 / 排着的不写（没有内容可写）。 */
function agentRoundBriefFlushBackfill(sid, x) {
  const bf = x && x.backfill;
  if (!bf || typeof bf !== "object") return 0;
  let n = 0;
  for (const key of Object.keys(bf)) {
    const e = bf[key];
    if (!e || e.phase !== "ok" || !e.hasBrief) continue;
    const r = agentRoundBriefPersist(
      sid,
      {
        at: Number(e.at) || 0,
        summary: String(e.summary || ""),
        items: Array.isArray(e.items) ? e.items : [],
        stale: !!e.stale,
        final: true, /* 回填的那一份就是这一轮的定稿：走同一个写入口、同一套上限 */
      },
      key,
    );
    if (r !== false) n++;
  }
  return n;
}
/* 读回一条会话的正文并原地合并（保留数组里的对象引用：别处的 st 变量不会失效）。
   返回 true = 现在可以读 messages 了。 */
async function agentEnsureSessionBody(st) {
  if (!st || !st.id) return false;
  if (st._lcLoaded) return true;
  const api = window.api && window.api.sessionBody;
  if (!api) return false; /* 老壳：没有会话通道，正文只能按空处理 */
  if (st._lcMissing) {
    st._lcLoaded = true; /* 主进程说盘上没有这一份（损坏 / 手删）：按空会话继续，不反复问 */
    return true;
  }
  const id = String(st.id);
  if (S._sessionBodyWait.has(id)) {
    await S._sessionBodyWait.get(id);
    return !!st._lcLoaded;
  }
  const p = (async () => {
    let res = null;
    try {
      res = await api([id]);
    } catch (_) {
      res = null;
    }
    const got = res && Array.isArray(res.sessions) ? res.sessions.find((x) => x && x.id === id) : null;
    if (got) {
      /* 原地合并：索引里的元数据 + 正文（正文优先，索引那份只是同一份数据的旧快照） */
      /* 标题是例外（真机 bug：重启后标题又被改回「新会话」）：用户亲口改过的名字 */
      const keepTitle = String(st.title || "");
      const keepTitleLocked = !!st.titleLocked;
      const keepTitleAuto = !!st.titleAuto;
      /* 同一类「盘上那份是旧快照」的还有三位（任务 4/8 ②：上一轮真机自验发现「重启后 */
      const keepBrief = !!st.brief;
      const keepBriefTab = String(st.briefTab || "");
      /* 纯净模式那两位同理（同一个根因：点一下只落索引，盘上正文基线还停在旧值）：
         pure 与「语义已迁移」标记都以内存为准，否则读回正文就把开关自己按回去。 */
      const keepPure = !!st.pure;
      const keepPureV2 = !!st.pureV2;
      const keepRoundBriefs =
        st.roundBriefs && typeof st.roundBriefs === "object" ? st.roundBriefs : null;
      Object.assign(st, got);
      if (!!st.brief !== keepBrief) st.brief = keepBrief;
      if (String(st.briefTab || "") !== keepBriefTab) st.briefTab = keepBriefTab;
      st.pure = keepPure;
      st.pureV2 = keepPureV2;
      if (keepRoundBriefs) st.roundBriefs = agentRoundBriefsMerge(st.roundBriefs, keepRoundBriefs);
      else if (st.roundBriefs) st.roundBriefs = agentRoundBriefsTrim(st.roundBriefs);
      /* 保留条件两条，任一成立就不许盘上那份盖回去： */
      const diskTitle = String(st.title || "");
      if (keepTitle && diskTitle !== keepTitle) {
        const staleDisk =
          keepTitleLocked ||
          (!sessionTitleIsPlaceholder(keepTitle) &&
            (sessionTitleIsPlaceholder(diskTitle) || (keepTitleAuto && !st.titleAuto)));
        if (staleDisk) {
          st.title = keepTitle;
          st.titleAuto = keepTitleAuto;
          st.titleLocked = keepTitleLocked;
          try {
            Promise.resolve(agentPersistSessionTitle(st)).catch(() => {});
          } catch (_) {}
        }
      }
      /* 工作目录体检刚修正过的值按它重放：盘上那份（或这次飞行中已经发出去的旧响应）
         里的旧路径不许把修正值盖回去 —— 否则「修好了盘、下次读回正文又变回旧路径」。 */
      const fixedWs =
        S._wsFixed instanceof Map ? S._wsFixed.get(String(id)) : undefined;
      if (fixedWs !== undefined && String(st.workspace || "") !== String(fixedWs)) {
        st.workspace = String(fixedWs);
        agentMarkSessionDirty(String(id));
      }
      st._lcLoaded = true;
      /* 台账自愈（真机 bug · 重启后下方 token 统计丢失）：老存档 / 被那条丢账链抹过的会话 */
      if (
        !st.tokenReport &&
        typeof tokReportRebuild === "function" &&
        !(typeof sessionIsRunning === "function" && sessionIsRunning(st)) &&
        !(st._tokLive && Object.keys(st._tokLive).length)
      ) {
        try {
          /* 不强制落盘：这份账能从消息原样重建，下一次自然保存会把 meta 里的它带回索引 */
          tokReportRebuild(st);
        } catch (_) {}
      }
      /* 盘上已知条数 = 刚读回来的 messages 条数：增量落盘的起点（之后只送新增 / 尾部增长） */
      agentSessionDiskLenSet(id, Array.isArray(st.messages) ? st.messages.length : 0);
    } else {
      /* 读不到（坏档已改名留痕 / 文件不在）：标 missing，按空会话继续并留一条日志口径 */
      st._lcLoaded = true;
      st._lcMissing = true;
      st.messages = Array.isArray(st.messages) ? st.messages : [];
    }
    if (typeof planHydrateSession === "function") planHydrateSession(st);
    if (typeof devContractHydrateSession === "function") devContractHydrateSession(st);
    return !!st._lcLoaded;
  })();
  S._sessionBodyWait.set(id, p);
  try {
    await p;
  } finally {
    S._sessionBodyWait.delete(id);
  }
  return !!st._lcLoaded;
}
/* 把全部会话正文读回来（全局搜索要遍历所有会话的 messages）、到位后按批让出一帧。 */
async function agentEnsureAllSessionBodies() {
  const pending = agentSessions().filter((s) => s && s.id && !s._lcLoaded && !s._lcMissing);
  for (let i = 0; i < pending.length; i += AGENT_BODY_BATCH) {
    const batch = pending.slice(i, i + AGENT_BODY_BATCH);
    await Promise.all(batch.map((s) => agentEnsureSessionBody(s)));
    await new Promise((r) => setTimeout(r, 0)); /* 让出一帧：4 份会话的 parse 分批摊开 */
  }
  return pending.length;
}
/* 后台空闲补读（用户已确认口径：「用到才读」+「批量读齐」两条都保留）—— */
function agentBodyWorkBusy() {
  try {
    if (document.hidden) return true;
    if (S._agentRenderedSessionId && typeof sessionIsRunning === "function") {
      const cur = (Array.isArray(S.agentSessions) ? S.agentSessions : []).find(
        (s) => s && s.id === S._agentRenderedSessionId,
      );
      if (cur && sessionIsRunning(cur)) return true;
    }
    if (Array.isArray(S.agentSessions) && S.agentSessions.some((s) => s && s.running)) return true;
  } catch (_) {}
  return false;
}
async function agentBackfillSessionBodies() {
  if (S._bodyBackfillRunning) return 0;
  S._bodyBackfillRunning = true;
  let done = 0;
  try {
    for (;;) {
      const pending = (Array.isArray(S.agentSessions) ? S.agentSessions : []).filter(
        (s) => s && s.id && !s._lcLoaded && !s._lcMissing,
      );
      if (!pending.length) break;
      if (agentBodyWorkBusy()) break; /* 忙就收手：下一次可见性变化 / 空闲再补 */
      const batch = pending.slice(0, AGENT_BODY_BATCH);
      await Promise.all(batch.map((s) => agentEnsureSessionBody(s)));
      done += batch.length;
      await new Promise((r) => setTimeout(r, 16)); /* 让出一帧：别把 parse 堆成一坨 */
    }
  } catch (_) {
  } finally {
    S._bodyBackfillRunning = false;
  }
  return done;
}
/* 开机后挂一次：空闲时补读 + 回到前台时接着补。幂等（S._bodyBackfillWired）。 */
function agentWireBodyBackfill() {
  if (S._bodyBackfillWired) return;
  S._bodyBackfillWired = true;
  const kick = () => {
    Promise.resolve(agentBackfillSessionBodies()).catch(() => {});
  };
  try {
    const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 800));
    idle(() => setTimeout(kick, 600));
  } catch (_) {
    setTimeout(kick, 1500);
  }
  try {
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) setTimeout(kick, 1200);
    });
  } catch (_) {}
}
/* 「眼前这条会话」的正文就位（渲染 / 切换 / 发送都先过它）：到位后重画一帧。
   注意这里**不能**走 agentSessionState()（它会新建会话 / 动 activeId），
   只按 id 查表 —— 本函数是从 agentSessions() 的入口钩子调进来的，必须无副作用。 */
function agentEnsureViewSessionBody() {
  /* S.agentSessions 在本文件里既是数据（数组）又有一个同名函数 agentSessions()；
     冒烟沙箱可能只摆了数据、没摆函数，所以这里一律先判数组再动它（不许 assume 函数存在） */
  const list = Array.isArray(S.agentSessions) ? S.agentSessions : [];
  const st = list.find((x) => x && x.id === S.agentActiveId);
  if (!st || !st.id || st._lcLoaded || st._lcMissing) return false;
  if (!(window.api && window.api.sessionBody)) return false; /* 没有会话通道（老壳 / 冒烟）→ 不折腾 */
  agentEnsureSessionBody(st).then(() => {
    if (typeof renderAgentSession === "function") renderAgentSession();
  });
  return false;
}

function activeAgentId() {
  const list = agentSessions();
  if (!list.some((s) => s.id === S.agentActiveId)) {
    S.agentActiveId = list.length ? list[0].id : "";
  }
  return S.agentActiveId;
}

/* ── 会话视图「本页显示哪条会话」（显示覆盖） */
let AGENT_VIEW_OVERRIDE = null; /* null = 没有覆盖；"" 或 会话 id = 覆盖值 */
let AGENT_VIEW_BLANK = null; /* 覆盖态下的占位空会话（只在内存里：不注册、不落盘） */
function agentViewOverrideOn() {
  return AGENT_VIEW_OVERRIDE !== null;
}
function agentViewOverrideId() {
  return AGENT_VIEW_OVERRIDE === null ? "" : String(AGENT_VIEW_OVERRIDE || "");
}
/* 开启 / 切换覆盖（id 为空 = 本页还没有会话：渲染成空，不回落） */
function agentViewOverrideSet(id) {
  const next = String(id || "");
  if (AGENT_VIEW_OVERRIDE === next) return;
  AGENT_VIEW_OVERRIDE = next;
  /* 换页 / 换会话 = 新的空态：上一只占位里被改过的选项不再沿用 */
  AGENT_VIEW_BLANK = null;
}
/* 撤掉覆盖：回到会话页自己的选中项（离开开发页时调用，调用方随后重绘一次） */
function agentViewOverrideClear() {
  if (AGENT_VIEW_OVERRIDE === null) return;
  AGENT_VIEW_OVERRIDE = null;
  AGENT_VIEW_BLANK = null;
}
/* 覆盖态下的占位空会话：没有消息 / 没有计划 / 没有待办 / 没有队列，一切渲染都是空 */
/* 占位空会话的 id：非法会话 id，写路径一律点名真实 id，永不落到它身上。
   另外两处按它认人：agentDraftKeyNow（首轮态那只输入框的草稿归谁）与
   renderAgentSession 的草稿存取（见下面的「消息栏草稿」段）。 */
const AGENT_VIEW_BLANK_ID = "\u0000agent-view-blank";
function agentViewBlankSt() {
  if (AGENT_VIEW_BLANK) return AGENT_VIEW_BLANK;
  AGENT_VIEW_BLANK = {
    id: AGENT_VIEW_BLANK_ID,
    title: I18n.t("新会话"),
    workspace: "",
    canvasWfId: "",
    preset: AGENT_PRESET_DEFAULT,
    provider: "deepseek-official",
    model: "",
    effort: "high",
    /* 纯净模式与真会话的播种值一致（新会话默认关，见 newAgentSession）：占位空会话也照这个
       显示，免得「首轮态 chip 显示关、发出第一条就变开」。 */
    pure: false,
    /* 新会话 / 空壳都在迁移之后：打标，pure 此后只由用户自己点（见 agentSessions 的迁移） */
    pureV2: true,
    /* 「先拷问需求」同理（新会话默认关）：占位会话的「模式」菜单必须与首轮真跑的档一致。 */
    grill: false,
    /* 「简报模式」同理：按「之后新建会话的默认」显示（见 briefDefaultOn） */
    brief: briefDefaultOn(),
    briefTab: "",
    messages: [],
    archived: false,
    updatedAt: Date.now(),
  };
  return AGENT_VIEW_BLANK;
}
/* 应用开发页首轮态（还没有该应用的会话）的「工作区」写入点（本轮需求 · 需求三）： */
function agentViewBlankWorkspaceSet(dir) {
  /* 注意：这里写的是**占位空会话**（id = "\0agent-view-blank"，非法会话 id，盘上没有它），
     所以故意不走 agentSetSessionWorkspace —— 那条入口会标脏 + 走 session:patch，
     对着一个不存在的会话白写一次盘。真会话的写入一律走统一入口。 */
  const st = agentViewBlankSt();
  const p = String(dir || "").trim();
  if (p) {
    st.workspace = p;
    st._appDirWorkspace = true;
  } else {
    st.workspace = "";
    delete st._appDirWorkspace;
  }
  return st.workspace;
}
/* ── 会话工作目录的唯一写入口（本次需求 · 现场根因） */
S._wsFixed = S._wsFixed instanceof Map ? S._wsFixed : new Map();
function agentSetSessionWorkspace(st, v, opts) {
  opts = opts || {};
  const id = st && st.id ? String(st.id) : "";
  if (!id) return Promise.resolve(false);
  const val = String(v == null ? "" : v).trim();
  if (String(st.workspace || "").trim() === val) return Promise.resolve(false);
  st.workspace = val;
  /* 用户手动换目录 = 旧的那份失效标记作废（下一次体检再重新判） */
  st._wsInvalid = false;
  S._wsFixed.set(id, val);
  agentMarkSessionDirty(id);
  const run = async () => {
    const api = window.api && window.api.sessionPatch;
    if (api) {
      try {
        /* 盘上还没有这份文件（全新会话）→ 主进程回 missing：不是错误，紧接着的
           session:save 会把整份正文写下去 */
        await api({ id: id, patch: { workspace: val } });
      } catch (_) {}
      return true;
    }
    /* 老宿主兜底：会话文件只能整份重写，先把正文读回来（读回时按 _wsFixed 重放修正值） */
    try {
      if (typeof agentEnsureSessionBody === "function") await agentEnsureSessionBody(st);
    } catch (_) {}
    st.workspace = val;
    try {
      await agentFlushSessionSave();
    } catch (_) {}
    return true;
  };
  return Promise.resolve(run()).catch(() => false);
}
/* ── 标题落盘的兜底同步（真机 bug：改好的名字重启后又变回「新会话」） */
S._titleSynced = S._titleSynced instanceof Map ? S._titleSynced : new Map();
function agentTitleSigOf(s) {
  return [
    String((s && s.title) || "").trim(),
    !!(s && s.titleAuto),
    !!(s && s.titleLocked),
  ].join("\u0001");
}
function agentSyncSessionTitleToFile(s) {
  const id = String((s && s.id) || "");
  if (!id) return Promise.resolve(false);
  const title = String(s.title || "").trim();
  /* 空标题不写：宁可保留盘上旧的，也不把名字抹成「新会话」 */
  if (!title) return Promise.resolve(false);
  const sig = agentTitleSigOf(s);
  if (S._titleSynced.get(id) === sig) return Promise.resolve(true);
  const api = window.api && window.api.sessionPatch;
  if (!api) return Promise.resolve(false);
  return Promise.resolve(
    api({
      id: id,
      patch: { title: title, titleAuto: !!s.titleAuto, titleLocked: !!s.titleLocked },
    }),
  )
    .then((r) => {
      /* missing（盘上还没有这份文件）/ 写失败：都不记同步位，下一笔保存再来一次 */
      if (r && r.ok !== false) S._titleSynced.set(id, sig);
      return !!(r && r.ok !== false);
    })
    .catch(() => false);
}
/* ── 会话标题的唯一写盘入口（真机 bug：重启后标题又被改回「新会话」） */
function agentPersistSessionTitle(st) {
  const id = st && st.id ? String(st.id) : "";
  if (!id) return Promise.resolve(false);
  agentMarkSessionDirty(id);
  const api = window.api && window.api.sessionPatch;
  if (!api) return Promise.resolve(agentFlushSessionSave()).catch(() => false);
  const patch = { titleAuto: !!st.titleAuto, titleLocked: !!st.titleLocked };
  const title = String(st.title || "").trim();
  if (title) patch.title = title; /* 空标题不写：宁可保留盘上旧的，也不把名字抹成「新会话」 */
  return Promise.resolve(api({ id: id, patch: patch }))
    .then((r) => {
      /* 写成功就记下「文件里已经是这一份」：兜底同步（agentSyncSessionTitleToFile）
         据此不再重复打补丁 */
      if (r && r.ok !== false) S._titleSynced.set(id, agentTitleSigOf(st));
      return r;
    })
    .catch(() => false);
}
/* 视图会话 id：覆盖态 = 覆盖值（空串 = 空态 / 那条会话已不在）；否则 = 用户选中的 */
function agentViewId() {
  if (!agentViewOverrideOn()) return activeAgentId();
  const id = agentViewOverrideId();
  if (!id) return "";
  const list = agentSessions();
  return list.some((s) => s.id === id) ? id : "";
}
/* 「用户是不是正看着这条会话」的唯一判据（渲染 / 反馈 / 计划面板刷新都走它）。
   非覆盖态与老写法（S.agentActiveId 直比）完全等价。 */
function agentViewHas(id) {
  const sid = String(id || "");
  if (!sid) return false;
  if (agentViewOverrideOn()) return agentViewOverrideId() === sid;
  return String(S.agentActiveId) === sid;
}
function agentViewIs(st) {
  return !!st && agentViewHas(st.id);
}
/* 通知会话主内容右边栏（app-browser.js 的 BrowserAct）：「眼前这条会话」变了。 */
function agentNotifyBrowserSession(id) {
  try {
    if (window.BrowserAct && typeof window.BrowserAct.setSession === "function") {
      window.BrowserAct.setSession(id == null ? agentViewId() : String(id || ""));
    }
  } catch (_) {}
}
/* 左栏点会话行 = 「我要看这条」：开发页开着时切的是**本页显示的会话**（覆盖值），
   会话页的选中项（S.agentActiveId）一个字都不动；不在覆盖态时就是老行为。 */
function agentSelectSession(id) {
  const sid = String(id || "");
  if (!sid) return;
  if (agentViewOverrideOn()) agentViewOverrideSet(sid);
  else S.agentActiveId = sid;
  /* 点开的是「助手」会话 → 右侧助手栏跟着切到这一条（共识 q18：切换入口只有侧栏，
     不另加下拉）。正文还在盘上时先读回来再绑，别让助手栏显示上一条的内容。 */
  const st = agentSessionById(sid);
  if (st && st.assist) {
    const bind = () => {
      /* 用户亲口点开这条旧助手会话 = 恢复它：清掉「已结束」位，之后切回这张画布
         仍会把它当成本画布那条（这是用户明确要的，不是自动捡回）。 */
      if (st.assistEnded) {
        st.assistEnded = false;
        if (typeof agentMarkSessionDirty === "function") agentMarkSessionDirty(st.id);
        try {
          Promise.resolve(persistAgentSession()).catch(() => {});
        } catch (_) {}
      }
      assistBindSession(st);
      persistAssistUi();
      try {
        renderAssistPanel();
      } catch (_) {}
    };
    if (!st._lcLoaded && !st._lcMissing && typeof agentEnsureSessionBody === "function")
      agentEnsureSessionBody(st).then(bind).catch(() => {});
    else bind();
  }
}
/* 按 id 取会话：取不到就是 null —— 绝不回退到「当前活动会话」。
   计划等有明确归属（owner）的调用必须走它，否则用户一切换会话，
   剩余任务就会发进别的会话（runKey / outbox / 上下文全部串台）。 */
function agentSessionById(id) {
  const sid = String(id || "").trim();
  if (!sid) return null;
  const list = agentSessions();
  return list.find((s) => s && s.id === sid) || null;
}
function agentSessionState() {
  const list = agentSessions();
  /* 覆盖态（应用开发页开着）：只认本页显示的那条会话；本页还没有会话、或它已不在
     → 占位空会话。绝不回落到会话页的当前会话 —— 那正是开发页右栏冒出「他会话的
     计划 / 任务清单 / 发送队列」的来源（见上面 agentViewOverrideSet 的说明）。 */
  if (agentViewOverrideOn()) {
    const viewId = agentViewId();
    const st0 =
      (viewId ? list.find((s) => s.id === viewId) : null) || agentViewBlankSt();
    if (st0.provider == null) st0.provider = "deepseek-official";
    if (st0._draft == null) st0._draft = st0.draft || "";
    /* 占位空会话（本页还没有会话）标 loaded：它本来就没有正文可读，别让渲染层等它 */
    if (!st0.id) st0._lcLoaded = true;
    return st0;
  }
  let st = list.find((s) => s.id === activeAgentId());
  if (!st) {
    st = {
      id: uid("as"),
      title: I18n.t("新会话"),
      workspace: "",
      /* 所属画布：新建那一刻用户看到的画布（用户一切画布，会话不跟着漂） */
      canvasWfId: currentVisibleWfId(),
      /* 占位会话（还没有任何会话时的空壳）同样按「设置 · 默认模型」播种：
         它一旦收到第一条消息就会成为真会话，不能让它的模型与会话默认对不上。 */
      preset: dshDefaultPresetValue() || AGENT_PRESET_DEFAULT,
      provider: dshDefaultProviderRoute() || "deepseek-official",
      model: dshDefaultModelValue(),
      effort: dshDefaultEffortValue(),
      /* 纯净模式 = 新会话默认关（与 newAgentSession 同一播种值）：这个空壳收到第一条消息就
         成为真会话，不能让它的模式与会话默认对不上。 */
      pure: false,
      pureV2: true,
      grill: false,
      /* 「简报模式」同一条道理：播种值跟着「之后新建会话的默认」走（见 briefDefaultOn） */
      brief: briefDefaultOn(),
      briefTab: "",
      messages: [],
      archived: false,
      updatedAt: Date.now(),
      /* 正文就在内存里（还没落盘）：标 loaded + 脏，索引与文件都会在合并窗口里补上 */
      _lcLoaded: true,
      _lcDirty: true,
    };
    /* 工作目录在建立这一刻冻结（本次需求 · 严格冻结口径）：此后切画布不再变 */
    agentFreezeSessionWorkspace(st);
    list.unshift(st);
    S.agentActiveId = st.id;
  }
  if (st.provider == null) st.provider = "deepseek-official";
  if (st._draft == null) st._draft = st.draft || "";
  return st;
}
function wsGroupOf(ws) {
  const s = String(ws || "").trim();
  if (!s) return I18n.t("默认目录");
  const parts = s
    .replace(/^[A-Za-z]:[\\/]?/, "")
    .split(/[\\/]+/)
    .filter(Boolean);
  /* 用最内层文件夹名作为项目目录（分组标签） */
  return parts.length ? parts[parts.length - 1] : I18n.t("默认目录");
}
/* ── 会话消息**不做条数裁剪**（本次需求 · 用户口径「token 出入量保留全部」） */
/* ── 会话落盘：懒加载 + 合并写盘（本次需求 · 用户已确认口径） */
/* 合并窗口（本次需求 · 用户已确认：500 ms → 2000 ms）。 */
const AGENT_SAVE_MS = 2000;
/* 运行期再放宽一档（本次需求 · 会话最忙时画布交互优先）：轮中每一次「改了」都等窗口过去 */
const AGENT_SAVE_RUN_MS = 4000;
S._sessionDirty = S._sessionDirty instanceof Set ? S._sessionDirty : new Set();
/* 「待删名单」：用户删掉的会话 id。主进程 session:save 只会删 drop 名单里的会话 */
S._sessionDrop = S._sessionDrop instanceof Set ? S._sessionDrop : new Set();
/* ── 会话落盘增量化（本轮需求 · 已确认计划） */
S._sessionDiskLen = S._sessionDiskLen instanceof Map ? S._sessionDiskLen : new Map();
S._sessionDeltaCver = S._sessionDeltaCver instanceof Map ? S._sessionDeltaCver : new Map();
S._sessionCompact = S._sessionCompact instanceof Set ? S._sessionCompact : new Set();
/* 记住「盘上已知条数」（读回正文时 / 主进程回执里都会调） */
function agentSessionDiskLenSet(id, len) {
  const sid = String(id || "");
  if (!sid) return;
  const n = Number(len);
  if (!Number.isFinite(n) || n < 0) return;
  if (!(S._sessionDiskLen instanceof Map)) S._sessionDiskLen = new Map();
  S._sessionDiskLen.set(sid, n);
}
/* 排一次「整份压缩」（会话收尾 / 切换会话 / 退出时调；随下一次保存一起下发，幂等） */
function agentQueueSessionCompact(id) {
  const sid = String(id || "");
  if (!sid) return false;
  if (!(S._sessionCompact instanceof Set)) S._sessionCompact = new Set();
  S._sessionCompact.add(sid);
  return true;
}
/* 追加段（delta）：盘上已知条数对得上才给，否则返回 null（调用方改送整份正文）。
   条目定位：entries[0] 在正文 messages 里的下标 = from = 盘上已知条数；
   尾部增长条目 = messages[from - 1] 的最新内容（流式那一轮每写一次就重送这一条）。 */
function agentSessionDeltaForDisk(s) {
  const id = String((s && s.id) || "");
  if (!id) return null;
  const sent = S._sessionDiskLen instanceof Map ? S._sessionDiskLen.get(id) : undefined;
  if (!Number.isFinite(sent) || sent < 0) return null;
  const msgs = agentSessionDiskMessages(s);
  /* 内存比盘上还短 = 会话被压缩 / 回退过：追加段表达不了「删条目」，只能整份重发 */
  if (msgs.length < sent) return null;
  /* 空会话又没有任何变化：没有可追加的东西，整份写一次（只在首次落盘时发生） */
  if (!msgs.length && !sent) return null;
  return {
    id: id,
    /* 版本号：渲染层这一批次的序号（随记录落进追加段备查）；重放判据用的是主进程
       按会话单调分配的 ver —— 两者都在回执里对得上才更新本地状态 */
    cver: (Number(S._sessionDeltaCver instanceof Map ? S._sessionDeltaCver.get(id) : 0) || 0) + 1,
    from: sent,
    total: msgs.length,
    entries: msgs.slice(sent),
    tail: sent > 0 ? { index: sent - 1, msg: msgs[sent - 1] } : null,
  };
}
/* 追加段回执的收尾：对齐「盘上已知条数」/ 批次号；needFull 的会话下一轮整份重发；
   压缩成功的会话从待压名单里摘掉。 */
function agentSettleSessionDelta(res) {
  if (!res || res.ok === false) return;
  if (!(S._sessionFullRetry instanceof Map)) S._sessionFullRetry = new Map();
  for (const it of Array.isArray(res.appendedList) ? res.appendedList : []) {
    if (!it || !it.id) continue;
    const sid = String(it.id);
    agentSessionDiskLenSet(sid, it.len);
    const c = Number(it.cver) || 0;
    if (c && S._sessionDeltaCver instanceof Map) {
      S._sessionDeltaCver.set(sid, Math.max(Number(S._sessionDeltaCver.get(sid)) || 0, c));
    }
    /* 这一条已经贴上了 → 它的整份重发次数清零 */
    if (S._sessionFullRetry instanceof Map) S._sessionFullRetry.delete(sid);
  }
  if (S._sessionCompact instanceof Set) {
    for (const id of Array.isArray(res.compactedIds) ? res.compactedIds : []) {
      S._sessionCompact.delete(String(id));
    }
  }
  const full = (Array.isArray(res.needFull) ? res.needFull : []).map(String).filter(Boolean);
  if (!full.length) return;
  let again = 0;
  for (const id of full) {
    /* 位置对不上：忘掉本地「盘上已知条数」（下一轮走整份正文），并把这条重新排队 */
    if (S._sessionDiskLen instanceof Map) S._sessionDiskLen.delete(id);
    if (S._sessionDeltaCver instanceof Map) S._sessionDeltaCver.delete(id);
    if (S._sessionDirty instanceof Set) S._sessionDirty.add(id);
    /* 整份重发最多自动补 3 次（盘上被反复外部改写的会话也不能在这里自激成死循环）；
       之后等下一次自然保存再试 —— 数据仍在内存里，不会丢。 */
    const n = (Number(S._sessionFullRetry.get(id)) || 0) + 1;
    S._sessionFullRetry.set(id, n);
    if (n <= 3) again++;
  }
  if (!again) return;
  /* 立刻补一次整份重发（不占用户操作路径；失败就等下一次自然保存） */
  setTimeout(() => {
    Promise.resolve(agentWriteAgentSessions()).catch(() => {});
  }, 0);
}
/* 记一次「这条会话改了」：等窗口过去或有人 flush 时一起落盘。 */
function agentMarkSessionDirty(id) {
  if (!id) return;
  S._sessionDirty.add(String(id));
  if (S._sessionSaveTimer) clearTimeout(S._sessionSaveTimer);
  /* 运行期把窗口放宽到 AGENT_SAVE_RUN_MS（只调度、不改落盘内容，见常量注释） */
  let win = AGENT_SAVE_MS;
  try {
    const sc = window.MTNodeSched;
    if (sc && typeof sc.runBusy === "function" && sc.runBusy()) win = AGENT_SAVE_RUN_MS;
  } catch (_) {}
  S._sessionSaveTimer = setTimeout(() => {
    S._sessionSaveTimer = null;
    Promise.resolve(agentWriteAgentSessions()).catch(() => {});
  }, win);
}
/* 记一条「这条会话被删了」：随下一次 session:save 的 drop 一起下发（见 agentWriteAgentSessions）。
   删掉的会话已不在列表里，光靠「列表里没有它」主进程无从判断（懒加载下本来就只送脏会话），
   必须由渲染层点名，主进程才会删文件 + 摘索引条目。 */
function agentMarkSessionDrop(id) {
  const sid = String(id || "");
  if (!sid) return false;
  /* 会话彻底删掉 → 它那份局部批注文件也一起回收（renderer/app-annotate.js） */
  try {
    if (window.SessionAnnotate && typeof SessionAnnotate.dropSession === "function")
      SessionAnnotate.dropSession(sid);
  } catch (_) {}
  if (!(S._sessionDrop instanceof Set)) S._sessionDrop = new Set();
  S._sessionDrop.add(sid);
  /* 已删除的会话不必再作为「脏会话」排队（摘掉只是省一遍白算，不影响结果）；
     本地增量记账与待压名单同样清掉（它已经要被删了，压缩没有意义） */
  if (S._sessionDirty instanceof Set) S._sessionDirty.delete(sid);
  if (S._sessionDiskLen instanceof Map) S._sessionDiskLen.delete(sid);
  if (S._sessionDeltaCver instanceof Map) S._sessionDeltaCver.delete(sid);
  if (S._sessionCompact instanceof Set) S._sessionCompact.delete(sid);
  return true;
}
/* 立即把排队的会话改动写下去（调用方 await 它就等于「已经落盘」）。 */
function agentFlushSessionSave() {
  if (S._sessionSaveTimer) {
    clearTimeout(S._sessionSaveTimer);
    S._sessionSaveTimer = null;
  }
  return Promise.resolve(agentWriteAgentSessions()).catch(() => {});
}
/* 真正落盘：脏会话送「增量（新增条目 + 尾部增长条目）」或整份正文（对不上时兜底）， */
function agentWriteAgentSessions() {
  const prev = S._sessionSaveChain || Promise.resolve();
  const run = prev.then(
    () => agentWriteAgentSessionsNow(),
    () => agentWriteAgentSessionsNow(),
  );
  S._sessionSaveChain = run.catch(() => {});
  return run;
}
async function agentWriteAgentSessionsNow() {
  const dirty = S._sessionDirty instanceof Set ? S._sessionDirty : new Set();
  const list = agentSessions();
  /* 60 条截断（原样口径：只留最近 60 条）：被截掉的会话**文件**也从盘上删掉
     （drop），否则 agent-sessions/ 会一直长；索引里由主进程同步移除。 */
  const dropped = [];
  if (list.length > 60) {
    for (const s of list.slice(60)) {
      if (!s || !s.id) continue;
      dirty.add(String(s.id));
      dropped.push(String(s.id));
      /* 这条马上要被删掉：本地增量记账一起清掉（否则待压名单永远压不掉一条已删会话） */
      if (S._sessionDiskLen instanceof Map) S._sessionDiskLen.delete(String(s.id));
      if (S._sessionDeltaCver instanceof Map) S._sessionDeltaCver.delete(String(s.id));
      if (S._sessionCompact instanceof Set) S._sessionCompact.delete(String(s.id));
    }
    list.splice(60);
    /* 被截断挤掉的正好是当前助手会话 → 指针清空（别指一条已经删掉的文件）。
       下一轮发送会新建一条，共识 q7 的「先发才建」保持一致。 */
    if (dropped.includes(String(S.assistSessionId || ""))) {
      S.assistSessionId = "";
      S.assistMessages = [];
      if (S.config) S.config.assistSessionId = "";
    }
  }
  /* 用户删掉的会话（待删名单）：与 60 条截断同一条 drop 通道 —— 主进程删文件 + 摘索引条目。
     名单来自 agentMarkSessionDrop，只有写盘成功才摘掉，失败留着重试。 */
  const pendingDrop = S._sessionDrop instanceof Set ? Array.from(S._sessionDrop) : [];
  for (const id of pendingDrop) {
    const sid = String(id || "");
    if (!sid) continue;
    if (dropped.indexOf(sid) < 0) dropped.push(sid);
  }
  const payloadSessions = [];
  /* 诊断（app-render-perf.js）：这一段是「把整份会话正文序列化出来准备送 IPC」，长会话时
     它本身就是一块主线程开销（trace 关着时是一层直通）。 */
  const perfSpan = (label, fn) => {
    const P = window.MTNodePerf;
    return P && typeof P.span === "function" ? P.span(label, fn) : fn();
  };
  perfSpan("会话落盘·序列化", () => {
    for (const s of list) {
      if (!s || !s.id) continue;
      const isDirty = dirty.has(String(s.id));
      /* 既没脏、正文也还在盘上：本进程完全没动过它 —— 一条都不用送，
         索引里那份（连同它记的 size/mtime 签名）保持原样。 */
      if (!isDirty && !s._lcLoaded) continue;
      /* 标题兜底同步（见 agentSyncSessionTitleToFile）：脏会话的标题三键一旦与文件里
         那一份不一致，就直写会话文件本体 —— 正文走追加段时基线顶层字段不会自己更新，
         不补这一下，重启对账按文件重建条目就会把名字退回「新会话」。 */
      if (isDirty) {
        try {
          agentSyncSessionTitleToFile(s);
        } catch (_) {}
      }
      const meta = agentSessionMetaForDisk(s);
      if (isDirty && s._lcLoaded) {
        /* 脏 + 正文在内存：只送**追加段**（本窗口新增条目 + 尾部增长条目的最新内容）。
           盘上已知条数对不上（首次落盘 / 上次没落地 / 会话被压缩变短）时才退回整份正文。
           正文一条不裁（见 agentSessionBodyForDisk 上方的口径说明）。 */
        const delta = agentSessionDeltaForDisk(s);
        if (delta) payloadSessions.push(Object.assign({}, meta, { delta: delta }));
        else payloadSessions.push(Object.assign({}, meta, { body: agentSessionBodyForDisk(s) }));
      } else if (isDirty) {
        /* 脏但正文不在内存（只有索引里的元数据被改过：归档 / 拖序…）： */
        payloadSessions.push(Object.assign({}, meta, { loaded: false }));
      } else {
        /* 正文在内存、这次没改过：只送元数据，让索引（含它记的签名）与原样文件对齐 */
        payloadSessions.push(meta);
      }
      s._lcDirty = false;
    }
  });
  const activeId = String(activeAgentId() || "");
  /* 切换会话 = 上一条活动会话的追加段收尾：把它的 delta 整份压回基线（幂等，主进程做） */
  const prevActive = String(S._agentActiveIdSynced || "");
  if (prevActive && prevActive !== activeId) agentQueueSessionCompact(prevActive);
  const compact = S._sessionCompact instanceof Set ? Array.from(S._sessionCompact) : [];
  if (!payloadSessions.length && !dropped.length && !compact.length && S._agentActiveIdSynced === activeId) {
    return; /* 没有任何改动、活动会话也没换、没有待压缩：一次 IPC 都不发 */
  }
  S._agentActiveIdSynced = activeId;
  dirty.clear();
  const api = window.api && window.api.sessionSave;
  if (!api) return; /* 老壳（没有会话通道）静默跳过，不影响其它功能 */
  let res = null;
  try {
    /* 诊断：结构化克隆过 IPC + 主进程同步写盘的总耗时（超过 50ms 打一行，带体积）。
       体积只在 trace 开着时算 —— 它自己就是一次 JSON.stringify，不能常态付这份钱。 */
    const P = window.MTNodePerf;
    const traceOn = !!(P && P.trace);
    let payloadBytes = 0;
    if (traceOn) {
      try {
        payloadBytes = JSON.stringify(payloadSessions).length;
      } catch (_) {
        payloadBytes = 0;
      }
    }
    const p = api({ activeId: activeId, sessions: payloadSessions, drop: dropped, compact: compact });
    res = await (P && typeof P.spanAsync === "function"
      ? P.spanAsync("会话落盘·写盘", p, "payload " + Math.round(payloadBytes / 1024) + "KB")
      : p);
  } catch (_) {
    res = null;
  }
  /* 待删名单的收尾只看回执：写盘成功才摘，失败留着重试（见 agentSettleSessionDrop） */
  agentSettleSessionDrop(dropped, res);
  /* 追加段回执：对齐「盘上已知条数」/ 批次号；needFull 的会话下一轮改送整份正文 */
  agentSettleSessionDelta(res);
  return res;
}
/* 落盘回执决定「待删名单」的去留（用户口径 · 已确认）： */
function agentSettleSessionDrop(dropped, res) {
  const ids = (Array.isArray(dropped) ? dropped : []).map(String).filter(Boolean);
  if (!ids.length) return;
  const ok = !!(res && res.ok !== false);
  if (ok) {
    if (S._sessionDrop instanceof Set) for (const id of ids) S._sessionDrop.delete(id);
    S._sessionDropWarned = false;
    S._sessionDropRetries = 0;
    if (S._sessionDropRetryTimer) {
      clearTimeout(S._sessionDropRetryTimer);
      S._sessionDropRetryTimer = null;
    }
    return;
  }
  if (!(S._sessionDrop instanceof Set)) S._sessionDrop = new Set();
  for (const id of ids) S._sessionDrop.add(id);
  if (!S._sessionDropWarned) {
    S._sessionDropWarned = true;
    toast(
      I18n.t("会话已从列表删除，但没能从磁盘删干净（重启后可能又出现），已排队重试"),
      "err",
    );
  }
  agentScheduleSessionDropRetry();
}
/* 写盘失败后的有限次自动重试：2 秒一次、最多 3 次；之后仍失败就等下一次自然保存
   （名单一直留着，避免「重试定时器无限打转」）。 */
const AGENT_DROP_RETRY_MS = 2000;
const AGENT_DROP_RETRY_MAX = 3;
function agentScheduleSessionDropRetry() {
  if (S._sessionDropRetryTimer) return;
  const tries = Number(S._sessionDropRetries) || 0;
  if (tries >= AGENT_DROP_RETRY_MAX) return;
  S._sessionDropRetries = tries + 1;
  S._sessionDropRetryTimer = setTimeout(() => {
    S._sessionDropRetryTimer = null;
    if (!(S._sessionDrop instanceof Set) || !S._sessionDrop.size) return;
    Promise.resolve(agentWriteAgentSessions()).catch(() => {});
  }, AGENT_DROP_RETRY_MS);
}
/* 索引条目 = 左栏要用的全部元数据（与主进程 META_KEYS 同步：漏一个键界面就少一块） */
function agentSessionMetaForDisk(s) {
  const meta = {
    id: s.id,
    title: s.title || I18n.t("新会话"),
    /* 标题真源标记：titleAuto = 这条已被引擎首轮自动命名（节点改名不再刷回模块名）；
       titleLocked = 用户亲口改过名（自动命名永久让位）。落盘并在水合时归一成布尔。 */
    titleAuto: !!s.titleAuto,
    titleLocked: !!s.titleLocked,
    workspace: s.workspace || "",
    /* 所属画布 id：随会话落盘，重启后仍归它自己那张图 */
    canvasWfId: s.canvasWfId || "",
    /* 所属应用 id：开发页按它过滤会话（不限条数、不参与 60 条截断口径）；
       空串 = 不属于任何应用（普通会话、旧存档） */
    appId: s.appId || "",
    preset: s.preset || AGENT_PRESET_DEFAULT,
    provider: s.provider || "deepseek-official",
    model: s.model || "",
    effort: s.effort || "high",
    pure: !!s.pure,
    /* 「纯净模式语义已迁移」标记（用户口径 · 上一轮那份迁移只做一次）：老存档里
       pure 缺省开 = 旧语义，agentSessions() 见到这位不是 true 才迁一次。
       必须随会话落盘 —— 不落盘就每次重启都重迁，用户点开的纯净模式会被再次按回去。 */
    pureV2: !!s.pureV2,
    /* 「超频模式」会话级开关：思考档固定 Max + 注入极限测试提示词 */
    overclock: !!s.overclock,
    /* 「先拷问需求（grill-me）」会话级开关：缺省开 —— 只有用户亲口关掉才落 false */
    grill: s.grill !== false,
    /* 「快速热修」会话级开关：缺省关，与 grill 互斥（见 agentModeEntryOf） */
    hotfix: !!s.hotfix,
    /* 「显示思考」：只落这条会话自己点过的那一态（null = 跟随全局默认档） */
    showThink: typeof s.showThink === "boolean" ? s.showThink : null,
    /* 「简报模式」会话级开关：缺省关（每步额外一次模型调用，消耗计入用量） */
    brief: !!s.brief,
    /* 上次停在哪个子 Tab（"" = 没选过 / "raw" = 原始 / "brief" = 简报）：随会话走，
       重启回来还在那一片（与 brief 同批进索引，主进程 META_KEYS 里有同名的两位）。
       "" 就是「没选过」—— 打开会话时按简报模式取默认（开着就停在简报，见 agentBriefTabOf）。 */
    briefTab: s.briefTab === "brief" ? "brief" : s.briefTab === "raw" ? "raw" : "",
    trajView: s.trajView === "trace" || s.trajView === "changes" ? s.trajView : "",
    /* 开发绑定会话「不读画布」标记：必须随会话落盘（丢了可见集漂移 → 换 runtime 冷起） */
    noCanvasRead: !!s.noCanvasRead,
    canvasFree: !!s.canvasFree,
    /* 「不走普通会话计划这条线」 */
    noPlanFlow: !!s.noPlanFlow,
    /* IM 远控固定会话标记：重启后继续识别，用于豁免计划块与精简工具集 */
    imAgent: !!s.imAgent,
    /* 画布助手会话标记（本轮需求）：驱动它的正文是助手栏那一份，左栏挂「助手」徽标、
       画布归属显示「全局」、且不进任何「绑定会话」候选。 */
    assist: !!s.assist,
    /* 已由用户「清空 / 新建一条」主动结束：切画布 / 重启都不再自动绑回它 */
    assistEnded: !!s.assistEnded,
    /* 助手栏运行区（计划 / 清单 / 队列 / 暂停）那一行的展开态：会话自己的字段，
       与 todosCollapsed / planCollapsed 同族 —— 每条会话各记各的，重启后照旧。 */
    assistRunOpen: !!s.assistRunOpen,
    draft: s._draft || "",
    archived: !!s.archived,
    /* 时间戳：索引的排序基准（正文没读回来时左栏按它排；读回来也不改口径） */
    updatedAt: sessionLastAt(s) || Number(s.updatedAt) || 0,
    createdAt: Number(s.createdAt) || 0,
    /* 会话发送队列 + 任务清单（Todo）：重启后仍在 */
    outbox: (s.outbox || []).slice(-20).map((x) => ({
      id: x.id,
      text: String(x.text || "").slice(0, 4000),
      at: x.at || 0,
      _planExec: !!x._planExec || undefined,
      planRunId: x.planRunId != null ? String(x.planRunId) : undefined,
      sessionId: x.sessionId != null ? String(x.sessionId) : undefined,
    })),
    todos: (s.todos || []).slice(-80).map((x) => ({
      content: String(x.content || "").slice(0, 400),
      status: x.status || "pending",
      at: x.at || 0,
    })),
    todoHidden: (s.todoHidden || []).slice(-80).map(String),
    todosCollapsed: !!s.todosCollapsed,
    /* 已确认的计划清单（逐项状态 + 进度指针）：重启后「计划」面板仍在 */
    plan:
      typeof planSanitize === "function"
        ? planSanitize(s.plan)
        : s.plan && Array.isArray(s.plan.steps) && s.plan.steps.length
          ? s.plan
          : null,
    planDelivered: !!(s._planDelivered || s.planDelivered),
    planCollapsed: !!s.planCollapsed,
    /* 作废计数：终止 / 清除 / 归档 / 用户改口后随会话一起落盘（重启后不点亮续跑入口） */
    planDrops: Math.max(0, Number(s._planDrops) || 0),
    tokenReport: s.tokenReport || null,
    /* 手动压缩的记录（本次开发需求 · 拷问共识）：每次压缩一条 */
    compacts: (Array.isArray(s.compacts) ? s.compacts : []).slice(-40).map((c) => ({
      id: String((c && c.id) || ""),
      /* 任务 4/8：来源（manual / auto）、这次压缩的 token 消耗与自动压缩的精简工具清单
         一并落盘 —— 重启后「查看压缩摘要」与折叠行标题仍念得出来。老记录没有 kind
         （或值不认识）一律按 manual。 */
      kind: c && c.kind === "auto" ? "auto" : "manual",
      at: Number(c && c.at) || 0,
      count: Math.max(0, Number(c && c.count) || 0),
      chars: Math.max(0, Number(c && c.chars) || 0),
      summary: String((c && c.summary) || "").slice(0, 40000),
      usage: compactUsageOfMetrics(c && c.usage),
      provider: String((c && c.provider) || ""),
      model: String((c && c.model) || ""),
      tools:
        c && c.kind === "auto" && Array.isArray(c.tools)
          ? c.tools.slice(0, 20).map((t) => ({
              name: String((t && t.name) || ""),
              result: String((t && t.result) || "").slice(0, 500),
            }))
          : undefined,
    })),
    foldOpen:
      s.foldOpen && typeof s.foldOpen === "object"
        ? Object.keys(s.foldOpen)
            .filter((k) => s.foldOpen[k])
            .slice(-40)
            .reduce((o, k) => {
              o[k] = true;
              return o;
            }, {})
        : {},
    /* 开发 / 细化绑定会话的任务书契约：随会话持久化，重启后仍按契约运行 */
    devContract: s._devContract || "",
    /* 429 / 主动终止等中断轮的续跑凭据（sid + 配置指纹 + 原因），重启后仍可一键续跑 */
    interruptedRun:
      s.interruptedRun &&
      typeof s.interruptedRun === "object" &&
      (s.interruptedRun.sid || s.interruptedRun.outcome)
        ? {
            sid: String(s.interruptedRun.sid || "").slice(0, 128),
            sig: String(s.interruptedRun.sig || "").slice(0, 64),
            outcome:
              s.interruptedRun.outcome === "cancelled" ? "cancelled" : "error",
            err: String(s.interruptedRun.err || "").slice(0, 300),
            at: Number(s.interruptedRun.at) || 0,
          }
        : null,
  };
  /* 简报按轮存档（任务 4/8）：主通道是 session:patch（一轮定稿版落地时写一次）， */
  {
    const rb = agentRoundBriefsTrim(s && s.roundBriefs);
    if (Object.keys(rb).length) meta.roundBriefs = rb;
  }
  return meta;
}
/* ── 轮中增量落盘（共识 q12 / q16：所有会话统一，会话运行链自己的落盘策略） */
/* 节拍从 2s 放宽到 5s（本次需求 · 思考期间不卡）：这枚定时器每次触发都要把轨迹段快照 */
const AGENT_LIVE_SAVE_MS = 5000;
function agentLiveWatchBegin(st) {
  if (!st || !st.id) return;
  agentLiveWatchEnd(st);
  st._liveSaveTimer = setInterval(() => {
    if (!st.running) {
      agentLiveWatchEnd(st);
      return;
    }
    try {
      if (!agentLivePartialMsg(st)) return; /* 还没有任何产出：不必写盘 */
      agentMarkSessionDirty(st.id);
    } catch (_) {}
  }, AGENT_LIVE_SAVE_MS);
}
function agentLiveWatchEnd(st) {
  if (st && st._liveSaveTimer) {
    clearInterval(st._liveSaveTimer);
    st._liveSaveTimer = null;
  }
  /* 本轮收尾 = 这条会话的追加段落定：排一次整份压缩，随下一次保存（本轮结束必然会有）
     把 <id>.jsonl 压回基线（幂等；主进程一次只压一条，不占用户操作路径）。 */
  if (st && st.id) agentQueueSessionCompact(st.id);
}
/* 这一轮「到此刻为止」的正文快照（从轨迹取，不碰 messages）： */
function agentLivePartialMsg(st) {
  if (!st || !st.id || !st.running) return null;
  let segs = [];
  try {
    segs = traceSegmentsOf("agent:" + st.id) || [];
  } catch (_) {
    return null;
  }
  /* 快照先算（落盘前只夹单段字数的那个出口，见 agentSegsForDisk）：
     正文 / 思考**从快照本身**拼，而不是从轨迹拼 —— 拼接口径才与重启后渲染层的重建
     （dshMsgSegsViewable）逐字一致（段被夹长时也不会对不上号）。 */
  let snap = null;
  try {
    snap = agentSegsForDisk(segs);
  } catch (_) {
    snap = null;
  }
  const parts = Array.isArray(snap) && snap.length ? snap : segs;
  const sayParts = [];
  const errParts = [];
  const thinkParts = [];
  let toolSegs = 0;
  for (const s of parts) {
    if (!s) continue;
    const txt = String(s.text || "");
    if (s.k === "say") sayParts.push(txt);
    else if (s.k === "err") errParts.push(txt);
    else if (s.k === "think") thinkParts.push(txt);
    else if (s.k === "tool") toolSegs++;
  }
  /* 正文 / 思考的拼法必须与收尾（traceSayDisplay / traceThinkDisplay）和渲染层的重建 */
  const sayBody = sayParts.filter((t) => t.trim()).join("\n\n");
  const errBody = errParts
    .filter((t) => t.trim())
    .map((t) => "⚠ " + t)
    .join("\n\n");
  const say = sayBody && errBody ? sayBody + "\n\n" + errBody : sayBody || errBody;
  const think = thinkParts.join("\n\n");
  /* 只有工具调用、还没吐思考 / 正文的那半步也算产出：不落就等于这半步没有过 */
  const liveTools = Array.isArray(st._liveTools) ? st._liveTools : [];
  if (!String(say).trim() && !String(think).trim() && !toolSegs && !liveTools.length)
    return null;
  const m = { role: "assistant", content: say, at: Date.now(), _partial: true };
  if (String(think).trim()) m.reasoning = think;
  if (Array.isArray(snap) && snap.length) m.segments = snap;
  /* 工具记录（与 agentRoundMsgTail 收尾那一份同源同形）：段靠 callId 配它，缺一条就少一张卡 */
  try {
    if (liveTools.length) m.tools = liveTools.slice();
  } catch (_) {}
  try {
    if (Array.isArray(st._webTools) && st._webTools.length) m.webTools = st._webTools.slice();
  } catch (_) {}
  /* 每步 token 明细同样随快照落盘（只**复制**不清采集缓冲 —— 清是收尾时 tokUsageStepsTake
     的事）：不带的话，中途重启回来的那条消息每步 token 一行都没有，轨迹 / 对话里
     「这一步用了多少 token」整轮变成未记到。 */
  try {
    if (Array.isArray(st._usageSteps) && st._usageSteps.length)
      m.usageSteps = st._usageSteps.slice();
  } catch (_) {}
  return m;
}
/* 会话正文的 messages 列表（落盘形状，整份与追加段共用同一份）： */
function agentSessionDiskMessages(s) {
  let partial = null;
  try {
    partial = agentLivePartialMsg(s);
  } catch (_) {
    partial = null;
  }
  const out = (s.messages || []).map((m) => {
    if (!m || !Array.isArray(m.segments) || !m.segments.length) return m;
    try {
      const segs = agentSegsForDisk(m.segments);
      const c = Object.assign({}, m);
      if (segs && segs.length) c.segments = segs;
      else delete c.segments;
      return c;
    } catch (_) {
      return m;
    }
  });
  return partial ? out.concat([partial]) : out;
}
/* 会话正文（整份）= 落盘白名单里「除索引元数据以外」的那一份（与原 config.agentSessions 逐字同构）。
   整份写完 = 盘上条数就等于这份 messages 的条数 → 顺手把增量起点对齐（否则下一轮还会整份重发）。 */
function agentSessionBodyForDisk(s) {
  const body = Object.assign({}, agentSessionMetaForDisk(s), {
    messages: agentSessionDiskMessages(s),
    _lcLoaded: undefined,
    _lcDirty: undefined,
  });
  agentSessionDiskLenSet(String((s && s.id) || ""), body.messages.length);
  return body;
}
/* 会话落盘入口（本文档 110+ 处调用点只用它的「会有一次落盘」语义）： */
async function persistAgentSession() {
  /* 活动会话之外的改动由各自的调用点先 markDirty（标题自动命名 / 计划面板 / 归档…）；
     这里只把窗口推出去：同一窗口内的所有改动最终合并成一次 session:save。 */
  return agentWriteAgentSessions();
}
/* 「这条会话真的有新内容了」——**全仓唯一**会盖 updatedAt 的入口： */
function agentTouchSession(owner) {
  const st = owner && owner.id ? owner : agentSessionState();
  if (st && st.id) {
    st.updatedAt = Date.now();
    /* 会话对象上直接标脏（索引条目要带上这个新时间）；再沿原口径把「活动会话」
       一并标一次并推窗口 —— 重复标脏是幂等的。 */
    agentMarkSessionDirty(st.id);
  }
  return persistAgentSession();
}
/* 立即落盘，但**不动任何时间戳**。左栏排序基准（app-assist.js 的 sessionLastAt： */
function agentFlushSessionSaveQuiet() {
  return persistAgentSession().catch(() => {});
}
/* 新建会话的「模型设置」从哪来（用户口径）：**沿用上一条会话**。上一条在会话菜单里 */
function agentSeedModelFromSession(base) {
  /* 余额中转兜底：官方没 Key 而中转可用时，缺省路由落到中转那张卡（见 */
  const relayRoute = (() => {
    try {
      return typeof relayDefaultRoute === "function"
        ? String(relayDefaultRoute() || "")
        : "";
    } catch (_) {
      return "";
    }
  })();
  const fallback = {
    provider: relayRoute || dshDefaultProviderRoute() || "deepseek-official",
    model: relayRoute ? "" : dshDefaultModelValue(),
  };
  if (!base) return fallback;
  const hasProvider = String(base.provider || "").trim();
  const hasModel = String(base.model || "").trim();
  if (!hasProvider && !hasModel) return fallback;
  let route = hasProvider;
  if (!route) {
    /* 老会话没记服务商（空 = 沿用本机默认智能路由，与运行期同一口径） */
    try {
      route =
        relayRoute ||
        String(preferredAgentProviderRoute() || "") ||
        "deepseek-official";
    } catch (_) {
      route = relayRoute || "deepseek-official";
    }
  }
  let routeOk = false;
  try {
    routeOk = agentRouteOptions().has(route);
  } catch (_) {
    routeOk = false;
  }
  if (!routeOk) return fallback;
  /* 「能在清单里选」不等于「能用」：上一条会话被固定成官方、而官方压根没填 Key 时， */
  if (relayRoute && route !== relayRoute) {
    let official = false;
    try {
      official = typeof dsRouteIsOfficial === "function" ? dsRouteIsOfficial(route) : false;
    } catch (_) {
      official = false;
    }
    if (official) return fallback;
  }
  let model = hasModel;
  if (model && typeof dshModelFitsRouteNow === "function") {
    try {
      if (!dshModelFitsRouteNow(route, model)) model = "";
    } catch (_) {}
  }
  return { provider: route, model: model };
}
/* 「上一条会话」= 用户此刻正在看的那条（会话页选中的；开发页覆盖态取本页那条），
   取不到才回落到助手栏绑着的那条 —— 都是「刚才在用的那条」，不是全新建的空壳。 */
function agentSeedBaseSession() {
  try {
    const id = agentViewId();
    const hit = id ? agentSessionById(id) : null;
    if (hit) return hit;
  } catch (_) {}
  try {
    const as = typeof assistBoundSession === "function" ? assistBoundSession() : null;
    if (as && as.id) return as;
  } catch (_) {}
  try {
    return agentSessionById(activeAgentId());
  } catch (_) {
    return null;
  }
}
function newAgentSession() {
  /* 老行为保留：没有活动会话时，这里顺手把默认会话补出来（agentSessionState 的副作用） */
  agentSessionState();
  const list = agentSessions();
  /* 模型设置沿用上一条会话（见 agentSeedModelFromSession）；先取基准再建新会话，
     以免读到刚 unshift 进去的那条自己 */
  const modelSeed = agentSeedModelFromSession(agentSeedBaseSession());
  const st = {
    id: uid("as"),
    title: I18n.t("新会话"),
    /* 工作目录 = **当前所选画布的工作目录**（本次修复 · 用户口径）：一律从空目录起算， */
    workspace: "",
    /* 手动「新会话」= 用户此刻正在看的这张图 */
    canvasWfId: currentVisibleWfId(),
    /* 预设 / 思考强度 = 「设置 · 默认模型」那几格；提供商 / 模型 = **沿用上一条会话**
       （用户口径：快捷会话与普通会话都一样 —— 上一条换过模型，新会话不许重置成
       官方 DeepSeek）；上一条没选过 / 那家已不可用才回落到设置。 */
    preset: dshDefaultPresetValue() || AGENT_PRESET_DEFAULT,
    provider: modelSeed.provider,
    model: modelSeed.model,
    effort: dshDefaultEffortValue(),
    /* 纯净模式 = **默认关**（用户口径 · 本轮）：纯净模式现在指的是「真正的无 prompt」， */
    pure: false,
    /* 新建的会话在「纯净语义迁移」之后：打标，此后 pure 只由用户自己点
       （否则下一次 agentSessions() 会把它当老存档再按回 false） */
    pureV2: true,
    /* 其它模式（「先拷问需求」）同样默认关：基线条要的正是「没开任何模式」。
       以前它是缺省开，那会让每一轮都回落到全量注入 + 拷问契约，与用户的默认档不符。 */
    grill: false,
    /* 手动新建的会话照常读画布：「不读画布」是开发绑定会话专属（createDevSessionForNode 置位） */
    noCanvasRead: false,
    /* 「与画布无关」是用户手动声明档：新建会话默认关（照常读画布） */
    canvasFree: false,
    /* 「简报模式」播种值（本轮需求 · 粘性默认）：用户上次开过就默认开、关过就默认关
       （真源 config.dsh.briefOn，缺位 = 关，见 briefDefaultOn）。这条会话此后各记各的。 */
    brief: briefDefaultOn(),
    briefTab: "",
    messages: [],
    archived: false,
    updatedAt: Date.now(),
    /* 新会话的正文就在内存里（没有正文要读回）；直接标脏，让索引立刻带上它 ——
       否则左栏在合并窗口（AGENT_SAVE_MS）内会少一行（用户点了「新会话」却看不到它）。 */
    _lcLoaded: true,
    _lcDirty: true,
  };
  /* 本次需求：新建会话就按**当前画布的工作目录**冻结一次（开发项目根 > 画布目录 >
     应用默认目录），而不是让空 workspace 每轮现算、落到应用默认目录。 */
  agentFreezeSessionWorkspace(st);
  list.unshift(st);
  S.agentActiveId = st.id;
  agentMarkSessionDirty(st.id);
  return st;
}
/* ── 契约会话通用装配（开发 / 细化 / 问询 / 工具·函数开发 / 长任务引导共用） */
function agentContractSession(opts) {
  opts = opts || {};
  const st = newAgentSession();
  if (String(opts.title || "").trim()) st.title = String(opts.title).trim();
  /* 标题锁死：契约会话的名字是入口的固定口径，不让首轮自动命名改成正文前 20 字 */
  st.titleLocked = true;
  st.titleAuto = false;
  st.canvasWfId = String(opts.canvasWfId || currentVisibleWfId() || "");
  /* 「允许读画布」本次会话放开（Gate A 关掉）；「与画布无关」档（Gate B）不适用于契约会话 */
  st.noCanvasRead = opts.allowCanvas === false;
  st.canvasFree = false;
  /* 工作目录冻结：按**这张会话所属的画布**重解析一次（newAgentSession 刚按前台算过，
     显式传了别的 canvasWfId 时那份不算数）；调用方给了目录就用它的。 */
  st.workspace = "";
  if (opts.workspace != null) agentSetSessionWorkspace(st, opts.workspace);
  else agentFreezeSessionWorkspace(st);
  if (opts.provider) st.provider = String(opts.provider);
  if (opts.model != null) st.model = String(opts.model || "");
  if (opts.effort) st.effort = String(opts.effort);
  st._devContract = String(opts.contract || "");
  const kick = String(opts.kick || "").trim();
  if (kick) st.messages.push({ role: "user", content: kick, _src: "dev-node", at: Date.now() });
  return st;
}
/* 契约会话起一轮（或重新起本轮）：先落盘再发。
   空文本 + _devContract 标记 = 「按契约跑这条会话里的那条关键输入」，不追加新消息。 */
async function agentContractRound(st, opts) {
  opts = opts || {};
  if (!st || !st.id) return null;
  await agentTouchSession();
  return agentSessionSend(
    "",
    Object.assign({ _devContract: true, sessionId: st.id }, opts.send || {}),
  );
}
async function archiveAgentSession(id, archived) {
  const list = agentSessions();
  const s = list.find((x) => x.id === id);
  if (!s) return;
  /* 防误操作:归档前确认(恢复不确认,可随时进行) */
  if (
    archived &&
    !(await confirmDialog(
      I18n.t("归档会话「") + (s.title || I18n.t("新会话")) + I18n.t("」？\n\n会话将收起到底部「已归档」区，可随时恢复。"),
      { title: I18n.t("归档会话"), okText: I18n.t("归档") },
    ))
  )
    return;
  s.archived = archived;
  /* 归档 = 用户主动改会话本身：盖它的时间戳（不是「当前活动会话」那条 —— 归档完
     活动会话可能已经换人，别把别人顶到最前）。 */
  s.updatedAt = Date.now();
  agentMarkSessionDirty(s.id);
  /* 归档 = 这条会话不再接活：它那份计划就地作废（弹窗里就是这么承诺的），
     恢复会话后不会再冒出一份「可以继续跑」的旧清单。 */
  if (archived && s.plan) {
    try {
      if (typeof planDrop === "function") planDrop(s, "archived");
      else {
        delete s._planExec;
        s.plan = null;
      }
    } catch (_) {}
  }
  if (archived && S.agentActiveId === id) {
    const next = list.find((x) => !x.archived && x.id !== id);
    S.agentActiveId = next ? next.id : "";
    if (!next) {
      /* 全部归档:自动新建一个活动会话 */
      newAgentSession();
    }
  }
  await persistAgentSession();
  renderAgentSessionSidebar();
  renderAgentSession();
}

