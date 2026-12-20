/* renderer/canvas/wf-builder-dlg.js — 自 renderer/app.js 拆分 */
/* ============ 右键 · 构建工作流（选工具 = 工作流生成类技能 + 填写要求） ============ */

/* 「工作流生成」大类内部的优先顺序；画布规范类只是约束，不能当生成工具 */
const WF_BUILD_TYPE_RANK = { 画布搭建: 0, 开发架构: 1 };
const WF_BUILD_SKIP_TYPES = { 画布规范: true };
/* 这些内置技能带 .mtnode-internal 标记（skillList 不展示），需单独探测 */
const WF_BUILD_INTERNAL_SKILLS = ["mtnode-dev-architect"];

/** 从 SKILL.md 正文取 title / description（front matter，缺省回退首个 # 标题） */
function parseSkillMarkdownMeta(text) {
  const raw = String(text || "");
  const out = { title: "", description: "" };
  const fm = raw.match(/^---\s*\n([\s\S]*?)\n---/);
  const src = fm ? fm[1] : raw.slice(0, 6000);
  const t = src.match(/^title:[ \t]*(.+)$/m);
  if (t) out.title = String(t[1]).trim().replace(/^['"]|['"]$/g, "");
  const d = src.match(/^description:[ \t]*(.+)$/m);
  if (d) out.description = String(d[1]).trim().replace(/^['"]|['"]$/g, "");
  if (!out.title) {
    const h = raw.match(/^#\s+(.+)$/m);
    if (h) out.title = String(h[1]).trim();
  }
  out.title = out.title.slice(0, 40);
  out.description = out.description.replace(/\s+/g, " ").slice(0, 180);
  return out;
}

function wfBuildRank(s) {
  const r = s && WF_BUILD_TYPE_RANK[s.type];
  return typeof r === "number" ? r : 5;
}

/**
 * 构建工作流对话框的候选「工具」列表。
 * build = 工作流 / 画布生成类技能（默认只展示这些）；all = 全部可用技能。
 */
async function collectWorkflowBuildSkills() {
  const installed = ((await loadSkillsCached(false)) || []).filter(
    (s) => s && s.name && !isInstallOnlySkillName(s.name),
  );
  const all = [];
  const seen = new Set();
  for (const s of installed) {
    const c = skillMenuClassify(s);
    all.push({
      name: s.name,
      title: s.title || s.name,
      description: s.description || "",
      cat: c.cat,
      type: c.type,
    });
    seen.add(s.name);
  }
  /* 内置（隐藏）的画布构建技能：skillList 拿不到，逐个探测 */
  for (const nm of WF_BUILD_INTERNAL_SKILLS) {
    if (seen.has(nm)) continue;
    const sk = await resolveSkillByName(nm);
    if (!sk || !sk.body) continue;
    const meta = parseSkillMarkdownMeta(sk.body);
    const c = skillMenuClassify({
      name: nm,
      title: meta.title,
      description: meta.description,
    });
    all.push({
      name: nm,
      title: meta.title || nm,
      description: meta.description,
      cat: c.cat,
      type: c.type,
      internal: true,
    });
    seen.add(nm);
  }
  all.sort((a, b) => {
    const d = wfBuildRank(a) - wfBuildRank(b);
    if (d) return d;
    return String(a.title || a.name).localeCompare(
      String(b.title || b.name),
      "zh",
    );
  });
  const build = all.filter(
    (s) => s.cat === "workflow" && !WF_BUILD_SKIP_TYPES[s.type],
  );
  return { build, all };
}

/* ---------- 构建会话的 Agent 设定：模型 / 模式（预设）/ 思考强度 */

/** 归一：脏值（服务商被删 / 档位已废）一律当未选，绝不把不存在的模型带进会话 */
function wfBuildAgentNormalize(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const preset =
    typeof devPresetKnown === "function"
      ? devPresetKnown(r.preset)
      : String(r.preset || "").trim();
  const effort =
    typeof devEffortKnown === "function"
      ? devEffortKnown(r.effort)
      : String(r.effort || "").trim();
  return {
    provider: String(r.provider || "").trim(),
    model: String(r.model || "").trim(),
    preset: preset || "",
    effort: effort || "",
  };
}

/** 对话框里的三格选择器：模型（按服务商分组）/ 模式 / 思考强度（改选即写回 state.agent） */
function wfBuildAgentPicker(host, state) {
  const a = state.agent;
  const lab = document.createElement("div");
  lab.className = "wfb-lab";
  lab.textContent = I18n.t("Agent 设定（模型 / 模式 / 思考强度）");
  host.appendChild(lab);
  const grid = document.createElement("div");
  grid.className = "wfb-agent";
  host.appendChild(grid);
  const addOpt = (sel, value, text, tip) => {
    const o = document.createElement("option");
    o.value = value;
    o.textContent = text;
    if (tip) o.title = tip;
    sel.appendChild(o);
    return o;
  };
  const cell = (label, sel) => {
    const w = document.createElement("div");
    w.className = "wfb-agent-cell";
    const l = document.createElement("span");
    l.className = "wfb-agent-lab";
    l.textContent = label;
    sel.className = "mt-form-input wfb-agent-sel";
    w.appendChild(l);
    w.appendChild(sel);
    grid.appendChild(w);
  };
  /* 模型格：值 = 路由|模型 id（路由与模型必须成对，换模型即换路由） */
  const modSel = document.createElement("select");
  addOpt(modSel, "", I18n.t("跟随默认（不指定）"));
  let anyModel = 0;
  const groups =
    typeof devAgentModelGroups === "function" ? devAgentModelGroups() || [] : [];
  for (const g of groups) {
    const models = g.models || [];
    if (!models.length) continue;
    const og = document.createElement("optgroup");
    og.label = g.name || g.id;
    for (const m of models) {
      addOpt(og, g.id + "|" + m, String(m));
      anyModel++;
    }
    modSel.appendChild(og);
  }
  const curKey = a.provider && a.model ? a.provider + "|" + a.model : "";
  modSel.value = curKey;
  if (modSel.value !== curKey) modSel.value = ""; /* 已不在清单里（服务商被删）→ 跟随默认 */
  modSel.onchange = () => {
    const v = String(modSel.value || "");
    if (!v) {
      a.provider = "";
      a.model = "";
      return;
    }
    const at = v.indexOf("|");
    a.provider = v.slice(0, at);
    a.model = v.slice(at + 1);
  };
  cell(I18n.t("模型"), modSel);
  if (!anyModel) {
    const hint = document.createElement("div");
    hint.className = "wfb-agent-hint";
    hint.textContent = I18n.t(
      "暂无可用模型：请先在 设置 → 模型服务 中添加服务商与模型。",
    );
    grid.appendChild(hint);
  }
  /* 模式格：档位真源 AGENT_PRESETS（与会话 / 开发节点同一张表），不另抄一份 */
  const preSel = document.createElement("select");
  addOpt(preSel, "", I18n.t("跟随默认（不指定）"));
  for (const p of (typeof AGENT_PRESETS !== "undefined" && AGENT_PRESETS) || [])
    addOpt(preSel, p.id, I18n.t(p.labelKey), p.hint ? I18n.t(p.hint) : "");
  preSel.value = a.preset || "";
  preSel.onchange = () => {
    a.preset = String(preSel.value || "");
  };
  cell(I18n.t("模式"), preSel);
  /* 思考强度格：真源 AGENT_EFFORT_UI_ORDER（无 / 轻 / 标准 / 强 / 最强） */
  const effSel = document.createElement("select");
  addOpt(effSel, "", I18n.t("跟随默认（不指定）"));
  const order =
    (typeof AGENT_EFFORT_UI_ORDER !== "undefined" && AGENT_EFFORT_UI_ORDER) ||
    ["low", "high", "xhigh", "max"];
  const effLabels =
    (typeof AGENT_EFFORT_LABELS !== "undefined" && AGENT_EFFORT_LABELS) || {};
  for (const v of order) {
    let label = "";
    if (typeof agentEffortLabelOf === "function") {
      try {
        label = String(agentEffortLabelOf(v) || "");
      } catch (_) {}
    }
    addOpt(effSel, v, label || I18n.t(effLabels[v] || "标准"));
  }
  effSel.value = a.effort || "";
  effSel.onchange = () => {
    a.effort = String(effSel.value || "");
  };
  cell(I18n.t("思考强度"), effSel);
}

/** 对话框内容：工具单选列表 + Agent 设定 + 「仅显示生成类」开关 + 要求输入框（写入 ref） */
function buildWorkflowToolPicker(host, groups, ref, state) {
  const lab = (text) => {
    const d = document.createElement("div");
    d.className = "wfb-lab";
    d.textContent = text;
    host.appendChild(d);
    return d;
  };
  lab(I18n.t("工具（工作流生成技能）"));
  const list = document.createElement("div");
  list.className = "wfb-list";
  host.appendChild(list);
  const footRow = document.createElement("div");
  footRow.className = "wfb-foot";
  host.appendChild(footRow);
  /* Agent 设定（模型 / 模式 / 思考强度）：与开发节点同一套真源与语义，
     用户没选 = 跟随当前默认（构建会话里仍可随时切换） */
  wfBuildAgentPicker(host, state);
  lab(I18n.t("构建要求"));
  const ta = document.createElement("textarea");
  ta.className = "mt-form-input wfb-req";
  ta.rows = 5;
  ta.placeholder = I18n.t(
    "例如：读取「素材清单」里的条目，逐条生成商品文案与主图提示词，输出 YAML 并保存；输入节点放上方，再给一个控制节点一键重跑……",
  );
  ta.value = String(state.req || "");
  host.appendChild(ta);
  const hint = document.createElement("p");
  hint.className = "mt-form-hint";
  hint.textContent = I18n.t(
    "Ctrl+Enter 开始构建 · Esc 取消 · 要求写得越具体（输入来源 / 处理步骤 / 输出格式），生成结果越接近预期",
  );
  host.appendChild(hint);
  ref.ta = ta;
  ref.focus = () => {
    setTimeout(() => {
      try {
        ta.focus();
      } catch (_) {}
    }, 0);
  };
  const render = () => {
    const shown =
      state.onlyBuild && groups.build.length ? groups.build : groups.all;
    list.innerHTML = "";
    footRow.innerHTML = "";
    if (!shown.some((s) => s.name === state.chosen))
      state.chosen = shown.length ? shown[0].name : "";
    for (const s of shown) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "wfb-item" + (s.name === state.chosen ? " on" : "");
      b.title = "/" + s.name + (s.description ? "\n" + s.description : "");
      const ck = document.createElement("span");
      ck.className = "wfb-check";
      ck.textContent = s.name === state.chosen ? "✓" : "";
      const copy = document.createElement("span");
      copy.className = "wfb-copy";
      const nm = document.createElement("span");
      nm.className = "wfb-name";
      nm.textContent = s.title || s.name;
      const cmd = document.createElement("em");
      cmd.textContent = "/" + s.name;
      nm.appendChild(cmd);
      copy.appendChild(nm);
      if (s.description) {
        const ds = document.createElement("span");
        ds.className = "wfb-desc";
        ds.textContent = s.description;
        copy.appendChild(ds);
      }
      const tag = document.createElement("span");
      tag.className = "wfb-tag";
      tag.textContent = I18n.t(
        s.type || (s.cat === "workflow" ? "画布搭建" : "通用"),
      );
      b.appendChild(ck);
      b.appendChild(copy);
      b.appendChild(tag);
      b.onclick = () => {
        state.chosen = s.name;
        render();
      };
      list.appendChild(b);
    }
    if (!shown.length) {
      const e = document.createElement("div");
      e.className = "wfb-empty";
      e.textContent = I18n.t("暂无可用技能");
      list.appendChild(e);
    }
    if (groups.build.length) {
      const lb = document.createElement("label");
      lb.className = "wfb-filter";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = !!state.onlyBuild;
      cb.onchange = () => {
        state.onlyBuild = cb.checked;
        render();
      };
      const sp = document.createElement("span");
      sp.textContent = I18n.t("仅显示工作流生成类技能");
      lb.appendChild(cb);
      lb.appendChild(sp);
      footRow.appendChild(lb);
    }
    const cnt = document.createElement("i");
    cnt.textContent =
      I18n.t("共 ") +
      (state.onlyBuild && groups.build.length
        ? groups.build.length
        : groups.all.length) +
      I18n.t(" 个可选工具");
    footRow.appendChild(cnt);
  };
  render();
}

/* ============ 构建工作流 → 新建独立绑定会话（不再借用画布助手） ============ */

/* 会话标题「构建 · 画布名」：同一画布的构建会话靠它认出来（标题会随会话一起落盘，重启后仍有效） */
function wfBuildSessionTitle() {
  return I18n.t("构建 · ") + ((S.wf && S.wf.name) || I18n.t("未命名画布"));
}

/* 契约消息（会话首条）：只交代目标画布与工作边界；
   技能正文 + 构建要求由首轮「/技能名 要求」注入，正文不在上下文里重复两遍 */
function wfBuildContractText() {
  const name = (S.wf && S.wf.name) || I18n.t("未命名画布");
  const ws = wfWorkspace();
  const lines = [
    I18n.t("【画布构建任务书】") + " " + name,
    I18n.t(
      "本会话由画布右键「构建工作流」新建并绑定该画布：技能流程、构建要求与后续迭代都在这里进行，不再占用右侧画布助手。",
    ),
    I18n.t("工作范围：仅当前画布「") +
      name +
      I18n.t("」；动手改画布前先 mtnode_canvas_get 看清现状，不要编造已有节点。"),
  ];
  if (ws) lines.push(I18n.t("会话工作区：") + ws);
  lines.push(
    I18n.t(
      "严格按技能说明书写的流程执行：技能要求由用户提供信息（项目路径 / 拆解粒度 / 方案取舍）时，先询问并等待确认，不要臆测。",
    ),
  );
  return lines.join("\n");
}

/* 同一画布已有在跑的构建会话：两条会话同时改一张画布会互相覆盖，先挡住。
   占用判断走展示口径 sessionBusyForUi：它名下跑着计划并行组时 st.running 是 false，
   但那些子任务照样在往画布上写 —— 只看 sessionIsRunning 会放行第二条构建。 */
function runningWfBuildSession() {
  const title = wfBuildSessionTitle();
  return (
    agentSessions().find(
      (s) =>
        s &&
        s.title === title &&
        (typeof sessionBusyForUi === "function"
          ? sessionBusyForUi(s)
          : sessionIsRunning(s)),
    ) || null
  );
}

/* 每次发起构建都新建会话运行：上下文干净（首轮 = 任务书），工作区 = 画布统一目录。
   Agent 设定 = 用户在「构建工作流」对话框里选的模型 / 模式 / 思考强度（与开发节点同一套
   语义：空 = 跟随当前默认智能路由 / 默认预设 / 标准档），未选时回落原来的默认口径。 */
function createWfBuildSession(agent) {
  if (!S.wf) return null;
  const a = wfBuildAgentNormalize(agent);
  const route =
    a.provider ||
    (typeof preferredAgentProviderRoute === "function"
      ? preferredAgentProviderRoute()
      : "deepseek-official");
  const sess = {
    id: uid("as"),
    title: wfBuildSessionTitle(),
    workspace: dshWorkspaceOf(null),
    /* 所属画布 = 发起构建时用户看到的那张图（此后不随切画布漂移） */
    canvasWfId: currentVisibleWfId(),
    preset: a.preset || AGENT_PRESET_DEFAULT,
    provider: route || "deepseek-official",
    model:
      a.model ||
      (typeof preferredAgentModelForRoute === "function"
        ? preferredAgentModelForRoute(route) || ""
        : ""),
    effort: a.effort || "high",
    messages: [],
    archived: false,
    updatedAt: Date.now(),
  };
  /* 工作目录创建即冻结（本次需求）：解析不出具体目录时锁默认目录，运行期不再按当前画布现算 */
  if (!String(sess.workspace || "").trim() && typeof agentFreezeSessionWorkspace === "function")
    agentFreezeSessionWorkspace(sess);
  sess.messages.unshift({
    role: "user",
    content: wfBuildContractText(),
    _src: "wf-build",
    at: Date.now(),
  });
  agentSessions().unshift(sess);
  return sess;
}

/**
 * 右键 · 构建工作流：选择工作流生成类技能（工具）+ 填写要求
 * → 确认后将新建一个绑定当前画布的独立 agent 会话，在其中执行（改画布仍按用户的审批设置生效）。
 * 不再投递给画布助手：一轮架构还原会把大量扫描与画布编辑上下文灌进助手会话，污染画布助手。
 */
async function promptBuildWorkflow(pt, retryState) {
  if (!S.wf) return;
  const sup = dshSupported();
  if (!sup.ok) {
    toast(sup.reason, "warn");
    return;
  }
  const groups = await collectWorkflowBuildSkills();
  if (!groups.all.length) {
    toast(
      I18n.t(
        "未找到可用的工作流生成技能：请先在 设置 → 技能 安装 generate-workflow",
      ),
      "warn",
    );
    return;
  }
  const state = {
    chosen:
      (retryState && retryState.chosen) ||
      (groups.build.length ? groups.build[0].name : groups.all[0].name),
    req: (retryState && retryState.req) || "",
    onlyBuild: groups.build.length ? true : false,
    /* Agent 设定（模型 / 模式 / 思考强度）：沿用上次为该画布选的值，未选 = 跟随默认 */
    agent: wfBuildAgentNormalize(
      (retryState && retryState.agent) || (S.wf && S.wf.wfBuildAgent),
    ),
  };
  const ref = {};
  const res = await mtDialogForm({
    title: I18n.t("构建工作流"),
    wide: true,
    rows: [
      [I18n.t("目标画布"), S.wf.name || I18n.t("未命名画布")],
    ],
    msg: I18n.t(
      "选择要使用的工具（工作流生成类技能），并填写要求。确认后将新建一个绑定当前画布的独立会话在其中执行（不使用画布助手）。",
    ),
    actions: [
      { id: "cancel", label: I18n.t("取消") },
      { id: "build", label: I18n.t("开始构建"), primary: true },
    ],
    custom: (host) => {
      buildWorkflowToolPicker(host, groups, ref, state);
      if (ref.focus) ref.focus();
    },
  });
  if (!res || res.action !== "build") return;
  const skill = groups.all.find((s) => s.name === state.chosen) || groups.all[0];
  const req = String((ref.ta && ref.ta.value) || "").trim();
  if (!req) {
    toast(I18n.t("请先填写构建要求"), "warn");
    await promptBuildWorkflow(pt, { chosen: skill.name, req: "", agent: state.agent });
    return;
  }
  /* 先确认技能正文真取到了：内置技能（skillList 探测不到）读不到就直接中止，绝不静默丢技能 */
  const resolved = await resolveSkillByName(skill.name);
  if (!resolved || !String(resolved.body || "").trim()) {
    toast(
      I18n.t("技能正文读取失败，未发起构建：") + (skill.title || skill.name),
      "err",
    );
    return;
  }
  /* 占用判断只看构建会话自身（不再看画布助手是否在跑） */
  const busy = runningWfBuildSession();
  if (busy) {
    toast(
      I18n.t("该画布的构建会话正在执行中：请等待完成或先终止，再发起构建"),
      "warn",
    );
    return;
  }
  /* 用户选定的 Agent 设定随画布落盘：下次为同一画布发起构建沿用同一套。
     三项都没选（跟随默认）就不写字段，别让画布 JSON 多一个空对象。 */
  const agentSel = wfBuildAgentNormalize(state.agent);
  if (agentSel.provider || agentSel.model || agentSel.preset || agentSel.effort)
    S.wf.wfBuildAgent = agentSel;
  else delete S.wf.wfBuildAgent;
  scheduleSave();
  const sess = createWfBuildSession(state.agent);
  if (!sess) return;
  S.agentActiveId = sess.id;
  await agentTouchSession();
  renderAgentSessionSidebar();
  updateRunQueuePanel();
  toast(
    I18n.t("已创建构建会话「") +
      (sess.title || "") +
      I18n.t("」并在后台运行（留在画布 · 左下角队列 / 会话列表可看进度）"),
    "ok",
  );
  try {
    /* 首轮注入「技能正文 + 构建要求」：正常走行首斜杠命令（agentSessionSend → */
    const slashOk = /^[a-zA-Z0-9_-]+$/.test(String(skill.name || ""));
    const turn = slashOk
      ? "/" + skill.name + " " + req
      : skillTaskPrompt({
          name: skill.name,
          title: skill.title || skill.name,
          body: resolved.body,
          arg: req,
        });
    await agentSessionSend(turn, { sessionId: sess.id });
  } catch (err) {
    toast(
      I18n.t("构建会话启动失败：") + ((err && err.message) || String(err)),
      "err",
    );
  }
}


/* 画布上按下鼠标前先把「上一个输入区」放下：焦点从画布之外的输入控件收回、残留的文字选区清掉。 */
function canvasPointerReleaseFocus(ev) {
  const t = ev && ev.target && ev.target.nodeType === 1 ? ev.target : null;
  if (!t || typeof t.closest !== "function" || !t.closest(".fn-canvas")) return false;
  let changed = false;
  const ae = document.activeElement;
  if (
    ae &&
    ae.nodeType === 1 &&
    ae !== document.body &&
    ae !== document.documentElement
  ) {
    const tag = String(ae.tagName || "").toLowerCase();
    const isField =
      ae.isContentEditable || tag === "input" || tag === "textarea" || tag === "select";
    const owner = t.closest(".wf-node");
    const keep =
      !!owner && typeof owner.contains === "function" && owner.contains(ae);
    if (isField && !keep) {
      try {
        ae.blur();
        changed = true;
      } catch (_) {}
    }
  }
  const sel = window.getSelection && window.getSelection();
  if (sel && !sel.isCollapsed && typeof sel.removeAllRanges === "function") {
    sel.removeAllRanges();
    changed = true;
  }
  return changed;
}
/* ── 画布滚轮：节点内容区自己滚，别缩放镜头 */
function canvasWheelAxis(ev) {
  const dx = Number(ev && ev.deltaX) || 0;
  const dy = Number(ev && ev.deltaY) || 0;
  if (!dx && !dy) return "";
  /* 纯横向（触控板横滑 / Shift+滚轮）：看横向滚动；两轴都有时以竖向为主 */
  if (!dy && dx) return "x";
  return "y";
}
