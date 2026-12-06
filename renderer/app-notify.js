/* renderer/app-notify.js — 任务完成提醒（系统通知 + 应用内完成卡片）
 *
 * 本次需求：会话 / 模型任务跑完时，不只是响一声，还要**在用户看不到窗口时也能收到**。
 * 口径（与用户共识一一对应）：
 *   · 触发：智能会话 / Agent 一轮完成、媒体产物完成（图 / 视频 / 音乐 / 语音，不管来源是
 *     独立媒体节点还是画布上的超级节点 / 工作流）、模型停下来等你回应（提问 / 审批）；
 *     函数 / 执行节点那种毫秒级短活、被用户手动停止的、子代理行都不提醒。
 *   · 时机：只在应用不在前台（最小化 / 已收托盘 / 被别的窗口盖住）时弹。
 *   · 聚合：沿用完成音的 500ms 合并窗，窗内多项合成一条「N 项任务已完成」。
 *   · 文案：标题 = 任务名（会话标题 / 节点名 / 产物类型）；正文 = 最后一段回复首句或产物文件名。
 *   · 点击：恢复主窗并跳到来源（复用运行队列的 jumpRunQueueItem 跳转口径）；
 *     系统通知那条路由主进程转回来（notify:click），卡片这条就地跳。
 *   · 与应用内音效共存：声音仍由 app-db.js 的 playTaskDoneSound 发，这里只管弹。
 *   · 设置项：S.config.dsh.donePopup（默认开；只管弹窗，不管音效）。
 *
 * 为什么挂在这里而不是逐条埋钩子：完成判定的唯一收口是 app-db.js 的 dshRunQueueDoneCheck
 * （运行队列前后对比），它一处就覆盖了会话 / 节点 / 媒体 / 批处理。本文件只提供两个入口
 * （notifyTaskDone / notifyWaitingForUser），判定与副作用分开。
 */
(function () {
  "use strict";

  const MERGE_MS = 500; /* 与 DSH_DONE_SOUND_MERGE_MS 同口径：并行收尾合成一条 */
  const CARD_TTL_MS = 8000; /* 用户口径：约 8 秒后自动消失，悬停时暂停计时 */
  const CARD_MAX = 3; /* 卡片最多堆 3 张，多了先撤最老的，避免糊住右下角 */
  /* 收在托盘期间产生的卡片，用户可能很久以后才回到窗口：超过这个岁数就不再补弹，
     免得「一小时前的完成提示」在回来后突然冒出来（系统通知那条已经尽责了）。 */
  const CARD_STALE_MS = 10 * 60 * 1000;
  /* 等本轮语音播报稿落地的上限：通知正文要跟着播报走（同一句话），
     但等待也不能把「任务完成」这件事拖到用户以为没提醒（见 flush）。 */
  const SPOKEN_WAIT_MS = 6000;

  let batch = [];
  let batchTimer = null;
  let trayLastCount = -1;
  const cards = []; /* { el, timer, remain, startedAt } */

  function dshCfg() {
    try {
      return (S && S.config && S.config.dsh) || {};
    } catch (_) {
      return {};
    }
  }

  function popupOn() {
    return dshCfg().donePopup !== false;
  }

  /* 应用此刻是否「用户看不到」：页面不可见（收到托盘 / 最小化）或页面在但没焦点（被盖住）。
     document.hasFocus() 在 Electron 隐藏窗口时一定是 false；两条并起来判更稳。 */
  function userAway() {
    try {
      if (typeof document === "undefined") return false;
      if (document.visibilityState !== "visible") return true;
      return !document.hasFocus();
    } catch (_) {
      return false;
    }
  }

  /* ── 从运行队列的快照里挑出「该提醒的完成」────────────────────────────── */
  function mediaOutputName(node) {
    try {
      const p = String(
        (typeof mediaGenOutputRaw === "function" ? mediaGenOutputRaw(node) : "") ||
          (node && node.outputPath) ||
          "",
      ).trim();
      if (!p) return "";
      const base = p.split(/[\\/]/).filter(Boolean).pop() || "";
      return base;
    } catch (_) {
      return "";
    }
  }

  /* 超级节点 / 工具节点里是否有媒体生成后代（工作流跑完出图 / 出片也算媒体产物完成） */
  function subtreeMakesMedia(shell, depth) {
    if (!shell || shell.kind !== "super" || (depth || 0) > 3) return false;
    let kids = [];
    try {
      if (typeof superChildrenOf === "function" && shell.id) kids = superChildrenOf(shell.id) || [];
    } catch (_) {
      kids = [];
    }
    if (!kids.length) return false;
    for (const k of kids) {
      if (!k) continue;
      try {
        if (typeof isMediaGenNode === "function" && isMediaGenNode(k)) return true;
      } catch (_) {}
      if (k.kind === "super" && subtreeMakesMedia(k, (depth || 0) + 1)) return true;
    }
    return false;
  }

  function nodeMakesMedia(node) {
    if (!node) return false;
    try {
      if (typeof isMediaGenNode === "function" && isMediaGenNode(node)) return true;
    } catch (_) {}
    return subtreeMakesMedia(node, 0);
  }

  function clip(s, n) {
    const t = String(s || "")
      .replace(/\s+/g, " ")
      .trim();
    return t.length > n ? t.slice(0, n) + "…" : t;
  }

  /* 播报正文（用户口径：IM 播报要写**完整正文**，不是半句话 —— 截断是「半句话」的根因）。
     剥掉代码块（``` / ~~~ / 未闭合）与工具行（🔧，与 app-db.js 的 stripToolLines 同一判据），
     行内空白压成一个空格，**换行原样保留**；空行不留（IM 上每行都是有用的信息）。 */
  function fullBody(rawText) {
    return String(rawText || "")
      .replace(/```[\s\S]*?(?:```|$)/g, " ")
      .replace(/~~~[\s\S]*?(?:~~~|$)/g, " ")
      .split(/\r?\n/)
      .filter((l) => !/^\s*🔧/.test(l))
      .map((l) => l.replace(/[ \t\u00a0]+/g, " ").trim())
      .filter(Boolean)
      .join("\n");
  }

  /* 会话最后一段回复：优先用**本轮真实播报的那句话**（msg._tts，见 renderer/app-tts.js
     的 onTurnEnd 回调），没有播报才回落到首句 —— 任务栏通知与语音播报必须是同一句话
     （用户口径：通知内容应与播报内容一致）。同时把 spoken（已就绪的播报稿）与 raw
     （正文原文）带出去：flush 用 raw 去等那一句、用 spoken 判断还需不需要等。
     full = 完整正文（剥代码块与工具噪声、保留换行）：IM 播报用它，语音与任务栏仍用
     body 那句短摘要（口径不变）。 */
  function sessionSpeech(st) {
    try {
      const msgs = (st && st.messages) || [];
      for (let i = msgs.length - 1; i >= 0; i--) {
        const m = msgs[i];
        if (!m || m.role !== "assistant") continue;
        const rawText = String(m.content || "");
        const full = fullBody(rawText);
        const spoken = String(m._tts || "")
          .replace(/\s+/g, " ")
          .trim();
        if (spoken) return { body: clip(spoken, 90), spoken, raw: rawText, full };
        const raw = rawText
          .replace(/```[\s\S]*?```/g, " ")
          .replace(/[#*`>_~|-]/g, " ")
          .replace(/\s+/g, " ")
          .trim();
        if (!raw) continue;
        const first = raw.split(/[。！？!?\n]/)[0] || raw;
        return { body: clip(first, 60), spoken: "", raw: rawText, full };
      }
    } catch (_) {}
    return { body: "", spoken: "", raw: "", full: "" };
  }

  /* 播报里要写的「项目文件夹」（用户口径：播报必须带项目文件夹 / 会话标题 / 简报内容）。
     会话侧走 agentWorkspaceInfo（手填 > 所属画布项目根 > 默认，与界面同一真源）；
     画布节点 / 媒体产物侧按**它自己那条记录**的画布取（rec.wfId，不退回前台画布 ——
     用户此刻可能正看着另一张图）。解析不出来就回空串，交给上层写「未设置目录」，不编路径。 */
  function folderOfSession(st) {
    try {
      if (st && typeof agentWorkspaceInfo === "function")
        return String(agentWorkspaceInfo(st).path || "").trim();
    } catch (_) {}
    return "";
  }
  function folderOfCanvas(wfId) {
    try {
      const wf =
        wfId && typeof canvasWfByIdLoaded === "function" ? canvasWfByIdLoaded(String(wfId)) : null;
      if (!wf) return "";
      if (typeof canvasProjectRoot === "function") {
        const root = canvasProjectRoot(wf);
        if (root && root.path) return String(root.path).trim();
      }
      if (typeof canvasWorkspaceDirOf === "function")
        return String(canvasWorkspaceDirOf(wf) || "").trim();
    } catch (_) {}
    return "";
  }

  /* 开发块 / 工具节点的「绑定会话」在运行队列里被折进那一行（type=dev / node），
     不会有独立的 session 行（见 app.js collectRunQueueAll 的注释）。它们是真正的
     Agent 会话，跑完也该提醒 —— 会话 id 记在节点上，按最近的先找。 */
  function boundSessionRec(node, rec) {
    if (!node) return null;
    const ids = [];
    try {
      if (node.agentSessionId) ids.push(String(node.agentSessionId));
      if (Array.isArray(node.devSessionIds)) ids.push.apply(ids, node.devSessionIds);
      if (node.devSuggestSessionId) ids.push(String(node.devSuggestSessionId));
      if (Array.isArray(node.toolDevSessionIds)) ids.push.apply(ids, node.toolDevSessionIds);
      if (Array.isArray(node.fnDevSessionIds)) ids.push.apply(ids, node.fnDevSessionIds);
    } catch (_) {}
    if (!ids.length) return null;
    if (typeof agentSessionById !== "function") return null;
    for (const id of ids) {
      let st = null;
      try {
        st = agentSessionById(String(id));
      } catch (_) {}
      if (!st) continue;
      const sp = sessionSpeech(st);
      return {
        title: clip(st.title || rec.title || I18n.t("会话"), 48),
        folder: folderOfSession(st),
        body: sp.body || I18n.t("这一轮已经跑完了"),
        full: sp.full || "",
        spoken: sp.spoken,
        raw: sp.raw,
        /* 这条播报属于哪条会话：手机「继续」要派给谁，只认这个 id（im-bridge 的 out 审计行
           也记它）—— 没有它，手机上根本无从知道该把下一轮交给哪条会话。 */
        sessionId: String(st.id || ""),
        jump: { type: "session", id: String(st.id) },
      };
    }
    return null;
  }

  /* 队列快照 → { title, body, jump }；不合格（不在提醒范围）返回 null */
  function recOf(rec) {
    if (!rec) return null;
    const type = String(rec.type || "");
    if (type === "subagent") return null; /* 与父会话同时收尾，提醒会重复 */
    if (type === "session") {
      let st = rec.sess || null;
      if (!st && typeof agentSessionById === "function") {
        try {
          st = agentSessionById(rec.id);
        } catch (_) {}
      }
      const title = clip((st && st.title) || rec.title || I18n.t("会话"), 48);
      const sp = sessionSpeech(st);
      return {
        title,
        folder: folderOfSession(st),
        body: sp.body || I18n.t("这一轮已经跑完了"),
        full: sp.full || "",
        spoken: sp.spoken,
        raw: sp.raw,
        /* 会话 id 取解析出来的那条（rec.id 只是队列快照里的 id，拿不到 st 时才回落） */
        sessionId: String((st && st.id) || rec.id || ""),
        jump: { type: "session", id: String((st && st.id) || rec.id || "") },
      };
    }
    if (type === "media") {
      /* 租用云端算力执行的媒体节点：完成后不必播报（用户口径） */
      if (rec.node && rec.node.useCloudCompute) return null;
      const name = mediaOutputName(rec.node);
      return {
        title: clip(rec.title || I18n.t("媒体生成"), 48),
        folder: folderOfCanvas(rec.wfId),
        body: name || I18n.t("产物已生成"),
        jump: {
          type: "node",
          id: String(rec.id || ""),
          wfId: String(rec.wfId || ""),
          crossWf: !!rec.crossWf,
        },
      };
    }
    if (type === "node" || type === "dev") {
      if (rec.node && rec.node.useCloudCompute) return null;
      /* 先看它名下有没有正在收尾的绑定会话（开发块 / 工具节点 / 函数节点的开发会话） */
      const sessRec = boundSessionRec(rec.node, rec);
      if (sessRec) return sessRec;
      /* 画布节点本身不提醒；但超级节点 / 工作流里跑出图、跑出片的算「媒体产物完成」 */
      if (!nodeMakesMedia(rec.node)) return null;
      const name = mediaOutputName(rec.node);
      return {
        title: clip(rec.title || I18n.t("媒体生成"), 48),
        folder: folderOfCanvas(rec.wfId),
        body: name || I18n.t("产物已生成"),
        jump: {
          type: "node",
          id: String(rec.id || ""),
          wfId: String(rec.wfId || ""),
          crossWf: !!rec.crossWf,
        },
      };
    }
    return null;
  }

  /* ── 应用内完成卡片（系统通知被系统勿扰拦掉时的兜底）──────────────────── */
  function stackEl() {
    let el = document.getElementById("notifyStack");
    if (el) return el;
    if (typeof document === "undefined" || !document.body) return null;
    el = document.createElement("div");
    el.id = "notifyStack";
    el.className = "notify-stack";
    /* aria-live：读屏用户也能收到「任务完成」这件事（这条提醒本身就是无障碍需求） */
    el.setAttribute("aria-live", "polite");
    document.body.appendChild(el);
    return el;
  }

  function dropCard(entry, immediate) {
    const i = cards.indexOf(entry);
    if (i >= 0) cards.splice(i, 1);
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    if (!entry.el) return;
    if (immediate) {
      try {
        entry.el.remove();
      } catch (_) {}
      return;
    }
    try {
      entry.el.classList.add("notify-card-out");
      setTimeout(() => {
        try {
          entry.el.remove();
        } catch (_) {}
      }, 180);
    } catch (_) {}
  }

  function startCardTimer(entry) {
    if (!entry || entry.timer) return;
    if (typeof document === "undefined" || document.visibilityState !== "visible") return;
    entry.startedAt = Date.now();
    entry.timer = setTimeout(() => {
      entry.timer = null;
      dropCard(entry, false);
    }, Math.max(400, entry.remain || CARD_TTL_MS));
  }

  function pauseCard(entry) {
    if (!entry || !entry.timer) return;
    clearTimeout(entry.timer);
    entry.timer = null;
    const spent = Date.now() - (entry.startedAt || Date.now());
    entry.remain = Math.max(400, (entry.remain || CARD_TTL_MS) - spent);
  }

  function pushCard(rec, merged) {
    const host = stackEl();
    if (!host) return;
    while (cards.length >= CARD_MAX) dropCard(cards[0], true);

    const el = document.createElement("div");
    el.className = "notify-card";
    el.tabIndex = 0;
    el.setAttribute("role", "button");
    el.title = merged ? I18n.t("点击查看详情") : I18n.t("点击定位到该任务");

    const hd = document.createElement("div");
    hd.className = "notify-card-hd";
    const dot = document.createElement("span");
    dot.className = "notify-card-dot";
    const title = document.createElement("span");
    title.className = "notify-card-title";
    title.textContent = rec.title;
    const x = document.createElement("button");
    x.className = "notify-card-x";
    x.type = "button";
    x.title = I18n.t("关闭");
    x.textContent = "✕";
    x.onclick = (ev) => {
      try {
        ev.stopPropagation();
      } catch (_) {}
      dropCard(entry, false);
    };
    hd.appendChild(dot);
    hd.appendChild(title);
    hd.appendChild(x);

    const body = document.createElement("div");
    body.className = "notify-card-body";
    body.textContent = rec.body || "";

    el.appendChild(hd);
    if (rec.body) el.appendChild(body);
    host.appendChild(el);

    const entry = { el, timer: null, remain: CARD_TTL_MS, startedAt: 0, createdAt: Date.now() };
    cards.push(entry);
    el.onmouseenter = () => pauseCard(entry);
    el.onmouseleave = () => startCardTimer(entry);
    const jump = () => {
      dropCard(entry, true);
      jumpTo(rec.jump);
    };
    el.onclick = jump;
    el.onkeydown = (ev) => {
      if (ev && (ev.key === "Enter" || ev.key === " ")) {
        ev.preventDefault();
        jump();
      }
    };
    startCardTimer(entry);
    return entry;
  }

  /* 页面重新可见（从托盘唤起 / 从最小化回来）：把还没到期的卡片重新开始计时 ——
     前台弹的时候它可能整段计时都处在隐藏态，白白过期等于没提醒。 */
  function rearmCards() {
    if (typeof document === "undefined") return;
    if (document.visibilityState !== "visible") {
      for (const c of cards) pauseCard(c);
      return;
    }
    for (const c of cards.slice()) {
      if (Date.now() - (c.createdAt || 0) > CARD_STALE_MS) dropCard(c, true);
      else startCardTimer(c);
    }
  }

  try {
    if (typeof document !== "undefined" && document.addEventListener) {
      document.addEventListener("visibilitychange", rearmCards);
      window.addEventListener("focus", rearmCards);
    }
  } catch (_) {}

  /* ── 跳转（复用运行队列的口径）────────────────────────────────────────── */
  async function jumpTo(jump) {
    if (!jump || !jump.type) return;
    try {
      if (jump.type === "session") {
        const st =
          typeof agentSessionById === "function" ? agentSessionById(String(jump.id || "")) : null;
        if (typeof jumpRunQueueItem === "function")
          return await jumpRunQueueItem({ type: "session", id: String(jump.id || ""), sess: st });
        return;
      }
      const id = String(jump.id || "");
      const node =
        (typeof runQueueLookupNode === "function" ? runQueueLookupNode(id) : null) ||
        (typeof nodeById === "function" ? nodeById(id) : null);
      if (typeof jumpRunQueueItem === "function")
        return await jumpRunQueueItem({
          type: "node",
          id,
          node,
          wfId: String(jump.wfId || ""),
          crossWf: !!jump.crossWf,
        });
    } catch (_) {}
  }

  /* IM 远控会话（手机那条通道自己的会话）的 id：内核在 ensure 时写进 S._imAgentSid，
     面板刷新 status 时也会补写一份（见 app-im-bridge.js 的 refresh）。 */
  function imSelfSid() {
    try {
      return String((typeof S !== "undefined" && S && S._imAgentSid) || "").trim();
    } catch (_) {
      return "";
    }
  }

  /* ── 对外入口 ─────────────────────────────────────────────────────────── */
  /* 完成批处理：dshRunQueueDoneCheck 每判定出一批就调一次；500ms 内的后续批次并进同一条。 */
  function notifyTaskDone(recs) {
    /* ① 微信 / QQ 播报（本轮需求）：**先于** popupOn / userAway 两道闸 ——
       手机播报与「窗口在不在前台」无关，也不跟「应用内完成弹窗」那个开关绑在一起
       （播报有自己的总开关，在主进程 im-bridge 的配置里）。失败一律静默：提醒不能反噬主流程。 */
    try {
      if (Array.isArray(recs) && recs.length && window.MTNodeIm && typeof window.MTNodeIm.push === "function") {
        const items = [];
        /* IM 远控会话**自己**跑完不播报：它这一轮的答复已经由 app-im-agent 的 runSelf
           直接回推给手机（sendAnswer），再走一遍「任务完成」播报，手机上就是同一次答复
           收到两条 —— 用户口径：这条会话完成时不要播报。按会话 id 摘，不按标题猜；
           一批里混着别的会话时只摘它这一项，剩下的照常播。 */
        const selfSid = imSelfSid();
        const now = Date.now();
        /* 画布播报开关（面板上那颗，配置里 canvasBroadcast，默认开）：关掉后画布上的
           模型节点（视频 / 图片 / 语音…）跑完不再往手机推 —— 只看会话完成。
           判据取 n.jump.type：'node' = 画布节点完成，'session' = 会话完成（照旧播报）。 */
        let canvasOn = true;
        try {
          if (window.MTNodeIm && typeof window.MTNodeIm.canvasBroadcastOn === "function")
            canvasOn = window.MTNodeIm.canvasBroadcastOn() !== false;
        } catch (_) {}
        for (const r of recs) {
          const n = recOf(r);
          if (!n) continue;
          if (!canvasOn && n.jump && n.jump.type === "node") continue;
          if (selfSid && String(n.sessionId || "") === selfSid) continue;
          /* 手机路由派给某桌面会话且正在直等该轮结果回推时，跳过重复的任务完成播报 */
          const sess = r && r.sess;
          if (sess && (sess._imDispatchSilent || (sess._imAnsweredAt && now - sess._imAnsweredAt < 4000))) continue;
          items.push(n);
        }
        if (items.length === 1) {
          window.MTNodeIm.push({
            title: items[0].title,
            folder: items[0].folder,
            brief: items[0].body || items[0].spoken || "",
            /* 单条播报写**完整正文**（本次需求）：brief 那句短摘要仍留给语音 / 任务栏，
               手机上的 IM 播报用 full，不再被截成半句话。 */
            full: items[0].full || items[0].body || items[0].spoken || "",
            /* 会话 id 一起推给主进程：审计行落盘后，手机消息的默认路由才查得到
               「最近一条播报是哪条会话」，不用在渲染层再记一份。 */
            sessionId: items[0].sessionId || "",
          });
        } else if (items.length > 1) {
          /* 一批同时收尾（并行节点 / 批处理）合成一条，别把手机刷成 N 条。
             项目文件夹去重后最多列 3 个（并行任务通常来自同一张画布）。 */
          const folders = [];
          for (const x of items) {
            const f = String(x.folder || "").trim();
            if (f && folders.indexOf(f) < 0) folders.push(f);
          }
          window.MTNodeIm.push({
            title: I18n.t("{n} 项任务已完成", { n: items.length }),
            folder: folders.slice(0, 3).join("；") + (folders.length > 3 ? " …" : ""),
            brief: items
              .map((x) => x.title)
              .slice(0, 5)
              .join("、"),
          });
        }
      }
    } catch (_) {}
    if (!popupOn()) return;
    if (!Array.isArray(recs) || !recs.length) return;
    let added = 0;
    for (const r of recs) {
      const n = recOf(r);
      if (!n) continue;
      batch.push(n);
      added++;
    }
    if (!added) return;
    if (batchTimer) return;
    batchTimer = setTimeout(() => {
      batchTimer = null;
      const list = batch;
      batch = [];
      /* flush 现在是 async（要等本轮语音播报稿落地）：失败也不能变成 unhandled rejection，
         提醒本身丢了就丢了，别把整页 console 刷红 */
      Promise.resolve()
        .then(() => flush(list))
        .catch(() => {});
    }, MERGE_MS);
  }

  async function flush(list) {
    if (!popupOn() || !list || !list.length) return;
    /* 时机口径：只在应用不在前台时提醒（用户正盯着看的时候不打扰） */
    if (!userAway()) return;
    const one = list.length === 1 ? list[0] : null;
    /* 单条会话完成、语音播报正在出稿：等那一句落地（最多 SPOKEN_WAIT_MS）再做正文 ——
       任务栏通知上写的与播报念的必须是同一句话（用户口径：通知内容应与播报内容一致）。
       语音没开 / 播报稿已就绪 / 不是会话完成 → 不等，立刻发。 */
    if (
      one &&
      one.raw &&
      !one.spoken &&
      window.MTNodeTts &&
      typeof window.MTNodeTts.isOn === "function" &&
      window.MTNodeTts.isOn() &&
      typeof window.MTNodeTts.awaitSpokenFor === "function"
    ) {
      try {
        const sp = await window.MTNodeTts.awaitSpokenFor(one.raw, SPOKEN_WAIT_MS);
        if (sp) one.body = clip(sp, 90);
      } catch (_) {}
      if (!popupOn()) return;
    }
    const title = one ? one.title : I18n.t("{n} 项任务已完成", { n: list.length });
    let body;
    if (one) body = one.body;
    else {
      const names = list.map((x) => x.title).slice(0, 3).join("、");
      body = names + (list.length > 3 ? " …" : "");
    }
    /* ① 系统通知（Windows 操作中心，最小化 / 收托盘时唯一的可见提醒） */
    try {
      if (window.api && typeof window.api.notifyShow === "function")
        window.api.notifyShow({ title, body, jump: one ? one.jump : null });
    } catch (_) {}
    /* ② 应用内卡片兜底（系统勿扰 / 开发态通知不弹时仍然看得见） */
    pushCard({ title, body, jump: one ? one.jump : null }, !one);
  }

  /* 模型停下来等你回应（提问 / 审批卡）：非前台时同样发一条系统通知。
     应用内卡片不重复做 —— 提问卡本身就在界面上（renderer/app-db.js 的 ix 面板）。 */
  function notifyWaitingForUser(kind, data, src) {
    if (!popupOn()) return;
    if (!userAway()) return;
    try {
      const label = (src && src.label) || "";
      const isApproval = String(kind || "").indexOf("approval") >= 0;
      const title = (label ? clip(label, 40) + " · " : "") +
        (isApproval ? I18n.t("等待你确认") : I18n.t("等待你回应"));
      let body = "";
      try {
        const qs = (data && data.questions) || [];
        const q0 = qs[0];
        body = String((q0 && (q0.question || q0.prompt || q0.title)) || (data && data.message) || "");
      } catch (_) {}
      if (!body) body = I18n.t("模型停在这一步，等你回答后才继续");
      window.api.notifyShow({ title, body: clip(body, 90), jump: null });
    } catch (_) {}
  }

  /* 托盘「运行中任务数」/「全部终止运行」的可用性：只在数量变化时上报一次 */
  function notifySyncTrayRunning(n) {
    const v = Math.max(0, Number(n) || 0);
    if (v === trayLastCount) return;
    trayLastCount = v;
    try {
      if (window.api && typeof window.api.traySetRunning === "function")
        window.api.traySetRunning(v);
    } catch (_) {}
  }

  /* 主进程侧两条通道：点系统通知 → 跳来源；托盘菜单「全部终止运行」→ stopAllRuns */
  try {
    if (window.api && typeof window.api.onNotifyClick === "function")
      window.api.onNotifyClick((jump) => jumpTo(jump));
    if (window.api && typeof window.api.onTrayStopAll === "function")
      window.api.onTrayStopAll(() => {
        try {
          if (typeof stopAllRuns === "function") stopAllRuns();
        } catch (_) {}
      });
  } catch (_) {}

  window.MTNodeNotify = {
    notifyTaskDone,
    notifyWaitingForUser,
    notifySyncTrayRunning,
    userAway,
    jumpTo,
  };
})();

/* 具名全局：app-db.js / app.js 按名字调用（本仓渲染层就是这套全局函数口径） */
function notifyTaskDone(recs) {
  try {
    window.MTNodeNotify.notifyTaskDone(recs);
  } catch (_) {}
}
function notifyWaitingForUser(kind, data, src) {
  try {
    window.MTNodeNotify.notifyWaitingForUser(kind, data, src);
  } catch (_) {}
}
function notifySyncTrayRunning(n) {
  try {
    window.MTNodeNotify.notifySyncTrayRunning(n);
  } catch (_) {}
}
