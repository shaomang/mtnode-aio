/* renderer/mcp/canvas-edit.js — MCP 画布编辑预处理 / 自动排版 / 后处理提交 */
(function () {
  "use strict";
  const P = (window._MTMcpParts = window._MTMcpParts || {});
  const { wfNow, contentHashOf, snap8, basenameOf, fastContentHash, resolveNodeRefInList } = P;

  /* ── canvas_edit 增强预处理（auto-alias / upsert / appendText / replaceText / arrange / focus）── */


  function rewriteRefToken(token, aliasToId) {
    const s = String(token || "").trim();
    return s && aliasToId.has(s) ? aliasToId.get(s) : token;
  }

  function applyTextPatchOps(curText, patch, label, warnings) {
    let txt = String(curText == null ? "" : curText);
    if (patch.replaceText !== undefined) {
      const ops = Array.isArray(patch.replaceText) ? patch.replaceText : [patch.replaceText];
      for (const op of ops) {
        if (!op || typeof op !== "object") continue;
        const find = op.find != null ? String(op.find) : "";
        const rep = op.replace != null ? String(op.replace) : "";
        if (!find) continue;
        if (op.all) {
          if (!txt.includes(find)) warnings.push("replaceText 未匹配到文本：" + find + "（" + label + "）");
          else txt = txt.split(find).join(rep);
        } else {
          const idx = txt.indexOf(find);
          if (idx < 0) warnings.push("replaceText 未匹配到文本：" + find + "（" + label + "）");
          else txt = txt.slice(0, idx) + rep + txt.slice(idx + find.length);
        }
      }
    }
    if (patch.appendText != null) {
      txt = txt + String(patch.appendText);
    }
    return txt;
  }

  const SHORTHAND_KINDS = {
    image: "input_image",
    img: "input_image",
    text: "input_text",
    audio: "input_audio",
    video: "input_video",
    file: "input_any",
    form: "input_form",
    batch: "input_batch",
    save_text: "save",
    save_image: "save",
  };

  function normEditKind(k) {
    const s = String(k || "").trim();
    return SHORTHAND_KINDS[s] || s;
  }

  function extractMediaChecks(spec, token, isCreate) {
    const out = [];
    const k = normEditKind(spec.kind);
    const mediaPath =
      spec.audioPath != null ? spec.audioPath
        : spec.videoPath != null ? spec.videoPath
          : spec.mediaPath != null ? spec.mediaPath
            : spec.mediaAsset != null ? spec.mediaAsset
              : spec.filePath != null ? spec.filePath
                : spec.anyFile != null ? spec.anyFile
                  : spec.path;
    if (mediaPath != null && String(mediaPath).trim()) {
      out.push({
        token,
        kind: k,
        path: String(mediaPath).trim(),
        autoConvert: !!spec.autoConvert,
      });
    }
    if (Array.isArray(spec.filePaths)) {
      for (const fp of spec.filePaths) {
        if (fp != null && String(fp).trim()) {
          out.push({ token, kind: k, path: String(fp).trim(), isFileList: true });
        }
      }
    }
    if (Array.isArray(spec.files)) {
      for (const f of spec.files) {
        const fp = typeof f === "string" ? f : f && (f.path || f.file);
        if (fp != null && String(fp).trim()) {
          out.push({ token, kind: k, path: String(fp).trim(), isFileList: true });
        }
      }
    }
    if ((k === "asset" || !isCreate) && (spec.assetId != null || spec.assetName != null)) {
      out.push({
        token,
        kind: "asset",
        assetId: spec.assetId != null ? String(spec.assetId).trim() : "",
        assetName: spec.assetName != null ? String(spec.assetName).trim() : "",
      });
    }
    return out;
  }

  function prepareCanvasEdit(wf, rawParams) {
    const p = Object.assign({}, rawParams || {});
    const nodes = (wf && Array.isArray(wf.nodes) && wf.nodes) || [];
    const extraWarnings = [];
    const aliasToId = new Map();

    const creates = Array.isArray(p.create) ? p.create.map((x) => Object.assign({}, x)) : [];
    const updates = Array.isArray(p.update) ? p.update.map((x) => Object.assign({}, x)) : [];
    const usedAliases = new Set();
    for (const c of creates) if (c && c.alias) usedAliases.add(String(c.alias));
    let autoSeq = 1;
    const nextAlias = (prefix) => {
      let cand;
      do {
        cand = prefix + autoSeq++;
      } while (usedAliases.has(cand));
      usedAliases.add(cand);
      return cand;
    };

    for (const c of creates) {
      if (!c.alias) c.alias = nextAlias("_a");
      if (c.kind) c.kind = normEditKind(c.kind);
    }

    if (Array.isArray(p.upsert)) {
      for (const raw of p.upsert) {
        if (!raw || typeof raw !== "object") continue;
        const item = Object.assign({}, raw);
        const matchToken = item.id || item.matchTitle || item.title || "";
        const hit = matchToken ? resolveNodeRefInList(nodes, matchToken) : null;
        if (hit) {
          if (item.alias) aliasToId.set(String(item.alias), hit.id);
          const patch = Object.assign({}, item);
          delete patch.kind;
          delete patch.matchTitle;
          delete patch.alias;
          patch.id = hit.id;
          if (!patch.setTitle && item.matchTitle && item.title && item.title !== item.matchTitle) {
            patch.setTitle = item.title;
          }
          delete patch.title;
          updates.push(patch);
        } else {
          const spec = Object.assign({}, item);
          delete spec.matchTitle;
          if (spec.kind) spec.kind = normEditKind(spec.kind);
          if (!spec.alias) spec.alias = nextAlias("_u");
          creates.push(spec);
        }
      }
    }

    if (aliasToId.size) {
      if (Array.isArray(p.connect)) {
        p.connect = p.connect.map((w) =>
          Object.assign({}, w, {
            from: rewriteRefToken(w.from, aliasToId),
            to: rewriteRefToken(w.to, aliasToId),
          }),
        );
      }
      if (Array.isArray(p.disconnect)) {
        p.disconnect = p.disconnect.map((w) =>
          Object.assign({}, w, {
            from: rewriteRefToken(w.from, aliasToId),
            to: rewriteRefToken(w.to, aliasToId),
          }),
        );
      }
      if (Array.isArray(p.superConnect)) {
        p.superConnect = p.superConnect.map((w) =>
          Object.assign({}, w, {
            from: rewriteRefToken(w.from, aliasToId),
            to: rewriteRefToken(w.to, aliasToId),
          }),
        );
      }
      if (p.group && Array.isArray(p.group.nodes)) {
        p.group = Object.assign({}, p.group, {
          nodes: p.group.nodes.map((t0) => rewriteRefToken(t0, aliasToId)),
        });
      }
      if (Array.isArray(p.groups)) {
        p.groups = p.groups.map((g) =>
          Array.isArray(g && g.nodes)
            ? Object.assign({}, g, { nodes: g.nodes.map((t0) => rewriteRefToken(t0, aliasToId)) })
            : g,
        );
      }
    }

    for (const u of updates) {
      if (!u || (u.appendText === undefined && u.replaceText === undefined)) continue;
      const hit =
        (u.id && resolveNodeRefInList(nodes, u.id)) ||
        (u.title && resolveNodeRefInList(nodes, u.title)) ||
        (u.alias && creates.find((c) => c.alias === u.alias)) ||
        null;
      if (hit) {
        const field =
          hit.kind === "input_text" || hit.kind === "remotion" || hit.kind === "deepseek_tts"
            ? "text"
            : hit.kind === "agent_task"
              ? "task"
              : "prompt";
        const baseVal = u[field] !== undefined ? u[field] : hit[field];
        u[field] = applyTextPatchOps(baseVal, u, hit.title || hit.id || u.alias || "", extraWarnings);
      } else {
        extraWarnings.push("未找到用于 appendText/replaceText 的目标节点：" + (u.id || u.title || u.alias || ""));
      }
      delete u.appendText;
      delete u.replaceText;
    }

    /* 收集媒体/文件/素材校验列表（异步 existence / assetsScan / copy 在 postCanvasEdit 执行） */
    const mediaChecks = [];
    const loraChecks = [];
    for (const c of creates) {
      if (c && typeof c === "object") {
        mediaChecks.push(...extractMediaChecks(c, c.alias, true));
        if (c.loras !== undefined) loraChecks.push({ token: c.alias, kind: normEditKind(c.kind) });
      }
    }
    for (const u of updates) {
      if (u && typeof u === "object") {
        mediaChecks.push(...extractMediaChecks(u, u.id || u.alias || u.title, false));
        if (u.loras !== undefined) loraChecks.push({ token: u.id || u.alias || u.title, kind: normEditKind(u.kind || "") });
      }
    }

    /* 拆分增强连接/断开（组线、wireId、强删固定线） */
    const groupConnects = [];
    if (Array.isArray(p.connect)) {
      const normalConnects = [];
      for (const w of p.connect) {
        if (w && (w.fromGroup != null || w.fromSuperGroup != null)) {
          groupConnects.push(
            Object.assign({}, w, {
              to: rewriteRefToken(w.to, aliasToId),
              fromSuperGroup: w.fromSuperGroup != null ? rewriteRefToken(w.fromSuperGroup, aliasToId) : undefined,
            }),
          );
        } else {
          normalConnects.push(w);
        }
      }
      if (normalConnects.length) p.connect = normalConnects;
      else delete p.connect;
    }

    const extraDisconnects = [];
    if (Array.isArray(p.disconnect)) {
      const normalDisc = [];
      for (const d of p.disconnect) {
        if (
          d &&
          (d.id != null ||
            d.fromGroup != null ||
            d.fromSuperGroup != null ||
            d.fromIndex != null ||
            d.toIndex != null ||
            d.force === true)
        ) {
          extraDisconnects.push(
            Object.assign({}, d, {
              from: d.from != null ? rewriteRefToken(d.from, aliasToId) : undefined,
              to: d.to != null ? rewriteRefToken(d.to, aliasToId) : undefined,
              fromSuperGroup: d.fromSuperGroup != null ? rewriteRefToken(d.fromSuperGroup, aliasToId) : undefined,
            }),
          );
        } else {
          normalDisc.push(d);
        }
      }
      if (normalDisc.length) p.disconnect = normalDisc;
      else delete p.disconnect;
    }

    const rewriteArrTokens = (arr) =>
      Array.isArray(arr)
        ? arr.map((x) => {
            if (typeof x === "string") return rewriteRefToken(x, aliasToId);
            if (x && typeof x === "object" && (x.id != null || x.target != null || x.node != null)) {
              const out = Object.assign({}, x);
              if (out.id != null) out.id = rewriteRefToken(out.id, aliasToId);
              if (out.target != null) out.target = rewriteRefToken(out.target, aliasToId);
              if (out.node != null) out.node = rewriteRefToken(out.node, aliasToId);
              return out;
            }
            return x;
          })
        : null;

    const postOps = {
      mediaChecks,
      groupConnects,
      extraDisconnects,
      updateWires: Array.isArray(p.updateWires)
        ? p.updateWires.map((w) =>
            w && typeof w === "object"
              ? Object.assign({}, w, {
                  from: w.from != null ? rewriteRefToken(w.from, aliasToId) : undefined,
                  to: w.to != null ? rewriteRefToken(w.to, aliasToId) : undefined,
                })
              : w,
          )
        : null,
      updateGroups: Array.isArray(p.updateGroups)
        ? p.updateGroups.map((g) => {
            if (!g || typeof g !== "object") return g;
            const copy = Object.assign({}, g);
            for (const k of ["addNodes", "removeNodes", "setNodes"]) {
              if (Array.isArray(copy[k])) copy[k] = copy[k].map((tok) => rewriteRefToken(tok, aliasToId));
            }
            return copy;
          })
        : null,
      ungroup: Array.isArray(p.ungroup) ? p.ungroup.slice() : null,
      deleteGroups: Array.isArray(p.deleteGroups) ? p.deleteGroups.slice() : null,
      duplicate: rewriteArrTokens(p.duplicate),
      duplicateMarks: Array.isArray(p.duplicateMarks) ? p.duplicateMarks.slice() : null,
      convertNodes: rewriteArrTokens(p.convertNodes),
      clearOutputs: p.clearOutputs === true || typeof p.clearOutputs === "string"
        ? p.clearOutputs
        : rewriteArrTokens(p.clearOutputs),
      explodeBatch: rewriteArrTokens(p.explodeBatch),
      focusNodes: rewriteArrTokens(p.focusNodes),
      focusSuper: p.focusSuper !== undefined ? rewriteRefToken(String(p.focusSuper || ""), aliasToId) : undefined,
      loraChecks,
    };

    if (creates.length) p.create = creates;
    else delete p.create;
    if (updates.length) p.update = updates;
    else delete p.update;

    const arrange = p.arrange && typeof p.arrange === "object" ? Object.assign({}, p.arrange) : null;
    const focus = p.focus === true;
    for (const k of [
      "upsert",
      "arrange",
      "focus",
      "updateWires",
      "updateGroups",
      "ungroup",
      "deleteGroups",
      "duplicate",
      "duplicateMarks",
      "convertNodes",
      "clearOutputs",
      "explodeBatch",
      "focusNodes",
      "focusSuper",
    ]) {
      delete p[k];
    }

    return { editParams: p, arrange, focus, aliasToId, extraWarnings, postOps };
  }

  function arrangeCardsOnWf(wf, arrange, prep, receipt) {
    const a = arrange && typeof arrange === "object" ? arrange : {};
    const nodes = (wf && Array.isArray(wf.nodes) && wf.nodes) || [];
    const createdAliasMap = new Map();
    for (const c of (receipt && receipt.created) || []) {
      if (c && c.alias && c.id) createdAliasMap.set(c.alias, c.id);
    }

    let targetNodes = [];
    if (Array.isArray(a.nodes) && a.nodes.length) {
      const seen = new Set();
      for (const tok of a.nodes) {
        const s = String(tok || "").trim();
        const mappedId =
          createdAliasMap.get(s) || (prep && prep.aliasToId && prep.aliasToId.get(s)) || s;
        const n = resolveNodeRefInList(nodes, mappedId);
        if (n && !seen.has(n.id)) {
          seen.add(n.id);
          targetNodes.push(n);
        }
      }
    } else {
      const touched = new Set();
      for (const c of (receipt && receipt.created) || []) if (c && c.id) touched.add(c.id);
      for (const u of (receipt && receipt.updated) || []) if (u && u.id) touched.add(u.id);
      if (prep && prep.aliasToId) for (const id of prep.aliasToId.values()) touched.add(id);
      targetNodes = nodes.filter((n) => n && touched.has(n.id));
      if (!targetNodes.length) {
        targetNodes = nodes.filter((n) => n && !(typeof isSuperIoNode === "function" ? isSuperIoNode(n) : !!n.superIo));
      }
    }
    if (!targetNodes.length) return null;

    const gapX = Math.max(8, snap8(a.gapX != null ? a.gapX : 32));
    const gapY = Math.max(8, snap8(a.gapY != null ? a.gapY : 32));
    const cardW = a.cardW != null ? Math.max(120, snap8(a.cardW)) : 0;
    const cardH = a.cardH != null ? Math.max(80, snap8(a.cardH)) : 0;
    for (const n of targetNodes) {
      if (cardW) n.w = cardW;
      if (cardH) n.h = cardH;
    }

    const targetIds = new Set(targetNodes.map((n) => n.id));
    const scopeParent = String((targetNodes[0] && targetNodes[0].parentSuperId) || "");
    const others = nodes.filter(
      (n) =>
        n &&
        !targetIds.has(n.id) &&
        !(typeof isSuperIoNode === "function" ? isSuperIoNode(n) : !!n.superIo) &&
        String(n.parentSuperId || "") === scopeParent,
    );

    let startX = a.startX != null ? snap8(a.startX) : 48;
    let startY = a.startY != null ? snap8(a.startY) : 48;
    if (a.startX == null && a.startY == null && others.length) {
      let minX = Infinity;
      let maxY = -Infinity;
      for (const o of others) {
        minX = Math.min(minX, Number(o.x) || 0);
        maxY = Math.max(maxY, (Number(o.y) || 0) + (Number(o.h) || 160));
      }
      startX = snap8(isFinite(minX) ? minX : 48);
      startY = snap8(isFinite(maxY) ? maxY + gapY : 48);
    }

    const mode = a.mode === "row" || a.mode === "column" ? a.mode : "grid";
    if (mode === "row") {
      let cx = startX;
      for (const n of targetNodes) {
        n.x = snap8(cx);
        n.y = startY;
        cx = n.x + (Number(n.w) || 240) + gapX;
      }
    } else if (mode === "column") {
      let cy = startY;
      for (const n of targetNodes) {
        n.x = startX;
        n.y = snap8(cy);
        cy = n.y + (Number(n.h) || 140) + gapY;
      }
    } else {
      const cols = Math.max(1, Math.round(Number(a.cols) || Math.min(4, Math.ceil(Math.sqrt(targetNodes.length)))));
      const rows = Math.ceil(targetNodes.length / cols);
      const colW = new Array(cols).fill(0);
      const rowH = new Array(rows).fill(0);
      for (let idx = 0; idx < targetNodes.length; idx++) {
        const r = Math.floor(idx / cols);
        const c = idx % cols;
        const n = targetNodes[idx];
        colW[c] = Math.max(colW[c], Number(n.w) || 240);
        rowH[r] = Math.max(rowH[r], Number(n.h) || 140);
      }
      const colX = new Array(cols).fill(startX);
      for (let c = 1; c < cols; c++) colX[c] = snap8(colX[c - 1] + colW[c - 1] + gapX);
      const rowY = new Array(rows).fill(startY);
      for (let r = 1; r < rows; r++) rowY[r] = snap8(rowY[r - 1] + rowH[r - 1] + gapY);
      for (let idx = 0; idx < targetNodes.length; idx++) {
        const r = Math.floor(idx / cols);
        const c = idx % cols;
        targetNodes[idx].x = colX[c];
        targetNodes[idx].y = rowY[r];
      }
    }

    let maxX = -Infinity;
    let maxY = -Infinity;
    const byId = new Map(targetNodes.map((n) => [n.id, n]));
    for (const n of targetNodes) {
      maxX = Math.max(maxX, n.x + (Number(n.w) || 240));
      maxY = Math.max(maxY, n.y + (Number(n.h) || 140));
    }
    for (const arr of [(receipt && receipt.created) || [], (receipt && receipt.updated) || []]) {
      for (const item of arr) {
        const n = item && item.id ? byId.get(item.id) : null;
        if (!n) continue;
        item.x = n.x;
        item.y = n.y;
        item.w = n.w;
        item.h = n.h;
      }
    }
    return { mode, count: targetNodes.length, bounds: { x: startX, y: startY, maxX, maxY } };
  }

  function resolveNodeRefWithAliases(wf, token, createdAliasMap, aliasToId) {
    const s = String(token || "").trim();
    if (!s) return null;
    const nodes = (wf && Array.isArray(wf.nodes) && wf.nodes) || [];
    const mapped = (createdAliasMap && createdAliasMap.get(s)) || (aliasToId && aliasToId.get(s)) || s;
    return resolveNodeRefInList(nodes, mapped);
  }

  function resolveGroupRefInWf(wf, token) {
    const s = String(token || "").trim();
    if (!s) return null;
    const groups = (wf && Array.isArray(wf.groups) && wf.groups) || [];
    const byId = groups.find((g) => g && g.id === s);
    if (byId) return byId;
    const byTitle = groups.filter((g) => g && String(g.title || "") === s);
    return byTitle.length === 1 ? byTitle[0] : null;
  }

  function resolveMarkRefInWf(wf, token) {
    const s = String(token || "").trim();
    if (!s) return null;
    const marks = (wf && Array.isArray(wf.marks) && wf.marks) || [];
    const byId = marks.find((m) => m && m.id === s);
    if (byId) return byId;
    const byText = marks.filter((m) => m && String(m.text || "") === s);
    return byText.length === 1 ? byText[0] : null;
  }

  function nextGenId(prefix) {
    if (typeof uid === "function") return uid(prefix);
    return String(prefix || "id") + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function cloneSubtreeFallback(wf, roots, dx, dy) {
    const nodes = Array.isArray(wf.nodes) ? wf.nodes : [];
    const set = new Set();
    const q = [];
    for (const r of roots) {
      if (r && !set.has(r.id)) {
        set.add(r.id);
        q.push(r.id);
      }
    }
    while (q.length) {
      const pid = q.shift();
      for (const n of nodes) {
        if (n && n.parentSuperId === pid && !set.has(n.id)) {
          set.add(n.id);
          q.push(n.id);
        }
      }
    }
    const idMap = new Map();
    const cps = [];
    for (const id of set) {
      const orig = nodes.find((n) => n && n.id === id);
      if (!orig) continue;
      const cp = JSON.parse(JSON.stringify(orig));
      cp.id = nextGenId("n");
      idMap.set(orig.id, cp.id);
      cps.push(cp);
    }
    for (const cp of cps) {
      if (cp.parentSuperId && idMap.has(cp.parentSuperId)) {
        cp.parentSuperId = idMap.get(cp.parentSuperId);
      } else {
        cp.x = snap8((Number(cp.x) || 0) + dx);
        cp.y = snap8((Number(cp.y) || 0) + dy);
      }
      if (typeof clearNodeRunState === "function") {
        clearNodeRunState(cp);
      } else {
        cp.output = null;
        cp.batchOutputs = null;
        cp.error = null;
        cp.ranAt = 0;
        cp.running = false;
      }
    }
    const wireCps = [];
    for (const w of Array.isArray(wf.wires) ? wf.wires : []) {
      if (!w || !idMap.has(w.from) || !idMap.has(w.to)) continue;
      const nw = JSON.parse(JSON.stringify(w));
      nw.id = nextGenId("w");
      nw.from = idMap.get(w.from);
      nw.to = idMap.get(w.to);
      wireCps.push(nw);
    }
    return { cps, idMap, wireCps };
  }

  function resetNodeOutputsLocal(n, wf) {
    if (!n) return;
    if (typeof clearNodeRunState === "function") {
      clearNodeRunState(n);
    } else {
      n.output = null;
      n.batchOutputs = null;
      n.error = null;
      n.ranAt = 0;
      n.attemptOutputs = null;
      n.attemptsDone = 0;
      n.running = false;
      n.savedPaths = [];
      n.savedPath = "";
      n.savedBody = "";
      n.savedAt = 0;
    }
    if (typeof clearDownstream === "function") {
      clearDownstream(n.id);
    }
  }

  async function postCanvasEdit(wf, prep, receipt) {
    if (!receipt || typeof receipt !== "object") return receipt;
    const warnings = Array.isArray(receipt.warnings) ? receipt.warnings.slice() : [];
    if (prep && Array.isArray(prep.extraWarnings) && prep.extraWarnings.length) {
      warnings.push(...prep.extraWarnings);
    }
    const targetWf = wf || wfNow();
    const createdAliasMap = new Map();
    for (const c of (receipt && receipt.created) || []) {
      if (c && c.alias && c.id) createdAliasMap.set(c.alias, c.id);
    }
    const aliasToId = (prep && prep.aliasToId) || new Map();
    const resolveNode = (tok) => resolveNodeRefWithAliases(targetWf, tok, createdAliasMap, aliasToId);

    const baseHadWrites =
      receipt.message !== "没有改动" ||
      (Array.isArray(receipt.created) && receipt.created.length > 0) ||
      (Array.isArray(receipt.updated) && receipt.updated.length > 0) ||
      (Array.isArray(receipt.connected) && receipt.connected.length > 0) ||
      (Array.isArray(receipt.removed) && receipt.removed.length > 0);
    let mutated = false;
    let historyPushed = false;
    const ensureHistoryOnce = () => {
      if (!mutated && !baseHadWrites && !historyPushed && typeof pushHistory === "function") {
        try {
          pushHistory();
        } catch (_) {}
        historyPushed = true;
      }
      mutated = true;
    };

    const postOps = (prep && prep.postOps) || {};

    /* 0) Krea2 / MOSS Image LoRA 目录规范化校验 + 触发词补全 */
    if (targetWf && Array.isArray(postOps.loraChecks) && postOps.loraChecks.length) {
      let krea2Cat = null;
      let mossCat = null;
      for (const lc of postOps.loraChecks) {
        const n = resolveNode(lc.token);
        if (!n || !Array.isArray(n.loras) || !n.loras.length) continue;
        let items = null;
        if (n.kind === "krea2_gen" && window.api && typeof window.api.krea2ListLoras === "function") {
          if (krea2Cat === null) {
            try {
              const r = await window.api.krea2ListLoras();
              krea2Cat = Array.isArray(r) ? r : (r && (r.loras || r.items)) || [];
            } catch (_) {
              krea2Cat = [];
            }
          }
          items = krea2Cat;
        } else if (n.kind === "mossimage_gen" && window.api && typeof window.api.mossimageListLoras === "function") {
          if (mossCat === null) {
            try {
              const r = await window.api.mossimageListLoras();
              mossCat = Array.isArray(r) ? r : (r && (r.loras || r.items)) || [];
            } catch (_) {
              mossCat = [];
            }
          }
          items = mossCat;
        }
        if (!items || !items.length) continue;
        for (const l of n.loras) {
          if (!l || !l.name) continue;
          const q = String(l.name).trim().toLowerCase();
          const hit = items.find(
            (x) =>
              x &&
              (String(x.filename || "").toLowerCase() === q ||
                String(x.name || "").toLowerCase() === q ||
                String(x.id || "").toLowerCase() === q),
          );
          if (hit) {
            if (hit.filename && l.name !== hit.filename) {
              l.name = String(hit.filename);
              mutated = true;
            }
            if (!l.triggerWords && hit.triggerWords) {
              l.triggerWords = String(hit.triggerWords).trim();
              mutated = true;
            }
            if (hit.installed === false) {
              warnings.push("LoRA 未安装或未找到：" + l.name + '（可用 sections:["backends"] 查询已安装 LoRA）');
            }
          } else {
            warnings.push("LoRA 未安装或未找到：" + l.name + '（可用 sections:["backends"] 查询已安装 LoRA）');
          }
        }
      }
    }

    /* 0.5) ComfyUI 工作流节点若刚设置 workflowId 且尚未拉取 wfParams，则自动拉取 */
    if (targetWf && Array.isArray(targetWf.nodes)) {
      const comfyPluginByKind = {
        video_gen: "minimax-h3",
        flux3klein_gen: "flux3-klein-local",
        qwenimage_gen: "qwen-image-local",
        krea2_gen: "krea2-local",
        mossimage_gen: "moss-image-local",
        infinitetalk_gen: "infinitetalk-local",
      };
      for (const n of targetWf.nodes) {
        if (!n || !String(n.workflowId || "").trim()) continue;
        if (Array.isArray(n.wfParams) && n.wfParams.length) continue;
        if (n.kind === "video_gen" && typeof loadVideoGenWfMeta === "function") {
          try { await loadVideoGenWfMeta(n, n.workflowId, { onlyMissing: true }); } catch (_) {}
        } else if (typeof loadComfyNodeWfMeta === "function" && typeof isComfyWorkflowNode === "function" && isComfyWorkflowNode(n)) {
          try { await loadComfyNodeWfMeta(n, n.workflowId); } catch (_) {}
        } else if (comfyPluginByKind[n.kind] && window.api && typeof window.api.comfyWfGet === "function") {
          try {
            const r = await window.api.comfyWfGet(comfyPluginByKind[n.kind], String(n.workflowId).trim());
            if (r && r.ok) {
              const rec = r.record || {};
              const scan = r.scan || {};
              n.wfMeta = {
                id: String(rec.id || n.workflowId),
                title: String(rec.title || n.workflowId),
                format: String(rec.format || "api"),
                group: String(rec.group || ""),
                executable: rec.executable !== false,
                candidates: Array.isArray(scan.candidates) ? scan.candidates : [],
                outputs: Array.isArray(scan.outputs) ? scan.outputs : [],
              };
              n.wfParams = (Array.isArray(r.suggestedParams) ? r.suggestedParams : []).map((p) =>
                Object.assign({ exposure: "port" }, p),
              );
              if (Array.isArray(scan.outputs) && scan.outputs.length) {
                n.wfOutputs = scan.outputs.map((o, idx) => ({
                  key: "out_" + idx,
                  nodeId: String(o.nodeId || ""),
                  kind: o.kind || (n.kind === "video_gen" || n.kind === "infinitetalk_gen" ? "video" : "image"),
                  label: String(o.title || o.label || "输出 " + (idx + 1)),
                  enabled: true,
                }));
              }
              mutated = true;
            }
          } catch (_) {}
        }
      }
    }

    /* 1) 媒体/文件存在性校验 + input_file 元数据/入库复制 + asset 绑定 + input_any autoConvert */
    if (targetWf && Array.isArray(postOps.mediaChecks) && postOps.mediaChecks.length) {
      let assetScanned = false;
      for (const chk of postOps.mediaChecks) {
        if (!chk) continue;
        const n = resolveNode(chk.token);
        if (chk.kind === "asset") {
          if (!n || n.kind !== "asset") continue;
          let sum = typeof assetSummaryById === "function" && chk.assetId ? assetSummaryById(chk.assetId) : null;
          if (!sum && !assetScanned && window.api && typeof window.api.assetsScan === "function") {
            assetScanned = true;
            try {
              const scanRes = await window.api.assetsScan();
              const list = (scanRes && Array.isArray(scanRes.assets) && scanRes.assets) || [];
              if (chk.assetId) sum = list.find((a) => a && String(a.id) === chk.assetId) || null;
              if (!sum && chk.assetName) sum = list.find((a) => a && String(a.displayName || a.folder) === chk.assetName) || null;
            } catch (_) {}
          }
          if (sum && typeof assetBindNode === "function") {
            assetBindNode(n, sum);
            mutated = true;
          } else if (chk.assetId && !n.assetId) {
            warnings.push("未找到素材库条目：" + chk.assetId);
          }
          continue;
        }
        const p = String(chk.path || "").trim();
        if (!p) continue;
        let st = null;
        if (window.api && typeof window.api.fileStat === "function") {
          try {
            st = await window.api.fileStat(p);
          } catch (_) {
            st = null;
          }
          if (!st || st.exists === false) {
            warnings.push("文件不存在或无法读取：" + p);
          }
        }
        if (n && n.kind === "input_any" && chk.autoConvert && (!st || st.exists !== false)) {
          if (typeof uploadIntoAnyNode === "function") {
            await uploadIntoAnyNode(n, p);
            mutated = true;
          }
          continue;
        }
        if (n && n.kind === "input_file" && Array.isArray(n.files)) {
          for (const f of n.files) {
            if (!f || String(f.path || "").trim() !== p) continue;
            if (st && typeof st.size === "number") f.size = st.size;
            if (st && typeof st.mtime === "number") f.mtime = st.mtime;
            if (
              typeof dbSuperDir === "function" &&
              window.api &&
              typeof window.api.fileCopyAssetTo === "function" &&
              typeof window.api.pathJoin === "function"
            ) {
              const dir = dbSuperDir(n);
              if (dir && !String(f.path).startsWith(dir)) {
                try {
                  const dest = typeof dbUniqueDest === "function"
                    ? await dbUniqueDest(dir, f.name || basenameOf(p))
                    : window.api.pathJoin(dir, f.name || basenameOf(p));
                  await window.api.fileCopyAssetTo(p, dest);
                  f.path = dest;
                  if (typeof window.api.pathRelative === "function") f.rel = window.api.pathRelative(dir, dest) || f.rel;
                } catch (_) {}
              }
            }
          }
        }
      }
    }

    /* 2) convertNodes (input_any -> input_text / input_image / input_audio / input_video) */
    if (targetWf && Array.isArray(postOps.convertNodes) && postOps.convertNodes.length) {
      const converted = [];
      for (const spec of postOps.convertNodes) {
        if (!spec || typeof spec !== "object") continue;
        const n = resolveNode(spec.id || spec.target || spec.node);
        const toKind = normEditKind(spec.to || spec.kind);
        if (!n) {
          warnings.push("convertNodes 未找到目标节点：" + String(spec.id || spec.target || ""));
          continue;
        }
        if (n.kind !== "input_any") {
          warnings.push("仅支持转换 input_any 泛用文件节点：" + (n.title || n.id));
          continue;
        }
        if (!["input_text", "input_image", "input_audio", "input_video"].includes(toKind)) {
          warnings.push("不支持转换到类型：" + toKind);
          continue;
        }
        ensureHistoryOnce();
        let nextNode = null;
        if (typeof convertAnyNodeTo === "function") {
          nextNode = convertAnyNodeTo(n, toKind);
        }
        if (!nextNode) {
          const idx = (targetWf.nodes || []).indexOf(n);
          const fresh = typeof makeNode === "function"
            ? makeNode(toKind, n.x, n.y)
            : { id: n.id, kind: toKind, x: n.x, y: n.y, w: n.w, h: n.h, title: n.title };
          fresh.id = n.id;
          fresh.title = n.title;
          fresh.parentSuperId = n.parentSuperId || "";
          if (idx >= 0) targetWf.nodes[idx] = fresh;
          nextNode = fresh;
        }
        const mediaP = spec.audioPath || spec.videoPath || spec.mediaPath || spec.filePath || spec.imagePath;
        if (nextNode && (toKind === "input_audio" || toKind === "input_video") && mediaP) {
          if (typeof setNodeMedia === "function") setNodeMedia(nextNode, String(mediaP).trim());
          else {
            nextNode.mediaAsset = String(mediaP).trim();
            nextNode.sourceName = basenameOf(nextNode.mediaAsset).replace(/\.[^.]+$/, "") || basenameOf(nextNode.mediaAsset);
          }
        } else if (nextNode && toKind === "input_text" && spec.text != null) {
          nextNode.text = String(spec.text);
        } else if (nextNode && toKind === "input_image" && spec.imagePath) {
          nextNode.imageAsset = String(spec.imagePath).trim();
          nextNode.sourceName = basenameOf(nextNode.imageAsset);
        }
        converted.push({ id: nextNode.id, title: nextNode.title || "", kind: nextNode.kind });
      }
      if (converted.length) receipt.converted = converted;
    }

    /* 3) duplicate / duplicateMarks */
    if (targetWf && Array.isArray(postOps.duplicate) && postOps.duplicate.length) {
      const duplicated = [];
      for (const spec of postOps.duplicate) {
        const tok = typeof spec === "string" ? spec : spec && (spec.id || spec.node || spec.title);
        const src = resolveNode(tok);
        if (!src) {
          warnings.push("duplicate 未找到目标节点：" + String(tok || ""));
          continue;
        }
        ensureHistoryOnce();
        const dx = spec && typeof spec.dx === "number" ? spec.dx : 32;
        const dy = spec && typeof spec.dy === "number" ? spec.dy : 32;
        const cloned = cloneSubtreeFallback(targetWf, [src], dx, dy);
        if (cloned.cps.length) {
          const rootCp = cloned.cps[0];
          if (spec && typeof spec === "object") {
            if (spec.title) rootCp.title = String(spec.title);
            if (spec.parentSuperId !== undefined) rootCp.parentSuperId = String(spec.parentSuperId || "");
          }
          targetWf.nodes.push(...cloned.cps);
          if (cloned.wireCps.length) targetWf.wires.push(...cloned.wireCps);
          for (const cp of cloned.cps) {
            duplicated.push({ id: cp.id, title: cp.title || "", kind: cp.kind, x: cp.x, y: cp.y });
          }
        }
      }
      if (duplicated.length) receipt.duplicated = duplicated;
    }

    if (targetWf && Array.isArray(postOps.duplicateMarks) && postOps.duplicateMarks.length) {
      if (!Array.isArray(targetWf.marks)) targetWf.marks = [];
      const duplicatedMarks = [];
      for (const spec of postOps.duplicateMarks) {
        const tok = typeof spec === "string" ? spec : spec && spec.id;
        const m = resolveMarkRefInWf(targetWf, tok);
        if (!m) {
          warnings.push("duplicateMarks 未找到绘制：" + String(tok || ""));
          continue;
        }
        ensureHistoryOnce();
        const dx = spec && typeof spec.dx === "number" ? spec.dx : 32;
        const dy = spec && typeof spec.dy === "number" ? spec.dy : 32;
        const cp = JSON.parse(JSON.stringify(m));
        cp.id = nextGenId("mk");
        cp.x = snap8((Number(cp.x) || 0) + dx);
        cp.y = snap8((Number(cp.y) || 0) + dy);
        targetWf.marks.push(cp);
        duplicatedMarks.push({ id: cp.id, kind: cp.kind, text: cp.text || "" });
      }
      if (duplicatedMarks.length) receipt.duplicatedMarks = duplicatedMarks;
    }

    /* 4) updateGroups / ungroup / deleteGroups */
    if (targetWf && Array.isArray(postOps.updateGroups) && postOps.updateGroups.length) {
      const updatedGroups = [];
      for (const spec of postOps.updateGroups) {
        if (!spec || typeof spec !== "object") continue;
        const g = resolveGroupRefInWf(targetWf, spec.id || spec.group || spec.title);
        if (!g) {
          warnings.push("updateGroups 未找到组：" + String(spec.id || spec.group || spec.title || ""));
          continue;
        }
        ensureHistoryOnce();
        if (!Array.isArray(g.nodeIds)) g.nodeIds = [];
        if (!Array.isArray(g.markIds)) g.markIds = [];
        if (spec.title != null || spec.setTitle != null) {
          g.title = String(spec.setTitle != null ? spec.setTitle : spec.title);
        }
        if (Array.isArray(spec.setNodes)) {
          g.nodeIds = [];
          for (const tok of spec.setNodes) {
            const n = resolveNode(tok);
            if (n && !g.nodeIds.includes(n.id)) g.nodeIds.push(n.id);
          }
        }
        if (Array.isArray(spec.addNodes)) {
          for (const tok of spec.addNodes) {
            const n = resolveNode(tok);
            if (n && !g.nodeIds.includes(n.id)) g.nodeIds.push(n.id);
          }
        }
        if (Array.isArray(spec.removeNodes)) {
          const drop = new Set();
          for (const tok of spec.removeNodes) {
            const n = resolveNode(tok);
            drop.add(n ? n.id : String(tok));
          }
          g.nodeIds = g.nodeIds.filter((id) => !drop.has(id));
        }
        if (Array.isArray(spec.addMarks)) {
          for (const tok of spec.addMarks) {
            const m = resolveMarkRefInWf(targetWf, tok);
            if (m && !g.markIds.includes(m.id)) g.markIds.push(m.id);
          }
        }
        if (Array.isArray(spec.removeMarks)) {
          const drop = new Set(spec.removeMarks.map(String));
          g.markIds = g.markIds.filter((id) => !drop.has(id));
        }
        updatedGroups.push({ id: g.id, title: g.title || "", nodes: g.nodeIds.length, marks: g.markIds.length });
      }
      if (updatedGroups.length) receipt.updatedGroups = updatedGroups;
    }

    if (targetWf && Array.isArray(postOps.ungroup) && postOps.ungroup.length) {
      const ungrouped = [];
      for (const tok of postOps.ungroup) {
        const g = resolveGroupRefInWf(targetWf, tok);
        if (!g) {
          warnings.push("ungroup 未找到组：" + String(tok));
          continue;
        }
        ensureHistoryOnce();
        targetWf.groups = (targetWf.groups || []).filter((x) => x && x.id !== g.id);
        targetWf.wires = (targetWf.wires || []).filter((w) => !(w && String(w.grp || "") === g.id));
        ungrouped.push({ id: g.id, title: g.title || "" });
      }
      if (ungrouped.length) receipt.ungrouped = ungrouped;
    }

    if (targetWf && Array.isArray(postOps.deleteGroups) && postOps.deleteGroups.length) {
      const deletedGroups = [];
      for (const tok of postOps.deleteGroups) {
        const g = resolveGroupRefInWf(targetWf, tok);
        if (!g) {
          warnings.push("deleteGroups 未找到组：" + String(tok));
          continue;
        }
        ensureHistoryOnce();
        const delNodeIds = new Set(Array.isArray(g.nodeIds) ? g.nodeIds : []);
        let grew = true;
        while (grew) {
          grew = false;
          for (const n of targetWf.nodes || []) {
            if (n && !delNodeIds.has(n.id) && n.parentSuperId && delNodeIds.has(n.parentSuperId)) {
              delNodeIds.add(n.id);
              grew = true;
            }
          }
        }
        const delMarkIds = new Set(Array.isArray(g.markIds) ? g.markIds : []);
        for (const m of targetWf.marks || []) {
          if (m && m.parentSuperId && delNodeIds.has(m.parentSuperId)) delMarkIds.add(m.id);
        }
        targetWf.groups = (targetWf.groups || []).filter((x) => x && x.id !== g.id);
        targetWf.nodes = (targetWf.nodes || []).filter((n) => n && !delNodeIds.has(n.id));
        targetWf.marks = (targetWf.marks || []).filter((m) => m && !delMarkIds.has(m.id));
        targetWf.wires = (targetWf.wires || []).filter(
          (w) => w && !delNodeIds.has(w.from) && !delNodeIds.has(w.to) && String(w.grp || "") !== g.id && !delNodeIds.has(w.sup),
        );
        deletedGroups.push({ id: g.id, title: g.title || "", removedNodes: delNodeIds.size, removedMarks: delMarkIds.size });
      }
      if (deletedGroups.length) receipt.deletedGroups = deletedGroups;
    }

    /* 5) groupConnects (fromGroup / fromSuperGroup -> smart node GROUP_IN_INDEX=9002) */
    if (targetWf && Array.isArray(postOps.groupConnects) && postOps.groupConnects.length) {
      if (!Array.isArray(targetWf.wires)) targetWf.wires = [];
      const grpIn = typeof GROUP_IN_INDEX === "number" ? GROUP_IN_INDEX : 9002;
      const grpOut = typeof GROUP_OUT_INDEX === "number" ? GROUP_OUT_INDEX : 9003;
      const isSmart = (n) =>
        typeof isSmartGroupPortNode === "function"
          ? isSmartGroupPortNode(n)
          : !!(n && (n.kind === "agent_task" || (n.kind === "proc_text" && n.agent)));
      if (!Array.isArray(receipt.connected)) receipt.connected = [];
      for (const gc of postOps.groupConnects) {
        const to = resolveNode(gc.to);
        if (!to) {
          warnings.push("组线目标节点不存在：" + String(gc.to || ""));
          continue;
        }
        if (!isSmart(to)) {
          warnings.push("组线只能接到 agent_task 节点：" + (to.title || to.id));
          continue;
        }
        if (gc.fromGroup != null) {
          const g = resolveGroupRefInWf(targetWf, gc.fromGroup);
          if (!g) {
            warnings.push("组不存在：" + String(gc.fromGroup));
            continue;
          }
          const exists = targetWf.wires.some((w) => w && String(w.grp || "") === g.id && w.to === to.id);
          if (!exists) {
            ensureHistoryOnce();
            targetWf.wires.push({
              id: nextGenId("w"),
              from: "grp:" + g.id,
              fromIndex: 0,
              to: to.id,
              toIndex: grpIn,
              grp: g.id,
            });
            if (typeof clearDownstream === "function") clearDownstream(to.id);
          }
          receipt.connected.push({ from: "grp:" + g.id, to: to.id, fromTitle: g.title || g.id, toTitle: to.title || to.id, groupWire: true });
        } else if (gc.fromSuperGroup != null) {
          const sup = resolveNode(gc.fromSuperGroup);
          if (!sup || sup.kind !== "super") {
            warnings.push("节点层不存在：" + String(gc.fromSuperGroup));
            continue;
          }
          const exists = targetWf.wires.some((w) => w && String(w.sup || "") === sup.id && w.to === to.id);
          if (!exists) {
            ensureHistoryOnce();
            targetWf.wires.push({
              id: nextGenId("w"),
              from: sup.id,
              fromIndex: grpOut,
              to: to.id,
              toIndex: grpIn,
              sup: sup.id,
            });
            if (typeof clearDownstream === "function") clearDownstream(to.id);
          }
          receipt.connected.push({ from: sup.id, to: to.id, fromTitle: sup.title || sup.id, toTitle: to.title || to.id, superGroupWire: true });
        }
      }
    }

    /* 6) extraDisconnects (by wire id / fromGroup / fromSuperGroup / indices / force pinned) */
    if (targetWf && Array.isArray(postOps.extraDisconnects) && postOps.extraDisconnects.length) {
      let discCount = 0;
      const wires = Array.isArray(targetWf.wires) ? targetWf.wires : [];
      const toRemove = new Set();
      for (const d of postOps.extraDisconnects) {
        let matchedWires = [];
        if (d.id) {
          matchedWires = wires.filter((w) => w && w.id === d.id);
        } else if (d.fromGroup != null) {
          const g = resolveGroupRefInWf(targetWf, d.fromGroup);
          const to = d.to != null ? resolveNode(d.to) : null;
          if (g) {
            matchedWires = wires.filter((w) => w && String(w.grp || "") === g.id && (!to || w.to === to.id));
          }
        } else if (d.fromSuperGroup != null) {
          const sup = resolveNode(d.fromSuperGroup);
          const to = d.to != null ? resolveNode(d.to) : null;
          if (sup) {
            matchedWires = wires.filter((w) => w && String(w.sup || "") === sup.id && (!to || w.to === to.id));
          }
        } else if (d.from != null && d.to != null) {
          const a = resolveNode(d.from);
          const b = resolveNode(d.to);
          if (a && b) {
            matchedWires = wires.filter(
              (w) =>
                w &&
                w.from === a.id &&
                w.to === b.id &&
                (d.fromIndex == null || Number(w.fromIndex || 0) === Number(d.fromIndex)) &&
                (d.toIndex == null || Number(w.toIndex || 0) === Number(d.toIndex)),
            );
          }
        }
        if (!matchedWires.length) {
          warnings.push("没有可断开的匹配连线");
          continue;
        }
        for (const w of matchedWires) {
          if (w.pinned && d.force !== true) {
            warnings.push("该连线已固定，无法删除（传 force:true 强制断开）：" + (w.id || ""));
            continue;
          }
          toRemove.add(w);
        }
      }
      if (toRemove.size) {
        ensureHistoryOnce();
        const touchedTargets = new Set();
        targetWf.wires = wires.filter((w) => {
          if (!toRemove.has(w)) return true;
          discCount++;
          if (w && w.to && !w.rel && !w.grp && !w.sup) touchedTargets.add(w.to);
          return false;
        });
        if (typeof clearDownstream === "function") {
          for (const tid of touchedTargets) clearDownstream(tid);
        }
        receipt.disconnected = (Number(receipt.disconnected) || 0) + discCount;
      }
    }

    /* 7) updateWires (relLabel / relArrow / pinned) */
    if (targetWf && Array.isArray(postOps.updateWires) && postOps.updateWires.length) {
      const wires = Array.isArray(targetWf.wires) ? targetWf.wires : [];
      const updatedWires = [];
      for (const uw of postOps.updateWires) {
        if (!uw || typeof uw !== "object") continue;
        let w = uw.id ? wires.find((x) => x && x.id === uw.id) : null;
        if (!w && uw.from && uw.to) {
          const a = resolveNode(uw.from);
          const b = resolveNode(uw.to);
          if (a && b) {
            w = wires.find(
              (x) =>
                x &&
                ((x.from === a.id && x.to === b.id) || (x.rel && x.from === b.id && x.to === a.id)) &&
                (uw.fromIndex == null || Number(x.fromIndex || 0) === Number(uw.fromIndex)) &&
                (uw.toIndex == null || Number(x.toIndex || 0) === Number(uw.toIndex)),
            );
          }
        }
        if (!w) {
          warnings.push("updateWires 未找到连线：" + String(uw.id || (uw.from + "->" + uw.to)));
          continue;
        }
        ensureHistoryOnce();
        if (typeof uw.pinned === "boolean") {
          if (uw.pinned) w.pinned = true;
          else delete w.pinned;
        }
        if (uw.relLabel !== undefined) w.relLabel = String(uw.relLabel || "");
        if (uw.relArrow != null && ["both", "to", "from", "none"].includes(String(uw.relArrow))) {
          w.relArrow = String(uw.relArrow);
        }
        updatedWires.push({
          id: w.id || "",
          from: w.from,
          to: w.to,
          pinned: !!w.pinned,
          relLabel: w.relLabel || undefined,
        });
      }
      if (updatedWires.length) receipt.updatedWires = updatedWires;
    }

    /* 8) clearOutputs */
    if (targetWf && postOps.clearOutputs) {
      const all = Array.isArray(targetWf.nodes) ? targetWf.nodes : [];
      let targets = [];
      if (postOps.clearOutputs === true || postOps.clearOutputs === "*" || (Array.isArray(postOps.clearOutputs) && postOps.clearOutputs.includes("*"))) {
        targets = all.filter((n) => n && !(typeof isSuperIoNode === "function" ? isSuperIoNode(n) : !!n.superIo));
      } else if (Array.isArray(postOps.clearOutputs)) {
        for (const tok of postOps.clearOutputs) {
          const n = resolveNode(tok);
          if (n && !targets.includes(n)) targets.push(n);
        }
      }
      if (targets.length) {
        ensureHistoryOnce();
        for (const n of targets) resetNodeOutputsLocal(n, targetWf);
        receipt.clearedOutputs = targets.map((n) => n.id);
      }
    }

    /* 9) explodeBatch */
    if (targetWf && Array.isArray(postOps.explodeBatch) && postOps.explodeBatch.length) {
      const exploded = [];
      for (const tok of postOps.explodeBatch) {
        const n = resolveNode(tok);
        if (!n) {
          warnings.push("explodeBatch 未找到节点：" + String(tok));
          continue;
        }
        if (typeof explodeBatchNode === "function" && (typeof canExplodeBatch !== "function" || canExplodeBatch(n))) {
          await explodeBatchNode(n);
          exploded.push(n.id);
          mutated = true;
        } else {
          warnings.push("节点不满足拆批条件：" + (n.title || n.id));
        }
      }
      if (exploded.length) receipt.exploded = exploded;
    }

    /* 10) arrange / focusSuper / focusNodes / focus */
    if (prep && prep.arrange && targetWf) {
      const arrInfo = arrangeCardsOnWf(targetWf, prep.arrange, prep, receipt);
      if (arrInfo) {
        receipt.arranged = arrInfo;
        mutated = true;
      }
    }

    if (postOps.focusSuper !== undefined && targetWf) {
      const cur = wfNow();
      if ((!cur || cur.id !== targetWf.id) && typeof loadWorkflow === "function") {
        await loadWorkflow(targetWf.id);
      }
      const token = String(postOps.focusSuper || "").trim();
      if (!token) {
        if (typeof resetSuperFocus === "function") resetSuperFocus();
        receipt.focusedSuper = "";
      } else {
        const sup = resolveNode(token);
        if (sup && sup.kind === "super") {
          if (typeof setSuperFocus === "function") setSuperFocus(sup.id);
          receipt.focusedSuper = sup.id;
        } else {
          warnings.push("focusSuper 找不到节点层：" + token);
        }
      }
    }

    if (targetWf && Array.isArray(postOps.focusNodes) && postOps.focusNodes.length) {
      const cur = wfNow();
      if ((!cur || cur.id !== targetWf.id) && typeof loadWorkflow === "function") {
        await loadWorkflow(targetWf.id);
      }
      const picked = [];
      for (const tok of postOps.focusNodes) {
        const n = resolveNode(tok);
        if (n && !picked.includes(n)) picked.push(n);
      }
      if (picked.length && typeof S === "object" && S) {
        S.selSet = new Set(picked.map((n) => n.id));
        S.sel = picked[0].id;
        if (typeof fitNodes === "function") fitNodes(picked);
        else if (typeof fitCanvas === "function") fitCanvas();
        if (typeof renderCanvas === "function") renderCanvas();
        receipt.focusedNodes = picked.map((n) => n.id);
      }
    }

    if (mutated && targetWf) {
      if (!baseHadWrites && receipt.message === "没有改动") {
        delete receipt.message;
      }
      const visible = typeof currentVisibleWf === "function" ? currentVisibleWf() === targetWf : true;
      if (typeof canvasEditCommitNow === "function") {
        canvasEditCommitNow(targetWf, visible);
      } else {
        if (typeof persistWf === "function") persistWf(targetWf);
        else if (window.api && typeof window.api.wfSave === "function") await window.api.wfSave(targetWf.id, targetWf);
        if (visible && typeof renderCanvas === "function") renderCanvas();
      }
    }

    if (prep && prep.focus && targetWf) {
      const cur = wfNow();
      if ((!cur || cur.id !== targetWf.id) && typeof loadWorkflow === "function") {
        await loadWorkflow(targetWf.id);
      }
      if (typeof fitCanvas === "function") fitCanvas();
      receipt.focused = true;
    }

    receipt.warnings = warnings;
    if (targetWf) {
      const hash = fastContentHash(targetWf) || (await contentHashOf(targetWf).catch(() => ""));
      if (hash) receipt.contentHash = hash;
      receipt.workflow = { id: String(targetWf.id || ""), name: String(targetWf.name || "") };
    }
    return receipt;
  }


  Object.assign(P, { prepareCanvasEdit, postCanvasEdit });
})();
