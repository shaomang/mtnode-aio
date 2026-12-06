"use strict";
/**
 * MTNode 算力共享 — 临时密文对象存储兜底（零依赖，仅 node:crypto / node:fs / node:path）。
 *
 * 两种模式：
 *   1. 生产模式（配置了 MTNODE_COMPUTE_OSS_BUCKET / ENDPOINT / ACCESS_KEY_ID / ACCESS_KEY_SECRET）：
 *      直接生成阿里云 OSS V1 预签名 PUT（10min）与 GET（30min）URL，客户端直传直拉密文，
 *      完全不经过 MTNode ECS 带宽（0 ECS 流量）。
 *   2. 开发/单测兜底模式（未配置 OSS 环境变量时）：
 *      提供本地临时密文槽（DATA_DIR/compute-relay-tmp/<token>.enc），严格只收发客户端已加密的密文流，
 *      拉取完毕或超过 30 分钟自动物理删除。
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const SLOT_TTL_MS = 30 * 60 * 1000;
const MAX_SLOT_BYTES = 250 * 1024 * 1024;

function readOssEnv() {
  const bucket = String(process.env.MTNODE_COMPUTE_OSS_BUCKET || "").trim();
  const endpoint = String(process.env.MTNODE_COMPUTE_OSS_ENDPOINT || "").trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  const accessKeyId = String(process.env.MTNODE_COMPUTE_OSS_ACCESS_KEY_ID || "").trim();
  const accessKeySecret = String(process.env.MTNODE_COMPUTE_OSS_ACCESS_KEY_SECRET || "").trim();
  const prefix = String(process.env.MTNODE_COMPUTE_OSS_PREFIX || "compute-tmp").trim().replace(/^\/+|\/+$/g, "");
  if (!bucket || !endpoint || !accessKeyId || !accessKeySecret) return null;
  return { bucket, endpoint, accessKeyId, accessKeySecret, prefix };
}

/** 阿里云 OSS V1 Query String 预签名 URL（PUT / GET，零依赖）。 */
function signAliyunOssUrl({ bucket, endpoint, accessKeyId, accessKeySecret }, method, objectKey, expiresSec, contentType) {
  const canonicalResource = `/${bucket}/${objectKey}`;
  const ct = method === "PUT" ? contentType || "application/octet-stream" : "";
  const stringToSign = [method, "", ct, String(expiresSec), canonicalResource].join("\n");
  const sig = crypto.createHmac("sha1", accessKeySecret).update(stringToSign).digest("base64");
  const qs = new URLSearchParams({
    OSSAccessKeyId: accessKeyId,
    Expires: String(expiresSec),
    Signature: sig,
  });
  return `https://${bucket}.${endpoint}/${objectKey}?${qs.toString()}`;
}

export function createComputeRelayStore({ dataDir }) {
  const tmpDir = path.join(String(dataDir || "."), "compute-relay-tmp");
  const slots = new Map(); // slotToken -> { jobId, direction, filePath, hashCipher, maxBytes, createdAt, expiresAt }

  function sweepExpired() {
    const now = Date.now();
    for (const [tok, s] of slots) {
      if (s.expiresAt <= now) {
        slots.delete(tok);
        try { if (s.filePath && fs.existsSync(s.filePath)) fs.unlinkSync(s.filePath); } catch {}
      }
    }
  }

  const sweepTimer = setInterval(sweepExpired, 5 * 60 * 1000);
  if (sweepTimer.unref) sweepTimer.unref();

  function issueSlot({ jobId, direction, cipherSize, hashCipher }) {
    sweepExpired();
    const size = Number(cipherSize) || 0;
    if (size < 0 || size > MAX_SLOT_BYTES) {
      throw new Error("relay_cipher_too_large");
    }
    const oss = readOssEnv();
    if (oss) {
      const objKey = `${oss.prefix}/${jobId}_${direction}_${crypto.randomBytes(8).toString("hex")}.enc`;
      const nowSec = Math.floor(Date.now() / 1000);
      return {
        mode: "oss",
        needAuth: false,
        putUrl: signAliyunOssUrl(oss, "PUT", objKey, nowSec + 600, "application/octet-stream"),
        getUrl: signAliyunOssUrl(oss, "GET", objKey, nowSec + 1800, ""),
        expiresAt: Date.now() + 1800 * 1000,
      };
    }

    const token = crypto.randomBytes(18).toString("hex");
    fs.mkdirSync(tmpDir, { recursive: true });
    const filePath = path.join(tmpDir, `${token}.enc`);
    const slot = {
      token,
      jobId,
      direction,
      filePath,
      hashCipher: String(hashCipher || ""),
      maxBytes: Math.min(MAX_SLOT_BYTES, Math.max(size + 1024, 1024 * 1024)),
      createdAt: Date.now(),
      expiresAt: Date.now() + SLOT_TTL_MS,
      uploaded: false,
    };
    slots.set(token, slot);
    return {
      mode: "local_ephemeral",
      needAuth: true,
      slotToken: token,
      putUrl: `/api/compute/relay-blob/${token}`,
      getUrl: `/api/compute/relay-blob/${token}`,
      expiresAt: slot.expiresAt,
    };
  }

  function getSlot(token) {
    sweepExpired();
    return slots.get(String(token || "")) || null;
  }

  function removeJobSlots(jobId) {
    for (const [tok, s] of slots) {
      if (s.jobId === jobId) {
        slots.delete(tok);
        try { if (s.filePath && fs.existsSync(s.filePath)) fs.unlinkSync(s.filePath); } catch {}
      }
    }
  }

  function close() {
    clearInterval(sweepTimer);
    for (const [, s] of slots) {
      try { if (s.filePath && fs.existsSync(s.filePath)) fs.unlinkSync(s.filePath); } catch {}
    }
    slots.clear();
  }

  return {
    issueSlot,
    getSlot,
    removeJobSlots,
    close,
  };
}
