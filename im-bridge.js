"use strict";
/* 微信 / QQ 通道（主进程）—— footer 便捷区那颗「IM 播报」按钮背后的全部实作。
 *
 * 本轮共识（用户逐条确认的口径，改口径前先读这段）：
 *   · 通道：**只走腾讯官方、不做中转**
 *       QQ   = 腾讯官方 QQ 开放平台机器人 WebSocket 网关（bots.qq.com 取 access_token →
 *              api.sgroup.qq.com/gateway 拿 wss → op 10 hello → op 2 identify → op 0 收
 *              C2C_MESSAGE_CREATE；发消息走 /v2/users/{openid}/messages）。只私聊，不接群。
 *       微信 = 腾讯官方 iLink bot（ilinkai.weixin.qq.com）：扫码拿 bot token →
 *              ilink/bot/getupdates 长轮询收，ilink/bot/sendmessage 发。只单聊。
 *     两家的 header / endpoint / 枚举值都是从官方连接器源码口径抄来的（见各函数注释）。
 *   · 播报：会话 / 节点 / 媒体任务跑完时，把**与语音播报同一句话**的摘要推到手机；
 *     不受「窗口不在前台」限制、不限频率（这是与系统通知相反的口径）。
 *   · 远控：手机发来的文字 = 一条新指令 → 交给 onCommand（main.js 转给渲染层做模型自检、
 *     再决定是直接跑还是先回一条确认卡）。本文件只做通道，不做判断、不跑 agent。
 *   · 白名单：只认登记过的发送者；未登记的会**丢弃 + 记审计**（面板里可一键「设为本人」，
 *     所以被丢弃的那条会带着发送者 id 留下来 —— 没有这个，用户永远拿不到自己的 openid）。
 *   · 常驻：只在应用运行期间跑（进程退出即停），不装守护进程、不加开机自启。
 *
 * 凭据（AppSecret / iLink token）用本机密钥 AES-256-GCM 加密后落 im-bridge.json，
 * 与 auth-store.js 同一套思路（密钥文件 im-bridge.key，只在本机数据目录）。
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
/* 脱敏口径只有一份（im-guide.js 的 maskId）：status() 里露给面板的 bot id 必须与
   面板「采纳」页显示的同一个形状，否则同一条 id 在两处长得不一样，用户会以为换了号。 */
const { maskId } = require("./im-guide.js");

const FILE_NAME = "im-bridge.json";
const KEY_FILE = "im-bridge.key";
const SCHEMA = 1;

/* ── 官方端点与常量 ─────────────────────────────────────────────────────── */
const QQ_TOKEN_URL = "https://bots.qq.com/app/getAppAccessToken";
const QQ_API = "https://api.sgroup.qq.com";
const QQ_INTENTS_C2C = 1 << 25; /* GROUP_AND_C2C_EVENT：私聊 / 群 @ 消息 */
const WX_BASE = "https://ilinkai.weixin.qq.com";
const WX_APP_ID = "bot"; /* iLink-App-Id：官方连接器写死的 "bot" */
const WX_APP_CLIENT_VERSION = 131075;
const WX_BOT_AGENT = "mtnode-desktop"; /* base_info.bot_agent：官方按渠道标识统计 */
const WX_BOT_TYPE = "3"; /* get_bot_qrcode?bot_type=3 */
const WX_POLL_TIMEOUT_MS = 35000; /* 官方长轮询：服务端挂起到有消息或超时 */
const WX_LOGIN_TTL_MS = 5 * 60 * 1000;
const WX_SESSION_EXPIRED = 100014; /* errcode：会话失效，要重新扫码 */

const AUDIT_MAX = 200;
const MAX_BODY = 600; /* 播报正文的软上限（审计行只留前 300 字） */
/* 单条真发出去的消息上限一律**按 UTF-8 字节**算（中文 3 字节/字、emoji 4 字节）：
   平台的限制是字节，按字符预算会悄悄超；1800 字节 ≈ 600 汉字，保守一截最稳。
   超了切成多条发完，不再截断（见 chunkBody）。
   微信 iLink 实测（2026-11-30 18:54，scripts/probe-wechat-ilink-limit.mjs）：
   400 / 800 / 1600 / 3000 字节四条均 HTTP 200，手机端也完整显示到末尾标记，
   故 iLink 单条真实上限 **≥ 3000 字节**（未测到边界），1800 仍留有余量。
   证据：docs/wechat-ilink-limit.md / docs/wechat-ilink-limit-probe.json */
const MAX_SEND = 1800;
const SEND_LIMIT = { qq: MAX_SEND, wechat: MAX_SEND };
const GW_CACHE_MS = 10 * 60 * 1000; /* QQ 网关地址缓存：切换启用 / 重连不再每趟都打 /gateway（会被限流） */
const SEEN_TTL_MS = 10 * 60 * 1000;
const BACKOFF = [250, 1000, 3000, 5000, 10000, 30000];

function nowIso() {
  return new Date().toISOString();
}

function backoffMs(attempt) {
  const base = BACKOFF[Math.min(attempt, BACKOFF.length - 1)];
  return Math.round(base * (0.8 + Math.random() * 0.4));
}

/* 正文裁剪：按句号断，不把一句话劈成两半（微信 / QQ 都不渲染 markdown，纯文本最稳）。
   **保留换行**：任务完成播报是「项目文件夹 / 会话标题 / 简报内容」一行一条的固定格式
   （见 renderer/app-im-bridge.js 的 pushIm），全压成一行就分不清哪行是什么了。
   所以这里只把**行内**连续空白压成一个空格，行与行之间原样留着。 */
function clipBody(text, max) {
  const s = String(text || "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const lim = max || MAX_BODY;
  if (s.length <= lim) return s;
  const cut = s.slice(0, lim);
  const dot = Math.max(cut.lastIndexOf("。"), cut.lastIndexOf("！"), cut.lastIndexOf("？"), cut.lastIndexOf(". "));
  return (dot > lim * 0.4 ? cut.slice(0, dot + 1) : cut) + "…";
}

/** 归一（不截断）：只压行内空白、保留换行 —— 发出去之前先过这里。 */
function normBody(text) {
  return clipBody(text, Number.MAX_SAFE_INTEGER);
}

/** UTF-8 字节数：平台按字节限长，中文一个字 3 字节。 */
function byteLen(s) {
  return Buffer.byteLength(String(s || ""), "utf8");
}

/** 取前 maxBytes 个字节对应的字符串前缀（for…of 按码点走，不把多字节字符劈开）。 */
function bytePrefix(s, maxBytes) {
  const lim = Math.max(0, Number(maxBytes) || 0);
  if (!lim) return "";
  if (byteLen(s) <= lim) return s;
  let bytes = 0;
  let i = 0;
  for (const ch of s) {
    const b = Buffer.byteLength(ch, "utf8");
    if (bytes + b > lim) break;
    bytes += b;
    i += ch.length;
  }
  return s.slice(0, i);
}

/** 把长文切成多条消息（max = **字节**预算：优先按空行 → 换行 → 句号切，绝不从句子中间砍，
     也绝不把一个汉字按字节劈成两半）。
     以前的实现是「超过 600 字直接截断 + …」，手机上看到的是半句话；
     现在改成切条发完（用户口径：消息不许被截断）。 */
function chunkBody(text, max) {
  const lim = Math.max(200, Number(max) || MAX_SEND);
  const s = normBody(text);
  if (!s) return [];
  if (byteLen(s) <= lim) return [s];
  const out = [];
  let rest = s;
  while (byteLen(rest) > lim) {
    const win = bytePrefix(rest, lim); /* 本轮最多能放的字符（字节预算内） */
    const wl = win.length;
    let cut = Math.max(win.lastIndexOf("\n\n"), win.lastIndexOf("\n"));
    if (cut < wl * 0.5) {
      cut = Math.max(
        win.lastIndexOf("。"),
        win.lastIndexOf("！"),
        win.lastIndexOf("？"),
        win.lastIndexOf(". "),
        win.lastIndexOf("；"),
      );
    }
    if (cut < 0 || cut < wl * 0.4) cut = wl - 1; /* 找不到句读：按字节窗口硬切，不劈字符 */
    out.push(rest.slice(0, cut + 1).trim());
    rest = rest.slice(cut + 1).replace(/^\s+/, "");
  }
  if (rest) out.push(rest);
  return out.filter(Boolean);
}

/* ── 本机加密（与 auth-store.js 同一套：本机密钥 + AES-256-GCM） ─────────── */
function sealJson(key, obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([c.update(JSON.stringify(obj), "utf8"), c.final()]);
  return { v: 1, iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: data.toString("base64") };
}

function openJson(key, blob) {
  try {
    if (!blob || typeof blob !== "object" || !blob.data) return null;
    const d = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(blob.iv, "base64"));
    d.setAuthTag(Buffer.from(blob.tag, "base64"));
    const out = Buffer.concat([d.update(Buffer.from(blob.data, "base64")), d.final()]).toString("utf8");
    return JSON.parse(out);
  } catch (_) {
    return null;
  }
}

function createImBridge(opts) {
  const o = opts || {};
  const dataDir = o.dataDir;
  const log = typeof o.log === "function" ? o.log : () => {};
  const errLog = typeof o.errLog === "function" ? o.errLog : log;
  const onCommand = typeof o.onCommand === "function" ? o.onCommand : null;
  if (!dataDir) throw new Error("createImBridge 需要 dataDir");

  const filePath = path.join(dataDir, FILE_NAME);
  const keyPath = path.join(dataDir, KEY_FILE);

  let cfg = null;
  let key = null;
  let secrets = { qq: { appSecret: "" }, wechat: { token: "", botId: "" } };
  let audit = [];
  let warnPlain = "";

  /* ── 持久化 ─────────────────────────────────────────────────────────── */
  function loadKey() {
    try {
      const b = fs.readFileSync(keyPath);
      if (b.length === 32) return b;
    } catch (_) {}
    const k = crypto.randomBytes(32);
    try {
      /* 数据目录可能还没建出来（应用首次启动、im() 在 whenReady 里就跑了）：
         先建目录再写密钥，否则会走到「密钥写不出来 → 凭据降级明文」那条路
         （真机自验时就踩到过：面板上一条 ENOENT 直接把加密降成了明文）。 */
      fs.mkdirSync(path.dirname(keyPath), { recursive: true });
      fs.writeFileSync(keyPath, k, { mode: 0o600 });
    } catch (e) {
      warnPlain = "本机密钥写不出来，凭据将降级为明文：" + ((e && e.message) || e);
      errLog("[im] " + warnPlain);
    }
    return k;
  }

  function emptyCfg() {
    return {
      schema: SCHEMA,
      enabled: false,
      prefix: "/",
      /* muted：播报静音（手机指令照样能进来，只是任务完成不再往手机推）。
         与通道开关分开 —— 「不想被播报吵」不等于「关掉这条通道」。 */
      muted: false,
      /* canvasBroadcast：画布播报（默认开）—— 画布上的模型节点（视频 / 图片 / 语音…）跑完也往
         手机推一条。关掉 = 只播报会话完成，画布出片不再打扰。 */
      canvasBroadcast: true,
      /* agent.sessionId：渲染层那条固定 IM 会话的 id（手机发来的话由它派活）。
         由渲染层建会话后经 setConfig 写进来，重启后据此复用同一条，不另建。
         agent.route：手机消息派给哪条会话 —— "" = 跟随最近一条播报所属的会话（默认，
         老配置读出来是空值也走这条）、"self" = IM 会话自己动手、其它值 = 固定那条会话 id。
         agent.mode：IM 本会话的默认模式 —— "chat" = 轻聊直通（默认，零工具冷启、秒回）、
         "agent" = 精简工具远控（可直接操作桌面）。老配置缺键默认 "chat"。 */
      agent: { sessionId: "", route: "", mode: "chat" },
      /* verifiedAt：最近一次「真校验通过」的时间（ISO 串，非秘密）。它不是运行态，
         要和 status 分开存 —— 否则重启后 status 归 off，面板上「已校验」也跟着归零，
         隐藏的按钮下次启动又冒出来。 */
      qq: { enabled: false, appId: "", openid: "", status: "off", lastError: "", verifiedAt: "" },
      wechat: { enabled: false, baseUrl: WX_BASE, userId: "", status: "off", lastError: "", verifiedAt: "" },
      whitelist: { qq: [], wechat: [] },
    };
  }

  function load() {
    key = loadKey();
    let raw = null;
    try {
      raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
    } catch (_) {
      raw = null;
    }
    const base = emptyCfg();
    if (raw && raw.schema === SCHEMA) {
      cfg = Object.assign(base, raw);
      cfg.qq = Object.assign(emptyCfg().qq, raw.qq || {});
      cfg.wechat = Object.assign(emptyCfg().wechat, raw.wechat || {});
      cfg.whitelist = Object.assign({ qq: [], wechat: [] }, raw.whitelist || {});
      cfg.agent = Object.assign(emptyCfg().agent, raw.agent || {});
      /* route 落盘可能被手改成非字符串 / 超长：读出来就地归一，空值留空（= 跟随最近播报） */
      cfg.agent.route =
        typeof cfg.agent.route === "string" ? cfg.agent.route.trim().slice(0, 60) : "";
      cfg.agent.mode =
        typeof cfg.agent.mode === "string" && cfg.agent.mode.trim().toLowerCase() === "agent"
          ? "agent"
          : "chat";
      cfg.muted = !!raw.muted;
      /* 老档缺这个键 = 默认开启（用户口径：画布播报默认开） */
      cfg.canvasBroadcast = raw.canvasBroadcast !== false;
      /* 运行态不入盘：每次启动从 off 起，由真正连上改写成 online */
      cfg.qq.status = "off";
      cfg.wechat.status = "off";
      cfg.qq.lastError = "";
      cfg.wechat.lastError = "";
      const sec = openJson(key, raw.secrets);
      if (sec) secrets = Object.assign(secrets, sec);
    } else {
      cfg = base;
    }
    audit = Array.isArray(raw && raw.audit) ? raw.audit.slice(-AUDIT_MAX) : [];
  }

  function save() {
    const out = Object.assign({}, cfg, {
      secrets: sealJson(key, secrets),
      audit: audit.slice(-AUDIT_MAX),
    });
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const tmp = filePath + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(out, null, 2));
      fs.renameSync(tmp, filePath);
    } catch (e) {
      errLog("[im] 配置写入失败：" + ((e && e.message) || e));
    }
  }

  function audit_(dir, channel, text, extra) {
    const row = Object.assign(
      { ts: nowIso(), dir, channel, text: clipBody(text, 300) },
      extra || {},
    );
    audit.push(row);
    if (audit.length > AUDIT_MAX) audit = audit.slice(-AUDIT_MAX);
    return row;
  }

  /* ── HTTP 小工具（只用原生 fetch，零依赖） ─────────────────────────────── */
  async function readJson(res) {
    const text = await res.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch (_) {
      body = null;
    }
    if (!res.ok) {
      const msg = (body && (body.message || body.errmsg || body.msg)) || text.slice(0, 200) || "";
      throw new Error(`HTTP ${res.status}${msg ? " " + msg : ""}`);
    }
    return body;
  }

  /* ══ QQ：开放平台机器人 ══════════════════════════════════════════════════ */
  const qq = {
    token: "",
    tokenAt: 0,
    tokenTtl: 0,
    tokenReq: null, /* 换 token 的单飞锁：并发进来只发一次请求 */
    gw: "", /* /gateway 地址缓存：切换启用 / 反复重连不再每趟都打这个接口 */
    gwAt: 0,
    connecting: false,
    ws: null,
    seq: null,
    hb: 0,
    stopped: true,
    attempt: 0,
    timer: 0,
    online: false,
  };

  function setStatus(ch, status, err) {
    cfg[ch].status = status;
    if (err !== undefined) cfg[ch].lastError = String(err || "").slice(0, 300);
    emitStatus();
  }

  let statusTimer = 0;
  function emitStatus() {
    if (statusTimer) return;
    statusTimer = setTimeout(() => {
      statusTimer = 0;
      try {
        if (typeof o.onStatus === "function") o.onStatus(status());
      } catch (_) {}
    }, 120);
  }

  async function qqAccessToken() {
    if (qq.token && Date.now() < qq.tokenAt + Math.max(0, qq.tokenTtl - 60000)) return qq.token;
    /* 单飞：面板连点「启用」会并发进两次 qqConnect，这里只允许一个换 token 请求在飞，
       第二个直接复用在飞的那个 —— 否则两发请求就会撞上腾讯的「接口调用超过频率限制」。 */
    if (qq.tokenReq) return qq.tokenReq;
    const appId = String(cfg.qq.appId || "").trim();
    const secret = String((secrets.qq && secrets.qq.appSecret) || "").trim();
    if (!appId || !secret) throw new Error("缺少 AppID / AppSecret");
    qq.tokenReq = (async () => {
      const res = await fetch(QQ_TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ appId, clientSecret: secret }),
      });
      const body = await readJson(res);
      const t = body && body.access_token;
      if (!t) throw new Error("取 access_token 失败：" + JSON.stringify(body).slice(0, 160));
      qq.token = t;
      qq.tokenAt = Date.now();
      qq.tokenTtl = (Number(body.expires_in) || 7200) * 1000;
      return t;
    })();
    try {
      return await qq.tokenReq;
    } finally {
      qq.tokenReq = null;
    }
  }

  async function qqApi(pathname, init) {
    const token = await qqAccessToken();
    const res = await fetch(QQ_API + pathname, Object.assign({}, init, {
      headers: Object.assign(
        { Authorization: "QQBot " + token, "Content-Type": "application/json" },
        (init && init.headers) || {},
      ),
    }));
    return readJson(res);
  }

  /** 发一条私聊消息。msgId = 那条入站消息的 id（官方被动回复窗口内必须带）。 */
  async function qqSend(openid, text, msgId) {
    const id = String(openid || cfg.qq.openid || (cfg.whitelist.qq || [])[0] || "").trim();
    if (!id) throw new Error("还没有 QQ 会话对象（先让机器人收到你一条消息，或在面板里设为本人）");
    const body = { content: String(text || ""), msg_type: 0 };
    if (msgId) {
      body.msg_id = String(msgId);
      body.msg_seq = (qqSendSeq = (qqSendSeq % 100000) + 1);
    }
    return qqApi(`/v2/users/${encodeURIComponent(id)}/messages`, {
      method: "POST",
      body: JSON.stringify(body),
    });
  }
  let qqSendSeq = 0;

  async function qqConnect() {
    /* 同一时刻只允许一条连接在建立：切换启用 / 重连撞在一起时，后来的排一次短重试，
       而不是就此丢连接（前一条在飞时直接 return 会让通道停在「未连」）。 */
    if (qq.connecting) {
      if (!qq.timer && !qq.stopped) {
        qq.timer = setTimeout(() => {
          qq.timer = 0;
          if (!qq.stopped && !qq.online) void qqConnect();
        }, 1200);
      }
      return;
    }
    qq.connecting = true;
    qq.stopped = false;
    setStatus("qq", "connecting");
    try {
      /* 网关地址缓存 10 分钟：反复「启用 → 停用 → 启用」不再每趟都打 /gateway
         （这个接口和换 token 一样有频率限制，打快了就回 HTTP 400「接口调用超过频率限制」）。 */
      if (!qq.gw || Date.now() - qq.gwAt > GW_CACHE_MS) {
        const gw = await qqApi("/gateway");
        const got = gw && gw.url;
        if (!got) throw new Error("拿不到 wss 网关地址");
        qq.gw = String(got);
        qq.gwAt = Date.now();
      }
      const url = qq.gw;
      const token = await qqAccessToken();
      const ws = new WebSocket(url);
      qq.ws = ws;
      ws.addEventListener("message", (ev) => {
        let p = null;
        try {
          p = JSON.parse(String(ev.data));
        } catch (_) {
          return;
        }
        qqOnFrame(p, token);
      });
      ws.addEventListener("close", () => {
        qq.online = false;
        if (qq.hb) clearInterval(qq.hb);
        qq.hb = 0;
        if (qq.stopped) return;
        setStatus("qq", "offline", "连接断开，正在重连");
        qqScheduleReconnect();
      });
      ws.addEventListener("error", () => {
        /* close 事件会紧跟着来，这里只记一行，不重复排重连 */
        log("[im] qq ws error");
      });
    } catch (e) {
      const msg = (e && e.message) || String(e);
      /* 被腾讯限流时不要把原文「HTTP 400 接口调用超过频率限制」直接甩给用户：
         说清发生了什么、下一步会自愈，并且不再 5 连击重试（见 qqScheduleReconnect）。 */
      const limited = /频率|frequency|too many|限流/i.test(msg);
      setStatus("qq", "error", limited ? "腾讯接口限流了（切换太频繁），稍后自动重试：" + msg : msg);
      qqScheduleReconnect(limited);
    } finally {
      qq.connecting = false;
    }
  }

  function qqScheduleReconnect(limited) {
    if (qq.stopped || qq.timer) return;
    const attempt = qq.attempt++;
    /* 限流那一次不要按 250ms 起跳（那是往限流窗口里再塞请求），直接等到 5s 起步 */
    const wait = limited ? Math.max(5000, backoffMs(attempt)) : backoffMs(attempt);
    qq.timer = setTimeout(() => {
      qq.timer = 0;
      if (qq.stopped) return;
      if (qq.attempt > 5) {
        setStatus("qq", "error", "连续 5 次重连失败，已停手；检查 AppID / Secret 后点「重连」");
        return;
      }
      qqConnect();
    }, wait);
  }

  function qqOnFrame(p, token) {
    if (p.s != null) qq.seq = p.s;
    if (p.op === 10) {
      /* hello：给心跳间隔，随即 identify */
      const iv = Number((p.d && p.d.heartbeat_interval) || 30000);
      if (qq.hb) clearInterval(qq.hb);
      qq.hb = setInterval(() => {
        try {
          qq.ws && qq.ws.send(JSON.stringify({ op: 1, d: qq.seq }));
        } catch (_) {}
      }, Math.max(5000, iv));
      try {
        qq.ws.send(
          JSON.stringify({
            op: 2,
            d: {
              token: "QQBot " + token,
              intents: QQ_INTENTS_C2C,
              shard: [0, 1],
              properties: { $os: "windows", $browser: "mtnode", $device: "mtnode" },
            },
          }),
        );
      } catch (e) {
        errLog("[im] qq identify 发送失败：" + ((e && e.message) || e));
      }
      return;
    }
    if (p.op === 11) return; /* 心跳 ACK */
    if (p.op === 7) {
      /* 服务端要求重连 */
      try {
        qq.ws && qq.ws.close();
      } catch (_) {}
      return;
    }
    if (p.op === 9) {
      /* 无效 session：清 token 后重连（token 可能被重置） */
      qq.token = "";
      qq.tokenAt = 0;
      try {
        qq.ws && qq.ws.close();
      } catch (_) {}
      return;
    }
    if (p.op === 0 && p.t) {
      if (p.t === "READY" || p.t === "RESUMED") {
        qq.attempt = 0;
        qq.online = true;
        /* 真连上网关 = 凭据真的能用：把「已校验」落盘一次（面板据此认定通道已打通）。
           只写第一次，避免每次重连都改配置文件。 */
        if (!cfg.qq.verifiedAt) {
          cfg.qq.verifiedAt = nowIso();
          save();
        }
        setStatus("qq", "online", "");
        return;
      }
      if (p.t === "C2C_MESSAGE_CREATE") {
        const d = p.d || {};
        const author = (d.author && (d.author.user_openid || d.author.id)) || "";
        const text = String(d.content || "").trim();
        if (!author || !text) return;
        qqInbound(author, text, d.id);
      }
    }
  }

  function qqInbound(openid, text, msgId) {
    const allowed = (cfg.whitelist.qq || []).map(String);
    if (!allowed.length) {
      /* 白名单还空着 = 通道刚接通、还没有「本人」：把第一条来消息的人认成本人。
         没有这一步就永远拿不到 openid（未登记的一律丢弃），面板也就永远停在「还差 QQ」。
         只认第一条；之后一律按白名单拦。第一条不当指令执行，只回一句确认 —— 避免
         用户随手发的「hi」被当成任务跑起来。 */
      cfg.whitelist.qq = [String(openid)].slice(0, 20);
      cfg.qq.openid = String(openid);
      cfg.qq.enabled = true;
      audit_("bind", "qq", "首次来消息：已自动登记为本人", { ok: true, sender: String(openid) });
      save();
      emitStatus();
      void sendTo(
        "qq",
        "MTNode 已接通 QQ：以后任务跑完会播报到这里。\n直接发消息 = 轻聊（秒回）；需要桌面调用工具请发「/do 你的任务」；发「/help」查看全部指令。",
        openid,
      ).catch(() => {});
      return;
    }
    if (!allowed.includes(String(openid))) {
      /* 未登记：丢弃，但把发送者 id 留在审计里 —— 面板据此一键「设为本人」 */
      const row = audit_("in", "qq", text, { ok: false, rejected: true, sender: String(openid), reason: "未登记的发送者" });
      save();
      emitStatus();
      try {
        if (typeof o.onAudit === "function") o.onAudit(row);
      } catch (_) {}
      return;
    }
    if (!cfg.qq.openid) {
      cfg.qq.openid = String(openid);
      save();
    }
    handleInbound("qq", String(openid), text, () => msgId);
  }

  /* ══ 微信：腾讯官方 iLink bot ═══════════════════════════════════════════ */
  const wx = {
    stopped: true,
    buf: "",
    timer: 0,
    attempt: 0,
    login: null,
    seen: new Map(),
  };

  function wxHeaders(token) {
    const uin = Buffer.from(String(crypto.randomBytes(4).readUInt32BE(0)), "utf8").toString("base64");
    const h = {
      "Content-Type": "application/json",
      AuthorizationType: "ilink_bot_token",
      "X-WECHAT-UIN": uin,
      "iLink-App-Id": WX_APP_ID,
      "iLink-App-ClientVersion": String(WX_APP_CLIENT_VERSION),
    };
    if (token) h.Authorization = "Bearer " + String(token).trim();
    return h;
  }

  function wxBase() {
    const b = String(cfg.wechat.baseUrl || WX_BASE).trim();
    return b.endsWith("/") ? b : b + "/";
  }

  async function wxPost(endpoint, body, timeoutMs) {
    const ctl = timeoutMs ? new AbortController() : null;
    const t = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : 0;
    try {
      const res = await fetch(new URL(endpoint, wxBase()).toString(), {
        method: "POST",
        headers: wxHeaders((secrets.wechat && secrets.wechat.token) || ""),
        body: JSON.stringify(Object.assign({}, body, { base_info: { channel_version: "1.0.0", bot_agent: WX_BOT_AGENT } })),
        signal: ctl ? ctl.signal : undefined,
      });
      if (t) clearTimeout(t);
      return await readJson(res);
    } catch (e) {
      if (t) clearTimeout(t);
      throw e;
    }
  }

  async function wxSend(userId, text, contextToken) {
    const to = String(userId || cfg.wechat.userId || (cfg.whitelist.wechat || [])[0] || "").trim();
    if (!to) throw new Error("还没有微信会话对象（先给机器人发一条消息，或在面板里设为本人）");
    const req = {
      msg: {
        from_user_id: "",
        to_user_id: to,
        client_id: `mtnode-weixin-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`,
        message_type: 2 /* BOT */,
        message_state: 2 /* FINISH */,
        item_list: [{ type: 1 /* TEXT */, text_item: { text: String(text || "") } }],
      },
    };
    if (contextToken) req.msg.context_token = contextToken;
    return wxPost("ilink/bot/sendmessage", req, 15000);
  }

  async function wxPoll() {
    if (wx.stopped) return;
    try {
      const resp = await wxPost(
        "ilink/bot/getupdates",
        { get_updates_buf: wx.buf || "" },
        WX_POLL_TIMEOUT_MS,
      );
      wx.attempt = 0;
      /* 长轮询真的通了 = 微信通道真的能用：落一次「已校验」（面板据此认定已打通） */
      if (!cfg.wechat.verifiedAt) {
        cfg.wechat.verifiedAt = nowIso();
        save();
      }
      if (cfg.wechat.status !== "online") setStatus("wechat", "online", "");
      if (resp && resp.get_updates_buf && resp.get_updates_buf !== wx.buf) {
        wx.buf = resp.get_updates_buf;
        save();
      }
      const bad = (resp && resp.ret !== undefined && resp.ret !== 0) ||
        (resp && resp.errcode !== undefined && resp.errcode !== 0);
      if (bad) {
        const expired = resp.errcode === WX_SESSION_EXPIRED || resp.ret === WX_SESSION_EXPIRED;
        setStatus("wechat", expired ? "error" : "offline", expired
          ? "会话已失效，请重新扫码绑定"
          : String(resp.errmsg || resp.errcode || resp.ret || "poll 失败"));
        wx.timer = setTimeout(() => void wxPoll(), expired ? 30000 : 2000);
        return;
      }
      const msgs = (resp && resp.msgs) || [];
      for (const m of msgs) {
        try {
          wxInbound(m);
        } catch (e) {
          errLog("[im] 微信入站处理失败：" + ((e && e.message) || e));
        }
      }
      wx.timer = setTimeout(() => void wxPoll(), msgs.length ? 100 : 300);
    } catch (e) {
      const name = e && e.name;
      if (name === "AbortError") {
        /* 长轮询到点没消息是正常现象 */
        wx.timer = setTimeout(() => void wxPoll(), 200);
        return;
      }
      const attempt = wx.attempt++;
      if (cfg.wechat.status === "online") setStatus("wechat", "offline", (e && e.message) || String(e));
      wx.timer = setTimeout(() => void wxPoll(), backoffMs(attempt));
    }
  }

  function wxInbound(m) {
    const from = String((m && m.from_user_id) || "");
    if (!from) return;
    if (m.message_type === 2) return; /* BOT 自己发的不处理 */
    const id = String(m.message_id || m.seq || m.client_id || "");
    if (id) {
      const now = Date.now();
      for (const [k, ts] of wx.seen) if (now - ts > SEEN_TTL_MS) wx.seen.delete(k);
      if (wx.seen.has(id)) return;
      wx.seen.set(id, now);
    }
    let text = "";
    for (const it of m.item_list || []) {
      if (it && it.type === 1 && it.text_item && it.text_item.text) text += it.text_item.text;
    }
    text = String(text).trim();
    if (!text) return;
    const allowed = (cfg.whitelist.wechat || []).map(String);
    if (!allowed.length) {
      /* 同 QQ：白名单空 = 还没认人，第一条来消息的是本人（否则拿不到 userId，通道永远「未打通」） */
      cfg.whitelist.wechat = [from].slice(0, 20);
      cfg.wechat.userId = from;
      cfg.wechat.enabled = true;
      audit_("bind", "wechat", "首次来消息：已自动登记为本人", { ok: true, sender: from });
      save();
      emitStatus();
      void sendTo(
        "wechat",
        "MTNode 已接通微信：以后任务跑完会播报到这里。\n直接发消息 = 轻聊（秒回）；需要桌面调用工具请发「/do 你的任务」；发「/help」查看全部指令。",
        from,
      ).catch(() => {});
      return;
    }
    if (!allowed.includes(from)) {
      const row = audit_("in", "wechat", text, { ok: false, rejected: true, sender: from, reason: "未登记的发送者" });
      save();
      emitStatus();
      try {
        if (typeof o.onAudit === "function") o.onAudit(row);
      } catch (_) {}
      return;
    }
    if (!cfg.wechat.userId) {
      cfg.wechat.userId = from;
      save();
    }
    handleInbound("wechat", from, text, () => m.message_id || m.seq || "");
  }

  function wxStart() {
    wx.stopped = false;
    setStatus("wechat", "connecting");
    if (!(secrets.wechat && secrets.wechat.token)) {
      setStatus("wechat", "off", "还没有绑定微信（面板里扫码）");
      wx.stopped = true;
      return;
    }
    void wxPoll();
  }

  function wxStop() {
    wx.stopped = true;
    if (wx.timer) clearTimeout(wx.timer);
    wx.timer = 0;
    setStatus("wechat", "off", "");
  }

  /* ── 微信扫码登录（官方 get_bot_qrcode / get_qrcode_status） ───────────── */
  async function wxQrStart() {
    const res = await fetch(new URL(`ilink/bot/get_bot_qrcode?bot_type=${WX_BOT_TYPE}`, wxBase()).toString(), {
      headers: wxHeaders(""),
    });
    const body = await readJson(res);
    const qrcode = body && (body.qrcode || body.qr_code);
    const content = body && (body.qrcode_img_content || body.qrcode_url || body.qr_url || "");
    if (!qrcode) throw new Error("取二维码失败：" + JSON.stringify(body).slice(0, 160));
    wx.login = {
      id: crypto.randomUUID(),
      qrcode: String(qrcode),
      content: String(content || ""),
      status: "wait",
      message: "请用手机微信扫码",
      at: Date.now(),
    };
    return wxLoginSnapshot();
  }

  function wxLoginSnapshot() {
    const l = wx.login;
    if (!l) return null;
    return { id: l.id, status: l.status, qrcode: l.qrcode, content: l.content, message: l.message, botId: l.botId || "" };
  }

  async function wxQrPoll(id) {
    const l = wx.login;
    if (!l || (id && id !== l.id)) return null;
    if (Date.now() - l.at > WX_LOGIN_TTL_MS) {
      l.status = "expired";
      l.message = "二维码已过期，请刷新";
      return wxLoginSnapshot();
    }
    if (l.status === "confirmed") return wxLoginSnapshot();
    const res = await fetch(
      new URL(`ilink/bot/get_qrcode_status?qrcode=${encodeURIComponent(l.qrcode)}`, wxBase()).toString(),
      { headers: wxHeaders(""), signal: AbortSignal.timeout(WX_POLL_TIMEOUT_MS) },
    );
    const body = (await readJson(res)) || {};
    const st = String(body.status || "wait");
    if (st === "scaned") {
      l.status = "scaned";
      l.message = "已扫码，请在手机上确认";
    } else if (st === "confirmed") {
      const token = body.bot_token || body.token || "";
      const botId = String(body.ilink_bot_id || "").trim();
      if (!token) {
        l.status = "error";
        l.message = "确认成功但没拿到 token：" + JSON.stringify(body).slice(0, 160);
        return wxLoginSnapshot();
      }
      /* botId 每次扫码都覆盖写：换了机器人之后，旧 id 留在面板上就是错的。
         它是机器人的公开 id（不是密钥），落盘无妨，只以脱敏形式露给渲染层。 */
      secrets.wechat = Object.assign({}, secrets.wechat, { token: String(token), botId });
      cfg.wechat.enabled = true;
      cfg.wechat.status = "off";
      /* 换了新 token：上一次「已校验」不适用于这次绑定，等长轮询真通了再写 */
      cfg.wechat.verifiedAt = "";
      /* ilink_user_id = 这次扫码登录的那个微信号。**有值就无条件登记为本人**：
         以前写成「白名单为空才记」，于是二次扫码换了号时 userId / 白名单还指着旧号，
         新号发来的消息反而被当外人丢弃（本人在自己机器上被拦）。白名单取并集，
         不会把先前登记过的号去掉。 */
      const me = String(body.ilink_user_id || "").trim();
      if (me) {
        const list = new Set((cfg.whitelist.wechat || []).map(String));
        list.add(me);
        cfg.whitelist.wechat = Array.from(list).slice(0, 20);
        cfg.wechat.userId = me;
        audit_("bind", "wechat", "扫码绑定成功，已登记为本人", { ok: true, sender: me });
      } else {
        audit_("bind", "wechat", "扫码绑定成功，但没拿到 ilink_user_id（先给机器人发一句话）", { ok: true });
      }
      save();
      l.status = "confirmed";
      l.botId = botId;
      l.message = me ? "绑定成功，已登记为本人" : "绑定成功";
      wxStop();
      wxStart();
      return wxLoginSnapshot();
    } else if (st === "expired") {
      l.status = "expired";
      l.message = "二维码已过期，请刷新";
    } else if (st === "scaned_but_redirect" && body.redirect_host) {
      cfg.wechat.baseUrl = "https://" + String(body.redirect_host);
      save();
    }
    return wxLoginSnapshot();
  }

  /* ══ 入站统一入口 ═══════════════════════════════════════════════════════ */
  async function handleInbound(channel, sender, text, msgIdOf) {
    const row = audit_("in", channel, text, { ok: true, sender: String(sender) });
    emitStatus();
    let replyText = "";
    try {
      if (!onCommand) replyText = "（通道未接到宿主，指令没有执行）";
      else {
        const out = await onCommand({
          channel,
          sender: String(sender),
          text,
          msgId: String(msgIdOf() || ""),
          reply: (t) => sendTo(channel, t, sender),
        });
        replyText = (out && out.text) || "";
      }
    } catch (e) {
      replyText = "执行失败：" + ((e && e.message) || String(e));
      row.ok = false;
      row.error = replyText;
      errLog("[im] 指令执行失败：" + replyText);
    }
    if (replyText) {
      try {
        await sendTo(channel, replyText, sender);
      } catch (e) {
        row.ok = false;
        row.error = "回发失败：" + ((e && e.message) || String(e));
        errLog("[im] " + row.error);
      }
    }
    save();
    try {
      if (typeof o.onAudit === "function") o.onAudit(row);
    } catch (_) {}
  }

  async function sendTo(channel, text, to) {
    /* 长文切条发完（不截断）：逐条顺序发；某条失败即停，
       审计里写清已发条数 / 总条数 / 该条错误，事后能核对到底发出去几条 */
    const isQq = channel === "qq";
    const lim = SEND_LIMIT[isQq ? "qq" : "wechat"] || MAX_SEND;
    const parts = chunkBody(text, lim);
    const target = String((to || (isQq ? cfg.qq.openid : cfg.wechat.userId)) || "");
    let last = null;
    let sent = 0;
    for (const part of parts) {
      try {
        last = isQq ? await qqSend(target, part, "") : await wxSend(target, part, "");
        sent += 1;
      } catch (e) {
        const msg = (e && e.message) || String(e);
        audit_("out", channel, text, {
          ok: false,
          target,
          sent,
          total: parts.length,
          failedAt: sent + 1,
          error: msg,
        });
        save();
        throw e;
      }
    }
    audit_("out", channel, text, { ok: true, target, sent, total: parts.length });
    save();
    return last;
  }

  /* ══ 对外：播报 ═════════════════════════════════════════════════════════ */
  /** 任务完成播报：两条通道各自的 enabled 说了算（总开关已取消），任一条失败不影响另一条。
      muted = 用户在面板上按了「暂停播报」：照样返回，但不发任何消息（指令入口不受影响）。 */
  async function push(payload) {
    if (cfg.muted) return { ok: false, skipped: "muted" };
    const title = String((payload && payload.title) || "").trim();
    const body = String((payload && payload.body) || "").trim();
    /* 这条播报属于哪条会话：只进审计（不进正文、不回给手机）—— 手机消息的默认路由
       （agent.route 空 = 跟随最近播报）靠 out 审计行上的 sessionId 反查目标会话。 */
    const sessionId = String((payload && payload.sessionId) || "").trim().slice(0, 60);
    if (!cfg.qq.enabled && !cfg.wechat.enabled) return { ok: false, skipped: "disabled" };
    if (!title && !body) return { ok: false, skipped: "empty" };
    const text = normBody(title ? (body ? title + "\n" + body : title) : body);
    const out = [];
    /* 通道「开着」但没 online（刚启用还在握手 / 掉线重连中 / 报错）过去是静默跳过：
       手机上没消息、面板审计里也没有任何痕迹，用户只能得出「播报坏了」。现在每条都留一行
       ok:false 的审计把原因写清楚，面板上看得见「为什么没发出去」。 */
    const offline = [];
    if (cfg.qq.enabled && cfg.qq.status !== "online") offline.push("qq");
    if (cfg.wechat.enabled && cfg.wechat.status !== "online") offline.push("wechat");
    for (const ch of offline) {
      audit_("out", ch, text, {
        ok: false,
        kind: "push",
        skipped: "offline",
        error: "通道未连上（" + (cfg[ch].status || "off") + "），这条播报没有发出去",
        sessionId,
      });
    }
    if (cfg.qq.enabled && cfg.qq.status === "online") {
      const parts = chunkBody(text, SEND_LIMIT.qq);
      let sent = 0;
      try {
        for (const part of parts) {
          await qqSend(cfg.qq.openid, part, "");
          sent += 1;
        }
        audit_("out", "qq", text, { ok: true, kind: "push", sent, total: parts.length, sessionId });
        out.push({ channel: "qq", ok: true });
      } catch (e) {
        const msg = (e && e.message) || String(e);
        audit_("out", "qq", text, {
          ok: false,
          kind: "push",
          sent,
          total: parts.length,
          failedAt: sent + 1,
          error: msg,
          sessionId,
        });
        out.push({ channel: "qq", ok: false, error: msg });
      }
    }
    if (cfg.wechat.enabled && cfg.wechat.status === "online") {
      const parts = chunkBody(text, SEND_LIMIT.wechat);
      let sent = 0;
      try {
        for (const part of parts) {
          await wxSend(cfg.wechat.userId, part, "");
          sent += 1;
        }
        audit_("out", "wechat", text, { ok: true, kind: "push", sent, total: parts.length, sessionId });
        out.push({ channel: "wechat", ok: true });
      } catch (e) {
        const msg = (e && e.message) || String(e);
        audit_("out", "wechat", text, {
          ok: false,
          kind: "push",
          sent,
          total: parts.length,
          failedAt: sent + 1,
          error: msg,
          sessionId,
        });
        out.push({ channel: "wechat", ok: false, error: msg });
      }
    }
    save();
    /* out 为空但存在「开着却没连上」的通道：明确回报 skipped=offline（审计里已有一条 ok:false） */
    const ret = { ok: out.some((x) => x.ok), channels: out };
    if (!out.length && offline.length) ret.skipped = "offline";
    return ret;
  }

  /* ══ 对外：状态 / 配置 ══════════════════════════════════════════════════ */
  function status() {
    return {
      enabled: !!(cfg.qq.enabled || cfg.wechat.enabled),
      prefix: cfg.prefix || "/",
      schema: SCHEMA,
      plaintext: warnPlain || "",
      /* 播报静音 + 手机指令落到哪条会话（渲染层建好后写进来，重启后沿用）。
         route 原样回给面板："" = 跟随最近播报、self = IM 会话自己、其它 = 固定会话 id。 */
      muted: !!cfg.muted,
      /* 画布播报：默认开，关掉后画布模型节点完成不再往手机推 */
      canvasBroadcast: cfg.canvasBroadcast !== false,
      agent: {
        sessionId: cfg.agent.sessionId || "",
        route: cfg.agent.route || "",
        mode: cfg.agent.mode === "agent" ? "agent" : "chat",
      },
      qq: {
        enabled: !!cfg.qq.enabled,
        appId: cfg.qq.appId || "",
        hasSecret: !!(secrets.qq && secrets.qq.appSecret),
        openid: cfg.qq.openid || "",
        status: cfg.qq.status,
        lastError: cfg.qq.lastError || "",
        /* 落盘的「上次真校验通过」时间（ISO 串）：跨重启保留，面板据此隐藏已完成的那一步 */
        verifiedAt: cfg.qq.verifiedAt || "",
      },
      wechat: {
        enabled: !!cfg.wechat.enabled,
        baseUrl: cfg.wechat.baseUrl || WX_BASE,
        hasToken: !!(secrets.wechat && secrets.wechat.token),
        /* 这台机器人自己的 ilink id：扫码那一步自动写入，面板显示为脱敏形（换号后跟着变） */
        botIdMasked: maskId(secrets.wechat && secrets.wechat.botId),
        userId: cfg.wechat.userId || "",
        status: cfg.wechat.status,
        lastError: cfg.wechat.lastError || "",
        verifiedAt: cfg.wechat.verifiedAt || "",
      },
      whitelist: { qq: (cfg.whitelist.qq || []).slice(), wechat: (cfg.whitelist.wechat || []).slice() },
      auditCount: audit.length,
    };
  }

  /* 「这次改的字段到底会不会影响连接」：只比连接相关的那几个值，
     改白名单 / 前缀 / openid 这些不重连（重连一次就打一次腾讯接口，切几下就撞限流）。 */
  function connSig() {
    return JSON.stringify([
      !!cfg.qq.enabled,
      String(cfg.qq.appId || ""),
      !!(secrets.qq && secrets.qq.appSecret),
      !!cfg.wechat.enabled,
      String(cfg.wechat.baseUrl || ""),
      !!(secrets.wechat && secrets.wechat.token),
    ]);
  }

  let restartTimer = 0;
  let restarted = false; /* 这一进程里是否已经 restart 过（启动那次补连据此去重） */
  /* 防抖：连点「启用 → 停用 → 启用」只落一次重连，而不是每一下都去换 token / 打网关 */
  function restartSoon() {
    if (restartTimer) clearTimeout(restartTimer);
    restartTimer = setTimeout(() => {
      restartTimer = 0;
      restart();
    }, 600);
  }

  function setConfig(patch) {
    const p = patch || {};
    const sigBefore = connSig();
    if (p.agent && typeof p.agent === "object" && typeof p.agent.sessionId === "string") {
      cfg.agent.sessionId = p.agent.sessionId.trim().slice(0, 60);
    }
    if (p.agent && typeof p.agent === "object" && typeof p.agent.route === "string") {
      /* "" = 跟随最近播报（显式写空串就是「改回跟随」，与老档缺键同一语义）；"self" / 会话 id 照存 */
      cfg.agent.route = p.agent.route.trim().slice(0, 60);
    }
    if (p.agent && typeof p.agent === "object" && typeof p.agent.mode === "string") {
      cfg.agent.mode = p.agent.mode.trim().toLowerCase() === "agent" ? "agent" : "chat";
    }
    if (typeof p.muted === "boolean") cfg.muted = p.muted;
    if (typeof p.canvasBroadcast === "boolean") cfg.canvasBroadcast = p.canvasBroadcast;
    /* agent / muted / canvasBroadcast 是「宿主侧」字段：改它们不用重连长连接
       （重连会白白掐断正在用的通道）。 */
    const hostOnly =
      Object.keys(p).length > 0 &&
      Object.keys(p).every((k) => k === "agent" || k === "muted" || k === "canvasBroadcast");
    if (typeof p.enabled === "boolean") cfg.enabled = p.enabled;
    if (typeof p.prefix === "string") cfg.prefix = p.prefix.slice(0, 8) || "/";
    if (p.qq && typeof p.qq === "object") {
      if (typeof p.qq.appId === "string") cfg.qq.appId = p.qq.appId.trim();
      if (typeof p.qq.appSecret === "string" && p.qq.appSecret) {
        secrets.qq = Object.assign({}, secrets.qq, { appSecret: p.qq.appSecret.trim() });
      }
      if (typeof p.qq.enabled === "boolean") cfg.qq.enabled = p.qq.enabled;
      if (typeof p.qq.openid === "string") {
        cfg.qq.openid = p.qq.openid.trim();
        /* 面板上不再单独填白名单（同一件事填两遍）：openid 就是本人，保存时并进白名单，
           与「设为本人」同一条口径 —— 只填 openid 也能收到指令、也能播报。 */
        if (cfg.qq.openid) rememberId("qq", cfg.qq.openid);
      }
    }
    if (p.wechat && typeof p.wechat === "object") {
      if (typeof p.wechat.enabled === "boolean") cfg.wechat.enabled = p.wechat.enabled;
      if (typeof p.wechat.baseUrl === "string" && p.wechat.baseUrl.trim()) cfg.wechat.baseUrl = p.wechat.baseUrl.trim();
      if (typeof p.wechat.userId === "string") {
        cfg.wechat.userId = p.wechat.userId.trim();
        /* 同 QQ：ilink id 就是本人，保存时自动并入白名单 */
        if (cfg.wechat.userId) rememberId("wechat", cfg.wechat.userId);
      }
      if (typeof p.wechat.token === "string" && p.wechat.token) {
        secrets.wechat = Object.assign({}, secrets.wechat, { token: p.wechat.token.trim() });
      }
    }
    if (p.whitelist && typeof p.whitelist === "object") {
      const norm = (v) => (Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean).slice(0, 20) : []);
      if (p.whitelist.qq) cfg.whitelist.qq = norm(p.whitelist.qq);
      if (p.whitelist.wechat) cfg.whitelist.wechat = norm(p.whitelist.wechat);
    }
    save();
    if (hostOnly) return status();
    /* 连接相关的东西一个都没变（比如只改了前缀 / 白名单 / openid）：不重连，省一次腾讯接口 */
    if (connSig() === sigBefore) return status();
    restartSoon();
    return status();
  }

  /** 把一个 id 并进某通道的白名单（去重、上限 20）。openid / userId 落盘与「设为本人」共用
      这一条口径 —— 面板上不再有单独的白名单输入框，免得同一件事让人填两遍。 */
  function rememberId(channel, id) {
    const v = String(id || "").trim();
    if (!v) return;
    const key = channel === "qq" ? "qq" : "wechat";
    const list = new Set(cfg.whitelist[key] || []);
    list.add(v);
    cfg.whitelist[key] = Array.from(list).slice(0, 20);
  }

  function addToWhitelist(channel, id) {
    const v = String(id || "").trim();
    if (!v) return status();
    const key = channel === "qq" ? "qq" : "wechat";
    rememberId(key, v);
    if (key === "qq" && !cfg.qq.openid) cfg.qq.openid = v;
    if (key === "wechat" && !cfg.wechat.userId) cfg.wechat.userId = v;
    save();
    emitStatus();
    return status();
  }

  /** 记一次「真校验通过」的时间（ISO 串；空串 = 清掉）。只写配置 + save()，
      **不调 restart()** —— probe 只是换了一次 token，掐掉长连接重连纯属自找掉线。 */
  function noteVerified(channel, at) {
    const key = channel === "qq" ? "qq" : channel === "wechat" ? "wechat" : "";
    if (!key) return status();
    cfg[key].verifiedAt = String(at || "").trim().slice(0, 40);
    save();
    return status();
  }

  function auditList() {
    return audit.slice(-AUDIT_MAX).reverse();
  }

  function clearAudit() {
    audit = [];
    save();
    return true;
  }

  /* ══ 生命周期 ═══════════════════════════════════════════════════════════ */
  function stopAll() {
    qq.stopped = true;
    if (qq.timer) clearTimeout(qq.timer);
    qq.timer = 0;
    if (qq.hb) clearInterval(qq.hb);
    qq.hb = 0;
    try {
      qq.ws && qq.ws.close();
    } catch (_) {}
    qq.ws = null;
    qq.online = false;
    qq.attempt = 0;
    setStatus("qq", "off", "");
    wxStop();
  }

  /* 总开关已取消：两个通道各按自己的 enabled 起（开关就是「这个通道要不要常驻」）。 */
  function restart() {
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = 0;
    }
    restarted = true;
    log("[im] restart（qq=" + (!!cfg.qq.enabled) + " wechat=" + (!!cfg.wechat.enabled) + "）");
    stopAll();
    if (cfg.qq.enabled) {
      if (cfg.qq.appId && secrets.qq && secrets.qq.appSecret) void qqConnect();
      else setStatus("qq", "error", "缺少 AppID / AppSecret（面板里填，或在 QQ 开放平台创建机器人）");
    }
    if (cfg.wechat.enabled) wxStart();
  }

  load();
  /* 启动时按各通道自己的 enabled 起（不再等总开关）。若这 1.5s 内已经有别的入口
     restart 过（用户在面板上点了保存 / 启停），就不再补一次 —— 每次重连都要打腾讯
     接口，多打一次就多一分撞限流的风险。 */
  setTimeout(() => {
    if (!restarted) restart();
  }, 1500);

  return {
    status,
    setConfig,
    addToWhitelist,
    noteVerified,
    auditList,
    clearAudit,
    push,
    /* to：回执发给谁（默认发给已经登记的那个收件人）—— 指令是张三发的，结论就回张三 */
    sendText: (channel, text, to) => sendTo(channel, text, to),
    qrStart: wxQrStart,
    qrPoll: wxQrPoll,
    restart,
    start: restart,
    stop: stopAll,
    /* 排障用：把「现在到底连没连」摊给主进程日志 */
    snapshot: () => ({
      qqOnline: qq.online,
      qqAttempt: qq.attempt,
      wechatPolling: !wx.stopped,
      enabled: !!(cfg.qq.enabled || cfg.wechat.enabled),
    }),
  };
}

module.exports = { createImBridge, clipBody, chunkBody };

