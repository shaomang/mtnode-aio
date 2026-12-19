"use strict";
/**
 * MTNode 算力共享 — 需求方主进程客户端（Phase 0：自有设备 & 好友私密算力桥）。
 *
 * 完整链路：
 *   1. 白名单参数清洗 + 输入素材收集（拦截 customWorkflowId 与非法路径）
 *   2. X25519 临时密钥协商 → 打包 InputBundle → AES-256-GCM 流式加密
 *   3. 优先 WebRTC P2P 直传 InputCipher（5s 超时自动降级预签名密文槽）
 *   4. 实时透传提供方进度（JOB_PROGRESS）给画布节点 UI
 *   5. 接收 OutputCipher → 校验 SHA-256 → 向云端换取 32B K_out → 本地解密 + 质检探针
 *   6. 质检通过 → 产物落盘到需求方画布资产目录 → 通知云端 ACCEPT → 销毁本地临时沙箱
 */

const fs = require("fs");
const path = require("path");

const computeCrypto = require("./compute-crypto.js");
const computeBundle = require("./compute-bundle.js");
const adapters = require("./compute-adapters.js");
const pricing = require("./compute-pricing.js");
const { ComputeWsClient, httpJson } = require("./compute-ws-client.js");
const { httpStreamPut, httpStreamGet } = require("./compute-p2p.js");

function retryDelay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function retryTransient(fn, opts) {
  const o = opts || {};
  const attempts = Math.max(1, Number(o.attempts) || 3);
  const baseDelayMs = Math.max(100, Number(o.baseDelayMs) || 1000);
  const isAborted = typeof o.isAborted === "function" ? o.isAborted : () => false;
  let lastErr = null;
  for (let i = 0; i < attempts; i++) {
    if (isAborted()) throw new Error("cancelled");
    try {
      return await fn(i);
    } catch (e) {
      lastErr = e;
      const msg = String((e && e.message) || e);
      if (msg === "cancelled" || /_http_4\d\d/.test(msg)) throw e;
    }
    if (i < attempts - 1) {
      await retryDelay(baseDelayMs * Math.pow(2, i));
    }
  }
  throw lastErr || new Error("retry_exhausted");
}

function createComputeClient(opts) {
  const o = opts || {};
  const sandbox = o.sandbox;
  const p2p = o.p2p;
  const pollIntervalMs = Math.max(50, Number(o.pollIntervalMs) || 8000);
  const getAuth = typeof o.getAuth === "function" ? o.getAuth : () => ({ serverUrl: "", token: "" });
  const getDefaultOutDir =
    typeof o.getDefaultOutDir === "function"
      ? o.getDefaultOutDir
      : typeof o.getAssetDir === "function"
        ? o.getAssetDir
        : () => "";
  const onJobRecord = typeof o.onJobRecord === "function" ? o.onJobRecord : () => {};
  const log = typeof o.log === "function" ? o.log : () => {};

  const activeRuns = new Map(); // jobId -> { abort, ws, p2pSession, userCancelled }
  const jobWsHandlers = new Map(); // jobId -> (msg) => void
  let sharedWs = null;
  let sharedWsUrl = "";
  let sharedWsToken = "";
  let sharedWsOpenPromise = null;
  let sharedWsIdleTimer = null;
  let sharedWsConnectCount = 0;

  function closeSharedWsImmediate() {
    if (sharedWsIdleTimer) {
      clearTimeout(sharedWsIdleTimer);
      sharedWsIdleTimer = null;
    }
    if (sharedWs) {
      try { sharedWs.close(); } catch {}
      sharedWs = null;
    }
    sharedWsUrl = "";
    sharedWsToken = "";
    sharedWsOpenPromise = null;
  }

  function scheduleIdleCloseSharedWs() {
    if (jobWsHandlers.size > 0 || !sharedWs) return;
    if (sharedWsIdleTimer) return;
    sharedWsIdleTimer = setTimeout(() => {
      sharedWsIdleTimer = null;
      if (jobWsHandlers.size === 0) closeSharedWsImmediate();
    }, 15000);
    if (sharedWsIdleTimer.unref) sharedWsIdleTimer.unref();
  }

  async function acquireSharedWs({ wsUrl, token }) {
    if (sharedWsIdleTimer) {
      clearTimeout(sharedWsIdleTimer);
      sharedWsIdleTimer = null;
    }
    if (sharedWs && sharedWsUrl === wsUrl && sharedWsToken === token) {
      if (sharedWs.connected) return sharedWs;
      if (sharedWsOpenPromise) {
        await sharedWsOpenPromise;
        return sharedWs;
      }
    } else if (sharedWs) {
      closeSharedWsImmediate();
    }

    const clientWs = new ComputeWsClient({ url: wsUrl, token, autoReconnect: true });
    sharedWs = clientWs;
    sharedWsUrl = wsUrl;
    sharedWsToken = token;
    sharedWsConnectCount++;

    clientWs.on("message", (m) => {
      if (!m || !m.type || !m.jobId) return;
      const fn = jobWsHandlers.get(String(m.jobId));
      if (fn) {
        try { fn(m); } catch {}
      }
    });
    clientWs.on("open", () => {
      for (const jid of jobWsHandlers.keys()) {
        clientWs.sendJson({ type: "JOB_SUBSCRIBE", jobId: jid });
      }
    });

    const p = new Promise((resolve, reject) => {
      if (clientWs.connected) return resolve(clientWs);
      const t = setTimeout(() => {
        clientWs.removeListener("open", onOpen);
        clientWs.removeListener("error", onErr);
        if (sharedWsOpenPromise === p) sharedWsOpenPromise = null;
        reject(new Error("ws_connect_timeout"));
      }, 10000);
      const onOpen = () => {
        clearTimeout(t);
        clientWs.removeListener("error", onErr);
        if (sharedWsOpenPromise === p) sharedWsOpenPromise = null;
        resolve(clientWs);
      };
      const onErr = (e) => {
        clearTimeout(t);
        clientWs.removeListener("open", onOpen);
        if (sharedWsOpenPromise === p) sharedWsOpenPromise = null;
        reject(e);
      };
      clientWs.once("open", onOpen);
      clientWs.once("error", onErr);
    });
    sharedWsOpenPromise = p;
    clientWs.connect();
    await p;
    return clientWs;
  }

  function getSharedWsStats() {
    return {
      connectCount: sharedWsConnectCount,
      connected: !!(sharedWs && sharedWs.connected),
      activeSubscriptions: jobWsHandlers.size,
      activeRunCount: activeRuns.size,
    };
  }

  function close() {
    for (const [, r] of activeRuns) {
      try { r.abort({ ok: true, status: "cancelled" }); } catch {}
    }
    activeRuns.clear();
    jobWsHandlers.clear();
    closeSharedWsImmediate();
  }

  function requireAuth() {
    const auth = getAuth() || {};
    const serverBase = String(auth.serverUrl || "").replace(/\/+$/, "");
    const token = String(auth.token || "").trim();
    if (!serverBase || !token) throw new Error("not_logged_in");
    const wsUrl = serverBase.replace(/^http:/i, "ws:").replace(/^https:/i, "wss:") + "/api/compute/ws";
    return { serverBase, wsUrl, token };
  }

  async function listMyNodes() {
    const { serverBase, token } = requireAuth();
    const r = await httpJson(`${serverBase}/api/compute/my-nodes`, { method: "GET", token });
    if (!r.ok || !r.json) return { ok: false, error: (r.json && r.json.error) || "list_nodes_failed", nodes: [], groups: [] };
    return r.json;
  }

  async function createGroup(name) {
    const { serverBase, token } = requireAuth();
    const r = await httpJson(`${serverBase}/api/compute/groups`, { method: "POST", token, body: { name } });
    return r.json || { ok: false, error: "create_group_failed" };
  }

  async function joinGroup(inviteCode) {
    const { serverBase, token } = requireAuth();
    const r = await httpJson(`${serverBase}/api/compute/groups/join`, { method: "POST", token, body: { inviteCode } });
    return r.json || { ok: false, error: "join_group_failed" };
  }

  async function getMarket(filters) {
    const { serverBase, token } = requireAuth();
    const f = filters || {};
    const qs = new URLSearchParams();
    if (f.modelId) qs.set("modelId", String(f.modelId));
    if (f.q) qs.set("q", String(f.q));
    if (f.onlyFav) qs.set("onlyFav", "1");
    if (f.onlyFree) qs.set("onlyFree", "1");
    if (f.onlyIdle) qs.set("onlyIdle", "1");
    if (f.sort) qs.set("sort", String(f.sort));
    const suffix = qs.toString() ? "?" + qs.toString() : "";
    const r = await httpJson(`${serverBase}/api/compute/market${suffix}`, { method: "GET", token });
    return r.json || { ok: false, error: "market_fetch_failed", providers: [], minPrices: {} };
  }

  async function toggleFavorite(targetUserId) {
    const { serverBase, token } = requireAuth();
    const r = await httpJson(`${serverBase}/api/compute/favorites/toggle`, {
      method: "POST",
      token,
      body: { targetUserId: String(targetUserId || "") },
    });
    return r.json || { ok: false, error: "favorite_toggle_failed" };
  }

  async function searchUsers(q) {
    const { serverBase, token } = requireAuth();
    const qs = new URLSearchParams({ q: String(q || "") });
    const r = await httpJson(`${serverBase}/api/compute/users/search?${qs.toString()}`, { method: "GET", token });
    return r.json || { ok: false, users: [] };
  }

  const COMFY_HOST_BY_MODEL = {
    "minimax-h3": "../h3/main-h3.js",
    "flux3-klein-local": "../flux3klein/main-flux3klein.js",
    "qwen-image-local": "../qwenimage/main-qwenimage.js",
    "krea2-local": "../krea2/main-krea2.js",
    "moss-image-local": "../mossimage/main-mossimage.js",
    "infinitetalk-local": "../infinitetalk/main-infinitetalk.js",
  };

  function attachLocalCustomWorkflowGraph(modelId, params) {
    const p = params && typeof params === "object" ? Object.assign({}, params) : {};
    const wfId = String(p.customWorkflowId || "").trim();
    if (!wfId || (p.customWorkflowGraph && typeof p.customWorkflowGraph === "object")) return p;
    const modPath = COMFY_HOST_BY_MODEL[String(modelId || "")];
    if (!modPath) return p;
    try {
      const host = require(modPath);
      if (host && typeof host.workflowLibrary === "function") {
        const rec = host.workflowLibrary().get(wfId);
        if (rec && rec.graph && typeof rec.graph === "object") {
          p.customWorkflowGraph = rec.graph;
          if (rec.signature) p.customWorkflowSignature = rec.signature;
        }
      }
    } catch {}
    return p;
  }

  function enrichLocalParams(modelId, params) {
    const p = attachLocalCustomWorkflowGraph(modelId, params);
    if (String(modelId || "") === "breeze-tts-local") {
      try {
        const breezeHost = require("../breeze/main-breeze.js");
        if ((p.presetId || p.presetGroupId) && !String(p.refAudio || p.ref_audio_path || "").trim()) {
          if (typeof breezeHost.presetResolveForRun === "function") {
            const resolved = breezeHost.presetResolveForRun(p);
            if (resolved && resolved.error) {
              p._resolveError = resolved.error;
              p._resolveMessage = resolved.error;
            } else if (resolved) {
              if (resolved.audioPath) p.refAudio = resolved.audioPath;
              if (!String(p.refText || p.ref_text || "").trim() && resolved.refText) p.refText = resolved.refText;
              if (!String(p.instruction || "").trim() && resolved.instruction) p.instruction = resolved.instruction;
              if ((!p.mode || p.mode === "direction") && !String(p.instruction || "").trim() && p.refAudio) {
                p.mode = "clone";
              }
            }
          }
        } else if (!String(p.refAudio || p.ref_audio_path || "").trim() && String(p.voice || "").trim()) {
          if (typeof breezeHost.resolveVoiceAudioLocal === "function") {
            const v = breezeHost.resolveVoiceAudioLocal(p.voice);
            if (v && v.audioPath) {
              p.refAudio = v.audioPath;
              if (!String(p.refText || p.ref_text || "").trim() && v.refText) p.refText = v.refText;
            } else {
              p._resolveError = "voice_not_found";
              p._resolveMessage = "未在本机找到音色库音色：" + String(p.voice);
            }
          }
        }
      } catch {}
    }
    return p;
  }

  async function quoteJob(req) {
    const modelId = String((req && req.modelId) || "").trim();
    const rawParams = enrichLocalParams(modelId, (req && req.params) || {});
    const adapter = adapters.getAdapter(modelId);
    if (!adapter) return { ok: false, error: "unsupported_model", message: "不支持的模型：" + modelId };
    const collected = adapter.collectInputFiles(rawParams);
    if (!collected.ok) return collected;
    const rawPreSan = adapter.sanitizeParams(rawParams, null, {
      trustContext: String(req && req.target && req.target.mode) === "private" ? "private" : "public",
    });
    const preSan =
      typeof adapters.assertSanitizeContract === "function"
        ? adapters.assertSanitizeContract(modelId, rawPreSan)
        : rawPreSan;
    if (!preSan.ok) return preSan;
    const billing = adapter.resolveBilling(preSan.cleanParams, collected.files);
    const { serverBase, token } = requireAuth();
    const r = await httpJson(`${serverBase}/api/compute/quote`, {
      method: "POST",
      token,
      body: {
        modelId,
        billingDetail: {
          units: billing.units,
          activeAddons: billing.activeAddons || [],
          skuId: billing.skuId || "",
          workflowId: billing.workflowId || "",
          requiredLoras: Array.isArray(billing.requiredLoras) ? billing.requiredLoras : [],
        },
        maxUnitCoins: req.maxUnitCoins,
        preferFavorites: req.preferFavorites !== false,
        sortBy: req.sortBy || "best",
        targetDeviceId: String(req.targetDeviceId || ""),
      },
    });
    if (!r.ok || !r.json) return { ok: false, error: "quote_failed", candidates: [] };
    return Object.assign({ billing }, r.json);
  }

  async function cancelJob(jobId, opts) {
    const jid = String(jobId || "");
    const oCancel = opts && typeof opts === "object" ? opts : {};
    const run = activeRuns.get(jid);
    if (run) run.userCancelled = true;
    let cancelRes = null;
    if (jid) {
      try {
        const { serverBase, token } = requireAuth();
        const r = await httpJson(`${serverBase}/api/compute/jobs/${encodeURIComponent(jid)}/cancel`, {
          method: "POST",
          token,
          body: {
            byUser: oCancel.byUser !== false,
            reason: String(oCancel.reason || "user_cancel"),
          },
        });
        if (r && r.json) cancelRes = r.json;
      } catch {}
    }
    if (run) {
      try { run.abort(cancelRes); } catch {}
    }
    return Object.assign({ ok: true }, cancelRes || {});
  }

  /**
   * 发起一次远程模型执行任务（兼容 H3 / Qwen 2.1 返回形态 { ok, path, seconds, remote: true }）。
   */
  async function runRemoteJob(req) {
    const t0 = Date.now();
    const modelId = String((req && req.modelId) || "").trim();
    const rawParams = enrichLocalParams(modelId, (req && req.params) || {});
    const target = (req && req.target) || {};
    const onProgress = typeof (req && req.onProgress) === "function" ? req.onProgress : () => {};

    const adapter = adapters.getAdapter(modelId);
    if (!adapter) return { ok: false, error: "unsupported_model", message: "不支持的远程算力模型：" + modelId };

    /* 1. 需求方前置校验与收集输入文件（对自定义工作流运行四级静态安全校验） */
    const collected = adapter.collectInputFiles(rawParams);
    if (!collected.ok) return collected;
    const rawPreSan = adapter.sanitizeParams(rawParams, null, {
      trustContext: String(target.mode || "") === "private" ? "private" : "public",
    });
    const preSan =
      typeof adapters.assertSanitizeContract === "function"
        ? adapters.assertSanitizeContract(modelId, rawPreSan)
        : rawPreSan;
    if (!preSan.ok) return preSan;
    const billing = adapter.resolveBilling(preSan.cleanParams, collected.files);

    let auth;
    try {
      auth = requireAuth();
    } catch {
      return { ok: false, error: "not_logged_in", message: "请先登录 MTNode 账号再使用算力共享" };
    }

    const kp = computeCrypto.generateKeyPair();
    onProgress({ stage: "matching", pct: 2, message: "正在连接远程算力节点…" });

    /* 2. 复用单条共享信令 WS 并向云端下单（16+ 并发仅占 1 条 WS 连接，按 jobId 多路复用分发） */
    let ws = null;
    let jobId = "";
    let sb = null;
    let p2pSess = null;
    let p2pChannel = "";
    const pendingRtcSignals = { in: [], out: [] };
    let aborted = false;
    let cancelResult = null;
    const waiters = new Map();

    const waitMsg = (types, timeoutMs) =>
      new Promise((resolve, reject) => {
        const list = Array.isArray(types) ? types : [types];
        const key = list.join("|");
        const timer = setTimeout(() => {
          waiters.delete(key);
          reject(new Error("timeout_waiting_" + key));
        }, timeoutMs);
        waiters.set(key, {
          types: new Set(list),
          fn: (m) => {
            clearTimeout(timer);
            waiters.delete(key);
            resolve(m);
          },
          fail: (err) => {
            clearTimeout(timer);
            waiters.delete(key);
            reject(err);
          },
        });
      });

    let lastPolledPct = 0;
    const waitOutputCommitOrFail = async (timeoutMs, waitOpts) => {
      const requireRelay = !!(waitOpts && waitOpts.requireRelay);
      let settled = false;
      let pollInFlight = false;
      const pollOnce = async () => {
        if (settled || aborted || pollInFlight || !jobId) return;
        pollInFlight = true;
        try {
          const r = await httpJson(`${auth.serverBase}/api/compute/jobs/${encodeURIComponent(jobId)}`, {
            method: "GET",
            token: auth.token,
            timeoutMs: 10000,
          });
          if (settled || aborted || !r || !r.ok || !r.json || !r.json.job) return;
          const j = r.json.job;
          if (j.status === "delivering" && j.commit) {
            if (requireRelay && (j.commit.transport !== "relay" || !j.commit.getUrl)) return;
            settled = true;
            handleJobWsMsg(Object.assign({ type: "OUTPUT_COMMIT", jobId }, j.commit));
            return;
          }
          if (j.status === "failed" || j.status === "cancelled") {
            settled = true;
            handleJobWsMsg({
              type: "JOB_FAILED",
              jobId,
              error: j.error || j.status,
              detail: j.errorDetail || "",
              providerCancelled: !!j.providerCancelled,
              refunded: j.refunded !== false,
            });
            return;
          }
          const pct = Number(j.pct) || 0;
          if ((j.status === "running" || j.status === "delivering") && pct > lastPolledPct) {
            lastPolledPct = pct;
            handleJobWsMsg({
              type: "JOB_PROGRESS",
              jobId,
              stage: j.stage || "sampling",
              pct,
            });
          }
        } catch {
        } finally {
          pollInFlight = false;
        }
      };

      const pollTimer = setInterval(() => {
        pollOnce();
      }, pollIntervalMs);
      if (pollTimer.unref) pollTimer.unref();
      const onWsOpen = () => {
        pollOnce();
      };
      if (ws && typeof ws.on === "function") ws.on("open", onWsOpen);
      try {
        return await waitMsg(["OUTPUT_COMMIT", "JOB_FAILED"], timeoutMs);
      } finally {
        settled = true;
        clearInterval(pollTimer);
        if (ws && typeof ws.removeListener === "function") ws.removeListener("open", onWsOpen);
      }
    };

    const handleJobWsMsg = (m) => {
      if (!m || !m.type) return;
      if (jobId && m.jobId && m.jobId !== jobId) return;
      if (m.type === "JOB_QUEUED" || m.type === "JOB_QUEUE_UPDATE") {
        const pos = Number(m.position) || 1;
        const len = Number(m.queueLength) || pos;
        onProgress({
          stage: "queued",
          pct: 1,
          queuePosition: pos,
          queueLength: len,
          message: `排队中（第 ${pos} / ${len} 位，等待前序任务完成…）`,
        });
        return;
      }
      if (m.type === "JOB_PROMOTED") {
        onProgress({
          stage: "matching",
          pct: 3,
          message: "已轮到你的任务，正在与节点建立加密通道…",
        });
        return;
      }
      if (m.type === "JOB_PROGRESS") {
        onProgress({
          stage: m.stage || "sampling",
          pct: Number(m.pct) || 10,
          step: m.step,
          totalSteps: m.totalSteps,
          message: m.message || "",
        });
        return;
      }
      if (m.type === "RTC_SIGNAL") {
        const ch = m.channel === "out" ? "out" : "in";
        if (p2pSess && p2pChannel === ch) {
          p2pSess.handleRemoteSignal(m.signalKind, m.payload);
        } else {
          pendingRtcSignals[ch].push({ signalKind: m.signalKind, payload: m.payload });
        }
        return;
      }
      for (const [, w] of waiters) {
        if (w.types.has(m.type)) {
          w.fn(m);
          return;
        }
      }
    };

    let recordRent = () => {};
    try {
      const forceRelay = !!(o.forceRelay || req.forceRelay);
      if (p2p && typeof p2p.warmUp === "function" && !forceRelay) {
        p2p.warmUp().catch(() => {});
      }
      ws = await acquireSharedWs({ wsUrl: auth.wsUrl, token: auth.token });

      const createRes = await httpJson(`${auth.serverBase}/api/compute/jobs`, {
        method: "POST",
        token: auth.token,
        body: {
          mode: String(target.mode || "market"),
          modelId,
          skuId: billing.skuId,
          units: billing.units,
          billingDetail: {
            units: billing.units,
            activeAddons: billing.activeAddons || [],
            skuId: billing.skuId || "",
            workflowId: billing.workflowId || "",
            requiredLoras: Array.isArray(billing.requiredLoras) ? billing.requiredLoras : [],
          },
          targetDeviceId: String(target.deviceId || ""),
          preferredDeviceId: String(target.preferredDeviceId || ""),
          excludeDeviceIds: Array.isArray(target.excludeDeviceIds) ? target.excludeDeviceIds : [],
          maxUnitCoins: target.maxUnitCoins != null ? target.maxUnitCoins : req.maxUnitCoins,
          preferFavorites: target.preferFavorites !== false,
          sortBy: target.sortBy || "best",
          groupId: String(target.groupId || ""),
          reqPubKey: kp.publicKey,
        },
      });
      if (!createRes.ok || !createRes.json || !createRes.json.ok) {
        const err = (createRes.json && (createRes.json.message || createRes.json.error)) || "create_job_failed";
        return {
          ok: false,
          error: (createRes.json && createRes.json.error) || "create_job_failed",
          message: err,
          marketMinCoins: createRes.json && createRes.json.marketMinCoins,
          marketMinUnitCoins: createRes.json && createRes.json.marketMinUnitCoins,
        };
      }

      jobId = createRes.json.jobId;
      const jobPricing = createRes.json.pricing || null;
      const provInfo = createRes.json.provider || null;
      const hint = (target && target.providerHint) || {};
      const peerNickname = String((provInfo && (provInfo.ownerNickname || provInfo.ownerUsername)) || hint.nickname || "");
      const peerUserId = String((provInfo && provInfo.ownerId) || hint.userId || "");
      const peerDeviceName = String((provInfo && provInfo.deviceName) || hint.deviceName || "");
      const clientParamsSummary =
        typeof adapters.summarizeParamsForHistory === "function"
          ? adapters.summarizeParamsForHistory(modelId, preSan.cleanParams, billing)
          : null;
      const clientBillingDetail = {
        units: Number(billing.units) || 0,
        unitLabel: String(billing.unitLabel || ""),
        activeAddons: Array.isArray(billing.activeAddons) ? billing.activeAddons.slice() : [],
        baseCoins: Number(jobPricing && (jobPricing.baseCoins != null ? jobPricing.baseCoins : jobPricing.unitCoins)) || 0,
        addonCoins: Number((jobPricing && jobPricing.addonCoins) || 0),
        effectiveUnitCoins: Number((jobPricing && jobPricing.effectiveUnitCoins) || 0),
        addonBreakdown: Array.isArray(jobPricing && jobPricing.addonBreakdown) ? jobPricing.addonBreakdown : [],
        workflowId: String(billing.workflowId || ""),
        isFree: Number((jobPricing && jobPricing.totalCoins) || 0) === 0,
      };
      let historyRecorded = false;
      recordRent = (status, errMsg, extra) => {
        if (historyRecorded || !jobId) return;
        historyRecorded = true;
        try {
          onJobRecord(
            Object.assign(
              {
                id: jobId,
                role: "rent",
                modelId,
                skuId: billing.skuId,
                peerNickname,
                peerUserId,
                deviceName: peerDeviceName,
                ruleName: (jobPricing && jobPricing.ruleName) || hint.ruleName || "",
                totalCoins: Number((jobPricing && jobPricing.totalCoins) || 0),
                units: Number(billing.units) || 0,
                unitLabel: String(billing.unitLabel || ""),
                billingDetail: clientBillingDetail,
                paramsSummary: clientParamsSummary,
                startedAt: t0,
                finishedAt: Date.now(),
                durationMs: Math.max(0, Date.now() - t0),
                status,
                error: String(errMsg || "").slice(0, 240),
              },
              extra || {},
            ),
          );
        } catch {}
      };
      const isQueued = createRes.json.status === "queued";
      if (isQueued) {
        const pos = Number(createRes.json.queuePosition) || 1;
        const len = Number(createRes.json.queueLength) || pos;
        onProgress({
          jobId,
          stage: "queued",
          pct: 1,
          pricing: jobPricing,
          startedAt: t0,
          queuePosition: pos,
          queueLength: len,
          message: `排队中（第 ${pos} / ${len} 位，等待前序任务完成…）`,
        });
      } else {
        onProgress({
          jobId,
          stage: "matching",
          pct: 3,
          pricing: jobPricing,
          startedAt: t0,
          message: "正在等待远程节点接单…",
        });
      }
      jobWsHandlers.set(jobId, handleJobWsMsg);
      ws.sendJson({ type: "JOB_SUBSCRIBE", jobId });

      const runEntry = {
        ws,
        userCancelled: false,
        abort: (res) => {
          aborted = true;
          if (res) cancelResult = res;
          for (const [, w] of waiters) w.fail(new Error("cancelled"));
          try { if (p2pSess) p2pSess.close(); } catch {}
        },
      };
      activeRuns.set(jobId, runEntry);

      /* 3. 等待提供方预检接单并返回 provPubKey（排队单等待最久 16 分钟，期间零数据上传/零带宽占用） */
      const matchWaitMs = isQueued ? 16 * 60 * 1000 : 35000;
      const matched = await waitMsg(["JOB_MATCHED", "JOB_FAILED"], matchWaitMs);
      if (matched.type === "JOB_FAILED") {
        const failErr = matched.detail || matched.error || "远程节点拒单";
        const friendlyMsg = matched.providerCancelled
          ? failErr
          : `算力供应方（${peerNickname || "远程节点"}）出现问题：${failErr}${matched.refunded !== false ? "（托管鲸圆币已全额退回）" : ""}`;
        recordRent(matched.error === "cancelled" ? "cancelled" : "failed", failErr, {
          providerCancelled: !!matched.providerCancelled,
          refunded: matched.refunded !== false,
        });
        return {
          ok: false,
          error: matched.error || "match_failed",
          message: friendlyMsg,
          providerFailed: true,
          providerCancelled: !!matched.providerCancelled,
          refunded: matched.refunded !== false,
        };
      }
      if (aborted) {
        const forfeited = !!(cancelResult && cancelResult.forfeited);
        const timedOut = !!(cancelResult && cancelResult.timedOut);
        recordRent("cancelled", forfeited ? "主动取消（消费不退）" : timedOut ? "超时无损关闭（已全额退回）" : "已取消", {
          forfeited,
          timedOut,
          refunded: !forfeited,
        });
        return { ok: false, error: "cancelled", cancelled: true, message: "已取消", forfeited, timedOut, refunded: !forfeited };
      }

      const acceptedAt = Number(matched.acceptedAt) || Date.now();
      const timeoutLosslessMs = Number(matched.timeoutLosslessMs) || 15 * 60 * 1000;
      onProgress({
        jobId,
        stage: "matched",
        pct: 5,
        pricing: jobPricing,
        acceptedAt,
        timeoutLosslessMs,
        message: "远程节点已接单，正在建立加密通道…",
      });

      const sessionKeys = computeCrypto.deriveSessionKeys(kp.privateKey, matched.provPubKey, jobId);

      /* 4. 启动 P2P 握手并与打包加密并行，避免大文件打包/加密白白吃掉 STUN 打洞时间 */
      const relayPolicy = String(req.relayPolicy || o.relayPolicy || "auto"); // "confirm" | "auto" | "deny"
      const onRelayConfirm = typeof req.onRelayConfirm === "function" ? req.onRelayConfirm : typeof o.onRelayConfirm === "function" ? o.onRelayConfirm : null;
      let p2pStartPromise = null;
      if (p2p && typeof p2p.openSession === "function" && !forceRelay) {
        p2pStartPromise = (async () => {
          const s = await p2p.openSession({
            sessionId: "in_cli_" + jobId,
            role: "offerer",
            iceServers: matched.iceServers,
            sendSignal: (signalKind, payload) => {
              ws.sendJson({ type: "RTC_SIGNAL", jobId, channel: "in", signalKind, payload });
            },
            timeoutMs: 12000,
          });
          if (aborted) {
            try { s.close(); } catch {}
            throw new Error("cancelled");
          }
          p2pSess = s;
          p2pChannel = "in";
          for (const sig of pendingRtcSignals.in.splice(0)) s.handleRemoteSignal(sig.signalKind, sig.payload);
          await s.waitOpen();
          return s;
        })();
        p2pStartPromise.catch(() => {});
      }

      sb = sandbox.createJobDir("req_" + jobId);
      onProgress({ stage: "transferring", pct: 6, message: "正在加密并传输任务数据…" });

      const inBundlePath = path.join(sb.dir, "input.mtbd");
      computeBundle.packBundle({
        params: preSan.cleanParams,
        files: collected.files,
        outPath: inBundlePath,
        maxSingleFileBytes: Math.max(computeBundle.DEFAULT_MAX_SINGLE_FILE_BYTES, Number(adapter.maxInputBytes) || 0),
        maxTotalBytes: adapter.maxInputBytes,
      });

      const inCipherPath = path.join(sb.cipherDir, "input.enc");
      const encIn = await computeCrypto.encryptFileChunked(
        inBundlePath,
        inCipherPath,
        sessionKeys.kIn,
        `mtnode:${jobId}:in`,
      );

      /* 5. 发送 InputCipher（优先 WebRTC P2P，打洞失败按 relayPolicy 提示确认并降级云端加密中转） */
      let sentViaP2p = false;
      let p2pFailReason = forceRelay ? "strict_nat_simulated" : "";
      let relayInBytes = 0;
      let relayOutBytes = 0;
      if (p2pStartPromise) {
        try {
          const s = await p2pStartPromise;
          p2pSess = s;
          await s.sendFile(inCipherPath, encIn.hashCipher);
          s.close();
          p2pSess = null;
          p2pChannel = "";
          sentViaP2p = true;
        } catch (e) {
          p2pFailReason = String((e && e.message) || e);
          log(`[client] input P2P fallback to relay (${jobId}): ${p2pFailReason}`);
          if (p2pSess) { try { p2pSess.close(); } catch {} p2pSess = null; }
          p2pChannel = "";
        }
      }

      if (!sentViaP2p) {
        const estInFee = pricing.calculateRelayFee(encIn.cipherSize);
        onProgress({
          stage: "relay_fallback",
          pct: 7,
          relayFallback: true,
          direction: "in",
          cipherSize: encIn.cipherSize,
          reason: p2pFailReason || "p2p_unreachable",
          unitMb: pricing.RELAY_UNIT_MB,
          coinsPer10Mb: pricing.RELAY_COINS_PER_10MB,
          message: `P2P 直连打洞失败，启用云端加密中转（${pricing.RELAY_COINS_PER_10MB} 鲸圆币 / ${pricing.RELAY_UNIT_MB} MB，按往来总流量计费）…`,
        });
        if (relayPolicy === "deny") {
          throw new Error("p2p_only_relay_denied: P2P 直连打洞失败，且已设置为仅允许 P2P 直连（拒绝云端中转）");
        }
        if (relayPolicy === "confirm" && onRelayConfirm) {
          const decision = await onRelayConfirm({
            jobId,
            modelId,
            direction: "in",
            reason: p2pFailReason || "p2p_unreachable",
            inputBytes: encIn.cipherSize,
            estInFee,
            unitMb: pricing.RELAY_UNIT_MB,
            coinsPer10Mb: pricing.RELAY_COINS_PER_10MB,
          });
          if (!decision || !decision.allow) {
            throw new Error("cancelled");
          }
        }
        const slotRes = await httpJson(`${auth.serverBase}/api/compute/jobs/${encodeURIComponent(jobId)}/relay-slot`, {
          method: "POST",
          token: auth.token,
          body: { direction: "in", cipherSize: encIn.cipherSize, hashCipher: encIn.hashCipher },
        });
        if (slotRes.status === 402) {
          throw new Error(
            (slotRes.json && (slotRes.json.message || slotRes.json.error)) ||
              "RELAY_BALANCE_INSUFFICIENT: 鲸圆币余额不足，无法支付云端中转流量费",
          );
        }
        if (!slotRes.ok || !slotRes.json || !slotRes.json.putUrl) {
          throw new Error("relay_in_slot_failed");
        }
        const putUrl = slotRes.json.putUrl.startsWith("http") ? slotRes.json.putUrl : auth.serverBase + slotRes.json.putUrl;
        const headers = slotRes.json.needAuth ? { Authorization: "Bearer " + auth.token } : {};
        await retryTransient(
          () => httpStreamPut(putUrl, inCipherPath, headers),
          { attempts: 3, baseDelayMs: 1000, isAborted: () => aborted },
        );
        relayInBytes = encIn.cipherSize;
        ws.sendJson({
          type: "INPUT_READY_RELAY",
          jobId,
          getUrl: slotRes.json.getUrl,
          needAuth: !!slotRes.json.needAuth,
          hashCipher: encIn.hashCipher,
        });
      }

      /* 6. 等待提供方完成推理并提交 OUTPUT_COMMIT（WS 主通路 + 断线重连后 HTTP 轮询兜底） */
      let commit = await waitOutputCommitOrFail(adapter.maxRuntimeMs(billing.skuId));
      if (commit.type === "JOB_FAILED") {
        const failErr = commit.detail || commit.error || "远程执行失败";
        const friendlyMsg = commit.providerCancelled
          ? failErr
          : `算力供应方（${peerNickname || "远程节点"}）出现问题：${failErr}${commit.refunded !== false ? "（托管鲸圆币已全额退回）" : ""}`;
        recordRent(commit.error === "cancelled" ? "cancelled" : "failed", failErr, {
          providerCancelled: !!commit.providerCancelled,
          refunded: commit.refunded !== false,
        });
        return {
          ok: false,
          error: commit.error || "remote_failed",
          message: friendlyMsg,
          providerFailed: true,
          providerCancelled: !!commit.providerCancelled,
          refunded: commit.refunded !== false,
        };
      }

      onProgress({ stage: "delivering", pct: 95, message: "正在接收并校验加密产物…" });
      const outCipherPath = path.join(sb.cipherDir, "output.enc");

      let receivedViaP2p = false;
      if (commit.transport === "webrtc") {
        if (p2p && typeof p2p.openSession === "function" && !forceRelay) {
          try {
            p2pSess = await p2p.openSession({
              sessionId: "out_cli_" + jobId,
              role: "answerer",
              iceServers: matched.iceServers,
              sendSignal: (signalKind, payload) => {
                ws.sendJson({ type: "RTC_SIGNAL", jobId, channel: "out", signalKind, payload });
              },
              timeoutMs: 14000,
            });
            p2pChannel = "out";
            for (const sig of pendingRtcSignals.out.splice(0)) p2pSess.handleRemoteSignal(sig.signalKind, sig.payload);
            await p2pSess.waitOpen();
            await p2pSess.receiveFile(outCipherPath);
            await new Promise((res) => setTimeout(res, 250));
            p2pSess.close();
            p2pSess = null;
            p2pChannel = "";
            receivedViaP2p = true;
          } catch (e) {
            log(`[client] out P2P fallback to relay (${jobId}): ${String((e && e.message) || e)}`);
            if (p2pSess) { try { p2pSess.close(); } catch {} p2pSess = null; }
            p2pChannel = "";
          }
        }
        if (!receivedViaP2p) {
          onProgress({
            stage: "relay_fallback",
            pct: 95,
            relayFallback: true,
            direction: "out",
            message: `输出通道 P2P 打洞失败，切换云端加密中转接收产物（${pricing.RELAY_COINS_PER_10MB} 鲸圆币 / ${pricing.RELAY_UNIT_MB} MB）…`,
          });
          /* 本端无 P2P 或直连失败：等待提供方自动降级上传密文槽后发来的 relay 版 OUTPUT_COMMIT（WS + HTTP 轮询兜底） */
          commit = await waitOutputCommitOrFail(300000, { requireRelay: true });
          if (commit.type === "JOB_FAILED") {
            const failErr = commit.detail || commit.error || "远程执行失败";
            const friendlyMsg = commit.providerCancelled
              ? failErr
              : `算力供应方（${peerNickname || "远程节点"}）出现问题：${failErr}${commit.refunded !== false ? "（托管鲸圆币已全额退回）" : ""}`;
            recordRent(commit.error === "cancelled" ? "cancelled" : "failed", failErr, {
              providerCancelled: !!commit.providerCancelled,
              refunded: commit.refunded !== false,
            });
            return {
              ok: false,
              error: commit.error || "remote_failed",
              message: friendlyMsg,
              providerFailed: true,
              providerCancelled: !!commit.providerCancelled,
              refunded: commit.refunded !== false,
            };
          }
        }
      }
      if (!receivedViaP2p) {
        if (!commit.getUrl) throw new Error("missing_relay_get_url");
        const getUrl = commit.getUrl.startsWith("http") ? commit.getUrl : auth.serverBase + commit.getUrl;
        const headers = commit.needAuth ? { Authorization: "Bearer " + auth.token } : {};
        await retryTransient(
          () => httpStreamGet(getUrl, outCipherPath, headers),
          { attempts: 3, baseDelayMs: 1000, isAborted: () => aborted },
        );
        try { relayOutBytes = fs.statSync(outCipherPath).size; } catch { relayOutBytes = Number(commit.cipherSize) || 0; }
      }

      /* 7. 校验密文 SHA-256 → 向云端换取 32B K_out → 解密解包 → 本地自动质检 */
      const actualCipherHash = await computeCrypto.sha256File(outCipherPath);
      if (commit.hashCipher && actualCipherHash !== commit.hashCipher) {
        throw new Error("output_cipher_hash_mismatch");
      }

      const keyRes = await httpJson(`${auth.serverBase}/api/compute/jobs/${encodeURIComponent(jobId)}/ready`, {
        method: "POST",
        token: auth.token,
        body: { hashCipher: actualCipherHash },
      });
      if (!keyRes.ok || !keyRes.json || !keyRes.json.kOutBase64) {
        throw new Error("key_release_failed");
      }

      const outBundlePath = path.join(sb.dir, "output.mtbd");
      await computeCrypto.decryptFileChunked(
        outCipherPath,
        outBundlePath,
        keyRes.json.kOutBase64,
        `mtnode:${jobId}:out`,
        { expectedHashCipher: commit.hashCipher, expectedHashPlain: commit.hashPlain },
      );

      const unpackedOut = computeBundle.unpackBundle({
        bundlePath: outBundlePath,
        destDir: sb.outDir,
        maxSingleFileBytes: 250 * 1024 * 1024,
        maxTotalBytes: 350 * 1024 * 1024,
      });

      const verify = await adapter.verifyOutput(unpackedOut.files, preSan.cleanParams);
      if (!verify.ok) {
        await httpJson(`${auth.serverBase}/api/compute/jobs/${encodeURIComponent(jobId)}/dispute`, {
          method: "POST",
          token: auth.token,
          body: { reason: verify.reason || "verify_failed", metrics: verify.metrics || {} },
        }).catch(() => {});
        return {
          ok: false,
          error: "output_verify_failed",
          message: "远程产物本地自动质检未通过：" + (verify.reason || "未知原因"),
        };
      }

      /* 8. 将通过质检的产物落盘到画布目标目录（支持单文件及 MOSS-Music 多文件 md/json/srt 交付），再发 ACCEPT 完成交付与中转流量结算 */
      const outMeta = (unpackedOut.params && unpackedOut.params.outputMeta) || {};
      const wfId = rawParams.canvasWorkflowId || rawParams.workflowId || "";
      const defaultOutDir = String(req.outputDir || rawParams.outputDir || getDefaultOutDir(wfId) || require("os").tmpdir());
      const deliveredFilesMap = {};
      let finalPath = "";

      if (unpackedOut.files.length > 1 || outMeta.kind === "moss_music") {
        fs.mkdirSync(defaultOutDir, { recursive: true });
        const stamp = Date.now().toString(36);
        for (const f of unpackedOut.files) {
          const fext = path.extname(f.path) || (f.key ? "." + f.key : ".bin");
          const dest = path.join(defaultOutDir, `${modelId.replace(/[^a-z0-9]/gi, "_")}_remote_${stamp}_${f.key || "out"}${fext}`);
          fs.copyFileSync(f.path, dest);
          if (f.key) deliveredFilesMap[f.key] = dest;
          if (!finalPath) finalPath = dest;
        }
        if (deliveredFilesMap.md) finalPath = deliveredFilesMap.md;
      } else {
        const delivered = unpackedOut.files[0];
        const ext =
          path.extname(delivered.path) ||
          (["minimax-h3", "video-upscale-local", "video-interp-local", "infinitetalk-local", "soulxflashhead-local"].includes(modelId)
            ? ".mp4"
            : ".png");
        const explicitPath = String(rawParams.outputPath || "").trim();
        if (explicitPath) {
          fs.mkdirSync(path.dirname(explicitPath), { recursive: true });
          finalPath = explicitPath;
        } else {
          fs.mkdirSync(defaultOutDir, { recursive: true });
          const baseName =
            String(rawParams.filename || "").trim() ||
            `${modelId.replace(/[^a-z0-9]/gi, "_")}_remote_${Date.now().toString(36)}${ext}`;
          finalPath = path.join(defaultOutDir, baseName.endsWith(ext) ? baseName : baseName + ext);
        }
        fs.copyFileSync(delivered.path, finalPath);
      }

      const acceptRes = await httpJson(`${auth.serverBase}/api/compute/jobs/${encodeURIComponent(jobId)}/accept`, {
        method: "POST",
        token: auth.token,
        body: { ok: true },
      }).catch(() => ({ ok: false }));

      const localRelayTotal = relayInBytes + relayOutBytes;
      const relayBilling =
        (acceptRes && acceptRes.json && acceptRes.json.relayBilling) ||
        Object.assign(
          {
            usedRelay: localRelayTotal > 0,
            relayInBytes,
            relayOutBytes,
            charged: false,
          },
          pricing.calculateRelayFee(localRelayTotal),
        );

      const seconds = Math.round((Date.now() - t0) / 100) / 10;
      const transportTag = sentViaP2p && receivedViaP2p ? "webrtc" : "relay";
      recordRent("completed", "", {
        outputPath: finalPath,
        transport: transportTag,
        relayBytes: Number(relayBilling.totalBytes) || 0,
        relayCoins: Number(relayBilling.coins) || 0,
      });
      onProgress({
        stage: "done",
        pct: 100,
        message: "远程生成完成",
        path: finalPath,
        seconds,
        pricing: jobPricing,
        relayBilling,
      });
      return Object.assign(
        {
          ok: true,
          path: finalPath,
          seconds,
          remote: true,
          jobId,
          pricing: jobPricing,
          relayBilling,
          transport: transportTag,
        },
        outMeta.kind === "comfy_custom" && Array.isArray(outMeta.outputs)
          ? {
              outputs: outMeta.outputs.map((o, idx) => {
                const key = String((o && o.key) || "out_" + idx);
                return Object.assign({}, o, { path: deliveredFilesMap[key] || (idx === 0 ? finalPath : o.path) });
              }),
            }
          : {},
        outMeta.kind === "moss_music"
          ? {
              text: outMeta.text || "",
              files: deliveredFilesMap,
              cues: outMeta.cues || [],
              chunks: outMeta.chunks || [],
              durationSeconds: outMeta.durationSeconds,
              longAudio: !!outMeta.longAudio,
              maxNewTokens: outMeta.maxNewTokens,
              autoSplit: !!outMeta.autoSplit,
              truncated: !!outMeta.truncated,
              estimatedTimestamps: !!outMeta.estimatedTimestamps,
              elapsedSeconds: outMeta.elapsedSeconds,
              model: outMeta.model || "instruct",
              quant: outMeta.quant || "int8",
            }
          : {},
        outMeta.kind === "audio"
          ? { durationSec: Number(outMeta.durationSec) || 0, mode: String(outMeta.mode || "") }
          : {},
        outMeta.kind === "image" && outMeta.width && outMeta.height
          ? { width: Number(outMeta.width) || 0, height: Number(outMeta.height) || 0 }
          : {},
        outMeta.fps ? { fps: outMeta.fps, rtf: outMeta.rtf, chunks: outMeta.chunks, durationSec: outMeta.durationSec } : {},
      );
    } catch (e) {
      const msg = String((e && e.message) || e);
      const runRef = jobId ? activeRuns.get(jobId) : null;
      const alreadyUserCancelled = !!(runRef && runRef.userCancelled);
      /* 非用户主动取消（例如超时 / 传输中断 / 本端校验失败 / 拒用中转）时通知云端按 client_error 退回托管鲸圆币 */
      if (jobId && !alreadyUserCancelled) {
        try {
          const r = await httpJson(`${auth.serverBase}/api/compute/jobs/${encodeURIComponent(jobId)}/cancel`, {
            method: "POST",
            token: auth.token,
            body: { byUser: false, reason: msg === "cancelled" ? "client_cancelled" : "client_error" },
          });
          if (r && r.json) cancelResult = r.json;
        } catch {}
      }
      const forfeited = !!(cancelResult && cancelResult.forfeited);
      const timedOut = !!(cancelResult && cancelResult.timedOut);
      const refunded = cancelResult ? !!cancelResult.refunded : !forfeited;
      const histErr =
        msg === "cancelled"
          ? forfeited
            ? "需求方中途取消（消费不退）"
            : timedOut
              ? "超时（>15分钟）无损关闭，已全额退回"
              : "已取消（已全额退回）"
          : msg;
      try {
        if (typeof recordRent === "function") {
          recordRent(msg === "cancelled" ? "cancelled" : "failed", histErr, {
            forfeited,
            timedOut,
            refunded,
          });
        }
      } catch {}
      const errCode =
        msg === "cancelled"
          ? "cancelled"
          : msg.startsWith("p2p_only_relay_denied")
            ? "p2p_only_relay_denied"
            : msg.includes("RELAY_BALANCE_INSUFFICIENT")
              ? "RELAY_BALANCE_INSUFFICIENT"
              : "remote_job_failed";
      return {
        ok: false,
        error: errCode,
        cancelled: errCode === "cancelled",
        message: histErr,
        forfeited,
        timedOut,
        refunded,
      };
    } finally {
      if (jobId) {
        activeRuns.delete(jobId);
        jobWsHandlers.delete(jobId);
      }
      if (p2pSess) { try { p2pSess.close(); } catch {} }
      scheduleIdleCloseSharedWs();
      if (sb && jobId) sandbox.destroyJobDir("req_" + jobId);
    }
  }

  return {
    listMyNodes,
    createGroup,
    joinGroup,
    getMarket,
    toggleFavorite,
    searchUsers,
    quoteJob,
    runRemoteJob,
    cancelJob,
    getSharedWsStats,
    close,
  };
}

module.exports = {
  createComputeClient,
};
