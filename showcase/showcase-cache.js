"use strict";
/**
 * MTNode 展示区 — 本地 P2P 内容寻址缓存与 LRU 淘汰引擎（showcase/showcase-cache.js）。
 *
 * 严格约束：
 *   · 数据目录必须落在 getDataDir() 下的 showcase-cache/（绝不写应用安装目录）；
 *   · blobs/<sha256> 按内容哈希寻址，写盘校验 SHA-256，校验通过原子重命名；
 *   · 非 pinned 缓存超过 maxBytes 时按 lastAccessAt 升序 LRU 自动淘汰并返回 removedHashes；
 *   · 自己发布的作品与守护种子拉取的条目置 pinned: true，不被 LRU 自动淘汰。
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DEFAULT_MAX_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB
const MIN_MAX_BYTES = 100 * 1024 * 1024; // 100 MiB
const DEFAULT_PIECE_BYTES = 256 * 1024; // 256 KiB 分片
const PARTIAL_EXPIRE_MS = 7 * 24 * 3600 * 1000; // 断点文件保留 7 天

const MIME_BY_EXT = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mkv": "video/x-matroska",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".flac": "audio/flac",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
};

const EXT_BY_MIME = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/webp": ".webp",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/quicktime": ".mov",
  "audio/wav": ".wav",
  "audio/mpeg": ".mp3",
  "audio/flac": ".flac",
  "audio/ogg": ".ogg",
  "audio/mp4": ".m4a",
};

function isValidSha256(h) {
  return typeof h === "string" && /^[a-f0-9]{64}$/i.test(h);
}

function inferMime(filePath, fallback = "application/octet-stream") {
  const ext = path.extname(String(filePath || "")).toLowerCase();
  return MIME_BY_EXT[ext] || fallback;
}

function inferKindFromMime(mime) {
  const m = String(mime || "").toLowerCase();
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("audio/")) return "audio";
  return "file";
}

function hashFileStream(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    let size = 0;
    const rs = fs.createReadStream(filePath);
    rs.on("data", (ch) => {
      size += ch.length;
      hash.update(ch);
    });
    rs.on("error", reject);
    rs.on("end", () => resolve({ sha256: hash.digest("hex"), size }));
  });
}

function createShowcaseCache(opts = {}) {
  const getDataDir = typeof opts.getDataDir === "function" ? opts.getDataDir : () => String(opts.dataDir || ".");
  const tryNativeImage = typeof opts.tryNativeImage === "function" ? opts.tryNativeImage : null;

  function rootDir() {
    return path.join(String(getDataDir() || "."), "showcase-cache");
  }
  function blobsDir() {
    return path.join(rootDir(), "blobs");
  }
  function thumbsDir() {
    return path.join(rootDir(), "thumbs");
  }
  function tmpDir() {
    return path.join(rootDir(), "tmp");
  }
  function partialsDir() {
    return path.join(rootDir(), "partials");
  }
  function indexPath() {
    return path.join(rootDir(), "index.json");
  }

  let index = null;

  function loadIndex() {
    if (index) return index;
    const p = indexPath();
    let parsed = null;
    try {
      if (fs.existsSync(p)) parsed = JSON.parse(fs.readFileSync(p, "utf8"));
    } catch {}
    index = {
      peerId: (parsed && typeof parsed.peerId === "string" && /^[A-Za-z0-9_-]{6,64}$/.test(parsed.peerId))
        ? parsed.peerId
        : "sc_" + crypto.randomBytes(8).toString("hex"),
      maxBytes: Math.max(MIN_MAX_BYTES, Number(parsed && parsed.maxBytes) || DEFAULT_MAX_BYTES),
      maxUploadKBps: Math.max(0, Number(parsed && parsed.maxUploadKBps) || 0),
      superSeeder: !!(parsed && parsed.superSeeder),
      autoSeed: parsed && parsed.autoSeed !== undefined ? !!parsed.autoSeed : true,
      dismissedHashes: Array.isArray(parsed && parsed.dismissedHashes)
        ? parsed.dismissedHashes.filter((h) => isValidSha256(h)).slice(-500)
        : [],
      blobs: (parsed && parsed.blobs && typeof parsed.blobs === "object") ? parsed.blobs : {},
    };
    return index;
  }

  function saveIndex() {
    const idx = loadIndex();
    const dir = rootDir();
    fs.mkdirSync(dir, { recursive: true });
    const target = indexPath();
    const tmp = target + ".tmp." + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(idx, null, 2), "utf8");
    fs.renameSync(tmp, target);
  }

  function blobPathFor(sha256, extHint) {
    const h = String(sha256 || "").trim().toLowerCase();
    if (!isValidSha256(h)) return "";
    const idx = loadIndex();
    const entry = idx.blobs[h];
    const ext = (entry && entry.ext) || extHint || "";
    const withExt = path.join(blobsDir(), h + ext);
    if (fs.existsSync(withExt)) return withExt;
    const bare = path.join(blobsDir(), h);
    if (fs.existsSync(bare)) return bare;
    // 查找任意扩展名匹配
    try {
      if (fs.existsSync(blobsDir())) {
        const hit = fs.readdirSync(blobsDir()).find((f) => f === h || f.startsWith(h + "."));
        if (hit) return path.join(blobsDir(), hit);
      }
    } catch {}
    return withExt;
  }

  function hasBlob(sha256) {
    const h = String(sha256 || "").trim().toLowerCase();
    if (!isValidSha256(h)) return false;
    const p = blobPathFor(h);
    return !!(p && fs.existsSync(p));
  }

  function getBlobPath(sha256) {
    const h = String(sha256 || "").trim().toLowerCase();
    if (!isValidSha256(h)) return "";
    const idx = loadIndex();
    const p = blobPathFor(h);
    if (!p || !fs.existsSync(p)) {
      if (idx.blobs[h]) {
        delete idx.blobs[h];
        saveIndex();
      }
      return "";
    }
    if (idx.blobs[h]) {
      idx.blobs[h].lastAccessAt = Date.now();
      saveIndex();
    }
    return p;
  }

  function listHashes() {
    const idx = loadIndex();
    const out = [];
    let changed = false;
    for (const h of Object.keys(idx.blobs)) {
      if (hasBlob(h)) out.push(h);
      else {
        delete idx.blobs[h];
        changed = true;
      }
    }
    if (changed) saveIndex();
    return out;
  }

  function evictIfNeeded() {
    const idx = loadIndex();
    let total = 0;
    const unpinned = [];
    for (const [h, info] of Object.entries(idx.blobs)) {
      const sz = Math.max(0, Number(info && info.size) || 0);
      total += sz;
      if (!info || !info.pinned) {
        unpinned.push({ hash: h, size: sz, lastAccessAt: Number(info && info.lastAccessAt) || 0 });
      }
    }
    if (total <= idx.maxBytes) return [];
    unpinned.sort((a, b) => a.lastAccessAt - b.lastAccessAt);
    const removed = [];
    for (const item of unpinned) {
      if (total <= idx.maxBytes) break;
      const bp = blobPathFor(item.hash);
      try { if (bp && fs.existsSync(bp)) fs.unlinkSync(bp); } catch {}
      delete idx.blobs[item.hash];
      total -= item.size;
      removed.push(item.hash);
    }
    if (removed.length) saveIndex();
    return removed;
  }

  async function commitTempBlob(tempFilePath, meta = {}) {
    const expected = String(meta.sha256 || "").trim().toLowerCase();
    if (!isValidSha256(expected)) {
      try { if (fs.existsSync(tempFilePath)) fs.unlinkSync(tempFilePath); } catch {}
      throw new Error("invalid_sha256");
    }
    const { sha256, size } = await hashFileStream(tempFilePath);
    if (sha256 !== expected) {
      try { if (fs.existsSync(tempFilePath)) fs.unlinkSync(tempFilePath); } catch {}
      throw new Error("sha256_mismatch");
    }
    fs.mkdirSync(blobsDir(), { recursive: true });
    const mime = String(meta.mime || inferMime(meta.name || "")).trim();
    const ext = EXT_BY_MIME[mime] || path.extname(String(meta.name || "")) || "";
    const finalPath = path.join(blobsDir(), expected + ext);
    if (!fs.existsSync(finalPath)) {
      try {
        fs.renameSync(tempFilePath, finalPath);
      } catch {
        fs.copyFileSync(tempFilePath, finalPath);
        try { fs.unlinkSync(tempFilePath); } catch {}
      }
    } else {
      try { fs.unlinkSync(tempFilePath); } catch {}
    }

    const idx = loadIndex();
    const prev = idx.blobs[expected];
    const now = Date.now();
    idx.blobs[expected] = {
      size,
      name: String(meta.name || (prev && prev.name) || expected),
      mime,
      ext,
      origin: (prev && prev.origin === "upload") ? "upload" : "download",
      pinned: !!(meta.pinned || (prev && prev.pinned)),
      itemId: String(meta.itemId || (prev && prev.itemId) || ""),
      createdAt: (prev && prev.createdAt) || now,
      lastAccessAt: now,
    };
    if (Array.isArray(idx.dismissedHashes) && idx.dismissedHashes.includes(expected)) {
      idx.dismissedHashes = idx.dismissedHashes.filter((x) => x !== expected);
    }
    saveIndex();
    removePartial(expected);
    const evicted = evictIfNeeded();
    return { sha256, size, path: finalPath, evicted };
  }

  async function commitLocalFileToCache(srcPath, meta = {}) {
    if (!srcPath || !fs.existsSync(srcPath)) throw new Error("source_file_missing");
    const { sha256, size } = await hashFileStream(srcPath);
    const mime = String(meta.mime || inferMime(srcPath)).trim();
    const name = String(meta.name || path.basename(srcPath));
    const ext = EXT_BY_MIME[mime] || path.extname(srcPath) || "";
    fs.mkdirSync(blobsDir(), { recursive: true });
    const finalPath = path.join(blobsDir(), sha256 + ext);
    if (!fs.existsSync(finalPath)) {
      fs.copyFileSync(srcPath, finalPath);
    }
    const idx = loadIndex();
    const prev = idx.blobs[sha256];
    const now = Date.now();
    idx.blobs[sha256] = {
      size,
      name,
      mime,
      ext,
      origin: meta.origin || (meta.pinned === false ? "download" : "upload"),
      pinned: meta.pinned !== undefined ? !!meta.pinned : (prev ? !!prev.pinned : true),
      itemId: String(meta.itemId || (prev && prev.itemId) || ""),
      createdAt: (prev && prev.createdAt) || now,
      lastAccessAt: now,
    };
    saveIndex();
    const evicted = evictIfNeeded();
    return {
      sha256,
      size,
      mime,
      name,
      kind: inferKindFromMime(mime),
      path: finalPath,
      evicted,
    };
  }

  function makeImageThumbBase64(srcPath) {
    try {
      if (!tryNativeImage) return null;
      const ni = tryNativeImage();
      if (!ni || typeof ni.createFromPath !== "function") return null;
      const img = ni.createFromPath(srcPath);
      if (!img || img.isEmpty()) return null;
      const sz = img.getSize();
      const maxEdge = 480;
      let outImg = img;
      if (sz.width > maxEdge || sz.height > maxEdge) {
        const scale = maxEdge / Math.max(sz.width, sz.height);
        outImg = img.resize({
          width: Math.max(1, Math.round(sz.width * scale)),
          height: Math.max(1, Math.round(sz.height * scale)),
          quality: "good",
        });
      }
      const jpg = outImg.toJPEG(74);
      if (jpg && jpg.length > 0 && jpg.length <= 480 * 1024) {
        return { thumbBase64: jpg.toString("base64"), thumbMime: "image/jpeg" };
      }
      const smaller = outImg.resize({ width: 320, quality: "good" });
      const jpg2 = smaller.toJPEG(62);
      if (jpg2 && jpg2.length > 0) {
        return { thumbBase64: jpg2.toString("base64"), thumbMime: "image/jpeg" };
      }
    } catch {}
    return null;
  }

  async function stageLocalFile(srcPath, role = "output") {
    if (!srcPath || !fs.existsSync(srcPath)) return { ok: false, error: "文件不存在：" + String(srcPath || "") };
    const { sha256, size } = await hashFileStream(srcPath);
    const mime = inferMime(srcPath);
    const kind = inferKindFromMime(mime);
    const out = {
      ok: true,
      file: {
        role: role === "ref" ? "ref" : "output",
        kind,
        name: path.basename(srcPath),
        mime,
        size,
        sha256,
        localPath: srcPath,
      },
    };
    if (role === "output" && kind === "image") {
      const th = makeImageThumbBase64(srcPath);
      if (th) {
        out.thumbBase64 = th.thumbBase64;
        out.thumbMime = th.thumbMime;
      }
    }
    return out;
  }

  function saveThumbCache(itemId, buf, ext = ".webp") {
    if (!itemId || !buf || !buf.length) return "";
    fs.mkdirSync(thumbsDir(), { recursive: true });
    const safeId = String(itemId).replace(/[^A-Za-z0-9._-]/g, "_");
    const safeExt = ext.startsWith(".") ? ext : "." + ext;
    const fp = path.join(thumbsDir(), safeId + safeExt);
    fs.writeFileSync(fp, buf);
    return fp;
  }

  function getCachedThumbPath(itemId) {
    const safeId = String(itemId || "").replace(/[^A-Za-z0-9._-]/g, "_");
    if (!safeId) return "";
    for (const ext of [".webp", ".jpg", ".jpeg", ".png"]) {
      const fp = path.join(thumbsDir(), safeId + ext);
      if (fs.existsSync(fp)) return fp;
    }
    return "";
  }

  function makeTempFilePath(tag) {
    fs.mkdirSync(tmpDir(), { recursive: true });
    return path.join(tmpDir(), `${String(tag || "dl")}_${Date.now()}_${crypto.randomBytes(4).toString("hex")}.part`);
  }

  function getStats() {
    const idx = loadIndex();
    let totalBytes = 0;
    let pinnedBytes = 0;
    let blobCount = 0;
    let pinnedCount = 0;
    for (const [h, info] of Object.entries(idx.blobs)) {
      if (!hasBlob(h)) continue;
      const sz = Math.max(0, Number(info && info.size) || 0);
      totalBytes += sz;
      blobCount++;
      if (info && info.pinned) {
        pinnedBytes += sz;
        pinnedCount++;
      }
    }
    return {
      peerId: idx.peerId,
      cacheDir: rootDir(),
      maxBytes: idx.maxBytes,
      maxUploadKBps: idx.maxUploadKBps,
      superSeeder: !!idx.superSeeder,
      autoSeed: !!idx.autoSeed,
      totalBytes,
      pinnedBytes,
      blobCount,
      pinnedCount,
    };
  }

  function setConfig(patch = {}) {
    const idx = loadIndex();
    if (patch.maxBytes != null) {
      idx.maxBytes = Math.max(MIN_MAX_BYTES, Number(patch.maxBytes) || DEFAULT_MAX_BYTES);
    }
    if (patch.maxUploadKBps != null) {
      idx.maxUploadKBps = Math.max(0, Number(patch.maxUploadKBps) || 0);
    }
    if (patch.superSeeder !== undefined) idx.superSeeder = !!patch.superSeeder;
    if (patch.autoSeed !== undefined) idx.autoSeed = !!patch.autoSeed;
    saveIndex();
    const evicted = evictIfNeeded();
    return { stats: getStats(), evicted };
  }

  function clearCache(optsClear = {}) {
    const includePinned = !!optsClear.includePinned;
    const idx = loadIndex();
    const removed = [];
    for (const [h, info] of Object.entries(idx.blobs)) {
      if (!includePinned && info && info.pinned) continue;
      const bp = blobPathFor(h);
      try { if (bp && fs.existsSync(bp)) fs.unlinkSync(bp); } catch {}
      delete idx.blobs[h];
      removed.push(h);
    }
    saveIndex();
    return { removed, stats: getStats() };
  }

  function getBlobInfo(sha256) {
    const h = String(sha256 || "").trim().toLowerCase();
    if (!isValidSha256(h)) return null;
    const idx = loadIndex();
    const bp = blobPathFor(h);
    const exists = !!(bp && fs.existsSync(bp));
    if (!exists) return null;
    const info = idx.blobs[h] || null;
    let size = Number(info && info.size) || 0;
    if (!size) {
      try { size = fs.statSync(bp).size || 0; } catch {}
    }
    const pinned = !!(info && info.pinned);
    const origin = (info && info.origin) ? info.origin : (pinned ? "upload" : "download");
    return { exists: true, path: bp, size, pinned, origin };
  }

  function isDismissed(sha256) {
    const h = String(sha256 || "").trim().toLowerCase();
    if (!isValidSha256(h)) return false;
    const idx = loadIndex();
    return Array.isArray(idx.dismissedHashes) && idx.dismissedHashes.includes(h);
  }

  function removeBlobs(hashes, optsRemove = {}) {
    const skipOwnUpload = optsRemove.skipOwnUpload !== false;
    const idx = loadIndex();
    if (!Array.isArray(idx.dismissedHashes)) idx.dismissedHashes = [];
    const list = Array.isArray(hashes) ? hashes : [hashes];
    const removed = [];
    let changed = false;
    for (const rawH of list) {
      const h = String(rawH || "").trim().toLowerCase();
      if (!isValidSha256(h)) continue;
      const info = idx.blobs[h];
      const inferredOrigin = (info && info.origin) ? info.origin : (info && info.pinned ? "upload" : "download");
      if (skipOwnUpload && info && inferredOrigin === "upload") continue;
      const bp = blobPathFor(h);
      if (bp && fs.existsSync(bp)) {
        try {
          fs.rmSync(bp, { force: true, maxRetries: 3, retryDelay: 40 });
        } catch {
          try { fs.unlinkSync(bp); } catch {}
        }
      }
      if (idx.blobs[h]) {
        delete idx.blobs[h];
        changed = true;
      }
      if (!idx.dismissedHashes.includes(h)) {
        idx.dismissedHashes.push(h);
        if (idx.dismissedHashes.length > 500) {
          idx.dismissedHashes = idx.dismissedHashes.slice(-500);
        }
        changed = true;
      }
      removed.push(h);
    }
    if (changed) saveIndex();
    return { removed, stats: getStats() };
  }

  function partialPathsFor(sha256) {
    const h = String(sha256 || "").trim().toLowerCase();
    if (!isValidSha256(h)) return { partPath: "", metaPath: "" };
    return {
      partPath: path.join(partialsDir(), h + ".part"),
      metaPath: path.join(partialsDir(), h + ".part.json"),
    };
  }

  function calcPieceLength(size, pieceSize, pieceIndex) {
    const start = pieceIndex * pieceSize;
    if (start >= size) return 0;
    return Math.min(pieceSize, size - start);
  }

  function calcCompletedBytesFromDone(size, pieceSize, totalPieces, doneSet) {
    let bytes = 0;
    for (const idx of doneSet) {
      if (idx >= 0 && idx < totalPieces) {
        bytes += calcPieceLength(size, pieceSize, idx);
      }
    }
    return bytes;
  }

  function readPartialMeta(sha256) {
    const { partPath, metaPath } = partialPathsFor(sha256);
    if (!partPath || !fs.existsSync(metaPath) || !fs.existsSync(partPath)) return null;
    try {
      const m = JSON.parse(fs.readFileSync(metaPath, "utf8"));
      if (!m || String(m.sha256 || "").toLowerCase() !== String(sha256).toLowerCase()) return null;
      const size = Math.max(0, Number(m.size) || 0);
      const pieceSize = Math.max(16 * 1024, Number(m.pieceSize) || DEFAULT_PIECE_BYTES);
      if (size <= 0) return null;
      const st = fs.statSync(partPath);
      if (st.size < size) return null;
      const totalPieces = Math.max(1, Math.ceil(size / pieceSize));
      const doneSet = new Set();
      if (Array.isArray(m.donePieces)) {
        for (const x of m.donePieces) {
          const idx = Number(x);
          if (Number.isInteger(idx) && idx >= 0 && idx < totalPieces) doneSet.add(idx);
        }
      }
      const completedBytes = calcCompletedBytesFromDone(size, pieceSize, totalPieces, doneSet);
      return { size, pieceSize, totalPieces, doneSet, completedBytes, partPath, metaPath, updatedAt: Number(m.updatedAt) || st.mtimeMs };
    } catch {
      return null;
    }
  }

  function writePartialMetaAtomic(partial) {
    if (!partial || !partial.metaPath) return;
    const dir = path.dirname(partial.metaPath);
    fs.mkdirSync(dir, { recursive: true });
    const payload = {
      sha256: partial.sha256,
      size: partial.size,
      pieceSize: partial.pieceSize,
      totalPieces: partial.totalPieces,
      name: partial.name || "",
      mime: partial.mime || "",
      itemId: partial.itemId || "",
      donePieces: Array.from(partial.doneSet).sort((a, b) => a - b),
      updatedAt: Date.now(),
    };
    const tmpMeta = partial.metaPath + ".tmp." + process.pid;
    fs.writeFileSync(tmpMeta, JSON.stringify(payload), "utf8");
    fs.renameSync(tmpMeta, partial.metaPath);
  }

  function openPartial(sha256, meta = {}) {
    const h = String(sha256 || "").trim().toLowerCase();
    if (!isValidSha256(h)) throw new Error("invalid_sha256");
    const size = Math.max(0, Number(meta.size) || 0);
    if (size <= 0) throw new Error("invalid_partial_size");
    const pieceSize = Math.max(16 * 1024, Number(meta.pieceSize) || DEFAULT_PIECE_BYTES);
    const totalPieces = Math.max(1, Math.ceil(size / pieceSize));
    const { partPath, metaPath } = partialPathsFor(h);
    fs.mkdirSync(partialsDir(), { recursive: true });

    let doneSet = new Set();
    const prev = readPartialMeta(h);
    if (prev && prev.size === size && prev.pieceSize === pieceSize) {
      doneSet = prev.doneSet;
    } else {
      const wfd = fs.openSync(partPath, "w+");
      try {
        fs.ftruncateSync(wfd, size);
      } finally {
        fs.closeSync(wfd);
      }
    }

    const fd = fs.openSync(partPath, "r+");
    const partial = {
      sha256: h,
      size,
      pieceSize,
      totalPieces,
      name: String(meta.name || ""),
      mime: String(meta.mime || ""),
      itemId: String(meta.itemId || ""),
      partPath,
      metaPath,
      fd,
      closed: false,
      doneSet,
      completedBytes: calcCompletedBytesFromDone(size, pieceSize, totalPieces, doneSet),
      dirtyCount: 0,
      lastFlushAt: Date.now(),
      flushMeta(force = false) {
        if (!force && partial.dirtyCount === 0) return;
        partial.dirtyCount = 0;
        partial.lastFlushAt = Date.now();
        writePartialMetaAtomic(partial);
      },
      close() {
        if (partial.closed) return;
        partial.closed = true;
        try { partial.flushMeta(true); } catch {}
        try { fs.closeSync(partial.fd); } catch {}
      },
    };
    writePartialMetaAtomic(partial);
    return partial;
  }

  function writePartialPiece(partial, pieceIndex, buf) {
    if (!partial || partial.closed) throw new Error("partial_closed");
    const idx = Number(pieceIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx >= partial.totalPieces) {
      throw new Error("invalid_piece_index");
    }
    const expectedLen = calcPieceLength(partial.size, partial.pieceSize, idx);
    if (!Buffer.isBuffer(buf) || buf.length !== expectedLen) {
      throw new Error(`piece_length_mismatch:${buf ? buf.length : 0}/${expectedLen}`);
    }
    if (partial.doneSet.has(idx)) {
      return { duplicate: true, completedBytes: partial.completedBytes };
    }
    const offset = idx * partial.pieceSize;
    let written = 0;
    while (written < buf.length) {
      written += fs.writeSync(partial.fd, buf, written, buf.length - written, offset + written);
    }
    partial.doneSet.add(idx);
    partial.completedBytes += buf.length;
    partial.dirtyCount++;
    const now = Date.now();
    if (partial.dirtyCount >= 4 || now - partial.lastFlushAt >= 400) {
      partial.flushMeta(true);
    }
    return { duplicate: false, completedBytes: partial.completedBytes };
  }

  function getPartialProgress(sha256) {
    const m = readPartialMeta(sha256);
    if (!m) return null;
    return {
      got: m.completedBytes,
      total: m.size,
      pieceSize: m.pieceSize,
      donePieces: m.doneSet.size,
      totalPieces: m.totalPieces,
    };
  }

  function removePartial(sha256) {
    const { partPath, metaPath } = partialPathsFor(sha256);
    try { if (partPath && fs.existsSync(partPath)) fs.unlinkSync(partPath); } catch {}
    try { if (metaPath && fs.existsSync(metaPath)) fs.unlinkSync(metaPath); } catch {}
  }

  function sweepTmp() {
    try {
      if (fs.existsSync(tmpDir())) {
        for (const f of fs.readdirSync(tmpDir())) {
          try { fs.unlinkSync(path.join(tmpDir(), f)); } catch {}
        }
      }
    } catch {}
    // partials/ 只淘汰超过 7 天的过期断点，近期断点予以保留实现跨重启续传
    try {
      if (fs.existsSync(partialsDir())) {
        const cutoff = Date.now() - PARTIAL_EXPIRE_MS;
        for (const f of fs.readdirSync(partialsDir())) {
          const fp = path.join(partialsDir(), f);
          try {
            const st = fs.statSync(fp);
            if (st.mtimeMs < cutoff) fs.unlinkSync(fp);
          } catch {}
        }
      }
    } catch {}
  }

  return {
    getStats,
    setConfig,
    clearCache,
    removeBlobs,
    hasBlob,
    getBlobPath,
    getBlobInfo,
    isDismissed,
    blobPathFor,
    listHashes,
    commitTempBlob,
    commitLocalFileToCache,
    stageLocalFile,
    saveThumbCache,
    getCachedThumbPath,
    makeTempFilePath,
    partialPathsFor,
    openPartial,
    writePartialPiece,
    getPartialProgress,
    removePartial,
    evictIfNeeded,
    sweepTmp,
    hashFileStream,
  };
}

module.exports = {
  DEFAULT_MAX_BYTES,
  MIN_MAX_BYTES,
  DEFAULT_PIECE_BYTES,
  isValidSha256,
  inferMime,
  inferKindFromMime,
  hashFileStream,
  createShowcaseCache,
};
