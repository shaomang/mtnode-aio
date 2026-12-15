"use strict";
/**
 * MTNode 算力共享 — 云端协调器（Phase 0 私密桥 + Phase 1 三 Tab 市场、多规则白名单定价、收藏与鲸圆币托管结算）。
 *
 * 严格遵循 docs/compute-sharing/three-tab-market-ux.md：
 *   1. 零内容审阅、零明文截获：服务端只见规格/计费量/价格规则与哈希，不触碰任何提示词、素材或成片明文；
 *   2. 热冷分离，绝不污染 store-saas/data/db.json：
 *      · 在线节点表 / 心跳 / WebRTC 信令会话 / 在途任务全部驻留内存 Map；
 *      · 好友共享组、用户收藏、提供方历史战绩独立落盘到 DATA_DIR/compute-groups.json 与 compute-state.json；
 *   3. 鲸圆币闭环托管：
 *      · 总价 = 0 币（自有设备 / 免费白名单 / 好友组）完全跳过钱包；
 *      · 总价 > 0 币经 wallet.freezeCompute 预冻结 → 交付验收后 wallet.settleCompute 原子结算（默认 0% 手续费）；
 *      · 拒单 / 失败 / 取消 / 质检争议全额 wallet.refundCompute 解冻退回。
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createComputeRelayStore } from "./compute-oss.mjs";
import {
  SERVICE_CATALOG,
  RELAY_UNIT_MB,
  RELAY_COINS_PER_10MB,
  RELAY_CENTS_PER_10MB,
  calculateRelayFee,
  normalizePricingConfig,
  resolveEffectivePrice,
  summarizeProviderServicesForUser,
} from "./compute-pricing.mjs";

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const PROVIDER_STALE_MS = 65 * 1000;
const VERIFY_WINDOW_MS = 60 * 1000;
const OFFER_ACK_TIMEOUT_MS = Math.max(2000, Number(process.env.MTNODE_COMPUTE_OFFER_TIMEOUT_MS) || 45 * 1000);
const JOB_RETENTION_MS = Math.max(5000, Number(process.env.MTNODE_COMPUTE_JOB_RETENTION_MS) || 30 * 60 * 1000);
const MAX_JOBS_IN_MEM = 20000;
/* 轻量懒加载排队参数：默认每单最长排队 15 分钟、需求方 WS 断开宽限 15 秒（超时自动出队并 100% 退回冻结币） */
const QUEUE_TTL_MS = Math.max(5000, Number(process.env.MTNODE_COMPUTE_QUEUE_TTL_MS) || 15 * 60 * 1000);
const QUEUE_DISCONNECT_GRACE_MS = Math.max(500, Number(process.env.MTNODE_COMPUTE_QUEUE_DISCONNECT_MS) || 15 * 60 * 1000 / 60);
/* 需求方中途取消无损超时阈值：提供方接单执行超过 15 分钟后，需求方可直接关闭且全额无损退回；15 分钟内主动取消则托管费用结算给提供方 */
const EXECUTION_TIMEOUT_LOSSLESS_MS = Math.max(
  1000,
  Number(process.env.MTNODE_COMPUTE_TIMEOUT_LOSSLESS_MS) || 15 * 60 * 1000,
);
/* 试运行期平台抽成默认 0%（0 bps），后续可通过 MTNODE_COMPUTE_FEE_BPS 配置（如 500 = 5%） */
const FEE_BPS = Math.max(0, Math.min(3000, Number(process.env.MTNODE_COMPUTE_FEE_BPS) || 0));
const DEFAULT_ICE_SERVERS = (() => {
  const raw = String(process.env.MTNODE_COMPUTE_ICE_SERVERS_JSON || "").trim();
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length) return parsed;
    } catch {}
  }
  return [
    {
      urls: [
        "stun:stun.miwifi.com:3478",
        "stun:stun.qq.com:3478",
        "stun:stun.chat.bilibili.com:3478",
        "stun:stun.cloudflare.com:3478",
        "stun:stun.l.google.com:19302",
      ],
    },
  ];
})();

const round8 = (n) => Math.round(Number(n) * 1e8) / 1e8;

/* ───────────────────────── RFC 6455 服务端帧编解码 ───────────────────────── */

function encodeServerFrame(opcode, payloadBuf) {
  const payload = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(String(payloadBuf || ""), "utf8");
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function createServerFrameParser(onFrame) {
  let buf = Buffer.alloc(0);
  let fragOpcode = 0;
  let fragChunks = [];

  return function push(chunk) {
    buf = buf.length ? Buffer.concat([buf, chunk]) : Buffer.from(chunk);
    while (buf.length >= 2) {
      const b0 = buf[0];
      const b1 = buf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (buf.length < 4) return;
        payloadLen = buf.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (buf.length < 10) return;
        const bigLen = buf.readBigUInt64BE(2);
        if (bigLen > BigInt(8 * 1024 * 1024)) throw new Error("ws_frame_too_large");
        payloadLen = Number(bigLen);
        offset = 10;
      }

      const maskLen = masked ? 4 : 0;
      if (buf.length < offset + maskLen + payloadLen) return;

      let payload = buf.subarray(offset + maskLen, offset + maskLen + payloadLen);
      if (masked) {
        const maskKey = buf.subarray(offset, offset + 4);
        const unmasked = Buffer.alloc(payloadLen);
        for (let i = 0; i < payloadLen; i++) unmasked[i] = payload[i] ^ maskKey[i & 3];
        payload = unmasked;
      } else {
        payload = Buffer.from(payload);
      }
      buf = buf.subarray(offset + maskLen + payloadLen);

      if (opcode >= 0x8) {
        onFrame(opcode, payload);
        continue;
      }
      if (opcode !== 0) {
        fragOpcode = opcode;
        fragChunks = [payload];
      } else {
        fragChunks.push(payload);
      }
      if (fin) {
        const full = fragChunks.length === 1 ? fragChunks[0] : Buffer.concat(fragChunks);
        const op = fragOpcode || 1;
        fragOpcode = 0;
        fragChunks = [];
        onFrame(op, full);
      }
    }
  };
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (d) => {
      total += d.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error("body_too_large"), { status: 413 }));
        try { req.destroy(); } catch {}
        return;
      }
      chunks.push(d);
    });
    req.on("error", reject);
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
      catch { reject(Object.assign(new Error("invalid_json"), { status: 400 })); }
    });
  });
}

/* ───────────────────────── 主协调器工厂 ───────────────────────── */

export function createComputeBridge({
  dataDir,
  wallet,
  getUserById,
  searchUsers,
  log,
  executionTimeoutLosslessMs,
  jobRetentionMs,
  offerAckTimeoutMs,
  stateSaveDebounceMs,
  providerReconnectGraceMs: providerReconnectGraceOpt,
}) {
  const logger = typeof log === "function" ? log : () => {};
  const timeoutLosslessMs =
    Number.isFinite(Number(executionTimeoutLosslessMs)) && Number(executionTimeoutLosslessMs) > 0
      ? Number(executionTimeoutLosslessMs)
      : EXECUTION_TIMEOUT_LOSSLESS_MS;
  const retentionMs =
    Number.isFinite(Number(jobRetentionMs)) && Number(jobRetentionMs) >= 100
      ? Number(jobRetentionMs)
      : JOB_RETENTION_MS;
  const offerTimeoutMs =
    Number.isFinite(Number(offerAckTimeoutMs)) && Number(offerAckTimeoutMs) >= 200
      ? Number(offerAckTimeoutMs)
      : OFFER_ACK_TIMEOUT_MS;
  const providerReconnectGraceMs = Math.max(0, Number(providerReconnectGraceOpt ?? 60000));
  const saveDebounceMs =
    Number.isFinite(Number(stateSaveDebounceMs)) && Number(stateSaveDebounceMs) >= 0
      ? Number(stateSaveDebounceMs)
      : 1500;
  const groupsPath = path.join(String(dataDir || "."), "compute-groups.json");
  const statePath = path.join(String(dataDir || "."), "compute-state.json");
  const relayStore = createComputeRelayStore({ dataDir });

  /* 持久态（独立文件，绝不污染 db.json） */
  let groups = loadJson(groupsPath, { groups: [] }).groups || [];
  const persisted = loadJson(statePath, { favorites: {}, providerStats: {} });
  const favoritesByUser = persisted.favorites && typeof persisted.favorites === "object" ? persisted.favorites : {};
  const statsByProviderUid = persisted.providerStats && typeof persisted.providerStats === "object" ? persisted.providerStats : {};

  /* 易失态（纯内存 Map）：在线提供方 + 在途订单 */
  const providers = new Map(); // key = `${userId}:${deviceId}` -> ProviderEntry
  const jobs = new Map();      // jobId -> JobEntry
  let wsConnections = 0;
  let lastPruneAt = 0;
  let stateDirty = false;
  let stateTimer = null;
  let stateWriteChain = Promise.resolve();
  let saveStateWriteCount = 0;

  function loadJson(p, fb) {
    try { return JSON.parse(fs.readFileSync(p, "utf8")) || fb; } catch { return fb; }
  }

  function atomicWrite(p, obj) {
    try {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      const tmp = p + ".tmp." + process.pid + "." + crypto.randomBytes(3).toString("hex");
      fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), "utf8");
      fs.renameSync(tmp, p);
    } catch (e) {
      logger("[compute-bridge] write error: " + String((e && e.message) || e));
    }
  }

  async function atomicWriteAsync(p, obj) {
    try {
      await fs.promises.mkdir(path.dirname(p), { recursive: true });
      const tmp = p + ".tmp." + process.pid + "." + crypto.randomBytes(3).toString("hex");
      await fs.promises.writeFile(tmp, JSON.stringify(obj, null, 2), "utf8");
      await fs.promises.rename(tmp, p);
      saveStateWriteCount++;
    } catch (e) {
      logger("[compute-bridge] async write error: " + String((e && e.message) || e));
    }
  }

  function flushStateSync() {
    if (stateTimer) {
      clearTimeout(stateTimer);
      stateTimer = null;
    }
    if (!stateDirty) return;
    stateDirty = false;
    atomicWrite(statePath, { v: 1, favorites: favoritesByUser, providerStats: statsByProviderUid });
    saveStateWriteCount++;
  }

  function saveGroups() { atomicWrite(groupsPath, { v: 1, groups }); }
  function saveState() {
    stateDirty = true;
    if (saveDebounceMs === 0) {
      flushStateSync();
      return;
    }
    if (stateTimer) return;
    stateTimer = setTimeout(() => {
      stateTimer = null;
      if (!stateDirty) return;
      stateDirty = false;
      const snap = {
        v: 1,
        favorites: Object.assign({}, favoritesByUser),
        providerStats: Object.assign({}, statsByProviderUid),
      };
      stateWriteChain = stateWriteChain.then(() => atomicWriteAsync(statePath, snap));
    }, saveDebounceMs);
    if (stateTimer.unref) stateTimer.unref();
  }

  function favSetOf(userId) {
    const arr = favoritesByUser[String(userId || "")];
    return new Set(Array.isArray(arr) ? arr : []);
  }

  function statsOf(providerUserId) {
    const k = String(providerUserId || "");
    const s = statsByProviderUid[k] || { completed: 0, failed: 0, providerCancelled: 0, earnedCoins: 0 };
    const completed = s.completed || 0;
    const failed = s.failed || 0;
    const providerCancelled = s.providerCancelled || 0;
    const total = completed + failed;
    return {
      completed,
      completedJobs: completed,
      failed,
      providerCancelled,
      lastCancelAt: Number(s.lastCancelAt) || 0,
      earnedCoins: Math.round((Number(s.earnedCoins) || 0) * 100) / 100,
      successRate: total > 0 ? Math.round((completed / total) * 100) : 100,
    };
  }

  function recordProviderOutcome(providerUserId, ok, earnedCoins = 0, opts = {}) {
    const k = String(providerUserId || "");
    if (!k) return;
    const s = statsByProviderUid[k] || { completed: 0, failed: 0, providerCancelled: 0, earnedCoins: 0 };
    if (opts && opts.earnedOnly) {
      s.earnedCoins = Math.round(((Number(s.earnedCoins) || 0) + (Number(earnedCoins) || 0)) * 1e4) / 1e4;
    } else if (ok) {
      s.completed = (s.completed || 0) + 1;
      s.earnedCoins = Math.round(((Number(s.earnedCoins) || 0) + (Number(earnedCoins) || 0)) * 1e4) / 1e4;
    } else {
      s.failed = (s.failed || 0) + 1;
      if (opts && opts.providerCancelled) {
        s.providerCancelled = (s.providerCancelled || 0) + 1;
        s.lastCancelAt = Date.now();
      }
    }
    statsByProviderUid[k] = s;
    saveState();
  }

  function applyOutputCommit(job, payload) {
    if (!job || ["settled", "cancelled", "failed", "disputed"].includes(job.status)) return false;
    const p = payload && typeof payload === "object" ? payload : {};
    job.status = "delivering";
    job.updatedAt = Date.now();
    job.commit = {
      transport: String(p.transport || "relay"),
      getUrl: String(p.getUrl || ""),
      needAuth: !!p.needAuth,
      cipherSize: Number(p.cipherSize) || 0,
      hashCipher: String(p.hashCipher || ""),
      hashPlain: String(p.hashPlain || ""),
      kOutBase64: String(p.kOutBase64 || ""),
      outputMeta: p.outputMeta || {},
    };
    if (job.reqConn) {
      wsSend(job.reqConn, {
        type: "OUTPUT_COMMIT",
        jobId: job.jobId,
        transport: job.commit.transport,
        getUrl: job.commit.getUrl,
        needAuth: job.commit.needAuth,
        cipherSize: job.commit.cipherSize,
        hashCipher: job.commit.hashCipher,
        hashPlain: job.commit.hashPlain,
        outputMeta: job.commit.outputMeta,
      });
    }
    return true;
  }

  function wsSend(conn, obj) {
    if (!conn || !conn.socket || conn.socket.destroyed) return false;
    try {
      conn.socket.write(encodeServerFrame(0x1, Buffer.from(JSON.stringify(obj), "utf8")));
      return true;
    } catch {
      return false;
    }
  }

  function maxQueueOf(prov) {
    const raw = Number(prov && prov.pricingConfig && prov.pricingConfig.maxQueue);
    return Number.isFinite(raw) ? Math.max(0, Math.min(5, Math.round(raw))) : 3;
  }

  function cleanProviderQueue(prov) {
    if (!prov || !Array.isArray(prov.queue)) return [];
    prov.queue = prov.queue.filter((jid) => {
      const j = jobs.get(jid);
      return j && j.status === "queued";
    });
    return prov.queue;
  }

  function pendingQueueCountOf(prov) {
    return Math.max(0, Number(prov && prov.pendingQueueCount) || 0);
  }

  function notifyQueuePositions(prov) {
    const q = cleanProviderQueue(prov);
    for (let i = 0; i < q.length; i++) {
      const j = jobs.get(q[i]);
      if (j && j.reqConn) {
        wsSend(j.reqConn, {
          type: "JOB_QUEUE_UPDATE",
          jobId: j.jobId,
          position: i + 1,
          queueLength: q.length,
        });
      }
    }
    /* 同步给算力提供方（Host）左下角运行状态卡展示当前排队列表 */
    if (prov && prov.conn) {
      wsSend(prov.conn, {
        type: "PROVIDER_QUEUE_STATUS",
        queueLength: q.length,
        maxQueue: maxQueueOf(prov),
        queuedItems: q.map((jid, idx) => {
          const qj = jobs.get(jid);
          return {
            jobId: jid,
            position: idx + 1,
            modelId: qj ? qj.modelId : "",
            reqNickname: qj ? qj.reqNickname || "" : "",
            reqUserId: qj ? qj.reqUserId || "" : "",
          };
        }),
      });
    }
  }

  function clearJobQueueTimers(job) {
    if (!job) return;
    if (job.queueTtlTimer) { clearTimeout(job.queueTtlTimer); job.queueTtlTimer = null; }
    if (job.disconnectTimer) { clearTimeout(job.disconnectTimer); job.disconnectTimer = null; }
    if (job.offerTimer) { clearTimeout(job.offerTimer); job.offerTimer = null; }
  }

  function evictQueuedJob(job, reason) {
    if (!job) return;
    clearJobQueueTimers(job);
    const prov = job.provKey ? providers.get(job.provKey) : null;
    if (prov && Array.isArray(prov.queue)) {
      prov.queue = prov.queue.filter((id) => id !== job.jobId);
    }
    if (job.status !== "queued") return;
    job.status = reason === "cancelled" ? "cancelled" : "failed";
    job.error = String(reason || "queue_evicted");
    job.updatedAt = Date.now();
    escrowRefund(job, job.error);
    if (reason !== "cancelled" && job.reqConn) {
      wsSend(job.reqConn, {
        type: "JOB_FAILED",
        jobId: job.jobId,
        error: job.error,
        detail:
          reason === "provider_offline"
            ? "分发者已离线或停止接单，排队任务已自动取消并全额退还"
            : reason === "queue_timeout"
              ? "排队等待超时（超过 15 分钟），已自动取消并全额退还"
              : reason === "requester_disconnected"
                ? "连接断开，排队任务已自动释放并全额退还"
                : job.error,
      });
    }
    if (prov) notifyQueuePositions(prov);
  }

  function evictAllQueuedForProvider(prov, reason) {
    if (!prov || !Array.isArray(prov.queue) || !prov.queue.length) return;
    const copy = prov.queue.slice();
    prov.queue = [];
    for (const jid of copy) {
      const j = jobs.get(jid);
      if (j && j.status === "queued") evictQueuedJob(j, reason || "provider_offline");
    }
  }

  function dispatchJobToProvider(prov, job) {
    clearJobQueueTimers(job);
    prov.state = "busy";
    prov.activeJobId = job.jobId;
    job.status = "offered";
    job.stage = "offered";
    job.provConn = prov.conn;
    job.updatedAt = Date.now();
    if (job.reqConn) {
      wsSend(job.reqConn, { type: "JOB_PROMOTED", jobId: job.jobId });
    }
    wsSend(prov.conn, {
      type: "JOB_OFFER",
      jobId: job.jobId,
      modelId: job.modelId,
      skuId: job.skuId,
      units: job.units,
      reqUserId: job.reqUserId,
      reqNickname: job.reqNickname || "",
      pricing: {
        ruleName: job.pricing ? job.pricing.ruleName : "",
        totalCoins: job.pricing ? job.pricing.totalCoins : 0,
      },
      reqPubKey: job.reqPubKey,
      iceServers: DEFAULT_ICE_SERVERS,
    });
  }

  function tryPromoteNextInQueue(prov) {
    if (!prov || !prov.conn || prov.conn.socket.destroyed) return;
    if (prov.state === "draining") return;
    if (prov.activeJobId) {
      const cur = jobs.get(prov.activeJobId);
      if (cur && ["offered", "matched", "running", "delivering"].includes(cur.status)) return;
      prov.activeJobId = "";
    }
    cleanProviderQueue(prov);
    while (prov.queue.length > 0) {
      const nextId = prov.queue.shift();
      const nextJob = jobs.get(nextId);
      if (nextJob && nextJob.status === "queued") {
        dispatchJobToProvider(prov, nextJob);
        notifyQueuePositions(prov);
        return;
      }
    }
    if (prov.state === "busy") prov.state = "idle";
  }

  function pruneStaleProviders(force = false) {
    const now = Date.now();
    if (!force && now - lastPruneAt < 3000) return;
    lastPruneAt = now;
    for (const [k, p] of providers) {
      if (!p.conn && p.disconnectTimer && now - (p.disconnectedAt || 0) <= providerReconnectGraceMs) {
        continue;
      }
      if (!p.conn || p.conn.socket.destroyed || now - p.lastSeenAt > PROVIDER_STALE_MS) {
        if (p.activeJobId) {
          const active = jobs.get(p.activeJobId);
          if (active) {
            failActiveJobByProvider(
              active,
              "provider_offline",
              "算力提供方已离线或心跳超时，本次任务已终止，托管鲸圆币已全额退回",
              { promoteNext: false },
            ).catch(() => {});
          }
        }
        evictAllQueuedForProvider(p, "provider_offline");
        providers.delete(k);
      }
    }
  }

  const TERMINAL_STATUSES = new Set(["settled", "cancelled", "failed", "disputed"]);
  function sweepTerminalJobs() {
    const now = Date.now();
    const expired = [];
    for (const [jid, j] of jobs) {
      if (!j || !TERMINAL_STATUSES.has(j.status)) continue;
      if (now - (j.updatedAt || j.createdAt || 0) >= retentionMs) {
        expired.push(jid);
      }
    }
    for (const jid of expired) {
      const j = jobs.get(jid);
      if (j) {
        clearJobQueueTimers(j);
        if (j.verifyTimer) { clearTimeout(j.verifyTimer); j.verifyTimer = null; }
      }
      jobs.delete(jid);
    }
    if (jobs.size > MAX_JOBS_IN_MEM) {
      const termList = [];
      for (const [jid, j] of jobs) {
        if (j && TERMINAL_STATUSES.has(j.status)) {
          termList.push({ jid, ts: j.updatedAt || j.createdAt || 0 });
        }
      }
      termList.sort((a, b) => a.ts - b.ts);
      const dropCount = Math.min(termList.length, jobs.size - Math.floor(MAX_JOBS_IN_MEM * 0.5));
      for (let i = 0; i < dropCount; i++) {
        jobs.delete(termList[i].jid);
      }
    }
  }
  const jobGcTimer = setInterval(sweepTerminalJobs, Math.min(60000, Math.max(1000, Math.floor(retentionMs / 2))));
  if (jobGcTimer.unref) jobGcTimer.unref();

  function userGroupIds(userId) {
    const uid = String(userId || "");
    return groups.filter((g) => g.ownerId === uid || (Array.isArray(g.members) && g.members.includes(uid))).map((g) => g.id);
  }

  function isGroupMatched(reqUserId, prov) {
    if (!prov || prov.mode === "private_only") return false;
    const reqGroups = new Set(userGroupIds(reqUserId));
    const provGroups = Array.isArray(prov.groupIds) ? prov.groupIds : [];
    return provGroups.some((gid) => reqGroups.has(gid));
  }

  function installedModelsOf(prov) {
    return (prov.capabilities || []).filter((c) => c && c.installed).map((c) => c.modelId);
  }

  function publicProviderView(prov, reqUserId) {
    const favs = favSetOf(reqUserId);
    const gm = isGroupMatched(reqUserId, prov);
    const services = summarizeProviderServicesForUser({
      providerUserId: prov.userId,
      pricingConfig: prov.pricingConfig,
      installedModelIds: installedModelsOf(prov),
      requesterUid: reqUserId,
      groupMatched: gm,
    }).map((svc) => {
      const cap = (prov.capabilities || []).find((c) => c && c.modelId === svc.modelId);
      if (!cap) return svc;
      return Object.assign({}, svc, {
        installedWeights: Array.isArray(cap.installedWeights) ? cap.installedWeights : undefined,
        installedLoras: Array.isArray(cap.installedLoras) ? cap.installedLoras : undefined,
      });
    });
    const qLen = cleanProviderQueue(prov).length;
    const maxQ = maxQueueOf(prov);
    const canQueue = prov.state === "busy" && qLen < maxQ;
    return {
      providerKey: prov.key,
      deviceId: prov.deviceId,
      /* 按用户隐私口径：对外不展示本机设备名称，仅展示昵称与 UID */
      ownerId: prov.userId,
      ownerNickname: prov.nickname || prov.username || prov.userId,
      ownerName: prov.nickname || prov.username || prov.userId,
      ownerUsername: prov.username || "",
      isOwnDevice: prov.userId === reqUserId,
      isFavorite: favs.has(prov.userId),
      mode: prov.mode,
      state: prov.state,
      queueLength: qLen,
      maxQueue: maxQ,
      canQueue,
      queueFull: prov.state !== "idle" && qLen >= maxQ,
      gpu: prov.gpu,
      capabilities: prov.capabilities,
      services,
      stats: statsOf(prov.userId),
      lastSeenAt: prov.lastSeenAt,
    };
  }

  /* ── 鲸圆币托管辅助（总价 = 0 完全跳过钱包） ─────────────────────────── */
  async function escrowFreeze(job) {
    if (!wallet || !job.pricing || !(job.pricing.totalCents > 0)) return { ok: true, skipped: true };
    const payer = typeof getUserById === "function" ? getUserById(job.reqUserId) : null;
    if (!payer) return { ok: false, code: "USER_NOT_FOUND", error: "需求方账号不存在" };
    const r = await wallet.freezeCompute({
      user: payer,
      amountCents: job.pricing.totalCents,
      jobId: job.jobId,
      note: `算力委托冻结：${job.modelId} (${job.pricing.totalCoins} 鲸圆币)`,
      meta: { modelId: job.modelId, providerUserId: job.provUserId, ruleName: job.pricing.ruleName },
    });
    if (r && r.ok) job.escrowFrozenCents = job.pricing.totalCents;
    return r;
  }

  async function escrowRefund(job, reason) {
    if (!wallet || !job || !(job.escrowFrozenCents > 0) || job.escrowSettled || job.escrowRefunded) return;
    job.escrowRefunded = true;
    const payer = typeof getUserById === "function" ? getUserById(job.reqUserId) : null;
    if (!payer) return;
    try {
      await wallet.refundCompute({
        user: payer,
        amountCents: job.escrowFrozenCents,
        jobId: job.jobId,
        note: `算力任务退回(${reason || "refund"})：${job.modelId}`,
      });
    } catch (e) {
      logger(`[compute-bridge] refundCompute error (${job.jobId}): ` + String((e && e.message) || e));
    }
  }

  const RELAY_PRICING_PUBLIC = Object.freeze({
    unitMb: RELAY_UNIT_MB,
    coinsPer10Mb: RELAY_COINS_PER_10MB,
    centsPer10Mb: RELAY_CENTS_PER_10MB,
    basis: "阿里云华东 ECS 出网 ¥0.80/GB × 110% 向上取整（每 10 MB = 0.5 鲸圆币，P2P 直连免费）",
  });

  async function settleRelayFee(job) {
    if (!job) return null;
    const inBytes = Math.max(0, Number(job.relayInBytes) || 0);
    const outBytes = Math.max(0, Number(job.relayOutBytes) || 0);
    const totalBytes = inBytes + outBytes;
    const fee = calculateRelayFee(totalBytes);
    const billing = {
      usedRelay: totalBytes > 0,
      relayInBytes: inBytes,
      relayOutBytes: outBytes,
      totalBytes,
      totalMb: fee.totalMb,
      unitMb: fee.unitMb,
      units10Mb: fee.units10Mb,
      coins: fee.coins,
      cents: fee.cents,
      yuan: fee.yuan,
      charged: !!job.relayFeeCharged,
    };
    job.relayBilling = billing;
    if (totalBytes <= 0 || fee.cents <= 0 || !wallet || typeof wallet.chargeComputeRelay !== "function" || job.relayFeeCharged) {
      return billing;
    }
    const payer = typeof getUserById === "function" ? getUserById(job.reqUserId) : null;
    if (!payer) return billing;
    try {
      const r = await wallet.chargeComputeRelay({
        user: payer,
        amountCents: fee.cents,
        jobId: job.jobId,
        note: `算力中转流量费：往来 ${fee.totalMb} MB（${fee.units10Mb}×10MB = ${fee.coins} 鲸圆币）`,
        meta: { modelId: job.modelId, relayInBytes: inBytes, relayOutBytes: outBytes, units10Mb: fee.units10Mb },
        allowPartial: true,
      });
      if (r && r.ok) {
        job.relayFeeCharged = true;
        billing.charged = true;
        billing.chargedCents = Number(r.chargedCents) || fee.cents;
      }
    } catch (e) {
      logger(`[compute-bridge] chargeComputeRelay error (${job.jobId}): ` + String((e && e.message) || e));
    }
    return billing;
  }

  async function escrowSettle(job, opts = {}) {
    if (!job || job.escrowSettled || job.escrowRefunded) return;
    job.escrowSettled = true;
    const coins = job.pricing ? Number(job.pricing.totalCoins) || 0 : 0;
    const isForfeit = !!(opts && opts.isRequesterCancelForfeit);
    if (isForfeit) {
      if (coins > 0) recordProviderOutcome(job.provUserId, true, coins, { earnedOnly: true });
    } else {
      recordProviderOutcome(job.provUserId, true, coins);
    }
    if (wallet && job.escrowFrozenCents > 0) {
      const payer = typeof getUserById === "function" ? getUserById(job.reqUserId) : null;
      const provUser = typeof getUserById === "function" ? getUserById(job.provUserId) : null;
      if (payer && provUser) {
        const feeCents = FEE_BPS > 0 ? round8((job.escrowFrozenCents * FEE_BPS) / 10000) : 0;
        try {
          await wallet.settleCompute({
            payer,
            provider: provUser,
            amountCents: job.escrowFrozenCents,
            feeCents,
            jobId: job.jobId,
            note: isForfeit
              ? `算力补偿结算（需求方中途取消）：${job.modelId} (${coins} 鲸圆币)`
              : `算力结算：${job.modelId} (${coins} 鲸圆币)`,
            meta: {
              modelId: job.modelId,
              ruleName: job.pricing ? job.pricing.ruleName : "",
              requesterCancelForfeit: isForfeit,
            },
          });
        } catch (e) {
          logger(`[compute-bridge] settleCompute error (${job.jobId}): ` + String((e && e.message) || e));
        }
      }
    }
    await settleRelayFee(job);
  }

  /**
   * 算力提供方主动取消 / 关闭服务 / 中途断线：
   *   · 计入提供方 1 次失败（并累计 providerCancelled 备查）
   *   · 全额退回需求方已冻结鲸圆币
   *   · 立即通过 WS 反馈给需求方
   */
  async function failActiveJobByProvider(job, reason, detailText, opts = {}) {
    if (!job) return false;
    if (["settled", "cancelled", "failed", "disputed"].includes(job.status)) return false;
    if (job.verifyTimer) {
      clearTimeout(job.verifyTimer);
      job.verifyTimer = null;
    }
    clearJobQueueTimers(job);
    const errCode = String(reason || "provider_cancelled");
    const detail =
      String(detailText || "").trim() ||
      (errCode === "provider_stopped"
        ? "算力提供方已主动关闭算力分发服务，本次任务已终止，托管鲸圆币已全额退回"
        : errCode === "provider_offline"
          ? "算力提供方已关闭或断开连接，本次任务已终止，托管鲸圆币已全额退回"
          : "算力提供方已主动取消当前任务，托管鲸圆币已全额退回");
    job.status = "failed";
    job.error = errCode;
    job.errorDetail = detail;
    job.providerCancelled = true;
    job.updatedAt = Date.now();
    if (job.commit) job.commit.kOutBase64 = "";
    recordProviderOutcome(job.provUserId, false, 0, { providerCancelled: true });
    await escrowRefund(job, errCode);
    relayStore.removeJobSlots(job.jobId);
    if (job.reqConn) {
      wsSend(job.reqConn, {
        type: "JOB_FAILED",
        jobId: job.jobId,
        error: errCode,
        detail,
        providerCancelled: true,
        refunded: true,
      });
    }
    const prov = job.provKey ? providers.get(job.provKey) : null;
    if (prov && prov.activeJobId === job.jobId) {
      prov.activeJobId = "";
      if (opts.promoteNext !== false) {
        tryPromoteNextInQueue(prov);
      }
    }
    return true;
  }

  /* ── 统一询价与候选排序引擎（供 /quote 与 /jobs 共用） ────────────────── */
  function buildQuoteCandidates({
    reqUserId,
    modelId,
    billingDetail,
    maxUnitCoins,
    preferFavorites,
    sortBy,
    targetDeviceId,
    preferredDeviceId,
    excludeDeviceIds,
    excludeDuplicateQueueForReq,
  }) {
    pruneStaleProviders();
    const favs = favSetOf(reqUserId);
    const excludeSet = Array.isArray(excludeDeviceIds) && excludeDeviceIds.length ? new Set(excludeDeviceIds.map(String)) : null;
    const prefDev = String(preferredDeviceId || "").trim();
    const allVisible = [];

    const bd = billingDetail && typeof billingDetail === "object" ? billingDetail : {};
    const reqSkuId = String(bd.skuId || "").trim();
    const reqWfId = String(bd.workflowId || "").trim();
    const isH3_1080p =
      modelId === "minimax-h3" &&
      (reqSkuId.startsWith("h3:1080p:") || (Array.isArray(bd.activeAddons) && bd.activeAddons.includes("res1080p")));

    for (const [, prov] of providers) {
      if (targetDeviceId && prov.deviceId !== targetDeviceId && prov.key !== targetDeviceId) continue;
      if (excludeSet && (excludeSet.has(prov.deviceId) || excludeSet.has(prov.key))) continue;
      const cap = (prov.capabilities || []).find((c) => c.modelId === modelId && c.installed);
      if (!cap) continue;
      if (isH3_1080p) {
        const has1080Sku = Array.isArray(cap.skus) && cap.skus.some((s) => s && String(s.skuId || "").startsWith("h3:1080p:"));
        if (!cap.allow1080p && !has1080Sku) continue;
        if (reqWfId && cap.allow1080pWorkflows && cap.allow1080pWorkflows[reqWfId] === false) continue;
      }
      if (modelId === "minimax-h3" && reqWfId && cap.allowedWorkflows && cap.allowedWorkflows[reqWfId] === false) {
        continue;
      }
      if (modelId === "krea2-local") {
        if (/:raw(?::|$)/.test(reqSkuId)) {
          const hasRawSku = Array.isArray(cap.skus) && cap.skus.some((s) => s && /:raw(?::|$)/.test(String(s.skuId || "")));
          const hasRawW =
            Array.isArray(cap.installedWeights) &&
            cap.installedWeights.some((w) => String(w || "").toLowerCase().includes("krea2_raw_int8_convrot.safetensors"));
          if (!hasRawSku && !hasRawW) continue;
        }
        if (Array.isArray(bd.requiredLoras) && bd.requiredLoras.length) {
          const availLoras = new Set(
            []
              .concat(Array.isArray(cap.installedLoras) ? cap.installedLoras : [])
              .concat(Array.isArray(cap.installedWeights) ? cap.installedWeights : [])
              .map((x) => String(x || "").trim().toLowerCase())
              .filter(Boolean)
              .map((x) => path.basename(x)),
          );
          const missingReq = bd.requiredLoras.some((rl) => {
            const k = path.basename(String(rl || "").trim().toLowerCase());
            return k && !availLoras.has(k);
          });
          if (missingReq) continue;
        }
      }
      if (modelId === "moss-image-local") {
        if (/:edit(?::|$)/.test(reqSkuId)) {
          const hasEditSku = Array.isArray(cap.skus) && cap.skus.some((s) => s && /:edit(?::|$)/.test(String(s.skuId || "")));
          const hasEditW =
            []
              .concat(Array.isArray(cap.installedLoras) ? cap.installedLoras : [])
              .concat(Array.isArray(cap.installedWeights) ? cap.installedWeights : [])
              .some((w) => String(w || "").toLowerCase().includes("moss_image_edit_lora_rank_64_bf16.safetensors"));
          if (!hasEditSku && !hasEditW) continue;
        }
        if (Array.isArray(bd.requiredLoras) && bd.requiredLoras.length) {
          const availLoras = new Set(
            []
              .concat(Array.isArray(cap.installedLoras) ? cap.installedLoras : [])
              .concat(Array.isArray(cap.installedWeights) ? cap.installedWeights : [])
              .map((x) => String(x || "").trim().toLowerCase())
              .filter(Boolean)
              .map((x) => path.basename(x)),
          );
          const missingReq = bd.requiredLoras.some((rl) => {
            const k = path.basename(String(rl || "").trim().toLowerCase());
            return k && !availLoras.has(k);
          });
          if (missingReq) continue;
        }
      }
      if (modelId === "image-upscale-local" && /:7b(?::|$)/.test(reqSkuId)) {
        const has7bSku = Array.isArray(cap.skus) && cap.skus.some((s) => s && /:7b(?::|$)/.test(String(s.skuId || "")));
        const has7bW = (Array.isArray(cap.installedWeights) ? cap.installedWeights : []).some((w) =>
          String(w || "").toLowerCase().includes("seedvr2_7b_sharp_int8_convrot.safetensors"),
        );
        if (!has7bSku && !has7bW) continue;
      }
      const gm = isGroupMatched(reqUserId, prov);
      const pricing = resolveEffectivePrice({
        providerUserId: prov.userId,
        pricingConfig: prov.pricingConfig,
        requesterUid: reqUserId,
        modelId,
        billingDetail,
        groupMatched: gm,
      });
      if (!pricing.allowed) continue;

      const st = statsOf(prov.userId);
      const withinCap =
        pricing.isOwnDevice ||
        maxUnitCoins == null ||
        !Number.isFinite(Number(maxUnitCoins)) ||
        pricing.effectiveUnitCoins <= Number(maxUnitCoins) + 1e-6;

      const qClean = cleanProviderQueue(prov);
      const qLen = qClean.length + pendingQueueCountOf(prov);
      const maxQ = maxQueueOf(prov);
      const isIdleNow = prov.state === "idle" && !prov.activeJobId;
      const dupQueued =
        !isIdleNow &&
        ((prov.pendingQueueUsers && prov.pendingQueueUsers.has(reqUserId)) ||
          qClean.some((qid) => {
            const qj = jobs.get(qid);
            return qj && qj.status === "queued" && qj.reqUserId === reqUserId;
          }));
      const canQueue = !isIdleNow && prov.state === "busy" && qLen < maxQ;
      allVisible.push({
        providerKey: prov.key,
        deviceId: prov.deviceId,
        ownerId: prov.userId,
        ownerNickname: prov.nickname || prov.username || prov.userId,
        ownerUsername: prov.username || "",
        isOwnDevice: prov.userId === reqUserId,
        isFavorite: favs.has(prov.userId),
        state: isIdleNow ? "idle" : prov.state,
        queueLength: qLen,
        maxQueue: maxQ,
        canQueue,
        dupQueued,
        queueFull: !isIdleNow && qLen >= maxQ,
        warm: !!cap.warm,
        gpu: prov.gpu,
        stats: st,
        pricing,
        withinCap,
        _prov: prov,
      });
    }

    const usableAll = allVisible.filter((c) => c.state === "idle" || (c.canQueue && !c.dupQueued));
    const marketMinCoins = usableAll.length ? Math.min(...usableAll.map((c) => c.pricing.totalCoins)) : null;
    const marketMinUnitCoins = usableAll.length ? Math.min(...usableAll.map((c) => c.pricing.effectiveUnitCoins)) : null;

    const sorter = (a, b) => {
      if (a.isOwnDevice !== b.isOwnDevice) return a.isOwnDevice ? -1 : 1;
      if (preferFavorites !== false && a.isFavorite !== b.isFavorite) return a.isFavorite ? -1 : 1;
      if (prefDev) {
        const aPref = a.deviceId === prefDev || a.providerKey === prefDev;
        const bPref = b.deviceId === prefDev || b.providerKey === prefDev;
        if (aPref !== bPref) return aPref ? -1 : 1;
      }
      if (sortBy === "cheapest") {
        if (a.pricing.totalCoins !== b.pricing.totalCoins) return a.pricing.totalCoins - b.pricing.totalCoins;
      } else {
        /* 综合最优：价格主导 + 热机加分 + 成功率加分 */
        const score = (x) => x.pricing.totalCoins * 10 - (x.warm ? 15 : 0) - (x.stats.successRate || 100) * 0.2;
        const diff = score(a) - score(b);
        if (Math.abs(diff) > 0.01) return diff;
      }
      return a.pricing.totalCoins - b.pricing.totalCoins;
    };

    allVisible.sort((a, b) => {
      /* 列表展示优先：空闲 > 可排队(按队短优先) > 队满 */
      const rank = (x) => (x.state === "idle" ? 0 : x.canQueue ? 1 : 2);
      if (rank(a) !== rank(b)) return rank(a) - rank(b);
      if (rank(a) === 1 && a.queueLength !== b.queueLength) return a.queueLength - b.queueLength;
      return sorter(a, b);
    });
    const eligibleIdle = allVisible.filter((c) => c.state === "idle" && c.withinCap);
    const eligibleQueueable = allVisible
      .filter((c) => c.canQueue && c.withinCap && (!excludeDuplicateQueueForReq || !c.dupQueued))
      .sort((a, b) => (a.queueLength !== b.queueLength ? a.queueLength - b.queueLength : sorter(a, b)));
    const eligible = eligibleIdle.concat(eligibleQueueable);
    return {
      allVisible,
      eligible,
      recommended: eligible[0] || null,
      marketMinCoins,
      marketMinUnitCoins,
    };
  }

  /* ── WebSocket 升级入口 ─────────────────────────────────────────────── */
  async function handleUpgrade(req, socket, head, authUserFn) {
    const url = new URL(req.url || "/", "http://local");
    const pathname = url.pathname.replace(/\/+$/, "");
    if (pathname !== "/api/compute/ws") return false;

    const user = await authUserFn(req, false);
    if (!user) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return true;
    }

    const key = String(req.headers["sec-websocket-key"] || "");
    if (!key) {
      socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return true;
    }
    const accept = crypto.createHash("sha1").update(key + WS_GUID).digest("base64");
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\n" +
        "Upgrade: websocket\r\n" +
        "Connection: Upgrade\r\n" +
        "Sec-WebSocket-Accept: " + accept + "\r\n\r\n",
    );

    const conn = {
      id: "ws_" + crypto.randomBytes(6).toString("hex"),
      userId: user.id,
      username: user.username || "",
      nickname: user.nickname || user.username || user.id,
      socket,
      providerKey: "",
      cleanClose: false,
      subscribedJobIds: new Set(),
    };
    wsConnections++;

    const parse = createServerFrameParser((opcode, payload) => {
      if (opcode === 0x9) {
        try { socket.write(encodeServerFrame(0xA, payload)); } catch {}
        return;
      }
      if (opcode === 0x8) {
        conn.cleanClose = true;
        try { socket.end(); } catch {}
        return;
      }
      if (opcode === 0x1) {
        let msg;
        try { msg = JSON.parse(payload.toString("utf8")); } catch { return; }
        handleWsMessage(conn, msg);
      }
    });

    socket.on("data", (chunk) => {
      try { parse(chunk); } catch {
        try { socket.destroy(); } catch {}
      }
    });
    socket.on("error", () => {});
    socket.on("close", () => {
      wsConnections = Math.max(0, wsConnections - 1);
      if (conn.providerKey) {
        const cur = providers.get(conn.providerKey);
        if (cur && cur.conn === conn) {
          const active = cur.activeJobId ? jobs.get(cur.activeJobId) : null;
          const canGrace =
            !conn.cleanClose &&
            providerReconnectGraceMs > 0 &&
            active &&
            ["matched", "running", "delivering"].includes(active.status);
          if (canGrace) {
            cur.conn = null;
            cur.disconnectedAt = Date.now();
            if (cur.disconnectTimer) clearTimeout(cur.disconnectTimer);
            cur.disconnectTimer = setTimeout(() => {
              cur.disconnectTimer = null;
              if (cur.conn) return;
              const stillActive = cur.activeJobId ? jobs.get(cur.activeJobId) : null;
              if (stillActive && ["matched", "running", "delivering"].includes(stillActive.status)) {
                failActiveJobByProvider(
                  stillActive,
                  "provider_offline",
                  "算力提供方已关闭服务或断开连接，本次任务已终止，托管鲸圆币已全额退回",
                  { promoteNext: false },
                ).catch(() => {});
              }
              evictAllQueuedForProvider(cur, "provider_offline");
              if (providers.get(conn.providerKey) === cur) {
                providers.delete(conn.providerKey);
              }
            }, providerReconnectGraceMs);
            if (cur.disconnectTimer.unref) cur.disconnectTimer.unref();
          } else {
            if (active) {
              failActiveJobByProvider(
                active,
                "provider_offline",
                "算力提供方已关闭服务或断开连接，本次任务已终止，托管鲸圆币已全额退回",
                { promoteNext: false },
              ).catch(() => {});
            }
            evictAllQueuedForProvider(cur, "provider_offline");
            providers.delete(conn.providerKey);
          }
        }
      }
      for (const jid of conn.subscribedJobIds) {
        const j = jobs.get(jid);
        if (j && j.reqConn === conn) {
          j.reqConn = null;
          /* 排队中的需求方断开 WS：宽限期内未重连则自动出队并 100% 退回冻结币，零僵尸残留 */
          if (j.status === "queued" && !j.disconnectTimer) {
            j.disconnectTimer = setTimeout(() => {
              j.disconnectTimer = null;
              if (j.status === "queued" && !j.reqConn) {
                evictQueuedJob(j, "requester_disconnected");
              }
            }, QUEUE_DISCONNECT_GRACE_MS);
            if (j.disconnectTimer.unref) j.disconnectTimer.unref();
          }
        }
      }
    });

    if (head && head.length) {
      try { parse(head); } catch {}
    }
    return true;
  }

  function handleWsMessage(conn, msg) {
    if (!msg || !msg.type) return;

    if (msg.type === "PING") {
      if (conn.providerKey && providers.has(conn.providerKey)) {
        providers.get(conn.providerKey).lastSeenAt = Date.now();
      }
      wsSend(conn, { type: "PONG", ts: Date.now() });
      return;
    }

    if (msg.type === "PROVIDER_HELLO") {
      const deviceId = String(msg.deviceId || "").trim();
      if (!deviceId) return;
      const pKey = `${conn.userId}:${deviceId}`;
      conn.providerKey = pKey;
      const allowedGroups = new Set(userGroupIds(conn.userId));
      const groupIds = (Array.isArray(msg.groupIds) ? msg.groupIds : []).filter((g) => allowedGroups.has(String(g)));
      const pricingConfig = normalizePricingConfig(msg.pricingConfig || { defaultPublic: msg.mode === "public" || msg.mode === "hybrid" });

      const prev = providers.get(pKey);
      if (prev && prev.disconnectTimer) {
        clearTimeout(prev.disconnectTimer);
        prev.disconnectTimer = null;
      }
      const resumedJobId = String((prev && prev.activeJobId) || msg.activeJobId || "").trim();
      const resumedJob = resumedJobId ? jobs.get(resumedJobId) : null;
      const hasLiveJob = !!(
        resumedJob &&
        resumedJob.provUserId === conn.userId &&
        !["settled", "cancelled", "failed", "disputed"].includes(resumedJob.status)
      );
      if (hasLiveJob) {
        resumedJob.provConn = conn;
        resumedJob.provKey = pKey;
      }
      const nextState = msg.state === "draining" ? "draining" : hasLiveJob ? "busy" : "idle";
      providers.set(pKey, {
        key: pKey,
        userId: conn.userId,
        username: conn.username,
        nickname: conn.nickname,
        deviceId,
        mode: ["private_only", "friends", "public", "hybrid"].includes(msg.mode) ? msg.mode : "private_only",
        groupIds,
        pricingConfig,
        customWorkflowPolicy: msg.customWorkflowPolicy || null,
        gpu: msg.gpu || null,
        natType: String(msg.natType || "unknown"),
        capabilities: Array.isArray(msg.capabilities) ? msg.capabilities : [],
        state: nextState,
        activeJobId: hasLiveJob ? resumedJob.jobId : "",
        queue: (prev && Array.isArray(prev.queue) ? prev.queue : []),
        lastSeenAt: Date.now(),
        disconnectTimer: null,
        disconnectedAt: 0,
        conn,
      });
      wsSend(conn, {
        type: "PROVIDER_ACK",
        ok: true,
        providerKey: pKey,
        resumedJobId: hasLiveJob ? resumedJob.jobId : "",
      });
      return;
    }

    if (msg.type === "PROVIDER_UPDATE_PRICING") {
      const prov = conn.providerKey ? providers.get(conn.providerKey) : null;
      if (!prov) return;
      prov.pricingConfig = normalizePricingConfig(msg.pricingConfig);
      prov.lastSeenAt = Date.now();
      wsSend(conn, { type: "PROVIDER_PRICING_ACK", ok: true });
      return;
    }

    if (msg.type === "PROVIDER_HEARTBEAT") {
      const prov = conn.providerKey ? providers.get(conn.providerKey) : null;
      if (!prov) return;
      prov.lastSeenAt = Date.now();
      if (prov.gpu && Number.isFinite(Number(msg.freeVramGb))) {
        prov.gpu.freeGb = Number(msg.freeVramGb);
        if (Number.isFinite(Number(msg.gpuUtilPct))) prov.gpu.utilPct = Number(msg.gpuUtilPct);
      }
      if (msg.state === "idle") {
        /* 提供方显式上报本机已释放 GPU 与沙盒：清空 activeJobId 并立刻推进队首任务 */
        prov.activeJobId = "";
        prov.state = "idle";
        tryPromoteNextInQueue(prov);
      } else if (msg.state === "draining") {
        prov.state = "draining";
        evictAllQueuedForProvider(prov, "provider_draining");
      } else if (msg.state === "busy") {
        prov.state = "busy";
      }
      return;
    }

    if (msg.type === "JOB_SUBSCRIBE") {
      const job = jobs.get(String(msg.jobId || ""));
      if (!job || job.reqUserId !== conn.userId) return;
      job.reqConn = conn;
      conn.subscribedJobIds.add(job.jobId);
      if (job.disconnectTimer) {
        clearTimeout(job.disconnectTimer);
        job.disconnectTimer = null;
      }
      if (job.status === "queued") {
        const prov = job.provKey ? providers.get(job.provKey) : null;
        const q = prov ? cleanProviderQueue(prov) : [];
        const idx = q.indexOf(job.jobId);
        wsSend(conn, {
          type: "JOB_QUEUED",
          jobId: job.jobId,
          position: idx >= 0 ? idx + 1 : 1,
          queueLength: q.length || 1,
        });
      } else if (job.status === "matched" && job.provPubKey) {
        wsSend(conn, {
          type: "JOB_MATCHED",
          jobId: job.jobId,
          provPubKey: job.provPubKey,
          acceptedAt: job.acceptedAt || job.updatedAt || Date.now(),
          timeoutLosslessMs,
          iceServers: DEFAULT_ICE_SERVERS,
        });
      } else if (job.status === "delivering" && job.commit) {
        if (job.provPubKey) {
          wsSend(conn, {
            type: "JOB_MATCHED",
            jobId: job.jobId,
            provPubKey: job.provPubKey,
            acceptedAt: job.acceptedAt || job.updatedAt || Date.now(),
            timeoutLosslessMs,
            iceServers: DEFAULT_ICE_SERVERS,
          });
        }
        wsSend(conn, {
          type: "OUTPUT_COMMIT",
          jobId: job.jobId,
          transport: job.commit.transport,
          getUrl: job.commit.getUrl,
          needAuth: job.commit.needAuth,
          cipherSize: job.commit.cipherSize,
          hashCipher: job.commit.hashCipher,
          hashPlain: job.commit.hashPlain,
          outputMeta: job.commit.outputMeta,
        });
      } else if (job.status === "failed") {
        wsSend(conn, {
          type: "JOB_FAILED",
          jobId: job.jobId,
          error: job.error,
          detail: job.errorDetail,
          providerCancelled: !!job.providerCancelled,
          refunded: !!job.escrowRefunded,
        });
      }
      return;
    }

    const job = msg.jobId ? jobs.get(String(msg.jobId)) : null;
    if (!job) return;
    const isJobProv = (c, j) =>
      c === j.provConn || (!!c.providerKey && c.providerKey === j.provKey && c.userId === j.provUserId);

    if (msg.type === "JOB_ACCEPT" && conn === job.provConn) {
      if (job.offerTimer) { clearTimeout(job.offerTimer); job.offerTimer = null; }
      job.status = "matched";
      job.provPubKey = String(msg.provPubKey || "");
      job.acceptedAt = Date.now();
      job.updatedAt = job.acceptedAt;
      if (job.reqConn) {
        wsSend(job.reqConn, {
          type: "JOB_MATCHED",
          jobId: job.jobId,
          provPubKey: job.provPubKey,
          acceptedAt: job.acceptedAt,
          timeoutLosslessMs,
          iceServers: DEFAULT_ICE_SERVERS,
        });
      }
      return;
    }

    if (msg.type === "JOB_DECLINE" && conn === job.provConn) {
      if (job.offerTimer) { clearTimeout(job.offerTimer); job.offerTimer = null; }
      job.status = "failed";
      job.error = String(msg.reason || "declined");
      job.errorDetail = String(msg.detail || "");
      job.updatedAt = Date.now();
      escrowRefund(job, job.error);
      if (job.reqConn) {
        wsSend(job.reqConn, { type: "JOB_FAILED", jobId: job.jobId, error: job.error, detail: job.errorDetail });
      }
      const prov = job.provKey ? providers.get(job.provKey) : null;
      if (prov && prov.activeJobId === job.jobId) {
        prov.activeJobId = "";
        tryPromoteNextInQueue(prov);
      }
      return;
    }

    if (msg.type === "RTC_SIGNAL") {
      if (isJobProv(conn, job) && conn !== job.provConn) job.provConn = conn;
      const target = conn === job.reqConn ? job.provConn : isJobProv(conn, job) ? job.reqConn : null;
      if (target) {
        wsSend(target, { type: "RTC_SIGNAL", jobId: job.jobId, channel: msg.channel, signalKind: msg.signalKind, payload: msg.payload });
      }
      return;
    }

    if (msg.type === "INPUT_READY_RELAY" && conn === job.reqConn) {
      job.status = "running";
      if (job.provConn) {
        wsSend(job.provConn, {
          type: "INPUT_READY_RELAY",
          jobId: job.jobId,
          getUrl: msg.getUrl,
          needAuth: !!msg.needAuth,
          hashCipher: msg.hashCipher,
        });
      }
      return;
    }

    if (msg.type === "JOB_PROGRESS" && isJobProv(conn, job)) {
      if (conn !== job.provConn) job.provConn = conn;
      job.stage = String(msg.stage || "sampling");
      job.pct = Number(msg.pct) || 0;
      job.updatedAt = Date.now();
      if (job.reqConn) {
        wsSend(job.reqConn, {
          type: "JOB_PROGRESS",
          jobId: job.jobId,
          stage: job.stage,
          pct: job.pct,
          step: msg.step,
          totalSteps: msg.totalSteps,
          message: msg.message || "",
        });
      }
      return;
    }

    if (msg.type === "OUTPUT_COMMIT" && isJobProv(conn, job)) {
      if (conn !== job.provConn) job.provConn = conn;
      applyOutputCommit(job, msg);
      return;
    }

    if (msg.type === "JOB_PROVIDER_CANCEL" && isJobProv(conn, job)) {
      if (conn !== job.provConn) job.provConn = conn;
      const reason = msg.reason === "provider_stopped" ? "provider_stopped" : "provider_cancelled";
      const detail =
        String(msg.detail || "").trim() ||
        (reason === "provider_stopped"
          ? "算力提供方已主动关闭算力分发服务，本次任务已终止，托管鲸圆币已全额退回"
          : "算力提供方已主动取消当前任务，托管鲸圆币已全额退回");
      const prov = job.provKey ? providers.get(job.provKey) : null;
      failActiveJobByProvider(job, reason, detail, { promoteNext: reason === "provider_cancelled" }).catch(() => {});
      if (reason === "provider_stopped" && prov) {
        evictAllQueuedForProvider(prov, "provider_offline");
      }
      return;
    }

    if (msg.type === "JOB_FAILED" && isJobProv(conn, job)) {
      if (conn !== job.provConn) job.provConn = conn;
      if (["settled", "cancelled", "failed", "disputed"].includes(job.status)) return;
      job.status = "failed";
      job.error = String(msg.error || "provider_failed");
      job.errorDetail = String(msg.detail || "");
      recordProviderOutcome(job.provUserId, false, 0);
      escrowRefund(job, job.error);
      relayStore.removeJobSlots(job.jobId);
      if (job.reqConn) {
        wsSend(job.reqConn, {
          type: "JOB_FAILED",
          jobId: job.jobId,
          error: job.error,
          detail: job.errorDetail,
          refunded: true,
        });
      }
      const prov = job.provKey ? providers.get(job.provKey) : null;
      if (prov && prov.activeJobId === job.jobId) {
        prov.activeJobId = "";
        tryPromoteNextInQueue(prov);
      }
    }
  }

  /* ── HTTP API 入口 ──────────────────────────────────────────────────── */
  async function handleHttp({ req, res, p, method, user, url }) {
    if (!user) return sendJson(res, 401, { ok: false, error: "UNAUTHORIZED" });

    /* A. 算力市场大厅（按当前登录用户的专属规则算出最终可见价格，不泄露他人白名单） */
    if (method === "GET" && p === "/api/compute/market") {
      pruneStaleProviders();
      const q = String((url && url.searchParams.get("q")) || "").trim().toLowerCase();
      const modelId = String((url && url.searchParams.get("modelId")) || "").trim();
      const onlyFav = url && url.searchParams.get("onlyFav") === "1";
      const onlyFree = url && url.searchParams.get("onlyFree") === "1";
      const onlyIdle = url && url.searchParams.get("onlyIdle") === "1";
      const sort = String((url && url.searchParams.get("sort")) || "best");

      let list = [];
      for (const [, prov] of providers) {
        const view = publicProviderView(prov, user.id);
        if (!view.services.length) continue; // 对该用户无可用服务则隐藏
        if (onlyFav && !view.isFavorite) continue;
        if (onlyIdle && view.state !== "idle") continue;
        if (modelId && !view.services.some((s) => s.modelId === modelId)) continue;
        if (onlyFree && !view.services.some((s) => s.baseCoins === 0)) continue;
        if (q) {
          const hay = `${view.ownerNickname} ${view.ownerUsername} ${view.ownerId}`.toLowerCase();
          if (!hay.includes(q)) continue;
        }
        list.push(view);
      }

      const priceKey = (v) => {
        const target = modelId ? v.services.find((s) => s.modelId === modelId) : v.services[0];
        return target ? target.baseCoins : 999999;
      };
      list.sort((a, b) => {
        if (a.isOwnDevice !== b.isOwnDevice) return a.isOwnDevice ? -1 : 1;
        if (a.isFavorite !== b.isFavorite) return a.isFavorite ? -1 : 1;
        if (sort === "cheapest") return priceKey(a) - priceKey(b);
        if (a.state !== b.state) return a.state === "idle" ? -1 : 1;
        return priceKey(a) - priceKey(b);
      });

      /* 各模型当前市场最低价摘要（供「租用」Tab 参考上限用） */
      const minPrices = {};
      for (const spec of SERVICE_CATALOG) {
        const prices = [];
        for (const v of list) {
          const sv = v.services.find((s) => s.modelId === spec.modelId);
          if (sv && !v.isOwnDevice) prices.push(sv.baseCoins);
        }
        minPrices[spec.modelId] = {
          onlineCount: list.filter((v) => v.services.some((s) => s.modelId === spec.modelId)).length,
          idleCount: list.filter((v) => v.state === "idle" && v.services.some((s) => s.modelId === spec.modelId)).length,
          minCoins: prices.length ? Math.min(...prices) : null,
        };
      }

      return sendJson(res, 200, {
        ok: true,
        self: {
          id: user.id,
          username: user.username || "",
          nickname: user.nickname || user.username || user.id,
          balanceYuan: wallet && wallet.balanceOf ? (wallet.summarize ? wallet.summarize(user, 1).balanceYuan : 0) : 0,
        },
        feeBps: FEE_BPS,
        relayPricing: RELAY_PRICING_PUBLIC,
        providers: list,
        minPrices,
        favorites: Array.from(favSetOf(user.id)),
      });
    }

    /* B. 精确询价（自动派单预估 & 手动模式弹窗列表共用） */
    if (method === "POST" && p === "/api/compute/quote") {
      const body = await readJsonBody(req);
      const modelId = String(body.modelId || "").trim();
      const billingDetail = body.billingDetail || { units: Number(body.units) || 1, activeAddons: [] };
      const qRes = buildQuoteCandidates({
        reqUserId: user.id,
        modelId,
        billingDetail,
        maxUnitCoins: body.maxUnitCoins,
        preferFavorites: body.preferFavorites !== false,
        sortBy: body.sortBy || "best",
        targetDeviceId: String(body.targetDeviceId || "").trim(),
      });
      const strip = (c) => {
        const copy = Object.assign({}, c);
        delete copy._prov;
        return copy;
      };
      return sendJson(res, 200, {
        ok: true,
        modelId,
        billingDetail,
        marketMinCoins: qRes.marketMinCoins,
        marketMinUnitCoins: qRes.marketMinUnitCoins,
        relayPricing: RELAY_PRICING_PUBLIC,
        recommended: qRes.recommended ? strip(qRes.recommended) : null,
        candidates: qRes.allVisible.map(strip),
        eligibleCount: qRes.eligible.length,
      });
    }

    /* C. 收藏分发者 */
    if (method === "GET" && p === "/api/compute/favorites") {
      return sendJson(res, 200, { ok: true, favorites: Array.from(favSetOf(user.id)) });
    }
    if (method === "POST" && p === "/api/compute/favorites/toggle") {
      const body = await readJsonBody(req);
      const targetUid = String(body.targetUserId || "").trim();
      if (!targetUid) return sendJson(res, 400, { ok: false, error: "MISSING_TARGET_UID" });
      const set = favSetOf(user.id);
      let favorited = false;
      if (set.has(targetUid)) set.delete(targetUid);
      else {
        set.add(targetUid);
        favorited = true;
      }
      favoritesByUser[user.id] = Array.from(set).slice(0, 200);
      saveState();
      return sendJson(res, 200, { ok: true, targetUserId: targetUid, favorited, favorites: favoritesByUser[user.id] });
    }

    /* D. 按昵称 / UID 搜索用户（分发侧添加白名单用，只返回公开 id/username/nickname） */
    if (method === "GET" && p === "/api/compute/users/search") {
      const q = String((url && url.searchParams.get("q")) || "").trim();
      if (!q) return sendJson(res, 200, { ok: true, users: [] });
      const found = typeof searchUsers === "function" ? searchUsers(q) : [];
      return sendJson(res, 200, {
        ok: true,
        users: (Array.isArray(found) ? found : []).slice(0, 20).map((u) => ({
          id: u.id,
          username: u.username || "",
          nickname: u.nickname || u.username || u.id,
        })),
      });
    }

    /* 1. 兼容 Phase 0：列出可见在线设备与共享组 */
    if (method === "GET" && p === "/api/compute/my-nodes") {
      pruneStaleProviders();
      const visible = [];
      for (const [, prov] of providers) {
        const view = publicProviderView(prov, user.id);
        if (view.services.length || view.isOwnDevice || isGroupMatched(user.id, prov)) {
          visible.push(view);
        }
      }
      const myGroups = groups
        .filter((g) => g.ownerId === user.id || (Array.isArray(g.members) && g.members.includes(user.id)))
        .map((g) => ({
          id: g.id,
          name: g.name,
          isOwner: g.ownerId === user.id,
          inviteCode: g.ownerId === user.id ? g.inviteCode : "",
          memberCount: (g.members || []).length,
        }));
      return sendJson(res, 200, { ok: true, nodes: visible, groups: myGroups });
    }

    /* 2. 兼容 Phase 0：创建好友共享组 */
    if (method === "POST" && p === "/api/compute/groups") {
      const body = await readJsonBody(req);
      const name = String(body.name || "我的好友算力组").trim().slice(0, 40);
      const grp = {
        id: "cg_" + crypto.randomBytes(6).toString("hex"),
        name: name || "我的好友算力组",
        ownerId: user.id,
        inviteCode: crypto.randomBytes(4).toString("hex").toUpperCase(),
        members: [user.id],
        createdAt: Date.now(),
      };
      groups.push(grp);
      saveGroups();
      return sendJson(res, 200, { ok: true, group: grp });
    }

    /* 3. 兼容 Phase 0：凭邀请码加入好友共享组 */
    if (method === "POST" && p === "/api/compute/groups/join") {
      const body = await readJsonBody(req);
      const code = String(body.inviteCode || "").trim().toUpperCase();
      const grp = groups.find((g) => g.inviteCode === code);
      if (!grp) return sendJson(res, 404, { ok: false, error: "GROUP_NOT_FOUND", message: "邀请码无效" });
      if (!grp.members.includes(user.id)) {
        if (grp.members.length >= 20) return sendJson(res, 400, { ok: false, error: "GROUP_FULL" });
        grp.members.push(user.id);
        saveGroups();
      }
      return sendJson(res, 200, {
        ok: true,
        group: { id: grp.id, name: grp.name, isOwner: grp.ownerId === user.id, memberCount: grp.members.length },
      });
    }

    /* 4. 创建算力任务（统一支持自动派单、手动选节点、白名单免费与鲸圆币冻结托管） */
    if (method === "POST" && p === "/api/compute/jobs") {
      const body = await readJsonBody(req);
      const modelId = String(body.modelId || "").trim();
      const skuId = String(body.skuId || "").trim();
      const reqPubKey = String(body.reqPubKey || "").trim();
      const targetDeviceId = String(body.targetDeviceId || "").trim();
      const preferredDeviceId = String(body.preferredDeviceId || "").trim();
      const excludeDeviceIds = Array.isArray(body.excludeDeviceIds) ? body.excludeDeviceIds : [];
      const billingDetail = body.billingDetail || { units: Number(body.units) || 1, activeAddons: [] };
      if (!modelId || !reqPubKey) {
        return sendJson(res, 400, { ok: false, error: "INVALID_JOB_ARGS" });
      }

      const qRes = buildQuoteCandidates({
        reqUserId: user.id,
        modelId,
        billingDetail,
        maxUnitCoins: targetDeviceId ? null : body.maxUnitCoins, // 手动点选具体节点时不受自动限价拦
        preferFavorites: body.preferFavorites !== false,
        sortBy: body.sortBy || "best",
        targetDeviceId,
        preferredDeviceId,
        excludeDeviceIds,
        excludeDuplicateQueueForReq: !targetDeviceId,
      });

      const picked = qRes.recommended;
      if (!picked || !picked._prov) {
        if (targetDeviceId && qRes.allVisible.length && qRes.allVisible[0].queueFull) {
          const t0 = qRes.allVisible[0];
          return sendJson(res, 429, {
            ok: false,
            error: "PROVIDER_QUEUE_FULL",
            message: t0.maxQueue <= 0 ? "该分发者当前忙碌且未开启排队" : `该节点排队已满（${t0.queueLength}/${t0.maxQueue}），请选择其他节点`,
          });
        }
        return sendJson(res, 404, {
          ok: false,
          error: qRes.marketMinCoins != null ? "NO_PROVIDER_WITHIN_PRICE_CAP" : "NO_AVAILABLE_PROVIDER",
          marketMinCoins: qRes.marketMinCoins,
          marketMinUnitCoins: qRes.marketMinUnitCoins,
          message:
            qRes.marketMinCoins != null
              ? `当前市场最低价约 ${qRes.marketMinCoins} 鲸圆币，超出你的可接受上限`
              : "当前没有空闲或可排队的可用算力节点（支持 " + modelId + "）",
        });
      }

      const chosen = picked._prov;
      const pricing = picked.pricing;
      const maxQ = maxQueueOf(chosen);
      const qNow = cleanProviderQueue(chosen);
      const qTotalNow = qNow.length + pendingQueueCountOf(chosen);
      const needQueue = chosen.state !== "idle" || !!chosen.activeJobId;

      if (needQueue) {
        if (maxQ <= 0 || qTotalNow >= maxQ) {
          return sendJson(res, 429, {
            ok: false,
            error: "PROVIDER_QUEUE_FULL",
            message: maxQ <= 0 ? "该分发者当前忙碌且未开启排队" : `该节点排队已满（${qTotalNow}/${maxQ}），请选择其他节点`,
          });
        }
        /* 反刷队保护：同一需求方在同一提供方队列里最多同时排 1 单（含正在冻结占位中的） */
        const dupInPending = chosen.pendingQueueUsers && chosen.pendingQueueUsers.has(user.id);
        const dupInQueue =
          dupInPending ||
          qNow.some((qid) => {
            const qj = jobs.get(qid);
            return qj && qj.status === "queued" && qj.reqUserId === user.id;
          });
        if (dupInQueue) {
          return sendJson(res, 429, {
            ok: false,
            error: "QUEUE_DUPLICATE_USER",
            message: "你已在该节点的队列中，请等待当前排队任务完成后再提交",
          });
        }
      }

      const jobId = "cj_" + crypto.randomBytes(8).toString("hex");
      const job = {
        jobId,
        mode: body.mode || (pricing.totalCoins > 0 ? "market" : "private"),
        modelId,
        skuId,
        units: billingDetail.units || 1,
        billingDetail,
        pricing,
        escrowFrozenCents: 0,
        escrowSettled: false,
        escrowRefunded: false,
        relayInBytes: 0,
        relayOutBytes: 0,
        relayFeeCharged: false,
        relayBilling: null,
        reqUserId: user.id,
        reqNickname: user.nickname || user.username || user.id,
        provUserId: chosen.userId,
        provKey: chosen.key,
        provDeviceId: chosen.deviceId,
        provConn: chosen.conn,
        reqConn: null,
        reqPubKey,
        provPubKey: "",
        status: needQueue ? "reserving_queue" : "reserving",
        stage: needQueue ? "queued" : "reserving",
        pct: 0,
        commit: null,
        verifyTimer: null,
        queueTtlTimer: null,
        disconnectTimer: null,
        offerTimer: null,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };

      /* 关键竞态修复：在任何 await（钱包冻结）之前**同步预占** Host 槽位或队列占位；
         排队单冻结期间只记在 pendingQueueCount/pendingQueueUsers，冻结成功前绝不进入正式 queue（防提前晋升未付款任务） */
      jobs.set(jobId, job);
      if (needQueue) {
        chosen.pendingQueueCount = pendingQueueCountOf(chosen) + 1;
        if (!chosen.pendingQueueUsers) chosen.pendingQueueUsers = new Set();
        chosen.pendingQueueUsers.add(user.id);
      } else {
        chosen.state = "busy";
        chosen.activeJobId = jobId;
      }

      const releasePendingQueueSlot = () => {
        if (chosen.pendingQueueCount > 0) chosen.pendingQueueCount--;
        if (chosen.pendingQueueUsers) chosen.pendingQueueUsers.delete(user.id);
      };

      const rollbackSyncReservation = () => {
        clearJobQueueTimers(job);
        jobs.delete(jobId);
        if (needQueue) {
          releasePendingQueueSlot();
          chosen.queue = chosen.queue.filter((id) => id !== jobId);
        } else if (chosen.activeJobId === jobId) {
          chosen.activeJobId = "";
          chosen.state = "idle";
          tryPromoteNextInQueue(chosen);
        }
      };

      /* 付费单（>0 币）先冻结鲸圆币再发 JOB_OFFER 或正式入队；0 币规则直接跳过钱包 */
      if (pricing.totalCents > 0) {
        let fr = null;
        try {
          fr = await escrowFreeze(job);
        } catch (freezeErr) {
          rollbackSyncReservation();
          return sendJson(res, 500, {
            ok: false,
            error: "ESCROW_FREEZE_FAILED",
            message: String((freezeErr && freezeErr.message) || freezeErr || "托管冻结失败"),
          });
        }
        if (!fr || !fr.ok) {
          rollbackSyncReservation();
          return sendJson(res, 402, {
            ok: false,
            error: (fr && fr.code) || "BALANCE_INSUFFICIENT",
            message: (fr && fr.error) || "鲸圆币余额不足，无法委托该算力任务",
            needCoins: pricing.totalCoins,
            balanceYuan: fr && fr.balanceYuan,
          });
        }
      }

      if (needQueue) {
        releasePendingQueueSlot();
        job.status = "queued";
        /* 若在冻结期间提供方恰好变空闲且未掉线，立刻直接晋升，不让已付款任务滞留在空队里 */
        if (chosen.conn && !chosen.conn.socket.destroyed && chosen.state === "idle" && !chosen.activeJobId) {
          dispatchJobToProvider(chosen, job);
          job.offerTimer = setTimeout(() => {
            job.offerTimer = null;
            if (job.status === "offered") {
              failActiveJobByProvider(
                job,
                "provider_offer_timeout",
                "算力提供方接单响应超时，托管鲸圆币已全额退回",
                { promoteNext: true },
              ).catch(() => {});
            }
          }, offerTimeoutMs);
          if (job.offerTimer.unref) job.offerTimer.unref();
          return sendJson(res, 200, {
            ok: true,
            jobId,
            status: "offered",
            pricing,
            provider: publicProviderView(chosen, user.id),
            iceServers: DEFAULT_ICE_SERVERS,
          });
        }
        /* 懒加载轻量入队：仅占内存约 400B 描述符，零 OSS/带宽/提供方负载；超时或断线自动出队并 100% 退币 */
        chosen.queue.push(jobId);
        const pos = chosen.queue.length;
        notifyQueuePositions(chosen);
        job.queueTtlTimer = setTimeout(() => {
          job.queueTtlTimer = null;
          if (job.status === "queued") evictQueuedJob(job, "queue_timeout");
        }, QUEUE_TTL_MS);
        if (job.queueTtlTimer.unref) job.queueTtlTimer.unref();

        job.disconnectTimer = setTimeout(() => {
          job.disconnectTimer = null;
          if (job.status === "queued" && !job.reqConn) evictQueuedJob(job, "requester_disconnected");
        }, QUEUE_DISCONNECT_GRACE_MS);
        if (job.disconnectTimer.unref) job.disconnectTimer.unref();

        return sendJson(res, 200, {
          ok: true,
          jobId,
          status: "queued",
          queuePosition: pos,
          queueLength: chosen.queue.length,
          maxQueue: maxQ,
          pricing,
          provider: publicProviderView(chosen, user.id),
          iceServers: DEFAULT_ICE_SERVERS,
        });
      }

      dispatchJobToProvider(chosen, job);
      job.offerTimer = setTimeout(() => {
        job.offerTimer = null;
        if (job.status === "offered") {
          failActiveJobByProvider(
            job,
            "provider_offer_timeout",
            "算力提供方接单响应超时，托管鲸圆币已全额退回",
            { promoteNext: true },
          ).catch(() => {});
        }
      }, offerTimeoutMs);
      if (job.offerTimer.unref) job.offerTimer.unref();

      return sendJson(res, 200, {
        ok: true,
        jobId,
        status: "offered",
        pricing,
        provider: publicProviderView(chosen, user.id),
        iceServers: DEFAULT_ICE_SERVERS,
      });
    }

    /* 5. 任务子路由：/api/compute/jobs/:jobId/... */
    const mJob = /^\/api\/compute\/jobs\/([a-zA-Z0-9_-]+)(?:\/([a-zA-Z0-9_-]+))?$/.exec(p);
    if (mJob) {
      const jobId = mJob[1];
      const action = mJob[2] || "";
      const job = jobs.get(jobId);
      if (!job) return sendJson(res, 404, { ok: false, error: "JOB_NOT_FOUND" });
      if (user.id !== job.reqUserId && user.id !== job.provUserId) {
        return sendJson(res, 403, { ok: false, error: "FORBIDDEN" });
      }

      if (method === "GET" && !action) {
        return sendJson(res, 200, {
          ok: true,
          job: {
            jobId: job.jobId,
            modelId: job.modelId,
            skuId: job.skuId,
            status: job.status,
            stage: job.stage,
            pct: job.pct,
            provPubKey: job.provPubKey || "",
            acceptedAt: job.acceptedAt || 0,
            error: job.error || "",
            errorDetail: job.errorDetail || "",
            providerCancelled: !!job.providerCancelled,
            refunded: !!job.escrowRefunded,
            commit: job.commit
              ? {
                  transport: job.commit.transport,
                  getUrl: job.commit.getUrl,
                  needAuth: !!job.commit.needAuth,
                  cipherSize: job.commit.cipherSize,
                  hashCipher: job.commit.hashCipher,
                  hashPlain: job.commit.hashPlain,
                  outputMeta: job.commit.outputMeta || {},
                }
              : null,
            pricing: job.pricing,
            relayBilling: job.relayBilling || null,
            createdAt: job.createdAt,
            updatedAt: job.updatedAt,
          },
        });
      }

      if (method === "POST" && action === "cancel") {
        const body = await readJsonBody(req).catch(() => ({}));
        if (["settled", "cancelled", "failed", "disputed"].includes(job.status)) {
          return sendJson(res, 200, {
            ok: true,
            status: job.status,
            alreadyTerminal: true,
            refunded: !!job.escrowRefunded,
            forfeited: !!job.requesterForfeited,
          });
        }
        /* 提供方主动取消或关闭服务：计入 1 次失败并记录在案，全额退还需求方，并立即反馈给需求方 */
        if (user.id === job.provUserId && user.id !== job.reqUserId) {
          const reason = body.reason === "provider_stopped" ? "provider_stopped" : "provider_cancelled";
          const detail =
            String(body.detail || "").trim() ||
            (reason === "provider_stopped"
              ? "算力提供方已主动关闭算力分发服务，本次任务已终止，托管鲸圆币已全额退回"
              : "算力提供方已主动取消当前任务，托管鲸圆币已全额退回");
          await failActiveJobByProvider(job, reason, detail, { promoteNext: reason === "provider_cancelled" });
          const prov = job.provKey ? providers.get(job.provKey) : null;
          if (reason === "provider_stopped" && prov) evictAllQueuedForProvider(prov, "provider_offline");
          return sendJson(res, 200, {
            ok: true,
            status: "failed",
            providerCancelled: true,
            recordedFailure: true,
            refunded: true,
          });
        }
        /* 同账号自测时提供方侧显式标记 role="provider" 也按提供方主动取消处理 */
        if (user.id === job.provUserId && body.role === "provider") {
          const reason = body.reason === "provider_stopped" ? "provider_stopped" : "provider_cancelled";
          const detail =
            String(body.detail || "").trim() ||
            (reason === "provider_stopped"
              ? "算力提供方已主动关闭算力分发服务，本次任务已终止，托管鲸圆币已全额退回"
              : "算力提供方已主动取消当前任务，托管鲸圆币已全额退回");
          await failActiveJobByProvider(job, reason, detail, { promoteNext: reason === "provider_cancelled" });
          const prov = job.provKey ? providers.get(job.provKey) : null;
          if (reason === "provider_stopped" && prov) evictAllQueuedForProvider(prov, "provider_offline");
          return sendJson(res, 200, {
            ok: true,
            status: "failed",
            providerCancelled: true,
            recordedFailure: true,
            refunded: true,
          });
        }

        const wasQueued = job.status === "queued";
        if (wasQueued) {
          evictQueuedJob(job, "cancelled");
          return sendJson(res, 200, {
            ok: true,
            status: "cancelled",
            refunded: true,
            forfeited: false,
            lossless: true,
            reason: "queue_cancel",
          });
        }

        const startedRef = Number(job.acceptedAt || job.createdAt) || Date.now();
        const elapsedMs = Math.max(0, Date.now() - startedRef);
        const isTimedOut = elapsedMs > timeoutLosslessMs;
        const isActiveOnProvider = ["matched", "running", "delivering"].includes(job.status);
        const isExplicitUserCancel = body.byUser === true || body.reason === "user_cancel";

        job.status = "cancelled";
        clearJobQueueTimers(job);
        if (job.verifyTimer) {
          clearTimeout(job.verifyTimer);
          job.verifyTimer = null;
        }

        const prov = job.provKey ? providers.get(job.provKey) : null;

        /* 需求方主动取消正在执行中的付费单且未超时（≤ 15 分钟）：消费不退，结算给提供方补偿已消耗 GPU 算力 */
        if (isExplicitUserCancel && isActiveOnProvider && !isTimedOut && job.escrowFrozenCents > 0) {
          job.error = "requester_cancelled_forfeit";
          job.requesterForfeited = true;
          job.updatedAt = Date.now();
          await escrowSettle(job, { isRequesterCancelForfeit: true });
          relayStore.removeJobSlots(jobId);
          if (job.provConn) {
            wsSend(job.provConn, {
              type: "JOB_CANCEL",
              jobId,
              reason: "requester_cancelled",
              forfeited: true,
              settledCoins: job.pricing ? job.pricing.totalCoins : 0,
            });
          }
          if (prov && prov.activeJobId === job.jobId) {
            prov.activeJobId = "";
            tryPromoteNextInQueue(prov);
          }
          return sendJson(res, 200, {
            ok: true,
            status: "cancelled",
            refunded: false,
            forfeited: true,
            lossless: false,
            timedOut: false,
            settledCoins: job.pricing ? job.pricing.totalCoins : 0,
            elapsedMs,
          });
        }

        /* 超时（> 15 分钟）无损关闭 / 尚未接单 / 免费单 / 非主动技术异常：100% 全额退回 */
        job.error = isTimedOut ? "timeout_cancel" : String(body.reason || "cancelled");
        job.updatedAt = Date.now();
        await escrowRefund(job, job.error);
        relayStore.removeJobSlots(jobId);
        if (job.provConn) {
          wsSend(job.provConn, {
            type: "JOB_CANCEL",
            jobId,
            reason: job.error,
            timedOut: isTimedOut,
            forfeited: false,
          });
        }
        if (prov && prov.activeJobId === job.jobId) {
          prov.activeJobId = "";
          tryPromoteNextInQueue(prov);
        }
        return sendJson(res, 200, {
          ok: true,
          status: "cancelled",
          refunded: true,
          forfeited: false,
          lossless: true,
          timedOut: isTimedOut,
          elapsedMs,
        });
      }

      if (method === "POST" && action === "relay-slot") {
        const body = await readJsonBody(req);
        const dir = body.direction === "out" ? "out" : "in";
        const cipherSize = Math.max(0, Number(body.cipherSize) || 0);
        const projectedIn = dir === "in" ? Math.max(job.relayInBytes || 0, cipherSize) : job.relayInBytes || 0;
        const projectedOut = dir === "out" ? Math.max(job.relayOutBytes || 0, cipherSize) : job.relayOutBytes || 0;
        const estFee = calculateRelayFee(projectedIn + projectedOut);
        /* 输入侧申请中转前先校验需求方余额，余额不足尽早拦截（不浪费提供方 GPU 推理） */
        if (dir === "in" && wallet && estFee.cents > 0 && typeof getUserById === "function") {
          const payer = getUserById(job.reqUserId);
          const availCents = payer && typeof wallet.balanceOf === "function" ? Number(wallet.balanceOf(payer)) || 0 : 0;
          if (payer && availCents + 1e-9 < estFee.cents) {
            return sendJson(res, 402, {
              ok: false,
              error: "RELAY_BALANCE_INSUFFICIENT",
              message: `鲸圆币余额不足，无法支付云端中转流量费（预计需 ${estFee.coins} 鲸圆币）`,
              needCoins: estFee.coins,
              relayPricing: RELAY_PRICING_PUBLIC,
            });
          }
        }
        const slot = relayStore.issueSlot({
          jobId,
          direction: dir,
          cipherSize,
          hashCipher: body.hashCipher,
        });
        /* 预登记中转字节数（OSS 直传模式以此为准；本地临时槽会在 PUT 完成时刷新为实收字节数） */
        if (dir === "in") job.relayInBytes = Math.max(job.relayInBytes || 0, cipherSize);
        else job.relayOutBytes = Math.max(job.relayOutBytes || 0, cipherSize);
        return sendJson(res, 200, Object.assign({ ok: true, relayPricing: RELAY_PRICING_PUBLIC, estimatedRelayFee: estFee }, slot));
      }

      if (method === "POST" && action === "commit") {
        if (user.id !== job.provUserId) return sendJson(res, 403, { ok: false, error: "FORBIDDEN" });
        if (["settled", "cancelled", "failed", "disputed"].includes(job.status)) {
          return sendJson(res, 409, { ok: false, error: "JOB_ALREADY_TERMINAL", status: job.status });
        }
        const body = await readJsonBody(req);
        applyOutputCommit(job, body);
        return sendJson(res, 200, { ok: true, status: "delivering" });
      }

      if (method === "POST" && action === "ready") {
        if (user.id !== job.reqUserId) return sendJson(res, 403, { ok: false, error: "FORBIDDEN" });
        if (!job.commit || !job.commit.kOutBase64) {
          return sendJson(res, 409, { ok: false, error: "OUTPUT_NOT_COMMITTED" });
        }
        const body = await readJsonBody(req);
        if (job.commit.hashCipher && body.hashCipher && body.hashCipher !== job.commit.hashCipher) {
          return sendJson(res, 400, { ok: false, error: "CIPHER_HASH_MISMATCH" });
        }
        job.status = "verifying";
        if (!job.verifyTimer) {
          job.verifyTimer = setTimeout(() => {
            if (job.status === "verifying") {
              job.status = "settled";
              if (job.commit) job.commit.kOutBase64 = "";
              escrowSettle(job);
              relayStore.removeJobSlots(jobId);
            }
          }, VERIFY_WINDOW_MS);
          if (job.verifyTimer.unref) job.verifyTimer.unref();
        }
        return sendJson(res, 200, { ok: true, kOutBase64: job.commit.kOutBase64, verifyDeadlineMs: VERIFY_WINDOW_MS });
      }

      if (method === "POST" && action === "accept") {
        if (user.id !== job.reqUserId) return sendJson(res, 403, { ok: false, error: "FORBIDDEN" });
        if (job.verifyTimer) { clearTimeout(job.verifyTimer); job.verifyTimer = null; }
        job.status = "settled";
        if (job.commit) job.commit.kOutBase64 = "";
        await escrowSettle(job);
        relayStore.removeJobSlots(jobId);
        const prov = job.provKey ? providers.get(job.provKey) : null;
        if (prov && prov.activeJobId === job.jobId) {
          prov.activeJobId = "";
          tryPromoteNextInQueue(prov);
        }
        return sendJson(res, 200, {
          ok: true,
          status: "settled",
          pricing: job.pricing,
          relayBilling: job.relayBilling || null,
        });
      }

      if (method === "POST" && action === "dispute") {
        if (user.id !== job.reqUserId) return sendJson(res, 403, { ok: false, error: "FORBIDDEN" });
        const body = await readJsonBody(req);
        if (job.verifyTimer) { clearTimeout(job.verifyTimer); job.verifyTimer = null; }
        job.status = "disputed";
        job.disputeReason = String(body.reason || "verify_failed");
        if (job.commit) job.commit.kOutBase64 = "";
        recordProviderOutcome(job.provUserId, false, 0);
        await escrowRefund(job, "dispute:" + job.disputeReason);
        relayStore.removeJobSlots(jobId);
        const prov = job.provKey ? providers.get(job.provKey) : null;
        if (prov && prov.activeJobId === job.jobId) {
          prov.activeJobId = "";
          tryPromoteNextInQueue(prov);
        }
        return sendJson(res, 200, { ok: true, status: "disputed" });
      }
    }

    /* 6. 临时密文兜底槽（只透传加密后的 CipherFile，拉完即删） */
    const mBlob = /^\/api\/compute\/relay-blob\/([a-f0-9]{16,64})$/.exec(p);
    if (mBlob) {
      const slot = relayStore.getSlot(mBlob[1]);
      if (!slot) return sendJson(res, 404, { ok: false, error: "RELAY_SLOT_EXPIRED" });
      const job = jobs.get(slot.jobId);
      if (!job || (user.id !== job.reqUserId && user.id !== job.provUserId)) {
        return sendJson(res, 403, { ok: false, error: "FORBIDDEN" });
      }

      if (method === "PUT") {
        const ws = fs.createWriteStream(slot.filePath);
        let received = 0;
        return await new Promise((resolve) => {
          req.on("data", (chunk) => {
            received += chunk.length;
            if (received > slot.maxBytes) {
              try { ws.destroy(); } catch {}
              try { if (fs.existsSync(slot.filePath)) fs.unlinkSync(slot.filePath); } catch {}
              sendJson(res, 413, { ok: false, error: "BLOB_TOO_LARGE" });
              try { req.destroy(); } catch {}
              resolve();
            }
          });
          ws.on("finish", () => {
            slot.uploaded = true;
            if (slot.direction === "out") job.relayOutBytes = Math.max(job.relayOutBytes || 0, received);
            else job.relayInBytes = Math.max(job.relayInBytes || 0, received);
            sendJson(res, 200, { ok: true, bytes: received });
            resolve();
          });
          ws.on("error", (e) => {
            sendJson(res, 500, { ok: false, error: String((e && e.message) || e) });
            resolve();
          });
          req.pipe(ws);
        });
      }

      if (method === "GET") {
        if (!slot.uploaded || !fs.existsSync(slot.filePath)) {
          return sendJson(res, 404, { ok: false, error: "BLOB_NOT_READY" });
        }
        const st = fs.statSync(slot.filePath);
        res.writeHead(200, {
          "Content-Type": "application/octet-stream",
          "Content-Length": String(st.size),
        });
        const rs = fs.createReadStream(slot.filePath);
        rs.on("end", () => {
          try { if (fs.existsSync(slot.filePath)) fs.unlinkSync(slot.filePath); } catch {}
        });
        rs.pipe(res);
        return;
      }
    }

    return sendJson(res, 404, { ok: false, error: "COMPUTE_ROUTE_NOT_FOUND" });
  }

  function getMetrics() {
    let activeJobs = 0;
    let queuedJobs = 0;
    for (const [, j] of jobs) {
      if (!j) continue;
      if (j.status === "queued") queuedJobs++;
      else if (["reserving", "offered", "matched", "running", "delivering", "verifying"].includes(j.status)) activeJobs++;
    }
    const ossConfigured = !!(
      String(process.env.MTNODE_COMPUTE_OSS_BUCKET || "").trim() &&
      String(process.env.MTNODE_COMPUTE_OSS_ENDPOINT || "").trim() &&
      String(process.env.MTNODE_COMPUTE_OSS_ACCESS_KEY_ID || "").trim() &&
      String(process.env.MTNODE_COMPUTE_OSS_ACCESS_KEY_SECRET || "").trim()
    );
    return {
      providers: providers.size,
      activeJobs,
      queuedJobs,
      jobsInMemory: jobs.size,
      wsConnections,
      relayMode: ossConfigured ? "oss" : "local_ephemeral",
      stateWriteCount: saveStateWriteCount,
    };
  }

  function close() {
    clearInterval(jobGcTimer);
    flushStateSync();
    for (const [, j] of jobs) {
      if (j.verifyTimer) clearTimeout(j.verifyTimer);
      clearJobQueueTimers(j);
    }
    jobs.clear();
    for (const [, p] of providers) {
      try { if (p.conn && p.conn.socket) p.conn.socket.destroy(); } catch {}
    }
    providers.clear();
    relayStore.close();
  }

  return {
    handleHttp,
    handleUpgrade,
    getMetrics,
    flushState: flushStateSync,
    sweepTerminalJobs,
    close,
  };
}
