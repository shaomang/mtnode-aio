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

function safeCategory(cat) {
  return String(cat || "misc")
    .replace(/[^a-z0-9_-]/gi, "_")
    .slice(0, 40) || "misc";
}

function importMediaFile({ projectDir, srcPath, category }) {
  try {
    if (!projectDir) return { ok: false, error: "缺少项目目录" };
    const src = String(srcPath || "").trim();
    if (!src || !exists(src)) return { ok: false, error: "源文件不存在：" + src };
    const cat = safeCategory(category);
    const destDir = path.join(projectDir, "media", cat);
    fs.mkdirSync(destDir, { recursive: true });
    const ext = path.extname(src) || ".bin";
    const base = path
      .basename(src, ext)
      .replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g, "_")
      .slice(0, 48);
    const destName = base + "_" + Date.now().toString(36) + ext.toLowerCase();
    const destPath = path.join(destDir, destName);
    fs.copyFileSync(src, destPath);
    const st = fs.statSync(destPath);
    return {
      ok: true,
      path: destPath,
      name: path.basename(src),
      bytes: st.size,
      ext: ext.toLowerCase(),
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
  let s = Math.max(0.25, Math.min(4.0, Number(speed) || 1));
  if (Math.abs(s - 1) < 0.01) return "";
  const parts = [];
  while (s > 2.0) { parts.push("atempo=2.0"); s /= 2.0; }
  while (s < 0.5) { parts.push("atempo=0.5"); s /= 0.5; }
  parts.push(`atempo=${s.toFixed(3)}`);
  return parts.join(",");
}

async function renderMultiTrackTimeline({ dataDir, outputPath, timeline, resolution, srtText }) {
  const bins = resolveFfmpeg(dataDir);
  if (!bins) return { ok: false, error: NOT_FOUND_HINT, code: "E_NO_FFMPEG" };
  const tl = timeline && typeof timeline === "object" ? timeline : {};
  const tracks = Array.isArray(tl.tracks) ? tl.tracks : [];
  const allClips = Array.isArray(tl.clips) ? tl.clips : [];
  if (!allClips.length) return { ok: false, error: "时间轴为空，没有可导出的片段" };

  const trackById = new Map(tracks.map((t) => [t.id, t]));
  const isTrackActive = (tr) => !tr || (tr.visible !== false && !tr.muted);

  const out = path.resolve(outputPath);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const [W, H] = sizeOfAspect(tl.aspectRatio || "16:9", resolution || "720p");
  const fps = Math.max(12, Math.min(60, Number(tl.fps) || 24));
  const mix = tl.audioMix || {};
  const comp = tl.compliance || {};

  const v1Clips = allClips
    .filter((c) => c && c.trackId === "v1" && !c.muted && isTrackActive(trackById.get("v1")))
    .sort((a, b) => (Number(a.timelineStartSec) || 0) - (Number(b.timelineStartSec) || 0));

  let totalDur = 0;
  for (const c of allClips) {
    if (!c) continue;
    const tr = trackById.get(c.trackId);
    if (tr && (tr.visible === false || (tr.kind === "audio" && tr.muted))) continue;
    if (c.muted) continue;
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
      const speed = Math.max(0.25, Math.min(4, Number(c.speed) || 1));
      const srcIn = Math.max(0, Number(c.sourceInSec) || 0);
      const srcSpan = dur * speed;
      let args;
      if (src && exists(src) && !isImagePath(src)) {
        const ptsFilter = Math.abs(speed - 1) > 0.01 ? `setpts=PTS/${speed.toFixed(3)},` : "";
        args = [
          "-y", "-ss", srcIn.toFixed(3), "-i", src, "-t", srcSpan.toFixed(3),
          "-vf", `${ptsFilter}scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${fps},format=yuv420p`,
          "-t", dur.toFixed(3), "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", seg,
        ];
      } else if (src && exists(src) && isImagePath(src)) {
        args = [
          "-y", "-loop", "1", "-i", src, "-t", dur.toFixed(3),
          "-vf", `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${fps},format=yuv420p`,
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

    // 2. 收集全部有效音轨片段（a1/a2/a3...）
    const audioItems = [];
    for (const c of allClips) {
      if (!c || c.muted || !c.path || !exists(c.path)) continue;
      const tr = trackById.get(c.trackId);
      if (!tr || tr.kind !== "audio" || tr.muted) continue;
      const trVol = Number.isFinite(Number(tr.volume)) ? Number(tr.volume) : 1;
      const clVol = Number.isFinite(Number(c.volume)) ? Number(c.volume) : 1;
      audioItems.push({
        path: c.path,
        trackId: tr.id,
        startSec: Math.max(0, Number(c.timelineStartSec) || 0),
        sourceInSec: Math.max(0, Number(c.sourceInSec) || 0),
        sourceOutSec: Math.max(0.1, Number(c.sourceOutSec) || ((Number(c.sourceInSec) || 0) + (Number(c.durationSec) || 1) * (Number(c.speed) || 1))),
        speed: Number(c.speed) || 1,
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
        const chain = [
          `atrim=start=${a.sourceInSec.toFixed(3)}:end=${a.sourceOutSec.toFixed(3)}`,
          "asetpts=PTS-STARTPTS",
          atempo,
          `volume=${a.vol.toFixed(3)}`,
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

module.exports = {
  resolveFfmpeg,
  ffmpegStatus,
  probeDurationSec,
  importMediaFile,
  saveBase64Media,
  extractLastFrame,
  buildContactSheet,
  renderTimeline,
  exportNleBundle,
  transcodeWebmToMp4,
  sizeOfAspect,
};
