"use strict";
/**
 * MTNode 共享 ComfyUI 运行时与编辑器控制器（纯 Node，不 require electron）。
 *
 * 职责：
 *   1. ComfyUI HTTP/WS 客户端原语：/object_info、/upload/image、/prompt、/history、/view、/interrupt
 *   2. 权重目录体检：扫描 <ComfyUI>/models/** 返回按目录分组的已装权重清单
 *   3. 通用自定义工作流执行器 runCustomWorkflow：上传媒体（含 image_list）→ applyMapping →
 *      可选强制覆写输出前缀 → 提交 /prompt → 进度轮询 → 下载全部指定输出产物
 *   4. 内嵌 ComfyUI 编辑器控制器 createComfyEditorController：打开入编、从 ComfyUI API/磁盘读取并同步回工作流库
 */
const fs = require("fs");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const comfyWf = require("./comfy-workflows.js");

const WEIGHT_EXT_RE = /\.(safetensors|ckpt|pt|pth|bin|gguf|sft|onnx)$/i;
const MODEL_SUBDIRS = [
  "diffusion_models",
  "unet",
  "checkpoints",
  "text_encoders",
  "clip",
  "vae",
  "vae_approx",
  "loras",
  "controlnet",
  "embeddings",
  "model_patches",
  "audio_encoders",
  "clip_vision",
  "upscale_models",
  "latent_upscale_models",
];

const DEPS_WEIGHT_FIELDS = new Set([
  "ckpt_name",
  "unet_name",
  "clip_name",
  "clip_name1",
  "clip_name2",
  "clip_name3",
  "clip_name4",
  "vae_name",
  "lora_name",
  "control_net_name",
  "model_name",
  "model",
  "upscale_model",
  "tiny_vae",
  "diffusion_model",
]);

const DEPS_NON_WEIGHT_FIELDS = new Set([
  "prompt",
  "negative_prompt",
  "text",
  "text_g",
  "text_l",
  "string",
  "caption",
  "expression",
  "filename_prefix",
  "sigmas",
  "image",
  "audio",
  "video",
  "file",
]);

const KNOWN_PACK_HINTS = [
  [/^VHS_/i, "Kosinkadink/ComfyUI-VideoHelperSuite"],
  [/KJ$/i, "kijai/ComfyUI-KJNodes"],
  [/^RIFE\s*VFI$/i, "Fannovel16/ComfyUI-Frame-Interpolation"],
  [/^easy\s+/i, "yolain/ComfyUI-Easy-Use"],
  [/^MiniMaxH3AudioGuideFeather$/i, "wjc573/ComfyUI-MiniMax-H3-Audio-Guide-Feather"],
  [/^MiniMaxH3MotionContext/i, "NikoDemon80/ComfyUI-H3-Motion-Context"],
  [/^MiniMaxH3ContextTaperNoise$/i, "beijinren/ComfyUI-H3-Context-Noise"],
  [/^PainterAudioCut$/i, "princepainter/Comfyui-audioLength"],
  [/SemanticBridge.*T8|LoRACompatibilityLoaderT8/i, "T8mars/comfyui-minimax-h3-audio-T8"],
  [/^Impact/i, "ltdrdata/ComfyUI-Impact-Pack"],
  [/^ReActor/i, "Gourieff/comfyui-reactor-node"],
];

const OFFLINE_SCAN_SKIP = new Set([
  "__pycache__",
  ".git",
  "node_modules",
  "tests",
  "tests-unit",
  "web",
  "js",
  "docs",
  "examples",
  "models",
  "output",
  "input",
  "venv",
  ".venv",
]);

const _offlineNodeScanCache = new Map();

function comfyBaseUrl(port) {
  return `http://127.0.0.1:${Number(port) || 8188}`;
}

async function fetchJson(url, opts) {
  const o = opts || {};
  const ac = new AbortController();
  const ms = Number(o.timeoutMs) || 8000;
  const timer = setTimeout(() => ac.abort(), ms);
  if (o.signal) {
    if (o.signal.aborted) ac.abort();
    else o.signal.addEventListener("abort", () => ac.abort(), { once: true });
  }
  try {
    const res = await fetch(url, {
      method: o.method || "GET",
      headers: o.headers || {},
      body: o.body,
      signal: ac.signal,
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {}
    return { ok: res.ok, status: res.status, text, json };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchObjectInfo(port, timeoutMs = 8000) {
  try {
    const r = await fetchJson(comfyBaseUrl(port) + "/object_info", { timeoutMs });
    if (r.ok && r.json && typeof r.json === "object") return r.json;
  } catch {}
  return null;
}

async function interruptComfy(port) {
  try {
    await fetchJson(comfyBaseUrl(port) + "/interrupt", { method: "POST", timeoutMs: 4000 });
    return true;
  } catch {
    return false;
  }
}

function guessMime(fp) {
  const ext = path.extname(String(fp || "")).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".mp4") return "video/mp4";
  if (ext === ".webm") return "video/webm";
  if (ext === ".mov") return "video/quicktime";
  if (ext === ".wav") return "audio/wav";
  if (ext === ".mp3") return "audio/mpeg";
  if (ext === ".flac") return "audio/flac";
  return "application/octet-stream";
}

function uploadFileToComfy(port, filePath, mediaType) {
  return new Promise((resolve, reject) => {
    const abs = path.resolve(String(filePath || ""));
    if (!fs.existsSync(abs)) return reject(new Error("待上传文件不存在：" + abs));
    const buf = fs.readFileSync(abs);
    const ext = path.extname(abs) || (mediaType === "audio" ? ".wav" : mediaType === "video" ? ".mp4" : ".png");
    const uploadName = "mtnode_" + crypto.createHash("sha1").update(abs + ":" + buf.length).digest("hex").slice(0, 10) + ext;
    const boundary = "----mtnodeComfyBoundary" + crypto.randomBytes(8).toString("hex");
    const fieldName = "image";
    const head = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="overwrite"\r\n\r\ntrue\r\n` +
        `--${boundary}\r\nContent-Disposition: form-data; name="type"\r\n\r\ninput\r\n` +
        `--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"; filename="${uploadName}"\r\nContent-Type: ${guessMime(abs)}\r\n\r\n`,
      "utf8",
    );
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
    const body = Buffer.concat([head, buf, tail]);
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: Number(port) || 8188,
        path: "/upload/image",
        method: "POST",
        headers: {
          "Content-Type": `multipart/form-data; boundary=${boundary}`,
          "Content-Length": body.length,
        },
        timeout: 60000,
      },
      (res) => {
        let raw = "";
        res.on("data", (c) => (raw += c));
        res.on("end", () => {
          try {
            const j = JSON.parse(raw || "{}");
            if (res.statusCode >= 200 && res.statusCode < 300 && j.name) {
              const name = j.subfolder ? `${j.subfolder}/${j.name}` : j.name;
              resolve(name);
            } else {
              reject(new Error(`上传失败 (${res.statusCode}): ${raw.slice(0, 300)}`));
            }
          } catch (e) {
            reject(e);
          }
        });
      },
    );
    req.on("error", reject);
    req.on("timeout", () => {
      try { req.destroy(); } catch {}
      reject(new Error("上传素材超时"));
    });
    req.write(body);
    req.end();
  });
}

async function submitPrompt(port, promptGraph, clientId) {
  const payload = { prompt: promptGraph };
  if (clientId) payload.client_id = clientId;
  const r = await fetchJson(comfyBaseUrl(port) + "/prompt", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    timeoutMs: 15000,
  });
  if (!r.ok || !r.json || !r.json.prompt_id) {
    const msg = (r.json && (r.json.error && (r.json.error.message || JSON.stringify(r.json.error)))) || r.text || `HTTP ${r.status}`;
    throw new Error("提交 ComfyUI /prompt 失败：" + String(msg).slice(0, 500));
  }
  return { promptId: String(r.json.prompt_id), nodeErrors: r.json.node_errors || {} };
}

async function downloadComfyOutputFile(port, fileSpec, destPath) {
  const q = new URLSearchParams({
    filename: String(fileSpec.filename || ""),
    subfolder: String(fileSpec.subfolder || ""),
    type: String(fileSpec.type || "output"),
  });
  const res = await fetch(`${comfyBaseUrl(port)}/view?${q.toString()}`);
  if (!res.ok) throw new Error(`下载 ComfyUI 产物失败 (${res.status})`);
  const arrBuf = await res.arrayBuffer();
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.writeFileSync(destPath, Buffer.from(arrBuf));
  return destPath;
}

function extractFilesFromHistoryNode(nodeOut) {
  if (!nodeOut || typeof nodeOut !== "object") return [];
  const items = [];
  for (const field of ["videos", "gifs", "images", "audio", "files"]) {
    const arr = nodeOut[field];
    if (!Array.isArray(arr)) continue;
    const kind = field === "videos" || field === "gifs" ? "video" : field === "audio" ? "audio" : "image";
    for (const it of arr) {
      if (it && it.filename) items.push({ ...it, _kind: kind });
    }
  }
  return items;
}

const OUTPUT_STAMP_CLASS_RE = /(SaveVideo|SaveImage|VHS_VideoCombine|SaveAudio|SaveAnimatedWEBP|SaveAnimatedPNG)/i;
const CORE_COMPUTE_EXCLUDE_RE = /(Loader|Preview|Note|Reroute|Primitive)/i;
const CORE_COMPUTE_NODE_RE = /(Sampler|MiniMaxH3|WanVideo|Flux|Qwen|InfiniteTalk|Upscale|RIFE|VFI|VAEDecode|CreateVideo|SaveVideo|SaveImage|VHS_VideoCombine|SaveAudio)/i;
const PRIMARY_GEN_NODE_RE = /(SamplerCustom|KSampler(?!Select)|MiniMaxH3(ImageToVideo|ReferenceToVideo)|WanVideoSampler|InfiniteTalkSampler|RIFE|VFI|ImageUpscaleWithModel)/i;

const portCacheTrackers = new Map();

function makeComfyRunTag() {
  return "r" + Date.now().toString(36) + crypto.randomBytes(2).toString("hex");
}

function isOutputStampNode(cls) {
  const s = String(cls || "");
  return !!(s && (comfyWf.isOutputClass(s) || OUTPUT_STAMP_CLASS_RE.test(s)));
}

function canonicalizeForFingerprint(val, stripRunPrefix) {
  if (Array.isArray(val)) return val.map((x) => canonicalizeForFingerprint(x, false));
  if (val && typeof val === "object") {
    const out = {};
    for (const k of Object.keys(val).sort()) {
      let v = val[k];
      if (stripRunPrefix && k === "filename_prefix" && typeof v === "string") {
        v = v.replace(/_r[0-9a-z]{8,}$/, "");
      }
      out[k] = canonicalizeForFingerprint(v, false);
    }
    return out;
  }
  return val;
}

function graphExecutionFingerprint(graph) {
  const g = comfyWf.isPlainObject(graph) ? graph : {};
  const norm = {};
  for (const nid of Object.keys(g).sort()) {
    const n = g[nid];
    if (!comfyWf.isPlainObject(n)) {
      norm[nid] = n;
      continue;
    }
    const isOut = isOutputStampNode(n.class_type);
    const entry = {};
    for (const k of Object.keys(n).sort()) {
      entry[k] = k === "inputs"
        ? canonicalizeForFingerprint(n.inputs, isOut)
        : canonicalizeForFingerprint(n[k], false);
    }
    norm[nid] = entry;
  }
  return crypto.createHash("sha256").update(JSON.stringify(norm)).digest("hex");
}

function stampOutputNodePrefixes(graph, runTag) {
  const g = comfyWf.cloneGraph(comfyWf.isPlainObject(graph) ? graph : {});
  const tag = String(runTag || makeComfyRunTag()).replace(/[^A-Za-z0-9_\-]/g, "");
  if (!tag) return g;
  for (const nid of Object.keys(g)) {
    const node = g[nid];
    if (!node || !isOutputStampNode(node.class_type)) continue;
    if (!comfyWf.isPlainObject(node.inputs)) continue;
    if (typeof node.inputs.filename_prefix === "string") {
      const stripped = node.inputs.filename_prefix.replace(/_r[0-9a-z]{8,}$/, "");
      node.inputs.filename_prefix = `${stripped}_${tag}`;
    }
  }
  return g;
}

function isFullyCachedExecution(graph, statusMessages, extraCachedIds) {
  const msgs = Array.isArray(statusMessages) ? statusMessages : [];
  let cachedNodes = null;
  for (const m of msgs) {
    if (Array.isArray(m) && m[0] === "execution_cached" && m[1] && Array.isArray(m[1].nodes)) {
      cachedNodes = m[1].nodes;
      break;
    }
  }
  const merged = new Set();
  if (cachedNodes && cachedNodes.length) {
    for (const id of cachedNodes) merged.add(String(id));
  }
  if (extraCachedIds) {
    for (const id of extraCachedIds) merged.add(String(id));
  }
  if (!merged.size) return false;
  const g = comfyWf.isPlainObject(graph) ? graph : {};
  const primaryIds = [];
  const nonOutputComputeIds = [];
  const outputIds = [];
  for (const [nid, node] of Object.entries(g)) {
    if (!node || typeof node.class_type !== "string") continue;
    const cls = node.class_type;
    if (CORE_COMPUTE_EXCLUDE_RE.test(cls)) continue;
    if (PRIMARY_GEN_NODE_RE.test(cls)) primaryIds.push(String(nid));
    if (!CORE_COMPUTE_NODE_RE.test(cls)) continue;
    if (isOutputStampNode(cls)) outputIds.push(String(nid));
    else nonOutputComputeIds.push(String(nid));
  }
  if (primaryIds.length && primaryIds.every((id) => merged.has(id))) return true;
  const targets = nonOutputComputeIds.length ? nonOutputComputeIds : outputIds;
  if (!targets.length) return false;
  return targets.every((id) => merged.has(id));
}

function createGraphCacheTracker(maxEntries = 64) {
  const limit = Math.max(4, Number(maxEntries) || 64);
  const seen = new Set();
  return {
    has(fp) {
      return !!(fp && seen.has(String(fp)));
    },
    mark(fp) {
      const k = String(fp || "");
      if (!k) return;
      if (seen.has(k)) seen.delete(k);
      seen.add(k);
      while (seen.size > limit) {
        const oldest = seen.values().next().value;
        seen.delete(oldest);
      }
    },
    clear() {
      seen.clear();
    },
  };
}

function trackerForPort(port) {
  const key = String(Number(port) || 8188);
  let tr = portCacheTrackers.get(key);
  if (!tr) {
    tr = createGraphCacheTracker(64);
    portCacheTrackers.set(key, tr);
  }
  return tr;
}

function clearPortCacheTracker(port) {
  const key = String(Number(port) || 8188);
  const tr = portCacheTrackers.get(key);
  if (tr) tr.clear();
}

async function clearComfyExecutionCache(port, opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const timeoutMs = Number(o.timeoutMs) || 20000;
  const unloadModels = o.unloadModels === true;
  const waitMs = o.waitMs != null ? Math.max(0, Number(o.waitMs) || 0) : 700;
  try {
    await fetchJson(comfyBaseUrl(port) + "/free", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ unload_models: unloadModels, free_memory: true }),
      timeoutMs,
    });
    clearPortCacheTracker(port);
    if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
    return true;
  } catch {
    return false;
  }
}

async function freeComfyExecutionCache(port, timeoutMs = 20000) {
  return clearComfyExecutionCache(port, { timeoutMs, unloadModels: true, waitMs: 0 });
}

async function waitPromptOutputs(port, promptId, outputSpecs, outDir, onProgress, signal, opts) {
  const specs = Array.isArray(outputSpecs) ? outputSpecs : [];
  const options = opts && typeof opts === "object" ? opts : {};
  const started = Date.now();
  const maxWaitMs = 45 * 60 * 1000;
  let lastPct = 12;

  while (Date.now() - started < maxWaitMs) {
    if (signal && signal.aborted) {
      await interruptComfy(port);
      throw new Error("cancelled");
    }
    try {
      const h = await fetchJson(`${comfyBaseUrl(port)}/history/${encodeURIComponent(promptId)}`, { timeoutMs: 8000 });
      const rec = h.ok && h.json && h.json[promptId];
      if (rec) {
        const status = rec.status || {};
        if (status.status_str === "error") {
          const msgs = Array.isArray(status.messages) ? JSON.stringify(status.messages) : "执行报错";
          throw new Error("ComfyUI 执行失败：" + msgs.slice(0, 500));
        }
        const outputs = rec.outputs || {};
        if (status.completed === true || Object.keys(outputs).length > 0) {
          if (
            options.detectCached &&
            isFullyCachedExecution(options.graph, status.messages, options.wsCachedIds)
          ) {
            return { __fullyCached: true };
          }
          const results = [];
          const targets = specs.length
            ? specs
            : Object.keys(outputs).map((nid) => ({ key: "out_" + nid, label: "输出 " + nid, nodeId: nid }));
          for (const spec of targets) {
            const nodeOut = outputs[String(spec.nodeId)];
            const files = extractFilesFromHistoryNode(nodeOut);
            if (!files.length) continue;
            const picked = files[files.length - 1];
            const ext = path.extname(picked.filename) || (spec.kind === "video" || picked._kind === "video" ? ".mp4" : spec.kind === "audio" || picked._kind === "audio" ? ".wav" : ".png");
            const safeKey = String(spec.key || "out_" + spec.nodeId).replace(/[^A-Za-z0-9._\-]/g, "_");
            const dest = path.join(outDir, `${safeKey}_${Date.now()}_${crypto.randomBytes(3).toString("hex")}${ext}`);
            await downloadComfyOutputFile(port, picked, dest);
            results.push({
              key: spec.key || "out_" + spec.nodeId,
              label: spec.label || spec.key || "输出",
              kind: spec.kind || picked._kind || "image",
              nodeId: String(spec.nodeId),
              path: dest,
              filename: picked.filename,
            });
          }
          if (results.length || status.completed === true) {
            return results;
          }
        }
      }
      if (typeof onProgress === "function") {
        lastPct = Math.min(92, lastPct + 3);
        onProgress({ stage: "sampling", pct: lastPct, message: "ComfyUI 正在执行工作流…" });
      }
    } catch (e) {
      if (String((e && e.message) || e).includes("ComfyUI 执行失败") || String((e && e.message) || e) === "cancelled") {
        throw e;
      }
    }
    await new Promise((r) => setTimeout(r, 1200));
  }
  throw new Error("等待 ComfyUI 工作流执行超时");
}

/** 扫描 <ComfyUI>/models 下标准权重目录 */
function listInstalledWeights(comfyDir) {
  const root = String(comfyDir || "").trim();
  const modelsDir = root ? path.join(root, "models") : "";
  const categories = {};
  const flat = [];
  if (!modelsDir || !fs.existsSync(modelsDir)) {
    return { ok: false, modelsDir, categories, flat, totalCount: 0, totalBytes: 0 };
  }
  let totalBytes = 0;
  for (const sub of MODEL_SUBDIRS) {
    const dir = path.join(modelsDir, sub);
    if (!fs.existsSync(dir)) continue;
    const files = [];
    const walk = (cur, relPrefix) => {
      let ents = [];
      try {
        ents = fs.readdirSync(cur, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of ents) {
        const full = path.join(cur, ent.name);
        const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
        if (ent.isDirectory()) walk(full, rel);
        else if (ent.isFile() && WEIGHT_EXT_RE.test(ent.name)) {
          let size = 0;
          try { size = fs.statSync(full).size; } catch {}
          totalBytes += size;
          files.push({ name: rel, size });
          flat.push(rel);
        }
      }
    };
    walk(dir, "");
    if (files.length) categories[sub] = files;
  }
  return {
    ok: true,
    modelsDir,
    categories,
    flat: Array.from(new Set(flat)).sort(),
    totalCount: flat.length,
    totalBytes,
  };
}

/** 共享自定义工作流执行器 */
async function runCustomWorkflow(opts) {
  const o = opts || {};
  const port = Number(o.port) || 8188;
  const outDir = path.resolve(String(o.outDir || ""));
  if (!outDir) return { ok: false, error: "missing_out_dir", message: "缺少输出目录" };
  fs.mkdirSync(outDir, { recursive: true });

  let graph = o.rawGraph && comfyWf.isPlainObject(o.rawGraph) ? comfyWf.cloneGraph(o.rawGraph) : null;
  if (!graph && o.library && o.workflowId) {
    const rec = o.library.get(o.workflowId);
    if (!rec || !rec.graph) {
      return { ok: false, error: "workflow_not_found", message: "工作流不存在：" + String(o.workflowId) };
    }
    graph = comfyWf.cloneGraph(rec.graph);
  }
  if (!graph) return { ok: false, error: "missing_graph", message: "缺少可执行的工作流图" };

  const scan = comfyWf.scanGraph(graph);
  const wfParams = Array.isArray(o.wfParams) ? o.wfParams : comfyWf.normalizeParams(scan.suggested, graph).params;
  const values = comfyWf.isPlainObject(o.wfParamValues) ? o.wfParamValues : {};

  /* 1. 上传本地媒体文件 */
  const uploads = comfyWf.collectUploads(values, wfParams);
  const uploadedMap = {};
  const listBuckets = {};
  if (typeof o.onProgress === "function" && uploads.length) {
    o.onProgress({ stage: "upload", pct: 8, message: `正在上传 ${uploads.length} 个素材文件…` });
  }
  for (const u of uploads) {
    if (o.signal && o.signal.aborted) return { ok: false, error: "cancelled", message: "已取消" };
    const comfyName = await uploadFileToComfy(port, u.path, u.type);
    if (u.isList) {
      if (!listBuckets[u.key]) listBuckets[u.key] = [];
      listBuckets[u.key][u.index] = comfyName;
    } else {
      uploadedMap[u.key] = comfyName;
    }
  }
  for (const [k, arr] of Object.entries(listBuckets)) {
    uploadedMap[k] = arr.filter(Boolean);
  }

  /* 2. 注入映射与种子 */
  const mapped = comfyWf.applyMapping(graph, values, wfParams, o.seed != null ? Number(o.seed) : null, {
    uploaded: uploadedMap,
    seedFields: scan.seedFields,
    clone: true,
  });
  if (mapped.errors && mapped.errors.length) {
    return {
      ok: false,
      error: "mapping_failed",
      message: "工作流参数注入失败：" + mapped.errors.map((e) => e.error).slice(0, 3).join("；"),
    };
  }

  const finalGraph = mapped.graph;
  /* 沙箱安全前缀覆写（防止写入任意外部子路径） */
  if (o.forceOutputPrefix) {
    const safePrefix = String(o.forceOutputPrefix).replace(/[^A-Za-z0-9_\-\/]/g, "_");
    for (const [nid, node] of Object.entries(finalGraph)) {
      if (node && comfyWf.isOutputClass(node.class_type) && node.inputs && typeof node.inputs === "object") {
        node.inputs.filename_prefix = `${safePrefix}_${nid}`;
      }
    }
  }

  /* 3. 解析输出节点清单 */
  const outputSpecs = comfyWf.pickOutputNodes(scan, o.wfOutputs, o.customOutputNodeId, o.preferredOutputKind);
  if (!outputSpecs.length) {
    return { ok: false, error: "no_output_node", message: "工作流中找不到任何 Save* / Preview* 输出节点" };
  }

  const fp = graphExecutionFingerprint(finalGraph);
  const tracker = trackerForPort(port);
  if (o.forceFresh === true || tracker.has(fp)) {
    await clearComfyExecutionCache(port, { unloadModels: false });
  }

  let promptId = "";
  let results = [];
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (o.signal && o.signal.aborted) return { ok: false, error: "cancelled", message: "已取消" };
      if (typeof o.onProgress === "function") {
        o.onProgress({ stage: "submit", pct: 12, message: "正在提交工作流到 ComfyUI…" });
      }
      const clientId = "mtnode_" + crypto.randomBytes(6).toString("hex");
      const stampedGraph = stampOutputNodePrefixes(finalGraph);
      const sub = await submitPrompt(port, stampedGraph, clientId);
      promptId = sub.promptId;
      const waited = await waitPromptOutputs(port, promptId, outputSpecs, outDir, o.onProgress, o.signal, {
        graph: stampedGraph,
        detectCached: attempt === 0,
      });
      if (waited && !Array.isArray(waited) && waited.__fullyCached) {
        await clearComfyExecutionCache(port, { unloadModels: true, waitMs: 1000 });
        continue;
      }
      results = Array.isArray(waited) ? waited : [];
      break;
    }
  } catch (e) {
    const msg = String((e && e.message) || e || "工作流执行失败");
    const isCancel = (o.signal && o.signal.aborted) || /已取消|abort/i.test(msg);
    if (typeof o.onProgress === "function") {
      try {
        o.onProgress({
          stage: isCancel ? "cancelled" : "failed",
          pct: 0,
          error: !isCancel,
          message: isCancel ? "已取消" : "执行失败：" + msg,
        });
      } catch {}
    }
    return {
      ok: false,
      error: isCancel ? "cancelled" : "comfy_run_failed",
      message: isCancel ? "已取消" : msg,
      promptId,
    };
  }

  if (!results.length) {
    if (typeof o.onProgress === "function") {
      try {
        o.onProgress({ stage: "failed", pct: 0, error: true, message: "工作流已完成但未生成任何输出文件" });
      } catch {}
    }
    return { ok: false, error: "empty_outputs", message: "工作流已完成但未生成任何输出文件" };
  }
  tracker.mark(fp);
  if (typeof o.onProgress === "function") {
    o.onProgress({ stage: "done", pct: 100, message: "生成完成" });
  }
  return {
    ok: true,
    path: results[0].path,
    outputs: results,
    promptId,
  };
}

/** 共享内嵌 ComfyUI 编辑器控制器（支持「编辑后一键保存并同步回画布」） */
function createComfyEditorController(opts) {
  const o = opts || {};
  let viewState = {
    open: false,
    workflowId: "",
    title: "",
    file: "",
    relPath: "",
    url: "",
    loading: false,
    note: "",
    warnings: [],
  };

  function emitView() {
    if (typeof o.broadcast === "function") {
      o.broadcast("comfy:editorViewChanged", { pluginId: o.pluginId, view: { ...viewState } });
    }
  }

  function editorFileName(id) {
    const safe = String(id || "draft").replace(/[^A-Za-z0-9._\-]/g, "_").slice(0, 48);
    return `__mtnode_edit_${safe}.json`;
  }

  async function openInEditor(req) {
    const r = req || {};
    const id = String(r.id || "").trim();
    const lib = typeof o.getLibrary === "function" ? o.getLibrary() : o.library;
    const rec = id && lib ? lib.get(id) : null;
    if (id && !rec) return { ok: false, error: "工作流不存在：" + id };

    viewState = {
      open: true,
      workflowId: rec ? rec.id : "",
      title: rec ? rec.title : "ComfyUI 工作流编辑器",
      file: "",
      relPath: "",
      url: "",
      loading: true,
      note: "正在准备 ComfyUI 编辑环境…",
      warnings: [],
    };
    emitView();

    const startRes = typeof o.ensureRunning === "function" ? await o.ensureRunning() : { ok: true };
    if (!startRes || !startRes.ok) {
      viewState.loading = false;
      viewState.note = "启动 ComfyUI 失败：" + String((startRes && (startRes.message || startRes.error)) || "未知错误");
      emitView();
      return { ok: false, error: viewState.note };
    }

    const comfyDir = typeof o.getComfyDir === "function" ? o.getComfyDir() : "";
    const wfDir = comfyDir ? path.join(comfyDir, "user", "default", "workflows") : "";
    const port = typeof o.getPort === "function" ? Number(o.getPort()) : 8188;
    let relPath = "";
    let file = "";
    let warnings = [];
    let uiText = "";

    if (rec) {
      if (rec.group === "comfy" && rec.format === "ui" && rec.file && fs.existsSync(rec.file)) {
        try {
          uiText = fs.readFileSync(rec.file, "utf8");
          file = rec.file;
          relPath = String(rec.relPath || path.basename(rec.file)).replace(/\\/g, "/");
        } catch {}
      }
      if (!uiText) {
        const uiRes = comfyWf.recordToUiWorkflowText(rec);
        if (!uiRes.ok) {
          viewState.loading = false;
          viewState.note = uiRes.error || "无法导出为 ComfyUI 编辑图";
          emitView();
          return { ok: false, error: viewState.note };
        }
        uiText = uiRes.text || "";
        warnings = uiRes.warnings || [];
        if (wfDir) {
          fs.mkdirSync(wfDir, { recursive: true });
          const fname = editorFileName(rec.id);
          file = path.join(wfDir, fname);
          fs.writeFileSync(file, uiText, "utf8");
          relPath = fname;
        }
      }
    }

    const baseUrl = comfyBaseUrl(port);
    viewState = {
      open: true,
      workflowId: rec ? rec.id : "",
      title: rec ? rec.title : "ComfyUI 工作流编辑器",
      file,
      relPath,
      url: baseUrl,
      loading: false,
      note: rec
        ? `已连接 ComfyUI（${relPath || rec.title}），正在载入工作流；修改后点「保存并同步回画布」。`
        : "已打开 ComfyUI 编辑器。",
      warnings,
    };
    emitView();
    return { ok: true, port, uiText, view: { ...viewState } };
  }

  async function saveSyncFromEditor(req) {
    const r = req || {};
    const id = String(r.id || viewState.workflowId || "").trim();
    const lib = typeof o.getLibrary === "function" ? o.getLibrary() : o.library;
    if (!lib) return { ok: false, error: "workflow_library_unavailable" };

    let rawText = typeof r.rawText === "string" ? r.rawText : "";
    const port = typeof o.getPort === "function" ? Number(o.getPort()) : 8188;
    const rel = String(r.relPath || viewState.relPath || (id ? editorFileName(id) : "")).trim();

    if (!rawText && rel) {
      try {
        const res = await fetchJson(`${comfyBaseUrl(port)}/api/userdata/${encodeURIComponent("workflows/" + rel)}`, {
          timeoutMs: 4000,
        });
        if (res.ok && res.text) rawText = res.text;
      } catch {}
    }
    if (!rawText && viewState.file && fs.existsSync(viewState.file)) {
      rawText = fs.readFileSync(viewState.file, "utf8");
    }
    if (!rawText) {
      return { ok: false, error: "未读取到编辑器中已保存的工作流内容，请先在 ComfyUI 中按 Ctrl+S 保存或直接导入 JSON。" };
    }

    const saved = lib.saveBackWorkflow({
      id,
      rawText,
      asNewTitle: r.asNewTitle,
    });
    if (!saved || !saved.ok) return saved || { ok: false, error: "save_back_failed" };

    viewState.workflowId = saved.record.id;
    viewState.title = saved.record.title;
    viewState.note = saved.createdNew
      ? `已另存为「${saved.record.title}」并同步。`
      : `已更新「${saved.record.title}」并同步回画布。`;
    emitView();

    if (typeof o.onWorkflowSynced === "function") {
      try {
        o.onWorkflowSynced({
          pluginId: o.pluginId,
          workflowId: saved.record.id,
          prevWorkflowId: id,
          title: saved.record.title,
          createdNew: !!saved.createdNew,
        });
      } catch {}
    }
    return {
      ok: true,
      id: saved.record.id,
      title: saved.record.title,
      createdNew: !!saved.createdNew,
      summary: saved.summary,
      warnings: saved.warnings || [],
    };
  }

  function closeEditor() {
    viewState = { ...viewState, open: false, loading: false };
    emitView();
    return { ok: true };
  }

  function getView() {
    return { ...viewState };
  }

  return {
    openInEditor,
    saveSyncFromEditor,
    closeEditor,
    getView,
  };
}

function inferWeightSubdir(classType, field) {
  const ct = String(classType || "");
  const f = String(field || "").toLowerCase();
  if (f === "tiny_vae") return "vae_approx";
  if (f === "unet_name" || f === "diffusion_model" || /^(UNETLoader|UnetLoaderGGUF|DiffusionModelLoader)$/i.test(ct)) {
    return "diffusion_models";
  }
  if (/^clip_name\d*$/.test(f) || /^(CLIPLoader|DualCLIPLoader|TripleCLIPLoader|QuadrupleCLIPLoader)$/i.test(ct)) {
    return "text_encoders";
  }
  if (f === "vae_name" || /^VAELoader$/i.test(ct)) return "vae";
  if (f === "lora_name" || /^LoraLoader/i.test(ct)) return "loras";
  if (f === "ckpt_name" || /^CheckpointLoader/i.test(ct)) return "checkpoints";
  if (f === "control_net_name" || /^ControlNetLoader/i.test(ct)) return "controlnet";
  if (f === "upscale_model" || /^UpscaleModelLoader$/i.test(ct)) return "upscale_models";
  if (f === "model_name" && /upscale|rife|realesrgan/i.test(ct)) return "upscale_models";
  return "checkpoints";
}

function packHintForClass(cls, nodeHints) {
  const h = nodeHints && nodeHints[cls];
  if (h && typeof h === "object") {
    const picked = String(h.auxId || h.cnrId || "").trim();
    if (picked) return picked;
  }
  for (const [re, pack] of KNOWN_PACK_HINTS) {
    if (re.test(cls)) return pack;
  }
  return "";
}

function customNodesDirSignature(customNodesDir) {
  if (!customNodesDir || !fs.existsSync(customNodesDir)) return "none";
  try {
    const ents = fs.readdirSync(customNodesDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    return ents
      .map((e) => {
        if (OFFLINE_SCAN_SKIP.has(e.name) || e.name.startsWith(".")) return "";
        try {
          const st = fs.statSync(path.join(customNodesDir, e.name));
          return `${e.name}:${Math.floor(st.mtimeMs)}`;
        } catch {
          return e.name;
        }
      })
      .filter(Boolean)
      .join("|");
  } catch {
    return "err";
  }
}

function invalidateOfflineNodeScanCache(comfyDir) {
  if (comfyDir) _offlineNodeScanCache.delete(comfyDir);
  else _offlineNodeScanCache.clear();
}

function scanOfflineMissingClasses(comfyDir, uniqueClasses) {
  const classes = Array.from(uniqueClasses);
  if (!classes.length) return [];
  const customDir = path.join(comfyDir, "custom_nodes");
  const sig = `${comfyDir}::${customNodesDirSignature(customDir)}`;
  let entry = _offlineNodeScanCache.get(comfyDir);
  if (!entry || entry.sig !== sig) {
    entry = { sig, found: new Set(), missing: new Set() };
    _offlineNodeScanCache.set(comfyDir, entry);
  }
  const remaining = new Set();
  for (const cls of classes) {
    if (entry.found.has(cls) || entry.missing.has(cls)) continue;
    remaining.add(cls);
  }
  if (remaining.size) {
    const scanRoots = [
      path.join(comfyDir, "nodes.py"),
      path.join(comfyDir, "comfy_extras"),
      path.join(comfyDir, "comfy_api_nodes"),
      customDir,
    ];
    const walk = (p, depth) => {
      if (!remaining.size || depth > 4) return;
      let st;
      try {
        st = fs.statSync(p);
      } catch {
        return;
      }
      if (st.isFile()) {
        if (!p.endsWith(".py")) return;
        let txt;
        try {
          txt = fs.readFileSync(p, "utf8");
        } catch {
          return;
        }
        for (const cls of [...remaining]) {
          if (txt.includes('"' + cls + '"') || txt.includes("'" + cls + "'") || txt.includes("class " + cls)) {
            entry.found.add(cls);
            remaining.delete(cls);
          }
        }
        return;
      }
      if (!st.isDirectory()) return;
      let ents;
      try {
        ents = fs.readdirSync(p, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of ents) {
        if (OFFLINE_SCAN_SKIP.has(e.name) || e.name.startsWith(".")) continue;
        walk(path.join(p, e.name), depth + 1);
        if (!remaining.size) return;
      }
    };
    for (const r of scanRoots) walk(r, 0);
    for (const cls of remaining) entry.missing.add(cls);
  }
  return classes.filter((cls) => entry.missing.has(cls));
}

/** 工作流依赖统一体检：节点类缺失（/object_info 优先，否则离线 .py 目录扫描）+ 权重文件缺失 */
async function inspectWorkflowDeps(graph, opts) {
  const o = opts || {};
  const g = comfyWf.isPlainObject(graph) ? graph : {};
  const comfyDir = String(o.comfyDir || "").trim();
  const modelsDir = comfyDir ? path.join(comfyDir, "models") : "";
  const customNodesDir = comfyDir ? path.join(comfyDir, "custom_nodes") : "";
  const nodeHints = o.nodeHints && typeof o.nodeHints === "object" ? o.nodeHints : {};

  /* 1. 扫描权重引用与本机已装权重对照 */
  const installedInfo = comfyDir ? listInstalledWeights(comfyDir) : { ok: false, flat: [] };
  const installedSet = new Set();
  for (const rel of installedInfo.flat || []) {
    const lowRel = String(rel || "").trim().toLowerCase().replace(/\\/g, "/");
    if (!lowRel) continue;
    installedSet.add(lowRel);
    installedSet.add(path.posix.basename(lowRel));
  }

  const seenWeights = new Map();
  const classNodesMap = new Map();
  for (const [nid, node] of Object.entries(g)) {
    if (!comfyWf.isPlainObject(node)) continue;
    const ct = String(node.class_type || "").trim();
    if (!ct) continue;
    if (!classNodesMap.has(ct)) classNodesMap.set(ct, []);
    classNodesMap.get(ct).push(String(nid));

    const ins = comfyWf.isPlainObject(node.inputs) ? node.inputs : {};
    for (const [field, val] of Object.entries(ins)) {
      if (typeof val !== "string" || Array.isArray(val)) continue;
      const trimmed = val.trim();
      if (!trimmed || /^none$/i.test(trimmed)) continue;
      const fLow = field.toLowerCase();
      if (DEPS_NON_WEIGHT_FIELDS.has(fLow)) continue;
      const isWeightField = DEPS_WEIGHT_FIELDS.has(fLow);
      const hasWeightExt = WEIGHT_EXT_RE.test(trimmed);
      if (!hasWeightExt && !(isWeightField && !/^(Load|Save|Preview|MiniMaxH3)/i.test(ct) && fLow !== "model")) continue;
      if (!hasWeightExt && fLow === "tiny_vae") continue;

      const fileBase = path.basename(trimmed.replace(/\\/g, "/"));
      const dedupeKey = fileBase.toLowerCase();
      if (!dedupeKey || seenWeights.has(dedupeKey)) continue;
      const targetSubdir = inferWeightSubdir(ct, field);
      const normRaw = trimmed.replace(/\\/g, "/").toLowerCase();
      const installed = installedSet.has(normRaw) || installedSet.has(dedupeKey);
      seenWeights.set(dedupeKey, {
        file: fileBase,
        raw: trimmed,
        nodeId: String(nid),
        classType: ct,
        field,
        targetSubdir,
        targetDir: modelsDir ? path.join(modelsDir, targetSubdir) : "",
        installed,
      });
    }
  }

  const requiredWeights = [...seenWeights.values()];
  const missingWeights = requiredWeights.filter((w) => !w.installed);

  /* 2. 扫描节点类缺失 */
  let objInfo = o.objectInfo && typeof o.objectInfo === "object" ? o.objectInfo : null;
  if (!objInfo && o.port) {
    objInfo = await fetchObjectInfo(o.port, 2500).catch(() => null);
  }
  const uniqueClasses = [...classNodesMap.keys()];
  let nodeCheckMode = "not_installed";
  let missingClassNames = [];
  if (objInfo) {
    nodeCheckMode = "live";
    missingClassNames = uniqueClasses.filter((cls) => !(cls in objInfo));
  } else if (comfyDir && fs.existsSync(comfyDir)) {
    nodeCheckMode = "offline_disk";
    missingClassNames = scanOfflineMissingClasses(comfyDir, uniqueClasses);
  }

  const missingNodes = missingClassNames.map((cls) => ({
    classType: cls,
    nodeIds: classNodesMap.get(cls) || [],
    packHint: packHintForClass(cls, nodeHints),
  }));

  const hasMissing = missingNodes.length > 0 || missingWeights.length > 0;
  const parts = [];
  if (missingNodes.length) parts.push(`缺 ${missingNodes.length} 个 ComfyUI 节点`);
  if (missingWeights.length) parts.push(`缺 ${missingWeights.length} 个模型权重`);
  const summaryText = parts.length ? parts.join(" · ") : "节点与模型权重均已就绪";

  return {
    ok: true,
    hasMissing,
    nodeCheckMode,
    comfyDir,
    modelsDir,
    customNodesDir,
    missingNodes,
    missingWeights,
    requiredWeights,
    installedWeightCount: installedInfo.flat ? installedInfo.flat.length : 0,
    summaryText,
  };
}

function listInstalledInputs(comfyDir) {
  const dir = String(comfyDir || "").trim();
  if (!dir) return null;
  const inputDir = path.join(dir, "input");
  if (!fs.existsSync(inputDir)) return null;
  const set = new Set();
  try {
    const entries = fs.readdirSync(inputDir, { withFileTypes: true });
    for (const ent of entries) {
      if (ent.isFile()) set.add(ent.name);
      else if (ent.isDirectory()) {
        try {
          for (const sub of fs.readdirSync(path.join(inputDir, ent.name), { withFileTypes: true })) {
            if (sub.isFile()) {
              set.add(sub.name);
              set.add(ent.name + "/" + sub.name);
            }
          }
        } catch {}
      }
    }
  } catch {
    return null;
  }
  return set;
}

/** 为 repairWorkflowForMTNode 收集本地已装权重、input 文件与节点环境信息 */
async function collectRepairEnv(graph, opts) {
  const o = opts || {};
  const comfyDir = String(o.comfyDir || "").trim();
  const port = o.port || 0;
  let objInfo = o.objectInfo && typeof o.objectInfo === "object" ? o.objectInfo : null;
  if (!objInfo && port) {
    objInfo = await fetchObjectInfo(port, 2000).catch(() => null);
  }
  const deps = await inspectWorkflowDeps(graph, {
    comfyDir,
    port,
    nodeHints: o.nodeHints || {},
    objectInfo: objInfo,
  }).catch(() => null);
  const installedInfo = comfyDir && fs.existsSync(comfyDir) ? listInstalledWeights(comfyDir) : null;
  const installedInputs = listInstalledInputs(comfyDir);
  return {
    missingNodes: deps ? deps.missingNodes : [],
    missingWeights: deps ? deps.missingWeights : [],
    installedWeights: installedInfo && installedInfo.ok ? new Set(installedInfo.flat.map((x) => path.basename(String(x || "")).toLowerCase())) : null,
    installedInputs,
    objectInfo: objInfo,
  };
}

module.exports = {
  MODEL_SUBDIRS,
  WEIGHT_EXT_RE,
  comfyBaseUrl,
  fetchJson,
  fetchObjectInfo,
  interruptComfy,
  uploadFileToComfy,
  submitPrompt,
  waitPromptOutputs,
  listInstalledWeights,
  listInstalledInputs,
  collectRepairEnv,
  inspectWorkflowDeps,
  invalidateOfflineNodeScanCache,
  runCustomWorkflow,
  createComfyEditorController,
  makeComfyRunTag,
  graphExecutionFingerprint,
  stampOutputNodePrefixes,
  isFullyCachedExecution,
  createGraphCacheTracker,
  clearComfyExecutionCache,
  freeComfyExecutionCache,
  clearPortCacheTracker,
};
