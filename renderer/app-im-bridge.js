/* renderer/app-im-bridge.js — footer「IM 播报」：微信 / QQ 通道的界面与模型自检
 *
 * 本轮共识（用户逐条确认，改之前先读这段）：
 *   · 通道只有腾讯官方两条：QQ 开放平台机器人（WebSocket）与腾讯 iLink（微信 bot，长轮询），
 *     **不走任何中转**；通道本体在 im-bridge.js（主进程）。
 *   · 播报：任务跑完把**与语音播报同一句话**的摘要推到手机（出口在 renderer/app-notify.js 的
 *     flush()，与本文件的 pushIm() 对接）；不受「窗口不在前台」限制、不限频率。
 *   · 远控：手机发来的文字 = 一条新指令。先让模型判一次「像不像误发 / 高危」（固定提示词走
 *     PS("im.command.guard") 并登记在 agent-prompts/index.json），可疑就回一条确认卡，
 *     用户回「确认」才执行；结论送回主进程，由它调 dsh().run 跑（权限按桌面当前档）。
 *   · 白名单只认登记过的发送者：未登记的会被丢弃，但发送者 id 留在审计里，面板上一键「设为本人」。
 *
 * 一站式凭据引导（面板顶部**只放还没接通的那颗按钮**，任何状态文字都不写）：
 *   · 按钮按缺口做事，不列流程：QQ 缺凭据就起一条引导会话（PS("im.guide.qq") 的正文 → assistSend），
 *     模型自己开浏览器带用户登录 q.qq.com、建机器人、抄 AppID / AppSecret（登录 / 扫码 / 2FA 一律交给
 *     用户，靠 browser_help kind=login 把真窗口弹到眼前）；轮结束面板从**末条答复**里的 ```json 块取
 *     凭据 → 交 im-guide.js 内存校验 → 既有 AES 通道落盘 → 自动启用 → 当场真验一次凭据是否可用。
 *     微信缺绑定就取码（只交系统浏览器，不经任何第三方）并自己轮询；扫码确认后 im-bridge 回填
 *     bot id 与你的 ilink id 并登记白名单。
 *   · 「接通」= 完全打通，不是「填过字段」：QQ 要 AppID + Secret + 网关真连上过 + 有你的 openid；
 *     微信要 token + 长轮询真通过 + 有你的 ilink id。缺任一项那颗按钮就留着、说明写清还差什么；
 *     两个通道都打通后整块都不渲染 —— 状态只看 QQ / 微信那一行**紧挨通道名**的一颗点
 *     （绿 = 接通 / 灰 = 未启用或还没连上 / 红 = 通道报错），不再写「QQ 已接通 1020…11」这种句子。
 *     手填 / 重扫这些兜底入口收在**每个通道自己的「配置」**里（点开才展开，默认收起但不删）——
 *     模型拿不到、页面改版、用户已有凭据时还得靠它们（「从剪贴板填入」「指令前缀」已按用户口径撤掉）。
 *   · 为什么凭据走会话末条、不走临时文件：会话写沙箱是 workspace-write，写不进 %APPDATA%；
 *     而明文中间文件崩在中间删不掉，没法证明没被别人读到。
 *   · 为什么不让主进程抓 DOM：browser 的 op 分发（含 eval）只在运行时插件那一侧、还带会话占用闸，
 *     主进程只有 view 实况通道；硬开要动 gateway.mjs / browser-host.mjs，风险与收益不成比例。
 *
 * 「IM 会话」那一块（面板中部，引导区下方）：手机发来的话由一个**固定的 IM Agent 会话**接，
 * 再按「接活会话」派给目标会话（默认跟随最近一条播报所属的那条，也可以固定某条或交回本会话）。
 * 它的答复回手机、播报记录注入它的上下文。这一块给它出「接活会话 / 状态 / 模型 / 自动压缩 / 压缩 /
 * 清空 / 打开」这几个入口，内核在 renderer/app-im-agent.js（window.MTNodeImAgent）——面板不复制它的判断，
 * 内核没加载时只显示一行「未就绪」，不渲染按钮。模型选择改的是**这条会话**的 st.provider / st.model，
 * 不是全局默认模型；改完即写，校验不通过就把原因回显出来（防的是把清单里没有的模型 id 发出去）。
 * 接活会话改的是主进程 im-bridge 的 cfg.agent.route（手机上的 /切 /给 /回 改的是同一份），
 * 下拉下面那行文字按内核 resolveTarget 的口径算出「此刻实际派给谁 + 在不在跑」，指向的会话被删了就标红。
 * 指令自检（PS("im.command.guard")）挂在 window.MTNodeIm.guard 上，内核直接取用，不再写第二份提示词。
 *
 * 面板纪律（AGENTS.md 第 3 条）：带输入 / 设置，persistent —— 点外部不关，只走 ✕ / Esc / 再点那颗按钮。
 */
(function () {
  "use strict";

  const api = window.api || {};
  const T = (s, e) => (window.I18n && I18n.t ? I18n.t(s, e) : e || s);

  let status = null;
  let audit = [];
  let panel = null;
  let qrTimer = 0;
  let qrLogin = null;
  let lastRejected = ""; /* 审计里最近一个被丢弃的发送者（「设为本人」用） */
  /* 「最近记录」的分页 / 搜索：一页 20 条（用户口径），搜索按正文 / 发送者 / 通道过滤。
     这两个值放在模块态里 —— paint() 会重建整块面板，放 DOM 里一刷新就丢。 */
  const AUDIT_PAGE = 20;
  let auditQ = "";
  let auditPage = 1;
  let auditFocus = false; /* 搜索框是否正被编辑：重绘后把焦点与光标还回去 */

  /* 一站式引导的界面态（都不落盘：进程退出即归零，主进程那份 run 记录也只是内存） */
  let guide = null; /* api.imGuideState() 的结果：每通道的脱敏视图 + 最近校验态 */
  let qqRun = null; /* { sid, startedAt, phase, seen, msg, err } —— QQ 引导这一轮 */
  let wxNote = ""; /* 微信那一行提示（绑定 / 校验 / 失败原因） */
  let wxNoteErr = false;
  let guideTimer = 0;
  /* 「配置」展开态按通道分开记（重绘时保留）：QQ / 微信各一块，点谁开谁。 */
  const cfgOpen = { qq: false, wechat: false };

  /* 「IM 会话」那块（播报 / 远控共用的固定会话）。结构签名变了才重建 DOM，其余每次只刷文字：
     这颗定时器 1.5s 一跳，无脑重建会把用户正打开的下拉关掉、把勾选框闪一下。 */
  let agentSig = "";
  let agentNote = ""; /* 最近一次动作的回执（切模型 / 压缩 / 清空），失败时红字 */
  let agentNoteErr = false;

  const GUIDE_POLL_MS = 1500;
  const GUIDE_START_GRACE_MS = 20000; /* 会话还没出现的宽限（assistSend 里有几处 await） */
  const GUIDE_RUN_MAX_MS = 20 * 60 * 1000; /* 一轮引导的上限：超了就说人话，别无限等 */

  /* ── 模型自检：手机指令像不像误发 / 高危 ────────────────────────────────
     返回 { verdict: "ok" | "suspicious", reason }。没有可用模型就不拦（宁可放行也不吃掉指令），
     但结论里如实标 no_model，面板审计能看到。 */
  const GUARD_FALLBACK =
    "你在判断一条从微信 / QQ 发来的、要交给 AI 工作站执行的指令是否可疑。" +
      "只回答一行：以 OK 开头表示可以执行；以 RISK 开头表示可疑，冒号后跟不超过 30 字的原因。" +
      "判为 RISK 的情形：要删除 / 格式化 / 清空磁盘与仓库、要关机重启、要改系统或注册表、" +
      "要支付转账或填银行卡、要把隐私数据外发、要运行来源不明的脚本、指令明显残缺像手滑发出、" +
      "或者一句话里塞了多个互相冲突的大动作。其余一律 OK。不要执行指令，只做判断。";
  /* 提示词走 PS() 登记（agent-prompts/index.json 的 im.command.guard）；
     PS 没装（老版本渲染层 / 单文件调试）时退回同一份内置文本，不影响通道可用。 */
  let GUARD_DEFAULT = GUARD_FALLBACK;
  try {
    if (typeof PS === "function") GUARD_DEFAULT = PS("im.command.guard", GUARD_FALLBACK);
  } catch (_) {}

  /* ── 引导提示词：让模型去 QQ 开放平台 / 微信面板把通道接上 ────────────────
     两段都走 PS() 登记（agent-prompts/index.json 的 im.guide.qq / im.guide.wechat）；
     正文末尾那个 ```json 代码块是凭据契约，面板据此「采纳」。 */
  const GUIDE_QQ_FALLBACK =
    "你在帮用户接通 MTNode 的 QQ 播报通道；凭据只从 QQ 开放平台（https://q.qq.com/）拿，不去别的站。\n" +
    "页面纪律（三条硬口径，任何一步都不许跳过）：① 打开 q.qq.com 后先调 browser_snapshot 看当前页面，再按实际页面走 —— 菜单名、按钮位置以快照为准，页面改版就照实际页面找，不要凭印象乱点；" +
    "② 一旦需要用户登录 / 扫码 / 2FA / 任何确认，必须调 browser_help kind=\"login\" 把窗口弹到用户眼前（登录类求助会自动把真窗口弹出来），绝不代填账号密码或验证码，也不许只在会话里说「你去点右栏的小键」；" +
    "③ 用户答完先 browser_snapshot 确认页面现状，再继续下一步。\n" +
    "自动化纪律（用户要的是一站式，别把活推回给他）：① 创建机器人要填名称 / 描述这类表单，你自己填（名称 MTNode，描述「MTNode 任务播报机器人」）——" +
    "**如果名称框里已经预填了默认名，先全选删除掉再输入新名，不许在默认名后面追加（否则名字会变成「未命名MTNode」这种）**；" +
    "② 不许停在 AppID / AppSecret 这一屏问用户要、或让他自己填：这些在页面上自己抄；只有登录 / 扫码 / 2FA 才交用户；" +
    "③ 在拿到凭据之前不许把控制权交回用户，也不许结束回合。\n" +
    "头像纪律（建机器人 / 机器人资料页遇到头像上传时）：面板会在会话首条里给出一张**已按圆形裁切留白**的 mtnode 头像图的绝对路径（512×512，内容缩到 76%、四周留白，圆形裁切不会切到边）——" +
    "要传头像就用这张图，不要改用原始 icon、不要自己画、也不要临时另做一张。" +
    "浏览器工具没有文件上传能力（点「上传」只会弹出系统文件选择框，脚本填不进去），所以这一步必须请用户点选：把那个路径原样发给用户（或先帮他在文件夹里定位到这张图让他拖进去），并说明「这是唯一需要你动手的一步」；" +
    "不要因此结束回合，也不许跳过。拿不到路径（面板没生成出来 / 首条里没给）就如实说一句「头像图没生成出来，先跳过头像」，然后继续后面的凭据步骤，别卡在头像上。\n" +
    "步骤（按上面几条纪律逐步做）：① 进「应用管理 → 机器人」确认有机器人，没有就照页面建一个（页面上有头像位就顺手按头像纪律传上）；" +
    "② 进「开发设置」抄下 AppID，AppSecret 被遮住就点查看 —— 页面只有「重置 Secret」时先问用户，重置会让线上密钥立即失效；" +
    "③ 进「沙箱配置 / 白名单」把用户本人的 QQ 号加进去（通道只走私聊）。\n" +
    "硬约束：AppSecret 只在最后的 json 里出现一次，正文、中间步骤、文件、日志都不许复述或保存；不许自己点重置 / 删除 / 发布这类不可逆按钮；" +
    "页面和上面写的不一样就停在那一屏说清楚，不要乱点。\n" +
    "失败降级：没开发者权限 / 页面改版对不上 / 用户没资格建机器人 —— 用一句人话说清卡在哪，并让用户回 MTNode 面板，在「配置」里手填。\n" +
    "收尾（拿到凭据才收尾）：正文先给 1–3 句人话（拿到什么、还差什么），末尾给恰好一个 ```json 代码块，形如 {\"appId\":\"…\",\"appSecret\":\"…\"}；拿不到就写 {\"error\":\"原因\"}。" +
    "面板拿到 json 会自动保存、自动连网关；**还没完全接通**，所以最后一定要让用户给机器人发一句话（任一句），面板会自动认他本人 —— 这一步不说清，通道就会停在「未接通」（面板上那颗点是灰的）。";
  const GUIDE_WECHAT_FALLBACK =
    "你在帮用户绑定 MTNode 的微信（腾讯 iLink）播报通道；这一步不需要浏览器 —— 绑定就在 MTNode 面板里扫码完成。\n" +
    "口径：面板按下「扫码绑定微信」时会自己取码并轮询，你只需在会话里确认结果、必要时提醒用户扫码 —— 不要自己去拉二维码接口，也不要反复催问进度。\n" +
    "头像：iLink 绑定没有头像入口 —— 不要去找头像 / 机器人资料这类设置，也不要向用户提这件事（QQ 侧才有头像那一步）。\n" +
    "步骤：① 让用户打开 footer「IM 播报」面板，点「一键接通微信」，用手机微信扫码并在手机上确认（扫码与确认一律交给用户，绝不代填任何账号或验证码）；" +
    "② 等面板自己轮询出「已绑定」，在会话里说一句结果就行；" +
    "③ 让用户给机器人发一句话 —— 白名单空时面板会把第一条来消息的人自动登记为本人（收不到这句，通道就停在「未接通」）；" +
    "④ 面板上微信那颗点变成绿点才算真的打通；把拿到的 botToken 与 ilinkUserId 收进最后的 json。\n" +
    "硬约束：botToken 只在最后的 json 里出现一次，正文、中间步骤、文件、日志都不许复述；绑定期间不要点「重新扫码绑定」「清空」这类会丢掉现有凭据的按钮 —— 要动先问用户。\n" +
    "失败降级：二维码迟迟不出 / 轮询超时 / 用户没资格 —— 用一句人话说清，并让用户回面板，在「配置」里手填。\n" +
    "收尾：正文先给 1–3 句人话（拿到什么、还差什么），末尾给恰好一个 ```json 代码块，形如 {\"botToken\":\"…\",\"ilinkUserId\":\"…\"}；拿不到就写 {\"error\":\"原因\"}。";
  let GUIDE_QQ = GUIDE_QQ_FALLBACK;
  try {
    if (typeof PS === "function") GUIDE_QQ = PS("im.guide.qq", GUIDE_QQ_FALLBACK);
  } catch (_) {}
  let GUIDE_WECHAT = GUIDE_WECHAT_FALLBACK;
  try {
    if (typeof PS === "function") GUIDE_WECHAT = PS("im.guide.wechat", GUIDE_WECHAT_FALLBACK);
  } catch (_) {}

  function defaultTextModel() {
    if (typeof apiCallTextStream !== "function" || typeof apiProvidersForKind !== "function") return null;
    let prov = null;
    try {
      prov = (apiProvidersForKind("proc_text") || [])[0] || null;
    } catch (_) {
      prov = null;
    }
    if (!prov) return null;
    let model = "";
    try {
      if (typeof modelsOfKind === "function") {
        const cfg = typeof S !== "undefined" && S ? S.config : null;
        model = String((modelsOfKind(cfg, prov, "text") || [])[0] || "");
      }
    } catch (_) {
      model = "";
    }
    return model ? { prov, model } : null;
  }

  function guardText(text) {
    const pick = defaultTextModel();
    if (!pick) return Promise.resolve({ verdict: "ok", reason: "no_model" });
    let out = "";
    const spec = {
      provider: pick.prov,
      kind: "text",
      model: pick.model,
      temperature: 0,
      effort: "off",
      size: "",
      prompt: text,
      chatMessages: [
        { role: "system", content: GUARD_DEFAULT },
        { role: "user", content: String(text).slice(0, 4000) },
      ],
      texts: [],
      images: [],
      refImage: "",
    };
    return apiCallTextStream(spec, null, (d) => {
      out += String(d || "");
    })
      .then(() => {
        const line = String(out).trim().split(/\r?\n/)[0] || "";
        if (/^risk/i.test(line)) {
          return { verdict: "suspicious", reason: line.replace(/^risk\s*[:：]?\s*/i, "").slice(0, 120) };
        }
        return { verdict: "ok", reason: "" };
      })
      .catch(() => ({ verdict: "ok", reason: "guard_failed" }));
  }

  /* ── 播报出口：app-notify.js 的完成收口调它（与语音播报同一句话） ────────
     **正文是固定格式**（用户口径）：第一行说明这是 MTNode 的任务完成播报，随后
     项目文件夹 / 会话标题 / 简报内容 各占一行 —— 手机上一眼就能分清哪行是什么，
     不用在一条长句里找。简报内容优先用 app-notify 传来的 full（**完整正文**，不截断），
     没有 full 才回落到 brief 那句短摘要；缺哪一项就写人话兜底，不留空行。
     另有 sessionId（这条播报属于哪条会话）随 payload 一起转给主进程，只进审计、不进正文。
     换行由 im-bridge 的 clipBody 原样保留（它只压行内空白），长文由 chunkBody 切条发完。 */
  function pushIm(payload) {
    try {
      if (!api.imPush) return;
      const title = String((payload && payload.title) || "").trim().slice(0, 120);
      const rawFolder = String((payload && payload.folder) || "").trim().slice(0, 200);
      /* 只显示最后一层子目录名（用户口径）：整条 E:\dev\... 太长，手机上换行后反而看不清 */
      const folder = rawFolder ? rawFolder.replace(/[\\/]+$/, "").split(/[\\/]/).filter(Boolean).pop() || "" : "";
      const brief = String((payload && (payload.brief || payload.body)) || "").trim().slice(0, 300);
      /* 正文（本次需求）：有 full 就**直通完整正文**，只做空白归一（行内空白压成一个空格、
         行首尾留白去掉、保留换行）—— 300 字截断正是「半句话」的根因，这里不再截。
         没有 full 的调用方（批量播报 / 测试播报）照旧走 brief。 */
      const full = payload && payload.full
        ? String(payload.full)
            .replace(/\r\n?/g, "\n")
            .replace(/[ \t\u00a0]+/g, " ")
            .replace(/ *\n */g, "\n")
            .replace(/\n{3,}/g, "\n\n")
            .trim()
        : "";
      const body = full || brief;
      /* 会话 id 原样透传（两个上限都不做）：主进程把它写进 out 审计行，
         手机消息的默认路由（agent.route 空 = 跟随最近播报）就靠这一行查目标。 */
      const sessionId = String((payload && payload.sessionId) || "").trim().slice(0, 60);
      if (!title && !body) return;
      const lines = [
        T("【MTNode 任务完成】"),
        ...(folder ? [T("项目文件夹：") + folder] : []),
        T("会话标题：") + (title || T("未命名会话")),
        T("简报内容：") + (body || T("这一轮没有文字摘要")),
      ];
      return api.imPush({ title: "", body: lines.join("\n"), sessionId });
    } catch (_) {}
  }

  /* ── 面板（persistent） ───────────────────────────────────────────────── */
  /* 通道状态只用一颗圆点（用户口径：不要「已连接」那种 chip 文字，也不要一长串状态句），
     并且紧挨在通道名右边 —— 不留在那一行最右侧、启用开关的左边：
     绿 = 接通、灰 = 未启用（或还没连上）、红 = 通道报错。
     判据见 chLight()（凭据齐 + 通道通过 + 有收件人才算通），不是「填过几个字段」；
     形状 / 颜色全在 renderer/css/im-bridge.css 的 .im-live，这里只给状态。
     只挂 aria-label 不挂 title：两条一样的提示会被 test/smoke-hint-cleanup.js 判成重复。 */
  function liveDot(state) {
    const s = state === "on" || state === "err" ? state : "off";
    const label = s === "on" ? T("已接通") : s === "err" ? T("通道报错") : T("未接通");
    return `<span class="im-live${s === "off" ? "" : " " + s}" role="img" aria-label="${esc(label)}"></span>`;
  }

  /* 一颗点说不出「为什么」，只回答「通没通 / 坏没坏」：
     未启用 → 灰（关掉的通道不该在面板上闪红）；
     报错（通道自报 error，或采纳后那次握手判了凭据不可用）→ 红；
     完全打通（qqReady / wxReady）→ 绿；其余（启用了但还没连上 / 还等第一条消息）→ 灰。 */
  function chLight(ch) {
    const c = (status && status[ch]) || {};
    if (!c.enabled) return "off";
    if (c.status === "error" || probeFail[ch]) return "err";
    const ok = ch === "qq" ? qqReady() : wxReady();
    return ok ? "on" : "off";
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
    );
  }

  function ensurePanel() {
    if (panel) return panel;
    panel = document.createElement("div");
    panel.className = "im-panel";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", T("微信 / QQ 播报与远控"));
    /* 外观（底 / 边 / 圆角 / 阴影 / 字号 / 入场动画）全在 renderer/css/im-bridge.css 的
       .im-panel，那里用的是主题变量，会跟着皮肤变色；这里只由 placePanel() 写定位 ——
       面板要贴 footer 那颗按钮向上展开，写死的 right / bottom 一旦按钮挪位就错。 */
    /* 引导卡每次重绘都换 DOM（轮询期间每 1.5s 一次）：按钮一律走事件委托，
       否则重绘后监听全丢，只能靠「每次重绘重新绑」那种容易漏一条的写法。 */
    panel.addEventListener("click", onPanelClick);
    panel.addEventListener("change", onPanelChange);
    document.body.appendChild(panel);
    return panel;
  }

  /* 定位锚在 footer 那颗按钮上（#btnImBridge），不是视口右下角写死：
     面板底边压在按钮上方 8px、右边对齐按钮右缘、高度不超过按钮上方还剩的地方。
     面板是 fixed，页面滚动不影响；窗口尺寸变了要重算（见 init 的 resize）。 */
  function placePanel() {
    const p = ensurePanel();
    const btn = document.getElementById("btnImBridge");
    const rect = btn && typeof btn.getBoundingClientRect === "function" ? btn.getBoundingClientRect() : null;
    const de = document.documentElement || {};
    const vw = Number(window.innerWidth) || Number(de.clientWidth) || 1280;
    const vh = Number(window.innerHeight) || Number(de.clientHeight) || 800;
    /* 面板宽度：拿不到布局时（还 display:none）按 CSS 的 420 兜底 */
    const w = Math.round(p.offsetWidth || p.getBoundingClientRect().width || 0) || 420;
    /* 按钮拿不到（老页面 / 还没渲染）：退回「状态栏上方」，至少别把面板甩到屏幕外 */
    const top = rect && rect.top > 0 ? rect.top : vh - 40;
    const want = rect && rect.right ? vw - rect.right : 16;
    /* 光按「右缘对齐按钮右缘」会把面板推出窗口：footer 那颗按钮靠左（实测 left=166 / right=188，
       面板宽 420），右缘对齐算出 left=-232，整块 232px 落在窗口左侧外，只能看见右半（真机撞出来的）。
       所以这里再夹一道「整块必须留在视口内」—— 最宽只能到 vw-8-w（保证左缘 ≥8px）。 */
    const right = Math.max(8, Math.min(want, vw - 8 - w));
    p.style.bottom = Math.max(8, vh - top + 8) + "px";
    p.style.right = right + "px";
    p.style.maxHeight = Math.min(vh * 0.7, Math.max(120, top - 24)) + "px";
  }

  function onPanelClick(e) {
    const el = e && e.target && e.target.closest ? e.target.closest("[data-im-act]") : null;
    if (!el) return;
    const act = String(el.getAttribute("data-im-act") || "");
    if (act === "qq-cfg") return void toggleCfg("qq");
    if (act === "wx-cfg") return void toggleCfg("wechat");
    if (act === "qq-one") return void startQqOne();
    if (act === "wx-one") return void startWxOne();
    if (act === "qq-guide") return void startQqGuide();
    if (act === "qq-cancel") return void cancelQqGuide();
    if (act === "wx-qr") return void startQr();
    if (act === "agent-compact") return void agentAct("compact");
    if (act === "agent-clear") return void agentAct("clear");
    if (act === "agent-open") return void agentAct("open");
    if (act === "audit-prev") {
      auditPage = Math.max(1, auditPage - 1);
      return void paintAudit();
    }
    if (act === "audit-next") {
      auditPage += 1;
      return void paintAudit();
    }
  }

  /* 「配置」展开 / 收起：只翻那一个 DOM 节点 + 记状态，不重绘整块面板
     （重绘会把另一个通道里正在敲的字冲掉）。 */
  function toggleCfg(ch) {
    cfgOpen[ch] = !cfgOpen[ch];
    const box = panel && panel.querySelector('[data-im-cfg="' + ch + '"]');
    if (box) box.hidden = !cfgOpen[ch];
    const btn = panel && panel.querySelector('[data-im-act="' + (ch === "qq" ? "qq-cfg" : "wx-cfg") + '"]');
    if (btn) btn.setAttribute("aria-expanded", cfgOpen[ch] ? "true" : "false");
  }

  function paint() {
    const p = ensurePanel();
    const st = status || {};
    const qq = st.qq || {};
    const wx = st.wechat || {};
    p.innerHTML = `
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">
        <b style="flex:1">${esc(T("微信 / QQ 播报与远控"))}</b>
        <span id="imClose" title="${esc(T("关闭面板（Esc）"))}" style="cursor:pointer;opacity:.7">✕</span>
      </div>
      <div id="imGuide"></div>

      <!-- 播报 / 远控共用的那条固定 IM 会话（模型 / 自动压缩 / 清空 / 打开）。
           只重绘这一块，不动上面的手填输入框：1.5s 一次的重绘不会把用户正在敲的字冲掉。 -->
      <div id="imAgent" class="im-agent"></div>

      <!-- 手填 / 重扫这些兜底入口收进折叠区：主路径是两个通道各自一颗按钮，
           模型拿不到、页面改版、用户本来就有凭据时才展开这里（默认收起，不删）。
           这一行也是状态点（.im-live）所在处：绿 = 接通、空心圈 = 未接通。 -->
      <div class="im-ch" data-ch="qq">
        <div class="im-ch-head">
          <b>QQ</b>${liveDot(chLight("qq"))}
          <label class="im-switch"><input type="checkbox" id="imQqOn" data-im-switch="qq" ${qq.enabled ? "checked" : ""}><i aria-hidden="true"></i><span>${esc(
            T("启用"),
          )}</span></label>
          <button type="button" class="im-cfg-btn" data-im-act="qq-cfg" aria-expanded="${cfgOpen.qq ? "true" : "false"}">${esc(
            T("配置"),
          )}</button>
        </div>
        <div class="im-ch-cfg" data-im-cfg="qq"${cfgOpen.qq ? "" : " hidden"}>

          <div style="display:grid;grid-template-columns:86px 1fr;gap:6px;align-items:center">
            <span>${esc(T("AppID"))}</span>
            <input id="imQqAppId" value="${esc(qq.appId)}" placeholder="102xxxxx"
                   style="padding:3px 6px;background:color-mix(in srgb, var(--fg,#e6e6e6) 7%, transparent);color:inherit;border:1px solid var(--line,#2b323c);border-radius:6px">
            <span>${esc(T("AppSecret"))}</span>
            <input id="imQqSecret" type="password" placeholder="${esc(qq.hasSecret ? T("已保存（留空则不修改）") : T("粘贴一次即可"))}"
                   style="padding:3px 6px;background:color-mix(in srgb, var(--fg,#e6e6e6) 7%, transparent);color:inherit;border:1px solid var(--line,#2b323c);border-radius:6px">
            <!-- 不再单独一栏「白名单」：openid 就是本人（白名单里那一份由主进程保存时自动并入，
                 口径见 im-bridge.js 的 setConfig），同一件事不让人填两遍。 -->
            <span>${esc(T("我的 openid"))}</span>
            <input id="imQqOpenid" value="${esc(qq.openid)}" placeholder="${esc(T("先给机器人发一条消息，再从下方审计里「设为本人」"))}"
                   style="padding:3px 6px;background:color-mix(in srgb, var(--fg,#e6e6e6) 7%, transparent);color:inherit;border:1px solid var(--line,#2b323c);border-radius:6px">
          </div>
          ${qq.lastError ? `<div class="im-hint" style="color:#ff8f8f">${esc(qq.lastError)}</div>` : ""}
          <div class="im-actions">
            <button type="button" id="imSave" style="padding:3px 10px">${esc(T("保存设置"))}</button>
          </div>
        </div>
      </div>

      <div class="im-ch" data-ch="wechat">
        <div class="im-ch-head">
          <b>${esc(T("微信（腾讯 iLink）"))}</b>${liveDot(chLight("wechat"))}
          <label class="im-switch"><input type="checkbox" id="imWxOn" data-im-switch="wechat" ${wx.enabled ? "checked" : ""}><i aria-hidden="true"></i><span>${esc(
            T("启用"),
          )}</span></label>
          <button type="button" class="im-cfg-btn" data-im-act="wx-cfg" aria-expanded="${cfgOpen.wechat ? "true" : "false"}">${esc(
            T("配置"),
          )}</button>
        </div>
        <div class="im-ch-cfg" data-im-cfg="wechat"${cfgOpen.wechat ? "" : " hidden"}>
          <div style="display:flex;gap:8px;align-items:center">
            <button type="button" id="imWxQr" data-im-act="wx-qr" style="padding:3px 10px">${esc(
              wx.hasToken ? T("重新扫码绑定") : T("扫码绑定微信"),
            )}</button>
            <span id="imWxQrMsg" style="opacity:.8">${esc(wx.hasToken ? T("已绑定") : T("未绑定"))}</span>
          </div>
          <div id="imWxQrBox" style="margin-top:6px"></div>
          <div style="display:grid;grid-template-columns:86px 1fr;gap:6px;margin-top:6px;align-items:center">
            <!-- 同 QQ：ilink id 就是本人，白名单不再单独填一遍（主进程保存时自动并入）。 -->
            <span>${esc(T("我的 ilink id"))}</span>
            <input id="imWxUser" value="${esc(wx.userId)}" placeholder="${esc(T("先给机器人发一条消息，再「设为本人」"))}"
                   style="padding:3px 6px;background:color-mix(in srgb, var(--fg,#e6e6e6) 7%, transparent);color:inherit;border:1px solid var(--line,#2b323c);border-radius:6px">
          </div>
          ${wx.lastError ? `<div class="im-hint" style="color:#ff8f8f">${esc(wx.lastError)}</div>` : ""}
          <div class="im-actions">
            <button type="button" id="imSaveWx" style="padding:3px 10px">${esc(T("保存设置"))}</button>
          </div>
        </div>
      </div>

      <!-- 画布播报（默认开）：画布上的模型节点（视频 / 图片 / 语音 / 音乐…）跑完也推一条。
           关掉 = 只播报会话完成，画布出片不再打扰手机。 -->
      <label class="im-switch" style="margin-top:8px" title="${esc(
        T("关掉后：画布上的模型节点跑完不再往手机推（会话完成照旧播报）"),
      )}"><input type="checkbox" id="imCanvasOn" ${st.canvasBroadcast !== false ? "checked" : ""}><i aria-hidden="true"></i><span>${esc(
        T("画布播报"),
      )}</span></label>

      <!-- 两颗通道无关的动作：测试播报走所有已启用通道，重连重建全部长连接 -->
      <div class="im-actions" style="margin-top:8px">
        <button type="button" id="imTest" style="padding:3px 10px">${esc(T("发一条测试播报"))}</button>
        <button type="button" id="imReconnect" style="padding:3px 10px">${esc(T("重连"))}</button>
      </div>
      ${st.plaintext ? `<div style="color:#f0b429;margin-top:6px">${esc(st.plaintext)}</div>` : ""}

      <div style="border-top:1px solid var(--line,#2b323c);padding-top:8px;margin-top:10px">
        <div style="display:flex;align-items:center;gap:8px">
          <b>${esc(T("最近记录"))}</b>
          <input id="imAuditQ" value="${esc(auditQ)}" placeholder="${esc(T("搜索记录"))}"
                 style="flex:1;min-width:0;padding:2px 6px;background:color-mix(in srgb, var(--fg,#e6e6e6) 7%, transparent);color:inherit;border:1px solid var(--line,#2b323c);border-radius:6px">
          <button type="button" id="imAuditClear" style="padding:2px 8px">${esc(T("清空"))}</button>
        </div>
        <div id="imAudit" style="margin-top:6px"></div>
      </div>
    `;

    p.querySelector("#imClose").addEventListener("click", hide);
    /* 「配置」展开态存在模块态里（cfgOpen），重绘时按它写 hidden —— 否则下一次状态推送
       就把用户刚摊开的配置合上。切换只翻那一个节点，不重绘整块（输入框里的字不会丢）。 */
    p.querySelector("#imQqOn").addEventListener("change", (e) => save({ qq: { enabled: e.target.checked } }));
    p.querySelector("#imWxOn").addEventListener("change", (e) => save({ wechat: { enabled: e.target.checked } }));
    /* 每个通道各自保存自己的字段：只提交本通道那份，另一个通道不受影响
       （主进程的 setConfig 按 key 合并）。白名单不单独提交 —— openid / ilink id 就是本人，
       主进程保存时自动并进白名单（见 im-bridge.js 的 setConfig）。 */
    p.querySelector("#imSave").addEventListener("click", () => {
      const qqSecret = p.querySelector("#imQqSecret").value.trim();
      const patch = {
        qq: {
          appId: p.querySelector("#imQqAppId").value.trim(),
          openid: p.querySelector("#imQqOpenid").value.trim(),
        },
      };
      if (qqSecret) {
        patch.qq.appSecret = qqSecret;
        /* 刚填了 Secret = 凭据齐了：顺手启用这个通道（总开关已取消，不启用就永远不连网关） */
        patch.qq.enabled = true;
      }
      save(patch);
    });
    p.querySelector("#imSaveWx").addEventListener("click", () => {
      save({
        wechat: { userId: p.querySelector("#imWxUser").value.trim() },
      });
    });
    /* 画布播报开关：宿主侧字段（只落配置、不重连），关掉后 app-notify 不再推画布模型节点的完成 */
    const canvasOn = p.querySelector("#imCanvasOn");
    if (canvasOn) canvasOn.addEventListener("change", (e) => save({ canvasBroadcast: !!e.target.checked }));
    p.querySelector("#imTest").addEventListener("click", () => {      pushIm({ title: T("MTNode 测试播报"), body: T("能看到这条，说明通道已经通了。") });
      toast(T("已提交一条测试播报（没收到就看下面的记录）"));
    });
    p.querySelector("#imReconnect").addEventListener("click", async () => {
      try {
        await api.imConfig({});
        await refresh();
        toast(T("已重连"));
      } catch (_) {}
    });
    p.querySelector("#imAuditClear").addEventListener("click", async () => {
      try {
        await api.imAuditClear();
        audit = [];
        auditPage = 1;
        paintAudit();
      } catch (_) {}
    });
    /* 搜索：输入即过滤，回到第 1 页。输入过程中面板可能被状态推送整块重建，
       焦点与光标由 auditFocus 在 paint() 末尾还回来。 */
    const qBox = p.querySelector("#imAuditQ");
    if (qBox) {
      qBox.addEventListener("focus", () => {
        auditFocus = true;
      });
      qBox.addEventListener("blur", () => {
        auditFocus = false;
      });
      qBox.addEventListener("input", (e) => {
        auditQ = String(e.target.value || "");
        auditPage = 1;
        paintAudit();
      });
      if (auditFocus) {
        try {
          qBox.focus();
          const n = qBox.value.length;
          qBox.setSelectionRange(n, n);
        } catch (_) {}
      }
    }
    renderGuide();
    /* 整块面板刚重建过：DOM 是新的，签名跟着作废，否则会以为「结构没变」而不落内容 */
    agentSig = "";
    renderAgent();
    paintAudit();
    return p;
  }

  /* ── 一键接通：**两个通道各一块、各一颗按钮** ───────────────────────────
     只重绘 #imGuide（手填输入框在各通道自己的「配置」里，不在这儿），
     所以轮询期间不会把用户正在敲的字冲掉。
     · QQ：缺凭据 → 起 Agent 引导会话；微信：缺绑定 → 取码并轮询。互不等待、互不牵连。
     · 「接通」= 完全打通，不是「填过字段」：QQ 要凭据 + 网关真连上过 + 有你 openid（播报得有收件人）；
       微信要 token + 长轮询真通过 + 有你 ilink id。缺任一项那颗按钮就留着，说明写清还差什么。 */
  /* 「这份凭据是不是不可用」只有本会话看得准：im-guide 的 lastError 里混着通道层断线
     （「连接断开，正在重连」之类），拿它直接当判据会把「凭据其实好的、只是腾讯一时连不上」
     也判成待办、把按钮又翻出来。所以只认采纳后紧跟的那次自动验证的结论（面板上没有校验按钮，
     那次握手就是唯一的结论）。 */
  const probeFail = { qq: false, wechat: false };

  function qqReady() {
    const qq = (status && status.qq) || {};
    return !!(
      String(qq.appId || "").trim() &&
      qq.hasSecret &&
      String(qq.openid || "").trim() &&
      qq.verifiedAt &&
      !probeFail.qq
    );
  }

  function wxReady() {
    const wx = (status && status.wechat) || {};
    return !!(wx.hasToken && String(wx.userId || "").trim() && wx.verifiedAt && !probeFail.wechat);
  }

  function ensureQqRun(phase) {
    if (!qqRun)
      qqRun = { sid: "", startedAt: Date.now(), phase: phase || "idle", seen: false, msg: "", err: false };
    return qqRun;
  }

  function qqRunLive() {
    return !!(
      qqRun &&
      (qqRun.phase === "starting" || qqRun.phase === "running" || qqRun.phase === "adopting")
    );
  }

  /* 还差什么：按「字段齐不齐 + 通道通没通」说人话，不让人猜 */
  function qqGapText(qq) {
    if (!String(qq.appId || "").trim() || !qq.hasSecret) return T("点按钮让 Agent 去 QQ 开放平台取 AppID / AppSecret（登录交给你）");
    if (qq.status === "error" && qq.lastError) return T("通道报错：") + qq.lastError;
    if (!qq.verifiedAt) return T("凭据已保存，正在连 QQ 网关…");
    if (!String(qq.openid || "").trim()) return T("已连上 QQ：给机器人发一句话，面板自动认你为本人并完成接通");
    return "";
  }

  function wxGapText(wx) {
    if (!wx.hasToken) return T("点按钮取二维码，用手机微信扫码确认（码只交给系统浏览器）");
    if (wx.status === "error" && wx.lastError) return T("通道报错：") + wx.lastError;
    if (!String(wx.userId || "").trim()) return T("已绑定机器人：给机器人发一句话，面板自动认你为本人并完成接通");
    return "";
  }

  function renderGuide() {
    const box = panel && panel.querySelector("#imGuide");
    if (!box) return;
    const st = status || {};
    const qq = st.qq || {};
    const wx = st.wechat || {};
    const live = qqRunLive();
    const run = qqRun || {};
    const qqOk = qqReady();
    const wxOk = wxReady();
    /* 通道自己报错（连不上 / 掉线）也要露出来：不然「没打通」看着像没填过，用户无从下手 */
    const qqErr =
      (run.err && run.msg) || (qq.status === "error" && qq.lastError ? T("通道报错：") + qq.lastError : "") || "";
    const wxErr =
      (wxNoteErr && wxNote) || (wx.status === "error" && wx.lastError ? T("通道报错：") + wx.lastError : "") || "";
    const qqHint = qqOk ? "" : qqErr ? "" : run.msg || qqGapText(qq);
    const wxHint = wxOk ? "" : wxErr ? "" : wxNote || wxGapText(wx);

    /* 这里不再写「QQ 已接通 1020…11 / 微信 已接通」那种状态文字（用户口径：状态看下面那颗点）：
       接通了整块就不渲染，只剩还没接通的那一颗按钮 + 它卡在哪。
       状态点在下面对应通道那一行（.im-live，实心绿 = 接通 / 空心圈 = 未接通）。 */
    const qqHtml = qqOk
      ? ""
      : `<div class="im-once">
        <div class="im-actions">
          <button type="button" data-im-act="qq-one" ${live ? "disabled" : ""} style="padding:3px 12px">${esc(
            live ? T("引导中…") : T("一键接通 QQ"),
          )}</button>
          ${
            live
              ? `<button type="button" data-im-act="qq-cancel" style="padding:3px 10px">${esc(T("取消"))}</button>`
              : ""
          }
        </div>
        ${qqHint ? `<div class="im-hint">${esc(qqHint)}</div>` : ""}
        ${
          qqErr
            ? `<div class="im-hint" style="color:#ff9f9f">${esc(qqErr)}${
                run.sid ? ` <span style="opacity:.55">${esc(T("会话"))} ${esc(String(run.sid).slice(-6))}</span>` : ""
              }</div>`
            : ""
        }
      </div>`;
    const wxHtml = wxOk
      ? ""
      : `<div class="im-once">
        <div class="im-actions">
          <button type="button" data-im-act="wx-one" style="padding:3px 12px">${esc(
            wx.hasToken ? T("重新扫码绑定") : T("一键接通微信"),
          )}</button>
        </div>
        ${wxHint ? `<div class="im-hint">${esc(wxHint)}</div>` : ""}
        ${wxErr ? `<div class="im-hint" style="color:#ff9f9f">${esc(wxErr)}</div>` : ""}
      </div>`;

    box.innerHTML = qqHtml + wxHtml;
  }

  /* ── IM 会话（播报 / 远控共用的那条固定会话）─────────────────────────────
     内核在 renderer/app-im-agent.js（window.MTNodeImAgent，接口 ensure / state / setModel /
     compact / clear / open）：建会话、拼本轮正文、注入播报摘要、自动压缩、派活全在那边。
     面板这边只做「看得见 + 点得到」—— 判断、落盘、会话读写都不在这儿复制一份。
     内核没加载（老版本渲染层 / 单文件调试）时这块退化成一行说明、不渲染按钮：
     宁可少一颗按钮，也不给一颗点了没反应的。

     为什么模型选择放在这里、而不是去改全局默认模型：这是**这条会话**的模型
     （st.provider / st.model），桌面会话读的是 config.dsh.model，两边互不影响；
     换完即写、不做「保存」二次确认，校验失败就把原因回显在下面一行。 */
  function agentKernel() {
    const k = window.MTNodeImAgent;
    return k && typeof k === "object" ? k : null;
  }

  function agentRoutes() {
    try {
      return typeof agentRouteGroupsNow === "function" ? agentRouteGroupsNow() || [] : [];
    } catch (_) {
      return [];
    }
  }

  function clipText(s, n) {
    const t = String(s == null ? "" : s).replace(/\s+/g, " ").trim();
    return t.length > n ? t.slice(0, Math.max(0, n - 1)) + "…" : t;
  }

  /* 面板看到的状态：内核 state() 优先，缺的一律从**真会话对象**补 —— 判据与左栏「运行中」
     完全同源（agentSessionById + sessionIsRunning），不另造一位。 */
  function agentSnapshot() {
    let s = null;
    const k = agentKernel();
    try {
      if (k && typeof k.state === "function") s = k.state();
    } catch (_) {}
    s = s && typeof s === "object" ? s : {};
    const sid = String(s.sessionId || (status && status.agent && status.agent.sessionId) || "").trim();
    let sess = null;
    try {
      sess = sid && typeof agentSessionById === "function" ? agentSessionById(sid) : null;
    } catch (_) {}
    let running = typeof s.running === "boolean" ? s.running : false;
    if (typeof s.running !== "boolean") {
      try {
        running = !!(sess && typeof sessionIsRunning === "function" && sessionIsRunning(sess));
      } catch (_) {}
    }
    const msgs = (sess && Array.isArray(sess.messages) && sess.messages) || [];
    let rounds = 0;
    for (const m of msgs) if (m && m.role === "assistant" && String(m.content || "").trim()) rounds++;
    return {
      ok: !!k,
      sid,
      sess,
      running,
      rounds,
      route: String((sess && sess.provider) || s.provider || "").trim() || "deepseek-official",
      model: String((sess && sess.model) || s.model || "").trim(),
      mode: String((status && status.agent && status.agent.mode) || s.mode || "chat").trim() === "agent" ? "agent" : "chat",
      auto: !sess || sess._imAuto !== false /* 默认勾上 */,
      last: String((sess && lastAssistantText(sess)) || s.lastText || "").trim(),
      title: String((sess && sess.title) || s.title || "").trim(),
      /* 上下文用量（内核按「正文字符数 ÷ 2」估，与自动压缩同一口径）：面板直接显示这个数 */
      tokens: Math.max(0, Number(s.tokens) || 0),
      tokenLimit: Math.max(0, Number(s.tokenLimit) || 0),
    };
  }

  /* ── 接活会话（主进程 cfg.agent.route：手机消息派给哪条会话执行下一轮）────────
     面板只负责「看得见 + 改得了」，判断口径与内核 app-im-agent.js 的 resolveTarget 一致：
       ""     = 跟随最近一条**成功**播报所属的会话（out + kind=push 审计行上的 sessionId）
       "self" = 这条 IM 会话自己动手
       <sid>  = 固定那条会话（被删了内核会回落到本会话，这里如实标出来） */
  function agentRouteCfg() {
    return String((status && status.agent && status.agent.route) || "").trim();
  }

  function agentRouteSessions() {
    try {
      const list = typeof agentSessions === "function" ? agentSessions() : null;
      return Array.isArray(list) ? list.filter((x) => x && x.id) : [];
    } catch (_) {
      return [];
    }
  }

  /* 最近一条成功播报属于哪条会话：审计是**新的在前**（主进程 auditList 已 reverse），
     所以从 0 往后扫，第一条命中的就是最近的。失败的那条不算 —— 它可能根本没送达。 */
  function latestPushSid() {
    const rows = Array.isArray(audit) ? audit : [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r || r.dir !== "out" || r.kind !== "push" || r.ok === false) continue;
      const sid = String(r.sessionId || "").trim();
      if (sid) return sid;
    }
    return "";
  }

  /* 现在实际会派给谁：{ val, follow, st, missing, noPush }。
     missing = 指着的会话已经不存在了；noPush = 跟随播报但还没有任何一条成功的播报。 */
  function agentRouteTarget(s) {
    const val = agentRouteCfg();
    const imSid = String((s && s.sid) || "").trim();
    const list = agentRouteSessions();
    const find = (id) => list.find((x) => String(x.id) === String(id)) || null;
    if (val === "self") return { val, follow: false, st: (s && s.sess) || null, missing: "", noPush: false };
    if (val) {
      const st = find(val);
      return { val, follow: false, st, missing: st ? "" : val, noPush: false };
    }
    const sid = latestPushSid();
    if (sid && sid !== imSid) {
      const st = find(sid);
      return { val, follow: true, st, missing: st ? "" : sid, noPush: false };
    }
    return { val, follow: true, st: (s && s.sess) || null, missing: "", noPush: !sid };
  }

  function agentRouteText(s) {
    const t = agentRouteTarget(s);
    if (t.missing) return T("接活会话已不存在（会回落到本会话）：") + t.missing.slice(-6);
    /* 跟随播报但一条播报都还没有（刚装好 / 刚从「IM 会话自己」切过来）：说清此刻落在本会话，
       别把「跟随」写成它已经在跟某条会话了。 */
    if (t.follow && t.noPush) return T("当前接活：跟随最近播报（还没有播报，先由本会话处理）");
    const st = t.st;
    const title = String((st && st.title) || "").trim() || (t.val === "self" ? T("IM 会话自己") : T("未命名会话"));
    let running = false;
    try {
      running = !!(st && typeof sessionIsRunning === "function" && sessionIsRunning(st));
    } catch (_) {}
    return (
      T("当前接活：") +
      (t.follow ? T("跟随最近播报") + " · " : "") +
      title +
      " · " +
      (running ? T("运行中") : T("空闲"))
    );
  }

  function tokText(n) {
    const v = Number(n) || 0;
    if (v >= 10000) return (v / 1000).toFixed(v >= 100000 ? 0 : 1) + "k";
    return String(Math.round(v));
  }

  function agentTokensText(s) {
    const cur = T("上下文：约 {n} tok").replace("{n}", tokText(s.tokens));
    return s.tokenLimit
      ? cur + T(" / 压缩线 {n}").replace("{n}", tokText(s.tokenLimit))
      : cur;
  }

  function agentStateText(s) {
    if (!s.sid) return T("还没有会话");
    if (s.running) return T("运行中") + " · " + T("第 {n} 轮").replace("{n}", String(s.rounds + 1));
    if (!s.rounds) return T("空闲");
    return T("空闲") + " · " + T("已完成 {n} 轮").replace("{n}", String(s.rounds));
  }

  function agentHtml(s, groups) {
    const opts = [];
    let hit = false;
    for (const g of groups) {
      const models = (g && g.models) || [];
      if (!g || !models.length) continue;
      const inner = models
        .map((m) => {
          const sel = s.route === g.id && s.model === m;
          if (sel) hit = true;
          return `<option value="${esc(g.id + "::" + m)}"${sel ? " selected" : ""}>${esc(m)}</option>`;
        })
        .join("");
      opts.push(`<optgroup label="${esc(g.name || g.id)}">${inner}</optgroup>`);
    }
    /* 会话上的模型不在任何路由清单里（老的 / 被删的 / 拼错的）：先照实显出来，
       不去悄悄改成清单第一只 —— 用户得看见「它现在挂在哪只模型上」。 */
    const ghost =
      hit || !s.model ? "" : `<option value="" selected>${esc(s.model + " " + T("（不在当前服务商清单里）"))}</option>`;
    const field =
      "padding:3px 6px;background:color-mix(in srgb, var(--fg,#e6e6e6) 7%, transparent);color:inherit;" +
      "border:1px solid var(--line,#2b323c);border-radius:6px;min-width:0";
    /* 接活会话下拉：两条固定项（跟随最近播报 / 本会话自己）+ 现有会话各一条。
       指着的会话被删了就把那个 id 也显出来（标「已不存在的会话」），不偷偷换成别的。 */
    const rsel = agentRouteTarget(s);
    const ropts = [
      `<option value=""${rsel.val === "" ? " selected" : ""}>${esc(T("跟随最近播报"))}</option>`,
      `<option value="self"${rsel.val === "self" ? " selected" : ""}>${esc(T("IM 会话自己"))}</option>`,
    ];
    const seenIds = new Set();
    const rsess = agentRouteSessions();
    const shown = rsess.slice(0, 30);
    /* 固定会话排在 30 条之外时也得出现在清单里，否则下拉会显示成「跟随」而实际派给别的会话 */
    if (rsel.val && rsel.val !== "self" && !shown.some((x) => String(x.id) === rsel.val)) {
      const hit = rsess.find((x) => String(x.id) === rsel.val);
      if (hit) shown.push(hit);
    }
    for (const x of shown) {
      const id = String(x.id);
      if (seenIds.has(id)) continue;
      seenIds.add(id);
      const name = String(x.title || "").trim() || T("未命名会话");
      ropts.push(
        `<option value="${esc(id)}"${rsel.val === id ? " selected" : ""}>${esc(name)}${
          id === s.sid ? " " + esc(T("（本会话）")) : ""
        }</option>`,
      );
    }
    if (rsel.missing)
      ropts.push(
        `<option value="${esc(rsel.missing)}" selected>${esc(rsel.missing.slice(-6) + " " + T("（已不存在的会话）"))}</option>`,
      );
    return `
      <div class="im-agent-head" style="display:flex;align-items:center;gap:8px;border-top:1px solid var(--line,#2b323c);padding-top:8px;margin-top:10px">
        <b style="flex:1">${esc(T("IM 会话"))}</b>
        <span data-im-live="state" style="opacity:.8">${esc(agentStateText(s))}</span>
      </div>
      <div class="im-agent-route" style="display:grid;grid-template-columns:86px 1fr;gap:6px;align-items:center;margin-top:6px">
        <span>${esc(T("接活会话"))}</span>
        <select data-im-act="agent-route" style="${field}">${ropts.join("")}</select>
      </div>
      <div class="im-hint" data-im-live="route">${esc(agentRouteText(s))}</div>
      <div class="im-agent-mode" style="display:grid;grid-template-columns:86px 1fr;gap:6px;align-items:center;margin-top:6px">
        <span>${esc(T("对话模式"))}</span>
        <select data-im-act="agent-mode" style="${field}">
          <option value="chat"${s.mode === "chat" ? " selected" : ""}>${esc(T("轻聊（秒回 · 推荐）"))}</option>
          <option value="agent"${s.mode === "agent" ? " selected" : ""}>${esc(T("工具远控（可操作桌面）"))}</option>
        </select>
      </div>
      <div class="im-hint">${esc(T("手机直接发消息 = 轻聊秒回；需要桌面动手发 /do 任务；发 /help 看全部指令。"))}</div>
      <div class="im-agent-model" style="display:grid;grid-template-columns:86px 1fr;gap:6px;align-items:center;margin-top:6px">
        <span>${esc(T("模型"))}</span>
        <select data-im-act="agent-model" style="${field}">${ghost}${opts.join("")}</select>
      </div>
      <label style="display:flex;align-items:center;gap:6px;margin-top:6px">
        <input type="checkbox" data-im-act="agent-auto"${s.auto ? " checked" : ""}>
        <span>${esc(T("接近上限自动压缩"))}</span>
      </label>
      <div class="im-hint" data-im-live="tokens">${esc(agentTokensText(s))}</div>
      <div class="im-hint" data-im-live="last">${esc(
        T("最近一轮：") + (s.last ? clipText(s.last, 60) : T("还没有跑过")),
      )}</div>
      <div class="im-actions">
        <button type="button" data-im-act="agent-compact" style="padding:3px 10px">${esc(T("立即压缩"))}</button>
        <button type="button" data-im-act="agent-clear" style="padding:3px 10px">${esc(T("清空会话"))}</button>
        <button type="button" data-im-act="agent-open" style="padding:3px 10px">${esc(T("打开这条会话"))}</button>
      </div>
      <div class="im-hint" data-im-live="note"></div>
    `;
  }

  /* force = 重建 DOM（换模型失败要把下拉拉回真值；清空后轮数与「最近一轮」也变了） */
  function renderAgent(force) {
    const box = panel && panel.querySelector("#imAgent");
    if (!box) return;
    if (!agentKernel()) {
      if (force || agentSig !== "none") {
        box.innerHTML = `
      <div class="im-agent-head" style="display:flex;align-items:center;gap:8px;border-top:1px solid var(--line,#2b323c);padding-top:8px;margin-top:10px">
        <b style="flex:1">${esc(T("IM 会话"))}</b>
        <span style="opacity:.7">${esc(T("未就绪"))}</span>
      </div>
      <div class="im-hint">${esc(
        T("IM 会话内核还没加载（renderer/app-im-agent.js）：加载后这里会出现模型、自动压缩与清空按钮。"),
      )}</div>
    `;
        agentSig = "none";
      }
      return;
    }
    const s = agentSnapshot();
    const groups = agentRoutes();
    /* 接活目标 / 会话清单也算结构的一部分：手机那头 /给 改过、或新开 / 删了一条会话，
       下拉里的选项就得跟着变（运行态不进签名，它走下面那行文字，免得 1.5s 重建一次）。 */
    const rsel = agentRouteTarget(s);
    const sig = [
      s.sid,
      s.route,
      s.model,
      s.mode,
      s.auto ? "1" : "0",
      groups.map((g) => (g && g.id ? g.id + ":" + ((g.models || []).join(",")) : "")).join("|"),
      rsel.val + "/" + rsel.missing,
      agentRouteSessions()
        .slice(0, 30)
        .map((x) => String(x.id) + ":" + String(x.title || ""))
        .join(","),
    ].join("#");
    if (force || sig !== agentSig) {
      box.innerHTML = agentHtml(s, groups);
      agentSig = sig;
    }
    /* 只刷文字：状态行 / 接活目标 / 最近一轮 / 回执（不重建，免得把打开的下拉与焦点冲掉） */
    const stateEl = box.querySelector('[data-im-live="state"]');
    if (stateEl) stateEl.textContent = agentStateText(s);
    const routeEl = box.querySelector('[data-im-live="route"]');
    if (routeEl) {
      routeEl.textContent = agentRouteText(s);
      routeEl.style.color = agentRouteTarget(s).missing ? "#ff9f9f" : "";
    }
    const tokEl = box.querySelector('[data-im-live="tokens"]');
    if (tokEl) tokEl.textContent = agentTokensText(s);
    const lastEl = box.querySelector('[data-im-live="last"]');
    if (lastEl) lastEl.textContent = T("最近一轮：") + (s.last ? clipText(s.last, 60) : T("还没有跑过"));
    const noteEl = box.querySelector('[data-im-live="note"]');
    if (noteEl) {
      noteEl.textContent = agentNote;
      noteEl.style.color = agentNoteErr ? "#ff9f9f" : "";
    }
  }

  /* 模型下拉：改完即写。内核按路由清单校验，不匹配就回一句人话（防的正是把
     deepseek-v4.1-flash 这类清单里没有的 id 发出去），下拉随后回到会话上的真值。 */
  async function onAgentModel(sel) {
    const k = agentKernel();
    if (!k || typeof k.setModel !== "function") return;
    const v = String((sel && sel.value) || "");
    if (!v) return;
    const i = v.indexOf("::");
    if (i < 0) return;
    const route = v.slice(0, i);
    const model = v.slice(i + 2);
    let r = null;
    try {
      r = await k.setModel(route, model);
    } catch (e) {
      r = { ok: false, error: (e && e.message) || String(e) };
    }
    if (r && r.ok === false) {
      agentNote = String(r.error || r.message || r.reason || T("这只模型不属于当前服务商"));
      agentNoteErr = true;
    } else {
      agentNote = T("已切换模型：") + model;
      agentNoteErr = false;
    }
    renderAgent(true);
  }

  /* 接活会话下拉：改完即写主进程的 cfg.agent.route（面板与手机 /给、/回 改的是同一份）。
     不走 save()：那会把整块面板重绘一遍，另一个通道里正在敲的字会被冲掉。 */
  async function onAgentRoute(sel) {
    const v = String((sel && sel.value) || "").trim();
    try {
      await api.imConfig({ agent: { route: v } });
    } catch (e) {
      agentNote = T("保存失败：") + ((e && e.message) || e);
      agentNoteErr = true;
      renderAgent(true);
      return;
    }
    if (status) status.agent = Object.assign({}, status.agent || {}, { route: v });
    const s = agentSnapshot();
    if (v === "") agentNote = T("手机消息改成跟随最近一条播报的会话");
    else if (v === "self") agentNote = T("手机消息改回由 IM 会话自己动手");
    else {
      const st = agentRouteSessions().find((x) => String(x.id) === v);
      agentNote = T("手机消息以后派给「") + (String((st && st.title) || "").trim() || T("未命名会话")) + "」";
    }
    agentNoteErr = false;
    renderAgent(true);
    /* 接活目标那行文字也跟着变（签名没变时 box 不会重建，文字得手刷一次） */
    const routeEl = panel && panel.querySelector('[data-im-live="route"]');
    if (routeEl) routeEl.textContent = agentRouteText(s);
  }

  async function onAgentMode(sel) {
    const v = String((sel && sel.value) || "").trim() === "agent" ? "agent" : "chat";
    const k = agentKernel();
    try {
      if (k && typeof k.setMode === "function") await k.setMode(v);
      else if (api.imConfig) await api.imConfig({ agent: { mode: v } });
    } catch (e) {
      agentNote = T("保存失败：") + ((e && e.message) || e);
      agentNoteErr = true;
      renderAgent(true);
      return;
    }
    if (status) status.agent = Object.assign({}, status.agent || {}, { mode: v });
    agentNote =
      v === "agent"
        ? T("已切到工具远控模式（agent）：后续消息直接调用精简桌面工具")
        : T("已切到轻聊模式（chat）：直接聊天秒回，需要工具时发 /do 任务");
    agentNoteErr = false;
    renderAgent(true);
  }

  function onAgentAuto(box) {
    const s = agentSnapshot();
    if (!s.sess) {
      agentNote = T("这条会话还没建出来");
      agentNoteErr = true;
      renderAgent();
      return;
    }
    /* 内核的自动压缩读的就是这个字段（默认开 = 不写也算开）：这里只改真会话对象，
       不另存一份开关，免得面板与内核各记一套。 */
    s.sess._imAuto = !!(box && box.checked);
    agentNote = s.sess._imAuto ? T("已开启接近上限自动压缩") : T("已关闭接近上限自动压缩");
    agentNoteErr = false;
    renderAgent(true);
  }

  async function agentAct(name) {
    const k = agentKernel();
    if (!k) return;
    if (name === "compact") {
      if (typeof k.compact !== "function") return;
      /* 破坏性动作先确认（用户口径）：压缩会改写历史正文，误点一次就找不回来了 */
      const s0 = agentSnapshot();
      const yes = await confirm(
        T("压缩这条 IM 会话的上下文？较早的消息会折叠成摘要（当前约 {n} tok）。").replace(
          "{n}",
          tokText(s0.tokens),
        ),
        { title: T("立即压缩"), okText: T("压缩"), cancelText: T("取消"), defaultCancel: true },
      );
      if (!yes) return;
      agentNote = T("正在压缩…");
      agentNoteErr = false;
      renderAgent();
      let r = null;
      try {
        r = await k.compact();
      } catch (e) {
        r = { ok: false, error: (e && e.message) || String(e) };
      }
      const bad = !!(r && (r.ok === false || r.error));
      agentNote = bad
        ? T("压缩没成功：") + String((r && (r.error || r.message)) || T("没拿到原因"))
        : T("已压缩");
      agentNoteErr = bad;
      renderAgent(true);
      return;
    }
    if (name === "clear") {
      if (typeof k.clear !== "function") return;
      const s = agentSnapshot();
      if (s.running) {
        agentNote = T("正在跑，等这一轮结束再清空");
        agentNoteErr = true;
        renderAgent();
        return;
      }
      /* 清空不可恢复：必须点一次确认（默认按钮是「取消」，回车不会误清） */
      const yes = await confirm(
        T("清空这条 IM 会话的所有消息？播报记录与最近结果不受影响，但「接着刚才那个」的上下文就没了。"),
        { title: T("清空会话"), okText: T("清空"), cancelText: T("取消"), defaultCancel: true },
      );
      if (!yes) return;
      let r = null;
      try {
        r = await k.clear();
      } catch (e) {
        r = { ok: false, error: (e && e.message) || String(e) };
      }
      const bad = !!(r && (r.ok === false || r.error));
      agentNote = bad ? T("清空没成功：") + String((r && (r.error || r.message)) || T("没拿到原因")) : T("已清空");
      agentNoteErr = bad;
      renderAgent(true);
      return;
    }
    if (name === "open") {
      const s = agentSnapshot();
      let done = false;
      try {
        if (typeof k.open === "function") {
          k.open();
          done = true;
        }
      } catch (_) {}
      /* 内核没给 open 时按同一口径自己切一次（选中会话 + 切到会话页），不做别的事 */
      if (!done && s.sid) {
        try {
          if (typeof agentSelectSession === "function") agentSelectSession(s.sid);
          if (typeof setView === "function") setView("agent");
          done = true;
        } catch (_) {}
      }
      if (!done) {
        agentNote = T("这条会话还没建出来");
        agentNoteErr = true;
        renderAgent();
        return;
      }
      hide(); /* 打开会话是要去看它：面板让开，不挡在半边 */
      toast(T("已打开这条会话"));
      return;
    }
  }

  function onPanelChange(e) {
    const el = e && e.target;
    if (!el || !el.getAttribute) return;
    const act = String(el.getAttribute("data-im-act") || "");
    if (act === "agent-model") return void onAgentModel(el);
    if (act === "agent-route") return void onAgentRoute(el);
    if (act === "agent-mode") return void onAgentMode(el);
    if (act === "agent-auto") return void onAgentAuto(el);
  }

  /* 起引导会话前先看桌面在不在忙：插队会把引导话塞进别人的这一轮（可能跑到一半的任务里） */
  function desktopBusy() {
    let bound = null;
    try {
      if (typeof assistBoundSession === "function") bound = assistBoundSession();
    } catch (_) {}
    const assistBusy = !!(typeof S !== "undefined" && S && S.assistRunning);
    let running = false;
    try {
      running = !!(bound && typeof sessionIsRunning === "function" && sessionIsRunning(bound));
    } catch (_) {}
    return assistBusy || running;
  }

  function currentAssistSessionId() {
    try {
      if (typeof S !== "undefined" && S && S.assistSessionId) return String(S.assistSessionId);
    } catch (_) {}
    return "";
  }

  /* 注入给会话的正文：PS 的正文 + 面板当前状态（全是纯文本，不带任何本机路径 —— 引导会话
     可能在别的画布 / 别的机器上继续，路径既没用也会泄位置）。 */
  function guidePrompt(channel) {
    const st = status || {};
    const qq = st.qq || {};
    const wx = st.wechat || {};
    const base = channel === "qq" ? GUIDE_QQ : GUIDE_WECHAT;
    const head =
      channel === "qq"
        ? T("（来自 MTNode「IM 播报」面板 · 一键获取 QQ 凭据）")
        : T("（来自 MTNode「IM 播报」面板 · 微信绑定）");
    const known =
      channel === "qq"
        ? [
            String(qq.appId || "").trim() ? T("面板里已有 AppID：") + String(qq.appId) : T("面板里还没有 AppID"),
            qq.hasSecret ? T("AppSecret 已存在（不必重抄，除非用户要换新）") : T("还没有 AppSecret"),
          ]
        : [
            wx.hasToken ? T("微信已扫码绑定过（要重新绑定先问用户）") : T("微信还没绑定"),
            String(wx.userId || "").trim() ? T("我的 ilink id 已登记") : T("还没登记 ilink id"),
          ];
    return [
      head,
      base,
      "",
      T("【当前面板状态】") + known.join("；"),
      T("【收尾】") +
        T("正文最后给一个 json 代码块，面板会从那里取凭据；其余步骤不要复述任何密钥，也不要写到文件里。"),
    ].join("\n");
  }

  async function startQqGuide() {
    if (qqRunLive()) {
      toast(T("引导已经在跑，等它结束"));
      return;
    }
    if (desktopBusy()) {
      ensureQqRun("failed");
      qqRun.err = true;
      qqRun.msg = T("先等这一轮跑完：会话还在运行，插队会把引导话塞进别人的这一轮。");
      renderGuide();
      return;
    }
    const send = typeof assistSend === "function" ? assistSend : null;
    if (!send) {
      ensureQqRun("failed");
      qqRun.err = true;
      qqRun.msg = T("没有可用的会话发送入口（assistSend 未就绪）：展开「配置」手填。");
      renderGuide();
      return;
    }
    qqRun = {
      sid: "",
      startedAt: Date.now(),
      phase: "starting",
      seen: false,
      msg: T("正在起引导会话…"),
      err: false,
    };
    renderGuide();
    const text = guidePrompt("qq");
    try {
      Promise.resolve(send(text)).catch(() => {});
    } catch (_) {}
    /* 把右栏「浏览器活动」摊开：引导会话一开始操作浏览器，用户就能看见它在点哪儿
       （面板本身只有一颗按钮，别让人去猜 Agent 在干什么）。入口不存在就静默跳过。 */
    try {
      if (typeof window.openBrowserActivityPanel === "function") window.openBrowserActivityPanel();
    } catch (_) {}
    startGuidePoll();
  }

  /* 一颗按钮按缺口做事：缺谁补谁。两边都缺就一次做两件 —— 会话由 Agent 去开浏览器办，
     微信码由面板自己取（只交系统浏览器），互不等待：会话忙起来也不该把扫码一起堵住。 */
  /* 每个通道自己那颗按钮：已经打通就没什么可做（按钮本来也不渲染，这里兜一层） */
  async function startQqOne() {
    if (qqReady()) return;
    const qq = (status && status.qq) || {};
    if (String(qq.appId || "").trim() && qq.hasSecret) {
      /* 凭据已经在手：缺的是「连上网关」或「你给机器人发一句话」，再让 Agent 跑一趟没用 */
      toast(
        qq.verifiedAt
          ? T("已经连上 QQ：给机器人发一句话就完成接通。")
          : T("QQ 凭据已保存，正在连网关；连不上就展开「配置」看错误。"),
      );
      return;
    }
    await startQqGuide();
  }

  async function startWxOne() {
    if (wxReady()) return;
    await startQr();
  }

  async function cancelQqGuide() {
    stopGuidePoll();
    try {
      if (api.imGuideCancel) await api.imGuideCancel();
    } catch (_) {}
    ensureQqRun("idle");
    qqRun.phase = "idle";
    qqRun.err = false;
    qqRun.msg = T("已取消（引导会话本身还在，去会话里按停它）。");
    renderGuide();
  }

  function startGuidePoll() {
    /* 直接清旧的，不走 stopGuidePoll：它（面板开着时）会故意不动定时器，
       这里要是也跳过就成了两份定时器并跑。 */
    if (guideTimer) clearInterval(guideTimer);
    guideTimer = setInterval(tickGuide, GUIDE_POLL_MS);
    tickGuide();
  }

  function stopGuidePoll() {
    /* 面板开着时这颗定时器还有第二个活 —— 刷「IM 会话」那块。QQ 引导跑完 / 取消 / 失败
       都会调到这里，要是顺手把定时器停了，卡片就冻在「运行中」不动，直到用户再点一次面板。
       真正停只有一条路：hide() 先把面板 display 置 none，再调这里。 */
    if (panel && panel.style.display !== "none") return;
    if (guideTimer) clearInterval(guideTimer);
    guideTimer = 0;
  }

  function failQq(msg) {
    stopGuidePoll();
    ensureQqRun("failed");
    qqRun.phase = "failed";
    qqRun.err = true;
    qqRun.msg = String(msg || "");
    renderGuide();
    toast(String(msg || ""));
  }

  /* 轮询「引导会话跑完了没有」。判据与左栏「运行中」同源（st.running / liveNodeForSession
     都在 sessionIsRunning 里），不另造一位；收尾后取末条 assistant 正文。
     不复用 dshRunQueueDoneCheck：那是全局的完成音口径（还会弹通知），拿不到「是哪条会话」。 */
  async function tickGuide() {
    /* 这颗 1.5s 定时器同时负责刷「IM 会话」那块（**不另开 timer**）：面板开着就一直转；
       面板关着时只有 QQ 引导还在跑才继续（原行为：起完引导关面板也得把凭据取回来）。 */
    const panelOpen = !!(panel && panel.style.display !== "none");
    if (panelOpen) renderAgent();
    if (!qqRun || !qqRunLive()) {
      if (!panelOpen) stopGuidePoll();
      return;
    }
    const now = Date.now();
    if (now - qqRun.startedAt > GUIDE_RUN_MAX_MS) {
      failQq(T("引导会话超时（20 分钟没有结果）：先看会话里卡在哪，再展开「配置」手填。"));
      return;
    }
    if (!qqRun.sid) {
      const sid = currentAssistSessionId();
      if (sid) {
        qqRun.sid = sid;
        try {
          if (api.imGuideBegin) await api.imGuideBegin({ sessionId: sid, channel: "qq" });
        } catch (_) {}
      } else if (now - qqRun.startedAt > GUIDE_START_GRACE_MS) {
        failQq(T("没能起会话（可能没配模型或网关没起来）：展开「配置」手填。"));
        return;
      } else return;
    }
    let st = null;
    try {
      st = typeof agentSessionById === "function" ? agentSessionById(qqRun.sid) : null;
    } catch (_) {}
    if (!st) {
      if (now - qqRun.startedAt > 60000) failQq(T("引导会话不见了（被删除或换了画布）：重开一次吧。"));
      return;
    }
    let running = false;
    try {
      running = typeof sessionIsRunning === "function" ? sessionIsRunning(st) : !!st.running;
    } catch (_) {}
    if (running) {
      if (!qqRun.seen) {
        qqRun.seen = true;
        qqRun.phase = "running";
        qqRun.msg = T("引导会话在跑：跟着它开的那一屏操作就行，跑完这里自动采纳。");
        renderGuide();
      }
      return;
    }
    if (!qqRun.seen) {
      /* assistSend 里有几处 await，会话可能还没点火：给一段宽限，别把这当成「已结束」 */
      if (now - qqRun.startedAt > GUIDE_START_GRACE_MS)
        failQq(T("引导会话没跑起来（模型或网关没就绪）：展开「配置」手填。"));
      return;
    }
    /* 轮结束 → 取末条答复里的凭据块 */
    stopGuidePoll();
    qqRun.phase = "adopting";
    qqRun.msg = T("引导会话结束了，正在从答复里取凭据…");
    renderGuide();
    const body = lastAssistantText(st);
    if (!body) {
      failQq(T("引导会话结束但没有答复正文：先看会话里是不是报错了。"));
      return;
    }
    await adoptFromText("qq", body);
  }

  function lastAssistantText(st) {
    const msgs = st && Array.isArray(st.messages) ? st.messages : [];
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (m && m.role === "assistant" && String(m.content || "").trim()) return String(m.content);
    }
    return "";
  }

  /* 从一段正文里找凭据对象：优先最后的 ```json 块（模型容易在中间也贴一段示例），
     退一步才认正文里裸的 {...}。解析不出来就回 null，由调用方给可读的降级提示。 */
  function pickJson(text) {
    const s = String(text || "");
    const fences = s.match(/```[a-zA-Z]*\s*[\s\S]{0,4000}?```/g) || [];
    for (let i = fences.length - 1; i >= 0; i--) {
      const v = tryJson(fences[i].replace(/```[a-zA-Z]*/g, "").replace(/```/g, ""));
      if (v) return v;
    }
    const m = s.match(/\{[\s\S]{0,2000}\}/);
    return m ? tryJson(m[0]) : null;
  }

  function tryJson(raw) {
    const t = String(raw || "").trim();
    if (!t || t.charAt(0) !== "{") return null;
    try {
      const v = JSON.parse(t);
      return v && typeof v === "object" ? v : null;
    } catch (_) {
      return null;
    }
  }

  async function adoptFromText(channel, text) {
    const o = pickJson(text);
    if (!o) return failQq(T("没在答复里找到 json 凭据块（```json）：展开「配置」手填。"));
    if (o.error) return failQq(T("模型没拿到：") + String(o.error));
    const pick = (names) => {
      for (const n of names) {
        if (o[n] != null && String(o[n]).trim()) return String(o[n]).trim();
      }
      return "";
    };
    const appId = pick(["appId", "appid", "AppID", "clientId"]);
    const appSecret = pick(["appSecret", "appsecret", "AppSecret", "secret", "clientSecret"]);
    if (!appId || !appSecret)
      return failQq(T("凭据块缺 AppID 或 AppSecret：展开「配置」手填。"));
    await adopt("qq", { channel: "qq", appId, appSecret });
  }

  async function safeCall(fn) {
    try {
      return await fn();
    } catch (e) {
      return { ok: false, message: (e && e.message) || String(e) };
    }
  }

  /* 采纳 → 立刻验一次这份凭据到底可不可用（QQ 真发一次换 token 请求）。面板上只留脱敏值与腾讯原话。 */
  async function adopt(channel, payload) {
    ensureQqRun("adopting");
    qqRun.phase = "adopting";
    qqRun.msg = T("正在加密保存并确认凭据是否可用…");
    renderGuide();
    const r = await safeCall(() => api.imGuideAdopt(payload));
    if (!r || !r.ok) {
      const why =
        (r && (r.message || (Array.isArray(r.errors) ? r.errors.join("；") : ""))) || T("采纳失败（没拿到原因）");
      return failQq(why);
    }
    const p = await safeCall(() => api.imGuideProbe(channel));
    /* 凭据到手就启用这个通道（总开关已取消；不启用就永远不连网关，面板只能停在「没打通」）。
       放在 probe 之后：先确认这份凭据可用，再让它常驻连接。 */
    await safeCall(() => api.imConfig({ qq: { enabled: true } }));
    let masked = "";
    try {
      masked = String((r.state && r.state.channels && r.state.channels.qq && r.state.channels.qq.appIdMasked) || "");
    } catch (_) {}
    const ok = !!(p && p.ok);
    /* 采纳后紧跟的那次自动验证就是「这份凭据到底可不可用」的结论（面板上没有校验按钮，
       这句话就是结论）：失败时按钮必须回来。 */
    probeFail.qq = !ok;
    const line =
      T("已采纳") +
      (masked ? T("（AppID ") + masked + T("）") : "") +
      " · " +
      (ok ? T("凭据可用") : T("凭据不可用：") + ((p && (p.message || p.lastError)) || T("没拿到原因")));
    ensureQqRun("done");
    qqRun.phase = ok ? "done" : "failed";
    qqRun.err = !ok;
    /* 凭据可用只是「凭据对」，还没完全打通：通道已自动启用并在连网关，接着要紧的是收件人。
       面板这时不宣布成功，按钮留着、说明写着下一步 —— 直到 qqReady() 真成立才隐藏。 */
    qqRun.msg = ok ? line + " · " + T("正在连 QQ 网关；连上后给机器人发一句话就完全接通。") : line;
    await refresh();
    if (!qqRunLive()) toast(ok ? T("QQ 凭据已保存，正在连网关；给机器人发一句话就完全接通。") : line);
  }

  /* ISO 串 → 本地时间 HH:MM:SS。以前直接 slice(11,19) 取的是 **UTC**，
     与系统时间差出整整一个时区（用户报的「时间戳和系统时间不符」就是这条）。
     解析不出来时才退回取串里的时间部分，绝不显示空白。 */
  function fmtClock(ts) {
    const d = ts instanceof Date ? ts : new Date(ts);
    if (!d || isNaN(d.getTime())) return String(ts == null ? "" : ts).slice(11, 19);
    const p = (n) => String(n).padStart(2, "0");
    return p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
  }

  function auditFiltered() {
    const q = auditQ.trim().toLowerCase();
    if (!q) return audit;
    return audit.filter((r) => {
      const hay = [
        r.text,
        r.error,
        r.sender,
        r.target,
        r.channel === "qq" ? "qq" : "微信",
        r.action,
        r.kind,
        r.ok === false ? T("失败") : "",
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }

  function paintAudit() {
    const box = panel && panel.querySelector("#imAudit");
    if (!box) return;
    const list = auditFiltered();
    if (!list.length) {
      box.innerHTML = `<div style="opacity:.6">${esc(auditQ.trim() ? T("没有匹配的记录") : T("还没有记录"))}</div>`;
      return;
    }
    /* 一页 20 条（用户口径），可翻页；每条收在 <details> 里：标题行给时间 / 方向 / 通道 / 谁，
       正文点开才看 —— 40 条长正文铺开时整块面板都翻不动。 */
    const pages = Math.max(1, Math.ceil(list.length / AUDIT_PAGE));
    if (auditPage > pages) auditPage = pages;
    if (auditPage < 1) auditPage = 1;
    const from = (auditPage - 1) * AUDIT_PAGE;
    const body = list
      .slice(from, from + AUDIT_PAGE)
      .map((r) => {
        const dir = r.dir === "in" ? "→" : "←";
        const ch = r.channel === "qq" ? "QQ" : T("微信");
        const bad = r.ok === false;
        const who = r.sender || r.target || "";
        const text = String(r.text || r.error || "");
        const btn =
          bad && r.rejected && r.sender
            ? `<button type="button" class="im-setme" data-ch="${esc(r.channel)}" data-id="${esc(r.sender)}"
                 style="margin-left:6px;padding:0 6px;font-size:11px">${esc(T("设为本人"))}</button>`
            : "";
        return `<details class="im-audit-item" style="border-bottom:1px dashed var(--line,#2b323c)">
          <summary style="padding:3px 0;cursor:pointer;${bad ? "color:#ff9c9c" : ""}">
            <span style="opacity:.6">${esc(fmtClock(r.ts))}</span>
            <span style="margin:0 4px">${dir}</span><b>${esc(ch)}</b>
            <span style="opacity:.75"> ${esc(clipText(who, 24))}</span>
            <span style="opacity:.55"> · ${esc(clipText(text, 30))}</span>
          </summary>
          <div style="padding:2px 0 6px 12px;white-space:pre-wrap;word-break:break-word">${esc(text)}${btn}</div>
        </details>`;
      })
      .join("");
    const nav =
      pages > 1
        ? `<div style="display:flex;gap:8px;align-items:center;justify-content:center;margin-top:6px">
             <button type="button" data-im-act="audit-prev"${auditPage <= 1 ? " disabled" : ""} style="padding:1px 8px">${esc(
               T("上一页"),
             )}</button>
             <span style="opacity:.7">${esc(
               T("第 {a} / {b} 页").replace("{a}", String(auditPage)).replace("{b}", String(pages)),
             )}</span>
             <button type="button" data-im-act="audit-next"${auditPage >= pages ? " disabled" : ""} style="padding:1px 8px">${esc(
               T("下一页"),
             )}</button>
           </div>`
        : "";
    box.innerHTML =
      body +
      `<div style="opacity:.55;margin-top:4px">${esc(
        T("共 {n} 条 · 每页 {p} 条").replace("{n}", String(list.length)).replace("{p}", String(AUDIT_PAGE)),
      )}</div>` +
      nav;
    box.querySelectorAll(".im-setme").forEach((b) => {
      b.addEventListener("click", async () => {
        try {
          status = await api.imWhitelistAdd(b.getAttribute("data-ch"), b.getAttribute("data-id"));
          audit = await api.imAudit();
          paint();
          toast(T("已登记为本人"));
        } catch (_) {}
      });
    });
  }

  function toast(msg) {
    try {
      if (typeof window.toast === "function") return window.toast(msg);
    } catch (_) {}
    try {
      console.log("[im]", msg);
    } catch (_) {}
  }

  /* 通用确认：优先用应用自己的确认窗（app.js 的 confirmDialog），没有才退回浏览器 confirm */
  async function confirm(msg, opts) {
    try {
      if (typeof confirmDialog === "function") return !!(await confirmDialog(msg, opts || {}));
    } catch (_) {}
    try {
      return !!window.confirm(msg);
    } catch (_) {
      return false;
    }
  }

  async function save(patch) {
    try {
      await api.imConfig(patch || {});
      /* 手改过凭据：上一次「凭据不可用」的结论不再适用于新值，按钮按新状态重算。
         走 refresh 而不是 paint：让 status / guide / 审计一并取新（清空 AppID 后
         那几句旧结论也得跟着消掉，见 refresh 里的两条清理）。 */
      probeFail.qq = false;
      probeFail.wechat = false;
      await refresh();
    } catch (e) {
      toast(T("保存失败：") + ((e && e.message) || e));
    }
  }

  async function startQr() {
    const box = panel && panel.querySelector("#imWxQrBox");
    const msgEl = panel && panel.querySelector("#imWxQrMsg");
    if (!box) return;
    box.innerHTML = `<div style="opacity:.7">${esc(T("正在取二维码…"))}</div>`;
    wxNote = T("正在取二维码…");
    wxNoteErr = false;
    renderGuide();
    let qrOpened = false;
    try {
      const r = await api.imQrStart();
      if (!r || r.error) throw new Error((r && r.error) || T("取二维码失败"));
      qrLogin = r;
      /* 二维码**不经过任何第三方**：腾讯返回的 qrcode_img_content 是一段授权地址，
         与仓里微信登录同一口径 —— 交给系统默认浏览器打开（页面上那张码用手机微信扫），
         面板里同时把原文摊开，方便自己粘到手机。绝不把登录凭据发给二维码渲染服务。 */
      if (r.content && api.openExternal) {
        try {
          await api.openExternal(r.content);
          qrOpened = true;
        } catch (_) {}
      }
      /* 没弹出浏览器就把微信的「配置」摊开：二维码地址在这儿，否则用户屏幕上什么都看不见
         （主按钮只留一行提示，不该让人自己去找）。 */
      if (!qrOpened) {
        cfgOpen.wechat = true;
        const d = panel && panel.querySelector('[data-im-cfg="wechat"]');
        if (d) d.hidden = false;
      }
      box.innerHTML =
        `<div style="opacity:.85">${esc(T("已用默认浏览器打开绑定页：用手机微信扫码，或把下面的地址发到手机打开。"))}</div>` +
        `<div style="word-break:break-all;opacity:.75;margin-top:4px">${esc(r.content || r.qrcode || "")}</div>`;
      if (msgEl) msgEl.textContent = T("请用手机微信扫码");
      wxNote = T("请用手机微信扫码并在手机上确认");
      wxNoteErr = false;
      renderGuide();
      startQrPolling(r.id);
    } catch (e) {
      const msg = (e && e.message) || String(e);
      box.innerHTML = `<div style="color:#ff9f9f">${esc(msg)}</div>`;
      wxNote = T("取不到二维码：") + msg;
      wxNoteErr = true;
      renderGuide();
    }
  }

  function startQrPolling(id) {
    stopQrPolling();
    qrTimer = setInterval(async () => {
      try {
        const r = await api.imQrPoll(id);
        if (!r) return;
        const msgEl = panel && panel.querySelector("#imWxQrMsg");
        if (msgEl && r.message) msgEl.textContent = r.message;
        if (r.status === "confirmed") {
          stopQrPolling();
          probeFail.wechat = false; /* 绑了新号：上一次的结论作废 */
          /* 绑定结果（bot id / 你的 ilink id / 白名单）已在主进程侧回填，这里只负责把
             面板刷新到最新并说清「有没有记下你这个号」—— 不去猜、不自己写一份。 */
          await refresh();
          const wx = (status && status.wechat) || {};
          const mine = String(wx.userId || "").trim();
          wxNote = mine
            ? T("已登记为本人：") + mine
            : T("已绑定机器人。给机器人发一句话就完成接通（面板会自动登记为本人）。");
          wxNoteErr = false;
          renderGuide();
          toast(T("微信已绑定"));
        } else if (r.status === "expired") {
          stopQrPolling();
          wxNote = T("二维码过期了：点「扫码绑定微信」重新取一张。");
          wxNoteErr = true;
          renderGuide();
        } else if (r.status === "error") {
          stopQrPolling();
          wxNote = T("绑定失败：") + (r.message || T("没拿到原因"));
          wxNoteErr = true;
          renderGuide();
        }
      } catch (_) {}
    }, 2000);
  }

  function stopQrPolling() {
    if (qrTimer) clearInterval(qrTimer);
    qrTimer = 0;
  }

  function show() {
    const p = ensurePanel();
    p.style.display = "block";
    /* 先 display:block 再算：display:none 期间 offsetWidth 是 0，宽度就量不到（夹边会退回 420 兜底）。
       每次打开都按 footer 那颗按钮的当下位置重算（窗口缩放过 / 按钮挪过）。 */
    placePanel();
    /* 入场动画重放一次：display 从 none 变 block 不会自己重跑动画，摘类 → 强制回流 → 挂回去。 */
    if (p.classList) {
      p.classList.remove("im-in");
      void p.offsetWidth;
      p.classList.add("im-in");
    }
    const btn = document.getElementById("btnImBridge");
    if (btn) btn.setAttribute("aria-pressed", "true");
    refresh();
    document.addEventListener("keydown", onEsc, true);
    /* 面板开着就转一次定时器：它同时刷引导区与「IM 会话」那块（同一定时器，不新开） */
    startGuidePoll();
    /* 让内核把那条固定会话准备好（取或建），面板才有东西可显示；内核不在就静默跳过 */
    try {
      const k = agentKernel();
      if (k && typeof k.ensure === "function") Promise.resolve(k.ensure()).catch(() => {});
    } catch (_) {}
  }

  function hide() {
    if (panel) panel.style.display = "none";
    stopQrPolling();
    /* 引导会话的轮询**不随面板关闭而停**：用户起完引导就去干别的很正常，
       关掉面板还得让它自己把凭据取回来（跑完 / 失败都会自己停，见 tickGuide）。
       没有引导在跑就一并停掉定时器（它同时刷「IM 会话」，面板关着没人看）。 */
    if (!qqRunLive()) stopGuidePoll();
    const btn = document.getElementById("btnImBridge");
    if (btn) btn.setAttribute("aria-pressed", "false");
    document.removeEventListener("keydown", onEsc, true);
  }

  function onEsc(e) {
    if (e.key === "Escape" && panel && panel.style.display !== "none") {
      e.stopPropagation();
      hide();
    }
  }

  function toggle() {
    if (!panel || panel.style.display === "none") show();
    else hide();
  }

  /* 面板重开 / 刷新时，若主进程还记着一条「引导起在哪条会话上」且那条会话仍在跑：
     接着看它，不另起一条（否则用户一关一开就多跑一条引导会话）。 */
  function resumeGuide() {
    if (qqRunLive()) return;
    const run = guide && guide.run;
    const sid = run && run.channel === "qq" ? String(run.sessionId || "") : "";
    if (!sid) return;
    let st = null;
    try {
      st = typeof agentSessionById === "function" ? agentSessionById(sid) : null;
    } catch (_) {}
    let running = false;
    try {
      running = !!(st && typeof sessionIsRunning === "function" && sessionIsRunning(st));
    } catch (_) {}
    if (!running) return;
    qqRun = {
      sid,
      startedAt: Date.now(),
      phase: "running",
      seen: true,
      msg: T("接着上次那条引导会话在跑…"),
      err: false,
    };
    startGuidePoll();
  }

  async function refresh() {
    try {
      status = await api.imStatus();
    } catch (_) {}
    /* IM 会话 id 在全局留一份：任务完成播报要按它把「IM 会话自己完成」摘掉
       （见 app-notify.js 的 imSelfSid）。不能等内核 ensure 过一遍才认得出来 ——
       那之前跑到完成，手机上就又会多一条重复播报。 */
    try {
      const sid = String((status && status.agent && status.agent.sessionId) || "").trim();
      if (sid && typeof S !== "undefined" && S) S._imAgentSid = sid;
    } catch (_) {}
    /* 扫码那轮的提示是一次性的：「请用手机微信扫码」要是留着，会把此刻真正该说的
       「还差 QQ 凭据」盖住（绑定成功后 refresh 里先清掉，再由确认分支写新的一句）。 */
    if (status && status.wechat && status.wechat.hasToken && !wxNoteErr) wxNote = "";
    /* 凭据被清空 / 换掉之后，上一轮那句「凭据可用」就不成立了：留着会把「还差 QQ 凭据」盖掉。
       只在没有引导会话在跑时清（跑着的时候那句话是进度，不是结论）。 */
    const qqFilled = !!(String((status && status.qq && status.qq.appId) || "").trim() &&
      status && status.qq && status.qq.hasSecret);
    if (!qqFilled && !qqRunLive()) qqRun = null;
    try {
      audit = await api.imAudit();
    } catch (_) {}
    try {
      if (api.imGuideState) guide = await api.imGuideState();
    } catch (_) {}
    if (panel && panel.style.display !== "none") resumeGuide();
    paint();
    paintButton();
  }

  function paintButton() {
    const btn = document.getElementById("btnImBridge");
    if (!btn) return;
    const st = status || {};
    /* 总开关已取消：绿点表示「至少有一条通道真连上了」 */
    const on = !!(
      (st.qq && st.qq.enabled && st.qq.status === "online") ||
      (st.wechat && st.wechat.enabled && st.wechat.status === "online")
    );
    const bad = !!((st.qq && st.qq.status === "error") || (st.wechat && st.wechat.status === "error"));
    btn.style.color = bad ? "#ff6b6b" : on ? "#3ddc84" : "";
    btn.title = T("微信 / QQ 播报与远控") + (on ? T("（已启用）") : T("（未启用）"));
  }

  /* ── 启动 ─────────────────────────────────────────────────────────────── */
  function init() {
    const btn = document.getElementById("btnImBridge");
    if (btn) btn.addEventListener("click", toggle);
    /* 面板 fixed 但锚在按钮上：窗口尺寸一变就得重算位置与可用高度（滚动不影响，不挂 scroll） */
    if (typeof window.addEventListener === "function")
      window.addEventListener("resize", () => {
        if (panel && panel.style.display !== "none") placePanel();
      });
    if (api.onImStatus)
      api.onImStatus((st) => {
        status = st;
        paintButton();
        if (panel && panel.style.display !== "none") paint();
      });
    if (api.onImAudit)
      api.onImAudit((row) => {
        if (!row) return;
        audit = [row].concat(audit).slice(0, 200);
        if (row.rejected && row.sender) lastRejected = row.sender;
        if (panel && panel.style.display !== "none") paintAudit();
      });
    if (api.onImGuard)
      api.onImGuard(async (payload) => {
        const id = String((payload && payload.id) || "");
        const text = String((payload && payload.text) || "");
        let verdict = { verdict: "ok", reason: "" };
        try {
          verdict = await guardText(text);
        } catch (_) {}
        try {
          await api.imGuardResult({ id, verdict: verdict.verdict, reason: verdict.reason });
        } catch (_) {}
      });
    if (api.imStatus) {
      api
        .imStatus()
        .then((st) => {
          status = st;
          paintButton();
        })
        .catch(() => {});
    }
  }

  window.MTNodeIm = {
    push: pushIm,
    /* 画布播报开关（配置里的 canvasBroadcast，默认开）：app-notify 推「画布模型节点完成」前先问它 */
    canvasBroadcastOn() {
      const st = status || {};
      return st.canvasBroadcast !== false;
    },
    open: show,
    close: hide,
    refresh,
    /* 引导提示词（已按用户覆盖取值）：面板拿去注入会话，别在别处再写一份 */
    guides: { qq: GUIDE_QQ, wechat: GUIDE_WECHAT },
    /* 指令自检（像不像误发 / 高危）：IM 会话内核派活前先过这一道，提示词只在这里定义一份
       （PS("im.command.guard") + 内置兜底），内核不复制、不改写，直接 await 它的结论。 */
    guard: guardText,
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
