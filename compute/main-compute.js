"use strict";
/**
 * MTNode 算力共享 — 主进程统一宿主（三 Tab 算力中心：分发 · 租用 · 市场）。
 *
 * 职责：
 *   · 读写 `%APPDATA%\pipeline-console\compute-sharing\config.json`（含多套白名单费用规则 pricingConfig 与租用策略 rentConfig，绝不写应用安装目录）；
 *   · 初始化 SandboxManager（启动自动清扫崩溃残留）、P2P 管理器、Provider 与 Client；
 *   · 向渲染层注册 `compute:*` IPC 通道并推送状态/进度事件；
 *   · 应用退出前 `shutdownCompute()` 优雅断连并清理所有临时沙箱。
 */

const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const { execFile } = require("child_process");

const { createSandboxManager } = require("./compute-sandbox.js");
const { createP2pManager } = require("./compute-p2p.js");
const { createComputeProvider } = require("./compute-provider.js");
const { createComputeClient } = require("./compute-client.js");
const adapters = require("./compute-adapters.js");
const pricing = require("./compute-pricing.js");

const CONFIG_DIRNAME = "compute-sharing";
const CONFIG_FILENAME = "config.json";
const HISTORY_FILENAME = "history.json";

let inst = null;

function readJson(p, fb) {
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return fb; }
}

function writeJson(p, obj) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(obj, null, 2), "utf8");
}

function normalizeCustomWorkflowPolicy(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  return {
    allowL1SafeOp: r.allowL1SafeOp !== false,
    allowL2Signed: r.allowL2Signed !== false,
    allowL3Private: r.allowL3Private === true,
  };
}

function normalizeH3Capabilities(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const normMap = (m) => {
    const out = {};
    if (m && typeof m === "object") {
      for (const k of Object.keys(m)) {
        const sk = String(k || "").trim();
        if (sk && typeof m[k] === "boolean") out[sk] = m[k];
      }
    }
    return out;
  };
  return {
    allow1080p: r.allow1080p === true,
    allowedWorkflows: normMap(r.allowedWorkflows),
    allow1080pWorkflows: normMap(r.allow1080pWorkflows),
  };
}

function getH3WorkflowCatalog(cfg) {
  try {
    const h3 = require("../h3/main-h3.js");
    const h3Community = require("../h3/h3-community-presets.js");
    const comfySec = require("../comfy/comfy-security.js");
    const installedWeights = new Set();
    for (const w of typeof h3.getInstalledWeights === "function" ? h3.getInstalledWeights() : []) {
      const low = String(w || "").trim().toLowerCase();
      if (!low) continue;
      installedWeights.add(low);
      installedWeights.add(path.basename(low));
    }
    const lib = typeof h3.workflowLibrary === "function" ? h3.workflowLibrary() : null;
    const rawList = lib && typeof lib.list === "function" ? lib.list({ force: false }) : null;
    const items = Array.isArray(rawList)
      ? rawList
      : rawList && Array.isArray(rawList.items)
        ? rawList.items
        : [];
    if (items.length) {
      return items
        .filter((it) => it && it.executable !== false)
        .map((it) => {
          const id = String(it.id || "");
          const preset = id.startsWith("builtin:community_") ? h3Community.getCommunityPreset(id) : null;
          const recGraph =
            it.graph && typeof it.graph === "object"
              ? it.graph
              : lib && typeof lib.get === "function"
                ? (lib.get(id) || {}).graph
                : null;
          const reqSet = new Map();
          for (const m of preset && Array.isArray(preset.requiredModels) ? preset.requiredModels : []) {
            const name = path.basename(String(m || "").replace(/\\/g, "/")).trim();
            if (name && !reqSet.has(name.toLowerCase())) reqSet.set(name.toLowerCase(), name);
          }
          if (recGraph && typeof comfySec.extractRequiredWeights === "function") {
            for (const m of comfySec.extractRequiredWeights(recGraph)) {
              const name = path.basename(String(m || "").replace(/\\/g, "/")).trim();
              if (name && !reqSet.has(name.toLowerCase())) reqSet.set(name.toLowerCase(), name);
            }
          }
          const reqModels = Array.from(reqSet.values());
          const missingModels = reqModels.filter((m) => {
            const low = String(m || "").trim().toLowerCase();
            return low && !installedWeights.has(low) && !installedWeights.has(path.basename(low));
          });
          return {
            id,
            title: String(it.title || id),
            group: String(it.group || (id.startsWith("builtin:") ? "builtin" : "mine")),
            nodeCount: Number(it.nodeCount) || 0,
            requiredModels: reqModels,
            missingModels,
            weightsReady: missingModels.length === 0,
            defaultAllow1080p: id === "builtin:r2v" || id === "builtin:fl2va",
          };
        });
    }
  } catch {}
  try {
    const h3Community = require("../h3/h3-community-presets.js");
    const out = [
      { id: "builtin:r2v", title: "内置 R2V 多参考生成", group: "builtin", weightsReady: true, defaultAllow1080p: true, missingModels: [] },
      { id: "builtin:fl2va", title: "内置 FL2VA 首末帧生成", group: "builtin", weightsReady: true, defaultAllow1080p: true, missingModels: [] },
    ];
    for (const p of h3Community.COMMUNITY_PRESETS || []) {
      out.push({
        id: p.id,
        title: p.title,
        group: "builtin",
        weightsReady: true,
        defaultAllow1080p: false,
        missingModels: [],
      });
    }
    return out;
  } catch {
    return [
      { id: "builtin:r2v", title: "内置 R2V 多参考生成", group: "builtin", weightsReady: true, defaultAllow1080p: true, missingModels: [] },
      { id: "builtin:fl2va", title: "内置 FL2VA 首末帧生成", group: "builtin", weightsReady: true, defaultAllow1080p: true, missingModels: [] },
    ];
  }
}

function queryGpuVramProcesses(gpuExecRunner) {
  return new Promise((resolve) => {
    const fallbackNvidiaSmi = () => {
      const runner = typeof gpuExecRunner === "function" ? gpuExecRunner : execFile;
      runner(
        "nvidia-smi",
        ["--query-compute-apps=pid,process_name,used_gpu_memory", "--format=csv,noheader,nounits"],
        { windowsHide: true, timeout: 4000 },
        (err, stdout) => {
          if (err) {
            return resolve({ ok: false, error: "probe_failed", source: "nvidia-smi", processes: [], totalUsedMb: 0 });
          }
          const procs = [];
          for (const line of String(stdout || "").trim().split(/\r?\n/)) {
            const parts = line.split(",").map((s) => s.trim());
            if (parts.length < 3) continue;
            const pid = Number(parts[0]) || 0;
            const rawName = parts[1] || `PID ${pid}`;
            const mb = Number(parts[2]);
            if (!pid) continue;
            const name = path.basename(rawName);
            procs.push({
              pid,
              name,
              usedMb: Number.isFinite(mb) ? Math.round(mb * 10) / 10 : 0,
              usedGb: Number.isFinite(mb) ? Math.round((mb / 1024) * 100) / 100 : 0,
            });
          }
          procs.sort((a, b) => b.usedMb - a.usedMb);
          const totalUsedMb = Math.round(procs.reduce((s, x) => s + x.usedMb, 0) * 10) / 10;
          resolve({ ok: true, source: "nvidia-smi", processes: procs.slice(0, 30), totalUsedMb });
        },
      );
    };

    if (process.platform === "win32") {
      const psScript = [
        "$ErrorActionPreference='SilentlyContinue';",
        "$samples=(Get-Counter '\\GPU Process Memory(*)\\Local Usage').CounterSamples | Where-Object { $_.CookedValue -gt 1048576 };",
        "$map=@{};",
        "foreach($s in $samples){ if($s.InstanceName -match 'pid_(\\d+)'){ $p=[int]$matches[1]; $mb=[math]::Round($s.CookedValue/1MB,1); if(-not $map.ContainsKey($p) -or $mb -gt $map[$p]){ $map[$p]=$mb } } };",
        "$out=@();",
        "foreach($kv in $map.GetEnumerator()){ $proc=Get-Process -Id $kv.Key; $nm=if($proc -and $proc.ProcessName){$proc.ProcessName}elseif($kv.Key -eq 4){'System'}else{'PID '+$kv.Key}; $out+=[pscustomobject]@{pid=$kv.Key;name=$nm;usedMb=$kv.Value} };",
        "@($out | Sort-Object usedMb -Descending | Select-Object -First 30) | ConvertTo-Json -Compress",
      ].join(" ");
      execFile(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", psScript],
        { windowsHide: true, timeout: 6000 },
        (err, stdout) => {
          if (err) return fallbackNvidiaSmi();
          try {
            const raw = String(stdout || "").trim();
            if (!raw || raw === "null") return resolve({ ok: true, source: "windows_pdh", processes: [], totalUsedMb: 0 });
            const arr = JSON.parse(raw);
            const list = Array.isArray(arr) ? arr : arr && typeof arr === "object" ? [arr] : [];
            const procs = list
              .filter((x) => x && Number(x.pid) > 0 && Number(x.usedMb) > 0)
              .map((x) => {
                const usedMb = Math.round(Number(x.usedMb) * 10) / 10;
                return {
                  pid: Number(x.pid),
                  name: String(x.name || `PID ${x.pid}`),
                  usedMb,
                  usedGb: Math.round((usedMb / 1024) * 100) / 100,
                };
              });
            const totalUsedMb = Math.round(procs.reduce((s, x) => s + x.usedMb, 0) * 10) / 10;
            resolve({ ok: true, source: "windows_pdh", processes: procs, totalUsedMb });
          } catch {
            fallbackNvidiaSmi();
          }
        },
      );
      return;
    }
    fallbackNvidiaSmi();
  });
}

function registerComputeIpc(opts) {
  const o = opts || {};
  const { ipcMain } = require("electron");
  const getDataDir = typeof o.getDataDir === "function" ? o.getDataDir : () => "";
  const getMainWin = typeof o.getMainWin === "function" ? o.getMainWin : () => null;
  const getAuth = typeof o.getAuth === "function" ? o.getAuth : () => ({ serverUrl: "", token: "" });
  const getAssetDir = typeof o.getAssetDir === "function" ? o.getAssetDir : () => "";
  const appRoot = o.appRoot || path.join(__dirname, "..");
  const log = typeof o.log === "function" ? o.log : () => {};

  const cfgFile = () => path.join(getDataDir(), CONFIG_DIRNAME, CONFIG_FILENAME);
  const historyFile = () => path.join(getDataDir(), CONFIG_DIRNAME, HISTORY_FILENAME);

  function loadHistory() {
    const raw = readJson(historyFile(), null);
    const provide = raw && Array.isArray(raw.provide) ? raw.provide : [];
    const rent = raw && Array.isArray(raw.rent) ? raw.rent : [];
    const hasUsedCompute = Boolean(
      (raw && raw.hasUsedCompute === true) || provide.length > 0 || rent.length > 0,
    );
    return {
      hasUsedCompute,
      provide,
      rent,
    };
  }

  function appendHistory(rec) {
    if (!rec || typeof rec !== "object") return loadHistory();
    const role = rec.role === "provide" ? "provide" : "rent";
    const cur = loadHistory();
    const item = {
      id: String(rec.id || "cj_" + crypto.randomBytes(4).toString("hex")),
      role,
      modelId: String(rec.modelId || ""),
      skuId: String(rec.skuId || ""),
      peerNickname: String(rec.peerNickname || ""),
      peerUserId: String(rec.peerUserId || ""),
      deviceName: String(rec.deviceName || ""),
      ruleName: String(rec.ruleName || ""),
      totalCoins: Number(rec.totalCoins) || 0,
      units: Number(rec.units) || 0,
      unitLabel: String(rec.unitLabel || ""),
      billingDetail: rec.billingDetail && typeof rec.billingDetail === "object" ? rec.billingDetail : null,
      paramsSummary: rec.paramsSummary && typeof rec.paramsSummary === "object" ? rec.paramsSummary : null,
      startedAt: Number(rec.startedAt) || Date.now(),
      finishedAt: Number(rec.finishedAt) || Date.now(),
      durationMs: Math.max(0, Number(rec.durationMs) || 0),
      status: String(rec.status || "completed"),
      error: String(rec.error || ""),
      transport: String(rec.transport || ""),
      relayBytes: Math.max(0, Number(rec.relayBytes) || 0),
      relayCoins: Math.max(0, Number(rec.relayCoins) || 0),
      forfeited: !!rec.forfeited,
      providerCancelled: !!rec.providerCancelled,
      timedOut: !!rec.timedOut,
      refunded: rec.refunded === undefined ? undefined : !!rec.refunded,
    };
    const list = cur[role].filter((x) => x && x.id !== item.id);
    list.unshift(item);
    cur[role] = list;
    cur.hasUsedCompute = true;
    try { writeJson(historyFile(), cur); } catch {}
    broadcast("compute:historyUpdated", cur);
    return cur;
  }

  function clearHistory(role) {
    const cur = loadHistory();
    if (role === "provide") cur.provide = [];
    else if (role === "rent") cur.rent = [];
    else {
      cur.provide = [];
      cur.rent = [];
    }
    try { writeJson(historyFile(), cur); } catch {}
    broadcast("compute:historyUpdated", cur);
    return cur;
  }

  function pruneHistoryBefore(beforeTs, role) {
    const ts = Number(beforeTs);
    const cur = loadHistory();
    if (!Number.isFinite(ts) || ts <= 0) {
      return Object.assign({ ok: false, error: "invalid_timestamp", removedCount: 0 }, cur);
    }
    const r = String(role || "all");
    const keepItem = (x) => (Number(x && (x.finishedAt || x.startedAt)) || 0) >= ts;
    let removedCount = 0;
    if (r === "provide" || r === "all") {
      const beforeLen = cur.provide.length;
      cur.provide = cur.provide.filter((x) => x && keepItem(x));
      removedCount += Math.max(0, beforeLen - cur.provide.length);
    }
    if (r === "rent" || r === "all") {
      const beforeLen = cur.rent.length;
      cur.rent = cur.rent.filter((x) => x && keepItem(x));
      removedCount += Math.max(0, beforeLen - cur.rent.length);
    }
    try { writeJson(historyFile(), cur); } catch {}
    broadcast("compute:historyUpdated", cur);
    return Object.assign({ ok: true, removedCount }, cur);
  }

  function loadConfig() {
    const raw = readJson(cfgFile(), {}) || {};
    let dirty = false;
    if (!raw.deviceId) {
      raw.deviceId = "dev_" + crypto.randomBytes(6).toString("hex");
      dirty = true;
    }
    if (!raw.deviceName) {
      raw.deviceName = os.hostname() || "MTNode-PC";
      dirty = true;
    }
    const pricingConfig = pricing.normalizePricingConfig(raw.pricingConfig || pricing.defaultPricingConfig());
    const rentConfig = pricing.normalizeRentConfig(raw.rentConfig || pricing.defaultRentConfig());
    const ackVer = Math.max(Number(raw.privacyAckVer) || 0, Number(raw.privacyAckVersion) || 0);
    const cfg = {
      deviceId: String(raw.deviceId),
      deviceName: String(raw.deviceName),
      providerEnabled: !!raw.providerEnabled,
      providerMode: ["private_only", "friends", "public", "hybrid"].includes(raw.providerMode)
        ? raw.providerMode
        : pricingConfig.defaultPublic
          ? "public"
          : "private_only",
      privacyAckVer: ackVer,
      privacyAckVersion: ackVer,
      groupIds: Array.isArray(raw.groupIds) ? raw.groupIds.map(String) : [],
      allowedModels: Object.assign(
        {
          "minimax-h3": true,
          "video-upscale-local": true,
          "video-interp-local": true,
          "qwen-image-local": true,
          "flux3-klein-local": true,
          "krea2-local": true,
          "moss-image-local": true,
          "image-upscale-local": true,
          "breeze-tts-local": true,
          "yue2-local": true,
          "infinitetalk-local": true,
          "soulxflashhead-local": true,
          "moss-music": true,
        },
        raw.allowedModels && typeof raw.allowedModels === "object" ? raw.allowedModels : {},
      ),
      pricingConfig,
      rentConfig,
      customWorkflowPolicy: normalizeCustomWorkflowPolicy(raw.customWorkflowPolicy),
      h3Capabilities: normalizeH3Capabilities(raw.h3Capabilities),
    };
    if (dirty) {
      try { writeJson(cfgFile(), cfg); } catch {}
    }
    return cfg;
  }

  function saveConfig(patch) {
    const cur = loadConfig();
    const next = Object.assign({}, cur, patch || {});
    if (patch && patch.pricingConfig) {
      next.pricingConfig = pricing.normalizePricingConfig(patch.pricingConfig);
      next.providerMode = next.pricingConfig.defaultPublic ? "public" : "friends";
    }
    if (patch && patch.rentConfig) {
      next.rentConfig = pricing.normalizeRentConfig(patch.rentConfig);
    }
    if (patch && patch.customWorkflowPolicy) {
      next.customWorkflowPolicy = normalizeCustomWorkflowPolicy(patch.customWorkflowPolicy);
    } else {
      next.customWorkflowPolicy = normalizeCustomWorkflowPolicy(cur.customWorkflowPolicy);
    }
    if (patch && (patch.privacyAckVer != null || patch.privacyAckVersion != null)) {
      const ackVer = Math.max(
        Number(patch.privacyAckVer) || 0,
        Number(patch.privacyAckVersion) || 0,
        Number(cur.privacyAckVer) || 0,
        Number(cur.privacyAckVersion) || 0,
      );
      next.privacyAckVer = ackVer;
      next.privacyAckVersion = ackVer;
    }
    if (patch && patch.h3Capabilities) {
      next.h3Capabilities = normalizeH3Capabilities(patch.h3Capabilities);
    } else {
      next.h3Capabilities = normalizeH3Capabilities(cur.h3Capabilities);
    }
    writeJson(cfgFile(), next);
    return next;
  }

  function broadcast(channel, payload) {
    try {
      const win = getMainWin();
      if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
    } catch {}
  }

  const sandbox = createSandboxManager({ getDataDir, appRoot });
  /* 只清理超过 15 分钟的崩溃残留，绝不误删并发启动或另一在途算力沙箱目录 */
  const swept = sandbox.sweepAll(15 * 60 * 1000);
  if (swept.removed > 0) log(`[compute] startup swept ${swept.removed} stale sandbox dir(s)`);

  const p2p = createP2pManager({});

  const provider = createComputeProvider({
    sandbox,
    p2p,
    getConfig: loadConfig,
    getAuth,
    mediaLock: o.mediaLock,
    vramOrchestrator: o.vramOrchestrator,
    gpuExecFile: o.gpuExecFile,
    log,
    onStatusChange: (snap) => broadcast("compute:providerStatus", snap),
    onJobRecord: (rec) => appendHistory(rec),
    onAutoStopped: () => {
      try { saveConfig({ providerEnabled: false }); } catch {}
    },
  });

  const client = createComputeClient({
    sandbox,
    p2p,
    getAuth,
    getDefaultOutDir: (wfId) => {
      try {
        const d = getAssetDir(wfId);
        if (d) return d;
      } catch {}
      return path.join(getDataDir(), "asset-tmp");
    },
    onJobRecord: (rec) => appendHistory(rec),
    log,
  });

  async function probeLocalServices() {
    const cfgNow = loadConfig();
    const [gpu, items] = await Promise.all([
      provider.probeGpu().catch(() => null),
      Promise.all(
        pricing.SERVICE_CATALOG.map(async (spec) => {
          const adp = adapters.getAdapter(spec.modelId);
          const cap = adp
            ? await adp.probeCapability({}, cfgNow).catch(() => ({ installed: false, warm: false, supportedSkus: [] }))
            : { installed: false, warm: false, supportedSkus: [] };
          return Object.assign({}, spec, {
            installed: !!(cap && cap.installed),
            warm: !!(cap && cap.warm),
          });
        }),
      ),
    ]);
    return { gpu, services: items };
  }

  ipcMain.handle("compute:getConfig", async () => {
    const local = await probeLocalServices();
    const curCfg = loadConfig();
    return {
      ok: true,
      config: curCfg,
      provider: provider.statusSnapshot(),
      localGpu: local.gpu,
      localServices: local.services,
      h3Workflows: getH3WorkflowCatalog(curCfg),
      catalog: pricing.SERVICE_CATALOG,
      supportedModels: adapters.listAdapters().map((a) => ({
        modelId: a.modelId,
        nodeKind: a.nodeKind,
        label: a.label,
        minFreeVramGb: a.minFreeVramGb(),
      })),
    };
  });

  ipcMain.handle("compute:getGpuProcesses", async () => {
    return await queryGpuVramProcesses(o.gpuExecFile);
  });

  ipcMain.handle("compute:setConfig", async (_e, patch) => {
    const cfg = saveConfig(patch || {});
    if (provider.statusSnapshot().running) {
      if (patch && patch.pricingConfig) provider.sendPricingUpdate();
      provider.sendHello().catch(() => {});
    }
    return { ok: true, config: cfg, provider: provider.statusSnapshot() };
  });

  ipcMain.handle("compute:providerStart", async () => {
    saveConfig({ providerEnabled: true });
    return { ok: true, provider: provider.start() };
  });

  ipcMain.handle("compute:providerStop", async (_e, opts) => {
    const immediate = !!(opts && opts.immediate);
    saveConfig({ providerEnabled: false });
    return { ok: true, provider: provider.stop({ immediate }) };
  });

  ipcMain.handle("compute:providerCancelJob", async (_e, reason) => {
    return provider.cancelActiveJob(String(reason || "provider_cancelled"));
  });

  ipcMain.handle("compute:listNodes", async () => {
    try { return await client.listMyNodes(); }
    catch (e) { return { ok: false, error: String((e && e.message) || e), nodes: [], groups: [] }; }
  });

  ipcMain.handle("compute:getMarket", async (_e, filters) => {
    try { return await client.getMarket(filters || {}); }
    catch (e) { return { ok: false, error: String((e && e.message) || e), providers: [], minPrices: {} }; }
  });

  ipcMain.handle("compute:quoteJob", async (_e, req) => {
    try { return await client.quoteJob(req || {}); }
    catch (e) { return { ok: false, error: String((e && e.message) || e), candidates: [] }; }
  });

  ipcMain.handle("compute:toggleFavorite", async (_e, targetUserId) => {
    try { return await client.toggleFavorite(targetUserId); }
    catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
  });

  ipcMain.handle("compute:searchUsers", async (_e, q) => {
    try { return await client.searchUsers(q); }
    catch (e) { return { ok: false, error: String((e && e.message) || e), users: [] }; }
  });

  ipcMain.handle("compute:createGroup", async (_e, name) => {
    try {
      const r = await client.createGroup(String(name || ""));
      if (r && r.ok && r.group && r.group.id) {
        const cfg = loadConfig();
        if (!cfg.groupIds.includes(r.group.id)) {
          saveConfig({ groupIds: cfg.groupIds.concat([r.group.id]) });
          if (provider.statusSnapshot().running) provider.sendHello().catch(() => {});
        }
      }
      return r;
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });

  ipcMain.handle("compute:joinGroup", async (_e, inviteCode) => {
    try {
      const r = await client.joinGroup(String(inviteCode || "").trim());
      if (r && r.ok && r.group && r.group.id) {
        const cfg = loadConfig();
        if (!cfg.groupIds.includes(r.group.id)) {
          saveConfig({ groupIds: cfg.groupIds.concat([r.group.id]) });
          if (provider.statusSnapshot().running) provider.sendHello().catch(() => {});
        }
      }
      return r;
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });

  const pendingRelayConfirms = new Map();

  ipcMain.handle("compute:replyRelayConfirm", async (_e, payload) => {
    const p = payload || {};
    const reqId = String(p.reqId || "");
    const fn = pendingRelayConfirms.get(reqId);
    if (fn) {
      pendingRelayConfirms.delete(reqId);
      if (p.rememberAuto) {
        try {
          const cur = loadConfig();
          saveConfig({ rentConfig: Object.assign({}, cur.rentConfig, { relayPolicy: "auto" }) });
        } catch {}
      }
      fn({ allow: !!p.allow, rememberAuto: !!p.rememberAuto });
    }
    return { ok: true };
  });

  function askRendererRelayConfirm(info) {
    try {
      const latest = loadConfig();
      if (latest && latest.rentConfig && latest.rentConfig.relayPolicy === "auto") {
        return Promise.resolve({ allow: true, rememberAuto: false });
      }
    } catch {}
    return new Promise((resolve) => {
      const win = getMainWin();
      if (!win || win.isDestroyed()) return resolve({ allow: true });
      const reqId = "rc_" + crypto.randomBytes(6).toString("hex");
      const timer = setTimeout(() => {
        if (pendingRelayConfirms.has(reqId)) {
          pendingRelayConfirms.delete(reqId);
          resolve({ allow: false });
        }
      }, 90000);
      if (timer.unref) timer.unref();
      pendingRelayConfirms.set(reqId, (ans) => {
        clearTimeout(timer);
        resolve(ans);
      });
      broadcast("compute:relayConfirmPrompt", Object.assign({ reqId }, info || {}));
    });
  }

  ipcMain.handle("compute:runJob", async (_e, req) => {
    const r = req || {};
    const nodeId = String((r.params && r.params.nodeId) || "");
    const cfg = loadConfig();
    const relayPolicy = (cfg.rentConfig && cfg.rentConfig.relayPolicy) || "confirm";
    return await client.runRemoteJob(
      Object.assign({}, r, {
        relayPolicy: r.relayPolicy || relayPolicy,
        onRelayConfirm: (info) => askRendererRelayConfirm(Object.assign({ nodeId }, info || {})),
        onProgress: (ev) => {
          broadcast("compute:jobProgress", Object.assign({ nodeId, modelId: r.modelId }, ev || {}));
        },
      }),
    );
  });

  ipcMain.handle("compute:cancelJob", async (_e, jobId, opts) => client.cancelJob(jobId, opts));
  ipcMain.handle("compute:getHistory", async () => Object.assign({ ok: true }, loadHistory()));
  ipcMain.handle("compute:clearHistory", async (_e, role) => Object.assign({ ok: true }, clearHistory(String(role || "all"))));
  ipcMain.handle("compute:pruneHistoryBefore", async (_e, opts) => {
    const oPrune = opts && typeof opts === "object" ? opts : {};
    return pruneHistoryBefore(oPrune.beforeTs, oPrune.role || "all");
  });

  try {
    const cfg = loadConfig();
    if (cfg.providerEnabled) {
      const t = setTimeout(() => {
        const auth = getAuth() || {};
        if (auth.serverUrl && auth.token) provider.start();
      }, 4000);
      if (t.unref) t.unref();
    }
  } catch {}

  inst = {
    provider,
    client,
    sandbox,
    p2p,
    shutdown() {
      try { provider.stop({ immediate: true }); } catch {}
      try { client.close(); } catch {}
      try { p2p.shutdown(); } catch {}
      try { sandbox.sweepAll(0); } catch {}
    },
  };
  return inst;
}

function shutdownCompute() {
  if (inst) {
    inst.shutdown();
    inst = null;
  }
}

function getP2pManager() {
  return inst ? inst.p2p : null;
}

module.exports = {
  registerComputeIpc,
  shutdownCompute,
  getP2pManager,
};
