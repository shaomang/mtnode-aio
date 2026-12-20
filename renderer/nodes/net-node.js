/* renderer/nodes/net-node.js — 自 renderer/app-nodes.js 拆分 */
/* ── 网络节点（net_recv / net_send）：节点级独立端口（监听/发送可不同）+ 通道(16bit) 分流，异步互不干涉 ── */
const NET_DEFAULT_PORT = 40999; /* 全局设置回退默认 */
const NET_LISTEN_PORT = 40999; /* 接收节点默认监听端口 */
const NET_SEND_PORT = 41000; /* 发送节点默认目标端口（与监听不同，便于同机双向调试） */
const netRecvSubs = new Map(); /* nodeId -> {port, channel, proto} 当前在监听的接收节点 */

/* isNetNode 保留在 renderer/app-nodes.js（供 canvas-doc 快照真源共用） */
/* 有效端口：节点未单独指定(0)则用全局设置端口；仍未设置则按节点类型取默认（监听 40999 / 发送 41000） */
function netPortOf(node) {
  const raw = Number(node && node.netPort);
  if (raw) return Math.max(1, Math.min(65535, Math.round(raw)));
  const g = Number(S.config && S.config.netPort);
  if (g) return Math.max(1, Math.min(65535, Math.round(g)));
  return node && node.kind === "net_send" ? NET_SEND_PORT : NET_LISTEN_PORT;
}
function netProtoOf(node) {
  return node && node.netProto === "udp" ? "udp" : "tcp";
}
/* 新建网络节点时自动分配下一个空闲通道：从 0 起，每开启一个递增（16bit） */
function nextNetChannel() {
  const used = new Set((S.wf && S.wf.nodes || [])
    .filter((n) => isNetNode(n))
    .map((n) => Number(n.netChannel) || 0));
  if (!used.has(0)) return 0;
  let c = 1;
  while (used.has(c) && c <= 65535) c++;
  return c <= 65535 ? c : 0;
}
function netUnsubRecv(node) {
  const sub = netRecvSubs.get(node.id);
  if (sub) {
    netRecvSubs.delete(node.id);
    if (window.api && window.api.netUnlisten)
      window.api
        .netUnlisten({ port: sub.port, channel: sub.channel, proto: sub.proto })
        .catch(() => {});
  }
}
/* 发送节点读取「信息输入(端口0)」的文本（含图像路径字符串等） */
function netPayloadFrom(node) {
  const src = firstSource(node);
  if (!src) return { ok: false, error: I18n.t("未连接信息输入") };
  const disp = displayValueOf(src, node) || {};
  if (disp.text != null) return { ok: true, data: String(disp.text) };
  if (disp.items && disp.items.length)
    return {
      ok: true,
      data: disp.items.map((i) => i.content ?? i.text ?? i.title ?? "").join("\n"),
    };
  if (disp.image) return { ok: true, data: String(disp.image) };
  const o = src.output;
  if (o != null)
    return { ok: true, data: typeof o === "string" ? o : JSON.stringify(o) };
  return { ok: false, error: I18n.t("信息输入为空") };
}

async function playNetRecvNode(node, quiet) {
  if (node.running) return;
  node.running = true;
  beginNodeRun(node);
  node.error = null;
  const port = netPortOf(node);
  const channel = (Number(node.netChannel) || 0) & 0xffff;
  const proto = netProtoOf(node);
  netUnsubRecv(node);
  try {
    const r = await window.api.netListen({ port, channel, proto });
    if (r && r.listenErr) {
      node.netListening = false;
      node.error = I18n.t("监听失败：") + r.listenErr;
      node.netStatus = "";
    } else {
      netRecvSubs.set(node.id, { port, channel, proto });
      node.netListening = true;
      node.netStatus =
        I18n.t("监听中 · 端口 ") +
        port +
        " · 通道 " +
        channel +
        " · " +
        proto.toUpperCase();
    }
    node.ranAt = Date.now();
  } catch (e) {
    node.netListening = false;
    node.netStatus = "";
    node.error = (e && e.message) || String(e);
  } finally {
    node.running = false;
    renderCanvas();
    renderStatus();
  }
}

async function playNetSendNode(node, quiet) {
  if (node.running) return;
  node.running = true;
  beginNodeRun(node);
  node.error = null;
  const port = netPortOf(node);
  const channel = (Number(node.netChannel) || 0) & 0xffff;
  const proto = netProtoOf(node);
  const payload = netPayloadFrom(node);
  try {
    if (!payload.ok) {
      node.netStatus = "";
      node.error = payload.error;
      node.netCount = (node.netCount || 0);
      return;
    }
    const r = await window.api.netSend({
      host: String(node.netHost || "127.0.0.1"),
      port,
      channel,
      proto,
      data: payload.data,
    });
    if (r && r.ok) {
      node.netCount = (node.netCount || 0) + 1;
      node.netStatus =
        I18n.t("已发送 ") + node.netCount + " 条 · " + proto.toUpperCase() + " " +
        String(node.netHost || "127.0.0.1") + ":" + port;
    } else {
      node.error = (r && r.error) || I18n.t("发送失败");
      node.netStatus = "";
    }
    node.ranAt = Date.now();
  } catch (e) {
    node.netStatus = "";
    node.error = (e && e.message) || String(e);
  } finally {
    node.running = false;
    renderCanvas();
    renderStatus();
  }
}

/* 收到网络消息：路由到匹配的接收节点并向下游级联（异步推送，不进入普通运行队列） */
async function pumpNetRecvMessage(m) {
  const ch = Number(m && m.channel);
  if (!Number.isFinite(ch)) return;
  const proto = m && m.proto;
  const data = m ? m.data : "";
  const at = m ? m.at : Date.now();
  const hits = (S.wf && S.wf.nodes || []).filter(
    (n) =>
      n.kind === "net_recv" &&
      (Number(n.netChannel) || 0) === ch &&
      netRecvSubs.get(n.id) &&
      netProtoOf(n) === proto,
  );
  if (!hits.length) return;
  for (const node of hits) {
    node.output = { kind: "text", text: String(data) };
    node.netCount = (node.netCount || 0) + 1;
    node.netLast = String(data);
    const short = String(data).length > 26 ? String(data).slice(0, 26) + "…" : String(data);
    node.netStatus = I18n.t("已收到 ") + node.netCount + " 条 · " + short;
    node.ranAt = at;
    renderCanvas();
    renderStatus();
  }
  /* 数据线可达的下游处理/保存节点：静默级联 */
  for (const node of hits) {
    const down = collectDownstreamCascade(node);
    if (down.length) await runDownstreamCascade(down);
  }
  /* 控制端子（端口1）：收到消息时触发下游控制目标 */
  for (const node of hits) await fireNetRecvControl(node);
}

/* 媒体串行槽位内推迟控制出边：槽位尚未释放时若 await fireControlOutgoing，
   下游也是媒体节点的话就会进同一条 _mediaGenChain 等上游放槽 → 死锁。
   由 runMediaGenSerial 在槽位彻底放行之后再统一触发，云端并发不进此表。 */
const mediaSerialDeferredCtrl = new Map(); /* nodeId -> Array<{ outIdx, seen }> */

/* 从某节点的指定输出端子触发下游可控制运行节点（控制线语义；seen 防环） */
async function fireControlOutgoing(node, outIdx, seen) {
  if (!node) return;
  /* 已被「停止 / 全部终止」的节点不再驱动下游控制线
     （终止后队列自己长出任务，就是这么来的） */
  if (runBatchStopped(node)) return;
  const deferQ = node && node.id ? mediaSerialDeferredCtrl.get(String(node.id)) : null;
  if (deferQ) {
    deferQ.push({ outIdx, seen: new Set(seen || []) });
    return;
  }
  const s2 = new Set(seen || []);
  s2.add(node.id);
  const wires = execOutWires(node, outIdx);
  if (!wires.length) return;
  for (const w of wires) {
    const next = nodeById(w.to);
    if (!next || s2.has(next.id)) continue;
    if (!canControlRun(next)) continue;
    try {
      /* 落点端口（目标输入口）一起传下去：闸门要按口记到达才谈得上「全部到齐」 */
      await runControlledNode(next, s2, Number(w.toIndex || 0), node.id);
    } catch (e) {
      if (next) next.error = (e && e.message) || String(e);
    }
  }
}

/* 触发「接收」节点的控制输出端子（端口1），驱动下游可控制运行节点 */
async function fireNetRecvControl(node) {
  return fireControlOutgoing(node, 1, new Set([node.id]));
}

let netMessageBound = false;
function bindNetMessageListener() {
  if (netMessageBound || !window.api || !window.api.onNetMessage) return;
  netMessageBound = true;
  window.api.onNetMessage((m) => {
    pumpNetRecvMessage(m || {}).catch(() => {});
  });
}

/* 「监听模式」：接收节点默认在 MTNode 启动/切换到本画布时自动进入监听状态（节点体可取消勾选） */
function netAutoListenEnabled(node) {
  return !!(node && node.kind === "net_recv" && node.netAutoListen !== false);
}
/* 逐节点自动开始监听（已在监听的跳过；单个失败不阻断其它节点） */
async function autoListenNetRecvNodes(quiet) {
  if (!S.wf || !window.api || !window.api.netListen) return;
  const nodes = (S.wf.nodes || []).filter((n) => netAutoListenEnabled(n));
  for (const n of nodes) {
    if (n.running) continue;
    if (netRecvSubs.get(n.id)) continue;
    try {
      await playNetRecvNode(n, !!quiet);
    } catch {}
  }
}

/* ═══════════════ 网络节点（net_recv / net_send）的设置与摘要 */

/* 跳窗里的网络字段（isSend = 发送节点：多个「目标地址」，没有自动监听） */
function nsNetFields(ctx, node, isSend) {
  const restart = () => {
    if (isSend) return;
    if (node.netListening || netRecvSubs.get(node.id)) {
      node.netListening = false;
      playNetRecvNode(node, true);
    }
  };
  if (isSend) {
    nsText(
      ctx,
      I18n.t("目标地址"),
      String(node.netHost || "127.0.0.1"),
      {
        placeholder: "127.0.0.1",
        live: true,
        title: I18n.t("对端地址：本机默认 127.0.0.1，可填远程 IP"),
      },
      (v) => {
        node.netHost = String(v || "").trim() || "127.0.0.1";
      },
    );
  }
  nsNumber(
    ctx,
    I18n.t(isSend ? "目标端口" : "监听端口") +
      I18n.t("（0 = 用全局端口 ") +
      netPortOf(node) +
      "）",
    Number(node.netPort) || 0,
    {
      min: 0,
      max: 65535,
      step: 1,
      fallback: 0,
      title: I18n.t("节点端口；0=用全局设置端口（当前 ") + netPortOf(node) + "）",
    },
    (v) => {
      node.netPort = v;
      restart();
    },
  );
  nsNumber(
    ctx,
    I18n.t("通道号（16bit）"),
    (Number(node.netChannel) || 0) & 0xffff,
    {
      min: 0,
      max: 65535,
      step: 1,
      fallback: 0,
      title: I18n.t("通道号（16bit 整数，0–65535）"),
    },
    (v) => {
      node.netChannel = v;
      restart();
    },
  );
  nsSelect(
    ctx,
    I18n.t("协议"),
    [
      ["tcp", "TCP"],
      ["udp", "UDP"],
    ],
    node.netProto === "udp" ? "udp" : "tcp",
    (v) => {
      node.netProto = v === "udp" ? "udp" : "tcp";
      restart();
    },
  );
  if (!isSend) {
    nsCheck(
      ctx,
      I18n.t("启动时自动监听"),
      node.netAutoListen !== false,
      (v) => {
        node.netAutoListen = v;
      },
      { title: I18n.t("勾选后，打开 MTNode 或切换到本画布时自动进入监听状态") },
    );
  }
}

/* 一行摘要：协议 · 端口（标出用的是节点端口还是全局） · 通道 ·（发送：目标）·（接收：自动监听） */
function netSettingsSummary(node, isSend) {
  const parts = [];
  parts.push(netProtoOf(node).toUpperCase());
  const np = Number(node.netPort) || 0;
  parts.push(
    I18n.t("端口") + " " + (np ? String(np) : I18n.t("全局 ") + netPortOf(node)),
  );
  parts.push(I18n.t("通道") + " " + ((Number(node.netChannel) || 0) & 0xffff));
  if (isSend)
    parts.push(
      I18n.t("目标") + " " + (String(node.netHost || "").trim() || "127.0.0.1"),
    );
  else
    parts.push(
      I18n.t("自动监听") +
        "：" +
        (node.netAutoListen !== false ? I18n.t("开") : I18n.t("关")),
    );
  return parts.join(" · ");
}

function buildNetRecvBody(body, node) {
  const st = document.createElement("div");
  st.className =
    "n-status" +
    (node.error ? " err" : node.netListening ? " done" : node.netStatus ? " done" : "");
  st.textContent =
    node.netStatus ||
    (node.error ? String(node.error) : I18n.t("未监听 · 点击「开始监听」"));
  body.appendChild(st);
  appendNodeSettingsSummary(node, body);
  if (node.netLast) {
    const prev = document.createElement("div");
    prev.className = "net-last";
    prev.textContent = String(node.netLast).slice(0, 200);
    prev.title = String(node.netLast);
    body.appendChild(prev);
  }
  const ops = document.createElement("div");
  ops.className = "net-ops";
  const btn = document.createElement("button");
  btn.className = "mini" + (node.netListening ? "" : " primary");
  btn.textContent = node.netListening ? I18n.t("■ 停止监听") : I18n.t("▶ 开始监听");
  btn.onclick = () => {
    if (node.netListening || netRecvSubs.get(node.id)) {
      netUnsubRecv(node);
      node.netListening = false;
      node.netStatus = I18n.t("已停止监听");
      renderCanvas();
      renderStatus();
    } else {
      playNetRecvNode(node);
    }
  };
  ops.appendChild(btn);
  const clr = document.createElement("button");
  clr.className = "mini";
  clr.textContent = I18n.t("清空");
  clr.onclick = () => {
    pushHistory();
    node.netCount = 0;
    node.netLast = "";
    node.output = null;
    scheduleSave();
    renderCanvas();
  };
  ops.appendChild(clr);
  const dbg = document.createElement("button");
  dbg.className = "mini";
  dbg.textContent = "netdebug";
  dbg.title = I18n.t("用 netdebug 调试本通道（预填协议/端口/通道，以客户端发送测试帧）");
  dbg.onclick = () => {
    const p = window.api && window.api.netOpenDebug
      ? window.api.netOpenDebug({
          proto: netProtoOf(node),
          host: "127.0.0.1",
          port: netPortOf(node),
          channel: (Number(node.netChannel) || 0) & 0xffff,
          role: "client",
        })
      : Promise.resolve({ ok: false, error: "preload 无 netOpenDebug" });
    p.then((res) => {
      if (res && !res.ok) {
        node.netStatus = "netdebug: " + (res.error || I18n.t("启动失败"));
        renderCanvas();
      }
    }).catch(() => {});
  };
  ops.appendChild(dbg);
  body.appendChild(ops);
}

function buildNetSendBody(body, node) {
  const st = document.createElement("div");
  st.className = "n-status" + (node.error ? " err" : node.netStatus ? " done" : "");
  st.textContent = node.netStatus || node.error || I18n.t("等待触发 · 连接信息输入后发送");
  body.appendChild(st);
  appendNodeSettingsSummary(node, body);
  const ops = document.createElement("div");
  ops.className = "net-ops";
  const btn = document.createElement("button");
  btn.className = "mini primary";
  btn.textContent = I18n.t("▶ 发送");
  btn.onclick = () => playNetSendNode(node);
  ops.appendChild(btn);
  const clr = document.createElement("button");
  clr.className = "mini";
  clr.textContent = I18n.t("清空计数");
  clr.onclick = () => {
    pushHistory();
    node.netCount = 0;
    node.netStatus = "";
    scheduleSave();
    renderCanvas();
  };
  ops.appendChild(clr);
  const dbg = document.createElement("button");
  dbg.className = "mini";
  dbg.textContent = "netdebug";
  dbg.title = I18n.t("用 netdebug 监听本节点目标端口，抓取出站帧（预填协议/端口/通道）");
  dbg.onclick = () => {
    const p = window.api && window.api.netOpenDebug
      ? window.api.netOpenDebug({
          proto: netProtoOf(node),
          host: "0.0.0.0",
          port: netPortOf(node),
          channel: (Number(node.netChannel) || 0) & 0xffff,
          role: "server",
        })
      : Promise.resolve({ ok: false, error: "preload 无 netOpenDebug" });
    p.then((res) => {
      if (res && !res.ok) {
        node.netStatus = "netdebug: " + (res.error || I18n.t("启动失败"));
        renderCanvas();
      }
    }).catch(() => {});
  };
  ops.appendChild(dbg);
  body.appendChild(ops);
}

/* ensureBackendUiState 保留在 renderer/app-nodes.js */

function looksLikeBackendConnError(err) {
  const s = String(err || "");
  const low = s.toLowerCase();
  return (
    /请先在|未启用|启用后端|后端服务|连接失败|无法连接|econnrefused|enotfound|fetch failed|network|unreachable|timed?\s*out|socket hang up|comfy.*(down|fail)|gradio.*(down|fail)/i.test(
      s,
    ) || /econnrefused|enotfound|fetch failed|network|unreachable|timed?\s*out|socket hang up/.test(low)
  );
}

/* stopMediaBackendProbe 保留在 renderer/app-nodes.js */

/* stopMediaBackendRunWatcher 保留在 renderer/app-nodes.js */

function startMediaBackendProbeLoop(nodeId) {
  if (mediaBackendProbeTimers.has(nodeId)) return;
  const timer = setInterval(() => {
    const n = nodeById(nodeId);
    if (!n || !isMediaGenNode(n)) {
      stopMediaBackendProbe(nodeId);
      return;
    }
    const ui = ensureBackendUiState(n);
    if (ui.ok === true) {
      stopMediaBackendProbe(nodeId);
      return;
    }
    probeMediaBackend(n, { quiet: true });
  }, MEDIA_BACKEND_PROBE_MS);
  mediaBackendProbeTimers.set(nodeId, timer);
}

