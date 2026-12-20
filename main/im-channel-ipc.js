"use strict";
/* main/im-channel-ipc.js — 微信 / QQ IM 通道与指令桥 IPC */
function registerImChannelIpc({
  ipcMain, BrowserWindow, createImBridge, DATA, dshLog, errLog, dsh,
}) {
/* ── 微信 / QQ 通道（footer 那颗「IM 播报」） */
let imBridgeInst = null;
const imGuardWaiters = new Map(); /* id → resolve({verdict, reason}) */
const imPendingConfirm = new Map(); /* sender → {channel, text, at} */

function imBroadcast(channel, payload) {
  for (const w of BrowserWindow.getAllWindows()) {
    try {
      w.webContents.send(channel, payload);
    } catch (_) {}
  }
}

function im() {
  if (!imBridgeInst) {
    imBridgeInst = createImBridge({
      dataDir: DATA(),
      log: (m) => dshLog("[im] " + m),
      errLog: (m) => errLog("[im] " + m),
      onStatus: (st) => imBroadcast("im:status", st),
      onAudit: (row) => imBroadcast("im:audit", row),
      onCommand: (cmd) => imHandleCommand(cmd),
    });
  }
  return imBridgeInst;
}

/* 模型自检：把指令丢给渲染层，等它回一个结论（拿不到渲染层就当「没自检」，直接跑）。 */
function imGuard(text) {
  return new Promise((resolve) => {
    const wins = BrowserWindow.getAllWindows();
    if (!wins.length) {
      resolve({ verdict: "ok", reason: "" });
      return;
    }
    const id = "g" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const t = setTimeout(() => {
      imGuardWaiters.delete(id);
      resolve({ verdict: "ok", reason: "" });
    }, 15000);
    imGuardWaiters.set(id, (v) => {
      clearTimeout(t);
      imGuardWaiters.delete(id);
      resolve(v || { verdict: "ok", reason: "" });
    });
    imBroadcast("im:guard", { id, text });
  });
}

/* 把一条手机指令交给渲染层的固定 IM 会话去派活，等它经 im:answer 把结论交回来。 */
const imAnswerWaiters = new Map(); /* id → {resolve, sender, timer} */

function imAskRenderer(cmd, text) {
  return new Promise((resolve) => {
    const sender = String((cmd && cmd.sender) || "");
    if (!BrowserWindow.getAllWindows().length) {
      resolve({ text: "没跑成：MTNode 界面没有开着，手机指令没人接。" });
      return;
    }
    const id = "a" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const timer = setTimeout(() => {
      imAnswerWaiters.delete(id);
      const msg = "没跑成：MTNode 界面 15 分钟没有回应（这条指令可能卡住了，可在面板里清空 IM 会话）。";
      imLastResult.set(sender, msg);
      resolve({ text: msg });
    }, 15 * 60 * 1000);
    const reply = cmd && typeof cmd.reply === "function" ? cmd.reply : null;
    imAnswerWaiters.set(id, { resolve, sender, timer, reply });
    imBroadcast("im:incoming", {
      id,
      channel: String((cmd && cmd.channel) || ""),
      sender,
      text: String(text || ""),
    });
  });
}

async function imHandleCommand(cmd) {
  const raw = String((cmd && cmd.text) || "").trim();
  if (!raw) return { text: "" };
  const prefix = (im().status().prefix || "/").trim() || "/";
  const low = raw.toLowerCase();
  const hasWin = BrowserWindow.getAllWindows().length > 0;
  /* /last 秒回（直接读主进程缓存）；/help 与 /status 在界面开着时交渲染层直出完整信息，
     界面没开时由这里兜底，避免两处指令表分裂，也绝不对斜杠命令触发多余模型自检。 */
  if (low === prefix + "last" || low === "/last") {
    const last = imLastResult.get(String(cmd.sender || "")) || "";
    return { text: last ? clipImText(last) : "还没有最近一条运行结果。" };
  }
  if (!hasWin && (low === prefix + "help" || low === "/help")) {
    return {
      text:
        "MTNode 微信 / QQ 指令（当前桌面界面未打开）：\n" +
        prefix + "status 查看运行状态\n" +
        prefix + "last 查看最近一条结果\n" +
        "打开 MTNode 桌面端后即可轻聊，或用 /do 任务 调用桌面工具。",
    };
  }
  if (!hasWin && (low === prefix + "status" || low === "/status")) {
    try {
      const st = await dsh().status();
      const runs = Number((st && st.running) || 0);
      return { text: `MTNode 后台在线（界面未开）· 运行中 ${runs} 项 · 通道 ${cmd.channel === "qq" ? "QQ" : "微信"}` };
    } catch (e) {
      return { text: "查状态失败：" + ((e && e.message) || String(e)) };
    }
  }

  /* 确认卡与安全自检统一收敛在渲染层 app-im-agent.js（先解斜杠命令、轻聊免检、
     高危工具指令单次模型精检），此处不再重复调 imGuard，避免每条消息跑两遍模型。 */
  return imAskRenderer(cmd, raw);
}

function clipImText(s) {
  const t = String(s || "").replace(/\s+/g, " ").trim();
  return t.length > 300 ? t.slice(0, 300) + "…" : t;
}

/* 每个发送者最近一条结论（/last 用）：由 im:answer 与超时分支写入，都是已截断的可读文本。 */
const imLastResult = new Map();

ipcMain.handle("im:status", () => im().status());
ipcMain.handle("im:config", (event, patch) => im().setConfig(patch));
ipcMain.handle("im:whitelistAdd", (event, { channel, id } = {}) => im().addToWhitelist(channel, id));
ipcMain.handle("im:audit", () => im().auditList());
ipcMain.handle("im:auditClear", () => im().clearAudit());
ipcMain.handle("im:qrStart", () => im().qrStart().catch((e) => ({ error: (e && e.message) || String(e) })));
ipcMain.handle("im:qrPoll", (event, id) =>
  im().qrPoll(id).catch((e) => ({ error: (e && e.message) || String(e) })),
);
ipcMain.handle("im:push", (event, payload) => im().push(payload));
ipcMain.handle("im:guardResult", (event, payload) => {
  const id = String((payload && payload.id) || "");
  const w = imGuardWaiters.get(id);
  if (w) w({ verdict: (payload && payload.verdict) || "ok", reason: (payload && payload.reason) || "" });
  return { ok: !!w };
});
/* 渲染层固定 IM 会话跑完一轮后，把结论交回这里（imAskRenderer 在等它）。
   迟到的回执（已超时 / 已被下一次覆盖）只回一行说明，不抛错、不假装成功。 */
ipcMain.handle("im:progress", (event, payload) => {
  const id = String((payload && payload.id) || "");
  const text = String((payload && payload.text) || "").trim();
  const w = imAnswerWaiters.get(id);
  if (!w || !text || typeof w.reply !== "function") return { ok: false };
  try {
    const p = w.reply(text);
    if (p && typeof p.catch === "function") p.catch(() => {});
    return { ok: true };
  } catch (_) {
    return { ok: false };
  }
});
ipcMain.handle("im:answer", (event, payload) => {
  const id = String((payload && payload.id) || "");
  const w = imAnswerWaiters.get(id);
  if (!w) return { ok: false, error: "这一轮已经结束或超时了" };
  clearTimeout(w.timer);
  imAnswerWaiters.delete(id);
  const body = String((payload && payload.text) || "").trim() || "（这一轮没有文字输出）";
  imLastResult.set(String(w.sender || ""), clipImText(body));
  w.resolve({ text: body });
  return { ok: true };
});

  return { imBroadcast, im };
}
module.exports = { registerImChannelIpc };
