"use strict";
/**
 * director-media.js — 导演台 FFmpeg 媒体处理与 NLE 工程导出层（主进程纯 Node）
 * ============================================================================
 * 复刻 main-qa-media.js 的 ffmpeg 查找顺序（PATH → Remotion → 本机已装后端便携目录）。
 * 所有临时抽帧/占位片段写入系统临时目录（os.tmpdir()），绝不写入应用安装目录。
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawn, spawnSync } = require("child_process");

const EXE = process.platform === "win32" ? ".exe" : "";
const BACKEND_DIRS = ["remotion", "breeze", "h3", "yue", "llama"];
const NOT_FOUND_HINT =
  "没有找到本机 ffmpeg：请装 Remotion 插件（自带 ffmpeg），或把 ffmpeg 放进 PATH 再试。";

let ffmpegCache = null;

function exists(p) {
  try {
    return !!p && fs.statSync(p).isFile();
  } catch (_) {
    return false;
  }
}

function readJson(p) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch (_) {
    return null;
  }
}

function fromPath() {
  const cmd = process.platform === "win32" ? "where" : "which";
  try {
    const r = spawnSync(cmd, ["ffmpeg"], { windowsHide: true, encoding: "utf8" });
    if (r.status !== 0) return "";
    const line = String(r.stdout || "")
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)[0];
    return exists(line) ? line : "";
  } catch (_) {
    return "";
  }
}

function fromKnownLayouts(root) {
  if (!root) return "";
  const cands = [
    path.join(root, "ffmpeg" + EXE),
    path.join(root, "bin", "ffmpeg" + EXE),
    path.join(root, "tools", "ffmpeg", "ffmpeg" + EXE),
    path.join(root, "tools", "ffmpeg", "bin", "ffmpeg" + EXE),
  ];
  for (const c of cands) if (exists(c)) return c;
  return "";
}

function fromRemotion(installDir) {
  const known = fromKnownLayouts(installDir);
  if (known) return known;
  const base = path.join(installDir, "node_modules", "@remotion");
  if (!fs.existsSync(base)) return "";
  let entries = [];
  try {
    entries = fs.readdirSync(base, { withFileTypes: true });
  } catch (_) {
    return "";
  }
  for (const ent of entries) {
    if (!ent.isDirectory() || !/^compositor-/i.test(ent.name)) continue;
    const hit = path.join(base, ent.name, "ffmpeg" + EXE);
    if (exists(hit)) return hit;
  }
  return "";
}

function fromBackends(root) {
  if (!root) return "";
  for (const id of BACKEND_DIRS) {
    const cfg = readJson(path.join(root, id, "config.json"));
    const dir = cfg && typeof cfg.installDir === "string" ? cfg.installDir.trim() : "";
    if (!dir || !fs.existsSync(dir)) continue;
    const hit = id === "remotion" ? fromRemotion(dir) : fromKnownLayouts(dir);
    if (hit) return hit;
  }
  return "";
}

function resolveFfmpeg(dataDir, force) {
  const now = Date.now();
  if (!force && ffmpegCache && now - ffmpegCache.at < 60000 && exists(ffmpegCache.ffmpeg)) {
    return ffmpegCache;
  }
  const candidates = [["PATH", fromPath()]];
  const root = String(dataDir || "").trim();
  const remotionCfg = root ? readJson(path.join(root, "remotion", "config.json")) : null;
  const remotionDir =
    remotionCfg && typeof remotionCfg.installDir === "string"
      ? remotionCfg.installDir.trim()
      : "";
  if (remotionDir) candidates.push(["Remotion 安装目录", fromRemotion(remotionDir)]);
  candidates.push(["本机已装后端的便携 ffmpeg", fromBackends(root)]);
  for (const [source, ffmpeg] of candidates) {
    if (!exists(ffmpeg)) continue;
    const sibling = path.join(path.dirname(ffmpeg), "ffprobe" + EXE);
    ffmpegCache = {
      ffmpeg,
      ffprobe: exists(sibling) ? sibling : "",
      source,
      at: now,
    };
    return ffmpegCache;
  }
  return null;
}

function ffmpegStatus(dataDir) {
  const hit = resolveFfmpeg(dataDir, true);
  if (!hit) {
    return { ok: true, available: false, hint: NOT_FOUND_HINT, ffmpeg: "", ffprobe: "", source: "" };
  }
  return {
    ok: true,
    available: true,
    ffmpeg: hit.ffmpeg,
    ffprobe: hit.ffprobe,
    source: hit.source,
    hint: "",
  };
}

function runBin(bin, args, timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    const MAX_BUF = 512 * 1024;
    let outLen = 0;
    let errLen = 0;
    const out = [];
    const err = [];
    const pushCap = (arr, lenRef, b) => {
      arr.push(b);
      let next = lenRef + b.length;
      while (next > MAX_BUF && arr.length > 1) {
        next -= arr.shift().length;
      }
      return next;
    };
    let child;
    try {
      child = spawn(bin, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (e) {
      resolve({ ok: false, error: String((e && e.message) || e), stdout: "", stderr: "" });
      return;
    }
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      try {
        child.kill();
      } catch (_) {}
      resolve({
        ok: false,
        error: "命令超时（" + Math.round((timeoutMs || 120000) / 1000) + " 秒）",
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
      });
    }, timeoutMs || 120000);
    child.stdout.on("data", (b) => { outLen = pushCap(out, outLen, b); });
    child.stderr.on("data", (b) => { errLen = pushCap(err, errLen, b); });
    child.on("error", (e) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ ok: false, error: String((e && e.message) || e), stdout: "", stderr: "" });
    });
    child.on("close", (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({
        ok: code === 0,
        error: code === 0 ? "" : "退出码 " + code,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
      });
    });
  });
}

async function probeDurationSec(bins, filePath) {
  if (!filePath || !exists(filePath)) return 0;
  if (bins && bins.ffprobe) {
    const r = await runBin(
      bins.ffprobe,
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        filePath,
      ],
      30000,
    );
    if (r.ok) {
      const n = parseFloat(String(r.stdout || "").trim());
      if (Number.isFinite(n) && n > 0) return n;
    }
  }
  if (bins && bins.ffmpeg) {
    const r = await runBin(bins.ffmpeg, ["-i", filePath], 15000);
    const m = String(r.stderr || "").match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/i);
    if (m) return +m[1] * 3600 + +m[2] * 60 + +m[3];
  }
  return 0;
}

async function probeVideoMeta(bins, filePath) {
  const out = { ok: false, width: 0, height: 0, fps: 0, durationSec: 0 };
  if (!filePath || !exists(filePath)) return out;
  const parseRate = (raw) => {
    const s = String(raw || "").trim();
    if (!s) return 0;
    if (s.includes("/")) {
      const [num, den] = s.split("/").map((x) => Number(x));
      if (Number.isFinite(num) && Number.isFinite(den) && den > 0) return num / den;
      return 0;
    }
    const n = Number(s);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  if (bins && bins.ffprobe) {
    const r = await runBin(
      bins.ffprobe,
      [
        "-v", "error",
        "-select_streams", "v:0",
        "-show_entries", "stream=width,height,r_frame_rate:format=duration",
        "-of", "json",
        filePath,
      ],
      30000,
    );
    if (r.ok && r.stdout) {
      try {
        const j = JSON.parse(r.stdout);
        const st = Array.isArray(j.streams) && j.streams[0] ? j.streams[0] : {};
        const fmt = j.format || {};
        out.width = Math.max(0, Math.round(Number(st.width) || 0));
        out.height = Math.max(0, Math.round(Number(st.height) || 0));
        const fpsVal = parseRate(st.r_frame_rate);
        out.fps = fpsVal > 0 ? Math.round(fpsVal * 100) / 100 : 0;
        const durVal = parseFloat(String(fmt.duration || ""));
        out.durationSec = Number.isFinite(durVal) && durVal > 0 ? Math.round(durVal * 1000) / 1000 : 0;
        out.ok = out.width > 0 || out.height > 0 || out.durationSec > 0;
        if (out.ok) return out;
      } catch (_) {}
    }
  }
  if (bins && bins.ffmpeg) {
    const r = await runBin(bins.ffmpeg, ["-i", filePath], 15000);
    const stderr = String(r.stderr || "");
    const dm = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/i);
    if (dm) out.durationSec = Math.round((+dm[1] * 3600 + +dm[2] * 60 + +dm[3]) * 1000) / 1000;
    const vm = stderr.match(/Video:.*?(\d{2,5})x(\d{2,5})(?:[\s,]|$)/i);
    if (vm) {
      out.width = Math.max(0, Number(vm[1]) || 0);
      out.height = Math.max(0, Number(vm[2]) || 0);
    }
    const fm = stderr.match(/(\d+(?:\.\d+)?)\s*fps/i);
    if (fm) {
      const f = Number(fm[1]);
      if (Number.isFinite(f) && f > 0) out.fps = Math.round(f * 100) / 100;
    }
    out.ok = out.width > 0 || out.height > 0 || out.durationSec > 0;
  }
  return out;
}

function safeCategory(cat) {
  return String(cat || "misc")
    .replace(/[^a-z0-9_-]/gi, "_")
    .slice(0, 40) || "misc";
}

function sanitizeSegment(raw, fallback, maxLen = 40) {
  const cleaned = String(raw == null ? "" : raw)
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, "_")
    .replace(/\s+/g, "_")
    .replace(/[^a-zA-Z0-9_\u4e00-\u9fa5.-]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[._-]+|[._-]+$/g, "")
    .slice(0, maxLen)
    .replace(/[._-]+$/g, "");
  return cleaned || String(fallback || "file");
}

function isPureUidNoiseStem(stem) {
  const s = String(stem || "").trim();
  if (!s) return true;
  // 如 qml0_l55 / 11tu_ngx / itmu3h252uthp1ru / dir_post_upscale_abc / post_upscale_123456
  if (/^(?:dir_)?post_(?:upscale|interp)(?:_[a-z0-9]+)*$/i.test(s)) return true;
  if (/^itm[a-z0-9]{8,}$/i.test(s)) return true;
  if (/^[a-z0-9]{3,6}_[a-z0-9]{2,6}$/i.test(s) && !/^(?:seg|ep|ch|s)\d/i.test(s)) return true;
  if (/^[0-9a-f]{12,}$/i.test(s)) return true;
  if (/^\d{10,14}$/.test(s)) return true;
  return false;
}

function stripUidNoise(rawStem) {
  let s = String(rawStem || "").trim();
  if (!s) return "";
  // 去掉常见的随机尾巴：时间戳 / base36 id / 12位 hash / 3-4位随机尾码
  for (let i = 0; i < 4; i++) {
    const next = s
      .replace(/[-_]\d{10,14}$/, "")
      .replace(/[-_][0-9a-f]{12}$/i, "")
      .replace(/[-_]my[a-z0-9]{5,8}$/i, "")
      .replace(/[-_][a-z0-9]{3,4}$/i, (m, off) => {
        // 保留 _v01 / _t1 / _2x / _4x / _raw / _end / _01 / _02 / _48fps 等有意义后缀
        if (/^[-_](?:v\d+|t\d+|s\d+|[248]x|\d+fps|raw|end|alt|ref|sub|ch\d+|ep\d+|ok|\d{1,3})$/i.test(m)) return m;
        // 仅在前缀已经够长且包含字母/数字组合时剥离
        return off >= 6 && /[a-z]/i.test(m) && /\d/.test(m) ? "" : m;
      })
      .replace(/[-_]+$/, "");
    if (next === s) break;
    s = next;
  }
  s = sanitizeSegment(s, "", 56);
  if (!s || isPureUidNoiseStem(s)) return "";
  return s;
}

function assetKindBucket(kind) {
  const k = String(kind || "").toLowerCase();
  if (k === "character" || k === "characters") return "characters";
  if (k === "scene" || k === "scenes") return "scenes";
  if (k === "prop" || k === "props") return "props";
  if (k === "audio" || k === "voice" || k === "bgm" || k === "sfx") return "audio";
  if (k === "video_frame" || k === "first_frame" || k === "video_frames") return "video_frames";
  if (k === "video") return "video";
  return "other";
}

function formatChapterFolder(chapterIndex) {
  const n = Math.max(1, Math.round(Number(chapterIndex) || 1));
  return "ch" + String(n).padStart(2, "0");
}

function resolveReadableDestDir(projectDir, opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const mediaRoot = path.join(projectDir, "media");
  if (o.subDir && typeof o.subDir === "string") {
    const segs = o.subDir
      .replace(/\\/g, "/")
      .split("/")
      .map((x) => x.trim())
      .filter((x) => x && x !== "." && x !== "..")
      .map((x) => sanitizeSegment(x, "dir", 40));
    if (segs.length) return path.join(mediaRoot, ...segs);
  }
  const cat = safeCategory(o.category);
  const segRaw = String(o.segCode || o.shotCode || "").trim();
  if (segRaw) {
    const chDir = formatChapterFolder(o.chapterIndex);
    const segDir = sanitizeSegment(segRaw, "SEG", 40);
    if (o.isPreviz || cat === "previz") {
      return path.join(mediaRoot, "chapters", chDir, "segs", segDir, "previz");
    }
    return path.join(mediaRoot, "chapters", chDir, "segs", segDir);
  }
  if (cat === "cover") {
    return path.join(mediaRoot, "cover");
  }
  const astName = String(o.assetName || "").trim();
  if (astName) {
    const safeAst = sanitizeSegment(astName, "asset", 40);
    if (o.isChapter || (Number(o.chapterIndex) > 0 && cat === "chapter_assets")) {
      if (assetKindBucket(o.assetKind) === "video_frames") {
        return path.join(mediaRoot, "chapters", formatChapterFolder(o.chapterIndex), "assets", "video_frames", safeAst);
      }
      return path.join(mediaRoot, "chapters", formatChapterFolder(o.chapterIndex), "assets", safeAst);
    }
    return path.join(mediaRoot, "assets", assetKindBucket(o.assetKind || (cat === "audio" ? "audio" : cat === "video" ? "video" : "")), safeAst);
  }
  if (cat === "audio" && Number(o.chapterIndex) > 0) {
    return path.join(mediaRoot, "chapters", formatChapterFolder(o.chapterIndex), "audio");
  }
  if (cat === "timeline" && Number(o.chapterIndex) > 0) {
    return path.join(mediaRoot, "chapters", formatChapterFolder(o.chapterIndex), "timeline");
  }
  if (cat === "global_assets") {
    return path.join(mediaRoot, "assets", assetKindBucket(o.assetKind));
  }
  return path.join(mediaRoot, cat);
}

function filesAreIdenticalQuick(fileA, fileB) {
  try {
    const sa = fs.statSync(fileA);
    const sb = fs.statSync(fileB);
    if (!sa.isFile() || !sb.isFile() || sa.size !== sb.size) return false;
    const size = sa.size;
    if (size === 0) return true;
    const CHUNK = Math.min(64 * 1024, size);
    const fdA = fs.openSync(fileA, "r");
    const fdB = fs.openSync(fileB, "r");
    try {
      const bufA = Buffer.allocUnsafe(CHUNK);
      const bufB = Buffer.allocUnsafe(CHUNK);
      const checkAt = (pos) => {
        const len = Math.min(CHUNK, size - pos);
        if (len <= 0) return true;
        const nA = fs.readSync(fdA, bufA, 0, len, pos);
        const nB = fs.readSync(fdB, bufB, 0, len, pos);
        return nA === nB && bufA.subarray(0, nA).equals(bufB.subarray(0, nB));
      };
      if (!checkAt(0)) return false;
      if (size > CHUNK * 2 && !checkAt(Math.floor((size - CHUNK) / 2))) return false;
      if (size > CHUNK && !checkAt(size - CHUNK)) return false;
      return true;
    } finally {
      fs.closeSync(fdA);
      fs.closeSync(fdB);
    }
  } catch (_) {
    return false;
  }
}

function uniqueReadableFilePath(destDir, rawStem, rawExt, srcPath, reservedLowerSet) {
  const stem = sanitizeSegment(rawStem, "media", 56);
  const ext = String(rawExt || ".bin").toLowerCase();
  const resSet = reservedLowerSet instanceof Set ? reservedLowerSet : null;
  for (let i = 1; i < 1000; i++) {
    const name = i === 1 ? `${stem}${ext}` : `${stem}_${String(i).padStart(2, "0")}${ext}`;
    const cand = path.join(destDir, name);
    const candKey = process.platform === "win32" ? path.resolve(cand).toLowerCase() : path.resolve(cand);
    if (resSet && resSet.has(candKey)) continue;
    if (!fs.existsSync(cand)) {
      if (resSet) resSet.add(candKey);
      return { path: cand, name, reused: false };
    }
    if (srcPath && filesAreIdenticalQuick(srcPath, cand)) {
      if (resSet) resSet.add(candKey);
      return { path: cand, name, reused: true };
    }
  }
  const fallbackName = `${stem}_${Date.now().toString(36)}${ext}`;
  const fallbackPath = path.join(destDir, fallbackName);
  return { path: fallbackPath, name: fallbackName, reused: false };
}

function importMediaFile(opts) {
  try {
    const o = opts && typeof opts === "object" ? opts : {};
    const projectDir = o.projectDir;
    if (!projectDir) return { ok: false, error: "缺少项目目录" };
    const src = String(o.srcPath || "").trim();
    if (!src || !exists(src)) return { ok: false, error: "源文件不存在：" + src };
    const cat = safeCategory(o.category);
    const destDir = resolveReadableDestDir(projectDir, o);
    fs.mkdirSync(destDir, { recursive: true });
    const ext = (path.extname(src) || ".bin").toLowerCase();
    const rawSrcBase = path.basename(src, path.extname(src));
    const cleanedSrc = stripUidNoise(rawSrcBase);
    const explicitStem = o.readableName || o.nameHint || o.prefix || "";
    const fallbackStem = o.segCode || o.shotCode
      ? `${sanitizeSegment(o.segCode || o.shotCode, "SEG", 24)}_${cat === "previz" ? "previz" : "media"}`
      : o.assetName
        ? sanitizeSegment(o.assetName, "asset", 40)
        : (cat === "cover" ? "cover" : cat);
    const stem = sanitizeSegment(explicitStem || cleanedSrc || fallbackStem, fallbackStem, 56);
    const picked = uniqueReadableFilePath(destDir, stem, ext, src);
    if (!picked.reused) {
      fs.copyFileSync(src, picked.path);
    }
    const st = fs.statSync(picked.path);
    return {
      ok: true,
      path: picked.path,
      name: picked.name,
      origName: path.basename(src),
      reused: !!picked.reused,
      bytes: st.size,
      ext,
      category: cat,
    };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

function saveBase64Media({ projectDir, base64, ext, category, prefix }) {
  try {
    if (!projectDir) return { ok: false, error: "缺少项目目录" };
    const raw = String(base64 || "").trim();
    if (!raw) return { ok: false, error: "base64 数据为空" };
    const clean = raw.replace(/^data:[^;]+;base64,/i, "");
    const buf = Buffer.from(clean, "base64");
    if (!buf || !buf.length) return { ok: false, error: "base64 解码为空" };
    const cat = safeCategory(category || "images");
    const destDir = path.join(projectDir, "media", cat);
    fs.mkdirSync(destDir, { recursive: true });
    let e = String(ext || "png").trim().toLowerCase().replace(/^\./, "");
    if (!/^[a-z0-9]{2,5}$/.test(e)) e = "png";
    const pfx = String(prefix || "img").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 32) || "img";
    const destName = `${pfx}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}.${e}`;
    const destPath = path.join(destDir, destName);
    fs.writeFileSync(destPath, buf);
    return {
      ok: true,
      path: destPath,
      name: destName,
      bytes: buf.length,
      ext: "." + e,
      category: cat,
    };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

async function extractLastFrame({ dataDir, videoPath, outputPath }) {
  const bins = resolveFfmpeg(dataDir);
  if (!bins) return { ok: false, error: NOT_FOUND_HINT, code: "E_NO_FFMPEG" };
  const src = String(videoPath || "").trim();
  if (!src || !exists(src)) return { ok: false, error: "视频文件不存在" };
  const out = outputPath
    ? path.resolve(outputPath)
    : path.join(os.tmpdir(), "mtnode-director-tail-" + Date.now() + ".png");
  fs.mkdirSync(path.dirname(out), { recursive: true });

  // 首选 -sseof 反向定位最后 0.15s
  let r = await runBin(
    bins.ffmpeg,
    ["-y", "-sseof", "-0.15", "-i", src, "-update", "1", "-frames:v", "1", out],
    45000,
  );
  if (!r.ok || !exists(out)) {
    const dur = await probeDurationSec(bins, src);
    const seek = dur > 0.3 ? (dur - 0.15).toFixed(3) : "0";
    r = await runBin(
      bins.ffmpeg,
      ["-y", "-ss", seek, "-i", src, "-frames:v", "1", out],
      45000,
    );
  }
  if (!r.ok || !exists(out)) {
    return { ok: false, error: "抽取尾帧失败：" + (r.error || r.stderr.slice(-200)) };
  }
  return { ok: true, path: out };
}

async function buildContactSheet({ dataDir, videoPath, outputPath, cols, rows, tileWidth }) {
  const bins = resolveFfmpeg(dataDir);
  if (!bins) return { ok: false, error: NOT_FOUND_HINT, code: "E_NO_FFMPEG" };
  const src = String(videoPath || "").trim();
  if (!src || !exists(src)) return { ok: false, error: "视频文件不存在" };
  const c = Math.max(2, Math.min(5, Number(cols) || 3));
  const rw = Math.max(1, Math.min(4, Number(rows) || 2));
  const tw = Math.max(160, Math.min(640, Number(tileWidth) || 320));
  const total = c * rw;
  const dur = (await probeDurationSec(bins, src)) || 4;
  const fps = Math.max(0.05, total / Math.max(0.5, dur)).toFixed(4);
  const out = outputPath
    ? path.resolve(outputPath)
    : path.join(os.tmpdir(), "mtnode-director-sheet-" + Date.now() + ".png");
  fs.mkdirSync(path.dirname(out), { recursive: true });

  const vf = `fps=${fps},scale=${tw}:-1:flags=lanczos,tile=${c}x${rw}`;
  const r = await runBin(
    bins.ffmpeg,
    ["-y", "-i", src, "-vf", vf, "-frames:v", "1", out],
    60000,
  );
  if (!r.ok || !exists(out)) {
    // 退回单帧
    const r2 = await runBin(bins.ffmpeg, ["-y", "-i", src, "-vf", `scale=${tw}:-1`, "-frames:v", "1", out], 30000);
    if (!r2.ok || !exists(out)) {
      return { ok: false, error: "生成关键帧拼图失败：" + (r.error || r.stderr.slice(-200)) };
    }
  }
  return { ok: true, path: out, durationSec: dur, cols: c, rows: rw };
}

function sizeOfAspect(aspectRatio, resolution) {
  const res = String(resolution || "1080p").toLowerCase();
  const base = res === "4k" ? 2160 : res === "720p" ? 720 : res === "480p" ? 480 : 1080;
  const ar = String(aspectRatio || "16:9");
  if (ar === "9:16") {
    const w = Math.round((base * 9) / 16 / 2) * 2;
    return [w, base];
  }
  if (ar === "1:1") return [base, base];
  const h = base;
  const w = Math.round((base * 16) / 9 / 2) * 2;
  return [w, h];
}

function isImagePath(p) {
  return /\.(png|jpe?g|webp|bmp|gif)$/i.test(String(p || ""));
}

function buildAtempoChain(speed) {
  let s = Math.max(0.1, Math.min(16.0, Number(speed) || 1));
  if (Math.abs(s - 1) < 0.01) return "";
  const parts = [];
  while (s > 2.0) { parts.push("atempo=2.0"); s /= 2.0; }
  while (s < 0.5) { parts.push("atempo=0.5"); s /= 0.5; }
  parts.push(`atempo=${s.toFixed(3)}`);
  return parts.join(",");
}

function buildVolumeFilterExpr(clipVol, trackVol, kfs, timeShiftSec) {
  const tv = Number.isFinite(Number(trackVol)) ? Math.max(0, Number(trackVol)) : 1;
  const cv = Number.isFinite(Number(clipVol)) ? Math.max(0, Number(clipVol)) : 1;
  const shift = Number.isFinite(Number(timeShiftSec)) ? Number(timeShiftSec) : 0;
  const validKfs = Array.isArray(kfs)
    ? kfs
        .filter((k) => k && Number.isFinite(Number(k.t)) && Number.isFinite(Number(k.v)) && Number(k.t) >= 0 && Number(k.v) >= 0)
        .map((k) => ({ t: Number(k.t) - shift, v: Math.max(0, Math.min(2, Number(k.v))) }))
        .sort((a, b) => a.t - b.t)
    : [];
  if (!validKfs.length) return `volume=${(cv * tv).toFixed(3)}`;
  if (validKfs.length === 1) return `volume=${(validKfs[0].v * tv).toFixed(3)}`;
  let expr = (validKfs[validKfs.length - 1].v * tv).toFixed(4);
  for (let i = validKfs.length - 2; i >= 0; i--) {
    const a = validKfs[i];
    const b = validKfs[i + 1];
    const dt = b.t - a.t;
    const va = a.v * tv;
    const vb = b.v * tv;
    const seg = dt > 0.001
      ? `(${va.toFixed(4)}+(${(vb - va).toFixed(4)})*(t-(${a.t.toFixed(3)}))/${dt.toFixed(3)})`
      : vb.toFixed(4);
    expr = `if(lt(t,${b.t.toFixed(3)}),${seg},${expr})`;
  }
  const first = validKfs[0];
  expr = `if(lt(t,${first.t.toFixed(3)}),${(first.v * tv).toFixed(4)},${expr})`;
  return `volume='${expr}':eval=frame`;
}

async function extractAlignedAudioRef({ dataDir, projectDir, shotId, shotCode, shotDurationSec, items, signature }) {
  const rawList = Array.isArray(items) ? items : [];
  const validItems = rawList.filter((it) => it && it.path && exists(String(it.path).trim()));
  if (!validItems.length) {
    return { ok: false, error: "无有效的对轨音频文件" };
  }
  const root = String(projectDir || "").trim();
  if (!root) return { ok: false, error: "缺少作品目录 projectDir" };
  const dur = Math.max(0.2, Number(shotDurationSec) || 5);
  const safeCode = String(shotCode || shotId || "shot").replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 32) || "shot";
  const safeSig = String(signature || "0").replace(/[^a-zA-Z0-9_-]+/g, "").slice(0, 16) || "0";
  const outDir = path.join(root, "cache", "aligned_audio");
  fs.mkdirSync(outDir, { recursive: true });
  const outMp3 = path.join(outDir, `${safeCode}_${safeSig}.mp3`);
  const outWav = path.join(outDir, `${safeCode}_${safeSig}.wav`);
  try {
    if (exists(outMp3) && fs.statSync(outMp3).size > 128) {
      return { ok: true, path: outMp3, durationSec: dur, itemCount: validItems.length, cached: true };
    }
    if (exists(outWav) && fs.statSync(outWav).size > 128) {
      return { ok: true, path: outWav, durationSec: dur, itemCount: validItems.length, cached: true };
    }
  } catch (_) {}

  const bins = resolveFfmpeg(dataDir);
  if (!bins) return { ok: false, error: NOT_FOUND_HINT, code: "E_NO_FFMPEG" };

  const inputs = ["-f", "lavfi", "-t", dur.toFixed(3), "-i", "anullsrc=r=48000:cl=stereo"];
  const filters = ["[0:a]aresample=48000[base]"];
  const mixLabels = ["[base]"];
  validItems.forEach((it, i) => {
    const idx = i + 1;
    const fp = String(it.path).trim();
    const sStart = Math.max(0, Number(it.sourceStartSec) || 0);
    const sEnd = Math.max(sStart + 0.05, Number(it.sourceEndSec) || (sStart + Math.max(0.05, Number(it.durationSec) || dur)));
    const speed = Math.max(0.1, Math.min(16, Number(it.speed) || 1));
    const atempo = buildAtempoChain(speed);
    const volFilter = buildVolumeFilterExpr(it.clipVol, it.trackVol, it.volumeKeyframes, Number(it.clipOffsetSec) || 0);
    const delayMs = Math.max(0, Math.round((Number(it.offsetInShotSec) || 0) * 1000));
    const lbl = `ar${idx}`;
    inputs.push("-i", fp);
    const chain = [
      `atrim=start=${sStart.toFixed(3)}:end=${sEnd.toFixed(3)}`,
      "asetpts=PTS-STARTPTS",
      atempo,
      volFilter,
      delayMs > 0 ? `adelay=${delayMs}|${delayMs}` : "",
      "aresample=48000",
    ].filter(Boolean).join(",");
    filters.push(`[${idx}:a]${chain}[${lbl}]`);
    mixLabels.push(`[${lbl}]`);
  });
  filters.push(`${mixLabels.join("")}amix=inputs=${mixLabels.length}:duration=first:normalize=0,atrim=0:${dur.toFixed(3)}[aout]`);
  const filterExpr = filters.join(";");

  const mp3Args = ["-y", ...inputs, "-filter_complex", filterExpr, "-map", "[aout]", "-c:a", "libmp3lame", "-b:a", "192k", "-ar", "48000", "-ac", "2", outMp3];
  const rMp3 = await runBin(bins.ffmpeg, mp3Args, 120000);
  if (rMp3.ok && exists(outMp3)) {
    try {
      if (fs.statSync(outMp3).size > 128) {
        return { ok: true, path: outMp3, durationSec: dur, itemCount: validItems.length, cached: false };
      }
    } catch (_) {}
  }

  const wavArgs = ["-y", ...inputs, "-filter_complex", filterExpr, "-map", "[aout]", "-c:a", "pcm_s16le", "-ar", "48000", "-ac", "2", outWav];
  const rWav = await runBin(bins.ffmpeg, wavArgs, 120000);
  if (rWav.ok && exists(outWav)) {
    try {
      if (fs.statSync(outWav).size > 128) {
        return { ok: true, path: outWav, durationSec: dur, itemCount: validItems.length, cached: false };
      }
    } catch (_) {}
  }
  return {
    ok: false,
    error: "对轨音频截取混音失败：" + ((rWav && (rWav.error || rWav.stderr.slice(-200))) || (rMp3 && (rMp3.error || rMp3.stderr.slice(-200))) || "未知错误"),
  };
}

async function renderMultiTrackTimeline({ dataDir, outputPath, timeline, resolution, srtText }) {
  const bins = resolveFfmpeg(dataDir);
  if (!bins) return { ok: false, error: NOT_FOUND_HINT, code: "E_NO_FFMPEG" };
  const tl = timeline && typeof timeline === "object" ? timeline : {};
  const tracks = Array.isArray(tl.tracks) ? tl.tracks : [];
  const allClips = Array.isArray(tl.clips) ? tl.clips : [];
  if (!allClips.length) return { ok: false, error: "时间轴为空，没有可导出的片段" };

  const trackById = new Map(tracks.map((t) => [t.id, t]));
  const isVideoTrackVisible = (tr) => !tr || tr.visible !== false;

  const out = path.resolve(outputPath);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const [W, H] = sizeOfAspect(tl.aspectRatio || "16:9", resolution || "720p");
  const fps = Math.max(12, Math.min(60, Number(tl.fps) || 24));
  const mix = tl.audioMix || {};
  const comp = tl.compliance || {};

  const v1Clips = allClips
    .filter((c) => c && c.trackId === "v1" && isVideoTrackVisible(trackById.get("v1")))
    .sort((a, b) => (Number(a.timelineStartSec) || 0) - (Number(b.timelineStartSec) || 0));

  let totalDur = 0;
  for (const c of allClips) {
    if (!c) continue;
    const tr = trackById.get(c.trackId);
    if (tr && tr.kind === "video" && tr.visible === false) continue;
    if (tr && tr.kind === "audio" && (tr.muted || c.muted)) continue;
    if (tr && tr.kind === "text" && c.muted) continue;
    const end = (Number(c.timelineStartSec) || 0) + Math.max(0.1, Number(c.durationSec) || 0);
    if (end > totalDur) totalDur = end;
  }
  totalDur = Math.max(0.5, totalDur);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mtnode-director-nle-"));
  try {
    // 1. 构建 V1 视频主轨（片段间空隙补黑场）
    const segPaths = [];
    let cursor = 0;
    let segIdx = 0;
    const makeGap = async (gapDur) => {
      const seg = path.join(tmpDir, `seg_${String(segIdx++).padStart(4, "0")}.mp4`);
      const r = await runBin(
        bins.ffmpeg,
        ["-y", "-f", "lavfi", "-i", `color=c=#0f1116:s=${W}x${H}:r=${fps}:d=${gapDur.toFixed(3)}`, "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", seg],
        60000,
      );
      if (r.ok && exists(seg)) segPaths.push(seg);
    };

    for (const c of v1Clips) {
      const st = Math.max(0, Number(c.timelineStartSec) || 0);
      const dur = Math.max(0.2, Number(c.durationSec) || 2);
      if (st > cursor + 0.04) await makeGap(st - cursor);
      const seg = path.join(tmpDir, `seg_${String(segIdx++).padStart(4, "0")}.mp4`);
      const src = String(c.path || "").trim();
      const speed = Math.max(0.1, Math.min(16, Number(c.speed) || 1));
      const srcIn = Math.max(0, Number(c.sourceInSec) || 0);
      const srcSpan = dur * speed;
      const fIn = Math.max(0, Math.min(dur, Number(c.fadeInSec) || 0));
      const fOut = Math.max(0, Math.min(Math.max(0, dur - fIn), Number(c.fadeOutSec) || 0));
      const fadeParts = [];
      if (fIn > 0.01) fadeParts.push(`fade=t=in:st=0:d=${fIn.toFixed(3)}`);
      if (fOut > 0.01) fadeParts.push(`fade=t=out:st=${Math.max(0, dur - fOut).toFixed(3)}:d=${fOut.toFixed(3)}`);
      const fadeSuffix = fadeParts.length ? `,${fadeParts.join(",")}` : "";
      let args;
      if (src && exists(src) && !isImagePath(src)) {
        const ptsFilter = Math.abs(speed - 1) > 0.01 ? `setpts=PTS/${speed.toFixed(3)},` : "";
        args = [
          "-y", "-ss", srcIn.toFixed(3), "-i", src, "-t", srcSpan.toFixed(3),
          "-vf", `${ptsFilter}scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${fps}${fadeSuffix},format=yuv420p`,
          "-t", dur.toFixed(3), "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", seg,
        ];
      } else if (src && exists(src) && isImagePath(src)) {
        args = [
          "-y", "-loop", "1", "-i", src, "-t", dur.toFixed(3),
          "-vf", `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${fps}${fadeSuffix},format=yuv420p`,
          "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", seg,
        ];
      } else {
        args = [
          "-y", "-f", "lavfi", "-i", `color=c=#141822:s=${W}x${H}:r=${fps}:d=${dur.toFixed(3)}`,
          "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", seg,
        ];
      }
      const r = await runBin(bins.ffmpeg, args, 120000);
      if (!r.ok || !exists(seg)) return { ok: false, error: `片段 ${c.label || segIdx} 渲染失败：${r.error || r.stderr.slice(-200)}` };
      segPaths.push(seg);
      cursor = Math.max(cursor, st + dur);
    }
    if (cursor < totalDur - 0.04) await makeGap(totalDur - cursor);

    const concatTxt = path.join(tmpDir, "concat.txt");
    fs.writeFileSync(concatTxt, segPaths.map((p) => `file '${p.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`).join("\n"), "utf8");
    const silentVideo = path.join(tmpDir, "video_base.mp4");
    const rCat = await runBin(bins.ffmpeg, ["-y", "-f", "concat", "-safe", "0", "-i", concatTxt, "-c", "copy", silentVideo], 180000);
    if (!rCat.ok || !exists(silentVideo)) return { ok: false, error: "视频主轨拼接失败：" + (rCat.error || rCat.stderr.slice(-200)) };

    // 2. 收集全部有效音轨片段（a1/a2/a3...）以及未静音的视频原声
    const audioItems = [];
    for (const c of allClips) {
      if (!c || c.muted || !c.path || !exists(c.path)) continue;
      const tr = trackById.get(c.trackId);
      if (!tr || tr.muted) continue;
      if (tr.kind === "video") {
        if (tr.visible === false || isImagePath(c.path)) continue;
        const hasAud = await probeHasAudioStream(bins, c.path);
        if (!hasAud) continue;
      } else if (tr.kind !== "audio") {
        continue;
      }
      const trVol = Number.isFinite(Number(tr.volume)) ? Number(tr.volume) : 1;
      const clVol = Number.isFinite(Number(c.volume)) ? Number(c.volume) : 1;
      audioItems.push({
        path: c.path,
        trackId: tr.id,
        startSec: Math.max(0, Number(c.timelineStartSec) || 0),
        sourceInSec: Math.max(0, Number(c.sourceInSec) || 0),
        sourceOutSec: Math.max(0.1, Number(c.sourceOutSec) || ((Number(c.sourceInSec) || 0) + (Number(c.durationSec) || 1) * (Number(c.speed) || 1))),
        speed: Number(c.speed) || 1,
        durationSec: Math.max(0.1, Number(c.durationSec) || 1),
        fadeInSec: Math.max(0, Number(c.fadeInSec) || 0),
        fadeOutSec: Math.max(0, Number(c.fadeOutSec) || 0),
        clipVol: clVol,
        trackVol: trVol,
        volumeKeyframes: Array.isArray(c.volumeKeyframes) ? c.volumeKeyframes : [],
        vol: trVol * clVol,
        isDialogue: tr.id === "a1",
      });
    }

    const metaComment = comp.implicitMeta !== false ? "AIGC-Generated;MTNode-Director" + (comp.c2paNote ? ";C2PA-Ready" : "") : "";
    if (!audioItems.length) {
      const fArgs = ["-y", "-i", silentVideo, "-c", "copy"];
      if (metaComment) fArgs.push("-metadata", `comment=${metaComment}`);
      fArgs.push(out);
      const rFin = await runBin(bins.ffmpeg, fArgs, 120000);
      if (!rFin.ok) return { ok: false, error: "封装成片失败：" + rFin.error };
    } else {
      const inputs = ["-i", silentVideo];
      const filters = [];
      const dlgLabels = [];
      const bgLabels = [];
      let idx = 1;
      for (const a of audioItems) {
        inputs.push("-i", a.path);
        const delayMs = Math.max(0, Math.round(a.startSec * 1000));
        const atempo = buildAtempoChain(a.speed);
        const lbl = `a${idx}`;
        const aFadeIn = Math.max(0, Math.min(a.durationSec, Number(a.fadeInSec) || 0));
        const aFadeOut = Math.max(0, Math.min(Math.max(0, a.durationSec - aFadeIn), Number(a.fadeOutSec) || 0));
        const chain = [
          `atrim=start=${a.sourceInSec.toFixed(3)}:end=${a.sourceOutSec.toFixed(3)}`,
          "asetpts=PTS-STARTPTS",
          atempo,
          buildVolumeFilterExpr(a.clipVol, a.trackVol, a.volumeKeyframes),
          aFadeIn > 0.01 ? `afade=t=in:st=0:d=${aFadeIn.toFixed(3)}` : "",
          aFadeOut > 0.01 ? `afade=t=out:st=${Math.max(0, a.durationSec - aFadeOut).toFixed(3)}:d=${aFadeOut.toFixed(3)}` : "",
          `adelay=${delayMs}|${delayMs}`,
          "aresample=48000",
        ].filter(Boolean).join(",");
        filters.push(`[${idx}:a]${chain}[${lbl}]`);
        if (a.isDialogue) dlgLabels.push(`[${lbl}]`);
        else bgLabels.push(`[${lbl}]`);
        idx++;
      }
      if (mix.ducking && dlgLabels.length && bgLabels.length) {
        filters.push(dlgLabels.length > 1 ? `${dlgLabels.join("")}amix=inputs=${dlgLabels.length}:normalize=0[vo]` : `${dlgLabels[0]}anull[vo]`);
        filters.push(bgLabels.length > 1 ? `${bgLabels.join("")}amix=inputs=${bgLabels.length}:normalize=0[bg]` : `${bgLabels[0]}anull[bg]`);
        filters.push(`[bg][vo]sidechaincompress=threshold=0.05:ratio=4:attack=20:release=300[bgd]`);
        filters.push(`[vo][bgd]amix=inputs=2:normalize=0[mixraw]`);
      } else {
        const all = dlgLabels.concat(bgLabels);
        filters.push(all.length > 1 ? `${all.join("")}amix=inputs=${all.length}:normalize=0[mixraw]` : `${all[0]}anull[mixraw]`);
      }
      const lufs = Number(mix.targetLufs) || -14;
      const mixExpr = filters.concat([`[mixraw]loudnorm=I=${lufs}:TP=-1.5:LRA=11[aout]`]).join(";");
      const mArgs = ["-y", ...inputs, "-filter_complex", mixExpr, "-map", "0:v", "-map", "[aout]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-t", totalDur.toFixed(3)];
      if (metaComment) mArgs.push("-metadata", `comment=${metaComment}`);
      mArgs.push(out);
      let rMix = await runBin(bins.ffmpeg, mArgs, 240000);
      if (!rMix.ok || !exists(out)) {
        const sLabels = [];
        for (let k = 1; k < idx; k++) sLabels.push(`[${k}:a]`);
        const sExpr = sLabels.length > 1 ? `${sLabels.join("")}amix=inputs=${sLabels.length}:normalize=0[aout]` : `${sLabels[0]}anull[aout]`;
        const fArgs = ["-y", ...inputs, "-filter_complex", sExpr, "-map", "0:v", "-map", "[aout]", "-c:v", "copy", "-c:a", "aac", "-t", totalDur.toFixed(3)];
        if (metaComment) fArgs.push("-metadata", `comment=${metaComment}`);
        fArgs.push(out);
        rMix = await runBin(bins.ffmpeg, fArgs, 240000);
        if (!rMix.ok || !exists(out)) return { ok: false, error: "混音合成失败：" + (rMix.error || rMix.stderr.slice(-200)) };
      }
    }

    let srtPath = "";
    if (srtText && String(srtText).trim()) {
      srtPath = out.replace(/\.[^.]+$/, "") + ".srt";
      fs.writeFileSync(srtPath, String(srtText), "utf8");
    }
    const st = fs.statSync(out);
    return { ok: true, path: out, srtPath, bytes: st.size, durationSec: totalDur, width: W, height: H, fps };
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }
}

async function renderTimeline(payload) {
  if (payload && payload.timeline && Array.isArray(payload.timeline.tracks)) {
    return renderMultiTrackTimeline(payload);
  }
  const { dataDir, outputPath, clips, dialogueClips, sfxClips, bgmClips, srtText, options } = payload || {};
  const bins = resolveFfmpeg(dataDir);
  if (!bins) return { ok: false, error: NOT_FOUND_HINT, code: "E_NO_FFMPEG" };
  const opts = options && typeof options === "object" ? options : {};
  const list = Array.isArray(clips) ? clips : [];
  if (!list.length) return { ok: false, error: "没有可导出的镜头" };

  const out = path.resolve(outputPath);
  fs.mkdirSync(path.dirname(out), { recursive: true });

  const [W, H] = sizeOfAspect(opts.aspectRatio || "16:9", opts.resolution || "1080p");
  const fps = Math.max(12, Math.min(60, Number(opts.fps) || 24));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mtnode-director-render-"));

  try {
    const segPaths = [];
    let totalDur = 0;
    for (let i = 0; i < list.length; i++) {
      const clip = list[i] || {};
      const dur = Math.max(0.5, Number(clip.durationSec) || 3);
      totalDur += dur;
      const seg = path.join(tmpDir, `seg_${String(i).padStart(4, "0")}.mp4`);
      const src = String(clip.path || "").trim();
      let args;
      if (src && exists(src) && !isImagePath(src)) {
        args = [
          "-y",
          "-i",
          src,
          "-t",
          dur.toFixed(3),
          "-vf",
          `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${fps},format=yuv420p`,
          "-an",
          "-c:v",
          "libx264",
          "-preset",
          "veryfast",
          "-crf",
          "22",
          seg,
        ];
      } else if (src && exists(src) && isImagePath(src)) {
        args = [
          "-y",
          "-loop",
          "1",
          "-i",
          src,
          "-t",
          dur.toFixed(3),
          "-vf",
          `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${fps},format=yuv420p`,
          "-an",
          "-c:v",
          "libx264",
          "-preset",
          "veryfast",
          "-crf",
          "22",
          seg,
        ];
      } else {
        // 占位文字卡（纯色暗底，保证无系统字体时也绝不报错）
        args = [
          "-y",
          "-f",
          "lavfi",
          "-i",
          `color=c=#141822:s=${W}x${H}:r=${fps}:d=${dur.toFixed(3)}`,
          "-c:v",
          "libx264",
          "-preset",
          "veryfast",
          "-pix_fmt",
          "yuv420p",
          seg,
        ];
      }
      const r = await runBin(bins.ffmpeg, args, 120000);
      if (!r.ok || !exists(seg)) {
        return { ok: false, error: `片段 ${clip.code || i + 1} 渲染失败：${r.error || r.stderr.slice(-200)}` };
      }
      segPaths.push(seg);
    }

    const concatTxt = path.join(tmpDir, "concat.txt");
    fs.writeFileSync(
      concatTxt,
      segPaths.map((p) => `file '${p.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`).join("\n"),
      "utf8",
    );
    const silentVideo = path.join(tmpDir, "video_only.mp4");
    const rCat = await runBin(
      bins.ffmpeg,
      ["-y", "-f", "concat", "-safe", "0", "-i", concatTxt, "-c", "copy", silentVideo],
      180000,
    );
    if (!rCat.ok || !exists(silentVideo)) {
      return { ok: false, error: "视频拼接失败：" + (rCat.error || rCat.stderr.slice(-200)) };
    }

    // 合规元数据
    const metaComment = opts.implicitMeta !== false
      ? "AIGC-Generated;MTNode-Director" + (opts.c2paNote ? ";C2PA-Ready" : "")
      : "";

    const dClips = (Array.isArray(dialogueClips) ? dialogueClips : []).filter((c) => c && c.path && exists(c.path));
    const sClips = (Array.isArray(sfxClips) ? sfxClips : []).filter((c) => c && c.path && exists(c.path));
    const bClips = (Array.isArray(bgmClips) ? bgmClips : []).filter((c) => c && c.path && exists(c.path));
    const hasAudio = dClips.length > 0 || sClips.length > 0 || bClips.length > 0;

    if (!hasAudio) {
      const fArgs = ["-y", "-i", silentVideo, "-c", "copy"];
      if (metaComment) fArgs.push("-metadata", `comment=${metaComment}`);
      fArgs.push(out);
      const rFin = await runBin(bins.ffmpeg, fArgs, 120000);
      if (!rFin.ok) return { ok: false, error: "封装成片失败：" + rFin.error };
    } else {
      // 组装多轨混音（若 ducking / loudnorm 任一失败自动降级基础 amix）
      const inputs = ["-i", silentVideo];
      const filters = [];
      const dlgLabels = [];
      const bgLabels = [];
      let idx = 1;
      const pushClip = (clip, vol, isDlg) => {
        inputs.push("-i", clip.path);
        const delayMs = Math.max(0, Math.round((Number(clip.startSec) || 0) * 1000));
        const lbl = `a${idx}`;
        filters.push(`[${idx}:a]volume=${vol},adelay=${delayMs}|${delayMs},aresample=48000[${lbl}]`);
        if (isDlg) dlgLabels.push(`[${lbl}]`);
        else bgLabels.push(`[${lbl}]`);
        idx++;
      };
      const vVol = Number.isFinite(Number(opts.voiceVolume)) ? Number(opts.voiceVolume) : 1.0;
      const sVol = Number.isFinite(Number(opts.sfxVolume)) ? Number(opts.sfxVolume) : 0.85;
      const bVol = Number.isFinite(Number(opts.bgmVolume)) ? Number(opts.bgmVolume) : 0.6;
      for (const c of dClips) pushClip(c, vVol, true);
      for (const c of sClips) pushClip(c, sVol, false);
      for (const c of bClips) pushClip(c, bVol, false);

      let mixExpr = "";
      if (opts.ducking && dlgLabels.length && bgLabels.length) {
        if (dlgLabels.length > 1) {
          filters.push(`${dlgLabels.join("")}amix=inputs=${dlgLabels.length}:normalize=0[vo]`);
        } else {
          filters.push(`${dlgLabels[0]}anull[vo]`);
        }
        if (bgLabels.length > 1) {
          filters.push(`${bgLabels.join("")}amix=inputs=${bgLabels.length}:normalize=0[bg]`);
        } else {
          filters.push(`${bgLabels[0]}anull[bg]`);
        }
        filters.push(`[bg][vo]sidechaincompress=threshold=0.05:ratio=4:attack=20:release=300[bgd]`);
        filters.push(`[vo][bgd]amix=inputs=2:normalize=0[mixraw]`);
      } else {
        const all = dlgLabels.concat(bgLabels);
        filters.push(`${all.join("")}amix=inputs=${all.length}:normalize=0[mixraw]`);
      }
      const lufs = Number(opts.targetLufs) || -14;
      mixExpr = filters.concat([`[mixraw]loudnorm=I=${lufs}:TP=-1.5:LRA=11[aout]`]).join(";");

      const mArgs = ["-y", ...inputs, "-filter_complex", mixExpr, "-map", "0:v", "-map", "[aout]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-t", totalDur.toFixed(3)];
      if (metaComment) mArgs.push("-metadata", `comment=${metaComment}`);
      mArgs.push(out);
      let rMix = await runBin(bins.ffmpeg, mArgs, 240000);
      if (!rMix.ok || !exists(out)) {
        // 降级基础 amix（不含 sidechaincompress / loudnorm）
        const simpleFilters = [];
        const simpleLabels = [];
        for (let k = 1; k < idx; k++) {
          simpleLabels.push(`[${k}:a]`);
        }
        simpleFilters.push(`${simpleLabels.join("")}amix=inputs=${simpleLabels.length}:normalize=0[aout]`);
        const fArgs = ["-y", ...inputs, "-filter_complex", simpleFilters.join(";"), "-map", "0:v", "-map", "[aout]", "-c:v", "copy", "-c:a", "aac", "-t", totalDur.toFixed(3)];
        if (metaComment) fArgs.push("-metadata", `comment=${metaComment}`);
        fArgs.push(out);
        rMix = await runBin(bins.ffmpeg, fArgs, 240000);
        if (!rMix.ok || !exists(out)) {
          return { ok: false, error: "混音合成失败：" + (rMix.error || rMix.stderr.slice(-200)) };
        }
      }
    }

    let srtPath = "";
    if (srtText && String(srtText).trim()) {
      srtPath = out.replace(/\.[^.]+$/, "") + ".srt";
      fs.writeFileSync(srtPath, String(srtText), "utf8");
    }
    const st = fs.statSync(out);
    return {
      ok: true,
      path: out,
      srtPath,
      bytes: st.size,
      durationSec: totalDur,
      width: W,
      height: H,
      fps,
    };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (_) {}
  }
}

function exportNleBundle({ exportDir, files, stemPaths, copyStems }) {
  try {
    const dir = path.resolve(String(exportDir || "").trim());
    if (!dir) return { ok: false, error: "缺少导出目录" };
    fs.mkdirSync(dir, { recursive: true });
    const written = [];
    const fMap = files && typeof files === "object" ? files : {};
    for (const [rel, content] of Object.entries(fMap)) {
      const cleanRel = String(rel || "")
        .replace(/\\/g, "/")
        .split("/")
        .filter((seg) => seg && seg !== "." && seg !== "..")
        .join(path.sep);
      if (!cleanRel) continue;
      const abs = path.join(dir, cleanRel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, String(content == null ? "" : content), "utf8");
      written.push(abs);
    }
    const copied = [];
    if (copyStems && Array.isArray(stemPaths)) {
      const stemDir = path.join(dir, "stems");
      fs.mkdirSync(stemDir, { recursive: true });
      for (const s of stemPaths) {
        const src = String(s && (s.path || s) || "").trim();
        if (!src || !exists(src)) continue;
        const name = String((s && s.name) || path.basename(src)).replace(/[^a-zA-Z0-9._\u4e00-\u9fa5-]/g, "_");
        const dst = path.join(stemDir, name);
        fs.copyFileSync(src, dst);
        copied.push(dst);
      }
    }
    return { ok: true, exportDir: dir, written, copied };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

function detectJianyingDraftRoot() {
  const candidates = [];
  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    candidates.push(path.join(localAppData, "JianyingPro", "User Data", "Projects", "com.lveditor.draft"));
  } else if (process.platform === "darwin") {
    candidates.push(path.join(os.homedir(), "Movies", "JianyingPro", "User Data", "Projects", "com.lveditor.draft"));
  }
  for (const c of candidates) {
    try {
      if (fs.existsSync(c) && fs.statSync(c).isDirectory()) return c;
    } catch (_) {}
  }
  return "";
}

function sanitizeJianyingFolderName(name) {
  let s = String(name || "MTNode_Timeline")
    .trim()
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, "_")
    .replace(/\s+/g, "_")
    .replace(/\.+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
  if (!s || s === "." || s === "..") s = "MTNode_Timeline";
  return s;
}

function computeFileMd5(filePath) {
  return crypto.createHash("md5").update(fs.readFileSync(filePath)).digest("hex");
}

function copyDirRecursive(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true });
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const ent of entries) {
    const s = path.join(srcDir, ent.name);
    const d = path.join(dstDir, ent.name);
    if (ent.isDirectory()) copyDirRecursive(s, d);
    else if (ent.isFile()) fs.copyFileSync(s, d);
  }
}

function toForwardSlash(p) {
  return String(p || "").replace(/\\/g, "/");
}

function formatJianyingGuidFromHex(hex32) {
  const h = String(hex32 || "").replace(/[^0-9a-f]/gi, "").padEnd(32, "0").slice(0, 32).toUpperCase();
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

async function materializeJianyingDraft({
  targetDir,
  contentObj,
  metaObj,
  packedAssets,
  dataDir,
  installToJianying,
  jianyingDraftRoot,
  draftName,
}) {
  try {
    const outDir = path.resolve(String(targetDir || "").trim());
    if (!outDir) return { ok: false, error: "缺少剪映草稿输出目录" };
    if (!contentObj || !metaObj) return { ok: false, error: "缺少剪映草稿数据对象" };
    fs.mkdirSync(outDir, { recursive: true });

    const bins = resolveFfmpeg(dataDir);
    const canvasW = (contentObj.canvas_config && contentObj.canvas_config.width) || 1920;
    const canvasH = (contentObj.canvas_config && contentObj.canvas_config.height) || 1080;
    const nowSec = Math.floor(Date.now() / 1000);
    const nowMs = Date.now();
    const nowUs = nowMs * 1000;

    const videosArr = (contentObj.materials && Array.isArray(contentObj.materials.videos)) ? contentObj.materials.videos : [];
    const audiosArr = (contentObj.materials && Array.isArray(contentObj.materials.audios)) ? contentObj.materials.audios : [];
    const matById = new Map();
    for (const v of videosArr) if (v && v.id) matById.set(v.id, { kind: v.type === "photo" ? "photo" : "video", obj: v });
    for (const a of audiosArr) if (a && a.id) matById.set(a.id, { kind: "audio", obj: a });

    const missingAssets = [];
    const metaValues = [];
    let totalBytes = 0;
    const assetsList = Array.isArray(packedAssets) ? packedAssets : [];

    // 探测真实尺寸与时长、拷贝素材至 Resources/local/{video,audio,image}、计算 MD5
    for (const asset of assetsList) {
      if (!asset || !asset.srcPath) continue;
      const src = path.resolve(String(asset.srcPath));
      if (!exists(src)) {
        missingAssets.push(src);
        continue;
      }
      const bucket = asset.bucket === "audio" ? "audio" : (asset.bucket === "image" ? "image" : "video");
      const dstDir = path.join(outDir, "Resources", "local", bucket);
      fs.mkdirSync(dstDir, { recursive: true });
      const dst = path.join(dstDir, asset.destName);
      fs.copyFileSync(src, dst);
      const stat = fs.statSync(dst);
      totalBytes += stat.size;
      const md5 = computeFileMd5(dst);

      let probedDurUs = 0;
      let probedW = canvasW;
      let probedH = canvasH;
      if (asset.metetype === "music") {
        const durSec = await probeDurationSec(bins, dst);
        if (durSec > 0) probedDurUs = Math.round(durSec * 1000000);
        probedW = 0;
        probedH = 0;
      } else if (asset.metetype === "photo") {
        const vm = await probeVideoMeta(bins, dst);
        if (vm && vm.width > 0) probedW = vm.width;
        if (vm && vm.height > 0) probedH = vm.height;
        probedDurUs = 10800000000;
      } else {
        const vm = await probeVideoMeta(bins, dst);
        if (vm && vm.durationSec > 0) probedDurUs = Math.round(vm.durationSec * 1000000);
        else {
          const ds = await probeDurationSec(bins, dst);
          if (ds > 0) probedDurUs = Math.round(ds * 1000000);
        }
        if (vm && vm.width > 0) probedW = vm.width;
        if (vm && vm.height > 0) probedH = vm.height;
      }

      const matIds = Array.isArray(asset.materialIds) ? asset.materialIds : [];
      for (const mid of matIds) {
        const rec = matById.get(mid);
        if (!rec || !rec.obj) continue;
        if (probedDurUs > 0) rec.obj.duration = probedDurUs;
        if (rec.kind !== "audio") {
          rec.obj.width = probedW;
          rec.obj.height = probedH;
        }
      }

      const metaId = crypto.createHash("md5").update(asset.relPath + "|" + md5).digest("hex").toUpperCase();
      metaValues.push({
        create_time: nowSec,
        duration: probedDurUs > 0 ? probedDurUs : 5000000,
        extra_info: asset.destName,
        file_Path: asset.relPath,
        height: probedH,
        id: metaId,
        import_time: nowSec,
        import_time_ms: nowMs,
        item_source: 1,
        md5,
        metetype: asset.metetype || "video",
        roughcut_time_range: { duration: probedDurUs > 0 ? probedDurUs : 5000000, start: 0 },
        sub_time_range: { duration: -1, start: -1 },
        type: 0,
        width: probedW,
      });
    }

    // 严格边界钳制：确保视频/音频片段 source_timerange 不超过实测素材时长
    let maxEndUs = 0;
    const tracks = Array.isArray(contentObj.tracks) ? contentObj.tracks : [];
    for (const tr of tracks) {
      const segs = Array.isArray(tr && tr.segments) ? tr.segments : [];
      for (const seg of segs) {
        if (!seg || !seg.target_timerange) continue;
        const rec = matById.get(seg.material_id);
        if (rec && rec.kind !== "photo" && rec.obj && rec.obj.duration > 0 && seg.source_timerange) {
          const matDur = Math.max(1, Math.round(rec.obj.duration));
          const spd = Math.max(0.05, Number(seg.speed) || 1);
          const sStart = Math.max(0, Math.min(Math.round(seg.source_timerange.start || 0), Math.max(0, matDur - 1)));
          const maxSrcDur = Math.max(1, matDur - sStart);
          const sDur = Math.max(1, Math.min(Math.round(seg.source_timerange.duration || maxSrcDur), maxSrcDur));
          seg.source_timerange.start = sStart;
          seg.source_timerange.duration = sDur;
          const clampedTargetDur = Math.max(1, Math.round(sDur / spd));
          if (seg.target_timerange.duration > clampedTargetDur) {
            seg.target_timerange.duration = clampedTargetDur;
          }
        }
        const ed = Math.max(0, Math.round(seg.target_timerange.start || 0)) + Math.max(0, Math.round(seg.target_timerange.duration || 0));
        if (ed > maxEndUs) maxEndUs = ed;
      }
    }
    contentObj.duration = Math.max(maxEndUs, Math.round(Number(contentObj.duration) || 0));
    if (maxEndUs > 0) contentObj.duration = maxEndUs;

    const finalDraftName = sanitizeJianyingFolderName(draftName || metaObj.draft_name || contentObj.name);
    contentObj.name = finalDraftName;
    metaObj.draft_name = finalDraftName;
    metaObj.draft_fold_path = toForwardSlash(outDir);
    metaObj.draft_root_path = toForwardSlash(path.dirname(outDir));
    metaObj.tm_duration = contentObj.duration;
    metaObj.tm_draft_create = nowMs;
    metaObj.tm_draft_modified = nowMs;
    metaObj.draft_timeline_materials_size_ = totalBytes;
    if (Array.isArray(metaObj.draft_materials) && metaObj.draft_materials[0]) {
      metaObj.draft_materials[0].value = metaValues;
    }

    const writeDraftFiles = (dir, nameForDir, rootForDir) => {
      const cClone = { ...contentObj, name: nameForDir };
      const mClone = {
        ...metaObj,
        draft_name: nameForDir,
        draft_fold_path: toForwardSlash(dir),
        draft_root_path: toForwardSlash(rootForDir),
      };
      const cStr = JSON.stringify(cClone, null, 2);
      const mStr = JSON.stringify(mClone, null, 2);
      fs.writeFileSync(path.join(dir, "draft_content.json"), cStr, "utf8");
      fs.writeFileSync(path.join(dir, "draft_info.json"), cStr, "utf8");
      fs.writeFileSync(path.join(dir, "draft_meta_info.json"), mStr, "utf8");
      fs.writeFileSync(
        path.join(dir, "draft_agency_config.json"),
        JSON.stringify({ is_auto_agency_enabled: false, is_auto_agency_popup: false, is_single_agency_mode: false, marterials: null, use_converter: false, video_resolution: 720 }),
        "utf8",
      );
      fs.writeFileSync(
        path.join(dir, "draft_settings"),
        `[General]\ndraft_create_time=${nowSec}\nenable10bit=false\ndraft_last_edit_time=${nowSec}\nreal_edit_seconds=0\nreal_edit_keys=0\n`,
        "utf8",
      );
      return { contentPath: path.join(dir, "draft_content.json"), metaPath: path.join(dir, "draft_meta_info.json") };
    };

    writeDraftFiles(outDir, finalDraftName, path.dirname(outDir));

    let installedDir = "";
    let installedName = "";
    let rootRegistered = false;
    let rootRegisterError = "";
    let resolvedRoot = "";

    if (installToJianying) {
      resolvedRoot = String(jianyingDraftRoot || "").trim() || detectJianyingDraftRoot();
      if (!resolvedRoot || !fs.existsSync(resolvedRoot)) {
        rootRegisterError = resolvedRoot ? `剪映草稿目录不存在：${resolvedRoot}` : "未检测到本机剪映专业版草稿目录";
      } else {
        const baseName = sanitizeJianyingFolderName(draftName || finalDraftName);
        let candName = baseName;
        let idx = 2;
        while (fs.existsSync(path.join(resolvedRoot, candName))) {
          candName = `${baseName}_${idx++}`;
        }
        installedName = candName;
        installedDir = path.join(resolvedRoot, candName);
        copyDirRecursive(outDir, installedDir);
        writeDraftFiles(installedDir, installedName, resolvedRoot);

        // 安全更新 root_meta_info.json（先备份一次，仅在头部追加新草稿条目）
        const rootMetaPath = path.join(resolvedRoot, "root_meta_info.json");
        try {
          let rootMeta = { all_draft_store: [], draft_ids: 0, root_path: toForwardSlash(resolvedRoot) };
          if (fs.existsSync(rootMetaPath)) {
            const bakPath = rootMetaPath + ".mtnode.bak";
            if (!fs.existsSync(bakPath)) {
              fs.copyFileSync(rootMetaPath, bakPath);
            }
            const raw = fs.readFileSync(rootMetaPath, "utf8");
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === "object") rootMeta = parsed;
          }
          if (!Array.isArray(rootMeta.all_draft_store)) rootMeta.all_draft_store = [];
          const foldSlash = toForwardSlash(installedDir);
          const entry = {
            cloud_draft_cover: false,
            cloud_draft_sync: false,
            draft_cloud_last_action_download: false,
            draft_cloud_purchase_info: "",
            draft_cloud_template_id: "",
            draft_cloud_tutorial_info: "",
            draft_cloud_videocut_purchase_info: "",
            draft_cover: `${foldSlash}\\draft_cover.jpg`,
            draft_fold_path: foldSlash,
            draft_id: formatJianyingGuidFromHex(contentObj.id),
            draft_is_ai_shorts: false,
            draft_is_cloud_temp_draft: false,
            draft_is_infinite_canvas_draft: false,
            draft_is_invisible: false,
            draft_is_pippit_draft: false,
            draft_is_web_article_video: false,
            draft_json_file: `${foldSlash}\\draft_content.json`,
            draft_name: installedName,
            draft_new_version: "",
            draft_root_path: toForwardSlash(resolvedRoot),
            draft_timeline_materials_size: totalBytes,
            draft_type: "",
            draft_web_article_video_enter_from: "",
            pippit_avatar_url: "",
            pippit_extra_info: "",
            pippit_id: "",
            pippit_user_name: "",
            streaming_edit_draft_ready: true,
            tm_draft_cloud_completed: "",
            tm_draft_cloud_entry_id: -1,
            tm_draft_cloud_modified: 0,
            tm_draft_cloud_parent_entry_id: -1,
            tm_draft_cloud_space_id: -1,
            tm_draft_cloud_user_id: -1,
            tm_draft_create: nowUs,
            tm_draft_modified: nowUs,
            tm_draft_removed: 0,
            tm_duration: contentObj.duration,
          };
          rootMeta.all_draft_store.unshift(entry);
          rootMeta.draft_ids = Math.max(rootMeta.all_draft_store.length, (Number(rootMeta.draft_ids) || 0) + 1);
          fs.writeFileSync(rootMetaPath, JSON.stringify(rootMeta), "utf8");
          rootRegistered = true;
        } catch (err) {
          rootRegisterError = String((err && err.message) || err);
        }
      }
    }

    return {
      ok: true,
      jianyingDraftDir: outDir,
      jianyingDraftName: finalDraftName,
      jianyingDraftRoot: resolvedRoot,
      jianyingInstalledDir: installedDir,
      jianyingInstalledName: installedName,
      jianyingRootRegistered: rootRegistered,
      jianyingRootRegisterError: rootRegisterError,
      packedCount: metaValues.length,
      totalBytes,
      durationSec: Math.round((contentObj.duration / 1000000) * 1000) / 1000,
      missingAssets,
      ffmpegAvailable: !!bins,
    };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

async function transcodeWebmToMp4({ dataDir, inputPath, outputPath, fps }) {
  const src = String(inputPath || "").trim();
  if (!src || !exists(src)) return { ok: false, error: "输入视频文件不存在：" + src };
  const bins = resolveFfmpeg(dataDir);
  if (!bins) {
    return { ok: true, path: src, transcoded: false, format: path.extname(src).replace(/^\./, "") || "webm" };
  }
  const out = outputPath
    ? path.resolve(outputPath)
    : src.replace(/\.[^.]+$/, "") + ".mp4";
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const rate = Math.max(12, Math.min(60, Math.round(Number(fps) || 24)));
  const args = [
    "-y",
    "-i", src,
    "-r", String(rate),
    "-c:v", "libx264",
    "-preset", "fast",
    "-crf", "20",
    "-pix_fmt", "yuv420p",
    "-movflags", "+faststart",
    "-an",
    out,
  ];
  const r = await runBin(bins.ffmpeg, args, 180000);
  if (!r.ok || !exists(out)) {
    return { ok: true, path: src, transcoded: false, format: path.extname(src).replace(/^\./, "") || "webm", warn: r.error || "转码失败，保留原始格式" };
  }
  try {
    if (path.resolve(src) !== path.resolve(out)) fs.rmSync(src, { force: true });
  } catch (_) {}
  return { ok: true, path: out, transcoded: true, format: "mp4" };
}

async function probeHasAudioStream(bins, filePath) {
  if (!bins || !filePath || !exists(filePath)) return false;
  if (bins.ffprobe) {
    const r = await runBin(
      bins.ffprobe,
      ["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=codec_type", "-of", "default=noprint_wrappers=1:nokey=1", filePath],
      20000,
    );
    if (r.ok && String(r.stdout || "").trim().toLowerCase() === "audio") return true;
    return false;
  }
  const r = await runBin(bins.ffmpeg, ["-hide_banner", "-i", filePath], 20000);
  return /Stream\s+#\d+:\d+.*:\s+Audio:/i.test(String(r.stderr || ""));
}

async function extractAudioFromVideo({ dataDir, videoPath, outputPath }) {
  const bins = resolveFfmpeg(dataDir);
  if (!bins) return { ok: false, error: NOT_FOUND_HINT, code: "E_NO_FFMPEG" };
  const src = String(videoPath || "").trim();
  if (!src || !exists(src)) return { ok: false, error: "源视频文件不存在", code: "E_NOT_FOUND" };
  const hasAud = await probeHasAudioStream(bins, src);
  if (!hasAud) {
    return { ok: false, error: "该视频文件不含音轨，无法分离音频", code: "E_NO_AUDIO_STREAM" };
  }
  const out = path.resolve(String(outputPath || ""));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const r = await runBin(
    bins.ffmpeg,
    ["-y", "-i", src, "-vn", "-acodec", "pcm_s16le", "-ar", "48000", "-ac", "2", out],
    120000,
  );
  if (!r.ok || !exists(out)) {
    return { ok: false, error: `音频分离失败：${r.error || String(r.stderr || "").slice(-200)}` };
  }
  const durationSec = await probeDurationSec(bins, out);
  return { ok: true, path: out, durationSec: durationSec || 0 };
}

module.exports = {
  resolveFfmpeg,
  ffmpegStatus,
  probeDurationSec,
  probeVideoMeta,
  probeHasAudioStream,
  extractAudioFromVideo,
  importMediaFile,
  saveBase64Media,
  extractLastFrame,
  buildContactSheet,
  extractAlignedAudioRef,
  renderTimeline,
  exportNleBundle,
  detectJianyingDraftRoot,
  materializeJianyingDraft,
  transcodeWebmToMp4,
  sizeOfAspect,
  sanitizeSegment,
  stripUidNoise,
  assetKindBucket,
  formatChapterFolder,
  resolveReadableDestDir,
  uniqueReadableFilePath,
};
