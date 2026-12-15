"use strict";
/* ============ 画布显式批量容器与批量清单内核 (renderer/app-batch.js) ============
 *
 * 设计真源见 docs/batch-container-design.md：
 *   · 普通节点永远只处理单条数据，批量循环只在「批量容器」(super + batchLoop:true) 内显式发生；
 *   · 一等公民运行时批次对象 BatchList ({ kind: "batch", itemKind, items, sourceNodeId })；
 *   · 轻量化「批量清单节点」(kind: "input_batch") 支持简单列表 / 多列表格 / 多文件 / 剪贴板拆条；
 *   · 容器入口智能拆条（BatchList / input_form / JSON 数组 / Markdown 标题 / 分隔符 / YAML / 行）；
 *   · 多路迭代支持 Zip（按行对齐）与 Cartesian（全组合笛卡尔积）；
 *   · 检视条目切换器 + 单条试跑 + 串行全批执行 + 保存路径自动防覆盖 / 模板变量。
 *
 * 导出方式（UMD）：
 *   · 浏览器渲染层：window.MTBatch
 *   · 纯 Node 冒烟：module.exports
 * ============================================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root && typeof root === "object") root.MTBatch = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  function T(s, vars) {
    if (typeof I18n !== "undefined" && I18n && typeof I18n.t === "function") {
      return I18n.t(s, vars);
    }
    let out = String(s == null ? "" : s);
    if (vars && typeof vars === "object") {
      for (const [k, v] of Object.entries(vars)) {
        out = out.split("{" + k + "}").join(String(v == null ? "" : v));
      }
    }
    return out;
  }

  let _seq = 0;
  function mkId(prefix) {
    _seq += 1;
    return String(prefix || "b") + "_" + Date.now().toString(36).slice(-4) + _seq.toString(36);
  }

  function cloneJson(v) {
    if (v == null) return v;
    try {
      return JSON.parse(JSON.stringify(v));
    } catch (_) {
      return v;
    }
  }

  /* ── 1. 节点判定与默认状态归一化 ─────────────────────────────────────── */

  function isBatchContainerNode(n) {
    return !!(n && n.kind === "super" && !!n.batchLoop && !n.db && !n.tool);
  }

  function isBatchInputNode(n) {
    return !!(n && n.kind === "input_batch");
  }

  function defaultBatchConfig() {
    return {
      inputs: [
        {
          id: "in_1",
          name: "输入列表",
          mode: "iter",
          kind: "auto",
          splitMode: "auto",
          splitDelimiter: "---",
          formField: "",
        },
      ],
      outputs: [
        {
          id: "out_1",
          name: "输出结果",
          kind: "auto",
        },
      ],
      pairMode: "zip",
      zipMismatch: "truncate",
      concurrencyMode: "auto",
      concurrency: 3,
      onError: "continue",
      namingTemplate: "",
    };
  }

  function defaultBatchState() {
    return {
      inspectIndex: 0,
      lastRunAt: 0,
      totalCount: 0,
      items: [],
    };
  }

  function ensureBatchContainerState(node) {
    if (!node || typeof node !== "object") return null;
    node.batchLoop = true;
    const def = defaultBatchConfig();
    if (!node.batchConfig || typeof node.batchConfig !== "object") {
      node.batchConfig = def;
    }
    const cfg = node.batchConfig;
    if (!Array.isArray(cfg.inputs) || !cfg.inputs.length) {
      cfg.inputs = def.inputs.map((x) => Object.assign({}, x));
    }
    cfg.inputs.forEach((p, idx) => {
      if (!p || typeof p !== "object") p = cfg.inputs[idx] = {};
      if (!p.id) p.id = "in_" + (idx + 1);
      if (!p.name) p.name = (idx === 0 ? "输入列表" : "输入 " + (idx + 1));
      p.mode = p.mode === "shared" ? "shared" : "iter";
      p.kind = String(p.kind || "auto");
      p.splitMode = String(p.splitMode || "auto");
      if (p.splitDelimiter == null) p.splitDelimiter = "---";
      if (p.formField == null) p.formField = "";
    });
    if (!Array.isArray(cfg.outputs) || !cfg.outputs.length) {
      cfg.outputs = def.outputs.map((x) => Object.assign({}, x));
    }
    cfg.outputs.forEach((p, idx) => {
      if (!p || typeof p !== "object") p = cfg.outputs[idx] = {};
      if (!p.id) p.id = "out_" + (idx + 1);
      if (!p.name) p.name = idx === 0 ? "输出结果" : "输出 " + (idx + 1);
      p.kind = String(p.kind || "auto");
    });
    cfg.pairMode = cfg.pairMode === "cartesian" ? "cartesian" : "zip";
    cfg.zipMismatch = cfg.zipMismatch === "cycle" ? "cycle" : "truncate";
    cfg.concurrencyMode = cfg.concurrencyMode === "manual" ? "manual" : "auto";
    const cc = Math.round(Number(cfg.concurrency));
    cfg.concurrency = Number.isFinite(cc) ? Math.max(1, Math.min(10, cc)) : 3;
    cfg.onError = cfg.onError === "stop" ? "stop" : "continue";
    if (cfg.namingTemplate == null) cfg.namingTemplate = "";

    if (!node.batchState || typeof node.batchState !== "object") {
      node.batchState = defaultBatchState();
    }
    const st = node.batchState;
    if (!Array.isArray(st.items)) st.items = [];
    st.inspectIndex = Math.max(0, Math.round(Number(st.inspectIndex) || 0));
    if (st.items.length && st.inspectIndex >= st.items.length) {
      st.inspectIndex = st.items.length - 1;
    }
    st.lastRunAt = Number(st.lastRunAt) || 0;
    st.totalCount = Number(st.totalCount) || st.items.length;
    return node;
  }

  function ensureBatchInputState(node) {
    if (!node || typeof node !== "object") return null;
    node.batchInputMode = node.batchInputMode === "table" ? "table" : "list";
    if (!Array.isArray(node.columns) || !node.columns.length) {
      node.columns = [{ id: "c1", name: "内容", kind: "text" }];
    }
    node.columns.forEach((c, idx) => {
      if (!c || typeof c !== "object") c = node.columns[idx] = {};
      if (!c.id) c.id = "c" + (idx + 1);
      c.name = String(c.name || "列" + (idx + 1));
      c.kind = String(c.kind || "text");
    });
    if (!Array.isArray(node.items)) node.items = [];
    node.items.forEach((it, idx) => {
      if (!it || typeof it !== "object") it = node.items[idx] = {};
      if (!it.id) it.id = mkId("bi");
      if (it.title == null) it.title = "";
      if (typeof it.enabled !== "boolean") it.enabled = true;
      if (!it.value || typeof it.value !== "object") {
        it.value = { kind: "text", text: "" };
      }
      if (!it.meta || typeof it.meta !== "object") it.meta = {};
    });
    return node;
  }

  /* ── 2. 边界端口契约（输入 0=控制 · 1..K=入参；输出 0..M-1=出参 · M=控制） ── */

  function inCount(node) {
    ensureBatchContainerState(node);
    return node.batchConfig.inputs.length + 1;
  }

  function outCount(node) {
    ensureBatchContainerState(node);
    return node.batchConfig.outputs.length + 1;
  }

  function inPortIsControl(node, idx) {
    return Number(idx) === 0;
  }

  function outPortIsControl(node, idx) {
    ensureBatchContainerState(node);
    return Number(idx) === node.batchConfig.outputs.length;
  }

  function inPortDef(node, idx) {
    ensureBatchContainerState(node);
    const i = Number(idx);
    return i >= 1 ? node.batchConfig.inputs[i - 1] || null : null;
  }

  function outPortDef(node, idx) {
    ensureBatchContainerState(node);
    const i = Number(idx);
    return i >= 0 && i < node.batchConfig.outputs.length
      ? node.batchConfig.outputs[i] || null
      : null;
  }

  function portBadge(node, dir, idx) {
    ensureBatchContainerState(node);
    const i = Number(idx || 0);
    if (dir === "in") {
      if (i === 0) return T("控制");
      const def = inPortDef(node, i);
      if (!def) return T("入") + i;
      return (def.mode === "iter" ? "🔁 " : "📌 ") + String(def.name || T("入") + i);
    }
    if (i >= node.batchConfig.outputs.length) return T("控制");
    const def = outPortDef(node, i);
    return (def && def.name) || T("出") + (i + 1);
  }

  function portLabel(node, dir, idx) {
    ensureBatchContainerState(node);
    const i = Number(idx || 0);
    if (dir === "in") {
      if (i === 0) return T("控制输入（到达信号后运行整批）");
      const def = inPortDef(node, i);
      if (!def) return T("输入 ") + i;
      return def.mode === "iter"
        ? T("🔁 迭代入 · {name}（按条拆开逐次循环）", { name: def.name || T("入") + i })
        : T("📌 共享入 · {name}（每次循环原样透传）", { name: def.name || T("入") + i });
    }
    if (i >= node.batchConfig.outputs.length) return T("控制输出（整批完成后点火）");
    const def = outPortDef(node, i);
    const name = (def && def.name) || T("出") + (i + 1);
    const items = (node.batchState && node.batchState.items) || [];
    if (!items.length) return T("📤 输出 · {name}（结果集）", { name });
    const done = items.filter((it) => it && it.status === "done" && it.accepted !== false).length;
    return T("📤 输出 · {name}（已采纳 {done}/{total}）", { name, done, total: items.length });
  }

  function freeBatchPortIndex(container, dir, fromCtrl, fromNode) {
    ensureBatchContainerState(container);
    const cfg = container.batchConfig;
    if (dir === "out") {
      const ctrlIdx = cfg.outputs.length;
      const feeds = typeof superInternalOutFeedsAll === "function" ? superInternalOutFeedsAll(container) : [];
      const used = new Set(feeds.map((w) => Number(w.toIndex || 0)));
      if (fromCtrl) return used.has(ctrlIdx) ? null : ctrlIdx;
      for (let j = 0; j < cfg.outputs.length; j++) {
        if (!used.has(j)) return j;
      }
      return null;
    }
    const ext = typeof superExternalInWiresAll === "function" ? superExternalInWiresAll(container) : [];
    const used = new Set(ext.map((w) => Number(w.toIndex || 0)));
    if (fromCtrl) return used.has(0) ? null : 0;
    const preferIter = !!(fromNode && (fromNode.kind === "input_batch" || isBatchContainerNode(fromNode)));
    if (preferIter) {
      for (let i = 0; i < cfg.inputs.length; i++) {
        if (cfg.inputs[i].mode === "iter" && !used.has(i + 1)) return i + 1;
      }
    }
    for (let i = 0; i < cfg.inputs.length; i++) {
      if (!used.has(i + 1)) return i + 1;
    }
    return null;
  }

  function batchNodeSig(node) {
    if (!node) return "";
    if (isBatchInputNode(node)) {
      ensureBatchInputState(node);
      const wInfo = wiredItemsForBatchInput(node);
      return (
        node.batchInputMode +
        "|" +
        node.columns.map((c) => c.id + c.name + c.kind).join(",") +
        "|w:" +
        wInfo.entries
          .map((e) => e.wireId + ":" + e.fromId + ":" + e.count + ":" + e.preview.slice(0, 24))
          .join(",") +
        "|" +
        node.items.length +
        "|" +
        node.items
          .map(
            (x) =>
              (x.enabled ? 1 : 0) +
              ":" +
              String(x.title || "") +
              ":" +
              String((x.value && x.value.kind) || "") +
              ":" +
              String((x.value && (x.value.path || (x.value.text || "").length)) || ""),
          )
          .join(",")
      );
    }
    if (isBatchContainerNode(node)) {
      ensureBatchContainerState(node);
      const cfg = node.batchConfig;
      const st = node.batchState;
      return (
        (node._batchRunning ? 1 : 0) +
        "|" +
        st.inspectIndex +
        "|" +
        cfg.pairMode +
        ":" +
        cfg.onError +
        "|" +
        cfg.inputs.map((p) => p.id + p.mode + p.name).join(",") +
        "|" +
        cfg.outputs.map((p) => p.id + p.name).join(",") +
        "|" +
        st.items
          .map((i) => i.key + ":" + i.status + ":" + (i.accepted ? 1 : 0))
          .join(",")
      );
    }
    return "";
  }

  /* ── 3. BatchList 数据构造与智能拆条 ───────────────────────────────────── */

  function formatRecordText(fields) {
    if (!fields || typeof fields !== "object") return "";
    const lines = [];
    for (const [k, raw] of Object.entries(fields)) {
      if (raw == null) continue;
      let v = "";
      if (typeof raw === "object") {
        if (raw.text != null && String(raw.text).trim()) v = String(raw.text);
        else if (raw.path != null && String(raw.path).trim()) v = String(raw.path);
        else v = JSON.stringify(raw);
      } else {
        v = String(raw);
      }
      if (v !== "") lines.push(k + ": " + v);
    }
    return lines.join("\n");
  }

  function normalizeScalarValue(v) {
    if (v == null) return null;
    if (typeof v === "string") return { kind: "text", text: v };
    if (typeof v === "number" || typeof v === "boolean") {
      return { kind: "text", text: String(v) };
    }
    if (typeof v === "object") {
      if (v.kind === "batch") return v;
      if (v.kind === "record") {
        const out = cloneJson(v);
        if (out.text == null) out.text = formatRecordText(out.fields);
        return out;
      }
      if (v.kind === "text") return { kind: "text", text: String(v.text == null ? "" : v.text) };
      if (v.kind === "image" || v.kind === "audio" || v.kind === "video" || v.kind === "file") {
        return Object.assign({}, v, { path: String(v.path || "") });
      }
      const fields = {};
      for (const [k, fv] of Object.entries(v)) {
        fields[k] = typeof fv === "object" && fv && fv.kind ? fv : { kind: "text", text: fv == null ? "" : String(fv) };
      }
      return { kind: "record", fields, text: formatRecordText(fields) };
    }
    return { kind: "text", text: String(v) };
  }

  function inferBatchItemKind(items) {
    if (!items || !items.length) return "text";
    const kinds = new Set();
    for (const it of items) {
      if (it && it.value && it.value.kind) kinds.add(it.value.kind);
    }
    if (kinds.size === 1) return [...kinds][0];
    if (kinds.size > 1) return "mixed";
    return "text";
  }

  function makeBatchList(items, sourceNodeId, itemKind) {
    const list = Array.isArray(items) ? items : [];
    return {
      kind: "batch",
      itemKind: itemKind || inferBatchItemKind(list),
      items: list,
      sourceNodeId: sourceNodeId || "",
    };
  }

  function wiredItemsForBatchInput(node, seen) {
    if (!node || !isBatchInputNode(node)) return { entries: [], items: [] };
    const nextSeen = new Set(seen || []);
    if (nextSeen.has(node.id)) return { entries: [], items: [] };
    nextSeen.add(node.id);

    const wiresRaw =
      typeof wiresTo === "function"
        ? wiresTo(node.id)
        : ((typeof S === "object" && S && S.wf && S.wf.wires) || []).filter(
            (w) => w && !w.rel && w.to === node.id,
          );
    const wires = wiresRaw
      .slice()
      .sort((a, b) => Number(a.toIndex || 0) - Number(b.toIndex || 0));

    const entries = [];
    const items = [];
    for (let wi = 0; wi < wires.length; wi++) {
      const w = wires[wi];
      if (!w || w.rel) continue;
      if (typeof wireFromIsControl === "function" && wireFromIsControl(w)) continue;
      const src = typeof nodeById === "function" ? nodeById(w.from) : null;
      if (!src) continue;
      if (typeof isControlKind === "function" && isControlKind(src)) continue;

      let v = null;
      try {
        if (typeof valueFromWire === "function") {
          v = valueFromWire(w, node, 0, nextSeen);
        } else if (typeof valueForInput === "function") {
          v = valueForInput(src, Number(w.fromIndex || 0), node, nextSeen);
        }
      } catch (_) {
        v = null;
      }

      const fromTitle = src.title || src.kind || T("输入");
      if (v && v.kind === "batch" && Array.isArray(v.items)) {
        const subEnabled = v.items.filter((x) => x && x.enabled !== false);
        for (let si = 0; si < subEnabled.length; si++) {
          const sub = subEnabled[si];
          items.push({
            id: "w_" + w.id + "_" + (sub.id || si),
            title: String(sub.title || "").trim() || fromTitle + " #" + (si + 1),
            value: normalizeScalarValue(sub.value),
            enabled: true,
            meta: Object.assign({}, sub.meta || {}, { wired: true, fromId: src.id, fromTitle }),
          });
        }
        entries.push({
          wireId: w.id,
          toIndex: Number(w.toIndex || 0),
          fromId: src.id,
          fromTitle,
          ready: true,
          count: subEnabled.length,
          preview: T("批次 {n} 项", { n: subEnabled.length }),
        });
      } else if (v) {
        const nv = normalizeScalarValue(v);
        const title =
          (typeof itemTitleOf === "function" && itemTitleOf(src, Number(w.fromIndex || 0), node)) ||
          fromTitle;
        const preview =
          nv.kind === "image"
            ? nv.name || nv.path || "[" + T("图片") + "]"
            : nv.kind === "record"
              ? nv.text || formatRecordText(nv.fields || {})
              : nv.text != null
                ? String(nv.text)
                : nv.path || "[" + nv.kind + "]";
        items.push({
          id: "w_" + w.id,
          title: String(title || fromTitle),
          value: nv,
          enabled: true,
          meta: { wired: true, fromId: src.id, fromTitle },
        });
        entries.push({
          wireId: w.id,
          toIndex: Number(w.toIndex || 0),
          fromId: src.id,
          fromTitle,
          ready: true,
          count: 1,
          preview: String(preview || "").slice(0, 48),
        });
      } else {
        entries.push({
          wireId: w.id,
          toIndex: Number(w.toIndex || 0),
          fromId: src.id,
          fromTitle,
          ready: false,
          count: 0,
          preview: T("等待上游输出"),
        });
      }
    }
    return { entries, items };
  }

  function batchListFromInputNode(node, seen) {
    if (!node) return makeBatchList([], "");
    if (seen && seen.has(node.id)) return makeBatchList([], node.id);
    ensureBatchInputState(node);
    const wired = wiredItemsForBatchInput(node, seen);
    const enabled = (node.items || []).filter((it) => it && it.enabled !== false);
    const manualItems = enabled.map((it, idx) => {
      const val = normalizeScalarValue(it.value);
      const title =
        String(it.title || "").trim() ||
        (val && val.kind === "image" && it.meta && it.meta.sourceName) ||
        T("条目 ") + (idx + 1);
      return {
        id: it.id || "bi_" + idx,
        title,
        value: val,
        enabled: true,
        meta: Object.assign({}, it.meta || {}, { index: idx }),
      };
    });
    return makeBatchList(wired.items.concat(manualItems), node.id);
  }

  function stripCodeFence(text) {
    const s = String(text == null ? "" : text).trim();
    const m = s.match(/^```(?:json|JSON|yaml|YAML)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/);
    return m ? m[1].trim() : s;
  }

  function pickRecordTitle(obj, idx) {
    if (obj && typeof obj === "object") {
      for (const k of ["title", "name", "shot", "scene", "label", "id", "标题", "名称", "镜号", "镜头"]) {
        if (obj[k] != null && String(obj[k]).trim()) return String(obj[k]).trim();
      }
      for (const v of Object.values(obj)) {
        if (typeof v === "string" && v.trim() && v.trim().length <= 40) return v.trim();
      }
    }
    return T("条目 ") + (idx + 1);
  }

  function parseJsonArrayText(text) {
    const clean = stripCodeFence(text);
    if (!clean.startsWith("[")) return null;
    try {
      const arr = JSON.parse(clean);
      if (!Array.isArray(arr)) return null;
      return arr.map((el, idx) => {
        const detId =
          el && typeof el === "object" && el.id != null && String(el.id).trim()
            ? "j_" + String(el.id).trim()
            : "j_" + idx;
        if (el != null && typeof el === "object" && !Array.isArray(el)) {
          const val = normalizeScalarValue(el);
          return {
            id: detId,
            title: pickRecordTitle(el, idx),
            value: val,
            enabled: true,
            meta: { index: idx },
          };
        }
        const str = el == null ? "" : String(el);
        return {
          id: detId,
          title: str.split(/\r?\n/)[0].trim().slice(0, 32) || T("条目 ") + (idx + 1),
          value: { kind: "text", text: str },
          enabled: true,
          meta: { index: idx },
        };
      });
    } catch (_) {
      return null;
    }
  }

  function parseMarkdownHeadings(text) {
    const lines = String(text || "").replace(/\r\n/g, "\n").split("\n");
    const sections = [];
    let curTitle = "";
    let buf = [];
    for (const ln of lines) {
      const m = ln.match(/^#{1,3}\s+(.+?)\s*$/);
      if (m) {
        if (curTitle || buf.join("\n").trim()) {
          sections.push({
            title: curTitle || T("段落 ") + (sections.length + 1),
            body: buf.join("\n").trim(),
          });
        }
        curTitle = m[1].trim();
        buf = [];
      } else {
        buf.push(ln);
      }
    }
    if (curTitle || buf.join("\n").trim()) {
      sections.push({
        title: curTitle || T("段落 ") + (sections.length + 1),
        body: buf.join("\n").trim(),
      });
    }
    const valid = sections.filter((s) => s.title || s.body);
    if (valid.length < 2) return null;
    return valid.map((s, idx) => ({
      id: "md_" + idx,
      title: s.title || T("条目 ") + (idx + 1),
      value: { kind: "text", text: s.body || s.title },
      enabled: true,
      meta: { index: idx },
    }));
  }

  function parseYamlEntriesFallback(text) {
    if (typeof yamlBatchEntries === "function") {
      try {
        const es = yamlBatchEntries(text);
        if (Array.isArray(es) && es.length) {
          return es.map((e, idx) => ({
            id: "ym_" + idx,
            title: String(e.title || T("条目 ") + (idx + 1)),
            value: { kind: "text", text: String(e.content == null ? "" : e.content) },
            enabled: true,
            meta: { index: idx },
          }));
        }
      } catch (_) {}
    }
    const lines = String(text || "").replace(/\r\n/g, "\n").split("\n");
    const out = [];
    let cur = null;
    for (const ln of lines) {
      const m = ln.match(/^([A-Za-z0-9_\-\u4e00-\u9fa5][A-Za-z0-9_\-\s\u4e00-\u9fa5]{0,40}):\s*(.*)$/);
      if (m && !ln.startsWith("  ") && !ln.startsWith("\t")) {
        if (cur) out.push(cur);
        cur = { title: m[1].trim(), buf: m[2] ? [m[2]] : [] };
      } else if (cur) {
        cur.buf.push(ln.replace(/^  /, ""));
      }
    }
    if (cur) out.push(cur);
    if (out.length < 2) return null;
    return out.map((o, idx) => ({
      id: "ym_" + idx,
      title: o.title || T("条目 ") + (idx + 1),
      value: { kind: "text", text: o.buf.join("\n").trim() },
      enabled: true,
      meta: { index: idx },
    }));
  }

  function extractFormListItems(srcNode, rawVal, formFieldName) {
    let formObj = null;
    if (srcNode && srcNode.kind === "input_form") {
      formObj = { fields: srcNode.fields || [], values: srcNode.values || {} };
    } else if (rawVal && rawVal.kind === "text") {
      try {
        const p = JSON.parse(stripCodeFence(rawVal.text));
        if (p && Array.isArray(p.fields) && p.values && typeof p.values === "object") {
          formObj = p;
        }
      } catch (_) {}
    }
    if (!formObj) return null;
    const listFields = (formObj.fields || []).filter((f) => f && f.type === "list");
    if (!listFields.length) return null;
    const picked =
      (formFieldName && listFields.find((f) => f.id === formFieldName || f.label === formFieldName)) ||
      listFields[0];
    const rows = Array.isArray(formObj.values[picked.id]) ? formObj.values[picked.id] : [];
    const childMap = new Map();
    for (const c of picked.children || []) {
      if (c && c.id) childMap.set(c.id, c);
    }
    const items = rows.map((row, idx) => {
      const rv = (row && row.values) || row || {};
      const fields = {};
      let firstTitle = "";
      for (const [cid, val] of Object.entries(rv)) {
        const def = childMap.get(cid);
        const label = (def && def.label) || cid;
        if (val && typeof val === "object" && val.path) {
          const kind = def && (def.type === "image" || def.type === "video" || def.type === "audio" || def.type === "file")
            ? def.type
            : "file";
          fields[label] = { kind, path: String(val.path), text: String(val.desc || val.path) };
        } else {
          const str = val == null ? "" : String(val);
          fields[label] = { kind: "text", text: str };
          if (!firstTitle && str.trim() && str.trim().length <= 40) firstTitle = str.trim();
        }
      }
      return {
        id: (row && row.id) || "fr_" + idx,
        title: firstTitle || T("条目 ") + (idx + 1),
        value: { kind: "record", fields, text: formatRecordText(fields) },
        enabled: true,
        meta: { index: idx, fieldId: picked.id },
      };
    });
    return makeBatchList(items, srcNode ? srcNode.id : "", "record");
  }

  function parseDelimiterItems(text, delim) {
    const d = String(delim || "---");
    const esc = d.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp("\\r?\\n\\s*" + esc + "\\s*\\r?\\n");
    const parts = String(text || "").split(re).map((s) => s.trim()).filter(Boolean);
    if (!parts.length) return [];
    return parts.map((p, idx) => ({
      id: "dl_" + idx,
      title: p.split(/\r?\n/)[0].trim().slice(0, 32) || T("条目 ") + (idx + 1),
      value: { kind: "text", text: p },
      enabled: true,
      meta: { index: idx },
    }));
  }

  function parseToBatchList(rawVal, portDef, srcNode) {
    const srcId = (srcNode && srcNode.id) || "";
    if (!rawVal && !(srcNode && srcNode.kind === "input_form")) {
      return makeBatchList([], srcId);
    }
    if (rawVal && rawVal.kind === "batch") {
      const enabled = (rawVal.items || []).filter((it) => it && it.enabled !== false);
      return makeBatchList(enabled, rawVal.sourceNodeId || srcId, rawVal.itemKind);
    }
    const formBatch = extractFormListItems(srcNode, rawVal, portDef && portDef.formField);
    if (formBatch) return formBatch;

    if (rawVal && rawVal.kind === "text") {
      const text = String(rawVal.text == null ? "" : rawVal.text);
      if (!text.trim()) return makeBatchList([], srcId);
      const mode = (portDef && portDef.splitMode) || "auto";
      if (mode === "json") {
        const arr = parseJsonArrayText(text);
        if (arr) return makeBatchList(arr, srcId);
        return makeBatchList([], srcId);
      }
      if (mode === "md_heading") {
        const md = parseMarkdownHeadings(text);
        if (md) return makeBatchList(md, srcId);
      }
      if (mode === "delimiter") {
        return makeBatchList(parseDelimiterItems(text, portDef && portDef.splitDelimiter), srcId);
      }
      if (mode === "yaml") {
        const ym = parseYamlEntriesFallback(text);
        if (ym) return makeBatchList(ym, srcId);
      }
      if (mode === "blank_line") {
        const chunks = text.replace(/\r\n/g, "\n").split(/\n\s*\n+/).map((s) => s.trim()).filter(Boolean);
        return makeBatchList(
          chunks.map((c, idx) => ({
            id: "bl_" + idx,
            title: c.split("\n")[0].trim().slice(0, 32) || T("条目 ") + (idx + 1),
            value: { kind: "text", text: c },
            enabled: true,
            meta: { index: idx },
          })),
          srcId,
        );
      }
      if (mode === "lines") {
        const lines = text.replace(/\r\n/g, "\n").split("\n").map((s) => s.trim()).filter(Boolean);
        return makeBatchList(
          lines.map((c, idx) => ({
            id: "ln_" + idx,
            title: c.slice(0, 32) || T("条目 ") + (idx + 1),
            value: { kind: "text", text: c },
            enabled: true,
            meta: { index: idx },
          })),
          srcId,
        );
      }
      // auto mode
      const j = parseJsonArrayText(text);
      if (j) return makeBatchList(j, srcId);
      const md = parseMarkdownHeadings(text);
      if (md) return makeBatchList(md, srcId);
      const dl = parseDelimiterItems(text, (portDef && portDef.splitDelimiter) || "---");
      if (dl.length >= 2) return makeBatchList(dl, srcId);
      const ym = parseYamlEntriesFallback(text);
      if (ym) return makeBatchList(ym, srcId);
      const blanks = text.replace(/\r\n/g, "\n").split(/\n\s*\n+/).map((s) => s.trim()).filter(Boolean);
      if (blanks.length >= 2) {
        return makeBatchList(
          blanks.map((c, idx) => ({
            id: "bl_" + idx,
            title: c.split("\n")[0].trim().slice(0, 32) || T("条目 ") + (idx + 1),
            value: { kind: "text", text: c },
            enabled: true,
            meta: { index: idx },
          })),
          srcId,
        );
      }
      const lines = text.replace(/\r\n/g, "\n").split("\n").map((s) => s.trim()).filter(Boolean);
      if (lines.length >= 2) {
        return makeBatchList(
          lines.map((c, idx) => ({
            id: "ln_" + idx,
            title: c.slice(0, 32) || T("条目 ") + (idx + 1),
            value: { kind: "text", text: c },
            enabled: true,
            meta: { index: idx },
          })),
          srcId,
        );
      }
      return makeBatchList(
        [
          {
            id: "tx_0",
            title: text.trim().split(/\r?\n/)[0].slice(0, 32) || T("条目 1"),
            value: { kind: "text", text },
            enabled: true,
            meta: { index: 0 },
          },
        ],
        srcId,
      );
    }

    if (rawVal && rawVal.kind) {
      const nm =
        (rawVal.path && String(rawVal.path).split(/[\\/]/).pop()) ||
        (srcNode && srcNode.title) ||
        T("条目 1");
      return makeBatchList(
        [{ id: "s_0", title: nm, value: normalizeScalarValue(rawVal), enabled: true, meta: { index: 0 } }],
        srcId,
        rawVal.kind,
      );
    }
    return makeBatchList([], srcId);
  }

  function smartParseClipboard(text, preferredMode) {
    const bl = parseToBatchList({ kind: "text", text: String(text || "") }, { splitMode: preferredMode || "auto" }, null);
    return (bl.items || []).map((it) => Object.assign({}, it, { id: mkId("bi") }));
  }

  /* ── 4. 迭代展开（Zip / Cartesian）与状态同步 ─────────────────────────── */

  function readExternalPortInputs(container, opts) {
    if (opts && opts.extInputs && typeof opts.extInputs === "object") {
      return opts.extInputs;
    }
    const out = {};
    if (typeof superExternalInWires !== "function" || typeof nodeById !== "function" || typeof valueForInput !== "function") {
      return out;
    }
    for (const w of superExternalInWires(container)) {
      const pi = Number(w.toIndex || 0);
      if (pi <= 0 || out[pi]) continue;
      const src = nodeById(w.from);
      if (!src) continue;
      const val = valueForInput(src, Number(w.fromIndex || 0), container);
      out[pi] = { src, val };
    }
    return out;
  }

  function resolveContainerIterations(container, opts) {
    ensureBatchContainerState(container);
    const cfg = container.batchConfig;
    const ext = readExternalPortInputs(container, opts);
    const iterCols = [];
    const sharedValues = {};

    cfg.inputs.forEach((def, idx) => {
      const pi = idx + 1;
      const entry = ext[pi] || null;
      if (def.mode === "shared") {
        sharedValues[pi] = entry ? normalizeScalarValue(entry.val) : null;
        return;
      }
      const list = entry
        ? parseToBatchList(entry.val, def, entry.src)
        : makeBatchList([], "");
      iterCols.push({ portIndex: pi, def, items: list.items || [] });
    });

    const connectedCols = iterCols.filter((c) => ext[c.portIndex] && c.items.length > 0);
    const activeCols = connectedCols.length ? connectedCols : iterCols.filter((c) => ext[c.portIndex]);
    const rows = [];
    let mismatchWarn = "";

    if (activeCols.length === 1) {
      const col = activeCols[0];
      col.items.forEach((it, idx) => {
        const iv = {};
        iv[col.portIndex] = it.value;
        rows.push({
          key: String(it.id || "r_" + idx),
          index: idx,
          title: String(it.title || T("条目 ") + (idx + 1)),
          iterValues: iv,
          fields: it.value && it.value.kind === "record" ? it.value.fields || {} : {},
        });
      });
    } else if (activeCols.length >= 2) {
      if (cfg.pairMode === "cartesian") {
        let combos = [{ keys: [], titles: [], iterValues: {}, fields: {} }];
        for (const col of activeCols) {
          const next = [];
          for (const base of combos) {
            col.items.forEach((it, j) => {
              const iv = Object.assign({}, base.iterValues);
              iv[col.portIndex] = it.value;
              const flds = Object.assign(
                {},
                base.fields,
                it.value && it.value.kind === "record" ? it.value.fields || {} : {},
              );
              next.push({
                keys: base.keys.concat([String(it.id || j)]),
                titles: base.titles.concat([String(it.title || T("条目 ") + (j + 1))]),
                iterValues: iv,
                fields: flds,
              });
            });
          }
          combos = next;
        }
        combos.forEach((c, idx) => {
          rows.push({
            key: c.keys.join("__"),
            index: idx,
            title: c.titles.join(" · "),
            iterValues: c.iterValues,
            fields: c.fields,
          });
        });
      } else {
        const lens = activeCols.map((c) => c.items.length);
        const minL = Math.min(...lens);
        const maxL = Math.max(...lens);
        if (minL !== maxL) {
          mismatchWarn = T("多路长度不等（{lens}）· 按 {mode}", {
            lens: lens.join(" vs "),
            mode: cfg.zipMismatch === "cycle" ? T("循环补齐") : T("最短截断"),
          });
        }
        const total = cfg.zipMismatch === "cycle" ? maxL : minL;
        for (let i = 0; i < total; i++) {
          const iv = {};
          const flds = {};
          let primaryTitle = "";
          let primaryKey = "";
          activeCols.forEach((col, cIdx) => {
            const it = col.items[i % col.items.length];
            if (!it) return;
            iv[col.portIndex] = it.value;
            if (it.value && it.value.kind === "record" && it.value.fields) {
              Object.assign(flds, it.value.fields);
            }
            if (cIdx === 0) {
              primaryTitle = String(it.title || T("条目 ") + (i + 1));
              primaryKey = String(it.id || "r_" + i);
            }
          });
          rows.push({
            key: primaryKey || "r_" + i,
            index: i,
            title: primaryTitle || T("条目 ") + (i + 1),
            iterValues: iv,
            fields: flds,
          });
        }
      }
    }

    return {
      rows,
      total: rows.length,
      iterCols,
      sharedValues,
      mismatchWarn,
    };
  }

  function hasLocalGpuInner(container) {
    for (const ch of directInnerNodes(container)) {
      if (!ch) continue;
      if (LOCAL_GPU_KINDS.has(ch.kind)) return true;
      if (ch.kind === "super" && hasLocalGpuInner(ch)) return true;
    }
    return false;
  }

  function effectiveConcurrency(container) {
    ensureBatchContainerState(container);
    const cfg = container.batchConfig;
    const c = Math.max(1, Math.min(16, Number(cfg.concurrency || 3)));
    if (cfg.concurrencyMode === "manual") return c;
    return hasLocalGpuInner(container) ? 1 : c;
  }

  function concurrencyBadgeText(container) {
    ensureBatchContainerState(container);
    const cfg = container.batchConfig;
    const eff = effectiveConcurrency(container);
    if (cfg.concurrencyMode !== "manual" && hasLocalGpuInner(container)) {
      return T("并发 ×1 · 本地GPU");
    }
    return T("并发 ×{n}", { n: eff });
  }

  function hashStr(str) {
    let h = 2166136261;
    const s = String(str == null ? "" : str);
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  function stableValueSig(val, depth) {
    const d = Number(depth || 0);
    if (d > 5) return "…";
    if (val == null) return null;
    if (typeof val === "string") {
      if (val.length > 256) {
        return val.slice(0, 96) + "|#" + val.length + "|" + val.slice(-48);
      }
      return val;
    }
    if (typeof val !== "object") return val;
    if (Array.isArray(val)) {
      return val.slice(0, 64).map((x) => stableValueSig(x, d + 1));
    }
    const out = {};
    for (const k of Object.keys(val).sort()) {
      out[k] = stableValueSig(val[k], d + 1);
    }
    return out;
  }

  const SUBGRAPH_IGNORED_KEYS = new Set([
    "x",
    "y",
    "w",
    "h",
    "output",
    "batchOutputs",
    "error",
    "lastError",
    "lastOutput",
    "ranAt",
    "running",
    "agentSessionId",
    "waitStatus",
    "waitReady",
    "thinking",
    "userSized",
    "autoSized",
    "_aborted",
    "savedPath",
    "savedPaths",
    "savedBody",
    "savedAt",
    "portOutputs",
    "attemptOutputs",
    "attemptsDone",
    "attemptIdx",
    "batchState",
    "_batchRunning",
    "_batchStopping",
    "_activeBatchCtx",
    "_activeWorkerNodes",
    "_currentInnerNodeId",
    "_batchCtx",
    "_batchRuntimeMap",
  ]);

  function computeInnerSubgraphHash(container) {
    if (!container) return "";
    ensureBatchContainerState(container);
    const children = directInnerNodes(container)
      .slice()
      .sort((a, b) => String(a.id).localeCompare(String(b.id)))
      .map((n) => {
        const clean = {};
        for (const k of Object.keys(n).sort()) {
          if (SUBGRAPH_IGNORED_KEYS.has(k) || k.charCodeAt(0) === 95) continue;
          if (n[k] === undefined || n[k] === null) continue;
          clean[k] = stableValueSig(n[k], 0);
        }
        return clean;
      });
    const childIds = new Set(children.map((c) => c.id));
    childIds.add(container.id);
    if (typeof superChildrenOf === "function") {
      for (const ch of superChildrenOf(container.id) || []) {
        if (ch) childIds.add(ch.id);
      }
    }
    const wires = ((typeof S === "object" && S && S.wf && S.wf.wires) || [])
      .filter((w) => w && childIds.has(w.from) && childIds.has(w.to))
      .map((w) => [w.from, Number(w.fromIndex || 0), w.to, Number(w.toIndex || 0), w.rel ? 1 : 0].join(":"))
      .sort();
    const portCfg = {
      inputs: (container.batchConfig.inputs || []).map((p) => [p.id, p.mode || "iter", p.name || ""]),
      outputs: (container.batchConfig.outputs || []).map((p) => [p.id, p.name || "", p.kind || "text"]),
    };
    return hashStr(JSON.stringify({ children, wires, portCfg }));
  }

  function computeItemFingerprint(row, sharedValues, subgraphHash, override) {
    return hashStr(
      JSON.stringify({
        k: row ? String(row.key) : "",
        iv: stableValueSig((row && row.iterValues) || {}),
        sv: stableValueSig(sharedValues || {}),
        sg: subgraphHash || "",
        ov: override ? stableValueSig(override) : "",
      }),
    );
  }

  const LOCAL_GPU_KINDS = new Set([
    "image_gen",
    "image_edit",
    "video_gen",
    "audio_gen",
    "tts_gen",
    "music_gen",
    "digital_human",
    "compute_exec",
    "yue_gen",
    "h3_gen",
  ]);

  function syncBatchStateItems(container, plan, opts) {
    ensureBatchContainerState(container);
    if (container._batchRunning && !(opts && opts.forceSync)) {
      return container.batchState.items || [];
    }
    const sgHash = (opts && opts.subgraphHash) || computeInnerSubgraphHash(container);
    const prevMap = new Map();
    for (const old of container.batchState.items || []) {
      if (old && old.key) prevMap.set(String(old.key), old);
    }
    const nextItems = (plan.rows || []).map((row, idx) => {
      const old = prevMap.get(String(row.key));
      const fp = computeItemFingerprint(row, plan.sharedValues, sgHash, old ? old.override : null);
      if (old) {
        let nextStatus = old.status || "pending";
        let nextFp = old.fingerprint || "";
        if (nextStatus === "done" || nextStatus === "stale") {
          if (!nextFp) {
            nextFp = fp;
          } else if (nextFp !== fp) {
            nextStatus = "stale";
          } else {
            nextStatus = "done";
          }
        }
        return {
          key: String(row.key),
          index: idx,
          title: row.title,
          fingerprint: nextFp,
          status: nextStatus,
          accepted: typeof old.accepted === "boolean" ? old.accepted : nextStatus === "done" || nextStatus === "stale",
          error: old.error || "",
          startedAt: old.startedAt || 0,
          finishedAt: old.finishedAt || 0,
          override: old.override || null,
          outputs: old.outputs && typeof old.outputs === "object" ? old.outputs : {},
          nodeSnapshots:
            old.nodeSnapshots && typeof old.nodeSnapshots === "object" ? old.nodeSnapshots : {},
        };
      }
      return {
        key: String(row.key),
        index: idx,
        title: row.title,
        fingerprint: fp,
        status: "pending",
        accepted: false,
        error: "",
        startedAt: 0,
        finishedAt: 0,
        override: null,
        outputs: {},
        nodeSnapshots: {},
      };
    });
    container.batchState.items = nextItems;
    container.batchState.totalCount = nextItems.length;
    if (!nextItems.length) {
      container.batchState.inspectIndex = 0;
    } else if (container.batchState.inspectIndex >= nextItems.length) {
      container.batchState.inspectIndex = nextItems.length - 1;
    } else if (container.batchState.inspectIndex < 0) {
      container.batchState.inspectIndex = 0;
    }
    return nextItems;
  }

  /* ── 5. 模板变量插值 & 保存路径防覆盖 ─────────────────────────────────── */

  function sanitizeFileSegment(s) {
    const cleaned = String(s == null ? "" : s)
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
      .replace(/\s+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^[_\.]+|[_\.]+$/g, "")
      .slice(0, 48);
    return cleaned || "item";
  }

  function padIndex(i, total) {
    const n = Number(i || 0) + 1;
    const width = Number(total || 0) >= 100 ? 3 : 2;
    return String(n).padStart(width, "0");
  }

  function firstIterPortIndex(container) {
    const inputs = (container && container.batchConfig && container.batchConfig.inputs) || [];
    for (let i = 0; i < inputs.length; i++) {
      if (inputs[i] && inputs[i].mode !== "shared") return i + 1;
    }
    return 0;
  }

  function buildItemCtx(container, plan, itemIndex, item) {
    const row = (plan && plan.rows && plan.rows[itemIndex]) || {
      key: "r_" + itemIndex,
      index: itemIndex,
      title: T("条目 ") + (itemIndex + 1),
      iterValues: {},
      fields: {},
    };
    const iterVals = cloneJson(row.iterValues || {});
    const ov = item && item.override ? cloneJson(item.override) : null;
    if (ov && ov.inputText != null && String(ov.inputText) !== "") {
      const fp = firstIterPortIndex(container);
      if (fp > 0) {
        iterVals[fp] = { kind: "text", text: String(ov.inputText) };
      }
    }
    return {
      containerId: container.id,
      containerTitle: container.title || T("批量容器"),
      itemIndex,
      index: String(itemIndex + 1),
      index0: padIndex(itemIndex, (plan && plan.total) || 1),
      title: row.title || T("条目 ") + (itemIndex + 1),
      total: String((plan && plan.total) || 1),
      iterValues: iterVals,
      sharedValues: (plan && plan.sharedValues) || {},
      fields: row.fields || {},
      override: ov,
    };
  }

  function renderBatchTemplates(str, ctx, opts) {
    if (!str || !ctx) return String(str == null ? "" : str);
    const forFile = !!(opts && opts.forFilename);
    const wrap = (v) => (forFile ? sanitizeFileSegment(v) : String(v == null ? "" : v));
    let out = String(str);
    out = out.split("{{index0}}").join(String(ctx.index0 || "01"));
    out = out.split("{{index}}").join(String(ctx.index || "1"));
    out = out.split("{{title}}").join(wrap(ctx.title));
    out = out.split("{{total}}").join(String(ctx.total || "1"));
    out = out.split("{{container}}").join(wrap(ctx.containerTitle));
    out = out.replace(/\{\{field\.([^\}]+)\}\}/g, (_, key) => {
      const flds = ctx.fields || {};
      const fv = flds[String(key).trim()];
      if (fv == null) return "";
      const raw = typeof fv === "object" ? (fv.text != null ? fv.text : fv.path || "") : fv;
      return wrap(raw);
    });
    return out;
  }

  function resolveBatchOutputPath(rawAbsPath, ctx) {
    const p = String(rawAbsPath || "");
    if (!p || !ctx) return p;
    const sepIdx = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
    const dir = sepIdx >= 0 ? p.slice(0, sepIdx + 1) : "";
    const base = sepIdx >= 0 ? p.slice(sepIdx + 1) : p;
    if (/\{\{[^}]+\}\}/.test(p)) {
      const nextDir = renderBatchTemplates(dir, ctx, { forFilename: true });
      const nextBase = renderBatchTemplates(base, ctx, { forFilename: true });
      return nextDir + nextBase;
    }
    const dotIdx = base.lastIndexOf(".");
    const stem = dotIdx > 0 ? base.slice(0, dotIdx) : base;
    const ext = dotIdx > 0 ? base.slice(dotIdx) : "";
    const suffix = "_" + (ctx.index0 || "01") + "_" + sanitizeFileSegment(ctx.title);
    return dir + stem + suffix + ext;
  }

  function isDescendantOf(node, ancestorId) {
    if (!node || !ancestorId || typeof nodeById !== "function") return false;
    let cur = node;
    const seen = new Set();
    for (let d = 0; d < 16 && cur; d++) {
      const pid = typeof nodeParentSuperId === "function" ? nodeParentSuperId(cur) : cur.parentSuperId || "";
      if (!pid) return false;
      if (String(pid) === String(ancestorId)) return true;
      if (seen.has(pid)) return false;
      seen.add(pid);
      cur = nodeById(pid);
    }
    return false;
  }

  function parentBatchContainerOf(node) {
    if (!node || typeof nodeById !== "function") return null;
    let cur = node;
    const seen = new Set();
    for (let d = 0; d < 16 && cur; d++) {
      const pid = typeof nodeParentSuperId === "function" ? nodeParentSuperId(cur) : cur.parentSuperId || "";
      if (!pid || seen.has(pid)) return null;
      seen.add(pid);
      const p = nodeById(pid);
      if (!p) return null;
      if (isBatchContainerNode(p)) return p;
      cur = p;
    }
    return null;
  }

  function activeBatchCtxFor(node) {
    if (node && node._batchCtx && node._batchCtx.containerId) {
      return node._batchCtx;
    }
    const g = typeof globalThis !== "undefined" ? globalThis : null;
    const ctx = g && g.__MT_ACTIVE_BATCH_CTX;
    if (!ctx || !node || !ctx.containerId) return null;
    return isDescendantOf(node, ctx.containerId) ? ctx : null;
  }

  /* ── 6. 桥接取数 / 输出结果集 / 快照回显 / 单条 & 全批执行 ───────────────── */

  function resolveBatchBridgeValue(container, portIndex, consumer) {
    ensureBatchContainerState(container);
    const pi = Number(portIndex || 0);
    if (pi <= 0) return null;
    const ctx =
      (consumer && consumer._batchCtx) ||
      container._activeBatchCtx ||
      activeBatchCtxFor({ parentSuperId: container.id });
    const def = inPortDef(container, pi);
    if (!def) return null;
    if (ctx && ctx.containerId === container.id) {
      return def.mode === "shared"
        ? cloneJson(ctx.sharedValues[pi] || null)
        : cloneJson(ctx.iterValues[pi] || null);
    }
    const plan = resolveContainerIterations(container);
    if (def.mode === "shared") return cloneJson(plan.sharedValues[pi] || null);
    if (!plan.rows.length) return null;
    const idx = Math.max(0, Math.min(plan.rows.length - 1, Number(container.batchState.inspectIndex || 0)));
    const stItem = (container.batchState.items || [])[idx];
    if (stItem && stItem.override && stItem.override.inputText != null && String(stItem.override.inputText) !== "") {
      if (pi === firstIterPortIndex(container)) {
        return { kind: "text", text: String(stItem.override.inputText) };
      }
    }
    return cloneJson(plan.rows[idx].iterValues[pi] || null);
  }

  function isBatchOutputWire(fromNode, fromIndex) {
    if (!fromNode) return false;
    if (isBatchInputNode(fromNode)) return true;
    if (isBatchContainerNode(fromNode)) return !outPortIsControl(fromNode, Number(fromIndex || 0));
    return false;
  }

  function batchWireBadgeInfo(fromNode, fromIndex) {
    if (!isBatchOutputWire(fromNode, fromIndex)) return null;
    if (isBatchInputNode(fromNode)) {
      const bl = batchListFromInputNode(fromNode);
      const total = bl.items.length;
      return {
        total,
        ready: total,
        text: "×" + total,
        cls: total ? "ready" : "empty",
      };
    }
    ensureBatchContainerState(fromNode);
    const oi = Number(fromIndex || 0);
    const stItems = (fromNode.batchState && fromNode.batchState.items) || [];
    const total = stItems.length || Number(fromNode.batchState.totalCount || 0);
    if (!total) return { total: 0, ready: 0, text: "×0", cls: "empty" };
    let ready = 0;
    for (const it of stItems) {
      if (it && (it.status === "done" || it.status === "stale") && it.accepted !== false && it.outputs && it.outputs["$" + oi]) {
        ready += 1;
      }
    }
    if (ready === total) return { total, ready, text: "✓" + total, cls: "done" };
    if (ready > 0) return { total, ready, text: "✓" + ready + "/" + total, cls: "partial" };
    return { total, ready: 0, text: "×" + total, cls: "ready" };
  }

  function formatBatchAsReduceText(batchVal) {
    if (!batchVal || batchVal.kind !== "batch" || !Array.isArray(batchVal.items)) return "";
    const parts = [];
    let n = 0;
    for (const it of batchVal.items) {
      if (!it || it.enabled === false) continue;
      n += 1;
      const v = it.value;
      let body = "";
      if (v && typeof v === "object") {
        if (v.kind === "record") {
          body = v.text || formatRecordText(v.fields || {});
        } else if (v.kind === "text") {
          body = String(v.text || "");
        } else if (v.kind === "image") {
          body = "[" + T("图片") + "] " + (v.name || v.path || it.title || "");
        } else if (v.kind === "audio" || v.kind === "video" || v.kind === "file") {
          body = "[" + v.kind + "] " + (v.path || v.name || it.title || "");
        } else if (typeof v.text === "string") {
          body = v.text;
        } else {
          try {
            body = JSON.stringify(v);
          } catch (_) {
            body = String(v);
          }
        }
      } else if (v != null) {
        body = String(v);
      }
      const head = "### " + n + ". " + (it.title || T("条目 ") + n);
      parts.push(body ? head + "\n" + body : head);
    }
    return parts.join("\n\n---\n\n");
  }

  function extractBatchImages(batchVal) {
    if (!batchVal || batchVal.kind !== "batch" || !Array.isArray(batchVal.items)) return [];
    const out = [];
    for (const it of batchVal.items) {
      if (!it || it.enabled === false) continue;
      const v = it.value;
      if (v && v.kind === "image") out.push(v);
    }
    return out;
  }

  function batchListToJsArray(batchVal) {
    if (!batchVal || batchVal.kind !== "batch" || !Array.isArray(batchVal.items)) return [];
    const out = [];
    for (const it of batchVal.items) {
      if (!it || it.enabled === false) continue;
      const v = it.value;
      if (v && typeof v === "object") {
        if (v.kind === "text") {
          out.push(String(v.text || ""));
        } else if (v.kind === "record") {
          out.push(
            Object.assign({}, v.fields || {}, {
              _id: it.id,
              _title: it.title || "",
              _text: String(v.text || ""),
            }),
          );
        } else {
          out.push(Object.assign({ _id: it.id, _title: it.title || "" }, cloneJson(v)));
        }
      } else {
        out.push(v != null ? v : "");
      }
    }
    return out;
  }

  function valueForBatchContainerOutput(container, outIndex) {
    ensureBatchContainerState(container);
    const oi = Number(outIndex || 0);
    if (outPortIsControl(container, oi)) return null;
    const stItems = (container.batchState && container.batchState.items) || [];
    const outItems = [];
    for (const it of stItems) {
      if (!it || (it.status !== "done" && it.status !== "stale") || it.accepted === false) continue;
      const v = it.outputs && it.outputs["$" + oi];
      if (!v) continue;
      outItems.push({
        id: it.key,
        title: it.title,
        value: cloneJson(v),
        enabled: true,
        meta: { index: it.index },
      });
    }
    return makeBatchList(outItems, container.id);
  }

  const SNAP_FIELDS = [
    "output",
    "error",
    "ranAt",
    "savedPath",
    "savedPaths",
    "savedBody",
    "savedAt",
    "portOutputs",
    "attemptOutputs",
    "attemptsDone",
    "attemptIdx",
  ];

  function snapshotInnerNode(n) {
    if (!n) return null;
    const snap = {};
    for (const k of SNAP_FIELDS) {
      if (n[k] !== undefined) snap[k] = cloneJson(n[k]);
    }
    return snap;
  }

  function applyNodeSnapshot(n, snap) {
    if (!n) return;
    if (typeof clearNodeRunState === "function") clearNodeRunState(n);
    else {
      n.output = null;
      n.error = null;
      n.ranAt = 0;
    }
    if (!snap || typeof snap !== "object") return;
    for (const k of SNAP_FIELDS) {
      if (snap[k] !== undefined) n[k] = cloneJson(snap[k]);
    }
  }

  function directInnerNodes(container) {
    if (!container || typeof superChildrenOf !== "function") return [];
    const isIo = typeof isSuperIoNode === "function" ? isSuperIoNode : (x) => x && x.kind === "super_io";
    return (superChildrenOf(container.id) || []).filter((c) => c && !isIo(c));
  }

  function collectOutputsFromSinks(container, runtimeMap) {
    const outs = {};
    if (typeof superInternalOutFeedsAll !== "function" || typeof nodeById !== "function" || typeof valueForInput !== "function") {
      return outs;
    }
    for (const w of superInternalOutFeedsAll(container)) {
      const j = Number(w.toIndex || 0);
      if (outPortIsControl(container, j)) continue;
      if (outs["$" + j]) continue;
      const ch = (runtimeMap && runtimeMap.get(w.from)) || nodeById(w.from);
      if (!ch || ch.running) continue;
      const raw = valueForInput(ch, Number(w.fromIndex || 0), ch) || null;
      if (raw) outs["$" + j] = cloneJson(raw);
    }
    return outs;
  }

  const SEED_OVERRIDE_KINDS = new Set([
    "proc_image",
    "proc_video",
    "image_gen",
    "flux3klein_gen",
    "qwenimage_gen",
    "krea2_gen",
    "mossimage_gen",
    "image_upscale",
    "video_gen",
    "audio_gen",
    "yue_gen",
    "h3_gen",
  ]);

  function cloneSubgraphForItem(container, ctx) {
    const liveChildren = directInnerNodes(container);
    const runtimeMap = new Map();
    const clonedNodes = [];
    const hasSeedOverride =
      ctx &&
      ctx.override &&
      ctx.override.seed !== undefined &&
      ctx.override.seed !== "" &&
      Number.isFinite(Number(ctx.override.seed));
    for (const live of liveChildren) {
      const c = cloneJson(live);
      applyNodeSnapshot(c, null);
      if (hasSeedOverride && SEED_OVERRIDE_KINDS.has(c.kind)) {
        c.seed = Number(ctx.override.seed);
      }
      Object.defineProperty(c, "_batchCtx", { value: ctx, configurable: true, enumerable: false, writable: true });
      Object.defineProperty(c, "_batchRuntimeMap", { value: runtimeMap, configurable: true, enumerable: false, writable: true });
      runtimeMap.set(live.id, c);
      clonedNodes.push(c);
    }
    return { runtimeMap, clonedNodes };
  }

  function hydrateInnerNodes(container, itemIndex, opts) {
    ensureBatchContainerState(container);
    const plan = resolveContainerIterations(container);
    const items = syncBatchStateItems(container, plan);
    const idx = items.length ? Math.max(0, Math.min(items.length - 1, Number(itemIndex || 0))) : 0;
    container.batchState.inspectIndex = idx;
    const item = items[idx] || null;
    const snaps = (item && item.nodeSnapshots) || {};
    for (const ch of directInnerNodes(container)) {
      applyNodeSnapshot(ch, snaps[ch.id] || null);
    }
    if (!(opts && opts.silent)) {
      if (typeof S === "object" && S) S._renderSig = null;
      if (typeof renderCanvas === "function") renderCanvas();
    }
    return idx;
  }

  function captureCurrentInspectItem(container) {
    ensureBatchContainerState(container);
    const items = container.batchState.items || [];
    const idx = container.batchState.inspectIndex || 0;
    const item = items[idx];
    if (!item) return;
    if (!item.nodeSnapshots || typeof item.nodeSnapshots !== "object") item.nodeSnapshots = {};
    for (const ch of directInnerNodes(container)) {
      item.nodeSnapshots[ch.id] = snapshotInnerNode(ch);
    }
    const outs = collectOutputsFromSinks(container);
    if (Object.keys(outs).length) item.outputs = outs;
  }

  function setActiveBatchCtx(ctx) {
    const g = typeof globalThis !== "undefined" ? globalThis : null;
    if (!g) return null;
    const prev = g.__MT_ACTIVE_BATCH_CTX || null;
    g.__MT_ACTIVE_BATCH_CTX = ctx || null;
    return prev;
  }

  async function withSingleInspectContext(container, targetNode, fn) {
    ensureBatchContainerState(container);
    const plan = resolveContainerIterations(container);
    const items = syncBatchStateItems(container, plan);
    const idx = items.length ? Math.max(0, Math.min(items.length - 1, container.batchState.inspectIndex || 0)) : 0;
    const ctx = buildItemCtx(container, plan, idx);
    container._activeBatchCtx = ctx;
    const prev = setActiveBatchCtx(ctx);
    try {
      return await fn(ctx);
    } finally {
      setActiveBatchCtx(prev);
      delete container._activeBatchCtx;
      if (items[idx]) {
        const it = items[idx];
        if (!it.nodeSnapshots || typeof it.nodeSnapshots !== "object") it.nodeSnapshots = {};
        if (targetNode) it.nodeSnapshots[targetNode.id] = snapshotInnerNode(targetNode);
        const outs = collectOutputsFromSinks(container);
        if (Object.keys(outs).length) {
          it.outputs = outs;
          if (!targetNode || !targetNode.error) {
            it.status = "done";
            it.accepted = true;
          }
        }
      }
      if (typeof scheduleSave === "function") scheduleSave();
      if (typeof renderCanvas === "function") renderCanvas();
    }
  }

  function isInnerRunnable(n) {
    if (!n) return false;
    if (typeof isSuperIoNode === "function" && isSuperIoNode(n)) return false;
    if (n.kind === "wait_file") return false;
    if (n.kind === "super") {
      return (typeof isToolNode === "function" && isToolNode(n)) || isBatchContainerNode(n);
    }
    return !!(
      (typeof isAutoProcKind === "function" && isAutoProcKind(n)) ||
      (typeof isMediaGenNode === "function" && isMediaGenNode(n)) ||
      (typeof isComputeExecKind === "function" && isComputeExecKind(n)) ||
      (typeof isSaveNode === "function" && isSaveNode(n)) ||
      n.kind === "net_recv" ||
      n.kind === "net_send"
    );
  }

  function collectInnerRunnableOrder(container) {
    const units = directInnerNodes(container).filter(isInnerRunnable);
    if (units.length < 2) return units;
    const ids = new Set(units.map((n) => n.id));
    const byY = (a, b) => (Number(a.y) || 0) - (Number(b.y) || 0) || (Number(a.x) || 0) - (Number(b.x) || 0);
    const adj = new Map(units.map((n) => [n.id, []]));
    const indeg = new Map(units.map((n) => [n.id, 0]));
    const wires = (typeof S === "object" && S && S.wf && S.wf.wires) || [];
    const seenEdge = new Set();
    for (const w of wires) {
      if (!w || w.rel || !ids.has(w.from) || !ids.has(w.to) || w.from === w.to) continue;
      const key = w.from + ">" + w.to;
      if (seenEdge.has(key)) continue;
      seenEdge.add(key);
      adj.get(w.from).push(w.to);
      indeg.set(w.to, (indeg.get(w.to) || 0) + 1);
    }
    const out = [];
    const placed = new Set();
    const ready = units.filter((n) => !indeg.get(n.id)).sort(byY);
    while (out.length < units.length) {
      if (!ready.length) {
        const rest = units.filter((n) => !placed.has(n.id)).sort(byY);
        for (const n of rest) {
          placed.add(n.id);
          out.push(n);
        }
        break;
      }
      const n = ready.shift();
      if (!n || placed.has(n.id)) continue;
      placed.add(n.id);
      out.push(n);
      for (const tid of adj.get(n.id) || []) {
        indeg.set(tid, (indeg.get(tid) || 0) - 1);
        if (!indeg.get(tid)) {
          const t = units.find((x) => x.id === tid);
          if (t && !placed.has(t.id)) {
            ready.push(t);
            ready.sort(byY);
          }
        }
      }
    }
    return out;
  }

  async function runBatchSingleItem(container, itemIndex, opts) {
    ensureBatchContainerState(container);
    const plan = (opts && opts.plan) || resolveContainerIterations(container);
    const sgHash = (opts && opts.subgraphHash) || computeInnerSubgraphHash(container);
    const items = (opts && opts.items) || syncBatchStateItems(container, plan, { subgraphHash: sgHash });
    const item = items[itemIndex];
    if (!item) return { ok: false, error: T("无效条目") };

    const baseRunnable = collectInnerRunnableOrder(container);
    if (!baseRunnable.length) {
      return { ok: false, error: T("批量容器内部没有可执行的节点") };
    }

    const row = (plan.rows && plan.rows[itemIndex]) || null;
    const itemFp = computeItemFingerprint(row, plan.sharedValues, sgHash, item.override || null);

    item.status = "running";
    item.error = "";
    item.startedAt = Date.now();
    item.nodeSnapshots = {};
    item.outputs = {};

    const concurrentMode = !!(opts && opts.concurrent);
    if (!concurrentMode) {
      for (const ch of directInnerNodes(container)) {
        applyNodeSnapshot(ch, null);
      }
      container.batchState.inspectIndex = itemIndex;
    }

    const ctx = buildItemCtx(container, plan, itemIndex, item);
    const { runtimeMap } = cloneSubgraphForItem(container, ctx);
    const runnable = baseRunnable.map((n) => runtimeMap.get(n.id) || n);
    if (!container._activeWorkerNodes) container._activeWorkerNodes = new Set();

    let prevCtx = null;
    if (!concurrentMode) {
      container._activeBatchCtx = ctx;
      prevCtx = setActiveBatchCtx(ctx);
    }
    let itemErr = "";

    try {
      for (const n of runnable) {
        if (container._batchStopping) {
          itemErr = T("已手动停止");
          break;
        }
        container._currentInnerNodeId = n.id;
        container._activeWorkerNodes.add(n);
        const lockKey = container.id + "::" + itemIndex + "::" + n.id;
        try {
          if (typeof isSaveNode === "function" && isSaveNode(n)) {
            if (typeof saveNodeOnce === "function") {
              const ok = await saveNodeOnce(n, true, { manual: true });
              if (!ok && !n.error) itemErr = itemErr || (n.title || T("保存")) + T("：保存未完成");
            } else if (typeof saveNodeAction === "function") {
              await saveNodeAction(n, { skipWsGate: true, manual: true });
            }
          } else if (typeof playNode === "function") {
            await playNode(n, true, { noCascade: true, ensureUpstream: false, batchDriven: true, lockKey });
          }
        } finally {
          container._activeWorkerNodes.delete(n);
        }
        const snap = snapshotInnerNode(n);
        item.nodeSnapshots[n.id] = snap;
        if (itemIndex === Number(container.batchState.inspectIndex || 0)) {
          const liveNode = typeof nodeById === "function" ? nodeById(n.id) : null;
          if (liveNode) applyNodeSnapshot(liveNode, snap);
        }
        if (n.error) {
          itemErr = (n.title || n.kind) + "：" + String(n.error);
          break;
        }
        if (n._aborted) {
          itemErr = T("已手动停止");
          break;
        }
      }
      if (!itemErr) {
        item.outputs = collectOutputsFromSinks(container, runtimeMap);
      }
    } catch (e) {
      itemErr = (e && e.message) || String(e);
    } finally {
      if (!concurrentMode) {
        container._currentInnerNodeId = "";
        setActiveBatchCtx(prevCtx);
        delete container._activeBatchCtx;
      }
      item.finishedAt = Date.now();
      if (container._batchStopping && itemErr === T("已手动停止")) {
        item.status = "pending";
        item.error = "";
        item.accepted = false;
      } else if (itemErr) {
        item.status = "error";
        item.error = itemErr;
        item.accepted = false;
      } else {
        item.status = "done";
        item.fingerprint = itemFp;
        item.error = "";
        item.accepted = true;
      }
    }
    return { ok: !itemErr, error: itemErr };
  }

  async function runBatchContainer(container, opts) {
    ensureBatchContainerState(container);
    opts = opts || {};
    if (container._batchRunning) return;

    const runnable = collectInnerRunnableOrder(container);
    if (!runnable.length) {
      container.error = T("批量容器内部没有可执行的节点");
      if (!opts.quiet && typeof toast === "function") toast(container.error, "warn");
      if (typeof renderCanvas === "function") renderCanvas();
      return;
    }

    const plan = resolveContainerIterations(container);
    const sgHash = computeInnerSubgraphHash(container);
    const items = syncBatchStateItems(container, plan, { subgraphHash: sgHash });
    if (!items.length) {
      container.error = T("没有可迭代的输入条目");
      if (!opts.quiet && typeof toast === "function") toast(container.error, "warn");
      if (typeof renderCanvas === "function") renderCanvas();
      return;
    }

    const mode = opts.mode || "incremental";
    let targetIndices = [];
    if (mode === "single") {
      const idx = Math.max(0, Math.min(items.length - 1, Number(opts.itemIndex != null ? opts.itemIndex : container.batchState.inspectIndex || 0)));
      targetIndices = [idx];
    } else if (mode === "all") {
      targetIndices = items.map((_, i) => i);
    } else if (mode === "failed") {
      targetIndices = items.map((it, i) => (it.status !== "done" ? i : -1)).filter((i) => i >= 0);
    } else {
      targetIndices = items.map((it, i) => (it.status !== "done" ? i : -1)).filter((i) => i >= 0);
      if (!targetIndices.length) {
        if (!opts.quiet && typeof confirmDialog === "function") {
          const okAll = await confirmDialog(
            T("当前 {n} 条目均已完成。是否强制重跑全部条目？", { n: items.length }),
            { title: container.title || T("批量容器") },
          );
          if (!okAll) return;
        }
        targetIndices = items.map((_, i) => i);
      }
    }

    if (
      mode !== "single" &&
      container.batchConfig.pairMode === "cartesian" &&
      targetIndices.length > 25 &&
      !opts.skipConfirm &&
      typeof confirmDialog === "function"
    ) {
      const go = await confirmDialog(
        T("全组合（笛卡尔积）将执行 {n} 次循环迭代，是否继续？", { n: targetIndices.length }),
        { title: T("确认批量规模") },
      );
      if (!go) return;
    }

    container.error = null;
    container._batchRunning = true;
    container._batchStopping = false;
    container._activeWorkerNodes = new Set();
    container.running = true;
    if (typeof S === "object" && S) S._renderSig = null;
    if (typeof renderCanvas === "function") renderCanvas();

    let okCount = 0;
    let errCount = 0;
    const prevInspect = container.batchState.inspectIndex || 0;
    const conc = mode === "single" ? 1 : Math.min(effectiveConcurrency(container), targetIndices.length);
    const useConcurrent = conc > 1;

    try {
      if (!useConcurrent) {
        for (const idx of targetIndices) {
          if (container._batchStopping) break;
          const res = await runBatchSingleItem(container, idx, { plan, subgraphHash: sgHash, items, concurrent: false });
          if (res.ok) okCount += 1;
          else {
            errCount += 1;
            if (container.batchConfig.onError === "stop" && !container._batchStopping) {
              break;
            }
          }
          if (typeof S === "object" && S) S._renderSig = null;
          if (typeof renderCanvas === "function") renderCanvas();
        }
      } else {
        let cursor = 0;
        let abortPool = false;
        async function workerLoop() {
          while (!container._batchStopping && !abortPool) {
            const pos = cursor++;
            if (pos >= targetIndices.length) return;
            const idx = targetIndices[pos];
            const res = await runBatchSingleItem(container, idx, { plan, subgraphHash: sgHash, items, concurrent: true });
            if (res.ok) okCount += 1;
            else {
              errCount += 1;
              if (container.batchConfig.onError === "stop") {
                abortPool = true;
              }
            }
            if (typeof S === "object" && S) S._renderSig = null;
            if (typeof renderCanvas === "function") renderCanvas();
          }
        }
        const workers = [];
        for (let w = 0; w < conc; w++) workers.push(workerLoop());
        await Promise.all(workers);
      }
      container.batchState.lastRunAt = Date.now();
      container.ranAt = Date.now();
    } finally {
      container._batchRunning = false;
      container.running = false;
      if (container._activeWorkerNodes) container._activeWorkerNodes.clear();
      const finalInspect = mode === "single" ? targetIndices[0] : prevInspect;
      hydrateInnerNodes(container, finalInspect, { silent: true });
      if (typeof scheduleSave === "function") scheduleSave(true);
      if (typeof S === "object" && S) S._renderSig = null;
      if (typeof renderCanvas === "function") renderCanvas();
    }

    if (!opts.quiet && typeof toast === "function") {
      if (container._batchStopping) {
        toast(T("已停止批量执行（已完成 {ok} 条保留）", { ok: okCount }), "warn");
      } else {
        toast(
          errCount
            ? T("批量完成：成功 {ok} 条 · 失败 {err} 条", { ok: okCount, err: errCount })
            : T("批量完成：共 {ok} 条全部成功", { ok: okCount }),
          errCount ? "warn" : "ok",
        );
      }
    }

    if (
      !container._batchStopping &&
      okCount > 0 &&
      typeof fireControlOutgoing === "function"
    ) {
      const ctrlOut = container.batchConfig.outputs.length;
      try {
        await fireControlOutgoing(container, ctrlOut, new Set([container.id]));
      } catch (_) {}
    }
  }

  async function stopBatchContainer(container) {
    if (!container) return;
    container._batchStopping = true;
    const stopSet = new Set();
    if (container._activeWorkerNodes && container._activeWorkerNodes.size) {
      for (const n of container._activeWorkerNodes) {
        if (n) stopSet.add(n);
      }
    }
    const curId = container._currentInnerNodeId;
    if (curId && typeof nodeById === "function") {
      const cur = nodeById(curId);
      if (cur) stopSet.add(cur);
    }
    if (typeof stopNode === "function") {
      for (const n of stopSet) {
        try {
          await stopNode(n);
        } catch (_) {}
      }
    }
  }

  function setItemAccepted(container, itemIndex, accepted) {
    if (!container) return false;
    ensureBatchContainerState(container);
    const items = container.batchState.items || [];
    const it = items[Number(itemIndex)];
    if (!it) return false;
    it.accepted = !!accepted;
    if (typeof S === "object" && S) S._renderSig = null;
    if (typeof scheduleSave === "function") scheduleSave();
    if (typeof renderCanvas === "function") renderCanvas();
    return true;
  }

  function setAllItemsAccepted(container, accepted) {
    if (!container) return 0;
    ensureBatchContainerState(container);
    let n = 0;
    for (const it of container.batchState.items || []) {
      if (!it) continue;
      if (it.status === "done" || it.status === "stale") {
        it.accepted = !!accepted;
        n += 1;
      }
    }
    if (typeof S === "object" && S) S._renderSig = null;
    if (typeof scheduleSave === "function") scheduleSave();
    if (typeof renderCanvas === "function") renderCanvas();
    return n;
  }

  function setItemOverride(container, itemIndex, overrideObj) {
    if (!container) return false;
    ensureBatchContainerState(container);
    const plan = resolveContainerIterations(container);
    const items = syncBatchStateItems(container, plan);
    const it = items[Number(itemIndex)];
    if (!it) return false;
    const raw = overrideObj && typeof overrideObj === "object" ? overrideObj : null;
    const extraPrompt = raw && raw.extraPrompt != null ? String(raw.extraPrompt).trim() : "";
    const seed = raw && raw.seed != null && String(raw.seed).trim() !== "" ? String(raw.seed).trim() : "";
    const inputText = raw && raw.inputText != null ? String(raw.inputText) : null;
    const empty = !extraPrompt && !seed && (inputText == null || inputText === "");
    it.override = empty ? null : { extraPrompt, seed, ...(inputText != null ? { inputText } : {}) };
    syncBatchStateItems(container, plan);
    if (typeof S === "object" && S) S._renderSig = null;
    if (typeof scheduleSave === "function") scheduleSave();
    if (typeof renderCanvas === "function") renderCanvas();
    return true;
  }

  function updateInputBatchItemText(container, itemIndex, nextText) {
    if (!container) return false;
    ensureBatchContainerState(container);
    const plan = resolveContainerIterations(container);
    const items = syncBatchStateItems(container, plan);
    const idx = Number(itemIndex);
    const it = items[idx];
    if (!it) return false;
    const fp = firstIterPortIndex(container);
    if (fp > 0 && typeof superExternalInWires === "function" && typeof nodeById === "function") {
      const extW = superExternalInWires(container).find((w) => Number(w.toIndex) === fp);
      const srcNode = extW ? nodeById(extW.from) : null;
      if (srcNode && isBatchInputNode(srcNode) && Array.isArray(srcNode.items)) {
        const keyParts = String(it.key || "").split("__");
        const targetId = keyParts[0];
        const srcItem =
          srcNode.items.find((x) => x && x.enabled !== false && String(x.id) === targetId) ||
          srcNode.items.filter((x) => x && x.enabled !== false)[idx];
        if (srcItem) {
          srcItem.value = { kind: "text", text: String(nextText == null ? "" : nextText) };
          if (it.override && it.override.inputText != null) {
            delete it.override.inputText;
            if (!it.override.extraPrompt && !it.override.seed) it.override = null;
          }
          syncBatchStateItems(container, resolveContainerIterations(container));
          if (typeof S === "object" && S) S._renderSig = null;
          if (typeof scheduleSave === "function") scheduleSave();
          if (typeof renderCanvas === "function") renderCanvas();
          return true;
        }
      }
    }
    const prevOv = it.override && typeof it.override === "object" ? cloneJson(it.override) : {};
    prevOv.inputText = String(nextText == null ? "" : nextText);
    return setItemOverride(container, idx, prevOv);
  }

  function detachBatchItemToCanvas(container, itemIndex, opts) {
    if (!container || typeof S !== "object" || !S || !S.wf) return { ok: false, createdIds: [], createdNodes: [] };
    ensureBatchContainerState(container);
    const plan = resolveContainerIterations(container);
    const items = syncBatchStateItems(container, plan);
    const idx = Math.max(0, Math.min(items.length - 1, Number(itemIndex || 0)));
    const item = items[idx];
    const row = plan.rows && plan.rows[idx];
    if (!item || !row) return { ok: false, createdIds: [], createdNodes: [] };

    if (typeof pushHistory === "function") pushHistory();

    const parentSuperId =
      typeof nodeParentSuperId === "function" ? nodeParentSuperId(container) : container.parentSuperId || "";
    const liveInner = directInnerNodes(container);
    const baseMinX = liveInner.reduce((m, n) => Math.min(m, Number(n.x || 0)), Infinity);
    const baseMinY = liveInner.reduce((m, n) => Math.min(m, Number(n.y || 0)), Infinity);
    const originX = Number.isFinite(baseMinX) ? baseMinX : 0;
    const originY = Number.isFinite(baseMinY) ? baseMinY : 0;
    const cWidth = typeof superDisplaySize === "function" ? superDisplaySize(container).w : Number(container.w || 320);
    const placeX = Number(container.x || 0) + cWidth + 90;
    const placeY = Number(container.y || 0);

    const idMap = new Map();
    const createdIds = [];
    const createdNodes = [];
    const firstFp = firstIterPortIndex(container);

    const inputs = (container.batchConfig && container.batchConfig.inputs) || [];
    for (let i = 0; i < inputs.length; i++) {
      const def = inputs[i];
      const pi = i + 1;
      const val =
        def.mode === "shared"
          ? cloneJson(plan.sharedValues[pi] || null)
          : (item.override && item.override.inputText != null && String(item.override.inputText) !== "" && pi === firstFp
              ? { kind: "text", text: String(item.override.inputText) }
              : cloneJson(row.iterValues[pi] || null));
      const newId = mkId("det");
      const isImg = val && val.kind === "image" && val.path;
      const scalarNode = {
        id: newId,
        kind: isImg ? "input_image" : "input_text",
        x: placeX,
        y: placeY + i * 170,
        w: 220,
        h: 140,
        title: (def.name || T("输入")) + " #" + (idx + 1),
        parentSuperId,
      };
      if (isImg) {
        scalarNode.imageAsset = val.path;
      } else {
        scalarNode.text =
          val && val.kind === "record"
            ? val.text || formatRecordText(val.fields || {})
            : val && val.text != null
              ? String(val.text)
              : val && val.path
                ? String(val.path)
                : "";
      }
      S.wf.nodes.push(scalarNode);
      idMap.set(container.id + ":port:" + pi, newId);
      createdIds.push(newId);
      createdNodes.push(scalarNode);
    }

    const snaps = (item && item.nodeSnapshots) || {};
    for (const ch of liveInner) {
      const c = cloneJson(ch);
      const oldId = c.id;
      c.id = mkId("det");
      c.parentSuperId = parentSuperId;
      c.x = placeX + 280 + Math.max(0, Number(ch.x || 0) - originX);
      c.y = placeY + Math.max(0, Number(ch.y || 0) - originY);
      applyNodeSnapshot(c, snaps[oldId] || null);
      S.wf.nodes.push(c);
      idMap.set(oldId, c.id);
      createdIds.push(c.id);
      createdNodes.push(c);
    }

    const oldWires = (S.wf.wires || []).slice();
    for (const w of oldWires) {
      if (!w) continue;
      if (w.from === container.id && idMap.has(w.to)) {
        const fromId = idMap.get(container.id + ":port:" + Number(w.fromIndex || 0));
        if (fromId) {
          S.wf.wires.push({
            id: mkId("w"),
            from: fromId,
            fromIndex: 0,
            to: idMap.get(w.to),
            toIndex: Number(w.toIndex || 0),
          });
        }
      } else if (idMap.has(w.from) && idMap.has(w.to)) {
        S.wf.wires.push({
          id: mkId("w"),
          from: idMap.get(w.from),
          fromIndex: Number(w.fromIndex || 0),
          to: idMap.get(w.to),
          toIndex: Number(w.toIndex || 0),
          ...(w.rel ? { rel: true } : {}),
        });
      }
    }

    if (opts && opts.rejectOriginal) {
      item.accepted = false;
    }
    if (typeof S === "object" && S) S._renderSig = null;
    if (typeof scheduleSave === "function") scheduleSave(true);
    if (typeof renderCanvas === "function") renderCanvas();
    return { ok: true, createdIds, createdNodes };
  }

  async function exportAcceptedBatchOutputs(container, destDir, opts) {
    ensureBatchContainerState(container);
    const cleanDir = String(destDir || "").replace(/[\\/]+$/, "");
    if (!cleanDir) return { ok: false, count: 0, paths: [], errors: [T("目标目录为空")] };
    const api = (opts && opts.fsApi) || (typeof window !== "undefined" && window.api) || null;
    const plan = resolveContainerIterations(container);
    const items = syncBatchStateItems(container, plan);
    const outsCfg = (container.batchConfig && container.batchConfig.outputs) || [];
    const paths = [];
    const errors = [];
    const acceptedList = items.filter((it) => it && (it.status === "done" || it.status === "stale") && it.accepted !== false);
    const total = acceptedList.length;

    for (let pos = 0; pos < acceptedList.length; pos++) {
      const it = acceptedList[pos];
      const ctx = buildItemCtx(container, plan, it.index, it);
      ctx.index = String(pos + 1);
      ctx.index0 = padIndex(pos, total);
      ctx.total = String(total);

      const portIndices =
        opts && opts.portIndex != null
          ? [Number(opts.portIndex)]
          : outsCfg.map((_, oi) => oi);
      for (const oi of portIndices) {
        const v = it.outputs && it.outputs["$" + oi];
        if (!v) continue;
        const def = outsCfg[oi] || {};
        const stem = sanitizeFileSegment((def.name || container.title || "batch") + (portIndices.length > 1 ? "_" + (oi + 1) : ""));
        const isMedia = (v.kind === "image" || v.kind === "audio" || v.kind === "video" || v.kind === "file") && v.path;
        const ext =
          v.kind === "image"
            ? (String(v.path).match(/\.[a-z0-9]+$/i) || [".png"])[0]
            : v.kind === "audio"
              ? (String(v.path).match(/\.[a-z0-9]+$/i) || [".wav"])[0]
              : v.kind === "video"
                ? (String(v.path).match(/\.[a-z0-9]+$/i) || [".mp4"])[0]
                : v.kind === "file"
                  ? (String(v.path).match(/\.[a-z0-9]+$/i) || [""])[0]
                  : ".md";
        const rawTarget = cleanDir + "/" + stem + ext;
        const targetPath = resolveBatchOutputPath(rawTarget, ctx);
        try {
          if (isMedia && api && typeof api.fileCopyAssetTo === "function") {
            const r = await api.fileCopyAssetTo(v.path, targetPath);
            if (r && r.ok) paths.push(targetPath);
            else errors.push(targetPath);
          } else if (api && typeof api.fileWriteText === "function") {
            const txt =
              v.kind === "record"
                ? v.text || formatRecordText(v.fields || {})
                : v.text != null
                  ? String(v.text)
                  : JSON.stringify(v, null, 2);
            const r = await api.fileWriteText(targetPath, txt);
            if (r && r.ok) paths.push(targetPath);
            else errors.push(targetPath);
          } else {
            errors.push(T("缺少文件写入通道"));
          }
        } catch (e) {
          errors.push(targetPath + ": " + ((e && e.message) || e));
        }
      }
    }
    return { ok: paths.length > 0, count: paths.length, paths, errors };
  }

  function isLegacyBatchNode(node) {
    if (!node) return false;
    if (node.kind === "merge" || node.kind === "split") return true;
    if ((node.kind === "input_image" || node.kind === "input_text") && node.batch) return true;
    return false;
  }

  function migrateLegacyBatchSubgraph(startNode) {
    if (!startNode || typeof S !== "object" || !S || !S.wf) {
      return { ok: false, error: T("无效的画布状态") };
    }
    const allNodes = S.wf.nodes || [];
    const allWires = S.wf.wires || [];
    const byId = (id) => allNodes.find((n) => n && n.id === id) || null;
    const wiresFrom = (id) => allWires.filter((w) => w && !w.rel && w.from === id);
    const wiresToId = (id) => allWires.filter((w) => w && !w.rel && w.to === id);

    // 1. Locate legacy batch source node
    let srcNode = null;
    if (isLegacyBatchNode(startNode) && startNode.kind !== "split") {
      srcNode = startNode;
    } else {
      const q = [startNode];
      const seen = new Set([startNode.id]);
      while (q.length && !srcNode) {
        const cur = q.shift();
        for (const w of wiresToId(cur.id)) {
          const up = byId(w.from);
          if (!up || seen.has(up.id)) continue;
          seen.add(up.id);
          if (isLegacyBatchNode(up) && up.kind !== "split") {
            srcNode = up;
            break;
          }
          q.push(up);
        }
      }
    }
    if (!srcNode) {
      return { ok: false, error: T("未找到可迁移的旧版批量源节点") };
    }

    if (typeof pushHistory === "function") pushHistory();

    const scopeParent =
      typeof nodeParentSuperId === "function" ? nodeParentSuperId(srcNode) : srcNode.parentSuperId || "";

    // 2. Convert legacy entries / merge inputs into BatchList items
    const items = [];
    if (srcNode.kind === "input_text" && srcNode.batch) {
      const es = srcNode.entries || [];
      for (let i = 0; i < es.length; i++) {
        const e = es[i] || {};
        items.push({
          id: mkId("bi"),
          title: e.title || T("条目 ") + (i + 1),
          enabled: true,
          value: { kind: "text", text: String(e.content || "") },
          meta: {},
        });
      }
    } else if (srcNode.kind === "input_image" && srcNode.batch) {
      const es = (srcNode.entries || []).filter((e) => e && e.path);
      for (let i = 0; i < es.length; i++) {
        const e = es[i];
        items.push({
          id: mkId("bi"),
          title: e.title || T("图片 ") + (i + 1),
          enabled: true,
          value: { kind: "image", path: String(e.path) },
          meta: { sourceName: e.sourceName || "" },
        });
      }
    } else if (srcNode.kind === "merge") {
      const inW = wiresToId(srcNode.id);
      for (let i = 0; i < inW.length; i++) {
        const w = inW[i];
        const up = byId(w.from);
        if (!up) continue;
        const v = typeof valueForInput === "function" ? valueForInput(up, Number(w.fromIndex || 0), srcNode) : null;
        if (v) {
          items.push({
            id: mkId("bi"),
            title: up.title || T("条目 ") + (i + 1),
            enabled: true,
            value: cloneJson(v),
            meta: {},
          });
        } else if (up.text != null) {
          items.push({
            id: mkId("bi"),
            title: up.title || T("条目 ") + (i + 1),
            enabled: true,
            value: { kind: "text", text: String(up.text || "") },
            meta: {},
          });
        }
      }
    }

    // 3. BFS collect downstream inner nodes stopping BEFORE agg or split
    const innerNodes = [];
    const innerIds = new Set();
    const boundaryAggWires = [];
    const bfs = [];
    for (const w of wiresFrom(srcNode.id)) {
      const dn = byId(w.to);
      if (dn && !innerIds.has(dn.id) && (dn.parentSuperId || "") === scopeParent) {
        if (dn.batchMode === "agg" || dn.kind === "split") {
          boundaryAggWires.push(w);
        } else {
          innerIds.add(dn.id);
          innerNodes.push(dn);
          bfs.push(dn);
        }
      }
    }
    while (bfs.length) {
      const cur = bfs.shift();
      for (const w of wiresFrom(cur.id)) {
        const dn = byId(w.to);
        if (!dn || innerIds.has(dn.id) || (dn.parentSuperId || "") !== scopeParent) continue;
        if (dn.batchMode === "agg" || dn.kind === "split") {
          boundaryAggWires.push(w);
        } else {
          innerIds.add(dn.id);
          innerNodes.push(dn);
          bfs.push(dn);
        }
      }
    }

    // 4. Create input_batch and batchLoop container
    const ibNode = {
      id: mkId("ib"),
      kind: "input_batch",
      x: Number(srcNode.x || 0),
      y: Number(srcNode.y || 0),
      w: 280,
      h: 240,
      title: srcNode.title || T("批量清单"),
      parentSuperId: scopeParent,
      batchInputMode: "list",
      columns: [],
      items,
    };
    ensureBatchInputState(ibNode);

    const minX = innerNodes.length ? innerNodes.reduce((m, n) => Math.min(m, Number(n.x || 0)), Infinity) : ibNode.x + 340;
    const minY = innerNodes.length ? innerNodes.reduce((m, n) => Math.min(m, Number(n.y || 0)), Infinity) : ibNode.y;
    const bcNode = {
      id: mkId("bc"),
      kind: "super",
      batchLoop: true,
      superOpen: true,
      x: minX,
      y: minY - 20,
      w: 320,
      h: 190,
      expandW: 780,
      expandH: 480,
      title: (srcNode.title || T("批量")) + " · " + T("批量容器"),
      parentSuperId: scopeParent,
      batchConfig: defaultBatchConfig(),
      batchState: defaultBatchState(),
    };
    ensureBatchContainerState(bcNode);

    // Move inner nodes inside bcNode and clear legacy batchMode
    const movedIds = [];
    for (const n of innerNodes) {
      n.parentSuperId = bcNode.id;
      if (n.batchMode) delete n.batchMode;
      movedIds.push(n.id);
    }

    // 5. Rewrite wires cleanly
    const nextWires = [];
    const sinkCandidates = new Set();
    for (const w of allWires) {
      if (!w) continue;
      if (w.from === srcNode.id && innerIds.has(w.to)) {
        nextWires.push({
          id: mkId("w"),
          from: bcNode.id,
          fromIndex: 1,
          to: w.to,
          toIndex: Number(w.toIndex || 0),
        });
        continue;
      }
      if (w.to === srcNode.id || w.from === srcNode.id) {
        if (boundaryAggWires.includes(w)) {
          nextWires.push({
            id: mkId("w"),
            from: bcNode.id,
            fromIndex: 0,
            to: w.to,
            toIndex: Number(w.toIndex || 0),
          });
        }
        continue;
      }
      if (boundaryAggWires.includes(w)) {
        sinkCandidates.add(w.from);
        nextWires.push({
          id: mkId("w"),
          from: bcNode.id,
          fromIndex: 0,
          to: w.to,
          toIndex: Number(w.toIndex || 0),
        });
        continue;
      }
      nextWires.push(w);
    }

    // External wire from input_batch -> batchLoop container port 1
    nextWires.push({
      id: mkId("w"),
      from: ibNode.id,
      fromIndex: 0,
      to: bcNode.id,
      toIndex: 1,
    });

    // Wire sink nodes inside container to bcNode port 0
    if (!sinkCandidates.size && innerNodes.length) {
      const leafInner = innerNodes.filter((n) => !nextWires.some((w) => w.from === n.id && innerIds.has(w.to)));
      if (leafInner.length) sinkCandidates.add(leafInner[leafInner.length - 1].id);
      else sinkCandidates.add(innerNodes[innerNodes.length - 1].id);
    }
    for (const sid of sinkCandidates) {
      nextWires.push({
        id: mkId("w"),
        from: sid,
        fromIndex: 0,
        to: bcNode.id,
        toIndex: 0,
      });
    }

    // Clean agg flag on downstream boundary targets (new system reduces automatically)
    for (const bw of boundaryAggWires) {
      const tgt = byId(bw.to);
      if (tgt && tgt.batchMode) delete tgt.batchMode;
    }

    // Remove srcNode, add ibNode and bcNode
    const filteredNodes = allNodes.filter((n) => n && n.id !== srcNode.id);
    filteredNodes.push(ibNode, bcNode);
    S.wf.nodes = filteredNodes;
    S.wf.wires = nextWires;
    syncBatchStateItems(bcNode, resolveContainerIterations(bcNode));

    if (typeof S === "object" && S) S._renderSig = null;
    if (typeof scheduleSave === "function") scheduleSave(true);
    if (typeof renderCanvas === "function") renderCanvas();
    return { ok: true, batchInputId: ibNode.id, containerId: bcNode.id, movedIds };
  }

  return {
    mkId,
    isBatchContainerNode,
    isBatchInputNode,
    defaultBatchConfig,
    defaultBatchState,
    ensureBatchContainerState,
    ensureBatchInputState,
    inCount,
    outCount,
    inPortIsControl,
    outPortIsControl,
    inPortDef,
    outPortDef,
    portBadge,
    portLabel,
    freeBatchPortIndex,
    batchNodeSig,
    formatRecordText,
    normalizeScalarValue,
    makeBatchList,
    wiredItemsForBatchInput,
    batchListFromInputNode,
    parseToBatchList,
    smartParseClipboard,
    resolveContainerIterations,
    syncBatchStateItems,
    sanitizeFileSegment,
    padIndex,
    renderBatchTemplates,
    resolveBatchOutputPath,
    isDescendantOf,
    parentBatchContainerOf,
    activeBatchCtxFor,
    resolveBatchBridgeValue,
    valueForBatchContainerOutput,
    hasLocalGpuInner,
    effectiveConcurrency,
    concurrencyBadgeText,
    hashStr,
    computeInnerSubgraphHash,
    computeItemFingerprint,
    isBatchOutputWire,
    batchWireBadgeInfo,
    formatBatchAsReduceText,
    extractBatchImages,
    batchListToJsArray,
    cloneSubgraphForItem,
    snapshotInnerNode,
    applyNodeSnapshot,
    hydrateInnerNodes,
    captureCurrentInspectItem,
    withSingleInspectContext,
    collectInnerRunnableOrder,
    runBatchSingleItem,
    runBatchContainer,
    stopBatchContainer,
    setItemAccepted,
    setAllItemsAccepted,
    setItemOverride,
    updateInputBatchItemText,
    detachBatchItemToCanvas,
    exportAcceptedBatchOutputs,
    isLegacyBatchNode,
    migrateLegacyBatchSubgraph,
  };
});
