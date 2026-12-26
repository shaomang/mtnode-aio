/**
 * MTNode MCP · 画布读写编解码与精简契约层（零依赖 · 主进程共用）
 *
 * 职责：
 *   1) SLIM_TOOLS / compactToolDef / mcpSchemaOf：把原始 72KB 的 DSH 插件契约
 *      压缩为高信噪比的 MCP schema（补齐 canvas / baseHash 路由参数，隐藏 110+
 *      冷门节点字段到 additionalProperties:true + 按需 catalog raw:true），
 *      使默认 5 工具面 < 7.5KB、全量 19 工具面 < 28KB。
 *   2) normalizeGetArgs / getCacheKey / compactGetResult：统一 canvas_get 视图
 *      （默认 index 轻量索引，而非 full），支持过滤 / 分页 / 片段 / 无变化缓存。
 *   3) compactEditReceipt / compactAppResult：剥离 canvas_edit / app 回执里的整图快照，
 *      只回紧凑差量 + 新 contentHash + warnings。
 *   4) safeJsonPayload：保证返回值永远是合法 JSON，绝不在字符串中间截断。
 */
"use strict";

const SLIM_TOOLS = Object.freeze([
  "mtnode_canvas_list",
  "mtnode_canvas_get",
  "mtnode_canvas_edit",
  "mtnode_agent",
  "mtnode_catalog",
]);

const CANVAS_ROUTE_PROP = {
  type: "string",
  description: "目标画布id/名称/current",
};

const BASE_HASH_PROP = {
  type: "string",
  description: "上次read/edit返回的contentHash",
};

const CANVAS_RO_TOOLS = new Set([
  "mtnode_canvas_get",
  "mtnode_db",
  "mtnode_facts",
  "mtnode_manifest",
  "mtnode_research",
  "mtnode_tools",
]);

const CANVAS_RW_TOOLS = new Set(["mtnode_canvas_edit", "mtnode_app"]);

const COMPACT_DESCRIPTIONS = {
  mtnode_canvas_list:
    "Canvas ops: list, create, open, fit, rename, setWorkspace, undo/redo, select, enterSuper.",
  mtnode_canvas_get:
    "Read canvas nodes/wires/groups/marks. Default view=\"index\"; filter ids/kinds/query/group/scope.",
  mtnode_canvas_edit:
    "Edit canvas: nodes (text/image/audio/video/file/form/asset/popup), wires, duplicate, convert, groups, marks, arrange, focus.",
  mtnode_agent:
    "Delegate a complex task to MTNode's built-in agent (has all local skills & backends). Requires task + absolute projectFolder.",
  mtnode_catalog:
    "Discover or expand MTNode's other tools (media/generate/run/vision/assets/db/gui/dev). Default brief; pass tool:\"...\" or detail:\"full\".",
  mtnode_app:
    "App actions: status, list_workflows, rename_workflow, delete_workflow, select_nodes, undo, redo, export_canvas_png, list_dsh_plugins.",
  mtnode_vision:
    "Inspect a local image file with a multimodal vision model (imagePath + question).",
  mtnode_db:
    "Query, read, write, or delete records in canvas database replicas (action: list|query|get|calc|write|delete).",
  mtnode_manifest:
    "Manage project manifest.json assets, shots, dependency edges, and stale rebuild plans.",
  mtnode_director:
    "Director Console: works, docs/assets, chapters, shots, gen, NLE & export.",
  mtnode_research:
    "Research workbench: notes, cite, audit, matrix, cards, slides & Remotion TSX.",
  mtnode_facts:
    "Read/write per-canvas AI fact library (action: list|query|get|write|delete|pin).",
  mtnode_assets:
    "Read/manage MTNode asset library and take window/canvas screenshots (action: list|read|screenshot|create|addItem|importFile|updateText|...).",
  mtnode_screenshot:
    "Ask user to capture & annotate a screen region, returning the PNG path and notes.",
  mtnode_gui:
    "Control live MTNode UI DOM windows via main process (windows|outline|text|click|type|set|key|scroll|wait|eval|screenshot).",
  mtnode_dev:
    "Launch and drive an isolated MTNode debug instance via CDP (launch|snapshot|click|type|console|reload|restart|stop).",
  mtnode_generate:
    "Generate image, speech, or video asynchronously using MTNode's local/configured backends (returns jobId; wait:true blocks).",
  mtnode_run:
    "Run a single node (needs canvas + baseHash) or a whole graph from a control node asynchronously.",
  mtnode_tools:
    "List or call user-defined tool nodes on the canvas (action: list|call).",
  mtnode_session:
    "Create, send, read, or close an isolated external agent session (action: create|send|read|close).",
  mtnode_media:
    "Read-only media probe, speech transcription (audio), or video frame extraction (frames).",
};

function compactGetSchema() {
  return {
    type: "object",
    properties: {
      canvas: CANVAS_ROUTE_PROP,
      view: { type: "string", enum: ["index", "layout", "config", "full"] },
      detail: { type: "string", enum: ["minimal", "standard", "full"] },
      ids: { type: "array", items: { type: "string" }, description: "id/标题过滤" },
      kinds: { type: "array", items: { type: "string" } },
      query: { type: "string", description: "关键词过滤" },
      group: { type: "string" },
      scope: { type: "string", description: "super壳(id/标题/global)" },
      scopeDepth: { type: "string", enum: ["direct", "all"] },
      sections: { type: "array", items: { type: "string" }, description: "wires,groups,marks,media,outputs,ports,paramSchema,backends,superTree,refs,workflows" },
      snippetLen: { type: "number" },
      bodyLimit: { type: "number" },
      bodies: { type: "boolean" },
      offset: { type: "number" },
      limit: { type: "number" },
      force: { type: "boolean" },
    },
  };
}

const COMPACT_CREATE_PROPS = {
  alias: { type: "string" },
  kind: { type: "string", description: "input_text|input_image|input_audio|input_video|input_any|input_file|input_form|asset|popup|proc_*|save|super|control|judge|agent_task|tool|function" },
  title: { type: "string" },
  text: { type: "string" },
  prompt: { type: "string" },
  task: { type: "string" },
  imagePath: { type: "string" },
  audioPath: { type: "string" },
  videoPath: { type: "string" },
  filePath: { type: "string" },
  assetId: { type: "string" },
  x: { type: "number" },
  y: { type: "number" },
  w: { type: "number" },
  h: { type: "number" },
  parentSuperId: { type: "string" },
  tags: { type: "array", items: { type: "string" } },
  savePath: { type: "string" },
  model: { type: "string" },
};

function compactEditSchema() {
  return {
    type: "object",
    properties: {
      canvas: CANVAS_ROUTE_PROP,
      baseHash: BASE_HASH_PROP,
      create: {
        type: "array",
        description: "新建节点",
        items: {
          type: "object",
          additionalProperties: true,
          properties: COMPACT_CREATE_PROPS,
          required: ["kind"],
        },
      },
      upsert: { type: "array", description: "id/matchTitle更新或新建", items: { type: "object", additionalProperties: true } },
      update: { type: "array", description: "更新节点(支持appendText/replaceText)", items: { type: "object", additionalProperties: true } },
      connect: { type: "array", description: "连线(支持fromGroup/rel)", items: { type: "object", additionalProperties: true } },
      disconnect: { type: "array", items: { type: "object", additionalProperties: true } },
      superConnect: { type: "array", items: { type: "object", additionalProperties: true } },
      remove: { type: "array", items: { type: "string" } },
      duplicate: { type: "array", items: { additionalProperties: true } },
      duplicateMarks: { type: "array", items: { additionalProperties: true } },
      convertNodes: { type: "array", items: { type: "object", additionalProperties: true } },
      clearOutputs: { description: "节点数组/*" },
      explodeBatch: { type: "array", items: { type: "string" } },
      group: { type: "object", additionalProperties: true },
      groups: { type: "array", items: { type: "object", additionalProperties: true } },
      updateGroups: { type: "array", items: { type: "object", additionalProperties: true } },
      ungroup: { type: "array", items: { type: "string" } },
      deleteGroups: { type: "array", items: { type: "string" } },
      updateWires: { type: "array", items: { type: "object", additionalProperties: true } },
      createMarks: { type: "array", items: { type: "object", additionalProperties: true } },
      updateMarks: { type: "array", items: { type: "object", additionalProperties: true } },
      removeMarks: { type: "array", items: { type: "string" } },
      arrange: {
        type: "object",
        additionalProperties: true,
        description: "grid/row/column排布",
        properties: {
          mode: { type: "string", enum: ["grid", "row", "column"] },
          cols: { type: "number" },
          nodes: { type: "array", items: { type: "string" } },
        },
      },
      layout: { type: "boolean" },
      focus: { type: "boolean", description: "切前台居中" },
      focusNodes: { type: "array", items: { type: "string" } },
      focusSuper: { type: "string" },
      scope: { type: "string" },
      scopeDepth: { type: "string", enum: ["direct", "all"] },
      setWorkflowName: { type: "string" },
      setCloudComputeAll: { type: "boolean" },
      detail: { type: "string", enum: ["compact", "ports", "summary", "diff"] },
    },
  };
}

function clipDesc(s, maxLen) {
  const t = String(s == null ? "" : s).replace(/\s+/g, " ").trim();
  if (!maxLen || t.length <= maxLen) return t;
  return t.slice(0, maxLen - 1) + "…";
}

function trimPropertySpec(spec) {
  if (!spec || typeof spec !== "object") return spec;
  const out = {};
  if (spec.type) out.type = spec.type;
  if (Array.isArray(spec.enum)) out.enum = spec.enum.slice();
  if (spec.items) out.items = trimPropertySpec(spec.items);
  if (spec.properties) {
    out.properties = {};
    for (const [k, v] of Object.entries(spec.properties)) out.properties[k] = trimPropertySpec(v);
  }
  if (spec.additionalProperties !== undefined) out.additionalProperties = spec.additionalProperties;
  if (Array.isArray(spec.required)) out.required = spec.required.slice();
  if (spec.description) out.description = clipDesc(spec.description, 26);
  return out;
}

function injectRouteProps(name, schema) {
  const s = schema && typeof schema === "object" ? Object.assign({}, schema) : { type: "object", properties: {} };
  const props = Object.assign({}, s.properties || {});
  if ((CANVAS_RO_TOOLS.has(name) || CANVAS_RW_TOOLS.has(name)) && !props.canvas) {
    props.canvas = CANVAS_ROUTE_PROP;
  }
  if (CANVAS_RW_TOOLS.has(name) && !props.baseHash) {
    props.baseHash = BASE_HASH_PROP;
  }
  s.properties = props;
  return s;
}

const COMPACT_SCHEMA_CACHE = new Map();

function compactDirectorSchema() {
  return {
    type: "object",
    properties: {
      action: { type: "string", description: "work|global|chapter|shot|timeline|gen|render|export op" },
      workId: { type: "string" },
      chapterId: { type: "string" },
      shotId: { type: "string" },
      docId: { type: "string" },
      assetId: { type: "string" },
      takeId: { type: "string" },
      detail: { type: "string", enum: ["summary", "standard", "full"] },
      data: { type: "object", additionalProperties: true },
      ops: { type: "array", items: { type: "object", additionalProperties: true } },
      options: { type: "object", additionalProperties: true },
    },
    required: ["action"],
  };
}

function compactResearchSchema() {
  return {
    type: "object",
    additionalProperties: true,
    properties: {
      action: { type: "string" },
      canvas: { type: "string" },
      path: { type: "string" },
      query: { type: "string" },
      key: { type: "string" },
      slug: { type: "string" },
      files: { type: "object", additionalProperties: true },
      data: { type: "object", additionalProperties: true },
    },
    required: ["action"],
  };
}

/** 生成供 MCP tools/list 与 checkArgs 使用的精简 schema（补齐路由参数，不丢约束）。 */
function mcpSchemaOf(rawTool) {
  const name = String((rawTool && rawTool.name) || "");
  if (COMPACT_SCHEMA_CACHE.has(name)) return COMPACT_SCHEMA_CACHE.get(name);
  let out;
  if (name === "mtnode_canvas_get") out = compactGetSchema();
  else if (name === "mtnode_canvas_edit") out = compactEditSchema();
  else if (name === "mtnode_director") out = compactDirectorSchema();
  else if (name === "mtnode_research") out = compactResearchSchema();
  else {
    const raw = (rawTool && rawTool.inputSchema) || { type: "object", properties: {} };
    const trimmed = trimPropertySpec(raw);
    out = injectRouteProps(name, trimmed);
  }
  if (name) COMPACT_SCHEMA_CACHE.set(name, out);
  return out;
}

/** 供 tools/list 暴露的精简工具定义。 */
function compactToolDef(rawTool) {
  const name = String((rawTool && rawTool.name) || "");
  return {
    name,
    title: name,
    description: COMPACT_DESCRIPTIONS[name] || clipDesc((rawTool && rawTool.description) || "", 180),
    inputSchema: mcpSchemaOf(rawTool),
  };
}

/* ── canvas_get 规范化与缓存键 ─────────────────────────────────────────── */

const DETAIL_TO_VIEW = {
  minimal: "index",
  standard: "config",
  full: "full",
};

const VIEW_TO_DETAIL = {
  index: "minimal",
  layout: "standard",
  config: "standard",
  full: "full",
};

function cleanStrList(arr) {
  if (!Array.isArray(arr) || !arr.length) return null;
  const out = [];
  const seen = new Set();
  for (const x of arr) {
    const s = String(x == null ? "" : x).trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out.length ? out : null;
}

function normalizeGetArgs(args) {
  const a = args && typeof args === "object" ? args : {};
  const ids = cleanStrList(a.ids);
  const kinds = cleanStrList(a.kinds);
  const sections = cleanStrList(a.sections);
  const query = String(a.query || "").trim();
  const group = String(a.group || "").trim();
  const scope = String(a.scope || "").trim();
  const scopeDepth = a.scopeDepth === "all" ? "all" : "direct";

  let view = "";
  const rawView = String(a.view || "").trim();
  if (rawView === "index" || rawView === "layout" || rawView === "config" || rawView === "full") {
    view = rawView;
  } else if (a.detail && DETAIL_TO_VIEW[String(a.detail)]) {
    view = DETAIL_TO_VIEW[String(a.detail)];
  } else if (ids && a.bodies !== false) {
    view = "full";
  } else {
    view = "index";
  }

  let bodies;
  if (typeof a.bodies === "boolean") bodies = a.bodies;
  else bodies = view === "full";

  const bodyLimit = Math.max(0, Math.round(Number(a.bodyLimit) || 0));
  const snippetLen =
    a.snippetLen !== undefined && a.snippetLen !== null
      ? Math.max(0, Math.round(Number(a.snippetLen) || 0))
      : query
        ? 100
        : 0;
  const offset = Math.max(0, Math.round(Number(a.offset) || 0));
  const limit = Math.max(0, Math.round(Number(a.limit) || 0));

  return {
    view,
    detail: VIEW_TO_DETAIL[view] || "minimal",
    ids,
    kinds,
    query,
    group,
    scope,
    scopeDepth,
    sections,
    bodies,
    bodyLimit,
    snippetLen,
    offset,
    limit,
    force: a.force === true,
  };
}

function getCacheKey(canvasRef, norm) {
  return JSON.stringify({
    c: String(canvasRef || "current"),
    v: norm.view,
    i: norm.ids || null,
    k: norm.kinds || null,
    q: norm.query || "",
    g: norm.group || "",
    s: norm.scope || "",
    d: norm.scope ? norm.scopeDepth : "",
    sec: norm.sections || null,
    b: norm.bodies,
    bl: norm.bodyLimit,
    sl: norm.snippetLen,
    o: norm.offset,
    l: norm.limit,
  });
}

/* ── 回执压缩（兼容新 canvasRead 与旧 canvasSnapshotFull）─────────────── */

function clipText(s, n) {
  const str = String(s == null ? "" : s);
  if (!n || str.length <= n) return str;
  return str.slice(0, n) + "…";
}

function basenameOf(p) {
  const s = String(p || "").trim();
  if (!s) return "";
  const i = Math.max(s.lastIndexOf("/"), s.lastIndexOf("\\"));
  return i >= 0 ? s.slice(i + 1) : s;
}

function compactNodeFromLegacy(n, norm, superChildren) {
  if (!n || typeof n !== "object") return n;
  const view = norm.view;
  const out = {
    id: n.id,
    kind: n.kind,
    title: n.title || "",
  };
  if (n.x !== undefined) out.x = n.x;
  if (n.y !== undefined) out.y = n.y;
  if (view !== "index") {
    if (n.w !== undefined) out.w = n.w;
    if (n.h !== undefined) out.h = n.h;
  }
  if (n.parentSuperId) out.parentSuperId = n.parentSuperId;
  if (n.note) out.note = view === "index" ? clipText(n.note, 80) : n.note;
  if (n.running) out.running = true;

  if (n.textLen > 0) out.textLen = n.textLen;
  else if (typeof n.text === "string" && n.text.length) out.textLen = n.text.length;
  if (n.promptLen > 0) out.promptLen = n.promptLen;
  else if (typeof n.prompt === "string" && n.prompt.length) out.promptLen = n.prompt.length;
  if (n.taskLen > 0) out.taskLen = n.taskLen;
  else if (typeof n.task === "string" && n.task.length) out.taskLen = n.task.length;
  if (n.jscodeLen > 0) out.jscodeLen = n.jscodeLen;
  else if (typeof n.jscode === "string" && n.jscode.length) out.jscodeLen = n.jscode.length;

  if (n.kind === "input_image") {
    if (n.imageName) out.image = n.imageName;
    if (n.imageCount > 1) out.imageCount = n.imageCount;
  }
  if (n.kind === "input_audio" && n.mediaAsset) out.audio = basenameOf(n.mediaAsset);
  if (n.kind === "input_video" && n.mediaAsset) out.video = basenameOf(n.mediaAsset);
  if (n.kind === "input_any" && n.anyFile) out.file = basenameOf(n.anyFile);
  if (n.kind === "input_file" && Array.isArray(n.files) && n.files.length) out.fileCount = n.files.length;
  if (n.kind === "input_form" && n.formName) out.formName = n.formName;
  if (n.kind === "asset" && (n.assetName || n.assetId)) out.assetName = n.assetName || n.assetId;
  if (n.kind === "super" && superChildren && superChildren.has(n.id)) {
    out.children = superChildren.get(n.id);
  }
  if (norm.snippetLen > 0) {
    const rawBody = n.text || n.prompt || n.task || "";
    if (rawBody) out.snippet = clipText(rawBody, norm.snippetLen);
  }

  if (view === "layout" || view === "config" || view === "full") {
    if (Array.isArray(n.tags) && n.tags.length) out.tags = n.tags;
    if (n.dev) {
      out.dev = true;
      if (n.devKind) out.devKind = n.devKind;
      if (n.devStatus) out.devStatus = n.devStatus;
      if (n.devColor) out.devColor = n.devColor;
    }
  }

  if (view === "config" || view === "full") {
    const LEGACY_SKIP = new Set([
      "id", "kind", "title", "x", "y", "w", "h", "parentSuperId", "ro",
      "superIo", "superIoIndex", "note", "tags", "dev", "devKind", "devStatus", "devColor",
      "text", "prompt", "task", "jscode", "items", "columns", "rows", "remotionFiles",
      "values", "popupText", "entries", "files", "ports",
      "textLen", "promptLen", "taskLen", "jscodeLen", "imageName", "imageCount",
      "output", "batchOutputs", "error", "ranAt", "running", "savedPath", "savedPaths", "savedAt",
    ]);
    for (const k of Object.keys(n)) {
      if (LEGACY_SKIP.has(k) || /^_|^np|Status$/.test(k)) continue;
      const v = n[k];
      if (v === undefined) continue;
      if (view === "full" || (v !== "" && v !== false)) out[k] = v;
    }
    if (n.kind === "input_audio" && n.mediaAsset) out.audioPath = n.mediaAsset;
    if (n.kind === "input_video" && n.mediaAsset) out.videoPath = n.mediaAsset;
    if (n.mediaAsset) out.mediaPath = n.mediaAsset;
    if (n.anyFile) out.filePath = n.anyFile;
    if (Array.isArray(n.ports)) {
      out.ports = n.ports.map((p) => {
        const po = { dir: p.dir, index: p.index, name: p.name, kind: p.kind };
        if (Array.isArray(p.connectedTo) && p.connectedTo.length) po.to = p.connectedTo;
        return po;
      });
    }
  }

  if (view === "full" || norm.bodies) {
    for (const k of ["text", "prompt", "task", "jscode", "items", "columns", "rows", "remotionFiles"]) {
      if (n[k] !== undefined && n[k] !== "") {
        out[k] =
          typeof n[k] === "string" && norm.bodyLimit > 0 ? n[k].slice(0, norm.bodyLimit) : n[k];
      }
    }
  }
  return out;
}

function compactGetResult(raw, normArgs) {
  if (!raw || typeof raw !== "object") return raw;
  if (raw._compact === true) {
    const out = Object.assign({}, raw);
    delete out._compact;
    return out;
  }
  if (raw.unchanged === true) {
    const out = { ok: raw.ok !== false, unchanged: true, contentHash: raw.contentHash || "" };
    if (raw.workflow) out.workflow = { id: raw.workflow.id, name: raw.workflow.name };
    return out;
  }
  const norm = normArgs || normalizeGetArgs({});
  const secSet = new Set(norm.sections || []);
  const wf = raw.workflow && typeof raw.workflow === "object"
    ? {
        id: String(raw.workflow.id || ""),
        name: String(raw.workflow.name || ""),
        ...(raw.workflow.nodeCount !== undefined ? { nodeCount: raw.workflow.nodeCount } : {}),
        ...(raw.workflow.workspace ? { workspace: raw.workflow.workspace } : {}),
      }
    : undefined;

  let nodes = Array.isArray(raw.nodes) ? raw.nodes.slice() : [];
  const superChildren = new Map();
  for (const n of nodes) {
    if (n && n.parentSuperId) {
      superChildren.set(n.parentSuperId, (superChildren.get(n.parentSuperId) || 0) + 1);
    }
  }

  if (norm.group && Array.isArray(raw.groups)) {
    const gHit = raw.groups.find((g) => g && (g.id === norm.group || g.title === norm.group));
    const gSet = new Set(gHit && Array.isArray(gHit.nodeIds) ? gHit.nodeIds : []);
    nodes = nodes.filter((n) => n && gSet.has(n.id));
  }
  if (norm.ids) {
    const idSet = new Set(norm.ids);
    nodes = nodes.filter((n) => n && (idSet.has(n.id) || idSet.has(n.title)));
  }
  if (norm.kinds) {
    const kSet = new Set(norm.kinds);
    nodes = nodes.filter((n) => n && kSet.has(n.kind));
  }
  if (norm.query) {
    const q = norm.query.toLowerCase();
    nodes = nodes.filter((n) => {
      if (!n) return false;
      const hay = [
        n.title,
        n.note,
        n.text,
        n.prompt,
        n.task,
        n.imageName,
        Array.isArray(n.tags) ? n.tags.join(" ") : "",
      ]
        .filter(Boolean)
        .join("\n")
        .toLowerCase();
      return hay.includes(q);
    });
  }

  const totalMatched = nodes.length;
  let page = undefined;
  if (norm.offset > 0 || norm.limit > 0) {
    const end = norm.limit > 0 ? norm.offset + norm.limit : nodes.length;
    nodes = nodes.slice(norm.offset, end);
    page = {
      offset: norm.offset,
      limit: norm.limit,
      total: totalMatched,
      hasMore: end < totalMatched,
    };
  }

  const out = {
    ok: raw.ok !== false,
    view: norm.view,
  };
  if (wf) out.workflow = wf;
  if (raw.contentHash) out.contentHash = raw.contentHash;
  if (raw.scopeInfo && raw.scopeInfo.mode === "subtree") {
    out.scope = {
      hostId: raw.scopeInfo.hostId,
      hostTitle: raw.scopeInfo.hostTitle,
      depth: raw.scopeInfo.depth,
    };
  }
  if (raw.assistScope) out.assistScope = raw.assistScope;
  out.nodes = nodes.map((n) => compactNodeFromLegacy(n, norm, superChildren));
  if (page) out.page = page;

  const returnedIds = new Set(out.nodes.map((n) => n.id).filter(Boolean));
  const wantWires =
    secSet.has("wires") || (norm.view !== "index" && !secSet.size);
  if (wantWires && Array.isArray(raw.wires)) {
    const wires = raw.wires
      .filter((w) => w && (!returnedIds.size || (returnedIds.has(w.from) && returnedIds.has(w.to)) || ((w.grp || w.sup) && returnedIds.has(w.to))))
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
    out.wires = wires;
  }

  const wantGroups = secSet.has("groups") || (norm.view !== "index" && !secSet.size);
  if (wantGroups && Array.isArray(raw.groups) && raw.groups.length) {
    out.groups = raw.groups.map((g) => {
      const item = { id: g.id, title: g.title, nodeIds: g.nodeIds || [] };
      if (Array.isArray(g.markIds) && g.markIds.length) item.markIds = g.markIds;
      return item;
    });
  }

  const wantMarks = secSet.has("marks") || (norm.view !== "index" && !secSet.size);
  if (wantMarks && Array.isArray(raw.marks) && raw.marks.length) {
    out.marks = raw.marks.map((m) => {
      const item = { id: m.id, kind: m.kind, x: m.x, y: m.y };
      if (m.w) item.w = m.w;
      if (m.h) item.h = m.h;
      if (m.text) item.text = m.text;
      if (m.color) item.color = m.color;
      if (m.fontSize) item.fontSize = m.fontSize;
      return item;
    });
  }

  if (secSet.has("superTree") && Array.isArray(raw.superTree)) out.superTree = raw.superTree;
  if (secSet.has("workflows") && Array.isArray(raw.workflows)) out.workflows = raw.workflows;
  if (secSet.has("media") && raw.media && Array.isArray(raw.media.files)) {
    out.media = raw.media.files;
  }
  if (secSet.has("refs") || secSet.has("staticRefs")) {
    if (raw.kinds) out.kinds = raw.kinds;
    if (raw.imageSizes) out.imageSizes = raw.imageSizes;
    if (raw.defaultImageSize) out.defaultImageSize = raw.defaultImageSize;
  }
  return out;
}

function compactEditNodeItem(n, wantPorts) {
  if (!n || typeof n !== "object") return n;
  const out = {
    id: n.id,
    kind: n.kind,
    title: clipText(n.title || "", 60),
    x: n.x,
    y: n.y,
    w: n.w,
    h: n.h,
  };
  if (n.alias) out.alias = n.alias;
  if (wantPorts && Array.isArray(n.ports)) out.ports = n.ports;
  return out;
}

function compactEditReceipt(raw, args) {
  if (!raw || typeof raw !== "object") return raw;
  const detail = String((args && args.detail) || "compact").trim();
  const wantPorts = detail === "ports" || detail === "summary";
  const arr = (v) => (Array.isArray(v) ? v : []);
  const created = arr(raw.created);
  const updated = arr(raw.updated);
  const connected = arr(raw.connected);
  const disconnected = arr(raw.disconnected);
  const removed = arr(raw.removed);
  const createdMarks = arr(raw.createdMarks);
  const updatedMarks = arr(raw.updatedMarks);
  const removedMarks = arr(raw.removedMarks);
  const warnings = arr(raw.warnings);

  const out = { ok: raw.ok !== false };
  if (raw.workflow && typeof raw.workflow === "object" && raw.workflow.id) {
    out.workflow = { id: raw.workflow.id, name: raw.workflow.name || "" };
  }
  if (raw.contentHash) out.contentHash = String(raw.contentHash);

  if (detail !== "diff") {
    const counts = {};
    if (created.length) counts.created = created.length;
    if (updated.length) counts.updated = updated.length;
    if (connected.length) counts.connected = connected.length;
    if (disconnected.length) counts.disconnected = disconnected.length;
    if (removed.length) counts.removed = removed.length;
    const markTotal = createdMarks.length + updatedMarks.length + removedMarks.length;
    if (markTotal) counts.marks = markTotal;
    const groupTotal = Array.isArray(raw.groupedList) ? raw.groupedList.length : raw.grouped ? 1 : 0;
    if (groupTotal) counts.groups = groupTotal;
    out.counts = counts;
  }

  if (created.length) out.created = created.map((n) => compactEditNodeItem(n, wantPorts));
  if (updated.length) out.updated = updated.map((n) => compactEditNodeItem(n, wantPorts));
  if (connected.length) {
    out.connected = connected.map((w) =>
      typeof w === "string"
        ? w
        : clipText((w && (w.fromTitle || w.from)) || "", 40) +
          "→" +
          clipText((w && (w.toTitle || w.to)) || "", 40),
    );
  }
  if (removed.length) out.removed = removed.slice();

  const marks = createdMarks.concat(updatedMarks);
  if (marks.length) {
    out.marks = marks.map((m) => ({
      id: m.id,
      kind: m.kind || "text",
      text: clipText(m.text || "", 40),
      x: m.x,
      y: m.y,
    }));
  }
  if (removedMarks.length) out.removedMarks = removedMarks.slice();

  if (Array.isArray(raw.groupedList) && raw.groupedList.length) {
    out.groups = raw.groupedList.map((g) => ({
      id: g.id,
      title: g.title,
      count: Array.isArray(g.nodeIds) ? g.nodeIds.length : 0,
    }));
  } else if (raw.grouped && typeof raw.grouped === "object") {
    out.groups = [
      {
        id: raw.grouped.id,
        title: raw.grouped.title,
        count: Array.isArray(raw.grouped.nodeIds) ? raw.grouped.nodeIds.length : 0,
      },
    ];
  }

  if (raw.arranged) out.arranged = raw.arranged;
  if (raw.focused) out.focused = true;
  if (raw.focusedSuper !== undefined) out.focusedSuper = raw.focusedSuper;
  for (const k of [
    "duplicated",
    "duplicatedMarks",
    "converted",
    "updatedGroups",
    "ungrouped",
    "deletedGroups",
    "updatedWires",
    "clearedOutputs",
    "exploded",
    "focusedNodes",
  ]) {
    if (Array.isArray(raw[k]) && raw[k].length) out[k] = raw[k];
  }
  if (typeof raw.disconnected === "number" && raw.disconnected > 0) {
    out.disconnectedCount = raw.disconnected;
  }
  if (raw.message && raw.ok === false) out.message = clipText(raw.message, 160);
  if (raw.error) out.error = clipText(raw.error, 160);
  if (warnings.length) out.warnings = warnings.slice();
  return out;
}

function compactAppResult(action, raw) {
  if (!raw || typeof raw !== "object") return raw;
  const act = String(action || raw.action || "").trim();
  if (act === "list_workflows") {
    return {
      ok: raw.ok !== false,
      action: "list_workflows",
      active: (raw.workflow && raw.workflow.id) || "",
      workflows: Array.isArray(raw.workflows) ? raw.workflows : [],
    };
  }
  if (act === "status") {
    const out = {
      ok: raw.ok !== false,
      action: "status",
      workflow: raw.workflow || null,
      contentHash: raw.contentHash || "",
      counts: {
        nodes: Array.isArray(raw.nodes) ? raw.nodes.length : (raw.workflow && raw.workflow.nodeCount) || 0,
        wires: Array.isArray(raw.wires) ? raw.wires.length : 0,
        groups: Array.isArray(raw.groups) ? raw.groups.length : 0,
        marks: Array.isArray(raw.marks) ? raw.marks.length : 0,
      },
    };
    if (Array.isArray(raw.workflows)) out.workflows = raw.workflows;
    return out;
  }
  return raw;
}

/* ── 结构化安全序列化（永远输出合法 JSON）─────────────────────────────── */

function safeJsonPayload(value, maxChars) {
  const limit = Number(maxChars) > 0 ? Number(maxChars) : 120000;
  let text = "";
  try {
    text = JSON.stringify(value);
  } catch {
    return JSON.stringify({ ok: false, error: "SERIALIZE_FAILED", text: String(value) });
  }
  if (typeof text !== "string") return JSON.stringify({ value: String(value) });
  if (text.length <= limit) return text;

  if (value && typeof value === "object" && !Array.isArray(value)) {
    const clone = Object.assign({}, value, {
      truncated: true,
      hint: "结果超过 " + limit + " 字符：请用 ids / kinds / query / offset+limit 或 bodyLimit 收窄。",
    });
    const listKeys = ["nodes", "tools", "wires", "records", "messages", "files", "media"];
    for (const k of listKeys) {
      if (!Array.isArray(clone[k]) || !clone[k].length) continue;
      let arr = clone[k].slice();
      while (arr.length > 1) {
        arr = arr.slice(0, Math.max(1, Math.floor(arr.length * 0.6)));
        clone[k] = arr;
        const candidate = JSON.stringify(clone);
        if (candidate.length <= limit) return candidate;
      }
      clone[k] = arr.slice(0, 1);
      const one = JSON.stringify(clone);
      if (one.length <= limit) return one;
    }
    const slim = {
      ok: clone.ok !== false,
      truncated: true,
      contentHash: clone.contentHash || undefined,
      workflow: clone.workflow || undefined,
      hint: clone.hint,
    };
    const s2 = JSON.stringify(slim);
    if (s2.length <= limit) return s2;
  }
  return JSON.stringify({
    ok: true,
    truncated: true,
    preview: text.slice(0, Math.max(200, limit - 120)),
  });
}

module.exports = {
  SLIM_TOOLS,
  compactToolDef,
  mcpSchemaOf,
  normalizeGetArgs,
  getCacheKey,
  compactGetResult,
  compactEditReceipt,
  compactAppResult,
  safeJsonPayload,
};
