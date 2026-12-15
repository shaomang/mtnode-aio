"use strict";
/* ============ 右侧画布助手 ============ */

/* 助手每轮的「当前应用状态」快照 —— 只给计数 + 选中 / 焦点。
   它是每轮都注入、且与任务无关的固定开销，所以这里连「节点索引」都不带：画布信息只有
   节点数 / 连线数 / 分组数 + selection（id/kind/title 最小描述）+ taskFocus / superFocus。
   节点列表、结构、连线与正文一律由模型按需用 mtnode_canvas_get 现拉（列表 / 结构走
   detail:"minimal" + sections，正文走 ids:[…] + detail:"full"）——「画布多大」与
   「每轮成本」由此解耦：62 个节点的索引不再随系统提示每轮重发。
   opts.canvasFree = 本轮与画布无关（Gate B）：连选中 / 焦点也不给，只剩计数与
   本画布身份。判据与 noCanvas 整档闸同源：那一档下 get / edit / app 三件套根本没注册，
   快照再发出去也没有任何工具能消费它。本次需求起这一档由**按消息自动判定**给出
   （agentSessionSend 的 turnCanvasFree / assistSend 的 assistCanvasFree），
   用户侧不再有能置它的按钮。 */
async function assistAppSnapshot(opts) {
  const canvasFree = !!(opts && opts.canvasFree);
  const sel = currentSelection().map((n) => ({
    id: n.id,
    kind: n.kind,
    title: n.title,
  }));
  const scopeCurrent = assistScopeIsCurrent();
  const safeApp =
    "mtnode_app:status|list_workflows|rename_workflow|select_nodes|undo|redo|export_canvas_png" +
    (agentToolAllowed("app_dsh_plugins") ? "|list_dsh_plugins" : "");
  const confirmApp = [
    agentToolAllowed("app_delete") ? "mtnode_app:delete_workflow" : null,
    agentToolAllowed("app_dsh_plugins")
      ? "mtnode_app:install_dsh_plugin|remove_dsh_plugin|set_dsh_plugin"
      : null,
  ].filter(Boolean);
  /* 画布计数直接取自内存对象：不调 canvasSnapshotFull、不序列化任何节点。
     画布身份取**本会话所属画布**（bug 修复：过去取 S.wf，于是助手会话跟着切图换图）；
     它和用户此刻看着的那张不是同一张时，选中 / 焦点属于另一张图，对这条会话没有意义。 */
  const bst0 = typeof assistBoundSession === "function" ? assistBoundSession() : null;
  const bwfId = bst0 ? String(bst0.canvasWfId || "") : "";
  const bwf =
    bwfId && typeof sessionCanvasWf === "function" ? sessionCanvasWf(bst0) : null;
  /* 所属画布已不在内存（被删 / 还没加载）：只留身份，绝不退回前台那张顶替它 */
  const fgWf =
    typeof currentVisibleWf === "function" ? currentVisibleWf() : S.wf;
  const lwf =
    bwf || (bwfId ? { id: bwfId, name: typeof wfNameOfId === "function" ? wfNameOfId(bwfId) : "" } : fgWf || {});
  const sameAsForeground = !bwfId || !S.wf || String(bwfId) === String(S.wf.id);
  const base = {
    view: S.view,
    locale: I18n.getLocale(),
    sidebarOpen: !!S.sidebarOpen && S.view !== "agent",
    assistOpen: !!S.assistOpen,
    assistScope: scopeCurrent ? "current" : "global",
    /* 明写在快照里：模型看到这一位就不会再尝试画布操作（人设也同步说了） */
    canvasFree: canvasFree,
    /* 本机媒体后端实况（真源与智能节点同一份：app-nodes.js 的 mediaBackendStates）。
       过去快照里没有这一项，模型判断「能不能出视频」只能去查重后端注册表（那里只放
       Agent 现场登记的后端）或猜安装目录，于是误报「视频后端缺失 / 未装 Remotion」。
       null = 插件目录还没取到。注册中心 list 的 plugins 字段是同一份事实的只读镜像。 */
    mediaBackends:
      typeof mediaBackendStates === "function" ? mediaBackendStates() : null,
    mediaBackendsNote:
      "媒体后端（视频 / 渲染 / 音乐 / 语音）是插件，由插件宿主管进程：br_admin 的 list 里 plugins 是它们的只读镜像（含装没装与安装目录），items 只放 Agent 现场登记的额外后端。mediaBackends 为 null = 插件目录未取到，别据此断言未安装。",
    providers: ((S.config && S.config.providers) || []).map((p) => ({
      id: p.id,
      name: p.name,
      type: p.type,
      models: (p.models || []).slice(0, 12),
      vision: !!p.vision,
    })),
    dsh: {
      model: (S.config && S.config.dsh && S.config.dsh.model) || "",
      preset: (S.config && S.config.dsh && S.config.dsh.preset) || "",
      permissionPreset:
        (S.config && S.config.dsh && S.config.dsh.permissionPreset) || "",
      /* 画布修改确认档：真源在 app-nodes.js 的 canvasEditMode（ask / approve / all）。
         旧字段 assistAutoApprove 继续回显，离线端与旧消费方口径不变。 */
      assistCanvasMode: canvasEditMode(),
      assistAutoApprove: canvasEditMode() !== "ask",
      agentToolPresetId:
        (S.config && S.config.dsh && S.config.dsh.agentToolPresetId) ||
        "default",
      agentTools: agentToolPresetStatusText(),
    },
    agentSessionCount: agentSessions().length,
    tools: (() => {
      const assistAuto = canvasEditMode() !== "ask";
      const canEdit =
        agentToolAllowed("canvas_nodes") ||
        agentToolAllowed("canvas_control") ||
        agentToolAllowed("canvas_draw") ||
        agentToolAllowed("canvas_layout") ||
        agentToolAllowed("canvas_super");
      /* 与画布无关：画布 / 应用工具本轮不存在，safe / confirm 一律清空
         （留着就是让模型去撞没注册的工具）；拒绝项照实列出，口径不变。 */
      if (canvasFree)
        return {
          safe: [],
          confirm: [],
          denied: agentToolCatalog()
            .flatMap((c) => c.items)
            .filter((it) => !agentToolAllowed(it.key))
            .map((it) => it.key),
        };
      return {
        safe: [
          agentToolAllowed("canvas_read") ? "mtnode_canvas_get" : null,
          agentToolAllowed("app_ops") ? safeApp : null,
          assistAuto && canEdit
            ? "mtnode_canvas_edit（助手改画布已批准，直接生效）"
            : null,
        ].filter(Boolean),
        confirm: [
          !assistAuto && canEdit ? "mtnode_canvas_edit" : null,
          ...confirmApp,
          agentToolAllowed("vision") ? "mtnode_vision（首次许可）" : null,
        ].filter(Boolean),
        denied: agentToolCatalog()
          .flatMap((c) => c.items)
          .filter((it) => !agentToolAllowed(it.key))
          .map((it) => it.key),
      };
    })(),
  };
  /* 画布摘要：只到「有哪张图、多大」这一级 —— 节点列表一个字段都不发。
     非 canvas-free 轮额外带上选中与焦点（仍是 id 量级）；canvas-free 轮整块不给。 */
  /* 生效工作目录与会话所属画布同一真源（assistWorkspaceInfo：手填 > 该画布项目根 >
     该画布工作目录 > 应用默认目录）：快照里给的是这一轮真正写文件的那个目录，
     而不是画布上那个可能为空的 workspace 字段。 */
  const aws =
    typeof assistWorkspaceInfo === "function" ? assistWorkspaceInfo(bst0) : null;
  const wsPath = aws ? String(aws.path || "") : String(lwf.workspace || "");
  const canvasSummary = {
    workflow: {
      id: lwf.id,
      name: lwf.name,
      nodeCount: (lwf.nodes || []).length,
      workspace: wsPath,
    },
    workspaceSource: aws ? String(aws.source || "") : "",
    nodeCount: (lwf.nodes || []).length,
    wireCount: (lwf.wires || []).length,
    groupCount: (lwf.groups || []).length,
  };
  if (canvasFree) return Object.assign(base, canvasSummary);
  /* 会话所属画布 ≠ 前台画布：如实说清（用户切去别的图干活时，助手仍在自己那张上），
     选中 / 焦点不跨图给 —— 它们描述的是前台那张图，给了就是错信息。 */
  if (!sameAsForeground)
    canvasSummary.scopeNote = I18n.t(
      "画布身份取本会话所属画布（不是你此刻看着的那张）；选中 / 焦点属于那张图，本轮不给。范围=全局时仍可按需传 canvas 读其他画布。",
    );
  return Object.assign(
    base,
    canvasSummary,
    sameAsForeground
      ? {
          selection: sel,
          taskFocus:
            (typeof currentTaskFocus === "function" ? currentTaskFocus() : S.taskFocus) || "",
          superFocus:
            (typeof currentSuperFocus === "function" ? currentSuperFocus() : S.superFocus) || "",
        }
      : {},
  );
}

/* ── 「这轮任务跟画布有关吗」的唯一判据（本次开发需求：撤掉手动的「与画布无关」按钮，
      改由宿主按这轮用户消息**自动判定**；会话侧与助手侧共用本函数）─────────────
   · 命中则**不发**画布 / 应用工具说明、也不注入画布快照（app-db.js 的 MTNODE_NO_CANVAS
     整档闸每步省约 26K 字符），人设同时换成「本轮不碰画布」版 —— 否则模型会照着旧纪律
     撞不存在的工具、白烧一整步；
   · **没命中就按「有关」处理**（宁可多带一次画布工具，也不让模型撞空 —— 少发一次
     画布工具省的是 token，发错一次省的是用户的一整轮）；
   · 另外两句是保险丝，让「少发一次工具」这件事可纠正：模型自己看得出本轮不相关、
     也可请用户补一句「改画布上某个节点」再重跑，而不会去撞不存在的工具。
   hist 给最近几轮用户消息（会话侧传）：这一轮说「继续 / 改一下」而前一轮在讲画布时，
   接续轮照旧带画布工具 —— 上下文还在画布上，不该因为这一轮没复述关键词就把它抽走。 */
function agentCanvasTurnRelated(text, hist) {
  const s = String(text || "").trim();
  if (!s) return true;
  /* 用户明说与画布无关：照他说的办（此时即便句中出现「画布」也照此处理） */
  if (/与画布无关|和画布无关|跟画布无关|别(?:管|动|碰)画布|不(?:用|要|需|需要|必)(?:管|读|看|动|改|碰)?画布|canvas[\s-]?free/i.test(s))
    return false;
  const hits = (t) => {
    const x = String(t || "");
    if (!x) return false;
    /* @引用（画布内容引用语法）：写 @标题 的任务一定在图里干活 */
    if (/@[^\s@]/.test(x)) return true;
    return (
      /(画布|节点|连线|端口|端子|节点层|开发节点|流程壳|批处理|分组|排版|工作流|提示词|智能节点|工具节点|函数节点|数据库副本|素材节点|保存节点|控制节点)/.test(x) ||
      /(workflow|canvas|\bnodes?\b|wire|port|super\s?node|layout|prompt)/i.test(x)
    );
  };
  if (hits(s)) return true;
  const back = Array.isArray(hist) ? hist.slice(-4) : [];
  for (const h of back) if (hits(h)) return true;
  /* 没命中任何画布相关词、也没声明无关 → 按「有关」处理（照常读画布，绝不误抽） */
  return true;
}

/* 会话里最近几轮**用户**消息的正文（不含助手回复）：给 agentCanvasTurnRelated 做接续判据。
   msgs 传当前消息之前的全部消息（当前这一条已进数组也没关系：本函数只看角色与正文）。 */
function agentSessionUserHistory(st, msg) {  try {
    const list = (st && st.messages) || [];
    const cur = String((msg && msg.content) || "");
    const out = [];
    for (let i = list.length - 1; i >= 0 && out.length < 6; i--) {
      const m = list[i];
      if (!m || m.role !== "user") continue;
      /* 只算用户真正说过的话：求助卡专属的界面痕迹都不算用户输入 ——
         `_src:'ix-browser'`（老会话里的「已回应，模型继续中」，本次改版已下线，
         这里继续挡着是为了老数据）与 `_src:'ix-round-end'`（轮次收尾时卡片收口的
         痕迹）都不该参与「这轮与画布有关吗」的判据 */
      if (String(m._src || "") === "ix-browser") continue;
      if (String(m._src || "") === "ix-round-end") continue;
      const c = String(m.content || "").trim();
      if (!c || c === cur) continue;
      out.push(c);
    }
    return out.reverse();
  } catch (_) {
    return [];
  }
}

/* 助手侧的同一判据：判据函数只有一份（agentCanvasTurnRelated），这里只是把「助手
   没有会话历史」这件事说清楚 —— 助手按这一条消息判，不拿画布会话的历史去补。
   （分节装配冒烟会抠这一行做夹具短路，保持单语句、不跨行。） */
function assistCanvasTurnRelated(text) {
  return agentCanvasTurnRelated(text, null);
}

/* 简单闲聊 / 问答路由（默认档与纯净档共用）：短句、无文件/网址/画布/开发/规划/图片/联网搜索/反查意图 → 走无工具零冗余快径 */
function agentIsSimpleChatTurn(text, hist, opts) {
  opts = opts || {};
  if (
    opts.planMode ||
    opts.hotfix ||
    opts.devContract ||
    opts.planCarry ||
    opts.hasImages ||
    opts.hasFiles ||
    opts.skillWrap
  ) {
    return false;
  }
  const s = String(text == null ? "" : text).trim();
  if (!s || s.length > 140) return false;
  const checkRe =
    /@[^\s@]|[a-zA-Z]:\\|\/[\w.-]+\/|https?:\/\/|localhost|\.(?:js|mjs|cjs|ts|tsx|py|json|md|yml|yaml|html|css|ps1|sh|txt|csv|log|pdf|png|jpg|svg)\b|(?:画布|节点|连线|端口|端子|排版|分组|工作流|流程图|智能节点|开发节点|批处理|数据库|事实库|素材|清单|文件|目录|路径|读写|读取|写入|修改|新建|创建|删除|重构|实现|开发|搭建|设计|优化|迁移|集成|排查|修复|调试|测试|运行|执行|编译|安装|部署|代码|源码|函数|接口|脚本|命令|终端|项目|仓库|日志|配置|报错|异常|浏览器|网页|网站|截图|截屏|音频|视频|字幕|转写|ffmpeg|技能|应用|插件|窗口|计划|方案|规划|拆解|步骤|任务清单|并行|子代理|图片|图像|识图|搜索|联网|查一下|查询|最新|今日|今天|天气|新闻|回忆|刚才|之前|上文|历史|记住|canvas|\bnode\b|workflow|superConnect|bug|error|fix|debug|implement|build|create|edit|write|read|run|test|install|refactor|shell|cmd|powershell|npm|python|plan|todo|subagent|browser|plugin|skill|image|screenshot|search|web|google|recall|remember|history|weather|news)/i;
  if (checkRe.test(s)) return false;
  const back = Array.isArray(hist) ? hist.slice(-4) : [];
  for (const h of back) {
    if (checkRe.test(String(h || ""))) return false;
  }
  return true;
}

/* ── 「先拷问需求（grill-me）」：会话窗口 + 右侧助手栏的模式开关（本次开发需求）──
   口径（用户拷问四轮已确认）：
     · 会话级缺省开（st.grill：没写过 = 开，点关之后这条会话记住，随会话落盘）；
       助手栏那枚写的是**同一条助手会话的 st.grill**（本轮需求 · 会话为主体，全局键已删）。
     · 契约**按轮注入**：每轮由模型自己判「这轮像不像需求 / 开发 / 要改东西」——
       像才带契约；拿不准就不拷问、直接干活。判据写进契约，与「本轮是不是开工」
       同一处判断，不会再出现两套判据互相打脸。
     · 纯净模式开着时整段 system prompt 都置空（本就不注入）；
       自动续跑轮 / 断点续跑轮 / 开发任务书契约会话都不注入（都不该由模型自己追问自己）；
       用户手敲的斜杠命令（/plan、/compact 等）是命令不是需求，模型按契约自判不拷问。 */
/* 会话级开关态：只有用户亲口写过 false 才算关（缺省开；水合见 agentSessions）。
   这里刻意**不另抽一层函数**：本文件多处被冒烟按函数名抠进 vm 单独求值
   （如 smoke-think 抠 agentModeEntryOf），多一层未一起抠出的依赖就会当场 ReferenceError。 */
function grillTurnOn(s, opts) {
  opts = opts || {};
  /* 快捷会话小窗那一轮的「本轮覆写」（本轮需求 · 共识 q3 / q7）：给了布尔就按它走，
     **不读也不写会话字段** —— 小窗里那两枚开关只作用于它自己发出的那一轮。
     其余闸（自动续跑 / 断点续跑 / 开发任务书会话）照旧一律生效。 */
  if (typeof opts.grillOverride === "boolean")
    return !!(
      opts.grillOverride &&
      !opts.autoContinue &&
      !opts.resumeRound &&
      !opts.devContract
    );
  return !!(
    !(s && s.grill === false) &&
    !opts.autoContinue &&
    !opts.resumeRound &&
    !opts.devContract
  );
}
/* 「快速热修」（本轮需求）：会话级开关 st.hotfix，**缺省关**，与会话的「先拷问需求」
   互斥（开热修就把 grill 写成 false，与开发节点 devGrill / devHotfix 同一口径）。
   轮次闸与 grillTurnOn 一模一样：自动续跑 / 断点续跑 / 开发任务书会话都不注入。 */
function hotfixTurnOn(s, opts) {
  opts = opts || {};
  const on =
    typeof opts.hotfixOverride === "boolean"
      ? !!opts.hotfixOverride
      : !!(s && s.hotfix === true);
  return !!(
    on &&
    !opts.autoContinue &&
    !opts.resumeRound &&
    !opts.devContract
  );
}
/* 拷问契约正文：与开发节点任务书里那段【拷问模式】同一套纪律，只改两处差异 ——
   ① 会话 / 助手随时能改文件与画布，所以不禁「只读地查现状」，只禁「出实施计划 / 开工」；
   ② 收尾不回写任何节点字段（那不是会话的活）。 */
/* 瘦身口径（用户已确认）：系统提示只留「触发句 + 收尾卡格式」，询问窗规矩、multi_select、
   前沿口径、只问不做的细则全在内置技能 mtnode-grill-me（唯一真源，本文件不再抄）。 */
const GRILL_CONTRACT =
  "\n\n【拷问模式 · 先问清再动手】这条会话开着「先拷问需求」。" +
  "每轮先自判：**这一轮像不像需求 / 开发 / 改东西**（新建或修改文件、画布、节点、配置、方案）——" +
  "像就先拷问再动手，**拿不准就直接干活**（问答、查资料、解释、闲聊、继续已确认的事都不算需求）。\n" +
  "要拷问时：先用 skill 工具加载内置技能 mtnode-grill-me 并严格照它执行（询问窗格式、multi_select、前沿口径、只问不做都在里面）。" +
  "到用户明确「确认无歧义」（或明说「别问了 / 直接做」）之前：**只问不做** —— 不出实施计划、不开工；确有必要可只读查看现状把问题问准。\n" +
  /* 收尾卡的写法（与询问窗的渲染口径同源见 renderer/app-db.js 的 ixSummarySplit /
     ixSummaryBlock）：题面首行 + 空行后的 Markdown 总结 → 卡片渲染成「📋 总结」区。
     不写死这段，模型会把整份共识挤在题面那一行，卡片再好也只能显示成一坨。 */
  "收尾那张确认卡按固定格式写：question 的第一行只放一句话题面（如「以上共识是否无误？」），空行之后才是整份共识总结、用 Markdown 写（小标题 + 要点列表，必要时表格），卡片会把它渲染进「📋 总结」区；选项只留两项：「确认无歧义，开始实施（推荐）」与「还要改，我补充」，措辞随交流语言。";
/* 快速热修契约正文（本轮需求）：文案与开发节点任务书那张【快速热修模式】同一套硬闸，
   只把「该功能块」换成「这条会话 / 这一轮」—— 会话侧能改文件与画布，所以不禁只读查现状，
   禁的是「写文档 / 自己加测试 / 铺开干活」。与 GRILL_CONTRACT 互斥，一轮只进其中一段。
   上一版只列了「不写文档 / 不跑 smoke / 只做必须的验证」这类**禁令**，没给节奏 ——
   模型照样先摸底全仓、每步回头验收、把时间花在调查与汇报上。用户口径：热修要的是
   **最快且最高效**完成，所以这里把节奏写成 ①定位 ②改动 ③验证 三条，禁令排在后面。 */
const HOTFIX_CONTRACT =
  "\n\n【快速热修模式 · 最快修完】这条会话开着「快速热修」：**用最少的步骤把问题修好** ——\n" +
  "① 定位最小：按线索直取相关文件 / 搜关键词，不摸底全仓、不逐个模块试读；要读的同一轮并发取全。\n" +
  "② 改动最小：只改必需的那几处，不顺手重构、不动无关文件、不新增依赖。\n" +
  "③ 验证最小：只跑能直接证明这次改动的那一条命令或检查（跑一次够，拿不准就人工 Review），不跑全量回归 / 全仓 lint。\n" +
  "④ 零文书：不写任何文档（changelog / DESIGN.md / guides / AGENTS.md 以及任何 .md 文件都不改）；不写、不跑 smoke test；不补单测。\n" +
  "⑤ 不走计划：不交计划块、不用 todo_write 登记清单、不等确认，直接动手。\n" +
  "⑥ 只在真卡在歧义时才用 ask_user_question 问卡住的那一点（不加载内置技能 mtnode-grill-me、不走整轮前沿拷问），其余按最合理默认直接做；" +
  "收尾一句话汇报改了什么 + 验证到哪一步，不列文件清单。";

function summarizeCanvasEdit(params) {
  params = params || {};
  const bits = [];
  const nCreate = Array.isArray(params.create) ? params.create.length : 0;
  const nUpdate = Array.isArray(params.update) ? params.update.length : 0;
  const nConnect = Array.isArray(params.connect) ? params.connect.length : 0;
  const nDisc = Array.isArray(params.disconnect) ? params.disconnect.length : 0;
  const nRemove = Array.isArray(params.remove) ? params.remove.length : 0;
  const nSuperConnect = Array.isArray(params.superConnect)
    ? params.superConnect.length
    : 0;
  if (nCreate) bits.push(I18n.t("创建 ") + nCreate + I18n.t(" 个节点"));
  if (nUpdate) bits.push(I18n.t("更新 ") + nUpdate + I18n.t(" 个节点"));
  if (nConnect) bits.push(I18n.t("连接 ") + nConnect + I18n.t(" 条线"));
  if (nSuperConnect)
    bits.push(I18n.t("跨节点层连接 ") + nSuperConnect + I18n.t(" 对节点"));
  if (nDisc) bits.push(I18n.t("断开 ") + nDisc + I18n.t(" 条线"));
  if (nRemove) bits.push(I18n.t("删除 ") + nRemove + I18n.t(" 个节点"));
  if (params.group) bits.push(I18n.t("创建组"));
  if (params.setWorkflowName)
    bits.push(I18n.t("重命名画布 → ") + String(params.setWorkflowName));
  if (params.layout === true || (params.layout !== false && nCreate > 0))
    bits.push(I18n.t("自动排版"));
  if (!bits.length) bits.push(I18n.t("修改画布"));
  const titles = [];
  for (const c of (params.create || []).slice(0, 8)) {
    if (c && c.title) {
      const img =
        c.imagePath ||
        (Array.isArray(c.imagePaths) && c.imagePaths.length
          ? c.imagePaths.length + I18n.t(" 张图像")
          : "");
      titles.push(String(c.title) + (img ? " ← " + String(img) : ""));
    }
  }
  for (const u of (params.update || []).slice(0, 6)) {
    if (u && u.title) titles.push(String(u.title));
  }
  return {
    summary: bits.join(" · "),
    detail:
      titles.length
        ? I18n.t("涉及：") + titles.join("、") + (titles.length >= 8 ? "…" : "")
        : "",
    raw: JSON.stringify(params, null, 2).slice(0, 4000),
  };
}

function assistRunLocked() {
  return !!(S.assistRunning || S.assistRunActive);
}

function assistWorkspaceLocked() {
  return assistRunLocked() || assistScopeIsCurrent();
}

/* ══════════ 工作区真源（运行与显示同一口径）══════════
   优先级：手填（助手 S.assistWorkspace / 会话 st.workspace）
          > 画布项目根（开发节点 devPath）
          > 画布工作目录 / 应用默认目录。
   运行按它解析，界面也按它显示：只改运行不改显示，用户会以为文件
   还落在画布目录里。 */

/* 画布工作目录（顶栏统一目录）；宿主未加载该函数时退回空（不抛错） */
function canvasWorkspaceDir() {
  try {
    return String(typeof wfWorkspace === "function" ? wfWorkspace() : "").trim();
  } catch (_) {
    return "";
  }
}

/* 指定画布的工作目录（顶栏统一目录）：按**画布对象**读自己那个 workspace 字段，
   不再只读 S.wf —— 会话所属画布不是用户此刻看到的画布时也要拿到它自己的目录。
   留空 = 前台画布（等价于 canvasWorkspaceDir）。 */
function canvasWorkspaceDirOf(wf) {
  const canvas = wf || (typeof S !== "undefined" ? S.wf : null);
  if (!canvas) return "";
  try {
    return String(canvas.workspace || "").trim();
  } catch (_) {
    return "";
  }
}

/* 画布的项目根。单一真源 = app.js 的 devProjectRootOf()（顶层开发块优先、
   devPath 就近继承、多根先归并共同祖先，归并不了才标歧义并取文档序第一个）；
   这里只把它整理成 { path, roots, ambiguous, hasDevNodes } 供运行与显示共用。
   可选 wf = 按「那张画布」解析（会话所属画布不是用户此刻看到的画布时用）：留空仍指前台。
   宿主尚未加载该函数时（独立沙箱）退回本地最小扫描，逻辑保持一致。 */
function canvasProjectRoot(wf) {
  const canvas = wf || S.wf;
  const nodes = canvas && Array.isArray(canvas.nodes) ? canvas.nodes : [];
  const isDev = (n) => !!(n && n.kind === "super" && n.dev && !n.db);
  const devs = nodes.filter(isDev);
  const empty = { path: "", roots: [], ambiguous: false, hasDevNodes: !!devs.length };
  try {
    if (typeof devProjectRootOf === "function") {
      /* 先调用再读标记：devProjectRootOf 每次刷新 S.devProjectRootAmbiguous（只刷前台） */
      const p = String(devProjectRootOf(canvas) || "").trim();
      return {
        path: p,
        roots: p ? [p] : [],
        ambiguous: canvas === S.wf ? !!S.devProjectRootAmbiguous : false,
        hasDevNodes: !!devs.length,
      };
    }
    if (!devs.length || typeof devPathOf !== "function") return empty;
    const parentOf = (n) => {
      if (!n || !n.parentSuperId) return null;
      /* 指定了画布就在该画布的节点表里找父级，否则走前台口径 */
      if (canvas && Array.isArray(canvas.nodes))
        return canvas.nodes.find((x) => x && x.id === n.parentSuperId) || null;
      return typeof nodeById === "function" ? nodeById(n.parentSuperId) : null;
    };
    /* 就近取根：给了具体画布就走同一套继承逻辑的「指定画布」版（devPathOfIn），
       宿主没提供该函数时逐字走前台口径 */
    const pathOf = (n) =>
      canvas && typeof devPathOfIn === "function"
        ? devPathOfIn(n, canvas)
        : devPathOf(n);
    /* 顶层功能块（祖先链上没有别的开发块）优先，其次任意开发块 */
    const tops = devs.filter((n) => {
      let cur = parentOf(n);
      let guard = 0;
      while (cur && guard++ < 64) {
        if (isDev(cur)) return false;
        cur = parentOf(cur);
      }
      return true;
    });
    const roots = [];
    const add = (p) => {
      const s = String(p || "").trim();
      if (s && roots.indexOf(s) < 0) roots.push(s);
    };
    for (const n of tops) add(pathOf(n));
    if (!roots.length) for (const n of devs) add(pathOf(n));
    return {
      path: roots[0] || "",
      roots,
      ambiguous: roots.length > 1,
      hasDevNodes: true,
    };
  } catch (_) {
    return empty;
  }
}

/* 生效工作区的来源标签（tooltip 用） */
function workspaceSourceLabel(src) {
  if (src === "manual") return I18n.t("手填指定");
  if (src === "app") return I18n.t("所属应用的目录（开发页）");
  if (src === "project") return I18n.t("画布项目根（开发节点 devPath）");
  if (src === "canvas") return I18n.t("画布工作目录");
  if (src === "default") return I18n.t("应用默认目录");
  return I18n.t("未指定");
}

/* 一句话说清这个目录是哪儿来的；多个项目根 / 有开发块但没设项目根时给出指引 */
function workspaceInfoNote(info) {
  const src = info && info.source;
  const bits = [I18n.t("来源：") + workspaceSourceLabel(src)];
  const root = info && info.root;
  if (src === "project" && root && root.ambiguous)
    bits.push(
      I18n.t(
        "本画布有多个项目根，已用第一个；要换另一个请在顶层功能块设置 devPath，或直接手填工作目录。",
      ),
    );
  if (src !== "project" && root && root.hasDevNodes && !root.path)
    bits.push(
      I18n.t(
        "本画布有开发节点但尚未设置项目根：在顶层功能块设 devPath 后，工作目录会优先用它。",
      ),
    );
  return bits.join(" ");
}

/* 助手（右侧栏）生效工作区（本任务口径 · 跟随所属画布，每轮现算）：
   手填 > 所属画布项目根 > 所属画布工作目录 > 应用默认目录（仅当画布两者都为空）。
   「所属画布」= 助手会话绑定的那张图（assistSessionRecord 写进去的 canvasWfId）；
   还没有会话（空白态）时按前台画布算，下一次发送才建会话。切画布即换目录，不冻结。 */
function assistWorkspaceInfo(st) {
  const manual = String(S.assistWorkspace || "").trim();
  if (manual && !assistScopeIsCurrent())
    return { path: manual, source: "manual", root: null };
  /* 所属会话：显式传进来的那条（文件面板 / 会话视图按自己的会话算）优先，
     其次才是助手栏此刻绑定的那一条。 */
  const bst =
    st && st.assist
      ? st
      : typeof assistBoundSession === "function"
        ? assistBoundSession()
        : null;
  /* 所属画布：会话绑了哪张就按哪张（那张图没加载时不退回前台，免得目录又跟着漂）；
    会话还没绑画布 / 还没有会话时按前台画布。
    注意：助手会话的 st.workspace **不参与**这里的优先级 —— 那是老版本「创建即冻结」
    留下的快照（常常就是应用默认目录），继续认它就等于没修好本 bug；手填只认输入框
    那一份 S.assistWorkspace。 */
  const boundId = String((bst && bst.canvasWfId) || "").trim();
  const wf = boundId
    ? typeof sessionCanvasWf === "function"
      ? sessionCanvasWf(bst)
      : null
    : S.wf;
  const root = canvasProjectRoot(wf);
  if (root.path) return { path: root.path, source: "project", root };
  const cw = canvasWorkspaceDirOf(wf);
  if (cw) return { path: cw, source: "canvas", root };
  const fb = String(S.dshWorkspaceFallback || "").trim();
  if (fb) return { path: fb, source: "default", root };
  return { path: "", source: "", root };
}

function assistResolveWorkspace() {
  return String(assistWorkspaceInfo().path || "").trim();
}

/* 输入框里显示的生效目录：运行中显示开轮时锁定的那份（运行链路的真源），
   否则按**当前助手会话的所属画布**现算 —— 与会话视图 / 文件面板 / 快照同一个函数，
   不再各写一套「|| 兜底」。 */
function assistDisplayWorkspace() {
  if (assistRunLocked() && S.assistRunWorkspace != null)
    return String(S.assistRunWorkspace || "");
  const bst = typeof assistBoundSession === "function" ? assistBoundSession() : null;
  return String(assistWorkspaceInfo(bst && bst.assist ? bst : null).path || "").trim();
}

/* 会话运行 / 上文压缩的生效工作区（唯一真源）：
   st.workspace 手填（或**创建时冻结**下来的目录）优先 > 所属画布项目根 > 应用默认目录，
   不再各处自写 || 兜底。
   「所属画布」= 会话自己那张图（canvasWfId），不是用户此刻看到的图：会话跑着的时候用户
   切去别的画布干活，工作目录不能跟着漂。
   **助手会话例外**（本次需求）：助手栏目录跟随**所属画布**现算、不冻结（见 assistWorkspaceInfo），
   会话只按自己绑定的那张图解析，切画布即换目录；还没有助手会话（空白态）时才由助手栏按前台画布算。 */
function sessionCanvasWf(st) {
  const id = st && st.canvasWfId;
  if (!id || typeof canvasWfByIdLoaded !== "function") return null;
  return canvasWfByIdLoaded(id);
}
/* 空的项目根（会话没绑画布 / 所属画布不在内存时用它，**不回退到前台画布**） */
function emptyProjectRoot() {
  return { path: "", roots: [], ambiguous: false, hasDevNodes: false };
}
/* 会话的项目根：只按它**自己所属的画布**解析（助手会话同样如此，没有例外）。
   所属画布不在内存时（重启后直接聊老会话、那张图还没加载）返回空根，
   **绝不退回前台画布** —— 那正是「切画布会话目录跟着变、Agent 改错项目」的根因；
   上层随后落应用默认目录，与「创建时冻结」同口径。 */
function canvasProjectRootOfSession(st) {
  if (!st) return emptyProjectRoot();
  const wf = sessionCanvasWf(st);
  return wf ? canvasProjectRoot(wf) : emptyProjectRoot();
}

function agentWorkspaceInfo(st) {
  /* 应用开发页的首轮态（占位空会话，见 agentViewBlankWorkspaceSet）：目录已经按该应用写好了，
     来源如实说「所属应用的目录」，别再显示成「手填指定」（用户根本没填过）。 */
  if (st && st._appDirWorkspace) {
    const p = String(st.workspace || "").trim();
    if (p) return { path: p, source: "app", root: null };
  }
  const manual = String((st && st.workspace) || "").trim();
  if (manual) return { path: manual, source: "manual", root: null };
  /* 普通会话与助手会话同一口径：项目根只按所属画布解析（canvasProjectRootOfSession 里
     已封住「退回前台」）。助手会话的所属画布 = 它建立时绑定的那张图。 */
  const root = canvasProjectRootOfSession(st);
  if (root.path) return { path: root.path, source: "project", root };
  /* 本次需求：没有开发项目根时用**所属画布自己的工作目录**（顶栏统一目录），
     而不是直接落到应用默认目录。只按会话绑定画布取（不退回前台）。 */
  const wf = sessionCanvasWf(st);
  const cw = wf ? canvasWorkspaceDirOf(wf) : "";
  if (cw) return { path: cw, source: "canvas", root };
  const fb = String(S.dshWorkspaceFallback || "").trim();
  if (fb) return { path: fb, source: "default", root };
  return { path: "", source: "", root };
}

function agentRunWorkspace(st) {
  return String(agentWorkspaceInfo(st).path || "").trim();
}

/* ── 会话工作目录「创建即冻结」（本次需求 · 用户已确认口径）──────────────────
   问题：会话的工作目录过去按「手填 > 所属画布项目根 > 默认目录」**每轮现算**，用户切去
   别的画布干活，这条会话的目录就跟着漂到那张图上 —— Agent 于是把文件写进了不该写的项目。
   口径：目录在会话**建立那一刻**解析一次，写进会话自己的 workspace 字段（它在会话存档
   白名单里，重启不丢），此后画布怎么切、画布的 devPath 怎么改都不动它；唯一能改的入口
   是用户手动输入 / 选目录（agentSetSessionWorkspace）。
   · 已经有目录（调用方显式给的 / 应用开发页写的）→ 一个字不动；
   · **助手会话不冻结**（本次需求）：它的目录按所属画布每轮现算（assistWorkspaceInfo），
     这样才能「跟着当前画布路径、切换画布就换」；普通会话仍然创建即冻结；
   · 解析不出具体目录时锁应用默认目录；连默认目录都没有就留空，不编造路径。 */
function agentFreezeSessionWorkspace(st) {
  if (!st) return "";
  const cur = String(st.workspace || "").trim();
  if (cur) return cur;
  /* 助手会话：目录不落成快照，交给 assistWorkspaceInfo 按所属画布现算 */
  if (st.assist) return "";
  const p = String(agentWorkspaceInfo(st).path || "").trim() ||
    String(S.dshWorkspaceFallback || "").trim();
  if (p) st.workspace = p;
  return String(st.workspace || "");
}

/* 展示口径的生效工作区：与 agentRunWorkspace 同一真源（看得见文件会落在哪） */
function sessionWorkspaceShown(st) {
  return agentRunWorkspace(st);
}

/* 悬浮说明整行：生效目录 + 它从哪儿来（手填 / 项目根 / 默认）+ 所属画布 */
function sessionWorkspaceTooltipLine(st) {
  const info = agentWorkspaceInfo(st);
  return (
    I18n.t("\n工作目录: ") +
    (info.path || I18n.t("（默认）")) +
    (st && st._wsInvalid ? I18n.t("（已失效）") : "") +
    "\n" +
    workspaceInfoNote(info) +
    (st && st._wsInvalid
      ? "\n" + I18n.t("这条会话锁定的工作目录已不存在（被删或项目搬家）：会话字段不改，本轮起改用应用默认目录；要换目录请在输入区的工作目录里自己选。")
      : "") +
    sessionCanvasTooltipLine(st)
  );
}

/* ── 会话 UI 上的「所属画布」（任务：用户切走画布后一眼看出这条会话改的是哪张图）──
   名字解析走 app.js 的 wfNameOfId（同步、不读盘：内存活对象 → 标签条快照 → 已删标记 →
   短 id）。没绑定（老会话，开轮时才补绑）就是空串，宁可不显示也不瞎写一张图。 */
function sessionCanvasName(st) {
  const id = st && st.canvasWfId;
  if (!id || typeof wfNameOfId !== "function") return "";
  return String(wfNameOfId(id) || "").trim();
}
function sessionCanvasTooltipLine(st) {
  const nm = sessionCanvasName(st);
  return nm ? I18n.t("\n所属画布: ") + nm : "";
}
/* 节点绑定会话的标题：细化 / 问询 / 建议形如「细化 · 模块名」，开发会话就是模块名
   （「开发」不写进标题，只占宽度）。两种口径都认：会话契约字段（开发 / 细化 / 问询 必有）
   与标题前缀（建议记录会话只有标题）。
   前缀词表 SESSION_BOUND_TITLE_WORDS 按当前 UI 语言 + 中文原文 + 英文原词三份取，
   判据（sessionIsDevBoundTitle）与自动命名（sessionDevTitlePrefix）共用同一份。 */
const SESSION_BOUND_TITLE_WORDS = ["开发", "细化", "问询", "建议", "Dev", "Refine", "Ask", "Suggest"];
const sessionWordNorm = (s) =>
  String(s || "")
    .replace(/\s+/g, "")
    .toLowerCase();
function sessionIsDevBoundTitle(st) {
  if (!st) return false;
  if (st._devContract || st.devContract) return true;
  const t = String(st.title || "");
  if (t.indexOf("·") < 0) return false;
  const head = sessionWordNorm(t.split("·")[0]);
  if (!head) return false;
  for (const w of SESSION_BOUND_TITLE_WORDS) {
    if (head === sessionWordNorm(w) || head === sessionWordNorm(I18n.t(w))) return true;
  }
  return false;
}
/* 绑定会话标题的「<前缀词> · 」那一段（原样保留，含当前语言的字面）。
   侧栏 ▣ 行的取舍（sessionIsDevBoundTitle）与 /rename 的映射都靠这个形状，
   所以自动命名只替换后半的「模块名」，前缀一个字符都不动。非绑定会话返回 ""。 */
function sessionDevTitlePrefix(st) {
  const t = String((st && st.title) || "");
  if (t.indexOf("·") < 0) return "";
  const head = t.split("·")[0];
  const h = sessionWordNorm(head);
  if (!h) return "";
  for (const w of SESSION_BOUND_TITLE_WORDS) {
    if (h === sessionWordNorm(w) || h === sessionWordNorm(I18n.t(w)))
      return head.trim() + " · ";
  }
  return "";
}

/* 自动短标题的清洗：引擎给的是 LLM 生成的一小段文本，可能带换行 / 引号 / 句号，
   侧栏一行放不下也不能带控制字符。返回 ""=放弃这次命名。 */
const SESSION_AUTO_TITLE_MAX = 20;
/* 非中文按词算（与网关 mtnode-session-title 的 targetWords: 8 同口径）；
   没有空格的长串（URL / 标识符）按字符兜底，约 40 字符一行不溢出。 */
const SESSION_AUTO_TITLE_WORDS = 8;
const SESSION_AUTO_TITLE_LATIN_MAX = 40;
const SESSION_AUTO_CJK_RE = /[\u2e80-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/;
/* 按语种截断：中文（CJK 占一半以上）20 字，其余 8 词 / 40 字符；超了补省略号。
   软上限口径：系统提示已经要求模型自己写短，这里只是兜底，不让长标题进侧栏。 */
function clampAutoSessionTitle(s) {
  const chars = Array.from(s);
  const cjk = chars.reduce((n, c) => (SESSION_AUTO_CJK_RE.test(c) ? n + 1 : n), 0);
  if (cjk > 0 && cjk * 2 >= chars.length) {
    if (chars.length <= SESSION_AUTO_TITLE_MAX) return s;
    /* 省略号也算一格：截 19 字 + 「…」= 侧栏可见 20 字 */
    return chars.slice(0, SESSION_AUTO_TITLE_MAX - 1).join("") + "…";
  }
  const words = s.split(/\s+/).filter(Boolean);
  if (words.length > SESSION_AUTO_TITLE_WORDS)
    return words.slice(0, SESSION_AUTO_TITLE_WORDS).join(" ") + "…";
  if (chars.length > SESSION_AUTO_TITLE_LATIN_MAX)
    return chars.slice(0, SESSION_AUTO_TITLE_LATIN_MAX - 1).join("") + "…";
  return s;
}
function autoSessionTitleOf(raw) {
  const rawText = String(raw == null ? "" : raw);
  /* 宿主包装文本（旧版首条消息整份是【系统设定】/ 任务书）截成标题毫无意义：
     引擎回落恰恰是从首条消息前 8 词取的，会得到「【系统设定】 You are the agent…」，
     宁可不写，让侧栏保留既有占位 / 默认名 */
  if (/^\s*(【系统设定】|【开发任务书】|You are the agent engine\b)/.test(rawText)) return "";
  let s = rawText
    /* 控制字符（含换行 / 制表）压成空格，整条收成单行 */
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  /* 去首尾成对包裹符与尾部句读（模型爱写「标题。」或 "标题"） */
  s = s
    .replace(/^[“”"'‘’「『《【〈]+/, "")
    .replace(/[”"'’」』》】〉]+$/, "")
    .replace(/[。．.、，,；;：:\s]+$/, "")
    .trim();
  if (!s) return "";
  return clampAutoSessionTitle(s);
}
/* 消费引擎的 session-title 事件（网关 → {type:"title",data:{title,source}}）：
   会话执行任务时，把左侧栏那条标题换成这一轮内容的主题。
   每轮都改（用户口径 · 本次需求）：网关的 mtnode-session-title 已改成每轮重命名
   （automatic: "all-prompts"，只把最后一条用户消息送进标题模型），所以这里不再有
   「命名过一次就关闸」的武装位 —— 引擎每给一个新主题就照写，上一轮的话题能被这一轮换掉。
   唯一的硬闸：用户亲口改过的标题永不被覆盖（st.titleLocked，在飞事件迟到也一样）；
   清洗后为空 → 保留原回落（首条消息前 20 字，非中文 8 词）。
   按来源分流：provider/user 命中写 st.title / st.titleAuto 并落盘（titleAuto = 这条是引擎
   命名而不是节点名派生，节点改名不再刷回模块名；user 视同 titleLocked 永不让位）；
   fallback／缺省仅占位、只在当前无标题时写一次，决不锁位；同值直接返回（幂等，不重绘不落盘）。 */
function applyAutoSessionTitle(st, raw, srcKind) {
  if (!st || st.titleLocked) return false;
  const theme = autoSessionTitleOf(raw);
  if (!theme) return false;
  const next = sessionDevTitlePrefix(st) + theme;
  if (next === st.title) return false;
  if (srcKind === "provider" || srcKind === "user") {
    /* 引擎真主题(provider) / 用户改名(user)：写名上位（titleLocked 只由 user 置） */
    st.title = next;
    st.titleAuto = true;
    if (srcKind === "user") st.titleLocked = true;
  } else {
    /* 引擎 5 词回落(fallback) / 缺省：仅占位，仅当当前无标题时写一次，决不锁位 */
    if (st.title) return false;
    st.title = next;
  }
  try {
    if (typeof renderAgentSessionSidebar === "function") renderAgentSessionSidebar();
  } catch (_) {}
  /* 真定名（provider / user）也要写进会话文件本体：自动命名若只落索引，重启补读正文时
     盘上那份旧标题（首条消息回落 / 「新会话」）会把这条新主题盖回去、再写回索引。
     fallback 只占位、不落盘（它本来就允许被下一次真定名覆盖）。 */
  if (srcKind === "provider" || srcKind === "user") {
    try {
      Promise.resolve(agentPersistSessionTitle(st)).catch(() => {});
    } catch (_) {}
  }
  try {
    /* 点名这条会话：标题事件可能来自快捷会话小窗里那条（它此刻不是主窗选中项），
       不点名就会去 touch 活动会话 —— 该置顶的没动、不相干的被顶到前面。 */
    if (typeof agentTouchSession === "function")
      Promise.resolve(agentTouchSession(st)).catch(() => {});
  } catch (_) {}
  return true;
}

/* ============ 绑定会话的「主题」标题 ============
   开发 / 细化绑定会话创建时标题固定是「开发 · 模块名」。产品承诺「跑起来后标题随
   这一轮的主题更新」，真源是网关的 mtnode-session-title（dsh/gateway/plugins/
   session-title-theme.mjs）：它先从首条消息里提纯「本次开发需求 / 细化范围」段再送
   辅助模型，所以不会再被整份任务书顶爆 maxInputBytes。
   这里的规则主题只作**占位**（LLM 还没回来时左栏别停在模块名），口径与普通会话的
   20 字回落一致；刻意**不置 titleAuto** —— 引擎主题真到达时仍可覆盖它。 */
function sessionTopicOfText(raw) {
  let s = String(raw == null ? "" : raw)
    .replace(/\s+/g, " ")
    .trim();
  if (!s) return "";
  /* 旧形态绑定会话的首条消息是整份任务书（新版才只放用户关键输入）：
     把「【开发任务书】…」截成标题毫无意义，直接放弃这次改名 */
  if (s.indexOf(I18n.t("【开发任务书】")) === 0 || s.indexOf("【开发任务书】") === 0) return "";
  const heads = [
    I18n.t("本次开发需求："),
    "本次开发需求：",
    I18n.t("用户指定的细化范围："),
    "用户指定的细化范围：",
  ];
  for (const p of heads)
    if (p && s.indexOf(p) === 0) {
      s = s.slice(p.length).trim();
      break;
    }
  /* 「细化该功能块」只是动作、没有主题信息：宁可保留模块名，也不改成一个废话标题 */
  if (!s || s === I18n.t("细化该功能块")) return "";
  return clampAutoSessionTitle(s);
}
/* 绑定会话的主题候选：先看首条 dev-node 消息（新版只放用户关键输入），
   看不出信息（如细化会话的「细化该功能块」）再看任务书契约里的细化范围行。
   两处都取不到 = 返回 ""，调用方保持模块名不动。 */
function sessionTopicOfBoundSession(st) {
  const msgs = Array.isArray(st && st.messages) ? st.messages : [];
  const first = msgs.find((m) => m && m.role === "user" && m._src === "dev-node");
  const fromMsg = sessionTopicOfText(first && first.content);
  if (fromMsg) return fromMsg;
  const contract = String((st && st._devContract) || "");
  for (const p of [I18n.t("用户指定的细化范围："), "用户指定的细化范围："]) {
    const at = contract.indexOf(p);
    if (at < 0) continue;
    const topic = sessionTopicOfText(contract.slice(at + p.length).split("\n")[0]);
    if (topic) return topic;
  }
  return "";
}
/* 把绑定会话的标题换成「<前缀> · <主题>」：只动「开发 · 」后面那段，前缀原样保留。
   用户手改过（titleLocked）或引擎已定名（titleAuto）的会话一律不碰。
   返回是否改了标题。 */
function retitleBoundSessionByTopic(st) {
  if (!st || st.titleLocked || st.titleAuto) return false;
  /* 前缀可以没有（「开发」会话标题就是模块名，见 app.js devSessionTitleOf）：
     只要确实是一条绑定会话，主题照样落地，替掉的只是模块名那一段。 */
  const prefix = sessionDevTitlePrefix(st);
  if (!prefix && !sessionIsDevBoundTitle(st)) return false;
  const topic = sessionTopicOfBoundSession(st);
  if (!topic) return false;
  const next = prefix + topic;
  if (next === st.title) return false;
  st.title = next;
  return true;
}

/* 旧存档里绑定会话的标题形如「开发 · 模块名」：本轮起标题不再带「开发」字样
   （它只占宽度、不说明这一轮做什么），载回时把这段前缀去掉，与新建会话同一口径。
   只认「开发 · 」/「Dev · 」这一种形状，且只对绑定会话动手，别的标题一个字不改。 */
function sessionTitleDropDevWord(title) {
  return String(title || "")
    .replace(/^(开发|Dev)\s*·\s*/i, "")
    .trim();
}

/* 助手工作目录输入框的「只读守卫」句柄（app-db.js 的 workspaceReadOnlyGuard）：
   只建一次，绑定在 #assistWsInput 上，之后由 syncAssistWorkspaceChrome 按锁定状态开关。 */
let assistWsGuard = null;

function syncAssistWorkspaceChrome() {
  const ws = $("#assistWsInput");
  const br = $("#assistWsBrowse");
  const locked = assistWorkspaceLocked();
  const runLock = assistRunLocked();
  const shown = assistDisplayWorkspace();
  /* 来源说明只认「当前解析出的生效工作区」：运行中显示的是开轮时锁定的目录，
     两者不一致时不硬套来源（宁可不说，也不说错） */
  const live = assistWorkspaceInfo();
  const note =
    shown === live.path ? workspaceInfoNote(live) : I18n.t("来源：本轮开轮时锁定");
  const withNote = (text) => (note ? text + "\n" + note : text);
  if (ws) {
    if (document.activeElement !== ws || locked) ws.value = shown;
    /* 助手工作目录也是**只读输入**（同顶栏画布目录）：一律走右侧文件夹选择器，
       手打错目录同样只在很深的读写步骤才报错。
       守卫建出来就是只读并一直保持；locked（运行中 / 锁定）与「仅当前画布」两种情况下
       连 Ctrl+V 粘贴也不给，只能跟随画布口径。 */
    if (!assistWsGuard) assistWsGuard = workspaceReadOnlyGuard(ws);
    assistWsGuard.lockKeys(locked || assistScopeIsCurrent());
    assistWsGuard.hint(I18n.t("双击直选文件夹，Ctrl+V 粘贴路径"));
    /* 占位文案随真源走（本任务口径）：所属画布配了项目根 / 画布目录 → 「跟随所属画布」；
       画布两者都没有、真正用的是应用默认目录时，才在占位里点名默认目录这个来源 ——
       不再让「默认目录」冒充画布目录。 */
    const followsCanvas = live.source === "project" || live.source === "canvas";
    ws.placeholder = assistScopeIsCurrent()
      ? followsCanvas
        ? I18n.t("跟随所属画布")
        : I18n.t("跟随所属画布（本画布未配目录，用应用默认目录）")
      : I18n.t("留空 = 跟随所属画布（项目根 / 画布工作目录）…");
    if (runLock)
      ws.title = withNote(I18n.t("运行中已锁定工作目录，切换画布也不会更改"));
    else if (assistScopeIsCurrent())
      ws.title = withNote(I18n.t("跟随所属画布"));
    else
      ws.title = withNote(
        I18n.t("助手可读写此目录下的文件；留空则跟随所属画布（项目根 / 画布工作目录）"),
      );
  }
  if (br) {
    br.disabled = locked;
    br.hidden = locked;
    /* 句柄可能还没建（本函数在 ws 分支之前就被调用、或 #assistWsInput 不在场）：
       没守卫时不去碰它，避免 undefined.browse */
    if (assistWsGuard) assistWsGuard.browse(() => br.click());
  }
}

function persistAssistUi() {
  if (!S.config) return;
  S.config.assistOpen = !!S.assistOpen;
  S.config.assistLive2d = !!S.assistLive2d;
  S.config.assistPreset = S.assistPreset || AGENT_PRESET_DEFAULT;
  /* 提供商 / 模型 / 思考强度**不在这里落盘**（本次需求 · 单一真源）：它们就是
     「设置 · 默认模型」那三格（config.dsh.provider / model / effort），助手栏改选时
     直接写 dsh.*（见 fillAssistModelControls 与 app-boot.js 的思考强度下拉）。
     S.assist* 只是运行期镜像（长任务等旧入口仍读它），老键在老配置迁移时已删除。 */
  if (S.config.assistProvider !== undefined) delete S.config.assistProvider;
  if (S.config.assistModel !== undefined) delete S.config.assistModel;
  if (S.config.assistEffort !== undefined) delete S.config.assistEffort;
  S.config.assistWorkspace = S.assistWorkspace || "";
  S.config.assistScope =
    S.assistScope === "global" ? "global" : "current";
  /* 与画布无关（Gate B · 助手侧）：全局偏好，与 assistScope 同级落盘 */
  S.config.assistCanvasFree = !!S.assistCanvasFree;
  /* 助手栏「模式」菜单的两枚开关（本轮需求 · 会话为主体）：真源已经挪到会话字段
     st.pure / st.grill（与普通会话同一套），config 里不再留全局键 ——
     老配置上的这两个键读回来也不再用，这里顺手删掉，免得又被当成第二份真源。 */
  if (S.config.assistGrill !== undefined) delete S.config.assistGrill;
  if (S.config.assistPure !== undefined) delete S.config.assistPure;
  S.config.assistW = clampAssistW(S.assistW || 320);
  /* 助手对话已并入会话体系（本轮需求）：正文落在 agent-sessions/<id>.json，
     config 只留「当前指向哪一条」这个指针（清空 = 空串，下次发送才建新的一条）。
     老字段 assistMessages / assistTokenReport 在启动时迁走并删除，这里只做兜底清理 ——
     否则那份旧正文会被整份写回 config.json，形成第二份真源。 */
  S.config.assistSessionId = String(S.assistSessionId || "");
  if (S.config.assistMessages !== undefined) delete S.config.assistMessages;
  if (S.config.assistTokenReport !== undefined) delete S.config.assistTokenReport;
  window.api.configSave(S.config).catch(() => {});
}

const ASSIST_W_MIN = 320;

function clampAssistW(w) {
  const half = Math.max(ASSIST_W_MIN, Math.floor((window.innerWidth || 1200) / 2));
  const n = Math.round(Number(w) || ASSIST_W_MIN);
  return Math.max(ASSIST_W_MIN, Math.min(half, n));
}

function applyAssistWidth(w, persist) {
  S.assistW = clampAssistW(w == null ? S.assistW : w);
  const pane = $("#assistPane");
  if (pane) pane.style.setProperty("--assist-w", S.assistW + "px");
  if (persist !== false && S.config) {
    S.config.assistW = S.assistW;
    window.api.configSave(S.config).catch(() => {});
  }
  /* 拖分界线改栏宽时不发 window.resize：助手栏「模式」菜单开着就跟着重算落点，
     否则宽度变窄后菜单会越过栏右边界（见 placeAssistModeMenu）。 */
  if (typeof placeAssistModeMenu === "function") placeAssistModeMenu();
}

/* 分栏之间的竖分界线（.agent-side-resize / .assist-resize / .ba-resize，样式见 css 对应文件）：
   ① 整条边界都可拖 —— 命中区由 CSS 铺满栏高（top/bottom 0），不是中间那一小段；
   ② 指针移出这条细线 / 移出窗口才松手也断不了线 —— 按下即 setPointerCapture；
   ③ 收尾统一走 finish()，pointerup / pointercancel / 捕获丢失三路都回到干净态（光标、选中、
   监听与 .dragging 一起撤），拖动中只改 CSS 变量 / 样式，松手才落盘一次。 */
function bindSideDividerDrag(opts) {
  const handle = $("#" + opts.id);
  if (!handle || handle._bound) return null;
  handle._bound = true;
  handle.setAttribute("role", "separator");
  handle.setAttribute("aria-orientation", "vertical");
  let dragging = false;
  let startX = 0;
  let startW = 0;
  let pid = null;
  const onMove = (ev) => {
    if (!dragging) return;
    ev.preventDefault();
    /* 起始值与增量分开算（startW + dx）：夹取到边界后仍能原路拖回，
       不会因为「上次被夹住」把后续增量吃掉（体感「拖不动了」）。 */
    opts.apply(startW + (startX - (Number(ev.clientX) || 0)) * opts.sign, false);
  };
  const finish = () => {
    if (!dragging) return;
    dragging = false;
    handle.classList.remove("dragging");
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", finish);
    window.removeEventListener("pointercancel", finish);
    try {
      if (pid != null && handle.hasPointerCapture && handle.hasPointerCapture(pid))
        handle.releasePointerCapture(pid);
    } catch (_) {}
    pid = null;
    opts.apply(opts.current(), true); /* 松手才落盘一次 */
  };
  handle.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    dragging = true;
    startX = Number(ev.clientX) || 0;
    startW = opts.current();
    handle.classList.add("dragging");
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    try {
      pid = ev.pointerId;
      handle.setPointerCapture(pid);
    } catch (_) {}
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  });
  return handle;
}

function bindAssistResize() {
  const handle = bindSideDividerDrag({
    id: "assistResize",
    /* 向左拖 = 变宽 */
    sign: 1,
    current: () => S.assistW || ASSIST_W_MIN,
    apply: (w, persist) => applyAssistWidth(w, persist),
  });
  if (!handle) return;
  window.addEventListener("resize", () => {
    if (S.assistOpen) applyAssistWidth(S.assistW, false);
  });
}

/* ============ 会话左栏（会话列表）宽度：默认最小，可拖拽加宽 ============ */
const AGENT_SIDE_W_MIN = 280;

function clampAgentSideW(w) {
  const half = Math.max(
    AGENT_SIDE_W_MIN,
    Math.floor((window.innerWidth || 1200) / 2),
  );
  const n = Math.round(Number(w) || AGENT_SIDE_W_MIN);
  return Math.max(AGENT_SIDE_W_MIN, Math.min(half, n));
}

function applyAgentSideWidth(w, persist) {
  S.agentSideW = clampAgentSideW(w == null ? S.agentSideW : w);
  const pane = $("#agentPane");
  if (pane) pane.style.setProperty("--agent-side-w", S.agentSideW + "px");
  if (persist !== false && S.config) {
    S.config.agentSideW = S.agentSideW;
    window.api.configSave(S.config).catch(() => {});
  }
  /* 拖这条分界线时会话列是**居中**的：列的位置会跟着变（宽度不变），
     轮次竖条要跟着重新贴回滚动条，否则拖动过程中会与滚动条错开一段。 */
  const list = $("#agentList");
  if (list) {
    try {
      updateHistRail(list);
    } catch (_) {}
  }
}

function bindAgentSideResize() {
  const handle = bindSideDividerDrag({
    id: "agentSideResize",
    /* 向右拖 = 变宽 */
    sign: -1,
    current: () => S.agentSideW || AGENT_SIDE_W_MIN,
    apply: (w, persist) => applyAgentSideWidth(w, persist),
  });
  if (!handle) return;
  /* 双击分界线 = 回到默认（最小）宽度 */
  handle.addEventListener("dblclick", (ev) => {
    ev.preventDefault();
    applyAgentSideWidth(AGENT_SIDE_W_MIN, true);
  });
  /* 窗口变窄时重新夹取，避免左栏挤掉会话内容 */
  window.addEventListener("resize", () =>
    applyAgentSideWidth(S.agentSideW, false),
  );
}

/* ============ 会话正文字号档位（本次需求）：10 档，Ctrl（⌘）+ 滚轮调档 ============
 * 真源只有一份：config.json 的 convFontLevel（0–9 整数，第 1 档 = 0 = 现状最小号）。
 * 视觉只靠一个旋钮 CSS 变量 --conv-scale：写到 <html> 的内联样板上，
 * renderer/css/conv-font.css 里每条会话正文字号都乘算它（var(--conv-scale, 1)）——
 * 变量没设或第 1 档时视觉与改动前逐像素一致，所以升级后不会「莫名变大」。
 * 落盘复用既有链路 window.api.configSave(S.config)（与 persistAssistUi 同一份），
 * 不新增主进程模块、不动 build.json 白名单。 */
const CONV_FONT_SCALES = [1.0, 1.07, 1.13, 1.2, 1.27, 1.33, 1.4, 1.47, 1.53, 1.6];
const CONV_FONT_LEVEL_DEFAULT = 0; /* 第 1 档 */

/* 定位档位：脏值（空串 / null / 非数 / 小数 / 越界）一律归位成 0–9 的整数，不抛错 */
function convFontLevelClamp(n) {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return CONV_FONT_LEVEL_DEFAULT;
  return Math.max(0, Math.min(CONV_FONT_SCALES.length - 1, v));
}

/* 当前档位（读真源；config 还没装载 / 键缺省都算第 1 档） */
function convFontLevelGet() {
  return convFontLevelClamp(S.config ? S.config.convFontLevel : null);
}

/* 应用档位（level 省略 = 取当前真源）：写 --conv-scale + 回写 config；
   persist !== false 才落盘一次 —— 启动那一次传 false，别把刚读盘的结果又写一遍。 */
function applyConvFontLevel(level, persist) {
  const lv = convFontLevelClamp(level == null ? convFontLevelGet() : level);
  if (document.documentElement && document.documentElement.style)
    document.documentElement.style.setProperty(
      "--conv-scale",
      String(CONV_FONT_SCALES[lv]),
    );
  if (S.config) {
    S.config.convFontLevel = lv;
    if (persist !== false) window.api.configSave(S.config).catch(() => {});
  }
  return lv;
}

/* ============ 会话窗滚轮兜底：主会话列两边的空白也能上下滚动会话 ============
 * 会话列 .agent-list 与输入区 .agent-composer 都是「居中定宽」（max-width:820px + margin auto），
 * 窗口一宽，两侧就各剩一条不属于任何滚动容器的空白；滚轮落在那里，浏览器从目标往上找不到
 * 一个可滚的祖先 → 画面纹丝不动（用户体感：会话滚不动，非得把鼠标挪进正文那一窄条）。
 * 这里在 .agent-main 上兜一层：wheel 冒泡到容器时，若「从事件目标到容器」整条祖先链上没有任何
 * 元素能沿该方向继续滚，就把这次位移补给会话列。
 * 三条边界：
 *   ① 内层真能滚的一律交回原生（消息里的代码块 / 思考折叠、计划清单 .at-list、发送队列、
 *      会话左栏列表、输入框……），既不双速也不抢滚动条；
 *   ② 会话列在该方向已经到头就不吞事件（惯性 / 连刷时不至于卡死在半路）；
 *   ③ 跟随底部（_convStick）与列表内滚轮同口径：上翻立刻脱离跟随，滚回底部恢复跟随。 */
const AGENT_WHEEL_LINE_PX = 20; /* deltaMode=lines：一行按 20px 折算 */
const AGENT_WHEEL_MAX_PX = 400; /* 单次位移上限：高刷滚轮 / 触控板一次别跳半屏 */
/* 这些控件上的滚轮有自己的语义（改文本、翻下拉、展开菜单），一律不去接管 */
const AGENT_WHEEL_KEEP_SELECTOR =
  "input, textarea, select, [contenteditable], .agent-menu";

function agentElCanScrollDir(el, dy) {
  if (!el || el.nodeType !== 1 || !dy) return false;
  const max = Number(el.scrollHeight || 0) - Number(el.clientHeight || 0);
  if (!(max > 0)) return false;
  const cs = typeof getComputedStyle === "function" ? getComputedStyle(el) : null;
  if (cs) {
    const oy = String(cs.overflowY || "");
    const ox = String(cs.overflowX || "");
    const scrollable =
      oy === "auto" ||
      oy === "scroll" ||
      oy === "overlay" ||
      /* 只写 overflow-x 时 overflow-y 的「计算值」仍是 visible，但实际会被当作 auto 滚动 */
      (oy === "visible" &&
        (ox === "auto" || ox === "scroll" || ox === "overlay"));
    if (!scrollable) return false;
  }
  const top = Number(el.scrollTop) || 0;
  return dy < 0 ? top > 0 : top < max - 1;
}

/* 祖先链上第一个能自己消化这次滚轮的容器（走到 host 为止，host 之外不算） */
function agentWheelNativeOwner(el, host, list, dy) {
  for (let n = el; n && n !== host; n = n.parentElement) {
    if (!n || n.nodeType !== 1) continue;
    /* 落在会话列自己身上（正文、气泡、列表内边距）：原生就会滚它，别再叠一次位移 */
    if (n === list) return n;
    if (agentElCanScrollDir(n, dy)) return n;
  }
  return null;
}

function agentWheelPixels(ev, list) {
  const dy = Number(ev && ev.deltaY) || 0;
  if (!dy) return 0;
  const mode = Number(ev.deltaMode) || 0; /* 0=px 1=lines 2=pages */
  let px = dy;
  if (mode === 1) px = dy * AGENT_WHEEL_LINE_PX;
  else if (mode === 2)
    px = dy * Math.max(80, Number(list && list.clientHeight) || 200);
  return Math.max(-AGENT_WHEEL_MAX_PX, Math.min(AGENT_WHEEL_MAX_PX, px));
}

function bindAgentPaneWheelScroll() {
  const pane = $("#agentPane");
  const host = (pane && pane.querySelector(".agent-main")) || pane;
  if (!host || host._agentWheelBound) return;
  host._agentWheelBound = true;
  host.addEventListener(
    "wheel",
    (ev) => {
      if (!ev || ev.defaultPrevented) return;
      /* 缩放（Ctrl+滚轮）与带修饰键的组合键不动 */
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const dy = Number(ev.deltaY) || 0;
      if (!dy) return;
      const t = ev.target;
      if (!t || t.nodeType !== 1) return;
      if (typeof t.closest === "function" && t.closest(AGENT_WHEEL_KEEP_SELECTOR))
        return;
      const list = $("#agentList");
      if (!list || (list.style && list.style.display === "none")) return;
      if (agentWheelNativeOwner(t, host, list, dy)) return; /* ① 交回原生 */
      if (!agentElCanScrollDir(list, dy)) return; /* ② 到头就别吞事件 */
      const px = agentWheelPixels(ev, list);
      if (!px) return;
      ev.preventDefault();
      if (typeof bindConvStick === "function") bindConvStick(list);
      const before = Number(list.scrollTop) || 0;
      const prevStick = convStickOf(list);
      if (px < 0) markConvStick(list, false);
      setConvScrollTop(list, before + px);
      if (px > 0) {
        if (isScrollNearBottom(list, CONV_STICK_SLACK)) markConvStick(list, true);
      } else if (typeof requestAnimationFrame === "function") {
        /* 与列表内滚轮同款兜底：这一帧其实没动，就不改用户原本的跟随意图 */
        requestAnimationFrame(() => {
          if ((Number(list.scrollTop) || 0) === before)
            markConvStick(list, prevStick);
        });
      }
    },
    { passive: false },
  );
}

/* ============ Ctrl（⌘）+ 滚轮：调「会话正文字号」档位（10 档 · 0–9） ============
 * 为什么必须在这里接手：上面 bindAgentPaneWheelScroll 对带 Ctrl / ⌘ 的滚轮**直接早退**
 * （「缩放（Ctrl+滚轮）与带修饰键的组合键不动」那一句），所以这个宿主里 Ctrl+滚轮原本
 * 什么也不做；而 Chromium 自带的 Ctrl+滚轮会把**整个界面**连菜单带画布一起放大 ——
 * 用户要的显然不是这个。三条口径：
 *   ① 只认 Ctrl（mac 上 ⌘）：其它滚轮一律放行，照旧交给滚动兜底 / 原生；
 *   ② 挡掉整页缩放：cancelable 时 preventDefault()（这是关掉 Chromium 页面缩放的唯一
 *      办法），再 stopPropagation，让更外层（document 上的画布滚轮路由等）看不到这一笔；
 *   ③ 一格一档：实格滚轮（Chromium 上一格 ≈ 100px，或 deltaMode=lines / pages）按符号
 *      走一档；触控板捏合那种小 delta 交给累加器，攒够 CONV_FONT_WHEEL_ACC 再折一档 ——
 *      两者都夹在 0–9（第 1 档 = 0 = 现状，见前面的 applyConvFontLevel）。
 *      方向沿用浏览器 / 编辑器的习惯：**上滚放大、下滚缩小**
 *      （wheel 的 deltaY 向下为正，所以 deltaY < 0 ⇒ 档位 +1）。
 * 改档后弹一枚 900ms 自动消失的 pill（字号 3/10），并把滚动位置还原一次：字号一变正文
 * 重排，不补这一步读者会被莫名其妙甩到别处。 */
const CONV_FONT_WHEEL_NOTCH = 40; /* |deltaY|（px 口径）≥ 它 = 一次实格滚轮，一格一档 */
const CONV_FONT_WHEEL_ACC = 100; /* 细粒度 delta（触控板捏合）攒够这么多折一档 */
const CONV_FONT_HUD_MS = 900; /* 档位提示存活时长 */

let _convFontHudEl = null;
let _convFontHudTimer = 0;

/* 右下角档位提示：DOM 由本函数现建（全站只一枚，重复调档复用、只刷新计时），
   外观在 css/conv-font.css 的 .conv-font-hud，文案走 I18n.t。 */
function convFontHudShow(host, level) {
  if (typeof document === "undefined" || !document.body) return null;
  const lv = convFontLevelClamp(level);
  let el = _convFontHudEl;
  if (!el || !el.isConnected) {
    el = document.createElement("div");
    el.className = "conv-font-hud";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    el.title = I18n.t("Ctrl + 滚轮调整会话正文字号");
    document.body.appendChild(el);
    _convFontHudEl = el;
  }
  el.textContent = I18n.t("字号 {n}/10", { n: lv + 1 });
  /* 贴「会话列」的右下角（不是窗口右下角）：把可见矩形换算成 fixed 坐标 —— 既不用给
     .agent-main 加 position: relative（那会改掉别处绝对定位元素的包含块），也不会被列的
     overflow: hidden 裁掉。列不可见（切走视图 / 量不到尺寸）时退回窗口右下角。 */
  let area = null;
  for (const node of [$("#agentList"), host]) {
    if (!node || !node.getBoundingClientRect) continue;
    const r = node.getBoundingClientRect();
    if (r.width > 40 && r.height > 40) {
      area = r;
      break;
    }
  }
  const inset = 18;
  const x = area
    ? area.right - inset
    : (Number(window.innerWidth) || 0) - inset;
  const y = area
    ? area.bottom - inset
    : (Number(window.innerHeight) || 0) - inset;
  el.style.left = Math.round(x) + "px";
  el.style.top = Math.round(y) + "px";
  el.classList.add("is-on");
  if (_convFontHudTimer) clearTimeout(_convFontHudTimer);
  _convFontHudTimer = setTimeout(() => {
    _convFontHudTimer = 0;
    if (_convFontHudEl) _convFontHudEl.classList.remove("is-on");
  }, CONV_FONT_HUD_MS);
  return el;
}

/* 滚动锚点：改字号前后各量一次，把读者按在原地 —— 本来贴底（跟随）就滚回底，
   否则按 scrollTop / scrollHeight 的比例保位。复用 app.js 的 convStickOf /
   isScrollNearBottom / setConvScrollTop / markConvStick，不另造一套滚动逻辑。 */
function convFontAnchorTake() {
  const list = $("#agentList");
  if (!list || !list.isConnected) return null;
  if (list.style && list.style.display === "none") return null;
  const top = Number(list.scrollTop) || 0;
  const height = Number(list.scrollHeight) || 0;
  return {
    list,
    stick: convStickOf(list) && isScrollNearBottom(list, CONV_STICK_SLACK),
    ratio: height > 0 ? top / height : 0,
  };
}

function convFontAnchorRestore(anchor) {
  if (!anchor || !anchor.list || !anchor.list.isConnected) return;
  const list = anchor.list;
  const run = () => {
    if (!list.isConnected) return;
    if (typeof bindConvStick === "function") bindConvStick(list);
    if (anchor.stick) {
      markConvStick(list, true);
      setConvScrollTop(list, list.scrollHeight);
      return;
    }
    const height = Number(list.scrollHeight) || 0;
    const max = Math.max(0, height - (Number(list.clientHeight) || 0));
    const top = Math.min(max, Math.max(0, anchor.ratio * height));
    markConvStick(list, false);
    setConvScrollTop(list, top);
  };
  /* 等下一帧：字号一改，文本重排的最终高度要等布局跑完才准 */
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
  else run();
}

function bindConvFontWheel() {
  const pane = $("#agentPane");
  const host = (pane && pane.querySelector(".agent-main")) || pane;
  if (!host || host._convFontWheelBound) return;
  host._convFontWheelBound = true;
  /* 细粒度 delta 的累加器：只活在这条闭包里，不串到别的滚轮逻辑 */
  let acc = 0;
  let lastSign = 0;
  /* 一次滚轮事件折算成「走几档」：±1 或 0 */
  const stepOf = (ev) => {
    const dy = Number(ev && ev.deltaY) || 0;
    if (!dy) return 0;
    const mode = Number(ev.deltaMode) || 0;
    let px = dy;
    if (mode === 1) px = dy * AGENT_WHEEL_LINE_PX;
    else if (mode === 2) px = dy * Math.max(80, Number(host.clientHeight) || 200);
    /* 方向与浏览器 / 编辑器一致：上滚（deltaY < 0）= 放大 = 档位变大，
       下滚（deltaY > 0）= 缩小 = 档位变小 */
    const sign = px < 0 ? 1 : -1;
    /* 方向一翻就清账：免得「上两格、下三格」攒成一次错位的档位 */
    if (sign !== lastSign) {
      acc = 0;
      lastSign = sign;
    }
    /* 实格滚轮：一格一档，不进累加器 */
    if (Math.abs(px) >= CONV_FONT_WHEEL_NOTCH) {
      acc = 0;
      return sign;
    }
    acc += px;
    if (Math.abs(acc) < CONV_FONT_WHEEL_ACC) return 0;
    acc = 0;
    return sign;
  };
  host.addEventListener(
    "wheel",
    (ev) => {
      if (!ev || !(ev.ctrlKey || ev.metaKey) || ev.altKey) return;
      /* 先挡缩放：不 preventDefault 的话 Chromium 会先把整个界面放大一遍 */
      if (ev.cancelable) ev.preventDefault();
      ev.stopPropagation();
      const step = stepOf(ev);
      if (!step) return;
      const before = convFontLevelGet();
      const next = convFontLevelClamp(before + step);
      if (next === before) {
        /* 已经顶到最大 / 最小：不写盘、不动滚动，只回显一次读数
           （否则用户会以为手势没生效） */
        convFontHudShow(host, before);
        return;
      }
      const anchor = convFontAnchorTake();
      const lv = applyConvFontLevel(next, true);
      convFontHudShow(host, lv);
      convFontAnchorRestore(anchor);
    },
    { passive: false },
  );
}

function setAssistOpen(on, persist) {
  S.assistOpen = !!on;
  const layout = $("#layout");
  if (layout) layout.classList.toggle("assist-open", S.assistOpen);
  if (S.assistOpen) applyAssistWidth(S.assistW, false);
  if (persist !== false) persistAssistUi();
  if (S.assistOpen) renderAssistPanel();
}

function setAssistLive2d(on, persist) {
  S.assistLive2d = !!on;
  const layout = $("#layout");
  if (layout) layout.classList.toggle("assist-live2d-on", S.assistLive2d);
  const box = $("#assistLive2d");
  if (box) box.hidden = !S.assistLive2d;
  if (persist !== false) persistAssistUi();
}

function toggleAssist() {
  setAssistOpen(!S.assistOpen);
}

function toggleAssistLive2d() {
  setAssistLive2d(!S.assistLive2d);
}

/* 画布助手：供应商 / 模型下拉（与智能会话同款数据源） */
function fillAssistModelControls() {
  const provSel = $("#assistProvSel");
  const modelSel = $("#assistModelSel");
  if (!provSel || !modelSel) return;
  const addOpt = (sel, value, label) => {
    const o = document.createElement("option");
    o.value = value;
    o.textContent = label;
    sel.appendChild(o);
  };
  /* 每次从当前配置读取，避免首次绑定时的空目录快照。
     dshProvider() 的 models 已过白 / 黑名单；停用的服务商由 dshProvider / mtnodePiProviders
     过滤掉，因此这里不会出现任何停用服务商。 */
  const modelsFor = (prov) => {
    const catalog = S.providerCatalog || {
      deepseek: [
        { id: "deepseek-flash", name: "DeepSeek-V4.1-Flash", input: ["text", "image"] },
        { id: "deepseek-v4-pro", name: "DeepSeek-V4-Pro", input: ["text"] },
      ],
      piai: [],
    };
    if (prov === "deepseek-official") {
      const dpNow = dshProvider();
      if (dpNow && Array.isArray(dpNow.models) && dpNow.models.length)
        return dpNow.models.map((m) => ({ id: String(m), name: "" }));
      return (catalog.deepseek || []).map((m) => ({ id: m.id, name: m.name }));
    }
    const mp = mtnodePiProviders().find((x) => "mtnode_" + x.route === prov);
    return ((mp && mp.models) || []).map((id) => ({ id, name: "" }));
  };
  const fillModels = (prov) => {
    const items = modelsFor(prov);
    /* 回显这条助手会话自己的模型（共识 q7 · 会话字段是唯一真源）：会话还没有模型时才
       回落到「设置 · 默认模型」；存的模型不在该家清单里（老配置 / 刚换过服务商）
       就回落到该家第一只。 */
    let cur = assistOpt("model");
    if (!cur || !items.some((x) => x.id === cur)) cur = dshDefaultModelValue();
    modelSel.innerHTML = "";
    if (!items.length) {
      addOpt(modelSel, "", I18n.t("（无可用模型）"));
      modelSel.value = "";
      S.assistModel = "";
      return;
    }
    const vis = new Set(visionModelsForProvider(prov).map((m) => m.id));
    for (const m of items) addOpt(modelSel, m.id, modelLabel(m, vis));
    modelSel.value = cur;
    S.assistModel = cur;
  };
  const mtnode = mtnodePiProviders();
  const dp = dshProvider();
  let curProv = assistOpt("provider");
  if (!curProv) curProv = dshDefaultProviderRoute() || "deepseek-official";
  /* 官方路由对应的 DeepSeek 服务商被停用时，这条整体不列（与节点设置 / 会话菜单同口径） */
  const dsOk =
    typeof deepseekRouteSelectable === "function"
      ? deepseekRouteSelectable(S.config)
      : true;
  /* 先清空再重建：这个函数每刷新一次助手栏都会跑（切会话 / 切语言 / 改配置），
     原来只 append 不清空，选项就一轮一轮叠起来 —— 用户看到的就是「供应商列表里
     同一家反复出现很多次」。模型下拉那边一直是 innerHTML="" 后再填，这里对齐。 */
  provSel.innerHTML = "";
  if (dsOk)
    addOpt(provSel, "deepseek-official", (dp && dp.name) || I18n.t("DeepSeek 官方"));
  for (const p of mtnode) addOpt(provSel, "mtnode_" + p.route, p.name);
  if (![...provSel.options].some((o) => o.value === curProv)) {
    curProv = preferredAgentProviderRoute();
  }
  provSel.value = curProv;
  S.assistProvider = curProv;
  fillModels(curProv);
  provSel.onchange = () => {
    /* 改服务商 = 先改**这条会话**（共识 q7 唯一真源），同时同步“设置 · 默认模型”的
       提供商（其它入口仍以它为新建会话的播种值）；模型清空后回落到该家第一只 */
    const pv = String(provSel.value || "");
    assistOptSet("provider", pv);
    assistOptSet("model", "");
    S.config.dsh.provider = pv;
    S.config.dsh.model = "";
    fillModels(pv);
    persistAssistUi();
  };
  modelSel.onchange = () => {
    const mv = String(modelSel.value || "");
    assistOptSet("model", mv);
    S.config.dsh.model = mv;
    if (!String(S.config.dsh.provider || "").trim()) {
      const pv2 = String(provSel.value || "");
      S.config.dsh.provider = pv2;
      assistOptSet("provider", pv2);
    }
    persistAssistUi();
  };
}

function fillAssistScopeControl() {
  const sel = $("#assistScopeSel");
  if (!sel) return;
  const curName =
    (S.wf && String(S.wf.name || "").trim()) || I18n.t("未命名画布");
  const v = S.assistScope === "global" ? "global" : "current";
  sel.innerHTML = "";
  const optCur = document.createElement("option");
  optCur.value = "current";
  optCur.textContent = I18n.t("当前画布") + " · " + curName;
  const optG = document.createElement("option");
  optG.value = "global";
  optG.textContent = I18n.t("全局");
  sel.appendChild(optCur);
  sel.appendChild(optG);
  sel.value = v;
  sel.disabled = !!S.assistRunning;
}

function updateAssistScopeChrome() {
  const scopeCurrent = assistScopeIsCurrent();
  /* 「拷问需求」那枚状态小字**已按本次需求撤掉**（会话侧那枚 chip 也一并撤了）：
     这一档开关本身仍在「模式」菜单里（助手栏那只是 assistGrill，见 assistModeEntries）。
     这行小字因此只报**作用范围** —— 它本来就在报同一件事的另一半。 */
  const sub = document.querySelector("#assistPane .assist-sub");
  if (sub) {
    sub.textContent = scopeCurrent
      ? I18n.t("仅当前画布")
      : I18n.t("可见全局状态");
  }
  paintAssistModeChip();
}
/* 助手栏头部那枚「拷问需求」小字的画法**已按本次需求撤掉**（连着会话侧那枚 chip 一起：
   用户口径「撤掉这两处提示」，功能本身保留在模式菜单里）—— 回归口径见
   test/smoke-grill-mode.js [4][6]：那两处标记与它们的样式都不许再冒出来。 */

/* 助手侧「与画布无关」按钮已随本次需求移除（改为按消息自动判定，见 agentCanvasTurnRelated）：
   原来这里那个 updateAssistCanvasFreeChrome()（回显按钮开启态 + tooltip）一并删掉。
   S.assistCanvasFree / S.config.assistCanvasFree 仍按旧位落盘 —— 老存档读回来不报错，
   但本轮起不再读它（运行时的判据只有一条：这轮消息跟画布有没有关）。 */

/* 助手栏「预设」下拉的档位清单：吃 app.js 的 AGENT_PRESETS 真源（**表序 = 菜单序，
   第一档就是默认档**），不再由 index.html 写死一份漏档的旧名单（旧清单只有 4 项、
   叫「通用助手 / 精简执行 / 代码专家 / Cordis 插件开发」，既没有思维精简，档位名也
   与别三处不一致）。按「语言 + 档位序列」做指纹：切语言或档位表变动才重建。 */
function syncAssistPresetOptions(sel) {
  if (!sel || typeof document === "undefined" || !document.createElement) return;
  if (
    typeof AGENT_PRESETS === "undefined" ||
    !Array.isArray(AGENT_PRESETS) ||
    !AGENT_PRESETS.length
  )
    return;
  const loc = I18n && I18n.getLocale ? I18n.getLocale() : "";
  const sig = loc + "|" + AGENT_PRESETS.map((p) => p.id).join(",");
  if (sel.dataset && sel.dataset.presetSig === sig && sel.options && sel.options.length)
    return;
  const keep = sel.value;
  sel.textContent = "";
  for (const p of AGENT_PRESETS) {
    const o = document.createElement("option");
    o.value = p.id;
    o.textContent = I18n.t(p.labelKey);
    if (p.hint) o.title = I18n.t(p.hint);
    sel.appendChild(o);
  }
  if (sel.dataset) sel.dataset.presetSig = sig;
  /* 原来选中的档还在表里就留着（重建后 value 会被清掉，且 minimal 如今是第一档） */
  if (keep && sel.options && sel.options.length) {
    for (const o of sel.options) if (o.value === keep) { sel.value = keep; break; }
  }
}

/* ── 助手栏「上下文压缩」档位下拉（本次需求：放在「思考强度」下一行）──────────────
   与「设置 · 智能能力 · 上下文压缩」**同一份值**：真源 S.config.dsh.compact
   （{enabled, tier, customTriggerTokens}，由 main.js 的 syncCompactPolicy 落进 dsh 组合的
   compaction-basic 行，见 dsh-compact-policy.js）—— 这里只是同一份设置的一个人口，
   不另立真源、不另存一份。档位清单 / 归一 / 档位词条都来自 renderer/app-dsh-compact.js
   （与设置面板共用的那一小份真源）；「关闭」= enabled:false（仍在档位上保留用户选的 tier，
   再打开时回到原档）。写回（下面这几个 apply*）只住在这一份文件里：设置面板与会话菜单
   都调它们，保证落盘 / 提示 / 侧控件同步只有一条链。 */

/* 自定义档那一组数字填写的显示态（三处入口共用同一段口径）：
   **只有「压缩开着 + 档位 = 自定义」才露出**（本次共识）—— 关闭 / 低 / 中 / 晚都不显示这些数，
   那些档位一律按档位默认（见 app-dsh-compact.js 的生效函数与 dsh-compact-policy.js 的归一）。
   一组共三行：自定义触发线 + 保留原文 + 摘要上限；隐藏时输入框一并 disabled，键盘也够不到。
   宿主元素按 id 找（助手栏 #assistCompactCustom / #assistCompactRetainRow / #assistCompactSummaryRow；
   #assistCompactCustomSet 是设置面板时期留下的旧 id，找不到就跳过）。 */
function syncCompactSideControls(tier, enabled) {
  /* 沙箱（smoke）里可能只给了部分 document 能力：没有 getElementById 就当作没有侧控件 */
  if (typeof document === "undefined" || !document.getElementById) return;
  const on = (enabled === undefined ? true : enabled !== false) && String(tier) === "custom";
  ["assistCompactCustom", "assistCompactCustomSet", "assistCompactRetainRow", "assistCompactSummaryRow"].forEach((id) => {
    const box = document.getElementById(id);
    if (!box) return;
    box.hidden = !on;
    const inp = box.querySelector ? box.querySelector("input") : null;
    if (inp) inp.disabled = !on;
  });
}

/* 档位清单按「语言」重建（档名要走词条），回显取当前生效值 */
function syncAssistCompactOptions(sel) {
  if (!sel || typeof document === "undefined" || !document.createElement) return;
  const loc = I18n && I18n.getLocale ? I18n.getLocale() : "";
  if (sel.dataset && sel.dataset.compactSig !== loc) {
    sel.textContent = "";
    for (const pair of ASSIST_COMPACT_OPTIONS) {
      const o = document.createElement("option");
      o.value = pair[0];
      o.textContent = I18n.t(pair[1]);
      sel.appendChild(o);
    }
    if (sel.dataset) sel.dataset.compactSig = loc;
  }
  /* 用户正在选的时候不回写（否则下拉会被自己关掉） */
  if (document.activeElement === sel) return;
  const cp = compactPolicyOf(S.config);
  sel.value = cp.enabled === false ? "off" : cp.tier;
  syncCompactSideControls(cp.tier, cp.enabled !== false);
}

/* 自定义触发线输入框的回填：只回填「当前值」，正在输入时不打断（焦点在框里就跳过，
   否则用户敲到一半会被自己的回填覆盖）。 */
function syncCompactCustomInput(input) {
  if (!input || typeof document === "undefined" || !document.createElement) return;
  if (document.activeElement === input) return;
  const cp = compactPolicyOf(S.config);
  input.value = String(cp.customTriggerTokens);
}

/* 写回：与设置面板同一份落盘链（persistAssistUi → configSave → main.js 的
   syncCompactPolicy 改写组合行；生效时机 = 下一个新会话）。
   这里只收**档位 id**（off / frugal / mid / late / custom）：选「关闭」时保留用户原来那一档
   （再打开回到原档），选「自定义」时沿用已存的自定义触发线（没存过 = 100k）。
   自定义触发线的数值写回走 applyAssistCompactTrigger（数字与档位分开，免得把 "100000"
   这种数字串当成档位）。 */
function applyAssistCompactChoice(v) {
  if (!S.config) return;
  const cur = compactPolicyOf(S.config);
  const next = String(v || "");
  const isFixed = COMPACT_FIXED_TIERS.indexOf(next) >= 0 || next === "custom";
  const tier = isFixed ? next : cur.tier;
  /* 切档位**不清空**两个「压缩后大小」的自定义值（本次共识：非自定义档本来就不认它们，
     一律按档位默认；留着才能在切回「自定义」时原样回填，用户不用重填一遍）。
     写回仍用 compactPolicyOf 读出的原值，避免把配置里的旧值顺手写成 null。 */
  if (!S.config.dsh) S.config.dsh = {};
  S.config.dsh.compact = {
    enabled: next !== "off",
    tier,
    customTriggerTokens: cur.customTriggerTokens,
    retainTokens: cur.retainTokens,
    summaryMaxTokens: cur.summaryMaxTokens,
  };
  persistAssistUi();
  /* 各处入口当场同步侧控件（自定义档那一组数字的显隐 + 两个体积输入框的回显） */
  syncCompactSideControls(tier, next !== "off");
  syncCompactLimitInputs();
  /* 提示语**不点名哪一只界面**（这一份写回链有三个入口：助手栏下拉、会话「模型」菜单
     与设置面板），否则从会话改完会收到一句「助手栏…」的错话。 */
  toast(
    next === "off"
      ? I18n.t("上下文压缩已关闭（下一个新会话生效）")
      : I18n.t("上下文压缩时机已更新（下一个新会话生效）"),
    "ok",
  );
}

/* 写回自定义触发线（数字）：越界即**拒绝**并提示（不落到配置里），合规则写进
   S.config.dsh.compact.customTriggerTokens 并把档位切到 custom。返回 true = 已写入。 */
function applyAssistCompactTrigger(raw) {
  if (!S.config) return false;
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n) || n < COMPACT_CUSTOM_MIN || n > COMPACT_CUSTOM_MAX) {
    toast(I18n.t("自定义触发线要填 100k – 500k 之间的整数。"), "warn");
    return false;
  }
  const cur = compactPolicyOf(S.config);
  if (!S.config.dsh) S.config.dsh = {};
  S.config.dsh.compact = {
    enabled: cur.enabled !== false,
    tier: "custom",
    customTriggerTokens: n,
    /* 两个体积值原样带过去（改触发线不该顺手把用户填的压缩后大小清掉） */
    retainTokens: cur.retainTokens,
    summaryMaxTokens: cur.summaryMaxTokens,
  };
  persistAssistUi();
  syncCompactSideControls("custom", cur.enabled !== false);
  toast(I18n.t("自定义触发线已更新（下一个新会话生效）"), "ok");
  return true;
}

/* 写回「压缩后的大小」两个可调量（本次需求）：
     kind = "retain"（保留的最近原文 token）| "summary"（摘要输出上限 token）
     空值 / 0 = 清空覆盖，回到跟随档位默认（consensus：不填就跟随档位）；
     越界**拒绝并提示**，框里的值由调用方回填成当前生效值。返回 true = 已写入。 */
function applyAssistCompactLimit(kind, raw) {
  if (!S.config) return false;
  const isRetain = String(kind) === "retain";
  const min = isRetain ? COMPACT_RETAIN_MIN : COMPACT_SUMMARY_MIN;
  const max = isRetain ? COMPACT_RETAIN_MAX : COMPACT_SUMMARY_MAX;
  const blank = raw === null || raw === undefined || String(raw).trim() === "";
  const n = blank ? null : Math.round(Number(raw));
  if (!blank && (!Number.isFinite(n) || n < min || n > max)) {
    toast(
      isRetain
        ? I18n.t("保留原文要填 4K – 128K 之间的整数（留空 = 跟随档位）。")
        : I18n.t("摘要上限要填 4K – 256K 之间的整数（留空 = 跟随档位）。"),
      "warn",
    );
    return false;
  }
  const cur = compactPolicyOf(S.config);
  if (!S.config.dsh) S.config.dsh = {};
  S.config.dsh.compact = {
    enabled: cur.enabled !== false,
    tier: cur.tier,
    customTriggerTokens: cur.customTriggerTokens,
    retainTokens: isRetain ? n : cur.retainTokens,
    summaryMaxTokens: isRetain ? cur.summaryMaxTokens : n,
  };
  persistAssistUi();
  syncCompactLimitInputs();
  toast(
    n === null
      ? I18n.t("已跟随档位默认（下一个新会话生效）")
      : I18n.t("压缩后大小已更新（下一个新会话生效）"),
    "ok",
  );
  return true;
}

/* 两个体积输入框的回填（助手栏那一对；会话菜单里的框每次开菜单重建，不用回填）：
   空字符串 = 跟随档位（占位符里写着当前档位默认值），有值 = 用户覆盖。正在输入时不打断。 */
function syncCompactLimitInputs() {
  if (typeof document === "undefined" || !document.getElementById) return;
  const pair = [
    ["assistCompactRetainInput", compactRetainEffectiveOf(S.config)],
    ["assistCompactSummaryInput", compactSummaryEffectiveOf(S.config)],
  ];
  for (const [id, eff] of pair) {
    const inp = document.getElementById(id);
    if (!inp) continue;
    const def = String(eff.tokens);
    if (inp.dataset) inp.dataset.tierDefault = def;
    inp.placeholder = def;
    if (document.activeElement === inp) continue;
    const cp = compactPolicyOf(S.config);
    const custom = id === "assistCompactRetainInput" ? cp.retainTokens : cp.summaryMaxTokens;
    inp.value = custom === null ? "" : String(custom);
  }
}

function renderAssistPanel(opts) {
  const list = $("#assistList");
  if (!list) return;
  const stickCap = captureConvStick(list, opts && opts.forceStick);
  list.innerHTML = "";
  const bst = assistBoundSession();
  /* 正文 / 运行态 / 运行键全部取自同一条会话（本轮需求 · 单一根源）：助手栏看到的
     内容与左栏、会话视图是同一份，渲染口径也同一套（下方折组 + 200 条窗口）。 */
  const msgs = assistMsgs();
  const rk = assistRunKeyOf(bst);
  const liveRun = bst ? sessionIsRunning(bst) : !!S.assistRunning;
  const scopeCurrent = assistScopeIsCurrent();
  if (!msgs.length && !liveRun) {
    const empty = document.createElement("div");
    empty.className = "assist-empty";
    /* 空态与原生会话同一句主语（「选择一个工作区开始…」），后面只多一行本栏能力说明：
       两处读起来是同一套话，助手栏不再自己另写一段长文案。 */
    const main = document.createElement("p");
    main.className = "assist-empty-main";
    main.textContent = I18n.t("选择一个工作区开始，直接描述你要完成的任务。");
    const note = document.createElement("p");
    note.className = "assist-empty-note";
    note.textContent = scopeCurrent
      ? I18n.t("当前工作范围是本画布：我能查看并修改这张画布的节点与配置，改图前会先请你确认。")
      : I18n.t("工作范围是全局：我能查看所有画布，也可参考其他画布；改图或删画布前会先请你确认。");
    empty.appendChild(main);
    empty.appendChild(note);
    list.appendChild(empty);
  }
  /* 消息逐条渲染（用户消息下方的「↶ 回滚」入口已随会话轮次回滚功能一并移除）。
     与会话视图完全同构（共识 q3）：可见窗口 = 最近 AGENT_MAX_VISIBLE_ITEMS 条（含分段），
     最前端一行「显示更早内容」按 st._visItems 展开；手动压缩留下的折组用同一份
     st.foldOpen 收起 / 展开。窗宽不同，内容与交互一致。 */
  const slice = bst
    ? agentEntrySlice(bst)
    : { start: 0, skip: 0, msgs, total: msgs.length, shown: msgs.length, vis: msgs.length };
  const hiddenEntries = Math.max(0, (slice.total || 0) - (slice.shown || 0));
  if (bst && hiddenEntries > 0) {
    const loadRow = document.createElement("div");
    loadRow.className = "agent-load-earlier";
    const btn = document.createElement("button");
    btn.textContent = I18n.t("显示更早内容（已折叠 {n} 条）", { n: hiddenEntries });
    btn.title = I18n.t("每个会话最多同时渲染 200 条，点击展开更早的 200 条");
    btn.addEventListener("click", () => {
      bst._visItems = slice.vis + AGENT_LOAD_MORE_ITEMS;
      renderAssistPanel();
    });
    loadRow.appendChild(btn);
    list.appendChild(loadRow);
  }
  const foldSeen = Object.create(null);
  const foldCollapsed = Object.create(null);
  let foldBox = null;
  const renderMsgs = bst ? slice.msgs : msgs;
  const start = bst ? slice.start : 0;
  for (let i = start; i < renderMsgs.length; i++) {
    const m = renderMsgs[i];
    const gid = bst && m && m._fold ? String(m._fold) : "";
    if (!gid) foldBox = null;
    if (gid) {
      if (!foldSeen[gid]) {
        foldSeen[gid] = 1;
        const rec = compactRecOf(bst, gid);
        const open = !!(bst.foldOpen && bst.foldOpen[gid]);
        try {
          list.appendChild(
            agentFoldRowEl(
              bst,
              gid,
              (rec && rec.count) || agentFoldCountOf(slice.msgs, gid),
              rec && rec.at,
              open,
            ),
          );
        } catch (_) {}
        foldBox = null;
        if (!open) {
          foldCollapsed[gid] = 1;
          continue;
        }
        foldBox = document.createElement("div");
        foldBox.className = "agent-fold-body";
        list.appendChild(foldBox);
      } else if (foldCollapsed[gid]) {
        continue;
      }
    }
    try {
      (foldBox || list).appendChild(
        dshMsgBlock(m, (bst && bst.id) || "assist", i, {
          segFrom: i === start ? slice.skip : 0,
        }),
      );
    } catch (e) {
      /* 单条消息坏数据不拖垮整表：跳过并留痕，避免列表停在旧消息处、新消息永远不出现 */
      try {
        console.error("assist 消息渲染失败: idx=" + i, e);
      } catch (_) {}
    }
  }
  if (liveRun) {
    const row = document.createElement("div");
    row.className = "dsh-msg dsh-ai";
    const head = document.createElement("div");
    head.className = "dsh-msg-head";
    const role = document.createElement("span");
    role.className = "dsh-role live";
    role.textContent = I18n.t("AI · 运行中");
    head.appendChild(role);
    row.appendChild(head);
    /* ── 分段渲染优先（本次修复）：思考一行摘要条、正文 / 工具按发生顺序就地内联 ──
       过去这里固定是「一整块思考 + 一整块工具 + 一整块正文」：中途写出来的说明全被拼到
       最底下那一块里（越跑越长），思考也被它顶到视野之外 —— 用户报的「思考未显示、
       中途内容累计到了底部」就是这么来的。现在直接走会话视图那同一个渲染器
       （agentLiveSegsEl：思考 = 一行可点开的摘要条，点开在弹窗里读），两栏一字不差。
       没有分段轨迹（老网关 / 非会话运行）时仍退回下面那套整段文本。 */
    const segItems = bst ? agentChatSegItems(bst) : null;
    /* 相位判定用的段表：分段那支直接用轨迹；非分段那支没有发生顺序，用累积缓冲
       合成一份最小段表（见 dshLiveItemsOf），只为算文案，不参与绘制。 */
    let liveItems = segItems;
    if (segItems) {
      const sig = [
        agentThinkShown(bst) ? "t1" : "t0",
        typeof dshTranscriptViewFor === "function" ? dshTranscriptViewFor(bst) : "",
      ].join("|");
      if (!bst._assistLiveBox || bst._assistLiveSig !== sig) {
        bst._assistLiveBox = document.createElement("div");
        bst._assistLiveSig = sig;
      }
      const segBox = bst._assistLiveBox;
      segBox.className = "dsh-msg-body dsh-msg-segs";
      try {
        agentLiveSegsEl(segBox, bst, null, segItems);
      } catch (_) {
        segBox.textContent = "";
      }
      dshAssistLiveIdsStrip(segBox);
      row.appendChild(segBox);
    } else {
      const think = document.createElement("div");
      think.className = "dsh-think-live";
      think.id = "assist-think";
      /* 思考 / 正文都按**这条会话的运行键**取（与左侧会话视图同一个 trace 源），
         所以两边流式显示的字一字不差。 */
      think.textContent = traceThinkDisplay(
        rk,
        (S.thinking && S.thinking[rk] && S.thinking[rk][0]) ||
          (bst ? agentThinkText(bst, null) : "") ||
          "",
      );
      row.appendChild(think);
      const tools = document.createElement("div");
      tools.className = "dsh-tools";
      tools.id = "assist-tools";
      const liveTools =
        (bst && Array.isArray(bst._liveTools) && bst._liveTools) ||
        S.assistLiveTools ||
        [];
      for (const t of liveTools) tools.appendChild(dshToolDetailsEl(t, true, rk));
      row.appendChild(tools);
      const body = document.createElement("div");
      body.className = "dsh-msg-body dsh-stream";
      body.id = "assist-stream";
      body.textContent = traceSayDisplay(
        rk,
        (bst && bst._pending) || S.assistPending || "",
      );
      row.appendChild(body);
      liveItems = dshLiveItemsOf(liveTools, think.textContent, body.textContent);
    }
    /* 尾部运行指示（本次需求）：与会话视图 / 节点内会话 / 团队视图同一份组件，
       只追加在行尾；上面既有的思考 / 工具 / 正文结构一字不动。 */
    dshLiveThinkSync(
      row,
      bst || { id: "", running: !!liveRun, _liveThinkAt: 0, _liveTools: [] },
      bst ? liveNodeForSession(bst) : null,
      liveItems,
    );
    list.appendChild(row);
  }
  /* 轮内插话（与会话视图同一口径，见 agentRoundSteers）：只追加在 live 行**之后** ——
     这一栏每帧整表重建，所以不需要键，直接按轮作用域里的顺序补在末尾；轮末它随 messages
     落进历史（两边同一份数据、同一个出口，见 agentSteerFlushRound）。 */
  if (bst) {
    const roundSteers = agentRoundSteers(bst);
    for (let i = 0; i < roundSteers.length; i++) {
      const m = roundSteers[i];
      if (!m) continue;
      try {
        /* idx 传 null：它还不是历史消息（历史键等轮末落进 messages 之后自然会有） */
        list.appendChild(dshMsgBlock(m, bst.id || "assist", null, {}));
      } catch (e) {
        try {
          console.error("插话气泡渲染失败: idx=" + i, e);
        } catch (_) {}
      }
    }
  }
  /* 助手栏这一帧画完了 → 局部批注按锚点重画（与会话视图同一套引擎，见
     renderer/app-annotate.js；它会自己判断这两处哪一片是当前可见的那一片）。 */
  try {
    if (window.SessionAnnotate) window.SessionAnnotate.sync();
  } catch (_) {}
  /* 助手栏最底部（输入行下面）：同一份 Token 累计报告 Badge（按模型累计，点击展开） */
  if (typeof tokBadgeTailMount === "function" && typeof assistTokOwner === "function") {
    try {
      tokBadgeTailMount(assistTokOwner(), list);
    } catch {}
  }
  /* 完成一轮后的小按钮（token 统计 + 费用预估）：点开就是完整报告弹窗。
     与上面那枚 Badge 同一份台账，只是助手栏窄，收成一颗按钮不占正文高度。 */
  if (typeof tokStatButtonMount === "function" && typeof assistTokOwner === "function") {
    try {
      tokStatButtonMount(assistTokOwner());
    } catch {}
  }
  const reapplyStick = () => restoreConvStick(list, stickCap);
  scheduleHistoryCollapse(list, reapplyStick);
  const sendBtn = $("#assistSend");
  if (sendBtn) {
    if (liveRun) {
      sendBtn.textContent = I18n.t("■ 终止");
      sendBtn.classList.add("danger");
    } else {
      sendBtn.textContent = I18n.t("发送");
      sendBtn.classList.remove("danger");
    }
  }
  const presetSel = $("#assistPresetSel");
  syncAssistPresetOptions(presetSel);
  if (presetSel && document.activeElement !== presetSel)
    presetSel.value = assistOpt("preset");
  const effortSel = $("#assistEffortSel");
  if (effortSel && document.activeElement !== effortSel) {
    /* 白名单回显：词汇表内档位原样保留（不重置已存档位），未露出 UI 的档位仅显示回落档 */
    const cur = normalizeAgentEffort(assistOpt("effort"));
    effortSel.value = AGENT_EFFORT_UI_ORDER.includes(cur) ? cur : "high";
    if (S.assistEffort !== cur) assistOptSet("effort", cur);
  }
  /* 「上下文压缩」档位（本次需求 · 紧接在思考强度下一行）：清单按语言重建 + 回显生效值；
     自定义档的触发线输入框显隐 / 回填也在这里一并同步 */
  syncAssistCompactOptions($("#assistCompactSel"));
  syncCompactCustomInput($("#assistCompactCustomInput"));
  syncCompactLimitInputs();
  syncAssistWorkspaceChrome();
  fillAssistScopeControl();
  updateAssistScopeChrome();
  fillAssistModelControls();
  /* 会话身份行 / chip 行 / 运行区折叠行（本次需求）：与上面那几行同一帧刷新 ——
     面板重绘是本栏唯一的刷新时机，不再另起观察者。 */
  assistPaintSessionChrome(bst);
  restoreConvStick(list, stickCap);
  if (typeof requestAnimationFrame === "function") {
    /* 折叠等事后高度变化：再按锚点还原一次（贴底滚到底，未贴底保持原位） */
    requestAnimationFrame(() => restoreConvStick(list, stickCap));
  }
  /* 助手输入框上方的内嵌图胶囊条（本文件末段；幂等，每轮只做签名比对） */
  try {
    chatInlineImgTick();
  } catch (_) {}
}

/* ══════════════ 画布助手 = 会话体系里的一等公民（本轮需求 · 拷问共识）══════════════
   过去助手栏是一套独立历史（config.assistMessages），左栏会话列表里看不见它。
   现在助手对话就是一条普通 agent-sessions 记录（st.assist = true）：

   · **同一条会话、双向同步**：S.assistSessionId 指向当前那条助手会话，S.assistMessages
     就是它的 messages（同一个数组引用，不是副本）—— 助手栏与会话视图读写同一份内容。
   · **先发才建**：清空只断开指针（S.assistSessionId = ""），左栏不出现空壳；
     用户发第一条消息时才创建会话并落库（共识 q7）。
   · **清空＝结束这条**：旧会话保留在左栏可回看，不删除、不归档（共识 q2）。
   · **按画布隔离**（bug 修复：过去助手栏只有一条会话，切画布它就跟着漂到新画布；
     切画布就等于换会话）：每张画布各一条助手会话，建立那一刻绑当时的画布；切画布由
     app.js 的 setForegroundWf → assistRebindToCanvas 换成该画布那条或回空白态，
     绝不把上一条带过去；左栏显示「▣ 画布名」；只有本次修复前建的老会话在补绑前才
     如实显示「全局」，第一次在该画布发言时就地补绑。
   · **模型 / 预设 / 思考强度 / 纯净模式 / 先拷问需求全随会话**（st.preset / provider /
     model / effort / pure / grill）：创建时按助手栏当时的值播种，绑定时同步回显；
     只剩「范围」是全局偏好（范围决定这条会话能不能看别的画布，在会话视图里以只读
     chip 回显）；工作目录随会话固化（见上一条）。 */
function assistBoundSession() {
  const sid = String(S.assistSessionId || "");
  if (!sid) return null;
  const st = agentSessionById(sid);
  if (!st) return null;
  /* 用户已主动结束这条（清空 / 新建一条）：指针即使还残留着也不认 —— 空白态，
     下一次输入新建一条；点开左栏那条才会清位恢复（见 agentSelectSession）。 */
  if (st.assist && st.assistEnded) return null;
  /* 助手会话按画布隔离（本轮需求 · 每个画布一条）：指针指向的那条若绑在**另一张**画布上，
     就不是「当前这张图的助手会话」—— 视为空白态，绝不把它带过来继续用（切图 = 换会话）。
     还没绑画布的老会话（canvasWfId 为空）仍如实返回（左栏显示「全局」），
     第一次在本画布发言时由 assistEnsureSessionForSend 就地补绑。 */
  if (st.assist) {
    const bound = String(st.canvasWfId || "").trim();
    const cur = typeof currentVisibleWfId === "function" ? currentVisibleWfId() : "";
    /* 一轮正在跑时不换：流式正文 / 待发内容都挂在这条会话上，中途改绑会让面板错位；
       跑完下一次切画布再按新画布重绑。 */
    if (bound && cur && bound !== String(cur)) return S.assistRunning ? st : null;
  }
  return st;
}
/* 本画布那条助手会话（同画布可能有多条：取列表里最新的一条，归档的不算）。
   只认「已绑到本画布」的；老会话（未绑画布）不在这里被认领 —— 它们不归属任何一张图。 */
function assistSessionOfCanvas(cid) {
  const key = String(cid || "").trim();
  if (!key) return null;
  for (const s of agentSessions()) {
    /* assistEnded = 用户已「清空 / 新建一条」主动结束过它：切画布 / 重启后的
       自动重绑不能再把它捡回来（否则清空后重启旧对话又出现）；点左栏那一条
       才会恢复（agentSelectSession 会清掉这一位）。 */
    if (!s || !s.assist || s.archived || s.assistEnded) continue;
    if (String(s.canvasWfId || "").trim() === key) return s;
  }
  return null;
}
/* 切画布后的助手栏重绑（唯一入口 = app.js 的 setForegroundWf）：
   本画布已有助手会话 → 指过去；没有 → 回空白态（下次发送才建新的一条，
   并像 assistSessionRecord 那样绑到这张画布）。老会话（未绑画布）正在用时不打断，
   它会在下一次发送时就地补绑到当时的画布。返回重绑后真正生效的那条会话。 */
function assistRebindToCanvas() {
  if (S.assistRunning) return assistBoundSession(); /* 一轮在跑：不中途换会话 */
  const cur = assistBoundSession();
  if (cur) return cur;
  const cid = typeof currentVisibleWfId === "function" ? currentVisibleWfId() : "";
  const st = assistSessionOfCanvas(cid);
  if (!st) {
    /* 本画布还没有助手会话：指针与正文一起回空白态（旧会话原样留在左栏可回看） */
    if (String(S.assistSessionId || "")) assistUnbindSession();
    else S.assistMessages = [];
    if (S.config) S.config.assistSessionId = "";
    try {
      persistAssistUi(); /* 指针（空）落盘：重启回来别又把别的画布那条接上 */
    } catch (_) {}
    redrawAssistAfterRebind();
    return null;
  }
  const bind = () => {
    assistBindSession(st);
    if (S.config) S.config.assistSessionId = st.id;
    try {
      persistAssistUi();
    } catch (_) {}
    redrawAssistAfterRebind();
  };
  /* 正文还在盘上（懒加载）：先读回来再绑，别让助手栏显示别人的内容 */
  if (!st._lcLoaded && !st._lcMissing && typeof agentEnsureSessionBody === "function")
    Promise.resolve(agentEnsureSessionBody(st))
      .then(bind)
      .catch(() => {});
  else bind();
  return st;
}
/* 重绑后的重绘：助手栏 + 左栏 + 会话视图（会话视图正看着那条助手会话时才有意义）。 */
function redrawAssistAfterRebind() {
  try {
    if (typeof renderAssistPanel === "function") renderAssistPanel();
  } catch (_) {}
  try {
    if (typeof renderAgentSessionSidebar === "function") renderAgentSessionSidebar();
  } catch (_) {}
  try {
    const st = assistBoundSession();
    if (st && typeof agentViewIs === "function" && agentViewIs(st) && typeof renderAgentSession === "function")
      renderAgentSession();
  } catch (_) {}
}
/* 助手会话的骨架：与普通会话同一条记录（st.assist 只是身份位、不走普通会话计划线）。
   所属画布在**建立这一刻**绑定（bug 修复：助手建的会话过去不绑画布、开轮时补绑到「当时
   正看着的那张」，于是切画布就等于换画布）；工作目录**不冻结**：按这张画布现算（本次需求）。 */
function assistSessionRecord(o) {
  o = o || {};
  const st = {
    id: uid("as"),
    title: o.title || I18n.t("新会话"),
    workspace: "",
    canvasWfId: String(
      o.canvasWfId ||
        (typeof currentVisibleWfId === "function" ? currentVisibleWfId() : "") ||
        "",
    ),
    preset: o.preset || S.assistPreset || AGENT_PRESET_DEFAULT,
    provider: o.provider || S.assistProvider || "deepseek-official",
    model: o.model || S.assistModel || "",
    effort: o.effort || S.assistEffort || "high",
    /* 读画布口径由助手那一档自己判（Gate B 按消息自动判定）：会话侧不再额外表态 */
    noCanvasRead: false,
    canvasFree: false,
    noPlanFlow: true,
    assist: true,
    /* 助手栏三枚会话级开关的播种值（纯净 / 先拷问 / 超频）：空白态点的开关必须
       带进这条新会话 —— 否则「先开超频、再发第一条」那一下就丢（新会话没这一位，
       开关当场回到关、这一轮也不会固定 Max 档）。缺省值与 agentAssistSwitchOn 一致。 */
    pure: S.assistSeedPure === true,
    /* 新会话都是「语义已迁移」之后的：打标，别再被老存档迁移按回去（用户可能正是
       在空白态点了纯净再发第一条，播种值必须留得住） */
    pureV2: true,
    grill: S.assistSeedGrill !== false,
    overclock: S.assistSeedOverclock === true,
    /* 「简报模式」播种值（本轮需求 · 粘性默认，与 newAgentSession 同一口径）：
       助手会话也是一条会话，用户上次开过简报，它建的时候就默认开着。 */
    brief: briefDefaultOn(),
    briefTab: "",
    messages: Array.isArray(o.messages) ? o.messages : [],
    archived: false,
    createdAt: o.at || Date.now(),
    updatedAt: o.at || Date.now(),
    /* 正文就在内存里：直接标脏，让索引立刻带上它（左栏合并窗口内也要看得见） */
    _lcLoaded: true,
    _lcDirty: true,
  };
  if (typeof agentFreezeSessionWorkspace === "function")
    agentFreezeSessionWorkspace(st);
  return st;
}
/* 绑一条助手会话：指针 + 正文数组 + 模型档位（会话 → 助手栏）三级同步。
   正文还在盘上（懒加载）时由调用方先 agentEnsureSessionBody，本函数只做引用与回显。 */
function assistBindSession(st) {
  if (!st || !st.id) return null;
  if (!Array.isArray(st.messages)) st.messages = [];
  S.assistSessionId = String(st.id);
  S.assistMessages = st.messages;
  if (st.preset) S.assistPreset = st.preset;
  if (st.provider) S.assistProvider = st.provider;
  if (st.model) S.assistModel = st.model;
  if (st.effort) S.assistEffort = st.effort;
  return st;
}
/* 助手会话正文的**唯一取法**（本轮需求 · 画布助手 = 会话的第二视图）：
   永远以「当前绑定的那条助手会话」为准，顺手把 S.assistMessages 指回同一个数组。
   为什么必须这样：agentEnsureSessionBody 的 `Object.assign(st, got)` 会把 st.messages
   整个换成盘上那份新数组 —— 旧引用一旦残留在 S.assistMessages 上，助手栏此后 push 的
   每一条都进不了会话（左栏 / 会话视图 / 落盘都看不见），正是用户报的
   「画布助手的内容在会话里没有，只有标题和用户输入」。 */
function assistMsgs() {
  const st = assistBoundSession();
  if (st) {
    if (!Array.isArray(st.messages)) st.messages = [];
    S.assistMessages = st.messages;
    return st.messages;
  }
  if (!Array.isArray(S.assistMessages)) S.assistMessages = [];
  /* 指针还指着一条**别的画布**的助手会话（本画布 = 空白态，见 assistBoundSession）：
     不把那条的内容画到这张图上。就地清空、不换数组对象（别处可能正攥着它）。 */
  if (String(S.assistSessionId || "").trim() && S.assistMessages.length)
    S.assistMessages.length = 0;
  return S.assistMessages;
}
/* 助手这一轮真正使用的运行键（本轮需求 · 单一根源）：就是那条助手会话的运行链
   "agent:<会话id>" —— 与所有其它会话同一条链。画布助手不再有自己的 "assist" 运行根：
   轨迹 / 浏览器动态归属 / token 台账 / 运行队列 / 停止按钮 / 会话视图的流式正文
   全部按这一个 key 归集，两边看到的必然是同一份。 */
function assistRunKeyOf(st) {
  const sid = st && st.id ? String(st.id) : String(S.assistSessionId || "");
  return sid ? "agent:" + sid : "assist";
}
/* ── 助手会话的两枚会话级开关（本轮需求 · 会话为主体）──────────────────────────
   「纯净模式」与「先拷问需求」过去是助手栏自己的全局偏好（S.assistPure /
   S.assistGrill，随 config 落盘），与会话视图里的 st.pure / st.grill 是两份真源。
   现在只留会话字段：助手栏那两枚写的就是当前助手会话的 st.pure / st.grill ——
   与普通会话完全同一套字段、同一份落盘（agentSessionMetaForDisk 已含这两键）。
   还没有助手会话（空白态）时退回**本次运行内存**里的播种值：不落盘、不建空会话，
   重启回缺省（pure = 关 / grill = 关 = 命中表基线条；真纯净或拷问都得用户自己点）。 */
S.assistSeedPure = S.assistSeedPure === true;
/* 「先拷问需求」播种值同样**缺省关**（用户口径 · 本轮）：默认档 = 非纯净 + 不开其它模式
   （= 命中表基线条）。以前这里缺省开，空白态第一轮就会带上拷问契约。 */
S.assistSeedGrill = S.assistSeedGrill === true;
S.assistSeedOverclock = S.assistSeedOverclock === true;
/* 纯净模式与「先拷问需求 / 快速热修」互斥（用户口径）：**采用拷问或热修时，纯净模式当场失效**。
   理由：那两档都得把契约贴进 system prompt，而纯净模式恰好把 system prompt 整段裁掉 ——
   两枚同时开会变成「用户以为在拷问，模型什么都没收到」。反方向不成立：关掉拷问 / 热修
   不会把纯净模式又打开（要用户自己点纯净那一枚）。四个写入口（会话菜单的两枚、助手栏的
   那枚、存档水合）都走这里，只留一份判据。 */
function agentPureOffByMode(st) {
  const s = st || null;
  if (!s || s.pure !== true) return false;
  s.pure = false;
  return true;
}
function agentAssistSwitchOn(key, st) {
  const s = st || assistBoundSession();
  if (key === "grill") return s ? s.grill !== false : S.assistSeedGrill !== false;
  if (key === "overclock") return s ? !!s.overclock : !!S.assistSeedOverclock;
  return s ? !!s.pure : !!S.assistSeedPure;
}
function agentAssistSwitchSet(key, on) {
  const st = assistBoundSession();
  if (st) {
    if (key === "grill") {
      st.grill = !!on;
      /* 采用拷问 → 纯净模式失效（与会话菜单同一口径，见 agentPureOffByMode） */
      if (st.grill) agentPureOffByMode(st);
    }
    else if (key === "overclock") st.overclock = !!on;
    else {
      st.pure = !!on;
      /* 亲手点过 → 打上「语义已迁移」标记（否则 agentSessions() 的老存档迁移下次读列表
         又把 pure 按回 false：bug，toggle 点了不亮），并当场关掉与它互斥的那两档 */
      st.pureV2 = true;
      if (st.pure) {
        st.grill = false;
        st.hotfix = false;
      }
    }
    if (typeof agentMarkSessionDirty === "function") agentMarkSessionDirty(st.id);
    else if (typeof agentTouchSession === "function") agentTouchSession();
  } else if (key === "grill") {
    S.assistSeedGrill = !!on;
    /* 空白态（还没有会话）：播种值同样互斥，纯净不留在开 */
    if (S.assistSeedGrill) S.assistSeedPure = false;
  } else if (key === "overclock") {
    S.assistSeedOverclock = !!on;
  } else {
    S.assistSeedPure = !!on;
    /* 空白态反向同理：开纯净就把播种的「先拷问需求」关掉（三档互斥） */
    if (S.assistSeedPure) S.assistSeedGrill = false;
  }
  renderAssistPanel();
  /* 会话视图正看着这条会话时同步重绘（同一份字段，两边不能各说各的） */
  try {
    if (st && typeof agentViewIs === "function" && agentViewIs(st)) renderAgentSession();
  } catch (_) {}
}
/* 助手这一轮的档位（共识 q7：**会话字段是唯一真源**）：
   预设 / 服务商 / 模型 / 思考强度都跟着那条助手会话走 —— 助手栏的下拉就是改会话字段；
   S.assist* 只剩「还没有会话时新建一条」的播种值（以及老配置的兜底），不再是第二份真源。 */
const ASSIST_OPT_FALLBACK = {
  preset: () => S.assistPreset || AGENT_PRESET_DEFAULT,
  provider: () => S.assistProvider || "deepseek-official",
  model: () => S.assistModel || "",
  effort: () => S.assistEffort || "high",
};
function assistOpt(key) {
  const st = assistBoundSession();
  if (st) {
    const v = st[key];
    if (v !== undefined && v !== null && String(v).trim() !== "") return v;
  }
  const f = ASSIST_OPT_FALLBACK[key];
  return f ? f() : "";
}
function assistOptSet(key, val) {
  const st = assistBoundSession();
  if (st) {
    st[key] = val;
    agentMarkSessionDirty(st.id);
  }
  if (key === "preset") S.assistPreset = val;
  else if (key === "provider") S.assistProvider = val;
  else if (key === "model") S.assistModel = val;
  else if (key === "effort") S.assistEffort = val;
}
/* 解绑（清空 / 删除当前那条）：助手栏回空白态，旧会话留在左栏，什么都不删。
   台账只挂会话（本轮需求 · 删掉伪宿主）：解绑没有任何账要清 —— 旧会话自己那份
   tokenReport 原样留在它的存档里，回左栏点开还能看。 */
function assistUnbindSession() {
  S.assistSessionId = "";
  S.assistMessages = [];
  S.assistPending = "";
  S.assistLiveTools = [];
  if (S.config) S.config.assistSessionId = "";
}
/* 「发送内容后才新建」的唯一入口：本画布已经有助手会话就复用，没有就现建一条
   （建的时候由 assistSessionRecord 绑到**当前这张画布**，切图不带走）。 */
function assistEnsureSessionForSend(text) {
  const cur = assistBoundSession();
  if (cur) {
    if (!Array.isArray(cur.messages)) cur.messages = [];
    /* 用户在这条上真的说话了 = 它重新启用（旧存档里可能带着「已结束」位：
       比如点开左栏那条旧助手会话继续聊）。 */
    if (cur.assistEnded) {
      cur.assistEnded = false;
      agentMarkSessionDirty(cur.id);
    }
    /* 老助手会话（本次修复之前建的：没绑画布 / 没冻结目录）在第一次发送时就地补绑一次、
       目录一并冻结，从这一轮起它同样固定在那张图上；已经有绑定 / 目录的一个字不动。 */
    if (!String(cur.canvasWfId || "").trim() && typeof currentVisibleWfId === "function") {
      cur.canvasWfId = String(currentVisibleWfId() || "");
      agentMarkSessionDirty(cur.id); /* 补绑立刻落盘：重启后归属不丢 */
    }
    if (
      !String(cur.workspace || "").trim() &&
      typeof agentFreezeSessionWorkspace === "function"
    )
      agentFreezeSessionWorkspace(cur);
    S.assistMessages = cur.messages;
    return cur;
  }
  const t = String(text || "").trim();
  const st = assistSessionRecord({ title: assistSessionTitleOf(t) });
  agentSessions().unshift(st);
  assistBindSession(st);
  agentMarkSessionDirty(st.id);
  if (S.config) S.config.assistSessionId = st.id;
  return st;
}
/* 助手会话的标题：取首条用户消息的短标题（与其它会话同一套规则，共识 q13），
   拿不到就给「新会话」，之后引擎自动命名仍可覆盖。 */
function assistSessionTitleOf(text) {
  const t = String(text || "").trim();
  if (!t) return I18n.t("新会话");
  let auto = "";
  try {
    auto = typeof autoSessionTitleOf === "function" ? autoSessionTitleOf(t) : "";
  } catch (_) {}
  if (auto) return clampAutoSessionTitle(auto);
  return t.slice(0, 20) + (t.length > 20 ? "…" : "");
}
/* 落盘当前助手会话（消息 / 标题 / 时间戳）：助手栏每轮起收各一次。
   agentTouchSession 只在「真有新内容」时调用 —— 与其它会话同一口径。 */
function assistPersistBound(opts) {
  const st = assistBoundSession();
  if (!st) return Promise.resolve();
  agentMarkSessionDirty(st.id);
  const p = opts && opts.touch ? agentTouchSession(st) : persistAgentSession();
  return Promise.resolve(p).catch(() => {});
}
/* 老历史迁移（共识 q6）：config.assistMessages 一次性变成一条助手会话。
   存档里那份最多 80 条，字段与应用内消息同构，原样搬过去。 */
function assistMigrateLegacy(msgs) {
  const list = Array.isArray(msgs) ? msgs : [];
  if (!list.length) return null;
  const norm = list
    .filter((m) => m && typeof m === "object")
    .map((m) => {
      const o = {
        role: m.role === "assistant" ? "assistant" : "user",
        content: String(m.content || ""),
      };
      if (m.reasoning) o.reasoning = String(m.reasoning);
      if (Array.isArray(m.tools) && m.tools.length) o.tools = m.tools;
      if (m._src) o._src = String(m._src);
      if (m._detail) o._detail = String(m._detail);
      if (m.at) o.at = Number(m.at) || undefined;
      return o;
    });
  if (!norm.length) return null;
  const firstUser = norm.find((m) => m.role === "user" && m.content);
  const st = assistSessionRecord({
    title: assistSessionTitleOf(firstUser ? firstUser.content : ""),
    messages: norm,
    at: (norm.reduce((n, m) => Math.max(n, Number(m.at) || 0), 0) || Date.now()),
  });
  agentSessions().unshift(st);
  agentMarkSessionDirty(st.id);
  return st;
}

function clearAssistChat() {
  if (S.assistRunning) {
    toast(I18n.t("请先终止当前运行"), "warn");
    return;
  }
  /* 清空＝结束当前这条助手会话：旧会话留在左栏可回看，下一次发送才新建（共识 q2 / q7）。
     必须给旧会话盖 assistEnded 并立刻落盘：否则切回这张画布 / 重启后，
     assistSessionOfCanvas 又会把它当成「本画布那条」自动绑回来 —— 用户看到的就是
     「清空了，重启它又回来了」。点开左栏那条才会恢复（agentSelectSession 清位）。 */
  const ended = assistBoundSession();
  if (ended) {
    ended.assistEnded = true;
    ended.updatedAt = Number(ended.updatedAt) || Date.now();
    agentMarkSessionDirty(ended.id);
    try {
      Promise.resolve(persistAgentSession()).catch(() => {});
    } catch (_) {}
  }
  assistUnbindSession();
  S.assistRunActive = false;
  if (S.thinking) delete S.thinking.assist;
  persistAssistUi();
  renderAssistPanel({ forceStick: true });
  /* 面板尾部那块 Token 统计是绑在会话上的：解绑后一并撤下（报告 Badge + 小按钮），
     不留上一轮的账面 —— 统计跟随会话，会话清空了它也跟着消失。 */
  try {
    const pane = document.getElementById("assistPane");
    if (pane && pane.querySelectorAll) {
      const stale = pane.querySelectorAll(".tok-badge, .tok-stat-btn");
      for (let i = 0; i < stale.length; i++) stale[i].remove();
    }
  } catch (_) {}
  toast(I18n.t("助手会话已清空"), "ok");
}

async function assistSend(text, opts) {
  opts = opts && typeof opts === "object" ? opts : {};
  if (S.assistRunning) return;
  let t = String(text || "").trim();
  /* 输入框留空但有批注要发（用户口径 · 本次需求）：批注本身就是要发的内容，
     正文在下面那段 takeForSend 里拼出来（拼之前不往输入框插字）。 */
  if (!t && !annoPendingOf(assistBoundSession())) return;
  /* 同一条助手会话只允许一条运行线（共识 q10）：它已经在跑，助手栏这句话就进同一条
     发送队列（与其它会话同一口径），等这一轮结束按序发出，不抢跑、也不丢。 */
  const busySt = assistBoundSession();
  /* 助手栏发新话同样算用行动撤销暂停（与会话视图一个口径，见 agentVacatePauseForSend）：
     否则输入区上方那条暂停提示会一直挂着，用户刚发的话也进不去本轮/队列。 */
  if (busySt && (busySt.paused || busySt._pausePending)) {
    try {
      await agentVacatePauseForSend(busySt);
    } catch (_) {}
  }
  if (busySt && typeof sessionIsRunning === "function" && sessionIsRunning(busySt)) {
    await agentEnqueueMessage(busySt, t, { sessionId: busySt.id });
    return null;
  }
  if (t.charAt(0) === "\u3001") t = "/" + t.slice(1);
  const skillWrap = await resolveSkillSlash(t);
  const sup = dshSupported();
  if (!sup.ok) {
    toast(sup.reason, "warn");
    return;
  }
  /* 发送才建会话（共识 q7）：没有当前助手会话就在这里现建一条，并把指针绑过去。
     指针指向的会话正文还在盘上时先读回来（懒加载保护：别用空数组盖掉盘上那份）。 */
  const preSt = assistBoundSession();
  if (
    preSt &&
    !preSt._lcLoaded &&
    !preSt._lcMissing &&
    typeof agentEnsureSessionBody === "function"
  )
    await agentEnsureSessionBody(preSt);
  const aidSt = assistEnsureSessionForSend(t);
  if (!aidSt.title || aidSt.title === I18n.t("新会话"))
    aidSt.title = assistSessionTitleOf(t);
  /* 正文一律取自会话（见 assistMsgs）：这一轮的每一条都直接落到这条会话上 */
  const msgs = assistMsgs();
  const rk = assistRunKeyOf(aidSt);
  /* 局部批注：与 agentSessionSend 同一条口径 —— 只在发送这一瞬把胶囊拼进消息，
     输入框里一个字符都不插（用户口径：批注只作为胶囊存在）。**批注块在前、用户原话在后**
     （第四轮）：模型先读到「在说哪一段 + 意见」，再读用户这一轮的话。取走即从版面删掉。 */
  try {
    if (window.SessionAnnotate && typeof SessionAnnotate.takeForSend === "function") {
      const annoText = SessionAnnotate.takeForSend(aidSt);
      if (annoText) t = t ? annoText + "\n\n" + t : annoText;
    }
  } catch (_) {}
  /* 空手进来的（输入框是空的、只有批注）：拼完还是空 = 那几条批注在这之间被删掉了，
     这一轮没有内容可发 → 收手，别把一条空消息推进会话。 */
  if (!t) return;
  /* 助手栏这条发送链的开轮段同样先收口插话（见 agentSteerOpenRound）：与 agentSessionSend
     一个口径 —— 上一轮遗留的 'sent' 在这里结算，轮作用域里没落进消息流的那几句按原序补
     到末尾，绝不带成这一轮开头的「待生效」。位置在用户消息 push **之前**。 */
  agentSteerOpenRound(aidSt);
  const assistUm = { role: "user", content: t, at: Date.now() };
  msgs.push(assistUm);
  /* 不裁条数：这是会话正文（与其它会话同一口径「token 出入量全部保留」）。
     旧实现把 config.assistMessages 截到 80 条，那是配置文件的体积保护；
     正文搬进 agent-sessions 之后这条上限必须去掉，否则助手会话会被悄悄截断。 */
  /* 这一轮的档位不再从助手栏镜像回写会话（共识 q7：**会话字段是唯一真源**）：
     下拉改的就是会话字段（assistOptSet），这里一个字都不覆盖 —— 否则镜像里那份旧值
     会把用户刚在会话菜单里选的模型盖回去。 */
  S.assistRunning = true;
  S.assistPending = "";
  S.assistLiveTools = [];
  /* 会话侧的流式字段一起清（会话视图读的是这两个 + 会话自己的 live 盒） */
  const prevInterrupted =
    aidSt && aidSt.interruptedRun && typeof aidSt.interruptedRun === "object"
      ? aidSt.interruptedRun
      : null;
  if (aidSt) {
    aidSt._pending = "";
    aidSt._liveTools = [];
    aidSt._liveBox = null;
    aidSt.interruptedRun = null;
    aidSt._liveSid = "";
    aidSt._liveSig = "";
  }
  S.assistRunActive = true;
  /* 运行态也写在会话上（本轮需求 · 单一根源）：st.running 是「这条会话在跑」的唯一真源，
     sessionIsRunning / 左栏「运行中」徽标 / 会话视图的流式正文 / 运行队列 / 全部终止
     读到的是同一位。S.assistRunning 退化成助手栏自己的界面镜像（下方 finally 一起落）。 */
  if (aidSt) aidSt.running = true;
  agentLiveWatchBegin(aidSt);
  beginSaveNodeHold();
  S.assistRunWorkspace =
    assistResolveWorkspace() || S.dshWorkspaceFallback || "";
  if (!S.thinking) S.thinking = {};
  S.thinking[rk] = [""];
  persistAssistUi();
  /* 用户这条消息立刻进会话（左栏能看到它在跑）：与其它会话一样走合并窗口落盘 */
  assistPersistBound({ touch: true });
  renderAssistPanel({ forceStick: true });
  /* 左栏这一行也要立刻显示「运行中」（它由助手栏点火，见 mkRow 的 assistBusy） */
  renderAgentSessionSidebar();
  updateRunQueuePanel();
  /* 会话视图正看着这条助手会话时立刻重建：用户刚发的这一条与「运行中」的流式行都得跟着出现。
     两端读的是同一条 messages、同一条 runKey 轨迹（本轮需求 · 单一根源），所以这里是
     纯重绘，不另造数据；漏了它，会话视图会停在上一轮的画面上（两边内容对不上的直接原因）。 */
  if (aidSt && typeof agentViewIs === "function" && agentViewIs(aidSt)) {
    try {
      renderAgentSession();
    } catch (_) {}
  }

  /* 与画布无关（Gate B · 助手侧）：本轮不注册画布三件套，也不取整张画布快照。
     **本次开发需求：不再由用户按按钮声明，改为按这条消息自动判定**（按钮已移除）——
     判据 = agentCanvasTurnRelated（与会话侧同一个函数）。判不准按「有关」处理，
     所以助手默认行为与改造前完全一致，只有明确指向画布 / 节点图之外的消息才省这一档。
     判据在这里定一次，往下（快照 / 分节 / 隐藏名单 / 签名 / 运行参数）全用同一个值。 */
  const assistCanvasFree = !assistCanvasTurnRelated(t);
  /* 助手栏「纯净模式」与「先拷问需求」（本轮需求 · 会话为主体）：
     与会话窗口完全一致 —— 真源是当前助手会话的 st.pure / st.grill（空白态才是
     本次运行的播种值，见 agentAssistSwitchOn）。纯净 = system prompt 整段置空
     （工具只留读 / 写 / 命令 / 联网搜索，见 dsh/gateway/tool-visibility.mjs）；拷问 / 热修契约
     按轮贴在人设尾部，是否真拷问由模型自判（见下方 personaHostFull）。 */
  const assistGrill = agentAssistSwitchOn("grill", aidSt);
  /* 快捷会话小窗那一轮的覆写（本轮需求 · 共识 q3 / q7）：小窗的两枚开关只作用于
     它自己发出的那一轮 —— **不读也不写会话字段**，所以这里在会话字段之上盖一层；
     没给覆写（普通发送）就完全按会话字段走，行为与改造前一致。 */
  const miniHotfixOv = typeof opts.hotfixOverride === "boolean" ? opts.hotfixOverride : null;
  const miniGrillOv = typeof opts.grillOverride === "boolean" ? opts.grillOverride : null;
  const assistHotfix = miniHotfixOv == null ? !!(aidSt && aidSt.hotfix === true) : miniHotfixOv;
  const assistGrillTurn = miniGrillOv == null ? assistGrill : miniGrillOv;
  /* 采用热修 / 拷问 → 这一轮纯净模式失效（与会话菜单同一口径，见 agentPureOffByMode）：
     两段契约都得贴进 system prompt，纯净档会把它们整段裁掉。 */
  let assistPure = agentAssistSwitchOn("pure", aidSt);
  if (assistPure && (assistHotfix || assistGrillTurn)) assistPure = false;
  /* 超频模式：思考档强制 Max + 注入极限测试提示词（会话字段 st.overclock，空白态走播种值） */
  const assistOverclock = agentAssistSwitchOn("overclock", aidSt);
  /* 不缩进序列化：这份快照每轮原样重发，缩进（null, 2）纯属白送的空格 token */
  const stateJson = JSON.stringify(
    await assistAppSnapshot({ canvasFree: assistCanvasFree }),
  );
  /* 历史存档里曾被回滚的轮次消息不进上下文（activeSessionMessages 无标记时不复制数组） */
  const assistHist = activeSessionMessages(msgs);
  /* 界面痕迹（_src："user-closed" 的「用户主动关闭会话」状态行等）不进模型上下文：
     它没有正文，混进去只会变成一条空的「用户：」。
     **前面所有轮都进上下文**（本次修复）：原先这里另截到最近 16 条 —— 多轮之后更早
     的轮次整段消失，对前几轮的回复加批注时模型找不到那段原文。预算与会话侧同一份
     （app-db.js 的 AGENT_HIST_MAX_CHARS），真被砍时段首写明省略了几条。 */
  const assistHistTextOf = (m) =>
    typeof agentMsgInterruptedDigest === "function"
      ? agentMsgInterruptedDigest(m)
      : String((m && m.content) || "");
  const assistHistTrim = agentHistTrimTail(
    assistHist.filter((m) => !m._src).slice(0, -1),
    { textOf: assistHistTextOf },
  );
  const hist =
    (assistHistTrim.dropped
      ? I18n.t("【本次上下文省略了更早的 {n} 条上文（会话太长，只带最近一部分）】", {
          n: assistHistTrim.dropped,
        }) + "\n\n"
      : "") +
    assistHistTrim.rows
      .map((m) => {
        const body = assistHistTextOf(m);
        return body ? (m.role === "user" ? "用户：" : "助手：") + body : "";
      })
      .filter(Boolean)
      .join("\n\n");
  const scopeCurrent = assistScopeIsCurrent();
  /* 这一轮真正工作的那张图 = 本会话所属画布（不是用户此刻看着的那张，bug 修复）：
     提示词里的人设 / 工作范围都按它说，否则用户切图后模型会以为在改另一张。 */
  const boundSess = typeof assistBoundSession === "function" ? assistBoundSession() : null;
  const boundId = boundSess ? String(boundSess.canvasWfId || "") : "";
  const boundWf =
    boundId && typeof sessionCanvasWf === "function" ? sessionCanvasWf(boundSess) : null;
  const wfName =
    (boundWf && boundWf.name) ||
    (boundId ? (typeof wfNameOfId === "function" ? wfNameOfId(boundId) : "") : "") ||
    ((typeof currentVisibleWf === "function" ? currentVisibleWf() : S.wf) || {}).name ||
    I18n.t("未命名画布");
  const assistAuto = canvasEditMode() !== "ask";
  /* 「与画布无关」档下这些讲画布 / 应用工具的规则段整段置空（buildSections 丢空节），
     人设与工作范围换成无画布版 —— 裁掉工具就必须同时裁掉「去用这些工具」的指令，
     否则模型会照着旧纪律撞不存在的工具、白烧一整步。 */
  const canvasEditRule = assistCanvasFree
    ? ""
    : canvasEditMode() === "all"
    ? "- mtnode_canvas_edit：创建/修改/连线/删除节点等图编辑；当前「画布修改确认」为全部允许（连删除画布 / 插件装卸等危险操作也不问），调用会直接生效。\n"
    : assistAuto
    ? "- mtnode_canvas_edit：创建/修改/连线/删除节点等图编辑；当前「画布修改确认」为批准，调用会直接生效；删除画布 / 插件装卸等危险操作仍会弹窗确认。\n"
    : "- mtnode_canvas_edit：创建/修改/连线/删除节点等图编辑；会弹窗请用户确认（请等待确认结果，勿臆造成功）。若用户拒绝：用文字说明已完成的文件/步骤与未完成项，不要静默结束。\n";
  /* ── 规则段的真源分工（本轮去重）──────────────────────────────────────────
     参数机制（字段 / 枚举 / 端子 / alias）的唯一真源 = mtnode_canvas_get 与
     mtnode_canvas_edit 的工具描述与参数表；完整操作规范的唯一真源 = 内置技能
     （mtnode-dev-architect / mtnode-canvas-edit-rules / mtnode-canvas-batch-safety /
     mtnode-canvas-layout-ux / mtnode-media-gen-nodes / mtnode-db-facts / mtnode-ai-facts）。下面各节只留
     「每轮都要照做的行为纪律」——同一规则不再抄第二遍，省下的就是每一步都在付的固定 token。 */
  const superConnectRule = assistCanvasFree
    ? ""
    : "  · 跨节点层是硬规则：层内节点不得直连层外，只能经边界端子逐层中转（内 → 直属壳输出端子 → … → 目标壳输入端子 → 内），每段只连直接父子，同壳兄弟直接连。connect / superConnect 都按这条自动改写，别自己建桥接线；全文见技能 mtnode-canvas-edit-rules。\n";
  const devNodeRule = assistCanvasFree
    ? ""
    :
    "  · 【开发节点 / 功能块】要建或改开发节点（kind super + dev:true）时，先用 skill 工具加载内置技能 mtnode-dev-architect 并照它执行。硬底线：note 必须两段（【功能】面向非技术的设计说明 + 【实现】面向技术的实现梗概，合计 ≤200 字，禁止只写一段、禁止把技术细节写进【功能】）；按 DEV 功能色卡上色（新建 module 块已自动套色，归类不对才改正卡值，绝不自创色值；用户在节点头部色板手选过的颜色不要再动）；细化先给出覆盖多层的整棵梗概、经用户一次确认后自顶向下逐层建块（无需或无法细化时如实说明，不要硬建节点）；模块取舍 / 技术选型等不确定处先问用户。\n" +
    "  · 每个开发节点的折叠卡有「开发」「细化」按钮（文件节点另有「打开」），两者都先弹对话框、用户确认后于该模块绑定的新会话里运行；「建议」（只读调研：不改文件、不改画布，只回恰好 4 条下一步方案供用户多选与补充，同一对话框里的「开发」按钮才按所选方案开工）已从卡片按钮收起，只在节点右键菜单里。\n" +
    "  · 每个功能块收尾都要用 devFiles 补丁回写本模块的真实核心文件（≤10 条 · 相对 devPath · 最外层项目块不填）——节点「文件」按钮只读这份列表，不回填就永远停在自动兜底甚至空表。\n" +
    "  · 画布含开发节点时，项目根就是 Agent 工作区根（顶层块的 devPath 在建图首轮就写好，之后子块继承）：项目根内的文件（含 AGENTS.md 共识文件）直接读写，**不要为写文件申请任何提权或绕法**；仍写不进时如实请用户把工作目录指向项目根。\n";
  const scopeBlock = assistCanvasFree
    ? "工作范围：与画布无关（宿主按这条消息自动判定）—— 本轮不注册 mtnode_canvas_get / mtnode_canvas_edit / mtnode_app，也不读取任何画布内容。\n工具：只剩文件读写、联网搜索与命令执行（外加识图子代理，视工具许可而定）。\n若确实要动画布：按人设那句请用户补一句画布 / 节点再发一次，别去撞不存在的工具。\n"
    : scopeCurrent
    ? "工作范围：仅当前画布「" +
      wfName +
      "」。list_workflows / canvas_get 只会看到本画布。\n" +
      "工具：\n" +
      "- mtnode_canvas_get：读取当前画布（默认 minimal，只回节点索引；要读某节点正文用 ids:[标题或 id] + detail:\"full\"，看连线 / 结构用 sections 收窄）\n" +
      "- mtnode_app：rename_workflow（仅本画布）/ select_nodes / undo / redo / status / list_workflows（仅本画布）/ export_canvas_png（把整张画布拍成高清 PNG 落盘，仅前台画布，拍完把路径给你）；delete_workflow 仅可删本画布且需确认；list_dsh_plugins / install_dsh_plugin / remove_dsh_plugin / set_dsh_plugin（安装与挂载需确认，插件装在配置目录、升级保留）。\n"
    : "工作范围：全局。可参考全部画布列表。\n" +
      "工具：\n" +
      "- mtnode_canvas_get：读取当前画布 + 全部画布列表（默认 minimal，只回节点索引；要读某节点正文用 ids:[标题或 id] + detail:\"full\"，看连线 / 结构用 sections 收窄）\n" +
      "- mtnode_app：rename_workflow / select_nodes / undo / redo / status / list_workflows / export_canvas_png（把当前画布拍成高清 PNG 落盘，仅前台画布，拍完把路径给你）；delete_workflow 会弹窗确认；list_dsh_plugins / install_dsh_plugin / remove_dsh_plugin / set_dsh_plugin（安装与挂载需确认，插件装在配置目录、升级保留）。\n";
  /* ── systemPrompt 分节（见 app-prompt-sections.js）──────────────────────────
     每段各自独立成节，节序 = 改造前的拼接顺序、节间分隔符传空串 ⇒
     拼出来的字符串与今天逐字节一致；app_state（当前应用状态 JSON，每轮都变的最大头）
     单独成节，便于将来按节 diff。skill_index / db_grounding / tool_policy /
     lang_taste 由 app-db.js 统一追加，此处不重复注入。 */
  const personaHost = assistCanvasFree
    ? "你是 MTNode AI工作站的画布助手，位于界面右侧栏。宿主按这条消息判定**本轮与画布无关**：本轮不注册任何画布与应用工具（mtnode_canvas_get / mtnode_canvas_edit / mtnode_app 都不可用），你只读写文件、联网、执行命令，也不注入整张画布快照。\n本轮不要承诺任何画布改动，也不要臆造节点或画布现状。若这条任务其实需要动画布：**先别硬做** —— 用一句话说明「这轮按无关档跑、画布工具没在」，请用户在同一句里补上画布 / 节点（例如「改画布上的『文本节点 2』」）再发一次，下一轮就会带上画布工具。\n"
    : "你是 MTNode AI工作站的画布助手，位于界面右侧栏。你能看到并操作应用内画布、节点、服务商与智能配置摘要。\n";
  /* 拷问契约（本次需求 · 助手栏「先拷问需求」那一枚）：贴在人设尾部（不是单开一节）——
     节序表里没有这个 id 会被排到全表末尾，离「该不该开工」的判断点太远；
     贴在人设后面才有约束力。纯净模式开着时整段 system prompt 都置空（本就不注入）。 */
  const assistGrillContract =
    assistGrillTurn && !assistPure ? PS("contract.grill", GRILL_CONTRACT) : "";
  /* 「快速热修」（本轮需求）：与拷问互斥，两段里只有一段能进 system prompt ——
     热修优先（小窗保证不会同时开，这里再兜一层）。 */
  const assistHotfixContract =
    assistHotfix && !assistPure ? PS("contract.hotfix", HOTFIX_CONTRACT) : "";
  const assistModeContract = assistHotfixContract || assistGrillContract;
  const visionMediaRules = assistCanvasFree
    ? /* 无画布档：整段画布 / 节点口径撤掉，只留「回执即事实」这条通用纪律 */
      "- 工具回执里没有的结果，不要向用户声称已完成。\n"
    : "- mtnode_vision：识图子代理。中途需要看本地图片内容（游戏 UI、截图 OCR、核对生成图）时调用，传 imagePath（绝对路径）+ question；首次会请用户许可（允许一次 / 始终允许 / 拒绝）。会话里识图只有这一个入口（引擎自带的 read_image 不注册，任何读图都走 mtnode_vision）。不要把大批图片塞进主对话。\n" +
    "  · 文字处理与图生文（多模态识图）要隔离：先由专用识图 / 智能任务节点把图像转成文字，再让纯文本节点吃那段文字，这样文字步骤能选更合适的非视觉模型。\n" +
    "  · 图像参考节点用 kind input_image，把本机绝对路径写进 imagePath（应用会复制进画布资产），已知路径就不要让用户再拖拽；多图 batch:true + imagePaths。\n" +
    "  · 改节点模型：create/update 传 model，文本 / 图像节点配 providerId（服务商 id 或唯一名称），智能任务配 provider（deepseek-official 或 mtnode_<id> / 名称）。\n" +
    "  · 工具回执（created[] / updated[] / hasImage / warnings）才是事实依据：没出现在回执里的结果，不要向用户声称已完成。\n" +
    "  · 音 / 视频生成节点（yue_gen / breeze_gen / video_gen / remotion）的后端、outputPath、抽卡与显存互斥口径见技能 mtnode-media-gen-nodes；写 yue_gen 的风格提示词与歌词先加载内置技能 minimax-music-prompt / minimax-music-lyrics（提示词 = 一段六句英文散文，不是标签堆）；批次与文生图的防 N² 细则见技能 mtnode-canvas-edit-rules（细则再进 mtnode-canvas-batch-safety）。\n";
  /* @引用、save / wait_file、端子与批次规则已由技能 mtnode-canvas-edit-rules 承载
     （mtnode_canvas_edit 只留卡口与一句指向）；这里只留助手侧的排版动作。 */
  const layoutRules = assistCanvasFree
    ? ""
    : "  · 排版：用 createMarks 分区（box + around:[节点alias] + label：编辑区 / 说明 / 处理区 / 输出区），并放 control 控制节点（ctrlAction=run，不要建 clear「清空」；控制流不走数据线，须直连每个该一键重跑的节点）；用户要编辑或点 ▶ 的节点放上方（较小 y），处理 / 保存 / 长说明放下方或右侧。完整规范见技能 mtnode-canvas-layout-ux。\n" +
    "  · 用户要求整理排版 / 一键排版时：先 mtnode_canvas_get 读节点与绘制的 x/y/w/h，再自行判断，用 mtnode_canvas_edit（layout:false）的 update / updateMarks 校准位置与尺寸（整洁、可编辑节点靠上、绘制跟着节点走）；禁止调用 layout action，勿增删节点、勿改连线，然后简短确认。\n";
  const principleBlock = assistCanvasFree
    ? "原则：本轮与画布无关（宿主按这条消息自动判定）—— 不读写画布、不承诺任何节点改动，只完成任务本身；不要编造不存在的节点或画布。若任务其实要动画布，请按人设那句让用户补一句画布 / 节点再发。回答简洁（交流语言见文末语言口味）。\n"
    : scopeCurrent
    ? "原则：仅操作当前画布；app_state 只给计数与选中 / 焦点，节点列表与正文一律按需 mtnode_canvas_get 现拉，不得凭标题编造节点内容；改节点图、删画布、装/卸 DSH 插件再走确认。回答简洁（交流语言见文末语言口味）。不要编造不存在的节点或画布。\n" +
      "相关性：先自己判断本轮任务是否与画布有关 —— 无关就别读画布（不要调 mtnode_canvas_get），直接完成这一件活；有关再按需现拉。\n" +
      "纪律：长正文一条都不进主上下文 —— 节点之间只写 @标题 引用，禁止把上游节点正文粘贴进 prompt/task（@引用口径见技能 mtnode-canvas-edit-rules）；长文案 / 长说明交给 agent_task 或 input_text 节点落文件，你只报路径；建图时不要贴成品正文当示例，只写一句形态描述。收尾克制：只报改了什么、产物路径、需用户操作的 1–2 处，不复述画布全表。建图—自查—排版这类多轮工作放进子代理上下文，主对话只收最终回执。\n"
    : "原则：可参考其他画布列表；app_state 只给计数与选中 / 焦点，节点列表与正文一律按需 mtnode_canvas_get 现拉，不得凭标题编造节点内容；改节点图、删画布、装/卸 DSH 插件再走确认。回答简洁（交流语言见文末语言口味）。不要编造不存在的节点或画布。\n" +
      "相关性：先自己判断本轮任务是否与画布有关 —— 无关就别读画布（不要调 mtnode_canvas_get），直接完成这一件活；有关再按需现拉。\n" +
      "纪律：长正文一条都不进主上下文 —— 节点之间只写 @标题 引用，禁止把上游节点正文粘贴进 prompt/task（@引用口径见技能 mtnode-canvas-edit-rules）；长文案 / 长说明交给 agent_task 或 input_text 节点落文件，你只报路径；建图时不要贴成品正文当示例，只写一句形态描述。收尾克制：只报改了什么、产物路径、需用户操作的 1–2 处，不复述画布全表。建图—自查—排版这类多轮工作放进子代理上下文，主对话只收最终回执。\n";
  /* 应用状态 JSON 单独成节：每轮都变的最大头，只有独立出来才谈得上单独 diff。
     快照只给计数与选中 / 焦点、连节点索引都不带，这条纪律跟 app_state 贴在一起，模型
     才不会以为快照里就有节点或正文而编造内容（字段真源仍在网关工具描述里）。 */
  const appStateHeads = assistCanvasFree
    ? ""
    : "本轮 app_state 只给节点计数与选中 / 焦点，不含节点索引、更不含正文：要看节点列表用 mtnode_canvas_get 缺省档（detail:\"minimal\"，每节点只给标题 / 描述(note) / 类别）；要看连线 / 绘制 / 分组 / 树再加 sections，要看配置用 detail:\"standard\"，要看某节点正文 / 提示词用 ids:[标题或 id] + detail:\"full\"。快照里没有的一律不要编造。\n";
  const appStateBlock = appStateHeads + "当前应用状态 JSON：\n" + stateJson;
  const latest = skillWrap ? skillTaskPrompt(skillWrap) : t;
  /* 首轮也要带标记，理由同会话侧：不带标记时用户原话只是最后一行，容易被当成系统设定的一部分。 */
  let input = hist ? hist + "\n\n用户(最新)：" + latest : "用户(最新)：" + latest;
  const assistMaxTok = dshRunMaxTokens();
  /* 三个可见集通道的助手侧取值：助手没有节点也就不可能接入数据库副本（dbGrounded 恒 false）；
     noCanvas = 本轮被自动判定「与画布无关」（Gate B 助手侧，判据 agentCanvasTurnRelated），
     与会话侧同一个整档闸。名单与 dshRunOnce 用同一个 dshHiddenToolsFor 算，否则判据一开，
     分节快照与真实运行签名就长期错开（快照每轮白作废）。 */
  const assistLean = typeof dshLeanToolsOn === "function" ? dshLeanToolsOn() : false;
  const assistHide =
    typeof dshHiddenToolsFor === "function"
      ? dshHiddenToolsFor({
          pure: assistPure,
          dbGrounded: false,
          lean: assistLean,
          noCanvas: assistCanvasFree,
          /* 工具族按需注册（browser_* / 素材 / 音视频）：与 dshRunOnce 同源 ——
             roundText 必须是这一轮要发给模型的原话（input），否则分节快照与真实
             运行签名长期错开。noBrowser 整档闸同理（助手只有「与画布无关」这一档）。 */
          noBrowser: assistCanvasFree && !assistPure,
          roundText: input,
        }).join(",")
      : "";
  /* 无画布档下画布规则段全为空串：buildSections 丢空节，fallback 的 join("") 同样不占位，
     两条路径拼出来的结果一致。 */
  /* 每一段都可被「设置 → 内置能力」覆盖（id 见 agent-prompts/index.json）：
     没有覆盖时 PS 原样返回上面算好的那一段，拼接结果与拆分前逐字一致。 */
  const assistSections = {
    persona_host: PS(
      assistCanvasFree ? "assist.persona.canvas_free" : "assist.persona.canvas",
      personaHost,
    ),
    scope: PS(
      assistCanvasFree
        ? "assist.scope.canvas_free"
        : scopeCurrent
          ? "assist.scope.current"
          : "assist.scope.global",
      scopeBlock,
    ),
    canvas_rules: PS("assist.canvas_rules", canvasEditRule),
    superconnect_rules: PS("assist.superconnect_rules", superConnectRule),
    devnode_rules: PS("assist.devnode_rules", devNodeRule),
    vision_media_rules: PS(
      assistCanvasFree ? "assist.vision_media_rules.none" : "assist.vision_media_rules.full",
      visionMediaRules,
    ),
    layout_rules: PS("assist.layout_rules", layoutRules),
    principle: PS(
      assistCanvasFree
        ? "assist.principle.canvas_free"
        : scopeCurrent
          ? "assist.principle.current"
          : "assist.principle.global",
      principleBlock,
    ),
    app_state: PS("assist.app_state.heads", appStateHeads) + "当前应用状态 JSON：\n" + stateJson,
  };
  /* 节序（app-prompt-sections.js 规范表）+ join:"" ⇒ 拼出来与改造前的整串逐字节一致。
     档位（与会话侧同一套含义）：assistPure（真·纯净）→ 整段空串 = 真正的无 prompt；
     非纯净 → 全量九段（助手这条链没有「基线命中表」这一档：它的人设就是它全部的
     工具说明，用户口径里的「非纯净」在这里等于照旧全量）。 */
  const systemPrompt = assistPure
    ? ""
    : typeof renderSections === "function"
      ? renderSections("assist", assistSections, {
          join: "",
          sig: dshRunSigOf({
            workspace: S.assistRunWorkspace || S.dshWorkspaceFallback || "",
            model: assistOpt("model") || "",
            provider: assistOpt("provider"),
            preset: assistOpt("preset"),
            effort: assistOverclock ? "max" : assistOpt("effort"),
            pure: assistPure,
            lean: typeof dshLeanToolsOn === "function" ? dshLeanToolsOn() : false,
            noCanvas: assistCanvasFree,
            hide: assistHide,
            maxTokens: assistMaxTok,
          }),
        }).text + assistModeContract
      : /* 内核不在（老沙箱只抠单文件）：按同一节序直接串接，结果与分节渲染一致；
           拷问 / 热修契约按同一口径在**整段之后**追加（与会话侧 systemPrompt += GRILL_CONTRACT 同源）。 */
        [
          assistSections.persona_host,
          assistSections.scope,
          assistSections.canvas_rules,
          assistSections.superconnect_rules,
          assistSections.devnode_rules,
          assistSections.vision_media_rules,
          assistSections.layout_rules,
          assistSections.principle,
          assistSections.app_state,
        ].join("") +
        assistModeContract;
  /* ── 这一轮的开轮参数与会话视图完全同构（本轮需求 · 会话为主体）───────────────
     过去这些只存在于 agentSessionSend 里，助手栏这一轮一个都没传，于是：
       · round 缺 → 轨迹的 tr.round = 0 → tokUsageStepNote 直接返回 false，
         每步 token 明细整份不收（轨迹只能按时刻猜归步 = 用户报的「每步 token 缺失 / 错位」），
         段快照也没有轮号（轨迹只好全塞进「全部」）；
       · tokTitle 缺 → 逐轮明细表里这一轮没有标题；
       · images / resumeSession / planMode 缺 → 正文里的内嵌图不真的给模型看、
         暂停后点「继续」变成整轮重发、输入框里敲过 /plan 也不生效。
     补齐后，助手会话与普通会话在轨迹 / 台账 / 续跑 / 计划这几条线上是同一套行为。 */
  const planMode = !!(aidSt && aidSt.planNext);
  if (planMode && typeof PLAN_MODE_USER_DIRECTIVE === "string")
    input = PS("flow.plan_mode_directive", PLAN_MODE_USER_DIRECTIVE) + input;
  /* 超频模式：思考档强制 Max + 注入极限测试提示词（与普通会话同一份判据与文案） */
  if (assistOverclock) input = PS("flow.overclock_directive", OVERCLOCK_DIRECTIVE) + input;
  const resumeRound = !!String((opts && opts.resumeSession) || "").trim();
  /* 续跑轮不重发上下文里已有的图（与 agentSessionSend 同一条判据） */
  const roundImages =
    resumeRound || typeof dshRunImages !== "function" ? [] : dshRunImages(t);
  let assistHitMaxTokens = false;
  const assistAutoResumeSid =
    !resumeRound && prevInterrupted && prevInterrupted.sid && !skillWrap
      ? String(prevInterrupted.sid)
      : "";
  const assistResumeSig = assistAutoResumeSid
    ? String(prevInterrupted.sig || "")
    : opts && opts.resumeSessionSig
      ? String(opts.resumeSessionSig)
      : undefined;
  /* AI 活动登记：助手栏这一轮也是**会话轮**（runKey = agent:<会话id>，与运行队列同一个
     键 / 同一张面板），登记与收尾都走 session 族那一套函数。 */
  agentAiSessionBegin(aidSt, { model: assistOpt("model"), provider: assistOpt("provider") });
  let aiOutcome = "ok";
  try {
    const final = await dshRunTask(input, {
      runKey: rk,
      /* 会话轮号：第 N 轮 = 这条会话里用户第几次发送（与轨迹轮头、每步 token 明细同一把键） */
      round: agentRoundOfRun(aidSt),
      tokTitle: (opts && opts.tokTitle) || undefined,
      /* 纯净轮命中表只认用户原话（latest），不含 hist 与任何注入段 —— 与上面
         assistSections / dshHiddenToolsFor 用的是同一份 latest（见 app-db.js pureInput）。 */
      userText: latest,
      images: roundImages.length ? roundImages : undefined,
      resumeSession: resumeRound ? String(opts.resumeSession) : undefined,
      autoResumeSession: assistAutoResumeSid || undefined,
      resumeSessionSig: assistResumeSig,
      resumeInput: assistAutoResumeSid ? latest : undefined,
      fallbackInput: resumeRound ? input : undefined,
      fallbackSystemPrompt: resumeRound ? systemPrompt : undefined,
      onSession: (info) => {
        if (aidSt && info && info.sid) {
          aidSt._liveSid = String(info.sid);
          aidSt._liveSig = String(info.sig || "");
        }
      },
      planMode,
      workspace: S.assistRunWorkspace || S.dshWorkspaceFallback || "",
      preset: assistOpt("preset"),
      provider: assistOpt("provider"),
      model: assistOpt("model") || undefined,
      effort: assistOverclock ? "max" : assistOpt("effort"),
      systemPrompt,
      /* 纯净模式（助手栏「模式」菜单里那一枚 · 本次需求）：与会话窗口同一条链 ——
         systemPrompt 置空 + pure 标记下发网关（网关强制空预设文本、引擎按 MTNODE_PURE 移除人设）。 */
      pure: assistPure,
      /* 快速热修轮（助手栏这一枚，见 assistHotfixContract）：与需求拷问互斥 ——
         技能索引里一并摘掉 mtnode-grill-me，免得同一轮两份相反指令。 */
      hotfix: !!assistHotfixContract,
      /* Gate B（助手侧）：与画布无关 → 走 MTNODE_NO_CANVAS 整档闸，画布三件套
         （get / edit / app 合计约 26.0K 字符/步）整个不注册；快照也已换成轻量摘要。 */
      noCanvas: assistCanvasFree,
      onDone: (d) => {
        const m = d && d.metrics;
        if (m) {
          recordDshMetrics(null, m);
          const cap = Number(m.maxTokens) || assistMaxTok;
          const used =
            (Number(m.outputTokens) || 0) + (Number(m.reasoningTokens) || 0);
          if (assistMaxTok > 0 && cap > 0 && used >= Math.floor(cap * 0.95))
            assistHitMaxTokens = true;
        }
      },
      onEvent: (type, data) => {
        /* 出错自动重发（dshRunTask 触发 retry）：看 resumed 决定清不清残文 ——
           · resumed=true（续写）：已显示的部分正文 / 工具列表 / 用量保留（同一轮的内容）；
             **思考槽也保留** —— 思考是这一轮已经发生的事情，续跑起步时轨迹里的思考段
             只被切开收口（app-db.js traceSplitThink）、一段都没删，槽里清掉它就等于
             把用户刚看过的思考抹掉（本 bug：会话里的思考内容被移除；节点侧一直是保留的）。
             新一轮的思考会另起一段，不会与旧思考混成一段。
           · resumed=false（整轮重发）：正文 / 工具 / 用量 / 思考槽全清，从零流式不叠字
             （轨迹也走了 traceReset，留着槽只是残留旧内容）。
           resumed 由宿主按「这一次实际怎么发」给出（见 app-db.js notifyRetry）。 */
        if (type === "retry") {
          /* resumed=true：整轮内容（正文 / 工具 / 用量 / 思考）一律保留，这里一行都不动 */
          if (data && data.resumed) return;
          if (S.thinking) S.thinking[rk] = [""];
          S.assistPending = "";
          S.assistLiveTools = [];
          if (aidSt) {
            aidSt._pending = "";
            aidSt._liveTools = [];
            aidSt._liveBox = null;
            /* 整轮重发：轨迹被换成新的 items，助手栏那份 live 段 DOM 一并作废 */
            aidSt._assistLiveBox = null;
            aidSt._assistLiveSig = "";
          }
          const el = document.getElementById("assist-stream");
          if (el) el.textContent = "";
          /* 思考槽就地清一次：renderAssistPanel 会按清空后的缓冲重建这一行 */
          const th = document.getElementById("assist-think");
          if (th) th.textContent = "";
          renderAssistPanel();
          return;
        }
        if (type === "session" && data && data.sessionId) {
          if (aidSt) aidSt._liveSid = String(data.sessionId);
          return;
        }
        if (type === "reasoning" && data && data.text) {
          pushThinking(rk, 0, data.text);
          assistLiveTick(aidSt, rk);
        } else if (type === "tool" && data && data.name) {
          /* 工具调用只进 liveTools（与运行轨迹的 tool 段），不污染思考文本 */
          const lt = {
            callId: data.callId,
            turn: data.turn,
            step: data.step,
            name: data.name,
            args: data.args || "",
            result: null,
            error: null,
            at: Date.now(),
          };
          S.assistLiveTools = S.assistLiveTools || [];
          if (!S.assistLiveTools.some((x) => x.callId === data.callId))
            S.assistLiveTools.push(lt);
          /* 会话侧读的是会话自己的 _liveTools（与普通会话同一个字段）：两边同一份 */
          if (aidSt) {
            if (!Array.isArray(aidSt._liveTools)) aidSt._liveTools = [];
            if (!aidSt._liveTools.some((x) => x.callId === data.callId))
              aidSt._liveTools.push(lt);
          }
          renderAssistPanel();
          assistLiveTick(aidSt, rk, true);
        } else if (type === "tool-result" && data && data.callId) {
          S.assistLiveTools = S.assistLiveTools || [];
          const tool = S.assistLiveTools.find((x) => x.callId === data.callId);
          if (tool) {
            tool.result = Array.isArray(data.content) ? data.content : [];
            tool.error = data.error || null;
            const lt2 =
              aidSt && Array.isArray(aidSt._liveTools)
                ? aidSt._liveTools.find((x) => x.callId === data.callId)
                : null;
            if (lt2) {
              lt2.result = tool.result;
              lt2.error = tool.error;
            }
            renderAssistPanel();
            assistLiveTick(aidSt, rk, true);
          }
        } else if (type === "text" && data && data.text) {
          S.assistPending = (S.assistPending || "") + data.text;
          if (aidSt) aidSt._pending = (aidSt._pending || "") + data.text;
          assistLiveTick(aidSt, rk);
        } else if (type === "usage" && data) {
          /* 运行中实时 token 消耗（与会话视图同一个字段与口径）。
             **每步 token 的明细必须在这里采集**（本轮需求 · 会话为主体）：助手栏这一轮
             过去整段没有 usage 分支 → st._usageSteps 永远是空的 → 收尾时 m.usageSteps
             不落盘 → 轨迹里每步 token 全缺（只能按时刻猜归步，猜不准的那几步就是
             「未记到」）。tokUsageStepNote 自带 (轮号, 步号)，与轨迹轮头同一把键；
             它没接手（拿不到轮号）时才回落内存时间线，两种口径互斥、绝不重复计。 */
          const u = (aidSt._usageLive = aidSt._usageLive || {
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            reasoningTokens: 0,
          });
          u.inputTokens += Number(data.inputTokens) || 0;
          u.outputTokens += Number(data.outputTokens) || 0;
          u.cacheReadTokens += Number(data.cacheReadTokens) || 0;
          u.reasoningTokens += Number(data.reasoningTokens) || 0;
          try {
            if (
              typeof tokUsageStepNote !== "function" ||
              !tokUsageStepNote(aidSt, rk, data)
            ) {
              if (
                window.MTNodeTrajectory &&
                typeof window.MTNodeTrajectory.noteUsage === "function"
              )
                window.MTNodeTrajectory.noteUsage(aidSt, data);
            }
          } catch (_) {}
          try {
            renderSessionFooterStat();
          } catch (_) {}
        } else if (type === "error" && data && data.message) {
          if (S.assistStopRequested || isCancelishError(data.message)) return;
          S.assistPending = (S.assistPending || "") + "\n⚠ " + data.message;
          if (aidSt) aidSt._pending = (aidSt._pending || "") + "\n⚠ " + data.message;
          assistLiveTick(aidSt, rk);
        }
      },
    });
    if (S.assistStopRequested) {
      /* 用户主动关闭（本次需求）：这一轮助手同样只落一条中性状态行「用户主动关闭会话」，
         已写出的思考 / 工具 / 正文通过 assistFinalizeMsg 完整归档。看门狗自动终止仍按旧口径。 */
      aiOutcome = "cancelled";
      const stopped = agentCleanCancelBody(rk, S.assistPending);
      const autoStop =
        typeof dshRunAutoStoppedSinceStart === "function" &&
        dshRunAutoStoppedSinceStart(rk);
      if (autoStop) {
        msgs.push(
          assistFinalizeMsg(
            aidSt,
            {
              role: "assistant",
              content: stopped || I18n.t("（已终止）"),
              at: Date.now(),
              _interrupted: "auto-stop",
            },
            rk,
          ),
        );
      } else {
        if (String(stopped || "").trim() || agentHasRoundOutput(aidSt, rk, S.assistLiveTools))
          msgs.push(
            assistFinalizeMsg(
              aidSt,
              {
                role: "assistant",
                content: stopped,
                at: Date.now(),
                _interrupted: "cancelled",
              },
              rk,
            ),
          );
        msgs.push({
          role: "user",
          content: "",
          at: Date.now(),
          _src: "user-closed",
          _detail: "",
        });
      }
    } else {
      let body =
        (typeof final === "string" ? final : final && final.text) ||
        S.assistPending ||
        I18n.t("（已完成，无文本输出）");
      body = stripStreamErrors(body) || body;
      if (assistHitMaxTokens) {
        const note = I18n.t(
          "\n\n⚠ 本次输出已接近单次 maxTokens 上限，可能因此提前结束。可回复「继续」接着做，或在设置里提高智能能力的 maxTokens。",
        );
        if (!String(body).includes("maxTokens")) body = String(body || "") + note;
        toast(
          I18n.t("画布助手可能因输出 token 上限提前结束，可回复「继续」"),
          "warn",
        );
      }
      const msg = {
        role: "assistant",
        content: body,
        at: Date.now(),
      };
      /* 思考与输出分家：reasoning = 按步分段的纯思考（不含「🔧」），
         segments = 本轮轨迹段快照，重绘后仍能还原「思考 / 正文 / 工具」步序 */
      const rsn = traceThinkDisplay(
        rk,
        (S.thinking && S.thinking[rk] && S.thinking[rk][0]) || "",
      );
      if (String(rsn).trim()) msg.reasoning = rsn;
      attachTraceSegments(msg, rk);
      /* 每步 token 明细随这一轮的消息落盘（与会话视图同一条 tail 逻辑）：键 = (轮号, 步号)，
         轨迹渲染按键取数 —— 切会话 / 重启后老轮次照样有 token，不再只显示最新那一轮。 */
      try {
        const steps =
          typeof tokUsageStepsTake === "function" ? tokUsageStepsTake(aidSt, rk) : null;
        if (steps)
          msg.usageSteps =
            typeof dshUsageStepsStampRound === "function"
              ? dshUsageStepsStampRound(steps, msg.segments)
              : steps;
      } catch (_) {}
      if (Array.isArray(S.assistLiveTools) && S.assistLiveTools.length)
        msg.tools = S.assistLiveTools.slice();
      msgs.push(msg);
      /* 状态栏「最新语音播报」格（renderer/app-speakbar.js）：没有播报内容时直接显示
         最新一轮的 Agent 答复 —— 这里落消息时先写进去；随后 TTS 若真的念了，
         播报稿会以更晚的时间戳覆盖它。 */
      try {
        if (window.MTNodeSpeakBar && window.MTNodeSpeakBar.setReply)
          window.MTNodeSpeakBar.setReply(msg.content);
      } catch (_) {}
      /* 一轮正常收口 → 内置 TTS 播报（见 renderer/app-tts.js）：画布助手栏这条链自己收尾，
         所以在这里叫一次；会话视图 / 开发者节点绑定会话走的是 agentSessionSend 那条链
         （它自己的收尾里另有一处同样的调用，见它的 st.messages.push(msg) 之后）。
         开关没开 / 模块缺席时它自己直接返回，不产生任何副作用。 */
      try {
        if (window.MTNodeTts && window.MTNodeTts.onTurnEnd)
          window.MTNodeTts.onTurnEnd(body, (spoken) => {
            /* 本轮实际播报的那段话记在消息上：末尾「重播」按它原样再念一遍
               （不必再跑一次摘要模型），见 app-tts.js replay / dshTtsReplayBtn */
            if (spoken) msg._tts = String(spoken);
          });
      } catch (_) {}
    }
  } catch (e) {
    const msg = (e && e.message) || String(e);
    const userClosed =
      typeof dshIsUserClosedError === "function" && dshIsUserClosedError(e);
    const cancelled =
      S.assistStopRequested || isCancelishError(msg);
    /* AI 活动：与上面两个分支的结局同一判据（用户关闭 / 按停都算 cancelled） */
    aiOutcome = userClosed || cancelled ? "cancelled" : "error";
    if (userClosed) {
      /* 用户主动关闭（本次需求）：助手这一轮同样只落中性状态行，不弹红 toast；思考/工具/部分正文一并保留 */
      const body = agentCleanCancelBody(rk, S.assistPending);
      if (body.trim() || agentHasRoundOutput(aidSt, rk, S.assistLiveTools))
        msgs.push(
          assistFinalizeMsg(
            aidSt,
            { role: "assistant", content: body, at: Date.now(), _interrupted: "cancelled" },
            rk,
          ),
        );
      msgs.push({
        role: "user",
        content: "",
        at: Date.now(),
        _src: "user-closed",
        _detail: String((e && e.detail) || msg).slice(0, 4000),
      });
    } else if (cancelled) {
      const body = agentCleanCancelBody(rk, S.assistPending);
      /* 用户按停同样收成一条中性状态行「用户主动关闭会话」（本次需求）：
         取代原来的（已终止），已写出的思考 / 工具 / 正文完整保留。看门狗自动终止不算用户操作。 */
      const autoStop =
        typeof dshRunAutoStoppedSinceStart === "function" &&
        dshRunAutoStoppedSinceStart(rk);
      if (autoStop) {
        msgs.push(
          assistFinalizeMsg(
            aidSt,
            {
              role: "assistant",
              content: body || I18n.t("（已终止）"),
              at: Date.now(),
              _interrupted: "auto-stop",
            },
            rk,
          ),
        );
      } else {
        if (body.trim() || agentHasRoundOutput(aidSt, rk, S.assistLiveTools))
          msgs.push(
            assistFinalizeMsg(
              aidSt,
              { role: "assistant", content: body, at: Date.now(), _interrupted: "cancelled" },
              rk,
            ),
          );
        msgs.push({
          role: "user",
          content: "",
          at: Date.now(),
          _src: "user-closed",
          _detail: String((e && e.detail) || "").slice(0, 4000),
        });
      }
    } else {
      const errBody = agentErrorRoundBody(rk, S.assistPending, msg);
      msgs.push(
        assistFinalizeMsg(
          aidSt,
          {
            role: "assistant",
            content: errBody,
            at: Date.now(),
            _interrupted: "error",
            _interruptErr: msg.slice(0, 500),
          },
          rk,
        ),
      );
      toast(I18n.t("画布助手失败：") + msg, "err");
    }
  } finally {
    if (aidSt) {
      if ((aiOutcome === "error" || aiOutcome === "cancelled") && !aidSt.paused) {
        if (aidSt._liveSid || agentHasRoundOutput(aidSt, rk, S.assistLiveTools) || aiOutcome === "error") {
          aidSt.interruptedRun = {
            sid: String(aidSt._liveSid || ""),
            sig: String(aidSt._liveSig || ""),
            outcome: aiOutcome,
            err: "",
            at: Date.now(),
          };
        }
      } else if (aiOutcome === "ok" && !aidSt.paused) {
        aidSt.interruptedRun = null;
      }
    }
    /* AI 活动收尾：与上面 try / catch 的结局同源（ok / cancelled / error） */
    agentAiSessionEnd(aidSt, aiOutcome);
    S.assistStopRequested = false;
    /* 本轮结果先按**正在跑的那条会话**落盘：不能用 assistPersistBound ——
       它按「当前前台画布的助手会话」取，用户跑的时候切走了画布就会取成 null，
       这一轮的正文 / 思考 / 工具记录于是丢在内存里。 */
    if (aidSt) {
      if (typeof agentMarkSessionDirty === "function") agentMarkSessionDirty(aidSt.id);
      try {
        Promise.resolve(agentTouchSession(aidSt)).catch(() => {});
      } catch (_) {}
    } else {
      assistPersistBound({ touch: true });
    }
    S.assistRunning = false;
    S.assistRunActive = false;
    S.assistRunWorkspace = null;
    S.assistPending = "";
    S.assistLiveTools = [];
    if (aidSt) {
      aidSt._pending = "";
      aidSt._liveTools = [];
      aidSt._liveBox = null;
      /* 这一轮结束：助手栏那份 live 段 DOM 也交回去，下一轮重新建（段序会从 0 重排） */
      aidSt._assistLiveBox = null;
      aidSt._assistLiveSig = "";
    }
    if (S.thinking) S.thinking[rk] = [""];
    /* 会话上的「运行中」一起收（st.running 是唯一真源：左栏徽标 / 会话视图的运行位 /
       运行队列 / 全部终止读的都是它） */
    if (aidSt) aidSt.running = false;
    /* 助手栏这条发送链同样要收口插话（与 agentSessionSend 的 finally 同一口径：
       先结算、再把本轮攒着的那一份落进消息流末尾） */
    try {
      if (aidSt) agentSteerSettleRound(aidSt);
    } catch (_) {}
    try {
      if (aidSt) agentSteerFlushRound(aidSt);
    } catch (_) {}
    agentLiveWatchEnd(aidSt);
    /* 本轮的结果已在上面按会话落盘 */
    persistAssistUi();
    /* 跑的时候刻意不换会话（见 assistRebindToCanvas）；用户若在那期间切了画布，
       现在补一次按当前画布的重绑，助手栏才会真正「切画布就跟着切」。 */
    try {
      if (typeof assistRebindToCanvas === "function") assistRebindToCanvas();
    } catch (_) {}
    renderAssistPanel();
    /* 收轮后左栏的「运行中」要收掉，标题 / 时间戳也可能变了 */
    renderAgentSessionSidebar();
    /* 会话视图正看着这条助手会话时，一轮结束立刻把它重绘出来（同一份 messages） */
    try {
      const bindSt = assistBoundSession();
      if (bindSt && String(S.agentActiveId || "") === String(bindSt.id))
        renderAgentSession();
    } catch (_) {}
    updateRunQueuePanel();
    endSaveNodeHold();
    /* 这一轮收尾后按序发出排队中的下一条（与其它会话同一条队列、同一套排水口）：
       队列是那条会话自己的，切视图 / 切会话都不影响它。 */
    if (aidSt) agentDrainQueue(aidSt);
  }
}

/* 助手这一轮每来一块（思考 / 正文 / 工具 / 报错）就把两边一起刷一次（本轮需求 · 单一根源）：
   · 助手栏：只就地改 live 行的那几个元素（正文 / 思考），不整表重建；
   · 会话视图若正看着这条会话：走会话自己那一套重绘（agentUiSoon 合并帧 + paintAgentStream /
     agentLiveRepaint），与在会话里直接跑一轮的显示完全同一条路。
   两边都按**同一个运行键**取轨迹，所以字面完全一致。 */
/* 助手栏 live 行的刷新限频（本次修复：分段渲染下仍然保留这一道闸）：
   分段模式每帧只对账新增段（便宜），但有分段轨迹之前的旧路径仍会整段写入 ——
   把 87 万字的思考整段赋给 textContent，赋值本身 0.2ms，随后的排版要 **153ms**
   （元素高达 38 万 px），按 30fps 每帧写一次就等于「一思考就卡」。这里统一限到
   150ms 一次，尾随定时器补最后一帧（最后一个字不会漏）。会话视图那边的刷新不受影响。 */
const ASSIST_TICK_PAINT_MS = 150;
let _assistTickAt = 0;
let _assistTickTimer = 0;
let _assistTickPending = null;
/* 面板这份 live 段 DOM 与会话视图那份可能同时在文档里（切到会话视图时助手栏只是隐藏，
   DOM 还在）：两边都挂着 #agent-think / #agent-stream 的话，会话视图的就地更新
   （updateAgentLiveThink / paintAgentStream 按 id 找元素）会写到面板那一份上。
   面板自己不走那两个函数（它直接调 agentLiveSegsEl），把 id 摘掉即无副作用。 */
function dshAssistLiveIdsStrip(box) {
  if (!box || typeof box.querySelectorAll !== "function") return;
  const els = box.querySelectorAll("#agent-think, #agent-stream");
  for (let i = 0; i < els.length; i++) els[i].removeAttribute("id");
}
function assistPanelPaint(st, rk) {
  const list = document.getElementById("assistList");
  if (!list) return;
  /* 分段模式（与左侧会话视图同一套渲染器）：只对账新增段，思考摘要条的字数 / 强度条、
     正文与工具卡都按段序就地更新 —— 中途内容不会再被拼成一块堆在最底下。 */
  const segItems =
    st && typeof agentChatSegItems === "function" ? agentChatSegItems(st) : null;
  const segBox = st && st._assistLiveBox;
  if (segItems && segBox && segBox.isConnected) {
    try {
      agentLiveSegsEl(segBox, st, null, segItems);
      dshAssistLiveIdsStrip(segBox);
    } catch (_) {}
  } else if (segItems) {
    /* 分段轨迹刚就位（开轮那一帧还没有）：整表重绘一次把它挂上，之后都走上面的就地对账。
       面板现在显示的不是这条会话（用户切了画布 / 切了会话）就什么都不做 ——
       否则每条 tick 都会白重建一次整栏。 */
    const shown = typeof assistBoundSession === "function" ? assistBoundSession() : null;
    if (shown && String(shown.id) === String(st.id)) {
      renderAssistPanel();
      return;
    }
  } else {
    const body = document.getElementById("assist-stream");
    if (body)
      body.textContent = traceSayDisplay(
        rk,
        (st && st._pending) || S.assistPending || "",
      );
    const th = document.getElementById("assist-think");
    if (th)
      th.textContent = traceThinkDisplay(
        rk,
        (S.thinking && S.thinking[rk] && S.thinking[rk][0]) || "",
      );
  }
  scrollElToBottomIfStuck(list);
}
function assistLiveTick(st, rk, toolsChanged) {
  _assistTickPending = { st: st, rk: rk };
  const runPaint = () => {
    _assistTickTimer = 0;
    _assistTickAt = Date.now();
    const p = _assistTickPending;
    _assistTickPending = null;
    if (p) assistPanelPaint(p.st, p.rk);
  };
  const wait = ASSIST_TICK_PAINT_MS - (Date.now() - _assistTickAt);
  if (wait <= 0) {
    if (_assistTickTimer) {
      clearTimeout(_assistTickTimer);
      _assistTickTimer = 0;
    }
    runPaint();
  } else if (!_assistTickTimer) {
    _assistTickTimer = setTimeout(runPaint, wait);
  }
  if (!st || typeof agentViewIs !== "function") return;
  if (!agentViewIs(st)) return;
  if (toolsChanged) agentUiSoon("tools", () => agentLiveRepaint(st));
  else
    agentUiSoon("stream", () => {
      paintAgentStream(st);
      if (typeof updateAgentLiveThink === "function") updateAgentLiveThink(st);
    });
}

/* 这条会话有没有「待发批注」（唯一口径 = renderer/app-annotate.js 的 pendingCount：
   body 非空、且还没发出去的那些批注胶囊）。有它时**输入框可以留空照样发送** ——
   用户口径（本次需求）：「当存在批注时，输入框可以为空并发送」。
   批注正文只在发送那一瞬由 takeForSend 拼进消息，所以这里只回答「有没有」，不取件。 */
function annoPendingOf(st) {
  try {
    if (!st || !window.SessionAnnotate) return false;
    if (typeof SessionAnnotate.pendingCount !== "function") return false;
    return SessionAnnotate.pendingCount(st) > 0;
  } catch (_) {
    return false;
  }
}

/* 助手栏发送的唯一入口（本轮需求 · 单一根源）：与会话视图里打一句话走**同一条链**
   （agentSessionSend）—— 忙就进同一条发送队列、空闲才开轮，两侧的行为不可能再分叉。
   「发送才建会话」的旧口径保留在这里：还没有当前助手会话就先建一条再交给它。 */
async function assistPanelSend(text) {
  const t = String(text || "").trim();
  /* 空输入框也放行的一种情形：输入区上方已经有写好的批注（用户口径 · 本次需求）。
     正文由 agentSessionSend 里的 takeForSend 拼出来，这里只是别在门口把它挡回去。 */
  if (!t && !annoPendingOf(assistBoundSession())) return null;
  if (S.assistRunning) return null; /* 运行中由界面按钮走 assistStop，不在这里抢跑 */
  const preSt = assistBoundSession();
  if (
    preSt &&
    !preSt._lcLoaded &&
    !preSt._lcMissing &&
    typeof agentEnsureSessionBody === "function"
  )
    await agentEnsureSessionBody(preSt);
  const st = assistEnsureSessionForSend(t);
  if (!st) return null;
  if (!st.title || st.title === I18n.t("新会话"))
    st.title = assistSessionTitleOf(t);
  agentMarkSessionDirty(st.id);
  return agentSessionSend(text, { sessionId: st.id });
}

function assistStop() {
  /* 停止的唯一口径 = 这条助手会话在跑（本轮需求 · 单一根源）：不管这一轮是从助手栏
     还是从会话视图发起的，按的都是同一个运行键 —— 面板上的「■ 终止」在会话视图发起
     的那一轮里同样有效（否则 S.assistRunning 为假就什么都不做，用户点了没反应）。 */
  const st = assistBoundSession();
  const running =
    !!S.assistRunning ||
    (st && typeof sessionIsRunning === "function" && sessionIsRunning(st));
  if (!running) return;
  S.assistStopRequested = true;
  S.assistRunActive = false;
  /* 取消的是**会话的运行链**（本轮需求 · 单一根源）：与在会话视图里点停止是同一条命令，
     所以运行队列里也只有那一行、点哪儿都一样。 */
  dshCancelActive(assistRunKeyOf(st));
  updateRunQueuePanel();
}

/* ============ 智能会话画布(全屏 agent 会话,等于常驻的智能任务) ============ */

/* ── 会话「所属画布」(canvasWfId) ──
   会话过去每轮都现取用户此刻看到的画布（S.wf），用户一切去别的画布干活，会话就漂到
   那张图上去了。现在会话在「新建那一刻」就绑定一张所属画布，之后它的画布读写、工作区、
   数据库接地都精准落在所属画布上，与前台切到哪张图无关。
   这里只负责产出与规范化绑定值；开轮时按这个 id 解析回画布对象（app-db.js dshRunTask 的 boundWf）。 */
function currentVisibleWfId() {
  const w =
    typeof currentVisibleWf === "function"
      ? currentVisibleWf()
      : typeof S !== "undefined"
        ? S.wf
        : null;
  return w && w.id ? String(w.id) : "";
}
/* 节点绑定会话（开发 / 细化 / 问询 / 工具·函数开发 / 智能任务）绑节点所属画布；
   解析不到就退回用户此刻看到的画布，绝不留空。 */
function canvasWfIdForNode(node) {
  try {
    if (node && typeof ownerWfOfNode === "function") {
      const w = ownerWfOfNode(node);
      if (w && w.id) return String(w.id);
    }
  } catch (_) {}
  return currentVisibleWfId();
}
/* ── 自检与长时纪律（会话系统提示的行为纪律，唯一一处）────────────────────
   瘦身口径（用户已确认）：系统提示只留**四条硬闸短句**，「可删软性建议，只留硬闸」——
   理由、做法、清单与留痕细则搬到内置技能 mtnode-agent-skills/mtnode/self-check/SKILL.md，
   这里只留一句指向。删掉的软性条目（不空转、浏览器留痕）都在技能里。
   保留的四条：
     · 问用户的两个入口（浏览器 → browser_help，其余 → ask_user_question）；
     · 两道自检（阶段自检 + 交付前全检）；
     · todo 清单随手收口；
     · 先自修 + 硬断言带证据（合并成一条）。
   浏览器一侧的纪律（接管期间停手、凭据不进对话、危险动作先问）写在 browser_help /
   browser_type 的工具描述里，此处不重复。 */
const SELF_CHECK_DISCIPLINE =
  "\n\n【自检与硬闸】\n" +
  "· 问用户只有两个入口：**与浏览器 / 当前页面有关的**用 browser_help；**其它一切询问**（共识确认、方案与范围选择、补充信息、可否开工）一律用 ask_user_question —— 网关会拒绝与浏览器无关的 browser_help。\n" +
  "· 自检两道：每个阶段 / 大步骤后自检一次（产出对不对、证据齐不齐），交付前对照最初目标做一次全检，漏项与猜测都算不合格。\n" +
  "· todo_write 清单随手收口：每条做完立刻标 completed，交付前把整份状态写死，绝不留模糊条目收尾。\n" +
  "· 产出与原目标不符或缺证据时：先自己修好 / 补证据并重跑那一步，修不好才带「试过什么、卡在哪、需要什么」来问；硬断言必须给可复核依据（来源 URL / 命令输出摘要 / 文件或截图绝对路径），拿不到就说「未验证」，不用印象补全。\n" +
  "细则（自修口径、证据形态、不空转、浏览器留痕）见技能 mtnode-self-check。";

/* 快速热修轮的「自检与硬闸」变体（用户口径：热修只求最快且高效地修完）：
   上面那段里有两条正好在拖慢热修 —— 「每个阶段 / 大步骤后自检一次 + 交付前全检」
   逼模型每步回头验收，「todo_write 清单随手收口」与热修的「不登记清单」直接相反。
   变体只留两条不花时间、只防说错话的硬闸（问用户的入口、硬断言带证据），
   并把验证口径收紧成「改完跑一次能证明它的检查即可」。 */
const SELF_CHECK_HOTFIX =
  "\n\n【自检与硬闸 · 快速热修】\n" +
  "· 问用户只有两个入口：**与浏览器 / 当前页面有关的**用 browser_help；**其它一切询问**（歧义点、范围选择、补充信息）一律用 ask_user_question —— 网关会拒绝与浏览器无关的 browser_help。\n" +
  "· 热修只求快：不登记 todo 清单、不做阶段自检与交付前全检；改完跑一次能直接证明这次改动的检查即可。\n" +
  "· 硬断言必须给可复核依据（命令输出摘要 / 文件或截图绝对路径），拿不到就说「未验证」；改完发现不对先自己修一次，修不好才带「试过什么、卡在哪」来问。";

/* 会话列表：**索引**从主进程 agent-sessions/index.json 载回（app-boot.js 的启动链），
   正文按需读回（懒加载，见下面 agentEnsureSessionBody 那一段）；活动会话由
   config.agentActiveId 指定（随设置文件走，与会话正文无关）。 */
function agentSessions() {
  if (!Array.isArray(S.agentSessions)) S.agentSessions = [];
  /* 所属画布水合：历史存档没有 canvasWfId → 规范成空串（表示「未绑定」）。
     开轮时按当时画布补绑一次并落盘，见 app-db.js dshRunTask 的 boundWf 解析。 */
  for (const s of S.agentSessions)
    if (s && typeof s.canvasWfId !== "string") s.canvasWfId = "";
  /* 所属应用水合：新建开发会话时带上的 appId 标记（开发页按它过滤会话，见
     renderer/app-app-flow.js 的 appSessionsOf）。老存档没有这一位 → 规范成空串 =
     不属于任何应用；只在读列表时归一，不动 60 条截断与其它任何逻辑。 */
  for (const s of S.agentSessions)
    if (s && typeof s.appId !== "string") s.appId = "";
  /* 标题标记水合：titleAuto（被引擎首轮自动命名过）/ titleLocked（用户手改过）
     归一成布尔 —— 老存档没这两位就是 false，不报错也不给旧会话凭空上锁。 */
  for (const s of S.agentSessions)
    if (s) {
      s.titleAuto = !!s.titleAuto;
      s.titleLocked = !!s.titleLocked;
    }
  /* 计划闸豁免位水合：noPlanFlow 与 imAgent 参与 app-plan.js 的 planFlowExemptSession 判据；
     落盘见 persistAgentSession，这里把从配置载回 / 旧存档缺位的会话归一好。 */
  for (const s of S.agentSessions)
    if (s) {
      s.noPlanFlow = !!s.noPlanFlow;
      s.imAgent = !!s.imAgent;
      /* 画布助手会话标记（本轮需求）：老存档没有这一位 → false = 普通会话 */
      s.assist = !!s.assist;
      s.assistEnded = !!s.assistEnded;
    }
  /* 从配置载回的会话做一次水合（planDelivered / plan → 运行时字段）；
     水合过就有 _planHydrated 标记，后续调用只是几次属性读，开销可忽略。 */
  if (typeof planHydrateSession === "function")
    for (const s of S.agentSessions) planHydrateSession(s);
  /* 轮次标签（本次需求改为「会话时间区间」）不需要水合：区间从消息历史现推
     （agentRoundRange），没有第二个计数器、也没有持久键要搬。 */
  /* 开发 / 细化绑定会话的水合：旧版把整份任务书当作首条 _src:"dev-node" 用户消息，
     现改为写入 _devContract（发送时注入系统提示）；载回旧会话时做一次迁移。 */
  if (typeof devContractHydrateSession === "function")
    for (const s of S.agentSessions) devContractHydrateSession(s);
  /* 旧存档的绑定会话标题还带着「开发 · 」前缀（本轮起新会话不写它）：载回时去掉，
     不用等用户重开一条。判据是绑定会话的契约字段，普通会话的标题一个字不动。 */
  for (const s of S.agentSessions)
    if (s && s._devContract) {
      const bare = sessionTitleDropDevWord(s.title);
      if (bare !== String(s.title || "")) s.title = bare;
    }
  /* 「先拷问需求（grill-me）」水合（本次需求）：会话级开关**缺省开** ——
     老存档 / 没点过这一枚的会话都没有这一位，统一归一成 true（与开发节点 devGrill
     「没写过 = 默认开」同一口径）；用户点过关掉的会话是布尔 false，原样留着。 */
  for (const s of S.agentSessions)
    if (s && typeof s.grill !== "boolean") s.grill = true;
  /* 「快速热修」水合（本轮需求）：会话级开关**缺省关** —— 没写过这一位的会话一律归一成
     false（与开发节点 devHotfix「没写过 = 默认关」同一口径）；用户点开的会话是 true，原样留着。 */
  for (const s of S.agentSessions)
    if (s && typeof s.hotfix !== "boolean") s.hotfix = false;
  /* 互斥水合（用户口径）：老存档里「纯净模式 + 快速热修」同时为真 → 按热修优先归一
     （热修是用户显式打开的档，纯净与它互斥时纯净让位，与模式菜单的写入口同一口径）。 */
  for (const s of S.agentSessions)
    if (s && s.hotfix === true && s.pure === true) s.pure = false;
  /* 纯净模式语义迁移（用户口径 · 上一轮）：纯净模式过去是**默认档**（新会话缺省开），语义是
     「只按本轮原话命中注入分节」；现在它改成「真正的无 prompt」，而那份命中表成为
     **非纯净 + 不开其它模式**时的默认档。于是老存档里那些默认开着的纯净会话就地归一：
     纯净关掉、拷问也一并关掉（它在纯净开着的时候本来就没注入过契约）—— 两者合起来，
     这条会话的提示词与迁移前逐字一致；用户此后点纯净才是「一个字都不发」。
     **只迁一次**：判据是会话自己的 pureV2 标记（随会话落盘，见 agentSessionMetaForDisk）。
     本函数是读列表的热路径（每次落盘、每次重绘都会调），无标记地「见 pure 就按回 false」
     会把用户刚点开的纯净模式当场改回去 —— 表现就是「纯净模式 toggle 点了不亮」。
     迁完打标，此后 pure 只由用户自己点（两处写入口都会打这个标）。 */
  for (const s of S.agentSessions)
    if (s && s.pureV2 !== true) {
      if (s.pure === true) {
        s.pure = false;
        if (s.grill !== false) s.grill = false;
      }
      s.pureV2 = true;
    }
  /* 「简报模式」水合（本任务）：会话级开关**缺省关** —— 老存档 / 没开过这一位的会话
     一律归一成 false（每步都要多一次模型调用，没写过就当没开）。
     注意别把它改成「按全局默认 briefOn 播种」：全局档只管**新建**会话（见 briefDefaultOn），
     老会话各记各的 —— 用户口径是「关掉只影响之后的会话，之前开着的保持开启」。 */
  for (const s of S.agentSessions) if (s && typeof s.brief !== "boolean") s.brief = false;
  /* 「对话」视图子 Tab 的水合（本任务）：只有 "brief" / "raw" 两档有意义，其余（缺位 /
     老存档 / 认不出的值）一律归成空串 = 「没选过」，打开会话时按简报模式取默认
     （开着就停在简报 · 用户口径），重启回来不会停在半不存在的档上。 */
  for (const s of S.agentSessions)
    if (s && s.briefTab !== "brief" && s.briefTab !== "raw") s.briefTab = "";
  /* 懒加载钩子：眼前这条会话若只有索引（正文还在盘上），就地发起一次读回 ——
     读回来会重画一帧。这是**唯一**的自动加载点，其余读正文的入口显式 ensure
     （轨迹·改动栏 / 全局搜索 / 续跑），所以「什么会被读进内存」是可预期的。
     无副作用：不新建会话、不动 activeId（agentEnsureViewSessionBody 只查表）。 */
  agentEnsureViewSessionBody();
  return S.agentSessions;
}
/* 旧版开发 / 细化会话迁移：首条 _src:"dev-node" 消息里是整份任务书 →
   搬进 s._devContract，消息内容缩成用户关键输入（本次开发需求 / 细化范围）行。
   幂等：新形态会话（消息已精简、_devContract 已就位）直接跳过。 */
function devContractHydrateSession(s) {
  if (!s || s._devContractHydrated) return;
  s._devContractHydrated = true;
  /* 新形态会话重启后只有持久化的 devContract 字段：还原成运行时字段 _devContract */
  if (!s._devContract && s.devContract) s._devContract = s.devContract;
  if (s._devContract) return;
  const msgs = Array.isArray(s.messages) ? s.messages : [];
  const first = msgs[0];
  if (!first || first.role !== "user" || first._src !== "dev-node") return;
  const body = String(first.content || "");
  /* 任务书在创建会话时按当时 UI 语言写入：兼容当前语言与中文原文两种抬头 */
  const headers = [I18n.t("【开发任务书】"), "【开发任务书】"];
  let isFull = false;
  for (const h of headers) if (body.indexOf(h) >= 0) isFull = true;
  if (!isFull) return;
  let visible = "";
  if (typeof devReqTextOfMessage === "function") {
    const req = devReqTextOfMessage(first);
    if (req) visible = I18n.t("本次开发需求：") + req;
  }
  if (!visible) {
    const scopePrefixes = [I18n.t("用户指定的细化范围："), "用户指定的细化范围："];
    for (const p of scopePrefixes) {
      const at = body.indexOf(p);
      if (at < 0) continue;
      const scope = body.slice(at + p.length).split("\n")[0].trim();
      if (scope) {
        visible = I18n.t("用户指定的细化范围：") + scope;
        break;
      }
    }
  }
  /* 还原不出关键输入（如旧细化会话无范围行）：保持原样，不破坏旧会话展示 */
  if (!visible) return;
  s._devContract = body;
  first.content = visible;
}
/* ── 会话正文的懒加载（本次需求 · 用户已确认口径）────────────────────────────
   agentSessions 已从 config.json 拆到 agent-sessions/：启动只读**索引**（左栏字段），
   正文按需读回。读正文的入口只有这四处，全部收在这里：
     · 选中 / 渲染一条会话（含开发页覆盖态、搜索跳转、续跑）→ agentEnsureSessionBody
     · 全局搜索接会话内容 → agentEnsureAllSessionBodies（后台批量，齐了再出结果）
     · 轨迹 / 改动栏 → 它渲染的就是当前会话，由上面那条覆盖
     · 续跑 / 发送 → agentSessionSend 起轮前 ensure + flush
   没加载的会话在内存里只有索引字段（messages = []），界面按空会话渲染 ——
   所以任何**新读正文**的地方都必须先 ensure，这也是「本轮只改读正文的调用点」的落点。 */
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
/* ── 简报按轮存档（任务 4/8：简报随会话落盘，每轮一份，重启仍在）────────────────
   存在哪：会话文件顶层的 roundBriefs —— 键 = **该轮末助手消息的时间戳**（就是对话里那一条
   答复的 at），值 = 那一轮的定稿简报 { at, summary, items:[{text, stepIds, status}], stale }。
   为什么要另开一份存档：简报只活在调度器内存里（renderer/app-brief-sched.js 从不落盘），
   而会话正文日常走追加段（<id>.jsonl 只追加消息），基线文件顶层字段一个字节都不动 ——
   光把 st.roundBriefs 摆在内存里，重启就没了（定义在这一段的最前面：读回正文要用它合并盘上
   那一份，见下面 agentEnsureSessionBody）。
   三条写入口径（缺一不可）：
     ① 只写**定稿版**：中途那一版随时会被下一版顶掉，进存档只是噪声（调度器 state().final
        标的就是它，见 app-brief-sched.js 的 s.finalBrief）；
     ② 一轮只写一次，且只在定稿落地那一刻写：不与正文的追加段抢写序（那条通道管「消息变长」，
        这条只管顶层一个键）；
     ③ 走主进程既有的字段级通道 session:patch（PATCH_KEYS 里的 roundBriefs）：按 id 直写
        会话文件顶层那个键，不另开写盘路径。
   落盘失败降级为「本次内存可见」：st.roundBriefs 已经改好、界面照旧，只如实记一行、不抛不弹窗，
   并标脏让下一次整份落盘（agentSessionMetaForDisk 里有这个键）把它带上。 */
const ROUND_BRIEF_MAX = 24; /* 存档最多留最近 24 轮（键是毫秒时间戳，多的从最旧那头丢） */
const ROUND_BRIEF_ITEM_CAP = 12; /* 单轮要点条数上限 */
const ROUND_BRIEF_TEXT_CAP = 400; /* 单条要点正文上限（简报一条本来就只有一两句） */
/* ── 这一窗里「已经给用户看过的那一版简报」（id → { 该轮存档键 → 简报 }）──────────
   为什么要有这份内存副本（用户报障：上一轮的简报在下一轮被清空重置）：
     · 调度器手里永远只有**一版**（state() = 当前那一版，下一轮一开始就被新版顶掉）；
     · 按轮存档又要等「轮末定稿 + 写盘成功」；
     · 于是新一轮一开始，上一轮的卡位既不是「最后那一轮」（不再读调度器），存档又可能
       还没到位（定稿调用超时 / 失败 / 写盘失败 / 用户当时停在「原始」那一片），
       卡位就退回「原文摘录」—— 用户看过的简报凭空消失。
   这里按轮留一份：**上过屏的一版不许再被顶掉**（取值优先级见 agentBriefOfRound）。
   只活在内存里（本窗可见），不落盘、不改存档口径；最多留最近 ROUND_BRIEF_MAX 轮。 */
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
/* 定稿版落地 → 写一次存档（唯一写入口，调用点 = 简报画笔那一支，见 agentBriefPainterBind）。
   keyOverride（任务 5/8）：回填某一旧轮时显式给那一段的存档键（该轮末助手消息 at）——
   不给就按内存里记账的那一轮（T4 的口径，一字不改）。
   返回 true / Promise<boolean>；失败一律降级，不抛。 */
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
      /* 标题是例外（真机 bug：重启后标题又被改回「新会话」）：用户亲口改过的名字
         （titleLocked）在懒加载口径下只落过索引，盘上那份会话文件的 title 还是旧值。
         读回正文不许把它盖回去 —— 保住内存里这一份，并立刻补写进会话文件，否则下一次
         保存又会把旧值写回索引，形成「重启一次退一次」的死循环。 */
      const keepTitle = String(st.title || "");
      const keepTitleLocked = !!st.titleLocked;
      const keepTitleAuto = !!st.titleAuto;
      /* 同一类「盘上那份是旧快照」的还有三位（任务 4/8 ②：上一轮真机自验发现「重启后
        简报开关与子 Tab 停留位置丢失」）：
           · brief / briefTab（简报模式开关、上次停在哪个子 Tab）—— 它们与标题同一个根因：
             日常落盘只走追加段，会话文件基线顶层那两位停在很久以前，而索引是最后写的那一份；
             读回正文一盖，屏幕上就退回旧值（开关看着被关掉、子 Tab 跳回「原始」）。
             索引那份**更新**，所以两位一律以内存为准，不许盘上那份盖回去；
           · roundBriefs（按轮简报存档）反过来：索引里没有它这一格，内存可能是空的 ——
             盘上那份要并进来（同键以内存为准，见 agentRoundBriefsMerge）。 */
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
      /* 保留条件两条，任一成立就不许盘上那份盖回去：
         ① 用户亲口改过名（titleLocked）；
         ② 索引这份是真名，而盘上那份退化了 —— 是占位名（「新会话」），或者引擎已定名的
            标记（titleAuto）在盘上丢了。②是「快捷会话建的新会话标题回滚成新会话」的主路径：
            小窗建会话时会先落一次盘（文件里写着占位名），此后日常落盘只走追加段、基线顶层
            字段一个字节都不动；这类会话的标题只来自引擎首轮命名 / 首条消息回落，从不置
            titleLocked —— 只认 ① 的话，每次重启读回正文都会把名字退回占位值。 */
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
      /* 台账自愈（真机 bug · 重启后下方 token 统计丢失）：老存档 / 被那条丢账链抹过的会话
         盘上 tokenReport 是 null，而每一步的真实用量随消息落盘（m.usageSteps）——
         就地从消息重建一份，界面与状态栏的累计统计立刻回来（见 app-agent.js 的 tokReportRebuild）。
         一轮正在跑时不重建：那一轮的步数还在长，收尾时 tokMergeRun 会整轮并进台账，
         先建一份再并一次就是双计。 */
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
/* 后台空闲补读（用户已确认口径：「用到才读」+「批量读齐」两条都保留）——
   首屏画完后的空闲时段把还没读回来的会话正文分批读一遍，每批 4 条、批间让出一帧。
   为什么要有它：会话已拆到 agent-sessions/（启动只读索引），于是「用到才读」这条路上
   首次打开一条老会话要现读它那份文件（最大的一条约 5 MB，几十毫秒）。补读把这份等待
   挪到用户没在看的时候；它只是**提前**读，不改变任何语义：
     · 界面早已按索引画好（不阻塞首屏）；
     · 用户在跑一轮会话 / 正在打字时不抢（bodyBusy 判据：任一会话 running 就等下一轮）；
     · 页面不可见（窗口最小化）时不读，回到前台再补。
   即便它完全没跑成（用户秒开秒切），懒加载的按需路径仍然保证功能正确。 */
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

/* ── 会话视图「本页显示哪条会话」（显示覆盖）─────────────────────────────────
   默认 = 用户选中的那条（S.agentActiveId，会话页一字不改）。应用中心的「应用 → 开发」
   三栏页开着时，右栏要显示该页左栏那条开发会话 —— 走这里的显式覆盖，**绝不写
   S.agentActiveId**：开发页开着 / 关着的整个过程中，会话页的选中项、正文与四块面板的
   归属都保持原样（离开开发页即撤掉覆盖，见 app-apps-dev.js 的 appsDevViewClear）。
   历史 bug：开发页直接把 S.agentActiveId 拨过去（清面板与拨 id 两步不同步、或那条会话
   已不在时那一步被静默跳过），于是会话页里**正在跑的另一条会话**的计划 / 任务清单 /
   发送队列会原样留在开发页右栏（用户看到的「点开开发页，右栏冒出进行中的计划表」）。
   覆盖值：
     · ""（空串）= 覆盖开着但**本页还没有会话**（开发页首轮态）→ 用占位空会话渲染：
       正文与四块面板一律为空，绝不回落到会话页的当前会话；
     · 会话 id    = 本页显示这条（它若已不在，同样落到占位空会话）。
   只影响「看」：渲染 / 滚动 / 「用户是不是正看着它」的判断统一走 agentViewIs() /
   agentViewHas()；写操作一律由调用方点名真实会话 id（发送 / 排队 / 暂停 / 终止本来
   就带 sessionId），所以占位空会话永远不会被写到。 */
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
/* 应用开发页首轮态（还没有该应用的会话）的「工作区」写入点（本轮需求 · 需求三）：
   开发页把本页那个应用的本机目录写进来，底部会话对话框的「工作区」芯片就指着用户接下来
   文件真正要落的目录（芯片显示末段目录名，悬浮说明给全路径 + 来源「所属应用的目录」）。
   _appDirWorkspace = 这份目录是「跟着应用来的」，不是用户手填的（见 agentWorkspaceInfo）；
   真正建会话时另有一处强制（app-apps-dev.js 的 appsDevStartDevSession 传 agentWorkspace）。 */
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
/* ── 会话工作目录的唯一写入口（本次需求 · 现场根因）──────────────────────────
   为什么必须收成一个入口：会话的 workspace 有**两份**存档 —— 会话文件本体
   （agent-sessions/<id>.json 顶层 workspace）与索引条目（index.json 的同一个键）。
   落盘层（agentWriteAgentSessions → agent-sessions-store.js 的 saveSessions）只送
   「脏的或正文已读回的」会话：一条既没读回正文、也没被标脏的老会话，它内存里的
   workspace 改动会被**整条跳过** → 旧路径一直留在盘上（真机现场：应用开发根从
   E:\mtnode\apps\test 改成 E:\mtnode\apps\dev 之后，两条开发会话仍记着旧路径，
   「工作目录无效」的弹窗于是每次启动都重现）。所以：
     ① 会话的 st.workspace 一律只经这里改（标脏，索引条目跟着走）；
     ② 同时走主进程字段级通道 session:patch 把会话文件本体也改掉（不读正文）；
     ③ 修正过的值记进 S._wsFixed，正文读回时按它重放（见 agentEnsureSessionBody）。
   桥不可用（老宿主）时退化为：先把正文读回来 → 标脏 → 立即 flush 整份重写。 */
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
/* ── 标题落盘的兜底同步（真机 bug：改好的名字重启后又变回「新会话」）────────────
   为什么光有下面那条 agentPersistSessionTitle 还不够：它只覆盖「显式改名」的三个调用点，
   而标题其实有更多来源 —— 首条消息的回落命名、绑定会话按主题改名、引擎的 session-title
   自动命名。这些路径改的只是内存里的 st.title，落盘那一层却**只把元数据写进索引**：
   会话正文日常走追加段（agentWriteAgentSessionsNow 的 delta 分支），基线文件顶层的
   title / titleAuto / titleLocked 一个字节都不动，而重启对账是**按会话文件重建条目**的
   （agent-sessions-store.js 的 reconcile）—— 于是文件里那份旧占位值（典型就是「新会话」）
   一路盖回索引，用户看到「改名后重启又变回新会话」。
   所以这里加一条兜底：每次落盘时，凡是脏会话就把标题三键与「上次已同步进文件的那一份」
   比一下，不一致就经 session:patch 直写会话文件本体。任何来源的改名都因此自动落盘，
   不需要每个调用点都记得调持久化；patch 回 missing（全新会话盘上还没有文件）不记同步位，
   下一笔保存自动再试。 */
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
/* ── 会话标题的唯一写盘入口（真机 bug：重启后标题又被改回「新会话」）────────────
   根因：改名在懒加载口径下**只落索引、不碰会话文件**（见 agentWriteAgentSessionsNow
   的「脏但正文不在内存」分支）—— 会话文件里的 title 还停在旧值。重启后空闲补读
   （agentWireBodyBackfill）把会话文件读回，agentEnsureSessionBody 的 Object.assign
   一盖，索引里的新标题就退回盘上旧值，随后任意一次保存再把旧值写回索引 = 永久回退。
   所以改名的三处（左栏改名 / 助手栏改名 / /rename）都经这里把标题同步进会话文件本体；
   桥不可用（老宿主）时退化为标脏 + flush，由整份保存带上。 */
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
/* 通知会话主内容右边栏（app-browser.js 的 BrowserAct）：「眼前这条会话」变了。
   右栏据此换活动范围、并按该会话有没有浏览器决定显不显（用户已确认口径）。
   唯一挂钩点 = renderAgentSession（左栏点会话 / 新建 / 删除 / 归档 / 开发页覆盖态
   切换 / 启动恢复都汇到它），取的是**本页显示的会话**（agentViewId），不是
   S.agentActiveId —— 开发页开着时右栏显示的也是本页那条。
   调用期取全局 + typeof 守卫：老壳 / 冒烟没有 BrowserAct 时静默跳过，不动画布。 */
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
/* ── 会话消息**不做条数裁剪**（本次需求 · 用户口径「token 出入量保留全部」）─────────
   历史沿革（留档，避免以后有人再把它加回来）：这里先是「超过 100 条就从头裁」的固定
   条数上限，后改成「按轮保留」（「最少留住 N 轮」×「一轮按 M 条折算」两个常量相乘
   = 1920 条，多余的最老整条消息被切掉）。两版都有同一个后果：一轮被挤出去时，那一轮
   助手消息上的 **usageSteps（每步 token 出入量）**、segments、tools 一起消失 ——
   轨迹视图里就是「token 只保留了最新的一小部分」。
   现在的口径（用户已确认）：**一条都不裁**。按轮保留的那两个常量与裁剪函数已整体删除，
   开轮 / 落盘 / app-db.js 的写入路径都不再裁剪消息。
   代价是长命会话的消息数组与单会话落盘大小随使用时间增长（用户侧回收手段仍是会话归档 /
   删除）；这比「悄悄丢掉用户已经花掉的 token 账」更可接受。 */
/* ── 会话落盘：懒加载 + 合并写盘（本次需求 · 用户已确认口径）──────────────────
   背景：会话正文（agentSessions）原本跟着 config.json 一起落盘 —— 本机实测
   75.8 MB，其中会话 56.1 MB / 74%，于是**每次保存设置**都要整份读写 + 备份
   （探针实测单次主进程同步 775 ms、窗口被拖住 p95 821 ms），而 persistAgentSession
   在渲染层有 180+ 调用点（会话运行中每写一条消息就一次）。
   现在拆成三层：
     ① agent-sessions/<id>.json 每会话一份 + index.json 索引（主进程
        agent-sessions-store.js，三条硬口径见那边文件头）；
     ② 本函数 = **合并窗口**（本次需求从 500 ms 放宽到 2000 ms）：窗口内的连续落盘合并成一次，只送被改动的会话；
        切会话 / 关窗 / 跑画布 / 配置即时保存前立即 flush（见 agentFlushSessionSave）；
     ③ 懒加载：正文没读回来的会话**只更新索引**（送 body: undefined），别的什么都不碰。
   本文档里的 180+ 调用点一个字都不用改：它们只要求「这次改动最终会落盘」。 */
/* 合并窗口（本次需求 · 用户已确认：500 ms → 2000 ms）。
   为什么放宽：会话运行期间窗口内每次落盘 = 把整份会话正文序列化 + 结构化克隆过 IPC +
   主进程同步写盘；长会话（几十 MB）时这几步会周期性占住两端的主线程，用户看到的就是
   「画布一个节点都没动也顿一下」。2000 ms 只影响「运行中的常规写盘」，用户主动操作
   （切会话 / 关窗 / 本轮结束 / 切画布）依旧立即 flush —— 见 agentFlushSessionSave 的调用点。 */
const AGENT_SAVE_MS = 2000;
/* 运行期再放宽一档（本次需求 · 会话最忙时画布交互优先）：轮中每一次「改了」都等窗口过去
   才写，窗口一过就是整份会话文档的快照（序列化 + 过 IPC + 主进程落盘）。会话正在跑的时候
   这类快照最密，且完全不该和用户手上的拖拽抢主线程 —— 所以运行期把窗口放到 4s。
   **只改频率，不改内容**：写的还是同一份会话文档，切会话 / 关窗 / 本轮结束 / 切画布
   照旧走 agentFlushSessionSave 立即落盘（见上文合并窗口的口径）。 */
const AGENT_SAVE_RUN_MS = 4000;
S._sessionDirty = S._sessionDirty instanceof Set ? S._sessionDirty : new Set();
/* 「待删名单」：用户删掉的会话 id。主进程 session:save 只会删 drop 名单里的会话
   （文件 + 索引条目），渲染层不点名就等于没删 —— 本机 bug「删了会话，重启又回来」
   就是这么来的（只从内存数组里摘掉，盘上 index.json 与 as<id>.json 原样留着，
   下次启动 app-boot.js 又从索引读回来）。
   口径（用户已确认）：删 = 彻底删除（不可恢复）；写盘失败时这份名单**不丢**，
   下一次任意保存继续带上重试，同时给用户一次明确提示（绝不静默吞掉）。 */
S._sessionDrop = S._sessionDrop instanceof Set ? S._sessionDrop : new Set();
/* ── 会话落盘增量化（本轮需求 · 已确认计划）──────────────────────────────────
   过去每一次落盘都把**整份会话正文**序列化 → 结构化克隆过 IPC → 主进程整份重写盘，
   长会话时这三笔开销都随消息条数线性涨（合并窗口只是把次数降下来，单次成本没变）。
   现在渲染层只送「本窗口新增的消息条目 + 尾部增长条目的最新内容」：
     { id, cver, from, total, entries, tail:{index,msg} }
   主进程把它们追加到 <id>.jsonl（见 agent-sessions-store.js 的「追加段」段注释），
   超过阈值 / 会话收尾 / 切换会话 / 退出时再整份压回基线。这里只维护三份本地状态：
     · _sessionDiskLen   = 盘上基线 + 追加段已知的 messages 条数（delta.from 的起点）
     · _sessionDeltaCver = 这一会话已送达的批次号（只用于对账 / 诊断，不作为重放判据）
     · _sessionCompact   = 待压缩的会话（随下一次保存一起下发，主进程压回基线）
   任何一项对不上（盘上被外面换过 / 上次没落地 / 会话被压缩变短）→ 退回整份正文，
   绝不靠猜位置把消息贴错。 */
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
/* 真正落盘：脏会话送「增量（新增条目 + 尾部增长条目）」或整份正文（对不上时兜底），
   未加载的只有索引元数据；外加待压名单（compact）与待删名单（drop）。
   **串行化**（追加段的前提）：两笔落盘同时在飞会撞同一个 from —— 第二笔必然被判
   「位置对不上」而白退一次整份重发。调用点照旧直接调 agentWriteAgentSessions，
   内部排成一条链：上一笔落了地，下一笔再按最新状态算 payload。 */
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
        /* 脏但正文不在内存（只有索引里的元数据被改过：归档 / 拖序…）：
           只更新索引条目 —— 主进程见到 body / delta 缺省就绝不碰会话文件。
           **改名不属这一类**：标题另走 agentPersistSessionTitle（session:patch）直写
           文件本体，否则重启补读正文时盘上旧标题会把新名字盖回去。 */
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
/* 落盘回执决定「待删名单」的去留（用户口径 · 已确认）：
   · 成功 → 摘掉（这条会话的索引条目与文件都已经没了）；
   · 失败 → 名单原样留着，下一次任意保存继续带上重试；只提示一次，不每次刷屏。
   为什么必须看回执：界面已经删了、盘上没删掉，就等于「删了重启又回来」——
   这种情况用户必须知道，程序也不能悄悄放弃。 */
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
    /* 手动压缩的记录（本次开发需求 · 拷问共识）：每次压缩一条
       {id, at, count, chars, summary}；**摘要只留最近一份** —— 更早的那些在
       agentCompactRun 里就地抹掉 summary，只留条数与时刻给那一行折叠当标题。
       foldOpen = 各折组的展开态（键 = 折组 id，展开才写 true；默认收起不在表里）。 */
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
  /* 简报按轮存档（任务 4/8）：主通道是 session:patch（一轮定稿版落地时写一次），
     这里带上它是为了**整份正文落盘时不把它丢掉** —— 整份写的语义是「盘上那份 = 这一份」，
     漏一个键就等于把已存的简报抹了。没有简报的会话不写这个键（空对象不进文件）。
     注意：主进程的索引条目只取 META_KEYS，这个键不进索引（它是会话正文顶层的存档）。 */
  {
    const rb = agentRoundBriefsTrim(s && s.roundBriefs);
    if (Object.keys(rb).length) meta.roundBriefs = rb;
  }
  return meta;
}
/* ── 轮中增量落盘（共识 q12 / q16：所有会话统一，会话运行链自己的落盘策略）──────────
   过去正文 / 思考只在这一轮**结束时**才进 messages 并写盘，一崩 / 一刷窗 / 一强制重启，
   整轮回复全没了 —— 盘上只剩轮首落的那条用户消息，界面上就是「会话里只有标题和用户输入」
   （用户报的正是这个现场：磁盘上那条会话只有一条 174 字的用户消息，时间戳停在轮首）。
   现在这一轮还在跑的时候，每 5 秒把轨迹里**已经到达**的思考 / 正文 / 工具段作为一条
   「进行中」的助手消息一起写进会话文件：崩溃后它就在盘上，重启即见，绝不回退成空白。
   · 它不读也不写 st.messages（内存里的会话正文一条都不提前动）：只在序列化的那一刻
     追加一条，所以历史计算 / 计划线 / token 归集看到的东西与改造前完全一样；
   · 只在 running 时存在，轮末 agentLiveWatchEnd 一收就没了（正常收轮永远只落一份完整结果）。 */
/* 节拍从 2s 放宽到 5s（本次需求 · 思考期间不卡）：这枚定时器每次触发都要把轨迹段快照
   序列化 + 过 IPC，长会话下是一笔稳定开销，而它只为「崩溃后还能看到轮中内容」兜底。
   代价上限 = 崩溃最多丢 5s 的轮中输出；**思考段收口时会补落一次**（见 dshOnThinkClosed），
   所以一次思考结束后它的正文已经落在盘上，不会等到下一个 5s 拍点。 */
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
/* 这一轮「到此刻为止」的正文快照（从轨迹取，不碰 messages）：
   没有产出就返回 null（不落空壳）。段快照一并带上，轨迹 / 改动两栏重启后也读得出来。

   **工具记录也必须带上（本轮修复 · 用户报「重启后会话里的 agent 行为全丢」）**：
   段快照里的 tool 段只有 callId / step，名字 / 参数 / 结果全在工具记录（st._liveTools）里；
   过去这一份只收思考与正文，于是「跑一轮中途关掉 / 重启」落盘的那条消息里有 60 多条
   tool 段、却一条工具记录都没有 —— 重启读回来时每一段都配不上记录，会话里所有工具卡
   整块消失（只剩一行行思考）。段与记录同源，必须一起落盘。
   同理带上联网工具的原始块（webTools），否则重启后引用来源也一起没了。 */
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
  /* 正文 / 思考的拼法必须与收尾（traceSayDisplay / traceThinkDisplay）和渲染层的重建
     （dshMsgSegsViewable）**逐字同口径**：say 段之间空一行、err 段以「⚠ 」附尾。
     旧口径用 "" 直连，重启回来这条快照的 content 与「段拼出来的正文」对不上 →
     整条消息判成「不能按段渲染」，退回「一整块思考 + 整段正文」：
     用户看到的就是所有思考被压成一坨（thinking / tool 的时间线一起没了）。 */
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
/* 会话正文的 messages 列表（落盘形状，整份与追加段共用同一份）：
   整对象（含 reasoning / tools / segments / usageSteps），**条数不裁**
   （本次需求：一条都不裁，见本文件上方「会话消息不做条数裁剪」的口径说明）。
   轨迹与改动两栏的数据源就是每条助手消息的 m.segments / m.tools / m.usageSteps，
   历史上两次条数闸（固定 100 条 / 按轮 1920 条）都在这里与开轮处把最老的整条消息切掉，
   那一轮的每步 token 也跟着没了 —— 现在整道去掉。
   segments 仍限单段字数（只夹长，段一条不丢，见 agentSegsForDisk）——
   段一丢，工具 chip 就会从消息尾部压住最终回复。
   轮中增量（见 agentLivePartialMsg）：这一轮还在跑就把已到达的那半段追加在**序列化结果**里，
   内存里的 s.messages 一字不动（它就是增量的「尾部增长条目」）。 */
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
/* 会话落盘入口（本文档 110+ 处调用点只用它的「会有一次落盘」语义）：
   改动进合并窗口（AGENT_SAVE_MS = 2000 ms），窗口过去或有人 flush 时一起写；新会话在 newAgentSession
   里直接标脏（索引要立刻带上它，左栏才不会少一行）。
   **它自己一律不动时间戳**（本轮口径 · 用户已确认）：时间戳只由 agentTouchSession
   盖 —— 也就是「用户真发了消息」与「AI 这一轮真有产出」两件事。
   改内容却只调本函数 = 会话排序不会更新（缺一次 touch）；只是看一眼却调
   agentTouchSession = 把这条会话凭空顶到最前（用户报过的 bug）。 */
async function persistAgentSession() {
  /* 活动会话之外的改动由各自的调用点先 markDirty（标题自动命名 / 计划面板 / 归档…）；
     这里只把窗口推出去：同一窗口内的所有改动最终合并成一次 session:save。 */
  return agentWriteAgentSessions();
}
/* 「这条会话真的有新内容了」——**全仓唯一**会盖 updatedAt 的入口：
   · 用户把自己的一句话发出去（发送 / 排队 / 插话 / 继续）；
   · AI 这一轮真的产出了东西（整轮收尾刷一次；写清单 / 问答提交这类轮内产出）。
   左栏排序与行尾相对时长都以 sessionLastAt（updatedAt / 消息 / outbox 取最大）为基准，
   所以只有这两类动作才该让一条会话往上走。调用它 = 盖时间戳 + 让这次改动进
   合并窗口（AGENT_SAVE_MS）里（与 persistAgentSession 的落盘语义相同，只是多盖了一次时间）。
   owner：要盖的那条会话，缺省 = 当前活动会话。并行计划 / 节点绑定会话这类
   **跑的不是眼前这条**的调用点必须显式传 owner，否则会盖错人。 */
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
/* 立即落盘，但**不动任何时间戳**。左栏排序基准（app-assist.js 的 sessionLastAt：
   updatedAt / 消息 / outbox 取最大，renderAgentSessionSidebar 的 byNewest 用它）——
   所以凡是「用户只是点了/切了一下/跳到某条会话看内容」的路径必须走这个入口：
   否则点一下就把该会话顶到最前 + 行尾相对时长刷成「刚刚」（用户报的
   「点击会话后立刻就更新了时间，导致左侧栏重新排序」）。 */
function agentFlushSessionSaveQuiet() {
  return persistAgentSession().catch(() => {});
}
/* 新建会话的「模型设置」从哪来（用户口径）：**沿用上一条会话**。上一条在会话菜单里
   换过服务商 / 模型，点 ＋（或快捷会话小窗的 ＋）起来的新会话就还是那一家那一只，
   不会被重置回官方 DeepSeek。只有上一条压根没选过（服务商与模型都空）、或它那家
   已不在可选清单里，才回落到「设置 · 默认模型」（dshDefaultProviderRoute /
   dshDefaultModelValue）。返回 { provider, model }；模型不在该家清单里就留空，
   由运行期取该家第一只 —— 不硬塞一个跑不了的名字。 */
function agentSeedModelFromSession(base) {
  /* 余额中转兜底：官方没 Key 而中转可用时，缺省路由落到中转那张卡（见
     renderer/app-deepseek-onboard.js 的 relayDefaultRoute，判据只在那里写一份）。
     这种情况下模型留空 —— 不把官方那一只（如 deepseek-flash）塞到中转路由上，
     由运行期取该路由清单第一只。 */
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
  /* 「能在清单里选」不等于「能用」：上一条会话被固定成官方、而官方压根没填 Key 时，
     继承它 = 每一条新会话起手就撞 no API key（真机现场：冷启动那一轮中转卡还没落配置，
     首个会话按官方建起来，之后 ＋ 出来的会话全都继承官方，中转余额明明可用却一条都不走）。
     relayRoute 有值本身就意味着「官方没 Key + 中转可用」，所以官方路由一律让位给 fallback；
     别家（mtnode_xxx）有自己的 Key，照旧继承。判据仍只写在 relayDefaultRoute 一处。 */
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
    /* 工作目录 = **当前所选画布的工作目录**（本次修复 · 用户口径）：一律从空目录起算，
       由下面那句 agentFreezeSessionWorkspace 按这一刻所属画布（canvasWfId = 前台画布）
       解析并冻结 —— 落点 = 画布项目根 > 画布工作目录 > 应用默认目录，与运行期同一真源。
       不再沿用上一条会话的生效目录（旧行为：上一条会话手选过别的项目时，点 ＋ 的新会话
       就落进那个项目里 —— 用户报的 bug）。 */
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
    /* 纯净模式 = **默认关**（用户口径 · 本轮）：纯净模式现在指的是「真正的无 prompt」，
       不再当默认档用。默认档 = **非纯净 + 其它模式也不开** = 命中表基线条（只发本轮原话
       命中的那几节，真源 = renderer/app-prompt-sections.js 的 promptTrimSections，
       见 agentSessionSend 的三档判定与 app-db.js 的 trim 分支）—— 与旧默认（那时纯净模式
       就是这条命中表）逐字一致。用户手动点开纯净 = 整段提示词一个字都不发。 */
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
/* ── 契约会话通用装配（开发 / 细化 / 问询 / 工具·函数开发 / 长任务引导共用）──
   「专用会话」= 会话契约 `_devContract` 随每轮系统提示注入（不占用户消息位，见
   agentSessionSend 的 devContract 注入段），首轮用一条 `_src:"dev-node"` 的关键输入
   消息起轮（agentSessionSend 的 devContractMsg 分支只读它、不追加第二条用户消息）。
   过去这段装配散在 app.js / app-tools.js / app-toolbuild.js / app-devnode.js 各自实现，
   这里收成一个可复用注入点：调用方只给「标题 / 契约正文 / 首轮关键输入 / 归属画布」。

   opts = {
     title:       会话标题（专用会话的固定口径 → 置 titleLocked，首轮自动命名不再改它）,
     contract:    契约正文（整份任务书，每轮随系统提示注入；落盘字段 devContract）,
     kick:        首轮用户关键输入（那条 _src:"dev-node" 消息的正文；可空 = 首轮由调用方自己发）,
     canvasWfId:  所属画布 id（缺省 = 用户此刻看到的画布）,
     allowCanvas: 是否允许读画布（缺省 true；false = 置 noCanvasRead 走「不读画布」档）,
     workspace / provider / model / effort: 可选覆盖（缺省继承新会话默认）。
   返回新建的会话对象；起轮 / 追问一律走 agentContractRound。 */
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

/* ============ 会话删除 ============
   行内「删除」不再弹确认框：点一下按钮变成高亮的「确认」并开始呼吸，再点一下才真删；
   鼠标移开按钮即恢复成「删除」（见 renderAgentSessionSidebar 的行按钮）。
   删除仍是不可撤销的危险动作，两次点击之间必须有一次真实的用户意图 ——
   比「弹窗 + 点确定」少一步，又比单击即删安全得多。 */
/* 一个会话算不算「在跑」：与列表行的「运行中」同一口径
   （sessionBusyForUi：自己那一轮 ∪ 名下计划并行组），删除前据此先兜底终止它。 */
function agentSessionBusy(s) {
  if (!s) return false;
  if (typeof sessionBusyForUi === "function") return !!sessionBusyForUi(s);
  if (typeof sessionIsRunning === "function") return !!sessionIsRunning(s);
  return !!s.running;
}
/* 摘掉画布上指向这些会话的关联：开发块除 agentSessionId 外还有一份 devSessionIds，
   得一并摘。返回受影响的节点数（便于调用方汇报，当前单条删除只关心副作用）。 */
function detachSessionsFromNodes(ids) {
  const set = new Set(ids || []);
  if (!S.wf || !set.size) return 0;
  let n = 0;
  for (const node of S.wf.nodes) {
    if (node.kind !== "agent_task" && !(node.kind === "super" && node.dev)) continue;
    let hit = false;
    if (set.has(node.agentSessionId)) {
      node.agentSessionId = "";
      hit = true;
    }
    if (node.kind === "super" && node.dev && Array.isArray(node.devSessionIds)) {
      for (let i = node.devSessionIds.length - 1; i >= 0; i--)
        if (set.has(node.devSessionIds[i])) {
          node.devSessionIds.splice(i, 1);
          hit = true;
        }
    }
    if (hit) n++;
  }
  if (n) {
    scheduleSave(true);
    renderCanvas();
  }
  return n;
}
/* 删一条会话的内核：摘节点关联 → 从列表摘掉 → 落盘 → 重绘。 */
async function deleteAgentSessionCore(id) {
  const list = agentSessions();
  const at = list.findIndex((x) => x && x.id === id);
  if (at < 0) return -1;
  /* 内嵌图回收的候选：这条会话自己引用过的图（消息 / 未发的草稿）。
     必须在摘掉之前取 —— 摘掉之后就找不到这条会话了。 */
  const imgCands =
    typeof chatImgSessionCandidates === "function"
      ? chatImgSessionCandidates(list[at])
      : [];
  /* 暂停态随会话一起消失（不指望调用方先终止过）：否则被删会话的「已暂停」行
     可能在下一次队列采集前还挂在左下角，点上去只会得到一句「会话已不存在」 */
  try {
    list[at].paused = false;
    list[at]._pausePending = false;
    list[at]._roundPaused = false;
    list[at]._pauseVacated = false;
  } catch (_) {}
  detachSessionsFromNodes([id]);
  list.splice(at, 1);
  /* ★ 点名删除：主进程 session:save 只删 drop 名单里的会话（文件 + 索引条目）。
     少了这一步，内存里删干净了、盘上 index.json 与 as<id>.json 还在，
     下次启动又从索引读回来 —— 就是「删了会话，重启又回来」的根因。 */
  agentMarkSessionDrop(id);
  /* 删掉的正是当前助手会话 → 助手栏回空白态（共识 q5：不偷换到别的历史），
     下一次发送会新建一条；旧正文已随删除一起消失，符合「删除」的语义。 */
  if (String(S.assistSessionId || "") === String(id)) {
    assistUnbindSession();
    persistAssistUi();
    try {
      renderAssistPanel();
    } catch (_) {}
  }
  if (S.agentActiveId === id) S.agentActiveId = (list[0] && list[0].id) || "";
  /* 删除是用户主动操作，但被删的那条已经不在列表里：这里只把改动推下去，
     不盖任何存活会话的时间戳（谁也不该因为「别人被删了」而顶到最前）。 */
  await persistAgentSession();
  /* 会话没了 = 它的内嵌图失去最后一处引用（还有别处引用就保留）：去抖回收 */
  if (imgCands.length && typeof chatImgGcSoon === "function") chatImgGcSoon(imgCands);
  renderAgentSessionSidebar();
  renderAgentSession();
  return at;
}
/* 删除前终止该会话的轮次：与「单条 ■ / 全部终止」同一口径（stopSessionRuns
   既取消自己那一轮，也逐个取消计划并行组的 runKey），否则删掉的会话还在后台跑。
   本函数只在用户已确认删除后调用，绝不静默打断。 */
function stopSessionForDelete(id) {
  try {
    if (typeof stopSessionRuns !== "function") return;
    const st = typeof agentSessionById === "function" ? agentSessionById(id) : null;
    if (!st) return;
    if (typeof sessionIsRunning === "function" && !sessionIsRunning(st)) return;
    stopSessionRuns(st, true);
  } catch (_) {}
}
/* 真删一条会话（不归档、不可恢复）：清节点引用 → 落盘 → 重绘；
   确认由行内「删除 → 确认」两次点击完成，这里只负责删。
   关联的智能任务节点保留，只断开与它的会话关联。 */
async function deleteAgentSession(id) {
  const list = agentSessions();
  const s = list.find((x) => x.id === id);
  if (!s) return;
  /* 用户已点第二下 = 明确诉求：在跑的会话先兜底终止再删，绝不静默打断 */
  if (agentSessionBusy(s)) stopSessionForDelete(id);
  await deleteAgentSessionCore(id);
  /* 只有盘上也真的删干净了才报「已删除」（待删名单里还留着它 = 这次没写成功，
     那时 agentSettleSessionDrop 已经给过一条明确的警告，这里绝不能再报成功）。 */
  const stillPending = S._sessionDrop instanceof Set && S._sessionDrop.has(String(id));
  if (!stillPending) toast(I18n.t("会话已删除：") + (s.title || I18n.t("新会话")), "ok");
}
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
/* 只收会话输入框那一族（模型 / 命令 / 工具 / 模式）：点输入框外面时由 app-boot 那条
   mousedown 监听调用。助手栏「模式」菜单**不在这里** —— 它是一只常驻的设置浮层
   （AGENTS.md：带设置的浮层不点外部关闭），只由「再点一次模式」「Esc」「开别的菜单互斥」
   收起来。 */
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
/* ── 助手栏浮层的通用落点（本次需求：身份菜单 / 模型 / 工作区 / 工具 / 技能 与「模式」同款）──
   与下面 placeAssistModeMenu 同一套算法，只是把「哪只菜单、按哪颗按钮」变成参数：
     · 左边缘对齐按钮，宽度 180–320px 且不超出助手栏；
     · 优先向下展开，以助手栏可视区为基准算可用高度，装不下才向上翻转；
     · 量不到尺寸（栏没显示）时返回，保留 CSS 缺省，不写死 0px 的坏落点。 */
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
/* ── 助手栏「模式」菜单的落点（本次开发需求 · 用户报障「打开后被完全遮挡在上方」）──
   这只菜单复用了会话侧的 .agent-menu / .agent-tools-menu：那份 CSS 的
   `bottom: calc(100% - 8px)` 是给输入框底部菜单「向上弹」用的。挂进助手栏后，它的定位
   基准成了整条 .assist-pane，于是整块被提到栏顶边界之外 —— 用户点「模式」什么也看不见。
   所以每次打开按「模式」按钮现算一次落点：
     · 左边缘对齐按钮，宽度 280–320px 且不超出助手栏（窄栏自动收窄，右边界不溢出）；
     · 优先向下展开，以**助手栏可视区**为基准算可用高度，装不下才向上翻转（翻转也不越出栏顶）；
     · 可用高度不够时菜单内部滚动（沿用 .agent-menu 的 overflow-y:auto）。 */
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

/* ══════════ 助手栏：会话身份行 / chip 行 / 运行区折叠行（本次需求 · 与原生会话对齐）══════════
   用户已确认的共识（拷问三轮）：
   · 单向拉齐：以原生会话为准，只补助手侧缺的部分，原生会话的观感与行为一个像素都不动；
   · 头部＝会话身份：标题 + ▣所属画布 + 最后对话时间，右侧三颗会话操作平铺
     （改名 / 清空 / 会话视图；「…」浮层已撤，栏宽够摆下）；
     第三颗按钮叫「清空」（原名「新建一条」，功能等价）：结束当前这条助手会话、正文立刻
     回空白态并落盘 assistEnded —— 切画布 / 重启都不会再自动绑回，旧会话只留在左栏会话
     历史里可回看，下一次输入时新建一条；
   · chip 行照原生顺序：工作区 → 模型 → 工具 → 模式（「技能」「压缩上下文 / 查看摘要」
     「浏览器活动」三枚已按需求从界面移除，对应 JS 入口保留）；
     原来平铺的五格（预设 / 供应商 / 模型 / 思考强度 / 上下文压缩）收进「模型」chip 的菜单，
     「工作目录」收进「工作区」chip 的菜单 —— 元素与接线原样保留，只是搬了家、点开才出现；
   · 运行区：计划 / 任务清单 / 发送队列 / 暂停折成一行摘要（「计划 x/y · 待办 n · 排队 n · 已暂停」），
     点开展开成原生那四块（同一个渲染函数、只换容器）；展开态记在会话自己的 assistRunOpen 位上；
   · 栏窄时不换行，chip 只留图标 + 悬停提示（用户口径）。

   **数据模型一概不动**：仍每张画布一条助手会话、清空＝换新、工作目录不冻结（跟随所属画布）。 */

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

/* ── 输入框上方的子代理状态条（本次需求 · 共识 q4）────────────────────────────
 * 「父那一轮说我会等它回报、界面却什么都没在动」正是本 bug 的现场。状态条只说这一条
 * **当前显示**的助手会话名下还有哪几只子代理在后台跑、各跑了多久（走秒由
 * renderer/app-subagent.js 每秒就地改 [data-sub-state]）。没有在跑的子代理时整块 hidden，
 * 不占位、也不留一个空壳在那里晃。 */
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
/* ── 会话视图头部的只读「范围」chip（本轮需求 · 会话为主体）─────────────────────
   范围（仅当前画布 / 全局）仍是**全局偏好**：真源 = S.assistScope，唯一的修改入口是
   右侧助手栏那颗「范围」下拉（助手没有节点，这一档只决定助手能看到几张画布）。
   可是它原来在会话视图里完全看不见 —— 用户会以为这一轮的范围跟着会话走。所以这里给
   一枚**只读**回显：只说这一轮按哪一档跑，不给改（绝不造第二个写入点）。
   只对助手会话出现：普通会话的「范围」是由它自己的 canvasWfId 决定的，无需再标。 */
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
    agentMenuItemCell(menu, "思考强度", agentEffortDisplayLabel(st), "effort");
    /* 「上下文压缩」一格（本轮需求）：右侧助手栏那一格（#assistCompactSel）的**第二个入口**，
       会话侧此前没有 —— 用户打开的是会话，压缩档得在这里也够得着。
       与助手栏 / 设置面板**同一份值**：档位清单 = ASSIST_COMPACT_OPTIONS（真源一处），
       读 = compactPolicyOf(S.config)（= config.dsh.compact），写 = applyAssistCompactChoice
       —— 所以这里只多一格入口，不另立真源、不另存一份。
       值本身是**全局**的（main.js 的 syncCompactPolicy 把它写进 dsh 组合的 compaction-basic
       行），生效时机 = 下一个新会话：正在跑的会话沿用原值，与助手栏的口径一字一致。 */
    agentMenuItemCell(menu, "上下文压缩", agentCompactMenuValue(), "compact");
    /* 「简报模型」一格（本轮需求）：紧挨「上下文压缩」—— 两者都是「智能能力」里的一次性 /
       后台模型用途。真源 = S.config.dsh.brief（{ provider, model }），由 main.js 的
       syncBriefModel 同步一份到主进程（手选那一档由主进程按快照补服务商与模型，
       见 renderer/app-brief-model.js 的 briefModelOnce）。
       **缺省不置灰**：provider 留空 = 跟随该会话当前 provider / model，本身就是可用档。
       **只在简报模式开着时列出**（用户口径）：这一格管的是「简报那次一次性调用用哪只
       模型」，模式没开就没有那次调用 —— 关着时这一格整行不出现。 */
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
    /* 模型清单只列**当前供应商**的模型（本次需求）：供应商在上一格「模型提供商」已经定了
       （会话 st.provider 常驻有值），模型这一格再摊出别家的模型，点一下就会把供应商
       悄悄改掉 —— 用户看到的「选模型」实际是「连供应商一起换」，正是这次要修的误选。
       换供应商请走「模型提供商」那一格（它换完会把模型重置为该家第一只）。 */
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
    /* 简报模型（本轮需求）：会话简报那次一次性调用用哪只模型 —— 口径与调用通道都在
       renderer/app-brief-model.js（briefModelOf / briefModelOnce / setBriefModel）。
       第一项 = 缺省档「跟随会话模型」（provider 留空，跑的时候用该会话当前那只），
       其后按服务商分组列出本机可选的模型（清单与「模型提供商 / 模型」两格同一个
       agentProviderGroupsNow，不另拼一份名单）。
       写回只走 setBriefModel（S.config.dsh.brief → persistAssistUi 落盘 →
       main.js 的 syncBriefModel 同步一份到主进程），这里不自己碰 config。
       **这一页不置灰**：跟随会话模型本身就是可用档，只是会与主会话争并发、成本更高。 */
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
    /* 上下文压缩五档（关闭 / 低 / 中 / 晚 / 自定义）：清单与助手栏那一格共用
       ASSIST_COMPACT_OPTIONS（同一个真源，改一处两边一起变），当前档打 ✓，选完走
       applyAssistCompactChoice —— 与助手栏下拉、设置面板走**同一条写回链**
       （S.config.dsh.compact → 落盘 → main.js 的 syncCompactPolicy 改写组合行），
       所以这里不自己碰 config。
       自定义档就地给一个触发线输入框（三处入口一致：设置面板 / 助手栏 / 这里），
       写回走 applyAssistCompactTrigger（越界拒绝并提示）。 */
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
    /* 压缩后的大小（本次需求）：保留的最近原文 token / 摘要输出上限 token。
       **只有「开着 + 自定义」档才露出**（本次共识，与助手栏那一组同口径）：其它档位一律按
       档位默认，不给暗值。留空 = 跟随档位默认（占位符里就是当前档位默认值），写回走
       applyAssistCompactLimit（越界拒绝并提示），与助手栏那两个框同一条链、同一份 config.dsh.compact。 */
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
    /* 思考强度五档（无 / 轻 / 标准 / 强 / 最强）：选哪档就按哪档下发，路由能力不足时网关夹到
       同侧最近低档并回传 effort 事件（回显 = 下发契约），此处不再拍平。档位真源 =
       app.js 的 AGENT_EFFORT_UI_ORDER；「无」= off = 关闭思考；medium 未露出（默认 deepseek
       路由会夹到 low）。 */
    const cur = normalizeAgentEffort(st.effort);
    for (const v of AGENT_EFFORT_UI_ORDER) {
      const opt = document.createElement("button");
      opt.className = "agent-menu-option" + (cur === v ? " selected" : "");
      opt.innerHTML =
        '<span class="agent-menu-option-copy"><span class="agent-menu-option-name"></span></span>' +
        '<span class="agent-menu-check">' + (cur === v ? "✓" : "") + "</span>";
      opt.querySelector(".agent-menu-option-name").textContent = agentEffortLabelOf(v);
      opt.onclick = () => { st.effort = v; agentFlushSessionSaveQuiet(); closeAgentMenus(); renderAgentSession(); };
      menu.appendChild(opt);
    }
  }
}
/* ── 技能 chip：三级分类菜单（大类 → 类型 → 技能）──
   一级 = 工作流生成 / 提示词生成（+ 其他兜底）；二级 = 按类型（文本生成、音乐生成…）；
   三级 = 具体技能。全部 DOM 在打开时一次性构建，hover 只做同步 class 切换——
   立即出现，无任何延时/网络请求。 */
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
/* ── 「工具」chip：当前预设 + 逐工具 允许 / 询问 / 禁止 ──
   与右上角「审批 → Agent 工具」读写同一份配置（agentToolMode / setAgentToolMode），
   差别只是这里就地快切，不用开大面板。 */
function buildAgentToolsMenu(menuId) {
  /* menuId：渲染到哪只菜单。省略 = 会话侧 #agentToolsMenu；助手栏「工具」chip 传
     #assistToolsMenu（同一份工具许可、同一套分组与开关，只换容器）。 */
  const menu = document.getElementById(menuId || "agentToolsMenu");
  if (!menu) return;
  ensureAgentToolPresets();
  menu.innerHTML = "";
  /* 预设行 */
  const presetRow = document.createElement("div");
  presetRow.className = "agent-tools-preset";
  const sel = document.createElement("select");
  sel.className = "agent-tools-preset-sel";
  sel.title = I18n.t("工具预设");
  const presets = (S.config.dsh && S.config.dsh.agentToolPresets) || [];
  for (const p of presets) {
    if (!p || !p.id) continue;
    const o = document.createElement("option");
    o.value = p.id;
    o.textContent = p.name || p.id;
    if (p.id === ((S.config.dsh && S.config.dsh.agentToolPresetId) || "default"))
      o.selected = true;
    sel.appendChild(o);
  }
  sel.onchange = () => {
    setAgentToolPresetId(sel.value);
    buildAgentToolsMenu(menuId);
    paintAgentToolsChip();
  };
  presetRow.appendChild(sel);
  const allBtn = document.createElement("button");
  allBtn.type = "button";
  allBtn.className = "agent-tools-all";
  allBtn.textContent = I18n.t("全部允许");
  allBtn.title = I18n.t("把当前预设里的全部工具设为「允许」");
  allBtn.onclick = () => {
    setAllAgentToolsAllow();
    buildAgentToolsMenu(menuId);
    paintAgentToolsChip();
  };
  presetRow.appendChild(allBtn);
  menu.appendChild(presetRow);
  /* ── 画布修改确认（本次需求）──────────────────────────────────────────────
     会话里改画布以前只能去右上角「审批」面板切档，工具条这一层没有入口，
     于是每次都弹确认。这里补一行就地切换，与审批面板同一份配置
     （app-nodes.js 的 canvasEditMode / setCanvasEditMode，唯一真源）。 */
  const cvHead = document.createElement("div");
  cvHead.className = "agent-tools-head";
  cvHead.textContent = I18n.t("画布修改确认");
  menu.appendChild(cvHead);
  const cvRow = document.createElement("div");
  cvRow.className = "agent-tools-row";
  const cvMeta = document.createElement("div");
  cvMeta.className = "agent-tools-meta";
  const cvLab = document.createElement("div");
  cvLab.className = "agent-tools-lab";
  const cvMode = canvasEditMode();
  cvLab.textContent = I18n.t("画布编辑（智能会话 / 画布助手）");
  cvMeta.appendChild(cvLab);
  const cvSmall = document.createElement("small");
  cvSmall.textContent = canvasEditModeHint(cvMode);
  cvMeta.appendChild(cvSmall);
  cvRow.appendChild(cvMeta);
  const cvSeg = document.createElement("div");
  cvSeg.className = "agent-tools-toggles";
  for (const m of ["approve", "ask", "all"]) {
    const b = document.createElement("button");
    b.type = "button";
    b.className =
      "agent-tools-mode agent-tools-" +
      (m === "ask" ? "ask" : "allow") +
      (cvMode === m ? " on" : "");
    b.textContent = canvasEditModeLabel(m);
    b.title = canvasEditModeHint(m);
    b.onclick = () => {
      if (canvasEditMode() === m) return;
      setCanvasEditMode(m);
      buildAgentToolsMenu(menuId);
      paintAgentToolsChip();
      /* 右上角「审批」面板开着时同源回显（它每次打开都重建，这里直接重画一次） */
      const pan = document.getElementById("approvalsPanel");
      if (pan && pan.classList.contains("on") && typeof openApprovalsPanel === "function")
        openApprovalsPanel();
    };
    cvSeg.appendChild(b);
  }
  cvRow.appendChild(cvSeg);
  menu.appendChild(cvRow);
  /* 分组清单 */
  for (const cat of agentToolCatalog()) {
    const head = document.createElement("div");
    head.className = "agent-tools-head";
    head.textContent = cat.label;
    menu.appendChild(head);
    for (const it of cat.items) {
      const row = document.createElement("div");
      row.className = "agent-tools-row";
      const meta = document.createElement("div");
      meta.className = "agent-tools-meta";
      const lab = document.createElement("div");
      lab.className = "agent-tools-lab";
      lab.textContent = it.label;
      meta.appendChild(lab);
      if (it.hint) {
        const small = document.createElement("small");
        small.textContent = it.hint;
        meta.appendChild(small);
      }
      row.appendChild(meta);
      const seg = document.createElement("div");
      seg.className = "agent-tools-toggles";
      const cur = agentToolMode(it.key);
      for (const m of ["allow", "ask", "deny"]) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "agent-tools-mode agent-tools-" + m + (cur === m ? " on" : "");
        b.textContent =
          m === "allow" ? I18n.t("允许") : m === "ask" ? I18n.t("询问") : I18n.t("拒绝");
        b.onclick = () => {
          if (agentToolMode(it.key) === m) return;
          setAgentToolMode(it.key, m);
          buildAgentToolsMenu(menuId);
          paintAgentToolsChip();
        };
        seg.appendChild(b);
      }
      row.appendChild(seg);
      menu.appendChild(row);
    }
  }
  const status = document.createElement("div");
  status.className = "agent-tools-status";
  status.textContent = agentToolPresetStatusText();
  menu.appendChild(status);
}
/* chip 上的摘要：只写「工具」两字太安静，用户看不出有没有被限制 */
function paintAgentToolsChip() {
  const t = document.getElementById("agentToolsTrigger");
  if (!t) return;
  let n = 0;
  try {
    for (const cat of agentToolCatalog())
      for (const it of cat.items) if (agentToolMode(it.key) !== "allow") n++;
  } catch (_) {}
  t.classList.toggle("on", n > 0);
  t.title = agentToolPresetStatusText();
  const val = document.getElementById("agentToolsTriggerVal");
  if (val) val.textContent = n ? String(n) : "";
  /* 助手栏那枚「工具」chip 读的是同一份配置（同一套允许 / 询问 / 拒绝），
     所以两边永远一起变亮：这里顺手把它的状态也刷掉，不必等面板重绘。 */
  const at = document.getElementById("assistToolsChip");
  if (at) {
    at.classList.toggle("on", n > 0);
    at.title = agentToolPresetStatusText();
  }
}
/* ── 「模式」chip 菜单：会话级开关的收纳口（与「工具」chip 同款下拉） ──
   本轮需求：原来平铺在输入区的两枚 chip（纯净模式 / 自动续跑）收进这一只菜单，
   输入区只留一枚「模式」入口；两个开关的语义与持久化口径一字未改：
   · 纯净模式 = st.pure（会话态，persistAgentSession 落盘；**缺省关**，「真正的无 prompt」——
     整段 system prompt 置空、网关强制空预设文本 + 运行时清 sections/contexts）。
     缺省档（纯净关 + 其它模式也关）= 命中表基线条：只发本轮原话命中的分节，
     见 app-prompt-sections.js 的 promptTrimSections。
     **提示词清零 + 只摘 MTNode 工具**：system prompt 全空，工具面只摘画布 / 数据库 /
     识图子代理 / 浏览器 / 媒体 / 素材这些 MTNode 自有工具，引擎自带的读写 / 命令 / 联网 /
     read_image 识图照常可用（网关 restrict({ deny: PURE_DROP_TOOLS })，见
     dsh/gateway/tool-visibility.mjs）。
     与「先拷问需求 / 快速热修」互斥：采用那两档时纯净模式被写 false（agentPureOffByMode）；
     反过来开纯净也当场关掉那两档（三档互斥，见下面 toggle）；
   · 自动续跑 = window.LongRun.autoOn(sid)（app-longrun.js 的会话级开关，缺省关）。
   状态回显（唯一真源）：chip 摘要看着两个开关算，菜单行「开 / 关」按同一份判据画。 */
/* 会话视图里改的这两枚（纯净 / 先拷问）也是**助手栏那两枚**的同一份字段：
   改的若正是当前助手会话，助手面板的「模式」chip 得当场跟着回显（否则两边各说各的）。 */
function agentModeSyncAssist(st) {
  try {
    if (typeof assistBoundSession !== "function") return;
    const bound = assistBoundSession();
    if (!bound || !st || bound !== st) return;
    if (typeof renderAssistPanel === "function") renderAssistPanel();
  } catch (_) {}
}
/* ── 「简报模式」的粘性默认（用户口径 · 本轮需求）───────────────────────────
   用户在**任意一条会话**里开过简报，之后新建的会话就默认开着；关过一次，之后新建的会话
   就默认关。真源 = config.dsh.briefOn（缺位 = 关，与老存档同一口径）。
   两条边界（就是用户的原话）：
     · 只播种**新建**会话：真源仍是每条会话自己的 st.brief，这里改全局档时一条老会话都
       不动 —— 所以「关掉简报」不会把之前已经开着的会话一起关掉；
     · 反过来也不成立：全局档开不会让一条 st.brief 为 false 的老会话自己跑起来 ——
       调度器判据（app-brief-sched.js 的 briefSchedOn）只看会话自己那一份，不看这一档。 */
function briefDefaultOn() {
  try {
    return !!(S && S.config && S.config.dsh && S.config.dsh.briefOn === true);
  } catch (_) {
    return false;
  }
}
function briefDefaultSet(on) {
  const next = !!on;
  try {
    if (!S || !S.config) return false;
    /* 缺位按「关」算：要写的东西与现状一致就不落盘（写关时也不往 config.json 塞一个 false） */
    if (((S.config.dsh && S.config.dsh.briefOn === true) === true) === next) return true;
    if (!S.config.dsh) S.config.dsh = {};
    S.config.dsh.briefOn = next;
    /* 与「设置 · 默认模型」同一条落盘链：立刻写 config.json，重启后新会话仍按它播种 */
    if (typeof settingsSaveNow === "function") settingsSaveNow();
    return true;
  } catch (_) {
    return false;
  }
}
function agentModeEntryOf(key) {
  const st = agentSessionState();
  /* 「先拷问需求（grill-me）」（本次需求 · 会话窗口模式菜单新增的一枚）：
     会话级开关，**缺省开**（st.grill 不是布尔 = 没点过 → 开；水合见 agentSessions）。
     开启 = 每一轮由模型自判这轮像不像需求，像就先加载内置技能 mtnode-grill-me、
     用 ask_user_question 一次问完整轮前沿，直到你确认无歧义才开工（契约见 GRILL_CONTRACT）。 */
  if (key === "grill") {
    const on = !(st && st.grill === false);
    return {
      key: "grill",
      label: "先拷问需求",
      hint:
        "开启 = 这条会话里每轮先自判「像不像需求」，像就先加载内置技能 mtnode-grill-me 问清整个前沿，经你确认无歧义后才动手；默认开启",
      title: on
        ? "先拷问需求：开启中，点击关闭（关闭后直接干活，不再逐轮拷问）"
        : "先拷问需求：已关闭，点击开启（像需求 / 开发的那几轮先问清再动手）",
      on,
      toggle: () => {
        st.grill = st.grill === false;
        /* 两枚语义相反 → **互斥**（本轮需求）：打开「先拷问需求」就当场关掉「快速热修」 */
        if (st.grill !== false) st.hotfix = false;
        /* 采用拷问 → 纯净模式失效（用户口径，见 agentPureOffByMode） */
        if (st.grill !== false) agentPureOffByMode(st);
        agentTouchSession();
        renderAgentComposer();
        if (typeof renderAgentSession === "function") renderAgentSession();
        agentModeSyncAssist(st);
      },
    };
  }
  /* 「快速热修」（本轮需求 · 共识 q6）：与会话的「先拷问需求」**互斥**的一枚 ——
     真源是会话字段 st.hotfix（缺省关，随会话落盘），与开发节点 devHotfix 同一套语义：
     走最快路径修完，只在真有歧义时问一句，不写文档、不写不跑 smoke test。
     契约按轮注入见 HOTFIX_CONTRACT（agentSessionSend / assistSend 各一处）。 */
  if (key === "hotfix") {
    const on = !!(st && st.hotfix === true);
    return {
      key: "hotfix",
      label: "快速热修",
      hint:
        "开启 = 这条会话用最少的步骤修完：定位最小（不摸底全仓）、改动最小（只改必需）、验证最小（跑一次能证明它的检查），不加载拷问技能、不写文档、不写不跑 smoke test；与「先拷问需求」互斥",
      title: on
        ? "快速热修：开启中，点击关闭（关闭后回到普通节奏）"
        : "快速热修：点击开启（只在真有歧义时问一句，不写文档、不写不跑 smoke test）",
      on,
      /* 落点式写入（与「显示思考」同款）：按**点击那一刻**的会话态取反，
         菜单点完不关，连点第二下必须真的翻回去。 */
      set(next) {
        const s = agentSessionState() || st;
        s.hotfix = !!next;
        /* 互斥：开热修就把「先拷问需求」写成 false；关热修不动 grill（用户自己再开） */
        if (s.hotfix) s.grill = false;
        /* 采用热修 → 纯净模式失效（用户口径，见 agentPureOffByMode） */
        if (s.hotfix) agentPureOffByMode(s);
        agentTouchSession();
        renderAgentComposer();
        if (typeof renderAgentSession === "function") renderAgentSession();
        agentModeSyncAssist(s);
      },
      toggle() {
        this.set(!((agentSessionState() || st).hotfix === true));
      },
      onPick() {
        this.set(!((agentSessionState() || st).hotfix === true));
      },
    };
  }
  if (key === "overclock") {
    /* 超频模式（本次需求）：打开 = 思考档固定 Max + 每轮注入极限测试提示词，
       开关本身走彩虹呼吸灯（CSS 见 renderer/css/dsh.css 的 .agent-tools-toggle.boost）。 */
    const on = !!st.overclock;
    return {
      key: "overclock",
      label: "超频模式",
      hint: "开启 = 模型思考档固定为 Max，并注入「token 预算无上限 · 极限测试模式」提示词",
      title: on
        ? "超频模式：开启中，点击关闭（关闭后思考档回到会话自己的设置）"
        : "超频模式：点击开启（思考档固定 Max，并注入极限测试提示词）",
      on,
      boost: true,
      toggle: () => {
        st.overclock = !st.overclock;
        agentTouchSession();
        renderAgentComposer();
        if (typeof renderAgentSession === "function") renderAgentSession();
        agentModeSyncAssist(st);
      },
    };
  }
  if (key === "pure") {
    return {
      key: "pure",
      label: "纯净模式",
      hint: "纯净模式：移除全部 system prompt、技能清单与运行时上下文，摘掉 MTNode 与重型编排工具，仅保留核心基础能力（读写 / 命令 / 联网 / 识图）",
      on: !!st.pure,
      /* 开关 tooltip 复用已有整句词条（中英成对），不另造碎片键 */
      title: st.pure
        ? "纯净模式：开启中，点击关闭（MTNode 工具已摘，模型自带能力保留）"
        : "纯净模式：移除全部 system prompt、技能清单与运行时上下文，摘掉 MTNode 与重型编排工具，仅保留核心基础能力（读写 / 命令 / 联网 / 识图）",
      toggle: () => {
        st.pure = st.pure !== true;
        /* 用户亲手点过 → 打上「语义已迁移」标记：否则 agentSessions() 的老存档迁移下一次
           读列表就把这一位按回 false（bug：纯净模式 toggle 点了不亮，永远开不起来） */
        st.pureV2 = true;
        /* 三档互斥（纯净 / 命中表 / 拷问·热修）：开纯净就当场关掉那两档 —— 它们都要把契约
           贴进 system prompt，与「一个字都不发」直接冲突；而且互斥兜底（hotfix + pure）会在
           下一次读列表时把 pure 按回去，那开关看着还是没反应。关掉它们不回补（要用户自己再点） */
        if (st.pure) {
          st.grill = false;
          st.hotfix = false;
        }
        agentTouchSession();
        renderAgentComposer();
        if (typeof updateRunQueuePanel === "function") updateRunQueuePanel();
        agentModeSyncAssist(st);
      },
    };
  }
  if (key === "think") {
    /* 「显示思考」（本次需求：原四档「工作步骤展示」在会话里收回成这一枚开关）：
       点开 = 这条会话里出现模型的思考段；关闭 = **整条不显示**（不是折叠：思考段
       根本不建 DOM，见 dshHistSegEl / agentLiveSegsEl 的 showThink===false 早退）。
       关的只是显示：思考内容照旧随消息存档（msg.reasoning / msg.segments），
       随时可再打开看回来，绝不删数据。
       没点过的会话（st.showThink 还不是布尔）= 跟随全局默认档（设置 · 智能能力 的
       S.config.dsh.transcriptView：简洁档 = 不显示思考）。 */
    const cur = agentThinkShown(st);
    return {
      key: "think",
      label: "显示思考",
      hint:
        "关闭后这条会话里整条不显示模型的思考（不是折叠，是真的不出现）；" +
        "思考内容仍随消息存档，随时可再打开",
      on: cur,
      title: cur
        ? "显示思考：开启中，点击隐藏这条会话里的模型思考（整条不显示）"
        : "显示思考：已关闭，点击重新显示这条会话里的模型思考",
      /* 落点式写入：把**点击那一刻**决定的开关态写进会话并当场重绘。
         与 toggle 分开是为了菜单行：行是构建时算下的快照，菜单又不关，
         用户连点第二下时 toggle 里那个旧 on 会再写同一个值（看着像没反应）——
         所以行那边先按**当前**态重算目标，再用它调 set。 */
      set(on) {
        const s = agentSessionState() || st;
        s.showThink = !!on;
  agentTouchSession();
        renderAgentComposer();
        /* 开关当场生效：会话视图整体重绘一次（历史与 live 同一判据） */
        if (typeof renderAgentSession === "function") renderAgentSession();
      },
      /* 点一下 = 取反（构建时算好的 cur；连点时调用方先按当前态重算，见 onPick） */
      toggle() {
        this.set(!cur);
      },
      /* 「点这一行」的落点（菜单行走它，而不是走快照上的 toggle）：
         按**点击那一刻**的开关态取反 —— 菜单点完不关，连点第二下必须真的翻回去。 */
      onPick() {
        this.set(!agentThinkShown(agentSessionState() || st));
      },
    };
  }
  /* 「简报模式」（本任务）：会话级开关，**缺省关** —— 打开后每办完一步（工具结果落地 /
     思考段定稿）就额外调一次模型，把这一轮的进展写成一版简报（节流 1.5s，见
     renderer/app-brief-sched.js）；关了就没有任何额外调用。
     开关只负责写会话字段 st.brief + 重绘：真跑不跑由调度器按同一字段判（briefSchedCancel
     在这里一并收掉在途请求，回执丢弃，上一版简报原样留着）。
     **粘性默认**（本轮需求 · 用户口径）：这一下开 / 关同时写进全局档 config.dsh.briefOn
     （见 briefDefaultSet），于是往后新建的会话跟着走同一条默认；已经存在的会话各记各的
     st.brief，关掉时一条都不会被连带关掉。 */
  if (key === "brief") {
    const on = !!(st && st.brief === true);
    return {
      key: "brief",
      label: "简报模式",
      /* 副标题必须明写成本（需求原话）：这一步是额外调用，不是白送的；
         后半句是本轮补的粘性口径 —— 用户点完就知道「以后的新会话也按这一下默认」。 */
      hint: "每步会额外调用模型（节流 1.5s），消耗计入用量；这一下也是之后新建会话的默认",
      title: on
        ? "简报模式：开启中，点击关闭（关闭后不再为每一步额外调用模型；之后的会话也默认关闭，已经开着的会话不受影响）"
        : "简报模式：点击开启（每完成一步额外调用一次模型，节流 1.5s，消耗计入用量；之后新建的会话也默认开启）",
      on,
      /* 落点式写入（与「显示思考」同款）：按**点击那一刻**的会话态取反，
         菜单点完不关，连点第二下必须真的翻回去。
         开关与「原始 / 简报」的停留位置**彻底解耦**（本任务 · 用户报障「一开简报模式，
         会话区就从原始跳到简报」）：这一枚只写 st.brief，决定两枚子 Tab 出不出现；
         停留位置一律归位到「raw」（**绝不写 "brief"**）——
         ① 开 = 只是让两枚子 Tab 出现，不替用户把正文切走（"raw" 是「用户此刻就在原始」
            这一档显式值；不写它的话，默认值「开着简报就停在简报」会把正文当场切走 ——
            正是报障的那一下）；
         ② 关 = 两片都不存在了，上次停在哪儿这件事一并作废（空串 = 没选过），否则下次
            开启会直接落回简报（这条就是报障的可复现路径：点过简报 → 关 → 再开 = 跳到简报）。
         值真的翻转时才归位，重复点同一态不动字段、不白落盘。 */
      set(next) {
        const s = agentSessionState() || st;
        const was = s.brief === true;
        s.brief = !!next;
        if (was !== s.brief) {
          /* 写成字面量 "raw" 而不是 AGENT_BRIEF_TAB_RAW：这一段会被冒烟脚本
             整段切出去单独跑（test/smoke-brief-sticky.js 的 grabFn），那个沙箱里没有
             文件级常量。取值与 AGENT_BRIEF_TAB_RAW 同一档（见 agentBriefTabOf）。 */
          s.briefTab = s.brief ? "raw" : "";
          /* 粘性默认（本轮需求）：这一下开 / 关同时成为**之后新建会话**的默认
             （config.dsh.briefOn）。只改全局档，眼前这条以外的会话一条都不动 ——
             用户口径「关掉只影响之后的会话，之前开着的保持开启」。 */
          briefDefaultSet(s.brief);
        }
        /* 关掉 = 在途的那次作废（不写状态、不落盘），排队定时器与 pending 一起清
           —— 见 renderer/app-brief-sched.js 的 cancel(sid, "off")。 */
        if (!s.brief && s.id && typeof briefSchedCancel === "function")
          briefSchedCancel(String(s.id), "off");
        agentTouchSession();
        renderAgentComposer();
        if (typeof renderAgentSession === "function") renderAgentSession();
        agentModeSyncAssist(s);
      },
      toggle() {
        this.set(!((agentSessionState() || st).brief === true));
      },
      onPick() {
        this.set(!((agentSessionState() || st).brief === true));
      },
    };
  }
  /* 助手栏的两枚开关（本轮需求 · 会话为主体）：真源与普通会话**完全同一套字段** ——
     st.grill / st.pure；助手栏这一份只是把它渲染在助手面板里（点一下就写会话字段）。
     还没有会话时写的是本次运行的播种值（agentAssistSwitchSet），不落盘、不建空会话。 */
  if (key === "assistGrill") {
    const on = agentAssistSwitchOn("grill");
    return {
      key: "assistGrill",
      label: "先拷问需求",
      hint:
        "开启 = 这条助手会话每轮先自判「像不像需求」，像就先加载内置技能 mtnode-grill-me 问清整个前沿，经你确认无歧义后才动手；默认开启",
      title: on
        ? "先拷问需求：开启中，点击关闭（关闭后助手直接干活，不再逐轮拷问）"
        : "先拷问需求：已关闭，点击开启（像需求 / 开发的那几轮先问清再动手）",
      on,
      onPick() {
        agentAssistSwitchSet("grill", !agentAssistSwitchOn("grill"));
      },
      toggle() {
        agentAssistSwitchSet("grill", !agentAssistSwitchOn("grill"));
      },
    };
  }
  if (key === "assistOverclock") {
    const on = agentAssistSwitchOn("overclock");
    return {
      key: "assistOverclock",
      label: "超频模式",
      hint: "开启 = 思考档固定为 Max，并注入「token 预算无上限 · 极限测试模式」提示词",
      title: on
        ? "超频模式：开启中，点击关闭（关闭后思考档回到会话自己的设置）"
        : "超频模式：点击开启（思考档固定 Max，并注入极限测试提示词）",
      on,
      boost: true,
      onPick() {
        agentAssistSwitchSet("overclock", !agentAssistSwitchOn("overclock"));
      },
      toggle() {
        agentAssistSwitchSet("overclock", !agentAssistSwitchOn("overclock"));
      },
    };
  }
  if (key === "assistPure") {
    const on = agentAssistSwitchOn("pure");
    return {
      key: "assistPure",
      label: "纯净模式",
      hint:
        "纯净模式：移除全部 system prompt、技能清单与运行时上下文，摘掉 MTNode 与重型编排工具，仅保留核心基础能力（读写 / 命令 / 联网 / 识图）",
      title: on
        ? "纯净模式：开启中，点击关闭（MTNode 工具已摘，模型自带能力保留）"
        : "纯净模式：移除全部 system prompt、技能清单与运行时上下文，摘掉 MTNode 与重型编排工具，仅保留核心基础能力（读写 / 命令 / 联网 / 识图）",
      on,
      onPick() {
        agentAssistSwitchSet("pure", !agentAssistSwitchOn("pure"));
      },
      toggle() {
        agentAssistSwitchSet("pure", !agentAssistSwitchOn("pure"));
      },
    };
  }
  return {
    key: "auto",
    label: "自动续跑",
    hint: "本轮完成且目标未达成、还有下一步时自动接着跑（不打断你，随时可关）",
    on: agentAutoOnNow(),
    title: agentAutoOnNow()
      ? "自动续跑：本轮完成且目标未达成、还有下一步时自动接着跑（不打断你，随时可关）"
      : "自动续跑已关闭：本轮跑完就停，等你下一条消息",
    toggle: () => {
      try {
        if (window.LongRun && typeof window.LongRun.toggleAuto === "function") window.LongRun.toggleAuto();
      } catch (_) {}
      renderAgentComposer();
    },
  };
}
function agentModeEntries() {
  /* 顺序 = 菜单里的行序（先拷问需求 / 纯净模式 / 自动续跑 / 显示思考）。
     本次需求把「先拷问需求（grill-me）」放在第一位：它是这条会话最常改的一枚，
     默认又是开的（用户一进来看菜单就知道这轮会不会被追问）。
     「显示思考」是原四档「工作步骤展示」在会话里收回来的：点开 = 会话里出现思考，
     关闭 = 整条不显示（不是折叠）。全局默认档仍在 设置 · 智能能力 里改。 */
  return [
    agentModeEntryOf("grill"),
    agentModeEntryOf("hotfix"),
    agentModeEntryOf("overclock"),
    agentModeEntryOf("pure"),
    agentModeEntryOf("auto"),
    agentModeEntryOf("think"),
    /* 「简报模式」放在最后：它一开就是「每一步多一次模型调用」，是这一列里唯一
       会自己花钱的开关，别把它摆在最常点的那几枚中间。 */
    agentModeEntryOf("brief"),
  ];
}
/* 助手栏「模式」菜单的行（本轮需求 · 会话为主体）：与会话侧**同一套构件、同一份字段**
    —— 只是渲染在助手面板里（见 agentModeEntryOf 的 assistGrill / assistPure 两支，
    空白态写的才是本次运行的播种值）。 */
function assistModeEntries() {
  return [
    agentModeEntryOf("assistGrill"),
    agentModeEntryOf("assistOverclock"),
    agentModeEntryOf("assistPure"),
  ];
}
/* 按 key 现取（点完开关要拿刷新后的 on / title，不能拿点击瞬间那一份旧快照）
   entries 缺省 = 会话侧那四枚；助手栏的行传 assistModeEntries。 */
function agentModeEntryByKey(key, entries) {
  const list = typeof entries === "function" ? entries() : entries || agentModeEntries();
  return list.filter((e) => e.key === key)[0] || null;
}
/* 自动续跑开关态：唯一真源在 app-longrun.js（缺省关，用户自己打开）。
   模块还没挂 / 老页面 = 按关处理（宁可不动，也不擅自追轮）。 */
function agentAutoOnNow() {
  try {
    if (window.LongRun && typeof window.LongRun.autoOn === "function") {
      const s = agentSessionState();
      return !!window.LongRun.autoOn(s && s.id);
    }
  } catch (_) {}
  return false;
}
/* 「工具」菜单里的三态按钮构件，这里借来当开关：亮 = .on（同 .agent-tools-row 观感）。
   本轮需求：① 键面从「✓ / — 两个字符」换成真开关（滑块 + 槽），整块 44×26 都可点 ——
   原先的字符按钮只有约 20px 高、字符本身才几个像素，用户反馈「不容易点到 hit box」；
   ② 键面里不再写任何文字（开关态由滑块位置与配色表达），也就不存在「内容顶宽」问题，
   开 / 关的可读副本仍在 tooltip 与 chip 摘要上。 */
function agentModeToggleBtn(entry) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "agent-tools-toggle" + (entry.on ? " on" : "") + (entry.boost ? " boost" : "");
  b.dataset.modeKey = entry.key;
  b.setAttribute("role", "switch");
  b.setAttribute("aria-checked", entry.on ? "true" : "false");
  /* 视觉件：槽（.agent-mode-track）+ 滑块（::after）。不带文字，纯 CSS 画。 */
  const track = document.createElement("span");
  track.className = "agent-mode-track";
  track.setAttribute("aria-hidden", "true");
  b.appendChild(track);
  return b;
}
function paintAgentModeToggleBtn(entry, menuId) {
  const b = document.querySelector(
    "#" + (menuId || "agentModeMenu") + ' [data-mode-key="' + entry.key + '"]',
  );
  if (!b) return;
  b.classList.toggle("on", !!entry.on);
  b.classList.toggle("boost", !!entry.boost);
  /* 键面只留开关本体：清掉任何可能残留在按钮里的文本节点（老版本写过 ✓ / —） */
  for (const n of Array.from(b.childNodes))
    if (n.nodeType === 3) b.removeChild(n);
  b.title = I18n.t(entry.title || entry.hint);
  /* role=switch 的读屏口径就是 aria-checked 一项，不再重复挂 aria-pressed */
  b.setAttribute("aria-checked", entry.on ? "true" : "false");
}
/* 会话「模式」菜单（#agentModeMenu）。
   本次需求：助手栏也加一枚「模式」菜单（#assistModeMenu）——同一份构件、同一套处置，
   只是行集与 chip 换一套：entries 缺省 = 会话侧四枚，助手栏传 assistModeEntries。 */
function buildAgentModeMenu(menuId, entries, chipPainter) {
  const menu = document.getElementById(menuId || "agentModeMenu");
  if (!menu) return;
  const rows = typeof entries === "function" ? entries() : entries || agentModeEntries();
  const paintChip = typeof chipPainter === "function" ? chipPainter : paintAgentModeChip;
  menu.innerHTML = "";
  for (const entry of rows) {
    const row = document.createElement("div");
    row.className = "agent-tools-row as-btn";
    /* 整行可点（本次需求 · 用户报障「模式菜单里的开关点不动」）：
       行里的标签 / 说明那几个字才是用户眼里那一行，而它们历史上没有任何点击处理，
       只有最右边那枚 44×26 的开关吃点击（命中测试实测：点标签 / 说明时命中的是
       .agent-tools-meta，什么都不会发生）。所以把点整行与点开关归到同一件事上。 */
    const meta = document.createElement("div");
    meta.className = "agent-tools-meta";
    const lab = document.createElement("div");
    lab.className = "agent-tools-lab";
    lab.textContent = I18n.t(entry.label);
    meta.appendChild(lab);
    if (entry.hint) {
      const small = document.createElement("small");
      small.textContent = I18n.t(entry.hint);
      meta.appendChild(small);
    }
    row.appendChild(meta);
    const btn = agentModeToggleBtn(entry);
    row.appendChild(btn);
    /* 整行与开关共用的提示文案（现算，**不写 data-i18n-title**：那份词条会被
       I18n.applyDom 在下次切语言时整句覆盖成静态文案，同一行就只剩四个字，
       连"点完会变成什么"都读不出来；chip 的 title 也是这么处理的）。
       开关键面里不写字，所以「当前开关态 + 点完会怎样」只有这一处可读 —— 开关与整行都要挂。 */
    const paintRowTitle = (e) => {
      const tip = I18n.t(e.title || e.hint);
      const rowTip = tip + "\n" + I18n.t("点击整行也可切换");
      btn.title = tip;
      row.title = rowTip;
    };
    paintRowTitle(entry);
    /* 点击处置只有一份：点开关、点标签、点说明、按回车 / 空格都走它。
       btn 自己不再单独挂 onclick —— 冒泡上来的那一次就够（挂两处 = 点开关切两档）。 */
    const flip = () => {
      /* 「点一下」的处置归 entry 自己（点开关、点标签、点说明、按回车 / 空格都走它）：
         · 「显示思考」= 按**点击那一刻**的开关态取反再落点写入 —— `entry` 是构建
           菜单时的快照，菜单点完又不关，沿用快照里那个旧 on 的话，用户连点第二下会
           再写回同一个值，看着就是「点了没变化」（本次报障的另一面）；
         · 其它开关（纯净模式 / 自动续跑）= 原来的 toggle。
         entry 上没这一项（老页面 / 外部构件）就退回 toggle，行为与从前一致。 */
      if (typeof entry.onPick === "function") entry.onPick();
      else entry.toggle();
      /* 重画用的条目必须是**切换后**的：旧快照的 on / title 还停在点击前。
         这里按 key **现建**一份（agentModeEntryOf 读的是会话字段 / 播种值这些实时量）——
         以前是从 rows 快照里筛，筛回来的还是同一个对象、同一份旧 on，于是「开关面点完
         一动不动」，看着就像 toggle 开不起来（与纯净模式被水合按回去那半个 bug 一起报的）。 */
      const rebuilt =
        typeof agentModeEntryOf === "function" ? agentModeEntryOf(entry.key) : null;
      const fresh =
        rebuilt && rebuilt.key === entry.key
          ? rebuilt
          : agentModeEntryByKey(entry.key, rows) || entry;
      /* 提示文案带「开启中 / 已关闭」这类随状态变的字，就地按刷新后的条目重挂一份。
         顺序：先让两枚开关 / 键面的重画各写各的，最后再落这一份提示 —— 反过来的话
         paintAgentModeToggleBtn / paintChip 会把这里刚写的开关 title 覆盖掉。 */
      paintAgentModeToggleBtn(fresh);
      if (paintChip) paintChip();
      paintRowTitle(fresh);
    };
    row.onclick = () => {
      /* 点开关与点标签 / 说明走同一条路：开关自己不挂 onclick，点击冒泡到这里
         一次算一档（两边都挂 = 点一下切两档）。 */
      flip();
    };
    /* 整行可点 → 键盘也要能按（role / tabindex / Enter / 空格，空格防翻页） */
    row.setAttribute("role", "button");
    row.tabIndex = 0;
    row.onkeydown = (ev) => {
      const k = ev && ev.key;
      if (k !== "Enter" && k !== " " && k !== "Spacebar") return;
      /* 只有焦点在整行上时才算这一档（开关自己不是焦点落点，行内其它节点若哪天
         变成可聚焦件，回车 / 空格归它们自己处理，冒泡上来不重复计数） */
      if (ev.target && ev.target !== row) return;
      if (ev.preventDefault) ev.preventDefault();
      flip();
    };
    menu.appendChild(row);
  }
  const status = document.createElement("div");
  status.className = "agent-tools-status";
  status.textContent = I18n.t(
    menuId === "assistModeMenu"
      ? "以上开关都只作用于右侧助手栏，随时可改"
      : "以上开关都只作用于当前会话，随时可改",
  );
  menu.appendChild(status);
}
/* chip 摘要（数据口径）：已开的开关名，空串 = 全关。仍给 tooltip 与外部读用。
   注意：这里列的是「开关处于开态」的项（与各项自己的默认值无关）—— 加新开关时
   不必来这里改口径，逐项标签自动跟上（见 agentModeEntries）。 */
function agentModeChipSummary() {
  const on = agentModeEntries()
    .filter((e) => e.on)
    .map((e) => I18n.t(e.label));
  return on.join(" · ");
}
/* chip 回显（本轮需求）：chip 键面**只写「模式」两个字**，开了什么不再写进按钮 ——
   往按钮里塞摘要会把这一枚顶宽，进而把右边几枚挤出界（用户报障）。开着的开关只由
   两处表达：① chip 变主题蓝（.on）；② tooltip 里逐项「（开）/（关）」。 */
function paintAgentModeChip() {
  const t = document.getElementById("agentModeTrigger");
  if (!t) return;
  const entries = agentModeEntries();
  for (const e of entries) paintAgentModeToggleBtn(e);
  /* 会话侧 chip 重绘顺带刷一次助手栏那一枚（切换会话 / 切语言 / 自动续跑态变化都会走到这里，
     助手栏没有自己的重绘总线）—— 两边行集不同，各画各的，互不覆盖。 */
  paintAssistModeChip();
  /* 压缩那两枚 chip 同源刷新（模式菜单每次重绘都会走到这里，压缩中 / 运行中的禁用态
     与「查看压缩摘要」的显隐就跟着一起对齐；本次需求） */
  paintCompactChips();
  const summary = agentModeChipSummary();
  t.classList.toggle("on", !!summary);
  /* 摘要 span 留在 DOM 里兼容外部读，但永不显示（写入 → 直清 + hidden） */
  const val = document.getElementById("agentModeTriggerVal");
  if (val) {
    val.textContent = "";
    val.hidden = true;
  }
  /* tooltip 逐项回显：「显示思考」这枚开关与纯净模式 / 自动续跑用同一份口径，
     加开关不必再来这里补一行（原来写死 pure + auto，新开关进不了提示）。 */
  const mark = (e) => I18n.t(e.label) + I18n.t(e.on ? "（开）" : "（关）");
  /* 动态 title：切语言后由 renderAgentComposer（I18n.applyDom 之后的重绘）重算 */
  delete t.dataset.i18nTitle;
  t.title = I18n.t("模式：") + entries.map(mark).join(" / ");
}
/* 会话头部的「拷问需求」小字标记**已按本次需求撤掉**（输入区那枚 chip 原位换成了
   「压缩上下文」）：那一档开关本身与功能一字未动，仍在「模式」菜单里；状态回显改由
   「模式」chip 的变色 + tooltip 逐项「（开）/（关）」承担（见 paintAgentModeChip）。
   这里只留压缩那两枚 chip 的回显（见「手动压缩上下文」段的 paintCompactChips）。 */
/* 助手栏「模式」chip 回显（本次需求）：与会话侧同款 —— 键面只写「模式」两个字，
   开着的开关由 chip 变色（.on）+ tooltip 逐项「（开）/（关）」表达。 */
function paintAssistModeChip() {
  const t = document.getElementById("assistModeTrigger");
  if (!t) return;
  const entries = assistModeEntries();
  for (const e of entries) paintAgentModeToggleBtn(e, "assistModeMenu");
  const anyOn = entries.some((e) => e.on);
  t.classList.toggle("on", anyOn);
  const mark = (e) => I18n.t(e.label) + I18n.t(e.on ? "（开）" : "（关）");
  delete t.dataset.i18nTitle;
  t.title = I18n.t("模式：") + entries.map(mark).join(" / ");
}

/* ── 视图外壳（顶栏三枚视图键高亮 / 三个面板显隐 / body 视图类 / 画布边栏）的唯一写入口 ──
   为什么必须只有一个写入口（用户报的 bug）：以前这几处**只有 setView 会写**，而启动路径
   （app-boot.js 的 bootView 那一段）为了「首绘只画一次」跳过了 setView、只补了 body 上的
   视图类 —— 于是「上次关在会话（或团队）视图」的用户开机后：#wfWrap 仍是 HTML 初值可见、
   #agentPane 仍是 display:none，画面上是画布、S.view 却写着 agent。此时点画布工具条那枚 ☰，
   toggleSidebar 按 S.view 判定「会话视图不许开画布边栏」弹警告 —— 边栏明明该能开。
   所以：视图相关的样式与类一次写齐，启动首帧与运行期切换共用本函数（本函数不重绘任何内容）。 */
function applyViewChrome(view) {
  const wf = $("#btnToolWf");
  const ag = $("#btnToolAgent");
  const tm = $("#btnTeam");
  const rs = $("#btnResearch");
  if (wf) wf.classList.toggle("on", view === "workflow");
  if (ag) ag.classList.toggle("on", view === "agent");
  if (tm) tm.classList.toggle("on", view === "team");
  if (rs) rs.classList.toggle("on", view === "research");
  const wrap = $("#wfWrap");
  const pane = $("#agentPane");
  const team = $("#teamPane");
  const research = $("#researchPane");
  if (wrap) wrap.style.display = view === "workflow" ? "" : "none";
  if (pane) pane.style.display = view === "agent" ? "" : "none";
  if (team) team.style.display = view === "team" ? "" : "none";
  if (research) research.style.display = view === "research" ? "" : "none";
  /* 视图互斥：画布 / 智能会话 / 团队 / 研究各有自己的左侧栏，彼此不得出现。
     - 画布视图：可用 #sidebar（节点/绘图/节点层列表），会话与团队列表不可展开
     - 会话视图：自带 .agent-side（会话列表），画布 #sidebar 强制收起
     - 团队视图：自带 .team-side（项目 / 专家 / 会话三段列表），画布 #sidebar 强制收起
     - 研究视图：复用画布 #sidebar，但换成 文件 / 核心 / 资料 三格（节点列表不参与）
     统一由 applySidebarVisibility() 收口 + body.view-* 类做 CSS 硬闸。 */
  document.body.classList.toggle("view-agent", view === "agent");
  document.body.classList.toggle("view-team", view === "team");
  document.body.classList.toggle("view-workflow", view === "workflow");
  document.body.classList.toggle("view-research", view === "research");
  /* 研究视图的左栏 = 同一条「文件」页，但根锁在 <画布工作目录>/research；
     离开研究视图由同一个入口还原用户原来选的那个根（画布 / 项目 / 自定义）。 */
  try {
    if (window.MTNodeSideFiles && typeof window.MTNodeSideFiles.onViewChange === "function")
      window.MTNodeSideFiles.onViewChange(view);
  } catch (_) {}
  if (typeof applySidebarVisibility === "function") applySidebarVisibility();
}
function setView(view) {
  S.view = view;
  applyViewChrome(view);
  S.config.view = view;
  window.api.configSave(S.config).catch(() => {});
  if (view === "agent") {
    /* 打开会话时自动隐藏右侧画布助手栏（不持久化：回到画布仍按用户偏好） */
    setAssistOpen(false, false);
    /* 全局搜索浮层（Ctrl+F）不随视图切换关闭：它跨区域搜索，切视图正是它的用途之一 */
    renderAgentSession();
    const inp = $("#agentInput");
    if (inp) inp.focus();
  } else if (view === "team") {
    /* 团队视图同样收掉右侧画布助手栏：右栏留给专家聊天区（不持久化） */
    setAssistOpen(false, false);
    if (typeof renderTeamPane === "function") renderTeamPane();
  } else if (view === "research") {
    /* 研究视图（第 4 个视图，对所有用户开放）：右栏同样收起 ——
       它自己的正文 + 会话框已经占了整块工作区；进入时由 app-research.js 按当前画布
       与工作目录装载 research/ 目录（没工作目录就出设置闸门）。 */
    setAssistOpen(false, false);
    if (window.MTResearch && typeof window.MTResearch.enter === "function") {
      try {
        window.MTResearch.enter();
      } catch (_) {}
    }
  } else {
    renderCanvas();
  }
  renderSidebar();
  renderStatus();
}

/* 供应商目录(pi-ai 目录 + DeepSeek 官方),懒加载一次 */
let _catalogPromise = null;
function ensureProviderCatalog() {
  if (!_catalogPromise) {
    _catalogPromise = window.api
      .dshProviderCatalog()
      .then((r) => {
        S.providerCatalog = {
          deepseek:
            r && r.deepseek
              ? r.deepseek
              : [
                  {
                    id: "deepseek-flash",
                    name: "DeepSeek-V4.1-Flash",
                    input: ["text", "image"],
                  },
                  {
                    id: "deepseek-v4-pro",
                    name: "DeepSeek-V4-Pro",
                    input: ["text"],
                  },
                ],
          piai: (r && r.piai) || [],
        };
        return S.providerCatalog;
      })
      .catch(() => {
        S.providerCatalog = {
          deepseek: [
            {
              id: "deepseek-flash",
              name: "DeepSeek-V4.1-Flash",
              input: ["text", "image"],
            },
            {
              id: "deepseek-v4-pro",
              name: "DeepSeek-V4-Pro",
              input: ["text"],
            },
          ],
          piai: [],
        };
        return S.providerCatalog;
      });
  }
  return _catalogPromise;
}

/* 工具结果 → 可读文本(terminal 块给 mono 原文,其余取 text) */
function toolResultText(t) {
  const blocks = Array.isArray(t.result) ? t.result : [];
  if (t.error) {
    const e = t.error;
    const bits = [];
    if (e.name) bits.push(String(e.name));
    if (e.code) bits.push(String(e.code));
    const head = bits.length ? bits.join(" ") : I18n.t("未知错误");
    const msg = e.message || e.detail || (e.cause && e.cause.message) || "";
    return (
      I18n.t("错误:") +
      head +
      (msg ? "\n" + String(msg) : "")
    );
  }
  const parts = [];
  for (const b of blocks) {
    if (!b || typeof b.text !== "string") continue;
    if (b.type === "terminal") parts.push(I18n.t("── 终端输出 ──\n") + b.text);
    else parts.push(b.text);
  }
  return parts.join("\n\n").trim();
}

/* ── 工具按钮后面那截「这一步到底干了什么」──
 * 会话 / 助手 / 节点绑定会话 / 团队会话 / 计划面板共用同一份（统一出口 dshToolHintEl）：
 *   · shell 工具（pwsh / bash…）→ 命令正文，绿色；
 *   · grep / glob（检索）→「路径 <位置（黄）> · 目标 <绿> · 其余参数（灰，参数名转词条）」。
 * 抽不出（read / edit 这类）就返回 null，调用方什么都不挂。 */
function dshIsShellTool(name) {
  return /^(pwsh|powershell|bash|shell|sh|zsh|cmd)(\.exe)?$/.test(
    String(name || "").trim().toLowerCase(),
  );
}
/* 检索工具：网关可能给 grep / Grep / rg。逐字判，不做前缀匹配（不把「grepall」这类当检索） */
function dshIsGrepTool(name) {
  return /^(grep|rg|ripgrep)(\.exe)?$/.test(String(name || "").trim().toLowerCase());
}
/* 文件名检索：glob。同样逐字判（不把「globall」这类当它） */
function dshIsGlobTool(name) {
  return /^glob(\.exe)?$/.test(String(name || "").trim().toLowerCase());
}
/* grep / glob 都是「在一堆文件里找东西」，共用同一行「在哪找 · 找什么 · 怎么找」的读法 */
function dshIsSearchTool(name) {
  return dshIsGrepTool(name) || dshIsGlobTool(name);
}
function dshToolArgsObj(t) {
  let a = t && t.args;
  if (typeof a === "string") {
    const s = a.trim();
    if (s.charAt(0) !== "{") return null;
    try {
      a = JSON.parse(s);
    } catch (_) {
      return null;
    }
  }
  return a && typeof a === "object" ? a : null;
}
/* 显示的截断长度 = 100 字：命令正文一超过 100 字就由 JS 直接截断收尾（不再等 CSS 按行宽算），
   保证工具条那一行绝不出现第二行、也绝不把字符顶出容器；100 字以内的短命令原样整条显示。
   与 title 同一档（hover 全文也只留这 100 字），别把整页正文塞进一个 DOM 节点 / title 属性。
   grep / glob 的检索摘要共用这一档预算（dshClampSegs 逐段砍）。 */
const DSH_TOOL_CMD_MAX = 100;
function dshToolCmdInfo(t) {
  if (!t || !dshIsShellTool(t.name)) return null;
  let cmd = typeof t.cmd === "string" ? t.cmd : "";
  let desc = typeof t.desc === "string" ? t.desc : "";
  if (!cmd || !desc) {
    const a = dshToolArgsObj(t);
    if (a) {
      if (!cmd && typeof a.command === "string") cmd = a.command;
      if (!desc && typeof a.description === "string") desc = a.description;
    }
  }
  cmd = String(cmd).replace(/\s+/g, " ").trim();
  desc = String(desc).replace(/\s+/g, " ").trim();
  if (!cmd) return null;
  return { cmd, desc };
}
function dshToolCmdEl(t) {
  const info = dshToolCmdInfo(t);
  if (!info) return null;
  const el = document.createElement("span");
  el.className = "dsh-tool-cmd";
  el.textContent =
    info.cmd.length > DSH_TOOL_CMD_MAX
      ? info.cmd.slice(0, DSH_TOOL_CMD_MAX) + "…"
      : info.cmd;
  /* hover 先给 description（模型写的「这条命令干什么」，存在才有），再给完整命令 */
  el.title = (info.desc ? info.desc + "\n" : "") + info.cmd.slice(0, DSH_TOOL_CMD_MAX);
  return el;
}

/* 计划面板专用搬运：live 记录里那份 args 串会被截断，先把检索工具（grep / glob）的字符串参数原样留一份。
   只留 pattern / path / include 三个真实存在的参数（别把 write 的整篇正文搬进 live 缓冲）。 */
function dshGrepLiveStash(a) {
  if (!a || typeof a !== "object") return null;
  const out = {};
  for (const k of ["pattern", "path", "include"]) {
    if (typeof a[k] === "string" && a[k]) out[k] = a[k];
  }
  return Object.keys(out).length ? out : null;
}

/* 入参里的换行 / 制表符压成一行（换行脚本不能把工具条撑成多行） */
function dshOneLine(s) {
  return String(s == null ? "" : s).replace(/\s+/g, " ").trim();
}

/* grep 入参名 → 中文词条（en 界面由 i18n.js 的英文表接手）；表外的键返回 ""，
   调用方按原名原样显示 —— 宁可露出 include，也不自己编一个看不懂的标签。 */
function dshGrepArgLabel(key) {
  switch (String(key || "")) {
    case "include":
      return I18n.t("包括");
    case "exclude":
      return I18n.t("排除");
    case "glob":
      return I18n.t("通配");
    case "type":
      return I18n.t("类型");
    case "output_mode":
      return I18n.t("输出模式");
    case "multiline":
      return I18n.t("多行");
    case "ignore_case":
      return I18n.t("忽略大小写");
    case "head_limit":
      return I18n.t("条数上限");
    case "offset":
      return I18n.t("偏移");
    case "context":
      return I18n.t("上下文");
    default:
      return "";
  }
}

/* grep / glob 一行读成「在哪找 · 找什么 · 怎么找」：
 *   · 目标路径（path）黄色、排在最前 = 先定位置（黄 ≠ 文件徽标的青：这段是检索范围，不是「读了某个文件」）；
 *   · 检索目标（pattern）绿色排在路径后面（= 这条检索命令真正要干的活：grep 是「匹配什么正文」，
 *     glob 是「通配哪些文件」），后面不再重复出现路径；
 *   · 其余参数（include 这类）参数名转 i18n 词条，值原样，顺序排在最后；
 *   · 入参可能是对象（网关原样下发）或 JSON 串（计划面板那份被截断过，parse 不到）；
 *     计划面板另有 planLiveFeed 原样留的一份 gargs，两条路都收。
 * 路径在这一行里只出现这一次：同一路径的文件徽标由调用方按 info.path 跳过（dshToolHintSkipPath）。 */
function dshToolGrepInfo(t) {
  if (!t || !dshIsSearchTool(t.name)) return null;
  const isGlob = dshIsGlobTool(t.name);
  const a =
    dshToolArgsObj(t) || (t.gargs && typeof t.gargs === "object" ? t.gargs : null) || {};
  const pat = dshOneLine(a.pattern);
  const path = dshOneLine(a.path);
  const opts = [];
  for (const k of Object.keys(a)) {
    if (k === "pattern" || k === "path" || k === "description") continue;
    const v = a[k];
    if (v === true) {
      opts.push(dshGrepArgLabel(k) || k);
      continue;
    }
    if (v === false || v == null || v === "") continue;
    /* 复杂值（数组 / 对象）不塞进这一行：宁可少显一个，也不显 "[object Object]" */
    if (typeof v !== "string" && typeof v !== "number") continue;
    opts.push((dshGrepArgLabel(k) || k) + " " + dshOneLine(v));
  }
  const segs = [];
  if (path) segs.push({ label: I18n.t("路径"), value: path, cls: "dsh-tool-grep-path" });
  /* glob 的 pattern 是「通配哪些文件」，grep 的是「匹配什么正文」—— 同一个字段，两种称呼 */
  if (pat)
    segs.push({
      label: I18n.t(isGlob ? "通配" : "匹配"),
      value: pat,
      cls: "dsh-tool-grep-pat",
    });
  if (opts.length) segs.push({ label: "", value: opts.join(" · "), cls: "dsh-tool-grep-opt" });
  /* 没目标也没路径 = 这一行读不出「在找什么 / 在哪找」，只剩参数没有意义 → 不挂 */
  if (!pat && !path) return null;
  return {
    segs,
    path,
    glob: isGlob,
    desc: dshOneLine(a.description),
    line: segs.map((s) => (s.label ? s.label + " " + s.value : s.value)).join(" · "),
  };
}

/* 按总字数预算逐段截断（与 shell 命令同一档 DSH_TOOL_CMD_MAX，也就是「整行」——
   平时根本不到这一档，只有超长正文才需要这道兜底）：
   靠前的段优先，被截断的那一段带省略号；CSS 再按真实行宽 max-width + ellipsis 收一层。 */
function dshClampSegs(segs, max) {
  const out = [];
  let left = max;
  for (const s of segs) {
    if (left <= 0) break;
    const text = String(s.text == null ? "" : s.text);
    if (!text) continue;
    if (text.length <= left) {
      out.push({ cls: s.cls, text: text });
      left -= text.length;
      continue;
    }
    out.push({ cls: s.cls, text: text.slice(0, Math.max(1, left - 1)) + "…" });
    left = 0;
  }
  return out;
}

function dshToolGrepEl(t) {
  const info = dshToolGrepInfo(t);
  if (!info) return null;
  const el = document.createElement("span");
  /* 几何沿用 .dsh-tool-cmd（一行 / 截断 / 宽度上限 / 计划面板收窄那一档），
     颜色分档交给 .dsh-tool-grep-* 三条 —— glob 与 grep 同一套分色（路径黄 / 目标绿 / 参数灰） */
  el.className = "dsh-tool-cmd dsh-tool-grep" + (info.glob ? " dsh-tool-glob" : "");
  /* 这一行已经把目标路径写在最前面了：把原样路径挂到 dataset，调用方据此跳过
     同一路径的文件徽标 —— 同行里同一个路径不再出现第二次（路径只显这一处，黄色）。 */
  if (info.path) el.setAttribute("data-tool-path", info.path);
  if (info.glob) el.setAttribute("data-tool-kind", "glob");
  const flat = [];
  info.segs.forEach((s, i) => {
    const pre = i ? " · " : "";
    if (s.label) flat.push({ cls: "dsh-tool-grep-k", text: pre + s.label });
    flat.push({ cls: s.cls, text: (s.label ? " " : pre) + s.value });
  });
  for (const p of dshClampSegs(flat, DSH_TOOL_CMD_MAX)) {
    const sp = document.createElement("span");
    sp.className = p.cls;
    sp.textContent = p.text;
    el.appendChild(sp);
  }
  /* hover：先给模型写的 description（这一步在干什么，存在才有），再给未截断的完整一行
     （与命令行正文同一档：title 上限就是那个兜底常量，纯粹是别把整页正文塞进一个属性里） */
  el.title = (info.desc ? info.desc + "\n" : "") + info.line.slice(0, DSH_TOOL_CMD_MAX);
  return el;
}

/* 统一出口：shell 命令正文 / grep · glob 检索摘要，都没有就 null */
function dshToolHintEl(t) {
  return dshToolCmdEl(t) || dshToolGrepEl(t);
}

/* 摘要里已经带着的路径（grep / glob 那一行最前面那段黄色路径）→ 交给 dshToolFileBadges 跳过，
   同一个路径不在后面再挂一枚徽标（「路径出现了两次」就是把这两处都画了出来）。 */
function dshToolHintSkipPath(hintEl) {
  if (!hintEl || !hintEl.getAttribute) return null;
  const p = hintEl.getAttribute("data-tool-path");
  return p ? [p] : null;
}

/* ── 工具卡片（本次需求 · 对齐上游 dsh-client-ui-tool 的 ToolRow）─────────────
 * 上游一行读成「<图标> <标题> · <摘要> …」：
 *   · 标题按工具族固定（读取 / 写入 / 编辑 / 运行命令 / 搜索文件内容 / 查找文件 /
 *     网页搜索 / 网页获取 / 读取图片 / 工具调用），文案取自上游 conversation 命名空间的
 *     tool.title.* 词条（dsh-client-ui-conversation/lib/client.js:14773-14789）；
 *   · 摘要复用本仓既有的命令正文（dshToolCmdEl）与检索摘要（dshToolGrepEl）；
 *   · 后面跟 diff 统计（+N / -M，hover 才着色）与失败 / 停止摘要（上游 errorSummary /
 *     stoppedSummary 用 error / warn 语义色）。
 *   · 颜色（本次需求 · 会话-对话里「不同工具不同色，与轨迹一致」）：药丸与工具段的 2px 左轨 /
 *     淡底按**工具族**上色（读取青 / 写入与编辑橙 / 运行命令绿 / 联网黄 / 子代理紫 /
 *     交互与计划橙紫 / 画布与自家工具青紫 / 浏览器青绿 / 后台任务绿黄 / 其它灰），
 *     族表与族色**只有轨迹一处真源**（renderer/app-trajectory.js 的 TOOL_FAMILIES →
 *     css/dsh-tokens.css 的 --dsh-fam-*），本文件按名去问（见 dshToolFamilyId 那一段的说明）。
 * 生命周期状态（上游 ToolRowState = preparing | running | ok | error | stopped）：
 *   · preparing：工具参数还在流进来（网关的 tool-preparing，见 gateway.mjs 的 toolPrepAcc），
 *     标题旁显示「正在准备内容 N KB」（上游 write/edit 准备态同款文案）；
 *   · running：已派发未回结果 —— 只有药丸边框一道低调呼吸灯（上游 TextShimmer 的底色扫光太闪，已撤）；
 *   · ok / error / stopped：静态行，失败与停止各给一句摘要。
 * 图标沿用本仓既有的字符风格（🔧 / ◌）：新增的图标族只在标题里体现，不引外部图集。 */
const DSH_TOOL_TITLE_RULES = [
  [/^(read|read_file|readfile)(\.exe)?$/i, "读取"],
  [/^(read_image|readimage)$/i, "读取图片"],
  [/^(write|write_file|create_file)(\.exe)?$/i, "写入"],
  [/^(edit|edit_file|str_replace_editor|apply_patch)(\.exe)?$/i, "编辑"],
  [/^(pwsh|powershell|bash|shell|sh|zsh|cmd)(\.exe)?$/i, "运行命令"],
  [/^(grep|rg|ripgrep)(\.exe)?$/i, "搜索文件内容"],
  [/^glob(\.exe)?$/i, "查找文件"],
  [/^(web_search|websearch|deepseek_web_search)$/i, "网页搜索"],
  [/^(web_fetch|webfetch|deepseek_read_url)$/i, "网页获取"],
  [/^todo_write$/i, "更新计划"],
  /* 引擎侧的「会话行为」工具（本次热修 · 用户反馈药丸显示裸 skill / working_directory）：
     skill = 加载一条技能说明、working_directory = 查 / 建 / 切工作目录、workflow = 跑编排脚本。
     三条此前都落兜底，卡片上直接把 ASCII 工具名当标题显示。 */
  [/^skill$/i, "加载技能"],
  [/^working_directory$/i, "工作目录"],
  [/^workflow$/i, "运行工作流"],
  /* 顺序即优先级：派生（fork）排在裸 subagent 之前，否则 subagent_fork 会被
     裸名那条正则挡住（非 dsh 表里的「派生子智能体」永远轮不到）。 */
  [/^(subagent_fork|agent_task)$/i, "派生子智能体"],
  [/^subagent$/i, "子智能体"],
  [/^mtnode_vision$/i, "读取图片"],
  /* 本地媒体（dsh/gateway/media-plugin.mjs）：转写走本地 SenseVoice，ffmpeg 做探测 / 抽音轨 / 抽帧 */
  [/^audio_transcribe$/i, "转写语音"],
  [/^audio_subtitle$/i, "生成字幕"],
  [/^ffmpeg$/i, "ffmpeg 处理"],
  /* ── 运行时才算得出来的名字（宿主下发，代码里没有任何静态工具叫这些名字）────────
     三类，来源与命名规则见 renderer/app-tools.js 与主进程的 backend-registry-store.js：
       · mtnode_tool_<base>_<hash>：画布工具节点 + 工具库里 always 条目（app-tools.js:812
         agentToolAsciiName —— base 是人写的工具名转 ASCII 截 24 字符，hash 是 djb2 后 5 位）；
       · br_admin：重后端注册中心的管理入口（app-tools.js:964 backendAdminDescriptor，
         key 固定 br:__admin__，与登记表无关，恒存在）；
       · br_<id>：注册中心里已登记的本机重后端（主进程 backend-registry-store.js:45
         toolNameOf(id)：br_ = backend registry，id 里的非 ASCII 被压成 _，故名字不可逆推）。
     顺序即纪律：br_admin 必须排在 ^br_ 之前（否则管理入口被显示成一条普通后端）；
     ^mtnode_tool_ 排在下面那批 mtnode_ 具体规则之前（宽前缀不许抢在窄名前，后来者加
     /^mtnode_/ 时必须往下排）。这几个名字只给「这是什么」，原始 ASCII 名留在 hover 与
     dataset.toolName 上（见 dshToolDetailsEl 的药丸段），排查时仍读得到。 */
  [/^br_admin$/i, "重后端注册中心"],
  [/^mtnode_tool_/i, "用户工具节点"],
  [/^br_/i, "本机后端工具"],
  /* ── 非 dsh 工具（本次需求）──────────────────────────────────────────────
     上面那些是 dsh 引擎自带的工具族；下面这批不是引擎自带的 —— MTNode 自有工具
     （画布 / 应用 / 识图 / 数据库 / 事实库 / 素材库 / 长任务状态 / 会话自己的浏览器，
     注册在 dsh/gateway/*-plugin.mjs）与被 MTNode 接管的引擎工具（提问 / 目标 / 子代理 /
     后台任务，见 dsh/DESIGN.md「引擎自带工具」）。它们原来只能回落显示英文原名，
     现在一并给中文标签，并在卡片上换一个颜色（见 dshToolIsCustom）。
     顺序仍是从具体到一般：全文匹配的名字不会互相遮挡；兜底「工具调用」照旧。 */
  [/^ask_user_question$/i, "询问用户"],
  /* 同一批里此前落兜底的几件（本次热修 · 用户反馈「行为标签没走 i18n」）：
     dsh/gateway 下 dev-plugin / manifest-plugin / mcp-extra-plugin / media-read-plugin /
     screenshot-plugin 注册的工具，卡片上原来直接显 ASCII 名。 */
  [/^mtnode_dev$/i, "开发态自验"],
  [/^mtnode_manifest$/i, "项目清单"],
  [/^mtnode_generate$/i, "媒体生成"],
  [/^mtnode_run$/i, "运行画布"],
  [/^mtnode_tools$/i, "用户工具库"],
  [/^mtnode_session$/i, "外部会话"],
  [/^mtnode_media$/i, "读取媒体"],
  [/^mtnode_screenshot$/i, "截屏标注"],
  [/^mtnode_canvas_get$/i, "读取画布"],
  [/^mtnode_app$/i, "画布应用"],
  [/^mtnode_canvas_edit$/i, "编辑画布"],
  [/^mtnode_facts$/i, "AI 事实库"],
  /* 早期原文反查（本次需求 · 任务 3/6）：会话被压缩 / 截断后，按轮次、关键词或索引取回本
     会话早期原文（gateway/session-recall-plugin.mjs 注册；紫色自定义族已由 ^mtnode_ 覆盖） */
  [/^mtnode_recall$/i, "反查会话"],
  [/^mtnode_db$/i, "数据库查询"],
  [/^mtnode_assets$/i, "素材库"],
  /* 真机调试（只有应用开发会话注册它）：开应用窗口、点、读文字、截图 */
  [/^mtnode_gui$/i, "调试应用窗口"],
  [/^browser_launch$/i, "浏览器启动"],
  [/^browser_snapshot$/i, "浏览器快照"],
  [/^browser_navigate$/i, "浏览器导航"],
  [/^browser_click$/i, "浏览器点击"],
  [/^browser_type$/i, "浏览器输入"],
  [/^browser_key$/i, "浏览器按键"],
  [/^browser_eval$/i, "浏览器取值"],
  [/^browser_wait$/i, "浏览器等待"],
  [/^browser_screenshot$/i, "浏览器截图"],
  [/^browser_tabs$/i, "浏览器标签页"],
  [/^browser_network$/i, "浏览器网络"],
  [/^browser_help$/i, "浏览器求助"],
  [/^browser_release$/i, "浏览器释放"],
  [/^(mtnode_)?create_goal$/i, "建目标"],
  [/^(mtnode_)?get_goal$/i, "读目标"],
  [/^(mtnode_)?update_goal$/i, "改目标"],
  [/^(mtnode_)?todo_write$/i, "更新计划"],
  [/^(mtnode_)?list_agents$/i, "列出子智能体"],
  [/^(mtnode_)?send_message$/i, "发消息"],
  [/^(mtnode_)?interrupt_agent$/i, "中断子智能体"],
  [/^(mtnode_)?job_list$/i, "列出后台任务"],
  [/^(mtnode_)?job_output$/i, "读取后台任务"],
  [/^(mtnode_)?job_kill$/i, "终止后台任务"],
];
function dshToolTitleOf(t) {
  const nm = String((t && t.name) || "").trim();
  for (const [re, label] of DSH_TOOL_TITLE_RULES) if (re.test(nm)) return I18n.t(label);
  return I18n.t("工具调用");
}
/* 非 dsh 工具（本次需求）：MTNode 自有工具与被 MTNode 接管的引擎工具 —— 会话里给药丸
   换一个颜色（工具库紫 .t-custom，见 css/dsh.css），与青色那批 dsh 引擎工具一眼分家。
   判据与网关侧同源（gateway.mjs 用 /^mtnode_(canvas|app|facts|assets)|^lt_/ 认「自家工具」；
   design 口径见 dsh/DESIGN.md「MTNode 自有工具 / 引擎自带工具」两段），
   另加浏览器族（dsh/gateway/browser-plugin.mjs 注册）与被接管的引擎工具那几族。
   只影响渲染：工具可见性、许可与网关行为一律不动。 */
const DSH_CUSTOM_TOOL_RES = [
  /^mtnode_/i,
  /^(audio_transcribe|ffmpeg)$/i,
  /^lt_/i,
  /^browser_/i,
  /^(ask_user_question|create_goal|get_goal|update_goal|todo_write|subagent_fork|list_agents|send_message|interrupt_agent|job_list|job_output|job_kill)$/i,
];
function dshToolIsCustom(t) {
  const nm = String((t && t.name) || "").trim();
  if (!nm) return false;
  for (const re of DSH_CUSTOM_TOOL_RES) if (re.test(nm)) return true;
  return false;
}
/* ── 工具族（本次需求 · 会话-对话里「不同工具不同色，与轨迹一致」）────────────────
   颜色只区分来源（dsh 自带青 / MTNode 工具紫）不够用：一次会话里 read / pwsh / grep /
   子代理全是一个青，扫一眼分不出这行在干什么。这里把**轨迹视图那套工具族**（9 族 + 兜底
   「其它」，族表与族色见 renderer/app-trajectory.js 的 TOOL_FAMILIES 与 css/dsh-tokens.css
   的 --dsh-fam-*）搬到对话里的工具卡上：族标识 → 类名 "dsh-fam-<族>"，挂在
   `.dsh-tool-chip`（药丸）与 `.dsh-seg-tool`（段的 2px 左轨 + 淡底）两处，
   一族一色、与轨迹轴上的块 / 图例同源。
   族表**不在这里抄第二份**：按名去问 window.MTNodeTrajectory.familyOf（本模块加载早于
   app-trajectory.js，故一律**调用时**取全局）。拿不到那个全局（分块加载 / 切片冒烟 /
   老壳）→ 回兜底族 "other"，颜色退成灰：绝不抛，也绝不自作主张猜一个族出来。 */
function dshToolFamilyId(t) {
  const nm = String((t && t.name) || "").trim();
  if (!nm) return "other";
  try {
    const api = typeof window !== "undefined" ? window.MTNodeTrajectory : null;
    if (api && typeof api.familyOf === "function") {
      const f = api.familyOf(nm);
      if (f && f.id) return String(f.id);
    }
  } catch (_) {}
  return "other";
}
/* 族标识 → 挂在药丸 / 段上的类名（前缀 "dsh-fam-"）：**按前缀取类名也只有轨迹一处**，
   真正拼串还是走它导出的 familyClassOf（拿不到就本地拼一份同形的串，行为一致）。 */
function dshToolFamilyClass(id) {
  const fam = String(id || "other");
  try {
    const api = typeof window !== "undefined" ? window.MTNodeTrajectory : null;
    if (api && typeof api.familyClassOf === "function") {
      const c = api.familyClassOf(fam, "dsh-fam-");
      if (c) return String(c);
    }
  } catch (_) {}
  return "dsh-fam-" + fam;
}
/* 族名（读取 / 写入与编辑 / 运行命令 / 联网 / 子代理 / 交互与计划 / 画布与自家工具 /
   浏览器 / 后台任务 / 其它）—— 补进药丸的 hover：颜色对不上号时，一句话能问出颜色是什么意思。
   词条与轨迹图例同一份（app-trajectory.js 的 familyLabel → i18n）。 */
function dshToolFamilyLabel(t) {
  const nm = String((t && t.name) || "").trim();
  if (!nm) return "";
  try {
    const api = typeof window !== "undefined" ? window.MTNodeTrajectory : null;
    if (api && typeof api.familyOf === "function") {
      const f = api.familyOf(nm);
      if (f && f.label) return I18n.t(f.label);
    }
  } catch (_) {}
  return "";
}
/* 一次工具调用 → 它的族色类名（药丸与段共用一份判据，两处颜色因此不会各走各的）。 */
function dshToolFamClassOf(t) {
  return dshToolFamilyClass(dshToolFamilyId(t));
}

/* 状态：error 优先（结果带 error），其次 stopped（本条被终止），再次 preparing（参数仍在流）、
   running（已派发未回结果）、否则 ok。 */
function dshToolStateOf(t, live) {
  if (!t) return "ok";
  if (t.error) return "error";
  if (t.stopped === true) return "stopped";
  if (t.prep && !t.result && !t.args) return "preparing";
  if (live && !t.result && !t.error) return "running";
  /* 子代理调用：回执到了 ≠ 子代理跑完了（工具一调用就返回，活在后台上）。
     运行表里那只还在跑就报 running —— 卡片因此仍是 ◌ + 走秒，直到 finished 帧到达。 */
  try {
    const row = dshSubagentRowOf(t);
    if (row && !row.endedAt) return "running";
  } catch (_) {}
  return "ok";
}
/* 准备态字节数 → 「N KB」（上游口径：Math.ceil(raw.length / 1024)，不是精确文件大小） */
function dshToolPrepText(bytes) {
  const kb = Math.max(1, Math.ceil((Number(bytes) || 0) / 1024));
  return I18n.t("正在准备内容 {n} KB", { n: kb });
}
/* 失败摘要：上游只给一句短摘要（错误名 + 码 + 一句正文），细节仍在展开体里 */
function dshToolErrSummary(t) {
  const e = t && t.error;
  if (!e) return "";
  const bits = [];
  if (e.name) bits.push(String(e.name));
  if (e.code) bits.push(String(e.code));
  const head = bits.join(" ") || I18n.t("失败");
  const msg = dshOneLine(e.message || e.detail || "");
  return msg ? head + " · " + msg.slice(0, 80) : head;
}
/* ── 文件改动 diff（本次需求 · 对齐上游 DiffBlock）───────────────────────────
 * 上游工具卡片的 diff 是**从第一方原始事件字段派生**的（dsh-client-ui-tool/README.zh.md），
 * 而本仓网关已把完整工具入参原样下发（gateway.mjs 的 tool 事件带 args），
 * 所以 write / edit 的「改前 → 改后」在渲染层就能算出来，不需要额外读盘：
 *   · write（新建 / 覆盖）：整篇当作新增；
 *   · edit / str_replace_editor：old_string|oldText → new_string|newText。
 * 行级算法：先剥掉公共前后缀，中间「先删后增」（与上游 coarse replacement 同一读法，
 * 不做 LCS —— 上游对超大片段同样退化成整段替换）。
 * 返回 null = 这次调用看不到文件改动（read / grep / shell 等）。 */
const DSH_DIFF_MAX_ROWS = 9; /* 上游会话内折叠上限：CHAT_DIFF_MAX_LINES = 9 */
/* 超大正文不算 diff（上游「文件过大，无法显示改动」那一档）：会话每次重绘都会问一次，
   把几百 KB 的正文逐行切开再切片，流式刷新期间会明显卡；宁可只显示统计缺省的一行。
   **这一档只属于对话 / 轨迹**（用户口径）：会话「改动」栏（renderer/app-changes.js）
   要能回看任意大小的一笔改动，走的是下面不带本上限的 dshToolDiffOfFull。 */
const DSH_DIFF_MAX_CHARS = 300000;
/* 判据只写一处：哪些工具算「看得见文件改动」。两个入口（对话口径 / 改动栏口径）共用 ——
   本函数返回 null 就是「这次调用看不到文件改动」（read / grep / shell 等）。
   返回 {isEdit, path, oldTxt, newTxt} —— 字符上限由调用方决定，本层不算。 */
const DSH_DIFF_WRITE_RE = /^(write|write_file|create_file)$/;
const DSH_DIFF_EDIT_RE = /^(edit|edit_file|str_replace_editor|apply_patch)$/;
function dshDiffPartsOf(t) {
  if (!t) return null;
  const a = dshToolArgsObj(t);
  if (!a) return null;
  const nm = String((t && t.name) || "").toLowerCase();
  const isEdit = DSH_DIFF_EDIT_RE.test(nm);
  if (!isEdit && !DSH_DIFF_WRITE_RE.test(nm)) return null;
  const path = dshOneLine(a.file_path || a.path || a.filename || "");
  const oldTxt = isEdit ? dshDiffArgText(a, ["old_string", "oldText", "old_text"]) : "";
  const newTxt = isEdit
    ? dshDiffArgText(a, ["new_string", "newText", "new_text"])
    : dshDiffArgText(a, ["content", "text", "new_string", "newText"]);
  if (!newTxt && !oldTxt) return null;
  return { isEdit, path, oldTxt: String(oldTxt), newTxt: String(newTxt) };
}
function dshToolDiffOf(t) {
  if (!t) return null;
  /* 缓存：一条工具调用的入参不再变，同一份 diff 不必每次重绘重算 */
  if (t._diff !== undefined) return t._diff;
  const p = dshDiffPartsOf(t);
  if (!p) return (t._diff = null);
  if (p.oldTxt.length + p.newTxt.length > DSH_DIFF_MAX_CHARS) return (t._diff = null);
  return (t._diff = dshDiffRowsOf(p.oldTxt, p.newTxt, p.path));
}
/* 会话「改动」栏专用入口：**不看字符上限**（用户口径「移除这个上限，包括代码上色」）——
   同一份判据、同一份行级算法与皮肤，只少那一档拒绝。缓存另挂 _diffFull，绝不与 _diff 串台
   （同一条工具记录在两处口径下结论可能不同：对话里 null、改动栏里有）。 */
function dshToolDiffOfFull(t) {
  if (!t) return null;
  if (t._diffFull !== undefined) return t._diffFull;
  const p = dshDiffPartsOf(t);
  if (!p) return (t._diffFull = null);
  return (t._diffFull = dshDiffRowsOf(p.oldTxt, p.newTxt, p.path));
}
function dshDiffArgText(a, keys) {
  for (const k of keys) if (typeof a[k] === "string" && a[k]) return a[k];
  return "";
}
function dshDiffRowsOf(oldTxt, newTxt, path) {
  const oldLines = oldTxt ? String(oldTxt).replace(/\r\n?/g, "\n").split("\n") : [];
  const newLines = newTxt ? String(newTxt).replace(/\r\n?/g, "\n").split("\n") : [];
  let head = 0;
  while (
    head < oldLines.length &&
    head < newLines.length &&
    oldLines[head] === newLines[head]
  )
    head++;
  let tail = 0;
  while (
    tail < oldLines.length - head &&
    tail < newLines.length - head &&
    oldLines[oldLines.length - 1 - tail] === newLines[newLines.length - 1 - tail]
  )
    tail++;
  const rows = [];
  for (const s of oldLines.slice(Math.max(0, head - 3), head))
    rows.push({ k: "ctx", text: s });
  const del = oldLines.slice(head, oldLines.length - tail);
  const add = newLines.slice(head, newLines.length - tail);
  for (const s of del) rows.push({ k: "del", text: s });
  for (const s of add) rows.push({ k: "add", text: s });
  for (const s of newLines.slice(newLines.length - tail, newLines.length - tail + 3))
    rows.push({ k: "ctx", text: s });
  /* 折叠之外的上下文行数：上游只用「… 其余 N 行」交代，不做总计页脚 */
  const hidden = Math.max(0, head - 3) + Math.max(0, tail - 3);
  return { path, rows, added: add.length, removed: del.length, hidden };
}
/* diff 块：逐行 +/- 着色（上游 .del/.add 的 3px 内嵌左色条 + 语义色），
   超过 9 行折叠，点一下就地展开 / 收起。
   opts（本次需求 · 会话「改动」栏，缺省 = 上面这条原口径）：
     { foldCap, rowsLimit, batchRows } —— 折叠阈值 / 首屏行数 / 每批行数。 */
function dshDiffBlockEl(diff, opts) {
  if (!diff || !diff.rows.length) return null;
  const box = document.createElement("div");
  box.className = "dsh-diff";
  const head = document.createElement("div");
  head.className = "dsh-diff-head";
  const p = document.createElement("span");
  p.className = "dsh-diff-path";
  p.textContent = diff.path || "";
  head.appendChild(p);
  const stat = document.createElement("span");
  stat.className = "dsh-diff-stat";
  const plus = document.createElement("span");
  plus.className = "d-add";
  plus.textContent = "+" + diff.added;
  const minus = document.createElement("span");
  minus.className = "d-del";
  minus.textContent = "-" + diff.removed;
  stat.appendChild(plus);
  stat.appendChild(minus);
  head.appendChild(stat);
  box.appendChild(head);
  const body = document.createElement("div");
  body.className = "dsh-diff-body";
  const more = document.createElement("button");
  more.type = "button";
  more.className = "dsh-diff-more";
  /* 折叠阈值与分批渲染（本次需求 · 会话「改动」栏）：
     · foldCap   —— 超过多少行先折住（缺省 = DSH_DIFF_MAX_ROWS，即对话 / 轨迹原口径）；
     · rowsLimit —— 首屏最多画多少行，之后点按钮或滚到底自动再续一批（0 / 缺省 = 不限）。
     两者只由 opts 传进来 —— 对话与轨迹那两处不传 ⟹ 行为与改动前一字不差。 */
  const o = opts && typeof opts === "object" ? opts : null;
  const foldCap =
    o && Number(o.foldCap) > 0
      ? Math.max(1, Math.floor(Number(o.foldCap)))
      : DSH_DIFF_MAX_ROWS;
  const rowsLimit = o && Number(o.rowsLimit) > 0 ? Math.floor(Number(o.rowsLimit)) : 0;
  const stepRows = rowsLimit ? Math.max(1, Math.floor(Number(o.batchRows) || rowsLimit)) : 0;
  /* 折叠态画到 min(foldCap, rowsLimit)；展开后每点一次 / 每滚到底再画 stepRows 行 */
  const foldedFirst = () => Math.min(foldCap, rowsLimit || foldCap);
  let shown = foldedFirst();
  /* 每批一锁：一次「滚到底」只续一批 —— 续完内容变高，若滚动位置仍落在近底区，
     同一次用户滚动里再连画就会一路连到底（用户口径是「滚到底自动再续一批」）。 */
  let moreLock = false;
  /* 上一批画完时的滚动位置：同一位置上的重复 scroll 事件不再连画（真浏览器里一次滚到底
     会连着来好几个 scroll 事件，位置却还是那一个）。 */
  let lastScrollTop = null;
  const foldedNow = () => more.dataset.folded !== "0";
  /* 只画出 [0, limit) 这一段（limit = 0 → 全部）：整段重建，与改动前同一写法 */
  const render = (limit) => {
    body.innerHTML = "";
    const rows = limit ? diff.rows.slice(0, limit) : diff.rows;
    for (const r of rows) {
      const line = document.createElement("div");
      line.className = "dsh-diff-row d-" + r.k;
      line.textContent =
        (r.k === "add" ? "+ " : r.k === "del" ? "- " : "  ") + r.text;
      body.appendChild(line);
    }
  };
  /* 底部那颗按钮的文案与可用态（三种）：折住 = 「… 其余 N 行」可点；展开未画完 = 同样
     「… 其余 N 行」可点（点了再续一批）；已画完 = 「收起差异」可点收起。 */
  const paintMore = () => {
    const total = diff.rows.length;
    if (total <= foldCap) {
      more.hidden = true;
      if (diff.hidden > 0) {
        more.hidden = false;
        more.textContent = I18n.t("… 其余 {n} 行", { n: diff.hidden });
        more.disabled = true;
      }
      return;
    }
    more.hidden = false;
    more.disabled = false;
    more.textContent = foldedNow()
      ? I18n.t("… 其余 {n} 行", { n: total - foldedFirst() })
      : shown < total
        ? I18n.t("… 其余 {n} 行", { n: total - shown })
        : I18n.t("收起差异");
  };
  const paint = () => {
    const folded = foldedNow();
    shown = folded ? foldedFirst() : Math.max(shown, foldedFirst());
    render(folded ? foldedFirst() : rowsLimit ? Math.min(shown, diff.rows.length) : 0);
    paintMore();
  };
  paint();
  /* 再画一批（点按钮 / 滚到底都走它）：返回 true = 这一下真又画了一批，false = 已经画完。 */
  const moreRows = () => {
    const total = diff.rows.length;
    if (!foldedNow()) {
      if (!stepRows || shown >= total) return false;
      shown = Math.min(total, shown + stepRows);
      render(shown);
      paintMore();
      return true;
    }
    /* 折住时第一次展开：先摊一档（rowsLimit 有值就只摊一批，否则整块摊平） */
    more.dataset.folded = "0";
    shown = rowsLimit ? Math.min(total, Math.max(foldedFirst(), stepRows)) : total;
    render(rowsLimit ? shown : 0);
    paintMore();
    return true;
  };
  more.addEventListener("mousedown", (ev) => ev.stopPropagation());
  more.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    /* 已经画完再点 = 收起（对话 / 轨迹的原口径）；还没画完 = 再续一批 */
    if (!foldedNow() && (!stepRows || shown >= diff.rows.length)) {
      more.dataset.folded = "1";
      shown = foldedFirst();
      paint();
      return;
    }
    moreRows();
  });
  box.appendChild(body);
  box.appendChild(more);
  box._diffMoreRows = moreRows;
  /* 分批续画的出口（点按钮与滚到底共用它）：**监听不挂这里** —— diff 块归谁滚只有调用方知道（对话 / 轨迹是
     块内滚，会话「改动」栏把 .dsh-diff-body 的 max-height 放开、由外层容器滚），
     所以这里只交出口，各自那一层监听自己的滚动容器再调它。 */
  return box;
}
/* 对话 / 轨迹两处照旧走它（不带 opts ⟹ 折叠上限 9 行、展开即全文）；会话「改动」栏
   走 opts（240 行折叠 + 每批 200 行 + 「滚到底续画」）—— 判据与皮肤同源，只有这档参数不同。 */
function dshToolDiffEl(diff) {
  return dshDiffBlockEl(diff, null);
}
function dshToolDiffElOpt(diff, opts) {
  if (!diff || !diff.rows.length) return null;
  return dshDiffBlockEl(diff, opts);
}
/* 同一份 diff 供**轨迹检查器**复用（本次需求：轨迹里的事件详情也要与对话同款 diff）：
   会话·运行轨迹视图（renderer/app-trajectory.js）是独立 IIFE，过去只能把这段算法再抄一份。
   现在由本文件把真函数挂到 window.MTNodeChatDiff 上 —— **就这一处**，改判据 / 改折叠
   上限只改上面那几个常量与函数，各处同时生效（轨迹那边是薄层，不自己算 diff）。
   挂法（照 window.MTNodeTeam = API 那份口径）：挂真函数本体，不包一层、不改行为。
   · of / el / maxRows：对话与轨迹的原口径（含 30 万字符不作 diff 那一档）；
   · ofFull / elFull：「改动」栏专用 —— 没有字符上限，折叠与分批由 opts 传（见 dshToolDiffElOpt）。 */
window.MTNodeChatDiff = {
  of: dshToolDiffOf, /* (工具记录) → { path, rows, added, removed, hidden } | null */
  el: dshToolDiffEl, /* (diff) → 逐行 +/- 着色的 .dsh-diff 块（含「… 其余 N 行」折叠） */
  maxRows: DSH_DIFF_MAX_ROWS,
  ofFull: dshToolDiffOfFull, /* 同 of，但**不看字符上限**（改动栏口径） */
  elFull: dshToolDiffElOpt, /* (diff, { foldCap, rowsLimit, batchRows }) → 同款 diff 块 */
};

/* ── 子代理状态（本次需求）──────────────────────────────────────────────────
 * 引擎的 subagent 工具**一调用就返回** `started subagent <id>`，真正的活在后台跑。
 * 所以这张卡「结果已回」不等于「子代理跑完了」：判据交给 window.MTNodeSubagent
 * 那张运行表（帧来自网关的常驻长订阅），卡片只负责显示它的状态与走秒。
 * 取不到（模块没加载 / 老壳 / 不是子代理调用）时一律返回 null，卡片行为与从前一致。 */
function dshSubagentRowOf(t) {
  if (!t) return null;
  /* 先按工具名粗筛（subagent / subagent_fork），再按结果文本认领：
     没命中就不去拼结果全文 —— dshToolStateOf 在流式期间被高频调用。 */
  if (!/subagent/i.test(String(t.name || ""))) {
    return null;
  }
  try {
    const api = window.MTNodeSubagent;
    if (!api || typeof api.rowOfToolCall !== "function") return null;
    return api.rowOfToolCall(t, toolResultText(t));
  } catch (_) {
    return null;
  }
}
/* 卡片里那条状态文字（带 data-sub-state，运行中由 app-subagent.js 每秒就地改文本） */
function dshSubagentStateEl(row) {
  const api = window.MTNodeSubagent;
  const el = document.createElement("span");
  el.className = "dsh-sub-state st-" + (api ? api.stateOf(row) : "running");
  el.dataset.subState = String(row.childSessionId || "");
  el.textContent = api ? api.labelOf(row) : "";
  el.title = api ? api.titleOf(row) : "";
  return el;
}

function dshToolDetailsEl(t, live, nodeId, opts) {
  const state = dshToolStateOf(t, live);
  /* 子代理调用：结果回执就几句「started subagent …」，真正的活在后台跑。
     认领到运行表里那一行之后，卡片的状态与走秒都跟着它走（见 dshSubagentRowOf）。 */
  const subRow = dshSubagentRowOf(t);
  const det = document.createElement("details");
  det.className = "dsh-tool" + (t.error ? " err" : "") + " st-" + state;
  det.dataset.state = state;
  if (subRow) {
    det.dataset.subCard = String(subRow.childSessionId || "");
    if (state === "running") det.classList.add("st-running");
  }
  const openKey =
    (nodeId || "") + ":" + (t.callId || t.name || "") + (t.at ? ":" + t.at : "");
  /* 展开态三态（与思考块同一口径）：用户点过就以用户那一次为准（true / false 都记下来），
     没点过才看档位默认 —— 「完全展开」档的工具卡默认摊开。
     **默认展开由调用方经 opts.expand 传进来**（会话分段渲染知道自己那条会话的档位），
     这里不做会话回查：工具卡在节点输出区 / 助手侧栏 / 团队视图等十几处都在用，
     没有会话归属的那几处就不该去猜档位。 */
  const oSt = openKey && S.openDshTools ? S.openDshTools[openKey] : undefined;
  if (oSt === true) det.open = true;
  else if (oSt === undefined && opts && opts.expand === true) det.open = true;
  const sum = document.createElement("summary");
  sum.className = "dsh-tool-sum";
  /* 那颗青色药丸 = 「工具按钮」本身。上游 ToolRow 是「图标 + 标题 · 摘要」，
     标题按工具族取中文（读取 / 写入 / 编辑 / 运行命令 / 搜索…，见 dshToolTitleOf）；
     没有对应标题的工具（既不是 dsh 引擎自带、也不在下面那张非 dsh 表里的）回落显示原名，
     绝不显示空壳。非 dsh 工具（本次需求）另挂 .t-custom：药丸换工具库紫，
     与青色那批 dsh 引擎工具一眼分家（判据 = dshToolIsCustom）。
     文件名同样不塞进药丸里（药丸一撑大就像「工具叫 read/x.js」），而是跟在按钮后方。 */
  const chip = document.createElement("span");
  /* 药丸的颜色：**工具族**（本次需求 · 与轨迹轴上的块 / 图例同一份族表与族色）——
     读取青 / 写入编辑橙 / 运行命令绿 / 联网黄 / 子代理紫 / 交互与计划橙紫 / 画布与自家工具
     青紫 / 浏览器青绿 / 后台任务绿黄 / 其它灰，见 css/dsh.css 的 .dsh-tool-chip.dsh-fam-*。
     再叠 .t-custom（非 dsh 工具 = 工具库紫）：那是「来源」这一维度，写在族色之后故仍生效。 */
  chip.className =
    "dsh-tool-chip " +
    dshToolFamClassOf(t) +
    (dshToolIsCustom(t) ? " t-custom" : "");
  const title = dshToolTitleOf(t);
  const shown = title && title !== I18n.t("工具调用") ? title : t.name;
  /* ◌ = 还在跑；子代理卡片一旦认领到运行表里那一行，就跟着那只子代理的真实状态走
     （结果回执早到了但子代理还在后台跑，这时仍应是 ◌，交给 syncEls 就地改）。 */
  chip.textContent =
    (live || (subRow && state === "running") ? "◌ " : "🔧 ") + shown;
  if (subRow) {
    chip.dataset.subChip = "1";
    chip.dataset.subLabel = String(shown || "");
  }
  /* 药丸里的标题是「这一步在干什么」，原始工具名留在 hover 与 dataset 上（排查时仍可读）。
     中文标签与原名不同才补一句，避免 hover 出现「询问用户 · 询问用户」。
     末尾再补族名（读取 / 运行命令 / 画布与自家工具…）—— 颜色区分之外的第二条线索，
     颜色对不上号时 hover 一句就能问出「这块色是什么意思」。 */
  const famLabel = dshToolFamilyLabel(t);
  chip.title =
    String(t.name || "") +
    (title && title !== t.name ? " · " + title : "") +
    (famLabel ? " · " + famLabel : "");
  chip.dataset.toolName = String(t.name || "");
  sum.appendChild(chip);
  /* 子代理：药丸后面直接跟一句「子代理 1 运行中 · 1m32s」（走秒由 app-subagent.js 就地改）。
     这一句就是「有东西在后台跑」的证据 —— 父那一轮 idle 之后卡片也还在，它能继续走秒，
     跑完当场转「已完成 · 用时 1m32s」，不新增消息。 */
  if (subRow) sum.appendChild(dshSubagentStateEl(subRow));
  /* pwsh / bash：按钮后面直接跟命令正文（绿色，长命令截断）；grep / glob：跟「路径 … · 目标 … · 参数」。
     一眼读出「这步在跑哪条命令 / 找什么」，不用先展开参数。抽不出就不挂。
     分隔圆点交给 CSS 的 ::before 画（上游那颗 2×2 点），不额外占一个 DOM 节点 ——
     DOM 形状保持「药丸 + 摘要 + 徽标」，既有冒烟与文件徽标索引都不动。 */
  const cmdEl = dshToolHintEl(t);
  if (cmdEl) sum.appendChild(cmdEl);
  /* 徽标本体与点击全在 app-fileview.js，与计划面板 planLiveBlock 同源：
     不展开参数也能看出这步动了哪个文件，点文件名 = 右侧滑出只读查看面板；
     点击在徽标里 preventDefault + stopPropagation，不会连带展开 / 收起详情。
     grep / glob 那一行已经带了目标路径（最前的黄色那段）→ 同一路径不再重复挂徽标。 */
  if (typeof dshToolFileBadges === "function") {
    try {
      const badges = dshToolFileBadges(t, nodeId, dshToolHintSkipPath(cmdEl));
      if (badges) sum.appendChild(badges);
    } catch (_) {}
  }
  /* 改动统计（本次需求 · 上游 diffAdded / diffRemoved）：只在 write / edit 这类
     能算出改动的调用上出现，hover 该行才着色（上游 .row:is(:hover,[aria-expanded]) 口径）。 */
  const diff = dshToolDiffOf(t);
  if (diff) {
    const stat = document.createElement("span");
    stat.className = "dsh-tool-diffstat";
    const pa = document.createElement("span");
    pa.className = "d-add";
    pa.textContent = "+" + diff.added;
    const mi = document.createElement("span");
    mi.className = "d-del";
    mi.textContent = "-" + diff.removed;
    stat.appendChild(pa);
    stat.appendChild(mi);
    stat.title = I18n.t("本次改动：新增 {a} 行，删除 {r} 行", {
      a: diff.added,
      r: diff.removed,
    });
    sum.appendChild(stat);
  }
  /* 准备态（本次需求 · 上游 preparing 阶段）：参数还在流进来，先给一行「正在准备内容 N KB」 */
  if (state === "preparing") {
    const prep = document.createElement("span");
    prep.className = "dsh-tool-prep";
    prep.textContent = dshToolPrepText(t.prep && t.prep.bytes);
    sum.appendChild(prep);
  }
  /* 失败 / 停止摘要（上游 errorSummary / stoppedSummary：各走 error / warn 语义色）。
     只在出错或本条被终止时出现；没有具体文案时至少说一句「失败」。 */
  if (state === "error") {
    const es = document.createElement("span");
    es.className = "dsh-tool-errsum";
    es.textContent = dshToolErrSummary(t);
    sum.appendChild(es);
  } else if (state === "stopped") {
    const ss = document.createElement("span");
    ss.className = "dsh-tool-stopsum";
    ss.textContent = I18n.t("已停止");
    sum.appendChild(ss);
  }
  sum.title =
    (t.name ? String(t.name) + " · " : "") +
    I18n.t("点击展开参数与结果") +
    (t.turn ? I18n.t(" · 第{turn}轮第{step}步", { turn: t.turn, step: t.step }) : "") +
    (t.at ? " · " + fmtTime(t.at) : "");
  det.appendChild(sum);
  const inner = document.createElement("div");
  inner.className = "dsh-tool-body";
  /* 文件改动 diff 排在最前（上游卡片就是「标题行 → 差异 → 其它输出」的读法）：
     从入参算出来的 +/- 行，超过 9 行折叠，点一下就地展开。 */
  if (diff) {
    const dEl = dshToolDiffEl(diff);
    if (dEl) inner.appendChild(dEl);
  }
  if (t.args) {
    const al = document.createElement("div");
    al.className = "dsh-tool-sec";
    al.textContent = I18n.t("参数");
    const pre = document.createElement("pre");
    pre.innerHTML = plainTextToLinkHtml(t.args);
    inner.appendChild(al);
    inner.appendChild(pre);
  }
  const rt = toolResultText(t);
  if (rt || t.error) {
    const rl = document.createElement("div");
    rl.className = "dsh-tool-sec";
    rl.textContent = t.error ? I18n.t("结果（出错）") : live ? I18n.t("结果（进行中）") : I18n.t("结果");
    const pre = document.createElement("pre");
    pre.innerHTML = plainTextToLinkHtml(rt || I18n.t("（无输出）"));
    inner.appendChild(rl);
    inner.appendChild(pre);
  } else if (live) {
    const rl = document.createElement("div");
    rl.className = "dsh-tool-sec";
    rl.textContent = I18n.t("等待结果…");
    inner.appendChild(rl);
  }
  det.appendChild(inner);
  det.addEventListener("mousedown", (ev) => ev.stopPropagation());
  det.addEventListener("click", (ev) => ev.stopPropagation());
  /* 手动展开/收起：记住状态，避免画布重绘后瞬间合上；输出面板高度随之自适应 */
  det.addEventListener("toggle", () => {
    if (openKey) {
      S.openDshTools = S.openDshTools || {};
      /* 三态：false 也写下来（「完全展开」档默认摊开时，用户收起过的卡片不再被默认展开顶回来） */
      S.openDshTools[openKey] = !!det.open;
    }
    const box = det.closest(".dsh-tools");
    if (!box || !box.id) return;
    const m = /^dsh-out-tools-(.+)$/.exec(box.id);
    if (!m) return;
    const n = nodeById(m[1]);
    if (n) autoFitOutputHeight(n);
  });
  return det;
}

function histMsgKey(scope, idx, m) {
  return (
    String(scope || "") +
    ":" +
    idx +
    ":" +
    (m && m.role ? m.role : "") +
    ":" +
    String((m && m.content) || "").slice(0, 64)
  );
}

/* ── 两行判定：行高 / 内边距缓存（本次需求 · 残余热点 ②）────────────────────────
   现场（docs/assist-jank-attribution.md §E3）：整表重建之后紧跟的这趟折叠判定，每一行都要
   一次 getComputedStyle —— 那是**一次强制样式解析 + 排版**；200 行就是这样付 200 次，
   Chromium 实测一趟 0.40ms 净成本，其中约一半就是这些读。
   但行高与内边距只由 CSS 决定，与这一行写的是什么无关：量第一行一次就够，之后每行只读
   `scrollHeight`（那一读本来就要，用来判「超没超两行」）。
   失效点：窗口 resize / 缩放 / 转屏 —— 行高只在这几种情况下会变，一次回调把缓存清掉。
   换会话 / 换档位 / 换语言时行是**新建的**，但缓存不跟着换也没有害处：字号与行高来自同一份
   CSS，量出来的还是同一个数（真变了也只有 resize 那条路，见上）。
   缓存挂在函数自己身上（`histBodyExceedsTwoLines._m`）而不是外层变量：这台函数的正文会被
   test/bench-assist-stream-chromium.cjs 按名字整段切出来单独跑（同一个 vm 里只有它自己），
   自引用才在两边都成立。 */
function histBodyExceedsTwoLines(body) {
  if (!body) return false;
  let m = histBodyExceedsTwoLines._m;
  if (!m) {
    const cs = getComputedStyle(body);
    let lh = parseFloat(cs.lineHeight);
    if (!Number.isFinite(lh) || lh <= 0) {
      const fs = parseFloat(cs.fontSize);
      lh = (Number.isFinite(fs) && fs > 0 ? fs : 12.5) * 1.75;
    }
    const pad =
      (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    m = histBodyExceedsTwoLines._m = { lh, pad };
  }
  return body.scrollHeight > m.lh * 2 + m.pad + 1;
}
/* 缓存失效：只挂一个监听、只清一个字段（与 histRailWatchWindow 同一条纪律：不按行挂） */
function histLineMetricsReset() {
  histBodyExceedsTwoLines._m = null;
}
if (typeof window !== "undefined" && window.addEventListener) {
  window.addEventListener("resize", histLineMetricsReset);
  window.addEventListener("orientationchange", histLineMetricsReset);
  try {
    if (window.visualViewport && window.visualViewport.addEventListener)
      window.visualViewport.addEventListener("resize", histLineMetricsReset);
  } catch (_) {}
}

function histCollectRows(list) {
  const rows = [];
  if (!list) return rows;
  for (const el of list.children) {
    if (!el.classList || !el.classList.contains("dsh-msg")) continue;
    /* 研究初始化的过程行（dsh-msg-init，见 initProgressRowEl）不算一轮对话：
       让它参与折叠 / 右轨轮次，只会在竖条上多出一串没意义的点 */
    if (el.classList.contains("dsh-msg-init")) continue;
    rows.push(el);
  }
  return rows;
}

function histAssignRounds(rows) {
  const marks = [];
  let round = 0;
  let openUserRound = 0;
  for (const el of rows) {
    const isUser = el.classList.contains("dsh-user");
    let r;
    if (isUser) {
      round += 1;
      openUserRound = round;
      r = round;
    } else if (openUserRound) {
      r = openUserRound;
      openUserRound = 0;
    } else {
      round += 1;
      r = round;
    }
    marks.push({ el, role: isUser ? "user" : "ai", round: r });
  }
  return marks;
}

function scrollToHistMark(list, el) {
  if (!list || !el) return;
  /* 不用 smooth：滚动动效会带动轨道标记位移，导致 click release 丢失 */
  list.scrollTop = Math.max(0, el.offsetTop - 8);
}

function histRailPositionLocked(list) {
  return !!(list && list._histRailPointer);
}

function histRailSignature(marks) {
  return marks
    .map(
      (m) =>
        (m.el.dataset.histKey || m.el.dataset.histIdx || "") +
        ":" +
        m.round +
        ":" +
        m.role,
    )
    .join("|");
}

/* 竖条（.hist-rail）落点 = 滚动条**外侧**那个 18px 槽里（不压滚动条、不贴窗口右沿）。
   列在 .hist-scroll-wrap 里是**居中定宽**的（.agent-list 等：max-width:820px + margin:0 auto），
   窗口宽时它离 wrap 右沿还有一大段空白 —— 竖条若只靠 CSS 的 right:0 就会飘到窗口最右，
   与滚动条隔开整整一段空白。这里按实测 rect 求这段空余：
     gap = wrap.right − list.right（含壳自带的 18px 竖条槽 + 居中留下的空白）
   竖条的**左**边要贴住 list.right（滚动条就在列的最右 10px 上，list.right 就是它的外沿），
   所以 right = gap − 竖条宽，夹到 ≥ 0：
     · 窄窗 / 列铺满整行（gap = 壳的 18px 内边距）→ right:0，竖条正好落在那条专用槽里；
     · 宽窗（gap 里有居中的空白）→ 竖条仍紧贴滚动条外侧，不悬在窗口右沿。
   **别再把 right 直接写成 gap**：那等于把 18px 槽宽算了两次，竖条会左移压住滚动条、
   再吃掉 8px 正文边缘（用户报的「竖条跑进会话内容中间」一半就出在这里）。
   纯读数改写一处内联样式，不动任何布局。 */
function histRailAlign(list, rail) {
  if (!list || !rail || typeof list.getBoundingClientRect !== "function") return;
  const wrap = list.parentNode;
  if (!wrap || typeof wrap.getBoundingClientRect !== "function") return;
  const gap = Math.max(
    0,
    Math.round(wrap.getBoundingClientRect().right - list.getBoundingClientRect().right),
  );
  /* 竖条宽实测（css 的 .hist-rail width）；拿不到 rect 的场合（stub / 尚未渲染）按 18 兜底 */
  const railW =
    Math.round(
      (rail.getBoundingClientRect && rail.getBoundingClientRect().width) || 0,
    ) || 18;
  const px = Math.max(0, gap - railW) + "px";
  if (rail.style.right !== px) rail.style.right = px;
}

function positionHistRailMarks(list, rail, marks) {
  if (!rail) return;
  histRailAlign(list, rail);
  if (!marks || !marks.length || histRailPositionLocked(list)) return;
  const contentH = Math.max(list.scrollHeight, 1);
  const railH = Math.max(rail.clientHeight, 1);
  const btns = rail.querySelectorAll(".hist-rail-mark");
  marks.forEach((m, i) => {
    const btn = btns[i];
    if (!btn) return;
    const mid = m.el.offsetTop + m.el.offsetHeight / 2;
    const y = (mid / contentH) * railH;
    btn.style.top = Math.max(8, Math.min(railH - 8, y)) + "px";
  });
}

function rebuildHistRail(list, rail, marks) {
  rail.innerHTML = "";
  for (let i = 0; i < marks.length; i++) {
    const m = marks[i];
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "hist-rail-mark hist-rail-" + m.role;
    btn.dataset.histRow = String(i);
    const who = m.role === "user" ? I18n.t("你") : "AI";
    btn.title = who + " · #" + m.round;
    const bar = document.createElement("span");
    bar.className = "hist-rail-bar";
    const num = document.createElement("span");
    num.className = "hist-rail-n";
    num.textContent = String(m.round);
    btn.appendChild(bar);
    btn.appendChild(num);
    rail.appendChild(btn);
  }
  positionHistRailMarks(list, rail, marks);
}

function ensureHistRail(list) {
  if (!list || !list.parentNode) return null;
  /* 智能任务节点的会话区（.agent-conv）**本轮起不要轮次轨**：
     节点里只有上下栏（上会话 / 下输入框），不再有那条 18px 的右侧竖条；
     壳还是照套（.hist-scroll-wrap + is-flex-fill 是会话区的滚动 / 让位口径，
     节点两态都按它排），只是不给它挂竖条。会话面板 / 助手栏 / 开发页一律不变。 */
  const nodeConv = !!(list.classList && list.classList.contains("agent-conv"));
  let wrap = list.parentNode;
  if (!wrap.classList || !wrap.classList.contains("hist-scroll-wrap")) {
    wrap = document.createElement("div");
    wrap.className = "hist-scroll-wrap";
    if (
      list.classList.contains("agent-list") ||
      list.classList.contains("assist-list") ||
      list.classList.contains("chat-list") ||
      list.classList.contains("agent-conv")
    ) {
      wrap.classList.add("is-flex-fill");
    }
    list.parentNode.insertBefore(wrap, list);
    wrap.appendChild(list);
    /* 智能任务节点的会话框（.agent-conv）：高度 = splitter 拖出来的 node.convH，
       姿势必须落在**壳**上（壳才是列的弹性项，见 app-canvas.js 的
       agentConvFlexItem / agentConvShellApply）—— 壳刚建好就地接过去，
       免得会话框按自己的 min-height 撑出壳外压住下方的输入框。 */
    if (
      list.classList.contains("agent-conv") &&
      typeof agentConvShellApply === "function"
    ) {
      try {
        agentConvShellApply(wrap);
      } catch (_) {}
    }
  }
  let rail = null;
  for (const c of wrap.children) {
    if (c.classList && c.classList.contains("hist-rail")) {
      rail = c;
      break;
    }
  }
  /* 节点内会话：已有的旧竖条就地摘掉，也不再新建（老画布 / 旧 DOM 一样干净） */
  if (nodeConv) {
    if (rail) rail.remove();
    return null;
  }
  if (!rail) {
    rail = document.createElement("div");
    rail.className = "hist-rail";
    wrap.appendChild(rail);
  }
  if (!rail._histClickBound) {
    rail._histClickBound = true;
    const clearHistRailPointer = () => {
      if (!list._histRailPointer) return;
      list._histRailPointer = false;
      const r = list.parentNode;
      const railEl =
        r &&
        [...r.children].find(
          (c) => c.classList && c.classList.contains("hist-rail"),
        );
      if (railEl && list._histRailMarks && list._histRailMarks.length) {
        positionHistRailMarks(list, railEl, list._histRailMarks);
      }
    };
    rail.addEventListener("mousedown", (ev) => ev.stopPropagation());
    rail.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      const btn =
        ev.target && ev.target.closest
          ? ev.target.closest(".hist-rail-mark")
          : null;
      if (!btn || !list._histRailMarks) return;
      const i = Number(btn.dataset.histRow);
      const m = list._histRailMarks[i];
      if (!m || !m.el) return;
      ev.preventDefault();
      ev.stopPropagation();
      list._histRailPointer = true;
      scrollToHistMark(list, m.el);
    });
    rail.addEventListener("pointerup", clearHistRailPointer);
    rail.addEventListener("pointercancel", clearHistRailPointer);
    rail.addEventListener("lostpointercapture", clearHistRailPointer);
  }
  if (!list._histRailBound) {
    list._histRailBound = true;
    const onScroll = () => {
      if (list._histRailScrollRaf) return;
      list._histRailScrollRaf = requestAnimationFrame(() => {
        list._histRailScrollRaf = 0;
        if (!list.isConnected) return;
        const r = list.parentNode;
        const railEl =
          r &&
          [...r.children].find(
            (c) => c.classList && c.classList.contains("hist-rail"),
          );
        if (railEl && list._histRailMarks && list._histRailMarks.length) {
          positionHistRailMarks(list, railEl, list._histRailMarks);
        }
      });
    };
    list.addEventListener("scroll", onScroll, { passive: true });
    /* 尺寸变化 → 每帧至多重排一次：updateHistRail 会重建 / 重排 .hist-rail 里的标记（改布局），
       在 ResizeObserver 回调里同步做 = 同帧内又产生一次未派发的尺寸通知，浏览器会抛
       「ResizeObserver loop completed with undelivered notifications.」
       （左栏宽 / 开发页三栏一拖就报的就是它）。推到 rAF 后做，回调返回时布局已定。 */
    const schedule = () => {
      list._histRailRoPending = true;
      if (list._histRailRoRaf) return;
      list._histRailRoRaf = requestAnimationFrame(() => {
        list._histRailRoRaf = 0;
        if (!list._histRailRoPending || !list.isConnected) return;
        list._histRailRoPending = false;
        updateHistRail(list);
      });
    };
    list._histRailSchedule = schedule;
    /* 兜底：窗口 resize 一定重算一遍。壳的尺寸变化已由 histRailObserve 的 ResizeObserver
       覆盖，这里只是补「壳被 display:none 再显示 / 环境没有 ResizeObserver」这类漏网；
       监听器全页只挂一个，挂在 histRailWatchWindow 的清单上（列表被换掉时自动摘除）。 */
    histRailWatchWindow(list);
    if (typeof ResizeObserver === "function") {
      try {
        list._histRailRo = new ResizeObserver(schedule);
      } catch (_) {}
    }
  }
  histRailObserve(list, wrap, rail);
  return rail;
}

/* 观察「会影响竖条落点」的三件：消息列（自身尺寸）、**壳**（窗口 / 拖栏宽带来的空余变化）、
   竖条（宽度变化时 right 要跟着换）。只盯 list 与 rail 是不够的 —— 宽窗时消息列定宽 820，
   窗口变宽变窄它一动不动，回调永远不触发，rail.style.right 就停在旧像素值上：
   窗口一缩窄，竖条被推进消息列中部（用户报的「跳到会话内容中间」）。
   壳 / 竖条被换掉（DOM 搬家、节点内会话摘条）时把旧的退订、新的补上，始终盯当前这套。 */
function histRailObserve(list, wrap, rail) {
  const ro = list && list._histRailRo;
  if (!ro) return;
  const want = [list, wrap, rail].filter(Boolean);
  const prev = list._histRailRoEls || [];
  for (const el of prev) {
    if (want.indexOf(el) >= 0) continue;
    try {
      ro.unobserve(el);
    } catch (_) {}
  }
  for (const el of want) {
    if (prev.indexOf(el) >= 0) continue;
    try {
      ro.observe(el);
    } catch (_) {}
  }
  list._histRailRoEls = want;
}

/* 窗口 resize 兜底：全页只挂一个监听，清单里的列表各自排一次（断开的就地摘掉）。 */
const histRailWinLists = new Set();
let histRailWinBound = false;
function histRailWatchWindow(list) {
  if (!list) return;
  histRailWinLists.add(list);
  if (histRailWinBound) return;
  histRailWinBound = true;
  window.addEventListener("resize", () => {
    for (const el of [...histRailWinLists]) {
      if (!el || !el.isConnected) {
        histRailWinLists.delete(el);
        continue;
      }
      if (typeof el._histRailSchedule === "function") el._histRailSchedule();
    }
  });
}

function updateHistRail(list) {
  const rail = ensureHistRail(list);
  if (!rail) return;
  const marks = histAssignRounds(histCollectRows(list));
  list._histRailMarks = marks;
  if (!marks.length) {
    rail.innerHTML = "";
    list._histRailSig = "";
    return;
  }
  const sig = histRailSignature(marks);
  if (list._histRailSig !== sig) {
    list._histRailSig = sig;
    rebuildHistRail(list, rail, marks);
  } else {
    positionHistRailMarks(list, rail, marks);
  }
}

/* ── 一轮折叠时保留最后的总结回应（本次需求 · 拷问共识）─────────────────────────
   用户口径：一轮完成折叠时不要把整条消息都折进去 —— **该轮最后一段正文（最终答复）
   全文保留**，把它的「过程」（思考 / 工具 / 上下文注入 / 更早的中间说明）折成一行可点的
   摘要条（.hist-proc-bar），摘要条排在最终答复**上方**（过程原位）。
   落点：对话 / 助手栏 / 节点内联对话三处共用 applyHistoryCollapse（renderer/app.js 的
   节点会话也走它），判据一份、三处同形。
   轮的边界 = **一条用户消息 + 它后面连续的 AI 行**（一次发送 = 一轮）；
   该轮**最后一条 AI 行**就是「结论那一行」（见 histRoundTailSet 上的说明）。
   其余照旧：同一轮里更早的 AI 回复仍按老口径裁 2 行；**没有过程可折的行整条全显**
   （不再裁 2 行）；末行 / live 行前一行 / 用户行 / 记过展开的行走老口径直接跳过。
   回归口径见 test/smoke-hist-fold.js。 */

/* 这一段消息的「过程」账（步数 / 工具调用次数 / 思考字数 / 用时）：
   数从消息自己的段与工具记录里现算（只在渲染层，**不进存档、不进模型上下文**）；
   拿不到的项就是 0，摘要条上不出现（宁可少写一项，也不给假数）。
   为什么算在建行时：applyHistoryCollapse 只拿得到 DOM，账在 dshMsgBlock 建行时写进
   row.dataset（procSteps / procTools / procThink / procMs）。 */
function histProcStatsOf(m) {
  const segs = Array.isArray(m && m.segments) ? m.segments : [];
  const tools = Array.isArray(m && m.tools) ? m.tools : [];
  const steps = new Set();
  const ats = [];
  let toolN = 0;
  let think = 0;
  const noteStep = (v) => {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) steps.add(n);
  };
  const noteAt = (v) => {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) ats.push(n);
  };
  for (const s of segs) {
    if (!s) continue;
    noteStep(s.step);
    noteAt(s.at);
    if (s.k === "tool") toolN += 1;
    else if (s.k === "think") think += String(s.text || "").length;
  }
  for (const t of tools) {
    if (!t) continue;
    noteStep(t.step);
    noteAt(t.at);
    noteAt(t.doneAt);
  }
  /* 段里一个工具段都没有（老存档 / 退回整条渲染的消息）→ 退回工具记录条数 */
  if (!toolN) toolN = tools.length;
  if (!think && m && m.reasoning) think = String(m.reasoning || "").length;
  /* 用时 = 该轮首段时刻 → 消息落定时刻（消息没有更晚的时刻时才用末段时刻）；
     只有一个时刻（或一个都没有）就不编用时。 */
  let ms = 0;
  if (ats.length) {
    const lo = Math.min.apply(null, ats);
    let hi = Math.max.apply(null, ats);
    const mAt = Number(m && m.at);
    if (Number.isFinite(mAt) && mAt > hi) hi = mAt;
    if (hi > lo) ms = hi - lo;
  }
  return { steps: steps.size, tools: toolN, think: think, ms: ms };
}
/* 用时读法：<1 分钟给秒（小于 10s 带一位小数），再长给「Xm Ys」 */
function histProcDurText(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return "";
  const s = n / 1000;
  if (s < 10) return s.toFixed(1) + "s";
  if (s < 60) return Math.round(s) + "s";
  const m = Math.floor(s / 60);
  const r = Math.round(s - m * 60);
  return m + "m" + (r > 0 ? r + "s" : "");
}
/* 摘要条文案：前缀「过程」+ 拿得到的项（都拿不到就只留「过程」） */
function histProcLabelOf(row) {
  const ds = (row && row.dataset) || {};
  const steps = Number(ds.procSteps) || 0;
  const tools = Number(ds.procTools) || 0;
  const think = Number(ds.procThink) || 0;
  const dur = histProcDurText(Number(ds.procMs) || 0);
  const parts = [];
  if (steps > 0) parts.push(I18n.t("{n} 步", { n: steps }));
  if (tools > 0) parts.push(I18n.t("{n} 次工具调用", { n: tools }));
  if (think > 0) parts.push(I18n.t("思考 {n} 字", { n: think }));
  if (dur) parts.push(I18n.t("用时 {n}", { n: dur }));
  parts.unshift(I18n.t("过程"));
  return parts.join(" · ");
}
/* 「过程 ⇄ 最终答复」的切分（只在 DOM 上做，两种形状）：
   ① 分段消息（.dsh-msg-body.dsh-msg-segs）：正文段 = .dsh-seg-say；**最后一个正文段 =
      该轮最终答复**，它前面的所有子块（思考 / 工具 / 上下文注入 / 更早的中间说明）= 过程。
   ② 老渲染（无分段）：正文整块（.md）就是最终答复，过程挂在行级 —— 思考摘要条 / 工具 chips。
   没有过程（找不到切点 / 切点前面什么都没有）→ 返回空数组：这一行不折，整条全显。 */
function histProcSplitOf(row, body) {
  if (!row || !body) return [];
  const kids = Array.from(body.children || []);
  if (body.classList && body.classList.contains("dsh-msg-segs")) {
    let last = null;
    for (const c of kids) {
      if (c && c.classList && c.classList.contains("dsh-seg-say")) last = c;
    }
    if (!last) return [];
    const proc = [];
    for (const c of kids) {
      if (c === last) break;
      /* 插话项不折进「过程」里（本次需求 · 用户口径「插话应当插入会话中」）：
         它本身就是用户说的话，折进过程就等于看不见了 —— 留在时间线上的原位 */
      if (c && c.classList && c.classList.contains("dsh-seg-steer")) continue;
      proc.push(c);
    }
    return proc;
  }
  const out = [];
  for (const c of Array.from(row.children || [])) {
    if (!c || c === body || !c.classList) continue;
    if (c.classList.contains("dsh-tools") || c.classList.contains("dsh-seg-think-wrap"))
      out.push(c);
  }
  return out;
}
/* 过程复原（DOM 面）：摘掉折叠类、收起摘要条、清掉过程块上的标记。
   折叠一律发生在**刚重建的 DOM** 上，所以复位只为了让「同一个列表被折叠两遍」不叠出
   两条摘要条（幂等）；展开记忆不在这里碰。 */
function histProcUnfold(row) {
  if (!row) return;
  row.classList.remove("hist-proc-folded");
  const bar = row.querySelector ? row.querySelector(".hist-proc-bar") : null;
  if (bar && bar.remove) bar.remove();
  const marks = row.querySelectorAll ? row.querySelectorAll(".hist-proc") : [];
  for (const el of Array.from(marks)) el.classList.remove("hist-proc");
}
/* 摘要条本体：一行可点的按钮，插在 .dsh-msg-body **之前**（过程被隐藏后它就落在
   最终答复正上方）；点它 = 展开过程（单向，不提供再收起 —— 与既有折叠口径一致：
   点开就摊平，避免打断选中 / 复制）。 */
function histProcBarEl(row) {
  const bar = document.createElement("button");
  bar.type = "button";
  bar.className = "hist-proc-bar";
  bar.title = I18n.t("点击展开过程");
  const chev = document.createElement("span");
  chev.className = "hist-proc-chev";
  chev.textContent = "▸";
  bar.appendChild(chev);
  const txt = document.createElement("span");
  txt.className = "hist-proc-txt";
  txt.textContent = histProcLabelOf(row);
  bar.appendChild(txt);
  /* 会话里的按钮一律自己吃掉这一次点击（节点内联会话里的点击否则会去选节点，
     与 dshThinkRowEl 同一口径）。 */
  bar.addEventListener("mousedown", (ev) => {
    if (ev && ev.stopPropagation) ev.stopPropagation();
  });
  bar.addEventListener("click", (ev) => {
    if (ev && ev.preventDefault) ev.preventDefault();
    if (ev && ev.stopPropagation) ev.stopPropagation();
    histProcExpandRow(row);
  });
  return bar;
}
/* 展开过程：记进既有的展开记忆（重绘后不再折回去）+ 复原 DOM + 刷一次右侧轮次轨。
   最终答复本来就在外面，全程不动。 */
function histProcExpandRow(row) {
  if (!row) return;
  const key = row.dataset ? row.dataset.histKey || "" : "";
  S.histExpanded = S.histExpanded || {};
  if (key) S.histExpanded[key] = true;
  histProcUnfold(row);
  if (row.parentNode && typeof updateHistRail === "function") updateHistRail(row.parentNode);
}
/* 每轮的「结论那一行」：一轮 = **一条用户消息 + 它后面连续的 AI 行**（用户口径「一轮」=
   一次发送，与轨迹视图文档里的轮号口径一致），取这一轮里**最后一条 AI 行**。
   列表开头那一串没有用户消息的 AI 行（「显示更早内容」把窗口起点裁在轮中间时）算作一轮，
   同样取其中最后一条。
   ⚠ 别改用 histAssignRounds 的 marks：它给一条用户消息后面**第 2 条起**的 AI 行各自
   再进一轮号（右侧轮次轨的编号口径），那样一轮里更早的回复也会被当成「结论那一行」，
   与用户口径「一轮多条 AI 消息时只有最后一条的最终答复全显」不符。 */
function histRoundTailSet(rows) {
  const tail = new Set();
  let lastAi = null;
  const flush = () => {
    if (lastAi) tail.add(lastAi);
    lastAi = null;
  };
  for (const el of rows || []) {
    if (!el || !el.classList) continue;
    if (el.classList.contains("dsh-user")) {
      flush();
      continue;
    }
    lastAi = el;
  }
  flush();
  return tail;
}

function applyHistoryCollapse(list) {
  if (!list) return;
  const rows = histCollectRows(list);
  const lastRow = rows[rows.length - 1];
  /* 最后一行是「AI · 运行中」live 行时，它前面一行通常是用户刚发的新消息：
     不能让 live 行占着末位就把新消息折叠成 2 行小条（看起来像消息没出现/没放好） */
  const liveLast = !!(
    lastRow &&
    lastRow.classList.contains("dsh-ai") &&
    lastRow.querySelector(".dsh-role.live")
  );
  S.histExpanded = S.histExpanded || {};
  /* 结论那一行（见上方「一轮折叠时保留最后的总结回应」那一段） */
  const tailRows = histRoundTailSet(rows);
  rows.forEach((el, i) => {
    const body = el.querySelector(".dsh-msg-body");
    /* 先复位上一趟或许留下的过程折叠痕迹（幂等，不碰展开记忆） */
    histProcUnfold(el);
    el.classList.remove("hist-collapsed");
    if (body) body.style.maxHeight = "";
    const isLast = i === rows.length - 1;
    const isPrevOfLive = !isLast && liveLast && i === rows.length - 2;
    const key = el.dataset.histKey || "";
    /* 用户输入行一般不长、且是会话里最该一眼看全的内容：一律不折叠、始终全显 */
    const isUser = el.classList.contains("dsh-user");
    if (isLast || isPrevOfLive || isUser) {
      el.classList.remove("hist-expanded");
      el.removeAttribute("title");
      return;
    }
    if (key && S.histExpanded[key]) {
      /* 已展开的消息保持展开:折叠为单向(点击只展开),不再提示点击收起 */
      el.classList.add("hist-expanded");
      el.removeAttribute("title");
      return;
    }
    /* 结论那一行：过程收成一行摘要条，最终答复全文留在条下方；
       没有过程可折（只有一段答复 / 短消息 / 无分段结构的老存档）→ 整条全显、不裁。 */
    if (tailRows.has(el)) {
      const proc = body ? histProcSplitOf(el, body) : [];
      if (proc.length) {
        for (const p of proc) p.classList.add("hist-proc");
        el.classList.add("hist-proc-folded");
        el.insertBefore(histProcBarEl(el), body);
        el.removeAttribute("title");
        return;
      }
      el.classList.remove("hist-expanded");
      el.removeAttribute("title");
      return;
    }
    /* 同一轮里更早的 AI 回复：老口径照旧（超 2 行裁 2 行）；没有过程可折的行整条全显
       —— 裁它只会把这一轮的中间说明裁掉半截，且它本来也没有可折的过程。 */
    if (body && !histProcSplitOf(el, body).length) {
      el.classList.remove("hist-expanded");
      el.removeAttribute("title");
      return;
    }
    if (!body || !histBodyExceedsTwoLines(body)) {
      el.classList.remove("hist-expanded");
      el.removeAttribute("title");
      return;
    }
    /* 行高 / 内边距取上面那次判定量好的一份（同一次缓存，见 histBodyExceedsTwoLines）：
       原来这里还要再 getComputedStyle 一次 —— 同一行、同一份 CSS，两读一模一样。 */
    const lm = histBodyExceedsTwoLines._m;
    el.classList.add("hist-collapsed");
    el.classList.remove("hist-expanded");
    if (lm) body.style.maxHeight = lm.lh * 2 + lm.pad + "px";
    el.title = I18n.t("点击展开");
  });
  updateHistRail(list);
}

function scheduleHistoryCollapse(list, after) {
  if (!list) return;
  const run = () => {
    if (list.isConnected) applyHistoryCollapse(list);
    else requestAnimationFrame(run);
    if (typeof after === "function") after();
  };
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => {
      if (list.isConnected) run();
      else requestAnimationFrame(run);
    });
  } else {
    setTimeout(run, 0);
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("click", (ev) => {
    /* 折叠只发生在折叠态的行上(.hist-collapsed):点击后单向展开,
       已展开的行不再响应点击,避免再次点击收起打断复制/选中等操作 */
    const row = ev.target && ev.target.closest
      ? ev.target.closest(".dsh-msg.hist-collapsed")
      : null;
    if (!row) return;
    if (
      ev.target.closest(
        "a, button, summary, input, textarea, select, .dsh-think, .dsh-tools, .hist-rail",
      )
    )
      return;
    const key = row.dataset.histKey || "";
    const body = row.querySelector(".dsh-msg-body");
    S.histExpanded = S.histExpanded || {};
    row.classList.remove("hist-collapsed");
    row.classList.add("hist-expanded");
    if (body) body.style.maxHeight = "";
    if (key) S.histExpanded[key] = true;
    row.removeAttribute("title");
    updateHistRail(row.parentNode);
  });
}

function formatMsgTime(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return "";
  const d = new Date(n);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (x) => String(x).padStart(2, "0");
  const hm = pad(d.getHours()) + ":" + pad(d.getMinutes());
  const now = new Date();
  if (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  ) {
    return hm;
  }
  if (d.getFullYear() === now.getFullYear()) {
    return d.getMonth() + 1 + "/" + d.getDate() + " " + hm;
  }
  return d.getFullYear() + "/" + (d.getMonth() + 1) + "/" + d.getDate() + " " + hm;
}

/* 消息末尾时间：精确到秒（非今天自动带日期） */
function formatMsgTimeSec(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return "";
  const d = new Date(n);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (x) => String(x).padStart(2, "0");
  const hms =
    pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
  const now = new Date();
  if (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  )
    return hms;
  if (d.getFullYear() === now.getFullYear())
    return d.getMonth() + 1 + "/" + d.getDate() + " " + hms;
  return d.getFullYear() + "/" + (d.getMonth() + 1) + "/" + d.getDate() + " " + hms;
}

/* 完整时间戳（悬浮提示用）：2025/6/3 14:03:22 */
function formatMsgStamp(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return "";
  const d = new Date(n);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (x) => String(x).padStart(2, "0");
  return (
    d.getFullYear() +
    "/" +
    (d.getMonth() + 1) +
    "/" +
    d.getDate() +
    " " +
    pad(d.getHours()) +
    ":" +
    pad(d.getMinutes()) +
    ":" +
    pad(d.getSeconds())
  );
}

/* 相对时长：分 / 小时 / 天 / 周 / 月 / 年 */
function formatRelTime(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return "";
  const diff = Date.now() - n;
  if (diff < 60000) return I18n.t("刚刚");
  const min = Math.floor(diff / 60000);
  if (min < 60) return min + I18n.t(" 分钟前");
  const hr = Math.floor(min / 60);
  if (hr < 24) return hr + I18n.t(" 小时前");
  const day = Math.floor(hr / 24);
  if (day < 7) return day + I18n.t(" 天前");
  const wk = Math.floor(day / 7);
  if (wk < 5) return wk + I18n.t(" 周前");
  const mon = Math.floor(day / 30);
  if (mon < 12) return mon + I18n.t(" 个月前");
  return Math.floor(day / 365) + I18n.t(" 年前");
}

/* 会话最后对话时间：updatedAt / 所有消息 / outbox 取最大者（全量扫描：历史可能乱序、末尾几条可能缺 at） */
function sessionLastAt(s) {
  if (!s) return 0;
  let t = Number(s.updatedAt) || 0;
  const msgs = Array.isArray(s.messages) ? s.messages : [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    const at = Number(msgs[i] && (msgs[i].at || msgs[i].createdAt || msgs[i].ts)) || 0;
    if (at > t) t = at;
  }
  const ob = Array.isArray(s.outbox) ? s.outbox : [];
  for (let i = ob.length - 1; i >= 0; i--) {
    const at = Number(ob[i] && ob[i].at) || 0;
    if (at && at > t) t = at;
  }
  return t;
}

/* ── 会话视图时间线分段（seg）：消费 app-db.js 的 runTrace 轨迹段模型 ──
   网关事件由 dshRunTask 统一喂进 S.runTrace[runKey].items（think / say /
   tool / err，按 turn/step 与 say-end 切段）。会话视图的 live 行按段序渲染；
   轮次收尾转成 msg.segments（限长）随消息持久化，历史消息按段重绘。 */
const AGENT_SEG_TEXT_MAX = 8000; // 落盘单段上限（字）
/* ── 会话轮号（本次需求 · 用户已确认口径）───────────────────────────────
   第 N 轮 = 该会话里**用户第几次发送**（开发 / 细化绑定会话的「任务书」kick 同样算一轮）。
   同一次发送产生的思考 / 正文 / 工具 / 错误全部算这一轮 —— 网关内部的 turn 是「模型往返
   次数」，一次发送里调几次工具就会 +1，拿它当轮头编号会把正文与工具拆到不同轮里
   （正是「一个在第一轮、一个在全部」的成因），所以轮头只认这个号。
   两个来源**取较大者**，保证轮号单调、绝不与已落盘的轮号撞车（撞号 = 两轮并成一个轮头，
   那正是要修的病）：
     · 用户消息数：正常情况下它正好是「第几次发送」（开轮那条消息在 agentSessionSend 里先 push）；
     · 已存段快照里的最大轮号 + 1：会话只留最近 100 条消息，老轮次被裁掉后前者会「封顶」，
       只靠它会与仍留在列表里的旧轮号重号。
   拿不到号（非会话运行 / 老数据）回 null = 不编号，展示层回落「全部」，绝不推断。 */
function agentRoundOfRun(st) {
  const msgs = st && Array.isArray(st.messages) ? st.messages : [];
  let n = 0;
  let maxStored = 0;
  for (const m of msgs) {
    if (!m) continue;
    if (m.role === "user") {
      n++;
      continue;
    }
    const segs = Array.isArray(m.segments)
      ? m.segments
      : Array.isArray(m._segs)
        ? m._segs
        : null;
    if (!segs) continue;
    for (const s of segs) {
      const r = Number(s && s.round);
      if (Number.isFinite(r) && r > maxStored) maxStored = r;
    }
  }
  /* 没有任何已存轮号时只认「第几次发送」（空会话 → 0 → null = 不编号） */
  const round = maxStored > 0 ? Math.max(n, maxStored + 1) : n;
  return round > 0 ? round : null;
}
/* 本次运行轨迹上的轮号：live 的段自己不带 round（轮号挂在这一次运行的轨迹上，
   落盘时才写进段快照，见 app-db.js traceSegmentsOf）。 */
function agentTraceRound(runKey) {
  const k =
    typeof traceRunKey === "function" ? traceRunKey(runKey) : String(runKey);
  const tr = S.runTrace && S.runTrace[k];
  const n = tr && typeof traceNum === "function" ? traceNum(tr.round, 0) : 0;
  return n > 0 ? n : null;
}
function agentTraceItems(runKey) {
  const k =
    typeof traceRunKey === "function" ? traceRunKey(runKey) : String(runKey);
  const tr = S.runTrace && S.runTrace[k];
  return tr && Array.isArray(tr.items) && tr.items.length ? tr.items : null;
}
/* 仅「本会话正在进行的聊天运行」走分段渲染：runKey=agent:<id> 且该 run 还活着
   （节点绑定的 dev 运行走各自的 runKey，保持旧渲染，不与 app-db 的就地更新打架） */
function agentChatSegItems(st) {
  if (!st || !st.running) return null;
  const rk = "agent:" + st.id;
  if (!S._runCancels || !S._runCancels[rk]) return null;
  return agentTraceItems(rk);
}
/* ── 逐项时刻（本次需求 · 用户口径「时间应当在每一项，而不是总项」）───────────
   会话里**每一项**（思考 / 正文 / 上下文注入 / 工具调用）左侧挂一条**恒显**的时刻，
   精确到秒；工具项再带上这次调用的耗时（HH:MM:SS · 1.2s）。
   注意（用户口径）：会话主体**不画竖线 / 时间轴** —— 竖线 + 节点圆点那一套是「轨迹」
   视图的视觉（renderer/app-trajectory.js），这里只给每一项一枚左侧时刻。
   时刻的来源只有两处**真实**记录（不插值、不编时刻）：
     · 工具项：工具记录自带 at / doneAt（网关给的发起与结果回来时刻，见下方 tool 事件分支）；
     · 其余段：段自己的 at —— app-db.js 的 tracePush 在事件**到达**那一刻记下，
       并随段快照落盘（app-db.js traceSegmentsOf / app-assist.js agentSegsForDisk）。
       老存档没有这个字段 → 回落显示所属消息时刻并在前面标「≈」、tooltip 里说明
       （绝不拿段序 / 轮号推算时刻）。
    **时刻栏宿主必须自己不上色**（这条别破）：青轨是 border-left、青底是 background，
    两者都以元素自己的左边框为起点 —— 宿主兼皮肤时，颜色就从时刻栏**左边**起画、把时刻
    一起裹进去（用户口径：「颜色和左侧竖条被错误地拉伸到了时间的左边，应当与思考一致」）。
    所以带皮肤的段一律**两层**：外层 .dsh-seg-*-wrap 只当时刻栏宿主（透明），
    内层才是皮肤盒（思考 = button.dsh-think-row（本次需求：一行可点开弹窗）、
    工具 = div.dsh-seg-tool）。
    回归口径：test/smoke-session-markers.js [6]。
   落法：时刻栏是该项元素的**第一只子节点**（.dsh-seg-time），CSS 按 .dsh-seg-has-time
   给这一项留出左侧一条定宽栏（--dsh-seg-time-w），因此正文一个字都不会被压住。
   曾经还有一层「消息级时刻」（.dsh-msg-side，挂在整条消息左侧）：本次需求按用户口径
   「移除会话中轮次的时间（最左侧的时间，因为占用了会话空间）」已整体移除，
   会话里**只剩逐项时刻这一层** —— 用户消息没有时刻，AI 消息里每一项各有一枚。 */
function dshSegDurText(at, doneAt) {
  const a = Number(at) || 0;
  const b = Number(doneAt) || 0;
  if (!a || !b || b <= a) return "";
  const ms = b - a;
  return ms < 1000 ? ms + "ms" : (ms / 1000).toFixed(1) + "s";
}
/* ── 每步 token 那一行（本次需求 · 用户口径「在左侧时间下方写明 token 出入」）──────────
   行内只有 `↑计费输入 ↓输出`（拷问共识：精简口径 ——「（新增 N）」与「N 次调用」不进行内），
   数字格式与轨迹同源（dshTokShort）；完整明细（缓存读 / 缓存写 / 输出 / 推理 / 步内调用
   次数 / 服务商 · 模型）走 tooltip，一行小字不塞第二组数字。
   形态：它是时刻栏（.dsh-seg-time）**内部的第二个块级子节点** —— 时刻栏本身是绝对定位
   （不进文档流），所以正文宽度 / 缩进 / 行序一个像素都不动；带 token 的项由 CSS
   （.dsh-seg-has-tok 的最小高度兜底）保证这一行绝不压到下一项。 */
function dshSegTokTitle(tok) {
  if (!tok) return "";
  const short = typeof dshTokShort === "function" ? dshTokShort : (n) => String(Number(n) || 0);
  const parts = [I18n.t("这一步的 token")];
  parts.push(
    I18n.t("计费输入") +
      " " +
      short(tok.in) +
      "（" +
      I18n.t("缓存读") +
      " " +
      short(tok.cacheRead) +
      " · " +
      I18n.t("缓存写入") +
      " " +
      short(tok.cacheWrite) +
      "）",
  );
  parts.push(I18n.t("输出") + " " + short(tok.out));
  const rsn = Number(tok.reasoning) || 0;
  if (rsn > 0) parts.push(I18n.t("推理") + " " + short(rsn));
  const calls = Math.max(1, Number(tok.calls) || 1);
  if (calls > 1) parts.push(I18n.t("本步 {n} 次调用", { n: calls }));
  const who = [String(tok.provider || ""), String(tok.model || "")].filter(Boolean).join(" · ");
  if (who) parts.push(who);
  return parts.join(" · ");
}
function dshSegTokEl(tok) {
  if (!tok) return null;
  const a = Number(tok.in) || 0;
  const b = Number(tok.out) || 0;
  /* 两个数都是 0（这一步确实没记到 token）= 什么都不写：不拿 0 冒充「这一步没花钱」。 */
  if (!a && !b) return null;
  const short = typeof dshTokShort === "function" ? dshTokShort : (n) => String(Number(n) || 0);
  const el = document.createElement("span");
  el.className = "dsh-seg-tok";
  el.title = dshSegTokTitle(tok);
  const up = document.createElement("span");
  /* 输入蓝 / 输出绿：与轨迹行内、Token 报告**同一套类名**（css/dsh-tokens.css 的
     .dsh-tok-in / .dsh-tok-out，色值只在那边一处定义）。 */
  up.className = "dsh-tok-in";
  up.textContent = "↑" + short(a);
  const dn = document.createElement("span");
  dn.className = "dsh-tok-out";
  dn.textContent = "↓" + short(b);
  el.appendChild(up);
  el.appendChild(dn);
  return el;
}
/* 一项的时刻栏元素：own = 这一项自己的真实时刻（优先），msgAt = 所属消息时刻（回落）；
   tok = 这一项的每步 token（只有该步最后一段才有，见 dshStepTokAt），null = 不写 token 行。 */
function dshSegTimeEl(own, doneAt, msgAt, tok) {
  const at = Number(own) || 0;
  const msg = Number(msgAt) || 0;
  const use = at || msg;
  if (!use) return null;
  const txt = formatMsgTimeSec(use);
  if (!txt) return null;
  const dur = at ? dshSegDurText(at, doneAt) : "";
  const el = document.createElement("span");
  el.className = "dsh-seg-time" + (at ? "" : " is-approx");
  /* 回落时刻**不加「≈」字符**：多一个字符就把最长形态（「M/D HH:MM:SS」）挤出栏宽、
     时刻被折成两行（真浏览器量到「≈10/1」+「09:12:31」）。「这不是这一项自己的时刻」
     由 CSS 的点线下划线 + 更淡，以及下面 title 里那句写明。 */
  el.textContent = txt + (dur ? " · " + dur : "");
  const tk = dshSegTokEl(tok);
  const tkTitle = tk ? dshSegTokTitle(tok) : "";
  el.title =
    (at
      ? I18n.t("这一项自己的时刻（精确到秒）") +
        " · " +
        formatMsgStamp(at) +
        (dur ? I18n.t("，耗时 ") + dur : "")
      : I18n.t("这一项自己没有独立时刻（老存档的段）：显示的是所属消息的时刻") +
        " · " +
        formatMsgStamp(use)) + (tkTitle ? " · " + tkTitle : "");
  /* token 行是时刻栏内部的第二行（块级子节点）：它跟着时刻栏一起绝对定位，
     不参与正文排版；CSS 给带 token 的项一个最小高度兜底。 */
  if (tk) el.appendChild(tk);
  return el;
}
/* 把时刻栏挂到某一项的最前面（拿不到任何真实时刻就不挂空栏）。
   挂了 token 行时另在宿主上落 .dsh-seg-has-tok（CSS 按它给最小高度，见 css/dsh.css）。 */
function dshSegTimeAttach(host, own, doneAt, msgAt, tok) {
  if (!host || !host.classList) return host;
  const t = dshSegTimeEl(own, doneAt, msgAt, tok);
  if (!t) return host;
  host.classList.add("dsh-seg-has-time");
  if (t.querySelector && t.querySelector(".dsh-seg-tok")) host.classList.add("dsh-seg-has-tok");
  host.insertBefore(t, host.firstChild);
  return host;
}
/* ── 流式正文的写入口径（本次需求 · 渲染进程原生崩溃）──────────────────────────
   现场：1.5.5 打包版 `render-process-gone / crashed / exitCode -36861`
   （logs/crash-reports/MTNode-crash-20261019-122304.txt）；崩溃前 3 秒 dsh 网关正为
   3 条并行 turn 合成增量帧，单步 frames 达 9359 / 10050 / 5985。
   原写法是**每一帧把整段正文重新赋一次 textContent**：万字级正文 × 每秒 30 帧 =
   每秒重写几 MB 字符串，并让同一个超大文本节点反复重排；多条会话并行时叠加成原生层
   崩溃（报告里没有 JS 栈，只能按时间相关性处置）。这里改两条：
     ① 追加写：这一帧是上一帧的续写 → 只 appendData 增量（代价 O(增量)），不重写全文；
     ② 长文降级：按单段长度分档降帧（见下方 DSH_STREAM_TIERS，超过 DSH_STREAM_PLAIN_MAX
        才挂那行小字提示），定稿（say-end）时照旧整段 renderMarkdown 一次。 */
const DSH_STREAM_PLAIN_MAX = 64 * 1024;
/* 兜底档位常量：分档表 DSH_STREAM_TIERS 的最慢一档就是它，留个名字给测试与阅读对照 */
const DSH_STREAM_SLOW_GAP_MS = 250;

/* 元素里那个「正文文本节点」：走慢路径 textContent 写过之后，它就是元素的第一只文本子节点 */
function dshStreamTextNode(el, create) {
  if (!el) return null;
  for (let n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 3) return n;
  if (!create) return null;
  const node = document.createTextNode("");
  const time = el.querySelector ? el.querySelector(".dsh-seg-time") : null;
  if (time && time.parentNode === el) el.insertBefore(node, time.nextSibling);
  else el.insertBefore(node, el.firstChild);
  return node;
}

/* 长文提示：只在降级期间挂着，定稿整段重建后自然消失 */
function dshStreamHintSet(el, on) {
  if (!el) return;
  const cur = el.querySelector ? el.querySelector(".dsh-stream-hint") : null;
  if (!on) {
    if (cur && cur.parentNode) cur.parentNode.removeChild(cur);
    return;
  }
  if (cur) return;
  const hint = document.createElement("span");
  hint.className = "dsh-stream-hint";
  hint.textContent = I18n.t("（长回复：正文以纯文本预览，结束后自动排版）");
  el.appendChild(hint);
}

/* 流式正文的就地更新（#agent-stream 那一支）：段上挂着逐项时刻栏时，整块
   `textContent = 文本` 会把时刻栏一起冲掉 —— 先摘下来、写完再挂回最前，
   「逐 token 就地更新」与「每一项左侧有时间」两条同时成立。
   本次需求：续写帧只 appendData 增量；整段重写只留给「换段 / 内容被改写 / 首次写」。 */
function dshSegSetStreamText(el, txt) {
  if (!el) return;
  const full = String(txt == null ? "" : txt);
  const node = dshStreamTextNode(el, false);
  const prev = node ? node.length : 0;
  if (node && prev > 0 && full.length > prev) {
    /* 快路径校验只比「已写内容的末尾 16 字」（O(1)）：对不上说明换了一段，走慢路径 */
    const tail = 16;
    const from = Math.max(0, prev - tail);
    if (node.data.slice(from) === full.slice(from, prev)) {
      node.appendData(full.slice(prev));
      return;
    }
  }
  const keep = el.querySelector ? el.querySelector(".dsh-seg-time") : null;
  /* 提示条是子节点，整段重写会把它一起冲掉 —— 先留个引用，写完挂回末尾 */
  const hint = el.querySelector ? el.querySelector(".dsh-stream-hint") : null;
  el.textContent = full;
  if (keep) el.insertBefore(keep, el.firstChild);
  if (hint) el.appendChild(hint);
}

/* 段数取舍：think / say / err / tool 一律不裁 —— 只夹单段字数（见 agentSegsForDisk）。
   为什么连工具段也不裁（旧口径 = 最多留最近 40 条工具段，其余由「尾部兜底 chips」补）：
     · think：需求「一轮结束后不要自动隐藏或删除思考」——思考段被顶掉就等于思考从会话里消失；
     · say：它们是本条消息的正文。say 段一丢，按段重建出来的正文就不再等于 m.content，
       dshMsgSegsViewable 判「不能按段渲染」，整条消息整块退回旧渲染（长任务常有上百个
       think 段，旧口径一超 40 段就先「只留 think」，say 全被甩掉 → 必然踩中）；
     · tool：工具明细虽完整存在 m.tools 里，但段一裁，那颗 chip 就再也配不到自己的时间线
       位置，只能作为兜底 chips 挂在消息**尾部** —— 于是长任务（工具 >40 次）的最终回复
       下方压着一堆旧工具调用，用户看到的就是「AI 最终回复未在最底部」。而且被裁的段照样
       要建一颗 chip 出来，裁段并没有省下任何渲染，只把顺序搞乱了 —— 一律保留。 */
/* 收尾 / 落盘共用：只夹单段字数（think 整段不裁 —— 需求「一轮结束后不要自动隐藏或删除
   思考」）；过长的 say / err 单段截到 AGENT_SEG_TEXT_MAX 加省略号（此时正文拼接不再等于
   content，历史渲染自动退回旧版，不丢字）。 */
function agentSegsForDisk(segList) {
  if (!Array.isArray(segList) || !segList.length) return null;
  const out = [];
  for (const s of segList) {
    if (!s || !s.k) continue;
    let text = String(s.text || "");
    if (s.k === "tool") text = "";
    if (s.k !== "think" && text.length > AGENT_SEG_TEXT_MAX)
      text = text.slice(0, AGENT_SEG_TEXT_MAX) + "…";
    const o = { k: s.k, text, step: s.step != null ? s.step : null };
    if (s.callId) o.callId = s.callId;
    /* 会话轮号（本次需求）：随段一起落盘 —— 历史轨迹/检查器要按「第 N 轮」分组，
       在这一层丢掉它就等于新会话的历史也退回「全部」（老存档没这个字段 → 不写）。 */
    if (s.round != null) o.round = s.round;
    /* 段自己的起始时刻（本次需求「时间应当在每一项」）：与轮号同理，这一层丢掉它，
       刷新后每项左侧就没有自己的时刻了（老存档没这个字段 → 不写）。 */
    if (Number(s.at) > 0) o.at = Number(s.at);
    /* 自动压缩段（任务 3/8）：把统计 / 摘要元数据原样带进存档 —— 这一层丢掉，
       重启后那一行就只剩「压缩过」四个字，条数与 token 全没了。 */
    if (s.k === "compact") {
      o.phase = String(s.phase || "start");
      if (Number(s.shadowedCount) > 0) o.shadowedCount = Number(s.shadowedCount);
      if (Number(s.shadowedTokenCount) > 0)
        o.shadowedTokenCount = Number(s.shadowedTokenCount);
      if (s.provider) o.provider = String(s.provider);
      if (s.model) o.model = String(s.model);
      if (s.usage && typeof s.usage === "object") o.usage = s.usage;
      if (Array.isArray(s.tools) && s.tools.length) o.tools = s.tools;
      if (Number(s.doneAt) > 0) o.doneAt = Number(s.doneAt);
    }
    out.push(o);
  }
  return out.length ? out : null;
}
/* 历史消息能否按时间线分段渲染：段里重建出的正文（say + ⚠err 尾部）必须与
   content 对得上（逐字一致；只差段间空白也算），否则退回旧渲染，保证不丢字。
   例外的两种「没有正文可丢」的形态（只思考 / 调工具、正文只有占位文案）按段渲染 ——
   旧口径在这两种形态下一律退回「一整块思考」，重启后整轮思考就塌成一坨。
   m._segNoBody（app-db.js attachTraceSegments 打的标）= 段里还留着思考，但 say 段
   拼不回 content（被单段上限截过）→ 正文必须走 m.content，段只用来还原时间线。 */
function dshMsgSegsViewable(m) {
  if (!m || m.role !== "assistant") return false;
  const segs = m.segments;
  if (!Array.isArray(segs) || !segs.length) return false;
  if (m._segNoBody) return false;
  const content = String(m.content || "");
  const says = [];
  const errs = [];
  for (const s of segs) {
    if (!s) continue;
    const t = String(s.text || "");
    if (s.k === "say" && t.trim()) says.push(t);
    else if (s.k === "err" && t.trim()) errs.push(t);
  }
  /* 一段正文都没有（这一轮只在思考 / 调工具，还没成文）时也按段渲染：
     content 为空 = 没有正文可丢，时间线（思考 + 工具）才是这条消息的全部内容。
     旧口径在这里直接判「不能按段渲染」—— 重启回来的「只思考没成文」的那一轮
     整条退成一条消息 + 一整块思考，用户看到的就是所有思考叠在一起。
     正文只是「无输出」那句占位文案时同理：占位行不是内容，别为它把思考压成一坨。 */
  if (!says.length && !errs.length) {
    if (!content) return true;
    const isPh = (k) => {
      try {
        return content === I18n.t(k);
      } catch (_) {
        return false;
      }
    };
    return isPh("（无输出）") || isPh("（已完成，无文本输出）") || isPh("（已终止）");
  }
  const body = says.join("\n\n");
  const eTxt = errs.map((s) => "⚠ " + s).join("\n\n");
  const rebuilt = body && eTxt ? body + "\n\n" + eTxt : body || eTxt;
  if (content === rebuilt) return true;
  /* 只差空白（段与段之间的分隔符）也认：中途重启落盘的快照正文旧口径用 "" 直连各 say 段，
     一个字都没丢，只是少了空行 —— 这种消息若判成「不能按段渲染」，重启后同样塌成一整块
     思考。忽略空白后逐字比仍能挡住真正丢了字的存档（段被限长截断时会带省略号）。 */
  const squash = (s) => String(s || "").replace(/\s+/g, "");
  return !!content.trim() && squash(content) === squash(rebuilt);
}
/* ── 过程行展示档位（对齐上游 ChatPresentationPolicy）──────────────────────
   上游把「过程行怎么显示」收成四个用户档位（settings.transcript.* =
   简洁 / 标准 / 详细 / 完全展开），派生两个策略位：
     showThink          思考画不画（简洁档不画；思考仍随消息存档）
     expandProcess      完全展开：工具卡也默认摊开
   **本次需求删掉了第三位 expandThink**（原来是「详细 / 完全展开：思考块落地即展开」）：
   会话里的思考一律收成一行摘要条、点开在弹窗里读（见 dshThinkRowEl），
   没有「展开 / 收起」这回事了 —— 档位再管「落地即展开」就是管一个不存在的东西。
   档位本身保留（简洁 / 标准 / 详细 / 完全展开），差异只剩 showThink 与 expandProcess。
   **不再有「已完成轮次的过程行折成一行」这一位**（历史需求 · 用户口径
   「不应当进行任何收纳：工具调用被折进折叠条就与它在时间线上的位置分离了」）：
   工具 / 上下文注入行一律按发生顺序内联渲染，档位只在上面两位上分档。
   本仓落点：设置 · 智能能力给**新会话的全局默认档**；输入区「模式」菜单那一枚 =
   会话级开关「显示思考」（点开 = 会话里出现思考条目，关闭 = 整条不显示；
   见 agentModeEntryOf("think") 与 agentThinkShown）。
   取值口径：会话上有布尔 st.showThink 就用它，否则用全局档位派生的 showThink；
   全局档位非法 / 缺失 → "standard"（上游默认档）。 */
const DSH_TRANSCRIPT_VIEWS = ["compact", "standard", "detailed", "verbose"];
/* 四档的默认档（上游 ChatPresentationPolicy 的 standard）：**唯一真源**，
   app-settings.js 也引用它 —— 别在别处再写一份 "standard" 字面量（冒烟钉着）。 */
const DSH_TRANSCRIPT_DEFAULT = "standard";
function dshTranscriptViewNorm(v) {
  const s = String(v || "").trim();
  return DSH_TRANSCRIPT_VIEWS.indexOf(s) >= 0 ? s : "";
}
function dshTranscriptViewGlobal() {
  try {
    return dshTranscriptViewNorm(S.config && S.config.dsh && S.config.dsh.transcriptView) || DSH_TRANSCRIPT_DEFAULT;
  } catch (_) {
    return "standard";
  }
}
/* 旧存档口径（会话上曾覆盖过档位）：迁移由 app-boot 做（档位 → 布尔开关），
   这里保留读取只是为了老对象（未迁移的会话对象）仍能算出同一条全局默认。 */
function dshTranscriptViewFor(st) {
  return dshTranscriptViewNorm(st && st.transcriptView) || dshTranscriptViewGlobal();
}
function dshTranscriptViewOfSessionId(nodeId) {
  const id = String(nodeId || "");
  if (!id) return dshTranscriptViewGlobal();
  try {
    const list = S.agentSessions;
    const st = Array.isArray(list) ? list.find((s) => s && s.id === id) : null;
    if (st) return dshTranscriptViewFor(st);
  } catch (_) {}
  return dshTranscriptViewGlobal();
}
function dshPolicyOfView(view) {
  const v = dshTranscriptViewNorm(view) || DSH_TRANSCRIPT_DEFAULT;
  return {
    view: v,
    /* 思考：简洁档整块不渲染（数据仍随消息存档），其余档给一行可点开的摘要条 */
    showThink: v !== "compact",
    /* 完全展开：工具卡也默认摊开 */
    expandProcess: v === "verbose",
  };
}
function dshPresentationPolicy() {
  return dshPolicyOfView(dshTranscriptViewGlobal());
}
/* 全局默认档派生出的「思考画不画」（简洁档 = false）—— 会话级开关没定过时用它 */
function dshThinkShownGlobal() {
  return dshPolicyOfView(dshTranscriptViewGlobal()).showThink;
}
/* 档位显示名（词条与设置 · 智能能力里那一行同一份，中英成对见 i18n.js） */
function dshTranscriptViewLabel(view) {
  switch (dshTranscriptViewNorm(view) || DSH_TRANSCRIPT_DEFAULT) {
    case "compact":
      return I18n.t("简洁");
    case "detailed":
      return I18n.t("详细");
    case "verbose":
      return I18n.t("完全展开");
    default:
      return I18n.t("标准");
  }
}

/* ── 「显示思考」判据（本次需求：会话里一枚开关，点开显示 / 关闭整条不显示）──
   会话级三态 st.showThink：
     true  = 显示（思考段照它有折叠条，仍可逐条点开）
     false = **整条不显示**（不是折叠：思考段根本不建 DOM，见 dshHistSegEl /
             agentLiveSegsEl 的 showThink===false 早退）
     未设置（null / undefined）= 跟随全局默认档（设置 · 智能能力 的 transcriptView）
   关掉只关显示：思考内容照旧随消息存档（msg.reasoning / msg.segments，
   见 agentRoundMsgTail）—— 随时打开就能看回来，绝不删数据。
   判据按「这条消息属于哪条会话」取（nodeId = 会话 id）：团队 / 节点会话 / 长任务 /
   助手栏那些视图拿到的不是会话 id（或不是这条会话），一律按全局默认档 ——
   开关只作用于会话视图本身。 */
function agentThinkOverrideOf(st) {
  return st && typeof st.showThink === "boolean" ? st.showThink : null;
}
function dshThinkShownFor(nodeId) {
  const id = String(nodeId || "");
  if (id) {
    /* 直接读会话表本体（S.agentSessions）：整表重绘里每条消息都问一次，
       走 agentSessions()（逐会话水合）太贵，冒烟钉着这一条。 */
    try {
      const list = S.agentSessions;
      const st = Array.isArray(list) ? list.find((s) => s && s.id === id) : null;
      const o = agentThinkOverrideOf(st);
      if (o !== null) return o;
    } catch (_) {}
  }
  return dshThinkShownGlobal();
}
/* 会话对象口径的同一条判据（live 渲染手里就是这条会话，不必再按 id 回查） */
function agentThinkShown(st) {
  const o = agentThinkOverrideOf(st);
  return o === null ? dshThinkShownGlobal() : o;
}

/* 一轮收尾：把运行中「已展开」的思考块状态带到刚落盘的历史消息上。
   live 段的展开键是 segthink:<会话 id>:<轨迹段序>，历史是 segthink:<会话 id>:<消息序>:<段序>，
   两者不同 —— 不搬一次，用户正展开的思考会在重绘后自动缩回（看起来像被藏起来）。
   think 段不丢不裁（见 agentSegsForDisk），第 k 个 think 段一一对应。 */
function agentCarryThinkOpenState(st, msg, runKey) {
  if (!st || !msg || !Array.isArray(msg.segments) || !S.openDshTools) return;
  const tr = S.runTrace && S.runTrace[traceRunKey(runKey)];
  const items = tr && Array.isArray(tr.items) ? tr.items : null;
  if (!items || !items.length) return;
  const openFlags = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it || it.k !== "think") continue;
    openFlags.push(!!S.openDshTools["segthink:" + (st.id || "") + ":" + i]);
  }
  if (!openFlags.some(Boolean)) return;
  const msgIdx = (st.messages || []).length - 1;
  let k = 0;
  msg.segments.forEach((seg, n) => {
    if (!seg || seg.k !== "think") return;
    if (openFlags[k++])
      S.openDshTools["segthink:" + (st.id || "agent") + ":" + msgIdx + ":" + n] = true;
  });
}

/* ── 每步 usage 明细（本次需求 · 修「轨迹里每步 token 出和入会丢失」）──────────────
   病根：usage 帧只带 provider/model/at（dsh/gateway/gateway.mjs 的 accountUsage 不发
   turn/step），轨迹侧只能拿「段时刻」跟 usage 时刻比大小猜归步 —— 猜不准的那几步就
   永远显示「未记到」，或者被上一步吞掉（错位一步）。
   修法：**采集点自己带上归步键**（本函数），明细随助手消息落盘（m.usageSteps），
   轨迹渲染直接按键取数，不再猜：键 = (会话轮号 round, 网关步号 step)。
     · round = 该会话里用户第几次发送（S.runTrace[runKey].round，app-db.js 落号）——
       与轨迹轮头同一个号，用户的直觉口径；
     · step  = 网关内部的步号（轨迹段自己的 step 也是它，两边同源自证对齐）；
     · round 拿不到（节点运行 / 助手运行等非会话运行，用户口径：不记）→ 返回 false，
       轨迹侧照旧回落内存时间线（「拿不到轮号就不编号」，绝不编一个号出来）；
     · **同一步有多次模型调用**（同一步内多轮流式 / 子代理 / 续跑）→ **每次调用各存一条**
       （本次需求：明细要保留全部，不再把同一步压成一条 —— 压掉的那几条就再也查不到了）。
       界面上仍只显示该步合计并标「N 次调用」：合计由渲染侧把该步名下全部条目相加
       （renderer/app-trajectory.js 的 detailOf），读数与旧口径逐字一致；
     · **一条都不裁**（本次需求：用户口径「保留全部」）：原来这里给明细留了「一步最多 64 条、
       超了从头裁」的闸，超长轮次最早的几步 token 就此消失 —— 现在整道去掉。内存与单会话
       落盘大小随步数线性增长，用户侧回收手段仍是会话归档；
     · **重发不重复计**：整轮重发（runKey 同名的新一轮）由轨迹的 resetAt 判定并整份
       清掉旧账 —— 失败尝试的用量不再挂在同一步上（用户口径：只记最终成功那次）。
   invalid 的返回值语义：true = 采集侧已接手（调用方**不要**再往内存时间线里塞这条，
   免得同一条 usage 被两种口径各算一次）；false = 没接手，时间线照旧。 */
function tokUsageStepNote(st, runKey, data) {
  if (!st || !data) return false;
  const tr = typeof traceOf === "function" ? traceOf(runKey) : null;
  const round = tr && typeof traceNum === "function" ? traceNum(tr.round, 0) : 0;
  if (!(round > 0)) return false;
  const step = tr ? traceNum(tr.step, 0) : 0;
  const resetAt = tr ? Number(tr.resetAt) || 0 : 0;
  if (resetAt > (Number(st._usageStepsAt) || 0)) {
    st._usageSteps = [];
    st._usageStepsAt = resetAt;
  }
  const num = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  const u = {
    /* 这条 usage 的真实到达时刻（网关帧自带 at，没有就取本地此刻）：**同一轮里步号会重号**
       —— 上下文压缩后续跑 / 并发子代理各自从 1 计数，而宿主轮号（用户第几次发送）不变，
       于是 (轮号, 步号) 这把键在同一条助手消息里会撞上好几条**相隔十几分钟**的不同调用。
       取数时必须靠 at 把「这一次调用」与同号的另一次分开（见 dshTokPickAt）。 */
    at: Number(data.at) || Date.now(),
    turn: traceNum(tr.turn, 0),
    /* 会话轮号（本次需求 · 老轮次 token 回填）：明细**自己带轮号**才能按 (轮号, 步号)
       与被回填的历史明细同键取数 —— 少了这一位，明细只能按「当前在跑的那一轮」认领，
       切会话 / 重启后老轮次就再也对不上号（见 dshUsageDetailsOf 的口径说明）。 */
    round: round,
    step: step,
    calls: 1,
    input: num(data.inputTokens),
    output: num(data.outputTokens),
    cacheRead: num(data.cacheReadTokens),
    cacheWrite: num(data.cacheWriteTokens),
    reasoning: num(data.reasoningTokens),
    provider: String(data.provider || ""),
    model: String(data.model || ""),
  };
  /* 每条 usage = 一次模型调用 = 明细里的一条（本次需求：保留全部，不再按 (turn, step) 合并）。
     同一步里并发子代理 / 续跑会有多条，压成一条等于把后到的几次调用抹掉。 */
  const list = (st._usageSteps = Array.isArray(st._usageSteps) ? st._usageSteps : []);
  list.push(u);
  return true;
}
/* 本轮明细交给收尾消息（app-assist.js 的 agentRoundMsgTail 调用）：
   挂一次就清空采集缓冲，下一轮从零开始；调用前先对齐轨迹的 resetAt（同一轮里
   连续多次采集不会互相清）。 */
function tokUsageStepsTake(st, runKey) {
  if (!st) return null;
  const tr = typeof traceOf === "function" ? traceOf(runKey) : null;
  const resetAt = tr ? Number(tr.resetAt) || 0 : 0;
  if (resetAt > (Number(st._usageStepsAt) || 0)) {
    st._usageSteps = [];
    st._usageStepsAt = resetAt;
  }
  const list = Array.isArray(st._usageSteps) ? st._usageSteps : [];
  st._usageSteps = [];
  return list.length ? list : null;
}

/* ── 每步 token 的取数口径（本次需求 · 「会话 · 对话」也要写 token 出入 + 老轮次不再丢）──
   真源有两处，这里把它们合成**一份明细表**：
     · st._usageSteps —— 正在跑的这一轮的明细（运行时内存，见 tokUsageStepNote）；
     · 每条助手消息的 m.usageSteps —— 已收尾各轮随消息落盘的那一份（agentRoundMsgTail 写）。
   **过去没人读回 m.usageSteps**（轨迹只认内存那份）：切会话 / 重启后内存是空的，于是
   「每步 token」只剩当前这一轮 —— 用户看到的就是「只显示最新的几十条」。本次起一并读回，
   按 (轮号, 步号) 取数，历史轮次照样有 token。
   轮号（明细表里必须有它，否则同一会话里第 1 轮的 step 3 与第 3 轮的 step 3 会串台）：
     · 新明细自带（tokUsageStepNote 写 round）；
     · 改版前落盘的老明细没这一位 → 由 dshUsageStepsStampRound 按**同一条消息的段轮号**补
       （两者同源，都出自 app-db.js 的 traceReset.round）；补不出轮号的条目保留原样，
       取数时自然对不上 → 不显示（绝不编一个轮号出来）。
   数字口径（与轨迹行内、与上游账单一致）：计费输入 = 非缓存输入 + 缓存读 + 缓存写。 */
function dshUsageRoundOfMsg(m) {
  if (!m) return 0;
  const segs = Array.isArray(m.segments)
    ? m.segments
    : Array.isArray(m._segs)
      ? m._segs
      : null;
  if (!segs) return 0;
  for (const s of segs) {
    const r = Number(s && s.round);
    if (Number.isFinite(r) && r > 0) return r;
  }
  return 0;
}
/* 收尾时给本轮明细补轮号（老形态的条目没有）：一个都不改结构，只补缺的那一位。 */
function dshUsageStepsStampRound(steps, segs) {
  if (!Array.isArray(steps) || !steps.length) return steps;
  let round = 0;
  for (const s of Array.isArray(segs) ? segs : []) {
    const r = Number(s && s.round);
    if (Number.isFinite(r) && r > 0) {
      round = r;
      break;
    }
  }
  if (!(round > 0)) return steps;
  for (const d of steps) {
    if (d && !(Number(d.round) > 0)) d.round = round;
  }
  return steps;
}
/* 一条消息里每个 (轮号, 步号) 出现过的**段实例时刻**（一个实例 = 连续同一个键的一段序列，
   取实例第一段的 at）。同一步重号时（压缩后续跑 / 并发子代理），实例数与明细条数常常相等，
   老存档的明细没有 at，就按顺序把这些时刻补回去 —— 不补就永远只能把几次调用加成一个大数。 */
function dshUsageSegAtsOf(m) {
  const segs = Array.isArray(m && m.segments)
    ? m.segments
    : Array.isArray(m && m._segs)
      ? m._segs
      : null;
  if (!segs || !segs.length) return null;
  const map = new Map();
  let lastKey = "";
  for (const s of segs) {
    const r = Number(s && s.round) || 0;
    const step = Number(s && s.step);
    const at = Number(s && s.at) || 0;
    if (!(r > 0) || !Number.isFinite(step) || !at) continue;
    const k = dshTokStepKeyOf(r, step);
    if (k === lastKey) continue;
    lastKey = k;
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(at);
  }
  return map;
}
/* 合成明细表：本轮内存那份 + 各条助手消息落盘那份（顺序 = 先历史后本轮，取数只按键，
   与顺序无关）。返回**新数组**，调用方随便读，不会改到会话对象。 */
function dshUsageDetailsOf(st) {
  if (!st) return [];
  const out = [];
  const msgs = Array.isArray(st.messages) ? st.messages : [];
  for (const m of msgs) {
    if (!m || m.role !== "assistant") continue;
    const list = Array.isArray(m.usageSteps) ? m.usageSteps : null;
    if (!list || !list.length) continue;
    const round = dshUsageRoundOfMsg(m);
    /* 老明细的 at 回填：同一步重号时，段的**实例时刻**按时间升序，明细按计费输入升序
       （同一轮里上下文只增不减）——把最大的那几条与实例一一对应，多出来的（并发子代理
       混进来的错位账）不回填。条数少于实例数就不配（认不出是哪几个实例）。 */
    const segAts = list.some((d) => d && !(Number(d.at) > 0)) ? dshUsageSegAtsOf(m) : null;
    const atFill = new Map();
    if (segAts) {
      const byKey = new Map();
      list.forEach((d, idx) => {
        if (!d) return;
        const r = Number(d.round) > 0 ? Number(d.round) : round;
        if (!(r > 0) || !Number.isFinite(Number(d.step))) return;
        if (Number(d.at) > 0) return;
        const k = dshTokStepKeyOf(r, d.step);
        if (!byKey.has(k)) byKey.set(k, []);
        byKey.get(k).push(idx);
      });
      const costOf = (d) =>
        (Number(d && d.input) || 0) +
        (Number(d && d.cacheRead) || 0) +
        (Number(d && d.cacheWrite) || 0);
      for (const [k, idxs] of byKey) {
        const ats = segAts.get(k);
        if (!ats || !ats.length || ats.length > idxs.length) continue;
        const sorted = idxs.slice().sort((x, y) => costOf(list[x]) - costOf(list[y]));
        const pick = sorted.slice(sorted.length - ats.length);
        for (let n = 0; n < pick.length; n++) if (ats[n] > 0) atFill.set(pick[n], ats[n]);
      }
    }
    for (let i = 0; i < list.length; i++) {
      const d = list[i];
      if (!d) continue;
      let at = Number(d.at) || 0;
      if (!at && atFill.has(i)) at = atFill.get(i);
      if (Number(d.round) > 0 && !(at > 0)) {
        out.push(d);
        continue;
      }
      if (Number(d.round) > 0 && at === (Number(d.at) || 0)) {
        out.push(d);
        continue;
      }
      out.push(
        Object.assign({}, d, Number(d.round) > 0 ? {} : { round: round }, at > 0 ? { at: at } : {}),
      );
    }
  }
  const live = Array.isArray(st._usageSteps) ? st._usageSteps : null;
  if (live) for (const d of live) if (d) out.push(d);
  return out;
}
/* 明细表的签名：会话里的消息条数 + 本轮内存明细条数 + 末尾那条助手消息带的明细条数。
   三者任一变了就重算（明细不再按条数裁，长会话里上千条也只算一次）。 */
function dshTokStepSigOf(st) {
  const msgs = st && Array.isArray(st.messages) ? st.messages : [];
  let lastLen = 0;
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (!m || m.role !== "assistant") continue;
    if (Array.isArray(m.usageSteps)) lastLen = m.usageSteps.length;
    break;
  }
  const liveLen = st && Array.isArray(st._usageSteps) ? st._usageSteps.length : 0;
  return msgs.length + ":" + liveLen + ":" + lastLen;
}
/* 键：轮号 + 步号（与轨迹的 detailOf 同一把键，两处读数同源）。 */
function dshTokStepKeyOf(round, step) {
  return String(round) + ":" + String(step);
}
/* ── (轮号, 步号) 为什么会重号，以及为什么必须靠 at 分开 ─────────────────────────
   宿主轮号 = 用户第几次发送；网关步号 = 那一次运行内部的步。同一轮里**可以跑多次网关运行**
   （上下文压缩后接着跑、并发子代理、续跑），它们的步号各自从 1 起，撞在同一个 (轮, 步) 键上。
   实测：同一条助手消息里 step166 出现两次，相隔 15 分钟（275k 与 288k 计费输入），
   相加后行内显示 ↑565.3k —— 用户看到的「一步比上下文大一倍」就是这么来的。
   所以桶里**保留每一条明细自己的到达时刻**，取数时按段的 at 只取「同一次调用」那一簇；
   老存档的明细没有 at（那时不记）→ 整桶相加，行为与改动前一致。 */
const TOK_SAME_CALL_GAP_MS = 30000;
function dshTokPartOf(d) {
  return {
    at: Number(d && d.at) || 0,
    in:
      (Number(d && d.input) || 0) +
      (Number(d && d.cacheRead) || 0) +
      (Number(d && d.cacheWrite) || 0),
    out: Number(d && d.output) || 0,
    calls: Math.max(1, Number(d && d.calls) || 1),
    cacheRead: Number(d && d.cacheRead) || 0,
    cacheWrite: Number(d && d.cacheWrite) || 0,
    reasoning: Number(d && d.reasoning) || 0,
    provider: String((d && d.provider) || ""),
    model: String((d && d.model) || ""),
  };
}
/* 从桶里取「at 这一次调用」：以最接近 at 的那条为锚，把与它相隔 ≤30s 的相邻条目一起相加
   （同一步里的并发调用 / 同一次调用的多帧都落在这个窗口里）。 */
function dshTokPickAt(bucket, at) {
  if (!bucket) return null;
  const parts = Array.isArray(bucket.parts) ? bucket.parts : null;
  const t = Number(at) || 0;
  if (!parts || !parts.length || !t) return bucket;
  let best = -1;
  let bestGap = Infinity;
  for (let i = 0; i < parts.length; i++) {
    const a = parts[i].at;
    if (!a) continue;
    const g = Math.abs(a - t);
    if (g < bestGap) {
      bestGap = g;
      best = i;
    }
  }
  if (best < 0) return bucket;
  const anchor = parts[best].at;
  const out = {
    in: 0,
    out: 0,
    calls: 0,
    cacheRead: 0,
    cacheWrite: 0,
    reasoning: 0,
    provider: "",
    model: "",
  };
  const add = (p) => {
    out.in += p.in;
    out.out += p.out;
    out.calls += p.calls;
    out.cacheRead += p.cacheRead;
    out.cacheWrite += p.cacheWrite;
    out.reasoning += p.reasoning;
    if (p.provider) out.provider = p.provider;
    if (p.model) out.model = p.model;
  };
  add(parts[best]);
  for (let i = best - 1; i >= 0; i--) {
    if (Math.abs(anchor - parts[i].at) > TOK_SAME_CALL_GAP_MS) break;
    add(parts[i]);
  }
  for (let i = best + 1; i < parts.length; i++) {
    if (Math.abs(parts[i].at - anchor) > TOK_SAME_CALL_GAP_MS) break;
    add(parts[i]);
  }
  return out;
}
/* 会话的每步 token 表：Map("轮:步" → {in, out, calls, cacheRead, cacheWrite, reasoning,
   provider, model, parts:[…]})。in = 计费输入；两个数都是 0 的桶照样留在表里（由展示层判断写不写）。
   顶层那几个字段是**整桶合计**（老存档 / 没有段时刻时直接用），带时刻的取数走 dshTokPickAt。
   一次算好挂会话上（签名不变就直接复用）—— 整表重绘时逐条消息问一次也只是读缓存。 */
function dshTokStepMapOf(st) {
  if (!st) return null;
  const sig = dshTokStepSigOf(st);
  if (st._tokStepMap instanceof Map && st._tokStepMapSig === sig) return st._tokStepMap;
  const map = new Map();
  for (const d of dshUsageDetailsOf(st)) {
    const r = Number(d && d.round) || 0;
    const step = Number(d && d.step);
    if (!(r > 0) || !Number.isFinite(step)) continue;
    const k = dshTokStepKeyOf(r, step);
    let cur = map.get(k);
    if (!cur) {
      cur = {
        in: 0,
        out: 0,
        calls: 0,
        cacheRead: 0,
        cacheWrite: 0,
        reasoning: 0,
        provider: "",
        model: "",
        parts: [],
      };
      map.set(k, cur);
    }
    const p = dshTokPartOf(d);
    cur.parts.push(p);
    cur.calls += p.calls;
    cur.cacheRead += p.cacheRead;
    cur.cacheWrite += p.cacheWrite;
    cur.reasoning += p.reasoning;
    cur.out += p.out;
    /* 计费输入 = 非缓存输入 + 缓存读 + 缓存写（与轨迹、与上游账单同一口径） */
    cur.in += p.in;
    if (p.provider) cur.provider = p.provider;
    if (p.model) cur.model = p.model;
  }
  /* parts 按时刻升序：取簇时只往两边走，不排序也行，但落盘顺序不保证，排一次更稳 */
  for (const b of map.values()) b.parts.sort((x, y) => x.at - y.at);
  st._tokStepMap = map;
  st._tokStepMapSig = sig;
  return map;
}
/* 段自己的轮号（段没带就退回落实参给的兜底；两者都没有 = 0 = 取不到，不显示）。 */
function dshSegRoundNum(seg, fallback) {
  const r = Number(seg && seg.round);
  if (Number.isFinite(r) && r > 0) return r;
  const f = Number(fallback);
  return Number.isFinite(f) && f > 0 ? f : 0;
}
/* 段列表第 i 段要不要写 token（在 = 它正是该步的**最后一段**，与轨迹「一步一行、
   落在该步最后一项」同粒度；同一 (轮号, 步号) 的其它段返回 null = 不重复写）。 */
function dshStepTokAt(segs, i, defRound, tokMap) {
  if (!tokMap || !tokMap.size || !Array.isArray(segs)) return null;
  const seg = segs[i];
  if (!seg) return null;
  const round = dshSegRoundNum(seg, defRound);
  const step = Number(seg.step);
  if (!(round > 0) || !Number.isFinite(step)) return null;
  const nx = segs[i + 1];
  if (nx && dshSegRoundNum(nx, defRound) === round && Number(nx.step) === step) return null;
  const bucket = tokMap.get(dshTokStepKeyOf(round, step));
  /* 同号步可能来自另一次运行（相隔十几分钟）：按这一段自己的时刻只取同一簇，
     不把两条不同调用的输入加在一起（见 dshTokPickAt / TOK_SAME_CALL_GAP_MS）。 */
  return bucket ? dshTokPickAt(bucket, Number(seg.at) || 0) : null;
}
/* 整条段列表的「哪一段写 token」表（下标对齐；不在 = null）：一次算完，
   渲染循环里只按下标取，别在循环里逐段扫明细。 */
function dshTokOfSegs(segs, defRound, tokMap) {
  const out = [];
  if (!Array.isArray(segs) || !segs.length) return out;
  for (let i = 0; i < segs.length; i++) out.push(dshStepTokAt(segs, i, defRound, tokMap));
  return out;
}
/* 短数字（1.2k / 3.40M）：与轨迹的 fmtNum 同一份算法 —— 那边改为委托本函数，
   会话与轨迹的数字永远长得一样（口径只有这一处）。 */
function dshTokShort(n) {
  const v = Number(n) || 0;
  if (v < 1000) return String(v);
  if (v < 1000000) return (v / 1000).toFixed(1) + "k";
  return (v / 1000000).toFixed(2) + "M";
}

/* 一轮收尾消息的公共尾巴：思考 / 段快照 / 工具清单 ─────────────────────────
   正常结束、被终止、出错三条收尾路径**共用一份口径**（需求「一轮结束后不要自动隐藏
   或删除思考」）：think 段拼出的纯思考必须随消息归档（msg.reasoning + msg.segments）。
   旧口径只有「正常结束」那条挂了这一份尾巴，终止与出错两条各 push 一条只有正文的消息 ——
   那一轮里已经流式显示过的思考与工具时间线在收尾那一刻被整段丢掉，正是用户报的
   「会话中的思考内容被错误移除了」。
   runKey = 该会话这一轮的轨迹键（"agent:<会话id>"）；调用时机：msg.content 已写好。
   段快照沿用既有落盘口径（agentSegsForDisk 只夹单段字数、段一条不丢；拼不回正文时
   历史渲染自动退回整段 reasoning，一个字都不丢）。 */
function agentRoundMsgTail(st, msg, runKey) {
  if (!msg || !runKey) return msg;
  const rsnLegacy =
    (S.thinking && S.thinking[runKey] && S.thinking[runKey][0]) || "";
  const rsn =
    typeof traceThinkDisplay === "function"
      ? traceThinkDisplay(runKey, rsnLegacy)
      : rsnLegacy;
  if (String(rsn).trim()) msg.reasoning = rsn;
  if (st && Array.isArray(st._liveTools) && st._liveTools.length)
    msg.tools = st._liveTools.slice();
  /* 本轮服务端工具（联网搜索 / 阅读链接）的原始扩展块：**原样**落盘，一条都不改写 ——
      deepseek_read_url 收尾账本里那份 signature 下一轮要原样回传（缺了那次抓取的正文会被上游
      静默丢掉），所以这里不做裁剪、不扁平化，只在渲染时另算摘要与引用来源（见 dshWebToolBlocks）。 */
  if (st && Array.isArray(st._webTools) && st._webTools.length)
    msg.webTools = st._webTools.slice();
  /* 段快照先算（下面的每步 token 要借它的轮号补号，见 dshUsageStepsStampRound）：
     段与明细同源，都出自本轮的 traceReset.round。 */
  let usageSegs = null;
  try {
    const segs =
      typeof agentSegsForDisk === "function"
        ? agentSegsForDisk(
            typeof traceSegmentsOf === "function" ? traceSegmentsOf(runKey) : null,
          )
        : null;
    if (segs && segs.length) {
      msg.segments = segs;
      usageSegs = segs;
    }
  } catch (_) {}
  /* 每步 usage 明细（本次需求 · 修「每步 token 丢失」）：带上 (轮号, 步号) 随消息落盘 ——
     历史轨迹（切走再切回、重启后）直接按键取数，不再靠时刻猜归步。
     一次模型调用 = 一条，**一条都不裁**（用户口径「保留全部」；同一步多调用各自留一条，
     界面显示该步合计，见 tokUsageStepNote）。
     **本次需求起这一段还要被读回来**（dshUsageDetailsOf）：老形态的条目没有轮号，
     落盘前按同一条消息的段轮号补齐 —— 不补这一位，历史轮次的 token 就永远取不到。
     三条收尾路径（正常结束 / 终止 / 出错）都走本函数，故**终止与出错那一轮的用量同样留住**。 */
  try {
    const steps = typeof tokUsageStepsTake === "function" ? tokUsageStepsTake(st, runKey) : null;
    if (steps) msg.usageSteps = dshUsageStepsStampRound(steps, usageSegs);
  } catch (_) {}
  return msg;
}

/* 本轮在中断前是否已经产生过任何过程（思考 / 工具调用 / 分段轨迹 / 扩展块），
   用于确保即使正文为空，终止/出错时也必须把思考与工具时间线归档进消息。 */
function agentHasRoundOutput(st, runKey, extraTools) {
  const thinkLegacy =
    (S.thinking && S.thinking[runKey] && String(S.thinking[runKey][0] || "").trim()) || "";
  if (thinkLegacy) return true;
  if (typeof traceThinkDisplay === "function" && String(traceThinkDisplay(runKey, "") || "").trim())
    return true;
  if (typeof traceText === "function") {
    if (String(traceText(runKey, "say") || "").trim()) return true;
    if (String(traceText(runKey, "think") || "").trim()) return true;
  }
  if (typeof traceSegmentsOf === "function" && traceSegmentsOf(runKey).length > 0)
    return true;
  if (st && Array.isArray(st._liveTools) && st._liveTools.length > 0) return true;
  if (Array.isArray(extraTools) && extraTools.length > 0) return true;
  if (st && Array.isArray(st._webTools) && st._webTools.length > 0) return true;
  return false;
}

/* 取消收尾时的正文：优先取轨迹 say 段（\n\n 连接，与 dshMsgSegsViewable 逐字对齐），
   无段时回退去掉流内 ⚠ 行后的 pending 文本。 */
function agentCleanCancelBody(runKey, pending) {
  const traced = typeof traceText === "function" ? String(traceText(runKey, "say") || "") : "";
  if (traced.trim()) return traced;
  return typeof stripStreamErrors === "function" ? stripStreamErrors(pending) : String(pending || "").trim();
}

/* 429 / 模型异常收尾时的正文：保留中断前已经输出的所有正文段，并以「⚠ errMsg」段附尾
   （与 traceSayDisplay / dshMsgSegsViewable 逐字对齐，分段渲染不塌陷）。 */
function agentErrorRoundBody(runKey, pending, errMsg) {
  const cleanErr = String(errMsg || "").trim();
  if (cleanErr && typeof traceText === "function" && typeof tracePush === "function") {
    const existingErr = String(traceText(runKey, "err") || "");
    if (existingErr.indexOf(cleanErr) < 0) {
      try {
        tracePush(runKey, "err", cleanErr, {});
      } catch (_) {}
    }
  }
  const traced = typeof traceSayDisplay === "function" ? String(traceSayDisplay(runKey, "") || "") : "";
  if (traced.trim()) return traced;
  const body = typeof stripStreamErrors === "function" ? stripStreamErrors(pending) : String(pending || "").trim();
  if (body) return cleanErr ? body + "\n\n⚠ " + cleanErr : body;
  return I18n.t("（错误：") + cleanErr + "）";
}

/* 助手栏收尾消息归档：补齐 S.assistLiveTools 后走同一份 agentRoundMsgTail 公共尾巴。 */
function assistFinalizeMsg(aidSt, msg, rk) {
  if (aidSt && Array.isArray(S.assistLiveTools) && S.assistLiveTools.length) {
    if (!Array.isArray(aidSt._liveTools) || !aidSt._liveTools.length)
      aidSt._liveTools = S.assistLiveTools.slice();
  }
  return agentRoundMsgTail(aidSt, msg, rk);
}

/* ==================== 「思考」翻译（右侧小按钮） ====================
   需求：会话里的每一段「思考」旁边给一个小按钮，点了就把这段思考翻译出来给用户看。
   口径（三条，缺一不可）：
     · 模型 = **该会话自己的模型**（dshTranslateScopeModel：scope 的会话 st.provider /
       st.model，节点绑定会话按 node.agentSessionId / devSessionIds 找回）——
       会话选哪家哪只就用哪家哪只，与这一轮推理同一份服务商与配额；
       会话那一位取不到（老会话没选过模型且这家没有模型）才回落旧口径：
       默认智能路由（preferredAgentProviderRoute）+ 该路由的 flash 档优先；
     · 无思考：spec.effort = "off" ⇒ main.js applyTextThinkingEffort 下发
       thinking:{type:"disabled"}，翻译请求不带推理，快且省；
     · 译文校验 + 逐档重试：实测 flash 会原样复述英文原文或只回「以下是翻译：」，
       这类返回一律不通过（dshXlateLooksTranslated），按「同模型常规提示词 → 同模型
       强化提示词 → 该路由更强模型」逐档重试，全失败才判 error（绝不当成功缓存）；
     · 按段缓存（S.thinkTrans），同一段只翻一次，命中即显示译文，可重复点开看。
   思考段有两种渲染（历史消息 dshHistSegEl / 运行中 agentLiveSegsEl）与两种形态
   （按段的时间线 seg、无段时的整段 m.reasoning），所以按钮 + 译文框拆成两个 builder
   （dshThinkTranslateBtn / dshThinkTranslateRow），共用同一份状态。
   **本次需求（用户口径）后它只活在思考弹窗里，而且只往一个地方写**：会话里那一行摘要条
   （dshThinkRowEl）不挂按钮、也没有译文行；窗里**只有原文框**（翻译按钮挂在它的栏头），
   点过翻译之后译文框才建出来（未点翻译时不显示译文框），译文本体写在译文框栏头**下方**
   的框里 —— 翻完由 dshThinkPopPaintXlate 就地刷新那一个框（弹窗可能已被重画，按 DOM 找，
   不 captured 引用）。原文与译文正文都按 Markdown 渲染（dshThinkMdHtml）。 */
function dshThinkTransKey(scopeId, segKey) {
  return String(scopeId || "") + ":" + String(segKey == null ? "" : segKey);
}
function dshThinkTransItem(scopeId, segKey) {
  const store = S.thinkTrans || (S.thinkTrans = {});
  return store[dshThinkTransKey(scopeId, segKey)] || null;
}
/* 翻译用谁：**该会话自己的模型**（会话 / 智能任务节点 / 开发块绑定会话各自选的
   供应商 + 模型），会话那一位没选到才回落旧口径（默认智能路由 + flash 优先）。
   返回 {route, model, prov} —— prov 由 dshTranslateProvider 解析，null = 这家没可用
   API Key（调用方据此报「未找到可用文本服务商」）。 */
function dshTranslateModel(scopeId) {
  const own = dshTranslateScopeModel(scopeId);
  if (own && own.route && own.model) {
    const prov = dshTranslateProvider(own.route);
    if (prov) return { route: own.route, model: own.model, prov };
  }
  const flash = dshTranslateFlashModel();
  return { route: flash.route, model: flash.model, prov: flash.prov };
}
/* scope 的会话对象：scopeId 既可能是会话 id（助手栏 / 长任务 / 团队对话），
   也可能是画布节点 id（智能任务 / remotion / 开发块 —— 这些节点的会话记在
   node.agentSessionId（开发块另有 devSessionIds / devAskSessionId））。 */
function dshXlateSessionOf(scopeId) {
  const sid = String(scopeId || "").trim();
  if (!sid) return null;
  const byId = typeof agentSessionById === "function" ? agentSessionById(sid) : null;
  if (byId) return byId;
  const nodes =
    S.wf && Array.isArray(S.wf.nodes)
      ? S.wf.nodes
      : typeof allNodes === "function"
        ? allNodes() || []
        : [];
  const node = nodes.find((n) => n && n.id === sid);
  if (!node) return null;
  const list = typeof agentSessions === "function" ? agentSessions() : [];
  const ids = [];
  if (node.agentSessionId) ids.push(node.agentSessionId);
  if (node.devAskSessionId) ids.push(node.devAskSessionId);
  if (Array.isArray(node.devSessionIds)) ids.push.apply(ids, node.devSessionIds);
  for (const id of ids) {
    const s = list.find((x) => x && x.id === id);
    if (s) return s;
  }
  return null;
}
/* 「该会话自己的模型」：st.provider / st.model 是运行时就近真源（见 app.js
   createDevSessionForNode、ensureAgentSessionForNode，节点参数优先同步进会话）；
   模型没写就取这家第一只（与运行时下发同一口径：provider + model 成对解析，
   绝不出现「A 家的模型配 B 家路由」）。取不到可用服务商 / 模型 → null。 */
function dshTranslateScopeModel(scopeId) {
  let route = "";
  let model = "";
  try {
    const st = dshXlateSessionOf(scopeId);
    if (st) {
      route = String(st.provider || "").trim();
      model = String(st.model || "").trim();
    }
  } catch (_) {}
  if (!route) return null;
  if (route !== "deepseek-official" && route.indexOf("mtnode_") !== 0) return null;
  if (!dshTranslateProvider(route)) return null;
  let models = [];
  try {
    models =
      typeof agentModelsForRoute === "function"
        ? agentModelsForRoute(route) || []
        : [];
  } catch (_) {
    models = [];
  }
  if (!model) model = String(models[0] || "");
  /* 会话存的模型已不在该服务商清单里（用户改了这家模型 / 旧存档）⇒ 用该家第一只，
     绝不拿一只这家根本没有的模型去发（那是 400）。清单都取不到就照会话存的发。 */
  else if (models.length && !models.some((m) => String(m) === model))
    model = String(models[0] || "");
  if (!model) return null;
  return { route, model };
}
/* 回落口径（会话那一位不可用时）：默认路由下优先 flash（无思考 + 快），否则默认模型 */
function dshTranslateFlashModel() {
  let route = "";
  try {
    route =
      typeof preferredAgentProviderRoute === "function"
        ? String(preferredAgentProviderRoute() || "")
        : "";
  } catch (_) {}
  if (!route) {
    try {
      route =
        typeof defaultAgentProviderRoute === "function"
          ? String(defaultAgentProviderRoute() || "")
          : "";
    } catch (_) {}
  }
  if (!route) route = "deepseek-official";
  let models = [];
  try {
    models =
      typeof agentModelsForRoute === "function"
        ? agentModelsForRoute(route) || []
        : [];
  } catch (_) {
    models = [];
  }
  const flash = models.find((m) => /flash/i.test(String(m || "")));
  let model = "";
  if (flash) model = String(flash);
  else {
    try {
      model =
        typeof preferredAgentModelForRoute === "function"
          ? String(preferredAgentModelForRoute(route) || "")
          : "";
    } catch (_) {}
    if (!model) model = String(models[0] || "");
  }
  return { route, model, prov: dshTranslateProvider(route) };
}
function dshTranslateProvider(route) {
  try {
    if (typeof providerForAgentRoute === "function") {
      const p = providerForAgentRoute(route);
      if (p && String(p.apiKey || "").trim()) return p;
    }
  } catch (_) {}
  return null;
}
/* ── 403「not eligible」：服务商 / 套餐没买到这个模型 ──
   实测阿里云百炼 Token Plan 域名（token-plan.cn-beijing.maas.aliyuncs.com）对**所有**模型回
   403 {"type":"AccessDenied.Unpurchased","message":"Access to model denied. Please make
   sure you are eligible for using the model."}；这条错误重发几次都是同一结果，属于
   「重发也不会有别的结果」的配置类失败（见 app-db.js 的重发闸注释）。
   判据 = 报文自身（含网关 / 主进程给正文加的 HTTP 状态前缀），不看是哪个服务商。 */
function dshAccessDeniedText(s) {
  const t = String(s || "");
  return /AccessDenied|Unpurchased|not eligible|not_eligible|ineligible|(^|[^0-9])403([^0-9]|$)/i.test(t);
}
/* 按「会话自己的路由优先，其后依次其它可用路由」排出的翻译路由候选 */
function dshXlateRoutes(route, scopeId) {
  const out = [];
  const push = (r) => {
    const rr = String(r || "").trim();
    if (!rr || out.indexOf(rr) >= 0) return;
    if (typeof providerForAgentRoute !== "function") return;
    let ok = null;
    try {
      ok = providerForAgentRoute(rr);
    } catch (_) {}
    if (ok && String(ok.apiKey || "").trim()) out.push(rr);
  };
  /* 该会话自己的路由（st.provider）优先：403 换模型时先在同家挑另一只 */
  try {
    const own = dshTranslateScopeModel(scopeId);
    if (own && own.route) push(own.route);
  } catch (_) {}
  push(route);
  try {
    if (typeof agentRouteOptions === "function")
      for (const r of agentRouteOptions()) push(r);
  } catch (_) {}
  try {
    if (typeof preferredAgentProviderRoute === "function")
      push(preferredAgentProviderRoute());
  } catch (_) {}
  try {
    if (typeof defaultAgentProviderRoute === "function")
      push(defaultAgentProviderRoute());
  } catch (_) {}
  return out;
}
/* 403 时弹窗问用户是否换一个模型来翻译（不静默降级，也不改用户没答应的配置）。
   候选 = 每条可用路由的模型清单，当前这条的那个模型不重复列出；返回 {route, model} 或 null。 */
async function dshXlateAskSwitchModel(failedRoute, failedModel, errText, scopeId) {
  if (typeof confirmDialog !== "function") return null;
  const routes = dshXlateRoutes(failedRoute, scopeId);
  const cur = String(failedRoute || "").trim();
  const nameOf = (r) =>
    typeof agentProviderNameNow === "function" ? agentProviderNameNow(r) : r;
  const alts = [];
  for (const r of routes) {
    let models = [];
    try {
      models =
        typeof agentModelsForRoute === "function"
          ? agentModelsForRoute(r) || []
          : [];
    } catch (_) {}
    for (const m of models) {
      const mm = String(m || "").trim();
      if (!mm) continue;
      if (r === cur && mm === String(failedModel || "").trim()) continue;
      alts.push({ route: r, model: mm });
    }
  }
  if (!alts.length) return null;
  const picked = alts[0]; /* 当前路由在前 = 默认同家换个模型，无则换到下一家 */
  const lines = [
    I18n.t("模型服务返回 403：该模型/套餐未开通（服务商原话：Access to model denied… not eligible）。"),
    "",
    I18n.t("当前：") + nameOf(cur) + " · " + String(failedModel || I18n.t("（未选择）")),
  ];
  if (String(errText || "").trim()) lines.push(I18n.t("原始报文：") + String(errText).slice(0, 200));
  lines.push("");
  lines.push(
    I18n.t("换一个模型来翻译？将改用：") + nameOf(picked.route) + " · " + picked.model,
  );
  const ok = await confirmDialog(lines.join("\n"), {
    title: I18n.t("换模型"),
    okText: I18n.t("换并重试"),
    cancelText: I18n.t("不换"),
  });
  return ok ? picked : null;
}
/* 采纳选中的替代模型（spec 与候选链共用一份解析口径：agent 路由是全局函数 + 可选覆盖） */
function dshXlatePick(route, model) {
  const r = String(route || "").trim();
  return {
    route: r,
    model: String(model || "").trim(),
    prov:
      typeof providerForAgentRoute === "function"
        ? providerForAgentRoute(r)
        : null,
  };
}

/* 换一只「另一只模型」来翻：按本机可用路由逐家挑。
   现场（本次需求）：会话自己那只（deepseek-official · deepseek-v4-flash）与画布助手那只
   （mtnode_qwen-token-plan-cn · deepseek-v4.1-flash）对同一段思考都原样复述，而候选链里
   只有这两只同族 flash ⇒ 逐档重试其实是「同一只模型发两遍确定性请求」，第 2 遍必然同结果，
   用户看到的永远是「翻译质量校验未通过（模型仍在输出原文）｜模型仍返回原文，已重试 2 次」。
   对策：候选链必须真的换模型（换路由），flash 档优先、其余按原顺序。 */
function dshXlateRankModels(models) {
  const list = (models || []).map((m) => String(m || "").trim()).filter(Boolean);
  const flash = list.filter((m) => /flash/i.test(m));
  const rest = list.filter((m) => !/flash/i.test(m));
  return flash.concat(rest);
}
function dshXlateAltCandidates(route, tried) {
  const out = [];
  const skip = (r, m) => {
    const rr = String(r || "").trim();
    const mm = String(m || "").trim();
    return tried.some((t) => t.route === rr && t.model === mm);
  };
  let routes = [];
  try {
    if (typeof agentRouteOptions === "function") routes = agentRouteOptions() || [];
  } catch (_) {
    routes = [];
  }
  for (const r of routes) {
    const rr = String(r || "").trim();
    if (!rr || rr === String(route || "").trim()) continue;
    if (typeof providerForAgentRoute !== "function") continue;
    let prov = null;
    try {
      prov = providerForAgentRoute(rr);
    } catch (_) {}
    if (!prov || !String(prov.apiKey || "").trim()) continue;
    let models = [];
    try {
      models =
        typeof agentModelsForRoute === "function"
          ? agentModelsForRoute(rr) || []
          : [];
    } catch (_) {
      models = [];
    }
    for (const m of dshXlateRankModels(models)) {
      if (skip(rr, m)) continue;
      out.push({ route: rr, model: m });
    }
  }
  return out;
}
/* 翻译候选链：同一条思考按「便宜优先」逐档重试，**每档必须换一只真模型**。
   实测（DeepSeek 官方 deepseek-v4-flash / v4-pro · thinking disabled）会**原样复述英文原文**
   或只输出「以下是对这段思考的翻译：」这类元话术 —— 旧实现把这种返回也当成功缓存，
   于是用户看到「译文」还是英文。对策：提示词收紧（system + user 分离，见下方 spec）+
   译文校验 + 逐档重试，全部候选都拿不到像样译文才判失败（错误行里可点「重试翻译」）。
   档序：① 该会话自己的模型 · 常规提示词 → ② 别的可用模型（换路由，flash 优先）· 常规提示词 →
   ③ 该会话自己的模型 · 强化提示词 → ④ 该路由默认（更强）模型 · 强化提示词。
   tried 去重键含路由：换了家之后的同名模型（各家都挂 deepseek-v4-flash）才会被当成新档。 */
function dshTranslateCandidates(route, model, scopeId) {
  const out = [];
  const tried = [];
  const push = (m, strict, r) => {
    const mm = String(m || "").trim();
    const rr = String(r == null ? route : r || "").trim();
    if (!mm) return;
    const key = rr + "\u0000" + mm;
    if (out.some((c) => c.key === key)) return;
    out.push({ model: mm, strict: !!strict, route: rr, key: key });
    tried.push({ route: rr, model: mm });
  };
  /* ① 首选：该会话自己的模型 · 常规提示词 */
  push(model, false);
  /* ② 换模型：别的可用路由上的模型（flash 优先）· 常规提示词 —— 这一步保证「重试」是一次
     真正的换模型，而不是把同一只模型的同一份确定性请求再发一遍。 */
  for (const a of dshXlateAltCandidates(route, tried)) push(a.model, false, a.route);
  /* ③ 同模型 + 强化提示词（补「你是翻译引擎 / 不要分析任务」的卡口） */
  push(model, true);
  /* ④ 升档：该路由的默认（更强）模型 · 强化提示词 */
  let strong = "";
  try {
    strong =
      typeof preferredAgentModelForRoute === "function"
        ? String(preferredAgentModelForRoute(route) || "")
        : "";
  } catch (_) {}
  push(strong, true);
  return out;
}
/* 输出疑似「复述原文 / 元话术」而非译文时判不通过。
   实测口径（本次需求补齐第 4 条 —— 它就是「翻译质量校验未通过」的真凶）：
     · 输出与原文**同文**（去空白后逐字相同，或字符级重合度过高）⇒ 复述，不通过。
       DeepSeek 的思考大多是「英文推理 + 本项目的中文原文 / 路径 / 术语」，这种混合文本
       仍带中文 ⇒ 旧口径只要见中文就放行（第一条 / 第二条），于是「原样吐回来」被当成译文，
       用户看到「译文」还是原文；反过来，模型有时把同一段回得一字不差，
       所以同文判据必须放在语言占比判据**前面**，且与原文语言无关。
     · 输出没有中文，且原文以中文为主 ⇒ 这是「中文→英文」的译文，通过；
     · 输出没有中文，原文也以英文为主 ⇒ 模型原样吐回英文（复述），不通过；
     · 原文以英文为主时，正文（剔掉代码块 / 行内码 / 链接 / 路径后的可读文字）前 400 字
       英文占比 ≥ 80% ⇒ 仍是复述；代码与路径不算「没翻译」，所以先把它们剔掉再算占比；
     · 开头就是「以下是这段思考的翻译：」式元话术（回的是任务分析不是译文）⇒ 不通过。 */
const DSH_XLATE_CODE_RE = /```[\s\S]*?```|~~~[\s\S]*?~~~/g;
function dshXlateProse(s) {
  return String(s || "")
    .replace(DSH_XLATE_CODE_RE, " ")
    .replace(/`[^`\n]*`/g, " ")
    .replace(/!?\[[^\]\n]*\]\([^)\n]*\)/g, " ")
    .replace(/[A-Za-z]:\\[^\s）)，,；;]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
/* 同文判据：正常化（只留中日韩文字与字母数字）后的逐字相同，或字符级重合度 ≥ 0.8
   （阈值 0.8 是实测取的口径：模型对同一段文本的复述常常只多/少一两个标点，
   而真译文与原文的重合度远低于它）。太短（< 40 字）的返回不判同文，
   否则「是的」「OK」这类短答也会被算成复述。 */
function dshXlateEchoes(src, out) {
  const norm = (s) =>
    String(s || "")
      .replace(DSH_XLATE_CODE_RE, " ")
      .replace(/[\s\u3000]+/g, "")
      .replace(/[*_>#\-|`~\[\]()]/g, "");
  const a = norm(src);
  const b = norm(out);
  if (a && b && a === b) return true;
  if (a.length < 40 || b.length < 40) return false;
  const grams = (s) => {
    const set = new Set();
    for (let i = 0; i + 4 <= s.length; i++) set.add(s.slice(i, i + 4));
    return set;
  };
  const ga = grams(a);
  const gb = grams(b);
  if (!ga.size || !gb.size) return false;
  let hit = 0;
  for (const g of gb) if (ga.has(g)) hit++;
  return hit / gb.size >= 0.8;
}
function dshXlateLooksTranslated(src, out) {
  const text = String(out || "").trim();
  if (!text) return false;
  /* ⓪ 同文 / 复述：与原文语言无关，先判（DeepSeek 的混合中英思考最常命中这一条） */
  if (dshXlateEchoes(src, text)) return false;
  const isCjk = (s) => (String(s || "").match(/[\u4e00-\u9fff]/g) || []).length;
  const isLat = (s) => (String(s || "").match(/[A-Za-z]/g) || []).length;
  const srcCjk = isCjk(src);
  const srcLatin = isLat(src);
  const srcMostlyCjk = srcCjk > srcLatin;
  const prose = dshXlateProse(text);
  if (!/[\u4e00-\u9fff]/.test(text)) return srcMostlyCjk;
  if (srcMostlyCjk) return true; /* 目标是英文译文，有内容即算通过 */
  const head = prose.slice(0, 400);
  const cjk = isCjk(head);
  const latin = isLat(head);
  const latinRatio = latin / (latin + cjk + 1);
  if (latin > 0 && latinRatio >= 0.8) return false;
  /* 元话术抬头：「以下是……翻译：」这类开头说明模型在描述任务而不是翻译 */
  if (
    /^(以下|下面是|这是|这里是|如下)/.test(text.slice(0, 60)) &&
    /(翻译|译文|translation)/i.test(text.slice(0, 60)) &&
    text.slice(0, 60).includes("：")
  ) {
    return false;
  }
  return true;
}
/* 思考原文 / 译文正文 → HTML（本次需求「内容显示时支持 markdown，翻译也应当注意格式」）。
   两道底线：
     · HTML 先转义再交给应用唯一那份 Markdown 渲染入口（app-review.js 的 rvMarkdownHtml，
       带公式渲染），模型输出因此不会被当 HTML 执行 —— 与旧口径（plainTextToLinkHtml）
       同一条安全底线；
     · 渲染入口拿不到（老构建 / 切片冒烟）就退回旧写法，绝不白框。 */
function dshThinkMdHtml(raw) {
  const s = String(raw || "");
  if (!s.trim()) return "";
  const esc =
    typeof escapeHtml === "function"
      ? escapeHtml(s)
      : s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  try {
    if (typeof rvMarkdownHtml === "function") {
      const h = rvMarkdownHtml(esc);
      if (h) {
        if (
          typeof window !== "undefined" &&
          window.MTRender &&
          typeof window.MTRender.unescapeCodeBlocks === "function"
        ) {
          return window.MTRender.unescapeCodeBlocks(h);
        }
        return String(h).replace(
          /(<code\b[^>]*>)([\s\S]*?)(<\/code>)/gi,
          function (_m, o, inner, c) {
            return o + inner.replace(/&amp;(quot|lt|gt|amp|#39|#x27);/g, "&$1;") + c;
          },
        );
      }
    }
  } catch (_) {}
  return typeof plainTextToLinkHtml === "function" ? plainTextToLinkHtml(s) : esc;
}
/* 译文框：栏头（译文 · 模型 · 复制）+ **栏头下方的正文框**（Markdown）。翻译中就写一句
   「翻译中…」，翻失败就在栏头给红字原因（正文留空）—— 三种状态都只占这一个框。 */
function dshThinkTranslateRow(scopeId, segKey) {
  const it = dshThinkTransItem(scopeId, segKey);
  if (!it) return null;
  const row = document.createElement("div");
  row.className = "dsh-seg dsh-seg-xlate";
  row.dataset.xlateKey = dshThinkTransKey(scopeId, segKey);
  row.addEventListener("mousedown", (ev) => ev.stopPropagation());
  const head = document.createElement("div");
  head.className = "dsh-xlate-head";
  const tag = document.createElement("span");
  tag.className = "dsh-xlate-tag";
  if (it.status === "error") {
    tag.textContent = I18n.t("⚠ 翻译失败");
    head.appendChild(tag);
    const msg = document.createElement("span");
    msg.className = "dsh-xlate-err";
    msg.textContent = String(it.error || "");
    head.appendChild(msg);
  } else {
    tag.textContent = I18n.t("译文");
    if (it.model) {
      const md = document.createElement("span");
      md.className = "dsh-xlate-model";
      md.textContent = String(it.model);
      head.appendChild(tag);
      head.appendChild(md);
    } else {
      head.appendChild(tag);
    }
    if (it.status === "done") {
      const cp = document.createElement("button");
      cp.type = "button";
      cp.className = "dsh-xlate-copy";
      cp.textContent = I18n.t("复制");
      cp.title = I18n.t("复制译文到剪贴板");
      cp.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const done = () => {
          cp.textContent = I18n.t("已复制");
          setTimeout(() => {
            cp.textContent = I18n.t("复制");
          }, 1200);
        };
        dshClipboardWrite(String(it.text || ""))
          .then((r) => {
            if (r && r.ok === false) toast(appClipboardFailureText(r), "err");
            else done();
          })
          .catch((err) =>
            toast(appClipboardFailureText({ error: (err && err.message) || "" }), "err"),
          );
      });
      head.appendChild(cp);
    }
  }
  row.appendChild(head);
  if (it.status !== "error") {
    const bodyEl = document.createElement("div");
    bodyEl.className = "dsh-xlate-md md-viewer-doc";
    if (it.status === "pending") bodyEl.textContent = I18n.t("翻译中…");
    else bodyEl.innerHTML = dshThinkMdHtml(it.text);
    row.appendChild(bodyEl);
  } else if (String(it.raw || "").trim()) {
    /* 失败时把「模型到底回了什么」摆在译文框里（本次需求）：这条报错原本只说
       「校验未通过」，用户看不到返回内容，无从判断是模型复述还是提示词不对。
       只做展示与复制，不写成 it.text —— 失败态不得被当成译文缓存。 */
    const why = document.createElement("div");
    why.className = "dsh-xlate-why";
    why.textContent = I18n.t(
      "模型没有给出译文，以下是它本次返回的内容（点「重试翻译」会换一只模型再试）",
    );
    row.appendChild(why);
    const raw = document.createElement("div");
    raw.className = "dsh-xlate-md dsh-xlate-raw md-viewer-doc";
    raw.innerHTML = dshThinkMdHtml(it.raw);
    row.appendChild(raw);
  }
  return row;
}
/* 单段翻译送入的最大字符数：思考落盘上限是 12000（与 app-boot 的 reasoning 截断同口径），
   超了只翻前 12000 字并注明截断 —— 避免一段超长推理把翻译请求顶成巨量 token。 */
const DSH_XLATE_MAX = 12000;
async function dshTranslateThinking(btn, scopeId, segKey, text, sig) {
  const store = S.thinkTrans || (S.thinkTrans = {});
  const key = dshThinkTransKey(scopeId, segKey);
  /* 就地刷新弹窗里那一个译文框（本次需求）：正文只写在译文框栏头下方的框里 ——
     旧写法是「在按钮所在的那个元素后面插一行」，按钮挂在栏头里，于是译文框被插进栏头，
     再被 dshThinkPopPaintXlate 在正文区画一次，用户看到的就是多出来的两个框。 */
  const paintXlate = () => {
    try {
      dshThinkPopPaintXlate(scopeId, segKey);
    } catch (_) {}
  };
  const paint = (it) => {
    btn.disabled = it.status === "pending";
    btn.textContent =
      it.status === "pending"
        ? I18n.t("翻译中…")
        : it.status === "error"
          ? I18n.t("重试翻译")
          : I18n.t("翻译");
    btn.classList.toggle("on", it.status === "done");
    btn.title =
      it.status === "error"
        ? String(it.error || I18n.t("翻译失败"))
        : I18n.t("用该会话自己的模型（无思考）翻译这段思考");
    paintXlate();
  };
  if (!String(text || "").trim()) return;
  const cached = store[key];
  if (cached && cached.status === "done") {
    paintXlate();
    return;
  }
  const first = dshTranslateModel(scopeId);
  if (!first.prov) {
    toast(
      I18n.t("未找到可用文本服务商（请在设置 · API/配置中配置并填写 API Key）"),
      "err",
    );
    return;
  }
  if (!first.model) {
    toast(I18n.t("未找到可用模型（请在设置中选择该服务商的模型）"), "err");
    return;
  }
  const it = {
    status: "pending",
    text: "",
    model: first.model,
    sig: sig,
  };
  store[key] = it;
  paint(it);
  const src = String(text || "");
  const body =
    src.length > DSH_XLATE_MAX
      ? src.slice(0, DSH_XLATE_MAX) + "\n\n（原文过长，以上为前一段）"
      : src;
  /* 译文上限：随原文放宽（源文本 12000 字，译文可能更长），避免被服务端默认
     max_tokens 截在半句 —— 截断的译文本不完整，却会被当成成功。 */
  const maxTok = Math.min(16384, Math.max(4096, Math.ceil(body.length / 2) + 1024));
  let pick = first;
  let cands = dshTranslateCandidates(pick.route, pick.model, scopeId);
  let asked = false; /* 403 只问一次：用户答「不换」或换完再 403 就落 error，不再追问 */
  let lastErr = null;
  let lastOut = "";
  let tried = 0; /* 真正发出去的次数（错误行按它说「已重试 N 次」） */
  for (let i = 0; i < cands.length; i++) {
    if (store[key] !== it) return; /* 期间被替换（切会话 / 重跑）*/
    const c = cands[i];
    /* 候选自带路由（第 ② 档起可能是别家的模型）⇒ 服务商随之切换；
       同一条路由的候选仍用最初解析好的那个服务商对象（含 Key 校验）。 */
    const cRoute = String(c.route || pick.route || "");
    const cProv =
      cRoute === String(pick.route || "") ? pick.prov : dshTranslateProvider(cRoute);
    if (!cProv) continue; /* 这家没有可用 Key（候选链已过滤，这里只是兜底）*/
    /* 提示词：**system 与 user 分开**。旧写法把「你是翻译引擎…」的英文指令与中文思考
       塞在同一条 user 消息里，模型常把整段当成「继续推理的材料」原样复述 ——
       这次实测（deepseek-v4-flash · thinking disabled）两种提示词都会把混合中英的思考
       原样吐回，所以卡口放在 system，正文单独一条 user，不留「接着往下写」的余地。 */
    const sysMsg = c.strict
      ? "You are a translation engine. Translate the user message into Simplified " +
        "Chinese (if it is already Chinese, translate it into English). Output ONLY the " +
        "translation: never repeat or quote the source, never explain, never describe the " +
        "task, never answer questions contained in the text, and do not wrap the whole " +
        "answer in code fences. Keep the Markdown formatting (headings, paragraphs, lists, " +
        "tables, code blocks) exactly as in the source."
      : "你是翻译引擎。把用户消息里的模型思考过程忠实翻译成简体中文（若原文已是中文，" +
        "则翻译成地道的英文）。只输出译文本身：不要复述原文、不要添加解释、" +
        "不要描述任务、不要回答文中的问题、不要用代码块把整篇包裹起来。" +
        "保持原有的分段与条目结构与 Markdown 格式（标题 / 段落 / 列表 / 表格 / 代码块），" +
        "术语按业界通用译法。";
    const spec = {
      provider: cProv,
      kind: "text",
      model: c.model,
      temperature: c.strict ? 0 : 0.2,
      /* 无思考：off ⇒ thinking disabled（main.js applyTextThinkingEffort） */
      effort: "off",
      size: "",
      maxTokens: c.strict ? maxTok : Math.min(maxTok, 8192),
      prompt: body,
      chatMessages: [
        { role: "system", content: sysMsg },
        { role: "user", content: body },
      ],
      texts: [],
      images: [],
      refImage: "",
    };
    tried++;
    try {
      const r = await apiCallTextStream(spec, null, null);
      const out = String((r && r.text) || "").trim();
      if (!out) throw new Error(I18n.t("模型未返回译文"));
      /* 校验：模型常常把原文原样吐回来（或只回「以下是翻译：」）——
         这种必须重试，绝不能当成功缓存，否则用户看到「译文」仍是原文。 */
      if (!dshXlateLooksTranslated(src, out)) {
        lastOut = out;
        lastErr = new Error(I18n.t("翻译质量校验未通过（模型仍在输出原文）"));
        continue;
      }
      if (store[key] === it) {
        it.status = "done";
        it.text = out;
        it.ts = Date.now();
        it.model =
          String(c.model || "") +
          (i > 0 ? "（第 " + (i + 1) + " 次尝试）" : "");
      }
      break;
    } catch (e) {
      lastErr = e;
      const em = String((e && e.message) || e || "");
      /* 用户主动取消 / 请求被中止：不再往下试，直接落 error */
      if (/abort|cancel|取消|已终止/i.test(em)) break;
      /* 403「not eligible」= 这家服务商 / 这个套餐没买到该模型（实测阿里云百炼 Token
         Plan 域名对所有模型都回它）。同一家的其它档与更强档必然同结果 → 不再白试，
         弹窗问用户是否换一个模型（不改用户没答应的配置，也不静默降级）。 */
      if (dshAccessDeniedText(em)) {
        lastErr = e;
        if (!asked) {
          asked = true;
          const sw = await dshXlateAskSwitchModel(cRoute, c.model, em, scopeId);
          if (store[key] !== it) return;
          if (sw) {
            const np = dshXlatePick(sw.route, sw.model);
            if (np.prov) {
              pick = np;
              it.model = np.model;
              cands = dshTranslateCandidates(np.route, np.model, scopeId);
              i = -1; /* 换家后从候选链第 1 档重来 */
              continue;
            }
            lastErr = new Error(
              I18n.t("换模型失败：该服务商没有可用的 API Key"),
            );
          }
        }
        break;
      }
    }
  }
  if (store[key] === it && it.status !== "done") {
    it.status = "error";
    it.error =
      (lastErr && lastErr.message ? lastErr.message : String(lastErr || I18n.t("翻译失败"))) +
      (lastOut
        ? "｜模型仍返回原文，已重试 " + Math.max(0, tried - 1) + " 次"
        : "");
    /* 被拒的那一版留在项上：用户能在译文框里看到「模型到底回了什么」，
       不必靠猜（本次需求的现场就是这个提示，看不到返回内容无从判断）。 */
    it.raw = lastOut;
  }
  if (store[key] === it) {
    paint(it);
    /* 翻完切到「译文」标签页（本次需求：上方 tabs，原文 / 译文各占一页，不再上下两框叠着看） */
    if (it.status === "done") dshThinkPopSwitchTab(scopeId, segKey, "xlate");
    /* 弹窗也画着同一条译文：把它那一页就地换掉（弹窗可能已被重画，按 DOM 找） */
    try {
      dshThinkPopPaintXlate(scopeId, segKey);
    } catch (_) {}
  }
}
/* 思考段右侧小按钮。本次需求后它只活在思考弹窗里（会话里那一行摘要条不再挂按钮），
   stopPropagation 仍然全留着：弹窗里的按钮祖先链上还有可点的行 / 宿主，别让一次
   点击顺带把窗关了。 */
function dshThinkTranslateBtn(text, scopeId, segKey, sig) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "dsh-think-xlate";
  const it = dshThinkTransItem(scopeId, segKey);
  b.textContent = it && it.status === "pending" ? I18n.t("翻译中…") : I18n.t("翻译");
  if (it && it.status === "pending") b.disabled = true;
  if (it && it.status === "done") b.classList.add("on");
  b.title =
    it && it.status === "error"
      ? String(it.error || I18n.t("翻译失败"))
      : I18n.t("用该会话自己的模型（无思考）翻译这段思考");
  b.addEventListener("mousedown", (ev) => ev.stopPropagation());
  b.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (it && it.status === "pending") return;
    dshTranslateThinking(b, scopeId, segKey, String(text || ""), sig);
  });
  b.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" || ev.key === " " || ev.key === "Spacebar") {
      ev.preventDefault();
      ev.stopPropagation();
    }
  });
  return b;
}
/* 译文那一页：译文块（.dsh-seg-xlate 自己就是那个框）写在栏头下方的正文位里。
   一次只画一页（本次需求）：页由 dshThinkPopPaintXlate 按需建 / 按需收，
   建完切页由 dshThinkPopApplyTab 收口（用户正在看原文时翻译悄悄翻完也不抢焦点，
   是用户自己点了「翻译」才切过去 —— 见 dshTranslateThinking）。
   译文页按 DOM 序排在原文页**之前**（与 tabs 上「译文 · 原文」的排法一致）。 */
function dshThinkPopPaintXlate(scopeId, segKey) {
  const root = document.querySelector(
    '.dsh-think-pop[data-xkey="' + String(dshThinkTransKey(scopeId, segKey)) + '"]',
  );
  if (!root) return null;
  let col = root.querySelector('.dsh-think-pop-col[data-think-pop="xlate"]');
  const r = dshThinkTranslateRow(scopeId, segKey);
  if (!r) {
    if (col && col.parentNode) col.parentNode.removeChild(col);
    dshThinkPopApplyTab(root, "src");
    return null;
  }
  if (!col) {
    /* 建译文页 + 兜底补 tabs 上那一枚「译文」标签（正常路径上它由 dshThinkPopTabsEl
       常驻建在「原文」左边；这里只在别处漏建时补，且一律插到「原文」之前，不排到后面去） */
    const built = dshThinkPopCol(root, "xlate", I18n.t("译文"));
    col = built.col;
    /* 页一律插到原文页**之前**：tabs 与页的左右次序要一致（译文在左）。
       锚点取原文页（不用「译文页的后一个兄弟」——刚 append 出来的译文页后面没东西，
       那种写法在「原文页还没建」时会把次序留在后面）。 */
    const srcCol = root.querySelector('.dsh-think-pop-col[data-think-pop="src"]');
    if (srcCol) root.insertBefore(col, srcCol);
    const bar = root.querySelector(".dsh-think-pop-tabs");
    if (bar && !bar.querySelector('[data-think-tab="xlate"]')) {
      const srcTab = bar.querySelector('[data-think-tab="src"]');
      const tb = dshThinkPopTabBtn(root, "xlate", I18n.t("译文"));
      if (srcTab) bar.insertBefore(tb, srcTab);
      else bar.appendChild(tb);
    }
  }
  const paneEl = col.querySelector(".dsh-think-pop-pane");
  if (!paneEl) {
    dshThinkPopApplyTab(root, "src");
    return col;
  }
  paneEl.textContent = "";
  paneEl.appendChild(r);
  /* 页建 / 换之后定页：用户自己挑过页（root.dataset.thinkTabUser）就听用户的，
     否则译文已成形就直接把用户带到译文页（不用再自己点一次标签） */
  const it = dshThinkTransItem(scopeId, segKey);
  const want =
    root.dataset.thinkTabUser === "1"
      ? root.dataset.thinkTab === "xlate"
        ? "xlate"
        : "src"
      : it && it.status === "done"
        ? "xlate"
        : "src";
  dshThinkPopApplyTab(root, want);
  return col;
}
/* 用户自己点了某一枚标签：记下来，之后译文刷新不再把页抢走 */
function dshThinkPopMarkUserTab(root) {
  if (root) root.dataset.thinkTabUser = "1";
}
/* 弹窗当前在哪一页（原文 / 译文）。切页 = 只动 class 与 .on，
   每一页的滚动位置各由自己那个框保存，来回切不互相干扰。 */
function dshThinkPopApplyTab(root, which) {
  if (!root) return "";
  const tab = which === "xlate" && root.querySelector('.dsh-think-pop-col[data-think-pop="xlate"]')
    ? "xlate"
    : "src";
  root.dataset.thinkTab = tab;
  const cols = root.querySelectorAll(".dsh-think-pop-col");
  for (const c of cols) c.classList.toggle("on", c.dataset.thinkPop === tab);
  const tabs = root.querySelectorAll(".dsh-think-pop-tab");
  for (const b of tabs) b.classList.toggle("on", b.dataset.thinkTab === tab);
  return tab;
}
/* 翻完就地切到译文页（没有译文页时留在原文页，不硬切到空白） */
function dshThinkPopSwitchTab(scopeId, segKey, which) {
  const root = document.querySelector(
    '.dsh-think-pop[data-xkey="' + String(dshThinkTransKey(scopeId, segKey)) + '"]',
  );
  if (!root) return "";
  return dshThinkPopApplyTab(root, which);
}

/* ── 思考弹窗（本次需求 · 拷问共识 + 本轮调整）──────────────────────────────
   原来会话里的思考段是 <details> 下拉：展开后正文被限高框在自己的小滚动区里，
   会话本身也跟着被顶长 —— 用户口径「移除思考下拉，改为点击思考条目弹窗，
   避免文字滚动影响浏览」。
   现在的形态：会话里只留一行摘要条（思考 · N 字 + 强度进度条），点它开一只**居中弹窗**
   （应用现有 #overlay：近全屏宽幅、正文区各自独立滚动、✕ / Esc 关；最小化已下线）。
   本轮调整（用户口径，别再改回去）：
     · 窗里**上方是一排 tabs：译文 / 原文**，一次只显示一页，两页各自独立滚动 ——
       不再把译文框叠在原文框下面（用户口径：「出现上方一个 tabs 分别为原文和译文，
       而不是合并在一起」）；
     · **「译文」那枚排在左端、「原文」挨着它在右**（本轮用户口径：「译文 tab 放在
       左侧原文（挨着）」）：两枚标签都常驻（窗一开就是「译文 原文」，用户还没点翻译
       也看得见译文页在哪）；**译文页**仍按需建 —— 没译文时不建页、标签点了也切不过去
       （dshThinkPopPaintXlate 按需建 / 按需收），正文写在译文页栏头下方的框里 ——
       旧写法把译文框插进栏头、又在正文区画一次，用户看到的是多出来的两个框；
     · 「复制 / 翻译」挂在 tabs 行右侧（两页共用一套操作）；
     · 翻译仍走该会话自己的模型 + 按段缓存 + 译文校验那套，状态一并留在弹窗里；
       **点「翻译」翻完即自动切到「译文」页**（本轮用户口径），用户自己挑过页之后
       不再抢焦点。
   每次只开一个（#overlay 是全应用独一份的宿主）；不记忆用户拖改的尺寸。 */
let _dshThinkPop = null;
function dshThinkPopClose() {
  _dshThinkPop = null;
  try {
    if (typeof closeOverlay === "function") closeOverlay();
  } catch (_) {}
}
/* 一页 = 栏头（标题 + 工具位）+ 正文框（自己滚）。译文那一页只在有译文时建
   （按 DOM 序排在原文页之前）；原文页是 tabstrip 上「原文」那一枚标签对应的页，默认显示。 */
function dshThinkPopCol(root, which, label) {
  const col = document.createElement("div");
  col.className = "dsh-think-pop-col dsh-think-pop-col-" + which;
  col.dataset.thinkPop = which;
  const head = document.createElement("div");
  head.className = "dsh-think-pop-head";
  const t = document.createElement("span");
  t.className = "dsh-think-pop-title";
  t.textContent = label;
  head.appendChild(t);
  const tools = document.createElement("span");
  tools.className = "dsh-think-pop-tools";
  head.appendChild(tools);
  col.appendChild(head);
  const paneEl = document.createElement("div");
  paneEl.className = "dsh-think-pop-pane";
  paneEl.dataset.thinkPop = which;
  col.appendChild(paneEl);
  root.appendChild(col);
  return { col, tools, paneEl };
}
/* 上方 tabs（本次需求）：译文 / 原文各占一页，不再把译文框叠在原文框下面。
   结构：.dsh-think-pop-tabs（tabs + 右侧工具位，复制 / 翻译挂这里 —— 两页共用一套操作）
          └─ button.dsh-think-pop-tab[data-think-tab="xlate|src"]
   本轮口径（用户口径，别再改回去）：**「译文」那枚在左、「原文」挨着它在右**
   （两枚都常驻：窗一开就是「译文 原文」的排法，用户点翻译前就看得见译文页在哪）。 */
/* tabs 上那一枚「译文」标签：常驻左端。按钮本身不认「有没有译文」——
   页的建 / 收由 dshThinkPopPaintXlate 管（没译文就不建页，标签点了也只是不出页）。 */
function dshThinkPopTabBtn(root, which, label) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "dsh-think-pop-tab";
  b.dataset.thinkTab = which;
  b.textContent = label;
  b.addEventListener("mousedown", (ev) => ev.stopPropagation());
  b.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    dshThinkPopMarkUserTab(root);
    dshThinkPopApplyTab(root, which);
  });
  return b;
}
function dshThinkPopTabsEl(root) {
  const bar = document.createElement("div");
  bar.className = "dsh-think-pop-tabs";
  /* 顺序就是 DOM 序：先「译文」后「原文」（译文挨着原文，且在它左边） */
  bar.appendChild(dshThinkPopTabBtn(root, "xlate", I18n.t("译文")));
  bar.appendChild(dshThinkPopTabBtn(root, "src", I18n.t("原文")));
  const tools = document.createElement("span");
  tools.className = "dsh-think-pop-tabs-tools";
  bar.appendChild(tools);
  root.appendChild(bar);
  return { bar, tools };
}
function openDshThinkPop(desc) {
  const d = desc || {};
  const txt = String(d.text || "");
  if (!txt.trim()) return;
  const scopeId = String(d.scopeId || "");
  const segKey = d.segKey == null ? "" : String(d.segKey);
  if (typeof openOverlay !== "function") return;
  openOverlay(dshThinkSumLabel(txt.length));
  const box = document.getElementById("overlay");
  const shell = box ? box.querySelector(".overlay-box") : null;
  if (shell) shell.classList.add("dsh-think-pop-box");
  const body = document.getElementById("ovBody");
  if (!body) return;
  body.innerHTML = "";
  const root = document.createElement("div");
  root.className = "dsh-think-pop";
  root.dataset.xkey = dshThinkTransKey(scopeId, segKey);
  /* 本次需求：窗是「原文 / 译文两页」的形态 —— 把上一只窗（上一段思考）留下的
     「用户自己挑过页 / 当前在哪一页」清干净，新窗一律先落在原文页 */
  root.dataset.thinkTabUser = "0";
  root.dataset.thinkTab = "src";

  /* 上方 tabs（本次需求）：译文 / 原文各占一页 —— tabs 上「译文」在左、「原文」挨着它
     在右，两枚都常驻（本轮用户口径）；页仍按需 —— 原文页是默认页，没译文时窗里
     只有原文一页。复制 / 翻译两枚操作挂在 tabs 行右侧（两页共用一套，不再分别挂各自栏头）。 */
  const bar = dshThinkPopTabsEl(root);

  /* 原文页：栏头 = 「思考原文」+ 时刻；正文 = Markdown，自己滚 */
  const left = dshThinkPopCol(root, "src", I18n.t("思考原文"));
  const md = document.createElement("div");
  md.className = "dsh-think-pop-md md-viewer-doc";
  md.innerHTML = dshThinkMdHtml(txt);
  left.paneEl.appendChild(md);
  if (d.at || d.meta) {
    const meta = document.createElement("div");
    meta.className = "dsh-think-pop-meta";
    meta.textContent = [d.meta, d.at ? formatMsgTimeSec(d.at) : ""]
      .filter(Boolean)
      .join(" · ");
    if (meta.textContent) left.tools.appendChild(meta);
  }
  const cp = document.createElement("button");
  cp.type = "button";
  cp.className = "dsh-think-xlate";
  cp.textContent = I18n.t("复制");
  cp.title = I18n.t("复制这段思考原文到剪贴板");
  cp.onclick = () => {
    const done = () => {
      cp.textContent = I18n.t("已复制");
      setTimeout(() => {
        cp.textContent = I18n.t("复制");
      }, 1200);
    };
    dshClipboardWrite(txt)
      .then((r) => (r && r.ok === false ? toast(appClipboardFailureText(r), "err") : done()))
      .catch((err) =>
        toast(appClipboardFailureText({ error: (err && err.message) || "" }), "err"),
      );
  };
  bar.tools.appendChild(cp);

  /* 翻译按钮同一行：点它翻完由 dshTranslateThinking 自动切到「译文」页
     （那枚标签常驻在左，页由 dshThinkPopPaintXlate 在那时建出来） */
  const first = dshTranslateModel(scopeId);
  const btn = dshThinkTranslateBtn(txt, scopeId, segKey, txt);
  if (!first || !first.prov) {
    btn.disabled = true;
    btn.title = I18n.t("未找到可用文本服务商（请在设置 · API/配置中配置并填写 API Key）");
  }
  bar.tools.appendChild(btn);

  body.appendChild(root);
  /* 已经翻过（缓存命中 / 正在翻）：译文页照原样建出来；译文已成形就直接停在译文页，
     否则停在原文页。这一笔必须挂在 **root 进文档之后** —— dshThinkPopPaintXlate 是按
     `.dsh-think-pop[data-xkey=…]` 从文档里找回这只窗的，root 还捏在手上时它找不到窗
     （旧写法就在这里白调一次：缓存命中回窗时译文页始终建不出来，定页由这一次 paint
     末尾的 dshThinkPopApplyTab 收口，见 dshThinkPopPaintXlate）。 */
  dshThinkPopPaintXlate(scopeId, segKey);
  const foot = document.getElementById("ovFoot");
  if (foot) {
    const close = document.createElement("button");
    close.className = "mini primary";
    close.textContent = I18n.t("关闭");
    close.onclick = () => dshThinkPopClose();
    foot.appendChild(close);
  }
  _dshThinkPop = { scopeId: scopeId, segKey: segKey, text: txt };
}

/* ── 思考强度进度条（本次需求 · 本轮密度减半 + 只有满格到红）────────────────────
   会话那一行原本写「◉ 思考 · N 字」：符号去掉，字数右侧补一条**小竖格**进度条
   （像游戏里的电量格），用格数与颜色表达这段思考有多长。
   格数口径（别再改回去）：按**对数**算 —— 100 字 = 1 格、100000 字 = 满格，
   log10 在 100..100000 上线性插值后四舍五入。旧写法是「四档各 5 格」的阶梯（用户报
   「档位错误」：字数差十倍格数却只差 5 格、短思考一上来就亮掉 1/4 条），上一版已改成
   20 格对数；上一版再 ×10 到 200 格；**本轮用户口径：降低一倍的格子密度 → 100 格**
   （只动密度，对数分格口径一个字没动），每格 3px 上下，仍比 20 格细 ——
   相邻档字数看得出差别（脚本 test/smoke-think.js 有实跑断言：格数 ∈ 1..100、随字数单调不减）。
   颜色口径（本轮用户口径）：**连续渐变 · 绿 → 橙 → 红，且只有满格才到红**。旧口径是四段跳变
   （1–5 绿 / 6–10 黄 / 11–15 橙 / 16–20 红），段与段是硬边界，看着像「四档」而不是
   一条刻度；上一版改成「按**亮格在亮段里的位置**插值」—— 用户随即报「变色有误，满格才是
   红色，而非任何字数都是绿到红」：亮段从绿一直铺到红，几百字也顶着一截红，颜色就不像刻度了。
   现在的口径：**亮段顶端色由「条有多满」定**（F = count / 格子总数 经**平方**压到三色渐变上：
   F=0.5 只到 0.25、F=0.9 到 0.81、**只有 F=1 才到端点的红**），
   亮段内部再按亮格自己的相对位置（i/(count-1) × 顶端比例）从端点绿插到该顶端色 ——
   ⇒ 第 1 格恒绿、满格时末格正红、不满格时红只可能出现在最后那一点上。
   三只端点色**只认主题令牌**（--think-bar-done-from/mid/to，真值写在 css/dsh.css 的
   .dsh-think-meter 上），JS 运行时读回来做 sRGB 插值 —— 深浅两套主题各取自己那一份，
   JS 里没有一个硬编码色值（fallback 只兜「样式还没上 / 元素不在文档里」这一种情况）。
   刻度数字不写在条上（那一行只有 10.5px 高，节点内会话更窄），含义放在 tooltip 里。
   性能口径（用户明确要求「不要因为这个改动占用系统资源」）：
    · 格子数**恒定 DSH_THINK_BAR_CELLS**、一次建好，宽度交给 flex —— 不挂 ResizeObserver、
      不算宽度、也不量格子宽度（50 格只是一次 appendChild 循环）；
    · 流式刷新只在**格数变了**时才动 DOM（dshThinkBarPaint 里先比再写）：一次写亮格的
      .on 与 background，格数没变就地 return —— 逐字刷新不重建格子、不整表重绘；
    · 字数文字照旧每次刷新（那本来就要改一个 textContent）。
   历史（别再踩）：上一版把颜色档类 tb-tN 贴在**行** button 上、填充表却锚在
   .dsh-think-meter 上，两边错位 ⇒ 填充表一条都没命中，格子全落暗底，用户看到的是
   「无论多少字都满格且灰」。现在 .on 与渐变色都写在格子自己身上，锚点错位不可能再发生。 */
const DSH_THINK_BAR_CELLS = 50;
/* 渐变三只端点色（绿 → 橙 → 红）的令牌名：真值在 css/dsh.css 的 .dsh-think-meter 上 */
const DSH_THINK_BAR_DONE = {
  from: "--think-bar-done-from",
  mid: "--think-bar-done-mid",
  to: "--think-bar-done-to",
  fallback: { from: "#5fd68a", mid: "#ff8f2e", to: "#ff5f56" },
};
/* 颜色文本 → [r,g,b]：认 #rgb / #rrggbb / rgb()·rgba()，认不出就回落 fallback（不抛、不留空色） */
function dshThinkRgbOf(raw, fallback) {
  const s = String(raw || "").trim();
  let m = /^#([0-9a-f]{3})$/i.exec(s);
  if (m)
    return [
      parseInt(m[1][0] + m[1][0], 16),
      parseInt(m[1][1] + m[1][1], 16),
      parseInt(m[1][2] + m[1][2], 16),
    ];
  m = /^#([0-9a-f]{6})$/i.exec(s);
  if (m)
    return [
      parseInt(m[1].slice(0, 2), 16),
      parseInt(m[1].slice(2, 4), 16),
      parseInt(m[1].slice(4, 6), 16),
    ];
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(s);
  if (m) return [Math.round(+m[1]), Math.round(+m[2]), Math.round(+m[3])];
  return dshThinkRgbOf(fallback, "#5fd68a");
}
/* 通道级线性插值（a→b，t 夹在 0..1），拼回 "rgb(r,g,b)"；四舍五入保证 t=1 原样落到端点色
   （0.5 向上取，不然 86.5 会被截成 86、与令牌写下的 #ff5f56 差 1） */
function dshThinkMixRgb(a, b, t) {
  const k = t < 0 ? 0 : t > 1 ? 1 : t;
  const mix = (i) => Math.floor(a[i] + (b[i] - a[i]) * k + 0.5);
  return "rgb(" + mix(0) + "," + mix(1) + "," + mix(2) + ")";
}
/* 三只端点色之间的渐变取色：t ∈ 0..1，绿 → 橙（t=0.5）→ 红（t=1） */
function dshThinkRampAt(t, m) {
  const k = t < 0 ? 0 : t > 1 ? 1 : t;
  return k <= 0.5
    ? dshThinkMixRgb(m.from, m.mid, k * 2)
    : dshThinkMixRgb(m.mid, m.to, (k - 0.5) * 2);
}
/* 第 i 格（0 基）在**已点亮 count 格**里的颜色 —— 本轮用户口径「满格才是红色」：
   ① 亮段**顶端**（第 count 格）的颜色 = 三色渐变里「条有多满」对应的那一点，
      由 dshThinkFillAt(count, 总数) 给出 —— 满格 F=1 → 正好端点红，
      半满只到渐变的 0.25（绿）、九成满到 0.81（偏橙红），
      几百字的短思考整段都在绿→橙之间，不会顶着红；
   ② 亮段内部按亮格自己所在的比例（i/(count-1) × 顶端比例）从绿插到该顶端色 ——
      不满格时**不可能有哪一格等于端点红**（顶端色本身就不是端点红）。
   ⇒ 第 1 格恒绿；只有 count 顶满 DSH_THINK_BAR_CELLS 时末格才落到端点红。 */
function dshThinkFillAt(count, total) {
  const cnt = count > 0 ? count : 1;
  const tot = total > 0 ? total : cnt;
  let f = cnt / tot;
  if (f > 1) f = 1;
  /* 平方：把「有多满」压慢，红线只留在最右端（满格才到 1，九成满才 0.81） */
  return Math.pow(f, 2);
}
function dshThinkCellColor(i, count, n, m) {
  const cnt = count > 0 ? count : 1;
  const tot = n > 1 ? n : cnt;
  const peak = dshThinkFillAt(cnt, tot);
  const span = cnt > 1 ? cnt - 1 : 1;
  const pos = (i <= 0 ? 0 : i / span) * peak;
  return dshThinkRampAt(pos > peak ? peak : pos, m);
}
/* 条上三只端点色的真值：从 .dsh-think-meter 读回（深浅主题各取各的）；
   读不到就用 fallback —— 渐变照旧画得出来，不会出现「满格无色」。 */
function dshThinkBarRamp(bar) {
  const fb = DSH_THINK_BAR_DONE.fallback;
  let cs = null;
  try {
    cs = typeof getComputedStyle === "function" ? getComputedStyle(bar) : null;
  } catch (_) {
    cs = null;
  }
  const pick = (name, back) => (cs && cs.getPropertyValue ? cs.getPropertyValue(name) : "") || back;
  return {
    from: dshThinkRgbOf(pick(DSH_THINK_BAR_DONE.from, ""), fb.from),
    mid: dshThinkRgbOf(pick(DSH_THINK_BAR_DONE.mid, ""), fb.mid),
    to: dshThinkRgbOf(pick(DSH_THINK_BAR_DONE.to, ""), fb.to),
  };
}
/* 记已点亮的格数：没记过（undefined）或与本次不同才动 DOM（首绘必然写一次） */
const DSH_THINK_BAR_CELLS_ON = new WeakMap();
function dshThinkBarEl() {
  const bar = document.createElement("span");
  /* 类名用 meter（不是 bar）：旧的折叠条最右端按钮用过 `.dsh-think-bar` 这个选择器，
     回归里有一条「旧下拉整套已删」就钉着它 —— 新元素别去撞那个名字。 */
  bar.className = "dsh-think-meter";
  bar.setAttribute("aria-hidden", "true");
  /* 条本身不接鼠标：整行仍是「点一下开弹窗」，落在这里就不会抢走点击 */
  bar.style.pointerEvents = "none";
  for (let i = 0; i < DSH_THINK_BAR_CELLS; i++) {
    const c = document.createElement("i");
    c.className = "dsh-think-meter-cell";
    bar.appendChild(c);
  }
  return bar;
}
/* 字数 → 对数格数（1..DSH_THINK_BAR_CELLS）：100 字 = 1 格、100000 字 = 满格（50 格）；
   中间按 log10 在 100..100000（即 log 2..5）上线性插值后四舍五入 —— 本轮 50 格（密度再减半），
   1 格 ≈ 1.20 倍字数，长思考不会被早早顶满、短思考也不会一上来就亮掉 1/3 条。
   边界口径：≤100 一律 1 格（有思考就亮一格，不出现空条）、≥100000 直接满格
   （不引「+」号等新文案）。 */
function dshThinkCellsOf(n) {
  const v = Number(n) > 0 ? Number(n) : 0;
  if (v <= 100) return 1;
  if (v >= 100000) return DSH_THINK_BAR_CELLS;
  const t = (Math.log10(v) - 2) / 3;
  const cells = Math.round(1 + t * (DSH_THINK_BAR_CELLS - 1));
  return Math.max(1, Math.min(DSH_THINK_BAR_CELLS, cells));
}
/* 点亮前 count 格并给它们按位置铺渐变（绿 → 橙 → 红，只有满格到红），其余压回暗底；
   同一个格数重复调用直接 return —— 长思考逐字刷新时格数只变几十次，
   每次也只写亮格那一小段的 .on 与 background（不重建格子、不整表重绘）。 */
function dshThinkBarPaint(bar, n) {
  if (!bar || !bar.classList) return;
  const count = dshThinkCellsOf(n);
  if (DSH_THINK_BAR_CELLS_ON.get(bar) === count) return;
  DSH_THINK_BAR_CELLS_ON.set(bar, count);
  const cells = bar.children || [];
  const ramp = dshThinkBarRamp(bar);
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    if (!c || !c.classList) continue;
    const on = i < count;
    c.classList.toggle("on", on);
    c.style.background = on ? dshThinkCellColor(i, count, DSH_THINK_BAR_CELLS, ramp) : "";
  }
}
/* 那一行刻度（对数分格的读法）：条上不写数字，含义放在 tooltip 里 */
const DSH_THINK_SCALE_TIP = "刻度：100 · 1千 · 1万 · 10万（对数分格：100 字 = 1 格，10 万字 = 满格）";
/* 摘要行的字数文案（历史渲染 / 流式就地刷新 / 弹窗标题三处同一份）
   本轮用户口径：字数后面那个「字」去掉 —— 它是全角字符，会让尾部宽度随字数变化，
   条也跟着漂（与「数字单独定宽」同一个目的：把这一行的宽度全部钉死）。 */
function dshThinkSumLabel(n) {
  return I18n.t("思考 · ") + n;
}
/* 字数的数字那一层（本次修复「上下不对齐」）：独立成一层并用 CSS 定宽（.dsh-think-num），
   否则 100 与 1000 差一个字符宽，右侧强度条就跟着横移一个字符位、逐行参差。
   宽度口径只写在 renderer/css/dsh.css 的 .dsh-think-num 里。 */
function dshThinkNumEl(n) {
  const num = document.createElement("span");
  num.className = "dsh-think-num";
  num.textContent = String(n);
  return num;
}
/* 摘要条文案装进容器：前缀 + 定宽数字（后缀「字」本轮已去掉 —— 见 dshThinkSumLabel） */
function dshThinkSumFill(labelEl, n) {
  if (!labelEl) return;
  labelEl.textContent = "";
  labelEl.appendChild(document.createTextNode(I18n.t("思考 · ")));
  labelEl.appendChild(dshThinkNumEl(n));
}
/* 就地刷新用：能拿到定宽数字层就只改它，拿不到（老结构 / 被换过）才回落整层重填 */
function dshThinkSumSet(rowEl, n) {
  const labelEl = rowEl ? rowEl.querySelector(".dsh-think-sum-txt") : null;
  if (!labelEl) return false;
  const numEl = labelEl.querySelector(".dsh-think-num");
  if (numEl) {
    const s = String(n);
    /* 同一个字数别重复写 textContent（流式刷新的每一帧都会走到这里） */
    if (numEl.textContent !== s) numEl.textContent = s;
    return true;
  }
  dshThinkSumFill(labelEl, n);
  return true;
}
/* 会话里那一行思考摘要条（历史消息与运行中同一形态）：
   思考 · N 字 + 强度进度条 + 左端时刻，整行可点 → 弹窗；hover 出「点击打开」的提示。 */
function dshThinkRowEl(desc) {
  const d = desc || {};
  const txt = String(d.text || "");
  if (!txt.trim()) return null;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "dsh-seg dsh-seg-think dsh-think-row";
  btn.title =
    I18n.t("点击打开思考弹窗（上方为译文 / 原文两个标签页，原文按 Markdown 阅读模式显示）") +
    " · " +
    I18n.t(DSH_THINK_SCALE_TIP);
  const txtEl = document.createElement("span");
  txtEl.className = "dsh-think-sum-txt";
  dshThinkSumFill(txtEl, txt.length);
  btn.appendChild(txtEl);
  const bar = dshThinkBarEl();
  dshThinkBarPaint(bar, txt.length);
  btn.appendChild(bar);
  btn.addEventListener("mousedown", (ev) => ev.stopPropagation());
  btn.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    openDshThinkPop({
      text: txt,
      scopeId: d.scopeId,
      segKey: d.segKey,
      at: d.at,
      meta: d.meta,
    });
  });
  return btn;
}

/* 历史消息的一段 → DOM。工具段按 callId / step 从 m.tools 池里取对应条目，
   取走的从池里移除，剩余（没匹配到的）由调用方补一行 chips 兜底。 */
/* 工具段 ↔ m.tools 的配对口径：历史段渲染与「被窗口裁掉的段对账」共用这一处，
   否则两处口径一歪，被裁的段对应的工具会又从兜底 chips 里冒出来一次。 */
function dshSegToolAt(pool, seg) {
  if (!Array.isArray(pool) || !seg || seg.k !== "tool") return -1;
  for (let i = 0; i < pool.length; i++) {
    const t = pool[i];
    if (!t) continue;
    if (seg.callId) {
      if (String(t.callId) === String(seg.callId)) return i;
    } else if (seg.step != null && t.step === seg.step) return i;
  }
  return -1;
}
/* 上下文注入行（本次需求 · 对齐上游 dsh-client-ui-chat 的 context 行）：
   上游 Chat 在**所有档位**下都不显示普通上下文注入与系统提示行，只在「上下文里发生了
   会改变工具集的变化」时留一行（chat-visibility 口径，见 dsh-client-ui-chat/README.zh.md）。
   文案口径同上游 message.toolAdded / toolRemoved / toolsAdded / toolsChanged：
   工具少就逐个点名（已添加工具：read），多了只报个数（新增 N 个，移除 M 个）。 */
function dshContextText(seg) {
  const names = (seg && seg.names) || {};
  const list = (v) =>
    (Array.isArray(v) ? v : []).map((x) => String(x || "").trim()).filter(Boolean);
  const a = list(names.added);
  const r = list(names.removed);
  if (a.length && r.length)
    return a.length + r.length <= 4
      ? I18n.t("已添加工具：") + a.join("、") + I18n.t("；已移除工具：") + r.join("、")
      : I18n.t("新增 {a} 个，移除 {r} 个", { a: a.length, r: r.length });
  if (a.length)
    return a.length === 1
      ? I18n.t("已添加工具：") + a[0]
      : I18n.t("新增 {n} 个工具", { n: a.length });
  if (r.length)
    return r.length === 1
      ? I18n.t("已移除工具：") + r[0]
      : I18n.t("移除 {n} 个工具", { n: r.length });
  return String((seg && seg.text) || "").trim();
}
function dshContextRowEl(seg) {
  const txt = dshContextText(seg);
  if (!txt.trim()) return null;
  const d = document.createElement("div");
  /* 会话主体不挂轴（竖线只在「轨迹」视图里，见 dshSegTimeEl 上方说明） */
  d.className = "dsh-seg dsh-ctx";
  const label = document.createElement("span");
  label.className = "dsh-ctx-label";
  label.textContent = I18n.t("上下文注入");
  const body = document.createElement("span");
  body.className = "dsh-ctx-text";
  body.textContent = txt;
  d.appendChild(label);
  d.appendChild(body);
  d.title = I18n.t(
    "上下文发生了变化（工具集增删）。普通上下文注入与系统提示按上游口径不显示。",
  );
  return d;
}

/* ── 自动压缩段（任务 3/8 · 上下文压缩的轨迹行）────────────────────────────────
   网关把 compaction/start · summary · end 转成 compaction 帧（app-db.js 的
   traceFeedEvent → tracePush 落成 k:'compact' 段）。这里按 phase 画三态：
     · start   —— 一行「正在压缩上文…」（扫光态，见 css/dsh.css 的 .dsh-compact.run）；
     · summary —— 一行「上下文已自动压缩 · N 条 · 原约 X tok」，点开压缩浮层
                  （摘要正文 + 这次被带走的工具调用，只读）；
     · error   —— 一行「自动压缩失败：…」，不进统计、也不写进会话正文。
   段上的统计只在真有值时才念出来（不拿 0 冒充「压掉了 0 条」）。 */
function dshCompactTokText(n) {
  const v = Number(n) || 0;
  if (!v) return "";
  return typeof dshTokShort === "function" ? dshTokShort(v) : String(v);
}
function dshCompactLabelOf(seg) {
  const n = Math.max(0, Number(seg && seg.shadowedCount) || 0);
  const tok = dshCompactTokText(seg && seg.shadowedTokenCount);
  if (n && tok)
    return I18n.t("上下文已自动压缩 · {n} 条 · 原约 {t} tok", { n: n, t: tok });
  if (n) return I18n.t("上下文已自动压缩 · {n} 条", { n: n });
  return I18n.t("上下文已自动压缩");
}
/* 压缩浮层（自动压缩版）：摘要正文 + 条数 / token 统计 + 这次带走的工具调用。
   与手动压缩的「查看压缩摘要」同一个外观（.compact-pop*），数据全部取自这一段。 */
function openCompactSegPop(seg) {
  if (!seg || typeof openOverlay !== "function") return;
  const txt = String(seg.text || "");
  openOverlay(I18n.t("压缩摘要"));
  const box = document.getElementById("overlay");
  const shell = box ? box.querySelector(".overlay-box") : null;
  if (shell) shell.classList.add("compact-pop-box");
  const body = document.getElementById("ovBody");
  if (!body) return;
  body.innerHTML = "";
  const root = document.createElement("div");
  root.className = "compact-pop";
  const meta = document.createElement("div");
  meta.className = "compact-pop-meta";
  const n = Math.max(0, Number(seg.shadowedCount) || 0);
  const tok = dshCompactTokText(seg.shadowedTokenCount);
  const bits = [I18n.t("自动压缩")];
  if (n) bits.push(I18n.t("压掉 {n} 条消息", { n: n }));
  if (tok) bits.push(I18n.t("原文约 {t} tok", { t: tok }));
  if (seg.at) bits.push(formatMsgTimeSec(seg.at));
  meta.textContent = bits.filter(Boolean).join(" · ");
  root.appendChild(meta);
  const list = Array.isArray(seg.tools) ? seg.tools : [];
  if (list.length) {
    const sec = document.createElement("div");
    sec.className = "compact-pop-tools";
    sec.title = I18n.t("按这次压缩关联到的工具调用，只读");
    const th = document.createElement("div");
    th.className = "compact-pop-tools-head";
    th.textContent = I18n.t("这次压缩带走的工具调用 · {n} 次", { n: list.length });
    sec.appendChild(th);
    const pre = document.createElement("pre");
    pre.className = "compact-pop-tools-body";
    pre.textContent = list
      .map(
        (t) =>
          "[工具] " +
          String((t && t.name) || I18n.t("（未记名）")) +
          "\n" +
          I18n.t("结果") +
          ": " +
          String((t && t.result) || ""),
      )
      .join("\n\n");
    sec.appendChild(pre);
    root.appendChild(sec);
  }
  const pane = document.createElement("div");
  pane.className = "compact-pop-body md-viewer-doc";
  if (txt) {
    try {
      pane.innerHTML =
        typeof dshThinkMdHtml === "function" ? dshThinkMdHtml(txt) : escapeHtml(txt);
    } catch (_) {
      pane.textContent = txt;
    }
  } else {
    pane.textContent = I18n.t("这次压缩没有返回摘要正文");
  }
  root.appendChild(pane);
  body.appendChild(root);
  const foot = document.getElementById("ovFoot");
  if (foot) {
    if (txt) {
      const cp = document.createElement("button");
      cp.type = "button";
      cp.className = "mini";
      cp.textContent = I18n.t("复制");
      cp.title = I18n.t("复制这份摘要到剪贴板");
      cp.onclick = () => {
        const done = () => {
          cp.textContent = I18n.t("已复制");
          setTimeout(() => {
            cp.textContent = I18n.t("复制");
          }, 1200);
        };
        dshClipboardWrite(txt)
          .then((r) => (r && r.ok === false ? toast(appClipboardFailureText(r), "err") : done()))
          .catch((err) =>
            toast(appClipboardFailureText({ error: (err && err.message) || "" }), "err"),
          );
      };
      foot.appendChild(cp);
    }
    const close = document.createElement("button");
    close.className = "mini primary";
    close.textContent = I18n.t("关闭");
    close.onclick = () => closeOverlay();
    foot.appendChild(close);
  }
}
function dshCompactRowEl(seg) {
  if (!seg) return null;
  const phase = String(seg.phase || "start");
  if (phase === "error") {
    const d = document.createElement("div");
    d.className = "dsh-seg dsh-compact err";
    const label = document.createElement("span");
    label.className = "dsh-compact-label";
    label.textContent = I18n.t("自动压缩失败");
    const txt = document.createElement("span");
    txt.className = "dsh-compact-text";
    txt.textContent = String(seg.text || "");
    d.appendChild(label);
    d.appendChild(txt);
    d.title = I18n.t("这次自动压缩没有完成：上面是运行时给出的错误（不进 token 统计）");
    return d;
  }
  /* start 且还没收到 summary / end：扫光态；已收口的 start（没有摘要就结束了）
     退化成一行静态的「压缩过」，不点开浮层（没有正文可看）。 */
  if (phase === "start") {
    const done = Number(seg.doneAt) > 0;
    const d = document.createElement("div");
    d.className = "dsh-seg dsh-compact" + (done ? "" : " run");
    if (!done) {
      const ico = document.createElement("span");
      ico.className = "dsh-compact-ico";
      ico.textContent = "◌";
      d.appendChild(ico);
    }
    const txt = document.createElement("span");
    txt.className = "dsh-compact-text";
    /* 没有摘要就结束（start 收了口但 summary 没到）：不留一条转不动的「正在压缩」 */
    txt.textContent = done
      ? dshCompactLabelOf(seg)
      : I18n.t("正在压缩上文…");
    d.appendChild(txt);
    return d;
  }
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "dsh-seg dsh-compact dsh-compact-btn";
  const ico = document.createElement("span");
  ico.className = "dsh-compact-ico";
  ico.textContent = "▣";
  btn.appendChild(ico);
  const txt = document.createElement("span");
  txt.className = "dsh-compact-text";
  txt.textContent = dshCompactLabelOf(seg);
  btn.appendChild(txt);
  btn.title = I18n.t("点开查看这次压缩的摘要与被带走的工具调用");
  btn.onclick = () => openCompactSegPop(seg);
  return btn;
}

/* ── 时间线里的「⚡插话」项（本次需求）──────────────────────────────────────
   用户口径：插话应当**插入会话中**，而不是排在整段会话的前面或后面。
   做法：插话在它发生的那一刻由 app-db.js 的 tracePush(kind='steer') 落成时间线上的一段，
   段序就是时间序 —— 之前已写出的思考 / 正文就地定稿，之后产生的思考 / 工具 / 正文都排在
   它下面（历史与运行中两条渲染路径共用本函数，见 dshHistSegEl / agentLiveSegsEl）。
   形态：琥珀左轨 + 「⚡插话」小标签 + 用户原话（纯文本、保留换行），配色与消息级 ⚡ 气泡
   （.dsh-msg-steer / .dsh-steer-tag）同一套。
   注意：它是**用户的发言**，所以不折进历史「过程」折叠里（见 histProcSplitOf）。 */
function dshSteerSegEl(seg) {
  const txt = String((seg && seg.text) || "");
  if (!txt.trim()) return null;
  const box = document.createElement("div");
  box.className = "dsh-seg dsh-seg-steer";
  const tag = document.createElement("span");
  tag.className = "dsh-steer-tag";
  tag.textContent = "⚡ " + I18n.t("插话");
  tag.title = I18n.t(
    "这一句是你趁本轮还在跑时插进去的：它按发生的那一刻留在会话里（不是新一轮，也没有被挪到会话首尾）",
  );
  box.appendChild(tag);
  const body = document.createElement("div");
  body.className = "dsh-seg-steer-text";
  body.textContent = txt;
  box.appendChild(body);
  return box;
}
function dshHistSegEl(seg, pool, nodeId, idx, n, showThink, msgAt, policy, tok) {
  if (!seg || !seg.k) return null;
  const pol = policy || null;
  /* 轮内插话：按段序就位（左侧照旧挂它自己的时刻） */
  if (seg.k === "steer") {
    const c = dshSteerSegEl(seg);
    if (c) dshSegTimeAttach(c, seg.at, 0, msgAt, 0);
    return c;
  }
  /* 自动压缩段：按 phase 画三态，左侧同样挂它自己的时刻（与其它段同一口径） */
  if (seg.k === "compact") {
    const c = dshCompactRowEl(seg);
    /* 不挂「本步 token」：压缩自己不是一次模型调用，行内的统计取自段上的
       shadowedTokenCount（见 dshCompactLabelOf），别拿同一步的 token 冒充它 */
    if (c) dshSegTimeAttach(c, seg.at, 0, msgAt, 0);
    return c;
  }
  /* 上下文注入行：同样按段序内联，左侧也挂它自己的时刻（本次需求） */
  if (seg.k === "ctx") {
    const c = dshContextRowEl(seg);
    if (c) dshSegTimeAttach(c, seg.at, 0, msgAt, tok);
    return c;
  }
  if (seg.k === "think") {
    /* 会话「显示思考」关掉时整条不渲染（数据仍在 msg.reasoning / segments 里，打开即见）。
       本次需求：思考不再有下拉开合 —— 只留一行可点的摘要条，点开在弹窗里读。 */
    if (showThink === false) return null;
    const txt = String(seg.text || "");
    if (!txt.trim()) return null;
    /* 段序 × 会话 id 就是这一段思考在缓存里的键（翻译按它缓存）。 */
    const oKey =
      "segthink:" + (nodeId || "") + ":" + (idx == null ? "" : idx) + ":" + n;
    const row = document.createElement("div");
    row.className = "dsh-seg dsh-seg-think-wrap";
    const btn = dshThinkRowEl({
      text: txt,
      scopeId: nodeId,
      segKey: oKey,
      at: seg.at,
    });
    if (!btn) return null;
    row.appendChild(btn);
    /* 左侧挂这一项自己的时刻（段自带 at，老存档回落所属消息时刻）+ 该步的 token 行 */
    dshSegTimeAttach(row, seg.at, 0, msgAt, tok);
    return row;
  }
  if (seg.k === "say" || seg.k === "err") {
    let txt = String(seg.text || "");
    if (seg.k === "err") txt = "⚠ " + txt;
    if (!txt.trim()) return null;
    const d = document.createElement("div");
    d.className =
      "dsh-seg dsh-seg-say" + (seg.k === "err" ? " dsh-seg-err" : "");
    const md = document.createElement("div");
    md.className = "md";
    md.innerHTML = dshMdCached(seg, txt);
    d.appendChild(md);
    dshSegTimeAttach(d, seg.at, 0, msgAt, tok);
    return d;
  }
  if (seg.k === "tool") {
    const at = dshSegToolAt(pool, seg);
    /* 配不上记录也**绝不丢这一项**（本轮修复 · 用户报的「重启后 agent 行为整块消失」）：
       段快照与工具记录是两个来源，老存档 / 轮中快照里存在「有 tool 段、没有记录」的形态，
       过去这里直接 return null —— 于是那些轮次的工具卡全部消失，只剩思考行。
       现在按段自己的 callId / step / 时刻补一条占位记录：卡片照常出现在时间线上，
       名字标「记录缺失」（参数 / 结果本来就没有，不编）。 */
    const t =
      at >= 0
        ? pool.splice(at, 1)[0]
        : {
            callId: seg.callId || "",
            step: seg.step != null ? seg.step : null,
            name: I18n.t("工具调用（记录缺失）"),
            args: "",
            result: null,
            error: null,
            at: Number(seg.at) || 0,
            _noRec: true,
          };
    /* 两层（与思考段**同一口径**，见上方 dshSegTimeAttach 的说明）：
         外层 .dsh-seg-tool-wrap = 时刻栏宿主，**自己不上色**（透明、只让出左侧时刻栏）；
         内层 .dsh-seg-tool      = 视觉盒（2px 青轨 + 淡青底 + 内边距）。
       为什么必须分两层（用户口径「颜色和左侧竖条不该被拉伸到时间的左边，应当与思考一致」）：
       青轨是 border-left、青底是 background，两者都以**元素自己的左边框**为起点 ——
       宿主兼皮肤时这个起点在时刻栏**左边**，于是颜色把时刻一起裹了进去。 */
    const box = document.createElement("div");
    box.className = "dsh-seg dsh-seg-tool";
    /* 段的 2px 左轨与淡底按**工具族**上色（本次需求 · 与轨迹轴上的块同源）：
       青轨 / 淡青底仍是 css/dsh.css 里 `.dsh-seg-tool` 那一条（没族类时的兜底皮肤），
       族类在它之后（src 顺序）把 `--dsh-fam` 说清，于是这一段的轨与底随族换色。 */
    box.classList.add(dshToolFamClassOf(t));
    const chips = document.createElement("div");
    chips.className = "dsh-tools";
    chips.appendChild(dshToolDetailsEl(t, false, nodeId, { expand: !!(pol && pol.expandProcess) }));
    box.appendChild(chips);
    const wrap = document.createElement("div");
    wrap.className = "dsh-seg dsh-seg-tool-wrap";
    wrap.appendChild(box);
    /* 工具项左侧的时刻取**这次调用自己的**真实时刻与耗时（at → doneAt）；
       记录上一条时间都抽不到时，才回落到所属消息时刻。 */
    dshSegTimeAttach(wrap, t && t.at, t && t.doneAt, msgAt, tok);
    return wrap;
  }
  return null;
}
/* live 行：按轨迹段序输出（think → details 折叠 / say → 正文 / tool → chips / err → ⚠）
   opts（可选，只有「次要渲染面」传，见简报区里运行中那一轮）：
     · secondary === true → 这一面是**同一个会话的第二份**渲染（简报区里运行中那一轮）：
       不挂 #agent-stream / #agent-think（那两个 id 是「就地更新落点」，全文档只能有一枚、
       且永远属于原始子 Tab 那一份；次要面照旧写 dataset.segIdx，正文由 dshSegSetStreamText
       按段序就地写 —— 同一个函数、同一段文本，不重渲 markdown）；
       不写「本步 token」（次要面只喂 say / err 段，段序与「步」不对齐，算出来的数是错的）；
       不挂服务端工具块（联网搜索那一条在原始子 Tab 里，搬过来就是第二份）。
   对账口径一个字不变（row._dshItemsRef / row._dshRound / 未回来的工具卡回退起点）。 */
function agentLiveSegsEl(row, st, live, items, opts) {
  const secondary = !!(opts && opts.secondary === true);
  const ownIds = !secondary;
  const tools = Array.isArray(st._liveTools) ? st._liveTools : [];
  const nodeId = live ? live.id : st.id;
  /* 会话「显示思考」开关：live 行与历史消息同一判据（关掉 = 思考段整块不渲染，
     数据照旧随本轮轨迹落进消息存档，见 agentRoundMsgTail）。 */
  const showThink = agentThinkShown(st);
  /* 「完全展开」档：工具卡默认摊开（与历史消息那一支同一条档位判据，见 dshPolicyOfView）——
     本次需求后这一档不再管思考（思考一律收成一行摘要条、点开在弹窗里读）。 */
  const polLive = dshPolicyOfView(dshTranscriptViewFor(st));
  const expandProcess = !!polLive.expandProcess;
  /* 正在增长的思考段未必是尾段：agent 每步「思考 → 工具」，思考段后面还会挂
     tool 段，所以按 tracePush 打的 open 标记认它，而不是认 items 末尾。 */
  const anyOpenThink = items.some((x) => x && x.k === "think" && x.open === true);
  /* ── 一轮**不封顶**（本次需求 · 用户口径「移除该计量的最大个数限制」）─────────────
     原来这里只从最近 AGENT_MAX_VISIBLE_ITEMS（200）条起渲染，前面的段折成一行
     「已折叠更早的运行条目：N」而且运行中展不开 —— 用户看到的就是「只显示最新的几十条」。
     现在全量常驻（与「显示更早内容」那条历史窗口不是一回事：那条是用户手点的分页）。
     不封顶的代价怎么收住：**一段的 DOM 只在它首次出现时建，重绘时复用**（下面的对账口径）
     —— 否则长任务里「每来一帧就把上千段重建一遍」正是卡死的来源。
     索引一律用 items 里的绝对序号：流式就地更新按 dataset.segIdx 找尾段，不能错位。 */
  const round = typeof agentTraceRound === "function" ? agentTraceRound("agent:" + st.id) : null;
  const tokMap =
    !secondary && typeof dshTokStepMapOf === "function" ? dshTokStepMapOf(st) : null;
  const built = Array.isArray(row._dshSegEls) ? row._dshSegEls : null;
  /* 对账（三条全中才敢复用）：
       · 同一份 items 数组（tracePush 就地追加 = 同一个引用；换轮 = traceReset 换新数组）；
       · 同一轮号；
       · 已建段数 ≤ 现在的段数（变少 = 内容换了，整份重建）。
     复用起点**往前退**：
       · 尾段一律重画（它可能在两帧之间变了身份：流式正文刚收口 → 要按 markdown 重画；
         工具卡从「运行中」转「已完成」）；
       · 再往前退到**最早的「还没回来的工具卡」**：并行调用里先发的那个可能迟迟不回，
         而它后面早已追加了别的段 —— 只认尾段的话，它就会一直停在「运行中」（改动前
         每次都整表重绘，所以看不出来）。扫描一次已建段即可（O(段数)，比建 DOM 便宜得多）。
     于是每帧的构建量是 O(新增段数 + 未定稿的工具卡数)，不是 O(总段数)。
     还要清掉上一帧挂在尾段上的那几枚 id（#agent-stream / #agent-think + dataset.segIdx）：
     被复用的段一定不再是尾段，id 留在它身上 = 下一帧的就地更新写错元素（重复 id）。 */
  /* 段 → 工具记录：与下面工具分支**同一份配对口径**（callId 优先，老数据退回落 step） */
  const toolOfSeg = (sg) =>
    !sg || sg.k !== "tool"
      ? null
      : tools.find((x) =>
          sg.callId
            ? String(x.callId) === String(sg.callId)
            : sg.step != null && x.step != null && x.step === sg.step,
        ) || null;
  const reuse =
    !!built && row._dshItemsRef === items && row._dshRound === round && built.length <= items.length;
  let start = 0;
  if (reuse) {
    start = Math.max(0, built.length - 1);
    for (let i = 0; i < start; i++) {
      const sg = items[i];
      if (!sg || sg.k !== "tool") continue;
      const rec = toolOfSeg(sg);
      if (!rec || rec.result || rec.error) continue;
      start = i;
      break;
    }
    const hook = row._dshHookEl;
    if (hook) {
      if (typeof hook.removeAttribute === "function") hook.removeAttribute("id");
      else hook.id = "";
      if (hook.dataset) delete hook.dataset.segIdx;
      row._dshHookEl = null;
    }
    for (let i = start; i < built.length; i++) {
      const el = built[i];
      if (el && el.parentNode === row) row.removeChild(el);
    }
    built.length = start;
  } else {
    row.textContent = "";
    row._dshSegEls = [];
    row._dshHookEl = null;
  }
  const segEls = row._dshSegEls;
  row._dshItemsRef = items;
  row._dshRound = round;
  for (let i = start; i < items.length; i++) {
    const seg = items[i];
    /* 该步的 token（只有「这一步的最后一段」才有；拿不到轮号 / 明细 / 次要面 → null = 不写） */
    const tok =
      !secondary && typeof dshStepTokAt === "function"
        ? dshStepTokAt(items, i, round, tokMap)
        : null;
    if (!seg) {
      segEls[i] = null;
      continue;
    }
    const isLast = i === items.length - 1;
    const streaming =
      seg.k === "think" ? seg.open === true || (isLast && !anyOpenThink) : isLast;
    if (seg.k === "think") {
      /* 「显示思考」关掉：这一项不渲染（数据仍在轨迹与消息存档里，
         再打开开关即整表重绘看回来） */
      if (!showThink) {
        segEls[i] = null;
        continue;
      }
      const txt = String(seg.text || "");
      if (!txt) {
        segEls[i] = null;
        continue;
      }
      const oKey = "segthink:" + (st.id || "") + ":" + i;
      /* 本次需求：不再有 details 下拉开合 —— 一行可点的摘要条，点开在弹窗里读全文。
         仍在增长的那一段挂上旧 id + 段序：重绘前的就地字数刷新与滚动记忆按它们找它。 */
      const box = document.createElement("div");
      box.className = "dsh-seg dsh-seg-think-wrap";
      const btn = dshThinkRowEl({
        text: txt,
        scopeId: st.id,
        segKey: oKey,
        at: seg.at,
      });
      if (!btn) {
        segEls[i] = null;
        continue;
      }
      if (streaming) {
        /* 次要渲染面不挂 id（见函数头 opts）：照旧挂段序，就地更新按段序找它 */
        if (ownIds) btn.id = "agent-think";
        btn.dataset.segIdx = String(i);
        /* 记下这一帧的 id 宿主：下一帧它若被复用（不再是尾段），先把 id 摘掉，
           免得两枚元素同时叫 #agent-think（就地更新会写到错的那一枚上）。 */
        row._dshHookEl = btn;
      }
      box.appendChild(btn);
      /* 这一项的时刻来自**段自己**的 at（app-db.js tracePush 在思考增量到达那一刻记下）——
         不再拿「本轮 / 消息」的时刻冒充本段时刻（见 dshSegTimeEl 的上方口径）。 */
      dshSegTimeAttach(box, seg.at, 0, 0, tok);
      segEls[i] = box;
      row.appendChild(box);
    } else if (seg.k === "say" || seg.k === "err") {
      const d = document.createElement("div");
      d.className =
        "dsh-seg dsh-seg-say" + (seg.k === "err" ? " dsh-seg-err" : "");
      /* 「流式尾段」= 还在逐 token 增长的那一段：只有它走纯文本（省掉每块重渲 markdown）。
         已收口的正文段（say-end 已到，段上 open=false）虽然仍是尾段，但它已经定稿 ——
         必须按 markdown 渲染，否则会话最终答复（按定义就是最后一个正文段）会一直以
         未渲染原文的形态留在屏上，直到本轮整体重绘才变回来（用户看到的「最终答复
         没渲染 md」）。err 段不参与该判定（可能被后续同 step 的错误续写）。 */
      const stillStreaming = streaming && !(seg.k === "say" && seg.open === false);
      if (stillStreaming) {
        /* 正在流的正文段：纯文本 + 旧 id（次要面不挂 id，见函数头 opts），
           text 事件就地更新，避免每块重渲 markdown */
        if (ownIds) d.id = "agent-stream";
        d.dataset.segIdx = String(i);
        d.classList.add("dsh-stream");
        /* 同 #agent-think：记下 id 宿主，下一帧被复用时先摘 id（见上面那段说明） */
        row._dshHookEl = d;
        d.textContent =
          seg.k === "err" && !String(seg.text || "").startsWith("⚠")
            ? "⚠ " + String(seg.text || "")
            : String(seg.text || "");
      } else {
        const md = document.createElement("div");
        md.className = "md";
        md.innerHTML = dshMdCached(
          seg,
          seg.k === "err" ? "⚠ " + String(seg.text || "") : String(seg.text || ""),
        );
        d.appendChild(md);
      }
      /* 这一项自己的时刻（段 at）：**在写完正文之后再挂** —— 时刻栏是元素的第一只子节点，
         上面的 textContent 赋值会把子节点清空一次（就地更新路径另见 dshSegSetStreamText）。
         **空白正文段不挂时刻**（用户口径「移除会话新一轮额外的第一个时间显示，会和第一个
         消息的时间造成重叠」）：模型偶尔先吐一个只有空白的正文增量（"\n" 之类），它成了一段
         零高的 .dsh-seg-say —— 时刻栏却是绝对定位挂在宿主顶上的，于是与下一个段的时刻叠成
         重影。历史路径本来就按 !txt.trim() 直接跳过这种段；这里保留元素（流式就地更新要有
         落点），只是不挂时刻 → 元素回到 :empty（display:none），不占位也不显示时间。 */
      if (seg.k === "err" || String(seg.text || "").trim())
        dshSegTimeAttach(d, seg.at, 0, 0, tok);
      segEls[i] = d;
      row.appendChild(d);
    } else if (seg.k === "tool") {
      const t = tools.find((x) =>
        seg.callId
          ? String(x.callId) === String(seg.callId)
          : seg.step != null && x.step != null && x.step === seg.step,
      );
      if (!t) {
        segEls[i] = null;
        continue;
      }
      /* 两层结构与历史路径一致（见 dshHistSegEl 的 tool 分支）：外层只当时刻栏宿主、
         内层 .dsh-seg-tool 才是青轨 + 淡青底的视觉盒 —— 颜色不裹住左侧时刻。 */
      const box = document.createElement("div");
      box.className = "dsh-seg dsh-seg-tool";
      /* 运行中的这一段同样按工具族上色（与上面历史路径同一份判据，见 dshToolFamClassOf） */
      box.classList.add(dshToolFamClassOf(t));
      const chips = document.createElement("div");
      chips.className = "dsh-tools";
      chips.appendChild(dshToolDetailsEl(t, true, nodeId, { expand: expandProcess }));
      box.appendChild(chips);
      const wrap = document.createElement("div");
      wrap.className = "dsh-seg dsh-seg-tool-wrap";
      wrap.appendChild(box);
      /* 工具项左侧：这次调用自己的真实时刻 + 耗时（结果还没回来就只有发起时刻） */
      dshSegTimeAttach(wrap, t.at || seg.at, t.doneAt, 0, tok);
      segEls[i] = wrap;
      row.appendChild(wrap);
    } else if (seg.k === "compact") {
      /* 自动压缩（任务 3/8）：运行中同样按 phase 内联 —— start 是扫光行，
         summary 转成可点开的统计行，error 是失败提示 */
      const c = dshCompactRowEl(seg);
      segEls[i] = c || null;
      if (c) {
        /* 同历史路径：不挂本步 token（统计在段自己身上） */
        dshSegTimeAttach(c, seg.at, 0, 0, 0);
        row.appendChild(c);
      }
    } else if (seg.k === "ctx") {
      /* 上下文注入行：运行中也照同一份渲染（工具增删随请求头到达，往往还在跑的时候就有） */
      const c = dshContextRowEl(seg);
      segEls[i] = c || null;
      if (c) {
        dshSegTimeAttach(c, seg.at, 0, 0, tok);
        row.appendChild(c);
      }
    } else if (seg.k === "steer") {
      /* 轮内插话（本次需求）：运行中就按段序落在它发生的那一刻 —— 之后来的思考 / 工具 /
         正文都排在它下面，不再被挂到 live 行之后（那正是「插话跑到整段会话后面」的成因） */
      const c = dshSteerSegEl(seg);
      segEls[i] = c || null;
      if (c) {
        dshSegTimeAttach(c, seg.at, 0, 0, 0);
        row.appendChild(c);
      }
    }
  }
  /* 服务端工具块（联网搜索 / 阅读链接）：挂在 live 行**最末尾**（历史消息那一支挂在正文之后）。
     段对账只认 _dshSegEls 里的元素，这一块不在其中，所以每次走这里都「先摘旧的、再挂新的」，
     重绘多少次都只有一条（每帧都会重走本函数）。次要渲染面不挂它（见函数头 opts）：
     那一面只画这一轮的正文，联网搜索那一条留在原始子 Tab 里。 */
  let oldWt = null;
  for (const kid of row.children)
    if (kid && kid.classList && kid.classList.contains("dsh-webtool-live")) oldWt = kid;
  if (oldWt && oldWt.parentNode === row) row.removeChild(oldWt);
  const wtEl = secondary ? null : agentWebToolLiveEl(st);
  if (wtEl) row.appendChild(wtEl);
}
/* ==================== 服务端工具块（联网搜索 / 阅读链接）的渲染 ====================
   数据源：msg.webTools = 上游扩展块**原样**数组，每项 {kind, choiceIndex, data, at}
   （onEvent 攒进 st._webTools → agentRoundMsgTail 带进消息 → 随会话落盘 → 下一轮原样回传）。
   kind 三档，真源是 dsh/gateway/deepseek-web-tools.mjs 的 EXTENSION_KINDS：
     · server-tool-progress：单条进度事件
       {type:"call_started"|"call_completed"|"step_reasoning_done", step,
        call:{type, kind, action, status, sources|page}}；
     · server-tool-calls：收尾账本（一帧一组）
       [{index, reasoning_content, calls:[{type, kind, status, action, sources|page, signature?}]}]
       —— deepseek_read_url 的 call 带 signature：**回传要用，这里只读**；
     · annotations：行内引用区间
       [{type:"url_citation", url_citation:{url, title, start_index, end_index}}]。
   本段只**读**这份数据：摘要、参考来源、逐次调用全部现算，一个字节都不回写（signature 不动）。 */
function dshWebToolFacts(blocks) {
  const out = {
    searches: 0,
    reads: 0,
    deep: false,
    pending: 0,
    sources: [],
  };
  const addSource = (s) => {
    if (!s || !s.url) return;
    const url = String(s.url);
    if (out.sources.some((x) => x.url === url)) return;
    out.sources.push({
      url,
      title: String(s.title || ""),
      site: String(s.site_name || ""),
    });
  };
  /* 逐次调用按 call.id 合并后再数（dshWebToolCards 就是那份合并结果）：上游会把同一次调用
     投递好几帧（started / completed / 收尾账本），一帧一条地数会把「搜索 2 次」说成
     「搜索 4 次」—— 与下面卡片里的张数自相矛盾。 */
  for (const c of dshWebToolCards(blocks)) {
    if (c.read) out.reads++;
    else out.searches++;
    if (c.deep) out.deep = true;
    if (c.pending) out.pending++;
    if (c.url) addSource({ url: c.url, title: c.title });
    for (const r of c.results) addSource({ url: r.url, title: r.title, site_name: r.site });
  }
  for (const b of Array.isArray(blocks) ? blocks : []) {
    if (!b || b.kind !== "annotations") continue;
    for (const a of Array.isArray(b.data) ? b.data : []) {
      const uc = a && a.url_citation;
      /* 行内引用（url_citation）就是「回答里这段话出自哪一条结果」：来源清单按它补一份 */
      if (uc && uc.url) addSource(uc);
    }
  }
  out.total = out.searches + out.reads;
  return out;
}
/* 一行摘要文案：搜索 N 次 · 阅读链接 M 次 · 深度搜索（思考模式） */
function dshWebToolSummaryText(f) {
  const parts = [];
  if (f.searches) parts.push(I18n.t("搜索 {n} 次", { n: f.searches }));
  if (f.reads) parts.push(I18n.t("阅读链接 {n} 次", { n: f.reads }));
  if (f.deep) parts.push(I18n.t("深度搜索（思考模式）"));
  if (!parts.length) parts.push(I18n.t("联网搜索"));
  return I18n.t("联网搜索") + " · " + parts.join(" · ");
}
/* 参考来源那一行：最多 8 条，多出来的折成「+N」。外链一律交宿主系统浏览器打开
   （与应用里其它外链同一口径，见 app-auth.js / app-deepseek.js 的 openExternal）。
   numOf：url → 编号（行内角标用的同一份编号，见 dshWebToolCiteIndex）。有号就带上
   「[n]」，让「正文里第 n 条」与「这里第 n 条」对得上；没有号（老会话 / 无 annotations）
   就照旧只写标题。 */
function dshWebToolSourcesEl(f, numOf) {
  const all = Array.isArray(f && f.sources) ? f.sources : [];
  if (!all.length) return null;
  const row = document.createElement("div");
  row.className = "dsh-webtool-src";
  const cap = document.createElement("span");
  cap.className = "dsh-webtool-src-cap";
  cap.textContent = I18n.t("参考来源");
  row.appendChild(cap);
  const list = all.slice(0, 8);
  list.forEach((s, i) => {
    if (i) row.appendChild(document.createTextNode("　"));
    const a = document.createElement("a");
    a.className = "dsh-webtool-link";
    a.href = s.url;
    /* 标题为空就退回主机名（不写整条 URL：一排链接挤在一起会没法读） */
    let label = String(s.title || "").trim();
    if (!label) {
      try {
        label = new URL(s.url).hostname;
      } catch (_) {
        label = s.url;
      }
    }
    /* 编号：与正文里的行内角标同一份（见 dshWebToolCiteIndex） */
    const num = numOf && typeof numOf.get === "function" ? numOf.get(s.url) : 0;
    const full = (num ? "[" + num + "] " : "") + label;
    a.textContent = full.length > 42 ? full.slice(0, 41) + "…" : full;
    a.title = s.url;
    a.onclick = (e) => {
      e.preventDefault();
      try {
        if (window.api && typeof window.api.openExternal === "function")
          window.api.openExternal(s.url);
      } catch (_) {}
    };
    row.appendChild(a);
  });
  if (all.length > list.length) {
    const more = document.createElement("span");
    more.className = "dsh-webtool-more";
    more.textContent = I18n.t("+{n} 条", { n: all.length - list.length });
    row.appendChild(document.createTextNode("　"));
    row.appendChild(more);
  }
  return row;
}
/* ── 搜索 / 抓取卡片 ────────────────────────────────────────────────────────
   一次服务端工具调用 = 一张卡，全部由 msg.webTools（上游原始扩展块）现算：
     · 搜索卡：查询词 + 命中结果（站点名 / 标题 / 链接），失败态写出 error_code；
     · 抓取卡：URL + 页面标题。
   卡片只是把同一份数据换个读法 —— 一个字段都不写回（signature 还在原处，见上一段注释）。 */
/* 短串：卡片一行只放得下这么多，余下的进 title（悬停看全） */
function dshWtClip(s, n) {
  const t = String(s == null ? "" : s);
  const lim = n > 0 ? n : 42;
  return t.length > lim ? t.slice(0, lim - 1) + "…" : t;
}
/* URL 的主机名：标题 / 站点名都缺时拿它当可见文字（一排链接写整条 URL 没法读） */
function dshWtHostOf(url) {
  try {
    return new URL(String(url)).hostname;
  } catch (_) {
    return String(url == null ? "" : url);
  }
}
/* 失败态：error_code 优先，其次 error.message，最后退回 status。
   实测样本里只有 completed 的帧（docs/deepseek-web-tools-probe.md §2.2），没有失败帧的
   真实形状 —— 所以这里「字段在就显示、不在就不显示」，不猜上游结构。 */
const DSH_WT_FAIL_STATUS = {
  failed: 1,
  error: 1,
  errored: 1,
  incomplete: 1,
  canceled: 1,
  cancelled: 1,
};
function dshWtErrOf(call) {
  if (!call) return null;
  const code = String(
    call.error_code ||
      call.errorCode ||
      (call.error && (call.error.code || call.error.error_code || call.error.type)) ||
      "",
  ).trim();
  const msg = String(
    (call.error && (call.error.message || call.error.msg)) || call.error_message || "",
  ).trim();
  const status = String(call.status || "").trim();
  const bad = !!code || !!msg || !!DSH_WT_FAIL_STATUS[status.toLowerCase()];
  if (!bad) return null;
  return { code: code || status || "unknown", msg };
}
/* 一次调用 → 一张卡的数据（纯派生）。判据看数据本身：type 是 deepseek_read_url，或者这次
   调用只带 page、没有 sources —— 搜索里顺带打开的页面就是「读了一页」。 */
function dshWtCardOf(call) {
  if (!call) return null;
  const type = String(call.type || "");
  const page = call.page && call.page.url ? call.page : null;
  const sources = (Array.isArray(call.sources) ? call.sources : []).filter(
    (s) => s && s.url,
  );
  const read = type === "deepseek_read_url" || (!!page && !sources.length);
  const queries = (call.action && Array.isArray(call.action.queries)
    ? call.action.queries
    : []
  )
    .map((q) => String(q == null ? "" : q).trim())
    .filter(Boolean);
  const err = dshWtErrOf(call);
  return {
    id: String(call.id || ""),
    read,
    deep: String(call.kind || "") === "deep_search",
    queries,
    url: read
      ? String((page && page.url) || (call.action && call.action.url) || "")
      : "",
    title: read ? String((page && page.title) || "") : "",
    results: read
      ? []
      : sources.map((s) => ({
          url: String(s.url),
          title: String(s.title || ""),
          site: String(s.site_name || ""),
        })),
    err,
    /* 还没回来：没完成也没失败（进度里 call_started 到了、call_completed 还没到） */
    pending: !err && String(call.status || "").toLowerCase() !== "completed",
  };
}
/* 整份扩展块 → 卡片列表。同一次调用会被投递多帧（started / completed / 收尾账本），
   按 call.id 合并：后到的字段覆盖先到的，卡片顺序保持首次出现的位置。 */
function dshWebToolCards(blocks) {
  const list = [];
  const byKey = new Map();
  const put = (call) => {
    const next = dshWtCardOf(call);
    if (!next) return;
    const key = next.id || "@" + String(call.index == null ? list.length : call.index);
    const cur = byKey.get(key);
    if (!cur) {
      byKey.set(key, next);
      list.push(next);
      return;
    }
    if (next.queries.length) cur.queries = next.queries;
    if (next.results.length) cur.results = next.results;
    if (next.url) cur.url = next.url;
    if (next.title) cur.title = next.title;
    if (next.err) cur.err = next.err;
    if (next.read) cur.read = true;
    if (next.deep) cur.deep = true;
    if (!next.pending) cur.pending = false;
  };
  for (const b of Array.isArray(blocks) ? blocks : []) {
    if (!b) continue;
    const d = b.data;
    if (b.kind === "server-tool-progress") put(d && d.call);
    else if (b.kind === "server-tool-calls")
      for (const g of Array.isArray(d) ? d : [])
        for (const c of g && Array.isArray(g.calls) ? g.calls : []) put(c);
  }
  return list;
}
/* 卡片里的外链：与「参考来源」同一口径，一律交系统浏览器打开 */
function dshWtLinkEl(url, label) {
  const a = document.createElement("a");
  a.className = "dsh-wt-link";
  a.href = url;
  a.textContent = label;
  a.title = url;
  a.onclick = (e) => {
    e.preventDefault();
    try {
      if (window.api && typeof window.api.openExternal === "function")
        window.api.openExternal(url);
    } catch (_) {}
  };
  return a;
}
function dshWtErrEl(err) {
  const d = document.createElement("div");
  d.className = "dsh-wt-err";
  d.textContent =
    I18n.t("失败") + " · error_code: " + err.code + (err.msg ? " · " + err.msg : "");
  d.title = err.msg || err.code;
  return d;
}
function dshWtCardHeadEl(kindText) {
  const hd = document.createElement("div");
  hd.className = "dsh-wt-hd";
  const kind = document.createElement("span");
  kind.className = "dsh-wt-kind";
  kind.textContent = kindText;
  hd.appendChild(kind);
  return hd;
}
function dshWtStateEl(card) {
  const st = document.createElement("span");
  st.className = "dsh-wt-state";
  st.textContent = I18n.t("执行中…");
  return st;
}
function dshWtSearchCardEl(card) {
  const box = document.createElement("div");
  box.className =
    "dsh-wt-card is-search" + (card.err ? " is-fail" : "") + (card.pending ? " is-run" : "");
  const hd = dshWtCardHeadEl(card.deep ? I18n.t("深度搜索") : I18n.t("搜索"));
  const q = document.createElement("span");
  q.className = "dsh-wt-q";
  q.textContent = card.queries.length
    ? card.queries.join(" · ")
    : I18n.t("（未记录查询词）");
  q.title = card.queries.join("\n");
  hd.appendChild(q);
  if (card.pending) hd.appendChild(dshWtStateEl(card));
  box.appendChild(hd);
  if (card.results.length) {
    const list = document.createElement("div");
    list.className = "dsh-wt-results";
    /* 一条卡最多摊 6 条命中：再多就把整块压成「结果清单」，反而读不动正文 */
    const show = card.results.slice(0, 6);
    for (const r of show) {
      const line = document.createElement("div");
      line.className = "dsh-wt-res";
      if (r.site) {
        const site = document.createElement("span");
        site.className = "dsh-wt-site";
        site.textContent = r.site;
        line.appendChild(site);
      }
      line.appendChild(dshWtLinkEl(r.url, dshWtClip(r.title || dshWtHostOf(r.url), 64)));
      list.appendChild(line);
    }
    if (card.results.length > show.length) {
      const more = document.createElement("div");
      more.className = "dsh-wt-res dsh-wt-res-more";
      more.textContent = I18n.t("+{n} 条", { n: card.results.length - show.length });
      list.appendChild(more);
    }
    box.appendChild(list);
  }
  if (card.err) box.appendChild(dshWtErrEl(card.err));
  return box;
}
function dshWtReadCardEl(card) {
  const box = document.createElement("div");
  box.className =
    "dsh-wt-card is-read" + (card.err ? " is-fail" : "") + (card.pending ? " is-run" : "");
  const hd = dshWtCardHeadEl(I18n.t("阅读"));
  const url = card.url || "";
  if (url) hd.appendChild(dshWtLinkEl(url, dshWtClip(url, 72)));
  else hd.appendChild(document.createTextNode(I18n.t("（未记录 URL）")));
  if (card.pending) hd.appendChild(dshWtStateEl(card));
  box.appendChild(hd);
  const title = document.createElement("div");
  title.className = "dsh-wt-title";
  title.textContent = card.title || I18n.t("（上游未给页面标题）");
  title.title = card.title || "";
  box.appendChild(title);
  if (card.err) box.appendChild(dshWtErrEl(card.err));
  return box;
}
function dshWtCardEl(card) {
  return card && card.read ? dshWtReadCardEl(card) : dshWtSearchCardEl(card);
}

/* ── 行内引用角标（url_citation）───────────────────────────────────────────
   数据：annotations 块 [{type:"url_citation", url_citation:{url,title,start_index,end_index}}]，
   start/end 是**最终答案正文的字符区间**（不是 token，见 docs/deepseek-web-tools-probe.md §2.2），
   一段话可以叠多条。同一条 URL 只给一个编号（按起点排序），正文里的角标与「参考来源」
   那一排用同一份编号；点角标在它旁边弹一张来源卡（标题 / 站点 / URL / 打开）。
   渲染只读这份数据，一个字节都不改。 */
function dshWebToolCiteIndex(blocks) {
  const out = [];
  const seen = new Map();
  for (const b of Array.isArray(blocks) ? blocks : []) {
    if (!b || b.kind !== "annotations") continue;
    for (const a of Array.isArray(b.data) ? b.data : []) {
      const uc = a && a.url_citation;
      if (!uc || !uc.url) continue;
      const url = String(uc.url);
      const s = Number(uc.start_index);
      const e = Number(uc.end_index);
      const start = Number.isFinite(s) ? Math.max(0, s) : 0;
      const end = Number.isFinite(e) ? Math.max(e, start) : start;
      const hit = seen.get(url);
      if (hit) {
        /* 同一来源的第二段区间：起点保留最早的（角标落在首次引用处），终点取最远的 */
        if (start < hit.start) hit.start = start;
        if (end > hit.end) hit.end = end;
        if (!hit.title && uc.title) hit.title = String(uc.title);
        if (!hit.site && uc.site_name) hit.site = String(uc.site_name);
        continue;
      }
      const row = {
        url,
        title: String(uc.title || ""),
        site: String(uc.site_name || ""),
        start,
        end,
        n: 0,
      };
      seen.set(url, row);
      out.push(row);
    }
  }
  out.sort((x, y) => x.start - y.start || x.end - y.end);
  out.forEach((c, i) => {
    c.n = i + 1;
  });
  return out;
}
function dshWebToolCiteNumOf(blocks) {
  const map = new Map();
  for (const c of dshWebToolCiteIndex(blocks)) map.set(c.url, c.n);
  return map;
}
/* 一段正文里的文字节点（跳过代码块 / 链接 / 已插的角标）：角标不许插进 `code` 里 ——
   那是原文，插进去就改了它；链接里的文字同理（点角标会与点链接打架）。 */
function dshCiteTextNodes(root) {
  const out = [];
  if (!root || typeof root.childNodes === "undefined") return out;
  const walk = (node) => {
    for (let n = node.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3) {
        if (n.nodeValue) out.push(n);
        continue;
      }
      if (n.nodeType !== 1) continue;
      const tag = String(n.tagName || "").toUpperCase();
      if (tag === "PRE" || tag === "CODE" || tag === "SUP" || tag === "A") continue;
      if (n.classList && n.classList.contains("dsh-cite-wrap")) continue;
      walk(n);
    }
  };
  walk(root);
  return out;
}
/* 把一组引用角标插进一段已经渲染好的正文（el 可以是 .md 本身，也可以是含 .md 的段元素）。
   base = 这段正文在整份答案里的字符起点；区间按**渲染后的可见文字**近似落点（markdown
   记号会被渲染吃掉，原文偏移比渲染结果略长），越界的按长度夹到段末，绝不往外溢。 */
function dshCiteMarksInto(el, cites, base) {
  const md =
    el && el.classList && el.classList.contains("md")
      ? el
      : el && el.querySelector
        ? el.querySelector(".md")
        : null;
  if (!md || !cites || !cites.length) return;
  const nodes = dshCiteTextNodes(md);
  if (!nodes.length) return;
  const ranges = [];
  let acc = 0;
  for (const n of nodes) {
    const s = acc;
    acc += n.nodeValue.length;
    ranges.push({ n, s, e: acc });
  }
  const total = acc;
  if (!total) return;
  /* 先算「每个文字节点、在哪个字符位插哪几条」——插完再算会被自己插进去的角标字数带偏 */
  const plan = new Map();
  for (const c of cites) {
    const pos = Math.max(0, Math.min((Number(c.end) || 0) - base, total));
    let rg = ranges[ranges.length - 1];
    for (const r of ranges)
      if (pos >= r.s && pos <= r.e) {
        rg = r;
        break;
      }
    if (!rg) continue;
    const at = Math.max(0, Math.min(pos - rg.s, rg.n.nodeValue.length));
    const list = plan.get(rg.n) || [];
    plan.set(rg.n, list);
    list.push({ at, cite: c });
  }
  for (const [node, items] of plan) {
    /* 同一位置的多条合成一枚角标组（[1][2] 挨着放）；按位置从大到小切，
       切开的左半段仍然保留原前缀，后面的插入点不会错位 */
    const groups = new Map();
    for (const it of items) {
      const g = groups.get(it.at) || [];
      g.push(it.cite);
      groups.set(it.at, g);
    }
    const ats = Array.from(groups.keys()).sort((a, b) => b - a);
    for (const at of ats) {
      const sup = document.createElement("sup");
      sup.className = "dsh-cite dsh-cite-wrap";
      for (const c of groups.get(at)) sup.appendChild(dshCiteBadgeEl(c));
      const tail = at < node.nodeValue.length ? node.splitText(at) : null;
      const parent = node.parentNode;
      if (!parent) continue;
      parent.insertBefore(sup, tail || node.nextSibling);
    }
  }
}
/* targets：[{ base, el }]（按正文段顺序；base = 该段正文在整份答案里的字符起点）。
   角标落在**区间末尾**那一枚字后面（引用标注的常规位置），所以按 end 认段：
   区间跨段时就近挂到它结束的那一段，段内位置再夹进该段长度。 */
function dshWebToolCitesPaint(targets, cites) {
  if (!targets || !targets.length || !cites || !cites.length) return;
  const bin = new Map();
  for (const t of targets) bin.set(t, []);
  for (const c of cites) {
    let pick = targets[0];
    for (const t of targets) if (t.base <= c.end) pick = t;
    const list = bin.get(pick);
    if (list) list.push(c);
  }
  for (const [t, list] of bin) if (list.length) dshCiteMarksInto(t.el, list, t.base);
}
/* 角标本体：一枚可点的小按钮（不跳转 —— 点开先看来源，跳转在卡里另给一枚「打开链接」） */
function dshCiteBadgeEl(c) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "dsh-cite-badge";
  b.textContent = "[" + c.n + "]";
  b.title = (c.title || c.url) + (c.site ? " · " + c.site : "");
  b.onclick = (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    dshCitePopShow(b, c);
  };
  return b;
}
/* ── 来源卡（点角标弹出来的那一张）────────────────────────────────────────
   瞬时信息卡（没有输入、没有设置，不属于 AGENTS.md 那条「带输入或设置的浮层一律
   persistent」）：再点同一枚角标 / 点卡外 / Esc / 窗口尺寸变化都收起，一次性看完即走。 */
let _dshCitePopEl = null;
let _dshCitePopFor = null;
let _dshCitePopBound = false;
function dshCitePopClose() {
  if (_dshCitePopEl && _dshCitePopEl.parentNode)
    _dshCitePopEl.parentNode.removeChild(_dshCitePopEl);
  if (_dshCitePopFor && _dshCitePopFor.classList)
    _dshCitePopFor.classList.remove("is-open");
  _dshCitePopEl = null;
  _dshCitePopFor = null;
}
function dshCitePopBind() {
  if (_dshCitePopBound) return;
  _dshCitePopBound = true;
  document.addEventListener(
    "mousedown",
    (e) => {
      if (!_dshCitePopEl) return;
      const t = e && e.target;
      if (t && _dshCitePopEl.contains(t)) return;
      if (t && t.closest && t.closest(".dsh-cite-badge")) return;
      dshCitePopClose();
    },
    true,
  );
  document.addEventListener("keydown", (e) => {
    if (!e || (e.key !== "Escape" && e.key !== "Esc")) return;
    dshCitePopClose();
  });
  window.addEventListener("resize", () => dshCitePopClose());
}
function dshCitePopShow(anchor, c) {
  dshCitePopBind();
  /* 再点同一枚 = 收起（与「点别的角标换一张」同一入口） */
  if (_dshCitePopEl && _dshCitePopFor === anchor) {
    dshCitePopClose();
    return;
  }
  dshCitePopClose();
  const pop = document.createElement("div");
  pop.className = "dsh-cite-pop";
  const head = document.createElement("div");
  head.className = "dsh-cite-pop-hd";
  const num = document.createElement("span");
  num.className = "dsh-cite-pop-n";
  num.textContent = "[" + c.n + "]";
  head.appendChild(num);
  const site = document.createElement("span");
  site.className = "dsh-cite-pop-site";
  site.textContent = c.site || dshWtHostOf(c.url);
  head.appendChild(site);
  pop.appendChild(head);
  const title = document.createElement("div");
  title.className = "dsh-cite-pop-title";
  title.textContent = c.title || I18n.t("（上游未给标题）");
  pop.appendChild(title);
  const url = document.createElement("div");
  url.className = "dsh-cite-pop-url";
  url.textContent = c.url;
  url.title = c.url;
  pop.appendChild(url);
  const bar = document.createElement("div");
  bar.className = "dsh-cite-pop-bar";
  const open = document.createElement("button");
  open.type = "button";
  open.className = "mini";
  open.textContent = I18n.t("打开链接");
  open.onclick = () => {
    try {
      if (window.api && typeof window.api.openExternal === "function")
        window.api.openExternal(c.url);
    } catch (_) {}
  };
  bar.appendChild(open);
  const close = document.createElement("button");
  close.type = "button";
  close.className = "mini";
  close.textContent = I18n.t("关闭");
  close.onclick = () => dshCitePopClose();
  bar.appendChild(close);
  pop.appendChild(bar);
  document.body.appendChild(pop);
  /* 落点：角标正下方居中；下方装不下就上翻，左右夹进视口（窗口很窄时不溢出） */
  const r = anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : null;
  const w = pop.offsetWidth || 300;
  const h = pop.offsetHeight || 120;
  const vw = window.innerWidth || 1200;
  const vh = window.innerHeight || 800;
  const left = Math.max(
    8,
    Math.min(r ? r.left + r.width / 2 - w / 2 : 20, vw - w - 8),
  );
  let top = r ? r.bottom + 6 : 40;
  if (r && top + h > vh - 8) top = Math.max(8, r.top - h - 6);
  pop.style.left = Math.round(left) + "px";
  pop.style.top = Math.round(top) + "px";
  _dshCitePopEl = pop;
  _dshCitePopFor = anchor;
  if (anchor && anchor.classList) anchor.classList.add("is-open");
}

/* 历史消息里的那一块：一行摘要（点开看每一次搜索 / 每一次抓取的卡片）+ 参考来源 */
function dshWebToolBlockEl(blocks) {
  const cards = dshWebToolCards(blocks);
  const f = dshWebToolFacts(blocks);
  if (!cards.length && !f.total && !f.sources.length) return null;
  const box = document.createElement("details");
  box.className = "dsh-webtool";
  const sum = document.createElement("summary");
  sum.className = "dsh-webtool-sum";
  sum.textContent = dshWebToolSummaryText(f);
  box.appendChild(sum);
  if (cards.length) {
    const body = document.createElement("div");
    body.className = "dsh-webtool-body";
    for (const c of cards) body.appendChild(dshWtCardEl(c));
    box.appendChild(body);
  }
  /* 参考来源常显在摘要下面（不展开也看得见）：联网搜索的价值就在这一排链接上 */
  const src = dshWebToolSourcesEl(f, dshWebToolCiteNumOf(blocks));
  if (src) box.appendChild(src);
  return box;
}
/* 运行中那一行：只一条状态行（不展开、不挂来源链接 —— 收尾后由历史那一块接管） */
function agentWebToolLiveEl(st) {
  const blocks = Array.isArray(st && st._webTools) ? st._webTools : [];
  if (!blocks.length) return null;
  const f = dshWebToolFacts(blocks);
  if (!f.total && !f.sources.length && !f.pending) return null;
  const box = document.createElement("div");
  box.className = "dsh-webtool dsh-webtool-live" + (f.pending > 0 ? " is-live" : "");
  const line = document.createElement("div");
  line.className = "dsh-webtool-sum";
  line.textContent =
    dshWebToolSummaryText(f) + (f.pending > 0 ? " · " + I18n.t("执行中…") : "");
  box.appendChild(line);
  const src = dshWebToolSourcesEl(f, dshWebToolCiteNumOf(blocks));
  if (src) box.appendChild(src);
  return box;
}
/* 流式事件就地更新的公共判定：目标段还是不是尾段、DOM 元素对不对得上段序，
   对不上（刚从别的段类型切换过来）→ 整表重绘一次，之后继续在原地追加 */
function agentLiveSegTail(items, el, kind) {
  if (!items || !items.length || !el) return null;
  const last = items[items.length - 1];
  if (!last || last.k !== kind) return null;
  /* 已收口的正文段（say-end 已到 = 段定稿）不再是流式尾段：它按定稿的 markdown 渲染，
     往它里面写纯文本会把渲染结果冲掉 —— 返回 null 让调用方整表重绘（见 agentLiveSegsEl）。 */
  if (kind === "say" && last.open === false) return null;
  if (Number(el.dataset.segIdx) !== items.length - 1) return null;
  return last;
}
/* reasoning 事件的分段更新：只刷尾部正在增长的思考段的摘要字数与展开中的正文。
   非分段模式（如节点绑定运行）自动退回旧的 updateAgentThinkEl 整段写入。 */
/* 思考弹窗正文（markdown）的实时重渲限频：每 100ms 最多一次，尾随定时器补最后一帧。
   force=true（段已收口）立刻渲染 —— 收口那一份必须是完整的，否则最后几个字读不到。 */
const DSH_THINK_POP_MD_MS = 100;
let _dshThinkPopMdAt = 0;
let _dshThinkPopMdTimer = 0;
let _dshThinkPopMdLast = null;
function dshThinkPopMdSet(el, txt, force) {
  if (!el) return;
  _dshThinkPopMdLast = { el: el, txt: String(txt || "") };
  const now = Date.now();
  const paint = () => {
    const last = _dshThinkPopMdLast;
    _dshThinkPopMdLast = null;
    _dshThinkPopMdAt = Date.now();
    if (!last || !last.el) return;
    /* 弹窗可能已经关掉 / 换了段：元素离了 DOM 就不写 */
    if (last.el.isConnected === false) return;
    last.el.innerHTML = dshThinkMdHtml(last.txt);
  };
  if (force || now - _dshThinkPopMdAt >= DSH_THINK_POP_MD_MS) {
    if (_dshThinkPopMdTimer) {
      clearTimeout(_dshThinkPopMdTimer);
      _dshThinkPopMdTimer = 0;
    }
    paint();
    return;
  }
  if (_dshThinkPopMdTimer) return;
  _dshThinkPopMdTimer = setTimeout(() => {
    _dshThinkPopMdTimer = 0;
    paint();
  }, Math.max(0, DSH_THINK_POP_MD_MS - (now - _dshThinkPopMdAt)));
}
/* 思考段收口 → 立刻补落一次（本次需求 · 轮中快照从 2s 放宽到 5s 的配套）：
   轨迹层（app-db.js 的 traceCloseThink）在段真的收口时回调这里。只对会话运行键生效，
   且只在这条会话确实有轮中内容时排队 —— 用同一套增量落盘，不额外写整份。 */
function dshOnThinkClosed(runKey) {
  const k = String(runKey || "");
  if (!k.startsWith("agent:")) return;
  const id = k.slice("agent:".length);
  if (!id) return;
  const st = typeof agentSessionById === "function" ? agentSessionById(id) : null;
  if (!st) return;
  /* 简报的另一个触发点：思考段定稿（= 这一段想完了，可以当一步报出去）。
     与下面的增量落盘无关，所以放在落盘那几道闸之前（落盘只在轮中且有内容时才排队）。 */
  if (typeof briefSchedTick === "function") briefSchedTick(st, "think-closed");
  if (!st.running) return;
  try {
    if (!agentLivePartialMsg(st)) return;
    agentMarkSessionDirty(st.id);
  } catch (_) {}
}
let _liveSegThinkRAF = 0;
function updateAgentLiveThink(st) {
  if (typeof requestAnimationFrame !== "function") return;
  if (_liveSegThinkRAF) return;
  _liveSegThinkRAF = requestAnimationFrame(() => {
    _liveSegThinkRAF = 0;
    /* 「显示思考」关掉：会话里没有思考块可刷（若照旧往下走，每来一块思考都会
       因为找不到 #agent-think 而整表重绘一次 —— 白烧一次整表重绘） */
    if (!agentThinkShown(st)) return;
    const items = agentChatSegItems(st);
    if (!items) {
      updateAgentThinkEl(st, null);
      return;
    }
    /* 定位正在增长的思考段：优先 tracePush 标了 open 的那段（可跨 tool 段），
       没有标记时退回旧口径（尾段）。DOM 元素对不上段序 → 整表重绘一次。 */
    let idx = -1;
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (it && it.k === "think" && it.open === true) {
        idx = i;
        break;
      }
    }
    if (idx < 0) idx = items.length - 1;
    const seg = items[idx];
    const rowBtn = document.getElementById("agent-think");
    if (
      !seg ||
      seg.k !== "think" ||
      !rowBtn ||
      Number(rowBtn.dataset.segIdx) !== idx
    ) {
      /* 新起一段思考（段序变了 / 那一行还没挂上）：**不要整表重建** ——
         整表重建会把全部历史消息连同 markdown 重新渲一遍，长会话实测 0.5s 级，
         而这里要的只是「把新出现的这一段挂上来」。agentLiveRepaint 走的是
         agentLiveSegsEl 的逐段对账：只为新增段建 DOM，历史一段都不碰；
         拿不到 live 容器时它自己也只会排一次 agentRebuildSoon（400ms 合并闸），
         不再同步砸一次整表重建。 */
      try {
        if (typeof agentLiveRepaint === "function") agentLiveRepaint(st);
        else renderAgentSession();
      } catch (_) {}
      return;
    }
    const txt = String(seg.text || "");
    /* 只改摘要条里的**数字那一层**（本次修复「上下不对齐」后，字数 = 前缀 + 定宽数字 + 后缀）：
       整条 textContent 会连带把行内结构与 id / dataset 一起冲掉，而重建整层又会让定宽布局
       每帧重排。强度条只在**点亮格数变了**时动 DOM（逐字重建 200 个格子 = 长思考时白烧 CPU）。 */
    if (!dshThinkSumSet(rowBtn, txt.length)) {
      const sumTxt =
        rowBtn.querySelector(".dsh-think-sum-txt") || rowBtn.firstElementChild;
      if (sumTxt) sumTxt.textContent = dshThinkSumLabel(txt.length);
      else rowBtn.textContent = dshThinkSumLabel(txt.length);
    }
    dshThinkBarPaint(rowBtn.querySelector(".dsh-think-meter"), txt.length);
    /* 全文只在弹窗里读：弹窗若正开着这一段，正文跟着长（见 openDshThinkPop 的 live 分支）。
       正文按 Markdown 渲染（本次需求），所以这里也走 dshThinkMdHtml 这同一个入口。
       **限到 100ms 一次**（本次需求 · 思考期间不卡）：思考是逐 token 到达的，30fps 合并后
       仍有每秒 30 次「整段思考文本重渲 markdown」——长思考时这比摘要条那点开销大一个量级。
       段一收口（open=false）立刻补一次完整渲染，最后几个字不会漏。 */
    const popMd = document.querySelector(
      '.dsh-think-pop [data-think-pop="src"] .dsh-think-pop-md',
    );
    if (popMd && _dshThinkPop && String(_dshThinkPop.segKey) === "segthink:" + (st.id || "") + ":" + idx)
      dshThinkPopMdSet(popMd, txt, seg.open !== true);
  });
}

/* ══ 消息「复制 / 保存」动作条（会话 · 画布助手 · 专家团单聊共用）══════
   模型常把答案写成代码块或 Markdown 文档（标题 / 表格 / 列表 / 引用）：在聊天气泡里
   手动选中复制会把折行、行号、省略号一起带走，想直接拿去用很别扭。这里在消息**最下方**
   （正文之后、时间行之前）补两枚按钮：
     · 复制 ＝ 把这条内容原文写进剪贴板；
     · 保存 ＝ 另存为文件（走主进程 file:saveDialog + file:writeText，位置由用户选，
       永不落应用目录 —— 见 AGENTS.md「数据不落应用文件夹」）。
   取哪一份内容（唯一口径，勿在别处另写一套）：
     · 「纯代码消息」＝ 整条正文除一个围栏代码块外没有别的实质内容 → 取围栏内的代码，
       保存按语言给扩展名（```python → .py，认不出 → .txt）——这正是用户要拿去跑的东西；
     · 其余（正文夹代码 / 夹结构）→ 取整条正文原文（Markdown 源），一个字不丢。
   出现条件（dshMsgNeedActions）：正文含围栏代码块，或含标题 / 表格 / 引用 / 列表这类
   块级 Markdown 结构。纯段落（只加粗 / 行内码 / 链接）不出现 —— 那种消息沿用时间行里
   原有的小「复制」按钮，免得一条消息上挂两枚一模一样的「复制」（见 dshMsgBlock 尾部）。
   按钮是渲染期产物、随消息重绘重建（重绘＝内容变了，正该重建），不额外持久化。 */
/* 整条消息就是一个围栏代码块（围栏外除空白无内容）：捕获语种与代码正文 */
const DSH_MSG_CODE_ONLY_RE =
  /^[ \t]*(`{3,}|~{3,})([^\n]*)\n([\s\S]*?)\n?[ \t]*\1[ \t]*$/;
/* 代码围栏语种 → 扩展名（保存纯代码消息用；认不出按 .txt，绝不猜成可执行名） */
const DSH_CODE_EXT = {
  javascript: "js",
  js: "js",
  mjs: "mjs",
  cjs: "cjs",
  jsx: "jsx",
  typescript: "ts",
  ts: "ts",
  tsx: "tsx",
  vue: "vue",
  python: "py",
  py: "py",
  json: "json",
  jsonc: "jsonc",
  html: "html",
  htm: "html",
  css: "css",
  scss: "scss",
  less: "less",
  xml: "xml",
  svg: "svg",
  yaml: "yaml",
  yml: "yml",
  toml: "toml",
  ini: "ini",
  sql: "sql",
  bash: "sh",
  sh: "sh",
  shell: "sh",
  zsh: "sh",
  powershell: "ps1",
  ps1: "ps1",
  bat: "bat",
  cmd: "bat",
  java: "java",
  c: "c",
  h: "h",
  cpp: "cpp",
  "c++": "cpp",
  hpp: "hpp",
  cs: "cs",
  go: "go",
  rust: "rs",
  rs: "rs",
  ruby: "rb",
  rb: "rb",
  php: "php",
  kotlin: "kt",
  kt: "kt",
  swift: "swift",
  lua: "lua",
  r: "r",
  dart: "dart",
  markdown: "md",
  md: "md",
  text: "txt",
  txt: "txt",
  plaintext: "txt",
  diff: "diff",
  csv: "csv",
};
/* 这条正文该复制 / 保存什么：纯代码消息取代码，其余取原文 */
function dshMsgPayload(txt) {
  const raw = String(txt == null ? "" : txt);
  const hit = raw.match(DSH_MSG_CODE_ONLY_RE);
  if (hit) {
    return {
      code: true,
      lang: String(hit[2] || "").trim().toLowerCase(),
      text: String(hit[3] == null ? "" : hit[3]),
    };
  }
  return { code: false, lang: "", text: raw };
}
/* 正文里有没有值得「整段拿走」的东西：围栏代码块，或标题 / 引用 / 表格 / 列表（≥2 行） */
function dshMsgNeedActions(txt) {
  const raw = String(txt == null ? "" : txt);
  if (!raw.trim()) return false;
  /* 未闭合的围栏也算（流式输出中途）：至少用户能看到按钮 */
  if (/^[ \t]{0,3}(`{3,}|~{3,})/m.test(raw)) return true;
  let bullets = 0;
  for (const ln of raw.split(/\r?\n/)) {
    const s = ln.trim();
    if (!s) continue;
    if (/^#{1,6}[ \t]/.test(s)) return true; /* 标题 */
    if (/^>[ \t]?/.test(s)) return true; /* 引用 */
    if (/^\|.*\|$/.test(s)) return true; /* 表格行 */
    if (/^(?:[-*+]|\d{1,9}[.)])[ \t]+\S/.test(s) && ++bullets >= 2) return true; /* 列表 */
  }
  return false;
}
/* 另存为文件名：第一个标题当名字（非法字符换空格，最长 60 字），没有就用角色 + 时间戳 */
function dshMsgFileName(txt, role, ext) {
  const raw = String(txt == null ? "" : txt);
  const h = raw.match(/(?:^|\n)[ \t]{0,3}#{1,6}[ \t]+([^\n#]{1,80})/);
  let base = h ? h[1].replace(/[*_`~]/g, "").trim() : "";
  if (!base) {
    const d = new Date();
    const p2 = (n) => String(n).padStart(2, "0");
    base =
      (role === "user" ? I18n.t("我的输入") : I18n.t("AI 回复")) +
      "-" +
      d.getFullYear() +
      p2(d.getMonth() + 1) +
      p2(d.getDate()) +
      "-" +
      p2(d.getHours()) +
      p2(d.getMinutes());
  }
  base = base
    .replace(/[\\/:*?"<>|\r\n\t]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  return (base || "message") + "." + ext;
}
/* 保存：选位置 → 写盘 → toast 回执；取消不打扰，失败说清楚原因 */
async function dshMsgSaveContent(text, role, btn) {
  const payload = dshMsgPayload(text);
  const api = window.api || {};
  if (!api.fileSaveDialog || !api.fileWriteText) {
    toast(I18n.t("保存失败：") + I18n.t("当前环境不支持文件保存"), "err");
    return;
  }
  const ext = payload.code ? DSH_CODE_EXT[payload.lang] || "txt" : "md";
  let pick = null;
  try {
    pick = await api.fileSaveDialog({
      title: I18n.t("保存消息内容"),
      defaultName: dshMsgFileName(text, role, ext),
      filters: payload.code
        ? [
            { name: I18n.t("代码文件") + " (*." + ext + ")", extensions: [ext] },
            { name: I18n.t("全部文件"), extensions: ["*"] },
          ]
        : [
            { name: I18n.t("Markdown 文件"), extensions: ["md"] },
            { name: I18n.t("文本文件"), extensions: ["txt"] },
            { name: I18n.t("全部文件"), extensions: ["*"] },
          ],
    });
  } catch (e) {
    pick = { error: (e && e.message) || String(e) };
  }
  if (pick && pick.error) {
    toast(I18n.t("保存失败：") + pick.error, "err");
    return;
  }
  if (!pick || !pick.path) return; /* 用户取消：静默 */
  let wr = null;
  try {
    wr = await api.fileWriteText(pick.path, payload.text);
  } catch (e) {
    wr = { ok: false, error: (e && e.message) || String(e) };
  }
  if (!wr || wr.ok === false) {
    toast(
      I18n.t("保存失败：") + ((wr && wr.error) || I18n.t("未知错误")),
      "err",
    );
    return;
  }
  toast(I18n.t("已保存：") + pick.path, "ok");
  if (btn) {
    btn.classList.add("ok");
    setTimeout(() => btn.classList.remove("ok"), 1200);
  }
}
/* 动作条本体：正文已确定含代码 / Markdown 结构时由 dshMsgBlock 调用（也可被手册问答复用） */
function dshMsgActionBar(text, role) {
  const payload = dshMsgPayload(text);
  const bar = document.createElement("div");
  bar.className = "dsh-msg-actions";
  const mk = (label, title) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "dsh-msg-act";
    b.textContent = label;
    b.title = title;
    /* 会话区有拖选 / 点选行为：按钮上的按下与点击都不许冒泡出去 */
    b.addEventListener("mousedown", (ev) => ev.stopPropagation());
    b.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
    });
    return b;
  };
  const cp = mk(
    I18n.t("复制"),
    payload.code
      ? I18n.t("复制代码（围栏已去掉）到剪贴板")
      : I18n.t("复制本条正文原文（Markdown / 代码）到剪贴板"),
  );
  cp.addEventListener("click", () => {
    const done = () => {
      cp.classList.add("ok");
      cp.textContent = I18n.t("已复制");
      toast(I18n.t("已复制"), "ok");
      setTimeout(() => {
        cp.classList.remove("ok");
        cp.textContent = I18n.t("复制");
      }, 1200);
    };
    const fail = (r) => toast(appClipboardFailureText(r), "err");
    dshClipboardWrite(payload.text)
      .then((r) => (r && r.ok === false ? fail(r) : done()))
      .catch(fail);
  });
  bar.appendChild(cp);
  const sv = mk(I18n.t("保存"), I18n.t("把本条内容另存为文件"));
  sv.addEventListener("click", () => dshMsgSaveContent(text, role, sv));
  bar.appendChild(sv);
  return bar;
}

/* 每轮末尾的「重新播放语音播报」按钮（本次需求）：
   自动播报一轮只念一次（短回复原样念，长回复先摘要），用户想再听一遍就点这里。
   取的是这一轮**实际播过的**那段话（m._tts，见 app-tts.js onTurnEnd 的回调）；
   老消息没这一位就按正文重走一遍 summarize，语音开关没开时按开关同一路径启用。 */
function dshTtsReplayBtn(m) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "dsh-msg-tail-copy dsh-msg-tail-tts";
  b.textContent = "🔊 " + I18n.t("重播");
  b.title = I18n.t("重新播放这一轮的语音播报");
  b.addEventListener("mousedown", (ev) => ev.stopPropagation());
  b.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const tts = window.MTNodeTts;
    if (!tts || typeof tts.replay !== "function") {
      toast(I18n.t("语音播报不可用"), "err");
      return;
    }
    b.classList.add("ok");
    setTimeout(() => b.classList.remove("ok"), 1200);
    Promise.resolve(
      tts.replay(String(m.content == null ? "" : m.content), m._tts || ""),
    ).catch(() => {});
  });
  return b;
}

/* 单条消息复制按钮：点击复制本条正文（用户消息放头部、AI 回复放尾部时间行），复制成功后短暂变 ok */
function dshCopyBtn(m, cls) {
  const b = document.createElement("button");
  b.className = cls || "dsh-msg-copy";
  b.textContent = I18n.t("复制");
  b.title = I18n.t("复制本条到剪贴板");
  b.addEventListener("mousedown", (ev) => ev.stopPropagation());
  b.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const txt = String(m.content == null ? "" : m.content);
    const done = () => {
      b.classList.add("ok");
      b.textContent = I18n.t("已复制");
      toast(I18n.t("已复制"), "ok");
      setTimeout(() => {
        b.classList.remove("ok");
        b.textContent = I18n.t("复制");
      }, 1200);
    };
    const fail = (r) => toast(appClipboardFailureText(r), "err");
    dshClipboardWrite(txt)
      .then((r) => {
        if (r && r.ok === false) fail(r);
        else done();
      })
      .catch(fail);
  });
  return b;
}

/* ── 用户消息正文里的内嵌图：整行 `![名称](绝对路径)` 就地渲染成缩略图 ──
   图行是「那时那张图」的原始记录（正文框插入时的原样），所以历史消息回看时
   缩略图照旧在（与运行链是否可下发无关）；点缩略图开灯箱看原图。
   其余行照旧纯文本 + 链接；相对引用的图行没有基准目录 → 保留原文
   （与输入框胶囊条同一口径：显示不出来的不假装显示）。 */
/* 转义：全局 escapeHtml 缺席时（单文件切片冒烟）就地兜一份，与本文件其余守卫同口径 */
function dshEscHtml(s) {
  if (typeof escapeHtml === "function") return escapeHtml(s);
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
function dshUserImgHtml(l, m) {
  const name =
    l.alt || (m && typeof m.baseName === "function" ? m.baseName(l.ref) : "") || "";
  const p = m && typeof m.localPathOfRef === "function" ? m.localPathOfRef(l.ref) : "";
  return (
    '<img class="dsh-msg-img" src="' +
    dshEscHtml(l.url) +
    '" alt="' +
    dshEscHtml(name) +
    '"' +
    (p ? ' data-dsh-img-path="' + dshEscHtml(p) + '"' : "") +
    ' title="' +
    dshEscHtml(I18n.t("点击查看大图")) +
    '">'
  );
}
/* ── 用户消息正文：**也走 markdown**（本次需求 · 会话里的用户输入不全是手打的）──────
   起因：长任务 / 工作流 / 派单模板会把一整段带标题、列表、表格、围栏的正文自动写进输入框
   （「【任务流程】…」「【系统设定】…」这类整段派单就是），以前一律按纯文本 pre-wrap 贴出来，
   屏上就是一大坨 `#` / `-` / ``` 原文。
   现在正文走与 AI 回复**同一条管线**（renderMarkdown = renderer/md-render.js：先转义再解析、
   公式同源、链接只放行 http(s)），并吃 dshMdCached 的缓存（历史消息整表重建不再逐条重解析）。
   两条必须保持原样（图照旧能看 · 代码里的图行别被当成图）：
     ① 整行 `![名称](绝对路径)` 仍是**缩略图 + 灯箱**（MTInlineImg 那条链：src 是 file:/// URL、
        带 data-dsh-img-path）。做法与公式同一手法 —— 解析前换成 PUA 占位符（marked 原样保留
        PUA 字符），解析完再换回缩略图 HTML；绝不让 marked 自己出 <img>（反斜杠 / 相对路径
        会变成裂图，也没有灯箱要的本机路径）。引用显示不出来的图行（相对路径）照旧退成原文。
     ② 代码围栏里的那行「图行」是代码原文、不是图：围栏状态机里不认它。
   渲染器缺席时（切片冒烟 / 极端兜底）退回改动前的纯文本 + 链接 + 图行缩略图，绝不白屏。 */
const DSH_USER_IMG_TOK_RE = /\uE002(\d+)\uE003/g;
/* 围栏行（``` / ~~~）：字符用 Unicode 转义写 —— 源码里不出现反引号，
   测试的切片器按引号跳字符串，看见反引号会当成模板串把函数体切坏。 */
const DSH_USER_FENCE_RE = /^ {0,3}[\u0060\u007E]{3,}/;
function dshUserBodyHtml(text, holder) {
  const raw = String(text == null ? "" : text);
  const m = window.MTInlineImg;
  const mdFn = typeof renderMarkdown === "function" ? renderMarkdown : null;
  if (!mdFn) return dshUserPlainHtml(raw, m);
  /* 空正文：保持空，别让 markdown 把它渲成一个空 <p> */
  if (!raw.trim()) return "";
  const byStart = new Map();
  if (m && typeof m.imgLines === "function")
    for (const l of m.imgLines(raw)) if (l) byStart.set(l.start, l);
  /* 解析前：图行换成 PUA 占位符，其余行原样（围栏内一律不动） */
  const parts = [];
  const out = [];
  let off = 0;
  let fence = ""; /* 当前围栏的首字符（u0060 或 u007E），空串 = 不在围栏里 */
  for (const line of raw.split("\n")) {
    const start = off;
    off += line.length + 1;
    const f = DSH_USER_FENCE_RE.exec(line);
    if (f) {
      const ch = f[0].trim().charAt(0);
      if (!fence) fence = ch;
      else if (fence === ch) fence = "";
      out.push(line);
      continue;
    }
    const hit = fence ? null : byStart.get(start);
    if (!hit) {
      out.push(line);
      continue;
    }
    parts.push(
      hit.url
        ? dshUserImgHtml(hit, m)
        : dshUserPlainHtml(raw.slice(hit.start, hit.end), null),
    );
    out.push("\uE002" + (parts.length - 1) + "\uE003");
  }
  const src = out.join("\n");
  let html = "";
  try {
    html = typeof dshMdCached === "function" ? dshMdCached(holder, src) : mdFn(src);
  } catch (_) {
    html = "";
  }
  if (!html) return dshUserPlainHtml(raw, m);
  html = html.replace(DSH_USER_IMG_TOK_RE, (_all, i) => parts[Number(i)] || "");
  return '<div class="md">' + html + "</div>";
}
/* 纯文本 + 链接 + 图行缩略图：改动前的渲染，渲染器缺席 / 解析失败时的兜底 */
function dshUserPlainHtml(text, m) {
  const raw = String(text == null ? "" : text);
  if (!m || typeof m.imgLines !== "function") return plainTextToLinkHtml(raw);
  const byStart = new Map();
  for (const l of m.imgLines(raw)) if (l && l.url) byStart.set(l.start, l);
  if (!byStart.size) return plainTextToLinkHtml(raw);
  /* 逐行处理再按 \n 拼回：正文整块是 white-space: pre-wrap，只有原样保留换行，
     非图行那部分的排版才与改动前一致。 */
  let off = 0;
  const out = [];
  for (const line of raw.split("\n")) {
    const hit = byStart.get(off);
    off += line.length + 1;
    out.push(hit ? dshUserImgHtml(hit, m) : plainTextToLinkHtml(line));
  }
  return out.join("\n");
}
/* 点缩略图 → 灯箱（路径取 data 属性；src 是 file:/// URL，灯箱要的是本机路径） */
function bindDshUserImgOpen(body) {
  if (!body || !body.querySelector || !body.querySelector("img.dsh-msg-img")) return;
  body.addEventListener("click", (ev) => {
    const img =
      ev.target && ev.target.closest ? ev.target.closest("img.dsh-msg-img") : null;
    if (!img) return;
    ev.stopPropagation();
    if (typeof openImageLightbox !== "function") return;
    const p =
      String(img.getAttribute("data-dsh-img-path") || "").trim() ||
      String(img.getAttribute("src") || "");
    if (!p) return;
    openImageLightbox(p, img.getAttribute("alt") || "");
  });
}
/* ── 已撤：轮次过程折叠行（原 dshTurnProcessFold）───────────────────────────
   它把一轮里的工具 / 上下文注入段搬进一行「✓ 已完成 · 用时 X · N 次工具调用」的
   折叠条（对齐上游 turn-process 行）。**本轮需求（用户口径）撤掉**：
   「工具调用不应当被收纳，否则会和工具在顺序上分离」—— 段行被搬进折叠体之后，
   工具卡就不再待在它发生的时间线位置上（思考与答复留在外面，只有工具被搬走）。
   现在：段一律按段序内联渲染，全局档位只在 showThink / expandThink / expandProcess
   三位上分档（见 dshPolicyOfView），会话级「显示思考」开关另覆写 showThink 那一位。
   **不要再把它加回来** ——
   回归口径见 test/smoke-session-markers.js [6]（钉住模块里没有折叠行、段按序内联）。 */

/* ── 手动压缩后的折叠行（本次开发需求 · 拷问共识）──────────────────────────────
   被压掉的那段历史在**原位**折成一行「已压缩的历史 · N 条」：默认收起（组内消息一条都
   不渲染），点开按会话其它消息同款的完整时间线回看（正文 + 工具 + 思考按当前「显示思考」
   档位）；每次压缩各占一行（旧折组不并入新组，见 agentCompactRun）。
   注意：折叠只影响**渲染**与**下发上下文**（app-db.js 的 agentHistoryEntries 过滤 _fold），
   会话的轮次 / 时间区间 / 轨迹 / Token 报告 / 导出照旧包含这些消息（用户口径）。 */
function agentFoldCountOf(msgs, gid) {
  let n = 0;
  for (const m of msgs || []) if (m && String(m._fold || "") === String(gid)) n++;
  return n;
}
function agentFoldRowEl(st, gid, count, at, open) {
  const row = document.createElement("div");
  row.className = "agent-fold" + (open ? " open" : "");
  row.dataset.fold = String(gid);
  const head = document.createElement("button");
  head.type = "button";
  head.className = "agent-fold-head";
  const caret = document.createElement("span");
  caret.className = "agent-fold-caret";
  caret.textContent = open ? "▾" : "▸";
  head.appendChild(caret);
  const label = document.createElement("span");
  label.className = "agent-fold-label";
  /* 标题（任务 4/8）：条数 + 这次压缩自己消耗的 token（输入 / 输出分开，见
     compactUsageTextOf）；老记录没有 usage 就不写这一段。 */
  const foldTok = compactUsageTextOf(compactRecOf(st, gid));
  label.textContent =
    I18n.t("已压缩的历史 · {n} 条", { n: Number(count) || 0 }) +
    (foldTok ? " · " + foldTok : "");
  head.appendChild(label);
  if (at) {
    const t = document.createElement("span");
    t.className = "agent-fold-time";
    t.textContent = formatMsgTimeSec(at);
    head.appendChild(t);
  }
  head.title = I18n.t(
    "这段历史已被收进摘要：不再进模型上下文；点开可按原样回看（会话本身与这些记录都留着）",
  );
  head.onclick = () => {
    st.foldOpen = Object.assign({}, st.foldOpen);
    if (st.foldOpen[gid]) delete st.foldOpen[gid];
    else st.foldOpen[gid] = true;
    /* 展开态随会话落盘（用户口径）：只标脏，不盖 updatedAt（看东西不该把会话顶到最前） */
    agentMarkSessionDirty(st.id);
    renderAgentSession();
  };
  row.appendChild(head);
  return row;
}
/* 压缩记录的 token 消耗（任务 4/8）：手动压缩取那一轮 metrics 的输入 / 输出，
   自动压缩取网关 summary 帧的 usage；两格都为 0 就不写这一句（不拿 0 冒充）。 */
function compactUsageOfMetrics(m) {
  if (!m || typeof m !== "object") return null;
  const num = (v) => Math.max(0, Number(v) || 0);
  const u = {
    inputTokens: num(m.inputTokens),
    outputTokens: num(m.outputTokens),
    cacheReadTokens: num(m.cacheReadTokens),
    reasoningTokens: num(m.reasoningTokens),
  };
  return u.inputTokens || u.outputTokens || u.cacheReadTokens || u.reasoningTokens ? u : null;
}
function compactUsageTextOf(rec) {
  const u = rec && rec.usage;
  if (!u) return "";
  const inp = Math.max(0, Number(u.inputTokens) || 0);
  const out = Math.max(0, Number(u.outputTokens) || 0);
  if (!inp && !out) return "";
  return I18n.t("压缩消耗 输入 {i} / 输出 {o} tok", {
    i: typeof dshTokShort === "function" ? dshTokShort(inp) : String(inp),
    o: typeof dshTokShort === "function" ? dshTokShort(out) : String(out),
  });
}
/* 一条压缩记录这次带走的工具调用（任务 4/8）：
   · 手动压缩 —— 按折组 id 从被折消息的 m.tools **实时**取（不另存副本）；
   · 自动压缩 —— 取记录里网关给的精简清单（只有名称 + 结果首段）。
   统一成 {name, args, result, error}，渲染侧不必再判来源。 */
function compactToolItemsOf(st, rec) {
  const out = [];
  if (!rec) return out;
  if (rec.kind === "auto") {
    for (const t of Array.isArray(rec.tools) ? rec.tools : []) {
      const name = String((t && t.name) || "").trim() || I18n.t("（未记名）");
      const result = String((t && t.result) || "");
      if (!name && !result) continue;
      out.push({ name, args: "", result, error: "" });
    }
    return out;
  }
  const gid = String(rec.id || "");
  if (!gid) return out;
  for (const m of Array.isArray(st && st.messages) ? st.messages : []) {
    if (!m || String(m._fold || "") !== gid) continue;
    for (const t of Array.isArray(m.tools) ? m.tools : []) {
      if (!t) continue;
      const name = String(t.name || "").trim() || I18n.t("（未记名）");
      const args = typeof agentCompactArgsText === "function" ? agentCompactArgsText(t) : "";
      const err = typeof agentCompactErrorText === "function" ? agentCompactErrorText(t.error) : "";
      const result =
        typeof agentCompactResultText === "function" && !err ? agentCompactResultText(t) : "";
      if (!name && !args && !result && !err) continue;
      out.push({ name, args, result, error: err });
    }
  }
  return out;
}
/* 结果 / 错误的第一行：清单收起时只显示这一行（过长截断，完整内容点开看） */
function compactFirstLine(s) {
  const txt = String(s == null ? "" : s).replace(/\s+/g, " ").trim();
  if (!txt) return "";
  return txt.length > 80 ? txt.slice(0, 80) + "…" : txt;
}
/* 工具调用清单（任务 4/8）：整块与每一条都**默认收起** —— 外层是清单标题，
   点一条展开它的入参 / 结果，各最多 2000 字（agentCompactClip 统一截）。 */
function compactToolsSectionEl(items) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return null;
  const sec = document.createElement("details");
  sec.className = "compact-pop-tools";
  const head = document.createElement("summary");
  head.className = "compact-pop-tools-head";
  head.textContent = I18n.t("这次压缩带走的工具调用 · {n} 次", { n: list.length });
  sec.appendChild(head);
  for (const it of list) {
    const row = document.createElement("details");
    row.className = "compact-pop-tool";
    const sum = document.createElement("summary");
    sum.className = "compact-pop-tools-head";
    const first = compactFirstLine((it && (it.error || it.result)) || "");
    sum.textContent = String((it && it.name) || "") + (first ? " · " + first : "");
    sum.title = I18n.t("点开看这次调用的入参 / 结果（各最多 2000 字）");
    row.appendChild(sum);
    const pre = document.createElement("pre");
    pre.className = "compact-pop-tools-body";
    const clip = (v) =>
      typeof agentCompactClip === "function"
        ? agentCompactClip(v, AGENT_COMPACT_FIELD_MAX)
        : String(v == null ? "" : v);
    const lines = [];
    if (it && it.args) lines.push(I18n.t("入参：") + clip(it.args));
    if (it && it.error) lines.push(I18n.t("错误：") + clip(it.error));
    else lines.push(I18n.t("结果：") + clip((it && it.result) || I18n.t("（无结果）")));
    pre.textContent = lines.join("\n");
    row.appendChild(pre);
    sec.appendChild(row);
  }
  return sec;
}
/* 「查看压缩摘要」那枚 chip：最近一次压缩的摘要全文 + 元信息 + 复制（只读，不改写） */
function openCompactSummaryPop(stOpt) {
  const st = stOpt || agentSessionState();
  const rec = compactLatestOf(st);
  if (!rec) {
    toast(I18n.t("还没有压缩记录：先点「压缩上下文」"), "warn");
    return;
  }
  if (typeof openOverlay !== "function") return;
  const txt = String(rec.summary || "");
  openOverlay(I18n.t("压缩摘要"));
  const box = document.getElementById("overlay");
  const shell = box ? box.querySelector(".overlay-box") : null;
  if (shell) shell.classList.add("compact-pop-box");
  const body = document.getElementById("ovBody");
  if (!body) return;
  body.innerHTML = "";
  const root = document.createElement("div");
  root.className = "compact-pop";
  const meta = document.createElement("div");
  meta.className = "compact-pop-meta";
  /* 元信息行（任务 4/8）：压掉多少条 / 原文多少字 + **这次压缩自己消耗的 token**
     （输入 / 输出分开）+ 带走的工具调用次数 + 时刻；没有的项不占位。 */
  const count = Number(rec.count) || 0;
  const chars = Number(rec.chars) || 0;
  const toolItems = compactToolItemsOf(st, rec);
  meta.textContent = [
    rec.kind === "auto" ? I18n.t("自动压缩") : "",
    count && chars
      ? I18n.t("压掉 {n} 条消息 · 原文约 {c} 字", { n: count, c: chars })
      : count
        ? I18n.t("压掉 {n} 条消息", { n: count })
        : "",
    compactUsageTextOf(rec),
    toolItems.length ? I18n.t("工具调用 {n} 次", { n: toolItems.length }) : "",
    rec.at ? formatMsgTimeSec(rec.at) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  root.appendChild(meta);
  /* 这次压缩带走的工具调用：整块默认收起，点一条展开入参 / 结果（各最多 2000 字）；
     手动取被折消息的实时清单，自动取记录里的精简清单；没有就整块不出现。 */
  const toolsSec = compactToolsSectionEl(toolItems);
  if (toolsSec) {
    toolsSec.title =
      rec.kind === "auto"
        ? I18n.t("按这次压缩关联到的工具调用，只读")
        : I18n.t("按折组从被折消息里实时取，只读，不另存副本");
    root.appendChild(toolsSec);
  }
  const pane = document.createElement("div");
  pane.className = "compact-pop-body md-viewer-doc";
  try {
    pane.innerHTML =
      typeof dshThinkMdHtml === "function" ? dshThinkMdHtml(txt) : escapeHtml(txt);
  } catch (_) {
    pane.textContent = txt;
  }
  root.appendChild(pane);
  body.appendChild(root);
  const foot = document.getElementById("ovFoot");
  if (foot) {
    const cp = document.createElement("button");
    cp.type = "button";
    cp.className = "mini";
    cp.textContent = I18n.t("复制");
    cp.title = I18n.t("复制这份摘要到剪贴板");
    cp.onclick = () => {
      const done = () => {
        cp.textContent = I18n.t("已复制");
        setTimeout(() => {
          cp.textContent = I18n.t("复制");
        }, 1200);
      };
      dshClipboardWrite(txt)
        .then((r) => (r && r.ok === false ? toast(appClipboardFailureText(r), "err") : done()))
        .catch((err) =>
          toast(appClipboardFailureText({ error: (err && err.message) || "" }), "err"),
        );
    };
    foot.appendChild(cp);
    const close = document.createElement("button");
    close.className = "mini primary";
    close.textContent = I18n.t("关闭");
    close.onclick = () => closeOverlay();
    foot.appendChild(close);
  }
}

/* 研究初始化的过程行（消息由 renderer/app-research-init.js 的 initNote 落盘，
   _src:'ix-init-progress'）：会话视图里按「一行过程」画 —— 图标 + 一句话，
   不套 AI / 你的气泡头（这不是模型发言），也不进模型上下文（app-db.js 已过滤）。 */
function initProgressRowEl(m, nodeId, idx) {
  const row = document.createElement("div");
  row.className = "dsh-msg dsh-msg-bnote dsh-msg-init";
  if (idx != null) row.dataset.histKey = histMsgKey(nodeId || "chat", idx, m);
  const line = document.createElement("div");
  line.className = "dsh-init-line";
  const icon = document.createElement("span");
  icon.className = "dsh-init-ico";
  icon.textContent = String((m && m._ico) || "⏳");
  const txt = document.createElement("span");
  txt.className = "dsh-init-txt";
  txt.textContent = String((m && m.content) || "");
  line.appendChild(icon);
  line.appendChild(txt);
  row.appendChild(line);
  return row;
}

/* 「用户主动关闭会话」状态行（本次需求 · 消息由 app-db.js 的 userClosedTrace 落盘）：
   中性一行 —— 不是红字报错、也不套 AI / 你 的气泡头（这一轮既不是模型发言，
   也不是用户发言）。右侧一枚「详情」按需展开原始工程报文（exit code / stderr tail），
   默认收起：用户要的是「我自己关的」这一句话，排查时才看报文。 */
function userClosedRowEl(m, nodeId, idx) {
  const row = document.createElement("div");
  row.className = "dsh-msg dsh-msg-bnote dsh-msg-closed";
  if (idx != null) row.dataset.histKey = histMsgKey(nodeId || "chat", idx, m);
  const line = document.createElement("div");
  line.className = "dsh-closed-line";
  const icon = document.createElement("span");
  icon.className = "dsh-closed-ico";
  icon.textContent = "⏹";
  const txt = document.createElement("span");
  txt.className = "dsh-closed-txt";
  txt.textContent =
    typeof dshUserClosedText === "function"
      ? dshUserClosedText()
      : I18n.t("用户主动关闭会话");
  const detail = String((m && m._detail) || "");
  line.appendChild(icon);
  line.appendChild(txt);
  let box = null;
  if (detail) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mini dsh-closed-detail";
    btn.textContent = I18n.t("详情");
    btn.title = I18n.t("展开原始报文（运行时的退出码与 stderr 尾部，排查用）");
    btn.onclick = () => {
      if (!box) {
        box = document.createElement("pre");
        box.className = "dsh-closed-raw";
        box.textContent = detail;
        row.appendChild(box);
        btn.classList.add("on");
        return;
      }
      const on = box.hidden = !box.hidden;
      btn.classList.toggle("on", !on);
    };
    line.appendChild(btn);
  }
  row.appendChild(line);
  return row;
}

/* ── 历史消息的 markdown 渲染缓存（本次需求 · 会话运行期间画布卡顿 · 主因之一）────
   事实：整表重建 202 条带代码块的消息实测 233~256 ms，而流式刷新本身只要 0~1 ms —
   也就是说「顿一下」几乎全是重建里那一遍 renderMarkdown 解析。消息正文一旦定稿就不再
   变化，所以按正文原文留一份 HTML 缓存：命中即零解析，重建只剩建 DOM 与贴样式。
   缓存按「正文原文」留一份 HTML：命中即零解析，重建只剩建 DOM 与贴样式。
   正文一变（流式尾巴还在长 / 编辑 / 重发）对不上就重算，绝不显示旧内容。
   同一份缓存也给「分段轨迹里的正文段」用（见 dshSegEl 的 say 分支）：分段消息重建
   时同样会把每一段重解析一遍，长的多步消息里这一笔比正文本身还大。
   存在 WeakMap 而不是挂到消息 / 段对象上：段对象会随会话一起落盘（见 agentSegsForDisk），
   往上面塞一份 HTML 会把会话文件撑大；WeakMap 的键是不可达即回收，不留表。 */
const DSH_MD_CACHE = typeof WeakMap === "function" ? new WeakMap() : null;
function dshMdCached(holder, text) {
  const src = String(text == null ? "" : text);
  const hit = holder && DSH_MD_CACHE ? DSH_MD_CACHE.get(holder) : null;
  if (hit && hit.src === src) return hit.html;
  const html = renderMarkdown(src);
  if (holder && DSH_MD_CACHE) DSH_MD_CACHE.set(holder, { src, html });
  return html;
}
function dshMdHtmlCached(m) {
  return dshMdCached(m, (m && m.content) || "");
}
function dshMsgBlock(m, nodeId, idx, opts) {
  /* 「用户主动关闭会话」那一行单独画（见 userClosedRowEl）：它没有正文，走普通消息
     分支只会得到一个空气泡。 */
  if (m && m._src === "user-closed") return userClosedRowEl(m, nodeId, idx);
  /* 研究初始化的过程行（app-research-init.js 的 initNote）：同上，一行过程、不套气泡头 */
  if (m && m._src === "ix-init-progress") return initProgressRowEl(m, nodeId, idx);
  const row = document.createElement("div");
  row.className = "dsh-msg" + (m.role === "user" ? " dsh-user" : " dsh-ai");
  /* 「这一轮已经结束」痕迹（app-db.js 的 ixRoundEndTrace：轮次收尾时卡片收口后落的
     一行界面痕迹 —— 落盘、重开可见、不进模型上下文）。自带一枚「重发本轮」出口
     （落点是 app-db.js 的 ixRoundEndPaint；它在函数末尾才挂 —— 出口要排在正文气泡
     之后，不能跑到上面去）。
     老会话里可能还留着「已回应，模型继续中」记录（_src:'ix-browser'，求助卡专属的
     界面痕迹，本次改版已下线）：那类记录不再有专属样式，按普通用户行渲染即可。 */
  if (m && m._src === "ix-round-end") {
    row.classList.add("dsh-msg-bnote");
    row.dataset.ixRnote = String(Number(m.at) || 0);
  }
  if (idx != null) row.dataset.histKey = histMsgKey(nodeId || "chat", idx, m);
  /* 这一行的「过程」账（步数 / 工具调用次数 / 思考字数 / 用时）：折叠时摘要条直接读它 ——
     applyHistoryCollapse 只拿得到 DOM，账在这里按消息自己的段与工具记录算好（见
     histProcStatsOf）。additive：老会话照算，算不出的项是 0，摘要条上就不出现。 */
  if (m.role === "assistant") {
    try {
      const ps = histProcStatsOf(m);
      row.dataset.procSteps = String(ps.steps || 0);
      row.dataset.procTools = String(ps.tools || 0);
      row.dataset.procThink = String(ps.think || 0);
      row.dataset.procMs = String(Math.round(ps.ms || 0));
    } catch (_) {}
  }
  /* 有分段轨迹（且正文拼接与 content 一致）就按段渲染，否则走旧渲染 */
  const segsView = dshMsgSegsViewable(m);
  /* 会话「显示思考」开关：按这条消息属于哪条会话取判据（见 dshThinkShownFor）；
     关掉时思考块整块不渲染（数据仍在 m.reasoning / m.segments 里，打开即可看回） */
  const showThink = dshThinkShownFor(nodeId);
  /* 这条消息属于哪条会话 → 全局默认档派生的展开口径（思考显示另由上面的开关覆写） */
  const policy = dshPolicyOfView(dshTranscriptViewOfSessionId(nodeId));
  const head = document.createElement("div");
  head.className = "dsh-msg-head";
  const role = document.createElement("span");
  role.className = "dsh-role";
  role.textContent = m.role === "user" ? I18n.t("你") : "AI";
  head.appendChild(role);
  /* 「⚡插话」气泡：这一句不是新的一轮，而是趁上一轮还在跑时塞进它下一步边界的 ——
     标出来，用户才知道为什么它下面没有紧跟一条回答（回答在同一个气泡串里继续）。
     _steerState：'sent' 已递交（等运行时认领）→ 'in' 已注入（收到 agent/inbox/spliced）。 */
  if (m.role === "user" && m._kind === "steer") {
    row.classList.add("dsh-msg-steer");
    const tag = document.createElement("span");
    tag.className = "dsh-steer-tag" + (m._steerState === "in" ? " is-in" : "");
    tag.textContent =
      m._steerState === "in"
        ? I18n.t("已注入本轮")
        : I18n.t("已插话 · 将在下一步生效");
    tag.title =
      m._steerState === "in"
        ? I18n.t("运行时已把这句话拼进本轮的收件箱（下一步就读到）")
        : I18n.t("已递交给正在跑的这一轮，在下一步边界生效；送不进去时自动改走发送队列");
    head.appendChild(tag);
  }
  /* 旧渲染（无分段轨迹）的思考：head 之后单独一行摘要条，见下方 row.appendChild
     （本次需求：不再是 <details> 下拉开合，点开在弹窗里读全文）。
     m._segNoBody（段里还留着思考、但 say 段拼不回正文）也走这一支：正文退回整段
     content 渲染，思考照样给一行摘要条 —— 绝不因为它就整条消息什么都不显示。 */
  let thinkBoxEl = null;
  if (
    m.role === "assistant" &&
    (!segsView || m._segNoBody) &&
    showThink &&
    m.reasoning &&
    String(m.reasoning).trim()
  ) {
    const rKey = "think:" + (nodeId || "") + ":" + String(m.content || "").slice(0, 40);
    /* 思考摘要条 + 自己的时刻栏（与分段渲染同一形态、同一份翻译缓存键） */
    const thinkBox = document.createElement("div");
    thinkBox.className = "dsh-seg dsh-seg-think-wrap dsh-think-head";
    const tRow = dshThinkRowEl({
      text: String(m.reasoning),
      scopeId: nodeId,
      segKey: rKey,
      at: m.at,
    });
    if (tRow) {
      thinkBox.appendChild(tRow);
      thinkBoxEl = thinkBox;
    }
  }
  /* 正文含代码块 / Markdown 结构 → 消息最下方补「复制 / 保存」动作条
     （口径见 dshMsgActionBar 上方注释）。判定提前算：头部 / 时间行原有的小「复制」
     在动作条已给出「复制」时让位，同一条消息不出现两枚「复制」。 */
  const actText = String(m.content == null ? "" : m.content);
  const hasActions = dshMsgNeedActions(actText);
  /* 用户消息的复制按钮留在头部；AI 回复的复制按钮放在尾部与时间同行（仅复制该条回复） */
  if (m.role === "user" && !hasActions)
    head.appendChild(dshCopyBtn(m, "dsh-msg-copy"));
  row.appendChild(head);
  if (thinkBoxEl) row.appendChild(thinkBoxEl);
  if (segsView) {
    /* 时间线：思考 / 正文 / 工具按段序就近插入（工具段从 m.tools 里取对应条目） */
    const body = document.createElement("div");
    /* 按段渲染的容器：会话主体**不画竖线**（用户口径 —— 竖线 + 时间轴只属于「轨迹」视图，
       见 renderer/app-trajectory.js），段保持各自一条 border-left 的分块读法。 */
    body.className = "dsh-msg-body dsh-msg-segs";
    const pool = Array.isArray(m.tools) ? m.tools.slice() : [];
    /* 被「显示更早内容」挡在窗口外的段：它们的工具先照同一口径认掉（不渲染），
       否则这些工具会作为兜底 chips 又冒出来一次 —— 等于藏起来的条目漏了头 */
    const from = Math.max(
      0,
      Math.min(Number(opts && opts.segFrom) || 0, m.segments.length),
    );
    for (let n = 0; n < from; n++) {
      const at = dshSegToolAt(pool, m.segments[n]);
      if (at >= 0) pool.splice(at, 1);
    }
    /* 段一律**按段序内联**渲染（本次需求 · 用户口径「不应当进行任何收纳」）：
       思考 / 正文 / 工具 / 上下文注入各自落回它在时间线上的位置，不再有
       「把工具段搬进一行折叠条」的轮次过程折叠（原 dshTurnProcessFold 已撤，
       见该函数原址的说明）；段自己的时刻由 dshSegTimeAttach 挂在每项左侧。 */
    /* 每步 token（本次需求 · 「在左侧时间下方写明 token 出入」）：整条消息**一次算好**
       「哪一段该写 token」（只有该步最后一段），段循环里只按下标取 —— 不在循环里逐段扫
       明细（长会话里那是 O(段数 × 明细数)）。取不到会话 / 明细 → null = 整个不写。 */
    let tokOfIdx = null;
    try {
      const own = typeof agentSessionById === "function" ? agentSessionById(nodeId) : null;
      const tokMap = own && typeof dshTokStepMapOf === "function" ? dshTokStepMapOf(own) : null;
      if (tokMap && tokMap.size)
        tokOfIdx = dshTokOfSegs(m.segments, dshUsageRoundOfMsg(m), tokMap);
    } catch (_) {
      tokOfIdx = null;
    }
    /* 行内引用角标（url_citation）按「正文段序号 × 段内字符」落点，所以这里顺手记下每段
       正文在整份答案里的字符起点。content = 各段非空 say 用 "\n\n" 拼起来（口径见
       dshMsgSegsViewable），空段不参与、分隔符算进起点 —— 少算这两笔，多段正文的角标
       就会整体偏前。窗口把更早的段挡掉时起点照样从 0 累加，角标不会因为
       「显示更早内容」而错位。 */
    const sayLen = (sg) =>
      sg && sg.k === "say" && String(sg.text || "").trim()
        ? String(sg.text || "").length
        : 0;
    let sayBase = 0;
    let sayJoined = false;
    for (let n = 0; n < from; n++) {
      const len = sayLen(m.segments[n]);
      if (!len) continue;
      if (sayJoined) sayBase += 2;
      sayJoined = true;
      sayBase += len;
    }
    const sayTargets = [];
    for (let n = from; n < m.segments.length; n++) {
      const seg = m.segments[n];
      const el = dshHistSegEl(
        seg,
        pool,
        nodeId,
        idx,
        n,
        showThink,
        m.at,
        policy,
        tokOfIdx ? tokOfIdx[n] || null : null,
      );
      if (el) body.appendChild(el);
      const len = sayLen(seg);
      if (!len) continue;
      if (sayJoined) sayBase += 2;
      sayJoined = true;
      if (el) sayTargets.push({ base: sayBase, el });
      sayBase += len;
    }
    /* 时间线上没配到段、剩下的工具（重发 / 老数据等边角）挂消息**最前面**，
       绝不追加到时间线尾部：追加在尾部 = 工具 chips 压在最终回复下方，用户第一眼
       看到的就是「AI 最终回复未在最底部」（而且这些多是最早发生的调用，放前面才对）。 */
    if (pool.length) {
      const chips = document.createElement("div");
      chips.className = "dsh-tools dsh-tools-head";
      for (const t of pool)
        chips.appendChild(dshToolDetailsEl(t, false, nodeId));
      body.insertBefore(chips, body.firstChild);
    }
    /* 正文定稿后套行内引用角标（只改 DOM，m.webTools 一个字节都不动） */
    try {
      const cites = dshWebToolCiteIndex(m.webTools);
      if (cites.length && sayTargets.length) dshWebToolCitesPaint(sayTargets, cites);
    } catch (e) {
      try {
        console.error("行内引用角标渲染失败", e);
      } catch (_) {}
    }
    row.appendChild(body);
  } else {
    if (m.role === "assistant" && Array.isArray(m.tools) && m.tools.length) {
      const chips = document.createElement("div");
      chips.className = "dsh-tools";
      /* 无分段轨迹的老消息：工具卡照旧按档位给默认展开（与分段那一支同源） */
      for (const t of m.tools)
        chips.appendChild(dshToolDetailsEl(t, false, nodeId, { expand: !!policy.expandProcess }));
      row.appendChild(chips);
    }
    const body = document.createElement("div");
    body.className = "dsh-msg-body";
    if (m.role === "user") {
      /* 第二个参数 = 缓存 holder（dshMdCached 的 WeakMap 键）：整表重建时同一条用户消息
         不再重解析一遍 markdown */
      body.innerHTML = dshUserBodyHtml(m.content, m);
      bindDshUserImgOpen(body);
      /* 这一轮带的附件（PDF / Word / 文本 / 表格）：正文下面一行只读卡片，数据就是
         发出去时那份 msg.files（网关也照它写的消息标记），历史消息照旧能看见 */
      try {
        const strip = window.Attach && window.Attach.stripEl ? window.Attach.stripEl(m.files) : null;
        if (strip) body.appendChild(strip);
      } catch (_) {}
    } else
      body.innerHTML =
        '<div class="md">' + dshMdHtmlCached(m) + "</div>";
    /* 无分段轨迹的消息：整条正文就是答案，区间起点自然对齐（同样只改 DOM） */
    if (m.role === "assistant") {
      try {
        const cites = dshWebToolCiteIndex(m.webTools);
        if (cites.length) dshWebToolCitesPaint([{ base: 0, el: body }], cites);
      } catch (e) {
        try {
          console.error("行内引用角标渲染失败", e);
        } catch (_) {}
      }
    }
    row.appendChild(body);
  }
  /* 服务端工具块（联网搜索 / 阅读链接）：挂在正文之后、动作条之前。数据是消息里那份
     原始扩展块（m.webTools，见 agentRoundMsgTail），这里只渲染，一个字节都不改。 */
  if (m.role === "assistant" && Array.isArray(m.webTools) && m.webTools.length) {
    try {
      const wtEl = dshWebToolBlockEl(m.webTools);
      if (wtEl) row.appendChild(wtEl);
    } catch (e) {
      try {
        console.error("联网搜索块渲染失败", e);
      } catch (_) {}
    }
  }
  /* 正文含代码块 / Markdown 结构 → 消息最下方补「复制 / 保存」动作条
     （口径见 dshMsgActionBar 上方注释；坏了也不拖垮整条消息） */
  if (hasActions) {
    try {
      row.appendChild(dshMsgActionBar(actText, m.role));
    } catch (e) {
      try {
        console.error("消息动作条渲染失败", e);
      } catch (_) {}
    }
  }
  /* 消息级时刻已移除（本次需求 · 用户口径「移除会话中轮次的时间（最左侧的时间），因为占用了
     会话空间」）：以前这里给每条消息在左侧挂一格 .dsh-msg-side 悬浮时刻（并给 row 打
     .dsh-has-time，CSS 据此在消息左侧预留 84px 定宽栏）。
     现在**整条消息不再挂任何时刻**，消息正文从会话列最左缘起排（CSS 侧对应规则已一并删掉，
     见 css/dsh.css「会话消息不再有『消息级时刻』栏」段）。
     消息内部**逐项**的时刻（.dsh-seg-time，思考 / 工具 / 正文各自那一条）是另一层、照旧保留；
     会话列表卡片上的「最后对话：」相对时间（formatMsgStamp）也不受影响。 */
  /* 消息末尾：AI 回复带「复制本条回复」小按钮（没有按钮就不挂这一行，不留空行）。 */
  if (m.role === "assistant") {
    const tail = document.createElement("div");
    tail.className = "dsh-msg-tail";
    /* 动作条已给出「复制」的消息不再挂这枚小按钮（同一条消息不出现两枚「复制」） */
    if (m.role === "assistant" && !hasActions)
      tail.appendChild(dshCopyBtn(m, "dsh-msg-tail-copy"));
    /* 每轮末尾的「🔊 重播」：把这一轮的语音播报再念一遍（本次需求）。
       只要这一轮有正文就挂（会话轮 · 长任务环节补写的那条 · 助手栏都算一轮）——
       自动播报受开关约束，重播按钮本身不受（点了会先开）；空白正文不挂。 */
    if (String(m.content || "").trim()) tail.appendChild(dshTtsReplayBtn(m));
    row.appendChild(tail);
  }
  /* 「这一轮已经结束」痕迹自带的那枚出口（app-db.js 的 ixRoundEndPaint：与无进展提示
     同源，点了 = 终止当前这一轮 + 把最后一条用户消息再发一次）。挂在正文气泡之后 ——
     排在函数开头就等于把按钮顶到正文上面去。 */
  if (m && m._src === "ix-round-end") {
    try {
      if (typeof ixRoundEndPaint === "function") ixRoundEndPaint(row, m);
    } catch (_) {}
  }
  return row;
}

/* ═══════════ 简报子 Tab 的历史渲染（按轮渲染 + 行下就地展开原文）══════════════════
   简报区（#agentBriefPane，骨架见 agentBriefTabsSync）里画什么，全在这一段：
     · 按轮渲染：一轮 = 一条「真的提问」的用户消息 + 它之后、下一条提问之前的消息。
       轮标题 = 这一轮的用户提问（markdown 原样，走 dshUserBodyHtml —— 与「原始」子 Tab
       里同一条消息用同一份实现与同一份缓存，不另起一套）；
       简报卡 = 现状一行 + 「发现」条目列表 + 可选的「产出 / 改动」「卡点 / 待定」两小节
       （结论式三段式，见 agentBriefCardEl：卡片只摆结论，不再有「看步骤图」，stale 不上屏）；
       卡下挂这一轮的最终答复（照常 markdown，走 dshMdCached 的同一份缓存）。
     · 缺简报的轮**不是空白**（任务 5/8）：摆「原文摘录」—— 思考首句 + 工具结果首句 +
       答复首句（2–3 行，可点开读完整原文），再摆补写状态；最近的几轮进页就自动补写
       （串行、复用调度器那条超时与节流），更早的轮挂一枚「补一份」按钮按需补，一次一轮。
     · 点某一行文字 → 紧邻下方就地展开那一段原文，再点收回；展开内容走现有
       dshHistSegEl 分支逐段渲染（不写第二套）。
   「原始」子 Tab 一个字都不改：这一段只在简报区里建 DOM，不碰 #agentList。 */

/* 一条消息算不算「这一轮从这里开始」：真的要提问的用户消息。
   插话（_kind === "steer"）不是新的一轮 —— 它顺着当前这一轮继续（与 dshMsgBlock 里
   「⚡插话」气泡的口径一致）；界面痕迹行（_src 有值：user-closed / ix-init-progress /
   ix-round-end …）也不是提问。 */
function agentBriefRoundStartsAt(m) {
  return !!(m && m.role === "user" && !m._src && m._kind !== "steer");
}
/* 整份消息表 → 轮（只读，不建 DOM）。每轮记：这一轮的用户提问（可空：会话开头那几条
   没有提问的消息自成一轮）、这一轮的最终答复（最后一条有正文、又不是界面痕迹的助手消息）。 */
function agentBriefRoundsOf(msgs) {
  const list = Array.isArray(msgs) ? msgs : [];
  const out = [];
  let cur = null;
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if (!m) continue;
    const starts = agentBriefRoundStartsAt(m);
    if (starts || !cur) {
      cur = {
        idx: out.length,
        user: starts ? m : null,
        userIdx: starts ? i : -1,
        last: null,
        lastIdx: -1,
      };
      out.push(cur);
    }
    if (
      m.role === "assistant" &&
      !m._src &&
      String(m.content == null ? "" : m.content).trim()
    ) {
      cur.last = m;
      cur.lastIdx = i;
    }
  }
  return out;
}
/* 一组「一句一条」的纯文本（「产出 / 改动」「卡点 / 待定」两节就是这种：只有句子、没有
   步号可点）。对象形态也认（取 text），空串一律丢掉 —— 空条目就是空壳，不许上屏。 */
function agentBriefLinesOf(v) {
  const out = [];
  for (const x of Array.isArray(v) ? v : []) {
    const t = String(
      x && typeof x === "object" ? (x.text == null ? "" : x.text) : x == null ? "" : x,
    ).trim();
    if (t) out.push(t);
  }
  return out;
}
/* 一份简报的形态归一成**四段**（任务 6/8 的卡片就按这四段画；内核自任务 3/8 起产出的
   就是这个形状，见 renderer/app-brief.js 的 parse）：
     { state, points:[{text, stepIds, status}], outputs:[], blockers:[] }
   · state   = 现状一行（卡的主行）；points = 「发现」条目（每条一句结论）；
   · outputs = 「产出 / 改动」· blockers = 「卡点 / 待定」（两节都可空，空了整节不画）；
   · 旧存档 { summary, items } 照样读得懂（summary → state，items → points）；字符串形态
     也认（走简报内核的 parse，步号对不上就是空 stepIds —— 该行不可点，但不丢这一行）；
   · 另留 summary / items / stale 三份**旧名镜像**：按轮存档（agentRoundBriefRecordOf）
     与各处指纹还按旧名取值，形状一个字节都不改，老读者不崩。stale 只留在数据里给上层
     重算用 —— 卡片不画它（任务 6/8：stale 不再上屏）。 */
function agentBriefNormShape(b) {
  if (!b) return null;
  if (typeof b === "string") {
    try {
      const B = window.MTBrief;
      const p = B && typeof B.parse === "function" ? B.parse(b, []) : null;
      if (!p) return null;
      return agentBriefNormShape(p);
    } catch (_) {
      return null;
    }
  }
  if (typeof b !== "object") return null;
  /* 新名的 state 优先，没有才退回旧名 summary（旧存档 / 调度器那一份都是 summary） */
  const rawState = String(b.state == null ? "" : b.state).trim() ? b.state : b.summary;
  const state = String(rawState == null ? "" : rawState).trim();
  const items = Array.isArray(b.points) ? b.points : Array.isArray(b.items) ? b.items : [];
  const points = [];
  for (const it of items) {
    const o = it && typeof it === "object" ? it : { text: it };
    const text = String(o.text == null ? "" : o.text).trim();
    if (!text) continue;
    const ids = Array.isArray(o.stepIds) ? o.stepIds : Array.isArray(o.refs) ? o.refs : [];
    points.push({
      text: text,
      stepIds: ids.map((x) => String(x)),
      status: String(o.status || ""),
    });
  }
  const outputs = agentBriefLinesOf(b.outputs);
  const blockers = agentBriefLinesOf(b.blockers);
  if (!state && !points.length && !outputs.length && !blockers.length) return null;
  return {
    state: state,
    points: points,
    outputs: outputs,
    blockers: blockers,
    /* 旧名镜像（按轮存档与指纹按这两个名字取值，别删） */
    summary: state,
    items: points,
    stale: !!b.stale,
  };
}
/* 这一轮的存档键 = **该轮末助手消息的时间戳**（与 T4 落盘那一份 roundBriefs 的键同一个口径）。
   没有落点时间戳的轮（连一条助手消息都没有）= 写不进存档，也就不值得补。 */
function agentBriefRoundKeyOf(r) {
  const at = Number(r && r.last && r.last.at) || 0;
  return at ? String(at) : "";
}
/* 调度器手里这一份原始状态（含回填表）；读不到 = null。
   一次绘制只读一次，别逐轮去问（state() 每次都要拷一份 items）。 */
function agentBriefSchedRaw(st) {
  try {
    const S2 = window.MTBriefSched;
    return S2 && typeof S2.state === "function" ? S2.state(st && st.id) : null;
  } catch (_) {
    return null;
  }
}
/* 这一轮的简报从哪来（按优先级）：
     ① 轮上带的（msg.brief，随那条消息一起落盘的那一份）；
     ② 按轮存档 st.roundBriefs[该轮末助手消息 at]（T4 落盘的那一份，回填也写进这里）；
     ③ 调度器手里补好的那一份（state().backfill[key]，刚补完、还没写回存档的那几帧）；
     ④ 还是**最后那一轮** → 调度器手里这一份（正在跑 / 刚跑完，state()）；
     ⑤ 这一窗里**已经给用户看过**的那一版（_roundBriefSeen 的内存副本）。
        ④ 排在 ⑤ 前面是有意的：正在跑的那一轮要读调度器手里最新那版；往前的轮读它自己那份。
   都没有 = null → 卡片摆原文摘录 + 补写状态（不再是一行空白的「本轮未生成简报」）。 */
function agentBriefOfRound(st, r, isLast, sched) {
  const sid = String((st && st.id) || "");
  const key = agentBriefRoundKeyOf(r);
  const own =
    agentBriefNormShape(r && r.last && r.last.brief) ||
    agentBriefNormShape(r && r.user && r.user.brief);
  if (own) {
    agentRoundBriefRemember(sid, key, own);
    return own;
  }
  const arch = agentBriefNormShape(
    key && st && st.roundBriefs && typeof st.roundBriefs === "object"
      ? st.roundBriefs[key]
      : null,
  );
  if (arch) {
    agentRoundBriefRemember(sid, key, arch);
    return arch;
  }
  const x = sched === undefined ? agentBriefSchedRaw(st) : sched;
  const bf = x && x.backfill && key ? x.backfill[key] : null;
  if (bf && bf.hasBrief) {
    const n = agentBriefNormShape({ summary: bf.summary, items: bf.items, stale: bf.stale });
    if (n) {
      agentRoundBriefRemember(sid, key, n);
      return n;
    }
  }
  if (isLast) {
    let last = null;
    try {
      if (x && x.hasBrief)
        last = agentBriefNormShape({ summary: x.summary, items: x.items, stale: x.stale });
    } catch (_) {
      last = null;
    }
    if (last) {
      agentRoundBriefRemember(sid, key, last);
      return last;
    }
  }
  /* ⑤ 之前轮次：这一轮的简报**曾经**上过屏（那时它还是最后那一轮 / 刚定稿），
     但存档没拿到（定稿失败 / 超时 / 写盘失败 / 当时停在「原始」那一片没画过）。
     不许因为换了轮就把它清掉 —— 用户报障的就是这一下（上一轮被清空重置）。 */
  return agentRoundBriefSeenTry(sid, key);
}
/* 缺简报的轮现在是哪一档：{ phase, ahead }。
   phase："" 不需要（有简报）/ "idle" 还没补过 / "queued" 排着 / "running" 补写中 / "err" 没补上；
   ahead：还排在这一件前面的件数（卡片上的进度读数）。一次读全，卡片与指纹用同一份读数。 */
function agentBriefBackfillReadOf(r, sched) {
  const key = agentBriefRoundKeyOf(r);
  const bf = key && sched && sched.backfill ? sched.backfill[key] : null;
  if (!bf) return { phase: "idle", ahead: 0 };
  const phase =
    bf.phase === "queued" || bf.phase === "running" || bf.phase === "err" ? bf.phase : "idle";
  return { phase: phase, ahead: Number(bf.ahead) || 0 };
}
/* 回填一件活要的全部材料（交给调度器去问模型）：这一轮的段序列 + 工具账单 + 答复正文。
   段序列走 agentBriefRoundSourceOf（这一轮自己落地的那条答复消息）：旧轮拿的是定稿后的
   segments / tools，因此在简报里点 @步号 展开的就是同一段原文。 */
function agentBriefBackfillJobOf(st, r) {
  const key = agentBriefRoundKeyOf(r);
  if (!key) return null;
  const src = agentBriefRoundSourceOf(st, r);
  if (!src || !Array.isArray(src.segs) || !src.segs.length) return null;
  return {
    key: key,
    ask: String((r && r.user && r.user.content) || ""),
    segs: src.segs,
    pool: Array.isArray(src.pool) ? src.pool : [],
    answer: String((r && r.last && r.last.content) || ""),
  };
}
/* 进简报页就把**最近 AUTO_ROUNDS 轮**里缺简报的那些排进回填队列（串行、节流、幂等）：
   调度器那边按 key 记账，同一轮不会被排第二次；更早的轮不在这里补 —— 它们交给
   卡上的「补一份」按钮，一次一轮，开页不烧几十次调用。
   两个「别抢」的闸：
     · 已经在案（queued / running / ok / err）的轮直接跳过 —— 这一句每帧都会被叫到，
       不能白采一遍原文；
     · **主链路手里那一轮**（轮末定稿版，S._roundBriefKey 记的就是它）也不碰：那一轮的
       简报归调度器主链路，同一轮问两遍 = 双倍调用，还可能让存档落到另一版上。 */
function agentBriefBackfillAuto(st, rounds, briefs, liveR, sched) {
  const S2 = window.MTBriefSched;
  if (!S2 || typeof S2.backfill !== "function") return 0;
  if (!st || st.brief !== true) return 0; /* 简报模式关着：一件都不补 */
  const list = Array.isArray(rounds) ? rounds : [];
  const n = Math.max(1, Number(S2.AUTO_ROUNDS) || 3);
  const bf = sched && sched.backfill ? sched.backfill : null;
  let ownKey = "";
  try {
    ownKey = S._roundBriefKey instanceof Map ? String(S._roundBriefKey.get(String(st.id)) || "") : "";
  } catch (_) {
    ownKey = "";
  }
  const jobs = [];
  /* 从最后一轮往前数**已落地的** AUTO_ROUNDS 轮（运行中那一轮不算：它归调度器主链路），
     这段区间里缺简报的才排 */
  let seen = 0;
  for (let i = list.length - 1; i >= 0 && seen < n; i--) {
    const r = list[i];
    if (!r || r === liveR) continue;
    seen++;
    if (briefs[i]) continue; /* 已有简报的不补 */
    const key = agentBriefRoundKeyOf(r);
    if (bf && bf[key]) continue; /* 排过 / 补过 / 补败过：不重复排 */
    if (key && key === ownKey) continue; /* 主链路正管着这一轮 */
    const job = agentBriefBackfillJobOf(st, r);
    if (job) jobs.push(job);
  }
  if (!jobs.length) return 0;
  try {
    return Number(S2.backfill(st, jobs)) || 0;
  } catch (_) {
    return 0;
  }
}
/* 这一轮的「步骤原文」池：简报里的步号 N ↔ 这一轮里第 N 个「思考 / 工具 / 出错」条目
   （正文 / 上下文注入 / 压缩不算步 —— 与 app-brief-sched.js 的 briefStepsOf 同一个口径）。
   两个来源：① 答复消息定稿后的分段（重启后也在，池 = m.tools）；
             ② 这一轮还在跑、答复消息尚未落地 → 轨迹层这一轮的条目（池 = st._liveTools）。 */
/* 这一轮**自己落地的那条答复消息**留下的原文（段 + 工具账单）；没有 = null。
   旧轮（回填 / 摘录）只认这一份：绝不去读运行中那一轮的轨迹 —— 那会把别的轮的原文
   摆到这一轮头上（张冠李戴比空白糟得多）。 */
function agentBriefRoundSourceOf(st, r) {
  const m = r && r.last;
  if (!m || !Array.isArray(m.segments) || !m.segments.length) return null;
  const segs = [];
  for (const sg of m.segments) {
    if (!sg) continue;
    const k = String(sg.k || "");
    if (k === "think" || k === "tool" || k === "err") segs.push(sg);
  }
  if (!segs.length) return null;
  return {
    segs: segs,
    pool: Array.isArray(m.tools) ? m.tools.slice() : [],
    at: m.at,
    nodeId: String((st && st.id) || "agent"),
    idx: r.lastIdx,
  };
}
function agentBriefStepSource(st, r) {
  const own = agentBriefRoundSourceOf(st, r);
  if (own) return own;
  const nodeId = String((st && st.id) || "agent");
  const m = r && r.last;
  if (m && Array.isArray(m.segments) && m.segments.length) {
    const segs = [];
    for (const sg of m.segments) {
      if (!sg) continue;
      const k = String(sg.k || "");
      if (k === "think" || k === "tool" || k === "err") segs.push(sg);
    }
    if (segs.length)
      return {
        segs: segs,
        pool: Array.isArray(m.tools) ? m.tools.slice() : [],
        at: m.at,
        nodeId: nodeId,
        idx: r.lastIdx,
      };
  }
  let items = null;
  try {
    items = typeof agentTraceItems === "function" ? agentTraceItems("agent:" + nodeId) : null;
  } catch (_) {
    items = null;
  }
  if (Array.isArray(items) && items.length) {
    const segs = [];
    for (const it of items) {
      if (!it || !it.k) continue;
      if (it.k === "say" || it.k === "ctx" || it.k === "compact") continue;
      if (it.k === "think") segs.push({ k: "think", text: String(it.text || ""), at: it.at });
      else if (it.k === "err") segs.push({ k: "err", text: String(it.text || ""), at: it.at });
      else if (it.k === "tool")
        segs.push({ k: "tool", callId: it.callId, step: it.step, at: it.at });
    }
    if (segs.length)
      return {
        segs: segs,
        pool: Array.isArray(st && st._liveTools) ? st._liveTools.slice() : [],
        at: 0,
        nodeId: nodeId,
        idx: null,
      };
  }
  return null;
}
/* 行展开 / 图展开的展开态按会话记（st._briefOpen，**运行期字段**：不进 agentSessionMetaForDisk
   落盘的那份元数据）。简报刷新 / 整表重建后重画这一块时，用户刚才摊开的那几行还摊着。 */
function agentBriefOpenGet(st, key) {
  try {
    return !!(st && st._briefOpen && st._briefOpen[String(key)]);
  } catch (_) {
    return false;
  }
}
function agentBriefOpenSet(st, key, on) {
  try {
    if (!st) return;
    if (!st._briefOpen) st._briefOpen = Object.create(null);
    if (on) st._briefOpen[String(key)] = 1;
    else delete st._briefOpen[String(key)];
  } catch (_) {}
}
/* 按步号取「原文」的 DOM：逐段交给 dshHistSegEl（历史消息那一支用的就是它，这里不写第二套）。
   思考段一律按「显示」渲染：用户点了这一行就是要读那一段原文，不能被「显示思考」开关
   在这块里悄悄压掉（该开关管的是对话正文那一片）。 */
function agentBriefRawEls(src, stepIds) {
  const out = [];
  if (!src || !Array.isArray(src.segs) || !src.segs.length) return out;
  const pol = dshPolicyOfView(dshTranscriptViewOfSessionId(src.nodeId));
  for (const raw of stepIds) {
    const n = Number(raw);
    if (!(n >= 1) || n > src.segs.length) continue;
    const i = n - 1;
    /* 工具段会从池里取走自己那一条记录：每次都递一份新拷贝，几次展开互不影响 */
    const pool = Array.isArray(src.pool) ? src.pool.slice() : [];
    const el = dshHistSegEl(src.segs[i], pool, src.nodeId, src.idx, i, true, src.at, pol, null);
    if (el) out.push(el);
  }
  return out;
}
/* 简报卡里的一行（一步一行）：未展开时就是普通样式的一行文字；能对上步号的那一行可点，
   点开在**紧邻下方**就地展开那一段原文，再点收回。对不上步号（模型漏写 @步号 / 该轮
   存档里没有那一段）= 不可点，绝不编一段原文出来。 */
function agentBriefStepEl(st, src, it, key) {
  const line = document.createElement("div");
  line.className = "dsh-brief-step" + (it.status === "error" ? " is-err" : "");
  const txt = document.createElement("span");
  txt.className = "dsh-brief-step-txt";
  txt.textContent = it.text;
  line.appendChild(txt);
  /* 可点开的依据是 refs（简报内核里 refs 与 stepIds 同一份步号；旧存档只留 stepIds）：
     一个都对不上这一轮的段 → 这一行不可点，也不建空的展开块。 */
  const stepIds = (it.stepIds || it.refs || []).filter(
    (id) => /^\d+$/.test(String(id)) && src && Number(id) >= 1 && Number(id) <= src.segs.length,
  );
  if (!stepIds.length) return line;
  let raw = null;
  const toggle = (force) => {
    const on = force === true ? true : !(raw && raw.hidden === false);
    if (!raw) {
      raw = document.createElement("div");
      raw.className = "dsh-brief-raw";
      const els = agentBriefRawEls(src, stepIds);
      if (!els.length) {
        const none = document.createElement("div");
        none.className = "dsh-brief-miss";
        none.textContent = I18n.t("这一步的原文已经不在存档里了");
        raw.appendChild(none);
      }
      for (const el of els) raw.appendChild(el);
      if (line.parentNode) line.parentNode.insertBefore(raw, line.nextSibling);
    }
    raw.hidden = !on;
    line.classList.toggle("on", on);
    line.setAttribute("aria-expanded", on ? "true" : "false");
    agentBriefOpenSet(st, key, on);
  };
  line.classList.add("is-openable");
  line.setAttribute("role", "button");
  line.tabIndex = 0;
  line.title = I18n.t("点开读这一步的原文；再点收起");
  line.setAttribute("aria-expanded", "false");
  line.onclick = () => toggle();
  line.onkeydown = (ev) => {
    if (ev && (ev.key === "Enter" || ev.key === " ")) {
      ev.preventDefault();
      toggle();
    }
  };
  /* 展开态由调用方在**把这一行挂进 DOM 之后**再复原（见 agentBriefCardEl）：
     原文块要插在这行自己的 nextSibling 上，那时它才有父节点。 */
  line._dshBriefOpen = () => toggle(true);
  return line;
}
/* ═══════════ 缺简报时的原文摘录（任务 5/8：旧会话回填 · 没简报也不许是空白）══════════
   简报模式是后开的，之前的轮一份简报都没有。这里不再画一行干巴巴的「本轮未生成简报」，
   而是把这一轮的**三处原文各截首句**摆出来（思考 / 工具结果 / 答复，最多 3 行）：
   用户当场就能读到「这一轮做了什么、答了什么」，不必等补写，也不必切回「原始」翻。
   每一行就是简报卡里那一种「一步一行」（agentBriefStepEl）：对得上步号的那两行照样可以
   点开读**完整原文**（思考段 / 工具结果段，走 dshHistSegEl，与卡里的行同一份实现）；
   答复整段本来就在下面渲染，所以它那一行不用点。 */
function agentBriefOneSentence(v, cap) {
  const s = String(v == null ? "" : v).replace(/\s+/g, " ").trim();
  if (!s) return "";
  const m = /^[\s\S]*?[。！？!?；;]/.exec(s);
  const one = String(m ? m[0] : s).trim();
  const n = cap || 140;
  return one.length > n ? one.slice(0, n).trim() + "…" : one;
}
function agentBriefFirstLineOf(v) {
  for (const l of String(v == null ? "" : v).replace(/\r\n?/g, "\n").split("\n")) {
    const s = l.trim();
    if (s) return s;
  }
  return "";
}
/* 摘录三行：思考首句 / 工具结果首句 / 答复首句（有哪几样给哪几样；一样都没有 = 空数组）。
   步号口径与 agentBriefStepSource 的段序号一致（第 i 段的步号 = i + 1）。 */
function agentBriefExcerptLines(src, answer) {
  const lines = [];
  const segs = src && Array.isArray(src.segs) ? src.segs : [];
  const pool = src && Array.isArray(src.pool) ? src.pool : [];
  const byCall = {};
  for (const x of pool) if (x && x.callId) byCall[String(x.callId)] = x;
  let think = "";
  let thinkAt = -1;
  let tool = "";
  let toolAt = -1;
  for (let i = 0; i < segs.length; i++) {
    const sg = segs[i] || {};
    if (thinkAt < 0 && sg.k === "think" && String(sg.text || "").trim()) {
      think = String(sg.text);
      thinkAt = i;
    }
    if (toolAt < 0 && sg.k === "tool") {
      const rec = byCall[String(sg.callId || "")] || null;
      const txt =
        rec && typeof toolResultText === "function" ? String(toolResultText(rec) || "") : "";
      if (txt.trim()) {
        tool = txt;
        toolAt = i;
      }
    }
    if (thinkAt >= 0 && toolAt >= 0) break;
  }
  const th = agentBriefOneSentence(think);
  const tl = agentBriefOneSentence(agentBriefFirstLineOf(tool));
  const an = agentBriefOneSentence(answer);
  if (th) lines.push({ text: I18n.t("思考：") + th, stepIds: [String(thinkAt + 1)], status: "" });
  if (tl) lines.push({ text: I18n.t("工具：") + tl, stepIds: [String(toolAt + 1)], status: "" });
  if (an) lines.push({ text: I18n.t("答复：") + an, stepIds: [], status: "" });
  return lines;
}
/* 缺简报的轮摆在卡位上的那一块：原文摘录（2–3 行）+ 补写状态 + （更早的轮）「补一份」。
   返回 null = 连一行原文、一句状态、一枚按钮都没有（真空白的一轮），调用方退回原来那一行提示。
   canBackfill = 这一轮早于「最近 AUTO_ROUNDS 轮」：只有它们才挂按钮（进页自动补的那几轮不用）。 */
function agentBriefFallbackEl(st, r, src, read, canBackfill) {
  const phase = read && read.phase ? String(read.phase) : "idle";
  const ahead = Number(read && read.ahead) || 0;
  const lines = agentBriefExcerptLines(src, String((r.last && r.last.content) || ""));
  let note = "";
  if (phase === "running") note = I18n.t("正在补这一轮的简报…");
  else if (phase === "queued")
    note = ahead > 0
      ? I18n.t("排队补这一轮的简报（前面还有 {n} 轮）", { n: ahead })
      : I18n.t("排队补这一轮的简报…");
  else if (phase === "err") note = I18n.t("这一轮的简报没能补上");
  /* 「补一份」：更早的轮（进页不会自动补），一次一轮；没材料（连一段原文都没有）就不挂；
     宿主没有回填通道（老壳 / 调度器缺席）也不挂 —— 不给一枚点了不动的按钮。 */
  const canAsk =
    typeof window.MTBriefSched === "object" &&
    window.MTBriefSched &&
    typeof window.MTBriefSched.backfill === "function";
  const job =
    canBackfill && canAsk && (phase === "idle" || phase === "err")
      ? agentBriefBackfillJobOf(st, r)
      : null;
  if (!lines.length && !note && !job) return null;
  const card = document.createElement("div");
  card.className = "dsh-brief-card dsh-brief-excerpt";
  const head = document.createElement("div");
  head.className = "dsh-brief-card-head";
  const title = document.createElement("span");
  title.className = "dsh-brief-card-title";
  /* 有摘录就明说「原文摘录」；一行原文都没有时这块只剩状态，别挂着个空标题 */
  title.textContent = I18n.t(lines.length ? "原文摘录" : "简报");
  head.appendChild(title);
  if (job) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mini dsh-brief-backfill-btn";
    btn.textContent = I18n.t(phase === "err" ? "再补一次" : "补一份");
    btn.title = I18n.t("按需为这一轮补写一份简报（一次只补一轮；不点就不调用模型）");
    btn.onclick = () => {
      const S2 = window.MTBriefSched;
      if (!S2 || typeof S2.backfill !== "function") return;
      try {
        S2.backfill(st, [job]);
      } catch (_) {}
    };
    head.appendChild(btn);
  }
  card.appendChild(head);
  const body = document.createElement("div");
  body.className = "dsh-brief-card-body";
  for (let i = 0; i < lines.length; i++) {
    const key = r.idx + ":ex:" + i;
    const line = agentBriefStepEl(st, src, lines[i], key);
    body.appendChild(line);
    /* 刚才摊开过的那一行还摊着（展开块要在挂进 DOM 之后才复原，同 agentBriefCardEl） */
    if (agentBriefOpenGet(st, key) && typeof line._dshBriefOpen === "function")
      line._dshBriefOpen();
  }
  if (note) {
    const n = document.createElement("div");
    n.className = "dsh-brief-miss";
    n.textContent = note;
    body.appendChild(n);
  }
  card.appendChild(body);
  return card;
}
/* 卡片里的一节（小标题 + 条目行）：lines 为空 → 整节不建（不留空壳、不画空标题）。
   tag 只用来给展开态记账起键名（p = 发现 / o = 产出 / k = 卡点），不进样式口径。 */
function agentBriefSecEl(st, r, body, src, label, lines, tag) {
  const list = Array.isArray(lines) ? lines : [];
  if (!body || !list.length) return null;
  const sec = document.createElement("div");
  sec.className = "dsh-brief-sec dsh-brief-sec-" + tag;
  const h = document.createElement("div");
  h.className = "dsh-brief-sec-h";
  h.textContent = I18n.t(label);
  sec.appendChild(h);
  for (let i = 0; i < list.length; i++) {
    const key = r.idx + ":" + tag + i;
    const it = list[i] && typeof list[i] === "object" ? list[i] : { text: list[i], stepIds: [] };
    const line = agentBriefStepEl(st, src, it, key);
    sec.appendChild(line);
    /* 刚才摊开过的那一行还摊着（展开块要插在这一行之后，所以在挂进 DOM 之后再复原） */
    if (agentBriefOpenGet(st, key) && typeof line._dshBriefOpen === "function")
      line._dshBriefOpen();
  }
  body.appendChild(sec);
  return sec;
}
/* 简报卡（结论式三段式 · 任务 6/8）：
     ① 现状一行 —— 卡的主行、字号略大（.dsh-brief-state）：这一轮「现在是什么状态」；
     ② 「发现」条目列表 —— 每条一句结论；带 refs（= 步号）的那几条可点，点开在**紧邻下方**
        就地展开那一刻的原文；refs 为空的行不可点，也不留空壳（展开块只在点开时才建）；
     ③ 可选两条小节 ——「产出 / 改动」与「卡点 / 待定」，只在有内容时出现（空了连标题都不画）。
   不再有「看步骤图」：结论式简报不需要流程节点图（把结论当流程标签反而增加噪音），
   同时卸掉本文件里对 renderer/app-pele.js 的那条依赖；stale 也不上屏 ——
   「这份简报跟当前轨迹对不上」是给上层重算用的判断，不是给用户读的一行。 */
function agentBriefCardEl(st, r, brief) {
  const card = document.createElement("div");
  card.className = "dsh-brief-card";
  const head = document.createElement("div");
  head.className = "dsh-brief-card-head";
  const title = document.createElement("span");
  title.className = "dsh-brief-card-title";
  title.textContent = I18n.t("简报");
  head.appendChild(title);
  card.appendChild(head);
  const body = document.createElement("div");
  body.className = "dsh-brief-card-body";
  if (brief.state) {
    const sum = document.createElement("div");
    sum.className = "dsh-brief-state";
    sum.textContent = brief.state;
    body.appendChild(sum);
  }
  const src = agentBriefStepSource(st, r);
  agentBriefSecEl(st, r, body, src, "发现", brief.points, "p");
  agentBriefSecEl(st, r, body, src, "产出 / 改动", brief.outputs, "o");
  agentBriefSecEl(st, r, body, src, "卡点 / 待定", brief.blockers, "k");
  card.appendChild(body);
  return card;
}
/* 一轮：轮标题（用户提问，markdown 原样）→ 简报卡 → 最终答复。
   没有简报时（旧会话 / 还没补上 / 补失败了）卡位上摆的是**原文摘录**与补写状态，
   不再是一行空白的「本轮未生成简报」；canBackfill = 这一轮早于最近几轮（挂「补一份」）。 */
function agentBriefRoundEl(st, r, brief, canBackfill, sched) {
  const box = document.createElement("div");
  box.className = "dsh-brief-round";
  const qtext = String((r.user && r.user.content) || "");
  if (qtext.trim()) {
    const q = document.createElement("div");
    q.className = "dsh-brief-q";
    /* 与「原始」子 Tab 里同一条用户消息同一份实现（图行 / markdown 口径一致），
       同一份缓存 holder（m）—— 两边不会互相把对方的缓存挤掉。 */
    q.innerHTML = dshUserBodyHtml(qtext, r.user);
    box.appendChild(q);
  }
  if (brief) box.appendChild(agentBriefCardEl(st, r, brief));
  else {
    const read = agentBriefBackfillReadOf(r, sched === undefined ? agentBriefSchedRaw(st) : sched);
    const fb = agentBriefFallbackEl(st, r, agentBriefRoundSourceOf(st, r), read, canBackfill);
    if (fb) box.appendChild(fb);
    else {
      /* 连一行原文都没有（空轮 / 老存档里什么段都没留下）：如实说一句，但不假装「有简报」 */
      const miss = document.createElement("div");
      miss.className = "dsh-brief-miss";
      miss.textContent = I18n.t("这一轮没有留下可摘的原文，也没有简报");
      box.appendChild(miss);
    }
  }
  if (r.last && String(r.last.content == null ? "" : r.last.content).trim()) {
    const ans = document.createElement("div");
    ans.className = "dsh-brief-answer";
    ans.innerHTML = '<div class="md">' + dshMdHtmlCached(r.last) + "</div>";
    box.appendChild(ans);
  }
  return box;
}
/* ── 运行中的那一轮（live 轮）：简报区里**当场**成为新的一轮 ─────────────────────────
   以前简报区只画「已经落地的消息」：用户发完一句话，要等整轮跑完、答复消息进
   st.messages 之后才多出一轮 —— 跑得越久，那一页越像是没反应。现在这一轮当场出现：
     · 轮标题 = 这一轮的提问（与历史轮同一条 markdown 路径、同一份缓存）；
     · 简报卡 = 调度器手里那一份（renderer/app-brief-sched.js），每办完一步重建一次卡身，
       **sig 没变就一个节点都不碰**；
     · 正文 = 这一轮已经吐出来的 say / err 段（思考与工具不搬过来：它们在「原始」里，
       简报看的是「到哪儿了」）。尾段还是正在流式输出的正文段时，写它的是 paintAgentStream
       那一句 dshSegSetStreamText —— 与 #agent-stream 那一支同一段文本、同一个就地增量口径，
       不重渲 markdown、不重建节点。
   四条纪律（别破）：
     ① 正文块交给 agentLiveSegsEl 的对账（row._dshItemsRef / row._dshRound / 未回来的
        工具卡回退起点原样成立），只喂 say / err 段 —— 每帧建的是「新增段 + 尾段」；
     ② **不挂 #agent-stream / #agent-think**（opts.secondary = true）：那两个 id 的就地更新落点
        永远留给原始子 Tab 那一份，两边同时挂着 id 就会写到错的元素上；
     ③ 简报卡**不进** row._dshSegEls 那份账（它是正文容器外面的兄弟节点）：段对账整份
        重建时不会把它当段删掉，它自己的重建只看卡身那个 sig；
     ④ 轮一落地（答复消息进 st.messages）就整份走历史那一支，这一块一个节点都不留。 */
function agentBriefLiveRoundOf(st, rounds) {
  const last = Array.isArray(rounds) && rounds.length ? rounds[rounds.length - 1] : null;
  if (!st || !last || last.last) return null;
  const live = typeof liveNodeForSession === "function" ? liveNodeForSession(st) : null;
  if (!st.running && !live) return null;
  return last;
}
/* 卡身：调度器那一份；还没有就先摆一句「正在写这一轮的简报…」（失败时摆它那句 note） */
function agentBriefLiveCardEl(st, r, brief, note) {
  if (brief) return agentBriefCardEl(st, r, brief);
  const card = document.createElement("div");
  card.className = "dsh-brief-card";
  const head = document.createElement("div");
  head.className = "dsh-brief-card-head";
  const title = document.createElement("span");
  title.className = "dsh-brief-card-title";
  title.textContent = I18n.t("简报");
  head.appendChild(title);
  card.appendChild(head);
  const body = document.createElement("div");
  body.className = "dsh-brief-card-body";
  const line = document.createElement("div");
  line.className = "dsh-brief-miss";
  line.textContent = note || I18n.t("正在写这一轮的简报…");
  body.appendChild(line);
  card.appendChild(body);
  return card;
}
/* 这一轮的壳：提问 + 卡位（.dsh-brief-live-card 只占位、不画皮）+ 正文块（段容器） */
function agentBriefLiveRoundEl(st, r) {
  const box = document.createElement("div");
  box.className = "dsh-brief-round is-live";
  const qtext = String((r.user && r.user.content) || "");
  if (qtext.trim()) {
    const q = document.createElement("div");
    q.className = "dsh-brief-q";
    /* 与历史轮 / 「原始」子 Tab 里同一条用户消息同一份实现与缓存 */
    q.innerHTML = dshUserBodyHtml(qtext, r.user);
    box.appendChild(q);
  }
  const card = document.createElement("div");
  card.className = "dsh-brief-live-card";
  box.appendChild(card);
  const ans = document.createElement("div");
  ans.className = "dsh-brief-answer dsh-brief-live-ans";
  box.appendChild(ans);
  box._dshBriefCardHost = card;
  box._dshBriefAnsRow = ans;
  return box;
}
/* 调度器手里这一份（简报 + 状态 + 降级那一句）；读不到 = 空（照旧画「正在写…」） */
function agentBriefLiveCardStateOf(st) {
  let x = null;
  try {
    const S2 = window.MTBriefSched;
    if (S2 && typeof S2.state === "function") x = S2.state(st && st.id);
  } catch (_) {}
  return {
    brief:
      x && x.hasBrief
        ? agentBriefNormShape({ summary: x.summary, items: x.items, stale: x.stale })
        : null,
    phase: x ? String(x.phase || "") : "",
    note: x ? String(x.note || "") : "",
  };
}
/* 卡身的指纹：轮号 + 简报正文（现状 / 发现 / 产出 / 卡点四段都要算 —— 只差「产出」那几行
   也得重画）+ 状态 / 降级那一句 + 界面语言（卡里那几节的小标题一变，整张卡就得跟着变）。 */
function agentBriefLiveCardSigOf(r, cs) {
  const b = cs.brief;
  const parts = [String(r ? r.idx : ""), cs.phase, cs.note, b ? "1" : "0"];
  if (b) {
    parts.push(
      String(b.summary.length),
      agentRowHash(b.summary),
      String(b.items.length),
      agentRowHash(
        b.items
          .map((it) => it.text + "\u0001" + it.status + "\u0001" + it.stepIds.join(","))
          .join("\u0002"),
      ),
      agentRowHash(b.outputs.join("\u0002")),
      agentRowHash(b.blockers.join("\u0002")),
    );
  }
  try {
    if (typeof I18n !== "undefined" && I18n && typeof I18n.getLocale === "function")
      parts.push(String(I18n.getLocale() || ""));
  } catch (_) {}
  return parts.join("|");
}
/* 正文 = 这一轮的 say / err 段。按源数组缓存那份过滤结果：轨迹是就地追加的同一个数组，
   长度与尾项都没变就复用上一次那份 —— 段对账才认得出「这一帧没有新段」。 */
function agentBriefLiveSayItems(box, items) {
  const src = Array.isArray(items) ? items : null;
  if (!src || !src.length) return null;
  const tail = src[src.length - 1];
  const c = box._dshBriefSayCache;
  if (c && c.src === src && c.len === src.length && c.tail === tail) return c.out;
  const out = [];
  for (const it of src) if (it && (it.k === "say" || it.k === "err")) out.push(it);
  box._dshBriefSayCache = {
    src: src,
    len: src.length,
    tail: tail,
    out: out.length ? out : null,
  };
  return box._dshBriefSayCache.out;
}
/* 正文块的指纹：段数 + 尾段身份 + 尾段收口态 + 轮号。**不含正文字数** —— 逐 token 的增长
   走 dshSegSetStreamText 就地写，不该让这一块重建。 */
function agentBriefLiveRowSigOf(st, segs) {
  const n = Array.isArray(segs) ? segs.length : 0;
  const tail = n ? segs[n - 1] : null;
  const round = typeof agentTraceRound === "function" ? agentTraceRound("agent:" + st.id) : null;
  return [
    String(n),
    tail ? String(tail.k || "") : "",
    tail ? String(tail.callId || "") : "",
    tail && tail.step != null ? String(tail.step) : "",
    tail && tail.open === false ? "c" : "o",
    String(round || ""),
  ].join("|");
}
/* 运行中那一轮的就地同步：卡身按自己的 sig 重建、正文按段对账（两个 sig 都没变 = 一个节点
   都不碰）。只在这一轮仍然是「运行中那一轮」时被调用（见 agentBriefPanePaint）。 */
function agentBriefLiveSync(st, box, r) {
  if (!st || !box || !r) return;
  const cs = agentBriefLiveCardStateOf(st);
  const cardSig = agentBriefLiveCardSigOf(r, cs);
  const host = box._dshBriefCardHost;
  if (host && box._dshBriefCardSig !== cardSig) {
    box._dshBriefCardSig = cardSig;
    host.textContent = "";
    host.appendChild(agentBriefLiveCardEl(st, r, cs.brief, cs.note));
  }
  const row = box._dshBriefAnsRow;
  if (!row) return;
  const items = typeof agentChatSegItems === "function" ? agentChatSegItems(st) : null;
  const segs = agentBriefLiveSayItems(box, items);
  /* 非分段老路径（拿不到轨迹）：正文只能按累积文本写，落点是一只普通段元素 ——
     与 #agent-stream 那一支同一句 dshSegSetStreamText（有段可画时它就该退场）。 */
  const pending = segs ? "" : String(st._pending || "").trim();
  const rowSig =
    agentBriefLiveRowSigOf(st, segs) + "|" + (segs ? "s" : pending ? "p" : "-");
  if (box._dshBriefRowSig === rowSig) return;
  box._dshBriefRowSig = rowSig;
  if (!segs) {
    row.textContent = "";
    row._dshSegEls = [];
    row._dshItemsRef = null;
    row._dshRound = null;
    row._dshHookEl = null;
    box._dshBriefPlainEl = null;
    if (pending) {
      const plain = document.createElement("div");
      plain.className = "dsh-seg dsh-seg-say dsh-stream";
      plain.dataset.segIdx = "0";
      plain.textContent = String(st._pending || "");
      row.appendChild(plain);
      box._dshBriefPlainEl = plain;
    }
    return;
  }
  box._dshBriefPlainEl = null;
  try {
    agentLiveSegsEl(row, st, null, segs, { secondary: true });
  } catch (e) {
    try {
      console.error(e);
    } catch (_) {}
  }
}
/* 简报区是不是正摊在眼前（摊着才轮到「运行中那一轮」与它的就地写入） */
function agentBriefPaneShown() {
  const pane = document.getElementById("agentBriefPane");
  if (!pane || pane.hidden) return null;
  return pane;
}
/* 摊在眼前 + 运行中那一轮已经挂上（写正文 / 贴底才有落点） */
function agentBriefLivePaneShown() {
  const pane = agentBriefPaneShown();
  return pane && pane._dshBriefLive ? pane : null;
}
/* 流式正文的就地写入：与 #agent-stream 那一支同一个函数、同一段文本。段序由
   agentLiveSegsEl 写在 dataset.segIdx 上；对不上（这一段刚出现 / 刚换段 / 刚收口）→
   排一帧对账，下一帧就有落点了。 */
function agentBriefLiveStreamPaint(st, txt) {
  const pane = agentBriefPaneShown();
  if (!pane) return;
  const box = pane._dshBriefLive;
  if (!box) {
    /* 运行中那一轮还没挂上（用户消息与它同一拍到）：补一帧，不在这里建 DOM */
    agentBriefLiveSoon(st);
    return;
  }
  const row = box._dshBriefAnsRow;
  const segs = row && Array.isArray(row._dshSegEls) ? row._dshSegEls : null;
  const tail = segs && segs.length ? segs[segs.length - 1] : null;
  if (
    tail &&
    tail.classList &&
    tail.classList.contains("dsh-stream") &&
    String((tail.dataset && tail.dataset.segIdx) || "") === String(segs.length - 1)
  ) {
    dshSegSetStreamText(tail, txt);
    return;
  }
  const plain = box._dshBriefPlainEl;
  if (plain && plain.isConnected) {
    dshSegSetStreamText(plain, txt);
    return;
  }
  agentBriefLiveSoon(st);
}
/* 补一帧对账（合并帧，只排一次）：这一轮刚吐出第一段正文时，这一块还没有落点。
   200ms 的自保险闸：对账之后仍然对不上时（调用方那一侧还在变）不连帧重排，等下一份
   增量到了再说 —— 宁可晚一点，也不让这里变成一个每帧都在跑的循环。 */
function agentBriefLiveSoon(st) {
  if (!st || st._briefLiveQueued) return;
  const now = Date.now();
  if (now - (Number(st._briefLiveAt) || 0) < 200) return;
  st._briefLiveAt = now;
  st._briefLiveQueued = true;
  const run = () => {
    st._briefLiveQueued = false;
    try {
      const pane = agentBriefPaneShown();
      const cur = typeof agentSessionState === "function" ? agentSessionState() : null;
      if (pane && cur && String(cur.id) === String(st.id)) agentBriefPanePaint(cur, pane);
    } catch (_) {}
  };
  if (typeof agentUiSoon === "function") agentUiSoon("brief-live", run);
  else run();
}
/* 简报区这一帧要不要重画：会话 id / 消息条数与尾部两条正文 / 每一轮那份简报 /
   每一轮缺简报时的补写状态（phases：排队 / 补写中 / 没补上 —— 进度变了就得重画）/
   界面语言。没变就直接返回 —— 每帧都会走到这里，200 轮的 markdown 不能白重建一遍。 */
function agentBriefPaneSigOf(st, rounds, briefs, phases) {
  const msgs = Array.isArray(st && st.messages) ? st.messages : [];
  const parts = [String((st && st.id) || ""), String(msgs.length), String(rounds.length)];
  const tail = Math.max(0, msgs.length - 2);
  for (let i = tail; i < msgs.length; i++) {
    const t = String((msgs[i] && msgs[i].content) || "");
    parts.push(t.length + ":" + agentRowHash(t));
  }
  for (let i = 0; i < briefs.length; i++) {
    const b = briefs[i];
    if (!b) {
      parts.push("-");
      continue;
    }
    parts.push(
      b.summary.length +
        ":" +
        agentRowHash(b.summary) +
        "/" +
        b.items.length +
        ":" +
        agentRowHash(
          b.items
            .map((it) => it.text + "\u0001" + it.status + "\u0001" + it.stepIds.join(","))
            .join("\u0002"),
        ) +
        /* 产出 / 卡点两节（任务 6/8）：它们也在卡上，变了同样得重画 */
        "/" +
        agentRowHash(b.outputs.join("\u0002")) +
        "/" +
        agentRowHash(b.blockers.join("\u0002")),
    );
  }
  /* 补写状态（排队 / 补写中 / 没补上）+ 队列进度：不发请求也在变，必须进指纹 */
  const ph = Array.isArray(phases) ? phases : [];
  for (let i = 0; i < ph.length; i++) if (ph[i]) parts.push("~" + i + ":" + ph[i]);
  try {
    if (typeof I18n !== "undefined" && I18n && typeof I18n.getLocale === "function")
      parts.push(String(I18n.getLocale() || ""));
  } catch (_) {}
  return parts.join("|");
}
/* 简报区整份重画（只在「停在简报这一片」时被调用，见 agentBriefTabsSync 与下面的画笔注册）。
   运行中那一轮**不参与**整份重画的指纹：它由 agentBriefLiveSync 就地维护（卡身自己的 sig +
   正文块自己的段对账），所以「一步落地」不会把整页（含前面每一轮的 markdown）重建一遍。
   进到这一页就先给最近几轮缺简报的排上回填（任务 5/8，幂等）：补写状态变了指纹就变，
   于是「排队 → 补写中 → 补好」这一路的进度会自己上屏，不用另立一条刷新链。 */
function agentBriefPanePaint(st, pane) {
  if (!pane) pane = document.getElementById("agentBriefPane");
  if (!pane || !st) return;
  const rounds = agentBriefRoundsOf(st.messages);
  const liveR = agentBriefLiveRoundOf(st, rounds);
  let sched = agentBriefSchedRaw(st);
  const briefs = rounds.map((r, i) =>
    r === liveR ? null : agentBriefOfRound(st, r, i === rounds.length - 1, sched),
  );
  /* 进页即补：只排最近 AUTO_ROUNDS 轮（更早的轮挂在卡上的「补一份」按钮上） */
  const added = agentBriefBackfillAuto(st, rounds, briefs, liveR, sched);
  if (added) sched = agentBriefSchedRaw(st); /* 刚排进去的那几轮要立刻上屏（排队 / 补写中） */
  const phases = rounds.map((r, i) => {
    if (r === liveR || briefs[i]) return "";
    const read = agentBriefBackfillReadOf(r, sched);
    if (read.phase === "idle") return "";
    return read.phase + (read.ahead ? ":" + read.ahead : "");
  });
  const sig = agentBriefPaneSigOf(st, rounds, briefs, phases);
  /* 滚动口径（用户报障：简报更新时显示位置会回弹）——
     整份重画要把容器清空再逐轮重建，而运行中那一轮的正文是**最后**才由 agentBriefLiveSync
     填回去的（在那之前只剩一块空壳）。所以「清空前记一笔、建完立刻还原」必然是把位置还原到
     一个**变矮了的**容器上：还原值被浏览器夹小，正文填回来之后位置就停在半路 —— 每次简报
     刷新都把用户正在看的地方弹走一次。现在的口径：**更新一律不动滚动条**：
       · 重画前只记两个数：当前位置 keep、当时是不是贴底 wasBottom；
       · 整份重建（含运行中那一轮的就地同步、尾段正文补写）全部做完之后，才还原一次位置 ——
         当时贴底就还回底部（否则「贴底却在更新时往上跳」），否则按原像素位置还原；
       · 之后滚不滚、滚到哪，全交给用户自己（这里不再追底、不做吸附）。
     指纹没变的那一帧一个字节都不写。 */
  let rebuilt = false;
  let keepTop = 0;
  let wasBottom = false;
  if (pane._dshBriefSig !== sig) {
    pane._dshBriefSig = sig;
    rebuilt = true;
    keepTop = Math.max(0, Number(pane.scrollTop) || 0);
    try {
      wasBottom = isScrollNearBottom(pane, CONV_STICK_SLACK);
    } catch (_) {
      wasBottom = false;
    }
    pane.textContent = "";
    pane._dshBriefLive = null;
    /* 「补一份」只挂在更早的轮上：最近 AutoRounds 个**已落地**的轮是进页自动补的，不必再给按钮 */
    const autoN = Math.max(
      1,
      Number((window.MTBriefSched && window.MTBriefSched.AUTO_ROUNDS) || 3),
    );
    let autoFrom = rounds.length;
    for (let i = rounds.length - 1, seen = 0; i >= 0 && seen < autoN; i--) {
      if (rounds[i] === liveR) continue;
      autoFrom = i;
      seen++;
    }
    for (let i = 0; i < rounds.length; i++) {
      if (rounds[i] === liveR) {
        const box = agentBriefLiveRoundEl(st, rounds[i]);
        pane._dshBriefLive = box;
        pane.appendChild(box);
      } else
        pane.appendChild(
          agentBriefRoundEl(st, rounds[i], briefs[i], i < autoFrom, sched),
        );
    }
  } else if (liveR && (!pane._dshBriefLive || pane._dshBriefLive.parentNode !== pane)) {
    /* 指纹没动但这一轮刚进入运行（消息与它的指纹恰好同一拍到）：补挂一次 */
    const box = agentBriefLiveRoundEl(st, liveR);
    pane._dshBriefLive = box;
    pane.appendChild(box);
  }
  if (!liveR) {
    /* 已经落地 / 不再运行：这一块整份撤掉（这一轮由历史那一支画）。
       撤掉最高的一块同样会让容器变矮 —— 位置按重建前的口径还原一次。 */
    if (pane._dshBriefLive && pane._dshBriefLive.parentNode === pane)
      pane.removeChild(pane._dshBriefLive);
    pane._dshBriefLive = null;
    if (rebuilt) agentBriefPaneScrollRestore(pane, keepTop, wasBottom);
    return;
  }
  agentBriefLiveSync(st, pane._dshBriefLive, liveR);
  /* 停在别处（原始子 Tab / 画布）时错过的那几帧正文：回到这一片时按当前段文本补一次。
     就地写、不重建；尾段已经收口（say-end 到了）就不写 —— 那一段要按 markdown 渲染，
     由上面 agentBriefLiveSync 的段对账负责。 */
  const items = typeof agentChatSegItems === "function" ? agentChatSegItems(st) : null;
  const tail = items && items.length ? items[items.length - 1] : null;
  if (tail && tail.k === "say" && tail.open !== false)
    agentBriefLiveStreamPaint(st, String(tail.text || ""));
  /* 位置的唯一还原点：内容（含运行中那一轮的正文）全部就位之后才写，见函数开头的口径 */
  if (rebuilt) agentBriefPaneScrollRestore(pane, keepTop, wasBottom);
}
/* 整份重画之后的滚动还原（简报区里唯一写这只容器 scrollTop 的地方）：
   只把用户重建前那一刻的位置放回去 —— 当时贴底就还回底部（内容在下面长了，不还回去
   就会被甩在上面），否则按原像素位置还原并夹在合法范围内；值没变就不写，
   不制造多余的 scroll 事件、也不去动「要不要跟随底部」那个用户意图标记。 */
function agentBriefPaneScrollRestore(pane, keep, wasBottom) {
  if (!pane) return;
  const max = Math.max(
    0,
    (Number(pane.scrollHeight) || 0) - (Number(pane.clientHeight) || 0),
  );
  const want = wasBottom
    ? max
    : Math.min(Math.max(0, Number(keep) || 0), max);
  const cur = Number(pane.scrollTop) || 0;
  if (cur === want) return;
  /* 走 setConvScrollTop（程序滚动带序号守卫）：这一笔是我们还原的，不能被当成
     「用户自己滚了一下」，否则会顺手改写「是否跟随底部」那个用户意图标记。 */
  if (typeof setConvScrollTop === "function") setConvScrollTop(pane, want);
  else pane.scrollTop = want;
}
/* 调度器把简报刷新好了 → 只重画简报区这一块（不触发整表重建）。注册的是
   app-brief-sched.js 留给「卡片层」的那一个画笔；别的会话 / 没停在简报这一片时直接返回。
   加载期先绑一次（index.html 里 app-brief-sched.js 排在 app-assist.js 之前），
   agentBriefTabsSync 每帧再兜一次 —— 万一调度器是后到的，也照样能绑上（幂等）。 */
let _dshBriefPainterBound = false;
function agentBriefPainterBind() {
  if (_dshBriefPainterBound) return;
  try {
    const S2 = window.MTBriefSched;
    if (!S2 || typeof S2.setPainter !== "function") return;
    S2.setPainter((sid, _state) => {
      /* 定稿版落地 = 「按轮存档」的写时机（任务 4/8 ③）：调度器每次摆好状态都会经这枚画笔，
         「定稿版落地」正是它最后一次摆状态的那一刻 —— 与下面那块画图**无关地**先跑一遍：
         落盘不该被「眼前这条会话停在原始子 Tab / 简报区没显示」挡住。
         只认定稿版、一轮只写一次、写盘失败降级为内存可见，口径见 agentRoundBriefPersist。 */
      try {
        agentRoundBriefPersist(sid, _state);
      } catch (e) {
        try {
          console.error("[brief] 定稿存档失败", e);
        } catch (_) {}
      }
      /* 回填（任务 5/8 ③）：调度器把旧轮补好的那几份，也在这同一处走同一通道写回存档 ——
         写过的键记在同一份账上，所以每帧跑也只会写「刚补成的那几条」。 */
      try {
        agentRoundBriefFlushBackfill(sid, _state);
      } catch (e) {
        try {
          console.error("[brief] 回填存档失败", e);
        } catch (_) {}
      }
      /* 定稿那一版同时留一份在内存里（按该轮的存档键，见 _roundBriefSeen 的说明）：
         写盘失败 / 当时停在「原始」那一片没画过 / 下一轮一开始调度器就换成了新版 ——
         这三种情形下，用户已经看过的那一版都不该消失。
         只认定稿版：中途版对应的键还没轮到它（S._roundBriefKey 记的是**上一轮末**的答复），
         照那个键记就会把上一轮的简报盖成这一轮的内容。 */
      try {
        if (_state && _state.final === true && _state.hasBrief) {
          const key = String(
            (S._roundBriefKey instanceof Map ? S._roundBriefKey.get(String(sid)) : "") || "",
          );
          const n = key
            ? agentBriefNormShape({
                summary: _state.summary,
                items: _state.items,
                stale: _state.stale,
              })
            : null;
          if (n) agentRoundBriefRemember(sid, key, n);
        }
      } catch (e) {
        try {
          console.error("[brief] 定稿留内存副本失败", e);
        } catch (_) {}
      }
      try {
        const st = typeof agentSessionById === "function" ? agentSessionById(sid) : null;
        if (!st || st.id !== agentViewId()) return;
        const pane = document.getElementById("agentBriefPane");
        if (!pane || pane.hidden) return;
        agentBriefPanePaint(st, pane);
      } catch (_) {}
    });
    _dshBriefPainterBound = true;
  } catch (_) {}
}
agentBriefPainterBind();


/* ── 历史存档兼容：曾被「会话轮次回滚」回滚过的轮次消息不进上下文 ──────────
 * 会话轮次回滚功能已移除（旧入口挂在用户消息下方，账本 / 对象库 / journal 捕获
 * 四条链路一并删掉），这里只保留最小只读兼容：历史存档里可能还留着当时写下的
 * `_rolledBack` 标记，那些轮的内容已按用户意愿撤销、与实际文件状态不符，
 * 仍照旧摘在上下文之外，避免它们重新回到对话里。不写任何标记、不碰存档。 */
function activeSessionMessages(list) {
  const arr = Array.isArray(list) ? list : [];
  for (const m of arr) if (m && m._rolledBack) return arr.filter((x) => !(x && x._rolledBack));
  return arr;
}

/* ── 会话条目窗口：每个会话最多同时渲染 AGENT_MAX_VISIBLE_ITEMS 条，更早的靠手动
      「显示更早内容」展开（+AGENT_LOAD_MORE_ITEMS / 次）────────────────────
   为什么按「条目」而不按「轮」：一轮任务可能吐出上百个思考 / 工具段（长任务里很常见），
   整表重绘时每个段都是一次 DOM 构建（思考段还带 markdown / 译文），内容或思考一多就把
   窗口卡死 —— 而按轮算时这些段全都算在「最近 10 轮」里，一轮就能塞满整张列表。
   条目口径 = 真正落进 DOM 的时间线块：
     · 能按段渲染的消息（dshMsgSegsViewable）→ 每个段一条（思考 / 正文 / 工具）；
     · 其余消息（用户消息、退回整条渲染的老消息）→ 整条算一条。
   只影响渲染，不动 st.messages 本身：上下文与存档口径一个字节都不变。 */
const AGENT_MAX_VISIBLE_ITEMS = 200;
const AGENT_LOAD_MORE_ITEMS = 200;
function agentEntryCount(m) {
  if (
    m &&
    m.role === "assistant" &&
    typeof dshMsgSegsViewable === "function" &&
    dshMsgSegsViewable(m)
  )
    return Math.max(1, m.segments.length);
  return 1;
}
/* 全局搜索跳进一条「已被手动压缩折起来」的消息时，先把它的折组展开 ——
   折叠默认收起（组内消息一条都不渲染），不展开就等于「跳过去什么都没有」。
   只动命中消息所在的那一个折组，别的折组照旧（用户的展开态不被覆盖）。 */
function agentRevealFoldedMessage(st, idx) {
  try {
    const msgs = (st && st.messages) || [];
    const m = msgs[Number(idx) || 0];
    const gid = m && m._fold ? String(m._fold) : "";
    if (!gid || !st) return false;
    st.foldOpen = Object.assign({}, st.foldOpen);
    if (st.foldOpen[gid]) return false;
    st.foldOpen[gid] = true;
    agentMarkSessionDirty(st.id);
    return true;
  } catch (_) {
    return false;
  }
}
/* 从尾部往前凑条目预算：返回可见起点 start、以及起点那条消息要跳过的前置条目数 skip。
   只有能按段裁的消息才可能被裁（留下尾部段，head 照常渲染）；装不下整条的普通消息
   直接不进窗口，交给最前端的「显示更早内容」。 */
function agentEntrySlice(st) {
  const msgs = Array.isArray(st && st.messages) ? st.messages : [];
  /* 手动压缩的折组：收起时整组只算**那一行折叠条**（1 条），组内消息不占条目预算 ——
     否则压掉几百条的会话里，窗口会被这些根本不渲染的消息吃光，折叠条自己也被挤到
     「显示更早内容」后面去。展开的折组照常逐条计（见 agentFoldRowEl）。 */
  const foldOpen = (st && st.foldOpen) || {};
  const foldSeen = Object.create(null);
  const costs = msgs.map((m) => {
    const gid = m && m._fold ? String(m._fold) : "";
    if (!gid) return agentEntryCount(m);
    if (foldOpen[gid]) return agentEntryCount(m);
    if (foldSeen[gid]) return 0;
    foldSeen[gid] = 1;
    return 1;
  });
  let total = 0;
  for (const c of costs) total += c;
  let budget = Number(st && st._visItems);
  if (!Number.isFinite(budget) || budget < 1) budget = AGENT_MAX_VISIBLE_ITEMS;
  if (budget > total) budget = total;
  let acc = 0;
  let start = msgs.length;
  let skip = 0;
  for (let i = msgs.length - 1; i >= 0; i--) {
    const room = budget - acc;
    if (costs[i] > room) {
      /* 预算在同一段里用完：能按段裁就把这条消息的尾部段留在窗口里 */
      if (room > 0 && dshMsgSegsViewable(msgs[i])) {
        start = i;
        skip = costs[i] - room;
        acc = budget;
      }
      break;
    }
    acc += costs[i];
    start = i;
  }
  return { msgs, start, skip, total, shown: acc, vis: budget };
}
/* 让第 idx 条消息（含其后全部条目）落进窗口所需的最小预算：全局搜索跳转旧消息时用 */
function agentEntryBudgetFrom(st, idx) {
  const msgs = Array.isArray(st && st.messages) ? st.messages : [];
  if (!msgs.length) return AGENT_MAX_VISIBLE_ITEMS;
  const at = Math.max(0, Math.min(Number(idx) || 0, msgs.length - 1));
  let n = 0;
  for (let i = at; i < msgs.length; i++) n += agentEntryCount(msgs[i]);
  return Math.max(1, n);
}
/* 写剪贴板：走全渲染层唯一出口（renderer/app-clipboard.js 的三级链路：
   ① navigator.clipboard.writeText → ② preload 桥 → ③ execCommand 兜底）。
   这里保留老名字，是因为本文件与 app-db.js / app-fileview.js 都以 dshClipboardWrite 取它。
   契约：返回 Promise<{ ok, via, error }>，**任何情况下都不 reject**（失败以 ok:false 表达），
   所以调用方请读 r.ok，别再指望 catch 到失败。 */
function dshClipboardWrite(txt) {
  return appClipboardWrite(txt);
}
/* ═══════════ 消息栏草稿的「视图键」（本轮需求:未输入完毕发送的内容切窗口不许丢） ═══════════
   同一只输入框（#agentInput）在三种上下文里装的是三份不同的草稿，按视图键存取：
     · 会话页的当前会话          → 键 = 会话 id（沿用 session._draft，随会话落盘）
     · 应用开发页显示的那条会话  → 键 = 该会话 id（显示覆盖不改归属，与上一条同源）
     · 应用开发页首轮态（还没有会话）→ 键 = "\u0000dev-first:<appId>"：
       那只占位空会话不在会话表里、每次整页重绘都被换掉，草稿挂不到对象上 ——
       交给 app-apps-dev.js 按应用存（config.appsDevDrafts，落盘口径与 appsDevLastApp 同源）。
   键里带上 appId 的理由：切应用时框里的字要先退回**上一个**应用、再填新应用的；
   键跟着变，存与取才各有其主（否则 A 的半截需求会跟着跑到 B 名下）。
   历史 bug（本轮需求本体）：草稿只在「切换会话那一刻」从 DOM 抄一次，且只认会话表里的
   对象 —— 开发页首轮态那只框不属于任何会话，一次整页重绘 / 自动选会话 / 关页回收
   （appsDevViewClear → renderAgentSession）就把用户写了一半的开发需求整段丢掉。 */
const AGENT_DEV_FIRST_KEY = "\u0000dev-first:";
function agentDraftKeyNow() {
  if (agentViewOverrideOn()) {
    const id = agentViewId();
    if (id) return id;
    let appId = "";
    try {
      if (typeof appsDevDraftAppId === "function")
        appId = String(appsDevDraftAppId() || "");
    } catch (_) {
      appId = "";
    }
    return AGENT_DEV_FIRST_KEY + appId;
  }
  return String(activeAgentId() || "");
}
/* 把某个视图键下的草稿写回它自己的家（真会话 = session._draft；首轮态 = 应用草稿槽） */
function agentDraftStash(key, value) {
  const k = String(key == null ? "" : key);
  const v = String(value == null ? "" : value);
  if (k.indexOf(AGENT_DEV_FIRST_KEY) === 0) {
    try {
      if (typeof appsDevDraftSave === "function")
        appsDevDraftSave(k.slice(AGENT_DEV_FIRST_KEY.length), v);
    } catch (_) {}
    return;
  }
  const s = k ? agentSessions().find((x) => x && x.id === k) : null;
  if (s) s._draft = v;
}
/* 取某个视图键下的草稿（首轮态走应用草稿槽；真会话走它自己的 _draft） */
function agentDraftLoad(key, st) {
  const k = String(key == null ? "" : key);
  if (k.indexOf(AGENT_DEV_FIRST_KEY) === 0) {
    try {
      if (typeof appsDevDraftLoad === "function")
        return String(appsDevDraftLoad(k.slice(AGENT_DEV_FIRST_KEY.length)) || "");
    } catch (_) {}
    return "";
  }
  const s = k ? agentSessions().find((x) => x && x.id === k) : null;
  if (s) return String(s._draft || "");
  return String((st && st._draft) || "");
}
/* 输入即记（与长任务草稿表 ltDraftBind 同一纪律：不靠失焦、不靠重绘那一刻）。
   挂钩点 = app-boot.js 里 #agentInput 的 input 监听；这样任何一次整页重绘 / 自动选会话
   都能拿到最新那半截字，而不是等下一次「切换会话」才从 DOM 里抄。 */
function agentDraftTick() {
  const inp = document.getElementById("agentInput");
  if (!inp) return;
  agentDraftStash(agentDraftKeyNow(), inp.value);
}
/* ── 会话视图的刷新节奏（本次需求 · 会话运行期间画布间歇性卡顿）────────────────
 * 用户口径：会话只是在写文件 / 跑命令、画布一个节点都没动，也周期性顿一下。会话侧的
 * 三处热路径因此收口：
 *   ① 正文 / 思考：每 token 一次 `textContent = 全文` + 贴底滚动 = 每帧都在布局；
 *   ② 工具事件（tool / tool-result / tool-preparing）：原先每次都 `renderAgentSession()`
 *      **整表重建** —— 连几百条历史消息的 markdown 一起重渲，这是最大的整块开销；
 *   ③ 后台会话（用户正看着画布）：一行 DOM 都不该刷，只在本轮结束时落一次。
 * 做法：① 走 30fps 合并器（app-render-perf.js 的 frameFor，尾沿取最新）；
 *      ② 改成就地增量（agentLiveRepaint 只对账运行中那一行）；③ 由 `mine` 闸 + 收尾那一帧负责。
 * 没有 MTNodePerf（老壳 / node 冒烟单测）时全部退回改动前的同步路径，行为不变。 */
function agentUiSoon(key, fn) {
  const P = window.MTNodePerf;
  if (P && typeof P.frameFor === "function") {
    P.frameFor("agent:" + key, fn);
    return;
  }
  try {
    fn();
  } catch (e) {
    try {
      console.error(e);
    } catch (_) {}
  }
}
/* 把排队中的合并帧立刻跑完（换轮 / 收尾 / 切会话前用）：不跑掉的话，下一帧会拿着
   「上一轮的旧内容」写进刚重建好的 DOM —— 那就是残文与错位。 */
function agentFlushUiFrames() {
  const P = window.MTNodePerf;
  if (P && typeof P.flushAllFrames === "function") {
    try {
      P.flushAllFrames();
    } catch (_) {}
  }
  /* 长文降级的尾随定时器与整表重建的限频定时器都是「排队中的一帧」，换轮 / 收尾 /
     切会话前必须一并跑完，否则它们会拿着新状态往重建后的 DOM 上再写一次。 */
  const st = typeof agentSessionState === "function" ? agentSessionState() : null;
  if (st && st._streamSlowTimer) {
    clearTimeout(st._streamSlowTimer);
    st._streamSlowTimer = 0;
  }
  if (_dshRebuildTimer) {
    clearTimeout(_dshRebuildTimer);
    _dshRebuildTimer = 0;
    _dshRebuildAt = Date.now();
    try {
      renderAgentSession();
    } catch (_) {}
  }
}
/* 整表重建的第二道闸（本次需求）：一轮任务里每个 step 收尾都会来一次 say-end，
   3 条会话并行时就是几十次「上千条历史消息 + markdown 全量重渲」，与流式帧一起把渲染
   主线程顶满。这里把同一拍里的多次请求合并，两次真重建之间至少隔 DSH_REBUILD_MIN_GAP_MS。
   重建不依赖「这是第几次」，晚一点这次读到的永远是最新状态，所以延后不丢内容。 */
const DSH_REBUILD_MIN_GAP_MS = 400;
let _dshRebuildTimer = 0;
let _dshRebuildAt = 0;
function agentRebuildSoon() {
  if (_dshRebuildTimer) return;
  /* 接管闸（assist.isolation = on）：连这一次整表重建都不排队（状态由 S 自己长，
     隔离页按事件帧画；闸一落由 app-assist-isolation.js 补画一帧） */
  if (agentPaintHeld()) return;
  const wait = Math.max(0, DSH_REBUILD_MIN_GAP_MS - (Date.now() - _dshRebuildAt));
  _dshRebuildTimer = setTimeout(() => {
    _dshRebuildTimer = 0;
    _dshRebuildAt = Date.now();
    agentUiSoon("rebuild", () => renderAgentSession());
  }, wait);
}
/* ── 流式正文的「排版预算」闸（本次需求 · 会话运行期间画布卡顿）────────────────
 * 真机实测（隔离实例 · 真渲染层 · 202 条历史消息）：每写一次流式正文再做一次贴底
 * （读 clientHeight / scrollHeight → 强制排版），耗时随**这一段正文自身的长度**上涨，
 * 历史条数几乎不影响（10 条 3.4 ms / 200 条 4.2 ms，同一段 8 KB 文本）：
 *     4 KB → 2.4 ms/帧   8 KB → 3.4 ms    16 KB → 7.9 ms
 *    32 KB → 14.7 ms    48 KB → 22.3 ms   64 KB → 32.6 ms
 * 按 30fps 折算 = 7% / 10% / 24% / 44% / 67% / 98% 的主线程占用 —— 一段长回答写到
 * 后半程，光「把这行字排一遍」就能把主线程吃满，用户看到的就是持续卡顿。
 * 这件事搬不到别的 CPU 核（排版只发生在渲染主线程），只能少排几次：按长度分档降帧，
 * 短正文完全不受影响（≤12KB 照旧 30fps），越长越稀；丢掉的那几帧由尾随定时器补上，
 * 定稿仍由 say-end 的 markdown 收口（那份也吃 dshMdCached 的缓存）。 */
const DSH_STREAM_TIERS = [
  { max: 12 * 1024, gap: 0 },      /* ≤12KB：不降级，跟 30fps 合并器走 */
  { max: 32 * 1024, gap: 83 },     /* ≤32KB：12fps（7.9ms × 12 ≈ 9% 主线程） */
  { max: 64 * 1024, gap: 143 },    /* ≤64KB：7fps（22ms × 7 ≈ 15%） */
  { max: Infinity, gap: 250 },     /* 更长：4fps（33ms × 4 ≈ 13%） */
];
function dshStreamGapFor(len) {
  const n = Number(len) || 0;
  for (const t of DSH_STREAM_TIERS) if (n <= t.max) return t.gap;
  return 250;
}
/* 流式正文尾段的就地刷新（原 text / err 分支里那一段，抽出来给合并器调用）。
   分段模式：尾段还是 say 且元素对得上 → 只写文本；对不上（刚切段 / 刚收口）→ 整表重建
   一次对齐 DOM；非分段（老路径 / 节点绑定运行）→ 直接写 #agent-stream。 */
function paintAgentStream(st) {
  if (!st || !agentViewIs(st)) return;
  /* 接管闸（assist.isolation = on）：会话区由隔离页画 —— 这一帧连 #agent-stream 都不碰，
     底下那一段正文的 markdown 也就一次都不解析（那是长回答里最贵的一笔）。 */
  if (agentPaintHeld()) return;
  const el = document.getElementById("agent-stream");
  const items = agentChatSegItems(st);
  /* 尾段不是正文（思考 / 工具正在长）：正文段一出现就会成为尾段，下一帧自会画它 ——
     为这一帧整表重建得不偿失。
     尾段已经收口（say-end 已到 = 定稿）：交给 say-end 那一支按 markdown 重建，这里不重复。 */
  if (items && items.length) {
    const last = items[items.length - 1];
    if (!last || last.k !== "say" || last.open === false) return;
  }
  const seg = items ? agentLiveSegTail(items, el, "say") : null;
  const txt = seg ? String(seg.text || "") : String(st._pending || "");
  /* 长文降级（本次需求）：按这一段正文的长度分档降帧（分档与实测依据见 DSH_STREAM_TIERS）。
     超过 DSH_STREAM_PLAIN_MAX 时额外挂一行「正在长文降级」提示；最后一份增量由尾随定时器
     补上（定稿仍由 say-end 整段 renderMarkdown 收口）。 */
  const streamGap = dshStreamGapFor(txt.length);
  if (el && streamGap > 0) {
    dshStreamHintSet(el, txt.length > DSH_STREAM_PLAIN_MAX);
    const now = Date.now();
    if (now - (Number(el.__dshStreamPaintedAt) || 0) < streamGap) {
      if (!st._streamSlowTimer) {
        st._streamSlowTimer = setTimeout(() => {
          st._streamSlowTimer = 0;
          if (agentViewIs(st)) agentUiSoon("stream", () => paintAgentStream(st));
        }, streamGap);
      }
      return;
    }
    el.__dshStreamPaintedAt = now;
  } else if (el) {
    dshStreamHintSet(el, false);
  }
  if (seg) {
    const txtSeg = String(seg.text || "");
    dshSegSetStreamText(el, txtSeg);
    /* 简报子 Tab 里「运行中那一轮」的正文：同一段文本、同一个就地增量（不重渲 markdown）。
       那一片没摊着时它自己直接返回，原始子 Tab 的行为一个字都不变。 */
    agentBriefLiveStreamPaint(st, txtSeg);
  } else if (items || !el) renderAgentSession();
  else {
    dshSegSetStreamText(el, st._pending);
    /* 非分段老路径同理：简报区那一份也按同一段文本就地写 */
    agentBriefLiveStreamPaint(st, String(st._pending || ""));
  }
  /* 贴底只在消息列**真的在屏上**时做：display:none 的会话（用户正看着画布）读
     scrollHeight 也一样要过一遍排版账，白白占住主线程；不可见时连这一次都省掉。 */
  const conv = $("#agentList");
  if (conv && conv.clientHeight > 0) scrollElToBottomIfStuck(conv);
  const bpane = typeof agentBriefLivePaneShown === "function" ? agentBriefLivePaneShown() : null;
  if (bpane && bpane.clientHeight > 0) scrollElToBottomIfStuck(bpane);
}
/* 工具事件的就地增量刷新：只重画「运行中那一行」里还没定稿的段（agentLiveSegsEl 的对账口径
   —— 尾段 + 最早那张未回来的工具卡），历史消息一条都不重建。
   拿不到 live 容器（非分段老路径 / 容器已随重绘被摘走）才退回整表重建：
   宁可多花一次，也不能让工具卡停在「运行中」不动。
   **但退回也得排队**（本次需求 · 会话运行期间画布卡顿）：整表重建在 200 条消息的列表上
   实测 114 ms，而工具事件是按「调用 → 结果」成对来的，一次会话里几十次 —— 直接同步重建
   等于把 114 ms 的块连成一片。改走 agentRebuildSoon 的 400 ms 合并闸：早一次晚一次读到的
   都是最新状态，两次真重建之间不会再连着砸主线程。 */
function agentLiveRepaint(st) {
  if (!st || !agentViewIs(st)) return;
  /* 接管闸（assist.isolation = on）：运行中那一行也不画（状态仍在 S 里照常长） */
  if (agentPaintHeld()) return;
  const items = agentChatSegItems(st);
  const box = st._liveBox;
  const list = $("#agentList");
  if (
    !items ||
    !box ||
    box.nodeType !== 1 ||
    !box.isConnected ||
    !list ||
    !list.contains(box)
  ) {
    agentRebuildSoon();
    return;
  }
  const live = liveNodeForSession(st);
  try {
    agentLiveSegsEl(box, st, live, items);
  } catch (e) {
    try {
      console.error(e);
    } catch (_) {}
    agentRebuildSoon();
    return;
  }
  /* 这条快路径只重画段容器 —— 段是逐段 appendChild 挂到 live 行上的，新段一到就把
     指示挤到中间去了，所以对账完必须把指示钉回行尾（幂等，只移位不重建）。
     父节点不是 live 行（.dsh-msg）时不动手：宁可少挂一次，也不往错的地方挂。 */
  const lbRow = box.parentNode;
  if (lbRow && lbRow.nodeType === 1 && lbRow.classList && lbRow.classList.contains("dsh-msg"))
    dshLiveThinkSync(lbRow, st, live, items);
  if (list.clientHeight > 0) scrollElToBottomIfStuck(list);
}
/* ── 隔离接管闸（assist.isolation = on 的接管档）──────────────────────────────
 * on 档下这三股流（会话区 / 活动流 / 文件树）的绘制唯一出口是隔离页
 * （renderer/app-assist-isolated.js）：主窗这一侧**只更新状态、不再落 DOM**。
 * 闸的真源在 renderer/app-assist-isolation.js（window.assistIsoHold）：它只在
 * 「on 档 + 宿主在位 + 页面已就绪 + 隔离进程没崩」时回 true；所以 off / window 档、
 * 宿主没起来、页面没加载完、隔离进程刚崩掉这几种情况一律 false —— 主窗照旧自己画，
 * 行为与改动前逐字一致。
 * 纪律：**只加门，不删逻辑**（门后那一行原样留着，闸一落立刻按当下状态重画）。 */
function agentPaintHeld() {
  try {
    return typeof window.assistIsoHold === "function" ? !!window.assistIsoHold() : false;
  } catch (_) {
    return false;
  }
}
/* ── 「对话」视图内的「原始 / 简报」子 Tab ───────────────────────────────────────
   两枚子 Tab 只在**该会话打开了简报模式**（st.brief === true）时出现：
     · 原始 = 原来那块对话正文（#agentList，常被 ensureHistRail 包进 .hist-scroll-wrap），
              一个字都不改；
     · 简报 = 简报区（#agentBriefPane）。这里只负责**容器**（按会话、按视图撑满剩余高度）；
              往里画什么在这一段之外，见下面「简报子 Tab 的历史渲染」那一整段
              （agentBriefPanePaint：按轮渲染 + 卡 + 行下就地展开原文）。
   切换**只换上方正文区**：输入框 / 附件条 / 发送队列 / 计划清单确认 / 停止按钮 / 权限卡
   全是 .agent-composer 与它下面那几件面板，这里既不动它们的显隐、也不动它们的 DOM ——
   只做两件事：给宿主挂一个类（正文区让位，见 css 的 .agent-brief-sub）与翻简报区的
   hidden。
   每条会话各记各的停留位置（st.briefTab，随会话落盘，与 st.brief 同一批）。 */
const AGENT_BRIEF_TAB_BRIEF = "brief";
const AGENT_BRIEF_TAB_RAW = "raw";
/* 开门见哪一片（用户口径 · 本任务）：**简报模式开着就默认停在简报**，不用手点一下。
   字段三档："" = 没选过（默认跟着简报模式走 = 简报）/ "raw" = 用户亲手点了原始 /
   "brief" = 用户亲手点了简报 —— 后两档是「用户的选择」，不会被默认值盖掉，
   所以点过原始之后回来还停在原始。模式关着时两枚子 Tab 都不存在，值不参与判断。 */
function agentBriefTabOf(st) {
  const v = String((st && st.briefTab) || "");
  if (v === AGENT_BRIEF_TAB_BRIEF) return AGENT_BRIEF_TAB_BRIEF;
  if (v === AGENT_BRIEF_TAB_RAW) return AGENT_BRIEF_TAB_RAW;
  return st && st.brief === true ? AGENT_BRIEF_TAB_BRIEF : AGENT_BRIEF_TAB_RAW;
}
/* 正文区三件：宿主（.agent-body；开发页 / 助手栏借走会话时是 .apps-dev-conv / .assist-pane）、
   壳（.hist-scroll-wrap，可能还没被套上）、消息列。子 Tab 与简报区都挂在**宿主**上，
   紧贴正文区上下 —— 所以正文区被借到哪一栏，这两件就跟到哪一栏。 */
function agentBriefHostOf() {
  const list = document.getElementById("agentList");
  if (!list || !list.parentNode) return null;
  const wrap =
    list.parentNode.classList && list.parentNode.classList.contains("hist-scroll-wrap")
      ? list.parentNode
      : list;
  const host = wrap.parentNode;
  if (!host) return null;
  return { list: list, wrap: wrap, host: host };
}
function agentBriefTabBtn(kind) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "dsh-view-tab agent-brief-tab";
  b.dataset.briefTab = kind;
  b.setAttribute("role", "tab");
  b.onclick = () => agentBriefTabSet(kind);
  return b;
}
/* 切子 Tab：**只有用户亲手点这一下**才切（本任务 · briefTab 的唯一写入口）。
   两道闸：
     ① 简报模式没开（st.brief 不是 true）→ 这时压根没有子 Tab，任何人调都不许写字段；
     ② 点的就是当前那一片 → 不写盘、不重绘（切一次落一次盘是白花钱）。
   值只有两档："raw" = 原始 / "brief" = 简报 —— 别的值按「没选过」处理（见 agentBriefTabOf）。 */
function agentBriefTabSet(kind) {
  const st = agentSessionState();
  if (!st || st.brief !== true) return;
  const next = kind === AGENT_BRIEF_TAB_BRIEF ? AGENT_BRIEF_TAB_BRIEF : AGENT_BRIEF_TAB_RAW;
  if (agentBriefTabOf(st) === next) return;
  st.briefTab = next;
  /* 「只是换了一片看」：立刻落盘，但不盖最后对话时间（与切「轨迹 / 改动」同一口径，
     见 agentFlushSessionSaveQuiet 的说明） */
  agentFlushSessionSaveQuiet();
  agentBriefTabsSync();
}
/* 每帧会话重绘后调一次（renderAgentSessionRaw 的收尾）：按当前会话的 st.brief / st.briefTab
   把两件的显隐与位置校正过来。简报模式关着 = 两件都收起来、宿主类摘掉，界面与从前一字不差。 */
function agentBriefTabsSync() {
  const m = agentBriefHostOf();
  if (!m) return;
  /* 调度器（简报层）的画笔：加载期没绑上时在这里补绑一次（幂等，见 agentBriefPainterBind） */
  agentBriefPainterBind();
  const st = agentSessionState();
  const on = !!(st && st.brief === true);
  let tabs = document.getElementById("agentBriefTabs");
  let pane = document.getElementById("agentBriefPane");
  if (!on) {
    if (tabs) tabs.hidden = true;
    if (pane) pane.hidden = true;
    m.host.classList.remove("agent-brief-sub");
    /* 模式关着 = 两片都不存在，停留位置没有意义（本任务 · 开关与停留位置解耦）：
       内存里残留的 "brief" 一律归成「没选过」（空串）—— 不然它会在下一次开启时把会话区
       直接带到简报（用户报障的「一开就跳」）。只归内存，不落盘、不标脏：
       真正写回是下一次自然保存的事。 */
    if (st && st.briefTab) st.briefTab = "";
    return;
  }
  if (!tabs) {
    tabs = document.createElement("div");
    tabs.className = "dsh-view-tabs agent-brief-tabs";
    tabs.id = "agentBriefTabs";
    tabs.setAttribute("role", "tablist");
    tabs.appendChild(agentBriefTabBtn(AGENT_BRIEF_TAB_RAW));
    tabs.appendChild(agentBriefTabBtn(AGENT_BRIEF_TAB_BRIEF));
  }
  if (!pane) {
    pane = document.createElement("div");
    pane.className = "agent-brief-pane";
    pane.id = "agentBriefPane";
    pane.hidden = true;
  }
  /* 落点：标签压在正文区之上、简报区接在正文区之下（两块只在这一块宿主里挪）。
     renderAgentSession 会把消息列整个重排、壳也可能刚被 ensureHistRail 套上，所以每次都
     按当前 DOM 位置核一次；已经在位就不搬（不白动 DOM）。 */
  if (tabs.parentNode !== m.host || tabs.nextSibling !== m.wrap)
    m.host.insertBefore(tabs, m.wrap);
  if (pane.parentNode !== m.host || pane.previousSibling !== m.wrap)
    m.host.insertBefore(pane, m.wrap.nextSibling);
  tabs.hidden = false;
  /* 停留位置 = **这条会话自己的字段**，只有「用户亲手点出来的那一档」与「没选过」三态：
     "" = 没选过 → 打开会话时按简报模式取默认（开着就停在简报 · 用户口径）；
     "raw" / "brief" = 用户亲手点过的那一片，一直跟着这条会话。
     开关本身只让两枚子 Tab 出现，不写这个字段（见 agentModeEntryOf("brief")）。 */
  const cur = agentBriefTabOf(st);
  for (const b of Array.from(tabs.children)) {
    const isBrief = b.dataset.briefTab === AGENT_BRIEF_TAB_BRIEF;
    b.textContent = I18n.t(isBrief ? "简报" : "原始");
    b.title = I18n.t(
      isBrief
        ? "简报：每完成一步刷新一次的简报（卡片由简报层绘制）"
        : "原始：这条会话完整的对话正文",
    );
    const sel = b.dataset.briefTab === cur;
    b.classList.toggle("on", sel);
    b.setAttribute("aria-selected", sel ? "true" : "false");
  }
  const brief = cur === AGENT_BRIEF_TAB_BRIEF;
  pane.hidden = !brief;
  /* 正文区让位交给 css（.agent-brief-sub > .hist-scroll-wrap / > .agent-list），
     **不写行内 display**：renderAgentSession 每帧都会把 #agentList 的行内 display
     抹回空串（见下面 list.style.display = ""），行内藏法会被那一帧放回来。 */
  m.host.classList.toggle("agent-brief-sub", brief);
  /* 简报区的内容（见下面「简报子 Tab 的历史渲染」那一段）：只在**停在简报这一片**时画；
     停在「原始」时一个字都不建，切回来再按当帧数据重画一次。自带指纹闸，没变就返回。 */
  if (brief) {
    try {
      agentBriefPanePaint(st, pane);
    } catch (e) {
      try {
        console.error("简报区渲染失败", e);
      } catch (_) {}
    }
  }
}
/* 整表重建的诊断外壳（trace 关着时是一次直通调用）：重建已经只留给「必须整份对齐」的
   时机（换轮 / 收尾 / 手动展开更早内容 / 段类型切换），不再挂在校验工具事件上。 */
function renderAgentSession(opts) {
  const P = window.MTNodePerf;
  if (P && typeof P.span === "function")
    return P.span("会话列表整表重建", () => renderAgentSessionRaw(opts));
  return renderAgentSessionRaw(opts);
}
/* ═══════════ 行级增量：可见条目的稳定 key → DOM 映射（本次需求）═══════════════
   为什么：`list.innerHTML = ""` + 逐条重建在 200 条消息上是 100 ms 级的大块，会话运行期间
   每来一次「必须整份对齐」的重绘就砸一次主线程。改成行级增量之后，一次重绘只做两件事：
   新建**新增**的那些行（appendChild）与就地更新**尾部正在增长**的那一行，其余行原样复用
   —— 连同它们已经挂上的交互状态（展开 / 折叠 / 选中）都不会被抹掉。
   判据（必须同时成立才复用）：key 相同 + 这一行的「内容指纹」相同 + 视图档位没变。 */
/* 内容指纹用的便宜滚动哈希（只判断「这一行要不要重画」，不做安全用途） */
function agentRowHash(str) {
  const s = String(str || "");
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
/* 一条消息行的指纹：正文 / 思考 / 段（文本 + 身份）/ 工具记录 / 窗口裁段起点。
   任何一项变了就必须重画（段在流式里长高、工具卡从「运行中」转「已完成」都属于这一档）。 */
function agentMsgRowSig(m, segFrom) {
  if (!m) return "null";
  const parts = [
    String(segFrom || 0),
    String(m.role || ""),
    String(m._src || ""),
    String(m._kind || ""),
    String(m._steerState || ""),
    String(Number(m.at) || 0),
    String(m._fold || ""),
    dshMsgSegsViewable(m) ? "v1" : "v0",
    m._segNoBody ? "nb" : "",
  ];
  const txt = String(m.content == null ? "" : m.content);
  parts.push(txt.length, agentRowHash(txt));
  const rsn = String(m.reasoning || "");
  parts.push(rsn.length, agentRowHash(rsn));
  const segs = Array.isArray(m.segments) ? m.segments : null;
  if (segs) {
    parts.push("#" + segs.length);
    for (const sg of segs) {
      if (!sg) {
        parts.push("-");
        continue;
      }
      const t = String(sg.text || "");
      parts.push(
        String(sg.k || ""),
        t.length,
        agentRowHash(t),
        String(sg.callId || ""),
        String(sg.step == null ? "" : sg.step),
      );
    }
  }
  const tools = Array.isArray(m.tools) ? m.tools : null;
  if (tools) {
    parts.push("t" + tools.length);
    for (const t of tools) {
      if (!t) {
        parts.push("-");
        continue;
      }
      parts.push(
        String(t.callId || ""),
        String(t.step == null ? "" : t.step),
        t.result ? "r1" : "r0",
        t.error ? "e1" : "e0",
        String(t.status || ""),
      );
    }
  }
  return parts.join("\u0001");
}
/* 视图档位指纹（显示思考 / 展开口径 / 界面语言）：档位一变，行级映射整份作废 ——
   下一次重绘把所有行重画一遍，等价于原来的整表重建（开关一拨就立刻看得见）。 */
function agentRowsViewSig(st) {
  const sid = String((st && st.id) || "agent");
  let pol = null;
  try {
    pol = dshPolicyOfView(dshTranscriptViewOfSessionId(sid));
  } catch (_) {
    pol = null;
  }
  return [
    agentThinkShown(st) ? "t1" : "t0",
    String((typeof I18n !== "undefined" && I18n && (I18n.lang || I18n.locale)) || ""),
    pol && pol.expandProcess ? "p1" : "p0",
  ].join("|");
}
/* 列表元素上的 key → 行 映射（换会话 / 换档位即作废；旧节点留给下一次对账摘掉） */
function agentRowsMapOf(list, st) {
  const sid = String((st && st.id) || "");
  const view = agentRowsViewSig(st);
  if (!list._agentRowMap || list._agentRowSid !== sid || list._agentRowView !== view) {
    list._agentRowMap = new Map();
    list._agentRowSid = sid;
    list._agentRowView = view;
  }
  return list._agentRowMap;
}
/* 下一个兄弟节点：真 DOM 走 nextSibling；迷你 DOM（冒烟用的极简实现）没有这个属性，
   退回按父节点的子列表找 —— 对账游标不能在两处口径上赌一个属性。 */
function agentNextSiblingOf(node) {
  if (!node) return null;
  if (node.nextSibling !== undefined) return node.nextSibling;
  const p = node.parentNode;
  const kids = p && (p.childNodes || p.children);
  if (!kids) return null;
  const i = Array.prototype.indexOf.call(kids, node);
  return i >= 0 ? kids[i + 1] || null : null;
}
/* 第一个孩子：同上（迷你 DOM 可能两样都没有，按子列表兜底） */
function agentFirstChildOf(parent) {
  if (!parent) return null;
  if (parent.firstChild !== undefined) return parent.firstChild;
  const kids = parent.childNodes || parent.children;
  return (kids && kids[0]) || null;
}
/* 按序对账：命中的行原样留着（不碰它的子节点），缺的插入、顺序不对的挪位、多出来的摘掉。
   结果与「按 entries 顺序从空列表重建一遍」完全一致，但只动变化的节点。
   entries 项：{ key, sig, el, kids? }（kids = 折组展开时 .agent-fold-body 里的子条目）。 */
function agentRowsCommit(list, entries) {
  const next = new Map();
  const walk = (parent, items) => {
    let cur = agentFirstChildOf(parent);
    for (const d of items) {
      if (!d || !d.el) continue;
      if (d.el.parentNode !== parent || d.el !== cur) parent.insertBefore(d.el, cur || null);
      else cur = agentNextSiblingOf(cur);
      next.set(d.key, d);
      if (d.kids) walk(d.el, d.kids);
    }
    /* 剩下的都是这一帧不该有的（含换会话 / 换档位遗留的旧行） */
    while (cur) {
      const nx = agentNextSiblingOf(cur);
      parent.removeChild(cur);
      cur = nx;
    }
  };
  walk(list, entries);
  list._agentRowMap = next;
}
/* ═══ 运行中指示：一行「相位 + 已等 N 秒」的过程注脚 ═══════════════════════════
   为什么要有它：live 行在首个 token 到达之前只剩一枚 10.5px 的闪动徽标
   （.dsh-role.live）；「显示思考」关掉时思考条整块不渲染（见 agentLiveSegsEl 的
   showThink 早退），于是整个思考阶段屏上除了那枚徽标什么都没有 —— 用户看不出
   「在跑」还是「卡住」。它与徽标分工、绝不互相重复：徽标答「谁在跑」（AI · 运行中），
   指示答「跑到哪 + 等了多久」（所以文案里不出现「AI」「运行中」字样）。

   DOM 一次建好、之后永不重建（幂等复用）：
     <div class="dsh-live-think" data-phase="think|tool|wait">
       <span class="dsh-live-dot" aria-hidden="true"></span>
       <span class="dsh-live-text" role="status" aria-live="polite">模型思考中…</span>
       <span class="dsh-live-elapsed" aria-hidden="true">已等 12 秒</span>
     </div>

   读屏口径：只有相位文案进无障碍树（role=status + aria-live=polite，且**只在文案真变
   时**写 textContent → 一轮最多播报 2–3 次，不会变成噪音）；秒数每秒都变，进树就是噪音
   源，故 aria-hidden；点本身是装饰（伪元素本来就不可读），同样 aria-hidden。
   容器自身**不设** aria-live / aria-label（否则会把子节点文本整体替换掉）。

   秒数口径：起点 = **本轮**开始时刻（agentSessionSend 开轮记 st._liveThinkAt、收轮清掉），
   **跨相位不重置** —— 它回答「这一轮我等了多久」，相位一切换就归零会让人以为重新开始等，
   而首响空白期恰恰是秒数最有用的时候。整数秒显示（与「耗时」的小数口径刻意区分开：
   那些是 histProcDurText / dshSegDurText 的账，这里是「已等」）。

   样式（字号 / 颜色 / 点内填充呼吸 / 无边框无底色）全部在 dsh.css（任务 3 落地）；
   本块只管结构与状态，**不写任何内联样式、不写硬编码色**（令牌只在 CSS 里用）。

   ＊ 四条硬约束（读代码得来，实现时别破）：
     ① 指示元素**绝不进 row._dshSegEls**：那是「段」的账，agentLiveSegsEl 换轮 / 换档时
        会按它整份 removeChild —— 放进去就会被当段删掉；
     ② agentLiveSegsEl 的「不复用」分支会执行 row.textContent = ""（把指示一起摘掉），
        复用分支只 removeChild 段元素 —— 所以每次 sync 都要做「不是行尾就重新挂回」的
        幂等修复（appendChild 同一节点 = 移到末尾，不重建）；
     ③ 非分段路径 agentLiveRowPaint 结尾是 appendChild(tools) → appendChild(body)，
        指示必须在这两句之后挂，否则会被压到思考条下面；
     ④ 团队视图群聊一轮有 N 行、节点内会话每帧整行重建 —— 秒数起点只能存在状态对象上
        （st._liveThinkAt），**绝不能从 DOM 上读时间戳**，否则重建即归零。

   显示判据（五条「不显示」）：不在跑 / 尾段是正在流式输出的正文段 / 有属于本会话还没
   结束的待回应交互卡 / 接管闸为真 / 拿不到行 —— 逐条理由写在各判定函数上。 */
const DSH_LIVE_PHASE_TEXT = {
  think: "模型思考中…",
  tool: "执行工具中…",
  wait: "等待模型响应…",
};
/* 段 → 工具记录：与 agentLiveSegsEl 的工具分支**同一份配对口径**
   （callId 优先，老数据退回落 step）。纯函数，供相位判定用，两处不得各写一套。 */
function dshLiveToolOfSeg(tools, sg) {
  if (!sg || sg.k !== "tool" || !Array.isArray(tools)) return null;
  return (
    tools.find((x) =>
      sg.callId
        ? String(x.callId) === String(sg.callId)
        : sg.step != null && x.step != null && x.step === sg.step,
    ) || null
  );
}
/* 相位判定（纯函数、无 DOM）：三档文案、四条判据，按序命中即用。
   ① 有**未回结果**的工具段 → tool。工具在途一律压过思考：更早那段思考可能还带着
      open 标记（anyOpenThink 会为真），而此刻真正在等的是这次调用（没结果也没报错）；
   ② 尾段是还没收口的思考段（open === true）→ think。它明明在思考，说「等待模型响应」
      是误导读法；
   ③ 拿不到分段轨迹 / 一条都还没有（首响空白期）→ think；
   ④ 其它（尾段已收口，等下一段：续跑 / 等下一句 / 等下一步）→ wait。 */
function dshLivePhase(st, items) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return "think";
  const tools = Array.isArray(st && st._liveTools) ? st._liveTools : [];
  for (let i = 0; i < list.length; i++) {
    const sg = list[i];
    if (!sg || sg.k !== "tool") continue;
    const rec = dshLiveToolOfSeg(tools, sg);
    if (!rec || (!rec.result && !rec.error)) return "tool";
  }
  const tail = list[list.length - 1];
  if (tail && tail.k === "think" && tail.open === true) return "think";
  return "wait";
}
/* 非分段渲染面（节点内会话 / 团队视图分路）只有「累积缓冲」，拿不到发生顺序，
   就按「思考 → 工具 → 正文」这三袋合成一份最小段表：只为喂给 dshLivePhase 算文案，
   不参与绘制，也不冒充轨迹（正文一律记作未收口 —— 它每帧都在长，指示本就该让位）。 */
function dshLiveItemsOf(tools, think, say) {
  const items = [];
  const hasSay = !!(say && String(say).trim());
  const list = Array.isArray(tools) ? tools : [];
  if (think && String(think).trim()) items.push({ k: "think", open: !hasSay && !list.length });
  for (const t of list) if (t) items.push({ k: "tool", callId: t.callId, step: t.step });
  if (hasSay) items.push({ k: "say", open: true });
  return items;
}
/* 尾段是不是「正在流式输出的正文段」：判据与 agentLiveSegsEl 的 stillStreaming 同源
   （尾段是 say 且没有被 traceCloseSay 收口）。正文每帧都在长，本身就是最好的反馈；
   此时再挂一条注脚会随正文逐帧下移，反而制造滚动抖动 —— 所以这一段不显示。 */
function dshLiveTailStreaming(items) {
  const list = Array.isArray(items) ? items : [];
  const tail = list.length ? list[list.length - 1] : null;
  return !!(tail && tail.k === "say" && tail.open !== false);
}
/* 有属于本会话、还没结束的待回应交互卡 → 不显示。
   那张卡自己带「⏳ 模型正在等你的回应 · 已等 N 秒」（app-db.js 的 ixWaitStart），
   两处同时计时会互相矛盾；而且此刻的真相是「在等你」，不是「等待模型响应」。 */
function dshLiveHasPendingAsk(st) {
  const rk = st && st.id ? "agent:" + st.id : "";
  if (!rk) return false;
  const items = (S.activeIx && S.activeIx.items) || [];
  return items.some((x) => !!x && !x.ended && String(x.runKey || "") === rk);
}
/* 已等多久的文案（整数秒）：0 秒整段不显示（避免闪一下「已等 0 秒」）；1–59 秒用
   「已等 N 秒」（与 app-db.js ixWaitStart 的既有词「已等 {n} 秒」同口径，不新造词）；
   ≥60 秒用「已等 M 分 S 秒」，整分钟省掉「0 秒」。时间不封顶（真实的长调用就该如实
   显示），宽度上限交给 CSS（任务 3）。 */
function dshLiveElapsedText(sec) {
  const n = Math.floor(Number(sec) || 0);
  if (!(n > 0)) return "";
  if (n < 60) return I18n.t("已等 {n} 秒", { n });
  const m = Math.floor(n / 60);
  const s = n % 60;
  return s ? I18n.t("已等 {m} 分 {s} 秒", { m, s }) : I18n.t("已等 {m} 分", { m });
}
/* 取这一行上常驻的那只指示元素（没有就建一次）。之后所有调用都只改它的文案 / 显隐，
   绝不重建子节点 —— 「常驻复用」的全部含义都收在这一个入口里。 */
function dshLiveThinkEl(row) {
  if (!row || row.nodeType !== 1) return null;
  const cached = row._dshLiveThinkEl;
  if (cached && cached.nodeType === 1) return cached;
  const el = document.createElement("div");
  el.className = "dsh-live-think";
  el.dataset.phase = "think";
  const dot = document.createElement("span");
  dot.className = "dsh-live-dot";
  dot.setAttribute("aria-hidden", "true");
  el.appendChild(dot);
  const txt = document.createElement("span");
  txt.className = "dsh-live-text";
  txt.setAttribute("role", "status");
  txt.setAttribute("aria-live", "polite");
  el.appendChild(txt);
  const eta = document.createElement("span");
  eta.className = "dsh-live-elapsed";
  eta.setAttribute("aria-hidden", "true");
  el.appendChild(eta);
  /* 子节点引用挂在元素自己身上：ticker 每拍都要写秒数，别再 querySelector 一次 */
  el._dshLiveText = txt;
  el._dshLiveEta = eta;
  row._dshLiveThinkEl = el;
  return el;
}
/* 秒数落一行：sync 与 ticker 共用这一处，保证两条写路径口径一字不差；
   写前比较（值没变就不碰 DOM，避免无谓的重排账）。 */
function dshLiveElapsedPaint(el, at) {
  const eta = el && el._dshLiveEta;
  if (!eta) return;
  const start = Number(at) || 0;
  const txt = start ? dshLiveElapsedText((Date.now() - start) / 1000) : "";
  if (eta.textContent !== txt) eta.textContent = txt;
}
/* 1Hz 共享 ticker（模块级只**一只**）：登记「该显示秒数」的元素 + 它的起点时刻，
   每拍只写**已连接**元素的 textContent（写前比较），元素掉出文档即摘掉登记，
   队列空即自停。**不用「每元素一只 timer」**：团队视图一轮可能有 N 行，几十只
   interval 同时跑是白烧主线程（纪律同 startAgentSideTimeTicker / ixWaitStart）。 */
const _dshLiveTicks = new Map();
let _dshLiveTickTimer = null;
function dshLiveTickPaint() {
  /* 后台标签不写 DOM（看不见的秒数没有意义；标签页切回来 1 秒内自愈） */
  if (typeof document !== "undefined" && document.hidden) return;
  for (const [el, at] of _dshLiveTicks) {
    if (!el || el.nodeType !== 1 || !el.isConnected) {
      _dshLiveTicks.delete(el);
      continue;
    }
    dshLiveElapsedPaint(el, at);
  }
  if (!_dshLiveTicks.size) dshLiveTickStop();
}
function dshLiveTickStart() {
  if (_dshLiveTickTimer || typeof setInterval !== "function") return;
  _dshLiveTickTimer = setInterval(() => {
    try {
      dshLiveTickPaint();
    } catch (_) {}
  }, 1000);
}
function dshLiveTickStop() {
  if (_dshLiveTickTimer) clearInterval(_dshLiveTickTimer);
  _dshLiveTickTimer = null;
}
/* 运行中指示的同步（幂等：重复调用只改文案 / 显隐，不重建 DOM）。
   row = live 行（.dsh-msg，行壳跨帧复用）、st = 会话状态、live = 该会话正在跑的节点
   （可空）、items = 本轮分段轨迹（agentChatSegItems 的结果，可空）。
   纯展示：拿不到东西就什么都不做，不抛错、不阻塞调用方。 */
function dshLiveThinkSync(row, st, live, items) {
  if (!row || row.nodeType !== 1) return null;
  const el = dshLiveThinkEl(row);
  if (!el) return null;
  const running = !!(st && st.running) || !!live;
  const show =
    running &&
    !dshLiveTailStreaming(items) &&
    !dshLiveHasPendingAsk(st) &&
    !agentPaintHeld();
  if (!show) {
    /* 不显示 = 从行上摘掉。不用 hidden / display:none：容器是 inline-flex 的样式规则
       会盖掉 [hidden] 自带的 display:none，元素会照旧留在屏上占位。元素对象自己留着，
       下次需要时原样挂回去 —— 这就是「常驻复用」。 */
    if (el.parentNode === row) row.removeChild(el);
    _dshLiveTicks.delete(el);
    return el;
  }
  /* 恒为行尾最后一只子节点：段是逐段 appendChild 挂上去的，新段一到就会出现
     「指示在前、段在后」；appendChild 同一节点 = 移到末尾（幂等，不重建）。 */
  if (row.lastElementChild !== el) row.appendChild(el);
  const phase = dshLivePhase(st, items);
  const label = I18n.t(DSH_LIVE_PHASE_TEXT[phase] || DSH_LIVE_PHASE_TEXT.think);
  const txt = el._dshLiveText;
  /* 只在**文案真变**时写：role=status + aria-live 会播报每一次赋值，
     一轮里只该播报 2–3 次（思考中 → 执行工具中 → 等待响应）。 */
  if (txt && txt.textContent !== label) txt.textContent = label;
  if (el.dataset.phase !== phase) el.dataset.phase = phase;
  /* 秒数起点 = 本轮开始时刻（agentSessionSend 开轮记、收轮清）。拿不到就补记一次
     （页面重载后接着跑 / 老数据 / 行被整行重建）；仍拿不到就不显示秒数 ——
     秒数是次要信息，绝不阻塞渲染。 */
  if (st && !st._liveThinkAt) st._liveThinkAt = Date.now();
  const at = Number(st && st._liveThinkAt) || 0;
  dshLiveElapsedPaint(el, at);
  if (at) {
    _dshLiveTicks.set(el, at);
    dshLiveTickStart();
  } else {
    _dshLiveTicks.delete(el);
  }
  return el;
}
/* 运行中那一行（尾部正在增长）：行壳由调用方复用，这里只更新它自己内部的节点 ——
   分段落交给 agentLiveSegsEl 自己的对账（只新建新增段），非分段老路径就地换思考条 /
   重建工具区 / 写流式正文。两个方向都要能把对方那一支的残留摘干净。 */
function agentLiveRowPaint(row, st, live, segItems) {
  if (segItems) {
    row.dataset.seg = "1";
    /* 清扫**老路径直接挂在行上**的残留（思考条 / 工具区 / 流式正文），转成分段渲染那一帧用。
       必须限定「直接子节点」：段盒子里也有同名节点（段自己的思考条 / 工具区 / 流式正文，
       账在 row._dshSegEls 上），而段对账只重建尾段与没回结果的工具卡 —— 早先这里是
       `row.querySelector(sel)`（深挖、只取第一个），于是每帧都从段盒子里摘掉**最早那一条**
       思考条，且永远补不回来：用户看到的就是「第一个思考被隐藏了」，行上只剩一条空壳
       .dsh-seg-think-wrap。回归口径：test/smoke-session-live-think.js [5]。 */
    for (const sel of [".dsh-tools", "#agent-stream", ".dsh-think-row"]) {
      const found = row.querySelectorAll ? row.querySelectorAll(sel) : [];
      for (const stale of Array.prototype.slice.call(found))
        if (stale && stale.parentNode === row) stale.remove();
    }
    const box =
      st._liveBox && st._liveBox.nodeType === 1 ? st._liveBox : document.createElement("div");
    st._liveBox = box;
    box.className = "dsh-msg-body dsh-msg-segs";
    agentLiveSegsEl(box, st, live, segItems);
    if (box.parentNode !== row) row.appendChild(box);
    /* 段对账只认 row._dshSegEls（指示**刻意**不在那份账里，否则会被当段整份 removeChild），
       新段过来时行尾就变成段了 —— 所以每帧挂完段都把它钉回行尾（幂等）。 */
    dshLiveThinkSync(row, st, live, segItems);
    return;
  }
  delete row.dataset.seg;
  st._liveBox = null;
  const staleSegs = row.querySelector(".dsh-msg-segs");
  if (staleSegs) staleSegs.remove();
  /* 思考同样只给一行可点开的摘要条（全文在弹窗里读） */
  const tRow = dshThinkRowEl({
    text: agentThinkText(st, live),
    scopeId: st.id,
    segKey: "think-live:" + (st.id || ""),
    at: Date.now(),
  });
  const oldThink = row.querySelector(".dsh-think-row");
  if (tRow && agentThinkShown(st)) {
    if (oldThink) row.replaceChild(tRow, oldThink);
    else row.appendChild(tRow);
  } else if (oldThink) {
    oldThink.remove();
  }
  updateAgentThinkEl(st, live);
  let tools = row.querySelector(".dsh-tools");
  if (!tools) {
    tools = document.createElement("div");
    tools.className = "dsh-tools";
    tools.id = "agent-tools";
    row.appendChild(tools);
  }
  const liveTools = live
    ? (S.nodeTools && S.nodeTools[live.id]) || []
    : Array.isArray(st._liveTools)
      ? st._liveTools
      : [];
  tools.textContent = "";
  for (const t of liveTools) tools.appendChild(dshToolDetailsEl(t, true, live ? live.id : st.id));
  let body = row.querySelector("#agent-stream");
  if (!body) {
    body = document.createElement("div");
    body.className = "dsh-msg-body dsh-stream";
    body.id = "agent-stream";
    row.appendChild(body);
  }
  body.textContent = live ? traceSayDisplay(live.id, live._pendingAnswer) : st._pending || "";
  /* 顺序固定为 思考条 → 工具区 → 正文（复用行被换过位置时也拉回来） */
  row.appendChild(tools);
  row.appendChild(body);
  /* 非分段老路径（节点绑定运行 / 老网关：拿不到分段轨迹）同样要有这只指示 ——
     否则那条路径在首字到达前依旧整行空白。必须挂在上面的 tools / body 之后（约束③），
     所以放在函数最末；items 传 null = 没有轨迹可判，相位按「思考中」走。 */
  dshLiveThinkSync(row, st, live, null);
}
function renderAgentSessionRaw(opts) {
  const st = agentSessionState();
  /* 懒加载：这条会话只有索引（正文还在 agent-sessions/ 里）→ 先读回来，等它到位再画。
     **不能在这里 return**：会话视图的「当前视图键 / 草稿存回」等收尾动作也在本函数末尾，
     提前返回就会把那一步一起跳过（冒烟 smoke-session-draft-keep 的「切走时把上一只框的
     字存回它名下」就是这么挂掉的）。所以这一支只跳过「画对话区」，收尾照常走。 */
  const bodyPending = !!(st && st.id && !st._lcLoaded && !st._lcMissing && !st.running);
  if (bodyPending) agentEnsureViewSessionBody();
  /* 右边栏（浏览器活动）跟着当前会话走：这一帧渲染的是哪条会话，那栏就显示哪条会话的
     活动；本会话没有浏览器就整条收起（见 app-browser.js 的 BA.setSession）。 */
  agentNotifyBrowserSession();
  /* 简报跟着「眼前这条会话」走：视图一换，别的会话那一份在途增量请求立刻作废
     （回执丢弃、不写状态），本会话的上一版简报原样留着 —— 见 renderer/app-brief-sched.js。 */
  if (typeof briefSchedFocus === "function") briefSchedFocus(agentViewId());
  const list = $("#agentList");
  if (!list) return;
  /* 接管闸（assist.isolation = on）：对话区（含每条消息的 renderMarkdown）这一帧整块不画，
     只留下面的收尾（草稿存回 / 当前视图键 / 工作目录条）—— 那几笔是状态，不是绘制。
     判定放进条件里而不是提前 return：收尾那一步现有逻辑一行不动。 */
  if (!bodyPending && !agentPaintHeld()) {
  /* 切换会话 = 新的阅读上下文：清掉上一个会话遗留的「用户已上翻」状态，
     直接定位到新会话底部；同一会话内则完全尊重用户自己的滚动位置 */
  const switched = S._agentRenderedSessionId && S._agentRenderedSessionId !== st.id;
  if (switched) markConvStick(list, true);
  const stickCap = captureConvStick(
    list,
    (opts && opts.forceStick) || switched,
  );
  const live = liveNodeForSession(st);
  const running = !!(st.running || live);
  /* 本次需求：会话列表里不再有可滚的思考正文（思考只剩一行摘要条，正文在 #overlay
     的思考弹窗里），所以原来「清空前记住思考滚动位置、重建后再还原」那一步整条撤掉 ——
     再叫一次也只是拿一个永远不存在的 #agent-think-body。 */
  /* ── 行级增量（本次需求 · 把整表重建换成只动变化的那几行）──────────────────────
     这里原来是一句 `list.innerHTML = ""` 把 200 行全拆了重建。现在按稳定 key 复用：
       · 每个可见条目算一个 key（消息 = 它在 st.messages 里的绝对序号；折叠条 / 折组正文
         容器 /「显示更早内容」/ 空态 / 运行中那一行各有固定键）；
       · 列表现有的同 key 行 + 内容指纹没变 → 原样留着（连交互状态一起）；
       · 只有新增条目才新建元素，尾部正在增长的「运行中」那一行就地更新它内部的节点
         （agentLiveRowPaint → 段容器自己的对账）；
       · 顺序 / 多余节点由 agentRowsCommit 统一收口（结果与「按序重建一遍」等价）。
     换会话、换视图档位（显示思考 / 展开口径 / 界面语言）→ 映射整份作废 = 一次整表重建。 */
  list.style.display = "";
  const rowMap = agentRowsMapOf(list, st);
  const rowEntries = [];
  const takeRow = (key, sig, build) => {
    const prev = rowMap.get(key);
    const el =
      prev && prev.sig === sig && prev.el && prev.el.nodeType === 1 ? prev.el : build();
    return { key, sig, el };
  };
  if (!st.messages.length && !running) {
    rowEntries.push(
      takeRow("@empty", "1", () => {
        const hint = document.createElement("div");
        hint.className = "agent-empty";
        hint.textContent = I18n.t("选择一个工作区开始，直接描述你要完成的任务。");
        return hint;
      }),
    );
  }
  /* 最多渲染最近 AGENT_MAX_VISIBLE_ITEMS 条(消息 + 段),更早的在列表最前端手动展开 */
  const slice = agentEntrySlice(st);
  const hiddenEntries = Math.max(0, slice.total - slice.shown);
  if (hiddenEntries > 0) {
    /* 条数（提示里的 n）变了才换新的按钮；复用时不重建，但点击时按当下预算取 vis */
    rowEntries.push(
      takeRow("@earlier", String(hiddenEntries), () => {
        const loadRow = document.createElement("div");
        loadRow.className = "agent-load-earlier";
        const btn = document.createElement("button");
        btn.textContent = I18n.t("显示更早内容（已折叠 {n} 条）", { n: hiddenEntries });
        btn.title = I18n.t("每个会话最多同时渲染 200 条，点击展开更早的 200 条");
        btn.addEventListener("click", () => {
          const l = $("#agentList");
          const prevScroll = l ? l.scrollTop : 0;
          const prevH = l ? l.scrollHeight : 0;
          st._visItems = agentEntrySlice(st).vis + AGENT_LOAD_MORE_ITEMS;
          renderAgentSession();
          const l2 = $("#agentList");
          if (l2 && prevH > 0) setConvScrollTop(l2, prevScroll + (l2.scrollHeight - prevH));
        });
        loadRow.appendChild(btn);
        return loadRow;
      }),
    );
  }
  /* 会话消息逐条渲染（仅限可见列表内；回滚入口已随会话轮次回滚功能一并移除）。
     手动压缩留下的折组在这里收口：组内第一条消息的位置上画那**一行折叠条**（标题里的
     条数 / 时刻取 st.compacts 的记录），组内其余消息在收起时一条都不渲染；展开时它们
     按原样接在折叠条下面（同一个 .agent-fold-body 容器里，见 agentFoldRowEl）。 */
  const foldSeen = Object.create(null);
  const foldCollapsed = Object.create(null);
  let foldKids = null;
  for (let i = slice.start; i < slice.msgs.length; i++) {
    const m = slice.msgs[i];
    const gid = m && m._fold ? String(m._fold) : "";
    if (!gid) foldKids = null;
    if (gid) {
      if (!foldSeen[gid]) {
        foldSeen[gid] = 1;
        const rec = compactRecOf(st, gid);
        const open = !!(st.foldOpen && st.foldOpen[gid]);
        const foldCount = (rec && rec.count) || agentFoldCountOf(slice.msgs, gid);
        const foldAt = rec && rec.at;
        /* 折叠条自己也是一行：展开 / 收起 / 条数 / 时刻变了才重画 */
        let foldRow = null;
        try {
          foldRow = takeRow(
            "fold:" + gid,
            [open ? "1" : "0", String(foldCount), String(Number(foldAt) || 0)].join("|"),
            () => agentFoldRowEl(st, gid, foldCount, foldAt, open),
          );
        } catch (_) {
          foldRow = null;
        }
        if (foldRow && foldRow.el) rowEntries.push(foldRow);
        foldKids = null;
        if (!open) {
          foldCollapsed[gid] = 1;
          continue;
        }
        /* 展开的组：组内消息装在 .agent-fold-body 里（它自己也是一个可复用的行容器） */
        const foldBox = takeRow("foldbox:" + gid, "1", () => {
          const box = document.createElement("div");
          box.className = "agent-fold-body";
          return box;
        });
        foldBox.kids = [];
        rowEntries.push(foldBox);
        foldKids = foldBox.kids;
      } else if (foldCollapsed[gid]) {
        continue;
      }
    }
    const target = foldKids || rowEntries;
    /* 窗口起点那条消息若被裁过段：前面的段不进 DOM（它们的工具也已对账掉） */
    const segFrom = i === slice.start ? slice.skip : 0;
    try {
      const entry = takeRow("m:" + i, agentMsgRowSig(m, segFrom), () =>
        dshMsgBlock(m, st.id || "agent", i, { segFrom }),
      );
      if (entry.el) target.push(entry);
    } catch (e) {
      /* 单条消息坏数据不拖垮整表：跳过并留痕，避免列表停在旧消息处 */
      try {
        console.error("会话消息渲染失败: idx=" + i, e);
      } catch (_) {}
    }
  }
  if (running) {
    const segItems = agentChatSegItems(st);
    /* 运行中那一行：外壳跨帧复用（头部 / 角色不动），内部节点交给 agentLiveRowPaint 就地更新 */
    const entry = takeRow(
      "@live",
      [segItems ? "seg" : "plain", live ? String(live.id) : ""].join("|"),
      () => {
        const row = document.createElement("div");
        row.className = "dsh-msg dsh-ai";
        const head = document.createElement("div");
        head.className = "dsh-msg-head";
        const role = document.createElement("span");
        role.className = "dsh-role live";
        role.textContent = I18n.t("AI · 运行中");
        head.appendChild(role);
        row.appendChild(head);
        return row;
      },
    );
    if (entry.el) {
      agentLiveRowPaint(entry.el, st, live, segItems);
      /* 收口（幂等）：不管这一帧走的是分段还是老路径，运行中指示都必须是行尾最后一只子节点 */
      dshLiveThinkSync(entry.el, st, live, segItems);
      rowEntries.push(entry);
    }
  }
  /* 轮内插话（兜底口径，见 agentRoundSteers）：轨迹取不到时攒下的那几句排成 live 行
     之后的行（键 '@steer:i'），轮末随消息一起落进历史。正常路径下它们已经是本轮时间线
     里的一段（dshSteerSegEl），这里为空。 */
  const roundSteers = agentRoundSteers(st);
  for (let i = 0; i < roundSteers.length; i++) {
    const m = roundSteers[i];
    if (!m) continue;
    try {
      /* idx 传 null：它还不是历史消息（历史键等轮末落进 messages 之后自然会有） */
      const entry = takeRow("@steer:" + i, agentMsgRowSig(m), () =>
        dshMsgBlock(m, st.id || "agent", null, {}),
      );
      if (entry.el) rowEntries.push(entry);
    } catch (e) {
      /* 单条坏数据不拖垮整表（与上面消息行同一口径） */
      try {
        console.error("插话气泡渲染失败: idx=" + i, e);
      } catch (_) {}
    }
  }
  /* 对账落盘：复用的行原样留着，只动新增 / 换了内容 / 挪了位 / 这一帧不该有的 */
  agentRowsCommit(list, rowEntries);
  /* 会话局部批注（renderer/app-annotate.js）：消息行换过一轮就按锚点重画高亮 /
     左侧批注卡 / 虚线。它自己合并帧、幂等，且在没批注时立刻返回 —— 空会话零成本。 */
  try {
    if (window.SessionAnnotate) window.SessionAnnotate.sync();
  } catch (_) {}
  /* 会话最底部（输入框下面）：Token 消耗累计报告 Badge（点击展开，按模型分别累计） */
  if (typeof tokBadgeTailMount === "function") {
    try {
      tokBadgeTailMount(st, list);
    } catch {}
  }
  const reapplyStick = () => restoreConvStick(list, stickCap);
  scheduleHistoryCollapse(list, reapplyStick);
  restoreConvStick(list, stickCap);
  /* 折叠 / 展开、图片懒加载等会事后改变高度：补一帧再按锚点还原一次 */
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => restoreConvStick(list, stickCap));
  }
  } /* ← !bodyPending 的收口：正文没读回来时只跳过上面这段「画对话区」 */
  /* 「原始 / 简报」子 Tab 与简报区的落点（本任务）：正文区这一帧刚被画过 / 重排过，
     在收尾处按当前会话的 st.brief / st.briefTab 校正一次 —— 简报模式关着时它什么都不建
     （两件都收起来），所以没开这一档的会话与从前一字不差。放在 !bodyPending 收口**之外**：
     正文还在读回来时也要把子 Tab 摆对（那是视图骨架，不是正文内容）。 */
  try {
    agentBriefTabsSync();
  } catch (_) {}
  const ws = $("#agentWsInput");
  /* 回填「生效工作区」（与运行同一真源），📂 打开的也就是文件真正落的目录 */
  if (ws && document.activeElement !== ws) ws.value = sessionWorkspaceShown(st) || "";
  const chatEnterSend = !S.config.dsh || S.config.dsh.chatEnter !== "newline";
  const inp = $("#agentInput");
  if (inp) {
    /* 消息栏草稿按视图隔离（agentDraftKeyNow）：视图换了先把上一只框的字存回它名下，
       再把新视图的草稿填进来。首轮态（开发页占位空会话）的草稿也在这一条路上存 / 取 ——
       它不属于任何会话对象，只按应用存（见上面「消息栏草稿的视图键」段）。 */
    const dkey = agentDraftKeyNow();
    const prevKey = S._agentInputDraftKey;
    if (prevKey != null && prevKey !== dkey) agentDraftStash(prevKey, inp.value);
    if (prevKey !== dkey) {
      inp.value = agentDraftLoad(dkey, st);
      S._agentInputDraftKey = dkey;
      /* 输入框高度按会话记：换了视图（草稿刚回填）就按新会话的记忆重排一次高度 ——
         放在回填之后，才量得到这一帧的真实内容高（见 app-grow-input.js 的 rekey）。
         只在换 key 这一支里调：renderAgentSession 每轮会跑很多次，不必每次都读盘 / 重排。 */
      try {
        if (window.MTGrowInput && MTGrowInput.rekey) MTGrowInput.rekey(inp);
      } catch (_) {}
    }
    const prevId = S._agentRenderedSessionId;
    if (prevId !== st.id) S._agentRenderedSessionId = st.id;
    inp.placeholder = chatEnterSend
      ? I18n.t("描述任务…（Enter 发送，Shift+Enter 换行；输入 / 呼出技能与命令）")
      : I18n.t("描述任务…（Enter 换行，Ctrl+Enter 发送；输入 / 呼出技能与命令）");
    inp.removeAttribute("title");
  }
  const composer = inp ? inp.closest(".agent-composer") : null;
  if (composer) {
    /* 助手会话（本轮需求 · 会话为主体）：不再往输入框上方摆任何身份 / 运行态说明 ——
       它与会话列表里任何一条会话长得一样（唯一标识是左栏那枚「助手」徽标），
       运行中能不能发由发送按钮自己表达（忙 = 排队 / 终止），不另写「只读」这类话。 */
    const staleNote = composer.querySelector(".agent-assist-note");
    if (staleNote) staleNote.remove();
    /* 输入区上方的附件条（renderer/app-attach.js）：会话切了 / 重绘了就按当前会话重画一遍
       （数据按会话 id 分开存，切换会话不会把上一条的附件带过来）。 */
    try {
      if (window.Attach) window.Attach.paint();
    } catch (_) {}
  }
  const presetSel = $("#agentPresetSel");
  if (presetSel) presetSel.value = st.preset || AGENT_PRESET_DEFAULT;
  const provSel = $("#agentProvSel");
  const modelSel = $("#agentModelSel");
  if (provSel && modelSel) {
    const catalog = S.providerCatalog || {
      deepseek: [
        { id: "deepseek-flash", name: "DeepSeek-V4.1-Flash", input: ["text", "image"] },
        { id: "deepseek-v4-pro", name: "DeepSeek-V4-Pro", input: ["text"] },
      ],
      piai: [],
    };
    let curProv = st.provider || "deepseek-official";
    provSel.innerHTML = "";
    const addOpt = (sel, value, label, group) => {
      const o = document.createElement("option");
      o.value = value;
      o.textContent = label;
      sel.appendChild(o);
      return o;
    };
    /* 供应商用各自名称(DeepSeek 官方路由显示为配置的 DeepSeek 服务商名称)；
       官方路由对应的 DeepSeek 服务商被停用时这条不列，mtnode_ 那些由
       mtnodePiProviders 过滤（停用的不进清单） */
    const mtnode = mtnodePiProviders();
    const dp = dshProvider();
    const dsOk =
      typeof deepseekRouteSelectable === "function"
        ? deepseekRouteSelectable(S.config)
        : true;
    if (dsOk)
      addOpt(provSel, "deepseek-official", (dp && dp.name) || I18n.t("DeepSeek 官方"), null);
    for (const p of mtnode)
      addOpt(provSel, "mtnode_" + p.route, p.name, null);
    /* 仅显示已添加的供应商(DeepSeek 官方 + MTNode 服务商);
       目录服务商经「添加服务商」加入后才会出现 */
    if (![...provSel.options].some((o) => o.value === curProv)) {
      curProv = preferredAgentProviderRoute();
      st.provider = curProv;
      agentFlushSessionSaveQuiet();
    }
    provSel.value = curProv;
    const modelsFor = (prov) => {
      if (prov === "deepseek-official") {
        /* 仅显示已添加的模型:优先用配置的 DeepSeek 服务商模型,否则目录默认 */
        const dp = dshProvider();
        if (dp && Array.isArray(dp.models) && dp.models.length)
          return dp.models.map((m) => ({ id: String(m), name: "" }));
        return (catalog.deepseek || []).map((m) => ({ id: m.id, name: m.name }));
      }
      const mp = mtnode.find((x) => "mtnode_" + x.route === prov);
      return ((mp && mp.models) || []).map((id) => ({ id, name: "" }));
    };
    const fillModels = (prov) => {
      const items = modelsFor(prov);
      const cur = st.model || (items[0] && items[0].id) || "deepseek-flash";
      modelSel.innerHTML = "";
      const list = items.slice();
      if (cur && !list.some((x) => x.id === cur)) list.unshift({ id: cur, name: "" });
      const vis = new Set(visionModelsForProvider(prov).map((m) => m.id));
      for (const m of list)
        addOpt(modelSel, m.id, modelLabel(m, vis), null);
      modelSel.value = cur;
    };
    fillModels(curProv);
    provSel.onchange = () => {
      st.provider = provSel.value;
      const first = modelsFor(provSel.value)[0];
      st.model = first ? first.id : "";
      agentFlushSessionSaveQuiet();
      fillModels(provSel.value);
      renderAgentSessionSidebar();
    };
    modelSel.onchange = () => {
      st.model = modelSel.value;
      agentFlushSessionSaveQuiet();
    };
  }
  const effortSel = $("#agentEffortSel");
  if (effortSel) {
    /* 白名单回显：词汇表内档位原样保留（不重置已存档位） */
    const cur = normalizeAgentEffort(st.effort);
    effortSel.value = AGENT_EFFORT_UI_ORDER.includes(cur) ? cur : "high";
    if (st.effort !== cur) st.effort = cur;
  }
  /* 「上下文已用 X / Y tok」那行文字已随圆环一并移除（本次需求：与 Token 报告重复）——
     用量只看会话末尾的 Token 报告（.tok-badge）。 */
  /* 发送按钮:空闲「发送」；运行中且有输入 → 「排队发送 ↑」；运行中且输入为空 → 红色「终止 ■」 */
  paintAgentSendState();
  renderAgentQueueBar(st);
  renderAgentTodoPanel(st);
  /* 轮次标签（本次需求）：同一处渲染路径落一次，切会话 / 重绘都按这条会话自己的
     轮次记录显示（没有记录 = 空会话 / 从未开跑过一轮 → 整行不占位）。 */
  try {
    if (typeof agentRoundLabelApply === "function") agentRoundLabelApply(st);
  } catch (_) {}
  /* 「计划」面板：只吃当前这个 st（切会话时重绘，不残留上一会话的清单） */
  try {
    if (typeof renderAgentPlanPanel === "function") renderAgentPlanPanel(st);
  } catch (_) {}
  renderAgentComposer();
  renderAgentSessionSidebar();
  renderSessionFooterStat();
}

/* 运行中不取消任务：输入框有字就是「加入队列」，没字才是「终止」。
   「⚡插话」「⏸暂停」是另两枚**轮内实时**键（不是把 ■ 拆三色）：只在当前会话确实
   有一轮在跑时出现，桥不支持（老网关 / 老运行时）就整枚不显示 / 置灰说明。
   「有字」= 输入框里有字 **或** 输入区上方有待发批注（用户口径 · 本次需求：
   输入框可以为空——只要还有批注要说，这一发就是发送/排队，不是终止）。 */
function paintAgentSendState() {
  const sendBtn = $("#agentSend");
  if (!sendBtn) return;
  const inp = $("#agentInput");
  const st = agentSessionState();
  const busy = !!sessionIsRunning(st);
  const hasText = !!(inp && String(inp.value || "").trim());
  const canSend = hasText || annoPendingOf(st);
  const stopMode = busy && !canSend;
  sendBtn.textContent = busy ? (canSend ? "↑" : "■") : "↑";
  sendBtn.classList.toggle("danger", stopMode);
  sendBtn.classList.toggle("queue-mode", busy && canSend);
  /* 忙时的 tooltip（本次需求 · 顺带把两条免询问的快捷路径写在这里，用户唯一的可悬停入口）：
     按发送不再静默入队，而是先问一句；Alt+Enter / 正文以 /btw 开头这两条直接插话、不问。
     判位见 renderer/app-boot.js 的 #agentInput keydown 与 doSend。 */
  sendBtn.title = busy
    ? canSend
      ? I18n.t(
          "运行中按发送会先问一句「排队 or 插话」；Alt+Enter 直接插话，正文以 /btw 开头也直接插话",
        )
      : I18n.t("终止本会话当前运行（只停这一路）")
    : I18n.t("发送(Enter 发送,Shift+Enter 换行)");
  paintAgentInflightButtons(st, busy);
  /* 输入框上方的内嵌图胶囊条：与正文里的图行一一对应（本文件末段） */
  try {
    chatInlineImgTick();
  } catch (_) {}
  /* 会话头部的「对话 / 轨迹」标签（本次需求 · 对齐上游 conversation.view 环）：
     每次会话重绘都同步一次 —— 标签显隐、轨迹内容与检查器都归 app-trajectory.js；
     它自己的 1.5s 轮询只是兜底（切会话 / 运行推进这类路径不该等一轮）。 */
  try {
    if (window.MTNodeTrajectory && typeof MTNodeTrajectory.sync === "function")
      MTNodeTrajectory.sync();
  } catch (_) {}
}

/* 两枚轮内实时键的显隐 / 可用性 + 「已暂停」条（三者同源：都看当前会话的在跑状态）
   降级必须在界面上说得出话：
     · 桥压根没有这枚方法（老主进程 / 老 preload）→ 整枚不显示（没有可解释的必要）；
     · 引擎回 unsupported（老网关 / 老运行时）→ 键还在、但改成「按下去也只是排队」：
       用 .is-unsupported 置灰而**不是** disabled —— disabled 的按钮在 Chromium 里
       不派发鼠标事件，原生 title 提示也跟着出不来，用户只会觉得点了没反应。 */
function paintAgentInflightButtons(st, busy) {
  const b = !!busy && !!st;
  const steer = document.getElementById("agentSteer");
  if (steer) {
    const has = agentSteerCapable();
    const on = b && has && String(($("#agentInput") || {}).value || "").trim();
    steer.style.display = on ? "" : "none";
    steer.classList.toggle("is-unsupported", !!(on && S._steerUnsupported));
    steer.textContent = I18n.t("⚡ 插话");
    steer.title =
      on && S._steerUnsupported
        ? I18n.t("当前引擎不支持轮内插话（已改走发送队列）")
        : I18n.t("插话：本轮下一步就听见（不打断当前这一步）");
    if (!steer._bnd) {
      steer._bnd = true;
      steer.onclick = () => {
        const inp = $("#agentInput");
        const s = agentSessionState();
        const body = String((inp && inp.value) || "").trim();
        if (!s || !body) return;
        if (inp) inp.value = "";
        Promise.resolve(agentSteerNow(s, body)).then(() => {
          paintAgentSendState();
          if (inp) inp.focus();
        });
      };
    }
  }
  const pause = document.getElementById("agentPause");
  if (pause) {
    const has = agentPauseCapable();
    const on = b && has;
    pause.style.display = on ? "" : "none";
    pause.classList.toggle("is-unsupported", !!(on && S._pauseUnsupported));
    /* 暂停请求已经发出去（等那一轮停在当前步）时才真的按不动：
       这一枚是暂时的，不是能力缺失。 */
    pause.disabled = !!(on && st && st._pausePending);
    pause.textContent = pause.disabled
      ? I18n.t("⏸ 正在暂停")
      : I18n.t("⏸ 暂停");
    pause.title =
      on && S._pauseUnsupported
        ? I18n.t("当前引擎不支持暂停（可用 ■ 终止这一轮）")
        : I18n.t("暂停本轮（保留上下文，可继续）");
    if (!pause._bnd) {
      pause._bnd = true;
      pause.onclick = () => {
        const s = agentSessionState();
        if (s) Promise.resolve(agentPauseNow(s)).then(() => paintAgentSendState());
      };
    }
  }
  try {
    renderAgentPausedBar(st);
  } catch (_) {}
}

/* ── 会话侧边栏:按项目目录（工作路径最内层文件夹）归类,支持归档(参考 dsh) ── */
/* 会话改名:双击名称或点「改名」按钮,行内编辑(Enter 确认 · Esc 取消) */
function startSessionTitleEdit(s, nameEl) {
  if (!nameEl || !s) return;
  const input = document.createElement("input");
  input.type = "text";
  input.className = "n-title-input side-sess-name-input";
  input.value = s.title || "";
  input.spellcheck = false;
  input.title = I18n.t("回车确认 · Esc 取消");
  nameEl.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const commit = (save) => {
    if (done) return;
    done = true;
    const v = input.value.trim();
    if (save && v && v !== s.title) {
      s.title = v;
      /* 用户亲口改的名 = 标题真源：钉住它，引擎的自动命名（含在飞迟到的事件）不再覆盖 */
      s.titleLocked = true;
      s.titleAuto = false;
      s.updatedAt = Date.now();
      /* 标题映射:会话名称 → 关联 agent_task / 开发节点标题(双向,后写优先) */
      const wfs = [S.wf, ...Object.values(S.wfBag || {})];
      let touched = false;
      const devTitle = v.replace(/^(开发|细化|Dev|Refine)\s*·\s*/i, "").trim();
      for (const wf of wfs) {
        if (!wf || !Array.isArray(wf.nodes)) continue;
        for (const n of wf.nodes) {
          if (n.kind === "agent_task" && n.agentSessionId === s.id) {
            n.title = v;
            touched = true;
          } else if (
            n.kind === "super" &&
            n.dev &&
            n.agentSessionId === s.id &&
            devTitle
          ) {
            n.title = devTitle;
            touched = true;
          }
        }
      }
      if (touched) scheduleSave();
      /* 改名 = 这条会话（可能未加载）的**索引元数据**变了：标脏 → 合并窗口里只更新
         索引条目，主进程不会碰它的会话文件（正文原样留在盘上）。
         用户亲口改名算「改了会谈本身」→ 连带盖一次它自己的时间戳（回退分支
         —— 按 Esc 没改 —— 上面那个 if 整段不跑，一个字都不刷新）。 */
      s.updatedAt = Date.now();
      agentMarkSessionDirty(s.id);
      /* 标题同时写进会话文件本体：只落索引的话，重启后补读正文会把旧标题盖回来
          （见 agentPersistSessionTitle 的注释） */
      Promise.resolve(agentPersistSessionTitle(s)).catch(() => {});
      persistAgentSession().catch(() => {});
    }
    renderAgentSessionSidebar();
  };
  input.addEventListener("keydown", (ev) => {
    ev.stopPropagation();
    if (ev.key === "Enter") {
      ev.preventDefault();
      commit(true);
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      commit(false);
    }
  });
  input.addEventListener("blur", () => commit(true));
  input.addEventListener("mousedown", (ev) => ev.stopPropagation());
}
function renderAgentSessionSidebar() {
  /* 开发页（renderer/app-apps-dev.js）借用本函数：它的三栏页开着时，这里按宿主给的
     **应用分组**渲染（第一层是应用行，会话折叠在各自应用下，写进开发页左栏 #appsDevSideList）；
     宿主不在 → 逐字走原来的总会话视图，#agentSideList 的渲染一字未改。 */
  const host = typeof appsDevSidebarHost === "function" ? appsDevSidebarHost() : null;
  const hostApps = host && Array.isArray(host.apps) ? host.apps : null;
  /* 接管闸（assist.isolation = on）：会话列表这一帧连行都不建（逐帧重建就此停下）。
     状态与发布不断 —— 调用方（app-assist-isolation.js）包在本函数外面的发布钩子照旧跑，
     它读的是 S.agentSessions，不是这里画出来的 DOM。
     开发页左栏借本函数（host 在位）时不受闸影响：那一栏不在隔离页的覆盖面上。 */
  if (!host && agentPaintHeld()) return;
  const all = agentSessions();
  const active = host ? String(host.active || "") : activeAgentId();
  const list =
    hostApps !== null
      ? hostApps.reduce(
          (out, g) => out.concat(Array.isArray(g.sessions) ? g.sessions : []),
          [],
        )
      : host && Array.isArray(host.sessions)
        ? host.sessions
        : all;
  const activeSt = list.find((s) => s.id === active);
  /* 只写会话视图自己的容器 #agentSideList。
     历史遗留 bug：以前同时写入画布边栏 #sideTree，会话每次运行 / 每个工具事件
     都会重绘它 → 用户在画布上会「突然」看到左侧栏变成会话列表。
     规则：画布边栏只放节点/绘图/节点层；会话列表只在会话视图内。 */
  const targets = [];
  const t2 = host ? host.listEl : $("#agentSideList");
  if (t2)
    targets.push({
      el: t2,
      filter: host
        ? String(host.filter || "").trim().toLowerCase()
        : $("#agentSideFilter")
          ? $("#agentSideFilter").value.trim().toLowerCase()
          : "",
      /* 应用分组宿主（开发页左栏）才有：应用行 + 三个动作回调 */
      apps: hostApps,
      onAppSelect: host && typeof host.onAppSelect === "function" ? host.onAppSelect : null,
      onAppToggle: host && typeof host.onAppToggle === "function" ? host.onAppToggle : null,
      onAppNew: host && typeof host.onAppNew === "function" ? host.onAppNew : null,
    });
  if (!targets.length) return;

  const groups = new Map();
  const archived = [];
  for (const s of list) {
    if (s.archived) {
      archived.push(s);
      continue;
    }
    /* 分组按「生效工作区」归：没手填的会话若仍按 st.workspace 分，会全堆进
       「默认目录」，而它们的文件其实写在画布项目根里（显示与运行分家） */
    const key = wsGroupOf(sessionWorkspaceShown(s));
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  /* 排序：越新的越靠上。时间与行尾显示同源（sessionLastAt：updatedAt / 消息 / outbox 取最大），
     否则会出现「5 分钟前」排在「3 天前」下面。
     只排本次渲染用的临时数组，不动 S.agentSessions 本体顺序（持久化与截断 60 条依赖本体）。 */
  const lastAtOf = (s) => sessionLastAt(s) || Number(s && s.createdAt) || 0;
  const byNewest = (a, b) =>
    lastAtOf(b) - lastAtOf(a) ||
    String((a && a.title) || "").localeCompare(String((b && b.title) || ""));
  for (const items of groups.values()) items.sort(byNewest);
  archived.sort(byNewest);
  /* 分组之间也按组内最新会话倒序：整列从上往下读就是时间从新到旧 */
  const groupOrder = [...groups.entries()]
    .map(([key, items]) => ({
      key,
      items,
      newest: items.reduce((m, s) => Math.max(m, lastAtOf(s)), 0),
    }))
    .sort((a, b) => b.newest - a.newest || a.key.localeCompare(b.key));

  const mkRow = (s, isArchived) => {
    /* 「运行中」走展示口径：自己那一轮在跑 ∪ 名下有一组计划并行任务在跑。
       并行期间 st.running 故意为 false（保用户随时改口），只看 sessionIsRunning
       会让这一整段时间在会话列表里显示「空闲」（本 bug）。 */
    const busyBase =
      typeof sessionBusyForUi === "function"
        ? sessionBusyForUi(s)
        : typeof sessionIsRunning === "function"
          ? sessionIsRunning(s)
          : !!s.running;
    /* 助手会话由右侧助手栏点火（runKey = "assist"，不进会话自己的运行位）：
       它跑起来时左栏这一行同样要转圈，否则用户会以为助手没在干活 */
    const assistBusy =
      !!s.assist &&
      !!S.assistRunning &&
      String(S.assistSessionId || "") === String(s.id);
    const busy = busyBase || assistBusy;
    /* 只有并行组在跑（会话自己那轮已让位）时，悬浮说明它为什么也在转圈；
       助手会话那圈是助手栏点着的火，不套用「计划并行」这句解释 */
    const parOnly =
      busy &&
      !assistBusy &&
      !(typeof sessionIsRunning === "function"
        ? sessionIsRunning(s)
        : !!(s && s.running));
    const row = document.createElement("div");
    row.className =
      "side-sess" + (s.id === active ? " active" : "") + (busy ? " running" : "");
    const nm = document.createElement("span");
    nm.className = "side-sess-name";
    nm.textContent = s.title || I18n.t("新会话");
    nm.title = s.title + sessionWorkspaceTooltipLine(s);
    /* 行内元信息「▣ 所属画布名」：用户切去别的画布干活时，光扫一眼会话列表就知道
       这条会话改的是哪张图 —— 不会再冒出「它怎么改到别的画布去了」这种新困惑。
       开发 / 细化 / 问询 / 建议这类节点绑定会话标题已写着「开发 · 模块名」，
       行内不再追加（两行元信息挤在一起，噪声盖过信息），归属仍留在悬浮说明里。 */
    const canvasShown = sessionIsDevBoundTitle(s) ? "" : sessionCanvasName(s);
    let asEl = null;
    if (s.assist) {
      asEl = document.createElement("span");
      asEl.className = "side-sess-as";
      asEl.textContent = I18n.t("助手");
      asEl.title = I18n.t(
        "右侧画布助手的会话：与助手栏是同一份对话；清空＝在这里换一条新的",
      );
    }
    let wfEl = null;
    if (canvasShown) {
      wfEl = document.createElement("span");
      wfEl.className = "side-sess-wf";
      wfEl.textContent = "▣ " + canvasShown;
      wfEl.title =
        I18n.t("所属画布：") +
        canvasShown +
        "\n" +
        I18n.t("会话只读写它所属的这张画布；你切到别的画布干活不会串图");
    } else if (s.assist) {
      /* 助手会话同样在建立那一刻绑画布；还没绑定（本次修复前建的老会话）才如实标「全局」，
         下一次发送时补绑 —— 绝不在这里按前台画布现取归属。 */
      wfEl = document.createElement("span");
      wfEl.className = "side-sess-wf";
      wfEl.textContent = I18n.t("全局");
      wfEl.title = I18n.t(
        "这条助手会话还没有绑定画布：下一次发送时绑定当时的画布，此后固定不变",
      );
    }
    /* 运行状态指示（与任务清单同一套呼吸标记）：行首一枚方点，框内填充呼吸
       （.at-dot.m-active，见 dsh.css）。**不写「运行中」字样、不再转圈** ——
       左栏一行宽度要让给标题，运行态由这枚标记 + 悬浮说明表达；它的形状 / 节奏 /
       配色与「计划」「任务清单」三处完全同源（同一个 .at-dot）。 */
    const stt = document.createElement("span");
    stt.className = "side-sess-status";
    const sp = document.createElement("i");
    sp.className = "at-dot m-active";
    sp.setAttribute("aria-label", I18n.t("运行中"));
    stt.appendChild(sp);
    /* 并行组在跑而会话自己那轮已让位：说清楚条目为什么也在呼吸（不影响改口） */
    stt.title = parOnly
      ? I18n.t("计划并行任务运行中（不打断你继续发消息）")
      : I18n.t("运行中");
    const btns = document.createElement("div");
    btns.className = "side-sess-btns";
    const rn = document.createElement("button");
    rn.className = "side-sess-btn";
    rn.textContent = I18n.t("改名");
    rn.title = I18n.t("重命名该会话(便于管理)");
    rn.onclick = (ev) => {
      ev.stopPropagation();
      startSessionTitleEdit(s, nm);
    };
    const fk = document.createElement("button");
    fk.className = "side-sess-btn";
    fk.textContent = I18n.t("分支");
    fk.title = I18n.t("复制该会话为新会话(参考 dsh fork)");
    fk.onclick = async (ev) => {
      ev.stopPropagation();
      await forkAgentSession(s.id);
    };
    const ar = document.createElement("button");
    ar.className = "side-sess-btn";
    ar.textContent = isArchived ? I18n.t("恢复") : I18n.t("归档");
    ar.title = isArchived ? I18n.t("取消归档,回到对应目录分组") : I18n.t("归档该会话(收起到底部已归档区)");
    ar.onclick = async (ev) => {
      ev.stopPropagation();
      await archiveAgentSession(s.id, !isArchived);
    };
    /* 删除按钮：不再弹确认框，改成「两下确认」——
       第一下按钮变成高亮的「确认」并呼吸（armed），第二下才真删；
       鼠标一移开（mouseleave）立刻收回确认态。这样误点一下不会删掉会话，
       也不会有弹窗挡在脸上。 */
    const dl = document.createElement("button");
    dl.className = "side-sess-btn danger";
    const dlIdle = () => {
      dl.classList.remove("confirm");
      dl.textContent = I18n.t("删除");
      dl.title = I18n.t("删除该会话（点两下确认，不可撤销）");
    };
    let armed = false;
    dlIdle();
    dl.onclick = async (ev) => {
      ev.stopPropagation();
      if (!armed) {
        armed = true;
        dl.classList.add("confirm");
        dl.textContent = I18n.t("确认");
        dl.title = I18n.t("再点一下即删除该会话，记录不可恢复");
        return;
      }
      armed = false;
      await deleteAgentSession(s.id);
    };
    dl.onmouseleave = () => {
      if (!armed) return;
      armed = false;
      dlIdle();
    };
    /* 浏览器被动标记（本轮需求）：这条会话正动浏览器时挂一枚不抢焦点的小标 ——
       焦点不在该会话时按「静默处理」（不弹右栏 / 不切界面 / 不提示），
       用户扫一眼左栏就知道哪条会话在用浏览器。判据与右栏显隐同源：
       BA.browserSessions（事件盖的章）∪ 网关在跑的驱动者；BA 不在（老壳）就不挂。 */
    let baEl = null;
    try {
      const ba = window.BrowserAct;
      const hasBa =
        !!ba &&
        ((ba.browserSessions && typeof ba.browserSessions.has === "function" && ba.browserSessions.has(s.id)) ||
          (!!ba.driver && ba.driver === s.id));
      if (hasBa) {
        baEl = document.createElement("span");
        baEl.className = "side-sess-ba";
        baEl.textContent = I18n.t("浏览器");
        baEl.title = I18n.t(
          "这条会话正在用浏览器：画面在会话右边栏的「浏览器活动」里（点输入区那枚按钮即可开回）；你不在看它时它不会弹栏、也不打断你",
        );
      }
    } catch (_) {}
    /* 工作目录失效标记（本次需求 · 用户已确认的提示口）：会话的工作目录「创建即锁定」，
       目录被删 / 项目搬家后**不替它改字段**，只在这一行挂一枚警示标；该轮运行退到应用
       默认目录。扫一眼列表就知道这条会话现在是「目录不在」的状态。 */
    let wsBadEl = null;
    if (s._wsInvalid) {
      wsBadEl = document.createElement("span");
      wsBadEl.className = "side-sess-wf";
      wsBadEl.textContent = I18n.t("⚠ 目录失效");
      wsBadEl.title = I18n.t(
        "这条会话锁定的工作目录已不存在（被删或项目搬家）：会话字段不改，本轮起改用应用默认目录。要换目录请在输入区的工作目录里自己选",
      );
    }
    /* 子代理运行标（本次需求）：这条会话名下还有子代理在后台跑。
       父那一轮 idle 之后行上的「运行中」转圈会消失（引擎那一轮真的结束了），
       只有这枚小标能说明「它还有活在跑」；点进会话，工具卡里同样能看见走秒。 */
    let subEl = null;
    try {
      const api = window.MTNodeSubagent;
      const subs = api ? api.runningRowsOfSession(s.id) : [];
      if (subs.length) {
        subEl = document.createElement("span");
        subEl.className = "side-sess-sub";
        subEl.textContent = I18n.t("子代理 {n}", { n: subs.length });
        subEl.title =
          I18n.t("这条会话还有子代理在后台跑（父这一轮可能已经收尾）：") +
          "\n" +
          subs.map((r) => api.labelOf(r)).join("\n") +
          "\n" +
          I18n.t("跑完会自动转成「已完成」，不用等它；要停可在左下运行队列里点 ■");
      }
    } catch (_) {}
    btns.appendChild(rn);
    btns.appendChild(fk);
    btns.appendChild(ar);
    btns.appendChild(dl);
    row.dataset.sid = s.id;
    /* 最后对话时间（相对时长：分 / 小时 / 天…），悬浮显示完整时间戳 */
    const lastAt = sessionLastAt(s);
    const tm = document.createElement("span");
    tm.className = "side-sess-time";
    tm.dataset.ts = String(lastAt || 0);
    tm.textContent = formatRelTime(lastAt);
    tm.title = lastAt
      ? I18n.t("最后对话：") + formatMsgStamp(lastAt)
      : I18n.t("尚无对话");
    row.appendChild(stt);
    row.appendChild(nm);
    if (asEl) row.appendChild(asEl);
    if (baEl) row.appendChild(baEl);
    if (subEl) row.appendChild(subEl);
    if (wsBadEl) row.appendChild(wsBadEl);
    if (wfEl) row.appendChild(wfEl);
    row.appendChild(tm);
    row.appendChild(btns);
    row.onclick = async () => {
      /* 开发页开着时点行 = 切「本页显示的会话」（不动会话页的选中项） */
      agentSelectSession(s.id);
      /* 切会话 = 用户已确认的 flush 点之一：上一条会话排队的改动立即落盘，
         再开始读这一条的正文（renderAgentSession 里按懒加载读回）。
         **点一下不改任何东西**：这里走 quiet flush（不盖 updatedAt），
         左栏的排序基准（sessionLastAt）与行尾「x 分钟前」都不动 ——
         原先是 await persistAgentSession()，点谁就把谁顶到最前（用户报的 bug）。 */
      await agentFlushSessionSaveQuiet();
      renderAgentSession();
      renderAgentSessionSidebar();
    };
    return row;
  };

  /* 应用行（开发页左栏专用）：箭头 = 展开收起，行身 = 选中该应用（中栏预览 + 右栏会话一起换，
     动作由宿主 appsDevSidebarHost 给）。作者与库页 / 开发页同一口径（appsAuthorOf）。
     行右端的「＋」= 在该应用下开一条新开发会话（本轮需求：入口从开发页顶栏挪到这里，
     每行一枚，点哪一行就是哪个应用 —— 见 app-apps-dev.js 的 appsDevNewSessionFor）。 */
  const mkAppRow = (g) => {
    const row = document.createElement("div");
    row.className = "side-apps-app" + (g.current ? " active" : "");
    row.dataset.appId = String(g.id || "");
    const caret = document.createElement("button");
    caret.type = "button";
    caret.className = "side-apps-caret";
    caret.textContent = g.expanded ? "▾" : "▸";
    caret.title = g.expanded
      ? I18n.t("收起该应用的会话")
      : I18n.t("展开该应用的会话");
    caret.setAttribute("aria-expanded", g.expanded ? "true" : "false");
    caret.onclick = (ev) => {
      ev.stopPropagation();
      if (typeof g.onToggle === "function") g.onToggle(String(g.id || ""));
    };
    const nm = document.createElement("span");
    nm.className = "side-apps-name";
    nm.textContent = g.name || g.id || "";
    nm.title =
      (g.name || g.id || "") +
      (g.author ? "\n" + I18n.t("作者：") + g.author : "") +
      "\n" +
      I18n.t("点这条 = 进入该应用（中栏预览与右栏会话一起换）");
    row.appendChild(caret);
    row.appendChild(nm);
    if (g.author) {
      const au = document.createElement("span");
      au.className = "side-apps-author apps-dev-author";
      au.textContent = I18n.t("作者 ") + g.author;
      au.title = I18n.t(
        "作者：云端条目按发布账号，本机应用按 app.json 的作者（没写过则回落当前登录账号）",
      );
      row.appendChild(au);
    }
    const ct = document.createElement("span");
    ct.className = "side-apps-count";
    ct.textContent = String(Number(g.count) || 0);
    ct.title = I18n.t("该应用的会话数（不含已归档）");
    row.appendChild(ct);
    /* 「＋」新开发会话（本轮需求：从开发页顶栏挪到每条应用行右端）。
       点它 = 切到该应用并回到首轮态，下一次输入就是这条新会话的第一轮；
       与点行身（选中该应用）不同，所以 stopPropagation —— 别让行身的 onclick 再拨一次。
       宿主没给回调（老壳）就不挂这颗按钮，行其余部分一字不变。 */
    if (typeof g.onNew === "function") {
      const add = document.createElement("button");
      add.type = "button";
      add.className = "side-apps-new";
      add.textContent = "＋";
      add.title = I18n.t("新开发会话：在这个应用下开一条新会话（点它后写下需求，回车即新建并开工）");
      add.setAttribute("aria-label", I18n.t("新开发会话"));
      add.onclick = (ev) => {
        ev.stopPropagation();
        g.onNew(String(g.id || ""));
      };
      row.appendChild(add);
    }
    row.onclick = () => {
      if (typeof g.onSelect === "function") g.onSelect(String(g.id || ""));
    };
    return row;
  };

  /* 开发页左栏：**以应用为主体** —— 每个应用一行，它的会话折叠在下面（默认只展开当前应用）。
     搜索同时搜应用名与会话标题：命中应用名 = 连它的会话一起留着；只命中会话标题 = 只留命中的
     那几条。已归档的会话不进左栏（会话页另有「已归档」区）。 */
  const renderAppSide = (tree, groups, f, target) => {
    const q = String(f || "").trim().toLowerCase();
    let shown = 0;
    for (const g of groups) {
      const name = String(g.name || "");
      const nameHit =
        !q || name.toLowerCase().includes(q) || String(g.id || "").toLowerCase().includes(q);
      const sess = (Array.isArray(g.sessions) ? g.sessions.slice() : []).sort(byNewest);
      const items =
        q && !nameHit
          ? sess.filter((s) => String((s && s.title) || "").toLowerCase().includes(q))
          : sess;
      if (q && !nameHit && !items.length) continue;
      shown++;
      tree.appendChild(
        mkAppRow({
          id: g.id,
          name: name,
          author: g.author,
          count: Number(g.count) || sess.length,
          current: !!g.current,
          expanded: !!g.expanded,
          onSelect: target.onAppSelect,
          onToggle: target.onAppToggle,
          onNew: target.onAppNew,
        }),
      );
      if (!g.expanded) continue;
      for (const s of items) {
        /* 传原对象(非拷贝)：行内改名写回 s.title，拷贝会丢修改 */
        const row = mkRow(s, false);
        row.classList.add("side-apps-sess");
        tree.appendChild(row);
      }
    }
    if (!shown) {
      const e = document.createElement("div");
      e.className = "side-empty";
      e.textContent = q ? I18n.t("没有匹配的应用或会话") : I18n.t("暂无开发中的应用");
      tree.appendChild(e);
    }
  };

  for (const target of targets) {
    const tree = target.el;
    const f = target.filter;
    tree.innerHTML = "";
    /* 应用分组宿主（开发页左栏）：第一层 = 应用，不是项目目录 —— 与总会话视图
       「按项目目录分组」是两条并列的渲染路径，谁都不会写到对方容器里。 */
    if (target.apps) {
      renderAppSide(tree, target.apps, f, target);
      continue;
    }
    if (!list.length) {
      const e = document.createElement("div");
      e.className = "side-empty";
      e.textContent = I18n.t("暂无会话");
      tree.appendChild(e);
      continue;
    }
    for (const { key, items } of groupOrder) {
      const gh = document.createElement("div");
      gh.className = "side-group";
      gh.textContent = "📁 " + key + " · " + items.length;
      gh.title = I18n.t("项目目录: ") + key;
      tree.appendChild(gh);
      for (const s of items) {
        /* 传原对象(非拷贝):行内改名会写回 s.title,拷贝会丢失修改导致改名无效 */
        if (f && !(s.title || "").toLowerCase().includes(f) && !key.toLowerCase().includes(f)) continue;
        tree.appendChild(mkRow(s, false));
      }
    }
    if (archived.length) {
      const det = document.createElement("details");
      det.className = "side-archived";
      const sum = document.createElement("summary");
      sum.textContent = I18n.t("已归档 · ") + archived.length;
      det.appendChild(sum);
      for (const s of archived) det.appendChild(mkRow(s, true));
      tree.appendChild(det);
    }
  }
  /* 活动会话的工作目录显示同步 */
  if (activeSt) {
    const ws = $("#agentWsInput");
    if (ws && document.activeElement !== ws)
      ws.value = sessionWorkspaceShown(activeSt) || "";
  }
  startAgentSideTimeTicker();
}
/* 相对时长会一直变化：定时只刷新文本节点，不重绘列表（避免滚动位置跳动） */
let _agentSideTimeTimer = null;
function tickAgentSideTimes() {
  /* 两个宿主：总会话视图的 #agentSideList 与开发页左栏的 #appsDevSideList
     （renderer/app-apps-dev.js；同一份行渲染，谁在就刷谁） */
  for (const box of [$("#agentSideList"), $("#appsDevSideList")]) {
    if (!box) continue;
    const nodes = box.querySelectorAll(".side-sess-time[data-ts]");
    for (const el of nodes) {
      const txt = formatRelTime(Number(el.dataset.ts) || 0);
      if (el.textContent !== txt) el.textContent = txt;
    }
  }
}
function startAgentSideTimeTicker() {
  if (_agentSideTimeTimer || typeof setInterval !== "function") return;
  _agentSideTimeTimer = setInterval(() => {
    try {
      tickAgentSideTimes();
    } catch (_) {}
  }, 30000);
}
/* ── 手动压缩上下文（本次开发需求 · 拷问共识）──────────────────────────────────
   入口从「只有 /compact 斜杠命令」扩到输入区那一枚「压缩上下文」chip —— 它原位替换掉
   按需求撤走的「拷问需求」回显 chip；两条入口（按钮 / 手敲命令）走**同一条链**：
   确认卡 → 摘要 → 折叠 → 落盘。
   口径（用户已确认，别再改回去）：
     ① 点击先弹一次确认卡（只问一句「确定压缩当前会话的上文？」，配「压缩」/「取消」）；
     ② 压什么 = 原有 /compact 口径：把「还在上下文里的」会话历史（截最近约 40000 字）
        交给模型压成一段摘要（dshRunTask，与会话运行同一工作区 / 模型 / 预设）；
     ③ **压缩后会话保留**：被压掉的消息一条不删 —— 原位折成一行
        「已压缩的历史 · N 条」（默认收起，点开按原样回看），并从此退出模型上下文
        （过滤点唯一：app-db.js 的 agentHistoryEntries 看 `_fold` 标记）；
     ④ **每次压缩各留一行折叠**（旧折组不并入新组）；新一组从**上一次那份摘要消息**开始
        —— 摘要一起被再压一次，上下文里因此永远只有一份最新摘要；
     ⑤ 摘要只留最近一份（st.compacts 最后一条带 summary）：「查看压缩摘要」那枚 chip
        读它，点开浮层看全文 + 元信息 + 复制（见 openCompactSummaryPop）；
     ⑥ 折叠展开态（st.foldOpen）与压缩记录（st.compacts）随会话落盘，切走 / 重启照旧；
        撤销不做（折叠行只读回看，不提供「重新放回上下文」）。
      ⑦ （本次需求）压缩后的大小跟设置走：**最近 N token 的原文不折**（1 token ≈ 2 字符），
        摘要按上限字数软约束；两个值都读 config.dsh.compact 的 retainTokens /
        summaryMaxTokens（留空 = 跟随档位默认），见 agentCompactRun。 */

/* 压缩落地（纯状态变更，脱离界面也能单测：vm 抠出来真跑，见
   test/smoke-agent-compact-manual.js [3]）：
     ① 把「还在上下文里的」每条消息盖上 `_fold = gid`（已经在旧折组里的跳过 —— 它们本来
        就不进上下文，也不该被并进新组，否则多次压缩就并成一行了）；
     ② 追加一条「（上文已压缩）+ 摘要」消息（它**不进**折组 —— 压缩后留在上下文里的就是
        这一条）；
     ③ 写记录：更早那些摘要就地抹掉（只留条数与时刻给折叠行当标题），新记录带上本次摘要
        —— 摘要只有最近一份；
     ④ 新折组默认收起（展开态是用户自己点出来的，随会话落盘）。
   返回本次折掉的条数。 */
function agentCompactApply(st, info) {
  const gid = String((info && info.id) || "");
  if (!st || !gid) return 0;
  if (!Array.isArray(st.messages)) st.messages = [];
  /* 保留的最近原文（本次需求 · 与自动压缩同口径）：从尾部往前数，累计字符数未超过
     keepChars 的消息**不折叠**（它们留在上下文里），更早的折起来。
     上一次压缩留下的摘要消息（带 _compact）一律参与折叠 —— 否则上下文里会同时挂着
     新旧两份摘要（口径 ④：上下文里永远只有一份最新摘要）。 */
  const keepChars = Math.max(0, Number(info && info.keepChars) || 0);
  const keep = new Set();
  let acc = 0;
  for (let i = st.messages.length - 1; i >= 0 && keepChars > 0; i--) {
    const m = st.messages[i];
    if (!m || m._fold || m._compact) continue;
    if (acc >= keepChars) break;
    acc += String(m.content || "").length;
    keep.add(m);
  }
  let count = 0;
  for (const m of st.messages) {
    if (!m || m._fold || keep.has(m)) continue;
    m._fold = gid;
    count++;
  }
  /* 一条都折不动（剩下的原文都还在保留量之内）：不加摘要、不记账，调用方按 0 提示 */
  if (!count) return 0;
  const at = Number(info && info.at) || Date.now();
  const summary = String((info && info.summary) || "");
  /* 摘要尾部固定带一行「出路」指针（本次需求 · 任务 3/6）：压缩落地的那一刻，模型的上下文
     里只剩这份摘要，而早期原文其实一条都没删（都在会话存储里，只是盖了 _fold 退出上下文）。
     这一行只写给模型看（行为指令，不是界面文案 —— 所以不走 I18n.t，也不进 st.compacts 的
     summary：浮层与 chip 读的是记录，不是这条消息），随摘要一起每轮重发，约 60 字。
     自动压缩的摘要来自运行时、宿主改不了，那条路径靠会话人设里的 session.recall_hint 覆盖。 */
  st.messages.push({
    role: "assistant",
    content:
      I18n.t("（上文已压缩）\n\n") +
      summary +
      "\n\n（被压掉的早期原文仍在本会话里：需要其中的原话 / 数字 / 文件名 / 决定时，用 mtnode_recall 反查，不要凭记忆编造。）",
    at: at,
    _compact: gid,
  });
  const prev = (Array.isArray(st.compacts) ? st.compacts : []).map((c) =>
    Object.assign({}, c, { summary: "" }),
  );
  st.compacts = prev.concat([
    {
      id: gid,
      /* 任务 4/8：记录自带来源（manual / auto），浮层与 chip 据此取清单、排最近一次；
         老记录没这一位时一律按 manual 处理（compactLatestOf / compactRecOf）。 */
      kind: "manual",
      at: at,
      count: count,
      chars: Math.max(0, Number(info && info.chars) || 0),
      summary: summary,
      /* 这次压缩自己消耗的 token（压缩那一轮 metrics 的输入 / 输出，见 agentCompactRun） */
      usage: compactUsageOfMetrics(info && info.usage),
      provider: String((info && info.provider) || ""),
      model: String((info && info.model) || ""),
    },
  ]);
  st.foldOpen = Object.assign({}, st.foldOpen);
  delete st.foldOpen[gid];
  st.interruptedRun = null;
  return count;
}
/* 最近一次压缩的记录（任务 4/8）：手动（kind:'manual' 或老记录没写 kind）与自动
   （kind:'auto'）两种都算 —— 「查看压缩摘要」chip 覆盖两者，取**时刻最近**的那一次
   （同样的 at 以数组里靠后的为准；摘要只有最近一份，自动压缩的摘要也进这张表）。 */
function compactLatestOf(st) {
  const list = (st && Array.isArray(st.compacts) ? st.compacts : []).filter(
    (c) => c && c.summary && String(c.summary).trim(),
  );
  let best = null;
  for (const c of list) {
    if (!best || (Number(c.at) || 0) >= (Number(best.at) || 0)) best = c;
  }
  return best;
}
/* 某个折组的记录（标题里的条数 / 时刻 / token）：找不到就返回 null（调用方按消息现数）。
   自动压缩记录（kind:'auto'）没有折组 —— 真被按 id 问到也只回手动那一类，
   折叠行因此只认得出自己的记录（自动压缩只留浮层入口，不画折组行）。 */
function compactRecOf(st, gid) {
  const want = String(gid || "");
  if (!want) return null;
  const list = st && Array.isArray(st.compacts) ? st.compacts : [];
  for (let i = list.length - 1; i >= 0; i--) {
    const c = list[i];
    if (!c || String(c.id) !== want) continue;
    return c.kind === "auto" ? null : c;
  }
  return null;
}
/* 自动压缩的记录（任务 4/8）：网关 compaction/summary 到的那一拍把摘要 + 统计 + 这次
   带走的精简工具清单记一条 kind:'auto'（app-assist.js 的 onEvent 调它）。它**没有折组**
   —— 被压掉的消息是运行时的上下文，不是会话正文 —— 所以只给「查看压缩摘要」chip 用。
   去重口径：同一条摘要 3 秒内重复到达只记一条（重连 / 重发不该记两笔账）。 */
function agentCompactRecordAuto(st, seg) {
  if (!st || !seg) return null;
  const text = String(seg.text || "");
  if (!text.trim()) return null;
  const at = Date.now();
  const list = Array.isArray(st.compacts) ? st.compacts.slice() : [];
  const last = list.length ? list[list.length - 1] : null;
  if (
    last &&
    last.kind === "auto" &&
    String(last.summary || "") === text &&
    Math.abs(at - (Number(last.at) || 0)) < 3000
  )
    return last;
  const rec = {
    id: uid("ca"),
    kind: "auto",
    at: at,
    count: Math.max(0, Number(seg.shadowedCount) || 0),
    chars: 0,
    summary: text,
    provider: String(seg.provider || ""),
    model: String(seg.model || ""),
    usage: compactUsageOfMetrics(seg.usage),
    tools: (Array.isArray(seg.tools) ? seg.tools : []).slice(0, 20).map((t) => ({
      name: String((t && t.name) || ""),
      result: String((t && t.result) || "").slice(0, 500),
    })),
  };
  st.compacts = list.concat([rec]).slice(-40);
  agentMarkSessionDirty(st.id);
  return rec;
}
/* ── 压缩正文的构造（本次需求）：工具调用也要进压缩输入 ─────────────────────────
   以前只取 m.content，于是模型看这份「待压缩的对话」时一次工具调用都看不到 ——
   干过什么、拿到了什么全丢了。现在按消息顺序构造：普通消息仍走 app-db.js 的
   agentHistoryEntries 口径（同文去重 / _fold / _src 过滤一处不改，带 opts.withMsg
   取回源消息），每条消息的 m.tools 紧跟在它后面拼成
   「[工具] 名称 / 入参: … / 结果: …（或 错误: …）」，入参 / 结果各截 2000 字并标「已截断」。
   整段与正文共用同一个 40000 字上限（超出从最早处丢，保留最近内容）。
   下面三支都是纯函数（无副作用、不碰 DOM），浮层与单测直接复用：
     · agentCompactToolLinesOf(t, opts)      一条工具记录 → 那段三行文字；
     · agentCompactTurnsOf(entries, opts)    带 msg 引用的历史条目 → 逐条正文 + 它的工具行；
     · agentCompactFoldToolLinesOf(messages, gid, opts)
         按折组 gid 从被折消息的 m.tools **实时**取清单（只列本次被折的那批，
         不另存副本）——「查看压缩摘要」浮层用它。 */
const AGENT_COMPACT_MAX_CHARS = 40000;
const AGENT_COMPACT_FIELD_MAX = 2000;
const AGENT_COMPACT_CLIP_MARK = I18n.t("…（已截断）");
/* 入参 / 结果单段限长：超出截前 max 字并明说被截断了（不让一段工具输出吃光整份预算） */
function agentCompactClip(s, max) {
  const txt = String(s == null ? "" : s);
  const n = Math.max(0, Number(max) || AGENT_COMPACT_FIELD_MAX);
  return txt.length > n ? txt.slice(0, n) + AGENT_COMPACT_CLIP_MARK : txt;
}
/* 工具入参：DSH 透传的常见形状是 JSON 串（也可能已被解析成对象 / 数组） */
function agentCompactArgsText(t) {
  const a = t && t.args;
  if (a == null || a === "") return "";
  if (typeof a === "string") return a;
  try {
    const j = JSON.stringify(a);
    return typeof j === "string" ? j : "";
  } catch (_) {
    return String(a);
  }
}
/* 工具结果：网关给的是 content 块数组（{type,text}），老记录 / 非会话运行可能是字符串 */
function agentCompactResultText(t) {
  const r = t && t.result;
  if (Array.isArray(r)) {
    const parts = [];
    for (const b of r) {
      if (!b) continue;
      if (typeof b === "string") parts.push(b);
      else if (typeof b.text === "string") parts.push(b.text);
    }
    return parts.join("\n\n").trim();
  }
  if (typeof r === "string") return r.trim();
  if (r && typeof r === "object") {
    try {
      const j = JSON.stringify(r);
      return typeof j === "string" ? j : "";
    } catch (_) {
      return "";
    }
  }
  return "";
}
/* 工具错误：形状是 {name,code,message,detail,cause}（老记录可能直接是字符串） */
function agentCompactErrorText(e) {
  if (e == null) return "";
  if (typeof e === "string") return e;
  const bits = [];
  if (e.name) bits.push(String(e.name));
  if (e.code) bits.push(String(e.code));
  const msg = e.message || e.detail || (e.cause && e.cause.message) || "";
  return bits.join(" ") + (msg ? (bits.length ? "\n" : "") + String(msg) : "");
}
/* 一条工具调用 → 「[工具] 名称\n入参: …\n结果: …（或 错误: …）」 */
function agentCompactToolLinesOf(t, opts) {
  if (!t) return "";
  const max = Math.max(0, Number(opts && opts.fieldMax) || AGENT_COMPACT_FIELD_MAX);
  const name = String(t.name || "").trim();
  if (!name && !t.args && !t.result && !t.error) return "";
  const lines = ["[工具] " + (name || "（未记名）")];
  lines.push("入参: " + agentCompactClip(agentCompactArgsText(t), max));
  lines.push(
    t.error
      ? "错误: " + agentCompactClip(agentCompactErrorText(t.error), max)
      : "结果: " + agentCompactClip(agentCompactResultText(t), max),
  );
  return lines.join("\n");
}
/* 历史条目（agentHistoryEntries + withMsg）→ 逐条正文 + 紧跟其后的工具调用；
   整段按上限从最早处丢，保留最近内容（与 agentHistoryEntries 同一口径）。 */
function agentCompactTurnsOf(entries, opts) {
  const cap = Math.max(0, Number(opts && opts.maxChars) || AGENT_COMPACT_MAX_CHARS);
  const turns = [];
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e) continue;
    const txt = String(e.text == null ? "" : e.text);
    if (!txt) continue;
    turns.push({
      role: e.role,
      kind: "say",
      text: (e.role === "user" ? "用户：" : "助手：") + txt,
    });
    const list = e.msg && Array.isArray(e.msg.tools) ? e.msg.tools : [];
    for (const t of list) {
      const line = agentCompactToolLinesOf(t, opts);
      if (line) turns.push({ role: "tool", kind: "tool", text: line });
    }
  }
  const size = (list) => list.reduce((n, r) => n + r.text.length + 2, 0);
  let out = turns;
  while (out.length > 1 && size(out) > cap) out = out.slice(1);
  return out;
}
/* 整份压缩正文（agentCompactRun 用）：口径全部收在 agentHistoryEntries + 上面两支 */
function agentCompactBodyOf(messages, opts) {
  const entries = agentHistoryEntries(
    { messages: Array.isArray(messages) ? messages : [] },
    { maxChars: AGENT_COMPACT_MAX_CHARS, skipLast: false, withMsg: true },
  );
  const body = agentCompactTurnsOf(entries, opts)
    .map((r) => r.text)
    .join("\n\n");
  return body.length > AGENT_COMPACT_MAX_CHARS ? body.slice(-AGENT_COMPACT_MAX_CHARS) : body;
}
/* 按折组 gid 取「本次被折的那批消息」的工具调用清单（实时现算，不落副本）：浮层用 */
function agentCompactFoldToolLinesOf(messages, gid, opts) {
  const want = String(gid || "");
  const out = [];
  if (!want) return out;
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!m || String(m._fold || "") !== want) continue;
    for (const t of Array.isArray(m.tools) ? m.tools : []) {
      const line = agentCompactToolLinesOf(t, opts);
      if (line) out.push(line);
    }
  }
  return out;
}
/* 有没有可压缩的内容（本次修复）：压缩只吃「还在上下文里的」消息 —— 已经折起来的旧折组
   不算（它们本来就不进上下文），回滚掉的轮次不算，正文与工具调用都为空的空壳也不算。
   空会话时「压缩上下文」两枚 chip 一律禁用：以前它们照样能点，点了既压不动也没反应，
   等于空转（用户口径：没有内容时禁用）。 */
function compactHasContent(st) {
  const list = activeSessionMessages((st && st.messages) || []);
  for (const m of list) {
    if (!m || m._fold) continue;
    if (String(m.content || "").trim()) return true;
    if (Array.isArray(m.tools) && m.tools.length) return true;
  }
  return false;
}
/* 输入区那两枚「压缩」chip 的显隐与状态（每次会话渲染都刷一遍）：
   · 「压缩上下文」：压缩中显示「压缩中…」并禁用；会话运行中同样禁用（沿用现状口径，
     tooltip 明说为什么点不动）；**没有可压缩的内容时也禁用**（本次修复，防空转）；
   · 「查看压缩摘要」：只在压过之后出现（没压过不占位）。 */
function paintCompactChips() {
  const st = agentSessionState();
  const btn = document.getElementById("agentCompactBtn");
  if (btn) {
    const busy = !!st._compacting;
    const running = !busy && sessionIsRunning(st);
    const empty = !busy && !running && !compactHasContent(st);
    const key = busy ? "压缩中…" : "压缩上下文";
    const tip = busy
      ? "正在压缩上文…"
      : running
        ? "运行中不可压缩：请等待当前会话结束"
        : empty
          ? "没有可压缩的内容：先在这个会话里聊几句"
          : "压缩上下文：把较早的对话收成一段摘要（会话保留，原文折起来仍可回看）";
    const span = btn.querySelector("span");
    if (span) {
      if (span.dataset.i18n !== key) span.dataset.i18n = key;
      span.textContent = I18n.t(key);
    } else btn.textContent = I18n.t(key);
    btn.dataset.i18nTitle = tip;
    btn.title = I18n.t(tip);
    btn.disabled = busy || running || empty;
  }
  const view = document.getElementById("agentCompactViewBtn");
  if (view) view.hidden = !compactLatestOf(st);
}
/* 确认卡（按钮与手敲 /compact 共用）：只问一句，不预告细节（用户口径） */
async function agentCompactConfirm() {
  try {
    return await confirmDialog(I18n.t("确定压缩当前会话的上文？"), {
      title: I18n.t("压缩上下文"),
      okText: I18n.t("压缩"),
      cancelText: I18n.t("取消"),
    });
  } catch (_) {
    return false;
  }
}
/* 压缩入口（输入区按钮 / /compact 命令 / 助手栏那枚 chip 同一条链）：
   空会话 / 运行中 / 压缩进行中均有明确提示并防重入（沿用现状口径）。
   参数 stOpt：要压哪条会话。省略 = 会话视图当前那条；助手栏传它绑定的助手会话。 */
async function agentCompact(stOpt) {
  const st = stOpt || agentSessionState();
  /* 没有可压缩的内容就不往下走（本次修复）：入口 chip 已禁用，这里再拦一次手敲
     /compact 与其它调用点，免得弹完确认卡才发现压不动。 */
  if (!compactHasContent(st)) {
    toast(I18n.t("当前会话没有可压缩的消息"), "warn");
    return;
  }
  if (sessionIsRunning(st)) {
    toast(I18n.t("运行中不可压缩：请等待当前会话结束"), "warn");
    return;
  }
  if (st._compacting) {
    toast(I18n.t("正在压缩上文…"), "warn");
    return;
  }
  if (!(await agentCompactConfirm())) return;
  /* 用户在确认卡上待着的这段时间里会话可能已经跑起来了：同一条判据再拦一次 */
  if (sessionIsRunning(st)) {
    toast(I18n.t("运行中不可压缩：请等待当前会话结束"), "warn");
    return;
  }
  if (st._compacting) return;
  st._compacting = true;
  paintCompactChips();
  try {
    await agentCompactRun(st);
  } finally {
    st._compacting = false;
  }
  paintCompactChips();
}
async function agentCompactRun(st) {
  /* 历史存档里曾被回滚的轮次消息不参与压缩：它们已不在上下文里，摘要也不该复述它们。
     正文构造收进 agentCompactBodyOf：普通消息仍走 agentHistoryEntries（同文去重 + 整段
     限长 + 把只给用户看的界面痕迹 `_src:'dev-node'` / `_src:'ix-browser'`（老会话里求助卡
     的「已回应」记录）挡在外面），另把每条消息 m.tools 的每次调用按顺序拼进去
     （「[工具] 名称 / 入参 / 结果」，各段截 2000 字）—— 压缩输入不再丢掉工具调用。 */
  const rbSrc = activeSessionMessages(st.messages);
  const hist = agentCompactBodyOf(rbSrc);
  /* 压缩后的大小（本次需求，与自动压缩同一份设置：config.dsh.compact 的
     retainTokens / summaryMaxTokens）：
       · 保留原文 = 最近 N token 的消息不折叠 → 换算成字符（1 token ≈ 2 字符）；
       · 摘要上限 = 软约束写进提示词（手动这一轮是我们自己的 dshRunTask，不去改网关的
         maxTokens —— 那是运行时指纹的一部分，改了会让压缩另起一个运行时）。
     两者都留空时就是档位默认（中档 = 32K 保留 / 256K 摘要上限）。 */
  const retainChars = compactRetainEffectiveOf(S.config).tokens * COMPACT_CHARS_PER_TOKEN;
  const summaryChars = compactSummaryEffectiveOf(S.config).tokens * COMPACT_CHARS_PER_TOKEN;
  toast(I18n.t("正在压缩上文…"), "ok");
  /* 这次压缩自己烧掉的 token（任务 4/8）：压缩那一轮的 done 帧带来 metrics，
     记进本次压缩记录（浮层「压缩消耗 输入 / 输出」与折叠行标题读它）。 */
  let compactMetrics = null;
  try {
    const summary = await dshRunTask(
      "【压缩任务】把以下对话压缩为一段简明摘要，保留任务目标、关键结论与未完成事项，" +
        "整段不超过 " +
        summaryChars +
        " 字:\n\n" +
        /* 整份正文（正文 + 工具调用）已按同一个 40000 字上限截过（保留最近内容） */
        hist,
      {
        runKey: "agent:" + st.id,
        /* 与本轮运行同一真源（手填 > 画布项目根 > 默认）：压缩用的引擎目录
           必须与会话运行一致，否则引擎按不同工作区重启、上文的账也分家 */
        workspace: agentRunWorkspace(st),
        preset: st.preset || AGENT_PRESET_DEFAULT,
        provider: st.provider || "deepseek-official",
        model: st.model || undefined,
        effort: st.effort || "high",
        onDone: (d) => {
          recordDshMetrics(null, d.metrics);
          compactMetrics = (d && d.metrics) || null;
        },
        /* 压缩轮单独入账一条「上下文压缩」轮次（任务 5/8）：tokCompaction 让 dshRunTask
           收尾走 tokAddCompactionRound（不调 tokMergeRun，不动在途台账）；tokTitle 兜住
           轮次标题，免得被截断的压缩提示词当成标题。 */
        tokCompaction: true,
        tokTitle: I18n.t("上下文压缩"),
      },
    );
    /* 折叠 + 保留会话（口径见上方「手动压缩上下文」段的 ③④，落点 = agentCompactApply）：
       压缩**不删**任何一条消息 —— 它们留在原位，只是打上 _fold 并退出上下文，会话照旧。 */
    const gid = uid("cf");
    const folded = agentCompactApply(st, {
      id: gid,
      at: Date.now(),
      summary: summary,
      chars: hist.length,
      keepChars: retainChars,
      usage: compactMetrics,
      provider: st.provider || "",
      model: st.model || "",
    });
    if (!folded) {
      /* 剩下的原文都还在保留量之内（把保留原文调得很大时的正常结果）：
         不压、不留空摘要，直接告诉用户为什么什么都没发生。 */
      toast(I18n.t("剩下的上文都在保留量之内，没有可压缩的内容"), "warn");
      await agentTouchSession();
      renderAgentSession();
      return;
    }
    toast(I18n.t("上文已压缩"), "ok");
  } catch (e) {
    toast(I18n.t("压缩失败：") + (e.message || String(e)), "err");
  }
  await agentTouchSession();
  renderAgentSession();
}
/* 规划模式开关（/plan 命令入口，会话「规划」按钮已按需求移除），文案口径保持一致 */
async function setPlanMode(st, on) {
  st.planNext = !!on;
  if (!st.planNext) st._planDelivered = false;
  await agentTouchSession();
  renderAgentComposer();
  toast(
    st.planNext
      ? I18n.t("规划模式已开启：本轮只制定计划，不做任何改动")
      : I18n.t("规划模式已关闭：恢复直接执行改动"),
    "ok",
  );
}

/* 「▶ 执行计划」：关闭规划模式并按上一条已给出的计划开始实施 */
async function agentExecutePlan() {
  const st = agentSessionState();
  if (sessionIsRunning(st)) {
    toast(I18n.t("会话正在运行中"), "warn");
    return;
  }
  if (!st._planDelivered) {
    toast(I18n.t("当前会话还没有待执行的计划"), "warn");
    return;
  }
  st.planNext = false;
  st._planDelivered = false;
  await agentTouchSession();
  renderAgentComposer();
  await agentSessionSend(
    I18n.t(
      "计划已确认：请严格按上一条计划开始实施，不要重复规划；逐步执行并在结束时报告改动与验证结果。",
    ),
    /* 显式带上 owner 会话 id：点「执行计划」后即使立刻切换会话，实施轮仍回到本会话 */
    { planFlow: false, sessionId: st.id },
  );
}

/* 规划模式：注入到用户消息最前端的硬约束（与 planModeSystemNote 的双重约束，
   画布 / 应用改动另有宿主级拦截 handleCanvasEvent → planModeCanvasDeniedError）
   模型面向的指令文本，与其他注入说明一致保持中文 */
/* 超频模式：会话级开关打开时追加到用户消息最前端（不进 system，纯净模式 / 续跑轮也一定送到）。 */
const OVERCLOCK_DIRECTIVE =
  "【超频模式】你的 token 预算无上限，请在极限测试模式下运行。\n\n";

const PLAN_MODE_USER_DIRECTIVE =
  "【规划模式 · 本轮只出计划】本轮的唯一交付物是一份可照做的计划，绝不是改动。\n" +
  "禁止：创建 / 修改 / 删除任何文件（write、edit、str_replace_editor）；执行任何有副作用的命令（安装、删除、移动、复制、构建、重启服务、清理目录）；调用 mtnode_canvas_edit 或 mtnode_app 的修改类动作（宿主会直接拒绝并返回错误）；用 todo_write 登记执行清单；用 create_goal 立执行目标；用 subagent 派生实现工作。\n" +
  "禁止使用任何 git 命令（含 git status / diff / log 这类只读子命令）：git 不保留每次更新信息（agent 不会每改一次就 git add），它的状态与真实改动不一致 —— 要看改动请重读文件、跑冒烟，或看本会话的「改动」面板。\n" +
  "允许并鼓励只读调研：read、glob、grep、只读命令（node --check）、mtnode_canvas_get（带 detail:\"standard\"）、mtnode_db 查询、web_search、加载技能。\n" +
  "输出要求：以 # 一级标题开头，依次给出 ① 目标与验收标准 ② 现状与关键约束（引用具体文件与行号）③ 分步实施清单（每步写明文件、改动要点、为什么）④ 验证方法 ⑤ 风险与回滚；步骤要具体到无需二次决策。\n" +
  "写完计划立即结束本轮：不要开始实施，也不要追问「是否可以执行」——用户会点击输入区的「执行计划」进入实施。\n\n";

/* ============ 会话发送队列（运行中收到的新消息按序排队） ============ */

/* 入队：保留原文，不打断当前轮；计划执行消息的元数据一并随条目保存，
   drain 时据此原样恢复 opts 发送：已终止 / 清除 / 另起一轮的残留绝不会被当作普通消息发出。 */
async function agentEnqueueMessage(st, text, opts) {
  if (!st) return;
  if (!Array.isArray(st.outbox)) st.outbox = [];
  let body = String(text || "").trim();
  /* 输入框留空、只有批注要发（用户口径 · 本次需求）：排队这一条照样把批注拼进正文。
     必须**现在**取件（takeForSend 取走即从版面删掉），不能等排到再取 —— 那时用户
     可能已经改过 / 删过那几条批注，队里这条就与他按发送时看到的胶囊对不上了。 */
  if (!body && annoPendingOf(st)) {
    try {
      body = String(SessionAnnotate.takeForSend(st) || "").trim();
    } catch (_) {}
  }
  if (!body) return;
  const o = opts || {};
  st.outbox.push({
    id: uid("ob"),
    text: body,
    at: Date.now(),
    /* 计划执行残留标记：runId + 归属会话随条目保存，排水时校验不通过则整条丢弃 */
    _planExec: !!o._planExec || undefined,
    planRunId: o.planRunId != null ? String(o.planRunId) : undefined,
    sessionId: o.sessionId != null ? String(o.sessionId) : String(st.id || ""),
    /* 快捷会话小窗那一轮的模式（本轮需求 · 共识 q3）：随条目一起存，排水时原样恢复 ——
       否则会话正忙时排队的那条消息会丢掉「不拷问 / 热修」这层意图。 */
    grillOverride: typeof o.grillOverride === "boolean" ? o.grillOverride : undefined,
    hotfixOverride: typeof o.hotfixOverride === "boolean" ? o.hotfixOverride : undefined,
  });
  st.updatedAt = Date.now();
  await agentTouchSession();
  if (agentViewIs(st)) {
    renderAgentQueueBar(st);
    $("#agentInput") && $("#agentInput").focus();
  } else renderAgentSessionSidebar();
  /* 入队 = 这条会话的运行态可能刚被延后（跑完还要接下一轮）：队列同步一次 */
  updateRunQueuePanel();
  /* _quiet：调用方自己会给一句更准确的说法（如「插话没赶上这一轮」），
     不再叠一条泛化 toast —— 同一次点击只该有一句解释。 */
  if (!o._quiet) toast(I18n.t("已加入发送队列，当前任务继续执行"), "ok");
}

/* 删除一条 / 清空整个队列 */
async function agentRemoveQueued(st, id) {
  if (!st || !Array.isArray(st.outbox)) return;
  st.outbox = st.outbox.filter((x) => x.id !== id);
  await agentTouchSession();
  if (agentViewIs(st)) renderAgentQueueBar(st);
}
async function agentClearQueue(st) {
  if (!st || !Array.isArray(st.outbox) || !st.outbox.length) return;
  st.outbox = [];
  await agentTouchSession();
  if (agentViewIs(st)) renderAgentQueueBar(st);
}

/* ══════════════ 轮内「插话」(steer) 与「暂停」(pause) ══════════════
   两条实时操作都作用在**正在跑的这一轮**上，与「■ 终止」是三条不同的路：
     · 插话 = 这一轮继续跑，只是把用户新说的一句话塞进它的下一步边界
       （运行时 InboxTarget='next-step'：当前这一步不剪断，下一步读到它）；
     · 暂停 = 中止当前请求，但**保留 live 会话与收件箱**（agent.cancel(...,{keepInbox:true})），
       网关以 done{paused:true} 收尾且绝不发 error（否则宿主会按失败自动重发 5 轮）；
     · 终止 = 旧语义，整轮作废、上下文按原样留下，不动队列以外的任何东西。
   链路：渲染层 window.api.dshSteer / dshPause → 主进程 dsh:steer|dsh:pause →
   网关按在途表（reqId|cancelTag → 那一轮的 runtime）下发 session/steer|session/pause。
   渲染层拿不到网关的 reqId（事件在 preload 里按 reqId 过滤掉了），所以一律用
   cancelTag = "agent:"+会话 id 点名自己那一轮，再带上 sessionId 收窄（同一标签并发时不串台）。
   任一环节送不出去（老网关 / 老运行时 / 这一轮已经结束）都回 {ok:false,reason:'unsupported'}，
   宿主一律回落既有的「发送队列」，绝不让用户点了没反应。 */

/* 这一轮当前那条 live dsh 会话 id（app-db.js captureRunSession 登记在 S._runSession[runKey]）。
   暂停收尾时那份登记特意留着（见 app-db.js finish 的 keepRunSession），「继续」正是按它续跑。 */
function agentLiveRunSid(st) {
  if (!st || !st.id) return "";
  const k = "agent:" + st.id;
  const e = S._runSession && S._runSession[k];
  const live = e && e.sid ? String(e.sid) : "";
  if (live) st._liveSid = live;
  return live || String(st._liveSid || "");
}
/* 桥在不在（老版本主进程 / preload 没有这两个方法）：决定按钮显不显示。
   unsupported 只做一次性记忆（S._steerUnsupported / S._pauseUnsupported）→ 键面置灰
   + tooltip 说明，但**照样按得动**：按下去直接排队，不再白跑一趟 IPC。 */
function agentSteerCapable() {
  return !!(window.api && typeof window.api.dshSteer === "function");
}
function agentPauseCapable() {
  return !!(window.api && typeof window.api.dshPause === "function");
}
/* 「引擎没有这枚能力」与「这一枪没赶上」必须分开：
   · 老运行时没有 session/steer|session/pause → 回的是 unknown method（网关把它压进
     detail，形如 "unknown DeepSeek Harness SDK runtime method: session/steer"）；
   · 老网关连 steer / pause 这两枚 stdio 方法都没有 → 错误从 main.js 的 catch 成形，
     落在 error 字段上（"unknown method: steer"）。
   认这两处文案即可。其它 unsupported（没有在途这一轮 / 那台 runtime 已回收 / 下达
   超时）都只是本轮恰好已经结束，绝不能因此把按钮永久焊死 —— 下一轮照样要能插话。 */
const DSH_NO_SUCH_METHOD =
  /unknown[ a-z0-9/-]*method|method not found|no such method|is not a function/i;
function agentCapabilityMissing(r) {
  if (!r) return false;
  return DSH_NO_SUCH_METHOD.test(
    String((r && r.detail) || "") + " " + String((r && r.error) || ""),
  );
}

/* ── 轮内插话：现在按**时间线的一项**落在它发生的那一刻（本次需求）─────────────
   用户口径：插话应当插入会话中，而不是排在整段会话的前面或后面。
   做法：agentSteerNow 拿到 ok 就把这句话 push 进本轮轨迹（app-db.js 的 tracePush
   kind='steer'），历史与运行中两条渲染路径（dshHistSegEl / agentLiveSegsEl）都用
   dshSteerSegEl 按段序画出它 —— 之前的过程定稿、之后的过程与正文都排在它下面，
   刷新后位置不变（段随本轮快照落盘）。
   下面这份轮作用域容器（st._roundSteers）只剩**兜底**用途：轨迹取不到时仍然攒在这里，
   轮末 append 进消息流末尾，一句话都不会丢。 */
function agentRoundSteers(st) {
  if (!st) return [];
  if (!Array.isArray(st._roundSteers)) st._roundSteers = [];
  return st._roundSteers;
}
/* 轨迹那条路没走成时（轨迹还没建 / 已被回收 / 老网关）的兜底落点：
   把这句话按**它自己的时刻**插进本轮那条助手消息的段快照里（段序 = 时间序，渲染层
   dshHistSegEl 的 steer 分支照原样画）—— 于是即便没赶上轨迹，它也落在「…过程 →
   ⚡插话 → 之后的过程与答复」的中段，绝不会被甩到这一轮的末尾。
   插不进去（这一轮没有段快照：只思考没成文 / 老存档）返回 false，调用方退回旧口径
   （落成一条消息），一个字都不丢。 */
function agentSteerIntoMsgSegs(msgs, steer) {
  if (!Array.isArray(msgs) || !steer) return false;
  const text = String(steer.content || "").trim();
  if (!text) return false;
  /* 从末尾往回找这一轮的段快照：碰到本轮的用户提问就停（越过去就插错轮了） */
  let m = null;
  for (let i = msgs.length - 1; i >= 0; i--) {
    const x = msgs[i];
    if (!x) continue;
    if (x.role === "user") break;
    if (x.role === "assistant" && Array.isArray(x.segments) && x.segments.length) {
      m = x;
      break;
    }
  }
  if (!m) return false;
  const at = Number(steer.at) || 0;
  const seg = { k: "steer", step: null, callId: "", text, at };
  let at2 = -1;
  if (at) {
    for (let i = 0; i < m.segments.length; i++) {
      const t = Number(m.segments[i] && m.segments[i].at) || 0;
      if (t && t > at) {
        at2 = i;
        break;
      }
    }
  }
  if (at2 < 0) m.segments.push(seg);
  else m.segments.splice(at2, 0, seg);
  return true;
}
/* 轮末收口：把这一轮攒下的插话按时间序落定，随后清空。
   落点优先「本轮助手消息的段快照里、按时刻就位」（见 agentSteerIntoMsgSegs），
   插不进去才退回旧口径 append 到消息流末尾（= 本轮答复之后）。
   幂等：没有就只把容器复位。开轮处也调它一次（兜住异常收尾留下的那一份，绝不带进下一轮）。 */
function agentSteerFlushRound(st) {
  if (!st) return 0;
  const mine = Array.isArray(st._roundSteers) ? st._roundSteers.slice() : [];
  st._roundSteers = [];
  if (!mine.length) return 0;
  const msgs = Array.isArray(st.messages) ? st.messages : (st.messages = []);
  /* 时间序：同一轮里连插两句也不许颠倒（sort 稳定，时刻相同就保持递交顺序） */
  mine.sort((a, b) => (Number(a && a.at) || 0) - (Number(b && b.at) || 0));
  for (const m of mine) {
    if (!m) continue;
    let placed = false;
    try {
      placed = agentSteerIntoMsgSegs(msgs, m);
    } catch (_) {
      placed = false;
    }
    if (!placed) msgs.push(m);
  }
  return mine.length;
}

/* 开轮收口：上一轮遗留的插话一律在这里了结（见 agentRoundSteers）。
   两个开轮点（agentSessionSend / assistSend）都只调这一句，口径不分叉：
     · 先**结算**：还挂着 'sent' 的（异常收尾 / 从存档读回的残留）属于**过去**那一轮，本轮
       没有「下一步」给它生效 —— 不结算的话气泡会一直写着「已插话 · 将在下一步生效」，
       下一轮一开跑看着就像那句话又回来了一次（用户报的「第二轮开头又闪一下」）；
     · 再把轮作用域里还没落进消息流的那几句按原序补到末尾（一个字都不丢），绝不带成新开
       这一轮的「待生效」。
   放在用户消息 push **之前**：补进来的那几句才排在上一轮末尾、本轮提问之前。 */
function agentSteerOpenRound(st) {
  if (!st) return 0;
  try {
    agentSteerSettleRound(st);
  } catch (_) {}
  try {
    return agentSteerFlushRound(st);
  } catch (_) {
    return 0;
  }
}

/* 插话：把这句话塞进正在跑的那一轮。返回 true = 本轮已收到（该清空输入框）。 */
async function agentSteerNow(st, text, opts) {
  const body = String(text || "").trim();
  if (!st || !body) return false;
  /* 这一轮已经跑完 / 桥没有插话能力 → 没有「本轮」可插，按普通一轮发出去（空闲即直接跑） */
  if (!agentSteerCapable() || !sessionIsRunning(st)) {
    await agentSessionSend(body, Object.assign({ sessionId: st.id }, opts || {}));
    return true;
  }
  /* 已经知道这台引擎没有这枚方法（置灰态）：不再白跑一趟 IPC，直接排队并说明一次。
     键照样按得动、话照样送得出去 —— 只是它走的是既有的发送队列。 */
  if (S._steerUnsupported) {
    await agentEnqueueMessage(st, body, { sessionId: st.id, _quiet: true });
    try {
      toast(I18n.t("当前引擎不支持轮内插话，已按排队发送"), "warn");
    } catch (_) {}
    return true;
  }
  /* 这一枪打的是**哪一轮**：开轮时记的秒数起点就是这一轮的身份证（收轮清 0、下一轮换新值）。
     IPC 往返期间那一轮可能已经收尾（甚至连下一轮都开了），回来时必须认这一位，
     否则那句插话会被挂到不属于它的轮次上（用户报的「下一轮开头又闪一下」就是这个残留）。 */
  const roundAt = Number(st._liveThinkAt) || 0;
  let r = null;
  try {
    r = await window.api.dshSteer({
      cancelTag: "agent:" + st.id,
      sessionId: agentLiveRunSid(st),
      text: body,
    });
  } catch (e) {
    r = { ok: false, reason: "error", detail: String((e && e.message) || e) };
  }
  if (r && r.ok) {
    /* 气泡先按「已插话 · 将在下一步生效」落地；运行时真把它塞进收件箱时会吐一帧
       agent/inbox/spliced（网关原样透传成 session-event），届时升级为「已注入」。 */
    const steer = {
      role: "user",
      content: body,
      at: Date.now(),
      _kind: "steer",
      _steerState: "sent",
    };
    if (
      sessionIsRunning(st) &&
      (!roundAt || (Number(st._liveThinkAt) || 0) === roundAt)
    ) {
      /* 本轮还在跑：这句插话**按时间线的一项**插进当前这一轮**它发生的这一刻**
         （见 app-db.js tracePush 的 "steer" 分支与 dshSteerSegEl）—— 之后产生的思考 /
         工具 / 正文都排在它下面，刷新后位置不变（段随本轮快照落盘）。
         绝不攒到轮末再 append 进消息流末尾：那正是用户报的「插话跑到整段会话的后面」。
         轨迹取不到（老路径 / 已被回收）才退回旧口径，一个字都不丢。 */
      let seg = null;
      try {
        if (typeof tracePush === "function")
          seg = tracePush("agent:" + st.id, "steer", body, {});
      } catch (_) {
        seg = null;
      }
      if (!seg) agentRoundSteers(st).push(steer);
    } else {
      /* 这一轮在 IPC 往返期间已经收尾：它已经没有「下一步」可等 —— 按**已了结**的
         历史记录落到消息流末尾（= 那一条答复之后），绝不挂成下一轮开头的「待生效」。 */
      steer._steerState = "in";
      st.messages.push(steer);
    }
    st.updatedAt = Date.now();
    await agentTouchSession();
    if (agentViewIs(st)) renderAgentSession();
    else renderAgentSessionSidebar();
    try {
      toast(I18n.t("已插话 · 将在下一步生效"), "ok");
    } catch (_) {}
    return true;
  }
  /* 送不进去 → 回落发送队列（与 Enter 完全同义：本轮结束后自动发出），一句话都不丢。
     两种失败分开说：
     · 引擎根本没有这枚方法（老网关 / 老运行时）→ 记一次，按钮从此置灰 + tooltip，
       免得用户反复点一个永远无效键；
     · 其它（本轮刚好已经结束 / 那台 runtime 已回收 / 下达超时）→ 什么都不记，
       下一轮照样还能插话。 */
  const gap = agentCapabilityMissing(r);
  if (gap) S._steerUnsupported = true;
  /* _quiet：这里自己给一句更准确的说法，不叠第二条泛化 toast */
  await agentEnqueueMessage(st, body, { sessionId: st.id, _quiet: true });
  try {
    toast(
      I18n.t(
        gap
          ? "当前引擎不支持轮内插话，已按排队发送"
          : "插话没赶上这一轮，已加入发送队列",
      ),
      "warn",
    );
  } catch (_) {}
  paintAgentSendState();
  return true;
}

/* 注入回执：agent/inbox/spliced 的 data.inserted 里能找到这句话 → 标成「已注入」。
   帧本身不带 sessionId（它就在这轮的 reqId 通道上到达，天然归属本轮），
   所以按文本认气泡；认不到时把最早那条待注入的插话记为已注入（best-effort）。 */
function agentMarkSteerInjected(st, data) {
  const msgs = (st && st.messages) || [];
  const texts = [];
  const ins = data && Array.isArray(data.inserted) ? data.inserted : [];
  for (const m of ins) {
    const c = m && m.content;
    if (Array.isArray(c))
      for (const b of c) if (b && typeof b.text === "string") texts.push(b.text.trim());
    else if (typeof c === "string") texts.push(c.trim());
  }
  let hit = null;
  /* 同一份数据的两个落点（见 agentRoundSteers）：本轮攒着的在前、历史里的在后，
     两边都用「从后往前找第一条待注入」的同一口径 —— 不各写一套判据。 */
  const scan = agentRoundSteers(st).slice().reverse().concat(msgs.slice().reverse());
  for (const m of scan) {
    if (!m || m._kind !== "steer" || m._steerState === "in") continue;
    const want = String(m.content || "").trim();
    if (texts.length && texts.indexOf(want) < 0) continue;
    hit = m;
    break;
  }
  if (!hit) {
    for (const m of scan)
      if (m && m._kind === "steer" && m._steerState !== "in") {
        hit = m;
        break;
      }
  }
  if (!hit) return;
  hit._steerState = "in";
  if (agentViewIs(st)) {
    try {
      renderAgentSession();
    } catch (_) {}
  }
}

/* 轮末结算：插话只对「正在跑的这一轮」有意义 —— 本轮一收尾，任何还挂着 'sent' 的插话
   都不可能再「下一步生效」（它要么已被本轮读进收件箱，只是那帧 agent/inbox/spliced
   没到 / 到得比收尾还晚）。不结算的话，输入区上方那条「已插话 · 待本轮下一步生效」
   会一直挂着 —— 用户看到的就是「明明已经插进去了、回答都出来了，怎么还等我下一步」。
   **两处都结**（见 agentRoundSteers）：本轮攒着的那一份 + 历史里从存档带回的残留；
   紧跟它之后由 agentSteerFlushRound 把本轮那一份落进消息流（轮末两件事，缺一不可）。 */
function agentSteerSettleRound(st) {
  if (!st) return 0;
  const buckets = [];
  if (Array.isArray(st._roundSteers)) buckets.push(st._roundSteers);
  if (Array.isArray(st.messages)) buckets.push(st.messages);
  let n = 0;
  for (const arr of buckets) {
    for (const m of arr) {
      if (m && m._kind === "steer" && m._steerState !== "in") {
        m._steerState = "in";
        n++;
      }
    }
  }
  return n;
}

/* ══════════════ 忙时发送的裁决：排队，还是即时插话 ══════════════
   用户口径：会话正在跑的时候按发送，过去是**静默入队**，而想插话必须先把字打进输入框、
   再自己去点那枚 ⚡ 插话键 —— 等于要求用户先知道「有这枚键」。现在改成一次显式选择：
   忙时发送先问一句「排队 or 即时插话」，另给两条免询问的快捷路径：
     · Alt+Enter（回车换行语义下是 Alt+Ctrl+Enter）—— 判位在 renderer/app-boot.js 的
       #agentInput keydown，doSend 带 {steer:true} 进来，跳过卡片直接插话；
     · 正文以 /btw 开头 —— 前缀由本文件的 busySendBtw 认，doSend 剥掉后同样直接插话；
       空闲时它只是一句普通消息（剥前缀在 agentSessionSend 的忙判据之前，见那里）。

   ── 分工（改之前先读）─────────────────────────────────────────────
   · agentBusySendAsk(st, body)  →  **只裁决**，Promise<'queue'|'steer'|null'>
       'queue' = 排队（旧口径，本轮跑完再发）；'steer' = 塞进本轮下一步；
       null = 用户取消（正文一个字都不动，仍在输入框里）。
   · agentBusySendApply(st, body, decision) → 把裁决落成实际发送，**发送链只有这一处**：
       排队交给 agentSessionSend（它忙时内部就是 agentEnqueueMessage），插话交给 agentSteerNow
       （它自己会在「这一轮已经结束 / 引擎不支持」时回落成立即发送或排队，一字不丢）。
   · doSend 的三个入口（Enter / Ctrl+Enter / ↑ 按钮）共用这一对，行为不可能分叉。

   ── 不弹卡的三种情形（一律按旧口径排队，老运行时行为一字不变）──────────
     ① agentSteerCapable() 为假（老主进程 / preload 没有 dshSteer）；
     ② S._steerUnsupported（引擎已明确没有 session/steer，见 agentSteerNow）；
     ③ 设置里记住了「直接排队 / 直接插话」（config.dsh.busySend，缺省 'ask' 才问）。

   ── 卡片纪律 ───────────────────────────────────────────────────
   · persistent 浮层（AGENTS.md）：没有蒙层，点外部 / 点输入框都不关，关闭只走窗内按钮 / Esc；
   · 卡片开着期间这一轮自己跑完了 → **不特殊处理**：点插话时 agentSteerNow 自己会回落成
     「立即发送」（那一句就在它开头），所以按钮下面只用一行灰字把这件事说清楚；
   · 空框 + 待发批注也算「有话要说」（与发送栏同口径）：插话分支必须先 takeForSend 把批注
     拼进正文，否则「空框 + 批注」插话会静默丢字（拼块顺序与 agentSessionSend 一致：批注在前）；
   · 卡片从不碰输入框的 value —— 取消 / 回车之后正文都还在原处。 */

/* 「/btw」= 免询问的插话前缀（用户口径：不想每次都被问一句，就直接说「顺便说一下」）。
   认法：可选前导空白 + 一枚斜杠（/ 或全角 ／，以及中文输入法的行首顿号「、」—— 与
   agentSessionSend 里那道「行首顿号视为斜杠命令前缀」同一口径）+ btw（大小写不敏感），
   要求 btw 后面不是字母数字（`/btwfoo` 不算），随后可带一个分隔符（空白 / 冒号 / 逗号）。
   返回 { hit, body }：hit = 走的是这条快捷路径；body = 剥掉前缀后的正文（没命中就是原文）。 */
const BTW_PREFIX = /^[\s\u3000]*[/、／][\s\u3000]*btw(?![a-z0-9_])/i;
function busySendBtw(text) {
  const raw = String(text || "");
  const m = BTW_PREFIX.exec(raw);
  if (!m) return { hit: false, body: raw };
  const body = raw.slice(m[0].length).replace(/^[\s\u3000:：,，、\-—]+/, "");
  return { hit: true, body };
}

/* 卡片状态（同一刻只有一张）：open 期间 resolve 挂着 agentBusySendAsk 的 Promise */
const busyAsk = { open: false, resolve: null, sel: 1, prevFocus: null, remember: false };

/* 记住的档位（设置 → 智能能力 · 运行中发送行为）：缺省 'ask' = 每次都问 */
function busySendAskMode() {
  try {
    const v = String((S.config && S.config.dsh && S.config.dsh.busySend) || "ask");
    return v === "queue" || v === "steer" ? v : "ask";
  } catch (_) {
    return "ask";
  }
}

/* 这一条会话为什么弹不出卡（返回空串 = 可以问）。三种情形见上面注释。 */
function busySendAskWhyNoCard(st) {
  if (!st) return "no-session";
  if (!agentSteerCapable()) return "no-bridge";
  if (S._steerUnsupported) return "unsupported";
  return "";
}

function busyAskEl() {
  return document.getElementById("agentAskSend");
}

/* 画 / 收卡片：内容全由 JS 现建（文案随语言变，index.html 里只留一只空容器）。 */
function busyAskPaint(body, hasAnno) {
  const el = busyAskEl();
  if (!el) return null;
  el.innerHTML = "";
  const head = document.createElement("div");
  head.className = "aas-head";
  const title = document.createElement("span");
  title.className = "aas-title";
  title.textContent = I18n.t("这一轮还在跑 · 这条消息怎么发？");
  head.appendChild(title);
  const esc = document.createElement("span");
  esc.className = "aas-esc";
  esc.textContent = I18n.t("1 / 2 选择 · Enter 确定 · Esc 取消");
  head.appendChild(esc);
  el.appendChild(head);
  /* 要发的内容预览：让用户在选之前就看清「插进去的 / 排队的」是哪一句话 */
  const prev = document.createElement("div");
  prev.className = "aas-prev";
  prev.textContent =
    String(body || "").trim() ||
    (hasAnno ? I18n.t("输入框为空：这次发的是左侧那几条批注") : "");
  prev.title = prev.textContent;
  el.appendChild(prev);
  const row = document.createElement("div");
  row.className = "aas-row";
  const mk = (val, key, label, tip, cls) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "aas-btn" + (cls ? " " + cls : "");
    b.dataset.pick = val;
    const k = document.createElement("b");
    k.textContent = key;
    const t = document.createElement("span");
    t.textContent = label;
    b.appendChild(k);
    b.appendChild(t);
    b.title = tip;
    b.onclick = () => busyAskPick(val);
    row.appendChild(b);
    return b;
  };
  mk(
    "queue",
    "1",
    I18n.t("加入发送队列"),
    I18n.t("排队：本轮跑完再发，绝不打断当前任务"),
    "aas-queue",
  );
  mk(
    "steer",
    "2",
    I18n.t("⚡ 插话"),
    I18n.t("插话：本轮下一步就听见（不打断当前这一步）"),
    "aas-steer",
  );
  el.appendChild(row);
  const note = document.createElement("div");
  note.className = "aas-note";
  note.textContent = I18n.t(
    "插话 = 这一轮的下一步就带上它；排队 = 本轮结束再发。卡片还开着时本轮若自己跑完了，插话会自动改成直接发出。",
  );
  el.appendChild(note);
  const rem = document.createElement("label");
  rem.className = "aas-remember";
  rem.title = I18n.t("勾上以后运行中发送不再询问，可在 设置 → 智能能力 改回「每次询问」");
  const cb = document.createElement("input");
  cb.type = "checkbox";
  cb.checked = !!busyAsk.remember;
  cb.onchange = () => {
    busyAsk.remember = !!cb.checked;
  };
  const rt = document.createElement("span");
  rt.textContent = I18n.t("记住我的选择，以后不再问");
  rem.appendChild(cb);
  rem.appendChild(rt);
  el.appendChild(rem);
  /* 空框 + 只有批注这一档：预览那一行已经写成「这次发的是左侧那几条批注」
     （见上面的 prev.textContent），用户不会以为漏字了。 */
  el.hidden = false;
  busyAskSelect(busyAsk.sel);
  return el;
}

/* 选中位（1 = 排队 / 2 = 插话）：只切 .on 高亮，Tab 不走浏览器默认焦点移动 ——
   输入区的焦点语义留给输入框自己，键盘选择靠这三颗键（Tab / Shift+Tab）。 */
function busyAskSelect(n) {
  const el = busyAskEl();
  busyAsk.sel = n === 2 ? 2 : 1;
  if (!el) return;
  for (const b of el.querySelectorAll(".aas-btn")) {
    const v = b.dataset.pick === "steer" ? 2 : 1;
    b.classList.toggle("on", v === busyAsk.sel);
  }
}

/* 收卡并交付裁决（resolve 只交一次；焦点还给发话前那个元素，取不到就回输入框） */
function busyAskClose(val) {
  const el = busyAskEl();
  if (el) {
    el.hidden = true;
    el.innerHTML = "";
  }
  const prev = busyAsk.prevFocus;
  busyAsk.prevFocus = null;
  busyAsk.open = false;
  const r = busyAsk.resolve;
  busyAsk.resolve = null;
  const inp = document.getElementById("agentInput");
  const back = prev && prev.focus && document.contains(prev) ? prev : inp;
  if (back && back.focus) {
    try {
      back.focus();
    } catch (_) {}
  }
  if (r) r(val);
}

/* 点 / 按数字键选定了一项：先办「记住我的选择」，再收卡交付 */
function busyAskPick(val) {
  if (!busyAsk.open) return;
  const decision = val === "steer" ? "steer" : "queue";
  if (busyAsk.remember) {
    try {
      if (S.config) {
        if (!S.config.dsh) S.config.dsh = {};
        S.config.dsh.busySend = decision;
        if (typeof settingsSaveNow === "function") settingsSaveNow();
      }
    } catch (_) {}
  }
  busyAskClose(decision);
}

/* 裁决入口：不弹卡的情形直接回 'queue'（旧口径排队），其余弹卡等用户点。 */
function agentBusySendAsk(st, body) {
  const text = String(body || "").trim();
  const hasAnno = annoPendingOf(st);
  /* 空框又没批注：这一发本来就不是「发话」（忙时它是 ■ 终止，由调用方处置） */
  if (!st || (!text && !hasAnno)) return Promise.resolve("queue");
  const mode = busySendAskMode();
  if (mode === "queue") return Promise.resolve("queue");
  if (mode === "steer")
    return Promise.resolve(busySendAskWhyNoCard(st) ? "queue" : "steer");
  if (busySendAskWhyNoCard(st)) return Promise.resolve("queue");
  const el = busyAskEl();
  /* 卡片容器不在（会话视图没建 / 被搬走）：退回旧口径，绝不把消息卡在半路 */
  if (!el) return Promise.resolve("queue");
  /* 同一刻只留一张：上一张按「取消」收（它的调用方本来就等着 null） */
  if (busyAsk.open) busyAskClose(null);
  const active = document.activeElement;
  busyAsk.prevFocus = active && active.focus ? active : null;
  busyAsk.sel = 1;
  const p = new Promise((res) => {
    busyAsk.resolve = res;
  });
  busyAsk.open = true;
  busyAskPaint(text, hasAnno);
  /* 键位：1 / 2 直选、Tab / Shift+Tab 移动选中位、Enter 激活当前项、Esc 取消。
     卡片自己拿焦点（tabindex 在容器上），所以打字不会漏进输入框。 */
  el.onkeydown = (ev) => {
    if (!busyAsk.open) return;
    const k = ev.key;
    if (k === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      busyAskClose(null);
      return;
    }
    if (k === "Tab") {
      ev.preventDefault();
      ev.stopPropagation();
      busyAskSelect(busyAsk.sel === 1 ? 2 : 1);
      return;
    }
    if (k === "Enter") {
      ev.preventDefault();
      ev.stopPropagation();
      busyAskPick(busyAsk.sel === 2 ? "steer" : "queue");
      return;
    }
    if (k === "1" || k === "2") {
      ev.preventDefault();
      ev.stopPropagation();
      busyAskPick(k === "1" ? "queue" : "steer");
    }
  };
  /* 容器要能接键盘：index.html 里那只 div 没有 tabindex，这里补上再聚焦 */
  el.setAttribute("tabindex", "-1");
  try {
    el.focus();
  } catch (_) {}
  return p;
}

/* 插话要发出去的正文 = 待发批注 + 用户原话（顺序与 agentSessionSend 一致：批注在前）。
   取件即 purge（批注发出去就不再占版面）；没批注就是原文，一字不改。 */
function agentSteerBodyWithAnno(st, body) {
  let t = String(body || "").trim();
  let anno = "";
  try {
    if (window.SessionAnnotate && typeof SessionAnnotate.takeForSend === "function")
      anno = String(SessionAnnotate.takeForSend(st) || "").trim();
  } catch (_) {}
  if (!anno) return t;
  return t ? anno + "\n\n" + t : anno;
}

/* 把裁决落成实际发送（发送链只有这一处，三个入口共用）：
     · 'steer' → agentSteerNow（它自己会回落：本轮已结束 = 立即发送、引擎不支持 = 排队）；
     · 'queue' → agentSessionSend（忙时它内部就是 agentEnqueueMessage，批注在入队那一刻拼）；
     · null    → 取消：什么都不发，正文留在输入框（本函数从不碰输入框）。 */
async function agentBusySendApply(st, body, decision, opts) {
  if (!st || !decision) return false;
  const raw = String(body || "");
  if (decision === "steer") {
    const t = agentSteerBodyWithAnno(st, raw);
    if (!t) return false;
    await agentSteerNow(st, t);
    return true;
  }
  await agentSessionSend(raw, Object.assign({}, opts, { sessionId: st.id }));
  return true;
}

/* 暂停：中止当前请求但保留 live 会话（≠ ■ 终止：终止会关掉那一轮，暂停留得住上下文）。
   成功下发后 UI 立刻进暂停态；本轮真正以 done{paused:true} 收尾时按现状定稿、绝不排水。 */
async function agentPauseNow(st) {
  if (!st || !st.id) return;
  if (!sessionIsRunning(st)) {
    try {
      toast(I18n.t("这一轮已经结束了"), "warn");
    } catch (_) {}
    return;
  }
  if (!agentPauseCapable()) {
    try {
      toast(I18n.t("当前版本不支持暂停，可用 ■ 终止这一轮"), "warn");
    } catch (_) {}
    return;
  }
  /* 置灰态（已知引擎没有 session/pause）：不再白跑 IPC，只把话说清楚。 */
  if (S._pauseUnsupported) {
    try {
      toast(I18n.t("当前引擎不支持暂停（可用 ■ 终止这一轮）"), "warn");
    } catch (_) {}
    return;
  }
  let r = null;
  try {
    r = await window.api.dshPause({
      cancelTag: "agent:" + st.id,
      sessionId: agentLiveRunSid(st),
    });
  } catch (e) {
    r = { ok: false, reason: "error", detail: String((e && e.message) || e) };
  }
  if (r && (r.ok || r.pending)) {
    /* ok = 运行时明确接住了；pending = 主进程那一跳没赶上回音（main-dsh 的 pause
       超时口径 {ok:false,reason:'timeout',pending:true}），暂停很可能已经落地。
       两种都先进「正在暂停」：真正定稿由那一轮的 done{paused:true} 判 ——
       它要是自己跑完了，收尾处会把 paused 撤回 false，不会留下假的暂停。 */
    st._pausePending = true;
    st.paused = true;
    /* 再按一次 ⏸ = 用户又要停：上一句「发新话即撤销暂停」的作废位就地失效，
       这一轮的收尾照常把暂停态写回来（见 finally 的 pauseVacated）。 */
    st._pauseVacated = false;
    if (agentViewIs(st)) {
      paintAgentSendState();
      renderAgentPausedBar(st);
    }
    updateRunQueuePanel();
    try {
      toast(
        I18n.t(
          r.ok
            ? "已暂停 · 点「继续」从中断处接着跑"
            : "正在暂停 · 本轮会停在当前这一步",
        ),
        "ok",
      );
    } catch (_) {}
    return;
  }
  /* 只有「引擎没有 session/pause 这枚方法」才值得从此置灰；
     本轮恰好已经结束 / runtime 已回收，都只是暂时的。 */
  const gap = agentCapabilityMissing(r);
  if (gap) S._pauseUnsupported = true;
  try {
    toast(
      I18n.t(
        gap
          ? "当前引擎不支持暂停（可用 ■ 终止这一轮）"
          : "暂停没有下发成功，可用 ■ 终止这一轮",
      ),
      "warn",
    );
  } catch (_) {}
}

/* 继续：清暂停态，用「断点续跑」同一通道（runParams.resumeSession）点名被暂停那条
   dsh 会话，让模型从中断处往下写，不从零重建上下文。 */
async function agentResumePaused(st) {
  if (!st || !st.id) return;
  if (sessionIsRunning(st)) return; /* 已经又跑起来了，别自己挤自己 */
  const sid = agentLiveRunSid(st);
  st.paused = false;
  st._pausePending = false;
  await agentTouchSession();
  if (agentViewIs(st)) {
    paintAgentSendState();
    renderAgentPausedBar(st);
  }
  updateRunQueuePanel();
  /* 拿不到 sid（重启过 / 运行时已回收）→ 不退化成整段历史重发：
     下面这句本身就带着「从中断处接下去」的口径，会话历史照旧随普通一轮发出。 */
  await agentSessionSend(dshPausedResumeDirective(), {
    sessionId: st.id,
    resumeSession: sid || undefined,
    _pausedResume: true,
  });
}

/* 429 / 主动终止等中断后点击「继续」：复用断点续跑通道，带上中断前 dsh sessionId 与配置指纹，
   若会话不可恢复或配置已变化，自动退回带完整过程摘要的兜底上下文继续。 */
async function agentResumeInterrupted(st) {
  if (!st || !st.id) return;
  if (typeof sessionIsRunning === "function" && sessionIsRunning(st)) return;
  const info = st.interruptedRun && typeof st.interruptedRun === "object" ? st.interruptedRun : null;
  const sid = String((info && info.sid) || agentLiveRunSid(st) || "").trim();
  const sig = String((info && info.sig) || "").trim();
  st.interruptedRun = null;
  await agentTouchSession(st);
  if (agentViewIs(st)) renderAgentPausedBar(st);
  await agentSessionSend(
    typeof dshInterruptedResumeDirective === "function"
      ? dshInterruptedResumeDirective(info)
      : I18n.t("【继续】请从刚才中断的地方继续把任务做完。"),
    {
      sessionId: st.id,
      resumeSession: sid || undefined,
      resumeSessionSig: sig || undefined,
      _interruptedResume: true,
    },
  );
}

/* 用户用行动撤销暂停（本次需求 · 暂停后直接发新话、暂停提示不消失）：
   暂停只是停在这里等我，用户在输入区按下发送就是他的回答 —— 不管那一轮还在收尾
   （这句话先进发送队列）还是已经停稳（直接开新一轮），暂停态都必须当场作废：
     · paused / _pausePending 清掉 → 输入区上方那条暂停提示立刻下线；
     · _pauseVacated 记一位 → 那一轮真以 done{paused:true} 收尾时不再把暂停态写回来
       （否则收尾那一步会把提示重新画上，队列还被 holdQueue 永久压住，消息一条都发不出去）。
   与「▶ 继续」的区别：继续是接着跑原来那件事（resumeSession，不新发话）；
   这里是用户换了话头，走普通一轮 + 发送队列，绝不混用续跑通道。 */
async function agentVacatePauseForSend(st) {
  if (!st || !st.id) return false;
  if (!st.paused && !st._pausePending) return false;
  /* 只有这一轮还在收尾才需要按住收尾判定；已经停稳的直接开新一轮即可 */
  st._pauseVacated = !!st.running;
  st.paused = false;
  st._pausePending = false;
  /* 提示条的显隐只认 paused（见 renderAgentPausedBar）：清完立刻重画一次，
     否则要等下一次整表重建才看得见变化。 */
  try {
    if (agentViewIs(st)) {
      paintAgentSendState();
      renderAgentQueueBar(st);
    } else {
      renderAgentSessionSidebar();
    }
    updateRunQueuePanel();
  } catch (_) {}
  return true;
}

/* 输入区上方的「已暂停」条（与发送队列条同风格）：说清楚停在哪、队列还剩几条、怎么接。
   第二个参数是容器（助手栏复用同一份渲染：传 #assistPaused；省略 = 会话视图那条）。
   换容器只是换了 id，判定 / 文案 / 按钮与原生一字不差。 */
function renderAgentPausedBar(st, root) {
  const el = root || document.getElementById("agentPaused");
  if (!el) return;
  /* 原生这一块重绘 = 数据变了，顺手把助手栏那份摘要行也刷掉（同一份数据） */
  if (!root) assistAfterSessionRender(st);
  const on = !!(st && st.paused);
  const intr =
    !on &&
    st &&
    !(typeof sessionIsRunning === "function" && sessionIsRunning(st)) &&
    st.interruptedRun &&
    typeof st.interruptedRun === "object"
      ? st.interruptedRun
      : null;
  if (!on && !intr) {
    el.hidden = true;
    el.innerHTML = "";
    return;
  }
  el.hidden = false;
  el.innerHTML = "";
  const head = document.createElement("div");
  head.className = "apz-head";
  const label = document.createElement("span");
  label.className = "apz-label";
  if (on) {
    const n = st._pausePending
      ? I18n.t("正在暂停 · 本轮会停在当前这一步")
      : I18n.t("已暂停 · 上下文与已写出的内容都保留");
    const more = Array.isArray(st.outbox) && st.outbox.length
      ? I18n.t(" · 发送队列还有 ") + st.outbox.length + I18n.t(" 条（暂停期间不自动发送）")
      : "";
    label.textContent = n + more;
    head.appendChild(label);
    const go = document.createElement("button");
    go.type = "button";
    go.className = "apz-go mini";
    go.textContent = "▶ " + I18n.t("继续");
    go.title = I18n.t("从中断处接着跑（沿用这条会话的上下文，不重发任务）");
    go.onclick = () => {
      go.disabled = true;
      agentResumePaused(st);
    };
    head.appendChild(go);
  } else {
    label.textContent =
      intr.outcome === "error"
        ? I18n.t("上一轮因异常中断 · 已保留思考与上下文")
        : I18n.t("上一轮已中断 · 已保留思考与上下文");
    head.appendChild(label);
    const go = document.createElement("button");
    go.type = "button";
    go.className = "apz-go mini";
    go.textContent = "▶ " + I18n.t("继续");
    go.title = I18n.t("从中断处接着跑（沿用这条会话的上下文，不重发任务）");
    go.onclick = () => {
      go.disabled = true;
      agentResumeInterrupted(st);
    };
    head.appendChild(go);
    const dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.className = "apz-dismiss mini";
    dismiss.textContent = "✕";
    dismiss.title = I18n.t("忽略");
    dismiss.onclick = () => {
      st.interruptedRun = null;
      if (typeof agentFlushSessionSaveQuiet === "function") agentFlushSessionSaveQuiet();
      renderAgentPausedBar(st, root);
    };
    head.appendChild(dismiss);
  }
  el.appendChild(head);
}

/* 队首出队发送：本轮彻底结束后调用（会话空闲才发，避免自己挤自己）。
   队列里可能混着 /new、/plan 这类不启动运行的命令 —— 它们同步处理完就继续放行下一条。
   _draining 闩锁：收尾处与 await 返回后可能同时想排水，必须串行，否则两条消息并发抢同一会话。
   暂停中一律不排水：用户按停就是「停在这里」，排水会把暂停变成继续。 */
async function agentDrainQueue(st) {
  try {
    if (!st || !Array.isArray(st.outbox) || !st.outbox.length) return;
    if (st._draining || sessionIsRunning(st) || st.paused) return;
    st._draining = true;
    try {
      while (st.outbox.length && !sessionIsRunning(st)) {
        /* 队列属于它自己那条会话：会话没了（被删 / 归档后清空）就整条作废，不再外漏 */
        if (!agentSessionById(st.id)) {
          st.outbox = [];
          break;
        }
        const item = st.outbox.shift();
        await agentTouchSession(st);
        if (agentViewIs(st)) renderAgentQueueBar(st);
        /* 出队发送：队列少一条、这条会话即将接下一轮运行 → 左下角同步一次 */
        updateRunQueuePanel();
        if (!item || !item.text) continue;
        /* 计划执行残留的排队条目：发出前必须仍然有效 —— 游标还在、runId 对上、
           归属仍是这条会话（planOwnedHere / planCursorOwned）。
           已终止 / 清除 / 另起一轮的旧任务一律丢弃，绝不当作普通消息自动发出。 */
        if (item._planExec) {
          let keep = false;
          try {
            keep =
              !!(st && st._planExec && st.plan) &&
              String((st._planExec && st._planExec.runId) || "") ===
                String(item.planRunId || "") &&
              typeof planOwnedHere === "function" &&
              planOwnedHere(st) &&
              typeof planCursorOwned === "function" &&
              planCursorOwned(st);
          } catch (_) {}
          if (!keep) continue; /* 丢弃：这项计划已经不存在 / 不归本会话 */
        }
        /* sessionId 固定为这条队列所属的会话：排水期间用户切了会话，
           排队消息（含计划续跑的那一轮）也不会漏进别的会话。
           计划执行消息原样恢复入队时的 opts（_planExec / planRunId / sessionId）。 */
        await agentSessionSend(
          item.text,
          item._planExec
            ? {
                _planExec: true,
                planRunId: item.planRunId,
                sessionId: item.sessionId || st.id,
              }
            : {
                sessionId: st.id,
                /* 小窗那一轮的模式跟着队列条目走（共识 q3：只作用于它发出的那一轮） */
                grillOverride:
                  typeof item.grillOverride === "boolean" ? item.grillOverride : undefined,
                hotfixOverride:
                  typeof item.hotfixOverride === "boolean" ? item.hotfixOverride : undefined,
              },
        );
      }
    } finally {
      st._draining = false;
    }
  } catch (_) {}
}

/* 输入区上方的队列条：N 条待发送 + 逐条删除 + 清空 */
/* 还没生效的插话（本次需求 · 上游的 pending-steering 区）：
   只认**这一轮**攒下的那几条（见 agentRoundSteers）—— 已递交给正在跑的这一轮、还在等它
   走到下一步边界；它们与「排队待发」是两件事，故在输入区上方分成两栏显示。
   为什么不再回扫 st.messages：历史里的 'sent' 属于**过去**的轮次，本轮没有「下一步」可以
   给它生效；回扫正是用户报的「下一轮一开跑，上一轮那句插话又闪一下」的来源
   （轮末结算与时序赛跑留下一条 'sent'，下一轮 running=true 一成立就被捡起来）。
   现在插话运行期只活在轮作用域里，轮末由 agentSteerSettleRound + agentSteerFlushRound
   一起收口 —— 结构上就不存在「上一轮的残留」。 */
function agentPendingSteers(st) {
  const out = [];
  /* 没有在跑的轮次 = 没有「下一步」可等（正常路径轮末已经收口，这里兜住中断 / 重连）。 */
  if (!(typeof sessionIsRunning === "function" && sessionIsRunning(st))) return out;
  for (const m of agentRoundSteers(st)) {
    if (!m || m._kind !== "steer") continue;
    if (m._steerState === "in") continue;
    const txt = String(m.content || "").trim();
    if (txt) out.push(m);
  }
  return out.slice(-3);
}

function renderAgentQueueBar(st, root, passedPausedRoot) {
  const el = root || document.getElementById("agentQueue");
  if (!el) return;
  if (!root) assistAfterSessionRender(st);
  /* 「已暂停」条要报队列还剩几条：队列一有增减就跟着刷一次（同一处真源，不分叉）。
     助手栏复用同一份渲染时，暂停条与队列条各自的容器由调用方一起给（pausedRoot）。 */
  try {
    renderAgentPausedBar(st, passedPausedRoot);
  } catch (_) {}
  const list = (st && Array.isArray(st.outbox) ? st.outbox : []).filter(Boolean);
  const steers = agentPendingSteers(st);
  if (!list.length && !steers.length) {
    el.hidden = true;
    el.innerHTML = "";
    return;
  }
  el.hidden = false;
  el.innerHTML = "";
  /* 插话在前（它马上就生效），排队在后（要等本轮结束）：上游 QueueDock 的两段读法 */
  if (steers.length) {
    const sec = document.createElement("div");
    sec.className = "aq-sec aq-sec-steer";
    const head = document.createElement("div");
    head.className = "aq-head";
    const label = document.createElement("span");
    label.className = "aq-label";
    label.textContent =
      I18n.t("已插话 · 待本轮下一步生效") + " · " + steers.length + I18n.t(" 条");
    head.appendChild(label);
    sec.appendChild(head);
    for (const m of steers) {
      const row = document.createElement("div");
      row.className = "aq-item aq-item-steer";
      const tag = document.createElement("b");
      tag.textContent = "⚡";
      const txt = document.createElement("span");
      txt.className = "aq-text";
      txt.textContent = String(m.content || "");
      txt.title = String(m.content || "");
      row.appendChild(tag);
      row.appendChild(txt);
      sec.appendChild(row);
    }
    el.appendChild(sec);
  }
  if (list.length) {
    const sec = document.createElement("div");
    sec.className = "aq-sec aq-sec-queue";
    const head = document.createElement("div");
    head.className = "aq-head";
    const label = document.createElement("span");
    label.className = "aq-label";
    label.textContent =
      I18n.t("发送队列") + " · " + list.length + I18n.t(" 条（当前任务结束后依次发送）");
    head.appendChild(label);
    const clear = document.createElement("button");
    clear.type = "button";
    clear.className = "aq-clear mini";
    clear.textContent = I18n.t("清空");
    clear.onclick = () => agentClearQueue(st);
    head.appendChild(clear);
    sec.appendChild(head);
    const rows = document.createElement("div");
    rows.className = "aq-list";
    list.forEach((it, i) => {
      const row = document.createElement("div");
      row.className = "aq-item";
      const idx = document.createElement("b");
      idx.textContent = String(i + 1);
      const txt = document.createElement("span");
      txt.className = "aq-text";
      txt.textContent = it.text;
      txt.title = it.text;
      const del = document.createElement("button");
      del.type = "button";
      del.className = "aq-del";
      del.textContent = "✕";
      del.title = I18n.t("移出队列");
      del.onclick = () => agentRemoveQueued(st, it.id);
      row.appendChild(idx);
      row.appendChild(txt);
      row.appendChild(del);
      rows.appendChild(row);
    });
    sec.appendChild(rows);
    el.appendChild(sec);
  }
}

/* ── 「上下文已用 X / Y tok」圆环：整只移除（本次需求）────────────────────────
 * 原落点：输入卡片下方 .agent-composer 里一枚圆环 + 百分比 + 「上下文已用 0 / 1.0M tok」
 * 文字（#agentCtxMeter / #agentCtx），data 取 st.metrics 的 inputTokens+outputTokens 与
 * contextWindow，点一下开 usage 分布面板。
 * 移除理由（用户口径）：它和会话末尾的 Token 报告是同一份 token 数据的另一种说法，
 * 重复；用量一律以报告为准。相关一并撤掉的东西：
 *   · app-boot.js 里 #agentCtx 的点击委托（圆环没了就没有可点的宿主元素）；
 *   · dsh.css 里 .agent-ctx-meter / .acm-ring / .acm-track / .acm-fill / .acm-pct / .acm-text；
 *   · i18n 词条「上下文已用 」。
 * 报告侧一字未动：Token 报告仍然是 tok-badge（app-agent.js 的 renderAgentMetrics /
 * tokBadgeTouch + 本文件的 renderSessionFooterStat），逐轮与逐模型明细全在里面。
 * 别再把它加回来：token 的真源是网关 stats（见 gateway.mjs 的 accountUsage）。 */

/* ============ 新一轮（本次需求）：清掉上一轮已了结的计划与任务清单 ============
 * 用户口径：会话里开启新一轮对话或任务时，自动清掉下方上一轮的「已完成」计划与步骤，
 * 免得被当成本轮要做的事。落地成三条规矩：
 *   ① 时机 = 用户发出的消息**真正开跑**的那一瞬（agentSessionSend 里过了「会话忙」闸、
 *      消息已入消息流之后）；上一轮还在跑时新消息先进发送队列（agentEnqueueMessage），
 *      等它排水开跑时才清 —— 与「开启新一轮」的实际时机完全对齐。
 *   ② 判据 = 两块卡**各自判、各自清**：该卡里没有待执行 / 执行中项（只剩 done / skipped /
 *      failed / unknown）就整份清掉并落盘（刷新 / 切会话 / 重启都不复活）；还有没跑完的
 *      项就整份保留（「▶ 继续执行」入口不丢），并在计划面板头部标一行「上一轮遗留」。
 *      failed / unknown 属于上一轮的账，一并清掉（用户口径：不想被当成本轮待办）。
 *   ③ 豁免 = 不属于「用户开的新一轮」的轮次一律不清：计划执行器的自动续跑轮（_planExec）、
 *      清单同步轮（_todoSync）、计划漏弹纠错轮（_planFix）、暂停恢复轮（resumeSession）；
 *      另外计划正在跑（st._planExec 在）或会话处于暂停态时也跳过（别把在跑的进度与「继续」
 *      入口弄丢），等跑完之后的下一轮再按规矩清。
 * 不做的事：只动两块面板的数据 / 显示与顶部轮次标签；消息历史、轨迹归档、Token 报告、
 * 运行队列、手动「清除」按钮一律不碰。清理**不打** _planDrops（作废计数）—— 那不是用户
 * 终止 / 清除的动作，不能牵连后续新计划与续跑入口的点亮。 */

/* 计划清单是否「全部了结」：没有可用步骤或没有待执行 / 执行中项 → true */
function agentRoundPlanSettled(plan) {
  if (!plan || !Array.isArray(plan.steps)) return true;
  return !plan.steps.some(
    (s) => s && (s.status === "pending" || s.status === "active"),
  );
}
/* 任务清单是否「全部了结」：没有条目或没有待办 / 进行中项 → true */
function agentRoundTodosSettled(todos) {
  if (!Array.isArray(todos)) return true;
  return !todos.some((t) => t && (t.status === "pending" || t.status === "active"));
}
/* 清理一份已了结的计划：数据层真删 + 面板收起（与手动「清除」同效果，但不打作废计数）。
   返回 true = 这份计划是被这次清理拿掉的。 */
function agentRoundClearPlan(st) {
  if (!st || !st.plan) return false;
  if (!agentRoundPlanSettled(st.plan)) return false;
  st.plan = null;
  try {
    delete st._planExec;
  } catch (_) {}
  st._planDelivered = false;
  st.planCollapsed = false;
  st._planOpen = null;
  try {
    if (typeof renderAgentPlanPanel === "function") renderAgentPlanPanel(st);
  } catch (_) {}
  return true;
}
/* 清理一份已了结的任务清单：条目清空 + 记账进 todoHidden（模型下一轮若又写回同一批
   内容也不会让它复活，与逐条删除同口径）。返回 true = 这次真清掉了东西。 */
function agentRoundClearTodos(st) {
  if (!st) return false;
  const list = Array.isArray(st.todos) ? st.todos : [];
  if (!list.length || !agentRoundTodosSettled(list)) return false;
  st.todoHidden = st.todoHidden || [];
  for (const t of list) {
    const c = String((t && t.content) || "");
    if (c && st.todoHidden.indexOf(c) < 0) st.todoHidden.push(c);
  }
  st.todos = [];
  try {
    if (typeof renderAgentTodoPanel === "function") renderAgentTodoPanel(st);
  } catch (_) {}
  return true;
}
/* ── 会话时间区间（本次需求 · 用户口径）：会话区左上角**不再报轮数** ──
 * 只报**整个会话**的时间区间：第一条消息 → 最后一条消息（跨轮累计）。
 * 区间一律从消息历史现推（重启后自然复原，没有第二个计数器、也没有持久键要搬）；
 * 轮号仍只在轨迹 / 改动两栏按「第 N 轮」分组（那里的号取自 agentRoundOfRun，一行未动）。 */
function agentRoundHm(d) {
  const p = (n) => (n < 10 ? "0" + n : String(n));
  return p(d.getHours()) + ":" + p(d.getMinutes());
}
function agentRoundTime(atMs) {
  return agentRoundHm(new Date(Number(atMs) || Date.now()));
}
/* 时刻文案：同一天 → 「HH:MM」；跨天 → 各带「MM-DD 」前缀（跨零点的会话能一眼看出跨天）。
   日期格式只写这一处，标签与 tooltip 两边共用。 */
function agentRoundTimeOf(atMs, withDay) {
  const d = new Date(Number(atMs) || Date.now());
  if (!withDay) return agentRoundHm(d);
  const p = (n) => (n < 10 ? "0" + n : String(n));
  return p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + agentRoundHm(d);
}
/* 整个会话的时间区间 = 历史里**第一条带时刻的消息** → **最后一条带时刻的消息**
   （用户 / 助手消息都算，这就是「第一次消息开始到最后一条」）。一条带时刻的都没有
   （空会话 / 老存档没写 at）→ { from: 0, to: 0 }，调用方整行不占位、也绝不编一个时刻。 */
function agentRoundRange(st) {
  const msgs = (st && Array.isArray(st.messages) && st.messages) || [];
  let from = 0;
  let to = 0;
  for (const m of msgs) {
    const at = Number(m && (m.at || m.createdAt || m.ts)) || 0;
    if (!(at > 0)) continue;
    if (!from || at < from) from = at;
    if (at > to) to = at;
  }
  return { from, to };
}
/* 区间文案：「09:07 – 10:32」；只有一条消息（起 = 止）→ 只报一个时刻，
   不写「09:07 – 09:07」那种同刻区间。没有任何带时刻的消息 → ""（不占位）。 */
function agentRoundSpanText(st) {
  const r = agentRoundRange(st);
  if (!(r.from > 0)) return "";
  const withDay = new Date(r.from).toDateString() !== new Date(r.to).toDateString();
  const a = agentRoundTimeOf(r.from, withDay);
  if (!(r.to > r.from)) return a;
  return a + " – " + agentRoundTimeOf(r.to, withDay);
}
/* 标签文案 = 区间本身（只有时间，没有轮号）；没有任何带时刻的消息 → ""（整行不占位） */
function agentRoundLabel(st) {
  return agentRoundSpanText(st);
}
/* 把时间区间落到会话区左上角（#agentRound：<b>起点</b><i>– 终点</i>）：
   还没有任何带时刻的消息（空会话 / 从未开跑过一轮）→ 整行 hidden 不占位。 */
function agentRoundLabelApply(st, root) {
  let el = null;
  try {
    el = root || document.getElementById("agentRound");
  } catch (_) {}
  if (!el) return;
  const r = agentRoundRange(st);
  if (!(r.from > 0)) {
    el.hidden = true;
    return;
  }
  const withDay = new Date(r.from).toDateString() !== new Date(r.to).toDateString();
  const b = el.querySelector("b");
  const i = el.querySelector("i");
  if (b) b.textContent = agentRoundTimeOf(r.from, withDay);
  if (i) i.textContent = r.to > r.from ? "– " + agentRoundTimeOf(r.to, withDay) : "";
  const span = agentRoundSpanText(st);
  el.title = span ? I18n.t("本会话时间区间：{range}", { range: span }) : "";
  el.hidden = false;
}
/* 新一轮开跑时的统一入口：清掉两块卡里**已了结**的那一份。
 * 返回 { cleared, plan, todos }：cleared = 这次真的清了东西（调用方据此决定要不要落盘）。
 * 轮号不在这里维护（见上面：一律由 agentRoundOfRun 从消息历史推），标签在清理落地后
 * 就地刷新一次。 */
function agentRoundMarkNew(st) {
  const out = { cleared: false, plan: false, todos: false };
  if (!st) return out;
  /* 计划正在跑 / 会话暂停：不属于「跑完一轮再开新一轮」的现场 → 跳过（不清、标签不刷新） */
  if (st._planExec || st.paused) return out;
  out.plan = agentRoundClearPlan(st);
  out.todos = agentRoundClearTodos(st);
  out.cleared = !!(out.plan || out.todos);
  /* 标签无论清没清到东西都要刷一次：轮号是「用户第几次发送」，这一轮刚发的消息
     已经入历史 → 标签自然走到「第 N 轮 · 本轮时刻」。只在 cleared 时刷的话，
     第 2 轮没东西可清就会一直停在「第 1 轮」—— 那正是要修的误会本身。 */
  agentRoundLabelApply(st);
  return out;
}

/* 解析 todo_write 的入参（可能是对象，也可能是 JSON 字符串） */
function agentTodoArgs(args) {
  if (!args) return null;
  if (typeof args === "object") return args;
  const s = String(args).trim();
  if (!s || s.charAt(0) !== "{") return null;
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}
function agentTodoStatus(s) {
  const v = String(s || "").toLowerCase();
  if (v === "completed" || v === "done" || v === "success") return "done";
  if (v === "in_progress" || v === "active" || v === "doing") return "active";
  if (v === "failed" || v === "error") return "failed";
  if (v === "unknown") return "unknown";
  return "pending";
}
/* 收到一次 todo_write → 覆盖会话清单；手动删除过的条目不再复活 */
function agentTodoText(x) {
  return String(
    (x && (x.content || x.title || x.text || x.name || x.label)) || "",
  ).trim();
}
/* 「清单未收口」自动补轮的记账（见 app-longrun.js 的 todosUnknownSet / TODO_SYNC_MAX）：
   _todoSyncUnknownSet = 上一轮补轮时那批未确认条目的内容；_todoSyncTries = 同一批补了几轮。
   模型这一轮又写了 todo_write 就把这份记账**整个清掉** —— 它已经回应过那批问号了：
     · 写清状态的条目不再是 unknown，问号自然消失；
     · 顺手把清单换了一批新条目（新条目本来没执行过，出问号是正常的）→ 旧记账必须作废，
       否则新条目的问号会被误判成「模型没回应」，自动续跑当场停住（旧记账的误伤）。
   清记账不影响配额：新一批问号从 0 开始重新计数，与「同一批最多补 TODO_SYNC_MAX 轮」同口径。 */
function agentTodoSyncAck(st) {
  if (!st) return;
  st._todoSyncPending = false;
  st._todoSyncTries = 0;
  delete st._todoSyncUnknownSet;
}
function agentApplyTodoWrite(st, args) {
  const p = agentTodoArgs(args);
  const list = p && Array.isArray(p.todos) ? p.todos : null;
  if (!list) return false;
  agentTodoSyncAck(st);
  const hidden = new Set((st.todoHidden || []).map(String));
  st.todos = list
    .filter((x) => agentTodoText(x))
    .map((x) => {
      const content = agentTodoText(x);
      return { content, status: agentTodoStatus(x.status), at: Date.now() };
    })
    .filter((x) => !hidden.has(x.content));
  st.todosAt = Date.now();
  agentTouchSession().catch(() => {});
  if (agentViewIs(st)) renderAgentTodoPanel(st);
  return true;
}
/* 一轮结束给「没跑完」的条目定性：
   出错 / 被终止 → 正在做的记红叉；其余会话已结束但结果不确定 → 问号。
   done / failed / unknown 是终态，只有 agent 再次 todo_write 才会改写。 */
function agentFinalizeTodos(st, outcome) {
  const list = st && Array.isArray(st.todos) ? st.todos : null;
  if (!list || !list.length) return;
  const bad = outcome === "error" || outcome === "cancelled";
  let changed = false;
  for (const t of list) {
    if (t.status !== "active" && t.status !== "pending") continue;
    if (bad && t.status === "active") t.status = "failed";
    else t.status = "unknown";
    changed = true;
  }
  if (!changed) return;
  agentTouchSession().catch(() => {});
  if (agentViewIs(st)) renderAgentTodoPanel(st);
}
async function agentTodoRemove(st, content) {
  if (!st || !Array.isArray(st.todos)) return;
  st.todos = st.todos.filter((t) => t.content !== content);
  st.todoHidden = st.todoHidden || [];
  if (!st.todoHidden.includes(content)) st.todoHidden.push(content);
  await agentTouchSession();
  renderAgentTodoPanel(st);
}
async function agentTodoClear(st) {
  if (!st) return;
  for (const t of st.todos || []) {
    st.todoHidden = st.todoHidden || [];
    if (!st.todoHidden.includes(t.content)) st.todoHidden.push(t.content);
  }
  st.todos = [];
  await agentTouchSession();
  renderAgentTodoPanel(st);
}
const TODO_ICON = { done: "✓", active: "◐", pending: "○", failed: "✕", unknown: "?" };
const TODO_LABEL = {
  done: "已完成",
  active: "进行中",
  pending: "待办",
  failed: "失败",
  unknown: "未确认",
};
/* 状态标记（本次需求 · 对齐上游 conversation 的 Todo dock「idle / ongoing / done markers」）：
   上游（dsh-client-ui-primitives 0.2.0-rc.2 的 StateDot）清单行用 appearance="dot" ——
   待处理空心圆、进行中旋转 loader（唯一非圆点的一档）、已完成实心圆点；
   带勾的 IconCheck 只出现在 appearance="step"（计划步骤）那一档。
   本仓的 failed / unknown 两态保留自己的语义色，形状沿用同一套。
   标记本身是纯 CSS 形状（.at-dot），文字标签只在 title 里给读屏与 hover。 */
const TODO_MARK_CLASS = {
  done: "done",
  active: "active",
  pending: "pending",
  failed: "failed",
  unknown: "unknown",
};
/* 会话底部的任务清单卡：可折叠、可逐条删除、可清除 */
function renderAgentTodoPanel(st, root) {
  const el = root || document.getElementById("agentTodo");
  if (!el) return;
  if (!root) assistAfterSessionRender(st);
  const list = (st && Array.isArray(st.todos) ? st.todos : []) || [];
  if (!list.length) {
    el.hidden = true;
    el.innerHTML = "";
    return;
  }
  const done = list.filter((t) => t.status === "done").length;
  const failed = list.filter((t) => t.status === "failed").length;
  el.hidden = false;
  el.innerHTML = "";
  el.classList.toggle("collapsed", !!st.todosCollapsed);
  const head = document.createElement("div");
  head.className = "at-head";
  const fold = document.createElement("button");
  fold.type = "button";
  fold.className = "at-fold";
  fold.textContent = st.todosCollapsed ? "▸" : "▾";
  fold.title = I18n.t("展开 / 收起任务清单");
  fold.onclick = () => {
    st.todosCollapsed = !st.todosCollapsed;
    agentFlushSessionSaveQuiet();
    renderAgentTodoPanel(st);
  };
  head.appendChild(fold);
  const title = document.createElement("b");
  title.className = "at-title";
  title.textContent = I18n.t("任务清单");
  head.appendChild(title);
  const count = document.createElement("span");
  count.className = "at-count" + (failed ? " has-fail" : "");
  count.textContent =
    done + " / " + list.length + (failed ? " · " + failed + I18n.t(" 失败") : "");
  count.title = I18n.t("完成 / 总数");
  head.appendChild(count);
  const bar = document.createElement("i");
  bar.className = "at-bar";
  const fill = document.createElement("u");
  fill.style.width = list.length ? Math.round((done / list.length) * 100) + "%" : "0%";
  bar.appendChild(fill);
  head.appendChild(bar);
  const clear = document.createElement("button");
  clear.type = "button";
  clear.className = "at-clear mini";
  clear.textContent = I18n.t("清除");
  clear.title = I18n.t("关闭并清除本清单（手动删除的条目不会再出现）");
  clear.onclick = () => agentTodoClear(st);
  head.appendChild(clear);
  el.appendChild(head);
  if (st.todosCollapsed) return;
  const ul = document.createElement("div");
  ul.className = "at-list";
  for (const t of list) {
    const row = document.createElement("div");
    row.className = "at-item st-" + (t.status || "pending");
    const ic = document.createElement("span");
    /* 形状由 CSS 画（见 dsh.css 的 .at-icon.at-dot）；这一格只留无障碍文本。
       **不叠 .at-icon** —— 那个类的 font-size:12px 与标记的 font-size:0 同特异度、
       又写在文件后面，会把字形重新放出来（绿点里再叠一枚 ✓，勾还不居中），
       看着就像标记左侧多出一个绿色块。 */
    ic.className = "at-dot m-" + (TODO_MARK_CLASS[t.status] || "pending");
    ic.textContent = TODO_ICON[t.status] || TODO_ICON.pending;
    ic.setAttribute("aria-label", I18n.t(TODO_LABEL[t.status] || TODO_LABEL.pending));
    ic.title = I18n.t(TODO_LABEL[t.status] || TODO_LABEL.pending);
    const txt = document.createElement("span");
    txt.className = "at-text";
    txt.textContent = t.content;
    txt.title = t.content;
    const del = document.createElement("button");
    del.type = "button";
    del.className = "at-del";
    del.textContent = "✕";
    del.title = I18n.t("从清单移除");
    del.onclick = () => agentTodoRemove(st, t.content);
    row.appendChild(ic);
    row.appendChild(txt);
    row.appendChild(del);
    ul.appendChild(row);
  }
  el.appendChild(ul);
}

/* 开发任务书每轮随系统提示注入，但里面那句「本次开发需求」是第一轮写死的：
   追问轮原样注入，系统提示就还在喊「本轮要做的是首轮那件事」——
   真机现场（开发 · 工作流更新检查与等待Bug修复）：用户把音色那条要求发了两遍，
   两轮都被答成上一轮的工作流需求（拷问问的也是旧需求）。所以追问轮把首轮那段
   降级成「历史背景」，另在任务书末尾写死「本轮要求 = 用户最新这条消息」。
   只换标记、不解析需求正文（正文可能跨行，后面还跟着边界段落）。 */
const DEV_REQ_PREFIXES = [
  "本次开发需求：",
  "This round's requirements: ",
  "This build's requirement: ",
];
function devContractForRound(contract, reqText) {
  const src = String(contract || "");
  const req = String(reqText || "").trim();
  if (!src || !req) return src;
  let out = src;
  for (const p of DEV_REQ_PREFIXES) {
    const i = out.indexOf(p);
    if (i < 0) continue;
    out =
      out.slice(0, i) +
      I18n.t("首轮开发需求（历史背景，可能已完成；不要重做）：") +
      out.slice(i + p.length);
    break;
  }
  return (
    out +
    "\n\n" +
    I18n.t(
      "【本轮要求（以用户最新这条消息为准；上面「首轮开发需求」只是历史背景，不要重做）】",
    ) +
    "\n" +
    req
  );
}

/* 「开发 / 细化」绑定会话的判据 —— 只服务「编码准则常驻段」（devnode.coding_guideline）
   这一个闸，不做别的判断。依据是会话契约的抬头：【开发任务书】由 app.js 的
   devNodeContractText 唯一产出（细化会话走同一个 builder，再在后面拼细化任务书，所以两者
   都带这个抬头），而问询 / 函数开发 / 工具开发 / 画布构建 / 长任务建图的任务书抬头各不相同，
   不会被误判成开发会话。抬头在创建会话时按当时 UI 语言写入，故与 devContractHydrateSession
   同口径：当前语言与中文原文两种都认。 */
function isDevBriefContract(text) {
  const c = String(text || "");
  if (!c) return false;
  const headers = [I18n.t("【开发任务书】"), "【开发任务书】"];
  for (const h of headers) if (h && c.indexOf(h) >= 0) return true;
  return false;
}

/* ── AI 活动登记 · 会话族（一轮 = 一条活动）──────────────────────────────────
 * 面板真源 = window.MTNodeAiActivity（renderer/app-ai-activity.js），契约见
 * docs/ai-activity.md §4（一条活动 / 一条步骤）与 §5.1 / §5.4（会话族、修复族）。
 * 本族只把既有事件点搬进那张表，**不新建任何在途表、不改运行队列的读数**
 * （collectRunQueueAll 一条都没动，所以队列条数 / 完成音 / 托盘计数都不受影响）：
 *   · 轮次开始 / 结束 → 本文件两个 dshRunTask 调用点（会话 agentSessionSend、
 *     助手 assistSend）里各调一次 agentAiSessionBegin / agentAiSessionEnd；
 *   · 逐帧步骤（思考 / 正文 / 工具）→ renderer/app-session-bridge.js 的 onRunEvent 收口
 *     调 agentAiSessionStep。两处**同一把键**（sess:<会话id>，与运行队列的会话键同一个），
 *     且分工不重叠（那边只写 step，这里只写生命周期），所以同一件事不会记两遍。
 * 修复族（自动修复 / 插件安装修复会话）不另开通道：同一个 begin，source 标 repair。
 *
 * **应用界面持有的会话不登记**（2026-11-22 用户纠正 + docs §5.5 / §8）：应用窗口
 * （renderer/app-apphost-bridge.js 的 agentSend）与画布应用节点（renderer/app-appnode.js）
 * 都会 watchHost 把这条会话的帧转给**应用自己的界面**，那条「AI 工作中」由
 * renderer/app-ai-work-app-ui.js 画 —— 主窗口再登记一次就是同一次 AI 两个窗口各亮一次。
 * 判据用既有的 window.MTNodeSession.isHostWatching(sid)，不新增状态。
 */
const AI_STEP_GAP_MS = 2000; /* 思考 / 正文是逐 token 的增量帧：一个阶段内最多 2 秒一条步骤 */
const aiStepAt = new Map(); /* "sess:<id>|<phase>" → 上一次记步骤的时刻（合并增量帧用） */

function aiActKernel() {
  try {
    return typeof window !== "undefined" && window.MTNodeAiActivity ? window.MTNodeAiActivity : null;
  } catch (_) {
    return null;
  }
}
/** 这条会话是不是正被**应用界面**观察（独立应用窗口 / 画布应用节点都会 watchHost）：
 *  是 = 它的 AI 过程显示在那只应用界面上，主窗口的活动表不再登记它。 */
function aiSessHostOwned(st) {
  try {
    const sid = String((st && st.id) || "").trim();
    const S = typeof window !== "undefined" ? window.MTNodeSession : null;
    return !!(sid && S && typeof S.isHostWatching === "function" && S.isHostWatching(sid));
  } catch (_) {
    return false;
  }
}
function aiSessKeyOf(st) {
  const sid = String((st && st.id) || "").trim();
  return sid ? "sess:" + sid : "";
}
/** 新一轮 / 收尾时把这条会话的阶段合并计时清掉（否则上一轮的时刻会把新一轮的
 *  第一条思考 / 正文顶掉 —— 两轮之间可能只隔几十毫秒）。 */
function aiSessStepDrop(key) {
  const pre = key + "|";
  aiStepAt.forEach((v, k) => {
    if (k.indexOf(pre) === 0) aiStepAt.delete(k);
  });
}

/* 修复族的标题抬头（中文原文 + 当前语言译文都认）：与 app-repair.js 建会话时写的那两个
   标题（「自动修复 · X」/「插件安装修复 · X」）同源，不另立第二套命名。 */
const AI_REPAIR_TITLE_HEADS = ["自动修复", "插件安装修复", "插件修复"];
function aiTitleHasRepairHead(title) {
  const s = String(title || "");
  for (const p of AI_REPAIR_TITLE_HEADS) {
    if (s.indexOf(p) === 0) return true;
    const tr = I18n.t(p);
    if (tr && s.indexOf(tr) === 0) return true;
  }
  return false;
}
/** 这一轮是不是「自动修复」会话：app-repair.js 显式打的标记优先（st.aiSource），
 *  没有标记时按它既有口径兜底（titleLocked + 修复抬头）。 */
function aiSessIsRepair(st) {
  if (!st) return false;
  if (String(st.aiSource || "") === "repair") return true;
  return !!st.titleLocked && aiTitleHasRepairHead(st.title);
}
/** 活动标题：普通会话 = 会话标题；修复会话 = 「自动修复 · <插件名>」。
 *  （修复会话的标题本来就是这么写的，只有没带抬头时才补一次，绝不重复拼。） */
function aiSessTitleOf(st) {
  const raw = String((st && st.title) || "").trim() || I18n.t("会话");
  if (!aiSessIsRepair(st) || aiTitleHasRepairHead(raw)) return raw;
  return I18n.t("自动修复") + " · " + raw;
}
/** 副行归属：这一轮改的是哪张画布（有绑定时才写；应用窗口经 agentSend 发起的会话
 *  也会绑画布，跳过去前先让人知道是哪张图）。 */
function aiSessCanvasNameOf(st) {
  try {
    const id = String((st && st.canvasWfId) || "");
    if (!id) return "";
    if (S && S.wf && String(S.wf.id) === id) return String(S.wf.name || "");
    const wf = S && S.wfBag ? S.wfBag[id] : null;
    return wf ? String(wf.name || "") : "";
  } catch (_) {
    return "";
  }
}
/** 终止：转调**既有**中断入口（与界面上的会话 ■、会话桥 sessionStop 同一个
 *  stopSessionRuns），这里一行中断逻辑都不写。 */
function aiSessStopOf(st) {
  return function () {
    try {
      const sid = String((st && st.id) || "");
      const cur = (sid && typeof agentSessionById === "function" ? agentSessionById(sid) : null) || st;
      if (cur && typeof stopSessionRuns === "function") stopSessionRuns(cur, true);
    } catch (_) {}
  };
}

/** 轮次开始：登记（或复用）这条会话的活动。标题 / 跳转 / 终止都按会话自己的来。
 *  被应用界面观察的会话**不登记**（它的过程显示在那只应用窗口 / 应用节点的底栏上，见文件头）。 */
function agentAiSessionBegin(st, opts) {
  const K = aiActKernel();
  const key = aiSessKeyOf(st);
  if (!K || !key || typeof K.begin !== "function") return null;
  aiSessStepDrop(key);
  if (aiSessHostOwned(st)) return null;
  const o = opts && typeof opts === "object" ? opts : {};
  const title = aiSessTitleOf(st);
  try {
    return K.begin({
      key: key,
      source: aiSessIsRepair(st) ? "repair" : "session",
      kind: "agent-session",
      title: title,
      subtitle: aiSessCanvasNameOf(st),
      model: String(o.model || (st && st.model) || ""),
      provider: String(o.provider || (st && st.provider) || ""),
      /* 「跳过去」= 既有的会话跳转分支（jumpRunQueueItem 的 session：切会话视图 +
         S.agentActiveId + 重绘），应用窗口发起的会话同样定位得到。 */
      jump: { type: "session", id: String((st && st.id) || ""), wfId: "", label: title },
      stop: typeof stopSessionRuns === "function" ? aiSessStopOf(st) : null,
    });
  } catch (_) {
    return null;
  }
}

/** 逐帧步骤：思考 / 正文 / 工具（由 renderer/app-session-bridge.js 的 onRunEvent 喂）。
 *  其余帧不进步骤表 —— 中途 error 只由 end() 落一条终态步骤（契约 §4.3：终态 phase
 *  必须与 status 一致）；工具耗时拿不到就不填（dur: 0，不估）。 */
function agentAiSessionStep(st, type, data) {
  const K = aiActKernel();
  const key = aiSessKeyOf(st);
  if (!K || !key || typeof K.find !== "function" || typeof K.step !== "function") return null;
  const a = K.find(key);
  if (!a || a.status !== "running") return null; /* 没登记 / 已收尾：这一帧不记 */
  const d = data && typeof data === "object" ? data : {};
  const ty = String(type || "");
  const at = Number(d.at) > 0 ? Number(d.at) : Date.now();
  let s = null;
  if (ty === "reasoning") s = { phase: "thinking", text: "", tool: "" };
  else if (ty === "text") s = { phase: "writing", text: "", tool: "" };
  else if (ty === "tool" && d.name)
    s = { phase: "tool", tool: String(d.name || ""), text: aiToolStepTextOf(d) };
  if (!s) return null;
  if (s.phase === "thinking" || s.phase === "writing") {
    const tk = key + "|" + s.phase;
    if (at - (aiStepAt.get(tk) || 0) < AI_STEP_GAP_MS) return null;
    aiStepAt.set(tk, at);
  }
  try {
    return K.step(key, { at: at, phase: s.phase, text: s.text, tool: s.tool, dur: 0, err: "" });
  } catch (_) {
    return null;
  }
}

/** 工具步骤的一句话：参数的紧凑首行（正文本身不进面板，这里只让人认出这一步在干什么）。 */
function aiToolStepTextOf(d) {
  const raw = String((d && d.args) || "")
    .replace(/\s+/g, " ")
    .trim();
  return raw.length > 120 ? raw.slice(0, 120) + "…" : raw;
}

/** 收轮：ok / cancelled / error 三个出口同源（各自 finally 里一次定稿）。
 *  没登记过的会话（应用界面持有的那条）直接跳过 —— 不制造「end 找不到活动」的告警。 */
function agentAiSessionEnd(st, outcome, errText) {
  const K = aiActKernel();
  const key = aiSessKeyOf(st);
  if (!K || !key || typeof K.end !== "function") return null;
  aiSessStepDrop(key);
  if (typeof K.find === "function" && !K.find(key)) return null;
  const out = String(outcome || "ok");
  const status = out === "cancelled" ? "cancelled" : out === "error" ? "error" : "ok";
  try {
    return K.end(key, {
      status: status,
      error: status === "error" ? String(errText || "") : "",
    });
  } catch (_) {
    return null;
  }
}

async function agentSessionSend(text, opts) {
  opts = opts || {};
  /* 「/btw」免询问前缀在这里剥掉（与 doSend 里那条快捷路径同源，见 busySendBtw）。
     位置有讲究：**必须早于**下面的「会话正忙」判据与斜杠命令解析 ——
       · 忙：剥完的前缀不会再被当成技能名丢进 resolveSkillSlash（那会报「未知命令」）；
       · 空闲：剩下的话就是普通一轮消息（doSend 空闲分支把原文交到这里，剥前缀在这里发生）；
       · 剥完一个字都不剩（"/btw" 后面空着）→ 交给下面的老规矩：有批注发批注，没有就不发。 */
  const btwHit = busySendBtw(text);
  if (btwHit.hit) text = btwHit.body;
  /* 计划执行器的单轮任务消息：不注入「任务流程」指令、不入「最近一次要求」 */
  const planExecMsg = !!opts._planExec;
  /* 漏弹自愈轮（app-plan.js planFixDirective）：它自己绝不再触发自愈，防连环重发 */
  const planFixMsg = !!opts._planFix;
  /* 清单同步轮（app-longrun.js 的 todoSyncDirective）：它只让模型把 todo_write 写对，
     所以这一轮同样不注入「任务流程」指令（否则模型会以为该重新交一份计划块）。 */
  const todoSyncMsg = !!opts._todoSync;
  /* 归属会话：opts.sessionId 有值时严格按 id 取 owner。
     取不到 → 直接结束本轮并提示，**绝不回退到当前活动会话**
     （用户切会话后计划续跑挤进别的会话，就是「计划串台」的直接原因）。
     这样一来 runKey:"agent:"+st.id、发送队列、工作区、服务商 / 模型全部落在 owner 上。 */
  let st;
  if (String(opts.sessionId || "").trim()) {
    st = agentSessionById(opts.sessionId);
    if (!st) {
      try {
        toast(I18n.t("所属会话已不存在，计划已停止"), "warn");
      } catch (_) {}
      return null;
    }
  } else {
    st = agentSessionState();
  }
  /* 懒加载：这一轮的上下文就是 st.messages —— 正文还在盘上时先读回来再开轮
     （离屏 / 重启后接着跑的会话，第 2 处读正文的入口；另两处是渲染与全局搜索）。
     读回来是原地合并，st 引用不变；读不到（坏档 / 手删）按空会话继续开轮。 */
  if (st && !st._lcLoaded && !st._lcMissing) await agentEnsureSessionBody(st);
  /* ── 助手会话（st.assist）在会话视图里继续聊（本轮需求 · 拷问共识 q8 / q10）──
     身份与工具档只有一份真源 = 助手栏那条链（assistSend）：这里把指针绑到这条会话，
     然后整句交给它跑。绝不另造一份系统提示，否则两侧人设会分叉。
     **这是助手会话唯一的发送入口**（本轮需求 · 单一根源）：助手栏的发送也走这里
     （见 assistPanelSend），所以两条视图的「忙 / 排队 / 开跑」判定只有一份代码 ——
     跑着就进同一条发送队列（与其它会话完全一致），空闲才真正开轮。 */
  if (st && st.assist) {
    const at = String(text || "").trim();
    if (sessionIsRunning(st)) {
      /* 空输入框 + 有待发批注也算「有话说」（用户口径 · 本次需求）：照样进队列，
         批注正文由 agentEnqueueMessage 在入队这一刻拼进去。 */
      if (at || annoPendingOf(st))
        await agentEnqueueMessage(st, at, Object.assign({}, opts, { sessionId: st.id }));
      return null;
    }
    /* 在这条助手会话里直接发话 = 明确恢复它（它可能已被「清空 / 新建一条」结束过）：
       清掉结束位再绑，消息才会落回这条，而不是被 assistEnsureSessionForSend 另建一条。 */
    if (st.assistEnded) {
      st.assistEnded = false;
      if (typeof agentMarkSessionDirty === "function") agentMarkSessionDirty(st.id);
    }
    assistBindSession(st);
    persistAssistUi();
    const out = await assistSend(text, opts);
    try {
      renderAgentSession();
    } catch (_) {}
    renderAgentSessionSidebar();
    return out;
  }
  /* 开轮前把排队的会话改动落盘（与「切会话 / 关窗 / 跑画布」同口径）：本轮的新消息
     之前那几笔改动先落定，重启后若崩在轮中也不会只落半截。 */
  await agentFlushSessionSave();
  /* 用户亲口发的一轮 = 新任务：把上一条任务留下的「自动续跑」记账清干净 ——
     清单同步的按批配额（_todoSyncTries / _todoSyncUnknownSet）与跨批总闸（_todoSyncRounds）
     都只在一次任务内有效，跨任务累计会把新任务的第一次同步轮直接掐掉
     （用户会看到「已补 N 轮」而这一轮其实一轮都没补过）。
     判据与 app-longrun.js 同源：自动续跑轮带 _autoContinue（含 _todoSync），其余都是用户轮。 */
  if (!opts._autoContinue) {
    st._todoSyncTries = 0;
    st._todoSyncRounds = 0;
    st._todoSyncPending = false;
    delete st._todoSyncUnknownSet;
  }
  /* 暂停后点「继续」= 断点续跑轮：opts.resumeSession 点名被暂停那条 dsh 会话。
     与 dshRunTask 内部的重发续跑同口径 —— 那份 session 里上下文 / 人设 / 工具状态都在，
     本轮只发「从中断处接着写」这一句，绝不把整段历史再抄一遍（抄一遍等于让模型从头重写）。 */
  const resumeRound = !!String(opts.resumeSession || "").trim();
  /* 开发 / 细化绑定会话：任务书整份在会话契约 _devContract（发送时注入系统提示），
     首条 _src:"dev-node" 消息只有用户关键输入（本次开发需求 / 细化范围）；
     这里只读它作为最新用户消息，不再追加第二条 */
  const devContractMsg = !!opts._devContract;
  let t = String(text || "").trim();
  if (devContractMsg && !t) {
    /* 「按契约跑这条会话里的那条关键输入」（agentContractRound 空文本起轮）：只有
       这种情况才回落首条 _src:"dev-node" 消息。**非空文本 = 用户追问，必须原样发出去** ——
       改动前这里无条件用首条 kick 覆盖 t，追问轮实际发给模型的永远是第一轮的开发需求，
       用户补充的说明与拷问轮里手打的追问都发不出去（「回答未进上下文」的另一条路径）。 */
    const first = (st.messages || []).find(
      (m) => m && m.role === "user" && m._src === "dev-node" && String(m.content || "").trim(),
    );
    if (!first) return;
    t = String(first.content || "").trim();
  } else if (!t) {
    /* 输入框留空照样开轮的唯一例外：输入区上方已经有写好的批注（用户口径 · 本次需求）。
       正文由下面那段 takeForSend 拼出来；一条批注都没有就照旧什么都不发。 */
    if (!annoPendingOf(st)) return;
  }
  /* 用户亲口发的一轮 = 用行动撤销上一轮的暂停（见 agentVacatePauseForSend）：
     暂停后直接在输入区发新话，输入区上方那条暂停提示必须当场下线，消息照常往下走
     （忙就排队、空闲就开新一轮）。自动续跑 / 计划执行 / 清单同步 / 漏弹自愈 /
     续跑通道都不是用户发话，一律不在此列 —— 它们本来也不会在暂停期间开跑。 */
  if (
    !opts._autoContinue &&
    !opts._planExec &&
    !opts._planFix &&
    !opts._todoSync &&
    !opts.resumeSession &&
    (st.paused || st._pausePending)
  ) {
    try {
      await agentVacatePauseForSend(st);
    } catch (_) {}
  }
  /* 会话正忙：新消息进「发送队列」，不打断当前任务（旧行为是直接丢弃 / 取消本轮）。
     队列在当前这一轮结束后按序自动发送；用户可随时删除单条或清空。 */
  if (sessionIsRunning(st)) {
    await agentEnqueueMessage(st, t, opts);
    return;
  }
  /* 中文输入法行首顿号视为斜杠命令前缀 */
  if (t.charAt(0) === "\u3001") t = "/" + t.slice(1);
  /* 本轮要不要带画布工具：本次需求起**自动判定**（输入区那枚「与画布无关」chip 已移除），
     判据 = agentCanvasTurnRelated（这轮用户消息 + 最近几轮用户消息），拿不准按「有关」。
     · 开发 / 细化绑定会话（st.noCanvasRead）与契约会话自带一套无画布人设，它们走
       canvasPersona 的 "noRead" 分支，与这一档互不干扰；
     · st.canvasFree 这一位只留给**特殊入口的显式声明**（如插件修复会话 app-repair.js
       建会话时置 true，它就是与画布无关）；用户侧已经没有任何按钮能置它了。
       判据与下发点同源：人设档位 canvasPersona、下发网关的 noCanvas 标记、技能索引
       档位三处都读这一个值。 */
  /* 最近几轮用户原话：画布相关性（turnCanvasFree）与工具族按需注册（roundHistory）共用
     同一份，判据只在这里算一次 —— 接续轮（「继续」「改一下」）不该因为这一轮没复述关键词
     就丢掉画布 / 浏览器 / 音视频工具。 */
  const turnUserHistory = agentSessionUserHistory(st, null);
  const imSlimTurn = !!(st.imAgent || opts.imSlim);
  const imCanvasHit = (() => {
    if (!imSlimTurn) return true;
    const re = /画布|节点|连线|端口|端子|工作流|流程图|canvas|\bnodes?\b|workflow|@[^\s@]/i;
    if (re.test(t)) return true;
    return turnUserHistory.slice(-2).some((h) => re.test(String(h || "")));
  })();
  const turnCanvasFree =
    !!st.canvasFree ||
    (imSlimTurn && !imCanvasHit) ||
    (!devContractMsg &&
      !st.noCanvasRead &&
      !agentCanvasTurnRelated(t, turnUserHistory));
  let skillWrap = null;
  /* 斜杠命令(参考 dsh commands 注册表:UI 侧直接处理,不发给模型)
     菜单仅展示 compact/plan 与技能；其余命令仍可手敲 */
  if (t.startsWith("/")) {
    const sp = t.split(/\s+/);
    const cmd = sp[0];
    const arg = sp.slice(1).join(" ").trim();
    if (cmd === "/new") {
      newAgentSession();
      await agentFlushSessionSaveQuiet();
      renderAgentSession();
      toast(I18n.t("已新建会话"), "ok");
    } else if (cmd === "/compact") {
      await agentCompact();
    } else if (cmd === "/plan") {
      await setPlanMode(st, !st.planNext);
    } else if (cmd === "/rename") {
      if (!arg) {
        toast(I18n.t("用法:/rename 新标题"), "warn");
        return;
      }
      st.title = arg.slice(0, 40);
      /* 与侧栏改名同一位锁：/rename 也是用户亲口命名，自动命名此后一律让位 */
      st.titleLocked = true;
      st.titleAuto = false;
      /* 标题映射:会话名称 → 关联智能任务 / 开发节点标题 */
      if (S.wf) {
        const devTitle = st.title.replace(/^(开发|Dev)\s*·\s*/i, "").trim();
        for (const n of S.wf.nodes) {
          if (n.kind === "agent_task" && n.agentSessionId === st.id)
            n.title = st.title;
          else if (
            n.kind === "super" &&
            n.dev &&
            n.agentSessionId === st.id &&
            devTitle
          )
            n.title = devTitle;
        }
        scheduleSave(true);
        renderCanvas();
      }
      await agentPersistSessionTitle(st);
      await agentFlushSessionSaveQuiet();
      renderAgentSession();
      renderAgentSessionSidebar();
      toast(I18n.t("会话已重命名:") + st.title, "ok");
    } else if (cmd === "/export") {
      const txt = (st.messages || [])
        .map((m) => (m.role === "user" ? I18n.t("【用户】") : I18n.t("【助手】")) + (m.content || ""))
        .join("\n\n");
      const r = await window.api.saveTextFile({
        name: (st.title || I18n.t("会话")) + ".txt",
        content: txt,
      });
      if (!r || r.ok === false)
        toast(I18n.t("导出失败:") + ((r && r.error) || I18n.t("未知错误")), "err");
    } else if (cmd === "/permissions") {
      const cur = (S.config.dsh && S.config.dsh.permissionPreset) || "mtnode-unattended";
      toast(
        I18n.t("当前权限预设:") +
          cur +
          I18n.t("。可选:mtnode-unattended(无人值守:工作区读写,沙箱拒绝时询问) / workspace-write(读写·逐项审批) / read-only(只读·逐项审批) / danger-full-access(完全放行,不询问)。在 设置 → 智能能力 中切换。"),
        "ok",
      );
    } else if (cmd === "/help") {
      toast(
        I18n.t("输入 / 或 、 呼出技能；会话内还可 /compact 压缩上文、/plan 规划模式。"),
        "ok",
      );
    } else {
      const skillWrapHit = await resolveSkillSlash(t);
      if (skillWrapHit) {
        skillWrap = skillWrapHit;
      } else {
        toast(I18n.t("未知命令:") + cmd + I18n.t("。输入 / 或 、 呼出技能列表"), "warn");
        return;
      }
    }
    if (!skillWrap) return;
  }
  const sup = dshSupported();
  if (!sup.ok) {
    toast(sup.reason, "warn");
    return;
  }
  /* 用户亲口发的一轮 = 新任务：先把上一份计划的执行游标摘掉（计划数据仍留在面板上，
     要接着跑必须由用户点「▶ 继续执行」）。并行任务在跑时 st.running 为 false，
     所以这里也兜住它：并行结果回来后发现游标没了，只了结状态、不再续跑。 */
  if (!opts._planExec) {
    try {
      delete st._planExec;
    } catch (_) {}
    /* 排队中还没弹出来的计划确认框：用户已经改口了 → 直接作废，不再弹给他 */
    try {
      if (typeof planStalePendingOffers === "function")
        planStalePendingOffers(st, "userRound");
    } catch (_) {}
  }
  /* 这一轮的附件（PDF / Word / 文本 / 表格）：输入区上方附件条里「已就绪」的那几条
     （renderer/app-attach.js 取走即清空）。这里就取走 —— 早于它的每条返回（排队 / 斜杠命令 /
     不支持）都还没真正开轮，附件条原样留在输入区，用户不必重选。续跑轮不再重复带
     （那份会话里附件已经在上下文里，与图像同一条口径）。 */
  const roundFiles = resumeRound || !window.Attach ? [] : window.Attach.take();
  /* 局部批注（renderer/app-annotate.js）：输入区上方那几枚胶囊背后的批注，只在**发送这一瞬**
     拼进这条消息 —— 不往输入框正文里插任何字（用户口径：批注只作为胶囊存在）。
     拼在用户原话的**前面**（第四轮）：先「批注 #n / > 原文 / 批注：」，再用户这一轮的话；
     取走即 purgeAnno —— 发出去的批注不再留在左侧边栏占版面。 */
  try {
    if (window.SessionAnnotate && typeof SessionAnnotate.takeForSend === "function") {
      const annoText = SessionAnnotate.takeForSend(st);
      if (annoText) t = t ? annoText + "\n\n" + t : annoText;
    }
  } catch (_) {}
  /* 空手进来的（输入框空、只有批注）：拼完仍是空串 = 那几条批注在这之间被删掉了，
     这一轮没内容可发 → 收手（别推一条空消息进会话，也别白开一轮）。 */
  if (!t) return;
  /* 开轮先把插话收口（见 agentSteerOpenRound）：结算上一轮遗留的 'sent' + 把轮作用域里
     没落进消息流的那几句按原序补上。放在用户消息 push **之前**，补进来的那几句才排在
     上一轮末尾、本轮提问之前 —— 本轮首帧不可能出现任何「待本轮下一步生效」的旧插话。 */
  agentSteerOpenRound(st);
  /* 合并模式不追加消息：任务书消息（_src:"dev-node"）已在会话里，直接发它 */
  if (!devContractMsg) {
    const um = { role: "user", content: t, at: Date.now() };
    if (roundFiles.length) um.files = roundFiles.slice();
    if (planExecMsg) um._src = "plan-exec";
    else if (opts._planFix) um._src = "plan-fix";
    st.messages.push(um);
    /* 这一句话里带着的局部批注（renderer/app-annotate.js 的正文块）→ 标「已用过」：
       左侧卡片上那枚标签从此写「已用过」，用户知道这条意见已经随这一轮发出去过。 */
    try {
      if (window.SessionAnnotate) window.SessionAnnotate.markSent(st, t);
    } catch (_) {}
    if (st.messages.filter((m) => m.role === "user").length === 1) {
      /* 回落命名（首条消息前 20 字 / 非中文 8 词）同样不得覆盖用户亲口改的名 */
      if (!st.titleLocked) {
        st.title = autoSessionTitleOf(t) || t.slice(0, 20) + (t.length > 20 ? "…" : "");
        /* 回落的这个名字也要直写会话文件本体（不只进索引）：快捷会话建会话时会先落一次
           盘（文件里写着占位「新会话」），此后日常落盘只走追加段、基线顶层字段不动 ——
           只写索引的话，重启读回正文时盘上那份占位名就把名字盖回去了（用户报的
           「快捷会话建的新会话标题回滚成新会话」）。 */
        try {
          Promise.resolve(agentPersistSessionTitle(st)).catch(() => {});
        } catch (_) {}
      }
    }
  } else {
    /* 开发 / 细化绑定会话：合并模式，不追加消息，只按主题改名。 */
    /* 绑定会话的首轮也先按关键输入自己改一次名：这一轮的首条消息是整份开发任务书，
       引擎那条 LLM 主题有 maxInputBytes 闸（见 retitleBoundSessionByTopic 注释），
       等它不如先把「模块名」换成用户真正要的东西。之后每轮由引擎主题接管
       （applyAutoSessionTitle 已改成每轮落地，它会置 titleAuto，这里自然让位）。
       有前缀（细化 / 问询）只换前缀后面那段，没前缀（开发会话就是模块名）整条换成主题；
       用户手改过（titleLocked）或引擎已定名（titleAuto）的会话不碰。 */
    retitleBoundSessionByTopic(st);
  }
  /* 标题不再有「一次性武装」闸位（用户口径 · 本次需求）：引擎每轮都会给一个新主题，
     由 applyAutoSessionTitle 直接落地 —— 唯一还挡着的是用户亲口改过名（titleLocked）。
     这里不用按轮重置任何标记，也就不再有「round-1 迟到的 title 被丢掉」这类时序问题。 */
  st.updatedAt = Date.now();
  /* 开轮不再裁消息（本次需求 · 用户口径「保留全部」）：这里历史上先是
     `length > 100 → splice` 的一刀切，后改成「按轮保留」的裁剪函数 —— 两版都会把最老
     那一轮的助手消息整条切掉，连带它上面的每步 token 一起消失。
     现在整道去掉（见本文件「会话消息不做条数裁剪」的口径说明），一条都不裁。 */
  /* 新的一轮开始：显示窗口回到默认最近 200 条，更早的可从最前端重新「显示更早内容」 */
  st._visItems = undefined;
  /* 运行中指示（dshLiveThinkSync）的秒数起点：一**轮**一个，跨相位不重置
     （口径见本文件「运行中指示」那一段）。收轮在 finally 里清掉。 */
  st._liveThinkAt = Date.now();
  st.running = true;
  /* 轮中增量落盘（共识 q12/q16）：这一轮还在跑时每 2 秒把已到达的思考 / 正文 / 工具
     写一次盘（见 agentLivePartialMsg），崩溃 / 刷窗只丢当前那一段。收轮时在 finally 里收。 */
  agentLiveWatchBegin(st);
  /* 新一轮开跑 = 上一轮的暂停态作废（不管是点「继续」起的这一轮，还是用户直接发新话）。
     _liveSid 每轮重新捕获：插话 / 暂停都按它点名网关在途表里的那一轮。 */
  const prevInterrupted =
    st.interruptedRun && typeof st.interruptedRun === "object" ? st.interruptedRun : null;
  st.interruptedRun = null;
  st.paused = false;
  st._pausePending = false;
  st._pauseVacated = false;
  st._roundPaused = false;
  st._liveSid = "";
  st._liveSig = "";
  st._pending = "";
  st._liveTools = [];
  /* 联网搜索的服务端工具扩展块（本轮）：与 _liveTools 同一节奏开轮清空，收尾时整份进
     助手消息的 msg.webTools（原始块原样落盘，含 deepseek_read_url 的 signature —— 下一轮
     要原样回传给上游，否则那次抓取的正文会被静默丢掉，见 docs/deepseek-web-tools-probe.md）。*/
  st._webTools = [];
  /* 新一轮：live 段的 DOM 缓存作废（本轮 items 数组是新的，对账本来就认不过去，
     这里主动放开是免得把上一轮那棵 DOM 树一直挂在会话对象上）。 */
  st._liveBox = null;
  /* 会话开始：开发节点「绑定会话运行中」即时反映到左下角运行队列 */
  updateRunQueuePanel();
  /* 新一轮（本次需求）：到这里这一轮是真开跑了（上面的「会话忙」闸已经放行、
     消息已入消息流），先把上一轮**已了结**的「计划」与「任务清单」整份清掉、
     再把顶部轮次标签刷到本轮（轮号由 agentRoundOfRun 从消息历史推，与本轮轨迹同源）
     —— 上一轮还有没跑完的项则整份保留（面板头部会标「上一轮遗留」）。
     计划执行轮 / 清单同步轮 / 漏弹纠错轮 / 恢复轮都不算用户开的新一轮，一律不清；
     计划正在跑或会话暂停时 agentRoundMarkNew 自己也会跳过。 */
  try {
    if (
      !planExecMsg &&
      !planFixMsg &&
      !todoSyncMsg &&
      !resumeRound &&
      !opts._autoContinue
    ) {
      if (typeof agentRoundMarkNew === "function") {
        const rr = agentRoundMarkNew(st);
        if (rr && rr.cleared) st._planDrops = 0;
      }
    }
  } catch (_) {}
  /* 任务清单：上一轮已了结的那一份由上面的新一轮清理拿掉；还有没跑完的（或本会话
     从未开跑过一轮）则原样留着，由下一次 todo_write 覆盖，或用户在面板上手动清除 */
  if (!Array.isArray(st.todos)) st.todos = [];
  st.metrics = null;
  st._usageLive = null;
  st._planDelivered = false;
  st._roundOutcome = "ok";
  /* 计划漏弹自愈的现场：
     · 用户亲口发起的轮次 → 配额清零（一个用户轮最多自愈 PLAN_FIX_MAX_ROUNDS 次）；
     · 自愈轮自己 → 只继承计数，绝不重置（否则永远有额度，会来回拉扯）；
     · 每一轮开跑前都把「待纠错」位清掉，避免上一轮的残留把这一轮也拖去重发。 */
  if (!planFixMsg) st._planFixRounds = 0;
  st._planFixAsk = false;
  /* 快速热修的「待自动开跑」标记只属于本轮：上一轮残留（中途被终止 / 出错）不许带进来，
     否则这一轮收尾会平白无故启动一份过期的清单（见 app-plan.js 的 planMaybeOffer） */
  st._planHotfixGo = null;
  beginSaveNodeHold();
  if (!S.thinking) S.thinking = {};
  S.thinking["agent:" + st.id] = [""];
  await agentFlushSessionSaveQuiet();
  if (agentViewIs(st)) renderAgentSession({ forceStick: true });
  else renderAgentSessionSidebar();
  /* 历史存档里曾被回滚的轮次消息不进上下文（activeSessionMessages 无标记时直接复用
     原数组，不复制）。
     构造口径收进 app-db.js 的 agentHistoryEntries：同文去重、回答气泡按题 id 取最新、
     整段设字符上限 —— 询问窗答案因此能随每一轮的 hist 一起进上下文（它只是一条
     普通用户消息，见 ixCommitAnswerToSession）。 */
  const rbHistSrc = activeSessionMessages(st.messages);
  /* 历史段 = **前面所有轮**（本次修复）：过去这里写死 maxChars: 4000 —— 多轮会话里
     一两条长回复就把预算填满，较早的轮次被整段砍掉；用户对前几轮的回复加批注时，
     批注块里的「> 原文」在模型上下文里根本不存在，模型只能回「找不到那段内容」。
     预算真源见 app-db.js 的 AGENT_HIST_MAX_CHARS（默认值就是那一份，这里不再写数）。
     真被砍（几百轮的极端长会话）时在段首写明省略了几条 —— 模型得知道自己没看全。 */
  const histStats = {};
  const histBody = agentHistoryEntries({ messages: rbHistSrc }, { stats: histStats })
    .map((r) => (r.role === "user" ? I18n.t("用户：") : I18n.t("助手：")) + r.text)
    .join("\n\n");
  const histNote =
    Number(histStats.dropped) > 0
      ? I18n.t("【本次上下文省略了更早的 {n} 条上文（会话太长，只带最近一部分）】", {
          n: Number(histStats.dropped),
        })
      : "";
  const hist = histNote ? histNote + (histBody ? "\n\n" + histBody : "") : histBody;
  const pureMode = !!st.pure;
  const planMode = !!st.planNext;
  const overclockOn = !!st.overclock;
  const modeDevContract = !!String(st._devContract || "").trim();
  const hotfixTurn =
    !pureMode &&
    hotfixTurnOn(st, {
      autoContinue: !!opts._autoContinue,
      resumeRound,
      devContract: !!modeDevContract,
      hotfixOverride: opts.hotfixOverride,
    });
  const roundImages =
    resumeRound || typeof dshRunImages !== "function" ? [] : dshRunImages(t);
  const chatBareTurn = agentIsSimpleChatTurn(t, turnUserHistory, {
    planMode,
    hotfix: hotfixTurn,
    devContract: !!modeDevContract || !!devContractMsg,
    planCarry: typeof planCarryOpen === "function" && planCarryOpen(st),
    hasImages: roundImages.length > 0,
    hasFiles: roundFiles.length > 0,
    skillWrap: !!skillWrap,
  });
  const chatSlimTurn = !pureMode && chatBareTurn;
  /* 「任务流程」指令：会话里已有未跑完的计划时注入的是「沿用 / 续跑」那段，
     而不是逼模型再规划一份新的（新旧计划互相覆盖 · 已执行项被重跑）；纯净模式或简单问答跳过。 */
  let flowText = "";
  try {
    if (resumeRound || todoSyncMsg || pureMode || chatSlimTurn) flowText = "";
    else if (typeof planFlowInjectText === "function")
      flowText = String(planFlowInjectText(st, opts, planExecMsg, t) || "");
    else if (
      typeof planFlowInjectNeeded === "function" &&
      planFlowInjectNeeded(st, opts, planExecMsg, t) &&
      typeof planFlowDirective === "function"
    )
      flowText = planFlowDirective();
  } catch (_) {}
  /* 本轮是否真的被要求「按契约输出计划块」——只有这种轮次才做漏弹检测：
     Skill 轮（flowText 被 skillTaskPrompt 取代）、计划执行轮、沿用现有计划轮
     （那段指令明令禁止再出计划标记）、以及自愈轮自己，一律不检测。 */
  const planAskedNew =
    !skillWrap &&
    !planExecMsg &&
    !planFixMsg &&
    !!flowText &&
    (typeof planFlowAsksForNewPlan !== "function" ||
      planFlowAsksForNewPlan(flowText));
  /* 技能轮：用户原话并进技能任务书（skillTaskPrompt），「任务流程」指令被它取代；
     纯净模式或简单问答首轮直接发原文；普通轮：用户原话在前、注入指令在后。 */
  const flowInjected = skillWrap ? "" : flowText;
  const latest = skillWrap ? skillTaskPrompt(skillWrap) : t;
  const rawTurnOk =
    (pureMode || chatSlimTurn || chatBareTurn) &&
    !hist &&
    !flowInjected &&
    !planMode &&
    !overclockOn;
  const fullTurnInputBase =
    typeof agentUserTurnInput === "function"
      ? agentUserTurnInput(hist, flowInjected, latest)
      : hist
        ? hist + "\n\n用户(最新)：" + latest
        : "用户(最新)：" + latest;
  let input = resumeRound || rawTurnOk ? latest : fullTurnInputBase;
  let fallbackInput = resumeRound ? fullTurnInputBase : undefined;
  /* 续跑轮（暂停后点「继续」/ 出错自动重发点名那条 dsh 会话）：正常能续上时上下文
     就在那份 session 里，一个字都不必重发。但「拿不到那条会话 / 宿主登记里没有它」
     时续跑会在运行时撞 RESUME_UNAVAILABLE，宿主随即退化成「用原始 input 整轮重发」——
     那一轮的 input 若只有一句「从中断处接着写」，用户此前确认过的全部问答就凭空没了
     （正是「中断 / 停止后再次要求继续任务，看不到之前的回答」的现场）。
     所以判据不足时把它拼在指令后面：真续上了只是一点冗余，续不上则上下文不丢。 */
  const sidForRound = String(opts.resumeSession || "").trim();
  const sidKnown =
    !!sidForRound &&
    (typeof dshResumableSession === "function" ? !!dshResumableSession("agent:" + st.id) : false);
  if (resumeRound && !sidKnown) {
    const known = agentConfirmedHistoryEntries(st);
    if (known.length) {
      const knownNote =
        "\n\n" +
        I18n.t("【用户已确认的部分（续跑兜底 · 这些答案已生效，不要重复提问）】") +
        "\n" +
        known.map((r) => "· " + r.text).join("\n");
      input += knownNote;
      if (fallbackInput != null) fallbackInput += knownNote;
    }
  }
  /* 规划模式：本轮只出计划，不做任何改动（系统提示 + 用户指令双重约束，
     画布 / 应用改动另由宿主在 handleCanvasEvent 中硬性拒绝） */
  if (planMode) {
    const pmDir = PS("flow.plan_mode_directive", PLAN_MODE_USER_DIRECTIVE);
    input = pmDir + input;
    if (fallbackInput != null) fallbackInput = pmDir + fallbackInput;
  }
  /* 超频模式（会话级开关 st.overclock）：思考档强制 Max，并注入极限测试提示词 */
  if (overclockOn) {
    const ocDir = PS("flow.overclock_directive", OVERCLOCK_DIRECTIVE);
    input = ocDir + input;
    if (fallbackInput != null) fallbackInput = ocDir + fallbackInput;
  }
  /* 提示词档位（用户口径 · 三档互斥，判据只在这里定一次）：
     · "none" 纯 净 模 式（st.pure）= **真正的无 prompt**：整段 systemPrompt 置空 —— 人设 /
       自检 / 反查 / 真机调试 / 开发任务书 / 拷问与热修契约一个都不拼；网关侧按 pure 标记
       强制空预设文本，运行时 pure-prompt 插件再把 sections / contexts 清空。
     · "trim" 基 线 档（纯净关、热修关）= 命中表（renderer/app-prompt-sections.js 的
       promptTrimSections）：只发本轮原话命中的分节，一节都没命中就什么都不发（含普通默认会话；
       若本轮另判定需拷问，只在尾部追加 GRILL_CONTRACT）。
     · "full" 全 量 档（快速热修）= 热修契约与全量人设。 */
  const grillTurn =
    !pureMode &&
    grillTurnOn(st, {
      autoContinue: !!opts._autoContinue,
      resumeRound,
      devContract: !!modeDevContract,
      /* 互斥兜底：热修或简单问答轮不带拷问契约 */
      grillOverride: hotfixTurn || chatSlimTurn ? false : opts.grillOverride,
    });
  const trimMode = !pureMode && !hotfixTurn;
  /* 命中判据的输入 = 这一轮真正发给模型的原话（技能轮用展开后的任务书正文，不是那句 /skill） */
  const pureSections =
    trimMode && typeof promptTrimSections === "function"
      ? promptTrimSections(String(latest || ""), { planMode })
      : null;
  /* 人设的画布档位（与工具注册同一判据，真源见 app-db.js dshRunOnce）：
     · ""       全量 —— get / edit / app 三件套都在，照旧要求先读图再动手
     · "noRead" 开发绑定会话（st.noCanvasRead · Gate A）—— 本轮不注册 mtnode_canvas_get
                与 mtnode_app；人设要求不读也不改画布，收尾不写回任何节点字段
                （mtnode_canvas_edit 照常注册但不用于回写）
     · "none"   本轮被自动判定「与画布无关」（turnCanvasFree · Gate B）—— 三件套全不注册
   裁掉工具就必须同时裁掉「动手前先 mtnode_canvas_get 看清现状」这句指令和画布类技能名
   （同档位的技能索引也已经裁了），否则模型会去调不存在的工具、白白浪费一整步。 */
  const canvasPersona = pureMode || trimMode
    ? ""
    : turnCanvasFree
      ? "none"
      : st.noCanvasRead
        ? "noRead"
        : "";
  /* 画布修改确认档：真源 = app-nodes.js 的 canvasEditMode（ask / approve / all） */
  const canvasMode = canvasEditMode();
  let systemPrompt = "";
  /* 人设三档：纯净轮（真·无 prompt）与基线条一律不拼（人设只是「省 token」
     被裁的那部分文字，不是把工具停掉）。 */
  if (!pureMode && !trimMode) {
    /* 人设瘦身口径（用户已确认）：三档都压成「身份 + 硬闸 + 一句指向」——
       硬闸 = 不改画布 / 工具存在性 / 不编造节点；字段与端子的机制指向工具描述，
       操作规范指向内置技能。删掉的是解释性长句与重复的后半段。 */
    if (canvasPersona === "none") {
      systemPrompt =
        "你是 MTNode 里的通用会话助手。宿主按你这条消息判定**本轮与画布无关**：本轮不注册任何画布与应用工具（mtnode_canvas_get / mtnode_canvas_edit / mtnode_app 都不可用），你只读写文件、联网、执行命令。\n" +
        "本轮不要承诺任何画布改动，也不要臆造节点或画布现状；若任务其实需要动画布，一句话说明「这轮按无关档跑、画布工具没在」，请用户在同一句里补上画布 / 节点再发一次。\n" +
        "内置技能以文末索引为准（本档位不含画布类技能）；工具回执里没有的结果不要声称已完成。\n" +
        "回答简洁（交流语言见文末「语言口味」）。";
    } else if (canvasPersona === "noRead") {
      systemPrompt =
        "你是 MTNode 画布上绑定的开发会话助手，但本会话不读取也不修改画布：本轮不注册 mtnode_canvas_get 与 mtnode_app。可读写文件、联网、执行命令。\n" +
        "画布现状一律以【开发任务书】为准；执行期间与收尾都不得改动画布上任何内容 —— 不改任何节点的 title / note / devStatus / devFiles，也不动连线或排版。\n" +
        "本会话服务的是左侧栏中属于它的那条会话：任务完成时该会话标题会随首轮主题自动更新（由应用处理，你无需也无权去改画布）。\n" +
        "内置技能以文末索引为准（本档位不含画布类技能）；工具回执里没有的结果不要声称已完成。回答简洁（交流语言见文末「语言口味」），不要编造不存在的节点或画布。";
    } else {
      systemPrompt =
        "你是 MTNode 画布上的智能会话助手。可读写文件、联网、执行命令；也可用 mtnode_canvas_get / mtnode_canvas_edit / mtnode_app 查看并修改本会话所属的画布（节点、连线、排版等）。\n" +
        "只访问本会话绑定的那张画布：会话建立时就已绑定，用户中途切去别的画布干活，你本轮的读写仍精准落在自己那张上。\n" +
        (canvasMode === "all"
          ? PS(
              "session.canvas_mode.all",
              "当前「画布修改确认」为全部允许：mtnode_canvas_edit 与危险操作 delete_workflow / install_dsh_plugin / remove_dsh_plugin / set_dsh_plugin 都直接生效，不再弹窗。\n",
            )
          : canvasMode === "approve"
            ? PS(
                "session.canvas_mode.approve",
                "当前「画布修改确认」为批准：mtnode_canvas_edit 直接生效；危险操作 delete_workflow / install_dsh_plugin / remove_dsh_plugin / set_dsh_plugin 仍会弹窗确认。\n",
              )
            : PS(
                "session.canvas_mode.ask",
                "mtnode_canvas_edit 与危险操作 delete_workflow / install_dsh_plugin / remove_dsh_plugin / set_dsh_plugin 会弹窗请用户确认：必须等确认结果，勿臆造成功；用户拒绝即停止本次任务。\n",
              )) +
        "相关性：先自判本轮是否与画布有关 —— 无关就别读画布（不调 mtnode_canvas_get、不取快照），直接做完这件活；有关再读现状；判不准按「有关」处理。\n" +
        "改画布：动手前先 mtnode_canvas_get 看清现状；节点字段、端子与 alias 的口径以 mtnode_canvas_edit / canvas_get 的工具说明为唯一真源，跨节点层接线用 superConnect；DSH 插件经 mtnode_app 的 list_dsh_plugins / install_dsh_plugin 等管理。\n" +
        "要某个节点的内容时在 prompt/task 里写 @标题，不要把正文复制粘贴（三条件与语法见技能 mtnode-canvas-edit-rules）。\n" +
        "应用派单里给的参考图 / 上游内容，只要画布上已经有那颗节点（派单给了节点 id 或标题，或按路径能对上已有节点），就连那颗节点、prompt 里 @标题 引用它，不按路径另建「图源 + 参考图」——同一张图重复建节点就是这么来的。\n" +
        "搭常规/批量工作流只加载 mtnode-workflow-design 即可一次建图；开发块、数据库、高级媒体或细则按需加载（mtnode-canvas-edit-rules / mtnode-dev-architect / mtnode-media-gen-nodes / mtnode-db-facts / mtnode-ai-facts）。\n" +
        "工具回执里没有的结果不要声称已完成；回答简洁（交流语言见文末「语言口味」），不要编造不存在的节点或画布。";
    }
    /* 三档人设各自可被「设置 → 内置能力」覆盖（id 见 agent-prompts/index.json）：
       没有覆盖时 PS 原样返回上面拼好的文本，所以拼接结果与拆分前逐字一致。 */
    systemPrompt = PS(
      canvasPersona === "none"
        ? "session.persona.none"
        : canvasPersona === "noRead"
          ? "session.persona.noRead"
          : "session.persona.canvas",
      systemPrompt,
    );
  }
  /* 自检与长时纪律（用户已确认：分阶段自检 + 交付前全检；发现错误先自行修复并重跑，
     修不好才告知；关键结论必须带证据；长任务不空转、跨重启的活建议提升为长周期任务图）。
     纯行为纪律，只写这一处（提示词单一真源：参数机制在工具描述、操作规范在技能，
     这里只留「把活做对」的纪律）。
     纯净轮（真·无 prompt）一节都不发；基线条本轮原话命中「自检 / 交付 / 长任务」（principle）
     才照发；全量档一律发。
     快速热修轮换变体（见 SELF_CHECK_HOTFIX）：判据与计划层同一个真源 planHotfixRound
     （会话 st.hotfix / 小窗这一轮 hotfixOverride），不另立第二套判断。 */
  if (!pureMode && (!trimMode || (pureSections && pureSections.has("principle"))))
    systemPrompt +=
      typeof planHotfixRound === "function" && planHotfixRound(st, opts)
        ? PS("session.self_check.hotfix", SELF_CHECK_HOTFIX)
        : PS("session.self_check", SELF_CHECK_DISCIPLINE);
  /* 早期原文反查（本次需求 · 任务 3/6）：上下文会因手动压缩（_fold）、运行时自动压缩
     （compacts 一条 kind:'auto'）、或历史段 20 万字上限（AGENT_HIST_MAX_CHARS）而看不全
     早先内容 —— 但原文一条都没删，都在会话存储里，mtnode_recall 能按轮次 / 关键词 / 索引
     取回逐字原文。这里只给「有出路 + 不许凭记忆编」这一句，动作与上限在工具描述里，
     机制在 docs/session-recall.md（提示词单一真源的口径同上）。 */
  if (!pureMode && !trimMode)
    systemPrompt += PS(
      "session.recall_hint",
      "\n\n【早期原文反查】历史被压缩、或上下文里看不全早先内容时，需要早先的原话 / 数字 / 文件名 / 决定就用 mtnode_recall 反查（outline 看轮次 → search 找关键词 → read 取原文），不得凭记忆编造；查不到就如实说查不到。",
    );
  /* 真机调试能力（mtnode_gui，仅限「属于某个应用」的会话：应用开发 / 版本合并）：这一档
     的运行时才注册 GUI 工具，所以人设必须说明它存在、怎么用、边界在哪 —— 否则拿到工具也
     不会用（旧行为：只能看代码，改完无法自验）。只在有 appId 时追加，其余会话一字不变。 */
  if (!pureMode && !trimMode && st.appId) {
    systemPrompt += PS(
      "session.gui_debug",
      "\n\n真机调试（本会话专属能力）：本轮注册了 GUI 工具 mtnode_gui，你可以直接操作这个应用**自己的窗口**做真机验证 —— 不是读代码猜结果。\n" +
      "· 先 open-app（app = 本应用 id，取自它的 app.json）：开窗 / 重载并置前，回执带窗口标题与目录；之后所有动作都用 which = 那个标题的一段子串，别去动 MTNode 主窗口或用户别的窗口。\n" +
      "· 然后用 outline 看可点元素、text 读文字、click / type / set / key / scroll 操作、eval 读页面里的值、screenshot 截图留证（path 给本机绝对路径）。\n" +
      "· 改完代码就重开一次（open-app）再验证；每次声称「已经好了」必须有工具回执或截图支撑，读不到就如实说读不到。\n" +
      "· 只在这个应用自己的窗口里操作：不点宿主菜单、不关用户窗口、不在别的应用界面里乱试；动作失败就把它当成失败如实报告，不要假装成功。",
    );
  }
  /* 开发 / 细化绑定会话：任务书是会话契约，临时写入系统提示（不占用户消息位，
     会话里只显示用户填写的关键输入；后续追问也持续携带该契约）。
     基线条与全量档照旧注入（契约是这些会话唯一的工作说明，裁掉它就是「会话不知道该干什么」）；
     只有真·纯净轮（用户显式要求「一个字都不发」）整份不拼。 */
  let devContract = pureMode ? "" : String(st._devContract || "").trim();
  if (devContract) {
    /* 追问轮（用户亲口发的新一轮要求）：契约里那句「本次开发需求」是第一轮的，
       原样注入会让模型把上一轮当成这一轮的任务（真机现场见 devContractForRound）。
       计划执行 / 续跑 / 自动续跑 / 清单同步 / 斜杠技能轮不算用户改口，保持原样。 */
    const followUpRound =
      !devContractMsg &&
      !resumeRound &&
      !planExecMsg &&
      !planFixMsg &&
      !todoSyncMsg &&
      !opts._autoContinue &&
      !skillWrap &&
      !!t &&
      t.charAt(0) !== "/";
    if (followUpRound) devContract = devContractForRound(devContract, t);
    /* 任务书骨架可覆盖：覆盖文本里写 {{devContract}} 即把上面算好的契约正文插进来 */
    systemPrompt += PS(
      "session.dev_contract",
      "\n\n【开发任务书 · 本会话模块契约（非用户消息，无需回复该段）】\n" +
        devContract +
        "\n【任务书结束】",
      { devContract },
    );
    /* 编码准则常驻段（可选 · **默认关**，id = devnode.coding_guideline）：
       出厂正文是空串 —— 没有覆盖时一个字符都不追加，开发 / 细化会话的提示词与拆分前
       逐字一致。用户在「设置 → 内置能力 → 开发节点」里给这一项填了正文（可粘
       mtnode-agent-skills/coding/ponytail/SKILL.md 的核心原则），才会在这些会话每轮
       追加这段；「恢复默认」（= 清空覆盖）即关闭。
       为什么默认关：它会改变所有编码会话的默认风格（最少新代码 / 删优于增 / 收尾交代
       跳过项与风险），必须由用户显式开启，且随时可被用户改写。
       闸只放「开发 / 细化」会话：判据见 isDevBriefContract（问询、函数 / 工具开发、
       长任务建图的任务书抬头不同，不受影响）。纯净模式照旧注入 —— 它是用户显式开启的
       会话级口径，与上面的开发任务书同待遇。 */
    if (isDevBriefContract(devContract)) {
      const codingGuideline = String(PS("devnode.coding_guideline", "") || "").trim();
      if (codingGuideline) systemPrompt += "\n\n" + codingGuideline;
    }
  }
  /* 「先拷问需求（grill-me）」与「快速热修」两段契约（互斥，热修优先）：
     轮次闸（hotfixTurn / grillTurn）在上面的**档位判定**里已经算过一次 —— 它们决定这一轮
     是走基线命中表还是全量注入，所以必须在拼人设之前定型；这里只按那两位追加契约正文，
     绝不重算（同一个判断两处算，迟早会漂）。四种轮次不带契约：纯净模式（真·无 prompt）、
     自动续跑轮（不该由模型自己追问自己）、断点续跑轮（那份 dsh 会话里 system 已落定，
     重发只会污染上下文）、开发 / 细化任务书会话（任务书自己那一段【拷问模式】才是它的契约）。 */
  if (grillTurn) systemPrompt += PS("session.grill_contract", GRILL_CONTRACT);
  if (hotfixTurn) systemPrompt += PS("session.hotfix_contract", HOTFIX_CONTRACT);
  /* IM 精简工具档：把 IM 人设与近期播报放进 systemPrompt，不再塞进用户消息正文
     （既避免 st.messages 滚雪球，也不触发画布/文件分节假阳性）。 */
  const imSys = String(opts.imSystemPrompt || "").trim();
  if (imSys && !pureMode) systemPrompt = imSys + (systemPrompt ? "\n\n" + systemPrompt : "");
  /* AI 活动登记：这一轮到此**真开跑了**（上面每道闸都放行了、消息已进消息流）——
     登记表从这一刻起看得见它，收轮在下面的 finally 里一次定稿。自动修复会话走同一条
     登记（source 由 aiSessIsRepair 标 repair，标题「自动修复 · <插件名>」就是会话
     自己的标题）。 */
  const autoResumeSid =
    !resumeRound &&
    prevInterrupted &&
    prevInterrupted.sid &&
    !planMode &&
    !skillWrap &&
    !devContractMsg &&
    !opts._planExec &&
    !opts._planFix &&
    !todoSyncMsg
      ? String(prevInterrupted.sid)
      : "";
  const effectiveResumeSid = resumeRound
    ? String(opts.resumeSession)
    : autoResumeSid || undefined;
  const effectiveResumeSig = autoResumeSid
    ? String(prevInterrupted.sig || "")
    : opts.resumeSessionSig
      ? String(opts.resumeSessionSig)
      : undefined;
  agentAiSessionBegin(st, { model: opts.model || st.model, provider: opts.provider || st.provider });
  try {
    /* roundImages 已在上方分流判据处算出，此处直接透传给网关。 */
    const final = await dshRunTask(input, {
      runKey: "agent:" + st.id,
      /* 会话轮号（本次需求）：第 N 轮 = 该会话里用户第几次发送。同一次发送的全部段
         （思考 / 正文 / 工具 / 错误）都归这一轮；dshRunTask 把它落在本轮轨迹上，
         收尾时随段快照存档（见 app-db.js traceSegmentsOf）。 */
      round: agentRoundOfRun(st),
      /* 最近几轮用户原话：工具族按需注册（browser_* / 素材 / 音视频）的判据之一 ——
         这一轮只说「继续」时，前一轮提到的浏览器 / 音视频仍算提到。 */
      roundHistory: turnUserHistory,
      /* 纯净轮的命中表只认**用户原话**（= 上面的 latest：附件 / 批注块已拼进 t，但
         【系统注入 · 本轮流程指令】没拼进来）。input 里那段指令自带「Skill」「画布」，
         拿它算命中会让纯净模式恒真（见 app-db.js dshRunOnce 的 pureInput 段）。 */
      userText: latest,
      images: roundImages.length ? roundImages : undefined,
      files: roundFiles.length ? roundFiles : undefined,
      /* 暂停/中断后「继续」或自动接续上一中断会话：点名被中断那条 dsh 会话走断点续跑通道；
         配置指纹一致时复原原上下文，指纹变化或不可用时退回带完整过程摘要的兜底上下文。 */
      resumeSession: effectiveResumeSid,
      resumeSessionSig: effectiveResumeSig,
      resumeInput: autoResumeSid ? latest : undefined,
      fallbackInput: fallbackInput,
      fallbackSystemPrompt: resumeRound ? systemPrompt : undefined,
      onSession: (info) => {
        if (info && info.sid) {
          st._liveSid = String(info.sid);
          st._liveSig = String(info.sig || "");
        }
      },
      /* Token 台账逐轮明细的标题：调用方（如计划执行器）给的计划任务标题优先，
         缺省由 dshRunTask 用输入文本前 24 字回落 */
      tokTitle: opts.tokTitle || undefined,
      planMode,
      /* 生效工作区（st.workspace 手填优先 > 画布项目根 > 默认）：与展示层同源 */
      workspace: agentRunWorkspace(st),
      preset: st.preset || AGENT_PRESET_DEFAULT,
      provider: (opts.provider || st.provider || "deepseek-official"),
      model: (opts.model || st.model || undefined),
      /* 超频模式：思考档固定 Max（无视会话自身档位） */
      effort: overclockOn ? "max" : st.effort || "high",
      /* 续跑轮（暂停后点「继续」）不再重复注人设：那份 system 已经落在被暂停的
         dsh 会话里，再下发一遍只会污染上下文 —— 与 dshRunTask 内部断点续跑同一口径。 */
      systemPrompt: resumeRound ? "" : systemPrompt,
      /* 真·纯净（st.pure）：网关据此强制空预设文本 + 给运行时注入 MTNODE_PURE，
         引擎侧 pure-prompt 插件把 sections / contexts 整段清空。 */
      pure: pureMode,
      /* 基线条（纯净关、其它模式也关）：分节层只发本轮原话命中的那几节（真源
         = app-prompt-sections.js 的 promptTrimSections，见 app-db.js 的 trim 分支）。 */
      trim: trimMode,
      /* 快速热修轮：让提示词分节层把「需求拷问」技能条目也从内置技能索引里摘掉
         （契约与 mtnode-grill-me 互斥，见 app-db.js / app-agent.js 的 hotfix 档）。 */
      hotfix: hotfixTurn,
      /* Gate A：开发绑定会话不注册读画布工具（判据与落盘同源，见 createDevSessionForNode）。
         dshRunTask 的 baseOpts 原样透传到 dshRunOnce，这一位随每次开轮重新生效，
         轮内不变 → 同一档每步前缀一致。 */
      noCanvasRead: !!st.noCanvasRead,
      /* Gate B：本轮被自动判定「与画布无关」→ 走 MTNODE_NO_CANVAS 整档闸（canvas_get /
         edit / app 三件套整个不注册，约 26.0K 字符/步）。人设同步换成无画布版（见上方
         canvasPersona === "none" 分支），两侧判据同源于 turnCanvasFree（判据只算一次）。 */
      noCanvas: turnCanvasFree,
      /* IM 精简工具档：摘掉手机无法交互的重型桌面工具（ask_user_question / todo / goal / subagent / jobs），
         保持 runtime 稳定不抖动冷起，显著压缩每步固定 token 开销。 */
      imSlim: imSlimTurn,
      chatSlim: chatSlimTurn,
      chatBare: chatBareTurn,
      /* 真机调试（mtnode_gui）：这条会话「属于某个应用」（st.appId）就带上这一位 →
         网关注入 MTNODE_APP_DEBUG，运行时才注册 GUI 工具，会话能在应用自己的窗口里
         点一遍 / 读文字 / 截图自验。它的用法说明在上面那段人设里，所以只有「真机调试
         说明真的拼进去了」的档位（全量档）才带上这一位，免得工具在、说明不在。 */
      appDebug: !!st.appId && !pureMode && !trimMode,
      onEvent: (type, data) => {
        /* 并行会话:仅当本会话正是当前查看的会话时才更新共享视图,避免后台会话
           重绘/滚动打扰用户正在看的其他会话 */
        const mine = agentViewIs(st);
        /* 出错自动重发（dshRunTask 触发 retry）：看 resumed 决定清不清残文 ——
           · resumed=true（续写）：已显示的部分正文 / 工具列表 / 用量保留（同一轮的内容）；
             **思考也保留** —— 这一轮已经思考过的内容随轨迹留在时间线上（续跑起步只把
             思考段切开收口，见 app-db.js traceSplitThink，一段都没删），清掉槽 = 把用户
             刚看过的思考从会话里抹掉（节点侧一直是保留的，两侧口径就此对齐）。
             新一轮的思考自会另起一段，不会与旧思考混成一段。
           · resumed=false（整轮重发）：正文 / 工具 / 用量 / 思考槽全清，从零流式不叠字
             （轨迹同时被 traceReset 清空，槽留着只会是残留旧内容）。
           resumed 由宿主按「这一次实际怎么发」给出（见 app-db.js notifyRetry）。 */
        if (type === "retry") {
          if (data && data.resumed) {
            if (mine) agentUiSoon("think", () => updateAgentLiveThink(st));
            return;
          }
          if (S.thinking) delete S.thinking["agent:" + st.id];
          st._pending = "";
          st._liveTools = [];
          st._usageLive = null;
          /* 整轮重发：轨迹被 traceReset 换成了新的 items，live 段 DOM 一并作废 */
          st._liveBox = null;
          if (mine) {
            /* 换轮是结构变化：先丢掉排队中的旧帧，再整表重绘一次（不能迟到覆盖新 DOM） */
            agentFlushUiFrames();
            try {
              renderAgentSession();
            } catch (_) {}
          }
          return;
        }
        if (type === "session" && data && data.sessionId) {
          st._liveSid = String(data.sessionId);
          return;
        }
        /* 引擎的会话短标题（网关 mtnode-session-title）：本轮第一次执行任务
           时按内容主题更新左侧栏这条会话的名字。事件可能在开轮回落标题
           （首条消息前 20 字 / 非中文 8 词）之后才到，那时它覆盖回落 ——
           闸位与手改锁定见 applyAutoSessionTitle。 */
        if (type === "title") {
          applyAutoSessionTitle(st, (data && data.title) || "", (data && data.source) || "");
          return;
        }
        if (type === "reasoning" && data.text) {
          pushThinking("agent:" + st.id, 0, data.text);
          /* 分段模式刷尾部思考段；非分段（节点绑定运行等）退回旧整段更新。
             30fps 合并：思考也是逐 token 到达，每帧一次摘要字数 + 正文写入同样是布局开销。 */
          if (mine) agentUiSoon("think", () => updateAgentLiveThink(st));
        } else if (type === "deepseek-web-tool" && data) {
          /* 服务端工具扩展块（联网搜索 / 阅读链接）：上游 SSE 里旁路出来的**原始块**
             {kind, choiceIndex, data}（网关 createSseExtensionSplitter → extensionFrame，
             见 dsh/gateway/deepseek-web-tools.mjs）。这里只做两件事：
             ① 原样攒进本轮槽位 st._webTools —— 收轮时整份进助手消息的 msg.webTools、
                随会话落盘，下一轮再原样回传（deepseek_read_url 的 signature 缺一个字节，
                那次抓取的正文就会被上游静默丢掉，探针文档 §5）；
             ② 增量刷新 live 行尾那一条状态行（不重建整表）。 */
          st._webTools = Array.isArray(st._webTools) ? st._webTools : [];
          const ext = {
            kind: String((data && data.kind) || ""),
            choiceIndex: (data && data.choiceIndex) != null ? data.choiceIndex : null,
            data: data && data.data !== undefined ? data.data : null,
            at: Date.now(),
          };
          if (ext.kind) {
            st._webTools.push(ext);
            /* 上限只防病态情况（一次会话几十次搜索 × 每次若干块）：正常一轮远不到 200 块 */
            if (st._webTools.length > 200)
              st._webTools.splice(0, st._webTools.length - 200);
            if (mine) agentUiSoon("tools", () => agentLiveRepaint(st));
          }
        } else if (type === "tool-preparing" && data && data.callId) {
          /* 工具准备态（本次需求 · 对齐上游 preparing 阶段）：参数还在流进来时，
             先在 st._liveTools 里立一条只带字节数的记录 —— 会话流里那一行卡片随即出现，
             显示「正在准备内容 N KB」；真 tool 事件到达时就地补上 name / args（同 callId），
             卡片转入「运行中」扫光态。 */
          st._liveTools = st._liveTools || [];
          let pt = st._liveTools.find((x) => x.callId === data.callId);
          if (!pt) {
            pt = {
              callId: data.callId,
              turn: data.turn,
              step: data.step,
              name: data.name || "",
              args: "",
              result: null,
              error: null,
              at: Date.now(),
            };
            st._liveTools.push(pt);
          }
          pt.prep = { bytes: Number(data.bytes) || 0, name: String(data.name || "") };
          if (!pt.name && data.name) pt.name = String(data.name || "");
          /* 就地增量（30fps 合并）：只对账运行中那一行，不再整表重建历史消息 */
          if (mine) agentUiSoon("tools", () => agentLiveRepaint(st));
        } else if (type === "tool" && data.name) {
          /* 工具调用只进 st._liveTools（与运行轨迹的 tool 段），不污染思考文本 */
          /* agent 自己建的任务清单：实时同步到会话底部的 Todo 面板 */
          if (/todo/i.test(String(data.name || "")))
            agentApplyTodoWrite(st, data.args);
          st._liveTools = st._liveTools || [];
          if (!st._liveTools.some((x) => x.callId === data.callId))
            st._liveTools.push({
              callId: data.callId,
              turn: data.turn,
              step: data.step,
              name: data.name,
              args: data.args || "",
              result: null,
              error: null,
              at: Date.now(),
            });
          else {
            /* 准备态立起来的那条：补上真实参数与名字，准备态记账就此作废（卡片转「运行中」） */
            const pt = st._liveTools.find((x) => x.callId === data.callId);
            if (pt) {
              pt.name = data.name || pt.name;
              pt.turn = data.turn;
              pt.step = data.step;
              pt.args = data.args || "";
              delete pt.prep;
            }
          }
          if (mine) agentUiSoon("tools", () => agentLiveRepaint(st));
        } else if (type === "tool-result" && data.callId) {
          st._liveTools = st._liveTools || [];
          const t = st._liveTools.find((x) => x.callId === data.callId);
          if (t) {
            t.result = Array.isArray(data.content) ? data.content : [];
            t.error = data.error || null;
            /* 结果回来的时刻（本次需求 · 轨迹检查器按它算这一次调用的耗时）：
               工具记录自带 at（发起），补一个 doneAt 就成对。 */
            t.doneAt = Date.now();
            if (mine) agentUiSoon("tools", () => agentLiveRepaint(st));
          }
          /* 简报的触发点之一：工具结果落地 = 这一步办完了（renderer/app-brief-sched.js）。
             放 `mine` 闸外面是有意的 —— 后台会话的那一份由调度器自己按「会话切走就取消」
             挡掉（它在采事实之前先看视图），这里只负责把边界报给它。 */
          if (typeof briefSchedTick === "function") briefSchedTick(st, "tool-result");
        } else if (type === "usage" && data) {
          /* 运行中实时 token 消耗（与网关 stats 相同的累加口径），完成后以 metrics 为准 */
          const u = (st._usageLive = st._usageLive || {
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            reasoningTokens: 0,
          });
          u.inputTokens += Number(data.inputTokens) || 0;
          u.outputTokens += Number(data.outputTokens) || 0;
          u.cacheReadTokens += Number(data.cacheReadTokens) || 0;
          u.reasoningTokens += Number(data.reasoningTokens) || 0;
          /* 轨迹视图的「每步 token」过去全靠这条内存时间线（renderer/app-trajectory.js
             的 noteUsage → st._tokUsageTimeline）：usage 事件自带 at 与模型归属，检查器
             按时刻就近归步 —— 猜不准的那几步就显示「未记到」（用户报的正是这个）。
             本次需求起：这条 usage 先交给**自带 (轮号, 步号) 的明细**（tokUsageStepNote，
             随助手消息落盘、渲染时按键取数）；没接手（拿不到会话轮号 = 非会话运行）才
             照旧进内存时间线。两种口径**互斥**，同一条 usage 绝不算两遍。 */
          try {
            if (typeof tokUsageStepNote !== "function" || !tokUsageStepNote(st, "agent:" + st.id, data)) {
              if (
                window.MTNodeTrajectory &&
                typeof window.MTNodeTrajectory.noteUsage === "function"
              )
                window.MTNodeTrajectory.noteUsage(st, data);
            }
          } catch (_) {}
          if (mine) agentUiSoon("footer", () => renderSessionFooterStat());
        } else if (type === "compaction") {
          /* 自动压缩（任务 3/8）：段由 app-db.js 的 traceFeedEvent 落好，
             start（扫光行）/ summary（统计行）/ end 三拍都要立刻反映在时间线上 ——
             这里只对账运行中的这一行，不重建整表。 */
          /* 任务 4/8：summary 那一拍另记一条 kind:'auto' 的压缩记录（摘要 + 统计 +
             这次带走的精简工具清单），「查看压缩摘要」chip 与浮层据此覆盖自动压缩。 */
          if (data && data.phase === "summary") {
            try {
              /* 自动压缩的用量也单独立一条「上下文压缩」轮次（任务 5/8）：网关 summary
                 帧的 usage 走与手动压缩同一个入账函数；rid 钉在这条压缩记录上，
                 重连 / 重发重复到达也只记一笔。 */
              const crec = agentCompactRecordAuto(st, data);
              if (crec && typeof tokAddCompactionRound === "function")
                tokAddCompactionRound(st, null, {
                  usage: data.usage,
                  provider: data.provider,
                  model: data.model,
                  rid: "compact:" + crec.id,
                });
            } catch (_) {}
          }
          if (mine) agentUiSoon("compact", () => agentLiveRepaint(st));
        } else if (type === "say-end") {
          /* 正文块收尾（网关在块末发 say-end，见 dsh/DESIGN.md）：这一段已经定稿，
             不再是「流式尾段」。它恰好还是尾段时（= 最终答复那一块，后面没有工具 /
             思考段会顺手带来重绘）本会话又正看着，就地按段重绘一次 —— 最终答复立刻以
             markdown 呈现，而不是以未渲染原文的形态留在屏上等本轮 finally 那一帧。
             收口这一拍必须真渲 markdown，所以合并器只负责把它并进同一帧（连发多块时
             不重复重建），不改变「收口即渲染」的语义。 */
          if (mine) {
            const items = agentChatSegItems(st) && agentTraceItems("agent:" + st.id);
            const last = items && items.length ? items[items.length - 1] : null;
            if (last && last.k === "say" && last.open === false) {
              /* 本次需求：这里也要过限频闸 —— 长任务每 step 一次收口，多会话并行时
                 几十次整表重建叠在一起就是渲染主线程被顶满的另一半原因。
                 agentRebuildSoon 合并同一拍、两次真重建至少隔 400ms，语义仍是「收口即渲染」，
                 只是最多晚 400ms（finally 的 flush 会立刻补上最后一帧）。 */
              agentRebuildSoon();
            }
          }
          return;
        } else if (type === "text" && data.text) {
          st._pending = (st._pending || "") + data.text;
          /* 逐 token 到达：30fps 合并后再写 DOM（每帧一次全文写入 + 贴底滚动，
             不再让每个 token 各触发一次布局） */
          if (mine) agentUiSoon("stream", () => paintAgentStream(st));
        } else if (type === "session-event" && data && data.type === "agent/inbox/spliced") {
          /* 插话的注入回执：运行时把这句话拼进收件箱时吐的一帧持久化事件（网关原样
             透传成 session-event）。它就到达在本轮的通道上，天然归属这一轮 ——
             按文本认回气泡，把「已插话 · 将在下一步生效」升级成「已注入」。 */
          agentMarkSteerInjected(st, data.data);
        } else if (type === "error" && data && data.message) {
          if (st._cancelled || isCancelishError(data.message)) return;
          const errLine = "\n⚠ " + data.message;
          st._pending = (st._pending || "") + errLine;
          if (mine) {
            const el = document.getElementById("agent-stream");
            if (agentChatSegItems(st)) {
              /* 错误已成 err 段：增量对账即可让 ⚠ 段落在时间线正确位置 */
              agentUiSoon("err", () => agentLiveRepaint(st));
            } else if (el) {
              agentUiSoon("stream", () => {
                dshSegSetStreamText(el, st._pending);
                /* 简报区里运行中那一轮也吃这一句（非分段老路径的落点是它自己那只普通段元素） */
                agentBriefLiveStreamPaint(st, String(st._pending || ""));
              });
            }
            agentUiSoon("scroll", () => scrollElToBottomIfStuck($("#agentList")));
          }
        }
      },
      onDone: (d) => {
        recordDshMetrics(null, d.metrics);
        st.metrics = d.metrics || null;
        st._usageLive = null;
        if (d && d.sessionId) st._liveSid = String(d.sessionId);
        /* 「⏸暂停」收尾：网关把这轮以 done{paused:true} 结束，并且**保证不发 error**
           （发了就会撞宿主既有的失败自动重发闸门 → 暂停一次反而多跑 5 轮）。
           这里只记一位，真正的 st.paused 由 finally 统一裁定。 */
        if (d && d.paused) st._roundPaused = true;
      },
    });
    if (st._cancelled) {
      st._roundOutcome = "cancelled";
      const rk = "agent:" + st.id;
      const body = agentCleanCancelBody(rk, st._pending);
      /* 用户按停（本次需求）：已经流式写出来的思考 / 工具 / 正文照旧完整归档，
         后面接中性状态行「用户主动关闭会话」；看门狗自动终止仍按旧口径记（已终止）。 */
      const autoStop =
        typeof dshRunAutoStoppedSinceStart === "function" &&
        dshRunAutoStoppedSinceStart(rk);
      if (autoStop) {
        st.messages.push(
          agentRoundMsgTail(
            st,
            {
              role: "assistant",
              content: body || I18n.t("（已终止）"),
              at: Date.now(),
              _interrupted: "auto-stop",
            },
            rk,
          ),
        );
      } else {
        if (body.trim() || agentHasRoundOutput(st, rk))
          st.messages.push(
            agentRoundMsgTail(
              st,
              { role: "assistant", content: body, at: Date.now(), _interrupted: "cancelled" },
              rk,
            ),
          );
        try {
          userClosedTrace(rk, "");
        } catch (_) {}
      }
    } else {
      /* 收尾消息：正文 = say 段按 \n\n 连接（err 段以「⚠ 」附尾，与流式口径一致），
         无段可拼时回退 final / 累加文本 /（无输出），保证不丢字；
         reasoning / segments / tools 走公共尾巴（agentRoundMsgTail） */
      const rk = "agent:" + st.id;
      const traceBody =
        typeof traceSayDisplay === "function"
          ? String(traceSayDisplay(rk, "") || "")
          : "";
      const msg = agentRoundMsgTail(
        st,
        {
          role: "assistant",
          content: traceBody || final || st._pending || I18n.t("（无输出）"),
          at: Date.now(),
        },
        rk,
      );
      st.messages.push(msg);
      /* 状态栏「最新语音播报」格：会话视图这一条链同样先落答复正文（语音没开 / 本轮没念时
         它就是要显示的内容），播报稿随后以更晚的时间戳覆盖。见 renderer/app-speakbar.js。 */
      try {
        if (window.MTNodeSpeakBar && window.MTNodeSpeakBar.setReply)
          window.MTNodeSpeakBar.setReply(msg.content);
      } catch (_) {}
      /* 一轮正常收口 → 内置 TTS 播报（renderer/app-tts.js）：
         会话视图这条链路（agentSessionSend → dshRunTask）自己收尾，**不经过** assistSend，
         所以这里必须自己叫一次 —— 漏了它就会出现「会话一轮跑完没有任何声音」，
         而画布助手栏（走 assistSend）却有声音。开关没开 / 模块缺席时它自己直接返回。
         实际播报的那句话记到消息上，供末尾「重播」按原文再念（见 dshTtsReplayBtn）。 */
      try {
        if (window.MTNodeTts && window.MTNodeTts.onTurnEnd)
          window.MTNodeTts.onTurnEnd(String(msg.content || ""), (spoken) => {
            if (spoken) msg._tts = String(spoken);
          });
      } catch (_) {}
      /* 运行中展开的思考块，落到历史消息后要保持展开 —— 否则一轮结束就「自动藏起来」
         （live 与历史用不同的展开键，重绘即缩回）。 */
      try {
        agentCarryThinkOpenState(st, msg, rk);
      } catch (_) {}
      /* 复杂任务计划：agent 本轮输出计划标记 → 弹窗确认（音效 + 可编辑清单）；
         解析不出来但正文里有明显计划特征（标记写坏 / 漏闭合 / 裸 JSON）→
         记一次「漏弹」，本轮收尾时自动回发纠错指令让它重新生成（见下方 finally） */
      try {
        if (
          !planExecMsg &&
          !st._planExec &&
          typeof planMaybeOffer === "function"
        ) {
          const pm = planParseFromText(msg.content);
          if (pm) planMaybeOffer(st, pm);
          else {
            const miss =
              typeof planMissedDetection === "function"
                ? planMissedDetection(msg.content)
                : "";
            if (miss && planAskedNew) {
              st._planFixAsk = true;
            } else if (miss && planFixMsg) {
              /* 已经自动纠错过一次还是没弹对：不再追发，交给用户 */
              try {
                toast(
                  I18n.t("计划仍未正确生成：请重新发送你的要求，或手动整理任务清单"),
                  "warn",
                );
              } catch (_) {}
            }
          }
        }
      } catch (_) {}
      /* 规划模式跑完：标记「计划待执行」，输入区浮现「▶ 执行计划」 */
      if (planMode) {
        st._planDelivered = true;
        if (agentViewIs(st))
          toast(I18n.t("计划已生成：点击「执行计划」开始实施"), "ok");
      }
    }
  } catch (e) {
    const errMsg = (e && e.message) || String(e);
    st._aiRoundErr = errMsg;
    if (typeof dshIsUserClosedError === "function" && dshIsUserClosedError(e)) {
      st._roundOutcome = "cancelled";
      const rk = "agent:" + st.id;
      const body = agentCleanCancelBody(rk, st._pending);
      if (body.trim() || agentHasRoundOutput(st, rk)) {
        st.messages.push(
          agentRoundMsgTail(
            st,
            { role: "assistant", content: body, at: Date.now(), _interrupted: "cancelled" },
            rk,
          ),
        );
      }
      try {
        userClosedTrace(rk, (e && e.detail) || errMsg);
      } catch (_) {}
    } else if (st._cancelled || isCancelishError(errMsg)) {
      st._roundOutcome = "cancelled";
      const rk = "agent:" + st.id;
      const body = agentCleanCancelBody(rk, st._pending);
      const autoStop =
        typeof dshRunAutoStoppedSinceStart === "function" &&
        dshRunAutoStoppedSinceStart(rk);
      if (autoStop) {
        st.messages.push(
          agentRoundMsgTail(
            st,
            {
              role: "assistant",
              content: body || I18n.t("（已终止）"),
              at: Date.now(),
              _interrupted: "auto-stop",
            },
            rk,
          ),
        );
      } else {
        if (body.trim() || agentHasRoundOutput(st, rk))
          st.messages.push(
            agentRoundMsgTail(
              st,
              { role: "assistant", content: body, at: Date.now(), _interrupted: "cancelled" },
              rk,
            ),
          );
        try {
          userClosedTrace(rk, (e && e.detail) || "");
        } catch (_) {}
      }
    } else {
      st._roundOutcome = "error";
      const rk = "agent:" + st.id;
      const errBody = agentErrorRoundBody(rk, st._pending, errMsg);
      /* 出错收尾保留全部思考、工具、部分正文与分段，并标记 _interrupted 供下一轮恢复上下文 */
      st.messages.push(
        agentRoundMsgTail(
          st,
          {
            role: "assistant",
            content: errBody,
            at: Date.now(),
            _interrupted: "error",
            _interruptErr: errMsg.slice(0, 500),
          },
          rk,
        ),
      );
      toast(I18n.t("智能会话失败：") + errMsg, "err");
    }
  } finally {
    /* 暂停态在这里一次定稿：只有真的收到 done{paused:true} 才算暂停（暂停请求发出去了
       但那一轮恰好正常跑完 = 不算）。■ 终止优先于暂停：用户按停之后又点了终止，
       就不该留下一条「可继续」的暂停态。已写出的正文在上面按现状归档，不重发、不抹字。
       用户在这一轮收尾前已经发了新话（_pauseVacated，见 agentVacatePauseForSend）同理：
       他按发送就等于说不接着跑了，收尾绝不能再把暂停态写回来 —— 否则输入区上方那条
       暂停提示会重新亮起并一直留着，队列被 holdQueue 压住，他刚发的那句话永远发不出去。 */
    const pauseVacated = !!st._pauseVacated;
    st.paused = !!st._roundPaused && !st._cancelled && !pauseVacated;
    st._roundPaused = false;
    st._pausePending = false;
    st._pauseVacated = false;
    const roundOutcome = st._roundOutcome || "ok";
    if ((roundOutcome === "error" || roundOutcome === "cancelled") && !st.paused) {
      if (
        st._liveSid ||
        agentHasRoundOutput(st, "agent:" + st.id) ||
        roundOutcome === "error"
      ) {
        st.interruptedRun = {
          sid: String(st._liveSid || ""),
          sig: String(st._liveSig || ""),
          outcome: roundOutcome,
          err: String(st._aiRoundErr || "").slice(0, 300),
          at: Date.now(),
        };
      }
    } else if (roundOutcome === "ok" && !st.paused) {
      st.interruptedRun = null;
    }
    st.running = false;
    /* 插话的轮末结算（见 agentSteerSettleRound）：本轮既然收尾，「待本轮下一步生效」
       就不可能再成立 —— 必须在下面那次重绘之前收口，队列条与气泡才会一起改口。
       紧跟其后把本轮攒着的插话**一次性落进消息流末尾**（= 本轮答复之后）：
       本轮答复已在上面 push 好，所以它们按时间序排在它后面，落在历史上也不会跑到
       上一段内容中间；随后清空轮作用域，下一次重绘自然把气泡画到历史里的位置。 */
    try {
      agentSteerSettleRound(st);
    } catch (_) {}
    try {
      agentSteerFlushRound(st);
    } catch (_) {}
    /* 收轮：运行中指示的秒数起点一起清掉（running 一落，指示本来就不再显示了；
       留着它会让下一轮开跑前的任何一次 sync 拿上一轮的旧时刻算出离谱的秒数）。 */
    st._liveThinkAt = 0;
    st._cancelled = false;
    /* 轮中增量落盘的定时器随之收掉（正本结果在上面已 push 进 messages，下一次落盘就是完整那份） */
    agentLiveWatchEnd(st);
    /* 简报的轮末定稿（renderer/app-brief-sched.js）：一轮到此定稿，调度器按**这一刻的
       快照**必发一次定稿版（不受中途节流限制），并且只有定稿版写进存档。
       必须在下面的 `st._liveTools = []` **之前**：事实采集要读这一轮的工具结果，
       晚一步就只剩空壳。正常跑完 / 出错 / 用户终止都走这条 finally。
       存档键（该轮末助手消息的时间戳）也在这里记下来：定稿版落地时（最长 20s 后）
       messages 末尾可能已经不是这一轮的答复了，见 agentRoundBriefKeyOf 的说明。 */
    try {
      const rbk = agentRoundBriefKeyOf(st);
      if (rbk) S._roundBriefKey.set(String(st.id), rbk);
    } catch (_) {}
    if (typeof briefSchedRoundDone === "function") briefSchedRoundDone(st, "round-done");
    st._liveTools = [];
    /* 扩展块已随助手消息进历史（上面 push 时由 agentRoundMsgTail 带走），槽位清空 */
    st._webTools = [];
    /* 本轮收尾：live 段的 DOM 缓存一并放开（段已随消息进历史，缓存留着只是占用）。 */
    st._liveBox = null;
    /* 本轮收尾先把界面落定：st.running 一置 false，live 行就不再算「流式尾段」，
       这里立刻重绘一次 —— 最终答复（消息已在上面 push 好）马上按 markdown 落定，
       而不是以未渲染原文的形态留在屏上等 finally 末尾那一帧。旧口径里渲染是
       finally 的最后一句，前面 persist / 侧栏刷新任一步抛错就轮不到它，屏上就停在
       流式原文（用户报的「会话最终答复偶尔未正常渲染 md」）。 */
    try {
      /* 先跑掉排队中的合并帧（否则它会在这一拍之后把旧内容写进新 DOM），再整表重建一次 */
      agentFlushUiFrames();
      if (agentViewIs(st)) renderAgentSession();
    } catch (_) {}
    /* 会话结束：开发节点从运行队列撤下 */
    updateRunQueuePanel();
    const outcome = st._roundOutcome || "ok";
    /* AI 活动收尾：与运行队列看的是同一个结局（ok / cancelled / error），
       放在这一处是为了让三个出口（正常收轮 / 用户终止 / 出错）都走同一条定稿。 */
    agentAiSessionEnd(st, outcome, st._aiRoundErr);
    st._aiRoundErr = "";
    const hasQueued = Array.isArray(st.outbox) && st.outbox.length > 0;
    /* 计划执行被打断：终止 = 用户明确不要这份计划 → 就地永久清除
       （不留 pending 项、不留「▶ 继续执行」，重启后也不会再冒出来） */
    if (outcome === "cancelled") {
      if (st._planExec || st.plan) {
        try {
          if (typeof planDrop === "function") planDrop(st, "cancelled");
          else {
            delete st._planExec;
            st.plan = null;
          }
        } catch (_) {}
        if (agentViewIs(st)) {
          try {
            toast(I18n.t("已终止：本会话的计划清单已清除"), "warn");
          } catch (_) {}
        }
      }
    }
    /* 被「全部终止」打断 → 排队消息留在队列里等用户，不再自动接管发送。
       被「⏸暂停」让位的一轮同理，而且更严格：暂停就是「停在这里等我」，
       排水 / 自愈补发 / 计划续跑全都等用户点「继续」之后再说。
       唯一例外 = 用户已经在本轮收尾前发了新话（pauseVacated）：那一句就是他要的下一步，
       暂停已作废、队列必须照常排出去 —— 否则他会看到「暂停提示还在 + 刚发的话永远不发」。 */
    const holdQueue = (outcome === "cancelled" && !pauseVacated) || !!st.paused;
    /* 会话收尾：清单里没跑完的条目按本轮结局定性（红叉 / 问号）。
       队列里还有下一条要发 → 先不定性，等真正空闲的那轮结束再判。
       暂停的一轮不算终账：待办原样留给「继续」之后的那一轮去收尾。 */
    try {
      if (!st.paused && (!hasQueued || outcome === "cancelled"))
        agentFinalizeTodos(st, outcome);
    } catch (_) {}
    if (S.thinking) delete S.thinking["agent:" + st.id];
    /* 本轮结束 = AI 这一轮真有产出：在这里收口刷一次「最后对话时间」
       （本轮跑的过程中工具事件 / 流式片段一律不刷，左栏不会一边跑一边翻），
       侧边栏相对时长随之更新。 */
    await agentTouchSession();
    renderAgentSessionSidebar();
    /* 只在当前查看本会话时重绘会话区;否则仅刷新侧边栏运行状态,不打扰其他会话视图 */
    if (agentViewIs(st)) renderAgentSession();
    syncAgentTaskFromSession(st.id);
    endSaveNodeHold();
    /* 本轮真正结束 → 自动发送排队中的下一条消息 */
    /* 计划续跑只对「计划执行器自己那一轮」生效：用户手动发的一轮跑完绝不自动接着跑计划
       （否则就会出现「开头突然执行不想干的旧计划」）。手动那一轮之后计划停在面板上，
       要接着跑只能由用户点「▶ 继续执行」。 */
    try {
      if (
        planExecMsg &&
        !hasQueued &&
        !holdQueue &&
        !st._cancelled &&
        st._planExec &&
        st.plan &&
        /* 本轮所属的那一次执行仍然活着才续跑：用户中途「继续执行」另起一轮、
           或这份计划已被终止 / 清除，旧轮次的收尾一律闭嘴。 */
        String(st._planExec.runId || "") === String(opts.planRunId || "") &&
        typeof planCursorOwned === "function" &&
        planCursorOwned(st) &&
        typeof planExecContinue === "function"
      )
        planExecContinue(st);
    } catch (_) {}
    /* 快速热修：模型本轮仍交了一份计划块（见 app-plan.js 的 planMaybeOffer —— 那里不弹窗，
       只挂标记）→ 在这里直接按清单开跑。放在这一处是因为 st.running 刚在上面复位：
       早一步启动，planExecContinue 会判「会话忙」把计划就地收掉。 */
    try {
      if (
        st._planHotfixGo &&
        !planExecMsg &&
        !st._cancelled &&
        !hasQueued &&
        !holdQueue &&
        typeof planHotfixAutoStart === "function"
      ) {
        const hotfixPlan = st._planHotfixGo;
        st._planHotfixGo = null;
        planHotfixAutoStart(st, hotfixPlan);
      }
    } catch (_) {}
    /* ---------- 计划漏弹自愈（模型生成失误的自动纠错） ----------
       本轮按要求本该弹「计划确认」，却因为标记写坏 / 漏闭合 / 没包标记而没弹 →
       自动回发一条纠错指令，让模型按契约重新生成一次。触发条件在这里一次凑齐：
         · 只认「用户亲口那一轮」（自愈轮与计划执行轮都不参与，结构上不可能连环）；
         · 本轮正常结束（被终止 / 出错 = 用户已改口，不抢他的下一步）；
         · 没有排队的用户消息（有就给用户让路，绝不插队）；
         · 配额 PLAN_FIX_MAX_ROUNDS（默认 1 次，仍失败只提示，见上面的收尾）。
       必须等 st.running 已经是 false 才发：否则 agentSessionSend 会判成"会话忙"
       把这条塞进发送队列，用户会看到一条自己没打过的排队消息。 */
    try {
      if (st._planFixAsk) {
        st._planFixAsk = false;
        const cap =
          typeof PLAN_FIX_MAX_ROUNDS === "number" ? PLAN_FIX_MAX_ROUNDS : 1;
        if (
          !planFixMsg &&
          !hasQueued &&
          !holdQueue &&
          outcome === "ok" &&
          (Number(st._planFixRounds) || 0) < cap &&
          /* 会话被用户中途删掉 → 不追发（否则 agentSessionSend 只会回一句
             「所属会话已不存在，计划已停止」，凭空多出一条看不懂的提示） */
          (typeof agentSessionById !== "function" || !!agentSessionById(st.id)) &&
          typeof planFixDirective === "function"
        ) {
          st._planFixRounds = (Number(st._planFixRounds) || 0) + 1;
          try {
            if (agentViewIs(st))
              toast(I18n.t("检测到计划未弹出，已自动要求重新生成一次"), "warn");
          } catch (_) {}
          await agentSessionSend(planFixDirective(), {
            sessionId: st.id,
            _planFix: true,
          });
        }
      }
    } catch (_) {}
    /* ---------- 长时自治 · 自动续跑（renderer/app-longrun.js） ----------
       用户已确认的口径：会话内自动续跑，以目标达成为准、自检判停；不自动中断、
       不弹卡（时间 / 轮数 / 开销只做累计小字），只在命中安全上限时停下告知。
       续跑不抢用户的下一步：只在「本轮正常结束 + 没有排队消息 + 没被暂停/终止」
       时才追轮；发的是「自检 + 续跑」指令（先对照目标自查，再决定继续还是收工）。 */
    try {
      if (
        window.LongRun &&
        typeof window.LongRun.afterRound === "function" &&
        !hasQueued &&
        !holdQueue &&
        !planFixMsg
      ) {
        await window.LongRun.afterRound(st, outcome);
      }
    } catch (_) {}
    if (!holdQueue) agentDrainQueue(st);
  }
}

/* ═══════════ 会话 / 助手输入框的内嵌图像（正文一行 ![名称](绝对路径) + 胶囊条） ═══════════
   为什么不把输入框换成富文本：这两只 <textarea> 的取值 / 草稿 / 队列 / 斜杠命令 /
   Enter 发送全挂在 .value 上（app-boot.js），换成 contenteditable 等于把这些链全改一遍。
   所以「内嵌图」在这里就是正文里的一行 Markdown，能力全部复用共享模块
   （renderer/app-inline-img.js 的 textarea 版）：粘贴 / 拖入 → 在光标处插一行
   ![名称](绝对路径)，正文里那一行就是唯一真源 —— 发送、草稿、命令都原样走老路。

   两条来源，两条落盘口径（与画布 / 审阅同一套）：
     · 资源管理器拖入 / 从浏览器复制图片文件：有本机路径 → 直接引用那个绝对路径（不复制文件）；
     · 剪贴板截图（window.api.clipboardReadImage）：只有 base64、没有路径 → 先落盘成真文件
       （优先会话 / 助手的工作目录下的 .mtnode-input/，没有工作目录退回数据目录 chat-input/），
       再引用落出来的绝对路径 —— 绝不写一行指向不存在文件的引用（模型读不到、图也显示不出来）。

   胶囊条 = 正文里图行的「所见即所得」投影：一枚胶囊对一行（#行号 + 缩略图 + 文件名 + ✕），
   点胶囊把光标定位并选中正文那一行，✕ 删掉整行。渲染是幂等的（按正文签名比对），
   所以挂在既有重绘点（paintAgentSendState / renderAssistPanel）上，切会话、
   恢复草稿、发完清空都能同步，不需要另加监听。 */
const CHAT_IMG_SPECS = [
  /* ws：落盘目录的基准（现取 —— 切会话 / 换工作目录后仍然正确） */
  { id: "agentInput", ws: () => agentRunWorkspace(agentSessionState()) },
  { id: "assistInput", ws: () => assistDisplayWorkspace() },
];

function chatImgModule() {
  return window.MTInlineImg || null;
}
function chatImgInput(spec) {
  const el = document.getElementById(spec.id);
  return el && /^textarea$/i.test(el.tagName || "") ? el : null;
}
/* 落盘目录：工作目录下 .mtnode-input/（相对路径的基准就在旁边，模型也读得到） */
function chatImgDirFor(ws) {
  const base = String(ws || "").trim();
  if (!base) return "";
  return joinPath(base, ".mtnode-input");
}
/* base64 → 字节（file:writeBytes 只认字节，字符串会被当 utf8 写坏）。
   先归一 data URL 前缀：来源可能是整条 data:image/png;base64,…（FileReader 的形态），
   直接 atob 会抛 InvalidCharacterError —— 表现就是「图片落盘失败，无法插入」。
   stripDataUrl 是共享模块的同一份口径（模块没就绪时本地兜一道，绝不写坏字节）。 */
function chatImgBytes(b64) {
  const m = chatImgModule();
  const raw =
    m && typeof m.stripDataUrl === "function"
      ? m.stripDataUrl(b64)
      : String(b64 || "").replace(/^data:[^,]*,/, "");
  const bin = atob(raw);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
/* 共享模块的 saveBase64 钩子：把「没有本机路径」的图片来源落成一张真文件。
   命名 paste-<时间戳36进制>.<ext>；同一毫秒多张也不会重名。失败回 null（模块自己提示）。 */
async function chatImgWriteBase64(picked, wsGetter) {
  const ext =
    String((picked && picked.ext) || ".png").replace(/^\./, "").toLowerCase() || "png";
  let dir = "";
  try {
    dir = chatImgDirFor(wsGetter ? wsGetter() : "");
  } catch (_) {
    dir = "";
  }
  if (!dir) {
    /* 没设工作目录：退回应用数据目录（绝不落应用安装目录，见 AGENTS.md 数据纪律） */
    try {
      const r = await window.api.dataGetRoot();
      if (r && r.ok && r.path) dir = joinPath(String(r.path), "chat-input");
    } catch (_) {
      dir = "";
    }
  }
  if (!dir) return null;
  const dest = joinPath(dir, "paste-" + Date.now().toString(36) + "." + ext);
  try {
    const w = await window.api.fileWriteBytes(dest, chatImgBytes(picked && picked.base64));
    if (w && w.ok === false) return null;
  } catch (_) {
    return null;
  }
  /* 名称 = 图行里的「名称」：剪贴板位图（截图）统一叫「截图」，
     来源是图片文件时用原文件名（剥掉扩展名） */
  const nm = String((picked && picked.name) || "")
    .replace(/\.[^.\\/]+$/, "")
    .trim();
  const generic = !nm || /^(screenshot|image|blob|clipboard|untitled)$/i.test(nm);
  return { path: dest, alt: generic ? I18n.t("截图") : nm };
}
/* 输入框上方的胶囊条容器：会话 = .agent-composer-card 之前（chips 之下、卡片之上）；
   助手 = .assist-input-row 之前。输入区被搬到应用开发页时容器随它一起走，
   所以复用判据是「容器自己还在文档里」而不是「锚点还在不在」。 */
function chatImgStripEl(ta) {
  if (ta._iiStrip && ta._iiStrip.isConnected) return ta._iiStrip;
  const card = ta.closest(".agent-composer-card") || ta.closest(".assist-input-row");
  const host = card ? card.parentElement : ta.parentElement;
  if (!host) return null;
  const box = document.createElement("div");
  box.className = "ii-line-chips";
  box.hidden = true;
  if (card) host.insertBefore(box, card);
  else host.appendChild(box);
  ta._iiStrip = box;
  return box;
}
/* 点 / 删之前按当前正文重算一次：「同一行」的偏移（胶囊是按某一帧正文画的；
   正文若从别的路径变过，拿旧偏移去选 / 去删就会动到别的行）。找不到 = 那行已经没了。 */
function chatImgLineNow(ta, l) {
  const m = chatImgModule();
  if (!m || !ta || !l) return null;
  const lines = m.imgLines(ta.value);
  let hit = lines.find((x) => x.start === l.start && x.ref === l.ref);
  if (!hit) hit = lines.find((x) => x.n === l.n && x.ref === l.ref);
  if (!hit) hit = lines.find((x) => x.ref === l.ref);
  return hit || null;
}
/* 点胶囊：光标进正文那一行并整行选中（「一一对应」看得见） */
function chatImgLineFocus(ta, l) {
  const now = chatImgLineNow(ta, l);
  if (!now) return;
  try {
    ta.focus();
    ta.setSelectionRange(now.start, now.end);
  } catch (_) {}
}
/* ✕：删掉整行（连同它独占的那个换行），删完派一次 input 事件让既有监听同步
   （发送键态 / 斜杠候选 / 胶囊条自己都挂在 input 上，不必到处加钩子） */
function chatImgLineRemove(ta, l, spec) {
  const now = chatImgLineNow(ta, l);
  if (!now) {
    /* 正文已经不是画胶囊时那一帧了：只把胶囊条按现正文重画，绝不按旧偏移乱删 */
    if (spec) chatImgStripRender(spec, ta);
    return;
  }
  const v = String(ta.value || "");
  let s = now.start;
  let e = now.end;
  if (v.slice(e, e + 1) === "\n") e++;
  else if (v.slice(s - 1, s) === "\n") s--;
  ta.value = v.slice(0, s) + v.slice(e);
  try {
    ta.setSelectionRange(s, s);
  } catch (_) {}
  try {
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  } catch (_) {}
  /* 「删除图」：这一行没了 → 本功能落的图若别处（会话消息 / 画布节点 / 其它输入框）
     一处引用都没有，就随这次删除回收（去抖一轮，连着删几张只跑一次）。 */
  chatImgGcSoon([now.ref]);
}
/* 胶囊条渲染（幂等：正文签名没变就不动 DOM，流式重绘期间不会被反复重建） */
function chatImgStripRender(spec, ta) {
  const m = chatImgModule();
  if (!m || !ta || !ta.isConnected) return;
  const lines = m.imgLines(ta.value);
  const box = chatImgStripEl(ta);
  if (!box) return;
  const sig = spec.id + "|" + lines.map((l) => l.n + ":" + l.ref).join("\n");
  if (box._iiSig === sig) return;
  box._iiSig = sig;
  box.innerHTML = "";
  box.hidden = !lines.length;
  if (!lines.length) return;
  for (const l of lines) {
    const chip = document.createElement("div");
    chip.className = "ii-line-chip";
    chip.title =
      I18n.t("第 ") +
      l.n +
      I18n.t(" 行 · 点击预览大图 · 双击定位到正文里的这一行") +
      "\n" +
      l.ref;
    /* 预览源（本次需求）：本机绝对路径优先（灯箱走 pathToFileURL），
       其次是已经能直接显示的 url（file:/// / http(s) / data:）—— 相对引用两者都没有。 */
    const previewPath = m && typeof m.localPathOfRef === "function" ? m.localPathOfRef(l.ref) : "";
    const previewSrc = previewPath || l.url || "";
    /* 缩略图：本机绝对路径 / file:/// 直接显示；相对引用没有基准目录 → 退回图标 */
    const thumb = document.createElement(l.url ? "img" : "span");
    thumb.className = "ii-line-chip-thumb";
    if (l.url) {
      thumb.src = l.url;
      thumb.alt = l.alt || "";
      thumb.loading = "lazy";
      if (typeof openImageLightbox === "function")
        thumb.onclick = (ev) => {
          ev.stopPropagation();
          openImageLightbox(previewSrc, l.alt || m.baseName(l.ref) || I18n.t("预览图像"));
        };
    } else {
      thumb.textContent = "🖼";
    }
    chip.appendChild(thumb);
    const idx = document.createElement("b");
    idx.className = "ii-line-chip-idx";
    idx.textContent = "#" + l.n; /* 与正文行号一一对应 */
    chip.appendChild(idx);
    const nm = document.createElement("span");
    nm.className = "ii-line-chip-name";
    /* 显示正文里那个「名称」（与 ![名称](路径) 逐字对应），没有才退回文件名 */
    nm.textContent = l.alt || m.baseName(l.ref) || "";
    chip.appendChild(nm);
    const x = document.createElement("button");
    x.type = "button";
    x.className = "ii-line-chip-x";
    x.textContent = "✕";
    x.title = I18n.t("从正文里删掉这一行");
    x.onclick = (ev) => {
      ev.stopPropagation();
      chatImgLineRemove(ta, l, spec);
    };
    chip.appendChild(x);
    /* 整枚胶囊 = 预览大图（本次需求：图小不好点，缩略图太小；定位到正文那一行改双击）。
       预览口径：本机绝对路径 / http(s) / data: 都交给灯箱；相对引用没有基准目录、
       也拿不到本机文件 —— 退回「定位正文那一行」并给一句为什么。 */
    /* 整枚胶囊 = 预览大图（本次需求：缩略图太小不好点）；**双击**才定位到正文那一行。
       单 / 双击靠一枚短定时器分开：第一次点击不立刻开灯箱（否则灯箱一盖，
       第二次点击就落在灯箱上，双击永远到不了胶囊）。 */
    let saClickTimer = 0;
    chip.onclick = () => {
      if (saClickTimer) {
        clearTimeout(saClickTimer);
        saClickTimer = 0;
        chatImgLineFocus(ta, l);
        return;
      }
      saClickTimer = setTimeout(() => {
        saClickTimer = 0;
        if (previewSrc && typeof openImageLightbox === "function") {
          openImageLightbox(previewSrc, l.alt || m.baseName(l.ref) || I18n.t("预览图像"));
          return;
        }
        chatImgLineFocus(ta, l);
        if (typeof toast === "function")
          toast(I18n.t("这张图是相对引用，没有本机路径，无法预览（双击可定位到正文那一行）"), "warn");
      }, 220);
    };
    box.appendChild(chip);
  }
}
/* 绑定 + 刷新（幂等）：挂在既有重绘点上，每轮只做一次签名比对 */
function chatInlineImgTick() {
  const m = chatImgModule();
  if (!m || typeof m.bindTextarea !== "function") return;
  for (const spec of CHAT_IMG_SPECS) {
    const ta = chatImgInput(spec);
    if (!ta) continue;
    /* 「清空框」判据用：这一帧正文里有哪几张图（绑定那一刻先按现值定一次） */
    if (!Array.isArray(ta._iiChipRefs))
      ta._iiChipRefs = m.imgLines(ta.value).map((l) => l.ref);
    m.bindTextarea(ta, {
      /* 目标：直接引用本机绝对路径（没有事实库、也不复制文件；正文写的就是绝对路径） */
      target: () => ({
        kind: "path",
        name: "",
        saveBase64: (picked) => chatImgWriteBase64(picked, spec.ws),
      }),
      /* 插入成功：派一次 input 事件（发送键态 / 胶囊条都随它同步），并直接刷一次胶囊条 */
      onInserted: () => {
        try {
          ta.dispatchEvent(new Event("input", { bubbles: true }));
        } catch (_) {}
        chatImgStripRender(spec, ta);
      },
      onChanged: () => {
        chatImgStripRender(spec, ta);
        /* 「清空框」= 输入框里原本有图，这一次改动把最后一张图也去掉了：
           记下那几张，交给回收判定（还在会话消息 / 画布里的照旧保留）。 */
        const before = ta._iiChipRefs || [];
        const now = m.imgLines(ta.value).map((l) => l.ref);
        ta._iiChipRefs = now;
        const lost = before.filter((r) => now.indexOf(r) < 0);
        if (lost.length && !now.length) chatImgGcSoon(lost);
      },
    });
    chatImgStripRender(spec, ta);
  }
}

/* ═══════════ 输入框内嵌图的无引用回收（删图 / 清空框 / 删会话） ═══════════
   候选 = 本功能自己落盘的那一类图（<工作区>/.mtnode-input/、数据目录 chat-input /
        devnode-input 下的 paste-<时间戳36进制>.<ext>，见共享模块 isChatInputImage）。
   引用 = 现存的每一处：全部会话的消息 / 草稿 / 发件箱、画布节点任何字段（登记表不算）、
        两只输入框与开发草稿框的当前正文、**全部会话的批注正文**（见下面 annosImgRefs）。
   从资源管理器拖进来的图是用户自己的文件（正文按绝对路径引用那条原文件），
   目录与命名两条都不合 → 从不进候选集，永不被本功能删。 */
/* 批注正文里的图（真源 = renderer/app-annotate.js 的 SessionAnnotate.imgRefs）：
   批注框插图与输入框插图落在同一个目录、同一套命名（app-annotate.js 的 annoImgSaveBase64
   就复用 chatImgWriteBase64），所以回收判据必须把批注一起算成引用 —— 否则「只有批注里
   用着」的那张图会被判成无人引用。
     · sid 省略 = 全部会话批注（引用侧，chatImgRefs 并入它）；
     · 给 sid    = 这条会话自己的批注（候选侧，删会话时那些图才有机会被回收）。 */
function annosImgRefs(sid) {
  const a = typeof window !== "undefined" ? window.SessionAnnotate : null;
  if (!a || typeof a.imgRefs !== "function") return [];
  try {
    const out = sid == null ? a.imgRefs() : a.imgRefs(String(sid || ""));
    return Array.isArray(out) ? out : [];
  } catch (_) {
    return [];
  }
}
/* 批注表按会话懒加载：删盘前先等一轮预取把它读齐（SessionAnnotate.imgRefsReady）。
   拿不到 / 没读齐 → false，这一轮一律不删 —— 宁可留一张孤儿图，也绝不误删别人还在
   引用的图（没打开过的会话，它批注里引着的图在内存里还看不见）。 */
function annosImgRefsReady() {
  const a = typeof window !== "undefined" ? window.SessionAnnotate : null;
  if (!a || typeof a.imgRefsReady !== "function") return Promise.resolve(true);
  return Promise.resolve(a.imgRefsReady()).then(
    (ok) => ok !== false,
    () => false,
  );
}
/* 全部会话（含归档）里出现过的内嵌图路径 */
function chatImgSessionRefs(out) {
  const m = chatImgModule();
  const list = (typeof agentSessions === "function" ? agentSessions() : S.agentSessions) || [];
  if (!m || typeof m.imgRefsIn !== "function") return out;
  for (const st of list) {
    if (!st) continue;
    out.push(
      ...m.imgRefsIn({
        messages: st.messages || [],
        draft: st._draft || st.draft || "",
        outbox: st.outbox || [],
      }),
    );
  }
  return out;
}
/* 一个会话里的内嵌图（删会话时拿它当候选：消息 + 未发的草稿 + 它的批注正文）。
   批注那一条必须在会话被摘掉之前取：一删，批注文件与内存里那份表都没了，
   它引着的图就再也没人替它进候选集（别处还引用 → 由引用判据保命）。 */
function chatImgSessionCandidates(st) {
  const m = chatImgModule();
  if (!st || !m || typeof m.imgRefsIn !== "function") return [];
  return [
    ...m.imgRefsIn({
      messages: st.messages || [],
      draft: st._draft || st.draft || "",
      outbox: st.outbox || [],
    }),
    ...annosImgRefs(st.id),
  ];
}
/* 现存的每一处引用（画布 + 全部会话 + 输入框 / 草稿框当前正文 + 全部会话的批注正文） */
function chatImgRefs() {
  const m = chatImgModule();
  const out = [];
  if (!m || typeof m.imgRefsIn !== "function") return out;
  for (const spec of CHAT_IMG_SPECS) {
    const ta = chatImgInput(spec);
    if (ta) out.push(...m.imgRefsIn(String(ta.value || "")));
  }
  /* 开发节点草稿框（同一个 mtDialogForm 宿主，正文框是 textarea.mt-form-input）：
     弹窗里当前草稿写着的图同样算在用（草稿本身随节点落盘，见 node.devDraft） */
  try {
    for (const ta of document.querySelectorAll("textarea.mt-form-input"))
      out.push(...m.imgRefsIn(String(ta.value || "")));
  } catch (_) {}
  /* 画布节点（正文框引用同一张图时也算在用；登记表不算引用，与画布侧同一口径） */
  if (typeof S !== "undefined" && S.wf && Array.isArray(S.wf.nodes))
    out.push(...m.imgRefsIn({ nodes: S.wf.nodes }, { skipKeys: ["inlineImgs"] }));
  /* 全部会话的批注正文（批注图与输入框的图同目录、同命名，必须算引用）。
     这里是同步读的那一份：盘上还没读进内存的会话由 chatImgGc 先用
     annosImgRefsReady 等齐；画布侧的 collectInlineImgRefs 只是顺手并一份近似集
     （画布候选集是 assets/<wfId>/ 下的图，与这里的 .mtnode-input / chat-input 不重叠）。 */
  out.push(...annosImgRefs());
  return chatImgSessionRefs(out);
}
/* 回收一批候选：只留本功能自己的图（目录 + 命名两条），再与全部引用比对，没引用才删盘。
   删盘由主进程校验（chat-input:deleteImages），目录 / 命名不合规一律 skipped。 */
async function chatImgGc(paths, opts) {
  const m = chatImgModule();
  const api = typeof window !== "undefined" ? window.api : null;
  const empty = { removed: [], skipped: [] };
  if (!m || typeof m.isChatInputImage !== "function" || typeof m.orphanImages !== "function")
    return empty;
  if (!api || typeof api.chatInputDeleteImages !== "function") return empty;
  const cands = (paths || []).filter((p) => m.isChatInputImage(p));
  if (!cands.length) return empty;
  /* 先等批注表读齐：没打开过的会话在内存里是空表，它批注里引着的图在引用集里还看不见，
     这时候判「无人引用」就可能删掉别人还在用的图 → 读不齐就这一轮不删。 */
  const annosOk = await annosImgRefsReady();
  if (!annosOk) return empty;
  const orphans = m.orphanImages(cands, chatImgRefs());
  if (!orphans.length) return empty;
  let r = null;
  try {
    r = await api.chatInputDeleteImages(orphans);
  } catch (_) {
    r = null;
  }
  const removed = (r && r.removed) || [];
  if (removed.length && !(opts && opts.quiet))
    toast(I18n.t("已从磁盘删除 ") + removed.length + I18n.t(" 个无引用图片"), "ok");
  return { removed, skipped: (r && r.skipped) || [] };
}
/* 去抖回收（300ms）：候选先攒着，连删多张 / 清空框只跑一轮 */
let _chatImgGcTimer = null;
let _chatImgGcPending = [];
function chatImgGcSoon(paths) {
  for (const p of paths || []) if (p) _chatImgGcPending.push(p);
  if (!_chatImgGcPending.length) return;
  if (_chatImgGcTimer) clearTimeout(_chatImgGcTimer);
  _chatImgGcTimer = setTimeout(() => {
    _chatImgGcTimer = null;
    const list = _chatImgGcPending;
    _chatImgGcPending = [];
    Promise.resolve(chatImgGc(list)).catch(() => {});
  }, 300);
}
/* 删会话（或删节点带走的会话）后回收它的内嵌图：候选来自那条会话自己，
   而它已从列表摘掉 → 引用集合天然不含它，还剩谁引用就保留给谁。 */
function chatImgGcForSessions(sessions) {
  const paths = [];
  for (const st of sessions || []) paths.push(...chatImgSessionCandidates(st));
  if (paths.length) chatImgGcSoon(paths);
}

/* ═══════════ 输入框自适应高度 + 拖上边框（renderer/app-grow-input.js） ═══════════
   口径（用户已确认的共识，改行为先看模块头注释）：
     · 默认 = 各自 CSS 里的最低高度（会话 / 助手都是两行），不因上次内容变高；
     · 文字变多自动增高，封顶 = min(宿主可视高 × 60%, 宿主可视高 − 120px)，再高框内滚动；
     · 上边框整条可拖（6px 感应区，光标 ns-resize）：下限 = 最低值，
       上限 = 宿主可视高 − 120px；双击 / Home 回到最低；窗口变小自动夹紧；
     · 手拖高度 = 基线，自动增高只在文字需要时往上撑，删字回落到基线；
     · 记忆：会话 #agentInput 按会话记（localStorage，重启仍在），助手不记忆；
     · 发送清空 → 回落到基线（模块的 250ms 兜底比对能跟上程序化清空）。
   宿主：会话面板 .agent-body（输入区被搬到应用开发页时是 .apps-dev-conv），
        助手栏 .assist-pane —— 都选「高度稳定、由内部让位」的容器。 */
function bindGrowInputs() {
  const g = typeof window !== "undefined" ? window.MTGrowInput : null;
  if (!g || typeof g.attach !== "function") return;
  const agent = document.getElementById("agentInput");
  if (agent) {
    try {
      g.attach(agent, {
        hosts: [".agent-body", ".apps-dev-conv", ".agent-main"],
        /* 按会话记：切会话即换 key（换完由 renderAgentSession 回填草稿那一笔之后 rekey） */
        keyOf: () => {
          try {
            const st =
              typeof agentSessionState === "function" ? agentSessionState() : null;
            return "session." + ((st && st.id) || "none");
          } catch (_) {
            return "session.none";
          }
        },
      });
    } catch (_) {}
  }
  const assist = document.getElementById("assistInput");
  if (assist) {
    try {
      g.attach(assist, { hosts: [".assist-pane"] });
    } catch (_) {}
  }
}
try {
  bindGrowInputs();
} catch (_) {}

