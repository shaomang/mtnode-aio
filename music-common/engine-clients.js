"use strict";
/**
 * music-common/engine-clients.js — 三套原生 C++ GGML 音频引擎的纯 Node HTTP 客户端适配。
 *
 *   1. acemusic (am-server.exe):  GET /props · POST /synth · GET /job?id=...(&stream=0) · POST /job?id=...&cancel=1
 *   2. acestep  (ace-server.exe): GET /health · GET /props · POST /lm · POST /synth (JSON 或 multipart) ·
 *                                 GET /job?id=... · GET /job?id=...&result=1 · POST /job?id=...&cancel=1 · POST /evict
 *   3. audiocpp (audiocpp_server.exe): GET /health · POST /v1/tasks/run · POST /v1/tasks/unload_all_models
 *
 * 只依赖 Node 内置模块（http / https / fs / path / child_process），可在单元测试里直接拉起 mock HTTP 端到端实测。
 */
const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawn } = require("child_process");
const { midiFileToAbc, resolveAbcInput } = require("./midi-to-abc.js");

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function sleepAbortable(ms, signal) {
  if (signal && signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (signal && Array.isArray(signal._onAbort)) {
        const idx = signal._onAbort.indexOf(finish);
        if (idx >= 0) signal._onAbort.splice(idx, 1);
      }
      resolve();
    };
    const timer = setTimeout(finish, ms);
    if (signal) {
      if (!Array.isArray(signal._onAbort)) signal._onAbort = [];
      signal._onAbort.push(finish);
    }
  });
}

function parseBaseUrl(baseUrl) {
  const u = new URL(String(baseUrl || "http://127.0.0.1:8791"));
  return {
    proto: u.protocol === "https:" ? https : http,
    hostname: u.hostname,
    port: u.port ? Number(u.port) : u.protocol === "https:" ? 443 : 80,
    basePath: u.pathname === "/" ? "" : u.pathname.replace(/\/+$/, ""),
  };
}

/**
 * 基础 HTTP 请求，返回 { status, headers, body: Buffer }。
 */
function httpRequest(baseUrl, method, reqPath, opts) {
  const o = opts || {};
  const target = parseBaseUrl(baseUrl);
  const fullPath = target.basePath + reqPath;
  const headers = Object.assign({}, o.headers || {});
  let bodyBuf = null;
  if (o.json !== undefined) {
    bodyBuf = Buffer.from(JSON.stringify(o.json), "utf8");
    if (!headers["Content-Type"]) headers["Content-Type"] = "application/json; charset=utf-8";
    headers["Content-Length"] = String(bodyBuf.length);
  } else if (Buffer.isBuffer(o.body)) {
    bodyBuf = o.body;
    headers["Content-Length"] = String(bodyBuf.length);
  } else if (typeof o.body === "string") {
    bodyBuf = Buffer.from(o.body, "utf8");
    headers["Content-Length"] = String(bodyBuf.length);
  }
  const timeoutMs = Number(o.timeoutMs) > 0 ? Number(o.timeoutMs) : 30000;
  return new Promise((resolve, reject) => {
    let settled = false;
    const settleResolve = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const settleReject = (err) => {
      if (settled) return;
      settled = true;
      reject(err instanceof Error ? err : new Error(String(err || "aborted")));
    };
    const req = target.proto.request(
      {
        hostname: target.hostname,
        port: target.port,
        path: fullPath,
        method: method || "GET",
        headers,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on("data", (d) => chunks.push(d));
        res.on("error", settleReject);
        res.on("end", () => {
          settleResolve({
            status: res.statusCode || 0,
            headers: res.headers || {},
            body: Buffer.concat(chunks),
          });
        });
        res.on("close", () => {
          if (!res.complete) settleReject(new Error("aborted"));
        });
      },
    );
    req.on("timeout", () => {
      req.destroy(new Error("request_timeout"));
    });
    req.on("error", settleReject);
    req.on("close", () => {
      if (!settled) settleReject(new Error("aborted"));
    });
    if (o.onReq) {
      try {
        o.onReq(req);
      } catch {}
    }
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

function parseJsonSafe(buf, fb) {
  try {
    return JSON.parse(Buffer.isBuffer(buf) ? buf.toString("utf8") : String(buf || ""));
  } catch {
    return fb === undefined ? null : fb;
  }
}

/**
 * 构建 multipart/form-data 请求体（用于 acestep.cpp 带源音频 / 参考音频的 /synth）。
 * parts: [{ name, filename, contentType, data: Buffer }]
 */
function buildMultipart(parts) {
  const boundary = "----MTNodeBoundary" + crypto.randomBytes(8).toString("hex");
  const chunks = [];
  for (const p of parts) {
    if (!p || !p.data) continue;
    const data = Buffer.isBuffer(p.data) ? p.data : Buffer.from(String(p.data), "utf8");
    const head =
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="${p.name}"` +
      (p.filename ? `; filename="${p.filename}"` : "") +
      `\r\n` +
      (p.contentType ? `Content-Type: ${p.contentType}\r\n` : "") +
      `\r\n`;
    chunks.push(Buffer.from(head, "utf8"), data, Buffer.from("\r\n", "utf8"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`, "utf8"));
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat(chunks),
  };
}

/**
 * 从 acemusic.cpp 的 multipart 响应中分离 JSON 元数据段与 WAV 字节。
 * 如果响应本身直接是 audio/wav（RIFF 头），原样返回 wav。
 */
function parseAceMusicStreamPayload(contentType, rawBuf) {
  const ct = String(contentType || "").toLowerCase();
  if (!Buffer.isBuffer(rawBuf) || !rawBuf.length) {
    return { replay: null, wav: Buffer.alloc(0) };
  }
  // 直接 WAV 响应
  if (rawBuf.length >= 12 && rawBuf.subarray(0, 4).toString("ascii") === "RIFF" && rawBuf.subarray(8, 12).toString("ascii") === "WAVE") {
    return { replay: null, wav: rawBuf };
  }
  // multipart 边界解析（兼容 Content-Type 缺省 boundary 的 --ace-batch-boundary 等响应）
  const bMatch = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(ct);
  let boundary = bMatch ? (bMatch[1] || bMatch[2]) : "";
  if (!boundary && rawBuf.length > 4 && rawBuf[0] === 0x2d && rawBuf[1] === 0x2d) {
    const eol = rawBuf.indexOf(Buffer.from("\n", "ascii"));
    if (eol > 2 && eol < 128) {
      const firstLine = rawBuf.subarray(2, eol).toString("ascii").replace(/\r$/, "").trim();
      if (firstLine && !firstLine.endsWith("--")) boundary = firstLine;
    }
  }
  if (!boundary) boundary = "acemusic-batch-boundary";
  const marker = Buffer.from("--" + boundary, "ascii");
  let replay = null;
  let wav = Buffer.alloc(0);
  let pos = rawBuf.indexOf(marker);
  while (pos >= 0) {
    const start = pos + marker.length;
    if (rawBuf.subarray(start, start + 2).toString("ascii") === "--") break;
    const next = rawBuf.indexOf(marker, start);
    if (next < 0) break;
    let part = rawBuf.subarray(start, next);
    if (part.subarray(0, 2).toString("ascii") === "\r\n") part = part.subarray(2);
    if (part.length >= 2 && part.subarray(part.length - 2).toString("ascii") === "\r\n") {
      part = part.subarray(0, part.length - 2);
    }
    const sep = part.indexOf(Buffer.from("\r\n\r\n", "ascii"));
    if (sep >= 0) {
      const hdr = part.subarray(0, sep).toString("utf8").toLowerCase();
      const body = part.subarray(sep + 4);
      if (hdr.includes("application/json")) {
        const j = parseJsonSafe(body, null);
        if (j && !replay) replay = j;
      } else if (
        hdr.includes("audio/wav") ||
        hdr.includes("audio/mpeg") ||
        hdr.includes("audio/mp3") ||
        hdr.includes("audio/flac") ||
        (body.length >= 12 && body.subarray(0, 4).toString("ascii") === "RIFF") ||
        (body.length >= 3 && body.subarray(0, 3).toString("ascii") === "ID3") ||
        (body.length >= 2 && body[0] === 0xff && (body[1] & 0xe0) === 0xe0)
      ) {
        if (body.length > wav.length) wav = body;
      }
    }
    pos = next;
  }
  if (!wav.length) {
    const riffAt = rawBuf.indexOf(Buffer.from("RIFF", "ascii"));
    if (riffAt >= 0 && rawBuf.subarray(riffAt + 8, riffAt + 12).toString("ascii") === "WAVE") {
      wav = rawBuf.subarray(riffAt);
    }
  }
  return { replay, wav };
}

/* ── ffmpeg 查找与 WAV 预处理 ──────────────────────────────────────────── */

function resolveFfmpegBin(dataDir) {
  try {
    const qaMedia = require("../main-qa-media.js");
    if (qaMedia && typeof qaMedia.resolveFfmpeg === "function") {
      const found = qaMedia.resolveFfmpeg(dataDir);
      if (found && typeof found === "string" && fs.existsSync(found)) return found;
      if (found && typeof found === "object" && found.path && fs.existsSync(found.path)) return found.path;
    }
  } catch {}
  const envFf = String(process.env.FFMPEG_PATH || "").trim();
  if (envFf && fs.existsSync(envFf)) return envFf;
  return process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
}

function runProcess(bin, args, timeoutMs) {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let child = null;
    try {
      child = spawn(bin, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (e) {
      resolve({ code: -1, stdout: "", stderr: String((e && e.message) || e) });
      return;
    }
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {}
    }, timeoutMs || 180000);
    child.stdout.on("data", (d) => (stdout += String(d)));
    child.stderr.on("data", (d) => (stderr += String(d)));
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: String((e && e.message) || e) });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code == null ? -1 : code, stdout, stderr });
    });
  });
}

/**
 * 若输入不是 44.1kHz stereo 16-bit PCM WAV（或需要重采样/从视频抽音轨），用 ffmpeg 转到临时 WAV。
 * 返回 { path, temp: bool, cleanup() }。
 */
async function ensureWavForEngine(inputPath, tmpDir, opts) {
  const o = opts || {};
  const src = path.resolve(String(inputPath || ""));
  if (!src || !fs.existsSync(src)) {
    throw new Error("audio_missing: " + src);
  }
  const sr = Number(o.sampleRate) || 44100;
  const ch = Number(o.channels) || 2;
  const ext = path.extname(src).toLowerCase();
  if (ext === ".wav" && !o.forceTranscode) {
    // 轻量检查 WAV header：若采样率与声道已匹配且为 PCM(1)，直接复用原文件
    try {
      const fd = fs.openSync(src, "r");
      const hdr = Buffer.alloc(44);
      const n = fs.readSync(fd, hdr, 0, 44, 0);
      fs.closeSync(fd);
      if (
        n >= 44 &&
        hdr.subarray(0, 4).toString("ascii") === "RIFF" &&
        hdr.subarray(8, 12).toString("ascii") === "WAVE" &&
        hdr.subarray(12, 16).toString("ascii") === "fmt "
      ) {
        const audioFmt = hdr.readUInt16LE(20);
        const channels = hdr.readUInt16LE(22);
        const sampleRate = hdr.readUInt32LE(24);
        const bits = hdr.readUInt16LE(34);
        if (audioFmt === 1 && channels === ch && sampleRate === sr && bits === 16) {
          return { path: src, temp: false, cleanup: () => {} };
        }
      }
    } catch {}
  }
  fs.mkdirSync(tmpDir, { recursive: true });
  const outWav = path.join(tmpDir, "in-" + Date.now() + "-" + crypto.randomBytes(4).toString("hex") + ".wav");
  const ff = resolveFfmpegBin(o.dataDir);
  const res = await runProcess(
    ff,
    ["-y", "-i", src, "-vn", "-ar", String(sr), "-ac", String(ch), "-c:a", "pcm_s16le", outWav],
    180000,
  );
  if (res.code !== 0 || !fs.existsSync(outWav)) {
    throw new Error("ffmpeg_convert_failed: " + String(res.stderr || "").slice(-300));
  }
  return {
    path: outWav,
    temp: true,
    cleanup: () => {
      try {
        if (fs.existsSync(outWav)) fs.unlinkSync(outWav);
      } catch {}
    },
  };
}

/**
 * 将多条非人声分轨混音合成为伴奏 WAV（当 6 轨模型未直接输出 accompaniment 时）。
 */
async function mixStemsToAccompaniment(stemPaths, outWavPath, dataDir) {
  const inputs = (stemPaths || []).filter((p) => p && fs.existsSync(p));
  if (!inputs.length) return false;
  fs.mkdirSync(path.dirname(outWavPath), { recursive: true });
  if (inputs.length === 1) {
    fs.copyFileSync(inputs[0], outWavPath);
    return true;
  }
  const ff = resolveFfmpegBin(dataDir);
  const args = ["-y"];
  for (const p of inputs) args.push("-i", p);
  args.push(
    "-filter_complex",
    `amix=inputs=${inputs.length}:duration=longest:normalize=0`,
    "-c:a",
    "pcm_s16le",
    outWavPath,
  );
  const res = await runProcess(ff, args, 180000);
  return res.code === 0 && fs.existsSync(outWavPath);
}

/**
 * 生成一段静音/正弦波 16-bit PCM WAV 文件（供安装自检冒烟使用，不依赖外部音频或 ffmpeg）。
 */
function writeTestSineWav(outPath, opts) {
  const o = opts || {};
  const sr = Number(o.sampleRate) || 44100;
  const ch = Number(o.channels) || 2;
  const sec = Number(o.seconds) || 1;
  const freq = Number(o.freq) || 440;
  const samples = Math.max(1, Math.round(sr * sec));
  const dataBytes = samples * ch * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(ch, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * ch * 2, 28);
  buf.writeUInt16LE(ch * 2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(dataBytes, 40);
  let off = 44;
  for (let i = 0; i < samples; i++) {
    const v = Math.round(Math.sin((2 * Math.PI * freq * i) / sr) * 0.25 * 32767);
    for (let c = 0; c < ch; c++) {
      buf.writeInt16LE(v, off);
      off += 2;
    }
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, buf);
  return outPath;
}

/**
 * 解析标准 SMF (.mid) 文件头与音轨/NoteOn 计数摘要（用于音频转 MIDI 节点摘要 JSON 输出）。
 */
function summarizeMidiFile(midiPath) {
  try {
    const buf = fs.readFileSync(midiPath);
    if (buf.length < 14 || buf.subarray(0, 4).toString("ascii") !== "MThd") {
      return { valid: false, bytes: buf.length, tracks: 0, noteEvents: 0 };
    }
    const format = buf.readUInt16BE(8);
    const tracks = buf.readUInt16BE(10);
    const division = buf.readUInt16BE(12);
    let noteOnCount = 0;
    let off = 14;
    while (off + 8 <= buf.length) {
      const id = buf.subarray(off, off + 4).toString("ascii");
      const len = buf.readUInt32BE(off + 4);
      off += 8;
      if (id === "MTrk" && off + len <= buf.length) {
        let p = off;
        const end = off + len;
        let running = 0;
        while (p < end) {
          // skip VLQ delta time
          while (p < end && (buf[p] & 0x80)) p++;
          p++;
          if (p >= end) break;
          let st = buf[p];
          if (st & 0x80) {
            running = st;
            p++;
          } else {
            st = running;
          }
          const type = st & 0xf0;
          if (type === 0x90) {
            if (p + 1 < end && buf[p + 1] > 0) noteOnCount++;
            p += 2;
          } else if (type === 0x80 || type === 0xa0 || type === 0xb0 || type === 0xe0) {
            p += 2;
          } else if (type === 0xc0 || type === 0xd0) {
            p += 1;
          } else if (st === 0xff) {
            if (p + 1 >= end) break;
            p++; // meta type
            let mLen = 0;
            while (p < end) {
              const b = buf[p++];
              mLen = (mLen << 7) | (b & 0x7f);
              if (!(b & 0x80)) break;
            }
            p += mLen;
          } else if (st === 0xf0 || st === 0xf7) {
            let sLen = 0;
            while (p < end) {
              const b = buf[p++];
              sLen = (sLen << 7) | (b & 0x7f);
              if (!(b & 0x80)) break;
            }
            p += sLen;
          } else {
            break;
          }
        }
      }
      off += len;
    }
    return { valid: true, bytes: buf.length, format, tracks, division, noteEvents: noteOnCount };
  } catch (e) {
    return { valid: false, bytes: 0, tracks: 0, noteEvents: 0, error: String((e && e.message) || e) };
  }
}

/* ── 1) acemusic.cpp (am-server.exe) 客户端 ─────────────────────────────── */

async function acemusicHealth(baseUrl, timeoutMs) {
  try {
    const r = await httpRequest(baseUrl, "GET", "/props", { timeoutMs: timeoutMs || 2500 });
    if (r.status !== 200) return { ok: false, status: r.status };
    const j = parseJsonSafe(r.body, {});
    return {
      ok: true,
      sampleRate: j.sample_rate || 48000,
      lm: j.lm || "",
      dit: j.dit || "",
      props: j,
    };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

async function acemusicCancel(baseUrl, jobId) {
  if (!jobId) return { ok: false };
  try {
    const r = await httpRequest(baseUrl, "POST", `/job?id=${encodeURIComponent(jobId)}&cancel=1`, { timeoutMs: 5000 });
    return { ok: r.status >= 200 && r.status < 300, body: parseJsonSafe(r.body, {}) };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

async function acemusicGenerate(baseUrl, params, opts) {
  const o = opts || {};
  const signal = o.signal || { aborted: false };
  const onProgress = typeof o.onProgress === "function" ? o.onProgress : () => {};
  const rawFmt = String(params.outputFormat || "wav16").toLowerCase();
  const normFmt = rawFmt === "wav" ? "wav16" : rawFmt;
  const body = {
    caption: String(params.prompt || params.style || params.caption || "").trim(),
    lyrics: String(params.lyrics || "[instrumental]").trim() || "[instrumental]",
    duration_mode: Number(params.audioDuration || params.duration) > 0 ? "target" : "auto",
    output_format: ["mp3", "wav16", "wav24", "wav32"].includes(normFmt) ? normFmt : "wav16",
  };
  const dur = Number(params.audioDuration || params.duration) || 0;
  if (dur > 0) body.duration = Math.max(0.08, Math.min(600, dur));
  if (Number(params.seed) > 0) body.seed = Math.floor(Number(params.seed));
  if (Number(params.steps) > 0) body.steps = Math.floor(Number(params.steps));
  const rawAbc = String(params.abc || params.score || params.abc_score || "").trim();
  if (rawAbc) {
    const resolved = resolveAbcInput(rawAbc);
    if (resolved.fromMidi) {
      const m = resolved.meta || {};
      onProgress({
        pct: 4,
        message: `Converting MIDI to ABC (${m.voices || 0} voices, ${m.bars || 0} bars)...`,
      });
    }
    if (resolved.abc) body.score = resolved.abc;
  }

  onProgress({ pct: 5, message: "Submitting to acemusic.cpp..." });
  if (signal.aborted) throw new Error("cancelled");
  const sub = await httpRequest(baseUrl, "POST", "/synth", {
    json: body,
    timeoutMs: 30000,
    onReq: o.onReq,
  });
  if (signal.aborted) throw new Error("cancelled");
  if (sub.status < 200 || sub.status >= 300) {
    throw new Error(`acemusic_submit_failed (${sub.status}): ${sub.body.toString("utf8").slice(0, 300)}`);
  }
  const accepted = parseJsonSafe(sub.body, {});
  const jobId = String((accepted && accepted.id) || "").trim();
  if (!jobId) throw new Error("acemusic_missing_job_id");
  if (typeof o.onJobId === "function") o.onJobId(jobId);

  const pollInterval = Number(o.pollMs) || 1200;
  let pollingDone = false;
  const pollLoop = (async () => {
    while (!pollingDone && !signal.aborted) {
      await sleepAbortable(pollInterval, signal);
      if (pollingDone || signal.aborted) break;
      try {
        const stRes = await httpRequest(baseUrl, "GET", `/job?id=${encodeURIComponent(jobId)}`, {
          timeoutMs: 10000,
          onReq: o.onReq,
        });
        if (signal.aborted || pollingDone) break;
        if (stRes.status === 200) {
          const st = parseJsonSafe(stRes.body, {});
          if (st) {
            const pct = Number.isFinite(Number(st.progress))
              ? Math.max(8, Math.min(96, Math.round(Number(st.progress) * (Number(st.progress) <= 1 ? 100 : 1))))
              : undefined;
            onProgress({ pct, status: st.status || "", message: st.stage || st.status || "Generating..." });
            if (st.status === "failed" || st.status === "error") {
              throw new Error("acemusic_job_failed: " + String(st.error || st.message || "unknown"));
            }
            if (st.status === "done" || st.status === "completed" || st.status === "cancelled") break;
          }
        }
      } catch (err) {
        if (signal.aborted) break;
        if (String(err && err.message).startsWith("acemusic_job_failed")) throw err;
      }
    }
  })();

  let streamRes = null;
  let streamErr = null;
  try {
    if (signal.aborted) throw new Error("cancelled");
    streamRes = await httpRequest(baseUrl, "GET", `/job?id=${encodeURIComponent(jobId)}&stream=0`, {
      timeoutMs: Number(o.timeoutMs) || 30 * 60 * 1000,
      onReq: o.onReq,
    });
  } catch (err) {
    streamErr = err;
  } finally {
    pollingDone = true;
  }
  if (signal.aborted) {
    pollLoop.catch(() => {});
    throw new Error("cancelled");
  }
  if (streamErr) {
    pollLoop.catch(() => {});
    throw streamErr;
  }
  await pollLoop;
  if (!streamRes || streamRes.status < 200 || streamRes.status >= 300) {
    throw new Error(`acemusic_stream_failed (${streamRes ? streamRes.status : 0}): ${streamRes ? streamRes.body.toString("utf8").slice(0, 300) : ""}`);
  }
  const { replay, wav } = parseAceMusicStreamPayload(streamRes.headers["content-type"], streamRes.body);
  if (!wav || !wav.length) {
    throw new Error("acemusic_empty_audio");
  }
  const outPath = String(params.outputPath || "");
  if (outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, wav);
  }
  onProgress({ pct: 100, message: "Done" });
  return {
    ok: true,
    jobId,
    path: outPath,
    bytes: wav.length,
    replay: replay || null,
    seed: (replay && replay.seed) || body.seed || 0,
    audioBuffer: outPath ? undefined : wav,
  };
}

/* ── 2) acestep.cpp (ace-server.exe) 客户端 ───────────────────────────── */

async function acestepHealth(baseUrl, timeoutMs) {
  try {
    const r = await httpRequest(baseUrl, "GET", "/health", { timeoutMs: timeoutMs || 2500 });
    if (r.status !== 200) return { ok: false, status: r.status };
    const j = parseJsonSafe(r.body, {});
    return { ok: true, data: j || {} };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

async function acestepEvict(baseUrl) {
  try {
    const r = await httpRequest(baseUrl, "POST", "/evict", { timeoutMs: 10000 });
    const j = parseJsonSafe(r.body, {});
    return { ok: r.status >= 200 && r.status < 300, freedMb: Number((j && j.freed_mb) || 0) };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

async function acestepCancel(baseUrl, jobId) {
  if (!jobId) return { ok: false };
  try {
    const r = await httpRequest(baseUrl, "POST", `/job?id=${encodeURIComponent(jobId)}&cancel=1`, { timeoutMs: 5000 });
    return { ok: r.status >= 200 && r.status < 300, body: parseJsonSafe(r.body, {}) };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

async function acestepGenerate(baseUrl, params, opts) {
  const o = opts || {};
  const signal = o.signal || { aborted: false };
  const onProgress = typeof o.onProgress === "function" ? o.onProgress : () => {};
  const taskType = String(params.taskType || params.task_type || "text2music").trim() || "text2music";
  const rawFmt = String(params.outputFormat || "wav16").toLowerCase();
  const normFmt = rawFmt === "wav" ? "wav16" : rawFmt;
  const reqObj = {
    task_type: taskType,
    caption: String(params.prompt || params.style || params.caption || "").trim(),
    lyrics: String(params.lyrics || "[instrumental]").trim() || "[instrumental]",
    output_format: ["mp3", "wav16", "wav24", "wav32"].includes(normFmt) ? normFmt : "wav16",
  };
  const dur = Number(params.audioDuration || params.duration) || 0;
  if (dur > 0) reqObj.duration = dur;
  if (Number(params.seed) > 0) reqObj.seed = Math.floor(Number(params.seed));
  if (Number(params.steps) > 0) reqObj.inference_steps = Math.floor(Number(params.steps));
  if (Number(params.cfgScale || params.cfg_scale) > 0) reqObj.guidance_scale = Number(params.cfgScale || params.cfg_scale);
  if (params.vocalLanguage) reqObj.vocal_language = String(params.vocalLanguage);
  if (params.repaintStart != null) reqObj.repainting_start = Number(params.repaintStart);
  if (params.repaintEnd != null) reqObj.repainting_end = Number(params.repaintEnd);

  // 可选 LM 阶段（仅 text2music 且显式开启 think）
  if (params.think === true && taskType === "text2music") {
    if (signal.aborted) throw new Error("cancelled");
    onProgress({ pct: 6, message: "Planning with 5Hz LM..." });
    const lmRes = await httpRequest(baseUrl, "POST", "/lm", {
      json: reqObj,
      timeoutMs: 60000,
      onReq: o.onReq,
    });
    if (signal.aborted) throw new Error("cancelled");
    if (lmRes.status >= 200 && lmRes.status < 300) {
      const lmJson = parseJsonSafe(lmRes.body, {});
      const lmJob = String((lmJson && lmJson.id) || "").trim();
      if (lmJob) {
        if (typeof o.onJobId === "function") o.onJobId(lmJob);
        const deadline = Date.now() + 5 * 60 * 1000;
        while (Date.now() < deadline && !signal.aborted) {
          await sleepAbortable(800, signal);
          if (signal.aborted) break;
          const stRes = await httpRequest(baseUrl, "GET", `/job?id=${encodeURIComponent(lmJob)}`, {
            timeoutMs: 10000,
            onReq: o.onReq,
          });
          if (signal.aborted) break;
          const st = parseJsonSafe(stRes.body, {});
          const status = String((st && st.status) || "");
          if (status === "done" || status === "completed") break;
          if (status === "failed" || status === "error") break;
        }
        if (signal.aborted) throw new Error("cancelled");
        const lmOut = await httpRequest(baseUrl, "GET", `/job?id=${encodeURIComponent(lmJob)}&result=1`, {
          timeoutMs: 15000,
          onReq: o.onReq,
        });
        if (signal.aborted) throw new Error("cancelled");
        if (lmOut.status === 200) {
          const parsedLm = parseJsonSafe(lmOut.body, null);
          const merged = Array.isArray(parsedLm) ? parsedLm[0] : parsedLm;
          if (merged && typeof merged === "object") {
            if (merged.audio_codes) reqObj.audio_codes = merged.audio_codes;
            if (!reqObj.lyrics && merged.lyrics) reqObj.lyrics = merged.lyrics;
            if (!reqObj.duration && merged.duration) reqObj.duration = merged.duration;
          }
        }
      }
    }
  }

  onProgress({ pct: 18, message: "Submitting to acestep.cpp..." });
  const srcAudioPath = String(params.sourceAudioPath || "").trim();
  const refAudioPath = String(params.refAudioPath || "").trim();
  const needsMultipart =
    (srcAudioPath && fs.existsSync(srcAudioPath)) || (refAudioPath && fs.existsSync(refAudioPath));

  let sub;
  if (needsMultipart) {
    const parts = [
      {
        name: "request",
        filename: "request.json",
        contentType: "application/json",
        data: Buffer.from(JSON.stringify([reqObj]), "utf8"),
      },
    ];
    if (srcAudioPath && fs.existsSync(srcAudioPath)) {
      parts.push({ name: "audio", filename: path.basename(srcAudioPath), contentType: "audio/wav", data: fs.readFileSync(srcAudioPath) });
    }
    if (refAudioPath && fs.existsSync(refAudioPath)) {
      parts.push({ name: "ref_audio", filename: path.basename(refAudioPath), contentType: "audio/wav", data: fs.readFileSync(refAudioPath) });
    }
    const mp = buildMultipart(parts);
    sub = await httpRequest(baseUrl, "POST", "/synth", {
      headers: { "Content-Type": mp.contentType },
      body: mp.body,
      timeoutMs: 60000,
      onReq: o.onReq,
    });
  } else {
    sub = await httpRequest(baseUrl, "POST", "/synth", { json: [reqObj], timeoutMs: 30000, onReq: o.onReq });
  }
  if (signal.aborted) throw new Error("cancelled");
  if (sub.status < 200 || sub.status >= 300) {
    throw new Error(`acestep_submit_failed (${sub.status}): ${sub.body.toString("utf8").slice(0, 300)}`);
  }
  const accepted = parseJsonSafe(sub.body, {});
  const jobId = String((accepted && accepted.id) || "").trim();
  if (!jobId) throw new Error("acestep_missing_job_id");
  if (typeof o.onJobId === "function") o.onJobId(jobId);

  const pollMs = Number(o.pollMs) || 1000;
  const deadline = Date.now() + (Number(o.timeoutMs) || 30 * 60 * 1000);
  while (Date.now() < deadline) {
    if (signal.aborted) throw new Error("cancelled");
    const stRes = await httpRequest(baseUrl, "GET", `/job?id=${encodeURIComponent(jobId)}`, {
      timeoutMs: 15000,
      onReq: o.onReq,
    });
    if (signal.aborted) throw new Error("cancelled");
    if (stRes.status >= 200 && stRes.status < 300) {
      const st = parseJsonSafe(stRes.body, {});
      const status = String((st && st.status) || "").toLowerCase();
      if (Number.isFinite(Number(st && st.progress))) {
        const pv = Number(st.progress);
        onProgress({ pct: Math.max(20, Math.min(95, Math.round(pv <= 1 ? pv * 100 : pv))), message: st.stage || status });
      } else if (status) {
        onProgress({ message: "acestep.cpp: " + status });
      }
      if (status === "done" || status === "completed" || status === "succeeded") break;
      if (status === "cancelled" || status === "canceled") throw new Error("cancelled");
      if (status === "failed" || status === "error") {
        throw new Error("acestep_job_failed: " + String((st && (st.error || st.message)) || "unknown"));
      }
    }
    await sleepAbortable(pollMs, signal);
  }
  if (signal.aborted) throw new Error("cancelled");
  const outRes = await httpRequest(baseUrl, "GET", `/job?id=${encodeURIComponent(jobId)}&result=1`, {
    timeoutMs: 120000,
    onReq: o.onReq,
  });
  if (signal.aborted) throw new Error("cancelled");
  if (outRes.status < 200 || outRes.status >= 300 || !outRes.body.length) {
    throw new Error(`acestep_result_failed (${outRes.status}): ${outRes.body.toString("utf8").slice(0, 200)}`);
  }
  const { replay, wav } = parseAceMusicStreamPayload(outRes.headers["content-type"], outRes.body);
  if (!wav || !wav.length) {
    throw new Error("acestep_empty_audio");
  }
  const outPath = String(params.outputPath || "");
  if (outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, wav);
  }
  onProgress({ pct: 100, message: "Done" });
  return {
    ok: true,
    jobId,
    path: outPath,
    bytes: wav.length,
    seed: reqObj.seed || 0,
    taskType,
    replay: replay || null,
  };
}

/* ── 3) audio.cpp (audiocpp_server.exe) 客户端 ────────────────────────── */

async function audiocppHealth(baseUrl, timeoutMs) {
  try {
    const r = await httpRequest(baseUrl, "GET", "/health", { timeoutMs: timeoutMs || 2500 });
    if (r.status !== 200) return { ok: false, status: r.status };
    const j = parseJsonSafe(r.body, {});
    return { ok: true, data: j || {} };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

async function audiocppUnloadAll(baseUrl) {
  try {
    const r = await httpRequest(baseUrl, "POST", "/v1/tasks/unload_all_models", { timeoutMs: 15000 });
    const j = parseJsonSafe(r.body, {});
    return { ok: r.status >= 200 && r.status < 300, unloaded: (j && j.unloaded) || [] };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

async function audiocppRunTask(baseUrl, modelId, requestPayload, opts) {
  const o = opts || {};
  const signal = o.signal || { aborted: false };
  if (signal.aborted) throw new Error("cancelled");
  const r = await httpRequest(baseUrl, "POST", "/v1/tasks/run", {
    json: { model: String(modelId), request: requestPayload || {} },
    timeoutMs: Number(o.timeoutMs) || 30 * 60 * 1000,
    onReq: o.onReq,
  });
  if (signal.aborted) throw new Error("cancelled");
  if (r.status < 200 || r.status >= 300) {
    throw new Error(`audiocpp_task_failed (${r.status}): ${r.body.toString("utf8").slice(0, 400)}`);
  }
  const j = parseJsonSafe(r.body, null);
  if (!j || typeof j !== "object") {
    throw new Error("audiocpp_bad_json");
  }
  return j;
}

/**
 * 从 Base64 / data URI / 服务器本地 path 读取 artifact 字节。
 */
function readArtifactBytes(art) {
  if (!art || typeof art !== "object") return null;
  const b64Src =
    typeof art.payload === "string" && art.payload.length
      ? art.payload
      : typeof art.audio === "string" && art.audio.length
        ? art.audio
        : "";
  if (b64Src) {
    const b64 = b64Src.includes(",") ? b64Src.split(",").pop() : b64Src;
    return Buffer.from(b64, "base64");
  }
  if (typeof art.path === "string" && art.path && fs.existsSync(art.path)) {
    return fs.readFileSync(art.path);
  }
  return null;
}

module.exports = {
  httpRequest,
  parseJsonSafe,
  buildMultipart,
  parseAceMusicStreamPayload,
  resolveFfmpegBin,
  ensureWavForEngine,
  mixStemsToAccompaniment,
  writeTestSineWav,
  summarizeMidiFile,
  midiFileToAbc,
  resolveAbcInput,
  acemusicHealth,
  acemusicGenerate,
  acemusicCancel,
  acestepHealth,
  acestepGenerate,
  acestepCancel,
  acestepEvict,
  audiocppHealth,
  audiocppRunTask,
  audiocppUnloadAll,
  readArtifactBytes,
};
