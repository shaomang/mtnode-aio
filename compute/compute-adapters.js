"use strict";
/**
 * MTNode 算力共享 — 统一模型适配器注册表（首批：MiniMax-H3 & Qwen Image 2.1）。
 *
 * 契约真源：docs/compute-sharing/adapters-h3-qwen21.md
 * 关键口径：
 *   · MiniMax-H3（minimax-h3）：算力共享接单空闲显存硬门槛 = 18 GB；
 *     严禁远端透传 customWorkflowId 或任何自定义 ComfyUI JSON 图（REMOTE_CUSTOM_WORKFLOW_FORBIDDEN）；
 *     严格只接受白名单标量参数 + 打包后的隔离素材文件键。
 *   · Qwen Image 2.1（qwen-image-local）：1mp 档 = 8 GB，2k 档 = 12 GB；
 *     支持 int8（40 步）/ turbo（8 步）、最多 10 张参考图与蒙版局部重绘，
 *     本地自动质检直接解析 PNG IHDR 头校验尺寸与非空完整性（零外部二进制依赖）。
 */

const fs = require("fs");
const path = require("path");
const { pathToFileURL, fileURLToPath } = require("url");
const { execFile } = require("child_process");
const bp = require("../backend-python.js");
const comfySecurity = require("../comfy/comfy-security.js");
const krea2Loras = require("../krea2/krea2-loras.js");
const krea2Workflows = require("../krea2/krea2-workflows.js");
const mossimageLoras = require("../mossimage/mossimage-loras.js");
const mossimageWorkflows = require("../mossimage/mossimage-workflows.js");
const imageupscaleWorkflows = require("../imageupscale/imageupscale-workflows.js");
const h3Community = require("../h3/h3-community-presets.js");

function normalizeLocalFilePath(raw) {
  let s = String(raw || "").trim();
  if (!s) return "";
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1).trim();
  }
  if (/^file:\/\//i.test(s)) {
    try {
      s = fileURLToPath(s);
    } catch {}
  }
  return s;
}

const COMFY_CUSTOM_MEDIA_TYPES = new Set(["image", "mask", "video", "audio", "image_list"]);

function hasBareCustomWorkflowId(rawParams) {
  const p = rawParams || {};
  const hasGraph = !!(p.customWorkflowGraph && typeof p.customWorkflowGraph === "object");
  if (hasGraph) return false;
  return !!(
    String(p.customWorkflowId || "").trim() ||
    p.customWorkflow ||
    p.workflowJson ||
    String(p.workflowId || "").startsWith("h3wf_")
  );
}

function isComfyCustomWorkflowReq(rawParams) {
  const p = rawParams || {};
  return !!(p.customWorkflowGraph && typeof p.customWorkflowGraph === "object") || !!p.isCustomWorkflow;
}

function collectComfyCustomInputFiles(rawParams, maxTotalBytes) {
  const p = rawParams || {};
  if (hasBareCustomWorkflowId(p)) {
    return {
      ok: false,
      error: "REMOTE_CUSTOM_WORKFLOW_FORBIDDEN",
      message: "算力共享安全策略禁止直接透传未校验的自定义工作流 ID",
    };
  }
  const files = [];
  const fileKeyBinding = {};
  const wfParams = Array.isArray(p.wfParams) ? p.wfParams : [];
  const wfValues =
    (p.wfValues && typeof p.wfValues === "object" && p.wfValues) ||
    (p.wfParamValues && typeof p.wfParamValues === "object" && p.wfParamValues) ||
    {};
  let totalBytes = 0;
  let seq = 0;
  const pushFile = (fp, maxBytes) => {
    const s = String(fp || "").trim();
    if (!s || !fs.existsSync(s)) return "";
    let sz = 0;
    try { sz = fs.statSync(s).size || 0; } catch {}
    if (sz > maxBytes) throw Object.assign(new Error("input_file_too_large"), { code: "INPUT_TOO_LARGE" });
    totalBytes += sz;
    if (maxTotalBytes && totalBytes > maxTotalBytes) {
      throw Object.assign(new Error("input_bundle_too_large"), { code: "INPUT_TOO_LARGE" });
    }
    const key = "wf_in_" + seq++;
    files.push({ key, path: s, maxBytes });
    return key;
  };
  try {
    for (const prm of wfParams) {
      if (!prm || !prm.key) continue;
      const t = String(prm.type || "text").toLowerCase();
      if (!COMFY_CUSTOM_MEDIA_TYPES.has(t)) continue;
      const raw = wfValues[prm.key];
      if (t === "image_list") {
        const arr = Array.isArray(raw) ? raw : [];
        const bound = [];
        for (const item of arr.slice(0, 16)) {
          const k = pushFile(item, 15 * 1024 * 1024);
          if (k) bound.push(k);
        }
        if (bound.length) fileKeyBinding[prm.key] = bound;
      } else {
        const maxB = t === "video" ? 80 * 1024 * 1024 : 25 * 1024 * 1024;
        const k = pushFile(raw, maxB);
        if (k) fileKeyBinding[prm.key] = k;
      }
    }
  } catch (e) {
    return {
      ok: false,
      error: (e && e.code) || "INPUT_TOO_LARGE",
      message: "输入素材超出算力共享体积上限",
    };
  }
  return { ok: true, files, fileKeyBinding };
}

function buildEffectiveBudgetGraph(graph, wfParams, wfValues) {
  if (!graph || typeof graph !== "object") return graph;
  const list = Array.isArray(wfParams) ? wfParams : [];
  const vals = wfValues && typeof wfValues === "object" ? wfValues : {};
  let cloned = null;
  const cloneNode = (nid) => {
    if (!cloned) cloned = Object.assign({}, graph);
    if (cloned[nid] === graph[nid]) {
      const orig = graph[nid];
      cloned[nid] = Object.assign({}, orig, {
        inputs: Object.assign({}, orig && orig.inputs ? orig.inputs : {}),
      });
    }
    return cloned[nid];
  };
  for (const prm of list) {
    if (!prm || !prm.key || !prm.source || !prm.source.nodeId || !prm.source.field) continue;
    const t = String(prm.type || "text").toLowerCase();
    if (COMFY_CUSTOM_MEDIA_TYPES.has(t)) continue;
    if (!Object.prototype.hasOwnProperty.call(vals, prm.key)) continue;
    const raw = vals[prm.key];
    if (raw == null || raw === "") continue;
    const nid = String(prm.source.nodeId);
    if (!graph[nid]) continue;
    const node = cloneNode(nid);
    node.inputs[prm.source.field] = t === "number" || t === "seed" ? Number(raw) : raw;
  }
  return cloned || graph;
}

function sanitizeComfyCustomParams(rawParams, fileMap, securityCtx, opts) {
  const p = rawParams || {};
  if (hasBareCustomWorkflowId(p)) {
    return {
      ok: false,
      error: "REMOTE_CUSTOM_WORKFLOW_FORBIDDEN",
      message: "算力共享安全策略禁止执行自定义 ComfyUI 工作流",
    };
  }
  const graph = p.customWorkflowGraph;
  if (!graph || typeof graph !== "object") {
    return { ok: false, error: "MISSING_CUSTOM_WORKFLOW_GRAPH", message: "缺少可执行的工作流图" };
  }
  const wfParams = Array.isArray(p.wfParams) ? p.wfParams : [];
  const rawVals =
    (p.wfValues && typeof p.wfValues === "object" && p.wfValues) ||
    (p.wfParamValues && typeof p.wfParamValues === "object" && p.wfParamValues) ||
    {};
  const effectiveGraph = buildEffectiveBudgetGraph(graph, wfParams, rawVals);
  const sCtx = securityCtx || {};
  const ver = comfySecurity.verifyCustomGraphSecurity(graph, {
    jobId: sCtx.jobId || "job",
    modelId: (opts && opts.modelId) || "",
    allowH3_1080p: !!(opts && opts.allowH3_1080p),
    trustContext: sCtx.trustContext || "public",
    policy: sCtx.policy,
    installedWeights: sCtx.installedWeights,
    installedClasses: sCtx.installedClasses,
    signature: p.customWorkflowSignature,
    signedPublicKeys: sCtx.signedPublicKeys,
    budgetLimits: Object.assign({ effectiveGraph }, (opts && opts.budgetLimits) || {}),
  });
  if (!ver.ok) return ver;

  // 建立 fileKeyBinding（若上游已算好则复用，否则按非空媒体字段顺序计算）
  const fileKeyBinding = p.fileKeyBinding && typeof p.fileKeyBinding === "object" ? Object.assign({}, p.fileKeyBinding) : {};
  if (!Object.keys(fileKeyBinding).length) {
    let seq = 0;
    for (const prm of wfParams) {
      if (!prm || !prm.key) continue;
      const t = String(prm.type || "text").toLowerCase();
      if (!COMFY_CUSTOM_MEDIA_TYPES.has(t)) continue;
      const raw = rawVals[prm.key];
      if (t === "image_list" && Array.isArray(raw)) {
        const list = [];
        for (const item of raw.slice(0, 16)) {
          if (String(item || "").trim()) list.push("wf_in_" + seq++);
        }
        if (list.length) fileKeyBinding[prm.key] = list;
      } else if (String(raw || "").trim()) {
        fileKeyBinding[prm.key] = "wf_in_" + seq++;
      }
    }
  }

  const cleanValues = {};
  for (const prm of wfParams) {
    if (!prm || !prm.key) continue;
    const key = String(prm.key);
    const t = String(prm.type || "text").toLowerCase();
    if (COMFY_CUSTOM_MEDIA_TYPES.has(t)) {
      const bind = fileKeyBinding[key];
      if (fileMap && typeof fileMap === "object") {
        if (t === "image_list") {
          const arr = Array.isArray(bind) ? bind : [];
          const resolved = arr.map((k) => fileMap[k]).filter(Boolean);
          if (resolved.length) cleanValues[key] = resolved;
        } else if (typeof bind === "string" && fileMap[bind]) {
          cleanValues[key] = fileMap[bind];
        }
      } else {
        // 需求方预检不把本机绝对路径打进 params 明文；保留绑定占位键给提供方重绑
        if (bind) cleanValues[key] = bind;
      }
      continue;
    }
    const v = rawVals[key];
    if (v == null || v === "") continue;
    if (t === "number" || t === "seed") {
      const n = Number(v);
      if (Number.isFinite(n)) cleanValues[key] = n;
    } else if (t === "boolean") {
      cleanValues[key] = v === true || /^(true|1|yes|on)$/i.test(String(v));
    } else {
      const maxLen = t === "text" ? 32000 : 4000;
      const s = String(v).slice(0, maxLen);
      if (comfySecurity.checkDagAndSize && /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(s) && t !== "text") {
        return { ok: false, error: "PATH_TRAVERSAL_FORBIDDEN", message: `参数 ${key} 含非法路径片段` };
      }
      cleanValues[key] = s;
    }
  }

  const wfOutputs = (Array.isArray(p.wfOutputs) ? p.wfOutputs : [])
    .slice(0, 8)
    .map((o, idx) => ({
      key: String((o && o.key) || "out_" + idx).replace(/[^A-Za-z0-9_.-]/g, "_"),
      nodeId: String((o && o.nodeId) || ""),
      kind: ["image", "video", "audio"].includes(o && o.kind) ? o.kind : (opts && opts.defaultOutputKind) || "image",
      label: String((o && o.label) || "").slice(0, 60),
    }));

  return {
    ok: true,
    cleanParams: {
      isCustomWorkflow: true,
      customWorkflowId: String(p.customWorkflowId || ""),
      customWorkflowTier: ver.tier,
      customWorkflowHash: ver.graphHash,
      customWorkflowSignature: p.customWorkflowSignature ? String(p.customWorkflowSignature) : undefined,
      customWorkflowGraph: ver.sanitizedGraph,
      wfParams: wfParams.slice(0, 64).map((prm) => {
        const outP = {
          key: String(prm.key || ""),
          type: String(prm.type || "text"),
          label: String(prm.label || "").slice(0, 60),
          role: String(prm.role || ""),
          source: prm.source
            ? {
                nodeId: String(prm.source.nodeId || ""),
                field: String(prm.source.field || ""),
                ...(prm.source.dynamicH3Ref ? { dynamicH3Ref: String(prm.source.dynamicH3Ref) } : {}),
                ...(prm.source.dynamicPrefix ? { dynamicPrefix: String(prm.source.dynamicPrefix), dynamicZeroBased: !!prm.source.dynamicZeroBased } : {}),
              }
            : undefined,
        };
        if (prm.optional) outP.optional = true;
        return outP;
      }),
      wfValues: cleanValues,
      wfParamValues: cleanValues,
      fileKeyBinding,
      wfOutputs,
      customOutputNodeId: String(p.customOutputNodeId || ""),
      seed: clampInt(p.seed, 0, Number.MAX_SAFE_INTEGER, 0),
      budget: ver.budget,
    },
  };
}

async function verifyComfyCustomOutputs(outputFiles) {
  const arr = Array.isArray(outputFiles) ? outputFiles : [];
  if (!arr.length) return { ok: false, reason: "missing_custom_outputs" };
  for (const item of arr) {
    const fp = item && (typeof item === "string" ? item : item.path);
    if (!fp || !fs.existsSync(fp)) return { ok: false, reason: "missing_output_file" };
    const ext = path.extname(fp).toLowerCase();
    if (ext === ".png") {
      const hdr = inspectPngHeader(fp);
      if (!hdr.ok) return hdr;
    } else if (ext === ".mp4" || ext === ".mov" || ext === ".webm") {
      const hdr = inspectVideoHeader(fp);
      if (!hdr.ok) return hdr;
    } else if (ext === ".wav" || ext === ".mp3" || ext === ".flac" || ext === ".ogg") {
      const hdr = inspectAudioHeader(fp);
      if (!hdr.ok) return hdr;
    } else {
      const st = fs.statSync(fp);
      if (st.size < 64) return { ok: false, reason: "output_too_small", size: st.size };
    }
  }
  return { ok: true, metrics: { count: arr.length } };
}

/** 校验插件安装目录的 Python venv 是否健康（防止 conda/基座 Python 已被删的失效 venv 误上架到算力市场）。 */
function isInstallPythonHealthy(installDir, relCandidates) {
  const dir = String(installDir || "").trim();
  if (!dir) return true; // 单测 mock 未传 installDir 时放行
  const cands = Array.isArray(relCandidates) && relCandidates.length
    ? relCandidates
    : [
        path.join(".venv", "Scripts", "python.exe"),
        path.join("venv", "Scripts", "python.exe"),
        path.join("ComfyUI", "venv", "Scripts", "python.exe"),
        path.join("SoulX-FlashHead", "venv", "Scripts", "python.exe"),
      ];
  let foundAny = false;
  for (const rel of cands) {
    const py = path.join(dir, rel);
    if (fs.existsSync(py)) {
      foundAny = true;
      const h = bp.pythonHealth(py);
      if (h && h.ok) return true;
    }
  }
  return !foundAny; // 没找到 venv 路径时不拦（交给宿主自身 installed 判据），找到但全都失效才拦截
}

/* ───────────────────────── 公共工具 ───────────────────────── */

const H3_MIN_FREE_VRAM_GB = 18;
const QWEN21_1MP_MIN_VRAM_GB = 12;
const QWEN21_2K_MIN_VRAM_GB = 16;
const FLUX3KLEIN_INT8_MIN_VRAM_GB = 14;
const FLUX3KLEIN_BF16_MIN_VRAM_GB = 18;
const KREA2_TURBO_MIN_VRAM_GB = 14;
const KREA2_HIRES_RAW_MIN_VRAM_GB = 18;
const MOSSIMAGE_SFT_MIN_VRAM_GB = 12;
const MOSSIMAGE_HIRES_PRO_MIN_VRAM_GB = 16;
const BREEZE_MIN_FREE_VRAM_GB = 12;
const YUE2_MIN_FREE_VRAM_GB = 12;
const INFINITETALK_480P_MIN_VRAM_GB = 18;
const SOULX_MIN_FREE_VRAM_GB = 10;
const MOSS_INT4_MIN_VRAM_GB = 12;
const MOSS_INT8_MIN_VRAM_GB = 16;
const VIDEO_POST_MIN_FREE_VRAM_GB = 12;
const IMAGE_UPSCALE_3B_MIN_VRAM_GB = 10;
const IMAGE_UPSCALE_7B_MIN_VRAM_GB = 16;

const H3_MAX_INPUT_BYTES = 120 * 1024 * 1024;
const QWEN21_MAX_INPUT_BYTES = 50 * 1024 * 1024;
const FLUX3KLEIN_MAX_INPUT_BYTES = 50 * 1024 * 1024;
const KREA2_MAX_INPUT_BYTES = 40 * 1024 * 1024;
const MOSSIMAGE_MAX_INPUT_BYTES = 40 * 1024 * 1024;
const IMAGE_UPSCALE_MAX_INPUT_BYTES = 25 * 1024 * 1024;
const BREEZE_MAX_INPUT_BYTES = 20 * 1024 * 1024;
const YUE2_MAX_INPUT_BYTES = 20 * 1024 * 1024;
const INFINITETALK_MAX_INPUT_BYTES = 120 * 1024 * 1024;
const SOULX_MAX_INPUT_BYTES = 50 * 1024 * 1024;
const MOSS_MAX_INPUT_BYTES = 100 * 1024 * 1024;
const VIDEO_POST_MAX_INPUT_BYTES = 150 * 1024 * 1024;
const VIDEO_POST_MAX_DURATION_SEC = 60;

function align16(v, min = 256, max = 2048, fallback = 1024) {
  const n = clampInt(v, min, max, fallback);
  return Math.max(min, Math.min(max, Math.round(n / 16) * 16));
}

/** 纯 Node 快速估算 WAV 音频时长（秒）；非 WAV 或解析失败时返回 0（由调用方按兜底时长计费）。 */
function estimateAudioDurationSec(filePath) {
  const fp = String(filePath || "").trim();
  if (!fp) return 0;
  try {
    if (!fs.existsSync(fp)) return 0;
    const st = fs.statSync(fp);
    if (st.size < 44) return 0;
    const fd = fs.openSync(fp, "r");
    try {
      const buf = Buffer.alloc(Math.min(st.size, 65536));
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      if (n >= 44 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WAVE") {
        let byteRate = 0;
        let dataSize = 0;
        let off = 12;
        while (off + 8 <= n) {
          const id = buf.subarray(off, off + 4).toString("ascii");
          const sz = buf.readUInt32LE(off + 4);
          if (id === "fmt " && off + 8 + 12 <= n) {
            byteRate = buf.readUInt32LE(off + 16);
          } else if (id === "data") {
            dataSize = sz || Math.max(0, st.size - (off + 8));
            break;
          }
          off += 8 + sz + (sz & 1);
        }
        if (byteRate > 0 && dataSize > 0) {
          return Math.max(0.5, Math.round((dataSize / byteRate) * 10) / 10);
        }
      }
      return 0;
    } finally {
      try { fs.closeSync(fd); } catch {}
    }
  } catch {
    return 0;
  }
}

function clampNum(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function clampInt(v, min, max, fallback) {
  return Math.round(clampNum(v, min, max, fallback));
}

function align32(v, min = 256, max = 3072, fallback = 1024) {
  const n = clampInt(v, min, max, fallback);
  return Math.max(min, Math.min(max, Math.round(n / 32) * 32));
}

/** 拒绝任何明显携带绝对路径或穿越片段的字符串（防止误把本机路径当标量传到远端） */
function looksLikePathTraversal(s) {
  const v = String(s || "");
  return /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(v) || /^[a-zA-Z]:[\\/]/.test(v);
}

/** 纯 Node 解析 PNG 文件头（验证魔数 + IHDR 宽高 + IDAT 存在性）。 */
function inspectPngHeader(filePath) {
  const st = fs.statSync(filePath);
  if (st.size < 64) return { ok: false, reason: "png_too_small", size: st.size };
  const fd = fs.openSync(filePath, "r");
  try {
    const head = Buffer.alloc(Math.min(st.size, 4096));
    fs.readSync(fd, head, 0, head.length, 0);
    const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    if (!head.subarray(0, 8).equals(sig)) return { ok: false, reason: "png_bad_signature" };
    if (head.subarray(12, 16).toString("ascii") !== "IHDR") return { ok: false, reason: "png_missing_ihdr" };
    const width = head.readUInt32BE(16);
    const height = head.readUInt32BE(20);
    const bitDepth = head[24];
    const colorType = head[25];
    if (width <= 0 || height <= 0 || width > 16384 || height > 16384) {
      return { ok: false, reason: "png_invalid_dimensions", width, height };
    }
    /* 全黑 / 纯单色 PNG 的极小体积兜底拦截（256x256 以上纯色 PNG 压缩后通常 < 1.5KB） */
    const pixels = width * height;
    if (pixels >= 256 * 256 && st.size < 1024) {
      return { ok: false, reason: "png_suspicious_blank", width, height, size: st.size };
    }
    return { ok: true, width, height, bitDepth, colorType, size: st.size };
  } finally {
    try { fs.closeSync(fd); } catch {}
  }
}

/** 纯 Node 检查 MP4 / MOV / WEBM 容器魔数（无 ffprobe 时也能挡住损坏/空包）。 */
function inspectVideoHeader(filePath) {
  const st = fs.statSync(filePath);
  if (st.size < 4096) return { ok: false, reason: "video_too_small", size: st.size };
  const fd = fs.openSync(filePath, "r");
  try {
    const head = Buffer.alloc(64);
    fs.readSync(fd, head, 0, 64, 0);
    const isMp4 = head.subarray(4, 8).toString("ascii") === "ftyp";
    const isWebm = head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3;
    if (!isMp4 && !isWebm) return { ok: false, reason: "video_bad_container_header" };
    return { ok: true, container: isMp4 ? "mp4" : "webm", size: st.size };
  } finally {
    try { fs.closeSync(fd); } catch {}
  }
}

/** 可选 ffprobe 探测（环境有 ffprobe 时跑精确宽高/时长校验；缺失时不误杀健康成片）。 */
function probeVideoWithFfprobe(filePath, timeoutMs = 6000) {
  return new Promise((resolve) => {
    execFile(
      "ffprobe",
      [
        "-v", "error",
        "-select_streams", "v:0",
        "-show_entries", "stream=width,height,r_frame_rate,codec_name:format=duration",
        "-of", "json",
        filePath,
      ],
      { windowsHide: true, timeout: timeoutMs },
      (err, stdout) => {
        if (err) return resolve({ available: false });
        try {
          const j = JSON.parse(String(stdout || "{}"));
          const s = (j.streams && j.streams[0]) || null;
          const dur = Number(j.format && j.format.duration);
          if (!s) return resolve({ available: true, ok: false, reason: "ffprobe_no_video_stream" });
          return resolve({
            available: true,
            ok: true,
            width: Number(s.width) || 0,
            height: Number(s.height) || 0,
            codec: String(s.codec_name || ""),
            durationSec: Number.isFinite(dur) ? dur : 0,
          });
        } catch {
          return resolve({ available: false });
        }
      },
    );
  });
}

/* ───────────────────────── 适配器 #1：MiniMax-H3 ───────────────────────── */

function extractCustomH3Dims(p) {
  const g = p && p.customWorkflowGraph;
  const vals = (p && (p.wfValues || p.wfParamValues)) || {};
  const list = Array.isArray(p && p.wfParams) ? p.wfParams : [];
  const eff = g ? buildEffectiveBudgetGraph(g, list, vals) : null;
  const base = g
    ? comfySecurity.estimateGraphBudget(g, {
        modelId: "minimax-h3",
        allowH3_1080p: true,
        effectiveGraph: eff || undefined,
      })
    : null;
  let w = Number(base && base.maxWidth) || 0;
  let h = Number(base && base.maxHeight) || 0;
  for (const prm of list) {
    if (!prm || !prm.key) continue;
    const role = String(prm.role || prm.key || "").toLowerCase();
    const n = Number(vals[prm.key]);
    if (!Number.isFinite(n) || n <= 0) continue;
    if (role === "width") w = Math.max(w, n);
    else if (role === "height") h = Math.max(h, n);
  }
  if (Number(vals.width) > 0) w = Math.max(w, Number(vals.width));
  if (Number(vals.height) > 0) h = Math.max(h, Number(vals.height));
  const basePx = base && base.ok && Number(base.maxPixels) > 0 ? Number(base.maxPixels) : 0;
  const durationSec = base && base.ok && Number(base.durationSec) > 0 ? Number(base.durationSec) : 0;
  return {
    maxWidth: w,
    maxHeight: h,
    maxPixels: Math.max(w * h, basePx),
    units: base && base.units ? base.units : 5,
    durationSec,
  };
}

const H3_RATIOS = new Set(["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"]);
const H3_RES = new Set(["480p", "720p", "1080p", "auto"]);
const H3_SAMPLERS = new Set(["res_multistep", "euler", "euler_ancestral", "dpmpp_2m", "uni_pc"]);
const H3_SCHEDULERS = new Set(["simple", "normal", "karras", "sgm_uniform", "beta"]);

const h3Adapter = {
  modelId: "minimax-h3",
  nodeKind: "video_gen",
  label: "MiniMax-H3 视频生成",
  maxInputBytes: H3_MAX_INPUT_BYTES,

  minFreeVramGb(skuId) {
    if (String(skuId || "").startsWith("h3:1080p:")) return 20;
    return H3_MIN_FREE_VRAM_GB;
  },

  maxRuntimeMs(skuId) {
    if (String(skuId || "").startsWith("h3:1080p:")) return 75 * 60 * 1000;
    if (skuId === "h3:720p:hq") return 60 * 60 * 1000;
    if (skuId === "h3:720p:std") return 45 * 60 * 1000;
    return 35 * 60 * 1000;
  },

  resolveBilling(rawParams, inputFiles) {
    const p = rawParams || {};
    if (isComfyCustomWorkflowReq(p)) {
      const wfId = String(p.customWorkflowId || "").trim();
      const dims = extractCustomH3Dims(p);
      const is1080 = dims.maxPixels > 1280 * 768 || Math.max(dims.maxWidth, dims.maxHeight) > 1280;
      const is720 = !is1080 && (dims.maxPixels > 960 * 544 || Math.max(dims.maxWidth, dims.maxHeight) > 960);
      const durSec = Number(p.budget && p.budget.durationSec) || dims.durationSec || 0;
      const hasDur = durSec > 0;
      const units = hasDur
        ? Math.max(4, Math.min(60, Math.round(durSec)))
        : Math.max(1, Math.min(30, Number(p.budget && p.budget.units) || dims.units || 5));
      const activeAddons = ["customWorkflow"];
      if (is1080) activeAddons.push("res1080p");
      else if (is720) activeAddons.push("res720p");
      return {
        skuId: is1080 ? "h3:1080p:std" : is720 ? "h3:720p:std" : "h3:480p:std",
        workflowId: wfId,
        units,
        unitLabel: hasDur ? "秒" : "单位",
        activeAddons,
      };
    }
    const mode = p.mode === "fl2va" ? "fl2va" : "r2v";
    const workflowId = mode === "fl2va" ? "builtin:fl2va" : "builtin:r2v";
    const outRes = String(p.outputRes || "480p").trim().toLowerCase();
    const resTag = outRes === "1080p" ? "1080p" : outRes === "720p" ? "720p" : "480p";
    const maxDur = resTag === "1080p" ? 8 : resTag === "720p" ? 10 : 15;
    const maxSteps = resTag === "1080p" || resTag === "720p" ? 24 : 30;
    const steps = clampInt(p.steps, 4, maxSteps, 20);
    const duration = clampInt(p.duration, 4, maxDur, 5);
    let skuId = "h3:480p:std";
    if (resTag === "1080p") skuId = steps > 20 ? "h3:1080p:hq" : "h3:1080p:std";
    else if (resTag === "720p") skuId = steps > 20 ? "h3:720p:hq" : "h3:720p:std";

    const keys = new Set((Array.isArray(inputFiles) ? inputFiles : []).map((f) => String(f && f.key)));
    const activeAddons = [];
    if (resTag === "1080p") activeAddons.push("res1080p");
    else if (resTag === "720p") activeAddons.push("res720p");
    if (
      p.firstImage || p.lastImage || (Array.isArray(p.refImages) && p.refImages.length) ||
      keys.has("firstImage") || keys.has("lastImage") || Array.from(keys).some((k) => k.startsWith("refImage_"))
    ) activeAddons.push("refImage");
    if (
      p.chainVideoPath || (Array.isArray(p.refVideos) && p.refVideos.length) ||
      keys.has("chainVideo") || Array.from(keys).some((k) => k.startsWith("refVideo_"))
    ) activeAddons.push("refVideo");
    if (
      (Array.isArray(p.refAudios) && p.refAudios.length) ||
      Array.from(keys).some((k) => k.startsWith("refAudio_"))
    ) activeAddons.push("refAudio");
    if (steps > 20) activeAddons.push("highSteps");

    return { skuId, workflowId, units: duration, unitLabel: "秒", activeAddons };
  },

  /** 需求方打包输入文件清单（白名单输入，支持经四级校验的自建图）。 */
  collectInputFiles(rawParams) {
    const p = rawParams || {};
    if (isComfyCustomWorkflowReq(p) || hasBareCustomWorkflowId(p)) {
      return collectComfyCustomInputFiles(p, H3_MAX_INPUT_BYTES);
    }
    const mode = p.mode === "fl2va" ? "fl2va" : "r2v";
    const files = [];
    const pushIf = (key, fp, maxBytes) => {
      const s = String(fp || "").trim();
      if (s && fs.existsSync(s)) files.push({ key, path: s, maxBytes });
    };
    if (mode === "fl2va") {
      pushIf("firstImage", p.firstImage, 15 * 1024 * 1024);
      pushIf("lastImage", p.lastImage, 15 * 1024 * 1024);
    } else {
      (Array.isArray(p.refImages) ? p.refImages : []).slice(0, 4).forEach((fp, i) => pushIf("refImage_" + i, fp, 15 * 1024 * 1024));
      (Array.isArray(p.refVideos) ? p.refVideos : []).slice(0, 2).forEach((fp, i) => pushIf("refVideo_" + i, fp, 40 * 1024 * 1024));
      (Array.isArray(p.refAudios) ? p.refAudios : []).slice(0, 2).forEach((fp, i) => pushIf("refAudio_" + i, fp, 15 * 1024 * 1024));
    }
    pushIf("chainVideo", p.chainVideoPath, 40 * 1024 * 1024);
    return { ok: true, files };
  },

  /** 参数清洗与四级安全校验（需求方打包前 + 提供方解包后各执行一次）。 */
  sanitizeParams(rawParams, fileMap, securityCtx) {
    const p = rawParams || {};
    if (hasBareCustomWorkflowId(p)) {
      return {
        ok: false,
        error: "REMOTE_CUSTOM_WORKFLOW_FORBIDDEN",
        message: "算力共享安全策略禁止执行自定义 ComfyUI 工作流",
      };
    }
    const sCtx = securityCtx || {};
    const h3Caps = (sCtx.h3Capabilities && typeof sCtx.h3Capabilities === "object") ? sCtx.h3Capabilities : null;
    const isProviderSide = !!(fileMap && typeof fileMap === "object");
    const enforceH3Caps = isProviderSide || !!h3Caps;

    if (isComfyCustomWorkflowReq(p)) {
      const wfId = String(p.customWorkflowId || "").trim();
      if (enforceH3Caps && h3Caps && h3Caps.allowedWorkflows && wfId && h3Caps.allowedWorkflows[wfId] === false) {
        return {
          ok: false,
          error: "H3_WORKFLOW_NOT_ENABLED",
          message: `当前提供方未开放该 H3 工作流（${wfId}）的远程调用`,
        };
      }
      const allow1080Custom = enforceH3Caps
        ? !!(h3Caps && h3Caps.allow1080p === true && (!wfId || !h3Caps.allow1080pWorkflows || h3Caps.allow1080pWorkflows[wfId] !== false))
        : true;
      const dims = extractCustomH3Dims(p);
      const reqIs1080 = dims.maxPixels > 1280 * 768 || Math.max(dims.maxWidth, dims.maxHeight) > 1280;
      if (reqIs1080 && enforceH3Caps && !allow1080Custom) {
        return {
          ok: false,
          error: "H3_1080P_NOT_ENABLED",
          message: `当前工作流（${wfId || "自定义工作流"}）未开启 1080p 权限，无法在当前提供方以 ${dims.maxWidth}×${dims.maxHeight} 执行`,
        };
      }
      if (reqIs1080 && (Math.max(dims.maxWidth, dims.maxHeight) > 1920 || dims.maxPixels > Math.round(2.15 * 1e6))) {
        return {
          ok: false,
          error: "VRAM_UNSAFE_COMBINATION",
          message: `H3 工作流分辨率（${dims.maxWidth}×${dims.maxHeight}）超出 1080p 安全上限（1920×1088）`,
        };
      }
      return sanitizeComfyCustomParams(p, fileMap, securityCtx, {
        defaultOutputKind: "video",
        modelId: "minimax-h3",
        allowH3_1080p: allow1080Custom,
      });
    }

    const prompt = String(p.prompt || "").trim();
    if (!prompt) return { ok: false, error: "MISSING_PROMPT", message: "提示词不能为空" };
    if (prompt.length > 4000) return { ok: false, error: "PROMPT_TOO_LONG", message: "提示词超过 4000 字符上限" };

    const mode = p.mode === "fl2va" ? "fl2va" : "r2v";
    const builtinWfId = mode === "fl2va" ? "builtin:fl2va" : "builtin:r2v";
    if (enforceH3Caps && h3Caps && h3Caps.allowedWorkflows && h3Caps.allowedWorkflows[builtinWfId] === false) {
      return {
        ok: false,
        error: "H3_WORKFLOW_NOT_ENABLED",
        message: `当前提供方未开放 ${mode === "fl2va" ? "FL2VA" : "R2V"} 工作流`,
      };
    }

    const ratio = H3_RATIOS.has(String(p.ratio || "")) ? String(p.ratio) : "16:9";
    const rawRes = String(p.outputRes || "480p").trim().toLowerCase();
    const outputRes = H3_RES.has(rawRes) ? (rawRes === "auto" ? "480p" : rawRes) : "480p";
    const hasVideoRef =
      (fileMap && (fileMap.chainVideo || fileMap.refVideo_0 || fileMap.refVideo_1)) ||
      (!fileMap && (Boolean(String(p.chainVideoPath || "").trim()) || (Array.isArray(p.refVideos) && p.refVideos.length > 0)));
    if (outputRes === "1080p") {
      if (enforceH3Caps && (!h3Caps || h3Caps.allow1080p !== true || (h3Caps.allow1080pWorkflows && h3Caps.allow1080pWorkflows[builtinWfId] === false))) {
        return {
          ok: false,
          error: "H3_1080P_NOT_ENABLED",
          message: "当前提供方未勾选支持 H3 1080p 原生高清任务（请在算力中心开启对应工作流的 1080p 权限）",
        };
      }
      if (hasVideoRef) {
        return {
          ok: false,
          error: "VRAM_UNSAFE_COMBINATION",
          message: "MiniMax-H3 1080p 禁止同时叠加参考视频或衔接视频（易爆显存），请切换至 480p 或去掉参考视频",
        };
      }
      if (Number(p.duration) > 8) {
        return {
          ok: false,
          error: "VRAM_UNSAFE_COMBINATION",
          message: "MiniMax-H3 1080p 单次最长支持 8 秒（如需更长请切换至 720p/480p）",
        };
      }
      if (Number(p.steps) > 24) {
        return {
          ok: false,
          error: "VRAM_UNSAFE_COMBINATION",
          message: "MiniMax-H3 1080p 步数上限为 24 步",
        };
      }
    }
    if (outputRes === "720p") {
      if (hasVideoRef) {
        return {
          ok: false,
          error: "VRAM_UNSAFE_COMBINATION",
          message: "MiniMax-H3 720p 禁止同时叠加参考视频或衔接视频（注意：两者叠加会使注意力序列与显存暴涨，易卡死 Host），请切换至 480p 或去掉参考视频",
        };
      }
      if (Number(p.duration) > 10) {
        return {
          ok: false,
          error: "VRAM_UNSAFE_COMBINATION",
          message: "MiniMax-H3 720p 算力共享单次最长支持 10 秒（如需 15 秒请切换至 480p）",
        };
      }
      if (Number(p.steps) > 24) {
        return {
          ok: false,
          error: "VRAM_UNSAFE_COMBINATION",
          message: "MiniMax-H3 720p 算力共享步数安全上限为 24 步（highSteps >24 仅限 480p 使用）",
        };
      }
    }
    const sampler = H3_SAMPLERS.has(String(p.sampler || "")) ? String(p.sampler) : "res_multistep";
    const scheduler = H3_SCHEDULERS.has(String(p.scheduler || "")) ? String(p.scheduler) : "simple";

    const clean = {
      mode,
      prompt,
      ratio,
      outputRes,
      duration: clampInt(p.duration, 4, outputRes === "1080p" ? 8 : outputRes === "720p" ? 10 : 15, 5),
      steps: clampInt(p.steps, 4, outputRes === "1080p" || outputRes === "720p" ? 24 : 30, 20),
      seed: clampInt(p.seed, 0, Number.MAX_SAFE_INTEGER, 0),
      fps: 24,
      bitDepth: Number(p.bitDepth) === 10 ? 10 : 8,
      sampler,
      scheduler,
      denoise: clampNum(p.denoise, 0.1, 1, 1),
      shiftVideo: clampNum(p.shiftVideo, 1, 20, 12),
      shiftAudio: clampNum(p.shiftAudio, 1, 10, 3),
      optEasyCache: p.optEasyCache !== false,
      easyReuse: clampNum(p.easyReuse, 0.01, 0.2, 0.08),
      easyStart: clampNum(p.easyStart, 0.15, 0.6, 0.3),
      easyEnd: clampNum(p.easyEnd, 0.6, 1.0, 0.9),
      optSageAttn: p.optSageAttn !== false,
      lowVramHeadChunks:
        outputRes === "1080p" || outputRes === "720p"
          ? Math.max(8, clampInt(p.lowVramHeadChunks, 4, 32, 8))
          : clampInt(p.lowVramHeadChunks, 1, 32, 4),
      optChunkFfn: p.optChunkFfn !== false,
      chunkFfnChunks:
        outputRes === "1080p" || outputRes === "720p"
          ? Math.max(4, clampInt(p.chunkFfnChunks, 2, 16, 4))
          : clampInt(p.chunkFfnChunks, 1, 16, 2),
      videoFormat: "auto",
      videoCodec: "auto",
    };

    /* 文件路径只从已校验解包的 fileMap 注入，彻底忽略 params 里可能夹带的任意路径 */
    if (fileMap && typeof fileMap === "object") {
      if (mode === "fl2va") {
        if (fileMap.firstImage) clean.firstImage = fileMap.firstImage;
        if (fileMap.lastImage) clean.lastImage = fileMap.lastImage;
      } else {
        const refImages = [];
        const refVideos = [];
        const refAudios = [];
        for (let i = 0; i < 4; i++) if (fileMap["refImage_" + i]) refImages.push(fileMap["refImage_" + i]);
        for (let i = 0; i < 2; i++) if (fileMap["refVideo_" + i]) refVideos.push(fileMap["refVideo_" + i]);
        for (let i = 0; i < 2; i++) if (fileMap["refAudio_" + i]) refAudios.push(fileMap["refAudio_" + i]);
        clean.refImages = refImages;
        clean.refVideos = refVideos;
        clean.refAudios = refAudios;
      }
      if (fileMap.chainVideo) clean.chainVideoPath = fileMap.chainVideo;
    }

    return { ok: true, cleanParams: clean };
  },

  async probeCapability(deps, cfg) {
    try {
      const host = (deps && deps.h3Host) || require("../h3/main-h3.js");
      const st = typeof host.statusForUi === "function" ? await host.statusForUi() : {};
      const installed = !!(st && (st.installed || st.ready || (st.project && st.project.ready)));
      const warm = !!(st && (st.running || st.comfyUp));
      const h3Caps = (cfg && cfg.h3Capabilities && typeof cfg.h3Capabilities === "object") ? cfg.h3Capabilities : {};
      const allow1080p = h3Caps.allow1080p === true;
      const skus = installed ? ["h3:480p:std", "h3:720p:std", "h3:720p:hq"] : [];
      if (installed && allow1080p) skus.push("h3:1080p:std", "h3:1080p:hq");
      const installedWeights = typeof host.getInstalledWeights === "function" ? host.getInstalledWeights() : [];
      const rawAllowed =
        h3Caps.allowedWorkflows && typeof h3Caps.allowedWorkflows === "object" ? h3Caps.allowedWorkflows : {};
      const effectiveAllowed = Object.assign({}, rawAllowed);
      if (Array.isArray(installedWeights) && installedWeights.length > 0) {
        const haveSet = new Set(
          installedWeights
            .map((w) => path.basename(String(w || "").replace(/\\/g, "/")).trim().toLowerCase())
            .filter(Boolean),
        );
        for (const p of h3Community.COMMUNITY_PRESETS || []) {
          const reqs = Array.isArray(p.requiredModels) ? p.requiredModels : [];
          if (!reqs.length) continue;
          const miss = reqs.some(
            (m) => !haveSet.has(path.basename(String(m || "").replace(/\\/g, "/")).trim().toLowerCase()),
          );
          if (miss) effectiveAllowed[p.id] = false;
        }
      }
      return {
        installed,
        warm,
        allow1080p,
        allowedWorkflows: effectiveAllowed,
        allow1080pWorkflows: h3Caps.allow1080pWorkflows && typeof h3Caps.allow1080pWorkflows === "object" ? h3Caps.allow1080pWorkflows : {},
        supportsCustomWorkflows: true,
        installedWeights,
        supportedSkus: skus,
      };
    } catch {
      return { installed: false, warm: false, allow1080p: false, supportedSkus: [] };
    }
  },

  async runInSandbox(ctx, deps) {
    const host = (deps && deps.h3Host) || require("../h3/main-h3.js");
    const outDir = path.join(ctx.sandboxDir, "out");
    fs.mkdirSync(outDir, { recursive: true });
    const outPath = path.join(outDir, `h3_${ctx.jobId}.mp4`);

    const runParams = Object.assign({}, ctx.cleanParams, {
      nodeId: "compute_" + ctx.jobId,
      outputDir: outDir,
      outputPath: outPath,
      forceOutputPrefix: ctx.cleanParams.isCustomWorkflow ? `compute_${ctx.jobId}_out` : "",
      sandboxMode: true,
      silentUi: true,
      onProgress: (ev) => {
        if (typeof ctx.onProgress === "function") {
          ctx.onProgress({
            stage: (ev && ev.stage) || "sampling",
            pct: clampInt(ev && ev.pct, 0, 100, 10),
            step: ev && ev.step,
            totalSteps: ev && ev.totalSteps,
            message: (ev && ev.message) || "",
          });
        }
      },
    });

    const onAbort = () => {
      try {
        if (typeof host.cancelGenerate === "function") host.cancelGenerate(runParams.nodeId);
      } catch {}
    };
    if (ctx.signal) ctx.signal.addEventListener("abort", onAbort, { once: true });

    try {
      const r = await host.generateVideo(runParams);
      if (!r || !r.ok || !r.path || !fs.existsSync(r.path)) {
        return {
          ok: false,
          error: (r && r.error) || "h3_generate_failed",
          message: (r && r.message) || "MiniMax-H3 生成失败",
        };
      }
      if (ctx.cleanParams.isCustomWorkflow && Array.isArray(r.outputs) && r.outputs.length) {
        return {
          ok: true,
          outputFiles: r.outputs.filter((o) => o && o.path && fs.existsSync(o.path)).map((o, idx) => ({
            key: String(o.key || "out_" + idx),
            path: o.path,
          })),
          outputMeta: { kind: "comfy_custom", outputs: r.outputs },
        };
      }
      const probe = await probeVideoWithFfprobe(r.path);
      return {
        ok: true,
        outputFiles: [{ key: "video", path: r.path }],
        outputMeta: {
          kind: "video",
          width: probe.available && probe.ok ? probe.width : 0,
          height: probe.available && probe.ok ? probe.height : 0,
          durationSec: probe.available && probe.ok ? probe.durationSec : ctx.cleanParams.duration,
          fps: ctx.cleanParams.fps || 24,
        },
      };
    } finally {
      if (ctx.signal) ctx.signal.removeEventListener("abort", onAbort);
    }
  },

  async verifyOutput(outputFiles, expectedSpec) {
    if (expectedSpec && expectedSpec.isCustomWorkflow) {
      return verifyComfyCustomOutputs(outputFiles);
    }
    const first = Array.isArray(outputFiles) && outputFiles[0];
    const fp = first && (typeof first === "string" ? first : first.path);
    if (!fp || !fs.existsSync(fp)) return { ok: false, reason: "missing_output_video" };
    const hdr = inspectVideoHeader(fp);
    if (!hdr.ok) return hdr;
    const probe = await probeVideoWithFfprobe(fp);
    if (probe.available) {
      if (!probe.ok) return { ok: false, reason: probe.reason || "ffprobe_failed" };
      const wantDur = Number(expectedSpec && expectedSpec.duration);
      if (wantDur > 0 && probe.durationSec > 0 && Math.abs(probe.durationSec - wantDur) > 1.5) {
        return {
          ok: false,
          reason: "duration_mismatch",
          metrics: { expected: wantDur, actual: probe.durationSec },
        };
      }
      return { ok: true, metrics: Object.assign({}, hdr, probe) };
    }
    return { ok: true, metrics: hdr };
  },
};

/* ───────────────────────── 适配器 #2：Qwen Image 2.1 ───────────────────────── */

const QWEN21_TIERS = {
  "2k": {
    "1:1": [2048, 2048],
    "4:3": [2400, 1792],
    "3:4": [1792, 2400],
    "3:2": [2528, 1696],
    "2:3": [1696, 2528],
    "16:9": [2752, 1536],
    "9:16": [1536, 2752],
  },
  "1mp": {
    "1:1": [1024, 1024],
    "4:3": [1152, 896],
    "3:4": [896, 1152],
    "3:2": [1248, 832],
    "2:3": [832, 1248],
    "16:9": [1344, 768],
    "9:16": [768, 1344],
  },
};

const qwen21Adapter = {
  modelId: "qwen-image-local",
  nodeKind: "qwenimage_gen",
  label: "Qwen Image 2.1 出图",
  maxInputBytes: QWEN21_MAX_INPUT_BYTES,

  minFreeVramGb(skuId) {
    return String(skuId || "").includes(":2k:") ? QWEN21_2K_MIN_VRAM_GB : QWEN21_1MP_MIN_VRAM_GB;
  },

  maxRuntimeMs(skuId) {
    if (String(skuId || "").includes(":2k:int8")) return 12 * 60 * 1000;
    if (String(skuId || "").includes(":1mp:int8")) return 8 * 60 * 1000;
    if (String(skuId || "").includes(":2k:turbo")) return 6 * 60 * 1000;
    return 5 * 60 * 1000;
  },

  resolveBilling(rawParams, inputFiles) {
    const p = rawParams || {};
    if (isComfyCustomWorkflowReq(p)) {
      const b = p.budget || (p.customWorkflowGraph ? comfySecurity.estimateGraphBudget(p.customWorkflowGraph) : null);
      const units = Math.max(1, Math.min(20, Number(b && b.units) || 1));
      return { skuId: "qwen21:2k:int8", units, unitLabel: "次", activeAddons: ["customWorkflow"] };
    }
    const variant = String(p.variant || p.precision || "int8").trim().toLowerCase() === "turbo" ? "turbo" : "int8";
    const w = Number(p.width) || 0;
    const h = Number(p.height) || 0;
    let tier = String(p.resTier || "").trim().toLowerCase();
    if (!QWEN21_TIERS[tier]) {
      tier = Math.max(w, h) > 1400 || w * h > 1.6e6 ? "2k" : "1mp";
    }
    const batchCount = clampInt(p.batchCount, 1, 10, 1);
    const keys = new Set((Array.isArray(inputFiles) ? inputFiles : []).map((f) => String(f && f.key)));
    const activeAddons = [];
    if (tier === "2k") activeAddons.push("tier2k");
    if (variant === "int8") activeAddons.push("int8");
    if ((Array.isArray(p.refs) && p.refs.length) || Array.from(keys).some((k) => k.startsWith("ref_"))) {
      activeAddons.push("refImages");
    }
    if (p.maskPath || keys.has("mask")) activeAddons.push("maskInpaint");
    return {
      skuId: `qwen21:${tier}:${variant}`,
      units: batchCount,
      unitLabel: "张",
      activeAddons,
    };
  },

  collectInputFiles(rawParams) {
    const p = rawParams || {};
    if (isComfyCustomWorkflowReq(p) || hasBareCustomWorkflowId(p)) {
      return collectComfyCustomInputFiles(p, QWEN21_MAX_INPUT_BYTES);
    }
    const files = [];
    const refs = Array.isArray(p.refs) ? p.refs.slice(0, 6) : [];
    refs.forEach((fp, i) => {
      const s = String(fp || "").trim();
      if (s && fs.existsSync(s)) files.push({ key: "ref_" + i, path: s, maxBytes: 10 * 1024 * 1024 });
    });
    const mp = String(p.maskPath || "").trim();
    if (mp && fs.existsSync(mp)) files.push({ key: "mask", path: mp, maxBytes: 10 * 1024 * 1024 });
    return { ok: true, files };
  },

  sanitizeParams(rawParams, fileMap, securityCtx) {
    const p = rawParams || {};
    if (hasBareCustomWorkflowId(p)) {
      return { ok: false, error: "REMOTE_CUSTOM_WORKFLOW_FORBIDDEN", message: "算力共享安全策略禁止直接透传未校验的自定义工作流 ID" };
    }
    if (isComfyCustomWorkflowReq(p)) {
      return sanitizeComfyCustomParams(p, fileMap, securityCtx, { defaultOutputKind: "image", modelId: "qwen-image-local" });
    }
    const prompt = String(p.prompt || "").trim();
    if (!prompt) return { ok: false, error: "MISSING_PROMPT", message: "提示词不能为空" };
    if (prompt.length > 4000) return { ok: false, error: "PROMPT_TOO_LONG", message: "提示词超过 4000 字符上限" };
    const negative = String(p.negative || "").trim().slice(0, 2000);

    const variant = String(p.variant || p.precision || "int8").trim().toLowerCase() === "turbo" ? "turbo" : "int8";
    const tier = QWEN21_TIERS[String(p.resTier || "").toLowerCase()]
      ? String(p.resTier).toLowerCase()
      : Math.max(Number(p.width) || 0, Number(p.height) || 0) > 1400
        ? "2k"
        : "1mp";
    const ratioBucket = QWEN21_TIERS[tier][String(p.ratioBucket || "")] ? String(p.ratioBucket) : "1:1";
    const defaultWh = QWEN21_TIERS[tier][ratioBucket];

    const hasMask = !!(fileMap && fileMap.mask);
    const width = align32(p.width, 256, 3072, defaultWh[0]);
    const height = align32(p.height, 256, 3072, defaultWh[1]);
    if (width * height > 4.3e6) {
      return {
        ok: false,
        error: "VRAM_UNSAFE_COMBINATION",
        message: `Qwen Image 2.1 算力共享安全上限为 2K（≤4.3 MP，如 2752×1536 / 2048×2048），当前 ${width}×${height} 易触发 24G 爆显存卡死`,
      };
    }
    const reqRefsCount = fileMap
      ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].filter((i) => !!fileMap["ref_" + i]).length
      : Array.isArray(p.refs) ? p.refs.length : 0;
    const maxSafeRefs = tier === "2k" ? 4 : 6;
    if (reqRefsCount > maxSafeRefs) {
      return {
        ok: false,
        error: "VRAM_UNSAFE_COMBINATION",
        message: `Qwen Image 2.1（${tier === "2k" ? "2K 档" : "1MP 档"}）参考图上限为 ${maxSafeRefs} 张，过多参考图易超出 24G KV 显存`,
      };
    }

    const steps = variant === "turbo" ? 8 : clampInt(p.steps, 1, 50, 40);
    const cfg = clampNum(p.cfg, 0, 10, 1);
    const denoise = clampNum(p.denoise, 0.05, 1, 1);
    const seed = clampInt(p.seed, 0, Number.MAX_SAFE_INTEGER, 0);
    const batchCount = 1;

    /* 禁止参数中残留任意文件系统路径 */
    if (looksLikePathTraversal(p.outputDir) || looksLikePathTraversal(p.maskPath)) {
      /* 解包后不采用原始 maskPath/outputDir，直接忽略并强制由沙箱提供 */
    }

    const clean = {
      prompt,
      negative,
      precision: variant,
      variant,
      resTier: tier,
      ratioBucket,
      width,
      height,
      steps,
      cfg,
      denoise,
      seed,
      batchCount,
    };

    if (fileMap && typeof fileMap === "object") {
      const refs = [];
      for (let i = 0; i < 6; i++) if (fileMap["ref_" + i]) refs.push(fileMap["ref_" + i]);
      clean.refs = refs;
      if (fileMap.mask) clean.maskPath = fileMap.mask;
    }

    return { ok: true, cleanParams: clean };
  },

  async probeCapability(deps) {
    try {
      const host = (deps && deps.qwenHost) || require("../qwenimage/main-qwenimage.js");
      const st = typeof host.statusForUi === "function" ? await host.statusForUi() : {};
      const installed = !!(st && (st.installed || st.ready));
      const hasTurbo = !!(st && (st.installedTurbo || (st.weights && st.weights.turbo)));
      const warm = !!(st && st.running);
      const skus = [];
      if (installed) {
        skus.push("qwen21:1mp:int8", "qwen21:2k:int8");
        if (hasTurbo) skus.push("qwen21:1mp:turbo", "qwen21:2k:turbo");
      }
      return {
        installed,
        warm,
        supportsCustomWorkflows: true,
        installedWeights: typeof host.getInstalledWeights === "function" ? host.getInstalledWeights() : [],
        supportedSkus: skus,
      };
    } catch {
      return { installed: false, warm: false, supportedSkus: [] };
    }
  },

  async runInSandbox(ctx, deps) {
    const host = (deps && deps.qwenHost) || require("../qwenimage/main-qwenimage.js");
    const outDir = path.join(ctx.sandboxDir, "out");
    fs.mkdirSync(outDir, { recursive: true });

    const runParams = Object.assign({}, ctx.cleanParams, {
      nodeId: "compute_" + ctx.jobId,
      outputDir: outDir,
      forceOutputPrefix: ctx.cleanParams.isCustomWorkflow ? `compute_${ctx.jobId}_out` : "",
      sandboxMode: true,
      silentUi: true,
      onProgress: (ev) => {
        if (typeof ctx.onProgress === "function") {
          ctx.onProgress({
            stage: (ev && ev.step) || "sampling",
            pct: clampInt(ev && ev.pct, 0, 100, 15),
            step: ev && ev.stepNum,
            totalSteps: ev && ev.totalSteps,
            message: (ev && ev.message) || "",
          });
        }
      },
    });

    const onAbort = () => {
      try {
        if (typeof host.cancelGenerate === "function") host.cancelGenerate();
      } catch {}
    };
    if (ctx.signal) ctx.signal.addEventListener("abort", onAbort, { once: true });

    try {
      const r = await host.generate(runParams);
      if (!r || !r.ok || !r.path || !fs.existsSync(r.path)) {
        return {
          ok: false,
          error: (r && r.error) || "qwen21_generate_failed",
          message: (r && r.message) || "Qwen Image 2.1 生成失败",
        };
      }
      if (ctx.cleanParams.isCustomWorkflow && Array.isArray(r.outputs) && r.outputs.length) {
        return {
          ok: true,
          outputFiles: r.outputs.filter((o) => o && o.path && fs.existsSync(o.path)).map((o, idx) => ({
            key: String(o.key || "out_" + idx),
            path: o.path,
          })),
          outputMeta: { kind: "comfy_custom", outputs: r.outputs },
        };
      }
      const hdr = inspectPngHeader(r.path);
      return {
        ok: true,
        outputFiles: [{ key: "image", path: r.path }],
        outputMeta: {
          kind: "image",
          width: hdr.ok ? hdr.width : ctx.cleanParams.width,
          height: hdr.ok ? hdr.height : ctx.cleanParams.height,
        },
      };
    } finally {
      if (ctx.signal) ctx.signal.removeEventListener("abort", onAbort);
    }
  },

  async verifyOutput(outputFiles, expectedSpec) {
    if (expectedSpec && expectedSpec.isCustomWorkflow) {
      return verifyComfyCustomOutputs(outputFiles);
    }
    const first = Array.isArray(outputFiles) && outputFiles[0];
    const fp = first && (typeof first === "string" ? first : first.path);
    if (!fp || !fs.existsSync(fp)) return { ok: false, reason: "missing_output_image" };
    const hdr = inspectPngHeader(fp);
    if (!hdr.ok) return hdr;
    const wantW = Number(expectedSpec && expectedSpec.width);
    const wantH = Number(expectedSpec && expectedSpec.height);
    if (wantW > 0 && wantH > 0 && (hdr.width !== wantW || hdr.height !== wantH)) {
      return {
        ok: false,
        reason: "dimensions_mismatch",
        metrics: { expected: [wantW, wantH], actual: [hdr.width, hdr.height] },
      };
    }
    return { ok: true, metrics: hdr };
  },
};

/** 纯 Node 音频容器头校验（WAV / FLAC / MP3 / OGG / M4A）。 */
function inspectAudioHeader(filePath) {
  const st = fs.statSync(filePath);
  if (st.size < 1024) return { ok: false, reason: "audio_too_small", size: st.size };
  const fd = fs.openSync(filePath, "r");
  try {
    const head = Buffer.alloc(16);
    fs.readSync(fd, head, 0, 16, 0);
    const ascii4 = head.subarray(0, 4).toString("ascii");
    const isWav = ascii4 === "RIFF" && head.subarray(8, 12).toString("ascii") === "WAVE";
    const isFlac = ascii4 === "fLaC";
    const isOgg = ascii4 === "OggS";
    const isId3 = head.subarray(0, 3).toString("ascii") === "ID3";
    const isMp3Sync = head[0] === 0xff && (head[1] & 0xe0) === 0xe0;
    const isM4a = head.subarray(4, 8).toString("ascii") === "ftyp";
    if (!isWav && !isFlac && !isOgg && !isId3 && !isMp3Sync && !isM4a) {
      return { ok: false, reason: "audio_bad_container_header", size: st.size };
    }
    return { ok: true, size: st.size };
  } finally {
    try { fs.closeSync(fd); } catch {}
  }
}

/* ───────────────────────── 适配器 #3：Breeze TTS 2 ───────────────────────── */

const BREEZE_FORMATS = new Set(["wav", "flac", "mp3"]);
const BREEZE_MODES = new Set(["auto", "clone", "design", "direction"]);
const BREEZE_PURPOSES = new Set(["voice_design", "node_synth", "audition", "app"]);

const breezeAdapter = {
  modelId: "breeze-tts-local",
  nodeKind: "breeze_gen",
  label: "Breeze TTS 2 语音合成",
  maxInputBytes: BREEZE_MAX_INPUT_BYTES,

  minFreeVramGb() {
    return BREEZE_MIN_FREE_VRAM_GB;
  },

  maxRuntimeMs() {
    return 15 * 60 * 1000;
  },

  resolveBilling(rawParams, inputFiles) {
    const p = rawParams || {};
    const text = String(p.text || "").trim();
    const chars = Math.max(1, text.length);
    const units = Math.round((chars / 1000) * 1e4) / 1e4; // 按千字精确折算
    const keys = new Set((Array.isArray(inputFiles) ? inputFiles : []).map((f) => String(f && f.key)));
    const activeAddons = [];
    if (normalizeLocalFilePath(p.refAudio || p.ref_audio_path) || keys.has("refAudio")) {
      activeAddons.push("voiceClone");
    }
    return { skuId: "breeze:tts", units, unitLabel: "千字", chars, activeAddons };
  },

  collectInputFiles(rawParams) {
    const p = rawParams || {};
    if (p._resolveError) {
      return { ok: false, error: String(p._resolveError), message: String(p._resolveMessage || p._resolveError) };
    }
    const files = [];
    const ra = normalizeLocalFilePath(p.refAudio || p.ref_audio_path);
    if (ra) {
      if (!fs.existsSync(ra)) {
        return { ok: false, error: "REF_AUDIO_NOT_FOUND", message: "参考音频文件不存在：" + ra };
      }
      files.push({ key: "refAudio", path: ra, maxBytes: 30 * 1024 * 1024 });
    }
    return { ok: true, files };
  },

  sanitizeParams(rawParams, fileMap) {
    const p = rawParams || {};
    if (p._resolveError) {
      return { ok: false, error: String(p._resolveError), message: String(p._resolveMessage || p._resolveError) };
    }
    const text = String(p.text || "").trim();
    if (!text) return { ok: false, error: "MISSING_TEXT", message: "语音合成文本不能为空" };
    if (text.length > 5000) return { ok: false, error: "TEXT_TOO_LONG", message: "算力共享单次合成文本上限 5000 字（防超长任务占用 Host）" };
    let mode = BREEZE_MODES.has(String(p.mode || "")) ? String(p.mode) : "auto";
    const fmt = BREEZE_FORMATS.has(String(p.response_format || "").toLowerCase())
      ? String(p.response_format).toLowerCase()
      : "wav";
    const instruction = String(p.instruction || "").trim().slice(0, 1000);
    const refText = String(p.refText || p.ref_text || "").trim().slice(0, 1000);
    const hasRef = !!(fileMap && fileMap.refAudio) || (!fileMap && !!normalizeLocalFilePath(p.refAudio || p.ref_audio_path));

    if (hasRef && !refText) {
      return { ok: false, error: "ref_text_required", message: "参考音频必须与参考文本成对提供" };
    }
    if (!hasRef && refText) {
      return { ok: false, error: "ref_audio_required", message: "提供了参考文本但缺少参考音频" };
    }
    if (mode === "design" && hasRef) {
      return { ok: false, error: "mode_conflict", message: "音色设计模式不使用参考音频，请改用音色导演或清掉参考音频" };
    }
    if (mode === "direction" && !instruction) {
      if (hasRef) mode = "clone";
      else return { ok: false, error: "instruction_required", message: "音色导演模式需要提供指令" };
    }
    if (mode === "clone" && !hasRef) {
      return { ok: false, error: "ref_audio_required", message: "音色克隆模式需要参考音频" };
    }

    /* Breeze 引擎的 tts_plain / ref_clone_tata 模板无负向提示词，instruction 为空或 clone 时仅支持 cfg_scale=1.0（否则 HTTP 500） */
    const rawCfg = clampNum(p.cfgScale, 0.5, 10, instruction ? 2.0 : 1.0);
    const cfgScale = mode === "clone" || !instruction ? 1.0 : rawCfg;
    const speed = clampNum(p.speed, 0.25, 4.0, 1.0);
    const purpose = BREEZE_PURPOSES.has(String(p.purpose || "")) ? String(p.purpose) : "";
    const clean = {
      text,
      mode,
      instruction,
      refText,
      cfgScale,
      speed,
      seed: clampInt(p.seed, 0, Number.MAX_SAFE_INTEGER, 1),
      response_format: fmt,
    };
    if (purpose) clean.purpose = purpose;
    if (fileMap && fileMap.refAudio) clean.refAudio = fileMap.refAudio;
    return { ok: true, cleanParams: clean };
  },

  async probeCapability(deps) {
    try {
      const host = (deps && deps.breezeHost) || require("../breeze/main-breeze.js");
      const st = typeof host.statusForUi === "function" ? await host.statusForUi() : {};
      const installed = !!(st && (st.installed || st.ready || (st.project && st.project.ready)));
      /* 仅当推理引擎 (:8773) 实际驻留显存时才算 warm；仅跑管理服务 (:8772) 占 0G 显存，不算 warm */
      const warm = !!(
        st &&
        (st.engineRunning || (st.apiStatus && st.apiStatus.engine && (st.apiStatus.engine.up || st.apiStatus.engine.running)))
      );
      return { installed, warm, supportedSkus: installed ? ["breeze:tts"] : [] };
    } catch {
      return { installed: false, warm: false, supportedSkus: [] };
    }
  },

  async runInSandbox(ctx, deps) {
    const host = (deps && deps.breezeHost) || require("../breeze/main-breeze.js");
    const outDir = path.join(ctx.sandboxDir, "out");
    fs.mkdirSync(outDir, { recursive: true });
    const ext = ctx.cleanParams.response_format || "wav";
    const outPath = path.join(outDir, `breeze_${ctx.jobId}.${ext}`);

    const onAbort = () => {
      try { if (typeof host.cancelBreezeRuns === "function") host.cancelBreezeRuns("compute_cancel"); } catch {}
    };
    if (ctx.signal) ctx.signal.addEventListener("abort", onAbort, { once: true });

    try {
      if (typeof ctx.onProgress === "function") ctx.onProgress({ stage: "sampling", pct: 35, message: "Breeze 正在合成语音…" });
      const r = await host.generateBreezeFile(
        Object.assign({}, ctx.cleanParams, {
          nodeId: "compute_" + ctx.jobId,
          outputPath: outPath,
          sandboxMode: true,
          silentUi: true,
        }),
      );
      if (!r || !r.ok || !r.path || !fs.existsSync(r.path)) {
        let msg = String((r && (r.message || r.error)) || "").trim();
        if (msg.startsWith("{")) {
          try {
            const j = JSON.parse(msg);
            const d = j && (j.detail || j.error || j.message);
            if (d && typeof d === "object") msg = String(d.message || d.code || msg);
            else if (typeof d === "string" && d) msg = d;
          } catch {}
        }
        return { ok: false, error: (r && r.error) || "breeze_failed", message: msg || "Breeze 语音合成失败" };
      }
      return {
        ok: true,
        outputFiles: [{ key: "audio", path: r.path }],
        outputMeta: {
          kind: "audio",
          format: ext,
          mode: String(r.mode || ctx.cleanParams.mode || ""),
          durationSec: Number(r.durationSec) || 0,
        },
      };
    } finally {
      if (ctx.signal) ctx.signal.removeEventListener("abort", onAbort);
    }
  },

  async verifyOutput(outputFiles) {
    const first = Array.isArray(outputFiles) && outputFiles[0];
    const fp = first && (typeof first === "string" ? first : first.path);
    if (!fp || !fs.existsSync(fp)) return { ok: false, reason: "missing_output_audio" };
    return inspectAudioHeader(fp);
  },
};

/* ───────────────────────── 适配器 #4：YuE2 本地音乐 ───────────────────────── */

const YUE_COTS = new Set(["full", "melody", "off"]);

const yue2Adapter = {
  modelId: "yue2-local",
  nodeKind: "yue_gen",
  label: "YuE2 音乐生成",
  maxInputBytes: YUE2_MAX_INPUT_BYTES,

  minFreeVramGb() {
    return YUE2_MIN_FREE_VRAM_GB;
  },

  maxRuntimeMs() {
    return 30 * 60 * 1000;
  },

  resolveBilling(rawParams) {
    const p = rawParams || {};
    const cot = YUE_COTS.has(String(p.cot || "")) ? String(p.cot) : "full";
    const durRaw = Number(p.audioDuration != null ? p.audioDuration : p.duration);
    const durSec = Number.isFinite(durRaw) && durRaw > 0 ? clampInt(durRaw, 10, 360, 60) : 60;
    const units = Math.round((durSec / 60) * 1e4) / 1e4; // 按分钟精确折算（60 秒 = 1 分钟）
    const activeAddons = [];
    if (cot === "full") activeAddons.push("cotFull");
    if (cot !== "off" && String(p.abc || "").trim()) activeAddons.push("abcMelody");
    return { skuId: "yue2:music", units, unitLabel: "分钟", durationSec: durSec, activeAddons };
  },

  collectInputFiles() {
    return { ok: true, files: [] };
  },

  sanitizeParams(rawParams) {
    const p = rawParams || {};
    const prompt = String(p.prompt || "").trim();
    const lyrics = String(p.lyrics || "").trim();
    if (!prompt && !lyrics) return { ok: false, error: "MISSING_PROMPT", message: "风格描述与歌词不能同时为空" };
    if (prompt.length > 4000 || lyrics.length > 8000) {
      return { ok: false, error: "PROMPT_TOO_LONG", message: "风格或歌词超过长度上限" };
    }
    const cot = YUE_COTS.has(String(p.cot || "")) ? String(p.cot) : "full";
    const durRaw = Number(p.audioDuration != null ? p.audioDuration : p.duration);
    const durSec = Number.isFinite(durRaw) && durRaw > 0 ? clampInt(durRaw, 10, 360, 60) : 60;
    const cfg = Number(p.cfgScale);
    const odeRaw = Math.round(Number(p.odeSteps));
    const tempRaw = Number(p.temperature);
    const topPRaw = Number(p.topP);
    const topKRaw = Math.round(Number(p.topK));
    const repRaw = Number(p.repetitionPenalty);
    return {
      ok: true,
      cleanParams: {
        prompt,
        lyrics,
        abc: cot === "off" ? "" : String(p.abc || "").trim().slice(0, 4000),
        cot,
        cfgScale: Number.isFinite(cfg) && cfg > 0 ? Math.min(20, Math.max(0.1, cfg)) : 0,
        odeSteps: Number.isFinite(odeRaw) && odeRaw > 0 ? clampInt(odeRaw, 4, 64, 32) : 0,
        temperature: Number.isFinite(tempRaw) && tempRaw > 0 ? Math.min(2, Math.max(0.1, tempRaw)) : 0,
        topP: Number.isFinite(topPRaw) && topPRaw > 0 ? Math.min(1, Math.max(0.1, topPRaw)) : 0,
        topK: Number.isFinite(topKRaw) && topKRaw > 0 ? clampInt(topKRaw, 1, 500, 100) : 0,
        repetitionPenalty: Number.isFinite(repRaw) && repRaw >= 1 ? Math.min(2, Math.max(1, repRaw)) : 0,
        duration: durSec,
        audioDuration: durSec,
        seed: clampInt(p.seed, 0, Number.MAX_SAFE_INTEGER, 0),
        /* 算力共享 24G 安全策略强制开启 offload（实测峰值 ~12.8 GB，防关闭后 OOM） */
        offload: true,
      },
    };
  },

  async probeCapability(deps) {
    try {
      const host = (deps && deps.yueHost) || require("../yue/main-yue.js");
      const st = typeof host.statusForUi === "function" ? await host.statusForUi() : {};
      const installed = !!(st && (st.installed || st.ready || (st.project && st.project.ready))) && isInstallPythonHealthy(st && st.installDir);
      const warm = !!(st && (st.running || st.gradioUp));
      return { installed, warm, supportedSkus: installed ? ["yue2:music"] : [] };
    } catch {
      return { installed: false, warm: false, supportedSkus: [] };
    }
  },

  async runInSandbox(ctx, deps) {
    const host = (deps && deps.yueHost) || require("../yue/main-yue.js");
    const outDir = path.join(ctx.sandboxDir, "out");
    fs.mkdirSync(outDir, { recursive: true });

    const onAbort = () => {
      try { if (typeof host.cancelGenerate === "function") host.cancelGenerate("compute_" + ctx.jobId); } catch {}
    };
    if (ctx.signal) ctx.signal.addEventListener("abort", onAbort, { once: true });

    try {
      if (typeof ctx.onProgress === "function") ctx.onProgress({ stage: "sampling", pct: 25, message: "YuE2 正在编曲合成…" });
      const r = await host.generateYue(
        Object.assign({}, ctx.cleanParams, {
          nodeId: "compute_" + ctx.jobId,
          outputDir: outDir,
          filename: `yue2_${ctx.jobId}.wav`,
          sandboxMode: true,
          silentUi: true,
        }),
      );
      if (!r || !r.ok || !r.path || !fs.existsSync(r.path)) {
        return { ok: false, error: (r && r.error) || "yue2_failed", message: (r && r.message) || "YuE2 音乐生成失败" };
      }
      return {
        ok: true,
        outputFiles: [{ key: "audio", path: r.path }],
        outputMeta: { kind: "audio", format: path.extname(r.path).slice(1) || "mp3" },
      };
    } finally {
      if (ctx.signal) ctx.signal.removeEventListener("abort", onAbort);
    }
  },

  async verifyOutput(outputFiles) {
    const first = Array.isArray(outputFiles) && outputFiles[0];
    const fp = first && (typeof first === "string" ? first : first.path);
    if (!fp || !fs.existsSync(fp)) return { ok: false, reason: "missing_output_audio" };
    return inspectAudioHeader(fp);
  },
};

/* ───────────────────────── 适配器 #5：FLUX 3 Image Klein 5.6B ───────────────────────── */

const flux3kleinAdapter = {
  modelId: "flux3-klein-local",
  nodeKind: "flux3klein_gen",
  label: "FLUX 3 Image Klein 出图",
  maxInputBytes: FLUX3KLEIN_MAX_INPUT_BYTES,

  minFreeVramGb(skuId) {
    return String(skuId || "").includes(":bf16") ? FLUX3KLEIN_BF16_MIN_VRAM_GB : FLUX3KLEIN_INT8_MIN_VRAM_GB;
  },

  maxRuntimeMs() {
    return 10 * 60 * 1000;
  },

  resolveBilling(rawParams, inputFiles) {
    const p = rawParams || {};
    if (isComfyCustomWorkflowReq(p)) {
      const b = p.budget || (p.customWorkflowGraph ? comfySecurity.estimateGraphBudget(p.customWorkflowGraph) : null);
      const units = Math.max(1, Math.min(20, Number(b && b.units) || 1));
      return { skuId: "flux3klein:int8", units, unitLabel: "次", activeAddons: ["customWorkflow"] };
    }
    const precision = String(p.precision || "int8").trim().toLowerCase() === "bf16" ? "bf16" : "int8";
    const width = align16(p.width, 256, 2048, 1024);
    const height = align16(p.height, 256, 2048, 1024);
    const keys = new Set((Array.isArray(inputFiles) ? inputFiles : []).map((f) => String(f && f.key)));
    const activeAddons = [];
    if (width * height > 1.5e6) activeAddons.push("tier2k");
    if (precision === "bf16") activeAddons.push("bf16");
    if ((Array.isArray(p.refs) && p.refs.length) || Array.from(keys).some((k) => k.startsWith("ref_"))) {
      activeAddons.push("refImages");
    }
    if (p.maskPath || keys.has("mask")) activeAddons.push("maskInpaint");
    return { skuId: `flux3klein:${precision}`, units: 1, unitLabel: "张", activeAddons };
  },

  collectInputFiles(rawParams) {
    const p = rawParams || {};
    if (isComfyCustomWorkflowReq(p) || hasBareCustomWorkflowId(p)) {
      return collectComfyCustomInputFiles(p, FLUX3KLEIN_MAX_INPUT_BYTES);
    }
    const files = [];
    const refs = Array.isArray(p.refs) ? p.refs.slice(0, 5) : [];
    refs.forEach((fp, i) => {
      const s = String(fp || "").trim();
      if (s && fs.existsSync(s)) files.push({ key: "ref_" + i, path: s, maxBytes: 10 * 1024 * 1024 });
    });
    const mp = String(p.maskPath || "").trim();
    if (mp && fs.existsSync(mp)) files.push({ key: "mask", path: mp, maxBytes: 10 * 1024 * 1024 });
    return { ok: true, files };
  },

  sanitizeParams(rawParams, fileMap, securityCtx) {
    const p = rawParams || {};
    if (hasBareCustomWorkflowId(p)) {
      return { ok: false, error: "REMOTE_CUSTOM_WORKFLOW_FORBIDDEN", message: "算力共享安全策略禁止直接透传未校验的自定义工作流 ID" };
    }
    if (isComfyCustomWorkflowReq(p)) {
      return sanitizeComfyCustomParams(p, fileMap, securityCtx, { defaultOutputKind: "image", modelId: "flux3-klein-local" });
    }
    const prompt = String(p.prompt || "").trim();
    if (!prompt) return { ok: false, error: "MISSING_PROMPT", message: "提示词不能为空" };
    if (prompt.length > 4000) return { ok: false, error: "PROMPT_TOO_LONG", message: "提示词超过 4000 字符上限" };
    const precision = String(p.precision || "int8").trim().toLowerCase() === "bf16" ? "bf16" : "int8";
    const width = align16(p.width, 256, 2048, 1024);
    const height = align16(p.height, 256, 2048, 1024);
    if (width * height > 2.2e6 || Math.max(width, height) > 1920) {
      return {
        ok: false,
        error: "VRAM_UNSAFE_COMBINATION",
        message: `FLUX 3 Klein 在 24G 显存下已禁用 2048×2048 等高危尺寸（4.2 MP 实测触发 23GB 爆显存卡死），最高支持 2.1 MP（如 1920×1088 / 1440×1440）`,
      };
    }
    if (precision === "bf16" && width * height > 1.35e6) {
      return {
        ok: false,
        error: "VRAM_UNSAFE_COMBINATION",
        message: `FLUX 3 Klein BF16 全精度仅支持 ≤1.35 MP（如 1024×1024，实测峰值已达 22.3GB），更高分辨率请切换至 INT8`,
      };
    }
    const reqRefsCount = fileMap
      ? [0, 1, 2, 3, 4].filter((i) => !!fileMap["ref_" + i]).length
      : Array.isArray(p.refs) ? p.refs.length : 0;
    const maxSafeRefs = precision === "bf16" ? 2 : 5;
    if (reqRefsCount > maxSafeRefs) {
      return {
        ok: false,
        error: "VRAM_UNSAFE_COMBINATION",
        message: `FLUX 3 Klein（${precision.toUpperCase()}）参考图上限为 ${maxSafeRefs} 张`,
      };
    }
    const clean = {
      prompt,
      negative: String(p.negative || "").trim().slice(0, 2000),
      width,
      height,
      steps: clampInt(p.steps, 1, 40, 16),
      cfg: clampNum(p.cfg, 0, 10, 0),
      seed: clampInt(p.seed, 0, Number.MAX_SAFE_INTEGER, 0),
      precision,
    };
    if (fileMap && typeof fileMap === "object") {
      const refs = [];
      for (let i = 0; i < 5; i++) if (fileMap["ref_" + i]) refs.push(fileMap["ref_" + i]);
      clean.refs = refs;
      if (fileMap.mask) clean.maskPath = fileMap.mask;
    }
    return { ok: true, cleanParams: clean };
  },

  async probeCapability(deps) {
    try {
      const host = (deps && deps.flux3kleinHost) || require("../flux3klein/main-flux3klein.js");
      const st = typeof host.statusForUi === "function" ? await host.statusForUi() : {};
      const installed = !!(st && (st.installed || st.ready));
      const warm = !!(st && st.running);
      const skus = [];
      if (installed) {
        skus.push("flux3klein:int8");
        if (st && st.installedBf16) skus.push("flux3klein:bf16");
      }
      return {
        installed,
        warm,
        supportsCustomWorkflows: true,
        installedWeights: typeof host.getInstalledWeights === "function" ? host.getInstalledWeights() : [],
        supportedSkus: skus,
      };
    } catch {
      return { installed: false, warm: false, supportedSkus: [] };
    }
  },

  async runInSandbox(ctx, deps) {
    const host = (deps && deps.flux3kleinHost) || require("../flux3klein/main-flux3klein.js");
    const outDir = path.join(ctx.sandboxDir, "out");
    fs.mkdirSync(outDir, { recursive: true });

    const onAbort = () => {
      try { if (typeof host.cancelGenerate === "function") host.cancelGenerate(); } catch {}
    };
    if (ctx.signal) ctx.signal.addEventListener("abort", onAbort, { once: true });

    try {
      if (typeof ctx.onProgress === "function") ctx.onProgress({ stage: "sampling", pct: 25, message: "FLUX 3 Klein 正在出图…" });
      const r = await host.generate(
        Object.assign({}, ctx.cleanParams, {
          nodeId: "compute_" + ctx.jobId,
          outputDir: outDir,
          forceOutputPrefix: ctx.cleanParams.isCustomWorkflow ? `compute_${ctx.jobId}_out` : "",
          sandboxMode: true,
          silentUi: true,
        }),
      );
      if (!r || !r.ok || !r.path || !fs.existsSync(r.path)) {
        return { ok: false, error: (r && r.error) || "flux3klein_failed", message: (r && r.message) || "FLUX 3 Image Klein 生成失败" };
      }
      if (ctx.cleanParams.isCustomWorkflow && Array.isArray(r.outputs) && r.outputs.length) {
        return {
          ok: true,
          outputFiles: r.outputs.filter((o) => o && o.path && fs.existsSync(o.path)).map((o, idx) => ({
            key: String(o.key || "out_" + idx),
            path: o.path,
          })),
          outputMeta: { kind: "comfy_custom", outputs: r.outputs },
        };
      }
      const hdr = inspectPngHeader(r.path);
      return {
        ok: true,
        outputFiles: [{ key: "image", path: r.path }],
        outputMeta: {
          kind: "image",
          width: hdr.ok ? hdr.width : ctx.cleanParams.width,
          height: hdr.ok ? hdr.height : ctx.cleanParams.height,
        },
      };
    } finally {
      if (ctx.signal) ctx.signal.removeEventListener("abort", onAbort);
    }
  },

  async verifyOutput(outputFiles, expectedSpec) {
    if (expectedSpec && expectedSpec.isCustomWorkflow) {
      return verifyComfyCustomOutputs(outputFiles);
    }
    const first = Array.isArray(outputFiles) && outputFiles[0];
    const fp = first && (typeof first === "string" ? first : first.path);
    if (!fp || !fs.existsSync(fp)) return { ok: false, reason: "missing_output_image" };
    const hdr = inspectPngHeader(fp);
    if (!hdr.ok) return hdr;
    const wantW = Number(expectedSpec && expectedSpec.width);
    const wantH = Number(expectedSpec && expectedSpec.height);
    if (wantW > 0 && wantH > 0 && (hdr.width !== wantW || hdr.height !== wantH)) {
      return { ok: false, reason: "dimensions_mismatch", metrics: { expected: [wantW, wantH], actual: [hdr.width, hdr.height] } };
    }
    return { ok: true, metrics: hdr };
  },
};

/* ───────────────────────── 适配器 #6：InfiniteTalk 数字人 ───────────────────────── */

const infinitetalkAdapter = {
  modelId: "infinitetalk-local",
  nodeKind: "infinitetalk_gen",
  label: "InfiniteTalk 数字人",
  maxInputBytes: INFINITETALK_MAX_INPUT_BYTES,

  minFreeVramGb() {
    return INFINITETALK_480P_MIN_VRAM_GB;
  },

  maxRuntimeMs() {
    return 45 * 60 * 1000;
  },

  resolveBilling(rawParams, inputFiles) {
    const p = rawParams || {};
    if (isComfyCustomWorkflowReq(p)) {
      const b = p.budget || (p.customWorkflowGraph ? comfySecurity.estimateGraphBudget(p.customWorkflowGraph) : null);
      const units = Math.max(1, Math.min(30, Number(b && b.units) || 5));
      return { skuId: "infinitetalk:i2v:480p", units, unitLabel: "单位", durationSec: units, activeAddons: ["customWorkflow"] };
    }
    const keys = new Set((Array.isArray(inputFiles) ? inputFiles : []).map((f) => String(f && f.key)));
    const mode = String(p.mode || "auto") === "v2v" || (!p.imagePath && (p.videoPath || keys.has("video"))) ? "v2v" : "i2v";
    const audioFile = (Array.isArray(inputFiles) ? inputFiles : []).find((f) => f && f.key === "audio");
    const est = Number(p.audioDurationSec) || estimateAudioDurationSec((audioFile && audioFile.path) || p.audioPath) || 5;
    const units = Math.max(1, Math.round(est * 10) / 10);
    const activeAddons = [];
    if (mode === "v2v") activeAddons.push("v2vMode");
    return { skuId: `infinitetalk:${mode}:480p`, units, unitLabel: "秒", durationSec: units, activeAddons };
  },

  collectInputFiles(rawParams) {
    const p = rawParams || {};
    if (isComfyCustomWorkflowReq(p) || hasBareCustomWorkflowId(p)) {
      return collectComfyCustomInputFiles(p, INFINITETALK_MAX_INPUT_BYTES);
    }
    const files = [];
    const img = String(p.imagePath || "").trim();
    const vid = String(p.videoPath || "").trim();
    const aud = String(p.audioPath || "").trim();
    if (!aud || !fs.existsSync(aud)) {
      return { ok: false, error: "AUDIO_MISSING", message: "InfiniteTalk 需要有效的音频文件" };
    }
    if (!img && !vid) {
      return { ok: false, error: "SOURCE_MISSING", message: "InfiniteTalk 需要人物参考图或源视频" };
    }
    if (vid && fs.existsSync(vid)) files.push({ key: "video", path: vid, maxBytes: 80 * 1024 * 1024 });
    else if (img && fs.existsSync(img)) files.push({ key: "image", path: img, maxBytes: 15 * 1024 * 1024 });
    else return { ok: false, error: "SOURCE_MISSING", message: "参考图或源视频文件不存在" };
    files.push({ key: "audio", path: aud, maxBytes: 25 * 1024 * 1024 });
    return { ok: true, files };
  },

  sanitizeParams(rawParams, fileMap, securityCtx) {
    const p = rawParams || {};
    if (hasBareCustomWorkflowId(p)) {
      return { ok: false, error: "REMOTE_CUSTOM_WORKFLOW_FORBIDDEN", message: "算力共享安全策略禁止直接透传未校验的自定义工作流 ID" };
    }
    if (isComfyCustomWorkflowReq(p)) {
      return sanitizeComfyCustomParams(p, fileMap, securityCtx, { defaultOutputKind: "video", modelId: "infinitetalk-local" });
    }
    const hasVid = (fileMap && fileMap.video) || (!fileMap && String(p.videoPath || "").trim());
    const mode = String(p.mode || "auto") === "v2v" || hasVid ? "v2v" : "i2v";
    const rawRes = String(p.resolution || p.outputRes || "480p").trim().toLowerCase();
    if (rawRes === "720p") {
      return {
        ok: false,
        error: "VRAM_UNSAFE_COMBINATION",
        message: "InfiniteTalk 720p 实测占用 23.65GB+ 显存并触发卡死，算力共享 24G 安全模式仅开放 480p 档",
      };
    }
    const estDur = Number(p.audioDurationSec) || estimateAudioDurationSec(p.audioPath) || 0;
    if (estDur > 60) {
      return {
        ok: false,
        error: "VRAM_UNSAFE_COMBINATION",
        message: "InfiniteTalk 算力共享单次音频上限为 60 秒（实测每 5 秒约 129s GPU 时长，超长音频会锁死 Host），请分段处理",
      };
    }
    const clean = {
      mode,
      resolution: "480p",
      steps: clampInt(p.steps, 1, 8, 4),
      seed: clampInt(p.seed, 0, Number.MAX_SAFE_INTEGER, 42),
      prompt: String(p.prompt || "").trim().slice(0, 2000),
      negative: String(p.negative || "").trim().slice(0, 2000),
      audioDurationSec: estDur > 0 ? Math.min(60, Math.round(estDur * 10) / 10) : 0,
    };
    if (fileMap && typeof fileMap === "object") {
      if (fileMap.image) clean.imagePath = fileMap.image;
      if (fileMap.video) clean.videoPath = fileMap.video;
      if (fileMap.audio) clean.audioPath = fileMap.audio;
      if (!clean.audioPath) return { ok: false, error: "AUDIO_MISSING", message: "解包后缺少音频输入" };
      if (!clean.imagePath && !clean.videoPath) return { ok: false, error: "SOURCE_MISSING", message: "解包后缺少人物图或源视频" };
    }
    return { ok: true, cleanParams: clean };
  },

  async probeCapability(deps) {
    try {
      const host = (deps && deps.infinitetalkHost) || require("../infinitetalk/main-infinitetalk.js");
      const st = typeof host.statusForUi === "function" ? await host.statusForUi() : {};
      const installed = !!(st && (st.installed || st.ready));
      const warm = !!(st && st.running);
      return {
        installed,
        warm,
        supportsCustomWorkflows: true,
        installedWeights: typeof host.getInstalledWeights === "function" ? host.getInstalledWeights() : [],
        supportedSkus: installed
          ? ["infinitetalk:i2v:480p", "infinitetalk:v2v:480p"]
          : [],
      };
    } catch {
      return { installed: false, warm: false, supportedSkus: [] };
    }
  },

  async runInSandbox(ctx, deps) {
    const host = (deps && deps.infinitetalkHost) || require("../infinitetalk/main-infinitetalk.js");
    const outDir = path.join(ctx.sandboxDir, "out");
    fs.mkdirSync(outDir, { recursive: true });
    const outPath = path.join(outDir, `infinitetalk_${ctx.jobId}.mp4`);

    const onAbort = () => {
      try { if (typeof host.cancelGenerate === "function") host.cancelGenerate("compute_" + ctx.jobId); } catch {}
    };
    if (ctx.signal) ctx.signal.addEventListener("abort", onAbort, { once: true });

    try {
      if (typeof ctx.onProgress === "function") ctx.onProgress({ stage: "sampling", pct: 20, message: "InfiniteTalk 正在生成数字人视频…" });
      const r = await host.generate(
        Object.assign({}, ctx.cleanParams, {
          nodeId: "compute_" + ctx.jobId,
          outputDir: outDir,
          outputPath: outPath,
          forceOutputPrefix: ctx.cleanParams.isCustomWorkflow ? `compute_${ctx.jobId}_out` : "",
          sandboxMode: true,
          silentUi: true,
        }),
      );
      if (!r || !r.ok || !r.path || !fs.existsSync(r.path)) {
        return { ok: false, error: (r && r.error) || "infinitetalk_failed", message: (r && r.message) || "InfiniteTalk 生成失败" };
      }
      if (ctx.cleanParams.isCustomWorkflow && Array.isArray(r.outputs) && r.outputs.length) {
        return {
          ok: true,
          outputFiles: r.outputs.filter((o) => o && o.path && fs.existsSync(o.path)).map((o, idx) => ({
            key: String(o.key || "out_" + idx),
            path: o.path,
          })),
          outputMeta: { kind: "comfy_custom", outputs: r.outputs },
        };
      }
      const probe = await probeVideoWithFfprobe(r.path);
      return {
        ok: true,
        outputFiles: [{ key: "video", path: r.path }],
        outputMeta: {
          kind: "video",
          width: probe.available && probe.ok ? probe.width : 0,
          height: probe.available && probe.ok ? probe.height : 0,
          durationSec: r.durationSec || (probe.available && probe.ok ? probe.durationSec : 0),
          chunks: Number(r.chunks) || 1,
        },
      };
    } finally {
      if (ctx.signal) ctx.signal.removeEventListener("abort", onAbort);
    }
  },

  async verifyOutput(outputFiles, expectedSpec) {
    if (expectedSpec && expectedSpec.isCustomWorkflow) {
      return verifyComfyCustomOutputs(outputFiles);
    }
    const first = Array.isArray(outputFiles) && outputFiles[0];
    const fp = first && (typeof first === "string" ? first : first.path);
    if (!fp || !fs.existsSync(fp)) return { ok: false, reason: "missing_output_video" };
    const hdr = inspectVideoHeader(fp);
    if (!hdr.ok) return hdr;
    const probe = await probeVideoWithFfprobe(fp);
    if (probe.available && !probe.ok) return { ok: false, reason: probe.reason || "ffprobe_failed" };
    return { ok: true, metrics: probe.available ? Object.assign({}, hdr, probe) : hdr };
  },
};

/* ───────────────────────── 适配器 #7：SoulX-FlashHead Lite 实时数字人 ───────────────────────── */

const soulxflashheadAdapter = {
  modelId: "soulxflashhead-local",
  nodeKind: "soulxflashhead_gen",
  label: "SoulX-FlashHead 实时数字人",
  maxInputBytes: SOULX_MAX_INPUT_BYTES,

  minFreeVramGb() {
    return SOULX_MIN_FREE_VRAM_GB;
  },

  maxRuntimeMs() {
    return 30 * 60 * 1000;
  },

  resolveBilling(rawParams, inputFiles) {
    const p = rawParams || {};
    const steps = clampInt(p.steps, 1, 20, 4);
    const audioFile = (Array.isArray(inputFiles) ? inputFiles : []).find((f) => f && f.key === "audio");
    const est = Number(p.audioDurationSec) || estimateAudioDurationSec((audioFile && audioFile.path) || p.audioPath) || 5;
    const units = Math.max(1, Math.round(est * 10) / 10);
    const activeAddons = [];
    if (steps > 4) activeAddons.push("highSteps");
    return { skuId: "soulxflashhead:lite", units, unitLabel: "秒", durationSec: units, activeAddons };
  },

  collectInputFiles(rawParams) {
    const p = rawParams || {};
    const img = String(p.imagePath || "").trim();
    const aud = String(p.audioPath || "").trim();
    if (!img || !fs.existsSync(img)) return { ok: false, error: "IMAGE_MISSING", message: "SoulX 需要人物参考图" };
    if (!aud || !fs.existsSync(aud)) return { ok: false, error: "AUDIO_MISSING", message: "SoulX 需要驱动音频" };
    return {
      ok: true,
      files: [
        { key: "image", path: img, maxBytes: 15 * 1024 * 1024 },
        { key: "audio", path: aud, maxBytes: 25 * 1024 * 1024 },
      ],
    };
  },

  sanitizeParams(rawParams, fileMap) {
    const p = rawParams || {};
    const estDur = Number(p.audioDurationSec) || estimateAudioDurationSec(p.audioPath) || 0;
    const clean = {
      steps: clampInt(p.steps, 1, 12, 4),
      seed: clampInt(p.seed, 0, Number.MAX_SAFE_INTEGER, 42),
      audioDurationSec: estDur > 0 ? Math.min(180, Math.round(estDur * 10) / 10) : 0,
    };
    if (fileMap && typeof fileMap === "object") {
      if (fileMap.image) clean.imagePath = fileMap.image;
      if (fileMap.audio) clean.audioPath = fileMap.audio;
      if (!clean.imagePath || !clean.audioPath) {
        return { ok: false, error: "MISSING_INPUTS", message: "解包后缺少人物图或音频输入" };
      }
    }
    return { ok: true, cleanParams: clean };
  },

  async probeCapability(deps) {
    try {
      const host = (deps && deps.soulxflashheadHost) || require("../soulxflashhead/main-soulxflashhead.js");
      const st = typeof host.statusForUi === "function" ? await host.statusForUi() : {};
      const installed = !!(st && (st.installed || st.ready));
      const warm = !!(st && st.running);
      return { installed, warm, supportedSkus: installed ? ["soulxflashhead:lite"] : [] };
    } catch {
      return { installed: false, warm: false, supportedSkus: [] };
    }
  },

  async runInSandbox(ctx, deps) {
    const host = (deps && deps.soulxflashheadHost) || require("../soulxflashhead/main-soulxflashhead.js");
    const outDir = path.join(ctx.sandboxDir, "out");
    fs.mkdirSync(outDir, { recursive: true });

    const onAbort = () => {
      try { if (typeof host.cancelGenerate === "function") host.cancelGenerate("compute_" + ctx.jobId); } catch {}
    };
    if (ctx.signal) ctx.signal.addEventListener("abort", onAbort, { once: true });

    try {
      if (typeof ctx.onProgress === "function") ctx.onProgress({ stage: "sampling", pct: 20, message: "SoulX-FlashHead 正在生成实时数字人…" });
      const r = await host.generate(
        Object.assign({}, ctx.cleanParams, {
          nodeId: "compute_" + ctx.jobId,
          outputDir: outDir,
          sandboxMode: true,
          silentUi: true,
        }),
      );
      if (!r || !r.ok || !r.path || !fs.existsSync(r.path)) {
        return { ok: false, error: (r && r.error) || "soulxflashhead_failed", message: (r && r.message) || "SoulX-FlashHead 生成失败" };
      }
      return {
        ok: true,
        outputFiles: [{ key: "video", path: r.path }],
        outputMeta: {
          kind: "video",
          width: r.width || 512,
          height: r.height || 512,
          durationSec: r.durationSec || 0,
          fps: r.fps || 0,
          rtf: r.rtf || 0,
          chunks: r.chunks || 0,
        },
      };
    } finally {
      if (ctx.signal) ctx.signal.removeEventListener("abort", onAbort);
    }
  },

  async verifyOutput(outputFiles) {
    const first = Array.isArray(outputFiles) && outputFiles[0];
    const fp = first && (typeof first === "string" ? first : first.path);
    if (!fp || !fs.existsSync(fp)) return { ok: false, reason: "missing_output_video" };
    const hdr = inspectVideoHeader(fp);
    if (!hdr.ok) return hdr;
    const probe = await probeVideoWithFfprobe(fp);
    if (probe.available && !probe.ok) return { ok: false, reason: probe.reason || "ffprobe_failed" };
    return { ok: true, metrics: probe.available ? Object.assign({}, hdr, probe) : hdr };
  },
};

/* ───────────────────────── 适配器 #8：MOSS-Music 8B 音乐理解 ───────────────────────── */

const mossMusicAdapter = {
  modelId: "moss-music",
  nodeKind: "moss_music",
  label: "MOSS-Music 8B 音乐理解",
  maxInputBytes: MOSS_MAX_INPUT_BYTES,

  minFreeVramGb(skuId) {
    return String(skuId || "").includes(":int8") ? MOSS_INT8_MIN_VRAM_GB : MOSS_INT4_MIN_VRAM_GB;
  },

  maxRuntimeMs() {
    return 20 * 60 * 1000;
  },

  resolveBilling(rawParams) {
    const p = rawParams || {};
    const quant = String(p.quant || "int8").trim().toLowerCase() === "int4" ? "int4" : "int8";
    const longAudio = p.longAudio === true;
    const activeAddons = [];
    if (quant === "int8") activeAddons.push("int8");
    if (longAudio) activeAddons.push("longAudio");
    return { skuId: `mossmusic:${quant}`, units: 1, unitLabel: "次", activeAddons };
  },

  collectInputFiles(rawParams) {
    const p = rawParams || {};
    const aud = String(p.audioPath || p.audio_path || "").trim();
    if (!aud || !fs.existsSync(aud)) {
      return { ok: false, error: "AUDIO_MISSING", message: "MOSS-Music 需要有效的音频/视频文件" };
    }
    return { ok: true, files: [{ key: "audio", path: aud, maxBytes: 85 * 1024 * 1024 }] };
  },

  sanitizeParams(rawParams, fileMap) {
    const p = rawParams || {};
    const quant = String(p.quant || "int8").trim().toLowerCase() === "int4" ? "int4" : "int8";
    const maxNewTokens = [2048, 4096, 8192].includes(Number(p.maxNewTokens)) ? Number(p.maxNewTokens) : 4096;
    const clean = {
      question: String(p.question || p.prompt || "").trim().slice(0, 4000),
      longAudio: p.longAudio === true,
      model: "instruct",
      quant,
      maxNewTokens,
    };
    if (fileMap && typeof fileMap === "object") {
      if (fileMap.audio) clean.audioPath = fileMap.audio;
      if (!clean.audioPath) return { ok: false, error: "AUDIO_MISSING", message: "解包后缺少音频输入" };
    }
    return { ok: true, cleanParams: clean };
  },

  async probeCapability(deps) {
    try {
      const host = (deps && deps.mossMusicHost) || require("../moss-music/main-moss-music.js");
      const st = typeof host.statusForUi === "function" ? await host.statusForUi() : {};
      const installed = !!(st && (st.installed || (st.project && st.project.ready))) && isInstallPythonHealthy(st && st.installDir);
      const warm = !!(st && st.ready);
      return { installed, warm, supportedSkus: installed ? ["mossmusic:int4", "mossmusic:int8"] : [] };
    } catch {
      return { installed: false, warm: false, supportedSkus: [] };
    }
  },

  async runInSandbox(ctx, deps) {
    const host = (deps && deps.mossMusicHost) || require("../moss-music/main-moss-music.js");
    const outDir = path.join(ctx.sandboxDir, "out");
    fs.mkdirSync(outDir, { recursive: true });

    const onAbort = () => {
      try { if (typeof host.cancelGenerate === "function") host.cancelGenerate("compute_" + ctx.jobId); } catch {}
    };
    if (ctx.signal) ctx.signal.addEventListener("abort", onAbort, { once: true });

    try {
      if (typeof ctx.onProgress === "function") ctx.onProgress({ stage: "sampling", pct: 25, message: "MOSS-Music 正在分析音频…" });
      const r = await host.generateMossMusic(
        Object.assign({}, ctx.cleanParams, {
          nodeId: "compute_" + ctx.jobId,
          outputDir: outDir,
          sandboxMode: true,
          silentUi: true,
        }),
      );
      if (!r || !r.ok) {
        return { ok: false, error: (r && r.error) || "mossmusic_failed", message: (r && r.message) || "MOSS-Music 分析失败" };
      }
      const files = r.files || {};
      const outFiles = [];
      for (const k of ["md", "json", "srt"]) {
        if (files[k] && fs.existsSync(files[k])) outFiles.push({ key: k, path: files[k] });
      }
      if (!outFiles.length) {
        const fallbackMd = path.join(outDir, `moss_${ctx.jobId}.md`);
        fs.writeFileSync(fallbackMd, String(r.text || ""), "utf8");
        outFiles.push({ key: "md", path: fallbackMd });
      }
      return {
        ok: true,
        outputFiles: outFiles,
        outputMeta: {
          kind: "moss_music",
          text: String(r.text || ""),
          cues: Array.isArray(r.cues) ? r.cues : [],
          chunks: Array.isArray(r.chunks) ? r.chunks : [],
          durationSeconds: r.durationSeconds,
          longAudio: !!r.longAudio,
          maxNewTokens: r.maxNewTokens,
          autoSplit: !!r.autoSplit,
          truncated: !!r.truncated,
          estimatedTimestamps: !!r.estimatedTimestamps,
          elapsedSeconds: r.elapsedSeconds,
          model: r.model || "instruct",
          quant: r.quant || ctx.cleanParams.quant,
        },
      };
    } finally {
      if (ctx.signal) ctx.signal.removeEventListener("abort", onAbort);
    }
  },

  async verifyOutput(outputFiles) {
    if (!Array.isArray(outputFiles) || !outputFiles.length) return { ok: false, reason: "missing_moss_output" };
    for (const f of outputFiles) {
      const fp = typeof f === "string" ? f : f && f.path;
      if (fp && fs.existsSync(fp) && fs.statSync(fp).size > 2) {
        return { ok: true, metrics: { fileCount: outputFiles.length } };
      }
    }
    return { ok: false, reason: "moss_output_empty" };
  },
};

/* ───────────────────────── 适配器 #9 & #10：视频超分 / 视频补帧 ───────────────────────── */

function buildVideoPostAdapter({ modelId, nodeKind, kind }) {
  const isInterp = kind === "interp";
  const label = isInterp ? "视频补帧（RIFE）" : "视频超分（Real-ESRGAN）";
  return {
    modelId,
    nodeKind,
    label,
    maxInputBytes: VIDEO_POST_MAX_INPUT_BYTES,
    minFreeVramGb() {
      return VIDEO_POST_MIN_FREE_VRAM_GB;
    },
    maxRuntimeMs() {
      return 30 * 60 * 1000;
    },
    resolveBilling(rawParams) {
      const p = rawParams || {};
      const durationSec = clampNum(p.durationSec ?? p.duration, 1, VIDEO_POST_MAX_DURATION_SEC, 5);
      const units = Math.max(1, Math.round(durationSec));
      const srcW = clampInt(p.sourceWidth, 0, 8192, 0);
      const srcH = clampInt(p.sourceHeight, 0, 8192, 0);
      const activeAddons = [];
      if (isInterp) {
        const interp = (p.interp && typeof p.interp === "object" && p.interp) || {};
        const mult = clampInt(interp.multiplier, 2, 4, 2);
        if (mult > 2) activeAddons.push("mult4x");
        if (Math.max(srcW, srcH) > 1280) activeAddons.push("highResInput");
        return { skuId: mult > 2 ? "interp:4x" : "interp:2x", units, unitLabel: "秒", activeAddons };
      }
      const up = (p.upscale && typeof p.upscale === "object" && p.upscale) || {};
      const scale = Number(up.scale) === 4 ? 4 : 2;
      const targetLong = clampInt(up.targetLongSide, 720, 3840, 3840);
      if (scale === 4 || targetLong > 1920) activeAddons.push("scale4x");
      if (Math.max(srcW, srcH) > 1280) activeAddons.push("highResInput");
      return { skuId: scale === 2 ? "upscale:2x" : "upscale:4x", units, unitLabel: "秒", activeAddons };
    },
    collectInputFiles(rawParams) {
      const p = rawParams || {};
      const src = String(p.sourcePath || "").trim();
      if (!src || !fs.existsSync(src)) {
        return { ok: false, error: "MISSING_SOURCE_VIDEO", message: `${label}缺少有效的源视频输入文件` };
      }
      let sz = 0;
      try { sz = fs.statSync(src).size || 0; } catch {}
      if (sz > VIDEO_POST_MAX_INPUT_BYTES) {
        return { ok: false, error: "INPUT_TOO_LARGE", message: `${label}源视频超过 150 MB 传输上限` };
      }
      return { ok: true, files: [{ key: "source_video", path: src, maxBytes: VIDEO_POST_MAX_INPUT_BYTES }] };
    },
    sanitizeParams(rawParams, fileMap) {
      const p = rawParams || {};
      /* 客户端本地的 outputDir / filename 仅用于本机最终落盘，从不转发给提供方，也不放进 cleanParams */
      const durationSec = clampNum(p.durationSec ?? p.duration, 1, VIDEO_POST_MAX_DURATION_SEC, 5);
      const srcW = clampInt(p.sourceWidth, 0, 4096, 0);
      const srcH = clampInt(p.sourceHeight, 0, 4096, 0);
      const clean = {
        kind,
        fps: clampNum(p.fps, 1, 240, 24),
        bitDepth: Number(p.bitDepth) === 10 ? 10 : 8,
        videoFormat: "auto",
        videoCodec: "auto",
        sourceWidth: srcW,
        sourceHeight: srcH,
        durationSec,
      };
      if (isInterp) {
        const rawIn = (p.interp && typeof p.interp === "object" && p.interp) || {};
        const prec = rawIn.precision === "fp16" || rawIn.precision === "fp32" ? rawIn.precision : "";
        clean.interp = {
          multiplier: clampInt(rawIn.multiplier, 2, 4, 2),
          clearCacheEvery: clampInt(rawIn.clearCacheEvery, 1, 8, 2),
          batchSize: clampInt(rawIn.batchSize, 1, 2, 1),
          scaleFactor: clampNum(rawIn.scaleFactor, 0.5, 2.0, 1.0),
          engine: rawIn.engine === "graph" ? "graph" : "stream",
          precision: prec,
          lowVram: rawIn.lowVram !== false,
        };
      } else {
        const rawUp = (p.upscale && typeof p.upscale === "object" && p.upscale) || {};
        const prec = rawUp.precision === "fp16" || rawUp.precision === "fp32" ? rawUp.precision : "";
        const scale = Number(rawUp.scale) === 4 ? 4 : 2;
        const defaultModel = scale === 4 ? "RealESRGAN_x4plus.pth" : "RealESRGAN_x2plus.pth";
        const modelRaw = String(rawUp.model || defaultModel).trim().slice(0, 120);
        if (looksLikePathTraversal(modelRaw) || /[\\/]/.test(modelRaw)) {
          return { ok: false, error: "INVALID_MODEL_NAME", message: "超分模型名非法" };
        }
        clean.upscale = {
          model: modelRaw || defaultModel,
          scale,
          targetLongSide: clampInt(rawUp.targetLongSide, 720, 3840, 3840),
          perBatch: clampInt(rawUp.perBatch, 1, 2, 1),
          batchSize: clampInt(rawUp.batchSize, 0, 16, 0),
          tile: clampInt(rawUp.tile, 0, 2048, 0),
          engine: rawUp.engine === "graph" ? "graph" : "stream",
          precision: prec,
          lowVram: rawUp.lowVram !== false,
        };
      }
      if (fileMap && typeof fileMap === "object") {
        if (!fileMap.source_video || !fs.existsSync(fileMap.source_video)) {
          return { ok: false, error: "MISSING_SOURCE_VIDEO", message: `${label}沙箱源视频缺失` };
        }
        clean.sourcePath = fileMap.source_video;
      }
      return { ok: true, cleanParams: clean };
    },
    async probeCapability(deps) {
      try {
        const host = (deps && deps.h3Host) || require("../h3/main-h3.js");
        const st = typeof host.statusForUi === "function" ? await host.statusForUi() : {};
        const installed = !!(st && (st.installed || st.ready || (st.project && st.project.ready)) && typeof host.postProcessVideo === "function");
        const warm = !!(st && (st.running || st.comfyUp));
        return {
          installed,
          warm,
          supportedSkus: installed ? (isInterp ? ["interp:2x", "interp:4x"] : ["upscale:2x", "upscale:4x"]) : [],
        };
      } catch {
        return { installed: false, warm: false, supportedSkus: [] };
      }
    },
    async runInSandbox(ctx, deps) {
      const host = (deps && deps.h3Host) || require("../h3/main-h3.js");
      if (typeof host.postProcessVideo !== "function") {
        return { ok: false, error: "postprocess_unsupported", message: `提供方宿主不支持${label}` };
      }
      const outDir = path.join(ctx.sandboxDir, "out");
      fs.mkdirSync(outDir, { recursive: true });
      const filename = `${kind}_${ctx.jobId}.mp4`;
      const runParams = Object.assign({}, ctx.cleanParams, {
        nodeId: "compute_" + ctx.jobId,
        kind,
        outputDir: outDir,
        filename,
        sandboxMode: true,
        silentUi: true,
        onProgress: (ev) => {
          if (typeof ctx.onProgress === "function") {
            ctx.onProgress({
              stage: (ev && ev.stage) || "sampling",
              pct: clampInt(ev && ev.pct, 0, 100, 15),
              message: (ev && ev.message) || "",
            });
          }
        },
      });
      const onAbort = () => {
        try {
          if (typeof host.cancelGenerate === "function") host.cancelGenerate(runParams.nodeId);
        } catch {}
      };
      if (ctx.signal) ctx.signal.addEventListener("abort", onAbort, { once: true });
      try {
        const r = await host.postProcessVideo(runParams);
        if (!r || !r.ok || !r.path || !fs.existsSync(r.path)) {
          return {
            ok: false,
            error: (r && r.error) || `${kind}_failed`,
            message: (r && r.message) || `${label}失败`,
          };
        }
        const probe = await probeVideoWithFfprobe(r.path);
        return {
          ok: true,
          outputFiles: [{ key: "video", path: r.path }],
          outputMeta: {
            kind: "video",
            width: probe.available && probe.ok ? probe.width : 0,
            height: probe.available && probe.ok ? probe.height : 0,
            durationSec: probe.available && probe.ok ? probe.durationSec : ctx.cleanParams.durationSec,
            fps: (probe.available && probe.ok && probe.fps) || ctx.cleanParams.fps || 24,
          },
        };
      } finally {
        if (ctx.signal) ctx.signal.removeEventListener("abort", onAbort);
      }
    },
    async verifyOutput(outputFiles) {
      const first = Array.isArray(outputFiles) && outputFiles[0];
      const fp = first && (typeof first === "string" ? first : first.path);
      if (!fp || !fs.existsSync(fp)) return { ok: false, reason: "missing_output_video" };
      const hdr = inspectVideoHeader(fp);
      if (!hdr.ok) return hdr;
      const probe = await probeVideoWithFfprobe(fp);
      if (probe.available && !probe.ok) return { ok: false, reason: probe.reason || "ffprobe_failed" };
      return { ok: true, metrics: Object.assign({}, hdr, probe.available ? probe : {}) };
    },
  };
}

const videoUpscaleAdapter = buildVideoPostAdapter({
  modelId: "video-upscale-local",
  nodeKind: "video_upscale",
  kind: "upscale",
});

const videoInterpAdapter = buildVideoPostAdapter({
  modelId: "video-interp-local",
  nodeKind: "video_interp",
  kind: "interp",
});

/* ───────────────────────── 适配器 #11：Krea 2 图像生成 ───────────────────────── */

const KREA2_TIERS = {
  "1mp": {
    "1:1": [1024, 1024],
    "16:9": [1344, 768],
    "3:2": [1248, 832],
    "4:3": [1152, 896],
    "2:3": [832, 1248],
    "3:4": [896, 1152],
    "9:16": [768, 1344],
  },
  "1.5k": {
    "1:1": [1536, 1536],
    "16:9": [1920, 1088],
    "3:2": [1728, 1152],
    "4:3": [1600, 1200],
    "2:3": [1152, 1728],
    "3:4": [1200, 1600],
    "9:16": [1088, 1920],
  },
};

const krea2Adapter = {
  modelId: "krea2-local",
  nodeKind: "krea2_gen",
  label: "Krea 2 图像生成",
  maxInputBytes: KREA2_MAX_INPUT_BYTES,

  minFreeVramGb(skuId) {
    const s = String(skuId || "");
    return /:raw(?::|$)|:hires(?::|$)/.test(s) ? KREA2_HIRES_RAW_MIN_VRAM_GB : KREA2_TURBO_MIN_VRAM_GB;
  },

  maxRuntimeMs(skuId) {
    const s = String(skuId || "");
    if (/:raw(?::|$)/.test(s)) return 12 * 60 * 1000;
    if (/:hires(?::|$)/.test(s)) return 8 * 60 * 1000;
    return 5 * 60 * 1000;
  },

  resolveBilling(rawParams, inputFiles) {
    const p = rawParams || {};
    if (isComfyCustomWorkflowReq(p)) {
      const b = p.budget || (p.customWorkflowGraph ? comfySecurity.estimateGraphBudget(p.customWorkflowGraph) : null);
      const units = Math.max(1, Math.min(20, Number(b && b.units) || 1));
      return {
        skuId: "krea2:1mp:custom",
        units,
        unitLabel: "张",
        activeAddons: ["customWorkflow"],
        requiredLoras: [],
      };
    }
    const validModes = ["turbo", "hires", "raw", "style_ref"];
    const wfMode = validModes.includes(String(p.workflowMode || "").trim())
      ? String(p.workflowMode).trim()
      : "turbo";
    const w = Number(p.width) || 0;
    const h = Number(p.height) || 0;
    const tier = KREA2_TIERS[String(p.resTier || "").trim().toLowerCase()]
      ? String(p.resTier).trim().toLowerCase()
      : Math.max(w, h) > 1400 || w * h > 1.6e6
        ? "1.5k"
        : "1mp";
    const batchCount = clampInt(p.batchCount, 1, 10, 1);
    const keys = new Set((Array.isArray(inputFiles) ? inputFiles : []).map((f) => String(f && f.key)));
    const hasRefs = (Array.isArray(p.refs) && p.refs.length > 0) || Array.from(keys).some((k) => k.startsWith("ref_"));
    const cleanLoras = Array.isArray(p.loras)
      ? p.loras
          .filter((l) => l && l.enabled !== false && krea2Loras.isSafeLoraFilename(l.name))
          .slice(0, krea2Loras.MAX_LORAS)
      : [];
    const reqSet = new Set(cleanLoras.map((l) => String(l.name).trim()));
    if (wfMode === "style_ref" || hasRefs) {
      reqSet.add(krea2Workflows.STYLE_REF_LORA);
    }

    const activeAddons = [];
    if (wfMode === "hires") activeAddons.push("hires");
    if (wfMode === "raw") activeAddons.push("raw");
    if (wfMode === "style_ref" || hasRefs) activeAddons.push("styleRef");
    if (cleanLoras.length > 0) activeAddons.push("loras");
    if (p.maskPath || keys.has("mask")) activeAddons.push("maskInpaint");

    return {
      skuId: `krea2:${tier}:${wfMode}`,
      units: batchCount,
      unitLabel: "张",
      activeAddons,
      requiredLoras: Array.from(reqSet),
    };
  },

  collectInputFiles(rawParams) {
    const p = rawParams || {};
    if (isComfyCustomWorkflowReq(p) || hasBareCustomWorkflowId(p)) {
      return collectComfyCustomInputFiles(p, KREA2_MAX_INPUT_BYTES);
    }
    const files = [];
    const refs = Array.isArray(p.refs) ? p.refs.slice(0, 3) : [];
    refs.forEach((fp, i) => {
      const s = String(fp || "").trim();
      if (s && fs.existsSync(s)) files.push({ key: "ref_" + i, path: s, maxBytes: 10 * 1024 * 1024 });
    });
    const mp = String(p.maskPath || "").trim();
    if (mp && fs.existsSync(mp)) files.push({ key: "mask", path: mp, maxBytes: 10 * 1024 * 1024 });
    return { ok: true, files };
  },

  sanitizeParams(rawParams, fileMap, securityCtx) {
    const p = rawParams || {};
    if (hasBareCustomWorkflowId(p)) {
      return { ok: false, error: "REMOTE_CUSTOM_WORKFLOW_FORBIDDEN", message: "算力共享安全策略禁止直接透传未校验的自定义工作流 ID" };
    }
    if (isComfyCustomWorkflowReq(p)) {
      return sanitizeComfyCustomParams(p, fileMap, securityCtx, { defaultOutputKind: "image", modelId: "krea2-local" });
    }
    const prompt = String(p.prompt || "").trim();
    if (!prompt) return { ok: false, error: "MISSING_PROMPT", message: "提示词不能为空" };
    if (prompt.length > 4000) return { ok: false, error: "PROMPT_TOO_LONG", message: "提示词超过 4000 字符上限" };
    const negative = String(p.negative || "").trim().slice(0, 2000);

    const validModes = ["turbo", "hires", "raw", "style_ref"];
    const workflowMode = validModes.includes(String(p.workflowMode || "").trim())
      ? String(p.workflowMode).trim()
      : "turbo";
    const validPrecs = ["turbo_int8", "turbo_fp8", "raw_int8", "turbo_bf16"];
    const precision = validPrecs.includes(String(p.precision || "").trim())
      ? String(p.precision).trim()
      : workflowMode === "raw"
        ? "raw_int8"
        : "turbo_int8";

    const tier = KREA2_TIERS[String(p.resTier || "").toLowerCase()]
      ? String(p.resTier).toLowerCase()
      : Math.max(Number(p.width) || 0, Number(p.height) || 0) > 1400
        ? "1.5k"
        : "1mp";
    const ratioBucket = KREA2_TIERS[tier][String(p.ratioBucket || "")] ? String(p.ratioBucket) : "1:1";
    const defaultWh = KREA2_TIERS[tier][ratioBucket];

    const width = align16(p.width, 256, 2048, defaultWh[0]);
    const height = align16(p.height, 256, 2048, defaultWh[1]);
    const hiresScale = workflowMode === "hires" ? clampNum(p.hiresScale, 1.2, 2.0, 1.5) : 1.0;
    const hiresDenoise = clampNum(p.hiresDenoise, 0.2, 0.75, 0.42);
    const hiresSteps = clampInt(p.hiresSteps, 2, 30, 6);
    if (width * height > 3.7e6) {
      return {
        ok: false,
        error: "VRAM_UNSAFE_COMBINATION",
        message: `Krea 2 算力共享安全上限为最终像素 ≤3.7 MP（如 1920×1088 或 1536×1536），当前 ${width}×${height} 易爆显存`,
      };
    }

    const rawLoras = Array.isArray(p.loras) ? p.loras.slice(0, krea2Loras.MAX_LORAS) : [];
    const cleanLoras = [];
    for (const item of rawLoras) {
      if (!item || typeof item !== "object") continue;
      const nm = String(item.name || "").trim();
      if (!nm) continue;
      if (!krea2Loras.isSafeLoraFilename(nm)) {
        return {
          ok: false,
          error: "INVALID_LORA_NAME",
          message: "非法 LoRA 文件名（仅允许根目录安全的 .safetensors 文件名）：" + nm,
        };
      }
      cleanLoras.push({
        name: nm,
        strength: clampNum(item.strength, -2, 2, 0.85),
        enabled: item.enabled !== false,
        autoTrigger: item.autoTrigger !== false,
        triggerWords: String(item.triggerWords || "").trim().slice(0, 300),
      });
    }

    if (securityCtx && Array.isArray(securityCtx.installedLoras)) {
      const avail = new Set(securityCtx.installedLoras.map((x) => String(x || "").trim().toLowerCase()));
      for (const l of cleanLoras) {
        if (l.enabled !== false && !avail.has(l.name.toLowerCase())) {
          return {
            ok: false,
            error: "MISSING_LORA_ON_PROVIDER",
            message: `算力提供方未安装所需 LoRA：${l.name}`,
          };
        }
      }
      const hasRefs =
        (fileMap && [0, 1, 2].some((i) => !!fileMap["ref_" + i])) ||
        (Array.isArray(p.refs) && p.refs.length > 0);
      if ((workflowMode === "style_ref" || hasRefs) && !avail.has(krea2Workflows.STYLE_REF_LORA.toLowerCase())) {
        return {
          ok: false,
          error: "MISSING_LORA_ON_PROVIDER",
          message: `算力提供方未安装风格参考适配器：${krea2Workflows.STYLE_REF_LORA}`,
        };
      }
    }

    const reqRefsCount = fileMap
      ? [0, 1, 2].filter((i) => !!fileMap["ref_" + i]).length
      : Array.isArray(p.refs) ? p.refs.length : 0;
    if (reqRefsCount > 3) {
      return {
        ok: false,
        error: "VRAM_UNSAFE_COMBINATION",
        message: "Krea 2 算力共享参考图上限为 3 张",
      };
    }

    const defaultSteps = workflowMode === "raw" || precision === "raw_int8" ? 40 : 8;
    const defaultCfg = workflowMode === "raw" || precision === "raw_int8" ? 3.8 : 1.0;

    const clean = {
      prompt,
      negative,
      workflowMode,
      precision,
      variant: precision,
      resTier: tier,
      ratioBucket,
      width,
      height,
      steps: clampInt(p.steps, 1, 60, defaultSteps),
      cfg: clampNum(p.cfg, 0, 12, defaultCfg),
      hiresScale,
      hiresDenoise,
      hiresSteps,
      styleRefStrength: clampNum(p.styleRefStrength, 0, 2, 1.0),
      promptEnhance: !!p.promptEnhance,
      loras: cleanLoras,
      seed: clampInt(p.seed, 0, Number.MAX_SAFE_INTEGER, 0),
      batchCount: 1,
    };

    if (fileMap && typeof fileMap === "object") {
      const refs = [];
      for (let i = 0; i < 3; i++) if (fileMap["ref_" + i]) refs.push(fileMap["ref_" + i]);
      clean.refs = refs;
      if (fileMap.mask) clean.maskPath = fileMap.mask;
    }

    return { ok: true, cleanParams: clean };
  },

  async probeCapability(deps) {
    try {
      const host = (deps && deps.krea2Host) || require("../krea2/main-krea2.js");
      const st = typeof host.statusForUi === "function" ? await host.statusForUi() : {};
      const installed = !!(st && (st.installed || st.ready));
      const warm = !!(st && st.running);
      const weightsInfo = typeof host.installedWeightsList === "function" ? host.installedWeightsList() : null;
      const installedWeights =
        typeof host.getInstalledWeights === "function"
          ? host.getInstalledWeights()
          : (weightsInfo && Array.isArray(weightsInfo.flat) ? weightsInfo.flat : []);
      const installedLoras =
        Array.isArray(st && st.installedLoras)
          ? st.installedLoras
          : (weightsInfo && Array.isArray(weightsInfo.loras) ? weightsInfo.loras : []);

      const loraSet = new Set(installedLoras.map((x) => String(x || "").toLowerCase()));
      const weightSet = new Set(installedWeights.map((x) => path.basename(String(x || "")).toLowerCase()));
      const hasRaw = !!(st && st.installedRawInt8) || weightSet.has("krea2_raw_int8_convrot.safetensors");
      const hasStyleRef =
        !!(st && st.installedStyleRef) ||
        loraSet.has(krea2Workflows.STYLE_REF_LORA.toLowerCase()) ||
        weightSet.has(krea2Workflows.STYLE_REF_LORA.toLowerCase());

      const skus = [];
      if (installed) {
        skus.push("krea2:1mp:turbo", "krea2:1.5k:turbo", "krea2:1mp:hires", "krea2:1.5k:hires");
        if (hasStyleRef) skus.push("krea2:1mp:style_ref", "krea2:1.5k:style_ref");
        if (hasRaw) skus.push("krea2:1mp:raw", "krea2:1.5k:raw");
      }
      return {
        installed,
        warm,
        supportsCustomWorkflows: true,
        installedWeights,
        installedLoras,
        supportedSkus: skus,
      };
    } catch {
      return { installed: false, warm: false, supportedSkus: [], installedWeights: [], installedLoras: [] };
    }
  },

  async runInSandbox(ctx, deps) {
    const host = (deps && deps.krea2Host) || require("../krea2/main-krea2.js");
    const outDir = path.join(ctx.sandboxDir, "out");
    fs.mkdirSync(outDir, { recursive: true });

    const runParams = Object.assign({}, ctx.cleanParams, {
      nodeId: "compute_" + ctx.jobId,
      outputDir: outDir,
      forceOutputPrefix: ctx.cleanParams.isCustomWorkflow ? `compute_${ctx.jobId}_out` : "",
      sandboxMode: true,
      silentUi: true,
      onProgress: (ev) => {
        if (typeof ctx.onProgress === "function") {
          ctx.onProgress({
            stage: (ev && ev.step) || "sampling",
            pct: clampInt(ev && ev.pct, 0, 100, 15),
            step: ev && ev.stepNum,
            totalSteps: ev && ev.totalSteps,
            message: (ev && ev.message) || "",
          });
        }
      },
    });

    const onAbort = () => {
      try {
        if (typeof host.cancelGenerate === "function") host.cancelGenerate();
      } catch {}
    };
    if (ctx.signal) ctx.signal.addEventListener("abort", onAbort, { once: true });

    try {
      const r = await host.generate(runParams);
      if (!r || !r.ok || !r.path || !fs.existsSync(r.path)) {
        return {
          ok: false,
          error: (r && r.error) || "krea2_generate_failed",
          message: (r && r.message) || "Krea 2 生成失败",
        };
      }
      if (ctx.cleanParams.isCustomWorkflow && Array.isArray(r.outputs) && r.outputs.length) {
        return {
          ok: true,
          outputFiles: r.outputs.filter((o) => o && o.path && fs.existsSync(o.path)).map((o, idx) => ({
            key: String(o.key || "out_" + idx),
            path: o.path,
          })),
          outputMeta: { kind: "comfy_custom", outputs: r.outputs },
        };
      }
      const hdr = inspectPngHeader(r.path);
      return {
        ok: true,
        outputFiles: [{ key: "image", path: r.path }],
        outputMeta: {
          kind: "image",
          width: hdr.ok ? hdr.width : ctx.cleanParams.width,
          height: hdr.ok ? hdr.height : ctx.cleanParams.height,
        },
      };
    } finally {
      if (ctx.signal) ctx.signal.removeEventListener("abort", onAbort);
    }
  },

  async verifyOutput(outputFiles, expectedSpec) {
    if (expectedSpec && expectedSpec.isCustomWorkflow) {
      return verifyComfyCustomOutputs(outputFiles);
    }
    const first = Array.isArray(outputFiles) && outputFiles[0];
    const fp = first && (typeof first === "string" ? first : first.path);
    if (!fp || !fs.existsSync(fp)) return { ok: false, reason: "missing_output_image" };
    const hdr = inspectPngHeader(fp);
    if (!hdr.ok) return hdr;
    return { ok: true, metrics: hdr };
  },
};

/* ───────────────────────── MOSS Image（moss-image-local） ───────────────────────── */

const MOSSIMAGE_TIERS = {
  "1mp": {
    "1:1": [1024, 1024],
    "16:9": [1344, 768],
    "3:2": [1248, 832],
    "4:3": [1152, 896],
    "2:3": [832, 1248],
    "3:4": [896, 1152],
    "9:16": [768, 1344],
  },
  "1.5k": {
    "1:1": [1536, 1536],
    "16:9": [1920, 1088],
    "3:2": [1728, 1152],
    "4:3": [1600, 1200],
    "2:3": [1152, 1728],
    "3:4": [1200, 1600],
    "9:16": [1088, 1920],
  },
};

const mossimageAdapter = {
  modelId: "moss-image-local",
  nodeKind: "mossimage_gen",
  label: "MOSS Image 图像生成",
  maxInputBytes: MOSSIMAGE_MAX_INPUT_BYTES,

  minFreeVramGb(skuId) {
    const s = String(skuId || "");
    return /:hires(?::|$)|:pro_tsr(?::|$)|:1\.5k(?::|$)/.test(s)
      ? MOSSIMAGE_HIRES_PRO_MIN_VRAM_GB
      : MOSSIMAGE_SFT_MIN_VRAM_GB;
  },

  maxRuntimeMs(skuId) {
    const s = String(skuId || "");
    if (/:hires(?::|$)|:pro_tsr(?::|$)/.test(s)) return 10 * 60 * 1000;
    return 6 * 60 * 1000;
  },

  resolveBilling(rawParams, inputFiles) {
    const p = rawParams || {};
    if (isComfyCustomWorkflowReq(p)) {
      const b = p.budget || (p.customWorkflowGraph ? comfySecurity.estimateGraphBudget(p.customWorkflowGraph) : null);
      const units = Math.max(1, Math.min(20, Number(b && b.units) || 1));
      return {
        skuId: "mossimage:1mp:custom",
        units,
        unitLabel: "张",
        activeAddons: ["customWorkflow"],
        requiredLoras: [],
      };
    }
    const validModes = ["sft", "hires", "pro_tsr", "edit"];
    const keys = new Set((Array.isArray(inputFiles) ? inputFiles : []).map((f) => String(f && f.key)));
    const hasRefs = (Array.isArray(p.refs) && p.refs.length > 0) || Array.from(keys).some((k) => k.startsWith("ref_"));
    const wfMode = validModes.includes(String(p.workflowMode || "").trim())
      ? String(p.workflowMode).trim()
      : hasRefs
        ? "edit"
        : "sft";
    const w = Number(p.width) || 0;
    const h = Number(p.height) || 0;
    const tier = MOSSIMAGE_TIERS[String(p.resTier || "").trim().toLowerCase()]
      ? String(p.resTier).trim().toLowerCase()
      : Math.max(w, h) > 1400 || w * h > 1.6e6
        ? "1.5k"
        : "1mp";
    const batchCount = clampInt(p.batchCount, 1, 10, 1);
    const cleanLoras = Array.isArray(p.loras)
      ? p.loras
          .filter((l) => l && l.enabled !== false && mossimageLoras.isSafeLoraFilename(l.name))
          .slice(0, mossimageLoras.MAX_LORAS)
      : [];
    const reqSet = new Set(cleanLoras.map((l) => String(l.name).trim()));
    if (wfMode === "edit" || hasRefs) {
      reqSet.add(mossimageWorkflows.EDIT_LORA);
    }

    const activeAddons = [];
    if (wfMode === "hires") activeAddons.push("hires");
    if (wfMode === "pro_tsr") activeAddons.push("proTsr");
    if (wfMode === "edit" || hasRefs) activeAddons.push("edit");
    if (cleanLoras.length > 0) activeAddons.push("loras");
    if (p.maskPath || keys.has("mask")) activeAddons.push("maskInpaint");

    return {
      skuId: `mossimage:${tier}:${wfMode}`,
      units: batchCount,
      unitLabel: "张",
      activeAddons,
      requiredLoras: Array.from(reqSet),
    };
  },

  collectInputFiles(rawParams) {
    const p = rawParams || {};
    if (isComfyCustomWorkflowReq(p) || hasBareCustomWorkflowId(p)) {
      return collectComfyCustomInputFiles(p, MOSSIMAGE_MAX_INPUT_BYTES);
    }
    const files = [];
    const refs = Array.isArray(p.refs) ? p.refs.slice(0, 3) : [];
    refs.forEach((fp, i) => {
      const s = String(fp || "").trim();
      if (s && fs.existsSync(s)) files.push({ key: "ref_" + i, path: s, maxBytes: 10 * 1024 * 1024 });
    });
    const mp = String(p.maskPath || "").trim();
    if (mp && fs.existsSync(mp)) files.push({ key: "mask", path: mp, maxBytes: 10 * 1024 * 1024 });
    return { ok: true, files };
  },

  sanitizeParams(rawParams, fileMap, securityCtx) {
    const p = rawParams || {};
    if (hasBareCustomWorkflowId(p)) {
      return { ok: false, error: "REMOTE_CUSTOM_WORKFLOW_FORBIDDEN", message: "算力共享安全策略禁止直接透传未校验的自定义工作流 ID" };
    }
    if (isComfyCustomWorkflowReq(p)) {
      return sanitizeComfyCustomParams(p, fileMap, securityCtx, { defaultOutputKind: "image", modelId: "moss-image-local" });
    }
    const prompt = String(p.prompt || "").trim();
    if (!prompt) return { ok: false, error: "MISSING_PROMPT", message: "提示词不能为空" };
    if (prompt.length > 6000) return { ok: false, error: "PROMPT_TOO_LONG", message: "提示词超过 6000 字符上限" };
    const negative = String(p.negative || "").trim().slice(0, 2000);

    const hasRefs =
      (fileMap && [0, 1, 2].some((i) => !!fileMap["ref_" + i])) ||
      (Array.isArray(p.refs) && p.refs.length > 0);
    const validModes = ["sft", "hires", "pro_tsr", "edit"];
    const workflowMode = validModes.includes(String(p.workflowMode || "").trim())
      ? String(p.workflowMode).trim()
      : hasRefs
        ? "edit"
        : "sft";
    const validPrecs = ["sft_int8", "sft_bf16", "base_int8", "base_bf16"];
    const precision = validPrecs.includes(String(p.precision || "").trim())
      ? String(p.precision).trim()
      : "sft_int8";

    const tier = MOSSIMAGE_TIERS[String(p.resTier || "").toLowerCase()]
      ? String(p.resTier).toLowerCase()
      : Math.max(Number(p.width) || 0, Number(p.height) || 0) > 1400
        ? "1.5k"
        : "1mp";
    const ratioBucket = MOSSIMAGE_TIERS[tier][String(p.ratioBucket || "")] ? String(p.ratioBucket) : "1:1";
    const defaultWh = MOSSIMAGE_TIERS[tier][ratioBucket];

    const width = align16(p.width, 256, 2048, defaultWh[0]);
    const height = align16(p.height, 256, 2048, defaultWh[1]);
    const hiresScale = workflowMode === "hires" ? clampNum(p.hiresScale, 1.2, 2.0, 1.5) : 1.0;
    const hiresDenoise = clampNum(p.hiresDenoise, 0.2, 0.75, 0.38);
    const hiresSteps = clampInt(p.hiresSteps, 4, 30, 12);
    if (width * height > 3.7e6) {
      return {
        ok: false,
        error: "VRAM_UNSAFE_COMBINATION",
        message: `MOSS Image 算力共享安全上限为最终像素 ≤3.7 MP（如 1920×1088 或 1536×1536），当前 ${width}×${height} 易爆显存`,
      };
    }

    const rawLoras = Array.isArray(p.loras) ? p.loras.slice(0, mossimageLoras.MAX_LORAS) : [];
    const cleanLoras = [];
    for (const item of rawLoras) {
      if (!item || typeof item !== "object") continue;
      const nm = String(item.name || "").trim();
      if (!nm) continue;
      if (!mossimageLoras.isSafeLoraFilename(nm)) {
        return {
          ok: false,
          error: "INVALID_LORA_NAME",
          message: "非法 LoRA 文件名（仅允许根目录安全的 .safetensors 文件名）：" + nm,
        };
      }
      cleanLoras.push({
        name: nm,
        strength: clampNum(item.strength, -2, 2, 0.85),
        enabled: item.enabled !== false,
        autoTrigger: item.autoTrigger !== false,
        triggerWords: String(item.triggerWords || "").trim().slice(0, 300),
      });
    }

    if (securityCtx && Array.isArray(securityCtx.installedLoras)) {
      const avail = new Set(securityCtx.installedLoras.map((x) => String(x || "").trim().toLowerCase()));
      for (const l of cleanLoras) {
        if (l.enabled !== false && !avail.has(l.name.toLowerCase())) {
          return {
            ok: false,
            error: "MISSING_LORA_ON_PROVIDER",
            message: `算力提供方未安装所需 LoRA：${l.name}`,
          };
        }
      }
      if ((workflowMode === "edit" || hasRefs) && !avail.has(mossimageWorkflows.EDIT_LORA.toLowerCase())) {
        return {
          ok: false,
          error: "MISSING_LORA_ON_PROVIDER",
          message: `算力提供方未安装指令修图适配器：${mossimageWorkflows.EDIT_LORA}`,
        };
      }
    }

    const reqRefsCount = fileMap
      ? [0, 1, 2].filter((i) => !!fileMap["ref_" + i]).length
      : Array.isArray(p.refs) ? p.refs.length : 0;
    if (reqRefsCount > 3) {
      return {
        ok: false,
        error: "VRAM_UNSAFE_COMBINATION",
        message: "MOSS Image 算力共享参考图上限为 3 张",
      };
    }

    const defaultSteps = workflowMode === "pro_tsr" || workflowMode === "edit" ? 30 : 25;
    const defaultCfg = workflowMode === "edit" ? 4.0 : workflowMode === "pro_tsr" ? 3.0 : 2.5;

    const clean = {
      prompt,
      negative,
      workflowMode,
      precision,
      variant: precision,
      resTier: tier,
      ratioBucket,
      width,
      height,
      steps: clampInt(p.steps, 1, 80, defaultSteps),
      cfg: clampNum(p.cfg, 0.5, 20, defaultCfg),
      hiresScale,
      hiresDenoise,
      hiresSteps,
      editLoraStrength: clampNum(p.editLoraStrength, 0, 2, 1.0),
      promptEnhance: !!p.promptEnhance,
      loras: cleanLoras,
      seed: clampInt(p.seed, 0, Number.MAX_SAFE_INTEGER, 0),
      batchCount: 1,
    };

    if (fileMap && typeof fileMap === "object") {
      const refs = [];
      for (let i = 0; i < 3; i++) if (fileMap["ref_" + i]) refs.push(fileMap["ref_" + i]);
      clean.refs = refs;
      if (fileMap.mask) clean.maskPath = fileMap.mask;
    }

    return { ok: true, cleanParams: clean };
  },

  async probeCapability(deps) {
    try {
      const host = (deps && deps.mossimageHost) || require("../mossimage/main-mossimage.js");
      const st = typeof host.statusForUi === "function" ? await host.statusForUi() : {};
      const installed = !!(st && (st.installed || st.ready));
      const warm = !!(st && st.running);
      const weightsInfo = typeof host.installedWeightsList === "function" ? host.installedWeightsList() : null;
      const installedWeights =
        typeof host.getInstalledWeights === "function"
          ? host.getInstalledWeights()
          : (weightsInfo && Array.isArray(weightsInfo.flat) ? weightsInfo.flat : []);
      const installedLoras =
        Array.isArray(st && st.installedLoras)
          ? st.installedLoras
          : (weightsInfo && Array.isArray(weightsInfo.loras) ? weightsInfo.loras : []);

      const loraSet = new Set(installedLoras.map((x) => String(x || "").toLowerCase()));
      const weightSet = new Set(installedWeights.map((x) => path.basename(String(x || "")).toLowerCase()));
      const hasEdit =
        !!(st && st.installedEditLora) ||
        loraSet.has(mossimageWorkflows.EDIT_LORA.toLowerCase()) ||
        weightSet.has(mossimageWorkflows.EDIT_LORA.toLowerCase());

      const skus = [];
      if (installed) {
        skus.push(
          "mossimage:1mp:sft",
          "mossimage:1.5k:sft",
          "mossimage:1mp:hires",
          "mossimage:1.5k:hires",
          "mossimage:1mp:pro_tsr",
          "mossimage:1.5k:pro_tsr",
        );
        if (hasEdit) skus.push("mossimage:1mp:edit", "mossimage:1.5k:edit");
      }
      return {
        installed,
        warm,
        supportsCustomWorkflows: true,
        installedWeights,
        installedLoras,
        supportedSkus: skus,
      };
    } catch {
      return { installed: false, warm: false, supportedSkus: [], installedWeights: [], installedLoras: [] };
    }
  },

  async runInSandbox(ctx, deps) {
    const host = (deps && deps.mossimageHost) || require("../mossimage/main-mossimage.js");
    const outDir = path.join(ctx.sandboxDir, "out");
    fs.mkdirSync(outDir, { recursive: true });

    const runParams = Object.assign({}, ctx.cleanParams, {
      nodeId: "compute_" + ctx.jobId,
      outputDir: outDir,
      forceOutputPrefix: ctx.cleanParams.isCustomWorkflow ? `compute_${ctx.jobId}_out` : "",
      sandboxMode: true,
      silentUi: true,
      onProgress: (ev) => {
        if (typeof ctx.onProgress === "function") {
          ctx.onProgress({
            stage: (ev && ev.step) || "sampling",
            pct: clampInt(ev && ev.pct, 0, 100, 15),
            step: ev && ev.stepNum,
            totalSteps: ev && ev.totalSteps,
            message: (ev && ev.message) || "",
          });
        }
      },
    });

    const onAbort = () => {
      try {
        if (typeof host.cancelGenerate === "function") host.cancelGenerate();
      } catch {}
    };
    if (ctx.signal) ctx.signal.addEventListener("abort", onAbort, { once: true });

    try {
      const r = await host.generate(runParams);
      if (!r || !r.ok || !r.path || !fs.existsSync(r.path)) {
        return {
          ok: false,
          error: (r && r.error) || "mossimage_generate_failed",
          message: (r && r.message) || "MOSS Image 生成失败",
        };
      }
      if (ctx.cleanParams.isCustomWorkflow && Array.isArray(r.outputs) && r.outputs.length) {
        return {
          ok: true,
          outputFiles: r.outputs.filter((o) => o && o.path && fs.existsSync(o.path)).map((o, idx) => ({
            key: String(o.key || "out_" + idx),
            path: o.path,
          })),
          outputMeta: { kind: "comfy_custom", outputs: r.outputs },
        };
      }
      const hdr = inspectPngHeader(r.path);
      return {
        ok: true,
        outputFiles: [{ key: "image", path: r.path }],
        outputMeta: {
          kind: "image",
          width: hdr.ok ? hdr.width : ctx.cleanParams.width,
          height: hdr.ok ? hdr.height : ctx.cleanParams.height,
        },
      };
    } finally {
      if (ctx.signal) ctx.signal.removeEventListener("abort", onAbort);
    }
  },

  async verifyOutput(outputFiles, expectedSpec) {
    if (expectedSpec && expectedSpec.isCustomWorkflow) {
      return verifyComfyCustomOutputs(outputFiles);
    }
    const first = Array.isArray(outputFiles) && outputFiles[0];
    const fp = first && (typeof first === "string" ? first : first.path);
    if (!fp || !fs.existsSync(fp)) return { ok: false, reason: "missing_output_image" };
    const hdr = inspectPngHeader(fp);
    if (!hdr.ok) return hdr;
    return { ok: true, metrics: hdr };
  },
};

/* ───────────────────────── 适配器 #13：SeedVR2 图像超分辨率（4K） ───────────────────────── */

const imageUpscaleAdapter = {
  modelId: "image-upscale-local",
  nodeKind: "image_upscale",
  label: "SeedVR2 图像超分辨率（4K）",
  maxInputBytes: IMAGE_UPSCALE_MAX_INPUT_BYTES,

  minFreeVramGb(skuId) {
    return /:7b(?::|$)/.test(String(skuId || "")) ? IMAGE_UPSCALE_7B_MIN_VRAM_GB : IMAGE_UPSCALE_3B_MIN_VRAM_GB;
  },

  maxRuntimeMs(skuId) {
    return /:4k(?::|$)/.test(String(skuId || "")) ? 6 * 60 * 1000 : 3 * 60 * 1000;
  },

  resolveBilling(rawParams, inputFiles) {
    const p = rawParams || {};
    const scaleMode = imageupscaleWorkflows.scaleModeOf(p.scaleMode);
    const variant = imageupscaleWorkflows.variantOf(p.modelVariant || p.variant);
    const maxLongSide = imageupscaleWorkflows.clampInt(
      p.maxLongSide,
      imageupscaleWorkflows.MIN_LONG_SIDE,
      imageupscaleWorkflows.MAX_LONG_SIDE,
      imageupscaleWorkflows.DEFAULT_LONG_SIDE,
    );
    const inFileImg = Array.isArray(inputFiles) ? inputFiles.find((f) => f && f.key === "image" && f.path) : null;
    const srcPath = normalizeLocalFilePath(p.imagePath || p.inputPath || (inFileImg && inFileImg.path) || "");
    const hdr = srcPath && fs.existsSync(srcPath) ? imageupscaleWorkflows.probeImageHeader(srcPath) : null;
    const w0 = hdr ? hdr.width : Number(p.origWidth) || 0;
    const h0 = hdr ? hdr.height : Number(p.origHeight) || 0;
    const dims =
      w0 > 0 && h0 > 0
        ? imageupscaleWorkflows.computeTargetDimensions(w0, h0, { scaleMode, maxLongSide })
        : null;
    const outLong = Math.max(
      dims ? Math.max(dims.targetWidth || 0, dims.targetHeight || 0) : 0,
      scaleMode === "4k" ? Math.min(3840, maxLongSide) : 0,
    );
    const tier = outLong > 2048 || (scaleMode === "4x" && maxLongSide > 2048) ? "4k" : "2k";
    const varSku = variant === "7b_sharp_int8" ? "7b" : "3b";
    const activeAddons = [];
    if (tier === "4k") activeAddons.push("tier4k");
    if (varSku === "7b") activeAddons.push("model7b");
    return {
      skuId: `imageupscale:${tier}:${varSku}`,
      units: 1,
      unitLabel: "张",
      activeAddons,
      scaleMode,
      maxLongSide,
      modelVariant: variant,
    };
  },

  collectInputFiles(rawParams) {
    const p = rawParams || {};
    const src = normalizeLocalFilePath(p.imagePath || p.inputPath || "");
    if (!src || !fs.existsSync(src)) {
      return { ok: false, error: "MISSING_INPUT_IMAGE", message: "图像超分缺少有效源图像文件" };
    }
    return { ok: true, files: [{ key: "image", path: src, maxBytes: IMAGE_UPSCALE_MAX_INPUT_BYTES }] };
  },

  sanitizeParams(rawParams, fileMap, securityCtx) {
    const p = rawParams || {};
    const scaleMode = imageupscaleWorkflows.scaleModeOf(p.scaleMode);
    const variant = imageupscaleWorkflows.variantOf(p.modelVariant || p.variant);
    const colorFix = imageupscaleWorkflows.colorFixOf(p.colorFix);
    const maxLongSide = imageupscaleWorkflows.clampInt(
      p.maxLongSide,
      imageupscaleWorkflows.MIN_LONG_SIDE,
      imageupscaleWorkflows.MAX_LONG_SIDE,
      imageupscaleWorkflows.DEFAULT_LONG_SIDE,
    );
    const seed = imageupscaleWorkflows.cleanSeed(p.seed);
    if (variant === "7b_sharp_int8" && securityCtx && Array.isArray(securityCtx.installedWeights)) {
      const targetW = imageupscaleWorkflows.unetName("7b_sharp_int8").toLowerCase();
      const has7b = securityCtx.installedWeights.some((w) => String(w || "").toLowerCase().includes(targetW));
      if (!has7b) {
        return {
          ok: false,
          error: "MISSING_7B_WEIGHT",
          message: "算力提供方未安装 SeedVR2 7B Sharp INT8 权重",
        };
      }
    }

    const clean = {
      scaleMode,
      maxLongSide,
      modelVariant: variant,
      colorFix,
      seed,
      origWidth: Number(p.origWidth) || 0,
      origHeight: Number(p.origHeight) || 0,
      hasAlpha: !!p.hasAlpha,
    };

    if (fileMap && typeof fileMap === "object") {
      const srcFile = normalizeLocalFilePath(fileMap.image || "");
      if (!srcFile || !fs.existsSync(srcFile)) {
        return { ok: false, error: "MISSING_INPUT_IMAGE", message: "缺少已解密的输入图像文件" };
      }
      const hdr = imageupscaleWorkflows.probeImageHeader(srcFile);
      clean.imagePath = srcFile;
      clean.origWidth = hdr ? hdr.width : clean.origWidth;
      clean.origHeight = hdr ? hdr.height : clean.origHeight;
      clean.hasAlpha = hdr ? !!hdr.hasAlpha : clean.hasAlpha;
    } else {
      const localSrc = normalizeLocalFilePath(p.imagePath || p.inputPath || "");
      const hdr = localSrc && fs.existsSync(localSrc) ? imageupscaleWorkflows.probeImageHeader(localSrc) : null;
      if (hdr) {
        clean.origWidth = hdr.width || clean.origWidth;
        clean.origHeight = hdr.height || clean.origHeight;
        clean.hasAlpha = !!hdr.hasAlpha;
      }
    }

    return { ok: true, cleanParams: clean };
  },

  async probeCapability(deps) {
    try {
      const host = (deps && deps.imageupscaleHost) || require("../imageupscale/main-imageupscale.js");
      const st = typeof host.statusForUi === "function" ? await host.statusForUi() : {};
      const installedWeights = typeof host.getInstalledWeights === "function" ? host.getInstalledWeights() : [];
      const warm =
        host && typeof host.vramHooks === "function"
          ? await host.vramHooks().isRunning().catch(() => false)
          : false;
      const ready = !!st.ready;
      const weightsObj = st.weights || {};
      const has7b =
        !!weightsObj.model7b ||
        installedWeights.some((w) =>
          String(w || "").toLowerCase().includes(imageupscaleWorkflows.unetName("7b_sharp_int8").toLowerCase()),
        );
      const skus = [];
      if (ready) {
        skus.push("imageupscale:2k:3b", "imageupscale:4k:3b");
        if (has7b) {
          skus.push("imageupscale:2k:7b", "imageupscale:4k:7b");
        }
      }
      return {
        installed: ready,
        warm,
        supportsCustomWorkflows: false,
        installedWeights,
        supportedSkus: skus,
      };
    } catch {
      return { installed: false, warm: false, supportedSkus: [], installedWeights: [] };
    }
  },

  async runInSandbox(ctx, deps) {
    const host = (deps && deps.imageupscaleHost) || require("../imageupscale/main-imageupscale.js");
    const outDir = path.join(ctx.sandboxDir, "out");
    fs.mkdirSync(outDir, { recursive: true });

    const runParams = Object.assign({}, ctx.cleanParams, {
      nodeId: "compute_" + ctx.jobId,
      outputDir: outDir,
      sandboxMode: true,
      silentUi: true,
    });

    const onProgress = (ev) => {
      if (typeof ctx.onProgress === "function") {
        ctx.onProgress({
          stage: (ev && ev.step) || "running",
          pct: clampInt(ev && ev.pct, 0, 100, 20),
          message: (ev && ev.message) || "",
        });
      }
    };

    const onAbort = () => {
      try {
        if (typeof host.cancelUpscale === "function") host.cancelUpscale();
      } catch {}
    };
    if (ctx.signal) ctx.signal.addEventListener("abort", onAbort, { once: true });

    try {
      const fn = typeof host.upscaleImageForCompute === "function" ? host.upscaleImageForCompute : host.upscaleImage;
      const r = await fn(runParams, onProgress);
      if (!r || !r.ok || !r.path || !fs.existsSync(r.path)) {
        return {
          ok: false,
          error: (r && r.error) || "imageupscale_failed",
          message: (r && r.message) || "SeedVR2 图像超分辨率执行失败",
        };
      }
      const hdr = inspectPngHeader(r.path);
      return {
        ok: true,
        outputFiles: [{ key: "image", path: r.path }],
        outputMeta: {
          kind: "image",
          width: hdr.ok ? hdr.width : Number(r.width) || 0,
          height: hdr.ok ? hdr.height : Number(r.height) || 0,
        },
      };
    } finally {
      if (ctx.signal) ctx.signal.removeEventListener("abort", onAbort);
    }
  },

  async verifyOutput(outputFiles) {
    const first = Array.isArray(outputFiles) && outputFiles[0];
    const fp = first && (typeof first === "string" ? first : first.path);
    if (!fp || !fs.existsSync(fp)) return { ok: false, reason: "missing_output_image" };
    const hdr = inspectPngHeader(fp);
    if (!hdr.ok) return hdr;
    return { ok: true, metrics: hdr };
  },
};

/* ───────────────────────── 注册表 ───────────────────────── */

const ADAPTERS = new Map([
  [h3Adapter.modelId, h3Adapter],
  [qwen21Adapter.modelId, qwen21Adapter],
  [flux3kleinAdapter.modelId, flux3kleinAdapter],
  [krea2Adapter.modelId, krea2Adapter],
  [mossimageAdapter.modelId, mossimageAdapter],
  [imageUpscaleAdapter.modelId, imageUpscaleAdapter],
  [breezeAdapter.modelId, breezeAdapter],
  [yue2Adapter.modelId, yue2Adapter],
  [infinitetalkAdapter.modelId, infinitetalkAdapter],
  [soulxflashheadAdapter.modelId, soulxflashheadAdapter],
  [mossMusicAdapter.modelId, mossMusicAdapter],
  [videoUpscaleAdapter.modelId, videoUpscaleAdapter],
  [videoInterpAdapter.modelId, videoInterpAdapter],
]);

function getAdapter(modelId) {
  return ADAPTERS.get(String(modelId || "").trim()) || null;
}

function listAdapters() {
  return Array.from(ADAPTERS.values());
}

function isRemoteSupportedModel(modelId) {
  return ADAPTERS.has(String(modelId || "").trim());
}

/**
 * 提取不含敏感明文/本机路径的安全参数摘要，供算力收支历史统计展示模型与详细参数。
 */
function summarizeParamsForHistory(modelId, cleanParams, billing) {
  const m = String(modelId || "").trim();
  const p = cleanParams && typeof cleanParams === "object" ? cleanParams : {};
  const b = billing && typeof billing === "object" ? billing : {};
  if (m === "breeze-tts-local") {
    return {
      mode: String(p.mode || "auto"),
      chars: Number(b.chars || (p.text ? String(p.text).trim().length : 0)) || 0,
      cfgScale: Number(p.cfgScale) || 1.0,
      seed: Number(p.seed) || 0,
      speed: Number(p.speed) || 1.0,
      format: String(p.response_format || "wav"),
      hasRefAudio: !!p.refAudio || (Array.isArray(b.activeAddons) && b.activeAddons.includes("voiceClone")),
      hasInstruction: !!String(p.instruction || "").trim(),
      purpose: String(p.purpose || ""),
    };
  }
  if (m === "minimax-h3") {
    return {
      resolution: String(p.resolution || "480p"),
      duration: Number(p.duration || b.units) || 0,
      steps: Number(p.steps) || 0,
      workflowId: String(b.workflowId || p.workflowId || p.customWorkflowId || ""),
      hasRefImage: !!(p.refImage || p.firstFrame || p.lastFrame || p.endFrame),
      hasRefVideo: !!p.refVideo,
      hasRefAudio: !!p.refAudio,
      isCustomWorkflow: !!p.isCustomWorkflow,
    };
  }
  if (m === "qwen-image-local" || m === "flux3-klein-local") {
    return {
      width: Number(p.width) || 0,
      height: Number(p.height) || 0,
      steps: Number(p.steps) || 0,
      precision: String(p.precision || p.tier || ""),
      refImageCount: Array.isArray(p.refImages) ? p.refImages.length : p.refImage ? 1 : 0,
      hasMask: !!p.maskImage,
    };
  }
  if (m === "moss-image-local" || m === "krea2-local") {
    return {
      width: Number(p.width) || 0,
      height: Number(p.height) || 0,
      steps: Number(p.steps) || 0,
      workflowMode: String(p.workflowMode || (m === "moss-image-local" ? "sft" : "turbo")),
      precision: String(p.precision || (m === "moss-image-local" ? "sft_int8" : "turbo_int8")),
      loraCount: Array.isArray(p.loras) ? p.loras.filter((l) => l && l.enabled !== false).length : 0,
      refImageCount: Array.isArray(p.refs) ? p.refs.length : 0,
      hasMask: !!p.maskPath,
    };
  }
  if (m === "image-upscale-local") {
    return {
      scaleMode: String(p.scaleMode || "4k"),
      maxLongSide: Number(p.maxLongSide) || 4096,
      modelVariant: String(p.modelVariant || "3b_int8"),
      colorFix: String(p.colorFix || "lab"),
    };
  }
  if (m === "yue2-local") {
    return {
      durationSec: Number(b.durationSec || p.audioDuration || p.duration) || 0,
      cot: String(p.cot || "full"),
      hasAbc: !!String(p.abc || "").trim(),
    };
  }
  if (m === "infinitetalk-local") {
    return {
      mode: String(p.mode || ""),
      durationSec: Number(b.durationSec || p.duration) || 0,
      resolution: String(p.resolution || ""),
    };
  }
  if (m === "soulxflashhead-local") {
    return {
      steps: Number(p.steps) || 0,
      durationSec: Number(b.durationSec || p.duration) || 0,
    };
  }
  if (m === "moss-music") {
    return {
      model: String(p.model || "instruct"),
      quant: String(p.quant || "int8"),
      longAudio: !!p.longAudio,
    };
  }
  if (m === "video-upscale-local") {
    return {
      scale: Number((p.upscale && p.upscale.scale) || p.scale || p.upscaleFactor) || 2,
      durationSec: Number(b.durationSec || b.units) || 0,
    };
  }
  if (m === "video-interp-local") {
    return {
      multiplier: Number((p.interp && p.interp.multiplier) || p.multiplier || p.factor) || 2,
      durationSec: Number(b.durationSec || b.units) || 0,
    };
  }
  return { skuId: String(b.skuId || "") };
}

/**
 * 校验适配器 sanitizeParams 返回体契约：ok:true 时必须附带纯对象 cleanParams。
 */
function assertSanitizeContract(modelId, san) {
  if (!san || typeof san !== "object") {
    return { ok: false, error: "ADAPTER_CONTRACT_VIOLATION", message: `适配器 ${modelId} 的 sanitizeParams 未返回有效对象` };
  }
  if (san.ok && (!san.cleanParams || typeof san.cleanParams !== "object" || Array.isArray(san.cleanParams))) {
    return { ok: false, error: "ADAPTER_CONTRACT_VIOLATION", message: `适配器 ${modelId} 的 sanitizeParams 未返回 cleanParams 对象` };
  }
  return san;
}

module.exports = {
  H3_MIN_FREE_VRAM_GB,
  QWEN21_1MP_MIN_VRAM_GB,
  QWEN21_2K_MIN_VRAM_GB,
  FLUX3KLEIN_INT8_MIN_VRAM_GB,
  FLUX3KLEIN_BF16_MIN_VRAM_GB,
  KREA2_TURBO_MIN_VRAM_GB,
  KREA2_HIRES_RAW_MIN_VRAM_GB,
  MOSSIMAGE_SFT_MIN_VRAM_GB,
  MOSSIMAGE_HIRES_PRO_MIN_VRAM_GB,
  BREEZE_MIN_FREE_VRAM_GB,
  YUE2_MIN_FREE_VRAM_GB,
  INFINITETALK_480P_MIN_VRAM_GB,
  SOULX_MIN_FREE_VRAM_GB,
  MOSS_INT4_MIN_VRAM_GB,
  MOSS_INT8_MIN_VRAM_GB,
  VIDEO_POST_MIN_FREE_VRAM_GB,
  IMAGE_UPSCALE_3B_MIN_VRAM_GB,
  IMAGE_UPSCALE_7B_MIN_VRAM_GB,
  QWEN21_TIERS,
  estimateAudioDurationSec,
  getAdapter,
  listAdapters,
  isRemoteSupportedModel,
  assertSanitizeContract,
  normalizeLocalFilePath,
  summarizeParamsForHistory,
  inspectPngHeader,
  inspectVideoHeader,
  inspectAudioHeader,
  h3Adapter,
  qwen21Adapter,
  flux3kleinAdapter,
  krea2Adapter,
  mossimageAdapter,
  imageUpscaleAdapter,
  breezeAdapter,
  yue2Adapter,
  infinitetalkAdapter,
  soulxflashheadAdapter,
  mossMusicAdapter,
  videoUpscaleAdapter,
  videoInterpAdapter,
};
