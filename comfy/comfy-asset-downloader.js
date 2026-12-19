"use strict";
/* ═══════════════════════════════════════════════════════════════════════════
 * MTNode · ComfyUI 模型 / LoRA / 自定义节点包 断点续传与后台下载管理器
 *
 * 职责：
 *   1. downloadResumableFile：通用 HTTP Range 断点续传下载器
 *      - 自动保留 .part 临时文件（暂停 / 断网 / 分块卡死 / 提前 EOF 一律保留进度）
 *      - 单源失速重试（stallTimeoutMs）+ 镜像链自动故障切换（不丢已下字节）
 *      - 实时吐出 pct / receivedBytes / totalBytes / speedBps / provider / resumedFromBytes
 *   2. KNOWN_CUSTOM_NODE_PACKS / ensureCustomNodesDownloaded：
 *      - 已知 ComfyUI 自定义节点包镜像源注册与断点续传拉取 + 解压安装
 *   3. createDownloadTaskManager：
 *      - 主进程常驻后台任务表（并发去重、断点暂停、窗口重开状态恢复、进度事件广播）
 *
 * 纯 Node 实现，零 Electron / DOM 依赖。
 * ═══════════════════════════════════════════════════════════════════════════ */

const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

function makeAbortError(msg = "cancelled") {
  const err = new Error(msg);
  err.code = "ABORT_ERR";
  err.name = "AbortError";
  return err;
}

function isAbortError(err) {
  return !!(
    err &&
    (err.code === "ABORT_ERR" ||
      err.name === "AbortError" ||
      /^(cancelled|aborted)$/i.test(String(err.message || "").trim()))
  );
}

function parseContentRangeTotal(headerVal) {
  const m = /bytes\s+\d+\s*-\s*\d+\s*\/\s*(\d+)/i.exec(String(headerVal || ""));
  if (!m) return 0;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function defaultValidateFile(filePath, minBytes) {
  try {
    const st = fs.statSync(filePath);
    const floor = Number.isFinite(Number(minBytes)) && Number(minBytes) > 0 ? Number(minBytes) : 16;
    return st.isFile() && st.size >= floor;
  } catch {
    return false;
  }
}

function isValidZipFile(filePath, minBytes = 256) {
  try {
    const st = fs.statSync(filePath);
    if (!st.isFile() || st.size < Math.max(64, Number(minBytes) || 256)) return false;
    const fd = fs.openSync(filePath, "r");
    try {
      const buf = Buffer.alloc(4);
      const n = fs.readSync(fd, buf, 0, 4, 0);
      if (n < 4) return false;
      return buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05) && (buf[3] === 0x04 || buf[3] === 0x06);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

function safeStatSize(fp) {
  try {
    const st = fs.statSync(fp);
    return st.isFile() ? Number(st.size) || 0 : 0;
  } catch {
    return 0;
  }
}

const inFlightFiles = new Map();
const inFlightNodePacks = new Map();
const dyingTasks = new Map();

function normalizeInFlightKey(targetPath) {
  const abs = path.resolve(String(targetPath || ""));
  return process.platform === "win32" ? abs.toLowerCase() : abs;
}

/**
 * 进程级并发去重与引用计数取消：同一目标在下载/安装进行中时复用同一主任务、向全部订阅者广播进度与日志；
 * 单个调用方取消仅退出其自身等待，仅当全部订阅者都取消时才真正中止底层下载，并确保重试等下一轮安全等待旧句柄关闭。
 */
function runDeduplicatedTask(map, rawKey, { signal, onProgress, onLog, meta, reuseLog, start } = {}) {
  if (signal && signal.aborted) {
    return Promise.reject(makeAbortError());
  }
  const key = normalizeInFlightKey(rawKey);
  const extraMeta = meta && typeof meta === "object" ? meta : null;
  let slot = map.get(key);
  if (!slot) {
    const innerAc = new AbortController();
    const subscribers = new Set();
    const prevDying = dyingTasks.get(key);
    const emitProgress = (ev) => {
      if (!ev || typeof ev !== "object") return;
      for (const s of Array.from(subscribers)) {
        if (typeof s.onProgress === "function") {
          try {
            s.onProgress(s.meta ? { ...ev, ...s.meta } : ev);
          } catch {}
        }
      }
    };
    const emitLog = (line) => {
      for (const s of Array.from(subscribers)) {
        if (typeof s.onLog === "function") {
          try { s.onLog(line); } catch {}
        }
      }
    };
    const promise = (async () => {
      if (prevDying) {
        await prevDying;
        if (innerAc.signal.aborted) throw makeAbortError();
      }
      return await start({ signal: innerAc.signal, emitProgress, emitLog });
    })().finally(() => {
      if (map.get(key) === slot) map.delete(key);
    });
    slot = { promise, innerAc, subscribers };
    map.set(key, slot);
  } else if (reuseLog && typeof onLog === "function") {
    try { onLog(reuseLog); } catch {}
  }

  const sub = { onProgress, onLog, meta: extraMeta };
  slot.subscribers.add(sub);

  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      slot.subscribers.delete(sub);
      if (signal) signal.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      if (slot.subscribers.size === 0) {
        if (map.get(key) === slot) map.delete(key);
        const settleGuard = slot.promise.catch(() => {}).finally(() => {
          if (dyingTasks.get(key) === settleGuard) dyingTasks.delete(key);
        });
        dyingTasks.set(key, settleGuard);
        try { slot.innerAc.abort(); } catch {}
      }
      reject(makeAbortError());
    };
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
    slot.promise.then(
      (res) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(res);
      },
      (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      },
    );
  });
}

/**
 * 带 Range 断点续传、失速自愈与多源回退的通用文件下载器（内核）
 */
async function downloadResumableFileCore({
  sources,
  destPath,
  partPath,
  minBytes = 1024,
  expectedBytes = 0,
  validateFile,
  signal,
  fetchImpl,
  stallTimeoutMs = 30000,
  maxRetriesPerSource = 2,
  onProgress,
  onLog,
  meta,
} = {}) {
  const list = Array.isArray(sources) ? sources : [];
  const fetchFn = typeof fetchImpl === "function" ? fetchImpl : globalThis.fetch;
  if (typeof fetchFn !== "function") {
    throw new Error("当前运行环境不支持 fetch");
  }
  const tmpPath = partPath || destPath + ".part";
  const validator = typeof validateFile === "function" ? (fp) => validateFile(fp, minBytes) : (fp) => defaultValidateFile(fp, minBytes);
  const filename = path.basename(String(destPath || tmpPath));
  const extraMeta = meta && typeof meta === "object" ? meta : {};

  if (destPath && validator(destPath)) {
    const sz = safeStatSize(destPath);
    return {
      skipped: true,
      destPath,
      provider: "local",
      receivedBytes: sz,
      totalBytes: sz,
      resumedFromBytes: 0,
    };
  }
  if (!list.length) {
    throw new Error(`文件 ${filename} 没有可用的下载源`);
  }

  fs.mkdirSync(path.dirname(destPath || tmpPath), { recursive: true });
  const errors = [];

  const emitTick = (provider, receivedBytes, totalBytes, speedBps, resumedFromBytes) => {
    if (typeof onProgress !== "function") return;
    const tot = Number(totalBytes) || 0;
    const recv = Number(receivedBytes) || 0;
    const pct = tot > 0 ? Math.min(99, Math.round((recv / tot) * 100)) : 0;
    onProgress({
      ...extraMeta,
      filename,
      provider,
      receivedBytes: recv,
      totalBytes: tot,
      pct,
      speedBps: Math.max(0, Math.round(Number(speedBps) || 0)),
      resumedFromBytes: Number(resumedFromBytes) || 0,
    });
  };

  for (const src of list) {
    let attempt = 0;
    const maxAttempts = Math.max(1, Number(maxRetriesPerSource) || 1);
    while (attempt < maxAttempts) {
      attempt++;
      if (signal && signal.aborted) throw makeAbortError();

      const existingOffset = safeStatSize(tmpPath);
      const headers = {
        "User-Agent": "MTNode-AssetDownloader/2.0",
      };
      if (existingOffset > 0) {
        headers.Range = `bytes=${existingOffset}-`;
      }

      if (typeof onLog === "function") {
        onLog(
          `[dl] ${filename}（${src.provider}${existingOffset > 0 ? `，断点续传 @ ${(existingOffset / 1024 / 1024).toFixed(1)} MB` : ""}${attempt > 1 ? ` · 重试 ${attempt}/${maxAttempts}` : ""}）：${src.url}`,
        );
      }

      const reqAc = new AbortController();
      const onOuterAbort = () => reqAc.abort();
      if (signal) signal.addEventListener("abort", onOuterAbort, { once: true });

      let ws = null;
      let stalled = false;
      try {
        let connectTimer = null;
        if (stallTimeoutMs > 0) {
          connectTimer = setTimeout(() => {
            stalled = true;
            reqAc.abort();
          }, Math.max(5000, Number(stallTimeoutMs) || 30000));
        }

        let res;
        try {
          res = await fetchFn(src.url, {
            method: "GET",
            headers,
            redirect: "follow",
            signal: reqAc.signal,
          });
        } finally {
          if (connectTimer) clearTimeout(connectTimer);
        }

        if (signal && signal.aborted) throw makeAbortError();

        if (res && res.status === 416) {
          if (existingOffset > 0 && validator(tmpPath)) {
            if (fs.existsSync(destPath)) {
              try { fs.rmSync(destPath, { force: true }); } catch {}
            }
            fs.renameSync(tmpPath, destPath);
            if (typeof onProgress === "function") {
              onProgress({
                ...extraMeta,
                filename,
                provider: src.provider,
                receivedBytes: existingOffset,
                totalBytes: existingOffset,
                pct: 100,
                speedBps: 0,
                resumedFromBytes: existingOffset,
              });
            }
            return {
              skipped: false,
              destPath,
              provider: src.provider,
              receivedBytes: existingOffset,
              totalBytes: existingOffset,
              resumedFromBytes: existingOffset,
            };
          }
          try { fs.rmSync(tmpPath, { force: true }); } catch {}
          if (attempt < maxAttempts) continue;
          throw new Error("HTTP 416");
        }

        if (!res || (!res.ok && res.status !== 206)) {
          const status = res ? res.status : "NO_RESPONSE";
          throw new Error(`HTTP ${status}`);
        }

        const contentType =
          res.headers && typeof res.headers.get === "function"
            ? String(res.headers.get("content-type") || "").toLowerCase()
            : "";
        if (/text\/html|application\/json/i.test(contentType)) {
          throw new Error(`镜像返回非二进制响应（${contentType}）`);
        }

        const appendMode = res.status === 206 && existingOffset > 0;
        const resumedFromBytes = appendMode ? existingOffset : 0;
        let received = appendMode ? existingOffset : 0;
        const contentLenHeader =
          res.headers && typeof res.headers.get === "function" ? Number(res.headers.get("content-length") || 0) : 0;
        const rangeTotal =
          res.headers && typeof res.headers.get === "function"
            ? parseContentRangeTotal(res.headers.get("content-range"))
            : 0;
        const totalBytes =
          rangeTotal ||
          (appendMode && contentLenHeader > 0 ? existingOffset + contentLenHeader : contentLenHeader) ||
          Number(expectedBytes) ||
          0;

        ws = fs.createWriteStream(tmpPath, { flags: appendMode ? "a" : "w" });
        let lastEmitAt = 0;
        let winStartAt = Date.now();
        let winStartBytes = received;
        let currentSpeed = 0;

        const updateSpeedAndEmit = (force) => {
          const now = Date.now();
          const dt = now - winStartAt;
          if (dt >= 800) {
            currentSpeed = ((received - winStartBytes) / dt) * 1000;
            winStartAt = now;
            winStartBytes = received;
          }
          if (!force && now - lastEmitAt < 200) return;
          lastEmitAt = now;
          emitTick(src.provider, received, totalBytes, currentSpeed, resumedFromBytes);
        };

        updateSpeedAndEmit(true);

        if (res.body && typeof res.body.getReader === "function") {
          const reader = res.body.getReader();
          while (true) {
            if (signal && signal.aborted) {
              try { await reader.cancel(); } catch {}
              throw makeAbortError();
            }
            let chunkRes;
            if (stallTimeoutMs > 0) {
              let chunkTimer = null;
              try {
                chunkRes = await Promise.race([
                  reader.read(),
                  new Promise((_, rej) => {
                    chunkTimer = setTimeout(() => {
                      stalled = true;
                      try { reqAc.abort(); } catch {}
                      rej(new Error("stream_stall_timeout"));
                    }, Math.max(3000, Number(stallTimeoutMs) || 30000));
                  }),
                ]);
              } finally {
                if (chunkTimer) clearTimeout(chunkTimer);
              }
            } else {
              chunkRes = await reader.read();
            }

            if (signal && signal.aborted) {
              try { await reader.cancel(); } catch {}
              throw makeAbortError();
            }
            const { done, value } = chunkRes || {};
            if (done) break;
            if (value && value.byteLength) {
              received += value.byteLength;
              const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
              if (!ws.write(buf)) {
                await new Promise((resolve, reject) => {
                  ws.once("drain", resolve);
                  ws.once("error", reject);
                });
              }
              updateSpeedAndEmit(false);
            }
          }
        } else {
          const arrBuf = await res.arrayBuffer();
          const buf = Buffer.from(arrBuf);
          received += buf.byteLength;
          ws.write(buf);
        }

        await new Promise((resolve, reject) => {
          ws.on("error", reject);
          ws.end(resolve);
        });
        ws = null;

        // Premature EOF guard: keep .part for next retry/mirror resume!
        if (totalBytes > 0 && received < totalBytes) {
          throw new Error(`incomplete_stream (${received}/${totalBytes})`);
        }

        if (!validator(tmpPath)) {
          try { fs.rmSync(tmpPath, { force: true }); } catch {}
          throw new Error("下载文件完整性校验未通过");
        }

        if (fs.existsSync(destPath)) {
          try { fs.rmSync(destPath, { force: true }); } catch {}
        }
        fs.renameSync(tmpPath, destPath);

        if (typeof onProgress === "function") {
          onProgress({
            ...extraMeta,
            filename,
            provider: src.provider,
            receivedBytes: received,
            totalBytes: totalBytes || received,
            pct: 100,
            speedBps: currentSpeed,
            resumedFromBytes,
          });
        }
        if (typeof onLog === "function") {
          onLog(`[dl] 就绪 ${filename}（来源 ${src.provider}）`);
        }
        return {
          skipped: false,
          destPath,
          provider: src.provider,
          receivedBytes: received,
          totalBytes: totalBytes || received,
          resumedFromBytes,
        };
      } catch (err) {
        if (ws) {
          await new Promise((r) => {
            try { ws.end(r); } catch { r(); }
          }).catch(() => {});
          try { ws.destroy(); } catch {}
          ws = null;
        }
        if ((signal && signal.aborted) || isAbortError(err)) {
          if (!stalled || (signal && signal.aborted)) throw makeAbortError();
        }
        const msg = stalled ? `连接超时无响应 (${stallTimeoutMs}ms)` : String((err && err.message) || err);
        errors.push(`${src.provider}: ${msg}`);
        if (typeof onLog === "function") {
          onLog(`[dl] ${src.provider} 中断（${msg}），已保留断点缓存`);
        }
        // Only retry same source if partial bytes increased or transient/stall
        if (attempt >= maxAttempts) break;
      } finally {
        if (signal) signal.removeEventListener("abort", onOuterAbort);
      }
    }
  }

  throw new Error(
    `文件 ${filename} 下载失败（${errors.join("；")}）。断点进度已保留，可重试继续。`,
  );
}

/**
 * 带 Range 断点续传、失速自愈、多源回退及进程级并发去重的文件下载入口
 */
async function downloadResumableFile(opts = {}) {
  const {
    sources,
    destPath,
    partPath,
    minBytes = 1024,
    validateFile,
    signal,
    onProgress,
    onLog,
    meta,
  } = opts || {};
  if (signal && signal.aborted) {
    throw makeAbortError();
  }
  const tmpPath = partPath || (destPath ? destPath + ".part" : "");
  const validator = typeof validateFile === "function" ? (fp) => validateFile(fp, minBytes) : (fp) => defaultValidateFile(fp, minBytes);
  const filename = path.basename(String(destPath || tmpPath || "asset"));
  if (destPath && validator(destPath)) {
    const sz = safeStatSize(destPath);
    return {
      skipped: true,
      destPath,
      provider: "local",
      receivedBytes: sz,
      totalBytes: sz,
      resumedFromBytes: 0,
    };
  }
  if (!Array.isArray(sources) || !sources.length) {
    throw new Error(`文件 ${filename} 没有可用的下载源`);
  }
  const dedupeKey = destPath || tmpPath || filename;
  return runDeduplicatedTask(inFlightFiles, dedupeKey, {
    signal,
    onProgress,
    onLog,
    meta,
    reuseLog: `[dl] ${filename} 正在下载中，已自动合并去重并同步进度`,
    start: ({ signal: innerSignal, emitProgress, emitLog }) =>
      downloadResumableFileCore({
        ...opts,
        signal: innerSignal,
        onProgress: emitProgress,
        onLog: emitLog,
        meta: null,
      }),
  });
}

/* ───────────────────────── 已知 ComfyUI 自定义节点包注册表 ───────────────────────── */

const KNOWN_CUSTOM_NODE_PACKS = Object.freeze([
  Object.freeze({
    name: "ComfyUI-Easy-Use",
    repo: "yolain/ComfyUI-Easy-Use",
    branches: Object.freeze(["main", "master"]),
    matchRe: /^easy\s+/i,
  }),
  Object.freeze({
    name: "comfyui-minimax-h3-audio-T8",
    repo: "T8mars/comfyui-minimax-h3-audio-T8",
    branches: Object.freeze(["main", "master"]),
    matchRe: /SemanticBridge.*T8|LoRACompatibilityLoaderT8/i,
  }),
  Object.freeze({
    name: "ComfyUI-MiniMax-H3-Audio-Guide-Feather",
    repo: "wjc573/ComfyUI-MiniMax-H3-Audio-Guide-Feather",
    branches: Object.freeze(["main", "master"]),
    matchRe: /^MiniMaxH3AudioGuideFeather$/i,
  }),
  Object.freeze({
    name: "ComfyUI-H3-Motion-Context",
    repo: "NikoDemon80/ComfyUI-H3-Motion-Context",
    branches: Object.freeze(["main", "master"]),
    matchRe: /^MiniMaxH3MotionContext/i,
  }),
  Object.freeze({
    name: "ComfyUI-H3-Context-Noise",
    repo: "beijinren/ComfyUI-H3-Context-Noise",
    branches: Object.freeze(["main", "master"]),
    matchRe: /^MiniMaxH3ContextTaperNoise$/i,
  }),
  Object.freeze({
    name: "Comfyui-audioLength",
    repo: "princepainter/Comfyui-audioLength",
    branches: Object.freeze(["main", "master"]),
    matchRe: /^PainterAudioCut$/i,
  }),
  Object.freeze({
    name: "ComfyUI-KJNodes",
    repo: "kijai/ComfyUI-KJNodes",
    branches: Object.freeze(["main", "master"]),
    matchRe: /KJ$|^VRAM_Debug$|^PathchSageAttentionKJ$|^ModelPreviewOverrideKJ$/i,
  }),
  Object.freeze({
    name: "ComfyUI-Frame-Interpolation",
    repo: "Fannovel16/ComfyUI-Frame-Interpolation",
    branches: Object.freeze(["main", "master"]),
    matchRe: /^RIFE\s*VFI$/i,
  }),
  Object.freeze({
    name: "ComfyUI-VideoHelperSuite",
    repo: "Kosinkadink/ComfyUI-VideoHelperSuite",
    branches: Object.freeze(["main", "master"]),
    matchRe: /^VHS_/i,
  }),
]);

const PACKS_BY_LOWER = new Map();
for (const pk of KNOWN_CUSTOM_NODE_PACKS) {
  PACKS_BY_LOWER.set(pk.name.toLowerCase(), pk);
  PACKS_BY_LOWER.set(pk.repo.toLowerCase(), pk);
}

function resolveNodePack(nameOrClassOrHint) {
  const raw = String(nameOrClassOrHint || "").trim();
  if (!raw) return null;
  const low = raw.toLowerCase();
  if (PACKS_BY_LOWER.has(low)) return PACKS_BY_LOWER.get(low);
  const tail = raw.includes("/") ? raw.split("/").pop().toLowerCase() : "";
  if (tail && PACKS_BY_LOWER.has(tail)) return PACKS_BY_LOWER.get(tail);
  for (const pk of KNOWN_CUSTOM_NODE_PACKS) {
    if (pk.matchRe.test(raw)) return pk;
  }
  return null;
}

function isCustomNodeInstalled(comfyDir, packName) {
  if (!comfyDir || !packName) return false;
  const dir = path.join(String(comfyDir), "custom_nodes", packName);
  try {
    if (!fs.statSync(dir).isDirectory()) return false;
    const entries = fs.readdirSync(dir);
    return entries.length > 0;
  } catch {
    return false;
  }
}

function resolveRequiredNodePacksForGraph(graph) {
  const out = [];
  const seen = new Set();
  if (!graph || typeof graph !== "object" || Array.isArray(graph)) return out;
  for (const node of Object.values(graph)) {
    if (!node || typeof node !== "object" || !node.class_type) continue;
    if (node._meta && node._meta.mtnode_optional_t8 === true) continue;
    const pk = resolveNodePack(node.class_type);
    if (pk && !seen.has(pk.name)) {
      seen.add(pk.name);
      out.push(pk);
    }
  }
  return out;
}

function inspectRequiredNodePacks(comfyDir, graphOrList) {
  let packs = [];
  if (Array.isArray(graphOrList)) {
    const seen = new Set();
    for (const item of graphOrList) {
      const pk = resolveNodePack(typeof item === "string" ? item : item && (item.name || item.packHint || item.classType));
      if (pk && !seen.has(pk.name)) {
        seen.add(pk.name);
        packs.push(pk);
      }
    }
  } else {
    packs = resolveRequiredNodePacksForGraph(graphOrList);
  }
  const items = packs.map((pk) => {
    const installed = isCustomNodeInstalled(comfyDir, pk.name);
    const partPath = comfyDir ? path.join(String(comfyDir), "custom_nodes", ".downloads", `${pk.name}.zip.part`) : "";
    const partialBytes = !installed && partPath ? safeStatSize(partPath) : 0;
    return {
      name: pk.name,
      repo: pk.repo,
      installed,
      partialBytes,
    };
  });
  return {
    ready: items.every((it) => it.installed),
    items,
  };
}

function buildGithubArchiveSources(repo, branches) {
  const brList = Array.isArray(branches) && branches.length ? branches : ["main", "master"];
  const mirrors = [
    { provider: "ghfast.top", prefix: "https://ghfast.top/" },
    { provider: "gh-proxy.com", prefix: "https://gh-proxy.com/" },
    { provider: "ghproxy.net", prefix: "https://ghproxy.net/" },
    { provider: "github.com", prefix: "" },
  ];
  const out = [];
  for (const m of mirrors) {
    for (const br of brList) {
      out.push({
        provider: m.provider,
        url: `${m.prefix}https://github.com/${repo}/archive/refs/heads/${br}.zip`,
      });
    }
  }
  return out;
}

function extractZipWithPowershell(zipPath, extractDir) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(extractDir, { recursive: true });
    const psCmd = `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${extractDir.replace(/'/g, "''")}' -Force`;
    execFile(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", psCmd],
      { windowsHide: true, timeout: 120000 },
      (err, _stdout, stderr) => {
        if (err) {
          return reject(new Error(`解压节点包失败：${String(stderr || err.message || err).slice(0, 300)}`));
        }
        resolve();
      },
    );
  });
}

async function installSingleCustomNodePack(pack, comfyDir, opts = {}) {
  const customDir = path.join(String(comfyDir), "custom_nodes");
  const destDir = path.join(customDir, pack.name);
  if (isCustomNodeInstalled(comfyDir, pack.name)) {
    return { skipped: true, name: pack.name, destDir, provider: "local" };
  }
  if (opts.signal && opts.signal.aborted) throw makeAbortError();

  return runDeduplicatedTask(inFlightNodePacks, destDir, {
    signal: opts.signal,
    onProgress: opts.onProgress,
    onLog: opts.onLog,
    meta: {
      kind: "node",
      index: opts.index || 1,
      total: opts.total || 1,
      filename: pack.name,
    },
    reuseLog: `[dl] 自定义节点 ${pack.name} 正在拉取安装，已自动合并去重`,
    start: async ({ signal: innerSignal, emitProgress, emitLog }) => {
      if (isCustomNodeInstalled(comfyDir, pack.name)) {
        return { skipped: true, name: pack.name, destDir, provider: "local" };
      }
      const dlRoot = path.join(customDir, ".downloads");
      const zipPath = path.join(dlRoot, `${pack.name}.zip`);
      const partPath = zipPath + ".part";
      const extDir = path.join(dlRoot, `_ext_${pack.name}`);

      fs.mkdirSync(dlRoot, { recursive: true });
      const sources = buildGithubArchiveSources(pack.repo, pack.branches);

      const dl = await downloadResumableFile({
        sources,
        destPath: zipPath,
        partPath,
        minBytes: 256,
        validateFile: (fp) => isValidZipFile(fp, 256),
        signal: innerSignal,
        fetchImpl: opts.fetchImpl,
        stallTimeoutMs: opts.stallTimeoutMs || 30000,
        onLog: emitLog,
        onProgress: emitProgress,
        meta: {
          kind: "node",
          index: 1,
          total: 1,
          filename: pack.name,
        },
      });

      if (innerSignal && innerSignal.aborted) throw makeAbortError();

      try { fs.rmSync(extDir, { recursive: true, force: true }); } catch {}
      const extractor = typeof opts.extractImpl === "function" ? opts.extractImpl : extractZipWithPowershell;
      await extractor(zipPath, extDir);

      const extractedEntries = fs.readdirSync(extDir, { withFileTypes: true }).filter((d) => d.isDirectory());
      const sourceDir = extractedEntries.length === 1 ? path.join(extDir, extractedEntries[0].name) : extDir;
      if (fs.existsSync(destDir)) {
        try { fs.rmSync(destDir, { recursive: true, force: true }); } catch {}
      }
      fs.mkdirSync(customDir, { recursive: true });
      try {
        fs.renameSync(sourceDir, destDir);
      } catch {
        fs.cpSync(sourceDir, destDir, { recursive: true });
      }
      try { fs.rmSync(extDir, { recursive: true, force: true }); } catch {}
      try { fs.rmSync(zipPath, { force: true }); } catch {}

      if (typeof emitLog === "function") {
        emitLog(`[dl] 自定义节点已安装就绪：${pack.name} → ${destDir}`);
      }
      return { skipped: false, name: pack.name, destDir, provider: dl.provider };
    },
  });
}

async function ensureCustomNodesDownloaded({ comfyDir, packs, signal, fetchImpl, extractImpl, onProgress, onLog } = {}) {
  const dir = String(comfyDir || "").trim();
  if (!dir) {
    return {
      ok: false,
      error: "comfy_dir_missing",
      message: "ComfyUI 安装目录未定位",
    };
  }
  const checked = inspectRequiredNodePacks(dir, packs);
  const missing = checked.items.filter((it) => !it.installed);
  const skipped = checked.items.filter((it) => it.installed).map((it) => it.name);
  const installed = [];

  for (let idx = 0; idx < missing.length; idx++) {
    if (signal && signal.aborted) {
      return { ok: false, error: "cancelled", message: "已暂停节点下载", installed, skipped, items: inspectRequiredNodePacks(dir, packs).items };
    }
    const pk = resolveNodePack(missing[idx].name);
    if (!pk) continue;
    try {
      const r = await installSingleCustomNodePack(pk, dir, {
        signal,
        fetchImpl,
        extractImpl,
        onProgress,
        onLog,
        index: idx + 1,
        total: missing.length,
      });
      if (r && r.skipped) skipped.push(pk.name);
      else if (r) installed.push({ name: pk.name, provider: r.provider, destDir: r.destDir });
    } catch (err) {
      const aborted = (signal && signal.aborted) || isAbortError(err);
      return {
        ok: false,
        error: aborted ? "cancelled" : "node_download_failed",
        message: aborted ? "已暂停节点拉取，断点进度已保留" : String((err && err.message) || err),
        installed,
        skipped,
        items: inspectRequiredNodePacks(dir, packs).items,
      };
    }
  }

  const finalCheck = inspectRequiredNodePacks(dir, packs);
  return {
    ok: finalCheck.ready,
    installed,
    skipped,
    items: finalCheck.items,
  };
}

/* ───────────────────────── 常驻后台下载任务管理器 ───────────────────────── */

function createDownloadTaskManager({ onEvent } = {}) {
  const tasks = new Map();
  const recentCleanupTimers = new Map();

  const snapshotOf = (entry) => ({
    taskKey: entry.taskKey,
    pluginId: entry.pluginId,
    workflowId: entry.workflowId,
    kind: entry.kind,
    label: entry.label,
    status: entry.status,
    resumable: !!entry.resumable,
    filename: entry.filename || "",
    provider: entry.provider || "",
    receivedBytes: Number(entry.receivedBytes) || 0,
    totalBytes: Number(entry.totalBytes) || 0,
    pct: Number(entry.pct) || 0,
    speedBps: Number(entry.speedBps) || 0,
    resumedFromBytes: Number(entry.resumedFromBytes) || 0,
    index: Number(entry.index) || 1,
    total: Number(entry.total) || 1,
    message: entry.message || "",
    startedAt: entry.startedAt,
    updatedAt: entry.updatedAt,
  });

  const emit = (entry) => {
    if (typeof onEvent !== "function") return;
    try {
      onEvent(snapshotOf(entry));
    } catch {}
  };

  const scheduleCleanup = (taskKey, ttlMs = 30000) => {
    const prev = recentCleanupTimers.get(taskKey);
    if (prev) clearTimeout(prev);
    const t = setTimeout(() => {
      const cur = tasks.get(taskKey);
      if (cur && cur.status !== "running") tasks.delete(taskKey);
      recentCleanupTimers.delete(taskKey);
    }, ttlMs);
    if (t.unref) t.unref();
    recentCleanupTimers.set(taskKey, t);
  };

  function runTask({ taskKey, pluginId = "", workflowId = "", kind = "model", label = "", total = 1, signal: extSignal, executor }) {
    const key = String(taskKey || `${pluginId}::${workflowId || label || "asset"}`);
    const existing = tasks.get(key);
    if (existing && existing.status === "running" && existing.promise) {
      return existing.promise;
    }
    const prevTimer = recentCleanupTimers.get(key);
    if (prevTimer) {
      clearTimeout(prevTimer);
      recentCleanupTimers.delete(key);
    }

    const ac = new AbortController();
    let onExtAbort = null;
    if (extSignal) {
      if (extSignal.aborted) ac.abort();
      else {
        onExtAbort = () => ac.abort();
        extSignal.addEventListener("abort", onExtAbort, { once: true });
      }
    }

    const now = Date.now();
    const entry = {
      taskKey: key,
      pluginId: String(pluginId || ""),
      workflowId: String(workflowId || ""),
      kind: String(kind || "model"),
      label: String(label || ""),
      status: "running",
      resumable: true,
      filename: "",
      provider: "",
      receivedBytes: 0,
      totalBytes: 0,
      pct: 0,
      speedBps: 0,
      resumedFromBytes: 0,
      index: 1,
      total: Number(total) || 1,
      message: "准备拉取…",
      startedAt: now,
      updatedAt: now,
      ac,
      promise: null,
    };
    tasks.set(key, entry);
    emit(entry);

    const reportProgress = (patch) => {
      const p = patch && typeof patch === "object" ? patch : {};
      if (entry.status !== "running") return;
      if (p.filename != null) entry.filename = String(p.filename);
      if (p.provider != null) entry.provider = String(p.provider);
      if (p.kind != null) entry.kind = String(p.kind);
      if (p.receivedBytes != null) entry.receivedBytes = Number(p.receivedBytes) || 0;
      if (p.totalBytes != null) entry.totalBytes = Number(p.totalBytes) || 0;
      if (p.pct != null) entry.pct = Math.max(0, Math.min(99, Number(p.pct) || 0));
      if (p.speedBps != null) entry.speedBps = Number(p.speedBps) || 0;
      if (p.resumedFromBytes != null) entry.resumedFromBytes = Number(p.resumedFromBytes) || 0;
      if (p.index != null) entry.index = Number(p.index) || 1;
      if (p.total != null) entry.total = Number(p.total) || 1;
      if (p.message != null) entry.message = String(p.message);
      entry.updatedAt = Date.now();
      emit(entry);
    };

    const p = Promise.resolve()
      .then(() => executor({ signal: ac.signal, reportProgress, taskKey: key }))
      .then((res) => {
        if (extSignal && onExtAbort) extSignal.removeEventListener("abort", onExtAbort);
        const aborted = ac.signal.aborted || (res && res.error === "cancelled");
        if (aborted) {
          entry.status = "paused";
          entry.resumable = true;
          entry.speedBps = 0;
          entry.message = "已暂停，已保留断点续传进度";
          entry.updatedAt = Date.now();
          emit(entry);
          scheduleCleanup(key, 600000);
          return res || { ok: false, error: "cancelled", paused: true, resumable: true, taskKey: key };
        }
        if (res && res.ok === false) {
          entry.status = "error";
          entry.resumable = true;
          entry.speedBps = 0;
          entry.message = String(res.message || res.error || "下载失败（已保留断点）");
          entry.updatedAt = Date.now();
          emit(entry);
          scheduleCleanup(key, 600000);
          return res;
        }
        entry.status = "done";
        entry.pct = 100;
        entry.speedBps = 0;
        entry.message = "已全部就绪";
        entry.updatedAt = Date.now();
        emit(entry);
        scheduleCleanup(key, 15000);
        return res;
      })
      .catch((err) => {
        if (extSignal && onExtAbort) extSignal.removeEventListener("abort", onExtAbort);
        if (ac.signal.aborted || isAbortError(err)) {
          entry.status = "paused";
          entry.resumable = true;
          entry.speedBps = 0;
          entry.message = "已暂停，已保留断点续传进度";
          entry.updatedAt = Date.now();
          emit(entry);
          scheduleCleanup(key, 600000);
          return { ok: false, error: "cancelled", paused: true, resumable: true, taskKey: key, message: entry.message };
        }
        entry.status = "error";
        entry.resumable = true;
        entry.speedBps = 0;
        entry.message = String((err && err.message) || err);
        entry.updatedAt = Date.now();
        emit(entry);
        scheduleCleanup(key, 600000);
        return { ok: false, error: "download_failed", resumable: true, taskKey: key, message: entry.message };
      });

    entry.promise = p;
    return p;
  }

  function cancelTask(taskKey) {
    const key = String(taskKey || "");
    const entry = tasks.get(key);
    if (!entry) return { ok: false, error: "task_not_found" };
    if (entry.status !== "running") return { ok: true, taskKey: key, status: entry.status };
    entry.status = "paused";
    entry.resumable = true;
    entry.speedBps = 0;
    entry.message = "正在暂停并保存断点…";
    entry.updatedAt = Date.now();
    try { entry.ac.abort(); } catch {}
    emit(entry);
    return { ok: true, taskKey: key, paused: true, resumable: true };
  }

  function listTasks(filterPluginId) {
    const pid = String(filterPluginId || "").trim();
    const out = [];
    for (const entry of tasks.values()) {
      if (pid && entry.pluginId !== pid) continue;
      out.push(snapshotOf(entry));
    }
    return out;
  }

  return {
    runTask,
    cancelTask,
    listTasks,
  };
}

module.exports = {
  KNOWN_CUSTOM_NODE_PACKS,
  makeAbortError,
  isAbortError,
  isValidZipFile,
  safeStatSize,
  downloadResumableFile,
  resolveNodePack,
  isCustomNodeInstalled,
  resolveRequiredNodePacksForGraph,
  inspectRequiredNodePacks,
  buildGithubArchiveSources,
  installSingleCustomNodePack,
  ensureCustomNodesDownloaded,
  createDownloadTaskManager,
};
