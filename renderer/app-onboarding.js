"use strict";
/* renderer/app-onboarding.js — Agent 优先 / MCP 驱动交互引导体系
 * ============================================================================
 * 定位：MTNode 的主方向是「由内置 Agent 或第三方 Agent 通过 MCP 操作软件，
 *       人类负责下目标、监督、审批与微调」。
 * 组件：
 *   1. 引导中心弹窗（#mtOnboardingDlg，persistent，只能由 ✕ / 按钮 / Esc 关闭）
 *      · 快速上手（内置 Agent + MCP 服务端双轨接入 + 4 步进度清单）
 *      · 指令示范（5 条场景化口令：交给画布助手 / 去会话执行 / 复制给外部 MCP Agent）
 *      · 监督与微调（4 个人类关键抓手 + 界面聚光灯定位 + 快捷键速查）
 *   2. 空画布「Agent 指挥起航卡」（#mtEmptyCanvasGuide，不拦截画布拖拽与右键）
 *   3. Spotlight 聚光灯交互导览（2 条 60 秒导览 + 单点目标定位）
 * 持久化：S.config.onboarding（仅落 %APPDATA%）
 * ============================================================================
 */
(function () {
  const OB = {
    tab: "start",
    mcpInfo: null,
    tour: null,
    resizeBound: false,
    keyBound: false,
  };

  function T(s, vars) {
    try {
      if (window.I18n && typeof window.I18n.t === "function") return window.I18n.t(s, vars);
    } catch (_) {}
    let out = String(s == null ? "" : s);
    if (vars && typeof vars === "object") {
      for (const k of Object.keys(vars)) out = out.split("{" + k + "}").join(String(vars[k]));
    }
    return out;
  }

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = String(text);
    return n;
  }

  function notify(msg, kind) {
    try {
      if (typeof toast === "function") toast(msg, kind || "ok");
    } catch (_) {}
  }

  function defaultState() {
    return {
      seen: false,
      hideEmptyHint: false,
      steps: {
        commander: false,
        firstCommand: false,
        supervise: false,
        workspace: false,
      },
    };
  }

  function getState() {
    if (typeof S === "undefined" || !S) return defaultState();
    if (!S.config || typeof S.config !== "object") S.config = {};
    if (!S.config.onboarding || typeof S.config.onboarding !== "object") {
      S.config.onboarding = defaultState();
    }
    const st = S.config.onboarding;
    if (!st.steps || typeof st.steps !== "object") st.steps = defaultState().steps;
    return st;
  }

  function saveState() {
    try {
      if (typeof settingsSaved === "function") {
        settingsSaved(0);
        return;
      }
      if (typeof S !== "undefined" && S && S.config && window.api && typeof window.api.configSave === "function") {
        Promise.resolve(window.api.configSave(S.config)).catch(() => {});
      }
    } catch (_) {}
  }

  function markStep(stepKey, done) {
    const st = getState();
    const val = done !== false;
    if (st.steps[stepKey] === val) return;
    st.steps[stepKey] = val;
    saveState();
    paintHub();
  }

  function setEmptyHintHidden(hidden) {
    const st = getState();
    st.hideEmptyHint = !!hidden;
    saveState();
    syncEmptyCanvas();
    paintHub();
  }

  function builtinAgentReady() {
    try {
      if (typeof dsKeyReady === "function" && dsKeyReady()) return true;
    } catch (_) {}
    try {
      if (typeof relayUsableNow === "function" && relayUsableNow()) return true;
    } catch (_) {}
    try {
      const provs = S && S.config && Array.isArray(S.config.providers) ? S.config.providers : [];
      return provs.some((p) => p && !p.disabled && p.type === "text_openai" && String(p.apiKey || "").trim());
    } catch (_) {
      return false;
    }
  }

  function mcpRunningNow() {
    const info = OB.mcpInfo;
    return !!(info && info.running);
  }

  function mcpStatusBadge() {
    const info = OB.mcpInfo;
    if (!info) return { cls: "", label: T("检测中…") };
    if (info.running) return { cls: "ok", label: T("运行中") };
    if (info.enabled) return { cls: "warn", label: T("启动中") };
    return { cls: "warn", label: T("已关闭") };
  }

  function mcpEndpointText() {
    const info = OB.mcpInfo;
    if (!info) return "";
    if (info.url) return String(info.url);
    if (info.endpoint) return String(info.endpoint);
    if (info.port) return "http://127.0.0.1:" + info.port + "/mcp";
    return "";
  }

  async function refreshMcpInfo() {
    if (!window.api || typeof window.api.mcpStatus !== "function") return null;
    try {
      const r = await window.api.mcpStatus();
      OB.mcpInfo = r && typeof r === "object" ? r : null;
      if (mcpRunningNow()) {
        const st = getState();
        if (!st.steps.commander) {
          st.steps.commander = true;
          saveState();
        }
      }
      return OB.mcpInfo;
    } catch (_) {
      return null;
    }
  }

  function autoDetectSteps() {
    const st = getState();
    let changed = false;
    if (!st.steps.commander && (builtinAgentReady() || mcpRunningNow())) {
      st.steps.commander = true;
      changed = true;
    }
    const hasNodes = typeof S !== "undefined" && S && S.wf && Array.isArray(S.wf.nodes) && S.wf.nodes.length > 0;
    if (!st.steps.firstCommand && hasNodes) {
      st.steps.firstCommand = true;
      changed = true;
    }
    if (changed) saveState();
  }

  function openMcpServerConfig() {
    closeHub();
    try {
      if (typeof openExtManagerDialog === "function") {
        openExtManagerDialog("server");
        return;
      }
    } catch (_) {}
    notify(T("请在「插件 → 扩展能力管理 → 服务端」开启并复制 MCP 配置"), "warn");
  }

  function openBuiltinKeyConfig() {
    closeHub();
    try {
      if (typeof dsOpenOnboard === "function") {
        dsOpenOnboard();
        return;
      }
    } catch (_) {}
    try {
      if (typeof openSettings === "function") openSettings();
    } catch (_) {}
  }

  async function copyText(text) {
    const raw = String(text || "");
    if (!raw) return false;
    try {
      if (typeof appClipboardWrite === "function") {
        const r = await appClipboardWrite(raw);
        return !!(r && r.ok);
      }
    } catch (_) {}
    return false;
  }

  function prefillAgentPrompt(promptText, target) {
    const mode = target === "agent" ? "agent" : "assist";
    const text = String(promptText || "").trim();
    closeHub();
    markStep("firstCommand", true);
    if (mode === "agent") {
      try {
        if (typeof setView === "function") setView("agent");
      } catch (_) {}
      setTimeout(() => {
        const ta = document.getElementById("agentInput");
        if (ta) {
          ta.value = text;
          ta.focus();
          try {
            if (window.MTGrowInput && MTGrowInput.refresh) MTGrowInput.refresh(ta);
          } catch (_) {}
        }
        notify(T("已填入智能会话输入框，检查后按发送即可指挥 Agent"), "ok");
      }, 80);
      return;
    }
    try {
      if (typeof setView === "function" && typeof S !== "undefined" && S && S.view !== "workflow") {
        setView("workflow");
      }
    } catch (_) {}
    try {
      if (typeof setAssistOpen === "function") setAssistOpen(true);
    } catch (_) {}
    setTimeout(() => {
      const ta = document.getElementById("assistInput");
      if (ta) {
        ta.value = text;
        ta.focus();
        try {
          if (window.MTGrowInput && MTGrowInput.refresh) MTGrowInput.refresh(ta);
        } catch (_) {}
      }
      notify(T("已填入画布助手输入框，确认后发送即可开始"), "ok");
    }, 80);
  }

  /* ── 场景化指令库 ─────────────────────────────────────────────────────── */
  const DEMO_PROMPTS = [
    {
      id: "canvas_flow",
      title: "画布自动搭流",
      tag: "画布 / MCP",
      text: "帮我在当前画布搭一条「主题输入 → AI 润色文案 → AI 生成配图」的流程，自动排好版并连好线，先停下来等我确认后再运行。",
    },
    {
      id: "local_media",
      title: "本地媒体模型流水线",
      tag: "音视频 / 本地插件",
      text: "先检查我本机已安装了哪些本地生图、配音或视频插件，然后结合当前需求推荐并搭建一条可复跑的创作流程，关键参数先问我。",
    },
    {
      id: "research_graph",
      title: "研究课题与知识图谱",
      tag: "研究视图",
      text: "在当前画布的研究视图中围绕「如何构建高效的个人 AI 工作流」建一份结构化笔记框架，拆出核心观点、待查问题并准备转为知识图谱。",
    },
    {
      id: "director_short",
      title: "导演台短片制作",
      tag: "导演台",
      text: "帮我在导演台新建一个 30 秒科幻短片项目，写出故事梗概、主要角色与场景清单，并拆分前 4 个分镜草稿，等我审阅后再生成画面。",
    },
    {
      id: "pack_workflow",
      title: "封装复用工作流",
      tag: "工具 / 工作流库",
      text: "检查当前画布上已经跑通的节点链路，把它们收进一个清晰的节点层（暴露必要的输入与输出端口），方便我后续一键复用或分享到工坊。",
    },
  ];

  /* ── 2 条 60 秒交互导览 ───────────────────────────────────────────────── */
  const TOURS = {
    command: {
      id: "command",
      name: "用 Agent 指挥 MTNode",
      steps: [
        {
          selector: "#btnAssist",
          title: "画布助手：随时指挥当前画布",
          body: "点开右侧画布助手（✦），直接用自然语言说目标。AI 会自己读取画布、增删节点、连线并排版，你只负责确认与微调。",
        },
        {
          selector: "#btnToolAgent",
          title: "智能会话：全屏长任务指挥台",
          body: "做跨文件拆解、联网调研、写应用或长流程任务时切到「会话」。你可以随时插话纠偏、暂停或回看每一步工具调用。",
        },
        {
          selector: "#btnPlugins",
          title: "扩展能力与 MCP 服务端（主力推荐）",
          body: "点击「插件 → 扩展能力管理 → 服务端」，把 MTNode 的 MCP 配置一键复制给 Claude、Cursor、Codex 或 Antigravity，让外部 Agent 直接托管整套工作站。",
          actionLabel: "打开 MCP 服务端配置",
          onAction: openMcpServerConfig,
        },
        {
          selector: "#btnApprovals",
          title: "审批与权限闸门：人把守关键边界",
          body: "所有高风险操作、命令执行、工具与识图权限都收在这里。你可以按需设为逐次询问或自动放行，既高效又可控。",
        },
      ],
    },
    supervise: {
      id: "supervise",
      name: "人类监督与微调",
      steps: [
        {
          selector: "#canvas",
          title: "透明画布：Agent 做的每一步都看得见",
          body: "Agent 搭出的节点和连线都会真实落在这张画布上。不满意某个提示词或参数？直接改完点该节点头部的 ▶ 即可单独重跑下游。",
        },
        {
          selector: "#btnDirector",
          title: "多工作台协作：画布 / 研究 / 导演台",
          body: "除了节点画布，你还可以让 Agent 在「研究」里整理笔记图谱，在「导演台」里编剧本、分镜与剪辑；人随时切换视图审阅定稿。",
        },
        {
          selector: "#btnAssets",
          title: "素材库、算力与插件底座",
          body: "把常用参考图、音色和资料放进素材库，Agent 就能直接引用；需要本地大模型或云端算力时，在「插件」与「算力」统一管理。",
        },
        {
          selector: "footer.statusbar",
          title: "底栏快捷键：随时召唤与接管",
          body: "按 F1 唤起快捷会话、F2 打开 DeepSeek 抽屉、F3 语音播报、F4 全局语音输入；不靠层层菜单，随时开口就能指挥。",
        },
      ],
    },
  };

  /* ── 引导中心弹窗（persistent） ───────────────────────────────────────── */
  function ensureHubDlg() {
    let host = document.getElementById("mtOnboardingDlg");
    if (host) return host;
    host = el("div", "mt-dialog mt-guide-dlg");
    host.id = "mtOnboardingDlg";
    host.innerHTML =
      '<div class="mt-dialog-box mt-guide-box" role="dialog" aria-modal="true" aria-labelledby="mtGuideTitle">' +
      '<div class="mt-guide-head">' +
      '<div class="mt-guide-head-left">' +
      '<span class="mt-guide-badge" id="mtGuideBadge"></span>' +
      '<b id="mtGuideTitle"></b>' +
      "</div>" +
      '<button type="button" class="mini mt-guide-x" id="mtGuideClose" aria-label="关闭">✕</button>' +
      "</div>" +
      '<div class="mt-guide-hero">' +
      '<div class="mt-guide-hero-text">' +
      '<div class="mt-guide-hero-title" id="mtGuideHeroTitle"></div>' +
      '<div class="mt-guide-hero-desc" id="mtGuideHeroDesc"></div>' +
      "</div>" +
      '<div class="mt-guide-hero-acts">' +
      '<button type="button" class="mini mt-guide-btn-pri" id="mtGuideRunTour"></button>' +
      '<button type="button" class="mini" id="mtGuideOpenMcp"></button>' +
      "</div>" +
      "</div>" +
      '<div class="mt-guide-tabs" role="tablist">' +
      '<button type="button" class="mt-guide-tab" data-tab="start" role="tab"></button>' +
      '<button type="button" class="mt-guide-tab" data-tab="prompts" role="tab"></button>' +
      '<button type="button" class="mt-guide-tab" data-tab="supervise" role="tab"></button>' +
      "</div>" +
      '<div class="mt-guide-body" id="mtGuideBody"></div>' +
      '<div class="mt-guide-foot">' +
      '<div class="mt-guide-foot-left">' +
      '<label class="mt-guide-foot-toggle"><input type="checkbox" id="mtGuideShowEmpty"> <span id="mtGuideShowEmptyTxt"></span></label>' +
      "</div>" +
      '<button type="button" class="mini primary" id="mtGuideOk"></button>' +
      "</div>" +
      "</div>";
    document.body.appendChild(host);

    /* persistent：禁止点蒙层自动关闭，只能通过 ✕ / 底部按钮 / 顶栏开关 / Esc 关闭 */
    host.querySelector("#mtGuideClose").onclick = () => closeHub();
    host.querySelector("#mtGuideOk").onclick = () => closeHub();
    host.querySelector("#mtGuideRunTour").onclick = () => {
      closeHub();
      startTour("command");
    };
    host.querySelector("#mtGuideOpenMcp").onclick = () => openMcpServerConfig();
    host.querySelectorAll(".mt-guide-tab").forEach((btn) => {
      btn.onclick = () => {
        OB.tab = btn.dataset.tab || "start";
        paintHub();
      };
    });
    host.querySelector("#mtGuideShowEmpty").onchange = (ev) => {
      setEmptyHintHidden(!ev.target.checked);
    };
    return host;
  }

  function paintStartTab(body) {
    autoDetectSteps();
    const st = getState();
    const aiOk = builtinAgentReady();
    const mcpOk = mcpRunningNow();
    const mcpUrl = mcpEndpointText();

    const tracks = el("div", "mt-guide-tracks");

    /* MCP 服务端（主力推荐） */
    const mcpCard = el("div", "mt-guide-track is-primary");
    const mcpHd = el("div", "mt-guide-track-hd");
    const mcpBadge = mcpStatusBadge();
    mcpHd.appendChild(el("span", "mt-guide-track-title", T("第三方 Agent · MCP 服务端")));
    mcpHd.appendChild(el("span", "mt-guide-pill" + (mcpBadge.cls ? " " + mcpBadge.cls : ""), mcpBadge.label));
    mcpCard.appendChild(mcpHd);
    mcpCard.appendChild(el("div", "mt-guide-track-desc", T("让 Claude、Cursor、Codex、Antigravity 等外部 Agent 直接读写画布、调用工具与编排工作流。")));
    if (mcpOk && mcpUrl) {
      mcpCard.appendChild(el("div", "mt-guide-track-meta", mcpUrl));
    }
    const mcpActs = el("div", "mt-guide-track-acts");
    const mcpBtn = el("button", "mini mt-guide-btn-pri", T("打开 MCP 服务端配置"));
    mcpBtn.type = "button";
    mcpBtn.onclick = () => openMcpServerConfig();
    mcpActs.appendChild(mcpBtn);
    mcpCard.appendChild(mcpActs);
    tracks.appendChild(mcpCard);

    /* 内置 Agent */
    const aiCard = el("div", "mt-guide-track");
    const aiHd = el("div", "mt-guide-track-hd");
    aiHd.appendChild(el("span", "mt-guide-track-title", T("内置 Agent（零外部依赖）")));
    aiHd.appendChild(el("span", "mt-guide-pill " + (aiOk ? "ok" : "warn"), aiOk ? T("已就绪") : T("待配置")));
    aiCard.appendChild(aiHd);
    aiCard.appendChild(el("div", "mt-guide-track-desc", T("无需额外客户端，打开右侧画布助手或「会话」视图就能直接用自然语言指挥 MTNode。")));
    const aiActs = el("div", "mt-guide-track-acts");
    if (aiOk) {
      const openAssistBtn = el("button", "mini", T("打开画布助手下指令"));
      openAssistBtn.type = "button";
      openAssistBtn.onclick = () => prefillAgentPrompt(DEMO_PROMPTS[0].text, "assist");
      aiActs.appendChild(openAssistBtn);
    } else {
      const cfgKeyBtn = el("button", "mini primary", T("配置模型 Key"));
      cfgKeyBtn.type = "button";
      cfgKeyBtn.onclick = () => openBuiltinKeyConfig();
      aiActs.appendChild(cfgKeyBtn);
    }
    const tourBtn = el("button", "mini", T("60 秒导览"));
    tourBtn.type = "button";
    tourBtn.onclick = () => {
      closeHub();
      startTour("command");
    };
    aiActs.appendChild(tourBtn);
    aiCard.appendChild(aiActs);
    tracks.appendChild(aiCard);

    body.appendChild(tracks);

    /* 4 步上手清单 */
    const stepDefs = [
      {
        key: "commander",
        title: "接通指挥入口（MCP 服务端或内置模型 Key）",
        desc: "二选一或同时启用：外部 Agent 通过 MCP 全托管，内置 Agent 开箱即用。",
        action: mcpOk || aiOk ? "查看 MCP 配置" : "去配置",
        run: () => (mcpOk || aiOk ? openMcpServerConfig() : openBuiltinKeyConfig()),
      },
      {
        key: "firstCommand",
        title: "让 Agent 替你完成第一个任务",
        desc: "直接下目标（例如「搭一条文案润色 + 配图流程，排好版等我确认」），不必手动找节点。",
        action: "去选示范指令",
        run: () => {
          OB.tab = "prompts";
          paintHub();
        },
      },
      {
        key: "supervise",
        title: "掌握监督与微调抓手",
        desc: "了解审批闸门、实时插话/暂停，以及如何在画布上局部改参数并单独重跑下游。",
        action: "开始监督导览",
        run: () => {
          closeHub();
          markStep("supervise", true);
          startTour("supervise");
        },
      },
      {
        key: "workspace",
        title: "了解工作台边界与本地生态",
        desc: "按需在「插件」装本地模型、在「素材库」存资料、在「算力」连显卡，在「研究/导演台」定稿。",
        action: "查看抓手与快捷键",
        run: () => {
          markStep("workspace", true);
          OB.tab = "supervise";
          paintHub();
        },
      },
    ];

    const doneCount = stepDefs.filter((s) => !!st.steps[s.key]).length;
    const secHd = el("div", "mt-guide-sec-hd");
    secHd.appendChild(el("b", "", T("上手进度清单")));
    const progWrap = el("div", "mt-guide-progress-wrap");
    progWrap.appendChild(el("span", "", doneCount + " / " + stepDefs.length));
    const bar = el("div", "mt-guide-progress-bar");
    const fill = el("div", "mt-guide-progress-fill");
    fill.style.width = Math.round((doneCount / stepDefs.length) * 100) + "%";
    bar.appendChild(fill);
    progWrap.appendChild(bar);
    secHd.appendChild(progWrap);
    body.appendChild(secHd);

    const list = el("div", "mt-guide-checklist");
    for (const def of stepDefs) {
      const done = !!st.steps[def.key];
      const row = el("div", "mt-guide-step" + (done ? " done" : ""));
      const chk = el("button", "mt-guide-check", done ? "✓" : "");
      chk.type = "button";
      chk.title = done ? T("标记为未完成") : T("标记为已完成");
      chk.onclick = () => markStep(def.key, !done);
      const info = el("div", "mt-guide-step-info");
      info.appendChild(el("div", "mt-guide-step-title", T(def.title)));
      info.appendChild(el("div", "mt-guide-step-desc", T(def.desc)));
      const btn = el("button", "mini mt-guide-step-btn", T(def.action) + " →");
      btn.type = "button";
      btn.onclick = def.run;
      row.append(chk, info, btn);
      list.appendChild(row);
    }
    body.appendChild(list);
  }

  function paintPromptsTab(body) {
    body.appendChild(
      el(
        "div",
        "mt-guide-tip",
        T("不用记节点名或菜单路径：挑一句指令发给内置 Agent，或复制发给已接入 MTNode MCP 的外部 Agent。"),
      ),
    );
    const list = el("div", "mt-guide-prompts");
    for (const p of DEMO_PROMPTS) {
      const card = el("div", "mt-guide-prompt-card");
      const hd = el("div", "mt-guide-prompt-hd");
      hd.appendChild(el("b", "", T(p.title)));
      hd.appendChild(el("span", "mt-guide-prompt-tag", T(p.tag)));
      card.appendChild(hd);
      const txt = T(p.text);
      card.appendChild(el("p", "mt-guide-prompt-txt", txt));
      const acts = el("div", "mt-guide-prompt-acts");
      const b1 = el("button", "mini mt-guide-btn-pri", T("交给画布助手"));
      b1.type = "button";
      b1.onclick = () => prefillAgentPrompt(txt, "assist");
      const b2 = el("button", "mini", T("去会话执行"));
      b2.type = "button";
      b2.onclick = () => prefillAgentPrompt(txt, "agent");
      const b3 = el("button", "mini", T("复制给外部 MCP Agent"));
      b3.type = "button";
      b3.onclick = async () => {
        const ok = await copyText(txt);
        if (ok) {
          markStep("firstCommand", true);
          notify(T("已复制，可直接发给 Claude / Cursor 等已接入 MTNode MCP 的 Agent"), "ok");
        } else {
          notify(T("复制失败，请手动选中复制"), "warn");
        }
      };
      acts.append(b1, b2, b3);
      card.appendChild(acts);
      list.appendChild(card);
    }
    body.appendChild(list);
  }

  function paintSuperviseTab(body) {
    const hd = el("div", "mt-guide-sec-hd");
    hd.appendChild(el("b", "", T("人类的 4 个关键抓手")));
    const runSup = el("button", "mini", T("连贯演示一遍 →"));
    runSup.type = "button";
    runSup.onclick = () => {
      closeHub();
      markStep("supervise", true);
      startTour("supervise");
    };
    hd.appendChild(runSup);
    body.appendChild(hd);

    const handles = [
      {
        title: "审批与权限闸门",
        desc: "决定 Agent 执行命令、改文件、调工具或识图前是否必须先征求你的同意。",
        selector: "#btnApprovals",
        btn: "指给我看",
      },
      {
        title: "实时插话与暂停",
        desc: "任务跑偏时不用重来，在画布助手或智能会话里直接点「插话」或「暂停」修正方向。",
        selector: "#btnToolAgent",
        btn: "指给我看",
      },
      {
        title: "透明画布与局部微调",
        desc: "Agent 的产物全部可见。点节点右上角 ? 看一句话说明，改参数后点 ▶ 即可单独重跑下游。",
        selector: "#canvas",
        btn: "指给我看",
      },
      {
        title: "插件、素材与算力配置",
        desc: "外部 MCP 服务端、本地音视频插件、共享素材库与远端显卡都在顶栏统一管理。",
        selector: "#btnPlugins",
        btn: "指给我看",
      },
    ];

    const grid = el("div", "mt-guide-grid-2");
    for (const h of handles) {
      const card = el("div", "mt-guide-handle");
      card.appendChild(el("b", "", T(h.title)));
      card.appendChild(el("p", "", T(h.desc)));
      const b = el("button", "mini", T(h.btn) + " →");
      b.type = "button";
      b.onclick = () => {
        closeHub();
        markStep("supervise", true);
        spotlightTarget(h.selector, T(h.title), T(h.desc));
      };
      card.appendChild(b);
      grid.appendChild(card);
    }
    body.appendChild(grid);

    const kHd = el("div", "mt-guide-sec-hd");
    kHd.appendChild(el("b", "", T("高频快捷键")));
    body.appendChild(kHd);

    const keys = [
      ["F1", "快捷会话小窗"],
      ["F2", "DeepSeek 对话抽屉"],
      ["F3", "语音播报开关"],
      ["F4", "全局语音输入"],
      ["Space", "画布居中"],
      ["Ctrl+F", "全局搜索"],
      ["J", "插件与 MCP 管理"],
      ["L", "打开素材库"],
      ["D", "隐藏/显示连线"],
    ];
    const kGrid = el("div", "mt-guide-keys");
    for (const [k, label] of keys) {
      const item = el("div", "mt-guide-key");
      item.appendChild(el("span", "", T(label)));
      item.appendChild(el("span", "mt-guide-kbd", k));
      kGrid.appendChild(item);
    }
    body.appendChild(kGrid);

    body.appendChild(
      el(
        "div",
        "mt-guide-tip",
        T("小贴士：右键顶栏空白或任意按钮，可随时隐藏不常用的入口，让界面更清爽。"),
      ),
    );
  }

  function paintHub() {
    const host = document.getElementById("mtOnboardingDlg");
    if (!host) return;
    const badge = host.querySelector("#mtGuideBadge");
    const title = host.querySelector("#mtGuideTitle");
    const heroTitle = host.querySelector("#mtGuideHeroTitle");
    const heroDesc = host.querySelector("#mtGuideHeroDesc");
    const runTour = host.querySelector("#mtGuideRunTour");
    const openMcp = host.querySelector("#mtGuideOpenMcp");
    const okBtn = host.querySelector("#mtGuideOk");
    const showEmpty = host.querySelector("#mtGuideShowEmpty");
    const showEmptyTxt = host.querySelector("#mtGuideShowEmptyTxt");
    const xBtn = host.querySelector("#mtGuideClose");

    if (badge) badge.textContent = "Agent · MCP";
    if (title) title.textContent = T("MTNode 引导中心");
    if (xBtn) xBtn.title = T("关闭");
    if (heroTitle) heroTitle.textContent = T("用 Agent 指挥 MTNode");
    if (heroDesc) {
      heroDesc.textContent = T("内置 Agent 或外部 MCP 客户端负责建画布、跑生成、编分镜；你只需下目标、看过程、做审批与关键微调。");
    }
    if (runTour) runTour.textContent = T("60 秒交互导览");
    if (openMcp) openMcp.textContent = T("接入 MCP 服务端");
    if (okBtn) okBtn.textContent = T("关闭");
    if (showEmpty) showEmpty.checked = !getState().hideEmptyHint;
    if (showEmptyTxt) showEmptyTxt.textContent = T("空画布显示 Agent 指挥起航卡");

    const tabLabels = {
      start: T("快速上手"),
      prompts: T("指令示范"),
      supervise: T("监督与微调"),
    };
    host.querySelectorAll(".mt-guide-tab").forEach((btn) => {
      const k = btn.dataset.tab;
      btn.textContent = tabLabels[k] || k;
      btn.classList.toggle("on", k === OB.tab);
      btn.setAttribute("aria-selected", k === OB.tab ? "true" : "false");
    });

    const body = host.querySelector("#mtGuideBody");
    if (!body) return;
    body.innerHTML = "";
    if (OB.tab === "prompts") paintPromptsTab(body);
    else if (OB.tab === "supervise") paintSuperviseTab(body);
    else paintStartTab(body);
  }

  function openHub(tab) {
    const host = ensureHubDlg();
    if (tab && (tab === "start" || tab === "prompts" || tab === "supervise")) OB.tab = tab;
    const st = getState();
    if (!st.seen) {
      st.seen = true;
      saveState();
    }
    host.classList.add("on");
    const btn = document.getElementById("btnGuide");
    if (btn) btn.classList.add("on");
    paintHub();
    refreshMcpInfo().then(() => {
      if (host.classList.contains("on")) paintHub();
    });
  }

  function closeHub() {
    const host = document.getElementById("mtOnboardingDlg");
    if (host) host.classList.remove("on");
    const btn = document.getElementById("btnGuide");
    if (btn) btn.classList.remove("on");
  }

  function toggleHub() {
    const host = document.getElementById("mtOnboardingDlg");
    if (host && host.classList.contains("on")) closeHub();
    else openHub();
  }

  /* ── 空画布「Agent 指挥起航卡」 ────────────────────────────────────────── */
  function ensureEmptyGuideEl() {
    let wrap = document.getElementById("mtEmptyCanvasGuide");
    if (wrap) return wrap;
    const canvas = document.getElementById("canvas");
    if (!canvas) return null;
    wrap = el("div", "mt-empty-guide");
    wrap.id = "mtEmptyCanvasGuide";
    wrap.hidden = true;
    wrap.innerHTML =
      '<div class="mt-empty-card">' +
      '<div class="mt-empty-eyebrow" id="mtEmptyEyebrow"></div>' +
      '<h2 class="mt-empty-title" id="mtEmptyTitle"></h2>' +
      '<p class="mt-empty-desc" id="mtEmptyDesc"></p>' +
      '<div class="mt-empty-acts">' +
      '<button type="button" class="mini mt-guide-btn-pri" id="mtEmptyAssistBtn"></button>' +
      '<button type="button" class="mini" id="mtEmptyMcpBtn"></button>' +
      '<button type="button" class="mini" id="mtEmptyTourBtn"></button>' +
      "</div>" +
      '<div class="mt-empty-foot">' +
      '<span id="mtEmptyHint"></span>' +
      '<div class="mt-empty-links">' +
      '<button type="button" class="mt-empty-link" id="mtEmptyHubBtn"></button>' +
      '<button type="button" class="mt-empty-link muted" id="mtEmptyHideBtn"></button>' +
      "</div>" +
      "</div>" +
      "</div>";
    canvas.appendChild(wrap);
    wrap.querySelector("#mtEmptyAssistBtn").onclick = () => prefillAgentPrompt(DEMO_PROMPTS[0].text, "assist");
    wrap.querySelector("#mtEmptyMcpBtn").onclick = () => openMcpServerConfig();
    wrap.querySelector("#mtEmptyTourBtn").onclick = () => startTour("command");
    wrap.querySelector("#mtEmptyHubBtn").onclick = () => openHub("start");
    wrap.querySelector("#mtEmptyHideBtn").onclick = () => setEmptyHintHidden(true);
    return wrap;
  }

  function paintEmptyGuideText(wrap) {
    if (!wrap) return;
    const eyebrow = wrap.querySelector("#mtEmptyEyebrow");
    const title = wrap.querySelector("#mtEmptyTitle");
    const desc = wrap.querySelector("#mtEmptyDesc");
    const b1 = wrap.querySelector("#mtEmptyAssistBtn");
    const b2 = wrap.querySelector("#mtEmptyMcpBtn");
    const b3 = wrap.querySelector("#mtEmptyTourBtn");
    const hint = wrap.querySelector("#mtEmptyHint");
    const hub = wrap.querySelector("#mtEmptyHubBtn");
    const hide = wrap.querySelector("#mtEmptyHideBtn");
    if (eyebrow) eyebrow.textContent = "AGENT-FIRST · MCP";
    if (title) title.textContent = T("用 Agent 指挥 MTNode 开始工作");
    if (desc) desc.textContent = T("让内置助手或外部 MCP Agent 替你建流程、跑创作；你负责下目标、监督与微调。");
    if (b1) b1.textContent = "✦ " + T("让画布助手搭一条示范流");
    if (b2) b2.textContent = T("接入外部 Agent（MCP 服务端）");
    if (b3) b3.textContent = T("60 秒交互导览");
    if (hint) hint.textContent = T("节点落盘后此卡片自动隐藏");
    if (hub) hub.textContent = T("打开引导中心");
    if (hide) hide.textContent = T("隐藏此提示");
  }

  function isCanvasEmptyRoot() {
    if (typeof S === "undefined" || !S) return false;
    if (S.view && S.view !== "workflow") return false;
    const nodes = S.wf && Array.isArray(S.wf.nodes) ? S.wf.nodes : [];
    if (nodes.length > 0) return false;
    try {
      if (typeof currentSuperFocus === "function" && currentSuperFocus()) return false;
    } catch (_) {}
    return true;
  }

  function syncEmptyCanvas() {
    const show = !getState().hideEmptyHint && isCanvasEmptyRoot();
    if (!show) {
      const old = document.getElementById("mtEmptyCanvasGuide");
      if (old) old.hidden = true;
      return;
    }
    const wrap = ensureEmptyGuideEl();
    if (!wrap) return;
    paintEmptyGuideText(wrap);
    wrap.hidden = false;
  }

  /* ── Spotlight 聚光灯导览引擎 ─────────────────────────────────────────── */
  function ensureTourLayer() {
    let layer = document.getElementById("mtTourLayer");
    if (layer) return layer;
    layer = el("div", "mt-tour-layer");
    layer.id = "mtTourLayer";
    layer.hidden = true;
    layer.innerHTML =
      '<div class="mt-tour-backdrop" id="mtTourBackdrop" hidden></div>' +
      '<div class="mt-tour-ring" id="mtTourRing" hidden></div>' +
      '<div class="mt-tour-card" id="mtTourCard" role="dialog" aria-modal="false">' +
      '<div class="mt-tour-meta"><span id="mtTourStepMeta"></span><button type="button" class="mini mt-guide-x" id="mtTourClose" aria-label="关闭">✕</button></div>' +
      '<h3 class="mt-tour-title" id="mtTourTitle"></h3>' +
      '<p class="mt-tour-body" id="mtTourBody"></p>' +
      '<div class="mt-tour-acts">' +
      '<button type="button" class="mini" id="mtTourAction" hidden></button>' +
      '<div class="mt-tour-nav">' +
      '<button type="button" class="mini" id="mtTourPrev"></button>' +
      '<button type="button" class="mini mt-guide-btn-pri" id="mtTourNext"></button>' +
      "</div>" +
      "</div>" +
      "</div>";
    document.body.appendChild(layer);
    layer.querySelector("#mtTourClose").onclick = () => stopTour();
    layer.querySelector("#mtTourPrev").onclick = () => {
      if (!OB.tour || OB.tour.idx <= 0) return;
      OB.tour.idx--;
      renderTourStep();
    };
    layer.querySelector("#mtTourNext").onclick = () => {
      if (!OB.tour) return;
      if (OB.tour.idx < OB.tour.steps.length - 1) {
        OB.tour.idx++;
        renderTourStep();
      } else {
        stopTour();
      }
    };
    return layer;
  }

  function findVisibleTarget(selector) {
    if (!selector || typeof document === "undefined") return null;
    try {
      const node = document.querySelector(selector);
      if (!node) return null;
      const r = node.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return null;
      return node;
    } catch (_) {
      return null;
    }
  }

  function positionTourStep(step) {
    const layer = ensureTourLayer();
    const ring = layer.querySelector("#mtTourRing");
    const bd = layer.querySelector("#mtTourBackdrop");
    const card = layer.querySelector("#mtTourCard");
    const target = findVisibleTarget(step.selector);

    if (!target) {
      ring.hidden = true;
      bd.hidden = false;
      card.style.left = Math.max(12, Math.round((window.innerWidth - card.offsetWidth) / 2)) + "px";
      card.style.top = Math.max(12, Math.round((window.innerHeight - card.offsetHeight) / 2)) + "px";
      return;
    }

    const r = target.getBoundingClientRect();
    const pad = 6;
    const left = Math.max(2, r.left - pad);
    const top = Math.max(2, r.top - pad);
    const width = Math.min(window.innerWidth - left - 2, r.width + pad * 2);
    const height = Math.min(window.innerHeight - top - 2, r.height + pad * 2);
    bd.hidden = true;
    ring.hidden = false;
    ring.style.left = Math.round(left) + "px";
    ring.style.top = Math.round(top) + "px";
    ring.style.width = Math.round(width) + "px";
    ring.style.height = Math.round(height) + "px";

    const cw = card.offsetWidth || 340;
    const ch = card.offsetHeight || 160;
    let cx = r.left + r.width / 2 - cw / 2;
    cx = Math.max(12, Math.min(window.innerWidth - cw - 12, cx));
    let cy = r.bottom + 14;
    if (cy + ch > window.innerHeight - 12) cy = r.top - ch - 14;
    if (cy < 12) cy = Math.max(12, Math.round((window.innerHeight - ch) / 2));
    card.style.left = Math.round(cx) + "px";
    card.style.top = Math.round(cy) + "px";
  }

  function renderTourStep() {
    if (!OB.tour) return;
    const layer = ensureTourLayer();
    const step = OB.tour.steps[OB.tour.idx];
    if (!step) {
      stopTour();
      return;
    }
    const meta = layer.querySelector("#mtTourStepMeta");
    const title = layer.querySelector("#mtTourTitle");
    const body = layer.querySelector("#mtTourBody");
    const act = layer.querySelector("#mtTourAction");
    const prev = layer.querySelector("#mtTourPrev");
    const next = layer.querySelector("#mtTourNext");
    const close = layer.querySelector("#mtTourClose");

    const count = OB.tour.steps.length;
    meta.textContent = count > 1 ? T(OB.tour.name) + " · " + (OB.tour.idx + 1) + " / " + count : T(OB.tour.name);
    title.textContent = T(step.title);
    body.textContent = T(step.body);
    if (close) close.title = T("关闭");

    if (step.actionLabel && typeof step.onAction === "function") {
      act.hidden = false;
      act.textContent = T(step.actionLabel);
      act.onclick = () => {
        stopTour();
        step.onAction();
      };
    } else {
      act.hidden = true;
      act.onclick = null;
    }

    prev.hidden = OB.tour.idx <= 0;
    prev.textContent = T("上一步");
    next.textContent = OB.tour.idx >= count - 1 ? T("完成") : T("下一步");

    layer.hidden = false;
    positionTourStep(step);
  }

  function startTour(tourId) {
    const def = TOURS[tourId] || TOURS.command;
    const st = getState();
    if (!st.seen) {
      st.seen = true;
      saveState();
    }
    if (tourId === "supervise") markStep("supervise", true);
    OB.tour = {
      id: def.id,
      name: def.name,
      steps: def.steps.slice(),
      idx: 0,
    };
    renderTourStep();
  }

  function spotlightTarget(selector, title, body) {
    OB.tour = {
      id: "single",
      name: "界面定位",
      steps: [{ selector, title, body }],
      idx: 0,
    };
    renderTourStep();
  }

  function stopTour() {
    OB.tour = null;
    const layer = document.getElementById("mtTourLayer");
    if (layer) layer.hidden = true;
  }

  function bindGlobalListeners() {
    if (!OB.keyBound) {
      OB.keyBound = true;
      document.addEventListener(
        "keydown",
        (ev) => {
          if (ev.key !== "Escape") return;
          if (OB.tour) {
            ev.preventDefault();
            ev.stopPropagation();
            stopTour();
            return;
          }
          const host = document.getElementById("mtOnboardingDlg");
          if (host && host.classList.contains("on")) {
            ev.preventDefault();
            ev.stopPropagation();
            closeHub();
          }
        },
        true,
      );
    }
    if (!OB.resizeBound) {
      OB.resizeBound = true;
      window.addEventListener("resize", () => {
        if (OB.tour && OB.tour.steps[OB.tour.idx]) {
          positionTourStep(OB.tour.steps[OB.tour.idx]);
        }
      });
    }
  }

  function init() {
    bindGlobalListeners();
    syncEmptyCanvas();
    refreshMcpInfo().catch(() => {});
  }

  window.MTOnboarding = {
    init,
    openHub,
    closeHub,
    toggleHub,
    startTour,
    stopTour,
    spotlightTarget,
    prefillAgentPrompt,
    syncEmptyCanvas,
    getState,
    markStep,
    setEmptyHintHidden,
    repaint: () => {
      paintHub();
      syncEmptyCanvas();
      if (OB.tour) renderTourStep();
    },
  };
})();
