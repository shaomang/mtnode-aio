"use strict";
/**
 * MTNode 算力共享 — 端到端加密（E2EE）密码学底座（纯 Node node:crypto，零依赖）。
 *
 * 契约真源：docs/compute-sharing/protocol-p2p-e2ee.md
 *   · 密钥协商：X25519 临时密钥对（单任务前向保密）
 *   · 密钥派生：HKDF-SHA256（salt = jobId，按用途派生 kIn / kCtrl）
 *   · 流式对称加密：1 MiB 分块 AES-256-GCM（确定性块 Nonce = baseNonce XOR chunkIndex，
 *     每块绑定 AAD = aadPrefix || chunkIndex，防乱序 / 防篡改 / 恒定低内存）
 *   · 公平交换：提供方为产物生成一次性 32B K_out，密文哈希 SHA-256 承诺上链/托管
 */

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const MAGIC = Buffer.from("MTCE", "ascii");
const VERSION = 1;
const DEFAULT_CHUNK_SIZE = 1024 * 1024; // 1 MiB
const NONCE_LEN = 12;
const TAG_LEN = 16;
const HEADER_LEN = 4 + 1 + 3 + 4 + NONCE_LEN; // 24 bytes: magic(4) + ver(1) + reserved(3) + chunkSize(4) + baseNonce(12)

/** 生成一次性 X25519 密钥对（DER SPKI/PKCS8 的 base64 串，跨进程/跨机器标准可序列化）。 */
function generateKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("x25519", {
    publicKeyEncoding: { type: "spki", format: "der" },
    privateKeyEncoding: { type: "pkcs8", format: "der" },
  });
  return {
    publicKey: publicKey.toString("base64"),
    privateKey: privateKey.toString("base64"),
  };
}

/** 计算 X25519 共享密钥并用 HKDF-SHA256 派生单任务输入密钥 kIn 与控制密钥 kCtrl。 */
function deriveSessionKeys(myPrivateKeyB64, peerPublicKeyB64, jobId) {
  const priv = crypto.createPrivateKey({
    key: Buffer.from(String(myPrivateKeyB64 || ""), "base64"),
    format: "der",
    type: "pkcs8",
  });
  const pub = crypto.createPublicKey({
    key: Buffer.from(String(peerPublicKeyB64 || ""), "base64"),
    format: "der",
    type: "spki",
  });
  const shared = crypto.diffieHellman({ privateKey: priv, publicKey: pub });
  const salt = Buffer.from(String(jobId || "mtnode-compute"), "utf8");
  const kIn = Buffer.from(crypto.hkdfSync("sha256", shared, salt, Buffer.from("mtnode-in-v1", "utf8"), 32));
  const kCtrl = Buffer.from(crypto.hkdfSync("sha256", shared, salt, Buffer.from("mtnode-ctrl-v1", "utf8"), 32));
  return { kIn, kCtrl };
}

/** 生成 32 字节一次性产物加密密钥 K_out（base64 + Buffer）。 */
function generateOutputKey() {
  const buf = crypto.randomBytes(32);
  return { keyBuf: buf, keyBase64: buf.toString("base64") };
}

function keyBufFrom(key) {
  if (Buffer.isBuffer(key)) {
    if (key.length !== 32) throw new Error("invalid_key_length");
    return key;
  }
  const buf = Buffer.from(String(key || ""), "base64");
  if (buf.length !== 32) throw new Error("invalid_key_length");
  return buf;
}

/** 块 Nonce = baseNonce XOR chunkIndex（写入低 4 字节大端），确保单文件内每块 Nonce 严格唯一。 */
function chunkNonce(baseNonce, chunkIndex) {
  const out = Buffer.from(baseNonce);
  const idx = Buffer.alloc(4);
  idx.writeUInt32BE(chunkIndex >>> 0, 0);
  for (let i = 0; i < 4; i++) out[8 + i] ^= idx[i];
  return out;
}

function chunkAad(aadPrefix, chunkIndex, isFinal) {
  const prefix = Buffer.from(String(aadPrefix || ""), "utf8");
  const tail = Buffer.alloc(5);
  tail.writeUInt32BE(chunkIndex >>> 0, 0);
  tail[4] = isFinal ? 1 : 0;
  return Buffer.concat([prefix, tail]);
}

/** 单块内存 AES-256-GCM 加密（用于小对象/测试）。格式：nonce(12) + tag(16) + ciphertext。 */
function encryptBuffer(plainBuf, key, aadText) {
  const k = keyBufFrom(key);
  const src = Buffer.isBuffer(plainBuf) ? plainBuf : Buffer.from(String(plainBuf || ""), "utf8");
  const nonce = crypto.randomBytes(NONCE_LEN);
  const cipher = crypto.createCipheriv("aes-256-gcm", k, nonce);
  if (aadText != null) cipher.setAAD(Buffer.from(String(aadText), "utf8"));
  const enc = Buffer.concat([cipher.update(src), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([nonce, tag, enc]);
}

/** 单块内存 AES-256-GCM 解密。 */
function decryptBuffer(cipherBuf, key, aadText) {
  const k = keyBufFrom(key);
  if (!Buffer.isBuffer(cipherBuf) || cipherBuf.length < NONCE_LEN + TAG_LEN) {
    throw new Error("cipher_too_short");
  }
  const nonce = cipherBuf.subarray(0, NONCE_LEN);
  const tag = cipherBuf.subarray(NONCE_LEN, NONCE_LEN + TAG_LEN);
  const body = cipherBuf.subarray(NONCE_LEN + TAG_LEN);
  const decipher = crypto.createDecipheriv("aes-256-gcm", k, nonce);
  if (aadText != null) decipher.setAAD(Buffer.from(String(aadText), "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]);
}

function sha256Buffer(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash("sha256");
    const rs = fs.createReadStream(filePath);
    rs.on("data", (d) => h.update(d));
    rs.on("error", reject);
    rs.on("end", () => resolve(h.digest("hex")));
  });
}

/**
 * 流式分块加密文件（恒定低内存，同时计算明文与密文 SHA-256）。
 * 文件帧结构：
 *   Header (24B): magic "MTCE"(4) | ver(1) | reserved(3) | chunkSize(4) | baseNonce(12)
 *   重复 N 块：   frameLen(4B, 含 flags1+tag16+ct) | flags(1B: bit0=isFinal) | tag(16B) | ciphertext
 */
async function encryptFileChunked(inPath, outPath, key, aadPrefix, opts) {
  const o = opts || {};
  const k = keyBufFrom(key);
  const chunkSize = Math.max(4096, Math.min(8 * 1024 * 1024, Number(o.chunkSize) || DEFAULT_CHUNK_SIZE));
  const stat = fs.statSync(inPath);
  const totalBytes = stat.size;
  const baseNonce = crypto.randomBytes(NONCE_LEN);

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const inFd = fs.openSync(inPath, "r");
  const outFd = fs.openSync(outPath, "w");
  const plainHash = crypto.createHash("sha256");
  const cipherHash = crypto.createHash("sha256");
  let cipherBytes = 0;

  const writeOut = (buf) => {
    fs.writeSync(outFd, buf);
    cipherHash.update(buf);
    cipherBytes += buf.length;
  };

  try {
    const header = Buffer.alloc(HEADER_LEN);
    MAGIC.copy(header, 0);
    header[4] = VERSION;
    header.writeUInt32BE(chunkSize, 8);
    baseNonce.copy(header, 12);
    writeOut(header);

    const readBuf = Buffer.alloc(chunkSize);
    let offset = 0;
    let chunkIndex = 0;

    /* 空文件也写 1 块带 isFinal=1 的认证帧，确保可校验完整性 */
    if (totalBytes === 0) {
      const nonce = chunkNonce(baseNonce, 0);
      const cipher = crypto.createCipheriv("aes-256-gcm", k, nonce);
      cipher.setAAD(chunkAad(aadPrefix, 0, true));
      const enc = cipher.final();
      const tag = cipher.getAuthTag();
      const lenBuf = Buffer.alloc(5);
      lenBuf.writeUInt32BE(1 + TAG_LEN + enc.length, 0);
      lenBuf[4] = 1;
      writeOut(lenBuf);
      writeOut(tag);
      if (enc.length) writeOut(enc);
      chunkIndex = 1;
    } else {
      while (offset < totalBytes) {
        const toRead = Math.min(chunkSize, totalBytes - offset);
        const n = fs.readSync(inFd, readBuf, 0, toRead, offset);
        if (n <= 0) break;
        offset += n;
        const isFinal = offset >= totalBytes;
        const slice = readBuf.subarray(0, n);
        plainHash.update(slice);

        const nonce = chunkNonce(baseNonce, chunkIndex);
        const cipher = crypto.createCipheriv("aes-256-gcm", k, nonce);
        cipher.setAAD(chunkAad(aadPrefix, chunkIndex, isFinal));
        const enc = Buffer.concat([cipher.update(slice), cipher.final()]);
        const tag = cipher.getAuthTag();

        const prefix = Buffer.alloc(5);
        prefix.writeUInt32BE(1 + TAG_LEN + enc.length, 0);
        prefix[4] = isFinal ? 1 : 0;
        writeOut(prefix);
        writeOut(tag);
        writeOut(enc);
        chunkIndex++;
      }
    }

    return {
      ok: true,
      plainSize: totalBytes,
      cipherSize: cipherBytes,
      hashPlain: plainHash.digest("hex"),
      hashCipher: cipherHash.digest("hex"),
      chunks: chunkIndex,
    };
  } finally {
    try { fs.closeSync(inFd); } catch {}
    try { fs.closeSync(outFd); } catch {}
  }
}

/** 流式分块解密文件（严格校验每块 GCM Tag + 末块 isFinal 标记防截断攻击）。 */
async function decryptFileChunked(inPath, outPath, key, aadPrefix, opts) {
  const o = opts || {};
  const k = keyBufFrom(key);
  const stat = fs.statSync(inPath);
  if (stat.size < HEADER_LEN) throw new Error("cipher_header_truncated");

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const inFd = fs.openSync(inPath, "r");
  const outFd = fs.openSync(outPath, "w");
  const plainHash = crypto.createHash("sha256");
  const cipherHash = crypto.createHash("sha256");
  let plainBytes = 0;

  const readExact = (fd, len, pos) => {
    const buf = Buffer.alloc(len);
    let got = 0;
    while (got < len) {
      const n = fs.readSync(fd, buf, got, len - got, pos + got);
      if (n <= 0) throw new Error("cipher_unexpected_eof");
      got += n;
    }
    cipherHash.update(buf);
    return buf;
  };

  try {
    const header = readExact(inFd, HEADER_LEN, 0);
    if (!header.subarray(0, 4).equals(MAGIC)) throw new Error("cipher_bad_magic");
    if (header[4] !== VERSION) throw new Error("cipher_unsupported_version");
    const chunkSize = header.readUInt32BE(8);
    if (chunkSize < 4096 || chunkSize > 16 * 1024 * 1024) throw new Error("cipher_bad_chunk_size");
    const baseNonce = header.subarray(12, HEADER_LEN);

    let pos = HEADER_LEN;
    let chunkIndex = 0;
    let sawFinal = false;

    while (pos < stat.size) {
      if (sawFinal) throw new Error("cipher_trailing_bytes");
      const lenBuf = readExact(inFd, 4, pos);
      pos += 4;
      const frameLen = lenBuf.readUInt32BE(0);
      if (frameLen < 1 + TAG_LEN || frameLen > 1 + TAG_LEN + chunkSize + 16) {
        throw new Error("cipher_bad_frame_len");
      }
      const frame = readExact(inFd, frameLen, pos);
      pos += frameLen;

      const flags = frame[0];
      const isFinal = (flags & 1) === 1;
      const tag = frame.subarray(1, 1 + TAG_LEN);
      const ct = frame.subarray(1 + TAG_LEN);

      const nonce = chunkNonce(baseNonce, chunkIndex);
      const decipher = crypto.createDecipheriv("aes-256-gcm", k, nonce);
      decipher.setAAD(chunkAad(aadPrefix, chunkIndex, isFinal));
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(ct), decipher.final()]);
      if (plain.length) {
        fs.writeSync(outFd, plain);
        plainHash.update(plain);
        plainBytes += plain.length;
      }
      if (isFinal) sawFinal = true;
      chunkIndex++;
    }

    if (!sawFinal) throw new Error("cipher_missing_final_chunk");

    const actualCipherHash = cipherHash.digest("hex");
    if (o.expectedHashCipher && actualCipherHash !== String(o.expectedHashCipher).toLowerCase()) {
      throw new Error("cipher_hash_mismatch");
    }
    const actualPlainHash = plainHash.digest("hex");
    if (o.expectedHashPlain && actualPlainHash !== String(o.expectedHashPlain).toLowerCase()) {
      throw new Error("plain_hash_mismatch");
    }

    return {
      ok: true,
      plainSize: plainBytes,
      cipherSize: stat.size,
      hashPlain: actualPlainHash,
      hashCipher: actualCipherHash,
      chunks: chunkIndex,
    };
  } catch (e) {
    try { fs.closeSync(outFd); } catch {}
    try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch {}
    throw e;
  } finally {
    try { fs.closeSync(inFd); } catch {}
    try { fs.closeSync(outFd); } catch {}
  }
}

module.exports = {
  MAGIC,
  VERSION,
  DEFAULT_CHUNK_SIZE,
  generateKeyPair,
  deriveSessionKeys,
  generateOutputKey,
  encryptBuffer,
  decryptBuffer,
  encryptFileChunked,
  decryptFileChunked,
  sha256Buffer,
  sha256File,
};
