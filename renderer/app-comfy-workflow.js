"use strict";
/* ═══════════════════════════════════════════════════════════════════════════
 * MTNode · 通用 ComfyUI 自定义工作流画布集成核心（renderer/app-comfy-workflow.js）
 *
 * 覆盖全部 6 款 ComfyUI 节点：
 *   · video_gen        → minimax-h3（默认输出 video）
 *   · flux3klein_gen   → flux3-klein-local（默认输出 image）
 *   · qwenimage_gen    → qwen-image-local（默认输出 image）
 *   · krea2_gen        → krea2-local（默认输出 image）
 *   · mossimage_gen    → moss-image-local（默认输出 image）
 *   · infinitetalk_gen → infinitetalk-local（默认输出 video）
 *
 * 纪律：
 *   · 本文件在 renderer/index.html 中排在 app-infinitetalk.js / app-flux3klein.js /
 *     app-qwenimage.js / app-nodes.js 之前；顶层绝不引用后加载脚本的 let/const 绑定（避开 TDZ），
 *     所有宿主全局变量与 API 一律在函数调用期内按需读取。
 *   · 保留 video_gen 既有 customWfInputCount / customWfSlotMeta / isCustomVideoGen 的向后兼容；
 *     非 video_gen ComfyUI 节点（或启用多输出/panel 折叠时）由本文件统一驱动：
 *       - 端口 0 = 控制输入（ctrl）
 *       - 端口 1..N = exposure !== "panel" 的 wfParams（支持 image_list 多线）
 *       - 输出 0..M-1 = 启用的 wfOutputs（支持多产物输出）
 *       - 输出 M = 控制输出（ctrl）
 * ═══════════════════════════════════════════════════════════════════════════ */

const COMFY_NODE_REGISTRY = {
  video_gen: {
    pluginId: "minimax-h3",
    defaultOutputKind: "video",
    builtinLabel: "内置 MiniMax-H3 模式",
    outputPlaceholder: "输出视频",
  },
  flux3klein_gen: {
    pluginId: "flux3-klein-local",
    defaultOutputKind: "image",
    builtinLabel: "内置 FLUX 3 Klein 模式",
    outputPlaceholder: "输出图像",
  },
  qwenimage_gen: {
    pluginId: "qwen-image-local",
    defaultOutputKind: "image",
    builtinLabel: "内置 Qwen Image 2.1 模式",
    outputPlaceholder: "输出图像",
  },
  krea2_gen: {
    pluginId: "krea2-local",
    defaultOutputKind: "image",
    builtinLabel: "内置 Krea 2 模式（多 LoRA / Hires）",
    outputPlaceholder: "输出图像",
  },
  mossimage_gen: {
    pluginId: "moss-image-local",
    defaultOutputKind: "image",
    builtinLabel: "内置 MOSS Image 模式（双语 / Hires+TSR）",
    outputPlaceholder: "输出图像",
  },
  infinitetalk_gen: {
    pluginId: "infinitetalk-local",
    defaultOutputKind: "video",
    builtinLabel: "内置 InfiniteTalk 模式",
    outputPlaceholder: "输出视频",
  },
};

const COMFY_WF_PARAM_TYPES = [
  "text",
  "number",
  "boolean",
  "enum",
  "seed",
  "image",
  "mask",
  "video",
  "audio",
  "image_list",
];
const COMFY_WF_FILE_TYPES = ["image", "mask", "video", "audio", "image_list"];
const COMFY_WF_FILE_FILTERS = {
  image: ["png", "jpg", "jpeg", "webp", "gif", "bmp"],
  mask: ["png", "jpg", "jpeg", "webp"],
  image_list: ["png", "jpg", "jpeg", "webp", "gif", "bmp"],
  video: ["mp4", "webm", "mov", "mkv", "avi"],
  audio: ["wav", "mp3", "flac", "ogg", "m4a", "aac"],
};
const COMFY_WF_GROUP_FALLBACK = [
  { key: "builtin", title: "内置模板" },
  { key: "comfy", title: "ComfyUI 工作流" },
  { key: "mine", title: "我的工作流" },
];
const COMFY_WF_VALIDATION_TEXT = {
  ok: "校验通过",
  missing_nodes: "缺节点包",
  skipped: "跳过校验（后端未运行）",
  unchecked: "未校验",
};
const COMFY_WF_LIB_TTL_MS = 60000;

const _comfyWfCache = new Map(); // pluginId -> { items, groups, warnings, stats, at, error, pending }
const _comfyWfSyncingNodes = new Set();
let _comfyWfUpdatedSubscribed = false;

function _comfyT(key, vars) {
  if (typeof I18n !== "undefined" && I18n && typeof I18n.t === "function") {
    return I18n.t(key, vars);
  }
  return String(key || "");
}

function _comfyToast(msg, kind) {
  if (typeof toast === "function") toast(msg, kind);
}

function _comfyClip(s, n) {
  const txt = String(s || "").trim();
  const limit = Number(n) || 10;
  return txt.length > limit ? txt.slice(0, limit) : txt;
}

function _comfyPlainPath(v) {
  const s = String(v || "").trim();
  if (!s) return "";
  if (/^file:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      let p = decodeURIComponent(u.pathname || "");
      if (/^\/[A-Za-z]:\//.test(p)) p = p.slice(1);
      return p;
    } catch {
      return s.replace(/^file:\/\/\/?/i, "");
    }
  }
  return s;
}

function comfyPluginIdOfNode(node) {
  const rec = node && COMFY_NODE_REGISTRY[node.kind];
  return rec ? rec.pluginId : "";
}

function isComfyWorkflowNode(node) {
  return !!(node && COMFY_NODE_REGISTRY[node.kind]);
}

function isCustomComfyNode(node) {
  return !!(isComfyWorkflowNode(node) && String(node.workflowId || "").trim());
}

/** 自定义模式下可接线的参数列表（exposure !== "panel"） */
function comfyCustomPortParams(node) {
  if (!isCustomComfyNode(node)) return [];
  const list = Array.isArray(node.wfParams) ? node.wfParams : [];
  return list.filter((p) => p && p.key && p.exposure !== "panel");
}

function comfyCustomInputCount(node) {
  if (!isCustomComfyNode(node)) return 0;
  return 1 + comfyCustomPortParams(node).length;
}

function comfyParamTypeToPortKind(paramType) {
  const t = String(paramType || "text").toLowerCase();
  if (t === "image" || t === "mask" || t === "image_list") return "image";
  if (t === "video") return "video";
  if (t === "audio") return "audio";
  return "text";
}

function comfyCustomInputMeta(node, port) {
  const idx = Number(port);
  if (!isFinite(idx) || idx < 0) return null;
  if (idx === 0) return { kind: "control", key: "ctrl", label: "控制", multiWire: false, param: null };
  const params = comfyCustomPortParams(node);
  const p = params[idx - 1];
  if (!p) return null;
  const t = String(p.type || "text").toLowerCase();
  const field = String((p.source && p.source.field) || "").trim();
  const label = String(p.label || "").trim() || field || String(p.key || "p" + idx);
  return {
    kind: comfyParamTypeToPortKind(t),
    paramType: t,
    multiWire: t === "image_list",
    key: String(p.key || "p" + idx),
    label: _comfyClip(label, 12),
    param: p,
  };
}

function comfyCustomOutputSpecs(node) {
  const reg = (node && COMFY_NODE_REGISTRY[node.kind]) || {
    defaultOutputKind: "video",
    outputPlaceholder: "输出",
  };
  const raw = Array.isArray(node && node.wfOutputs) ? node.wfOutputs : [];
  const enabled = raw.filter((o) => o && o.enabled !== false);
  if (enabled.length) {
    return enabled.map((o, i) => ({
      key: String(o.key || "out_" + i),
      nodeId: String(o.nodeId || ""),
      kind: ["image", "video", "audio"].includes(o.kind) ? o.kind : reg.defaultOutputKind,
      label: String(o.label || o.nodeTitle || reg.outputPlaceholder || "输出 " + (i + 1)),
    }));
  }
  return [
    {
      key: "out_0",
      nodeId: String((node && node.customOutputNodeId) || ""),
      kind: reg.defaultOutputKind,
      label: reg.outputPlaceholder,
    },
  ];
}

function comfyCustomOutputCount(node) {
  if (!isCustomComfyNode(node)) return 2;
  return comfyCustomOutputSpecs(node).length + 1;
}

function comfyCustomOutputMeta(node, outIdx) {
  const idx = Number(outIdx);
  if (!isFinite(idx) || idx < 0) return null;
  const specs = comfyCustomOutputSpecs(node);
  if (idx < specs.length) return specs[idx];
  if (idx === specs.length) return { key: "ctrl", kind: "control", label: "控制" };
  return null;
}

function _getCacheEntry(pluginId) {
  const pid = String(pluginId || "");
  let ent = _comfyWfCache.get(pid);
  if (!ent) {
    ent = { items: [], groups: [], warnings: [], stats: null, at: 0, error: "", pending: null };
    _comfyWfCache.set(pid, ent);
  }
  return ent;
}

function _comfyGroupTitle(pluginId, key) {
  const ent = _getCacheEntry(pluginId);
  const hit = (ent.groups || []).find((g) => String(g.key) === String(key));
  const fb = (COMFY_WF_GROUP_FALLBACK.find((g) => g.key === key) || {}).title;
  return _comfyT((hit && hit.title) || fb || key);
}

function loadComfyWorkflowLibrary(pluginId, force) {
  const pid = String(pluginId || "").trim();
  const api = typeof window !== "undefined" ? window.api : null;
  if (!pid || !api || typeof api.comfyWfList !== "function") {
    return Promise.resolve([]);
  }
  const ent = _getCacheEntry(pid);
  if (!force && ent.at > 0 && Date.now() - ent.at < COMFY_WF_LIB_TTL_MS) {
    return Promise.resolve(ent.items);
  }
  if (ent.pending) return ent.pending;
  ent.pending = api
    .comfyWfList(pid, force ? { force: true } : {})
    .then((r) => {
      if (r && r.ok) {
        ent.items = Array.isArray(r.items) ? r.items : [];
        ent.groups = Array.isArray(r.groups) ? r.groups : [];
        ent.warnings = Array.isArray(r.warnings) ? r.warnings : [];
        ent.stats = r.stats || null;
        ent.at = Date.now();
        ent.error = "";
      } else {
        ent.error = String((r && r.error) || "comfyWfList_failed");
      }
      return ent.items;
    })
    .catch((e) => {
      ent.error = String((e && e.message) || e);
      return ent.items;
    })
    .finally(() => {
      ent.pending = null;
    });
  return ent.pending;
}

function _comfyDefaultOutputsFromScan(node, scan) {
  const reg = (node && COMFY_NODE_REGISTRY[node.kind]) || { defaultOutputKind: "video" };
  const outs = Array.isArray(scan && scan.outputs) ? scan.outputs : [];
  if (!outs.length) return [];
  const preferredId = String((node && node.customOutputNodeId) || "").trim();
  const list = outs.map((o, idx) => {
    const kind = o.isVideo ? "video" : o.isAudio ? "audio" : o.isImage ? "image" : reg.defaultOutputKind;
    const matchPreferred = preferredId ? String(o.nodeId) === preferredId : idx === outs.length - 1;
    return {
      key: "out_" + idx,
      nodeId: String(o.nodeId),
      kind,
      label: String(o.nodeTitle || o.classType || "输出 " + (idx + 1)),
      enabled: matchPreferred,
    };
  });
  if (!list.some((x) => x.enabled)) list[list.length - 1].enabled = true;
  return list;
}

function _mergeOutputsPreserve(existing, scanned) {
  const cur = Array.isArray(existing) ? existing : [];
  const next = Array.isArray(scanned) ? scanned : [];
  if (!next.length) return cur;
  const byNode = new Map(cur.map((o) => [String(o.nodeId), o]));
  const merged = next.map((o, idx) => {
    const prev = byNode.get(String(o.nodeId));
    if (prev) {
      return {
        key: prev.key || o.key || "out_" + idx,
        nodeId: String(o.nodeId),
        kind: o.kind,
        label: String(prev.label || o.label),
        enabled: prev.enabled !== false,
      };
    }
    return Object.assign({}, o, { enabled: false });
  });
  if (!merged.some((x) => x.enabled)) merged[merged.length - 1].enabled = true;
  return merged;
}

function pruneComfyNodeWires(node) {
  if (!isCustomComfyNode(node) || typeof S === "undefined" || !S || !S.wf) return false;
  const wires = Array.isArray(S.wf.wires) ? S.wf.wires : [];
  const maxIn = comfyCustomInputCount(node);
  const maxOut = comfyCustomOutputCount(node);
  const kept = wires.filter((w) => {
    if (!w) return false;
    if (w.to === node.id) {
      const idx = Number(w.toIndex);
      if (idx === 9001 || idx === 9002) return true; // parameter/group sentinel ports
      if (typeof wireFromIsControl === "function" && wireFromIsControl(w)) {
        return idx === 0;
      }
      return isFinite(idx) && idx >= 1 && idx < maxIn;
    }
    if (w.from === node.id) {
      const oi = Number(w.fromIndex);
      return isFinite(oi) && oi >= 0 && oi < maxOut;
    }
    return true;
  });
  const changed = kept.length !== wires.length;
  if (changed) S.wf.wires = kept;
  return changed;
}

async function setComfyNodeWorkflow(node, wfId) {
  if (!isComfyWorkflowNode(node)) return;
  if (node.kind === "video_gen" && typeof setVideoGenWorkflow === "function") {
    return setVideoGenWorkflow(node, wfId);
  }
  const pluginId = comfyPluginIdOfNode(node);
  const id = String(wfId || "").trim();
  const ent = _getCacheEntry(pluginId);
  if (id) {
    const hit = (ent.items || []).find((it) => String(it.id) === id);
    if (hit && hit.executable === false) {
      _comfyToast(
        _comfyT("这条工作流不能直接执行：") + String(hit.executableReason || ""),
        "warn",
      );
      if (typeof renderCanvas === "function") renderCanvas();
      return;
    }
  }
  if (typeof pushHistory === "function") pushHistory();
  node.workflowId = id;
  node.wfParams = [];
  node.wfParamValues = {};
  node.wfOutputs = [];
  node.wfOutputResults = [];
  node.customOutputNodeId = "";
  node.wfMeta = null;
  if (!id) {
    if (typeof scheduleSave === "function") scheduleSave();
    if (typeof renderCanvas === "function") renderCanvas();
    return;
  }
  await loadComfyNodeWfMeta(node, id);
  pruneComfyNodeWires(node);
  if (typeof scheduleSave === "function") scheduleSave();
  if (typeof renderCanvas === "function") renderCanvas();
}

async function loadComfyNodeWfMeta(node, id) {
  const pluginId = comfyPluginIdOfNode(node);
  const api = typeof window !== "undefined" ? window.api : null;
  if (!pluginId || !api || typeof api.comfyWfGet !== "function") return null;
  const r = await api
    .comfyWfGet(pluginId, id)
    .catch((e) => ({ ok: false, error: String((e && e.message) || e) }));
  if (!r || !r.ok) {
    _comfyToast(_comfyT("读取工作流失败：") + String((r && r.error) || ""), "err");
    return null;
  }
  const rec = r.record || {};
  const scan = r.scan || {};
  const executable = rec.executable !== false;
  node.wfMeta = {
    id: String(rec.id || id),
    title: String(rec.title || id),
    format: String(rec.format || "api"),
    group: String(rec.group || ""),
    readOnly: !!rec.readOnly,
    executable,
    executableReason: executable ? "" : String(rec.executableReason || ""),
    validation: rec.validation || { status: "unchecked", checkedAt: "" },
    nodeCount: Number(scan.nodeCount) || 0,
    candidates: Array.isArray(scan.candidates) ? scan.candidates : [],
    outputs: Array.isArray(scan.outputs) ? scan.outputs : [],
    seedFields: Array.isArray(scan.seedFields) ? scan.seedFields : [],
  };
  if (!executable) {
    _comfyToast(_comfyT("这条工作流不能直接执行：") + String(rec.executableReason || ""), "warn");
  }
  node.wfParams = (Array.isArray(r.suggestedParams) ? r.suggestedParams : []).map((p) =>
    Object.assign({ exposure: "port" }, p),
  );
  node.wfOutputs = _comfyDefaultOutputsFromScan(node, scan);
  return node.wfMeta;
}

async function refreshComfyNodeWorkflow(node, opts) {
  if (!isComfyWorkflowNode(node)) return;
  if (node.kind === "video_gen" && typeof refreshVideoGenWorkflow === "function") {
    return refreshVideoGenWorkflow(node, opts);
  }
  const o = opts || {};
  const pluginId = comfyPluginIdOfNode(node);
  const id = String(node.workflowId || "").trim();
  const api = typeof window !== "undefined" ? window.api : null;
  if (!pluginId || !id || !api || typeof api.comfyWfSyncParams !== "function") return;
  if (_comfyWfSyncingNodes.has(node.id)) return;
  _comfyWfSyncingNodes.add(node.id);
  try {
    const curParams = Array.isArray(node.wfParams) ? node.wfParams : [];
    const r = await api
      .comfyWfSyncParams(pluginId, { id, params: curParams })
      .catch((e) => ({ ok: false, error: String((e && e.message) || e) }));
    if (!r || !r.ok) {
      if (r && r.executable === false) {
        node.wfMeta = Object.assign({}, node.wfMeta || {}, {
          id,
          executable: false,
          executableReason: String(r.error || ""),
        });
        if (typeof scheduleSave === "function") scheduleSave();
        if (typeof renderCanvas === "function") renderCanvas();
        return;
      }
      if (!o.quiet) {
        _comfyToast(_comfyT("刷新工作流失败：") + String((r && r.error) || ""), "err");
      }
      return;
    }
    const scanOutputs = Array.isArray(r.outputs) ? r.outputs : [];
    node.wfMeta = Object.assign({}, node.wfMeta || {}, {
      id,
      title: String(r.title || (node.wfMeta && node.wfMeta.title) || id),
      group: String(r.group || (node.wfMeta && node.wfMeta.group) || ""),
      readOnly: r.readOnly != null ? !!r.readOnly : !!(node.wfMeta && node.wfMeta.readOnly),
      executable: true,
      executableReason: "",
      candidates: Array.isArray(r.candidates) ? r.candidates : [],
      outputs: scanOutputs,
      seedFields: Array.isArray(r.seedFields) ? r.seedFields : [],
      validation: r.validation || (node.wfMeta && node.wfMeta.validation) || { status: "unchecked" },
    });
    const expMap = new Map(curParams.map((p) => [String(p.key), p.exposure || "port"]));
    node.wfParams = (Array.isArray(r.params) ? r.params : []).map((p) =>
      Object.assign({ exposure: expMap.get(String(p.key)) || p.exposure || "port" }, p),
    );
    const scannedOutSpecs = _comfyDefaultOutputsFromScan(node, { outputs: scanOutputs });
    node.wfOutputs = _mergeOutputsPreserve(node.wfOutputs, scannedOutSpecs);
    if (!o.quiet) {
      if (r.stale) _comfyToast(_comfyT("有 ") + r.stale + _comfyT(" 个参数落点已失效（图里改了）"), "warn");
      else if (r.added) _comfyToast(_comfyT("已同步：新增 ") + r.added + _comfyT(" 个建议参数"), "ok");
      else _comfyToast(_comfyT("工作流已是最新"), "ok");
    }
    pruneComfyNodeWires(node);
    if (typeof refreshNodeEl === "function") refreshNodeEl(node.id);
    if (typeof scheduleSave === "function") scheduleSave();
    if (typeof renderCanvas === "function") renderCanvas();
  } finally {
    _comfyWfSyncingNodes.delete(node.id);
  }
}

function ensureComfyWfLiveSyncSubscription() {
  if (_comfyWfUpdatedSubscribed) return;
  const api = typeof window !== "undefined" ? window.api : null;
  if (!api || typeof api.onComfyWorkflowUpdated !== "function") return;
  _comfyWfUpdatedSubscribed = true;
  api.onComfyWorkflowUpdated((ev) => {
    if (!ev || !ev.pluginId) return;
    const pid = String(ev.pluginId);
    const ent = _getCacheEntry(pid);
    ent.at = 0; // invalidate list cache
    const wfId = String(ev.id || "").trim();
    if (!wfId || typeof S === "undefined" || !S || !S.wf || !Array.isArray(S.wf.nodes)) return;
    for (const n of S.wf.nodes) {
      if (!n || comfyPluginIdOfNode(n) !== pid) continue;
      if (String(n.workflowId || "").trim() === wfId) {
        if (n.kind === "video_gen" && typeof refreshVideoGenWorkflow === "function") {
          refreshVideoGenWorkflow(n, { quiet: true });
        } else {
          refreshComfyNodeWorkflow(n, { quiet: true });
        }
      }
    }
  });
}

function _comfyHasSource(node, nodeId, field) {
  const list = Array.isArray(node.wfParams) ? node.wfParams : [];
  return list.some(
    (p) =>
      p &&
      String((p.source || {}).nodeId) === String(nodeId) &&
      String((p.source || {}).field) === String(field),
  );
}

function _comfyUniqueKey(node, base) {
  const list = Array.isArray(node.wfParams) ? node.wfParams : [];
  const b = String(base || "p").replace(/[^A-Za-z0-9_.\-]/g, "_") || "p";
  let k = b;
  let i = 2;
  while (list.some((p) => p && p.key === k)) k = b + "_" + i++;
  return k;
}

function _comfyPortOfParam(node, key) {
  const list = comfyCustomPortParams(node);
  const idx = list.findIndex((p) => p && p.key === key);
  return idx >= 0 ? idx + 1 : null;
}

function _comfyValidationText(v) {
  const st = String((v && v.status) || "unchecked");
  const base = _comfyT(COMFY_WF_VALIDATION_TEXT[st] || st);
  const miss = v && Array.isArray(v.missing) ? v.missing.length : 0;
  return miss ? base + "（" + miss + "）" : base;
}

function _isBaseBuiltinComfyWf(it) {
  const id = String((it && it.id) || "").trim();
  const group = String((it && it.group) || "").trim();
  return group === "builtin" && !id.startsWith("builtin:community_");
}
/** 渲染通用 ComfyUI 工作流选择 + 多输出映射 + 参数映射面板（供 flux3klein_gen / qwenimage_gen / infinitetalk_gen 使用） */
function appendComfyWorkflowControls(panel, node, addField) {
  if (!panel || !node || !isComfyWorkflowNode(node)) return;
  if (node.kind === "video_gen" && typeof appendVideoGenWorkflowControls === "function") {
    return appendVideoGenWorkflowControls(panel, node, addField);
  }
  ensureComfyWfLiveSyncSubscription();
  const reg = COMFY_NODE_REGISTRY[node.kind];
  const pluginId = reg.pluginId;
  const api = typeof window !== "undefined" ? window.api : null;
  const apiReady = !!(api && typeof api.comfyWfList === "function");

  const putField =
    typeof addField === "function"
      ? addField
      : (label, el) => {
          const f = document.createElement("label");
          f.className = "n-field";
          f.appendChild(document.createTextNode(String(label)));
          f.appendChild(el);
          panel.appendChild(f);
        };

  const srcSel = document.createElement("select");
  [
    ["", reg.builtinLabel],
    ["custom", "自定义 ComfyUI 工作流"],
  ].forEach(([v, t]) => {
    const o = document.createElement("option");
    o.value = v;
    o.textContent = _comfyT(t);
    srcSel.appendChild(o);
  });
  srcSel.value = isCustomComfyNode(node) ? "custom" : "";
  srcSel.addEventListener("change", async () => {
    if (srcSel.value !== "custom") {
      await setComfyNodeWorkflow(node, "");
      return;
    }
    const items = apiReady ? await loadComfyWorkflowLibrary(pluginId, true) : [];
    const usable = items.filter((it) => it && it.executable !== false && !_isBaseBuiltinComfyWf(it));
    if (!usable.length) {
      srcSel.value = "";
      _comfyToast(
        items.length
          ? _comfyT("工作流库里的条目均不可直接执行 · 请在控制台新建或导入副本")
          : _comfyT("工作流库为空 · 请先在插件控制台导入 ComfyUI 工作流"),
        "warn",
      );
      if (api && typeof api.comfyOpenConsole === "function") api.comfyOpenConsole(pluginId);
      return;
    }
    await setComfyNodeWorkflow(node, usable[0].id);
  });
  putField(_comfyT("工作流来源"), srcSel);
  if (!isCustomComfyNode(node)) return;

  if (!apiReady) {
    const bad = document.createElement("div");
    bad.className = "n-backend-hint";
    bad.textContent = _comfyT("工作流库接口未就绪，请更新或启用对应 ComfyUI 插件");
    panel.appendChild(bad);
    return;
  }

  const ent = _getCacheEntry(pluginId);
  const meta = node.wfMeta || null;
  const row = document.createElement("div");
  row.className = "mgwf-row";
  const wfSel = document.createElement("select");
  wfSel.className = "mgwf-grow";
  const paint = (items) => {
    const cur = String(node.workflowId || "");
    const visible = (Array.isArray(items) ? items : []).filter(
      (it) => it && (!_isBaseBuiltinComfyWf(it) || String(it.id) === cur),
    );
    wfSel.innerHTML = "";
    if (!visible.length && !cur) {
      const o = document.createElement("option");
      o.textContent = _comfyT("（库为空）");
      wfSel.appendChild(o);
      return;
    }
    let found = false;
    const keys = ["builtin", "comfy", "mine"];
    for (const it of visible) {
      const g = String((it && it.group) || "mine");
      if (keys.indexOf(g) < 0) keys.push(g);
    }
    for (const key of keys) {
      const inGroup = visible.filter((it) => it && String(it.group || "mine") === key);
      if (!inGroup.length) continue;
      const og = document.createElement("optgroup");
      og.label = _comfyGroupTitle(pluginId, key) + "（" + inGroup.length + "）";
      for (const it of inGroup) {
        const o = document.createElement("option");
        o.value = it.id;
        const ro = it.readOnly ? _comfyT(" · 只读") : "";
        o.textContent =
          (it.title || it.id) + ro + " · " + (Number(it.nodeCount) || 0) + " " + _comfyT("节点");
        if (it.executable === false) {
          o.disabled = true;
          o.textContent = "⊘ " + o.textContent + _comfyT(" · 不可直接执行");
          o.title = String(it.executableReason || "");
        }
        if (String(it.id) === cur) {
          o.selected = true;
          found = true;
        }
        og.appendChild(o);
      }
      wfSel.appendChild(og);
    }
    if (!found && cur) {
      const o = document.createElement("option");
      o.value = cur;
      o.textContent = (meta && meta.title) || _comfyT("（库中已无此工作流）");
      o.selected = true;
      wfSel.appendChild(o);
    }
  };
  paint(ent.items);
  wfSel.addEventListener("change", () => setComfyNodeWorkflow(node, wfSel.value));
  row.appendChild(wfSel);

  const mkBtn = (text, title, fn) => {
    const b = document.createElement("button");
    b.className = "mini";
    b.textContent = text;
    b.title = title;
    b.onclick = (ev) => {
      ev.stopPropagation();
      fn();
    };
    row.appendChild(b);
    return b;
  };
  mkBtn("↻", _comfyT("同步工作流参数与输出"), () => refreshComfyNodeWorkflow(node, { quiet: false }));
  mkBtn(_comfyT("在 ComfyUI 中编辑"), _comfyT("在统一控制台内嵌 ComfyUI 中打开并双向同步"), async () => {
    if (api && typeof api.comfyWfOpenInEditor === "function") {
      const r = await api.comfyWfOpenInEditor(pluginId, node.workflowId).catch((e) => ({ ok: false, error: String((e && e.message) || e) }));
      if (r && !r.ok) _comfyToast(_comfyT("打开编辑器失败：") + String(r.error || r.message || ""), "err");
    } else if (api && typeof api.comfyOpenConsole === "function") {
      api.comfyOpenConsole(pluginId);
    }
  });
  mkBtn(_comfyT("控制台"), _comfyT("打开插件控制台"), () => {
    if (api && typeof api.comfyOpenConsole === "function") api.comfyOpenConsole(pluginId);
  });
  panel.appendChild(row);

  if (ent.at === 0 || Date.now() - ent.at >= COMFY_WF_LIB_TTL_MS) {
    loadComfyWorkflowLibrary(pluginId).then((items) => {
      if (typeof document !== "undefined" && document.body && document.body.contains(wfSel)) paint(items);
    });
  }

  if (!meta || !Array.isArray(meta.candidates)) {
    const h = document.createElement("div");
    h.className = "n-backend-hint";
    h.textContent = _comfyT("正在读取工作流参数…");
    panel.appendChild(h);
    refreshComfyNodeWorkflow(node, { quiet: true });
    return;
  }

  const infoRow = document.createElement("div");
  infoRow.className = "mgwf-row";
  const info = document.createElement("div");
  info.className = "n-backend-hint mgwf-grow";
  if (meta.executable === false) {
    info.textContent = _comfyT("不可直接执行：") + String(meta.executableReason || "");
    info.style.color = "var(--warn, #d8a13a)";
    panel.appendChild(info);
    return;
  }
  info.textContent =
    (meta.readOnly ? (String(meta.group) === "comfy" ? _comfyT("ComfyUI 目录 · 只读") : _comfyT("内置模板 · 只读")) + " · " : "") +
    (meta.nodeCount || 0) +
    _comfyT(" 节点");
  infoRow.appendChild(info);
  panel.appendChild(infoRow);

  /* 多输出端子映射 */
  const scanOuts = Array.isArray(meta.outputs) ? meta.outputs : [];
  if (scanOuts.length) {
    if (!Array.isArray(node.wfOutputs) || !node.wfOutputs.length) {
      node.wfOutputs = _comfyDefaultOutputsFromScan(node, { outputs: scanOuts });
    }
    const outHead = document.createElement("div");
    outHead.className = "n-field-hint mgwf-head";
    outHead.textContent = _comfyT("输出端子映射（勾选即可在节点右侧多路输出）");
    panel.appendChild(outHead);
    node.wfOutputs.forEach((oItem) => {
      const orow = document.createElement("div");
      orow.className = "mgwf-row";
      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.checked = oItem.enabled !== false;
      chk.addEventListener("change", () => {
        if (!chk.checked && node.wfOutputs.filter((x) => x.enabled !== false).length <= 1) {
          chk.checked = true;
          _comfyToast(_comfyT("至少保留 1 个输出端子"), "warn");
          return;
        }
        if (typeof pushHistory === "function") pushHistory();
        oItem.enabled = chk.checked;
        pruneComfyNodeWires(node);
        if (typeof scheduleSave === "function") scheduleSave();
        if (typeof renderCanvas === "function") renderCanvas();
      });
      const tag = document.createElement("span");
      tag.className = "mgwf-port";
      tag.textContent = "#" + oItem.nodeId + " · " + String(oItem.kind || reg.defaultOutputKind);
      const lab = document.createElement("input");
      lab.type = "text";
      lab.className = "mgwf-grow";
      lab.value = String(oItem.label || "");
      lab.placeholder = _comfyT("输出端子名称");
      lab.addEventListener("change", () => {
        oItem.label = String(lab.value || "").trim() || "#" + oItem.nodeId;
        if (typeof scheduleSave === "function") scheduleSave();
        if (typeof renderCanvas === "function") renderCanvas();
      });
      lab.addEventListener("mousedown", (ev) => ev.stopPropagation());
      lab.addEventListener("pointerdown", (ev) => ev.stopPropagation());
      orow.appendChild(chk);
      orow.appendChild(tag);
      orow.appendChild(lab);
      panel.appendChild(orow);
    });
  }

  /* 参数映射 */
  const head = document.createElement("div");
  head.className = "n-field-hint mgwf-head";
  head.textContent = _comfyT("输入参数映射（可切换「端口连线」或「面板直填」）");
  panel.appendChild(head);

  if (!Array.isArray(node.wfParams)) node.wfParams = [];
  if (!node.wfParams.length) {
    const e0 = document.createElement("div");
    e0.className = "n-backend-hint";
    e0.textContent = _comfyT("当前没有映射参数，全部沿用工作流默认值。");
    panel.appendChild(e0);
  }
  node.wfParams.forEach((p, i) => {
    _appendComfyParamRow(panel, node, p, i, node.wfParams.length);
  });

  const candSel = document.createElement("select");
  {
    const o0 = document.createElement("option");
    o0.value = "";
    o0.textContent = _comfyT("（选择工作流节点字段…）");
    candSel.appendChild(o0);
    for (const c of meta.candidates || []) {
      if (_comfyHasSource(node, c.nodeId, c.field)) continue;
      const o = document.createElement("option");
      o.value = c.nodeId + "|" + c.field;
      o.textContent = (c.nodeTitle || c.classType || c.field) + " · " + c.field + " · " + c.type;
      candSel.appendChild(o);
    }
  }
  if (candSel.options.length > 1) {
    const addRow = document.createElement("div");
    addRow.className = "mgwf-row";
    candSel.className = "mgwf-grow";
    const promoteWith = (exposure) => {
      const v = String(candSel.value || "");
      if (!v) return;
      const [nid, field] = v.split("|");
      const c = (meta.candidates || []).find(
        (x) => String(x.nodeId) === String(nid) && String(x.field) === String(field),
      );
      if (!c) return;
      if (typeof pushHistory === "function") pushHistory();
      node.wfParams.push({
        key: _comfyUniqueKey(node, c.type + "_" + c.nodeId + "_" + c.field),
        label: c.nodeTitle || c.label || c.field,
        type: COMFY_WF_PARAM_TYPES.includes(c.type) ? c.type : "text",
        exposure,
        role: c.role || "",
        source: { nodeId: String(c.nodeId), field: String(c.field) },
        options: Array.isArray(c.options) ? c.options.slice() : undefined,
        min: c.min,
        max: c.max,
        step: c.step,
        defaultValue: c.currentValue,
      });
      if (typeof scheduleSave === "function") scheduleSave();
      if (typeof renderCanvas === "function") renderCanvas();
    };
    const bPort = document.createElement("button");
    bPort.className = "mini";
    bPort.textContent = "＋ " + _comfyT("添加为端口");
    bPort.onclick = (ev) => { ev.stopPropagation(); promoteWith("port"); };
    const bPanel = document.createElement("button");
    bPanel.className = "mini";
    bPanel.textContent = "＋ " + _comfyT("添加为面板");
    bPanel.onclick = (ev) => { ev.stopPropagation(); promoteWith("panel"); };
    addRow.appendChild(candSel);
    addRow.appendChild(bPort);
    addRow.appendChild(bPanel);
    panel.appendChild(addRow);
  }

  const resetRow = document.createElement("div");
  resetRow.className = "mgwf-row";
  const reset = document.createElement("button");
  reset.className = "mini";
  reset.textContent = _comfyT("恢复建议映射");
  reset.onclick = async (ev) => {
    ev.stopPropagation();
    if (typeof pushHistory === "function") pushHistory();
    const r = await api.comfyWfGet(pluginId, node.workflowId).catch(() => null);
    if (!r || !r.ok) {
      _comfyToast(_comfyT("读取工作流失败"), "err");
      return;
    }
    node.wfParams = (Array.isArray(r.suggestedParams) ? r.suggestedParams : []).map((p) =>
      Object.assign({ exposure: "port" }, p),
    );
    node.wfParamValues = {};
    node.wfOutputs = _comfyDefaultOutputsFromScan(node, r.scan || {});
    pruneComfyNodeWires(node);
    if (typeof scheduleSave === "function") scheduleSave();
    if (typeof renderCanvas === "function") renderCanvas();
  };
  resetRow.appendChild(reset);
  panel.appendChild(resetRow);
}

function _appendComfyParamRow(panel, node, p, index, total) {
  if (!p || !p.key) return;
  if (!node.wfParamValues || typeof node.wfParamValues !== "object") node.wfParamValues = {};
  const vals = node.wfParamValues;
  const row = document.createElement("div");
  row.className = "mgwf-row";

  const expBtn = document.createElement("button");
  expBtn.className = "mini mgwf-exp" + (p.exposure === "panel" ? " panel" : " port");
  const port = _comfyPortOfParam(node, p.key);
  expBtn.textContent = p.exposure === "panel" ? _comfyT("面板") : _comfyT("端口 ") + (port || "");
  expBtn.title = _comfyT("点击切换：端口（可从画布连线） / 面板（仅在设置面板填写，保持画布简洁）");
  expBtn.onclick = (ev) => {
    ev.stopPropagation();
    if (typeof pushHistory === "function") pushHistory();
    p.exposure = p.exposure === "panel" ? "port" : "panel";
    pruneComfyNodeWires(node);
    if (typeof scheduleSave === "function") scheduleSave();
    if (typeof renderCanvas === "function") renderCanvas();
  };

  const typeSel = document.createElement("select");
  typeSel.className = "mgwf-type";
  COMFY_WF_PARAM_TYPES.forEach((t) => {
    const o = document.createElement("option");
    o.value = t;
    o.textContent = t;
    if ((p.type || "text") === t) o.selected = true;
    typeSel.appendChild(o);
  });
  typeSel.addEventListener("change", () => {
    if (typeof pushHistory === "function") pushHistory();
    p.type = typeSel.value;
    delete vals[p.key];
    pruneComfyNodeWires(node);
    if (typeof scheduleSave === "function") scheduleSave();
    if (typeof renderCanvas === "function") renderCanvas();
  });

  const lab = document.createElement("input");
  lab.className = "mgwf-grow";
  lab.type = "text";
  lab.value = String(p.label || p.key);
  lab.addEventListener("change", () => {
    p.label = String(lab.value || "").trim() || p.key;
    if (typeof scheduleSave === "function") scheduleSave();
    if (typeof renderCanvas === "function") renderCanvas();
  });
  lab.addEventListener("mousedown", (ev) => ev.stopPropagation());
  lab.addEventListener("pointerdown", (ev) => ev.stopPropagation());

  const mv = (dir) => {
    const list = node.wfParams;
    const j = index + dir;
    if (j < 0 || j >= list.length) return;
    if (typeof pushHistory === "function") pushHistory();
    const [it] = list.splice(index, 1);
    list.splice(j, 0, it);
    pruneComfyNodeWires(node);
    if (typeof scheduleSave === "function") scheduleSave();
    if (typeof renderCanvas === "function") renderCanvas();
  };
  const btn = (text, title, fn, danger) => {
    const b = document.createElement("button");
    b.className = "mini" + (danger ? " danger" : "");
    b.textContent = text;
    b.title = title;
    b.disabled = !fn;
    if (fn) b.onclick = (ev) => { ev.stopPropagation(); fn(); };
    return b;
  };
  row.appendChild(expBtn);
  row.appendChild(typeSel);
  row.appendChild(lab);
  row.appendChild(btn("▲", _comfyT("上移"), index > 0 ? () => mv(-1) : null));
  row.appendChild(btn("▼", _comfyT("下移"), index < total - 1 ? () => mv(1) : null));
  row.appendChild(
    btn("✕", _comfyT("移除"), () => {
      if (typeof pushHistory === "function") pushHistory();
      const at = node.wfParams.indexOf(p);
      if (at >= 0) node.wfParams.splice(at, 1);
      delete vals[p.key];
      pruneComfyNodeWires(node);
      if (typeof scheduleSave === "function") scheduleSave();
      if (typeof renderCanvas === "function") renderCanvas();
    }, true),
  );
  panel.appendChild(row);

  /* 第二行：按参数类型自适应的直填控件 */
  const row2 = document.createElement("div");
  row2.className = "mgwf-row mgwf-row-sub";
  const cur = Object.prototype.hasOwnProperty.call(vals, p.key) ? vals[p.key] : p.defaultValue;
  const pType = String(p.type || "text").toLowerCase();

  if (Array.isArray(p.options) && p.options.length && (pType === "enum" || pType === "text")) {
    const sel = document.createElement("select");
    sel.className = "mgwf-grow";
    for (const opt of p.options) {
      const o = document.createElement("option");
      o.value = String(opt);
      o.textContent = String(opt);
      if (String(cur) === String(opt)) o.selected = true;
      sel.appendChild(o);
    }
    sel.dataset.wfParamKey = p.key;
    sel.addEventListener("change", () => {
      vals[p.key] = sel.value;
      _syncWfParamControls(node, p.key, sel.value, sel);
      if (typeof scheduleSave === "function") scheduleSave();
    });
    row2.appendChild(sel);
  } else if (pType === "boolean") {
    const chk = document.createElement("input");
    chk.type = "checkbox";
    chk.dataset.wfParamKey = p.key;
    chk.checked = cur === true || String(cur).toLowerCase() === "true";
    chk.addEventListener("change", () => {
      vals[p.key] = chk.checked;
      _syncWfParamControls(node, p.key, chk.checked, chk);
      if (typeof scheduleSave === "function") scheduleSave();
    });
    const txt = document.createElement("span");
    txt.className = "mgwf-src";
    txt.textContent = chk.checked ? _comfyT("开启") : _comfyT("关闭");
    chk.addEventListener("change", () => {
      txt.textContent = chk.checked ? _comfyT("开启") : _comfyT("关闭");
    });
    row2.appendChild(chk);
    row2.appendChild(txt);
  } else if (pType === "image_list") {
    const arr = Array.isArray(cur) ? cur : cur ? [String(cur)] : [];
    const hint = document.createElement("span");
    hint.className = "mgwf-src mgwf-grow";
    hint.textContent = _comfyT("多图列表：可直接向该端口连多条图像线（或点浏览多选，当前 ") + arr.length + _comfyT(" 张）");
    row2.appendChild(hint);
    const br = document.createElement("button");
    br.className = "mini";
    br.textContent = _comfyT("添加图片");
    br.onclick = async (ev) => {
      ev.stopPropagation();
      const api = typeof window !== "undefined" ? window.api : null;
      if (!api || typeof api.fileOpenDialog !== "function") return;
      const r = await api.fileOpenDialog({
        title: _comfyT("选择参考图像"),
        filters: [{ name: _comfyT("图像"), extensions: COMFY_WF_FILE_FILTERS.image }],
      });
      if (!r || !r.path) return;
      const next = Array.isArray(vals[p.key]) ? vals[p.key].slice() : [];
      next.push(r.path);
      vals[p.key] = next;
      hint.textContent = _comfyT("多图列表：已直填 ") + next.length + _comfyT(" 张（连线优先）");
      if (typeof scheduleSave === "function") scheduleSave();
    };
    row2.appendChild(br);
  } else {
    const inp = document.createElement("input");
    inp.type = pType === "number" || pType === "seed" ? "number" : "text";
    if (inp.type === "number") {
      if (p.min != null && Number.isFinite(Number(p.min))) inp.min = String(p.min);
      if (p.max != null && Number.isFinite(Number(p.max))) inp.max = String(p.max);
      if (p.step != null && Number.isFinite(Number(p.step))) inp.step = String(p.step);
    }
    inp.className = "mgwf-grow";
    inp.dataset.wfParamKey = p.key;
    inp.value = cur == null ? "" : String(cur);
    inp.placeholder = _comfyT("留空 = 用工作流默认值");
    inp.addEventListener("input", () => {
      const raw = inp.value;
      if (raw === "") delete vals[p.key];
      else vals[p.key] = inp.type === "number" ? Number(raw) : raw;
      _syncWfParamControls(node, p.key, raw === "" ? "" : vals[p.key], inp);
    });
    inp.addEventListener("change", () => {
      if (typeof scheduleSave === "function") scheduleSave();
    });
    inp.addEventListener("mousedown", (ev) => ev.stopPropagation());
    inp.addEventListener("pointerdown", (ev) => ev.stopPropagation());
    row2.appendChild(inp);

    if (COMFY_WF_FILE_TYPES.includes(pType)) {
      const br = document.createElement("button");
      br.className = "mini";
      br.textContent = _comfyT("浏览");
      br.onclick = async (ev) => {
        ev.stopPropagation();
        const api = typeof window !== "undefined" ? window.api : null;
        if (!api || typeof api.fileOpenDialog !== "function") return;
        const r = await api.fileOpenDialog({
          title: _comfyT("选择素材文件"),
          filters: [{ name: _comfyT("素材文件"), extensions: COMFY_WF_FILE_FILTERS[pType] || ["*"] }],
        });
        if (!r || !r.path) return;
        vals[p.key] = r.path;
        inp.value = r.path;
        if (typeof scheduleSave === "function") scheduleSave();
      };
      row2.appendChild(br);
    }
  }
  const src = p.source || {};
  const note = document.createElement("span");
  note.className = "mgwf-src";
  note.textContent = "#" + String(src.nodeId || "?") + "." + String(src.field || "?") + (p.stale ? " · " + _comfyT("失效") : "");
  row2.appendChild(note);
  panel.appendChild(row2);
}

function _readPortWireValues(node, port) {
  const wf = typeof S !== "undefined" && S ? S.wf : null;
  if (!wf || !Array.isArray(wf.wires)) return [];
  const list = wf.wires.filter((w) => w && !w.rel && w.to === node.id && Number(w.toIndex) === Number(port));
  const out = [];
  for (const w of list) {
    if (typeof wireFromIsControl === "function" && wireFromIsControl(w)) continue;
    const src = typeof nodeById === "function" ? nodeById(w.from) : null;
    if (!src) continue;
    const v = typeof valueForInput === "function" ? valueForInput(src, Number(w.fromIndex || 0), node) : null;
    if (v != null) out.push(v);
  }
  return out;
}

/** 收集自定义 ComfyUI 工作流节点本次执行参数（连线值优先于直填值，支持 image_list / 多输出 / 摇数） */
function collectComfyCustomRunPayload(node) {
  const params = Array.isArray(node && node.wfParams) ? node.wfParams : [];
  const pv = node && node.wfParamValues && typeof node.wfParamValues === "object" ? node.wfParamValues : {};
  const portParams = comfyCustomPortParams(node);
  const portIndexByKey = new Map();
  portParams.forEach((p, idx) => portIndexByKey.set(String(p.key), idx + 1));

  const wfValues = {};
  let rolledSeed = null;
  for (const p of params) {
    if (!p || !p.key) continue;
    const key = String(p.key);
    const pType = String(p.type || "text").toLowerCase();
    const port = portIndexByKey.get(key);
    const wiredVals = port != null ? _readPortWireValues(node, port) : [];

    if (pType === "image_list") {
      const imgs = [];
      for (const v of wiredVals) {
        const fp = _comfyPlainPath((v && (v.path || v.url || v.text)) || "");
        if (fp) imgs.push(fp);
      }
      if (!imgs.length && Array.isArray(pv[key])) {
        for (const item of pv[key]) {
          const fp = _comfyPlainPath(item);
          if (fp) imgs.push(fp);
        }
      }
      if (imgs.length) wfValues[key] = imgs;
      continue;
    }

    if (wiredVals.length) {
      const first = wiredVals[0];
      if (pType === "image" || pType === "mask" || pType === "video" || pType === "audio") {
        const fp = _comfyPlainPath((first && (first.path || first.url || first.text)) || "");
        if (fp) wfValues[key] = fp;
      } else if (pType === "number" || pType === "seed") {
        const num = Number((first && (first.text != null ? first.text : first)) || "");
        if (Number.isFinite(num)) wfValues[key] = num;
      } else if (pType === "boolean") {
        const raw = first && first.text != null ? first.text : first;
        wfValues[key] = raw === true || /^(true|1|yes|on)$/i.test(String(raw || "").trim());
      } else {
        const txt = String((first && (first.text != null ? first.text : first.path)) || "");
        if (txt !== "") wfValues[key] = txt;
      }
      continue;
    }

    if (pType === "seed" && node.rerollSeed !== false) {
      const cur = Number.isFinite(Number(pv[key]))
        ? Number(pv[key])
        : Number.isFinite(Number(p.defaultValue))
          ? Number(p.defaultValue)
          : Math.floor(Math.random() * 1000000);
      const nextSeed = typeof nextMediaGenSeed === "function" ? nextMediaGenSeed(node) : (cur + 1) % 2147483647;
      pv[key] = nextSeed;
      wfValues[key] = nextSeed;
      if (rolledSeed == null) rolledSeed = nextSeed;
      continue;
    }

    if (Object.prototype.hasOwnProperty.call(pv, key) && pv[key] !== "" && pv[key] != null) {
      if (pType === "image" || pType === "mask" || pType === "video" || pType === "audio") {
        const fp = _comfyPlainPath(pv[key]);
        if (fp) wfValues[key] = fp;
      } else {
        wfValues[key] = pv[key];
      }
    }
  }

  let topSeed = rolledSeed;
  if (topSeed == null) {
    if (node && node.rerollSeed !== false) {
      if (typeof nextMediaGenSeed === "function") {
        topSeed = nextMediaGenSeed(node);
      } else {
        let s = Math.floor(Number(node.seed));
        if (!Number.isFinite(s)) s = 0;
        s = s + 1 > 2147483647 ? 0 : s + 1;
        node.seed = s;
        topSeed = s;
      }
    } else if (node && Number.isFinite(Number(node.seed))) {
      topSeed = Math.floor(Number(node.seed));
    }
  }

  const wfOutputs = comfyCustomOutputSpecs(node);
  const res = {
    customWorkflowId: String((node && node.workflowId) || "").trim(),
    customOutputNodeId: String((node && node.customOutputNodeId) || (wfOutputs[0] && wfOutputs[0].nodeId) || ""),
    wfOutputs,
    wfParams: params,
    wfValues,
    wfParamValues: wfValues,
  };
  if (Number.isFinite(topSeed)) res.seed = topSeed;
  return res;
}

function _syncWfParamControls(node, key, val, exceptEl) {
  if (typeof document === "undefined" || !node || !key) return;
  const scope = document.getElementById("ovBody") || document;
  const list = scope.querySelectorAll("[data-wf-param-key]");
  for (const el of list) {
    if (el === exceptEl) continue;
    if (el.getAttribute("data-wf-param-key") !== String(key)) continue;
    if (el.type === "checkbox") el.checked = !!val && String(val).toLowerCase() !== "false";
    else el.value = val == null ? "" : String(val);
  }
}

function comfyCustomSettingsSignature(node) {
  if (!isCustomComfyNode(node)) return "builtin";
  const meta = node.wfMeta || null;
  const list = Array.isArray(node.wfParams) ? node.wfParams : [];
  const paramSig = list
    .map((p) => (p ? [p.key || "", p.type || "", p.exposure || "", p.stale ? "1" : "0"].join(":") : ""))
    .join(",");
  const metaSig = meta
    ? [
        meta.executable !== false ? "1" : "0",
        Array.isArray(meta.candidates) ? meta.candidates.length : -1,
        meta.modelsReady !== false ? "1" : "0",
        Array.isArray(meta.outputs) ? meta.outputs.length : 0,
      ].join(":")
    : "nometa";
  return "custom:" + String(node.workflowId || "") + "|" + metaSig + "|" + paramSig;
}

function appendComfyMappedParamSettings(ctx, node, opts) {
  if (!ctx || !node || !isCustomComfyNode(node)) return;
  const o = opts || {};
  const list = (Array.isArray(node.wfParams) ? node.wfParams : []).filter((p) => p && p.key && !p.stale);
  const visibleParams = list.filter((p) => {
    if (p.type === "seed") return false;
    if (node.kind === "video_gen" || o.onlyExtra) {
      if (["text", "image", "video", "audio", "mask", "image_list"].includes(String(p.type || ""))) return false;
      if (typeof h3WfAlignedFieldOf === "function" && h3WfAlignedFieldOf(p, list)) return false;
    }
    return true;
  });
  if (!visibleParams.length) return;
  if (!node.wfParamValues || typeof node.wfParamValues !== "object") node.wfParamValues = {};
  const vals = node.wfParamValues;
  const api = typeof window !== "undefined" ? window.api : null;

  ctx.section(node.kind === "video_gen" ? _comfyT("工作流专属参数") : _comfyT("工作流参数"), {
    tip: _comfyT("可直接在此调节，也可通过 9001 参数端子接入 JSON 按参数键名覆写。"),
  });

  for (const p of visibleParams) {
    const src = p.source || {};
    const pType = String(p.type || "text").toLowerCase();
    const hasVal = Object.prototype.hasOwnProperty.call(vals, p.key);
    const rawCur = hasVal ? vals[p.key] : p.defaultValue;
    const isOptPlaceholder =
      typeof rawCur === "string" && /^__optional_[a-z0-9_]+__$/i.test(rawCur.trim());
    const cur = isOptPlaceholder ? "" : rawCur;
    const labelText = String(p.label || p.key);
    const tip =
      node.kind === "video_gen"
        ? _comfyT("参数键：") + p.key + _comfyT("（可在 9001 参数端子按此键名覆写）")
        : _comfyT("JSON 键：") +
          p.key +
          " · #" +
          String(src.nodeId || "?") +
          "." +
          String(src.field || "?") +
          _comfyT("（可在 9001 参数端子按此键名覆写）");

    if (Array.isArray(p.options) && p.options.length && (pType === "enum" || pType === "text")) {
      const sel = document.createElement("select");
      sel.dataset.wfParamKey = p.key;
      for (const opt of p.options) {
        const o = document.createElement("option");
        o.value = String(opt);
        o.textContent = String(opt);
        if (String(cur) === String(opt)) o.selected = true;
        sel.appendChild(o);
      }
      sel.addEventListener("change", () => {
        vals[p.key] = sel.value;
        _syncWfParamControls(node, p.key, sel.value, sel);
        if (typeof ctx.commit === "function") ctx.commit();
      });
      ctx.field(labelText, sel, { tip });
    } else if (pType === "boolean") {
      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.dataset.wfParamKey = p.key;
      chk.checked = cur === true || String(cur).toLowerCase() === "true" || cur === 1;
      chk.addEventListener("change", () => {
        vals[p.key] = !!chk.checked;
        _syncWfParamControls(node, p.key, !!chk.checked, chk);
        if (typeof ctx.commit === "function") ctx.commit();
      });
      const lab = ctx.field(labelText, chk, { tip });
      if (lab && lab.classList) lab.classList.add("nsf-check");
    } else if (pType === "image_list") {
      const arr = Array.isArray(cur) ? cur : cur ? [String(cur)] : [];
      const wrap = document.createElement("div");
      wrap.className = "nsf-ctl";
      const hint = document.createElement("span");
      hint.className = "mgwf-src";
      hint.style.flex = "1 1 auto";
      hint.textContent = _comfyT("已选 ") + arr.length + _comfyT(" 张（连线优先）");
      const br = document.createElement("button");
      br.type = "button";
      br.className = "mini";
      br.textContent = _comfyT("添加图片");
      br.onclick = async (ev) => {
        ev.stopPropagation();
        if (!api || typeof api.fileOpenDialog !== "function") return;
        const r = await api.fileOpenDialog({
          title: _comfyT("选择参考图像"),
          filters: [{ name: _comfyT("图像"), extensions: COMFY_WF_FILE_FILTERS.image }],
        });
        if (!r || !r.path) return;
        const next = Array.isArray(vals[p.key]) ? vals[p.key].slice() : [];
        next.push(r.path);
        vals[p.key] = next;
        hint.textContent = _comfyT("已选 ") + next.length + _comfyT(" 张（连线优先）");
        if (typeof ctx.commit === "function") ctx.commit();
      };
      wrap.appendChild(hint);
      wrap.appendChild(br);
      ctx.field(labelText, wrap, { tip, span: true });
    } else if (COMFY_WF_FILE_TYPES.includes(pType)) {
      const wrap = document.createElement("div");
      wrap.className = "nsf-ctl";
      const inp = document.createElement("input");
      inp.type = "text";
      inp.dataset.wfParamKey = p.key;
      inp.value = cur == null ? "" : String(cur);
      inp.placeholder = _comfyT("可选：接左侧端子或选择本地文件");
      inp.addEventListener("input", () => {
        const raw = inp.value;
        if (raw === "") delete vals[p.key];
        else vals[p.key] = raw;
        _syncWfParamControls(node, p.key, raw, inp);
      });
      inp.addEventListener("change", () => {
        if (typeof ctx.commit === "function") ctx.commit();
      });
      const br = document.createElement("button");
      br.type = "button";
      br.className = "mini";
      br.textContent = _comfyT("浏览");
      br.onclick = async (ev) => {
        ev.stopPropagation();
        if (!api || typeof api.fileOpenDialog !== "function") return;
        const r = await api.fileOpenDialog({
          title: _comfyT("选择素材文件"),
          filters: [{ name: _comfyT("素材文件"), extensions: COMFY_WF_FILE_FILTERS[pType] || ["*"] }],
        });
        if (!r || !r.path) return;
        vals[p.key] = r.path;
        inp.value = r.path;
        _syncWfParamControls(node, p.key, r.path, inp);
        if (typeof ctx.commit === "function") ctx.commit();
      };
      wrap.appendChild(inp);
      wrap.appendChild(br);
      ctx.field(labelText, wrap, { tip, span: true });
    } else if (pType === "number" || pType === "seed") {
      const inp = document.createElement("input");
      inp.type = "number";
      inp.dataset.wfParamKey = p.key;
      if (p.min != null && Number.isFinite(Number(p.min))) inp.min = String(p.min);
      if (p.max != null && Number.isFinite(Number(p.max))) inp.max = String(p.max);
      if (p.step != null && Number.isFinite(Number(p.step))) inp.step = String(p.step);
      inp.value = cur == null ? "" : String(cur);
      inp.placeholder = _comfyT("留空 = 用工作流默认值 ") + String(p.defaultValue == null ? "" : p.defaultValue);
      inp.addEventListener("input", () => {
        const raw = inp.value;
        if (raw === "") delete vals[p.key];
        else vals[p.key] = Number(raw);
        _syncWfParamControls(node, p.key, raw === "" ? "" : Number(raw), inp);
      });
      inp.addEventListener("change", () => {
        if (typeof ctx.commit === "function") ctx.commit();
      });
      ctx.field(labelText, inp, { tip });
    } else {
      const ta = document.createElement("textarea");
      ta.rows = 2;
      ta.dataset.wfParamKey = p.key;
      ta.value = cur == null ? "" : String(cur);
      ta.placeholder = _comfyT("留空 = 用工作流默认值");
      ta.addEventListener("input", () => {
        const raw = ta.value;
        if (raw === "") delete vals[p.key];
        else vals[p.key] = raw;
        _syncWfParamControls(node, p.key, raw, ta);
      });
      ta.addEventListener("change", () => {
        if (typeof ctx.commit === "function") ctx.commit();
      });
      ctx.field(labelText, ta, { tip, span: true });
    }
  }
}

if (typeof window !== "undefined") {
  window.MTNodeComfyWf = {
    COMFY_NODE_REGISTRY,
    isComfyWorkflowNode,
    isCustomComfyNode,
    comfyPluginIdOfNode,
    comfyCustomPortParams,
    comfyCustomInputCount,
    comfyCustomInputMeta,
    comfyCustomOutputSpecs,
    comfyCustomOutputCount,
    comfyCustomOutputMeta,
    loadComfyWorkflowLibrary,
    setComfyNodeWorkflow,
    refreshComfyNodeWorkflow,
    appendComfyWorkflowControls,
    appendComfyMappedParamSettings,
    comfyCustomSettingsSignature,
    collectComfyCustomRunPayload,
    pruneComfyNodeWires,
  };
}
