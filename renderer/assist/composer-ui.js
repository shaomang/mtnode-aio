/* renderer/assist/composer-ui.js — 自 renderer/app-assist.js 拆分 */
/* ===================== dsh web composer（模型 / 命令 / 工作区 下拉） ===================== */
function closeAgentMenus() {
  /* 助手栏「模式」菜单（#assistModeMenu · 本次需求）与会话侧同族：互斥收起必须把它
     也带上，否则两只菜单会同时开着叠在输入区上。 */
  [
    "agentModelMenu",
    "agentCmdMenu",
    "agentToolsMenu",
    "agentModeMenu",
    "assistModeMenu",
    /* 本次需求新增的助手栏浮层（模型 / 工作区 / 技能 / 工具）与「模式」同族：
       全栏同时只开一只，互斥收起必须把它们也带上。 */
    "assistModelMenu",
    "assistWsMenu",
    "assistToolsMenu",
    "assistCmdMenu",
  ].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.hidden = true;
  });
}
/* 只收会话输入框那一族（模型 / 命令 / 工具 / 模式）：点输入框外面时由 app-boot 那条 */
function closeComposerMenus() {
  ["agentModelMenu", "agentCmdMenu", "agentToolsMenu", "agentModeMenu"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.hidden = true;
  });
}
function openAgentMenu(id) {
  closeAgentMenus();
  const el = document.getElementById(id);
  if (el) el.hidden = false;
}
/* ── 助手栏浮层的通用落点（本次需求：身份菜单 / 模型 / 工作区 / 工具 / 技能 与「模式」同款） */
function placeAssistMenuById(menuId, triggerId) {
  const menu = document.getElementById(menuId);
  const trig = document.getElementById(triggerId);
  const pane = document.getElementById("assistPane");
  if (!menu || !trig || !pane || menu.hidden) return;
  const op = menu.offsetParent;
  const base = op && op.getBoundingClientRect ? op.getBoundingClientRect() : pane.getBoundingClientRect();
  const tr = trig.getBoundingClientRect();
  if (!base.width || !tr.width) return;
  const GAP = 6;
  const PAD = 8;
  /* 宽度：先清掉上一次写死的宽度，量这份菜单**自己的**自然宽（.agent-menu 240 /
     技能三列 560 / 工具 320 都由 CSS 定），再夹进助手栏可用宽 —— 窄栏里最宽也就是整栏宽，
     宽栏里技能菜单不必被压成一条。 */
  menu.style.width = "";
  const maxW = Math.max(180, Math.round(base.width - PAD * 2));
  const natural = Math.round(menu.offsetWidth || 0);
  const width = Math.max(180, Math.min(maxW, natural || 240));
  const left = Math.max(PAD, Math.min(tr.left - base.left, base.width - PAD - width));
  menu.style.width = width + "px";
  menu.style.left = Math.round(left) + "px";
  const want = Math.min(Math.round(menu.scrollHeight || menu.offsetHeight || 0) || 440, 440);
  const below = Math.round(base.bottom - tr.bottom - GAP - PAD);
  const above = Math.round(tr.top - base.top - GAP - PAD);
  const down = below >= want || below >= above;
  menu.style.maxHeight = Math.max(120, Math.min(440, down ? below : above)) + "px";
  if (down) {
    menu.style.top = Math.round(tr.bottom - base.top + GAP) + "px";
    menu.style.bottom = "auto";
  } else {
    menu.style.top = "auto";
    menu.style.bottom = Math.round(base.bottom - tr.top + GAP) + "px";
  }
}
/* ── 助手栏「模式」菜单的落点（本次开发需求 · 用户报障「打开后被完全遮挡在上方」） */
function placeAssistModeMenu() {
  const menu = document.getElementById("assistModeMenu");
  const trig = document.getElementById("assistModeTrigger");
  const pane = document.getElementById("assistPane");
  if (!menu || !trig || !pane || menu.hidden) return;
  const op = menu.offsetParent;
  const base = op && op.getBoundingClientRect ? op.getBoundingClientRect() : pane.getBoundingClientRect();
  const tr = trig.getBoundingClientRect();
  /* 栏没显示 / 量不到（display:none 时全是 0）：保持 CSS 缺省，不写死 0px 的坏落点 */
  if (!base.width || !tr.width) return;
  const GAP = 6; /* 与按钮的间距 */
  const PAD = 8; /* 与助手栏左右 / 底边的留白 */
  const width = Math.max(180, Math.min(320, Math.round(base.width - PAD * 2)));
  const left = Math.max(PAD, Math.min(tr.left - base.left, base.width - PAD - width));
  menu.style.width = width + "px";
  menu.style.left = Math.round(left) + "px";
  /* 内容真高（scrollHeight 不受 max-height 夹取影响），上限与会话侧一致 */
  const want = Math.min(Math.round(menu.scrollHeight || menu.offsetHeight || 0) || 440, 440);
  const below = Math.round(base.bottom - tr.bottom - GAP - PAD);
  const above = Math.round(tr.top - base.top - GAP - PAD);
  const down = below >= want || below >= above;
  menu.style.maxHeight = Math.max(120, Math.min(440, down ? below : above)) + "px";
  if (down) {
    menu.style.top = Math.round(tr.bottom - base.top + GAP) + "px";
    menu.style.bottom = "auto";
  } else {
    menu.style.top = "auto";
    menu.style.bottom = Math.round(base.bottom - tr.top + GAP) + "px";
  }
}
/* Esc 收起 + 助手栏 / 窗口尺寸变化时跟着重算落点（只挂一次；菜单没开就直接返回）。 */
let _assistModeWatchersOn = false;
function bindAssistModeMenuWatchers() {
  if (_assistModeWatchersOn) return;
  _assistModeWatchersOn = true;
  document.addEventListener("keydown", (ev) => {
    if (!ev || (ev.key !== "Escape" && ev.key !== "Esc")) return;
    const menu = document.getElementById("assistModeMenu");
    if (menu && !menu.hidden) closeAgentMenus();
  });
  window.addEventListener("resize", () => placeAssistModeMenu());
}
function openAssistModeMenu() {
  const el = document.getElementById("assistModeMenu");
  if (!el) return;
  buildAgentModeMenu("assistModeMenu", assistModeEntries, paintAssistModeChip);
  openAgentMenu("assistModeMenu");
  placeAssistModeMenu();
  bindAssistModeMenuWatchers();
}

/* ══════════ 助手栏：会话身份行 / chip 行 / 运行区折叠行（本次需求 · 与原生会话对齐） */

/* 本栏自己的浮层清单（互斥收起与 Esc 共用一份） */
const ASSIST_MENU_ID_LIST = [
  "assistModelMenu",
  "assistWsMenu",
  "assistToolsMenu",
  "assistCmdMenu",
  "assistModeMenu",
];

/* 开 / 合一只浮层：开着就收起，关着就先建再开。builder 可以是 async（技能菜单要读技能表）。
   不监听外部点击 —— 仓内约定：带输入的浮层一律 persistent，关闭只走按钮 / ✕ / Esc / 再点一次。 */
async function openAssistChipMenu(menuId, triggerId, builder) {
  const el = document.getElementById(menuId);
  if (!el) return;
  if (!el.hidden) {
    el.hidden = true;
    return;
  }
  if (typeof builder === "function") {
    try {
      await builder();
    } catch (_) {}
  }
  openAgentMenu(menuId);
  placeAssistMenuById(menuId, triggerId);
}

function assistRepositionMenus() {
  placeAssistMenuById("assistModeMenu", "assistModeTrigger");
  placeAssistMenuById("assistModelMenu", "assistModelChip");
  placeAssistMenuById("assistWsMenu", "assistWsChip");
  placeAssistMenuById("assistToolsMenu", "assistToolsChip");
  placeAssistMenuById("assistCmdMenu", "assistCmdChip");
}

/* 栏窄档：八枚 chip 的中文标签加起来放不下整栏时只留图标（全名在 title 里）。
   720px = 八枚的「图标 + 内边距 + 间距」与两条带值的文字（工作目录名 104 / 模型名 132，
   都带省略上限）都摆得下的宽度；栏宽可拖，拖宽了自动回到带字。**永不换行**（用户口径）。 */
function syncAssistChipsCompact() {
  const chips = document.getElementById("assistChips");
  const pane = document.getElementById("assistPane");
  if (!chips || !pane) return;
  const w = pane.clientWidth || 0;
  chips.classList.toggle("compact", w > 0 && w < 720);
}

/* 模型 chip 的摘要：只显示模型名（用户口径：不再拼「纯净 / 预设」这类档位字样，
   档位进菜单看即可） */
function assistModelChipLabel() {
  let name = "";
  try {
    const sel = document.getElementById("assistModelSel");
    const opt = sel && sel.selectedOptions && sel.selectedOptions[0];
    name = opt && opt.textContent ? String(opt.textContent).trim() : "";
  } catch (_) {}
  if (!name) name = String(assistOpt("model") || "");
  return name;
}

/* chip 行的状态回显（每次面板重绘都刷一遍）：工作区目录名 / 模型摘要 / 压缩态 / 是否压过 /
   工具限制数（读的都是原生那几份同一真源，改哪边两边一起变）。 */
function paintAssistChips() {
  const st = assistBoundSession();
  const wsChip = document.getElementById("assistWsChip");
  const wsText = document.getElementById("assistWsChipText");
  if (wsChip) {
    const shown = assistDisplayWorkspace();
    if (wsText) wsText.textContent = shown ? wsGroupOf(shown) : I18n.t("选择工作区");
    const canvasShown = st ? sessionCanvasName(st) : "";
    const tip =
      I18n.t("生效工作目录：") +
      (shown || I18n.t("（默认）")) +
      "\n" +
      workspaceInfoNote(assistWorkspaceInfo(st && st.assist ? st : null)) +
      (canvasShown ? "\n" + I18n.t("所属画布：") + canvasShown : "") +
      "\n" +
      I18n.t("点击可改工作目录（手填优先于画布项目根）");
    wsChip.title = tip;
    wsChip.dataset.i18nTitle = tip;
  }
  const mChip = document.getElementById("assistModelChip");
  const mText = document.getElementById("assistModelChipText");
  if (mChip) {
    const val = assistModelChipLabel();
    if (mText) mText.textContent = val;
    const tip = I18n.t("模型提供商 / 预设 / 模型 / 思考强度 / 上下文压缩 / 简报模型") + "：" + val;
    mChip.title = tip;
    mChip.dataset.i18nTitle = tip;
  }
  const cChip = document.getElementById("assistCompactChip");
  if (cChip) {
    const busy = !!(st && st._compacting);
    const running = !busy && !!st && sessionIsRunning(st);
    /* 没有可压缩的内容时同样禁用（本次修复，与输入区那枚同一条判据） */
    const empty = !busy && !running && !compactHasContent(st);
    const key = busy ? "压缩中…" : "压缩上下文";
    const tip = busy
      ? "正在压缩上文…"
      : running
        ? "运行中不可压缩：请等待当前会话结束"
        : empty
          ? "没有可压缩的内容：先在这个会话里聊几句"
          : "压缩上下文：把较早的对话收成一段摘要（会话保留，原文折起来仍可回看）";
    const span = cChip.querySelector(".ach-text");
    if (span) {
      if (span.dataset.i18n !== key) span.dataset.i18n = key;
      span.textContent = I18n.t(key);
    }
    cChip.dataset.i18nTitle = tip;
    cChip.title = I18n.t(tip);
    cChip.disabled = busy || running || empty;
    cChip.classList.toggle("on", busy);
  }
  const vChip = document.getElementById("assistCompactViewChip");
  if (vChip) vChip.hidden = !(st && compactLatestOf(st));
  /* 工具 chip：与原生那枚读同一份逐工具许可（同一套 allow / ask / deny），数量口径一致。
     这里自己算一遍而不是只等 paintAgentToolsChip() —— 那条路在会话视图还没渲染时没有宿主
     元素就提前返回了，助手栏不能因此漏掉回显。 */
  const tChip = document.getElementById("assistToolsChip");
  if (tChip) {
    let n = 0;
    try {
      for (const cat of agentToolCatalog())
        for (const it of cat.items) if (agentToolMode(it.key) !== "allow") n++;
    } catch (_) {}
    tChip.classList.toggle("on", n > 0);
    tChip.title = agentToolPresetStatusText();
    tChip.dataset.i18nTitle = tChip.title;
  }
}

/* ── 头部：会话身份行 ── */
function assistPaintHeader(st) {
  const tEl = document.getElementById("assistTitle");
  const wfEl = document.getElementById("assistWf");
  const whenEl = document.getElementById("assistWhen");
  paintAssistSessionActions(st);
  const title = st ? String(st.title || "").trim() : "";
  if (tEl) tEl.textContent = title || I18n.t("画布助手");
  const canvasShown = st ? sessionCanvasName(st) : "";
  if (wfEl) {
    wfEl.hidden = !canvasShown;
    wfEl.textContent = canvasShown ? "▣ " + canvasShown : "";
    wfEl.title = canvasShown ? I18n.t("所属画布：") + canvasShown : "";
  }
  if (whenEl) {
    const lastAt = st ? sessionLastAt(st) : 0;
    whenEl.hidden = !lastAt;
    whenEl.textContent = lastAt ? I18n.t("最后对话：") + formatRelTime(lastAt) : "";
    whenEl.title = lastAt ? I18n.t("最后对话：") + formatMsgStamp(lastAt) : "";
  }
  /* 切会话 / 重绘头部时同步这条会话的子代理状态条（在跑就出现，没有就收掉） */
  try {
    if (typeof paintAssistSubagentStrip === "function") paintAssistSubagentStrip();
  } catch (_) {}
}

/* ── 输入框上方的子代理状态条（本次需求 · 共识 q4） */
function paintAssistSubagentStrip() {
  const box = document.getElementById("assistSubs");
  if (!box) return;
  const api = window.MTNodeSubagent;
  if (!api) {
    box.hidden = true;
    box.textContent = "";
    return;
  }
  const st = typeof assistBoundSession === "function" ? assistBoundSession() : null;
  /* 只反映当前显示的这条会话（切走就不再显示它的子代理） */
  const rows = st ? api.runningRowsOfSession(st.id) : [];
  if (!rows.length) {
    if (!box.hidden) {
      box.hidden = true;
      box.textContent = "";
    }
    return;
  }
  box.hidden = false;
  box.textContent = "";
  for (const row of rows) {
    const line = document.createElement("div");
    line.className = "assist-sub-line";
    const dot = document.createElement("i");
    dot.className = "assist-sub-dot";
    line.appendChild(dot);
    const txt = document.createElement("span");
    txt.className = "dsh-sub-state st-running";
    txt.dataset.subState = String(row.childSessionId || "");
    txt.textContent = api.labelOf(row);
    txt.title = api.titleOf(row);
    line.appendChild(txt);
    const stop = document.createElement("button");
    stop.type = "button";
    stop.className = "assist-sub-stop";
    stop.textContent = "■";
    stop.title = I18n.t("中断这只子代理（父会话那一轮已经收尾，停的只是后台子任务）");
    stop.onclick = (ev) => {
      ev.stopPropagation();
      Promise.resolve(api.interrupt(row.childSessionId)).then((r) => {
        if (r && r.ok === false)
          toast(
            I18n.t("中断失败") + (r.error ? "：" + r.error : ""),
            "warn",
          );
        paintAssistSubagentStrip();
      });
    };
    line.appendChild(stop);
    box.appendChild(line);
  }
}

/* ── 运行区：一行摘要 + 展开成原生那四块 ── */
function assistRunSummary(st) {
  if (!st) return "";
  const bits = [];
  try {
    const steps = typeof planSteps === "function" ? planSteps(st).filter((s) => s && String(s.title || "").trim()) : [];
    if (steps.length) {
      const done = steps.filter((s) => (typeof planStepStatus === "function" ? planStepStatus(s.status) : s.status) === "done").length;
      bits.push(I18n.t("计划") + " " + done + "/" + steps.length);
    }
  } catch (_) {}
  try {
    const list = Array.isArray(st.todos) ? st.todos : [];
    if (list.length) {
      const done = list.filter((t) => t.status === "done").length;
      bits.push(I18n.t("待办") + " " + done + "/" + list.length);
    }
  } catch (_) {}
  try {
    const n = Array.isArray(st.outbox) ? st.outbox.filter(Boolean).length : 0;
    const steers = typeof agentPendingSteers === "function" ? agentPendingSteers(st).length : 0;
    if (n + steers) bits.push(I18n.t("排队") + " " + (n + steers));
  } catch (_) {}
  /* 「已暂停」放最后：它是状态收尾，不是又一件待办（与原生暂停条排在队列之上同一个意思） */
  if (st.paused) bits.push(I18n.t("已暂停"));
  return bits.join(" · ");
}

/* 展开态是**会话字段**（st.assistRunOpen），不是全局偏好：每条会话各自记住，重启后照旧 */
function assistRunOpenOf(st) {
  return !!(st && st.assistRunOpen);
}

function toggleAssistRunFold() {
  const st = assistBoundSession();
  if (!st) return;
  st.assistRunOpen = !assistRunOpenOf(st);
  try {
    agentMarkSessionDirty(st.id);
    persistAgentSession().catch(() => {});
  } catch (_) {}
  assistPaintRunFold(st, true);
}

/* 把计划 / 清单 / 队列 / 暂停画进助手栏那四块（容器换 id，渲染函数与交互与原生完全同一份） */
function assistRenderRunAreas(st) {
  const paused = document.getElementById("assistPaused");
  const queue = document.getElementById("assistQueue");
  const plan = document.getElementById("assistPlan");
  const todo = document.getElementById("assistTodo");
  if (!paused || !queue || !plan || !todo) return;
  /* 防递归：这四只渲染函数各自会在开头回叫 assistAfterSessionRender，
     而这里正是从那条链上下来的 —— 用一枚旗标短路，避免自激。 */
  S._assistRunPainting = true;
  try {
    if (typeof renderAgentPlanPanel === "function") renderAgentPlanPanel(st, plan);
    if (typeof renderAgentTodoPanel === "function") renderAgentTodoPanel(st, todo);
    if (typeof renderAgentQueueBar === "function") renderAgentQueueBar(st, queue, paused);
    if (typeof renderAgentPausedBar === "function") renderAgentPausedBar(st, paused);
  } finally {
    S._assistRunPainting = false;
  }
}

function assistPaintRunFold(st, forceBody) {
  const fold = document.getElementById("assistRunFold");
  if (!fold) return;
  const sum = assistRunSummary(st);
  fold.hidden = !sum;
  if (!sum) return;
  const text = document.getElementById("assistRunFoldText");
  if (text) text.textContent = sum;
  const open = assistRunOpenOf(st);
  fold.classList.toggle("open", open);
  const body = document.getElementById("assistRunBody");
  if (body) body.hidden = !open;
  if (open || forceBody) assistRenderRunAreas(st);
}

/* 原生那四块被重绘时顺手把助手栏这一份也刷掉：同一份数据，两边看到的永远是同一刻。
   只在这条会话**正是**助手栏绑定的那条时动手，其它会话的重绘与我无关。 */
function assistAfterSessionRender(st) {
  try {
    if (!st || S._assistRunPainting || !S.assistOpen) return;
    const bst = typeof assistBoundSession === "function" ? assistBoundSession() : null;
    if (!bst || String(bst.id) !== String(st.id)) return;
    assistPaintRunFold(st);
    assistPaintHeader(st);
  } catch (_) {}
}

/* ── 头部三颗会话操作：改名 / 清空 / 会话视图（用户口径：不加归档、删除、分支）──
   它们平铺在头部（原来的「…」浮层已撤）：栏宽足够，多一次点击没必要。
   「清空」不依赖已有会话（空白态也能点，等于重置成空白）；另两颗要有会话才有意义。 */
function paintAssistSessionActions(st) {
  const has = !!st;
  ["btnAssistRename", "btnAssistOpenView"].forEach((id) => {
    const b = document.getElementById(id);
    if (b) b.disabled = !has;
  });
}

/* 就地改名：头部标题换成输入框，回车确认 / Esc 取消 / 失焦确认。
   真源与左栏那一套完全一致：用户亲口改的名 = 标题真源（titleLocked），自动命名永久让位。 */
function startAssistTitleEdit() {
  const st = assistBoundSession();
  const el = document.getElementById("assistTitle");
  if (!st || !el || document.getElementById("assistTitleInput")) return;
  const input = document.createElement("input");
  input.type = "text";
  input.id = "assistTitleInput";
  input.className = "n-title-input assist-id-input";
  input.value = st.title || "";
  input.spellcheck = false;
  input.title = I18n.t("回车确认 · Esc 取消");
  el.hidden = true;
  el.parentElement.insertBefore(input, el.nextSibling);
  input.focus();
  input.select();
  let done = false;
  const finish = (save) => {
    if (done) return;
    done = true;
    const v = input.value.trim();
    if (save && v && v !== st.title) {
      st.title = v;
      st.titleLocked = true;
      st.titleAuto = false;
      st.updatedAt = Date.now();
      try {
        agentMarkSessionDirty(st.id);
        /* 同左栏改名：标题必须写进会话文件本体，否则重启补读正文时会被盘上旧标题盖回 */
        Promise.resolve(agentPersistSessionTitle(st)).catch(() => {});
        persistAgentSession().catch(() => {});
      } catch (_) {}
    }
    input.remove();
    el.hidden = false;
    try {
      renderAssistPanel();
      renderAgentSessionSidebar();
    } catch (_) {}
  };
  input.addEventListener("keydown", (ev) => {
    ev.stopPropagation();
    if (ev.key === "Enter") {
      ev.preventDefault();
      finish(true);
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      finish(false);
    }
  });
  input.addEventListener("blur", () => finish(true));
  input.addEventListener("mousedown", (ev) => ev.stopPropagation());
}

/* 切到会话视图看这条助手会话：先选中它，再切视图（setView("agent") 按既有口径收起助手栏） */
function assistOpenInSessionView() {
  const st = assistBoundSession();
  if (!st) return;
  try {
    if (typeof agentSelectSession === "function") agentSelectSession(st.id);
  } catch (_) {}
  try {
    if (typeof setView === "function") setView("agent");
  } catch (_) {}
}

/* 「浏览器活动」chip：助手栏是窄栏，不在里面再嵌一块面板 —— 切到会话视图看它的活动
   （那里本来就有完整的浏览器活动栏），顺手把面板打开。 */
function openAssistBrowserActivity() {
  const st = assistBoundSession();
  if (!st) return;
  assistOpenInSessionView();
  try {
    const ba = window.BrowserAct;
    if (ba && typeof ba.setSession === "function") ba.setSession(st.id);
    if (ba && typeof ba.setOpen === "function") ba.setOpen(true);
  } catch (_) {}
}

/* 助手栏 chrome 的总刷新入口：renderAssistPanel 每帧调一次（幂等、不用 ResizeObserver） */
function assistPaintSessionChrome(st) {
  try {
    bindAssistChrome();
  } catch (_) {}
  try {
    assistPaintHeader(st);
  } catch (_) {}
  try {
    paintAssistChips();
  } catch (_) {}
  try {
    assistPaintRunFold(st);
  } catch (_) {}
  try {
    agentRoundLabelApply(st, document.getElementById("assistRound"));
  } catch (_) {}
  try {
    syncAssistChipsCompact();
  } catch (_) {}
}

let _assistChromeBound = false;
function bindAssistChrome() {
  if (_assistChromeBound) return;
  _assistChromeBound = true;
  const on = (id, fn) => {
    const el = document.getElementById(id);
    if (el) el.onclick = fn;
  };
  on("assistWsChip", () => void openAssistChipMenu("assistWsMenu", "assistWsChip"));
  on("assistModelChip", () => void openAssistChipMenu("assistModelMenu", "assistModelChip"));
  on("assistCmdChip", () =>
    void openAssistChipMenu("assistCmdMenu", "assistCmdChip", () =>
      buildAgentCmdMenu("assistCmdMenu", "assistInput"),
    ),
  );
  on("assistCompactChip", () => void agentCompact(assistBoundSession() || undefined));
  on("assistCompactViewChip", () => openCompactSummaryPop(assistBoundSession() || undefined));
  on("assistToolsChip", () =>
    void openAssistChipMenu("assistToolsMenu", "assistToolsChip", () =>
      buildAgentToolsMenu("assistToolsMenu"),
    ),
  );
  on("assistBrowserChip", () => openAssistBrowserActivity());
  /* 会话操作三颗：平铺在头部（本轮需求：撤掉「…」浮层，按钮直接展开） */
  on("btnAssistRename", () => startAssistTitleEdit());
  on("btnAssistNew", () => clearAssistChat());
  on("btnAssistOpenView", () => assistOpenInSessionView());
  on("assistRunFoldBtn", () => toggleAssistRunFold());
  /* Esc 收起本栏全部浮层（persistent 浮层的关法之一）；尺寸变化时重算落点 + 重判窄栏档 */
  document.addEventListener("keydown", (ev) => {
    if (!ev || (ev.key !== "Escape" && ev.key !== "Esc")) return;
    for (const id of ASSIST_MENU_ID_LIST) {
      const el = document.getElementById(id);
      if (el && !el.hidden) el.hidden = true;
    }
  });
  window.addEventListener("resize", () => {
    assistRepositionMenus();
    syncAssistChipsCompact();
  });
}
function agentModelName(st) {
  const dp = dshProvider();
  const models = dp && dp.models ? dp.models : [];
  const prov = st.provider || "deepseek-official";
  if (prov === "deepseek-official") {
    return st.model || (models[0] ? models[0] : "deepseek-flash");
  }
  const mp = mtnodePiProviders().find((x) => "mtnode_" + x.route === prov);
  const ms = (mp && mp.models) || [];
  return st.model || (ms[0] || "…");
}
function agentPresetLabel(id) {
  /* 档位真源是 app.js 的 AGENT_PRESETS，这里只负责取显示名 */
  return I18n.t(agentPresetById(id).labelKey);
}
/* 会话菜单「上下文压缩」一格的回显值（本轮需求）：与助手栏那一格同一份真源
   （compactPolicyOf 读 config.dsh.compact）——「关闭」显示关闭，否则显示相应的那一档；
   档名自带上下文阈值（固定档写死在词条里），自定义档的阈值是活的，另拼 compactCustomSuffix。 */
function agentCompactMenuValue() {
  const cp = compactPolicyOf(S.config);
  if (cp.enabled === false) return I18n.t("关闭");
  const base = I18n.t(assistCompactOptionLabel(cp.tier));
  if (cp.tier === "custom") return base + compactCustomSuffix(cp.customTriggerTokens);
  return base;
}
function renderAgentComposer() {
  const st = agentSessionState();
  const mv = document.getElementById("agentModelTriggerVal");
  /* chip 只显示模型名（用户口径：纯净 / 预设这些字样不再上 chip）；
     预设是什么档、思考是什么档，进菜单看即可 */
  if (mv) mv.textContent = agentModelName(st);
  const mt = document.getElementById("agentModelTrigger");
  if (mt) {
    mt.dataset.i18nTitle = "模型提供商 / 预设 / 模型 / 思考强度 / 上下文压缩 / 简报模型";
    mt.title = I18n.t(mt.dataset.i18nTitle);
  }
  const wv = document.getElementById("agentWsTriggerVal");
  if (wv) {
    /* 芯片显示的是「生效工作区」（手填 > 画布项目根 > 默认）：运行就按它落盘，
       不能只回显 st.workspace，否则用户会以为还在默认目录里写文件 */
    const shownWs = sessionWorkspaceShown(st);
    wv.textContent = shownWs ? wsGroupOf(shownWs) : I18n.t("选择工作区");
    /* 工作目录是「按所属画布的项目根」解析出来的，所以同一颗芯片必须同时说清
       归属是哪张图：否则用户切走画布后会看到目录没变、却不知道它跟着谁（以为串图）。 */
    const canvasShown = sessionCanvasName(st);
    const tip =
      I18n.t("生效工作目录：") +
      (shownWs || I18n.t("（默认）")) +
      "\n" +
      workspaceInfoNote(agentWorkspaceInfo(st)) +
      (canvasShown
        ? "\n" + I18n.t("所属画布：") + canvasShown
        : "") +
      "\n" +
      I18n.t("点击可改选其它目录（手填优先于画布项目根）");
    wv.title = tip;
    const wt = document.getElementById("agentWsTrigger");
    if (wt) {
      /* 同步 dataset.i18nTitle：切换语言时 I18n.apply 会重刷 title，不会退回旧文案 */
      wt.dataset.i18nTitle = tip;
      wt.title = tip;
    }
  }
  /* 会话级开关（先拷问需求 / 纯净模式 / 自动续跑）已收进「模式」菜单：chip 只留入口 +
     摘要，逐项开关态由 paintAgentModeChip 统一回显（见下方 buildAgentModeMenu）。*/
  /* 助手会话的范围回显（本轮需求 · 会话为主体）：只在助手会话上出现，纯只读。 */
  try {
    renderAgentScopeChip(st);
  } catch (_) {}
  paintCompactChips();
  /* 「与画布无关」chip 已随本次需求移除（改为按消息自动判定）：这里不再回显它。
     判据真源 = agentCanvasTurnRelated，下发点见 agentSessionSend 的 turnCanvasFree。 */
  /* 计划已产出且未在运行 → 浮现「▶ 执行计划」 */
  const rp = document.getElementById("agentRunPlanBtn");
  if (rp) rp.hidden = !(st._planDelivered && !st.running);
  paintAgentToolsChip();
  paintAgentModeChip();
}
/* ── 会话视图头部的只读「范围」chip（本轮需求 · 会话为主体） */
function renderAgentScopeChip(st) {
  const host =
    document.querySelector("#agentPane .agent-composer-chips") ||
    document.querySelector(".agent-composer-chips");
  if (!host) return;
  let el = document.getElementById("agentScopeChip");
  if (!(st && st.assist)) {
    if (el) el.remove();
    return;
  }
  if (!el) {
    el = document.createElement("span");
    el.id = "agentScopeChip";
    el.className = "agent-chip agent-chip-scope";
    const anchor =
      document.getElementById("agentWsTrigger") ||
      document.getElementById("agentModelTrigger");
    if (anchor && anchor.parentElement === host) host.insertBefore(el, anchor);
    else host.insertBefore(el, host.firstChild);
  }
  const current =
    typeof assistScopeIsCurrent === "function" ? assistScopeIsCurrent() : true;
  const text = current ? I18n.t("范围：仅当前画布") : I18n.t("范围：全局");
  if (el.textContent !== text) el.textContent = text;
  const tip = I18n.t("只读回显：范围是全局偏好，在右侧助手栏的「范围」下拉里改");
  if (el.title !== tip) el.title = tip;
}

/* 会话侧「模型提供商」那一格 / 那一页的唯一真源。
   清单 = app-agent.js 的 agentRouteGroupsNow()（DeepSeek 官方 + 已配置的其它文本服务商），
   与开发节点 · AI 调用弹层 · 助手栏「供应商」下拉同一批服务商，不另拼一份名单。 */
function agentProviderGroupsNow() {
  try {
    if (typeof agentRouteGroupsNow === "function") return agentRouteGroupsNow() || [];
  } catch (_) {}
  return [];
}
/* 当前会话的供应商：st.provider 常驻有值，空 = DeepSeek 官方路由（老会话口径） */
function agentSessionProviderRoute(st) {
  const r = String((st && st.provider) || "").trim();
  if (r) return r;
  try {
    return String(preferredAgentProviderRoute() || "").trim() || "deepseek-official";
  } catch (_) {
    return "deepseek-official";
  }
}
/* 会话侧「供应商」格的回显名（id → 服务商名；id 已不在配置里就照实显示 id） */
function agentProviderNameNow(route) {
  const r = String(route || "").trim() || "deepseek-official";
  const hit = agentProviderGroupsNow().filter((g) => g.id === r)[0];
  if (hit && hit.name) return hit.name;
  return r;
}
/* 会话菜单的格子：标签 + 当前值 + ›（根页的每一行都是它） */
function agentMenuItemCell(menu, label, value, pane) {
  const c = document.createElement("button");
  c.className = "agent-menu-cell";
  c.innerHTML =
    '<span class="agent-menu-cell-label"></span>' +
    '<span class="agent-menu-cell-value"></span><span class="agent-menu-cell-chevron">›</span>';
  c.querySelector(".agent-menu-cell-label").textContent = I18n.t(label);
  c.querySelector(".agent-menu-cell-value").textContent = value;
  c.onclick = () => { menu.dataset.pane = pane; buildAgentModelMenu(); };
  menu.appendChild(c);
  return c;
}
function buildAgentModelMenu() {
  const menu = document.getElementById("agentModelMenu");
  if (!menu) return;
  const st = agentSessionState();
  const pane = menu.dataset.pane || "root";
  menu.innerHTML = "";
  const back = () => {
    menu.dataset.pane = "root";
    buildAgentModelMenu();
  };
  if (pane === "root") {
    /* 第一格 = 模型提供商（本次需求）：所有模型选择都要有提供商选项，会话这一处
       此前只能看当前供应商、换不了（st.provider 只在没值时兜底默认路由）。
       选完提供商，第二格「模型」只列这一家的模型。 */
    agentMenuItemCell(menu, "模型提供商", agentProviderNameNow(agentSessionProviderRoute(st)), "provider");
    agentMenuItemCell(menu, "预设", agentPresetLabel(st.preset), "preset");
    agentMenuItemCell(menu, "模型", agentModelName(st), "model");
    agentMenuItemCell(
      menu,
      "思考强度",
      typeof agentEffortLabelForRoute === "function"
        ? agentEffortLabelForRoute(st.effort, agentSessionProviderRoute(st))
        : agentEffortDisplayLabel(st),
      "effort",
    );
    /* 「上下文压缩」一格（本轮需求）：右侧助手栏那一格（#assistCompactSel）的**第二个入口**， */
    agentMenuItemCell(menu, "上下文压缩", agentCompactMenuValue(), "compact");
    /* 「简报模型」一格（本轮需求）：紧挨「上下文压缩」—— 两者都是「智能能力」里的一次性 / */
    if (st && st.brief === true)
      agentMenuItemCell(menu, "简报模型", briefModelMenuValue(), "brief");
    return;
  }
  const bk = document.createElement("button");
  bk.className = "agent-menu-back";
  const backLabel =
    pane === "model"
      ? I18n.t("模型")
      : pane === "preset"
        ? I18n.t("预设")
        : pane === "provider"
          ? I18n.t("模型提供商")
          : pane === "compact"
            ? I18n.t("上下文压缩")
            : pane === "brief"
              ? I18n.t("简报模型")
              : I18n.t("思考强度");
  bk.textContent = "← " + backLabel;
  bk.onclick = back;
  menu.appendChild(bk);
  if (pane === "provider") {
    /* 供应商清单：当前这一家打 ✓。选一家 = 连模型一起拨过去（模型跟着服务商走），
       该家第一只模型成为新选择 —— 否则会留下「A 家的模型配 B 家路由」这种只到
       运行时才炸的组合。选完自动进「模型」格，接着挑具体模型。 */
    const cur = agentSessionProviderRoute(st);
    const groups = agentProviderGroupsNow();
    if (!groups.length) {
      const e = document.createElement("div");
      e.className = "agent-menu-empty";
      e.textContent = I18n.t("没有可用的模型");
      menu.appendChild(e);
      return;
    }
    for (const g of groups) {
      const on = g.id === cur;
      const opt = document.createElement("button");
      opt.className = "agent-menu-option" + (on ? " selected" : "");
      opt.innerHTML =
        '<span class="agent-menu-option-copy"><span class="agent-menu-option-name"></span></span>' +
        '<span class="agent-menu-check">' + (on ? "✓" : "") + "</span>";
      opt.querySelector(".agent-menu-option-name").textContent = g.name || g.id;
      opt.title = g.id;
      opt.onclick = () => {
        if (g.id !== cur) {
          st.provider = g.id;
          st.model = (g.models && g.models[0]) || "";
          if (typeof normalizeAgentEffortForRoute === "function") {
            st.effort = normalizeAgentEffortForRoute(st.effort, g.id);
          }
  agentTouchSession();
          renderAgentSession();
          renderAgentSessionSidebar();
        }
        menu.dataset.pane = "model";
        buildAgentModelMenu();
      };
      menu.appendChild(opt);
    }
    return;
  }
  if (pane === "preset") {
    /* 用归一后的档位 id 比较：历史会话存的旧 id（sketch）也要能正确打上 ✓ */
    const curPreset = agentPresetById(st.preset).id;
    for (const p of AGENT_PRESETS) {
      const opt = document.createElement("button");
      opt.className = "agent-menu-option" + (curPreset === p.id ? " selected" : "");
      opt.innerHTML =
        '<span class="agent-menu-option-copy"><span class="agent-menu-option-name"></span></span>' +
        '<span class="agent-menu-check">' + (curPreset === p.id ? "✓" : "") + "</span>";
      opt.querySelector(".agent-menu-option-name").textContent = I18n.t(p.labelKey);
      if (p.hint) opt.title = I18n.t(p.hint);
      opt.onclick = () => { st.preset = p.id; agentFlushSessionSaveQuiet(); closeAgentMenus(); renderAgentSession(); renderAgentSessionSidebar(); };
      menu.appendChild(opt);
    }
    return;
  }
  if (pane === "model") {
    /* 模型清单只列**当前供应商**的模型（本次需求）：供应商在上一格「模型提供商」已经定了 */
    const cur = agentProviderGroupsNow().filter((g) => g.id === agentSessionProviderRoute(st))[0] || null;
    /* 会话存的供应商已不在配置里（服务商被删 / 旧会话）：不静默切到别家，
       照实说明并指向「模型提供商」那一格，让用户自己选一个存在的供应商。 */
    if (!cur) {
      const e = document.createElement("div");
      e.className = "agent-menu-empty";
      e.textContent = I18n.t("没有可用的模型");
      menu.appendChild(e);
      return;
    }
    const gh = document.createElement("div");
    gh.className = "agent-menu-group-title";
    gh.textContent = cur.name;
    menu.appendChild(gh);
    let any = 0;
    for (const m of cur.models) {
      any++;
      const opt = document.createElement("button");
      opt.className = "agent-menu-option" + (st.model === m ? " selected" : "");
      opt.innerHTML =
        '<span class="agent-menu-option-copy"><span class="agent-menu-option-name"></span></span>' +
        '<span class="agent-menu-check">' + (st.model === m ? "✓" : "") + "</span>";
      opt.querySelector(".agent-menu-option-name").textContent = m;
      opt.onclick = () => {
        st.model = m;
  agentTouchSession();
        closeAgentMenus();
        renderAgentSession();
        renderAgentSessionSidebar();
      };
      menu.appendChild(opt);
    }
    if (!any) {
      const e = document.createElement("div");
      e.className = "agent-menu-empty";
      e.textContent = I18n.t("没有可用的模型");
      menu.appendChild(e);
    }
  } else if (pane === "brief") {
    /* 简报模型（本轮需求）：会话简报那次一次性调用用哪只模型 —— 口径与调用通道都在 */
    const cur = briefModelOf(S.config);
    const follow = document.createElement("button");
    follow.className = "agent-menu-option" + (cur.provider ? "" : " selected");
    follow.innerHTML =
      '<span class="agent-menu-option-copy"><span class="agent-menu-option-name"></span></span>' +
      '<span class="agent-menu-check">' + (cur.provider ? "" : "✓") + "</span>";
    follow.querySelector(".agent-menu-option-name").textContent = I18n.t("跟随会话模型");
    follow.onclick = () => {
      setBriefModel("", "");
      closeAgentMenus();
      renderAgentSession();
    };
    menu.appendChild(follow);
    /* 缺省档的代价写在格的下面（用户看得见才叫「写明」）：与主会话共用同一只模型 →
       并发争用、单价也就是主会话那只的单价。补一句「不带会话上下文」免得误会成摘要。 */
    const note = document.createElement("div");
    note.className = "agent-menu-empty";
    note.textContent = I18n.t(
      "跟随会话模型会与主会话争并发、成本更高（简报调用不带会话上下文，不影响会话历史）",
    );
    menu.appendChild(note);
    const groups = agentProviderGroupsNow();
    for (const g of groups) {
      const gh = document.createElement("div");
      gh.className = "agent-menu-group-title";
      gh.textContent = g.name || g.id;
      menu.appendChild(gh);
      for (const m of g.models || []) {
        const on = cur.provider === g.id && cur.model === m;
        const opt = document.createElement("button");
        opt.className = "agent-menu-option" + (on ? " selected" : "");
        opt.innerHTML =
          '<span class="agent-menu-option-copy"><span class="agent-menu-option-name"></span></span>' +
          '<span class="agent-menu-check">' + (on ? "✓" : "") + "</span>";
        opt.querySelector(".agent-menu-option-name").textContent = m;
        opt.title = g.id;
        opt.onclick = () => {
          setBriefModel(g.id, m);
          closeAgentMenus();
          renderAgentSession();
        };
        menu.appendChild(opt);
      }
    }
    if (!groups.length) {
      const e = document.createElement("div");
      e.className = "agent-menu-empty";
      e.textContent = I18n.t("没有可用的模型");
      menu.appendChild(e);
    }
  } else if (pane === "compact") {
    /* 上下文压缩五档（关闭 / 低 / 中 / 晚 / 自定义）：清单与助手栏那一格共用 */
    const cur = compactPolicyOf(S.config);
    for (const pair of ASSIST_COMPACT_OPTIONS) {
      const on = pair[0] === "off" ? !cur.enabled : cur.enabled && pair[0] === cur.tier;
      const opt = document.createElement("button");
      opt.className = "agent-menu-option" + (on ? " selected" : "");
      opt.innerHTML =
        '<span class="agent-menu-option-copy"><span class="agent-menu-option-name"></span></span>' +
        '<span class="agent-menu-check">' + (on ? "✓" : "") + "</span>";
      opt.querySelector(".agent-menu-option-name").textContent =
        I18n.t(pair[1]) + (pair[0] === "custom" ? compactCustomSuffix(cur.customTriggerTokens) : "");
      opt.onclick = () => {
        applyAssistCompactChoice(pair[0]);
        closeAgentMenus();
        renderAgentSession();
      };
      menu.appendChild(opt);
    }
    /* 自定义触发线（仅选了自定义档才露出）：窄面板里只放「标签 + 数字框」一行 */
    const trow = document.createElement("label");
    trow.className = "agent-menu-option agent-menu-input-row";
    trow.hidden = !(cur.enabled !== false && cur.tier === "custom");
    const tlabel = document.createElement("span");
    tlabel.className = "agent-menu-option-name";
    tlabel.textContent = I18n.t("自定义触发线");
    const tinp = document.createElement("input");
    tinp.type = "number";
    tinp.min = String(COMPACT_CUSTOM_MIN);
    tinp.max = String(COMPACT_CUSTOM_MAX);
    tinp.step = "1000";
    tinp.value = String(cur.customTriggerTokens);
    tinp.title = I18n.t("（单位：token，可填 100k – 500k；到这个数就压，与窗口大小无关）");
    tinp.onchange = () => {
      if (!applyAssistCompactTrigger(tinp.value)) syncCompactCustomInput(tinp);
    };
    trow.appendChild(tlabel);
    trow.appendChild(tinp);
    menu.appendChild(trow);
    /* 压缩后的大小（本次需求）：保留的最近原文 token / 摘要输出上限 token。 */
    const sizeRows = [
      ["retain", "保留原文", COMPACT_RETAIN_MIN, COMPACT_RETAIN_MAX, "compactRetain"],
      ["summary", "摘要上限", COMPACT_SUMMARY_MIN, COMPACT_SUMMARY_MAX, "compactSummary"],
    ];
    const sizeShown = cur.enabled !== false && cur.tier === "custom";
    for (const [kind, labelKey, min, max] of sizeRows) {
      const eff = kind === "retain" ? compactRetainEffectiveOf(S.config) : compactSummaryEffectiveOf(S.config);
      const custom = kind === "retain" ? cur.retainTokens : cur.summaryMaxTokens;
      const row = document.createElement("label");
      row.className = "agent-menu-option agent-menu-input-row";
      row.hidden = !sizeShown;
      const lab = document.createElement("span");
      lab.className = "agent-menu-option-name";
      lab.textContent = I18n.t(labelKey);
      const inp = document.createElement("input");
      inp.type = "number";
      inp.min = String(min);
      inp.max = String(max);
      inp.step = "1024";
      inp.value = custom === null ? "" : String(custom);
      inp.placeholder = String(eff.tokens);
      inp.disabled = !sizeShown;
      inp.title = I18n.t(
        kind === "retain"
          ? "（单位：token；留空 = 跟随档位默认；超过触发线时按触发线夹取）"
          : "（单位：token；留空 = 跟随档位默认；摘要真被截断时压缩会报错）",
      );
      inp.onchange = () => {
        /* 写成功 / 失败都重建这一页：失败（越界）时把框里的值回填成当前生效值 */
        applyAssistCompactLimit(kind, inp.value);
        buildAgentModelMenu();
      };
      row.appendChild(lab);
      row.appendChild(inp);
      menu.appendChild(row);
    }
  } else {
    const effortRoute = agentSessionProviderRoute(st);
    const effortOrder =
      typeof agentEffortOrderForRoute === "function"
        ? agentEffortOrderForRoute(effortRoute)
        : AGENT_EFFORT_UI_ORDER;
    const cur =
      typeof normalizeAgentEffortForRoute === "function"
        ? normalizeAgentEffortForRoute(st.effort, effortRoute)
        : normalizeAgentEffort(st.effort);
    for (const v of effortOrder) {
      const opt = document.createElement("button");
      opt.className = "agent-menu-option" + (cur === v ? " selected" : "");
      opt.innerHTML =
        '<span class="agent-menu-option-copy"><span class="agent-menu-option-name"></span></span>' +
        '<span class="agent-menu-check">' + (cur === v ? "✓" : "") + "</span>";
      opt.querySelector(".agent-menu-option-name").textContent =
        typeof agentEffortLabelForRoute === "function"
          ? agentEffortLabelForRoute(v, effortRoute)
          : agentEffortLabelOf(v);
      opt.onclick = () => { st.effort = v; agentFlushSessionSaveQuiet(); closeAgentMenus(); renderAgentSession(); };
      menu.appendChild(opt);
    }
  }
}
/* ── 技能 chip：三级分类菜单（大类 → 类型 → 技能） */
const SKILL_MENU_CATS = [
  { id: "workflow", label: "工作流生成" },
  { id: "prompt", label: "提示词生成" },
  { id: "misc", label: "其他" },
];
/* 已知内置技能的归类 [大类 id, 类型]；未知技能走关键词兜底 */
const SKILL_MENU_TAX = {
  "generate-workflow": ["workflow", "画布搭建"],
  "decompose-novel-plot": ["workflow", "画布搭建"],
  "mtnode-canvas-batch-safety": ["workflow", "画布规范"],
  "mtnode-canvas-edit-rules": ["workflow", "画布规范"],
  "mtnode-canvas-layout-ux": ["workflow", "画布规范"],
  "mtnode-db-facts": ["workflow", "画布规范"],
  "mtnode-ai-facts": ["workflow", "画布规范"],
  "mtnode-media-gen-nodes": ["workflow", "画布规范"],
  "mtnode-dev-architect": ["workflow", "开发架构"],
  "compose-novel-from-canvas": ["prompt", "小说写作"],
  "minimax-music-prompt": ["prompt", "音乐生成"],
  "minimax-music-lyrics": ["prompt", "音乐生成"],
  "humanizer-zh": ["prompt", "文本生成"],
  "novel-to-video-preproduction": ["prompt", "视频生成"],
};
/* 各大类内二级类型的固定顺序（未列出的按出现顺序排在后面） */
const SKILL_MENU_TYPE_ORDER = {
  workflow: ["画布搭建", "画布规范", "开发架构"],
  prompt: ["小说写作", "文本生成", "音乐生成", "视频生成", "图像生成"],
  misc: ["通用"],
};
function skillMenuClassify(s) {
  const n = String((s && s.name) || "").toLowerCase();
  const hit = SKILL_MENU_TAX[n];
  if (hit) return { cat: hit[0], type: hit[1] };
  const hay =
    n + " " + String((s && s.title) || "") + " " + String((s && s.description) || "");
  let cat = "misc";
  if (/提示词|prompt|歌词|lyric|caption|文案|写作|撰写/.test(hay)) cat = "prompt";
  else if (/画布|工作流|节点|任务|拆解|canvas|workflow|task/.test(hay)) cat = "workflow";
  let type = cat === "prompt" ? "文本生成" : cat === "workflow" ? "画布搭建" : "通用";
  if (/音乐|歌词|music/.test(hay)) type = "音乐生成";
  else if (/视频|影视|分镜|镜头|video/.test(hay)) type = "视频生成";
  else if (/图像|图片|绘图|image|文生图/.test(hay)) type = "图像生成";
  else if (/小说|正文|章节|文章|写作|文案/.test(hay)) type = "小说写作";
  else if (/开发|架构|代码|模块/.test(hay)) type = "开发架构";
  else if (/规范|排版|批量|事实/.test(hay)) type = "画布规范";
  return { cat, type };
}
function skillMenuSortTypes(catId, types) {
  const order = SKILL_MENU_TYPE_ORDER[catId] || [];
  types.sort((a, b) => {
    const ia = order.indexOf(a),
      ib = order.indexOf(b);
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0) return -1;
    if (ib >= 0) return 1;
    return String(a).localeCompare(String(b), "zh");
  });
  return types;
}
async function buildAgentCmdMenu(menuId, inputId) {
  const menu = document.getElementById(menuId || "agentCmdMenu");
  if (!menu) return;
  menu.innerHTML = "";
  let skills = [];
  try {
    skills = await loadSkillsCached(false);
  } catch {}
  const usable = (skills || []).filter(
    (s) => s && s.name && !isInstallOnlySkillName(s.name),
  );
  if (!usable.length) {
    menu.classList.remove("agent-skill-menu");
    const e = document.createElement("div");
    e.className = "agent-menu-empty";
    e.textContent = I18n.t("暂无技能");
    menu.appendChild(e);
    return;
  }
  /* 分组：cat -> type -> skills */
  const groups = new Map();
  for (const s of usable) {
    const { cat, type } = skillMenuClassify(s);
    if (!groups.has(cat)) groups.set(cat, new Map());
    const tmap = groups.get(cat);
    if (!tmap.has(type)) tmap.set(type, []);
    tmap.get(type).push(s);
  }
  const cats = SKILL_MENU_CATS.filter((c) => groups.has(c.id));
  menu.classList.add("agent-skill-menu");
  /* 三列容器 */
  const col1 = document.createElement("div");
  col1.className = "skill-col skill-col-cat";
  const col2 = document.createElement("div");
  col2.className = "skill-col skill-col-type";
  const col3 = document.createElement("div");
  col3.className = "skill-col skill-col-item";
  menu.appendChild(col1);
  menu.appendChild(col2);
  menu.appendChild(col3);
  const pickSkill = (s) => {
    /* 落进哪只输入框：助手栏那枚「技能」chip 传自己的 #assistInput（同一份技能清单、
       同一套插入语法），会话侧不传就是原来的 #agentInput。 */
    const inp = document.getElementById(inputId || "agentInput");
    if (inp) {
      inp.value = "/" + s.name + " ";
      inp.focus();
    }
    closeAgentMenus();
  };
  const showType = (k) => {
    col2.querySelectorAll(".skill-type").forEach((b) =>
      b.classList.toggle("on", b.dataset.key === k),
    );
    col3.querySelectorAll(".skill-pane").forEach((p) =>
      p.classList.toggle("on", p.dataset.key === k),
    );
  };
  const showCat = (catId) => {
    col1.querySelectorAll(".skill-cat").forEach((b) =>
      b.classList.toggle("on", b.dataset.cat === catId),
    );
    col2.querySelectorAll(".skill-pane").forEach((p) =>
      p.classList.toggle("on", p.dataset.cat === catId),
    );
    /* 自动展开该大类第一个类型，保证列三始终有内容 */
    const first = col2.querySelector(
      '.skill-pane[data-cat="' + catId + '"] .skill-type',
    );
    if (first) showType(first.dataset.key);
  };
  for (const c of cats) {
    const tmap = groups.get(c.id);
    const types = skillMenuSortTypes(c.id, [...tmap.keys()]);
    const count = types.reduce((n, t) => n + tmap.get(t).length, 0);
    /* 一级：大类 */
    const catBtn = document.createElement("button");
    catBtn.type = "button";
    catBtn.className = "skill-cat";
    catBtn.dataset.cat = c.id;
    catBtn.innerHTML =
      '<span class="skill-row-label"></span><span class="skill-row-count"></span><span class="skill-row-chev">›</span>';
    catBtn.querySelector(".skill-row-label").textContent = I18n.t(c.label);
    catBtn.querySelector(".skill-row-count").textContent = String(count);
    catBtn.onmouseenter = () => showCat(c.id); // hover 立即展开，无延时
    catBtn.onclick = () => showCat(c.id);
    col1.appendChild(catBtn);
    /* 二级：类型 pane（预构建） */
    const pane2 = document.createElement("div");
    pane2.className = "skill-pane";
    pane2.dataset.cat = c.id;
    col2.appendChild(pane2);
    for (const t of types) {
      const key = c.id + "\u0000" + t;
      const tb = document.createElement("button");
      tb.type = "button";
      tb.className = "skill-type";
      tb.dataset.key = key;
      tb.innerHTML =
        '<span class="skill-row-label"></span><span class="skill-row-count"></span><span class="skill-row-chev">›</span>';
      tb.querySelector(".skill-row-label").textContent = I18n.t(t);
      tb.querySelector(".skill-row-count").textContent = String(tmap.get(t).length);
      tb.onmouseenter = () => showType(key);
      tb.onclick = () => showType(key);
      pane2.appendChild(tb);
      /* 三级：技能 pane（预构建） */
      const pane3 = document.createElement("div");
      pane3.className = "skill-pane";
      pane3.dataset.key = key;
      col3.appendChild(pane3);
      const list = tmap.get(t)
        .slice()
        .sort((a, b) =>
          String(a.title || a.name).localeCompare(String(b.title || b.name), "zh"),
        );
      for (const s of list) {
        const opt = document.createElement("button");
        opt.type = "button";
        opt.className = "skill-item";
        opt.innerHTML =
          '<span class="agent-menu-option-copy"><span class="skill-item-name"></span><span class="skill-item-desc"></span></span>';
        opt.querySelector(".skill-item-name").textContent = s.title || s.name;
        opt.querySelector(".skill-item-desc").textContent =
          s.description || "/" + s.name;
        opt.title = "/" + s.name + (s.description ? "\n" + s.description : "");
        opt.onclick = () => pickSkill(s);
        pane3.appendChild(opt);
      }
    }
  }
  showCat(cats[0].id); // 打开即选中第一个大类
}
