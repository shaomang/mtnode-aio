"use strict";
/**
 * MOSS Image 本地出图插件宿主（moss-image-local / mossimage_gen）。
 *
 * 形态与 krea2 / qwenimage 一致：**主进程宿主 + 统一 ComfyUI 控制台 + LoRA 管理库**。
 * 后端是**独立安装**的一份 ComfyUI（`<安装目录>/ComfyUI`，默认端口 8194），
 * 图用 ComfyUI 原生节点拼出（UNETLoader / CLIPLoader(type=moss_image) / LoraLoaderModelOnly /
 * SkipLayerGuidanceDiTSimple / TemporalScoreRescaling / SamplerER_SDE / TextEncodeMOSSImageEdit），
 * 见 mossimage/mossimage-workflows.js。
 *
 * 数据只写 `%APPDATA%\pipeline-console\moss-image-local\`，绝不写应用目录。
 */

const { BrowserWindow, ipcMain, app, shell, dialog } = require("electron");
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
const fw = require("./mossimage-workflows.js");
const lorasLib = require("./mossimage-loras.js");
const comfyWf = require("../comfy/comfy-workflows.js");
const comfyRuntime = require("../comfy/comfy-runtime.js");
const mossimageGraphCache = comfyRuntime.createGraphCacheTracker();
const comfyConsole = require("../comfy/main-comfy-console.js");
const assetDl = require("../comfy/comfy-asset-downloader.js");

const PLUGIN_ID = "moss-image-local";
const NODE_KIND = "mossimage_gen";
const INSTALL_SKILL = "moss-image-local-install";
const PACK_ID = "moss-image-local";
const DEFAULT_PORT = 8194;
const DISK_HINT_GB = 35;
const MIN_VRAM_GB = 12;
const BACKEND_READY_TIMEOUT_MS = 180 * 1000;
const GENERATE_TIMEOUT_MS = 30 * 60 * 1000;
const CONSOLE_MAX_BYTES = 512 * 1024;

let getDataDir = () => path.join(app.getPath("userData"), PLUGIN_ID);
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
const activeLoraDownloads = new Map();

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
function loraMetaPath() {
  return path.join(root(), "loras-meta.json");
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
    precision: fw.variantOf(c.precision || "sft_int8"),
    vramMode: ["auto", "low", "normal"].includes(c.vramMode) ? c.vramMode : "auto",
  };
}
function saveConfig(patch) {
  const next = Object.assign(loadConfig(), patch || {});
  writeJson(cfgPath(), next);
  return next;
}
function loadLoraMeta() {
  return readJson(loraMetaPath(), {}) || {};
}
function saveLoraMeta(meta) {
  writeJson(loraMetaPath(), meta || {});
}

function bundledPackRoot() {
  if (app.isPackaged && process.resourcesPath) {
    const fromRes = path.join(process.resourcesPath, "mossimage-pack");
    if (fs.existsSync(fromRes)) return fromRes;
  }
  const here = path.join(appRoot || path.join(__dirname, ".."), "mossimage-pack");
  if (fs.existsSync(here)) return here;
  return path.join(appRoot || path.join(__dirname, ".."), "moss-image-local-pack");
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
function lorasRoot(installDir) {
  return path.join(comfyRoot(installDir), "models", "loras");
}

function projectSignals(installDir) {
  const dir = String(installDir || "");
  const comfy = comfyRoot(dir);
  const scaffold = !!dir && fs.existsSync(path.join(comfy, "main.py"));
  const venv = !!dir && fs.existsSync(venvPython(dir));
  const sftInt8 = !!dir && fs.existsSync(modelPath(dir, path.join("diffusion_models", fw.unetName("sft_int8"))));
  const sftBf16 = !!dir && fs.existsSync(modelPath(dir, path.join("diffusion_models", fw.unetName("sft_bf16"))));
  const baseInt8 = !!dir && fs.existsSync(modelPath(dir, path.join("diffusion_models", fw.unetName("base_int8"))));
  const baseBf16 = !!dir && fs.existsSync(modelPath(dir, path.join("diffusion_models", fw.unetName("base_bf16"))));
  const clipW4A8 = !!dir && fs.existsSync(modelPath(dir, path.join("text_encoders", fw.clipName("sft_int8"))));
  const clipInt8 = !!dir && fs.existsSync(modelPath(dir, path.join("text_encoders", fw.clipName("sft_bf16"))));
  const vaeSmall = !!dir && fs.existsSync(modelPath(dir, path.join("vae", fw.vaeName("sft_int8"))));
  const vaeFull = !!dir && fs.existsSync(modelPath(dir, path.join("vae", fw.vaeName("sft_bf16"))));
  const editLora = !!dir && fs.existsSync(modelPath(dir, path.join("loras", fw.EDIT_LORA)));
  const loras = dir ? lorasLib.scanLocalLoras(lorasRoot(dir)).map((x) => x.filename) : [];
  const hasAnyUnet = sftInt8 || sftBf16 || baseInt8 || baseBf16;
  const weights = {
    sftInt8,
    sftBf16,
    baseInt8,
    baseBf16,
    clipW4A8,
    clipInt8,
    vaeSmall,
    vaeFull,
    editLora,
  };
  return {
    comfy,
    scaffold,
    venv,
    weights,
    loras,
    ready: scaffold && venv && hasAnyUnet && (clipW4A8 || clipInt8) && (vaeSmall || vaeFull),
    installed: scaffold && venv,
  };
}

/* ───────────────────────── 日志 / 事件 ───────────────────────── */

function consoleLogPath() {
  return path.join(mk(root()), "backend.log");
}
function appendConsole(line) {
  const s = String(line || "");
  if (!s) return;
  mk(root());
  try {
    const st = fs.statSync(consoleLogPath());
    if (st.size > CONSOLE_MAX_BYTES) fs.writeFileSync(consoleLogPath(), "", "utf8");
  } catch {}
  try {
    fs.appendFileSync(consoleLogPath(), s.replace(/\r?\n$/, "") + "\n", "utf8");
  } catch {}
  try {
    if (consoleWin && !consoleWin.isDestroyed()) consoleWin.webContents.send("mossimage:console", { line: s });
  } catch {}
  if (_comfyReg) _comfyReg.broadcastEvent("comfy:console", { pluginId: PLUGIN_ID, line: s });
}
function consoleTail(maxLines) {
  try {
    const txt = fs.readFileSync(consoleLogPath(), "utf8");
    const n = Math.max(1, Math.min(2000, Number(maxLines) || 300));
    return txt.split(/\r?\n/).slice(-n).join("\n");
  } catch {
    return "";
  }
}

function installLogPath() {
  return path.join(mk(root()), "install.log");
}
function resetInstallLog(lines) {
  mk(root());
  const head = (Array.isArray(lines) ? lines : []).map((l) => String(l == null ? "" : l).replace(/\r?\n$/, ""));
  try {
    fs.writeFileSync(installLogPath(), head.join("\n") + "\n", "utf8");
  } catch {}
}
function appendInstallLog(line) {
  const s = String(line == null ? "" : line).replace(/\r?\n$/, "");
  if (!s) return;
  try {
    fs.appendFileSync(installLogPath(), s + "\n", "utf8");
  } catch {}
}
function installLogTail(maxLines) {
  try {
    const txt = fs.readFileSync(installLogPath(), "utf8");
    const n = Math.max(1, Math.min(2000, Number(maxLines) || 120));
    return txt.split(/\r?\n/).slice(-n).join("\n");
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
  if (_comfyReg) {
    if (channel === "mossimage:progress") _comfyReg.broadcastEvent("comfy:progress", { pluginId: PLUGIN_ID, ...(payload || {}) });
    if (channel === "mossimage:gpu") _comfyReg.broadcastEvent("comfy:gpu", { pluginId: PLUGIN_ID, ...(payload || {}) });
    if (channel === "mossimage:loraProgress") _comfyReg.broadcastEvent("comfy:loraProgress", { pluginId: PLUGIN_ID, ...(payload || {}) });
  }
}
function emitProgress(p) {
  const payload = Object.assign({ pluginId: PLUGIN_ID, phase: "", step: "", pct: 0, message: "", nodeId: (activeJob && activeJob.nodeId) || "" }, p || {});
  if (typeof sandboxProgressHook === "function") {
    try { sandboxProgressHook(payload); } catch {}
  }
  broadcast("mossimage:progress", payload);
}
function emitLoraProgress(p) {
  broadcast("mossimage:loraProgress", Object.assign({ pluginId: PLUGIN_ID }, p || {}));
}
function notifyConsoleChanged() {
  broadcast("mossimage:consoleChanged", { open: !!(consoleWin && !consoleWin.isDestroyed()), at: Date.now() });
}
function notifyLorasChanged() {
  broadcast("mossimage:lorasChanged", { at: Date.now() });
  notifyConsoleChanged();
}

function reportErr(code, message, detail) {
  try {
    pluginErrors.reportPluginError({
      pluginId: PLUGIN_ID,
      name: "MOSS Image",
      code: String(code || "mossimage_error"),
      message: String(message || "MOSS Image 后端出错"),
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
        headers: data
          ? { "Content-Type": "application/json", "Content-Length": data.length }
          : undefined,
        timeout: timeoutMs || 15000,
      },
      (res) => {
        let buf = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (buf += c));
        res.on("end", () => {
          let json = null;
          try {
            json = JSON.parse(buf);
          } catch {}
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
    const name = path.basename(filePath || "ref.png");
    const boundary = "----MTMossImg" + crypto.randomBytes(8).toString("hex");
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
      name +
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

/* ───────────────────────── 安装 ───────────────────────── */

function installArgs(installDir, opts) {
  const args = ["-InstallDir", installDir, "-DiskHintGb", String(DISK_HINT_GB)];
  if (opts && opts.forceHardware) args.push("-Force");
  if (opts && opts.skipWeights) args.push("-SkipWeights");
  if (opts && opts.skipSmoke) args.push("-SkipSmoke");
  if (opts && opts.includeBase) args.push("-IncludeBase");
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
      resolve(out);
    });
  });
}

async function installProject(opts) {
  if (installing) return { ok: false, error: "busy", message: "已有安装在进行中" };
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
      message: "没检测到 NVIDIA 显卡：MOSS Image 本机推理只支持 CUDA；确认不了就勾「强制继续」再装。",
    };
  }
  saveConfig({ installDir });
  installCancel = false;
  installing = true;
  try {
    installHost.beginPluginInstall({
      id: PLUGIN_ID,
      action: opts && opts.action === "update" ? "update" : "install",
      installDir,
    });
  } catch (e) {
    appendConsole("[install] begin window session failed: " + String((e && e.message) || e));
  }
  try {
    const script = path.join(bundledPackRoot(), "scripts", "install.ps1");
    if (!fs.existsSync(script)) throw new Error("安装脚本缺失：" + script);
    await runPs(script, installArgs(installDir, opts), "MOSS Image", installDir);
    const sig = projectSignals(installDir);
    if (!sig.ready) throw new Error("安装脚本结束但项目不完整（ComfyUI / venv / SFT INT8 权重缺项）");
    writeJson(path.join(installDir, ".install-ok"), { ok: true, at: Date.now() });
    appendInstallLog("[host] project ok -> .install-ok " + path.join(installDir, ".install-ok"));
    installHost.finishPluginInstall({ id: PLUGIN_ID, ok: true });
    emitProgress({ phase: "install", step: "done", message: "安装完成", pct: 100 });
    return {
      ok: true,
      installDir,
      log: installLogPath(),
      project: { sftInt8: sig.weights.sftInt8, baseInt8: sig.weights.baseInt8 },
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

/* ───────────────────────── LoRA 与可选权重管理 ───────────────────────── */

function isValidSafetensorsFile(filePath) {
  try {
    const st = fs.statSync(filePath);
    if (!st || st.size < 1024 * 1024) return false;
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

function buildDownloadUrlChain(opts) {
  const urls = [];
  const push = (u) => {
    const s = String(u || "").trim();
    if (s && !urls.includes(s)) urls.push(s);
  };
  if (opts.msRepo && opts.relPath) {
    push("https://www.modelscope.cn/models/" + opts.msRepo + "/resolve/master/" + opts.relPath);
    push("https://www.modelscope.cn/api/v1/models/" + opts.msRepo + "/repo?Revision=master&FilePath=" + opts.relPath);
  }
  if (opts.repo && opts.relPath) {
    push(mirrors.HF_ENDPOINT + "/" + opts.repo + "/resolve/main/" + opts.relPath);
    push(mirrors.HF_OFFICIAL + "/" + opts.repo + "/resolve/main/" + opts.relPath);
  }
  if (opts.customUrl) {
    const raw = String(opts.customUrl || "").trim();
    if (/^https?:\/\/huggingface\.co\//i.test(raw)) {
      push(raw.replace(/^https?:\/\/huggingface\.co/i, mirrors.HF_ENDPOINT));
    }
    push(raw);
  }
  return urls;
}

function downloadUrlsToSources(urls) {
  return (Array.isArray(urls) ? urls : []).map((raw) => {
    const url = String(raw || "").trim();
    let provider = "mirror";
    if (/modelscope\.cn/i.test(url)) provider = "modelscope";
    else if (/hf-mirror/i.test(url)) provider = "hf-mirror";
    else if (/huggingface\.co/i.test(url)) provider = "huggingface";
    else {
      try { provider = new URL(url).hostname; } catch {}
    }
    return { provider, url };
  });
}

async function downloadWithResumableChain(urls, destPath, label, { signal, onProgress, expectedBytes } = {}) {
  try {
    const r = await assetDl.downloadResumableFile({
      sources: downloadUrlsToSources(urls),
      destPath,
      partPath: destPath + ".part",
      minBytes: 1024 * 1024,
      expectedBytes: Number(expectedBytes) || 0,
      validateFile: (fp) => isValidSafetensorsFile(fp),
      signal,
      onLog: (line) => appendConsole(line),
      onProgress,
      meta: { kind: "model", label },
    });
    return { ok: true, provider: r.provider, path: destPath };
  } catch (err) {
    const aborted = (signal && signal.aborted) || assetDl.isAbortError(err);
    return {
      ok: false,
      error: aborted ? "cancelled" : "download_failed",
      paused: aborted,
      resumable: true,
      message: aborted ? "已暂停下载，已保留断点续传进度" : String((err && err.message) || err),
    };
  }
}

function listLoras() {
  const cfg = loadConfig();
  const dir = cfg.installDir ? lorasRoot(cfg.installDir) : "";
  const local = dir ? lorasLib.scanLocalLoras(dir) : [];
  const meta = loadLoraMeta();
  const items = lorasLib.mergeLoraCatalog(local, meta, activeLoraDownloads);
  return {
    ok: true,
    installDir: cfg.installDir || "",
    lorasDir: dir,
    items,
    presets: lorasLib.STYLE_PRESETS,
  };
}

async function downloadLora(req) {
  const r = req && typeof req === "object" ? req : {};
  const cfg = loadConfig();
  const safe = isSafeInstallDir(cfg.installDir);
  if (!safe.ok || !projectSignals(safe.path).installed) {
    return { ok: false, error: "not_installed", message: "请先安装 MOSS Image 插件后端，再下载 LoRA。" };
  }
  const dir = mk(lorasRoot(safe.path));
  const curated = lorasLib.getCuratedById(r.id || r.filename || "");
  let filename = curated ? curated.filename : String(r.filename || "").trim();
  if (!filename && r.url) {
    try {
      const u = new URL(String(r.url).trim());
      filename = path.basename(decodeURIComponent(u.pathname || ""));
    } catch {}
  }
  if (!lorasLib.isSafeLoraFilename(filename)) {
    return { ok: false, error: "invalid_filename", message: "LoRA 文件名必须为合法的单段 .safetensors 文件名" };
  }
  if (activeLoraDownloads.has(filename)) {
    return { ok: false, error: "busy", message: `${filename} 正在下载中` };
  }
  const urls = curated
    ? buildDownloadUrlChain(curated)
    : buildDownloadUrlChain({ customUrl: r.url });
  if (!urls.length) {
    return { ok: false, error: "missing_url", message: "缺少有效的 LoRA 下载地址" };
  }

  const destPath = path.join(dir, filename);
  const taskKey = `${PLUGIN_ID}::lora::${filename}`;
  return await comfyConsole.downloadMgr.runTask({
    taskKey,
    pluginId: PLUGIN_ID,
    workflowId: filename,
    kind: "model",
    label: `LoRA ${filename}`,
    executor: async ({ signal, reportProgress }) => {
      activeLoraDownloads.set(filename, { active: true, pct: 0, status: "准备下载…" });
      emitLoraProgress({ filename, active: true, pct: 0, taskKey, status: "准备下载…" });
      try {
        const res = await downloadWithResumableChain(urls, destPath, `LoRA ${filename}`, {
          signal,
          expectedBytes: curated && curated.sizeBytes ? curated.sizeBytes : 0,
          onProgress: (ev) => {
            const stText = `下载中 ${ev.pct || 0}%`;
            activeLoraDownloads.set(filename, {
              active: true,
              pct: ev.pct || 0,
              speedBps: ev.speedBps || 0,
              status: stText,
            });
            emitLoraProgress({
              filename,
              active: true,
              taskKey,
              pct: ev.pct || 0,
              speedBps: ev.speedBps || 0,
              receivedBytes: ev.receivedBytes || 0,
              totalBytes: ev.totalBytes || 0,
              provider: ev.provider || "",
              status: stText,
            });
            reportProgress(ev);
          },
        });
        if (!res.ok) {
          emitLoraProgress({
            filename,
            active: false,
            pct: 0,
            error: !res.paused,
            paused: !!res.paused,
            taskKey,
            status: res.message || "下载失败",
          });
          return res;
        }
        if (!curated) {
          const meta = loadLoraMeta();
          meta[filename] = Object.assign({}, meta[filename] || {}, {
            name: String(r.name || filename.replace(/\.safetensors$/i, "")),
            triggerWords: String(r.triggerWords || "").trim(),
            defaultStrength: r.defaultStrength != null ? Number(r.defaultStrength) : 0.85,
            category: String(r.category || "custom"),
            description: String(r.description || `从链接下载：${String(r.url || "").slice(0, 120)}`),
          });
          saveLoraMeta(meta);
        }
        emitLoraProgress({ filename, active: false, pct: 100, done: true, taskKey, status: "已就绪" });
        notifyLorasChanged();
        return { ok: true, filename, path: destPath };
      } finally {
        activeLoraDownloads.delete(filename);
      }
    },
  });
}

async function pickAndImportLoraFile() {
  const win = (typeof getMainWin === "function" && getMainWin()) || consoleWin || null;
  const picked = await dialog.showOpenDialog(win || undefined, {
    title: "导入本地 MOSS Image LoRA（.safetensors）",
    filters: [{ name: "LoRA Safetensors", extensions: ["safetensors"] }],
    properties: ["openFile", "multiSelections"],
  });
  if (picked.canceled || !picked.filePaths || !picked.filePaths.length) {
    return { ok: false, canceled: true };
  }
  const imported = [];
  for (const fp of picked.filePaths) {
    const r = await importLoraFile({ filePath: fp });
    if (r && r.ok) imported.push(r.filename);
  }
  return imported.length
    ? { ok: true, imported }
    : { ok: false, error: "import_failed", message: "未成功导入有效 .safetensors 文件" };
}

async function importLoraFile(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const srcPath = String(o.filePath || "").trim();
  if (!srcPath || !fs.existsSync(srcPath)) {
    return { ok: false, error: "file_not_found", message: "找不到指定的 LoRA 文件" };
  }
  const cfg = loadConfig();
  const safe = isSafeInstallDir(cfg.installDir);
  if (!safe.ok || !projectSignals(safe.path).installed) {
    return { ok: false, error: "not_installed", message: "请先安装 MOSS Image 插件后端，再导入 LoRA。" };
  }
  const filename = path.basename(srcPath);
  if (!lorasLib.isSafeLoraFilename(filename)) {
    return { ok: false, error: "invalid_filename", message: "仅支持单段文件名且扩展名为 .safetensors" };
  }
  if (!isValidSafetensorsFile(srcPath)) {
    return { ok: false, error: "invalid_safetensors", message: "文件过小或不是有效的 .safetensors 模型文件" };
  }
  const destDir = mk(lorasRoot(safe.path));
  const destPath = path.join(destDir, filename);
  if (path.resolve(srcPath).toLowerCase() !== path.resolve(destPath).toLowerCase()) {
    fs.copyFileSync(srcPath, destPath);
  }
  if (o.name || o.triggerWords || o.defaultStrength != null || o.description) {
    const meta = loadLoraMeta();
    meta[filename] = Object.assign({}, meta[filename] || {}, {
      ...(o.name ? { name: String(o.name) } : {}),
      ...(o.triggerWords != null ? { triggerWords: String(o.triggerWords) } : {}),
      ...(o.defaultStrength != null ? { defaultStrength: Number(o.defaultStrength) } : {}),
      ...(o.description ? { description: String(o.description) } : {}),
    });
    saveLoraMeta(meta);
  }
  notifyLorasChanged();
  return { ok: true, filename, path: destPath };
}

function updateLoraMeta(filename, patch) {
  const fn = String(filename || "").trim();
  if (!lorasLib.isSafeLoraFilename(fn)) {
    return { ok: false, error: "invalid_filename", message: "非法的 LoRA 文件名" };
  }
  const p = patch && typeof patch === "object" ? patch : {};
  const meta = loadLoraMeta();
  const cur = meta[fn] || {};
  meta[fn] = Object.assign({}, cur, {
    ...(p.name != null ? { name: String(p.name).trim().slice(0, 80) } : {}),
    ...(p.triggerWords != null ? { triggerWords: String(p.triggerWords).trim().slice(0, 300) } : {}),
    ...(p.defaultStrength != null
      ? { defaultStrength: Math.round(Math.max(-2, Math.min(2, Number(p.defaultStrength) || 0.85)) * 100) / 100 }
      : {}),
    ...(p.description != null ? { description: String(p.description).trim().slice(0, 400) } : {}),
  });
  saveLoraMeta(meta);
  notifyLorasChanged();
  return { ok: true, filename: fn, meta: meta[fn] };
}

function deleteLora(filename) {
  const fn = String(filename || "").trim();
  if (!lorasLib.isSafeLoraFilename(fn)) {
    return { ok: false, error: "invalid_filename", message: "非法的 LoRA 文件名" };
  }
  const cfg = loadConfig();
  if (!cfg.installDir) return { ok: false, error: "not_installed" };
  const target = path.join(lorasRoot(cfg.installDir), fn);
  try {
    if (fs.existsSync(target)) fs.unlinkSync(target);
  } catch (e) {
    return { ok: false, error: "delete_failed", message: String((e && e.message) || e) };
  }
  notifyLorasChanged();
  return { ok: true, filename: fn };
}

async function downloadOptionalWeight(variant) {
  const cfg = loadConfig();
  const safe = isSafeInstallDir(cfg.installDir);
  if (!safe.ok || !projectSignals(safe.path).installed) {
    return { ok: false, error: "not_installed", message: "请先安装 MOSS Image 基础环境后再下载扩展权重。" };
  }
  const v = String(variant || "").trim().toLowerCase();
  const specs = {
    sft_bf16: [
      { rel: "diffusion_models/moss_image_sft_bf16.safetensors", label: "MOSS Image SFT BF16 (10.2GB)" },
      { rel: "text_encoders/qwen3.5_9b_int8_convrot.safetensors", label: "Qwen3.5-9B INT8 (9.7GB)" },
      { rel: "vae/flux2-vae.safetensors", label: "FLUX.2 VAE Full (336MB)" },
    ],
    base_int8: [{ rel: "diffusion_models/moss_image_base_int8_convrot.safetensors", label: "MOSS Image Base INT8 (5.4GB)" }],
    base_bf16: [
      { rel: "diffusion_models/moss_image_base_bf16.safetensors", label: "MOSS Image Base BF16 (10.2GB)" },
      { rel: "text_encoders/qwen3.5_9b_int8_convrot.safetensors", label: "Qwen3.5-9B INT8 (9.7GB)" },
      { rel: "vae/flux2-vae.safetensors", label: "FLUX.2 VAE Full (336MB)" },
    ],
    edit_lora: [{ rel: "loras/moss_image_edit_lora_rank_64_bf16.safetensors", label: "Edit Rank-64 LoRA (297MB)" }],
  };
  const targets = specs[v];
  if (!targets) return { ok: false, error: "unknown_variant", message: "未知的可选权重档位：" + v };

  const taskKey = `${PLUGIN_ID}::weight::${v}`;
  return await comfyConsole.downloadMgr.runTask({
    taskKey,
    pluginId: PLUGIN_ID,
    workflowId: v,
    kind: "model",
    label: targets.map((x) => x.label).join(" + "),
    total: targets.length,
    executor: async ({ signal, reportProgress }) => {
      for (let i = 0; i < targets.length; i++) {
        const item = targets[i];
        const dest = path.join(comfyRoot(safe.path), "models", item.rel.replace(/\//g, path.sep));
        if (isValidSafetensorsFile(dest)) continue;
        const urls = buildDownloadUrlChain({
          msRepo: "Comfy-Org/MOSS-Image",
          repo: "Comfy-Org/MOSS-Image",
          relPath: item.rel,
        });
        const res = await downloadWithResumableChain(urls, dest, item.label, {
          signal,
          onProgress: (ev) => {
            reportProgress({ ...ev, index: i + 1, total: targets.length });
            emitProgress({ phase: "weights", step: v, pct: ev.pct, message: `下载 ${item.label} (${ev.pct}%)` });
          },
        });
        if (!res.ok) return res;
      }
      notifyConsoleChanged();
      notifyLorasChanged();
      return { ok: true, variant: v };
    },
  });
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
        message: "还没设置安装目录：请在「插件 · MOSS Image」里先安装。",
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
          if (freeGb < 14.0) useLowVram = true;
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
  mossimageGraphCache.clear();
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
          if (freeGb < 13.5) {
            appendConsole(`[ensure] free VRAM dropped to ${freeGb.toFixed(1)}G while running in normalvram -> restarting in --lowvram`);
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
    broadcast("mossimage:gpu", g);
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

/* ───────────────────────── 生成 ───────────────────────── */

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
  while (Date.now() - t0 < GENERATE_TIMEOUT_MS) {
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
    await new Promise((res) => setTimeout(res, 1500));
  }
  throw new Error("generate_timeout");
}

function firstImageOf(entry) {
  const outs = (entry && entry.outputs) || {};
  for (const k of Object.keys(outs)) {
    const imgs = outs[k] && outs[k].images;
    if (Array.isArray(imgs) && imgs.length) return imgs[0];
  }
  return null;
}

/**
 * 出一张图。
 */
async function generate(params) {
  const p = params || {};
  if (activeJob) return { ok: false, error: "busy", message: "已有一个生成任务在跑（本机同时只出一个）" };
  const cfg = loadConfig();
  const sig = projectSignals(cfg.installDir);
  if (!sig.ready)
    return { ok: false, error: "not_installed", message: "插件未安装或基础权重缺失：请在「插件 · MOSS Image」里安装。" };

  const customWfId = resolveCustomWorkflowId(p);
  const directGraph =
    (p.rawGraph && typeof p.rawGraph === "object" && p.rawGraph) ||
    (p.customWorkflowGraph && typeof p.customWorkflowGraph === "object" && p.customWorkflowGraph) ||
    null;

  const variant = fw.variantOf(p.precision || p.variant || cfg.precision);
  const wfMode = String(p.workflowMode || "").trim().toLowerCase();

  if (!customWfId && !directGraph) {
    if (variant === "sft_bf16" && (!sig.weights.sftBf16 || !sig.weights.clipInt8 || !sig.weights.vaeFull)) {
      return { ok: false, error: "not_installed", message: "缺少 MOSS Image SFT BF16 权重：请在控制台补下载或改用 SFT INT8。" };
    }
    if (variant === "base_int8" && !sig.weights.baseInt8) {
      return { ok: false, error: "not_installed", message: "缺少 MOSS Image Base INT8 权重：请在控制台补下载或改用 SFT INT8。" };
    }
    if (variant === "base_bf16" && (!sig.weights.baseBf16 || !sig.weights.clipInt8 || !sig.weights.vaeFull)) {
      return { ok: false, error: "not_installed", message: "缺少 MOSS Image Base BF16 全精度权重：请在控制台补下载或改用 SFT INT8。" };
    }
  }

  const cleanLoras = lorasLib.sanitizeLoraList(p.loras);
  const refsPre = (Array.isArray(p.refs) ? p.refs : []).filter((f) => f && fs.existsSync(f)).slice(0, fw.MAX_REFS);
  const hasMaskPre = !!(p.maskPath && fs.existsSync(p.maskPath));
  const needsEditLora = !customWfId && !directGraph && !hasMaskPre && (refsPre.length > 0 || wfMode === "edit");

  if (!customWfId && !directGraph) {
    const installedSet = new Set(sig.loras.map((x) => x.toLowerCase()));
    const missingLoras = [];
    for (const l of cleanLoras) {
      if (l.enabled && !installedSet.has(l.name.toLowerCase())) missingLoras.push(l.name);
    }
    if (needsEditLora) {
      const edName = lorasLib.isSafeLoraFilename(p.editLora) ? p.editLora : fw.EDIT_LORA;
      if (!installedSet.has(edName.toLowerCase()) && !missingLoras.includes(edName)) {
        missingLoras.push(edName);
      }
    }
    if (missingLoras.length) {
      return {
        ok: false,
        error: "missing_lora",
        missingLoras,
        message: "缺少所选 LoRA：" + missingLoras.join("、") + "（请在节点设置里点「一键下载」或控制台「LoRA 库」安装）",
      };
    }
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
  const uploadedComfyNames = [];
  let comfyOutputSrc = "";
  try {
    if (customWfId || directGraph) {
      const dir = outputRootFor(p);
      const r = await comfyRuntime.runCustomWorkflow({
        port,
        library: workflowLibrary(),
        workflowId: customWfId,
        rawGraph: directGraph,
        wfParams: p.wfParams,
        wfParamValues: p.wfParamValues || p.wfValues,
        wfOutputs: p.wfOutputs,
        customOutputNodeId: p.customOutputNodeId,
        seed: p.seed,
        outDir: dir,
        sandboxMode: isSandbox,
        forceOutputPrefix: p.forceOutputPrefix || (isSandbox ? "mtnode_sandbox_mossimage_" + (p.nodeId || "job") : ""),
        preferredOutputKind: "image",
        signal: ac.signal,
        forceFresh: p.forceFresh === true,
        onProgress: (ev) => emitProgress({ phase: "generate", ...ev }),
      });
      if (!r || !r.ok) {
        throw new Error((r && (r.message || r.error)) || "自定义工作流执行失败");
      }
      const seconds = Math.round((Date.now() - t0) / 100) / 10;
      emitProgress({ phase: "generate", step: "done", pct: 100, message: "出图完成", path: r.path, seconds });
      return { ok: true, path: r.path, outputs: r.outputs, seconds, promptId: r.promptId || "" };
    }

    const uploads = [];
    for (const f of refsPre) {
      const upName = await uploadFile(port, f);
      uploads.push(upName);
      uploadedComfyNames.push(upName);
    }
    let maskName = "";
    if (hasMaskPre) {
      maskName = await uploadFile(port, p.maskPath);
      uploadedComfyNames.push(maskName);
    }

    const width = fw.align16(p.width);
    const height = fw.align16(p.height);
    const finalPrompt = lorasLib.mergeTriggerWords(p.prompt, cleanLoras, loadLoraMeta());

    const graph = fw.buildGraph({
      prompt: finalPrompt,
      negative: p.negative,
      width,
      height,
      steps: p.steps,
      cfg: p.cfg,
      seed: p.seed,
      denoise: p.denoise,
      precision: variant,
      workflowMode: wfMode,
      hiresScale: p.hiresScale,
      hiresDenoise: p.hiresDenoise,
      hiresSteps: p.hiresSteps,
      editLora: p.editLora,
      editLoraStrength: p.editLoraStrength,
      promptEnhance: !!p.promptEnhance,
      loras: cleanLoras,
      refs: maskName ? refsPre.slice(0, 1).map(() => uploads[0]) : uploads,
      mask: maskName,
      filenamePrefix: isSandbox ? "mtnode_sandbox_mossimage" : "mossimage",
    });

    const fp = comfyRuntime.graphExecutionFingerprint(graph);
    if (p.forceFresh === true || mossimageGraphCache.has(fp)) {
      appendConsole("[cache] 检测到与当前 ComfyUI 会话已缓存图一致 → 清理执行缓存后重新执行");
      await comfyRuntime.clearComfyExecutionCache(port, { unloadModels: false });
      mossimageGraphCache.clear();
    }

    let promptId = "";
    let entry = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const runGraph = comfyRuntime.stampOutputNodePrefixes(graph);
      const posted = await httpJson(port, "POST", "/prompt", { prompt: runGraph, client_id: "mtnode-mossimage" }, 60000);
      if (!posted || posted.status !== 200 || !posted.json || !posted.json.prompt_id) {
        const detail = posted && (posted.text || "").slice(0, 600);
        throw new Error("comfy_reject: " + detail);
      }
      promptId = posted.json.prompt_id;
      activeJob.promptId = promptId;
      emitProgress({ phase: "generate", step: "queued", pct: 20, message: "已提交 ComfyUI", promptId });

      entry = await waitPrompt(port, promptId, ac.signal);
      if (attempt === 0 && comfyRuntime.isFullyCachedExecution(runGraph, entry && entry.status && entry.status.messages)) {
        appendConsole("[cache] ComfyUI 命中预存执行缓存 → 清理执行缓存并重试一次");
        try {
          await httpJson(port, "POST", "/free", { unload_models: true, free_memory: true }, 20000);
        } catch {}
        mossimageGraphCache.clear();
        comfyRuntime.clearPortCacheTracker(port);
        await new Promise((res) => setTimeout(res, 800));
        continue;
      }
      break;
    }
    mossimageGraphCache.mark(fp);
    const img = firstImageOf(entry);
    if (!img) throw new Error("no_output: ComfyUI 完成但没有返回图像");
    const src = path.join(comfyRoot(cfg.installDir), "output", img.subfolder || "", img.filename);
    comfyOutputSrc = src;
    if (!fs.existsSync(src)) throw new Error("output_missing: " + src);

    const dir = outputRootFor(p);
    const out = uniquePath(dir, "mossimage-" + stamp(), ".png");
    fs.copyFileSync(src, out);
    const seconds = Math.round((Date.now() - t0) / 100) / 10;
    emitProgress({ phase: "generate", step: "done", pct: 100, message: "出图完成", path: out, seconds });
    appendConsole("[gen] done in " + seconds + "s -> " + out);
    return { ok: true, path: out, seconds, promptId };
  } catch (e) {
    const msg = String((e && e.message) || e);
    appendConsole("[gen] failed: " + msg);
    if (msg !== "cancelled" && !silentUi) reportErr("generate_failed", "出图失败：" + msg.slice(0, 500), { phase: "generate" });
    emitProgress({ phase: "generate", step: "error", message: msg.slice(0, 300), error: true });
    return { ok: false, error: msg === "cancelled" ? "cancelled" : "generate_failed", message: msg };
  } finally {
    sandboxProgressHook = null;
    activeJob = null;
    if (isSandbox) {
      try {
        if (comfyOutputSrc && fs.existsSync(comfyOutputSrc)) fs.unlinkSync(comfyOutputSrc);
      } catch {}
      const inDir = path.join(comfyRoot(cfg.installDir), "input");
      for (const nm of uploadedComfyNames) {
        try {
          const fp = path.join(inDir, String(nm || ""));
          if (nm && fs.existsSync(fp)) fs.unlinkSync(fp);
        } catch {}
      }
    }
  }
}

async function cancelGenerate() {
  const job = activeJob;
  if (!job) return { ok: true };
  try {
    job.signal.abort();
  } catch {}
  const port = loadConfig().port;
  try {
    await httpJson(port, "POST", "/interrupt", {}, 5000);
  } catch {}
  if (job.promptId) {
    try {
      await httpJson(port, "POST", "/queue", { delete: [job.promptId] }, 5000);
    } catch {}
  }
  appendConsole("[gen] cancel requested");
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
    precision: cfg.precision,
    vramMode: cfg.vramMode,
    installed: sig.installed || sig.ready,
    installedSftInt8: sig.weights.sftInt8,
    installedSftBf16: sig.weights.sftBf16,
    installedBaseInt8: sig.weights.baseInt8,
    installedBaseBf16: sig.weights.baseBf16,
    installedEditLora: sig.weights.editLora,
    installedLoras: sig.loras,
    ready: sig.ready,
    running,
    phase: !sig.ready ? "not_installed" : running ? "ready" : "idle",
    installing,
    busy: !!activeJob,
    gpu,
    lock: lock.refreshStaleLock(),
  };
}

let _wfLibrary = null;
let _comfyEditor = null;
let _comfyReg = null;

function builtinTemplates() {
  return [
    {
      id: "builtin:sft",
      mode: "sft",
      title: "MOSS Image · SFT INT8 标准快出（25 步）",
      notes: "官方默认 SFT INT8（SkipLayerGuidanceDiTSimple + er_sde / simple / 25 步），中英双语排版与长提示词稳定直出。",
      graph: fw.buildGraph({
        variant: "sft_int8",
        workflowMode: "sft",
        prompt: "Editorial poster of a moss-covered knight in lush ruins, giant cream serif title \"MOSS IMAGE\" across the top, soft volumetric sunlight",
        width: 1024,
        height: 1024,
        steps: 25,
        cfg: 2.5,
        seed: 42,
      }),
    },
    {
      id: "builtin:hires",
      mode: "hires",
      title: "MOSS Image · 二阶段 Hires + TSR 精修",
      notes: "Pass 1 构图采样 → Lanczos 1.5x 放大 → TemporalScoreRescaling(0.95) Pass 2 细节精修，大幅提升发丝与材质清晰度。",
      graph: fw.buildGraph({
        variant: "sft_int8",
        workflowMode: "hires",
        hiresScale: 1.5,
        hiresDenoise: 0.38,
        hiresSteps: 12,
        prompt: "cinematic anime illustration, silver-haired heroine bathed in dramatic rim lighting, fine iris details, shallow depth of field",
        width: 1536,
        height: 1024,
        steps: 22,
        cfg: 2.5,
        seed: 42,
      }),
    },
    {
      id: "builtin:pro_tsr",
      mode: "pro_tsr",
      title: "MOSS Image · 社区 Pro-TSR 电影光影精绘（30 步）",
      notes: "SkipLayerGuidanceDiTSimple(end=0.7) + ModelSamplingAuraFlow(shift=5) + TemporalScoreRescaling + SamplerER_SDE 质感全开。",
      graph: fw.buildGraph({
        variant: "sft_int8",
        workflowMode: "pro_tsr",
        prompt: "Editorial cinema still, rain-slicked neon alley at night with warm lantern glow, shopfront signage reading \"新境咖啡 OPEN\", 85mm shallow DOF",
        negative: fw.DEFAULT_NEG,
        width: 1248,
        height: 832,
        steps: 30,
        cfg: 3.0,
        seed: 42,
      }),
    },
    {
      id: "builtin:edit",
      mode: "edit",
      title: "MOSS Image · 参考图指令修图（Edit Rank-64）",
      notes: "官方 moss_image_edit_lora_rank_64_bf16 + TextEncodeMOSSImageEdit，保持人物主体并按指令替换服饰或场景。",
      graph: fw.buildGraph({
        variant: "sft_int8",
        workflowMode: "edit",
        prompt: "Change only the jacket to a sleek black leather trench coat, keep face, hair and background unchanged",
        width: 1024,
        height: 1024,
        steps: 30,
        cfg: 4.0,
        seed: 42,
        refs: ["example_ref.png"],
      }),
    },
  ];
}

function workflowLibrary() {
  const dataDir = typeof getDataDir === "function" ? getDataDir() : root();
  const cDir = comfyRoot(loadConfig().installDir);
  const wfDir = cDir ? path.join(cDir, "user", "default", "workflows") : "";
  if (!_wfLibrary) {
    _wfLibrary = comfyWf.createWorkflowStore({
      pluginId: PLUGIN_ID,
      dataDir,
      builtinTemplates: builtinTemplates(),
      comfyUserWorkflowsDir: wfDir,
      defaultOutputKind: "image",
    }).library;
  } else {
    _wfLibrary.setComfyDir(wfDir);
  }
  return _wfLibrary;
}

function resolveCustomWorkflowId(params) {
  const o = params && typeof params === "object" ? params : {};
  const direct = String(o.customWorkflowId || "").trim();
  if (direct) return direct;
  const legacy = String(o.workflowId || "").trim();
  if (!legacy) return "";
  try {
    return workflowLibrary().get(legacy) ? legacy : "";
  } catch {
    return "";
  }
}

function comfyEditorCtrl() {
  if (!_comfyEditor) {
    _comfyEditor = comfyRuntime.createComfyEditorController({
      pluginId: PLUGIN_ID,
      getLibrary: () => workflowLibrary(),
      getComfyDir: () => comfyRoot(loadConfig().installDir),
      getPort: () => Number(loadConfig().port) || DEFAULT_PORT,
      ensureRunning: () => ensureReady(),
      onWorkflowSynced: (info) => { if (_comfyReg) _comfyReg.notifyWorkflowSynced(info); },
      broadcast: (ch, payload) => { if (_comfyReg) _comfyReg.broadcastEvent(ch, payload); },
    });
  }
  return _comfyEditor;
}

function openConsoleWindow(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  if (_comfyReg) return _comfyReg.openConsoleWindow(o);
  if (consoleWin && !consoleWin.isDestroyed()) {
    consoleWin.show();
    consoleWin.focus();
    return { ok: true };
  }
  consoleWin = new BrowserWindow({
    width: 1080,
    height: 760,
    minWidth: 860,
    minHeight: 560,
    title: "MOSS Image 控制台",
    backgroundColor: comfyTheme.windowBgForTheme(comfyTheme.currentTheme()),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload-mossimage.js"),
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
  if (_comfyReg) {
    try { _comfyReg.closeConsoleWindow(); } catch {}
  }
  try {
    if (consoleWin && !consoleWin.isDestroyed()) consoleWin.close();
  } catch {}
  consoleWin = null;
  return { ok: true };
}

async function pickInstallDir() {
  const win = (typeof getMainWin === "function" && getMainWin()) || consoleWin || null;
  const r = await dialog.showOpenDialog(win || undefined, {
    title: "选择 MOSS Image 安装目录",
    properties: ["openDirectory", "createDirectory"],
  });
  if (r.canceled || !r.filePaths || !r.filePaths[0]) return { ok: false, canceled: true };
  const safe = isSafeInstallDir(r.filePaths[0]);
  if (!safe.ok) return { ok: false, error: safe.error };
  saveConfig({ installDir: safe.path });
  return { ok: true, dir: safe.path };
}

/* ───────────────────────── 自检 ───────────────────────── */

async function selfcheckMossImage(ctx) {
  const C = ctx || {};
  const steps = [];
  const step = (title, status, detail) => {
    const s = { title, status, detail: detail || "" };
    steps.push(s);
    try {
      C.step && C.step(s);
    } catch {}
  };
  const cfg = loadConfig();
  const sig = projectSignals(cfg.installDir);
  step("安装目录与 ComfyUI", sig.scaffold ? "ok" : "fail", sig.scaffold ? cfg.installDir : "缺少 ComfyUI/main.py");
  step("隔离 Python 环境", sig.venv ? "ok" : "fail", sig.venv ? venvPython(cfg.installDir) : "缺少 venv");
  step(
    "基础扩散权重、编码器与 VAE",
    (sig.weights.sftInt8 || sig.weights.sftBf16 || sig.weights.baseInt8 || sig.weights.baseBf16) &&
      (sig.weights.clipW4A8 || sig.weights.clipInt8) &&
      (sig.weights.vaeSmall || sig.weights.vaeFull)
      ? "ok"
      : "fail",
    sig.ready ? "已就位" : "权重缺项",
  );
  step(
    "Edit Rank-64 LoRA",
    sig.weights.editLora ? "ok" : "warn",
    sig.weights.editLora ? fw.EDIT_LORA : "未安装（可在 LoRA 库一键补齐）",
  );
  const ready = await startBackend();
  step("后端可启动", ready.ok ? "ok" : "fail", ready.ok ? "端口 " + cfg.port : ready.message || ready.error);
  if (ready.ok) {
    try {
      const info = await httpJson(cfg.port, "GET", "/object_info/CLIPLoader", null, 10000);
      const txt = JSON.stringify((info && info.json) || {});
      const hasMoss = !!(info && info.status === 200 && txt.includes("moss_image"));
      step("原生 MOSS Image 编码器类型", hasMoss ? "ok" : "fail", hasMoss ? "CLIPLoader(type=moss_image)" : "ComfyUI 版本过旧，CLIPLoader 缺少 moss_image");
      const slgInfo = await httpJson(cfg.port, "GET", "/object_info/SkipLayerGuidanceDiTSimple", null, 10000);
      const hasSlg = !!(slgInfo && slgInfo.status === 200 && slgInfo.json && slgInfo.json.SkipLayerGuidanceDiTSimple);
      step("原生 SLG 与 LoRA 加载器", hasSlg ? "ok" : "fail", hasSlg ? "SkipLayerGuidanceDiTSimple + LoraLoaderModelOnly" : "缺少 SkipLayerGuidanceDiTSimple");
    } catch (e) {
      step("原生节点校验", "fail", String((e && e.message) || e));
    }
  }
  const ok = steps.every((s) => s.status !== "fail");
  return { ok, steps, note: ok ? "MOSS Image 后端与节点就绪" : "存在未通过项" };
}

function vramHooks() {
  return {
    isRunning: async () => probeBackend(loadConfig().port),
    isBusy: () => !!(activeJob && activeJob.nodeId),
    soft: async () => {
      try {
        const port = loadConfig().port;
        await httpJson(port, "POST", "/free", { unload_models: true, free_memory: true }, 20000);
        mossimageGraphCache.clear();
        comfyRuntime.clearPortCacheTracker(port);
        return { ok: true };
      } catch (e) {
        return { ok: false, error: String((e && e.message) || e) };
      }
    },
    hard: async () => stopBackend(),
  };
}

/* ───────────────────────── IPC 注册 ───────────────────────── */

function registerMossImageIpc(opts) {
  opts = opts || {};
  getDataDir = opts.getDataDir || getDataDir;
  getMainWin = opts.getMainWin || getMainWin;
  appRoot = opts.appRoot || path.join(__dirname, "..");
  assetDirFor = typeof opts.assetDirFor === "function" ? opts.assetDirFor : null;
  mk(root());
  appendConsole("[boot] mossimage module registered (data=" + root() + " port=" + loadConfig().port + ")");

  pluginErrors.registerPluginHost({
    id: PLUGIN_ID,
    name: "MOSS Image",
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
    key: "mossimage",
    name: "MOSS Image",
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
    key: "mossimage",
    label: "MOSS Image",
    kind: "image",
    check: (ctx) => selfcheckMossImage(ctx),
  });

  lock.registerHostProbe("mossimage", {
    isBusy: () => (activeJob && activeJob.nodeId) || "",
    isAlive: () => backendRunning(),
  });

  _comfyReg = comfyConsole.registerComfyPlugin({
    pluginId: PLUGIN_ID,
    title: "MOSS Image",
    subtitle: "5B 单流 DiT + Qwen3.5-9B（独立 ComfyUI :8194 · 双语排版 / Hires+TSR / 修图 r64 / 多 LoRA 组合）",
    defaultPort: DEFAULT_PORT,
    nodeKind: NODE_KIND,
    defaultOutputKind: "image",
    hasLoraManager: true,
    loraApi: {
      listLoras: () => listLoras(),
      downloadLora: (req) => downloadLora(req),
      importLoraFile: (o) => importLoraFile(o),
      pickLoraFile: () => pickAndImportLoraFile(),
      updateLoraMeta: (fn, patch) => updateLoraMeta(fn, patch),
      deleteLora: (fn) => deleteLora(fn),
      downloadOptionalWeight: (v) => downloadOptionalWeight(v),
    },
    getPort: () => Number(loadConfig().port) || DEFAULT_PORT,
    getComfyDir: () => comfyRoot(loadConfig().installDir),
    getLibrary: () => workflowLibrary(),
    getEditor: () => comfyEditorCtrl(),
    getStatus: async () => {
      const st = await statusForUi();
      return {
        ...st,
        config: { precision: st.precision, vramMode: st.vramMode },
      };
    },
    start: () => startBackend(),
    stop: () => stopBackend(),
    forceKill: () => stopBackend(),
    gpuProbe: () => queryGpu(),
    consoleTail: (n) => ({ ok: true, text: consoleTail(n) }),
    consoleClear: () => {
      try { fs.writeFileSync(consoleLogPath(), "", "utf8"); } catch {}
      return { ok: true };
    },
    setRuntimeConfig: async (patch) => {
      const p = patch || {};
      const next = {};
      if (p.precision != null) next.precision = fw.variantOf(p.precision);
      if (p.vramMode != null) next.vramMode = ["auto", "low", "normal"].includes(p.vramMode) ? p.vramMode : "auto";
      saveConfig(next);
      return { ok: true, config: loadConfig() };
    },
    runPlayground: async (pl) => generate({
      nodeId: "playground",
      customWorkflowId: pl.workflowId,
      wfParams: pl.wfParams,
      wfParamValues: pl.wfParamValues,
      wfOutputs: pl.wfOutputs,
      seed: Math.floor(Math.random() * 1e9),
    }),
    cancelGenerate: () => cancelGenerate(),
    runtimeFields: [
      {
        key: "precision",
        label: "默认模型档位",
        type: "select",
        options: [
          { value: "sft_int8", label: "SFT INT8（5.4GB · 默认 · 25 步快出）" },
          { value: "sft_bf16", label: "SFT BF16（10.2GB · 24G+ 显卡 · 需补下载）" },
          { value: "base_int8", label: "Base INT8（5.4GB · 30 步 · 需补下载）" },
          { value: "base_bf16", label: "Base BF16（10.2GB · 24G+ 显卡 · 需补下载）" },
        ],
      },
      {
        key: "vramMode",
        label: "显存策略",
        type: "select",
        options: [
          { value: "auto", label: "自动（按空闲显存切换）" },
          { value: "normal", label: "常规（normalvram）" },
          { value: "low", label: "低显存（lowvram）" },
        ],
      },
    ],
  });

  ipcMain.handle("mossimage:getStatus", async () => statusForUi());
  ipcMain.handle("mossimage:pickInstallDir", async () => pickInstallDir());
  ipcMain.handle("mossimage:setInstallDir", async (e, dir) => {
    const safe = isSafeInstallDir(dir);
    if (!safe.ok) return { ok: false, error: safe.error };
    saveConfig({ installDir: safe.path });
    return { ok: true, dir: safe.path };
  });
  ipcMain.handle("mossimage:setConfig", async (e, patch) => {
    const p = patch || {};
    const next = {};
    if (p.port != null) next.port = Math.max(1024, Math.min(65535, Number(p.port) || DEFAULT_PORT));
    if (p.precision != null) next.precision = fw.variantOf(p.precision);
    if (p.vramMode != null) next.vramMode = ["auto", "low", "normal"].includes(p.vramMode) ? p.vramMode : "auto";
    if (p.installDir != null) {
      const safe = isSafeInstallDir(p.installDir);
      if (!safe.ok) return { ok: false, error: safe.error };
      next.installDir = safe.path;
    }
    saveConfig(next);
    return { ok: true, config: loadConfig() };
  });
  ipcMain.handle("mossimage:install", async (e, o) => installProject(o || {}));
  ipcMain.handle("mossimage:cancelInstall", async () => {
    installCancel = true;
    installKill.cancelInstall(PLUGIN_ID);
    return { ok: true };
  });
  ipcMain.handle("mossimage:start", async () => startBackend());
  ipcMain.handle("mossimage:stop", async () => stopBackend());
  ipcMain.handle("mossimage:ensureReady", async () => ensureReady());
  ipcMain.handle("mossimage:generate", async (e, params) => generate(params || {}));
  ipcMain.handle("mossimage:cancelGenerate", async () => cancelGenerate());
  ipcMain.handle("mossimage:getLock", async () => lock.refreshStaleLock());
  ipcMain.handle("mossimage:gpuProbe", async () => queryGpu());
  ipcMain.handle("mossimage:consoleTail", async (e, n) => ({ ok: true, text: consoleTail(n) }));
  ipcMain.handle("mossimage:consoleClear", async () => {
    try { fs.writeFileSync(consoleLogPath(), "", "utf8"); } catch {}
    return { ok: true };
  });
  ipcMain.handle("mossimage:open", async (e, o) => openConsoleWindow(o || {}));
  ipcMain.handle("mossimage:close", async () => closeConsoleWindow());
  ipcMain.handle("mossimage:openPath", async (e, p) => {
    const target = String(p || "");
    if (target && fs.existsSync(target)) shell.openPath(target);
    return { ok: true };
  });
  ipcMain.handle("mossimage:removePluginMeta", async () => {
    try { fs.unlinkSync(cfgPath()); } catch {}
    return { ok: true };
  });
  /* LoRA 库与扩展权重管理通道 */
  ipcMain.handle("mossimage:listLoras", async () => listLoras());
  ipcMain.handle("mossimage:downloadLora", async (e, req) => downloadLora(req || {}));
  ipcMain.handle("mossimage:importLoraFile", async (e, o) => importLoraFile(o || {}));
  ipcMain.handle("mossimage:pickLoraFile", async () => pickAndImportLoraFile());
  ipcMain.handle("mossimage:updateLoraMeta", async (e, { filename, patch } = {}) => updateLoraMeta(filename, patch));
  ipcMain.handle("mossimage:deleteLora", async (e, filename) => deleteLora(filename));
  ipcMain.handle("mossimage:downloadWeight", async (e, variant) => downloadOptionalWeight(variant));
}

function shutdownMossImageUiOnly() {
  closeConsoleWindow();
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
    loras: sig.loras || [],
    weights: sig.weights,
  };
}

module.exports = {
  registerMossImageIpc,
  statusForUi,
  generate,
  cancelGenerate,
  startBackend,
  stopBackend,
  ensureReady,
  selfcheckMossImage,
  workflowLibrary,
  getInstalledWeights,
  installedWeightsList,
  listLoras,
  downloadLora,
  vramHooks,
  shutdownMossImageUiOnly,
  PLUGIN_ID,
  NODE_KIND,
  INSTALL_SKILL,
  PACK_ID,
  DEFAULT_PORT,
  DISK_HINT_GB,
  MIN_VRAM_GB,
};
