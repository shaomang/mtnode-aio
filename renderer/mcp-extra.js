/* mcp-extra.js — MCP 自用回环在**渲染层**的三件执行体（跑节点 / 用户工具 / 会话）
 *
 * 谁调它：主进程 mcp-server.js 把 mtnode_run / mtnode_tools / mtnode_session 推成帧
 *   （op = "run" / "tool" / "sessionTask"），renderer/mcp-bridge.js 在本文件登记的
 *   window.MTNodeMcpExtra 上找对应函数执行。
 *
 * 为什么是渲染层：这三件事的真源都在这里 —— 画布对象（S.wf）、节点运行器（playNode /
 *   playControlNode）、用户工具快照与执行（agentUserToolsSnapshot / executeAgentToolCall）、
 *   会话（agentSessions / agentSessionSend）。主进程另造一套就等于多一条不受同一批闸门
 *   （模型闸、批次、全局音视频锁、会话落盘）约束的执行路。
 *
 * 与自家 agent 同源：跑节点用的就是画布上那颗 ▶ 的同一个函数（quiet 档），跑工具用的是
 *   agent 调用户工具的同一条 executeAgentToolCall，开会话用的是「新会话 + 发送」同一个入口。
 */
(function () {
  "use strict";

  function t(s) {
    return typeof I18n !== "undefined" && I18n && typeof I18n.t === "function" ? I18n.t(s) : s;
  }

  function wfNow() {
    return typeof currentVisibleWf === "function" ? currentVisibleWf() : S.wf;
  }

  function errOut(e) {
    return { ok: false, error: String((e && e.code) || ""), message: String((e && e.message) || e) };
  }

  /* ── 画布内容哈希（与 canvas_edit / app 的 baseHash 同一真源）──────────────── */

  async function contentHashOf(wf) {
    const snap = await runAgainstWf(wf, () =>
      canvasSnapshotFull({ detail: "minimal" }, { wf: wf, restrict: false }),
    );
    return String((snap && snap.contentHash) || "");
  }

  /* ── 节点定位 ─────────────────────────────────────────────────────────────── */

  /* 动作词：`action` 是 mtnode_run 的**动作**（node / graph / status …），不是节点标识。
     早期版本直接拿 p.nodeId 定位，主进程那边把动作字段一起下发了，于是「给了 nodeId 也
     回 缺少 nodeId」；这里统一先剥掉动作词，两种入参都认。 */
  const RUN_ACTIONS = new Set(["node", "graph", "status", "list", "cancel", "wait"]);

  function cleanRef(v) {
    const s = String(v || "").trim();
    return RUN_ACTIONS.has(s.toLowerCase()) ? "" : s;
  }

  function findNode(wf, id, title) {
    const nodes = (wf && Array.isArray(wf.nodes) && wf.nodes) || [];
    const nid = cleanRef(id);
    if (nid) {
      const hit = nodes.find((n) => n && n.id === nid);
      if (hit) return { node: hit };
      return { error: "画布上没有节点 " + nid };
    }
    const want = cleanRef(title);
    if (!want) return { error: "缺少 nodeId 或 nodeTitle" };
    const same = nodes.filter((n) => n && String(n.title || "").trim() === want);
    if (!same.length) return { error: "画布上没有标题为「" + want + "」的节点" };
    if (same.length > 1) return { error: "有 " + same.length + " 个节点都叫「" + want + "」，请改用 nodeId" };
    return { node: same[0] };
  }

  /** 节点输出 → 纯 JSON（文本给 text、媒体给绝对路径；批次给数组）。 */
  function nodeResult(node) {
    const norm = (v) => {
      if (v == null) return null;
      if (typeof v === "string") return { kind: "text", text: v };
      if (typeof v !== "object") return { kind: "text", text: String(v) };
      if (v.kind === "image" || v.kind === "audio" || v.kind === "video")
        return { kind: v.kind, path: String(v.path || ""), text: String(v.text || "") };
      if (Array.isArray(v)) return v.map(norm);
      const out = {};
      if (v.text != null) out.text = String(v.text);
      if (v.path != null) out.path = String(v.path);
      if (v.kind != null) out.kind = String(v.kind);
      if (v.title != null) out.title = String(v.title);
      return Object.keys(out).length ? out : null;
    };
    const r = {
      ok: !node.error,
      nodeId: node.id,
      title: String(node.title || ""),
      kind: String(node.kind || ""),
    };
    if (node.error) r.error = String(node.error);
    const out = norm(node.output);
    if (out) r.output = out;
    if (Array.isArray(node.batchOutputs) && node.batchOutputs.length)
      r.batch = node.batchOutputs.map((x) => ({ ok: !(x && x.error), error: (x && x.error) || "", output: norm(x && x.output) }));
    if (node.ranAt) r.ranAt = node.ranAt;
    return r;
  }

  /* ── 跑节点 / 跑整图（与界面上那颗 ▶ 同一条执行链）──────────────────────────── */

  async function runOne(params) {
    const p = params || {};
    const wf = p.canvasRef ? await window.MTNodeMcp.resolveWf(p.canvasRef) : wfNow();
    if (!wf) return { ok: false, error: "NO_CANVAS", message: "没有可用的画布" };
    const hit = findNode(wf, p.nodeId, p.nodeTitle);
    if (hit.error) return { ok: false, error: "NO_NODE", message: hit.error };
    const node = hit.node;
    /* 写前版本校验：跑节点会改节点输出（= 改画布），与 canvas_edit 同一口径 */
    const want = String(p.baseHash || "").trim();
    if (!want)
      return {
        ok: false,
        error: "BASE_HASH_REQUIRED",
        message: "跑单个节点会写回节点输出，必须给 baseHash（先 mtnode_canvas_get 拿 contentHash）",
      };
    const cur = await contentHashOf(wf);
    if (cur && cur !== want)
      return {
        ok: false,
        error: "STALE_CANVAS",
        message: "画布已被改动（版本不一致），本次运行未执行：请重新 mtnode_canvas_get 读一遍再跑",
      };
    await runAgainstWf(wf, () => playNode(node, true, {}));
    return Object.assign({ ok: true, canvas: String(wf.id || wf.name || "") }, nodeResult(node));
  }

  async function runGraph(params) {
    const p = params || {};
    const wf = p.canvasRef ? await window.MTNodeMcp.resolveWf(p.canvasRef) : wfNow();
    if (!wf) return { ok: false, error: "NO_CANVAS", message: "没有可用的画布" };
    const nodes = (wf && Array.isArray(wf.nodes) && wf.nodes) || [];
    const wantId = String(p.controlNodeId || "").trim();
    let ctrl = null;
    if (wantId) {
      ctrl = nodes.find((n) => n && n.id === wantId) || null;
      if (!ctrl) return { ok: false, error: "NO_NODE", message: "画布上没有节点 " + wantId };
      if (ctrl.kind !== "control")
        return { ok: false, error: "NOT_CONTROL", message: "节点 " + wantId + " 不是控制节点" };
    } else {
      ctrl =
        nodes.find((n) => n && n.kind === "control" && (n.ctrlAction || "run") === "run") || null;
      if (!ctrl)
        return { ok: false, error: "NO_CONTROL", message: "画布上没有 ctrlAction=run 的控制节点（请给 controlNodeId）" };
    }
    const startedAt = Date.now();
    await runAgainstWf(wf, () => playControlNode(ctrl, new Set()));
    const ran = nodes
      .filter((n) => n && n.kind !== "control" && Number(n.ranAt || 0) >= startedAt - 1000)
      .map(nodeResult);
    return {
      ok: ran.every((r) => r.ok),
      canvas: String(wf.id || wf.name || ""),
      controlNodeId: ctrl.id,
      count: ran.length,
      nodes: ran,
    };
  }

  async function run(params) {
    const p = params || {};
    const action = String(p.action || "node");
    if (action === "graph") return runGraph(p);
    return runOne(p);
  }

  /* ── 用户工具（工具节点 + 工具库 always 条目）───────────────────────────────── */

  function briefDesc(d) {
    return {
      name: String(d.name || ""),
      toolName: String(d.toolName || ""),
      key: String(d.key || ""),
      origin: String(d.origin || ""),
      description: String(d.description || ""),
    };
  }

  function fullDesc(d) {
    return Object.assign(briefDesc(d), {
      example: String(d.example || ""),
      limits: String(d.limits || ""),
      inputs: (d.inputs || []).map((x) => ({
        name: String((x && x.name) || ""),
        kind: String((x && x.kind) || "text"),
        required: !(x && x.optional === true),
        description: String((x && x.description) || ""),
      })),
      outputs: (d.outputs || []).map((x) => ({
        name: String((x && x.name) || ""),
        kind: String((x && x.kind) || "text"),
        description: String((x && x.description) || ""),
      })),
    });
  }

  async function tools(params) {
    const p = params || {};
    const wf = p.canvasRef ? await window.MTNodeMcp.resolveWf(p.canvasRef) : wfNow();
    if (!wf) return { ok: false, error: "NO_CANVAS", message: "没有可用的画布" };
    const snap = await runAgainstWf(wf, () => agentUserToolsSnapshot(wf));
    const descs = (snap && snap.descs) || [];
    const action = String(p.action || "list");
    if (action === "list") {
      const full = String(p.detail || "") === "full";
      return {
        ok: true,
        canvas: String(wf.id || wf.name || ""),
        count: descs.length,
        tools: descs.map(full ? fullDesc : briefDesc),
        hint: full ? "" : 'detail:"full" 可看完整入参表；调用用 action:"call" + name + args。',
      };
    }
    const want = String(p.name || "").trim();
    if (!want) return { ok: false, error: "NO_NAME", message: 'call 需要 name（先 action:"list"）' };
    const d =
      descs.find((x) => String(x.name || "") === want) ||
      descs.find((x) => String(x.key || "") === want) ||
      descs.find((x) => String(x.toolName || "") === want) ||
      null;
    if (!d)
      return {
        ok: false,
        error: "NO_TOOL",
        message: "没有这个用户工具：" + want + "（可用：" + descs.map((x) => x.name).join(" / ") + "）",
      };
    const args = p.args && typeof p.args === "object" ? p.args : {};
    try {
      const payload = await runAgainstWf(wf, () => executeAgentToolCall(d, args, wf));
      return { ok: true, tool: briefDesc(d), result: payload == null ? null : payload };
    } catch (e) {
      return Object.assign(errOut(e), { tool: briefDesc(d) });
    }
  }

  /* ── 会话（新建 / 发消息等回复 / 读 / 删）──────────────────────────────────── */

  const EXTERNAL_PREFIX = "外部调用 · ";
  /** 这一批外部会话的 keep 标记：会话 id → true（只活在本进程） */
  const keepSet = new Set();

  function sessionOf(id) {
    const list = typeof agentSessions === "function" ? agentSessions() || [] : [];
    return list.find((x) => x && x.id === String(id || "")) || null;
  }

  function lastAssistantText(st) {
    const msgs = (st && Array.isArray(st.messages) && st.messages) || [];
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (m && m.role === "assistant" && String(m.content || "").trim()) return String(m.content);
    }
    return "";
  }

  function createSession(p) {
    if (typeof newAgentSession !== "function") throw new Error("渲染层没有 newAgentSession");
    const prevActive = String((typeof activeAgentId === "function" ? activeAgentId() : "") || "");
    const st = newAgentSession();
    const wantTitle = String((p && p.title) || "").trim();
    st.title = EXTERNAL_PREFIX + (wantTitle || "MCP");
    if (p && p.provider) st.provider = String(p.provider);
    if (p && p.model != null) st.model = String(p.model);
    if (p && p.effort) st.effort = String(p.effort);
    /* 不绑画布：外部调用不该悄悄改「用户正看着的那张图」的归属 */
    st.canvasWfId = "";
    st.external = true;
    st.keep = !!(p && p.keep);
    if (st.keep) keepSet.add(st.id);
    else keepSet.delete(st.id);
    try {
      if (typeof agentMarkSessionDirty === "function") agentMarkSessionDirty(st.id);
      if (typeof agentFlushSessionSave === "function") agentFlushSessionSave();
    } catch (_) {}
    try {
      S.agentActiveId = prevActive;
      if (typeof agentFlushSessionSaveQuiet === "function") agentFlushSessionSaveQuiet();
    } catch (_) {}
    try {
      if (typeof renderAgentSessionSidebar === "function") renderAgentSessionSidebar();
    } catch (_) {}
    return st;
  }

  async function discardSession(sid) {
    if (keepSet.has(String(sid))) return { ok: true, discarded: false, sessionId: String(sid) };
    try {
      if (typeof deleteAgentSessionCore === "function") {
        const n = await deleteAgentSessionCore(String(sid));
        return { ok: n !== -1, discarded: n !== -1, sessionId: String(sid) };
      }
    } catch (_) {}
    return { ok: false, discarded: false, sessionId: String(sid) };
  }

  async function sessionTask(params) {
    const p = params || {};
    const action = String(p.action || "create");
    if (action === "create") {
      const st = createSession(p);
      return {
        ok: true,
        sessionId: st.id,
        title: st.title,
        keep: !!st.keep,
        note: st.keep ? "已建（keep:true，留在左栏）" : "已建（用完即弃：send 完成后自动删除）",
      };
    }
    if (action === "read") {
      const sid = String(p.sessionId || "").trim();
      if (!sid) return { ok: false, error: "NO_SESSION", message: "read 需要 sessionId" };
      const st = sessionOf(sid);
      if (!st) return { ok: false, error: "SESSION_GONE", message: "会话不存在或已被删除：" + sid };
      if (!st._lcLoaded && typeof agentEnsureSessionBody === "function") {
        try {
          await agentEnsureSessionBody(st);
        } catch (_) {}
      }
      const limit = Math.max(1, Math.min(200, Number(p.limit) || 20));
      const msgs = (st.messages || []).slice(-limit).map((m) => ({
        role: String((m && m.role) || ""),
        content: String((m && m.content) || ""),
        at: Number((m && m.at) || 0),
      }));
      return {
        ok: true,
        sessionId: sid,
        title: String(st.title || ""),
        running: !!st.running,
        count: msgs.length,
        messages: msgs,
      };
    }
    if (action === "close") {
      const sid = String(p.sessionId || "").trim();
      if (!sid) return { ok: false, error: "NO_SESSION", message: "close 需要 sessionId" };
      const st = sessionOf(sid);
      if (!st) return { ok: true, sessionId: sid, discarded: false, note: "会话已经不在了" };
      if (keepSet.has(sid))
        return {
          ok: true,
          sessionId: sid,
          discarded: false,
          note: "这条会话是 keep:true 建的，留在左栏（要删请在界面上删）",
        };
      const r = await discardSession(sid);
      return Object.assign({ ok: true }, r);
    }
    /* send（默认） */
    const text = String(p.text || "").trim();
    if (!text) return { ok: false, error: "NO_TEXT", message: "send 需要 text" };
    let sid = String(p.sessionId || "").trim();
    let made = null;
    if (!sid) {
      made = createSession(p);
      sid = made.id;
    }
    const st = sessionOf(sid);
    if (!st) return { ok: false, error: "SESSION_GONE", message: "会话不存在或已被删除：" + sid };
    const wait = p.wait === undefined ? true : !!p.wait;
    if (!wait) {
      /* 不等回复：只把这一轮发出去，会话留着（不在这一轮后删） */
      keepSet.add(sid);
      try {
        await agentSessionSend(text, { sessionId: sid });
      } catch (e) {
        return errOut(e);
      }
      return {
        ok: true,
        sessionId: sid,
        running: true,
        note: "已发出（wait:false）。用 action:\"read\" 取回复；这条会话这次留在左栏，读完用 action:\"close\" 删。",
      };
    }
    try {
      if (!st._lcLoaded && typeof agentEnsureSessionBody === "function") {
        try {
          await agentEnsureSessionBody(st);
        } catch (_) {}
      }
      await agentSessionSend(text, { sessionId: sid });
    } catch (e) {
      const out = errOut(e);
      return Object.assign(out, { sessionId: sid });
    }
    const reply = lastAssistantText(st);
    const out = {
      ok: true,
      sessionId: sid,
      title: String(st.title || ""),
      running: !!st.running,
      reply: reply,
      error: st.error ? String(st.error) : undefined,
    };
    if (made) out.created = true;
    if (!keepSet.has(sid)) {
      const d = await discardSession(sid);
      out.discarded = !!d.discarded;
      out.note = d.discarded
        ? "已用完即弃（会话已从左栏删除）；要保留请下次传 keep:true。"
        : "这一轮已结束；会话没删掉（可能正被界面使用）。";
    } else {
      out.discarded = false;
      out.note = "keep:true：会话留在左栏。";
    }
    return out;
  }

  /* ── 生成后的「建一个画布节点」（只有显式 createNode:true 才走）────────────── */

  async function mediaNode(params) {
    const p = params || {};
    const wf = p.canvasRef ? await window.MTNodeMcp.resolveWf(p.canvasRef) : wfNow();
    if (!wf) return { ok: false, error: "NO_CANVAS", message: "没有可用的画布" };
    const file = String(p.path || "").trim();
    if (!file) return { ok: false, error: "NO_PATH", message: "建节点需要产物路径 path" };
    const want = String(p.baseHash || "").trim();
    if (!want)
      return { ok: false, error: "BASE_HASH_REQUIRED", message: "建节点会改画布，必须给 baseHash" };
    const cur = await contentHashOf(wf);
    if (cur && cur !== want)
      return { ok: false, error: "STALE_CANVAS", message: "画布已被改动（版本不一致），节点未建" };
    const kind = String(p.kind || "image");
    const nkind = kind === "image" ? "input_image" : kind === "video" ? "input_video" : "input_audio";
    return runAgainstWf(wf, async () => {
      const warnings = [];
      const node = makeNode(nkind, 48, 48);
      const wantTitle =
        String(p.title || "").trim() ||
        String(file)
          .split(/[\\/]/)
          .pop()
          .replace(/\.[^.]+$/, "");
      node.title = uniqueNodeTitle(wantTitle || "产物");
      if (nkind === "input_image") {
        /* 图片走与拖入 / canvas_edit 同一条资产拷贝（画布要靠资产目录里的副本显示与复用） */
        await importImagePathsForNode(node, [file], warnings);
      } else {
        /* 音频 / 视频输入节点的文件就挂在节点自己身上（mediaAsset），与选文件那条路一致 */
        node.mediaAsset = file;
      }
      S.wf.nodes.push(node);
      if (typeof sizeNodeForContent === "function") sizeNodeForContent(node);
      if (typeof applyNewNodePlacement === "function")
        applyNewNodePlacement([node], { origin: { x: 48, y: 48 } });
      if (typeof scheduleSave === "function") scheduleSave(true);
      if (typeof renderCanvas === "function") renderCanvas();
      return {
        ok: true,
        nodeId: node.id,
        title: node.title,
        kind: nkind,
        warnings: warnings.slice(0, 8),
      };
    });
  }

  /* ── 交接（外部 agent → MTNode 自己的 agent）──────────────────────────────
     主进程 mcp-server.js 的 mtnode_agent 推这两个 op：
       handoffPrepare：项目文件夹 → 画布（按工作目录匹配 / 没有就新建）
                       + 常驻「外部交接 · 项目名」会话（复用 / 新建）
       handoffSend：往那条会话发一轮并**等它结束**（模型提问卡住时会一直等，
                    外部调用方作答后这一轮继续 —— 主进程那边靠作业表回 needs_answer）
     为什么在渲染层：画布对象与会话的真源都只在这里（与 mtnode_run / mtnode_session 同源）。 */

  const HANDOFF_PREFIX = "外部交接 · ";

  function baseNameOf(p) {
    const s = String(p || "").replace(/[\\/]+$/, "");
    const i = Math.max(s.lastIndexOf("\\"), s.lastIndexOf("/"));
    return i >= 0 ? s.slice(i + 1) : s;
  }

  /** 同一个文件夹的比较口径：统一分隔符、去尾斜杠、大小写不敏感（Windows）。
   *  只用于「这张画布是不是这个项目的」，不用于落盘路径。 */
  function samePath(a, b) {
    const norm = (v) =>
      String(v || "")
        .trim()
        .replace(/\//g, "\\")
        .replace(/\\+$/, "")
        .toLowerCase();
    return !!a && !!b && norm(a) === norm(b);
  }

  function sessionRunning(st) {
    return typeof sessionIsRunning === "function" ? !!sessionIsRunning(st) : !!(st && st.running);
  }

  function modelNow(st) {
    const dsh = (S && S.config && S.config.dsh) || {};
    return {
      provider: String((st && st.provider) || dsh.provider || ""),
      model: String((st && st.model) || dsh.model || ""),
      effort: String((st && st.effort) || dsh.effort || ""),
    };
  }

  async function resolveCanvasForFolder(folder, wantRef) {
    if (wantRef) {
      const wf = await window.MTNodeMcp.resolveWf(wantRef);
      if (!wf) return { error: "画布不存在：" + wantRef };
      return { wf: wf, matchedBy: "explicit" };
    }
    const list = (await window.api.wfList()) || [];
    /* wfList 已按 mtime 倒序 = 最近活跃在前（用户口径：同文件夹多张图取最近活跃那张） */
    const hit = list.find((x) => x && samePath(x.workspace, folder));
    if (!hit) return { wf: null, matchedBy: "none" };
    const r = await window.api.wfLoad(hit.id);
    const wf = r && r.ok ? r.data : null;
    if (!wf) return { error: "画布读不出来：" + hit.id };
    return { wf: wf, matchedBy: "workspace" };
  }

  async function createCanvasForFolder(folder) {
    const id = "wf_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const name = baseNameOf(folder) || "外部交接";
    /* 与「新建画布」对话框同一份最小结构（工作目录必填；不抢用户的页签与前台画布） */
    const wf = { id: id, name: name, nodes: [], wires: [], groups: [], marks: [], workspace: folder };
    const r = await window.api.wfSave(id, wf);
    if (r && r.ok === false) return { error: "新建画布失败：" + String(r.error || "写盘失败") };
    return { wf: wf };
  }

  function handoffSessionsOf(canvasId) {
    const list = typeof agentSessions === "function" ? agentSessions() || [] : [];
    return list.filter(
      (s) =>
        s &&
        !s.archived &&
        String(s.canvasWfId || "") === String(canvasId || "") &&
        String(s.title || "").indexOf(HANDOFF_PREFIX) === 0,
    );
  }

  /** 「设置 · 默认模型提供商」此刻解析出来的那一只（全应用唯一一份解析 = dshDefaultModelPick）。
   *  解析不出来就**如实报错并指路**，绝不偷偷换一只 —— 交接跑的是用户的钱与配额。 */
  function handoffModel() {
    if (typeof dshDefaultModelPick !== "function") return { ok: true, model: null };
    let pick = null;
    try {
      pick = dshDefaultModelPick();
    } catch (e) {
      return { ok: false, error: "DEFAULT_MODEL_UNAVAILABLE", message: String((e && e.message) || e) };
    }
    if (!pick || !pick.ok)
      return {
        ok: false,
        error: "DEFAULT_MODEL_UNAVAILABLE",
        message: String((pick && pick.reason) || "默认模型不可用：请到 设置 · 默认模型提供商 里选一只模型。"),
      };
    return {
      ok: true,
      model: {
        provider: String(pick.route || ""),
        model: String(pick.model || ""),
        effort: typeof dshDefaultEffortValue === "function" ? String(dshDefaultEffortValue() || "") : "",
      },
    };
  }

  function createHandoffSession(p, wf, folder, model) {
    if (typeof newAgentSession !== "function") throw new Error("渲染层没有 newAgentSession");
    const prevActive = String((typeof activeAgentId === "function" ? activeAgentId() : "") || "");
    const st = newAgentSession();
    st.title = HANDOFF_PREFIX + (String((p && p.title) || "").trim() || String(wf.name || baseNameOf(folder) || "项目"));
    /* 标题锁死：首轮自动命名不许把它改成「项目里的第一句话」，否则下次交接就找不到这条会话了 */
    st.titleLocked = true;
    st.canvasWfId = String(wf.id || "");
    st.workspace = folder;
    st.external = true;
    st.handoffFolder = folder;
    /* 模型一律跟「设置 · 默认模型提供商」：新建会话本来会沿用上一条会话的选择，
       外部交接不该继承用户上一次的临时换模型（用户口径）。 */
    if (model) {
      st.provider = String(model.provider || "");
      st.model = String(model.model || "");
      if (model.effort) st.effort = String(model.effort);
    }
    try {
      if (typeof agentMarkSessionDirty === "function") agentMarkSessionDirty(st.id);
      if (typeof agentFlushSessionSave === "function") agentFlushSessionSave();
    } catch (_) {}
    try {
      S.agentActiveId = prevActive;
      if (typeof agentFlushSessionSaveQuiet === "function") agentFlushSessionSaveQuiet();
    } catch (_) {}
    try {
      if (typeof renderAgentSessionSidebar === "function") renderAgentSessionSidebar();
    } catch (_) {}
    return st;
  }

  async function handoffPrepare(params) {
    const p = params || {};
    const folder = String(p.projectFolder || "").trim();
    if (!folder) return { ok: false, error: "NO_PROJECT_FOLDER", message: "handoffPrepare 需要 projectFolder" };
    const wantSid = String(p.sessionId || "").trim();
    if (wantSid) {
      const st0 = typeof agentSessionById === "function" ? agentSessionById(wantSid) : null;
      if (!st0) return { ok: false, error: "SESSION_GONE", message: "会话不存在或已被删除：" + wantSid };
      if (sessionRunning(st0))
        return {
          ok: false,
          error: "SESSION_BUSY",
          message: "这条会话正在跑（" + String(st0.title || wantSid) + "）：先 status / read 看进度，或等它跑完。",
        };
      return {
        ok: true,
        sessionId: wantSid,
        sessionTitle: String(st0.title || ""),
        sessionReused: true,
        canvasId: String(st0.canvasWfId || ""),
        canvasName: "",
        workspace: String(st0.workspace || folder),
        model: modelNow(st0),
      };
    }
    /* 默认模型先解析：不可用就别白建画布 / 会话（也避免「跑起来才发现模型没了」） */
    const pick = handoffModel();
    if (!pick.ok) return { ok: false, error: pick.error, message: pick.message };
    const res = await resolveCanvasForFolder(folder, String(p.canvas || "").trim());
    if (res.error) return { ok: false, error: "CANVAS_UNRESOLVED", message: res.error };
    let wf = res.wf;
    let canvasCreated = false;
    if (!wf) {
      const made = await createCanvasForFolder(folder);
      if (made.error) return { ok: false, error: "CANVAS_CREATE_FAILED", message: made.error };
      wf = made.wf;
      canvasCreated = true;
    }
    const canvasId = String(wf.id || "");
    /* 一个项目文件夹一条常驻交接会话：在跑就如实报忙，不排队、不重复起会话 */
    const same = handoffSessionsOf(canvasId);
    const busy = same.find((s) => sessionRunning(s));
    if (busy)
      return {
        ok: false,
        error: "SESSION_BUSY",
        message: "这个项目的交接会话正在跑（" + String(busy.title || "") + "）：先 status / read，或 steer / stop 后再交接。",
      };
    let st = same[0] || null;
    let sessionCreated = false;
    if (!st) {
      st = createHandoffSession(p, wf, folder, pick.model);
      sessionCreated = true;
    } else if (pick.model) {
      /* 复用的常驻会话也跟着「默认模型提供商」走（用户改了设置，下次交接立刻生效） */
      if (pick.model.provider) st.provider = String(pick.model.provider);
      if (pick.model.model) st.model = String(pick.model.model);
      if (pick.model.effort) st.effort = String(pick.model.effort);
      try {
        if (typeof agentMarkSessionDirty === "function") agentMarkSessionDirty(st.id);
        if (typeof agentFlushSessionSave === "function") agentFlushSessionSave();
      } catch (_) {}
    }
    return {
      ok: true,
      sessionId: String(st.id),
      sessionTitle: String(st.title || ""),
      sessionReused: !sessionCreated,
      sessionCreated: sessionCreated,
      canvasId: canvasId,
      canvasName: String(wf.name || ""),
      workspace: String(wf.workspace || folder),
      canvasCreated: canvasCreated,
      canvasMatchedBy: res.matchedBy,
      model: pick.model || modelNow(st),
    };
  }

  function buildHandoffMessage(p, st) {
    const folder = String((p && p.projectFolder) || (st && st.workspace) || "").trim();
    return [
      "[外部交接] 这条消息由外部 agent 经 MCP 交来，请你直接动手做完。",
      "项目文件夹：" + folder + "（画布已绑定到它；读写都落在这个目录里）",
      "",
      String((p && p.task) || "").trim(),
      "",
      "要求：把事情做完再回话；确需澄清时用 ask_user_question 提一个具体问题（外部调用方会回答）；" +
        "收尾用一两句说清改了什么、产物在哪（外部调用方只能看到你的最后一段回复与工具时间线）。",
    ].join("\n");
  }

  async function handoffSend(params) {
    const p = params || {};
    const sid = String(p.sessionId || "").trim();
    const task = String(p.task || "").trim();
    if (!sid) return { ok: false, error: "NO_SESSION", message: "handoffSend 需要 sessionId" };
    if (!task) return { ok: false, error: "NO_TASK", message: "handoffSend 需要 task" };
    const st = typeof agentSessionById === "function" ? agentSessionById(sid) : null;
    if (!st) return { ok: false, error: "SESSION_GONE", message: "会话不存在或已被删除：" + sid };
    if (!st._lcLoaded && typeof agentEnsureSessionBody === "function") {
      try {
        await agentEnsureSessionBody(st);
      } catch (_) {}
    }
    if (sessionRunning(st)) return { ok: false, error: "SESSION_BUSY", message: "这条会话正在跑：等它跑完再交接。" };
    if (typeof agentSessionSend !== "function") return { ok: false, error: "NO_SENDER", message: "渲染层没有 agentSessionSend" };
    /* 切成活动会话是为了**落盘**（与手机端 sessionSend 同一理由）；跑完还原，不抢用户正在看的会话 */
    const prevActive = String((typeof activeAgentId === "function" ? activeAgentId() : "") || "");
    try {
      S.agentActiveId = sid;
    } catch (_) {}
    let err = "";
    try {
      await agentSessionSend(buildHandoffMessage({ task: task, projectFolder: p.projectFolder }, st), { sessionId: sid });
    } catch (e) {
      err = String((e && e.message) || e);
    }
    try {
      S.agentActiveId = prevActive;
      if (typeof renderAgentSessionSidebar === "function") renderAgentSessionSidebar();
    } catch (_) {}
    const reply = lastAssistantText(st);
    if (err) return { ok: false, error: "ROUND_FAILED", message: err, sessionId: sid, reply: reply };
    return {
      ok: true,
      sessionId: sid,
      reply: reply,
      running: sessionRunning(st),
      error: st.error ? String(st.error) : "",
    };
  }

  /* ── 快速读图（canvasRead）与画布管理（canvasManage）──────────────────────── */

  function snap8(v) {
    return Math.round(Number(v || 0) / 8) * 8;
  }

  function clipReadStr(s, n) {
    const t = String(s == null ? "" : s);
    return n > 0 && t.length > n ? t.slice(0, n) + "…" : t;
  }

  function basenameOf(p) {
    const s = String(p || "").trim();
    if (!s) return "";
    const i = Math.max(s.lastIndexOf("/"), s.lastIndexOf("\\"));
    return i >= 0 ? s.slice(i + 1) : s;
  }

  function fastContentHash(wf) {
    try {
      if (typeof MTCanvasDoc === "object" && MTCanvasDoc && typeof MTCanvasDoc.snapshotContentHashOf === "function") {
        const host = typeof canvasDocHost === "function" ? canvasDocHost() : { state: { wf } };
        return String(MTCanvasDoc.snapshotContentHashOf(host, wf) || "");
      }
    } catch (_) {}
    return "";
  }

  function resolveSuperInWf(wf, token) {
    const raw = String(token || "").trim();
    if (!raw || raw === "global" || raw === "all" || raw === "*") return null;
    const nodes = (wf && Array.isArray(wf.nodes) && wf.nodes) || [];
    const byId = nodes.find((n) => n && n.id === raw);
    if (byId) return byId.kind === "super" ? { host: byId } : { error: "节点不是 super 壳：" + raw };
    const byTitle = nodes.filter((n) => n && n.kind === "super" && String(n.title || "") === raw);
    if (byTitle.length === 1) return { host: byTitle[0] };
    if (byTitle.length > 1) return { error: "scope 标题有歧义：" + raw };
    return { error: "找不到 scope：" + raw };
  }

  function collectScopeIds(wf, host, depth) {
    const out = new Set([host.id]);
    const nodes = (wf && Array.isArray(wf.nodes) && wf.nodes) || [];
    const queue = [host.id];
    while (queue.length) {
      const cur = queue.shift();
      for (const n of nodes) {
        if (!n || out.has(n.id)) continue;
        if (String(n.parentSuperId || "") !== cur) continue;
        out.add(n.id);
        if (depth === "all") queue.push(n.id);
      }
    }
    return out;
  }

  function primaryBodyText(n) {
    if (!n) return "";
    if (n.kind === "input_text" || n.kind === "remotion") return String(n.text || "");
    if (n.kind === "agent_task") return String(n.task || "");
    return String(n.prompt || n.text || n.task || "");
  }

  const READ_SKIP_KEYS = new Set([
    "id", "kind", "title", "x", "y", "w", "h", "parentSuperId", "ro",
    "superIo", "superIoIndex", "selected", "collapsed", "expanded", "convH", "inputH",
    "note", "tags", "dev", "devKind", "devStatus", "devColor",
    "output", "batchOutputs", "attemptOutputs", "attemptsDone", "attemptIdx",
    "error", "lastError", "ranAt", "running", "status", "progress",
    "savedPath", "savedPaths", "savedAt", "savedDir", "autoSavePath", "saveAt",
    "boundFromId", "boundSaveId", "portOutputs", "outputPaths", "outputText",
    "messages", "artifacts", "agentSessionId", "refSource", "remotionPct", "promptReview",
    "wfMeta", "wfParams", "bgRmPairs", "qa", "qaVerdict", "building", "builtAt",
    "asrText", "aaSummary", "aaDurationSec", "aaSpectrogram", "aaOverlay", "aaJsonPath",
    "judgeResult", "waitReady", "timerNextAt", "formMtime", "formStamp", "appMissing", "appSessionId",
    "videoPortV2", "videoPortV3", "videoPortV4", "videoPortV5", "remotionPortsV2", "qaOutV3",
    "text", "prompt", "task", "jscode", "tsx", "tsxTsx", "remotionFiles",
    "rows", "values", "popupText", "entries", "items", "files", "lyrics", "abc", "srcText", "refText",
    "imageAsset", "mediaAsset", "anyFile", "ports", "paramKeys", "assetItems",
  ]);

  function isPlainConfigObj(v) {
    return !!v && typeof v === "object" && !Array.isArray(v);
  }

  function sameConfigValue(a, b) {
    if (a === b) return true;
    if (a == null || b == null) return false;
    if (typeof a !== "object" || typeof b !== "object") return false;
    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch (_) {
      return false;
    }
  }

  function isEmptyConfigValue(v) {
    if (v === undefined || v === "" || v === false) return true;
    if (Array.isArray(v) && v.length === 0) return true;
    if (isPlainConfigObj(v) && Object.keys(v).length === 0) return true;
    return false;
  }

  function cloneJsonSafe(v) {
    if (v == null || typeof v !== "object") return v;
    try {
      return JSON.parse(JSON.stringify(v));
    } catch (_) {
      return v;
    }
  }

  function collectNodeConfigFields(n, view, item) {
    const defaults =
      typeof NODE_DEFAULTS === "object" && NODE_DEFAULTS && NODE_DEFAULTS[n.kind]
        ? NODE_DEFAULTS[n.kind]
        : null;
    const keys = new Set([
      "providerId", "provider", "model", "size", "savePath", "waitPath",
      "ctrlAction", "batchLoop", "batchConfig", "batchInputMode",
      "tool", "toolConfig", "fnName", "inputs", "outputs",
      "useCloudCompute", "globalRefs", "workflowId", "customOutputNodeId",
      "wfParamValues", "wfPortMap", "wfOutputs", "pluginParams",
      "videoMode", "duration", "outputRes", "outputPath", "execPath",
      "dbNodeId", "dbName", "subFolder", "devPath", "sourceName", "formName",
      "assetId", "assetRel", "assetName", "assetDesc", "popupTitle", "appId", "appTitle",
      "bgRmTol", "bgRmSoft", "bgRmAlign", "postEnabled", "postInterp",
    ]);
    if (defaults) {
      for (const k of Object.keys(defaults)) keys.add(k);
    }
    if (typeof NParam === "object" && NParam && typeof NParam.eligible === "function" && NParam.eligible(n)) {
      for (const s of NParam.schemaOf(n)) {
        if (s && s.key) keys.add(s.key);
      }
    }
    for (const k of Object.keys(n)) keys.add(k);

    for (const k of keys) {
      if (READ_SKIP_KEYS.has(k) || /^_|^np|Status$/.test(k)) continue;
      if (!Object.prototype.hasOwnProperty.call(n, k)) continue;
      const val = n[k];
      if (val === undefined) continue;
      if (view === "full") {
        item[k] = cloneJsonSafe(val);
      } else {
        const hasDef = !!(defaults && Object.prototype.hasOwnProperty.call(defaults, k));
        if ((hasDef && !sameConfigValue(val, defaults[k])) || !isEmptyConfigValue(val)) {
          item[k] = cloneJsonSafe(val);
        }
      }
    }

    if (Array.isArray(n.wfParams) && n.wfParams.length) {
      item.wfParams = n.wfParams
        .filter((p) => p && p.key)
        .map((p) => ({
          key: p.key,
          label: p.label || p.key,
          type: p.type || "text",
          exposure: p.exposure || "port",
          ...(p.defaultValue !== undefined ? { defaultValue: p.defaultValue } : {}),
          ...(Array.isArray(p.options) && p.options.length ? { options: p.options } : {}),
        }));
    }
  }

  function buildNodeParamSchema(n) {
    const out = [];
    const seen = new Set();
    const defaults =
      typeof NODE_DEFAULTS === "object" && NODE_DEFAULTS && NODE_DEFAULTS[n.kind]
        ? NODE_DEFAULTS[n.kind]
        : null;
    if (typeof NParam === "object" && NParam && typeof NParam.eligible === "function" && NParam.eligible(n)) {
      for (const s of NParam.schemaOf(n)) {
        if (!s || !s.key || seen.has(s.key)) continue;
        seen.add(s.key);
        const rec = { key: s.key, type: s.type || typeof n[s.key] };
        if (s.def !== undefined) rec.def = cloneJsonSafe(s.def);
        if (s.now !== undefined) rec.now = cloneJsonSafe(s.now);
        if (s._wfParam && s._wfParam.label) rec.label = s._wfParam.label;
        if (s._wfParam && Array.isArray(s._wfParam.options) && s._wfParam.options.length) {
          rec.options = s._wfParam.options;
        }
        out.push(rec);
      }
    }
    if (defaults) {
      for (const k of Object.keys(defaults)) {
        if (seen.has(k) || READ_SKIP_KEYS.has(k) || /^_|^np|Status$/.test(k)) continue;
        seen.add(k);
        const dv = defaults[k];
        const t = Array.isArray(dv) ? "array" : dv && typeof dv === "object" ? "object" : typeof dv;
        out.push({ key: k, type: t, def: cloneJsonSafe(dv), now: cloneJsonSafe(n[k]) });
      }
    }
    const pDef = typeof pluginNodeDef === "function" ? pluginNodeDef(n) : null;
    if (pDef && Array.isArray(pDef.params)) {
      for (const pd of pDef.params) {
        if (!pd || !pd.id || seen.has(pd.id)) continue;
        seen.add(pd.id);
        const rec = {
          key: pd.id,
          type: pd.type === "number" ? "number" : pd.type === "checkbox" ? "boolean" : "string",
          label: typeof pd.label === "object" ? String(pd.label.zh || pd.label.en || pd.id) : String(pd.label || pd.id),
          def: pd.def,
          now: n.pluginParams && n.pluginParams[pd.id] !== undefined ? n.pluginParams[pd.id] : pd.def,
        };
        if (Array.isArray(pd.options) && pd.options.length) rec.options = pd.options;
        out.push(rec);
      }
    }
    if (Array.isArray(n.wfParams)) {
      for (const wp of n.wfParams) {
        if (!wp || !wp.key || seen.has(wp.key)) continue;
        seen.add(wp.key);
        const rec = {
          key: wp.key,
          type: wp.type || "text",
          label: wp.label || wp.key,
          def: wp.defaultValue,
          now: n.wfParamValues && Object.prototype.hasOwnProperty.call(n.wfParamValues, wp.key)
            ? n.wfParamValues[wp.key]
            : wp.defaultValue,
        };
        if (Array.isArray(wp.options) && wp.options.length) rec.options = wp.options;
        out.push(rec);
      }
    }
    return out;
  }

  function compactLoraItem(l) {
    return {
      filename: String((l && (l.filename || l.name)) || ""),
      name: String((l && (l.name || l.filename)) || ""),
      installed: !(l && l.installed === false),
      triggerWords: String((l && l.triggerWords) || ""),
      defaultStrength: l && l.defaultStrength != null ? Number(l.defaultStrength) : 0.85,
    };
  }

  async function collectBackendCatalogs(wf, api) {
    const out = {};
    if (api && typeof api.krea2ListLoras === "function") {
      try {
        const res = await api.krea2ListLoras();
        const items = Array.isArray(res) ? res : (res && (res.loras || res.items)) || [];
        out.krea2Loras = items.map(compactLoraItem);
      } catch (_) {}
    }
    if (api && typeof api.mossimageListLoras === "function") {
      try {
        const res = await api.mossimageListLoras();
        const items = Array.isArray(res) ? res : (res && (res.loras || res.items)) || [];
        out.mossimageLoras = items.map(compactLoraItem);
      } catch (_) {}
    }
    if (api && typeof api.comfyWfList === "function") {
      const reg =
        typeof COMFY_NODE_REGISTRY === "object" && COMFY_NODE_REGISTRY
          ? COMFY_NODE_REGISTRY
          : {
              video_gen: { pluginId: "minimax-h3" },
              flux3klein_gen: { pluginId: "flux3-klein-local" },
              qwenimage_gen: { pluginId: "qwen-image-local" },
              krea2_gen: { pluginId: "krea2-local" },
              mossimage_gen: { pluginId: "moss-image-local" },
              infinitetalk_gen: { pluginId: "infinitetalk-local" },
            };
      const wfs = {};
      for (const [kind, info] of Object.entries(reg)) {
        if (!info || !info.pluginId) continue;
        try {
          const r = await api.comfyWfList(info.pluginId);
          const list = Array.isArray(r) ? r : (r && (r.items || r.workflows)) || [];
          if (list.length) {
            wfs[kind] = list.map((w) => ({
              id: String(w.id || ""),
              title: String(w.title || w.name || w.id || ""),
              group: String(w.group || ""),
              executable: w.executable !== false,
            }));
          }
        } catch (_) {}
      }
      if (Object.keys(wfs).length) out.comfyWorkflows = wfs;
    }
    if (typeof pluginNodeDefs === "function") {
      const defs = pluginNodeDefs() || [];
      if (defs.length) {
        out.userPluginKinds = defs.map((d) => ({
          kind: d.kind,
          title: typeof d.title === "object" ? String(d.title.zh || d.title.en || d.id) : String(d.title || d.id || ""),
          pluginId: d.pluginId || "",
          inputs: (d.inputs || []).map((p) => ({ id: p.id, kind: p.kind, label: p.label })),
          outputs: (d.outputs || []).map((p) => ({ id: p.id, kind: p.kind, label: p.label })),
          params: (d.params || []).map((p) => ({ id: p.id, type: p.type, def: p.def })),
        }));
      }
    } else if (api && typeof api.userPluginsNodes === "function") {
      try {
        const list = await api.userPluginsNodes();
        if (Array.isArray(list) && list.length) out.userPluginKinds = list;
      } catch (_) {}
    }
    return out;
  }

  function mediaPathsForNode(n) {
    const out = [];
    const push = (slot, role, p) => {
      const s = String(p || "").trim();
      if (s) out.push({ slot, role, path: s });
    };
    if (!n) return out;
    push("imageAsset", "input", n.imageAsset);
    if (Array.isArray(n.entries)) {
      for (let i = 0; i < n.entries.length; i++) {
        if (n.entries[i] && n.entries[i].path) push("entries[" + i + "]", "input", n.entries[i].path);
      }
    }
    push("mediaAsset", "input", n.mediaAsset);
    push("anyFile", "input", n.anyFile);
    if (Array.isArray(n.files)) {
      for (let i = 0; i < n.files.length; i++) {
        const f = n.files[i];
        push("files[" + i + "]", "input", typeof f === "string" ? f : f && (f.path || f.file));
      }
    }
    if (n.kind === "input_batch" && Array.isArray(n.items)) {
      for (let i = 0; i < n.items.length; i++) {
        const it = n.items[i];
        if (!it || typeof it !== "object") continue;
        if (it.path) push("items[" + i + "]", "input", it.path);
        if (it.value && typeof it.value === "object" && it.value.path) push("items[" + i + "].value", "input", it.value.path);
        if (it.values && typeof it.values === "object") {
          for (const [k, v] of Object.entries(it.values)) {
            if (v && typeof v === "object" && v.path) push("items[" + i + "]." + k, "input", v.path);
          }
        }
      }
    }
    if (n.kind === "input_form" && n.values && typeof n.values === "object") {
      for (const [k, v] of Object.entries(n.values)) {
        if (v && typeof v === "object" && !Array.isArray(v) && v.path) {
          push("values." + k, "input", v.path);
        } else if (Array.isArray(v)) {
          for (let ri = 0; ri < v.length; ri++) {
            const rv = v[ri] && v[ri].values;
            if (!rv || typeof rv !== "object") continue;
            for (const [sk, sv] of Object.entries(rv)) {
              if (sv && typeof sv === "object" && sv.path) push("values." + k + "[" + ri + "]." + sk, "input", sv.path);
            }
          }
        }
      }
    }
    push("outputPath", "output", n.outputPath);
    push("savePath", "output", n.savePath);
    return out;
  }

  async function canvasRead(params) {
    const p = params || {};
    const wf = p.canvas ? await window.MTNodeMcp.resolveWf(p.canvas) : wfNow();
    if (!wf) return { ok: false, error: "NO_CANVAS", message: "没有可用的画布" };

    const exec = async () => {
      const hash = fastContentHash(wf) || (await contentHashOf(wf));
    if (p.cachedHash && !p.force && hash && hash === p.cachedHash) {
      return {
        ok: true,
        _compact: true,
        unchanged: true,
        workflow: { id: String(wf.id || ""), name: String(wf.name || "") },
        contentHash: hash,
      };
    }

    const view =
      p.view === "index" || p.view === "layout" || p.view === "config" || p.view === "full"
        ? p.view
        : p.detail === "minimal"
          ? "index"
          : p.detail === "standard"
            ? "config"
            : p.detail === "full"
              ? "full"
              : Array.isArray(p.ids) && p.ids.length && p.bodies !== false
                ? "full"
                : "index";
    const wantBodies = typeof p.bodies === "boolean" ? p.bodies : view === "full";
    const bodyLimit = Math.max(0, Math.round(Number(p.bodyLimit) || 0));
    const query = String(p.query || "").trim();
    const snippetLen =
      p.snippetLen !== undefined && p.snippetLen !== null
        ? Math.max(0, Math.round(Number(p.snippetLen) || 0))
        : query
          ? 100
          : 0;
    const offset = Math.max(0, Math.round(Number(p.offset) || 0));
    const limit = Math.max(0, Math.round(Number(p.limit) || 0));
    const secList = Array.isArray(p.sections) ? p.sections.map((s) => String(s).trim()).filter(Boolean) : [];
    const secSet = new Set(secList);

    const allNodes = Array.isArray(wf.nodes) ? wf.nodes : [];
    const superChildren = new Map();
    const nonIoNodes = [];
    for (const n of allNodes) {
      if (!n) continue;
      if (typeof isSuperIoNode === "function" ? isSuperIoNode(n) : !!n.superIo) continue;
      nonIoNodes.push(n);
      if (n.parentSuperId) {
        superChildren.set(n.parentSuperId, (superChildren.get(n.parentSuperId) || 0) + 1);
      }
    }

    let scopeSet = null;
    let scopeInfo = null;
    if (p.scope && String(p.scope).trim() && !["global", "all", "*"].includes(String(p.scope).trim())) {
      const scRes = resolveSuperInWf(wf, p.scope);
      if (scRes && scRes.host) {
        const depth = p.scopeDepth === "all" ? "all" : "direct";
        scopeSet = collectScopeIds(wf, scRes.host, depth);
        scopeInfo = { hostId: scRes.host.id, hostTitle: scRes.host.title || "", depth };
      } else if (scRes && scRes.error) {
        scopeInfo = { error: scRes.error };
      }
    }

    let groupSet = null;
    if (p.group) {
      const gToken = String(p.group).trim();
      const gHit = (wf.groups || []).find((g) => g && (g.id === gToken || g.title === gToken));
      groupSet = new Set(gHit && Array.isArray(gHit.nodeIds) ? gHit.nodeIds : []);
    }

    const idSet = Array.isArray(p.ids) && p.ids.length ? new Set(p.ids.map(String)) : null;
    const kindSet = Array.isArray(p.kinds) && p.kinds.length ? new Set(p.kinds.map(String)) : null;
    const qLower = query.toLowerCase();

    const matched = nonIoNodes.filter((n) => {
      if (scopeSet && !scopeSet.has(n.id)) return false;
      if (groupSet && !groupSet.has(n.id)) return false;
      if (idSet && !idSet.has(n.id) && !idSet.has(String(n.title || ""))) return false;
      if (kindSet && !kindSet.has(n.kind)) return false;
      if (qLower) {
        const hay = [
          n.title,
          n.note,
          n.text,
          n.prompt,
          n.task,
          n.sourceName,
          n.mediaAsset,
          n.anyFile,
          n.formName,
          n.assetName,
          n.popupTitle,
          n.popupText,
          Array.isArray(n.tags) ? n.tags.join(" ") : "",
        ]
          .filter(Boolean)
          .join("\n")
          .toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });

    const totalMatched = matched.length;
    const paged =
      offset > 0 || limit > 0
        ? matched.slice(offset, limit > 0 ? offset + limit : undefined)
        : matched;

    const needPorts = (view === "config" || view === "full" || secSet.has("ports")) && typeof MTCanvasDoc === "object" && MTCanvasDoc;
    const docHost = needPorts && typeof canvasDocHost === "function" ? canvasDocHost() : null;

    const outNodes = [];
    const assetLoadTasks = [];
    for (const n of paged) {
      const item = {
        id: n.id,
        kind: n.kind,
        title: n.title || "",
        x: n.x,
        y: n.y,
      };
      if (view !== "index") {
        item.w = n.w;
        item.h = n.h;
      }
      if (n.parentSuperId) item.parentSuperId = n.parentSuperId;
      if (n.note) item.note = view === "index" ? clipReadStr(n.note, 80) : n.note;
      if (n.running) item.running = true;

      if (n.kind === "input_text" && typeof n.text === "string" && n.text.length) item.textLen = n.text.length;
      if (typeof n.prompt === "string" && n.prompt.length) item.promptLen = n.prompt.length;
      if (typeof n.task === "string" && n.task.length) item.taskLen = n.task.length;
      if (n.kind === "function" && typeof n.jscode === "string" && n.jscode.length) item.jscodeLen = n.jscode.length;

      if (n.kind === "input_image") {
        if (n.batch && Array.isArray(n.entries)) {
          const valid = n.entries.filter((e) => e && e.path);
          if (valid.length) {
            item.imageCount = valid.length;
            item.image = String(valid[0].title || basenameOf(valid[0].path));
          }
        } else if (n.imageAsset) {
          item.image = String(n.sourceName || basenameOf(n.imageAsset));
        }
      }
      if (n.kind === "input_audio" && n.mediaAsset) {
        item.audio = String(n.sourceName || basenameOf(n.mediaAsset));
      }
      if (n.kind === "input_video" && n.mediaAsset) {
        item.video = String(n.sourceName || basenameOf(n.mediaAsset));
      }
      if (n.kind === "input_any" && n.anyFile) {
        item.file = basenameOf(n.anyFile);
      }
      if (n.kind === "input_file" && Array.isArray(n.files) && n.files.length) {
        item.fileCount = n.files.length;
        const firstF = n.files[0];
        if (firstF) item.file = String(firstF.name || basenameOf(firstF.path || firstF));
      }
      if (n.kind === "input_form") {
        if (n.formName) item.formName = n.formName;
        if (Array.isArray(n.fields) && n.fields.length) item.fieldCount = n.fields.length;
      }
      if (n.kind === "input_batch" && Array.isArray(n.items) && n.items.length) {
        item.batchCount = n.items.length;
      }
      if (n.kind === "asset") {
        if (n.assetName || n.assetId) item.assetName = String(n.assetName || n.assetId);
        if (Array.isArray(n.items) && n.items.length) item.itemCount = n.items.length;
      }
      if (n.kind === "popup" && n.popupTitle) item.popupTitle = n.popupTitle;
      if (n.kind === "appnode" && n.appId) item.appId = n.appId;
      if (Array.isArray(n.loras) && n.loras.length) item.loraCount = n.loras.length;
      if (n.workflowId) item.workflowId = n.workflowId;
      if (n.kind === "super") {
        if (superChildren.has(n.id)) item.children = superChildren.get(n.id);
        if (n.superOpen) item.superOpen = true;
      }
      if (snippetLen > 0) {
        const raw = primaryBodyText(n);
        if (raw) item.snippet = clipReadStr(raw, snippetLen);
      }

      if (view === "layout" || view === "config" || view === "full") {
        if (Array.isArray(n.tags) && n.tags.length) item.tags = n.tags.slice();
        if (n.dev) {
          item.dev = true;
          if (n.devKind) item.devKind = n.devKind;
          if (n.devStatus) item.devStatus = n.devStatus;
          if (n.devColor) item.devColor = n.devColor;
        }
      }

      if (view === "config" || view === "full") {
        collectNodeConfigFields(n, view, item);
        if (n.kind === "super") {
          if (n.superOpen) item.superOpen = true;
          if (n.expandW) item.expandW = n.expandW;
          if (n.expandH) item.expandH = n.expandH;
        }
        if (n.kind === "input_image") {
          if (n.imageAsset) item.imagePath = n.imageAsset;
          if (n.batch && Array.isArray(n.entries) && n.entries.length) {
            item.imagePaths = n.entries.map((e) => e && e.path).filter(Boolean);
          }
        }
        if (n.kind === "input_audio" && n.mediaAsset) item.audioPath = n.mediaAsset;
        if (n.kind === "input_video" && n.mediaAsset) item.videoPath = n.mediaAsset;
        if (n.mediaAsset) item.mediaPath = n.mediaAsset;
        if (n.kind === "input_any" && n.anyFile) {
          item.anyFile = n.anyFile;
          item.filePath = n.anyFile;
        }
        if (n.kind === "input_file" && Array.isArray(n.files) && n.files.length) {
          item.files = n.files.map((f) =>
            typeof f === "string"
              ? { name: basenameOf(f), path: f }
              : {
                  id: f.id,
                  name: f.name || basenameOf(f.path || ""),
                  path: f.path || "",
                  rel: f.rel || "",
                  size: Number(f.size) || 0,
                  type: f.type || "",
                },
          );
        }
        if (n.kind === "input_form" && Array.isArray(n.fields)) item.fields = n.fields;
        if (typeof NParam === "object" && NParam && typeof NParam.eligible === "function" && NParam.eligible(n)) {
          item.paramKeys = NParam.schemaOf(n).map((s) => s.key);
        }
        if (n.kind === "asset" && docHost && typeof MTCanvasDoc.snapshotAssetNodeOf === "function") {
          const ai = MTCanvasDoc.snapshotAssetNodeOf(docHost, n);
          if (ai) item.assetItems = ai;
          if (wantBodies && typeof snapshotAssetItemsLoad === "function") {
            assetLoadTasks.push({ item, node: n });
          }
        }
        if (docHost && (secSet.has("ports") || MTCanvasDoc.snapshotHasFixedPorts(docHost, n))) {
          const ports = MTCanvasDoc.nodePortList(docHost, n, "in").concat(MTCanvasDoc.nodePortList(docHost, n, "out"));
          if (ports && ports.length) {
            item.ports = ports.map((pt) => {
              const po = { dir: pt.dir, index: pt.index, name: pt.name, kind: pt.kind };
              if (Array.isArray(pt.connectedTo) && pt.connectedTo.length) po.to = pt.connectedTo;
              return po;
            });
          }
        }
      }

      if (secSet.has("paramSchema")) {
        const ps = buildNodeParamSchema(n);
        if (ps.length) item.paramSchema = ps;
      }

      if (wantBodies) {
        if (n.kind === "input_text" || n.kind === "remotion" || n.kind === "deepseek_tts") {
          if (n.text) item.text = bodyLimit > 0 ? String(n.text).slice(0, bodyLimit) : String(n.text);
        }
        if (n.kind === "breeze_gen") {
          if (n.srcText) item.srcText = bodyLimit > 0 ? String(n.srcText).slice(0, bodyLimit) : String(n.srcText);
          if (n.refText) item.refText = bodyLimit > 0 ? String(n.refText).slice(0, bodyLimit) : String(n.refText);
          if (n.instruction) item.instruction = bodyLimit > 0 ? String(n.instruction).slice(0, bodyLimit) : String(n.instruction);
        }
        if (n.kind === "yue_gen") {
          if (n.lyrics) item.lyrics = bodyLimit > 0 ? String(n.lyrics).slice(0, bodyLimit) : String(n.lyrics);
          if (n.abc) item.abc = bodyLimit > 0 ? String(n.abc).slice(0, bodyLimit) : String(n.abc);
        }
        if (n.kind === "input_form" && n.values) item.values = n.values;
        if (n.kind === "popup" && n.popupText) {
          item.popupText = bodyLimit > 0 ? String(n.popupText).slice(0, bodyLimit) : String(n.popupText);
        }
        if (n.prompt) item.prompt = bodyLimit > 0 ? String(n.prompt).slice(0, bodyLimit) : String(n.prompt);
        if (n.task) item.task = bodyLimit > 0 ? String(n.task).slice(0, bodyLimit) : String(n.task);
        if (n.kind === "function" && n.jscode) {
          item.jscode = bodyLimit > 0 ? String(n.jscode).slice(0, bodyLimit) : String(n.jscode);
        }
        if (n.kind === "input_batch") {
          if (Array.isArray(n.columns)) item.columns = n.columns;
          if (Array.isArray(n.items)) item.items = n.items;
        }
        if (n.kind === "db_table" && Array.isArray(n.rows)) item.rows = n.rows;
        if (n.kind === "remotion" && n.remotionFiles) item.remotionFiles = n.remotionFiles;
      }

      if (secSet.has("outputs") && (n.output != null || n.error || n.ranAt || n.savedPath)) {
        const res = nodeResult(n);
        if (res.output != null) item.output = res.output;
        if (res.error) item.error = res.error;
        if (res.ranAt) item.ranAt = res.ranAt;
        if (n.savedPath) item.savedPath = n.savedPath;
      }

      outNodes.push(item);
    }

    if (assetLoadTasks.length && typeof assetItemAgentValue === "function") {
      await Promise.all(assetLoadTasks.map((t0) => snapshotAssetItemsLoad(t0.node).catch(() => {})));
      for (const t0 of assetLoadTasks) {
        const items = (t0.item.assetItems && t0.item.assetItems.items) || [];
        const rawItems = typeof assetItems === "function" ? assetItems(t0.node) : [];
        for (let i = 0; i < items.length; i++) {
          const val = rawItems[i] ? assetItemAgentValue(t0.node, rawItems[i]) : null;
          if (!val) continue;
          const txt = typeof val.text === "string" ? val.text : "";
          items[i].text = bodyLimit > 0 && txt.length > bodyLimit ? txt.slice(0, bodyLimit) : txt;
          items[i].textLen = txt.length;
          if (val.path) items[i].path = val.path;
        }
      }
    }

    const out = {
      ok: true,
      _compact: true,
      view,
      workflow: {
        id: String(wf.id || ""),
        name: String(wf.name || ""),
        nodeCount: nonIoNodes.length,
        workspace: String(wf.workspace || ""),
      },
      contentHash: hash,
    };
    if (scopeInfo) out.scope = scopeInfo;
    out.nodes = outNodes;
    if (offset > 0 || limit > 0) {
      out.page = {
        offset,
        limit,
        total: totalMatched,
        hasMore: offset + outNodes.length < totalMatched,
      };
    }

    const returnedSet = new Set(outNodes.map((n) => n.id));
    const wantWires = secSet.has("wires") || (view !== "index" && !secSet.size);
    if (wantWires) {
      out.wires = (wf.wires || [])
        .filter((w) => w && ((returnedSet.has(w.from) && returnedSet.has(w.to)) || ((w.grp || w.sup) && returnedSet.has(w.to))))
        .map((w) => {
          const item = { from: w.from, to: w.to };
          if (w.id) item.id = w.id;
          if (w.fromIndex) item.fromIndex = w.fromIndex;
          if (w.toIndex) item.toIndex = w.toIndex;
          if (w.pinned) item.pinned = true;
          if (w.grp) item.grp = w.grp;
          if (w.sup) item.sup = w.sup;
          if (w.rel) {
            item.rel = true;
            if (w.relLabel) item.relLabel = w.relLabel;
            if (w.relArrow) item.relArrow = w.relArrow;
          }
          return item;
        });
    }

    const wantGroups = secSet.has("groups") || (view !== "index" && !secSet.size);
    if (wantGroups && Array.isArray(wf.groups) && wf.groups.length) {
      out.groups = wf.groups.map((g) => {
        const item = { id: g.id, title: g.title, nodeIds: (g.nodeIds || []).slice() };
        if (Array.isArray(g.markIds) && g.markIds.length) item.markIds = g.markIds.slice();
        return item;
      });
    }

    const wantMarks = secSet.has("marks") || (view !== "index" && !secSet.size);
    if (wantMarks && Array.isArray(wf.marks) && wf.marks.length) {
      out.marks = wf.marks
        .filter((m) => m && (!scopeInfo || !scopeInfo.hostId || (m.parentSuperId || "") === scopeInfo.hostId))
        .map((m) => {
          const item = { id: m.id, kind: m.kind, x: m.x, y: m.y };
          if (m.w) item.w = m.w;
          if (m.h) item.h = m.h;
          if (m.text) item.text = m.text;
          if (m.color) item.color = m.color;
          if (m.fontSize) item.fontSize = m.fontSize;
          return item;
        });
    }

    if (secSet.has("superTree")) {
      out.superTree = nonIoNodes
        .filter((n) => n.kind === "super")
        .map((n) => ({
          id: n.id,
          title: n.title || "",
          parentSuperId: n.parentSuperId || "",
          children: superChildren.get(n.id) || 0,
          dev: !!n.dev || undefined,
          db: !!n.db || undefined,
        }));
    }

    if (secSet.has("media") && window.api && typeof window.api.mediaMeta === "function") {
      const entries = [];
      const paths = [];
      for (const n of paged) {
        for (const s of mediaPathsForNode(n)) {
          entries.push({ nodeId: n.id, title: n.title || "", slot: s.slot, role: s.role, path: s.path });
          if (!paths.includes(s.path)) paths.push(s.path);
        }
      }
      if (entries.length) {
        let meta = [];
        try {
          meta = (await window.api.mediaMeta(paths)) || [];
        } catch (_) {}
        const byPath = new Map(meta.filter((m) => m && m.path).map((m) => [String(m.path), m]));
        out.media = entries.map((e) => {
          const m = byPath.get(e.path);
          return m
            ? Object.assign(e, {
                exists: m.exists !== false,
                bytes: m.bytes,
                width: m.width,
                height: m.height,
                durationSec: m.durationSec,
              })
            : e;
        });
      }
    }

    if (secSet.has("workflows") && window.api && typeof window.api.wfList === "function") {
      const list = (await window.api.wfList()) || [];
      out.workflows = list.map((w) => ({
        id: w.id,
        name: w.name,
        nodes: w.nodes,
        workspace: w.workspace || "",
        active: String(w.id) === String(wf.id),
      }));
    }

    if (secSet.has("refs") && typeof MTCanvasDoc === "object" && MTCanvasDoc) {
      out.imageSizes = MTCanvasDoc.IMAGE_SIZES;
      out.defaultImageSize = MTCanvasDoc.DEFAULT_IMAGE_SIZE;
      if (typeof NODE_DEFAULTS === "object") out.kinds = MTCanvasDoc.kindsOf(NODE_DEFAULTS);
    }

    if (secSet.has("backends")) {
      out.backends = await collectBackendCatalogs(wf, window && window.api);
    }

    if (view === "index") {
      out.counts = {
        nodes: nonIoNodes.length,
        wires: (wf.wires || []).length,
        groups: (wf.groups || []).length,
        marks: (wf.marks || []).length,
      };
    }

    return out;
    };
    return typeof runAgainstWf === "function" ? runAgainstWf(wf, exec) : exec();
  }

  async function canvasManage(params) {
    const p = params || {};
    const action = String(p.action || "list").trim() || "list";
    const cur = wfNow();

    if (action === "list") {
      const list = window.api && typeof window.api.wfList === "function" ? (await window.api.wfList()) || [] : [];
      const q = String(p.query || "").trim().toLowerCase();
      const canvases = list
        .filter((w) => {
          if (!w) return false;
          if (!q) return true;
          return (
            String(w.name || "").toLowerCase().includes(q) ||
            String(w.workspace || "").toLowerCase().includes(q) ||
            String(w.id || "").toLowerCase().includes(q)
          );
        })
        .map((w) => ({
          id: w.id,
          name: w.name,
          nodes: w.nodes,
          workspace: w.workspace || "",
          active: !!(cur && String(cur.id) === String(w.id)),
        }));
      return {
        ok: true,
        action: "list",
        active: cur ? String(cur.id || "") : "",
        count: canvases.length,
        canvases,
      };
    }

    if (action === "create") {
      let ws = String(p.workspace || "").trim();
      if (ws && window.api && typeof window.api.fileIsDir === "function") {
        const okDir = await window.api.fileIsDir(ws);
        if (!okDir) return { ok: false, error: "INVALID_WORKSPACE", message: "工作目录不存在或不是目录：" + ws };
      }
      if (!ws) ws = String((cur && cur.workspace) || "").trim();
      const id = "wf_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      const name = String(p.name || "").trim() || "新画布";
      const wf = { id, name, nodes: [], wires: [], groups: [], marks: [], workspace: ws };
      const r = await window.api.wfSave(id, wf);
      if (r && r.ok === false) {
        return { ok: false, error: "CREATE_FAILED", message: "创建画布失败：" + String(r.error || "写盘失败") };
      }
      if (typeof trackWorkflow === "function") {
        try {
          trackWorkflow(id, name);
        } catch (_) {}
      }
      const shouldOpen = p.open !== false;
      if (shouldOpen && typeof loadWorkflow === "function") {
        await loadWorkflow(id);
      }
      const liveWf = wfNow();
      return {
        ok: true,
        action: "create",
        canvas: { id, name, workspace: ws, active: shouldOpen },
        contentHash: fastContentHash(liveWf && liveWf.id === id ? liveWf : wf),
      };
    }

    if (action === "open") {
      const wf = p.canvas ? await window.MTNodeMcp.resolveWf(p.canvas) : cur;
      if (!wf) return { ok: false, error: "NO_CANVAS", message: "找不到目标画布" };
      if ((!cur || cur.id !== wf.id) && typeof loadWorkflow === "function") {
        await loadWorkflow(wf.id);
      }
      let fitted = false;
      if (p.fit !== false && typeof fitCanvas === "function") {
        fitCanvas();
        fitted = true;
      }
      return {
        ok: true,
        action: "open",
        canvas: { id: wf.id, name: wf.name || "", workspace: wf.workspace || "", active: true },
        fitted,
        contentHash: fastContentHash(wfNow() || wf),
      };
    }

    if (action === "fit") {
      const wf = p.canvas ? await window.MTNodeMcp.resolveWf(p.canvas) : cur;
      if (!wf) return { ok: false, error: "NO_CANVAS", message: "没有可用的画布" };
      if ((!cur || cur.id !== wf.id) && typeof loadWorkflow === "function") {
        await loadWorkflow(wf.id);
      }
      if (typeof fitCanvas === "function") fitCanvas();
      return {
        ok: true,
        action: "fit",
        canvas: { id: wf.id, name: wf.name || "" },
      };
    }

    if (action === "rename") {
      const name = String(p.name || "").trim();
      if (!name) return { ok: false, error: "NO_NAME", message: "rename 需要 name" };
      const wf = p.canvas ? await window.MTNodeMcp.resolveWf(p.canvas) : cur;
      if (!wf) return { ok: false, error: "NO_CANVAS", message: "找不到目标画布" };
      if (typeof renameWorkflowByRef === "function") {
        await renameWorkflowByRef(wf.id, name);
      } else {
        wf.name = name;
        if (typeof persistWf === "function") persistWf(wf);
        else if (window.api && typeof window.api.wfSave === "function") await window.api.wfSave(wf.id, wf);
      }
      return {
        ok: true,
        action: "rename",
        canvas: { id: wf.id, name },
      };
    }

    if (action === "setWorkspace") {
      const ws = String(p.workspace || "").trim();
      if (ws && window.api && typeof window.api.fileIsDir === "function") {
        const okDir = await window.api.fileIsDir(ws);
        if (!okDir) return { ok: false, error: "INVALID_WORKSPACE", message: "工作目录不存在或不是目录：" + ws };
      }
      const wf = p.canvas ? await window.MTNodeMcp.resolveWf(p.canvas) : cur;
      if (!wf) return { ok: false, error: "NO_CANVAS", message: "找不到目标画布" };
      wf.workspace = ws;
      if (typeof persistWf === "function") persistWf(wf);
      else if (window.api && typeof window.api.wfSave === "function") await window.api.wfSave(wf.id, wf);
      if (cur && cur.id === wf.id && typeof renderStatus === "function") renderStatus();
      return {
        ok: true,
        action: "setWorkspace",
        canvas: { id: wf.id, name: wf.name || "", workspace: ws },
        contentHash: fastContentHash(wf),
      };
    }

    if (action === "undo" || action === "redo") {
      const wf = p.canvas ? await window.MTNodeMcp.resolveWf(p.canvas) : cur;
      if (!wf) return { ok: false, error: "NO_CANVAS", message: "没有可用的画布" };
      if ((!cur || cur.id !== wf.id) && typeof loadWorkflow === "function") {
        await loadWorkflow(wf.id);
      }
      if (action === "undo" && typeof undo === "function") undo();
      if (action === "redo" && typeof redo === "function") redo();
      const liveWf = wfNow() || wf;
      return {
        ok: true,
        action,
        canvas: { id: liveWf.id, name: liveWf.name || "" },
        contentHash: fastContentHash(liveWf),
      };
    }

    if (action === "select") {
      const wf = p.canvas ? await window.MTNodeMcp.resolveWf(p.canvas) : cur;
      if (!wf) return { ok: false, error: "NO_CANVAS", message: "没有可用的画布" };
      if ((!cur || cur.id !== wf.id) && typeof loadWorkflow === "function") {
        await loadWorkflow(wf.id);
      }
      const tokens = Array.isArray(p.ids) ? p.ids : p.node ? [p.node] : [];
      const picked = [];
      const nodes = Array.isArray(wf.nodes) ? wf.nodes : [];
      for (const tok of tokens) {
        const hit = resolveNodeRefInList(nodes, tok);
        if (hit && !picked.includes(hit.id)) picked.push(hit.id);
      }
      if (typeof S === "object" && S) {
        S.selSet = new Set(picked);
        S.sel = picked[0] || null;
        S.selGroup = null;
        S.selWire = null;
        if (typeof renderCanvas === "function") renderCanvas();
      }
      return {
        ok: true,
        action: "select",
        canvas: { id: wf.id, name: wf.name || "" },
        selected: picked,
      };
    }

    if (action === "enterSuper") {
      const wf = p.canvas ? await window.MTNodeMcp.resolveWf(p.canvas) : cur;
      if (!wf) return { ok: false, error: "NO_CANVAS", message: "没有可用的画布" };
      if ((!cur || cur.id !== wf.id) && typeof loadWorkflow === "function") {
        await loadWorkflow(wf.id);
      }
      const token = String(p.scope || p.superId || "").trim();
      if (!token) {
        if (typeof resetSuperFocus === "function") resetSuperFocus();
        if (typeof renderCanvas === "function") renderCanvas();
        return { ok: true, action: "enterSuper", superFocus: "" };
      }
      const sc = resolveSuperInWf(wf, token);
      if (sc && sc.error) return { ok: false, error: "NO_SUPER", message: sc.error };
      if (!sc || !sc.host) return { ok: false, error: "NO_SUPER", message: "找不到节点层：" + token };
      if (typeof enterSuper === "function") enterSuper(sc.host, { toast: false });
      else if (typeof setSuperFocus === "function") setSuperFocus(sc.host.id);
      return {
        ok: true,
        action: "enterSuper",
        superFocus: sc.host.id,
        title: sc.host.title || "",
      };
    }

    return { ok: false, error: "BAD_ACTION", message: "未知 canvas_list action：" + action };
  }

  /* ── canvas_edit 增强预处理（auto-alias / upsert / appendText / replaceText / arrange / focus）── */

  function resolveNodeRefInList(nodes, token) {
    const s = String(token || "").trim();
    if (!s) return null;
    const byId = nodes.find((n) => n && n.id === s);
    if (byId) return byId;
    const byTitle = nodes.filter((n) => n && String(n.title || "") === s);
    return byTitle.length === 1 ? byTitle[0] : null;
  }

  function rewriteRefToken(token, aliasToId) {
    const s = String(token || "").trim();
    return s && aliasToId.has(s) ? aliasToId.get(s) : token;
  }

  function applyTextPatchOps(curText, patch, label, warnings) {
    let txt = String(curText == null ? "" : curText);
    if (patch.replaceText !== undefined) {
      const ops = Array.isArray(patch.replaceText) ? patch.replaceText : [patch.replaceText];
      for (const op of ops) {
        if (!op || typeof op !== "object") continue;
        const find = op.find != null ? String(op.find) : "";
        const rep = op.replace != null ? String(op.replace) : "";
        if (!find) continue;
        if (op.all) {
          if (!txt.includes(find)) warnings.push("replaceText 未匹配到文本：" + find + "（" + label + "）");
          else txt = txt.split(find).join(rep);
        } else {
          const idx = txt.indexOf(find);
          if (idx < 0) warnings.push("replaceText 未匹配到文本：" + find + "（" + label + "）");
          else txt = txt.slice(0, idx) + rep + txt.slice(idx + find.length);
        }
      }
    }
    if (patch.appendText != null) {
      txt = txt + String(patch.appendText);
    }
    return txt;
  }

  const SHORTHAND_KINDS = {
    image: "input_image",
    img: "input_image",
    text: "input_text",
    audio: "input_audio",
    video: "input_video",
    file: "input_any",
    form: "input_form",
    batch: "input_batch",
    save_text: "save",
    save_image: "save",
  };

  function normEditKind(k) {
    const s = String(k || "").trim();
    return SHORTHAND_KINDS[s] || s;
  }

  function extractMediaChecks(spec, token, isCreate) {
    const out = [];
    const k = normEditKind(spec.kind);
    const mediaPath =
      spec.audioPath != null ? spec.audioPath
        : spec.videoPath != null ? spec.videoPath
          : spec.mediaPath != null ? spec.mediaPath
            : spec.mediaAsset != null ? spec.mediaAsset
              : spec.filePath != null ? spec.filePath
                : spec.anyFile != null ? spec.anyFile
                  : spec.path;
    if (mediaPath != null && String(mediaPath).trim()) {
      out.push({
        token,
        kind: k,
        path: String(mediaPath).trim(),
        autoConvert: !!spec.autoConvert,
      });
    }
    if (Array.isArray(spec.filePaths)) {
      for (const fp of spec.filePaths) {
        if (fp != null && String(fp).trim()) {
          out.push({ token, kind: k, path: String(fp).trim(), isFileList: true });
        }
      }
    }
    if (Array.isArray(spec.files)) {
      for (const f of spec.files) {
        const fp = typeof f === "string" ? f : f && (f.path || f.file);
        if (fp != null && String(fp).trim()) {
          out.push({ token, kind: k, path: String(fp).trim(), isFileList: true });
        }
      }
    }
    if ((k === "asset" || !isCreate) && (spec.assetId != null || spec.assetName != null)) {
      out.push({
        token,
        kind: "asset",
        assetId: spec.assetId != null ? String(spec.assetId).trim() : "",
        assetName: spec.assetName != null ? String(spec.assetName).trim() : "",
      });
    }
    return out;
  }

  function prepareCanvasEdit(wf, rawParams) {
    const p = Object.assign({}, rawParams || {});
    const nodes = (wf && Array.isArray(wf.nodes) && wf.nodes) || [];
    const extraWarnings = [];
    const aliasToId = new Map();

    const creates = Array.isArray(p.create) ? p.create.map((x) => Object.assign({}, x)) : [];
    const updates = Array.isArray(p.update) ? p.update.map((x) => Object.assign({}, x)) : [];
    const usedAliases = new Set();
    for (const c of creates) if (c && c.alias) usedAliases.add(String(c.alias));
    let autoSeq = 1;
    const nextAlias = (prefix) => {
      let cand;
      do {
        cand = prefix + autoSeq++;
      } while (usedAliases.has(cand));
      usedAliases.add(cand);
      return cand;
    };

    for (const c of creates) {
      if (!c.alias) c.alias = nextAlias("_a");
      if (c.kind) c.kind = normEditKind(c.kind);
    }

    if (Array.isArray(p.upsert)) {
      for (const raw of p.upsert) {
        if (!raw || typeof raw !== "object") continue;
        const item = Object.assign({}, raw);
        const matchToken = item.id || item.matchTitle || item.title || "";
        const hit = matchToken ? resolveNodeRefInList(nodes, matchToken) : null;
        if (hit) {
          if (item.alias) aliasToId.set(String(item.alias), hit.id);
          const patch = Object.assign({}, item);
          delete patch.kind;
          delete patch.matchTitle;
          delete patch.alias;
          patch.id = hit.id;
          if (!patch.setTitle && item.matchTitle && item.title && item.title !== item.matchTitle) {
            patch.setTitle = item.title;
          }
          delete patch.title;
          updates.push(patch);
        } else {
          const spec = Object.assign({}, item);
          delete spec.matchTitle;
          if (spec.kind) spec.kind = normEditKind(spec.kind);
          if (!spec.alias) spec.alias = nextAlias("_u");
          creates.push(spec);
        }
      }
    }

    if (aliasToId.size) {
      if (Array.isArray(p.connect)) {
        p.connect = p.connect.map((w) =>
          Object.assign({}, w, {
            from: rewriteRefToken(w.from, aliasToId),
            to: rewriteRefToken(w.to, aliasToId),
          }),
        );
      }
      if (Array.isArray(p.disconnect)) {
        p.disconnect = p.disconnect.map((w) =>
          Object.assign({}, w, {
            from: rewriteRefToken(w.from, aliasToId),
            to: rewriteRefToken(w.to, aliasToId),
          }),
        );
      }
      if (Array.isArray(p.superConnect)) {
        p.superConnect = p.superConnect.map((w) =>
          Object.assign({}, w, {
            from: rewriteRefToken(w.from, aliasToId),
            to: rewriteRefToken(w.to, aliasToId),
          }),
        );
      }
      if (p.group && Array.isArray(p.group.nodes)) {
        p.group = Object.assign({}, p.group, {
          nodes: p.group.nodes.map((t0) => rewriteRefToken(t0, aliasToId)),
        });
      }
      if (Array.isArray(p.groups)) {
        p.groups = p.groups.map((g) =>
          Array.isArray(g && g.nodes)
            ? Object.assign({}, g, { nodes: g.nodes.map((t0) => rewriteRefToken(t0, aliasToId)) })
            : g,
        );
      }
    }

    for (const u of updates) {
      if (!u || (u.appendText === undefined && u.replaceText === undefined)) continue;
      const hit =
        (u.id && resolveNodeRefInList(nodes, u.id)) ||
        (u.title && resolveNodeRefInList(nodes, u.title)) ||
        (u.alias && creates.find((c) => c.alias === u.alias)) ||
        null;
      if (hit) {
        const field =
          hit.kind === "input_text" || hit.kind === "remotion" || hit.kind === "deepseek_tts"
            ? "text"
            : hit.kind === "agent_task"
              ? "task"
              : "prompt";
        const baseVal = u[field] !== undefined ? u[field] : hit[field];
        u[field] = applyTextPatchOps(baseVal, u, hit.title || hit.id || u.alias || "", extraWarnings);
      } else {
        extraWarnings.push("未找到用于 appendText/replaceText 的目标节点：" + (u.id || u.title || u.alias || ""));
      }
      delete u.appendText;
      delete u.replaceText;
    }

    /* 收集媒体/文件/素材校验列表（异步 existence / assetsScan / copy 在 postCanvasEdit 执行） */
    const mediaChecks = [];
    const loraChecks = [];
    for (const c of creates) {
      if (c && typeof c === "object") {
        mediaChecks.push(...extractMediaChecks(c, c.alias, true));
        if (c.loras !== undefined) loraChecks.push({ token: c.alias, kind: normEditKind(c.kind) });
      }
    }
    for (const u of updates) {
      if (u && typeof u === "object") {
        mediaChecks.push(...extractMediaChecks(u, u.id || u.alias || u.title, false));
        if (u.loras !== undefined) loraChecks.push({ token: u.id || u.alias || u.title, kind: normEditKind(u.kind || "") });
      }
    }

    /* 拆分增强连接/断开（组线、wireId、强删固定线） */
    const groupConnects = [];
    if (Array.isArray(p.connect)) {
      const normalConnects = [];
      for (const w of p.connect) {
        if (w && (w.fromGroup != null || w.fromSuperGroup != null)) {
          groupConnects.push(
            Object.assign({}, w, {
              to: rewriteRefToken(w.to, aliasToId),
              fromSuperGroup: w.fromSuperGroup != null ? rewriteRefToken(w.fromSuperGroup, aliasToId) : undefined,
            }),
          );
        } else {
          normalConnects.push(w);
        }
      }
      if (normalConnects.length) p.connect = normalConnects;
      else delete p.connect;
    }

    const extraDisconnects = [];
    if (Array.isArray(p.disconnect)) {
      const normalDisc = [];
      for (const d of p.disconnect) {
        if (
          d &&
          (d.id != null ||
            d.fromGroup != null ||
            d.fromSuperGroup != null ||
            d.fromIndex != null ||
            d.toIndex != null ||
            d.force === true)
        ) {
          extraDisconnects.push(
            Object.assign({}, d, {
              from: d.from != null ? rewriteRefToken(d.from, aliasToId) : undefined,
              to: d.to != null ? rewriteRefToken(d.to, aliasToId) : undefined,
              fromSuperGroup: d.fromSuperGroup != null ? rewriteRefToken(d.fromSuperGroup, aliasToId) : undefined,
            }),
          );
        } else {
          normalDisc.push(d);
        }
      }
      if (normalDisc.length) p.disconnect = normalDisc;
      else delete p.disconnect;
    }

    const rewriteArrTokens = (arr) =>
      Array.isArray(arr)
        ? arr.map((x) => {
            if (typeof x === "string") return rewriteRefToken(x, aliasToId);
            if (x && typeof x === "object" && (x.id != null || x.target != null || x.node != null)) {
              const out = Object.assign({}, x);
              if (out.id != null) out.id = rewriteRefToken(out.id, aliasToId);
              if (out.target != null) out.target = rewriteRefToken(out.target, aliasToId);
              if (out.node != null) out.node = rewriteRefToken(out.node, aliasToId);
              return out;
            }
            return x;
          })
        : null;

    const postOps = {
      mediaChecks,
      groupConnects,
      extraDisconnects,
      updateWires: Array.isArray(p.updateWires)
        ? p.updateWires.map((w) =>
            w && typeof w === "object"
              ? Object.assign({}, w, {
                  from: w.from != null ? rewriteRefToken(w.from, aliasToId) : undefined,
                  to: w.to != null ? rewriteRefToken(w.to, aliasToId) : undefined,
                })
              : w,
          )
        : null,
      updateGroups: Array.isArray(p.updateGroups)
        ? p.updateGroups.map((g) => {
            if (!g || typeof g !== "object") return g;
            const copy = Object.assign({}, g);
            for (const k of ["addNodes", "removeNodes", "setNodes"]) {
              if (Array.isArray(copy[k])) copy[k] = copy[k].map((tok) => rewriteRefToken(tok, aliasToId));
            }
            return copy;
          })
        : null,
      ungroup: Array.isArray(p.ungroup) ? p.ungroup.slice() : null,
      deleteGroups: Array.isArray(p.deleteGroups) ? p.deleteGroups.slice() : null,
      duplicate: rewriteArrTokens(p.duplicate),
      duplicateMarks: Array.isArray(p.duplicateMarks) ? p.duplicateMarks.slice() : null,
      convertNodes: rewriteArrTokens(p.convertNodes),
      clearOutputs: p.clearOutputs === true || typeof p.clearOutputs === "string"
        ? p.clearOutputs
        : rewriteArrTokens(p.clearOutputs),
      explodeBatch: rewriteArrTokens(p.explodeBatch),
      focusNodes: rewriteArrTokens(p.focusNodes),
      focusSuper: p.focusSuper !== undefined ? rewriteRefToken(String(p.focusSuper || ""), aliasToId) : undefined,
      loraChecks,
    };

    if (creates.length) p.create = creates;
    else delete p.create;
    if (updates.length) p.update = updates;
    else delete p.update;

    const arrange = p.arrange && typeof p.arrange === "object" ? Object.assign({}, p.arrange) : null;
    const focus = p.focus === true;
    for (const k of [
      "upsert",
      "arrange",
      "focus",
      "updateWires",
      "updateGroups",
      "ungroup",
      "deleteGroups",
      "duplicate",
      "duplicateMarks",
      "convertNodes",
      "clearOutputs",
      "explodeBatch",
      "focusNodes",
      "focusSuper",
    ]) {
      delete p[k];
    }

    return { editParams: p, arrange, focus, aliasToId, extraWarnings, postOps };
  }

  function arrangeCardsOnWf(wf, arrange, prep, receipt) {
    const a = arrange && typeof arrange === "object" ? arrange : {};
    const nodes = (wf && Array.isArray(wf.nodes) && wf.nodes) || [];
    const createdAliasMap = new Map();
    for (const c of (receipt && receipt.created) || []) {
      if (c && c.alias && c.id) createdAliasMap.set(c.alias, c.id);
    }

    let targetNodes = [];
    if (Array.isArray(a.nodes) && a.nodes.length) {
      const seen = new Set();
      for (const tok of a.nodes) {
        const s = String(tok || "").trim();
        const mappedId =
          createdAliasMap.get(s) || (prep && prep.aliasToId && prep.aliasToId.get(s)) || s;
        const n = resolveNodeRefInList(nodes, mappedId);
        if (n && !seen.has(n.id)) {
          seen.add(n.id);
          targetNodes.push(n);
        }
      }
    } else {
      const touched = new Set();
      for (const c of (receipt && receipt.created) || []) if (c && c.id) touched.add(c.id);
      for (const u of (receipt && receipt.updated) || []) if (u && u.id) touched.add(u.id);
      if (prep && prep.aliasToId) for (const id of prep.aliasToId.values()) touched.add(id);
      targetNodes = nodes.filter((n) => n && touched.has(n.id));
      if (!targetNodes.length) {
        targetNodes = nodes.filter((n) => n && !(typeof isSuperIoNode === "function" ? isSuperIoNode(n) : !!n.superIo));
      }
    }
    if (!targetNodes.length) return null;

    const gapX = Math.max(8, snap8(a.gapX != null ? a.gapX : 32));
    const gapY = Math.max(8, snap8(a.gapY != null ? a.gapY : 32));
    const cardW = a.cardW != null ? Math.max(120, snap8(a.cardW)) : 0;
    const cardH = a.cardH != null ? Math.max(80, snap8(a.cardH)) : 0;
    for (const n of targetNodes) {
      if (cardW) n.w = cardW;
      if (cardH) n.h = cardH;
    }

    const targetIds = new Set(targetNodes.map((n) => n.id));
    const scopeParent = String((targetNodes[0] && targetNodes[0].parentSuperId) || "");
    const others = nodes.filter(
      (n) =>
        n &&
        !targetIds.has(n.id) &&
        !(typeof isSuperIoNode === "function" ? isSuperIoNode(n) : !!n.superIo) &&
        String(n.parentSuperId || "") === scopeParent,
    );

    let startX = a.startX != null ? snap8(a.startX) : 48;
    let startY = a.startY != null ? snap8(a.startY) : 48;
    if (a.startX == null && a.startY == null && others.length) {
      let minX = Infinity;
      let maxY = -Infinity;
      for (const o of others) {
        minX = Math.min(minX, Number(o.x) || 0);
        maxY = Math.max(maxY, (Number(o.y) || 0) + (Number(o.h) || 160));
      }
      startX = snap8(isFinite(minX) ? minX : 48);
      startY = snap8(isFinite(maxY) ? maxY + gapY : 48);
    }

    const mode = a.mode === "row" || a.mode === "column" ? a.mode : "grid";
    if (mode === "row") {
      let cx = startX;
      for (const n of targetNodes) {
        n.x = snap8(cx);
        n.y = startY;
        cx = n.x + (Number(n.w) || 240) + gapX;
      }
    } else if (mode === "column") {
      let cy = startY;
      for (const n of targetNodes) {
        n.x = startX;
        n.y = snap8(cy);
        cy = n.y + (Number(n.h) || 140) + gapY;
      }
    } else {
      const cols = Math.max(1, Math.round(Number(a.cols) || Math.min(4, Math.ceil(Math.sqrt(targetNodes.length)))));
      const rows = Math.ceil(targetNodes.length / cols);
      const colW = new Array(cols).fill(0);
      const rowH = new Array(rows).fill(0);
      for (let idx = 0; idx < targetNodes.length; idx++) {
        const r = Math.floor(idx / cols);
        const c = idx % cols;
        const n = targetNodes[idx];
        colW[c] = Math.max(colW[c], Number(n.w) || 240);
        rowH[r] = Math.max(rowH[r], Number(n.h) || 140);
      }
      const colX = new Array(cols).fill(startX);
      for (let c = 1; c < cols; c++) colX[c] = snap8(colX[c - 1] + colW[c - 1] + gapX);
      const rowY = new Array(rows).fill(startY);
      for (let r = 1; r < rows; r++) rowY[r] = snap8(rowY[r - 1] + rowH[r - 1] + gapY);
      for (let idx = 0; idx < targetNodes.length; idx++) {
        const r = Math.floor(idx / cols);
        const c = idx % cols;
        targetNodes[idx].x = colX[c];
        targetNodes[idx].y = rowY[r];
      }
    }

    let maxX = -Infinity;
    let maxY = -Infinity;
    const byId = new Map(targetNodes.map((n) => [n.id, n]));
    for (const n of targetNodes) {
      maxX = Math.max(maxX, n.x + (Number(n.w) || 240));
      maxY = Math.max(maxY, n.y + (Number(n.h) || 140));
    }
    for (const arr of [(receipt && receipt.created) || [], (receipt && receipt.updated) || []]) {
      for (const item of arr) {
        const n = item && item.id ? byId.get(item.id) : null;
        if (!n) continue;
        item.x = n.x;
        item.y = n.y;
        item.w = n.w;
        item.h = n.h;
      }
    }
    return { mode, count: targetNodes.length, bounds: { x: startX, y: startY, maxX, maxY } };
  }

  function resolveNodeRefWithAliases(wf, token, createdAliasMap, aliasToId) {
    const s = String(token || "").trim();
    if (!s) return null;
    const nodes = (wf && Array.isArray(wf.nodes) && wf.nodes) || [];
    const mapped = (createdAliasMap && createdAliasMap.get(s)) || (aliasToId && aliasToId.get(s)) || s;
    return resolveNodeRefInList(nodes, mapped);
  }

  function resolveGroupRefInWf(wf, token) {
    const s = String(token || "").trim();
    if (!s) return null;
    const groups = (wf && Array.isArray(wf.groups) && wf.groups) || [];
    const byId = groups.find((g) => g && g.id === s);
    if (byId) return byId;
    const byTitle = groups.filter((g) => g && String(g.title || "") === s);
    return byTitle.length === 1 ? byTitle[0] : null;
  }

  function resolveMarkRefInWf(wf, token) {
    const s = String(token || "").trim();
    if (!s) return null;
    const marks = (wf && Array.isArray(wf.marks) && wf.marks) || [];
    const byId = marks.find((m) => m && m.id === s);
    if (byId) return byId;
    const byText = marks.filter((m) => m && String(m.text || "") === s);
    return byText.length === 1 ? byText[0] : null;
  }

  function nextGenId(prefix) {
    if (typeof uid === "function") return uid(prefix);
    return String(prefix || "id") + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function cloneSubtreeFallback(wf, roots, dx, dy) {
    const nodes = Array.isArray(wf.nodes) ? wf.nodes : [];
    const set = new Set();
    const q = [];
    for (const r of roots) {
      if (r && !set.has(r.id)) {
        set.add(r.id);
        q.push(r.id);
      }
    }
    while (q.length) {
      const pid = q.shift();
      for (const n of nodes) {
        if (n && n.parentSuperId === pid && !set.has(n.id)) {
          set.add(n.id);
          q.push(n.id);
        }
      }
    }
    const idMap = new Map();
    const cps = [];
    for (const id of set) {
      const orig = nodes.find((n) => n && n.id === id);
      if (!orig) continue;
      const cp = JSON.parse(JSON.stringify(orig));
      cp.id = nextGenId("n");
      idMap.set(orig.id, cp.id);
      cps.push(cp);
    }
    for (const cp of cps) {
      if (cp.parentSuperId && idMap.has(cp.parentSuperId)) {
        cp.parentSuperId = idMap.get(cp.parentSuperId);
      } else {
        cp.x = snap8((Number(cp.x) || 0) + dx);
        cp.y = snap8((Number(cp.y) || 0) + dy);
      }
      if (typeof clearNodeRunState === "function") {
        clearNodeRunState(cp);
      } else {
        cp.output = null;
        cp.batchOutputs = null;
        cp.error = null;
        cp.ranAt = 0;
        cp.running = false;
      }
    }
    const wireCps = [];
    for (const w of Array.isArray(wf.wires) ? wf.wires : []) {
      if (!w || !idMap.has(w.from) || !idMap.has(w.to)) continue;
      const nw = JSON.parse(JSON.stringify(w));
      nw.id = nextGenId("w");
      nw.from = idMap.get(w.from);
      nw.to = idMap.get(w.to);
      wireCps.push(nw);
    }
    return { cps, idMap, wireCps };
  }

  function resetNodeOutputsLocal(n, wf) {
    if (!n) return;
    if (typeof clearNodeRunState === "function") {
      clearNodeRunState(n);
    } else {
      n.output = null;
      n.batchOutputs = null;
      n.error = null;
      n.ranAt = 0;
      n.attemptOutputs = null;
      n.attemptsDone = 0;
      n.running = false;
      n.savedPaths = [];
      n.savedPath = "";
      n.savedBody = "";
      n.savedAt = 0;
    }
    if (typeof clearDownstream === "function") {
      clearDownstream(n.id);
    }
  }

  async function postCanvasEdit(wf, prep, receipt) {
    if (!receipt || typeof receipt !== "object") return receipt;
    const warnings = Array.isArray(receipt.warnings) ? receipt.warnings.slice() : [];
    if (prep && Array.isArray(prep.extraWarnings) && prep.extraWarnings.length) {
      warnings.push(...prep.extraWarnings);
    }
    const targetWf = wf || wfNow();
    const createdAliasMap = new Map();
    for (const c of (receipt && receipt.created) || []) {
      if (c && c.alias && c.id) createdAliasMap.set(c.alias, c.id);
    }
    const aliasToId = (prep && prep.aliasToId) || new Map();
    const resolveNode = (tok) => resolveNodeRefWithAliases(targetWf, tok, createdAliasMap, aliasToId);

    const baseHadWrites =
      receipt.message !== "没有改动" ||
      (Array.isArray(receipt.created) && receipt.created.length > 0) ||
      (Array.isArray(receipt.updated) && receipt.updated.length > 0) ||
      (Array.isArray(receipt.connected) && receipt.connected.length > 0) ||
      (Array.isArray(receipt.removed) && receipt.removed.length > 0);
    let mutated = false;
    let historyPushed = false;
    const ensureHistoryOnce = () => {
      if (!mutated && !baseHadWrites && !historyPushed && typeof pushHistory === "function") {
        try {
          pushHistory();
        } catch (_) {}
        historyPushed = true;
      }
      mutated = true;
    };

    const postOps = (prep && prep.postOps) || {};

    /* 0) Krea2 / MOSS Image LoRA 目录规范化校验 + 触发词补全 */
    if (targetWf && Array.isArray(postOps.loraChecks) && postOps.loraChecks.length) {
      let krea2Cat = null;
      let mossCat = null;
      for (const lc of postOps.loraChecks) {
        const n = resolveNode(lc.token);
        if (!n || !Array.isArray(n.loras) || !n.loras.length) continue;
        let items = null;
        if (n.kind === "krea2_gen" && window.api && typeof window.api.krea2ListLoras === "function") {
          if (krea2Cat === null) {
            try {
              const r = await window.api.krea2ListLoras();
              krea2Cat = Array.isArray(r) ? r : (r && (r.loras || r.items)) || [];
            } catch (_) {
              krea2Cat = [];
            }
          }
          items = krea2Cat;
        } else if (n.kind === "mossimage_gen" && window.api && typeof window.api.mossimageListLoras === "function") {
          if (mossCat === null) {
            try {
              const r = await window.api.mossimageListLoras();
              mossCat = Array.isArray(r) ? r : (r && (r.loras || r.items)) || [];
            } catch (_) {
              mossCat = [];
            }
          }
          items = mossCat;
        }
        if (!items || !items.length) continue;
        for (const l of n.loras) {
          if (!l || !l.name) continue;
          const q = String(l.name).trim().toLowerCase();
          const hit = items.find(
            (x) =>
              x &&
              (String(x.filename || "").toLowerCase() === q ||
                String(x.name || "").toLowerCase() === q ||
                String(x.id || "").toLowerCase() === q),
          );
          if (hit) {
            if (hit.filename && l.name !== hit.filename) {
              l.name = String(hit.filename);
              mutated = true;
            }
            if (!l.triggerWords && hit.triggerWords) {
              l.triggerWords = String(hit.triggerWords).trim();
              mutated = true;
            }
            if (hit.installed === false) {
              warnings.push("LoRA 未安装或未找到：" + l.name + '（可用 sections:["backends"] 查询已安装 LoRA）');
            }
          } else {
            warnings.push("LoRA 未安装或未找到：" + l.name + '（可用 sections:["backends"] 查询已安装 LoRA）');
          }
        }
      }
    }

    /* 0.5) ComfyUI 工作流节点若刚设置 workflowId 且尚未拉取 wfParams，则自动拉取 */
    if (targetWf && Array.isArray(targetWf.nodes)) {
      const comfyPluginByKind = {
        video_gen: "minimax-h3",
        flux3klein_gen: "flux3-klein-local",
        qwenimage_gen: "qwen-image-local",
        krea2_gen: "krea2-local",
        mossimage_gen: "moss-image-local",
        infinitetalk_gen: "infinitetalk-local",
      };
      for (const n of targetWf.nodes) {
        if (!n || !String(n.workflowId || "").trim()) continue;
        if (Array.isArray(n.wfParams) && n.wfParams.length) continue;
        if (n.kind === "video_gen" && typeof loadVideoGenWfMeta === "function") {
          try { await loadVideoGenWfMeta(n, n.workflowId, { onlyMissing: true }); } catch (_) {}
        } else if (typeof loadComfyNodeWfMeta === "function" && typeof isComfyWorkflowNode === "function" && isComfyWorkflowNode(n)) {
          try { await loadComfyNodeWfMeta(n, n.workflowId); } catch (_) {}
        } else if (comfyPluginByKind[n.kind] && window.api && typeof window.api.comfyWfGet === "function") {
          try {
            const r = await window.api.comfyWfGet(comfyPluginByKind[n.kind], String(n.workflowId).trim());
            if (r && r.ok) {
              const rec = r.record || {};
              const scan = r.scan || {};
              n.wfMeta = {
                id: String(rec.id || n.workflowId),
                title: String(rec.title || n.workflowId),
                format: String(rec.format || "api"),
                group: String(rec.group || ""),
                executable: rec.executable !== false,
                candidates: Array.isArray(scan.candidates) ? scan.candidates : [],
                outputs: Array.isArray(scan.outputs) ? scan.outputs : [],
              };
              n.wfParams = (Array.isArray(r.suggestedParams) ? r.suggestedParams : []).map((p) =>
                Object.assign({ exposure: "port" }, p),
              );
              if (Array.isArray(scan.outputs) && scan.outputs.length) {
                n.wfOutputs = scan.outputs.map((o, idx) => ({
                  key: "out_" + idx,
                  nodeId: String(o.nodeId || ""),
                  kind: o.kind || (n.kind === "video_gen" || n.kind === "infinitetalk_gen" ? "video" : "image"),
                  label: String(o.title || o.label || "输出 " + (idx + 1)),
                  enabled: true,
                }));
              }
              mutated = true;
            }
          } catch (_) {}
        }
      }
    }

    /* 1) 媒体/文件存在性校验 + input_file 元数据/入库复制 + asset 绑定 + input_any autoConvert */
    if (targetWf && Array.isArray(postOps.mediaChecks) && postOps.mediaChecks.length) {
      let assetScanned = false;
      for (const chk of postOps.mediaChecks) {
        if (!chk) continue;
        const n = resolveNode(chk.token);
        if (chk.kind === "asset") {
          if (!n || n.kind !== "asset") continue;
          let sum = typeof assetSummaryById === "function" && chk.assetId ? assetSummaryById(chk.assetId) : null;
          if (!sum && !assetScanned && window.api && typeof window.api.assetsScan === "function") {
            assetScanned = true;
            try {
              const scanRes = await window.api.assetsScan();
              const list = (scanRes && Array.isArray(scanRes.assets) && scanRes.assets) || [];
              if (chk.assetId) sum = list.find((a) => a && String(a.id) === chk.assetId) || null;
              if (!sum && chk.assetName) sum = list.find((a) => a && String(a.displayName || a.folder) === chk.assetName) || null;
            } catch (_) {}
          }
          if (sum && typeof assetBindNode === "function") {
            assetBindNode(n, sum);
            mutated = true;
          } else if (chk.assetId && !n.assetId) {
            warnings.push("未找到素材库条目：" + chk.assetId);
          }
          continue;
        }
        const p = String(chk.path || "").trim();
        if (!p) continue;
        let st = null;
        if (window.api && typeof window.api.fileStat === "function") {
          try {
            st = await window.api.fileStat(p);
          } catch (_) {
            st = null;
          }
          if (!st || st.exists === false) {
            warnings.push("文件不存在或无法读取：" + p);
          }
        }
        if (n && n.kind === "input_any" && chk.autoConvert && (!st || st.exists !== false)) {
          if (typeof uploadIntoAnyNode === "function") {
            await uploadIntoAnyNode(n, p);
            mutated = true;
          }
          continue;
        }
        if (n && n.kind === "input_file" && Array.isArray(n.files)) {
          for (const f of n.files) {
            if (!f || String(f.path || "").trim() !== p) continue;
            if (st && typeof st.size === "number") f.size = st.size;
            if (st && typeof st.mtime === "number") f.mtime = st.mtime;
            if (
              typeof dbSuperDir === "function" &&
              window.api &&
              typeof window.api.fileCopyAssetTo === "function" &&
              typeof window.api.pathJoin === "function"
            ) {
              const dir = dbSuperDir(n);
              if (dir && !String(f.path).startsWith(dir)) {
                try {
                  const dest = typeof dbUniqueDest === "function"
                    ? await dbUniqueDest(dir, f.name || basenameOf(p))
                    : window.api.pathJoin(dir, f.name || basenameOf(p));
                  await window.api.fileCopyAssetTo(p, dest);
                  f.path = dest;
                  if (typeof window.api.pathRelative === "function") f.rel = window.api.pathRelative(dir, dest) || f.rel;
                } catch (_) {}
              }
            }
          }
        }
      }
    }

    /* 2) convertNodes (input_any -> input_text / input_image / input_audio / input_video) */
    if (targetWf && Array.isArray(postOps.convertNodes) && postOps.convertNodes.length) {
      const converted = [];
      for (const spec of postOps.convertNodes) {
        if (!spec || typeof spec !== "object") continue;
        const n = resolveNode(spec.id || spec.target || spec.node);
        const toKind = normEditKind(spec.to || spec.kind);
        if (!n) {
          warnings.push("convertNodes 未找到目标节点：" + String(spec.id || spec.target || ""));
          continue;
        }
        if (n.kind !== "input_any") {
          warnings.push("仅支持转换 input_any 泛用文件节点：" + (n.title || n.id));
          continue;
        }
        if (!["input_text", "input_image", "input_audio", "input_video"].includes(toKind)) {
          warnings.push("不支持转换到类型：" + toKind);
          continue;
        }
        ensureHistoryOnce();
        let nextNode = null;
        if (typeof convertAnyNodeTo === "function") {
          nextNode = convertAnyNodeTo(n, toKind);
        }
        if (!nextNode) {
          const idx = (targetWf.nodes || []).indexOf(n);
          const fresh = typeof makeNode === "function"
            ? makeNode(toKind, n.x, n.y)
            : { id: n.id, kind: toKind, x: n.x, y: n.y, w: n.w, h: n.h, title: n.title };
          fresh.id = n.id;
          fresh.title = n.title;
          fresh.parentSuperId = n.parentSuperId || "";
          if (idx >= 0) targetWf.nodes[idx] = fresh;
          nextNode = fresh;
        }
        const mediaP = spec.audioPath || spec.videoPath || spec.mediaPath || spec.filePath || spec.imagePath;
        if (nextNode && (toKind === "input_audio" || toKind === "input_video") && mediaP) {
          if (typeof setNodeMedia === "function") setNodeMedia(nextNode, String(mediaP).trim());
          else {
            nextNode.mediaAsset = String(mediaP).trim();
            nextNode.sourceName = basenameOf(nextNode.mediaAsset).replace(/\.[^.]+$/, "") || basenameOf(nextNode.mediaAsset);
          }
        } else if (nextNode && toKind === "input_text" && spec.text != null) {
          nextNode.text = String(spec.text);
        } else if (nextNode && toKind === "input_image" && spec.imagePath) {
          nextNode.imageAsset = String(spec.imagePath).trim();
          nextNode.sourceName = basenameOf(nextNode.imageAsset);
        }
        converted.push({ id: nextNode.id, title: nextNode.title || "", kind: nextNode.kind });
      }
      if (converted.length) receipt.converted = converted;
    }

    /* 3) duplicate / duplicateMarks */
    if (targetWf && Array.isArray(postOps.duplicate) && postOps.duplicate.length) {
      const duplicated = [];
      for (const spec of postOps.duplicate) {
        const tok = typeof spec === "string" ? spec : spec && (spec.id || spec.node || spec.title);
        const src = resolveNode(tok);
        if (!src) {
          warnings.push("duplicate 未找到目标节点：" + String(tok || ""));
          continue;
        }
        ensureHistoryOnce();
        const dx = spec && typeof spec.dx === "number" ? spec.dx : 32;
        const dy = spec && typeof spec.dy === "number" ? spec.dy : 32;
        const cloned = cloneSubtreeFallback(targetWf, [src], dx, dy);
        if (cloned.cps.length) {
          const rootCp = cloned.cps[0];
          if (spec && typeof spec === "object") {
            if (spec.title) rootCp.title = String(spec.title);
            if (spec.parentSuperId !== undefined) rootCp.parentSuperId = String(spec.parentSuperId || "");
          }
          targetWf.nodes.push(...cloned.cps);
          if (cloned.wireCps.length) targetWf.wires.push(...cloned.wireCps);
          for (const cp of cloned.cps) {
            duplicated.push({ id: cp.id, title: cp.title || "", kind: cp.kind, x: cp.x, y: cp.y });
          }
        }
      }
      if (duplicated.length) receipt.duplicated = duplicated;
    }

    if (targetWf && Array.isArray(postOps.duplicateMarks) && postOps.duplicateMarks.length) {
      if (!Array.isArray(targetWf.marks)) targetWf.marks = [];
      const duplicatedMarks = [];
      for (const spec of postOps.duplicateMarks) {
        const tok = typeof spec === "string" ? spec : spec && spec.id;
        const m = resolveMarkRefInWf(targetWf, tok);
        if (!m) {
          warnings.push("duplicateMarks 未找到绘制：" + String(tok || ""));
          continue;
        }
        ensureHistoryOnce();
        const dx = spec && typeof spec.dx === "number" ? spec.dx : 32;
        const dy = spec && typeof spec.dy === "number" ? spec.dy : 32;
        const cp = JSON.parse(JSON.stringify(m));
        cp.id = nextGenId("mk");
        cp.x = snap8((Number(cp.x) || 0) + dx);
        cp.y = snap8((Number(cp.y) || 0) + dy);
        targetWf.marks.push(cp);
        duplicatedMarks.push({ id: cp.id, kind: cp.kind, text: cp.text || "" });
      }
      if (duplicatedMarks.length) receipt.duplicatedMarks = duplicatedMarks;
    }

    /* 4) updateGroups / ungroup / deleteGroups */
    if (targetWf && Array.isArray(postOps.updateGroups) && postOps.updateGroups.length) {
      const updatedGroups = [];
      for (const spec of postOps.updateGroups) {
        if (!spec || typeof spec !== "object") continue;
        const g = resolveGroupRefInWf(targetWf, spec.id || spec.group || spec.title);
        if (!g) {
          warnings.push("updateGroups 未找到组：" + String(spec.id || spec.group || spec.title || ""));
          continue;
        }
        ensureHistoryOnce();
        if (!Array.isArray(g.nodeIds)) g.nodeIds = [];
        if (!Array.isArray(g.markIds)) g.markIds = [];
        if (spec.title != null || spec.setTitle != null) {
          g.title = String(spec.setTitle != null ? spec.setTitle : spec.title);
        }
        if (Array.isArray(spec.setNodes)) {
          g.nodeIds = [];
          for (const tok of spec.setNodes) {
            const n = resolveNode(tok);
            if (n && !g.nodeIds.includes(n.id)) g.nodeIds.push(n.id);
          }
        }
        if (Array.isArray(spec.addNodes)) {
          for (const tok of spec.addNodes) {
            const n = resolveNode(tok);
            if (n && !g.nodeIds.includes(n.id)) g.nodeIds.push(n.id);
          }
        }
        if (Array.isArray(spec.removeNodes)) {
          const drop = new Set();
          for (const tok of spec.removeNodes) {
            const n = resolveNode(tok);
            drop.add(n ? n.id : String(tok));
          }
          g.nodeIds = g.nodeIds.filter((id) => !drop.has(id));
        }
        if (Array.isArray(spec.addMarks)) {
          for (const tok of spec.addMarks) {
            const m = resolveMarkRefInWf(targetWf, tok);
            if (m && !g.markIds.includes(m.id)) g.markIds.push(m.id);
          }
        }
        if (Array.isArray(spec.removeMarks)) {
          const drop = new Set(spec.removeMarks.map(String));
          g.markIds = g.markIds.filter((id) => !drop.has(id));
        }
        updatedGroups.push({ id: g.id, title: g.title || "", nodes: g.nodeIds.length, marks: g.markIds.length });
      }
      if (updatedGroups.length) receipt.updatedGroups = updatedGroups;
    }

    if (targetWf && Array.isArray(postOps.ungroup) && postOps.ungroup.length) {
      const ungrouped = [];
      for (const tok of postOps.ungroup) {
        const g = resolveGroupRefInWf(targetWf, tok);
        if (!g) {
          warnings.push("ungroup 未找到组：" + String(tok));
          continue;
        }
        ensureHistoryOnce();
        targetWf.groups = (targetWf.groups || []).filter((x) => x && x.id !== g.id);
        targetWf.wires = (targetWf.wires || []).filter((w) => !(w && String(w.grp || "") === g.id));
        ungrouped.push({ id: g.id, title: g.title || "" });
      }
      if (ungrouped.length) receipt.ungrouped = ungrouped;
    }

    if (targetWf && Array.isArray(postOps.deleteGroups) && postOps.deleteGroups.length) {
      const deletedGroups = [];
      for (const tok of postOps.deleteGroups) {
        const g = resolveGroupRefInWf(targetWf, tok);
        if (!g) {
          warnings.push("deleteGroups 未找到组：" + String(tok));
          continue;
        }
        ensureHistoryOnce();
        const delNodeIds = new Set(Array.isArray(g.nodeIds) ? g.nodeIds : []);
        let grew = true;
        while (grew) {
          grew = false;
          for (const n of targetWf.nodes || []) {
            if (n && !delNodeIds.has(n.id) && n.parentSuperId && delNodeIds.has(n.parentSuperId)) {
              delNodeIds.add(n.id);
              grew = true;
            }
          }
        }
        const delMarkIds = new Set(Array.isArray(g.markIds) ? g.markIds : []);
        for (const m of targetWf.marks || []) {
          if (m && m.parentSuperId && delNodeIds.has(m.parentSuperId)) delMarkIds.add(m.id);
        }
        targetWf.groups = (targetWf.groups || []).filter((x) => x && x.id !== g.id);
        targetWf.nodes = (targetWf.nodes || []).filter((n) => n && !delNodeIds.has(n.id));
        targetWf.marks = (targetWf.marks || []).filter((m) => m && !delMarkIds.has(m.id));
        targetWf.wires = (targetWf.wires || []).filter(
          (w) => w && !delNodeIds.has(w.from) && !delNodeIds.has(w.to) && String(w.grp || "") !== g.id && !delNodeIds.has(w.sup),
        );
        deletedGroups.push({ id: g.id, title: g.title || "", removedNodes: delNodeIds.size, removedMarks: delMarkIds.size });
      }
      if (deletedGroups.length) receipt.deletedGroups = deletedGroups;
    }

    /* 5) groupConnects (fromGroup / fromSuperGroup -> smart node GROUP_IN_INDEX=9002) */
    if (targetWf && Array.isArray(postOps.groupConnects) && postOps.groupConnects.length) {
      if (!Array.isArray(targetWf.wires)) targetWf.wires = [];
      const grpIn = typeof GROUP_IN_INDEX === "number" ? GROUP_IN_INDEX : 9002;
      const grpOut = typeof GROUP_OUT_INDEX === "number" ? GROUP_OUT_INDEX : 9003;
      const isSmart = (n) =>
        typeof isSmartGroupPortNode === "function"
          ? isSmartGroupPortNode(n)
          : !!(n && (n.kind === "agent_task" || (n.kind === "proc_text" && n.agent)));
      if (!Array.isArray(receipt.connected)) receipt.connected = [];
      for (const gc of postOps.groupConnects) {
        const to = resolveNode(gc.to);
        if (!to) {
          warnings.push("组线目标节点不存在：" + String(gc.to || ""));
          continue;
        }
        if (!isSmart(to)) {
          warnings.push("组线只能接到 agent_task 节点：" + (to.title || to.id));
          continue;
        }
        if (gc.fromGroup != null) {
          const g = resolveGroupRefInWf(targetWf, gc.fromGroup);
          if (!g) {
            warnings.push("组不存在：" + String(gc.fromGroup));
            continue;
          }
          const exists = targetWf.wires.some((w) => w && String(w.grp || "") === g.id && w.to === to.id);
          if (!exists) {
            ensureHistoryOnce();
            targetWf.wires.push({
              id: nextGenId("w"),
              from: "grp:" + g.id,
              fromIndex: 0,
              to: to.id,
              toIndex: grpIn,
              grp: g.id,
            });
            if (typeof clearDownstream === "function") clearDownstream(to.id);
          }
          receipt.connected.push({ from: "grp:" + g.id, to: to.id, fromTitle: g.title || g.id, toTitle: to.title || to.id, groupWire: true });
        } else if (gc.fromSuperGroup != null) {
          const sup = resolveNode(gc.fromSuperGroup);
          if (!sup || sup.kind !== "super") {
            warnings.push("节点层不存在：" + String(gc.fromSuperGroup));
            continue;
          }
          const exists = targetWf.wires.some((w) => w && String(w.sup || "") === sup.id && w.to === to.id);
          if (!exists) {
            ensureHistoryOnce();
            targetWf.wires.push({
              id: nextGenId("w"),
              from: sup.id,
              fromIndex: grpOut,
              to: to.id,
              toIndex: grpIn,
              sup: sup.id,
            });
            if (typeof clearDownstream === "function") clearDownstream(to.id);
          }
          receipt.connected.push({ from: sup.id, to: to.id, fromTitle: sup.title || sup.id, toTitle: to.title || to.id, superGroupWire: true });
        }
      }
    }

    /* 6) extraDisconnects (by wire id / fromGroup / fromSuperGroup / indices / force pinned) */
    if (targetWf && Array.isArray(postOps.extraDisconnects) && postOps.extraDisconnects.length) {
      let discCount = 0;
      const wires = Array.isArray(targetWf.wires) ? targetWf.wires : [];
      const toRemove = new Set();
      for (const d of postOps.extraDisconnects) {
        let matchedWires = [];
        if (d.id) {
          matchedWires = wires.filter((w) => w && w.id === d.id);
        } else if (d.fromGroup != null) {
          const g = resolveGroupRefInWf(targetWf, d.fromGroup);
          const to = d.to != null ? resolveNode(d.to) : null;
          if (g) {
            matchedWires = wires.filter((w) => w && String(w.grp || "") === g.id && (!to || w.to === to.id));
          }
        } else if (d.fromSuperGroup != null) {
          const sup = resolveNode(d.fromSuperGroup);
          const to = d.to != null ? resolveNode(d.to) : null;
          if (sup) {
            matchedWires = wires.filter((w) => w && String(w.sup || "") === sup.id && (!to || w.to === to.id));
          }
        } else if (d.from != null && d.to != null) {
          const a = resolveNode(d.from);
          const b = resolveNode(d.to);
          if (a && b) {
            matchedWires = wires.filter(
              (w) =>
                w &&
                w.from === a.id &&
                w.to === b.id &&
                (d.fromIndex == null || Number(w.fromIndex || 0) === Number(d.fromIndex)) &&
                (d.toIndex == null || Number(w.toIndex || 0) === Number(d.toIndex)),
            );
          }
        }
        if (!matchedWires.length) {
          warnings.push("没有可断开的匹配连线");
          continue;
        }
        for (const w of matchedWires) {
          if (w.pinned && d.force !== true) {
            warnings.push("该连线已固定，无法删除（传 force:true 强制断开）：" + (w.id || ""));
            continue;
          }
          toRemove.add(w);
        }
      }
      if (toRemove.size) {
        ensureHistoryOnce();
        const touchedTargets = new Set();
        targetWf.wires = wires.filter((w) => {
          if (!toRemove.has(w)) return true;
          discCount++;
          if (w && w.to && !w.rel && !w.grp && !w.sup) touchedTargets.add(w.to);
          return false;
        });
        if (typeof clearDownstream === "function") {
          for (const tid of touchedTargets) clearDownstream(tid);
        }
        receipt.disconnected = (Number(receipt.disconnected) || 0) + discCount;
      }
    }

    /* 7) updateWires (relLabel / relArrow / pinned) */
    if (targetWf && Array.isArray(postOps.updateWires) && postOps.updateWires.length) {
      const wires = Array.isArray(targetWf.wires) ? targetWf.wires : [];
      const updatedWires = [];
      for (const uw of postOps.updateWires) {
        if (!uw || typeof uw !== "object") continue;
        let w = uw.id ? wires.find((x) => x && x.id === uw.id) : null;
        if (!w && uw.from && uw.to) {
          const a = resolveNode(uw.from);
          const b = resolveNode(uw.to);
          if (a && b) {
            w = wires.find(
              (x) =>
                x &&
                ((x.from === a.id && x.to === b.id) || (x.rel && x.from === b.id && x.to === a.id)) &&
                (uw.fromIndex == null || Number(x.fromIndex || 0) === Number(uw.fromIndex)) &&
                (uw.toIndex == null || Number(x.toIndex || 0) === Number(uw.toIndex)),
            );
          }
        }
        if (!w) {
          warnings.push("updateWires 未找到连线：" + String(uw.id || (uw.from + "->" + uw.to)));
          continue;
        }
        ensureHistoryOnce();
        if (typeof uw.pinned === "boolean") {
          if (uw.pinned) w.pinned = true;
          else delete w.pinned;
        }
        if (uw.relLabel !== undefined) w.relLabel = String(uw.relLabel || "");
        if (uw.relArrow != null && ["both", "to", "from", "none"].includes(String(uw.relArrow))) {
          w.relArrow = String(uw.relArrow);
        }
        updatedWires.push({
          id: w.id || "",
          from: w.from,
          to: w.to,
          pinned: !!w.pinned,
          relLabel: w.relLabel || undefined,
        });
      }
      if (updatedWires.length) receipt.updatedWires = updatedWires;
    }

    /* 8) clearOutputs */
    if (targetWf && postOps.clearOutputs) {
      const all = Array.isArray(targetWf.nodes) ? targetWf.nodes : [];
      let targets = [];
      if (postOps.clearOutputs === true || postOps.clearOutputs === "*" || (Array.isArray(postOps.clearOutputs) && postOps.clearOutputs.includes("*"))) {
        targets = all.filter((n) => n && !(typeof isSuperIoNode === "function" ? isSuperIoNode(n) : !!n.superIo));
      } else if (Array.isArray(postOps.clearOutputs)) {
        for (const tok of postOps.clearOutputs) {
          const n = resolveNode(tok);
          if (n && !targets.includes(n)) targets.push(n);
        }
      }
      if (targets.length) {
        ensureHistoryOnce();
        for (const n of targets) resetNodeOutputsLocal(n, targetWf);
        receipt.clearedOutputs = targets.map((n) => n.id);
      }
    }

    /* 9) explodeBatch */
    if (targetWf && Array.isArray(postOps.explodeBatch) && postOps.explodeBatch.length) {
      const exploded = [];
      for (const tok of postOps.explodeBatch) {
        const n = resolveNode(tok);
        if (!n) {
          warnings.push("explodeBatch 未找到节点：" + String(tok));
          continue;
        }
        if (typeof explodeBatchNode === "function" && (typeof canExplodeBatch !== "function" || canExplodeBatch(n))) {
          await explodeBatchNode(n);
          exploded.push(n.id);
          mutated = true;
        } else {
          warnings.push("节点不满足拆批条件：" + (n.title || n.id));
        }
      }
      if (exploded.length) receipt.exploded = exploded;
    }

    /* 10) arrange / focusSuper / focusNodes / focus */
    if (prep && prep.arrange && targetWf) {
      const arrInfo = arrangeCardsOnWf(targetWf, prep.arrange, prep, receipt);
      if (arrInfo) {
        receipt.arranged = arrInfo;
        mutated = true;
      }
    }

    if (postOps.focusSuper !== undefined && targetWf) {
      const cur = wfNow();
      if ((!cur || cur.id !== targetWf.id) && typeof loadWorkflow === "function") {
        await loadWorkflow(targetWf.id);
      }
      const token = String(postOps.focusSuper || "").trim();
      if (!token) {
        if (typeof resetSuperFocus === "function") resetSuperFocus();
        receipt.focusedSuper = "";
      } else {
        const sup = resolveNode(token);
        if (sup && sup.kind === "super") {
          if (typeof setSuperFocus === "function") setSuperFocus(sup.id);
          receipt.focusedSuper = sup.id;
        } else {
          warnings.push("focusSuper 找不到节点层：" + token);
        }
      }
    }

    if (targetWf && Array.isArray(postOps.focusNodes) && postOps.focusNodes.length) {
      const cur = wfNow();
      if ((!cur || cur.id !== targetWf.id) && typeof loadWorkflow === "function") {
        await loadWorkflow(targetWf.id);
      }
      const picked = [];
      for (const tok of postOps.focusNodes) {
        const n = resolveNode(tok);
        if (n && !picked.includes(n)) picked.push(n);
      }
      if (picked.length && typeof S === "object" && S) {
        S.selSet = new Set(picked.map((n) => n.id));
        S.sel = picked[0].id;
        if (typeof fitNodes === "function") fitNodes(picked);
        else if (typeof fitCanvas === "function") fitCanvas();
        if (typeof renderCanvas === "function") renderCanvas();
        receipt.focusedNodes = picked.map((n) => n.id);
      }
    }

    if (mutated && targetWf) {
      if (!baseHadWrites && receipt.message === "没有改动") {
        delete receipt.message;
      }
      const visible = typeof currentVisibleWf === "function" ? currentVisibleWf() === targetWf : true;
      if (typeof canvasEditCommitNow === "function") {
        canvasEditCommitNow(targetWf, visible);
      } else {
        if (typeof persistWf === "function") persistWf(targetWf);
        else if (window.api && typeof window.api.wfSave === "function") await window.api.wfSave(targetWf.id, targetWf);
        if (visible && typeof renderCanvas === "function") renderCanvas();
      }
    }

    if (prep && prep.focus && targetWf) {
      const cur = wfNow();
      if ((!cur || cur.id !== targetWf.id) && typeof loadWorkflow === "function") {
        await loadWorkflow(targetWf.id);
      }
      if (typeof fitCanvas === "function") fitCanvas();
      receipt.focused = true;
    }

    receipt.warnings = warnings;
    if (targetWf) {
      const hash = fastContentHash(targetWf) || (await contentHashOf(targetWf).catch(() => ""));
      if (hash) receipt.contentHash = hash;
      receipt.workflow = { id: String(targetWf.id || ""), name: String(targetWf.name || "") };
    }
    return receipt;
  }

  window.MTNodeMcpExtra = {
    run: run,
    tools: tools,
    sessionTask: sessionTask,
    mediaNode: mediaNode,
    handoffPrepare: handoffPrepare,
    handoffSend: handoffSend,
    canvasRead: canvasRead,
    canvasManage: canvasManage,
    prepareCanvasEdit: prepareCanvasEdit,
    postCanvasEdit: postCanvasEdit,
  };
})();
