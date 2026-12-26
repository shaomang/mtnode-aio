"use strict";
/**
 * SeedVR2 图像超分辨率插件宿主（image-upscale-local / image_upscale）。
 *
 * 形态：主进程宿主 + 独立 ComfyUI（`<安装目录>/ComfyUI`，默认端口 8193），
 * 完全使用 ComfyUI 官方原生 SeedVR2 节点（UNETLoader / VAELoader / SeedVR2Preprocess /
 * SeedVR2Conditioning / SeedVR2PostProcessing），输入单图、输出单图，最高支持 4K（3840/4096px）。
 *
 * 模型权重默认由 ModelScope 主源 / hf-mirror 镜像下载：
 *   · SeedVR2 3B INT8（3.3GB，默认随装）
 *   · SeedVR2 EMA VAE FP16（478MB，随装）
 *   · SeedVR2 7B Sharp INT8（7.9GB，控制台按需补下载）
 *
 * 数据只写 `%APPDATA%\pipeline-console\image-upscale-local\`，绝不写应用目录。
 */

const { BrowserWindow, ipcMain, app, shell, dialog } = require("electron");
const os = require("os");
const path = require("path");
const fs = require("fs");
const http = require("http");
const crypto = require("crypto");
const { spawn, execFile } = require("child_process");
const { gpuExecFile } = require("../gpu-poll.js");

const lock = require("../media-gen-global-lock.js");
const pluginErrors = require("../plugin-error-repair.js");
const installHost = require("../plugins/main-install.js");
const stepReporter = require("../plugins/install-step-reporter.js");
const installKill = require("../plugins/install-cancel.js");
const comfyTheme = require("../comfy/comfy-theme.js");
const selfcheck = require("../plugins/plugin-selfcheck.js");
const mirrors = require("../cn-mirrors.js");
const bp = require("../backend-python.js");
const fw = require("./imageupscale-workflows.js");
const comfyRuntime = require("../comfy/comfy-runtime.js");
const upscaleGraphCache = comfyRuntime.createGraphCacheTracker();

const PLUGIN_ID = "image-upscale-local";
const NODE_KIND = "image_upscale";
const INSTALL_SKILL = "image-upscale-local-install";
const PACK_ID = "image-upscale-local";
const DEFAULT_PORT = 8193;
const DISK_HINT_GB = 18;
const MIN_VRAM_GB = 8;
const BACKEND_READY_TIMEOUT_MS = 180 * 1000;
const UPSCALE_TIMEOUT_MS = 20 * 60 * 1000;
const CONSOLE_MAX_BYTES = 512 * 1024;

const SEEDVR2_REPO = "Comfy-Org/SeedVR2";

let getDataDir = () =>
  path.join(
    app && typeof app.getPath === "function"
      ? app.getPath("userData")
      : path.join(process.env.APPDATA || os.tmpdir(), "pipeline-console"),
    PLUGIN_ID,
  );
let getMainWin = () => null;
let appRoot = path.join(__dirname, "..");
let assetDirFor = null;

let consoleWin = null;
let installing = false;
let installCancel = false;
let starting = null;
let gpuTimer = null;
let activeJob = null;
let sandboxProgressHook = null;
let startedLowVram = false;

/* ───────────────────────── 路径 / 配置 ───────────────────────── */

function root() {
  return path.join(getDataDir(), PLUGIN_ID);
}
function mk(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {}
  return dir;
}
function cfgPath() {
  return path.join(root(), "config.json");
}
function readJson(p, fallback) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return fallback;
  }
}
function writeJson(p, v) {
  mk(path.dirname(p));
  try {
    fs.writeFileSync(p, JSON.stringify(v, null, 2), "utf8");
  } catch {}
}
function loadConfig() {
  const c = readJson(cfgPath(), {}) || {};
  return {
    installDir: String(c.installDir || ""),
    port: Math.max(1024, Math.min(65535, Number(c.port) || DEFAULT_PORT)),
    modelVariant: fw.variantOf(c.modelVariant || "3b_int8"),
    vramMode: ["auto", "low", "normal"].includes(c.vramMode) ? c.vramMode : "auto",
  };
}
function saveConfig(patch) {
  const next = Object.assign(loadConfig(), patch || {});
  writeJson(cfgPath(), next);
  return next;
}

function bundledPackRoot() {
  if (app.isPackaged && process.resourcesPath) {
    const fromRes = path.join(process.resourcesPath, "imageupscale-pack");
    if (fs.existsSync(fromRes)) return fromRes;
  }
  const here = path.join(appRoot || path.join(__dirname, ".."), "imageupscale-pack");
  if (fs.existsSync(here)) return here;
  return path.join(appRoot || path.join(__dirname, ".."), "image-upscale-local-pack");
}

function isSafeInstallDir(dir) {
  const p = String(dir || "").trim();
  if (!p) return { ok: false, error: "bad_dir", message: "安装目录为空" };
  try {
    const abs = path.resolve(p);
    const appDir = path.resolve(appRoot);
    if (abs === appDir || abs.startsWith(appDir + path.sep))
      return { ok: false, error: "app_dir", message: "不能装进应用目录：" + abs };
    if (abs.length < 4) return { ok: false, error: "bad_dir" };
    return { ok: true, path: abs };
  } catch (e) {
    return { ok: false, error: "bad_dir", message: String((e && e.message) || e) };
  }
}

function comfyRoot(installDir) {
  return path.join(String(installDir || ""), "ComfyUI");
}
function venvPython(installDir) {
  return path.join(comfyRoot(installDir), "venv", "Scripts", "python.exe");
}
function modelPath(installDir, rel) {
  return path.join(comfyRoot(installDir), "models", rel);
}

function projectSignals(installDir) {
  const dir = String(installDir || "");
  const comfy = comfyRoot(dir);
  const scaffold = !!dir && fs.existsSync(path.join(comfy, "main.py"));
  const venv = !!dir && fs.existsSync(venvPython(dir));
  const model3b = !!dir && fs.existsSync(modelPath(dir, path.join("diffusion_models", fw.unetName("3b_int8"))));
  const model7b = !!dir && fs.existsSync(modelPath(dir, path.join("diffusion_models", fw.unetName("7b_sharp_int8"))));
  const vae = !!dir && fs.existsSync(modelPath(dir, path.join("vae", fw.VAE_FILENAME)));
  return {
    comfy,
    scaffold,
    venv,
    weights: { model3b, model7b, vae },
    ready: scaffold && venv && (model3b || model7b) && vae,
    installed: scaffold && venv,
  };
}

/* ───────────────────────── 日志 / 事件 ───────────────────────── */

function consoleLogPath() {
  return path.join(root(), "console.log");
}
function appendConsole(line) {
  const txt = String(line || "");
  if (!txt) return;
  const p = consoleLogPath();
  mk(path.dirname(p));
  try {
    if (fs.existsSync(p) && fs.statSync(p).size > CONSOLE_MAX_BYTES) {
      const buf = fs.readFileSync(p, "utf8");
      fs.writeFileSync(p, buf.slice(-Math.floor(CONSOLE_MAX_BYTES / 2)), "utf8");
    }
    fs.appendFileSync(p, txt + (txt.endsWith("\n") ? "" : "\n"), "utf8");
  } catch {}
  broadcast("imageupscale:console", { line: txt });
}
function consoleTail(maxLines) {
  try {
    const raw = fs.readFileSync(consoleLogPath(), "utf8");
    const lines = raw.split(/\r?\n/);
    return lines.slice(-(maxLines || 200)).join("\n");
  } catch {
    return "";
  }
}

function installLogPath() {
  return path.join(root(), "install.log");
}
function resetInstallLog(lines) {
  const p = installLogPath();
  mk(path.dirname(p));
  try {
    fs.writeFileSync(p, (lines || []).join("\n") + "\n", "utf8");
  } catch {}
}
function appendInstallLog(line) {
  const p = installLogPath();
  mk(path.dirname(p));
  try {
    fs.appendFileSync(p, String(line || "") + "\n", "utf8");
  } catch {}
}
function installLogTail(maxLines) {
  try {
    const raw = fs.readFileSync(installLogPath(), "utf8");
    return raw.split(/\r?\n/).slice(-(maxLines || 60)).join("\n");
  } catch {
    return "";
  }
}

function broadcast(channel, payload) {
  try {
    const win = typeof getMainWin === "function" ? getMainWin() : null;
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  } catch {}
  try {
    if (consoleWin && !consoleWin.isDestroyed()) consoleWin.webContents.send(channel, payload);
  } catch {}
}

function emitProgress(p) {
  const payload = Object.assign(
    { pluginId: PLUGIN_ID, phase: "", step: "", pct: 0, message: "", nodeId: (activeJob && activeJob.nodeId) || "" },
    p || {},
  );
  if (typeof sandboxProgressHook === "function") {
    try { sandboxProgressHook(payload); } catch {}
  }
  broadcast("imageupscale:progress", payload);
}

function notifyConsoleChanged() {
  broadcast("imageupscale:consoleChanged", { open: !!(consoleWin && !consoleWin.isDestroyed()), at: Date.now() });
}

function reportErr(code, message, detail) {
  try {
    pluginErrors.reportPluginError({
      pluginId: PLUGIN_ID,
      name: "SeedVR2 图像超分辨率",
      code: String(code || "imageupscale_error"),
      message: String(message || "图像超分辨率后端出错"),
      detail: Object.assign({ consoleTail: consoleTail(40) }, detail || {}),
    });
  } catch {}
}

/* ───────────────────────── HTTP / ComfyUI ───────────────────────── */

function httpJson(port, method, urlPath, bodyObj, timeoutMs) {
  return new Promise((resolve, reject) => {
    const data = bodyObj != null ? Buffer.from(JSON.stringify(bodyObj), "utf8") : null;
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: Number(port) || DEFAULT_PORT,
        path: urlPath,
        method: method || "GET",
        headers: data ? { "Content-Type": "application/json", "Content-Length": data.length } : undefined,
        timeout: timeoutMs || 15000,
      },
      (res) => {
        let buf = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (buf += c));
        res.on("end", () => {
          let json = null;
          try { json = JSON.parse(buf); } catch {}
          resolve({ status: res.statusCode || 0, text: buf, json });
        });
      },
    );
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("timeout")));
    if (data) req.write(data);
    req.end();
  });
}

function uploadFile(port, filePath) {
  return new Promise((resolve, reject) => {
    const ext = path.extname(filePath || "") || ".png";
    const safeName = "mtnode_sr_" + Date.now() + "_" + crypto.randomBytes(4).toString("hex") + ext;
    const boundary = "----MTImageSr" + crypto.randomBytes(8).toString("hex");
    let body;
    try {
      body = fs.readFileSync(filePath);
    } catch (e) {
      return reject(e);
    }
    const head =
      "--" +
      boundary +
      "\r\n" +
      'Content-Disposition: form-data; name="image"; filename="' +
      safeName +
      '"\r\n' +
      "Content-Type: application/octet-stream\r\n\r\n";
    const tail = "\r\n--" + boundary + "--\r\n";
    const payload = Buffer.concat([Buffer.from(head, "utf8"), body, Buffer.from(tail, "utf8")]);
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: "/upload/image",
        method: "POST",
        headers: {
          "Content-Type": "multipart/form-data; boundary=" + boundary,
          "Content-Length": payload.length,
        },
        timeout: 120000,
      },
      (res) => {
        let buf = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (buf += c));
        res.on("end", () => {
          try {
            const j = JSON.parse(buf);
            if (!j || !j.name) return reject(new Error("upload_failed: " + buf.slice(0, 300)));
            resolve(j.subfolder ? j.subfolder + "/" + j.name : j.name);
          } catch {
            reject(new Error("upload_failed: " + buf.slice(0, 300)));
          }
        });
      },
    );
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("upload_timeout")));
    req.write(payload);
    req.end();
  });
}

/* ───────────────────────── 安装与可选 7B 权重 ───────────────────────── */

function installArgs(installDir, opts) {
  const args = ["-InstallDir", installDir, "-DiskHintGb", String(DISK_HINT_GB)];
  if (opts && opts.forceHardware) args.push("-Force");
  if (opts && opts.skipWeights) args.push("-SkipWeights");
  if (opts && opts.skipSmoke) args.push("-SkipSmoke");
  if (opts && opts.include7b) args.push("-Include7B");
  const weightsDir = String((opts && opts.weightsDir) || "").trim();
  if (weightsDir) args.push("-WeightsDir", weightsDir);
  return args;
}

function commandLine(scriptPath, args) {
  const quote = (a) => {
    const s = String(a == null ? "" : a);
    return /\s/.test(s) ? '"' + s + '"' : s;
  };
  return (
    "powershell.exe -NoProfile -ExecutionPolicy Bypass -File " +
    quote(scriptPath) +
    (args && args.length ? " " + args.map(quote).join(" ") : "")
  );
}

function installEnv() {
  const env = Object.assign(
    {},
    process.env,
    mirrors.installEnv({ PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1", PYTHONUNBUFFERED: "1" }),
  );
  delete env.PIP_CONFIG_FILE;
  return env;
}

function runPs(scriptPath, args, label, installDir) {
  return new Promise((resolve, reject) => {
    const cwd = installDir && fs.existsSync(installDir) ? installDir : path.dirname(scriptPath);
    const env = installEnv();
    const cmdline = commandLine(scriptPath, args);
    resetInstallLog([
      "[" + new Date().toISOString() + "] " + (label || "install"),
      "$ " + cmdline,
      "cwd: " + cwd,
      "pip index: " + String(env.PIP_INDEX_URL || "") + " | extra: " + String(env.PIP_EXTRA_INDEX_URL || ""),
      "hf endpoint: " + String(env.HF_ENDPOINT || ""),
      "log: " + installLogPath(),
      "",
    ]);
    appendConsole("$ " + cmdline);
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath, ...(args || [])],
      { windowsHide: true, cwd, env },
    );
    installKill.track(PLUGIN_ID, child);
    const rep = stepReporter.attach({
      pluginId: PLUGIN_ID,
      child,
      onEvent: (ev) => installHost.reportPluginStep(ev),
    });
    rep.log("$ " + cmdline);
    rep.log("[host] cwd: " + cwd);
    rep.log("[host] install log: " + installLogPath());
    let out = "";
    let buf = "";
    const takeLine = (line) => {
      if (!line.trim()) return;
      appendConsole(line);
      appendInstallLog(line);
      const pm = line.match(/progress:\s*(\d+(?:\.\d+)?)/i);
      if (pm)
        emitProgress({
          phase: "install",
          step: "script",
          stepLabel: label || "安装",
          message: line.trim().slice(0, 160),
          pct: Math.max(0, Math.min(100, Number(pm[1]) || 0)),
        });
    };
    const onData = (d) => {
      const s = d.toString();
      out += s;
      buf += s;
      const parts = buf.split(/\r\n|\n|\r/);
      buf = parts.pop();
      for (const line of parts) takeLine(line);
      if (buf.length > 16384) {
        takeLine(buf);
        buf = "";
      }
      notifyConsoleChanged();
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("error", (e) => {
      installKill.untrack(PLUGIN_ID);
      appendInstallLog("[host] spawn failed: " + String((e && e.message) || e));
      rep.finish({ ok: false, error: String((e && e.message) || e) });
      reject(e);
    });
    child.on("close", (code) => {
      installKill.untrack(PLUGIN_ID);
      if (buf.trim()) takeLine(buf);
      buf = "";
      const cancelled = installCancel;
      appendInstallLog("[host] script exit " + code + (cancelled ? " (cancelled)" : ""));
      if (cancelled) {
        rep.finish({ ok: false, cancelled: true, error: "cancelled" });
        return reject(new Error("cancelled"));
      }
      if (code !== 0) {
        rep.finish({ ok: false, error: "exit " + code, hint: stepReporter.hintFor(out) });
        return reject(new Error("exit " + code + ": " + out.slice(-1200)));
      }
      rep.finish({ ok: true });
      resolve(out);
    });
  });
}

async function installProject(opts) {
  if (installing) return { ok: false, error: "busy", message: "已有安装在进行中" };
  opts = opts || {};
  const dir = String(opts.installDir || loadConfig().installDir || "").trim();
  const safe = isSafeInstallDir(dir);
  if (!safe.ok) return { ok: false, error: safe.error || "bad_dir", message: safe.message || "" };
  const installDir = safe.path;
  mk(installDir);

  const gpu = await queryGpu();
  if (!gpu.hasNvidia && !opts.forceHardware) {
    emitProgress({ phase: "install", step: "gpu", message: "未检测到 NVIDIA 显卡", error: true });
    return {
      ok: false,
      error: "no_cuda",
      message: "没检测到 NVIDIA 显卡：SeedVR2 本机推理只支持 CUDA；确认不了就勾「强制继续」再装。",
    };
  }
  saveConfig({ installDir });
  installCancel = false;
  installing = true;
  try {
    installHost.beginPluginInstall({
      id: PLUGIN_ID,
      action: opts.action === "update" ? "update" : "install",
      installDir,
    });
  } catch (e) {
    appendConsole("[install] begin window session failed: " + String((e && e.message) || e));
  }
  try {
    const script = path.join(bundledPackRoot(), "scripts", "install.ps1");
    if (!fs.existsSync(script)) throw new Error("安装脚本缺失：" + script);
    await runPs(script, installArgs(installDir, opts), "SeedVR2 图像超分辨率", installDir);
    const sig = projectSignals(installDir);
    if (!sig.ready) throw new Error("安装脚本结束但项目不完整（ComfyUI / venv / SeedVR2 3B 权重缺项）");
    writeJson(path.join(installDir, ".install-ok"), { ok: true, at: Date.now() });
    appendInstallLog("[host] project ok -> .install-ok " + path.join(installDir, ".install-ok"));
    installHost.finishPluginInstall({ id: PLUGIN_ID, ok: true });
    emitProgress({ phase: "install", step: "done", message: "安装完成", pct: 100 });
    return {
      ok: true,
      installDir,
      log: installLogPath(),
      project: { model3b: sig.weights.model3b, model7b: sig.weights.model7b, vae: sig.weights.vae },
    };
  } catch (e) {
    const msg = String((e && e.message) || e);
    appendInstallLog("[host] failed: " + msg);
    appendConsole("[install] log: " + installLogPath());
    emitProgress({ phase: "install", step: "error", message: msg.slice(0, 300), error: true });
    if (msg !== "cancelled") {
      reportErr(msg.split(":")[0].slice(0, 60), "安装失败：" + msg.slice(0, 500), { phase: "install", installDir });
    }
    installHost.finishPluginInstall({
      id: PLUGIN_ID,
      ok: false,
      error: msg === "cancelled" ? "安装已取消" : msg.slice(0, 500),
      hint: msg === "cancelled" ? "" : stepReporter.hintFor(msg + "\n" + installLogTail(60)),
    });
    return { ok: false, error: msg, via: "script", log: installLogPath() };
  } finally {
    installing = false;
  }
}

function isValidSafetensorsFile(filePath, minBytes = 1024 * 1024) {
  try {
    const st = fs.statSync(filePath);
    if (!st || st.size < minBytes) return false;
    const fd = fs.openSync(filePath, "r");
    try {
      const buf = Buffer.alloc(8);
      const n = fs.readSync(fd, buf, 0, 8, 0);
      if (n < 8) return false;
      const headerLen = Number(buf.readBigUInt64LE(0));
      return Number.isFinite(headerLen) && headerLen > 2 && headerLen < 64 * 1024 * 1024 && 8 + headerLen < st.size;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

function buildDownloadUrlChain(relPath) {
  return [
    "https://www.modelscope.cn/models/" + SEEDVR2_REPO + "/resolve/master/" + relPath,
    "https://www.modelscope.cn/api/v1/models/" + SEEDVR2_REPO + "/repo?Revision=master&FilePath=" + relPath,
    mirrors.HF_ENDPOINT + "/" + SEEDVR2_REPO + "/resolve/main/" + relPath,
    mirrors.HF_OFFICIAL + "/" + SEEDVR2_REPO + "/resolve/main/" + relPath,
  ];
}

function downloadWithCurlChain(urls, destPath, label, minBytes, onPct) {
  return new Promise(async (resolve) => {
    const tmpPath = destPath + ".part";
    mk(path.dirname(destPath));
    for (const u of urls) {
      appendConsole(`[download] ${label} <- ${u}`);
      const code = await new Promise((done) => {
        let lastPct = -1;
        const c = spawn(
          "curl.exe",
          [
            "-L",
            "-sS",
            "--fail",
            "--retry",
            "3",
            "--retry-all-errors",
            "--retry-delay",
            "3",
            "-C",
            "-",
            "--connect-timeout",
            "30",
            "--speed-time",
            "60",
            "--speed-limit",
            "2048",
            "-o",
            tmpPath,
            u,
          ],
          { windowsHide: true },
        );
        const parsePct = (chunk) => {
          const m = String(chunk || "").match(/(\d{1,3})\s+/);
          if (m && typeof onPct === "function") {
            const pct = Math.max(0, Math.min(99, Number(m[1]) || 0));
            if (pct !== lastPct) {
              lastPct = pct;
              onPct(pct);
            }
          }
        };
        c.stderr.on("data", parsePct);
        c.on("close", (exitCode) => done(exitCode));
        c.on("error", () => done(-1));
      });
      if (code === 0 && isValidSafetensorsFile(tmpPath, minBytes)) {
        try {
          if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
          fs.renameSync(tmpPath, destPath);
          return resolve({ ok: true, url: u, path: destPath });
        } catch (e) {
          appendConsole(`[download] rename failed: ${String((e && e.message) || e)}`);
        }
      }
      appendConsole(`[download] source incomplete/failed (exit=${code}), trying next...`);
    }
    resolve({ ok: false, error: "download_failed", message: "ModelScope 与 hf-mirror 均下载失败或校验未通过" });
  });
}

async function download7BWeight() {
  const cfg = loadConfig();
  const safe = isSafeInstallDir(cfg.installDir);
  if (!safe.ok || !projectSignals(safe.path).installed) {
    return { ok: false, error: "not_installed", message: "请先安装图像超分辨率基础环境后再下载 7B Sharp 权重。" };
  }
  const rel = "diffusion_models/" + fw.unetName("7b_sharp_int8");
  const dest = modelPath(safe.path, rel.replace(/\//g, path.sep));
  const minBytes = 8150 * 1000 * 1000;
  if (isValidSafetensorsFile(dest, minBytes)) {
    return { ok: true, already: true, path: dest };
  }
  const urls = buildDownloadUrlChain(rel);
  const res = await downloadWithCurlChain(urls, dest, "SeedVR2 7B Sharp INT8 (7.9GB)", minBytes, (pct) => {
    emitProgress({ phase: "weights", step: "7b", pct, message: `下载 SeedVR2 7B Sharp INT8 (${pct}%)` });
  });
  notifyConsoleChanged();
  return res;
}

/* ───────────────────────── 后端启停 ───────────────────────── */

function pidMetaPath() {
  return path.join(root(), "backend.json");
}
function backendRunning() {
  try {
    const meta = readJson(pidMetaPath(), null);
    if (!meta || !meta.pid) return false;
    process.kill(Number(meta.pid), 0);
    return true;
  } catch {
    return false;
  }
}
async function probeBackend(port) {
  try {
    const r = await httpJson(port || loadConfig().port, "GET", "/system_stats", null, 4000);
    return !!(r && r.status === 200 && r.json);
  } catch {
    return false;
  }
}

async function startBackend() {
  if (starting) return starting;
  starting = (async () => {
    const cfg = loadConfig();
    const safe = isSafeInstallDir(cfg.installDir);
    if (!safe.ok)
      return {
        ok: false,
        error: safe.error || "bad_dir",
        message: "还没设置安装目录：请在「插件 · SeedVR2 图像超分辨率」里先安装。",
      };
    const sig = projectSignals(safe.path);
    if (!sig.scaffold || !sig.venv)
      return { ok: false, error: "not_installed", message: "后端未装好：缺少 ComfyUI 或 venv，请重跑安装。" };
    const port = cfg.port;
    if (await probeBackend(port)) {
      appendConsole("[start] backend already up on " + port);
      return { ok: true, port, reused: true };
    }
    const pyExe = venvPython(safe.path);
    const health = bp.pythonHealth(pyExe);
    if (!health.ok) {
      reportErr(health.code || "python_unusable", health.message || "后端 Python 环境不可用", { phase: "start" });
      return { ok: false, error: health.code || "python_unusable", message: health.message || "" };
    }
    bp.syncShims(bundledPackRoot(), safe.path);
    const py = bp.quietPython(pyExe);
    appendConsole("[start] interpreter " + py);
    const args = ["main.py", "--port", String(port), "--listen", "127.0.0.1", "--disable-auto-launch"];
    let useLowVram = cfg.vramMode === "low";
    let reserveGb = 0;
    if (cfg.vramMode !== "normal") {
      try {
        const g = await queryGpu();
        if (g && g.hasNvidia && g.totalMb > 0) {
          const totalGb = g.totalMb / 1024;
          const usedGb = Math.max(0, (g.usedMb || 0) / 1024);
          const freeGb = Math.max(0, totalGb - usedGb);
          if (freeGb < 10.0) useLowVram = true;
          if (usedGb >= 3.0) {
            reserveGb = Math.min(Math.max(1.5, Math.ceil(usedGb + 1.5)), Math.max(1.5, Math.floor(totalGb - 4)));
          }
          appendConsole(
            `[start] vram free=${freeGb.toFixed(1)}G/${totalGb.toFixed(1)}G used=${usedGb.toFixed(1)}G -> lowvram=${useLowVram} reserve=${reserveGb}G`,
          );
        }
      } catch {}
    }
    if (useLowVram) args.push("--lowvram");
    if (reserveGb > 0) args.push("--reserve-vram", String(reserveGb));
    startedLowVram = useLowVram;
    appendConsole("[start] flags " + args.slice(1).join(" "));
    const outFd = fs.openSync(path.join(mk(root()), "backend.log"), "a");
    let child;
    try {
      child = spawn(py, args, {
        cwd: comfyRoot(safe.path),
        windowsHide: true,
        detached: true,
        stdio: ["ignore", outFd, outFd],
        env: bp.silentEnv(safe.path, Object.assign({}, process.env, { PYTHONIOENCODING: "utf-8" })),
      });
    } finally {
      fs.closeSync(outFd);
    }
    child.on("error", (e) => {
      appendConsole("[start] spawn failed: " + String((e && e.message) || e));
      reportErr("backend_start_failed", "启动 ComfyUI 失败：" + String((e && e.message) || e).slice(0, 500), {
        phase: "start",
      });
    });
    child.unref();
    writeJson(pidMetaPath(), { pid: child.pid, port, at: Date.now() });
    startGpuPolling();
    const t0 = Date.now();
    while (Date.now() - t0 < BACKEND_READY_TIMEOUT_MS) {
      if (await probeBackend(port)) {
        appendConsole("[start] backend ready after " + Math.round((Date.now() - t0) / 1000) + "s");
        emitProgress({ phase: "backend", step: "ready", message: "后端已就绪" });
        return { ok: true, port };
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
    reportErr("backend_start_timeout", "等待 ComfyUI 就绪超时", { port });
    return { ok: false, error: "backend_start_timeout", message: "等待 ComfyUI 就绪超时（3 分钟）" };
  })();
  try {
    return await starting;
  } catch (e) {
    reportErr("backend_start_failed", "启动 ComfyUI 失败：" + String((e && e.message) || e).slice(0, 500), {
      phase: "start",
    });
    throw e;
  } finally {
    starting = null;
  }
}

function killPidWin(pid) {
  const n = Number(pid);
  if (!Number.isFinite(n) || n <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    try {
      const c = spawn("cmd.exe", ["/d", "/s", "/c", `taskkill /PID ${n} /T /F`], {
        windowsHide: true,
      });
      const t = setTimeout(resolve, 3500);
      c.on("exit", () => {
        clearTimeout(t);
        resolve();
      });
      c.on("error", () => {
        clearTimeout(t);
        resolve();
      });
    } catch {
      resolve();
    }
  });
}

function findListeningPid(listenPort) {
  return new Promise((resolve) => {
    const p = Number(listenPort);
    if (!p || process.platform !== "win32") return resolve(0);
    execFile("netstat.exe", ["-ano", "-p", "TCP"], { windowsHide: true, timeout: 4000 }, (err, stdout) => {
      if (err) return resolve(0);
      const re = new RegExp(`:${p}\\s+\\S+\\s+LISTENING\\s+(\\d+)`, "i");
      for (const line of String(stdout || "").split(/\r?\n/)) {
        const m = line.match(re);
        if (m) {
          const n = parseInt(m[1], 10);
          if (Number.isFinite(n) && n > 0) return resolve(n);
        }
      }
      resolve(0);
    });
  });
}

async function stopBackend() {
  const port = Number(loadConfig().port) || DEFAULT_PORT;
  const meta = readJson(pidMetaPath(), null);
  const pid = meta && Number(meta.pid);
  if (pid) await killPidWin(pid);
  const listenPid = await findListeningPid(port);
  if (listenPid && listenPid !== pid) {
    appendConsole("[stop] killing orphan port :" + port + " listener pid=" + listenPid);
    await killPidWin(listenPid);
  }
  try {
    fs.unlinkSync(pidMetaPath());
  } catch {}
  stopGpuPolling();
  upscaleGraphCache.clear();
  comfyRuntime.clearPortCacheTracker(port);
  appendConsole("[stop] backend stop requested");
  return { ok: true };
}

async function ensureReady() {
  const cfg = loadConfig();
  const port = cfg.port;
  if (await probeBackend(port)) {
    if (!startedLowVram && cfg.vramMode !== "normal") {
      try {
        const g = await queryGpu();
        if (g && g.hasNvidia && g.totalMb > 0) {
          const freeGb = Math.max(0, (g.totalMb - (g.usedMb || 0)) / 1024);
          if (freeGb < 9.5) {
            appendConsole(`[ensure] free VRAM dropped to ${freeGb.toFixed(1)}G -> restarting in --lowvram`);
            await stopBackend();
            return startBackend();
          }
        }
      } catch {}
    }
    return { ok: true, port, reused: true };
  }
  return startBackend();
}

/* ───────────────────────── 显存 ───────────────────────── */

function startGpuPolling() {
  if (gpuTimer) return;
  gpuTimer = setInterval(async () => {
    const g = await queryGpu();
    broadcast("imageupscale:gpu", g);
  }, 5000);
  if (gpuTimer.unref) gpuTimer.unref();
}
function stopGpuPolling() {
  if (gpuTimer) clearInterval(gpuTimer);
  gpuTimer = null;
}

function queryGpu() {
  return new Promise((resolve) => {
    const done = (v) => resolve(v);
    try {
      gpuExecFile(
        "nvidia-smi",
        ["--query-gpu=name,memory.total,memory.used,utilization.gpu", "--format=csv,noheader,nounits"],
        { windowsHide: true, timeout: 8000 },
        (err, stdout) => {
          if (err || !stdout) return done({ hasNvidia: false });
          const line = String(stdout).trim().split(/\r?\n/)[0] || "";
          const parts = line.split(",").map((s) => s.trim());
          done({
            hasNvidia: true,
            name: parts[0] || "",
            totalMb: Number(parts[1]) || 0,
            usedMb: Number(parts[2]) || 0,
            util: Number(parts[3]) || 0,
          });
        },
      );
    } catch {
      done({ hasNvidia: false });
    }
  });
}

/* ───────────────────────── 单图超分 ───────────────────────── */

function outputRootFor(params) {
  const wf = String((params && params.canvasWorkflowId) || "").trim();
  if (typeof assetDirFor === "function" && wf) {
    try {
      const d = assetDirFor(wf);
      if (d) return d;
    } catch {}
  }
  const explicit = String((params && params.outputDir) || "").trim();
  if (explicit) return explicit;
  return path.join(root(), "output");
}

function uniquePath(dir, base, ext) {
  mk(dir);
  let name = base + (ext || "");
  let p = path.join(dir, name);
  let i = 1;
  while (fs.existsSync(p)) {
    name = base + "_" + i + (ext || "");
    p = path.join(dir, name);
    i += 1;
  }
  return p;
}

function stamp() {
  return new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
}

async function waitPrompt(port, promptId, signal) {
  const t0 = Date.now();
  while (Date.now() - t0 < UPSCALE_TIMEOUT_MS) {
    if (signal && signal.aborted) throw new Error("cancelled");
    let r = null;
    try {
      r = await httpJson(port, "GET", "/history/" + encodeURIComponent(promptId), null, 15000);
    } catch {}
    if (r && r.json && r.json[promptId]) {
      const entry = r.json[promptId];
      const st = entry.status || {};
      if (st.status_str === "error")
        throw new Error("comfy_error: " + JSON.stringify(st.messages || {}).slice(0, 600));
      if (st.completed || st.status_str === "success") return entry;
    }
    await new Promise((res) => setTimeout(res, 1000));
  }
  throw new Error("upscale_timeout");
}

function firstImageOf(entry) {
  const outs = (entry && entry.outputs) || {};
  for (const k of Object.keys(outs)) {
    const imgs = outs[k] && outs[k].images;
    if (Array.isArray(imgs) && imgs.length) return imgs[0];
  }
  return null;
}

async function upscaleImage(params) {
  const p = params || {};
  if (activeJob) return { ok: false, error: "busy", message: "已有一个超分任务在跑（本机同时只跑一张）" };
  const cfg = loadConfig();
  const sig = projectSignals(cfg.installDir);
  if (!sig.ready) {
    return {
      ok: false,
      error: "not_installed",
      message: "图像超分辨率插件未安装或基础权重缺失：请在「插件 · SeedVR2 图像超分辨率」里安装。",
    };
  }
  const inputPath = String(p.imagePath || p.inputPath || "").trim();
  if (!inputPath || !fs.existsSync(inputPath)) {
    return { ok: false, error: "missing_input", message: "缺少输入图像文件：" + (inputPath || "(空)") };
  }

  const variant = fw.variantOf(p.modelVariant || p.variant || cfg.modelVariant);
  if (variant === "7b_sharp_int8" && !sig.weights.model7b) {
    return {
      ok: false,
      error: "MODEL_7B_NOT_INSTALLED",
      message: "尚未下载 SeedVR2 7B Sharp INT8 权重：请在超分插件控制台一键下载，或改用 3B INT8。",
    };
  }
  if (variant === "3b_int8" && !sig.weights.model3b) {
    return { ok: false, error: "not_installed", message: "缺少 SeedVR2 3B INT8 基础权重，请先安装或修复插件。" };
  }

  const ready = await ensureReady();
  if (!ready.ok) return { ok: false, error: ready.error || "backend", message: ready.message || "后端没起来" };

  const port = ready.port || cfg.port;
  const ac = new AbortController();
  const isSandbox = p.sandboxMode === true;
  const silentUi = p.silentUi === true;
  if (typeof p.onProgress === "function") sandboxProgressHook = p.onProgress;
  activeJob = { nodeId: p.nodeId || "", startedAt: Date.now(), signal: ac, promptId: "" };
  const t0 = Date.now();
  let uploadedName = "";
  let comfyOutputSrc = "";

  try {
    const hdr = fw.probeImageHeader(inputPath);
    const scaleMode = fw.scaleModeOf(p.scaleMode);
    const colorFix = fw.colorFixOf(p.colorFix);
    const maxLongSide = fw.clampInt(p.maxLongSide, fw.MIN_LONG_SIDE, fw.MAX_LONG_SIDE, fw.DEFAULT_LONG_SIDE);

    emitProgress({ phase: "upscale", step: "upload", pct: 10, message: "上传图像到 SeedVR2…" });
    uploadedName = await uploadFile(port, inputPath);

    const built = fw.buildImageUpscaleWorkflow({
      inputImageName: uploadedName,
      origWidth: hdr ? hdr.width : Number(p.origWidth) || 0,
      origHeight: hdr ? hdr.height : Number(p.origHeight) || 0,
      hasAlpha: !!(hdr && hdr.hasAlpha),
      scaleMode,
      maxLongSide,
      modelVariant: variant,
      colorFix,
      seed: p.seed,
      filenamePrefix: isSandbox ? "mtnode_sandbox_sr" : "mtnode_sr",
    });
    const graph = built.workflow;

    const fp = comfyRuntime.graphExecutionFingerprint(graph);
    if (p.forceFresh === true || upscaleGraphCache.has(fp)) {
      appendConsole("[cache] 检测到与当前 ComfyUI 会话已缓存图一致 → 清理执行缓存后重新执行");
      await comfyRuntime.clearComfyExecutionCache(port, { unloadModels: false });
      upscaleGraphCache.clear();
    }

    let entry = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const runGraph = comfyRuntime.stampOutputNodePrefixes(graph);
      const posted = await httpJson(port, "POST", "/prompt", { prompt: runGraph, client_id: "mtnode-imageupscale" }, 60000);
      if (!posted || posted.status !== 200 || !posted.json || !posted.json.prompt_id) {
        const detail = posted && (posted.text || "").slice(0, 600);
        throw new Error("comfy_reject: " + detail);
      }
      const promptId = posted.json.prompt_id;
      activeJob.promptId = promptId;
      const targetTxt = built.meta.targetWidth && built.meta.targetHeight ? `${built.meta.targetWidth}×${built.meta.targetHeight}` : scaleMode;
      emitProgress({ phase: "upscale", step: "running", pct: 35, message: `SeedVR2 超分推理中 (${targetTxt})…`, promptId });

      entry = await waitPrompt(port, promptId, ac.signal);
      if (attempt === 0 && comfyRuntime.isFullyCachedExecution(runGraph, entry && entry.status && entry.status.messages)) {
        appendConsole("[cache] ComfyUI 命中预存执行缓存 → 清理执行缓存并重试一次");
        try {
          await httpJson(port, "POST", "/free", { unload_models: true, free_memory: true }, 20000);
        } catch {}
        upscaleGraphCache.clear();
        comfyRuntime.clearPortCacheTracker(port);
        await new Promise((res) => setTimeout(res, 800));
        continue;
      }
      break;
    }

    upscaleGraphCache.mark(fp);
    const img = firstImageOf(entry);
    if (!img) throw new Error("no_output: ComfyUI 完成但没有返回图像");
    const src = path.join(comfyRoot(cfg.installDir), "output", img.subfolder || "", img.filename);
    comfyOutputSrc = src;
    if (!fs.existsSync(src)) throw new Error("output_missing: " + src);

    let out = "";
    if (p.outputPath) {
      out = String(p.outputPath);
      mk(path.dirname(out));
    } else {
      const dir = outputRootFor(p);
      const baseName = String(p.outputName || "").replace(/[^\w.-]+/g, "_").replace(/^\.+/, "");
      out = baseName ? path.join(dir, baseName.endsWith(".png") ? baseName : baseName + ".png") : uniquePath(dir, "sr-" + stamp(), ".png");
      mk(path.dirname(out));
    }
    fs.copyFileSync(src, out);
    const outHdr = fw.probeImageHeader(out);
    const seconds = Math.round((Date.now() - t0) / 100) / 10;
    const outW = outHdr ? outHdr.width : built.meta.targetWidth;
    const outH = outHdr ? outHdr.height : built.meta.targetHeight;

    emitProgress({ phase: "upscale", step: "done", pct: 100, message: `超分完成 (${outW}×${outH})`, path: out, seconds });
    appendConsole(`[upscale] done in ${seconds}s (${outW}x${outH}, ${variant}, ${scaleMode}) -> ${out}`);
    return {
      ok: true,
      path: out,
      width: outW,
      height: outH,
      origWidth: hdr ? hdr.width : 0,
      origHeight: hdr ? hdr.height : 0,
      modelVariant: variant,
      scaleMode,
      colorFix,
      seconds,
    };
  } catch (e) {
    const msg = String((e && e.message) || e);
    const isCancelled = msg === "cancelled" || (ac.signal && ac.signal.aborted);
    appendConsole("[upscale] " + (isCancelled ? "cancelled" : "failed: " + msg));
    if (!isCancelled && !silentUi) {
      reportErr("upscale_failed", "超分失败：" + msg.slice(0, 500), { phase: "upscale" });
    }
    emitProgress({ phase: "upscale", step: isCancelled ? "cancelled" : "error", message: isCancelled ? "已取消" : msg.slice(0, 300), error: !isCancelled });
    if (isCancelled) return { ok: false, cancelled: true, error: "cancelled", message: "已取消" };
    return { ok: false, error: "upscale_failed", message: msg };
  } finally {
    sandboxProgressHook = null;
    activeJob = null;
    if (uploadedName) {
      try {
        const upFp = path.join(comfyRoot(cfg.installDir), "input", uploadedName);
        if (fs.existsSync(upFp)) fs.unlinkSync(upFp);
      } catch {}
    }
    if (isSandbox && comfyOutputSrc) {
      try {
        if (fs.existsSync(comfyOutputSrc)) fs.unlinkSync(comfyOutputSrc);
      } catch {}
    }
  }
}

async function cancelUpscale() {
  const job = activeJob;
  if (!job) return { ok: true };
  try { job.signal.abort(); } catch {}
  const port = loadConfig().port;
  try { await httpJson(port, "POST", "/interrupt", {}, 5000); } catch {}
  if (job.promptId) {
    try { await httpJson(port, "POST", "/queue", { delete: [job.promptId] }, 5000); } catch {}
  }
  appendConsole("[upscale] cancel requested");
  return { ok: true };
}

/* ───────────────────────── 状态 / 控制台窗 ───────────────────────── */

function packVersion() {
  try {
    return String(readJson(path.join(bundledPackRoot(), "manifest.json"), {}).version || "");
  } catch {
    return "";
  }
}

async function statusForUi() {
  const cfg = loadConfig();
  const sig = projectSignals(cfg.installDir);
  const running = await probeBackend(cfg.port);
  const gpu = await queryGpu();
  return {
    ok: true,
    id: PLUGIN_ID,
    nodeKind: NODE_KIND,
    version: packVersion(),
    diskHintGb: DISK_HINT_GB,
    minVramGb: MIN_VRAM_GB,
    installDir: cfg.installDir,
    port: cfg.port,
    modelVariant: cfg.modelVariant,
    vramMode: cfg.vramMode,
    installed: sig.installed || sig.ready,
    installed3b: sig.weights.model3b,
    installed7b: sig.weights.model7b,
    installedVae: sig.weights.vae,
    ready: sig.ready,
    running,
    phase: !sig.ready ? "not_installed" : running ? "ready" : "idle",
    installing,
    busy: !!activeJob,
    gpu,
    lock: lock.refreshStaleLock(),
  };
}

function openConsoleWindow() {
  if (consoleWin && !consoleWin.isDestroyed()) {
    consoleWin.show();
    consoleWin.focus();
    return { ok: true };
  }
  consoleWin = new BrowserWindow({
    width: 1000,
    height: 740,
    minWidth: 820,
    minHeight: 540,
    title: "SeedVR2 图像超分辨率控制台",
    backgroundColor: comfyTheme.windowBgForTheme(comfyTheme.currentTheme()),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload-imageupscale.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  comfyTheme.registerThemeWindow(consoleWin);
  consoleWin.loadFile(path.join(__dirname, "ui", "index.html"));
  consoleWin.on("closed", () => {
    consoleWin = null;
    if (!backendRunning()) stopGpuPolling();
  });
  return { ok: true };
}

function closeConsoleWindow() {
  try {
    if (consoleWin && !consoleWin.isDestroyed()) consoleWin.close();
  } catch {}
  consoleWin = null;
  return { ok: true };
}

async function pickInstallDir() {
  const win = (typeof getMainWin === "function" && getMainWin()) || consoleWin || null;
  const r = await dialog.showOpenDialog(win || undefined, {
    title: "选择 SeedVR2 图像超分辨率 安装目录",
    properties: ["openDirectory", "createDirectory"],
  });
  if (r.canceled || !r.filePaths || !r.filePaths[0]) return { ok: false, canceled: true };
  const safe = isSafeInstallDir(r.filePaths[0]);
  if (!safe.ok) return { ok: false, error: safe.error };
  saveConfig({ installDir: safe.path });
  return { ok: true, dir: safe.path };
}

/* ───────────────────────── 自检 ───────────────────────── */

async function selfcheckImageUpscale(ctx) {
  const C = ctx || {};
  const steps = [];
  const step = (title, status, detail) => {
    const s = { title, status, detail: detail || "" };
    steps.push(s);
    try { C.step && C.step(s); } catch {}
  };
  const cfg = loadConfig();
  const sig = projectSignals(cfg.installDir);
  step("安装目录与 ComfyUI", sig.scaffold ? "ok" : "fail", sig.scaffold ? cfg.installDir : "缺少 ComfyUI/main.py");
  step("隔离 Python 环境", sig.venv ? "ok" : "fail", sig.venv ? venvPython(cfg.installDir) : "缺少 venv");
  step(
    "SeedVR2 基础权重（3B INT8 + EMA VAE）",
    sig.weights.model3b && sig.weights.vae ? "ok" : "fail",
    sig.weights.model3b && sig.weights.vae ? "已就位" : "3B INT8 或 EMA VAE 缺项",
  );
  step(
    "7B Sharp INT8（可选高精模型）",
    sig.weights.model7b ? "ok" : "warn",
    sig.weights.model7b ? fw.unetName("7b_sharp_int8") : "未安装（可在控制台按需下载）",
  );
  const ready = await startBackend();
  step("后端可启动", ready.ok ? "ok" : "fail", ready.ok ? "端口 " + cfg.port : ready.message || ready.error);
  if (ready.ok) {
    try {
      const info = await httpJson(cfg.port, "GET", "/object_info/SeedVR2Conditioning", null, 10000);
      const hasSeedvr = !!(info && info.status === 200 && info.json && info.json.SeedVR2Conditioning);
      step(
        "原生 SeedVR2 节点",
        hasSeedvr ? "ok" : "fail",
        hasSeedvr ? "SeedVR2Conditioning + SeedVR2Preprocess + SeedVR2PostProcessing" : "缺少原生 SeedVR2 节点",
      );
    } catch (e) {
      step("原生节点校验", "fail", String((e && e.message) || e));
    }
  }
  const ok = steps.every((s) => s.status !== "fail");
  return { ok, steps, note: ok ? "SeedVR2 图像超分辨率后端与节点就绪" : "存在未通过项" };
}

function vramHooks() {
  return {
    isRunning: async () => probeBackend(loadConfig().port),
    isBusy: () => !!(activeJob && activeJob.nodeId),
    soft: async () => {
      try {
        const port = loadConfig().port;
        await httpJson(port, "POST", "/free", { unload_models: true, free_memory: true }, 20000);
        upscaleGraphCache.clear();
        comfyRuntime.clearPortCacheTracker(port);
        return { ok: true };
      } catch (e) {
        return { ok: false, error: String((e && e.message) || e) };
      }
    },
    hard: async () => stopBackend(),
  };
}

function getInstalledWeights() {
  try {
    const cfg = loadConfig();
    return comfyRuntime.listInstalledWeights(comfyRoot(cfg.installDir)).flat || [];
  } catch {
    return [];
  }
}

function installedWeightsList() {
  const cfg = loadConfig();
  const sig = projectSignals(cfg.installDir);
  return {
    flat: getInstalledWeights(),
    weights: sig.weights,
  };
}

async function getCapabilityForCompute() {
  const cfg = loadConfig();
  const sig = projectSignals(cfg.installDir);
  const gpu = await queryGpu();
  const freeGb = gpu && gpu.hasNvidia && gpu.totalMb > 0 ? Math.max(0, (gpu.totalMb - (gpu.usedMb || 0)) / 1024) : 0;
  return {
    ready: sig.ready,
    weights: sig.weights,
    installedWeights: getInstalledWeights(),
    port: cfg.port,
    freeVramGb: Math.round(freeGb * 10) / 10,
  };
}

async function upscaleImageForCompute(params, onProgress) {
  return upscaleImage(
    Object.assign({}, params || {}, {
      sandboxMode: true,
      silentUi: true,
      onProgress: typeof onProgress === "function" ? onProgress : undefined,
    }),
  );
}

/* ───────────────────────── IPC 注册 ───────────────────────── */

function registerImageUpscaleIpc(opts) {
  opts = opts || {};
  getDataDir = opts.getDataDir || getDataDir;
  getMainWin = opts.getMainWin || getMainWin;
  appRoot = opts.appRoot || path.join(__dirname, "..");
  assetDirFor = typeof opts.assetDirFor === "function" ? opts.assetDirFor : null;
  mk(root());
  appendConsole("[boot] imageupscale module registered (data=" + root() + " port=" + loadConfig().port + ")");

  pluginErrors.registerPluginHost({
    id: PLUGIN_ID,
    name: "SeedVR2 图像超分辨率",
    skillName: INSTALL_SKILL,
    getInstallDir: () => loadConfig().installDir || "",
    tailConsole: (n) => consoleTail(n),
    restart: async () => {
      await stopBackend();
      return startBackend();
    },
  });

  installHost.registerInstallTarget({
    id: PLUGIN_ID,
    key: "imageupscale",
    name: "SeedVR2 图像超分辨率",
    skill: INSTALL_SKILL,
    kindLabel: "本地后端",
    packRoots: [bundledPackRoot()],
    getInstallDir: () => loadConfig().installDir || "",
    cancel: async () => {
      installCancel = true;
      installKill.cancelInstall(PLUGIN_ID);
      return { ok: true };
    },
  });

  selfcheck.registerPluginSelfcheck({
    id: PLUGIN_ID,
    key: "imageupscale",
    label: "SeedVR2 图像超分辨率",
    kind: "image",
    check: (ctx) => selfcheckImageUpscale(ctx),
  });

  lock.registerHostProbe("imageupscale", {
    isBusy: () => (activeJob && activeJob.nodeId) || "",
    isAlive: () => backendRunning(),
  });

  ipcMain.handle("imageupscale:getStatus", async () => statusForUi());
  ipcMain.handle("imageupscale:pickInstallDir", async () => pickInstallDir());
  ipcMain.handle("imageupscale:pickTestImage", async () => {
    const win = consoleWin || (typeof getMainWin === "function" && getMainWin()) || null;
    const r = await dialog.showOpenDialog(win || undefined, {
      title: "选择测试图像",
      properties: ["openFile"],
      filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "bmp"] }],
    });
    if (r.canceled || !r.filePaths || !r.filePaths[0]) return { ok: false, canceled: true };
    return { ok: true, path: r.filePaths[0] };
  });
  ipcMain.handle("imageupscale:setInstallDir", async (e, dir) => {
    const safe = isSafeInstallDir(dir);
    if (!safe.ok) return { ok: false, error: safe.error };
    saveConfig({ installDir: safe.path });
    return { ok: true, dir: safe.path };
  });
  ipcMain.handle("imageupscale:setConfig", async (e, patch) => {
    const p = patch || {};
    const next = {};
    if (p.port != null) next.port = Math.max(1024, Math.min(65535, Number(p.port) || DEFAULT_PORT));
    if (p.modelVariant != null) next.modelVariant = fw.variantOf(p.modelVariant);
    if (p.vramMode != null) next.vramMode = ["auto", "low", "normal"].includes(p.vramMode) ? p.vramMode : "auto";
    if (p.installDir != null) {
      const safe = isSafeInstallDir(p.installDir);
      if (!safe.ok) return { ok: false, error: safe.error };
      next.installDir = safe.path;
    }
    saveConfig(next);
    return { ok: true, config: loadConfig() };
  });
  ipcMain.handle("imageupscale:install", async (e, o) => installProject(o || {}));
  ipcMain.handle("imageupscale:cancelInstall", async () => {
    installCancel = true;
    installKill.cancelInstall(PLUGIN_ID);
    return { ok: true };
  });
  ipcMain.handle("imageupscale:start", async () => startBackend());
  ipcMain.handle("imageupscale:stop", async () => stopBackend());
  ipcMain.handle("imageupscale:ensureReady", async () => ensureReady());
  ipcMain.handle("imageupscale:upscale", async (e, params) => upscaleImage(params || {}));
  ipcMain.handle("imageupscale:cancelUpscale", async () => cancelUpscale());
  ipcMain.handle("imageupscale:download7B", async () => download7BWeight());
  ipcMain.handle("imageupscale:getLock", async () => lock.refreshStaleLock());
  ipcMain.handle("imageupscale:gpuProbe", async () => queryGpu());
  ipcMain.handle("imageupscale:consoleTail", async (e, n) => ({ ok: true, text: consoleTail(n) }));
  ipcMain.handle("imageupscale:consoleClear", async () => {
    try { fs.writeFileSync(consoleLogPath(), "", "utf8"); } catch {}
    return { ok: true };
  });
  ipcMain.handle("imageupscale:open", async (e, o) => openConsoleWindow(o || {}));
  ipcMain.handle("imageupscale:close", async () => closeConsoleWindow());
  ipcMain.handle("imageupscale:openPath", async (e, p) => {
    const target = String(p || "");
    if (target && fs.existsSync(target)) shell.openPath(target);
    return { ok: true };
  });
  ipcMain.handle("imageupscale:removePluginMeta", async () => {
    try { fs.unlinkSync(cfgPath()); } catch {}
    return { ok: true };
  });
}

function shutdownImageUpscaleUiOnly() {
  closeConsoleWindow();
}

module.exports = {
  registerImageUpscaleIpc,
  statusForUi,
  upscaleImage,
  upscaleImageForCompute,
  getCapabilityForCompute,
  cancelUpscale,
  startBackend,
  stopBackend,
  stopBackendForVram: stopBackend,
  ensureReady,
  selfcheckImageUpscale,
  download7BWeight,
  getInstalledWeights,
  installedWeightsList,
  vramHooks,
  shutdownImageUpscaleUiOnly,
  PLUGIN_ID,
  NODE_KIND,
  INSTALL_SKILL,
  PACK_ID,
  DEFAULT_PORT,
  DISK_HINT_GB,
  MIN_VRAM_GB,
};
