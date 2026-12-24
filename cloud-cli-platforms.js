"use strict";

/**
 * cloud-cli-platforms.js
 * ─────────────────────────────────────────────────────────────────────────────
 * 官方云平台 CLI 统一适配层（零外部依赖，纯 Node 内置模块）。
 * 将阿里云百炼 / 火山方舟 / MiniMax / 腾讯云从手填 API Key 升级为官方 CLI
 * 浏览器 OAuth / SSO 登录，并支持实时余额、免费额度、套餐配额查询与全模态生成。
 *
 * 覆盖官方 CLI：
 *   1. bailian (`bailian-cli` -> `bl`)     : tts_bailian / video_bailian_mcp
 *   2. ark     (`@volcengine/ark-cli` -> `arkcli`, 可借用 `ve login`): tts_volc / video_jimeng_mcp(ark_cli)
 *   3. mmx     (`mmx-cli` -> `mmx`)         : tts_minimax_mcp / tts_minimax / video_minimax_mcp
 *   4. tccli   (`tccli` via pip)            : tts_tencent
 *
 * 安全硬约束：
 *   - 托管 CLI 一律安装到 `<dataDir>/cli-tools/<toolId>`（绝不写入应用安装目录）
 *   - 隔离配置一律放到 `<dataDir>/cli-config/<toolId>`
 *   - 状态回传一律脱敏，绝不向渲染层或 config.json 写入明文 token / secret
 */

const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const https = require("https");
const http = require("http");
const { spawn } = require("child_process");

const CLI_TTS_PROVIDER_TYPES = new Set([
  "tts_bailian",
  "tts_volc",
  "tts_minimax_mcp",
  "tts_minimax",
  "tts_tencent",
  "video_bailian_mcp",
  "video_minimax_mcp",
  "video_jimeng_mcp",
]);

function isCliTtsProviderType(t) {
  return CLI_TTS_PROVIDER_TYPES.has(String(t || "").trim().toLowerCase());
}

const BAILIAN_PS1_URL = "https://bailian.aliyun.com/cli/install.ps1";
const BAILIAN_SH_URL = "https://bailian.aliyun.com/cli/install.sh";

const MMX_CLIENT_ID = "659cf4c1-615c-45f6-a5f6-4bf15eb476e5";
const MMX_SCOPES = ["openid", "profile", "coding_plan"];
const MMX_OAUTH_HOSTS = {
  global: "https://account.minimax.io",
  cn: "https://account.minimaxi.com",
};

const BAILIAN_DEFAULT_VIDEO_MODELS = [
  { id: "happywan", name: "HappyWan（百炼 CLI 默认）", kind: "video", video: true },
  { id: "happywan-prime", name: "HappyWan Prime（高速版）", kind: "video", video: true },
  { id: "wan3.0-video", name: "Wan 3.0 Video", kind: "video", video: true },
  { id: "qwen-image-3.0", name: "Qwen-Image 3.0", kind: "image", image: true },
];

const MMX_DEFAULT_VIDEO_MODELS = [
  { id: "MiniMax-H3", name: "MiniMax-H3（Video V2 全能参考）", kind: "video", video: true },
  { id: "MiniMax-Hailuo-2.3", name: "MiniMax Hailuo-2.3", kind: "video", video: true },
  { id: "MiniMax-H3-Image", name: "MiniMax-H3-Image", kind: "image", image: true },
];

const BAILIAN_DEFAULT_TTS_MODELS = [
  "qwen-audio-3.1-tts-flash",
  "qwen-audio-3.1-tts-plus",
  "qwen-audio-3.1-tts-next",
  "qwen-audio-3.0-tts-plus",
  "qwen-audio-3.0-tts-flash",
  "qwen3-tts-flash",
  "cosyvoice-v3.5-plus",
  "cosyvoice-v3.5-flash",
  "cosyvoice-v3-plus",
  "cosyvoice-v3-flash",
  "cosyvoice-v2",
];

const ARK_DEFAULT_TTS_MODELS = [
  "doubao-seed-tts-2.0",
  "seed-tts-2.0",
  "doubao-seed-audio-1-5-261128",
];

const SEED_AUDIO_TARGET_LANGUAGES = [
  "zh", "en", "ja", "ko", "de", "fr", "pt-BR", "th", "id", "vi",
  "ms", "fil", "it", "ru", "nl", "pl", "tr", "sv", "es-ES", "es-MX",
  "ar", "pt-PT", "fi", "da", "no", "cs", "hu", "el", "ro", "hi",
];

const MMX_DEFAULT_TTS_MODELS = [
  "speech-2.8-hd",
  "speech-2.8-turbo",
  "speech-2.6-hd",
  "speech-2.6-turbo",
  "speech-02-hd",
];

const TCCLI_DEFAULT_TTS_MODELS = [
  "tencent-tts-llm",
  "tencent-tts-standard",
];

function splitListInput(raw) {
  if (Array.isArray(raw)) {
    return raw.map((x) => String(x || "").trim()).filter(Boolean);
  }
  const s = String(raw || "").trim();
  if (!s) return [];
  return s.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
}

function arkInputRef(prefix, raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (/^(https?:|tos:|file:|speaker:)/i.test(s)) return `${prefix}${s}`;
  return `${prefix}@${pickLocalMediaPath(s)}`;
}

/* ── 基础工具函数 ───────────────────────────────────────────────────────────── */

function getBaseDataDir(dataDir) {
  return typeof dataDir === "function" ? String(dataDir() || "") : String(dataDir || "");
}

function resolveCliToolsDir(dataDir) {
  const d = getBaseDataDir(dataDir);
  return d ? path.join(d, "cli-tools") : "";
}

function resolveCliConfigDir(dataDir, name) {
  const d = getBaseDataDir(dataDir);
  return d ? path.join(d, "cli-config", String(name || "default")) : "";
}

function maskHint(val) {
  const s = String(val || "").trim();
  if (!s) return "";
  if (s.length <= 4) return "****";
  if (s.length < 8) return s.slice(0, 2) + "****";
  return s.slice(0, 4) + "****" + s.slice(-4);
}

function parseCliJson(stdout) {
  const txt = String(stdout || "").trim();
  if (!txt) return null;
  try {
    return JSON.parse(txt);
  } catch {}
  // Collect all balanced top-level JSON objects/arrays (handles leading {"warning":...} line + pretty-printed JSON)
  const parsedBlocks = [];
  let i = 0;
  while (i < txt.length) {
    const ch = txt[i];
    if (ch !== "{" && ch !== "[") {
      i++;
      continue;
    }
    const open = ch;
    const close = open === "{" ? "}" : "]";
    let depth = 0;
    let inStr = false;
    let esc = false;
    let end = -1;
    for (let j = i; j < txt.length; j++) {
      const c = txt[j];
      if (inStr) {
        if (esc) { esc = false; continue; }
        if (c === "\\") { esc = true; continue; }
        if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') { inStr = true; continue; }
      if (c === open) depth++;
      else if (c === close) {
        depth--;
        if (depth === 0) { end = j; break; }
      }
    }
    if (end > i) {
      const slice = txt.slice(i, end + 1);
      try {
        parsedBlocks.push(JSON.parse(slice));
        i = end + 1;
        continue;
      } catch {}
    }
    i++;
  }
  if (parsedBlocks.length) {
    const nonWarn = parsedBlocks.filter((b) => !(b && typeof b === "object" && !Array.isArray(b) && b.warning && Object.keys(b).length === 1));
    if (nonWarn.length) return nonWarn[nonWarn.length - 1];
    return parsedBlocks[parsedBlocks.length - 1];
  }
  // Fallback: last JSON line
  const lines = txt.split(/\r?\n/).reverse();
  for (const line of lines) {
    const t = line.trim();
    if (!t || (t[0] !== "{" && t[0] !== "[")) continue;
    try {
      return JSON.parse(t);
    } catch {}
  }
  return null;
}

function listPythonUserScriptDirs() {
  const dirs = [];
  const home = os.homedir() || process.env.USERPROFILE || process.env.HOME || "";
  if (process.platform === "win32") {
    const appData = process.env.APPDATA || (home ? path.join(home, "AppData", "Roaming") : "");
    const localAppData = process.env.LOCALAPPDATA || (home ? path.join(home, "AppData", "Local") : "");
    for (const root of [appData, localAppData]) {
      if (!root) continue;
      const pyDir = path.join(root, "Python");
      if (fs.existsSync(pyDir)) {
        try {
          for (const sub of fs.readdirSync(pyDir)) {
            dirs.push(path.join(pyDir, sub, "Scripts"));
          }
        } catch {}
      }
      const progPy = path.join(root, "Programs", "Python");
      if (fs.existsSync(progPy)) {
        try {
          for (const sub of fs.readdirSync(progPy)) {
            dirs.push(path.join(progPy, sub, "Scripts"));
          }
        } catch {}
      }
    }
    if (localAppData) {
      const pkgs = path.join(localAppData, "Packages");
      if (fs.existsSync(pkgs)) {
        try {
          for (const sub of fs.readdirSync(pkgs)) {
            if (!/PythonSoftwareFoundation\.Python/i.test(sub)) continue;
            const lc = path.join(pkgs, sub, "LocalCache", "local-packages");
            if (fs.existsSync(lc)) {
              for (const pv of fs.readdirSync(lc)) {
                dirs.push(path.join(lc, pv, "Scripts"));
              }
            }
          }
        } catch {}
      }
    }
  } else if (home) {
    dirs.push(path.join(home, ".local", "bin"));
  }
  return dirs;
}

function findCliBinary(toolId, binNames, dataDir) {
  const names = Array.isArray(binNames) ? binNames : [String(binNames || toolId)];
  const exts = process.platform === "win32" ? [".cmd", ".exe", ".bat", ""] : [""];
  const dirs = [];
  const toolsDir = resolveCliToolsDir(dataDir);
  if (toolsDir) {
    dirs.push(path.join(toolsDir, toolId, "node_modules", ".bin"));
    dirs.push(path.join(toolsDir, toolId, "bin"));
  }
  const baseData = getBaseDataDir(dataDir);
  if (baseData) dirs.push(path.join(baseData, "cli-bin"));
  const home = os.homedir() || process.env.USERPROFILE || process.env.HOME || "";
  if (process.env.APPDATA) dirs.push(path.join(process.env.APPDATA, "npm"));
  if (process.env.LOCALAPPDATA) {
    dirs.push(
      path.join(process.env.LOCALAPPDATA, "bailian", "bin"),
      path.join(process.env.LOCALAPPDATA, "arkcli", "bin"),
      path.join(process.env.LOCALAPPDATA, "mmx", "bin"),
    );
  }
  if (home) {
    dirs.push(
      path.join(home, ".bailian", "bin"),
      path.join(home, ".arkcli", "bin"),
      path.join(home, ".local", "bin"),
      path.join(home, "bin"),
    );
  }
  dirs.push(...listPythonUserScriptDirs());
  if (process.env.PATH) dirs.push(...process.env.PATH.split(path.delimiter));

  for (const d of dirs) {
    if (!d) continue;
    for (const n of names) {
      for (const ext of exts) {
        const cand = path.join(d, n + ext);
        try {
          if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand;
        } catch {}
      }
    }
  }
  return "";
}

function findNpmCliJs() {
  if (process.platform === "win32") {
    const dirs = [];
    if (process.env.PATH) dirs.push(...process.env.PATH.split(path.delimiter));
    if (process.env.ProgramFiles) dirs.push(path.join(process.env.ProgramFiles, "nodejs"));
    if (process.env.NVM_SYMLINK) dirs.push(process.env.NVM_SYMLINK);
    for (const d of dirs) {
      if (!d) continue;
      const cand = path.join(d, "node_modules", "npm", "bin", "npm-cli.js");
      try { if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand; } catch {}
    }
  }
  return "";
}

function findSystemNodeExe() {
  if (process.platform === "win32") {
    const dirs = [];
    if (process.env.PATH) dirs.push(...process.env.PATH.split(path.delimiter));
    if (process.env.ProgramFiles) dirs.push(path.join(process.env.ProgramFiles, "nodejs"));
    if (process.env.NVM_SYMLINK) dirs.push(process.env.NVM_SYMLINK);
    for (const d of dirs) {
      if (!d) continue;
      const cand = path.join(d, "node.exe");
      try { if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand; } catch {}
    }
  }
  return "";
}

function runCli(bin, args, opts) {
  const o = opts || {};
  const cliLabel = o.cliLabel || path.basename(String(bin || "cli"));
  const hasStdin = o.stdin !== undefined && o.stdin !== null;
  return new Promise((resolve, reject) => {
    const binStr = String(bin || "");
    const isJsEntry = /\.(mjs|cjs|js)$/i.test(binStr);
    let cmd = binStr;
    let spawnArgs = Array.isArray(args) ? args : [];
    const env = Object.assign({}, process.env, o.env || {});
    if (isJsEntry) {
      const sysNode = o.preferSystemNode !== false && process.versions && process.versions.electron
        ? findSystemNodeExe()
        : "";
      if (sysNode) {
        cmd = sysNode;
      } else {
        cmd = process.execPath;
        if (process.versions && process.versions.electron) env.ELECTRON_RUN_AS_NODE = "1";
      }
      spawnArgs = [binStr, ...spawnArgs];
    }
    const useShell = !isJsEntry && process.platform === "win32" && /\.(cmd|bat)$/i.test(binStr);
    let child;
    try {
      child = spawn(cmd, spawnArgs, {
        shell: useShell,
        windowsHide: true,
        stdio: [hasStdin ? "pipe" : "ignore", "pipe", "pipe"],
        env,
        cwd: o.cwd || undefined,
      });
    } catch (err) {
      return reject(err);
    }
    if (hasStdin && child.stdin) {
      child.stdin.on("error", () => {});
      try {
        child.stdin.write(String(o.stdin));
        child.stdin.end();
      } catch {}
    }
    const outChunks = [];
    const errChunks = [];
    let done = false;
    let timer = null;
    const finish = (fn, val) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      if (o.signal && typeof o.signal.removeEventListener === "function") {
        o.signal.removeEventListener("abort", onAbort);
      }
      fn(val);
    };
    const killChild = () => {
      try {
        if (process.platform === "win32" && child && child.pid) {
          spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
            windowsHide: true,
            stdio: "ignore",
          });
        }
      } catch {}
      try { child.kill(); } catch {}
    };
    const onAbort = () => {
      killChild();
      finish(reject, (o.signal && o.signal.reason) || new Error(`${cliLabel} 操作已取消`));
    };
    if (o.signal) {
      if (o.signal.aborted) return onAbort();
      o.signal.addEventListener("abort", onAbort, { once: true });
    }
    const timeoutMs = Number(o.timeoutMs) > 0 ? Number(o.timeoutMs) : 120000;
    timer = setTimeout(() => {
      killChild();
      finish(reject, new Error(`${cliLabel} 执行超时（${Math.round(timeoutMs / 1000)}s）`));
    }, timeoutMs);

    child.stdout.on("data", (c) => {
      outChunks.push(c);
      if (typeof o.onStdout === "function") o.onStdout(c.toString("utf8"));
      if (typeof o.onChunk === "function") o.onChunk(c.toString("utf8"), "stdout");
    });
    child.stderr.on("data", (c) => {
      errChunks.push(c);
      if (typeof o.onStderr === "function") o.onStderr(c.toString("utf8"));
      if (typeof o.onChunk === "function") o.onChunk(c.toString("utf8"), "stderr");
    });
    child.on("error", (err) => finish(reject, err));
    child.on("close", (code) => {
      finish(resolve, {
        code: code == null ? -1 : code,
        stdout: Buffer.concat(outChunks).toString("utf8"),
        stderr: Buffer.concat(errChunks).toString("utf8"),
      });
    });
  });
}

function fetchJsonHttp(urlStr, opts, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    let parsed;
    try { parsed = new URL(urlStr); } catch { return reject(new Error("无效 URL：" + urlStr)); }
    const mod = parsed.protocol === "http:" ? http : https;
    const req = mod.request({
      method: (opts && opts.method) || "GET",
      hostname: parsed.hostname,
      port: parsed.port || (parsed.protocol === "http:" ? 80 : 443),
      path: parsed.pathname + parsed.search,
      headers: Object.assign({}, (opts && opts.headers) || {}),
      timeout: timeoutMs,
    }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let j = null;
        try { j = text ? JSON.parse(text) : null; } catch {}
        resolve({ status: res.statusCode || 0, text, j, headers: res.headers || {} });
      });
      res.on("error", reject);
    });
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("请求超时")));
    if (opts && opts.body != null) req.write(opts.body);
    req.end();
  });
}

async function installNpmCli(toolId, pkgSpec, binNames, dataDir, opts) {
  const toolsDir = resolveCliToolsDir(dataDir);
  if (!toolsDir) throw new Error("缺少应用数据目录，无法安装官方 CLI：" + pkgSpec);
  const targetDir = path.join(toolsDir, toolId);
  fs.mkdirSync(targetDir, { recursive: true });
  const npmCliJs = process.platform === "win32" ? findNpmCliJs() : "";
  const npmBin = npmCliJs || (process.platform === "win32" ? "npm.cmd" : "npm");
  const r = await runCli(
    npmBin,
    ["install", "--prefix", targetDir, "--include=optional", "--install-strategy=nested", "--no-audit", "--no-fund", "--loglevel=error", pkgSpec],
    {
      timeoutMs: (opts && opts.timeoutMs) || 300000,
      cliLabel: `${toolId} npm 安装器`,
    },
  );
  if (r.code !== 0) {
    throw new Error(`安装 ${pkgSpec} 失败：` + String(r.stderr || r.stdout || `exit ${r.code}`).slice(0, 320));
  }
  const finder = opts && typeof opts.findBin === "function"
    ? opts.findBin
    : () => findCliBinary(toolId, binNames, dataDir);
  const bin = finder();
  if (!bin) {
    throw new Error(`已执行安装 ${pkgSpec}，但未检测到可执行文件（${binNames.join("/")}）`);
  }
  return bin;
}

async function installPipCli(pkgName, binNames, dataDir) {
  const candidates = process.platform === "win32"
    ? [["python", ["-m", "pip", "install", "--user", "--upgrade", pkgName]], ["py", ["-3", "-m", "pip", "install", "--user", "--upgrade", pkgName]]]
    : [["python3", ["-m", "pip", "install", "--user", "--upgrade", pkgName]], ["python", ["-m", "pip", "install", "--user", "--upgrade", pkgName]]];
  let lastErr = "";
  for (const [py, args] of candidates) {
    try {
      const r = await runCli(py, args, { timeoutMs: 300000, cliLabel: "pip 安装器" });
      if (r.code === 0) {
        const bin = findCliBinary(pkgName, binNames, dataDir);
        if (bin) return bin;
      }
      lastErr = String(r.stderr || r.stdout || `exit ${r.code}`).slice(0, 260);
    } catch (e) {
      lastErr = String((e && e.message) || e);
    }
  }
  throw new Error(`安装 ${pkgName} 失败（请确认本机已安装 Python 3 & pip）：${lastErr}`);
}

function sanitizeFileBase(name) {
  const s = String(name || "out")
    .replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return (s || "out").slice(0, 64);
}

function ensureDestDir(deps, wfId) {
  const dir = deps && typeof deps.assetsDirForWf === "function"
    ? deps.assetsDirForWf(wfId || "default")
    : path.join(os.tmpdir(), "mtnode-cli-out");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function firstUrlOpen(onUrl, chunk) {
  if (!onUrl || !chunk) return;
  const matches = String(chunk).match(/https?:\/\/[^\s"'<>)\]]+/ig) || [];
  for (const raw of matches) {
    try {
      const u = new URL(raw);
      if (/^(127\.0\.0\.1|localhost|0\.0\.0\.0|\[::1\])$/i.test(u.hostname)) continue;
      onUrl(raw);
      return;
    } catch {}
  }
}

function pickLocalMediaPath(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return s;
  if (/^file:\/\//i.test(s)) {
    try { return decodeURIComponent(new URL(s).pathname.replace(/^\/([a-zA-Z]:)/, "$1")); } catch {}
  }
  return s;
}

function findNewestFile(dir, sinceMs, exts) {
  if (!dir || !fs.existsSync(dir)) return "";
  const allowed = new Set((exts || []).map((e) => e.toLowerCase()));
  let best = "";
  let bestTime = 0;
  try {
    for (const f of fs.readdirSync(dir)) {
      const full = path.join(dir, f);
      const st = fs.statSync(full);
      if (!st.isFile()) continue;
      if (allowed.size && !allowed.has(path.extname(f).toLowerCase())) continue;
      if (st.mtimeMs >= sinceMs - 1000 && st.mtimeMs >= bestTime) {
        best = full;
        bestTime = st.mtimeMs;
      }
    }
  } catch {}
  return best;
}

/* ── 纯函数：四大官方 CLI 余额 / 额度 / 账单解析（导出供单测真跑） ─────────── */

function semitoneToPitchRatio(semitones) {
  const p = Number(semitones);
  if (!Number.isFinite(p) || p === 0) return 1;
  const clamped = Math.max(-12, Math.min(12, p));
  const ratio = Math.max(0.5, Math.min(2.0, Math.pow(2, clamped / 12)));
  return Number(ratio.toFixed(2));
}

function extractBailianCredits(freeTierJson, usageJson, billingJson, opts) {
  const o = opts && typeof opts === "object" ? opts : null;
  const kindHint = o && o.kindHint ? String(o.kindHint).trim().toLowerCase() : "";
  const allowedSet = o && Array.isArray(o.allowedModels) && o.allowedModels.length > 0
    ? new Set(o.allowedModels.map((m) => String(typeof m === "string" ? m : (m && m.id) || "").trim().toLowerCase()).filter(Boolean))
    : null;
  const packs = [];
  let totalRemaining = 0;
  let hasFree = false;
  const items = freeTierJson && Array.isArray(freeTierJson.items)
    ? freeTierJson.items
    : freeTierJson && Array.isArray(freeTierJson.data && freeTierJson.data.items)
      ? freeTierJson.data.items
      : [];
  for (const it of items) {
    if (!it || typeof it !== "object") continue;
    if (o) {
      const itType = String(it.type || "").trim().toLowerCase();
      if ((kindHint === "tts" || kindHint === "video") && (itType === "text" || itType === "embedding")) {
        continue;
      }
      if (allowedSet) {
        const itModel = String(it.model || it.modelName || it.name || "").trim().toLowerCase();
        if (!itModel || !allowedSet.has(itModel)) continue;
      }
    }
    const rem = Number(it.remaining ?? it.remainingQuota ?? it.freeQuotaRemaining ?? it.available ?? 0);
    const total = Number(it.total ?? it.totalQuota ?? it.freeQuotaTotal ?? 0);
    if (Number.isFinite(rem) && rem > 0) {
      totalRemaining += rem;
      hasFree = true;
    }
    const name = String(it.model || it.modelName || it.name || "免费额度");
    packs.push({
      name,
      remaining: Number.isFinite(rem) ? rem : 0,
      total: Number.isFinite(total) ? total : undefined,
      expireAt: it.expiresAt || it.expireTime || it.endTime || "",
    });
    if (packs.length >= 8) break;
  }
  const usageTotal =
    usageJson && (usageJson.totalTokens ?? usageJson.total_tokens ?? (usageJson.summary && usageJson.summary.totalTokens));
  const billAmt =
    billingJson && (billingJson.payableAmount ?? billingJson.totalAmount ?? billingJson.amount ?? (billingJson.summary && billingJson.summary.payableAmount));
  const hasBill = billAmt !== undefined && billAmt !== null && billAmt !== "";
  const hasUsage = usageTotal !== undefined && usageTotal !== null && usageTotal !== "";
  if (!hasFree && !packs.length && !hasBill && !hasUsage) {
    return null;
  }
  const out = {
    unit: "额度",
    raw: {},
  };
  if (hasFree) out.free = totalRemaining;
  if (packs.length) out.resourcePacks = packs;
  if (hasBill) {
    out.promo = `近7天 ¥${Number(billAmt).toFixed(2)}`;
    out.raw.billingAmount7d = billAmt;
  }
  if (hasUsage) {
    out.raw.tokens7d = usageTotal;
  }
  return out;
}

function extractArkCredits(planJson, freeQuotaJson) {
  const packs = [];
  let freeRemaining = 0;
  let hasFree = false;
  let promo = "";
  const fqItems = freeQuotaJson && Array.isArray(freeQuotaJson.items) ? freeQuotaJson.items : [];
  for (const it of fqItems.slice(0, 6)) {
    if (!it || typeof it !== "object") continue;
    const rem = Number(it.free_usage && it.free_usage.remaining);
    if (Number.isFinite(rem) && rem > 0) {
      freeRemaining += rem;
      hasFree = true;
    }
    packs.push({
      name: String(it.display_name || it.model || "免费额度"),
      remaining: Number.isFinite(rem) ? rem : 0,
    });
  }
  const planItems = planJson && Array.isArray(planJson.items) ? planJson.items : [];
  for (const p of planItems) {
    if (!p || typeof p !== "object" || p.error === "not subscribed" || p.subscribed === false) continue;
    const periods = Array.isArray(p.periods) ? p.periods : [];
    const prodLabel = String(p.product || "Plan") + (p.tier ? `/${p.tier}` : "");
    for (const per of periods) {
      if (!per || typeof per !== "object") continue;
      const used = Number(per.used);
      const total = Number(per.total);
      const pct = per.percent != null ? `${per.percent}%` : "";
      if (Number.isFinite(used) && Number.isFinite(total)) {
        packs.push({
          name: `${prodLabel} · ${per.label || "周期"}`,
          remaining: Math.max(0, total - used),
          total,
          expireAt: per.reset_at || "",
        });
      } else if (pct) {
        if (!promo) promo = `${per.label || "周期"}已用 ${pct}`;
        packs.push({
          name: `${prodLabel} · ${per.label || "周期"}`,
          remaining: pct,
          expireAt: per.reset_at || "",
        });
      }
    }
  }
  const out = { unit: "额度" };
  if (hasFree) out.free = freeRemaining;
  if (promo) out.promo = promo;
  if (packs.length) out.resourcePacks = packs.slice(0, 8);
  return out;
}

function extractMmxCredits(quotaJson) {
  if (!quotaJson || typeof quotaJson !== "object") return { unit: "额度" };
  const packs = [];
  let mainBalance;
  const models = Array.isArray(quotaJson.model_remains) ? quotaJson.model_remains : [];
  for (const m of models.slice(0, 8)) {
    if (!m || typeof m !== "object") continue;
    const used = Number(m.current_interval_usage_count);
    const total = Number(m.current_interval_total_count);
    const remPct = m.current_interval_remaining_percent;
    const rem = Number.isFinite(total) && Number.isFinite(used) ? Math.max(0, total - used) : (remPct != null ? `${remPct}%` : undefined);
    if (mainBalance === undefined && typeof rem === "number") mainBalance = rem;
    packs.push({
      name: String(m.model_name || m.name || "Token Plan"),
      remaining: rem !== undefined ? rem : "-",
      total: Number.isFinite(total) ? total : undefined,
      expireAt: m.end_time ? new Date(Number(m.end_time)).toLocaleString() : "",
    });
  }
  // AccountBalanceResponse (for pay-as-you-go balance)
  const bal = quotaJson.available_balance ?? quotaJson.balance ?? quotaJson.cash_balance ?? (quotaJson.data && (quotaJson.data.available_balance ?? quotaJson.data.balance));
  if (bal !== undefined && bal !== null && bal !== "") {
    return {
      unit: quotaJson.currency === "USD" ? "USD" : "元",
      balance: Number.isFinite(Number(bal)) ? Number(bal) : bal,
      resourcePacks: packs.length ? packs : undefined,
    };
  }
  const out = { unit: "额度" };
  if (mainBalance !== undefined) out.balance = mainBalance;
  if (packs.length) out.resourcePacks = packs;
  return out;
}

function extractTccliCredits(balJson) {
  const root = (balJson && balJson.Response) || balJson || {};
  const rawBal = root.Balance ?? root.AvailableBalance ?? root.CashAccountBalance;
  const rawCash = root.CashAccountBalance;
  const rawPresent = root.PresentAccountBalance;
  const toYuan = (v) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return undefined;
    return Number((n / 100).toFixed(2));
  };
  const balance = toYuan(rawBal);
  const cash = toYuan(rawCash);
  const present = toYuan(rawPresent);
  const out = { unit: "元" };
  if (balance !== undefined) out.balance = balance;
  if (present !== undefined && present > 0) out.free = present;
  if (cash !== undefined && cash !== balance) {
    out.raw = { cashYuan: cash };
  }
  if (root.Uin != null) out.raw = Object.assign(out.raw || {}, { uin: String(root.Uin) });
  return out;
}

/* ── 1. 阿里云百炼官方 CLI 适配器（bailian-cli / bl） ──────────────────────── */

function createBailianAdapter({ dataDir, openExternal }) {
  const pending = new Map();
  const statusCache = new Map();
  const workspaceCache = new Map();
  const findBin = () => {
    const toolsDir = resolveCliToolsDir(dataDir);
    if (toolsDir) {
      const entry = path.join(toolsDir, "bailian", "node_modules", "bailian-cli", "dist", "bailian.mjs");
      try { if (fs.existsSync(entry) && fs.statSync(entry).isFile()) return entry; } catch {}
    }
    return findCliBinary("bailian", ["bl", "bailian"], dataDir);
  };
  const siteOf = (p) => (String((p && (p.videoChannel || p.ttsSite || p.baseUrl)) || "").toLowerCase().includes("global") || String((p && p.baseUrl) || "").toLowerCase().includes("alibabacloud") ? "international" : "domestic");

  async function installCli() {
    const existing = findBin();
    if (existing) return { ok: true, installed: true, alreadyInstalled: true, bin: existing };
    try {
      const bin = await installNpmCli("bailian", "bailian-cli@latest", ["bl", "bailian"], dataDir, { findBin });
      return { ok: true, installed: true, bin };
    } catch (npmErr) {
      if (process.platform !== "win32") throw npmErr;
      const baseData = getBaseDataDir(dataDir);
      const scriptDir = path.join(baseData, "cli-bin");
      fs.mkdirSync(scriptDir, { recursive: true });
      const fetched = await fetchJsonHttp(BAILIAN_PS1_URL, { method: "GET" }, 30000);
      if (fetched.status < 200 || fetched.status >= 300 || !fetched.text) throw npmErr;
      const tmp = path.join(scriptDir, "install-bailian.ps1");
      fs.writeFileSync(tmp, fetched.text, "utf8");
      try {
        const r = await runCli("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", tmp], { timeoutMs: 240000, cliLabel: "百炼 CLI 安装器" });
        if (r.code !== 0) throw npmErr;
      } finally {
        try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
      }
      const bin = findBin();
      if (!bin) throw npmErr;
      return { ok: true, installed: true, bin };
    }
  }

  async function getStatus(provider, kindHint) {
    const bin = findBin();
    const isVideo = kindHint === "video";
    const ttsMeta = BAILIAN_DEFAULT_TTS_MODELS.map((id) => ({ id, name: id, kind: "tts", tts: true }));
    const meta = isVideo ? BAILIAN_DEFAULT_VIDEO_MODELS.concat(ttsMeta) : ttsMeta;
    const models = meta.map((m) => m.id);
    if (!bin) {
      return {
        ok: true,
        authMode: "cli",
        cliInstalled: false,
        canAutoInstall: true,
        loggedIn: false,
        channel: siteOf(provider),
        endpoint: "bailian-cli (bl)",
        models,
        meta,
        hint: "点击「自动安装并登录」一键安装官方百炼 CLI 并浏览器 OAuth 授权（无需 API Key）",
        updatedAt: Date.now(),
      };
    }
    const pid = String((provider && (provider.id || provider.providerId)) || "default") + "::" + (isVideo ? "v" : "t");
    const cached = statusCache.get(pid);
    if (cached && !(provider && provider.refresh) && Date.now() - cached.at < 30000) return cached.st;

    const r = await runCli(bin, ["auth", "status", "--output", "json"], { timeoutMs: 20000, cliLabel: "bl" });
    const j = parseCliJson(r.stdout) || {};
    const loggedIn = typeof j.authenticated === "boolean"
      ? j.authenticated
      : !!(j.oauth || (j.credentials && j.credentials.oauth) || j.console || (j.credentials && j.credentials.console) || j.apiKey || j.api_key);
    let credits = null;
    if (loggedIn) {
      const targetModelsSet = new Set();
      for (const m of models) {
        const clean = String(m || "").trim();
        if (clean) targetModelsSet.add(clean);
      }
      if (provider && Array.isArray(provider.models)) {
        for (const m of provider.models) {
          const clean = String(typeof m === "string" ? m : (m && m.id) || "").trim();
          if (clean) targetModelsSet.add(clean);
        }
      }
      const targetModels = Array.from(targetModelsSet);
      const ftPromise = targetModels.length > 0
        ? runCli(bin, ["benefit", "free-tier", "--quota-status", "available", "--model", targetModels.join(","), "--output", "json"], { timeoutMs: 25000, cliLabel: "bl" })
        : Promise.resolve({ code: 0, stdout: '{"items":[]}' });
      const [ftRes, usRes, blRes] = await Promise.allSettled([
        ftPromise,
        runCli(bin, ["usage", "overview", "--days", "7", "--output", "json"], { timeoutMs: 25000, cliLabel: "bl" }),
        runCli(bin, ["billing", "overview", "--days", "7", "--output", "json"], { timeoutMs: 25000, cliLabel: "bl" }),
      ]);
      const ftJ = ftRes.status === "fulfilled" && ftRes.value.code === 0 ? parseCliJson(ftRes.value.stdout) : null;
      const usJ = usRes.status === "fulfilled" && usRes.value.code === 0 ? parseCliJson(usRes.value.stdout) : null;
      const blJ = blRes.status === "fulfilled" && blRes.value.code === 0 ? parseCliJson(blRes.value.stdout) : null;
      if (ftJ || usJ || blJ) {
        credits = extractBailianCredits(ftJ, usJ, blJ, {
          allowedModels: targetModels,
          kindHint: isVideo ? "video" : "tts",
        });
      }
    }
    const acctName = String(j.profile || j.activeProfile || j.account || j.uid || "阿里云百炼").trim();
    const st = {
      ok: true,
      authMode: "cli",
      cliInstalled: true,
      canAutoInstall: true,
      loggedIn,
      channel: siteOf(provider),
      endpoint: bin,
      account: loggedIn ? { name: acctName, tier: siteOf(provider) === "international" ? "国际站 OAuth" : "国内站 OAuth" } : undefined,
      credits: credits || undefined,
      models,
      meta,
      voiceCount: 8,
      message: loggedIn ? "百炼官方 CLI 已授权（免 API Key）" : "请点击浏览器 OAuth 登录百炼账号",
      updatedAt: Date.now(),
    };
    statusCache.set(pid, { st, at: Date.now() });
    return st;
  }

  async function login(params) {
    let bin = findBin();
    if (!bin && !(params && params.autoInstall === false)) {
      const inst = await installCli();
      bin = inst.bin;
    }
    if (!bin) throw new Error("百炼 CLI（bl）未安装");
    const pid = String((params && (params.providerId || params.id)) || "default");
    cancelLogin({ providerId: pid });
    const ac = new AbortController();
    pending.set(pid, ac);
    let opened = false;
    try {
      const site = siteOf(params);
      const args = ["auth", "login", "--oauth", "--console-site", site];
      const r = await runCli(bin, args, {
        timeoutMs: 300000,
        signal: ac.signal,
        cliLabel: "bl auth login",
        onChunk: (ch) => {
          if (opened) return;
          firstUrlOpen((u) => {
            opened = true;
            try { Promise.resolve(openExternal(u)).catch(() => {}); } catch {}
          }, ch);
        },
      });
      if (r.code !== 0) {
        throw new Error("百炼 CLI OAuth 登录失败：" + String(r.stderr || r.stdout || `exit ${r.code}`).slice(0, 320));
      }
      statusCache.clear();
      return await getStatus(Object.assign({}, params, { refresh: true }), params && params.kindHint);
    } finally {
      pending.delete(pid);
    }
  }

  function cancelLogin(p) {
    const pid = String((p && (p.providerId || p.id)) || "default");
    const ac = pending.get(pid);
    if (ac) {
      pending.delete(pid);
      try { ac.abort(new Error("已取消百炼 OAuth 登录")); } catch {}
      return { ok: true, cancelled: true };
    }
    return { ok: true, cancelled: false };
  }

  async function logout(params) {
    const bin = findBin();
    if (bin) {
      try { await runCli(bin, ["auth", "logout"], { timeoutMs: 20000, cliLabel: "bl" }); } catch {}
    }
    statusCache.clear();
    return await getStatus(Object.assign({}, params, { refresh: true }), params && params.kindHint);
  }

  async function resolveWorkspaceId(provider) {
    const explicit = String((provider && (provider.ttsWorkspaceId || provider.workspaceId)) || "").trim();
    if (explicit) return explicit;
    const key = String((provider && (provider.id || provider.providerId)) || "default");
    if (workspaceCache.has(key)) return workspaceCache.get(key);
    const bin = findBin();
    if (!bin) return "";
    const r = await runCli(bin, ["workspace", "list", "--output", "json"], { timeoutMs: 20000, cliLabel: "bl workspace" });
    if (r.code !== 0) return "";
    const j = parseCliJson(r.stdout);
    const arr = Array.isArray(j) ? j : Array.isArray(j && j.workspaces) ? j.workspaces : Array.isArray(j && j.items) ? j.items : [];
    const chosen = arr.find((w) => w && w.default && w.workspaceId) || arr.find((w) => w && (w.workspaceId || w.id));
    const wsId = String((chosen && (chosen.workspaceId || chosen.id)) || "").trim();
    if (wsId) workspaceCache.set(key, wsId);
    return wsId;
  }

  async function listVoices(_provider, model) {
    const bin = findBin();
    if (!bin) return null;
    const modelStr = String(model || "").trim();
    if (/tts-next/i.test(modelStr)) return [];
    const sysArgs = ["speech", "synthesize", "--list-voices", "--output", "json"];
    if (modelStr) sysArgs.push("--model", modelStr);
    const [sysRes, customRes] = await Promise.allSettled([
      runCli(bin, sysArgs, { timeoutMs: 25000, cliLabel: "bl" }),
      runCli(bin, ["speech", "voice", "list", "--page", "1", "--page-size", "50", "--output", "json"], { timeoutMs: 25000, cliLabel: "bl voice list" }),
    ]);
    const customVoices = [];
    if (customRes.status === "fulfilled" && customRes.value.code === 0) {
      const cj = parseCliJson(customRes.value.stdout);
      const list = (cj && cj.output && Array.isArray(cj.output.voice_list))
        ? cj.output.voice_list
        : (cj && Array.isArray(cj.voice_list))
          ? cj.voice_list
          : [];
      for (const v of list) {
        if (!v || String(v.status || "").toUpperCase() !== "OK") continue;
        const id = String(v.voice_id || v.id || "").trim();
        if (!id) continue;
        const tm = String(v.target_model || "").trim();
        if (modelStr && tm && tm.toLowerCase() !== modelStr.toLowerCase()) continue;
        const desc = String(v.voice_prompt || "").trim();
        const shortDesc = desc ? (desc.length > 26 ? desc.slice(0, 26) + "…" : desc) : (id.includes("-vd-") ? "声音设计" : "声音复刻");
        customVoices.push({
          id,
          label: `[自定义] ${shortDesc} · ${id.slice(-8)}`,
          custom: true,
          targetModel: tm,
        });
      }
    }
    const sysVoices = [];
    if (sysRes.status === "fulfilled" && sysRes.value.code === 0) {
      const j = parseCliJson(sysRes.value.stdout);
      const arr = Array.isArray(j) ? j : Array.isArray(j && j.voices) ? j.voices : Array.isArray(j && j.data) ? j.data : [];
      for (const v of arr) {
        if (typeof v === "string") {
          const s = v.trim();
          if (s) sysVoices.push({ id: s, label: s });
          continue;
        }
        const id = String(v.voice || v.id || v.name || "").trim();
        if (!id) continue;
        const label = [v.name || id, v.desc, v.lang ? `(${v.lang})` : ""].filter(Boolean).join(" · ");
        sysVoices.push({ id, label: label || id });
      }
    }
    const merged = [...customVoices, ...sysVoices];
    return merged.length ? merged : null;
  }

  async function cloneVoice(params) {
    const bin = findBin();
    if (!bin) throw new Error("未安装百炼官方 CLI（bl）");
    const p = params || {};
    const audio = String(p.audio || "").trim();
    if (!audio) throw new Error("声音复刻缺少参考音频路径或 URL");
    const targetModel = String(p.targetModel || "cosyvoice-v3.5-flash").trim();
    const rawPrefix = String(p.prefix || "voice").replace(/[^a-zA-Z0-9]/g, "").slice(0, 10) || "voice";
    const args = [
      "speech", "voice", "clone",
      "--audio", pickLocalMediaPath(audio),
      "--prefix", rawPrefix,
      "--target-model", targetModel,
      "--output", "json",
    ];
    if (p.languageHint) args.push("--language-hint", String(p.languageHint).trim());
    if (typeof p.volumeNormalize === "boolean") args.push("--volume-normalize", p.volumeNormalize ? "true" : "false");
    if (Number(p.maxPromptAudioLength) >= 3 && Number(p.maxPromptAudioLength) <= 30) {
      args.push("--max-prompt-audio-length", String(Math.round(Number(p.maxPromptAudioLength))));
    }
    if (typeof p.preprocess === "boolean") args.push("--preprocess", p.preprocess ? "true" : "false");
    const r = await runCli(bin, args, { timeoutMs: 120000, cliLabel: "bl speech voice clone" });
    if (r.code !== 0) {
      throw new Error("百炼声音复刻失败：" + String(r.stderr || r.stdout || `exit ${r.code}`).slice(0, 320));
    }
    const j = parseCliJson(r.stdout) || {};
    const voiceId = String((j.output && (j.output.voice_id || j.output.voice)) || j.voice_id || j.voice || "").trim();
    const status = String((j.output && j.output.status) || j.status || "DEPLOYING").trim();
    statusCache.clear();
    return { ok: true, voiceId, status, targetModel, raw: j };
  }

  async function designVoice(params) {
    const bin = findBin();
    if (!bin) throw new Error("未安装百炼官方 CLI（bl）");
    const p = params || {};
    const prompt = String(p.prompt || "").trim();
    const previewText = String(p.previewText || "").trim();
    if (!prompt) throw new Error("声音设计缺少音色描述（prompt）");
    if (previewText.length < 15 || previewText.length > 200) {
      throw new Error("声音设计试听文本长度需在 15–200 字之间");
    }
    const targetModel = String(p.targetModel || "cosyvoice-v3.5-plus").trim();
    const rawPrefix = String(p.prefix || "vd").replace(/[^a-zA-Z0-9]/g, "").slice(0, 10) || "vd";
    const fmt = ["pcm", "wav", "mp3"].includes(String(p.format || "wav").toLowerCase()) ? String(p.format || "wav").toLowerCase() : "wav";
    const destDir = p.outDir || path.join(os.tmpdir(), "mtnode-voice-design");
    fs.mkdirSync(destDir, { recursive: true });
    const outPath = p.outPath || path.join(destDir, `vd_${rawPrefix}_${Date.now().toString(36)}.${fmt}`);
    const args = [
      "speech", "voice", "design",
      "--prompt", prompt,
      "--preview-text", previewText,
      "--prefix", rawPrefix,
      "--target-model", targetModel,
      "--format", fmt,
      "--out", outPath,
      "--output", "json",
    ];
    if (p.languageHint) args.push("--language-hint", String(p.languageHint).trim());
    if ([16000, 24000, 48000].includes(Number(p.sampleRate))) {
      args.push("--sample-rate", String(Number(p.sampleRate)));
    }
    const r = await runCli(bin, args, { timeoutMs: 120000, cliLabel: "bl speech voice design" });
    if (r.code !== 0) {
      throw new Error("百炼声音设计失败：" + String(r.stderr || r.stdout || `exit ${r.code}`).slice(0, 320));
    }
    const j = parseCliJson(r.stdout) || {};
    const voiceId = String((j.output && (j.output.voice_id || j.output.voice)) || j.voice_id || j.voice || "").trim();
    const status = String((j.output && j.output.status) || j.status || "OK").trim();
    statusCache.clear();
    return {
      ok: true,
      voiceId,
      status,
      targetModel,
      previewPath: fs.existsSync(outPath) ? outPath : "",
      raw: j,
    };
  }

  async function callTts(spec, deps) {
    const bin = findBin();
    if (!bin) throw new Error("未安装百炼官方 CLI（bl），请在「设置 → 语音模型」点击「自动安装并登录」");
    const text = String((spec && spec.prompt) || (spec && spec.ttsOpts && spec.ttsOpts.text) || "").trim();
    if (!text) throw new Error("没有可合成的文本");
    const to = (spec && spec.ttsOpts) || {};
    const destDir = ensureDestDir(deps, spec && spec.wfId);
    const model = String((spec && spec.model) || "qwen-audio-3.1-tts-flash").trim();

    if (/tts-next/i.test(model)) {
      const fmtRaw = String(to.format || "wav").toLowerCase();
      const format = ["wav", "mp3", "pcm"].includes(fmtRaw) ? fmtRaw : "wav";
      const outPrefix = sanitizeFileBase((spec && spec.outName) || "qwen_audio") + "_" + Date.now().toString(36);
      const args = [
        "speech", "generate",
        "--model", model,
        "--text-prompt", text,
        "--format", format,
        "--out-dir", destDir,
        "--out-prefix", outPrefix,
        "--output", "json",
      ];
      const provBase = String((spec && spec.provider && spec.provider.baseUrl) || "").trim();
      const hasCustomMaasBase = /^https?:\/\/[^/]+\.maas\.aliyuncs\.com/i.test(provBase);
      if (hasCustomMaasBase) {
        args.push("--base-url", provBase);
      } else {
        const wsId = await resolveWorkspaceId(spec && spec.provider);
        if (wsId) args.push("--workspace-id", wsId);
      }
      const refs = [];
      for (const item of splitListInput(to.refAudios)) {
        if (!refs.includes(item)) refs.push(item);
      }
      if (to.refAudio && !refs.includes(String(to.refAudio).trim())) {
        refs.unshift(String(to.refAudio).trim());
      }
      for (const ref of refs.slice(0, 3)) {
        args.push("--audio", pickLocalMediaPath(ref));
      }
      const srVal = Number(to.sampleRate);
      if ([8000, 16000, 24000, 44100, 48000].includes(srVal)) {
        args.push("--sample-rate", String(srVal));
      }
      const ch = Number(to.channels);
      if (ch === 1 || ch === 2) args.push("--channels", String(ch));
      if (to.volume != null && Number.isFinite(Number(to.volume)) && Number(to.volume) !== 1) {
        const v = Number(to.volume);
        args.push("--volume", String(Math.round(v <= 2 ? v * 50 : Math.max(0, Math.min(100, v)))));
      }
      if (to.speed != null && Number.isFinite(Number(to.speed)) && Number(to.speed) !== 1) {
        args.push("--rate", String(Math.max(0.5, Math.min(2.0, Number(to.speed)))));
      }
      if (to.seed != null && Number.isFinite(Number(to.seed)) && Number(to.seed) >= 0) {
        args.push("--seed", String(Math.round(Number(to.seed))));
      }
      if (format === "mp3" && Number(to.bitrate) > 0) {
        args.push("--enable-cbr", "true", "--bit-rate", String(Math.round(Number(to.bitrate))));
      }
      if (to.watermark) args.push("--aigc-tag", "true");
      const since = Date.now();
      const r = await runCli(bin, args, { timeoutMs: 300000, cliLabel: "bl speech generate" });
      if (r.code !== 0) {
        throw new Error("百炼 CLI 播客/对话音频生成失败：" + String(r.stderr || r.stdout || `exit ${r.code}`).slice(0, 360));
      }
      const j = parseCliJson(r.stdout) || {};
      const candPath = [
        j.local_path,
        j.path,
        j.file,
        j.output && j.output.local_path,
        j.output && j.output.path,
        Array.isArray(j.files) && j.files[0],
      ].find((p) => typeof p === "string" && p && fs.existsSync(p));
      const outPath = candPath || findNewestFile(destDir, since, ["." + format, ".wav", ".mp3", ".pcm"]);
      if (!outPath) {
        throw new Error("百炼 CLI speech generate 完成但未找到输出音频文件");
      }
      return {
        ok: true,
        path: outPath,
        bytes: fs.statSync(outPath).size,
        ext: path.extname(outPath).slice(1) || format,
        model,
        voice: refs.length ? `@voice1..${Math.min(3, refs.length)}` : "",
        provider: "阿里云百炼（CLI）",
      };
    }

    const fmtRaw = String(to.format || "mp3").toLowerCase();
    const format = ["mp3", "wav", "pcm", "opus"].includes(fmtRaw) ? fmtRaw : "mp3";
    const outPath = path.join(destDir, `${sanitizeFileBase(spec && spec.outName)}_${Date.now().toString(36)}.${format}`);
    const args = ["speech", "synthesize", "--text", text, "--format", format, "--out", outPath, "--output", "json"];
    if (model) args.push("--model", model);
    if (to.voice) args.push("--voice", String(to.voice));
    if (to.sampleRate != null && Number(to.sampleRate) > 0) args.push("--sample-rate", String(Math.round(Number(to.sampleRate))));
    if (to.speed != null && Number.isFinite(Number(to.speed)) && Number(to.speed) !== 1) {
      args.push("--rate", String(Math.max(0.5, Math.min(2.0, Number(to.speed)))));
    }
    if (to.volume != null && Number.isFinite(Number(to.volume)) && Number(to.volume) !== 1) {
      const v = Number(to.volume);
      args.push("--volume", String(Math.round(v <= 2 ? v * 50 : Math.max(0, Math.min(100, v)))));
    }
    if (to.pitch != null && Number.isFinite(Number(to.pitch)) && Number(to.pitch) !== 0) {
      args.push("--pitch", String(semitoneToPitchRatio(to.pitch)));
    }
    if (to.seed != null && Number.isFinite(Number(to.seed)) && Number(to.seed) >= 0) {
      args.push("--seed", String(Math.max(0, Math.min(65535, Math.round(Number(to.seed))))));
    }
    if (to.language) args.push("--language", String(to.language).trim());
    const instr = String(to.instruction || to.emotion || "").trim();
    if (instr) args.push("--instruction", instr);
    if (to.enableSsml) args.push("--enable-ssml");
    const r = await runCli(bin, args, { timeoutMs: 180000, cliLabel: "bl speech synthesize" });
    if (r.code !== 0) {
      throw new Error("百炼 CLI 语音合成失败：" + String(r.stderr || r.stdout || `exit ${r.code}`).slice(0, 320));
    }
    if (!fs.existsSync(outPath)) {
      throw new Error("百炼 CLI 执行完成但未生成音频文件：" + String(r.stdout || "").slice(0, 200));
    }
    const bytes = fs.statSync(outPath).size;
    return { ok: true, path: outPath, bytes, ext: format, model, voice: to.voice || "", provider: "阿里云百炼（CLI）" };
  }

  async function callVideo(spec, deps, helpers) {
    const bin = findBin();
    if (!bin) throw new Error("未安装百炼官方 CLI（bl），请在「设置 → 视频模型」点击「自动安装并登录」");
    const prompt = String((spec && spec.prompt) || "").trim();
    const vo = (spec && spec.videoOpts) || {};
    const media = helpers && typeof helpers.classifyVideoMedia === "function" ? helpers.classifyVideoMedia(spec) : { refImages: [], refVideos: [], refAudios: [] };
    const destDir = ensureDestDir(deps, spec && spec.wfId);
    const outPath = path.join(destDir, `${sanitizeFileBase(spec && spec.outName)}_${Date.now().toString(36)}.mp4`);
    const isRef = (media.refImages && media.refImages.length > 0) || (media.refVideos && media.refVideos.length > 0) || (media.refAudios && media.refAudios.length > 0);
    const args = isRef
      ? ["video", "ref", "--prompt", prompt, "--download", outPath, "--output", "json"]
      : ["video", "generate", "--prompt", prompt, "--download", outPath, "--output", "json"];
    if (spec && spec.model) args.push("--model", String(spec.model));
    if (vo.resolution) args.push("--resolution", String(vo.resolution).toUpperCase().includes("720") ? "720P" : "1080P");
    if (vo.ratio && vo.ratio !== "adaptive") args.push("--ratio", String(vo.ratio));
    if (vo.duration != null && Number.isFinite(Number(vo.duration))) args.push("--duration", String(Math.round(Number(vo.duration))));
    if (isRef) {
      for (const img of media.refImages || []) args.push("--image", pickLocalMediaPath(img));
      for (const vid of media.refVideos || []) args.push("--ref-video", pickLocalMediaPath(vid));
      for (const aud of media.refAudios || []) args.push("--image-voice", pickLocalMediaPath(aud));
    } else {
      if (media.firstFrame) args.push("--image", pickLocalMediaPath(media.firstFrame));
      if (media.lastFrame) args.push("--last-frame", pickLocalMediaPath(media.lastFrame));
    }
    const r = await runCli(bin, args, { timeoutMs: 900000, cliLabel: "bl video" });
    if (r.code !== 0) {
      throw new Error("百炼 CLI 视频生成失败：" + String(r.stderr || r.stdout || `exit ${r.code}`).slice(0, 320));
    }
    if (!fs.existsSync(outPath)) {
      throw new Error("百炼 CLI 执行完成但未生成视频文件：" + String(r.stdout || "").slice(0, 200));
    }
    return { ok: true, path: outPath, bytes: fs.statSync(outPath).size, model: (spec && spec.model) || "happywan", provider: "阿里云百炼（CLI）" };
  }

  async function callImage(spec, deps) {
    const bin = findBin();
    if (!bin) throw new Error("未安装百炼官方 CLI（bl）");
    const destDir = ensureDestDir(deps, spec && spec.wfId);
    const images = Array.isArray(spec && spec.images) ? spec.images.filter(Boolean) : [];
    const args = images.length
      ? ["image", "edit", "--prompt", String((spec && spec.prompt) || ""), "--out-dir", destDir, "--output", "json"]
      : ["image", "generate", "--prompt", String((spec && spec.prompt) || ""), "--out-dir", destDir, "--output", "json"];
    if (spec && spec.model) args.push("--model", String(spec.model));
    for (const img of images) args.push("--image", pickLocalMediaPath(img));
    const since = Date.now();
    const r = await runCli(bin, args, { timeoutMs: 300000, cliLabel: "bl image" });
    if (r.code !== 0) throw new Error("百炼 CLI 生图失败：" + String(r.stderr || r.stdout || `exit ${r.code}`).slice(0, 320));
    const outFile = findNewestFile(destDir, since, [".png", ".jpg", ".jpeg", ".webp"]);
    if (!outFile) throw new Error("百炼 CLI 生图完成但未找到输出图片");
    return { ok: true, path: outFile, bytes: fs.statSync(outFile).size };
  }

  return { id: "bailian", findBin, installCli, getStatus, login, cancelLogin, logout, resolveWorkspaceId, listVoices, cloneVoice, designVoice, callTts, callVideo, callImage };
}

/* ── 2. 火山方舟官方 CLI 适配器（@volcengine/ark-cli / arkcli） ─────────────── */

function createArkAdapter({ dataDir, openExternal }) {
  const pending = new Map();
  const statusCache = new Map();
  const findBin = () => {
    const toolsDir = resolveCliToolsDir(dataDir);
    if (toolsDir) {
      const osName = process.platform === "win32" ? "windows" : process.platform === "darwin" ? "darwin" : "linux";
      const archName = process.arch === "x64" ? "amd64" : process.arch === "arm64" ? "arm64" : process.arch;
      const ext = process.platform === "win32" ? ".exe" : "";
      const platPkg = `@volcengine/ark-cli-${process.platform}-${process.arch}`;
      const exeName = `arkcli-${osName}-${archName}${ext}`;
      const cands = [
        path.join(toolsDir, "ark", "node_modules", platPkg, "bin", exeName),
        path.join(toolsDir, "ark", "node_modules", "@volcengine", "ark-cli", "node_modules", platPkg, "bin", exeName),
      ];
      for (const c of cands) {
        try { if (fs.existsSync(c) && fs.statSync(c).isFile()) return c; } catch {}
      }
    }
    return findCliBinary("ark", ["arkcli"], dataDir);
  };

  async function installCli() {
    const existing = findBin();
    if (existing) return { ok: true, installed: true, alreadyInstalled: true, bin: existing };
    const bin = await installNpmCli("ark", "@volcengine/ark-cli@latest", ["arkcli"], dataDir, { findBin });
    return { ok: true, installed: true, bin };
  }

  async function getStatus(provider, kindHint) {
    const bin = findBin();
    const videoBaseMeta = [
      { id: "doubao-seedance-2-0", name: "doubao-seedance-2-0", kind: "video", video: true },
      { id: "doubao-seedance-1-5-pro", name: "doubao-seedance-1-5-pro", kind: "video", video: true },
      { id: "doubao-seedream-4-5", name: "doubao-seedream-4-5", kind: "image", image: true },
    ];
    const ttsMeta = ARK_DEFAULT_TTS_MODELS.map((id) => ({ id, name: id, kind: "tts", tts: true }));
    const meta = kindHint === "video" ? videoBaseMeta.concat(ttsMeta) : ttsMeta;
    const models = meta.map((m) => m.id);
    if (!bin) {
      return {
        ok: true,
        authMode: "cli",
        cliInstalled: false,
        canAutoInstall: true,
        loggedIn: false,
        channel: "ark_cli",
        endpoint: "arkcli",
        models,
        meta,
        hint: "点击「自动安装并登录」一键安装火山方舟官方 CLI 并浏览器 SSO 授权（无需 API Key）",
        updatedAt: Date.now(),
      };
    }
    const pid = String((provider && (provider.id || provider.providerId)) || "default") + "::" + (kindHint || "tts");
    const cached = statusCache.get(pid);
    if (cached && !(provider && provider.refresh) && Date.now() - cached.at < 30000) return cached.st;

    const r = await runCli(bin, ["auth", "status", "--format", "json"], { timeoutMs: 25000, cliLabel: "arkcli" });
    const j = parseCliJson(r.stdout) || {};
    const loggedIn = j.logged_in === false
      ? false
      : !!(j.logged_in === true || (j.volc_sso && j.volc_sso.identity) || j.auth_method === "sso" || j.auth_method === "broker" || j.auth_method === "sts");
    let credits = null;
    if (loggedIn) {
      const [planRes, fqRes] = await Promise.allSettled([
        runCli(bin, ["usage", "balance", "--type", "plan", "--format", "json"], { timeoutMs: 25000, cliLabel: "arkcli" }),
        runCli(bin, ["usage", "balance", "--type", "free-quota", "--format", "json"], { timeoutMs: 25000, cliLabel: "arkcli" }),
      ]);
      const pJ = planRes.status === "fulfilled" && planRes.value.code === 0 ? parseCliJson(planRes.value.stdout) : null;
      const fJ = fqRes.status === "fulfilled" && fqRes.value.code === 0 ? parseCliJson(fqRes.value.stdout) : null;
      if (pJ || fJ) credits = extractArkCredits(pJ, fJ);
    }
    const idObj = (j.volc_sso && j.volc_sso.identity) || {};
    const acctName = String(idObj.name || idObj.account_id || (j.active_profile && j.active_profile.name) || "火山方舟").trim();
    const acctTier = String(j.project_name || (j.active_profile && j.active_profile.type) || j.auth_method || "SSO").trim();
    const st = {
      ok: true,
      authMode: "cli",
      cliInstalled: true,
      canAutoInstall: true,
      loggedIn,
      channel: "ark_cli",
      endpoint: bin,
      account: loggedIn ? { name: acctName, tier: acctTier } : undefined,
      credits: credits || undefined,
      models,
      meta,
      voiceCount: 6,
      message: loggedIn ? "火山方舟 CLI 已登录（SSO 免 Key）" : "请点击浏览器 SSO 登录火山方舟账号",
      updatedAt: Date.now(),
    };
    statusCache.set(pid, { st, at: Date.now() });
    return st;
  }

  async function login(params) {
    let bin = findBin();
    if (!bin && !(params && params.autoInstall === false)) {
      const inst = await installCli();
      bin = inst.bin;
    }
    if (!bin) throw new Error("火山方舟 CLI（arkcli）未安装");
    const pid = String((params && (params.providerId || params.id)) || "default");
    cancelLogin({ providerId: pid });
    const ac = new AbortController();
    pending.set(pid, ac);
    let opened = false;
    try {
      const r = await runCli(bin, ["auth", "login"], {
        timeoutMs: 300000,
        signal: ac.signal,
        cliLabel: "arkcli auth login",
        onChunk: (ch) => {
          if (opened) return;
          firstUrlOpen((u) => {
            opened = true;
            try { Promise.resolve(openExternal(u)).catch(() => {}); } catch {}
          }, ch);
        },
      });
      if (r.code !== 0) {
        throw new Error("火山方舟 CLI SSO 登录失败：" + String(r.stderr || r.stdout || `exit ${r.code}`).slice(0, 320));
      }
      statusCache.clear();
      return await getStatus(Object.assign({}, params, { refresh: true }), params && params.kindHint);
    } finally {
      pending.delete(pid);
    }
  }

  function cancelLogin(p) {
    const pid = String((p && (p.providerId || p.id)) || "default");
    const ac = pending.get(pid);
    if (ac) {
      pending.delete(pid);
      try { ac.abort(new Error("已取消火山方舟 SSO 登录")); } catch {}
      return { ok: true, cancelled: true };
    }
    return { ok: true, cancelled: false };
  }

  async function logout(params) {
    const bin = findBin();
    if (bin) {
      try { await runCli(bin, ["auth", "logout"], { timeoutMs: 20000, cliLabel: "arkcli" }); } catch {}
    }
    statusCache.clear();
    return await getStatus(Object.assign({}, params, { refresh: true }), params && params.kindHint);
  }

  async function callTts(spec, deps) {
    const bin = findBin();
    if (!bin) throw new Error("未安装火山方舟 CLI（arkcli），请在「设置 → 语音模型」点击「自动安装并登录」");
    const text = String((spec && spec.prompt) || (spec && spec.ttsOpts && spec.ttsOpts.text) || "").trim();
    const to = (spec && spec.ttsOpts) || {};
    const model = String((spec && spec.model) || "doubao-seed-tts-2.0").trim();
    const isSeedAudio = /seed-audio/i.test(model);
    const fmtRaw = String(to.format || (isSeedAudio ? "wav" : "mp3")).toLowerCase();
    // Seed Audio 1.5 supports wav/mp3/pcm/ogg_opus; TTS HTTP streaming rejects wav -> safely use mp3
    const format = isSeedAudio
      ? (["wav", "mp3", "pcm", "ogg_opus"].includes(fmtRaw) ? fmtRaw : "wav")
      : (["mp3", "pcm", "ogg_opus"].includes(fmtRaw) ? fmtRaw : "mp3");
    const destDir = ensureDestDir(deps, spec && spec.wfId);
    const since = Date.now();
    const args = [
      "+gen",
      "--modality", "audio",
      "--model", model,
      "--output-format", format,
      "--save-to", destDir,
      "--no-open",
      "--format", "json",
    ];
    const srVal = Number(to.sampleRate);
    if (isSeedAudio) {
      const refAudios = [];
      for (const a of splitListInput(to.refAudios)) {
        if (!refAudios.includes(a)) refAudios.push(a);
      }
      if (to.refAudio && !refAudios.includes(String(to.refAudio).trim())) {
        refAudios.unshift(String(to.refAudio).trim());
      }
      const refImage = String(to.refImage || "").trim();
      const refVideo = String(to.refVideo || "").trim();
      const speaker = String(to.voice || "").trim();
      let task = String(to.audioTask || "").trim().toLowerCase();
      if (!["t2a", "reference", "separate", "dubbing"].includes(task)) {
        if (refVideo && !text) task = "dubbing";
        else if (refAudios.length || refImage || refVideo) task = "reference";
        else task = "t2a";
      }
      if (Number.isFinite(srVal) && srVal > 0 && srVal !== 22050) {
        if (format !== "ogg_opus" || srVal === 48000) {
          args.push("--sample-rate", String(Math.round(srVal)));
        }
      }
      if (task === "dubbing") {
        if (!refVideo) throw new Error("Seed Audio 1.5 视频配音（dubbing）需要提供待配音视频路径或 URL");
        const targetLang = String(to.targetLanguage || to.language || "").trim();
        if (!targetLang) throw new Error("Seed Audio 1.5 视频配音（dubbing）需要指定目标语言（targetLanguage）");
        const customSub = String(to.customSubtitle || "").trim();
        const glossary = splitListInput(to.glossary);
        if (customSub && glossary.length) {
          throw new Error("Seed Audio 1.5 自定义字幕（customSubtitle）与术语表（glossary）互斥，请只保留一项");
        }
        args.push("--input", arkInputRef("dubbing:", refVideo));
        args.push("--target-language", targetLang);
        if (to.dialogueEnhancement && ["off", "low", "medium", "high"].includes(String(to.dialogueEnhancement))) {
          args.push("--dialogue-enhancement", String(to.dialogueEnhancement));
        }
        if (customSub) {
          args.push("--custom-subtitle", customSub);
        } else {
          for (const g of glossary.slice(0, 20)) {
            if (!g.includes("=")) {
              throw new Error(`Seed Audio 1.5 术语表格式须为 src=target（收到：${g}）`);
            }
            args.push("--glossary", g);
          }
        }
        if (to.includeVideo !== false) args.push("--include", "video_url");
        if (to.enableSubtitle) args.push("--include", "subtitles.srt");
        if (to.includeSourceSub) args.push("--include", "subtitles_source.srt");
        // dubbing strictly forbids prompt, speaker, speech-rate, loudness-rate, pitch-rate
      } else if (task === "separate") {
        if (!text) throw new Error("Seed Audio 1.5 人声/伴奏分离（separate）需要填写提示词描述");
        if (refAudios.length !== 1) throw new Error("Seed Audio 1.5 人声分离（separate）必须且只能提供 1 个音频素材");
        args.push("--input", arkInputRef("separate:", refAudios[0]));
        args.push(text);
        // separate strictly forbids speaker, speech-rate, loudness-rate, pitch-rate, subtitles
      } else {
        if (!text) throw new Error("没有可合成的台词文本（Seed Audio 1.5 生成任务必须包含台词原文）");
        if (task === "reference") {
          if (refImage && (refAudios.length > 0 || refVideo || speaker)) {
            throw new Error("Seed Audio 1.5 图生音（TI2A）为严格单图通道，不能与音频/视频参考或音色 ID 混用");
          }
          if (refAudios.length + (speaker ? 1 : 0) > 6) {
            throw new Error("Seed Audio 1.5 参考音频与音色 ID 共享 6 个槽位，请减少数量");
          }
          if (refImage) args.push("--input", arkInputRef("reference_image:", refImage));
          if (refVideo) args.push("--input", arkInputRef("reference_video:", refVideo));
          for (const ra of refAudios) args.push("--input", arkInputRef("reference_audio:", ra));
          if (refVideo && to.includeVideo) args.push("--include", "video_url");
        }
        if (speaker) args.push("--speaker", speaker);
        if (to.speed != null && Number.isFinite(Number(to.speed)) && Number(to.speed) !== 1) {
          const sr = Math.round(Math.max(-50, Math.min(100, (Number(to.speed) - 1) * 100)));
          args.push("--speech-rate=" + String(sr));
        }
        if (to.volume != null && Number.isFinite(Number(to.volume)) && Number(to.volume) !== 1) {
          const lr = Math.round(Math.max(-50, Math.min(100, (Number(to.volume) - 1) * 50)));
          args.push("--loudness-rate=" + String(lr));
        }
        if (to.pitch != null && Number.isFinite(Number(to.pitch)) && Number(to.pitch) !== 0) {
          args.push("--pitch-rate=" + String(Math.max(-12, Math.min(12, Math.round(Number(to.pitch))))));
        }
        if (to.watermark) args.push("--watermark");
        if (to.enableSubtitle) args.push("--include", "subtitles.srt");
        args.push(text);
      }

      const r = await runCli(bin, args, { timeoutMs: 300000, cliLabel: "arkcli +gen audio" });
      if (r.code !== 0) {
        throw new Error("火山方舟 Seed Audio 1.5 失败：" + String(r.stderr || r.stdout || `exit ${r.code}`).slice(0, 360));
      }
      const j = parseCliJson(r.stdout) || {};
      const rawAudios = Array.isArray(j.audios) ? j.audios : [];
      const tracks = rawAudios
        .map((a) => ({
          type: String((a && a.type) || ""),
          name: String((a && a.name) || ""),
          path: a && a.local_path && fs.existsSync(a.local_path) ? a.local_path : "",
          url: String((a && a.url) || ""),
        }))
        .filter((t) => t.path || t.url);
      const videoPath = j.local_video_path && fs.existsSync(j.local_video_path) ? j.local_video_path : "";
      const primaryAudio = (tracks.find((t) => t.path) || {}).path
        || (j.local_path && fs.existsSync(j.local_path) ? j.local_path : "")
        || findNewestFile(destDir, since, ["." + format, ".wav", ".mp3", ".pcm", ".ogg", ".opus"]);
      const outPath = primaryAudio || videoPath;
      if (!outPath) throw new Error("火山方舟 Seed Audio 1.5 完成但未生成本地音视频文件");
      const out = {
        ok: true,
        path: outPath,
        bytes: fs.statSync(outPath).size,
        ext: path.extname(outPath).slice(1) || format,
        model,
        voice: task === "dubbing" || task === "separate" ? task : (to.voice || ""),
        provider: "火山方舟（CLI）",
        taskType: j.task_type || task,
      };
      if (tracks.length) out.tracks = tracks;
      if (videoPath) out.videoPath = videoPath;
      if (j.subtitles) out.subtitles = j.subtitles;
      if (j.subtitles_source) out.sourceSubtitles = j.subtitles_source;
      if (j.usage) out.usage = j.usage;
      return out;
    }

    if (!text) throw new Error("没有可合成的文本");
    if (to.voice) args.push("--speaker", String(to.voice));
    if (to.speed != null && Number.isFinite(Number(to.speed))) {
      // map 0.5..2.0 multiplier -> arkcli speech-rate -50..100
      const sr = Math.round(Math.max(-50, Math.min(100, (Number(to.speed) - 1) * 100)));
      args.push("--speech-rate=" + String(sr));
    }
    if (to.volume != null && Number.isFinite(Number(to.volume))) {
      const lr = Math.round(Math.max(-50, Math.min(100, (Number(to.volume) - 1) * 50)));
      args.push("--loudness-rate=" + String(lr));
    }
    if (Number.isFinite(srVal) && srVal > 0) {
      args.push("--sample-rate", String(Math.round(srVal)));
    }
    const brVal = Number(to.bitrate);
    if (Number.isFinite(brVal) && brVal > 0) args.push("--bit-rate", String(Math.round(brVal)));
    if (to.pitch != null && Number.isFinite(Number(to.pitch)) && Number(to.pitch) !== 0) {
      args.push("--param", "req_params.additions.post_process.pitch=" + String(Math.max(-12, Math.min(12, Math.round(Number(to.pitch))))));
    }
    if (to.emotion) {
      args.push("--emotion", String(to.emotion).trim());
      const es = Number(to.emotionScale);
      if (Number.isFinite(es) && es >= 1 && es <= 5) {
        args.push("--emotion-scale", String(Math.round(es)));
      }
    }
    if (to.language) args.push("--explicit-language", String(to.language).trim());
    if (to.dialect) args.push("--explicit-dialect", String(to.dialect).trim());
    if (to.instruction) {
      args.push("--context-texts", String(to.instruction).trim());
      args.push("--use-tag-parser");
    }
    if (to.silenceMs != null && Number(to.silenceMs) > 0) {
      args.push("--silence-duration", String(Math.max(0, Math.min(30000, Math.round(Number(to.silenceMs))))));
    }
    if (to.seed != null && Number.isFinite(Number(to.seed)) && Number(to.seed) >= 0) {
      args.push("--seed", String(Math.round(Number(to.seed))));
    }
    if (to.textNorm) {
      args.push("--enable-latex-tn", "--disable-markdown-filter");
    }
    if (to.enableSubtitle) {
      args.push("--enable-subtitle", "--subtitle-format", "json");
    }
    if (to.enableSsml) {
      args.push("--ssml", text);
    } else {
      args.push(text);
    }
    const r = await runCli(bin, args, { timeoutMs: 180000, cliLabel: "arkcli +gen audio" });
    if (r.code !== 0) {
      throw new Error("火山方舟 CLI 语音合成失败：" + String(r.stderr || r.stdout || `exit ${r.code}`).slice(0, 320));
    }
    const j = parseCliJson(r.stdout) || {};
    const outPath = (j.local_path && fs.existsSync(j.local_path)) ? j.local_path : findNewestFile(destDir, since, ["." + format, ".mp3", ".pcm", ".wav", ".ogg", ".opus"]);
    if (!outPath) throw new Error("火山方舟 CLI 执行完成但未生成音频文件");
    const out = { ok: true, path: outPath, bytes: fs.statSync(outPath).size, ext: path.extname(outPath).slice(1) || format, model, voice: to.voice || "", provider: "火山方舟（CLI）" };
    if (j.subtitles) out.subtitles = j.subtitles;
    return out;
  }

  async function callVideo(spec, deps, helpers) {
    const bin = findBin();
    if (!bin) throw new Error("未安装火山方舟 CLI（arkcli）");
    const destDir = ensureDestDir(deps, spec && spec.wfId);
    const since = Date.now();
    const vo = (spec && spec.videoOpts) || {};
    const media = helpers && typeof helpers.classifyVideoMedia === "function" ? helpers.classifyVideoMedia(spec) : {};
    const args = ["+gen", "--modality", "video", "--save-to", destDir, "--no-open", "--wait", "--timeout", "30m", "--format", "json"];
    if (spec && spec.model) args.push("--model", String(spec.model));
    if (vo.resolution) args.push("--resolution", String(vo.resolution));
    if (vo.duration != null && Number.isFinite(Number(vo.duration))) args.push("--duration", String(Math.round(Number(vo.duration))));
    if (media.firstFrame) args.push("--input", "first_frame:@" + pickLocalMediaPath(media.firstFrame));
    if (media.lastFrame) args.push("--input", "last_frame:@" + pickLocalMediaPath(media.lastFrame));
    for (const img of media.refImages || []) args.push("--input", "reference_image:@" + pickLocalMediaPath(img));
    for (const vid of media.refVideos || []) args.push("--input", "reference_video:@" + pickLocalMediaPath(vid));
    for (const aud of media.refAudios || []) args.push("--input", "reference_audio:@" + pickLocalMediaPath(aud));
    args.push(String((spec && spec.prompt) || ""));
    const r = await runCli(bin, args, { timeoutMs: 1900000, cliLabel: "arkcli +gen video" });
    if (r.code !== 0) throw new Error("火山方舟 CLI 视频生成失败：" + String(r.stderr || r.stdout || `exit ${r.code}`).slice(0, 320));
    const j = parseCliJson(r.stdout) || {};
    const outPath = (j.local_path && fs.existsSync(j.local_path)) ? j.local_path : findNewestFile(destDir, since, [".mp4", ".mov", ".webm"]);
    if (!outPath) throw new Error("火山方舟 CLI 视频完成但未找到本地文件");
    return { ok: true, path: outPath, bytes: fs.statSync(outPath).size, model: (spec && spec.model) || "", provider: "火山方舟（CLI）" };
  }

  async function callImage(spec, deps) {
    const bin = findBin();
    if (!bin) throw new Error("未安装火山方舟 CLI（arkcli）");
    const destDir = ensureDestDir(deps, spec && spec.wfId);
    const since = Date.now();
    const args = ["+gen", "--modality", "image", "--save-to", destDir, "--no-open", "--format", "json"];
    if (spec && spec.model) args.push("--model", String(spec.model));
    for (const img of (Array.isArray(spec && spec.images) ? spec.images : [])) args.push("--input", "@" + pickLocalMediaPath(img));
    args.push(String((spec && spec.prompt) || ""));
    const r = await runCli(bin, args, { timeoutMs: 300000, cliLabel: "arkcli +gen image" });
    if (r.code !== 0) throw new Error("火山方舟 CLI 生图失败：" + String(r.stderr || r.stdout || `exit ${r.code}`).slice(0, 320));
    const j = parseCliJson(r.stdout) || {};
    const outPath = (j.local_path && fs.existsSync(j.local_path)) ? j.local_path : findNewestFile(destDir, since, [".png", ".jpg", ".jpeg", ".webp"]);
    if (!outPath) throw new Error("火山方舟 CLI 生图完成但未找到本地文件");
    return { ok: true, path: outPath, bytes: fs.statSync(outPath).size };
  }

  return { id: "ark", findBin, installCli, getStatus, login, cancelLogin, logout, callTts, callVideo, callImage };
}

/* ── 3. MiniMax 官方 CLI 适配器（mmx-cli / mmx · RFC 8628 Device Code） ───── */

function createMmxAdapter({ dataDir, openExternal }) {
  const pending = new Map();
  const statusCache = new Map();
  const findBin = () => {
    const toolsDir = resolveCliToolsDir(dataDir);
    if (toolsDir) {
      const entry = path.join(toolsDir, "mmx", "node_modules", "mmx-cli", "dist", "mmx.mjs");
      try { if (fs.existsSync(entry) && fs.statSync(entry).isFile()) return entry; } catch {}
    }
    return findCliBinary("mmx", ["mmx"], dataDir);
  };
  const cfgDir = () => resolveCliConfigDir(dataDir, "mmx");
  const mmxEnv = () => {
    const d = cfgDir();
    if (d) fs.mkdirSync(d, { recursive: true });
    return d ? { MMX_CONFIG_DIR: d } : {};
  };
  const regionOf = (p) => {
    const raw = String((p && (p.videoChannel || p.ttsSite || p.baseUrl)) || "").toLowerCase();
    return raw.includes("global") || raw.includes("minimax.io") ? "global" : "cn";
  };

  async function installCli() {
    const existing = findBin();
    if (existing) return { ok: true, installed: true, alreadyInstalled: true, bin: existing };
    const bin = await installNpmCli("mmx", "mmx-cli@latest", ["mmx"], dataDir, { findBin });
    return { ok: true, installed: true, bin };
  }

  async function getStatus(provider, kindHint) {
    const bin = findBin();
    const isVideo = kindHint === "video";
    const ttsMeta = MMX_DEFAULT_TTS_MODELS.map((id) => ({ id, name: id, kind: "tts", tts: true }));
    const meta = isVideo ? MMX_DEFAULT_VIDEO_MODELS.concat(ttsMeta) : ttsMeta;
    const models = meta.map((m) => m.id);
    if (!bin) {
      return {
        ok: true,
        authMode: "cli",
        cliInstalled: false,
        canAutoInstall: true,
        loggedIn: false,
        channel: regionOf(provider),
        endpoint: "mmx-cli (mmx)",
        models,
        meta,
        hint: "点击「自动安装并登录」一键安装 MiniMax 官方 CLI 并设备码 OAuth 授权（无需 API Key）",
        updatedAt: Date.now(),
      };
    }
    const pid = String((provider && (provider.id || provider.providerId)) || "default") + "::" + (isVideo ? "v" : "t");
    const cached = statusCache.get(pid);
    if (cached && !(provider && provider.refresh) && Date.now() - cached.at < 30000) return cached.st;

    const env = mmxEnv();
    const r = await runCli(bin, ["auth", "status", "--output", "json"], { timeoutMs: 25000, env, cliLabel: "mmx" });
    const j = parseCliJson(r.stdout) || {};
    const loggedIn = r.code === 0 && !j.error && j.authenticated !== false && !!(j.authenticated === true || j.method === "oauth" || j.method === "api-key" || j.account || j.key);
    let credits = null;
    if (loggedIn) {
      const qRes = await runCli(bin, ["quota", "show", "--output", "json"], { timeoutMs: 25000, env, cliLabel: "mmx quota" });
      if (qRes.code === 0) {
        const qJ = parseCliJson(qRes.stdout);
        if (qJ) credits = extractMmxCredits(qJ);
      }
    }
    const st = {
      ok: true,
      authMode: "cli",
      cliInstalled: true,
      canAutoInstall: true,
      loggedIn,
      channel: regionOf(provider),
      endpoint: bin,
      account: loggedIn
        ? {
            name: String(j.account || (j.key ? "Key " + j.key : "MiniMax 账号")),
            tier: regionOf(provider) === "global" ? "国际站 OAuth" : "国内站 OAuth",
          }
        : undefined,
      credits: credits || undefined,
      models,
      meta,
      voiceCount: 8,
      message: loggedIn ? "MiniMax 官方 CLI 已登录（免 API Key）" : "请点击浏览器 OAuth 授权登录 MiniMax",
      updatedAt: Date.now(),
    };
    statusCache.set(pid, { st, at: Date.now() });
    return st;
  }

  async function login(params) {
    let bin = findBin();
    if (!bin && !(params && params.autoInstall === false)) {
      const inst = await installCli();
      bin = inst.bin;
    }
    if (!bin) throw new Error("MiniMax CLI（mmx）未安装");
    const region = regionOf(params);
    const host = MMX_OAUTH_HOSTS[region] || MMX_OAUTH_HOSTS.cn;
    const pid = String((params && (params.providerId || params.id)) || "default");
    cancelLogin({ providerId: pid });
    const ac = new AbortController();
    pending.set(pid, ac);
    try {
      // Official RFC 8628 Device Authorization Grant + PKCE (exact mirror of MiniMax-AI/cli src/auth/oauth.ts)
      const codeVerifier = crypto.randomBytes(32).toString("base64url");
      const codeChallenge = crypto.createHash("sha256").update(codeVerifier).digest("base64url");
      const state = crypto.randomBytes(16).toString("base64url");
      const startBody = new URLSearchParams({
        client_id: MMX_CLIENT_ID,
        scope: MMX_SCOPES.join(" "),
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
        state,
      }).toString();
      const codeRes = await fetchJsonHttp(`${host}/oauth2/device/code`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: startBody,
      }, 25000);
      if (codeRes.status < 200 || codeRes.status >= 300 || !codeRes.j || !codeRes.j.user_code) {
        throw new Error(`启动 MiniMax 设备码授权失败 HTTP ${codeRes.status}`);
      }
      const data = codeRes.j;
      if (data.state !== state) throw new Error("MiniMax OAuth state 校验不匹配");
      if (data.verification_uri) {
        try { Promise.resolve(openExternal(data.verification_uri)).catch(() => {}); } catch {}
      }
      const deadline = Number(data.expired_in) > Date.now() ? Number(data.expired_in) : Date.now() + 300000;
      const intervalMs = Math.max(1500, Number(data.interval) || 3000);
      let tok = null;
      while (Date.now() < deadline) {
        if (ac.signal.aborted) throw new Error("已取消 MiniMax OAuth 登录");
        await new Promise((r) => setTimeout(r, intervalMs));
        if (ac.signal.aborted) throw new Error("已取消 MiniMax OAuth 登录");
        const pollBody = new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:device_code",
          client_id: MMX_CLIENT_ID,
          user_code: data.user_code,
          code_verifier: codeVerifier,
        }).toString();
        const tokRes = await fetchJsonHttp(`${host}/oauth2/token`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: pollBody,
        }, 25000);
        if (tokRes.status >= 400) throw new Error(`MiniMax OAuth 轮询失败 HTTP ${tokRes.status}`);
        const tj = tokRes.j || {};
        if (tj.status === "pending") continue;
        if (tj.status === "success" && tj.access_token) {
          tok = tj;
          break;
        }
        throw new Error("MiniMax OAuth 授权失败：" + String(tj.status || "unknown"));
      }
      if (!tok) throw new Error("MiniMax OAuth 授权超时");
      const dir = cfgDir();
      fs.mkdirSync(dir, { recursive: true });
      const cfgPath = path.join(dir, "config.json");
      let curCfg = {};
      try { if (fs.existsSync(cfgPath)) curCfg = JSON.parse(fs.readFileSync(cfgPath, "utf8")) || {}; } catch {}
      delete curCfg.api_key;
      curCfg.region = region;
      curCfg.oauth = {
        access_token: tok.access_token,
        refresh_token: tok.refresh_token || "",
        expires_at: new Date(tok.expired_in || Date.now() + 3600000).toISOString(),
        region,
        resource_url: tok.resource_url || undefined,
      };
      fs.writeFileSync(cfgPath, JSON.stringify(curCfg, null, 2), "utf8");
      statusCache.clear();
      const st = await getStatus(Object.assign({}, params, { refresh: true }), params && params.kindHint);
      st.userCode = data.user_code;
      return st;
    } finally {
      pending.delete(pid);
    }
  }

  function cancelLogin(p) {
    const pid = String((p && (p.providerId || p.id)) || "default");
    const ac = pending.get(pid);
    if (ac) {
      pending.delete(pid);
      try { ac.abort(new Error("已取消 MiniMax OAuth 登录")); } catch {}
      return { ok: true, cancelled: true };
    }
    return { ok: true, cancelled: false };
  }

  async function logout(params) {
    const bin = findBin();
    const env = mmxEnv();
    if (bin) {
      try { await runCli(bin, ["auth", "logout"], { timeoutMs: 20000, env, cliLabel: "mmx" }); } catch {}
    }
    try {
      const cfgPath = path.join(cfgDir(), "config.json");
      if (fs.existsSync(cfgPath)) fs.unlinkSync(cfgPath);
    } catch {}
    statusCache.clear();
    return await getStatus(Object.assign({}, params, { refresh: true }), params && params.kindHint);
  }

  async function listVoices() {
    const bin = findBin();
    if (!bin) return null;
    const r = await runCli(bin, ["speech", "voices", "--output", "json"], { timeoutMs: 25000, env: mmxEnv(), cliLabel: "mmx" });
    if (r.code !== 0) return null;
    const j = parseCliJson(r.stdout);
    const arr = Array.isArray(j) ? j : Array.isArray(j && j.voices) ? j.voices : Array.isArray(j && j.system_voice) ? j.system_voice : [];
    if (!arr.length) return null;
    return arr.map((v) => ({
      id: String(typeof v === "string" ? v : (v.voice_id || v.id || "")),
      label: String(typeof v === "string" ? v : (v.voice_name || v.name || v.voice_id || v.id || "")),
    })).filter((x) => x.id);
  }

  async function callTts(spec, deps) {
    const bin = findBin();
    if (!bin) throw new Error("未安装 MiniMax 官方 CLI（mmx），请在「设置 → 语音模型」点击「自动安装并登录」");
    const text = String((spec && spec.prompt) || (spec && spec.ttsOpts && spec.ttsOpts.text) || "").trim();
    if (!text) throw new Error("没有可合成的文本");
    const to = (spec && spec.ttsOpts) || {};
    const fmtRaw = String(to.format || "mp3").toLowerCase();
    const format = ["mp3", "wav", "flac", "pcm", "opus"].includes(fmtRaw) ? fmtRaw : "mp3";
    const destDir = ensureDestDir(deps, spec && spec.wfId);
    const outPath = path.join(destDir, `${sanitizeFileBase(spec && spec.outName)}_${Date.now().toString(36)}.${format}`);
    const model = String((spec && spec.model) || "speech-2.8-hd").trim();
    const args = ["speech", "synthesize", "--text", text, "--format", format, "--out", outPath, "--output", "json", "--quiet"];
    if (model) args.push("--model", model);
    if (to.voice) args.push("--voice", String(to.voice));
    if (to.sampleRate != null && Number(to.sampleRate) > 0) args.push("--sample-rate", String(Math.round(Number(to.sampleRate))));
    if (to.bitrate != null && Number(to.bitrate) > 0) args.push("--bitrate", String(Math.round(Number(to.bitrate))));
    if (to.speed != null && Number.isFinite(Number(to.speed))) args.push("--speed", String(Math.max(0.5, Math.min(2.0, Number(to.speed)))));
    if (to.volume != null && Number.isFinite(Number(to.volume))) args.push("--volume", String(Math.max(0.1, Math.min(10, Number(to.volume)))));
    if (to.pitch != null && Number.isFinite(Number(to.pitch))) args.push("--pitch", String(Math.round(Math.max(-12, Math.min(12, Number(to.pitch))))));
    if (to.emotion) args.push("--emotion", String(to.emotion).trim());
    if (to.language) args.push("--language", String(to.language).trim());
    if (to.channels != null && (Number(to.channels) === 1 || Number(to.channels) === 2)) {
      args.push("--channels", String(Math.round(Number(to.channels))));
    }
    if (to.textNorm) args.push("--text-normalization");
    if (to.latexRead) args.push("--latex-read");
    if (to.enableSubtitle) args.push("--subtitles");
    for (const pr of splitListInput(to.pronunciation)) {
      if (pr.includes("/")) args.push("--pronunciation", pr);
    }
    const r = await runCli(bin, args, { timeoutMs: 180000, env: mmxEnv(), cliLabel: "mmx speech synthesize" });
    if (r.code !== 0) {
      throw new Error("MiniMax CLI 语音合成失败：" + String(r.stderr || r.stdout || `exit ${r.code}`).slice(0, 320));
    }
    if (!fs.existsSync(outPath)) {
      throw new Error("MiniMax CLI 执行完成但未生成音频文件");
    }
    const j = parseCliJson(r.stdout) || {};
    const out = { ok: true, path: outPath, bytes: fs.statSync(outPath).size, ext: format, model, voice: to.voice || "", provider: "MiniMax（CLI）" };
    if (j.subtitles || (j.data && j.data.subtitle_file)) out.subtitles = j.subtitles || j.data.subtitle_file;
    return out;
  }

  async function callVideo(spec, deps, helpers) {
    const bin = findBin();
    if (!bin) throw new Error("未安装 MiniMax 官方 CLI（mmx）");
    const destDir = ensureDestDir(deps, spec && spec.wfId);
    const outPath = path.join(destDir, `${sanitizeFileBase(spec && spec.outName)}_${Date.now().toString(36)}.mp4`);
    const vo = (spec && spec.videoOpts) || {};
    const media = helpers && typeof helpers.classifyVideoMedia === "function" ? helpers.classifyVideoMedia(spec) : {};
    const args = ["video", "generate", "--prompt", String((spec && spec.prompt) || ""), "--download", outPath, "--output", "json"];
    if (spec && spec.model) args.push("--model", String(spec.model));
    if (vo.resolution) args.push("--resolution", String(vo.resolution).toUpperCase().includes("768") || String(vo.resolution).toUpperCase().includes("720") ? "768P" : "2K");
    if (media.firstFrame) args.push("--image", pickLocalMediaPath(media.firstFrame));
    for (const img of media.refImages || []) args.push("--reference-image", pickLocalMediaPath(img));
    for (const vid of media.refVideos || []) args.push("--reference-video", pickLocalMediaPath(vid));
    const r = await runCli(bin, args, { timeoutMs: 900000, env: mmxEnv(), cliLabel: "mmx video generate" });
    if (r.code !== 0) throw new Error("MiniMax CLI 视频生成失败：" + String(r.stderr || r.stdout || `exit ${r.code}`).slice(0, 320));
    if (!fs.existsSync(outPath)) throw new Error("MiniMax CLI 视频完成但未找到本地文件");
    return { ok: true, path: outPath, bytes: fs.statSync(outPath).size, model: (spec && spec.model) || "MiniMax-H3", provider: "MiniMax（CLI）" };
  }

  async function callImage(spec, deps) {
    const bin = findBin();
    if (!bin) throw new Error("未安装 MiniMax 官方 CLI（mmx）");
    const destDir = ensureDestDir(deps, spec && spec.wfId);
    const since = Date.now();
    const args = ["image", "generate", "--prompt", String((spec && spec.prompt) || ""), "--out-dir", destDir, "--output", "json"];
    if (spec && spec.model) args.push("--model", String(spec.model));
    for (const img of (Array.isArray(spec && spec.images) ? spec.images : [])) args.push("--image", pickLocalMediaPath(img));
    const r = await runCli(bin, args, { timeoutMs: 600000, env: mmxEnv(), cliLabel: "mmx image generate" });
    if (r.code !== 0) throw new Error("MiniMax CLI 生图失败：" + String(r.stderr || r.stdout || `exit ${r.code}`).slice(0, 320));
    const outPath = findNewestFile(destDir, since, [".png", ".jpg", ".jpeg", ".webp"]);
    if (!outPath) throw new Error("MiniMax CLI 生图完成但未找到本地文件");
    return { ok: true, path: outPath, bytes: fs.statSync(outPath).size };
  }

  return { id: "mmx", findBin, installCli, getStatus, login, cancelLogin, logout, listVoices, callTts, callVideo, callImage };
}

/* ── 4. 腾讯云官方 CLI 适配器（tccli） ──────────────────────────────────────── */

function createTccliAdapter({ dataDir, openExternal }) {
  const pending = new Map();
  const statusCache = new Map();
  const findBin = () => findCliBinary("tccli", ["tccli"], dataDir);

  async function installCli() {
    const existing = findBin();
    if (existing) return { ok: true, installed: true, alreadyInstalled: true, bin: existing };
    const bin = await installPipCli("tccli", ["tccli"], dataDir);
    return { ok: true, installed: true, bin };
  }

  async function getStatus(provider) {
    const bin = findBin();
    const models = TCCLI_DEFAULT_TTS_MODELS.slice();
    const meta = models.map((id) => ({ id, name: id, kind: "tts", tts: true }));
    if (!bin) {
      return {
        ok: true,
        authMode: "cli",
        cliInstalled: false,
        canAutoInstall: true,
        loggedIn: false,
        channel: "cli",
        endpoint: "tccli",
        models,
        meta,
        hint: "点击「自动安装并登录」安装腾讯云官方 tccli 并查询账户余额（元）",
        updatedAt: Date.now(),
      };
    }
    const pid = String((provider && (provider.id || provider.providerId)) || "default");
    const cached = statusCache.get(pid);
    if (cached && !(provider && provider.refresh) && Date.now() - cached.at < 30000) return cached.st;

    const r = await runCli(bin, ["billing", "DescribeAccountBalance", "--output", "json"], { timeoutMs: 25000, cliLabel: "tccli" });
    if (r.code === 0) {
      const j = parseCliJson(r.stdout) || {};
      const credits = extractTccliCredits(j);
      const st = {
        ok: true,
        authMode: "cli",
        cliInstalled: true,
        canAutoInstall: true,
        loggedIn: true,
        channel: "cli",
        endpoint: bin,
        account: {
          name: (credits.raw && credits.raw.uin) ? "UIN " + maskHint(credits.raw.uin) : "腾讯云账号",
          tier: String((provider && provider.ttsRegion) || "ap-beijing"),
        },
        credits,
        models,
        meta,
        voiceCount: 7,
        message: "腾讯云 tccli 已就绪并同步现金余额",
        updatedAt: Date.now(),
      };
      statusCache.set(pid, { st, at: Date.now() });
      return st;
    }
    const credPath = path.join(os.homedir() || process.env.USERPROFILE || process.env.HOME || "", ".tccli", "default.credential");
    const hasLocalCred = (credPath && fs.existsSync(credPath)) || !!String(process.env.TENCENTCLOUD_SECRET_ID || "").trim();
    if (hasLocalCred) {
      const idRes = await runCli(bin, ["sts", "GetCallerIdentity", "--output", "json"], { timeoutMs: 20000, cliLabel: "tccli sts" });
      if (idRes.code === 0) {
        const idJson = parseCliJson(idRes.stdout) || {};
        const idRoot = (idJson && idJson.Response) || idJson || {};
        const acctId = idRoot.AccountId || idRoot.UserId || "";
        const st = {
          ok: true,
          authMode: "cli",
          cliInstalled: true,
          canAutoInstall: true,
          loggedIn: true,
          channel: "cli",
          endpoint: bin,
          account: {
            name: acctId ? "UIN " + maskHint(String(acctId)) : "腾讯云账号",
            tier: String((provider && provider.ttsRegion) || "ap-beijing"),
          },
          models,
          meta,
          voiceCount: 7,
          message: "腾讯云 tccli 已登录（当前账号无账单查询权限）",
          updatedAt: Date.now(),
        };
        statusCache.set(pid, { st, at: Date.now() });
        return st;
      }
    }
    return {
      ok: true,
      authMode: "cli",
      cliInstalled: true,
      canAutoInstall: true,
      loggedIn: false,
      channel: "cli",
      endpoint: bin,
      models,
      meta,
      message: "请点击「浏览器登录并接入」完成腾讯云官方 OAuth 授权",
      updatedAt: Date.now(),
    };
  }

  async function login(params) {
    let bin = findBin();
    if (!bin && !(params && params.autoInstall === false)) {
      const inst = await installCli();
      bin = inst.bin;
    }
    if (!bin) throw new Error("腾讯云 tccli 未安装");
    const pid = String((params && (params.providerId || params.id)) || "default");
    cancelLogin({ providerId: pid });
    const ac = new AbortController();
    pending.set(pid, ac);
    let opened = false;
    try {
      const ssoUrl = String((params && params.ssoUrl) || "").trim();
      let r;
      if (ssoUrl) {
        const cfgRes = await runCli(bin, ["sso", "configure", "--url", ssoUrl], {
          timeoutMs: 30000,
          signal: ac.signal,
          cliLabel: "tccli sso configure",
        });
        if (cfgRes.code !== 0) {
          throw new Error("腾讯云 SSO 配置失败：" + String(cfgRes.stderr || cfgRes.stdout || `exit ${cfgRes.code}`).slice(0, 260));
        }
        r = await runCli(bin, ["sso", "login"], {
          timeoutMs: 300000,
          signal: ac.signal,
          cliLabel: "tccli sso login",
          env: { PYTHONUNBUFFERED: "1" },
          onChunk: (ch) => {
            if (opened) return;
            firstUrlOpen((u) => {
              opened = true;
              try { Promise.resolve(openExternal(u)).catch(() => {}); } catch {}
            }, ch);
          },
        });
        const combined = String((r.stdout || "") + "\n" + (r.stderr || ""));
        if (r.code !== 0 || /尚未配置\s*sso\s*url/i.test(combined)) {
          throw new Error("腾讯云 SSO 登录失败：" + combined.slice(0, 260));
        }
      } else {
        // tccli/plugins/auth/login.py calls webbrowser.open(auth_url) internally;
        // do NOT invoke openExternal again to avoid opening duplicate browser tabs.
        r = await runCli(bin, ["auth", "login"], {
          timeoutMs: 300000,
          signal: ac.signal,
          cliLabel: "tccli auth login",
          env: { PYTHONUNBUFFERED: "1" },
        });
        if (r.code !== 0) {
          throw new Error("腾讯云 OAuth 登录失败：" + String(r.stderr || r.stdout || `exit ${r.code}`).slice(0, 260));
        }
      }
      statusCache.clear();
      const st = await getStatus(Object.assign({}, params, { refresh: true }));
      if (!st || !st.loggedIn) {
        const detail = String((r && (r.stderr || r.stdout)) || (st && st.message) || "").trim().slice(0, 240);
        throw new Error("腾讯云 CLI 登录未生效：" + (detail || "未检测到有效凭证"));
      }
      return st;
    } finally {
      pending.delete(pid);
    }
  }

  function cancelLogin(p) {
    const pid = String((p && (p.providerId || p.id)) || "default");
    const ac = pending.get(pid);
    if (ac) {
      pending.delete(pid);
      try { ac.abort(new Error("已取消腾讯云登录")); } catch {}
      return { ok: true, cancelled: true };
    }
    return { ok: true, cancelled: false };
  }

  async function logout(params) {
    const bin = findBin();
    if (bin) {
      try { await runCli(bin, ["auth", "logout"], { timeoutMs: 20000, cliLabel: "tccli" }); } catch {}
      try { await runCli(bin, ["sso", "logout"], { timeoutMs: 20000, cliLabel: "tccli" }); } catch {}
    }
    statusCache.clear();
    return await getStatus(Object.assign({}, params, { refresh: true }));
  }

  async function callTts(spec, deps) {
    const bin = findBin();
    if (!bin) throw new Error("未安装腾讯云 tccli，请在「设置 → 语音模型」点击「自动安装并登录」");
    const text = String((spec && spec.prompt) || (spec && spec.ttsOpts && spec.ttsOpts.text) || "").trim();
    if (!text) throw new Error("没有可合成的文本");
    const to = (spec && spec.ttsOpts) || {};
    const format = String(to.format || "mp3").toLowerCase() === "wav" ? "wav" : "mp3";
    const voiceType = Number.isFinite(Number(to.voice)) ? Math.round(Number(to.voice)) : 501000;
    const speed = to.speed != null && Number.isFinite(Number(to.speed)) ? Math.max(-2, Math.min(6, (Number(to.speed) - 1) * 4)) : 0;
    const volume = to.volume != null && Number.isFinite(Number(to.volume)) ? Math.max(-10, Math.min(10, (Number(to.volume) - 1) * 5)) : 0;
    const region = String((spec && spec.provider && spec.provider.ttsRegion) || "ap-beijing").trim() || "ap-beijing";
    const sessionId = crypto.randomUUID ? crypto.randomUUID() : String(Date.now());
    const args = [
      "tts", "TextToVoice",
      "--region", region,
      "--Text", text,
      "--SessionId", sessionId,
      "--ModelType", "1",
      "--VoiceType", String(voiceType),
      "--Speed", String(Number(speed.toFixed(2))),
      "--Volume", String(Number(volume.toFixed(2))),
      "--Codec", format,
      "--output", "json",
    ];
    if (to.sampleRate != null && [8000, 16000, 24000].includes(Math.round(Number(to.sampleRate)))) {
      args.push("--SampleRate", String(Math.round(Number(to.sampleRate))));
    }
    if (to.language != null && ["1", "2", "3"].includes(String(to.language))) {
      args.push("--PrimaryLanguage", String(to.language));
    }
    if (to.emotion) {
      args.push("--EmotionCategory", String(to.emotion).trim());
      const ei = Number(to.emotionScale);
      if (Number.isFinite(ei) && ei >= 50 && ei <= 200) {
        args.push("--EmotionIntensity", String(Math.round(ei)));
      }
    }
    if (to.fastVoiceType) args.push("--FastVoiceType", String(to.fastVoiceType).trim());
    if (to.segmentRate != null && ["0", "1", "2"].includes(String(to.segmentRate)) && Number(to.segmentRate) > 0) {
      args.push("--SegmentRate", String(Math.round(Number(to.segmentRate))));
    }
    if (to.enableSubtitle) args.push("--EnableSubtitle", "true");
    if (to.textNorm) args.push("--EnableLatex", "true");
    const r = await runCli(bin, args, { timeoutMs: 120000, cliLabel: "tccli tts TextToVoice" });
    if (r.code !== 0) {
      throw new Error("腾讯云 tccli 语音合成失败：" + String(r.stderr || r.stdout || `exit ${r.code}`).slice(0, 320));
    }
    const j = parseCliJson(r.stdout) || {};
    const respObj = (j && j.Response) || j || {};
    const audioB64 = String(respObj.Audio || "").trim();
    if (!audioB64) throw new Error("腾讯云 tccli 未返回有效 Audio Base64");
    const buf = Buffer.from(audioB64, "base64");
    const destDir = ensureDestDir(deps, spec && spec.wfId);
    const outPath = path.join(destDir, `${sanitizeFileBase(spec && spec.outName)}_${Date.now().toString(36)}.${format}`);
    fs.writeFileSync(outPath, buf);
    const out = { ok: true, path: outPath, bytes: buf.length, ext: format, model: (spec && spec.model) || "tencent-tts-llm", voice: String(voiceType), provider: "腾讯云（CLI）" };
    if (Array.isArray(respObj.Subtitles) && respObj.Subtitles.length) out.subtitles = respObj.Subtitles;
    return out;
  }

  return { id: "tccli", findBin, installCli, getStatus, login, cancelLogin, logout, callTts };
}

/* ── 统一 Hub 工厂 ──────────────────────────────────────────────────────────── */

function createCloudCliHub(opts) {
  const o = opts || {};
  const common = {
    dataDir: o.dataDir,
    openExternal: o.openExternal || (() => {}),
    onWarn: o.onWarn || (() => {}),
  };
  const bailian = createBailianAdapter(common);
  const ark = createArkAdapter(common);
  const mmx = createMmxAdapter(common);
  const tccli = createTccliAdapter(common);

  function ttsAdapterFor(providerOrType) {
    const isObj = providerOrType && typeof providerOrType === "object";
    const t = typeof providerOrType === "string"
      ? providerOrType.trim().toLowerCase()
      : String((providerOrType && providerOrType.type) || "").trim().toLowerCase();
    if (t === "tts_bailian" || t === "video_bailian_mcp") return bailian;
    if (t === "tts_volc") return ark;
    if (t === "video_jimeng_mcp") {
      if (isObj) {
        const ch = String(providerOrType.videoChannel || "").trim().toLowerCase();
        return ch === "ark_cli" ? ark : null;
      }
      return ark;
    }
    if (t === "tts_minimax_mcp" || t === "tts_minimax" || t === "video_minimax_mcp") return mmx;
    if (t === "tts_tencent") return tccli;
    return null;
  }

  function wrapVideoAdapter(providerType, adapter, label, fallbackModels) {
    return {
      providerType,
      getStatus: async (prov) => await adapter.getStatus(prov, "video"),
      installCli: async (params) => await adapter.installCli(params),
      login: async (params) => await adapter.login(Object.assign({}, params, { kindHint: "video" })),
      cancelLogin: (params) => adapter.cancelLogin(params),
      logout: async (params) => await adapter.logout(Object.assign({}, params, { kindHint: "video" })),
      validateSession: async (prov) => {
        const st = await adapter.getStatus(prov, "video");
        return { ok: !!st.loggedIn, error: st.loggedIn ? "" : (st.message || "未登录"), status: st };
      },
      listModels: async () => ({
        ok: true,
        models: fallbackModels.map((m) => m.id),
        meta: fallbackModels.slice(),
        endpoint: adapter.findBin() || label,
      }),
      listTasks: async () => ({ ok: true, tasks: [], total: 0, pageNo: 1, pageSize: 20, totalPage: 1 }),
      callVideo: async (spec, deps, helpers) => await adapter.callVideo(spec, deps, helpers),
      callImage: async (spec, deps) => await adapter.callImage(spec, deps),
      buildPreview: (spec) => ({
        ok: true,
        request: {
          method: `CLI (${label})`,
          url: adapter.findBin() || label,
          headers: {},
          multipart: null,
          body: { model: spec && spec.model, prompt: spec && spec.prompt, videoOpts: spec && spec.videoOpts },
        },
      }),
      buildImagePreview: (spec) => ({
        ok: true,
        request: {
          method: `CLI (${label} · 图像)`,
          url: adapter.findBin() || label,
          headers: {},
          multipart: null,
          body: { model: spec && spec.model, prompt: spec && spec.prompt },
        },
      }),
    };
  }

  const videoAdapters = {
    video_bailian_mcp: wrapVideoAdapter(
      "video_bailian_mcp",
      bailian,
      "bailian-cli (bl)",
      BAILIAN_DEFAULT_VIDEO_MODELS.concat(BAILIAN_DEFAULT_TTS_MODELS.map((id) => ({ id, name: id, kind: "tts", tts: true }))),
    ),
    video_minimax_mcp: wrapVideoAdapter(
      "video_minimax_mcp",
      mmx,
      "mmx-cli (mmx)",
      MMX_DEFAULT_VIDEO_MODELS.concat(MMX_DEFAULT_TTS_MODELS.map((id) => ({ id, name: id, kind: "tts", tts: true }))),
    ),
  };

  return {
    bailian,
    ark,
    mmx,
    tccli,
    ttsAdapterFor,
    getVideoAdapter: (type) => videoAdapters[String(type || "").trim()] || null,
    getTtsStatus: async (prov) => {
      const a = ttsAdapterFor(prov);
      return a ? await a.getStatus(prov, "tts") : null;
    },
    installTtsCli: async (params) => {
      const a = ttsAdapterFor((params && params.provider) || params);
      if (!a) return { ok: false, error: "该语音服务商暂无官方 CLI" };
      return await a.installCli(params);
    },
    loginTts: async (params) => {
      const p = (params && params.provider) || params || {};
      const a = ttsAdapterFor(p);
      if (!a) return { ok: false, error: "该语音服务商暂无官方 CLI" };
      return await a.login(Object.assign({}, p, params, { kindHint: "tts" }));
    },
    cancelTtsLogin: (params) => {
      const p = (params && params.provider) || params || {};
      const a = ttsAdapterFor(p);
      return a ? a.cancelLogin(Object.assign({}, p, params)) : { ok: true, cancelled: false };
    },
    logoutTts: async (params) => {
      const p = (params && params.provider) || params || {};
      const a = ttsAdapterFor(p);
      if (!a) return { ok: true, loggedIn: false };
      return await a.logout(Object.assign({}, p, params, { kindHint: "tts" }));
    },
    listTtsVoices: async (prov, model) => {
      const a = ttsAdapterFor(prov);
      if (!a || typeof a.listVoices !== "function") return null;
      return await a.listVoices(prov, model);
    },
    cloneTtsVoice: async (params) => {
      const p = (params && params.provider) || params || {};
      const a = ttsAdapterFor(p);
      if (!a || typeof a.cloneVoice !== "function") {
        throw new Error("当前语音服务商不支持 CLI 声音复刻");
      }
      return await a.cloneVoice(params || {});
    },
    designTtsVoice: async (params) => {
      const p = (params && params.provider) || params || {};
      const a = ttsAdapterFor(p);
      if (!a || typeof a.designVoice !== "function") {
        throw new Error("当前语音服务商不支持 CLI 声音设计");
      }
      return await a.designVoice(params || {});
    },
    callTts: async (spec, deps) => {
      const a = ttsAdapterFor(spec && spec.provider);
      if (!a) throw new Error("该语音服务商不支持官方 CLI 调用");
      return await a.callTts(spec, deps);
    },
  };
}

module.exports = {
  CLI_TTS_PROVIDER_TYPES,
  isCliTtsProviderType,
  BAILIAN_DEFAULT_VIDEO_MODELS,
  MMX_DEFAULT_VIDEO_MODELS,
  BAILIAN_DEFAULT_TTS_MODELS,
  ARK_DEFAULT_TTS_MODELS,
  MMX_DEFAULT_TTS_MODELS,
  TCCLI_DEFAULT_TTS_MODELS,
  SEED_AUDIO_TARGET_LANGUAGES,
  findCliBinary,
  parseCliJson,
  semitoneToPitchRatio,
  extractBailianCredits,
  extractArkCredits,
  extractMmxCredits,
  extractTccliCredits,
  createCloudCliHub,
};
