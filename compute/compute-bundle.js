"use strict";
/**
 * MTNode 算力共享 — 隔离载荷打包/解包器（纯 Node，零依赖）。
 *
 * 二进制格式：
 *   magic "MTBD"(4B) | ver(1B=1) | reserved(3B) | manifestLen(4B BE) | manifestJSON | file0 bytes | file1 bytes ...
 *
 * 安全铁律：
 *   · 打包端与解包端双重校验单文件上限与总包上限，防内存/磁盘炸弹；
 *   · 解包端严格校验 key / ext 白名单，禁止任何路径遍历（.. / \ : \0），
 *     落盘文件名一律由解包端按索引生成，绝不信任对端原始文件名；
 *   · 每个文件解包后逐一复算 SHA-256，与 manifest 不符即刻失败并清场。
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const BUNDLE_MAGIC = Buffer.from("MTBD", "ascii");
const BUNDLE_VERSION = 1;
const MAX_MANIFEST_BYTES = 2 * 1024 * 1024; // 2 MiB
const DEFAULT_MAX_TOTAL_BYTES = 250 * 1024 * 1024; // 250 MiB
const DEFAULT_MAX_SINGLE_FILE_BYTES = 100 * 1024 * 1024; // 100 MiB
const MAX_FILES_PER_BUNDLE = 32;
const COPY_BUF_BYTES = 512 * 1024;

const SAFE_KEY_RE = /^[a-zA-Z0-9_.-]{1,64}$/;
const SAFE_EXT_RE = /^\.[a-zA-Z0-9]{1,8}$/;
const ALLOWED_EXTS = new Set([
  ".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif",
  ".mp4", ".mov", ".webm", ".mkv",
  ".wav", ".mp3", ".flac", ".ogg", ".m4a", ".aac",
  ".json", ".txt", ".md", ".srt", ".lrc", ".csv",
]);

function assertSafeKey(key) {
  const k = String(key || "").trim();
  if (!k || !SAFE_KEY_RE.test(k) || k.includes("..") || k.includes("/") || k.includes("\\")) {
    throw new Error("unsafe_bundle_key: " + k);
  }
  return k;
}

function sanitizeExt(filePathOrExt) {
  const raw = String(filePathOrExt || "").trim();
  const ext = (raw.startsWith(".") ? raw : path.extname(raw)).toLowerCase();
  if (!ext || !SAFE_EXT_RE.test(ext) || !ALLOWED_EXTS.has(ext)) return ".bin";
  return ext;
}

function sha256FileSync(p) {
  const h = crypto.createHash("sha256");
  const fd = fs.openSync(p, "r");
  const buf = Buffer.alloc(COPY_BUF_BYTES);
  try {
    let pos = 0;
    while (true) {
      const n = fs.readSync(fd, buf, 0, buf.length, pos);
      if (n <= 0) break;
      h.update(buf.subarray(0, n));
      pos += n;
    }
    return h.digest("hex");
  } finally {
    try { fs.closeSync(fd); } catch {}
  }
}

/**
 * 打包参数 + 文件列表到 outBundlePath。
 * @param {object} opts
 *   params: object (纯 JSON 参数)
 *   files: Array<{ key: string, path: string, maxBytes?: number }>
 *   outPath: string
 *   maxTotalBytes?: number
 *   maxSingleFileBytes?: number
 */
function packBundle(opts) {
  const o = opts || {};
  const outPath = String(o.outPath || "").trim();
  if (!outPath) throw new Error("missing_out_path");
  const maxTotalBytes = Number(o.maxTotalBytes) || DEFAULT_MAX_TOTAL_BYTES;
  const maxSingle = Number(o.maxSingleFileBytes) || DEFAULT_MAX_SINGLE_FILE_BYTES;
  const rawFiles = Array.isArray(o.files) ? o.files : [];
  if (rawFiles.length > MAX_FILES_PER_BUNDLE) throw new Error("too_many_bundle_files");

  const entries = [];
  const seenKeys = new Set();
  let totalFileBytes = 0;

  for (const item of rawFiles) {
    if (!item || !item.path) continue;
    const key = assertSafeKey(item.key);
    if (seenKeys.has(key)) throw new Error("duplicate_bundle_key: " + key);
    seenKeys.add(key);

    const abs = path.resolve(String(item.path));
    if (!fs.existsSync(abs)) throw new Error("bundle_input_missing: " + key);
    const st = fs.statSync(abs);
    if (!st.isFile()) throw new Error("bundle_input_not_file: " + key);
    const singleLim = Number(item.maxBytes) > 0 ? Math.min(maxSingle, Number(item.maxBytes)) : maxSingle;
    if (st.size > singleLim) {
      throw new Error(`bundle_file_too_large: ${key} (${st.size} > ${singleLim})`);
    }
    totalFileBytes += st.size;
    if (totalFileBytes > maxTotalBytes) {
      throw new Error(`bundle_too_large: ${totalFileBytes} > ${maxTotalBytes}`);
    }
    entries.push({
      key,
      ext: sanitizeExt(abs),
      size: st.size,
      sha256: sha256FileSync(abs),
      _srcPath: abs,
    });
  }

  const manifest = {
    v: BUNDLE_VERSION,
    params: o.params && typeof o.params === "object" ? o.params : {},
    files: entries.map(({ key, ext, size, sha256 }) => ({ key, ext, size, sha256 })),
  };
  const manifestBuf = Buffer.from(JSON.stringify(manifest), "utf8");
  if (manifestBuf.length > MAX_MANIFEST_BYTES) throw new Error("manifest_too_large");

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const outFd = fs.openSync(outPath, "w");
  const copyBuf = Buffer.alloc(COPY_BUF_BYTES);
  let totalWritten = 0;

  try {
    const head = Buffer.alloc(12);
    BUNDLE_MAGIC.copy(head, 0);
    head[4] = BUNDLE_VERSION;
    head.writeUInt32BE(manifestBuf.length, 8);
    fs.writeSync(outFd, head);
    fs.writeSync(outFd, manifestBuf);
    totalWritten += head.length + manifestBuf.length;

    for (const e of entries) {
      const inFd = fs.openSync(e._srcPath, "r");
      try {
        let pos = 0;
        while (pos < e.size) {
          const toRead = Math.min(copyBuf.length, e.size - pos);
          const n = fs.readSync(inFd, copyBuf, 0, toRead, pos);
          if (n <= 0) throw new Error("unexpected_eof_packing: " + e.key);
          fs.writeSync(outFd, copyBuf, 0, n);
          pos += n;
          totalWritten += n;
        }
      } finally {
        try { fs.closeSync(inFd); } catch {}
      }
    }

    return {
      ok: true,
      outPath,
      totalBytes: totalWritten,
      fileCount: entries.length,
      manifest,
    };
  } catch (e) {
    try { fs.closeSync(outFd); } catch {}
    try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch {}
    throw e;
  } finally {
    try { fs.closeSync(outFd); } catch {}
  }
}

/**
 * 解包到隔离目录 destDir（严格校验所有文件边界、大小与 SHA-256）。
 * 返回 { ok: true, params, fileMap: { [key]: absPathInDestDir }, files: [...] }
 */
function unpackBundle(opts) {
  const o = opts || {};
  const bundlePath = String(o.bundlePath || "").trim();
  const destDir = path.resolve(String(o.destDir || "").trim());
  if (!bundlePath || !destDir) throw new Error("missing_unpack_args");
  const maxTotalBytes = Number(o.maxTotalBytes) || DEFAULT_MAX_TOTAL_BYTES;
  const maxSingle = Number(o.maxSingleFileBytes) || DEFAULT_MAX_SINGLE_FILE_BYTES;

  const st = fs.statSync(bundlePath);
  if (st.size < 12) throw new Error("bundle_truncated");
  if (st.size > maxTotalBytes + MAX_MANIFEST_BYTES + 12) throw new Error("bundle_exceeds_limit");

  fs.mkdirSync(destDir, { recursive: true });
  const inFd = fs.openSync(bundlePath, "r");
  const copyBuf = Buffer.alloc(COPY_BUF_BYTES);
  const createdPaths = [];

  try {
    const head = Buffer.alloc(12);
    if (fs.readSync(inFd, head, 0, 12, 0) !== 12) throw new Error("bundle_head_eof");
    if (!head.subarray(0, 4).equals(BUNDLE_MAGIC)) throw new Error("bundle_bad_magic");
    if (head[4] !== BUNDLE_VERSION) throw new Error("bundle_bad_version");
    const manifestLen = head.readUInt32BE(8);
    if (manifestLen <= 0 || manifestLen > MAX_MANIFEST_BYTES || 12 + manifestLen > st.size) {
      throw new Error("bundle_bad_manifest_len");
    }

    const mBuf = Buffer.alloc(manifestLen);
    if (fs.readSync(inFd, mBuf, 0, manifestLen, 12) !== manifestLen) throw new Error("bundle_manifest_eof");
    const manifest = JSON.parse(mBuf.toString("utf8"));
    if (!manifest || typeof manifest !== "object") throw new Error("bundle_invalid_manifest");
    const files = Array.isArray(manifest.files) ? manifest.files : [];
    if (files.length > MAX_FILES_PER_BUNDLE) throw new Error("too_many_bundle_files");

    let offset = 12 + manifestLen;
    let totalFilesSize = 0;
    const fileMap = Object.create(null);
    const outFiles = [];
    const seenKeys = new Set();

    for (let i = 0; i < files.length; i++) {
      const f = files[i] || {};
      const key = assertSafeKey(f.key);
      if (seenKeys.has(key)) throw new Error("duplicate_bundle_key: " + key);
      seenKeys.add(key);

      const size = Number(f.size);
      if (!Number.isInteger(size) || size < 0 || size > maxSingle) {
        throw new Error("bundle_bad_file_size: " + key);
      }
      totalFilesSize += size;
      if (totalFilesSize > maxTotalBytes || offset + size > st.size) {
        throw new Error("bundle_file_out_of_bounds: " + key);
      }

      const ext = sanitizeExt(f.ext);
      const safeName = `f_${String(i).padStart(2, "0")}_${key.replace(/[^a-zA-Z0-9_-]/g, "_")}${ext}`;
      const targetPath = path.resolve(destDir, safeName);
      /* 二次防御：确保落盘路径严格在 destDir 之内 */
      if (!targetPath.startsWith(destDir + path.sep)) throw new Error("bundle_path_escape");

      const outFd = fs.openSync(targetPath, "w");
      createdPaths.push(targetPath);
      const h = crypto.createHash("sha256");
      try {
        let left = size;
        while (left > 0) {
          const toRead = Math.min(copyBuf.length, left);
          const n = fs.readSync(inFd, copyBuf, 0, toRead, offset);
          if (n <= 0) throw new Error("bundle_data_eof: " + key);
          const slice = copyBuf.subarray(0, n);
          fs.writeSync(outFd, slice);
          h.update(slice);
          offset += n;
          left -= n;
        }
      } finally {
        try { fs.closeSync(outFd); } catch {}
      }

      const actualSha = h.digest("hex");
      if (f.sha256 && actualSha !== String(f.sha256).toLowerCase()) {
        throw new Error("bundle_file_sha_mismatch: " + key);
      }
      fileMap[key] = targetPath;
      outFiles.push({ key, path: targetPath, size, sha256: actualSha });
    }

    if (offset !== st.size) throw new Error("bundle_trailing_bytes");

    return {
      ok: true,
      params: manifest.params && typeof manifest.params === "object" ? manifest.params : {},
      fileMap,
      files: outFiles,
    };
  } catch (e) {
    for (const p of createdPaths) {
      try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch {}
    }
    throw e;
  } finally {
    try { fs.closeSync(inFd); } catch {}
  }
}

module.exports = {
  BUNDLE_MAGIC,
  BUNDLE_VERSION,
  DEFAULT_MAX_TOTAL_BYTES,
  DEFAULT_MAX_SINGLE_FILE_BYTES,
  packBundle,
  unpackBundle,
  assertSafeKey,
  sanitizeExt,
};
