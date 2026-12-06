"use strict";
/**
 * app-standalone-launcher.js — MTNode 应用独立可执行文件（.exe）生成器与运行时定位真源
 *
 * 职责：
 *   1. 维护 `<DATA>/standalone-runtime.json`（并在 `%APPDATA%\pipeline-console\` 同步一份指针），
 *      让任意之前生成的应用 `.exe` 在 MTNode 升级或搬家后仍能自动找到最新的 Electron 运行时；
 *   2. 将应用 PNG 图标零依赖封装为 Windows Vista+ `.ico`（PNG-in-ICO），并调用 Windows 内置
 *      .NET Framework `csc.exe` 编译一个轻量（~6-10KB）、无黑框（/target:winexe）、带应用自定义图标
 *      的原生 `.exe` 启动器；
 *   3. 启动器双击后以独立 Electron 进程启动 `MTNodeAIO.exe --mtnode-app-standalone ...`
 *      （开发态为 `electron.exe <appPath> --mtnode-app-standalone ...`），与 MTNode 主进程完全解耦；
 *   4. 支持在用户桌面创建指向该 `.exe` 的 `.lnk` 快捷方式。
 *
 * 硬约束：
 *   · 不写应用安装目录（app.getAppPath() / exe 同目录）；
 *   · 所有 C# 与 PowerShell 生成内容纯 ASCII（Unicode 一律用 \uXXXX 或环境变量传参），零编码坑；
 *   · 临时编译目录落在 `<DATA>/runtime-tmp/standalone-build`（或 os.tmpdir），编完即清。
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");

const LAUNCHER_VERSION = 1;
const RUNTIME_FILE = "standalone-runtime.json";
const META_DIR = "standalone-meta";

function s(v) {
  return v == null ? "" : String(v);
}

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

function atomicWriteJson(p, obj) {
  mk(path.dirname(p));
  const tmp = p + ".tmp." + process.pid + "." + Date.now();
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), "utf8");
  fs.renameSync(tmp, p);
}

/** 合法化 Windows 可执行文件名（不含扩展名） */
function safeExeBaseName(name, fallback) {
  const raw = s(name)
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "");
  const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
  if (!raw || reserved.test(raw)) return s(fallback || "MTNodeApp");
  return raw.slice(0, 64);
}

/** 默认的 %APPDATA%\pipeline-console 目录（所有独立进程和 .exe 共同的入口锚点） */
function defaultAppDataRoot() {
  const base =
    process.env.APPDATA ||
    path.join(os.homedir(), "AppData", "Roaming");
  return path.join(base, "pipeline-console");
}

/** 写入当前 MTNode 运行时清单（MTNode 主进程每次启动调用） */
function writeRuntimeManifest(dataDir, info) {
  const d = s(dataDir).trim();
  const payload = {
    v: LAUNCHER_VERSION,
    execPath: path.resolve(s(info && info.execPath) || process.execPath),
    appPath: path.resolve(s(info && info.appPath) || __dirname),
    isPackaged: !!(info && info.isPackaged),
    dataDir: d ? path.resolve(d) : "",
    version: s(info && info.version),
    updatedAt: Date.now(),
  };
  const targets = [];
  if (d) targets.push(path.join(d, RUNTIME_FILE));
  const defRoot = defaultAppDataRoot();
  if (!d || path.resolve(d).toLowerCase() !== path.resolve(defRoot).toLowerCase()) {
    targets.push(path.join(defRoot, RUNTIME_FILE));
  }
  for (const t of targets) {
    try {
      atomicWriteJson(t, payload);
    } catch {}
  }
  return payload;
}

/** 读取 MTNode 运行时清单 */
function readRuntimeManifest(dataDir) {
  const candidates = [];
  if (s(dataDir).trim()) candidates.push(path.join(s(dataDir).trim(), RUNTIME_FILE));
  const defRoot = defaultAppDataRoot();
  const ptr = readJson(path.join(defRoot, "data-root.json"), null);
  if (ptr && typeof ptr.path === "string" && ptr.path.trim()) {
    candidates.push(path.join(ptr.path.trim(), RUNTIME_FILE));
  }
  candidates.push(path.join(defRoot, RUNTIME_FILE));
  for (const p of candidates) {
    const j = readJson(p, null);
    if (j && typeof j.execPath === "string" && j.execPath.trim()) {
      return j;
    }
  }
  return null;
}

/** 探测 Windows 内置 .NET Framework C# 编译器 */
function findCscExe() {
  if (process.platform !== "win32") return "";
  const winDir = process.env.WINDIR || process.env.SystemRoot || "C:\\Windows";
  const candidates = [
    path.join(winDir, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"),
    path.join(winDir, "Microsoft.NET", "Framework", "v4.0.30319", "csc.exe"),
    path.join(winDir, "Microsoft.NET", "Framework64", "v3.5", "csc.exe"),
    path.join(winDir, "Microsoft.NET", "Framework", "v3.5", "csc.exe"),
  ];
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return c;
    } catch {}
  }
  return "";
}

/**
 * 将 PNG Buffer 封装为标准 Windows Vista+ `.ico` Buffer（零第三方依赖）。
 * 规格：ICONDIR(6B) + ICONDIRENTRY(16B) + 原始 PNG 数据。
 * 若传入已经是 .ico（前 4 字节 00 00 01 00），直接原样返回。
 */
function pngToIcoBuffer(rawBuf) {
  if (!Buffer.isBuffer(rawBuf) || rawBuf.length < 24) return null;
  // 已经是 ICO
  if (rawBuf[0] === 0 && rawBuf[1] === 0 && rawBuf[2] === 1 && rawBuf[3] === 0) {
    return rawBuf;
  }
  // 校验 PNG 魔数 89 50 4E 47 0D 0A 1A 0A
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i++) {
    if (rawBuf[i] !== sig[i]) return null;
  }
  // 从 IHDR 读宽高（offset 16..23）
  const width = rawBuf.readUInt32BE(16);
  const height = rawBuf.readUInt32BE(20);
  const iconDir = Buffer.alloc(6);
  iconDir.writeUInt16LE(0, 0); // reserved
  iconDir.writeUInt16LE(1, 2); // type = 1 (icon)
  iconDir.writeUInt16LE(1, 4); // count = 1

  const entry = Buffer.alloc(16);
  entry[0] = width >= 256 || width <= 0 ? 0 : width;
  entry[1] = height >= 256 || height <= 0 ? 0 : height;
  entry[2] = 0; // color palette
  entry[3] = 0; // reserved
  entry.writeUInt16LE(1, 4); // planes
  entry.writeUInt16LE(32, 6); // bit count
  entry.writeUInt32LE(rawBuf.length, 8); // bytes in res
  entry.writeUInt32LE(22, 12); // image offset = 6 + 16

  return Buffer.concat([iconDir, entry, rawBuf]);
}

/** 尝试将任意图片文件（PNG/JPG/WEBP/ICO）转换为适合做 Windows 图标的 .ico Buffer */
function imageFileToIcoBuffer(imgPath, nativeImage) {
  if (!imgPath || !fs.existsSync(imgPath)) return null;
  try {
    const raw = fs.readFileSync(imgPath);
    const ext = path.extname(imgPath).toLowerCase();
    if (ext === ".ico") return pngToIcoBuffer(raw);
    if (nativeImage && typeof nativeImage.createFromBuffer === "function") {
      try {
        const img = nativeImage.createFromBuffer(raw);
        if (img && !img.isEmpty()) {
          const sz = img.getSize();
          let pngBuf = null;
          if (sz.width > 256 || sz.height > 256 || ext !== ".png") {
            const side = 256;
            const scale = Math.min(side / Math.max(1, sz.width), side / Math.max(1, sz.height));
            const w = Math.max(1, Math.min(256, Math.round(sz.width * scale)));
            const h = Math.max(1, Math.min(256, Math.round(sz.height * scale)));
            pngBuf = img.resize({ width: w, height: h, quality: "best" }).toPNG();
          } else {
            pngBuf = raw;
          }
          const ico = pngToIcoBuffer(pngBuf);
          if (ico) return ico;
        }
      } catch {}
    }
    if (ext === ".png") return pngToIcoBuffer(raw);
  } catch {}
  return null;
}

/** 解析应用图标路径（优先 app.json 声明的 icon → 常见目录图标 → MTNode 默认图标） */
function findAppIconPath(appDir, manifest, fallbackIconPath) {
  const candidates = [];
  const iconField = s(manifest && manifest.icon).trim();
  if (iconField && !/^https?:\/\//i.test(iconField) && !/^data:/i.test(iconField)) {
    candidates.push(path.resolve(appDir, iconField));
  }
  candidates.push(
    path.join(appDir, "icon.ico"),
    path.join(appDir, "icon.png"),
    path.join(appDir, "assets", "icon.ico"),
    path.join(appDir, "assets", "icon.png"),
    path.join(appDir, "assets", "logo.png"),
  );
  if (fallbackIconPath) candidates.push(fallbackIconPath);
  const builtinFallback = [
    path.join(__dirname, "renderer", "img", "tray.png"),
    path.join(__dirname, "build", "icon.ico"),
    path.join(__dirname, "build", "icon.png"),
  ];
  candidates.push(...builtinFallback);
  for (const p of candidates) {
    try {
      if (p && fs.existsSync(p) && fs.statSync(p).isFile()) return p;
    } catch {}
  }
  return "";
}

/** 将任意 JS 字符串转义为纯 ASCII C# 字符串字面量内容（不含外层双引号） */
function csEscape(str) {
  const input = s(str);
  let out = "";
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code === 0x5c) out += "\\\\";
    else if (code === 0x22) out += '\\"';
    else if (code === 0x0a) out += "\\n";
    else if (code === 0x0d) out += "\\r";
    else if (code === 0x09) out += "\\t";
    else if (code >= 0x20 && code <= 0x7e) out += input[i];
    else out += "\\u" + code.toString(16).padStart(4, "0");
  }
  return out;
}

/** 生成极简、纯 ASCII 的 C# WinExe 启动器源代码 */
function generateLauncherCs(cfg) {
  const appId = csEscape(cfg.appId);
  const appName = csEscape(cfg.appName || cfg.appId);
  const appKind = csEscape(cfg.appKind || "down");
  const appDir = csEscape(cfg.appDir || "");
  const fallbackExec = csEscape(cfg.fallbackExec || "");
  const fallbackAppPath = csEscape(cfg.fallbackAppPath || "");
  const fallbackPackaged = cfg.fallbackPackaged ? "true" : "false";
  const fallbackDataDir = csEscape(cfg.fallbackDataDir || "");

  return [
    "using System;",
    "using System.Collections.Generic;",
    "using System.Diagnostics;",
    "using System.IO;",
    "using System.Text;",
    "using System.Text.RegularExpressions;",
    "using System.Windows.Forms;",
    "",
    "namespace MTNodeStandaloneLauncher",
    "{",
    "  internal static class Program",
    "  {",
    '    private const string APP_ID = "' + appId + '";',
    '    private const string APP_NAME = "' + appName + '";',
    '    private const string APP_KIND = "' + appKind + '";',
    '    private const string APP_DIR = "' + appDir + '";',
    '    private const string FALLBACK_EXEC = "' + fallbackExec + '";',
    '    private const string FALLBACK_APP_PATH = "' + fallbackAppPath + '";',
    "    private const bool FALLBACK_PACKAGED = " + fallbackPackaged + ";",
    '    private const string FALLBACK_DATA_DIR = "' + fallbackDataDir + '";',
    "",
    "    private static string ReadJsonString(string json, string key)",
    "    {",
    '      string pat = "\\"" + Regex.Escape(key) + "\\"" + @"\\s*:\\s*""((?:[^""\\\\]|\\\\.)*)""";'.replace(/\\\\s/g, "\\s").replace(/\\\\\\\\/g, "\\\\"),
    "      var m = Regex.Match(json, pat);",
    '      if (!m.Success) return "";',
    "      return Regex.Unescape(m.Groups[1].Value);",
    "    }",
    "",
    "    private static bool ReadJsonBool(string json, string key, bool fb)",
    "    {",
    '      string pat = "\\"" + Regex.Escape(key) + "\\"" + @"\\s*:\\s*(true|false)";'.replace(/\\\\s/g, "\\s"),
    "      var m = Regex.Match(json, pat, RegexOptions.IgnoreCase);",
    "      if (!m.Success) return fb;",
    '      return string.Equals(m.Groups[1].Value, "true", StringComparison.OrdinalIgnoreCase);',
    "    }",
    "",
    "    private static string QuoteArg(string a)",
    "    {",
    '      if (string.IsNullOrEmpty(a)) return "\\"\\"";',
    '      bool need = false;',
    '      for (int i = 0; i < a.Length; i++) { char c = a[i]; if (c == \' \' || c == \'\\t\' || c == \'\\"\') { need = true; break; } }',
    "      if (!need) return a;",
    "      var sb = new StringBuilder();",
    '      sb.Append(\'\\"\');',
    "      int bs = 0;",
    "      for (int i = 0; i < a.Length; i++)",
    "      {",
    "        char c = a[i];",
    "        if (c == '\\\\') { bs++; }",
    "        else if (c == '\\\"') { sb.Append('\\\\', bs * 2 + 1); sb.Append('\\\"'); bs = 0; }",
    "        else { if (bs > 0) { sb.Append('\\\\', bs); bs = 0; } sb.Append(c); }",
    "      }",
    "      if (bs > 0) sb.Append('\\\\', bs * 2);",
    '      sb.Append(\'\\"\');',
    "      return sb.ToString();",
    "    }",
    "",
    "    private static void ResolveRuntime(out string execPath, out string appPath, out bool isPackaged, out string dataDir)",
    "    {",
    "      execPath = FALLBACK_EXEC;",
    "      appPath = FALLBACK_APP_PATH;",
    "      isPackaged = FALLBACK_PACKAGED;",
    "      dataDir = FALLBACK_DATA_DIR;",
    "      var candidates = new List<string>();",
    "      try",
    "      {",
    "        string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);",
    '        string defRoot = Path.Combine(appData, "pipeline-console");',
    '        string ptrFile = Path.Combine(defRoot, "data-root.json");',
    "        if (File.Exists(ptrFile))",
    "        {",
    '          string ptrJson = File.ReadAllText(ptrFile, Encoding.UTF8);',
    '          string customRoot = ReadJsonString(ptrJson, "path");',
    '          if (!string.IsNullOrEmpty(customRoot)) candidates.Add(Path.Combine(customRoot, "standalone-runtime.json"));',
    "        }",
    '        if (!string.IsNullOrEmpty(FALLBACK_DATA_DIR)) candidates.Add(Path.Combine(FALLBACK_DATA_DIR, "standalone-runtime.json"));',
    '        candidates.Add(Path.Combine(defRoot, "standalone-runtime.json"));',
    "      }",
    "      catch { }",
    "      foreach (string file in candidates)",
    "      {",
    "        try",
    "        {",
    "          if (!File.Exists(file)) continue;",
    "          string raw = File.ReadAllText(file, Encoding.UTF8);",
    '          string ex = ReadJsonString(raw, "execPath");',
    "          if (!string.IsNullOrEmpty(ex) && File.Exists(ex))",
    "          {",
    "            execPath = ex;",
    '            string ap = ReadJsonString(raw, "appPath");',
    "            if (!string.IsNullOrEmpty(ap)) appPath = ap;",
    '            isPackaged = ReadJsonBool(raw, "isPackaged", isPackaged);',
    '            string dd = ReadJsonString(raw, "dataDir");',
    "            if (!string.IsNullOrEmpty(dd)) dataDir = dd;",
    "            return;",
    "          }",
    "        }",
    "        catch { }",
    "      }",
    "    }",
    "",
    "    [STAThread]",
    "    private static int Main(string[] args)",
    "    {",
    "      string execPath, appPath, dataDir;",
    "      bool isPackaged;",
    "      ResolveRuntime(out execPath, out appPath, out isPackaged, out dataDir);",
    "      if (string.IsNullOrEmpty(execPath) || !File.Exists(execPath))",
    "      {",
    '        MessageBox.Show("MTNode runtime not found. Please install or launch MTNode AI Orchestrator once first.\\n\\nExpected: " + execPath, APP_NAME, MessageBoxButtons.OK, MessageBoxIcon.Error);',
    "        return 1;",
    "      }",
    "      string selfExe = \"\";",
    "      try { selfExe = Process.GetCurrentProcess().MainModule.FileName; } catch { }",
    "      string appDir = APP_DIR;",
    "      try",
    "      {",
    "        if (!string.IsNullOrEmpty(selfExe))",
    "        {",
    "          string selfDir = Path.GetDirectoryName(selfExe);",
    '          if (!string.IsNullOrEmpty(selfDir) && File.Exists(Path.Combine(selfDir, "app.json")))',
    "          {",
    "            appDir = selfDir;",
    "          }",
    "        }",
    "      }",
    "      catch { }",
    "      var argList = new List<string>();",
    "      if (!isPackaged && !string.IsNullOrEmpty(appPath))",
    "      {",
    "        argList.Add(appPath);",
    "      }",
    '      argList.Add("--mtnode-app-standalone");',
    '      argList.Add("--app-id=" + APP_ID);',
    '      argList.Add("--app-kind=" + APP_KIND);',
    '      if (!string.IsNullOrEmpty(appDir)) argList.Add("--app-dir=" + appDir);',
    '      if (!string.IsNullOrEmpty(dataDir)) argList.Add("--data-dir=" + dataDir);',
    '      if (!string.IsNullOrEmpty(selfExe)) argList.Add("--entry-exe=" + selfExe);',
    "      if (args != null)",
    "      {",
    "        foreach (string a in args) { if (!string.IsNullOrEmpty(a)) argList.Add(a); }",
    "      }",
    "      var quoted = new List<string>();",
    "      foreach (string a in argList) quoted.Add(QuoteArg(a));",
    "      try",
    "      {",
    "        var psi = new ProcessStartInfo();",
    "        psi.FileName = execPath;",
    '        psi.Arguments = string.Join(" ", quoted.ToArray());',
    "        psi.UseShellExecute = false;",
    "        psi.CreateNoWindow = true;",
    "        if (!string.IsNullOrEmpty(appDir) && Directory.Exists(appDir)) psi.WorkingDirectory = appDir;",
    "        Process.Start(psi);",
    "        return 0;",
    "      }",
    "      catch (Exception ex)",
    "      {",
    '        MessageBox.Show("Failed to start " + APP_NAME + ": " + ex.Message, APP_NAME, MessageBoxButtons.OK, MessageBoxIcon.Error);',
    "        return 2;",
    "      }",
    "    }",
    "  }",
    "}",
    "",
  ].join("\r\n");
}

function metaFileOf(dataDir, appId) {
  const d = s(dataDir).trim() || defaultAppDataRoot();
  return path.join(d, META_DIR, safeExeBaseName(appId, "app") + ".json");
}

function defaultExePathOf(appDir, appName, appId) {
  const base = safeExeBaseName(appName || appId, appId || "MTNodeApp");
  return path.join(appDir, base + ".exe");
}

function desktopDir() {
  try {
    if (process.platform === "win32") {
      const out = execFileSync(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", "[Environment]::GetFolderPath('Desktop')"],
        { windowsHide: true, timeout: 5000, encoding: "utf8" },
      );
      const p = s(out).trim();
      if (p && fs.existsSync(p)) return p;
    }
  } catch {}
  return path.join(os.homedir(), "Desktop");
}

function desktopShortcutPathOf(appName, appId) {
  const base = safeExeBaseName(appName || appId, appId || "MTNodeApp");
  return path.join(desktopDir(), base + ".lnk");
}

/**
 * 编译生成独立应用 `.exe` 启动器
 */
function buildLauncherExe(opts) {
  const o = opts || {};
  const appId = s(o.appId).trim();
  const appDir = s(o.appDir).trim() ? path.resolve(s(o.appDir).trim()) : "";
  if (!appId || !appDir || !fs.existsSync(appDir)) {
    return { ok: false, code: "missing_app", error: "应用目录不存在" };
  }
  const appName = s(o.appName).trim() || appId;
  const appKind = s(o.appKind).trim() || "down";
  const dataDir = s(o.dataDir).trim() || defaultAppDataRoot();
  const manifest = o.manifest || readJson(path.join(appDir, "app.json"), {}) || {};
  const targetExe = s(o.targetExePath).trim()
    ? path.resolve(s(o.targetExePath).trim())
    : defaultExePathOf(appDir, appName, appId);

  const runtime =
    (o.runtime && o.runtime.execPath ? o.runtime : null) ||
    readRuntimeManifest(dataDir) || {
      execPath: process.execPath,
      appPath: __dirname,
      isPackaged: false,
      dataDir: dataDir,
    };

  const iconSrc = s(o.iconPath).trim() || findAppIconPath(appDir, manifest, o.fallbackIconPath);
  let iconHash = "";
  let icoBuf = null;
  if (iconSrc && fs.existsSync(iconSrc)) {
    icoBuf = imageFileToIcoBuffer(iconSrc, o.nativeImage);
    if (icoBuf) {
      iconHash = crypto.createHash("sha256").update(icoBuf).digest("hex").slice(0, 16);
    }
  }

  const fingerprint = crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        v: LAUNCHER_VERSION,
        appId,
        appName,
        appKind,
        appDir,
        iconHash,
        execPath: runtime.execPath,
        appPath: runtime.appPath,
        isPackaged: !!runtime.isPackaged,
      }),
    )
    .digest("hex")
    .slice(0, 16);

  const metaPath = metaFileOf(dataDir, appId);
  const prevMeta = readJson(metaPath, null);
  if (
    !o.force &&
    prevMeta &&
    prevMeta.fingerprint === fingerprint &&
    prevMeta.exePath === targetExe &&
    fs.existsSync(targetExe)
  ) {
    return {
      ok: true,
      reused: true,
      exePath: targetExe,
      iconPath: iconSrc,
      builtAt: prevMeta.builtAt || Date.now(),
    };
  }

  const csc = findCscExe();
  if (!csc) {
    return {
      ok: false,
      code: "no_compiler",
      error: "本机未找到 Windows .NET C# 编译器（csc.exe），无法生成 .exe 启动器",
    };
  }

  const buildRoot = path.join(dataDir, "runtime-tmp", "standalone-build");
  const workDir = path.join(buildRoot, safeExeBaseName(appId, "app") + "-" + process.pid + "-" + Date.now());
  try {
    mk(workDir);
    mk(path.dirname(targetExe));
    const csPath = path.join(workDir, "Launcher.cs");
    const tmpExe = path.join(workDir, "out.exe");
    const csSource = generateLauncherCs({
      appId,
      appName,
      appKind,
      appDir,
      fallbackExec: runtime.execPath,
      fallbackAppPath: runtime.appPath,
      fallbackPackaged: !!runtime.isPackaged,
      fallbackDataDir: dataDir,
    });
    fs.writeFileSync(csPath, csSource, "utf8");

    const args = [
      "/nologo",
      "/target:winexe",
      "/optimize+",
      "/platform:anycpu",
      "/r:System.dll",
      "/r:System.Windows.Forms.dll",
      "/out:" + tmpExe,
    ];
    if (icoBuf) {
      const icoPath = path.join(workDir, "app.ico");
      fs.writeFileSync(icoPath, icoBuf);
      args.push("/win32icon:" + icoPath);
    }
    args.push(csPath);

    execFileSync(csc, args, {
      windowsHide: true,
      timeout: 30000,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });

    if (!fs.existsSync(tmpExe)) {
      return { ok: false, code: "build_failed", error: "编译完成但未产出可执行文件" };
    }

    // 原子覆盖到目标 .exe（跨盘时用 copy + unlink）
    const staged = targetExe + ".tmp." + process.pid;
    try {
      fs.copyFileSync(tmpExe, staged);
      try {
        if (fs.existsSync(targetExe)) fs.unlinkSync(targetExe);
      } catch (eDel) {
        // 目标 exe 正在占用时尝试直接覆盖，若仍失败则返回 busy
        try { fs.unlinkSync(staged); } catch {}
        return {
          ok: false,
          code: "exe_busy",
          error: "目标可执行文件正在被占用，请先关闭它再重试：" + targetExe,
        };
      }
      fs.renameSync(staged, targetExe);
    } catch (err) {
      try { if (fs.existsSync(staged)) fs.unlinkSync(staged); } catch {}
      throw err;
    }

    const builtAt = Date.now();
    try {
      atomicWriteJson(metaPath, {
        v: LAUNCHER_VERSION,
        appId,
        appName,
        appKind,
        appDir,
        exePath: targetExe,
        iconPath: iconSrc,
        iconHash,
        fingerprint,
        builtAt,
      });
    } catch {}

    return {
      ok: true,
      reused: false,
      exePath: targetExe,
      iconPath: iconSrc,
      builtAt,
    };
  } catch (err) {
    const stderr = err && err.stderr ? String(err.stderr).trim() : "";
    const stdout = err && err.stdout ? String(err.stdout).trim() : "";
    return {
      ok: false,
      code: "build_failed",
      error: "生成可执行入口失败：" + (stderr || stdout || (err && err.message) || String(err)),
    };
  } finally {
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {}
  }
}

/** 创建桌面快捷方式（.lnk）指向生成的 .exe 启动器 */
function createDesktopShortcut(opts) {
  const o = opts || {};
  const exePath = s(o.exePath).trim();
  if (!exePath || !fs.existsSync(exePath)) {
    return { ok: false, code: "no_exe", error: "请先生成可执行文件入口" };
  }
  const appName = s(o.appName).trim() || path.basename(exePath, path.extname(exePath));
  const appId = s(o.appId).trim() || appName;
  const shortcutPath = s(o.shortcutPath).trim()
    ? path.resolve(s(o.shortcutPath).trim())
    : desktopShortcutPathOf(appName, appId);
  const workDir = s(o.workDir).trim() || path.dirname(exePath);
  const desc = s(o.description).trim() || appName;

  if (process.platform !== "win32") {
    return { ok: false, code: "unsupported_os", error: "当前系统暂不支持创建 Windows 快捷方式" };
  }
  try {
    mk(path.dirname(shortcutPath));
    // 纯 ASCII PowerShell，所有可能含中文的路径与描述一律通过环境变量传入，零编码问题
    const script = [
      "$ws = New-Object -ComObject WScript.Shell;",
      "$sc = $ws.CreateShortcut($env:MTNODE_LNK_PATH);",
      "$sc.TargetPath = $env:MTNODE_EXE_PATH;",
      "$sc.WorkingDirectory = $env:MTNODE_WORK_DIR;",
      "$sc.IconLocation = $env:MTNODE_EXE_PATH + ',0';",
      "$sc.Description = $env:MTNODE_LNK_DESC;",
      "$sc.Save();",
    ].join(" ");
    execFileSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
      {
        windowsHide: true,
        timeout: 15000,
        env: Object.assign({}, process.env, {
          MTNODE_LNK_PATH: shortcutPath,
          MTNODE_EXE_PATH: exePath,
          MTNODE_WORK_DIR: workDir,
          MTNODE_LNK_DESC: desc,
        }),
      },
    );
    return {
      ok: true,
      shortcutPath,
      exePath,
    };
  } catch (err) {
    return {
      ok: false,
      code: "shortcut_failed",
      error: "创建桌面快捷方式失败：" + ((err && err.message) || String(err)),
    };
  }
}

/** 查询某个应用的独立可执行入口现状 */
function standaloneEntryInfo(opts) {
  const o = opts || {};
  const appId = s(o.appId).trim();
  const appDir = s(o.appDir).trim() ? path.resolve(s(o.appDir).trim()) : "";
  const appName = s(o.appName).trim() || appId;
  const dataDir = s(o.dataDir).trim() || defaultAppDataRoot();
  const meta = appId ? readJson(metaFileOf(dataDir, appId), null) : null;
  let exePath = (meta && meta.exePath && fs.existsSync(meta.exePath))
    ? meta.exePath
    : appDir
      ? defaultExePathOf(appDir, appName, appId)
      : "";
  const exists = !!(exePath && fs.existsSync(exePath));
  const scPath = desktopShortcutPathOf(appName, appId);
  const scExists = !!(scPath && fs.existsSync(scPath));
  return {
    ok: true,
    appId,
    appName,
    appDir,
    exePath,
    exists,
    desktopShortcutPath: scPath,
    desktopShortcutExists: scExists,
    builtAt: (meta && meta.builtAt) || 0,
    compilerAvailable: !!findCscExe(),
  };
}

module.exports = {
  LAUNCHER_VERSION,
  RUNTIME_FILE,
  safeExeBaseName,
  defaultAppDataRoot,
  writeRuntimeManifest,
  readRuntimeManifest,
  findCscExe,
  pngToIcoBuffer,
  imageFileToIcoBuffer,
  findAppIconPath,
  generateLauncherCs,
  defaultExePathOf,
  desktopShortcutPathOf,
  buildLauncherExe,
  createDesktopShortcut,
  standaloneEntryInfo,
};
