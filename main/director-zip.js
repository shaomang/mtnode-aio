"use strict";
/**
 * main/director-zip.js — 导演台作品包纯 Node 流式 ZIP 读写内核
 * ============================================================================
 * 零新增 npm 依赖，支持：
 *   · 大体积视频/音频文件按 256KB 分块流式 STORE/CRC32，常驻内存可控
 *   · UTF-8 文件名标记位（bit 11 = 0x0800），完整兼容中文文件名
 *   · 解包时自动兼容 UTF-8 与 GB18030（Windows 资源管理器压缩包）
 *   · 自动支持 ZIP64（单文件/偏移 >= 4GB 或条目数 >= 65535）
 *   · 严格防 Zip-Slip（拒收 ..、绝对路径、盘符、NUL 与符号链接）
 */

const fs = require("fs");
const fsp = fs.promises;
const path = require("path");
const zlib = require("zlib");

const CHUNK_SIZE = 256 * 1024;
const SMALL_DEFLATE_LIMIT = 16 * 1024 * 1024;
const UINT32_MAX = 0xffffffff;
const UINT16_MAX = 0xffff;
const ZIP_UTF8_FLAG = 0x0800;
const ZIP_FIXED_TIME = 0;
const ZIP_FIXED_DATE = (1 << 5) | 1; // 1980-01-01 00:00:00

const STORE_ONLY_EXTS = new Set([
  ".mp4", ".mov", ".webm", ".mkv", ".avi", ".m4v", ".mpg", ".mpeg", ".flv", ".wmv",
  ".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif", ".heic",
  ".mp3", ".aac", ".m4a", ".ogg", ".opus", ".flac",
  ".glb", ".zip", ".gz", ".7z", ".rar", ".br", ".xz", ".zst",
]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32Update(crc, buf) {
  let c = (crc === undefined ? 0xffffffff : (crc ^ 0xffffffff)) >>> 0;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function crc32Buf(buf) {
  return crc32Update(0, buf);
}

function toDosDateTime(dateObj) {
  const d = dateObj instanceof Date && !Number.isNaN(dateObj.getTime()) ? dateObj : null;
  if (!d) return { time: ZIP_FIXED_TIME, date: ZIP_FIXED_DATE };
  const year = Math.max(1980, Math.min(2107, d.getFullYear()));
  const month = d.getMonth() + 1;
  const day = d.getDate();
  const hours = d.getHours();
  const mins = d.getMinutes();
  const secs = Math.floor(d.getSeconds() / 2);
  return {
    time: ((hours & 0x1f) << 11) | ((mins & 0x3f) << 5) | (secs & 0x1f),
    date: (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f),
  };
}

function normalizeEntryName(raw) {
  let s = String(raw || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!s || s.includes("\0")) return "";
  if (/^[a-zA-Z]:/.test(s)) return "";
  const parts = s.split("/").filter((p) => p && p !== ".");
  if (!parts.length || parts.some((p) => p === "..")) return "";
  return parts.join("/");
}

function isUnsafeZipName(raw) {
  if (typeof raw !== "string" || !raw) return true;
  if (raw.includes("\0")) return true;
  if (/^[\\/]/.test(raw)) return true;
  if (/^[a-zA-Z]:/.test(raw)) return true;
  const norm = raw.replace(/\\/g, "/");
  const segs = norm.split("/");
  if (segs.some((s) => s === "..")) return true;
  return false;
}

function isInsideDir(baseDir, targetPath) {
  const base = path.resolve(baseDir);
  const tgt = path.resolve(targetPath);
  const rel = path.relative(base, tgt);
  if (!rel) return true;
  return !rel.startsWith("..") && !path.isAbsolute(rel);
}

function writeUInt64LE(buf, offset, val) {
  const bi = BigInt(val);
  buf.writeBigUInt64LE(bi, offset);
}

function readUInt64LE(buf, offset) {
  const bi = buf.readBigUInt64LE(offset);
  if (bi > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("ZIP64 数值超出 JS 安全整数范围");
  }
  return Number(bi);
}

async function writeAll(fh, buf, position) {
  let written = 0;
  while (written < buf.length) {
    const pos = position !== undefined ? position + written : undefined;
    const res = await fh.write(buf, written, buf.length - written, pos);
    if (!res || res.bytesWritten <= 0) throw new Error("写入 ZIP 失败：bytesWritten=0");
    written += res.bytesWritten;
  }
  return written;
}

async function readExact(fh, buf, offset, length, position) {
  let total = 0;
  while (total < length) {
    const res = await fh.read(buf, offset + total, length - total, position + total);
    if (!res || res.bytesRead <= 0) throw new Error("读取 ZIP 失败：文件意外截断");
    total += res.bytesRead;
  }
  return total;
}

function buildZip64Extra(vals) {
  // vals: { uncompSize?, compSize?, localOffset? } — 仅包含实际为 0xFFFFFFFF 的字段，严格按 ZIP 规范顺序
  const fields = [];
  if (vals.uncompSize !== undefined) fields.push(vals.uncompSize);
  if (vals.compSize !== undefined) fields.push(vals.compSize);
  if (vals.localOffset !== undefined) fields.push(vals.localOffset);
  if (!fields.length) return Buffer.alloc(0);
  const b = Buffer.alloc(4 + fields.length * 8);
  b.writeUInt16LE(0x0001, 0);
  b.writeUInt16LE(fields.length * 8, 2);
  let p = 4;
  for (const v of fields) {
    writeUInt64LE(b, p, v);
    p += 8;
  }
  return b;
}

function deflateFileStream(srcPath, fh, dataStartOffset) {
  return new Promise((resolve, reject) => {
    const rs = fs.createReadStream(srcPath, { highWaterMark: CHUNK_SIZE });
    const def = zlib.createDeflateRaw({ level: 6 });
    let crc = 0;
    let rawBytes = 0;
    let compBytes = 0;
    let writeOffset = dataStartOffset;
    let pending = Promise.resolve();
    let failed = false;

    const fail = (err) => {
      if (failed) return;
      failed = true;
      rs.destroy();
      def.destroy();
      reject(err);
    };

    rs.on("error", fail);
    rs.on("data", (chunk) => {
      crc = crc32Update(crc, chunk);
      rawBytes += chunk.length;
    });

    def.on("error", fail);
    def.on("data", (chunk) => {
      if (failed) return;
      const off = writeOffset;
      writeOffset += chunk.length;
      compBytes += chunk.length;
      def.pause();
      pending = pending
        .then(() => writeAll(fh, chunk, off))
        .then(() => { if (!failed) def.resume(); })
        .catch(fail);
    });
    def.on("end", () => {
      pending
        .then(() => {
          if (!failed) resolve({ crc, rawBytes, compBytes });
        })
        .catch(fail);
    });

    rs.pipe(def);
  });
}

async function storeFileStream(srcPath, fh, dataStartOffset) {
  const srcFh = await fsp.open(srcPath, "r");
  const chunk = Buffer.allocUnsafe(CHUNK_SIZE);
  let crc = 0;
  let total = 0;
  let readPos = 0;
  try {
    while (true) {
      const res = await srcFh.read(chunk, 0, CHUNK_SIZE, readPos);
      if (!res || res.bytesRead <= 0) break;
      const slice = res.bytesRead === CHUNK_SIZE ? chunk : chunk.subarray(0, res.bytesRead);
      crc = crc32Update(crc, slice);
      await writeAll(fh, slice, dataStartOffset + total);
      total += res.bytesRead;
      readPos += res.bytesRead;
    }
  } finally {
    await srcFh.close();
  }
  return { crc, rawBytes: total, compBytes: total };
}

/**
 * 流式打包文件清单为 .zip（原子写临时文件后 rename）。
 * @param {string} zipPath
 * @param {Array<{name: string, filePath?: string, buffer?: Buffer, storeOnly?: boolean, mtime?: Date}>} entries
 */
async function writeZipFromEntries(zipPath, entries) {
  const outPath = path.resolve(String(zipPath || ""));
  if (!outPath) throw new Error("缺少输出 ZIP 路径");
  await fsp.mkdir(path.dirname(outPath), { recursive: true });
  const tmpPath = `${outPath}.tmp.${process.pid}.${Date.now().toString(36)}`;

  const list = Array.isArray(entries) ? entries : [];
  const centrals = [];
  let offset = 0;
  let fileCount = 0;
  let totalRawBytes = 0;
  let needsZip64 = false;

  const fh = await fsp.open(tmpPath, "w");
  try {
    for (const ent of list) {
      if (!ent || typeof ent !== "object") continue;
      const normName = normalizeEntryName(ent.name);
      if (!normName) continue;
      const nameBuf = Buffer.from(normName, "utf8");
      const ext = path.extname(normName).toLowerCase();
      const localOffset = offset;
      let dt = toDosDateTime(ent.mtime);

      const hasBuf = ent.buffer !== undefined && ent.buffer !== null;
      let rawSizeHint = 0;
      let storeOnly = !!ent.storeOnly || STORE_ONLY_EXTS.has(ext);

      if (hasBuf) {
        const raw = Buffer.isBuffer(ent.buffer) ? ent.buffer : Buffer.from(String(ent.buffer), "utf8");
        rawSizeHint = raw.length;
        const crc = crc32Buf(raw);
        let method = 0;
        let body = raw;
        if (!storeOnly && raw.length > 0 && raw.length <= SMALL_DEFLATE_LIMIT) {
          const deflated = zlib.deflateRawSync(raw, { level: 6 });
          if (deflated.length < raw.length) {
            method = 8;
            body = deflated;
          }
        }
        const needEntry64 = raw.length >= UINT32_MAX || body.length >= UINT32_MAX;
        const needOffset64 = localOffset >= UINT32_MAX;
        if (needEntry64 || needOffset64) needsZip64 = true;

        const lfExtra = needEntry64 ? buildZip64Extra({ uncompSize: raw.length, compSize: body.length }) : Buffer.alloc(0);
        const lh = Buffer.alloc(30 + nameBuf.length + lfExtra.length);
        lh.writeUInt32LE(0x04034b50, 0);
        lh.writeUInt16LE(needEntry64 ? 45 : 20, 4);
        lh.writeUInt16LE(ZIP_UTF8_FLAG, 6);
        lh.writeUInt16LE(method, 8);
        lh.writeUInt16LE(dt.time, 10);
        lh.writeUInt16LE(dt.date, 12);
        lh.writeUInt32LE(crc, 14);
        lh.writeUInt32LE(needEntry64 ? UINT32_MAX : body.length, 18);
        lh.writeUInt32LE(needEntry64 ? UINT32_MAX : raw.length, 22);
        lh.writeUInt16LE(nameBuf.length, 26);
        lh.writeUInt16LE(lfExtra.length, 28);
        nameBuf.copy(lh, 30);
        if (lfExtra.length) lfExtra.copy(lh, 30 + nameBuf.length);
        await writeAll(fh, lh, localOffset);
        await writeAll(fh, body, localOffset + lh.length);
        offset += lh.length + body.length;

        const cdExtra = buildZip64Extra({
          uncompSize: raw.length >= UINT32_MAX ? raw.length : undefined,
          compSize: body.length >= UINT32_MAX ? body.length : undefined,
          localOffset: needOffset64 ? localOffset : undefined,
        });
        const cd = Buffer.alloc(46 + nameBuf.length + cdExtra.length);
        cd.writeUInt32LE(0x02014b50, 0);
        cd.writeUInt16LE(45, 4);
        cd.writeUInt16LE((needEntry64 || needOffset64) ? 45 : 20, 6);
        cd.writeUInt16LE(ZIP_UTF8_FLAG, 8);
        cd.writeUInt16LE(method, 10);
        cd.writeUInt16LE(dt.time, 12);
        cd.writeUInt16LE(dt.date, 14);
        cd.writeUInt32LE(crc, 16);
        cd.writeUInt32LE(body.length >= UINT32_MAX ? UINT32_MAX : body.length, 20);
        cd.writeUInt32LE(raw.length >= UINT32_MAX ? UINT32_MAX : raw.length, 24);
        cd.writeUInt16LE(nameBuf.length, 28);
        cd.writeUInt16LE(cdExtra.length, 30);
        cd.writeUInt16LE(0, 32);
        cd.writeUInt16LE(0, 34);
        cd.writeUInt16LE(0, 36);
        cd.writeUInt32LE(0, 38);
        cd.writeUInt32LE(needOffset64 ? UINT32_MAX : localOffset, 42);
        nameBuf.copy(cd, 46);
        if (cdExtra.length) cdExtra.copy(cd, 46 + nameBuf.length);
        centrals.push(cd);

        fileCount++;
        totalRawBytes += raw.length;
        continue;
      }

      if (!ent.filePath) continue;
      const absFile = path.resolve(String(ent.filePath));
      let st;
      try { st = await fsp.stat(absFile); } catch (_) { continue; }
      if (!st || !st.isFile()) continue;
      if (!ent.mtime && st.mtime) dt = toDosDateTime(st.mtime);
      rawSizeHint = st.size;

      // 小可压缩文件直接内存 deflateRawSync（压不动自动退回 STORE）
      if (!storeOnly && st.size <= SMALL_DEFLATE_LIMIT) {
        const raw = await fsp.readFile(absFile);
        const crc = crc32Buf(raw);
        let method = 0;
        let body = raw;
        if (raw.length > 0) {
          const deflated = zlib.deflateRawSync(raw, { level: 6 });
          if (deflated.length < raw.length) {
            method = 8;
            body = deflated;
          }
        }
        const needOffset64 = localOffset >= UINT32_MAX;
        if (needOffset64) needsZip64 = true;
        const lh = Buffer.alloc(30 + nameBuf.length);
        lh.writeUInt32LE(0x04034b50, 0);
        lh.writeUInt16LE(20, 4);
        lh.writeUInt16LE(ZIP_UTF8_FLAG, 6);
        lh.writeUInt16LE(method, 8);
        lh.writeUInt16LE(dt.time, 10);
        lh.writeUInt16LE(dt.date, 12);
        lh.writeUInt32LE(crc, 14);
        lh.writeUInt32LE(body.length, 18);
        lh.writeUInt32LE(raw.length, 22);
        lh.writeUInt16LE(nameBuf.length, 26);
        lh.writeUInt16LE(0, 28);
        nameBuf.copy(lh, 30);
        await writeAll(fh, lh, localOffset);
        await writeAll(fh, body, localOffset + lh.length);
        offset += lh.length + body.length;

        const cdExtra = needOffset64 ? buildZip64Extra({ localOffset }) : Buffer.alloc(0);
        const cd = Buffer.alloc(46 + nameBuf.length + cdExtra.length);
        cd.writeUInt32LE(0x02014b50, 0);
        cd.writeUInt16LE(45, 4);
        cd.writeUInt16LE(needOffset64 ? 45 : 20, 6);
        cd.writeUInt16LE(ZIP_UTF8_FLAG, 8);
        cd.writeUInt16LE(method, 10);
        cd.writeUInt16LE(dt.time, 12);
        cd.writeUInt16LE(dt.date, 14);
        cd.writeUInt32LE(crc, 16);
        cd.writeUInt32LE(body.length, 20);
        cd.writeUInt32LE(raw.length, 24);
        cd.writeUInt16LE(nameBuf.length, 28);
        cd.writeUInt16LE(cdExtra.length, 30);
        cd.writeUInt16LE(0, 32);
        cd.writeUInt16LE(0, 34);
        cd.writeUInt16LE(0, 36);
        cd.writeUInt32LE(0, 38);
        cd.writeUInt32LE(needOffset64 ? UINT32_MAX : localOffset, 42);
        nameBuf.copy(cd, 46);
        if (cdExtra.length) cdExtra.copy(cd, 46 + nameBuf.length);
        centrals.push(cd);

        fileCount++;
        totalRawBytes += raw.length;
        continue;
      }

      // 大文件 / 已压缩媒体：流式写入并回填 Local Header（无需 Data Descriptor）
      const method = storeOnly ? 0 : 8;
      const reserveZip64 = rawSizeHint >= UINT32_MAX;
      const lfExtra = reserveZip64 ? buildZip64Extra({ uncompSize: 0, compSize: 0 }) : Buffer.alloc(0);
      const lh = Buffer.alloc(30 + nameBuf.length + lfExtra.length);
      lh.writeUInt32LE(0x04034b50, 0);
      lh.writeUInt16LE(reserveZip64 ? 45 : 20, 4);
      lh.writeUInt16LE(ZIP_UTF8_FLAG, 6);
      lh.writeUInt16LE(method, 8);
      lh.writeUInt16LE(dt.time, 10);
      lh.writeUInt16LE(dt.date, 12);
      lh.writeUInt32LE(0, 14);
      lh.writeUInt32LE(reserveZip64 ? UINT32_MAX : 0, 18);
      lh.writeUInt32LE(reserveZip64 ? UINT32_MAX : 0, 22);
      lh.writeUInt16LE(nameBuf.length, 26);
      lh.writeUInt16LE(lfExtra.length, 28);
      nameBuf.copy(lh, 30);
      if (lfExtra.length) lfExtra.copy(lh, 30 + nameBuf.length);
      await writeAll(fh, lh, localOffset);

      const dataStart = localOffset + lh.length;
      const stRes = method === 0
        ? await storeFileStream(absFile, fh, dataStart)
        : await deflateFileStream(absFile, fh, dataStart);

      const needEntry64 = reserveZip64 || stRes.rawBytes >= UINT32_MAX || stRes.compBytes >= UINT32_MAX;
      const needOffset64 = localOffset >= UINT32_MAX;
      if (needEntry64 || needOffset64) needsZip64 = true;

      const patch = Buffer.alloc(12);
      patch.writeUInt32LE(stRes.crc, 0);
      patch.writeUInt32LE(reserveZip64 ? UINT32_MAX : stRes.compBytes, 4);
      patch.writeUInt32LE(reserveZip64 ? UINT32_MAX : stRes.rawBytes, 8);
      await writeAll(fh, patch, localOffset + 14);
      if (reserveZip64) {
        const z64Patch = buildZip64Extra({ uncompSize: stRes.rawBytes, compSize: stRes.compBytes });
        await writeAll(fh, z64Patch, localOffset + 30 + nameBuf.length);
      }

      offset = dataStart + stRes.compBytes;

      const cdExtra = buildZip64Extra({
        uncompSize: stRes.rawBytes >= UINT32_MAX ? stRes.rawBytes : undefined,
        compSize: stRes.compBytes >= UINT32_MAX ? stRes.compBytes : undefined,
        localOffset: needOffset64 ? localOffset : undefined,
      });
      const cd = Buffer.alloc(46 + nameBuf.length + cdExtra.length);
      cd.writeUInt32LE(0x02014b50, 0);
      cd.writeUInt16LE(45, 4);
      cd.writeUInt16LE((needEntry64 || needOffset64) ? 45 : 20, 6);
      cd.writeUInt16LE(ZIP_UTF8_FLAG, 8);
      cd.writeUInt16LE(method, 10);
      cd.writeUInt16LE(dt.time, 12);
      cd.writeUInt16LE(dt.date, 14);
      cd.writeUInt32LE(stRes.crc, 16);
      cd.writeUInt32LE(stRes.compBytes >= UINT32_MAX ? UINT32_MAX : stRes.compBytes, 20);
      cd.writeUInt32LE(stRes.rawBytes >= UINT32_MAX ? UINT32_MAX : stRes.rawBytes, 24);
      cd.writeUInt16LE(nameBuf.length, 28);
      cd.writeUInt16LE(cdExtra.length, 30);
      cd.writeUInt16LE(0, 32);
      cd.writeUInt16LE(0, 34);
      cd.writeUInt16LE(0, 36);
      cd.writeUInt32LE(0, 38);
      cd.writeUInt32LE(needOffset64 ? UINT32_MAX : localOffset, 42);
      nameBuf.copy(cd, 46);
      if (cdExtra.length) cdExtra.copy(cd, 46 + nameBuf.length);
      centrals.push(cd);

      fileCount++;
      totalRawBytes += stRes.rawBytes;
    }

    const cdOffset = offset;
    const cdBuf = centrals.length ? Buffer.concat(centrals) : Buffer.alloc(0);
    await writeAll(fh, cdBuf, cdOffset);
    offset += cdBuf.length;

    if (needsZip64 || fileCount >= UINT16_MAX || cdBuf.length >= UINT32_MAX || cdOffset >= UINT32_MAX) {
      const z64EocdOffset = offset;
      const z64Eocd = Buffer.alloc(56);
      z64Eocd.writeUInt32LE(0x06064b50, 0);
      writeUInt64LE(z64Eocd, 4, 44);
      z64Eocd.writeUInt16LE(45, 12);
      z64Eocd.writeUInt16LE(45, 14);
      z64Eocd.writeUInt32LE(0, 16);
      z64Eocd.writeUInt32LE(0, 20);
      writeUInt64LE(z64Eocd, 24, fileCount);
      writeUInt64LE(z64Eocd, 32, fileCount);
      writeUInt64LE(z64Eocd, 40, cdBuf.length);
      writeUInt64LE(z64Eocd, 48, cdOffset);
      await writeAll(fh, z64Eocd, z64EocdOffset);
      offset += z64Eocd.length;

      const z64Loc = Buffer.alloc(20);
      z64Loc.writeUInt32LE(0x07064b50, 0);
      z64Loc.writeUInt32LE(0, 4);
      writeUInt64LE(z64Loc, 8, z64EocdOffset);
      z64Loc.writeUInt32LE(1, 16);
      await writeAll(fh, z64Loc, offset);
      offset += z64Loc.length;
    }

    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(fileCount >= UINT16_MAX ? UINT16_MAX : fileCount, 8);
    eocd.writeUInt16LE(fileCount >= UINT16_MAX ? UINT16_MAX : fileCount, 10);
    eocd.writeUInt32LE(cdBuf.length >= UINT32_MAX ? UINT32_MAX : cdBuf.length, 12);
    eocd.writeUInt32LE(cdOffset >= UINT32_MAX ? UINT32_MAX : cdOffset, 16);
    eocd.writeUInt16LE(0, 20);
    await writeAll(fh, eocd, offset);
    offset += eocd.length;
  } catch (err) {
    try { await fh.close(); } catch (_) {}
    try { fs.rmSync(tmpPath, { force: true }); } catch (_) {}
    throw err;
  }

  await fh.close();
  fs.renameSync(tmpPath, outPath);
  return {
    zipPath: outPath,
    fileCount,
    sizeBytes: offset,
    totalRawBytes,
  };
}

function decodeZipEntryName(nameBuf, flags) {
  if ((flags & ZIP_UTF8_FLAG) !== 0) {
    return nameBuf.toString("utf8");
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(nameBuf);
  } catch (_) {
    try {
      return new TextDecoder("gb18030").decode(nameBuf);
    } catch (_) {
      return nameBuf.toString("utf8");
    }
  }
}

function parseZip64Extra(extraBuf, rawUncomp, rawComp, rawLocalOff) {
  let uncompSize = rawUncomp;
  let compSize = rawComp;
  let localHeaderOffset = rawLocalOff;
  let p = 0;
  while (p + 4 <= extraBuf.length) {
    const headerId = extraBuf.readUInt16LE(p);
    const dataSize = extraBuf.readUInt16LE(p + 2);
    const end = p + 4 + dataSize;
    if (end > extraBuf.length) break;
    if (headerId === 0x0001) {
      let fp = p + 4;
      if (uncompSize === UINT32_MAX && fp + 8 <= end) {
        uncompSize = readUInt64LE(extraBuf, fp);
        fp += 8;
      }
      if (compSize === UINT32_MAX && fp + 8 <= end) {
        compSize = readUInt64LE(extraBuf, fp);
        fp += 8;
      }
      if (localHeaderOffset === UINT32_MAX && fp + 8 <= end) {
        localHeaderOffset = readUInt64LE(extraBuf, fp);
      }
      break;
    }
    p = end;
  }
  return { uncompSize, compSize, localHeaderOffset };
}

function copyStoredEntryStream(zipPath, startOffset, compSize, outPath) {
  return new Promise((resolve, reject) => {
    if (compSize <= 0) {
      fs.writeFileSync(outPath, Buffer.alloc(0));
      resolve(0);
      return;
    }
    const rs = fs.createReadStream(zipPath, {
      start: startOffset,
      end: startOffset + compSize - 1,
      highWaterMark: CHUNK_SIZE,
    });
    const ws = fs.createWriteStream(outPath);
    let written = 0;
    rs.on("data", (c) => { written += c.length; });
    rs.on("error", (err) => { ws.destroy(); reject(err); });
    ws.on("error", (err) => { rs.destroy(); reject(err); });
    ws.on("finish", () => resolve(written));
    rs.pipe(ws);
  });
}

function inflateEntryStream(zipPath, startOffset, compSize, outPath) {
  return new Promise((resolve, reject) => {
    const rs = fs.createReadStream(zipPath, {
      start: startOffset,
      end: startOffset + Math.max(0, compSize - 1),
      highWaterMark: CHUNK_SIZE,
    });
    const inf = zlib.createInflateRaw();
    const ws = fs.createWriteStream(outPath);
    let written = 0;
    const onErr = (err) => {
      rs.destroy();
      inf.destroy();
      ws.destroy();
      reject(err);
    };
    inf.on("data", (c) => { written += c.length; });
    rs.on("error", onErr);
    inf.on("error", onErr);
    ws.on("error", onErr);
    ws.on("finish", () => resolve(written));
    rs.pipe(inf).pipe(ws);
  });
}

/**
 * 基于 Central Directory 流式解包 ZIP 至指定目录（兼容 UTF-8 / GB18030 / ZIP64 / Data Descriptor）。
 */
async function extractZipToDir(zipPath, destDir, opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const maxFiles = Math.max(1, Number(o.maxFiles) || 50000);
  const srcZip = path.resolve(String(zipPath || ""));
  const outRoot = path.resolve(String(destDir || ""));
  if (!srcZip || !fs.existsSync(srcZip)) throw new Error("ZIP 文件不存在：" + srcZip);
  const st = await fsp.stat(srcZip);
  if (!st.isFile() || st.size < 22) throw new Error("无效的 ZIP 文件");

  await fsp.mkdir(outRoot, { recursive: true });

  const fh = await fsp.open(srcZip, "r");
  let entries = [];
  let skippedUnsafe = 0;
  let extractedFiles = 0;
  let extractedBytes = 0;

  try {
    const tailLen = Math.min(st.size, 65557);
    const tailPos = st.size - tailLen;
    const tailBuf = Buffer.allocUnsafe(tailLen);
    await readExact(fh, tailBuf, 0, tailLen, tailPos);

    let eocdIdx = -1;
    for (let i = tailLen - 22; i >= 0; i--) {
      if (tailBuf.readUInt32LE(i) === 0x06054b50) {
        const commentLen = tailBuf.readUInt16LE(i + 20);
        if (i + 22 + commentLen <= tailLen) {
          eocdIdx = i;
          break;
        }
      }
    }
    if (eocdIdx < 0) throw new Error("无效的 ZIP 文件：未找到 Central Directory 索引尾");

    let totalEntries = tailBuf.readUInt16LE(eocdIdx + 10);
    let cdSize = tailBuf.readUInt32LE(eocdIdx + 12);
    let cdOffset = tailBuf.readUInt32LE(eocdIdx + 16);

    const eocdAbsPos = tailPos + eocdIdx;
    if (
      (totalEntries === UINT16_MAX || cdSize === UINT32_MAX || cdOffset === UINT32_MAX) &&
      eocdAbsPos >= 20
    ) {
      const locBuf = Buffer.allocUnsafe(20);
      await readExact(fh, locBuf, 0, 20, eocdAbsPos - 20);
      if (locBuf.readUInt32LE(0) === 0x07064b50) {
        const z64EocdOff = readUInt64LE(locBuf, 8);
        const z64Buf = Buffer.allocUnsafe(56);
        await readExact(fh, z64Buf, 0, 56, z64EocdOff);
        if (z64Buf.readUInt32LE(0) === 0x06064b50) {
          totalEntries = readUInt64LE(z64Buf, 32);
          cdSize = readUInt64LE(z64Buf, 40);
          cdOffset = readUInt64LE(z64Buf, 48);
        }
      }
    }

    if (totalEntries > maxFiles) {
      throw new Error(`ZIP 文件条目数过多（${totalEntries} > ${maxFiles}）`);
    }
    if (cdOffset + cdSize > st.size) {
      throw new Error("无效的 ZIP 文件：Central Directory 超出文件范围");
    }

    const cdBuf = Buffer.allocUnsafe(cdSize);
    await readExact(fh, cdBuf, 0, cdSize, cdOffset);

    let p = 0;
    for (let i = 0; i < totalEntries && p + 46 <= cdBuf.length; i++) {
      if (cdBuf.readUInt32LE(p) !== 0x02014b50) break;
      const versionMadeBy = cdBuf.readUInt16LE(p + 4);
      const flags = cdBuf.readUInt16LE(p + 8);
      const method = cdBuf.readUInt16LE(p + 10);
      const rawComp = cdBuf.readUInt32LE(p + 20);
      const rawUncomp = cdBuf.readUInt32LE(p + 24);
      const nameLen = cdBuf.readUInt16LE(p + 28);
      const extraLen = cdBuf.readUInt16LE(p + 30);
      const commentLen = cdBuf.readUInt16LE(p + 32);
      const externalAttr = cdBuf.readUInt32LE(p + 38);
      const rawLocalOff = cdBuf.readUInt32LE(p + 42);
      const nextP = p + 46 + nameLen + extraLen + commentLen;
      if (nextP > cdBuf.length) throw new Error("ZIP Central Directory 条目损坏");

      const nameBuf = cdBuf.subarray(p + 46, p + 46 + nameLen);
      const extraBuf = cdBuf.subarray(p + 46 + nameLen, p + 46 + nameLen + extraLen);
      const rawName = decodeZipEntryName(nameBuf, flags);
      const z64 = parseZip64Extra(extraBuf, rawUncomp, rawComp, rawLocalOff);
      p = nextP;

      // 拒收 Unix 符号链接
      const isUnix = (versionMadeBy >>> 8) === 3;
      const isSymlink = isUnix && (((externalAttr >>> 16) & 0o170000) === 0o120000);
      if (isSymlink || isUnsafeZipName(rawName)) {
        skippedUnsafe++;
        continue;
      }

      const norm = rawName.replace(/\\/g, "/");
      if (!norm || norm.endsWith("/")) {
        const dirPath = path.resolve(outRoot, norm);
        if (!isInsideDir(outRoot, dirPath)) {
          skippedUnsafe++;
          continue;
        }
        await fsp.mkdir(dirPath, { recursive: true });
        continue;
      }

      const outPath = path.resolve(outRoot, ...norm.split("/"));
      if (!isInsideDir(outRoot, outPath)) {
        skippedUnsafe++;
        continue;
      }
      entries.push({
        name: norm,
        outPath,
        method,
        compSize: z64.compSize,
        uncompSize: z64.uncompSize,
        localHeaderOffset: z64.localHeaderOffset,
      });
    }

    const lfHdr = Buffer.allocUnsafe(30);
    for (const ent of entries) {
      if (ent.localHeaderOffset + 30 > st.size) {
        throw new Error("ZIP Local Header 越界：" + ent.name);
      }
      await readExact(fh, lfHdr, 0, 30, ent.localHeaderOffset);
      if (lfHdr.readUInt32LE(0) !== 0x04034b50) {
        throw new Error("ZIP Local Header 签名无效：" + ent.name);
      }
      const lfNameLen = lfHdr.readUInt16LE(26);
      const lfExtraLen = lfHdr.readUInt16LE(28);
      const dataStart = ent.localHeaderOffset + 30 + lfNameLen + lfExtraLen;
      if (dataStart + ent.compSize > st.size) {
        throw new Error("ZIP 文件数据截断：" + ent.name);
      }

      await fsp.mkdir(path.dirname(ent.outPath), { recursive: true });
      let written = 0;
      if (ent.method === 0) {
        written = await copyStoredEntryStream(srcZip, dataStart, ent.compSize, ent.outPath);
      } else if (ent.method === 8) {
        written = await inflateEntryStream(srcZip, dataStart, ent.compSize, ent.outPath);
      } else {
        throw new Error(`不支持的 ZIP 压缩方式 (${ent.method})：${ent.name}`);
      }
      extractedFiles++;
      extractedBytes += written;
    }
  } finally {
    await fh.close();
  }

  return { extractedFiles, extractedBytes, skippedUnsafe };
}

module.exports = {
  crc32Update,
  crc32Buf,
  writeZipFromEntries,
  extractZipToDir,
};
