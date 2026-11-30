#!/usr/bin/env node
/**
 * probe-wechat-ilink-limit.mjs —— 微信 iLink 单条文本真实上限探针（一次性 · 手动跑 · 会真发消息）
 *
 * 背景：im-bridge.js 的 SEND_LIMIT.wechat = 700 一直是**估算**，仓库里没有实测记录。
 * 这个脚本用应用正在用的同一套 iLink 凭据（数据目录里的 im-bridge.json + im-bridge.key，
 * AES-256-GCM 解密出 bot token）向**本人微信**依次发送带标记的 400 / 800 / 1600 / 3000
 * 字节（UTF-8）文本，把每次的 HTTP 状态与接口返回（ret / errcode / errmsg）原样记下来，
 * 供「接口侧上限」判定；**手机端是否被截断只能人工看**，脚本不猜。
 *
 * 它做什么：
 *   ① 读 im-bridge.json，解出 secrets.wechat.token 与 wechat.userId（= 本人）；
 *   ② 为每个档位生成**字节数精确**的正文：开头 / 结尾各一行唯一标记（含时间戳与档位），
 *      中间用中文填充（中文按 UTF-8 3 字节计，贴近真实播报），不足的尾部用 ASCII 补齐；
 *   ③ 逐条 POST ilink/bot/sendmessage（与 im-bridge.js 的 wxSend 完全同构：同端点、
 *      同 header、同 message_type=2 / item type=1），每条之间停 1.5s；
 *   ④ 打印并落盘一份 JSON（--out），退出码：0=全部接口返回正常 · 2=有档位接口报错 · 1=脚本/凭据错误。
 *
 * 用法：
 *   node scripts/probe-wechat-ilink-limit.mjs                 # 真发 4 条到本人微信
 *   node scripts/probe-wechat-ilink-limit.mjs --dry           # 只生成正文与字节校验，不发
 *   node scripts/probe-wechat-ilink-limit.mjs --sizes 400,800 # 指定档位
 *   node scripts/probe-wechat-ilink-limit.mjs --out docs/xxx.json
 *   node scripts/probe-wechat-ilink-limit.mjs --data-dir "C:\\...\\pipeline-console"
 *
 * 注意：会真的往手机上发消息；跑完必须让人看一眼四条是否都显示到 END 行。
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const WX_BASE = "https://ilinkai.weixin.qq.com";
const WX_APP_ID = "bot";
const WX_APP_CLIENT_VERSION = 131075;
const WX_BOT_AGENT = "mtnode-desktop";
const DEFAULT_SIZES = [400, 800, 1600, 3000];

function parseArgs(argv) {
  const out = { dry: false, sizes: DEFAULT_SIZES.slice(), out: "", dataDir: "", to: "", help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") out.help = true;
    else if (a === "--dry") out.dry = true;
    else if (a === "--sizes") out.sizes = String(argv[++i] || "").split(",").map(Number);
    else if (a.startsWith("--sizes=")) out.sizes = a.slice(8).split(",").map(Number);
    else if (a === "--out") out.out = String(argv[++i] || "");
    else if (a.startsWith("--out=")) out.out = a.slice(6);
    else if (a === "--data-dir") out.dataDir = String(argv[++i] || "");
    else if (a.startsWith("--data-dir=")) out.dataDir = a.slice(11);
    else if (a === "--to") out.to = String(argv[++i] || "");
    else if (a.startsWith("--to=")) out.to = a.slice(5);
  }
  out.sizes = out.sizes.filter((n) => Number.isInteger(n) && n >= 100 && n <= 20000);
  return out;
}

const ARGS = parseArgs(process.argv.slice(2));
const RULE = "─".repeat(72);

if (ARGS.help) {
  console.log(fs.readFileSync(new URL(import.meta.url), "utf8").split("*/")[0].replace(/^#!.*\n/, ""));
  process.exit(0);
}
if (!ARGS.sizes.length) {
  console.error("没有合法档位（--sizes 400,800,...）");
  process.exit(1);
}

function defaultDataDir() {
  if (process.env.MTNODE_DATA_DIR) return process.env.MTNODE_DATA_DIR;
  const appData = process.env.APPDATA || path.join(process.env.USERPROFILE || "", "AppData", "Roaming");
  return path.join(appData, "pipeline-console", "pipeline-console");
}

const DATA_DIR = ARGS.dataDir || defaultDataDir();
const CFG_PATH = path.join(DATA_DIR, "im-bridge.json");
const KEY_PATH = path.join(DATA_DIR, "im-bridge.key");

function loadCredentials() {
  if (!fs.existsSync(CFG_PATH)) throw new Error("找不到 " + CFG_PATH);
  if (!fs.existsSync(KEY_PATH)) throw new Error("找不到 " + KEY_PATH);
  const raw = JSON.parse(fs.readFileSync(CFG_PATH, "utf8"));
  const key = fs.readFileSync(KEY_PATH);
  if (key.length !== 32) throw new Error("im-bridge.key 不是 32 字节，无法解密");
  const blob = raw.secrets;
  if (!blob || !blob.data) throw new Error("im-bridge.json 里没有 secrets 块");
  const d = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(blob.iv, "base64"));
  d.setAuthTag(Buffer.from(blob.tag, "base64"));
  const secrets = JSON.parse(Buffer.concat([d.update(Buffer.from(blob.data, "base64")), d.final()]).toString("utf8"));
  const token = String((secrets.wechat && secrets.wechat.token) || "").trim();
  if (!token) throw new Error("没有微信 bot token（secrets.wechat.token），先在面板扫码");
  const to = String(ARGS.to || (raw.wechat && raw.wechat.userId) || "").trim();
  if (!to) throw new Error("没有微信会话对象（im-bridge.json 的 wechat.userId 为空），先给机器人发一条消息");
  return {
    token,
    to,
    base: String((raw.wechat && raw.wechat.baseUrl) || WX_BASE).trim(),
    botId: String((secrets.wechat && secrets.wechat.botId) || ""),
  };
}

function headers(token) {
  const uin = Buffer.from(String(crypto.randomBytes(4).readUInt32BE(0)), "utf8").toString("base64");
  return {
    "Content-Type": "application/json",
    AuthorizationType: "ilink_bot_token",
    "X-WECHAT-UIN": uin,
    "iLink-App-Id": WX_APP_ID,
    "iLink-App-ClientVersion": String(WX_APP_CLIENT_VERSION),
    Authorization: "Bearer " + token,
  };
}

/* 生成**字节数精确**的正文：开头 / 结尾各一行唯一标记，中间中文填充，尾部 ASCII 补齐。 */
function buildBody(limit, stamp) {
  const head = `【iLink上限探针 ${limit}B ${stamp}】START\n`;
  const tail = `\n【iLink上限探针 ${limit}B ${stamp}】END`;
  const unit = "微信 iLink 单条消息长度上限实测，中文按 UTF-8 字节计。\n";
  let body = head;
  const room = limit - Buffer.byteLength(head) - Buffer.byteLength(tail);
  if (room < 0) throw new Error(limit + "B 太小，放不下标记");
  const unitBytes = Buffer.byteLength(unit);
  body += unit.repeat(Math.floor(room / unitBytes));
  let rest = room - Buffer.byteLength(unit.repeat(Math.floor(room / unitBytes)));
  if (rest > 0) body += ".".repeat(rest);
  body += tail;
  const actual = Buffer.byteLength(body);
  if (actual !== limit) throw new Error("正文字节数不对：期望 " + limit + "，实际 " + actual);
  return body;
}

async function wxSend(cred, text) {
  const url = new URL("ilink/bot/sendmessage", cred.base.endsWith("/") ? cred.base : cred.base + "/").toString();
  const req = {
    msg: {
      from_user_id: "",
      to_user_id: cred.to,
      client_id: `mtnode-probe-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`,
      message_type: 2,
      message_state: 2,
      item_list: [{ type: 1, text_item: { text } }],
    },
    base_info: { channel_version: "1.0.0", bot_agent: WX_BOT_AGENT },
  };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20000);
  const t0 = Date.now();
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: headers(cred.token),
      body: JSON.stringify(req),
      signal: ctl.signal,
    });
    const textRes = await res.text();
    let json = null;
    try {
      json = textRes ? JSON.parse(textRes) : null;
    } catch (_) {}
    return { httpStatus: res.status, ms: Date.now() - t0, json, raw: json ? "" : textRes.slice(0, 500) };
  } finally {
    clearTimeout(timer);
  }
}

function verdictOf(r) {
  if (!r || r.error) return { ok: false, reason: "请求失败：" + (r.error || "") };
  const j = r.json || {};
  if (r.httpStatus < 200 || r.httpStatus >= 300) return { ok: false, reason: "HTTP " + r.httpStatus };
  const code = j.ret !== undefined ? j.ret : j.errcode;
  if (code !== undefined && code !== 0) return { ok: false, reason: "ret/errcode=" + code + " " + (j.errmsg || "") };
  return { ok: true, reason: "接口接受" };
}

async function main() {
  const cred = loadCredentials();
  const d = new Date();
  const p2 = (n) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
  const rows = [];

  console.log(RULE);
  console.log("[凭据] " + CFG_PATH);
  console.log("[对象] " + cred.to + "   bot=" + (cred.botId ? cred.botId.slice(0, 10) + "…" : "(未记录)"));
  console.log("[档位] " + ARGS.sizes.join(" / ") + " 字节（UTF-8）" + (ARGS.dry ? "   [DRY：不发送]" : ""));
  console.log(RULE);

  for (const limit of ARGS.sizes) {
    const text = buildBody(limit, stamp);
    const bytes = Buffer.byteLength(text);
    const chars = text.length;
    const row = {
      limit,
      bytes,
      chars,
      head: text.split("\n")[0],
      tail: text.slice(-60),
      at: new Date().toISOString(),
    };
    if (ARGS.dry) {
      console.log(`[生成] ${limit}B  实际 ${bytes}B / ${chars} 字  head=${row.head}`);
      rows.push(row);
      continue;
    }
    let res;
    try {
      res = await wxSend(cred, text);
    } catch (e) {
      res = { error: String((e && e.message) || e) };
    }
    const v = verdictOf(res);
    row.httpStatus = res.httpStatus;
    row.ms = res.ms;
    row.ret = res.json ? res.json.ret : undefined;
    row.errcode = res.json ? res.json.errcode : undefined;
    row.errmsg = res.json ? res.json.errmsg : res.raw || res.error || "";
    row.msgid = res.json && (res.json.msgid || res.json.msg_id || res.json.client_id);
    row.ok = v.ok;
    row.reason = v.reason;
    rows.push(row);
    console.log(
      `[发送] ${String(limit).padStart(4)}B  实际 ${bytes}B / ${chars} 字  HTTP ${res.httpStatus || "-"}  ` +
        `${res.ms || "-"}ms  ${v.ok ? "OK" : "FAIL"}  ${v.reason}` +
        (row.errmsg && !v.ok ? "  raw=" + String(row.errmsg).slice(0, 200) : ""),
    );
    await new Promise((r) => setTimeout(r, 1500));
  }

  const out = {
    at: new Date().toISOString(),
    dataDir: DATA_DIR,
    to: cred.to,
    dry: ARGS.dry,
    rows,
  };
  if (ARGS.out) {
    const p = path.resolve(ARGS.out);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(out, null, 2));
    console.log("[落盘] " + p);
  }
  console.log(RULE);
  if (ARGS.dry) {
    console.log("DRY 结束：正文已按字节精确生成，未发任何消息。");
    process.exitCode = 0;
    return;
  }
  const bad = rows.filter((r) => !r.ok);
  console.log(bad.length ? `有 ${bad.length} 个档位接口报错（见上）。` : "四个档位接口全部接受。");
  console.log("下一步（人工）：打开手机微信，逐条确认是否都显示到最后一行 END；脚本不对手机端显示下结论。");
  process.exitCode = bad.length ? 2 : 0;
}

main().catch((e) => {
  console.error("探针失败：" + String((e && e.stack) || e));
  process.exitCode = 1;
});
