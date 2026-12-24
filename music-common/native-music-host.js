"use strict";
/**
 * music-common/native-music-host.js — 原生 C++ 音频插件公共宿主工厂。
 *
 * 5 个独立插件（ace-flash-local / ace-step-local / stem-sep-local / audio-restore-local / audio-midi-local）
 * 各自持有独立的 PLUGIN_ID、端口、安装目录、数据目录、控制台窗与后端进程，共享这一份基础设施。
 *
 * 硬性纪律：
 *   1. installHost.registerInstallTarget 与 selfcheck.registerPluginSelfcheck **必须**写在各插件
 *      <dir>/main-<dir>.js 中（test/smoke-install-window.js 会按源码字符串静态扫描），不藏在这里；
 *   2. 所有用户数据（config.json / console.log / backend-pid.json / installed.json / 临时 WAV）
 *      只写入 <dataDir>/<dataSubdir>/ 或用户选定的安装目录，严禁写入 MTNode 应用安装目录。
 */
const { BrowserWindow, ipcMain, dialog, screen, app } = require("electron");
const path = require("path");
const fs = require("fs");
const { spawn, spawnSync } = require("child_process");
const { gpuExecFile } = require("../gpu-poll.js");
const pluginErrors = require("../plugin-error-repair.js");
const installHost = require("../plugins/main-install.js");
const stepReporter = require("../plugins/install-step-reporter.js");
const installKill = require("../plugins/install-cancel.js");
const { ensureKitForUiDir } = require("../plugins/plugin-kit-sync.js");
const mirrors = require("../cn-mirrors.js");
const comfyTheme = require("../comfy/comfy-theme.js");
const {
  refreshStaleLock,
  tryAcquireLock,
  releaseLock,
  busyMessage,
  registerHostProbe,
} = require("../media-gen-global-lock.js");
const clients = require("./engine-clients.js");

const CONSOLE_LOG_MAX = 2 * 1024 * 1024;
const START_TIMEOUT_MS = 90000;

function mk(p) {
  fs.mkdirSync(p, { recursive: true });
  return p;
}
function readJson(p, fb) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return fb;
  }
}
function writeJson(p, v) {
  mk(path.dirname(p));
  const tmp = p + ".tmp" + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(v, null, 2), "utf8");
  fs.renameSync(tmp, p);
}
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function normPath(p) {
  return path.resolve(String(p || "")).replace(/[\\/]+$/, "").toLowerCase();
}

function validateInstallDir(dir, appRootPath) {
  const raw = String(dir || "").trim();
  if (!raw) return { ok: false, error: "empty_dir", message: "请先选择安装目录" };
  let resolved;
  try {
    resolved = path.resolve(raw);
  } catch {
    return { ok: false, error: "bad_dir", message: "安装目录路径无效" };
  }
  const parsed = path.parse(resolved);
  if (normPath(resolved) === normPath(parsed.root)) {
    return { ok: false, error: "refuse_root", message: "安装目录不能是盘符根目录，请选一个子目录" };
  }
  const low = normPath(resolved);
  const sysRoots = [
    process.env.WINDIR,
    process.env.SystemRoot,
    process.env.ProgramFiles,
    process.env["ProgramFiles(x86)"],
  ]
    .filter(Boolean)
    .map(normPath);
  for (const s of sysRoots) {
    if (low === s || low.startsWith(s + path.sep)) {
      return { ok: false, error: "refuse_system", message: "安装目录不能在系统目录内，请换一个普通数据目录" };
    }
  }
  const ar = normPath(appRootPath || path.join(__dirname, ".."));
  if (ar && (low === ar || low.startsWith(ar + path.sep))) {
    return { ok: false, error: "refuse_app_dir", message: "安装目录不能在 MTNode 应用安装目录内" };
  }
  return { ok: true, dir: resolved };
}

function copyDirRecursive(src, dst) {
  if (!fs.existsSync(src)) return;
  mk(dst);
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dst, ent.name);
    if (ent.isDirectory()) {
      copyDirRecursive(s, d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

function findFileRecursive(dir, targetName, maxDepth) {
  const depth = maxDepth == null ? 4 : maxDepth;
  if (depth < 0 || !dir || !fs.existsSync(dir)) return "";
  const low = String(targetName || "").toLowerCase();
  let ents;
  try {
    ents = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return "";
  }
  for (const e of ents) {
    if (!e.isDirectory() && e.name.toLowerCase() === low) return path.join(dir, e.name);
  }
  for (const e of ents) {
    if (e.isDirectory() && e.name !== "models" && e.name !== "temp") {
      const hit = findFileRecursive(path.join(dir, e.name), targetName, depth - 1);
      if (hit) return hit;
    }
  }
  return "";
}

/**
 * 自动探测 CUDA 13 / CUDA 12 运行时 DLL 目录（cublas64_*.dll / cublasLt64_*.dll）。
 * 优先读 exe 同目录的 runtime.json（build: "cuda13" / "cuda12"）；
 * 若同目录已齐全则返回 []，否则扫描同级插件目录与标准 CUDA Toolkit 安装路径。
 */
function discoverCudaDllDirs(installDir, exePath) {
  const exeDir = exePath ? path.dirname(String(exePath)) : "";
  const rtMeta = exeDir ? readJson(path.join(exeDir, "runtime.json"), null) : null;
  const build = String((rtMeta && rtMeta.build) || "").toLowerCase();
  const candidatesByVer = {
    "13": ["cublas64_13.dll", "cublasLt64_13.dll"],
    "12": ["cublas64_12.dll", "cublasLt64_12.dll"],
  };
  const order = build.includes("13") ? ["13"] : build.includes("12") ? ["12"] : ["13", "12"];

  const hasAll = (dir, dlls) => {
    if (!dir) return false;
    try {
      return dlls.every((d) => fs.existsSync(path.join(dir, d)));
    } catch {
      return false;
    }
  };

  const found = [];
  const addUnique = (dir) => {
    if (!dir) return;
    const norm = normPath(dir);
    if (!found.some((x) => normPath(x) === norm)) found.push(dir);
  };

  const scanDirsFor = (ver) => {
    const dlls = candidatesByVer[ver];
    if (!dlls) return [];
    const hits = [];
    // 1. 同级插件目录（如 yue2\.venv\Lib\site-packages\torch\lib、stem-sep\runtime）
    const inst = String(installDir || "").trim();
    const parentDir = inst ? path.dirname(inst) : "";
    if (parentDir && fs.existsSync(parentDir)) {
      let sibs = [];
      try {
        sibs = fs.readdirSync(parentDir, { withFileTypes: true });
      } catch {}
      for (const e of sibs) {
        if (!e.isDirectory()) continue;
        const base = path.join(parentDir, e.name);
        for (const sub of [
          path.join(base, ".venv", "Lib", "site-packages", "torch", "lib"),
          path.join(base, ".pylibs", "torch", "lib"),
          path.join(base, "runtime"),
        ]) {
          if (hasAll(sub, dlls)) hits.push(sub);
        }
      }
    }
    // 2. 标准 Windows CUDA Toolkit bin 目录
    const cudaRoot = "C:\\Program Files\\NVIDIA GPU Computing Toolkit\\CUDA";
    if (fs.existsSync(cudaRoot)) {
      let vers = [];
      try {
        vers = fs
          .readdirSync(cudaRoot, { withFileTypes: true })
          .filter((e) => e.isDirectory())
          .map((e) => e.name)
          .sort((a, b) => {
            const am = a.startsWith(`v${ver}.`) ? 0 : 1;
            const bm = b.startsWith(`v${ver}.`) ? 0 : 1;
            return am - bm || b.localeCompare(a);
          });
      } catch {}
      for (const v of vers) {
        const bin = path.join(cudaRoot, v, "bin");
        if (hasAll(bin, dlls)) hits.push(bin);
      }
    }
    return hits;
  };

  for (const ver of order) {
    if (exeDir && hasAll(exeDir, candidatesByVer[ver])) return [];
    const hits = scanDirsFor(ver);
    if (hits.length) {
      for (const h of hits) addUnique(h);
      break;
    }
  }
  return found;
}

/**
 * 为 audio.cpp (audiocpp_server.exe) 自动判定 server.json 的 backend 字段：
 * 优先尊重显式 device（cuda/vulkan/cpu）；auto 时按 exe 同目录实际存在的 ggml-*.dll 判定，
 * 避免无 N 卡或 Vulkan/CPU 运行时硬写 "cuda" 导致新用户启动失败。
 */
function detectAudiocppBackend(cfg, exePath) {
  const dev = String((cfg && cfg.device) || "auto").trim().toLowerCase();
  if (dev === "cpu" || dev === "vulkan" || dev === "cuda") return dev;
  const exeDir = exePath ? path.dirname(String(exePath)) : "";
  if (exeDir) {
    try {
      if (fs.existsSync(path.join(exeDir, "ggml-cuda.dll"))) return "cuda";
      if (fs.existsSync(path.join(exeDir, "ggml-vulkan.dll"))) return "vulkan";
    } catch {}
  }
  return "cpu";
}

/**
 * 创建原生 C++ 音频插件宿主实例。
 * spec: {
 *   pluginId, ipcPrefix, title, subtitle, packDirName, dataSubdir,
 *   engineKind: "acemusic" | "acestep" | "audiocpp",
 *   exeName, defaultPort, diskHintGb, lockKind, installSkill,
 *   defaultOptions: object,
 *   variants?: [{ id, label, desc }],
 *   buildLaunchSpec(cfg, installDir, port): { args, cwd, env? },
 *   isWeightsReady(installDir, cfg): boolean,
 *   executeRun(ctx, params): Promise<object>,
 *   listInstalledModels?(installDir, cfg): object[],
 *   consoleHint?: string,
 * }
 */
function createNativeMusicHost(spec) {
  const PLUGIN_ID = spec.pluginId;
  const IPC = spec.ipcPrefix;
  const DEFAULT_PORT = spec.defaultPort;
  const LOCK_KIND = spec.lockKind || "music_studio_gen";

  let getDataDir = () => "";
  let getMainWin = () => null;
  let appRoot = path.join(__dirname, "..");
  let assetDirFor = null;
  let consoleWin = null;
  let gpuTimer = null;
  let installing = false;
  let installCancelled = false;
  let backendProc = null;
  let launchedArgsKey = "";
  let stopInFlight = null;
  let activeJob = null; // { nodeId, signal, jobId?, reqs: Set }

  function abortJob(job) {
    if (!job) return;
    if (job.signal) {
      job.signal.aborted = true;
      const listeners = job.signal._onAbort;
      if (Array.isArray(listeners)) {
        job.signal._onAbort = [];
        for (const fn of listeners) {
          try {
            fn();
          } catch {}
        }
      }
    }
    if (job.reqs) {
      for (const req of job.reqs) {
        try {
          req.destroy(new Error("cancelled"));
        } catch {}
      }
      job.reqs.clear();
    }
  }

  function pluginRoot() {
    return path.join(String(getDataDir() || app.getPath("userData")), spec.dataSubdir || PLUGIN_ID);
  }
  function configPath() {
    return path.join(pluginRoot(), "config.json");
  }
  function consoleLogPath() {
    return path.join(pluginRoot(), "console.log");
  }
  function pidPath() {
    return path.join(pluginRoot(), "backend-pid.json");
  }
  function installedMetaPath() {
    return path.join(pluginRoot(), "installed.json");
  }
  function tmpWavDir() {
    return path.join(pluginRoot(), "tmp");
  }

  function bundledPackRoot() {
    if (app.isPackaged) {
      const fromRes = path.join(process.resourcesPath, spec.packDirName);
      if (fs.existsSync(fromRes)) return fromRes;
    }
    return path.join(appRoot || path.join(__dirname, ".."), spec.packDirName);
  }

  function defaultConfig() {
    return Object.assign(
      {
        installDir: "",
        port: DEFAULT_PORT,
        device: "auto",
      },
      spec.defaultOptions || {},
    );
  }

  function loadConfig() {
    const raw = readJson(configPath(), {}) || {};
    return Object.assign(defaultConfig(), raw);
  }
  function saveConfig(patch) {
    const next = Object.assign(loadConfig(), patch || {});
    writeJson(configPath(), next);
    return next;
  }

  function appendConsole(line) {
    const text = `[${new Date().toISOString()}] ${String(line == null ? "" : line)}`;
    try {
      const p = consoleLogPath();
      mk(path.dirname(p));
      fs.appendFileSync(p, text + "\n", "utf8");
      const st = fs.statSync(p);
      if (st.size > CONSOLE_LOG_MAX) {
        const lines = fs.readFileSync(p, "utf8").split(/\r?\n/);
        fs.writeFileSync(p, lines.slice(-2000).join("\n") + "\n", "utf8");
      }
    } catch {}
    sendToConsole(`${IPC}:console`, text);
  }

  function readConsoleTail(n) {
    try {
      const p = consoleLogPath();
      if (!fs.existsSync(p)) return "";
      const txt = fs.readFileSync(p, "utf8");
      const limit = Math.max(20, Math.min(2000, Number(n) || 300));
      return txt.split(/\r?\n/).slice(-limit).join("\n");
    } catch {
      return "";
    }
  }

  function clearConsole() {
    try {
      const p = consoleLogPath();
      if (fs.existsSync(p)) fs.writeFileSync(p, "", "utf8");
    } catch {}
    sendToConsole(`${IPC}:consoleCleared`, { ok: true });
    return { ok: true };
  }

  function sendToMain(channel, payload) {
    try {
      const win = getMainWin && getMainWin();
      if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
    } catch {}
  }
  function sendToConsole(channel, payload) {
    try {
      if (consoleWin && !consoleWin.isDestroyed()) consoleWin.webContents.send(channel, payload);
    } catch {}
  }
  function broadcastConsoleChanged() {
    const open = !!(consoleWin && !consoleWin.isDestroyed());
    sendToMain(`${IPC}:consoleChanged`, { open });
    sendToConsole(`${IPC}:consoleChanged`, { open });
  }

  function baseUrlOf(cfg) {
    const mockUrl = String(process.env.MTNODE_MUSIC_MOCK_URL || "").trim();
    if (mockUrl) return mockUrl.replace(/\/+$/, "");
    const port = Number((cfg || loadConfig()).port) || DEFAULT_PORT;
    return `http://127.0.0.1:${port}`;
  }

  function findExe(installDir) {
    const dir = String(installDir || loadConfig().installDir || "").trim();
    if (!dir || !fs.existsSync(dir)) return "";
    const direct = path.join(dir, "runtime", spec.exeName);
    if (fs.existsSync(direct)) return direct;
    const direct2 = path.join(dir, spec.exeName);
    if (fs.existsSync(direct2)) return direct2;
    return findFileRecursive(dir, spec.exeName, 4);
  }

  function isInstalled(installDirOverride) {
    if (process.env.MTNODE_MUSIC_MOCK === "1") return true;
    const cfg = loadConfig();
    const dir = String(installDirOverride || cfg.installDir || "").trim();
    if (!dir || !fs.existsSync(dir)) return false;
    if (!findExe(dir)) return false;
    if (typeof spec.isWeightsReady === "function" && !spec.isWeightsReady(dir, cfg)) return false;
    return true;
  }

  function backendRunning() {
    if (backendProc && backendProc.exitCode === null && !backendProc.killed) return true;
    const meta = readJson(pidPath(), null);
    if (meta && Number(meta.pid) > 0) {
      try {
        process.kill(Number(meta.pid), 0);
        return true;
      } catch {}
    }
    return false;
  }

  async function probeHealth(cfg) {
    if (process.env.MTNODE_MUSIC_MOCK === "1" && !process.env.MTNODE_MUSIC_MOCK_URL) {
      return { ok: true, mock: true };
    }
    const url = baseUrlOf(cfg);
    if (spec.engineKind === "acemusic") return await clients.acemusicHealth(url, 2500);
    if (spec.engineKind === "acestep") return await clients.acestepHealth(url, 2500);
    return await clients.audiocppHealth(url, 2500);
  }

  async function getStatus() {
    const cfg = loadConfig();
    const exe = findExe(cfg.installDir);
    const weightsOk =
      process.env.MTNODE_MUSIC_MOCK === "1" ||
      (cfg.installDir && typeof spec.isWeightsReady === "function"
        ? !!spec.isWeightsReady(cfg.installDir, cfg)
        : !!exe);
    const installed = process.env.MTNODE_MUSIC_MOCK === "1" || (!!exe && !!weightsOk);
    const health = installed ? await probeHealth(cfg) : { ok: false };
    const running = !!health.ok || backendRunning();
    const models =
      typeof spec.listInstalledModels === "function" && cfg.installDir
        ? spec.listInstalledModels(cfg.installDir, cfg)
        : [];
    return {
      ok: true,
      pluginId: PLUGIN_ID,
      title: spec.title,
      subtitle: spec.subtitle,
      engineKind: spec.engineKind,
      installDir: cfg.installDir || "",
      port: Number(cfg.port) || DEFAULT_PORT,
      device: cfg.device || "auto",
      installed,
      exeFound: !!exe,
      weightsReady: !!weightsOk,
      installing,
      running,
      ready: !!health.ok,
      busy: !!activeJob,
      diskHintGb: spec.diskHintGb || 10,
      options: cfg,
      variants: spec.variants || [],
      models,
      consoleOpen: !!(consoleWin && !consoleWin.isDestroyed()),
      consoleTail: readConsoleTail(120),
    };
  }

  /* ── 后端启停与显存释放 ── */

  async function startBackend(runParams, signal) {
    if (stopInFlight) {
      try {
        await stopInFlight;
      } catch {}
    }
    if (signal && signal.aborted) {
      return { ok: false, cancelled: true, error: "cancelled", message: "已取消" };
    }
    if (process.env.MTNODE_MUSIC_MOCK === "1" && !process.env.MTNODE_MUSIC_MOCK_URL) {
      return { ok: true, mock: true, ready: true };
    }
    const cfg = loadConfig();
    const exe = findExe(cfg.installDir);
    if (!exe) {
      return { ok: false, error: "not_installed", message: `${spec.title} 尚未安装或缺少 ${spec.exeName}` };
    }
    if (typeof spec.isWeightsReady === "function" && !spec.isWeightsReady(cfg.installDir, cfg)) {
      return { ok: false, error: "weights_missing", message: `${spec.title} 缺少模型权重，请先在插件卡片重装或补下权重` };
    }
    const port = Number(cfg.port) || DEFAULT_PORT;
    let launch;
    try {
      launch = spec.buildLaunchSpec(cfg, cfg.installDir, port, exe, runParams);
    } catch (e) {
      return { ok: false, error: "launch_spec_failed", message: String((e && e.message) || e) };
    }
    const wantArgsKey = JSON.stringify(launch.args || []);
    const h0 = await probeHealth(cfg);
    if (h0.ok) {
      if (launchedArgsKey && launchedArgsKey !== wantArgsKey) {
        appendConsole("[restart] launch args changed");
        await stopBackend();
      } else {
        return { ok: true, reused: true, ready: true, port };
      }
    }
    appendConsole(`[start] ${exe} ${(launch.args || []).join(" ")}`);
    const env = Object.assign({}, process.env, launch.env || {});
    try {
      const cudaDirs = discoverCudaDllDirs(cfg.installDir, exe);
      if (cudaDirs.length) {
        const curPath = String(env.PATH || env.Path || "");
        const existing = new Set(curPath.split(";").filter(Boolean).map((s) => normPath(s)));
        const toAdd = cudaDirs.filter((d) => !existing.has(normPath(d)));
        if (toAdd.length) {
          env.PATH = toAdd.join(";") + (curPath ? ";" + curPath : "");
          if ("Path" in env && env.Path !== env.PATH) delete env.Path;
          appendConsole(`[cuda-path] prepended: ${toAdd.join("; ")}`);
        }
      }
    } catch {}
    try {
      backendProc = spawn(exe, launch.args || [], {
        cwd: launch.cwd || path.dirname(exe),
        env,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      launchedArgsKey = wantArgsKey;
    } catch (e) {
      launchedArgsKey = "";
      return { ok: false, error: "backend_spawn_failed", message: String((e && e.message) || e) };
    }
    const pid = Number(backendProc.pid) || 0;
    writeJson(pidPath(), { pid, port, startedAt: new Date().toISOString() });
    backendProc.stdout.on("data", (d) => {
      for (const line of String(d).split(/\r?\n/)) {
        if (line.trim()) appendConsole("[out] " + line);
      }
    });
    backendProc.stderr.on("data", (d) => {
      for (const line of String(d).split(/\r?\n/)) {
        if (line.trim()) appendConsole("[err] " + line);
      }
    });
    let exited = false;
    let exitCode = null;
    backendProc.on("close", (code) => {
      exited = true;
      exitCode = code;
      launchedArgsKey = "";
      appendConsole(`[exit] code=${code}`);
      try {
        if (fs.existsSync(pidPath())) fs.unlinkSync(pidPath());
      } catch {}
      broadcastConsoleChanged();
    });

    const deadline = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (signal && signal.aborted) {
        await stopBackend();
        return { ok: false, cancelled: true, error: "cancelled", message: "已取消" };
      }
      if (exited) {
        return {
          ok: false,
          error: "backend_exited",
          message: `后端启动后退出（code=${exitCode}），请查看控制台日志`,
        };
      }
      const h = await probeHealth(cfg);
      if (h.ok) {
        if (signal && signal.aborted) {
          await stopBackend();
          return { ok: false, cancelled: true, error: "cancelled", message: "已取消" };
        }
        appendConsole(`[ready] ${baseUrlOf(cfg)}`);
        broadcastConsoleChanged();
        return { ok: true, ready: true, pid, port };
      }
      await sleep(400);
    }
    return { ok: false, error: "backend_start_timeout", message: "等待后端就绪超时，请查看控制台日志" };
  }

  async function stopBackend() {
    if (stopInFlight) return await stopInFlight;
    const p = (async () => {
      abortJob(activeJob);
      const pids = new Set();
      if (backendProc && backendProc.pid) pids.add(Number(backendProc.pid));
      const meta = readJson(pidPath(), null);
      if (meta && Number(meta.pid) > 0) pids.add(Number(meta.pid));
      for (const pid of pids) {
        await installKill.killTree(pid);
      }
      backendProc = null;
      launchedArgsKey = "";
      try {
        if (fs.existsSync(pidPath())) fs.unlinkSync(pidPath());
      } catch {}
      appendConsole("[stop] backend stopped");
      broadcastConsoleChanged();
      return { ok: true };
    })();
    stopInFlight = p;
    try {
      return await p;
    } finally {
      if (stopInFlight === p) stopInFlight = null;
    }
  }

  function stopBackendSync() {
    const pids = new Set();
    if (backendProc && backendProc.pid) pids.add(Number(backendProc.pid));
    const meta = readJson(pidPath(), null);
    if (meta && Number(meta.pid) > 0) pids.add(Number(meta.pid));
    for (const pid of pids) {
      try {
        if (process.platform === "win32") {
          spawnSync("cmd.exe", ["/d", "/s", "/c", `taskkill /PID ${pid} /T /F`], {
            windowsHide: true,
            timeout: 3000,
          });
        } else {
          process.kill(pid, "SIGKILL");
        }
      } catch {}
    }
    try {
      if (backendProc && typeof backendProc.kill === "function") backendProc.kill("SIGKILL");
    } catch {}
    backendProc = null;
    launchedArgsKey = "";
    try {
      if (fs.existsSync(pidPath())) fs.unlinkSync(pidPath());
    } catch {}
  }

  process.once("exit", stopBackendSync);

  async function softReleaseVram() {
    const cfg = loadConfig();
    const url = baseUrlOf(cfg);
    if (activeJob) return { ok: false, busy: true };
    if (spec.engineKind === "acestep") {
      const r = await clients.acestepEvict(url);
      if (r.ok) {
        appendConsole(`[vram] /evict freed=${r.freedMb}MB`);
        return { ok: true, soft: true, freedMb: r.freedMb };
      }
    } else if (spec.engineKind === "audiocpp") {
      const r = await clients.audiocppUnloadAll(url);
      if (r.ok) {
        appendConsole(`[vram] unload_all_models=${(r.unloaded || []).join(",")}`);
        return { ok: true, soft: true, unloaded: r.unloaded };
      }
    }
    if (backendRunning()) {
      await stopBackend();
      return { ok: true, stopped: true };
    }
    return { ok: true, idle: true };
  }

  /* ── 安装 / 取消安装 ── */

  async function runInstall(opts) {
    if (installing) return { ok: false, error: "already_installing" };
    const o = opts || {};
    const cfg = loadConfig();
    const rawDir = String(o.installDir || cfg.installDir || "").trim();
    const val = validateInstallDir(rawDir, appRoot);
    if (!val.ok) return val;
    const installDir = val.dir;
    saveConfig({ installDir });

    const packRoot = bundledPackRoot();
    const scriptSrc = path.join(packRoot, "scripts", "install.ps1");
    if (!fs.existsSync(scriptSrc)) {
      return { ok: false, error: "pack_missing", message: `随包脚手架缺失：${spec.packDirName}` };
    }
    try {
      mk(installDir);
      copyDirRecursive(path.join(packRoot, "scripts"), path.join(installDir, "scripts"));
      const manifestSrc = path.join(packRoot, "manifest.json");
      if (fs.existsSync(manifestSrc)) {
        fs.copyFileSync(manifestSrc, path.join(installDir, "manifest.json"));
      }
    } catch (e) {
      return { ok: false, error: "pack_copy_failed", message: String((e && e.message) || e) };
    }

    const psScript = path.join(installDir, "scripts", "install.ps1");
    const variant = String(o.variant || cfg.variant || "").trim();
    const models = Array.isArray(o.models) ? o.models.join(",") : String(o.models || "").trim();
    const psArgs = [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      psScript,
      "-InstallDir",
      installDir,
    ];
    if (variant) psArgs.push("-Variant", variant);
    if (models) psArgs.push("-Models", models);

    const env = Object.assign({}, process.env);
    try {
      const mEnv = mirrors.installEnv ? mirrors.installEnv() : null;
      if (mEnv) Object.assign(env, mEnv);
      if (mirrors.banner) appendConsole(mirrors.banner(`${PLUGIN_ID} install`));
    } catch {}
    if (!env.MT_HF_ENDPOINT) {
      env.MT_HF_ENDPOINT = env.HF_ENDPOINT || "https://hf-mirror.com";
    }
    if (!env.HF_HUB_DISABLE_XET) env.HF_HUB_DISABLE_XET = "1";
    if (!env.MTNODE_GH_PROXIES) {
      env.MTNODE_GH_PROXIES = "https://gh-proxy.com,https://ghproxy.com,https://ghfast.top,https://ghproxy.net";
    } else if (!process.env.MTNODE_GH_PROXIES) {
      // Put verified working China proxies ahead when user did not explicitly override
      env.MTNODE_GH_PROXIES = "https://gh-proxy.com,https://ghproxy.com,https://ghfast.top,https://ghproxy.net";
    }
    if (o.skipSmoke) env.MT_SKIP_SMOKE = "1";

    installing = true;
    installCancelled = false;
    appendConsole(`[install] start dir=${installDir} variant=${variant || "default"}`);
    installHost.beginPluginInstall({ id: PLUGIN_ID, name: spec.title, action: o.action || "install", skill: spec.installSkill || "", installDir });

    return await new Promise((resolve) => {
      let child = null;
      try {
        child = spawn("powershell.exe", psArgs, {
          cwd: installDir,
          env,
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
        });
      } catch (e) {
        installing = false;
        const msg = String((e && e.message) || e);
        installHost.finishPluginInstall({ id: PLUGIN_ID, ok: false, error: msg });
        resolve({ ok: false, error: "spawn_failed", message: msg });
        return;
      }
      installKill.track(PLUGIN_ID, child);
      const rep = stepReporter.attach({
        pluginId: PLUGIN_ID,
        child,
        onEvent: (ev) => {
          if (ev.kind === "log") appendConsole(ev.line);
          installHost.reportPluginStep(ev);
          sendToMain(`${IPC}:progress`, ev);
          sendToConsole(`${IPC}:progress`, ev);
        },
      });
      child.on("close", (code) => {
        installKill.untrack(PLUGIN_ID);
        installing = false;
        const ok = !installCancelled && code === 0;
        if (ok) {
          writeJson(installedMetaPath(), {
            pluginId: PLUGIN_ID,
            installDir,
            variant: variant || cfg.variant || "",
            installedAt: new Date().toISOString(),
          });
          try {
            fs.writeFileSync(path.join(installDir, ".install-ok"), new Date().toISOString() + "\n", "utf8");
          } catch {}
          rep.finish({ ok: true });
          installHost.finishPluginInstall({ id: PLUGIN_ID, ok: true });
          appendConsole("[install] done");
          resolve({ ok: true, installDir });
        } else if (installCancelled) {
          rep.finish({ ok: false, cancelled: true, error: "用户已取消安装" });
          installHost.finishPluginInstall({ id: PLUGIN_ID, ok: false, cancelled: true, error: "用户已取消安装" });
          appendConsole("[install] cancelled");
          resolve({ ok: false, cancelled: true, error: "cancelled" });
        } else {
          const errMsg = `安装脚本退出（code=${code}）`;
          rep.finish({ ok: false, error: errMsg });
          installHost.finishPluginInstall({ id: PLUGIN_ID, ok: false, error: errMsg });
          try {
            pluginErrors.report({
              pluginId: PLUGIN_ID,
              name: spec.title,
              action: "install",
              code: "install_failed",
              message: errMsg,
              installDir,
            });
          } catch {}
          appendConsole("[install] failed code=" + code);
          resolve({ ok: false, error: "install_failed", message: errMsg });
        }
      });
    });
  }

  async function cancelInstall() {
    installCancelled = true;
    const r = await installKill.cancelInstall(PLUGIN_ID);
    return Object.assign({ ok: true }, r || {});
  }

  /* ── 任务执行与取消 ── */

  async function executeRun(params) {
    const p = params || {};
    const nodeId = String(p.nodeId || "console");
    if (stopInFlight) {
      try {
        await stopInFlight;
      } catch {}
    }
    if (activeJob) {
      return { ok: false, error: "busy", message: `${spec.title} 正忙，请等待当前任务完成` };
    }
    const skipLock = !!p._skipGlobalLock;
    if (!skipLock) {
      refreshStaleLock();
      const acq = tryAcquireLock({ kind: LOCK_KIND, host: IPC, nodeId, title: spec.title });
      if (!acq.ok) {
        return { ok: false, error: "busy_other_node", message: busyMessage(acq.lock) };
      }
    }
    const signal = { aborted: false, _onAbort: [] };
    const job = { nodeId, signal, jobId: "", reqs: new Set() };
    activeJob = job;
    const cleanups = [];
    try {
      const cfg = loadConfig();
      const st = await startBackend(p, signal);
      if (!st.ok) {
        if (st.cancelled || signal.aborted) {
          return { ok: false, cancelled: true, error: "cancelled", message: "已取消" };
        }
        return { ok: false, error: st.error || "backend_start_failed", message: st.message || "后端启动失败" };
      }
      const ctx = {
        cfg,
        baseUrl: baseUrlOf(cfg),
        dataDir: String(getDataDir() || app.getPath("userData")),
        installDir: cfg.installDir || "",
        tmpDir: tmpWavDir(),
        assetDirFor: (wfId) => (assetDirFor ? assetDirFor(wfId) : path.join(pluginRoot(), "output")),
        signal,
        log: appendConsole,
        onJobId: (id) => {
          job.jobId = String(id || "");
        },
        onReq: (req) => {
          if (!req) return;
          if (signal.aborted) {
            try {
              req.destroy();
            } catch {}
            return;
          }
          job.reqs.add(req);
          const rm = () => {
            job.reqs.delete(req);
          };
          if (typeof req.once === "function") {
            req.once("close", rm);
            req.once("error", rm);
          }
        },
        onProgress: (ev) => {
          if (signal.aborted) return;
          const payload = Object.assign({ nodeId }, ev || {});
          sendToMain(`${IPC}:progress`, payload);
          sendToConsole(`${IPC}:progress`, payload);
        },
        registerCleanup: (fn) => {
          if (typeof fn === "function") cleanups.push(fn);
        },
      };
      const out = await spec.executeRun(ctx, p);
      return out && typeof out === "object" ? out : { ok: true, result: out };
    } catch (e) {
      const msg = String((e && e.message) || e || "run_failed");
      if (signal.aborted || msg === "cancelled") {
        return { ok: false, cancelled: true, error: "cancelled", message: "已取消" };
      }
      appendConsole("[run-err] " + msg);
      return { ok: false, error: "run_failed", message: msg };
    } finally {
      for (const fn of cleanups) {
        try {
          fn();
        } catch {}
      }
      if (activeJob === job) {
        activeJob = null;
        if (!skipLock) {
          try {
            releaseLock(nodeId);
          } catch {}
        }
      }
    }
  }

  async function cancelRun(nodeId) {
    const job = activeJob;
    if (!job) {
      try {
        releaseLock(nodeId);
      } catch {}
      if (stopInFlight) {
        try {
          await stopInFlight;
        } catch {}
      }
      return { ok: true, idle: true };
    }
    if (nodeId && job.nodeId && job.nodeId !== String(nodeId)) {
      return { ok: false, error: "not_owner" };
    }
    // 立即中止 HTTP、清空在途态并释放全局锁，避免重跑或界面误报「正忙」
    abortJob(job);
    activeJob = null;
    try {
      releaseLock(job.nodeId);
    } catch {}
    const cfg = loadConfig();
    const url = baseUrlOf(cfg);
    if (job.jobId) {
      const cancelPromise =
        spec.engineKind === "acemusic"
          ? clients.acemusicCancel(url, job.jobId)
          : spec.engineKind === "acestep"
            ? clients.acestepCancel(url, job.jobId)
            : Promise.resolve();
      await Promise.race([cancelPromise.catch(() => {}), sleep(150)]);
    }
    await stopBackend();
    return { ok: true, cancelled: true, stopped: true };
  }

  /* ── 控制台窗 ── */

  function pollGpuOnce() {
    gpuExecFile(
      "nvidia-smi",
      ["--query-gpu=name,memory.used,memory.total,utilization.gpu", "--format=csv,noheader,nounits"],
      { timeout: 5000 },
      (err, stdout) => {
        if (err || !stdout) return;
        const line = String(stdout).trim().split(/\r?\n/)[0] || "";
        const cols = line.split(",").map((s) => s.trim());
        if (cols.length >= 4) {
          sendToConsole(`${IPC}:gpu`, {
            name: cols[0],
            usedMb: Number(cols[1]) || 0,
            totalMb: Number(cols[2]) || 0,
            util: Number(cols[3]) || 0,
          });
        }
      },
    );
  }

  function startGpuTimer() {
    if (gpuTimer) return;
    pollGpuOnce();
    gpuTimer = setInterval(pollGpuOnce, 4000);
  }
  function stopGpuTimer() {
    if (gpuTimer) {
      clearInterval(gpuTimer);
      gpuTimer = null;
    }
  }

  function openConsole() {
    if (consoleWin && !consoleWin.isDestroyed()) {
      consoleWin.focus();
      return { ok: true, open: true };
    }
    const uiDir = path.join(__dirname, "ui");
    try {
      ensureKitForUiDir(uiDir);
    } catch {}
    const { width, height } = screen.getPrimaryDisplay().workAreaSize;
    consoleWin = new BrowserWindow({
      width: Math.min(860, width - 80),
      height: Math.min(720, height - 80),
      title: `${spec.title} · 控制台`,
      backgroundColor: "#14161a",
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, "preload-music-console.js"),
        contextIsolation: true,
        nodeIntegration: false,
        additionalArguments: [`--mtnode-music-ipc=${IPC}`, `--mtnode-music-title=${encodeURIComponent(spec.title)}`],
      },
    });
    consoleWin.loadFile(path.join(uiDir, "index.html"), {
      query: { ipc: IPC, title: spec.title, subtitle: spec.consoleHint || spec.subtitle || "" },
    });
    try {
      if (comfyTheme && typeof comfyTheme.applyToWindow === "function") comfyTheme.applyToWindow(consoleWin);
    } catch {}
    consoleWin.on("closed", () => {
      consoleWin = null;
      stopGpuTimer();
      broadcastConsoleChanged();
    });
    startGpuTimer();
    broadcastConsoleChanged();
    return { ok: true, open: true };
  }

  function closeConsole() {
    if (consoleWin && !consoleWin.isDestroyed()) consoleWin.close();
    consoleWin = null;
    stopGpuTimer();
    return { ok: true, open: false };
  }

  /* ── 注册全局媒体锁探针 ── */
  registerHostProbe(IPC, {
    isBusy: () => (activeJob && activeJob.nodeId) || "",
    isAlive: () => backendRunning(),
  });

  function registerIpc(deps) {
    if (deps && typeof deps.getDataDir === "function") getDataDir = deps.getDataDir;
    if (deps && typeof deps.getMainWin === "function") getMainWin = deps.getMainWin;
    if (deps && deps.appRoot) appRoot = deps.appRoot;
    if (deps && typeof deps.assetDirFor === "function") assetDirFor = deps.assetDirFor;

    ipcMain.handle(`${IPC}:getStatus`, () => getStatus());
    ipcMain.handle(`${IPC}:open`, () => openConsole());
    ipcMain.handle(`${IPC}:close`, () => closeConsole());
    ipcMain.handle(`${IPC}:install`, (_e, opts) => runInstall(opts));
    ipcMain.handle(`${IPC}:cancelInstall`, () => cancelInstall());
    ipcMain.handle(`${IPC}:start`, () => startBackend());
    ipcMain.handle(`${IPC}:stop`, () => stopBackend());
    ipcMain.handle(`${IPC}:pickInstallDir`, async () => {
      const win = consoleWin && !consoleWin.isDestroyed() ? consoleWin : getMainWin();
      const r = await dialog.showOpenDialog(win || undefined, {
        title: `选择 ${spec.title} 安装目录`,
        properties: ["openDirectory", "createDirectory"],
      });
      if (r.canceled || !r.filePaths || !r.filePaths[0]) return { ok: false, canceled: true };
      const val = validateInstallDir(r.filePaths[0], appRoot);
      if (!val.ok) return val;
      saveConfig({ installDir: val.dir });
      return { ok: true, dir: val.dir };
    });
    ipcMain.handle(`${IPC}:run`, (_e, params) => executeRun(params));
    ipcMain.handle(`${IPC}:cancelRun`, (_e, nodeId) => cancelRun(nodeId));
    ipcMain.handle(`${IPC}:consoleTail`, (_e, n) => ({ ok: true, text: readConsoleTail(n) }));
    ipcMain.handle(`${IPC}:consoleClear`, () => clearConsole());
    ipcMain.handle(`${IPC}:setOption`, (_e, patch) => {
      const clean = {};
      if (patch && typeof patch === "object") {
        for (const [k, v] of Object.entries(patch)) {
          if (k === "installDir") {
            const val = validateInstallDir(v, appRoot);
            if (!val.ok) return val;
            clean.installDir = val.dir;
          } else {
            clean[k] = v;
          }
        }
      }
      const next = saveConfig(clean);
      return { ok: true, options: next };
    });
  }

  function vramHooks() {
    return {
      host: IPC,
      port: Number(loadConfig().port) || DEFAULT_PORT,
      isRunning: async () => backendRunning() || !!(await probeHealth(loadConfig())).ok,
      isBusy: () => !!activeJob,
      soft: () => softReleaseVram(),
      hard: () => stopBackend(),
    };
  }

  return {
    PLUGIN_ID,
    IPC,
    DEFAULT_PORT,
    bundledPackRoot,
    loadConfig,
    saveConfig,
    getStatus,
    startBackend,
    stopBackend,
    softReleaseVram,
    runInstall,
    cancelInstall,
    executeRun,
    cancelRun,
    openConsole,
    closeConsole,
    registerIpc,
    vramHooks,
    isInstalled,
    findExe,
    appendConsole,
    pluginRoot,
    getDataDir: () => String(getDataDir() || ""),
    getInstallDir: () => loadConfig().installDir || "",
  };
}

module.exports = {
  createNativeMusicHost,
  validateInstallDir,
  findFileRecursive,
  discoverCudaDllDirs,
  detectAudiocppBackend,
};
