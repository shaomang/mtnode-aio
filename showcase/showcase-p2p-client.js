"use strict";
/**
 * MTNode 展示区 — 主进程 P2P 静默客户端与做种引擎（showcase/showcase-p2p-client.js）。
 *
 * 特点：
 *   · 复用 compute/compute-ws-client.js（RFC6455 WS 客户端）与 compute/compute-p2p.js（Chromium WebRTC DataChannel）；
 *   · 看过即分享（静默缓存 + 立即向 Tracker 广播 have_add）；
 *   · 支持守护种子模式（superSeeder）：后台自动发现低种子（<2）内容并拉取置顶做种；
 *   · 支持 single-flight 去重，防止同一文件被多次并发拉取。
 */

const crypto = require("crypto");
const fs = require("fs");
const { ComputeWsClient, httpJson } = require("../compute/compute-ws-client.js");
const { createP2pManager } = require("../compute/compute-p2p.js");

const MAX_CONCURRENT_UPLOADS = 3;
const CONNECT_TIMEOUT_MS = 10000;
const SUPER_SEED_INTERVAL_MS = 3 * 60 * 1000;

function toWsUrl(serverUrl, peerId) {
  const base = String(serverUrl || "").trim().replace(/\/+$/, "");
  if (!base) return "";
  const wsBase = base.replace(/^https:/i, "wss:").replace(/^http:/i, "ws:");
  return `${wsBase}/api/showcase/p2p/ws?peerId=${encodeURIComponent(peerId)}`;
}

function createShowcaseP2pClient(opts = {}) {
  const cache = opts.cache;
  const getAuth = typeof opts.getAuth === "function" ? opts.getAuth : () => ({ serverUrl: "", token: "" });
  const getP2pManager = typeof opts.getP2pManager === "function" ? opts.getP2pManager : () => null;
  const onStatus = typeof opts.onStatus === "function" ? opts.onStatus : () => {};
  const log = typeof opts.log === "function" ? opts.log : () => {};

  let ownP2p = null;
  function p2pInst() {
    const shared = getP2pManager();
    if (shared) return shared;
    if (!ownP2p) ownP2p = createP2pManager({});
    return ownP2p;
  }

  let ws = null;
  let connected = false;
  let iceServers = null;
  let onlinePeers = 0;
  let trackedHashes = 0;
  let activeUploads = 0;
  let activeDownloads = 0;
  let superSeedTimer = null;
  let superSeedRunning = false;
  let stopped = false;

  const pendingQueries = new Map(); // reqId -> { resolve, reject, timer }
  const pendingAccepts = new Map(); // transferId -> { resolve, reject, timer }
  const inFlightFetches = new Map(); // sha256 -> Promise
  const activeSessions = new Map(); // transferId -> { sess, role, peerId }

  function statusSnapshot() {
    const st = cache.getStats();
    return {
      connected,
      peerId: st.peerId,
      onlinePeers,
      trackedHashes,
      activeUploads,
      activeDownloads,
      superSeeder: st.superSeeder,
      autoSeed: st.autoSeed,
      blobCount: st.blobCount,
      totalBytes: st.totalBytes,
      maxBytes: st.maxBytes,
    };
  }

  function emitStatus() {
    try { onStatus(statusSnapshot()); } catch {}
  }

  function sendWs(obj) {
    if (!ws || !connected) return false;
    return ws.sendJson(obj);
  }

  function announceAdd(hashes) {
    const arr = Array.isArray(hashes) ? hashes.filter(Boolean) : [];
    if (arr.length) sendWs({ type: "have_add", hashes: arr });
  }

  function announceRemove(hashes) {
    const arr = Array.isArray(hashes) ? hashes.filter(Boolean) : [];
    if (arr.length) sendWs({ type: "have_remove", hashes: arr });
  }

  function ensureConnected() {
    if (stopped) return;
    if (ws) return;
    const auth = getAuth() || {};
    const stats = cache.getStats();
    const url = toWsUrl(auth.serverUrl, stats.peerId);
    if (!url) return;

    ws = new ComputeWsClient({ url, token: auth.token || "", autoReconnect: true });
    ws.on("open", () => {
      connected = true;
      const curStats = cache.getStats();
      const hashes = curStats.autoSeed ? cache.listHashes() : [];
      sendWs({
        type: "hello",
        peerId: curStats.peerId,
        superSeeder: !!curStats.superSeeder,
        hashes,
      });
      emitStatus();
    });
    ws.on("close", () => {
      connected = false;
      for (const [rid, pq] of pendingQueries) {
        clearTimeout(pq.timer);
        pq.reject(new Error("tracker_disconnected"));
        pendingQueries.delete(rid);
      }
      for (const [tid, pa] of pendingAccepts) {
        clearTimeout(pa.timer);
        pa.reject(new Error("tracker_disconnected"));
        pendingAccepts.delete(tid);
      }
      emitStatus();
    });
    ws.on("error", (err) => {
      log("[showcase-p2p] ws error: " + ((err && err.message) || err));
    });
    ws.on("message", (msg) => {
      handleTrackerMessage(msg);
    });
    ws.connect();
    scheduleSuperSeeder();
  }

  function sendHelloRefresh() {
    if (!connected) return;
    const curStats = cache.getStats();
    const hashes = curStats.autoSeed ? cache.listHashes() : [];
    sendWs({
      type: "hello",
      peerId: curStats.peerId,
      superSeeder: !!curStats.superSeeder,
      hashes,
    });
  }

  function handleTrackerMessage(msg) {
    if (!msg || typeof msg !== "object") return;
    const t = String(msg.type || "");
    if (t === "hello_ack") {
      if (Array.isArray(msg.iceServers)) iceServers = msg.iceServers;
      onlinePeers = Number(msg.onlinePeers) || 0;
      trackedHashes = Number(msg.trackedHashes) || 0;
      emitStatus();
      return;
    }
    if (t === "peers_result") {
      const pq = pendingQueries.get(String(msg.reqId || ""));
      if (pq) {
        clearTimeout(pq.timer);
        pendingQueries.delete(String(msg.reqId || ""));
        pq.resolve(msg.peers || {});
      }
      return;
    }
    if (t === "signal_error") {
      const tid = String(msg.transferId || "");
      const pa = pendingAccepts.get(tid);
      if (pa) {
        clearTimeout(pa.timer);
        pendingAccepts.delete(tid);
        pa.reject(new Error(String(msg.error || "signal_error")));
      }
      const entry = activeSessions.get(tid);
      if (entry && entry.onReject) {
        entry.onReject(new Error(String(msg.error || "signal_error")));
      }
      return;
    }
    if (t === "signal") {
      const fromPeerId = String(msg.fromPeerId || "");
      const transferId = String(msg.transferId || "");
      const kind = String(msg.kind || "");
      const payload = msg.payload || {};

      if (kind === "pull_request") {
        handleIncomingPullRequest({ fromPeerId, transferId, payload });
        return;
      }
      if (kind === "pull_accept") {
        const pa = pendingAccepts.get(transferId);
        if (pa) {
          clearTimeout(pa.timer);
          pendingAccepts.delete(transferId);
          pa.resolve(payload);
        }
        return;
      }
      if (kind === "pull_reject") {
        const pa = pendingAccepts.get(transferId);
        if (pa) {
          clearTimeout(pa.timer);
          pendingAccepts.delete(transferId);
          pa.reject(new Error(String(payload.reason || "pull_rejected")));
        }
        const entry = activeSessions.get(transferId);
        if (entry && entry.onReject) entry.onReject(new Error(String(payload.reason || "pull_rejected")));
        return;
      }
      const entry = activeSessions.get(transferId);
      if (!entry) return;
      if (kind === "offer" || kind === "answer" || kind === "ice") {
        entry.sess.handleRemoteSignal(kind, payload);
      }
    }
  }

  async function handleIncomingPullRequest({ fromPeerId, transferId, payload }) {
    const sha256 = String((payload && payload.sha256) || "").trim().toLowerCase();
    const rejectPull = (reason) => {
      sendWs({
        type: "signal",
        toPeerId: fromPeerId,
        transferId,
        kind: "pull_reject",
        payload: { reason },
      });
    };

    const stats = cache.getStats();
    if (!stats.autoSeed && !stats.superSeeder) return rejectPull("seeding_disabled");
    if (activeUploads >= MAX_CONCURRENT_UPLOADS) return rejectPull("seeder_busy");
    const blobPath = cache.getBlobPath(sha256);
    if (!blobPath) {
      announceRemove([sha256]);
      return rejectPull("blob_missing");
    }

    activeUploads++;
    sendWs({ type: "upload_stat", delta: 1 });
    emitStatus();

    let sess = null;
    try {
      sess = await p2pInst().openSession({
        sessionId: "sc_" + transferId,
        role: "answerer",
        iceServers,
        timeoutMs: CONNECT_TIMEOUT_MS,
        sendSignal: (signalKind, sigPayload) => {
          sendWs({
            type: "signal",
            toPeerId: fromPeerId,
            transferId,
            kind: signalKind,
            payload: sigPayload,
          });
        },
      });
      activeSessions.set(transferId, { sess, role: "answerer", peerId: fromPeerId, sha256 });
      /* 先就绪 answerer 会话并写入 activeSessions，再发 pull_accept 通知请求方发起 offer，彻底消除信令竞态 */
      sendWs({
        type: "signal",
        toPeerId: fromPeerId,
        transferId,
        kind: "pull_accept",
        payload: { sha256 },
      });
      await sess.waitOpen();
      await sess.sendFile(blobPath, sha256);
    } catch (err) {
      log("[showcase-p2p] upload failed: " + ((err && err.message) || err));
    } finally {
      activeSessions.delete(transferId);
      try { if (sess) sess.close(); } catch {}
      activeUploads = Math.max(0, activeUploads - 1);
      sendWs({ type: "upload_stat", delta: -1 });
      emitStatus();
    }
  }

  function queryPeers(hashes) {
    ensureConnected();
    if (!connected) {
      return Promise.reject(new Error("tracker_offline"));
    }
    const reqId = "q_" + crypto.randomBytes(6).toString("hex");
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingQueries.delete(reqId);
        reject(new Error("query_peers_timeout"));
      }, 8000);
      pendingQueries.set(reqId, { resolve, reject, timer });
      sendWs({ type: "query_peers", reqId, hashes });
    });
  }

  async function pullFromPeer(candidate, meta, onProgress) {
    const transferId = "tr_" + crypto.randomBytes(8).toString("hex");
    const tmpPath = cache.makeTempFilePath("sc");
    let sess = null;
    let rejectEarly = null;
    const earlyPromise = new Promise((_, reject) => {
      rejectEarly = reject;
    });

    try {
      /* 阶段 1：先发 pull_request 并等待对端回复 pull_accept，确保对端 answerer 已就绪 */
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pendingAccepts.delete(transferId);
          reject(new Error("pull_accept_timeout"));
        }, 6000);
        pendingAccepts.set(transferId, { resolve, reject, timer });
        const sent = sendWs({
          type: "signal",
          toPeerId: candidate.peerId,
          transferId,
          kind: "pull_request",
          payload: { sha256: meta.sha256, size: meta.size || 0 },
        });
        if (!sent) {
          clearTimeout(timer);
          pendingAccepts.delete(transferId);
          reject(new Error("tracker_offline"));
        }
      });

      /* 阶段 2：收到 pull_accept 后创建 offerer 会话发起 WebRTC offer/ice 并接收文件 */
      sess = await p2pInst().openSession({
        sessionId: "sc_" + transferId,
        role: "offerer",
        iceServers,
        timeoutMs: CONNECT_TIMEOUT_MS,
        sendSignal: (signalKind, sigPayload) => {
          sendWs({
            type: "signal",
            toPeerId: candidate.peerId,
            transferId,
            kind: signalKind,
            payload: sigPayload,
          });
        },
      });
      activeSessions.set(transferId, {
        sess,
        role: "offerer",
        peerId: candidate.peerId,
        onReject: (err) => {
          if (rejectEarly) rejectEarly(err);
        },
      });

      const recvPromise = sess.receiveFile(tmpPath, onProgress);
      await Promise.race([sess.waitOpen(), earlyPromise]);
      const recvRes = await Promise.race([recvPromise, earlyPromise]);
      const committed = await cache.commitTempBlob(tmpPath, {
        sha256: meta.sha256,
        name: meta.name,
        mime: meta.mime,
        itemId: meta.itemId,
        pinned: !!meta.pinned,
      });
      // 看过即静默分享：立刻通知 Tracker 我已有该文件，若发生 LRU 淘汰则同步下线旧哈希
      if (cache.getStats().autoSeed) announceAdd([meta.sha256]);
      if (committed.evicted && committed.evicted.length) announceRemove(committed.evicted);
      emitStatus();
      return {
        ok: true,
        path: committed.path,
        size: recvRes.size,
        sha256: committed.sha256,
        origin: "download",
        pinned: !!meta.pinned,
        source: "p2p",
        peerId: candidate.peerId,
      };
    } catch (err) {
      try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
      throw err;
    } finally {
      activeSessions.delete(transferId);
      try { if (sess) sess.close(); } catch {}
    }
  }

  function fetchBlob(optsFetch = {}) {
    const sha256 = String(optsFetch.sha256 || "").trim().toLowerCase();
    if (!sha256 || !/^[a-f0-9]{64}$/.test(sha256)) {
      return Promise.resolve({ ok: false, code: "INVALID_HASH", error: "无效的文件哈希" });
    }
    const localHit = cache.getBlobPath(sha256);
    if (localHit) {
      const info = cache.getBlobInfo ? cache.getBlobInfo(sha256) : null;
      return Promise.resolve({
        ok: true,
        path: localHit,
        size: (info && info.size) || Number(optsFetch.size) || 0,
        origin: (info && info.origin) || "",
        pinned: !!(info && info.pinned),
        sha256,
        source: "cache",
      });
    }
    if (inFlightFetches.has(sha256)) {
      return inFlightFetches.get(sha256);
    }

    const job = (async () => {
      activeDownloads++;
      emitStatus();
      try {
        ensureConnected();
        if (!connected) {
          // 稍微等一下刚建连的握手
          await new Promise((r) => setTimeout(r, 1200));
        }
        if (!connected) {
          return { ok: false, code: "TRACKER_OFFLINE", error: "P2P 追踪网络未连接，请稍后重试" };
        }
        const peerMap = await queryPeers([sha256]);
        const candidates = Array.isArray(peerMap[sha256]) ? peerMap[sha256] : [];
        if (!candidates.length) {
          return { ok: false, code: "NO_SEEDERS", error: "当前暂无在线分享节点，待作者或守护节点上线后可自动拉取" };
        }
        let lastErr = null;
        for (const cand of candidates.slice(0, 3)) {
          try {
            return await pullFromPeer(cand, {
              sha256,
              size: optsFetch.size,
              name: optsFetch.name,
              mime: optsFetch.mime,
              itemId: optsFetch.itemId,
              pinned: !!optsFetch.pinned,
            }, optsFetch.onProgress);
          } catch (err) {
            lastErr = err;
          }
        }
        return {
          ok: false,
          code: "P2P_FAILED",
          error: "P2P 连接失败（可能是网络 NAT 限制或节点已离线）：" + ((lastErr && lastErr.message) || "unknown"),
        };
      } finally {
        activeDownloads = Math.max(0, activeDownloads - 1);
        inFlightFetches.delete(sha256);
        emitStatus();
      }
    })();

    inFlightFetches.set(sha256, job);
    return job;
  }

  async function runSuperSeederTick() {
    if (stopped || superSeedRunning) return;
    const st = cache.getStats();
    if (!st.superSeeder) return;
    const auth = getAuth() || {};
    const base = String(auth.serverUrl || "").trim().replace(/\/+$/, "");
    if (!base) return;
    superSeedRunning = true;
    try {
      const r = await httpJson(`${base}/api/showcase/p2p/low-seed`, {
        method: "GET",
        token: auth.token || "",
        timeoutMs: 15000,
      });
      const tasks = r && r.json && Array.isArray(r.json.tasks) ? r.json.tasks : [];
      for (const task of tasks) {
        if (stopped || !cache.getStats().superSeeder) break;
        if (cache.hasBlob(task.sha256)) continue;
        if (cache.isDismissed && cache.isDismissed(task.sha256)) continue;
        await fetchBlob({
          sha256: task.sha256,
          size: task.size,
          name: task.name,
          mime: task.mime,
          itemId: task.itemId,
          pinned: true,
        });
      }
    } catch {
    } finally {
      superSeedRunning = false;
    }
  }

  function scheduleSuperSeeder() {
    if (superSeedTimer) return;
    superSeedTimer = setInterval(() => {
      runSuperSeederTick().catch(() => {});
    }, SUPER_SEED_INTERVAL_MS);
    if (superSeedTimer.unref) superSeedTimer.unref();
  }

  function startIfNeeded() {
    const st = cache.getStats();
    if (st.superSeeder || (st.autoSeed && st.blobCount > 0)) {
      ensureConnected();
      if (st.superSeeder) {
        setTimeout(() => runSuperSeederTick().catch(() => {}), 6000);
      }
    }
  }

  function shutdown() {
    stopped = true;
    if (superSeedTimer) {
      clearInterval(superSeedTimer);
      superSeedTimer = null;
    }
    for (const [, pq] of pendingQueries) {
      clearTimeout(pq.timer);
      pq.reject(new Error("shutdown"));
    }
    pendingQueries.clear();
    for (const [, pa] of pendingAccepts) {
      clearTimeout(pa.timer);
      pa.reject(new Error("shutdown"));
    }
    pendingAccepts.clear();
    for (const [, entry] of activeSessions) {
      try { entry.sess.close(); } catch {}
    }
    activeSessions.clear();
    if (ws) {
      try { ws.close(); } catch {}
      ws = null;
    }
    if (ownP2p) {
      try { ownP2p.shutdown(); } catch {}
      ownP2p = null;
    }
    connected = false;
  }

  function abortUploadsForHashes(hashes) {
    const set = new Set(
      (Array.isArray(hashes) ? hashes : [hashes])
        .map((h) => String(h || "").trim().toLowerCase())
        .filter(Boolean),
    );
    if (!set.size) return;
    for (const [tid, entry] of activeSessions) {
      if (entry && entry.role === "answerer" && entry.sha256 && set.has(entry.sha256)) {
        try { entry.sess.close(); } catch {}
        activeSessions.delete(tid);
      }
    }
  }

  return {
    ensureConnected,
    startIfNeeded,
    sendHelloRefresh,
    announceAdd,
    announceRemove,
    abortUploadsForHashes,
    fetchBlob,
    statusSnapshot,
    shutdown,
  };
}

module.exports = {
  createShowcaseP2pClient,
};
