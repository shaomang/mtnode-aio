"use strict";
/**
 * Electron 内置 Chromium WebRTC RTCDataChannel 桥接执行体（零 C++ 原生依赖）。
 *
 * 协议：
 *   · 主进程通过 computeP2pBridge.onCommand 下发 createPeer / setRemote / addIce / sendChunk / close；
 *   · 本脚本通过 RTCPeerConnection + 有序 RTCDataChannel 完成 ICE 打洞与 64KiB 分片收发；
 *   · 严格背压：bufferedAmount 超过 4 MiB 通知主进程暂停，跌破 512 KiB 通知恢复。
 */
(function () {
  const bridge = window.computeP2pBridge;
  if (!bridge) return;

  const peers = new Map(); // sessionId -> { pc, dc, role, remoteSet, pendingIce, sendQueue, backpressured }
  const cmdQueues = new Map(); // sessionId -> Promise chain（串行执行同会话命令，防 setRemote 抢在 createPeer 之前）
  const HIGH_WATER = 2 * 1024 * 1024;
  const LOW_WATER = 512 * 1024;
  const DEFAULT_ICE = [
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

  function emit(event, payload) {
    bridge.send(event, payload);
  }

  function flushSendQueue(sessionId, entry) {
    if (!entry || !entry.dc || entry.dc.readyState !== "open") return;
    while (entry.sendQueue.length > 0) {
      if (entry.dc.bufferedAmount >= HIGH_WATER) {
        if (!entry.backpressured) {
          entry.backpressured = true;
          emit("dc_backpressure", { sessionId, bufferedAmount: entry.dc.bufferedAmount });
        }
        return;
      }
      const item = entry.sendQueue.shift();
      try {
        if (item.text != null) {
          entry.dc.send(String(item.text));
        } else if (item.data) {
          entry.dc.send(item.data);
        }
      } catch (err) {
        entry.sendQueue.length = 0;
        emit("dc_error", { sessionId, message: String((err && err.message) || "dc_send_failed") });
        return;
      }
    }
    if (entry.backpressured && entry.dc.bufferedAmount <= LOW_WATER) {
      entry.backpressured = false;
      emit("dc_drain", { sessionId, bufferedAmount: entry.dc.bufferedAmount });
    }
  }

  function wireChannel(sessionId, dc, entry) {
    dc.binaryType = "arraybuffer";
    dc.bufferedAmountLowThreshold = LOW_WATER;

    dc.onopen = () => {
      flushSendQueue(sessionId, entry);
      emit("dc_open", { sessionId });
    };
    dc.onclose = () => {
      if (entry) entry.sendQueue.length = 0;
      emit("dc_close", { sessionId });
    };
    dc.onerror = (err) => {
      if (entry) entry.sendQueue.length = 0;
      emit("dc_error", { sessionId, message: String((err && err.message) || "dc_error") });
    };
    dc.onbufferedamountlow = () => {
      if (entry) {
        entry.backpressured = false;
        flushSendQueue(sessionId, entry);
      }
      emit("dc_drain", { sessionId, bufferedAmount: dc.bufferedAmount });
    };
    dc.onmessage = (ev) => {
      const data = ev.data;
      if (data instanceof ArrayBuffer) {
        emit("dc_chunk", { sessionId, data: new Uint8Array(data) });
      } else if (typeof data === "string") {
        emit("dc_text", { sessionId, text: data });
      }
    };
  }

  async function createPeer(cmd) {
    const { sessionId, role, iceServers } = cmd;
    closePeer(sessionId);

    const pc = new RTCPeerConnection({
      iceServers: Array.isArray(iceServers) && iceServers.length ? iceServers : DEFAULT_ICE,
      iceCandidatePoolSize: 4,
    });
    const entry = { pc, dc: null, role, remoteSet: false, pendingIce: [], sendQueue: [], backpressured: false };
    peers.set(sessionId, entry);

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        emit("ice", { sessionId, candidate: ev.candidate.toJSON() });
      }
    };
    pc.onconnectionstatechange = () => {
      emit("state", { sessionId, state: pc.connectionState, iceState: pc.iceConnectionState });
    };
    pc.oniceconnectionstatechange = () => {
      emit("state", { sessionId, state: pc.connectionState, iceState: pc.iceConnectionState });
    };

    if (role === "offerer") {
      const dc = pc.createDataChannel("mtnode-compute", { ordered: true });
      entry.dc = dc;
      wireChannel(sessionId, dc, entry);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      emit("sdp", { sessionId, signalKind: "offer", sdp: pc.localDescription.toJSON() });
    } else {
      pc.ondatachannel = (ev) => {
        entry.dc = ev.channel;
        wireChannel(sessionId, ev.channel, entry);
      };
    }
  }

  async function setRemote(cmd) {
    const { sessionId, sdp } = cmd;
    const entry = peers.get(sessionId);
    if (!entry || !entry.pc || !sdp) return;
    if (sdp.type === "answer" && entry.pc.signalingState !== "have-local-offer") return;
    if (sdp.type === "offer" && entry.pc.signalingState !== "stable") return;
    await entry.pc.setRemoteDescription(new RTCSessionDescription(sdp));
    entry.remoteSet = true;
    const queued = entry.pendingIce.splice(0);
    for (const c of queued) {
      try {
        await entry.pc.addIceCandidate(new RTCIceCandidate(c));
      } catch {}
    }
    if (sdp.type === "offer") {
      const answer = await entry.pc.createAnswer();
      await entry.pc.setLocalDescription(answer);
      emit("sdp", { sessionId, signalKind: "answer", sdp: entry.pc.localDescription.toJSON() });
    }
  }

  async function addIce(cmd) {
    const { sessionId, candidate } = cmd;
    const entry = peers.get(sessionId);
    if (!entry || !entry.pc || !candidate) return;
    /* 对端 SDP 尚未 setRemoteDescription 前先缓存在队列，避免 addIceCandidate 抛出 InvalidStateError 被吞掉丢公网候选 */
    if (!entry.remoteSet || !entry.pc.remoteDescription) {
      if (entry.pendingIce.length < 128) entry.pendingIce.push(candidate);
      return;
    }
    try {
      await entry.pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch {}
  }

  function sendChunk(cmd) {
    const { sessionId, data, text } = cmd;
    const entry = peers.get(sessionId);
    if (!entry || !entry.dc || entry.dc.readyState !== "open") {
      emit("dc_error", { sessionId, message: "dc_not_open" });
      return;
    }
    if (text != null) {
      entry.sendQueue.push({ text: String(text) });
    } else if (data) {
      const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
      entry.sendQueue.push({ data: u8 });
    }
    flushSendQueue(sessionId, entry);
  }

  function closePeer(sessionId) {
    const entry = peers.get(sessionId);
    if (!entry) return;
    entry.sendQueue.length = 0;
    peers.delete(sessionId);
    try { if (entry.dc) entry.dc.close(); } catch {}
    try { if (entry.pc) entry.pc.close(); } catch {}
  }

  bridge.onCommand((cmd) => {
    if (!cmd || !cmd.op) return;
    const sid = String(cmd.sessionId || "_global");
    const run = async () => {
      try {
        if (cmd.op === "createPeer") await createPeer(cmd);
        else if (cmd.op === "setRemote") await setRemote(cmd);
        else if (cmd.op === "addIce") await addIce(cmd);
        else if (cmd.op === "sendChunk") sendChunk(cmd);
        else if (cmd.op === "closePeer") closePeer(cmd.sessionId);
      } catch (e) {
        emit("dc_error", {
          sessionId: cmd.sessionId,
          message: String((e && e.message) || e),
        });
      }
    };
    if (cmd.op === "sendChunk") {
      run();
      return;
    }
    const prev = cmdQueues.get(sid) || Promise.resolve();
    const next = prev.then(run, run);
    cmdQueues.set(sid, next);
    if (cmd.op === "closePeer") {
      next.finally(() => {
        if (cmdQueues.get(sid) === next) cmdQueues.delete(sid);
      });
    }
  });

  emit("ready", { at: Date.now() });
})();
