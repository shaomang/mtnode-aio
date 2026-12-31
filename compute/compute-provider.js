"use strict";
/**
 * MTNode 算力共享 — 算力提供方工作器（Phase 0：自有设备 & 好友私密算力桥）。
 *
 * 核心纪律：
 *   · 接单前先抢占全局媒体锁（media-gen-global-lock.js）并执行两阶段显存硬预检：
 *     MiniMax-H3 要求 ≥ 18 GB 空闲显存；Qwen Image 2.1 要求 ≥ 8 GB (1MP) / 12 GB (2K)；
 *   · 所有输入解密、模型输出、密文打包均在阅后即焚沙箱目录中进行，终态立即销毁，
 *     绝不写入提供方素材库，绝不写入应用安装目录；
 *   · 传输层优先 WebRTC P2P 直连（5s 超时自动降级预签名密文槽），全链路端到端加密。
 */

const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const { execFile } = require("child_process");

const computeCrypto = require("./compute-crypto.js");
const computeBundle = require("./compute-bundle.js");
const adapters = require("./compute-adapters.js");
const pricing = require("./compute-pricing.js");
const { ComputeWsClient, httpJson } = require("./compute-ws-client.js");
const { httpStreamPut, httpStreamGet } = require("./compute-p2p.js");

function parseGpuCsv(stdout) {
  const lines = String(stdout || "")
    .trim()
    .split(/\r?\n/)
    .filter((l) => l.trim() && !/no devices were found/i.test(l));
  const cards = [];
  for (const line of lines) {
    const parts = line.split(",").map((s) => s.trim());
    if (parts.length < 3) continue;
    const usedMb = Number(parts[1]);
    const totalMb = Number(parts[2]);
    const utilPct = parts.length >= 4 ? Number(parts[3]) : 0;
    if (!Number.isFinite(totalMb) || totalMb <= 0) continue;
    const freeMb = Number.isFinite(usedMb) ? Math.max(0, totalMb - usedMb) : 0;
    cards.push({
      name: parts[0] || "GPU",
      totalGb: Math.round((totalMb / 1024) * 10) / 10,
      freeGb: Math.round((freeMb / 1024) * 10) / 10,
      usedGb: Number.isFinite(usedMb) ? Math.round((usedMb / 1024) * 10) / 10 : 0,
      utilPct: Number.isFinite(utilPct) ? utilPct : 0,
    });
  }
  return cards;
}

function retryDelay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function retryTransient(fn, opts) {
  const o = opts || {};
  const attempts = Math.max(1, Number(o.attempts) || 3);
  const baseDelayMs = Math.max(100, Number(o.baseDelayMs) || 1000);
  const signal = o.signal || null;
  let lastErr = null;
  for (let i = 0; i < attempts; i++) {
    if (signal && signal.aborted) throw new Error("cancelled");
    try {
      const res = await fn(i);
      if (res && typeof res === "object" && "ok" in res && typeof res.status === "number") {
        if (res.ok || (res.status >= 400 && res.status < 500)) return res;
        lastErr = new Error(`http_${res.status}: ${String(res.text || "").slice(0, 160)}`);
      } else {
        return res;
      }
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

function createComputeProvider(opts) {
  const o = opts || {};
  const sandbox = o.sandbox;
  const p2p = o.p2p;
  const getConfig = typeof o.getConfig === "function" ? o.getConfig : () => ({});
  const getAuth = typeof o.getAuth === "function" ? o.getAuth : () => ({ serverUrl: "", token: "" });
  const mediaLock = o.mediaLock || null;
  const vramOrchestrator = o.vramOrchestrator || null;
  const gpuExecFile = o.gpuExecFile || null;
  const adapterDeps = o.adapterDeps || {};
  const onStatusChange = typeof o.onStatusChange === "function" ? o.onStatusChange : () => {};
  const onJobRecord = typeof o.onJobRecord === "function" ? o.onJobRecord : () => {};
  const log = typeof o.log === "function" ? o.log : () => {};

  let ws = null;
  let hbTimer = null;
  let running = false;
  let draining = false;
  let stopAfterCurrent = false;
  let activeJob = null; // { jobId, modelId, skuId, abortController, p2pSession, startedAt, stage, pct }
  let postRunCleanup = null; // Promise<void> while post-job VRAM/backend cleanup is running
  let offerInFlight = false;
  let lastGpu = null;
  let lastCaps = [];
  let queueInfo = { queueLength: 0, maxQueue: 3, queuedItems: [] };
  let stats = { completed: 0, failed: 0, providerCancelled: 0, lastJobAt: 0 };

  const MODEL_TO_VRAM_ID = {
    "minimax-h3": "h3",
    "video-upscale-local": "h3",
    "video-interp-local": "h3",
    "qwen-image-local": "qwenimage",
    "flux3-klein-local": "flux3klein",
    "krea2-local": "krea2",
    "moss-image-local": "mossimage",
    "image-upscale-local": "imageupscale",
    "breeze-tts-local": "breeze",
    "yue2-local": "yue",
    "infinitetalk-local": "infinitetalk",
    "soulxflashhead-local": "soulxflashhead",
    "moss-music": "mossmusic",
  };

  function vramIdOf(modelId) {
    return MODEL_TO_VRAM_ID[String(modelId || "")] || String(modelId || "");
  }

  /** 统一释放其他空闲本地模型后端与插件宿主进程（兼容正式 local-model-vram.js 与单测 mock）。 */
  async function releaseOtherBackends(modelId, jobId) {
    if (!vramOrchestrator) return;
    const vid = vramIdOf(modelId);
    const jobNodeId = "compute_" + jobId;
    if (typeof vramOrchestrator.vramShutdownIdleAll === "function") {
      try {
        await vramOrchestrator.vramShutdownIdleAll({
          except: vid,
          jobNodeId,
          reason: "compute_pre_run",
          readJobLock: () => (mediaLock && typeof mediaLock.refreshStaleLock === "function" ? mediaLock.refreshStaleLock() : null),
          waitBusyMs: 3000,
          totalMs: 25000,
        });
      } catch (e) {
        log(`[provider] vramShutdownIdleAll(${vid}) err: ${String((e && e.message) || e)}`);
      }
      return;
    }
    if (typeof vramOrchestrator.vramReleaseOthers === "function") {
      try {
        await vramOrchestrator.vramReleaseOthers({
          except: vid,
          jobNodeId,
          reason: "compute_pre_run",
          readJobLock: () => (mediaLock && typeof mediaLock.refreshStaleLock === "function" ? mediaLock.refreshStaleLock() : null),
          waitBusyMs: 5000,
          totalMs: 25000,
        });
      } catch (e) {
        log(`[provider] vramReleaseOthers(${vid}) err: ${String((e && e.message) || e)}`);
      }
      return;
    }
    if (typeof vramOrchestrator.releaseOthersBefore === "function") {
      try {
        await vramOrchestrator.releaseOthersBefore(modelId, "compute-provider");
      } catch {}
    }
  }

  /** 开始算力供给 / 单次任务结束后：立即关闭所有空闲插件 Host 与模型以归还显存，防止下一单显存不足。 */
  async function releaseAllHostsHard(reason, jobId) {
    if (!vramOrchestrator) return;
    const jobNodeId = jobId ? "compute_" + jobId : "";
    if (typeof vramOrchestrator.vramShutdownIdleAll === "function") {
      try {
        await vramOrchestrator.vramShutdownIdleAll({
          jobNodeId,
          reason: reason || "compute_release_all",
          readJobLock: () => (mediaLock && typeof mediaLock.refreshStaleLock === "function" ? mediaLock.refreshStaleLock() : null),
          waitBusyMs: jobId ? 1500 : 0,
          totalMs: 25000,
        });
      } catch (e) {
        log(`[provider] vramShutdownIdleAll(${reason}) err: ${String((e && e.message) || e)}`);
      }
      return;
    }
    if (typeof vramOrchestrator.vramReleaseOthers === "function") {
      try {
        await vramOrchestrator.vramReleaseOthers({
          except: "",
          jobNodeId,
          reason: reason || "compute_release_all",
          readJobLock: () => (mediaLock && typeof mediaLock.refreshStaleLock === "function" ? mediaLock.refreshStaleLock() : null),
          waitBusyMs: 0,
          totalMs: 25000,
        });
      } catch {}
    }
  }

  /** 单次任务结束后立即关闭本次使用的模型宿主及所有空闲模型进程树，彻底归还显存。 */
  async function releaseAfterJob(modelId, jobId) {
    if (!vramOrchestrator) return;
    if (typeof vramOrchestrator.vramShutdownIdleAll === "function") {
      await releaseAllHostsHard("compute_post_run", jobId);
      return;
    }
    const vid = vramIdOf(modelId);
    if (typeof vramOrchestrator.vramReleaseAfterUse === "function") {
      try {
        await vramOrchestrator.vramReleaseAfterUse(vid, {
          jobNodeId: "compute_" + jobId,
          reason: "compute_post_run",
          waitBusyMs: 3000,
          totalMs: 15000,
        });
      } catch (e) {
        log(`[provider] vramReleaseAfterUse(${vid}) err: ${String((e && e.message) || e)}`);
      }
    }
  }

  /** 热后端仍需保留安全激活余量（防外部程序突然吃光显存导致 OOM 崩溃）。 */
  function effectiveVramThreshold(modelId, needGb, isWarm) {
    if (!isWarm) return needGb;
    const safety = modelId === "minimax-h3" ? 4.0 : 2.5;
    return Math.min(needGb, safety);
  }

  function wsUrlFromServer(serverUrl) {
    const base = String(serverUrl || "").replace(/\/+$/, "");
    if (!base) return "";
    return base.replace(/^http:/i, "ws:").replace(/^https:/i, "wss:") + "/api/compute/ws";
  }

  async function probeGpu(opts) {
    if (typeof o.probeGpu === "function") {
      const g = await o.probeGpu(opts);
      lastGpu = g;
      return g;
    }
    /* fresh: true 绕过 gpu-poll.js 1.8s 缓存：刚释放完上一模型显存后 5ms 内必须读真实瞬时显存，
       否则会命中释放前的旧缓存（例如刚释放 Breeze 8.9G 后仍读到 1.5G 而误拒下一单）。 */
    const runner = opts && opts.fresh ? execFile : gpuExecFile;
    if (!runner) return lastGpu || { name: "Unknown GPU", totalGb: 0, freeGb: 0, utilPct: 0 };
    return new Promise((resolve) => {
      runner(
        "nvidia-smi",
        ["--query-gpu=name,memory.used,memory.total,utilization.gpu", "--format=csv,noheader,nounits"],
        { windowsHide: true, timeout: 4000 },
        (err, stdout) => {
          if (err) return resolve(lastGpu || { name: "No NVIDIA GPU", totalGb: 0, freeGb: 0, utilPct: 0 });
          const cards = parseGpuCsv(stdout);
          if (!cards.length) return resolve({ name: "No NVIDIA GPU", totalGb: 0, freeGb: 0, utilPct: 0 });
          cards.sort((a, b) => b.freeGb - a.freeGb);
          lastGpu = cards[0];
          resolve(cards[0]);
        },
      );
    });
  }

  async function probeCapabilities() {
    const cfg = getConfig() || {};
    const allow = cfg.allowedModels || { "minimax-h3": true, "qwen-image-local": true };
    const list = adapters.listAdapters().filter((adp) => allow[adp.modelId] !== false);
    const caps = await Promise.all(
      list.map(async (adp) => {
        try {
          const cap = await adp.probeCapability(adapterDeps, cfg);
          if (cap && cap.installed && cap.supportedSkus.length) {
            return {
              modelId: adp.modelId,
              installed: true,
              warm: !!cap.warm,
              allow1080p: !!cap.allow1080p,
              allowedWorkflows: cap.allowedWorkflows || null,
              allow1080pWorkflows: cap.allow1080pWorkflows || null,
              supportsCustomWorkflows: !!cap.supportsCustomWorkflows,
              installedWeights: Array.isArray(cap.installedWeights) ? cap.installedWeights : [],
              installedLoras: Array.isArray(cap.installedLoras) ? cap.installedLoras : [],
              minFreeVramGb: adp.minFreeVramGb(),
              skus: cap.supportedSkus.map((skuId) => ({ skuId, floorYuanPerUnit: 0 })),
            };
          }
        } catch {}
        return null;
      }),
    );
    const out = caps.filter(Boolean);
    lastCaps = out;
    return out;
  }

  function statusSnapshot() {
    const cfg = getConfig() || {};
    return {
      running,
      connected: !!(ws && ws.connected),
      draining,
      stopAfterCurrent,
      state: !running
        ? "stopped"
        : draining
          ? "draining"
          : activeJob || postRunCleanup || offerInFlight
            ? "busy"
            : "idle",
      cleaningUp: !!postRunCleanup,
      deviceId: String(cfg.deviceId || ""),
      deviceName: String(cfg.deviceName || os.hostname()),
      mode: String(cfg.providerMode || "private_only"),
      gpu: lastGpu,
      capabilities: lastCaps,
      queueInfo: {
        queueLength: Number(queueInfo.queueLength) || 0,
        maxQueue: Number(queueInfo.maxQueue) || 0,
        queuedItems: Array.isArray(queueInfo.queuedItems) ? queueInfo.queuedItems.slice() : [],
      },
      activeJob: activeJob
        ? {
            jobId: activeJob.jobId,
            modelId: activeJob.modelId,
            skuId: activeJob.skuId,
            reqNickname: activeJob.reqNickname || "",
            reqUserId: activeJob.reqUserId || "",
            pricing: activeJob.pricing || null,
            stage: activeJob.stage,
            pct: activeJob.pct,
            startedAt: activeJob.startedAt,
          }
        : null,
      stats: Object.assign({}, stats),
    };
  }

  function notifyUi() {
    try { onStatusChange(statusSnapshot()); } catch {}
  }

  async function sendHello() {
    if (!ws || !ws.connected) return;
    const cfg = getConfig() || {};
    const gpu = await probeGpu();
    const caps = await probeCapabilities();
    ws.sendJson({
      type: "PROVIDER_HELLO",
      deviceId: String(cfg.deviceId || ""),
      deviceName: String(cfg.deviceName || os.hostname()),
      mode: String(cfg.providerMode || (cfg.pricingConfig && cfg.pricingConfig.defaultPublic ? "public" : "private_only")),
      groupIds: Array.isArray(cfg.groupIds) ? cfg.groupIds : [],
      pricingConfig: cfg.pricingConfig || null,
      customWorkflowPolicy: cfg.customWorkflowPolicy || { allowL1SafeOp: true, allowL2Signed: true, allowL3Private: false },
      gpu,
      natType: "unknown",
      state: draining ? "draining" : activeJob || postRunCleanup || offerInFlight ? "busy" : "idle",
      activeJobId: activeJob ? activeJob.jobId : "",
      capabilities: caps,
    });
    notifyUi();
  }

  function sendPricingUpdate() {
    if (!ws || !ws.connected) return false;
    const cfg = getConfig() || {};
    return ws.sendJson({
      type: "PROVIDER_UPDATE_PRICING",
      pricingConfig: cfg.pricingConfig || null,
    });
  }

  async function sendHeartbeat(opts) {
    if (!ws || !ws.connected) return;
    const gpu = await probeGpu(opts);
    ws.sendJson({
      type: "PROVIDER_HEARTBEAT",
      state: draining ? "draining" : activeJob || postRunCleanup || offerInFlight ? "busy" : "idle",
      freeVramGb: gpu ? gpu.freeGb : 0,
      gpuUtilPct: gpu ? gpu.utilPct : 0,
      activeJobId: activeJob ? activeJob.jobId : "",
    });
    notifyUi();
  }

  async function handleJobOffer(msg) {
    const jobId = String(msg.jobId || "");
    const modelId = String(msg.modelId || "");
    const skuId = String(msg.skuId || "");
    const reqPubKey = String(msg.reqPubKey || "");
    const decline = (reason, detail) => {
      log(`[provider] decline ${jobId}: ${reason} ${detail || ""}`);
      if (ws && ws.connected) ws.sendJson({ type: "JOB_DECLINE", jobId, reason, detail: detail || "" });
    };

    if (!running || draining) return decline("draining");
    if (activeJob || offerInFlight) return decline("busy");

    offerInFlight = true;
    let lockAcquired = false;
    const releaseLocalLock = () => {
      if (lockAcquired && mediaLock && typeof mediaLock.releaseLock === "function") {
        try { mediaLock.releaseLock("compute_" + jobId); } catch {}
        lockAcquired = false;
      }
    };
    try {
      if (postRunCleanup) {
        await postRunCleanup.catch(() => {});
      }
      if (!running || draining) return decline("draining");
      if (activeJob) return decline("busy");

      const adapter = adapters.getAdapter(modelId);
      if (!adapter) return decline("unsupported_model");
      const curCfg = getConfig() || {};
      const cap = await adapter.probeCapability(adapterDeps, curCfg);
      if (!running || draining) return decline("draining");
      if (!cap || !cap.installed) return decline("model_not_installed");
      if (modelId === "minimax-h3" && skuId.startsWith("h3:1080p:") && !cap.allow1080p) {
        return decline("h3_1080p_not_enabled");
      }
      if (
        modelId === "krea2-local" &&
        /:raw(?::|$)/.test(skuId) &&
        !(Array.isArray(cap.supportedSkus) && cap.supportedSkus.some((s) => /:raw(?::|$)/.test(String(s || ""))))
      ) {
        return decline("krea2_raw_not_installed");
      }
      if (
        modelId === "moss-image-local" &&
        /:edit(?::|$)/.test(skuId) &&
        !(Array.isArray(cap.supportedSkus) && cap.supportedSkus.some((s) => /:edit(?::|$)/.test(String(s || ""))))
      ) {
        return decline("mossimage_edit_lora_not_installed");
      }
      if (
        modelId === "image-upscale-local" &&
        /:7b(?::|$)/.test(skuId) &&
        !(Array.isArray(cap.supportedSkus) && cap.supportedSkus.some((s) => /:7b(?::|$)/.test(String(s || ""))))
      ) {
        return decline("imageupscale_7b_not_installed");
      }

      /* 1. 抢占全局媒体锁（绝不打断本机正在跑的任务） */
      if (mediaLock && typeof mediaLock.tryAcquireLock === "function") {
        const acq = mediaLock.tryAcquireLock({
          nodeId: "compute_" + jobId,
          kind: adapter.nodeKind,
          host: "compute-provider",
        });
        if (!acq || !acq.ok) return decline("busy_local_media_lock");
        lockAcquired = true;
      }

      /* 2. 两阶段显存硬预检（H3 = 18 GB，YuE2 = 16 GB，Qwen 2.1 = 8/12 GB，Breeze = 8 GB）
            先主动释放其他空闲的本地模型后端（严禁两套大模型同卡共存导致 96% 显存抖动/共享内存卡死），
            再量空闲显存；即便目标模型处于 warm 热态，也保留安全余量（防外部进程突然吃光显存触发 CUDA OOM）。 */
      try {
        const needGb = adapter.minFreeVramGb(skuId);
        const effectiveNeed = effectiveVramThreshold(modelId, needGb, cap.warm === true);
        await releaseOtherBackends(modelId, jobId);
        let gpu = await probeGpu({ fresh: true });
        if (gpu && gpu.totalGb > 0 && gpu.freeGb < effectiveNeed) {
          releaseLocalLock();
          return decline("insufficient_vram", `free=${gpu.freeGb}G < need=${effectiveNeed}G`);
        }
      } catch (e) {
        releaseLocalLock();
        return decline("vram_probe_error", String((e && e.message) || e));
      }

      /* 3. 协商临时 X25519 密钥对并回复 JOB_ACCEPT（再次确认未进入优雅停止） */
      if (!running || draining) {
        releaseLocalLock();
        return decline("draining");
      }
      const kp = computeCrypto.generateKeyPair();
      let sessionKeys;
      try {
        sessionKeys = computeCrypto.deriveSessionKeys(kp.privateKey, reqPubKey, jobId);
      } catch (e) {
        releaseLocalLock();
        return decline("invalid_req_pubkey", String((e && e.message) || e));
      }

      const abortController = new AbortController();
      activeJob = {
        jobId,
        modelId,
        skuId,
        units: Number(msg.units) || 0,
        reqNickname: String(msg.reqNickname || ""),
        reqUserId: String(msg.reqUserId || ""),
        pricing: msg.pricing || null,
        adapter,
        sessionKeys,
        abortController,
        p2pSession: null,
        p2pChannel: "",
        pendingSignals: { in: [], out: [] },
        waiters: new Map(),
        startedAt: Date.now(),
        stage: "handshake",
        pct: 2,
        cancelSource: "",
        cancelMeta: null,
        releaseLocalLock,
      };
      notifyUi();

      ws.sendJson({
        type: "JOB_ACCEPT",
        jobId,
        provPubKey: kp.publicKey,
      });

      /* 异步跑完单任务全生命周期 */
      executeAcceptedJob(activeJob, msg).catch((err) => {
        log(`[provider] job ${jobId} unhandled: ${String((err && err.message) || err)}`);
      });
    } finally {
      offerInFlight = false;
      if (stopAfterCurrent && !activeJob && !postRunCleanup) {
        stop({ immediate: true });
        if (typeof o.onAutoStopped === "function") {
          try { o.onAutoStopped(); } catch {}
        }
      }
    }
  }

  function waitSignalEvent(job, eventType, timeoutMs) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        job.waiters.delete(eventType);
        reject(new Error("wait_timeout_" + eventType));
      }, timeoutMs);
      job.waiters.set(eventType, (payload) => {
        clearTimeout(timer);
        job.waiters.delete(eventType);
        resolve(payload);
      });
      job.abortController.signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          job.waiters.delete(eventType);
          reject(new Error("cancelled"));
        },
        { once: true },
      );
    });
  }

  async function executeAcceptedJob(job, offerMsg) {
    const { jobId, adapter, sessionKeys, abortController } = job;
    const auth = getAuth() || {};
    const serverBase = String(auth.serverUrl || "").replace(/\/+$/, "");
    const token = String(auth.token || "");
    const sb = sandbox.createJobDir("prov_" + jobId);

    const pushProgress = (stage, pct, extra) => {
      job.stage = stage;
      job.pct = pct;
      if (ws && ws.connected) {
        ws.sendJson(Object.assign({ type: "JOB_PROGRESS", jobId, stage, pct }, extra || {}));
      }
      notifyUi();
    };

    try {
      pushProgress("receiving", 5);
      const inputCipherPath = path.join(sb.cipherDir, "input.enc");

      /* 接收输入密文：优先 WebRTC P2P，同时监听对端降级到 OSS 密文槽的通知；若任务被取消立刻中断 P2P 握手 */
      let p2pSess = null;
      const onAbortCloseP2p = () => {
        try { if (p2pSess) p2pSess.close(); } catch {}
        try { if (job.p2pSession) job.p2pSession.close(); } catch {}
      };
      abortController.signal.addEventListener("abort", onAbortCloseP2p, { once: true });
      const p2pReadyPromise = (async () => {
        if (abortController.signal.aborted) throw new Error("cancelled");
        if (!p2p || typeof p2p.openSession !== "function" || o.forceRelay) throw new Error("p2p_disabled");
        p2pSess = await p2p.openSession({
          sessionId: "in_prov_" + jobId,
          role: "answerer",
          iceServers: offerMsg.iceServers,
          sendSignal: (signalKind, payload) => {
            if (ws && ws.connected) {
              ws.sendJson({ type: "RTC_SIGNAL", jobId, channel: "in", signalKind, payload });
            }
          },
          timeoutMs: 18000,
        });
        if (abortController.signal.aborted) {
          try { p2pSess.close(); } catch {}
          throw new Error("cancelled");
        }
        job.p2pSession = p2pSess;
        job.p2pChannel = "in";
        /* 重放在 openSession 期间先到达的 offer / ice 信令，防止首包丢失 */
        const queuedIn = job.pendingSignals && job.pendingSignals.in ? job.pendingSignals.in.splice(0) : [];
        for (const sig of queuedIn) p2pSess.handleRemoteSignal(sig.signalKind, sig.payload);
        await p2pSess.waitOpen();
        const r = await p2pSess.receiveFile(inputCipherPath);
        /* 留出 250ms 让 file_ack 帧发出后再关闭通道 */
        await new Promise((res) => setTimeout(res, 250));
        return r;
      })();

      const ossReadyPromise = waitSignalEvent(job, "INPUT_READY_RELAY", 300000).then(async (ev) => {
        const getUrl = ev.getUrl.startsWith("http") ? ev.getUrl : serverBase + ev.getUrl;
        const headers = ev.needAuth ? { Authorization: "Bearer " + token } : {};
        return await httpStreamGet(getUrl, inputCipherPath, headers);
      });

      const recv = await Promise.any([p2pReadyPromise, ossReadyPromise]).catch((agg) => {
        if (abortController.signal.aborted) throw new Error("cancelled");
        const detail =
          agg && Array.isArray(agg.errors)
            ? agg.errors.map((e) => String((e && e.message) || e)).join(" | ")
            : String((agg && agg.message) || agg);
        throw new Error("receive_input_failed: " + detail);
      });
      abortController.signal.removeEventListener("abort", onAbortCloseP2p);
      if (p2pSess) {
        try { p2pSess.close(); } catch {}
        job.p2pSession = null;
        job.p2pChannel = "";
      }

      /* 解密 InputCipher 并严格解包到隔离沙箱 */
      const inputBundlePath = path.join(sb.dir, "input.mtbd");
      await computeCrypto.decryptFileChunked(
        inputCipherPath,
        inputBundlePath,
        sessionKeys.kIn,
        `mtnode:${jobId}:in`,
      );
      const unpacked = computeBundle.unpackBundle({
        bundlePath: inputBundlePath,
        destDir: sb.inDir,
        maxSingleFileBytes: Math.max(computeBundle.DEFAULT_MAX_SINGLE_FILE_BYTES, Number(adapter.maxInputBytes) || 0),
        maxTotalBytes: adapter.maxInputBytes,
      });

      /* 提供方二次白名单清洗 + 四级安全核验（纵深防御，绝不信任对端参数） */
      const provCfg = getConfig() || {};
      const capPre = await adapter.probeCapability(adapterDeps, provCfg).catch(() => ({}));
      const trustContext =
        provCfg.providerMode === "private_only" ||
        (auth.userId && job.reqUserId && String(auth.userId) === String(job.reqUserId))
          ? "private"
          : provCfg.providerMode === "friends"
            ? "friends"
            : "public";
      const rawSan = adapter.sanitizeParams(unpacked.params, unpacked.fileMap, {
        jobId,
        trustContext,
        policy: provCfg.customWorkflowPolicy || { allowL1SafeOp: true, allowL2Signed: true, allowL3Private: false },
        h3Capabilities: provCfg.h3Capabilities || null,
        installedWeights: capPre && Array.isArray(capPre.installedWeights) ? capPre.installedWeights : undefined,
        installedLoras: capPre && Array.isArray(capPre.installedLoras) ? capPre.installedLoras : undefined,
      });
      const san =
        typeof adapters.assertSanitizeContract === "function"
          ? adapters.assertSanitizeContract(job.modelId, rawSan)
          : rawSan;
      if (!san.ok) throw new Error(san.error + ": " + (san.message || ""));
      try {
        const specPre = pricing.getServiceSpec ? pricing.getServiceSpec(job.modelId) : null;
        const fileKeys = Object.keys(unpacked.fileMap || {}).map((k) => ({ key: k }));
        const bInfo = typeof adapter.resolveBilling === "function" ? adapter.resolveBilling(san.cleanParams, fileKeys) : {};
        job.paramsSummary =
          typeof adapters.summarizeParamsForHistory === "function"
            ? adapters.summarizeParamsForHistory(job.modelId, san.cleanParams, bInfo)
            : null;
        job.billingDetail = {
          units: Number(job.units || bInfo.units) || 0,
          unitLabel: String((specPre && specPre.unitLabel) || bInfo.unitLabel || ""),
          activeAddons: Array.isArray(bInfo.activeAddons) ? bInfo.activeAddons : [],
          baseCoins: Number(job.pricing && (job.pricing.baseCoins != null ? job.pricing.baseCoins : job.pricing.unitCoins)) || 0,
          addonCoins: Number((job.pricing && job.pricing.addonCoins) || 0),
          effectiveUnitCoins: Number((job.pricing && job.pricing.effectiveUnitCoins) || 0),
          addonBreakdown: Array.isArray(job.pricing && job.pricing.addonBreakdown) ? job.pricing.addonBreakdown : [],
          workflowId: String(bInfo.workflowId || ""),
          isFree: Number((job.pricing && job.pricing.totalCoins) || 0) === 0,
        };
      } catch {}

      /* 阶段二显存复检：输入密文传输期间若宿主机显存突然被其他进程吃掉，先尝试清场再判不足，避免拉起模型 OOM */
      try {
        const capNow = await adapter.probeCapability(adapterDeps).catch(() => ({ warm: false }));
        const needGb2 = adapter.minFreeVramGb(job.skuId);
        const effNeed2 = effectiveVramThreshold(job.modelId, needGb2, !!(capNow && capNow.warm));
        let gpu2 = await probeGpu({ fresh: true });
        if (gpu2 && gpu2.totalGb > 0 && gpu2.freeGb < effNeed2) {
          await releaseOtherBackends(job.modelId, jobId);
          gpu2 = await probeGpu({ fresh: true });
        }
        if (gpu2 && gpu2.totalGb > 0 && gpu2.freeGb < effNeed2) {
          throw new Error(`insufficient_vram: free=${gpu2.freeGb}G < need=${effNeed2}G`);
        }
      } catch (vErr) {
        if (String((vErr && vErr.message) || vErr).startsWith("insufficient_vram")) throw vErr;
      }

      /* 执行本地模型推理 */
      pushProgress("sampling", 15);
      let lastPushAt = 0;
      const runRes = await adapter.runInSandbox(
        {
          jobId,
          cleanParams: san.cleanParams,
          sandboxDir: sb.dir,
          signal: abortController.signal,
          onProgress: (ev) => {
            const now = Date.now();
            if (now - lastPushAt < 900 && (ev.pct || 0) < 95) return;
            lastPushAt = now;
            pushProgress(ev.stage || "sampling", Math.max(15, Math.min(92, Number(ev.pct) || 20)), {
              step: ev.step,
              totalSteps: ev.totalSteps,
            });
          },
        },
        adapterDeps,
      );

      if (!runRes || !runRes.ok) {
        throw new Error((runRes && (runRes.message || runRes.error)) || "sandbox_run_failed");
      }

      /* 打包产出物并使用一次性 32B K_out 加密 */
      pushProgress("delivering", 94);
      const outBundlePath = path.join(sb.dir, "output.mtbd");
      computeBundle.packBundle({
        params: { outputMeta: runRes.outputMeta || {} },
        files: runRes.outputFiles,
        outPath: outBundlePath,
        maxSingleFileBytes: 250 * 1024 * 1024,
        maxTotalBytes: 350 * 1024 * 1024,
      });

      const { keyBuf: kOutBuf, keyBase64: kOutBase64 } = computeCrypto.generateOutputKey();
      const outCipherPath = path.join(sb.cipherDir, "output.enc");
      const encInfo = await computeCrypto.encryptFileChunked(
        outBundlePath,
        outCipherPath,
        kOutBuf,
        `mtnode:${jobId}:out`,
      );

      /* 向云端提交 OUTPUT_COMMIT（32B K_out + 密文/明文哈希，云端不触碰密文本体） */
      let deliveredTransport = "relay";
      let relaySlot = null;

      /* 优先尝试 WebRTC 直传输出密文；12s 不通则自动申请加密 OSS / 密文兜底槽 */
      let p2pOutOk = false;
      if (p2p && typeof p2p.openSession === "function" && !o.forceRelay) {
        try {
          const bridgeOk = typeof p2p.warmUp === "function" ? await p2p.warmUp() : true;
          if (!bridgeOk) throw new Error("webrtc_unavailable");
          const webrtcCommitSent = ws && ws.sendJson({
            type: "OUTPUT_COMMIT",
            jobId,
            transport: "webrtc",
            cipherSize: encInfo.cipherSize,
            hashCipher: encInfo.hashCipher,
            hashPlain: encInfo.hashPlain,
            kOutBase64,
            outputMeta: runRes.outputMeta || {},
          });
          if (!webrtcCommitSent) {
            throw new Error("ws_disconnected_before_webrtc_commit");
          }
          const outSess = await p2p.openSession({
            sessionId: "out_prov_" + jobId,
            role: "offerer",
            iceServers: offerMsg.iceServers,
            sendSignal: (signalKind, payload) => {
              if (ws && ws.connected) {
                ws.sendJson({ type: "RTC_SIGNAL", jobId, channel: "out", signalKind, payload });
              }
            },
            timeoutMs: 12000,
          });
          job.p2pSession = outSess;
          job.p2pChannel = "out";
          const queuedOut = job.pendingSignals && job.pendingSignals.out ? job.pendingSignals.out.splice(0) : [];
          for (const sig of queuedOut) outSess.handleRemoteSignal(sig.signalKind, sig.payload);
          await outSess.waitOpen();
          await outSess.sendFile(outCipherPath, encInfo.hashCipher);
          outSess.close();
          job.p2pSession = null;
          deliveredTransport = "webrtc";
          p2pOutOk = true;
        } catch (e) {
          log(`[provider] out P2P fallback to relay (${jobId}): ${String((e && e.message) || e)}`);
          if (job.p2pSession) {
            try { job.p2pSession.close(); } catch {}
            job.p2pSession = null;
          }
        }
      }

      if (!p2pOutOk) {
        const slotRes = await retryTransient(
          () =>
            httpJson(`${serverBase}/api/compute/jobs/${encodeURIComponent(jobId)}/relay-slot`, {
              method: "POST",
              token,
              body: { direction: "out", cipherSize: encInfo.cipherSize, hashCipher: encInfo.hashCipher },
            }),
          { attempts: 3, baseDelayMs: 1000, signal: abortController.signal },
        );
        if (!slotRes.ok || !slotRes.json || !slotRes.json.putUrl) {
          throw new Error("relay_out_slot_failed: " + (slotRes.text || slotRes.status));
        }
        relaySlot = slotRes.json;
        const putUrl = relaySlot.putUrl.startsWith("http") ? relaySlot.putUrl : serverBase + relaySlot.putUrl;
        const headers = relaySlot.needAuth ? { Authorization: "Bearer " + token } : {};
        await retryTransient(
          () => httpStreamPut(putUrl, outCipherPath, headers),
          { attempts: 3, baseDelayMs: 1000, signal: abortController.signal },
        );

        const commitPayload = {
          transport: "relay",
          getUrl: relaySlot.getUrl,
          needAuth: !!relaySlot.needAuth,
          cipherSize: encInfo.cipherSize,
          hashCipher: encInfo.hashCipher,
          hashPlain: encInfo.hashPlain,
          kOutBase64,
          outputMeta: runRes.outputMeta || {},
        };
        const commitRes = await retryTransient(
          () =>
            httpJson(`${serverBase}/api/compute/jobs/${encodeURIComponent(jobId)}/commit`, {
              method: "POST",
              token,
              body: commitPayload,
              timeoutMs: 15000,
            }),
          { attempts: 3, baseDelayMs: 1000, signal: abortController.signal },
        );
        if (!commitRes || !commitRes.ok) {
          if (commitRes && commitRes.status === 404) {
            /* 兼容未部署 /commit 接口的旧版服务端 */
            if (!ws || !ws.sendJson(Object.assign({ type: "OUTPUT_COMMIT", jobId }, commitPayload))) {
              throw new Error("ws_commit_failed");
            }
          } else {
            throw new Error("commit_output_failed: " + ((commitRes && (commitRes.text || commitRes.status)) || "unknown"));
          }
        }
      }

      pushProgress("done", 100, { transport: deliveredTransport });
      stats.completed += 1;
      stats.lastJobAt = Date.now();
      const spec = pricing.getServiceSpec ? pricing.getServiceSpec(job.modelId) : null;
      try {
        onJobRecord({
          id: jobId,
          role: "provide",
          modelId: job.modelId,
          skuId: job.skuId,
          peerNickname: job.reqNickname || "",
          peerUserId: job.reqUserId || "",
          deviceName: (getConfig() || {}).deviceName || "",
          ruleName: (job.pricing && job.pricing.ruleName) || "",
          totalCoins: Number((job.pricing && job.pricing.totalCoins) || 0),
          units: Number(job.units) || 0,
          unitLabel: (spec && spec.unitLabel) || "",
          billingDetail: job.billingDetail || null,
          paramsSummary: job.paramsSummary || null,
          startedAt: job.startedAt,
          finishedAt: Date.now(),
          durationMs: Math.max(0, Date.now() - job.startedAt),
          status: "completed",
          error: "",
          transport: deliveredTransport,
        });
      } catch {}
    } catch (e) {
      const msg = String((e && e.message) || e);
      const cSrc = job.cancelSource || "";
      const cMeta = job.cancelMeta || {};
      const spec = pricing.getServiceSpec ? pricing.getServiceSpec(job.modelId) : null;
      if (cSrc === "requester") {
        log(`[provider] job ${jobId} cancelled by requester (forfeited=${!!cMeta.forfeited})`);
        try {
          onJobRecord({
            id: jobId,
            role: "provide",
            modelId: job.modelId,
            skuId: job.skuId,
            peerNickname: job.reqNickname || "",
            peerUserId: job.reqUserId || "",
            deviceName: (getConfig() || {}).deviceName || "",
            ruleName: (job.pricing && job.pricing.ruleName) || "",
            totalCoins: cMeta.forfeited ? Number(cMeta.settledCoins || (job.pricing && job.pricing.totalCoins) || 0) : Number((job.pricing && job.pricing.totalCoins) || 0),
            units: Number(job.units) || 0,
            unitLabel: (spec && spec.unitLabel) || "",
            billingDetail: job.billingDetail || null,
            paramsSummary: job.paramsSummary || null,
            startedAt: job.startedAt,
            finishedAt: Date.now(),
            durationMs: Math.max(0, Date.now() - job.startedAt),
            status: "cancelled",
            forfeited: !!cMeta.forfeited,
            timedOut: !!cMeta.timedOut,
            error: cMeta.forfeited
              ? "需求方中途取消（已补偿结算）"
              : cMeta.timedOut
                ? "任务超时（>15分钟）被需求方无损取消"
                : "需求方已取消",
            transport: "",
          });
        } catch {}
      } else if (cSrc === "provider_cancelled" || cSrc === "provider_stopped") {
        stats.failed += 1;
        stats.providerCancelled += 1;
        log(`[provider] job ${jobId} aborted by provider (${cSrc})`);
        try {
          onJobRecord({
            id: jobId,
            role: "provide",
            modelId: job.modelId,
            skuId: job.skuId,
            peerNickname: job.reqNickname || "",
            peerUserId: job.reqUserId || "",
            deviceName: (getConfig() || {}).deviceName || "",
            ruleName: (job.pricing && job.pricing.ruleName) || "",
            totalCoins: Number((job.pricing && job.pricing.totalCoins) || 0),
            units: Number(job.units) || 0,
            unitLabel: (spec && spec.unitLabel) || "",
            billingDetail: job.billingDetail || null,
            paramsSummary: job.paramsSummary || null,
            startedAt: job.startedAt,
            finishedAt: Date.now(),
            durationMs: Math.max(0, Date.now() - job.startedAt),
            status: "failed",
            providerCancelled: true,
            error:
              cSrc === "provider_stopped"
                ? "本机主动关闭算力分发（计入 1 次失败，已全额退还对方）"
                : "本机主动取消任务（计入 1 次失败，已全额退还对方）",
            transport: "",
          });
        } catch {}
      } else {
        stats.failed += 1;
        log(`[provider] job ${jobId} failed: ${msg}`);
        if (ws && ws.connected) {
          ws.sendJson({ type: "JOB_FAILED", jobId, error: msg.slice(0, 300), detail: msg.slice(0, 300) });
        }
        try {
          onJobRecord({
            id: jobId,
            role: "provide",
            modelId: job.modelId,
            skuId: job.skuId,
            peerNickname: job.reqNickname || "",
            peerUserId: job.reqUserId || "",
            deviceName: (getConfig() || {}).deviceName || "",
            ruleName: (job.pricing && job.pricing.ruleName) || "",
            totalCoins: Number((job.pricing && job.pricing.totalCoins) || 0),
            units: Number(job.units) || 0,
            unitLabel: (spec && spec.unitLabel) || "",
            billingDetail: job.billingDetail || null,
            paramsSummary: job.paramsSummary || null,
            startedAt: job.startedAt,
            finishedAt: Date.now(),
            durationMs: Math.max(0, Date.now() - job.startedAt),
            status: msg === "cancelled" ? "cancelled" : "failed",
            error: msg.slice(0, 240),
            transport: "",
          });
        } catch {}
      }
    } finally {
      if (job.p2pSession) {
        try { job.p2pSession.close(); } catch {}
      }
      /* 铁律：任务终态立即粉碎整个沙箱目录 */
      sandbox.destroyJobDir("prov_" + jobId);
      if (activeJob && activeJob.jobId === jobId) activeJob = null;
      /* 立刻通知渲染层清掉左下角运行浮层（不必等显存释放与心跳回包） */
      notifyUi();
      /* 收尾释放/常驻排程：保持全局媒体锁直到释放彻底结束，防止下一单与本单收尾并发踩踏 */
      let resolveCleanup;
      const cleanupP = new Promise((r) => { resolveCleanup = r; });
      postRunCleanup = cleanupP;
      try {
        await releaseAfterJob(job.modelId, jobId).catch(() => {});
      } finally {
        job.releaseLocalLock();
        if (postRunCleanup === cleanupP) postRunCleanup = null;
        resolveCleanup();
      }
      if (stopAfterCurrent) {
        /* 优雅停服收尾：当前任务完整走完结算且 0 失败记账后，再自动下线分发服务 */
        stop({ immediate: true });
        if (typeof o.onAutoStopped === "function") {
          try { o.onAutoStopped(); } catch {}
        }
      } else if (ws && ws.connected && running) {
        /* 立即上报 idle 状态与最新空闲显存，让云端把排队中的下一单无缝推进过来（无需等 15s 心跳周期） */
        await sendHeartbeat({ fresh: true }).catch(() => {});
      } else {
        notifyUi();
      }
    }
  }

  function handleWsMessage(msg) {
    if (!msg || !msg.type) return;
    if (msg.type === "PROVIDER_QUEUE_STATUS") {
      queueInfo = {
        queueLength: Number(msg.queueLength) || 0,
        maxQueue: Number(msg.maxQueue) || 0,
        queuedItems: Array.isArray(msg.queuedItems) ? msg.queuedItems : [],
      };
      notifyUi();
      return;
    }
    if (msg.type === "JOB_OFFER") {
      handleJobOffer(msg);
    } else if (msg.type === "RTC_SIGNAL" && activeJob && activeJob.jobId === msg.jobId) {
      const ch = msg.channel === "out" ? "out" : "in";
      if (activeJob.p2pSession && activeJob.p2pChannel === ch) {
        activeJob.p2pSession.handleRemoteSignal(msg.signalKind, msg.payload);
      } else if (activeJob.pendingSignals && activeJob.pendingSignals[ch]) {
        activeJob.pendingSignals[ch].push({ signalKind: msg.signalKind, payload: msg.payload });
      }
    } else if (msg.type === "INPUT_READY_RELAY" && activeJob && activeJob.jobId === msg.jobId) {
      const fn = activeJob.waiters.get("INPUT_READY_RELAY");
      if (fn) fn(msg);
    } else if (msg.type === "JOB_CANCEL" && activeJob && activeJob.jobId === msg.jobId) {
      if (!activeJob.cancelSource) {
        activeJob.cancelSource = "requester";
        activeJob.cancelMeta = {
          forfeited: !!msg.forfeited,
          settledCoins: Number(msg.settledCoins) || 0,
          timedOut: !!msg.timedOut,
          reason: String(msg.reason || ""),
        };
      }
      try { activeJob.abortController.abort(); } catch {}
    }
  }

  function start() {
    if (running) {
      if (stopAfterCurrent || draining) {
        draining = false;
        stopAfterCurrent = false;
        sendHeartbeat({ fresh: true }).catch(() => {});
        notifyUi();
      }
      return statusSnapshot();
    }
    const auth = getAuth() || {};
    const url = wsUrlFromServer(auth.serverUrl);
    if (!url || !auth.token) {
      return Object.assign(statusSnapshot(), { error: "not_logged_in" });
    }
    running = true;
    draining = false;
    stopAfterCurrent = false;
    if (mediaLock && typeof mediaLock.registerHostProbe === "function") {
      mediaLock.registerHostProbe("compute-provider", {
        isBusy: () => (activeJob ? "compute_" + activeJob.jobId : ""),
      });
    }
    if (p2p && typeof p2p.warmUp === "function" && !o.forceRelay) {
      p2p.warmUp().catch(() => {});
    }

    ws = new ComputeWsClient({ url, token: auth.token, autoReconnect: true });
    ws.on("open", async () => {
      if (!activeJob) {
        await releaseAllHostsHard("compute_provider_start").catch(() => {});
      }
      sendHello();
    });
    ws.on("message", handleWsMessage);
    ws.on("close", () => {
      queueInfo = { queueLength: 0, maxQueue: Number(queueInfo.maxQueue) || 0, queuedItems: [] };
      notifyUi();
    });
    ws.on("error", (err) => log("[provider] ws error: " + String((err && err.message) || err)));
    ws.connect();

    hbTimer = setInterval(() => {
      sendHeartbeat();
    }, 15000);
    if (hbTimer.unref) hbTimer.unref();

    notifyUi();
    return statusSnapshot();
  }

  function cancelActiveJob(reason) {
    if (!activeJob) return { ok: false, error: "no_active_job" };
    const job = activeJob;
    const errReason = reason === "provider_stopped" ? "provider_stopped" : "provider_cancelled";
    if (!job.cancelSource) job.cancelSource = errReason;
    let notifiedWs = false;
    if (ws && ws.connected) {
      try {
        notifiedWs = !!ws.sendJson({
          type: "JOB_PROVIDER_CANCEL",
          jobId: job.jobId,
          reason: errReason,
        });
      } catch {}
    }
    if (!notifiedWs) {
      try {
        const auth = getAuth() || {};
        const serverBase = String(auth.serverUrl || "").replace(/\/+$/, "");
        const token = String(auth.token || "");
        if (serverBase && token) {
          httpJson(`${serverBase}/api/compute/jobs/${encodeURIComponent(job.jobId)}/cancel`, {
            method: "POST",
            token,
            body: { role: "provider", reason: errReason },
          }).catch(() => {});
        }
      } catch {}
    }
    try { job.abortController.abort(); } catch {}
    notifyUi();
    return { ok: true, jobId: job.jobId, reason: errReason };
  }

  function stop(stopOpts) {
    const optsArg = stopOpts && typeof stopOpts === "object" ? stopOpts : {};
    const immediate = !!optsArg.immediate;
    if (running && (activeJob || offerInFlight || postRunCleanup) && !immediate) {
      draining = true;
      stopAfterCurrent = true;
      sendHeartbeat({ fresh: true }).catch(() => {});
      notifyUi();
      return statusSnapshot();
    }
    running = false;
    draining = false;
    stopAfterCurrent = false;
    if (hbTimer) { clearInterval(hbTimer); hbTimer = null; }
    if (activeJob) {
      cancelActiveJob("provider_stopped");
    }
    if (ws) {
      const sock = ws;
      ws = null;
      /* 留出极短窗口让 JOB_PROVIDER_CANCEL 帧冲刷发出再关闭套接字（云端 close 也会兜底记失败+退币） */
      setTimeout(() => {
        try { sock.close(); } catch {}
      }, 60);
    }
    if (mediaLock && typeof mediaLock.unregisterHostProbe === "function") {
      try { mediaLock.unregisterHostProbe("compute-provider"); } catch {}
    }
    notifyUi();
    return statusSnapshot();
  }

  function setDraining(on) {
    draining = !!on;
    sendHeartbeat();
    return statusSnapshot();
  }

  return {
    start,
    stop,
    cancelActiveJob,
    setDraining,
    statusSnapshot,
    sendHello,
    sendPricingUpdate,
    probeGpu,
    probeCapabilities,
  };
}

module.exports = {
  createComputeProvider,
  parseGpuCsv,
};
