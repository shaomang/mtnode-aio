"use strict";

/**
 * codex-cli-agent.js
 * ─────────────────────────────────────────────────────────────────────────────
 * OpenAI Codex CLI (`@openai/codex` / `codex`) 独立 Agent 运行时适配器。
 *
 * 与 `dsh/main-dsh.js` 并列：复用 MTNode 自有的本地事件协议
 *   { reqId, type, data }
 * 通过主进程 `dsh:run` / `dsh:cancel` / `dsh:steer` / `dsh:pause` 分发层透明接入
 * 设置页默认模型、智能会话、画布助手、画布智能节点 (`agent_task` / `proc_text(agent)`)、
 * 开发节点与 MCP `mtnode_agent`。
 *
 * 两种鉴权模式：
 *   1. `api`（默认）：隔离 `CODEX_HOME = <dataDir>/codex-home` + `--ignore-user-config`，
 *      API Key 经 `MTNODE_CODEX_API_KEY` 注入，配置仅引用 `env_key`，
 *      固定 `wire_api = "responses"`（Codex CLI 0.171.0 已废弃 `chat`），支持自定义 Base URL。
 *   2. `cli_login`：复用本机 `codex login` 登录态；不覆盖 `CODEX_HOME`、
 *      不传 `--ignore-user-config`、不传 `--strict-config`（避开用户旧 config 字段报错）。
 *
 * 安全硬约束：
 *   - 托管 CLI 与隔离配置一律写入 `<dataDir>/cli-tools/codex` 与 `<dataDir>/codex-home`，
 *     严禁写入应用安装目录。
 *   - API Key 与 MCP Bearer Token 仅通过环境变量传递，绝不出现在 CLI 参数或日志里。
 *   - 零外部 npm 依赖，仅使用 Node 内置模块与 `./dsh-node.js`。
 */

const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawn, spawnSync } = require("child_process");
const { createInterface } = require("readline");
const { resolveDshNode } = require("./dsh-node.js");
const mirrors = require("./cn-mirrors.js");

const CODEX_DEFAULT_MODELS = Object.freeze([
  "gpt-6.3-astra",
  "gpt-6.2-astra",
  "gpt-6-astra",
  "gpt-6-luna",
  "gpt-6-sol",
  "gpt-5.4",
  "gpt-5.3-codex",
  "o3",
]);

const CODEX_EFFORT_LEVELS = Object.freeze([
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);

const CODEX_REASONING_SUMMARIES = new Set(["auto", "concise", "detailed", "none"]);
const CODEX_VERBOSITY_LEVELS = new Set(["low", "medium", "high"]);
const CODEX_WEB_SEARCH_MODES = new Set(["cached", "live", "disabled"]);

const CODEX_DEFAULT_BASE_URL = "https://api.openai.com/v1";
const CODEX_API_KEY_ENV = "MTNODE_CODEX_API_KEY";
const CODEX_MCP_TOKEN_ENV = "MTNODE_MCP_BEARER_TOKEN";
const CODEX_PROVIDER_ID = "mtnode_api";
const CODEX_PROXY_REQUIRED_ERROR =
  "OpenAI / Codex 账号登录通道需要经过代理：请先在「设置 → 网络 → 代理」启用可用海外代理后再登录或使用（中国境内无法直连 OpenAI / Codex，且直连存在账号风控风险）。";

let _scopedProxyMod = null;
function getScopedProxyMod() {
  if (!_scopedProxyMod) _scopedProxyMod = require("./scoped-proxy.js");
  return _scopedProxyMod;
}

/** 从配置中解析 Codex 账号登录通道的定向代理（兼容历史仅写 scopes: ["suno"] 的配置） */
function resolveCodexScopedProxy(config) {
  try {
    const sp = getScopedProxyMod();
    const direct = sp.proxyForScope(config, "codex");
    if (direct) return direct;
    const raw = config && config.scopedProxy && typeof config.scopedProxy === "object"
      ? config.scopedProxy
      : null;
    if (raw && raw.enabled && raw.url) {
      const rawScopes = raw.scopes;
      if (
        !Array.isArray(rawScopes) ||
        rawScopes.length === 0 ||
        (rawScopes.length === 1 && String(rawScopes[0] || "").trim().toLowerCase() === "suno")
      ) {
        return sp.proxyForScope(config, "suno");
      }
    }
    return null;
  } catch {
    return null;
  }
}

function normalizeProxyInput(proxyInput) {
  if (!proxyInput) return null;
  if (typeof proxyInput === "object" && proxyInput.ok && proxyInput.host && proxyInput.normalized) {
    return proxyInput;
  }
  const raw = typeof proxyInput === "string"
    ? proxyInput.trim()
    : proxyInput && typeof proxyInput.url === "string"
      ? proxyInput.url.trim()
      : "";
  if (!raw) return null;
  try {
    const sp = getScopedProxyMod();
    const parsed = sp.parseProxyUrl(raw);
    return parsed && parsed.ok ? parsed : null;
  } catch {
    return null;
  }
}

function proxyEnvUrlForCodex(proxyInput) {
  const p = normalizeProxyInput(proxyInput);
  if (!p) return "";
  if (p.scheme === "socks5:") {
    return "socks5h://" + p.normalized.slice("socks5://".length);
  }
  return p.normalized;
}

function mergeNoProxyList(existing) {
  const seen = new Set();
  const out = [];
  const add = (item) => {
    const s = String(item || "").trim();
    if (!s) return;
    const k = s.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    out.push(s);
  };
  for (const part of String(existing || "").split(",")) add(part);
  for (const loop of ["127.0.0.1", "localhost", "::1"]) add(loop);
  return out.join(",");
}

function applyCodexProxyEnv(env, proxyInput) {
  const cliUrl = proxyEnvUrlForCodex(proxyInput);
  if (!cliUrl) return "";
  env.HTTPS_PROXY = cliUrl;
  env.HTTP_PROXY = cliUrl;
  env.ALL_PROXY = cliUrl;
  env.https_proxy = cliUrl;
  env.http_proxy = cliUrl;
  env.all_proxy = cliUrl;
  const noProxy = mergeNoProxyList(env.NO_PROXY || env.no_proxy || "");
  env.NO_PROXY = noProxy;
  env.no_proxy = noProxy;
  return cliUrl;
}

function maskProxyForDisplay(proxyInput) {
  const p = normalizeProxyInput(proxyInput);
  if (!p) return "";
  try {
    const sp = getScopedProxyMod();
    return sp.maskProxyUrl(p.normalized);
  } catch {
    return "";
  }
}

function parseCodexLoginStatus(rawOutput, exitCode) {
  const raw = String(rawOutput || "").trim();
  if (exitCode === 0 && !/not logged in/i.test(raw)) {
    if (/api key configured/i.test(raw)) {
      return { loggedIn: true, chatgptLoggedIn: false, loginKind: "api_key" };
    }
    if (/logged in/i.test(raw)) {
      return { loggedIn: true, chatgptLoggedIn: true, loginKind: "chatgpt" };
    }
  }
  return { loggedIn: false, chatgptLoggedIn: false, loginKind: "none" };
}

/* 与 dsh/gateway/gateway.mjs 同口径：Agent 运行期间不使用 git */
const GIT_BAN_NOTE =
  "\n\n【全局约束 · 不使用 git】本次运行期间不得调用任何 git 命令，含 git status / diff / log 这类" +
  "只读子命令 —— 不要用 git 去判断「改了什么」。要看改动请重读文件或运行测试。";

/* ── 基础工具 ─────────────────────────────────────────────────────────────── */

function tomlStr(v) {
  return JSON.stringify(String(v == null ? "" : v));
}

function getBaseDataDir(dataDir) {
  return typeof dataDir === "function" ? String(dataDir() || "") : String(dataDir || "");
}

function codexManagedDir(dataDir) {
  const base = getBaseDataDir(dataDir);
  return base ? path.join(base, "cli-tools", "codex") : "";
}

function codexIsolatedHomeDir(dataDir) {
  const base = getBaseDataDir(dataDir);
  return base ? path.join(base, "codex-home") : "";
}

function isHttpUrl(s) {
  return /^https?:\/\//i.test(String(s || "").trim());
}

function isFile(p) {
  try {
    return !!p && fs.existsSync(p) && fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/** 若命中 npm shim（codex.cmd / codex.bat），优先解出同目录的 `@openai/codex/bin/codex.js` */
function unwrapCodexJsFromShim(candidate) {
  if (!candidate) return candidate;
  const low = candidate.toLowerCase();
  if (low.endsWith(".js") || low.endsWith(".mjs") || low.endsWith(".cjs")) return candidate;
  if (process.platform === "win32" && (low.endsWith(".cmd") || low.endsWith(".bat") || low.endsWith(".ps1"))) {
    const dir = path.dirname(candidate);
    const js = path.join(dir, "node_modules", "@openai", "codex", "bin", "codex.js");
    if (isFile(js)) return js;
  }
  return candidate;
}

/**
 * 查找 Codex CLI 可执行入口（优先 `.js` 入口以直用真 Node 启动，避免 Windows `.cmd` 闪窗）。
 * 优先级：显式 `codexBin` / `MTNODE_CODEX_BIN` → 托管目录 `<dataDir>/cli-tools/codex` → 全局/PATH。
 * 若显式 `codexBin` 是 URL 或不存在，记录 `invalidExplicit` 但继续回退托管目录/PATH，绝不卡死探测与安装。
 */
function findCodexBinaryDetailed(opts) {
  const o = opts || {};
  const explicit = String(o.codexBin || process.env.MTNODE_CODEX_BIN || "").trim();
  let invalidExplicit = "";
  if (explicit) {
    if (!isHttpUrl(explicit) && isFile(explicit)) {
      return { bin: unwrapCodexJsFromShim(explicit), source: "custom", invalidExplicit: "" };
    }
    invalidExplicit = explicit;
  }

  const managedDir = codexManagedDir(o.dataDir);
  if (managedDir) {
    const managedJs = path.join(managedDir, "node_modules", "@openai", "codex", "bin", "codex.js");
    if (isFile(managedJs)) return { bin: managedJs, source: "managed", invalidExplicit };
    const managedBin = path.join(
      managedDir,
      "node_modules",
      ".bin",
      process.platform === "win32" ? "codex.cmd" : "codex",
    );
    if (isFile(managedBin)) return { bin: unwrapCodexJsFromShim(managedBin), source: "managed", invalidExplicit };
  }

  const dirs = [];
  const home = os.homedir() || process.env.USERPROFILE || process.env.HOME || "";
  if (process.env.PATH) dirs.push(...process.env.PATH.split(path.delimiter));
  if (process.platform === "win32") {
    if (process.env.NVM_SYMLINK) dirs.push(process.env.NVM_SYMLINK);
    if (process.env.APPDATA) dirs.push(path.join(process.env.APPDATA, "npm"));
    if (process.env.ProgramFiles) dirs.push(path.join(process.env.ProgramFiles, "nodejs"));
    if (process.env.LOCALAPPDATA) {
      dirs.push(path.join(process.env.LOCALAPPDATA, "Programs", "nodejs"));
      dirs.push(path.join(process.env.LOCALAPPDATA, "codex", "bin"));
    }
  }
  if (home) {
    dirs.push(path.join(home, ".local", "bin"), path.join(home, "bin"));
  }

  const names = process.platform === "win32" ? ["codex.exe", "codex.cmd", "codex.bat", "codex"] : ["codex"];
  for (const d of dirs) {
    if (!d) continue;
    for (const n of names) {
      const cand = path.join(d, n);
      if (isFile(cand)) return { bin: unwrapCodexJsFromShim(cand), source: "path", invalidExplicit };
    }
  }
  return { bin: "", source: "", invalidExplicit };
}

function findCodexBinary(opts) {
  return findCodexBinaryDetailed(opts).bin;
}

function findNodeForCodex(dataDir, log) {
  try {
    const info = resolveDshNode({ dataDir: getBaseDataDir(dataDir), log });
    if (info && info.bin && !info.electron && !info.fallback) {
      return { cmd: info.bin, electron: false };
    }
  } catch {}
  if (process.platform === "win32") {
    const dirs = [];
    if (process.env.NVM_SYMLINK) dirs.push(process.env.NVM_SYMLINK);
    if (process.env.PATH) dirs.push(...process.env.PATH.split(path.delimiter));
    if (process.env.ProgramFiles) dirs.push(path.join(process.env.ProgramFiles, "nodejs"));
    for (const d of dirs) {
      if (!d) continue;
      const cand = path.join(d, "node.exe");
      if (isFile(cand)) return { cmd: cand, electron: false };
    }
  }
  return { cmd: process.execPath, electron: !!(process.versions && process.versions.electron) };
}

function findNpmCliJs(dataDir) {
  const dirs = [];
  const base = getBaseDataDir(dataDir);
  if (base) dirs.push(path.join(base, "node-runtime"));
  if (process.env.NVM_SYMLINK) dirs.push(process.env.NVM_SYMLINK);
  if (process.env.PATH) dirs.push(...process.env.PATH.split(path.delimiter));
  if (process.env.ProgramFiles) dirs.push(path.join(process.env.ProgramFiles, "nodejs"));
  for (const d of dirs) {
    if (!d) continue;
    const cand = path.join(d, "node_modules", "npm", "bin", "npm-cli.js");
    if (isFile(cand)) return cand;
  }
  return "";
}

function spawnSpecForCodex(bin, codexArgs, opts) {
  const o = opts || {};
  const isJs = /\.(mjs|cjs|js)$/i.test(String(bin || ""));
  const env = Object.assign({}, process.env, o.env || {});
  delete env.NODE_OPTIONS;
  if (isJs) {
    const node = findNodeForCodex(o.dataDir, o.log);
    if (node.electron) env.ELECTRON_RUN_AS_NODE = "1";
    else delete env.ELECTRON_RUN_AS_NODE;
    return {
      cmd: node.cmd,
      args: [bin, ...codexArgs],
      shell: false,
      env,
    };
  }
  const useShell = process.platform === "win32" && /\.(cmd|bat)$/i.test(String(bin || ""));
  return {
    cmd: bin,
    args: codexArgs,
    shell: useShell,
    env,
  };
}

function killProcessTree(child) {
  if (!child) return;
  try {
    if (process.platform === "win32" && child.pid) {
      spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
      return;
    }
  } catch {}
  try { child.kill("SIGTERM"); } catch {}
}

/* ── CLI 状态探测与托管安装 ────────────────────────────────────────────────── */

function codexCliStatusSync(opts) {
  const o = opts || {};
  const dataDir = getBaseDataDir(o.dataDir);
  const found = findCodexBinaryDetailed({ dataDir, codexBin: o.codexBin });
  const bin = found.bin;
  const managedDir = codexManagedDir(dataDir);
  const codexHome = codexIsolatedHomeDir(dataDir);
  const proxy = normalizeProxyInput(o.proxy);
  const proxyConfigured = !!proxy;
  const proxyMaskedUrl = proxy ? maskProxyForDisplay(proxy) : "";
  if (!bin) {
    return {
      ok: true,
      installed: false,
      bin: "",
      source: "",
      invalidCodexBin: found.invalidExplicit || "",
      version: "",
      loggedIn: false,
      chatgptLoggedIn: false,
      loginKind: "none",
      loginStatus: "",
      proxyConfigured,
      proxyMaskedUrl,
      managedDir,
      codexHome,
    };
  }
  let version = "";
  let loginInfo = { loggedIn: false, chatgptLoggedIn: false, loginKind: "none" };
  let loginStatus = "";
  let versionError = "";
  try {
    const sp = spawnSpecForCodex(bin, ["--version"], { dataDir });
    const r = spawnSync(sp.cmd, sp.args, {
      encoding: "utf8",
      timeout: 8000,
      windowsHide: true,
      shell: sp.shell,
      env: sp.env,
    });
    const out = String(r.stdout || r.stderr || "").trim();
    if (r.status === 0 && out) version = out.split(/\r?\n/)[0].trim();
    else versionError = String(r.stderr || r.stdout || (r.error && r.error.message) || `exit ${r.status}`).trim().slice(0, 260);
  } catch (e) {
    versionError = String((e && e.message) || e).slice(0, 260);
  }
  try {
    const sp = spawnSpecForCodex(bin, ["login", "status"], { dataDir });
    delete sp.env.OPENAI_API_KEY;
    delete sp.env.CODEX_API_KEY;
    const r = spawnSync(sp.cmd, sp.args, {
      encoding: "utf8",
      timeout: 8000,
      windowsHide: true,
      shell: sp.shell,
      env: sp.env,
    });
    const raw = String((r.stdout || "") + "\n" + (r.stderr || "")).trim();
    const first = raw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0] || "";
    loginStatus = first.slice(0, 160);
    loginInfo = parseCodexLoginStatus(raw, r.status);
  } catch {}
  return {
    ok: true,
    installed: true,
    bin,
    source: found.source,
    invalidCodexBin: found.invalidExplicit || "",
    version,
    ...(versionError ? { versionError } : {}),
    loggedIn: loginInfo.loggedIn,
    chatgptLoggedIn: loginInfo.chatgptLoggedIn,
    loginKind: loginInfo.loginKind,
    loginStatus,
    proxyConfigured,
    proxyMaskedUrl,
    managedDir,
    codexHome,
  };
}

async function codexCliStatus(opts) {
  return codexCliStatusSync(opts);
}

function npmRegistriesForCodex() {
  const list = [];
  const push = (u) => {
    const s = String(u || "").trim().replace(/\/+$/, "");
    if (s && !list.includes(s)) list.push(s);
  };
  if (process.env.MTNODE_NPM_REGISTRY) push(process.env.MTNODE_NPM_REGISTRY);
  if (mirrors && mirrors.NPM_REGISTRY) push(mirrors.NPM_REGISTRY);
  if (mirrors && mirrors.NPM_OFFICIAL) push(mirrors.NPM_OFFICIAL);
  if (!list.length) push("https://registry.npmjs.org");
  return list;
}

function ensureManagedPackageJson(targetDir) {
  const pkgPath = path.join(targetDir, "package.json");
  if (isFile(pkgPath)) return;
  fs.writeFileSync(
    pkgPath,
    JSON.stringify({ name: "mtnode-codex-cli", private: true, version: "1.0.0" }, null, 2) + "\n",
    "utf8",
  );
}

function runNpmInstallOnce(cmd, args, env, useShell) {
  return new Promise((resolve) => {
    let settled = false;
    let out = "";
    let err = "";
    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    let child;
    try {
      child = spawn(cmd, args, {
        shell: useShell,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
        env,
      });
    } catch (e) {
      return finish({ ok: false, error: "启动 npm 失败：" + ((e && e.message) || String(e)) });
    }
    const timer = setTimeout(() => {
      killProcessTree(child);
      finish({ ok: false, error: "安装 @openai/codex 超时（300s）" });
    }, 300000);
    child.stdout.on("data", (d) => { out = (out + d.toString("utf8")).slice(-2000); });
    child.stderr.on("data", (d) => { err = (err + d.toString("utf8")).slice(-2000); });
    child.on("error", (e) => {
      clearTimeout(timer);
      finish({ ok: false, error: "安装 @openai/codex 失败：" + ((e && e.message) || String(e)) });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        return finish({
          ok: false,
          error: String(err || out || `exit ${code}`).trim().slice(0, 320),
        });
      }
      finish({ ok: true });
    });
  });
}

async function installCodexCli(opts) {
  const o = opts || {};
  const dataDir = getBaseDataDir(o.dataDir);
  const log = typeof o.log === "function" ? o.log : () => {};
  const targetDir = codexManagedDir(dataDir);
  if (!targetDir) {
    return { ok: false, error: "缺少应用数据目录，无法安装 Codex CLI" };
  }
  fs.mkdirSync(targetDir, { recursive: true });
  try { ensureManagedPackageJson(targetDir); } catch {}
  const npmCliJs = process.platform === "win32" ? findNpmCliJs(dataDir) : "";
  const node = npmCliJs ? findNodeForCodex(dataDir, log) : null;
  const cmd = npmCliJs ? node.cmd : process.platform === "win32" ? "npm.cmd" : "npm";
  const baseNpmArgs = [
    "install",
    "--prefix",
    targetDir,
    "--include=optional",
    "--no-audit",
    "--no-fund",
    "--loglevel=error",
    "@openai/codex@latest",
  ];
  const baseArgs = npmCliJs ? [npmCliJs, ...baseNpmArgs] : baseNpmArgs;
  const baseEnv = Object.assign({}, process.env);
  delete baseEnv.NODE_OPTIONS;
  if (npmCliJs && node.electron) baseEnv.ELECTRON_RUN_AS_NODE = "1";
  else delete baseEnv.ELECTRON_RUN_AS_NODE;

  const registries = npmRegistriesForCodex();
  let lastErr = "";
  for (let i = 0; i < registries.length; i++) {
    const reg = registries[i];
    const env = Object.assign({}, baseEnv, {
      npm_config_registry: reg,
      NPM_CONFIG_REGISTRY: reg,
    });
    log(`[codex-cli] 开始安装 @openai/codex@latest（源 ${i + 1}/${registries.length}: ${reg}） → ${targetDir}`);
    const r = await runNpmInstallOnce(cmd, baseArgs, env, !npmCliJs && process.platform === "win32");
    if (r.ok) {
      lastErr = "";
      break;
    }
    lastErr = r.error || "npm install 失败";
    log(`[codex-cli] 源 ${reg} 安装失败：${lastErr}`);
  }
  if (lastErr) {
    return { ok: false, error: "安装 @openai/codex 失败：" + lastErr };
  }
  /* 仅校验托管目录与系统可用性，绝不被无效的显式 codexBin 干扰 */
  const st = codexCliStatusSync({ dataDir });
  if (!st.installed) {
    return { ok: false, error: "已完成 npm 安装，但未检测到 @openai/codex 可执行文件" };
  }
  if (!st.version) {
    return {
      ok: false,
      error: "已下载 @openai/codex，但可执行自检失败：" + (st.versionError || "原生二进制无法启动，请重试或检查杀软拦截"),
    };
  }
  log("[codex-cli] 安装完成：" + st.version + " · " + st.bin);
  return st;
}

/* ── 纯函数：解析配置与构造 codex exec 参数 ───────────────────────────────── */

function resolveCodexConfig(params) {
  const p = params && typeof params === "object" ? params : {};
  const explicit = p.codexConfig && typeof p.codexConfig === "object" ? p.codexConfig : null;
  const provRoute = String(p.provider || "").trim();
  const routeId = provRoute.startsWith("mtnode_") ? provRoute.slice(7) : provRoute;
  const list = Array.isArray(p.mtnodeProviders) ? p.mtnodeProviders : [];
  const card = list.find((x) => x && (String(x.route || "") === routeId || String(x.route || "") === provRoute)) || null;

  const authModeRaw = String((explicit && explicit.authMode) || (card && card.authMode) || "api")
    .trim()
    .toLowerCase();
  const authMode = authModeRaw === "cli_login" ? "cli_login" : "api";
  const baseUrlRaw = String(
    (explicit && explicit.baseUrl) || (card && card.baseUrl) || p.baseUrl || CODEX_DEFAULT_BASE_URL,
  ).trim().replace(/\/+$/, "");
  const baseUrl = baseUrlRaw || CODEX_DEFAULT_BASE_URL;
  const apiKey = String(
    (explicit && explicit.apiKey) || (card && card.apiKey) || p.apiKey || "",
  ).trim();
  const rawBin = String(
    (explicit && explicit.codexBin) || (card && card.codexBin) || "",
  ).trim();
  const codexBin = isHttpUrl(rawBin) ? "" : rawBin;
  const rsRaw = String(
    (explicit && explicit.reasoningSummary) || (card && card.codexReasoningSummary) || "auto",
  ).trim().toLowerCase();
  const reasoningSummary = CODEX_REASONING_SUMMARIES.has(rsRaw) ? rsRaw : "auto";
  const vbRaw = String(
    (explicit && explicit.verbosity) || (card && card.codexVerbosity) || "",
  ).trim().toLowerCase();
  const verbosity = CODEX_VERBOSITY_LEVELS.has(vbRaw) ? vbRaw : "";
  const wsRaw = String(
    (explicit && explicit.webSearch) || (card && card.codexWebSearch) || "cached",
  ).trim().toLowerCase();
  const webSearch = CODEX_WEB_SEARCH_MODES.has(wsRaw) ? wsRaw : "cached";
  return { authMode, baseUrl, apiKey, codexBin, reasoningSummary, verbosity, webSearch };
}

function mapEffortToCodex(effort) {
  const raw = String(effort || "").trim().toLowerCase();
  if (raw === "off" || raw === "none" || raw === "无") return "none";
  if (raw === "minimal" || raw === "low" || raw === "medium" || raw === "high" || raw === "xhigh" || raw === "max") {
    return raw;
  }
  return "high";
}

function mapPermissionToCodex(preset) {
  const raw = String(preset || "").trim().toLowerCase();
  if (raw === "read-only" || raw === "bongochat") {
    return { sandbox: "read-only", bypass: false };
  }
  if (raw === "danger-full-access" || raw === "mtnode-super-ask") {
    return { sandbox: "danger-full-access", bypass: true };
  }
  return { sandbox: "workspace-write", bypass: false };
}

function isCodexThreadId(sid) {
  const s = String(sid || "").trim();
  if (!s) return false;
  /* DSH 自铸会话 id 以 session- 开头，不可传给 codex exec resume */
  if (s.startsWith("session-")) return false;
  return /^[A-Za-z0-9][A-Za-z0-9._-]{5,127}$/.test(s);
}

/**
 * 纯函数：根据 MTNode `runParams` 构造 `codex exec` / `codex exec resume` 的完整启动参数与环境变量。
 * API Key / MCP Token 只放 `env`，绝不放 `args`。
 */
function buildCodexExecSpec(params, opts) {
  const p = params && typeof params === "object" ? params : {};
  const o = opts && typeof opts === "object" ? opts : {};
  const dataDir = getBaseDataDir(o.dataDir);
  const cfg = resolveCodexConfig(p);
  const baseEnv = o.baseEnv && typeof o.baseEnv === "object" ? o.baseEnv : process.env;
  const env = Object.assign({}, baseEnv);
  delete env.NODE_OPTIONS;

  if (cfg.authMode === "api" && !cfg.apiKey) {
    throw new Error("Codex CLI API 模式缺少 API Key，请在「设置 · 提供商配置」填写，或切换为「复用本机 codex login」模式");
  }

  const workspace = String(p.workspace || "").trim() || process.cwd();
  const model = String(p.model || "").trim() || CODEX_DEFAULT_MODELS[0];
  const provider = String(p.provider || "mtnode_openai-codex-cli").trim();
  const resumeRaw = String(p.resumeSession || "").trim();
  const resumed = isCodexThreadId(resumeRaw);
  const args = resumed ? ["exec", "resume"] : ["exec"];

  const perm = mapPermissionToCodex(p.permissionPreset);
  if (resumed) {
    if (perm.bypass) {
      args.push("--dangerously-bypass-approvals-and-sandbox");
    } else {
      args.push("-c", `sandbox_mode=${tomlStr(perm.sandbox)}`);
    }
  } else {
    args.push("-C", workspace);
    if (perm.bypass) {
      args.push("--dangerously-bypass-approvals-and-sandbox");
    } else {
      args.push("-s", perm.sandbox);
    }
  }

  args.push("--skip-git-repo-check", "--json", "-m", model);

  let codexHome = "";
  let appliedProxy = null;
  if (cfg.authMode === "api") {
    codexHome = codexIsolatedHomeDir(dataDir);
    if (codexHome) env.CODEX_HOME = codexHome;
    env[CODEX_API_KEY_ENV] = cfg.apiKey;
    delete env.OPENAI_API_KEY;
    delete env.CODEX_API_KEY;
    args.push(
      "--ignore-user-config",
      "-c", `model_provider=${tomlStr(CODEX_PROVIDER_ID)}`,
      "-c", `model_providers.${CODEX_PROVIDER_ID}.name="MTNode API"`,
      "-c", `model_providers.${CODEX_PROVIDER_ID}.base_url=${tomlStr(cfg.baseUrl)}`,
      "-c", `model_providers.${CODEX_PROVIDER_ID}.env_key=${tomlStr(CODEX_API_KEY_ENV)}`,
      "-c", `model_providers.${CODEX_PROVIDER_ID}.wire_api="responses"`,
    );
  } else {
    delete env.OPENAI_API_KEY;
    delete env.CODEX_API_KEY;
    const proxy = normalizeProxyInput(o.proxy);
    if (o.requireProxy && !proxy) {
      throw new Error(CODEX_PROXY_REQUIRED_ERROR);
    }
    if (proxy) {
      applyCodexProxyEnv(env, proxy);
      appliedProxy = proxy;
    }
  }

  const codexEffort = mapEffortToCodex(p.effort);
  args.push("-c", `model_reasoning_effort=${tomlStr(codexEffort)}`);
  args.push("-c", `model_reasoning_summary=${tomlStr(cfg.reasoningSummary)}`);
  const webSearchMode = p.pure ? "disabled" : cfg.webSearch;
  args.push("-c", `web_search=${tomlStr(webSearchMode)}`);
  if (cfg.verbosity) {
    args.push("-c", `model_verbosity=${tomlStr(cfg.verbosity)}`);
  }

  const mcpEp = o.mcpEndpoint && typeof o.mcpEndpoint === "object" ? o.mcpEndpoint : null;
  const allowMcp = !p.pure && !p.chatBare && !p.noCanvas && !!(mcpEp && mcpEp.url && mcpEp.token);
  if (allowMcp) {
    env[CODEX_MCP_TOKEN_ENV] = String(mcpEp.token);
    args.push(
      "-c", `mcp_servers.mtnode.url=${tomlStr(String(mcpEp.url))}`,
      "-c", `mcp_servers.mtnode.bearer_token_env_var=${tomlStr(CODEX_MCP_TOKEN_ENV)}`,
    );
  }

  const images = Array.isArray(p.images) ? p.images : [];
  for (const img of images) {
    const imgPath = String(img || "").trim();
    if (imgPath) args.push("-i", imgPath);
  }

  if (resumed) {
    args.push(resumeRaw, "-");
  } else {
    args.push("-");
  }

  const inputText = String(p.input == null ? "" : p.input);
  let stdinText = inputText;
  if (!p.pure) {
    const sysParts = [];
    const hostPersona = String(p.hostPersona || "").trim();
    const sysPrompt = String(p.systemPrompt || "").trim();
    if (hostPersona) sysParts.push(hostPersona);
    if (sysPrompt) sysParts.push(sysPrompt);
    const presetRaw = String(p.preset || "").trim().toLowerCase();
    const gitNote = presetRaw && presetRaw !== "bongochat" && presetRaw !== "pure" ? GIT_BAN_NOTE : "";
    const sysAll = (sysParts.join("\n\n") + gitNote).trim();
    if (sysAll) {
      stdinText = `【系统设定】\n${sysAll}\n\n【内容】\n${inputText}`;
    }
  }

  return {
    args,
    env,
    cwd: workspace,
    stdinText,
    model,
    provider,
    authMode: cfg.authMode,
    baseUrl: cfg.baseUrl,
    codexBin: cfg.codexBin,
    codexHome,
    codexEffort,
    reasoningSummary: cfg.reasoningSummary,
    verbosity: cfg.verbosity,
    webSearch: webSearchMode,
    proxyConfigured: cfg.authMode === "cli_login" && !!appliedProxy,
    proxyMaskedUrl: cfg.authMode === "cli_login" && appliedProxy ? maskProxyForDisplay(appliedProxy) : "",
    resumed,
    resumeSession: resumed ? resumeRaw : "",
  };
}

/* ── 纯函数：Codex exec --json 事件流 → MTNode 本地事件 ────────────────────── */

function formatToolArgs(item) {
  if (!item || typeof item !== "object") return "";
  switch (item.type) {
    case "command_execution":
      return JSON.stringify({ command: String(item.command || "") });
    case "mcp_tool_call":
      return JSON.stringify(item.arguments != null ? item.arguments : {});
    case "file_change":
      return JSON.stringify({ changes: Array.isArray(item.changes) ? item.changes : [] });
    case "web_search":
      return JSON.stringify({ query: String(item.query || "") });
    case "todo_list":
      return JSON.stringify({ items: Array.isArray(item.items) ? item.items : [] });
    default:
      return "";
  }
}

function toolNameOfItem(item) {
  if (!item || typeof item !== "object") return "tool";
  switch (item.type) {
    case "command_execution":
      return "shell";
    case "mcp_tool_call": {
      const server = String(item.server || "").trim();
      const tool = String(item.tool || item.name || "").trim();
      if (tool) return server && server !== "mtnode" ? `${server}.${tool}` : tool;
      return server || "mcp";
    }
    case "file_change":
      return "file_change";
    case "web_search":
      return "web_search";
    case "todo_list":
      return "todo_write";
    default:
      return String(item.type || "tool");
  }
}

function toolResultOutputOf(item) {
  if (!item || typeof item !== "object") return { content: [], error: null };
  const isErr = item.status === "failed" || item.status === "error" || (item.exit_code != null && Number(item.exit_code) !== 0);
  if (item.type === "command_execution") {
    const out = String(item.aggregated_output || item.output || "");
    const errText = item.error
      ? String(typeof item.error === "string" ? item.error : item.error.message || JSON.stringify(item.error))
      : isErr && item.exit_code != null
        ? `exit code ${item.exit_code}`
        : null;
    return {
      content: out ? [{ type: "text", text: out }] : [],
      error: errText,
    };
  }
  if (item.type === "mcp_tool_call") {
    const res = item.result;
    let content = [];
    if (res && Array.isArray(res.content)) content = res.content;
    else if (res != null) content = [{ type: "text", text: typeof res === "string" ? res : JSON.stringify(res) }];
    const errText = item.error
      ? String(typeof item.error === "string" ? item.error : item.error.message || JSON.stringify(item.error))
      : null;
    return { content, error: errText };
  }
  if (item.type === "file_change") {
    const changes = Array.isArray(item.changes) ? item.changes : [];
    const summary = changes.map((c) => `${c.kind || "update"} ${c.path || ""}`.trim()).join("\n");
    return {
      content: summary ? [{ type: "text", text: summary }] : [],
      error: item.error ? String(item.error.message || item.error) : null,
    };
  }
  if (item.type === "web_search") {
    const text = String(item.result || item.query || "");
    return { content: text ? [{ type: "text", text }] : [], error: null };
  }
  if (item.type === "todo_list") {
    const items = Array.isArray(item.items) ? item.items : [];
    return { content: [{ type: "text", text: JSON.stringify(items) }], error: null };
  }
  return { content: [], error: null };
}

function normalizeCodexErrorMessage(raw, resumed, resumeSession) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (
    resumed &&
    /(?:thread|session|rollout).*(?:not found|missing|does not exist|no such|invalid|unknown)/i.test(s)
  ) {
    return `RESUME_UNAVAILABLE: Codex 会话 ${resumeSession || ""} 无法续接（${s.slice(0, 260)}）`;
  }
  return s.slice(0, 800);
}

/**
 * 创建一个 Codex JSONL 事件翻译器实例（每次 run 一个）。
 * emit(type, data) 接收 MTNode 本地事件，字段与 dsh/gateway/gateway.mjs 同形。
 */
function createCodexEventTranslator(opts) {
  const o = opts || {};
  const emit = typeof o.emit === "function" ? o.emit : () => {};
  const provider = String(o.provider || "mtnode_openai-codex-cli");
  const model = String(o.model || CODEX_DEFAULT_MODELS[0]);
  const resumed = !!o.resumed;
  const resumeSession = String(o.resumeSession || "");

  let sessionId = resumeSession;
  let finalResponse = "";
  let itemIdx = 0;
  let turnStartAt = 0;
  let firstTokenAt = 0;
  const startedAt = Date.now();
  const seenText = new Map();       // itemId -> 已发送文本前缀
  const seenItemIdx = new Map();    // itemId -> 序号
  const startedTools = new Map();   // itemId -> { startedAt, name }
  const stats = {
    turns: 0,
    steps: 0,
    llmMs: 0,
    toolMs: 0,
    firstTokenMs: [],
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    subagents: 0,
    jobs: 0,
    tools: [],
    contextWindow: 0,
    startedAt,
    endedAt: 0,
    wallMs: 0,
  };
  const bucket = {
    provider,
    model,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    calls: 0,
    steps: 0,
    llmMs: 0,
    toolMs: 0,
    ttftMs: 0,
    ttftSamples: 0,
    prefillTokens: 0,
    genMs: 0,
  };

  function idxOf(id) {
    if (!seenItemIdx.has(id)) seenItemIdx.set(id, itemIdx++);
    return seenItemIdx.get(id);
  }

  function emitDelta(evType, id, fullText) {
    const text = String(fullText == null ? "" : fullText);
    if (!text) return;
    const prev = seenText.get(id) || "";
    if (text === prev) return;
    const delta = text.startsWith(prev) ? text.slice(prev.length) : text;
    if (!delta) return;
    seenText.set(id, text);
    if (!firstTokenAt && turnStartAt) {
      firstTokenAt = Date.now();
      const ttft = Math.max(0, firstTokenAt - turnStartAt);
      stats.firstTokenMs.push(ttft);
      bucket.ttftMs += ttft;
      bucket.ttftSamples += 1;
    }
    emit(evType, {
      text: delta,
      turn: stats.turns || 1,
      step: stats.steps || 1,
      index: idxOf(id),
    });
  }

  function feed(ev) {
    if (!ev || typeof ev !== "object") return;
    const now = Date.now();
    switch (ev.type) {
      case "thread.started": {
        const tid = String(ev.thread_id || ev.threadId || "").trim();
        if (tid) {
          sessionId = tid;
          emit("session", { sessionId: tid, resumed });
        }
        break;
      }
      case "turn.started": {
        stats.turns += 1;
        stats.steps += 1;
        bucket.steps += 1;
        turnStartAt = now;
        firstTokenAt = 0;
        emit("status", { state: "running" });
        break;
      }
      case "item.started":
      case "item.updated":
      case "item.completed": {
        const item = ev.item;
        if (!item || typeof item !== "object") break;
        const id = String(item.id || `item_${itemIdx}`);
        const isDone = ev.type === "item.completed";
        if (item.type === "reasoning") {
          const txt = typeof item.text === "string"
            ? item.text
            : Array.isArray(item.summary)
              ? item.summary.map((x) => (typeof x === "string" ? x : (x && x.text) || "")).join("\n")
              : "";
          emitDelta("reasoning", id, txt);
          break;
        }
        if (item.type === "agent_message") {
          const txt = typeof item.text === "string"
            ? item.text
            : Array.isArray(item.content)
              ? item.content.map((b) => (b && typeof b.text === "string" ? b.text : "")).join("")
              : "";
          emitDelta("text", id, txt);
          if (isDone) {
            if (txt) finalResponse = txt;
            emit("say-end", {
              turn: stats.turns || 1,
              step: stats.steps || 1,
              index: idxOf(id),
            });
          }
          break;
        }
        if (
          item.type === "command_execution" ||
          item.type === "mcp_tool_call" ||
          item.type === "file_change" ||
          item.type === "web_search" ||
          item.type === "todo_list"
        ) {
          const name = toolNameOfItem(item);
          if (!startedTools.has(id)) {
            startedTools.set(id, { startedAt: now, name });
            stats.tools.push({ name, at: now });
            emit("tool", {
              callId: id,
              turn: stats.turns || 1,
              step: stats.steps || 1,
              name,
              args: formatToolArgs(item),
            });
          }
          if (isDone) {
            const st = startedTools.get(id);
            const dur = st ? Math.max(0, now - st.startedAt) : 0;
            stats.toolMs += dur;
            bucket.toolMs += dur;
            const res = toolResultOutputOf(item);
            emit("tool-result", {
              callId: id,
              name,
              turn: stats.turns || 1,
              step: stats.steps || 1,
              content: res.content,
              error: res.error,
            });
          }
        }
        break;
      }
      case "turn.completed": {
        const u = ev.usage && typeof ev.usage === "object" ? ev.usage : null;
        const turnMs = turnStartAt ? Math.max(0, now - turnStartAt) : 0;
        if (turnMs > 0) {
          stats.llmMs += turnMs;
          bucket.llmMs += turnMs;
        }
        if (u) {
          const inputTokens = Math.max(0, Number(u.input_tokens) || 0);
          const cacheReadTokens = Math.max(0, Number(u.cached_input_tokens) || 0);
          const outputTokens = Math.max(0, Number(u.output_tokens) || 0);
          const reasoningTokens = Math.max(0, Number(u.reasoning_output_tokens) || 0);
          const ttftMs = firstTokenAt && turnStartAt ? Math.max(0, firstTokenAt - turnStartAt) : 0;
          const genMs = Math.max(0, turnMs - ttftMs);
          stats.inputTokens += inputTokens;
          stats.cacheReadTokens += cacheReadTokens;
          stats.outputTokens += outputTokens;
          stats.reasoningTokens += reasoningTokens;
          bucket.inputTokens += inputTokens;
          bucket.cacheReadTokens += cacheReadTokens;
          bucket.outputTokens += outputTokens;
          bucket.reasoningTokens += reasoningTokens;
          bucket.calls += 1;
          bucket.prefillTokens += inputTokens + cacheReadTokens;
          bucket.genMs += genMs;
          emit("usage", {
            provider,
            model,
            inputTokens,
            outputTokens,
            cacheReadTokens,
            cacheWriteTokens: 0,
            reasoningTokens,
            llmMs: turnMs,
            ttftMs,
            prefillTokens: inputTokens + cacheReadTokens,
            genMs,
          });
        }
        break;
      }
      case "turn.failed": {
        const rawErr =
          (ev.error && (typeof ev.error === "string" ? ev.error : ev.error.message)) ||
          ev.message ||
          "Codex CLI 执行失败";
        const msg = normalizeCodexErrorMessage(rawErr, resumed, resumeSession);
        if (msg) emit("error", { message: msg });
        break;
      }
      case "error": {
        const rawErr =
          (ev.error && (typeof ev.error === "string" ? ev.error : ev.error.message)) ||
          ev.message ||
          "";
        const msg = normalizeCodexErrorMessage(rawErr, resumed, resumeSession);
        if (msg) emit("error", { message: msg });
        break;
      }
      default:
        break;
    }
  }

  function buildMetrics() {
    stats.endedAt = Date.now();
    stats.wallMs = Math.max(0, stats.endedAt - stats.startedAt);
    const ft = stats.firstTokenMs;
    const billed = stats.inputTokens + stats.cacheReadTokens + stats.cacheWriteTokens;
    const bIn = bucket.inputTokens + bucket.cacheReadTokens + bucket.cacheWriteTokens;
    return {
      turns: stats.turns,
      steps: stats.steps,
      llmMs: stats.llmMs,
      toolMs: stats.toolMs,
      firstTokenAvgMs: ft.length ? ft.reduce((a, b) => a + b, 0) / ft.length : 0,
      tokPerSec: stats.llmMs > 0 ? stats.outputTokens / (stats.llmMs / 1000) : 0,
      cacheHitPct: billed > 0 ? (stats.cacheReadTokens / billed) * 100 : 0,
      inputTokens: stats.inputTokens,
      outputTokens: stats.outputTokens,
      cacheReadTokens: stats.cacheReadTokens,
      cacheWriteTokens: stats.cacheWriteTokens,
      reasoningTokens: stats.reasoningTokens,
      subagents: stats.subagents,
      jobs: stats.jobs,
      tools: stats.tools,
      contextWindow: stats.contextWindow,
      wallMs: stats.wallMs,
      startedAt: stats.startedAt,
      endedAt: stats.endedAt,
      models:
        bucket.calls > 0 || bucket.steps > 0
          ? [
              Object.assign({}, bucket, {
                cacheHitPct: bIn > 0 ? (bucket.cacheReadTokens / bIn) * 100 : 0,
                ttftAvgMs: bucket.ttftSamples > 0 ? bucket.ttftMs / bucket.ttftSamples : 0,
              }),
            ]
          : [],
    };
  }

  return {
    feed,
    buildMetrics,
    getSessionId: () => sessionId,
    getFinalResponse: () => finalResponse,
  };
}

/* ── 主进程适配器实例 ─────────────────────────────────────────────────────── */

function createCodexAgentAdapter(opts) {
  const o = opts || {};
  const dataDir = o.dataDir;
  const log = typeof o.log === "function" ? o.log : () => {};
  const errLog = typeof o.errLog === "function" ? o.errLog : () => {};
  const onEvent = typeof o.onEvent === "function" ? o.onEvent : () => {};
  const getMcpEndpoint = typeof o.getMcpEndpoint === "function" ? o.getMcpEndpoint : null;
  const getProxy = typeof o.getProxy === "function" ? o.getProxy : null;

  /** reqId -> { reqId, cancelTag, workspace, child, cancelled, finished } */
  const activeRuns = new Map();
  /** 当前正在进行的 codex login 子进程（单实例，重登先杀旧） */
  let activeLogin = null;

  function matchRuns(params) {
    const p = params || {};
    const reqId = String(p.reqId || "").trim();
    if (reqId && activeRuns.has(reqId)) return [activeRuns.get(reqId)];
    const tag = String(p.cancelTag || "").trim();
    const ws = String(p.workspace || "").trim();
    const hits = [];
    for (const r of activeRuns.values()) {
      if (tag && r.cancelTag === tag) hits.push(r);
      else if (!tag && ws && r.workspace === ws) hits.push(r);
    }
    return hits;
  }

  async function run(params) {
    const p = params && typeof params === "object" ? params : {};
    const reqId = String(p.reqId || "").trim();
    if (!reqId) throw new Error("Codex CLI run 需要 reqId");
    const input = String(p.input == null ? "" : p.input);
    if (!input.trim()) {
      onEvent({ reqId, type: "error", data: { message: "任务内容为空" } });
      onEvent({ reqId, type: "done", data: { finalResponse: "" } });
      return { accepted: true, engine: "codex_cli" };
    }

    const baseDataDir = getBaseDataDir(dataDir);
    let mcpEndpoint = null;
    if (!p.pure && !p.chatBare && !p.noCanvas && getMcpEndpoint) {
      try {
        mcpEndpoint = await getMcpEndpoint();
      } catch (e) {
        log("[codex-cli] 获取 MTNode MCP 端点失败（继续无 MCP 运行）：" + ((e && e.message) || e));
      }
    }

    const cfgPreview = resolveCodexConfig(p);
    const proxy = cfgPreview.authMode === "cli_login" && getProxy ? getProxy() : null;
    let spec;
    try {
      spec = buildCodexExecSpec(p, {
        dataDir: baseDataDir,
        mcpEndpoint,
        proxy,
        requireProxy: cfgPreview.authMode === "cli_login" && !!getProxy,
      });
    } catch (e) {
      const msg = (e && e.message) || String(e);
      onEvent({ reqId, type: "error", data: { message: msg } });
      onEvent({ reqId, type: "done", data: { finalResponse: "" } });
      return { accepted: true, engine: "codex_cli" };
    }
    const bin = findCodexBinary({ dataDir: baseDataDir, codexBin: spec.codexBin });
    if (!bin) {
      const msg =
        "未找到 OpenAI Codex CLI（codex）。请在「设置 · 提供商配置」点击「一键安装 Codex CLI」，或先执行 npm install -g @openai/codex。";
      onEvent({ reqId, type: "error", data: { message: msg } });
      onEvent({ reqId, type: "done", data: { finalResponse: "" } });
      return { accepted: true, engine: "codex_cli" };
    }

    try {
      fs.mkdirSync(spec.cwd, { recursive: true });
    } catch {}
    if (spec.codexHome) {
      try {
        fs.mkdirSync(spec.codexHome, { recursive: true });
      } catch {}
    }

    const sp = spawnSpecForCodex(bin, spec.args, {
      dataDir: baseDataDir,
      env: spec.env,
      log,
    });
    log(
      `[codex-cli] spawn reqId=${reqId} mode=${spec.authMode} model=${spec.model} effort=${spec.codexEffort} summary=${spec.reasoningSummary} web=${spec.webSearch} proxy=${spec.proxyMaskedUrl || "direct"} resumed=${spec.resumed ? 1 : 0} mcp=${mcpEndpoint && mcpEndpoint.url ? 1 : 0} bin=${bin}`,
    );

    onEvent({
      reqId,
      type: "effort",
      data: {
        requested: String(p.effort || ""),
        effort: spec.codexEffort,
        route: spec.provider,
      },
    });

    const rec = {
      reqId,
      cancelTag: String(p.cancelTag || "").trim(),
      workspace: spec.cwd,
      child: null,
      cancelled: false,
      finished: false,
    };
    activeRuns.set(reqId, rec);

    let sawError = false;
    let errTail = "";
    const translator = createCodexEventTranslator({
      reqId,
      provider: spec.provider,
      model: spec.model,
      resumed: spec.resumed,
      resumeSession: spec.resumeSession,
      emit: (type, data) => {
        if (rec.cancelled && type === "error") return;
        if (type === "error") sawError = true;
        onEvent({ reqId, type, data });
      },
    });

    const finalize = (code) => {
      if (rec.finished) return;
      rec.finished = true;
      activeRuns.delete(reqId);
      const metrics = translator.buildMetrics();
      const sessionId = translator.getSessionId();
      if (rec.cancelled) {
        onEvent({
          reqId,
          type: "done",
          data: {
            finalResponse: "",
            metrics,
            ...(sessionId ? { sessionId } : {}),
            resumed: spec.resumed,
            cancelled: true,
          },
        });
        return;
      }
      if (code !== 0 && !sawError) {
        const rawErr = errTail.trim() || `Codex CLI 退出码 ${code}`;
        const msg = normalizeCodexErrorMessage(rawErr, spec.resumed, spec.resumeSession);
        onEvent({ reqId, type: "error", data: { message: msg } });
        errLog(`[codex-cli] exit=${code} reqId=${reqId}: ${rawErr.slice(-500)}`);
      }
      onEvent({
        reqId,
        type: "done",
        data: {
          finalResponse: translator.getFinalResponse(),
          metrics,
          ...(sessionId ? { sessionId } : {}),
          resumed: spec.resumed,
        },
      });
    };

    let child;
    try {
      child = spawn(sp.cmd, sp.args, {
        cwd: spec.cwd,
        env: sp.env,
        shell: sp.shell,
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
      });
      rec.child = child;
    } catch (e) {
      rec.finished = true;
      activeRuns.delete(reqId);
      onEvent({ reqId, type: "error", data: { message: "启动 Codex CLI 失败：" + ((e && e.message) || String(e)) } });
      onEvent({ reqId, type: "done", data: { finalResponse: "", metrics: translator.buildMetrics() } });
      return { accepted: true, engine: "codex_cli" };
    }

    child.stdin.on("error", () => {});
    try {
      child.stdin.write(spec.stdinText, "utf8");
      child.stdin.end();
    } catch {}

    const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      if (!trimmed.startsWith("{")) {
        log("[codex-cli stdout] " + trimmed.slice(0, 300));
        return;
      }
      try {
        const ev = JSON.parse(trimmed);
        translator.feed(ev);
      } catch {}
    });
    child.stdout.on("error", () => {});
    child.stderr.on("data", (d) => {
      const s = d.toString("utf8");
      errTail = (errTail + s).slice(-4000);
      log("[codex-cli stderr] " + s.slice(0, 400));
    });
    child.stderr.on("error", () => {});
    child.on("error", (err) => {
      if (!rec.cancelled) {
        sawError = true;
        onEvent({
          reqId,
          type: "error",
          data: { message: "Codex CLI 进程异常：" + ((err && err.message) || String(err)) },
        });
      }
      finalize(-1);
    });
    child.on("close", (code) => {
      try { rl.close(); } catch {}
      finalize(code == null ? -1 : code);
    });

    return { accepted: true, engine: "codex_cli" };
  }

  function cancel(params) {
    const hits = matchRuns(params);
    for (const r of hits) {
      r.cancelled = true;
      if (r.child) killProcessTree(r.child);
    }
    return Promise.resolve({ ok: true, closed: hits.length > 0 });
  }

  function hasActiveRun(params) {
    return matchRuns(params).length > 0;
  }

  function steer() {
    return Promise.resolve({
      ok: false,
      reason: "unsupported",
      detail: "Codex CLI exec 模式暂不支持轮内插话，将自动转为排队消息",
    });
  }

  function pause() {
    return Promise.resolve({
      ok: false,
      reason: "unsupported",
      detail: "Codex CLI exec 模式暂不支持轮内暂停，请使用停止按钮",
    });
  }

  function status(opts) {
    const proxy = getProxy ? getProxy() : normalizeProxyInput(opts && opts.proxy);
    return codexCliStatus({
      dataDir: getBaseDataDir(dataDir),
      codexBin: opts && opts.codexBin,
      proxy,
    });
  }

  function install() {
    return installCodexCli({
      dataDir: getBaseDataDir(dataDir),
      log,
    });
  }

  async function login(loginOpts) {
    const lo = loginOpts && typeof loginOpts === "object" ? loginOpts : {};
    const baseDataDir = getBaseDataDir(dataDir);
    const proxy = getProxy ? getProxy() : normalizeProxyInput(lo.proxy);
    const proxyMaskedUrl = proxy ? maskProxyForDisplay(proxy) : "";
    const bin = findCodexBinary({ dataDir: baseDataDir, codexBin: lo.codexBin });
    if (!bin) {
      return {
        ok: false,
        installed: false,
        proxyConfigured: !!proxy,
        proxyMaskedUrl,
        error: "未检测到 Codex CLI，请先点击「一键安装 Codex CLI」",
      };
    }
    if ((getProxy || lo.requireProxy) && !proxy) {
      return {
        ok: false,
        needProxy: true,
        installed: true,
        proxyConfigured: false,
        proxyMaskedUrl: "",
        error: CODEX_PROXY_REQUIRED_ERROR,
      };
    }
    if (activeLogin && activeLogin.child) {
      activeLogin.cancelled = true;
      killProcessTree(activeLogin.child);
      activeLogin = null;
    }

    const args = lo.deviceAuth ? ["login", "--device-auth"] : ["login"];
    const sp = spawnSpecForCodex(bin, args, { dataDir: baseDataDir, log });
    delete sp.env.OPENAI_API_KEY;
    delete sp.env.CODEX_API_KEY;
    if (proxy) applyCodexProxyEnv(sp.env, proxy);
    log(`[codex-cli] start login proxy=${proxyMaskedUrl || "direct"} deviceAuth=${lo.deviceAuth ? 1 : 0} bin=${bin}`);

    return await new Promise((resolve) => {
      let settled = false;
      let outTail = "";
      let errTail = "";
      let authUrl = "";
      const finish = (val) => {
        if (settled) return;
        settled = true;
        resolve(val);
      };
      let child;
      try {
        child = spawn(sp.cmd, sp.args, {
          env: sp.env,
          shell: sp.shell,
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
        });
      } catch (e) {
        return finish(
          Object.assign(codexCliStatusSync({ dataDir: baseDataDir, codexBin: lo.codexBin, proxy }), {
            ok: false,
            error: "启动 Codex 登录流程失败：" + ((e && e.message) || String(e)),
          }),
        );
      }

      const rec = { child, cancelled: false, timedOut: false, timer: null };
      activeLogin = rec;
      rec.timer = setTimeout(() => {
        rec.timedOut = true;
        killProcessTree(child);
      }, 300000);
      if (rec.timer && typeof rec.timer.unref === "function") rec.timer.unref();

      const captureUrl = (text) => {
        if (authUrl) return;
        const m = /https:\/\/auth\.openai\.com\/[^\s"'<>]+/i.exec(String(text || ""));
        if (m) authUrl = m[0];
      };
      if (child.stdout) {
        child.stdout.on("data", (d) => {
          const s = d.toString("utf8");
          outTail = (outTail + s).slice(-4000);
          captureUrl(s);
        });
        child.stdout.on("error", () => {});
      }
      if (child.stderr) {
        child.stderr.on("data", (d) => {
          const s = d.toString("utf8");
          errTail = (errTail + s).slice(-4000);
          captureUrl(s);
        });
        child.stderr.on("error", () => {});
      }
      child.on("error", (err) => {
        if (rec.timer) { clearTimeout(rec.timer); rec.timer = null; }
        if (activeLogin === rec) activeLogin = null;
        finish(
          Object.assign(codexCliStatusSync({ dataDir: baseDataDir, codexBin: lo.codexBin, proxy }), {
            ok: false,
            ...(authUrl ? { authUrl } : {}),
            error: "Codex 登录进程异常：" + ((err && err.message) || String(err)),
          }),
        );
      });
      child.on("close", (code) => {
        if (rec.timer) { clearTimeout(rec.timer); rec.timer = null; }
        if (activeLogin === rec) activeLogin = null;
        const st = codexCliStatusSync({ dataDir: baseDataDir, codexBin: lo.codexBin, proxy });
        if (rec.cancelled) {
          return finish(Object.assign({}, st, { ok: false, cancelled: true, error: "已取消登录" }));
        }
        if (rec.timedOut) {
          return finish(
            Object.assign({}, st, {
              ok: false,
              timedOut: true,
              ...(authUrl ? { authUrl } : {}),
              error: "OpenAI 账号登录超时（300s），请确认代理与浏览器均能正常访问 auth.openai.com",
            }),
          );
        }
        if (code === 0) {
          return finish(Object.assign({}, st, { ok: true, ...(authUrl ? { authUrl } : {}) }));
        }
        const detail = String(errTail || outTail || `exit ${code}`).trim().slice(-400);
        const isNetErr = /(?:error sending request|timed out|connection|refused|reset|403|unsupported_country|proxy|dns|certificate|tls|ssl)/i.test(detail);
        const hint = isNetErr ? "（请检查代理节点是否可用，且节点所在地区支持 OpenAI / Codex）" : "";
        return finish(
          Object.assign({}, st, {
            ok: false,
            ...(authUrl ? { authUrl } : {}),
            error: (detail || `Codex 登录失败（exit ${code}）`) + hint,
          }),
        );
      });
    });
  }

  function cancelLogin() {
    if (activeLogin && activeLogin.child) {
      activeLogin.cancelled = true;
      if (activeLogin.timer) {
        clearTimeout(activeLogin.timer);
        activeLogin.timer = null;
      }
      killProcessTree(activeLogin.child);
      return Promise.resolve({ ok: true, cancelled: true });
    }
    return Promise.resolve({ ok: true, cancelled: false });
  }

  async function logout(logoutOpts) {
    const lo = logoutOpts && typeof logoutOpts === "object" ? logoutOpts : {};
    const baseDataDir = getBaseDataDir(dataDir);
    const proxy = getProxy ? getProxy() : normalizeProxyInput(lo.proxy);
    const bin = findCodexBinary({ dataDir: baseDataDir, codexBin: lo.codexBin });
    if (bin) {
      try {
        const sp = spawnSpecForCodex(bin, ["logout"], { dataDir: baseDataDir, log });
        delete sp.env.OPENAI_API_KEY;
        delete sp.env.CODEX_API_KEY;
        spawnSync(sp.cmd, sp.args, {
          encoding: "utf8",
          timeout: 10000,
          windowsHide: true,
          shell: sp.shell,
          env: sp.env,
        });
      } catch {}
    }
    return Object.assign({}, codexCliStatusSync({ dataDir: baseDataDir, codexBin: lo.codexBin, proxy }), { ok: true });
  }

  function dispose() {
    for (const r of activeRuns.values()) {
      r.cancelled = true;
      if (r.child) killProcessTree(r.child);
    }
    activeRuns.clear();
    if (activeLogin && activeLogin.child) {
      activeLogin.cancelled = true;
      if (activeLogin.timer) {
        clearTimeout(activeLogin.timer);
        activeLogin.timer = null;
      }
      killProcessTree(activeLogin.child);
      activeLogin = null;
    }
  }

  return {
    run,
    cancel,
    hasActiveRun,
    steer,
    pause,
    status,
    install,
    login,
    cancelLogin,
    logout,
    dispose,
  };
}

module.exports = {
  CODEX_DEFAULT_MODELS,
  CODEX_EFFORT_LEVELS,
  CODEX_DEFAULT_BASE_URL,
  CODEX_API_KEY_ENV,
  CODEX_MCP_TOKEN_ENV,
  CODEX_PROXY_REQUIRED_ERROR,
  isHttpUrl,
  findCodexBinary,
  findCodexBinaryDetailed,
  resolveCodexScopedProxy,
  proxyEnvUrlForCodex,
  applyCodexProxyEnv,
  parseCodexLoginStatus,
  codexCliStatus,
  codexCliStatusSync,
  installCodexCli,
  buildCodexExecSpec,
  createCodexEventTranslator,
  createCodexAgentAdapter,
  mapEffortToCodex,
  mapPermissionToCodex,
  isCodexThreadId,
};
