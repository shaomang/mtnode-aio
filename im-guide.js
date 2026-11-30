"use strict";
/* im-guide.js —— 「微信 / QQ」引导内核（校验 · 脱敏 · 采纳 · 真校验）。
 *
 * 面板上用户要做的事只有三件：把 QQ 的 AppID / AppSecret 填进来、扫一次微信二维码、
 * 在手机上给机器人发一句话。这个文件负责把这三件事变成可判定的状态：
 *   adopt()  严格校验 → 交给 im().setConfig()（existing 的 safeStorage / AES 通道）落盘
 *   mask()   统一脱敏：任何要回给面板 / 写进审计的东西，先过这里
 *   probe()  真发一次请求（QQ：bots.qq.com 换 access_token；微信：按已绑定态探活）
 *   state()  三步态：凭据齐 / 校验通过 / 收到过你的消息
 *
 * ── 两条结论（改口径前先读） ───────────────────────────────────────────────
 * ① 为什么不做「落盘交接」：
 *    凭据一旦允许先写成一个中间文件、再由另一处读走并删掉，就等于在用户磁盘上留下过一份
 *    明文 Secret —— 崩在中间那次就删不掉，谁也没法证明它没被别的进程读到。所以这里的口径是
 *    「校验在内存里做完 → 校验不过一个字节都不落盘 → 校验过了也只经 im().setConfig() 走
 *    im-bridge 那条既有的加密通道」。本文件自己不写任何文件（无 fs），也不缓存到磁盘。
 *
 * ② 为什么不让主进程去抓 DOM：
 *    抓页面填表 / 抓输入框取值，是把「凭据」这种一次性秘密塞进渲染进程的 DOM、再让主进程读回来：
 *    密码框可被脚本读取、可被截图、可被注入的第三方脚本顺手带走，而且一旦面板改版就静默失效。
 *    所以口径是「渲染层只把用户敲进去的值经 IPC 递过来一次」，主进程拿值做校验与写盘，
 *    不读任何 DOM、不回传明文。这也是本文件只吃参数、不碰 webContents 的原因。
 *
 * 边界：不碰网络以外的 IO（本文件无 fs / 无磁盘缓存）；不写应用安装目录（写入一律发生
 * im-bridge.save() 里，落 DATA()）；密钥口径复用 im-bridge（先建目录再写盘那条修过的坑在
 * im-bridge.js 的 loadKey/save 里，这里不重复实现一遍，也不另造第二份密钥）。
 * 零依赖、纯 Node（只用全局 fetch，可被 opts.fetch 注入以便冒烟直测）。
 */

const QQ_TOKEN_URL = "https://bots.qq.com/app/getAppAccessToken";
const PROBE_TIMEOUT_MS = 5000; /* 只换 token、不连 WS：5 秒还没回应就是网络不通 */
const ID_MAX = 128; /* iLink / openid 这类 id 的上限 */
const AUDIT_MAX = 100;
const APP_ID_RE = /^\d{6,20}$/; /* QQ 开放平台的 AppID：纯数字 */
const BASE62_RE = /^[A-Za-z0-9]{24,64}$/; /* AppSecret / iLink token：base62 */

function nowIso() {
  return new Date().toISOString();
}

/* ── 脱敏 ─────────────────────────────────────────────────────────────────── */
/** appId 前 4 后 2；太短就整段遮掉（短 id 露出 6 位等于没遮）。 */
function maskAppId(appId) {
  const s = String(appId == null ? "" : appId).trim();
  if (!s) return "";
  if (s.length <= 6) return "****";
  return s.slice(0, 4) + "…" + s.slice(-2);
}

/** 任何 id（openid / iLink bot id / userId）：留头尾各 3 位，其余遮掉。 */
function maskId(id) {
  const s = String(id == null ? "" : id).trim();
  if (!s) return "";
  if (s.length <= 8) return "****";
  return s.slice(0, 3) + "…" + s.slice(-3);
}

/** Secret 一律 ****：不出长度、不出前后缀 —— 长度本身对撞库有用。 */
function maskSecret() {
  return "****";
}

/** 统一脱敏视图：面板 / 审计 / 日志只拿这个形状，永远拿不到明文。 */
function mask(src) {
  const s = src || {};
  return {
    channel: String(s.channel == null ? "" : s.channel).trim(),
    appIdMasked: maskAppId(s.appId),
    appSecret: maskSecret(),
    hasSecret: !!String(s.appSecret == null ? "" : s.appSecret).trim(),
    botIdMasked: maskId(s.botId),
    userIdMasked: maskId(s.userId),
  };
}

/* ── 校验 ─────────────────────────────────────────────────────────────────── */
/**
 * 严格校验一份待采纳的凭据。返回 { ok, errors[], value }：
 *   ok=false 时 value 为空（调用方据此保证「一个字节都不落盘」）；
 *   ok=true  时 value 是 trim 过的规范值，直接喂 setConfig。
 * 导出给冒烟直测，不依赖任何实例状态。
 */
function validateAdopt(input) {
  const v = input || {};
  const errors = [];
  const str = (x) => (x == null ? "" : String(x));
  const channel = str(v.channel).trim().toLowerCase();
  const appId = str(v.appId).trim();
  const secretField = str(v.appSecret);
  const secret = secretField.trim();
  const botId = str(v.botId).trim();
  const userId = str(v.userId).trim();

  if (channel !== "qq" && channel !== "wechat") {
    errors.push("通道只能是 qq 或 wechat");
  }

  if (channel === "qq") {
    if (!appId) errors.push("QQ 需要 AppID（QQ 开放平台 → 机器人 → 开发设置里那一串数字）");
    else if (!APP_ID_RE.test(appId)) errors.push("AppID 应是 6–20 位数字");
    if (!secret) errors.push("QQ 需要 AppSecret（开放平台上 AppID 旁边那条）");
    else if (/\s/.test(secretField)) errors.push("AppSecret 不能含空白（粘贴时连带的换行 / 空格都不行）");
    else if (!BASE62_RE.test(secret)) errors.push("AppSecret 应是 24–64 位字母数字（base62）");
  } else if (channel === "wechat") {
    /* 微信的 token 来自扫码，不走 AppSecret；这里至少要有一个落点，否则「采纳」是空的 */
    if (!botId && !userId) {
      errors.push("微信靠扫码拿 bot token：至少给 iLink bot id 或你的 userId，绑定才有落点");
    }
    if (secret && !BASE62_RE.test(secret)) {
      errors.push("iLink token 应是 24–64 位字母数字（base62）");
    }
  }

  for (const [name, val] of [["botId", botId], ["userId", userId]]) {
    if (!val) continue;
    if (val.length > ID_MAX) errors.push(name + " 超过 128 字（粘贴错了？）");
    else if (/\s/.test(val)) errors.push(name + " 不能含空白");
  }

  if (errors.length) return { ok: false, errors, value: null };
  return { ok: true, errors: [], value: { channel, appId, appSecret: secret, botId, userId } };
}

function unionId(list, id) {
  const out = new Set((Array.isArray(list) ? list : []).map((x) => String(x).trim()).filter(Boolean));
  const v = String(id || "").trim();
  if (v) out.add(v);
  return Array.from(out).slice(0, 20);
}

/* ── 引导内核 ─────────────────────────────────────────────────────────────── */
/**
 * @param {object} opts
 *   im       () => im-bridge 实例（必须；用来 setConfig / status）
 *   log      (msg) => void   普通日志
 *   errLog   (msg) => void   错误日志
 *   onAudit  (row) => void   审计行（已脱敏，可直接广播给面板）
 *   fetch    fetch 注入（冒烟用；默认用全局 fetch）
 *   now      () => Date（冒烟用）
 */
function createImGuide(opts) {
  const o = opts || {};
  const getIm = typeof o.im === "function" ? o.im : () => null;
  const log = typeof o.log === "function" ? o.log : () => {};
  const errLog = typeof o.errLog === "function" ? o.errLog : log;
  const onAudit = typeof o.onAudit === "function" ? o.onAudit : null;
  const clock = typeof o.now === "function" ? o.now : () => new Date();
  const fetchImpl = typeof o.fetch === "function" ? o.fetch : typeof fetch === "function" ? fetch : null;

  /* 明文 Secret 只在内存里留一份：probe 要拿它去腾讯换 token。
     落盘的那份在 im-bridge 的 AES 通道里，这里读不回来（也不该读回来）。 */
  const secrets = { qq: "" };
  const verifiedAt = { qq: "", wechat: "" };
  const lastError = { qq: "", wechat: "" };
  const adoptedAt = { qq: "", wechat: "" };
  const botIds = { qq: "", wechat: "" };
  let audit = [];

  function iso() {
    try {
      const d = clock();
      return d instanceof Date && !isNaN(d.getTime()) ? d.toISOString() : nowIso();
    } catch (_) {
      return nowIso();
    }
  }

  function audit_(action, channel, ok, reason, extra) {
    const row = Object.assign(
      { ts: iso(), action, channel: String(channel || ""), ok: !!ok, reason: String(reason || "").slice(0, 300) },
      extra || {},
    );
    audit.push(row);
    if (audit.length > AUDIT_MAX) audit = audit.slice(-AUDIT_MAX);
    try {
      if (onAudit) onAudit(row);
    } catch (_) {}
    return row;
  }

  /** im-bridge 的 status()（任何异常都当「通道未就绪」处理，不把异常抛给面板）。 */
  function status() {
    try {
      const inst = getIm();
      const st = inst && typeof inst.status === "function" ? inst.status() : null;
      return st && typeof st === "object" ? st : {};
    } catch (_) {
      return {};
    }
  }

  function inst_() {
    const inst = getIm();
    if (!inst || typeof inst.setConfig !== "function") return null;
    return inst;
  }

  /* 校验通过的时间要**落盘**（im-bridge 的 noteVerified，只写配置不重启长连接）：
     只放内存的话重启就归零，面板照着它隐藏的按钮下次启动又冒出来。 */
  function noteVerified(channel, at) {
    const key = channel === "qq" ? "qq" : "wechat";
    const stamp = String(at || "").slice(0, 40);
    const inst = getIm();
    if (inst && typeof inst.noteVerified === "function") {
      try {
        inst.noteVerified(key, stamp);
      } catch (e) {
        errLog("[im-guide] 校验时间落盘失败：" + ((e && e.message) || String(e)));
      }
    }
    return stamp;
  }

  /* ══ adopt：校验 → 走既有加密通道落盘 ═════════════════════════════════ */
  function adopt(input) {
    const raw = input || {};
    const v = validateAdopt(raw);
    if (!v.ok) {
      const reason = v.errors.join("；");
      audit_("adopt", raw.channel, false, reason, { masked: mask(raw) });
      errLog("[im-guide] 拒绝采纳（未落盘）：" + reason);
      return { ok: false, errors: v.errors.slice(), message: "没有采纳：" + reason };
    }
    const val = v.value;
    const inst = inst_();
    if (!inst) {
      const msg = "通道没起来，暂时写不了配置（重启应用后再试）";
      audit_("adopt", val.channel, false, msg, { masked: mask(val) });
      return { ok: false, errors: [msg], message: msg };
    }

    const st = status();
    const patch = {};
    if (val.channel === "qq") {
      /* 这里只写凭据，**不顺手启用通道**：启用 / 连接是面板按下「一键接通」时那一步的事
         （im-guide 只做「校验 + 落盘」，它的冒烟也不出网）。 */
      patch.qq = { appId: val.appId, appSecret: val.appSecret };
      if (val.userId) {
        patch.qq.openid = val.userId;
        patch.whitelist = { qq: unionId((st.whitelist || {}).qq, val.userId) };
      }
      secrets.qq = val.appSecret;
    } else {
      /* 微信：token 只由扫码产生（im-bridge 的 qrPoll），这里只登记会话落点 */
      patch.wechat = {};
      if (val.userId) {
        patch.wechat.userId = val.userId;
        patch.whitelist = { wechat: unionId((st.whitelist || {}).wechat, val.userId) };
      }
      if (val.botId) botIds.wechat = val.botId;
    }

    try {
      inst.setConfig(patch);
    } catch (e) {
      const msg = "写配置失败：" + ((e && e.message) || String(e));
      errLog("[im-guide] " + msg);
      audit_("adopt", val.channel, false, msg, { masked: mask(val) });
      return { ok: false, errors: [msg], message: msg };
    }

    adoptedAt[val.channel] = iso();
    lastError[val.channel] = ""; /* 换了新凭据：上一次的结论作废 */
    verifiedAt[val.channel] = ""; /* 待 probe 真校验一次才算通过 */
    noteVerified(val.channel, ""); /* 落盘那份也要清，否则重启后旧结论又冒出来 */
    audit_("adopt", val.channel, true, "", { masked: mask(val) });
    log(
      "[im-guide] 采纳 " + val.channel + " 凭据 appId=" + (maskAppId(val.appId) || "-") +
        " secret=" + maskSecret() + (val.userId ? " userId=" + maskId(val.userId) : ""),
    );
    return {
      ok: true,
      channel: val.channel,
      message: val.channel === "qq" ? "已采纳 QQ 凭据（加密落盘），下一步点「校验」" : "已采纳微信绑定信息",
      state: state(),
    };
  }

  /* ══ probe：真发一次请求 ═══════════════════════════════════════════════ */
  function fail(channel, message) {
    const msg = String(message || "").slice(0, 300);
    lastError[channel] = msg;
    audit_("probe", channel, false, msg);
    return { ok: false, channel, lastError: msg, message: msg };
  }

  function tencentError(body) {
    if (!body || typeof body !== "object") return "";
    const code = body.code != null ? body.code : body.err_code;
    const msg = body.message || body.msg || body.errmsg || body.error_description || body.error || "";
    if (code == null && !msg) return "";
    return (code != null ? "code=" + code + " " : "") + String(msg).slice(0, 200);
  }

  /** QQ：只换 access_token（不连 WS、不动长连接），拿到 token 就算凭据有效。 */
  async function probeQq() {
    const st = status();
    const qq = st.qq || {};
    const appId = String(qq.appId || "").trim();
    if (!qq.hasSecret) return fail("qq", "还没有 AppSecret：先在面板里填 QQ 的 AppID / AppSecret");
    if (!appId) return fail("qq", "还没有 AppID：先在面板里填 QQ 的 AppID");
    const secret = secrets.qq;
    if (!secret) {
      return fail(
        "qq",
        "Secret 是加密落盘的、只写不回读，本进程手里没有明文：在面板里重填一次 AppSecret 就能真校验",
      );
    }
    if (!fetchImpl) return fail("qq", "当前运行时没有 fetch，发不出校验请求");

    const ctl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), PROBE_TIMEOUT_MS) : 0;
    let httpStatus = 0;
    let httpText = "";
    let body = null;
    try {
      const res = await fetchImpl(QQ_TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ appId, clientSecret: secret }),
        signal: ctl ? ctl.signal : undefined,
      });
      httpStatus = Number(res.status) || 0;
      httpText = await res.text();
      try {
        body = httpText ? JSON.parse(httpText) : null;
      } catch (_) {
        body = null;
      }
    } catch (e) {
      const aborted = e && (e.name === "AbortError" || /abort/i.test(String((e && e.message) || "")));
      return fail(
        "qq",
        aborted
          ? "5 秒内腾讯没有回应（网络不通，或代理挡了 bots.qq.com）"
          : "请求腾讯失败：" + ((e && e.message) || String(e)),
      );
    } finally {
      if (timer) clearTimeout(timer);
    }

    if (body && body.access_token) {
      /* 注意：token 本身不落任何地方 —— 不进状态、不进审计、不进日志。 */
      verifiedAt.qq = iso();
      noteVerified("qq", verifiedAt.qq);
      lastError.qq = "";
      audit_("probe", "qq", true, "");
      return { ok: true, channel: "qq", verifiedAt: verifiedAt.qq, message: "凭据有效（腾讯已发放 access_token）" };
    }
    const raw = tencentError(body) || String(httpText || "").slice(0, 200) || "HTTP " + httpStatus;
    return fail("qq", "凭据无效：" + raw);
  }

  /** 微信：iLink 的凭据来自扫码，没法在服务端「试一次」；按已绑定态 + 通道状态判活。 */
  function probeWechat() {
    const st = status();
    const wx = st.wechat || {};
    if (!wx.hasToken) return fail("wechat", "还没有扫码绑定微信（iLink token 为空）");
    verifiedAt.wechat = iso();
    noteVerified("wechat", verifiedAt.wechat);
    lastError.wechat = "";
    audit_("probe", "wechat", true, "");
    const state_ = String(wx.status || "off");
    return {
      ok: true,
      channel: "wechat",
      verifiedAt: verifiedAt.wechat,
      message: state_ === "online" ? "已绑定，长轮询在线" : "已绑定（token 在），通道当前 " + state_,
    };
  }

  function probe(channel) {
    const ch = String(channel == null ? "" : channel).trim().toLowerCase();
    if (ch === "qq") return probeQq();
    if (ch === "wechat") return Promise.resolve(probeWechat());
    const msg = "通道只能是 qq 或 wechat";
    return Promise.resolve({ ok: false, channel: ch, lastError: msg, message: msg });
  }

  /* ══ state：面板的三步态 ═══════════════════════════════════════════════ */
  function state() {
    const st = status();
    const qq = st.qq || {};
    const wx = st.wechat || {};
    const wl = st.whitelist || {};
    const qqCred = !!(String(qq.appId || "").trim() && qq.hasSecret);
    const wxCred = !!wx.hasToken;
    /* 「收到过你的消息」的可观测口径：已经有会话对象（入站时自动记下，或面板一键设为本人）。 */
    const qqHeard = !!(String(qq.openid || "").trim() || (Array.isArray(wl.qq) && wl.qq.length));
    const wxHeard = !!(String(wx.userId || "").trim() || (Array.isArray(wl.wechat) && wl.wechat.length));
    /* 优先读 status() 里那份**落盘**的值：本进程内存只在 probe 当次更可信，
       重启后内存是空的，而落盘那份才是「用户确实校验过」的证据。 */
    const qqVerified = String(qq.verifiedAt || "") || verifiedAt.qq;
    const wxVerified = String(wx.verifiedAt || "") || verifiedAt.wechat;
    const verified = qqVerified || wxVerified;

    const steps = [
      {
        id: "credentials",
        title: "凭据填齐",
        done: qqCred || wxCred,
        detail: [
          qqCred ? "QQ 已填 AppID + Secret" : "QQ 未填完",
          wxCred ? "微信已扫码绑定" : "微信未绑定",
        ].join(" · "),
      },
      {
        id: "verified",
        title: "校验通过",
        done: !!verified,
        detail: verified ? "最近一次真校验：" + verified : "还没校验过（点「校验」真发一次请求）",
      },
      {
        id: "heard",
        title: "收到过你的消息",
        done: qqHeard || wxHeard,
        detail: qqHeard || wxHeard ? "已有会话对象，可以远控" : "先在手机上给机器人发一句话",
      },
    ];

    return {
      steps,
      done: steps.every((s) => s.done),
      channels: {
        qq: {
          appIdMasked: maskAppId(qq.appId),
          appSecret: qq.hasSecret ? maskSecret() : "",
          hasSecret: !!qq.hasSecret,
          status: String(qq.status || "off"),
          bound: qqHeard,
          verifiedAt: qqVerified,
          lastError: lastError.qq || String(qq.lastError || ""),
          adoptedAt: adoptedAt.qq,
        },
        wechat: {
          botIdMasked: maskId(botIds.wechat),
          userIdMasked: maskId(wx.userId),
          hasToken: !!wx.hasToken,
          status: String(wx.status || "off"),
          bound: wxHeard,
          verifiedAt: wxVerified,
          lastError: lastError.wechat || String(wx.lastError || ""),
          adoptedAt: adoptedAt.wechat,
        },
      },
    };
  }

  return {
    adopt,
    mask,
    validateAdopt,
    probe,
    state,
    /* 审计（已脱敏，新→旧）：面板要列「谁在什么时候采纳过什么」时用 */
    audit: () => audit.slice().reverse(),
  };
}

module.exports = { createImGuide, validateAdopt, maskSecret, mask, maskAppId, maskId };
