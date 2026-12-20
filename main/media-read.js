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
  return { mediaMetaOf, mcpMediaRead };
}
module.exports = { createMediaReadService };
