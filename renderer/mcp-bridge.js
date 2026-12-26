/**
 * MTNode MCP · 渲染层执行桥
 *
 * 主进程 MCP 服务端（mcp-server.js）把客户端调用推成 {id, sessionId, clientId, op, params, write}
 * 帧（webContents.send('mcp:event')），这里负责把它接到**既有的宿主执行路径**上：
 *   op=get/edit/app/vision → handleCanvasEvent（与自家 Agent 同一套确认 / 准入 / 落盘逻辑）
 *   op=db                  → handleDbToolEvent（找本轮画布上挂着的数据库副本节点）
 *   op=facts               → handleAiFactsToolEvent（本画布 ai-facts.json）
 *   op=asset               → handleAssetToolEvent（素材库 / 窗口截图）
 *   op=canvasList/skillList/skillBody → 只读资源
 * 回执经 window.api.mcpInteract 回主进程。
 *
 * 三条纪律：
 *   1) 画布真源只在渲染层：这里不改画布文件、不另写一套执行器。
 *   2) 一次连接同一时刻只有一笔写（主进程已排队，这里再按 runKey 把写入串起来）。
 *   3) 第三方连接的画布写**按首次连接授权生效**（共识），不再逐笔弹确认框 ——
 *      确认状态放在 S._mcpAuthorized，由本桥在每次调用前后开关，绝不常驻。
 *
 * 多画布：MCP 用 canvas 参数（id / 精确名称）选目标；解析结果经 runCtx.canvasTarget
 *   交给 canvasTargetWf()（app.js），于是「用户正开着别的画布」也不会改错图。
 */
"use strict";

(function () {
  /** 每次调用允许的最长等待（主进程另有 15 分钟上限，这里只是保险） */
  const MCP_CALL_TIMEOUT_MS = 15 * 60 * 1000;

  /** runKey 前缀：与自家会话 / 节点 / 助手的 runKey 命名空间分开，绝不撞车 */
  const RUN_PREFIX = "mcp:";

  /** 会话族（mtnode_session_*）：由 renderer/app-session-bridge.js 执行。
   *  它们**不**走 canvas 那条「第三方已授权」通道 —— 审批与画布确认必须仍由人给。 */
  const OP_SESSION = {
    sessionList: true,
    sessionRead: true,
    sessionWatch: true,
    sessionCreate: true,
    sessionSend: true,
    sessionSteer: true,
    sessionStop: true,
    sessionModel: true,
    sessionApproval: true,
    sessionModels: true,
    sessionState: true,
  };

  let seq = 0;

  function nextRunKey(sessionId) {
    seq += 1;
    return RUN_PREFIX + String(sessionId || "anon") + ":" + seq;
  }

  function reply(id, result, error) {
    try {
      return window.api
        .mcpInteract({ id, result: result === undefined ? null : result, error: error || undefined })
        .catch(() => {});
    } catch (_) {
      return Promise.resolve();
    }
  }

  /** 带超时的等待：既有的 canvasConfirm* 回执只认 window.api.dshInteract 的 kind，
   *  所以 MCP 帧的收口走 handleCanvasEvent 里的 mcpFrameSettle（见 app-nodes.js）。 */
  function withTimeout(promise, what, ms) {
    const limit = Number(ms) > 0 ? Number(ms) : MCP_CALL_TIMEOUT_MS;
    let timer = null;
    const guard = new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(what + "：渲染层处理超时（" + Math.round(limit / 1000) + "s）")),
        limit,
      );
    });
    return Promise.race([promise, guard]).finally(() => clearTimeout(timer));
  }

  /* ── 画布目标解析 ─────────────────────────────────────────────────────── */

  /** 「当前 / 前台画布」的显式写法：MCP 侧路由参数 canvas 用它们就是「不用解析」。
   *  以前只认空串与 "current"，外部客户端想明说「就是前台那张」只能省略 —— 省略与
   *  「名字恰好是空」分不开，也不好写进生成的调用参数里。 */
  const FOCUS_ALIASES = { current: 1, focus: 1, active: 1, foreground: 1, "当前": 1, "前台": 1 };

  /** 全部画布（id / 名字 / 节点数）：以主进程 workflow:list 为准。
   *  为什么必须问主进程：以前只看 S.wfs —— 而 S.wfs 在渲染层根本不存在（全仓只有这里引用它），
   *  于是清单恒等于「前台那一张」，外部客户端指第二张画布一律「找不到画布」（真机实测缺点）。
   *  wfList 失败才回退到内存里已知的那张（宁可少列，也不谎称有）。 */
  async function canvasIndex() {
    const cur = typeof currentVisibleWf === "function" ? currentVisibleWf() : S.wf;
    let list = [];
    try {
      list = (await window.api.wfList()) || [];
    } catch (_) {
      list = [];
    }
    const out = [];
    const seen = new Set();
    for (const w of list.concat(cur ? [cur] : [])) {
      if (!w || !w.id || seen.has(w.id)) continue;
      seen.add(w.id);
      out.push(w);
    }
    return out;
  }

  /** 画布对象：内存里的活对象优先（前台 / 当前 / 袋中），否则按 id 从磁盘载入并入袋。
   *  真源是 app.js 的 wfOfCanvasIdForRun（会话「所属画布」同一个入口）—— 换画布这件事
   *  只有一份实现：直接拿 workflow:list 的元信息充数会把「节点数」当成节点数组用。
   *  @param {object} hit workflow:list 里的一条（id / name / 节点数） */
  async function wfObjectById(hit) {
    const key = String((hit && hit.id) || "").trim();
    if (!key) return null;
    const cur = typeof currentVisibleWf === "function" ? currentVisibleWf() : S.wf;
    if (cur && String(cur.id) === key) return cur;
    if (S.wf && String(S.wf.id) === key) return S.wf;
    const bag = S.wfBag && S.wfBag[key];
    if (bag && String(bag.id) === key) return bag;
    if (typeof wfOfCanvasIdForRun === "function") return await wfOfCanvasIdForRun(key);
    /* 桥被单独加载（冒烟 / 测试桩）时没有载入器：退回清单里那一条本身，不硬造节点数组 */
    return hit || null;
  }

  /** canvas 参数：空 / current / focus = 当前画布（返回 null，交给既有口径）；否则解析成
   *  **画布对象**（带 nodes / wires）。支持 id、精确名称、唯一名称前缀。 */
  async function resolveWf(ref) {
    const raw = String(ref || "").trim();
    if (!raw || FOCUS_ALIASES[raw.toLowerCase()]) return null;
    const cur = typeof currentVisibleWf === "function" ? currentVisibleWf() : S.wf;
    if (cur && (String(cur.id) === raw || String(cur.name || "") === raw)) return cur;
    const list = await canvasIndex();
    const brief = (w) => String(w.name || "") + "（" + String(w.id) + "）";
    let hit = list.find((w) => String(w.id) === raw);
    if (!hit) {
      const byName = list.filter((w) => String(w.name || "") === raw);
      if (byName.length === 1) hit = byName[0];
      else if (byName.length > 1)
        throw new Error(
          "画布名有歧义（" + raw + "）：" + byName.map(brief).join("、") +
            "；请改用画布 id（资源 mtnode://canvases 或 mtnode_app 的 list_workflows 有清单）。",
        );
    }
    if (!hit) {
      const pre = list.filter((w) => String(w.name || "").indexOf(raw) === 0);
      if (pre.length === 1) hit = pre[0];
      else if (pre.length > 1)
        throw new Error(
          "画布名前缀有歧义（" + raw + "）：" + pre.map(brief).join("、") +
            "；请改用完整名称或画布 id。",
        );
    }
    if (!hit) {
      const names = list.slice(0, 12).map(brief).join("、");
      throw new Error(
        "找不到画布：" + raw + "（本机现有 " + list.length + " 张：" + (names || "无") +
          (list.length > 12 ? "…" : "") +
          "；省略 canvas 或传 current 表示当前打开的那张；完整清单见资源 mtnode://canvases）",
      );
    }
    const wf = await wfObjectById(hit);
    if (!wf)
      throw new Error(
        "画布读不出来：" + brief(hit) + "（主进程没能载入这张图的节点数据；先把它切到前台或确认文件没被删）",
      );
    return wf;
  }

  /** 画布内容版本：读一次拿 contentHash（与自家 Agent 的乐观并发同一真源）。 */
  async function contentHashOf(wf) {
    const snap = await runAgainstWf(wf, () =>
      canvasSnapshotFull({ detail: "minimal" }, { wf: wf, restrict: false }),
    );
    return String((snap && snap.contentHash) || "");
  }

  /* ── 各 op 的落地 ─────────────────────────────────────────────────────── */

  async function mcpHandleCanvas(frame, runKey) {
    const p = Object.assign({}, frame.params || {});
    const ref = String(p.canvas || "").trim();
    delete p.canvas;
    const baseHash = String(p.baseHash || "").trim();
    delete p.baseHash;
    const op = String(frame.op || "get");
    const target = ref ? await resolveWf(ref) : null;
    const activeWf = target || (typeof currentVisibleWf === "function" ? currentVisibleWf() : S.wf);
    const runKeyOfFrame = runKey;

    const ex = window.MTNodeMcpExtra;
    const prep =
      op === "edit" && ex && typeof ex.prepareCanvasEdit === "function"
        ? ex.prepareCanvasEdit(activeWf, p)
        : null;
    const editParams = prep ? prep.editParams : p;

    const run = () =>
      handleCanvasEvent(
        { id: frame.id, sessionId: frame.sessionId, op: op, params: editParams, database: editParams.database },
        {
          runKey: runKeyOfFrame,
          sessionId: frame.sessionId,
          wf: activeWf,
          canvasTarget: target,
          mcpFrameSettle: (result, error) => {
            if (!error && op === "edit" && ex && typeof ex.postCanvasEdit === "function") {
              Promise.resolve(
                typeof runAgainstWf === "function"
                  ? runAgainstWf(activeWf, () => ex.postCanvasEdit(activeWf, prep, result))
                  : ex.postCanvasEdit(activeWf, prep, result),
              )
                .then((finalRes) => reply(frame.id, finalRes, undefined))
                .catch(() => reply(frame.id, result, undefined));
              return;
            }
            reply(frame.id, result, error);
          },
          /* 无本轮 planMode / nodeLock：MCP 连接不是画布智能节点，也不是规划模式 */
        },
      );
    if (!baseHash || (op !== "edit" && op !== "app")) return run();
    /* 写操作 + 客户端声明了 baseHash：先比一次内容哈希（过期即拒，不做半截修改） */
    return (async () => {
      const cur = await contentHashOf(activeWf);
      if (cur && cur !== baseHash) {
        reply(
          frame.id,
          { ok: false, error: "画布已被改动（版本不一致），本次修改未执行" },
          "画布已被改动（版本不一致），本次修改未执行：请重新 mtnode_canvas_get 读一遍再改",
        );
        return;
      }
      run();
    })();
  }

  async function mcpHandleDb(frame, runKey) {
    const p = Object.assign({}, frame.params || {});
    const ref = String(p.canvas || "").trim();
    delete p.canvas;
    const target = ref ? await resolveWf(ref) : null;
    const wf = target || (typeof currentVisibleWf === "function" ? currentVisibleWf() : S.wf);
    const replyToMcp = (result, error) => reply(frame.id, result, error);
    return runAgainstWf(wf, () =>
      handleDbToolEvent(
        {
          id: frame.id,
          params: p,
          action: p.action,
          database: p.database,
        },
        null,
        wf,
        replyToMcp,
      ),
    );
  }

  async function mcpHandleManifest(frame) {
    /* 项目 manifest（mtnode_manifest）：与 db 同一条路 —— root 显式优先，否则取目标画布
       的工作目录（铁律：主进程不猜路径，渲染层定好后传进去）。 */
    const p = Object.assign({}, frame.params || {});
    const ref = String(p.canvas || "").trim();
    delete p.canvas;
    const target = ref ? await resolveWf(ref) : null;
    const wf = target || (typeof currentVisibleWf === "function" ? currentVisibleWf() : S.wf);
    if (typeof handleManifestToolEvent !== "function") {
      const err = "manifest 执行桥未加载（renderer/app-manifest.js）";
      reply(frame.id, { ok: false, error: err }, err);
      return;
    }
    const replyToMcp = (result, error) => reply(frame.id, result, error);
    return handleManifestToolEvent({ id: frame.id, action: p.action, params: p }, null, wf, replyToMcp);
  }

  async function mcpHandleDirector(frame) {
    const p = Object.assign({}, frame.params || {});
    if (typeof handleDirectorToolEvent !== "function") {
      const err = "导演台 MCP 执行桥未加载（renderer/app-director-mcp.js）";
      reply(frame.id, { ok: false, error: err }, err);
      return;
    }
    const replyToMcp = (result, error) => reply(frame.id, result, error);
    return handleDirectorToolEvent({ id: frame.id, action: p.action, params: p }, null, null, replyToMcp);
  }

  async function mcpHandleResearch(frame) {
    const p = Object.assign({}, frame.params || {});
    const ref = String(p.canvas || "").trim();
    delete p.canvas;
    const target = ref ? await resolveWf(ref) : null;
    const wf = target || (typeof currentVisibleWf === "function" ? currentVisibleWf() : S.wf);
    if (typeof handleResearchToolEvent !== "function") {
      const err = "研究工作台 MCP 执行桥未加载（renderer/app-research-mcp.js）";
      reply(frame.id, { ok: false, error: err }, err);
      return;
    }
    const replyToMcp = (result, error) => reply(frame.id, result, error);
    return handleResearchToolEvent({ id: frame.id, action: p.action, params: p }, null, wf, replyToMcp);
  }

  async function mcpHandleFacts(frame) {
    const p = Object.assign({}, frame.params || {});
    const ref = String(p.canvas || "").trim();
    delete p.canvas;
    const target = ref ? await resolveWf(ref) : null;
    const wf = target || (typeof currentVisibleWf === "function" ? currentVisibleWf() : S.wf);
    const replyToMcp = (result, error) => reply(frame.id, result, error);
    return handleAiFactsToolEvent({ id: frame.id, params: p, action: p.action }, wf, replyToMcp);
  }

  function mcpHandleAsset(frame) {
    const p = Object.assign({}, frame.params || {});
    delete p.canvas;
    const replyToMcp = (result, error) => reply(frame.id, result, error);
    return handleAssetToolEvent({ id: frame.id, params: p, action: p.action, actor: "mcp" }, null, replyToMcp);
  }

  /* 截屏标注（mtnode_screenshot）：与自家 Agent 走同一个执行器 app-shot.js ——
     先弹对话框（写一句话 + 可选本机图片路径），点「开始截图…」才冻结鼠标那块屏；
     框选 → 标注 → 完成后回「图 + 编号清单」，用户直接给路径就回那张图。
     客户端取消 = canceled:true（正常收场，不是错误）。 */
  function mcpHandleShot(frame) {
    const replyToMcp = (result, error) => reply(frame.id, result, error);
    if (!window.MTNodeShot || typeof window.MTNodeShot.handleToolEvent !== "function") {
      replyToMcp({ ok: false, error: I18n.t("截图工具未接线（缺少 preload 桥）") });
      return;
    }
    return window.MTNodeShot.handleToolEvent({ id: frame.id, params: frame.params || {} }, replyToMcp);
  }

  async function mcpCanvasList(frame) {
    let list = [];
    try {
      list = (await window.api.wfList()) || [];
    } catch (_) {}
    const cur = typeof currentVisibleWf === "function" ? currentVisibleWf() : S.wf;
    reply(
      frame.id,
      (list || []).map((w) => ({
        id: w.id,
        name: w.name,
        nodes: w.nodes,
        active: !!(cur && String(cur.id) === String(w.id)),
      })),
    );
  }

  async function mcpSkillList(frame) {
    try {
      const r = await window.api.mtnodeAgentSkillIndex();
      const idx = (r && r.index) || {};
      const flat = [];
      const walk = (node, cat) => {
        if (!node) return;
        if (Array.isArray(node)) return node.forEach((x) => walk(x, cat));
        if (typeof node !== "object") return;
        if (node.name && node.path) {
          flat.push({
            name: String(node.name),
            title: String(node.title || ""),
            description: String(node.description || ""),
            category: String(cat || node.category || ""),
            path: String(node.path),
          });
        }
        for (const [k, v] of Object.entries(node)) {
          if (k === "name" || k === "path" || k === "title" || k === "description") continue;
          if (v && typeof v === "object") walk(v, cat || k);
        }
      };
      walk(idx, "");
      reply(frame.id, { libraryPath: (r && r.libraryPath) || "", count: flat.length, skills: flat });
    } catch (e) {
      reply(frame.id, { ok: false, error: (e && e.message) || String(e) }, (e && e.message) || String(e));
    }
  }

  async function mcpSkillBody(frame) {
    const name = String((frame.params || {}).name || "").trim();
    if (!name) {
      reply(frame.id, { ok: false, error: "缺少技能名" }, "缺少技能名");
      return;
    }
    try {
      const r = await window.api.mtnodeAgentSkillGet(name);
      if (!r || r.ok === false || !r.body) {
        const err = "技能不存在：" + name;
        reply(frame.id, { ok: false, error: err }, err);
        return;
      }
      reply(frame.id, r.body);
    } catch (e) {
      reply(frame.id, { ok: false, error: (e && e.message) || String(e) }, (e && e.message) || String(e));
    }
  }

  /* ── 入口 ─────────────────────────────────────────────────────────────── */

  /** 写操作串行化：同一连接同一时刻只有一笔写（主进程也已排队，这里是第二道）。 */
  const writeChains = new Map();

  async function handleMcpFrame(frame) {
    if (!frame || !frame.id) return;
    const sessionKey = String(frame.sessionId || "anon");
    const runKey = nextRunKey(sessionKey);
    const isWrite = !!frame.write;
    /* 这一帧的「在途轮」登记：宿主用 S._runCancels 判活（canvasConfirmRunLive）。
       MCP 调用不属于任何 dsh 轮，不登记就会被判成「发起轮已结束」而整帧被拒
       （canvas 族 get/edit/app 全走这条路），所以在这一帧的生命周期内占一个位，
       finally 里立刻撤掉 —— 只覆盖这一帧，别处一律看不到常驻痕迹。 */
    S._runCancels = S._runCancels || {};
    const runTicket = { cancelTag: runKey, mcp: true };
    S._runCancels[runKey] = runTicket;
    const releaseRun = () => {
      if (S._runCancels && S._runCancels[runKey] === runTicket) delete S._runCancels[runKey];
    };
    const body = async () => {
      /* 会话族（session*）：**不**打开「第三方已授权」那位开关 —— 这一族的意义正是
         把「停下来等人」的卡片原样交给手机去答（工具审批 / 画布确认 / 模型提问），
         放行只能由人给出（手机点了按钮或电脑上点了按钮），绝不因为「来自桥」就免确认。 */
      if (OP_SESSION[String(frame.op || "")]) {
        const ses = window.MTNodeSession;
        if (!ses || typeof ses.handleFrame !== "function") {
          const err = "会话桥渲染层未加载（renderer/app-session-bridge.js）";
          reply(frame.id, { ok: false, error: err }, err);
          return;
        }
        const out = await ses.handleFrame(frame);
        if (out && out.ok === false && out.error) reply(frame.id, out, out.error);
        else reply(frame.id, out);
        return;
      }
      /* 首次连接授权 = 不再逐笔弹确认框：把开关打开，跑完立刻恢复原值。
         授权窗口只覆盖这一帧（同步设、finally 复原），不常驻、不影响用户自己的会话。 */
      const prevAuth = S._mcpAuthorized;
      S._mcpAuthorized = true;
      try {
        switch (String(frame.op || "")) {
          case "canvasRead": {
            const ex = window.MTNodeMcpExtra;
            if (ex && typeof ex.canvasRead === "function") {
              const out = await ex.canvasRead(Object.assign({}, frame.params || {}));
              if (out && out.ok === false) reply(frame.id, out, out.message || out.error);
              else reply(frame.id, out);
              return;
            }
            return await mcpHandleCanvas(Object.assign({}, frame, { op: "get" }), runKey);
          }
          case "canvasManage": {
            const ex = window.MTNodeMcpExtra;
            if (!ex || typeof ex.canvasManage !== "function") {
              const err = "画布管理渲染层未加载（renderer/mcp-extra.js）";
              reply(frame.id, { ok: false, error: err }, err);
              return;
            }
            const out = await ex.canvasManage(Object.assign({}, frame.params || {}));
            if (out && out.ok === false) reply(frame.id, out, out.message || out.error);
            else reply(frame.id, out);
            return;
          }
          case "get":
          case "edit":
          case "app":
          case "vision":
            return await mcpHandleCanvas(frame, runKey);
          case "db":
            return mcpHandleDb(frame, runKey);
          case "manifest":
            return mcpHandleManifest(frame);
          case "director":
            return mcpHandleDirector(frame);
          case "research":
            return mcpHandleResearch(frame);
          case "facts":
            return mcpHandleFacts(frame);
          case "asset":
            return mcpHandleAsset(frame);
          case "shot":
            return mcpHandleShot(frame);
          case "gui":
            /* gui 族由**主进程**执行（只有它拿得到 BrowserWindow / webContents，见
               mcp-server.js 的 TOOL_OPS.local 与根目录 mcp-gui-agent.js），正常不会走到这里。
               留着这一支是为了让「主进程服务端 ↔ 渲染层分派」的表保持完整：真收到 gui 帧
               时给一句能照做的说明，而不是「未知的 MCP 操作」。 */
            return {
              ok: false,
              error:
                "mtnode_gui 在主进程执行（GUI 动作需要窗口本体），不会推给渲染层；" +
                "看到这一条说明调用走了旧版服务端，请重启 MTNode。",
            };
          case "canvasList":
            return mcpCanvasList(frame);
          case "run":
          case "tool":
          case "sessionTask":
          case "mediaNode":
          /* 交接（mtnode_agent）：主进程编排，画布与会话这两件真源在这里落地 */
          case "handoffPrepare":
          case "handoffSend": {
            /* 自用回环三件（跑节点 / 用户工具 / 会话）+ 生成后的「建一个画布节点」：
               执行体在 renderer/mcp-extra.js（与画布那颗 ▶、agent 调工具、新会话发送同源）。 */
            const ex = window.MTNodeMcpExtra;
            const fn =
              frame.op === "run"
                ? ex && ex.run
                : frame.op === "tool"
                  ? ex && ex.tools
                  : frame.op === "mediaNode"
                    ? ex && ex.mediaNode
                    : frame.op === "handoffPrepare"
                      ? ex && ex.handoffPrepare
                      : frame.op === "handoffSend"
                        ? ex && ex.handoffSend
                        : ex && ex.sessionTask;
            if (typeof fn !== "function") {
              const err = "自用回环渲染层未加载（renderer/mcp-extra.js）";
              reply(frame.id, { ok: false, error: err }, err);
              return;
            }
            const out = await fn(Object.assign({}, frame.params || {}));
            if (out && out.ok === false) reply(frame.id, out, out.message || out.error);
            else reply(frame.id, out);
            return;
          }
          case "skillList":
            return mcpSkillList(frame);
          case "skillBody":
            return mcpSkillBody(frame);
          default: {
            const err = "未知的 MCP 操作：" + frame.op;
            reply(frame.id, { ok: false, error: err }, err);
          }
        }
      } finally {
        S._mcpAuthorized = prevAuth;
      }
    };
    if (!isWrite) {
      try {
        await withTimeout(body(), "MCP 调用", frame.timeoutMs);
      } catch (e) {
        reply(frame.id, { ok: false, error: (e && e.message) || String(e) }, (e && e.message) || String(e));
      } finally {
        releaseRun();
      }
      return;
    }
    const prev = writeChains.get(sessionKey) || Promise.resolve();
    const next = prev.then(
      () => withTimeout(body(), "MCP 写调用", frame.timeoutMs),
      () => withTimeout(body(), "MCP 写调用", frame.timeoutMs),
    );
    writeChains.set(
      sessionKey,
      next.then(
        () => {},
        () => {},
      ),
    );
    try {
      await next;
    } catch (e) {
      reply(frame.id, { ok: false, error: (e && e.message) || String(e) }, (e && e.message) || String(e));
    } finally {
      releaseRun();
    }
  }

  window.MTNodeMcp = {
    handleFrame: handleMcpFrame,
    resolveWf: resolveWf,
  };

  /* 帧入口：主进程 mcp-server.js 每收到一次客户端调用就推一帧过来。
     只订阅一次（脚本只加载一次）；卸载函数留给将来热重载用。 */
  if (window.api && typeof window.api.mcpOnEvent === "function") {
    window.MTNodeMcp.off = window.api.mcpOnEvent((frame) => handleMcpFrame(frame));
  }
})();
