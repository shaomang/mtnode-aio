"use strict";
/**
 * MTNode 展示区 — 主进程 P2P 静默客户端与做种引擎（showcase/showcase-p2p-client.js）。
 *
 * 特点：
 *   · 复用 compute/compute-ws-client.js（RFC6455 WS 客户端）与 compute/compute-p2p.js（Chromium WebRTC DataChannel）；
 *   · 协议 v2 分片传输（256 KiB/片 + 每片 SHA-256 校验）：支持多用户同时并发拉取（Swarm，最多 4 节点）；
 *   · 持久化断点续传（showcase-cache/partials/）：断链/失败/重启后不丢进度，下次仅拉未完成分片；
 *   · 100% 向下兼容 v1 整文件传输节点；
 *   · 看过即分享 + 守护种子模式 + single-flight 去重。
 */

const crypto = require("crypto");
const fs = require("fs");
const { ComputeWsClient, httpJson } = require("../compute/compute-ws-client.js");
const { createP2pManager } = require("../compute/compute-p2p.js");

const DEFAULT_PIECE_BYTES = 256 * 1024; // 256 KiB
const FRAME_BYTES = 64 * 1024; // 64 KiB
const MAX_CONCURRENT_UPLOADS = 6;
const MAX_SWARM_PEERS = 4;
const CONNECT_TIMEOUT_MS = 12000;
const ACCEPT_TIMEOUT_MS = 7000;
const PIECE_STALL_TIMEOUT_MS = 15000;
const UPLOAD_IDLE_TIMEOUT_MS = 35000;
const ENDGAME_STALL_MS = 3000;
const MAX_RETRY_ROUNDS = 2;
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
  const wsFactory = typeof opts.createWsClient === "function" ? opts.createWsClient : (cfg) => new ComputeWsClient(cfg);
  const onStatus = typeof opts.onStatus === "function" ? opts.onStatus : () => {};
  const log = typeof opts.log === "function" ? opts.log : () => {};

  const pieceBytesCfg = Math.max(16 * 1024, Number(opts.pieceBytes) || DEFAULT_PIECE_BYTES);
  const maxSwarmPeersCfg = Math.max(1, Math.min(8, Number(opts.maxSwarmPeers) || MAX_SWARM_PEERS));
  const connectTimeoutCfg = Math.max(500, Number(opts.connectTimeoutMs) || CONNECT_TIMEOUT_MS);
  const acceptTimeoutCfg = Math.max(500, Number(opts.acceptTimeoutMs) || ACCEPT_TIMEOUT_MS);
  const pieceStallCfg = Math.max(500, Number(opts.pieceStallMs) || PIECE_STALL_TIMEOUT_MS);
  const retryDelaysCfg = Array.isArray(opts.retryDelaysMs) ? opts.retryDelaysMs : [1200, 2500];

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
  const activeSessions = new Map(); // transferId -> { sess, role, peerId, sha256, onReject }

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

    ws = wsFactory({ url, token: auth.token || "", autoReconnect: true });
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

  /** v2 做种分片服务循环：按请求方的 get_piece 请求精准读取区间并附带片哈希回传 */
  function servePiecesOnSession(sess, blobPath, fileSize) {
    return new Promise((resolve, reject) => {
      const fd = fs.openSync(blobPath, "r");
      let finished = false;
      let idleTimer = null;
      let workQueue = Promise.resolve();

      const resetIdle = () => {
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(() => finish(null), UPLOAD_IDLE_TIMEOUT_MS);
        if (idleTimer.unref) idleTimer.unref();
      };

      const finish = (err) => {
        if (finished) return;
        finished = true;
        if (idleTimer) {
          clearTimeout(idleTimer);
          idleTimer = null;
        }
        try { fs.closeSync(fd); } catch {}
        if (err) reject(err);
        else resolve();
      };

      const streamPiece = async (req) => {
        if (finished || (sess.isClosed && sess.isClosed())) return;
        const index = Number(req.index);
        const offset = Number(req.offset);
        const length = Number(req.length);
        if (
          !Number.isInteger(index) ||
          index < 0 ||
          !Number.isInteger(offset) ||
          offset < 0 ||
          !Number.isInteger(length) ||
          length <= 0 ||
          length > 1024 * 1024 ||
          offset + length > fileSize
        ) {
          sess.sendText(JSON.stringify({ kind: "piece_error", index, error: "invalid_range" }));
          return;
        }
        const buf = Buffer.allocUnsafe(length);
        let readTotal = 0;
        while (readTotal < length) {
          const n = fs.readSync(fd, buf, readTotal, length - readTotal, offset + readTotal);
          if (n <= 0) break;
          readTotal += n;
        }
        if (readTotal !== length) {
          sess.sendText(JSON.stringify({ kind: "piece_error", index, error: "short_read" }));
          return;
        }
        const pieceHash = crypto.createHash("sha256").update(buf).digest("hex");
        sess.sendText(JSON.stringify({ kind: "piece_begin", index, offset, length, pieceHash }));
        for (let pos = 0; pos < length; pos += FRAME_BYTES) {
          if (finished || (sess.isClosed && sess.isClosed())) return;
          if (typeof sess.waitDrain === "function") await sess.waitDrain();
          const slice = Buffer.from(buf.subarray(pos, Math.min(length, pos + FRAME_BYTES)));
          sess.sendBinary(slice);
        }
        if (typeof sess.waitDrain === "function") await sess.waitDrain();
        sess.sendText(JSON.stringify({ kind: "piece_end", index, length, pieceHash }));
        resetIdle();
      };

      sess.setHandlers({
        onText: (txt) => {
          let m = null;
          try { m = JSON.parse(txt); } catch {}
          if (!m || typeof m !== "object") return;
          if (m.kind === "done") {
            finish(null);
            return;
          }
          if (m.kind === "get_piece") {
            resetIdle();
            workQueue = workQueue
              .then(() => streamPiece(m))
              .catch((e) => finish(e));
          }
        },
        onClose: () => finish(null),
        onError: (err) => finish(err),
      });
      resetIdle();
    });
  }

  async function handleIncomingPullRequest({ fromPeerId, transferId, payload }) {
    const sha256 = String((payload && payload.sha256) || "").trim().toLowerCase();
    const reqProto = Number(payload && payload.protocol) || 1;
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

    let fileSize = 0;
    try {
      fileSize = fs.statSync(blobPath).size;
    } catch {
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
        timeoutMs: connectTimeoutCfg,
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
      const supportsV2 = reqProto >= 2 && typeof sess.setHandlers === "function" && typeof sess.sendText === "function";
      /* 先就绪 answerer 会话并写入 activeSessions，再发 pull_accept 通知请求方发起 offer，彻底消除信令竞态 */
      sendWs({
        type: "signal",
        toPeerId: fromPeerId,
        transferId,
        kind: "pull_accept",
        payload: supportsV2
          ? { sha256, protocol: 2, size: fileSize, pieceSize: pieceBytesCfg }
          : { sha256 },
      });
      await sess.waitOpen();
      if (supportsV2) {
        await servePiecesOnSession(sess, blobPath, fileSize);
      } else {
        await sess.sendFile(blobPath, sha256);
      }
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

  /** 建立单个对等连接，协商 v2 分片或回退 v1 */
  async function openPeerChannel(candidate, meta) {
    const transferId = "tr_" + crypto.randomBytes(8).toString("hex");
    let sess = null;
    let rejectEarly = null;
    const earlyPromise = new Promise((_, reject) => {
      rejectEarly = reject;
    });

    try {
      const acceptPayload = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pendingAccepts.delete(transferId);
          reject(new Error("pull_accept_timeout"));
        }, acceptTimeoutCfg);
        pendingAccepts.set(transferId, { resolve, reject, timer });
        const sent = sendWs({
          type: "signal",
          toPeerId: candidate.peerId,
          transferId,
          kind: "pull_request",
          payload: {
            sha256: meta.sha256,
            size: meta.size || 0,
            protocol: 2,
            pieceSize: pieceBytesCfg,
          },
        });
        if (!sent) {
          clearTimeout(timer);
          pendingAccepts.delete(transferId);
          reject(new Error("tracker_offline"));
        }
      });

      const remoteProto = Number(acceptPayload && acceptPayload.protocol) || 1;
      const remoteSize = Number(acceptPayload && acceptPayload.size) || Number(meta.size) || 0;
      const remotePieceSize = Math.max(16 * 1024, Number(acceptPayload && acceptPayload.pieceSize) || pieceBytesCfg);

      sess = await p2pInst().openSession({
        sessionId: "sc_" + transferId,
        role: "offerer",
        iceServers,
        timeoutMs: connectTimeoutCfg,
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
        sha256: meta.sha256,
        onReject: (err) => {
          if (rejectEarly) rejectEarly(err);
        },
      });

      if (remoteProto < 2 || typeof sess.setHandlers !== "function" || typeof sess.sendText !== "function") {
        // v1 老节点降级路径：注意必须在 waitOpen 前挂好 receiveFile，避免丢失首发控制帧
        const tmpPath = cache.makeTempFilePath("sc_v1");
        const recvPromise = sess.receiveFile(tmpPath, (got, tot) => {
          if (typeof meta.onV1Progress === "function") {
            meta.onV1Progress(got, tot || remoteSize || meta.size || 0);
          }
        });
        await Promise.race([sess.waitOpen(), earlyPromise]);
        return {
          mode: "v1",
          peerId: candidate.peerId,
          transferId,
          sess,
          tmpPath,
          recvPromise,
          earlyPromise,
          fileSize: remoteSize,
          close() {
            activeSessions.delete(transferId);
            try { sess.close(); } catch {}
          },
        };
      }

      // v2 多片复用到同一条持久 DataChannel 上
      const conn = {
        mode: "v2",
        peerId: candidate.peerId,
        transferId,
        sess,
        fileSize: remoteSize,
        pieceSize: remotePieceSize,
        closed: false,
        currentReq: null,
        close(sendDone = false) {
          if (conn.closed) return;
          conn.closed = true;
          if (sendDone) {
            try { sess.sendText(JSON.stringify({ kind: "done" })); } catch {}
          }
          if (conn.currentReq) {
            const cr = conn.currentReq;
            conn.currentReq = null;
            clearTimeout(cr.timer);
            cr.reject(new Error("peer_connection_closed"));
          }
          activeSessions.delete(transferId);
          try { sess.close(); } catch {}
        },
      };

      sess.setHandlers({
        onText: (txt) => {
          const cr = conn.currentReq;
          if (!cr) return;
          let m = null;
          try { m = JSON.parse(txt); } catch {}
          if (!m || Number(m.index) !== cr.index) return;
          if (m.kind === "piece_begin") {
            cr.expectedHash = String(m.pieceHash || "").toLowerCase();
            cr.resetTimer();
          } else if (m.kind === "piece_error") {
            conn.currentReq = null;
            clearTimeout(cr.timer);
            cr.reject(new Error(String(m.error || "piece_error")));
          } else if (m.kind === "piece_end") {
            conn.currentReq = null;
            clearTimeout(cr.timer);
            const buf = cr.chunks.length === 1 ? cr.chunks[0] : Buffer.concat(cr.chunks);
            if (buf.length !== cr.length) {
              cr.reject(new Error(`piece_size_mismatch:${buf.length}/${cr.length}`));
              return;
            }
            if (cr.expectedHash) {
              const digest = crypto.createHash("sha256").update(buf).digest("hex");
              if (digest !== cr.expectedHash) {
                cr.reject(new Error("piece_hash_mismatch"));
                return;
              }
            }
            cr.resolve(buf);
          }
        },
        onChunk: (chunk) => {
          const cr = conn.currentReq;
          if (!cr) return;
          const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          cr.chunks.push(b);
          cr.got += b.length;
          cr.resetTimer();
          if (typeof cr.onBytes === "function") cr.onBytes(b.length);
        },
        onClose: () => conn.close(false),
        onError: () => conn.close(false),
      });

      await Promise.race([sess.waitOpen(), earlyPromise]);
      return conn;
    } catch (err) {
      activeSessions.delete(transferId);
      try { if (sess) sess.close(); } catch {}
      throw err;
    }
  }

  function requestPieceOnChannel(conn, spec, onBytes) {
    if (!conn || conn.closed) return Promise.reject(new Error("peer_connection_closed"));
    return new Promise((resolve, reject) => {
      const reqState = {
        index: spec.index,
        length: spec.length,
        chunks: [],
        got: 0,
        expectedHash: "",
        timer: null,
        onBytes,
        resolve,
        reject,
        resetTimer() {
          if (reqState.timer) clearTimeout(reqState.timer);
          reqState.timer = setTimeout(() => {
            if (conn.currentReq === reqState) {
              conn.currentReq = null;
              reject(new Error("piece_stall_timeout"));
              conn.close(false);
            }
          }, pieceStallCfg);
        },
      };
      conn.currentReq = reqState;
      reqState.resetTimer();
      const ok = conn.sess.sendText(JSON.stringify({
        kind: "get_piece",
        index: spec.index,
        offset: spec.offset,
        length: spec.length,
      }));
      if (!ok) {
        conn.currentReq = null;
        clearTimeout(reqState.timer);
        reject(new Error("send_piece_failed"));
      }
    });
  }

  /** 多源并发 + 断点续传主调度器 */
  async function pullSwarm(meta, onProgress) {
    const sha256 = meta.sha256;
    let partial = null;
    let initialDoneBytes = 0;

    if (Number(meta.size) > 0) {
      partial = cache.openPartial(sha256, {
        size: Number(meta.size),
        pieceSize: pieceBytesCfg,
        name: meta.name,
        mime: meta.mime,
        itemId: meta.itemId,
      });
      initialDoneBytes = partial.completedBytes;
    }

    const activeConns = new Set();
    const peersUsed = new Set();
    const peerFailCounts = new Map();
    const speedWindow = []; // { ts, bytes }
    let activeWorkers = 0;
    let lastProgTs = 0;

    const calcSpeed = (now) => {
      const cutoff = now - 3000;
      while (speedWindow.length && speedWindow[0].ts < cutoff) speedWindow.shift();
      let sum = 0;
      for (const s of speedWindow) sum += s.bytes;
      return Math.round(sum / 3);
    };

    const emitProg = (force = false) => {
      if (!partial || typeof onProgress !== "function") return;
      const now = Date.now();
      if (!force && now - lastProgTs < 120) return;
      lastProgTs = now;
      try {
        onProgress(partial.completedBytes, partial.size, {
          activePeers: activeWorkers,
          speedBps: calcSpeed(now),
          resumedBytes: initialDoneBytes,
          donePieces: partial.doneSet.size,
          totalPieces: partial.totalPieces,
        });
      } catch {}
    };

    if (partial && partial.completedBytes > 0) {
      emitProg(true);
    }

    const initPartialIfNeeded = (fileSize, pieceSize) => {
      if (partial) return partial;
      if (!(fileSize > 0)) return null;
      partial = cache.openPartial(sha256, {
        size: fileSize,
        pieceSize: pieceSize || pieceBytesCfg,
        name: meta.name,
        mime: meta.mime,
        itemId: meta.itemId,
      });
      initialDoneBytes = partial.completedBytes;
      emitProg(true);
      return partial;
    };

    // 若本地已持有全部断点分片，直接校验落盘无需网络传输
    if (partial && partial.doneSet.size >= partial.totalPieces) {
      const partPath = partial.partPath;
      partial.close();
      try {
        const committed = await cache.commitTempBlob(partPath, {
          sha256,
          name: meta.name,
          mime: meta.mime,
          itemId: meta.itemId,
          pinned: !!meta.pinned,
        });
        if (cache.getStats().autoSeed) announceAdd([sha256]);
        if (committed.evicted && committed.evicted.length) announceRemove(committed.evicted);
        emitStatus();
        return {
          ok: true,
          path: committed.path,
          size: committed.size,
          sha256: committed.sha256,
          origin: "download",
          pinned: !!meta.pinned,
          source: "p2p",
          resumed: true,
          peersUsed: [],
        };
      } catch {
        cache.removePartial(sha256);
        partial = cache.openPartial(sha256, {
          size: Number(meta.size),
          pieceSize: pieceBytesCfg,
          name: meta.name,
          mime: meta.mime,
          itemId: meta.itemId,
        });
        initialDoneBytes = 0;
      }
    }

    let lastErr = null;
    let sawCandidates = false;
    let v1CompletedResult = null;
    let round = 0;

    try {
      while (round <= MAX_RETRY_ROUNDS && !stopped && !v1CompletedResult) {
        if (partial && partial.doneSet.size >= partial.totalPieces) break;
        if (round > 0) {
          const delayMs = Number(retryDelaysCfg[Math.min(round - 1, retryDelaysCfg.length - 1)]) || 1500;
          await new Promise((r) => setTimeout(r, delayMs));
        }

        const peerMap = await queryPeers([sha256]);
        const candidates = Array.isArray(peerMap[sha256]) ? peerMap[sha256].slice() : [];
        if (!candidates.length) {
          round++;
          continue;
        }
        sawCandidates = true;

        // 按本轮历史失败次数少优先，保留 superSeeder 与低负载排序
        candidates.sort((a, b) => {
          const fa = peerFailCounts.get(a.peerId) || 0;
          const fb = peerFailCounts.get(b.peerId) || 0;
          if (fa !== fb) return fa - fb;
          return 0;
        });

        const pendingQueue = [];
        if (partial) {
          for (let i = 0; i < partial.totalPieces; i++) {
            if (!partial.doneSet.has(i)) pendingQueue.push(i);
          }
        }
        const inFlight = new Map(); // pieceIndex -> { startedAt, peers: Set<peerId> }
        let nextCandIdx = 0;
        const roundUsedPeers = new Set();
        const roundInFlightPeers = new Set();

        const pickNextCandidate = () => {
          while (nextCandIdx < candidates.length) {
            const c = candidates[nextCandIdx++];
            if (!c || !c.peerId) continue;
            if (roundUsedPeers.has(c.peerId) || roundInFlightPeers.has(c.peerId)) continue;
            return c;
          }
          return null;
        };

        const pickNextPiece = (peerId) => {
          if (!partial) return null;
          while (pendingQueue.length > 0) {
            const idx = pendingQueue.shift();
            if (!partial.doneSet.has(idx)) {
              const offset = idx * partial.pieceSize;
              const length = Math.min(partial.pieceSize, partial.size - offset);
              return { index: idx, offset, length };
            }
          }
          // Endgame：尾片卡顿超过阈值时允许其他空闲快节点并行竞争同一尾片
          const now = Date.now();
          for (const [idx, rec] of inFlight.entries()) {
            if (partial.doneSet.has(idx)) continue;
            if (rec.peers.has(peerId)) continue;
            if (pendingQueue.length === 0 && now - rec.startedAt >= ENDGAME_STALL_MS) {
              const offset = idx * partial.pieceSize;
              const length = Math.min(partial.pieceSize, partial.size - offset);
              return { index: idx, offset, length, endgame: true };
            }
          }
          return null;
        };

        const workerCount = Math.min(maxSwarmPeersCfg, candidates.length);
        const workers = [];

        const runWorker = async () => {
          while (!stopped && !v1CompletedResult) {
            if (partial && partial.doneSet.size >= partial.totalPieces) break;
            const cand = pickNextCandidate();
            if (!cand) break;
            roundInFlightPeers.add(cand.peerId);
            let conn = null;
            try {
              conn = await openPeerChannel(cand, {
                sha256,
                size: partial ? partial.size : (meta.size || 0),
                onV1Progress: (got, tot) => {
                  if (typeof onProgress === "function") {
                    onProgress(got, tot, { activePeers: activeWorkers, speedBps: 0, resumedBytes: 0 });
                  }
                },
              });

              if (conn.mode === "v1") {
                roundUsedPeers.add(cand.peerId);
                // 仅当还没有分片或暂无 v2 节点成功时使用 v1 整文件兼容路径
                activeWorkers++;
                activeConns.add(conn);
                peersUsed.add(cand.peerId);
                emitProg(true);
                try {
                  const recvRes = await Promise.race([conn.recvPromise, conn.earlyPromise]);
                  const committed = await cache.commitTempBlob(conn.tmpPath, {
                    sha256,
                    name: meta.name,
                    mime: meta.mime,
                    itemId: meta.itemId,
                    pinned: !!meta.pinned,
                  });
                  if (cache.getStats().autoSeed) announceAdd([sha256]);
                  if (committed.evicted && committed.evicted.length) announceRemove(committed.evicted);
                  emitStatus();
                  v1CompletedResult = {
                    ok: true,
                    path: committed.path,
                    size: recvRes.size,
                    sha256: committed.sha256,
                    origin: "download",
                    pinned: !!meta.pinned,
                    source: "p2p",
                    peerId: cand.peerId,
                    peersUsed: [cand.peerId],
                    resumed: false,
                  };
                  break;
                } catch (e) {
                  try { if (fs.existsSync(conn.tmpPath)) fs.unlinkSync(conn.tmpPath); } catch {}
                  throw e;
                } finally {
                  activeWorkers = Math.max(0, activeWorkers - 1);
                  activeConns.delete(conn);
                }
              }

              // v2 模式：若之前缺少 size，此时按对端声明的真实 size 初始化断点仓库并补全待拉分片
              if (!partial && conn.fileSize > 0) {
                initPartialIfNeeded(conn.fileSize, conn.pieceSize);
                if (partial) {
                  for (let i = 0; i < partial.totalPieces; i++) {
                    if (!partial.doneSet.has(i)) pendingQueue.push(i);
                  }
                }
              }
              if (!partial) {
                // 0 字节空文件极罕见边界
                conn.close(true);
                break;
              }

              activeConns.add(conn);
              activeWorkers++;
              peersUsed.add(cand.peerId);
              emitProg(true);

              try {
                while (!stopped && !v1CompletedResult && !conn.closed && partial.doneSet.size < partial.totalPieces) {
                  const spec = pickNextPiece(cand.peerId);
                  if (!spec) break;
                  let rec = inFlight.get(spec.index);
                  if (!rec) {
                    rec = { startedAt: Date.now(), peers: new Set() };
                    inFlight.set(spec.index, rec);
                  }
                  rec.peers.add(cand.peerId);
                  try {
                    const buf = await requestPieceOnChannel(conn, spec, (deltaBytes) => {
                      speedWindow.push({ ts: Date.now(), bytes: deltaBytes });
                    });
                    if (!partial.doneSet.has(spec.index)) {
                      cache.writePartialPiece(partial, spec.index, buf);
                    }
                    inFlight.delete(spec.index);
                    emitProg(partial.doneSet.size >= partial.totalPieces);
                  } catch (pieceErr) {
                    lastErr = pieceErr;
                    rec.peers.delete(cand.peerId);
                    if (rec.peers.size === 0) {
                      inFlight.delete(spec.index);
                      if (!partial.doneSet.has(spec.index)) {
                        pendingQueue.unshift(spec.index);
                      }
                    }
                    peerFailCounts.set(cand.peerId, (peerFailCounts.get(cand.peerId) || 0) + 1);
                    roundUsedPeers.add(cand.peerId);
                    break;
                  }
                }
              } finally {
                activeWorkers = Math.max(0, activeWorkers - 1);
                activeConns.delete(conn);
                conn.close(partial && partial.doneSet.size >= partial.totalPieces);
              }
            } catch (err) {
              lastErr = err;
              peerFailCounts.set(cand.peerId, (peerFailCounts.get(cand.peerId) || 0) + 1);
              roundUsedPeers.add(cand.peerId);
              if (conn) {
                try { conn.close(false); } catch {}
              }
            } finally {
              roundInFlightPeers.delete(cand.peerId);
            }
          }
        };

        for (let w = 0; w < workerCount; w++) {
          workers.push(runWorker());
        }
        await Promise.all(workers);

        if (v1CompletedResult) {
          if (partial) {
            partial.close();
            cache.removePartial(sha256);
          }
          return v1CompletedResult;
        }
        if (partial && partial.doneSet.size >= partial.totalPieces) break;
        round++;
      }

      if (partial && partial.doneSet.size >= partial.totalPieces) {
        for (const c of activeConns) {
          try { c.close(true); } catch {}
        }
        activeConns.clear();
        const partPath = partial.partPath;
        partial.close();
        try {
          const committed = await cache.commitTempBlob(partPath, {
            sha256,
            name: meta.name,
            mime: meta.mime,
            itemId: meta.itemId,
            pinned: !!meta.pinned,
          });
          if (cache.getStats().autoSeed) announceAdd([sha256]);
          if (committed.evicted && committed.evicted.length) announceRemove(committed.evicted);
          emitStatus();
          return {
            ok: true,
            path: committed.path,
            size: committed.size,
            sha256: committed.sha256,
            origin: "download",
            pinned: !!meta.pinned,
            source: "p2p",
            resumed: initialDoneBytes > 0,
            peersUsed: Array.from(peersUsed),
          };
        } catch (verifyErr) {
          cache.removePartial(sha256);
          return {
            ok: false,
            code: "SHA256_MISMATCH",
            error: "文件完整性校验失败，请重新拉取：" + ((verifyErr && verifyErr.message) || verifyErr),
          };
        }
      }

      // 未全部拉完：刷盘并关闭句柄，完整保留 partials 断点供下次续传
      const partialGot = partial ? partial.completedBytes : 0;
      const partialTotal = partial ? partial.size : (Number(meta.size) || 0);
      if (partial) partial.close();

      if (!sawCandidates) {
        return {
          ok: false,
          code: "NO_SEEDERS",
          partialGot,
          partialTotal,
          error: partialGot > 0
            ? "分享节点暂时离线，已保留断点进度，节点上线后可继续续传"
            : "当前暂无在线分享节点，待作者或守护节点上线后可自动拉取",
        };
      }
      return {
        ok: false,
        code: "P2P_FAILED",
        partialGot,
        partialTotal,
        error: "P2P 传输中断（已保存断点进度）：" + ((lastErr && lastErr.message) || "unknown"),
      };
    } finally {
      for (const c of activeConns) {
        try { c.close(false); } catch {}
      }
      activeConns.clear();
      if (partial && !partial.closed) {
        try { partial.close(); } catch {}
      }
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
          await new Promise((r) => setTimeout(r, 1200));
        }
        if (!connected) {
          const prog = cache.getPartialProgress ? cache.getPartialProgress(sha256) : null;
          return {
            ok: false,
            code: "TRACKER_OFFLINE",
            partialGot: prog ? prog.got : 0,
            partialTotal: prog ? prog.total : (Number(optsFetch.size) || 0),
            error: "P2P 追踪网络未连接，请稍后重试",
          };
        }
        return await pullSwarm({
          sha256,
          size: optsFetch.size,
          name: optsFetch.name,
          mime: optsFetch.mime,
          itemId: optsFetch.itemId,
          pinned: !!optsFetch.pinned,
        }, optsFetch.onProgress);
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
