"use strict";
/**
 * MTNode 展示区 — 零依赖 WebSocket P2P 追踪器与 WebRTC 信令中继（store-saas/showcase-p2p.mjs）。
 *
 * 职责：
 *   · 维护在线做种节点内存表（peerId -> hashes Set + activeUploads + superSeeder）；
 *   · 按内容哈希（sha256）聚合可提供下载的在线节点（优先守护种子 superSeeder，其次活跃上传最少）；
 *   · 点对点转发 WebRTC 信令（pull_request / pull_reject / offer / answer / ice）；
 *   · 绝不触碰任何媒体正文或文件字节，纯内存态（不污染 db.json）。
 */

import crypto from "node:crypto";

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const PEER_STALE_MS = 65 * 1000;
const MAX_HASHES_PER_PEER = 20000;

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
    "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
  });
  res.end(body);
}

function isValidHash(h) {
  return typeof h === "string" && /^[a-f0-9]{64}$/i.test(h);
}

export function createShowcaseP2p(opts = {}) {
  const getItemsList = typeof opts.getItemsList === "function" ? opts.getItemsList : () => [];
  const isAdmin = typeof opts.isAdmin === "function" ? opts.isAdmin : () => false;

  const peers = new Map(); // peerId -> peerEntry
  const hashToPeers = new Map(); // sha256 -> Set<peerId>

  function sendWs(peer, obj) {
    if (!peer || !peer.socket || peer.socket.destroyed || !peer.socket.writable) return false;
    try {
      peer.socket.write(encodeServerFrame(1, JSON.stringify(obj)));
      return true;
    } catch {
      return false;
    }
  }

  function addHashes(peer, hashes) {
    if (!peer || !Array.isArray(hashes)) return;
    for (const raw of hashes) {
      if (peer.hashes.size >= MAX_HASHES_PER_PEER) break;
      const h = String(raw || "").trim().toLowerCase();
      if (!isValidHash(h)) continue;
      peer.hashes.add(h);
      let set = hashToPeers.get(h);
      if (!set) {
        set = new Set();
        hashToPeers.set(h, set);
      }
      set.add(peer.peerId);
    }
  }

  function removeHashes(peer, hashes) {
    if (!peer || !Array.isArray(hashes)) return;
    for (const raw of hashes) {
      const h = String(raw || "").trim().toLowerCase();
      if (!peer.hashes.delete(h)) continue;
      const set = hashToPeers.get(h);
      if (set) {
        set.delete(peer.peerId);
        if (set.size === 0) hashToPeers.delete(h);
      }
    }
  }

  function removePeer(peerId) {
    const peer = peers.get(peerId);
    if (!peer) return;
    peers.delete(peerId);
    for (const h of peer.hashes) {
      const set = hashToPeers.get(h);
      if (set) {
        set.delete(peerId);
        if (set.size === 0) hashToPeers.delete(h);
      }
    }
    peer.hashes.clear();
    try {
      if (peer.socket && !peer.socket.destroyed) peer.socket.destroy();
    } catch {}
  }

  function sweepStale() {
    const now = Date.now();
    for (const [pid, p] of peers) {
      if (now - p.lastPingAt > PEER_STALE_MS) {
        removePeer(pid);
      }
    }
  }

  const sweepTimer = setInterval(sweepStale, 20 * 1000);
  if (sweepTimer.unref) sweepTimer.unref();

  function queryPeersForHashes(hashes, requesterPeerId) {
    const out = {};
    for (const raw of Array.isArray(hashes) ? hashes : []) {
      const h = String(raw || "").trim().toLowerCase();
      if (!isValidHash(h)) continue;
      const set = hashToPeers.get(h);
      if (!set || set.size === 0) {
        out[h] = [];
        continue;
      }
      const candidates = [];
      for (const pid of set) {
        if (requesterPeerId && pid === requesterPeerId) continue;
        const p = peers.get(pid);
        if (!p || !p.socket || p.socket.destroyed) continue;
        candidates.push({
          peerId: p.peerId,
          superSeeder: !!p.superSeeder,
          activeUploads: Math.max(0, Number(p.activeUploads) || 0),
          username: p.username || "",
        });
      }
      candidates.sort((a, b) => {
        if (a.superSeeder !== b.superSeeder) return a.superSeeder ? -1 : 1;
        return a.activeUploads - b.activeUploads;
      });
      out[h] = candidates.slice(0, 12);
    }
    return out;
  }

  function getSeederStats(hashes) {
    const list = Array.isArray(hashes) ? hashes : [];
    const perHash = [];
    let maxSeeders = 0;
    let minSeeders = list.length ? Infinity : 0;
    let superSeederOnline = false;
    const uniquePeers = new Set();

    for (const raw of list) {
      const h = String(raw || "").trim().toLowerCase();
      const set = hashToPeers.get(h);
      let count = 0;
      if (set) {
        for (const pid of set) {
          const p = peers.get(pid);
          if (!p) continue;
          count++;
          uniquePeers.add(pid);
          if (p.superSeeder) superSeederOnline = true;
        }
      }
      if (count > maxSeeders) maxSeeders = count;
      if (count < minSeeders) minSeeders = count;
      perHash.push({ sha256: h, seederCount: count });
    }
    if (!Number.isFinite(minSeeders)) minSeeders = 0;
    return {
      seederCount: uniquePeers.size,
      minHashSeeders: minSeeders,
      maxHashSeeders: maxSeeders,
      superSeederOnline,
      perHash,
    };
  }

  function handleMessage(peer, msg) {
    if (!msg || typeof msg !== "object") return;
    peer.lastPingAt = Date.now();
    const type = String(msg.type || "");
    if (type === "ping" || type === "PING") {
      sendWs(peer, { type: "pong", ts: Date.now() });
      return;
    }
    if (type === "hello") {
      peer.superSeeder = !!msg.superSeeder;
      peer.hashes.clear();
      // 清理旧的 hash 映射后再重登记
      for (const [h, set] of hashToPeers) {
        set.delete(peer.peerId);
        if (set.size === 0) hashToPeers.delete(h);
      }
      addHashes(peer, msg.hashes);
      sendWs(peer, {
        type: "hello_ack",
        peerId: peer.peerId,
        iceServers: DEFAULT_ICE_SERVERS,
        onlinePeers: peers.size,
        trackedHashes: hashToPeers.size,
      });
      return;
    }
    if (type === "have_add") {
      addHashes(peer, msg.hashes);
      return;
    }
    if (type === "have_remove") {
      removeHashes(peer, msg.hashes);
      return;
    }
    if (type === "upload_stat") {
      const delta = Number(msg.delta) || 0;
      peer.activeUploads = Math.max(0, Math.min(64, (peer.activeUploads || 0) + delta));
      return;
    }
    if (type === "query_peers") {
      const result = queryPeersForHashes(msg.hashes, peer.peerId);
      sendWs(peer, {
        type: "peers_result",
        reqId: String(msg.reqId || ""),
        peers: result,
      });
      return;
    }
    if (type === "signal") {
      const toPeerId = String(msg.toPeerId || "").trim();
      const target = peers.get(toPeerId);
      if (!target) {
        sendWs(peer, {
          type: "signal_error",
          transferId: String(msg.transferId || ""),
          toPeerId,
          error: "peer_offline",
        });
        return;
      }
      sendWs(target, {
        type: "signal",
        fromPeerId: peer.peerId,
        transferId: String(msg.transferId || ""),
        kind: String(msg.kind || ""),
        payload: msg.payload || null,
      });
    }
  }

  function handleUpgrade(req, socket, head, authFn) {
    let url;
    try {
      url = new URL(req.url || "/", "http://local");
    } catch {
      return Promise.resolve(false);
    }
    const p = url.pathname.replace(/\/+$/, "") || "/";
    if (p !== "/api/showcase/p2p/ws") return Promise.resolve(false);

    return Promise.resolve(typeof authFn === "function" ? authFn(req) : null)
      .then((user) => {
        const wsKey = req.headers["sec-websocket-key"];
        if (!wsKey) {
          socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
          socket.destroy();
          return true;
        }
        const peerIdRaw = String(url.searchParams.get("peerId") || "").trim();
        const peerId = /^[A-Za-z0-9_-]{6,64}$/.test(peerIdRaw)
          ? peerIdRaw
          : "sc_" + crypto.randomBytes(8).toString("hex");

        // 同 peerId 顶掉旧连接
        if (peers.has(peerId)) removePeer(peerId);

        const accept = crypto.createHash("sha1").update(String(wsKey) + WS_GUID).digest("base64");
        socket.write(
          "HTTP/1.1 101 Switching Protocols\r\n" +
            "Upgrade: websocket\r\n" +
            "Connection: Upgrade\r\n" +
            `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
        );

        const peer = {
          peerId,
          socket,
          userId: user && user.id ? String(user.id) : "",
          username: user && user.username ? String(user.username) : "",
          isAdmin: !!(user && isAdmin(user)),
          superSeeder: false,
          hashes: new Set(),
          activeUploads: 0,
          connectedAt: Date.now(),
          lastPingAt: Date.now(),
        };
        peers.set(peerId, peer);

        const parser = createServerFrameParser((opcode, payload) => {
          peer.lastPingAt = Date.now();
          if (opcode === 0x8) {
            removePeer(peerId);
            return;
          }
          if (opcode === 0x9) {
            try { socket.write(encodeServerFrame(0xa, payload)); } catch {}
            return;
          }
          if (opcode === 0xa) return;
          if (opcode === 0x1) {
            try {
              const msg = JSON.parse(payload.toString("utf8"));
              handleMessage(peer, msg);
            } catch {}
          }
        });

        socket.on("data", (chunk) => {
          try { parser(chunk); } catch { removePeer(peerId); }
        });
        socket.on("close", () => removePeer(peerId));
        socket.on("error", () => removePeer(peerId));
        if (head && head.length) {
          try { parser(head); } catch { removePeer(peerId); }
        }
        return true;
      })
      .catch(() => {
        try { socket.destroy(); } catch {}
        return true;
      });
  }

  function handleHttp({ res, p, method }) {
    if (method === "GET" && p === "/api/showcase/p2p/stats") {
      let superCount = 0;
      for (const peer of peers.values()) {
        if (peer.superSeeder) superCount++;
      }
      sendJson(res, 200, {
        ok: true,
        onlinePeers: peers.size,
        superSeeders: superCount,
        trackedHashes: hashToPeers.size,
      });
      return true;
    }

    if (method === "GET" && p === "/api/showcase/p2p/low-seed") {
      const items = getItemsList();
      const tasks = [];
      for (const it of items) {
        const files = it && it.bundle && Array.isArray(it.bundle.files) ? it.bundle.files : [];
        for (const f of files) {
          if (!f || !isValidHash(f.sha256)) continue;
          const set = hashToPeers.get(f.sha256.toLowerCase());
          const count = set ? set.size : 0;
          if (count > 0 && count < 2) {
            tasks.push({
              itemId: it.id,
              sha256: f.sha256.toLowerCase(),
              size: Number(f.size) || 0,
              name: String(f.name || ""),
              mime: String(f.mime || ""),
              seederCount: count,
            });
          }
        }
        if (tasks.length >= 30) break;
      }
      sendJson(res, 200, { ok: true, tasks });
      return true;
    }

    return false;
  }

  function close() {
    clearInterval(sweepTimer);
    for (const pid of [...peers.keys()]) removePeer(pid);
  }

  return {
    handleUpgrade,
    handleHttp,
    getSeederStats,
    queryPeersForHashes,
    handleMessage,
    peers,
    hashToPeers,
    close,
  };
}
