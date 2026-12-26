"use strict";
/* main/media-read.js — 媒体元信息探测与 MCP 只读媒体通道（probe / audio / frames） */
function createMediaReadService({
  fs, nativeImage, fnSubtitle,
}) {
/* ═════ 媒体元信息 / 只读媒体通道 */

let mediaMetaCache = new Map(); /* path|mtime|bytes -> {width,height,durationSec,…} */
async function mediaMetaOf(rawPath) {
  const file = String(rawPath || "").trim();
  if (!file) return { ok: false, path: "", exists: false, error: "缺少媒体路径" };
  let st = null;
  try {
    st = fs.statSync(file);
  } catch (_) {
    st = null;
  }
  const base = {
    ok: true,
    path: file,
    exists: !!st,
    bytes: st ? st.size : 0,
    mtime: st ? Math.floor(st.mtimeMs) : 0,
  };
  if (!st || !st.isFile()) return base;
  const key = file + "|" + base.mtime + "|" + base.bytes;
  const hit = mediaMetaCache.get(key);
  if (hit) return Object.assign(base, hit, { cached: true });
  let extra = {};
  /* 图像先试 nativeImage（读文件头，不解码整张）；不是图像再交 ffprobe。 */
  let isImage = false;
  try {
    const img = nativeImage.createFromPath(file);
    if (img && !img.isEmpty()) {
      const sz = img.getSize();
      extra = { type: "image", width: sz.width || 0, height: sz.height || 0 };
      isImage = true;
    }
  } catch (_) {}
  if (!isImage) {
    let r = null;
    try {
      r = await require("../main-qa-media.js").probeMedia(file, { light: true });
    } catch (err) {
      r = { ok: false, error: String((err && err.message) || err) };
    }
    if (r && r.ok) {
      extra = {
        type: r.hasVideo ? "video" : r.hasAudio ? "audio" : "other",
        durationSec: r.durationSec || 0,
        width: r.width || 0,
        height: r.height || 0,
        fps: r.fps || 0,
        hasAudio: !!r.hasAudio,
        hasVideo: !!r.hasVideo,
        ffmpegSource: r.ffmpegSource || "",
      };
    } else {
      extra = { type: "other", probeError: String((r && r.error) || "探测失败") };
    }
  }
  if (mediaMetaCache.size > 500) mediaMetaCache = new Map();
  mediaMetaCache.set(key, extra);
  return Object.assign(base, extra);
}
/* 画布读取的媒体清册（renderer 一次问一批；只读、只回元信息） */
/* MCP 的 mtnode_media（参数表真源：dsh/gateway/media-read-plugin.mjs）。 */
async function mcpMediaRead(action, params) {
  const p = params && typeof params === "object" ? params : {};
  const pathIn = String(p.path || "").trim();
  const act = String(action || "probe").trim();
  try {
    if (!pathIn) return { ok: false, error: "缺少 path（本机媒体文件绝对路径；画布上的路径见 canvas_get 的 media.files）" };
    if (act === "probe") return await mediaMetaOf(pathIn);
    if (act === "audio") {
      const r = await fnSubtitle({
        file: pathIn,
        language: p.language,
        maxChars: p.maxChars,
        maxDurationSec: p.maxDurationSec,
        allowLarge: p.allowLarge === true,
      });
      if (!r || r.ok === false) return { ok: false, error: String((r && r.error) || "转写失败"), file: pathIn };
      const cues = Array.isArray(r.cues) ? r.cues : [];
      return Object.assign({}, r, { text: cues.map((c) => String(c.text || "")).join("\n") });
    }
    if (act === "frames") {
      const qa = require("../main-qa-media.js");
      const meta = await mediaMetaOf(pathIn);
      if (!meta.exists) return { ok: false, error: "文件不存在：" + pathIn };
      const times = Array.isArray(p.times) && p.times.length
        ? p.times.map((x) => Number(x)).filter((t) => t >= 0)
        : qa.timePoints(Number(meta.durationSec) || 0, p.count).times;
      const r = await qa.extractFrames({ path: pathIn, times: times, shotId: "mcp-media" });
      if (!r || r.ok === false) return { ok: false, error: String((r && r.error) || "抽帧失败"), file: pathIn };
      return {
        ok: true,
        file: pathIn,
        durationSec: meta.durationSec || 0,
        dir: r.dir,
        frames: r.frames,
        hint: "每帧都是一个本机 PNG 绝对路径：要看画面内容就把路径交给 mtnode_vision（question 写你要看什么）。",
      };
    }
    return { ok: false, error: "未知 action：" + act + "（probe / audio / frames）" };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

/* 图像后端清单（主窗口渲染层用）：函数节点头部「图像后端」按钮列候选 / 把参考图能力写清楚。
    与应用窗口的 apps:hostImageModels 同一份清单，只是没有「该应用选的是哪只」这一层。 */
  return { mediaMetaOf, mcpMediaRead, readImagePromptMeta: (p) => readImagePromptMeta(p, fs) };
}

/* 读取图片内嵌生成提示词（PNG tEXt/iTXt/zTXt: ComfyUI / A1111 / 通用描述 + 同名 .txt 侧车文件） */
const pathMod = require("path");
const zlibMod = require("zlib");

function parseA1111Params(raw) {
  const txt = String(raw || "").trim();
  if (!txt) return null;
  let positive = txt;
  let negative = "";
  let params = "";
  let model = "";
  const negIdx = txt.indexOf("Negative prompt:");
  const stepsMatch = /\nSteps:\s*\d+/i.exec(txt);
  if (negIdx >= 0) {
    positive = txt.slice(0, negIdx).trim();
    const afterNeg = txt.slice(negIdx + "Negative prompt:".length);
    const sm = /\nSteps:\s*\d+/i.exec(afterNeg);
    if (sm) {
      negative = afterNeg.slice(0, sm.index).trim();
      params = afterNeg.slice(sm.index + 1).trim();
    } else {
      negative = afterNeg.trim();
    }
  } else if (stepsMatch) {
    positive = txt.slice(0, stepsMatch.index).trim();
    params = txt.slice(stepsMatch.index + 1).trim();
  }
  if (params) {
    const mm = /Model:\s*([^,\n]+)/i.exec(params);
    if (mm) model = mm[1].trim();
  }
  if (!positive && !negative) return null;
  return { prompt: positive, negativePrompt: negative, model, params, source: "A1111 元数据" };
}

function parseComfyPromptJson(raw) {
  let obj = null;
  try { obj = JSON.parse(String(raw || "")); } catch (_) { return null; }
  if (!obj || typeof obj !== "object") return null;
  const posParts = [];
  const negParts = [];
  let model = "";
  for (const key of Object.keys(obj)) {
    const node = obj[key];
    if (!node || typeof node !== "object") continue;
    const ct = String(node.class_type || "");
    const title = String((node._meta && node._meta.title) || "");
    const inputs = node.inputs && typeof node.inputs === "object" ? node.inputs : {};
    if (!model) {
      const mVal = inputs.ckpt_name || inputs.unet_name || inputs.model_name || "";
      if (typeof mVal === "string" && mVal.trim()) model = mVal.trim();
    }
    const isTextNode = /CLIPTextEncode|TextEncode|Prompt|StringMultiline|Text\s*$/i.test(ct) || /prompt|提示词/i.test(title);
    if (!isTextNode) continue;
    const tVal = typeof inputs.text === "string" ? inputs.text
      : typeof inputs.prompt === "string" ? inputs.prompt
        : typeof inputs.value === "string" ? inputs.value
          : typeof inputs.string === "string" ? inputs.string : "";
    const clean = tVal.trim();
    if (!clean) continue;
    if (/negative|反向|负面/i.test(ct + " " + title)) {
      if (!negParts.includes(clean)) negParts.push(clean);
    } else {
      if (!posParts.includes(clean)) posParts.push(clean);
    }
  }
  if (!posParts.length && !negParts.length) return null;
  return {
    prompt: posParts.join("\n"),
    negativePrompt: negParts.join("\n"),
    model,
    params: "",
    source: "ComfyUI 元数据",
  };
}

function readPngTextChunks(buf) {
  const chunks = [];
  if (!Buffer.isBuffer(buf) || buf.length < 16) return chunks;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (!buf.subarray(0, 8).equals(sig)) return chunks;
  let off = 8;
  while (off + 12 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("ascii", off + 4, off + 8);
    if (type === "IDAT" || type === "IEND") break;
    const start = off + 8;
    const end = start + len;
    if (end > buf.length) break;
    const data = buf.subarray(start, end);
    try {
      if (type === "tEXt") {
        const nul = data.indexOf(0);
        if (nul > 0) {
          chunks.push({ keyword: data.toString("latin1", 0, nul), text: data.toString("utf8", nul + 1) });
        }
      } else if (type === "iTXt") {
        const nul1 = data.indexOf(0);
        if (nul1 > 0 && nul1 + 2 < data.length) {
          const keyword = data.toString("latin1", 0, nul1);
          const compFlag = data[nul1 + 1];
          const nul2 = data.indexOf(0, nul1 + 3);
          const nul3 = nul2 >= 0 ? data.indexOf(0, nul2 + 1) : -1;
          if (nul3 >= 0) {
            const payload = data.subarray(nul3 + 1);
            const text = compFlag === 1 ? zlibMod.inflateSync(payload).toString("utf8") : payload.toString("utf8");
            chunks.push({ keyword, text });
          }
        }
      } else if (type === "zTXt") {
        const nul = data.indexOf(0);
        if (nul > 0 && nul + 2 < data.length) {
          const keyword = data.toString("latin1", 0, nul);
          const text = zlibMod.inflateSync(data.subarray(nul + 2)).toString("utf8");
          chunks.push({ keyword, text });
        }
      }
    } catch (_) {}
    off = end + 4;
  }
  return chunks;
}

function readImagePromptMeta(rawPath, fsImpl) {
  const fsUse = fsImpl || require("fs");
  const file = String(rawPath || "").trim();
  if (!file) return { ok: false, hasPrompt: false, prompt: "", negativePrompt: "", model: "", params: "", source: "" };
  let st = null;
  try { st = fsUse.statSync(file); } catch (_) { st = null; }
  if (!st || !st.isFile()) return { ok: false, hasPrompt: false, prompt: "", negativePrompt: "", model: "", params: "", source: "" };

  const ext = pathMod.extname(file).toLowerCase();
  if (ext === ".png") {
    let fd = -1;
    try {
      const cap = Math.min(st.size, 512 * 1024);
      const buf = Buffer.allocUnsafe(cap);
      fd = fsUse.openSync(file, "r");
      const bytesRead = fsUse.readSync(fd, buf, 0, cap, 0);
      const slice = bytesRead < cap ? buf.subarray(0, bytesRead) : buf;
      const chunks = readPngTextChunks(slice);
      for (const ch of chunks) {
        if (/^parameters$/i.test(ch.keyword)) {
          const parsed = parseA1111Params(ch.text);
          if (parsed) return Object.assign({ ok: true, hasPrompt: true }, parsed);
        }
      }
      for (const ch of chunks) {
        if (/^prompt$/i.test(ch.keyword)) {
          const parsed = parseComfyPromptJson(ch.text);
          if (parsed) return Object.assign({ ok: true, hasPrompt: true }, parsed);
          if (String(ch.text || "").trim()) {
            return { ok: true, hasPrompt: true, prompt: String(ch.text).trim(), negativePrompt: "", model: "", params: "", source: "PNG 元数据" };
          }
        }
      }
      for (const ch of chunks) {
        if (/^(mt_prompt|description|comment|usercomment)$/i.test(ch.keyword) && String(ch.text || "").trim()) {
          return { ok: true, hasPrompt: true, prompt: String(ch.text).trim(), negativePrompt: "", model: "", params: "", source: "PNG 元数据" };
        }
      }
    } catch (_) {} finally {
      if (fd >= 0) { try { fsUse.closeSync(fd); } catch (_) {} }
    }
  }

  // 同名侧车 .txt / .prompt.txt 兜底
  const dir = pathMod.dirname(file);
  const stem = pathMod.basename(file, pathMod.extname(file));
  for (const cand of [pathMod.join(dir, stem + ".prompt.txt"), pathMod.join(dir, stem + ".txt")]) {
    try {
      const cst = fsUse.statSync(cand);
      if (cst && cst.isFile() && cst.size > 0 && cst.size <= 32768) {
        const txt = fsUse.readFileSync(cand, "utf8").trim();
        if (txt) {
          return { ok: true, hasPrompt: true, prompt: txt, negativePrompt: "", model: "", params: "", source: pathMod.basename(cand) };
        }
      }
    } catch (_) {}
  }

  return { ok: true, hasPrompt: false, prompt: "", negativePrompt: "", model: "", params: "", source: "" };
}

module.exports = { createMediaReadService, readImagePromptMeta };
