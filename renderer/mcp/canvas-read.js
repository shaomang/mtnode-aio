/* renderer/mcp/canvas-read.js — MCP 快速读图（canvasRead / 参数表 / 后端目录 / 媒体路径） */
(function () {
  "use strict";
  const P = (window._MTMcpParts = window._MTMcpParts || {});
  const { t, wfNow, contentHashOf, snap8, clipReadStr, basenameOf, fastContentHash, resolveSuperInWf } = P;
  const nodeResult = (...a) => P.nodeResult(...a);
  const canvasManage = (...a) => P.canvasManage(...a);

  /* ── 快速读图（canvasRead）与画布管理（canvasManage）──────────────────────── */






  function collectScopeIds(wf, host, depth) {
    const out = new Set([host.id]);
    const nodes = (wf && Array.isArray(wf.nodes) && wf.nodes) || [];
    const queue = [host.id];
    while (queue.length) {
      const cur = queue.shift();
      for (const n of nodes) {
        if (!n || out.has(n.id)) continue;
        if (String(n.parentSuperId || "") !== cur) continue;
        out.add(n.id);
        if (depth === "all") queue.push(n.id);
      }
    }
    return out;
  }

  function primaryBodyText(n) {
    if (!n) return "";
    if (n.kind === "input_text" || n.kind === "remotion") return String(n.text || "");
    if (n.kind === "agent_task") return String(n.task || "");
    return String(n.prompt || n.text || n.task || "");
  }

  const READ_SKIP_KEYS = new Set([
    "id", "kind", "title", "x", "y", "w", "h", "parentSuperId", "ro",
    "superIo", "superIoIndex", "selected", "collapsed", "expanded", "convH", "inputH",
    "note", "tags", "dev", "devKind", "devStatus", "devColor",
    "output", "batchOutputs", "attemptOutputs", "attemptsDone", "attemptIdx",
    "error", "lastError", "ranAt", "running", "status", "progress",
    "savedPath", "savedPaths", "savedAt", "savedDir", "autoSavePath", "saveAt",
    "boundFromId", "boundSaveId", "portOutputs", "outputPaths", "outputText",
    "messages", "artifacts", "agentSessionId", "refSource", "remotionPct", "promptReview",
    "wfMeta", "wfParams", "bgRmPairs", "qa", "qaVerdict", "building", "builtAt",
    "asrText", "aaSummary", "aaDurationSec", "aaSpectrogram", "aaOverlay", "aaJsonPath",
    "judgeResult", "waitReady", "timerNextAt", "formMtime", "formStamp", "appMissing", "appSessionId",
    "videoPortV2", "videoPortV3", "videoPortV4", "videoPortV5", "remotionPortsV2", "qaOutV3",
    "text", "prompt", "task", "jscode", "tsx", "tsxTsx", "remotionFiles",
    "rows", "values", "popupText", "entries", "items", "files", "lyrics", "abc", "srcText", "refText",
    "imageAsset", "mediaAsset", "anyFile", "ports", "paramKeys", "assetItems",
  ]);

  function isPlainConfigObj(v) {
    return !!v && typeof v === "object" && !Array.isArray(v);
  }

  function sameConfigValue(a, b) {
    if (a === b) return true;
    if (a == null || b == null) return false;
    if (typeof a !== "object" || typeof b !== "object") return false;
    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch (_) {
      return false;
    }
  }

  function isEmptyConfigValue(v) {
    if (v === undefined || v === "" || v === false) return true;
    if (Array.isArray(v) && v.length === 0) return true;
    if (isPlainConfigObj(v) && Object.keys(v).length === 0) return true;
    return false;
  }

  function cloneJsonSafe(v) {
    if (v == null || typeof v !== "object") return v;
    try {
      return JSON.parse(JSON.stringify(v));
    } catch (_) {
      return v;
    }
  }

  function collectNodeConfigFields(n, view, item) {
    const defaults =
      typeof NODE_DEFAULTS === "object" && NODE_DEFAULTS && NODE_DEFAULTS[n.kind]
        ? NODE_DEFAULTS[n.kind]
        : null;
    const keys = new Set([
      "providerId", "provider", "model", "size", "savePath", "waitPath",
      "ctrlAction", "batchLoop", "batchConfig", "batchInputMode",
      "tool", "toolConfig", "fnName", "inputs", "outputs",
      "useCloudCompute", "globalRefs", "workflowId", "customOutputNodeId",
      "wfParamValues", "wfPortMap", "wfOutputs", "pluginParams",
      "videoMode", "duration", "outputRes", "outputPath", "execPath",
      "dbNodeId", "dbName", "subFolder", "devPath", "sourceName", "formName",
      "assetId", "assetRel", "assetName", "assetDesc", "popupTitle", "appId", "appTitle",
      "bgRmTol", "bgRmSoft", "bgRmAlign", "postEnabled", "postInterp",
    ]);
    if (defaults) {
      for (const k of Object.keys(defaults)) keys.add(k);
    }
    if (typeof NParam === "object" && NParam && typeof NParam.eligible === "function" && NParam.eligible(n)) {
      for (const s of NParam.schemaOf(n)) {
        if (s && s.key) keys.add(s.key);
      }
    }
    for (const k of Object.keys(n)) keys.add(k);

    for (const k of keys) {
      if (READ_SKIP_KEYS.has(k) || /^_|^np|Status$/.test(k)) continue;
      if (!Object.prototype.hasOwnProperty.call(n, k)) continue;
      const val = n[k];
      if (val === undefined) continue;
      if (view === "full") {
        item[k] = cloneJsonSafe(val);
      } else {
        const hasDef = !!(defaults && Object.prototype.hasOwnProperty.call(defaults, k));
        if ((hasDef && !sameConfigValue(val, defaults[k])) || !isEmptyConfigValue(val)) {
          item[k] = cloneJsonSafe(val);
        }
      }
    }

    if (Array.isArray(n.wfParams) && n.wfParams.length) {
      item.wfParams = n.wfParams
        .filter((p) => p && p.key)
        .map((p) => ({
          key: p.key,
          label: p.label || p.key,
          type: p.type || "text",
          exposure: p.exposure || "port",
          ...(p.defaultValue !== undefined ? { defaultValue: p.defaultValue } : {}),
          ...(Array.isArray(p.options) && p.options.length ? { options: p.options } : {}),
        }));
    }
  }

  function buildNodeParamSchema(n) {
    const out = [];
    const seen = new Set();
    const defaults =
      typeof NODE_DEFAULTS === "object" && NODE_DEFAULTS && NODE_DEFAULTS[n.kind]
        ? NODE_DEFAULTS[n.kind]
        : null;
    if (typeof NParam === "object" && NParam && typeof NParam.eligible === "function" && NParam.eligible(n)) {
      for (const s of NParam.schemaOf(n)) {
        if (!s || !s.key || seen.has(s.key)) continue;
        seen.add(s.key);
        const rec = { key: s.key, type: s.type || typeof n[s.key] };
        if (s.def !== undefined) rec.def = cloneJsonSafe(s.def);
        if (s.now !== undefined) rec.now = cloneJsonSafe(s.now);
        if (s._wfParam && s._wfParam.label) rec.label = s._wfParam.label;
        if (s._wfParam && Array.isArray(s._wfParam.options) && s._wfParam.options.length) {
          rec.options = s._wfParam.options;
        }
        out.push(rec);
      }
    }
    if (defaults) {
      for (const k of Object.keys(defaults)) {
        if (seen.has(k) || READ_SKIP_KEYS.has(k) || /^_|^np|Status$/.test(k)) continue;
        seen.add(k);
        const dv = defaults[k];
        const t = Array.isArray(dv) ? "array" : dv && typeof dv === "object" ? "object" : typeof dv;
        out.push({ key: k, type: t, def: cloneJsonSafe(dv), now: cloneJsonSafe(n[k]) });
      }
    }
    const pDef = typeof pluginNodeDef === "function" ? pluginNodeDef(n) : null;
    if (pDef && Array.isArray(pDef.params)) {
      for (const pd of pDef.params) {
        if (!pd || !pd.id || seen.has(pd.id)) continue;
        seen.add(pd.id);
        const rec = {
          key: pd.id,
          type: pd.type === "number" ? "number" : pd.type === "checkbox" ? "boolean" : "string",
          label: typeof pd.label === "object" ? String(pd.label.zh || pd.label.en || pd.id) : String(pd.label || pd.id),
          def: pd.def,
          now: n.pluginParams && n.pluginParams[pd.id] !== undefined ? n.pluginParams[pd.id] : pd.def,
        };
        if (Array.isArray(pd.options) && pd.options.length) rec.options = pd.options;
        out.push(rec);
      }
    }
    if (Array.isArray(n.wfParams)) {
      for (const wp of n.wfParams) {
        if (!wp || !wp.key || seen.has(wp.key)) continue;
        seen.add(wp.key);
        const rec = {
          key: wp.key,
          type: wp.type || "text",
          label: wp.label || wp.key,
          def: wp.defaultValue,
          now: n.wfParamValues && Object.prototype.hasOwnProperty.call(n.wfParamValues, wp.key)
            ? n.wfParamValues[wp.key]
            : wp.defaultValue,
        };
        if (Array.isArray(wp.options) && wp.options.length) rec.options = wp.options;
        out.push(rec);
      }
    }
    return out;
  }

  function compactLoraItem(l) {
    return {
      filename: String((l && (l.filename || l.name)) || ""),
      name: String((l && (l.name || l.filename)) || ""),
      installed: !(l && l.installed === false),
      triggerWords: String((l && l.triggerWords) || ""),
      defaultStrength: l && l.defaultStrength != null ? Number(l.defaultStrength) : 0.85,
    };
  }

  async function collectBackendCatalogs(wf, api) {
    const out = {};
    if (api && typeof api.krea2ListLoras === "function") {
      try {
        const res = await api.krea2ListLoras();
        const items = Array.isArray(res) ? res : (res && (res.loras || res.items)) || [];
        out.krea2Loras = items.map(compactLoraItem);
      } catch (_) {}
    }
    if (api && typeof api.mossimageListLoras === "function") {
      try {
        const res = await api.mossimageListLoras();
        const items = Array.isArray(res) ? res : (res && (res.loras || res.items)) || [];
        out.mossimageLoras = items.map(compactLoraItem);
      } catch (_) {}
    }
    if (api && typeof api.comfyWfList === "function") {
      const reg =
        typeof COMFY_NODE_REGISTRY === "object" && COMFY_NODE_REGISTRY
          ? COMFY_NODE_REGISTRY
          : {
              video_gen: { pluginId: "minimax-h3" },
              flux3klein_gen: { pluginId: "flux3-klein-local" },
              qwenimage_gen: { pluginId: "qwen-image-local" },
              krea2_gen: { pluginId: "krea2-local" },
              mossimage_gen: { pluginId: "moss-image-local" },
              infinitetalk_gen: { pluginId: "infinitetalk-local" },
            };
      const wfs = {};
      for (const [kind, info] of Object.entries(reg)) {
        if (!info || !info.pluginId) continue;
        try {
          const r = await api.comfyWfList(info.pluginId);
          const list = Array.isArray(r) ? r : (r && (r.items || r.workflows)) || [];
          if (list.length) {
            wfs[kind] = list.map((w) => ({
              id: String(w.id || ""),
              title: String(w.title || w.name || w.id || ""),
              group: String(w.group || ""),
              executable: w.executable !== false,
            }));
          }
        } catch (_) {}
      }
      if (Object.keys(wfs).length) out.comfyWorkflows = wfs;
    }
    if (typeof pluginNodeDefs === "function") {
      const defs = pluginNodeDefs() || [];
      if (defs.length) {
        out.userPluginKinds = defs.map((d) => ({
          kind: d.kind,
          title: typeof d.title === "object" ? String(d.title.zh || d.title.en || d.id) : String(d.title || d.id || ""),
          pluginId: d.pluginId || "",
          inputs: (d.inputs || []).map((p) => ({ id: p.id, kind: p.kind, label: p.label })),
          outputs: (d.outputs || []).map((p) => ({ id: p.id, kind: p.kind, label: p.label })),
          params: (d.params || []).map((p) => ({ id: p.id, type: p.type, def: p.def })),
        }));
      }
    } else if (api && typeof api.userPluginsNodes === "function") {
      try {
        const list = await api.userPluginsNodes();
        if (Array.isArray(list) && list.length) out.userPluginKinds = list;
      } catch (_) {}
    }
    return out;
  }

  function mediaPathsForNode(n) {
    const out = [];
    const push = (slot, role, p) => {
      const s = String(p || "").trim();
      if (s) out.push({ slot, role, path: s });
    };
    if (!n) return out;
    push("imageAsset", "input", n.imageAsset);
    if (Array.isArray(n.entries)) {
      for (let i = 0; i < n.entries.length; i++) {
        if (n.entries[i] && n.entries[i].path) push("entries[" + i + "]", "input", n.entries[i].path);
      }
    }
    push("mediaAsset", "input", n.mediaAsset);
    push("anyFile", "input", n.anyFile);
    if (Array.isArray(n.files)) {
      for (let i = 0; i < n.files.length; i++) {
        const f = n.files[i];
        push("files[" + i + "]", "input", typeof f === "string" ? f : f && (f.path || f.file));
      }
    }
    if (n.kind === "input_batch" && Array.isArray(n.items)) {
      for (let i = 0; i < n.items.length; i++) {
        const it = n.items[i];
        if (!it || typeof it !== "object") continue;
        if (it.path) push("items[" + i + "]", "input", it.path);
        if (it.value && typeof it.value === "object" && it.value.path) push("items[" + i + "].value", "input", it.value.path);
        if (it.values && typeof it.values === "object") {
          for (const [k, v] of Object.entries(it.values)) {
            if (v && typeof v === "object" && v.path) push("items[" + i + "]." + k, "input", v.path);
          }
        }
      }
    }
    if (n.kind === "input_form" && n.values && typeof n.values === "object") {
      for (const [k, v] of Object.entries(n.values)) {
        if (v && typeof v === "object" && !Array.isArray(v) && v.path) {
          push("values." + k, "input", v.path);
        } else if (Array.isArray(v)) {
          for (let ri = 0; ri < v.length; ri++) {
            const rv = v[ri] && v[ri].values;
            if (!rv || typeof rv !== "object") continue;
            for (const [sk, sv] of Object.entries(rv)) {
              if (sv && typeof sv === "object" && sv.path) push("values." + k + "[" + ri + "]." + sk, "input", sv.path);
            }
          }
        }
      }
    }
    push("outputPath", "output", n.outputPath);
    push("savePath", "output", n.savePath);
    return out;
  }

  async function canvasRead(params) {
    const p = params || {};
    const wf = p.canvas ? await window.MTNodeMcp.resolveWf(p.canvas) : wfNow();
    if (!wf) return { ok: false, error: "NO_CANVAS", message: "没有可用的画布" };

    const exec = async () => {
      const hash = fastContentHash(wf) || (await contentHashOf(wf));
    if (p.cachedHash && !p.force && hash && hash === p.cachedHash) {
      return {
        ok: true,
        _compact: true,
        unchanged: true,
        workflow: { id: String(wf.id || ""), name: String(wf.name || "") },
        contentHash: hash,
      };
    }

    const view =
      p.view === "index" || p.view === "layout" || p.view === "config" || p.view === "full"
        ? p.view
        : p.detail === "minimal"
          ? "index"
          : p.detail === "standard"
            ? "config"
            : p.detail === "full"
              ? "full"
              : Array.isArray(p.ids) && p.ids.length && p.bodies !== false
                ? "full"
                : "index";
    const wantBodies = typeof p.bodies === "boolean" ? p.bodies : view === "full";
    const bodyLimit = Math.max(0, Math.round(Number(p.bodyLimit) || 0));
    const query = String(p.query || "").trim();
    const snippetLen =
      p.snippetLen !== undefined && p.snippetLen !== null
        ? Math.max(0, Math.round(Number(p.snippetLen) || 0))
        : query
          ? 100
          : 0;
    const offset = Math.max(0, Math.round(Number(p.offset) || 0));
    const limit = Math.max(0, Math.round(Number(p.limit) || 0));
    const secList = Array.isArray(p.sections) ? p.sections.map((s) => String(s).trim()).filter(Boolean) : [];
    const secSet = new Set(secList);

    const allNodes = Array.isArray(wf.nodes) ? wf.nodes : [];
    const superChildren = new Map();
    const nonIoNodes = [];
    for (const n of allNodes) {
      if (!n) continue;
      if (typeof isSuperIoNode === "function" ? isSuperIoNode(n) : !!n.superIo) continue;
      nonIoNodes.push(n);
      if (n.parentSuperId) {
        superChildren.set(n.parentSuperId, (superChildren.get(n.parentSuperId) || 0) + 1);
      }
    }

    let scopeSet = null;
    let scopeInfo = null;
    if (p.scope && String(p.scope).trim() && !["global", "all", "*"].includes(String(p.scope).trim())) {
      const scRes = resolveSuperInWf(wf, p.scope);
      if (scRes && scRes.host) {
        const depth = p.scopeDepth === "all" ? "all" : "direct";
        scopeSet = collectScopeIds(wf, scRes.host, depth);
        scopeInfo = { hostId: scRes.host.id, hostTitle: scRes.host.title || "", depth };
      } else if (scRes && scRes.error) {
        scopeInfo = { error: scRes.error };
      }
    }

    let groupSet = null;
    if (p.group) {
      const gToken = String(p.group).trim();
      const gHit = (wf.groups || []).find((g) => g && (g.id === gToken || g.title === gToken));
      groupSet = new Set(gHit && Array.isArray(gHit.nodeIds) ? gHit.nodeIds : []);
    }

    const idSet = Array.isArray(p.ids) && p.ids.length ? new Set(p.ids.map(String)) : null;
    const kindSet = Array.isArray(p.kinds) && p.kinds.length ? new Set(p.kinds.map(String)) : null;
    const qLower = query.toLowerCase();

    const matched = nonIoNodes.filter((n) => {
      if (scopeSet && !scopeSet.has(n.id)) return false;
      if (groupSet && !groupSet.has(n.id)) return false;
      if (idSet && !idSet.has(n.id) && !idSet.has(String(n.title || ""))) return false;
      if (kindSet && !kindSet.has(n.kind)) return false;
      if (qLower) {
        const hay = [
          n.title,
          n.note,
          n.text,
          n.prompt,
          n.task,
          n.sourceName,
          n.mediaAsset,
          n.anyFile,
          n.formName,
          n.assetName,
          n.popupTitle,
          n.popupText,
          Array.isArray(n.tags) ? n.tags.join(" ") : "",
        ]
          .filter(Boolean)
          .join("\n")
          .toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });

    const totalMatched = matched.length;
    const paged =
      offset > 0 || limit > 0
        ? matched.slice(offset, limit > 0 ? offset + limit : undefined)
        : matched;

    const needPorts = (view === "config" || view === "full" || secSet.has("ports")) && typeof MTCanvasDoc === "object" && MTCanvasDoc;
    const docHost = needPorts && typeof canvasDocHost === "function" ? canvasDocHost() : null;

    const outNodes = [];
    const assetLoadTasks = [];
    for (const n of paged) {
      const item = {
        id: n.id,
        kind: n.kind,
        title: n.title || "",
        x: n.x,
        y: n.y,
      };
      if (view !== "index") {
        item.w = n.w;
        item.h = n.h;
      }
      if (n.parentSuperId) item.parentSuperId = n.parentSuperId;
      if (n.note) item.note = view === "index" ? clipReadStr(n.note, 80) : n.note;
      if (n.running) item.running = true;

      if (n.kind === "input_text" && typeof n.text === "string" && n.text.length) item.textLen = n.text.length;
      if (typeof n.prompt === "string" && n.prompt.length) item.promptLen = n.prompt.length;
      if (typeof n.task === "string" && n.task.length) item.taskLen = n.task.length;
      if (n.kind === "function" && typeof n.jscode === "string" && n.jscode.length) item.jscodeLen = n.jscode.length;

      if (n.kind === "input_image") {
        if (n.batch && Array.isArray(n.entries)) {
          const valid = n.entries.filter((e) => e && e.path);
          if (valid.length) {
            item.imageCount = valid.length;
            item.image = String(valid[0].title || basenameOf(valid[0].path));
          }
        } else if (n.imageAsset) {
          item.image = String(n.sourceName || basenameOf(n.imageAsset));
        }
      }
      if (n.kind === "input_audio" && n.mediaAsset) {
        item.audio = String(n.sourceName || basenameOf(n.mediaAsset));
      }
      if (n.kind === "input_video" && n.mediaAsset) {
        item.video = String(n.sourceName || basenameOf(n.mediaAsset));
      }
      if (n.kind === "input_any" && n.anyFile) {
        item.file = basenameOf(n.anyFile);
      }
      if (n.kind === "input_file" && Array.isArray(n.files) && n.files.length) {
        item.fileCount = n.files.length;
        const firstF = n.files[0];
        if (firstF) item.file = String(firstF.name || basenameOf(firstF.path || firstF));
      }
      if (n.kind === "input_form") {
        if (n.formName) item.formName = n.formName;
        if (Array.isArray(n.fields) && n.fields.length) item.fieldCount = n.fields.length;
      }
      if (n.kind === "input_batch" && Array.isArray(n.items) && n.items.length) {
        item.batchCount = n.items.length;
      }
      if (n.kind === "asset") {
        if (n.assetName || n.assetId) item.assetName = String(n.assetName || n.assetId);
        if (Array.isArray(n.items) && n.items.length) item.itemCount = n.items.length;
      }
      if (n.kind === "popup" && n.popupTitle) item.popupTitle = n.popupTitle;
      if (n.kind === "appnode" && n.appId) item.appId = n.appId;
      if (Array.isArray(n.loras) && n.loras.length) item.loraCount = n.loras.length;
      if (n.workflowId) item.workflowId = n.workflowId;
      if (n.kind === "super") {
        if (superChildren.has(n.id)) item.children = superChildren.get(n.id);
        if (n.superOpen) item.superOpen = true;
      }
      if (snippetLen > 0) {
        const raw = primaryBodyText(n);
        if (raw) item.snippet = clipReadStr(raw, snippetLen);
      }

      if (view === "layout" || view === "config" || view === "full") {
        if (Array.isArray(n.tags) && n.tags.length) item.tags = n.tags.slice();
        if (n.dev) {
          item.dev = true;
          if (n.devKind) item.devKind = n.devKind;
          if (n.devStatus) item.devStatus = n.devStatus;
          if (n.devColor) item.devColor = n.devColor;
        }
      }

      if (view === "config" || view === "full") {
        collectNodeConfigFields(n, view, item);
        if (n.kind === "super") {
          if (n.superOpen) item.superOpen = true;
          if (n.expandW) item.expandW = n.expandW;
          if (n.expandH) item.expandH = n.expandH;
        }
        if (n.kind === "input_image") {
          if (n.imageAsset) item.imagePath = n.imageAsset;
          if (n.batch && Array.isArray(n.entries) && n.entries.length) {
            item.imagePaths = n.entries.map((e) => e && e.path).filter(Boolean);
          }
        }
        if (n.kind === "input_audio" && n.mediaAsset) item.audioPath = n.mediaAsset;
        if (n.kind === "input_video" && n.mediaAsset) item.videoPath = n.mediaAsset;
        if (n.mediaAsset) item.mediaPath = n.mediaAsset;
        if (n.kind === "input_any" && n.anyFile) {
          item.anyFile = n.anyFile;
          item.filePath = n.anyFile;
        }
        if (n.kind === "input_file" && Array.isArray(n.files) && n.files.length) {
          item.files = n.files.map((f) =>
            typeof f === "string"
              ? { name: basenameOf(f), path: f }
              : {
                  id: f.id,
                  name: f.name || basenameOf(f.path || ""),
                  path: f.path || "",
                  rel: f.rel || "",
                  size: Number(f.size) || 0,
                  type: f.type || "",
                },
          );
        }
        if (n.kind === "input_form" && Array.isArray(n.fields)) item.fields = n.fields;
        if (typeof NParam === "object" && NParam && typeof NParam.eligible === "function" && NParam.eligible(n)) {
          item.paramKeys = NParam.schemaOf(n).map((s) => s.key);
        }
        if (n.kind === "asset" && docHost && typeof MTCanvasDoc.snapshotAssetNodeOf === "function") {
          const ai = MTCanvasDoc.snapshotAssetNodeOf(docHost, n);
          if (ai) item.assetItems = ai;
          if (wantBodies && typeof snapshotAssetItemsLoad === "function") {
            assetLoadTasks.push({ item, node: n });
          }
        }
        if (docHost && (secSet.has("ports") || MTCanvasDoc.snapshotHasFixedPorts(docHost, n))) {
          const ports = MTCanvasDoc.nodePortList(docHost, n, "in").concat(MTCanvasDoc.nodePortList(docHost, n, "out"));
          if (ports && ports.length) {
            item.ports = ports.map((pt) => {
              const po = { dir: pt.dir, index: pt.index, name: pt.name, kind: pt.kind };
              if (Array.isArray(pt.connectedTo) && pt.connectedTo.length) po.to = pt.connectedTo;
              return po;
            });
          }
        }
      }

      if (secSet.has("paramSchema")) {
        const ps = buildNodeParamSchema(n);
        if (ps.length) item.paramSchema = ps;
      }

      if (wantBodies) {
        if (n.kind === "input_text" || n.kind === "remotion" || n.kind === "deepseek_tts") {
          if (n.text) item.text = bodyLimit > 0 ? String(n.text).slice(0, bodyLimit) : String(n.text);
        }
        if (n.kind === "breeze_gen") {
          if (n.srcText) item.srcText = bodyLimit > 0 ? String(n.srcText).slice(0, bodyLimit) : String(n.srcText);
          if (n.refText) item.refText = bodyLimit > 0 ? String(n.refText).slice(0, bodyLimit) : String(n.refText);
          if (n.instruction) item.instruction = bodyLimit > 0 ? String(n.instruction).slice(0, bodyLimit) : String(n.instruction);
        }
        if (n.kind === "yue_gen") {
          if (n.lyrics) item.lyrics = bodyLimit > 0 ? String(n.lyrics).slice(0, bodyLimit) : String(n.lyrics);
          if (n.abc) item.abc = bodyLimit > 0 ? String(n.abc).slice(0, bodyLimit) : String(n.abc);
        }
        if (n.kind === "input_form" && n.values) item.values = n.values;
        if (n.kind === "popup" && n.popupText) {
          item.popupText = bodyLimit > 0 ? String(n.popupText).slice(0, bodyLimit) : String(n.popupText);
        }
        if (n.prompt) item.prompt = bodyLimit > 0 ? String(n.prompt).slice(0, bodyLimit) : String(n.prompt);
        if (n.task) item.task = bodyLimit > 0 ? String(n.task).slice(0, bodyLimit) : String(n.task);
        if (n.kind === "function" && n.jscode) {
          item.jscode = bodyLimit > 0 ? String(n.jscode).slice(0, bodyLimit) : String(n.jscode);
        }
        if (n.kind === "input_batch") {
          if (Array.isArray(n.columns)) item.columns = n.columns;
          if (Array.isArray(n.items)) item.items = n.items;
        }
        if (n.kind === "db_table" && Array.isArray(n.rows)) item.rows = n.rows;
        if (n.kind === "remotion" && n.remotionFiles) item.remotionFiles = n.remotionFiles;
      }

      if (secSet.has("outputs") && (n.output != null || n.error || n.ranAt || n.savedPath)) {
        const res = nodeResult(n);
        if (res.output != null) item.output = res.output;
        if (res.error) item.error = res.error;
        if (res.ranAt) item.ranAt = res.ranAt;
        if (n.savedPath) item.savedPath = n.savedPath;
      }

      outNodes.push(item);
    }

    if (assetLoadTasks.length && typeof assetItemAgentValue === "function") {
      await Promise.all(assetLoadTasks.map((t0) => snapshotAssetItemsLoad(t0.node).catch(() => {})));
      for (const t0 of assetLoadTasks) {
        const items = (t0.item.assetItems && t0.item.assetItems.items) || [];
        const rawItems = typeof assetItems === "function" ? assetItems(t0.node) : [];
        for (let i = 0; i < items.length; i++) {
          const val = rawItems[i] ? assetItemAgentValue(t0.node, rawItems[i]) : null;
          if (!val) continue;
          const txt = typeof val.text === "string" ? val.text : "";
          items[i].text = bodyLimit > 0 && txt.length > bodyLimit ? txt.slice(0, bodyLimit) : txt;
          items[i].textLen = txt.length;
          if (val.path) items[i].path = val.path;
        }
      }
    }

    const out = {
      ok: true,
      _compact: true,
      view,
      workflow: {
        id: String(wf.id || ""),
        name: String(wf.name || ""),
        nodeCount: nonIoNodes.length,
        workspace: String(wf.workspace || ""),
      },
      contentHash: hash,
    };
    if (scopeInfo) out.scope = scopeInfo;
    out.nodes = outNodes;
    if (offset > 0 || limit > 0) {
      out.page = {
        offset,
        limit,
        total: totalMatched,
        hasMore: offset + outNodes.length < totalMatched,
      };
    }

    const returnedSet = new Set(outNodes.map((n) => n.id));
    const wantWires = secSet.has("wires") || (view !== "index" && !secSet.size);
    if (wantWires) {
      out.wires = (wf.wires || [])
        .filter((w) => w && ((returnedSet.has(w.from) && returnedSet.has(w.to)) || ((w.grp || w.sup) && returnedSet.has(w.to))))
        .map((w) => {
          const item = { from: w.from, to: w.to };
          if (w.id) item.id = w.id;
          if (w.fromIndex) item.fromIndex = w.fromIndex;
          if (w.toIndex) item.toIndex = w.toIndex;
          if (w.pinned) item.pinned = true;
          if (w.grp) item.grp = w.grp;
          if (w.sup) item.sup = w.sup;
          if (w.rel) {
            item.rel = true;
            if (w.relLabel) item.relLabel = w.relLabel;
            if (w.relArrow) item.relArrow = w.relArrow;
          }
          return item;
        });
    }

    const wantGroups = secSet.has("groups") || (view !== "index" && !secSet.size);
    if (wantGroups && Array.isArray(wf.groups) && wf.groups.length) {
      out.groups = wf.groups.map((g) => {
        const item = { id: g.id, title: g.title, nodeIds: (g.nodeIds || []).slice() };
        if (Array.isArray(g.markIds) && g.markIds.length) item.markIds = g.markIds.slice();
        return item;
      });
    }

    const wantMarks = secSet.has("marks") || (view !== "index" && !secSet.size);
    if (wantMarks && Array.isArray(wf.marks) && wf.marks.length) {
      out.marks = wf.marks
        .filter((m) => m && (!scopeInfo || !scopeInfo.hostId || (m.parentSuperId || "") === scopeInfo.hostId))
        .map((m) => {
          const item = { id: m.id, kind: m.kind, x: m.x, y: m.y };
          if (m.w) item.w = m.w;
          if (m.h) item.h = m.h;
          if (m.text) item.text = m.text;
          if (m.color) item.color = m.color;
          if (m.fontSize) item.fontSize = m.fontSize;
          return item;
        });
    }

    if (secSet.has("superTree")) {
      out.superTree = nonIoNodes
        .filter((n) => n.kind === "super")
        .map((n) => ({
          id: n.id,
          title: n.title || "",
          parentSuperId: n.parentSuperId || "",
          children: superChildren.get(n.id) || 0,
          dev: !!n.dev || undefined,
          db: !!n.db || undefined,
        }));
    }

    if (secSet.has("media") && window.api && typeof window.api.mediaMeta === "function") {
      const entries = [];
      const paths = [];
      for (const n of paged) {
        for (const s of mediaPathsForNode(n)) {
          entries.push({ nodeId: n.id, title: n.title || "", slot: s.slot, role: s.role, path: s.path });
          if (!paths.includes(s.path)) paths.push(s.path);
        }
      }
      if (entries.length) {
        let meta = [];
        try {
          meta = (await window.api.mediaMeta(paths)) || [];
        } catch (_) {}
        const byPath = new Map(meta.filter((m) => m && m.path).map((m) => [String(m.path), m]));
        out.media = entries.map((e) => {
          const m = byPath.get(e.path);
          return m
            ? Object.assign(e, {
                exists: m.exists !== false,
                bytes: m.bytes,
                width: m.width,
                height: m.height,
                durationSec: m.durationSec,
              })
            : e;
        });
      }
    }

    if (secSet.has("workflows") && window.api && typeof window.api.wfList === "function") {
      const list = (await window.api.wfList()) || [];
      out.workflows = list.map((w) => ({
        id: w.id,
        name: w.name,
        nodes: w.nodes,
        workspace: w.workspace || "",
        active: String(w.id) === String(wf.id),
      }));
    }

    if (secSet.has("refs") && typeof MTCanvasDoc === "object" && MTCanvasDoc) {
      out.imageSizes = MTCanvasDoc.IMAGE_SIZES;
      out.defaultImageSize = MTCanvasDoc.DEFAULT_IMAGE_SIZE;
      if (typeof NODE_DEFAULTS === "object") out.kinds = MTCanvasDoc.kindsOf(NODE_DEFAULTS);
    }

    if (secSet.has("backends")) {
      out.backends = await collectBackendCatalogs(wf, window && window.api);
    }

    if (view === "index") {
      out.counts = {
        nodes: nonIoNodes.length,
        wires: (wf.wires || []).length,
        groups: (wf.groups || []).length,
        marks: (wf.marks || []).length,
      };
    }

    return out;
    };
    return typeof runAgainstWf === "function" ? runAgainstWf(wf, exec) : exec();
  }


  Object.assign(P, { canvasRead });
})();
