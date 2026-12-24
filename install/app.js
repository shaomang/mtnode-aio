"use strict";
/**
 * 安装窗 UI：左侧「步骤表（第一行是『全部日志』）」，右侧日志区，失败给日志尾部 + 建议修复方法。
 *
 * 口径（与 plugins/main-install.js 分工）：
 *   · 状态机在主进程（install-steps.js）：本文件**只画**，不判成败；
 *   · 快照（snapshot）承载清单与每步状态，事件流（step / log / finish）驱动增量更新；
 *   · 日志只在窗内内存里（不落盘）；日志区默认是「全部」（整场安装按真实输出顺序合成一条流），
 *     点左侧某一步切到那一步的日志，点回「全部日志」回全文；失败时只给末尾 240 行（脚本崩溃那段）。
 *
 * 语言：界面文案跟随 MTNode 主界面语言 —— 主进程把 locale 通过 onState 的首帧带不过来，
 * 这里用 navigator.language 判定（中文环境显示中文，其余显示英文），词条表就在本文件底部。
 */
(function () {
  const api = window.mtnodeInstall;
  const $ = (id) => document.getElementById(id);

  function applyInstallTheme(info) {
    if (typeof document === "undefined" || !document.documentElement) return;
    const name = typeof info === "string" ? info : info && info.theme ? info.theme : "";
    let boot = "";
    try { boot = window.__MTNODE_BOOT_THEME__ || ""; } catch (_) {}
    const t = String(name || boot || "industrial").trim().toLowerCase() || "industrial";
    const mode = (info && info.mode) || (t === "light" || t === "skeuo-light" ? "light" : "dark");
    const skin = (info && info.skin) || (t.startsWith("skeuo-") ? "skeuo" : "ef");
    const root = document.documentElement;
    root.dataset.theme = t;
    root.dataset.themeMode = mode;
    root.dataset.themeSkin = skin;
  }
  applyInstallTheme();
  if (api && typeof api.onThemeChanged === "function") {
    api.onThemeChanged((info) => applyInstallTheme(info));
  }

  /* ── 词条（本窗自足：安装窗不加载主窗口的 i18n 模块） ── */
  const ZH = /^zh/i.test(String(navigator.language || "zh"));
  const T = (zh, en) => (ZH ? zh : en);

  /* ── 视图状态 ── */
  let snap = null;          /* 主进程给的最新快照（{pluginId,name,installDir,steps[],logs,state,error,hint}） */
  let selected = "";        /* 右侧正在看哪一步的日志；"" = 「全部」（整场安装的日志，按真实输出顺序） */
  let follow = true;        /* 日志是否自动滚到最新 */
  let running = false;      /* 是否还在跑（决定「取消」还是「完成」按钮） */
  let cancelling = false;   /* 已发出取消、进程树还在死：按钮显示「正在停止…」并置灰 */
  let autoCreatedDir = "";  /* 这次安装的目录是本窗**自动建出来**的（本轮需求）：顶部副行加一句回执，换插件即作废 */

  /* ── 安装后自检（本轮需求）───────────────────────────────────────────────
     口径（用户共识）：
       · 安装成功（终局 done）后**自动跑一次**；只自检刚刚装完的那一个插件；
       · 「最低档、最快」的参数由各宿主写死在它自己的 check 里，本窗只负责起跑与展示；
       · 结果区 = 状态 + 逐项明细 + 产物路径（路径可点，定位到文件）；
       · 出片类遇上用户自己的生成任务时**自动排队**等锁（上限 30 分钟，超时如实标注「已跳过」）；
       · 不通过只如实展示 —— 不阻塞安装、不改安装状态、不影响插件启用；卡片上的勾只给通过的。 */
  const selfPref = { id: "", supported: false, kind: "", result: null, running: false, queued: false, note: "" };
  let selfOpen = true;        /* 结果区展开态（默认展开：装完就要看见结论） */
  let selfAutoDone = false;   /* 这一次安装已经自动跑过自检了（不重复跑） */
  const selfSteps = [];       /* 本次自检的逐项明细（{title,status,detail}，按上报顺序累积） */
  let selfBusy = false;       /* 已发出自检请求、还没落结论（按钮置灰 + 文案改成「自检中…」） */

  function selfLocalSteps(result) {
    return ((result && result.steps) || []).map((s) => ({ title: s.title || s.id || "", status: s.status || "", detail: s.detail || "" }));
  }

  /** 换插件（或关窗）时把自检现场整块作废：结果区先收起来，等新插件的 state 回来再画 */
  function resetSelfcheck() {
    selfPref.id = "";
    selfPref.supported = false;
    selfPref.kind = "";
    selfPref.result = null;
    selfPref.running = false;
    selfPref.queued = false;
    selfPref.note = "";
    selfAutoDone = false;
    selfBusy = false;
    selfSteps.length = 0;
    renderSelfcheck();
  }

  /** 问一次自检状态（登记能力 + 最近一次结果 + 正在跑 / 在排队） */
  async function loadSelfcheck(id, opts) {
    if (!id || typeof api.selfcheck !== "function") return null;
    const r = await api.selfcheck({ action: "state", id }).catch(() => null);
    if (!r || !r.ok) return null;
    if (!snap || snap.pluginId !== id) return null; /* 回来晚了：已经切到别的插件，丢弃 */
    selfPref.id = id;
    selfPref.supported = !!r.supported;
    selfPref.kind = String(r.kind || "");
    selfPref.result = r.result || null;
    selfPref.running = !!r.running;
    selfPref.queued = !!r.queued;
    selfPref.note = String(r.note || "");
    if (selfPref.result) {
      selfSteps.length = 0;
      for (const s of selfLocalSteps(selfPref.result)) selfSteps.push(s);
    }
    if (!(opts && opts.keepSteps) && !selfPref.running && !selfPref.result) selfSteps.length = 0;
    renderSelfcheck();
    return r;
  }

  /** 起一次自检（立即回执，进度与结论走 onEvent 的 kind:"selfcheck"） */
  async function runSelfcheck(reason) {
    if (!snap || !selfPref.supported || selfPref.running) return;
    const id = snap.pluginId;
    selfBusy = true;
    selfSteps.length = 0;
    selfPref.result = null;
    selfPref.note = T("正在准备自检…", "preparing self-test…");
    selfOpen = true;
    renderSelfcheck();
    const r = await api
      .selfcheck({
        action: "run",
        id,
        reason: String(reason || "manual"),
        /* 把安装窗手上这份现场带上（这次到底装到哪）：宿主与内核据此判「要件齐了没」，
           少一层「窗说刚装完、自检说没装好」的自相矛盾 */
        installDir: String((snap && snap.installDir) || ""),
      })
      .catch((e) => ({ ok: false, error: (e && e.message) || String(e) }));
    if (!r || !r.ok) {
      selfBusy = false;
      selfPref.note = (r && (r.message || r.error)) || T("自检没有启动", "self-test did not start");
      renderSelfcheck();
      toast(T("自检没能开始：", "self-test could not start: ") + selfPref.note, "err");
      return;
    }
    selfPref.running = true;
    selfPref.queued = false;
    selfBusy = false;
    renderSelfcheck();
  }

  function selfArtifactOpen(p) {
    const path = String(p || "");
    if (!path) return;
    /* 点路径 = 在文件管理器里定位到这个文件；白名单里没有那条桥就退回复制路径（照抄复制日志的三级口径） */
    const fn = typeof api.api === "function" ? () => api.api("shellShowItem", [path]) : null;
    const done = (r) => {
      if (r && r.ok === true) {
        toast(T("已在文件管理器中定位", "revealed in file manager"));
        return;
      }
      selfCopyPath(path);
    };
    if (!fn) {
      selfCopyPath(path);
      return;
    }
    try {
      Promise.resolve(fn()).then(done).catch(() => selfCopyPath(path));
    } catch {
      selfCopyPath(path);
    }
  }
  function selfCopyPath(p) {
    navigator.clipboard
      .writeText(String(p || ""))
      .then(() => toast(T("产物路径已复制到剪贴板", "artifact path copied")))
      .catch(() => toast(T("复制失败：请手动选中路径", "copy failed: select the path manually"), "err"));
  }

  function renderSelfcheck() {
    const box = $("insSelf");
    if (!box) return;
    const show = !!(snap && selfPref.supported && selfPref.id === snap.pluginId);
    box.hidden = !show;
    if (!show) return;
    const r = selfPref.result;
    const st = $("insSState");
    const state = selfPref.running
      ? selfPref.queued
        ? T("排队等锁", "queued for the media lock")
        : T("自检中…", "self-test running…")
      : r
        ? r.ok
          ? T("通过", "passed")
          : r.skipped
            ? T("已跳过", "skipped")
            : T("未通过", "failed")
        : T("未自检", "not tested");
    st.textContent = state;
    st.className = "ins-s-state" + (selfPref.running ? "" : r ? (r.ok ? " is-ok" : r.skipped ? " is-skip" : " is-fail") : "");
    $("insSToggle").textContent = selfOpen ? T("收起", "Hide") : T("展开", "Show");
    $("insSBody").hidden = !selfOpen;
    $("insSRun").disabled = selfPref.running;
    $("insSRun").textContent = selfPref.running ? T("自检中…", "self-test running…") : T("重新自检", "Run self-test again");
    $("insSCancel").hidden = !selfPref.running;
    $("insSClean").disabled = selfPref.running;
    if (!selfOpen) return;
    /* 说明行：结论 / 原因 / 中间进度。耗时警告按插件给 —— 图像那类首次要加载权重（分钟级）。 */
    const NOTE = {
      image: T(
        "自检会用最低档参数真生成一张最小尺寸的图（1 步采样）。首次要加载全部权重，可能耗时分钟级（宿主自己按 25 分钟下限估计）；结果区会给产物路径。",
        "The self-test really generates one smallest-size image with the lowest settings (1 step). The first run loads all weights and may take minutes (the host budgets 25 min); the artifact path is shown below.",
      ),
      speech: T("自检会用最低档参数真合成一句最短语音。", "The self-test really synthesizes one short utterance with the lowest settings."),
      music: T("自检会用最低档参数真生成一段最短音乐。", "The self-test really generates the shortest possible music clip."),
      video: T("自检会用最低档参数（最小分辨率 + 最短时长）真渲染一段视频，可能耗时分钟级。", "The self-test really renders a video at the lowest resolution and shortest duration; it may take minutes."),
      motion: T("自检会用最低档参数（1 帧）真渲染一次动效视频。", "The self-test really renders a single frame of the motion template."),
      install: T(
        "这类插件不产内容：自检会真验一遍装好的东西能不能用（文件要件齐不齐、venv / CLI 能不能真跑起来），不生成任何产物。",
        "This kind of plugin produces no content: the self-test really verifies that what was installed actually works (files present, the venv / CLI really runs). Nothing is generated.",
      ),
    };
    const bits = [];
    if (NOTE[selfPref.kind || ""]) bits.push(NOTE[selfPref.kind || ""]);
    if (selfPref.note) bits.push(selfPref.note);
    if (r && r.error) bits.push(T("失败原因：", "reason: ") + String(r.error));
    if (r && r.skipped && r.reason) bits.push(T("跳过原因：", "skipped: ") + String(r.reason));
    if (r && r.at) bits.push(T("最近一次：", "last run: ") + new Date(r.at).toLocaleString());
    if (r && !r.ok && !r.skipped) bits.push(T("自检不通过**不影响**这次安装与插件启用；可点「重新自检」，或把下面这份明细交给 mtnode 会话修。", "A failed self-test does NOT affect the install or the plugin: run it again, or hand the details below to an MTNode session."));
    const note = $("insSNote");
    note.textContent = bits.join("\n");
    const sl = $("insSSteps");
    sl.innerHTML = "";
    for (const s of selfSteps) {
      const li = document.createElement("li");
      const mark = s.status === "ok" ? "✓" : s.status === "fail" ? "✕" : s.status === "skip" ? "—" : "·";
      li.className = s.status ? "is-" + s.status : "";
      li.textContent = mark + " " + (s.title || "") + (s.detail ? " — " + s.detail : "");
      sl.appendChild(li);
    }
    const al = $("insSArts");
    al.innerHTML = "";
    for (const a of (r && r.artifacts) || []) {
      const li = document.createElement("li");
      li.textContent = T("产物：", "artifact: ") + (a.label ? a.label + " · " : "") + String(a.path || "");
      li.title = T("点一下：在文件管理器中定位（定位不可用则复制路径）", "click: reveal in the file manager (or copy the path)");
      li.onclick = () => selfArtifactOpen(a.path);
      al.appendChild(li);
    }
    if (r && r.artifactDir && !((r.artifacts || []).length)) {
      const li = document.createElement("li");
      li.textContent = T("产物目录：", "artifact dir: ") + r.artifactDir;
      li.title = T("点一下：在文件管理器中定位（定位不可用则复制路径）", "click: reveal in the file manager (or copy the path)");
      li.onclick = () => selfArtifactOpen(r.artifactDir);
      al.appendChild(li);
    }
  }

  /* ── 日志的「真实输出顺序」 ──────────────────────────────────────────────
     主进程按**步骤分桶**存日志（snap.logs[stepId]），分桶本身不带顺序信息。窗里自己维护一份
     「桶 → 到达序号」表：adopt 时按快照里桶的出现顺序起号（已是第几批就接着往下排），
     之后每来一行日志事件按事件的 seq 续号。渲染「全部」视图时按这个序号把各段首尾接起来，
     于是脚本崩溃时那一整段（含 PowerShell 异常块）一定在最后、默认就看得见。 */
  let logOrder = [];        /* 桶键，按首次到达顺序 */
  let logNextSeq = 1;       /* 下一个可用序号（进程内的 seq 起点对不齐时按它续） */
  let logSeqOf = Object.create(null); /* 桶键 → 该桶的起始序号 */

  function logKeyOf(stepId) {
    return String(stepId || "_");
  }
  /** 记下一个桶（第一次见到时按到达顺序起号） */
  function touchLogBucket(key, seq) {
    const k = logKeyOf(key);
    const want = Number(seq) || 0;
    if (!(k in logSeqOf)) {
      const start = want > logNextSeq ? want : logNextSeq;
      logSeqOf[k] = start;
      logOrder.push(k);
      logNextSeq = start + 1;
    } else if (want >= logNextSeq) {
      /* 事件带了主进程的绝对序号（换插件 / 重开窗后对不齐）：跟着它走，保证后面接得上 */
      logNextSeq = want + 1;
    }
    return k;
  }
  function resetLogOrder() {
    logOrder = [];
    logSeqOf = Object.create(null);
    logNextSeq = 1;
  }
  /** adopt：按快照里桶的出现顺序重建序号表（logs 是普通对象，保留主进程的插入顺序） */
  function syncLogOrderFromSnap() {
    const logs = (snap && snap.logs) || {};
    for (const k of Object.keys(logs)) if (!(k in logSeqOf)) touchLogBucket(k, 0);
  }
  /** 一行日志/一段日志追加进快照；seq 只影响「全部」视图里的排序，不改分桶语义 */
  function pushLogText(key, line, seq) {
    const k = touchLogBucket(key, seq);
    if (!snap.logs) snap.logs = {};
    snap.logs[k] = snap.logs[k] ? snap.logs[k] + "\n" + line : String(line);
    return k;
  }
  /** 「全部」视图的正文：按真实输出顺序把各步日志首尾接起来，段间加一行步骤小标题。
      为什么要按序接：各步日志是分桶存的（按 stepId 归段），直接拼接会把晚到的行排到前面；
      用户要看的是脚本真实吐出来的先后（失败时异常块一定在最后）。 */
  const ALL_VIEW_TAIL_LINES = 240;
  function stepsWithLogs() {
    return logOrder.filter((k) => {
      const t = (snap.logs && snap.logs[k]) || "";
      return !!t;
    });
  }
  function allLogText(tailLines) {
    const buckets = stepsWithLogs();
    if (!buckets.length) return "";
    const lines = [];
    for (const k of buckets) {
      if (buckets.length > 1) lines.push("===== " + (k === "_" ? T("安装过程", "install output") : stepTitle(k)) + " =====");
      lines.push(String((snap.logs && snap.logs[k]) || ""));
    }
    const text = lines.join("\n");
    const n = Number(tailLines) || 0;
    if (n <= 0) return text;
    const all = text.split(/\r?\n/);
    return all.length > n ? all.slice(all.length - n).join("\n") : text;
  }
  function stepTitle(id) {
    const s = stepOf(id);
    return (s && s.title) || id;
  }

  /* ── 工具 ── */
  function setBar(el, pct) {
    if (!el) return;
    const i = el.querySelector ? el.querySelector("i") : null;
    const target = i || el;
    target.style.width = Math.max(0, Math.min(100, Number(pct) || 0)) + "%";
  }
  /* ── 触发安装（安装脚本本身仍在主窗口那套 IPC 里跑，这里只是「开始」按钮 + 轮询状态） ──
     为什么这里触发：卡片「安装 / 重装」与控制台窗内的「安装」都只负责**开这只窗**，
     真正开跑由窗内按钮发起 —— 用户点了才跑，不会出现「窗还没开安装已经在跑」。 */
  const BACKEND_INSTALL_API = {
    "llama-local": "llamaInstall",
    "breeze-tts-local": "breezeInstall",
    "minimax-h3": "h3Install",
    "yue2-local": "yue2Install",
    remotion: "remotionInstall",
    /* Paseo 手机接管：安装是**纯 JS** 驱动（npm + 官方 CLI，无 PowerShell 脚本），
       步骤状态由宿主上报、步骤表读它自己的 paseo/steps.json。 */
    "paseo-remote": "paseoRemoteInstall",
    /* Blender 本地插件：宿主主导（官方 zip + sha256 / uv / addon / MCP 行 / 端到端冒烟），
       步骤表真源 blender/steps.json。 */
    "blender-local": "blenderInstall",
    /* InfiniteTalk 数字人（kind infinitetalk，目录 id infinitetalk-local）：宿主
       infinitetalk/main-infinitetalk.js，步骤表真源 infinitetalk-pack/steps.json。漏了这一条会掉进
       窗口插件那条 appPluginsInstall，点「开始安装」直接回 not_window_plugin。 */
    "infinitetalk-local": "infinitetalkInstall",
    /* 卡片 kind 短名也给一条：哪个入口把 kind（infinitetalk）当插件 id 递进来时，照样落到
       它自己的安装链上，别再掉进窗口插件那条 appPluginsInstall 报 not_window_plugin。 */
    infinitetalk: "infinitetalkInstall",
    /* SoulX 实时数字人（kind soulxflashhead，目录 id soulxflashhead-local）：宿主
       soulxflashhead/main-soulxflashhead.js，步骤表真源 soulxflashhead-pack/steps.json。 */
    "soulxflashhead-local": "soulxflashheadInstall",
    soulxflashhead: "soulxflashheadInstall",
    /* FLUX 3 Image Klein（kind flux3klein，目录 id flux3-klein-local）：宿主
       flux3klein/main-flux3klein.js，步骤表真源 flux3klein-pack/steps.json。
       漏了这两条会掉进窗口插件那条 appPluginsInstall，点「开始安装」直接回
       backend_plugin_route:flux3klein（步骤表被换成 prepare / download、真步骤全 pending）。 */
    "flux3-klein-local": "flux3kleinInstall",
    flux3klein: "flux3kleinInstall",
    /* Qwen Image 2.1（kind qwenimage，目录 id qwen-image-local）：宿主
       qwenimage/main-qwenimage.js，步骤表真源 qwenimage-pack/steps.json。 */
    "qwen-image-local": "qwenimageInstall",
    qwenimage: "qwenimageInstall",
    /* Krea 2（kind krea2，目录 id krea2-local）：宿主
       krea2/main-krea2.js，步骤表真源 krea2-pack/steps.json。 */
    "krea2-local": "krea2Install",
    krea2: "krea2Install",
    /* MOSS Image（kind mossimage，目录 id moss-image-local）：宿主
       mossimage/main-mossimage.js，步骤表真源 mossimage-pack/steps.json。 */
    "moss-image-local": "mossimageInstall",
    mossimage: "mossimageInstall",
    /* SeedVR2 图像超分辨率（kind imageupscale，目录 id image-upscale-local）：宿主
       imageupscale/main-imageupscale.js，步骤表真源 imageupscale-pack/steps.json。 */
    "image-upscale-local": "imageupscaleInstall",
    imageupscale: "imageupscaleInstall",
    /* MOSS-Music 本地音乐理解（kind mossmusic，目录 id moss-music）：宿主
       moss-music/main-moss-music.js，步骤表真源 moss-music-pack/steps.json。
       漏了这两条会掉进窗口插件那条 appPluginsInstall，点「开始安装」直接回
       backend_plugin_route:mossmusic。 */
    "moss-music": "mossmusicInstall",
    mossmusic: "mossmusicInstall",
    /* UMS 系列 5 个原生 C++ 音频插件（aceflash / acestep / stemsep / audiorestore / audiomidi）：
       漏了会掉进窗口插件 appPluginsInstall 并报 backend_plugin_route:<kind>。 */
    "ace-flash-local": "aceflashInstall",
    aceflash: "aceflashInstall",
    "ace-step-local": "acestepInstall",
    acestep: "acestepInstall",
    "stem-sep-local": "stemsepInstall",
    stemsep: "stemsepInstall",
    "audio-restore-local": "audiorestoreInstall",
    audiorestore: "audiorestoreInstall",
    "audio-midi-local": "audiomidiInstall",
    audiomidi: "audiomidiInstall",
  };
  /* id → 选安装目录的桥 / 启动安装的桥（窗口插件与桌宠用它们自己的那两条） */
  function installApiOf(id) {
    const key = String(id || "");
    if (BACKEND_INSTALL_API[key]) {
      return { install: BACKEND_INSTALL_API[key], pick: BACKEND_INSTALL_API[key].replace(/Install$/, "PickInstallDir") };
    }
    if (key === "bongochat" || key === "pet") return { install: "petInstall", pick: "" };
    return { install: "appPluginsInstall", pick: "" };
  }
  /* 硬件门槛的逃生阀：装带硬件闸门的插件时，勾「忽略硬件门槛」会把 forceHardware 透传给安装脚本。
     名单目前为空；以后哪个插件要这道闸，在 FORCE_HW_IDS 里补它的目录 id 即可。 */
  const FORCE_HW_IDS = [];
  /* Paseo 手机接管的「仍要自建一份」阀：它的后端优先**复用本机已装的 Paseo**（探测步骤自己认），
     勾了就忽略本机那份、npm 装一份自建的。这个开关原本在插件控制台里（「改用本机已装的 Paseo」），
     控制台去安装化后搬到本窗 —— 与 FORCE_HW_IDS 同一套做法。 */
  const PASEO_OWN_IDS = ["paseo-remote"];
  let pollTimer = null;
  function startPolling(id) {
    stopPolling();
    let tick = 0;
    pollTimer = setInterval(async () => {
      tick++;
      const r = await api.state(id).catch(() => null);
      if (r && r.session) adopt(r.session);
      const s = r && r.session;
      if (!s || s.state !== "running" || tick > 600) stopPolling();
    }, 2000);
  }
  function stopPolling() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
  }

  /* ── 卸载（「卸载」按钮 → 确认清单 → 真删） ───────────────────────────────
     口径：卸载是破坏性动作，先展开一份「删什么 / 留什么」的清单，用户点「确认卸载」才开跑；
     删除范围由主进程的路由表决定（自定义卸载口的插件交给它自己，其余删该插件的安装目录），
     本窗只说「卸载这个插件」，自己不算目录、不拼删除清单。 */
  let uninPrev = null;      /* 最近一次卸载预览（主进程给的：targets / note / keepHint） */
  let uninConfirm = false;  /* 确认块是否展开（点「卸载」展开，取消 / 换插件收起） */
  let uninRunning = false;  /* 已发出卸载、正在跑（按钮置灰，避免重复点） */
  let injErr = null;        /* 卸载预览失败原因（展开不了清单时如实说，别装作没事） */

  function isUninstall() {
    return !!snap && (snap.mode === "uninstall" || snap.action === "uninstall");
  }
  /** 现在是「卸载这条线」吗：快照是卸载那一次，或者这一趟卸载正跑着 / 确认清单还开着。 */
  function inUninstallFlow() {
    return uninRunning || uninConfirm || isUninstall();
  }

  /** 打开确认块：先问主进程「这一趟会删什么」。取不到就如实报错，不盲删。 */
  async function openUninstall() {
    uninConfirm = true;
    injErr = null;
    uninPrev = null;
    /* 卸载也要「先认得出目录」：目录为空 = 主进程读不到该插件的安装目录（配置被清 / 换过
       数据目录），清单只能是空的、真删也无从下手 —— 先把目录落地那一拍走一遍（本轮共识：
       安装 / 权重 / 卸载三条链共用同一份口径）。窗口插件 / 桌宠空目录是正常的老口径。 */
    if (snap) await ensureDirFor(snap.pluginId, {});
    renderUninstall();
    renderActions();
    const r = await api.uninstall({ action: "preview", id: snap ? snap.pluginId : "" }).catch(() => null);
    if (r && r.ok) uninPrev = r;
    else injErr = (r && (r.message || r.error)) || T("取不到卸载清单", "cannot get the uninstall list");
    /* 预览里带回来的安装目录跟着刷新（目录由本窗统一显示） */
    if (r && r.ok && r.installDir && snap) {
      snap.installDir = String(r.installDir);
      renderHead();
    }
    renderUninstall();
    renderActions();
    return r;
  }

  function closeUninstall() {
    uninConfirm = false;
    uninRunning = false;
    uninPrev = null;
    injErr = null;
    renderUninstall();
    renderActions();
  }

  async function runUninstall(opts) {
    if (!snap || uninRunning) return;
    /* 还没确认过（「重试」是失败后再来一次，不再问一遍）：先展开清单让用户确认 */
    if (!(opts && opts.confirmed)) {
      await openUninstall();
      return;
    }
    const id = snap.pluginId;
    uninRunning = true;
    injErr = null;
    renderActions();
    toast(T("卸载已开始", "uninstall started"));
    startPolling(id);
    const r = await api.uninstall({ action: "run", id }).catch(() => null);
    /* run 立刻回执（真删在后台异步跑），终局走 finish 事件；失败时这里当场如实说 */
    if (!r || !r.ok) {
      uninRunning = false;
      stopPolling();
      toast(T("卸载失败：", "uninstall failed: ") + ((r && (r.message || r.error)) || ""), "err");
      renderActions();
      return;
    }
    if (r.installDir === "" || r.started) uninConfirm = false;
    renderUninstall();
    renderActions();
  }

  function renderUninstall() {
    const box = $("insUnin");
    if (!box) return;
    /* 确认清单在「确认块展开」与「卸载正跑着」两种时候都留着：跑的时候它是这一趟的
       删除范围现场（进度与结果同时写进右侧日志区），跑完就不该再占地方。 */
    const show = !!snap && (uninConfirm || uninRunning);
    box.hidden = !show;
    if (!show) return;
    const p = uninPrev || {};
    $("insUninTitle").textContent = T("确认卸载", "Confirm uninstall") + (p.label ? "：" + p.label : "");
    $("insUninDir").textContent = p.installDir || (snap && snap.installDir) || "";
    $("insUninDir").title = $("insUninDir").textContent;
    const list = $("insUninList");
    list.innerHTML = "";
    const li = (text) => {
      const el = document.createElement("li");
      el.textContent = text;
      list.appendChild(el);
    };
    if (injErr) {
      li(T("· 取不到卸载清单：", "· cannot get the uninstall list: ") + injErr);
    } else if (!uninPrev) {
      li(T("· 正在读取要删除的内容…", "· reading what will be deleted…"));
    } else {
      for (const t of p.targets || []) {
        const rel = String(t.rel || "");
        li("· " + T("删除 ", "delete ") + (rel ? rel + " — " : "") + String(t.path || "") + (t.note && !rel ? "（" + t.note + "）" : ""));
      }
      if (!(p.targets || []).length) li("· " + T("删除该插件自己管理的运行时文件", "delete the runtime files this plugin manages"));
      for (const it of (p.items || []).slice(0, 12)) li("    · " + String(it.name || "") + (it.note ? "（" + it.note + "）" : ""));
      if ((p.items || []).length > 12) li("    · " + T("…目录里还有更多条目", "…more entries inside"));
    }
    const noteBits = [];
    if (uninPrev && uninPrev.warning) noteBits.push(uninPrev.warning);
    if (uninPrev && uninPrev.note) noteBits.push(uninPrev.note);
    if (uninPrev && uninPrev.keepHint) noteBits.push(T("保留：", "kept: ") + uninPrev.keepHint);
    if (!noteBits.length) noteBits.push(T("确认前不会动任何文件。", "Nothing is touched before you confirm."));
    $("insUninNote").textContent = noteBits.join("\n");
  }

  /* ── 「动手之前先把目录落地」这一拍（安装 / 权重 / 卸载三条链共用一份口径） ────────────
     需求：设过插件根目录之后，安装时目录该被自动建出来，不必再去系统框里手建一个。
     主进程口径在 plugins/main-install.js 的 ensureInstallDirFor → plugin-root.js 的 ensureDir。
     这里的职责只有三件：调它、把结果同步进快照、把失败**当场说清**（返回 true = 别往下走）。
     为什么要兜「有目录位的插件却回了空目录」：那是主进程与安装窗对不上（配置文件读不到 /
     换过数据目录 / 认不出这个 id），从前会一路走到宿主，报一句用户看不懂的 empty_dir ——
     本轮共识：这里就如实报错，并把「选择安装目录」留作手动兜底。 */
  async function ensureDirFor(id, opts) {
    const o = opts || {};
    const btn = o.button || null;
    const ens = typeof api.ensureDir === "function" ? await api.ensureDir(id).catch(() => null) : null;
    const needDir = !!(ens && ens.ok && ens.needs);
    if (ens && ens.ok && ens.dir) {
      const prevDir = String((snap && snap.installDir) || "");
      /* 「已自动创建」的回执写进顶部副行（不用 toast：它会被下面那句「安装已开始」当场顶掉） */
      autoCreatedDir = ens.created ? String(ens.dir) : "";
      if (snap) snap.installDir = String(ens.dir);
      if (prevDir !== String(ens.dir) || ens.created) renderHead();
      return false;
    }
    if (ens && !ens.ok && ens.error) {
      /* need_root 不算故障：老口径照旧（下面会弹系统目录框让用户选一处） */
      if (ens.error === "need_root") return false;
      if (btn) btn.disabled = false;
      toast(
        T("创建默认安装目录失败：", "could not create the default install dir: ") +
          ((ens && (ens.message || ens.error)) || "") +
          T("（可用「选择安装目录」手动选一处）", " (pick one with “Choose install dir”)"),
        "err",
      );
      return true;
    }
    if (needDir) {
      /* 主进程说「本该给它建目录」，却没回目录：如实拦下，别把「目录为空」传成宿主的 empty_dir */
      if (btn) btn.disabled = false;
      toast(
        T(
          "取不到这个插件的安装目录（插件配置里没有，主进程也没能推出来）：可用「选择安装目录」手动选一处，或先在插件界面设好插件根目录。",
          "could not resolve this plugin's install dir (not in its config, and the main process could not derive one): pick one with “Choose install dir”, or set the plugin root folder first.",
        ),
        "err",
      );
      return true;
    }
    return false;
  }

  async function runInstall() {
    if (!snap) return;
    const id = snap.pluginId;
    /* 卸载那一次：同一只窗、同一份快照，只是「动手」那条桥换成卸载（重试也走这里）。 */
    if (isUninstall()) return runUninstall({ confirmed: false });
    const m = installApiOf(id);
    let dir = snap.installDir || "";
    const btn = $("insRunBtn");
    if (btn) btn.disabled = true;
    /* ── 目录在**安装真正开始时**才落地（本轮需求）──────────────────────────────
       用户设过插件根目录后，目录其实就算得出来（根目录 + 默认子目录名），只是从前没人建、
       也没人写回插件自己的配置 —— 于是用户只能点「选择安装目录」再在系统框里手建一个。
       这里让主进程把目录建出来（连根目录一起，已存在就直接复用）并写进该插件自己的
       installDir：7 个宿主的安装函数读的就是它。窗口插件 / 桌宠回 dir:"" ，老口径不变。 */
    if (await ensureDirFor(id, { button: btn })) return;
    dir = (snap && snap.installDir) || dir;
    /* 还没选目录：先弹系统目录选择框（不是插件窗），取消就什么都不做 */
    if (!dir && m.pick) {
      const p = await api.api(m.pick, []);
      if (!p || !p.ok) {
        if (btn) btn.disabled = false;
        if (p && p.error) toast(T("选择安装目录失败：", "pick dir failed: ") + p.error, "err");
        return;
      }
      const st = await api.state(id).catch(() => null);
      if (st && st.session) adopt(st.session);
    }
    toast(T("安装已开始", "install started"));
    startPolling(id);
    /* 勾了「忽略硬件门槛」才透传 forceHardware（不勾就完全按脚本原本的门槛走）。
       桥的签名分两种：本地后端 / 桌宠收选项对象（{ action, forceHardware }），
       窗口插件的 `appPlugins:install` 收的是**插件 id 字符串**（传对象会被 String() 成
       "[object Object]" → bad_id，安装直接失败）—— 这里按桥名分派，别混着传。 */
    const forceHw = FORCE_HW_IDS.indexOf(id) >= 0 && $("insForceHw") && $("insForceHw").checked;
    const forceOwn = PASEO_OWN_IDS.indexOf(id) >= 0 && $("insPaseoOwn") && $("insPaseoOwn").checked;
    const installArgs =
      m.install === "appPluginsInstall"
        ? [String(id)]
        : [
            Object.assign(
              { action: snap.action || "install" },
              forceHw ? { forceHardware: true } : {},
              forceOwn ? { forceOwn: true } : {},
            ),
          ];
    const r = await api.api(m.install, installArgs);
    stopPolling();
    const now = await api.state(id).catch(() => null);
    if (now && now.session) adopt(now.session);
    if (!r || !r.ok) {
      toast(T("安装失败：", "install failed: ") + ((r && (r.message || r.error)) || ""), "err");
    }
    if (btn) btn.disabled = false;
  }

  function toast(msg, kind) {
    const el = $("insToast");
    if (!el) return;
    el.textContent = String(msg || "");
    el.className = "ins-toast" + (kind ? " is-" + kind : "");
    el.hidden = !msg;
    if (msg) setTimeout(() => { el.hidden = true; }, kind === "err" ? 6000 : 3000);
  }
  function esc(s) { return String(s == null ? "" : s); }
  function stepOf(id) { return snap && snap.steps ? snap.steps.find((s) => s.id === id) || null : null; }
  const STATUS_ICON = { pending: "○", run: "◐", ok: "✓", fail: "✕", skip: "—" };
  const STATUS_LABEL = {
    pending: () => T("待执行", "pending"),
    run: () => T("进行中", "running"),
    ok: () => T("完成", "done"),
    fail: () => T("失败", "failed"),
    skip: () => T("已跳过", "skipped"),
  };

  /* ── 渲染：步骤表 ── */
  function renderSteps() {
    const list = $("insList");
    if (!list) return;
    const cur = selected || "";
    list.innerHTML = "";
    /* 第一行永远是「全部」：整场安装的日志按真实输出顺序合成一条流。
       默认就停在它上面 —— 安装失败时脚本崩溃的那一整段（含 PowerShell 异常块）
       必须一眼看得见，这是「报错日志不显示」那次的直接教训。 */
    const allLi = document.createElement("li");
    allLi.className = "ins-step is-all" + (cur === "" ? " is-current" : "");
    allLi.dataset.id = "";
    const allIcon = document.createElement("span");
    allIcon.className = "ins-step-icon";
    allIcon.textContent = "≡";
    const allBody = document.createElement("span");
    allBody.className = "ins-step-body";
    const allTitle = document.createElement("span");
    allTitle.className = "ins-step-title";
    allTitle.textContent = T("全部日志", "All output");
    const allMeta = document.createElement("span");
    allMeta.className = "ins-step-meta";
    allMeta.textContent = T("整场安装按输出顺序", "whole install, in output order");
    allBody.appendChild(allTitle);
    allBody.appendChild(allMeta);
    allLi.appendChild(allIcon);
    allLi.appendChild(allBody);
    allLi.onclick = () => { selected = ""; renderSteps(); renderLog(); };
    list.appendChild(allLi);
    /* 步骤表为空 = 主进程没读到该插件的 steps.json（打包白名单漏项那类）。
       以前这里就是一片空白，用户以为「没有日志」；现在当场说清缺的是什么。 */
    if (!(snap.steps || []).length) {
      const emptyLi = document.createElement("li");
      emptyLi.className = "ins-step is-fail";
      const emptyIcon = document.createElement("span");
      emptyIcon.className = "ins-step-icon";
      emptyIcon.textContent = "!";
      const emptyBody = document.createElement("span");
      emptyBody.className = "ins-step-body";
      const emptyTitle = document.createElement("span");
      emptyTitle.className = "ins-step-title";
      emptyTitle.textContent = T("没读到安装步骤表（steps.json）", "no install step table (steps.json) found");
      const emptyMeta = document.createElement("span");
      emptyMeta.className = "ins-step-meta";
      emptyMeta.textContent = T(
        "该插件的随包脚手架里没有 steps.json（打包白名单漏项），安装窗列不出步骤名；失败原因仍看右侧日志与数据目录里的 console.log。",
        "the bundled scaffold has no steps.json (packaging whitelist gap); the failure reason is still in the log pane and the console.log under the data dir.",
      );
      emptyBody.appendChild(emptyTitle);
      emptyBody.appendChild(emptyMeta);
      emptyLi.appendChild(emptyIcon);
      emptyLi.appendChild(emptyBody);
      list.appendChild(emptyLi);
    }
    for (const s of snap.steps || []) {
      const li = document.createElement("li");
      li.className = "ins-step is-" + s.status + (s.id === cur ? " is-current" : "");
      li.dataset.id = s.id;
      const icon = document.createElement("span");
      icon.className = "ins-step-icon";
      icon.textContent = STATUS_ICON[s.status] || "○";
      const body = document.createElement("span");
      body.className = "ins-step-body";
      const title = document.createElement("span");
      title.className = "ins-step-title";
      title.textContent = esc(s.title || s.id) + (s.optional ? T("（可选）", " (optional)") : "");
      const meta = document.createElement("span");
      meta.className = "ins-step-meta";
      const bits = [STATUS_LABEL[s.status] ? STATUS_LABEL[s.status]() : s.status];
      if (s.startedAt && s.endedAt) bits.push(((s.endedAt - s.startedAt) / 1000).toFixed(1) + "s");
      /* messageText = 主进程按步骤行里的错误码 + 该包 steps.json 的 messages 表解析出的本地化文案
         （脚本本身是纯 ASCII，给人看的失败原因与建议不在脚本里）；老包没有 code 时退回脚本 message。 */
      const stepMsg = s.messageText || s.message;
      if (s.status === "fail" && stepMsg) bits.push(stepMsg);
      else if (s.status === "skip" && stepMsg) bits.push(stepMsg);
      meta.textContent = bits.join(" · ");
      body.appendChild(title);
      body.appendChild(meta);
      li.appendChild(icon);
      li.appendChild(body);
      li.onclick = () => { selected = s.id; renderSteps(); renderLog(); };
      list.appendChild(li);
    }
    const bar = $("insBar");
    if (bar) bar.style.width = Math.max(0, Math.min(100, Number(snap.pct) || 0)) + "%";
  }

  /* ── 渲染：日志（「全部」/ 选中步 / 失败时的日志尾部） ──
     三种内容，一个去处：
       · selected === ""（默认）      → 全部日志（按真实输出顺序，段间带步骤小标题）；
       · selected === "<stepId>"      → 就那一步的日志；
       · 失败 / 取消终局且还停在「全部」→ 只给**最后 240 行**（全量可能几十万行，
         失败现场在尾部；上面两种视图不受影响，仍可点任何一步看它的全部日志）。 */
  let lastLogKey = null; /* 上一次画的「视图键」：同一个视图不再整篇重画（事件追加走 appendLogLine） */
  function viewKey() {
    const failedTail = !running && snap && (snap.state === "failed" || snap.state === "cancelled");
    return selected ? "step:" + selected : failedTail ? "all-tail" : "all";
  }
  function renderLog(force) {
    const pre = $("insLog");
    if (!pre || !snap) return;
    const key = viewKey();
    /* 没换视图就不重画（日志可能很长，整篇重设 textContent 会把用户的滚动位置顶掉）；
       但日志内容变了要靠 force 或 appendLogLine 那条路。 */
    if (!force && key === lastLogKey) return;
    lastLogKey = key;
    if (selected) {
      $("insLogTitle").textContent = T("日志 · ", "log · ") + stepTitle(selected);
      pre.textContent = (snap.logs && snap.logs[selected]) || "";
    } else {
      const failedTail = !running && snap && (snap.state === "failed" || snap.state === "cancelled");
      $("insLogTitle").textContent = failedTail
        ? T("日志 · 全部（末尾 " + ALL_VIEW_TAIL_LINES + " 行）", "log · all (last " + ALL_VIEW_TAIL_LINES + " lines)")
        : T("日志 · 全部", "log · all");
      pre.textContent = allLogText(failedTail ? ALL_VIEW_TAIL_LINES : 0);
    }
    if (follow) pre.scrollTop = pre.scrollHeight;
  }
  function appendLogLine(line) {
    const pre = $("insLog");
    if (!pre) return;
    /* 用户正在看某一步：只追加那一步的行（「全部」视图按真实顺序重排，靠整篇重画） */
    if (!selected) { renderLog(true); return; }
    if (selected !== appendLogLine._bucket) return;
    pre.textContent = pre.textContent ? pre.textContent + "\n" + line : line;
    if (follow) pre.scrollTop = pre.scrollHeight;
  }

  /* ── 渲染：头部 / 底部动作 ── */
  function renderHead() {
    $("insName").textContent = snap ? (snap.name || snap.pluginId) : T("插件安装", "Plugin install");
    const stateTxt = !snap
      ? ""
      : snap.state === "running"
        ? T("安装中…", "installing…")
        : snap.state === "done"
          ? T("安装完成", "finished")
          : snap.state === "cancelled"
            ? T("已取消（你主动终止）", "cancelled (stopped by you)")
            : snap.state === "failed"
              ? T("安装失败", "failed")
              : "";
    const el = $("insState");
    el.textContent = stateTxt;
    el.className = "ins-state is-" + (snap ? snap.state : "");
    const sub = [];
    if (snap && snap.installDir) sub.push(T("安装目录：", "dir: ") + snap.installDir);
    /* 自动建出来的目录：副行给一句回执（用户设过插件根目录就不必自己建文件夹了）。
       只认与当前快照同一个目录的那一次 —— 换了插件 / 换了目录，这句话当场作废。 */
    if (snap && snap.installDir && autoCreatedDir && snap.installDir === autoCreatedDir) {
      sub.push(T("已自动创建（插件根目录 + 默认子目录名）", "auto-created (plugin root + default subfolder)"));
    }
    if (snap && snap.skillName) sub.push(T("修复技能：", "skill: ") + snap.skillName);
    $("insSub").textContent = sub.join("  ·  ");
    $("insDir").textContent = snap && snap.installDir ? snap.installDir : T("尚未确定安装目录", "no install dir yet");
    $("insDir").title = (snap && snap.installDir) || "";
    /* 窗标题跟着当前这次安装走：用户在多只窗之间切换时，任务栏一眼能认出装的是哪个插件 */
    const titleEl = $("insWinTitle");
    if (titleEl)
      titleEl.textContent = T("插件安装", "Plugin install") + (snap ? " · " + (snap.name || snap.pluginId) : "");
  }

  function mkBtn(label, cls, fn, opts) {
    const b = document.createElement("button");
    b.className = "ins-btn" + (cls ? " " + cls : "");
    b.textContent = label;
    if (opts && opts.title) b.title = opts.title;
    b.onclick = fn;
    return b;
  }

  function fullLog() {
    /* 复制 = 复制**眼前这一份**：「全部」视图给整场安装的日志（按输出顺序），
       选中某一步就给那一步的日志。 */
    return selected ? String((snap.logs && snap.logs[selected]) || "") : allLogText(0);
  }

  /* ── 写剪贴板：三级链路（主窗 app-settings.js 的同款口径，跨窗照搬） ──────
     为什么不能只写 navigator.clipboard.writeText：主进程的会话权限闸把 clipboard-write
     一律 callback(false)，未聚焦 / 被拒时渲染层只拿到 NotAllowedError，用户看到的就是
     「复制失败」四个字。preload 桥（mtnodeInstall:clipboard → 主进程 electron clipboard）
     不经这层权限闸，是权限受限时唯一稳的路；两个都不可用时再用 execCommand 兜底。
     返回 { ok, via, error } —— 调用方据此说实话，绝不凭 catch 猜「复制失败」。 */
  function clipboardWrite(text) {
    const txt = String(text == null ? "" : text);
    const execCopy = () => {
      try {
        if (!document.body || !document.execCommand)
          return Promise.resolve({ ok: false, via: "none", error: "no fallback" });
        const ta = document.createElement("textarea");
        ta.value = txt;
        ta.style.position = "fixed";
        ta.style.top = "-1000px";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        const done = document.execCommand("copy");
        document.body.removeChild(ta);
        return Promise.resolve(
          done ? { ok: true, via: "exec" } : { ok: false, via: "none", error: "execCommand refused" },
        );
      } catch (err) {
        return Promise.resolve({ ok: false, via: "none", error: (err && err.message) || String(err) });
      }
    };
    const ipcCopy = () => {
      /* 走**主窗口既有那条桥**（安装窗只被允许调 INSTALL_API_CHANNELS 白名单里的名字）：
         主进程 electron clipboard，不过渲染层权限闸，权限受限时唯一稳的路。
         回执形状 = 被转发通道的原样回执（{ ok:true } / { ok:false, error }），只认显式的 ok:true。 */
      if (!api || typeof api.api !== "function") return Promise.resolve(null);
      try {
        return Promise.resolve(api.api("clipboardWriteText", [txt])).then((r) =>
          r && r.ok === true ? { ok: true, via: "ipc" } : { ok: false, via: "ipc", error: (r && (r.error || r.message)) || "bridge did not confirm" },
        );
      } catch (err) {
        return Promise.resolve(null);
      }
    };
    let first = null;
    try {
      const nb = navigator && navigator.clipboard;
      if (nb && typeof nb.writeText === "function") first = Promise.resolve(nb.writeText(txt));
    } catch (err) {
      first = null;
    }
    if (first)
      return first.then(
        () => ({ ok: true, via: "navigator" }),
        () => ipcCopy().then((r) => (r && r.ok ? r : execCopy())),
      );
    return ipcCopy().then((r) => (r && r.ok ? r : execCopy()));
  }

  /** 复制失败时的兜底：把日志区整段选中，让用户按 Ctrl+C 自己拿走（不假装复制成功） */
  function selectLogText() {
    try {
      const pre = $("insLog");
      if (!pre) return false;
      const range = document.createRange ? document.createRange() : null;
      if (range && window.getSelection) {
        range.selectNodeContents(pre);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        return true;
      }
      if (pre.select) {
        pre.select();
        return true;
      }
    } catch {}
    return false;
  }

  async function copyLog() {
    renderLog(true); /* 先确保眼前这份是当前视图（失败尾部 / 选中步）的最新内容 */
    const text = fullLog();
    if (!text) {
      toast(T("还没有日志可复制", "nothing to copy yet"), "warn");
      return;
    }
    const r = await clipboardWrite(text);
    if (r && r.ok) {
      toast(T("日志已复制", "log copied"));
      return;
    }
    /* 全链路都失败：如实说，并把日志整段选中交给用户自己按 Ctrl+C —— 不只丢一句「复制失败」 */
    const hint = (r && r.error) || "";
    if (selectLogText()) toast(T("自动复制不可用（") + hint + T("）；已全选日志，请按 Ctrl+C"), "err");
    else toast(T("复制失败：请手动选中日志后按 Ctrl+C", "copy failed: select the log and press Ctrl+C") + (hint ? "（" + hint + "）" : ""), "err");
  }

  function renderActions() {
    const box = $("insActions");
    if (!box) return;
    box.innerHTML = "";
    if (!snap) return;
    const id = snap.pluginId;
    const idle = snap.state === "idle" || snap.state === "done";
    /* 硬件门槛逃生阀只对带这道门槛的插件显示（见 FORCE_HW_IDS）；
       Paseo 的「仍要自建一份」同理（见 PASEO_OWN_IDS） */
    const forceBox = $("insForceHwBox");
    if (forceBox) forceBox.hidden = FORCE_HW_IDS.indexOf(id) < 0;
    const ownBox = $("insPaseoOwnBox");
    if (ownBox) ownBox.hidden = PASEO_OWN_IDS.indexOf(id) < 0;
    /* 卸载那一次：同一只窗，按钮换成「确认卸载 / 取消 / 重试」。
       判据除了快照的 mode，还要算上「确认块已展开」—— 点「卸载」是先展开清单、由用户点
       「确认卸载」才走 mode=uninstall 的那份快照，这中间那一拍也得按卸载那组按钮画。 */
    if (inUninstallFlow()) {
      renderUninstallActions(box, id);
      return;
    }
    /* idle（窗开了、安装还没跑）= 用户点「开始安装」才开跑；
       done（上一次跑完了）= 给「重新安装」。两者都是「可以发起安装」的状态。 */
    if (idle) {
      const label =
        snap.state === "done"
          ? T("重新安装", "Install again")
          : snap.action === "update"
            ? T("开始更新", "Start update")
            : T("开始安装", "Start install");
      const btn = mkBtn(label, "primary", () => runInstall());
      btn.id = "insRunBtn";
      box.appendChild(btn);
    }
    if (running) {
      const btn = mkBtn(cancelling ? T("正在停止…", "stopping…") : T("取消安装", "Cancel install"), cancelling ? "" : "", async () => {
        if (cancelling) return;
        /* 即时反馈：先把按钮切成「正在停止…」并置灰 —— 强杀进程树到快照落终局之间的这几秒
           里，界面必须看得出「点了生效了」（若什么反馈都没有，看起来还是像没反应）。 */
        cancelling = true;
        renderActions();
        const r = await api.cancel(id);
        if (!r || !r.ok) {
          cancelling = false;
          toast((r && (r.message || r.error)) || T("取消失败", "cancel failed"), "err");
          renderActions();
          return;
        }
        toast(T("已请求取消：正在停止安装脚本…", "cancel requested: stopping the install script…"));
        /* 终局快照由主进程的 finish 事件推回来（cancelInstall 里已落 cancelled）；
           万一事件丢了，这里用回执里的 state 兜一次刷新。 */
        if (r.state && snap && snap.state === "running") {
          const st = await api.state(id).catch(() => null);
          if (st && st.session) adopt(st.session);
          else renderActions();
        }
      }, { title: T("停掉正在跑的安装脚本（按进程树强杀）", "stop the running install script (kill the process tree)") });
      if (cancelling) btn.disabled = true;
      box.appendChild(btn);
      /* 安装进行中**也要留着关窗的路**（用户共识）：只关窗，安装继续在后台跑，
         想停就点「取消安装」；再打开安装窗仍能看到进度与日志。
         这一支必须自己收尾并 return —— 下面那些（选择目录 / 权重 / 卸载）在安装中不该出现。 */
      box.appendChild(mkBtn(T("复制日志", "Copy log"), "", copyLog));
      box.appendChild(mkBtn(T("关闭窗口", "Close window"), "", () => api.close(id), {
        title: T("只关掉这个窗，安装继续在后台跑（要停请点「取消安装」）", "close this window only; the install keeps running (use Cancel install to stop it)"),
      }));
      return;
    }
    /* 失败（或被取消）后：**手动重试**是第一位 —— 重跑该插件的安装脚本，
       已完成的步骤、已下好的文件由脚本自己跳过 / 续传，不重复下载。
       「交给 mtnode 会话修复」保留为次要入口（脚本仍过不去时才需要会话）；
       被取消（cancelled）不列「交给会话修复」：用户自己停的不算故障现场。
       例外（本轮新增）：脚本**彻底失效** —— 宿主看门狗判定「长时间没有任何输出」并强杀，
       失败文案带 install_stalled。这种失败重试大概率还卡在同一处，所以把 Agent 兜底提到
       第一位并给 primary，文案也直说「让 Agent 兜底修复」。 */
    const stalledFail = !!(snap && snap.state === "failed" && /install_stalled/.test(String(snap.error || "")));
    const handToSession = (label) =>
      mkBtn(label, stalledFail ? "primary" : "", async () => {
        const r = await api.fix(id);
        if (!r || !r.ok) toast((r && (r.message || r.error)) || T("无法新建修复会话", "cannot open session"), "err");
        else toast(T("已新建修复会话（工作区 = 安装目录）", "repair session created (workspace = install dir)"));
      }, { title: T("新建一条看得见的会话，按该插件的安装技能修", "open a visible session that repairs by the install skill") });
    if (stalledFail) {
      box.appendChild(handToSession(T("让 Agent 兜底修复（推荐）", "Let an agent fix it (recommended)")));
    }
    if (snap.state === "failed" || snap.state === "cancelled") {
      box.appendChild(mkBtn(T("重试", "Retry"), stalledFail ? "" : "primary", () => runInstall(), {
        title: T("重跑该插件的安装（已完成的步骤与已就位的权重会被脚本跳过）", "re-run the install; finished steps and files already in place are skipped"),
      }));
    }
    if (snap.state === "failed" && !stalledFail) {
      box.appendChild(handToSession(T("交给 mtnode 会话修复", "Hand to an MTNode session")));
    }
    /* 安装目录：改由本窗统一选与显示（插件控制台窗不再显示安装目录） */
    const pickApi = installApiOf(id).pick;
    if (pickApi) {
      const b = mkBtn(T("选择安装目录", "Choose install dir"), "", async () => {
        const r = await api.api(pickApi, []);
        if (!r || !r.ok) {
          if (r && r.error && r.error !== "cancelled") toast(T("选择安装目录失败：", "pick dir failed: ") + r.error, "err");
          return;
        }
        const st = await api.state(snap.pluginId).catch(() => null);
        if (st && st.session) adopt(st.session);
      }, { title: T("选安装目录（与插件卡片上的「安装」同一条路）", "same dialog as the plugin card's Install") });
      box.appendChild(b);
    }
    if (snap.state === "failed") {
      box.appendChild(mkBtn(T("打开插件控制台", "Open plugin console"), "", async () => {
        const r = await api.openConsole(id);
        if (!r || !r.ok) toast((r && (r.message || r.error)) || T("打开失败", "open failed"), "err");
      }, { title: T("在插件自己的控制台窗里看后端运行日志", "the plugin's own console window (runtime log)") }));
    }
    if (weightsInfo && weightsInfo.supported) {
      box.appendChild(
        mkBtn(
          weightsOpen ? T("收起权重指路", "Hide weight locator") : T("指定权重位置…", "Point to downloaded weights…"),
          weightsOpen ? "primary" : "",
          () => {
            weightsOpen = !weightsOpen;
            renderWeights();
            renderActions();
          },
          { title: T("把已手动下载的权重点给它，由本窗移动到插件期望的位置（只移动，不复制）", "point at manually downloaded weights; this window moves (not copies) them into place") },
        ),
      );
    }
    /* 「卸载」：本窗内唯一的破坏性动作 —— 点它先展开确认清单（删什么 / 留什么），
       确认后才真删。没会话（没开过安装窗）时不显示；正在跑安装 / 卸载时也不显示。 */
    if (!running && !uninRunning) {
      box.appendChild(
        mkBtn(T("卸载", "Uninstall"), "", () => (uninConfirm ? closeUninstall() : openUninstall()), {
          title: T("删掉该插件装在本机的东西（会先给出清单让你确认）", "remove what this plugin installed on this machine (you confirm a list first)"),
        }),
      );
    }
    /* 安装态：上面那些路径都要以「复制日志 / 完成并关闭」收尾（卸载态已在上面的
       renderUninstallActions 里自己收尾并 return 了）。 */
    box.appendChild(mkBtn(T("复制日志", "Copy log"), "", copyLog));
    box.appendChild(mkBtn(T("完成并关闭", "Done"), "", () => api.close(id)));
  }

  /** 卸载态的动作按钮：确认 / 取消 / 重试。与安装态共用同一只窗与同一份快照。 */
  function renderUninstallActions(box, id) {
    if (uninRunning) {
      box.appendChild(
        mkBtn(T("正在卸载…", "uninstalling…"), "", async () => {
          const r = await api.uninstall({ action: "cancel", id }).catch(() => null);
          if (!r || !r.ok) toast((r && (r.message || r.error)) || T("取消失败", "cancel failed"), "err");
          else toast(T("已请求取消：正在停手（已删掉的不恢复）", "cancel requested: stopping (files already deleted stay deleted)"));
        }, { title: T("停手：已经删掉的不会恢复", "stop: files already deleted stay deleted") }),
      );
    } else if (uninConfirm) {
      box.appendChild(mkBtn(T("取消", "Cancel"), "", () => closeUninstall()));
      const ok = mkBtn(T("确认卸载", "Uninstall now"), "primary", () => runUninstall({ confirmed: true }), {
        title: T("按上面清单删除（先停后端，再删文件）", "delete the list above (stop the backend, then remove files)"),
      });
      if (snap.state === "running" || injErr) ok.disabled = true;
      box.appendChild(ok);
    } else {
      if (snap.state === "failed" || snap.state === "cancelled") {
        box.appendChild(mkBtn(T("重试", "Retry"), "primary", () => runUninstall({ confirmed: true }), {
          title: T("再跑一次卸载（已经删掉的那些不再处理）", "run the uninstall again (already deleted items are skipped)"),
        }));
      }
      box.appendChild(mkBtn(T("卸载", "Uninstall"), snap.state === "done" ? "primary" : "", () => openUninstall(), {
        title: T("删掉该插件装在本机的东西（会先给出清单让你确认）", "remove what this plugin installed on this machine (you confirm a list first)"),
      }));
      if (snap.state === "failed") {
        box.appendChild(mkBtn(T("打开插件控制台", "Open plugin console"), "", async () => {
          const r = await api.openConsole(id);
          if (!r || !r.ok) toast((r && (r.message || r.error)) || T("打开失败", "open failed"), "err");
        }));
      }
    }
    box.appendChild(mkBtn(T("复制日志", "Copy log"), "", copyLog));
    box.appendChild(mkBtn(T("完成并关闭", "Done"), "", () => api.close(id)));
  }

  function renderAll() {
    const main = $("insMain");
    const foot = $("insFoot");
    /* 没有会话（没在跑 / 没看哪一次安装）：主区域**留空** —— 这块区域只显示「当前这次安装」，
       原先的空态文案已按需求整块移除。窗本身不该在没会话时被开出来（开窗就带一次会话），
       所以这里只是「万一」兜底，不装作有内容。 */
    if (!snap) {
      main.hidden = true;
      foot.hidden = true;
      renderHead();
      renderWeights();
      renderUninstall();
      renderSelfcheck();
      return;
    }
    main.hidden = false;
    foot.hidden = false;
    running = snap.state === "running";
    renderHead();
    renderSteps();
    renderLog(true);
    renderActions();
    renderWeights();
    renderUninstall();
    renderSelfcheck();
  }

  /* ── 权重指路：指定已手动下载的位置 → 移动就位（只移动、不复制） ──
     口径（本轮共识）：
       · 入口常驻（安装前 / 中 / 失败后都能用），权重步骤失败时高亮提示；
       · 源只能选目录、可多次添加；目标目录按「插件 + 安装目录」推导，不自选；
       · 自动按各插件已知的仓库结构 / 文件特征匹配，认不出的留在原地并列出；
       · 同名冲突用源覆盖；跨盘退化为复制 + 删除（逐文件，带进度）；
       · 搬完不自动开跑 —— 提示「权重已就位」，由用户点「重试」继续。 */
  let weightsInfo = null; /* { supported, info:{label,slots[]}, sources[], moving, last } */
  let weightsOpen = false;
  let weightsPreview = null;

  function fmtWBytes(n) {
    const x = Number(n) || 0;
    if (x >= 1024 ** 3) return (x / 1024 ** 3).toFixed(2) + " GB";
    if (x >= 1024 ** 2) return (x / 1024 ** 2).toFixed(1) + " MB";
    if (x >= 1024) return (x / 1024).toFixed(0) + " KB";
    return x + " B";
  }

  function renderWeights() {
    const box = $("insWeights");
    if (!box) return;
    const sup = !!(weightsInfo && weightsInfo.supported && snap);
    box.hidden = !sup;
    if (!sup) return;
    const info = weightsInfo.info || { slots: [] };
    $("insWTitle").textContent =
      T("指定权重位置（", "Point to downloaded weights (") + (info.label || weightsInfo.label || "") + "）";
    $("insWToggle").textContent = weightsOpen ? T("收起", "Hide") : T("展开", "Show");
    const body = $("insWBody");
    body.hidden = !weightsOpen;
    if (!weightsOpen) return;
    $("insWNote").textContent = snap.installDir
      ? T(
          "把已手动下载的权重点给它：本窗会把匹配到的文件**移动**到下面的目标目录（不复制）。搬完点「重试」继续安装 —— 脚本会跳过已在的权重、只补缺的。",
          "Point at the directory you downloaded weights into: this window MOVES the matched files (no copy) into the targets below. Then click Retry — the script skips files already in place.",
        )
      : T("先选安装目录：目标位置由安装目录推导。", "Choose an install dir first: targets are derived from it.");
    /* 目标目录 */
    const tl = $("insWTargets");
    tl.innerHTML = "";
    for (const s of info.slots || []) {
      const li = document.createElement("li");
      li.textContent = "· " + (s.label || s.id) + " → " + (s.dir || T("（待选安装目录）", "(no install dir yet)"));
      tl.appendChild(li);
    }
    /* 已选源目录 */
    const sl = $("insWSources");
    sl.innerHTML = "";
    const sources = weightsInfo.sources || [];
    if (!sources.length) {
      const li = document.createElement("li");
      li.textContent = T("（还没指定目录）", "(no directory chosen yet)");
      sl.appendChild(li);
    }
    for (const dir of sources) {
      const li = document.createElement("li");
      const span = document.createElement("span");
      span.className = "ins-w-src-path";
      span.textContent = dir;
      span.title = dir;
      li.appendChild(span);
      const rm = document.createElement("button");
      rm.className = "ins-mini";
      rm.textContent = T("移除", "Remove");
      rm.onclick = async () => {
        const r = await api.weights({ action: "remove", id: snap.pluginId, dir });
        if (r && !r.error) {
          weightsInfo = r;
          weightsPreview = null;
          renderWeights();
        }
      };
      li.appendChild(rm);
      sl.appendChild(li);
    }
    /* 预览 */
    const pv = $("insWPreview");
    if (weightsPreview && weightsPreview.ok) {
      const lines = [];
      for (const s of weightsPreview.slots || []) {
        lines.push("· " + (s.label || s.id) + "：" + s.count + " 个文件 / " + fmtWBytes(s.bytes));
      }
      lines.push(
        T("合计 ", "total ") + weightsPreview.total.count + T(" 个文件 / ", " files / ") + fmtWBytes(weightsPreview.total.bytes),
      );
      if (weightsPreview.unmatchedCount) {
        lines.push(
          T("未识别（留在原地）：", "unrecognised (left in place): ") +
            weightsPreview.unmatchedCount +
            T(" 项；前几项：", " items; first: ") +
            (weightsPreview.unmatched || []).slice(0, 3).map((u) => u.path).join("；"),
        );
      }
      pv.textContent = lines.join("\n");
      pv.hidden = false;
    } else if (weightsPreview && !weightsPreview.ok) {
      pv.textContent = (weightsPreview.message || weightsPreview.error || "") + "";
      pv.hidden = false;
    } else {
      pv.hidden = true;
    }
    /* 结果 */
    const res = $("insWResult");
    const last = weightsInfo.last;
    if (last) {
      res.className = "ins-w-result" + (last.ok ? "" : " is-err");
      const bits = [
        T("已移动 ", "moved ") + last.moved + T(" 个文件 / ", " files / ") + (last.bytesText || fmtWBytes(last.bytesDone)),
      ];
      if (last.failedCount) {
        bits.push(
          T("失败 ", "failed ") + last.failedCount + T(" 项（", " items (") +
            (last.failed || []).map((f) => f.src + " → " + f.error).slice(0, 2).join("；") + "）",
        );
      }
      if (last.unmatchedCount) bits.push(T("未识别留在原地 ", "left in place ") + last.unmatchedCount + T(" 项", " items"));
      bits.push(last.note || "");
      res.textContent = bits.join("；");
      res.hidden = false;
    } else {
      res.hidden = true;
    }
    /* 按钮可用性 */
    const busy = !!weightsInfo.moving;
    $("insWAdd").disabled = busy || !snap.installDir;
    $("insWScan").disabled = busy || !sources.length;
    $("insWMove").disabled = busy || !sources.length;
    $("insWReset").disabled = busy || !sources.length;
    $("insWCancel").hidden = !busy;
  }

  async function weightsAction(action, extra) {
    if (!snap) return null;
    /* 「移动到就位」要先有落点：目录为空时搬运只会在宿主机那侧报错，这里先把目录落地那一拍
       走一遍（本轮共识：安装 / 权重 / 卸载三条链共用同一份口径）。 */
    if (action === "move" && (await ensureDirFor(snap.pluginId, {}))) return null;
    const r = await api
      .weights(Object.assign({ action, id: snap.pluginId }, extra || {}))
      .catch(() => null);
    if (r && (action === "scan" || action === "move")) return r;
    if (r && !r.error) {
      weightsInfo = r;
      renderWeights();
      renderActions();
    }
    return r;
  }

  $("insWToggle").onclick = () => {
    weightsOpen = !weightsOpen;
    renderWeights();
    renderActions();
  };
  $("insWAdd").onclick = async () => {
    const r = await api.weights({ action: "pick", id: snap ? snap.pluginId : "" }).catch(() => null);
    if (r && r.cancelled) return;
    if (r && !r.error) {
      weightsInfo = r;
      weightsPreview = null;
      renderWeights();
      renderActions();
    } else if (r && r.message) toast(r.message, "err");
  };
  $("insWScan").onclick = async () => {
    $("insWScan").disabled = true;
    const r = await weightsAction("scan");
    if (r && r.ok) {
      weightsPreview = r;
      renderWeights();
    } else {
      weightsPreview = r || { ok: false, message: T("扫描失败", "scan failed") };
      renderWeights();
    }
  };
  $("insWMove").onclick = async () => {
    const r = await weightsAction("move");
    if (r && r.ok && r.started) {
      toast(T("开始搬运（只移动，不复制）", "moving (no copy)"));
      const st = await api.weights({ action: "info", id: snap.pluginId }).catch(() => null);
      if (st) weightsInfo = st;
      renderWeights();
    } else if (r) {
      toast((r && (r.message || r.error)) || T("搬运失败", "move failed"), "err");
    }
  };
  $("insWCancel").onclick = async () => {
    const r = await api.weights({ action: "cancel", id: snap.pluginId }).catch(() => null);
    if (!r || !r.ok) toast((r && (r.message || r.error)) || T("取消失败", "cancel failed"), "err");
    else toast(T("已请求取消（已搬完的留在目标目录）", "cancel requested (files already moved stay)"));
  };
  $("insWReset").onclick = async () => {
    weightsPreview = null;
    await weightsAction("reset");
  };
  api.onWeights((ev) => {
    if (!ev || !snap || ev.id !== snap.pluginId) return;
    if (ev.kind === "progress") {
      const prog = $("insWProg");
      if (prog) {
        prog.hidden = false;
        const pct = ev.bytesTotal ? Math.round((ev.bytesDone / ev.bytesTotal) * 100) : Math.round((ev.index / Math.max(1, ev.count)) * 100);
        setBar(prog, pct);
      }
      $("insWResult").hidden = false;
      $("insWResult").className = "ins-w-result";
      $("insWResult").textContent =
        T("搬运中 ", "moving ") + ev.index + "/" + ev.count + " · " + fmtWBytes(ev.bytesDone) + " / " + fmtWBytes(ev.bytesTotal);
      return;
    }
    if (ev.kind === "done") {
      $("insWProg").hidden = true;
      weightsInfo = Object.assign({}, weightsInfo || {}, { moving: false, last: ev.last });
      weightsPreview = null;
      renderWeights();
      renderActions();
      toast(
        ev.last && ev.last.cancelled
          ? T("搬运已取消", "move cancelled")
          : T("权重已就位 —— 点「重试」继续安装", "weights in place — click Retry to continue"),
      );
    }
  });

  /* ── 事件 ── */
  /**
   * 失败时那一句「接下来怎么做」（快照的 hint）。主进程早就在 finishPluginInstall 里给了
   * hint（脚本卡死这一档写的是「请点让 Agent 兜底修复」），但窗体此前一个字都不显示 ——
   * 提示只有被看见才算数，所以这里补一行。
   */
  function renderHint() {
    const el = $("insHint");
    if (!el) return;
    const text = snap && snap.state === "failed" ? String(snap.hint || "") : "";
    el.textContent = text;
    el.hidden = !text;
  }

  function adopt(next) {
    if (!next || next.empty) {
      snap = null;
      cancelling = false;
      autoCreatedDir = "";
      uninRunning = false;
      uninConfirm = false;
      uninPrev = null;
      injErr = null;
      resetLogOrder();
      renderAll();
      renderHint();
      return;
    }
    const prevId = adopt._id;
    snap = next;
    if (!snap.logs) snap.logs = {};
    /* 快照落成终局（done / failed / cancelled）＝ 这次取消已经有了结果，按钮不再停在「正在停止…」 */
    if (snap.state !== "running") cancelling = false;
    /* 卸载那一次同理：终局 = 这一趟跑完了，动作按钮回到「卸载 / 重试」那一组 */
    if (snap.state !== "running") uninRunning = false;
    /* 换插件（或重开窗）时把选区与日志序号表归零：「全部」视图默认摆给用户看；
       权重现场也当场作废 —— 先清再画，免得新插件头上还挂着上一个插件的权重区块
       （真实回执带 id，回来后自己会补上）。 */
    const switched = prevId !== snap.pluginId;
    if (switched) {
      adopt._id = snap.pluginId;
      selected = "";
      autoCreatedDir = "";
      weightsPreview = null;
      weightsInfo = null;
      weightsOpen = false;
      /* 卸载确认块也当场作废：新插件头上不该挂着上一个插件的卸载清单 */
      uninConfirm = false;
      uninPrev = null;
      injErr = null;
      uninRunning = false;
      resetLogOrder();
      /* 自检现场同样当场作废（结果区收起来，等新插件的 state 回来再画） */
      resetSelfcheck();
    }
    syncLogOrderFromSnap();
    renderAll();
    renderHint();
    if (switched) {
      api.weights({ action: "info", id: snap.pluginId })
        .then((r) => {
          if (r && !r.error && snap && snap.pluginId === r.id) {
            weightsInfo = r;
            renderWeights();
            renderActions();
          }
        })
        .catch(() => {});
      /* 新插件的自检现状（登记能力 + 最近一次结论）；上一次装完留下的结果在这里复看 */
      void loadSelfcheck(snap.pluginId);
    }
  }

  api.onState((payload) => adopt(payload));

  api.onEvent((ev) => {
    if (!ev || !snap || ev.id !== snap.pluginId) return;
    if (ev.kind === "step" && ev.step) {
      const i = Number(ev.stepIndex);
      if (i >= 0 && snap.steps[i]) snap.steps[i] = ev.step;
      else if (!stepOf(ev.step.id)) snap.steps.push(ev.step);
      else snap.steps = snap.steps.map((s) => (s.id === ev.step.id ? ev.step : s));
      snap.state = ev.state || snap.state;
      snap.pct = Number.isFinite(ev.pct) ? ev.pct : snap.pct;
      snap.error = ev.error || snap.error;
      renderSteps();
      renderLog();
      renderHead();
      return;
    }
    if (ev.kind === "log") {
      const key = pushLogText(ev.stepId, String(ev.line || ""), ev.seq);
      /* 用户切到别的步骤时不打断他：只有「正看着这一步」或「看着全部」才动日志区 */
      appendLogLine._bucket = key;
      if (!selected || selected === key) appendLogLine(String(ev.line || ""));
      return;
    }
    if (ev.kind === "selfcheck") {
      /* 自检事件（本轮需求）：跑 / 排队 / 明细 / 日志 / 结论。只认当前这个插件的事件。 */
      if (ev.state === "run") {
        selfPref.running = true;
        selfPref.queued = !!ev.queued;
        if (ev.note) selfPref.note = String(ev.note);
        if (ev.log) pushLogText("_", "[selfcheck] " + String(ev.log), 0);
        if (ev.step && ev.step.title) {
          const s = { title: ev.step.title, status: ev.step.status || "run", detail: ev.step.detail || "" };
          const i = selfSteps.findIndex((x) => x.title === s.title);
          if (i >= 0) selfSteps[i] = s;
          else selfSteps.push(s);
        }
        renderSelfcheck();
        if (ev.log && (!selected || selected === "_")) appendLogLine("[selfcheck] " + String(ev.log));
        return;
      }
      if (ev.state === "done" && ev.result) {
        selfPref.running = false;
        selfPref.queued = false;
        selfPref.result = ev.result;
        selfPref.note = ev.result.skipped ? T("本次没有真出内容（见下面的原因）", "nothing was generated this time (see why below)") : "";
        selfSteps.length = 0;
        for (const s of selfLocalSteps(ev.result)) selfSteps.push(s);
        selfOpen = true;
        renderSelfcheck();
        toast(
          ev.result.ok
            ? T("自检通过", "self-test passed")
            : ev.result.skipped
              ? T("自检已跳过", "self-test skipped")
              : T("自检未通过：见自检结果区", "self-test failed — see the self-test panel"),
          ev.result.ok ? "ok" : "err",
        );
        return;
      }
      if (ev.state === "cleaned") {
        selfPref.result = null;
        selfSteps.length = 0;
        selfPref.note = T("自检产物与结果已清理（卡片上的勾随之消失）", "self-test artifacts and result cleared (the tick disappears)");
        renderSelfcheck();
        return;
      }
      return;
    }
    if (ev.kind === "finish" && ev.session) {
      /* 终局快照走 adopt（它负责把「正在停止…」复位并整屏重画）——
         失败时日志区随之切到「全部（末尾 240 行）」，脚本崩溃那一段默认就在眼前。 */
      adopt(ev.session);
      const tail = snap && snap.state === "failed" ? (snap.error || "") : "";
      if (tail) $("insLogTitle").title = tail;
      /* 安装成功 → 自动跑一次自检（用户共识：只自检刚刚装完的那一个插件；失败 / 取消不跑） */
      if (snap && snap.state === "done" && !selfAutoDone) {
        selfAutoDone = true;
        void (async () => {
          await loadSelfcheck(snap.pluginId);
          if (selfPref.supported) await runSelfcheck("auto");
          else selfPref.note = T("这个插件不做内容生成类自检。", "This plugin has no content-generation self-test.");
          renderSelfcheck();
        })();
      }
    }
  });

  /* ── 自检结果区的按钮 ── */
  $("insSToggle").onclick = () => {
    selfOpen = !selfOpen;
    renderSelfcheck();
  };
  $("insSRun").onclick = () => runSelfcheck("manual");
  $("insSCancel").onclick = async () => {
    const r = await api.selfcheck({ action: "cancel", id: snap ? snap.pluginId : "" }).catch(() => null);
    if (!r || !r.ok) toast((r && (r.message || r.error)) || T("取消失败", "cancel failed"), "err");
    else toast(T("已请求取消自检（脚本 / 后端可能要几秒才收手）", "cancel requested (the script/backend may take a few seconds)"));
  };
  $("insSClean").onclick = async () => {
    const r = await api.selfcheck({ action: "clean", id: snap ? snap.pluginId : "" }).catch(() => null);
    if (!r || !r.ok) {
      toast((r && (r.message || r.error)) || T("清理失败", "clean failed"), "err");
      return;
    }
    selfPref.result = null;
    selfPref.running = false;
    selfPref.queued = false;
    selfSteps.length = 0;
    selfPref.note = T("自检产物与结果已清理（卡片上的勾随之消失）", "self-test artifacts and result cleared (the tick disappears)");
    renderSelfcheck();
    toast(T("已清理自检产物与结果", "self-test artifacts and result cleared"));
  };

  /* 日志跟随开关 / 复制 / 关闭 */
  $("btnLogFollow").onclick = () => {
    follow = !follow;
    $("btnLogFollow").className = "ins-mini" + (follow ? " is-on" : "");
    if (follow) renderLog();
  };
  $("btnLogFollow").className = "ins-mini is-on";
  $("btnLogCopy").onclick = copyLog;
  $("btnClose").onclick = () => api.close(snap ? snap.pluginId : "");
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") api.close(snap ? snap.pluginId : "");
  });

  /* 首帧：窗可能比主进程的 begin 早/晚，两头都兜 */
  api.state("").then((r) => {
    if (r && r.session) adopt(r.session);
    else adopt(null);
  }).catch(() => adopt(null));
})();
