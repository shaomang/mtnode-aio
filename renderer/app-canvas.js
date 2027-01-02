"use strict";
/* 节点 DOM 视觉盒统一入口（独立沙箱缺 applyNodeDomBox 时回退直接写坐标） */
function _applyNodeBox(el, x, y, w, h) {
  if (!el) return;
  if (typeof applyNodeDomBox === "function") {
    applyNodeDomBox(el, x, y, w, h);
    return;
  }
  const ins = typeof nodeGridInset === "function" ? nodeGridInset() : 0;
  if (x != null && Number.isFinite(Number(x))) el.style.left = Number(x) + ins + "px";
  if (y != null && Number.isFinite(Number(y))) el.style.top = Number(y) + ins + "px";
  if (w != null && Number.isFinite(Number(w))) {
    const vw = Math.max(32, Number(w) - ins * 2);
    el.style.width = vw + "px";
    el.style.setProperty("--nw", vw + "px");
  }
  if (h != null && Number.isFinite(Number(h))) {
    const vh = Math.max(20, Number(h) - ins * 2);
    el.style.height = vh + "px";
    el.style.setProperty("--nh", vh + "px");
  }
}
/* ============ 画布绘制标注（纯展示：仅文本；归类节点请用「组」） ============ */

const MARK_COLORS = [
  "#38d6ff",
  "#ff8f2e",
  "#5fd68a",
  "#f0c14d",
  "#e0a0ff",
  "#d8dee8",
  "#ff5f56",
];
/* 绘制标注只剩文本一种类型：框体/箭头已移除，需要圈住一组节点时用 wf.groups */
const MARK_DEFAULTS = {
  text: { w: 200, h: 44, text: "说明文字", color: "#38d6ff", fontSize: 16 },
};

/* 「未选中 = 浏览态」的 kind 集合（判定逻辑见文件后半的「节点浏览态」区块）。 */
const NODE_BROWSE_KINDS = new Set([ /* 回归：test/smoke-canvas-boot-tdz.js */
  "input_text",
  "input_image",
  "proc_text",
  "proc_image",
  "proc_video",
  "agent_task",
  "save",
  /* 函数节点：未选中只读显示代码正文，点选即出可编辑代码块（工具节点是 super 变体，不参与） */
  "function",
  /* 素材节点：未选中只列「素材名 + 每条内容标题 + 类型」（轻量摘要，见
     NODE_BROWSE_BODY.asset）。焦点态（选中）才逐条渲染正文 / 缩略图 / 播放器。 */
  "asset",
]);

/* 浏览态 body 渲染器的登记表（kind 键 → function(node, body)，登记点见文件后半 */
const NODE_BROWSE_BODY = {};

function marksOf() {
  if (!S.wf) return [];
  if (!Array.isArray(S.wf.marks)) S.wf.marks = [];
  return S.wf.marks;
}
function markById(id) {
  return marksOf().find((m) => m.id === id) || null;
}
function markBounds(m) {
  if (!m) return null;
  const x = Number(m.x);
  const y = Number(m.y);
  const w = Number(m.w || 40);
  const h = Number(m.h || 40);
  if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return null;
  return { x, y, w, h };
}
function addMark(kind, x, y) {
  const d = MARK_DEFAULTS[kind];
  if (!d) return null;
  pushHistory();
  let mx = snap(x),
    my = snap(y);
  let parentSuperId = "";
  const sf = currentSuperFocus();
  const sfHost = sf ? nodeById(sf) : null;
  if (sf && sfHost && sfHost.kind === "super") {
    parentSuperId = sf;
  } else {
    /* superFocus 失效（指向已不存在的节点层）时不挂幽灵父级，退回按坐标找宿主 */
    const host =
      findOpenSuperAtWorld(x, y) || findSuperAtWorld(x, y, new Set(), false);
    if (host) {
      const o = superInnerOrigin(host);
      const pan = superInnerPan(host);
      const anchor = superInnerAnchor(host);
      parentSuperId = host.id;
      mx = snap(Math.max(8, x - anchor.x - o.ox - pan.x));
      my = snap(Math.max(8, y - anchor.y - o.oy - pan.y));
    }
  }
  const m = {
    id: uid("mk"),
    kind,
    x: mx,
    y: my,
    color: d.color,
    parentSuperId,
  };
  if (kind === "text") {
    m.w = d.w;
    m.h = d.h;
    m.text = I18n.t(d.text);
    m.fontSize = d.fontSize;
  }
  marksOf().push(m);
  const mset = ensureSelMarkSet();
  mset.clear();
  mset.add(m.id);
  S.selMark = m.id;
  S.sel = null;
  S.selSet.clear();
  S.selGroup = null;
  S.selWire = null;
  blurMarkEditing();
  S._deferCanvasForMarkEdit = false;
  renderCanvas();
  scheduleSave(true);
  toast(I18n.t("已添加绘制：") + markKindLabel(kind), "ok");
  return m;
}
function markKindLabel(kind) {
  if (kind === "text") return I18n.t("文本");
  return kind;
}
function deleteMarks(ids, quiet) {
  const set = new Set(ids || []);
  if (!set.size) return;
  if (!quiet) pushHistory();
  blurMarkEditing();
  S._deferCanvasForMarkEdit = false;
  S.wf.marks = marksOf().filter((m) => !set.has(m.id));
  for (const g of S.wf.groups || []) {
    ensureGroupArrays(g);
    g.markIds = g.markIds.filter((id) => !set.has(id));
  }
  pruneEmptyGroups();
  if (S.selMark && set.has(S.selMark)) S.selMark = null;
  if (S.selMarkSet) {
    for (const id of [...S.selMarkSet]) {
      if (set.has(id)) S.selMarkSet.delete(id);
    }
  }
  if (!quiet) {
    renderCanvas();
    scheduleSave(true);
  }
}
function cycleMarkColor(m) {
  if (!m) return;
  const cur = String(m.color || "").toLowerCase();
  let i = MARK_COLORS.findIndex((c) => c.toLowerCase() === cur);
  i = (i + 1) % MARK_COLORS.length;
  m.color = MARK_COLORS[i];
}
function normalizeMarkColor(c, fallback) {
  const s = String(c || "").trim();
  if (/^#?[0-9a-fA-F]{6}$/.test(s))
    return s.charAt(0) === "#" ? s.toLowerCase() : "#" + s.toLowerCase();
  const hit = MARK_COLORS.find((x) => x.toLowerCase() === s.toLowerCase());
  return hit || fallback || "#38d6ff";
}
/* agent / 工具创建绘制标注（不弹 toast、不抢选中）：仅支持 text */
function makeMarkFromSpec(spec, warnings) {
  if (!spec || typeof spec !== "object") return null;
  let kind = String(spec.kind || "").trim();
  if (kind === "label" || kind === "note") kind = "text";
  if (kind !== "text") {
    if (warnings)
      warnings.push(
        I18n.t("绘制标注仅支持 text，归类节点请用「组」：") + kind,
      );
    return null;
  }
  const d = MARK_DEFAULTS[kind];
  const m = {
    id: uid("mk"),
    kind,
    x: snap(Number(spec.x) || 0),
    y: snap(Number(spec.y) || 0),
    color: normalizeMarkColor(spec.color, d.color),
  };
  m.w = Math.max(40, snapDim(Number(spec.w) || d.w, 40));
  m.h = Math.max(24, snapDim(Number(spec.h) || d.h, 24));
  m.text = String(spec.text != null ? spec.text : I18n.t(d.text));
  const fs = Number(spec.fontSize);
  m.fontSize = Number.isFinite(fs)
    ? Math.max(10, Math.min(48, Math.round(fs)))
    : d.fontSize;
  /* 与 makeNode / addMark 一致：全屏进入节点层时标注应落在内侧 */
  m.parentSuperId = "";
  const sf = currentSuperFocus();
  if (sf) {
    m.parentSuperId = sf;
  } else {
    const wx = Number(spec.x) || 0;
    const wy = Number(spec.y) || 0;
    const host =
      findOpenSuperAtWorld(wx, wy) || findSuperAtWorld(wx, wy, new Set(), false);
    if (host) {
      const o = superInnerOrigin(host);
      const pan = superInnerPan(host);
      const anchor = superInnerAnchor(host);
      m.parentSuperId = host.id;
      const lx = snap(Math.max(8, wx - anchor.x - o.ox - pan.x));
      const ly = snap(Math.max(8, wy - anchor.y - o.oy - pan.y));
      m.x = lx;
      m.y = ly;
    }
  }
  return m;
}
function applyMarkPatch(m, patch, warnings) {
  if (!m || !patch) return;
  if (patch.x != null && Number.isFinite(Number(patch.x))) m.x = snap(Number(patch.x));
  if (patch.y != null && Number.isFinite(Number(patch.y))) m.y = snap(Number(patch.y));
  if (patch.color != null) m.color = normalizeMarkColor(patch.color, m.color);
  if (m.kind === "text") {
    if (patch.text != null) m.text = String(patch.text);
    if (patch.w != null && Number.isFinite(Number(patch.w)))
      m.w = Math.max(40, snapDim(Number(patch.w), 40));
    if (patch.h != null && Number.isFinite(Number(patch.h)))
      m.h = Math.max(24, snapDim(Number(patch.h), 24));
    if (patch.fontSize != null && Number.isFinite(Number(patch.fontSize)))
      m.fontSize = Math.max(
        10,
        Math.min(48, Math.round(Number(patch.fontSize))),
      );
  }
  if (patch.kind != null && String(patch.kind) !== m.kind && warnings)
    warnings.push(I18n.t("绘制类型不可更改：") + m.id);
}
function resolveMarkRef(token, aliasMap, warnings) {
  const s = String(token || "").trim();
  if (!s) return null;
  if (aliasMap && aliasMap.has(s)) return aliasMap.get(s);
  const byId = markById(s);
  if (byId) return byId;
  const hits = marksOf().filter(
    (m) => m.kind === "text" && String(m.text || "") === s,
  );
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) {
    if (warnings) warnings.push(I18n.t("绘制文本不唯一，请改用 id：") + s);
    return null;
  }
  if (warnings) warnings.push(I18n.t("找不到绘制：") + s);
  return null;
}

/* 检测「批量逐条 × 整批参考」风险：易导致 N² 次图像/API 调用 */
function warnBatchCartesianRisk(warnings) {
  if (!warnings || !S.wf) return;
  for (const n of S.wf.nodes || []) {
    if (
      n.kind !== "proc_image" &&
      n.kind !== "proc_video" &&
      n.kind !== "proc_text" &&
      n.kind !== "agent_task"
    )
      continue;
    if (n.batchMode === "agg") continue;
    if (!isBatch(n)) continue;
    const titles = batchTitles(n);
    const nItems = titles && titles.length > 1 ? titles.length : 0;
    if (nItems < 2) continue;
    let batchImgSources = 0;
    let multiImgOnWire = 0;
    for (const w of wiresTo(n.id)) {
      const src = nodeById(w.from);
      if (!src) continue;
      if (src.kind === "split") continue; /* 拆分已降为单项 */
      const imgs = allImageItems(src);
      if (imgs.length >= 2) {
        multiImgOnWire++;
        if (isBatch(src) || (src.kind === "input_image" && src.batch))
          batchImgSources++;
      }
    }
    if (batchImgSources >= 2 || (batchImgSources >= 1 && multiImgOnWire >= 2)) {
      warnings.push(
        I18n.t(
          "⚠ 批量防 N²：节点「{title}」为逐条批量且接入了多路/整批图像，可能导致约 {n}×{n} 次调用。请改用「拆分」选出单项，或改为单线 1:1 批量链，或对该节点使用聚合(agg)。",
          { title: n.title || n.kind, n: nItems },
        ),
      );
    }
    /* 提示词里罗列大量条目标题，同时仍在 batch 模式 */
    const prompt = String(n.prompt || n.task || "");
    if (prompt && titles && titles.length >= 3) {
      let hit = 0;
      for (const t of titles) {
        if (t && prompt.indexOf(t) >= 0) hit++;
      }
      if (hit >= Math.min(titles.length, 3) && hit >= 3) {
        warnings.push(
          I18n.t(
            "⚠ 批量防 N²：节点「{title}」的提示词似乎枚举了整批条目，同时又是 batch 逐条运行——请改为只描述当前项，或用拆分/聚合。",
            { title: n.title || n.kind },
          ),
        );
      }
    }
  }
}

function bumpMarkSize(m, dir) {
  if (!m || m.kind !== "text") return;
  m.fontSize = Math.max(10, Math.min(48, (m.fontSize || 16) + dir * 2));
}
function selectMark(id, opts) {
  const soft = !!(opts && opts.soft);
  const multi = !!(opts && opts.multi);
  const set = ensureSelMarkSet();
  if (!multi) {
    set.clear();
    S.sel = null;
    if (S.selSet) S.selSet.clear();
    S.selGroup = null;
    S.selWire = null;
  } else {
    /* 多选绘制时保留已选节点，便于与节点一起框选 / Ctrl 点选 */
    S.selGroup = null;
    S.selWire = null;
  }
  if (id) {
    set.add(id);
    S.selMark = id;
  } else {
    S.selMark = null;
  }
  if (soft) {
    syncMarkSelDom();
    /* 节点选中刚被撤掉又不重绘 → 同步撤下各节点的编辑形态，避免「未选中还是输入框」 */
    syncNodeForms();
    return;
  }
  renderCanvas();
}
/* 正在编辑绘制文字：禁止整页重绘，否则 contentEditable 会丢焦点（含中文输入法） */
function isMarkTextEditing() {
  const ae = document.activeElement;
  return !!(
    ae &&
    ae.isContentEditable &&
    ae.classList &&
    ae.classList.contains("mk-text")
  );
}
function flushDeferredMarkCanvas() {
  if (!S._deferCanvasForMarkEdit) return;
  if (S._renderingCanvas || S._ignoreMarkBlurFlush) return;
  S._deferCanvasForMarkEdit = false;
  if (!isMarkTextEditing()) renderCanvas();
}
/* ── 节点输入框的焦点守卫（本次需求：保存后输入框失焦） */
function canvasStageFieldEl() {
  /* 一路走到根，不设层数上限：节点形态一变（批次的 .n-bentries、提示词的 .n-prompt-wrap、
     超级壳里的子节点）输入框就会埋得更深，早先的「最多上溯 10 层」会在深层输入框上
     静默失效 —— 闸门以为没人在打字，照样拆 DOM，于是「有时候丢焦点、有时候不丢」。 */
  let el = document.activeElement;
  for (let i = 0; i < 200 && el; i++) {
    if (el.id === "stage") return el;
    el = el.parentElement || el.parentNode || null;
  }
  return null;
}
/* 某个节点元素里是不是正握着焦点（那颗节点的输入框在打字 / 输入法组合中）。
   节点级重建（refreshNodeEl / 形态切换）用它判「这一拍不能拆 DOM」。 */
function canvasFieldIn(hostEl) {
  const ae = document.activeElement;
  if (!hostEl || !ae || ae === document.body) return false;
  if (!isCanvasFieldEl(ae)) return false;
  return hostEl === ae || (hostEl.contains && hostEl.contains(ae));
}
/* 节点 scoped 字段表：快照与回填必须用同一份（含 .n-bentries 里的标题 / 正文、
   .n-prompt-wrap 里的提示词框这类嵌在两层容器里的控件） */
function canvasNodeFieldList(hostEl) {
  if (!hostEl || !hostEl.querySelectorAll) return null;
  try {
    return hostEl.querySelectorAll("input, textarea, select");
  } catch (_) {
    return null;
  }
}
function isCanvasFieldEl(el) {
  if (!el || el === document.body) return false;
  if (typeof el.isContentEditable === "boolean" && el.isContentEditable) return true;
  const tag = String(el.tagName || "").toUpperCase();
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const t = String(el.type || "").toLowerCase();
    return t !== "checkbox" && t !== "radio" && t !== "button" && t !== "file";
  }
  return false;
}
/* 光标 / 选区：只有 textarea 与文本类 input 有 setSelectionRange；别的控件给 null */
function canvasFieldRange(el) {
  try {
    if (!el || typeof el.selectionStart !== "number") return null;
    return { start: el.selectionStart, end: el.selectionEnd };
  } catch (_) {
    return null;
  }
}
/* 字段序号：同一颗节点上的第几个可写输入（重建后按同序号找回同一个框） */
function canvasFieldIndex(body, el) {
  if (!body || !body.querySelectorAll) return 0;
  let list = null;
  try {
    list = body.querySelectorAll("input, textarea, select");
  } catch (_) {
    return 0;
  }
  let i = 0;
  const n = list && typeof list.length === "number" ? list.length : 0;
  for (; i < n; i++) if (list[i] === el) return i;
  return -1;
}
/* 重建前快照：只在「舞台内的输入控件」上生效（顶栏 / 侧栏 / 弹窗的输入与本画布重建无关） */
function snapshotCanvasFieldFocus() {
  const el = document.activeElement;
  if (!isCanvasFieldEl(el) || !canvasStageFieldEl()) return null;
  const host =
    (el.closest && el.closest(".wf-node")) ||
    (el.closest && el.closest(".super-shell")) ||
    null;
  /* 字段序号按**整颗节点**数：批次的标题 / 正文、提示词框都嵌在两层容器里，
     早先只认 .n-body 的直接子元素，那些框一律算成 0 号 —— 回填就落到节点里第一个框上。 */
  const list = canvasNodeFieldList(host);
  let field = -1;
  if (list) {
    for (let i = 0; i < list.length; i++) {
      if (list[i] === el) {
        field = i;
        break;
      }
    }
  }
  return {
    nodeId: host && host.dataset ? String(host.dataset.nid || "") : "",
    field,
    /* 控件指纹：形状变了之后同序号可能换成别的框，用它校正 */
    sig: canvasFieldSig(el),
    range: canvasFieldRange(el),
  };
}
/* 控件指纹（标签 + class）：回填时用来确认「序号那个框还是同一种框」 */
function canvasFieldSig(el) {
  if (!el) return "";
  return String(el.tagName || "").toUpperCase() + "|" + String(el.className || "");
}
/* 舞台内「真在打字」的控件才算编辑中：节点头部那排按钮（✕ / ▶ / ⚙ / ? …）与舞台本身拿到
   焦点都不算 —— 它们不是输入框，按它们（删节点 / 跑节点 / 开设置）必须当场生效。
   canvasStageFieldEl() 只回答「焦点在舞台内任意元素上」，这里再补一道「它得是可写字段」。 */
function canvasFieldFocused() {
  return isCanvasFieldEl(document.activeElement) && !!canvasStageFieldEl();
}
/* Markdown 编辑面（✎ 文本编辑器 / AI 审阅窗 / Markdown 阅读器的编辑态 / 板身正文框）：
   它们不在舞台上，但落盘路径会顺手 renderCanvas()，整幅重建会把正在打字的输入框连同
   光标一起换掉。判据只有一份 —— app-mdedit.js 的 MTMdEdit.surfaceKey（四个编辑面共用）。 */
function markdownEditSurfaceFocused() {
  try {
    if (typeof MTMdEdit === "undefined" || !MTMdEdit || !MTMdEdit.surfaceKey) return false;
    return !!MTMdEdit.surfaceKey(document.activeElement);
  } catch (_) {
    return false;
  }
}
/* 舞台上现挂着的节点 / 绘制 / 分组 id（按同一批选择器取，返回值排好序便于逐个比对） */
function canvasMountedIds(sel, key) {
  const stage = $("#stage");
  if (!stage) return null;
  let list = null;
  try {
    list = stage.querySelectorAll(sel);
  } catch (_) {
    return null;
  }
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const el = list[i];
    out.push(String((el && el.dataset && el.dataset[key]) || ""));
  }
  return out.sort();
}
/* 结构闸：这一拍要挂的那批节点 / 绘制 / 分组，与舞台上现挂着的是不是同一批。 */
function canvasMountSetIdle(parts) {
  const same = (sel, key, list) => {
    const have = canvasMountedIds(sel, key);
    if (!have || have.length !== list.length) return false;
    const want = list.map((x) => String((x && x.id) || "")).sort();
    for (let i = 0; i < want.length; i++) if (want[i] !== have[i]) return false;
    return true;
  };
  return (
    same(
      ".wf-node",
      "nid",
      parts.tops.concat(parts.openSupers, parts.shellKids || []),
    ) &&
    same(".wf-mark", "mid", parts.markList.concat(parts.shellMarks || [])) &&
    same(".wf-group", "gid", parts.groups)
  );
}
function canvasFocusAnchorEl(snap) {
  if (!snap) return null;
  let nodeEl = null;
  if (snap.nodeId) {
    try {
      nodeEl = document.querySelector('.wf-node[data-nid="' + snap.nodeId + '"]');
    } catch (_) {
      nodeEl = null;
    }
  }
  if (!nodeEl || snap.field < 0) return null;
  /* 与 snapshotCanvasFieldFocus 同口径：按整颗节点的字段表取回同一个框
     （批次的标题 / 正文、提示词框都在嵌套容器里，用 .n-body 直接子元素取不到） */
  const list = canvasNodeFieldList(nodeEl);
  if (!list) return null;
  const at = list[snap.field] || null;
  if (at && (!snap.sig || canvasFieldSig(at) === snap.sig)) return at;
  /* 序号对不上同一种框（形态变了 / 条目增减）：按指纹找第一个同种框兜底，
     找不到就返回 null —— 宁可不抢焦点，也不把光标塞进别的输入框。 */
  if (snap.sig) {
    for (let i = 0; i < list.length; i++)
      if (canvasFieldSig(list[i]) === snap.sig) return list[i];
  }
  return null;
}
/* 重建后原位恢复焦点 / 光标 / 选区；锚点没了（节点被删 / 字段没了 / 形状换了）
   就什么也不做 —— 那种情况本来就该是一次正常失焦，不抢焦点。 */
function restoreCanvasFieldFocus(snap) {
  const el = canvasFocusAnchorEl(snap);
  if (!el || typeof el.focus !== "function") return false;
  try {
    el.focus({ preventScroll: true });
  } catch (_) {
    try {
      el.focus();
    } catch (_) {
      return false;
    }
  }
  try {
    if (snap.range && typeof el.setSelectionRange === "function") {
      el.setSelectionRange(snap.range.start, snap.range.end);
    }
  } catch (_) {}
  return true;
}
/* 推迟的那一拍：编辑结束（失焦 / 组合结束）后补上这次重绘。
   _resumeCanvasFocus 同时是「这一拍必须画」的放行旗：补拍时置真，跳过守卫闸并触发
   重建后的焦点原位恢复；渲染 tail 里复位。 */
function flushDeferredCanvasFocus() {
  if (S._renderingCanvas || S._rebuildingNodeBody) return;
  if (canvasStageFieldEl() || S._canvasImeComposing) return;
  /* Markdown 编辑面还握着焦点 = 用户正在编辑框里打字（保存路径推迟的那一拍）：
     继续记账，等他真的离开编辑面（focusout → app-boot.js 的补拍）再画。 */
  if (markdownEditSurfaceFocused()) return;
  /* 节点级推迟账（局部刷新 / 形态切换）先补：它们只重建那一颗节点的 body，
     比整幅重绘便宜，也不影响后面那一拍的判断。 */
  flushDeferredNodeRebuilds();
  if (!S._deferCanvasForFieldEdit) return;
  /* 清账 + 放行：补这一拍，并让重建后的焦点原位恢复接管 */
  S._deferCanvasForFieldEdit = false;
  S._resumeCanvasFocus = true;
  try {
    renderCanvas();
  } finally {
    S._resumeCanvasFocus = false;
  }
}
/* ── 「用户刚在输入框里交出这一句」的那一拍：不许被焦点守卫闸推迟 */
function renderCanvasNow() {
  if (S._renderingCanvas || S._canvasImeComposing) {
    renderCanvas();
    return;
  }
  const prev = S._resumeCanvasFocus;
  S._resumeCanvasFocus = true;
  try {
    renderCanvas();
  } finally {
    S._resumeCanvasFocus = prev;
  }
}
/* 这一拍是不是「用户刚在这颗节点上下达了动作」——判据 = 焦点正握着这颗节点的输入框 */
function renderCanvasForNodeAction(node) {
  const el =
    node && node.id
      ? document.querySelector('.wf-node[data-nid="' + node.id + '"]')
      : null;
  if (el && canvasFieldIn(el)) return renderCanvasNow();
  return renderCanvas();
}
/* 节点级重建的「编辑中不拆」账本：refreshNodeEl / 形态切换在用户正打字时先记账，
   等焦点真的离开（focusout / 组合结束，走 flushDeferredCanvasFocus）再补做。 */
function deferNodeRefresh(id) {
  if (!id) return;
  if (!S._deferNodeRefresh) S._deferNodeRefresh = new Set();
  S._deferNodeRefresh.add(String(id));
}
function deferNodeForm(id) {
  if (!id) return;
  if (!S._deferNodeForm) S._deferNodeForm = new Set();
  S._deferNodeForm.add(String(id));
}
function flushDeferredNodeRebuilds() {
  const forms = S._deferNodeForm ? [...S._deferNodeForm] : [];
  const refs = S._deferNodeRefresh ? [...S._deferNodeRefresh] : [];
  S._deferNodeForm = null;
  S._deferNodeRefresh = null;
  for (const id of forms) {
    const n = nodeById(id);
    const el = document.querySelector('.wf-node[data-nid="' + id + '"]');
    /* 节点已删 / 已重建过形态 → 这里再判一次，别把旧形态又刷回去 */
    if (el && n) {
      try {
        applyNodeForm(el, n);
      } catch (_) {}
    }
  }
  for (const id of refs) {
    if (!nodeById(id)) continue;
    try {
      refreshNodeEl(id);
    } catch (_) {}
  }
}
function detachStageChild(el) {
  if (!el || !el.parentNode) return;
  try {
    el.parentNode.removeChild(el);
  } catch (_) {
    /* blur 回调可能已先移走该节点，忽略 */
  }
}
function startMarkDrag(m, ev) {
  const multi = ev.ctrlKey || ev.metaKey || ev.shiftKey;
  const set = ensureSelMarkSet();
  const already = set.has(m.id);
  if (multi) {
    /* Ctrl/Shift+点击：切换多选；取消选中时不进入拖拽；保留已选节点 */
    if (already) {
      set.delete(m.id);
      S.selMark = set.size ? [...set][set.size - 1] : null;
      syncMarkSelDom();
      return;
    }
    S.selGroup = null;
    S.selWire = null;
    set.add(m.id);
    S.selMark = m.id;
    syncMarkSelDom();
  } else if (!already) {
    set.clear();
    set.add(m.id);
    S.selMark = m.id;
    S.sel = null;
    if (S.selSet) S.selSet.clear();
    S.selGroup = null;
    S.selWire = null;
    syncMarkSelDom();
    /* 同 selectMark：撤掉节点选中但不重绘，形态要一起回落 */
    syncNodeForms();
  } else {
    S.selMark = m.id;
  }
  S.preDragSnap = snapshotState();
  const orig = {};
  const ids = [...set];
  for (const id of ids) {
    const mk = markById(id);
    if (!mk) continue;
    orig[id] = { x: mk.x, y: mk.y };
  }
  /* 与已选节点一起拖动（框选后的混合选区） */
  const origNodes = {};
  const nodeIds = [];
  if (S.selSet) {
    for (const id of S.selSet) {
      const n = nodeById(id);
      if (!n) continue;
      nodeIds.push(id);
      origNodes[id] = { x: n.x, y: n.y };
    }
  }
  S.drag = {
    mode: "mark",
    id: m.id,
    ids,
    orig,
    nodeIds,
    origNodes,
    sx: ev.clientX,
    sy: ev.clientY,
    moved: false,
  };
}
function startMarkResize(m, ev) {
  S.preDragSnap = snapshotState();
  selectMark(m.id, { soft: true });
  S.drag = {
    mode: "markresize",
    id: m.id,
    sx: ev.clientX,
    sy: ev.clientY,
    ow: m.w,
    oh: m.h,
    moved: false,
  };
}
function mkTools(m, el) {
  const bar = document.createElement("div");
  bar.className = "mk-tools";
  bar.title = I18n.t("仅用于展示的绘制标注（可改颜色 / 大小）");
  const mkBtn = (label, title, fn) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "mk-btn";
    b.textContent = label;
    b.title = title;
    b.addEventListener("mousedown", (ev) => {
      ev.stopPropagation();
      ev.preventDefault();
    });
    b.onclick = (ev) => {
      ev.stopPropagation();
      pushHistory();
      fn();
      scheduleSave(true);
      renderCanvas();
    };
    return b;
  };
  const mv = document.createElement("button");
  mv.type = "button";
  mv.className = "mk-btn mk-btn-move";
  mv.textContent = "✥";
  mv.title = I18n.t("拖动移动");
  mv.addEventListener("mousedown", (ev) => {
    ev.stopPropagation();
    ev.preventDefault();
    startMarkDrag(m, ev);
  });
  bar.appendChild(mv);
  bar.appendChild(
    mkBtn("🎨", I18n.t("切换颜色"), () => cycleMarkColor(m)),
  );
  bar.appendChild(
    mkBtn("−", I18n.t("缩小字号"), () => bumpMarkSize(m, -1)),
  );
  bar.appendChild(
    mkBtn("+", I18n.t("放大字号"), () => bumpMarkSize(m, 1)),
  );
  const col = document.createElement("input");
  col.type = "color";
  col.className = "mk-color";
  col.value = /^#[0-9a-fA-F]{6}$/.test(m.color) ? m.color : "#38d6ff";
  col.title = I18n.t("选取颜色");
  col.addEventListener("mousedown", (ev) => ev.stopPropagation());
  col.addEventListener("input", () => {
    m.color = col.value;
    applyMarkStyle(el, m);
    scheduleSave();
  });
  col.addEventListener("change", () => {
    pushHistory();
    m.color = col.value;
    scheduleSave(true);
    renderCanvas();
  });
  bar.appendChild(col);
  bar.appendChild(
    mkBtn("✕", I18n.t("删除绘制"), () => {
      const ids = selectedMarks().map((x) => x.id);
      deleteMarks(ids.length ? ids : [m.id]);
    }),
  );
  el.appendChild(bar);
}
function applyMarkStyle(el, m) {
  if (!el || !m) return;
  if (m.kind === "text") {
    const t = el.querySelector(".mk-text");
    if (t) {
      t.style.color = m.color;
      t.style.fontSize = (m.fontSize || 16) + "px";
    }
  }
}
/* 把光标送进绘制文字的按下那一点（原地单击才走这里，拖动不走）。
   聚焦一律推迟到这一拍事件走完之后再做：在 preventDefault 过的 mousedown / mouseup 里
   聚焦 contentEditable，中日文输入法（TSF）挂不上来 —— 同 app.js 里 S._inNodeMouseDown 那条。 */
function enterMarkTextEdit(t, x, y) {
  if (!t || !t.isConnected) return;
  let rng = null;
  try {
    if (typeof document.caretRangeFromPoint === "function") {
      rng = document.caretRangeFromPoint(x, y);
    } else if (typeof document.caretPositionFromPoint === "function") {
      const p = document.caretPositionFromPoint(x, y);
      if (p) {
        rng = document.createRange();
        rng.setStart(p.offsetNode, p.offset);
        rng.collapse(true);
      }
    }
  } catch (_) {
    rng = null;
  }
  try {
    t.focus({ preventScroll: true });
  } catch (_) {
    try {
      t.focus();
    } catch (_) {}
  }
  if (!rng || !t.contains(rng.startContainer)) return;
  try {
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(rng);
  } catch (_) {}
}
function markElement(m) {
  const el = document.createElement("div");
  const selected =
    S.selMark === m.id || (S.selMarkSet && S.selMarkSet.has(m.id));
  const sel = selected ? " sel" : "";
  el.className = "wf-mark mk-" + m.kind + sel;
  el.dataset.mid = m.id;
  el.style.left = m.x + "px";
  el.style.top = m.y + "px";
  el.style.width = m.w + "px";
  el.style.height = m.h + "px";
  const t = document.createElement("div");
  t.className = "mk-text";
  t.contentEditable = "true";
  t.spellcheck = false;
  t.textContent = m.text || "";
  t.style.color = m.color;
  t.style.fontSize = (m.fontSize || 16) + "px";
  t.title = I18n.t("按住拖动移动 · 原地单击编辑文字");
  let composing = false;
  t.addEventListener("compositionstart", () => {
    composing = true;
  });
  t.addEventListener("compositionend", () => {
    composing = false;
    m.text = t.innerText || t.textContent || "";
    scheduleSave();
  });
  /* 拖动优先、原地单击才进编辑（与节点标题同一套手势）： */
  t.addEventListener("mousedown", (ev) => {
    ev.stopPropagation();
    const multi = ev.ctrlKey || ev.metaKey || ev.shiftKey;
    if (multi) {
      const set = ensureSelMarkSet();
      S.selGroup = null;
      S.selWire = null;
      if (set.has(m.id)) {
        set.delete(m.id);
        S.selMark = set.size ? [...set][set.size - 1] : null;
      } else {
        set.add(m.id);
        S.selMark = m.id;
      }
      syncMarkSelDom();
      return;
    }
    selectMark(m.id, { soft: true });
    if (ev.button !== 0) return;
    if (document.activeElement === t) return;
    ev.preventDefault();
    const sx = ev.clientX,
      sy = ev.clientY;
    let live = true;
    const cleanup = () => {
      if (!live) return;
      live = false;
      window.removeEventListener("mousemove", onMove, true);
      window.removeEventListener("mouseup", onUp, true);
    };
    const onMove = (e) => {
      if (!live) return;
      if (e.buttons !== undefined && (e.buttons & 1) === 0) {
        cleanup();
        return;
      }
      if (Math.abs(e.clientX - sx) + Math.abs(e.clientY - sy) <= 3) return;
      cleanup();
      startMarkDrag(m, e);
    };
    const onUp = (e) => {
      if (!live) return;
      cleanup();
      if (e.button !== 0) return;
      /* 按住后甩到别处再松手不算原地单击：那一下不该把人拖进编辑态 */
      if (e.target !== t && !t.contains(e.target)) return;
      const x = e.clientX,
        y = e.clientY;
      setTimeout(() => enterMarkTextEdit(t, x, y), 0);
    };
    window.addEventListener("mousemove", onMove, true);
    window.addEventListener("mouseup", onUp, true);
  });
  t.addEventListener("focus", () => {
    selectMark(m.id, { soft: true });
  });
  t.addEventListener("input", () => {
    if (composing) return;
    m.text = t.innerText || t.textContent || "";
    scheduleSave();
  });
  t.addEventListener("blur", () => {
    m.text = (t.innerText || t.textContent || "").replace(/\n$/, "");
    /* 重绘过程中的 blur（节点被 remove 时触发）不可再改 DOM，否则会抛
       removeChild / NotFoundError */
    if (S._renderingCanvas || S._ignoreMarkBlurFlush) {
      scheduleSave();
      return;
    }
    scheduleSave(true);
    setTimeout(flushDeferredMarkCanvas, 0);
  });
  /* 编辑文字时只拦冒泡，不触发画布快捷键（Delete/Ctrl+Z 等交给原生编辑） */
  t.addEventListener("keydown", (ev) => ev.stopPropagation());
  el.appendChild(t);
  /* 文本专属移动把手，避免只能点文字却拖不动 */
  const move = document.createElement("div");
  move.className = "mk-handle mk-h-move";
  move.title = I18n.t("拖动移动");
  move.addEventListener("mousedown", (ev) => {
    ev.stopPropagation();
    ev.preventDefault();
    startMarkDrag(m, ev);
  });
  el.appendChild(move);
  /* 右下角把手：调整文字标注的宽高 */
  const rz = document.createElement("div");
  rz.className = "mk-resize";
  rz.title = I18n.t("拖动调整大小");
  rz.addEventListener("mousedown", (ev) => {
    ev.stopPropagation();
    ev.preventDefault();
    startMarkResize(m, ev);
  });
  el.appendChild(rz);
  mkTools(m, el);
  el.addEventListener("mousedown", (ev) => {
    if (
      ev.target.closest(
        ".mk-tools, .mk-handle, .mk-resize, .mk-text, .mk-color, .mk-btn-move",
      )
    )
      return;
    ev.stopPropagation();
    ev.preventDefault();
    startMarkDrag(m, ev);
  });
  el.addEventListener("contextmenu", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    selectMark(m.id);
    showCtx(ev.clientX, ev.clientY, [
      [
        I18n.t("绘制"),
        [
          {
            label: I18n.t("⧉ 复制绘制"),
            iconKey: "menu_copy",
            iconCls: "copy",
            run: () => {
              const list = selectedMarks();
              duplicateMarks(list.length ? list : [m]);
            },
          },
          {
            label: I18n.t("✕ 删除绘制"),
            iconKey: "menu_delete",
            iconCls: "danger",
            cls: "ctx-danger",
            run: () => {
              const ids = selectedMarks().map((x) => x.id);
              deleteMarks(ids.length ? ids : [m.id]);
            },
          },
          {
            label: I18n.t("切换颜色"),
            iconKey: "menu_color",
            iconCls: "color",
            run: () => {
              pushHistory();
              cycleMarkColor(m);
              scheduleSave(true);
              renderCanvas();
            },
          },
        ],
      ],
    ]);
  });
  return el;
}

/* ============ 顶栏「隐藏线」：临时淡出所有连线 ============ */

/* 纯视觉开关（不入画布数据、不进撤销栈）：排版后想看清布局时按一下就没了。
   开关状态存 localStorage，与「节点完成后自动执行下游」同一路子。 */
const HIDE_WIRES_LS = "mtnode.hideWires";

/** 把 S.hideWires 落到画布容器类名 + 按钮态（连线/关系线/箭头/线上文字由 CSS 一起压暗） */
function applyWiresVisibility() {
  const canvas = $("#canvas");
  if (canvas) canvas.classList.toggle("hide-wires", !!S.hideWires);
  const btn = $("#btnHideWires");
  if (btn) {
    btn.classList.toggle("on", !!S.hideWires);
    btn.setAttribute("aria-pressed", S.hideWires ? "true" : "false");
    btn.title = S.hideWires
      ? I18n.t("显示线：恢复所有连线的正常显示")
      : I18n.t(
          "隐藏线：临时把所有连线压到 95% 透明（几乎不可见），排版后看清布局；再次点击恢复",
        );
  }
}

/** 切换「隐藏线」 */
function toggleHideWires() {
  S.hideWires = !S.hideWires;
  try {
    localStorage.setItem(HIDE_WIRES_LS, S.hideWires ? "1" : "0");
  } catch {}
  applyWiresVisibility();
  toast(
    S.hideWires ? I18n.t("已临时隐藏连线（透明度 95%）") : I18n.t("已恢复显示连线"),
    "ok",
  );
}

/* ============ 顶栏「简略」：画布不加载任何图像（省显存给本地视频模型） */
const LEAN_CANVAS_LS = "mtnode.leanCanvas";

function leanCanvasOn() {
  return !!(typeof S !== "undefined" && S && S.leanCanvas);
}

/** 把 S.leanCanvas 落到画布类名 + 按钮态 + 预览加载闸 */
function applyLeanCanvas() {
  const on = leanCanvasOn();
  const canvas = $("#canvas");
  if (canvas) canvas.classList.toggle("lean-canvas", on);
  const btn = $("#btnLean");
  if (btn) {
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    btn.title = on
      ? I18n.t("简略：画布不再加载图像 / 视频预览（不占显存），本地视频模型可以直接跑；再次点击恢复")
      : I18n.t(
          "简略：画布不再加载任何图像 / 视频预览、不铺节点层封面，把显存留给本地视频模型（H3 等）；再次点击恢复",
        );
  }
  if (typeof previewLazySetLean === "function") previewLazySetLean(on);
  /* 钉住记号只对「当次简略」有效：切换时先全部清掉，再由 leanCanvasSyncFocus 按新的
     选中集重新钉上（否则一只旧元素会把上一轮的纹理带进下一次简略）。 */
  clearLeanFocusPins();
}

/** 清掉舞台里所有预览的「钉住」记号（简略模式切换时调，见 applyLeanCanvas） */
function clearLeanFocusPins() {
  const root = $("#stage") || document;
  if (!root || !root.querySelectorAll) return;
  for (const el of root.querySelectorAll("img, video")) {
    try {
      delete el.__plKeep;
    } catch (_) {
      el.__plKeep = false;
    }
  }
}

/** 切换「简略」 */
function toggleLeanCanvas() {
  S.leanCanvas = !S.leanCanvas;
  try {
    localStorage.setItem(LEAN_CANVAS_LS, S.leanCanvas ? "1" : "0");
  } catch {}
  applyLeanCanvas();
  /* 整幅重建：开着简略时新元素干脆不取图；关掉时把预览按正常路径重新取回来 */
  S._renderSig = null;
  if (typeof renderCanvas === "function") renderCanvas();
  toast(
    S.leanCanvas
      ? I18n.t("已开启简略：画布不再加载图像预览（显存留给本地视频模型）")
      : I18n.t("已关闭简略：画布图像预览已恢复"),
    "ok",
  );
}

/* ============ 画布渲染 ============ */

/* ── 渲染结构签名（本轮修 bug：点击 / 移动画布时图像闪烁） */
function canvasNodeSig(n) {
  if (!n) return "?";
  const open = superIsOpenShell(n);
  const sz = open ? superDisplaySize(n) : nodeDrawSize(n);
  const browse = nodeBrowseMode(n);
  return [
    n.id,
    n.kind,
    isSel(n.id) ? 1 : 0,
    browse ? 1 : 0,
    Math.round(Number(sz && sz.w) || 0),
    Math.round(Number(sz && sz.h) || 0),
    n.running ? 1 : 0,
    typeof isNodePending === "function" && isNodePending(n) ? 1 : 0,
    n.useCloudCompute ? 1 : 0,
    n.error ? 1 : 0,
    n.expanded ? 1 : 0,
    open ? 1 : 0,
    typeof attemptCount === "function" ? attemptCount(n) : Math.max(1, Number(n.attempts) || 1),
    typeof attemptIdx === "function" ? attemptIdx(n) : Math.max(0, Number(n.attemptIdx) || 0),
    Array.isArray(n.attemptOutputs) ? n.attemptOutputs.length : 0,
    n.rolls != null ? Math.max(1, Number(n.rolls) || 1) : 1,
    /* 素材节点在浏览态：某个条目「输出端子被连」会让该条由一行标题展开出预览块 */
    browse && n.kind === "asset" ? assetBrowseOutMask(n) : "",
    /* 标题与描述：它们不止在节点头部，节点层折叠卡的 body 就是这两件 */
    String(n.title || ""),
    String(n.note || ""),
    /* 节点层外侧端子名（「外观」面板里改的）：改名只换徽标文字、不改形状，
       但复用快速通道不会重画徽标 —— 所以名字进签名，改完这一拍整幅重建一次。 */
    n.kind === "super" ? superPortNamesSig(n) : "",
    /* 节点头部那一格文件夹路径：最外层开发块 = 项目根（devPath），其余 = 子文件夹。
       改路径（含清除）只换这一格文字与那枚按钮的高亮、标题与尺寸都不变 ——
       不收进签名就会命中复用快速通道，头部一直显示旧路径。 */
    n.kind === "super" ? superFolderPathSig(n) : "",
    /* 蒙版状态：头部那颗小按钮的高亮与板身「蒙版重绘」标签都取自 maskOn / maskPath，
       而它们不在标题 / 描述里 —— 不收进签名就会出现「编辑器里已启用，外面按钮还是灰的」。 */
    n.kind === "proc_image"
      ? (n.maskPath ? 1 : 0) + ":" + (n.maskOn === false ? 0 : 1)
      : n.kind === "proc_video"
        ? [
            n.videoMediaMode || "",
            n.videoDuration ?? "",
            n.videoResolution || "",
            n.videoRatio || "",
            n.videoAudio === false ? 0 : 1,
            n._videoStatusText || "",
          ].join("|")
        : n.kind === "suno_gen"
          ? [
              n._sunoAdvOpen ? 1 : 0,
              n.sunoInstrumental ? 1 : 0,
              n.sunoVocalGender || "",
              n.sunoWeirdness ?? 50,
              n.sunoStyleWeight ?? 50,
              n.sunoFormat || "mp3",
              n.sunoPreviewFirst === false ? 0 : 1,
              n.sunoSelectedId || "",
              n.sunoStatus || "",
              String(n.sunoTitle || ""),
              String(n.sunoStyle || ""),
              String(n.sunoNegativeTags || ""),
              String(n.model || n.sunoModel || ""),
              Array.isArray(n.sunoCandidates) ? n.sunoCandidates.length : 0,
              typeof n.audioAsset === "string"
                ? n.audioAsset
                : (n.audioAsset && n.audioAsset.path) || "",
              typeof sunoSlotWireInfo === "function"
                ? [0, 1, 2, 3].map((idx) => {
                    const wi = sunoSlotWireInfo(n, idx);
                    return wi.wired ? "1:" + wi.text + ":" + wi.fromTitle : "0";
                  }).join("~")
                : "",
            ].join("|")
          : "",
    /* 文件类节点「身上挂的是哪份文件」：body 里的文件名 / 路径 / 波形 / 首帧 / 缩略图 */
    nodeFileSig(n),
    (n.kind === "input_batch" || (typeof isBatchContainerNode === "function" && isBatchContainerNode(n))) &&
    typeof window !== "undefined" &&
    window.MTBatch &&
    typeof window.MTBatch.batchNodeSig === "function"
      ? window.MTBatch.batchNodeSig(n)
      : "",
  ].join(":");
}
/** 文件类节点的「文件身份」签名（只给 canvasNodeSig 用）：换文件 / 换绑定路径即变。 */
function nodeFileSig(n) {
  if (!n) return "";
  const join = (list, pick) =>
    (list || []).map((x) => String((x && pick(x)) || "")).join(",");
  switch (n.kind) {
    case "input_audio":
    case "input_video":
      return String(n.mediaAsset || "") + "|" + String(n.sourceName || "");
    case "input_image":
      /* 单图 + 批量条目：换图 / 换条目文件都要重画（缩略图与文件名都在 body 里） */
      return (
        String(n.imageAsset || "") +
        "|" +
        String(n.sourceName || "") +
        "|" +
        join(n.entries, (e) => e.path || e.title)
      );
    case "input_any":
      return String(n.anyFile || "");
    case "input_file":
      return join(n.files, (f) => f.path || f.name);
    case "execute":
      return String(n.execPath || "");
    default:
      return "";
  }
}
/** 节点层头部显示的文件夹路径（与 nodeElement 里那一格同一口径：最外层开发块取项目根
    devPathOf，其余取 subFolder）—— 只给 canvasNodeSig 用。 */
function superFolderPathSig(n) {
  if (!n) return "";
  const topDev =
    typeof devTopBlockForProjectFolder === "function" &&
    devTopBlockForProjectFolder(n);
  if (!topDev) return String(n.subFolder || "").trim();
  return typeof devPathOf === "function"
    ? String(devPathOf(n) || "").trim()
    : "";
}
/** 素材条目「输出端子被连」的位图（`0110`），只给 canvasNodeSig 用 */
function assetBrowseOutMask(n) {
  if (typeof assetOutPortOccupied !== "function" || typeof assetItems !== "function")
    return "";
  const items = assetItems(n);
  let mask = "";
  for (let i = 0; i < items.length; i++)
    mask += assetOutPortOccupied(n, i) ? "1" : "0";
  return mask;
}
function canvasRenderParts() {
  const visNodes = visibleWfNodes();
  const allOpenShells = visNodes.filter(
    (n) => n.kind === "super" && superIsOpenShell(n),
  );
  const nodes = [];
  for (const n of visNodes) {
    if (nodeIsNestedInOpenSuper(n)) continue;
    nodes.push(n);
  }
  /* DOM 顺序 = 先普通节点、再展开壳（与整幅重建的挂载顺序一字不差）：
     顺序变了就照旧整幅重建，绝不靠重排 DOM 去复用（重排会打乱堆叠语义）。 */
  const tops = nodes.filter((n) => !superIsOpenShell(n));
  const openSupers = nodes.filter((n) => superIsOpenShell(n));
  const marks = visibleMarks();
  const markList = marks.filter(
    (m) =>
      !(markParentSuperId(m) &&
        nodeIsNestedInOpenSuper({ parentSuperId: markParentSuperId(m) })),
  );
  /* 展开壳 viewport 里真正挂上的子节点 / 标注（fillSuperShellViewport 挂的那批）： */
  const shellKids = [];
  const shellMarks = [];
  for (const s of allOpenShells) {
    for (const c of superChildrenOf(s.id)) if (!isSuperIoNode(c)) shellKids.push(c);
    for (const m of marks) if (markParentSuperId(m) === s.id) shellMarks.push(m);
  }
  const groups = (S.wf.groups || []).filter((g) => groupVisibleInScope(g));
  return {
    visNodes,
    tops,
    openSupers,
    openShells: allOpenShells,
    markList,
    shellKids,
    shellMarks,
    groups,
  };
}
function canvasRenderSig(parts) {
  const p = parts || canvasRenderParts();
  const out = [];
  for (const n of p.tops) out.push(canvasNodeSig(n));
  out.push("|open|");
  for (const n of p.openSupers) out.push(canvasNodeSig(n));
  /* 壳内子节点按「哪颗壳 + 壳内顺序」进签名：形态（选中 / 浏览 / 运行中 / 尺寸）变了
     要重建（复用通道只重刷端子与连线，不替壳内子节点换形态）；从一颗壳拖进另一颗壳
     （父壳变了、DOM 该挂到另一颗壳的 viewport 里）也必须重建。 */
  out.push("|kids|");
  for (const s of p.openShells || []) {
    out.push("@" + s.id);
    for (const c of superChildrenOf(s.id))
      if (!isSuperIoNode(c)) out.push(canvasNodeSig(c));
  }
  out.push("|marks|");
  for (const m of p.markList) {
    const b = markBounds(m);
    out.push(
      [
        m.id,
        m.kind,
        Math.round(Number(m.fontSize) || 0),
        b ? [b.x, b.y, b.w, b.h].map((v) => Math.round(v)).join(",") : "-",
      ].join(":"),
    );
  }
  out.push("|shellmarks|");
  for (const m of p.shellMarks || []) out.push(String(m.id));
  out.push("|groups|");
  for (const g of p.groups)
    out.push([g.id, Boolean(g.collapsed)].join(":"));
  return out.join("|");
}
/* 复用快速通道的放行条件：签名相同 **且** 舞台上真挂着对得上的那批节点 / 组 / 绘制。
   后者是安全网：任何绕过 S._renderSig 的 DOM 改动（别处手拆节点、渲染被打断）都会被
   这里的计数比对发现，于是退回整幅重建 —— 宁可多重建一次，也不留一颗画错的节点。 */
function canvasReuseReady(parts, sig) {
  const stage = $("#stage");
  if (!stage) return false;
  if (S._renderSig !== sig) return false;
  const cnt = (sel) => {
    try {
      return stage.querySelectorAll(sel).length;
    } catch (_) {
      return -1;
    }
  };
  return (
    cnt(".wf-node") ===
      parts.tops.length +
        parts.openSupers.length +
        (parts.shellKids || []).length &&
    cnt(".wf-group") === parts.groups.length &&
    cnt(".wf-mark") === parts.markList.length + (parts.shellMarks || []).length
  );
}
/* 舞台 / 连线画布的外框尺寸（整幅重建与复用快速通道共用同一份算式） */
function applyStageExtent(parts) {
  const stage = $("#stage"),
    svg = $("#wfSvg");
  const p = parts || canvasRenderParts();
  /* 只按「不嵌在展开壳里」的节点算外框（与整幅重建的原算式一字不差）：
     壳内子节点由壳自己的舞台定位，不参与主舞台外框。 */
  const extentNodes = p.visNodes.filter((n) => !nodeIsNestedInOpenSuper(n));
  let extX = Math.max(
    2000,
    ...extentNodes.map((n) => {
      const sz = nodeDrawSize(n);
      return n.x + sz.w;
    }),
    0,
  );
  let extY = Math.max(
    1400,
    ...extentNodes.map((n) => {
      const sz = nodeDrawSize(n);
      return n.y + sz.h;
    }),
    0,
  );
  for (const m of p.markList) {
    const b = markBounds(m);
    if (!b) continue;
    extX = Math.max(extX, b.x + b.w);
    extY = Math.max(extY, b.y + b.h);
  }
  extX += 1200;
  extY += 1200;
  if (stage) {
    stage.style.width = extX + "px";
    stage.style.height = extY + "px";
  }
  if (svg) {
    svg.setAttribute("width", extX);
    svg.setAttribute("height", extY);
  }
}

/* 复用快速通道里的「坐标补写」：节点 x/y **不进渲染签名**（见 canvasRenderSig 的注释）， */
function syncCanvasNodeDomPos(parts) {
  for (const n of (parts && parts.visNodes) || []) {
    if (!n || n.x == null || n.y == null) continue;
    const el = document.querySelector('.wf-node[data-nid="' + n.id + '"]');
    if (!el) continue;
    if (
      el.classList.contains("node-dragging") ||
      el.classList.contains("super-drag-lift")
    )
      continue;
    _applyNodeBox(el, n.x, n.y, null, null);
  }
}

/* 重绘收尾（整幅重建与复用快速通道共用）：预览回填 + 旧媒体外壳回收。
   整幅重建时它顺带把「刚被拆掉、宿主真没了」的音频 / 视频外壳回收；复用通道下没有任何
   元素被拆，这一步自然什么都不做（正在播的那只 isConnected 仍然为真，照旧继续播）。 */
function afterCanvasRender() {
  /* 节点层封面（renderer/app-node-cover.js，晚于本文件加载）：复用快速通道不拆 DOM，
     这里按模型把折叠 / 展开两处封面刷一遍，改完当场看得见。 */
  if (typeof coverRepaintAll === "function") {
    try {
      coverRepaintAll();
    } catch (_) {}
  }
  fillPreviews();
  fillImageMetas();
  if (typeof wavePreviewStopAll === "function") {
    try {
      wavePreviewStopAll(false);
    } catch (_) {}
  }
  if (typeof mediaViewPrune === "function") {
    try {
      mediaViewPrune();
    } catch (_) {}
  }
  /* 简略模式的「聚焦复原 / 失焦降级」：整幅重建与复用快速通道都要在收尾把预览收敛到
     当前选中集（选中那颗补回 src、其余占位），见 leanCanvasSyncFocus。 */
  try {
    leanCanvasSyncFocus();
  } catch (_) {}
  if (typeof syncCanvasViewportCull === "function") {
    try {
      syncCanvasViewportCull(true);
    } catch (_) {}
  }
  if (window.MTOnboarding && typeof window.MTOnboarding.syncEmptyCanvas === "function") {
    try {
      window.MTOnboarding.syncEmptyCanvas();
    } catch (_) {}
  }
}

/* 全屏进入态的「画布外框」两件东西：钉在画布左右边缘的端子层（app.js 的 */
function syncLayerChrome() {
  try {
    const host = nodeById(currentSuperFocus());
    if (host && host.kind === "super") mountSuperFocusPorts(host);
    else clearSuperFocusPorts();
  } catch (_) {}
  try {
    renderTaskCrumb();
  } catch (_) {}
}

function renderCanvas() {
  /* 绘制文字编辑中：推迟重绘，避免拆掉 contentEditable 导致失焦 */
  if (isMarkTextEditing()) {
    S._deferCanvasForMarkEdit = true;
    return;
  }
  /* 禁止重入：remove 触发的 blur 若再调 renderCanvas 会 NotFoundError */
  if (S._renderingCanvas) {
    S._deferCanvasForMarkEdit = true;
    return;
  }
  /* 节点「设置」跳窗开着且表单结构变了（如 video_gen 换工作流来源）→ 跟着重建 */
  syncNodeSettingsDialogShape();
  /* 焦点自愈（app.js）：这一层被删掉了就退到还活着的祖先层 / 根画布，
     别把相机留在已经不存在的层上（那是「回不到根画布」的起点）。 */
  if (typeof healLayerFocus === "function") healLayerFocus();
  /* 画布底部「建造面板」（renderer/app-canvas-dock.js）跟着上下文走：换画布 / 进出节点层 /
     进出数据库层时菜单内容变了才重建（签名没变时这里只是一次字符串比较，不碰 DOM）。 */
  if (window.CanvasDock && typeof CanvasDock.tick === "function") {
    try {
      CanvasDock.tick();
    } catch (_) {}
  }
  /* 未运行态还挂着的「全局锁被占」红字 = 上一次尝试的残影，画之前先扫掉（见 app.js 的
     sweepStaleMediaBusyErrors：锁改为活性判定后真冲突只发生在点 ▶ 的那一拍） */
  if (typeof sweepStaleMediaBusyErrors === "function") sweepStaleMediaBusyErrors();
  S._renderingCanvas = true;
  S._ignoreMarkBlurFlush = true;
  try {
    hidePortTip();
    hideNodeTitleTip();
    closeRefMenu();
    const stage = $("#stage"),
      svg = $("#wfSvg");
    /* ── 复用快速通道（止闪主路径） */
    const parts = canvasRenderParts();
    const sig = canvasRenderSig(parts);
    /* ── 焦点守卫闸（本次需求：保存后输入框失焦） */
    if (
      !S._resumeCanvasFocus &&
      (canvasFieldFocused() || markdownEditSurfaceFocused() || S._canvasImeComposing) &&
      !canvasReuseReady(parts, sig) &&
      canvasMountSetIdle(parts)
    ) {
      S._deferCanvasForFieldEdit = true;
      /* 连线层是独立的 SVG，拆不拆节点 DOM 与它无关：这一拍为保住输入焦点推迟了， */
      updateWires();
      return;
    }
    const fieldFocus = snapshotCanvasFieldFocus();
    if (canvasReuseReady(parts, sig)) {
      applyStageExtent(parts);
      applyTransform();
      /* 先把模型坐标写回 DOM，再按同一份坐标撑组框：否则「只改坐标」的一拍会出现
         组框跳位、框内节点留在原处（见 syncCanvasNodeDomPos 注释） */
      syncCanvasNodeDomPos(parts);
      /* 文本节点字号不在签名里（拖滑杆时不想整幅重建），复用通道这一拍顺手补上：
         撤销 / 任何只改字号的复用重绘之后，正文框与预览块才不会停在旧字号。 */
      for (const n of parts.visNodes)
        if (n.kind === "input_text") applyTextNodeFontSizeLive(n);
      updateGroupFrames();
      /* 端子数与模型对不上就先重建那一颗（本次 bug：图像节点接上输入 1 之后， */
      stage.querySelectorAll(".wf-node").forEach((nel) => {
        const n = nodeById(nel.dataset.nid);
        /* 展开壳的外侧端子不渲染（内侧端子另有一套），数量天然对不上 → 跳过 */
        if (!n || superIsOpenShell(n)) return;
        const inDom = nel.querySelectorAll(":scope > .port.in:not(.np-port):not(.grp-port)").length;
        /* 节点层那颗组输出端子不算顺序端子（它挂在哨兵号 9003 上，outputCount 里没有它） */
        const outDom = nel.querySelectorAll(":scope > .port.out:not(.grp-out)").length;
        if (inDom !== inputCount(n) || outDom !== outputCount(n)) {
          if (typeof refreshNodeEl === "function") refreshNodeEl(n.id);
        }
      });
      for (const n of parts.openSupers) {
        const nel = stage.querySelector('.wf-node[data-nid="' + n.id + '"]');
        if (nel) refreshPorts(nel, n);
      }
      updateWires();
      afterCanvasRender();
      for (const n of S.wf.nodes) if (n.kind === "agent_task") scrollAgentConv(n);
      syncGroupBtns();
      if (S.sidebarOpen) renderSidebar();
      applyFocusFormAfterRender();
      return;
    }
    /* 走到这里 = 签名真的变了、要整幅重建（复用快速通道在上面已经返回）：
       先主动 blur，避免 remove() 时同步 blur 再改树（复用那一拍本来就没有 DOM 被拆，
       所以「先 blur 再判复用」的老行为一并收敛到这条路径上）。 */
    const ae = document.activeElement;
    if (ae && stage && stage.contains(ae) && typeof ae.blur === "function") {
      try {
        ae.blur();
      } catch (_) {}
    }
    /* 整幅重建马上要把所有节点元素换一遍：节点级的推迟账（局部刷新 / 形态切换）
       被这一拍完全覆盖，先清掉，免得补做时又去动刚建好的 DOM。 */
    S._deferNodeRefresh = null;
    S._deferNodeForm = null;
    stage.querySelectorAll(".wf-node").forEach(detachStageChild);
    stage.querySelectorAll(".wf-group").forEach(detachStageChild);
    stage.querySelectorAll(".wf-mark").forEach(detachStageChild);
    svg.innerHTML = "";
    const markList = parts.markList;
    const visNodes = parts.visNodes;
    applyStageExtent(parts);
    /* 绘制在组之上、节点之下：不挡节点，仍可点选编辑 */
    for (const g of parts.groups) {
      stage.appendChild(groupElement(g));
    }
    for (const m of markList) {
      /* 壳层内标注由 fillSuperShellViewport 挂载 */
      if (
        markParentSuperId(m) &&
        nodeIsNestedInOpenSuper({ parentSuperId: markParentSuperId(m) })
      )
        continue;
      stage.appendChild(markElement(m));
    }
    const tops = parts.tops;
    const openSupers = parts.openSupers;
    for (const n of tops) mountNodeEl(stage, n);
    for (const n of openSupers) mountNodeEl(stage, n);
    /* 这一版 DOM 对应的签名：下一次重绘据此判断能不能整颗复用 */
    S._renderSig = sig;
    applyTransform();
    updateGroupFrames();
    /* 展开节点层：DOM 就绪后再按实测原点校正内侧端子 */
    for (const n of openSupers) {
      const nel = stage.querySelector('.wf-node[data-nid="' + n.id + '"]');
      if (nel) refreshPorts(nel, n);
    }
    const sfHost = nodeById(currentSuperFocus());
    updateWires();
    /* 下一帧再校正一次端子 Y（舞台高度此时才稳定） */
    if (openSupers.length || (sfHost && sfHost.kind === "super")) {
      requestAnimationFrame(() => {
        for (const n of openSupers) {
          if (!superIsOpenShell(n)) continue;
          const nel = document.querySelector(
            '.wf-node[data-nid="' + n.id + '"]',
          );
          if (nel) refreshPorts(nel, n);
        }
        refreshSuperFocusPortLayout();
        updateWires();
      });
    }
    afterCanvasRender();
    /* 智能任务节点：只读会话历史自动滚动到底部 */
    for (const n of S.wf.nodes)
      if (n.kind === "agent_task") scrollAgentConv(n);
    /* 输出节点：节点高度随输出内容自动增高，避免输出被裁剪出节点框。
       运行中的 dsh 任务（liveDsh 输出面板）也随流式输出/工具轨迹增高 */
    for (const n of S.wf.nodes) {
      if (
        n.kind === "proc_text" ||
        n.kind === "proc_image" ||
        n.kind === "proc_video" ||
        n.kind === "proc_tts" ||
        n.kind === "agent_task"
      ) {
        const rr = selResult(n);
        const live = n.running && isDshTask(n);
        if (live || (rr && (rr.output || rr.batchOutputs || rr.error)))
          autoFitOutputHeight(n);
      }
    }
    syncGroupBtns();
    if (S.sidebarOpen) renderSidebar();
    /* 浏览态节点刚被点选 → 表单已换成编辑态，把光标落回主输入框末尾 */
    applyFocusFormAfterRender();
    /* 本次重建前有人正在输入 → 原位恢复焦点、光标与选区（锚点没了就正常失焦）。
       Markdown 编辑面握着焦点时不回填：那是用户刚在编辑框里打字，把焦点挪回舞台
       就等于保存路径把光标抢走（本次需求的反面）。 */
    if (fieldFocus && !markdownEditSurfaceFocused()) restoreCanvasFieldFocus(fieldFocus);
  } finally {
    S._ignoreMarkBlurFlush = false;
    S._renderingCanvas = false;
    S._resumeCanvasFocus = false;
    /* 层视角的「居中」要等这一帧的 DOM 与尺寸都就位（applyWfView 那会儿画布还没量过），
       所以在这里补一刀：本次绘制画的是哪一层，就叫这一层自己取景。 */
    if (S._pendingLayerCenter) {
      S._pendingLayerCenter = false;
      if (typeof restoreLevelView === "function") restoreLevelView(S.wf);
      else if (typeof centerLayerView === "function") centerLayerView();
    }
    /* 端子层 + 面包屑：放在 finally 里，任何一条退出路径（推迟 / 异常 / 正常）之后
       它们都跟真实焦点一致 —— 见 syncLayerChrome 的注释。 */
    syncLayerChrome();
    if (S._deferCanvasForMarkEdit && !isMarkTextEditing()) {
      S._deferCanvasForMarkEdit = false;
      setTimeout(() => {
        if (!S._renderingCanvas && !isMarkTextEditing()) renderCanvas();
      }, 0);
    }
    /* 焦点守卫闸：被推迟的那一拍由「编辑结束」来补 —— 失焦 / 组合结束时会调 */
  }
}

/* 更新连线路径。touchIds 若传入 Set，则只重算与这些节点相关的线（拖节点时大幅减少开销）。
   平移/缩放画布时不要调用：连线在 #stage 内，随 CSS transform 一起移动。 */
function updateWires(touchIds) {
  const svg = $("#wfSvg");
  if (!svg || !S.wf) return;
  const filter =
    touchIds && typeof touchIds.has === "function" && touchIds.size
      ? touchIds
      : null;
  /* 关系线（UML 风格 · 直线 · 不参与数据流）在下方统一绘制：
     必须晚于节点层壳层内部连线刷新（同一个 .super-wires SVG，早画会被当成残留清掉） */
  for (const w of S.wf.wires) {
    if (w.rel) continue;
    /* 组线（w.grp）：起点是画布组框上的 □，不是节点 —— nodeById 取不到来源， */
    if (w.grp) {
      if (filter) {
        const g0 = typeof groupById === "function" ? groupById(w.grp) : null;
        const members = g0
          ? []
              .concat(Array.isArray(g0.nodeIds) ? g0.nodeIds : [])
              .concat(Array.isArray(g0.markIds) ? g0.markIds : [])
          : [];
        const touched =
          !g0 || filter.has(w.to) || members.some((id) => filter.has(id));
        if (!touched) continue;
      }
      const gTo = nodeById(w.to);
      const a0 = groupWireSourcePos(w);
      if (!a0 || !gTo || !nodeInCurrentScope(gTo)) continue;
      const id0 = "wire-" + w.id;
      let pg = document.getElementById(id0);
      if (!pg) {
        ensureWireRing(svg, null, id0 + "-r");
        pg = document.createElementNS(svgNS, "path");
        pg.id = id0;
        bindWirePathInteractions(pg, w);
        svg.appendChild(pg);
      } else {
        ensureWireRing(svg, pg, id0 + "-r");
      }
      const b0 = inPos(gTo, w.toIndex, null, null);
      pg.setAttribute("d", wirePathAB(a0.x, a0.y, b0.x, b0.y));
      applyWirePathClass(pg, w, null);
      continue;
    }
    /* 节点层组输出端子拖出的组线（w.sup）：来源是节点（层自己），端子在 9003 号哨兵位。
       几何同样单独走一支 —— 它的 Y 由 groupOutPortY 算，普通 outPos 不认这个号。 */
    if (isSuperGroupWire(w)) {
      if (filter && !filter.has(String(w.sup)) && !filter.has(w.to)) continue;
      const host = nodeById(w.sup);
      const sTo = nodeById(w.to);
      const a1 = groupWireSourcePos(w);
      if (!host || !a1 || !sTo || !nodeInCurrentScope(sTo)) continue;
      const id1 = "wire-" + w.id;
      let ps = document.getElementById(id1);
      if (!ps) {
        ensureWireRing(svg, null, id1 + "-r");
        ps = document.createElementNS(svgNS, "path");
        ps.id = id1;
        bindWirePathInteractions(ps, w);
        svg.appendChild(ps);
      } else {
        ensureWireRing(svg, ps, id1 + "-r");
      }
      const b1 = inPos(sTo, w.toIndex, null, null);
      ps.setAttribute("d", wirePathAB(a1.x, a1.y, b1.x, b1.y));
      applyWirePathClass(ps, w, null);
      continue;
    }
    /* 普通节点线：只重算与这批节点相关的线 */
    if (filter && !filter.has(w.from) && !filter.has(w.to)) continue;
    const from = nodeById(w.from),
      to = nodeById(w.to);
    if (!from || !to) continue;
    const sf = currentSuperFocus();
    const focusInner =
      !!(sf &&
        ((from.id === sf && nodeInCurrentScope(to)) ||
          (to.id === sf && nodeInCurrentScope(from))));
    if (!focusInner && (!nodeInCurrentScope(from) || !nodeInCurrentScope(to)))
      continue;
    /* Inner wires of an open super shell are drawn on the stage SVG. */
    if (wireOpenSuperHost(w, from, to)) {
      const stale = document.getElementById("wire-" + w.id);
      if (stale) stale.remove();
      const staleRing = document.getElementById("wire-" + w.id + "-r");
      if (staleRing) staleRing.remove();
      const staleBadge = document.getElementById("wire-" + w.id + "-badge");
      if (staleBadge) staleBadge.remove();
      continue;
    }
    /* 质检节点端口从 4 颗收到 3 颗（参考基准并入质检要求）：老图上 toIndex>=3 的线不再有对应端子。
       这条线不画（节点 body 会提示「旧图需重连」），但数据不删 —— 重接还是删掉由用户自己定。 */
    if (
      typeof isQaKindNode === "function" &&
      isQaKindNode(to) &&
      (Number(w.toIndex) || 0) >= inputCount(to)
    ) {
      const dead = document.getElementById("wire-" + w.id);
      if (dead) dead.remove();
      const deadRing = document.getElementById("wire-" + w.id + "-r");
      if (deadRing) deadRing.remove();
      const deadBadge = document.getElementById("wire-" + w.id + "-badge");
      if (deadBadge) deadBadge.remove();
      continue;
    }
    const id = "wire-" + w.id;
    let p = document.getElementById(id);
    if (!p) {
      ensureWireRing(svg, null, id + "-r");
      p = document.createElementNS(svgNS, "path");
      p.id = id;
      bindWirePathInteractions(p, w);
      svg.appendChild(p);
    } else {
      ensureWireRing(svg, p, id + "-r");
    }
    const dStr = wirePath(from, to, w.toIndex, w.fromIndex || 0, w);
    p.setAttribute("d", dStr);
    applyWirePathClass(p, w, from);
    const badgeId = id + "-badge";
    const badgeInfo =
      typeof window !== "undefined" &&
      window.MTBatch &&
      typeof window.MTBatch.batchWireBadgeInfo === "function"
        ? window.MTBatch.batchWireBadgeInfo(from, w.fromIndex || 0)
        : null;
    let badgeEl = document.getElementById(badgeId);
    if (badgeInfo && !w.rel) {
      const qm = /^M\s+([-\d.]+)\s+([-\d.]+)\s+Q\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)/.exec(dStr);
      if (qm) {
        const ax = Number(qm[1]), ay = Number(qm[2]), qx = Number(qm[3]), qy = Number(qm[4]), bx = Number(qm[5]), by = Number(qm[6]);
        const midX = 0.25 * ax + 0.5 * qx + 0.25 * bx;
        const midY = 0.25 * ay + 0.5 * qy + 0.25 * by;
        if (!badgeEl) {
          badgeEl = document.createElementNS(svgNS, "g");
          badgeEl.id = badgeId;
          const rect = document.createElementNS(svgNS, "rect");
          rect.setAttribute("class", "batch-wire-badge-bg");
          rect.setAttribute("rx", "7");
          rect.setAttribute("ry", "7");
          rect.setAttribute("height", "16");
          const txt = document.createElementNS(svgNS, "text");
          txt.setAttribute("class", "batch-wire-badge-txt");
          badgeEl.appendChild(rect);
          badgeEl.appendChild(txt);
          svg.appendChild(badgeEl);
        }
        badgeEl.setAttribute("class", "batch-wire-badge " + (badgeInfo.cls || ""));
        const rect = badgeEl.firstChild;
        const txt = badgeEl.lastChild;
        const bw = Math.max(24, String(badgeInfo.text || "").length * 7 + 10);
        rect.setAttribute("x", String(midX - bw / 2));
        rect.setAttribute("y", String(midY - 8));
        rect.setAttribute("width", String(bw));
        txt.setAttribute("x", String(midX));
        txt.setAttribute("y", String(midY));
        txt.textContent = badgeInfo.text;
      }
    } else if (badgeEl) {
      badgeEl.remove();
    }
  }
  /* ── 回收「数据里已经没有这条线」的旧 path */
  const liveWids = new Set();
  for (const w of S.wf.wires || []) if (w && w.id != null) liveWids.add(String(w.id));
  for (const el of svg.querySelectorAll('path[id^="wire-"]')) {
    const id = String(el.id || "");
    let wid = id.slice(5);
    if (wid.slice(-2) === "-r") wid = wid.slice(0, -2);
    if (!liveWids.has(wid)) el.remove();
  }
  for (const el of svg.querySelectorAll('g[id^="wire-"][id$="-badge"]')) {
    const id = String(el.id || "");
    const wid = id.slice(5, -6);
    if (!liveWids.has(wid)) el.remove();
  }
  let t = svg.querySelector("#wireTemp");
  if (!t) {
    ensureWireRing(svg, null, "wireTemp-r");
    t = document.createElementNS(svgNS, "path");
    t.id = "wireTemp";
    t.setAttribute("class", "fn-edge temp");
    svg.appendChild(t);
  }
  if (S.drag && S.drag.mode === "wire") {
    const from = nodeById(S.drag.fromId);
    const groupSrc = S.drag.fromGroup ? groupById(S.drag.fromGroup) : null;
    if (groupSrc) {
      const a = groupOutPos(groupSrc);
      const b = toStage(S.drag.mx, S.drag.my);
      t.setAttribute("d", wirePathAB(a.x, a.y, b.x, b.y));
      t.setAttribute("class", "fn-edge temp grp");
      t.style.display = "";
      syncRingFromCore(t);
    } else {
    const focusBridge =
      !!(S.drag.superInnerBridge && from && currentSuperFocus() === from.id);
    const shellInnerTemp =
      !!(S.drag.superInnerBridge && from && superIsOpenShell(from)) ||
      !!(from && nodeIsNestedInOpenSuper(from));
    if (shellInnerTemp) {
      t.style.display = "none";
      syncRingFromCore(t);
    } else if (from) {
      const a = focusBridge
        ? superFocusBridgePos(from, S.drag.fromIndex || 0)
        : S.drag.fromInput
          ? inPos(from, S.drag.fromIndex || 0, null, null)
          : outPos(from, S.drag.fromIndex || 0, null, null);
      const b = toStage(S.drag.mx, S.drag.my);
      t.setAttribute("d", wirePathAB(a.x, a.y, b.x, b.y));
      let tcls = "fn-edge temp";
      /* 节点层组输出端子拖出的临时线：与组线同色（落点也只认组输入端子） */
      if (isGroupOutPort(from, S.drag.fromIndex || 0)) tcls += " grp";
      else if (
        !S.drag.fromInput &&
        (isControlKind(from) ||
          (focusBridge &&
            from &&
            from.kind === "super" &&
            superInPortIsControl(from, S.drag.fromIndex || 0)))
      )
        tcls += " ctrl";
      else if (
        !S.drag.fromInput &&
        isImageWireFrom(from, S.drag.fromIndex || 0)
      )
        tcls += " img";
      t.setAttribute("class", tcls);
      t.style.display = "";
      syncRingFromCore(t);
    }
    }
  } else if (!filter) {
    t.style.display = "none";
    syncRingFromCore(t);
  }
  refreshAllSuperInnerWires(touchIds);
  refreshSuperFocusPortLayout();
  /* 关系线最后画：主画布 #wfSvg 与各展开壳层 .super-wires 同一套逻辑 */
  renderRelWiresPass(filter);
}

/* 该侧没有端子 → 不画「接线排」的凹陷分割线（.wf-node::before/::after 那道竖刻线）。 */
function syncPortSideClasses(el, node) {
  if (!el || !el.classList || !node) return;
  const openShell = superIsOpenShell(node);
  el.classList.toggle("no-in-ports", !openShell && inputCount(node) === 0);
  /* 节点层永远多一颗组输出端子（哨兵号 9003）：没有顺序输出端子时也别把接线排的
     竖刻线关掉 —— 那一侧确实有一颗端子 */
  el.classList.toggle(
    "no-out-ports",
    !openShell && outputCount(node) === 0 && node.kind !== "super",
  );
}

function refreshPorts(el, node) {
  const ic = inputCount(node);
  const oc = outputCount(node);
  const openShell = superIsOpenShell(node);
  syncPortSideClasses(el, node);
  /* 节点尺寸变化（resize 等）时同步 --nw/--nh：接线排背景锚定 */
  if (el && node) {
    const sz =
      typeof nodeVisualSize === "function"
        ? nodeVisualSize(node)
        : node.kind === "super"
          ? superDisplaySize(node)
          : { w: node.w, h: node.h };
    if (sz.w > 0) el.style.setProperty("--nw", sz.w + "px");
    if (sz.h > 0) el.style.setProperty("--nh", sz.h + "px");
  }
  if (!openShell) {
    el.querySelectorAll(":scope > .port.in").forEach((p, i) => {
      /* 「参数」端子用哨兵端子号，位置 = 现有输入端子之后那一颗（NParam.portY 同一处计算）；
         它不参与 0..ic-1 的顺序号，所以不能按 DOM 序去算 inPortY。 */
      if (p.classList.contains("np-port")) {
        p.style.top =
          ((typeof NParam === "object" && NParam && typeof NParam.portY === "function"
            ? NParam.portY(node)
            : inPortY(node, ic, ic)) - PORT_R) + "px";
        return;
      }
      /* 「组」输入端子：同样是哨兵端子号，位置由 groupInPortY 一处算（与连线几何同源） */
      if (p.classList.contains("grp-port")) {
        p.style.top = groupInPortY(node) - PORT_R + "px";
        return;
      }
      p.style.top = inPortY(node, i, ic) - PORT_R + "px";
    });
    el.querySelectorAll(":scope > .port.out:not(.grp-out)").forEach((p, i) => {
      p.style.top = outPortY(node, i, oc) - PORT_R + "px";
    });
    /* 节点层的组输出端子：位置同上由 groupOutPortY 一处算（哨兵号不进顺序号） */
    el.querySelectorAll(":scope > .port.out.grp-out").forEach((p) => {
      p.style.top = groupOutPortY(node) - PORT_R + "px";
    });
    return;
  }
  const stage = el.querySelector(".super-stage");
  if (!stage) return;
  stage.querySelectorAll(":scope > .super-inner-sink").forEach((p, i) => {
    p.style.top = superSinkLocalY(node, i) - PORT_R + "px";
  });
  stage.querySelectorAll(":scope > .super-inner-bridge").forEach((p, i) => {
    p.style.top = superBridgeLocalY(node, i) - PORT_R + "px";
  });
}

function statusOf(node) {
  const r = selResult(node);
  if (r && r.error) return { cls: "err", txt: "✕ " + r.error };
  if (node.running) {
    const n = attemptCount(node);
    const prog = n > 1 ? " " + (node.attemptsDone || 0) + "/" + n : "";
    return { cls: "run", txt: I18n.t("◉ 处理中") + prog + "…" };
  }
  if (r && r.batchOutputs && r.batchOutputs.length) {
    return {
      cls: "done",
      txt: I18n.t("✓ 批量 ") + r.batchOutputs.length + I18n.t(" 项 · ") + fmtTime(r.ranAt),
    };
  }
  if (r && r.ranAt) {
    const len =
      r.output && r.output.kind === "text"
        ? " · " + r.output.text.length + I18n.t(" 字符")
        : "";
    const att =
      attemptCount(node) > 1
        ? I18n.t("尝试 ") + (attemptIdx(node) + 1) + "/" + attemptCount(node) + " · "
        : "";
    return {
      cls: "done",
      txt: "✓ " + att + I18n.t("已处理 ") + fmtTime(r.ranAt) + len,
    };
  }
  if (node.kind === "agent_task")
    return { cls: "", txt: I18n.t("○ 未处理 · 点击 ▶ 描述任务并运行") };
  return { cls: "", txt: I18n.t("○ 未处理 · 点击 ▶ 基于提示词+输入处理") };
}

/* 泛用文件节点（input_any）菜单栏的「手动更改类型」四连图标按钮：文本 / 图像 / 音频 / */
function inputAnyConvertBar(node) {
  const wrap = document.createElement("span");
  wrap.className = "n-any-conv";
  wrap.title = I18n.t("手动更改类型：点击直接转换成对应的输入节点");
  const targets =
    typeof INPUT_ANY_TARGETS !== "undefined" && INPUT_ANY_TARGETS.length
      ? INPUT_ANY_TARGETS
      : [];
  for (const t of targets) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "n-play n-any-conv-btn";
    b.innerHTML =
      (typeof KIND_ICON_SVG !== "undefined" && KIND_ICON_SVG[t.kind]) || "";
    b.title = I18n.t("转换为") + I18n.t(t.label);
    b.setAttribute("aria-label", b.title);
    b.onclick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (typeof convertAnyNodeKind === "function") convertAnyNodeKind(node, t.kind);
      else toast(I18n.t("文件节点逻辑未就绪（app.js）"), "warn");
    };
    wrap.appendChild(b);
  }
  return wrap;
}

/* 预览按钮（proc_text / proc_image / 智能任务 共用）。
   原来这张排上还有个「API」按钮就地展开 .n-api-panel —— 设置已统一走头部 ⚙ 跳窗，
   这里只剩 ◈ 预览（查看运行时将发送的完整请求），保持原样。 */
function apiPreviewButtons(node) {
  const pv = document.createElement("button");
  pv.className = "n-play n-preview";
  pv.textContent = "◈";
  pv.title = I18n.t("预览：查看运行时将发送的完整请求");
  pv.onclick = (ev) => {
    ev.stopPropagation();
    previewNode(node);
  };
  return [pv];
}

/* 思考强度按钮（proc_text 文本模型）：无 / 低 / 中 / 高 / 最强，左键加一档、右键降一档，默认低 */
const EFFORT_LEVELS = ["off", "low", "medium", "high", "max"];
const EFFORT_LABELS = {
  off: "无",
  low: "低",
  medium: "中",
  high: "高",
  max: "最强",
};
function normalizeTextEffort(v) {
  const raw = String(v == null ? "" : v).trim().toLowerCase();
  if (raw === "无") return "off";
  if (raw === "none" || raw === "minimal") return "low";
  if (raw === "xhigh") return "high";
  return EFFORT_LEVELS.includes(raw) ? raw : "low";
}
function effortButtonEl(node) {
  const effortBtn = document.createElement("button");
  effortBtn.type = "button";
  const paintEffort = () => {
    const cur = normalizeTextEffort(node.effort);
    if (node.effort !== cur) node.effort = cur;
    effortBtn.className = "n-play n-effort on";
    effortBtn.textContent = I18n.t(EFFORT_LABELS[cur]);
    effortBtn.title =
      I18n.t("思考强度：当前「") +
      I18n.t(EFFORT_LABELS[cur]) +
      I18n.t("」· 左键加档 / 右键降档（无 / 低 / 中 / 高 / 最强）");
  };
  paintEffort();
  /* step：+1 = 左键升一档、-1 = 右键降一档（两头循环，与旧的左键循环一致） */
  const stepEffort = (step) => {
    const cur = normalizeTextEffort(node.effort);
    const i = EFFORT_LEVELS.indexOf(cur);
    const n = EFFORT_LEVELS.length;
    node.effort = EFFORT_LEVELS[(((i < 0 ? 0 : i) + step) % n + n) % n];
    pushHistory();
    scheduleSave();
    paintEffort();
    toast(I18n.t("思考强度 → ") + I18n.t(EFFORT_LABELS[node.effort]), "ok");
  };
  effortBtn.onclick = (ev) => {
    ev.stopPropagation();
    stepEffort(1);
  };
  effortBtn.oncontextmenu = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    stepEffort(-1);
  };
  return effortBtn;
}

/* ===== 节点层「文件夹」卡片：标题单行自适应缩字 ===== */
const SUPER_TITLE_MAX = 20;
const SUPER_TITLE_MIN = 9;
/**
 * 挂载后实测收缩标题字号（只缩不放大到 MAX 以上）：
 * 一次比例估算 + 少量保守回退，避免逐像素循环造成大图布局抖动。
 * 同时标记描述是否被截断（截断时 hover tooltip 才出内容）。
 */
function fitSuperFolderCard(el) {
  if (!el) return;
  const card = el.querySelector(":scope > .n-body > .super-folder");
  if (!card) return;
  const t = card.querySelector(".super-folder-title");
  if (t) {
    const avail = t.clientWidth;
    if (avail > 0) {
      t.style.fontSize = SUPER_TITLE_MAX + "px";
      const w = t.scrollWidth;
      if (w > avail) {
        let s = Math.max(
          SUPER_TITLE_MIN,
          Math.floor((SUPER_TITLE_MAX * avail) / w * 10) / 10,
        );
        t.style.fontSize = s + "px";
        for (let i = 0; i < 4 && s > SUPER_TITLE_MIN; i++) {
          if (t.scrollWidth <= avail) break;
          s = Math.max(SUPER_TITLE_MIN, Math.round(s * 0.93 * 10) / 10);
          t.style.fontSize = s + "px";
        }
      }
      t.classList.toggle("shrunk", t.scrollWidth > avail);
    }
  }
  const d = card.querySelector(".super-folder-desc");
  if (d) {
    const clipped = d.scrollHeight > d.clientHeight + 1;
    d.classList.toggle("clipped", clipped);
  }
}

/* ============ 开发节点折叠卡：「文件 N」按钮 + 核心文件列表面板 */
const _devFileExistsCache = new Map();

/* 本块要展示的核心文件（≤10 · 相对本块项目根）；顶层块恒为空 */
function devCoreFilesShown(node) {
  if (typeof devCoreFilesOf !== "function") return [];
  if (typeof devIsTopBlock === "function" && devIsTopBlock(node)) return [];
  const list = devCoreFilesOf(node);
  return Array.isArray(list) ? list : [];
}

/* 顶层（项目）块之外才显示「文件 N」按钮 */
function devCoreFilesButtonVisible(node) {
  if (!node || node.kind !== "super" || !node.dev || node.db) return false;
  return typeof devIsTopBlock === "function" ? !devIsTopBlock(node) : true;
}

function devFilesPanelOpen(node) {
  return !!(node && S.uiDevFiles === node.id);
}

/* 展开 / 收起：只记节点 id，重绘后由 nodeElement 复原面板 */
function toggleDevFilesPanel(node) {
  if (!node) return;
  S.uiDevFiles = S.uiDevFiles === node.id ? null : node.id;
  try {
    renderCanvas();
  } catch (_) {}
}

/* 一条路径的绝对形式（相对路径按本块 devPathOf 解析）；解不出 → "" */
function devCoreFileAbsOf(node, entry) {
  return typeof devCoreFileAbs === "function" ? devCoreFileAbs(node, entry) : "";
}

/* 异步存在性（结果缓存到模块级 Map；解不出绝对路径 → null = 不标记） */
async function devFileExistsCached(abs) {
  const key = String(abs || "");
  if (!key) return null;
  if (_devFileExistsCache.has(key)) return _devFileExistsCache.get(key);
  if (!window.api || !window.api.fileExists) return null;
  let ex = null;
  try {
    ex = !!(await window.api.fileExists(key));
  } catch (_) {
    ex = null;
  }
  if (ex !== null) _devFileExistsCache.set(key, ex);
  return ex;
}

/* 面板渲染后补「不存在」标记：只更新这批行，不整盘重绘 */
async function refreshDevFileFlags(host) {
  if (!host || !host.querySelectorAll) return;
  const rows = Array.prototype.slice.call(
    host.querySelectorAll("[data-dev-file]"),
  );
  for (const row of rows) {
    const abs = String(row.dataset.devFile || "");
    if (!abs) continue;
    const ex = await devFileExistsCached(abs);
    if (ex !== false || !row.isConnected) continue;
    const miss = row.querySelector(".miss");
    if (miss) miss.hidden = false;
    row.classList.add("missing");
  }
}

/* 点行：在资源管理器中定位该文件（解不出路径时与 openDevFileNode 同样给提示） */
function revealDevCoreFile(node, entry) {
  const abs = devCoreFileAbsOf(node, entry);
  if (!abs) {
    toast(
      I18n.t(
        "无法定位该文件：请先在顶层功能块设置项目根目录（devPath），核心文件才能解析成绝对路径",
      ),
      "warn",
    );
    return;
  }
  if (!window.api || !window.api.shellShowItem) {
    toast(I18n.t("无法打开路径"), "warn");
    return;
  }
  Promise.resolve()
    .then(() => window.api.shellShowItem(abs))
    .then((r) => {
      if (r && r.ok === false)
        toast(I18n.t("无法打开路径：") + (r.error || abs), "warn");
    })
    .catch((e) =>
      toast(I18n.t("无法打开路径：") + ((e && e.message) || abs), "warn"),
    );
}

/* 「打开项目根」：用本块（或最近祖先）的 devPath */
function openDevProjectRoot(node) {
  const root =
    typeof devPathOf === "function" ? String(devPathOf(node) || "").trim() : "";
  if (!root) {
    toast(
      I18n.t("尚未设置项目根目录（devPath）：请先在顶层功能块设置项目路径"),
      "warn",
    );
    return;
  }
  if (!window.api || !window.api.shellOpenPath) {
    toast(I18n.t("无法打开路径"), "warn");
    return;
  }
  Promise.resolve()
    .then(() => window.api.shellOpenPath(root))
    .then((r) => {
      if (r && r.ok === false)
        toast(I18n.t("无法打开路径：") + (r.error || root), "warn");
    })
    .catch((e) =>
      toast(I18n.t("无法打开路径：") + ((e && e.message) || root), "warn"),
    );
}

/* 本节点是否「最外层开发块」（菜单与头部按钮的唯一判定）：devPath 只在这一层设，
   往下靠就近继承 —— 所以只有它才给「设置项目文件夹」入口，内部子块给「子文件夹」。 */
function devTopBlockForProjectFolder(node) {
  return !!(
    node &&
    node.kind === "super" &&
    node.dev &&
    !node.db &&
    typeof devIsTopBlock === "function" &&
    devIsTopBlock(node)
  );
}

/* 「设置项目文件夹」：只给最外层开发块。写的是 node.devPath 一处，整棵子树跟着生效
   （devPathOf / devProjectRootOf 就近继承），因此这里不做路径改写、不动任何子节点。 */
function promptDevProjectFolder(node) {
  if (!devTopBlockForProjectFolder(node)) {
    toast(I18n.t("项目文件夹只能设在最外层开发节点上"), "warn");
    return;
  }
  const cur =
    typeof devPathOf === "function" ? String(devPathOf(node) || "").trim() : "";
  openOverlay(I18n.t("设置项目文件夹"), { persistent: true });
  const body = $("#ovBody");
  const hint = document.createElement("div");
  hint.className = "settings-hint";
  hint.textContent = I18n.t(
    "项目文件夹 = 本功能块的项目根（devPath）：开发 / 细化会话的代码搜索、核心文件列表与文件节点都相对它解析，内部子块就近继承，不必重复设置。",
  );
  body.appendChild(hint);
  const row = document.createElement("div");
  row.className = "n-field";
  row.appendChild(document.createTextNode(I18n.t("项目文件夹（绝对路径）")));
  const inp = document.createElement("input");
  inp.type = "text";
  inp.spellcheck = false;
  inp.placeholder = "E:\\dev\\tools\\my-project";
  inp.value = cur;
  /* 项目文件夹（devPath）**只读**：它是这张画布的项目根，开发 / 细化会话的工作区、
     核心文件解析都跟着它走；手打错一个字符，整块功能区的读写就全落空。
     目录一律走右侧「选择文件夹…」（系统窗口里可直接新建）；粘贴路径仍可用。 */
  const devGuard = workspaceReadOnlyGuard(inp);
  devGuard.hint(I18n.t("双击直选文件夹，Ctrl+V 粘贴路径"));
  row.appendChild(inp);
  const browse = document.createElement("button");
  browse.type = "button";
  browse.className = "mini";
  browse.textContent = I18n.t("选择文件夹…");
  browse.title = I18n.t("弹出系统文件夹窗口，选中后填入");
  const pickDevFolder = async () => {
    const r = await window.api
      .fileOpenDialog({ title: I18n.t("选择项目文件夹"), directory: true })
      .catch(() => null);
    const p = r && r.path ? String(r.path) : "";
    if (!p) return;
    inp.value = p;
    inp.focus();
  };
  browse.onclick = pickDevFolder;
  devGuard.browse(pickDevFolder);
  row.appendChild(browse);
  body.appendChild(row);
  const foot = $("#ovFoot");
  const clear = document.createElement("button");
  clear.className = "mini";
  clear.textContent = I18n.t("清除");
  clear.onclick = () => {
    inp.value = "";
    inp.focus();
  };
  const cancel = document.createElement("button");
  cancel.className = "mini";
  cancel.textContent = I18n.t("取消");
  cancel.onclick = closeOverlay;
  const ok = document.createElement("button");
  ok.className = "mini primary";
  ok.textContent = I18n.t("确定");
  ok.onclick = () => {
    const next = String(inp.value || "").trim();
    pushHistory();
    node.devPath = next;
    closeOverlay();
    scheduleSave(true);
    renderCanvas();
    toast(
      next
        ? I18n.t("项目文件夹已设为：") + next
        : I18n.t("已清除项目文件夹"),
      "ok",
    );
  };
  foot.appendChild(clear);
  foot.appendChild(cancel);
  foot.appendChild(ok);
  setTimeout(() => inp.focus(), 0);
}

/* 编辑核心文件：textarea 每行一个路径；「自动收集 / 清空」只改输入框，
   写入一律走 devCoreFilesSet（归一 + 记历史 + 落盘都在那一处） */
async function editDevCoreFiles(node) {
  if (!devCoreFilesButtonVisible(node)) return;
  if (typeof devCoreFilesSet !== "function") return;
  let text = devCoreFilesShown(node).join("\n");
  const maxN = typeof DEV_CORE_FILES_MAX === "number" ? DEV_CORE_FILES_MAX : 10;
  /* 自动收集 / 清空 = 重新弹出同一对话框（回填新内容），避免两套输入控件 */
  for (let guard = 0; guard < 24; guard++) {
    const src =
      typeof devCoreFilesSourceOf === "function"
        ? devCoreFilesSourceOf(node)
        : "";
    const root =
      typeof devPathOf === "function" ? String(devPathOf(node) || "").trim() : "";
    const res = await mtDialogForm({
      title: I18n.t("编辑核心文件列表") + " · " + String(node.title || ""),
      wide: true,
      rows: [
        [I18n.t("项目根目录"), root || I18n.t("（未设置）")],
        [
          I18n.t("当前来源"),
          src === "manual"
            ? I18n.t("手动 / 会话回写")
            : src === "auto"
              ? I18n.t("自动收集（尚未确认）")
              : I18n.t("（空）"),
        ],
      ],
      textarea: {
        label: I18n.t("核心文件（每行一个路径）"),
        rows: 9,
        value: text,
        placeholder: "renderer/app-canvas.js",
      },
      hint:
        I18n.t("最多 {n} 个 · 相对项目根或绝对路径都可", { n: maxN }) +
        " · " +
        I18n.t("「自动收集 / 清空」只改输入框，点「确定」才写入") +
        (root
          ? ""
          : " · " +
            I18n.t("未设置项目根目录：列表仍可保存，但要设置 devPath 才能定位文件")),
      actions: [
        { id: "cancel", label: I18n.t("取消") },
        { id: "auto", label: I18n.t("自动收集") },
        { id: "clear", label: I18n.t("清空") },
        { id: "ok", label: I18n.t("确定"), primary: true },
      ],
    });
    if (!res) return;
    if (res.action === "auto") {
      text =
        typeof devCoreFilesAutoOf === "function"
          ? devCoreFilesAutoOf(node).join("\n")
          : devCoreFilesShown(node).join("\n");
      continue;
    }
    if (res.action === "clear") {
      text = "";
      continue;
    }
    if (res.action !== "ok") return;
    const stats = {};
    const next = devCoreFilesSet(node, String(res.text || ""), stats);
    if (next === null) {
      toast(I18n.t("最外层（项目）开发节点不列举核心文件"), "warn");
      return;
    }
    S.uiDevFiles = node.id;
    try {
      renderCanvas();
    } catch (_) {}
    if (stats.dropped)
      toast(I18n.t("核心文件最多 {n} 个，多余部分已忽略", { n: maxN }), "warn");
    else
      toast(
        I18n.t("已保存核心文件列表：") + next.length + I18n.t(" 个"),
        "ok",
      );
    return;
  }
}

/* 面板里的一行：文件名 + 灰色相对路径 + （异步）不存在标记 */
function devFilesRowEl(node, entry) {
  const rel =
    typeof devCoreFileNormEntry === "function"
      ? devCoreFileNormEntry(entry)
      : String(entry || "");
  const abs = devCoreFileAbsOf(node, entry);
  const name =
    (typeof devCoreFileLabel === "function" ? devCoreFileLabel(entry) : "") ||
    rel ||
    String(entry || "");
  const row = document.createElement("div");
  row.className = "n-dev-file";
  row.dataset.devFile = abs || "";
  row.title = abs || rel || I18n.t("无法定位该文件");
  const nm = document.createElement("span");
  nm.className = "f";
  nm.textContent = name;
  row.appendChild(nm);
  if (rel && rel !== name) {
    const p = document.createElement("span");
    p.className = "p";
    p.textContent = rel;
    p.title = rel;
    row.appendChild(p);
  }
  const miss = document.createElement("span");
  miss.className = "miss";
  miss.textContent = I18n.t("不存在");
  miss.hidden = true;
  row.appendChild(miss);
  row.onclick = (ev) => {
    ev.stopPropagation();
    revealDevCoreFile(node, entry);
  };
  return row;
}

/* 展开态面板：头部（来源 + 编辑 + 打开项目根）+ 文件行列表 */
function devFilesPanelEl(node, list) {
  const wrap = document.createElement("div");
  wrap.className = "n-dev-files";
  const head = document.createElement("div");
  head.className = "n-dev-files-head";
  const cap = document.createElement("span");
  cap.className = "cap";
  const src =
    typeof devCoreFilesSourceOf === "function" ? devCoreFilesSourceOf(node) : "";
  cap.textContent =
    I18n.t("核心文件") +
    (src === "auto"
      ? " · " + I18n.t("自动收集 · 点「编辑」确认")
      : src === "manual"
        ? " · " + I18n.t("已确认")
        : "");
  cap.title = I18n.t(
    "本功能块最关键的源码文件（最多 {n} 个 · 相对项目根 · 由开发 / 细化会话回写或手工编辑，为空时自动收集）",
    { n: typeof DEV_CORE_FILES_MAX === "number" ? DEV_CORE_FILES_MAX : 10 },
  );
  head.appendChild(cap);
  const be = document.createElement("button");
  be.type = "button";
  be.className = "n-dev-files-edit";
  be.textContent = I18n.t("编辑");
  be.title = I18n.t(
    "编辑本功能块的核心文件（每行一个路径 · 可自动收集 / 清空 · 确认后写入节点）",
  );
  be.onclick = (ev) => {
    ev.stopPropagation();
    editDevCoreFiles(node);
  };
  head.appendChild(be);
  const br = document.createElement("button");
  br.type = "button";
  br.className = "n-dev-files-root";
  br.textContent = I18n.t("打开项目根");
  br.title = I18n.t("用系统默认方式打开本功能块所属项目的根目录（devPath）");
  br.onclick = (ev) => {
    ev.stopPropagation();
    openDevProjectRoot(node);
  };
  head.appendChild(br);
  wrap.appendChild(head);
  const listEl = document.createElement("div");
  listEl.className = "n-dev-files-list";
  if (!list || !list.length) {
    const e = document.createElement("div");
    e.className = "n-dev-files-empty";
    e.textContent = I18n.t(
      "暂无核心文件：点「编辑」逐行填写，或在开发 / 细化会话里回写 devFiles",
    );
    listEl.appendChild(e);
  } else {
    for (const entry of list) listEl.appendChild(devFilesRowEl(node, entry));
  }
  wrap.appendChild(listEl);
  refreshDevFileFlags(wrap);
  return wrap;
}

/* ═══════════════════════ 节点「设置」跳窗框架（统一入口 · 登记表 · 摘要行） */

/* 登记表：key（nodeSettingsFormKey 的返回值）→ def */
const NODE_SETTINGS_FORMS = {};

/* 当前打开的设置窗（运行期状态：不进画布快照、不进撤销历史） */
let _nodeSettingsDlg = null;

/* 登记一个设置表单（同键重复登记以最后一次为准，便于分文件覆写） */
function registerNodeSettingsForm(key, def) {
  if (!key || !def || typeof def.build !== "function") return;
  NODE_SETTINGS_FORMS[key] = def;
}

/* 表单归属键：kind + 变体 —— 工具壳与函数各一站（两者参数表语义相同但表单不同），
   save 认 save_text / save_image 旧别名；开发 / 数据库 / 普通节点层不接管
   （devPath / devModel / Tag / 子文件夹本来就是跳窗，别再叠一个入口）。 */
function nodeSettingsFormKey(node) {
  if (!node || !node.kind) return "";
  if (typeof isBatchContainerNode === "function" && isBatchContainerNode(node)) return "batch_loop";
  if (isFnToolNode(node)) return isToolNode(node) ? "tool" : "function";
  /* PDF 生成虽属保存族（配色与执行口径同 save），但设置项是「版面 + 路径」，
     与 save 的「按输入自定后缀」不是一套表单，故单独登记 */
  if (node.kind === "save_pdf") return "save_pdf";
  if (isSaveKind(node.kind)) return "save";
  if (node.kind === "super") return "";
  return String(node.kind);
}

/* 该节点的设置表单定义；未登记 = 本 kind 还没有跳窗（沿用原有呈现） */
function nodeSettingsFormFor(node) {
  const key = nodeSettingsFormKey(node);
  return (key && NODE_SETTINGS_FORMS[key]) || null;
}

/* def.show(node)：登记了表单但**这个节点本身**没得设（如 task 自带的固定起点 / 终点
   控制节点）→ 入口与摘要都不出现。判定异常一律当作显示，宁可多给一个入口。 */
function nodeSettingsFormVisible(node) {
  const def = nodeSettingsFormFor(node);
  if (!def) return null;
  if (typeof def.show === "function") {
    try {
      if (!def.show(node)) return null;
    } catch (_) {
      /* 判定失败按显示处理 */
    }
  }
  return def;
}

/* 字段标题行：文字 +（可选）「?」图标。 */
function nsFieldHead(labelText, opts) {
  const head = document.createElement("span");
  head.className = "nsf-cap";
  const cap = document.createElement("span");
  cap.className = "nsf-cap-t";
  cap.textContent = String(labelText || "");
  head.appendChild(cap);
  const tip = opts && (opts.tip || opts.title);
  if (tip) head.appendChild(nsQ(String(tip)));
  return head;
}

/* 「?」图标：优先用参数端子那份自绘浮层（settingsQ），缺席时退化成原生 title */
function nsQ(text) {
  if (typeof settingsQ === "function") return settingsQ(text);
  const s = document.createElement("span");
  s.className = "np-q";
  s.textContent = "?";
  s.title = String(text || "");
  s.setAttribute("data-np-tip", String(text || ""));
  return s;
}

/* 框架级控件 API：迁移已有面板按这份口径搬，别在表单里自拼样式 */
function makeNodeSettingsCtx(node, root) {
  const ctx = {
    node: node,
    root: root,
    /* 小节标题（占满整行）；opts.tip 有则在小节名右侧挂「?」（小节级说明） */
    section(text, opts) {
      const h = document.createElement("div");
      h.className = "settings-sec-title nsf-span";
      const cap = document.createElement("span");
      cap.textContent = String(text || "");
      h.appendChild(cap);
      h.style.cssText = "display:flex;align-items:center;gap:6px";
      const tip = opts && (opts.tip || opts.title);
      if (tip) h.appendChild(nsQ(String(tip)));
      ctx.root.appendChild(h);
      return h;
    },
    /* 说明文字（占满整行 · 淡灰）：只给**短句 / 状态**用；
       解释性的长句请挂到对应字段的 { tip } 或 ctx.q()，别铺在版面上。 */
    hint(text) {
      const d = document.createElement("div");
      d.className = "settings-hint nsf-span";
      d.style.lineHeight = "1.6";
      d.textContent = String(text || "");
      ctx.root.appendChild(d);
      return d;
    },
    /* 单独一枚「?」图标（给自建行 / 没有 label 的位置用） */
    q(text) {
      return nsQ(String(text || ""));
    },
    /* 给已经建好的字段（ctx.field / nsNumber / nsText / nsCheck 的返回值）补一枚
       「?」：挂在标题行末尾，不改字段布局。 */
    tip(fieldEl, text) {
      if (!fieldEl || !text) return fieldEl;
      let head = null;
      try {
        head = fieldEl.querySelector(".nsf-cap");
      } catch (_) {}
      if (!head) head = fieldEl;
      head.appendChild(nsQ(String(text)));
      return fieldEl;
    },
    /* 一个字段：标题 + 控件（复用 .n-field）；opts.span = true 占满整行；
       opts.tip / opts.title = 标题右侧「?」的说明全文 */
    field(labelText, control, opts) {
      opts = opts || {};
      const lab = document.createElement("label");
      lab.className = "n-field" + (opts.span ? " nsf-span" : "");
      lab.appendChild(nsFieldHead(labelText, opts));
      if (control) lab.appendChild(control);
      ctx.root.appendChild(lab);
      return lab;
    },
    /* 原样塞入元素（默认占满整行；两栏并排传 { half: true }） */
    append(el, opts) {
      if (!el) return el;
      if (!(opts && opts.half) && el.classList) el.classList.add("nsf-span");
      ctx.root.appendChild(el);
      return el;
    },
    /* 子表单：同一份字段构造挂到指定宿主里（折叠的「高级参数」、自建工作流区等
       需要自成一块的地方）。commit 仍走主 ctx，落盘口径不分叉。 */
    sub(host) {
      const c = makeNodeSettingsCtx(node, host || document.createElement("div"));
      c.commit = (o) => ctx.commit(o);
      c.parent = ctx;
      return c;
    },
    /* 控件写回 node 之后的统一收尾：落盘 + 按需（重画端子 / 重跑本表单）。
       设置项都是即时生效，所以默认只 scheduleSave，不整幅重绘。 */
    commit(opts) {
      opts = opts || {};
      /* 参数只能从「参数」端子来：用户一旦在设置窗改过任何一项，就以用户为准 ——
         顺手清掉旧版 Agent 写进节点的 npParams（它运行期压住这一窗的值，用户改不动）。 */
      if (node && Object.prototype.hasOwnProperty.call(node, "npParams")) delete node.npParams;
      if (opts.history) pushHistory();
      if (opts.clearDownstream && node) clearDownstream(node.id);
      scheduleSave();
      if (opts.rerender) renderCanvas();
      if (opts.rebuild) renderNodeSettingsForm();
    },
  };
  return ctx;
}

/* 打开某节点的设置跳窗（宽窗 · 需显式关闭） */
function openNodeSettingsDialog(node) {
  if (!node) return;
  const def = nodeSettingsFormVisible(node);
  if (!def) {
    toast(I18n.t("该节点无可设置项"), "warn");
    return;
  }
  let title = "";
  if (typeof def.title === "function") {
    try {
      title = String(def.title(node) || "");
    } catch (_) {
      title = "";
    }
  }
  if (!title) title = I18n.t("设置 · ") + (node.title || nodeKindLabel(node));
  openOverlay(title, { persistent: true });
  overlayKind = "nodeSettings";
  const box = document.querySelector("#overlay .overlay-box");
  if (box) box.classList.add("wide");
  const host = document.getElementById("ovBody");
  if (!host) return;
  host.innerHTML = "";
  const root = document.createElement("div");
  root.className = "node-settings-form";
  host.appendChild(root);
  _nodeSettingsDlg = {
    node: node,
    nodeId: node.id,
    wfId: S.wf ? S.wf.id : "",
    root: root,
    def: def,
  };
  renderNodeSettingsForm();
  const foot = document.getElementById("ovFoot");
  if (foot) {
    foot.innerHTML = "";
    const done = document.createElement("button");
    done.type = "button";
    done.className = "mini primary";
    done.textContent = I18n.t("完成并关闭");
    done.onclick = () => closeNodeSettingsDialog();
    foot.appendChild(done);
  }
}

/* 重跑当前窗口的表单（结构随 node 字段变了：参数增删 / 端子重排 / 变体切换） */
function renderNodeSettingsForm() {
  const d = _nodeSettingsDlg;
  if (!d || !d.root || !d.def) return;
  d.shape = nodeSettingsShapeSig(d.node, d.def);
  while (d.root.firstChild) d.root.removeChild(d.root.firstChild);
  const ctx = makeNodeSettingsCtx(d.node, d.root);
  try {
    d.def.build(ctx);
  } catch (err) {
    ctx.hint(I18n.t("设置表单渲染失败：") + String((err && err.message) || err));
  }
  /* 音频节点（保存音频 / 音乐生成 / 语音合成）：表单里补一只方角波形预览器，
     试听与节点 body 里那只同源同行为 */
  try {
    const media = isSaveNode(d.node)
      ? saveMediaKind(d.node)
      : /* FLUX 3 Image Klein / 图像超分辨率节点的产物是 PNG，不是音频：绝不能给它挂波形预览器 */
        d.node.kind === "flux3klein_gen" || d.node.kind === "qwenimage_gen" || d.node.kind === "krea2_gen" || d.node.kind === "mossimage_gen" || d.node.kind === "image_upscale"
        ? "image"
        : "audio";
    if (isSaveNode(d.node) || isMediaGenNode(d.node)) ensureNodeSettingsWave(d.node, d.root, media);
  } catch (_) {}
}

/* 表单「形状签名」：def.signature(node) 可选。有些设置项一改，整张表单的结构就变 */
function nodeSettingsShapeSig(node, def) {
  if (!def || typeof def.signature !== "function") return "";
  try {
    return String(def.signature(node) || "");
  } catch (_) {
    return "";
  }
}

function syncNodeSettingsDialogShape() {
  const d = _nodeSettingsDlg;
  if (!d || !d.def) return;
  const sig = nodeSettingsShapeSig(d.node, d.def);
  if (sig === d.shape) return;
  renderNodeSettingsForm();
}

/* 关闭设置窗：设置都即时写回了，这里只落盘 + 让 body 摘要行重画。 */
function closeNodeSettingsDialog(opts) {
  opts = opts || {};
  const d = _nodeSettingsDlg;
  _nodeSettingsDlg = null;
  if (!d) return false;
  const ov = document.getElementById("overlay");
  if (!ov || ov.style.display !== "flex" || overlayKind !== "nodeSettings")
    return true;
  if (!opts.skipSave) scheduleSave(true);
  if (!opts.silentRerender) {
    try {
      renderCanvas();
    } catch (_) {}
  }
  closeOverlay();
  return true;
}

/* 设置窗当前归属的节点 id（"" = 没开）；供切画布 / 删节点 / 撤销链路收尾判定 */
function nodeSettingsDialogNodeId() {
  return _nodeSettingsDlg ? _nodeSettingsDlg.nodeId : "";
}

/* 蒙层已经被关掉（closeOverlay）或被别的弹窗抢占时作废绑定：只清引用，不落盘不重绘。
   设置项都是即时写回的，没什么可补救；不清引用则后续 stale 判定会误报「窗口还开着」。 */
function discardNodeSettingsDialog() {
  _nodeSettingsDlg = null;
}

/* 节点集合刚被整体替换（撤销 / 重做 / 切画布）或删了某个节点之后的统一收口。 */
function closeNodeSettingsDialogIfStale(opts) {
  opts = opts || {};
  if (!nodeSettingsDialogNodeId()) return false;
  const d = _nodeSettingsDlg;
  const nodes = (S.wf && Array.isArray(S.wf.nodes) && S.wf.nodes) || [];
  /* 窗里绑的就是画布上这个对象 → 什么都没变，绝不动它（正输入到一半也不能被重绘打断） */
  if (nodes.some((n) => n === d.node && n.id === d.nodeId)) return false;
  const stillThere = nodes.some((n) => n && n.id === d.nodeId);
  closeNodeSettingsDialog({
    silentRerender: !!opts.silentRerender,
    skipSave: !!opts.skipSave,
  });
  /* 只是被撤销/重做换掉对象 → 安静关掉；节点真没了 → 明确告诉用户为什么窗不见了 */
  if (!opts.quiet && !stillThere)
    toast(I18n.t("该节点已不在当前画布，设置窗口已关闭"), "warn");
  return true;
}

/* 一行只读摘要文本（未登记 / 未给 summary → 空串，由调用方决定占位） */
function nodeSettingsSummaryText(node) {
  const def = nodeSettingsFormVisible(node);
  if (!def || typeof def.summary !== "function") return "";
  try {
    return String(def.summary(node) || "");
  } catch (_) {
    return "";
  }
}

/* ⚙ 设置按钮：头部按钮排与 body 摘要行共用同一份构造。
   挂在头部 → 浏览态（未选中）也照常可点，它属于菜单栏而非 body。 */
function nodeSettingsGearButton(node, opts) {
  opts = opts || {};
  const b = document.createElement("button");
  b.type = "button";
  b.className =
    "n-play n-api-toggle n-settings-btn" + (opts.cls ? " " + opts.cls : "");
  b.textContent = opts.label || "⚙";
  b.title = opts.title || I18n.t("设置（点击打开设置窗口修改参数）");
  b.onclick = (ev) => {
    ev.stopPropagation();
    openNodeSettingsDialog(node);
  };
  return b;
}

/* body 摘要行：一行只读文本 + ⚙（＋可选动作按钮）。 */
function appendNodeSettingsSummary(node, body, opts) {
  opts = opts || {};
  const slots = Array.isArray(opts.slots) ? opts.slots : null;
  if (opts.text == null && !slots && !nodeSettingsFormVisible(node)) return null;
  const row = document.createElement("div");
  row.className = "n-setsum" + (opts.cls ? " " + opts.cls : "");
  const txt = document.createElement("span");
  txt.className = "n-setsum-txt";
  if (opts.id) txt.id = String(opts.id);
  if (slots) {
    slots.forEach((s, i) => {
      if (i) txt.appendChild(document.createTextNode(" · "));
      if (s && s.label) {
        const l = document.createElement("span");
        l.className = "n-setsum-lab";
        l.textContent = String(s.label) + " ";
        txt.appendChild(l);
      }
      const v = document.createElement("span");
      v.className = "n-setsum-val";
      if (s && s.id) v.id = String(s.id);
      v.textContent = String((s && s.value) == null ? "" : s.value);
      if (s && s.title) v.title = String(s.title);
      txt.appendChild(v);
    });
    if (!slots.length) txt.textContent = I18n.t("（无设置项）");
  } else {
    const s = opts.text != null ? String(opts.text) : nodeSettingsSummaryText(node);
    txt.textContent = s || I18n.t("（无设置项）");
  }
  txt.title = I18n.t("当前设置：") + txt.textContent + "\n" + I18n.t("点 ⚙ 在设置窗口中修改");
  row.appendChild(txt);
  if (opts.gear !== false)
    row.appendChild(nodeSettingsGearButton(node, { cls: "n-setsum-btn" }));
  if (Array.isArray(opts.actions))
    for (const a of opts.actions) if (a) row.appendChild(a);
  if (body) body.appendChild(row);
  return row;
}

/* ── 摘要 ⇄ 跳窗控件的共用回填通道 */

/* 跳窗控件 id：前缀 + 老 id 的基名 + 节点 id（与 body 摘要元素天然不同名，不撞 id） */
function nodeSettingsCtlId(base, nodeId) {
  return "nsf-" + base + "-" + nodeId;
}

/* 跳窗里那个控件（窗没开 / 不是这个节点 / 该字段没进窗 → null） */
function nodeSettingsCtlEl(node, base) {
  if (!node || !node.id || !base) return null;
  return document.getElementById(nodeSettingsCtlId(base, node.id));
}

/* 写一个设置的两面：body 只读摘要（按老 id 找）+ 打开中的跳窗控件。
   用户正在敲的那个控件绝不覆盖（否则打字会被回填吞掉）。
   ctlText：两面文本不同形时（摘要写「120s」而数字框只认「120」）单独给控件的值。 */
function syncNodeSettingsValue(node, base, text, ctlText) {
  if (!node || !node.id || !base) return;
  const s = String(text == null ? "" : text);
  const cs = ctlText == null ? s : String(ctlText);
  const sum = document.getElementById(base + "-" + node.id);
  if (sum) {
    if (sum.tagName === "INPUT" || sum.tagName === "TEXTAREA") {
      if (document.activeElement !== sum && sum.value !== s) sum.value = s;
    } else if (sum.textContent !== s) sum.textContent = s;
  }
  const ctl = nodeSettingsCtlEl(node, base);
  if (ctl && (ctl.tagName === "INPUT" || ctl.tagName === "TEXTAREA")) {
    if (document.activeElement !== ctl && ctl.value !== cs) ctl.value = cs;
  } else if (ctl && ctl.tagName === "SELECT") {
    if (document.activeElement !== ctl && ctl.value !== cs) ctl.value = cs;
  }
}

/* 读跳窗里控件的当前值（没开窗 → 空串）；用于「引擎起跑前把用户正在敲的值收进 node」 */
function readNodeSettingsCtl(node, base) {
  const ctl = nodeSettingsCtlEl(node, base);
  return ctl && "value" in ctl ? String(ctl.value) : "";
}

/* 节点「设置」跳窗里的音频预听：跳窗打开（每次重建表单）时补一只方角波形预览器 */
function ensureNodeSettingsWave(node, root, media) {
  if (!node || !node.id || media !== "audio") return;
  if (!root || typeof wavePreviewCreate !== "function") return;
  const id = "svaud-" + node.id;
  let el = document.getElementById(id);
  if (!el) {
    el = wavePreviewCreate(id);
    el.classList.add("nsf-span");
  } else if (el.parentElement !== root) {
    root.appendChild(el);
  }
  const cell =
    document.getElementById("mgpath-" + node.id) ||
    document.getElementById("svpath-" + node.id);
  if (cell && cell.parentElement === root) root.insertBefore(el, cell.nextSibling);
  if (el.dataset.path !== String(node.savedPath || "")) {
    const p = String(node.savedPath || "");
    if (p) el.dataset.path = p;
    else delete el.dataset.path;
    if (typeof wavePreviewSetSource === "function") wavePreviewSetSource(el, p, node.savedAt || "");
  }
}

/* 空表单：这个键不对应任何真实 kind（nodeSettingsFormKey 永不返回它），
   保留它是为了在没有真实登记时也能跑通「开窗 → 填表 → 收尾」这条链，
   同时给后续登记留一份字段契约范例。 */
registerNodeSettingsForm("__empty__", {
  title: (node) => I18n.t("设置 · ") + ((node && node.title) || ""),
  summary: () => "",
  build: (ctx) => {
    ctx.hint(I18n.t("该节点无可设置项。"));
  },
});

/* ═══════════════ 已迁移的表单 · API / 生成类节点（proc_text / proc_image / agent_task / */

/* 下拉：items 支持 "值" 或 ["值","标签"]（标签走 I18n）；现值不在表里时补一项保住原值 */
function nsSelect(ctx, labelText, items, cur, onChange, opts) {
  opts = opts || {};
  const el = document.createElement("select");
  if (opts.id) el.id = String(opts.id);
  let found = false;
  for (const item of items) {
    const v = Array.isArray(item) ? String(item[0]) : String(item);
    const t = Array.isArray(item) && item[1] != null ? String(item[1]) : v;
    const o = document.createElement("option");
    o.value = v;
    o.textContent = I18n.t(t);
    if (v === String(cur == null ? "" : cur)) {
      o.selected = true;
      found = true;
    }
    el.appendChild(o);
  }
  if (!found && cur != null && String(cur) !== "") {
    const o = document.createElement("option");
    o.value = String(cur);
    o.textContent = String(cur) + " " + I18n.t("（当前值）");
    o.selected = true;
    el.appendChild(o);
  }
  el.addEventListener("change", () => {
    onChange(el.value);
    ctx.commit(opts.commit);
  });
  return ctx.field(labelText, el, opts);
}

/* 数字：写回前按 min / max 夹一次（fallback = 空值兜底）；opts.live = 边打字边生效 */
function nsNumber(ctx, labelText, cur, opts, onChange) {
  opts = opts || {};
  const el = document.createElement("input");
  el.type = "number";
  if (opts.id) el.id = String(opts.id);
  if (opts.min != null) el.min = String(opts.min);
  if (opts.max != null) el.max = String(opts.max);
  if (opts.step != null) el.step = String(opts.step);
  el.value = String(cur);
  const fb = opts.fallback != null ? Number(opts.fallback) : opts.min != null ? Number(opts.min) : 0;
  const apply = (fromChange) => {
    let v = Number(el.value);
    if (!isFinite(v)) {
      /* 边打字遇到空框 / 半截数字：不写回也不夹值，免得把用户正在敲的内容吞掉 */
      if (!fromChange) return;
      v = fb;
    }
    if (opts.min != null) v = Math.max(Number(opts.min), v);
    if (opts.max != null) v = Math.min(Number(opts.max), v);
    /* 只有 change（失焦 / 回车）才把夹完的值回写进框，与老 body 的数字格同一口径 */
    if (fromChange) el.value = String(v);
    onChange(v);
    ctx.commit(opts.commit);
  };
  el.addEventListener("change", () => apply(true));
  if (opts.live) el.addEventListener("input", () => apply(false));
  return ctx.field(labelText, el, opts);
}

/* 勾选框：一行「勾选框 + 标题 + ?」；默认占半栏（一列两个） */
function nsCheck(ctx, labelText, checked, onChange, opts) {
  opts = opts || {};
  const lab = document.createElement("label");
  lab.className = "n-field nsf-check";
  const cb = document.createElement("input");
  cb.type = "checkbox";
  cb.checked = !!checked;
  cb.addEventListener("change", () => {
    onChange(!!cb.checked);
    ctx.commit(opts.commit);
  });
  lab.appendChild(cb);
  lab.appendChild(nsFieldHead(labelText, opts));
  ctx.root.appendChild(lab);
  return lab;
}

/* 资产锚定（缺口文档 P0-2 / G3 规则 2）：proc_image / video_gen 共用的一小块。
   requireAsset 开着 = 运行前必须用工程 manifest.json 校验 assetRefs（app-manifest.js 的
   mfAssetGate），纯文本直出直接拒跑；关着 = 老行为。节点字段：requireAsset / assetRefs。 */
function nsAssetGateFields(ctx, node) {
  if (!node) return;
  nsCheck(
    ctx,
    I18n.t("必须引用资产（requireAsset）"),
    !!node.requireAsset,
    (v) => {
      node.requireAsset = !!v;
    },
    {
      span: true,
      tip: I18n.t(
        "开启后本节点必须先声明资产引用（形如 char_lin@3），运行前对照工程根 manifest.json 校验：引用不存在 / rev 过期 / 一条都没有（纯文本直出）都会拒跑并点名缺哪一项。工程里还没有 manifest.json 时先让 Agent 调 mtnode_manifest 的 init。",
      ),
    },
  );
  nsText(
    ctx,
    I18n.t("资产引用（assetRefs · id@rev，逗号分隔）"),
    (typeof mfRefsOf === "function" ? mfRefsOf(node) : Array.isArray(node.assetRefs) ? node.assetRefs : []).join(", "),
    {
      span: true,
      placeholder: "char_lin@3, scene_cafe@1",
      normalize: (v) => {
        const list = String(v || "")
          .split(/[,，\s]+/)
          .map((x) => x.trim())
          .filter(Boolean);
        node.assetRefs = list;
        return list.join(", ");
      },
    },
    () => {},
  );
}

/* 文本框：opts.live = 边打字边写回 node（老 body 就是这个口径，路径类字段靠它）； */
function nsText(ctx, labelText, cur, opts, onChange) {
  opts = opts || {};
  const el = document.createElement("input");
  el.type = opts.type === "datetime-local" ? "datetime-local" : "text";
  if (opts.id) el.id = String(opts.id);
  if (opts.placeholder) el.placeholder = String(opts.placeholder);
  el.value = String(cur == null ? "" : cur);
  const norm = (v) =>
    typeof opts.normalize === "function" ? String(opts.normalize(v)) : String(v);
  el.addEventListener("change", () => {
    el.value = norm(el.value);
    onChange(el.value);
    ctx.commit(opts.commit);
  });
  if (opts.live)
    el.addEventListener("input", () => {
      onChange(el.value);
      if (opts.commitOn === "input") ctx.commit(opts.commit);
      else scheduleSave();
    });
  const lab = document.createElement("label");
  lab.className = "n-field" + (opts.span ? " nsf-span" : "");
  lab.appendChild(nsFieldHead(labelText, opts));
  if (Array.isArray(opts.actions) && opts.actions.length) {
    const box = document.createElement("span");
    box.className = "nsf-ctl";
    box.appendChild(el);
    for (const a of opts.actions) if (a) box.appendChild(a);
    lab.appendChild(box);
  } else {
    lab.appendChild(el);
  }
  ctx.root.appendChild(lab);
  return lab;
}

/* 天 / 时 / 分三格（定时器的间隔、延时、步间间隔）：控件本体沿用 app.js 的
   appendDurationFields（真源一份，不另写夹值口径），这里只负责挂进表单并收尾。
   opts.allowZero = 允许全 0（ sequencer 的「立即接续」）。 */
function nsDuration(ctx, labelText, sec, opts, onChange) {
  opts = opts || {};
  const host = document.createElement("div");
  host.className = "nsf-dur";
  appendDurationFields(
    host,
    sec,
    (next) => {
      onChange(next);
      ctx.commit(opts.commit || { history: true, rerender: true });
    },
    { allowZero: !!opts.allowZero },
  );
  if (labelText) {
    const lab = ctx.field(labelText, null, opts);
    lab.appendChild(host);
    return lab;
  }
  return ctx.append(host, opts);
}

/* 智能任务节点的「工作目录」（本轮从节点内那行 .agent-ws-row 搬进设置跳窗）： */
function agentTaskWsOf(node) {
  if (typeof dshWsOf === "function") return dshWsOf(node) || "";
  return (node && node.kind === "agent_task" ? node.workspace : node && node.agentWorkspace) || "";
}
function agentTaskWsSet(node, v) {
  if (typeof setDshWs === "function") return setDshWs(node, v);
  if (!node) return;
  if (node.kind === "agent_task") node.workspace = v;
  else node.agentWorkspace = v;
}
function nsAgentWorkspaceField(ctx, node) {
  ctx.section(I18n.t("工作目录"));
  const wfWs = wfWorkspace();
  const inp = document.createElement("input");
  inp.type = "text";
  const title = wfWs
    ? I18n.t("画布已设置统一工作目录,本节点只读继承")
    : I18n.t("智能能力可读写此目录下的文件；留空使用应用默认数据目录");
  /* 「浏览 / 打开」两枚按钮来自 app-db.js（本文件之后加载）：一律 typeof 取，
     缺席时（单测切片 / 极端加载顺序）只是少两枚按钮，表单不整张渲染失败。 */
  const browse =
    typeof workspaceBrowseButton === "function"
      ? workspaceBrowseButton(inp, (p) => {
          inp.value = p;
          if (!wfWs) agentTaskWsSet(node, p);
          ctx.commit();
        })
      : null;
  const open =
    typeof workspaceOpenButton === "function"
      ? workspaceOpenButton(() =>
          wfWs ? wfWs : inp.value || agentTaskWsOf(node),
        )
      : null;
  const lab = document.createElement("label");
  lab.className = "n-field nsf-span";
  lab.appendChild(nsFieldHead(I18n.t("工作目录"), { tip: title }));
  const box = document.createElement("span");
  box.className = "nsf-ctl";
  box.appendChild(inp);
  if (browse) box.appendChild(browse);
  if (open) box.appendChild(open);
  lab.appendChild(box);
  if (wfWs) {
    inp.readOnly = true;
    inp.value = wfWs;
  } else {
    inp.value = agentTaskWsOf(node);
    inp.placeholder = I18n.t("工作目录（可留空 = 应用数据目录）…");
    inp.addEventListener("change", () => {
      agentTaskWsSet(node, inp.value.trim());
      ctx.commit();
    });
  }
  ctx.root.appendChild(lab);
}

/* 服务商 / 模型：proc_text · remotion 要文本模型，proc_image 要图像生成模型。 */
function nsProviderModelFields(ctx, node) {
  const kind = modelKindForNode(node);
  const allProvs = S.config.providers || [];
  const relayVid =
    kind === "video" && typeof relayVideoPickerState === "function"
      ? relayVideoPickerState(S.config)
      : null;
  const hasKind = (p) => {
    if (kind === "video" && String((p && p.source) || "") === "mtnode-relay") {
      return !!relayVid;
    }
    /* 停用的服务商不进模型选择器（设置里仍可见、可编辑、可恢复） */
    return (
      !(typeof providerDisabled === "function" && providerDisabled(p)) &&
      (kind === "video"
        ? (typeof providerSupportsVideo === "function"
            ? providerSupportsVideo(S.config, p)
            : String((p && p.type) || "").toLowerCase().startsWith("video_"))
        : kind === "music"
          ? String((p && p.type) || "").toLowerCase().startsWith("music_")
          : kind === "tts"
            ? String((p && p.type) || "").toLowerCase().startsWith("tts_") ||
              (String((p && p.type) || "").toLowerCase().startsWith("video_") &&
                providerHasKind(S.config, p, "tts"))
            : providerHasKind(S.config, p, kind))
    );
  };
  const provs = allProvs.filter(hasKind);
  if (relayVid && !provs.some((p) => p && p.id === relayVid.prov.id)) {
    provs.push(relayVid.prov);
  }
  /* 节点已经绑着这家、而用户把它停用了：不能因为「收起来」就静默把节点改到别家 ——
     把当前这家（标「已停用」）留在表里回显，用户在设置里取消勾选后原样生效。 */
  const bound = allProvs.find((p) => p.id === node.providerId);
  const boundOff = !!(
    bound &&
    typeof providerDisabled === "function" &&
    providerDisabled(bound) &&
    !(kind === "video" && String((bound && bound.source) || "") === "mtnode-relay" && !relayVid) &&
    (kind === "video"
      ? (typeof providerSupportsVideo === "function"
          ? providerSupportsVideo(S.config, bound)
          : String((bound && bound.type) || "").toLowerCase().startsWith("video_"))
      : kind === "music"
        ? String((bound && bound.type) || "").toLowerCase().startsWith("music_")
        : kind === "tts"
          ? String((bound && bound.type) || "").toLowerCase().startsWith("tts_") ||
            (String((bound && bound.type) || "").toLowerCase().startsWith("video_") &&
              providerHasKind(S.config, bound, "tts"))
          : providerHasKind(S.config, bound, kind))
  );
  if (boundOff && !provs.some((p) => p.id === bound.id)) provs.unshift(bound);
  const switchedAway = !provs.some((p) => p.id === node.providerId);
  if (switchedAway) {
    /* 现服务商一个该形态的模型都没有（老画布 / 配置改过）：退回第一家可用服务商（优先非 0 余额），
       下面补一行提示说明原服务商为什么不在表里 —— 不静默换掉用户看不见。 */
    const firstUsable = provs.find((p) => !(relayVid && p.id === relayVid.prov.id && relayVid.zeroBalance));
    node.providerId = firstUsable ? firstUsable.id : (provs.length ? provs[0].id : "");
  }
  const provSel = document.createElement("select");
  {
    const o0 = document.createElement("option");
    o0.value = "";
    o0.textContent = I18n.t("（未选择服务商）");
    provSel.appendChild(o0);
    for (const p of provs) {
      const o = document.createElement("option");
      o.value = p.id;
      const isRelayZero = !!(relayVid && p.id === relayVid.prov.id && relayVid.zeroBalance);
      /* 状态后缀分两种叫法（已停用 / 余额不足 / 余额为 0）：与设置页角标同一口径 */
      const st = isRelayZero
        ? I18n.t("余额为 0（请充值）")
        : typeof providerStateText === "function" ? providerStateText(p) : "";
      const isMcpPlat =
        typeof isMcpVideoType === "function" && isMcpVideoType(String((p && p.type) || ""));
      o.textContent =
        p.name +
        (st
          ? " · " + st
          : kind === "image" && isMcpPlat
            ? " · " + I18n.t("MCP 平台")
            : providerKinds(S.config, p).length > 1
              ? " · " +
                I18n.t(
                  kind === "music"
                    ? "音乐模型"
                    : kind === "tts"
                      ? "语音模型"
                      : kind === "video"
                        ? "视频模型"
                        : kind === "image"
                          ? "图像模型"
                          : "文本模型",
                )
              : "");
      if (isRelayZero) {
        o.disabled = true;
        o.style.color = "var(--muted, #888)";
      }
      if (p.id === node.providerId) o.selected = true;
      provSel.appendChild(o);
    }
  }
  provSel.value = node.providerId;
  provSel.addEventListener("change", () => {
    node.providerId = provSel.value;
    const prov = provs.find((p) => p.id === node.providerId);
    const ms = modelsOfKind(S.config, prov, kind);
    node.model = ms.length ? ms[0] : "";
    /* 换服务商 = 模型表整个换掉：重画端子（外观色）+ 重建本表单 */
    ctx.commit({ history: true, rerender: true, rebuild: true });
  });
  ctx.field(I18n.t("服务商（自动读取全局 API 配置）"), provSel);
  if (boundOff && node.providerId === bound.id) {
    /* 停用 ≠ 删掉：说清它为什么标着「已停用」、怎么恢复 —— 节点本身没被改过。
       中转服务是另一种原因（余额不足），恢复动作不同，文案分开写。 */
    const relayOut =
      typeof providerRelayBlocked === "function" && providerRelayBlocked(bound);
    ctx.hint(
      I18n.t(
        relayOut
          ? "MTNode 余额不足：去「设置 · 提供商」充值，到账后本节点照原配置运行。"
          : "该服务商已被停用：不再出现在别处的模型选择里；设置 · 模型服务里取消「停用该服务商」即可恢复。本节点仍按原配置运行。",
      ),
    );
  }
  if (switchedAway) {
    /* 原服务商被换掉一定有原因，必须写出来：用户看到的服务商变了却不知道为什么，
       会以为画布被改坏了。这里说明「它没有该形态的模型」并指向设置页。 */
    ctx.hint(
      I18n.t("原服务商没有") +
        I18n.t(
          kind === "video"
            ? "视频模型"
            : kind === "tts"
              ? "语音生成模型"
              : kind === "image"
                ? "图像生成模型"
                : "文本模型",
        ) +
        I18n.t("，已切到可选的服务商；可在设置 · 模型服务里为它补模型或改模型类型。"),
    );
  }
  const prov = provs.find((p) => p.id === node.providerId);
  const isRelayVidSel = !!(prov && String(prov.source || "") === "mtnode-relay" && relayVid);
  const isRelayVidZero = !!(isRelayVidSel && relayVid.zeroBalance);
  const mod = document.createElement("select");
  {
    /* 只列该形态的模型；节点现存模型若不是这个形态（老画布 / 手工改过配置） */
    let models = modelsOfKind(S.config, prov, kind);
    if (!models.length && isRelayVidSel && Array.isArray(relayVid.models)) {
      models = relayVid.models.slice();
    }
    const cur = String(node.model || "").trim() || models[0] || "";
    if (cur && !models.includes(cur)) models.unshift(cur);
    if (!models.length) {
      const o = document.createElement("option");
      o.value = "";
      o.textContent = I18n.t("（无模型）");
      mod.appendChild(o);
    }
    const inProv = (m) =>
      !!(
        (prov && Array.isArray(prov.models) && prov.models.map(String).includes(String(m))) ||
        (isRelayVidSel && relayVid.models.map(String).includes(String(m)))
      );
    for (const m of models) {
      const o = document.createElement("option");
      o.value = m;
      o.textContent =
        m +
        (inProv(m)
          ? modelKindOf(S.config, prov && prov.id, m) === kind || isRelayVidSel
            ? ""
            : " " + I18n.t("（形态不符）")
          : " " + I18n.t("（本机不存在）"));
      if (isRelayVidZero) {
        o.disabled = true;
        o.style.color = "var(--muted, #888)";
      }
      mod.appendChild(o);
    }
    mod.value = cur;
    if (isRelayVidZero) mod.style.opacity = "0.65";
  }
  mod.addEventListener("change", () => {
    node.model = mod.value;
    ctx.commit(kind === "tts" || kind === "video" ? { history: true, rerender: true, rebuild: true } : { history: true });
  });
  ctx.field(
    I18n.t(
      kind === "video"
        ? "模型（视频生成）"
        : kind === "tts"
          ? "模型（语音生成）"
          : kind === "image"
            ? "模型（图像生成）"
            : "模型（文本）",
    ),
    mod,
  );
  if (isRelayVidZero) {
    ctx.hint(I18n.t("MTNode 余额为 0，请充值后再选择和使用该视频模型。"));
  }
}

/* 温度（proc_text / remotion） */
function nsTemperatureField(ctx, node) {
  nsNumber(
    ctx,
    I18n.t("温度 Temperature（0-2）"),
    node.temperature == null ? 0.7 : node.temperature,
    { min: 0, max: 2, step: 0.1, fallback: 0.7, live: true },
    (v) => {
      node.temperature = v;
    },
  );
}

/* 一行摘要：服务商 · 模型 ·（尺寸）·（温度）。解析不出可用模型时照实写「无模型」
   （本轮需求：模型不可见不再弹任何提示，改在节点头上一眼看清；判据同启动闸门）。 */
function nsApiSummary(node) {
  const parts = [];
  const p = ((S.config && S.config.providers) || []).find(
    (x) => x.id === node.providerId,
  );
  const mg =
    typeof nodeModelGate === "function" ? nodeModelGate(node) : { ok: true };
  if (!mg.ok) {
    /* 点名「原来那一份」本机没有的服务商 / 模型，用户才知道要改哪一个 */
    const stale =
      typeof nodeModelStaleLabel === "function" ? nodeModelStaleLabel(node) : "";
    parts.push(
      I18n.t("无模型") + (stale ? " · " + stale + I18n.t("（本机不存在）") : ""),
    );
  } else {
    parts.push((p && p.name) || I18n.t("（未选择服务商）"));
    if (
      node.kind === "proc_image" &&
      p &&
      typeof isMcpVideoType === "function" &&
      isMcpVideoType(String(p.type || ""))
    ) {
      parts.push(I18n.t("MCP 平台"));
    }
    if (node.model) parts.push(String(node.model));
  }
  if (node.kind === "proc_image") {
    parts.push(
      IMAGE_SIZES.includes(node.size) ? node.size : DEFAULT_IMAGE_SIZE,
    );
    /* 只报「显式设置过」的接口参数，默认档不占摘要行 */
    if (node.imgQuality) parts.push("Q=" + node.imgQuality);
    if (node.imgBackground)
      parts.push(
        node.imgBackground === "transparent"
          ? I18n.t("透明背景")
          : node.imgBackground,
      );
    if (node.maskOn) parts.push(I18n.t("蒙版重绘"));
  } else if (node.kind === "proc_video") {
    const dur = Number(node.videoDuration);
    parts.push(dur === -1 ? I18n.t("自动时长") : (dur || 5) + "s");
    if (node.videoResolution) parts.push(String(node.videoResolution));
    if (node.videoRatio) parts.push(String(node.videoRatio));
    parts.push(node.videoAudio === false ? I18n.t("无声") : I18n.t("有声"));
  } else if (node.kind === "proc_tts") {
    if (node.ttsVoice) parts.push(String(node.ttsVoice));
    if (node.ttsSpeed && Number(node.ttsSpeed) !== 1) parts.push(Number(node.ttsSpeed) + "x");
    if (node.ttsEmotion) parts.push(String(node.ttsEmotion));
    else if (node.ttsInstruction) parts.push(I18n.t("指令"));
    parts.push(String(node.ttsFormat || "mp3").toUpperCase());
    if (Number(node.ttsSampleRate) > 0) parts.push(Math.round(Number(node.ttsSampleRate) / 1000) + "kHz");
  } else if (node.kind === "suno_gen") {
    parts.push(node.sunoMode === "custom" ? I18n.t("自定义") : I18n.t("灵感"));
    if (node.sunoInstrumental) parts.push(I18n.t("纯音乐"));
    parts.push(String(node.sunoFormat || "mp3").toUpperCase());
  }
  if (node.temperature != null) parts.push("T=" + node.temperature);
  return parts.join(" · ");
}

/* 智能任务四件套：预设 / 供应商 / 模型 / 思考强度
   （档位真源仍是 app.js 的 AGENT_PRESETS，与「智能会话」同一张表） */
function nsAgentFields(ctx, node) {
  const catalog = S.providerCatalog || {
    deepseek: [
      { id: "deepseek-flash", name: "DeepSeek-V4.1-Flash", input: ["text", "image"] },
      { id: "deepseek-v4-pro", name: "DeepSeek-V4-Pro", input: ["text"] },
    ],
    piai: [],
  };
  const mtnode = mtnodePiProviders();
  const modelsFor = (prov) => {
    if (prov === "deepseek-official") {
      /* 仅显示已添加的模型:优先用配置的 DeepSeek 服务商模型,否则目录默认。
         dshProvider() 交出的 models 已过白 / 黑名单（且停用时它本身返回 null）。 */
      const dp = dshProvider();
      if (dp && Array.isArray(dp.models) && dp.models.length)
        return dp.models.map((m) => ({ id: String(m), name: "" }));
      return (catalog.deepseek || []).map((m) => ({ id: m.id, name: m.name }));
    }
    const mp = mtnode.find((x) => "mtnode_" + x.route === prov);
    return ((mp && mp.models) || []).map((id) => ({ id, name: "" }));
  };
  let curProv =
    String(node.provider || "").trim() ||
    agentRouteFromProviderId(node.providerId) ||
    preferredAgentProviderRoute();
  const ps = document.createElement("select");
  for (const p of AGENT_PRESETS) {
    const o = document.createElement("option");
    o.value = p.id;
    o.textContent = I18n.t(p.labelKey);
    if (p.hint) o.title = I18n.t(p.hint);
    ps.appendChild(o);
  }
  ps.value = node.preset || AGENT_PRESET_DEFAULT;
  ps.addEventListener("change", () => {
    node.preset = ps.value;
    ctx.commit();
  });
  ctx.field(I18n.t("预设（与智能会话一致）"), ps);
  const provSel = document.createElement("select");
  /* 这两个在块里算出来、块外收尾（「供应商」字段之后的提示行）还要用，所以在块外声明 */
  let dsOk = true;
  let boundOffProv = null;
  {
    /* 供应商用各自名称(DeepSeek 官方路由显示为配置的 DeepSeek 服务商名称)；
       官方路由对应的 DeepSeek 服务商被停用时，这条整体不列（mtnode_ 那些由
       mtnodePiProviders 过滤，停用的不会出现在这里） */
    const dp = dshProvider();
    dsOk =
      typeof deepseekRouteSelectable === "function"
        ? deepseekRouteSelectable(S.config)
        : true;
    /* 节点已经绑着这条路由、只是对应服务商被停用：留住它回显（标「已停用」），
       否则 syncAgentProviderRoute 会把节点悄悄改到别家 */
    const keepDs = dsOk || curProv === "deepseek-official";
    if (keepDs) {
      const o = document.createElement("option");
      o.value = "deepseek-official";
      o.textContent =
        ((dp && dp.name) || I18n.t("DeepSeek 官方")) +
        (dsOk ? "" : " · " + I18n.t("已停用"));
      provSel.appendChild(o);
    }
    for (const p of mtnode) {
      const o2 = document.createElement("option");
      o2.value = "mtnode_" + p.route;
      o2.textContent = p.name;
      provSel.appendChild(o2);
    }
    /* 节点绑着的那家被停用了（不在上面的表里）：补进来回显，别让节点被换掉。
       这里用 options 遍历判存在，不用 querySelector —— 与下面同一套做法 */
    const haveCur = [...provSel.options].some((o) => o.value === curProv);
    boundOffProv =
      curProv.indexOf("mtnode_") === 0 && !haveCur
        ? ((S.config.providers || []).find(
            (x) => "mtnode_" + x.id === curProv,
          ) || null)
        : null;
    if (
      boundOffProv &&
      typeof providerDisabled === "function" &&
      providerDisabled(boundOffProv)
    ) {
      const o3 = document.createElement("option");
      o3.value = curProv;
      o3.textContent =
        (boundOffProv.name || boundOffProv.id) +
        " · " +
        ((typeof providerStateText === "function"
          ? providerStateText(boundOffProv)
          : "") || I18n.t("已停用"));
      provSel.appendChild(o3);
    }
  }
  /* 仅显示已添加的供应商(DeepSeek 官方 + MTNode 服务商) */
  if (![...provSel.options].some((o) => o.value === curProv)) {
    curProv =
      agentRouteFromProviderId(node.providerId) ||
      preferredAgentProviderRoute();
  }
  provSel.value = curProv;
  provSel.addEventListener("change", () => {
    node.provider = provSel.value;
    node.vision = null; /* 更换供应商后重新评估视觉模型 */
    const first = modelsFor(provSel.value)[0];
    node.model = first ? first.id : "";
    ctx.commit({ history: true, rerender: true, rebuild: true });
  });
  ctx.field(I18n.t("供应商"), provSel);
  if ((!dsOk && curProv === "deepseek-official") || boundOffProv) {
    /* 停用 ≠ 删掉：节点没被改过，说清怎么恢复 */
    ctx.hint(
      I18n.t(
        "该服务商已被停用：不再出现在别处的模型选择里；设置 · 模型服务里取消「停用该服务商」即可恢复。本节点仍按原配置运行。",
      ),
    );
  }
  const mod = document.createElement("select");
  {
    const items = modelsFor(curProv);
    const cur = node.model || (items[0] && items[0].id) || "deepseek-flash";
    const list = items.slice();
    if (cur && !list.some((x) => x.id === cur)) list.unshift({ id: cur, name: "" });
    const vis = new Set(visionModelsForProvider(curProv).map((m) => m.id));
    for (const m of list) {
      const o = document.createElement("option");
      o.value = m.id;
      o.textContent = modelLabel(m, vis);
      mod.appendChild(o);
    }
    mod.value = cur;
  }
  mod.addEventListener("change", () => {
    node.model = mod.value;
    node.vision = null; /* 手动换模型后重新评估视觉模型 */
    ctx.commit({ history: true });
  });
  ctx.field(I18n.t("模型"), mod);
  /* 思考强度 = 会话同一张档位表（AGENT_EFFORT_UI_ORDER：无 / 轻 / 标准 / 强 / 最强）， */
  const eff = document.createElement("select");
  {
    const uiOrder =
      typeof AGENT_EFFORT_UI_ORDER !== "undefined" &&
      Array.isArray(AGENT_EFFORT_UI_ORDER)
        ? AGENT_EFFORT_UI_ORDER
        : ["off", "low", "high", "xhigh", "max"];
    const labels =
      typeof AGENT_EFFORT_LABELS === "object" && AGENT_EFFORT_LABELS
        ? AGENT_EFFORT_LABELS
        : { off: "无", low: "轻", high: "标准", xhigh: "强", max: "最强" };
    for (const v of uiOrder) {
      const o = document.createElement("option");
      o.value = v;
      o.textContent = I18n.t(labels[v] || v);
      eff.appendChild(o);
    }
  }
  /* 归一：词汇表内原样保留（含 off = 无）；旧档 none / 无 / 空 / 未知 → 标准 */
  eff.value =
    typeof normalizeAgentEffort === "function"
      ? normalizeAgentEffort(node.effort)
      : node.effort || "high";
  if (node.effort !== eff.value) node.effort = eff.value;
  eff.addEventListener("change", () => {
    node.effort = eff.value;
    ctx.commit();
  });
  ctx.field(I18n.t("思考强度"), eff, {
    tip: I18n.t("无 = 关闭思考（不下发思考预算）；档位越高思考越久、越贵。"),
  });
}

/* 一行摘要：预设 · 供应商 · 模型 · 思考档 */
function nsAgentSummary(node) {
  const parts = [];
  const preset = (AGENT_PRESETS || []).find(
    (x) => x.id === (node.preset || AGENT_PRESET_DEFAULT),
  );
  if (preset) parts.push(I18n.t(preset.labelKey));
  const route =
    String(node.provider || "").trim() ||
    agentRouteFromProviderId(node.providerId) ||
    preferredAgentProviderRoute();
  if (route === "deepseek-official") {
    const dp = dshProvider();
    parts.push((dp && dp.name) || I18n.t("DeepSeek 官方"));
  } else {
    const mp = (mtnodePiProviders() || []).find(
      (x) => "mtnode_" + x.route === route,
    );
    parts.push((mp && mp.name) || route);
  }
  if (node.model) parts.push(String(node.model));
  parts.push(
    typeof agentEffortLabelOf === "function"
      ? agentEffortLabelOf(node.effort)
      : I18n.t(
          (typeof AGENT_EFFORT_LABELS === "object" && AGENT_EFFORT_LABELS
            ? AGENT_EFFORT_LABELS
            : { off: "无", low: "轻", high: "标准", xhigh: "强", max: "最强" }
          )[node.effort] || "标准",
        ),
  );
  return parts.join(" · ");
}

registerNodeSettingsForm("proc_text", {
  gearTitle: () => I18n.t("服务商 / 模型 / 温度"),
  summary: nsApiSummary,
  build: (ctx) => {
    nsProviderModelFields(ctx, ctx.node);
    nsTemperatureField(ctx, ctx.node);
  },
});

registerNodeSettingsForm("proc_image", {
  gearTitle: () => I18n.t("服务商 / 模型 / 尺寸 / 质量 / 背景"),
  summary: nsApiSummary,
  build: (ctx) => {
    const node = ctx.node;
    nsProviderModelFields(ctx, node);
    const imgProv = ((S.config && S.config.providers) || []).find(
      (p) => p && p.id === node.providerId,
    );
    if (
      imgProv &&
      typeof isMcpVideoType === "function" &&
      isMcpVideoType(String(imgProv.type || ""))
    ) {
      ctx.hint(
        I18n.t(
          "MCP 平台模型（账号额度计费 · 经平台 MCP 异步出图，区别于纯 API 模型；尺寸将自动映射为平台支持的比例/分辨率，暂不支持 OpenAI 蒙版局部重绘与直出透明背景）",
        ),
      );
    }
    /* 尺寸表真源 IMAGE_SIZES（gpt-image-2-vip · auto 或 30 档） */
    const selS = document.createElement("select");
    for (const s of IMAGE_SIZES) {
      const o = document.createElement("option");
      o.value = s;
      /* 选项带比例：auto 原样，其余 "[4:3] 2048x1536" */
      o.textContent = typeof sizeAspectLabel === "function" ? sizeAspectLabel(s) : s;
      selS.appendChild(o);
    }
    selS.value = IMAGE_SIZES.includes(node.size)
      ? node.size
      : DEFAULT_IMAGE_SIZE;
    selS.addEventListener("change", () => {
      node.size = selS.value;
      ctx.commit();
    });
    ctx.field(
      I18n.t("尺寸 Size（gpt-image-2-vip · auto 或 30 档）"),
      selS,
    );
    /* ── gpt-image-2 直传参数：quality / background（见 OpenAI 兼容图像服务文档） */
    if (typeof normalizeImgParams === "function") normalizeImgParams(node);
    const selQ = document.createElement("select");
    for (const [v, label] of [
      ["", I18n.t("默认（不传 · 服务商按 auto）")],
      ["auto", "auto"],
      ["low", "low"],
      ["medium", "medium"],
      ["high", "high"],
      ["xhigh", "xhigh"],
      ["max", "max"],
    ]) {
      const o = document.createElement("option");
      o.value = v;
      o.textContent = label;
      selQ.appendChild(o);
    }
    selQ.value = node.imgQuality || "";
    selQ.addEventListener("change", () => {
      node.imgQuality = selQ.value;
      ctx.commit();
    });
    ctx.field(I18n.t("质量 Quality（low/medium/high/xhigh/max/auto）"), selQ);
    const selB = document.createElement("select");
    for (const [v, label] of [
      ["", I18n.t("默认（不传 · 服务商按 auto）")],
      ["auto", "auto"],
      ["opaque", I18n.t("不透明 opaque")],
      ["transparent", I18n.t("透明 transparent（直出 Alpha PNG）")],
    ]) {
      const o = document.createElement("option");
      o.value = v;
      o.textContent = label;
      selB.appendChild(o);
    }
    selB.value = node.imgBackground || "";
    selB.addEventListener("change", () => {
      node.imgBackground = selB.value;
      if (typeof normalizeImgParams === "function") normalizeImgParams(node);
      ctx.commit({ rerender: true });
    });
    ctx.field(I18n.t("背景 Background"), selB, {
      tip: I18n.t(
        "背景选「透明」时，运行会在提示词末尾自动补上「背景必须为真透明通道」的要求（接口直出 Alpha PNG）。注意编辑接口的透明是「重绘去背」，不是精确抠像。",
      ),
    });
    ctx.field(I18n.t("蒙版局部重绘"), null, {
      tip: I18n.t(
        "节点头部的蒙版小按钮，单击开 / 关（首次开启会打开蒙版编辑器），右键随时重新编辑。编辑器里用透明绿涂抹要重绘的区域，程序把它转成「透明=可编辑」的 Alpha 蒙版，与原图、提示词一起发给 gpt-image-2。",
      ),
    });
    ctx.section(I18n.t("资产锚定"));
    nsAssetGateFields(ctx, node);
  },
});

registerNodeSettingsForm("proc_video", {
  gearTitle: () => I18n.t("服务商 / 模型 / 时长 / 分辨率 / 比例 / 音频"),
  summary: nsApiSummary,
  build: (ctx) => {
    const node = ctx.node;
    nsProviderModelFields(ctx, node);
    let prov = ((S.config && S.config.providers) || []).find(
      (p) => p.id === node.providerId,
    );
    if (!prov && node.providerId === "mtnode-relay" && typeof relayVideoPickerState === "function") {
      const rv = relayVideoPickerState(S.config);
      if (rv && rv.prov) prov = rv.prov;
    }
    const pType = String((prov && prov.type) || "").trim();
    const isRelayProv = !!(prov && String(prov.source || "") === "mtnode-relay");
    const isHappyWan =
      typeof isHappywanLikeProvider === "function"
        ? isHappywanLikeProvider(S.config, prov, node.model)
        : pType === "video_happywan";
    let relayPriceEl = null;
    const updateRelayPriceUI = () => {
      if (!isRelayProv || !relayPriceEl) return;
      const q = typeof window.costRelayVideoQuote === "function"
        ? window.costRelayVideoQuote(prov, node.model, node.videoResolution || "720P", node.videoDuration == null ? 5 : node.videoDuration)
        : null;
      const m = (prov && prov.relay) || {};
      const totalYuan = Number(m.totalYuan != null ? m.totalYuan : m.balanceYuan) || 0;
      const coinTxt =
        typeof MtCoin !== "undefined" && MtCoin.balanceTextOfYuan
          ? MtCoin.balanceTextOfYuan(totalYuan)
          : String(Math.round(totalYuan / 0.02));
      if (q) {
        relayPriceEl.textContent =
          I18n.t("剩余鲸圆币") + " " + coinTxt + "（¥" + totalYuan.toFixed(2) + "）" +
          (m.blocked || q.insufficient ? " · " + I18n.t("余额不足") : "") +
          "\n" + I18n.t("分辨率单价：") + q.tierLine +
          "\n" + I18n.t("本次预计：") + q.estimateLine;
        relayPriceEl.style.whiteSpace = "pre-line";
      } else {
        relayPriceEl.textContent =
          I18n.t("剩余鲸圆币") + " " + coinTxt + "（¥" + totalYuan.toFixed(2) + "）" +
          (m.blocked ? " · " + I18n.t("余额不足") : "");
      }
      if (typeof selRes !== "undefined" && selRes && q) {
        Array.from(selRes.options).forEach((opt) => {
          opt.textContent = q.resOptionLabel(opt.value);
        });
      }
    };
    const isKlingMcp = pType === "video_kling_mcp";
    const isMcpPlatform =
      pType === "video_libtv_mcp" ||
      pType === "video_runninghub_mcp" ||
      pType === "video_vidu_mcp" ||
      pType === "video_jimeng_mcp" ||
      pType === "video_tapnow_mcp" ||
      pType === "video_updream_mcp";
    const isMagi2 = pType === "video_magi2";

    /* 素材角色模式 */
    const selMode = document.createElement("select");
    for (const [v, label] of [
      ["auto", I18n.t("自动判断（按连线数量与类型）")],
      ["reference", I18n.t("多参考素材（图像 / 视频 / 音频联合参考）")],
      ["first_last", I18n.t("首尾帧控制（固定首帧 / 尾帧图像端子）")],
    ]) {
      const o = document.createElement("option");
      o.value = v;
      o.textContent = label;
      selMode.appendChild(o);
    }
    selMode.value = node.videoMediaMode || "auto";
    selMode.addEventListener("change", () => {
      const prevMode = node.videoMediaMode || "auto";
      if (selMode.value === prevMode) return;
      if (typeof pushHistory === "function") pushHistory();
      node.videoMediaMode = selMode.value;
      const dropped =
        typeof syncProcVideoModeWires === "function"
          ? syncProcVideoModeWires(node)
          : 0;
      if (dropped > 0 && typeof toast === "function") {
        toast(
          I18n.t("切换为首尾帧模式后已自动断开 {n} 条多余或非图像连线", {
            n: String(dropped),
          }),
          "warn",
        );
      }
      ctx.commit({ rerender: true, clearDownstream: true });
    });
    ctx.field(I18n.t("素材作用模式（不可混用首尾帧与多参考）"), selMode, {
      span: true,
    });

    /* 时长 duration */
    const durInp = document.createElement("input");
    durInp.type = "number";
    durInp.min = isMagi2 ? "4" : "-1";
    durInp.max = isMagi2 ? "30" : "45";
    durInp.step = "1";
    durInp.value = String(node.videoDuration == null ? 5 : node.videoDuration);
    durInp.addEventListener("change", () => {
      const v = Number(durInp.value);
      node.videoDuration = isFinite(v) ? Math.round(v) : 5;
      durInp.value = String(node.videoDuration);
      updateRelayPriceUI();
      ctx.commit();
    });
    ctx.field(
      I18n.t(
        isMagi2
          ? "视频时长（秒 · MAGI-2 为 4–30）"
          : isHappyWan
            ? "视频时长（秒 · HappyWan 为 -1 自动或 2–45）"
            : isKlingMcp
              ? "视频时长（秒 · -1 为模型默认，可灵通常 3–45）"
              : "视频时长（秒 · -1 为自动）",
      ),
      durInp,
    );

    /* 分辨率 resolution */
    const selRes = document.createElement("select");
    for (const [v, label] of [
      ["480P", "480P"],
      ["720P", "720P"],
      ["1080P", "1080P"],
    ]) {
      const o = document.createElement("option");
      o.value = v;
      o.textContent = label;
      selRes.appendChild(o);
    }
    selRes.value = node.videoResolution || "720P";
    selRes.addEventListener("change", () => {
      node.videoResolution = selRes.value;
      updateRelayPriceUI();
      ctx.commit();
    });
    ctx.field(
      I18n.t(isMagi2 ? "分辨率（MAGI-2 固定输出 1080p）" : "分辨率 Resolution"),
      selRes,
    );
    if (isMagi2) selRes.disabled = true;
    if (isRelayProv) {
      relayPriceEl = ctx.hint("");
      relayPriceEl.classList.add("n-relay-vid-price");
      relayPriceEl.style.cssText = "line-height:1.55;padding:6px 8px;border:1px solid var(--bd);border-radius:5px;background:var(--panel2);margin:2px 0 4px;";
      updateRelayPriceUI();
    }

    /* 宽高比 ratio */
    const selRatio = document.createElement("select");
    const ratios = isMagi2
      ? [
          ["16:9", "16:9"],
          ["9:16", "9:16"],
          ["1:1", "1:1"],
          ["4:3", "4:3"],
          ["3:4", "3:4"],
          ["21:9", "21:9"],
        ]
      : [
          ["adaptive", I18n.t("adaptive（跟随首帧/参考自适应）")],
          ["16:9", "16:9"],
          ["9:16", "9:16"],
          ["1:1", "1:1"],
          ["4:3", "4:3"],
          ["3:4", "3:4"],
          ["21:9", "21:9"],
        ];
    for (const [v, label] of ratios) {
      const o = document.createElement("option");
      o.value = v;
      o.textContent = label;
      selRatio.appendChild(o);
    }
    selRatio.value =
      isMagi2 && node.videoRatio === "adaptive"
        ? "16:9"
        : node.videoRatio || "16:9";
    selRatio.addEventListener("change", () => {
      node.videoRatio = selRatio.value;
      ctx.commit();
    });
    ctx.field(I18n.t("画幅比例 Ratio"), selRatio);

    /* 有声视频 */
    nsCheck(
      ctx,
      I18n.t("生成音频（有声视频 · 默认开启）"),
      node.videoAudio !== false,
      (v) => {
        node.videoAudio = !!v;
      },
      { span: true },
    );

    if (isHappyWan) {
      ctx.section(I18n.t("HappyWan 参数"));
      nsText(
        ctx,
        I18n.t("反向提示词 Negative Prompt"),
        node.negativePrompt || "",
        { span: true, placeholder: I18n.t("不希望出现在画面中的元素（可选）") },
        (v) => {
          node.negativePrompt = v;
        },
      );
      const selTask = document.createElement("select");
      for (const [v, label] of [
        ["auto", I18n.t("auto（自动识别）")],
        ["reference", I18n.t("reference（多参考生成）")],
        ["edit", I18n.t("edit（视频/图像编辑）")],
        ["extend", I18n.t("extend（视频续写）")],
      ]) {
        const o = document.createElement("option");
        o.value = v;
        o.textContent = label;
        selTask.appendChild(o);
      }
      selTask.value = node.videoTaskType || "auto";
      selTask.addEventListener("change", () => {
        node.videoTaskType = selTask.value;
        ctx.commit();
      });
      ctx.field(I18n.t("参考任务类型 reference_task_type"), selTask);

      const selShot = document.createElement("select");
      for (const [v, label] of [
        ["", I18n.t("默认（不传）")],
        ["single", I18n.t("single（单镜头）")],
        ["multi", I18n.t("multi（多镜头分镜）")],
      ]) {
        const o = document.createElement("option");
        o.value = v;
        o.textContent = label;
        selShot.appendChild(o);
      }
      selShot.value = node.videoShotType || "";
      selShot.addEventListener("change", () => {
        node.videoShotType = selShot.value;
        ctx.commit();
      });
      ctx.field(I18n.t("镜头类型 shot_type"), selShot);

      const selFmt = document.createElement("select");
      for (const v of ["mp4", "mov"]) {
        const o = document.createElement("option");
        o.value = v;
        o.textContent = v;
        selFmt.appendChild(o);
      }
      selFmt.value = node.videoOutputFormat || "mp4";
      selFmt.addEventListener("change", () => {
        node.videoOutputFormat = selFmt.value;
        ctx.commit();
      });
      ctx.field(I18n.t("输出封装格式 output_format"), selFmt);

      nsCheck(
        ctx,
        I18n.t("返回尾帧图 return_last_frame（自动下载并从端口 1 输出）"),
        !!node.videoReturnLastFrame,
        (v) => {
          node.videoReturnLastFrame = !!v;
        },
        { span: true },
      );
      nsCheck(
        ctx,
        I18n.t("添加 AI 水印 watermark"),
        !!node.videoWatermark,
        (v) => {
          node.videoWatermark = !!v;
        },
        { span: true },
      );

      /* 断点续联：应用意外退出后云端任务还在跑 —— 列任务、挑一条接着轮询并取回成片 */
      ctx.section(I18n.t("断点续联"), {
        tip: I18n.t(
          "应用意外退出后，云端任务仍在跑（task_id 可查 24 小时）：列出该账号最近的任务，选一条接着轮询并取回成片，不重新提交、不重复计费",
        ),
      });
      const resumeRow = document.createElement("div");
      resumeRow.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;align-items:center";
      const resumeBtn = document.createElement("button");
      resumeBtn.type = "button";
      resumeBtn.className = "btn";
      resumeBtn.textContent = I18n.t("断点续联…");
      resumeBtn.title = I18n.t("按账号列出最近 24 小时的 HappyWan 任务，挑一条接着轮询");
      resumeBtn.addEventListener("click", () => {
        if (typeof videoResumeDialog === "function") videoResumeDialog(node);
        else toast(I18n.t("视频执行模块未加载（renderer/app-nodes.js）"), "err");
      });
      resumeRow.appendChild(resumeBtn);
      ctx.append(resumeRow);
      ctx.hint(
        node.lastVideoTaskId
          ? I18n.t("上次记录的任务：") + String(node.lastVideoTaskId)
          : I18n.t("还没有记录过任务号（提交成功后会随进度记在这里）"),
      );
    } else if (isKlingMcp) {
      ctx.section(I18n.t("可灵 AI（MCP）参数"));
      const selKlingTool = document.createElement("select");
      for (const [v, label] of [
        ["auto", I18n.t("auto（按连线与模型能力自动选择）")],
        ["text_to_video", I18n.t("text_to_video（文生视频）")],
        ["image_to_video", I18n.t("image_to_video（图生视频 · 首尾帧）")],
        ["omni_ref_video", I18n.t("omni_ref_video（全能多模态参考 · 视频修改）")],
        ["motion_control", I18n.t("motion_control（动作控制）")],
      ]) {
        const o = document.createElement("option");
        o.value = v;
        o.textContent = label;
        selKlingTool.appendChild(o);
      }
      selKlingTool.value = node.videoKlingTool || "auto";
      selKlingTool.addEventListener("change", () => {
        node.videoKlingTool = selKlingTool.value;
        ctx.commit();
      });
      ctx.field(I18n.t("生成工具路由（MCP Tool）"), selKlingTool, { span: true });

      const selShot = document.createElement("select");
      for (const [v, label] of [
        ["", I18n.t("默认（不传）")],
        ["single", I18n.t("single（单镜头）")],
        ["multi", I18n.t("multi（多镜头分镜）")],
      ]) {
        const o = document.createElement("option");
        o.value = v;
        o.textContent = label;
        selShot.appendChild(o);
      }
      selShot.value = node.videoShotType || "";
      selShot.addEventListener("change", () => {
        node.videoShotType = selShot.value;
        ctx.commit();
      });
      ctx.field(I18n.t("镜头类型 prefer_multi_shots"), selShot);

      const selHdr = document.createElement("select");
      for (const [v, label] of [
        ["", I18n.t("默认（SDR）")],
        ["hdr", I18n.t("hdr（HDR 高动态范围，需模型支持）")],
      ]) {
        const o = document.createElement("option");
        o.value = v;
        o.textContent = label;
        selHdr.appendChild(o);
      }
      selHdr.value = node.videoHdr || "";
      selHdr.addEventListener("change", () => {
        node.videoHdr = selHdr.value;
        ctx.commit();
      });
      ctx.field(I18n.t("动态范围 HDR"), selHdr);

      nsCheck(
        ctx,
        I18n.t("保留参考视频原声 keepOriginalSound（开启时优先保留参考视频原声）"),
        !!node.videoKeepOriginalSound,
        (v) => {
          node.videoKeepOriginalSound = !!v;
        },
        { span: true },
      );

      nsText(
        ctx,
        I18n.t("反向提示词 Negative Prompt"),
        node.negativePrompt || "",
        { span: true, placeholder: I18n.t("不希望出现在画面中的元素（可选，仅支持模型发送）") },
        (v) => {
          node.negativePrompt = v;
        },
      );

      ctx.section(I18n.t("断点续联"), {
        tip: I18n.t(
          "应用意外退出后，云端任务仍在跑：列出本机记录的最近可灵任务或粘贴 generationId，选一条接着轮询并取回成片，不重新提交、不重复计费",
        ),
      });
      const resumeRow = document.createElement("div");
      resumeRow.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;align-items:center";
      const resumeBtn = document.createElement("button");
      resumeBtn.type = "button";
      resumeBtn.className = "btn";
      resumeBtn.textContent = I18n.t("断点续联…");
      resumeBtn.title = I18n.t("列出最近记录的可灵任务，或粘贴 generationId 接着轮询");
      resumeBtn.addEventListener("click", () => {
        if (typeof videoResumeDialog === "function") videoResumeDialog(node);
        else toast(I18n.t("视频执行模块未加载（renderer/app-nodes.js）"), "err");
      });
      resumeRow.appendChild(resumeBtn);
      ctx.append(resumeRow);
      ctx.hint(
        node.lastVideoTaskId
          ? I18n.t("上次记录的任务：") + String(node.lastVideoTaskId)
          : I18n.t("还没有记录过任务号（提交成功后会随进度记在这里）"),
      );
    } else if (isMcpPlatform) {
      ctx.section(I18n.t("平台参数"));
      nsText(
        ctx,
        I18n.t("反向提示词 Negative Prompt"),
        node.negativePrompt || "",
        { span: true, placeholder: I18n.t("不希望出现在画面中的元素（可选，仅支持模型发送）") },
        (v) => {
          node.negativePrompt = v;
        },
      );
      ctx.section(I18n.t("断点续联"), {
        tip: I18n.t(
          "应用意外退出后，云端任务仍在跑：列出本机记录的最近任务或粘贴任务 ID，选一条接着轮询并取回成片，不重新提交、不重复计费",
        ),
      });
      const resumeRow = document.createElement("div");
      resumeRow.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;align-items:center";
      const resumeBtn = document.createElement("button");
      resumeBtn.type = "button";
      resumeBtn.className = "btn";
      resumeBtn.textContent = I18n.t("断点续联…");
      resumeBtn.title = I18n.t("列出最近记录的视频任务，或粘贴任务 ID 接着轮询");
      resumeBtn.addEventListener("click", () => {
        if (typeof videoResumeDialog === "function") videoResumeDialog(node);
        else toast(I18n.t("视频执行模块未加载（renderer/app-nodes.js）"), "err");
      });
      resumeRow.appendChild(resumeBtn);
      ctx.append(resumeRow);
      ctx.hint(
        node.lastVideoTaskId
          ? I18n.t("上次记录的任务：") + String(node.lastVideoTaskId)
          : I18n.t("还没有记录过任务号（提交成功后会随进度记在这里）"),
      );
    } else if (isMagi2) {
      ctx.section(I18n.t("MAGI-2 参数"));
      nsCheck(
        ctx,
        I18n.t("提示词增强 enhancePrompt（原生 V2 模式生效）"),
        !!node.videoEnhancePrompt,
        (v) => {
          node.videoEnhancePrompt = !!v;
        },
        { span: true },
      );
      const seedInp = document.createElement("input");
      seedInp.type = "number";
      seedInp.min = "-1";
      seedInp.max = "4294967295";
      seedInp.step = "1";
      seedInp.value = String(node.videoSeed == null ? -1 : node.videoSeed);
      seedInp.addEventListener("change", () => {
        const v = Number(seedInp.value);
        node.videoSeed = isFinite(v) ? Math.round(v) : -1;
        seedInp.value = String(node.videoSeed);
        ctx.commit();
      });
      ctx.field(I18n.t("随机种子 Seed（-1 为随机）"), seedInp);
      ctx.hint(I18n.t("MAGI-2 首尾帧自动路由 Ark，本地素材自动上传。"));
    } else {
      ctx.section(I18n.t("通用 / 自定义视频参数"));
      nsText(
        ctx,
        I18n.t("反向提示词 Negative Prompt"),
        node.negativePrompt || "",
        { span: true, placeholder: I18n.t("不希望出现在画面中的元素（可选）") },
        (v) => {
          node.negativePrompt = v;
        },
      );
      const seedInp = document.createElement("input");
      seedInp.type = "number";
      seedInp.min = "-1";
      seedInp.max = "4294967295";
      seedInp.step = "1";
      seedInp.value = String(node.videoSeed == null ? -1 : node.videoSeed);
      seedInp.addEventListener("change", () => {
        const v = Number(seedInp.value);
        node.videoSeed = isFinite(v) ? Math.round(v) : -1;
        seedInp.value = String(node.videoSeed);
        ctx.commit();
      });
      ctx.field(I18n.t("随机种子 Seed（-1 为随机）"), seedInp);
      nsText(
        ctx,
        I18n.t("附加 JSON 参数（并入自定义视频请求体）"),
        node.videoExtraParams || "",
        { span: true, placeholder: '{"fps": 24, "motion": "medium"}' },
        (v) => {
          node.videoExtraParams = v;
        },
      );
    }

    ctx.section(I18n.t("资产锚定"));
    nsAssetGateFields(ctx, node);
  },
});

registerNodeSettingsForm("proc_tts", {
  gearTitle: () => I18n.t("服务商 / 模型 / 音色 / 语速 / 情绪 / 指令 / 采样率 / 格式"),
  summary: nsApiSummary,
  build: (ctx) => {
    const node = ctx.node;
    if (typeof mergeMissingDefaultTtsModels === "function" && S.config && Array.isArray(S.config.providers)) {
      let mergedAny = false;
      for (const p of S.config.providers) {
        if (mergeMissingDefaultTtsModels(p)) mergedAny = true;
      }
      if (mergedAny && typeof settingsSaved === "function") settingsSaved(0);
    }
    nsProviderModelFields(ctx, node);
    const prov = ((S.config && S.config.providers) || []).find((p) => p.id === node.providerId);
    const pType = String((prov && prov.type) || "").toLowerCase();
    const curModel = String(node.model || "").trim();
    const isVolc = pType === "tts_volc" || pType === "video_jimeng_mcp";
    const isSeedAudio = isVolc && /seed-audio/i.test(curModel);
    const isBailian = pType === "tts_bailian" || pType === "video_bailian_mcp";
    const isBailianNext = isBailian && /tts-next/i.test(curModel);
    const isMiniMax = pType === "tts_minimax" || pType === "tts_minimax_mcp" || pType === "video_minimax_mcp";
    const isTencent = pType === "tts_tencent";
    const isIflytek = pType === "tts_iflytek";
    const isStepfun = pType === "tts_stepfun";
    const isCustom = pType === "tts_custom" || !pType;
    const seedTask = isSeedAudio
      ? (["t2a", "reference", "separate", "dubbing"].includes(String(node.ttsAudioTask || "").toLowerCase())
          ? String(node.ttsAudioTask).toLowerCase()
          : (node.ttsRefVideo && !String(node.prompt || "").trim())
            ? "dubbing"
            : (node.ttsRefAudio || node.ttsRefAudios || node.ttsRefImage || node.ttsRefVideo)
              ? "reference"
              : "t2a")
      : "";
    const hideVoiceAndProsody = (isSeedAudio && (seedTask === "dubbing" || seedTask === "separate")) || isBailianNext;
    const supportsPitch = (isVolc || (isBailian && !isBailianNext) || isMiniMax || isIflytek) && !hideVoiceAndProsody;

    const pickLocalFile = async (title, exts) => {
      if (window.api && typeof window.api.fileOpenDialog === "function") {
        try {
          const r = await window.api.fileOpenDialog({
            title,
            filters: exts ? [{ name: title, extensions: exts }, { name: I18n.t("全部文件"), extensions: ["*"] }] : undefined,
          });
          if (r && r.path) return String(r.path);
        } catch {}
      }
      if (window.api && typeof window.api.mossTtsPickAudio === "function" && (!exts || exts.includes("wav") || exts.includes("mp3"))) {
        try {
          const r = await window.api.mossTtsPickAudio();
          if (r && r.ok && r.path) return String(r.path);
        } catch {}
      }
      return "";
    };

    const addSelectField = (label, val, options, onChange, opts) => {
      const sel = document.createElement("select");
      for (const [v, text] of options) {
        const o = document.createElement("option");
        o.value = String(v);
        o.textContent = text;
        sel.appendChild(o);
      }
      sel.value = options.some(([v]) => String(v) === String(val)) ? String(val) : String(options[0][0]);
      sel.addEventListener("change", () => {
        onChange(sel.value);
        ctx.commit(opts && opts.rebuild ? { history: true, rerender: !!(opts && opts.rerender), rebuild: true } : undefined);
      });
      ctx.field(label, sel, opts);
      return sel;
    };

    const procTtsWiredRoleMap = () => {
      const map = {};
      if (!node || typeof wiresTo !== "function" || typeof ttsPortSchemaOf !== "function") return map;
      const inDefs = (ttsPortSchemaOf(node) && ttsPortSchemaOf(node).inputs) || [];
      for (const w of wiresTo(node.id) || []) {
        if (!w || w.rel || w.ctrl) continue;
        const ti = Number(w.toIndex || 0);
        const pDef = inDefs[ti];
        if (!pDef || pDef.kind === "control" || !pDef.role) continue;
        const fromNode = typeof nodeById === "function" ? nodeById(w.from) : null;
        if (!map[pDef.role]) {
          map[pDef.role] = {
            portIdx: ti,
            portName: I18n.t(pDef.name || ""),
            fromTitle: fromNode ? String(fromNode.title || fromNode.kind || "") : "",
          };
        }
      }
      return map;
    };
    const wiredMap = procTtsWiredRoleMap();
    const findWiredInfo = (roles) => {
      if (!Array.isArray(roles) || !roles.length) return null;
      for (const r of roles) {
        if (wiredMap[r]) return wiredMap[r];
      }
      return null;
    };
    const makeWiredNote = (info) => {
      const note = document.createElement("div");
      note.className = "settings-hint";
      note.style.cssText = "font-size:10.5px;margin-top:2px;color:var(--cyan, #5cc8ff);opacity:.95";
      note.textContent = I18n.t("已由输入端子「") + info.portName + I18n.t("」接入覆盖") + (info.fromTitle ? "（" + info.fromTitle + "）" : "");
      return note;
    };

    const addFilePickerField = (label, fieldKey, placeholder, exts, opts) => {
      const wInfo = findWiredInfo(opts && opts.wiredRoles);
      const wrap = document.createElement("div");
      wrap.style.cssText = "display:flex;flex-direction:column;gap:2px;width:100%";
      const row = document.createElement("div");
      row.style.cssText = "display:flex;gap:6px;align-items:center;width:100%" + (wInfo ? ";opacity:.52" : "");
      const inp = document.createElement("input");
      inp.type = "text";
      inp.style.cssText = "flex:1;min-width:0";
      inp.placeholder = placeholder;
      inp.value = String(node[fieldKey] || "");
      inp.disabled = !!wInfo;
      inp.addEventListener("change", () => {
        node[fieldKey] = inp.value.trim();
        ctx.commit();
      });
      row.appendChild(inp);
      const pickBtn = document.createElement("button");
      pickBtn.type = "button";
      pickBtn.className = "btn";
      pickBtn.style.cssText = "flex:none;padding:2px 8px;font-size:11px";
      pickBtn.textContent = I18n.t("选择");
      pickBtn.disabled = !!wInfo;
      pickBtn.addEventListener("click", async () => {
        if (wInfo) return;
        const p = await pickLocalFile(label, exts);
        if (p) {
          node[fieldKey] = p;
          inp.value = p;
          ctx.commit();
        }
      });
      row.appendChild(pickBtn);
      const clrBtn = document.createElement("button");
      clrBtn.type = "button";
      clrBtn.className = "btn";
      clrBtn.style.cssText = "flex:none;padding:2px 6px;font-size:11px";
      clrBtn.textContent = "×";
      clrBtn.title = I18n.t("清空");
      clrBtn.disabled = !!wInfo;
      clrBtn.addEventListener("click", () => {
        if (wInfo) return;
        node[fieldKey] = "";
        inp.value = "";
        ctx.commit();
      });
      row.appendChild(clrBtn);
      wrap.appendChild(row);
      if (wInfo) wrap.appendChild(makeWiredNote(wInfo));
      ctx.field(label, wrap, Object.assign({ span: true }, opts || {}));
    };

    const addMultiAudioField = (label, placeholder, maxCount, opts) => {
      const wInfo = findWiredInfo(opts && opts.wiredRoles);
      const wrap = document.createElement("div");
      wrap.style.cssText = "display:flex;flex-direction:column;gap:4px;width:100%";
      const ta = document.createElement("textarea");
      ta.rows = 3;
      ta.style.cssText = "width:100%;font-size:11px;resize:vertical" + (wInfo ? ";opacity:.52" : "");
      ta.placeholder = placeholder;
      ta.value = String(node.ttsRefAudios || node.ttsRefAudio || "");
      ta.disabled = !!wInfo;
      ta.addEventListener("change", () => {
        node.ttsRefAudios = ta.value.trim();
        if (node.ttsRefAudios) node.ttsRefAudio = "";
        ctx.commit();
      });
      const btnRow = document.createElement("div");
      btnRow.style.cssText = "display:flex;gap:6px;align-items:center" + (wInfo ? ";opacity:.52" : "");
      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "btn";
      addBtn.style.cssText = "padding:2px 8px;font-size:11px";
      addBtn.textContent = "+ " + I18n.t("添加参考音频");
      addBtn.disabled = !!wInfo;
      addBtn.addEventListener("click", async () => {
        if (wInfo) return;
        const p = await pickLocalFile(I18n.t("选择参考音频"), ["wav", "mp3", "ogg", "opus", "flac", "m4a"]);
        if (!p) return;
        const lines = String(ta.value || "").split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
        if (maxCount && lines.length >= maxCount) {
          if (typeof toast === "function") toast(I18n.t("最多支持 ") + maxCount + I18n.t(" 个参考音频"), "warn");
          return;
        }
        lines.push(p);
        ta.value = lines.join("\n");
        node.ttsRefAudios = ta.value;
        node.ttsRefAudio = "";
        ctx.commit();
      });
      const clrBtn = document.createElement("button");
      clrBtn.type = "button";
      clrBtn.className = "btn";
      clrBtn.style.cssText = "padding:2px 8px;font-size:11px";
      clrBtn.textContent = I18n.t("清空");
      clrBtn.disabled = !!wInfo;
      clrBtn.addEventListener("click", () => {
        if (wInfo) return;
        ta.value = "";
        node.ttsRefAudios = "";
        node.ttsRefAudio = "";
        ctx.commit();
      });
      btnRow.appendChild(addBtn);
      btnRow.appendChild(clrBtn);
      wrap.appendChild(ta);
      wrap.appendChild(btnRow);
      if (wInfo) wrap.appendChild(makeWiredNote(wInfo));
      ctx.field(label, wrap, { span: true });
    };

    const addTextAreaField = (label, fieldKey, placeholder, rows, opts) => {
      const wInfo = findWiredInfo(opts && opts.wiredRoles);
      const wrap = document.createElement("div");
      wrap.style.cssText = "display:flex;flex-direction:column;gap:2px;width:100%";
      const ta = document.createElement("textarea");
      ta.rows = rows || 3;
      ta.style.cssText = "width:100%;font-size:11px;resize:vertical" + (wInfo ? ";opacity:.52" : "");
      ta.placeholder = placeholder;
      ta.value = String(node[fieldKey] || "");
      ta.disabled = !!wInfo;
      ta.addEventListener("change", () => {
        node[fieldKey] = ta.value.trim();
        ctx.commit();
      });
      wrap.appendChild(ta);
      if (wInfo) wrap.appendChild(makeWiredNote(wInfo));
      ctx.field(label, wrap, { span: true });
    };

    ctx.section(I18n.t("基础语音参数"));

    let refreshVoicesFn = null;
    if (!hideVoiceAndProsody) {
      const voiceInp = document.createElement("input");
      voiceInp.type = "text";
      voiceInp.placeholder = I18n.t("留空使用默认音色，或填写克隆/自定义音色 ID");
      voiceInp.value = String(node.ttsVoice || "");
      voiceInp.addEventListener("change", () => {
        node.ttsVoice = voiceInp.value.trim();
        ctx.commit();
      });

      const voiceRow = document.createElement("div");
      voiceRow.style.cssText = "display:flex;gap:6px;align-items:center;width:100%";
      const voiceSel = document.createElement("select");
      voiceSel.style.cssText = "flex:1;min-width:0";
      const defOpt = document.createElement("option");
      defOpt.value = "";
      defOpt.textContent = I18n.t("（默认音色 / 或在下方自填 ID）");
      voiceSel.appendChild(defOpt);
      const fillVoices = (list) => {
        while (voiceSel.options.length > 1) voiceSel.remove(1);
        for (const v of list || []) {
          const o = document.createElement("option");
          o.value = v.id;
          o.textContent = v.label || v.id;
          voiceSel.appendChild(o);
        }
        if (node.ttsVoice && Array.from(voiceSel.options).some((o) => o.value === node.ttsVoice)) {
          voiceSel.value = node.ttsVoice;
        }
      };
      voiceSel.addEventListener("change", () => {
        if (voiceSel.value) {
          node.ttsVoice = voiceSel.value;
          voiceInp.value = voiceSel.value;
          ctx.commit();
        }
      });
      const refreshVoicesBtn = document.createElement("button");
      refreshVoicesBtn.type = "button";
      refreshVoicesBtn.className = "btn";
      refreshVoicesBtn.style.cssText = "flex:none;padding:2px 8px;font-size:11px";
      refreshVoicesBtn.textContent = "↻ " + I18n.t("刷新音色");
      refreshVoicesFn = () => {
        if (!(window.api && typeof window.api.ttsVoices === "function" && pType)) return;
        refreshVoicesBtn.disabled = true;
        window.api
          .ttsVoices({ provider: prov, type: pType, model: curModel })
          .then((r) => {
            if (r && r.ok && Array.isArray(r.voices)) fillVoices(r.voices);
          })
          .catch(() => {})
          .finally(() => {
            refreshVoicesBtn.disabled = false;
          });
      };
      refreshVoicesBtn.addEventListener("click", refreshVoicesFn);
      refreshVoicesFn();
      voiceRow.appendChild(voiceSel);
      voiceRow.appendChild(refreshVoicesBtn);
      ctx.field(I18n.t("预设音色"), voiceRow, { span: true });
      ctx.field(I18n.t("音色 ID（支持声音复刻）"), voiceInp, { span: true });

      const spdInp = document.createElement("input");
      spdInp.type = "number"; spdInp.min = "0.5"; spdInp.max = "2"; spdInp.step = "0.1";
      spdInp.value = String(node.ttsSpeed == null ? 1 : node.ttsSpeed);
      spdInp.addEventListener("change", () => {
        const v = Number(spdInp.value);
        node.ttsSpeed = Number.isFinite(v) ? Math.max(0.5, Math.min(2, v)) : 1;
        spdInp.value = String(node.ttsSpeed);
        ctx.commit();
      });
      ctx.field(I18n.t("语速 Speed (0.5–2.0)"), spdInp);

      const volInp = document.createElement("input");
      volInp.type = "number"; volInp.min = "0.1"; volInp.max = "2"; volInp.step = "0.1";
      volInp.value = String(node.ttsVolume == null ? 1 : node.ttsVolume);
      volInp.addEventListener("change", () => {
        const v = Number(volInp.value);
        node.ttsVolume = Number.isFinite(v) ? Math.max(0.1, Math.min(2, v)) : 1;
        volInp.value = String(node.ttsVolume);
        ctx.commit();
      });
      ctx.field(I18n.t("音量 Volume (0.1–2.0)"), volInp);
    } else if (isBailianNext) {
      const spdInp = document.createElement("input");
      spdInp.type = "number"; spdInp.min = "0.5"; spdInp.max = "2"; spdInp.step = "0.1";
      spdInp.value = String(node.ttsSpeed == null ? 1 : node.ttsSpeed);
      spdInp.addEventListener("change", () => {
        const v = Number(spdInp.value);
        node.ttsSpeed = Number.isFinite(v) ? Math.max(0.5, Math.min(2, v)) : 1;
        spdInp.value = String(node.ttsSpeed);
        ctx.commit();
      });
      ctx.field(I18n.t("语速 Speed (0.5–2.0)"), spdInp);

      const volInp = document.createElement("input");
      volInp.type = "number"; volInp.min = "0.1"; volInp.max = "2"; volInp.step = "0.1";
      volInp.value = String(node.ttsVolume == null ? 1 : node.ttsVolume);
      volInp.addEventListener("change", () => {
        const v = Number(volInp.value);
        node.ttsVolume = Number.isFinite(v) ? Math.max(0.1, Math.min(2, v)) : 1;
        volInp.value = String(node.ttsVolume);
        ctx.commit();
      });
      ctx.field(I18n.t("音量 Volume (0.1–2.0)"), volInp);
    }

    if (supportsPitch) {
      const pitchInp = document.createElement("input");
      pitchInp.type = "number"; pitchInp.min = "-12"; pitchInp.max = "12"; pitchInp.step = "1";
      pitchInp.value = String(node.ttsPitch == null ? 0 : node.ttsPitch);
      pitchInp.addEventListener("change", () => {
        const v = Number(pitchInp.value);
        node.ttsPitch = Number.isFinite(v) ? Math.max(-12, Math.min(12, Math.round(v))) : 0;
        pitchInp.value = String(node.ttsPitch);
        ctx.commit();
      });
      ctx.field(I18n.t("音调 Pitch (-12–12)"), pitchInp);
    }

    const fmtChoices = isSeedAudio
      ? ["wav", "mp3", "pcm", "ogg_opus"]
      : isVolc
        ? ["mp3", "pcm", "ogg_opus"]
        : isBailianNext
          ? ["wav", "mp3", "pcm"]
          : isBailian
            ? ["mp3", "wav", "pcm", "opus"]
            : isMiniMax
              ? ["mp3", "wav", "flac", "pcm", "opus"]
              : isTencent
                ? ["mp3", "wav"]
                : isIflytek
                  ? ["mp3"]
                  : isStepfun
                    ? ["mp3", "wav", "flac", "opus", "pcm"]
                    : ["mp3", "wav", "flac", "opus", "pcm", "aac"];
    const fmtSel = document.createElement("select");
    for (const f of fmtChoices) {
      const o = document.createElement("option");
      o.value = f;
      o.textContent = f.toUpperCase();
      fmtSel.appendChild(o);
    }
    const curFmt = String(node.ttsFormat || "").toLowerCase();
    fmtSel.value = fmtChoices.includes(curFmt) ? curFmt : fmtChoices[0];
    if (curFmt !== fmtSel.value) node.ttsFormat = fmtSel.value;
    fmtSel.addEventListener("change", () => {
      node.ttsFormat = fmtSel.value;
      ctx.commit();
    });
    ctx.field(I18n.t("输出格式"), fmtSel);

    const srChoices = isSeedAudio
      ? [0, 8000, 16000, 24000, 32000, 44100, 48000]
      : isVolc
        ? [0, 8000, 16000, 22050, 24000, 32000, 44100, 48000]
        : isBailianNext
          ? [0, 8000, 16000, 24000, 44100, 48000]
          : isBailian
            ? [0, 16000, 22050, 24000, 48000]
            : isMiniMax
              ? [0, 16000, 24000, 32000, 44100]
              : isTencent
                ? [0, 8000, 16000, 24000]
                : isIflytek
                  ? [0, 24000, 16000]
                  : [];
    if (srChoices.length) {
      const srSel = document.createElement("select");
      for (const sr of srChoices) {
        const o = document.createElement("option");
        o.value = String(sr);
        o.textContent = sr === 0 ? I18n.t("默认") : sr + " Hz";
        srSel.appendChild(o);
      }
      const curSr = Number(node.ttsSampleRate) || 0;
      srSel.value = srChoices.includes(curSr) ? String(curSr) : "0";
      srSel.addEventListener("change", () => {
        node.ttsSampleRate = Number(srSel.value) || 0;
        ctx.commit();
      });
      ctx.field(I18n.t("采样率 Sample Rate"), srSel);
    }

    const addEmotionCombo = (presetList, placeholder) => {
      const wrap = document.createElement("div");
      wrap.style.cssText = "display:flex;gap:6px;width:100%";
      const sel = document.createElement("select");
      sel.style.cssText = "flex:0 0 46%";
      const empty = document.createElement("option");
      empty.value = "";
      empty.textContent = I18n.t("（不指定）");
      sel.appendChild(empty);
      for (const [v, label] of presetList) {
        const o = document.createElement("option");
        o.value = v;
        o.textContent = label;
        sel.appendChild(o);
      }
      const inp = document.createElement("input");
      inp.type = "text";
      inp.style.cssText = "flex:1;min-width:0";
      inp.placeholder = placeholder || I18n.t("或自定义情绪值");
      inp.value = String(node.ttsEmotion || "");
      if (node.ttsEmotion && presetList.some(([v]) => v === node.ttsEmotion)) sel.value = node.ttsEmotion;
      sel.addEventListener("change", () => {
        node.ttsEmotion = sel.value;
        inp.value = sel.value;
        ctx.commit();
      });
      inp.addEventListener("change", () => {
        node.ttsEmotion = inp.value.trim();
        sel.value = presetList.some(([v]) => v === node.ttsEmotion) ? node.ttsEmotion : "";
        ctx.commit();
      });
      wrap.appendChild(sel);
      wrap.appendChild(inp);
      ctx.field(I18n.t("情绪 Emotion"), wrap, { span: true });
    };

    if (isVolc && isSeedAudio) {
      ctx.section(I18n.t("火山 Seed Audio 1.5 多模态音频参数"));
      addSelectField(
        I18n.t("任务模式"),
        seedTask,
        [
          ["t2a", I18n.t("文生语音 (T2A)")],
          ["reference", I18n.t("参考生成 (TA2A / TI2A / TV2A)")],
          ["separate", I18n.t("人声 / 伴奏分离 (Separate)")],
          ["dubbing", I18n.t("视频多语翻配 (Dubbing)")],
        ],
        (v) => { node.ttsAudioTask = v; },
        { rebuild: true, rerender: true, span: true },
      );

      if (seedTask === "reference") {
        addMultiAudioField(
          I18n.t("参考音频（每行一条，与音色共享 ≤6 槽）"),
          I18n.t("支持本地路径 / URL；prompt 中用 @音频1 / @音频2 绑定说话人"),
          6,
          { wiredRoles: ["ref_audio"] },
        );
        addFilePickerField(
          I18n.t("参考图片（TI2A 严格单图）"),
          "ttsRefImage",
          I18n.t("不能与音频/视频参考或音色 ID 混用"),
          ["png", "jpg", "jpeg", "webp"],
          { wiredRoles: ["ref_image"] },
        );
        addFilePickerField(
          I18n.t("参考视频（TV2A，≤1 个，≥4 秒）"),
          "ttsRefVideo",
          I18n.t("mp4 / mov，prompt 须与画面语音对齐"),
          ["mp4", "mov"],
          { wiredRoles: ["ref_video"] },
        );
        if (node.ttsRefVideo || wiredMap.ref_video) {
          nsCheck(ctx, I18n.t("同时返回合成视频（video_url）"), !!node.ttsIncludeVideo, (v) => { node.ttsIncludeVideo = !!v; });
        }
        nsCheck(ctx, I18n.t("添加听感水印（--watermark）"), !!node.ttsWatermark, (v) => { node.ttsWatermark = !!v; });
        nsCheck(ctx, I18n.t("返回 SRT 字幕（subtitles.srt）"), !!node.ttsEnableSubtitle, (v) => { node.ttsEnableSubtitle = !!v; });
        ctx.hint(I18n.t("T2A / 参考生成须在 prompt 中写出台词原文；图生音（TI2A）不可与音频/视频或音色混用。"));
      } else if (seedTask === "separate") {
        addFilePickerField(
          I18n.t("待分离音频（恰好 1 个）"),
          "ttsRefAudio",
          I18n.t("本地路径或 https/tos/file URL"),
          ["wav", "mp3", "flac", "ogg", "opus", "m4a"],
          { wiredRoles: ["sep_audio"] },
        );
        ctx.hint(I18n.t("分离任务需在 prompt 填写指令（如「分离人声与伴奏」），禁用语速/音调/音色/字幕。"));
      } else if (seedTask === "dubbing") {
        addFilePickerField(
          I18n.t("待配音视频（恰好 1 个，≥4 秒）"),
          "ttsRefVideo",
          I18n.t("mp4 / mov 本地路径或 https/tos URL"),
          ["mp4", "mov"],
          { wiredRoles: ["dub_video"] },
        );
        const seedLangOpts = [
          ["", I18n.t("（必选目标语言）")],
          ["zh", "中文 zh"], ["en", "英文 en"], ["ja", "日文 ja"], ["ko", "韩文 ko"],
          ["de", "德文 de"], ["fr", "法文 fr"], ["pt-BR", "葡萄牙文 pt-BR"], ["th", "泰文 th"],
          ["id", "印尼文 id"], ["vi", "越南文 vi"], ["ms", "马来文 ms"], ["fil", "菲律宾文 fil"],
          ["it", "意大利文 it"], ["ru", "俄文 ru"], ["nl", "荷兰文 nl"], ["pl", "波兰文 pl"],
          ["tr", "土耳其文 tr"], ["sv", "瑞典文 sv"], ["es-ES", "西班牙文 es-ES"], ["es-MX", "拉美西语 es-MX"],
          ["ar", "阿拉伯文 ar"], ["pt-PT", "欧葡 pt-PT"], ["fi", "芬兰文 fi"], ["da", "丹麦文 da"],
          ["no", "挪威文 no"], ["cs", "捷克文 cs"], ["hu", "匈牙利文 hu"], ["el", "希腊文 el"],
          ["ro", "罗马尼亚文 ro"], ["hi", "印地文 hi"],
        ];
        addSelectField(
          I18n.t("目标语言（30 种）"),
          node.ttsTargetLanguage || "",
          seedLangOpts,
          (v) => { node.ttsTargetLanguage = v; },
        );
        addSelectField(
          I18n.t("人声增强"),
          node.ttsDialogueEnhancement || "off",
          [
            ["off", I18n.t("关闭")],
            ["low", I18n.t("低")],
            ["medium", I18n.t("中")],
            ["high", I18n.t("高")],
          ],
          (v) => { node.ttsDialogueEnhancement = v; },
        );
        addTextAreaField(
          I18n.t("术语表 Glossary（每行 src=target，≤20 条）"),
          "ttsGlossary",
          I18n.t("如：\n方舟=Ark\n豆包=豆包\n（热词写 term=term；与自定义字幕互斥）"),
          3,
          { wiredRoles: ["glossary"] },
        );
        const subWired = findWiredInfo(["custom_subtitle"]);
        const subWrap = document.createElement("div");
        subWrap.style.cssText = "display:flex;flex-direction:column;gap:2px;width:100%";
        const subInp = document.createElement("input");
        subInp.type = "text";
        subInp.style.cssText = "width:100%" + (subWired ? ";opacity:.52" : "");
        subInp.placeholder = "https://... 或 tos://...";
        subInp.value = String(node.ttsCustomSubtitle || "");
        subInp.disabled = !!subWired;
        subInp.addEventListener("change", () => {
          node.ttsCustomSubtitle = subInp.value.trim();
          ctx.commit();
        });
        subWrap.appendChild(subInp);
        if (subWired) subWrap.appendChild(makeWiredNote(subWired));
        ctx.field(I18n.t("自定义 SRT 字幕 URL（与术语表互斥）"), subWrap, { span: true });
        nsCheck(ctx, I18n.t("返回配音后视频（video_url）"), node.ttsIncludeVideo !== false, (v) => { node.ttsIncludeVideo = !!v; });
        nsCheck(ctx, I18n.t("返回译配字幕（subtitles.srt）"), !!node.ttsEnableSubtitle, (v) => { node.ttsEnableSubtitle = !!v; });
        nsCheck(ctx, I18n.t("返回源语言字幕（subtitles_source.srt）"), !!node.ttsIncludeSourceSub, (v) => { node.ttsIncludeSourceSub = !!v; });
        ctx.hint(I18n.t("视频翻配自动检测源语言且禁止传入 prompt（可留空直接运行）；接入端子的参数将自动覆盖设置项。"));
      } else {
        nsCheck(ctx, I18n.t("添加听感水印（--watermark）"), !!node.ttsWatermark, (v) => { node.ttsWatermark = !!v; });
        nsCheck(ctx, I18n.t("返回 SRT 字幕（subtitles.srt）"), !!node.ttsEnableSubtitle, (v) => { node.ttsEnableSubtitle = !!v; });
        ctx.hint(I18n.t("Seed Audio 1.5 默认 WAV，不支持 22050Hz；OGG_OPUS 仅支持 48000Hz。"));
      }
    } else if (isVolc) {
      ctx.section(I18n.t("火山豆包 Seed-TTS 2.0 专属参数"));
      addEmotionCombo(
        [
          ["happy", I18n.t("开心 happy")],
          ["sad", I18n.t("悲伤 sad")],
          ["angry", I18n.t("愤怒 angry")],
          ["surprised", I18n.t("惊讶 surprised")],
          ["fear", I18n.t("恐惧 fear")],
          ["hate", I18n.t("厌恶 hate")],
          ["excited", I18n.t("激动 excited")],
          ["coldness", I18n.t("冷漠 coldness")],
          ["neutral", I18n.t("中性 neutral")],
          ["depressed", I18n.t("沮丧 depressed")],
          ["lovey-dovey", I18n.t("撒娇 lovey-dovey")],
          ["shy", I18n.t("害羞 shy")],
          ["comfort", I18n.t("安慰 comfort")],
          ["tension", I18n.t("紧张 tension")],
          ["tender", I18n.t("温柔 tender")],
          ["storytelling", I18n.t("讲故事 storytelling")],
          ["radio", I18n.t("电台 radio")],
          ["magnetic", I18n.t("磁性 magnetic")],
          ["advertising", I18n.t("广告 advertising")],
          ["chat", I18n.t("闲聊 chat")],
        ],
        I18n.t("仅对支持该情绪的音色生效"),
      );
      nsNumber(
        ctx,
        I18n.t("情绪强度 (1–5，0=默认)"),
        node.ttsEmotionScale == null ? 0 : node.ttsEmotionScale,
        { min: 0, max: 5, step: 1, fallback: 0, int: true },
        (v) => { node.ttsEmotionScale = v; },
      );
      addSelectField(
        I18n.t("方言（Vivi 音色支持）"),
        node.ttsDialect || "",
        [
          ["", I18n.t("标准普通话")],
          ["dongbei", I18n.t("东北话 dongbei")],
          ["shaanxi", I18n.t("陕西话 shaanxi")],
          ["sichuan", I18n.t("四川话 sichuan")],
        ],
        (v) => { node.ttsDialect = v; },
      );
      addSelectField(
        I18n.t("明确语种"),
        node.ttsLanguage || "",
        [
          ["", I18n.t("自动识别")],
          ["zh-cn", I18n.t("中文 zh-cn")],
          ["en", I18n.t("英文 en")],
          ["ja", I18n.t("日文 ja")],
          ["ko", I18n.t("韩文 ko")],
          ["de", I18n.t("德文 de")],
          ["fr", I18n.t("法文 fr")],
          ["es-mx", I18n.t("西班牙文 es-mx")],
          ["pt-br", I18n.t("葡萄牙文 pt-br")],
          ["id", I18n.t("印尼文 id")],
          ["crosslingual", I18n.t("跨语种 crosslingual")],
        ],
        (v) => { node.ttsLanguage = v; },
      );
      addSelectField(
        I18n.t("比特率 Bitrate"),
        node.ttsBitrate || 0,
        [
          [0, I18n.t("默认")],
          [16000, "16 kbps"],
          [32000, "32 kbps"],
          [64000, "64 kbps"],
          [128000, "128 kbps"],
        ],
        (v) => { node.ttsBitrate = Number(v) || 0; },
      );
      nsNumber(
        ctx,
        I18n.t("句尾静音 ms (0–30000)"),
        node.ttsSilenceMs == null ? 0 : node.ttsSilenceMs,
        { min: 0, max: 30000, step: 100, fallback: 0, int: true },
        (v) => { node.ttsSilenceMs = v; },
      );
      nsNumber(
        ctx,
        I18n.t("随机种子 Seed (-1=随机)"),
        node.ttsSeed == null ? -1 : node.ttsSeed,
        { min: -1, max: 4294967295, step: 1, fallback: -1, int: true },
        (v) => { node.ttsSeed = v; },
      );
      nsText(
        ctx,
        I18n.t("自然语言语气指令（context_texts）"),
        node.ttsInstruction || "",
        { span: true, placeholder: I18n.t("如：用平静温柔的语气朗读，适当放慢节奏") },
        (v) => { node.ttsInstruction = v; },
      );
      nsCheck(ctx, I18n.t("启用 SSML 标记解析"), !!node.ttsEnableSsml, (v) => { node.ttsEnableSsml = !!v; });
      nsCheck(ctx, I18n.t("LaTeX 公式朗读 & 过滤 Markdown"), !!node.ttsTextNorm, (v) => { node.ttsTextNorm = !!v; });
      nsCheck(ctx, I18n.t("同步生成词/句级字幕时间戳"), !!node.ttsEnableSubtitle, (v) => { node.ttsEnableSubtitle = !!v; });
      ctx.hint(I18n.t("提示：HTTP 流式 TTS 不支持 WAV，已自动限定为 MP3 / PCM / OGG_OPUS。"));
    } else if (isBailian && isBailianNext) {
      ctx.section(I18n.t("阿里云百炼播客 / 对话音频（speech generate）"));
      addMultiAudioField(
        I18n.t("参考音频（最多 3 个，按序引用为 @voice1..@voice3）"),
        I18n.t("支持本地 WAV / MP3 / OGG Opus 或 URL（每行一条）"),
        3,
        { wiredRoles: ["ref_audio_1", "ref_audio_2", "ref_audio_3"] },
      );
      addSelectField(
        I18n.t("声道 Channels"),
        node.ttsChannels || 0,
        [
          [0, I18n.t("默认")],
          [1, I18n.t("单声道 (1)")],
          [2, I18n.t("双声道立体声 (2)")],
        ],
        (v) => { node.ttsChannels = Number(v) || 0; },
      );
      addSelectField(
        I18n.t("MP3 CBR 比特率"),
        node.ttsBitrate || 0,
        [
          [0, I18n.t("默认 VBR")],
          [64000, "64 kbps"],
          [128000, "128 kbps"],
          [192000, "192 kbps"],
          [256000, "256 kbps"],
        ],
        (v) => { node.ttsBitrate = Number(v) || 0; },
      );
      nsNumber(
        ctx,
        I18n.t("随机种子 Seed (-1=随机)"),
        node.ttsSeed == null ? -1 : node.ttsSeed,
        { min: -1, max: 2147483647, step: 1, fallback: -1, int: true },
        (v) => { node.ttsSeed = v; },
      );
      nsCheck(ctx, I18n.t("启用 AIGC 标识（--aigc-tag）"), !!node.ttsWatermark, (v) => { node.ttsWatermark = !!v; });
      ctx.hint(I18n.t("qwen-audio-3.1-tts-next 通过 text_prompt 生成多角色播客/对白音频，不接受系统或克隆音色 ID。"));
    } else if (isBailian) {
      ctx.section(I18n.t("阿里云百炼 TTS 专属参数"));
      nsText(
        ctx,
        I18n.t("自然语言语气指令（--instruction）"),
        node.ttsInstruction || "",
        { span: true, placeholder: I18n.t("如：用温柔舒缓的旁白语气朗读，句尾轻落") },
        (v) => { node.ttsInstruction = v; },
      );
      addSelectField(
        I18n.t("语种提示"),
        node.ttsLanguage || "",
        [
          ["", I18n.t("自动识别")],
          ["zh", I18n.t("中文 zh")],
          ["en", I18n.t("英文 en")],
          ["ja", I18n.t("日文 ja")],
          ["ko", I18n.t("韩文 ko")],
          ["fr", I18n.t("法文 fr")],
          ["de", I18n.t("德文 de")],
        ],
        (v) => { node.ttsLanguage = v; },
      );
      nsNumber(
        ctx,
        I18n.t("随机种子 Seed (-1=随机，0–65535)"),
        node.ttsSeed == null ? -1 : node.ttsSeed,
        { min: -1, max: 65535, step: 1, fallback: -1, int: true },
        (v) => { node.ttsSeed = v; },
      );
      nsCheck(ctx, I18n.t("启用 SSML 标记解析（--enable-ssml）"), !!node.ttsEnableSsml, (v) => { node.ttsEnableSsml = !!v; });
      if (window.api && (typeof window.api.ttsCliVoiceClone === "function" || typeof window.api.ttsCliVoiceDesign === "function")) {
        const vdWrap = document.createElement("div");
        vdWrap.style.cssText = "display:flex;flex-direction:column;gap:6px;width:100%";
        const btnBar = document.createElement("div");
        btnBar.style.cssText = "display:flex;gap:6px;flex-wrap:wrap";
        const cloneToggle = document.createElement("button");
        cloneToggle.type = "button";
        cloneToggle.className = "btn";
        cloneToggle.style.cssText = "padding:3px 10px;font-size:11px";
        cloneToggle.textContent = I18n.t("声音复刻（Clone）");
        const designToggle = document.createElement("button");
        designToggle.type = "button";
        designToggle.className = "btn";
        designToggle.style.cssText = "padding:3px 10px;font-size:11px";
        designToggle.textContent = I18n.t("声音设计（Design）");
        const panel = document.createElement("div");
        panel.style.cssText = "display:none;flex-direction:column;gap:6px;padding:8px;border:1px solid var(--border);border-radius:6px;background:var(--bg-soft, rgba(255,255,255,.03))";
        let openMode = "";
        const renderPanel = (mode) => {
          if (openMode === mode) {
            openMode = "";
            panel.style.display = "none";
            panel.innerHTML = "";
            return;
          }
          openMode = mode;
          panel.style.display = "flex";
          panel.innerHTML = "";
          const prefixInp = document.createElement("input");
          prefixInp.type = "text";
          prefixInp.placeholder = I18n.t("名称前缀（1–10 位字母/数字，如 hero01）");
          prefixInp.value = mode === "clone" ? "clone1" : "design1";
          const statusEl = document.createElement("div");
          statusEl.style.cssText = "font-size:11px;opacity:.85";
          panel.appendChild(prefixInp);
          if (mode === "clone") {
            const refRow = document.createElement("div");
            refRow.style.cssText = "display:flex;gap:6px";
            const audioInp = document.createElement("input");
            audioInp.type = "text";
            audioInp.style.cssText = "flex:1;min-width:0";
            audioInp.placeholder = I18n.t("参考音频路径或 URL（3–30s）");
            const pickB = document.createElement("button");
            pickB.type = "button";
            pickB.className = "btn";
            pickB.textContent = I18n.t("选择");
            pickB.onclick = async () => {
              const p = await pickLocalFile(I18n.t("选择复刻参考音频"), ["wav", "mp3", "m4a", "flac", "ogg"]);
              if (p) audioInp.value = p;
            };
            refRow.appendChild(audioInp);
            refRow.appendChild(pickB);
            panel.appendChild(refRow);
            const actRow = document.createElement("div");
            actRow.style.cssText = "display:flex;gap:6px";
            const goB = document.createElement("button");
            goB.type = "button";
            goB.className = "btn primary";
            goB.textContent = I18n.t("创建复刻音色");
            goB.onclick = async () => {
              if (!audioInp.value.trim()) { statusEl.textContent = I18n.t("请先选择参考音频"); return; }
              goB.disabled = true;
              statusEl.textContent = I18n.t("正在提交声音复刻…");
              try {
                const r = await window.api.ttsCliVoiceClone({
                  provider: prov,
                  audio: audioInp.value.trim(),
                  prefix: prefixInp.value.trim() || "clone1",
                  targetModel: curModel || "cosyvoice-v3.5-flash",
                });
                if (!r || !r.ok) throw new Error((r && r.error) || I18n.t("复刻失败"));
                if (r.voiceId) {
                  node.ttsVoice = r.voiceId;
                  ctx.commit({ history: true, rebuild: true });
                }
                statusEl.textContent = I18n.t("已创建：") + (r.voiceId || "") + " (" + (r.status || "") + ")";
                if (refreshVoicesFn) refreshVoicesFn();
              } catch (err) {
                statusEl.textContent = String((err && err.message) || err);
              } finally { goB.disabled = false; }
            };
            const closeB = document.createElement("button");
            closeB.type = "button";
            closeB.className = "btn";
            closeB.textContent = I18n.t("取消");
            closeB.onclick = () => renderPanel(mode);
            actRow.appendChild(goB);
            actRow.appendChild(closeB);
            panel.appendChild(actRow);
          } else {
            const pTa = document.createElement("textarea");
            pTa.rows = 2;
            pTa.placeholder = I18n.t("音色描述（≤500 字，如：温柔知性女声，语速平稳）");
            const pvTa = document.createElement("textarea");
            pvTa.rows = 2;
            pvTa.placeholder = I18n.t("试听文本（15–200 字，必填）");
            panel.appendChild(pTa);
            panel.appendChild(pvTa);
            const actRow = document.createElement("div");
            actRow.style.cssText = "display:flex;gap:6px";
            const goB = document.createElement("button");
            goB.type = "button";
            goB.className = "btn primary";
            goB.textContent = I18n.t("创建设计音色");
            goB.onclick = async () => {
              if (!pTa.value.trim() || pvTa.value.trim().length < 15) {
                statusEl.textContent = I18n.t("请填写音色描述，且试听文本需 15–200 字");
                return;
              }
              goB.disabled = true;
              statusEl.textContent = I18n.t("正在提交声音设计…");
              try {
                const r = await window.api.ttsCliVoiceDesign({
                  provider: prov,
                  prompt: pTa.value.trim(),
                  previewText: pvTa.value.trim(),
                  prefix: prefixInp.value.trim() || "design1",
                  targetModel: curModel || "cosyvoice-v3.5-plus",
                });
                if (!r || !r.ok) throw new Error((r && r.error) || I18n.t("设计失败"));
                if (r.voiceId) {
                  node.ttsVoice = r.voiceId;
                  ctx.commit({ history: true, rebuild: true });
                }
                statusEl.textContent = I18n.t("已创建：") + (r.voiceId || "");
                if (refreshVoicesFn) refreshVoicesFn();
              } catch (err) {
                statusEl.textContent = String((err && err.message) || err);
              } finally { goB.disabled = false; }
            };
            const closeB = document.createElement("button");
            closeB.type = "button";
            closeB.className = "btn";
            closeB.textContent = I18n.t("取消");
            closeB.onclick = () => renderPanel(mode);
            actRow.appendChild(goB);
            actRow.appendChild(closeB);
            panel.appendChild(actRow);
          }
          panel.appendChild(statusEl);
        };
        cloneToggle.addEventListener("click", () => renderPanel("clone"));
        designToggle.addEventListener("click", () => renderPanel("design"));
        btnBar.appendChild(cloneToggle);
        btnBar.appendChild(designToggle);
        vdWrap.appendChild(btnBar);
        vdWrap.appendChild(panel);
        const vdField = document.createElement("div");
        vdField.className = "n-field nsf-span";
        vdField.appendChild(nsFieldHead(I18n.t("自定义音色管理"), {}));
        vdField.appendChild(vdWrap);
        ctx.append(vdField);
      }
      ctx.hint(I18n.t("音色随模型变化（自定义音色须与 target_model 匹配），切换模型后自动拉取。"));
    } else if (isMiniMax) {
      ctx.section(I18n.t("MiniMax 海螺语音专属参数"));
      addEmotionCombo(
        [
          ["happy", I18n.t("开心 happy")],
          ["sad", I18n.t("悲伤 sad")],
          ["angry", I18n.t("愤怒 angry")],
          ["fearful", I18n.t("恐惧 fearful")],
          ["disgusted", I18n.t("厌恶 disgusted")],
          ["surprised", I18n.t("惊讶 surprised")],
          ["calm", I18n.t("平静 calm")],
          ["fluent", I18n.t("流畅 fluent")],
          ["whisper", I18n.t("耳语 whisper")],
        ],
        I18n.t("或填写新版支持的情绪值"),
      );
      addSelectField(
        I18n.t("语种增强（language_boost）"),
        node.ttsLanguage || "",
        [
          ["", I18n.t("自动识别")],
          ["Chinese", I18n.t("中文 Chinese")],
          ["Chinese,Yue", I18n.t("粤语 Chinese,Yue")],
          ["English", I18n.t("英文 English")],
          ["Japanese", I18n.t("日文 Japanese")],
          ["Korean", I18n.t("韩文 Korean")],
          ["French", I18n.t("法文 French")],
          ["German", I18n.t("德文 German")],
          ["Spanish", I18n.t("西班牙文 Spanish")],
          ["Russian", I18n.t("俄文 Russian")],
        ],
        (v) => { node.ttsLanguage = v; },
      );
      addSelectField(
        I18n.t("比特率 Bitrate"),
        node.ttsBitrate || 0,
        [
          [0, I18n.t("默认 (128 kbps)")],
          [32000, "32 kbps"],
          [64000, "64 kbps"],
          [128000, "128 kbps"],
          [256000, "256 kbps"],
        ],
        (v) => { node.ttsBitrate = Number(v) || 0; },
      );
      addSelectField(
        I18n.t("声道 Channels"),
        node.ttsChannels || 0,
        [
          [0, I18n.t("默认 (单声道)")],
          [1, I18n.t("单声道 (1)")],
          [2, I18n.t("双声道 (2)")],
        ],
        (v) => { node.ttsChannels = Number(v) || 0; },
      );
      addTextAreaField(
        I18n.t("自定义读音 Pronunciation（每行 from/to）"),
        "ttsPronunciation",
        I18n.t("如：\nOMG/oh my god\n处理/(chu3)(li3)"),
        2,
      );
      nsCheck(ctx, I18n.t("中英文文本规范化（--text-normalization）"), !!node.ttsTextNorm, (v) => { node.ttsTextNorm = !!v; });
      nsCheck(ctx, I18n.t("LaTeX 公式朗读（--latex-read，仅中文）"), !!node.ttsLatexRead, (v) => { node.ttsLatexRead = !!v; });
      nsCheck(ctx, I18n.t("同步生成字幕时间戳（--subtitles）"), !!node.ttsEnableSubtitle, (v) => { node.ttsEnableSubtitle = !!v; });
    } else if (isTencent) {
      ctx.section(I18n.t("腾讯云语音合成专属参数"));
      addEmotionCombo(
        [
          ["neutral", I18n.t("中性 neutral")],
          ["happy", I18n.t("开心 happy")],
          ["sad", I18n.t("悲伤 sad")],
          ["angry", I18n.t("愤怒 angry")],
          ["fear", I18n.t("恐惧 fear")],
          ["news", I18n.t("新闻 news")],
          ["story", I18n.t("故事 story")],
          ["radio", I18n.t("电台 radio")],
          ["poetry", I18n.t("古诗 poetry")],
          ["call", I18n.t("客服 call")],
          ["sajiao", I18n.t("撒娇 sajiao")],
          ["disgusted", I18n.t("厌恶 disgusted")],
          ["amaze", I18n.t("惊讶 amaze")],
          ["peaceful", I18n.t("平静 peaceful")],
          ["exciting", I18n.t("兴奋 exciting")],
          ["aojiao", I18n.t("傲娇 aojiao")],
          ["jieshuo", I18n.t("解说 jieshuo")],
        ],
        I18n.t("仅多情感音色支持"),
      );
      nsNumber(
        ctx,
        I18n.t("情绪强度 (50–200，0=默认)"),
        node.ttsEmotionScale == null ? 0 : node.ttsEmotionScale,
        { min: 0, max: 200, step: 10, fallback: 0, int: true },
        (v) => { node.ttsEmotionScale = v; },
      );
      addSelectField(
        I18n.t("主语种 PrimaryLanguage"),
        node.ttsLanguage || "",
        [
          ["", I18n.t("默认")],
          ["1", I18n.t("中文（支持中英混合）")],
          ["2", I18n.t("英文")],
          ["3", I18n.t("日文")],
        ],
        (v) => { node.ttsLanguage = v; },
      );
      nsText(
        ctx,
        I18n.t("一句话复刻音色 ID（--FastVoiceType）"),
        node.ttsFastVoiceType || "",
        { span: true, placeholder: I18n.t("可选：腾讯云 FastVoiceType 复刻音色 ID") },
        (v) => { node.ttsFastVoiceType = v; },
      );
      addSelectField(
        I18n.t("分段合成速率（--SegmentRate）"),
        node.ttsSegmentRate || 0,
        [
          [0, I18n.t("默认")],
          [1, I18n.t("整段合成 (1)")],
          [2, I18n.t("按句分段 (2)")],
        ],
        (v) => { node.ttsSegmentRate = Number(v) || 0; },
      );
      nsCheck(ctx, I18n.t("同步返回字幕时间戳（--EnableSubtitle）"), !!node.ttsEnableSubtitle, (v) => { node.ttsEnableSubtitle = !!v; });
      nsCheck(ctx, I18n.t("LaTeX 公式朗读（--EnableLatex）"), !!node.ttsTextNorm, (v) => { node.ttsTextNorm = !!v; });
    } else if (isIflytek) {
      ctx.section(I18n.t("科大讯飞语音说明"));
      ctx.hint(I18n.t("星火超拟人模型（spark-super-tts）默认 24kHz；经典 v2 模型默认 16kHz，输出固定 MP3。"));
    } else if (isStepfun) {
      ctx.section(I18n.t("阶跃星辰 Step-TTS 专属参数"));
      nsText(
        ctx,
        I18n.t("情绪标签（voice_label.emotion）"),
        node.ttsEmotion || "",
        { span: true, placeholder: I18n.t("如：开心 / 悲伤 / 生气 / 温柔 / 平静") },
        (v) => { node.ttsEmotion = v; },
      );
      nsText(
        ctx,
        I18n.t("风格标签（voice_label.style）"),
        node.ttsInstruction || "",
        { span: true, placeholder: I18n.t("如：慢速 / 低沉 / 播音腔 / 撒娇") },
        (v) => { node.ttsInstruction = v; },
      );
      nsText(
        ctx,
        I18n.t("语种标签（voice_label.language）"),
        node.ttsLanguage || "",
        { span: true, placeholder: I18n.t("如：粤语 / 四川话 / 日语") },
        (v) => { node.ttsLanguage = v; },
      );
    } else if (isCustom) {
      ctx.section(I18n.t("自定义 API 扩展参数"));
      nsText(
        ctx,
        I18n.t("语气指令（instructions）"),
        node.ttsInstruction || "",
        { span: true, placeholder: I18n.t("OpenAI 兼容 instructions 字段（可选）") },
        (v) => { node.ttsInstruction = v; },
      );
      nsText(
        ctx,
        I18n.t("附加 JSON 参数"),
        node.ttsExtraParams || "",
        { span: true, placeholder: '{"instructions": "..."}' },
        (v) => { node.ttsExtraParams = v; },
      );
    }
  },
});

registerNodeSettingsForm("agent_task", {
  gearTitle: () => I18n.t("预设 / 供应商 / 模型 / 思考强度 / 工作目录 / 中间产物"),
  summary: nsAgentSummary,
  build: (ctx) => {
    nsAgentFields(ctx, ctx.node);
    /* 工作目录（本轮从节点内那行 .agent-ws-row 搬来这里）：节点里只剩上下栏 */
    nsAgentWorkspaceField(ctx, ctx.node);
    /* 随工作流带过来的中间产物（复用 / 重生成 / 剔除） */
    if (typeof nsArtifactFields === "function") nsArtifactFields(ctx, ctx.node);
  },
});

/* remotion body 上那行 meta（分辨率 · fps · 时长）：摘要与跳窗字段共用一份口径，
   窗里改完走 syncNodeSettingsValue 就地改写带 #mgmeta- 的只读文本 */
function remotionMetaText(node) {
  return (
    (node.size || "1280x720") +
    " · " +
    (node.fps || 30) +
    " fps · " +
    (node.duration || 5) +
    "s"
  );
}

/* 构建 Agent 的模型三项：空 = 跟随全局默认。用 nsAgentFields 那套选择器（预设 / 服务商 /
   模型 / 思考强度与智能会话完全同一份口径），只是把写入目标搬到 build* 字段上。 */
function nsRemotionBuildAgentFields(ctx, node) {
  const shadow = {
    get provider() {
      return node.buildProvider || "";
    },
    set provider(v) {
      node.buildProvider = v;
    },
    get providerId() {
      return node.buildProviderId || "";
    },
    set providerId(v) {
      node.buildProviderId = v;
    },
    get model() {
      return node.buildModel || "";
    },
    set model(v) {
      node.buildModel = v;
    },
    get preset() {
      return node.buildPreset || "";
    },
    set preset(v) {
      node.buildPreset = v;
    },
    get effort() {
      return node.buildEffort || "";
    },
    set effort(v) {
      node.buildEffort = v;
    },
    get vision() {
      return node.buildVision || false;
    },
    set vision(v) {
      node.buildVision = v;
    },
    text: node.text,
  };
  if (typeof nsAgentFields === "function") nsAgentFields(ctx, shadow);
}

/* 构建 / 校验 / 试渲染 三个动作按钮 + 状态行（节点卡片与设置窗共用同一套动作） */
function nsRemotionActionRow(ctx, node) {
  const wrap = document.createElement("div");
  wrap.className = "ns-btn-row";
  wrap.style.display = "flex";
  wrap.style.gap = "8px";
  wrap.style.flexWrap = "wrap";
  const status = document.createElement("div");
  status.style.marginTop = "6px";
  status.style.fontSize = "12px";
  status.style.opacity = "0.85";
  status.style.whiteSpace = "pre-wrap";
  const paint = () => {
    const bits = [];
    if (node.remotionStatus) bits.push(String(node.remotionStatus));
    if (node.remotionBuildError) bits.push(I18n.t("构建报错：") + node.remotionBuildError);
    if (node.remotionVerifyError) bits.push(I18n.t("试渲染报错：") + node.remotionVerifyError);
    if (node.remotionBuiltAt) {
      const d = new Date(Number(node.remotionBuiltAt));
      bits.push(
        I18n.t("固化于 ") +
          d.toLocaleString() +
          " · " +
          Object.keys(node.remotionFiles || {}).length +
          I18n.t(" 个文件 · ") +
          remotionContractOf(node).length +
          I18n.t(" 颗端子"),
      );
    }
    status.textContent = bits.join("\n");
  };
  paint();
  const mkBtn = (label, tip, fn, primary) => {
    const b = document.createElement("button");
    b.className = "btn" + (primary ? " primary" : "");
    b.type = "button";
    b.textContent = label;
    if (tip) b.title = tip;
    b.addEventListener("click", async () => {
      b.disabled = true;
      try {
        await fn();
      } finally {
        b.disabled = false;
        paint();
      }
    });
    return b;
  };
  /* 构建只有一只入口：弹窗里填构建需求（+「忽略现有源码，从头重建」勾选）。
     老的「构建 / 重新构建」两颗无弹窗直构建按钮已下线 —— 需求改成「点构建才弹窗」。 */
  wrap.appendChild(
    mkBtn(
      I18n.t("构建…"),
      I18n.t("打开构建弹窗：填这次构建的需求，Agent 写 Remotion 工程，短试渲染通过后固化成脚本"),
      async () => {
        if (typeof remotionOpenBuildDialog === "function")
          await remotionOpenBuildDialog(node);
        paint();
      },
      true,
    ),
  );
  wrap.appendChild(
    mkBtn(
      I18n.t("试渲染"),
      I18n.t("用现有源码渲染 ≤2 秒验证能不能跑通（不占音视频锁，产物即弃）"),
      async () => {
        const project = remotionProjectOf(node);
        if (!project.hasSource) {
          toast(I18n.t("还没有工程源码：先点「构建」"), "warn");
          return;
        }
        const { width, height } = remotionSizeWH(node);
        const r = await remotionRunVerify(node, {
          files: project.files,
          contract: project.contract,
          description: String(node.remotionBuildNote || ""),
          width,
          height,
          fps: Math.max(1, Math.min(60, Number(node.fps) || 30)),
          duration: Math.min(2, Math.max(1, Number(node.duration) || 5)),
        });
        node.remotionVerifyError = r && r.ok ? "" : (r && r.message) || I18n.t("试渲染失败");
        toast(node.remotionVerifyError || I18n.t("试渲染通过"), r && r.ok ? "ok" : "err");
        renderCanvas();
        scheduleSave();
        paint();
      },
    ),
  );
  wrap.appendChild(
    mkBtn(
      I18n.t("校验源码"),
      I18n.t("只做静态检查（导入白名单 / 入口 Main / 契约），不渲染"),
      () => {
        const project = remotionProjectOf(node);
        if (!project.hasSource) {
          toast(I18n.t("还没有工程源码：先点「构建」"), "warn");
          return;
        }
        const check = remotionStaticCheck(project.files, "Composition.tsx");
        if (check.ok) {
          node.remotionBuildError = "";
          node.remotionInputs = check.contract;
          toast(
            I18n.t("校验通过：") + Object.keys(project.files).length + I18n.t(" 个文件 · ") + check.contract.length + I18n.t(" 颗端子"),
            "ok",
          );
        } else {
          node.remotionBuildError = check.errors.join("\n");
          toast(I18n.t("校验失败：") + node.remotionBuildError, "err");
        }
        renderCanvas();
        scheduleSave();
        paint();
      },
    ),
  );
  ctx.append(wrap);
  ctx.append(status);
}

/* 源码编辑器：多文件（node.remotionFiles）+ 保存即静态校验（试渲染另点） */
function nsRemotionSourceEditor(ctx, node) {
  const project = remotionProjectOf(node);
  const files = {};
  for (const [k, v] of Object.entries(project.files || {})) files[k] = String(v == null ? "" : v);
  const names = Object.keys(files).sort((a, b) => {
    if (a === "Composition.tsx") return -1;
    if (b === "Composition.tsx") return 1;
    return a.localeCompare(b);
  });
  if (!names.length) {
    const hint = document.createElement("div");
    hint.style.fontSize = "12px";
    hint.style.opacity = "0.75";
    hint.textContent = I18n.t(
      "还没有工程源码。先在上面写需求点「构建」；Agent 写完并经试渲染验证后会固化在这里，之后可手改。",
    );
    ctx.append(hint);
    return;
  }
  let cur = names.indexOf(String(node._rmEditFile || "")) >= 0 ? String(node._rmEditFile) : names[0];
  const sel = document.createElement("select");
  const ta = document.createElement("textarea");
  ta.className = "n-text";
  ta.spellcheck = false;
  ta.rows = 16;
  ta.style.minHeight = "260px";
  ta.style.fontFamily = "ui-monospace, Consolas, monospace";
  ta.style.fontSize = "12px";
  ta.style.resize = "vertical";
  const newName = document.createElement("input");
  newName.type = "text";
  newName.placeholder = I18n.t("新文件名（相对 src/，例如 components/Title.tsx）");
  newName.style.flex = "1";
  const paintFile = () => {
    for (const n of names) {
      const o = document.createElement("option");
      o.value = n;
      o.textContent = n;
      if (n === cur) o.selected = true;
      sel.appendChild(o);
    }
    ta.value = files[cur] || "";
  };
  sel.addEventListener("change", () => {
    cur = sel.value;
    node._rmEditFile = cur;
    ta.value = files[cur] || "";
  });
  ta.addEventListener("input", () => {
    files[cur] = ta.value;
  });
  ctx.field(I18n.t("文件"), sel, {
    tip: I18n.t("工程文件都放在 src/ 下，入口固定 Composition.tsx（必须导出 Main 与 inputs 契约）"),
  });
  ctx.field(I18n.t("源码"), ta, { bare: false });
  const row = document.createElement("div");
  row.style.display = "flex";
  row.style.gap = "8px";
  row.style.flexWrap = "wrap";
  row.style.alignItems = "center";
  const saveBtn = document.createElement("button");
  saveBtn.className = "btn primary";
  saveBtn.type = "button";
  saveBtn.textContent = I18n.t("保存并校验");
  saveBtn.title = I18n.t("写回节点并做静态检查（端子契约会按 inputs 重算；已消失的端子接线会被断开）");
  saveBtn.addEventListener("click", () => {
    const r = remotionApplySourceEdit(node, files);
    if (r.ok) {
      toast(I18n.t("已保存：") + r.contract.length + I18n.t(" 颗端子") + (r.dropped ? I18n.t("；断开 ") + r.dropped + I18n.t(" 条失效接线") : ""), "ok");
    } else {
      toast(I18n.t("静态检查未通过：") + r.errors.join("；"), "err");
    }
    renderCanvas();
    scheduleSave();
  });
  row.appendChild(saveBtn);
  row.appendChild(newName);
  const addBtn = document.createElement("button");
  addBtn.className = "btn";
  addBtn.type = "button";
  addBtn.textContent = I18n.t("新增文件");
  addBtn.addEventListener("click", () => {
    const rel = String(newName.value || "")
      .trim()
      .replace(/\\/g, "/")
      .replace(/^src\//, "");
    if (!rel) {
      toast(I18n.t("请填文件名"), "warn");
      return;
    }
    if (!/\.(tsx|ts|jsx|js|css|json|md|txt)$/i.test(rel)) {
      toast(I18n.t("文件名要有后缀（.tsx / .ts / .css / .json …）"), "warn");
      return;
    }
    files[rel] = files[rel] || "";
    names.push(rel);
    cur = rel;
    node._rmEditFile = rel;
    sel.innerHTML = "";
    /* 重画选择列表（新文件立刻可选） */
    paintFile();
    newName.value = "";
    ta.value = files[cur] || "";
  });
  row.appendChild(addBtn);
  const delBtn = document.createElement("button");
  delBtn.className = "btn";
  delBtn.type = "button";
  delBtn.textContent = I18n.t("删除该文件");
  delBtn.addEventListener("click", () => {
    if (cur === "Composition.tsx") {
      toast(I18n.t("入口文件 Composition.tsx 不能删"), "warn");
      return;
    }
    delete files[cur];
    const at = names.indexOf(cur);
    if (at >= 0) names.splice(at, 1);
    cur = names[0] || "";
    node._rmEditFile = cur;
    sel.innerHTML = "";
    paintFile();
    ta.value = files[cur] || "";
  });
  row.appendChild(delBtn);
  ctx.append(row);
  /* 契约表：只读回显（key / 类型 / 标签 / 数组） */
  const contract = remotionContractOf(node);
  if (contract.length) {
    const box = document.createElement("div");
    box.style.fontSize = "12px";
    box.style.lineHeight = "1.6";
    box.style.marginTop = "4px";
    box.textContent =
      I18n.t("端子契约：") +
      contract
        .map((c, i) => i + ". " + c.key + " (" + c.kind + (c.list ? "[]" : "") + ")" + (c.label ? " " + c.label : ""))
        .join("  ·  ");
    ctx.append(box);
  }
  paintFile();
}

registerNodeSettingsForm("remotion", {
  gearTitle: () => I18n.t("功能说明 / 构建 / 构建 Agent / 源码 / 渲染"),
  summary: (node) =>
    (remotionProjectOf(node).hasSource ? I18n.t("已固化") : I18n.t("未固化")) +
    " · " +
    remotionContractOf(node).length +
    I18n.t(" 端子 · ") +
    remotionMetaText(node),
  build: (ctx) => {
    const node = ctx.node;
    /* 功能说明：与节点板身那颗框同一字段（node.text）。只描述这个节点干什么，
       构建 Agent 不读它 —— 构建需求在「构建…」弹窗里填（node.remotionBuildNote）。 */
    ctx.section(I18n.t("功能说明（与构建无关）"));
    {
      const ta = document.createElement("textarea");
      ta.className = "n-text";
      ta.spellcheck = false;
      ta.rows = 4;
      ta.style.minHeight = "88px";
      ta.style.resize = "vertical";
      ta.placeholder = I18n.t(
        "这个节点是干什么的、什么场景复用它（只作说明，不给 Agent 读；要写构建需求请点下面的「构建…」）",
      );
      ta.value = String(node.text || "");
      ta.addEventListener("input", () => {
        node.text = ta.value;
        ctx.commit();
      });
      ctx.field(I18n.t("功能说明"), ta, {
        tip: I18n.t(
          "纯说明字段：构建 Agent 与运行期都不读它。画面尺寸 / fps / 时长按下面「渲染」设置；素材由端子注入。",
        ),
      });
    }
    ctx.section(I18n.t("构建 / 验证"));
    nsRemotionActionRow(ctx, node);
    ctx.section(I18n.t("构建 Agent 的模型"));
    if (typeof nsAgentFields === "function") nsRemotionBuildAgentFields(ctx, node);
    ctx.section(I18n.t("源码（固化工程）"));
    nsRemotionSourceEditor(ctx, node);
    ctx.section(I18n.t("渲染"));
    const meta = () => syncNodeSettingsValue(node, "mgmeta", remotionMetaText(node));
    nsNumber(
      ctx,
      I18n.t("时长（秒，1–60）"),
      node.duration != null ? node.duration : 5,
      {
        min: 1,
        max: 60,
        step: 1,
        fallback: 5,
        title: I18n.t("时长（秒，1–60）"),
      },
      (v) => {
        node.duration = v;
        meta();
      },
    );
    nsNumber(
      ctx,
      I18n.t("帧率 fps（1–60）"),
      node.fps != null ? node.fps : 30,
      {
        min: 1,
        max: 60,
        step: 1,
        fallback: 30,
        title: I18n.t("帧率（fps，1–60）"),
      },
      (v) => {
        node.fps = v;
        meta();
      },
    );
    nsSelect(
      ctx,
      I18n.t("分辨率"),
      REMOTION_SIZES.map((s) => [
        s,
        typeof sizeAspectLabel === "function" ? sizeAspectLabel(s) : s,
      ]),
      node.size || "1280x720",
      (v) => {
        node.size = v;
        meta();
      },
    );
    /* 这里不再有「老路径：现场生成用的文本模型」三项：运行期一个模型都不调，
       构建 Agent 的路由在上面「构建 Agent 的模型」里（buildProvider / buildModel …）。 */
    /* 随工作流带过来的中间产物（典型就是 Composition.tsx：复用 / 重生成 / 剔除） */
    if (typeof nsArtifactFields === "function") nsArtifactFields(ctx, node);
  },
});

const SUNO_QUICK_STYLES = [
  "Pop",
  "Lo-Fi",
  "国风 / Chinese Folk",
  "Cinematic",
  "Rock",
  "Jazz",
  "Synthwave",
  "Acoustic",
  "R&B",
  "EDM",
];

let _activeSunoPreview = null; // { slotEl, btnEl, trackId }
const _sunoEmbedPrepCache = new Map(); // trackId -> { partition, embedUrl }
const _sunoStreamUrlCache = new Map(); // mediaSrc -> previewUrl
const _sunoHiddenSlots = []; // LRU of hidden cached slotEls (max 6)
const SUNO_PREVIEW_CACHE_MAX = 6;

function pauseSunoSlot(slotEl) {
  if (!slotEl) return;
  slotEl.style.display = "none";
  slotEl.dataset.sunoHidden = "1";
  try {
    const aud = slotEl.querySelector && slotEl.querySelector("audio");
    if (aud && typeof aud.pause === "function") aud.pause();
  } catch {}
  try {
    const wv = slotEl.querySelector && slotEl.querySelector("webview");
    if (wv) {
      if (wv.dataset) wv.dataset.sunoHidden = "1";
      if (typeof wv.setAudioMuted === "function") wv.setAudioMuted(true);
      if (typeof wv.executeJavaScript === "function") {
        void Promise.resolve(
          wv.executeJavaScript("document.querySelectorAll('audio,video').forEach(e=>{try{e.pause();}catch{}})")
        ).catch(() => {});
      }
    }
  } catch {}
}

function resumeSunoSlot(slotEl) {
  if (!slotEl) return;
  slotEl.style.display = "";
  slotEl.dataset.sunoHidden = "0";
  try {
    const aud = slotEl.querySelector && slotEl.querySelector("audio");
    if (aud && typeof aud.play === "function") {
      void Promise.resolve(aud.play()).catch(() => {});
    }
  } catch {}
  try {
    const wv = slotEl.querySelector && slotEl.querySelector("webview");
    if (wv) {
      if (wv.dataset) wv.dataset.sunoHidden = "0";
      if (typeof wv.setAudioMuted === "function") wv.setAudioMuted(false);
    }
  } catch {}
}

function pruneHiddenSunoSlots() {
  for (let i = _sunoHiddenSlots.length - 1; i >= 0; i--) {
    const el = _sunoHiddenSlots[i];
    if (!el || (typeof el.isConnected === "boolean" && !el.isConnected)) {
      try { if (el) el.innerHTML = ""; } catch {}
      _sunoHiddenSlots.splice(i, 1);
    }
  }
  while (_sunoHiddenSlots.length > SUNO_PREVIEW_CACHE_MAX) {
    const oldest = _sunoHiddenSlots.shift();
    if (oldest) {
      try {
        oldest.innerHTML = "";
        if (oldest.dataset) delete oldest.dataset.sunoCachedId;
      } catch {}
    }
  }
}

function stopActiveSunoPreview(destroy) {
  if (_activeSunoPreview) {
    const { slotEl, btnEl } = _activeSunoPreview;
    _activeSunoPreview = null;
    try {
      if (btnEl) {
        btnEl.textContent = I18n.t("▶ 试听");
        btnEl.disabled = false;
      }
    } catch {}
    if (slotEl) {
      if (destroy || !(slotEl.dataset && slotEl.dataset.sunoCachedId)) {
        try {
          slotEl.innerHTML = "";
          if (slotEl.dataset) delete slotEl.dataset.sunoCachedId;
        } catch {}
      } else {
        pauseSunoSlot(slotEl);
        const existingIdx = _sunoHiddenSlots.indexOf(slotEl);
        if (existingIdx >= 0) _sunoHiddenSlots.splice(existingIdx, 1);
        _sunoHiddenSlots.push(slotEl);
      }
    }
  }
  if (destroy) {
    while (_sunoHiddenSlots.length) {
      const el = _sunoHiddenSlots.pop();
      try {
        if (el) {
          el.innerHTML = "";
          if (el.dataset) delete el.dataset.sunoCachedId;
        }
      } catch {}
    }
  } else {
    pruneHiddenSunoSlots();
  }
}

async function mountSunoInlinePlayer(slotEl, track, btnEl) {
  if (!slotEl || !track) return;
  if (_activeSunoPreview && _activeSunoPreview.slotEl === slotEl) {
    stopActiveSunoPreview(false);
    return;
  }
  stopActiveSunoPreview(false);
  const mediaSrc = track.streamUrl || track.audioUrl || "";
  const cacheKey = String(track.id || mediaSrc || "");
  const prevState = { slotEl, btnEl, trackId: track.id || "" };

  // Reuse already-loaded cached <webview> / <audio> in this slot without reloading
  if (
    cacheKey &&
    slotEl.dataset &&
    slotEl.dataset.sunoCachedId === cacheKey &&
    slotEl.children &&
    slotEl.children.length > 0
  ) {
    const idx = _sunoHiddenSlots.indexOf(slotEl);
    if (idx >= 0) _sunoHiddenSlots.splice(idx, 1);
    _activeSunoPreview = prevState;
    resumeSunoSlot(slotEl);
    if (btnEl) {
      btnEl.textContent = I18n.t("⏹ 停止试听");
      btnEl.disabled = false;
    }
    return;
  }

  _activeSunoPreview = prevState;
  if (btnEl) {
    btnEl.textContent = I18n.t("⏹ 停止试听");
    btnEl.disabled = true;
  }
  slotEl.style.display = "";
  slotEl.dataset.sunoHidden = "0";
  slotEl.innerHTML = "";
  const loading = document.createElement("div");
  loading.className = "hint";
  loading.style.cssText = "font-size:10px;padding:3px 0";
  loading.textContent = I18n.t("正在加载试听…");
  slotEl.appendChild(loading);
  try {
    if (mediaSrc && window.api && window.api.sunoMcpPreviewUrl) {
      let previewUrl = _sunoStreamUrlCache.get(mediaSrc) || "";
      if (!previewUrl) {
        const r = await window.api.sunoMcpPreviewUrl({ url: mediaSrc });
        if (_activeSunoPreview !== prevState) return;
        if (!r || !r.ok || !r.previewUrl) {
          throw new Error((r && r.error) || I18n.t("试听流创建失败"));
        }
        previewUrl = r.previewUrl;
        _sunoStreamUrlCache.set(mediaSrc, previewUrl);
      }
      if (_activeSunoPreview !== prevState) return;
      slotEl.innerHTML = "";
      const aud = document.createElement("audio");
      aud.controls = true;
      aud.autoplay = true;
      aud.preload = "auto";
      aud.src = previewUrl;
      aud.style.cssText = "width:100%;height:30px";
      slotEl.appendChild(aud);
      slotEl.dataset.sunoCachedId = cacheKey;
      return;
    }
    if (track.id && window.api && window.api.sunoMcpPrepareEmbed) {
      let prep = _sunoEmbedPrepCache.get(track.id) || null;
      if (!prep) {
        const r = await window.api.sunoMcpPrepareEmbed({ trackId: track.id });
        if (_activeSunoPreview !== prevState) return;
        if (!r || !r.ok || !r.embedUrl) {
          throw new Error((r && r.error) || I18n.t("无法创建 Suno 在线试听播放器"));
        }
        prep = { partition: r.partition || "persist:suno-preview", embedUrl: r.embedUrl };
        _sunoEmbedPrepCache.set(track.id, prep);
      }
      if (_activeSunoPreview !== prevState) return;
      slotEl.innerHTML = "";
      const wv = document.createElement("webview");
      wv.setAttribute("partition", prep.partition);
      wv.setAttribute("src", prep.embedUrl);
      wv.dataset.sunoHidden = "0";
      wv.style.cssText = "width:100%;height:152px;border-radius:8px;overflow:hidden;background:#111;display:block";
      wv.addEventListener("mousedown", (ev) => ev.stopPropagation());
      wv.addEventListener("media-started-playing", () => {
        if (wv.dataset && wv.dataset.sunoHidden === "1") {
          try { if (typeof wv.setAudioMuted === "function") wv.setAudioMuted(true); } catch {}
          try {
            if (typeof wv.executeJavaScript === "function") {
              void Promise.resolve(
                wv.executeJavaScript("document.querySelectorAll('audio,video').forEach(e=>{try{e.pause();}catch{}})")
              ).catch(() => {});
            }
          } catch {}
        }
      });
      slotEl.appendChild(wv);
      slotEl.dataset.sunoCachedId = cacheKey;
      return;
    }
    throw new Error(I18n.t("该曲目暂无可用试听地址或 ID"));
  } catch (err) {
    if (_activeSunoPreview !== prevState) return;
    slotEl.innerHTML = "";
    if (slotEl.dataset) delete slotEl.dataset.sunoCachedId;
    const msg = String((err && err.message) || err);
    if (typeof toast === "function") toast(msg, "err");
    stopActiveSunoPreview(true);
  } finally {
    if (_activeSunoPreview === prevState && btnEl) btnEl.disabled = false;
  }
}

const SUNO_UNLOCKED_BTN_CSS = "background:#2e8b57;border-color:#2e8b57;color:#fff";
function makeSunoUnlockedBadge() {
  const b = document.createElement("span");
  b.style.cssText = "font-size:9.5px;padding:1px 5px;border-radius:4px;background:rgba(46,139,87,0.2);color:#3ec97d;border:1px solid rgba(46,139,87,0.45);flex-shrink:0;white-space:nowrap";
  b.textContent = I18n.t("✓ 已解锁");
  b.title = I18n.t("该曲目已解锁，可免费重新下载");
  return b;
}
function paintSunoQuotaEl(el) {
  if (!el) return;
  const st = (typeof S === "object" && S && S._sunoQuota) || null;
  if (!st || (st.loading && !st.data)) {
    el.textContent = I18n.t("额度加载中…");
    return;
  }
  const d = st.data;
  if (!d || d.ok === false) {
    el.textContent = I18n.t("额度暂不可用");
    return;
  }
  if (!d.loggedIn) {
    el.textContent = I18n.t("未登录 Suno");
    return;
  }
  const parts = [];
  if (d.creditsRemaining != null) parts.push(I18n.t("积分: ") + String(d.creditsRemaining));
  if (d.downloadCreditsRemaining != null) parts.push(I18n.t("下载额度: ") + String(d.downloadCreditsRemaining));
  if (d.planName) parts.push(String(d.planName));
  el.textContent = parts.length ? parts.join(" · ") : I18n.t("已登录 Suno");
}
async function refreshSunoQuota(force) {
  if (typeof window === "undefined" || !window.api || !window.api.sunoMcpQuota) return null;
  if (typeof S !== "object" || !S) return null;
  const cur = S._sunoQuota || { data: null, loading: false, fetchedAt: 0 };
  if (cur.loading) return cur.data;
  if (!force && cur.data && Date.now() - cur.fetchedAt < 60000) return cur.data;
  S._sunoQuota = { data: cur.data, loading: true, fetchedAt: cur.fetchedAt };
  try {
    const r = await window.api.sunoMcpQuota({ force: !!force });
    S._sunoQuota = { data: r, loading: false, fetchedAt: Date.now() };
  } catch (e) {
    S._sunoQuota = { data: { ok: false, error: String(e) }, loading: false, fetchedAt: Date.now() };
  }
  try {
    document.querySelectorAll(".suno-quota-text").forEach(paintSunoQuotaEl);
  } catch {}
  return S._sunoQuota.data;
}

/* ── 节点 Body 顶端平台额度条（所有支持查额度的 MCP 平台共用） ── */
const _nodePlatQuotaInFlight = new Map();
function platformSupportsNodeQuota(prov, node) {
  if (!prov || typeof prov !== "object") return false;
  if (String(prov.source || "") === "mtnode-relay") {
    if (node && node.kind !== "proc_video") return false;
    return typeof providerSupportsVideo === "function" &&
      providerSupportsVideo(typeof S === "object" && S ? S.config : null, prov);
  }
  const t = String(prov.type || "").trim();
  const isMcp =
    typeof isMcpVideoType === "function"
      ? isMcpVideoType(t)
      : t === "video_kling_mcp" ||
        t === "video_libtv_mcp" ||
        t === "video_runninghub_mcp" ||
        t === "video_vidu_mcp" ||
        t === "video_jimeng_mcp" ||
        t === "video_tapnow_mcp" ||
        t === "video_updream_mcp";
  if (!isMcp) return false;
  // 确认官方 MCP 暂不支持查额的平台，以及无余额接口的火山方舟 API 通道不显示
  if (t === "video_libtv_mcp" || t === "video_vidu_mcp") return false;
  if (t === "video_jimeng_mcp" && (!prov.videoChannel || prov.videoChannel === "ark")) return false;
  return true;
}
function getSharedPlatformQuotaCache() {
  if (typeof _videoPlatformStatusCache !== "undefined" && _videoPlatformStatusCache) {
    return _videoPlatformStatusCache;
  }
  if (typeof S === "object" && S) {
    if (!S._platformQuotaCache) S._platformQuotaCache = new Map();
    return S._platformQuotaCache;
  }
  return new Map();
}
function formatNodePlatformQuotaText(prov, st) {
  if (!st) return { text: I18n.t("额度加载中…"), title: "" };
  if (st.fallbackNoIpc) return { text: I18n.t("额度暂不可用"), title: "" };
  if (st.ok === false && !st.loggedIn) return { text: I18n.t("额度暂不可用"), title: String(st.error || "") };
  if (st.expired) return { text: I18n.t("授权已过期"), title: String(st.error || "") };
  if (!st.loggedIn) return { text: I18n.t("未登录 ") + String((prov && prov.name) || ""), title: "" };
  if (typeof formatVideoPlatformQuotaSummary === "function") {
    const sum = formatVideoPlatformQuotaSummary(prov, st);
    const nonMuted = (sum.pills || []).filter((x) => x && x.kind !== "muted");
    if (nonMuted.length) {
      const tip = (sum.detailRows || []).map((r) => r.label + ": " + r.value).join("\n");
      const tier = (st.account && st.account.tier) || (st.credits && st.credits.membershipTypeDescription) || "";
      const parts = nonMuted.map((x) => x.text);
      if (tier) parts.push(String(tier));
      return { text: parts.join(" · "), title: tip || parts.join(" · ") };
    }
  }
  const cr = st.credits && typeof st.credits === "object" ? st.credits : null;
  if (cr) {
    const val =
      cr.availableRemainCredits ??
      cr.balance ??
      cr.balance_credits ??
      cr.remainingCredits ??
      cr.creditBalance ??
      cr.remaining_tapies ??
      cr.credits;
    if (val !== undefined && val !== null && String(val).trim() !== "") {
      const unit = cr.unit || I18n.t("积分");
      return { text: unit + " " + String(val), title: unit + ": " + String(val) };
    }
  }
  return { text: I18n.t("暂未返回额度"), title: String((prov && prov.name) || "") };
}
function paintNodePlatformQuotaEl(el) {
  if (!el) return;
  const pid = String((el.dataset && el.dataset.providerId) || "");
  if (!pid) return;
  const prov = ((typeof S === "object" && S && S.config && S.config.providers) || []).find(
    (p) => p && String(p.id) === pid,
  );
  if (prov && String(prov.source || "") === "mtnode-relay") {
    const m =
      typeof MtRelay !== "undefined" && MtRelay.meta
        ? MtRelay.meta(prov)
        : (prov.relay || {});
    const totalYuan = Number(m.totalYuan != null ? m.totalYuan : m.balanceYuan) || 0;
    el.textContent = "";
    el.appendChild(document.createTextNode(I18n.t("剩余鲸圆币") + " "));
    if (typeof MtCoin !== "undefined" && typeof MtCoin.balanceEl === "function") {
      const b = MtCoin.balanceEl(totalYuan);
      b.style.fontSize = "inherit";
      b.style.verticalAlign = "baseline";
      el.appendChild(b);
    } else {
      el.appendChild(document.createTextNode(String(Math.round(totalYuan / 0.02))));
    }
    if (m.blocked) {
      el.appendChild(document.createTextNode(" · " + I18n.t("余额不足")));
    }
    const modelId = String((el.dataset && el.dataset.model) || "");
    const nodeRes = String((el.dataset && el.dataset.resolution) || "720P").toUpperCase();
    const nodeDur = el.dataset && el.dataset.duration != null ? Number(el.dataset.duration) : 5;
    const q = typeof window.costRelayVideoQuote === "function"
      ? window.costRelayVideoQuote(prov, modelId, nodeRes, nodeDur)
      : null;
    if (q) {
      el.appendChild(document.createTextNode(" (¥" + totalYuan.toFixed(2) + ") · " + q.selRes + " " + q.sel.coinsPerSec + "币/s(¥" + q.sel.yuanStr + ")"));
      if (!q.isAuto) {
        el.appendChild(document.createTextNode(" · 约" + q.estCoins + "币(¥" + q.estYuan.toFixed(2) + ")"));
      }
    } else {
      el.appendChild(document.createTextNode(" (¥" + totalYuan.toFixed(2) + ")"));
    }
    let tip = I18n.t("剩余鲸圆币") + "（¥" + totalYuan.toFixed(4) + "）";
    if (q) {
      tip += "\n" + q.tierLine + "\n" + q.estimateLine;
    } else {
      const pInfo = m.prices && modelId ? m.prices[modelId] : null;
      if (pInfo && pInfo.kind === "video") {
        tip += "\n480P: ¥" + Number(pInfo.perSec480p || 0).toFixed(3) + "/s · 720P: ¥" + Number(pInfo.perSec720p || 0).toFixed(3) + "/s · 1080P: ¥" + Number(pInfo.perSec1080p || 0).toFixed(3) + "/s";
      }
    }
    el.title = tip;
    return;
  }
  const cache = getSharedPlatformQuotaCache();
  const entry = cache.get(pid);
  const fallbackCache =
    prov && prov.acctCache && (prov.acctCache.loggedIn || prov.acctCache.expired) ? prov.acctCache : null;
  const formatted = formatNodePlatformQuotaText(prov, (entry && entry.st) || fallbackCache);
  el.textContent = formatted.text;
  el.title = formatted.title || formatted.text;
}
let _relayQuotaSubBound = false;
function ensureRelayQuotaSub() {
  if (_relayQuotaSubBound) return;
  if (typeof MtRelay !== "undefined" && typeof MtRelay.onChange === "function") {
    _relayQuotaSubBound = true;
    MtRelay.onChange(() => {
      try {
        document.querySelectorAll(".n-plat-quota-text").forEach((el) => {
          const pid = String((el.dataset && el.dataset.providerId) || "");
          if (pid === "mtnode-relay") paintNodePlatformQuotaEl(el);
        });
      } catch {}
    });
  }
}
async function refreshNodePlatformQuota(prov, force) {
  if (!prov || !prov.id || !platformSupportsNodeQuota(prov)) return null;
  if (String(prov.source || "") === "mtnode-relay") {
    ensureRelayQuotaSub();
    const cache = getSharedPlatformQuotaCache();
    const cur = cache.get(prov.id);
    if (!force && cur && Date.now() - cur.fetchedAt < 60000) return cur.st || null;
    if (_nodePlatQuotaInFlight.has(prov.id)) return await _nodePlatQuotaInFlight.get(prov.id);
    if (typeof MtRelay === "undefined" || typeof MtRelay.sync !== "function") return null;
    const task = (async () => {
      try {
        const res = await MtRelay.sync({ force: true });
        cache.set(prov.id, { st: res, fetchedAt: Date.now() });
        return res;
      } finally {
        _nodePlatQuotaInFlight.delete(prov.id);
        try {
          document.querySelectorAll(".n-plat-quota-text").forEach((el) => {
            if (String((el.dataset && el.dataset.providerId) || "") === String(prov.id)) {
              paintNodePlatformQuotaEl(el);
            }
          });
        } catch {}
      }
    })();
    _nodePlatQuotaInFlight.set(prov.id, task);
    return await task;
  }
  const cache = getSharedPlatformQuotaCache();
  const cur = cache.get(prov.id);
  if (!force && cur && cur.st && Date.now() - cur.fetchedAt < 60000) return cur.st;
  if (_nodePlatQuotaInFlight.has(prov.id)) return await _nodePlatQuotaInFlight.get(prov.id);
  const isKling = prov.type === "video_kling_mcp";
  const hasApi = isKling
    ? !!(typeof window !== "undefined" && window.api && window.api.klingMcpStatus)
    : !!(typeof window !== "undefined" && window.api && window.api.videoMcpStatus);
  if (!hasApi) return null;
  const task = (async () => {
    try {
      const payload = isKling
        ? {
            providerId: prov.id,
            baseUrl: prov.baseUrl,
            videoChannel: prov.videoChannel,
            refresh: !!force,
          }
        : {
            type: prov.type,
            providerId: prov.id,
            baseUrl: prov.baseUrl,
            videoChannel: prov.videoChannel,
            apiKey: prov.apiKey || "",
            refresh: !!force,
          };
      const st = isKling
        ? await window.api.klingMcpStatus(payload)
        : await window.api.videoMcpStatus(payload);
      const norm = st || { ok: false, loggedIn: false };
      if (
        norm.ok === false &&
        !norm.loggedIn &&
        !norm.expired &&
        prov.acctCache &&
        (prov.acctCache.loggedIn || prov.acctCache.expired)
      ) {
        const kept = Object.assign(
          { ok: true, fromCache: true, stale: true, lastError: norm.error || "" },
          prov.acctCache,
        );
        cache.set(prov.id, { st: kept, fetchedAt: Date.now() });
        return kept;
      }
      cache.set(prov.id, { st: norm, fetchedAt: Date.now() });
      if (typeof persistVideoPlatformAcctCache === "function") {
        persistVideoPlatformAcctCache(prov, norm);
      }
      return norm;
    } catch (e) {
      const errMsg = String((e && e.message) || e);
      if (prov.acctCache && (prov.acctCache.loggedIn || prov.acctCache.expired)) {
        const kept = Object.assign(
          { ok: true, fromCache: true, stale: true, lastError: errMsg },
          prov.acctCache,
        );
        cache.set(prov.id, { st: kept, fetchedAt: Date.now() });
        return kept;
      }
      const failSt = { ok: false, loggedIn: false, error: errMsg };
      cache.set(prov.id, { st: failSt, fetchedAt: Date.now() });
      return failSt;
    } finally {
      _nodePlatQuotaInFlight.delete(prov.id);
      try {
        document.querySelectorAll(".n-plat-quota-text").forEach((el) => {
          if (String((el.dataset && el.dataset.providerId) || "") === String(prov.id)) {
            paintNodePlatformQuotaEl(el);
          }
        });
      } catch {}
    }
  })();
  _nodePlatQuotaInFlight.set(prov.id, task);
  return await task;
}
function buildNodePlatformQuotaBar(node) {
  if (!node || (node.kind !== "proc_video" && node.kind !== "proc_image")) return null;
  const prov = ((typeof S === "object" && S && S.config && S.config.providers) || []).find(
    (p) => p && String(p.id) === String(node.providerId || ""),
  );
  if (!platformSupportsNodeQuota(prov, node)) return null;
  const bar = document.createElement("div");
  bar.className = "n-plat-quota-bar";
  const txt = document.createElement("span");
  txt.className = "hint n-plat-quota-text";
  txt.dataset.providerId = String(prov.id);
  if (node.model) txt.dataset.model = String(node.model);
  if (node.kind === "proc_video") {
    txt.dataset.resolution = String(node.videoResolution || "720P");
    txt.dataset.duration = String(node.videoDuration == null ? 5 : node.videoDuration);
  }
  paintNodePlatformQuotaEl(txt);
  const refBtn = document.createElement("button");
  refBtn.type = "button";
  refBtn.className = "mini n-plat-quota-ref";
  refBtn.textContent = "↻";
  refBtn.title = String(prov.source || "") === "mtnode-relay" ? I18n.t("刷新余额") : I18n.t("刷新平台额度");
  refBtn.addEventListener("mousedown", (ev) => ev.stopPropagation());
  refBtn.onclick = (ev) => {
    ev.stopPropagation();
    txt.textContent = I18n.t("刷新中…");
    void refreshNodePlatformQuota(prov, true);
  };
  bar.appendChild(txt);
  bar.appendChild(refBtn);
  void refreshNodePlatformQuota(prov, false);
  return bar;
}

function openSunoTrackDetailDialog(node, track, opts) {
  if (!track) return;
  const o = opts && typeof opts === "object" ? opts : {};
  const hasBack = typeof o.onBack === "function";
  stopActiveSunoPreview(true);
  if (typeof setOverlayCloseHook === "function") setOverlayCloseHook(null);
  openOverlay((track.title || I18n.t("Suno 曲目详情")) + (track.duration ? ` · ${Math.round(Number(track.duration))}s` : ""), { persistent: true });
  let suppressBack = false;
  if (hasBack && typeof setOverlayCloseHook === "function") {
    setOverlayCloseHook(() => {
      stopActiveSunoPreview(true);
      if (suppressBack) return;
      setTimeout(() => { o.onBack(); }, 0);
    });
  }
  const body = $("#ovBody");
  body.style.cssText = "display:flex;flex-direction:column;gap:10px;max-height:70vh;overflow:auto";

  const head = document.createElement("div");
  head.style.cssText = "display:flex;gap:12px;align-items:flex-start";
  const coverSrc = track.coverProxyUrl || track.imageUrl || "";
  if (coverSrc) {
    const img = document.createElement("img");
    img.src = coverSrc;
    img.loading = "lazy";
    img.alt = track.title || "";
    img.style.cssText = "width:72px;height:72px;border-radius:8px;object-fit:cover;flex-shrink:0;background:rgba(128,128,128,0.12)";
    img.onerror = () => { img.style.display = "none"; };
    head.appendChild(img);
  }
  const meta = document.createElement("div");
  meta.style.cssText = "display:flex;flex-direction:column;gap:4px;min-width:0;flex:1";
  const tRow = document.createElement("div");
  tRow.style.cssText = "display:flex;align-items:center;gap:6px;flex-wrap:wrap";
  const tEl = document.createElement("div");
  tEl.style.cssText = "font-weight:700;font-size:14px";
  tEl.textContent = track.title || I18n.t("Suno 曲目");
  tRow.appendChild(tEl);
  if (track.downloaded) tRow.appendChild(makeSunoUnlockedBadge());
  meta.appendChild(tRow);
  if (track.tags) {
    const tg = document.createElement("div");
    tg.className = "hint";
    tg.textContent = track.tags;
    meta.appendChild(tg);
  }
  const badgeLine = document.createElement("div");
  badgeLine.className = "hint";
  badgeLine.style.fontSize = "11px";
  const bp = [];
  if (track.model) bp.push(track.model);
  if (track.duration) bp.push(`${Math.round(Number(track.duration))}s`);
  if (track.id) bp.push(`ID: ${track.id}`);
  badgeLine.textContent = bp.join(" · ");
  meta.appendChild(badgeLine);
  head.appendChild(meta);
  body.appendChild(head);

  const audioBox = document.createElement("div");
  const playerSlot = document.createElement("div");
  playerSlot.style.cssText = "margin-top:6px";
  const mediaSrc = track.streamUrl || track.audioUrl || "";
  if (mediaSrc || track.id) {
    const pvBtn = document.createElement("button");
    pvBtn.type = "button";
    pvBtn.className = "btn btn-sm";
    pvBtn.textContent = I18n.t("▶ 试听");
    pvBtn.onclick = () => {
      void mountSunoInlinePlayer(playerSlot, track, pvBtn);
    };
    audioBox.appendChild(pvBtn);
  }
  audioBox.appendChild(playerSlot);
  body.appendChild(audioBox);

  if (track.lyrics) {
    const lyrLbl = document.createElement("div");
    lyrLbl.style.cssText = "font-weight:600;font-size:12px";
    lyrLbl.textContent = I18n.t("歌词 / 提示词");
    body.appendChild(lyrLbl);
    const lyrBox = document.createElement("textarea");
    lyrBox.readOnly = true;
    lyrBox.value = track.lyrics;
    lyrBox.style.cssText = "width:100%;min-height:110px;font-size:12px;line-height:1.5";
    body.appendChild(lyrBox);
  }

  const extSec = document.createElement("div");
  extSec.style.cssText = "padding-top:10px;border-top:1px solid var(--border);display:flex;flex-direction:column;gap:6px";
  const extTitle = document.createElement("div");
  extTitle.style.cssText = "font-weight:600;font-size:12px";
  extTitle.textContent = I18n.t("续写（Extend）");
  extSec.appendChild(extTitle);

  const extRow = document.createElement("label");
  extRow.className = "n-field";
  extRow.style.cssText = "flex-direction:row;align-items:center;gap:8px";
  extRow.appendChild(document.createTextNode(I18n.t("起始时间（秒）")));
  const atInp = document.createElement("input");
  atInp.type = "number";
  atInp.min = "0";
  atInp.step = "1";
  atInp.style.width = "90px";
  atInp.value = String(Math.max(0, Math.floor((Number(track.duration) || 60) - 5)));
  extRow.appendChild(atInp);
  extSec.appendChild(extRow);

  const extPromptInp = document.createElement("textarea");
  extPromptInp.placeholder = I18n.t("输入续写歌词或段落描述（可选）");
  extPromptInp.style.cssText = "width:100%;min-height:60px;font-size:12px";
  extSec.appendChild(extPromptInp);

  const extBtn = document.createElement("button");
  extBtn.type = "button";
  extBtn.className = "mini primary";
  extBtn.style.alignSelf = "flex-start";
  extBtn.textContent = I18n.t("续写生成");
  extBtn.onclick = async () => {
    if (typeof extendSunoCandidate === "function") {
      closeOverlay();
      void extendSunoCandidate(node, track, Number(atInp.value) || 0, extPromptInp.value);
    }
  };
  extSec.appendChild(extBtn);
  body.appendChild(extSec);

  const foot = $("#ovFoot");
  foot.innerHTML = "";
  const mkFootBtn = (txt, cls, fn) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = cls || "mini";
    b.textContent = txt;
    b.onclick = fn;
    foot.appendChild(b);
  };
  mkFootBtn(I18n.t("复用提示词与风格"), "mini", () => {
    if (track.lyrics) node.prompt = track.lyrics;
    if (track.tags) node.sunoStyle = track.tags;
    if (track.title) node.sunoTitle = track.title;
    if (typeof scheduleSave === "function") scheduleSave();
    if (typeof S === "object" && S) S._renderSig = null;
    if (typeof renderCanvas === "function") renderCanvas();
    if (typeof toast === "function") toast(I18n.t("已填充到当前节点"), "ok");
  });
  if (track.songUrl) {
    mkFootBtn(I18n.t("网页打开"), "mini", () => {
      if (window.api && window.api.openExternal) window.api.openExternal(track.songUrl);
    });
  }
  const mkAdoptBtn = (label, fmt) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "mini" + (fmt === "mp3" && track.downloaded ? "" : " primary");
    if (fmt === "mp3" && track.downloaded) b.style.cssText = SUNO_UNLOCKED_BTN_CSS;
    b.textContent = label;
    b.title = track.downloaded ? I18n.t("已解锁 · 免费重新下载") : I18n.t("未解锁 · 下载将消耗 1 个下载额度");
    b.onclick = () => {
      suppressBack = true;
      stopActiveSunoPreview(true);
      if (typeof setOverlayCloseHook === "function") setOverlayCloseHook(null);
      closeOverlay();
      if (typeof adoptSunoCandidate === "function") {
        void adoptSunoCandidate(node, track, fmt, {
          onCancel: () => openSunoTrackDetailDialog(node, track, o),
        });
      }
    };
    foot.appendChild(b);
  };
  mkAdoptBtn(I18n.t("采纳 MP3"), "mp3");
  mkAdoptBtn(I18n.t("采纳 WAV"), "wav");
  mkFootBtn(hasBack ? I18n.t("返回曲库") : I18n.t("关闭"), "mini", () => {
    stopActiveSunoPreview(true);
    if (hasBack) {
      suppressBack = true;
      if (typeof setOverlayCloseHook === "function") setOverlayCloseHook(null);
      o.onBack();
      return;
    }
    closeOverlay();
  });
}

function openSunoLibraryDialog(node, opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  stopActiveSunoPreview(true);
  if (typeof setOverlayCloseHook === "function") setOverlayCloseHook(null);
  openOverlay(I18n.t("Suno 曲库"), { persistent: true });
  const body = $("#ovBody");
  body.style.cssText = "display:flex;flex-direction:column;gap:8px;max-height:72vh";

  const bar = document.createElement("div");
  bar.style.cssText = "display:flex;gap:6px;align-items:center";
  const qInp = document.createElement("input");
  qInp.type = "text";
  qInp.value = String(o.query || "");
  qInp.placeholder = I18n.t("搜索歌名、风格或任务 ID…");
  qInp.style.flex = "1";
  const searchBtn = document.createElement("button");
  searchBtn.type = "button";
  searchBtn.className = "mini primary";
  searchBtn.textContent = I18n.t("同步刷新");
  bar.appendChild(qInp);
  bar.appendChild(searchBtn);
  body.appendChild(bar);

  const hintEl = document.createElement("div");
  hintEl.className = "hint";
  hintEl.style.fontSize = "11px";
  body.appendChild(hintEl);

  const listEl = document.createElement("div");
  listEl.style.cssText = "display:flex;flex-direction:column;gap:6px;overflow:auto;flex:1;padding-right:2px";
  body.appendChild(listEl);

  const moreBtn = document.createElement("button");
  moreBtn.type = "button";
  moreBtn.className = "mini";
  moreBtn.style.cssText = "align-self:center;display:none;margin-top:2px";
  moreBtn.textContent = I18n.t("加载更多");
  body.appendChild(moreBtn);

  let _nextCursor = "";
  let _loading = false;

  const renderTracks = (tracks) => {
    stopActiveSunoPreview(true);
    listEl.innerHTML = "";
    if (!tracks.length) {
      const em = document.createElement("div");
      em.className = "hint";
      em.style.padding = "12px 0";
      em.textContent = I18n.t("暂无匹配曲目");
      listEl.appendChild(em);
      return;
    }
    for (const tr of tracks) {
      const wrap = document.createElement("div");
      wrap.style.cssText =
        "display:flex;flex-direction:column;gap:6px;padding:8px;border:1px solid var(--border);border-radius:6px;background:rgba(128,128,128,0.04)";
      const row = document.createElement("div");
      row.style.cssText = "display:flex;gap:8px;align-items:center";
      const coverSrc = tr.coverProxyUrl || tr.imageUrl || "";
      if (coverSrc) {
        const img = document.createElement("img");
        img.src = coverSrc;
        img.loading = "lazy";
        img.alt = tr.title || "";
        img.style.cssText = "width:42px;height:42px;border-radius:6px;object-fit:cover;flex-shrink:0;background:rgba(128,128,128,0.12)";
        img.onerror = () => { img.style.display = "none"; };
        row.appendChild(img);
      }
      const info = document.createElement("div");
      info.style.cssText = "flex:1;min-width:0;display:flex;flex-direction:column;gap:2px";
      const nmRow = document.createElement("div");
      nmRow.style.cssText = "display:flex;align-items:center;gap:6px;min-width:0";
      const nm = document.createElement("div");
      nm.style.cssText = "font-weight:600;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0";
      nm.textContent = tr.title || tr.id || I18n.t("Suno 曲目");
      nmRow.appendChild(nm);
      if (tr.downloaded) nmRow.appendChild(makeSunoUnlockedBadge());
      const sub = document.createElement("div");
      sub.className = "hint";
      sub.style.cssText = "font-size:10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
      sub.textContent = [tr.tags, tr.duration ? `${Math.round(Number(tr.duration))}s` : "", tr.model].filter(Boolean).join(" · ");
      info.appendChild(nmRow);
      info.appendChild(sub);
      row.appendChild(info);

      const previewSlot = document.createElement("div");

      const acts = document.createElement("div");
      acts.style.cssText = "display:flex;gap:4px;flex-wrap:wrap;flex-shrink:0";
      if (tr.streamUrl || tr.audioUrl || tr.id) {
        const bPlay = document.createElement("button");
        bPlay.type = "button";
        bPlay.className = "mini";
        bPlay.textContent = I18n.t("▶ 试听");
        bPlay.title = I18n.t("在线试听（不消耗下载额度）");
        bPlay.onclick = () => { void mountSunoInlinePlayer(previewSlot, tr, bPlay); };
        acts.appendChild(bPlay);
      }
      const bDet = document.createElement("button");
      bDet.type = "button";
      bDet.className = "mini";
      bDet.textContent = I18n.t("详情");
      bDet.onclick = () => openSunoTrackDetailDialog(node, tr, {
        onBack: () => openSunoLibraryDialog(node, { query: qInp.value }),
      });
      acts.appendChild(bDet);

      const bMp3 = document.createElement("button");
      bMp3.type = "button";
      bMp3.className = tr.downloaded ? "mini" : "mini primary";
      if (tr.downloaded) bMp3.style.cssText = SUNO_UNLOCKED_BTN_CSS;
      bMp3.textContent = "MP3";
      bMp3.title = tr.downloaded ? I18n.t("已解锁 · 免费重新下载 MP3") : I18n.t("未解锁 · 下载将消耗 1 个下载额度");
      bMp3.onclick = () => {
        stopActiveSunoPreview(true);
        closeOverlay();
        if (typeof adoptSunoCandidate === "function") {
          void adoptSunoCandidate(node, tr, "mp3", {
            onCancel: () => openSunoLibraryDialog(node, { query: qInp.value }),
          });
        }
      };
      const bWav = document.createElement("button");
      bWav.type = "button";
      bWav.className = "mini";
      bWav.textContent = "WAV";
      bWav.title = tr.downloaded ? I18n.t("已解锁 · 免费重新下载 WAV") : I18n.t("未解锁 · 下载将消耗 1 个下载额度");
      bWav.onclick = () => {
        stopActiveSunoPreview(true);
        closeOverlay();
        if (typeof adoptSunoCandidate === "function") {
          void adoptSunoCandidate(node, tr, "wav", {
            onCancel: () => openSunoLibraryDialog(node, { query: qInp.value }),
          });
        }
      };
      acts.appendChild(bMp3);
      acts.appendChild(bWav);
      row.appendChild(acts);
      wrap.appendChild(row);
      wrap.appendChild(previewSlot);
      listEl.appendChild(wrap);
    }
  };

  const callLib = async (mode, extra) => {
    if (!window.api || !window.api.sunoMcpLibrary) {
      hintEl.textContent = I18n.t("Suno 曲库接口不可用");
      return null;
    }
    const q = qInp.value.trim();
    const r = await window.api.sunoMcpLibrary(Object.assign({ query: q, mode }, extra || {}));
    if (!r || r.ok === false) {
      hintEl.textContent = (r && r.error) || I18n.t("读取曲库失败");
      return null;
    }
    _nextCursor = r.nextCursor || "";
    moreBtn.style.display = r.hasMore && !q ? "" : "none";
    return r;
  };

  const syncIncremental = async (silentCacheFirst) => {
    if (_loading) return;
    _loading = true;
    searchBtn.disabled = true;
    moreBtn.disabled = true;
    try {
      const q = qInp.value.trim();
      if (silentCacheFirst && !q) {
        const cr = await callLib("cache", { limit: 40 });
        if (cr && Array.isArray(cr.tracks) && cr.tracks.length) {
          renderTracks(cr.tracks);
          hintEl.textContent = I18n.t("已加载本地缓存 {n} 首 · 正在增量同步…", { n: String(cr.tracks.length) });
        } else {
          hintEl.textContent = I18n.t("正在读取曲库…");
        }
      } else {
        hintEl.textContent = q ? I18n.t("正在检索曲库…") : I18n.t("正在增量同步曲库…");
      }
      const r = await callLib(q ? "search" : "incremental", { limit: q ? 25 : 20 });
      if (!r) return;
      const tracks = Array.isArray(r.tracks) ? r.tracks : [];
      if (r.source === "remote") {
        if (q) {
          hintEl.textContent = I18n.t("搜索结果：共 {n} 首", { n: String(tracks.length) });
        } else if (Number(r.addedCount) > 0) {
          hintEl.textContent = I18n.t("已增量同步 · 新增 {a} 首 · 共 {n} 首", { a: String(r.addedCount), n: String(tracks.length) });
        } else {
          hintEl.textContent = I18n.t("已是最新 · 共 {n} 首", { n: String(tracks.length) });
        }
      } else if (r.source === "cache") {
        hintEl.textContent = I18n.t("本地缓存（共 {n} 首）", { n: String(tracks.length) });
      } else {
        hintEl.textContent = I18n.t("来源：本机任务记录（共 {n} 条）", { n: String(tracks.length) });
      }
      if (!silentCacheFirst || Number(r.addedCount) > 0 || !listEl.children.length) {
        renderTracks(tracks);
      }
    } finally {
      _loading = false;
      searchBtn.disabled = false;
      moreBtn.disabled = false;
    }
  };

  moreBtn.onclick = async () => {
    if (_loading || !_nextCursor) return;
    _loading = true;
    moreBtn.disabled = true;
    hintEl.textContent = I18n.t("正在加载更多曲目…");
    try {
      const r = await callLib("more", { cursor: _nextCursor, limit: 20 });
      if (!r) return;
      const tracks = Array.isArray(r.tracks) ? r.tracks : [];
      renderTracks(tracks);
      hintEl.textContent = I18n.t("已加载 {n} 首", { n: String(tracks.length) });
    } finally {
      _loading = false;
      moreBtn.disabled = false;
    }
  };

  searchBtn.onclick = () => { void syncIncremental(false); };
  qInp.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); void syncIncremental(false); }
  });
  const foot = $("#ovFoot");
  foot.innerHTML = "";
  const cls = document.createElement("button");
  cls.type = "button";
  cls.className = "mini";
  cls.textContent = I18n.t("关闭");
  cls.onclick = () => {
    stopActiveSunoPreview(true);
    closeOverlay();
  };
  foot.appendChild(cls);
  void syncIncremental(true);
}

registerNodeSettingsForm("suno_gen", {
  gearTitle: () => I18n.t("音乐模型 / 风格 / 创意度 / 排除风格 / 人声 / 代理"),
  summary: (node) => {
    const vocal = node.sunoInstrumental ? I18n.t("纯音乐") : I18n.t("人声");
    const fmt = String(node.sunoFormat || "mp3").toUpperCase();
    const pv = node.sunoPreviewFirst !== false ? I18n.t("先试听") : I18n.t("直下");
    return `${vocal} · ${fmt} · ${pv}`;
  },
  build: (ctx) => {
    const node = ctx.node;
    ctx.section(I18n.t("音乐模型与账号"));
    nsProviderModelFields(ctx, node);

    const authRow = document.createElement("div");
    authRow.style.cssText = "display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-bottom:6px";
    const stTxt = document.createElement("span");
    stTxt.className = "hint";
    stTxt.style.flex = "1";
    stTxt.textContent = I18n.t("正在检查 Suno 状态…");
    const openProvBtn = document.createElement("button");
    openProvBtn.type = "button";
    openProvBtn.className = "btn btn-sm";
    openProvBtn.textContent = I18n.t("音乐模型设置");
    const openNetBtn = document.createElement("button");
    openNetBtn.type = "button";
    openNetBtn.className = "btn btn-sm";
    openNetBtn.textContent = I18n.t("配置代理");
    authRow.appendChild(stTxt);
    authRow.appendChild(openProvBtn);
    authRow.appendChild(openNetBtn);
    ctx.append(authRow);

    const paint = (r) => {
      if (!r || r.ok === false) {
        stTxt.style.color = "var(--err, #e05252)";
        stTxt.textContent = (r && r.error) || I18n.t("无法读取 Suno 状态");
        return;
      }
      const pInfo = r.proxyConfigured
        ? I18n.t("代理：") + (r.proxyMaskedUrl || "")
        : I18n.t("未启用代理");
      stTxt.style.color = r.loggedIn ? "var(--ok, #3aa66b)" : "";
      stTxt.textContent = (r.loggedIn ? I18n.t("已登录 · ") : I18n.t("未登录 · ")) + pInfo;
    };
    if (window.api && window.api.sunoMcpStatus) {
      window.api.sunoMcpStatus().then(paint).catch((e) => paint({ ok: false, error: String(e) }));
    }
    openProvBtn.onclick = () => {
      if (typeof closeNodeSettingsDialog === "function") closeNodeSettingsDialog({ silentRerender: true });
      if (typeof openSettings === "function") openSettings();
    };
    openNetBtn.onclick = () => {
      if (typeof closeNodeSettingsDialog === "function") closeNodeSettingsDialog({ silentRerender: true });
      if (typeof openSettings === "function") openSettings("setProxyBox");
    };

    ctx.section(I18n.t("高级创作参数"));
    nsCheck(
      ctx,
      I18n.t("纯音乐（Instrumental，无人声）"),
      !!node.sunoInstrumental,
      (v) => { node.sunoInstrumental = v; },
    );
    {
      const stWrap = document.createElement("label");
      stWrap.className = "n-field";
      const stLbl = document.createElement("span");
      stLbl.textContent = I18n.t("风格标签（Styles · 端口 1 未接时生效）");
      stWrap.appendChild(stLbl);
      const stArea = document.createElement("textarea");
      stArea.className = "n-text";
      stArea.placeholder = "indie folk, warm acoustic guitar, soft vocals";
      stArea.value = String(node.sunoStyle || "");
      stArea.style.cssText = "width:100%;flex:0 0 auto;box-sizing:border-box;min-height:72px;max-height:260px;resize:vertical;overflow-y:auto;font-size:12px;line-height:1.45";
      stArea.oninput = () => {
        node.sunoStyle = stArea.value;
        ctx.commit({ rerender: true });
      };
      stWrap.appendChild(stArea);
      ctx.append(stWrap);
    }

    const chipBar = document.createElement("div");
    chipBar.style.cssText = "display:flex;flex-wrap:wrap;gap:4px;margin-bottom:6px";
    for (const st of SUNO_QUICK_STYLES) {
      const ch = document.createElement("button");
      ch.type = "button";
      ch.className = "mini";
      ch.style.fontSize = "10.5px";
      ch.textContent = "+ " + st;
      ch.onclick = () => {
        const cur = String(node.sunoStyle || "").trim();
        if (!cur.toLowerCase().includes(st.toLowerCase())) {
          node.sunoStyle = cur ? `${cur}, ${st}` : st;
          ctx.commit({ rerender: true, rebuild: true });
          if (typeof toast === "function") toast(I18n.t("已加入风格：") + st, "ok");
        }
      };
      chipBar.appendChild(ch);
    }
    ctx.append(chipBar);

    nsText(
      ctx,
      I18n.t("排除风格（Negative Tags）"),
      node.sunoNegativeTags || "",
      { placeholder: "heavy metal, screaming", live: true, span: true },
      (v) => { node.sunoNegativeTags = v; },
    );
    nsText(
      ctx,
      I18n.t("歌曲标题（可选）"),
      node.sunoTitle || "",
      { placeholder: "", live: true, span: true },
      (v) => { node.sunoTitle = v; },
    );
    nsSelect(
      ctx,
      I18n.t("人声性别"),
      [
        ["", I18n.t("自动")],
        ["m", I18n.t("男声")],
        ["f", I18n.t("女声")],
      ],
      node.sunoVocalGender === "m" || node.sunoVocalGender === "f" ? node.sunoVocalGender : "",
      (v) => { node.sunoVocalGender = v; },
    );

    const mkSlider = (label, key, defVal) => {
      const wrap = document.createElement("label");
      wrap.className = "n-field";
      const val = Number.isFinite(Number(node[key])) ? Number(node[key]) : defVal;
      const lbl = document.createElement("span");
      lbl.textContent = `${I18n.t(label)}: ${val}%`;
      const sl = document.createElement("input");
      sl.type = "range";
      sl.min = "0";
      sl.max = "100";
      sl.step = "5";
      sl.value = String(val);
      sl.oninput = () => {
        node[key] = Number(sl.value);
        lbl.textContent = `${I18n.t(label)}: ${sl.value}%`;
      };
      sl.onchange = () => {
        node[key] = Number(sl.value);
        ctx.commit();
      };
      wrap.appendChild(lbl);
      wrap.appendChild(sl);
      ctx.append(wrap, { half: true });
    };
    mkSlider("创意度（Weirdness）", "sunoWeirdness", 50);
    mkSlider("风格权重（Style Influence）", "sunoStyleWeight", 50);

    nsSelect(
      ctx,
      I18n.t("默认下载格式"),
      [
        ["mp3", "MP3"],
        ["wav", "WAV"],
      ],
      node.sunoFormat === "wav" ? "wav" : "mp3",
      (v) => { node.sunoFormat = v; },
    );
    nsCheck(
      ctx,
      I18n.t("先试听再采纳（免落盘 / 省下载积分）"),
      node.sunoPreviewFirst !== false,
      (v) => { node.sunoPreviewFirst = v; },
    );
  },
});

registerNodeSettingsForm("yue_gen", {
  gearTitle: () => I18n.t("思维链 / 抽卡 / 种子 / 输出路径 / offload"),
  summary: (node) =>
    yueGenParamSummaryText(node) +
    " · " +
    (node.offload === false
      ? I18n.t("offload：关")
      : I18n.t("offload：开")),
  build: (ctx) => {
    const node = ctx.node;
    nsYueGenParamFields(ctx, node);
    nsMediaGenPathField(ctx, node, "audio");
    ctx.section(I18n.t("显存"));
    nsCheck(
      ctx,
      I18n.t("auto CPU offload（24G 推荐）"),
      node.offload !== false,
      (v) => {
        node.offload = v;
      },
    );
  },
});

registerNodeSettingsForm("music_studio_gen", {
  gearTitle: (node) => {
    const eng = String((node && node.engine) || "ace_flash");
    if (eng === "yue2") return I18n.t("YuE2：思维链 / 抽卡 / 采样 / 种子 / 输出路径 / offload");
    if (eng === "ace_step") return I18n.t("ACE-Step 1.5：任务模式 / 5Hz LM / 步数 / CFG / 种子 / 输出路径");
    return I18n.t("ACE Flash：ABC·MIDI 乐谱规划 / 低显存 / 时长 / 步数 / 种子 / 输出路径");
  },
  signature: (node) =>
    "ms:" +
    String((node && node.engine) || "ace_flash") +
    ":" +
    String((node && node.taskType) || "text2music"),
  summary: (node) => {
    const eng = String((node && node.engine) || "ace_flash");
    if (eng === "yue2") {
      return (
        "yue2 · " +
        yueGenParamSummaryText(node) +
        " · " +
        (node && node.offload === false ? I18n.t("offload：关") : I18n.t("offload：开"))
      );
    }
    if (eng === "ace_step") {
      const task = String((node && node.taskType) || "text2music");
      return (
        "ace_step · " +
        task +
        (task === "text2music" && node && node.think ? " · LM" : "") +
        (Number(node && node.audioDuration) > 0 ? " · " + node.audioDuration + "s" : " · auto")
      );
    }
    return (
      "ace_flash · " +
      (node && node.enableAbc ? "ABC/MIDI" : "auto") +
      (Number(node && node.audioDuration) > 0 ? " · " + node.audioDuration + "s" : " · auto")
    );
  },
  build: (ctx) => {
    const node = ctx.node;
    const eng = String(node.engine || "ace_flash");
    nsSelect(
      ctx,
      I18n.t("引擎"),
      [
        ["ace_flash", "ACE Music V1 Flash（极速 · ABC/MIDI）"],
        ["ace_step", "ACE-Step 1.5（全能 · 翻唱/混音/重绘）"],
        ["yue2", "YuE2（歌词→整曲 · ABC/MIDI · CoT）"],
      ],
      eng,
      (v) => {
        node.engine = v;
      },
      { commit: { history: true, rerender: true, rebuild: true } },
    );

    if (eng === "ace_flash") {
      ctx.section(I18n.t("ACE Flash 参数"));
      ctx.hint(I18n.t("端口 3 支持接入 ABC 乐谱文本或 .mid 文件（自动转为 ABC 引导生成）；留空则由模型自动规划编曲。"));
      nsSelect(
        ctx,
        I18n.t("低显存模式（Low VRAM）"),
        [
          ["off", "关闭（默认 · 模型常驻显存，~11GB）"],
          ["on", "开启（低显存逐阶段卸载，~7.5GB）"],
        ],
        node.lowVram === "on" ? "on" : "off",
        (v) => {
          node.lowVram = v;
        },
      );
      nsNumber(
        ctx,
        I18n.t("时长（秒，0=自动）"),
        Number(node.audioDuration) || 0,
        { min: 0, max: 600, step: 1 },
        (v) => {
          node.audioDuration = Math.max(0, Math.round(Number(v) || 0));
        },
      );
      nsNumber(
        ctx,
        I18n.t("采样步数（0=默认）"),
        Number(node.steps) || 0,
        { min: 0, max: 200, step: 1 },
        (v) => {
          node.steps = Math.max(0, Math.round(Number(v) || 0));
        },
      );
      nsNumber(
        ctx,
        I18n.t("种子（0=随机）"),
        Number(node.seed) || 0,
        { min: 0, max: 2147483647, step: 1 },
        (v) => {
          node.seed = Math.max(0, Math.round(Number(v) || 0));
        },
      );
      nsCheck(ctx, I18n.t("每次重新摇数"), node.rerollSeed !== false, (v) => {
        node.rerollSeed = !!v;
      });
      nsMediaGenPathField(ctx, node, "audio");
    } else if (eng === "ace_step") {
      const task = String(node.taskType || "text2music");
      ctx.section(I18n.t("ACE-Step 1.5 参数"));
      nsSelect(
        ctx,
        I18n.t("任务模式"),
        [
          ["text2music", "文生音乐（text2music）"],
          ["cover", "翻唱（cover）"],
          ["remix", "混音（remix）"],
          ["repaint", "局部重绘（repaint）"],
          ["extract", "提轨（extract）"],
          ["complete", "续写（complete）"],
        ],
        task,
        (v) => {
          node.taskType = v;
        },
        { commit: { history: true, rerender: true, rebuild: true } },
      );
      if (task === "text2music") {
        nsCheck(ctx, I18n.t("启用 5Hz LM 规划（think）"), !!node.think, (v) => {
          node.think = !!v;
        });
      } else {
        ctx.hint(I18n.t("当前任务模式需将参考音频/视频接入端口 2「源音频」；ACE-Step 不支持 ABC/MIDI 乐谱引导。"));
      }
      if (task === "repaint") {
        nsNumber(
          ctx,
          I18n.t("重绘起始（秒）"),
          Number(node.repaintStart) || 0,
          { min: 0, max: 600, step: 0.5 },
          (v) => {
            node.repaintStart = Math.max(0, Number(v) || 0);
          },
        );
        nsNumber(
          ctx,
          I18n.t("重绘结束（秒）"),
          Number(node.repaintEnd) || 0,
          { min: 0, max: 600, step: 0.5 },
          (v) => {
            node.repaintEnd = Math.max(0, Number(v) || 0);
          },
        );
      }
      nsNumber(
        ctx,
        I18n.t("时长（秒，0=自动）"),
        Number(node.audioDuration) || 0,
        { min: 0, max: 600, step: 1 },
        (v) => {
          node.audioDuration = Math.max(0, Math.round(Number(v) || 0));
        },
      );
      nsNumber(
        ctx,
        I18n.t("推理步数（0=默认）"),
        Number(node.steps) || 0,
        { min: 0, max: 200, step: 1 },
        (v) => {
          node.steps = Math.max(0, Math.round(Number(v) || 0));
        },
      );
      nsNumber(
        ctx,
        I18n.t("引导强度 CFG（0=默认）"),
        Number(node.cfgScale) || 0,
        { min: 0, max: 30, step: 0.1 },
        (v) => {
          node.cfgScale = Math.max(0, Number(v) || 0);
        },
      );
      nsNumber(
        ctx,
        I18n.t("种子（0=随机）"),
        Number(node.seed) || 0,
        { min: 0, max: 2147483647, step: 1 },
        (v) => {
          node.seed = Math.max(0, Math.round(Number(v) || 0));
        },
      );
      nsCheck(ctx, I18n.t("每次重新摇数"), node.rerollSeed !== false, (v) => {
        node.rerollSeed = !!v;
      });
      nsMediaGenPathField(ctx, node, "audio");
    } else if (eng === "yue2") {
      ctx.section(I18n.t("YuE2 参数"));
      ctx.hint(I18n.t("端口 3 支持 ABC 乐谱文本或 .mid 文件直连（自动转换为 ABC，需思维链 ≠ off）。"));
      nsYueGenParamFields(ctx, node);
      nsMediaGenPathField(ctx, node, "audio");
      ctx.section(I18n.t("显存"));
      ctx.hint(I18n.t("显存管理由 YuE2 后端按空闲显存自动适配（24G 显存下峰值约 16.5 GiB）。"));
    }
  },
});

registerNodeSettingsForm("audio_stem_sep", {
  gearTitle: () => I18n.t("分轨模型与重叠参数"),
  signature: (node) => "stem:" + String((node && node.sepModel) || "htdemucs"),
  summary: (node) => String((node && node.sepModel) || "htdemucs"),
  build: (ctx) => {
    const node = ctx.node;
    const m = String(node.sepModel || "htdemucs");
    nsSelect(
      ctx,
      I18n.t("分轨模型"),
      [
        ["htdemucs", "HT-Demucs 6 轨"],
        ["deformer_s", "DeFormer S"],
        ["deformer_m", "DeFormer M"],
        ["bs_roformer_sw", "BS-RoFormer SW"],
      ],
      m,
      (v) => {
        node.sepModel = v;
      },
      { commit: { history: true, rerender: true, rebuild: true } },
    );
    if (m === "deformer_s" || m === "deformer_m") {
      nsNumber(
        ctx,
        I18n.t("DeFormer 重叠秒数"),
        Number(node.overlapSeconds) || 2.0,
        { min: 0, max: 3.9, step: 0.1 },
        (v) => {
          node.overlapSeconds = Number(v) || 0;
        },
      );
    } else if (m === "bs_roformer_sw") {
      nsSelect(
        ctx,
        I18n.t("BS-RoFormer 重叠档"),
        [
          ["1", "1"],
          ["2", "2"],
          ["4", "4"],
          ["8", "8"],
        ],
        String(node.numOverlap || 2),
        (v) => {
          node.numOverlap = Number(v) || 2;
        },
      );
    }
  },
});

registerNodeSettingsForm("audio_restore", {
  gearTitle: () => I18n.t("Apollo 分窗修复参数"),
  summary: (node) => (Number(node && node.chunkSec) || 6) + "s / " + (Number(node && node.overlapSec) || 1) + "s",
  build: (ctx) => {
    const node = ctx.node;
    nsNumber(ctx, I18n.t("分窗时长（秒）"), Number(node.chunkSec) || 6, { min: 2, max: 20, step: 1 }, (v) => { node.chunkSec = Number(v) || 6; });
    nsNumber(ctx, I18n.t("分窗重叠（秒）"), Number(node.overlapSec) || 1, { min: 0.2, max: 4, step: 0.2 }, (v) => { node.overlapSec = Number(v) || 1; });
  },
});

registerNodeSettingsForm("audio_to_midi", {
  gearTitle: () => I18n.t("MuScriptor 模型档位与乐器过滤"),
  summary: (node) => String((node && node.midiModel) || "medium"),
  build: (ctx) => {
    const node = ctx.node;
    nsSelect(ctx, I18n.t("模型档位"), [["small", "Small (0.4GB)"], ["medium", "Medium (1.2GB)"], ["large", "Large (5.5GB)"]], node.midiModel || "medium", (v) => { node.midiModel = v; });
    nsNumber(ctx, I18n.t("Beam 宽度"), Number(node.numBeams) || 1, { min: 1, max: 8, step: 1 }, (v) => { node.numBeams = Math.max(1, Math.round(Number(v) || 1)); });
    nsText(ctx, I18n.t("乐器白名单（逗号分隔）"), String(node.instruments || ""), { placeholder: "drums,electric_bass,acoustic_piano" }, (v) => { node.instruments = String(v || ""); });
  },
});

registerNodeSettingsForm("moss_music", {
  gearTitle: () => I18n.t("任务预设 / 量化档 / 长音频 / 输出上限"),
  summary: (node) => {
    const id = String((node && node.preset) || "full");
    const tasks =
      typeof MOSS_MUSIC_TASKS !== "undefined" && Array.isArray(MOSS_MUSIC_TASKS) ? MOSS_MUSIC_TASKS : [];
    const task = tasks.find((t) => t.id === id) || tasks[0];
    const quant = String(
      node && ["int8", "int4"].includes(node.quant) ? node.quant : "int8",
    ).toUpperCase();
    return (
      (task ? I18n.t(task.label) : id) +
      " · " +
      quant +
      " · " +
      (node && node.longAudio === true ? I18n.t("长音频：开") : I18n.t("长音频：关"))
    );
  },
  build: (ctx) => {
    const node = ctx.node;
    const tasks =
      typeof MOSS_MUSIC_TASKS !== "undefined" && Array.isArray(MOSS_MUSIC_TASKS) ? MOSS_MUSIC_TASKS : [];
    const curId = String((node && node.preset) || "full");
    nsSelect(
      ctx,
      I18n.t("任务预设"),
      tasks.map((t) => [t.id, t.label]),
      curId,
      (v) => {
        node.preset = String(v || "full");
      },
      { tip: I18n.t("预设决定发给模型的提问；自由提问填了就以它为准") },
    );
    nsSelect(
      ctx,
      I18n.t("量化档"),
      [
        ["int8", "INT8"],
        ["int4", "INT4"],
      ],
      node && ["int8", "int4"].includes(node.quant) ? node.quant : "int8",
      (v) => {
        node.quant = v === "int4" ? "int4" : "int8";
      },
      { tip: I18n.t("int8 ≥16GB · int4 ≥12GB（后端按此档装载；全精度档已移除）") },
    );
    nsCheck(
      ctx,
      I18n.t("长音频（自动分块，30 分钟以上再开；更慢但不截断）"),
      node && node.longAudio === true,
      (v) => {
        node.longAudio = !!v;
      },
      { tip: I18n.t("长音频按静音切块后分段分析再合并，30 分钟以上再开") },
    );
    /* 输出上限：官方默认 1024 就是「输出被截断」的根；撞上限后端会自动把这段音频对半再切，
       所以这里只是兜底旋钮（密集歌词想一次收满可调到 8192，更慢）。 */
    nsSelect(
      ctx,
      I18n.t("单段输出上限"),
      [
        ["2048", "2048 tokens"],
        ["4096", "4096 tokens（默认）"],
        ["8192", "8192 tokens（最慢）"],
      ],
      String(node && [2048, 4096, 8192].includes(node.maxNewTokens) ? node.maxNewTokens : 4096),
      (v) => {
        node.maxNewTokens = Number(v) === 8192 ? 8192 : Number(v) === 2048 ? 2048 : 4096;
      },
      { tip: I18n.t("撞上限会自动把这段音频对半再切后合并；调大只影响速度") },
    );
  },
});

registerNodeSettingsForm("video_gen", {
  gearTitle: () => I18n.t("模式 / 尺寸 / 采样步数 / 显存优化"),
  summary: (node) =>
    isCustomVideoGen(node)
      ? ((node.wfMeta && node.wfMeta.title) || node.workflowId || I18n.t("自建工作流")) +
        " · " +
        (node.ratio || "16:9") +
        " · " +
        (node.outputRes || "auto")
      : String(node.videoMode || "fl2va").toUpperCase() +
        " · " +
        (node.ratio || "16:9") +
        " · " +
        (node.outputRes || "auto") +
        (typeof videoGenChainTag === "function" && videoGenChainTag(node)
          ? " · " + videoGenChainTag(node)
          : ""),
  /* 换工作流来源或参数结构变化（增删/重排/改类型/wfMeta 加载/模型拉取完成）= 重建表单；
     不纳入直填文本框值与标签文字，避免用户输入时被重绘打断焦点。 */
  signature: (node) => {
    const slotSig = `${node && node.refImgSlots != null ? node.refImgSlots : ""}:${node && node.refVidSlots != null ? node.refVidSlots : ""}:${node && node.refAudSlots != null ? node.refAudSlots : ""}`;
    if (!isCustomVideoGen(node)) {
      return "builtin:" + String((node && node.videoMode) || "fl2va") + ":" + (node && node.chainEnabled ? "1" : "0") + ":" + slotSig;
    }
    const meta = node.wfMeta || null;
    const list = typeof h3WfParamList === "function" ? h3WfParamList(node) : Array.isArray(node.wfParams) ? node.wfParams : [];
    const paramSig = list
      .map((p) => (p ? [p.key || "", p.type || "", p.exposure || "", p.stale ? "1" : "0"].join(":") : ""))
      .join(",");
    const metaSig = meta
      ? [
          meta.executable !== false ? "1" : "0",
          Array.isArray(meta.candidates) ? meta.candidates.length : -1,
          meta.modelsReady !== false ? "1" : "0",
          (meta.validation && meta.validation.status) || "",
          Array.isArray(meta.outputs) ? meta.outputs.length : 0,
          meta.h3Kind || "",
        ].join(":")
      : "nometa";
    return "custom:" + String(node.workflowId || "") + "|" + metaSig + "|" + slotSig + "|" + paramSig;
  },
  build: (ctx) => {
    const node = ctx.node;
    const custom = isCustomVideoGen(node);
    const hasField = (name) =>
      !custom || (typeof h3WfHasAlignedField === "function" && h3WfHasAlignedField(node, name));
    const clearAligned = (names) => {
      if (custom && typeof clearH3WfAlignedOverride === "function") clearH3WfAlignedOverride(node, names);
    };
    const wfHost = document.createElement("div");
    ctx.append(wfHost);
    const addField = (label, el) => {
      const f = document.createElement("label");
      f.className = "n-field";
      f.appendChild(document.createTextNode(String(label)));
      f.appendChild(el);
      wfHost.appendChild(f);
    };
    appendVideoGenWorkflowControls(wfHost, node, addField);
    /* 抽卡次数 / 时长 / 种子 / 输出路径：自定义与内置使用同一套对齐样式 */
    ctx.section(I18n.t("生成参数"));
    nsMediaGenParamFields(ctx, node);
    nsMediaGenPathField(ctx, node, "video");
    ctx.section(I18n.t("资产锚定"));
    nsAssetGateFields(ctx, node);
    if (custom && typeof appendComfyMappedParamSettings === "function") {
      appendComfyMappedParamSettings(ctx, node, { onlyExtra: true });
    }
    const mgMeta = () =>
      syncNodeSettingsValue(
        node,
        "mgmeta",
        custom
          ? ((node.wfMeta && node.wfMeta.title) || String(node.workflowId || "").slice(0, 12)) +
              " · " +
              (node.ratio || "16:9") +
              (node.outputRes && node.outputRes !== "auto" ? " · " + node.outputRes : "")
          : (node.videoMode || "fl2va").toUpperCase() +
              " · " +
              (node.ratio || "16:9") +
              (node.outputRes && node.outputRes !== "auto" ? " · " + node.outputRes : "") +
              (typeof videoGenChainTag === "function" && videoGenChainTag(node)
                ? " · " + videoGenChainTag(node)
                : ""),
      );
    const hasSize = hasField("width") || hasField("height");
    const hasSteps = hasField("steps");
    const showRefSlots =
      (!custom && (node.videoMode || "fl2va") === "r2v") ||
      (custom && typeof isVideoGenR2vWorkflow === "function" && !!isVideoGenR2vWorkflow(node));
    if (!custom || hasSize || hasSteps || showRefSlots) {
      ctx.section(I18n.t("生成"));
      if (!custom) {
        nsSelect(
          ctx,
          I18n.t("模式"),
          [["r2v", "R2V 多参考"], ["fl2va", "FL2VA 首末帧"]],
          node.videoMode || "fl2va",
          (v) => {
            node.videoMode = v;
            if (typeof ensureVideoGenHeightFitsPorts === "function") ensureVideoGenHeightFitsPorts(node);
          },
          { commit: { rerender: true } },
        );
      }
      if (showRefSlots) {
        const defs = { img: 9, vid: 3, aud: 3 };
        const onSlotChanged = () => {
          if (custom && typeof syncVideoGenCustomRefSlots === "function") syncVideoGenCustomRefSlots(node);
          else {
            if (typeof pruneVideoGenBuiltinWires === "function") pruneVideoGenBuiltinWires(node);
            if (typeof ensureVideoGenHeightFitsPorts === "function") ensureVideoGenHeightFitsPorts(node);
          }
          mgMeta();
        };
        ctx.section(I18n.t("参考端子数量"));
        nsNumber(
          ctx,
          I18n.t("参考图端子数"),
          node.refImgSlots != null ? node.refImgSlots : defs.img,
          { min: 0, max: 20, step: 1, fallback: defs.img, commit: { rerender: true } },
          (v) => {
            node.refImgSlots = v;
            onSlotChanged();
          },
        );
        nsNumber(
          ctx,
          I18n.t("参考视频端子数"),
          node.refVidSlots != null ? node.refVidSlots : defs.vid,
          { min: 0, max: 6, step: 1, fallback: defs.vid, commit: { rerender: true } },
          (v) => {
            node.refVidSlots = v;
            onSlotChanged();
          },
        );
        nsNumber(
          ctx,
          I18n.t("参考音频端子数"),
          node.refAudSlots != null ? node.refAudSlots : defs.aud,
          { min: 0, max: 6, step: 1, fallback: defs.aud, commit: { rerender: true } },
          (v) => {
            node.refAudSlots = v;
            onSlotChanged();
          },
        );
      }
      if (hasSize) {
        nsSelect(
          ctx,
          I18n.t("尺寸比例"),
          ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
          node.ratio || "16:9",
          (v) => {
            node.ratio = v;
            clearAligned(["width", "height"]);
            mgMeta();
          },
        );
        nsSelect(
          ctx,
          I18n.t("输出分辨率"),
          [
            ["480p", "480p（0.4MP 抽卡）"],
            ["720p", "720p（~0.9MP 高清）"],
            ["1080p", "1080p（1920×1088 · 2MP）"],
          ],
          node.outputRes && node.outputRes !== "auto" ? node.outputRes : "720p",
          (v) => {
            node.outputRes = v;
            clearAligned(["width", "height"]);
            mgMeta();
          },
          { commit: { rerender: true } },
        );
      }
      if (!custom) {
        /* 分段衔接（长视频无缝衔接）：内置 FL2VA / R2V 支持 */
        ctx.section(I18n.t("分段衔接（长视频无缝衔接）"));
        nsCheck(
          ctx,
          I18n.t("衔接上一段视频"),
          node.chainEnabled === true,
          (v) => {
            node.chainEnabled = !!v;
          },
          {
            commit: { rerender: true },
            title: I18n.t(
              "开启后节点多一个「↩ 上一段视频」输入端子：接上一段的成片，逐段生成即可拼成长视频。内置 FL2VA / R2V 都生效。",
            ),
          },
        );
        if (node.chainEnabled === true) {
          nsNumber(
            ctx,
            I18n.t("引导帧数"),
            node.chainFrames != null ? node.chainFrames : 22,
            { min: 1, max: 60, step: 1, fallback: 22 },
            (v) => {
              node.chainFrames = v;
            },
          );
          nsNumber(
            ctx,
            I18n.t("重绘幅度"),
            node.chainDenoise != null ? node.chainDenoise : 1,
            {
              min: 0,
              max: 1,
              step: 0.01,
              fallback: 1,
              tip: I18n.t(
                "重绘幅度 0.3–0.6 = 引导加重绘（推荐）：锚定构图并对引导区域重绘，重置画面状态、降低长视频劣化；填 0 = 纯引导。",
              ),
            },
            (v) => {
              node.chainDenoise = v;
            },
          );
          if ((node.videoMode || "fl2va") === "r2v") {
            nsCheck(
              ctx,
              I18n.t("自动补写续写声明"),
              node.chainMention !== false,
              (v) => {
                node.chainMention = !!v;
              },
              {
                title: I18n.t(
                  "运行时在提示词末尾自动补一句官方口径的续写声明（Continue seamlessly from <Video N> …），告诉模型这一路参考视频就是上一段的续写起点。自己已经写过类似要求时可以关掉。\n\nR2V（多参考）：衔接会占用一路参考视频（上限 3 路，连满时顶掉最后一路 V3），提示词按 <Video N> 引用这一路。",
                ),
              },
            );
          }
        }
      }
      if (hasSteps) {
        nsNumber(
          ctx,
          I18n.t("采样步数"),
          node.steps || 20,
          { min: 1, max: 60, step: 1, fallback: 20 },
          (v) => {
            node.steps = v;
            clearAligned(["steps"]);
          },
        );
      }
    }
    const addOpt = (key, label, title) =>
      nsCheck(
        ctx,
        label,
        node[key] !== false,
        (v) => {
          node[key] = v;
          if (key === "optSageAttn") {
            node.sageMode = v ? "auto" : "disabled";
            clearAligned(["sageAttention"]);
          }
        },
        { title },
      );
    if (!custom || hasField("sageAttention")) {
      ctx.section(I18n.t("24G 优化（默认开，可关）"));
      if (!custom) addOpt("optEasyCache", I18n.t("EasyCache"), I18n.t("原生步跳过缓存 · 约 1.4–2×"));
      if (!custom || hasField("sageAttention")) {
        addOpt("optSageAttn", I18n.t("Sage Attention"), I18n.t("Sage 必须项：需 triton-windows + sageattention 成对安装；未就绪则拒绝启动后端与出片（关闭 = 本节点豁免）"));
      }
      if (!custom) {
        addOpt("optLowVramAttn", I18n.t("Low VRAM Attention"), I18n.t("按 head 分块降峰值显存"));
        addOpt("optChunkFfn", I18n.t("Chunk FeedForward"), I18n.t("FFN 分块降峰值显存"));
        addOpt("optVramBarrier", I18n.t("VAE 前卸模型"), I18n.t("采样后 unload，避免双 VAE 解码 OOM"));
      }
    }
    const anyQuality =
      hasField("sampler") ||
      hasField("scheduler") ||
      hasField("denoise") ||
      hasField("shiftVideo") ||
      hasField("shiftAudio") ||
      hasField("refImageSize") ||
      hasField("fps") ||
      hasField("bitDepth") ||
      hasField("videoFormat") ||
      hasField("videoCodec");
    if (anyQuality) {
      ctx.section(I18n.t("采样 / 质量 / 输出"));
      if (hasField("sampler")) {
        nsSelect(
          ctx,
          I18n.t("采样器"),
          ["res_multistep", "er_sde", "euler", "euler_ancestral", "dpmpp_2m", "dpmpp_2m_sde", "dpmpp_3m_sde", "dpmpp_sde"],
          node.sampler || "res_multistep",
          (v) => {
            node.sampler = v;
            clearAligned(["sampler"]);
          },
        );
      }
      if (hasField("scheduler")) {
        nsSelect(
          ctx,
          I18n.t("调度器"),
          ["simple", "normal", "karras", "exp"],
          node.scheduler || "simple",
          (v) => {
            node.scheduler = v;
            clearAligned(["scheduler"]);
          },
        );
      }
      if (hasField("denoise")) {
        nsNumber(
          ctx,
          I18n.t("去噪 denoise"),
          node.denoise != null ? node.denoise : 1,
          { min: 0, max: 1, step: 0.01, fallback: 1 },
          (v) => {
            node.denoise = v;
            clearAligned(["denoise"]);
          },
        );
      }
      if (hasField("shiftVideo")) {
        nsNumber(
          ctx,
          I18n.t("视频位移 shift"),
          node.shiftVideo != null ? node.shiftVideo : 12,
          { min: 0.01, max: 100, step: 0.1, fallback: 12 },
          (v) => {
            node.shiftVideo = v;
            clearAligned(["shiftVideo"]);
          },
        );
      }
      if (hasField("shiftAudio")) {
        nsNumber(
          ctx,
          I18n.t("音频位移 shift"),
          node.shiftAudio != null ? node.shiftAudio : 3,
          { min: 0.01, max: 100, step: 0.1, fallback: 3 },
          (v) => {
            node.shiftAudio = v;
            clearAligned(["shiftAudio"]);
          },
        );
      }
      if (hasField("refImageSize")) {
        nsSelect(
          ctx,
          I18n.t("参考图尺寸"),
          [["match", "match（缩放匹配分辨率）"], ["max", "max（2048 短边 · 还原度更高更慢）"]],
          node.refImageSize || "match",
          (v) => {
            node.refImageSize = v;
            clearAligned(["refImageSize"]);
          },
        );
      }
      if (hasField("fps")) {
        nsNumber(
          ctx,
          I18n.t("帧率 fps"),
          node.fps != null ? node.fps : 24,
          { min: 1, max: 60, step: 1, fallback: 24 },
          (v) => {
            node.fps = v;
            clearAligned(["fps", "length"]);
          },
        );
      }
      if (hasField("bitDepth")) {
        nsSelect(
          ctx,
          I18n.t("位深"),
          [["8", "8bit"], ["16", "16bit"]],
          String(node.bitDepth != null ? node.bitDepth : 8),
          (v) => {
            node.bitDepth = Number(v);
            clearAligned(["bitDepth"]);
          },
        );
      }
      if (hasField("videoFormat")) {
        nsSelect(
          ctx,
          I18n.t("封装格式"),
          [["auto", "auto"], ["mp4", "mp4"], ["webm", "webm"]],
          node.videoFormat || "auto",
          (v) => {
            node.videoFormat = v;
            clearAligned(["videoFormat"]);
          },
        );
      }
      if (hasField("videoCodec")) {
        nsSelect(
          ctx,
          I18n.t("编解码"),
          [["auto", "auto"], ["h264", "h264"], ["vp9", "vp9"]],
          node.videoCodec || "auto",
          (v) => {
            node.videoCodec = v;
            clearAligned(["videoCodec"]);
          },
        );
      }
    }
    const anyAdv =
      !custom ||
      hasField("easyReuse") ||
      hasField("easyStart") ||
      hasField("easyEnd") ||
      hasField("lowVramHeadChunks") ||
      hasField("chunkFfnChunks") ||
      hasField("chunkFfnSeqThreshold") ||
      hasField("sageCompile");
    if (anyAdv) {
      const adv = document.createElement("details");
      adv.className = "n-field";
      const advSum = document.createElement("summary");
      advSum.textContent = I18n.t("高级参数");
      adv.appendChild(advSum);
      const advBox = document.createElement("div");
      advBox.className = "n-api-adv-grid";
      const a = ctx.sub(advBox);
      if (!custom || hasField("easyReuse") || hasField("easyStart") || hasField("easyEnd")) {
        a.hint(I18n.t("EasyCache 缓存区间"));
      }
      if (hasField("easyReuse")) {
        nsNumber(a, I18n.t("easyReuse"), node.easyReuse != null ? node.easyReuse : 0.08, { min: 0.01, max: 0.2, fallback: 0.08, step: 0.01 }, (v) => { node.easyReuse = v; clearAligned(["easyReuse"]); });
      }
      if (hasField("easyStart")) {
        nsNumber(a, I18n.t("easyStart%"), node.easyStart != null ? node.easyStart : 0.30, { min: 0.15, max: 0.6, fallback: 0.30, step: 0.01 }, (v) => { node.easyStart = v; clearAligned(["easyStart"]); });
      }
      if (hasField("easyEnd")) {
        nsNumber(a, I18n.t("easyEnd%"), node.easyEnd != null ? node.easyEnd : 0.90, { min: 0.6, max: 1, fallback: 0.90, step: 0.01 }, (v) => { node.easyEnd = v; clearAligned(["easyEnd"]); });
      }
      if (hasField("lowVramHeadChunks")) {
        nsNumber(a, I18n.t("LowVRAM head_chunks"), node.lowVramHeadChunks != null ? node.lowVramHeadChunks : 2, { min: 1, fallback: 2, step: 1 }, (v) => { node.lowVramHeadChunks = v; clearAligned(["lowVramHeadChunks"]); });
      }
      if (hasField("chunkFfnChunks")) {
        nsNumber(a, I18n.t("ChunkFFN chunks"), node.chunkFfnChunks != null ? node.chunkFfnChunks : 2, { min: 1, fallback: 2, step: 1 }, (v) => { node.chunkFfnChunks = v; clearAligned(["chunkFfnChunks"]); });
      }
      if (hasField("chunkFfnSeqThreshold")) {
        nsNumber(a, I18n.t("ChunkFFN seq_threshold"), node.chunkFfnSeqThreshold != null ? node.chunkFfnSeqThreshold : 16384, { min: 256, fallback: 16384, step: 1 }, (v) => { node.chunkFfnSeqThreshold = v; clearAligned(["chunkFfnSeqThreshold"]); });
      }
      if (hasField("sageCompile")) {
        nsCheck(a, I18n.t("Sage 编译（需 Sage 且更慢更占显存）"), !!node.sageCompile, (v) => { node.sageCompile = v; clearAligned(["sageCompile"]); });
      }
      adv.appendChild(advBox);
      ctx.append(adv);
    }
  },
});

/* ───────── 视频后处理节点（video_upscale / video_interp） */
registerNodeSettingsForm("video_upscale", {
  gearTitle: () => I18n.t("超分模型 / 倍率 / 目标长边 / 分块流式"),
  summary: (node) =>
    I18n.t("超分") +
    " · x" +
    String(Number(node.scale) === 4 ? 4 : 2) +
    " · " +
    videoUpscaleModelLabel(node.model) +
    " · " +
    I18n.t("长边") +
    " " +
    String(node.targetLongSide != null ? node.targetLongSide : 1920),
  build: (ctx) => {
    const node = ctx.node;
    ctx.section(I18n.t("超分参数"));
    nsSelect(
      ctx,
      "超分倍率",
      /* 倍率决定输出多大：默认 x2（原生 x2 权重算力仅 x4 的 1/4），20G 显存下整帧批处理极快 */
      [
        [2, "x2 倍率（输出只放大 2 倍 · 更快更省显存）"],
        [4, "x4 倍率（Real-ESRGAN x4plus · 画质最好）"],
      ],
      Number(node.scale) === 4 ? 4 : 2,
      (v) => {
        const nextScale = Number(v) === 4 ? 4 : 2;
        node.scale = nextScale;
        if (nextScale === 2 && videoUpscaleModelValue(node.model) === "RealESRGAN_x4plus.pth") {
          node.model = "RealESRGAN_x2plus.pth";
        } else if (nextScale === 4 && videoUpscaleModelValue(node.model) === "RealESRGAN_x2plus.pth") {
          node.model = "RealESRGAN_x4plus.pth";
        }
      },
      {
        title: I18n.t(
          "输出相对源视频放大的倍数：x2 = 长宽各翻一倍（更快更省显存）；x4 = Real-ESRGAN 原生倍率；逐帧分块流式下倍率不再受内存限制",
        ),
      },
    );
    nsSelect(
      ctx,
      I18n.t("超分模型"),
      /* 选项值 = 文件名（含 .pth）：ComfyUI 的 model_name 候选是 upscale_models 里的真实文件名 */
      [
        [VIDEO_UPSCALE_MODEL_DEFAULT, "Real-ESRGAN x2plus（原生 x2 · 默认推荐）"],
        ["RealESRGAN_x4plus.pth", "Real-ESRGAN x4plus（通用 x4）"],
      ],
      videoUpscaleModelValue(node.model),
      (v) => {
        node.model = videoUpscaleModelValue(v);
      },
    );
    nsNumber(
      ctx,
      I18n.t("目标长边（像素）"),
      node.targetLongSide != null ? node.targetLongSide : 1920,
      { min: 1280, max: 7680, step: 16, fallback: 1920, title: I18n.t("输出长边像素上限（1280–7680，默认 1920）；逐帧分块流式下不再受内存限制；x2 倍率时还会被「源长边 × 2」封顶，源分辨率未知时不缩放") },
      (v) => {
        node.targetLongSide = v;
      },
    );
    nsNumber(
      ctx,
      I18n.t("逐帧批量 per_batch"),
      node.perBatch != null ? node.perBatch : 1,
      { min: 1, max: 16, step: 1, fallback: 1, title: I18n.t("每次交给超分模型的帧数；低显存安全档保持 1（流式档逐帧处理，此项只影响图兜底链）") },
      (v) => {
        node.perBatch = v;
      },
    );
    ctx.section(I18n.t("24G 安全档"));
    nsCheck(
      ctx,
      I18n.t("低显存安全档（强制逐帧）"),
      node.lowVram === true,
      (v) => {
        node.lowVram = v;
        /* 开安全档即回到逐帧；关掉后按上面的 per_batch 批处理 */
        if (v) node.perBatch = 1;
      },
      { title: I18n.t("默认关闭：按 per_batch 批量跑，更快；显存吃紧时打开 = 分块 fp16 强制逐帧，16G 机器也能跑 15 秒片") },
    );
    nsNumber(
      ctx,
      I18n.t("分块 tile（像素）"),
      node.tile != null ? node.tile : 0,
      { min: 0, max: 2048, step: 64, fallback: 0, tip: I18n.t("0 = 按显存自动整帧/批处理（推荐，20G 显存下自动免分块提速）；显式填 256/512 则固定分块。\n\n逐帧分块流式超分：常驻内存与视频时长无关，16G 机器也能跑 15 秒级视频。") },
      (v) => {
        node.tile = v;
      },
    );
    ctx.section(I18n.t("输出"));
    nsNumber(
      ctx,
      I18n.t("抽卡次数"),
      attemptCount(node),
      { min: 1, max: 10, step: 1, fallback: 1, title: I18n.t("连续处理次数（1–10）；多次时输出命名为 #1、#2 …"), commit: { rerender: true } },
      (v) => {
        node.attempts = attemptCount({ attempts: v });
      },
    );
    nsMediaGenPathField(ctx, node, "video");
  },
});

registerNodeSettingsForm("video_interp", {
  gearTitle: () => I18n.t("补帧倍率 / 精度 / 逐帧流式"),
  summary: (node) =>
    I18n.t("补帧") +
    " " +
    String(node.multiplier != null ? node.multiplier : 2) +
    "x",
  build: (ctx) => {
    const node = ctx.node;
    ctx.section(I18n.t("补帧参数"));
    nsSelect(
      ctx,
      I18n.t("补帧倍率"),
      /* 倍率决定输出帧数与耗时：流式链的内存只跟相邻两帧有关，倍率不影响能不能跑 */
      [["2", "2x（推荐 · 更快更省显存）"], ["4", "4x（更流畅 · 耗时更长）"], ["1", "1x（仅重编码）"]],
      String(node.multiplier != null ? node.multiplier : 2),
      (v) => {
        node.multiplier = Math.max(1, Math.min(4, Number(v) || 2));
      },
      {
        title: I18n.t(
          "输出帧率相对源视频的倍数：逐帧流式下倍率不再受内存限制，只影响输出帧数与耗时",
        ),
      },
    );
    nsNumber(
      ctx,
      I18n.t("清缓存间隔（帧）"),
      node.clearCacheEvery != null ? node.clearCacheEvery : 2,
      { min: 1, max: 64, step: 1, fallback: 2, title: I18n.t("每 N 帧清一次缓存；流式档每帧算完即写盘，此项只影响图兜底链") },
      (v) => {
        node.clearCacheEvery = v;
      },
    );
    nsNumber(
      ctx,
      I18n.t("逐帧批量 batch_size"),
      node.batchSize != null ? node.batchSize : 1,
      { min: 1, max: 16, step: 1, fallback: 1, title: I18n.t("每次交给 RIFE 的帧数；流式档逐帧处理，此项只影响图兜底链") },
      (v) => {
        node.batchSize = v;
      },
    );
    nsNumber(
      ctx,
      I18n.t("缩放系数 scale_factor"),
      node.scaleFactor != null ? node.scaleFactor : 1.0,
      { min: 0.25, max: 4, step: 0.05, fallback: 1, title: I18n.t("RIFE 内部缩放系数（1.0=原分辨率）；流式档同样生效，不改变输出分辨率") },
      (v) => {
        node.scaleFactor = v;
      },
    );
    ctx.section(I18n.t("24G 安全档"));
    nsCheck(
      ctx,
      I18n.t("低显存安全档"),
      node.lowVram !== false,
      (v) => {
        node.lowVram = v;
        /* 开安全档即回到最小缓存 + 逐帧 */
        if (v) {
          node.clearCacheEvery = 2;
          node.batchSize = 1;
        }
      },
      { title: I18n.t("低精度 fp16 省显存，16G 机器也能跑 15 秒片；关闭后按更高精度跑，更快但更吃显存。\n\n逐帧流式补帧：常驻内存只与相邻两帧有关，与视频时长无关，16G 机器也能跑 15 秒级视频；4x 倍率同样不再受内存限制，只是耗时更长。") },
    );
    ctx.section(I18n.t("输出"));
    nsNumber(
      ctx,
      I18n.t("抽卡次数"),
      attemptCount(node),
      { min: 1, max: 10, step: 1, fallback: 1, title: I18n.t("连续处理次数（1–10）；多次时输出命名为 #1、#2 …"), commit: { rerender: true } },
      (v) => {
        node.attempts = attemptCount({ attempts: v });
      },
    );
    nsMediaGenPathField(ctx, node, "video");
  },
});

/* ═══════════════ 已迁移的表单 · 函数 / 工具节点（参数即端子） */

/* 参数表就是这张表单的骨架：任一条目的名称 / 类型 / 数组位变化（含增删与重排）
   都要重建，才能让用户立刻看到新的端子序号与顺序；其余字段改动不动它。 */
function nsFnToolSignature(node) {
  const line = (dir) =>
    fnToolParamList(node, dir)
      .map(
        (p) =>
          String(p.name || "") +
          "\u0001" +
          (String(p.kind || "text") === "image" ? "img" : "text") +
          "\u0001" +
          (p.list === true ? "arr" : ""),
      )
      .join("\u0002");
  return (isToolNode(node) ? "tool" : "fn") + "|" + line("in") + "|" + line("out");
}

/* 面板 DOM 原样搬进跳窗：卡片版式（虚线上边 · 自身内边距 · 限高滚动）交给窗体，
   其余一律不改 —— ⠿ 拖动 insert、▲▼ 逐格、参数名 / 类型 / 数组勾选、＋添加、
   脚手架按钮全部照旧。 */
function nsFnToolBuild(ctx) {
  const wrap = buildFnToolSettings(ctx.node, isToolNode(ctx.node));
  wrap.style.borderTop = "none";
  wrap.style.padding = "0";
  wrap.style.overflow = "visible";
  ctx.append(wrap);
}

/* 函数节点：入参可勾「数组 · 可接多条线」（端子槽位组），工具节点没有这层语义 */
registerNodeSettingsForm("function", {
  /* 这两类的「设置」按钮本来就在头部且与「测试」相邻，按原位置就地挂 → 统一 ⚙ 让位 */
  headerEntry: false,
  gearLabel: () => I18n.t("设置"),
  gearTitle: () => I18n.t("函数名 / 描述 / 增删输入输出参数（参数即端子）"),
  signature: nsFnToolSignature,
  build: nsFnToolBuild,
});

/* 工具节点（super + tool 变体）：同一份面板，写的是 toolConfig */
registerNodeSettingsForm("tool", {
  headerEntry: false,
  gearLabel: () => I18n.t("设置"),
  gearTitle: () => I18n.t("工具名 / 描述 / 增删输入输出参数（参数即端子）"),
  signature: nsFnToolSignature,
  build: nsFnToolBuild,
});

/* ═══════════════ 已迁移的表单 · 其余带参数的节点（save / wait_file / 节拍族 / */

/* 相对路径 / 工作目录这套解析口径的说明（save 与 wait_file 共用） */
function nsPathModeHint(raw, node) {
  const s = String(raw || "").trim();
  if (!s) return I18n.t("尚未设置路径。");
  const r = resolveSavePath(s, node);
  return r.ok
    ? I18n.t("实际指向：") + r.path
    : I18n.t("暂时无法解析（相对路径需要先在顶栏设工作目录）：") + s;
}

/* ── save：保存路径 + 自动保存 ── */
/* 图像输出摘要（尺寸 / 裁剪 / 格式 / 质量）：解析到实际落盘路径，让「后缀被换掉」一眼可见 */
function saveImageOutLine(node) {
  const ext =
    typeof saveImageExtFor === "function"
      ? saveImageExtFor(node)
      : saveExtForMedia("image");
  const raw = String(node.savePath || "").trim();
  let line = "";
  if (raw) {
    const r = resolveSavePath(raw, node);
    line = I18n.t("实际落盘：") + forcePathExt(r.ok ? r.path : raw, ext);
  } else {
    line = I18n.t("尚未设置保存路径（后缀 ") + ext + I18n.t("）");
  }
  const sum =
    typeof imageOutSummary === "function" ? imageOutSummary(node) : "";
  return sum ? line + " · " + sum : line;
}
function saveSettingsSummary(node) {
  /* 展示用「实际落盘路径」：输入类型已定就补上决定好的后缀；未定则原样（不猜后缀） */
  const shown = typeof savePathDisplay === "function" ? savePathDisplay(node) : String(node.savePath || "").trim();
  const r = shown ? resolveSavePath(shown, node) : { ok: false };
  const parts = [];
  if (isBatch(node))
    parts.push(
      node.batchMode === "agg"
        ? I18n.t("聚合：全部条目合并保存")
        : I18n.t("批量：按输入节点标题另存"),
    );
  parts.push(r.ok ? r.path : shown || I18n.t("（未设置保存路径）"));
  parts.push(
    node.auto === false ? I18n.t("自动保存：关") : I18n.t("自动保存：开"),
  );
  if (saveMediaKind(node) === "image" && typeof imageOutSummary === "function") {
    const sum = imageOutSummary(node);
    if (sum) parts.push(sum);
  }
  return parts.join(" · ");
}

/* save：节点卡上直接改「文件名」（不必开 ⚙ 跳窗、也不必先选目录）。 */
function saveNameFieldRow(node) {
  const row = document.createElement("div");
  row.className = "n-field sv-name";
  const lab = document.createElement("span");
  lab.className = "sv-name-lab";
  lab.textContent = I18n.t("文件名");
  const box = document.createElement("div");
  box.className = "sv-name-box";
  const input = document.createElement("input");
  input.type = "text";
  input.className = "sv-name-inp";
  input.value = saveFilenameOf(node);
  /* PDF 生成的默认名 = 输入节点的标题：留空时把那个名字显示成占位，用户一眼知道会叫什么 */
  const defaultInpName =
    (node.kind === "save_pdf" && typeof pdfDefaultNameOf === "function" && pdfDefaultNameOf(node)) ||
    saveFilenameSanitize(node.title || "");
  input.placeholder = defaultInpName || "output";
  input.title =
    node.kind === "save_pdf"
      ? I18n.t(
          "直接在这里改输出文件名，不必打开 ⚙；留空则默认用输入节点的标题命名，落盘时自动补 .pdf。",
        )
      : I18n.t(
          "直接在这里改输出文件名，不必打开 ⚙；文件名默认不带后缀，输入类型确定后自动补 .md / .png / .wav / .mp4。",
        );
  const extEl = document.createElement("span");
  extEl.className = "sv-name-ext";
  const paintExt = () => {
    const e = saveFilenameExtOf(node);
    extEl.textContent = e || I18n.t("后缀待定");
    extEl.classList.toggle("pending", !e);
    extEl.title = e
      ? I18n.t("输入类型已确定，落盘时补此后缀")
      : I18n.t("还没连上输入，内容类型未定，暂不决定后缀");
  };
  paintExt();
  let committed = String(input.value || "");
  const commit = () => {
    const v = String(input.value || "").trim();
    if (v === committed) return;
    committed = v;
    pushHistory();
    saveFilenameSet(node, v);
    input.value = saveFilenameOf(node);
    paintExt();
    if (typeof syncNodeSettingsValue === "function")
      syncNodeSettingsValue(node, "savePath", node.savePath);
    scheduleSave();
    renderCanvas();
  };
  input.addEventListener("keydown", (ev) => {
    ev.stopPropagation();
    if (ev.key === "Enter") {
      ev.preventDefault();
      input.blur();
    } else if (ev.key === "Escape") {
      input.value = committed;
      input.blur();
    }
  });
  input.addEventListener("blur", commit);
  box.appendChild(input);
  box.appendChild(extEl);
  row.appendChild(lab);
  row.appendChild(box);
  return row;
}
registerNodeSettingsForm("save", {
  gearTitle: () => I18n.t("保存路径 / 自动保存"),
  summary: saveSettingsSummary,
  /* 输入类型（文本→.md / 图像→.png /…）会换掉强制后缀，换掉的是「该写什么路径」；
     图像输出改了格式 / 尺寸时同样要换掉占位与提示，所以一起进签名 */
  signature: (node) =>
    "sv:" +
    saveMediaKind(node) +
    ":" +
    (saveMediaCertain(node) ? "1" : "0") +
    (typeof imageOutSummary === "function" ? ":" + imageOutSummary(node) : ""),
  build: (ctx) => {
    const node = ctx.node;
    const certain = saveMediaCertain(node);
    const media = saveMediaKind(node);
    const ext = certain ? (typeof saveFilenameExtOf === "function" ? saveFilenameExtOf(node) : "") || saveExtForMedia(media) : "";
    const extHint = certain ? "*" + ext : I18n.t("按输入类型自动决定");
    const hasWs = !!String(wfWorkspace() || "").trim();
    /* 后缀口径收进「保存路径」标题右侧的「?」（不再单独铺一行灰字） */
    const extTip = certain
      ? I18n.t("后缀由连进来的数据类型固定为 ") + extHint + I18n.t("，写错会自动纠正。")
      : I18n.t("还没连上输入，内容类型未定：先写文件名（不带后缀），接入输入后将按类型自动补后缀。");
    const hintEl = ctx.hint(nsPathModeHint(node.savePath, node));
    nsText(
      ctx,
      I18n.t("保存路径"),
      node.savePath,
      {
        span: true,
        live: true,
        id: nodeSettingsCtlId("savePath", node.id),
        placeholder: isBatch(node)
          ? node.batchMode === "agg"
            ? I18n.t("聚合：全部条目合并保存为 {路径}") + ext
            : I18n.t("批量：保存为 {路径}_{输入节点标题}") + ext
          : hasWs
            ? certain
              ? I18n.t("相对工作目录或绝对路径（") + extHint + I18n.t("）…")
              : I18n.t("相对工作目录或绝对路径（按输入类型自动补后缀）…")
            : certain
              ? I18n.t("保存路径（") + extHint + I18n.t("）…")
              : I18n.t("保存路径（按输入类型自动补后缀）…"),
        title:
          (hasWs
            ? I18n.t("有工作目录时可用相对路径；改顶栏工作目录后统一落盘到新目录。也可填绝对路径。后缀由输入类型固定。")
            : I18n.t("输出文件路径（图像 .png / 音频 .wav / 视频 .mp4 / MIDI .mid / 文本 .md）")) +
          "\n\n" +
          extTip,
        normalize: (v) => {
          const s = String(v || "").trim();
          /* 输入类型未定 → 不补后缀（与节点卡上的「文件名」同一口径） */
          const next = certain ? forcePathExt(s, ext) : s;
          return applySuperRelToPath(node, preferRelativeSavePath(next));
        },
        commit: { history: true, rerender: true },
      },
      (v) => {
        node.savePath = String(v || "").trim();
        syncGenFilenameFromSave(node);
        hintEl.textContent = nsPathModeHint(node.savePath, node);
      },
    );
    nsCheck(
      ctx,
      I18n.t("输入变化时自动保存"),
      node.auto !== false,
      (v) => {
        node.auto = v;
      },
      { title: I18n.t("上游输出更新时自动保存到指定路径") },
    );
    /* 图像保存：多一行「图像输出」设定（尺寸 / 裁剪 / 格式 / 质量）。
       控件本体在节点头部按钮的面板里（renderer/app-imageout.js），这里给出口与摘要。 */
    if (media === "image" && typeof window.openImageOutPop === "function") {
      const line = ctx.hint(saveImageOutLine(node));
      const box = document.createElement("div");
      box.className = "nsf-ctl";
      const ob = document.createElement("button");
      ob.type = "button";
      ob.className = "mini";
      ob.textContent = I18n.t("图像输出设定…");
      ob.title = I18n.t(
        "尺寸（等比例缩放 / 自定义像素）、裁剪（从中间裁 / 指定矩形）、格式（png / jpg / webp / bmp）、有损压缩质量",
      );
      ob.onclick = () => {
        const anchor = document.querySelector(
          '.wf-node[data-nid="' + node.id + '"] .n-imgout-btn',
        );
        window.openImageOutPop(node, anchor || ob);
        line.textContent = saveImageOutLine(node);
      };
      box.appendChild(ob);
      const rb = document.createElement("button");
      rb.type = "button";
      rb.className = "mini";
      rb.textContent = I18n.t("恢复默认");
      rb.title = I18n.t("恢复为「原样 + PNG」：与改动前的保存行为一致");
      rb.onclick = () => {
        if (typeof normalizeImageOut === "function") normalizeImageOut(node);
        node.oopMode = "orig";
        node.oopCrop = "none";
        node.oopFormat = "png";
        node.oopScale = 100;
        node.oopWidth = 0;
        node.oopHeight = 0;
        node.oopCropX = 0;
        node.oopCropY = 0;
        node.oopCropW = 0;
        node.oopCropH = 0;
        line.textContent = saveImageOutLine(node);
        ctx.commit({ history: true, rerender: true });
      };
      box.appendChild(rb);
      ctx.field(I18n.t("图像输出（尺寸 / 裁剪 / 格式 / 质量）"), box, {
        span: true,
        title: I18n.t(
          "默认「原样 + PNG」与改动前的保存行为完全一致；改设定后每个保存文件都会套用。",
        ),
      });
    }
  },
});

/* ── PDF 生成（保存族 · 文本 → PDF） */
const PDF_PAGE_SIZE_ITEMS = [
  ["A4", "A4"],
  ["A3", "A3"],
  ["A5", "A5"],
  ["Letter", "Letter"],
  ["Legal", "Legal"],
];
const PDF_MARGIN_ITEMS = [
  ["none", "无"],
  ["narrow", "窄"],
  ["normal", "标准"],
  ["wide", "宽"],
];
const PDF_FONT_SCALE_ITEMS = [
  ["s", "小"],
  ["m", "中"],
  ["l", "大"],
];
function pdfPageSizeLabel(v) {
  const hit = PDF_PAGE_SIZE_ITEMS.find((x) => x[0] === String(v || ""));
  return I18n.t((hit && hit[1]) || "A4");
}
function pdfMarginLabel(v) {
  const hit = PDF_MARGIN_ITEMS.find((x) => x[0] === String(v || ""));
  return I18n.t((hit && hit[1]) || "标准");
}
function pdfFontScaleLabel(v) {
  const hit = PDF_FONT_SCALE_ITEMS.find((x) => x[0] === String(v || ""));
  return I18n.t((hit && hit[1]) || "中");
}
/** PDF 生成节点的默认文件名 = **输入节点**的标题（不是本节点标题）。
    只有「恰好一条数据输入」时才取它的名字：多路输入合并成一份 PDF 时没有唯一来源，
    退回空串由调用方用本节点标题兜底。
    读取期算，不写进节点 —— 上游改名后文件名跟着变，不必手动同步。 */
function pdfDefaultNameOf(node) {
  if (!node || node.kind !== "save_pdf") return "";
  const srcs = [];
  const seen = new Set();
  for (const w of wiresTo(node.id)) {
    const src = nodeById(w.from);
    if (!src || isControlKind(src) || seen.has(src.id)) continue;
    seen.add(src.id);
    srcs.push(src);
  }
  if (srcs.length !== 1) return "";
  const t = String(
    (typeof itemTitleOf === "function" && itemTitleOf(srcs[0], 0, node)) ||
      srcs[0].title ||
      "",
  ).trim();
  return t;
}
/** 版面摘要（设置窗摘要行 / 节点卡上的说明行共用） */
function pdfLayoutSummary(node) {
  return (
    pdfPageSizeLabel(node && node.pdfPageSize) +
    " · " +
    I18n.t(node && node.pdfLandscape ? "横向" : "纵向") +
    " · " +
    I18n.t("边距") +
    pdfMarginLabel(node && node.pdfMargin) +
    " · " +
    I18n.t("字号") +
    pdfFontScaleLabel(node && node.pdfFontScale) +
    (node && node.pdfPageNumbers === false ? "" : " · " + I18n.t("页码"))
  );
}
function savePdfSettingsSummary(node) {
  const raw = String((node && node.savePath) || "").trim();
  const r = raw ? resolveSavePath(raw, node) : { ok: false };
  /* 没配路径时的实际落盘名 = 输入节点的标题（见 pdfDefaultNameOf），摘要照实说 */
  const defName =
    typeof pdfDefaultNameOf === "function" ? pdfDefaultNameOf(node) : "";
  const dest = r.ok
    ? r.path
    : raw || (defName ? defName + ".pdf" : I18n.t("（未设置保存路径）"));
  return dest + " · " + pdfLayoutSummary(node);
}
registerNodeSettingsForm("save_pdf", {
  gearTitle: () => I18n.t("保存路径 / PDF 版面"),
  summary: savePdfSettingsSummary,
  build: (ctx) => {
    const node = ctx.node;
    const hasWs = !!String(wfWorkspace() || "").trim();
    ctx.section(I18n.t("PDF 生成"), {
      tip: I18n.t(
        "接进来的文本按 Markdown 排版成 PDF：标题 / 列表 / 表格 / 代码块 / 图片都渲染，$…$ 与 $$…$$ 公式排成排版结果（与画布预览同一套公式渲染器）。\n\nPDF 只在点节点上的 ▶（或控制节点指挥）时生成，接线与上游更新不会自动落盘。",
      ),
    });
    const hintEl = ctx.hint(nsPathModeHint(node.savePath, node));
    nsText(
      ctx,
      I18n.t("保存路径"),
      node.savePath,
      {
        span: true,
        live: true,
        id: nodeSettingsCtlId("savePath", node.id),
        placeholder: isBatch(node)
          ? node.batchMode === "agg"
            ? I18n.t("聚合：全部条目合并为一个 PDF（{路径}.pdf）")
            : I18n.t("批量：保存为 {路径}_{输入节点标题}.pdf")
          : hasWs
            ? I18n.t("留空 = 用输入节点标题（相对工作目录或绝对路径 *.pdf）…")
            : I18n.t("留空 = 用输入节点标题（*.pdf）…"),
        title: I18n.t(
          "输出 PDF 路径。留空则默认用输入节点的标题命名；有工作目录时可用相对路径；后缀固定 .pdf，写错会自动纠正。",
        ),
        normalize: (v) =>
          applySuperRelToPath(
            node,
            preferRelativeSavePath(forcePathExt(String(v || "").trim(), ".pdf")),
          ),
        commit: { history: true, rerender: true },
      },
      (v) => {
        node.savePath = String(v || "").trim();
        hintEl.textContent = nsPathModeHint(node.savePath, node);
      },
    );
    /* 「输入变化时自动保存」这一栏对 PDF 生成不再成立（它只在点 ▶ 时生成），已移除；
       其余保存节点的自动保存开关不受影响（见 app-nodes.js 的 autoSaveSaves）。 */
    ctx.section(I18n.t("PDF 版面"));
    nsSelect(
      ctx,
      I18n.t("页面尺寸"),
      PDF_PAGE_SIZE_ITEMS,
      node.pdfPageSize || "A4",
      (v) => {
        node.pdfPageSize = v;
      },
      { commit: { history: true, rerender: true } },
    );
    nsCheck(
      ctx,
      I18n.t("横向"),
      !!node.pdfLandscape,
      (v) => {
        node.pdfLandscape = !!v;
      },
      { title: I18n.t("横向纸张（宽表格 / 宽公式更合适）"), commit: { history: true, rerender: true } },
    );
    nsSelect(
      ctx,
      I18n.t("页边距"),
      PDF_MARGIN_ITEMS,
      node.pdfMargin || "normal",
      (v) => {
        node.pdfMargin = v;
      },
      { commit: { history: true, rerender: true } },
    );
    nsSelect(
      ctx,
      I18n.t("正文字号"),
      PDF_FONT_SCALE_ITEMS,
      node.pdfFontScale || "m",
      (v) => {
        node.pdfFontScale = v;
      },
      { commit: { history: true, rerender: true } },
    );
    nsCheck(
      ctx,
      I18n.t("显示页码"),
      node.pdfPageNumbers !== false,
      (v) => {
        node.pdfPageNumbers = !!v;
      },
      { title: I18n.t("页脚居中显示「当前页 / 总页数」"), commit: { history: true, rerender: true } },
    );
    nsText(
      ctx,
      I18n.t("文档标题"),
      node.pdfTitle,
      {
        span: true,
        live: true,
        placeholder: node.title || "PDF生成",
        title: I18n.t(
          "可留空；填了就在正文顶部加一行居中大标题（PDF 属性里的标题也用节点标题）",
        ),
        commitOn: "input",
        commit: { history: true, rerender: true },
      },
      (v) => {
        node.pdfTitle = String(v || "");
      },
    );
    ctx.hint(I18n.t("当前版面：") + pdfLayoutSummary(node));
  },
});

/* save 的动作按钮（浏览 / 位置 / 打开）：留在 body 摘要行上 */
function savePathActionButtons(node) {
  const media = saveMediaKind(node);
  const btns = [];
  const br = document.createElement("button");
  br.className = "mini";
  br.textContent = I18n.t("浏览");
  br.onclick = async () => {
    const ws = String(wfWorkspace() || "").trim();
    /* 预填名也遵守「后缀待定」口径：输入类型未定就不给文件名挂后缀。
       PDF 生成另按自己的命名口径：默认名 = 输入节点的标题（见 pdfDefaultNameOf）。 */
    const defStem =
      (media === "pdf" && typeof pdfDefaultNameOf === "function" && pdfDefaultNameOf(node)) ||
      node.title ||
      "output";
    let defaultName = defStem + (saveFilenameExtOf(node) || "");
    const cur = String(node.savePath || "").trim();
    if (cur) {
      const r0 = resolveSavePath(cur, node);
      defaultName = r0.ok ? r0.path : cur;
    } else if (ws) {
      defaultName = joinPath(ws, applySuperRelToPath(node, defaultName));
    }
    const certain = saveMediaCertain(node);
    const filters = !certain
      ? [{ name: I18n.t("全部文件"), extensions: ["*"] }]
      : media === "text"
        ? [
            { name: "Markdown / Text", extensions: ["md", "txt", "json", "yaml", "yml"] },
            { name: I18n.t("全部文件"), extensions: ["*"] },
          ]
        : media === "image"
          ? [
              { name: I18n.t("图像"), extensions: ["png"] },
              { name: I18n.t("全部文件"), extensions: ["*"] },
            ]
          : media === "audio"
            ? [
                { name: I18n.t("音频"), extensions: ["wav", "mp3", "flac"] },
                { name: I18n.t("全部文件"), extensions: ["*"] },
              ]
            : media === "midi"
              ? [
                  { name: "MIDI", extensions: ["mid", "midi"] },
                  { name: I18n.t("全部文件"), extensions: ["*"] },
                ]
              : media === "pdf"
                ? [
                    { name: "PDF", extensions: ["pdf"] },
                    { name: I18n.t("全部文件"), extensions: ["*"] },
                  ]
                : [
                    { name: I18n.t("视频"), extensions: ["mp4"] },
                    { name: I18n.t("全部文件"), extensions: ["*"] },
                  ];
    const title = !certain
      ? I18n.t("选择保存位置")
      : media === "text"
        ? I18n.t("选择文本保存位置")
        : media === "image"
          ? I18n.t("选择图像保存位置")
          : media === "audio"
            ? I18n.t("选择音频保存位置")
            : media === "midi"
              ? I18n.t("选择 MIDI 保存位置")
              : media === "pdf"
                ? I18n.t("选择 PDF 保存位置")
                : I18n.t("选择视频保存位置");
    const r = await window.api.fileSaveDialog({ title, defaultName, filters });
    if (r.path) {
      /* 用户手选的路径：输入类型已定才补后缀，未定则保持原样（与其他入口同一口径） */
      const pickedExt = saveFilenameExtOf(node);
      node.savePath = preferRelativeSavePath(
        pickedExt ? forcePathExt(r.path, pickedExt) : r.path,
      );
      syncGenFilenameFromSave(node);
      scheduleSave();
      renderCanvas();
    }
  };
  btns.push(br);
  const hasPreviewTarget =
    (node.savedPaths && node.savedPaths.length) ||
    !!String(node.savedPath || "").trim() ||
    !!String(node.savePath || "").trim();
  if (hasPreviewTarget) {
    const op = document.createElement("button");
    op.className = "mini";
    op.textContent = I18n.t("位置");
    op.title = I18n.t("在文件夹中显示已保存文件");
    op.onclick = async () => {
      const last =
        (node.savedPaths && node.savedPaths[node.savedPaths.length - 1]) ||
        node.savedPath ||
        "";
      let show = "";
      if (last) {
        show = isAbsPath(last)
          ? last
          : resolveSavePath(last || node.savePath, node).path || last;
      } else {
        const paths = await resolveSavePreviewPaths(node);
        show = paths[0] || resolveSavePath(node.savePath, node).path || "";
      }
      if (show) window.api.shellShowItem(show);
    };
    btns.push(op);
    if (media === "text" || media === "pdf") {
      const openBtn = document.createElement("button");
      openBtn.className = "mini";
      openBtn.textContent = I18n.t("打开");
      openBtn.title =
        media === "pdf"
          ? I18n.t("应用内预览 PDF（翻页 / 缩放；预览窗里可切到系统阅读器）")
          : I18n.t("用阅读器打开（Markdown / YAML · 可编辑保存）");
      openBtn.onclick = async (ev) => {
        ev.stopPropagation();
        /* PDF 走应用内预览（路径解析与提示同头部按钮，口径只留一处） */
        if (media === "pdf") {
          await openPdfSaveTarget(node);
          return;
        }
        const last =
          (node.savedPaths && node.savedPaths[node.savedPaths.length - 1]) ||
          node.savedPath ||
          "";
        let target = "";
        if (last) {
          target = isAbsPath(last)
            ? last
            : resolveSavePath(last || node.savePath, node).path || last;
        } else {
          const paths = await resolveSavePreviewPaths(node);
          target = paths[0] || resolveSavePath(node.savePath, node).path || "";
        }
        if (!target) {
          toast(I18n.t("文件不存在或无法预览"), "warn");
          return;
        }
        openTextViewer(target);
      };
      btns.push(openBtn);
    }
  }
  return btns;
}

/* ── PDF 生成节点：预览态只列文件名 + 节点上方「打开」小按钮 */

/* 预览里显示的文件名：已生成用实际文件名，未生成给一句提示。 */
function savePdfNameText(node) {
  return node && node.savedPath
    ? fileName(node.savedPath)
    : I18n.t("尚未生成（点击 ▶ 生成 PDF）");
}

/* 打开已生成的 PDF：本次已保存的文件优先，否则看配置路径上是否已有文件； */
async function openPdfSaveTarget(node) {
  const last =
    (node.savedPaths && node.savedPaths[node.savedPaths.length - 1]) ||
    node.savedPath ||
    "";
  let target = "";
  if (last) {
    target = isAbsPath(last)
      ? last
      : resolveSavePath(last || node.savePath, node).path || last;
  } else {
    const paths = await resolveSavePreviewPaths(node);
    target = paths[0] || resolveSavePath(node.savePath, node).path || "";
  }
  if (!target) {
    toast(I18n.t("尚未生成 PDF：点节点上的 ▶ 生成"), "warn");
    return;
  }
  if (typeof openPdfPreview === "function") {
    openPdfPreview(target, { title: fileName(target) });
    return;
  }
  window.api.shellOpenPath(target);
}

/* PDF 预览图标（节点头部小按钮用）：放大镜 = 「看一眼预览」（不再用眼睛，色走 CSS 的绿色）。 */
const PDF_OPEN_ICON_SVG =
  '<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">' +
  '<circle cx="7" cy="7" r="3.6" fill="none" stroke="currentColor" stroke-width="1.5"/>' +
  '<path d="M9.7 9.7 13.2 13.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>' +
  "</svg>";

/* PDF 的 logo（保存节点 body 里那枚大图标）：红底圆角纸 + 白色 PDF 字样，
   底色走 currentColor（.sv-pdf-ico 给的是 PDF 红），字样恒白。 */
const PDF_LOGO_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true">' +
  '<rect x="2.2" y="1.8" width="19.6" height="20.4" rx="3.2" fill="currentColor"/>' +
  '<text x="12" y="15.4" text-anchor="middle" font-family="system-ui,-apple-system,\'Segoe UI\',Arial,sans-serif" font-size="7.6" font-weight="700" letter-spacing=".3" fill="#fff">PDF</text>' +
  "</svg>";

/* 泛用文件节点里留下的那份是不是 PDF（拖入 PDF 建的节点就是这一类）：
   有它就意味着「这个节点的文件类型已定」，类型转换入口一律不再露出。 */
function inputAnyHoldsPdf(node) {
  const p = String((node && node.anyFile) || "").trim();
  return !!p && typeof pdfIsPdfPath === "function" && !!pdfIsPdfPath(p);
}

/* PDF 生成节点头部的「打开」小按钮（节点上方）：预览 / 编辑态都在。
   按钮不用文字，直接用预览图标表示（文案只在 title / aria-label 里）。 */
function savePdfOpenButtonEl(node) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "n-play n-pdf-open";
  b.innerHTML = PDF_OPEN_ICON_SVG;
  b.title = I18n.t("预览 PDF：应用内翻页查看（预览窗里可用系统阅读器打开）");
  b.setAttribute("aria-label", I18n.t("预览 PDF"));
  b.onclick = (ev) => {
    ev.stopPropagation();
    openPdfSaveTarget(node);
  };
  return b;
}

/* 泛用文件节点（input_any）里放着一份 PDF —— 拖入画布就是这么建的 —— 头部给一枚 */
function inputAnyPdfButtonEl(node) {
  const p = String((node && node.anyFile) || "").trim();
  if (!inputAnyHoldsPdf(node)) return null;
  if (typeof openPdfPreview !== "function") return null;
  const b = document.createElement("button");
  b.type = "button";
  b.className = "n-play n-pdf-open";
  b.innerHTML = PDF_OPEN_ICON_SVG;
  b.title = I18n.t("预览这份 PDF：应用内翻页查看（窗里可切到系统阅读器）");
  b.setAttribute("aria-label", I18n.t("预览 PDF"));
  b.onclick = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    openPdfPreview(p, { title: fileName(p) });
  };
  return b;
}

/* ── wait_file：监视路径 + 轮询间隔 ── */
function waitFileInterval(node) {
  return Math.max(1, Math.min(60, Math.round(Number(node.waitIntervalSec) || 2)));
}
function waitFileSummary(node) {
  const raw = String(node.waitPath || "").trim();
  const r = raw ? resolveSavePath(raw, node) : { ok: false };
  return (
    (r.ok ? r.path : raw || I18n.t("（未设置监视路径）")) +
    " · " +
    I18n.t("轮询 ") +
    waitFileInterval(node) +
    I18n.t(" 秒")
  );
}
registerNodeSettingsForm("wait_file", {
  gearTitle: () => I18n.t("监视路径 / 轮询间隔"),
  summary: waitFileSummary,
  build: (ctx) => {
    const node = ctx.node;
    const hasWs = !!String(wfWorkspace() || "").trim();
    const hintEl = ctx.hint(nsPathModeHint(node.waitPath, node));
    nsText(
      ctx,
      I18n.t("监视路径（待生成的文件）"),
      node.waitPath,
      {
        span: true,
        live: true,
        placeholder: hasWs
          ? I18n.t("相对工作目录或绝对路径（待生成的文件）…")
          : I18n.t("监视路径（绝对路径，或先设工作目录后用相对路径）…"),
        title: I18n.t("待监视的文件路径"),
        normalize: (v) =>
          applySuperRelToPath(node, preferRelativeSavePath(String(v || "").trim())),
        commit: { history: true, rerender: true },
      },
      (v) => {
        node.waitPath = String(v || "").trim();
        hintEl.textContent = nsPathModeHint(node.waitPath, node);
      },
    );
    nsNumber(
      ctx,
      I18n.t("轮询间隔（秒）"),
      waitFileInterval(node),
      {
        min: 1,
        max: 60,
        step: 1,
        fallback: 2,
        title: I18n.t("文件未生成时每隔多少秒检查一次（1–60）"),
      },
      (v) => {
        node.waitIntervalSec = v;
      },
    );
  },
});

/* wait_file 的动作按钮（浏览 / 位置） */
function waitFileActionButtons(node) {
  const btns = [];
  const br = document.createElement("button");
  br.className = "mini";
  br.textContent = I18n.t("浏览");
  br.title = I18n.t("选择已有文件路径（只读选取，不会创建、修改或覆盖任何文件）");
  br.onclick = async () => {
    const r = await window.api.fileOpenDialog({
      title: I18n.t("选择要监视的文件路径"),
      filters: [{ name: I18n.t("全部文件"), extensions: ["*"] }],
    });
    if (r && r.path) {
      node.waitPath = applySuperRelToPath(
        node,
        preferRelativeSavePath(r.path),
      );
      scheduleSave();
      renderCanvas();
    }
  };
  btns.push(br);
  if (node.waitReady || String(node.waitPath || "").trim()) {
    const op = document.createElement("button");
    op.className = "mini";
    op.textContent = I18n.t("位置");
    op.title = I18n.t("在文件夹中显示监视路径（若文件尚不存在可能无法定位）");
    op.onclick = () => {
      const show = resolveSavePath(node.waitPath, node).path || "";
      if (show) window.api.shellShowItem(show);
    };
    btns.push(op);
  }
  return btns;
}

/* ── 节拍族：路数 / 延时 / 模式 ── */
function nsIntField(ctx, labelText, cur, min, max, fallback, onChange) {
  return nsNumber(
    ctx,
    labelText,
    cur,
    { min, max, step: 1, fallback, commit: { history: true, rerender: true } },
    onChange,
  );
}
function seqSummary(node) {
  normalizeSequencerNode(node);
  return (
    I18n.t("按序点燃 ") +
    node.seqOutputs +
    I18n.t(" 路") +
    " · " +
    (node.seqGapSec
      ? I18n.t("间隔 ") + formatDurationLabel(node.seqGapSec)
      : I18n.t("无间隔"))
  );
}
function gateSummary(node) {
  normalizeGateNode(node);
  return node.gateInputs + I18n.t(" 路 AND");
}
function mutexSummary(node) {
  normalizeMutexNode(node);
  return (
    I18n.t("多中选一 · ") +
    node.mutexInputs +
    I18n.t(" 路") +
    " · " +
    mutexModeLabel(node.mutexMode)
  );
}
registerNodeSettingsForm("timer", {
  gearTitle: () => I18n.t("模式 / 计划时间 / 间隔 / Cron"),
  summary: (node) => {
    normalizeTimerNode(node);
    const modeLab =
      node.timerMode === "once"
        ? I18n.t("一次（计划时间）")
        : node.timerMode === "cron"
          ? I18n.t("Cron 表达式")
          : I18n.t("间隔重复");
    const when =
      node.timerMode === "once"
        ? String(node.timerAt || "").replace("T", " ") || I18n.t("（未填）")
        : node.timerMode === "cron"
          ? String(node.timerCron || "")
          : I18n.t("每隔 ") + formatDurationLabel(node.timerEverySec);
    return (
      modeLab +
      " · " +
      when +
      " · " +
      (node.timerNextAt
        ? I18n.t("下次 ") + formatTimerWhen(node.timerNextAt)
        : I18n.t("未武装"))
    );
  },
  /* 模式一改，窗里的字段整块换（计划时间 / 天时分 / Cron 三选一） */
  signature: (node) => "timer:" + String((node && node.timerMode) || ""),
  build: (ctx) => {
    const node = ctx.node;
    const afterChange = () => {
      node.timerNextAt = computeTimerNextAt(node, Date.now());
      refreshTimerStatus(node);
    };
    nsSelect(
      ctx,
      I18n.t("模式"),
      [
        ["once", "一次（计划时间）"],
        ["interval", "间隔重复"],
        ["cron", "Cron 表达式"],
      ],
      node.timerMode,
      (v) => {
        node.timerMode = v;
        afterChange();
      },
      { commit: { history: true, rerender: true, rebuild: true } },
    );
    if (node.timerMode === "once") {
      nsText(
        ctx,
        I18n.t("计划时间（系统本地时间）"),
        String(node.timerAt || "").slice(0, 16),
        {
          type: "datetime-local",
          span: true,
          title: I18n.t("系统本地时间，到点触发一次后自动解除武装"),
          commit: { history: true, rerender: true },
        },
        (v) => {
          node.timerAt = v || "";
          afterChange();
        },
      );
    } else if (node.timerMode === "interval") {
      nsDuration(
        ctx,
        I18n.t("每隔（天 / 时 / 分）"),
        node.timerEverySec,
        { span: true },
        (sec) => {
          node.timerEverySec = sec;
          afterChange();
        },
      );
      ctx.hint(I18n.t("当前间隔：") + formatDurationLabel(node.timerEverySec));
    } else {
      const smart = document.createElement("button");
      smart.type = "button";
      smart.className = "mini primary";
      smart.textContent = I18n.t("智能填写");
      smart.title = I18n.t("用自然语言描述计划，由 AI 生成 Cron 表达式");
      smart.onclick = (ev) => {
        ev.stopPropagation();
        smartFillTimerCron(node);
      };
      nsText(
        ctx,
        I18n.t("Cron 表达式（分 时 日 月 周）"),
        node.timerCron,
        {
          span: true,
          placeholder: "0 * * * *",
          title: I18n.t("五段 Cron：分 时 日 月 周（本地时间；周 0/7=周日）"),
          actions: [smart],
          normalize: (v) => String(v || "").trim() || "0 * * * *",
          commit: { history: true, rerender: true },
        },
        (v) => {
          node.timerCron = v;
          afterChange();
        },
      );
    }
    ctx.hint(
      I18n.t("目标 ") +
        timerOutTargets(node).length +
        I18n.t(" 个节点 · 头部 ▶ 武装，body 的「立即触发」不等到点直接跑一次"),
    );
  },
});
registerNodeSettingsForm("delayer", {
  gearTitle: () => I18n.t("延时时长"),
  summary: (node) => {
    normalizeDelayerNode(node);
    return I18n.t("延时 ") + formatDurationLabel(node.delaySec);
  },
  build: (ctx) => {
    const node = ctx.node;
    nsDuration(
      ctx,
      I18n.t("延时（天 / 时 / 分）"),
      node.delaySec,
      { span: true },
      (sec) => {
        node.delaySec = sec;
      },
    );
  },
});
registerNodeSettingsForm("sequencer", {
  gearTitle: () => I18n.t("输出路数 / 步间间隔"),
  summary: seqSummary,
  build: (ctx) => {
    const node = ctx.node;
    nsIntField(
      ctx,
      I18n.t("输出路数（2–8）"),
      node.seqOutputs,
      2,
      8,
      3,
      (v) => {
        node.seqOutputs = v;
      },
    );
    nsDuration(
      ctx,
      I18n.t("步间间隔（天 / 时 / 分，可全 0）"),
      node.seqGapSec || 0,
      { span: true, allowZero: true },
      (sec) => {
        node.seqGapSec = Math.max(0, Math.min(DUR_MAX_SEC, sec));
      },
    );
  },
});
registerNodeSettingsForm("gate", {
  gearTitle: () => I18n.t("输入路数"),
  summary: gateSummary,
  build: (ctx) => {
    const node = ctx.node;
    nsIntField(
      ctx,
      I18n.t("输入路数（2–8）"),
      node.gateInputs,
      2,
      8,
      2,
      (v) => {
        node.gateInputs = v;
      },
    );
    ctx.hint(gateProgressLabel(node));
  },
});
registerNodeSettingsForm("splitter", {
  gearTitle: () => I18n.t("输出路数"),
  summary: (node) => {
    normalizeSplitterNode(node);
    return I18n.t("并行点燃 ") + node.splitOutputs + I18n.t(" 路");
  },
  build: (ctx) => {
    const node = ctx.node;
    nsIntField(
      ctx,
      I18n.t("输出路数（2–8）"),
      node.splitOutputs,
      2,
      8,
      3,
      (v) => {
        node.splitOutputs = v;
      },
    );
  },
});
registerNodeSettingsForm("counter", {
  gearTitle: () => I18n.t("每 N 次放行"),
  summary: (node) => {
    normalizeCounterNode(node);
    return (
      I18n.t("每 ") +
      node.counterEvery +
      I18n.t(" 次放行 · 当前 ") +
      node.counterCount +
      "/" +
      node.counterEvery
    );
  },
  build: (ctx) => {
    const node = ctx.node;
    nsIntField(
      ctx,
      I18n.t("每 N 次放行（2–99）"),
      node.counterEvery,
      2,
      99,
      2,
      (v) => {
        node.counterEvery = v;
      },
    );
  },
});
registerNodeSettingsForm("mutex", {
  gearTitle: () => I18n.t("输入路数 / 选择模式"),
  summary: mutexSummary,
  build: (ctx) => {
    const node = ctx.node;
    nsIntField(
      ctx,
      I18n.t("输入路数（2–8）"),
      node.mutexInputs,
      2,
      8,
      2,
      (v) => {
        node.mutexInputs = v;
      },
    );
    nsSelect(
      ctx,
      I18n.t("选择模式"),
      [
        ["first", "先到优先"],
        ["priority", "端口优先（小号优先）"],
        ["random", "随机一路"],
      ],
      node.mutexMode,
      (v) => {
        node.mutexMode = v;
      },
      { commit: { history: true, rerender: true } },
    );
  },
});

/* ── 网络族：端口 / 通道 / 协议（字段本体在 app-nodes.js 的 nsNetFields）── */
registerNodeSettingsForm("net_recv", {
  gearTitle: () => I18n.t("监听端口 / 通道 / 协议"),
  summary: (node) => netSettingsSummary(node, false),
  build: (ctx) => nsNetFields(ctx, ctx.node, false),
});
registerNodeSettingsForm("net_send", {
  gearTitle: () => I18n.t("目标地址 / 端口 / 通道 / 协议"),
  summary: (node) => netSettingsSummary(node, true),
  build: (ctx) => nsNetFields(ctx, ctx.node, true),
});

/* ── control：动作 / 补缺 ── */
registerNodeSettingsForm("control", {
  gearTitle: () => I18n.t("动作 / 补缺"),
  summary: (node) => {
    const n = controlTargets(node).length;
    return (
      I18n.t(node.ctrlAction === "clear" ? "清空" : "执行") +
      " · " +
      I18n.t("已连接 ") +
      n +
      I18n.t(" 个节点") +
      (node.ctrlAction === "clear" || !node.ctrlFillOnly ? "" : " · " + I18n.t("补缺"))
    );
  },
  build: (ctx) => {
    const node = ctx.node;
    nsSelect(
      ctx,
      I18n.t("动作"),
      [
        ["run", "执行"],
        ["clear", "清空"],
      ],
      node.ctrlAction === "clear" ? "clear" : "run",
      (v) => {
        node.ctrlAction = v;
      },
      { commit: { history: true, rerender: true } },
    );
    nsCheck(
      ctx,
      I18n.t("补缺：只执行尚无输出的节点"),
      !!node.ctrlFillOnly,
      (v) => {
        node.ctrlFillOnly = v;
      },
      {
        title: I18n.t("开启后点 ▶ 只跑还没有结果的已连接节点，避免重复跑已有输出"),
        commit: { history: true, rerender: true },
      },
    );
    const tg = controlTargets(node);
    ctx.hint(
      (tg.length
        ? I18n.t("已连接 ") +
            tg.length +
            I18n.t(" 个节点：") +
            tg
              .slice(0, 8)
              .map((t) => t.title || nodeKindLabel(t))
              .join("、") +
            (tg.length > 8 ? " …" : "")
        : I18n.t("尚未连接任何目标节点：从右侧端子拉线到要一键运行的节点。")
      ) + I18n.t("（连线在画布上改，不在这里）"),
    );
  },
});


/* 节点「设置」跳窗里的一个小占位（排在本文件后面的 app-nodes.js 没加载 / 该区块抛错时用）：
   Breeze 的两个文本框（输入文本 / 参考文本）—— breezeTextBoxesFor 在 app-nodes.js 里，
   装载期取不到，只能调用期取；卡片 body 与设置窗共用那一份实现。 */
function breezeTextBoxPlaceholder(msg) {
  const d = document.createElement("div");
  d.className = "n-reftext-hint";
  d.textContent = String(msg || "");
  return d;
}

/* 设置窗里的「角色」一行：当前角色 + 选择角色… / 清除。
   角色与样本组都存在节点字段上（presetId / presetGroupId），随节点持久化。 */
function breezePresetRow(node, onChange) {
  const box = document.createElement("span");
  box.className = "nsf-ctl breeze-role-row";
  const name = document.createElement("span");
  name.className = "n-text breeze-role-name";
  name.textContent = breezePresetLabelOf(node) || I18n.t("（未选：走端子 / 音色库）");
  const pick = document.createElement("button");
  pick.type = "button";
  pick.className = "mini";
  pick.textContent = I18n.t("选择角色…");
  pick.title = I18n.t("挑一个角色，再挑它的第几组样本（音频 + 样本文字 + 指令）");
  pick.onclick = (ev) => {
    ev.stopPropagation();
    openBreezePresetDialog(node, onChange);
  };
  box.appendChild(name);
  box.appendChild(pick);
  if (breezePresetIdOf(node)) {
    const clr = document.createElement("button");
    clr.type = "button";
    clr.className = "mini";
    clr.textContent = I18n.t("清除");
    clr.title = I18n.t("不用角色预设：回到端子 / 音色库模式（端口 1 / 2 重新参与）");
    clr.onclick = (ev) => {
      ev.stopPropagation();
      node.presetId = "";
      node.presetGroupId = "";
      try {
        scheduleSave(true);
      } catch (_) {}
      if (onChange) onChange();
    };
    box.appendChild(clr);
  }
  return box;
}

/* 角色 / 组名的下拉（节点 head 与 body 共用这一份选项口径）： */
let breezePresetPullPending = false;
function breezePresetChoiceList() {
  const list = (typeof breezePresetCache === "object" && breezePresetCache && breezePresetCache.presets) || [];
  return list.filter((p) => p && !p.draft);
}
/* 角色清单变了（首帧读到 / 新建 / 删除 / 拖动排序）后，把台上 breeze_gen 的卡片重建一次。 */
function breezeRefreshNodeCards() {
  const nodes = ((S.wf && S.wf.nodes) || []).filter((n) => n && n.kind === "breeze_gen");
  if (!nodes.length) return;
  const canRefresh = typeof refreshNodeEl === "function";
  let mountedCount = 0;
  for (const n of nodes) {
    let mounted = null;
    try {
      mounted = document.querySelector('.wf-node[data-nid="' + n.id + '"]');
    } catch (_) {
      mounted = null;
    }
    if (!mounted) continue;
    mountedCount++;
    try {
      if (canRefresh) refreshNodeEl(n.id);
      else renderCanvas();
    } catch (_) {}
  }
  /* 一颗卡片都还没挂上台（首帧正在建 DOM）：补一次整幅重绘，让下拉读到新清单 */
  if (!mountedCount && !canRefresh) {
    try {
      renderCanvas();
    } catch (_) {}
  }
}
function breezePresetPullOnce() {
  if (breezePresetPullPending || breezePresetCache.at) return;
  breezePresetPullPending = true;
  Promise.resolve()
    .then(() => breezePresetsLoad(true))
    .catch(() => [])
    .then(() => {
      breezePresetPullPending = false;
      breezeRefreshNodeCards();
    });
}
function breezeChoiceGroupsOf(presetId) {
  const p = breezePresetFind(breezePresetChoiceList(), presetId);
  return p && Array.isArray(p.groups) ? p.groups : [];
}
/* 下拉里的组：选中的组优先；节点没选过（或那一组没了）就落到第一组 */
function breezeChosenGroupId(node, groups) {
  const gid = breezePresetGroupIdOf(node);
  if (gid && groups.some((g) => g && g.id === gid)) return gid;
  return groups.length ? String(groups[0].id || "") : "";
}
function breezePickRoleOptions(sel, node) {
  const cur = breezePresetIdOf(node);
  const none = document.createElement("option");
  none.value = "";
  none.textContent = I18n.t("无（走端子 / 音色库）");
  sel.appendChild(none);
  let hit = false;
  for (const p of breezePresetChoiceList()) {
    const o = document.createElement("option");
    o.value = String(p.id);
    o.textContent = String(p.name || p.id);
    if (String(p.id) === cur) hit = true;
    sel.appendChild(o);
  }
  if (cur && !hit) {
    /* 角色被删了 / 清单还没读到：显式写出来，别让下拉假装「无」 */
    const o = document.createElement("option");
    o.value = cur;
    o.textContent = I18n.t("（角色已不可用）");
    sel.appendChild(o);
  }
  sel.value = cur;
}
function breezePickGroupOptions(sel, node) {
  const pid = breezePresetIdOf(node);
  const groups = breezeChoiceGroupsOf(pid);
  sel.textContent = "";
  if (!pid || !groups.length) {
    const o = document.createElement("option");
    o.value = "";
    o.textContent = pid ? I18n.t("（这个角色没有样本组）") : I18n.t("（先选角色）");
    sel.appendChild(o);
    sel.disabled = true;
    sel.value = "";
    return;
  }
  sel.disabled = false;
  groups.forEach((g, i) => {
    const o = document.createElement("option");
    o.value = String(g.id || "");
    o.textContent = breezePresetGroupLabel(g, i);
    sel.appendChild(o);
  });
  sel.value = breezeChosenGroupId(node, groups);
}
/* 选完立刻写回节点（随画布保存）；换角色 → 组跟着落到该角色第一组 */
function breezePickCommit(node, presetId, groupId) {
  if (!node) return;
  node.presetId = String(presetId || "");
  const groups = breezeChoiceGroupsOf(node.presetId);
  const want = String(groupId || "");
  node.presetGroupId = want && groups.some((g) => g && String(g.id) === want)
    ? want
    : groups.length
      ? String(groups[0].id || "")
      : "";
  try {
    scheduleSave(true);
  } catch (_) {}
  /* 必须就地重建这颗节点：renderCanvas 走复用快速通道（形状签名没变），不会重画下拉，
     表现就是「选了角色，组名还是灰的『（先选角色）』」。 */
  try {
    if (typeof refreshNodeEl === "function") refreshNodeEl(node.id);
    else renderCanvas();
  } catch (_) {
    try {
      renderCanvas();
    } catch (_) {}
  }
}
/** 一枚下拉（head 上紧凑、body 上带标签，样式只差一个 class） */
function breezePickSelect(kind, node, opts) {
  const o = opts || {};
  const sel = document.createElement("select");
  sel.className = o.cls != null ? o.cls : "n-field-sel";
  sel.dataset.breezePick = kind;
  if (kind === "role") {
    sel.title = I18n.t("选这个节点用哪个角色的声音（不选 = 走端子 / 音色库）");
    breezePickRoleOptions(sel, node);
  } else {
    sel.title = I18n.t("选这个角色用哪一组样本（音频 + 样本文字 + 指令）");
    breezePickGroupOptions(sel, node);
  }
  sel.addEventListener("mousedown", (ev) => ev.stopPropagation());
  sel.addEventListener("click", (ev) => ev.stopPropagation());
  sel.addEventListener("change", (ev) => {
    ev.stopPropagation();
    if (kind === "role") breezePickCommit(node, sel.value, "");
    else breezePickCommit(node, breezePresetIdOf(node), sel.value);
    if (typeof o.onChange === "function") o.onChange();
  });
  return sel;
}
/** body 里的「角色 + 组名」一行（同一行两枚下拉，见需求）。
 *  **只有语音节点（breeze_gen）有「角色」**：别的节点调进来一律返回空盒 ——
 *  这颗节点跟角色 / 音色预设没有任何关系，绝不能把这一行画到别人的 body 上。 */
function breezePickRow(node) {
  if (!node || node.kind !== "breeze_gen") return document.createElement("div");
  const row = document.createElement("div");
  row.className = "breeze-pick-row";
  const role = document.createElement("label");
  role.className = "n-field breeze-pick-role";
  role.appendChild(document.createTextNode(I18n.t("角色")));
  role.appendChild(breezePickSelect("role", node, { cls: "n-field-sel" }));
  const group = document.createElement("label");
  group.className = "n-field breeze-pick-group";
  group.appendChild(document.createTextNode(I18n.t("组名")));
  group.appendChild(breezePickSelect("group", node, { cls: "n-field-sel" }));
  row.appendChild(role);
  row.appendChild(group);
  return row;
}

/* body 下拉下面那条「高度较窄」的参考音试听条（需求：紧贴「角色 + 组名」下方）。 */
function breezeRefWaveEl(node) {
  if (!node || node.kind !== "breeze_gen") return null; /* 参考音试听条只属于语音节点 */
  if (typeof wavePreviewCreate !== "function") return null;
  const groups = breezeChoiceGroupsOf(breezePresetIdOf(node));
  if (!groups.length) return null;
  const gid = breezeChosenGroupId(node, groups);
  const g = groups.find((x) => x && String(x.id || "") === gid) || null;
  if (!g || g.hasAudio === false || !String(g.audioPath || "")) return null;
  const box = document.createElement("div");
  box.className = "breeze-ref-row";
  const aud = wavePreviewCreate("breezeref-" + node.id);
  if (aud && aud.classList) aud.classList.add("breeze-ref-wave");
  try {
    aud.title = I18n.t("试听这一组的参考音（角色样本，不走后端、不重新合成）");
  } catch (_) {}
  try {
    wavePreviewSetSource(aud, g.audioPath);
  } catch (_) {}
  box.appendChild(aud);
  return box;
}

/* 角色（音色预设）跳窗 —— 左列角色，右侧「浏览 / 三步向导」。 */
function openBreezePresetDialog(node, onDone) {
  if (!node) return;
  openOverlay(I18n.t("角色与音色"), { persistent: true });
  overlayKind = "breezePreset";
  const box = document.querySelector("#overlay .overlay-box");
  if (box) box.classList.add("wide");
  const host = document.getElementById("ovBody");
  if (!host) return;
  host.innerHTML = "";
  const wrap = document.createElement("div");
  wrap.className = "breeze-preset-dlg";
  const leftEl = document.createElement("div");
  leftEl.className = "breeze-preset-left";
  const listEl = document.createElement("div");
  listEl.className = "breeze-preset-list";
  const mainEl = document.createElement("div");
  mainEl.className = "breeze-preset-groups";
  leftEl.appendChild(listEl);
  wrap.appendChild(leftEl);
  wrap.appendChild(mainEl);
  host.appendChild(wrap);

  const api = window.api || {};
  const T = (s, o) => I18n.t(s, o);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const btn = (text, cls, title) => {
    const b = el("button", cls || "mini", text);
    b.type = "button";
    if (title) b.title = title;
    return b;
  };
  const lineRow = (label, cls) => {
    const r = el("div", cls || "bpf-row");
    if (label) r.appendChild(el("span", "bpf-label", label));
    return r;
  };
  const areaOf = (value, rows, placeholder) => {
    const a = document.createElement("textarea");
    a.rows = rows || 2;
    a.value = String(value || "");
    if (placeholder) a.placeholder = placeholder;
    return a;
  };
  const inputOf = (value, placeholder) => {
    const i = document.createElement("input");
    i.type = "text";
    i.value = String(value || "");
    if (placeholder) i.placeholder = placeholder;
    return i;
  };
  const rndSeed = () => 1 + Math.floor(Math.random() * 2147483000);
  /* design 模式官方建议 cfg=4；这里按「随机 3~5」抽一位小数，方便复现 */
  const rndCfg = () => Math.round((3 + Math.random() * 2) * 10) / 10;
  /* ── 提示词两档（用户口径：一档照当前，一档更详细） */
  const PROMPT_TIERS = [
    {
      id: "brief",
      label: "简洁（一句）",
      title: "一句话说完：性别年龄 + 音色 + 语速 + 情绪 + 场景（Breeze 官方推荐形态）",
    },
    {
      id: "detail",
      label: "详细（四段）",
      title: "四段分行：声线类型 / 音色关键词 / 共鸣位置 / 参考质感（信息更密，文本更长）",
    },
  ];
  const promptTierOf = (obj) => (obj && obj.tier === "detail" ? "detail" : "brief");
  const promptTierRow = (obj, onChange) => {
    const row = el("div", "bpf-ops breeze-tier-row");
    row.appendChild(el("span", "bp-sub", T("提示词档位")));
    for (const t of PROMPT_TIERS) {
      const on = promptTierOf(obj) === t.id;
      const b = btn(T(t.label), "mini" + (on ? " primary" : ""), T(t.title));
      b.setAttribute("aria-pressed", on ? "true" : "false");
      b.onclick = (ev) => {
        ev.stopPropagation();
        if (obj.tier === t.id) return;
        obj.tier = t.id;
        if (typeof onChange === "function") onChange();
        paint();
      };
      row.appendChild(b);
    }
    return row;
  };
  const fmtSec = (s) => (Number(s) > 0 ? I18n.t("{s} 秒", { s: Number(s).toFixed(1) }) : "");
  const errLine = (msg) => {
    const d = el("div", "bpf-err", String(msg || ""));
    return d;
  };
  /* 成功提示（已保存 / 已添加备选音色…）用绿字，不能跟「保存失败」同一个红字口径 */
  const okLine = (msg) => {
    const d = el("div", "bpf-ok", String(msg || ""));
    return d;
  };

  let presets = [];
  let curId = breezePresetIdOf(node);
  let view = "browse"; /* browse | wizard */
  let wiz = null;
  let errText = "";
  let okText = "";
  /* 左列搜索词（小写）：只过滤左列显示，不动角色数据；清空即恢复全部。
     匹配范围 = 角色名 + 各组组名 / 场景 / 参考台词 / 指令，找「那句台词的音色」也能搜到。 */
  let searchText = "";
  /* 拖动排序：dragId = 正在拖的角色 id（HTML5 DnD，左列正经角色可拖，草稿固定在顶部不参与） */
  let dragId = "";
  /* 草稿不靠内存变量记：它就在预设库里（draft:true + wizard 字段），关窗 / 重开都在 */
  let llmInfo = { ok: true, error: "", models: [], defaultModel: "", selected: "" };
  let sys = { checked: false, installed: false, apiUp: false, running: false, installing: false };
  let waveSeq = 0;
  let editBuf = null;

  const byId = (id) => presets.find((p) => p && p.id === String(id || "")) || null;
  const baseNameOf = (p) => String(p || "").replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "";
  const groupTitle = (g, i) =>
    (g.kind === "base" ? T("基础音色") : T("备选音色 {n}", { n: i })) + (g.name ? " · " + g.name : "");

  const apply = (preset, group) => {
    node.presetId = preset.id;
    node.presetGroupId = group ? group.id : "";
    /* 换角色后参考源换成预设：老的音色字段留着无害（不选角色时才会用），但端口 1/2 不再参与 */
    try {
      scheduleSave(true);
    } catch (_) {}
    try {
      if (typeof refreshNodeEl === "function") refreshNodeEl(node.id);
    } catch (_) {}
    try {
      renderCanvas();
    } catch (_) {}
    closeOverlay();
    if (typeof onDone === "function") onDone();
  };

  /* ── 标题栏那颗「组名」下拉（需求：角色与音色窗里，直接在标题处选组，默认为第一个）──
     选项 = 当前正在看的角色（curId）的样本组；节点选的正是这一组就默认它，否则第一组。
     一选就写回节点并保存（不必关窗），与组卡「用到这个节点」同一口径。 */
  let titleSel = null;
  const titleGroupRefresh = () => {
    if (!titleSel) return;
    const p = byId(curId);
    const groups = p && Array.isArray(p.groups) ? p.groups : [];
    titleSel.textContent = "";
    if (!groups.length) {
      const o = document.createElement("option");
      o.value = "";
      o.textContent = p ? T("（这个角色没有样本组）") : T("（还没有角色）");
      titleSel.appendChild(o);
      titleSel.disabled = true;
      return;
    }
    titleSel.disabled = false;
    groups.forEach((g, i) => {
      const o = document.createElement("option");
      o.value = String(g.id || "");
      o.textContent = breezePresetGroupLabel(g, i);
      titleSel.appendChild(o);
    });
    titleSel.value = breezeChosenGroupId(node, groups);
  };
  {
    const headHost = document.querySelector("#overlay .overlay-head");
    if (headHost) {
      titleSel = document.createElement("select");
      titleSel.className = "ov-title-sel ov-title-extra";
      titleSel.title = T("直接选这个角色用哪一组样本（组名）：选完立刻写回节点并保存");
      titleSel.addEventListener("mousedown", (ev) => ev.stopPropagation());
      titleSel.addEventListener("click", (ev) => ev.stopPropagation());
      titleSel.addEventListener("change", (ev) => {
        ev.stopPropagation();
        if (!curId) return;
        node.presetId = curId;
        node.presetGroupId = String(titleSel.value || "");
        try {
          scheduleSave(true);
        } catch (_) {}
        /* 同 breezePickCommit：节点上的下拉也得跟着换（renderCanvas 走复用通道不重画下拉） */
        try {
          if (typeof refreshNodeEl === "function") refreshNodeEl(node.id);
          else renderCanvas();
        } catch (_) {}
      });
      headHost.insertBefore(titleSel, headHost.querySelector(".ov-close-btn") || null);
    }
  }

  /* 公开组 → 保存载荷：不带 audio 就不会覆盖原文件（宿主按 id 保留），
     要换音频只在「音频参考」那一步显式传 data。 */
  const saveGroupsOf = (preset, edits) =>
    (preset.groups || []).map((g) => {
      const e = (edits && edits[g.id]) || {};
      return {
        id: g.id,
        name: e.name != null ? e.name : g.name,
        scene: e.scene != null ? e.scene : g.scene,
        kind: g.kind,
        source: g.source,
        refText: e.refText != null ? e.refText : g.refText,
        instruction: e.instruction != null ? e.instruction : g.instruction,
        seed: g.seed,
        cfg: g.cfg,
        candidateId: g.candidateId,
      };
    });

  const refreshPresets = async () => {
    try {
      const list = await breezePresetsLoad(true);
      presets = Array.isArray(list) ? list : [];
    } catch (_) {
      presets = [];
    }
    /* 默认选一个正经角色：草稿（未完成）不该被当成选中项 */
    if (!presets.some((p) => p && p.id === curId && !p.draft)) {
      const first = presets.find((p) => p && !p.draft);
      curId = first ? first.id : "";
    }
    /* 新建 / 改名 / 删除角色后，节点上的「角色」下拉立刻跟上（不再等下一次整幅重绘） */
    breezeRefreshNodeCards();
  };

  const loadLlm = async () => {
    if (typeof api.breezePresetLlm !== "function") return;
    let r = null;
    try {
      r = await api.breezePresetLlm();
    } catch (_) {
      r = null;
    }
    if (!r) return;
    llmInfo = r;
    if (wrap.isConnected) paint();
  };

  const loadSys = async () => {
    if (typeof api.breezeStatus !== "function") return;
    let r = null;
    try {
      r = await api.breezeStatus();
    } catch (_) {
      r = null;
    }
    if (r) {
      sys = {
        checked: true,
        installed: !!r.installed,
        apiUp: !!r.apiUp,
        running: !!r.running,
        installing: !!r.installing,
      };
    }
    if (wrap.isConnected) paint();
  };

  const isCloudOn = () => !!(window.MTNodeCompute && window.MTNodeCompute.resolveTargetFor(node, "breeze-tts-local"));

  /* 本地后端只管「合成音频」这一步，而且合成时主进程会自己拉起（ensureBackendForJob）： */
  const readyHint = (container) => {
    if (isCloudOn()) {
      const r = el("div", "bpf-ok");
      r.textContent = T("☁ 云端算力已开启：候选音频将通过算力共享远程合成并按量计费（无需启动本机 Breeze 后端）");
      container.appendChild(r);
      return true;
    }
    if (!sys.checked || sys.apiUp) return false;
    const r = el("div", "bpf-err");
    r.textContent = sys.installing
      ? T("插件正在安装 / 后端正在启动：第一次合成会比平时慢一点。")
      : sys.installed
        ? T("本地后端目前没在跑：合成音频时会自动启用（首次要加载约 7.7GB 权重，会慢一些）。")
        : T("还没安装 Breeze 本地后端：角色、声线设定与台词照常能建，只是合成不了候选音频。");
    const start = btn(T("去启用"), "mini primary");
    start.onclick = async (ev) => {
      ev.stopPropagation();
      try {
        await api.breezeStart();
      } catch (_) {}
      loadSys();
    };
    r.appendChild(document.createTextNode(" "));
    r.appendChild(start);
    container.appendChild(r);
    return true;
  };

  /* ── 浏览：看 / 改一个已存角色 ───────────────────────────────────────── */
  const paintBrowse = () => {
    mainEl.textContent = "";
    const p = byId(curId);
    if (!p) {
      const d = el("div", "breeze-preset-empty");
      d.textContent = presets.length
        ? T("左边挑一个角色")
        : T("还没有角色预设。点下面「＋ 新建角色」：给个角色名 + 一句声线设定，AI 会帮你把提示词和候选台词都写好。");
      mainEl.appendChild(d);
      return;
    }
    if (!editBuf || editBuf.id !== p.id) {
      /* 老预设（v1）没有 design：拿基础音色的指令兜底，保证「一切内容都能改」而不是空白框 */
      const baseG = (p.groups || []).find((g) => g.id === p.baseGroupId) || (p.groups || [])[0] || null;
      editBuf = {
        id: p.id,
        name: p.name,
        setting: p.design.setting || "",
        instruction: p.design.instruction || ((baseG && baseG.instruction) || ""),
        groups: {},
        tier: "brief",
      };
    }
    const buf = editBuf;
    const form = el("div", "breeze-preset-form");

    /* 这角色上还挂着一趟没做完的备选音色：只留一行提醒（不额外占左列一行）。
       提醒本身点一下就回到上次那一步；不摆「继续 / 丢弃」两颗按钮，
       删除只留右边那颗 ✕（删除通道还在，只是不抢眼）。 */
    if (p.wizard && p.wizard.kind === "alt") {
      const banner = el("div", "breeze-wiz-banner");
      banner.appendChild(
        el(
          "span",
          "",
          T("「{name}」有一趟备选音色还没做完（第{n}步）· 点这里接着做", {
            name: p.name || "",
            n: p.wizard.step || 1,
          }),
        ),
      );
      banner.title = T("点这里回到上次那一步");
      banner.onclick = () => {
        if (wiz && wiz.busy) return;
        restoreWizard(p);
      };
      const x = btn("✕", "mini breeze-wiz-x", T("删除这趟草稿（已合成的小样一起删，角色本身不动）"));
      x.onclick = async (ev) => {
        ev.stopPropagation();
        const yes = await confirmDialog(T("删除这趟没做完的备选音色？已经合成的小样会删掉，角色本身不动。"));
        if (!yes) return;
        await api.breezePresetSave({
          id: p.id,
          name: p.name,
          baseGroupId: p.baseGroupId,
          design: p.design,
          groups: saveGroupsOf(p),
          wizard: null,
        });
        await refreshPresets();
        editBuf = null;
        okText = T("已放弃这趟备选音色");
        paint();
      };
      banner.appendChild(x);
      form.appendChild(banner);
    }

    form.appendChild(el("div", "breeze-preset-form-title", T("角色名与声线设定")));
    const nameRow = lineRow(T("角色名"));
    const nameInp = inputOf(buf.name, T("例如：旁白 / 温柔女声 / 少年"));
    nameInp.oninput = () => {
      buf.name = nameInp.value;
    };
    nameRow.appendChild(nameInp);
    form.appendChild(nameRow);

    const setRow = lineRow(T("声线设定"), "bpf-row col");
    const setTa = areaOf(buf.setting, 2, T("一句话描述这个声音：年龄 / 质感 / 语速 / 性格 / 用途"));
    setTa.oninput = () => {
      buf.setting = setTa.value;
    };
    setRow.appendChild(setTa);
    form.appendChild(setRow);

    const insRow = lineRow(T("指令（提示词）"), "bpf-row col");
    const insTa = areaOf(buf.instruction, 3, T("送给 Breeze 的音色提示词：改了它，之后所有合成都按它来"));
    insTa.oninput = () => {
      buf.instruction = insTa.value;
    };
    insRow.appendChild(insTa);
    form.appendChild(insRow);

    const optRow = el("div", "bpf-ops");
    const optBtn = btn(T("用 AI 重新优化提示词"), "mini");
    optBtn.onclick = async (ev) => {
      ev.stopPropagation();
      if (!String(buf.setting || "").trim()) {
        errText = T("先写一句声线设定，再让 AI 优化");
        paint();
        return;
      }
      optBtn.disabled = true;
      optBtn.textContent = T("优化中…");
      const r = await api.breezePresetOptimize({
        name: buf.name,
        setting: buf.setting,
        scene: p.design.scene || "",
        tier: promptTierOf(buf),
      });
      if (r && r.ok && r.instruction) {
        buf.instruction = r.instruction;
        errText = "";
      } else {
        errText = T("优化失败") + "：" + String((r && (r.message || r.error)) || "");
      }
      paint();
    };
    optRow.appendChild(optBtn);
    optRow.appendChild(promptTierRow(buf));
    form.appendChild(optRow);

    if (errText) form.appendChild(errLine(errText));
    else if (okText) form.appendChild(okLine(okText));

    /* 各组：基础音色在前，备选按顺序排（草稿还没有组，这一段整块跳过） */
    const groups = (p.groups || []).slice().sort((a, b) => (a.kind === "base" ? -1 : b.kind === "base" ? 1 : a.index - b.index));
    let altN = 0;
    for (const g of groups) {
      const ord = g.kind === "base" ? 0 : ++altN;
      if (!buf.groups[g.id]) {
        buf.groups[g.id] = { name: g.name || "", scene: g.scene || "", refText: g.refText || "", instruction: g.instruction || "" };
      }
      const gb = buf.groups[g.id];
      const card = el("div", "breeze-group-card" + (g.kind === "base" ? " base" : ""));
      const head = el("div", "breeze-group-head");
      head.appendChild(el("span", "", groupTitle(g, ord)));
      const st = el("span", "bg-ok", g.hasAudio ? "" : T("⚠ 缺音频"));
      head.appendChild(st);
      card.appendChild(head);

      if (g.hasAudio && g.audioPath) {
        const wave = el("div", "breeze-group-wave");
        const player = wavePreviewCreate("breezepreset-" + p.id + "-" + g.id + "-" + waveSeq++);
        wavePreviewSetSource(player, g.audioPath);
        wave.appendChild(player);
        card.appendChild(wave);
      }

      const gNameRow = lineRow(T("组名"), "bpf-row col");
      const gName = inputOf(gb.name, T("例如：温柔 / 生气 / 旁白"));
      gName.oninput = () => {
        gb.name = gName.value;
      };
      gNameRow.appendChild(gName);
      card.appendChild(gNameRow);
      const gSceneRow = lineRow(T("场景 / 情绪（可空）"), "bpf-row col");
      const gScene = inputOf(gb.scene, T("例如：吵架 / 深夜电台 / 旁白"));
      gScene.oninput = () => {
        gb.scene = gScene.value;
      };
      gSceneRow.appendChild(gScene);
      card.appendChild(gSceneRow);

      const tRow = lineRow(T("台词（= 这组的参考文字，必须与音频逐字一致）"), "bpf-row col");
      const tTa = areaOf(gb.refText, 3);
      tTa.oninput = () => {
        gb.refText = tTa.value;
      };
      tRow.appendChild(tTa);
      card.appendChild(tRow);

      const iRow = lineRow(T("指令"), "bpf-row col");
      const iTa = areaOf(gb.instruction, 2, T("这一组（这个场景 / 情绪）的语气、语速、情绪"));
      iTa.oninput = () => {
        gb.instruction = iTa.value;
      };
      iRow.appendChild(iTa);
      card.appendChild(iRow);

      const ops = el("div", "breeze-group-ops");
      const use = btn(T("用这一组"), "mini primary");
      use.onclick = (ev) => {
        ev.stopPropagation();
        apply(p, g);
      };
      ops.appendChild(use);
      if (g.kind !== "base") {
        const mkBase = btn(T("设为基础音色"), "mini");
        mkBase.title = T("节点默认用基础音色；改完记得「保存修改」");
        mkBase.onclick = (ev) => {
          ev.stopPropagation();
          p.baseGroupId = g.id;
          for (const x of p.groups || []) x.kind = x.id === g.id ? "base" : "alt";
          okText = T("已把这一组设为基础音色，点「保存修改」生效");
          paint();
        };
        ops.appendChild(mkBase);
      }
      const del = btn(T("删除这一组"), "mini danger");
      del.onclick = async (ev) => {
        ev.stopPropagation();
        if ((p.groups || []).length <= 1) {
          errText = T("至少要留一组（基础音色）");
          paint();
          return;
        }
        if (!(await confirmDialog(T("删除这一组？它的音频副本会一起删掉。")))) return;
        const keep = saveGroupsOf(p, buf.groups).filter((x) => x.id !== g.id);
        const r = await api.breezePresetSave({
          id: p.id,
          name: buf.name,
          baseGroupId: p.baseGroupId === g.id ? (keep[0] && keep[0].id) || "" : p.baseGroupId,
          design: { setting: buf.setting, instruction: buf.instruction, scene: p.design.scene, language: p.design.language, model: p.design.model },
          groups: keep,
        });
        if (r && r.ok) {
          errText = "";
          okText = "";
          await refreshPresets();
          editBuf = null;
          paint();
        } else {
          errText = T("删除失败") + "：" + String((r && (r.message || r.error)) || "");
          paint();
        }
      };
      ops.appendChild(del);
      card.appendChild(ops);
      form.appendChild(card);
    }

    /* 候选小样池：还没收进角色的才留在这儿（收成组以后 group.candidateId 指回它，
       再列出来会出现「已经有这一组了还能再收一次」的重复入口） */
    const usedCandIds = new Set((p.groups || []).map((g) => String((g && g.candidateId) || "")).filter(Boolean));
    const cands = (p.candidates || []).filter((c) => !usedCandIds.has(String((c && c.id) || "")));
    if (cands.length) {
      form.appendChild(el("div", "breeze-preset-form-title", T("候选小样（还没收进角色）")));
      for (const c of cands) {
        const card = el("div", "breeze-cand-card");
        const head = el("div", "breeze-group-head");
        head.appendChild(el("span", "", T("候选 · {s}", { s: fmtSec(c.durationSec) || T("未合成") })));
        head.appendChild(el("span", "bp-sub", "seed " + (c.seed == null ? "-" : c.seed) + " · cfg " + (c.cfg == null ? "-" : c.cfg)));
        card.appendChild(head);
        if (c.hasAudio && c.audioPath) {
          const wave = el("div", "breeze-group-wave");
          const player = wavePreviewCreate("breezecand-" + p.id + "-" + c.id + "-" + waveSeq++);
          wavePreviewSetSource(player, c.audioPath);
          wave.appendChild(player);
          card.appendChild(wave);
        }
        const txt = el("div", "breeze-group-text", c.line);
        card.appendChild(txt);
        const ops = el("div", "breeze-group-ops");
        const adopt = btn(T("收为备选音色"), "mini");
        adopt.onclick = async (ev) => {
          ev.stopPropagation();
          const r = await api.breezePresetCandidatePick({ presetId: p.id, candidateId: c.id, name: "", scene: "" });
          if (r && r.ok) {
            errText = "";
            okText = T("已收为备选音色（可以在下面那组里改名 / 写场景）");
            await refreshPresets();
            editBuf = null;
            paint();
          } else {
            errText = T("采纳失败") + "：" + String((r && (r.message || r.error)) || "");
            paint();
          }
        };
        ops.appendChild(adopt);
        const rm = btn(T("删除"), "mini danger");
        rm.onclick = async (ev) => {
          ev.stopPropagation();
          const r = await api.breezePresetCandidateDelete({ presetId: p.id, candidateId: c.id });
          if (r && r.ok) {
            await refreshPresets();
            editBuf = null;
            paint();
          }
        };
        ops.appendChild(rm);
        card.appendChild(ops);
        form.appendChild(card);
      }
    }

    const ops = el("div", "bpf-ops");
    const save = btn(T("保存修改"), "mini primary");
    save.onclick = async (ev) => {
      ev.stopPropagation();
      save.disabled = true;
      const r = await api.breezePresetSave({
        id: p.id,
        name: buf.name,
        baseGroupId: p.baseGroupId,
        design: { setting: buf.setting, instruction: buf.instruction, scene: p.design.scene, language: p.design.language, model: p.design.model },
        groups: saveGroupsOf(p, buf.groups),
      });
      if (r && r.ok) {
        errText = "";
        okText = T("已保存");
        await refreshPresets();
        editBuf = null;
      } else {
        okText = "";
        errText = T("保存失败") + "：" + String((r && (r.message || r.error)) || "");
      }
      paint();
    };
    ops.appendChild(save);
    /* 草稿还没有基础音色，加备选 / 删角色都不该在这儿（丢弃走上面那条横幅） */
    if (!p.draft) {
      const addAlt = btn(T("＋ 添加备选音色"), "mini");
      addAlt.title = T("给这个角色再加一个场景 / 情绪用的备选音色（同样可以 AI 造声线或直接用音频）");
      addAlt.onclick = async (ev) => {
        ev.stopPropagation();
        /* 已经有一趟没做完就先问一句，别把它无声覆盖掉 */
        if (p.wizard && p.wizard.kind === "alt") {
          const yes = await confirmDialog(
            T("这个角色已经有一趟没做完的备选音色，要从头开始新的吗？（原来那趟会被替换）"),
          );
          if (!yes) return;
        }
        wizStart("alt");
      };
      ops.appendChild(addAlt);
      const delRole = btn(T("删除角色"), "mini danger");
      delRole.onclick = async (ev) => {
        ev.stopPropagation();
        if (!(await confirmDialog(T("删除角色「{name}」？它的全部音频副本与候选都会删掉。", { name: p.name })))) return;
        const r = await api.breezePresetDelete(p.id);
        if (r && r.ok) {
          errText = "";
          okText = "";
          await refreshPresets();
          editBuf = null;
          if (breezePresetIdOf(node) === p.id) {
            node.presetId = "";
            node.presetGroupId = "";
            try {
              scheduleSave(true);
              renderCanvas();
            } catch (_) {}
          }
          paint();
        }
      };
      ops.appendChild(delRole);
    }
    form.appendChild(ops);

    mainEl.appendChild(form);
  };

  /* ── 向导：① 声线设定 → ② 台词 / 候选合成 → ③ 确认 ─────────────────
     中途内容随时存盘（存进预设的 wizard 字段 + candidates/ 小样），关窗 / 切画布 / 崩了都能
     从左边那条灰色「未完成」回到上次那一步；只有用户点「丢弃草稿」才真的删。 */
  let wizKeySeq = 0;
  let saveTimer = 0;
  let savedAt = 0;
  const nowKey = () => "w" + ++wizKeySeq;
  const hasDraft = () => !!(wiz && wiz.presetId);
  const newCand = (line) => ({
    key: nowKey(),
    id: "",
    line: String(line || ""),
    seed: rndSeed(),
    cfg: rndCfg(),
    status: "idle",
    error: "",
    audioPath: "",
    durationSec: 0,
    seedTouched: false,
    cfgTouched: false,
  });
  const clockText = () => {
    const d = new Date(savedAt || Date.now());
    return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  };
  const savedLabel = () => (hasDraft() && savedAt ? T("草稿已保存 · {t}", { t: clockText() }) : "");

  /* 送宿主的向导快照：只有这几项会被持久化（宿主再做一次有界归一） */
  const wizSnapshot = () => {
    const w = wiz;
    if (!w) return null;
    return {
      kind: w.kind,
      step: w.step,
      entry: w.entry === "audio" ? "audio" : "design",
      count: w.count,
      /* 声线设定 / 指令：新建那趟在 design 里已经有一份，备选那趟只能存这儿
         （design 是角色自己的，不能被一趟备选覆盖） */
      setting: w.setting || "",
      instruction: w.instruction || "",
      scene: w.scene,
      groupName: w.groupName,
      language: w.language,
      refText: w.refText,
      audioPath: w.audioPath,
      audioName: w.audioName,
      lines: w.candidates.map((c, i) => ({
        id: c.key || "w" + i,
        line: c.line,
        seed: c.seed,
        cfg: c.cfg,
        status: c.status,
        error: c.error,
        candidateId: c.id || "",
        seedTouched: !!c.seedTouched,
        cfgTouched: !!c.cfgTouched,
        durationSec: Number(c.durationSec) || 0,
      })),
      at: Date.now(),
    };
  };

  const ensureDraft = async (force) => {
    const w = wiz;
    if (!w) return "";
    if (w.presetId && !force) return w.presetId;
    if (force) w.presetId = "";
    const r = await api.breezePresetSave({
      name: w.roleName || T("角色"),
      draft: true,
      design: {
        setting: w.setting,
        instruction: w.instruction,
        scene: w.scene,
        language: w.language,
        model: llmInfo.selected || "",
      },
      groups: [],
      wizard: wizSnapshot(),
    });
    if (!r || !r.ok || !r.preset || !r.preset.id) {
      w.err = T("建角色失败") + "：" + String((r && (r.message || r.error)) || "");
      return "";
    }
    w.presetId = r.preset.id;
    savedAt = Date.now();
    const at = presets.findIndex((p) => p && p.id === r.preset.id);
    if (at >= 0) presets[at] = r.preset;
    else presets.unshift(r.preset);
    return w.presetId;
  };

  /* 写盘：静默模式只更新时间那一行，不重建表单（否则光标会被打断） */
  const wizSave = async (silent) => {
    const w = wiz;
    if (!w || !w.presetId) return false;
    const target = w.kind === "alt" ? byId(w.presetId) : null;
    /* 备选那趟必须挂在真角色上：找不到就宁可报错，也不能另起一个空草稿 */
    if (w.kind === "alt" && !target) {
      if (!silent) {
        w.err = T("这个角色已经不在了（可能被删掉了）");
        paint();
      }
      return false;
    }
    const r = await api.breezePresetSave({
      id: w.presetId,
      name: w.roleName || (target && target.name) || T("角色"),
      /* 备选那趟也送 draft:true：宿主认「已定稿角色 + draft:true」为只更新设定，
         组与 draft 位原样保留，所以不会把这角色的基础音色冲掉 */
      draft: true,
      design:
        target && target.design
          ? target.design
          : {
              setting: w.setting,
              instruction: w.instruction,
              scene: w.scene,
              language: w.language,
              model: llmInfo.selected || "",
            },
      groups: [],
      wizard: wizSnapshot(),
    });
    if (!r || !r.ok) {
      if (!silent) {
        w.err = T("自动保存失败") + "：" + String((r && (r.message || r.error)) || "");
        paint();
      }
      return false;
    }
    w.presetId = r.preset.id;
    savedAt = Date.now();
    /* 内存里的清单跟着换（左列名字 / 草稿条目不靠下次读盘才刷新） */
    const at = presets.findIndex((p) => p && p.id === r.preset.id);
    if (at >= 0) presets[at] = r.preset;
    else presets.unshift(r.preset);
    if (!wrap.isConnected) return true;
    if (silent) {
      const n = mainEl.querySelector(".breeze-wiz-saved");
      if (n) n.textContent = savedLabel();
      /* 静默保存不重画（会打断正在打字的光标），但「取消」这颗按钮的含义已经变了：
         现在关掉是「留着草稿」，得当场把字换过来，否则用户以为点它什么都没留下 */
      const c = mainEl.querySelector(".breeze-wiz-keep");
      if (c && c.textContent === T("取消")) {
        c.textContent = T("稍后再弄");
        c.title = T("关掉窗口也不丢：左边会留一条「未完成」，随时接着做");
      }
    } else {
      paint();
    }
    return true;
  };
  const queueWizSave = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      if (!wiz) return;
      if (!wiz.presetId && !(await ensureDraft())) return;
      await wizSave(true);
    }, 500);
  };

  const wizStart = (kind) => {
    const p = kind === "alt" ? byId(curId) : null;
    wiz = {
      kind,
      presetId: p ? p.id : "",
      roleName: p ? p.name : "",
      entry: "design",
      step: 1,
      setting: p ? p.design.setting || "" : "",
      instruction: p ? p.design.instruction || "" : "",
      language: p ? p.design.language || "" : "",
      tier: "brief",
      scene: "",
      groupName: "",
      count: 3,
      candidates: [],
      selected: "",
      busy: false,
      canceled: false,
      err: "",
      audio: null,
      audioName: "",
      audioPath: "",
      refText: "",
    };
    savedAt = p && p.wizard ? Number(p.wizard.at) || 0 : 0;
    view = "wizard";
    errText = "";
    okText = "";
    paint();
    if (!llmInfo.models.length) loadLlm();
    if (!sys.checked) loadSys();
  };

  /* 从磁盘草稿原地恢复：台词 / seed / cfg / 手改标记 / 已经合成的小样全都回来 */
  const restoreWizard = (p) => {
    const w = (p && p.wizard) || {};
    const cands = (p && p.candidates) || [];
    wiz = {
      kind: w.kind === "alt" ? "alt" : "create",
      presetId: p.id,
      roleName: p.name || "",
      entry: w.entry === "audio" ? "audio" : "design",
      step: w.step || 1,
      setting: w.setting != null && w.setting !== "" ? String(w.setting) : (p.design && p.design.setting) || "",
      instruction:
        w.instruction != null && w.instruction !== "" ? String(w.instruction) : (p.design && p.design.instruction) || "",
      language: (p.design && p.design.language) || "",
      tier: "brief",
      scene: w.scene || "",
      groupName: w.groupName || "",
      count: w.count || 3,
      candidates: (Array.isArray(w.lines) ? w.lines : []).map((ln, i) => {
        const c = ln && ln.candidateId ? cands.find((x) => x && x.id === ln.candidateId) : null;
        const done = !!(c && c.hasAudio);
        return {
          key: (ln && ln.id) || "w" + i,
          id: (c && c.id) || "",
          line: (ln && ln.line) || "",
          seed: ln && ln.seed != null ? ln.seed : rndSeed(),
          cfg: ln && ln.cfg != null ? ln.cfg : rndCfg(),
          status: done ? "done" : ln && ln.status === "error" ? "error" : "idle",
          error: done ? "" : (ln && ln.error) || "",
          audioPath: done ? c.audioPath : "",
          durationSec: done ? c.durationSec : 0,
          seedTouched: !!(ln && ln.seedTouched),
          cfgTouched: !!(ln && ln.cfgTouched),
        };
      }),
      selected: "",
      busy: false,
      canceled: false,
      err: "",
      audio: null,
      audioName: w.audioName || "",
      audioPath: w.audioPath || "",
      refText: w.refText || "",
    };
    savedAt = Number(w.at) || 0;
    if (!wiz.candidates.length) wiz.step = 1;
    else if (wiz.step >= 3) wiz.step = 2; /* 回来重新挑一条（音频路径由候选池对回来） */
    view = "wizard";
    curId = p.id;
    errText = "";
    okText = "";
    paint();
    if (!llmInfo.models.length) loadLlm();
    if (!sys.checked) loadSys();
  };

  const wizCancel = () => {
    const w = wiz;
    if (w && w.busy) {
      w.canceled = true;
      if (w.activeCloudNodeId && window.MTNodeCompute && typeof window.MTNodeCompute.cancelCloudNodeJob === "function") {
        try { window.MTNodeCompute.cancelCloudNodeJob(w.activeCloudNodeId); } catch (_) {}
      }
      w.err = T("已取消：已经出来的候选保留着。");
      paint();
      return;
    }
    clearTimeout(saveTimer);
    view = "browse";
    wiz = null;
    errText = "";
    okText = "";
    paint();
  };

  /* 丢弃草稿是唯一的删除入口：新建的角色连角色一起删，备选那趟只清向导、角色不动 */
  const dropDraft = async () => {
    const w = wiz;
    if (!w) return;
    clearTimeout(saveTimer);
    if (!w.presetId) {
      view = "browse";
      wiz = null;
      paint();
      return;
    }
    const p = byId(w.presetId);
    const alt = w.kind === "alt";
    const yes = await confirmDialog(
      alt
        ? T("放弃这趟备选音色？已经合成的小样会删掉，角色本身不动。")
        : T("丢弃「{name}」的草稿？已经写的台词与合成的小样都会删掉。", {
            name: w.roleName || (p && p.name) || "",
          }),
    );
    if (!yes) return;
    if (alt && p) {
      await api.breezePresetSave({
        id: p.id,
        name: p.name,
        baseGroupId: p.baseGroupId,
        design: p.design,
        groups: saveGroupsOf(p),
        wizard: null,
      });
      await refreshPresets();
      editBuf = null;
      curId = p.id;
      wiz = null;
      view = "browse";
      okText = T("已放弃这趟备选音色");
      paint();
      return;
    }
    await api.breezePresetDelete(w.presetId);
    await refreshPresets();
    editBuf = null;
    wiz = null;
    view = "browse";
    curId = (presets.find((x) => !x.draft) || presets[0] || {}).id || "";
    okText = T("已丢弃草稿");
    paint();
  };

  /* 合成一条候选：seed / cfg 手改过就沿用（锁定），没动过就每次换随机 */
  const synthOne = async (c) => {
    const w = wiz;
    if (!w) return false;
    if (!String(c.line || "").trim()) {
      c.status = "error";
      c.error = T("台词是空的：先写一句再合成");
      return false;
    }
    if (!String(w.instruction || "").trim()) {
      c.status = "error";
      c.error = T("缺音色提示词：在这一步上方写一句（或回第①步点「AI 优化提示词」）");
      return false;
    }
    if (!c.seedTouched) c.seed = rndSeed();
    if (!c.cfgTouched) c.cfg = rndCfg();
    const prevCid = c.id || "";
    c.status = "running";
    c.cloudMsg = "";
    c.error = "";
    paint();
    if (isCloudOn()) {
      if (!(await ensureDraft())) {
        c.status = "error";
        c.error = w.err || T("创建草稿失败");
        paint();
        return false;
      }
      const candNodeId = String((node && node.id) || "breeze") + ":cand:" + String(c.key || Date.now());
      w.activeCloudNodeId = candNodeId;
      try {
        const cloudNodeStub = {
          id: candNodeId,
          kind: "breeze_gen",
          useCloudCompute: true,
          computeTarget: node.computeTarget,
        };
        const cloudParams = {
          nodeId: candNodeId,
          workflowId: (typeof S !== "undefined" && S && S.wf && S.wf.id) || "",
          text: String(c.line || "").trim(),
          instruction: String(w.instruction || "").trim(),
          mode: "design",
          cfgScale: c.cfg,
          seed: c.seed,
          response_format: "wav",
          purpose: "voice_design",
        };
        const cr = await window.MTNodeCompute.runNodeWithCloud("breeze-tts-local", cloudNodeStub, cloudParams, (ev) => {
          if (!ev) return;
          const pct = Number.isFinite(Number(ev.pct)) ? ` (${Number(ev.pct)}%)` : "";
          c.cloudMsg = String(ev.message || ev.stage || T("云端合成中…")) + pct;
          if (wrap.isConnected) {
            const stEl = wrap.querySelector(`[data-cand-st="${c.key}"]`);
            if (stEl) stEl.textContent = c.cloudMsg;
          }
        });
        if (!cr || !cr.ok || !cr.path) {
          c.status = "error";
          c.error = cr && cr.cancelled ? T("已取消") : String((cr && (cr.message || cr.error)) || T("云端合成失败"));
        } else if (typeof api.breezePresetCandidateImport === "function") {
          let ir = await api.breezePresetCandidateImport({
            presetId: w.presetId,
            line: c.line,
            instruction: w.instruction,
            seed: c.seed,
            cfg: c.cfg,
            audioPath: cr.path,
            durationSec: Number(cr.durationSec) || 0,
            replaceCandidateId: prevCid,
          });
          if (ir && !ir.ok && ir.error === "preset_missing") {
            const pid = await ensureDraft(true);
            if (pid) {
              ir = await api.breezePresetCandidateImport({
                presetId: pid,
                line: c.line,
                instruction: w.instruction,
                seed: c.seed,
                cfg: c.cfg,
                audioPath: cr.path,
                durationSec: Number(cr.durationSec) || 0,
                replaceCandidateId: prevCid,
              });
            }
          }
          if (ir && ir.ok && ir.candidate) {
            c.status = "done";
            c.id = ir.candidate.id;
            c.audioPath = ir.candidate.audioPath;
            c.durationSec = ir.candidate.durationSec;
            c.seed = ir.candidate.seed != null ? ir.candidate.seed : c.seed;
            c.cfg = ir.candidate.cfg != null ? ir.candidate.cfg : c.cfg;
            c.error = "";
            c.stale = false;
          } else {
            c.status = "error";
            c.error = String((ir && (ir.message || ir.error)) || T("写入候选音色失败"));
          }
        } else {
          c.status = "done";
          c.audioPath = cr.path;
          c.durationSec = Number(cr.durationSec) || 0;
          c.error = "";
          c.stale = false;
        }
      } catch (e) {
        c.status = "error";
        c.error = String((e && e.message) || e);
      } finally {
        if (w.activeCloudNodeId === candNodeId) w.activeCloudNodeId = "";
        c.cloudMsg = "";
      }
      queueWizSave();
      if (wrap.isConnected) paint();
      return c.status === "done";
    }
    const ask = async () => {
      try {
        return await api.breezePresetCandidate({
          presetId: w.presetId,
          line: c.line,
          instruction: w.instruction,
          seed: c.seed,
          cfg: c.cfg,
          replaceCandidateId: prevCid,
        });
      } catch (e) {
        return { ok: false, message: String((e && e.message) || e) };
      }
    };
    let r = await ask();
    /* 角色确实没了（换过数据目录 / 被别处删掉）→ 自动重建草稿再试一次，不该把 preset_missing 甩给用户 */
    if (r && !r.ok && r.error === "preset_missing") {
      const pid = await ensureDraft(true);
      if (pid) r = await ask();
    }
    if (!r || !r.ok) {
      c.status = "error";
      c.error = String((r && (r.message || r.error)) || "");
    } else {
      c.status = "done";
      c.id = r.candidate.id;
      c.audioPath = r.candidate.audioPath;
      c.durationSec = r.candidate.durationSec;
      c.seed = r.candidate.seed != null ? r.candidate.seed : c.seed;
      c.cfg = r.candidate.cfg != null ? r.candidate.cfg : c.cfg;
      c.error = "";
      c.stale = false;
    }
    queueWizSave();
    if (wrap.isConnected) paint();
    return c.status === "done";
  };

  /* 第一拍：只出 N 条台词（可逐条改），合成留给第二步的「全部开始生成」 */
  const genLines = async () => {
    const w = wiz;
    if (!w || w.busy) return;
    if (!String(w.setting || "").trim() && !String(w.instruction || "").trim()) {
      w.err = T("先写一句声线设定（或者直接写指令）");
      paint();
      return;
    }
    w.busy = true;
    w.err = "";
    w.canceled = false;
    paint();
    if (!String(w.instruction || "").trim()) {
      const r = await api.breezePresetOptimize({
        name: w.roleName,
        setting: w.setting,
        scene: w.scene,
        tier: promptTierOf(w),
      });
      if (r && r.ok && r.instruction) w.instruction = r.instruction;
      else w.err = T("提示词优化失败（可以手写指令继续）") + "：" + String((r && (r.message || r.error)) || "");
    }
    if (!String(w.instruction || "").trim()) {
      w.busy = false;
      paint();
      return;
    }
    if (!(await ensureDraft())) {
      w.busy = false;
      paint();
      return;
    }
    await wizSave(true);
    const lr = await api.breezePresetLines({
      name: w.roleName,
      setting: w.setting,
      instruction: w.instruction,
      scene: w.scene,
      count: w.count,
      avoid: w.candidates.map((c) => c.line).filter(Boolean),
    });
    if (!lr || !lr.ok) {
      /* 模型不可用也不挡路：进第二步自己写一条台词照样能合成 */
      w.err =
        T("台词生成失败（可以自己写台词继续）") + "：" + String((lr && (lr.message || lr.error)) || "");
      w.step = 2;
      if (!w.candidates.length) w.candidates.push(newCand(""));
      w.busy = false;
      queueWizSave();
      paint();
      return;
    }
    w.language = lr.language || w.language;
    w.candidates = (lr.lines || []).map((ln) => newCand(String(ln || "")));
    w.step = 2;
    w.busy = false;
    await wizSave(true);
    paint();
  };

  /* 第二拍：全部开始生成 —— 只跑「还没生成 / 失败」的，串行逐条出波形，可随时取消剩余 */
  const genAll = async () => {
    const w = wiz;
    if (!w || w.busy) return;
    const todo = w.candidates.filter((c) => c.status !== "done" || c.stale);
    if (!todo.length) {
      w.err = "";
      okText = T("全部候选都已经生成过了");
      paint();
      return;
    }
    if (!String(w.instruction || "").trim()) {
      w.err = T("缺音色提示词：在这一步上方写一句就行");
      paint();
      return;
    }
    w.busy = true;
    w.canceled = false;
    w.err = "";
    okText = "";
    paint();
    for (const c of todo) {
      if (w.canceled) break;
      await synthOne(c);
    }
    w.busy = false;
    if (w.canceled) w.err = T("已取消剩余：已经出来的候选保留着。");
    queueWizSave();
    paint();
  };

  /* 只重写这一条台词（其余不动）；已经有音频的顺手按新台词再合成一次 */
  const regenLine = async (c) => {
    const w = wiz;
    if (!w || w.busy) return;
    const others = w.candidates.filter((x) => x !== c).map((x) => x.line).filter(Boolean);
    w.busy = true;
    w.err = "";
    paint();
    const lr = await api.breezePresetLines({
      name: w.roleName,
      setting: w.setting,
      instruction: w.instruction,
      scene: w.scene,
      count: 1,
      avoid: others,
      sample: c.line,
    });
    if (lr && lr.ok && lr.lines && lr.lines.length) {
      c.line = String(lr.lines[0] || "");
      /* 已经有音频的候选要重抽：主进程会自己把后端拉起来，不再看这里的运行态 */
      if (c.id) {
        await synthOne(c);
      } else {
        c.status = "idle";
        c.audioPath = "";
      }
    } else {
      w.err = T("重写台词失败") + "：" + String((lr && (lr.message || lr.error)) || "");
    }
    w.busy = false;
    queueWizSave();
    paint();
  };

  const addOneCandidate = async () => {
    const w = wiz;
    if (!w || w.busy) return;
    w.busy = true;
    paint();
    const lr = await api.breezePresetLines({
      name: w.roleName,
      setting: w.setting,
      instruction: w.instruction,
      scene: w.scene,
      count: 1,
      sample: (w.candidates[w.candidates.length - 1] || {}).line || "",
      avoid: w.candidates.map((c) => c.line).filter(Boolean),
    });
    if (lr && lr.ok && lr.lines && lr.lines.length) {
      w.candidates.push(newCand(String(lr.lines[0] || "")));
    } else {
      w.err = T("再加一条失败（可以直接手写一条）") + "：" + String((lr && (lr.message || lr.error)) || "");
    }
    w.busy = false;
    queueWizSave();
    paint();
  };
  /* 手写一条：模型不可用 / 想要自己的台词时的出口 */
  const addManualCandidate = () => {
    const w = wiz;
    if (!w || w.candidates.length >= 8) return;
    w.candidates.push(newCand(""));
    queueWizSave();
    paint();
  };

  const finalize = async (asBase) => {
    const w = wiz;
    if (!w) return;
    const c = w.candidates.find((x) => x.id && x.id === w.selected);
    if (!c) {
      w.err = T("先挑一条候选（点「用这条」）");
      paint();
      return;
    }
    w.busy = true;
    w.err = "";
    paint();
    const pr = await api.breezePresetCandidatePick({
      presetId: w.presetId,
      candidateId: c.id,
      asBase: !!asBase,
      name: w.groupName,
      scene: w.scene,
    });
    if (!pr || !pr.ok) {
      w.err = T("保存失败") + "：" + String((pr && (pr.message || pr.error)) || "");
      w.busy = false;
      paint();
      return;
    }
    const pub = pr.preset;
    const sr = await api.breezePresetSave({
      id: pub.id,
      name: w.roleName || pub.name,
      draft: false,
      baseGroupId: asBase ? pr.groupId : pub.baseGroupId,
      /* 备选音色只往角色里加一组：角色的「声线设定 / 指令」是基础音色那一版的，
         这一趟的设定只属于这一组，不能反写回去把角色主设定改掉 */
      design:
        w.kind === "alt" && pub.design
          ? pub.design
          : {
              setting: w.setting,
              instruction: w.instruction,
              scene: w.scene,
              language: w.language,
              model: llmInfo.selected || "",
            },
      groups: saveGroupsOf(pub),
      /* 定稿：向导状态收掉，左列那条「未完成」跟着消失 */
      wizard: null,
    });
    if (!sr || !sr.ok) {
      w.err = T("保存失败") + "：" + String((sr && (sr.message || sr.error)) || "");
      w.busy = false;
      paint();
      return;
    }
    const saved = sr.preset;
    await refreshPresets();
    const fresh = byId(saved.id) || saved;
    view = "browse";
    wiz = null;
    editBuf = null;
    curId = fresh.id;
    if (asBase) {
      const g = (fresh.groups || []).find((x) => x.id === pr.groupId) || (fresh.groups || [])[0] || null;
      apply(fresh, g);
    } else {
      okText = T("已添加备选音色");
      paint();
    }
  };

  const saveAudioEntry = async () => {
    const w = wiz;
    if (!w) return;
    const refText = String(w.refText || "").trim();
    if (!String(w.roleName || "").trim() && w.kind === "create") {
      w.err = T("请填角色名");
      paint();
      return;
    }
    /* 恢复草稿后音频字节不在内存里（只留了路径）：按路径重新读一次，用户换过的文件也照这个走 */
    if (!w.audio && w.audioPath && typeof api.fileReadAudioBytes === "function") {
      try {
        const got = await api.fileReadAudioBytes(w.audioPath);
        if (got && got.ok && got.bytes) {
          w.audio = got.bytes;
          w.audioName = got.name || w.audioName || baseNameOf(w.audioPath);
        }
      } catch (_) {}
    }
    if (!w.audio) {
      w.err = T("请先选一段参考音频");
      paint();
      return;
    }
    if (!refText) {
      w.err = T("请填台词：这段音频里说的那句话（必须逐字一致），否则克隆不出来");
      paint();
      return;
    }
    w.busy = true;
    w.err = "";
    paint();
    const target = w.kind === "alt" ? byId(w.presetId) : null;
    const groupIn = {
      id: "",
      name: w.groupName,
      scene: w.scene,
      kind: "base",
      source: "audio",
      refText,
      instruction: w.instruction,
      audio: { name: w.audioName, data: w.audio },
    };
    const payload = target
      ? {
          id: target.id,
          name: target.name,
          baseGroupId: target.baseGroupId,
          design: target.design,
          groups: saveGroupsOf(target).concat([groupIn]),
          wizard: null,
        }
      : {
          /* 有草稿就把它转正（否则会多出一条「未完成」孤魂） */
          id: w.presetId || undefined,
          name: w.roleName,
          draft: false,
          design: {
            setting: w.setting,
            instruction: w.instruction,
            scene: w.scene,
            language: w.language,
            model: llmInfo.selected || "",
          },
          groups: [groupIn],
          wizard: null,
        };
    const r = await api.breezePresetSave(payload);
    if (!r || !r.ok) {
      w.err = T("保存失败") + "：" + String((r && (r.message || r.error)) || "");
      w.busy = false;
      paint();
      return;
    }
    const saved = r.preset;
    await refreshPresets();
    view = "browse";
    wiz = null;
    editBuf = null;
    curId = saved.id;
    const fresh = byId(saved.id) || saved;
    if (target) {
      okText = T("已添加备选音色");
      paint();
    } else {
      const g =
        (fresh.groups || []).find((x) => String(x.refText || "") === refText) || (fresh.groups || [])[0] || null;
      apply(fresh, g);
    }
  };

  const paintWizard = () => {
    mainEl.textContent = "";
    const w = wiz;
    if (!w) return;
    const form = el("div", "breeze-preset-form");
    const title = el("div", "breeze-preset-form-title");
    title.textContent =
      w.kind === "alt"
        ? T("给「{name}」添加备选音色", { name: w.roleName || (byId(w.presetId) || {}).name || "" })
        : T("新建角色");
    form.appendChild(title);
    /* 中途存盘的痕迹：先摆一行空的占位，存完由 wizSave 就地填字（空的时候 CSS 收掉，不占高度） */
    form.appendChild(el("div", "breeze-wiz-saved", savedLabel()));

    /* 步骤条 */
    const steps = el("div", "breeze-wiz-steps");
    [T("① 声线设定"), T("② 台词与候选"), T("③ 确认音色")].forEach((label, i) => {
      const s = el("span", "breeze-wiz-step" + (w.step === i + 1 ? " on" : i + 1 < w.step ? " done" : ""), label);
      s.onclick = () => {
        if (w.busy) return;
        if (i + 1 === 2 && !w.candidates.length) return;
        if (i + 1 === 3 && !w.candidates.some((c) => c.id)) return;
        w.step = i + 1;
        queueWizSave();
        paint();
      };
      steps.appendChild(s);
    });
    form.appendChild(steps);
    if (w.err) form.appendChild(errLine(w.err));

    if (w.step === 1) {
      /* 两个入口：AI 造声线 / 现成音频 */
      const tabs = el("div", "breeze-wiz-tabs");
      [
        ["design", T("声线设计（AI 造声线）")],
        ["audio", T("音频参考（我有现成音频）")],
      ].forEach(([k, label]) => {
        const b = btn(label, "mini" + (w.entry === k ? " primary" : ""));
        b.onclick = (ev) => {
          ev.stopPropagation();
          w.entry = k;
          w.err = "";
          paint();
        };
        tabs.appendChild(b);
      });
      form.appendChild(tabs);

      if (w.kind === "create") {
        const nameRow = lineRow(T("角色名"));
        const nameInp = inputOf(w.roleName, T("例如：旁白 / 温柔女声 / 少年"));
        nameInp.oninput = () => {
          w.roleName = nameInp.value;
          queueWizSave();
        };
        nameRow.appendChild(nameInp);
        form.appendChild(nameRow);
      }

      const settingRow = lineRow(T("声线设定（只需一句话）"), "bpf-row col");
      const settingTa = areaOf(w.setting, 2, T("例如：三十岁出头的女声，音色偏暖，语速慢，适合深夜电台"));
      settingTa.oninput = () => {
        w.setting = settingTa.value;
        queueWizSave();
      };
      settingRow.appendChild(settingTa);
      form.appendChild(settingRow);

      if (w.kind === "alt") {
        const sceneRow = lineRow(T("场景 / 情绪（备选音色靠它区分）"));
        const sceneInp = inputOf(w.scene, T("例如：生气质问 / 温柔安慰 / 少年感的旁白"));
        sceneInp.oninput = () => {
          w.scene = sceneInp.value;
          queueWizSave();
        };
        sceneRow.appendChild(sceneInp);
        form.appendChild(sceneRow);
      }

      if (w.entry === "design") {
        const modelRow = lineRow(T("写提示词用的模型"));
        const sel = document.createElement("select");
        const none = document.createElement("option");
        none.value = "";
        none.textContent = llmInfo.defaultModel
          ? T("跟随默认（{m}）", { m: llmInfo.defaultModel })
          : T("跟随默认");

        sel.appendChild(none);
        for (const m of llmInfo.models || []) {
          const o = document.createElement("option");
          o.value = m.id;
          o.textContent = m.id + (m.providerName ? " · " + m.providerName : "");
          sel.appendChild(o);
        }
        sel.value = llmInfo.selected || "";
        if (sel.value !== (llmInfo.selected || "")) sel.value = "";
        sel.onchange = async () => {
          const r = await api.breezePresetLlmSetModel(sel.value);
          if (r && r.llm) llmInfo = r.llm;
          paint();
        };
        modelRow.appendChild(sel);
        form.appendChild(modelRow);
        if (!llmInfo.ok && llmInfo.error) form.appendChild(errLine(llmInfo.error));

        const optRow = el("div", "bpf-ops");
        const optBtn = btn(T("AI 优化提示词"), "mini");
        optBtn.onclick = async (ev) => {
          ev.stopPropagation();
          if (!String(w.setting || "").trim()) {
            w.err = T("先写一句声线设定");
            paint();
            return;
          }
          optBtn.disabled = true;
          optBtn.textContent = T("优化中…");
          const r = await api.breezePresetOptimize({
            name: w.roleName,
            setting: w.setting,
            scene: w.scene,
            tier: promptTierOf(w),
          });
          if (r && r.ok && r.instruction) {
            w.instruction = r.instruction;
            w.err = "";
            if (r.model) w.modelUsed = r.model;
          } else {
            w.err = T("提示词优化失败") + "：" + String((r && (r.message || r.error)) || "");
          }
          paint();
        };
        optRow.appendChild(optBtn);
        /* 两档紧贴着优化按钮：默认简洁，换档后再点一次就出详细版 */
        optRow.appendChild(promptTierRow(w));
        const countSel = document.createElement("select");
        for (const n of [3, 4, 5, 6]) {
          const o = document.createElement("option");
          o.value = String(n);
          o.textContent = T("{n} 个候选", { n });
          countSel.appendChild(o);
        }
        countSel.value = String(w.count);
        countSel.onchange = () => {
          w.count = Number(countSel.value) || 3;
        };
        optRow.appendChild(countSel);
        form.appendChild(optRow);

        const insRow = lineRow(T("指令（提示词 · 可直接改）"), "bpf-row col");
        const insTa = areaOf(w.instruction, 4, T("AI 会按声线设定写好这一句；也可以自己改。留空 = 生成时自动优化"));
        insTa.oninput = () => {
          w.instruction = insTa.value;
          queueWizSave();
        };
        insRow.appendChild(insTa);
        form.appendChild(insRow);

        const ops = el("div", "bpf-ops");
        const go = btn(T("生成 {n} 条台词 →", { n: w.count }), "mini primary");
        go.disabled = !!w.busy;
        go.title = T("第一拍只出台词（可逐条改）；合成音频到第二步点「全部开始生成」");
        go.onclick = async (ev) => {
          ev.stopPropagation();
          await genLines();
        };
        ops.appendChild(go);
        const cancel = btn(hasDraft() ? T("稍后再弄") : T("取消"), "mini breeze-wiz-keep");
        cancel.title = hasDraft() ? T("关掉窗口也不丢：左边会留一条「未完成」，随时接着做") : "";
        cancel.onclick = (ev) => {
          ev.stopPropagation();
          wizCancel();
        };
        /* 草稿已经落盘了，就在这一步也给一个明面上的删除口 */
        if (hasDraft()) {
          const drop = btn(T("丢弃草稿"), "mini");
          drop.title = T("只有点这里才会真的删掉草稿与小样");
          drop.onclick = async (ev) => {
            ev.stopPropagation();
            await dropDraft();
          };
          ops.appendChild(drop);
        }
        ops.appendChild(cancel);
        form.appendChild(ops);
      } else {
        const audioRow = lineRow(T("参考音频"));
        const pick = btn(w.audioName ? T("换一段…") : T("选择音频…"), "mini");
        pick.title = T("本机音频：宿主会把它复制进预设库，之后移动 / 删除原文件也不影响角色");
        const fname = el("span", "bpf-file", w.audioName || T("还没有音频（必填）"));
        pick.onclick = async (ev) => {
          ev.stopPropagation();
          if (typeof api.fileOpenDialog !== "function" || typeof api.fileReadAudioBytes !== "function") {
            w.err = T("当前环境不能选本机文件：请在 MTNode 主窗口里操作");
            paint();
            return;
          }
          const r = await api.fileOpenDialog({
            title: T("选择参考音频"),
            defaultPath: String(typeof wfWorkspace === "function" ? wfWorkspace() : "").trim() || undefined,
            filters: [
              {
                name: T("音频"),
                extensions: ["wav", "flac", "mp3", "m4a", "aac", "ogg", "opus", "aiff", "aif"],
              },
            ],
          });
          const p = r && r.path;
          if (!p) return;
          const rd = await api.fileReadAudioBytes(p);
          if (!rd || !rd.ok || !rd.bytes) {
            w.err = T("读音频失败") + "：" + String((rd && (rd.error || rd.message)) || "");
            paint();
            return;
          }
          w.audio = rd.bytes;
          w.audioName = baseNameOf(p);
          w.audioPath = p;
          w.err = "";
          paint();
        };
        audioRow.appendChild(pick);
        audioRow.appendChild(fname);
        form.appendChild(audioRow);

        if (w.audioPath) {
          const waveRow = el("div", "bpf-row");
          const player = wavePreviewCreate("breezenew-" + waveSeq++);
          wavePreviewSetSource(player, w.audioPath);
          waveRow.appendChild(player);
          form.appendChild(waveRow);
        }

        const refRow = lineRow(T("台词（这段音频里说的那句话，逐字一致）"), "bpf-row col");
        const refTa = areaOf(w.refText, 3, T("与音频逐字一致（含重复与语气词）—— 它同时是这组的参考文字"));
        refTa.oninput = () => {
          w.refText = refTa.value;
        };
        refRow.appendChild(refTa);
        form.appendChild(refRow);

        const gRow = lineRow(T("组名（可空）"), "bpf-row col");
        const gName = inputOf(w.groupName, T("例如：温柔 / 旁白"));
        gName.oninput = () => {
          w.groupName = gName.value;
        };
        gRow.appendChild(gName);
        form.appendChild(gRow);

        const insRow = lineRow(T("指令（可空：留空就是纯克隆）"), "bpf-row col");
        const insTa = areaOf(w.instruction, 2, T("这一组的语气、语速、情绪；留空 = 只用参考音频克隆"));
        insTa.oninput = () => {
          w.instruction = insTa.value;
        };
        insRow.appendChild(insTa);
        form.appendChild(insRow);

        const optRow = el("div", "bpf-ops");
        const optBtn = btn(T("AI 帮我写指令"), "mini");
        optBtn.title = T("按角色名 + 声线设定写一句音色提示词（留空也可保存，只是少了语气控制）");
        optBtn.onclick = async (ev) => {
          ev.stopPropagation();
          optBtn.disabled = true;
          const r = await api.breezePresetOptimize({
            name: w.roleName,
            setting: w.setting || w.refText,
            scene: w.scene,
            tier: promptTierOf(w),
          });
          if (r && r.ok && r.instruction) {
            w.instruction = r.instruction;
            w.err = "";
          } else {
            w.err = T("提示词优化失败") + "：" + String((r && (r.message || r.error)) || "");
          }
          paint();
        };
        optRow.appendChild(optBtn);
        optRow.appendChild(promptTierRow(w));
        form.appendChild(optRow);

        const ops = el("div", "bpf-ops");
        const saveBtn = btn(w.kind === "alt" ? T("保存为备选音色") : T("保存并选用"), "mini primary");
        saveBtn.onclick = async (ev) => {
          ev.stopPropagation();
          await saveAudioEntry();
        };
        ops.appendChild(saveBtn);
        const cancel = btn(T("取消"), "mini");
        cancel.onclick = (ev) => {
          ev.stopPropagation();
          wizCancel();
        };
        ops.appendChild(cancel);
        form.appendChild(ops);
      }
    }

    if (w.step === 2) {
      const doneN = w.candidates.filter((c) => c.status === "done").length;
      const todoN = w.candidates.filter((c) => c.status !== "done" || c.stale).length;
      /* 音色提示词（instruction）就在试听这一步改：不走回头路，改完按新提示词重抽 */
      const insRow = lineRow(T("音色提示词（指令 · 决定音色）"), "bpf-row col");
      const insTa = areaOf(
        w.instruction,
        3,
        T("AI 按声线设定写的这一句，可以自己改；改完点「全部开始生成」/「重抽音频」按新提示词重合成"),
      );
      const insHint = el("div", "bp-sub", T("提示词改过了：已合成的候选要重抽才会换成新音色"));
      insHint.style.display = w.candidates.some((c) => c.stale) ? "" : "none";
      insTa.oninput = () => {
        w.instruction = insTa.value;
        /* 提示词变了，已经合成那版只对应旧提示词：标 stale 并立刻提示 */
        for (const c of w.candidates) if (c.status === "done") c.stale = true;
        insHint.style.display = w.candidates.some((c) => c.stale) ? "" : "none";
        queueWizSave();
      };
      insRow.appendChild(insTa);
      insRow.appendChild(insHint);
      form.appendChild(insRow);

      const headRow = el("div", "bpf-row breeze-wiz-genbar");
      headRow.appendChild(
        el("span", "bp-sub", T("台词 {n} 条 · 已生成 {d} 条", { n: w.candidates.length, d: doneN })),
      );
      const runAll = btn(w.busy ? T("生成中…") : T("全部开始生成"), "mini primary");
      runAll.disabled = !!w.busy || !todoN;
      runAll.title = T("只跑还没生成的 / 失败的 / 提示词改过要重抽的，逐条串行合成，每出一条就能试听");
      runAll.onclick = async (ev) => {
        ev.stopPropagation();
        await genAll();
      };
      headRow.appendChild(runAll);
      if (w.busy) {
        const stop = btn(T("取消剩余"), "mini");
        stop.onclick = (ev) => {
          ev.stopPropagation();
          wizCancel();
        };
        headRow.appendChild(stop);
      }
      form.appendChild(headRow);
      /* 只有这一步真要碰本地后端（合成音频）：提示放在这里，并且不置灰任何按钮 —— 起合成会自己拉起后端 */
      readyHint(form);

      w.candidates.forEach((c, i) => {
        const card = el("div", "breeze-cand-card");
        const head = el("div", "breeze-group-head");
        const left = el("span");
        left.textContent = T("候选 {n}", { n: i + 1 });
        head.appendChild(left);
        const stSpan = el(
          "span",
          "bp-sub",
          c.status === "running"
            ? c.cloudMsg || T("合成中…")
            : c.status === "error"
              ? T("失败：{m}", { m: c.error || "" })
              : /* 拿不到时长（后端没回 x-breeze-duration）也要说清楚「已经出结果了」，
                   否则卡片明明能播、标题却还挂着「等合成」 */
                (c.status === "done" ? fmtSec(c.durationSec) || T("已生成") : T("等生成")),
        );
        if (c.key) stSpan.setAttribute("data-cand-st", String(c.key));
        head.appendChild(stSpan);
        card.appendChild(head);

        const ta = areaOf(c.line, 3);
        ta.oninput = () => {
          c.line = ta.value;
          /* 台词改了，已经合成那版就只对应旧台词：标一下别让人误用 */
          c.stale = c.status === "done";
          queueWizSave();
        };
        card.appendChild(ta);
        if (c.stale) card.appendChild(el("div", "bp-sub", T("台词或提示词改过了：点「重抽音频」才会按新的重新合成")));

        const numRow = el("div", "bpf-row");
        numRow.appendChild(el("span", "bpf-label", "seed"));
        const seedInp = document.createElement("input");
        seedInp.type = "number";
        seedInp.value = String(c.seed);
        seedInp.style.width = "120px";
        seedInp.oninput = () => {
          c.seed = Number(seedInp.value) || 1;
          c.seedTouched = true;
          queueWizSave();
        };
        numRow.appendChild(seedInp);
        numRow.appendChild(el("span", "bpf-label", "cfg"));
        const cfgInp = document.createElement("input");
        cfgInp.type = "number";
        cfgInp.step = "0.1";
        cfgInp.min = "3";
        cfgInp.max = "5";
        cfgInp.value = String(c.cfg);
        cfgInp.style.width = "90px";
        cfgInp.oninput = () => {
          c.cfg = Math.max(3, Math.min(5, Number(cfgInp.value) || 4));
          c.cfgTouched = true;
          queueWizSave();
        };
        numRow.appendChild(cfgInp);
        const dice = btn("🎲", "mini");
        dice.title = T("随机换 seed 与 cfg（3~5），并解除手改锁定");
        dice.disabled = !!w.busy;
        dice.onclick = (ev) => {
          ev.stopPropagation();
          c.seed = rndSeed();
          c.cfg = rndCfg();
          c.seedTouched = false;
          c.cfgTouched = false;
          queueWizSave();
          paint();
        };
        numRow.appendChild(dice);
        if (c.seedTouched || c.cfgTouched) numRow.appendChild(el("span", "bp-sub", T("已锁定")));
        card.appendChild(numRow);

        if (c.status === "done" && c.audioPath) {
          const wave = el("div", "breeze-group-wave");
          const player = wavePreviewCreate("breezecandnew-" + i + "-" + waveSeq++);
          wavePreviewSetSource(player, c.audioPath);
          wave.appendChild(player);
          card.appendChild(wave);
        }

        const ops = el("div", "breeze-group-ops");
        const redo = btn(c.status === "done" ? T("重抽音频") : T("生成这条"), "mini");
        redo.disabled = !!w.busy;
        redo.title = T("用同一句台词重抽：seed / cfg 手改过就沿用，没动过就换随机");
        redo.onclick = async (ev) => {
          ev.stopPropagation();
          if (w.busy) return;
          w.busy = true;
          paint();
          await synthOne(c);
          w.busy = false;
          paint();
        };
        ops.appendChild(redo);
        const rewrite = btn(T("重写这条台词"), "mini");
        rewrite.disabled = !!w.busy;
        rewrite.title = T("只让 AI 换这一条（避开其它候选的台词），然后按新台词重合成");
        rewrite.onclick = async (ev) => {
          ev.stopPropagation();
          if (w.busy) return;
          await regenLine(c);
        };
        ops.appendChild(rewrite);
        const pickIt = btn(w.selected === c.id ? T("已选中") : T("用这条"), "mini" + (w.selected === c.id ? " primary" : ""));
        pickIt.disabled = c.status !== "done";
        pickIt.onclick = (ev) => {
          ev.stopPropagation();
          w.selected = c.id;
          w.step = 3;
          queueWizSave();
          paint();
        };
        ops.appendChild(pickIt);
        /* 减一条：连它已经合成的小样一起删（候选池里不留孤儿文件） */
        const del = btn(T("删掉这条"), "mini");
        del.disabled = !!w.busy;
        del.title = T("从这趟草稿里去掉这条台词，已经合成的小样一起删；随时可以再「＋ 手写一条」加回来");
        del.onclick = async (ev) => {
          ev.stopPropagation();
          if (w.busy) return;
          if (w.candidates.indexOf(c) < 0) return;
          w.candidates = w.candidates.filter((x) => x !== c);
          if (w.selected === c.id) w.selected = "";
          if (c.id && w.presetId && typeof api.breezePresetCandidateDelete === "function") {
            try {
              await api.breezePresetCandidateDelete({ presetId: w.presetId, candidateId: c.id });
            } catch (_) {}
          }
          queueWizSave();
          paint();
        };
        ops.appendChild(del);
        card.appendChild(ops);
        form.appendChild(card);
      });

      const ops = el("div", "bpf-ops");
      const more = btn(T("＋ 再加一条"), "mini");
      more.disabled = !!w.busy || w.candidates.length >= 8;
      more.onclick = async (ev) => {
        ev.stopPropagation();
        await addOneCandidate();
      };
      ops.appendChild(more);
      const manual = btn(T("＋ 手写一条"), "mini");
      manual.disabled = w.candidates.length >= 8;
      manual.title = T("自己写台词，然后按「生成这条」合成");
      manual.onclick = (ev) => {
        ev.stopPropagation();
        addManualCandidate();
      };
      ops.appendChild(manual);
      const back = btn(T("上一步：改声线设定"), "mini");
      back.disabled = !!w.busy;
      back.onclick = (ev) => {
        ev.stopPropagation();
        w.step = 1;
        queueWizSave();
        paint();
      };
      ops.appendChild(back);
      const cancel = btn(w.busy ? T("取消剩余") : T("稍后再弄"), "mini");
      cancel.title = w.busy ? "" : T("关掉也不丢：左边会留一条「未完成」");
      cancel.onclick = (ev) => {
        ev.stopPropagation();
        wizCancel();
      };
      ops.appendChild(cancel);
      form.appendChild(ops);
    }

    if (w.step === 3) {
      const c = w.candidates.find((x) => x.id === w.selected);
      if (!c) {
        w.step = 2;
        paint();
        return;
      }
      if (c.audioPath) {
        const wave = el("div", "breeze-group-wave");
        const player = wavePreviewCreate("breezepick-" + waveSeq++);
        wavePreviewSetSource(player, c.audioPath);
        wave.appendChild(player);
        form.appendChild(wave);
      }
      const gRow = lineRow(T("组名"), "bpf-row col");
      const gName = inputOf(w.groupName, T("例如：温柔 / 生气 / 旁白"));
      gName.oninput = () => {
        w.groupName = gName.value;
        queueWizSave();
      };
      gRow.appendChild(gName);
      form.appendChild(gRow);
      if (w.kind === "alt") {
        const sceneRow = lineRow(T("场景 / 情绪（可空）"), "bpf-row col");
        const sceneInp = inputOf(w.scene, T("例如：吵架 / 深夜电台 / 旁白"));
        sceneInp.oninput = () => {
          w.scene = sceneInp.value;
          queueWizSave();
        };
        sceneRow.appendChild(sceneInp);
        form.appendChild(sceneRow);
      }

      const tRow = lineRow(T("台词（这组的参考文字，由音频决定）"), "bpf-row col");
      const tTa = areaOf(c.line, 3);
      tTa.readOnly = true;
      tRow.appendChild(tTa);
      form.appendChild(tRow);

      const iRow = lineRow(T("指令（之后所有合成按它来）"), "bpf-row col");
      const iTa = areaOf(w.instruction, 3);
      iTa.oninput = () => {
        w.instruction = iTa.value;
        queueWizSave();
      };
      iRow.appendChild(iTa);
      form.appendChild(iRow);

      const ops = el("div", "bpf-ops");
      const saveBtn = btn(w.kind === "alt" ? T("保存为备选音色") : T("保存并用到这个节点"), "mini primary");
      saveBtn.disabled = !!w.busy;
      saveBtn.onclick = async (ev) => {
        ev.stopPropagation();
        if (w.kind === "alt") await finalize(false);
        else await finalize(true);
      };
      ops.appendChild(saveBtn);
      const back = btn(T("上一步：重挑"), "mini");
      back.onclick = (ev) => {
        ev.stopPropagation();
        w.step = 2;
        queueWizSave();
        paint();
      };
      ops.appendChild(back);
      const drop = btn(T("丢弃草稿"), "mini");
      drop.title = T("只有点这里才会真的删掉草稿与小样");
      drop.onclick = async (ev) => {
        ev.stopPropagation();
        await dropDraft();
      };
      ops.appendChild(drop);
      const cancel = btn(T("稍后再弄"), "mini");
      cancel.title = T("关掉也不丢：左边会留一条「未完成」");
      cancel.onclick = (ev) => {
        ev.stopPropagation();
        wizCancel();
      };
      ops.appendChild(cancel);
      form.appendChild(ops);
    }

    mainEl.appendChild(form);
  };

  /* ── 左列：顶部搜索框 + 角色列表（可拖动排序）──────────────────────── */
  const searchEl = document.createElement("input");
  searchEl.type = "search";
  searchEl.className = "breeze-preset-search";
  searchEl.placeholder = T("搜索角色…");
  searchEl.title = T("按角色名 / 场景 / 台词 / 指令快速筛选（边打边筛）");
  searchEl.addEventListener("mousedown", (ev) => ev.stopPropagation());
  searchEl.addEventListener("click", (ev) => ev.stopPropagation());
  searchEl.addEventListener("input", () => {
    const v = String(searchEl.value || "").trim().toLowerCase();
    if (v === searchText) return;
    searchText = v;
    paint();
  });
  leftEl.insertBefore(searchEl, listEl);

  const presetMatches = (p) => {
    if (!searchText) return true;
    const hay = [p.name || ""];
    for (const g of Array.isArray(p.groups) ? p.groups : []) {
      hay.push(g.name || "", g.scene || "", g.refText || "", g.instruction || "");
    }
    return hay.join("\n").toLowerCase().indexOf(searchText) >= 0;
  };
  const clearDropMarks = () => {
    for (const n of listEl.querySelectorAll(".drop-before, .drop-after")) {
      n.classList.remove("drop-before", "drop-after");
    }
  };
  /* 落盘排序：本地先排好立刻重画（不等 IPC），宿主再按同一份 id 顺序重写 index.json */
  const commitOrder = async (ids) => {
    if (typeof api.breezePresetReorder !== "function") return;
    try {
      const res = await api.breezePresetReorder(ids);
      if (res && res.ok && Array.isArray(res.presets)) {
        presets = res.presets;
        /* 节点上的角色下拉读的是 breezePresetCache（app-nodes.js），跟着刷新一次顺序 */
        try {
          if (typeof breezePresetsLoad === "function") {
            Promise.resolve(breezePresetsLoad(true)).then(() => breezeRefreshNodeCards()).catch(() => {});
          }
        } catch (_) {}
        if (wrap.isConnected) paint();
      }
    } catch (_) {}
  };
  const movePreset = (fromId, targetId, after) => {
    const ids = presets.map((p) => p.id);
    const from = ids.indexOf(String(fromId || ""));
    const target = ids.indexOf(String(targetId || ""));
    if (from < 0 || target < 0 || from === target) return Promise.resolve();
    ids.splice(from, 1);
    const at = ids.indexOf(String(targetId)) + (after ? 1 : 0);
    ids.splice(at, 0, String(fromId));
    presets = ids.map((id) => byId(id)).filter(Boolean);
    paint();
    return commitOrder(ids);
  };

  /* ── 左列 + 底部按钮 ───────────────────────────────────────────────── */
  const paint = () => {
    titleGroupRefresh();
    listEl.textContent = "";
    const draftRows = presets.filter((x) => x.draft && presetMatches(x));
    const realRows = presets.filter((x) => !x.draft && presetMatches(x));
    if (searchText && !draftRows.length && !realRows.length) {
      listEl.appendChild(el("div", "breeze-preset-empty", T("没有匹配「{q}」的角色", { q: searchEl.value.trim() })));
    } else if (!presets.length) {
      const d = el("div", "breeze-preset-empty", T("（还没有角色）"));
      listEl.appendChild(d);
    }
    /* 未完成的草稿排在最前面（灰色「未完成」）：只用一行字提醒，点这行就回到上次那一步；
       删除通道是右边那颗 ✕（不摆「继续 / 丢弃」按钮）。 */
    for (const p of draftRows) {
      const row = el("div", "breeze-preset-item draft" + (view === "wizard" && wiz && wiz.presetId === p.id ? " on" : ""));
      row.appendChild(el("span", "", T("未完成 · {name}", { name: p.name || "" })));
      const st = (p.wizard && p.wizard.step) || 1;
      const sub = el("span", "bp-sub", T("停在 第{n}步 · {t}", { n: st, t: p.wizard && p.wizard.at ? new Date(p.wizard.at).toLocaleString() : "" }));
      row.appendChild(sub);
      /* 整行点哪儿都回到上次那一步 */
      row.onclick = () => {
        if (wiz && wiz.busy) return;
        restoreWizard(p);
      };
      row.title = T("点这里回到上次那一步");
      const x = btn("✕", "mini breeze-wiz-x", T("删除这条未完成的草稿"));
      x.onclick = async (ev) => {
        ev.stopPropagation();
        if (wiz && wiz.busy) return;
        const yes = await confirmDialog(
          T("删除「{name}」这条未完成的草稿？已经写的台词与合成的小样都会删掉。", { name: p.name || "" }),
        );
        if (!yes) return;
        await api.breezePresetDelete(p.id);
        if (wiz && wiz.presetId === p.id) {
          wiz = null;
          view = "browse";
        }
        await refreshPresets();
        if (!curId || !byId(curId)) curId = (presets.find((x) => !x.draft) || presets[0] || {}).id || "";
        editBuf = null;
        paint();
      };
      row.appendChild(x);
      listEl.appendChild(row);
    }
    for (const p of realRows) {
      const b = el("button", "breeze-preset-item" + (view === "browse" && p.id === curId ? " on" : ""));
      b.type = "button";
      b.draggable = true;
      b.dataset.pid = p.id;
      b.appendChild(el("span", "", p.name));
      const groups = p.groups || [];
      const alts = groups.filter((g) => g.kind !== "base").length;
      b.appendChild(el("span", "bp-sub", T("基础 + {n} 备选", { n: alts })));
      b.onclick = () => {
        if (wiz && wiz.busy) return;
        /* 切角色也不丢向导：草稿已经存好了，回来从「未完成」接着做 */
        clearTimeout(saveTimer);
        curId = p.id;
        view = "browse";
        wiz = null;
        editBuf = null;
        errText = "";
        okText = "";
        paint();
      };
      /* 拖动排序：拖起来半透明，落到哪一行就插到它的上半 / 下半（drop-before / drop-after 画线提示） */
      b.title = T("按住拖动可以调整角色顺序");
      b.ondragstart = (ev) => {
        if (wiz && wiz.busy) {
          ev.preventDefault();
          return;
        }
        dragId = p.id;
        b.classList.add("dragging");
        try {
          ev.dataTransfer.effectAllowed = "move";
          ev.dataTransfer.setData("text/plain", p.id);
        } catch (_) {}
      };
      b.ondragend = () => {
        dragId = "";
        b.classList.remove("dragging");
        clearDropMarks();
      };
      b.ondragover = (ev) => {
        if (!dragId || dragId === p.id) return;
        ev.preventDefault();
        try {
          ev.dataTransfer.dropEffect = "move";
        } catch (_) {}
        const r = b.getBoundingClientRect();
        const after = ev.clientY > r.top + r.height / 2;
        clearDropMarks();
        b.classList.add(after ? "drop-after" : "drop-before");
      };
      b.ondragleave = () => b.classList.remove("drop-before", "drop-after");
      b.ondrop = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const from = dragId;
        const r = b.getBoundingClientRect();
        const after = ev.clientY > r.top + r.height / 2;
        dragId = "";
        clearDropMarks();
        if (!from || from === p.id) return;
        movePreset(from, p.id, after);
      };
      listEl.appendChild(b);
    }
    /* 拖到列表空白处 = 挪到最末（草稿行不参与，drop 只认 target 就是列表本身） */
    listEl.ondragover = (ev) => {
      if (dragId) ev.preventDefault();
    };
    listEl.ondrop = (ev) => {
      if (!dragId || ev.target !== listEl) return;
      ev.preventDefault();
      const last = presets.filter((x) => !x.draft).slice(-1)[0];
      const from = dragId;
      dragId = "";
      clearDropMarks();
      if (!last || last.id === from) return;
      movePreset(from, last.id, true);
    };
    if (view === "wizard") paintWizard();
    else paintBrowse();
  };

  /* 收窗（✕ / Esc / 底栏关闭）只关窗：草稿早就存好，左列会留一条「未完成」。
     真正删除只有两条路：向导底栏的「丢弃草稿」，或左列那条草稿右边的 ✕。 */
  const maybeClose = async () => {
    clearTimeout(saveTimer);
    if (wiz && wiz.presetId && !wiz.busy) await wizSave(true);
    closeOverlay();
  };

  const foot = document.getElementById("ovFoot");
  if (foot) {
    foot.innerHTML = "";
    const add = btn(T("＋ 新建角色"), "mini primary");
    add.title = T("给个角色名 + 一句声线设定：AI 写好提示词和候选台词，合成候选后挑一条当基础音色");
    add.onclick = (ev) => {
      ev.stopPropagation();
      wizStart("create");
    };
    foot.appendChild(add);
    const done = btn(T("关闭"), "mini");
    done.title = T("关掉不会丢草稿：左边会留一条「未完成」，随时接着做");
    done.onclick = (ev) => {
      ev.stopPropagation();
      maybeClose();
    };
    foot.appendChild(done);
  }

  /* 窗头那颗 ✕ 是通用宿主画的：先静默存一次再放行，别把刚敲的字丢掉 */
  const onKey = (e) => {
    if (!wrap.isConnected) {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("click", onX, true);
      return;
    }
    if (e.key === "Escape" && wiz && wiz.presetId) {
      /* 只截一次：存盘是异步的，但关窗照走（存的是快照） */
      clearTimeout(saveTimer);
      wizSave(true);
    }
  };
  const onX = (e) => {
    if (!wrap.isConnected) {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("click", onX, true);
      return;
    }
    const t = e.target;
    if (!t || !t.closest || !t.closest("#overlay .ov-close-btn")) return;
    clearTimeout(saveTimer);
    if (wiz && wiz.presetId) wizSave(true);
  };
  document.addEventListener("keydown", onKey, true);
  document.addEventListener("click", onX, true);

  paint();
  loadLlm();
  loadSys();
  refreshPresets().then(() => {
    if (wrap.isConnected) paint();
  });
}

/* ── breeze_gen：角色（音色预设）/ 指令 / cfg_scale / 种子 / 输出格式 / 输出路径 / 抽卡 */
registerNodeSettingsForm("breeze_gen", {
  gearTitle: () => I18n.t("角色 / 指令 / cfg_scale / 种子 / 输出格式 / 输出路径"),
  /* 调用期取：breezeGenParamSummaryText 在 app-nodes.js（本文件之后加载），顶层直接写
     标识符会让本文件的装载期在这里中断 —— 见文件开头 NODE_BROWSE_KINDS 处注释 */
  summary: (node) => breezeGenParamSummaryText(node),
  /* 选 / 换 / 清除角色后表单结构会变（音色 + 能力两行整块消失）→ 靠签名触发重建 */
  signature: (node) => breezePresetIdOf(node) + "|" + breezePresetGroupIdOf(node),
  build: (ctx) => {
    const node = ctx.node;
    const presetId = breezePresetIdOf(node);
    const roleSec = ctx.section(I18n.t("角色（音色预设）"));
    ctx.append(
      breezePresetRow(node, () => {
        ctx.commit({ history: true, rerender: true, rebuild: true });
      }),
    );
    if (presetId) {
      /* 说明收进小节标题右侧的「?」：不在小标题下再铺一行灰字 */
      ctx.tip(
        roleSec,
        I18n.t(
          "已选角色：参考音频与样本文字都来自这一组，端口 1 / 2 不参与合成；下方指令留空就用这一组自带的指令",
        ),
      );
    }
    if (!presetId) {
      /* 老口径：音色库 + 能力档（选了角色就整块不出现） */
      /* 音色：后端就绪时给下拉（列表随状态刷新），没就绪 / 没装插件时退回手填 */
      const voiceBox = document.createElement("span");
      voiceBox.className = "nsf-ctl";
      const voiceSel = document.createElement("select");
      voiceSel.id = nodeSettingsCtlId("breezevoice", node.id);
      const voiceInp = document.createElement("input");
      voiceInp.type = "text";
      voiceInp.id = nodeSettingsCtlId("breezevoiceinp", node.id);
      voiceInp.placeholder = I18n.t("音色名（后端未就绪时可手填）");
      voiceInp.value = String(node.voice || "");
      voiceSel.style.display = "none";
      voiceInp.style.display = "none";
      const paintVoice = (vs) => {
        if (!voiceSel.isConnected) return;
        voiceSel.textContent = "";
        const none = document.createElement("option");
        none.value = "";
        none.textContent = I18n.t("（不用音色库：只用端子的参考音频）");
        voiceSel.appendChild(none);
        if (vs && vs.length) {
          const cur = String(node.voice || "").trim();
          let found = !cur;
          for (const v of vs) {
            const o = document.createElement("option");
            o.value = v.id;
            o.textContent = v.name + (v.ready ? "" : I18n.t("（缺音频或文稿）"));
            if (cur && cur === v.id) {
              o.selected = true;
              found = true;
            }
            voiceSel.appendChild(o);
          }
          if (cur && !found) {
            const o = document.createElement("option");
            o.value = cur;
            o.textContent = cur;
            o.selected = true;
            voiceSel.appendChild(o);
          }
          voiceSel.style.display = "";
          voiceInp.style.display = "none";
        } else {
          voiceSel.style.display = "";
          voiceInp.style.display = "";
        }
      };
      const commitVoice = (v) => {
        node.voice = String(v || "").trim();
        syncNodeSettingsValue(node, "breezevoice", node.voice || I18n.t("（只用端子）"));
        ctx.commit({ history: true });
      };
      voiceSel.addEventListener("change", () => {
        voiceInp.value = voiceSel.value;
        commitVoice(voiceSel.value);
      });
      voiceInp.addEventListener("change", () => {
        commitVoice(voiceInp.value);
      });
      const voiceRef = document.createElement("button");
      voiceRef.className = "mini";
      voiceRef.textContent = "↻";
      voiceRef.title = I18n.t("刷新音色列表");
      const loadVoices = async () => {
        if (!window.api || !window.api.breezeStatus) return paintVoice([]);
        try {
          const st = await window.api.breezeStatus();
          const vs = (st && st.apiStatus && st.apiStatus.voices) || [];
          paintVoice(vs);
        } catch (_) {
          paintVoice([]);
        }
      };
      voiceRef.onclick = (ev) => {
        ev.stopPropagation();
        loadVoices();
      };
      voiceBox.appendChild(voiceSel);
      voiceBox.appendChild(voiceInp);
      voiceBox.appendChild(voiceRef);
      ctx.field(I18n.t("音色（音色库）"), null, { span: true }).appendChild(voiceBox);
      paintVoice([]);
      loadVoices();
      nsSelect(
        ctx,
        I18n.t("能力"),
        [
          ["auto", I18n.t("自动判定")],
          ["clone", I18n.t("音色克隆")],
          ["design", I18n.t("音色设计")],
          ["direction", I18n.t("音色导演")],
        ],
        breezeModeOf(node),
        (v) => {
          node.voiceMode = v;
          syncNodeSettingsValue(node, "breezemode", breezeModeLabel(v));
        },
        {
          id: nodeSettingsCtlId("breezemode", node.id),
          title: I18n.t(
            "官方语义：有参考音频且无 instruction = 音色克隆；有 instruction = 音色导演；无参考音频 = 音色设计",
          ),
          commit: { history: true },
        },
      );
    }
    /* 两个文本框（输入文本 / 参考文本）：与卡片 body 上那一组同源（app-nodes.js 的
       breezeTextBoxesFor，调用期取；端子 0 / 2 有输入时自动切只读回显；选了角色时只留输入文本）。 */
    {
      const lab = document.createElement("label");
      lab.className = "n-field nsf-span nsf-reftext";
      const cap = document.createElement("span");
      cap.textContent = I18n.t("文本（端子有输入时只读，端子为空才可编辑）");
      lab.appendChild(cap);
      if (typeof breezeTextBoxesFor === "function") {
        try {
          lab.appendChild(breezeTextBoxesFor(node, {}));
        } catch (_) {
          lab.appendChild(breezeTextBoxPlaceholder(I18n.t("文本区块未能加载（详见控制台）")));
        }
      } else {
        lab.appendChild(
          breezeTextBoxPlaceholder(I18n.t("文本区块不可用（renderer/app-nodes.js 未加载）")),
        );
      }
      ctx.root.appendChild(lab);
    }
    nsText(
      ctx,
      I18n.t("指令 instruction（端子为空时用）"),
      String(node.instruction || ""),
      {
        id: nodeSettingsCtlId("breezeinstr", node.id),
        span: true,
        live: true,
        placeholder: I18n.t("一位温柔自信的年轻女性，声音清晰，语气亲切（语言要与正文一致）"),
        title: I18n.t("自然语言指令；有 instruction 时官方建议 cfg_scale 用 4"),
        commit: { history: true },
      },
      (v) => {
        node.instruction = String(v || "");
      },
    );
    ctx.section(I18n.t("采样"));
    nsNumber(
      ctx,
      "cfg_scale",
      breezeCfgScaleOf(node),
      {
        id: nodeSettingsCtlId("breezecfg", node.id),
        min: 0.1,
        max: 10,
        step: 0.5,
        fallback: 4,
        title: I18n.t(
          "指令跟随强度：默认 4（官方建议 instruction 场景用 4）；「音色克隆」（有参考音频、无导演指令）恒为 1.0 —— 引擎的克隆模板不支持 CFG，要调请填一条导演指令",
        ),
      },
      (v) => {
        node.cfgScale = Math.max(0.1, Math.min(10, v || 4));
      },
    );
    nsNumber(
      ctx,
      I18n.t("种子"),
      breezeSeedOf(node),
      {
        id: nodeSettingsCtlId("mgseed", node.id),
        min: 0,
        max: 2147483647,
        step: 1,
        fallback: 42,
        title: I18n.t("采样种子（默认 42）：同种子同参考片段可复现同一段语音"),
      },
      (v) => {
        node.seed = Math.max(0, Math.floor(v || 0));
      },
    );
    nsCheck(
      ctx,
      I18n.t("摇数（每次执行种子 +1）"),
      node.rerollSeed !== false,
      (v) => {
        node.rerollSeed = v;
      },
      { title: I18n.t("每次执行种子 +1。默认关闭：语音固定种子，同一段文字每次输出同一段音频；打开后每次换一个念法") },
    );
    ctx.section(I18n.t("输出"));
    nsNumber(
      ctx,
      I18n.t("抽卡次数"),
      attemptCount(node),
      {
        id: nodeSettingsCtlId("mgrolls", node.id),
        min: 1,
        max: 10,
        step: 1,
        fallback: 1,
        title: I18n.t("连续生成次数（1–10）；多次时输出命名为 #1、#2 …"),
        commit: { rerender: true },
      },
      (v) => {
        node.attempts = attemptCount({ attempts: v });
        syncNodeSettingsValue(node, "mgrolls", String(node.attempts));
      },
    );
    nsSelect(
      ctx,
      I18n.t("输出格式"),
      [
        ["wav", "wav"],
        ["flac", "flac"],
        ["mp3", "mp3（需 ffmpeg）"],
      ],
      breezeFormatOf(node),
      (v) => {
        node.ttsFormat = v;
        if (String(node.outputPath || "").trim())
          applyMediaGenConfiguredPath(node, node.outputPath, "audio");
        syncNodeSettingsValue(
          node,
          "mgpath",
          mediaGenOutputRaw(node) || String(node.outputPath || ""),
        );
      },
      { commit: { history: true, rerender: true } },
    );
    nsMediaGenPathField(ctx, node, "audio");
  },
});

/* ═══════════ 端子标签（徽标正文 + 悬停提示）唯一真源 */
function setPortBadgeName(badge, text) {
  const s = document.createElement("i");
  s.className = "pb-name";
  s.textContent = String(text == null ? "" : text);
  badge.appendChild(s);
}

/* ═══════════ 节点层外侧端子命名（唯一真源） */
const SUPER_PORT_NAME_MAX = 12;

function superPortNamingAllowed(node) {
  if (!node || node.kind !== "super") return false;
  /* 工具节点层 / 批量容器 / 数据库副本：端子名由各自配置或契约决定 */
  if (node.tool || node.db || node.batchLoop) return false;
  return true;
}

function superPortNameNormalize(raw) {
  return String(raw == null ? "" : raw)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, SUPER_PORT_NAME_MAX);
}

function superPortNameOf(node, dir, idx) {
  if (!superPortNamingAllowed(node)) return "";
  const bag =
    node.portNames && typeof node.portNames === "object" ? node.portNames[dir] : null;
  if (!bag || typeof bag !== "object") return "";
  return superPortNameNormalize(bag[String(Math.max(0, Number(idx) || 0))]);
}

/* 写 / 删一个端子名。返回「值真的变了没有」——调用方据此决定入撤销栈 / 落盘 / 重绘。 */
function superPortNameSet(node, dir, idx, raw) {
  if (!superPortNamingAllowed(node)) return false;
  const key = String(Math.max(0, Number(idx) || 0));
  const name = superPortNameNormalize(raw);
  if (superPortNameOf(node, dir, key) === name) return false;
  if (!node.portNames || typeof node.portNames !== "object") node.portNames = {};
  if (!node.portNames[dir] || typeof node.portNames[dir] !== "object")
    node.portNames[dir] = {};
  if (name) node.portNames[dir][key] = name;
  else delete node.portNames[dir][key];
  /* 空容器一并清掉：画布 JSON 里不留一行空壳（老画布没有这个字段也照样读得懂） */
  for (const d of ["in", "out"]) {
    const b = node.portNames[d];
    if (b && typeof b === "object" && !Object.keys(b).length) delete node.portNames[d];
  }
  if (!Object.keys(node.portNames).length) delete node.portNames;
  return true;
}

/* 「名字（输入3）」：悬停提示 / 工作流库 / Agent 端口表同一份写法（名字 + 端子号）。 */
function superPortNameTagged(node, dir, idx) {
  const nm = superPortNameOf(node, dir, idx);
  if (!nm) return "";
  const i = Math.max(0, Number(idx) || 0);
  const tag = (dir === "in" ? I18n.t("输入") : I18n.t("输出")) + (i + 1);
  return I18n.t("{name}（{tag}）", { name: nm, tag: tag });
}

/* 悬停提示：端子名在前、原来那句说明在后（没起名就原样返回）。 */
function superPortTitleWithName(node, dir, idx, base) {
  if (!superPortNamingAllowed(node)) return base;
  const tagged = superPortNameTagged(node, dir, idx);
  if (!tagged) return base;
  return base ? tagged + " · " + base : tagged;
}

/* 当前端子数里已命名的个数（外观按钮的悬停提示用） */
function superPortNameCount(node) {
  if (!superPortNamingAllowed(node)) return 0;
  let n = 0;
  const ic = typeof inputCount === "function" ? inputCount(node) : 0;
  for (let i = 0; i < ic; i++) if (superPortNameOf(node, "in", i)) n++;
  const oc = typeof outputCount === "function" ? outputCount(node) : 0;
  for (let i = 0; i < oc; i++) if (superPortNameOf(node, "out", i)) n++;
  return n;
}

/* 端子名的渲染签名（只给 canvasNodeSig 用）：改名后签名变了才会整幅重建，徽标才跟着换。 */
function superPortNamesSig(node) {
  if (!node || !node.portNames || typeof node.portNames !== "object") return "";
  const out = [];
  for (const dir of ["in", "out"]) {
    const bag = node.portNames[dir];
    if (!bag || typeof bag !== "object") continue;
    for (const k of Object.keys(bag).sort())
      out.push(dir + k + "=" + superPortNameNormalize(bag[k]));
  }
  return out.join(",");
}

/* 端子标签正文：见上方注释块（画布上每一个端子都要有，按 dir 决定「输入N / 输出N」）。 */
function portBadgeText(node, dir, idx, opt) {
  const o = opt && typeof opt === "object" ? opt : {};
  const i = Math.max(0, Number(idx) || 0);
  const isIn = dir === "in";
  const fb = (isIn ? I18n.t("输入") : I18n.t("输出")) + (i + 1);
  if (!node) return { badge: fb, title: "", zh: true };
  /* isFnTNode / isANode / isDNode 由调用方先算好（它们要读 toolConfig / 素材条目 /
     交付清单，逐个端子重算一遍没有意义）—— 没传就按节点自己判，保证单独调用也对。 */
  const fnTool =
    typeof o.fnTool === "boolean"
      ? o.fnTool
      : typeof isFnToolNode === "function" && isFnToolNode(node);
  const asset =
    typeof o.asset === "boolean"
      ? o.asset
      : typeof isAssetNode === "function" && isAssetNode(node);
  if (node.kind === "input_batch") {
    return isIn
      ? { badge: I18n.t("聚合 ") + (i + 1), title: I18n.t("接入上游节点以聚合进批量清单"), zh: true }
      : { badge: I18n.t("批次出"), title: I18n.t("输出合并后的 BatchList 集合"), zh: true };
  }
  if (
    typeof isBatchContainerNode === "function" &&
    isBatchContainerNode(node) &&
    typeof window !== "undefined" &&
    window.MTBatch
  ) {
    return {
      badge: window.MTBatch.portBadge(node, dir, i),
      title: window.MTBatch.portLabel(node, dir, i),
      zh: true,
    };
  }
  /* 节点层：用户在「外观」面板里起的端子名优先于一切默认名（含控制口 —— 控制口没起名时
     照旧写「控制」）。工具节点层的端子名来自参数表，不走这里（见 superPortNamingAllowed）。 */
  if (node.kind === "super" && !fnTool && !asset) {
    const nm = superPortNameOf(node, dir, i);
    if (nm)
      return { badge: nm, title: superPortNameTagged(node, dir, i), zh: true };
  }
  /* 这一颗端子本身就是控制端子（端子级）：只有它直接写「控制」 */
  const ctrlPort =
    typeof o.ctrlIsPort === "boolean"
      ? o.ctrlIsPort
      : isIn
        ? portBadgeInIsCtrlPort(node, i)
        : portBadgeOutIsCtrlPort(node, i);
  if (ctrlPort) return { badge: I18n.t("控制"), title: "", zh: true };
  /* 输出侧节点的控制语义（节点级）：给下面「其余控制类节点」那一档用 */
  const ctrlOut =
    typeof o.ctrl === "boolean" ? o.ctrl : portBadgeIsControlOut(node, i);

  if (isIn) {
    if (asset) {
      const items = typeof assetItems === "function" ? assetItems(node) : [];
      const it = items[i] || {};
      const t = String(it.title || "").trim() || I18n.t("内容 ") + (i + 1);
      return {
        badge: t,
        title: I18n.t("内容端子「") + t + I18n.t("」· 与同名输出端子一一对应"),
        zh: true,
      };
    }
    if (fnTool) {
      const pl = typeof fnToolParamList === "function" ? fnToolParamList(node, "in") : [];
      if (i === 0) return { badge: I18n.t("控制"), title: "", zh: true };
      const p = pl[i - 1] || {};
      return {
        badge: String(p.name || "").trim() || String(i + 1),
        title:
          I18n.t("输入参数") +
          fnToolPortKindLabel(
            typeof fnToolPortKind === "function" ? fnToolPortKind(node, "in", i) : "text",
          ),
        zh: true,
      };
    }
    switch (node.kind) {
      /* 表单输入（端口口径 = app.js 的 inputCount）：固定 1 颗输入端子 = 「引用」。
         连进来的上游内容被复制一份进本表单，随后那条线自动断开（一次性 @引用）。 */
      case "input_form":
        return {
          badge: I18n.t("引用"),
          title: I18n.t(
            "（连入即复制一份进本表单并断开连线：上游后续变化不再影响本表单；上游此刻还没有值的话，线留在端子上，等它有值了自动复制）",
          ),
          zh: true,
        };
      case "gate":
        /* 闸门 / 互斥的每一颗端子都是控制端子（inPortKindOf → control）：
           调用方按端子号判定后会传 ctrlIsPort，这里只是抽不到 kind 时的兜底 */
        return { badge: I18n.t("输入") + (i + 1), title: I18n.t("（需全部到达）"), zh: true };
      case "mutex":
        return { badge: I18n.t("输入") + (i + 1), title: I18n.t("（互斥）"), zh: true };
      case "proc_tts": {
        const sc = typeof ttsPortSchemaOf === "function" ? ttsPortSchemaOf(node) : null;
        const p = sc && sc.inputs ? sc.inputs[i] : null;
        return {
          badge: p ? I18n.t(p.name) : I18n.t("输入") + (i + 1),
          title: p && p.title ? I18n.t(p.title) : "",
          zh: true,
        };
      }
      case "suno_gen":
        return {
          badge:
            [I18n.t("歌词"), I18n.t("风格"), I18n.t("排除风格"), I18n.t("曲名"), I18n.t("控制")][i] ||
            I18n.t("输入") + (i + 1),
          title:
            i === 0
              ? I18n.t("（歌词 / 编曲结构 · 连线后节点内变灰只读）")
              : i === 1
                ? I18n.t("（Styles 风格描述 · 连线后节点内变灰只读）")
                : i === 2
                  ? I18n.t("（Exclude Styles 排除风格 · 连线后节点内变灰只读）")
                  : i === 3
                    ? I18n.t("（曲名 Title · 连线后节点内变灰只读）")
                    : I18n.t("（触发生成）"),
          zh: true,
        };
      case "yue_gen":
        return {
          badge:
            i === 0
              ? I18n.t("风格")
              : i === 1
                ? I18n.t("歌词")
                : i === 2
                  ? I18n.t("ABC")
                  : I18n.t("控制"),
          title: i === 2 ? I18n.t("（ABC 乐谱文本或 .mid 文件，直连自动转 ABC）") : "",
          zh: true,
        };
      case "music_studio_gen":
        return {
          badge: i === 0 ? I18n.t("风格") : i === 1 ? I18n.t("歌词") : i === 2 ? I18n.t("源音频") : i === 3 ? I18n.t("ABC") : I18n.t("控制"),
          title: i === 3 ? I18n.t("（ABC 乐谱文本或 .mid 文件，直连自动转 ABC）") : "",
          zh: true,
        };
      case "audio_stem_sep":
      case "audio_restore":
      case "audio_to_midi":
        return { badge: i === 0 ? I18n.t("音频 / 视频") : I18n.t("控制"), title: "", zh: true };
      case "moss_music":
        /* 固定 3 颗：0=音频/视频路径 · 1=自由提问 · 2=控制输入 */
        return {
          badge:
            i === 0 ? I18n.t("音频 / 视频") : i === 1 ? I18n.t("自由提问") : I18n.t("控制"),
          title:
            i === 0
              ? I18n.t("（接音频或视频输入节点的输出）")
              : i === 1
                ? I18n.t("（留空则用节点里选的任务预设）")
                : I18n.t("（触发分析）"),
          zh: true,
        };
      case "flux3klein_gen":
      case "qwenimage_gen":
      case "krea2_gen":
      case "mossimage_gen":
        if (
          typeof isCustomComfyNode === "function" &&
          isCustomComfyNode(node) &&
          typeof comfyCustomInputMeta === "function"
        ) {
          const cm = comfyCustomInputMeta(node, i);
          return {
            badge: cm ? (cm.kind === "control" ? I18n.t("控制") : I18n.t(cm.label || "输入" + i)) : I18n.t("输入") + (i + 1),
            title: cm && cm.multiWire ? I18n.t("（多图列表 · 可接多条图像线）") : "",
            zh: true,
          };
        }
        /* 固定 3 颗：0=提示词 · 1=参考图（可多接）· 2=控制输入 */
        return {
          badge:
            i === 0 ? I18n.t("提示词") : i === 1 ? I18n.t("参考图") : I18n.t("控制"),
          title:
            i === 0
              ? ""
              : i === 1
                ? I18n.t(
                    node.kind === "krea2_gen"
                      ? "（Style Reference · 可接 1~3 张参考图）"
                      : node.kind === "mossimage_gen"
                        ? "（指令编辑参考 · 可接 1~3 张参考图）"
                        : "（可接多张图像 · 最多 10 张）",
                  )
                : I18n.t("（触发生成）"),
          zh: true,
        };
      case "image_upscale":
        return {
          badge: i === 0 ? I18n.t("源图") : I18n.t("控制"),
          title: i === 0 ? I18n.t("（输入单图 · 支持 PNG / JPG / WebP）") : I18n.t("（触发超分）"),
          zh: true,
        };
      /* 0 被检内容 · 1 质检要求（文字口径 + 参考样例，可多接）· 2 控制输入 */
      case "qa_text":
      case "qa_image":
      case "qa_video":
      case "qa_audio":
      case "qa_file":
        return {
          badge:
            i === 0
              ? I18n.t("被检内容")
              : i === 1
                ? I18n.t("质检要求")
                : I18n.t("控制"),
          title:
            i === 0
              ? I18n.t("（要检查的产物）")
              : i === 1
                ? I18n.t("（验收口径：文字要求 / 脚本；也可接参考样例图 / 样片 / 基准文件，可多接）")
                : I18n.t("（触发质检）"),
          zh: true,
        };
      /* Breeze 语音（bug 修复：它从前不在任何徽标白名单里，5 入 2 出全都没有标签）——
         端口口径 = app.js 的 IN_PORT_DATA_KINDS.breeze_gen / inPortIsControl：
         0 待合成文本 · 1 参考音频 · 2 参考文稿 · 3 指令 · 4 控制 */
      case "breeze_gen":
        return {
          badge:
            i === 0
              ? I18n.t("文本")
              : i === 1
                ? I18n.t("参考音频")
                : i === 2
                  ? I18n.t("参考文稿")
                  : i === 3
                    ? I18n.t("指令")
                    : I18n.t("控制"),
          title: "",
          zh: true,
        };
      /* SoulX-FlashHead Lite（端口口径 = app.js 的 IN_PORT_DATA_KINDS.soulxflashhead_gen）：
         0 人物图 · 1 语音 · 2 控制输入 */
      case "soulxflashhead_gen":
        return {
          badge: i === 0 ? I18n.t("人物图") : i === 1 ? I18n.t("语音") : I18n.t("控制"),
          title: "",
          zh: true,
        };
      /* InfiniteTalk 数字人（端口口径 = app.js 的 IN_PORT_DATA_KINDS.infinitetalk_gen）：
         0 人物图 · 1 语音 · 2 源视频 · 3 提示词 · 4 控制输入 */
      case "infinitetalk_gen":
        if (
          typeof isCustomComfyNode === "function" &&
          isCustomComfyNode(node) &&
          typeof comfyCustomInputMeta === "function"
        ) {
          const cm = comfyCustomInputMeta(node, i);
          return {
            badge: cm ? (cm.kind === "control" ? I18n.t("控制") : I18n.t(cm.label || "输入" + i)) : I18n.t("输入") + (i + 1),
            title: cm && cm.multiWire ? I18n.t("（多图列表 · 可接多条图像线）") : "",
            zh: true,
          };
        }
        return {
          badge:
            i === 0
              ? I18n.t("人物图")
              : i === 1
                ? I18n.t("语音")
                : i === 2
                  ? I18n.t("源视频")
                  : i === 3
                    ? I18n.t("提示词")
                    : I18n.t("控制"),
          title: "",
          zh: true,
        };
      case "video_gen": {
        if (i === videoGenControlPort(node))
          return { badge: I18n.t("控制"), title: "", zh: true };
        const meta =
          typeof videoGenPortMeta === "function" ? videoGenPortMeta(node, i) : null;
        if (!meta) return { badge: I18n.t("输入") + (i + 1), title: "", zh: true };
        if (typeof isCustomVideoGen === "function" && isCustomVideoGen(node)) {
          const full = String((meta.param && meta.param.label) || meta.label || "");
          if (meta.kind === "text") {
            return { badge: meta.label || I18n.t("提示词"), title: full, zh: true };
          }
          return { badge: meta.label || full, title: full, zh: true };
        }
        if (meta.kind === "text") return { badge: I18n.t("提示词"), title: "", zh: true };
        if (meta.kind === "image")
          return {
            badge:
              meta.key === "first"
                ? I18n.t("首帧")
                : meta.key === "last"
                  ? I18n.t("末帧")
                  : I18n.t("参考图") + meta.label,
            title: meta.label,
            zh: true,
          };
        if (meta.kind === "video")
          return {
            badge:
              meta.key === "chain" ? I18n.t("上一段") : I18n.t("参考视频") + meta.label,
            title: meta.label,
            zh: true,
          };
        return { badge: I18n.t("参考音频") + meta.label, title: meta.label, zh: true };
      }
      case "proc_video":
        if (node.videoMediaMode === "first_last") {
          return {
            badge:
              i === 0
                ? I18n.t("提示词")
                : i === 1
                  ? I18n.t("首帧")
                  : i === 2
                    ? I18n.t("尾帧")
                    : I18n.t("控制"),
            title:
              i === 0
                ? I18n.t("（可选 · 文本提示词）")
                : i === 1
                  ? I18n.t("（首帧图像 · 仅接受单张图像）")
                  : i === 2
                    ? I18n.t("（尾帧图像 · 仅接受单张图像）")
                    : I18n.t("（触发生成）"),
            zh: true,
          };
        }
        return { badge: fb, title: "", zh: true };
      case "remotion": {
        /* 固化后端子按契约来：第 i 颗 = 契约第 i 项的 label（缺 label 用 key），
           末位那颗是控制端子；没固化时沿用「输入 N」（无差别端子）。
           数组端子徽标加「[]」提示可多接。 */
        const contract = typeof remotionContractOf === "function" ? remotionContractOf(node) : [];
        if (contract.length) {
          if (i >= contract.length) return { badge: I18n.t("控制"), title: "", zh: true };
          const c = contract[i] || {};
          const label = String(c.label || c.key || "").trim();
          return {
            badge: (label || fb) + (c.list ? " []" : ""),
            title: String(c.key || "") + (c.required ? I18n.t("（必填）") : ""),
            zh: true,
          };
        }
        /* 无差别端子：不再有「描述」口，也不预设角色名 —— 统一「输入 N」，
           控制线口由上面的 ctrlPort 判成「控制」（按连线反推，不看端口号）。 */
        return { badge: fb, title: "", zh: true };
      }
      case "net_send":
        return { badge: i === 0 ? I18n.t("信息") : I18n.t("控制"), title: "", zh: true };
      /* MT 音频频谱分析（端口口径 = app.js 的 IN_PORT_DATA_KINDS.audio_spectrum）：
         唯一一颗输入端子 = 音频（音频或视频，视频只取音轨） */
      case "audio_spectrum":
        return {
          badge: I18n.t("音频"),
          title: I18n.t("（音频或视频，视频只取音轨）"),
          zh: true,
        };
      default:
        break;
    }
    /* 视频超分 / 补帧：0=控制 · 1=源视频 · 2+=可选素材 */
    if (typeof isVideoPostKind === "function" && isVideoPostKind(node))
      return {
        badge:
          i === 0
            ? I18n.t("控制")
            : i === 1
              ? I18n.t("源视频")
              : I18n.t("素材") + " " + (i - 1),
        title: "",
        zh: true,
      };
    /* 音频 / 视频输入：那唯一一颗入端子是**摆设**（内容取自节点自己选的文件，接上游无效）——
       它没有专属名字，走下面的「输入N」兜底；有名字的是**输出侧**那两颗（见下）。 */
    return { badge: fb, title: "", zh: true };
  }

  /* ── 输出侧 ── */
  if (asset) {
    const items = typeof assetItems === "function" ? assetItems(node) : [];
    const it = items[i] || {};
    const t = String(it.title || "").trim() || I18n.t("内容 ") + (i + 1);
    return {
      badge: t,
      title: I18n.t("输出内容「") + t + I18n.t("」· 与同名输入端子一一对应"),
      zh: true,
    };
  }
  if (fnTool) {
    const nOut =
      typeof fnToolParamList === "function" ? fnToolParamList(node, "out").length : 0;
    if (i >= nOut) return { badge: I18n.t("控制"), title: "", zh: true };
    const pl = fnToolParamList(node, "out");
    const p = pl[i] || {};
    return {
      badge: String(p.name || "").trim() || String(i + 1),
      title:
        I18n.t("输出参数") +
        fnToolPortKindLabel(
          typeof fnToolPortKind === "function" ? fnToolPortKind(node, "out", i) : "text",
        ),
      zh: true,
    };
  }
  if (typeof isSaveNode === "function" && isSaveNode(node))
    return { badge: I18n.t("保存结果"), title: "", zh: true };
  /* 工具 / 函数节点的末位控制出（参数即端子：先于下面那批「控制类节点」判据） */
  if (fnTool && ctrlOut) return { badge: I18n.t("控制"), title: "", zh: true };
  /* 先给**有专属语义**的输出端子（是 / 否 · 成功 / 失败 · 序列N · 分发N …）——
     它们都属于「控制类节点」，若先按 ctrlOut 一律写「控制」就把这些名字吃掉了。 */
  switch (node.kind) {
    case "judge":
      return { badge: i === 0 ? I18n.t("是") : I18n.t("否"), title: "", zh: true };
    case "sequencer":
      return { badge: I18n.t("序列") + (i + 1), title: "", zh: true };
    case "splitter":
      return { badge: I18n.t("分发") + (i + 1), title: "", zh: true };
    case "net_recv":
      return { badge: i === 0 ? I18n.t("信息") : I18n.t("控制"), title: "", zh: true };
    case "music_studio_gen":
      return { badge: i === 0 ? I18n.t("音频") : I18n.t("控制"), title: "", zh: true };
    case "audio_stem_sep": {
      const names = ["人声", "伴奏", "鼓", "贝斯", "吉他", "钢琴", "其他", "控制"];
      return { badge: I18n.t(names[i] || "控制"), title: "", zh: true };
    }
    case "audio_restore":
      return { badge: i === 0 ? I18n.t("修复音频") : I18n.t("控制"), title: "", zh: true };
    case "audio_to_midi":
      return { badge: i === 0 ? I18n.t("MIDI") : i === 1 ? I18n.t("摘要") : I18n.t("控制"), title: "", zh: true };
    case "moss_music":
      /* 0=结果文本 · 1=JSON 文本 · 2=md 产物路径 · 末位=控制出（处理完毕激活下游） */
      return {
        badge:
          i === 0
            ? I18n.t("结果文本")
            : i === 1
              ? I18n.t("JSON")
              : i === 2
                ? I18n.t("产物路径")
                : I18n.t("控制"),
        title: "",
        zh: true,
      };
    case "flux3klein_gen":
    case "qwenimage_gen":
    case "krea2_gen":
    case "mossimage_gen":
      if (
        typeof isCustomComfyNode === "function" &&
        isCustomComfyNode(node) &&
        typeof comfyCustomOutputMeta === "function"
      ) {
        const cm = comfyCustomOutputMeta(node, i);
        return {
          badge: cm ? (cm.kind === "control" ? I18n.t("控制") : String(cm.label || I18n.t("输出"))) : I18n.t("输出"),
          title: "",
          zh: true,
        };
      }
      return { badge: i === 0 ? I18n.t("图像") : I18n.t("控制"), title: "", zh: true };
    case "image_upscale":
      return { badge: i === 0 ? I18n.t("图像") : I18n.t("控制"), title: "", zh: true };
    /* 质检节点：0=报告 JSON · 1=控制·通过 · 2=控制·未过（判定口已撤掉：与两条控制出重复） */
    case "qa_text":
    case "qa_image":
    case "qa_video":
    case "qa_audio":
    case "qa_file":
      return {
        badge:
          i === 0
            ? I18n.t("报告")
            : i === 1
              ? I18n.t("通过")
              : I18n.t("未过"),
        title: "",
        zh: true,
      };
    case "proc_tts": {
      const sc = typeof ttsPortSchemaOf === "function" ? ttsPortSchemaOf(node) : null;
      const p = sc && sc.outputs ? sc.outputs[i] : null;
      return {
        badge: p ? I18n.t(p.name) : I18n.t("输出") + (i + 1),
        title: p && p.title ? I18n.t(p.title) : "",
        zh: true,
      };
    }
    case "suno_gen":
      /* 0 号出的是采纳后的音频 · 1 号是控制出 */
      return { badge: i === 0 ? I18n.t("音频") : I18n.t("控制"), title: "", zh: true };
    case "breeze_gen":
      /* 0 号出的是合成好的语音（与 save / 下游媒体端子同族）· 1 号是控制出 */
      return { badge: i === 0 ? I18n.t("音频") : I18n.t("控制"), title: "", zh: true };
    case "soulxflashhead_gen":
      /* 0 号出的是生成的数字人视频 mp4（含原音轨）· 1 号是控制出 */
      return { badge: i === 0 ? I18n.t("视频") : I18n.t("控制"), title: "", zh: true };
    case "infinitetalk_gen":
      if (
        typeof isCustomComfyNode === "function" &&
        isCustomComfyNode(node) &&
        typeof comfyCustomOutputMeta === "function"
      ) {
        const cm = comfyCustomOutputMeta(node, i);
        return {
          badge: cm ? (cm.kind === "control" ? I18n.t("控制") : String(cm.label || I18n.t("输出"))) : I18n.t("输出"),
          title: "",
          zh: true,
        };
      }
      /* 0 号出的是生成的数字人视频 mp4 · 1 号是控制出 */
      return { badge: i === 0 ? I18n.t("视频") : I18n.t("控制"), title: "", zh: true };
    case "video_gen":
      if (
        typeof isCustomComfyNode === "function" &&
        isCustomComfyNode(node) &&
        typeof comfyCustomOutputMeta === "function" &&
        comfyCustomOutputSpecs(node).length > 1
      ) {
        const cm = comfyCustomOutputMeta(node, i);
        return {
          badge: cm ? (cm.kind === "control" ? I18n.t("控制") : String(cm.label || I18n.t("输出"))) : I18n.t("输出"),
          title: "",
          zh: true,
        };
      }
      return { badge: i === 0 ? I18n.t("内容") : I18n.t("控制"), title: "", zh: true };
    /* MT 音频频谱分析：0=分析结果（JSON）· 1=频谱图（PNG 图像值）· 2=控制输出 */
    case "audio_spectrum":
      return {
        badge:
          i === 0 ? I18n.t("分析结果") : i === 1 ? I18n.t("频谱图") : I18n.t("控制输出"),
        title: "",
        zh: true,
      };
    default:
      break;
  }
  /* 其余控制类节点（控制 / 起点终点 / 闸门 / 互斥 / 计数 / 延时 …）与壳层外侧控制端子 */
  if (ctrlOut) return { badge: I18n.t("控制"), title: "", zh: true };
  if (node.kind === "proc_video")
    return {
      badge:
        i === 0
          ? I18n.t("视频")
          : i === 1
            ? I18n.t("尾帧图")
            : I18n.t("控制"),
      title: "",
      zh: true,
    };
  if (
    node.kind === "yue_gen" ||
    node.kind === "video_gen" ||
    node.kind === "infinitetalk_gen" ||
    node.kind === "soulxflashhead_gen" ||
    node.kind === "remotion" ||
    /* 处理类节点（proc_text / proc_image / agent_task）：0=内容 · 末位=控制出 */
    node.kind === "proc_text" ||
    node.kind === "proc_image" ||
    node.kind === "agent_task" ||
    (typeof isVideoPostKind === "function" && isVideoPostKind(node))
  )
    return { badge: i === 0 ? I18n.t("内容") : I18n.t("控制"), title: "", zh: true };
  /* 音频 / 视频输入：输出端子**固定两个**，徽标就写清是哪两个 —— */
  if (node.kind === "input_audio" || node.kind === "input_video")
    return {
      badge: I18n.t(
        i === 0 ? (node.kind === "input_audio" ? "音频输出" : "视频输出") : "转写输出",
      ),
      title: "",
      zh: true,
    };
  return { badge: fb, title: "", zh: true };
}

/* 输出端子是不是「控制端子」：控制类节点、工具 / 函数节点的末位控制出、壳层外侧控制端子。
   判不出来一律当数据端子（与从前「不列白名单就不给徽标」的保守口径同向）。 */
function portBadgeIsControlOut(node, idx) {
  const i = Math.max(0, Number(idx) || 0);
  if (!node) return false;
  if (typeof isControlKind === "function" && isControlKind(node)) return true;
  if (typeof isFnToolNode === "function" && isFnToolNode(node))
    return (
      i >=
      (typeof fnToolParamList === "function" ? fnToolParamList(node, "out").length : 0)
    );
  if (node.kind === "super" && typeof superOutPortIsControl === "function")
    return !!superOutPortIsControl(node, i);
  /* 质检节点：输出 1 / 2 是控制出（通过 / 未过），与 app.js 的 nodeEmitsControlOnPort 同口径 */
  if (typeof isQaKindNode === "function" && isQaKindNode(node)) return i >= 1;
  /* 处理类节点（proc_text / proc_image / agent_task / moss_music）：末位那颗是控制出，
     数据口 0..N-1 仍是内容（与 yue_gen 端口 1 同一语义，真源 = app.js 的
     procNodeControlOutPort）。配色走 nodeEmitsControlOnPort，这里只喂「控制」标签。 */
  if (typeof procNodeControlOutPort === "function")
    return i === procNodeControlOutPort(node);
  return false;
}

/* 输出端子的**标签**是不是就该写「控制」：只有「端子本体就是控制口」（工具 / 函数节点的 */
function portBadgeOutIsCtrlPort(node, idx) {
  const i = Math.max(0, Number(idx) || 0);
  if (!node) return false;
  if (typeof isFnToolNode === "function" && isFnToolNode(node))
    return (
      i >=
      (typeof fnToolParamList === "function" ? fnToolParamList(node, "out").length : 0)
    );
  if (node.kind === "super")
    return typeof superOutPortIsControl === "function"
      ? !!superOutPortIsControl(node, i)
      : false;
  if (node.kind === "proc_tts" && typeof ttsPortSchemaOf === "function") {
    const p = ttsPortSchemaOf(node).outputs[i];
    return !!(p && p.kind === "control");
  }
  return false;
}

/* 输入端子的**标签**是不是就该写「控制」：固定声明的控制输入口（音乐 / 语音 / 视频 /
   Breeze 的控制口）与纯控制流节点的入线口。与 inPortIsControl 的区别同上一节：
   后者是节点级（给 .ctrl 配色用），这里只在「这颗端子本身没有别的语义」时才写「控制」。 */
function portBadgeInIsCtrlPort(node, idx) {
  const i = Math.max(0, Number(idx) || 0);
  if (!node) return false;
  if (typeof isFnToolNode === "function" && isFnToolNode(node)) return i === 0;
  switch (node.kind) {
    case "input_any":
    case "wait_file":
    case "timer":
    case "delayer":
    case "popup":
    case "counter":
    case "gate":
    case "mutex":
    case "judge":
      return true; /* 这些节点的入线口本身就是控制流（与 inPortKindOf → control 一致） */
    /* 质检节点：控制输入在端口 2（0 被检内容 · 1 质检要求 · 2 控制） */
    case "qa_text":
    case "qa_image":
    case "qa_video":
    case "qa_audio":
    case "qa_file":
      return i === 2;
    case "proc_tts": {
      if (typeof ttsPortSchemaOf !== "function") return i === 1;
      const p = ttsPortSchemaOf(node).inputs[i];
      return !!(p && p.kind === "control");
    }
    case "suno_gen":
      return i === 4;
    case "yue_gen":
      return i === 3;
    case "breeze_gen":
      return i === 4;
    case "video_gen":
      return (
        typeof videoGenControlPort === "function" && i === videoGenControlPort(node)
      );
    case "video_upscale":
    case "video_interp":
      return i === 0;
    case "proc_video":
      if (node.videoMediaMode === "first_last") return i === 3;
      return typeof isDynCtrlNode === "function" &&
        isDynCtrlNode(node) &&
        typeof dynCtrlInPortIndex === "function"
        ? i === dynCtrlInPortIndex(node)
        : false;
    case "remotion": {
      /* 固化后：末位契约项之后那颗才是控制端子（真源 app.js remotionPortIsControl）；
         未固化仍按「这颗口上挂的是什么线」反推。 */
      const contract = typeof remotionContractOf === "function" ? remotionContractOf(node) : [];
      if (contract.length) return i === contract.length;
      return typeof remotionPortIsControl === "function"
        ? remotionPortIsControl(node, i)
        : false;
    }
    default:
      /* 动态端子节点（proc_text / proc_image / agent_task / input_*）：
         末位那颗是专用控制端子（真源 app.js isDynCtrlNode + dynCtrlInPortIndex），
         徽标写「控制」、上色走 inPortIsControl。 */
      return typeof isDynCtrlNode === "function" &&
        isDynCtrlNode(node) &&
        typeof dynCtrlInPortIndex === "function"
        ? i === dynCtrlInPortIndex(node)
        : false;
  }
}

/* 展开的节点层里「指针实际压在哪个子节点上」：按矩形判，不依赖 DOM 命中 —— */
function superChildAtPoint(host, stage, x, y) {
  if (!host || !stage || typeof superChildrenOf !== "function") return null;
  let hit = null;
  for (const c of superChildrenOf(host.id)) {
    if (!c || (typeof isSuperIoNode === "function" && isSuperIoNode(c))) continue;
    const el = stage.querySelector('.wf-node[data-nid="' + c.id + '"]');
    if (!el) continue;
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) continue;
    /* 重叠时取数组里靠后的那颗：壳内子节点同 z-index，DOM 顺序靠后 = 盖在上面 */
    if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) hit = c;
  }
  return hit;
}

function makeVideoPromptEditorBtn(node) {
  const vpeRun =
    typeof window !== "undefined" &&
    window.MTNodeVpeRuns &&
    window.MTNodeVpeRuns.rows &&
    window.MTNodeVpeRuns.rows.get(node.id);
  const pendingCount =
    node &&
    node.promptReview &&
    node.promptReview.pendingStage1 &&
    Array.isArray(node.promptReview.pendingStage1.items)
      ? node.promptReview.pendingStage1.items.length
      : 0;
  const vpeBtn = document.createElement("button");
  vpeBtn.className =
    "n-play n-vpe-btn" +
    (pendingCount ? " has-pending" : "") +
    (vpeRun ? " is-running" : "");
  vpeBtn.textContent = "✎";
  vpeBtn.title = vpeRun
    ? I18n.t("视频提示词 Agent 正在后台分析/修订（点击打开编辑器查看）")
    : pendingCount
      ? I18n.t("有待检阅的提示词修订建议（共 {n} 项 · 点击打开编辑器「开始修订」）", {
          n: pendingCount,
        })
      : I18n.t("打开视频提示词编辑器：支持原文保留、批注修订、两段式 AI 增强与 Skill 库管理");
  vpeBtn.setAttribute("aria-label", I18n.t("编辑视频提示词"));
  vpeBtn.onclick = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (typeof openVideoPromptEditor !== "function") {
      toast(I18n.t("视频提示词编辑器未就绪（app-video-prompt.js）"), "warn");
      return;
    }
    openVideoPromptEditor(node);
  };
  return vpeBtn;
}

function nodeElement(node) {
  clampNodeToMinSize(node);
  /* 函数 / 工具节点：结构归一（幂等）——toolConfig / inputs / outputs 缺省即补 */
  if (typeof ensureFnToolNodeState === "function") ensureFnToolNodeState(node);
  const el = document.createElement("div");
  /* 智能任务 / 文本智能模式：蓝色外观，与橙色文本处理区分 */
  const kindCls =
    node.kind === "proc_text" && node.agent
      ? "agent"
      : nodeKindIconCls(node) === "ctrl-ok" ||
          nodeKindIconCls(node) === "ctrl-fail" ||
          nodeKindIconCls(node) === "ctrl-start"
        ? "ctrl " + nodeKindIconCls(node)
        : KIND_CLS[node.kind] || "proc";
  el.className = "wf-node " + kindCls + (isSel(node.id) ? " sel" : "");
  /* 工具节点（super + tool:true 变体）：外壳样式类保留（拖放高亮 / 展开壳 / 选中环
     都挂在 .super 上），另打 .tool-node 标记 —— 收起态用叶子卡片外观（见 canvas.css）。 */
  if (isToolNode(node)) el.classList.add("tool-node");
  if (typeof isBatchContainerNode === "function" && isBatchContainerNode(node))
    el.classList.add("batch-loop-node");
  if (node.kind === "input_batch") el.classList.add("input-batch-node");
  /* 音频 / 视频输入节点：在输入族（.in）之外追加 .in-media，
     供「预览框 / 文件名 / 说明」三行排版与「输出 URL」徽标配色取用 */
  if (node.kind === "input_audio" || node.kind === "input_video")
    el.classList.add("in-media");
  /* 素材节点：输入族（.in）底色之外再打 .asset-node，
     供「条目标题行 / 内容视图 / 同步按钮」这套排版取用（见 canvas.css） */
  if (node.kind === "asset") el.classList.add("asset-node");
  /* 浏览态标记（未选中的文本 / 图像类节点）：形态同时记在 dataset 上，
     供 applyNodeForm 判断「选中 → 编辑态」时就地重建 body（见 buildBody 入口分流） */
  const _browse = nodeBrowseMode(node);
  if (_browse) el.classList.add("browse");
  el.dataset.nodeForm = _browse ? "browse" : "edit";
  /* 开发节点：元素类型外框配色 + 关系线起点高亮 + 运行中呼吸灯/徽标 */
  let devRun = null;
  if (node.kind === "super" && node.dev && !node.db) {
    el.classList.add("dev-el", "dev-el-" + (devKindOf(node) || "module"));
    /* 用户自定义颜色（devColor）：覆盖元素类型默认外框色；--dev-color 外框 / --dev-glow 呼吸灯 */
    const dc = typeof devColorOf === "function" ? devColorOf(node) : "";
    if (dc) {
      el.classList.add("dev-custom-color");
      el.style.setProperty("--dev-color", dc);
      const rgb =
        typeof hexToRgbTriplet === "function" ? hexToRgbTriplet(dc) : null;
      if (rgb) el.style.setProperty("--dev-glow", rgb);
      else el.style.removeProperty("--dev-glow");
    }
    if (S.pendingRel === node.id) el.classList.add("rel-src");
    devRun =
      typeof devNodeRunningState === "function"
        ? devNodeRunningState(node)
        : null;
    if (devRun) el.classList.add("dev-running", "dev-running-" + devRun);
  }
  /* 按钮型节点（应用节点 appnode + 执行节点 execute）：整节点即大号可点击实体按钮 */
  if (node.kind === "execute") {
    el.classList.add("exec-node", "is-btn-node");
    const ec = execColorOf(node);
    if (ec) {
      el.classList.add("exec-custom-color");
      el.style.setProperty("--exec-color", ec);
      const rgb = typeof hexToRgbTriplet === "function" ? hexToRgbTriplet(ec) : null;
      if (rgb) el.style.setProperty("--exec-rgb", rgb);
      else el.style.removeProperty("--exec-rgb");
    } else {
      el.style.removeProperty("--exec-color");
      el.style.removeProperty("--exec-rgb");
    }
    if (!String(node.execPath || "").trim()) el.classList.add("is-btn-unbound");
    if (node.running) el.classList.add("is-btn-running");
    if (node.error) el.classList.add("is-btn-error");
  }
  if (node.kind === "appnode") {
    el.classList.add("is-btn-node");
    if (!String(node.appId || "").trim()) el.classList.add("is-btn-unbound");
    if (node.appMissing) el.classList.add("is-btn-error");
    if (typeof APPNODE !== "undefined" && APPNODE && APPNODE.nodeId === node.id) {
      el.classList.add("is-btn-running");
    }
  }
  if (isControlKind(node)) el.classList.add("is-ctrl");
  /* 「运行本层」正在跑的那一颗：绿色描边（renderer/app-super-run.js 现场加减这个类；
     整图重画时按同一份集合补回来） */
  if (
    typeof superRunIsFocusNode === "function" &&
    superRunIsFocusNode(node.id)
  )
    el.classList.add("super-run-focus");
  /* 「运行本层」正在跑的那一层：壳上呼吸灯（app-super-run.js 现场加减，
     整图重画时按同一份运行态补回来） */
  if (
    typeof superRunIsRunningShell === "function" &&
    superRunIsRunningShell(node.id)
  )
    el.classList.add("super-run-live");
  if (isAgentSuperPerm(node)) el.classList.add("agent-super");
  el.dataset.nid = node.id;
  const _nsz =
    node.kind === "super" ? superDisplaySize(node) : { w: node.w, h: node.h };
  _applyNodeBox(el, node.x, node.y, _nsz.w, _nsz.h);
  /* 端子排不再有「输入 / 输出」这一对板外文字（需求：删掉）：
     左右哪一侧是进、哪一侧是出，看端子上的参数名徽标本身就够清楚了，
     那两行字只会占掉板外侧最值钱的空间，还会与最上面一行的端子徽标打架。 */
  if (superIsOpenShell(node))
    el.classList.add("super-open");

  const head = document.createElement("div");
  head.className = "n-head";
  const handle = document.createElement("button");
  handle.type = "button";
  handle.className =
    "n-drag-handle" + (usesGlobalRefs(node) ? " global-on" : "");
  fillNodeKindIcon(handle, node);
  handle.removeAttribute("title");
  bindNodeTitleTooltip(handle, () => {
    const purpose = nodeKindPurpose(node);
    if (canUseGlobalRefs(node)) {
      const g = usesGlobalRefs(node)
        ? I18n.t("已引用全局节点（彩虹）· 提示词需 @ 标题才注入 · 点击关闭 · 拖动移动")
        : I18n.t("点击开启全局引用（提示词需 @ 标题才注入）· 拖动移动");
      return purpose ? g + "\n" + purpose : g;
    }
    return purpose || I18n.t("拖拽移动节点（按住手柄拖动）");
  });
  handle.addEventListener("mousedown", (ev) => {
    ev.stopPropagation();
    ev.preventDefault();
    startNodeDrag(ev, node, { fromHandle: true });
  });
  head.appendChild(handle);
  const title = document.createElement("div");
  title.className = "n-title";
  const fullTitle = node.title || I18n.t("（未命名）");
  title.textContent = fullTitle;
  title.removeAttribute("title");
  bindNodeTitleTooltip(title, () => {
    const purpose = nodeKindPurpose(node);
    const truncated = title.scrollWidth > title.clientWidth + 1;
    if (purpose) return truncated ? fullTitle + "\n" + purpose : purpose;
    return truncated ? fullTitle : "";
  });
  /* 标题：点一下（原地松开）才进编辑，按住拖动则整颗节点跟着走位移。 */
  title.addEventListener("mousedown", (ev) => {
    if (ev.button !== 0) return;
    if (ev.ctrlKey || ev.metaKey || ev.shiftKey) {
      /* 多选手势照旧：按下即交给节点本体（切换该节点的多选状态） */
      ev.stopPropagation();
      startNodeDrag(ev, node);
      return;
    }
    const sx = ev.clientX,
      sy = ev.clientY;
    let live = true;
    const cleanup = () => {
      live = false;
      window.removeEventListener("mousemove", onMove, true);
      window.removeEventListener("mouseup", onUp, true);
    };
    const onMove = (e) => {
      if (!live) return;
      /* 左键已经不在按下（松手发生在窗口外，mouseup 丢了）：直接收摊，别留悬空监听 */
      if (e.buttons !== undefined && (e.buttons & 1) === 0) {
        cleanup();
        return;
      }
      if (Math.abs(e.clientX - sx) + Math.abs(e.clientY - sy) <= 3) return;
      cleanup();
      hideNodeTitleTip();
      startNodeDrag(e, node);
    };
    const onUp = (e) => {
      if (!live) return;
      cleanup();
      if (e.button !== 0 || node.ro) return;
      hideNodeTitleTip();
      startTitleEdit(node, title);
    };
    window.addEventListener("mousemove", onMove, true);
    window.addEventListener("mouseup", onUp, true);
  });
  head.appendChild(title);
  if (node.kind === "appnode" || node.kind === "execute") {
    const cornerTag = document.createElement("span");
    cornerTag.className = "btn-node-corner-tag";
    if (node.kind === "appnode") {
      const appRunning =
        typeof APPNODE !== "undefined" && APPNODE && APPNODE.nodeId === node.id;
      cornerTag.textContent = appRunning ? I18n.t("运行中") : I18n.t("应用");
    } else {
      cornerTag.textContent = node.running ? I18n.t("启动中…") : I18n.t("执行");
    }
    head.appendChild(cornerTag);
  }
  if (node.ro) {
    const chip = document.createElement("span");
    chip.className = "n-chip on";
    chip.textContent = I18n.t("只读 · 拆分");
    chip.title = I18n.t("由拆分节点生成的只读节点：标题为原批次项名，内容为该项内容");
    head.appendChild(chip);
  }
  if (node.kind === "merge" && isBatch(node)) {
    const chip = document.createElement("span");
    chip.className = "n-chip on";
    chip.textContent = "BATCH";
    chip.title = I18n.t("合并节点：每个输入 = 批次中的一项，输出为批次");
    head.appendChild(chip);
  }
  if (node.kind === "input_audio" || node.kind === "input_video") {
    /* 音视频输入：选一个本机文件，输出端子给出该文件的 file:/// URL（可连进媒体参考端子） */
    const chip = document.createElement("span");
    chip.className = "n-chip av-chip";
    chip.textContent = I18n.t("输出 URL");
    chip.title = I18n.t(
      "选择并预览本机音视频文件：输出端子给出该文件的 file:/// URL，可连进媒体生成节点的参考端子",
    );
    head.appendChild(chip);
  }
  /* 泛用文件节点：菜单栏（上方那排小按钮）直接给出四种目标输入节点 —— 与 body 的 */
  if (node.kind === "input_any") {
    /* 留着一份 PDF 时不再露「手动更改类型」四连按钮：PDF 就是它的文件类型，不让切成
       文本 / 图像 / 音频 / 视频（右键「转换为输入节点」同口径，见节点菜单）。 */
    if (!inputAnyHoldsPdf(node)) head.appendChild(inputAnyConvertBar(node));
    /* 本节点保留下来的是一份 PDF：与 PDF 生成节点同一枚图标，直接开应用内预览 */
    const anyPdfBtn = inputAnyPdfButtonEl(node);
    if (anyPdfBtn) head.appendChild(anyPdfBtn);
  }
  if (node.kind === "input_text" || node.kind === "input_image") {
    if (node.ro) {
      /* 拆分出的只读节点：头部已显示只读徽标，无批量开关 */
    } else if (inputInherited(node)) {
      const chip = document.createElement("span");
      chip.className = "n-chip on";
      chip.textContent = I18n.t("只读");
      chip.title =
        I18n.t("该节点已连接输入：内容只读，自动继承输入内容") +
        I18n.t("；本节点自己写的正文不参与取值");
      head.appendChild(chip);
      head.appendChild(freezeInputButton(node));
    }
  }
  /* 纯 JSON：给一颗「JSON」切换（表单 ⇄ 源码），与 YAML 那颗批量芯片同一套长相。
     JSON 优先于 YAML 批量：纯 JSON 一律走表单视图，不再被 YAML 解析误判。
     位置在「可编辑」判断之外：只读 / 继承的 JSON 节点没有正文框，这颗芯片是它们看源码的唯一入口。 */
  if (node.kind === "input_text" && !node.batch) {
    if (typeof NParam === "object" && NParam && typeof NParam.jsonSwitchChip === "function") {
      const jc = NParam.jsonSwitchChip(node);
      if (jc) head.appendChild(jc);
    }
  }
  if (node.kind === "input_text" && !node.ro && !inputInherited(node) && !node.batch) {
    /* Markdown 编辑器：像 WPS 一样写正文（所见即所得 + 全套 Markdown 工具栏 + 批注 /
       AI 逐轮修订）。实现自包含在 renderer/app-textedit.js（openTextNodeEditor），
       本处只给入口按钮；节点板身那个 textarea 原样保留，小改小修不必开大窗。 */
    const me = document.createElement("button");
    me.className = "n-play n-md-edit";
    me.textContent = "✎";
    me.title = I18n.t(
      "用 Markdown 编辑器打开本节点正文：所见即所得、可切源码、全套 Markdown 工具栏，支持批注与让 AI 依据批注逐轮修订（保存写回节点正文）",
    );
    me.setAttribute("aria-label", I18n.t("编辑正文（Markdown 编辑器）"));
    me.onclick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (typeof openTextNodeEditor !== "function") {
        toast(I18n.t("Markdown 编辑器未就绪（app-textedit.js）"), "warn");
        return;
      }
      openTextNodeEditor(node);
    };
    head.appendChild(me);
    /* 字号：一颗小按钮开竖向吸附滑杆，选择落在 node.fontSize（编辑态正文框与预览态共用）。 */
    head.appendChild(textNodeFontButton(node));
  }
  if (
    node.kind === "proc_text" ||
    node.kind === "proc_image" ||
    node.kind === "proc_video" ||
    node.kind === "agent_task" ||
    node.kind === "flux3klein_gen" ||
    node.kind === "qwenimage_gen" ||
    node.kind === "krea2_gen" ||
    node.kind === "mossimage_gen"
  ) {
    /* FLUX 3 Image Klein / Qwen Image 2.1 / Krea 2 / MOSS Image 是本机后端节点，请求体由插件控制台负责，不给 ◈ 预览 */
    if (
      node.kind !== "flux3klein_gen" &&
      node.kind !== "qwenimage_gen" &&
      node.kind !== "krea2_gen" &&
      node.kind !== "mossimage_gen"
    )
      head.append(...apiPreviewButtons(node));
    if (node.kind === "proc_video") {
      head.appendChild(makeVideoPromptEditorBtn(node));
    }
    if (node.kind === "proc_image") {
      /* 画幅锁定：菜单栏小按钮，与首参考图保持一致长宽比（补边生图 → 出图裁回） */
      head.appendChild(ratioLockButtonEl(node));
      /* 蒙版局部重绘：单击开 / 关（首次开启先开编辑器画蒙版），右键打开蒙版编辑器。
         编辑器在 renderer/app-mask.js（自包含），按调用期取 window.maskButtonEl。 */
      if (typeof window.maskButtonEl === "function")
        head.appendChild(window.maskButtonEl(node));
    }
    /* FLUX 3 Image Klein：只留蒙版按钮（没有补边 / 画幅锁定这套口径），
       蒙版底图取端口 1 的第 1 张参考图（见 app.js 的 maskBaseImagePath） */
    if (node.kind === "flux3klein_gen" && typeof window.maskButtonEl === "function")
      head.appendChild(window.maskButtonEl(node));
    /* Qwen Image 2.1：透明背景一键开关（原生 RGBA 直出，单遍成图）+ 蒙版按钮
       （蒙版底图取端口 1 的第 1 张参考图）；右键透明背景按钮进 ⚙ 设置 */
    if (node.kind === "qwenimage_gen") {
      if (typeof qwenimageMatteButtonEl === "function")
        head.appendChild(qwenimageMatteButtonEl(node));
      if (typeof window.maskButtonEl === "function")
        head.appendChild(window.maskButtonEl(node));
    }
    /* Krea 2 / MOSS Image：蒙版重绘按钮（底图取端口 1 的第 1 张参考图） */
    if ((node.kind === "krea2_gen" || node.kind === "mossimage_gen") && typeof window.maskButtonEl === "function") {
      head.appendChild(window.maskButtonEl(node));
    }
    /* 「文本处理节点转智能节点」已移除：这里不再摆 🐋 智能模式开关。
       旧画布上已经是智能模式的文本节点仍按原样运行（node.agent 保留，见 app-nodes.js），
       只是不再提供开启入口。 */
    /* 思考按钮：文本节点 / 智能任务。先出规划文本再出正文，思考文本由生成回执 */
    if (
      node.kind === "proc_text" ||
      node.kind === "agent_task"
    ) {
      const hasThink = !!(
        S.thinking &&
        S.thinking[node.id] &&
        S.thinking[node.id].some((s) => s && s.length)
      );
      const th = document.createElement("button");
      th.className =
        "n-think" +
        (hasThink ? " show" : "") +
        (node.running && hasThink ? " live" : "");
      th.textContent = node.running ? I18n.t("思考中") : I18n.t("思考");
      th.title = I18n.t("点击查看模型思考与工具调用过程（流式显示）");
      th.onclick = (ev) => {
        ev.stopPropagation();
        showThinking(node);
      };
      head.appendChild(th);
    }
    if (node.kind === "proc_text") {
      head.appendChild(effortButtonEl(node));
    }
    if (
      node.kind === "proc_text" ||
      node.kind === "proc_image" ||
      node.kind === "proc_video"
    ) {
      const ab = document.createElement("button");
      ab.className = "n-play n-att-btn" + (attemptCount(node) > 1 ? " on" : "");
      ab.textContent = "×" + attemptCount(node);
      ab.title =
        I18n.t("多次尝试：并行运行 N 次（1-10）。N>1 时输出面板出现 1..N 方块 Tab，") +
        I18n.t("点击切换查看对应尝试结果，下游节点引用当前选中的尝试内容");
      ab.onclick = (ev) => {
        ev.stopPropagation();
        promptAttempts(node);
      };
      head.appendChild(ab);
    }
    if (node.kind === "agent_task") {
      const chatBtn = document.createElement("button");
      chatBtn.className = "n-play n-chat-mode" + (node.chatMode ? " on" : "");
      chatBtn.textContent = "💬";
      chatBtn.title = node.chatMode
        ? I18n.t("会话模式：开 · 保留多轮对话历史（再点关闭）")
        : I18n.t("会话模式：关 · 每次 ▶ 都是新对话，输入框内容保留（点击开启）");
      chatBtn.onclick = (ev) => {
        ev.stopPropagation();
        node.chatMode = !node.chatMode;
        if (!node.chatMode) {
          /* 关掉会话模式时清空历史，避免下次仍带着旧上下文 */
          node.messages = [];
          node._pendingAnswer = "";
        }
        scheduleSave();
        renderCanvas();
        toast(
          node.chatMode
            ? I18n.t("已开启会话模式：多轮对话")
            : I18n.t("已关闭会话模式：每次执行为新对话，提示词保留"),
          "ok",
        );
      };
      head.appendChild(chatBtn);
      const ex = document.createElement("button");
      ex.className = "n-play n-expand-session";
      ex.textContent = "↗";
      ex.title = I18n.t("扩展为智能会话(节点与会话内容完全同步)");
      ex.onclick = (ev) => {
        ev.stopPropagation();
        expandAgentTaskToSession(node);
      };
      head.appendChild(ex);
      /* 图像输入徽标:提醒任务引用了图像、需要视觉模型 */
      const imgIn = imageInputsOf(node);
      if (imgIn.length) {
        const ib = document.createElement("span");
        ib.className = "n-chip n-img-badge";
        ib.textContent = I18n.t("图");
        ib.title =
          I18n.t("已连接图像输入：") +
          I18n.listJoin(imgIn.map((n) => n.title)) +
          I18n.t("\n在任务描述中用 @标题 引用图像；运行时会自动使用视觉模型（DeepSeek 官方用 deepseek-flash 识图，也可改用其它支持识图的服务商）");
        head.appendChild(ib);
      }
    }
    /* ▶ + ■ 那一对键：与生成族同一只实现（排队中同样给 ■）。 */
    if (
      node.kind !== "flux3klein_gen" &&
      node.kind !== "qwenimage_gen" &&
      node.kind !== "krea2_gen" &&
      node.kind !== "mossimage_gen"
    )
      appendNodePlayBtns(
        head,
        node,
        node.kind === "agent_task"
          ? "运行智能任务：模型可读文件 / 联网 / 执行命令后完成"
          : node.kind === "proc_text"
            ? node.agent
              ? "运行智能任务：提示词成为任务，模型可读文件 / 联网 / 执行命令后完成"
              : "运行：基于提示词与输入内容调用文本模型"
            : "运行：基于提示词与输入内容生成图像",
        { stopTitle: "停止运行（立即中止模型请求）" },
      );
  }
  if (node.kind === "super") {
    if (
      typeof isBatchContainerNode === "function" &&
      isBatchContainerNode(node) &&
      typeof window !== "undefined" &&
      window.MTBatchUI &&
      typeof window.MTBatchUI.appendBatchContainerHeader === "function"
    ) {
      window.MTBatchUI.appendBatchContainerHeader(node, head);
    } else {
    const nChild = superChildrenOf(node.id).filter(
      (c) => !isSuperIoNode(c),
    ).length;
    const chip = document.createElement("span");
    chip.className = "n-chip" + (nChild ? " on" : "");
    chip.textContent = String(nChild);
    chip.title = I18n.t("拖入节点以收纳；拖出以移出");
    head.appendChild(chip);
    /* 最外层开发块：头部这一格是「项目文件夹」（devPath），且**不显示子文件夹** ——
       devPath 只在顶层块设、子块就近继承；子文件夹的含义是「工作目录 / 子文件夹」，
       摆在最外层块上只会被当成项目根。子开发块 / 普通节点层 / 数据库节点层照旧。 */
    const topDev = devTopBlockForProjectFolder(node);
    const projRoot =
      topDev && typeof devPathOf === "function"
        ? String(devPathOf(node) || "").trim()
        : "";
    const sf = topDev ? "" : String(node.subFolder || "").trim();
    const headPath = topDev ? projRoot : sf;
    if (headPath) {
      const path = document.createElement("span");
      path.className = "n-super-subfolder";
      path.textContent =
        topDev && typeof fileName === "function"
          ? fileName(headPath)
          : headPath;
      path.title = topDev
        ? I18n.t("项目文件夹：") + headPath
        : I18n.t("子文件夹：") + headPath;
      head.appendChild(path);
    }
    const folder = document.createElement("button");
    folder.type = "button";
    folder.className =
      "n-super-folder" +
      (headPath ? " on" : "") +
      (headPath ? "" : " lead");
    folder.innerHTML = KIND_ICON_SVG.folder;
    folder.title = topDev
      ? I18n.t("设置项目文件夹（本功能块的项目根 devPath）")
      : I18n.t("设置子文件夹（内部节点默认相对路径）");
    folder.setAttribute("aria-label", folder.title);
    folder.onclick = (ev) => {
      ev.stopPropagation();
      if (topDev) promptDevProjectFolder(node);
      else promptSuperSubFolder(node);
    };
    head.appendChild(folder);
    /* 「描述」小按钮：节点层 body 已封装为文件夹外观，描述改由此处编辑。
       工具节点例外：它的描述是 toolConfig.description（「设置」面板编辑 · 同时是 Agent
       调用契约），收起态也不渲染文件夹卡 → 再挂一个 note 编辑钮只会多出一份没处显示的说明。 */
    if (!isToolNode(node)) {
      const supNoteTxt = String(node.note || "").trim();
      const supNoteTip =
        supNoteTxt && typeof devNoteDisplayText === "function"
          ? devNoteDisplayText(supNoteTxt)
          : supNoteTxt;
      const noteBtn = document.createElement("button");
      noteBtn.type = "button";
      noteBtn.className = "n-super-note-btn" + (supNoteTxt ? " on" : "");
      noteBtn.textContent = I18n.t("描述");
      /* 两段式概述：tooltip 完整显示功能段 + 实现段（折叠卡上则只显功能段） */
      noteBtn.title = supNoteTip
        ? I18n.t("当前描述：") + supNoteTip + "\n" + I18n.t("点击编辑")
        : I18n.t("填写描述：以小字显示在文件夹标题下方");
      noteBtn.setAttribute("aria-label", I18n.t("编辑节点层描述"));
      noteBtn.onclick = (ev) => {
        ev.stopPropagation();
        promptSuperNote(node);
      };
      head.appendChild(noteBtn);
    }
    /* 「封面」小按钮：给这颗节点层指定一张图作为 body 封面（renderer/app-node-cover.js）。
       所有节点层形态都可设（普通 / 开发 / 数据库 / 工具），折叠态不透明、展开态半透明。 */
    if (typeof coverHeadButton === "function") head.appendChild(coverHeadButton(node));
    /* 「▶ 运行本层」：把层内可执行节点按上游→下游依次跑一遍
       （renderer/app-super-run.js）。 */
    if (typeof superRunHeadButton === "function")
      head.appendChild(superRunHeadButton(node));
    const enter = document.createElement("button");
    enter.className = "n-play";
    enter.textContent = "↪";
    enter.title = I18n.t("进入节点层：在完整画布中编辑内部节点");
    enter.onclick = (ev) => {
      ev.stopPropagation();
      enterSuper(node);
    };
    head.appendChild(enter);
    const openShell = superIsOpenShell(node);
    const tog = document.createElement("button");
    tog.type = "button";
    tog.className = "n-super-expand" + (openShell ? " on" : "");
    tog.innerHTML = openShell
      ? '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.2 3.2H3.2v2M10.8 3.2h2v2M3.2 10.8v2h2M12.8 10.8v2h-2" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/><path d="M6.2 6.2h3.6v3.6H6.2z" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>'
      : '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 5.2V3.2h2M10.8 3.2h2v2M3.2 10.8v2h2M12.8 10.8v2h-2" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/><path d="M6.2 6.2h3.6v3.6H6.2z" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>';
    tog.title = openShell
      ? I18n.t("收起内部画布")
      : I18n.t("展开内部画布");
    tog.setAttribute(
      "aria-label",
      openShell ? I18n.t("收起") : I18n.t("展开"),
    );
    tog.onclick = (ev) => {
      ev.stopPropagation();
      toggleSuperOpen(node, !openShell);
    };
    head.appendChild(tog);
    /* 数据库节点层：形态切换 + 编译按钮 + 记录数徽标 */
    if (node.db) {
      const idx = node.dbIndex;
      const recs = idx && Array.isArray(idx.records) ? idx.records.length : 0;
      const modeBtn = document.createElement("button");
      modeBtn.type = "button";
      modeBtn.className = "n-play n-db-mode" + (node.dbMode === "db" ? " on" : "");
      modeBtn.textContent = node.dbMode === "db" ? "▦" : "▤";
      modeBtn.title =
        node.dbMode === "db"
          ? I18n.t("当前：数据库形态（查询 / 调试控制台）· 点击切回节点层形态")
          : I18n.t("切换数据库形态：内嵌查询 / calc / 检查更新等调试工具");
      modeBtn.setAttribute("aria-label", modeBtn.title);
      modeBtn.onclick = (ev) => {
        ev.stopPropagation();
        node.dbMode = node.dbMode === "db" ? "super" : "db";
        pushHistory();
        scheduleSave();
        renderCanvas();
      };
      head.appendChild(modeBtn);
      const dbChip = document.createElement("span");
      dbChip.className = "n-chip n-chip-db" + (idx ? " on" : "");
      dbChip.textContent = idx ? String(recs) : "DB";
      dbChip.title = idx
        ? I18n.t("数据库已编译：") + recs + I18n.t(" 条记录 · ") + fmtTime(idx.compiledAt)
        : I18n.t("数据库未编译：点头部 ⚙ 生成副本节点");
      head.appendChild(dbChip);
      const dbBtn = document.createElement("button");
      dbBtn.type = "button";
      dbBtn.className = "n-play n-db-compile" + (node._dbCompiling ? " running" : "");
      dbBtn.textContent = node._dbCompiling ? "…" : "⚙";
      dbBtn.title = I18n.t(
        "编译数据库（仅手动触发 · 增量）：索引子文件夹文件与内部信息节点，并生成/刷新数据库副本节点",
      );
      dbBtn.setAttribute("aria-label", dbBtn.title);
      dbBtn.onclick = (ev) => {
        ev.stopPropagation();
        compileDbSuper(node);
      };
      head.appendChild(dbBtn);
    }
    /* 开发节点（功能块）：菜单栏只保留元素类型徽章；「细化 / 建议 / 开发」等动作
       按钮统一放在折叠卡下方按钮组与右键菜单，避免菜单栏拥挤 */
    if (node.dev && !node.db) {
      const dk = devKindOf(node) || "module";
      const kindChip = document.createElement("span");
      kindChip.className = "n-chip n-chip-devkind dk-" + dk;
      kindChip.textContent = I18n.t(DEV_KIND_LABEL[dk] || "模块");
      kindChip.title = I18n.t("元素类型（右键节点可切换）");
      head.appendChild(kindChip);
      /* 自定义颜色：小按钮显示当前色（元素类型默认色或用户修改色），点击展开 HSV 色板 */
      if (typeof devColorButtonEl === "function") {
        head.appendChild(devColorButtonEl(node));
      }
      /* Agent 模型：小按钮显示当前生效模型（含就近继承），点击展开模型选择弹层 */
      if (typeof devModelButtonEl === "function") {
        head.appendChild(devModelButtonEl(node));
      }
      /* 运行徽标：自身 / 后代节点 / 绑定会话任一在跑时显示（配合边框呼吸灯） */
      if (devRun) {
        const runChip = document.createElement("span");
        runChip.className = "n-chip n-chip-run " + devRun;
        const ring = document.createElement("i");
        ring.className = "run-ring";
        runChip.appendChild(ring);
        runChip.appendChild(document.createTextNode(I18n.t("运行中")));
        runChip.title =
          devRun === "self"
            ? I18n.t("本功能块正在运行（作为节点层被执行）")
            : devRun === "desc"
              ? I18n.t("功能块内有节点正在运行（含子开发节点）")
              : I18n.t("绑定的开发 / 细化会话正在运行");
        runChip.setAttribute("aria-label", runChip.title);
        head.appendChild(runChip);
      }
    }
    }
  }
  if (isSaveNode(node)) {
    const b = document.createElement("button");
    const pending = isNodePending(node);
    b.className = "n-play" + (pending ? " pending" : "");
    b.textContent = pending ? "…" : "▶";
    b.title = pending
      ? I18n.t("排队等待中…")
      : I18n.t("保存输出到本地");
    b.onclick = (ev) => {
      ev.stopPropagation();
      playUserNode(node);
    };
    head.appendChild(b);
    /* 图像输出设定（尺寸 / 裁剪 / 格式 / 质量）：仅当这个保存节点按图像保存时出现。
       面板与编码在 renderer/app-imageout.js（自包含），这里只按调用期取它的按钮。 */
    if (
      saveMediaKind(node) === "image" &&
      typeof window.imageOutButtonEl === "function"
    )
      head.appendChild(window.imageOutButtonEl(node));
    /* PDF 生成：节点上方（头部）给一枚 PDF 图标小按钮。预览态不渲染可点的预览块，
       打开动作只能留在头部这排按钮上。 */
    if (saveMediaKind(node) === "pdf") head.appendChild(savePdfOpenButtonEl(node));
  }
  if (node.kind === "wait_file") {
    /* ▶ + ■ 那一对键：与生成族同一只实现（排队中同样给 ■，见 app-nodes.js 的说明） */
    appendNodePlayBtns(head, node, "开始监视文件", { stopTitle: "停止等待" });
  }
  if (node.kind === "timer") {
    const chip = document.createElement("span");
    chip.className = "n-chip" + (node.timerArmed ? " on" : "");
    chip.textContent = node.timerArmed ? I18n.t("武装") : I18n.t("定时");
    chip.title = I18n.t("按系统时间计划触发，启用输出端连接的目标节点");
    head.appendChild(chip);
    const b = document.createElement("button");
    b.className =
      "n-play" +
      (node.running || node.timerArmed
        ? " running"
        : node.error
          ? " error"
          : "");
    b.textContent = node.timerArmed || node.running ? "…" : "▶";
    b.title = node.timerArmed
      ? I18n.t("停止定时触发器")
      : I18n.t("武装定时触发器：到点后启用已连接目标");
    b.onclick = (ev) => {
      ev.stopPropagation();
      playTimerNode(node, false);
    };
    head.appendChild(b);
    if (node.timerArmed || node.running) {
      const stop = document.createElement("button");
      stop.className = "n-play n-stop";
      stop.title = I18n.t("停止定时触发器");
      stop.onclick = (ev) => {
        ev.stopPropagation();
        stopNode(node);
      };
      head.appendChild(stop);
    }
  }
  if (node.kind === "delayer") {
    const chip = document.createElement("span");
    chip.className = "n-chip" + (node.running ? " on" : "");
    chip.textContent = I18n.t("延时");
    chip.title = I18n.t("控制脉冲到达后等待指定时长再继续");
    head.appendChild(chip);
    const b = document.createElement("button");
    b.className =
      "n-play" + (node.running ? " running" : node.error ? " error" : "");
    b.textContent = node.running ? "…" : "▶";
    b.title = node.running
      ? I18n.t("取消延时")
      : I18n.t("立即延时并启用输出端目标");
    b.onclick = (ev) => {
      ev.stopPropagation();
      playDelayerNode(node, false);
    };
    head.appendChild(b);
    if (node.running) {
      const stop = document.createElement("button");
      stop.className = "n-play n-stop";
      stop.title = I18n.t("取消延时");
      stop.onclick = (ev) => {
        ev.stopPropagation();
        stopNode(node);
      };
      head.appendChild(stop);
    }
  }
  if (node.kind === "popup") {
    const chip = document.createElement("span");
    chip.className = "n-chip" + (node.running ? " on" : "");
    chip.textContent = I18n.t("弹窗");
    chip.title = I18n.t("控制脉冲到达时弹出一只窗，内容可当场填写 / 修改，确定后继续");
    head.appendChild(chip);
    const b = document.createElement("button");
    b.className =
      "n-play" + (node.running ? " running" : node.error ? " error" : "");
    b.textContent = node.running ? "…" : "▶";
    b.title = node.running
      ? I18n.t("取消弹窗")
      : I18n.t("立即弹窗并启用输出端目标");
    b.onclick = (ev) => {
      ev.stopPropagation();
      playPopupNode(node, false);
    };
    head.appendChild(b);
    if (node.running) {
      const stop = document.createElement("button");
      stop.className = "n-play n-stop";
      stop.title = I18n.t("取消弹窗（控制流停在这里）");
      stop.onclick = (ev) => {
        ev.stopPropagation();
        stopNode(node);
      };
      head.appendChild(stop);
    }
  }
  if (node.kind === "sequencer") {
    const chip = document.createElement("span");
    chip.className = "n-chip" + (node.running ? " on" : "");
    chip.textContent = I18n.t("序列");
    chip.title = I18n.t("按顺序逐个点燃多路输出");
    head.appendChild(chip);
    const b = document.createElement("button");
    b.className =
      "n-play" + (node.running ? " running" : node.error ? " error" : "");
    b.textContent = node.running ? "…" : "▶";
    b.title = node.running
      ? I18n.t("取消序列")
      : I18n.t("按序触发各输出端连接的目标");
    b.onclick = (ev) => {
      ev.stopPropagation();
      playSequencerNode(node, false);
    };
    head.appendChild(b);
    if (node.running) {
      const stop = document.createElement("button");
      stop.className = "n-play n-stop";
      stop.title = I18n.t("取消序列");
      stop.onclick = (ev) => {
        ev.stopPropagation();
        stopNode(node);
      };
      head.appendChild(stop);
    }
  }
  if (node.kind === "gate") {
    const chip = document.createElement("span");
    chip.className = "n-chip" + (node.running ? " on" : "");
    chip.textContent = I18n.t("闸门");
    chip.title = I18n.t("全部输入到达后才放行");
    head.appendChild(chip);
    const b = document.createElement("button");
    b.className =
      "n-play" + (node.running ? " running" : node.error ? " error" : "");
    b.textContent = node.running ? "…" : "▶";
    b.title = I18n.t("强制放行（清除到达状态并启用目标）");
    b.onclick = (ev) => {
      ev.stopPropagation();
      playUserNode(node);
    };
    head.appendChild(b);
  }
  if (node.kind === "splitter") {
    const chip = document.createElement("span");
    chip.className = "n-chip" + (node.running ? " on" : "");
    chip.textContent = I18n.t("分发");
    chip.title = I18n.t("一路入同时点亮多路出");
    head.appendChild(chip);
    const b = document.createElement("button");
    b.className =
      "n-play" + (node.running ? " running" : node.error ? " error" : "");
    b.textContent = node.running ? "…" : "▶";
    b.title = node.running
      ? I18n.t("取消分发")
      : I18n.t("并行触发各输出端连接的目标");
    b.onclick = (ev) => {
      ev.stopPropagation();
      playSplitterNode(node, false);
    };
    head.appendChild(b);
    if (node.running) {
      const stop = document.createElement("button");
      stop.className = "n-play n-stop";
      stop.title = I18n.t("取消分发");
      stop.onclick = (ev) => {
        ev.stopPropagation();
        stopNode(node);
      };
      head.appendChild(stop);
    }
  }
  if (node.kind === "counter") {
    const chip = document.createElement("span");
    chip.className = "n-chip" + (node.running ? " on" : "");
    chip.textContent = I18n.t("计数");
    chip.title = I18n.t("每经过 N 次脉冲放行一次");
    head.appendChild(chip);
    const b = document.createElement("button");
    b.className =
      "n-play" + (node.running ? " running" : node.error ? " error" : "");
    b.textContent = "▶";
    b.title = I18n.t("计入一次并在达到阈值时放行");
    b.onclick = (ev) => {
      ev.stopPropagation();
      playCounterNode(node, false);
    };
    head.appendChild(b);
  }
  if (node.kind === "mutex") {
    const chip = document.createElement("span");
    chip.className = "n-chip" + (node.running ? " on" : "");
    chip.textContent = I18n.t("互斥");
    chip.title = I18n.t("多路输入择一路放行");
    head.appendChild(chip);
    const b = document.createElement("button");
    b.className =
      "n-play" + (node.running ? " running" : node.error ? " error" : "");
    b.textContent = "▶";
    b.title = I18n.t("按模式从已连接输入择一路放行");
    b.onclick = (ev) => {
      ev.stopPropagation();
      playMutexNode(node, false);
    };
    head.appendChild(b);
  }
  /* 节点头「云」算力开关按钮：支持全量 9 款本地 GPU 节点。
     状态存在画布节点自身（node.useCloudCompute），点亮后执行时走云端算力共享，不占本机显存；
     当本机显存不足（nodeKindCloudOnlyByVram）时强制常亮并标注仅支持云端算力借用。 */
  const appendCloudComputeBtn = (h, nd) => {
    const cloudOnly =
      typeof nodeKindCloudOnlyByVram === "function" && nodeKindCloudOnlyByVram(nd.kind);
    if (cloudOnly && !nd.useCloudCompute) nd.useCloudCompute = true;
    const btn = document.createElement("button");
    const syncBtn = () => {
      const on = cloudOnly || !!nd.useCloudCompute;
      btn.className = "n-play n-cloud" + (on ? " on" : "") + (cloudOnly ? " cloud-only" : "");
      btn.setAttribute("aria-pressed", on ? "true" : "false");
      const modeTip =
        window.MTNodeCompute && window.MTNodeCompute.getRentModeLabel
          ? window.MTNodeCompute.getRentModeLabel()
          : "";
      btn.title = cloudOnly
        ? I18n.t("本机显存不足 · 仅支持通过云端算力借用其他设备运行") + (modeTip ? " · " + modeTip : "")
        : on
          ? I18n.t("云端算力已开启（点击切回本机运行）") + (modeTip ? " · " + modeTip : "")
          : I18n.t("点击开启「云」算力租用（使用其他用户或自己高显存设备推理）");
    };
    btn.innerHTML =
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>' +
      "</svg>";
    syncBtn();
    btn.onclick = (ev) => {
      ev.stopPropagation();
      if (cloudOnly) {
        nd.useCloudCompute = true;
        syncBtn();
        if (typeof toast === "function") {
          toast(I18n.t("本机显存不足，该节点仅支持通过「云」借用其他设备算力运行"), "warn");
        }
        return;
      }
      nd.useCloudCompute = !nd.useCloudCompute;
      syncBtn();
      if (typeof pushHistory === "function") pushHistory();
      if (typeof scheduleSave === "function") scheduleSave();
      if (typeof renderCanvas === "function") renderCanvas();
      if (typeof toast === "function") {
        toast(
          nd.useCloudCompute
            ? I18n.t("已点亮「云」算力：该节点执行时将租用云端算力")
            : I18n.t("已关闭「云」算力：该节点恢复本机运行"),
          "ok",
        );
      }
    };
    h.appendChild(btn);
  };

  if (node.kind === "yue_gen") {
    const chip = document.createElement("span");
    chip.className = "n-chip" + (node.running ? " on" : "");
    chip.textContent = I18n.t("音乐");
    chip.title = I18n.t(
      "YuE2 · 端子 P=风格提示词 · L=歌词 · ABC=谱面（可选）· 执行时自动启停后端",
    );
    head.appendChild(chip);
    appendBackendProbeBtn(head, node);
    appendMediaConsoleBtn(head, node);
    appendCloudComputeBtn(head, node);
    /* 原「设置」就地展开按钮已由统一 ⚙（跳窗）取代 —— 见 NODE_SETTINGS_FORMS */
    appendMediaPlayBtns(head, node, "调用 YuE2 本地后端生成音乐");
  }
  /* MOSS-Music 音乐理解：本地常驻后端（8790）· 端子 0=音频/视频 · 1=自由提问 · 2=控制 */
  if (node.kind === "music_studio_gen" || node.kind === "audio_stem_sep" || node.kind === "audio_restore" || node.kind === "audio_to_midi") {
    const chip = document.createElement("span");
    chip.className = "n-chip" + (node.running ? " on" : "");
    chip.textContent = I18n.t(node.kind === "music_studio_gen" ? "音乐" : node.kind === "audio_stem_sep" ? "分轨" : node.kind === "audio_restore" ? "修复" : "MIDI");
    head.appendChild(chip);
    appendBackendProbeBtn(head, node);
    appendMediaConsoleBtn(head, node);
    appendMediaPlayBtns(head, node, "运行节点");
  }
  if (node.kind === "moss_music") {
    const chip = document.createElement("span");
    chip.className = "n-chip" + (node.running ? " on" : "");
    chip.textContent = I18n.t("音乐理解");
    chip.title = I18n.t(
      "MOSS-Music 本地音乐理解 · 端子 0=音频/视频 · 1=自由提问 · 2=控制 · 执行时自动拉起后端并装载模型",
    );
    head.appendChild(chip);
    appendBackendProbeBtn(head, node);
    appendMediaConsoleBtn(head, node);
    appendCloudComputeBtn(head, node);
    appendMediaPlayBtns(head, node, "调用 MOSS-Music 本地后端分析音频 / 视频");
  }
  /* FLUX 3 Image Klein：本地图像节点（状态 chip + ◎ 探活 + ▤ 控制台 + 云 + ▶/✕） */
  if (node.kind === "flux3klein_gen") {
    const chip = document.createElement("span");
    chip.className = "n-chip" + (node.running ? " on" : "");
    chip.textContent = I18n.t("图像");
    chip.title = I18n.t(
      "FLUX 3 Image Klein 5.6B 蒸馏（本机出图）· 端子 0=提示词 · 1=参考图（≤10）· 执行时自动启停独立 ComfyUI（8197）",
    );
    head.appendChild(chip);
    appendBackendProbeBtn(head, node);
    appendMediaConsoleBtn(head, node);
    appendCloudComputeBtn(head, node);
    appendMediaPlayBtns(head, node, "调用 FLUX 3 Image Klein 本地后端生成图像");
  }
  /* Qwen Image 2.1：本地图像节点（状态 chip + ◎ 探活 + ▤ 控制台 + 云 + ▶/✕） */
  if (node.kind === "qwenimage_gen") {
    const chip = document.createElement("span");
    chip.className = "n-chip" + (node.running ? " on" : "");
    chip.textContent = I18n.t("图像");
    chip.title = I18n.t(
      "Qwen Image 2.1 7B DiT（本机出图 · INT8 / Turbo INT8）· 端子 0=提示词 · 1=参考图（≤10）· 执行时自动启停独立 ComfyUI（8196）",
    );
    head.appendChild(chip);
    appendBackendProbeBtn(head, node);
    appendMediaConsoleBtn(head, node);
    appendCloudComputeBtn(head, node);
    appendMediaPlayBtns(head, node, "调用 Qwen Image 2.1 本地后端生成图像");
  }
  /* Krea 2：本地图像节点（状态 chip + ◎ 探活 + ▤ 控制台/LoRA库 + 云 + ▶/✕） */
  if (node.kind === "krea2_gen") {
    const chip = document.createElement("span");
    chip.className = "n-chip" + (node.running ? " on" : "");
    chip.textContent = I18n.t("图像");
    chip.title = I18n.t(
      "Krea 2（本机出图 · 多 LoRA / Hires / RAW / 参考引导）· 端子 0=提示词 · 1=参考图（≤3）· 执行时自动启停独立 ComfyUI（8195）",
    );
    head.appendChild(chip);
    appendBackendProbeBtn(head, node);
    appendMediaConsoleBtn(head, node);
    appendCloudComputeBtn(head, node);
    appendMediaPlayBtns(head, node, "调用 Krea 2 本地后端生成图像");
  }
  /* MOSS Image：本地图像节点（状态 chip + ◎ 探活 + ▤ 控制台/LoRA库 + 云 + ▶/✕） */
  if (node.kind === "mossimage_gen") {
    const chip = document.createElement("span");
    chip.className = "n-chip" + (node.running ? " on" : "");
    chip.textContent = I18n.t("图像");
    chip.title = I18n.t(
      "MOSS Image（本机出图 · SFT / Hires / Pro TSR / 多图编辑 · 多 LoRA）· 端子 0=提示词 · 1=参考图（≤3）· 执行时自动启停独立 ComfyUI（8194）",
    );
    head.appendChild(chip);
    appendBackendProbeBtn(head, node);
    appendMediaConsoleBtn(head, node);
    appendCloudComputeBtn(head, node);
    appendMediaPlayBtns(head, node, "调用 MOSS Image 本地后端生成图像");
  }
  /* 超分辨率节点：SeedVR2 单图超分（状态 chip + ◎ 探活 + ▤ 控制台 + 云 + ▶/✕） */
  if (node.kind === "image_upscale") {
    const chip = document.createElement("span");
    chip.className = "n-chip" + (node.running ? " on" : "");
    chip.textContent = I18n.t("图像超分");
    chip.title = I18n.t(
      "SeedVR2 单图超分辨率 · 端子 0=源图像 · 支持 2×/4×/2K/4K（3840px）· 执行时自动启停独立 ComfyUI（8193）",
    );
    head.appendChild(chip);
    appendBackendProbeBtn(head, node);
    appendMediaConsoleBtn(head, node);
    appendCloudComputeBtn(head, node);
    appendMediaPlayBtns(head, node, "调用 SeedVR2 超分辨率节点放大图像至 4K");
  }
  if (node.kind === "video_gen" || node.kind === "infinitetalk_gen" || node.kind === "soulxflashhead_gen") {
    const lc = node.kind === "infinitetalk_gen";
    const sx = node.kind === "soulxflashhead_gen";
    const chip = document.createElement("span");
    chip.className = "n-chip" + (node.running ? " on" : "");
    chip.textContent = I18n.t(sx ? "实时数字人" : lc ? "数字人" : "视频");
    chip.title = I18n.t(
      sx
        ? "SoulX-FlashHead Lite · 512×512@25fps 流式 · 执行时自动启停独立后端"
        : lc
          ? "InfiniteTalk · 执行时自动启停独立 ComfyUI 后端"
          : "MiniMax H3 · 执行时自动启停后端",
    );
    head.appendChild(chip);
    appendBackendProbeBtn(head, node);
    appendMediaConsoleBtn(head, node);
    appendCloudComputeBtn(head, node);
    if (node.kind === "video_gen" || node.kind === "infinitetalk_gen") {
      head.appendChild(makeVideoPromptEditorBtn(node));
    }
    /* 原「设置」就地展开按钮已由统一 ⚙（跳窗）取代 —— 见 NODE_SETTINGS_FORMS */
    appendMediaPlayBtns(
      head,
      node,
      sx
        ? "调用 SoulX-FlashHead Lite 后端生成（实时数字人）"
        : lc
          ? "调用 InfiniteTalk 数字人后端生成"
          : "调用 Minimax H3 后端生成",
    );
  }
  /* 视频后处理（超分 / 补帧）：与 video_gen 同一套头部动作（探活 / 控制台 / ▶ / ✕），
     但后处理独立于生成 —— 只在用户点 ▶ 或上游控制线触发时才跑。 */
  if (isVideoPostKind(node)) {
    const isUpscale = node.kind === "video_upscale";
    const chip = document.createElement("span");
    chip.className = "n-chip" + (node.running ? " on" : "");
    chip.textContent = I18n.t(isUpscale ? "视频超分" : "视频补帧");
    chip.title = I18n.t("独立后处理 · 执行时自动启停 H3 后端");
    head.appendChild(chip);
    appendBackendProbeBtn(head, node);
    appendMediaConsoleBtn(head, node);
    appendCloudComputeBtn(head, node);
    appendMediaPlayBtns(head, node, isUpscale ? "运行视频超分后处理" : "运行视频补帧后处理", {
      stopTitle: "取消后处理请求",
    });
  }
  /* Suno 官方远程 MCP 音乐生成：chip + 曲库 + ▶ / ⏹ */
  if (node.kind === "suno_gen") {
    const chip = document.createElement("span");
    chip.className = "n-chip" + (node.running ? " on" : "");
    chip.textContent = I18n.t("Suno MCP");
    chip.title = I18n.t("Suno 官方远程 MCP（Advanced）· 0=歌词 · 1=风格 · 2=排除风格 · 3=曲名 · 4=控制");
    head.appendChild(chip);
    const libBtn = document.createElement("button");
    libBtn.type = "button";
    libBtn.className = "n-play";
    libBtn.style.cssText = "width:auto;padding:0 6px;font-size:10px";
    libBtn.textContent = I18n.t("曲库");
    libBtn.title = I18n.t("打开 Suno 远端曲库");
    libBtn.addEventListener("mousedown", (ev) => ev.stopPropagation());
    libBtn.onclick = (ev) => {
      ev.stopPropagation();
      openSunoLibraryDialog(node);
    };
    head.appendChild(libBtn);
    const b = document.createElement("button");
    b.type = "button";
    b.className = "n-play" + (node.running ? " running" : node.error ? " error" : "");
    b.textContent = node.running ? "■" : "▶";
    b.title = I18n.t(node.running ? "取消 Suno 生成" : "调用 Suno MCP 生成音乐");
    b.addEventListener("mousedown", (ev) => ev.stopPropagation());
    b.onclick = async (ev) => {
      ev.stopPropagation();
      if (node.running) {
        if (window.api && window.api.sunoMcpCancel) void window.api.sunoMcpCancel({ nodeId: node.id });
        return;
      }
      if (typeof playSunoGenNode === "function") void playSunoGenNode(node, false);
    };
    head.appendChild(b);
  }
  /* 云端语音生成（proc_tts）：chip + ⚙ + ▶ */
  if (node.kind === "proc_tts") {
    const chip = document.createElement("span");
    chip.className = "n-chip" + (node.running ? " on" : "");
    chip.textContent = I18n.t("语音");
    chip.title = I18n.t("云端语音生成 · 火山豆包 / MiniMax / 百炼 / 腾讯 / 讯飞 / 阶跃 / 自定义");
    head.appendChild(chip);
    const b = document.createElement("button");
    b.type = "button";
    b.className = "n-play" + (node.running ? " running" : node.error ? " error" : "");
    b.textContent = node.running ? "…" : "▶";
    b.title = I18n.t("运行语音生成");
    b.onclick = async (ev) => {
      ev.stopPropagation();
      if (node.running) return;
      if (typeof confirmOverwriteNodeCacheIfNeeded === "function" && !(await confirmOverwriteNodeCacheIfNeeded(node))) {
        return;
      }
      if (typeof playProcTtsNode === "function") void playProcTtsNode(node, false);
    };
    b.disabled = !!node.running;
    head.appendChild(b);
  }
  /* DeepSeek 云端语音（官方 API 固定）：chip + ▶。 */
  if (node.kind === "deepseek_tts" || node.kind === "deepseek_asr") {
    const isTts = node.kind === "deepseek_tts";
    const chip = document.createElement("span");
    chip.className = "n-chip" + (node.running ? " on" : "");
    chip.textContent = I18n.t(isTts ? "语音合成" : "语音识别");
    chip.title = I18n.t(
      isTts
        ? "DeepSeek 官方 TTS（云端）· 端子 0=文本 · 服务商固定，不可切换"
        : "DeepSeek 官方 ASR（云端）· 端子 0=音频 · 服务商固定，不可切换",
    );
    head.appendChild(chip);
    const b = document.createElement("button");
    b.type = "button";
    b.className = "n-play" + (node.running ? " running" : node.error ? " error" : "");
    b.textContent = node.running ? "…" : "▶";
    b.title = I18n.t(
      isTts ? "调用 DeepSeek 官方 TTS 合成语音" : "调用 DeepSeek 官方 ASR 转写音频",
    );
    b.onclick = async (ev) => {
      ev.stopPropagation();
      if (node.running) return;
      if (typeof confirmOverwriteNodeCacheIfNeeded === "function" && !(await confirmOverwriteNodeCacheIfNeeded(node))) {
        return;
      }
      if (isTts) {
        if (typeof playDsTtsNode === "function") playDsTtsNode(node, false);
      } else if (typeof playDsAsrNode === "function") playDsAsrNode(node, false);
    };
    b.disabled = !!node.running;
    head.appendChild(b);
  }
  /* MT 音频频谱分析（audio_spectrum）：chip + ▶（直接调本节点的执行体）。
     与云端语音同一口径：不走 playUserNode 的工作目录闸（产物归缓存，不需要输出路径），
     也不进媒体生成串行链 —— 它是 CPU 上的 numpy FFT，与出图 / 出片互不抢显存。 */
  if (node.kind === "audio_spectrum") {
    const chip = document.createElement("span");
    chip.className = "n-chip" + (node.running ? " on" : "");
    chip.textContent = I18n.t("频谱");
    chip.title = I18n.t(
      "MT 音频频谱分析（本机）· 端子 0=音频或视频（只取音轨）· 输出 JSON + 频谱图 · 首次使用自动准备 numpy 后端",
    );
    head.appendChild(chip);
    const b = document.createElement("button");
    b.type = "button";
    b.className = "n-play" + (node.running ? " running" : node.error ? " error" : "");
    b.textContent = node.running ? "…" : "▶";
    b.title = I18n.t("分析这段音频（拍点 / BPM / 段落 / 频谱）");
    b.onclick = async (ev) => {
      ev.stopPropagation();
      if (node.running) return;
      if (typeof confirmOverwriteNodeCacheIfNeeded === "function" && !(await confirmOverwriteNodeCacheIfNeeded(node))) {
        return;
      }
      if (typeof playAudioAnalysisNode === "function") playAudioAnalysisNode(node, false);
    };
    b.disabled = !!node.running;
    head.appendChild(b);
    /* 后端日志入口：首次准备失败时用户要能看到 console.log 在哪 */
    const logBtn = document.createElement("button");
    logBtn.type = "button";
    logBtn.className = "n-play";
    logBtn.textContent = "▤";
    logBtn.title = I18n.t("打开音频分析后端目录（console.log / cache / artifacts）");
    logBtn.onclick = (ev) => {
      ev.stopPropagation();
      try {
        if (window.api && typeof window.api.audioOpenRoot === "function") window.api.audioOpenRoot();
        else if (typeof toast === "function") toast(I18n.t("宿主桥未就绪（audioOpenRoot）"), "warn");
      } catch (_) {}
    };
    head.appendChild(logBtn);
  }
  if (node.kind === "breeze_gen") {
    const chip = document.createElement("span");
    chip.className = "n-chip" + (node.running ? " on" : "");
    chip.textContent = I18n.t("语音");
    chip.title = I18n.t("Breeze 语音 · Breeze TTS 2 本机后端 · 文本转语音");
    head.appendChild(chip);
    /* 角色（音色预设）：小按钮 → 角色 / 第几组 选择跳窗（带波形试听）。选了就换声，没选走端子。 */
    const roleBtn = document.createElement("button");
    roleBtn.className = "n-play n-breeze-role";
    const roleLabel = breezePresetLabelOf(node);
    /* 单人标志（不是双面具）：这个键挑的是「一个人的声音」，不是一场戏 */
    roleBtn.textContent = "👤";
    roleBtn.title = roleLabel
      ? roleLabel + I18n.t("（点击更换角色）")
      : I18n.t("选择角色（音色预设）");
    if (breezePresetIdOf(node)) roleBtn.classList.add("on");
    roleBtn.onclick = (ev) => {
      ev.stopPropagation();
      openBreezePresetDialog(node, () => {
        try {
          renderCanvas();
        } catch (_) {}
      });
    };
    head.appendChild(roleBtn);
    /* head 只留 👤（一键开完整角色窗）；「角色 + 组名」两枚下拉只放 body 那一行，
       按钮栏不再塞角色选择 —— 语音 chip / ◎ 探测 / 控制台 / ▶ 已经在抢地方了。 */
    appendBackendProbeBtn(head, node);
    appendMediaConsoleBtn(head, node);
    appendCloudComputeBtn(head, node);
    appendMediaPlayBtns(head, node, "调用 Breeze TTS 2 后端合成语音");
  }
  if (node.kind === "remotion") {
    const chip = document.createElement("span");
    chip.className = "n-chip" + (node.running ? " on" : "");
    chip.textContent = I18n.t("Remotion");
    chip.title = I18n.t("React 动效合成 · 本地渲染 mp4");
    head.appendChild(chip);
    appendRemotionConsoleBtn(head, node);
    const sessionBtn = document.createElement("button");
    sessionBtn.className = "n-play n-chat-mode";
    sessionBtn.textContent = "💬";
    sessionBtn.title = I18n.t("查看生成过程 / 编辑迭代（打开绑定会话）");
    sessionBtn.onclick = (ev) => {
      ev.stopPropagation();
      openRemotionSession(node);
    };
    head.appendChild(sessionBtn);
    /* 原「设置」就地展开按钮已由统一 ⚙（跳窗）取代 —— 见 NODE_SETTINGS_FORMS */
    appendMediaPlayBtns(head, node, "生成动效代码并本地渲染视频");
  }
  if (isFnToolNode(node)) {
    const isTool = isToolNode(node);
    const chip = document.createElement("span");
    chip.className = "n-chip" + (node.running ? " on" : "");
    chip.textContent = isTool ? I18n.t("工具") : I18n.t("函数");
    chip.title = isTool
      ? I18n.t("工具节点：Agent 可调用 · toolConfig 参数即端子（输入 0=控制 · 输出末位=控制）")
      : I18n.t("函数节点：JS 计算 · 入参对象 input → 返回值（输入 0=控制 · 输出末位=控制）");
    head.appendChild(chip);
    /* 「AI 调用」设定（模型 / 预设 / 思考强度）：与开发节点头部同款小按钮、同一弹层
       （renderer/app-aicall.js）。选中的模型 = 本节点需要借助 AI 时用的模型；工具节点
       下发给内部子图的 AI 节点（内部自己选过的不动），函数节点给 jscode 的 mtnode.ai。 */
    if (typeof aiCallButtonEl === "function") head.appendChild(aiCallButtonEl(node));
    /* 「图像后端」设定（函数节点专属 · 与「AI 调用」并列的第二格）：jscode 里的
       await mtnode.image(...) 用它出图 / 图生图（renderer/app-aicall.js 的 imgBackend*）。
       工具节点不显示 —— 它自己不出图，内部子图要出图直接放图像节点即可。 */
    if (!isTool && typeof imgBackendButtonEl === "function")
      head.appendChild(imgBackendButtonEl(node));
    /* 「设置」入口：与 ▶/✕ 同一口径的头部按钮，点开跳窗（名称 / 描述 / 增删参数 = 增删端子）。 */
    {
      const sDef = nodeSettingsFormFor(node);
      const gTitle =
        (sDef && typeof sDef.gearTitle === "function"
          ? String(sDef.gearTitle(node) || "")
          : "") +
        " · " +
        I18n.t("点击打开设置窗口");
      head.appendChild(
        nodeSettingsGearButton(node, {
          label:
            sDef && typeof sDef.gearLabel === "function"
              ? String(sDef.gearLabel(node))
              : "⚙",
          title: gTitle,
        }),
      );
    }
    /* 「试跑」按钮（仅工具节点）：独立对话框用自定义入参跑一次内部子图；
       函数节点不再有测试台 —— 它直接 ▶ 运行，结果看输出端子 / 预览 / 下游。
       只读口径：不写节点自身输出、不级联下游、不进撤销历史。 */
    if (isTool) {
      const testBtn = document.createElement("button");
      testBtn.className = "n-play n-api-toggle";
      testBtn.textContent = I18n.t("测试");
      testBtn.title = I18n.t("测试（用自定义入参试跑内部子图 · 仅测试用，不参与画布运行）");
      testBtn.onclick = (ev) => {
        ev.stopPropagation();
        openNodeTestDialog(node);
      };
      head.appendChild(testBtn);
    }
    appendNodePlayBtns(
      head,
      node,
      isTool ? "运行工具（引擎按 tool 契约执行）" : "运行函数：执行 JS 代码",
      { stopTitle: "停止运行（立即中止）" },
    );
  }
  if (node.kind === "control") {
    const mkAct = (action, label, title) => {
      const b = document.createElement("button");
      b.className =
        "n-play n-ctrl-toggle" + (node.ctrlAction === action ? " on" : "");
      b.textContent = I18n.t(label);
      b.title = I18n.t(title);
      b.onclick = (ev) => {
        ev.stopPropagation();
        if (node.ctrlAction === action) return;
        pushHistory();
        node.ctrlAction = action;
        scheduleSave();
        renderCanvas();
      };
      return b;
    };
    head.appendChild(
      mkAct(
        "clear",
        "清空",
        "设为清空：点击 ▶ 清空所有已连接节点的输出",
      ),
    );
    head.appendChild(
      mkAct(
        "run",
        "执行",
        "设为执行：点击 ▶ 运行已连接节点（有依赖先上游，并行同时跑）",
      ),
    );
    const fillBtn = document.createElement("button");
    fillBtn.className =
      "n-play n-ctrl-toggle" + (node.ctrlFillOnly ? " on" : "");
    fillBtn.textContent = I18n.t("补");
    fillBtn.title = node.ctrlFillOnly
      ? I18n.t("补缺：开 · 仅执行尚无输出的节点（再点关闭）")
      : I18n.t("补缺：关 · 点击开启后仅执行尚无输出的节点，避免重复跑已有结果");
    fillBtn.onclick = (ev) => {
      ev.stopPropagation();
      pushHistory();
      node.ctrlFillOnly = !node.ctrlFillOnly;
      scheduleSave();
      renderCanvas();
    };
    head.appendChild(fillBtn);
    /* ▶ + ■ 那一对键：与其它节点同一只实现（排队中同样给 ■）；
       控制节点起跑 / 停止走自己的 playControlNode / stopControlNode */
    appendNodePlayBtns(
      head,
      node,
      node.ctrlAction === "clear"
        ? "运行：清空所有已连接节点的输出"
        : node.ctrlFillOnly
          ? "运行：仅补跑尚无输出的已连接节点"
          : "运行：执行已连接节点（有依赖先上游，并行同时跑）",
      {
        stopTitle: "停止运行（立即中止模型请求）",
        playFn: () => playControlNode(node),
        stopFn: () => stopControlNode(node),
      },
    );
  }
  if (node.kind === "judge") {
    const chip = document.createElement("span");
    chip.className = "n-chip" + (node.judgeResult ? " on" : "");
    chip.textContent =
      node.judgeResult === "yes"
        ? I18n.t("是")
        : node.judgeResult === "no"
          ? I18n.t("否")
          : I18n.t("判断");
    chip.title = I18n.t("用模型判断目标是否达成，是/否走不同控制路径");
    head.appendChild(chip);
    /* ▶ + ■ 那一对键：与其它节点同一只实现（排队中同样给 ■）；
       判断节点起跑走自己的 playJudgeNode */
    appendNodePlayBtns(head, node, "运行判断：由模型裁决是 / 否", {
      stopTitle: "停止运行",
      playFn: () => playJudgeNode(node),
    });
  }
  /* 质检节点（五种同构）：判定徽标 + ▶（走 app-qa.js 的执行体；门禁与审批卡都在那边） */
  if (typeof isQaKindNode === "function" && isQaKindNode(node)) {
    const chip = document.createElement("span");
    const v = String(node.qaVerdict || (node.qa && node.qa.verdict) || "");
    chip.className =
      "n-chip" + (v === "pass" ? " on" : "") + (v === "fail" || v === "blocked" ? " fail" : "");
    chip.textContent =
      v === "pass"
        ? I18n.t("通过")
        : v === "fail"
          ? I18n.t("未过")
          : v === "blocked"
            ? I18n.t("需干涉")
            : I18n.t("质检");
    const meta = typeof qaKindMeta === "function" ? qaKindMeta(node) : null;
    chip.title = I18n.t(
      "按 JSON 评分标准打分（每维 0–100 · 加权成总分）+ 自动过关：通过走输出 1，未过走输出 2",
    ) + (meta ? "\n" + I18n.t("被检对象：") + meta.content : "");
    head.appendChild(chip);
    appendNodePlayBtns(head, node, "运行质检：按评分标准取证 → 打分 → 通过 / 未过", {
      stopTitle: "停止质检",
      playFn: () => playQaNode(node),
    });
  }
  /* 素材节点：头部一颗「素材」徽标（未绑定 / 失联时一眼看得出来）＋ ⚙ 设置入口。
     素材的设置对着素材库改（显示名 / 描述 / 内容条目），不是画布字段表单，
     所以刻意不走 NODE_SETTINGS_FORMS 那套跳窗框架，避免两套设置口径。 */
  if (node.kind === "asset") {
    const aBound = String(node.assetId || "").trim();
    const aLost = !!aBound && typeof assetNodeIsLost === "function" && assetNodeIsLost(node);
    const chip = document.createElement("span");
    chip.className =
      "n-chip" + (aBound && !aLost ? " on" : "") + (aLost ? " fail" : "");
    chip.textContent = aLost ? I18n.t("失联") : I18n.t("素材");
    chip.title = !aBound
      ? I18n.t("还没有绑定素材：在下方点「绑定…」或「上传…」")
      : aLost
        ? I18n.t("素材失联：素材库里找不到它了（端子与连线仍按原样保留）")
        : I18n.t("素材：") +
          (node.assetName || "") +
          "\n" +
          I18n.t("库内路径：") +
          (node.assetRel || "") +
          "\n" +
          I18n.t("内容条目：") +
          assetItems(node).length;
    head.appendChild(chip);
    const g = document.createElement("button");
    g.type = "button";
    g.className = "n-play n-api-toggle n-settings-btn";
    g.textContent = "⚙";
    g.title = I18n.t(
      "设置（显示名称 / 描述 / 内容条目 · 改的就是素材库里那一份）",
    );
    g.onclick = (ev) => {
      ev.stopPropagation();
      if (typeof assetNodeOpenSettings === "function")
        assetNodeOpenSettings(node);
      else toast(I18n.t("素材库界面未就绪（app-assets.js）"), "warn");
    };
    head.appendChild(g);
  }
  /* 统一「设置」入口：登记过设置表单的 kind 才亮 ⚙（设置一律走跳窗，body 只留摘要行）。 */
  {
    const sDef = nodeSettingsFormVisible(node);
    if (sDef && sDef.headerEntry !== false) {
      let gTitle = "";
      if (typeof sDef.gearTitle === "function") {
        try {
          gTitle = String(sDef.gearTitle(node) || "");
        } catch (_) {
          gTitle = "";
        }
      }
      head.appendChild(
        nodeSettingsGearButton(node, {
          label: sDef.gearLabel ? String(sDef.gearLabel(node)) : "⚙",
          title: gTitle
            ? gTitle + " · " + I18n.t("点击打开设置窗口")
            : undefined,
        }),
      );
    }
  }
  if (node.kind === "global") {
    const tagBtn = document.createElement("button");
    tagBtn.type = "button";
    const filterOn = normalizeGlobalTagFilter(node).length > 0;
    tagBtn.className = "n-play n-tag-btn" + (filterOn ? " on" : "");
    tagBtn.textContent = "Tag";
    tagBtn.title = filterOn
      ? I18n.t("Tag 筛选已开 · 点击管理标签")
      : I18n.t("管理 Tag：勾选筛选连入显示，并为连入节点打标");
    tagBtn.onclick = (ev) => {
      ev.stopPropagation();
      openGlobalTagDialog(node);
    };
    head.appendChild(tagBtn);
  }
  /* 工具构建入口（头部）：🔧 按钮 + 状态徽标（构建中 / 绿灯 / 失败）。只在该处理节点
     有「吃不下的入线文件」或已有构建记录时出现（toolBuildEntryVisible）。 */
  {
    const tbChip = toolBuildStatusChipEl(node);
    if (tbChip) head.appendChild(tbChip);
    const tbBtn = toolBuildEntryButtonEl(node);
    if (tbBtn) head.appendChild(tbBtn);
  }
  /* 表单节点（input_form）：折叠 / 展开 / 刷新三颗小 icon 挂在头部菜单栏 ——
     与其他节点的小按钮同一口径，body 里不再放这三颗按钮（实现见 app-input-form.js 的 headButtons）。 */
  if (node.kind === "input_form" && window.IF && typeof window.IF.headButtons === "function") {
    let ifBtns = [];
    try {
      ifBtns = window.IF.headButtons(node) || [];
    } catch (_) {
      ifBtns = [];
    }
    for (const b of ifBtns) if (b) head.appendChild(b);
  }
  /* 重型模型节点运行计时器（mm:ss）：紧贴 ▶/■ 右侧，开始执行起计、结束/停止后停表 */
  if (typeof appendMediaRunTimerBadge === "function") {
    appendMediaRunTimerBadge(head, node);
  }
  /* 节点「?」说明按钮（自包含模块 renderer/app-nodehelp.js）：
     每个节点头部固定一颗，点击弹出最简语言的说明小窗；设置里可隐藏（默认打开）。
     放在 ✕ 删除键左边：位置全节点一致、最好找，也不会误点删除。 */
  if (typeof window.nodeHelpButtonEl === "function") {
    const hb = window.nodeHelpButtonEl(node);
    if (hb) head.appendChild(hb);
  }
  const del = document.createElement("button");
  del.className = "n-play n-del";
  del.textContent = "✕";
  del.title = I18n.t("删除节点（Delete）");
  del.onclick = (ev) => {
    ev.stopPropagation();
    deleteNode(node.id);
  };
  head.appendChild(del);
  /* 「参数」端子已接线：卡片上打一枚标识（只有接了参数线才出现；
     判定与键摘要都在 app-node-params.js 的 NParam.cardChip）。 */
  if (typeof NParam === "object" && NParam && typeof NParam.cardChip === "function") {
    const npc = NParam.cardChip(node);
    if (npc) head.appendChild(npc);
  }
  el.appendChild(head);

  const body = document.createElement("div");
  body.className = "n-body";
  buildBody(node, body);
  appendToolBuildBody(node, body);
  enhanceNodeTextareas(body, node);
  if (
    typeof window !== "undefined" &&
    window.MTBatch &&
    typeof window.MTBatch.isLegacyBatchNode === "function" &&
    window.MTBatch.isLegacyBatchNode(node) &&
    window.MTBatchUI &&
    typeof window.MTBatchUI.appendLegacyBatchBanner === "function"
  ) {
    window.MTBatchUI.appendLegacyBatchBanner(node, body);
  }
  /* buildBody 可能因 OUTPUT 加宽 node.w，同步到 DOM（节点层展开态用 expandW/H） */
  {
    const sz =
      node.kind === "super" ? superDisplaySize(node) : { w: node.w, h: node.h };
    _applyNodeBox(el, null, null, sz.w, sz.h);
  }
  el.appendChild(body);

  /* 展开节点层：不创建外侧端子，只保留舞台内侧桥接/汇流端子 */
  if (!superIsOpenShell(node)) {
  const ic = inputCount(node);
  /* 端子数为 0 的那一侧不画接线排分割线：建元素时先按当前端子数盖章，
     之后端子数变化由 refreshPorts 复算同一份口径 */
  syncPortSideClasses(el, node);
  /* 函数 / 工具节点：输入 0 = 控制入（固定）+ 各输入参数；输出 0..n-1 = 输出参数 + 末位控制出 */
  const isFnTNode = isFnToolNode(node);
  /* 素材节点：端子 = 素材库内容条目（第 i 入 ↔ 第 i 出）· 无控制端子。
     端子标题与类型一律从 assetItems(node) 取，与引擎取数同一份口径。 */
  const isANode = isAssetNode(node);
  const aItems = isANode ? assetItems(node) : null;
  for (let i = 0; i < ic; i++) {
    const p = document.createElement("div");
    /* 空闲（变暗）与否一律问 inPortIsSpare：**所有节点**都逐号看这条端子上挂没挂线。 */
    const spare = inPortIsSpare(node, i);
    /* 控制端子判定走共享真源 inPortIsControl（app.js）：与接线校验 / 落点同一份归类，
       画布上涂成 .ctrl 的那颗就是「只能接控制线」的那颗。 */
    const ctrlIn = inPortIsControl(node, i);

    /* 端子数据类型（工具 / 函数节点的数据端子 · 素材节点的条目端子才声明）：
       图像单独一色（复用 .img），音频 / 视频各一色（.aud / .vid），不再与文本同色 */
    const inKind = isFnTNode
      ? fnToolPortKind(node, "in", i)
      : isANode
        ? aItems[i].type
        : null;
    /* 工具 / 函数节点的控制入固定在 0 号端子（fnToolPortKind 对控制口返回 null） */
    const fnOnlyCtrl = isFnTNode && i === 0;
    p.className =
      "port in" +
      (spare ? " spare" : "") +
      (ctrlIn ? " ctrl" : "") +
      (inKind === "image"
        ? " img"
        : inKind === "audio"
          ? " aud"
          : inKind === "video"
            ? " vid"
            : "");
    p.dataset.node = node.id;
    p.dataset.idx = String(i);
    /* 选了角色预设：端口 1 / 2（参考音频 / 参考文稿）不参与合成 —— 只隐藏视觉，
       端子号与已连线原样保留（合成时由 breezeResolveRef 的预设分支忽略）。 */
    if (node.kind === "breeze_gen" && breezePresetIdOf(node) && (i === 1 || i === 2)) {
      p.classList.add("port-preset-hidden");
      p.style.display = "none";
    }
    const linkedIn = portLinkedNodes(node, "in", i);
    /* 已挂线的端子加 .linked：样式把空槽画成「被插头插到底」的插芯（css/canvas.css）。
       判据就是上面那份 portLinkedNodes（与 tooltip / 切断同一口径），只加视觉状态，
       不动几何与命中区；落线 / 断线都走 renderCanvas 全量重绘，状态自然刷新。 */
    if (linkedIn.length) p.classList.add("linked");
    /* 数组（批量）入参端子：徽标带「当前挂几条线」（如 参考图 ×3），tooltip 说清 JS 里拿到数组 */
    const fnInParam =
      isFnTNode && i > 0
        ? fnToolParamList(node, "in")[i - 1] || null
        : null;
    const fnInIsArr = !!(fnInParam && fnBrowseParamIsArray(fnInParam));
    const fnInWires = fnInIsArr ? fnToolInPortWireCount(node, i) : 0;
    /* 数组式固定端子（flux3klein_gen 参考图口）：同一颗端子挂多张图 → 徽标带「×N」 */
    const multiInWires =
      typeof inPortAcceptsManyWires === "function" && inPortAcceptsManyWires(node, i)
        ? inPortWireCount(node, i)
        : 0;
    let inTitle =
      I18n.t("输入端子 ") +
      (i + 1) +
      (spare
        ? /* 固定端子逐号空闲；动态端子节点末尾那颗才是「连接后自动新增」，
             中间的空洞（端子号不连续）连上就是注入这颗 */
          hasFixedInPorts(node) || i < ic - 1
          ? I18n.t("（空闲：这条端子还没接线，连上即注入该端子）")
          : I18n.t("（空闲，连接后自动新增一个）")
        : "");
    if (isFnTNode) {
      const pl = fnToolParamList(node, "in");
      inTitle =
        i === 0
          ? I18n.t("控制输入（触发生成 / 运行）")
          : I18n.t("输入参数 ") +
            ((pl[i - 1] && pl[i - 1].name) || i) +
            (fnToolPortKindLabel(inKind)) +
            (fnInIsArr
              ? I18n.t(
                  " · 数组端子：JS 里拿到数组 · 当前挂 {n} 条线（可接多条）",
                  { n: fnInWires },
                )
              : "");
    } else if (isANode) {
      /* 素材节点：端子标题 = 内容条目标题（一眼看得懂这条线喂的是哪份内容） */
      const it = aItems[i];
      inTitle =
        I18n.t("内容端子「") +
        it.title +
        "」（" +
        assetItemTypeLabel(it.type) +
        I18n.t("）· 与同名输出端子一一对应 · 连入即同步到该条目");
    } else if (node.kind === "input_form")
      inTitle = I18n.t(
        "引用输入（连入即复制一份进本表单并断开连线 · 上游后续变化不再影响本表单）",
      );
    else if (node.kind === "gate")
      inTitle = I18n.t("闸门输入 ") + (i + 1) + I18n.t("（需全部到达）");
    else if (node.kind === "mutex")
      inTitle = I18n.t("互斥输入 ") + (i + 1);
    else if (node.kind === "task")
      inTitle = I18n.t("控制输入（激活内部起点）");
    else if (node.kind === "suno_gen")
      inTitle =
        i === 0
          ? I18n.t("歌词（Lyrics · 连线后节点内歌词框显示上游内容并变灰只读）")
          : i === 1
            ? I18n.t("风格（Styles · 连线后节点内风格框显示上游内容并变灰只读）")
            : i === 2
              ? I18n.t("排除风格（Exclude Styles · 连线后节点内对应框变灰只读）")
              : i === 3
                ? I18n.t("曲名（Title · 连线后节点内对应框变灰只读）")
                : I18n.t("控制输入（触发生成）");
    else if (node.kind === "yue_gen")
      inTitle =
        i === 0
          ? I18n.t("风格提示词（曲风 / 人声 / 乐器 / 情绪）")
          : i === 1
            ? I18n.t("歌词（可选：不接 / 留空则按纯器乐 [instrumental] 生成 · 含 [Verse]/[Chorus] 等结构标签）")
            : i === 2
              ? I18n.t("ABC 谱（可选：手工谱面，留空则由模型生成）")
              : I18n.t("控制输入（触发生成）");
    else if (node.kind === "breeze_gen")
      /* Breeze 语音（端口口径 = app.js 的 IN_PORT_DATA_KINDS.breeze_gen）：
         0 待合成文本 · 1 参考音频 · 2 参考文稿 · 3 指令 · 4 控制输入 */
      inTitle =
        i === 0
          ? I18n.t("待合成文本（语音内容 · 端子为空时才用设置里的音色）")
          : i === 1
            ? I18n.t("参考音频（音色克隆用 · 与参考文稿成对）")
            : i === 2
              ? I18n.t("参考文稿（与参考音频逐字对齐）")
              : i === 3
                ? I18n.t("指令（风格 / 情绪 / 语速等要求）")
                : I18n.t("控制输入（触发生成）");
    else if (node.kind === "audio_spectrum")
      /* MT 音频频谱分析（端口口径 = app.js 的 IN_PORT_DATA_KINDS.audio_spectrum）：
         只有 0 号一颗数据端子，音频与视频都接这里，视频只取音轨。
         端子名按用户口径就叫「音频」（细节在节点指南与 ⚙ 里，不塞进端子标题）。 */
      inTitle = I18n.t("音频");
    else if (
      node.kind === "flux3klein_gen" ||
      node.kind === "qwenimage_gen" ||
      node.kind === "krea2_gen" ||
      node.kind === "mossimage_gen"
    ) {
      if (
        typeof isCustomComfyNode === "function" &&
        isCustomComfyNode(node) &&
        typeof comfyCustomInputMeta === "function"
      ) {
        const cm = comfyCustomInputMeta(node, i);
        inTitle = !cm
          ? I18n.t("输入端子 ") + (i + 1)
          : cm.kind === "control"
            ? I18n.t("控制输入（触发生成）")
            : String(cm.label || cm.key) + (cm.multiWire ? I18n.t("（可接多张图像）") : "");
      } else {
        inTitle =
          i === 0
            ? I18n.t("提示词（要画成什么 · 可接文本节点）")
            : i === 1
              ? I18n.t(
                  node.kind === "krea2_gen"
                    ? "参考图（Style Reference · 可接 1~3 张图像）"
                    : node.kind === "mossimage_gen"
                      ? "参考图（指令编辑用 · 可接 1~3 张图像）"
                      : "参考图（编辑用 · 可接多张图像，最多 10 张）",
                )
              : I18n.t("控制输入（触发生成）");
      }
    }
    else if (node.kind === "image_upscale")
      inTitle =
        i === 0
          ? I18n.t("源图像（输入单张需要超分的图片）")
          : I18n.t("控制输入（触发超分）");
    else if (node.kind === "soulxflashhead_gen")
      /* SoulX-FlashHead Lite（端口口径 = app.js 的 IN_PORT_DATA_KINDS.soulxflashhead_gen）：
         0 人物图 · 1 语音 · 2 控制输入 */
      inTitle =
        i === 0
          ? I18n.t("人物图（要开口的形象 · 可接图像节点）")
          : i === 1
            ? I18n.t("语音（要驱动的说话内容 · 任意音频，自动转 16k 单声道）")
            : I18n.t("控制输入（触发生成）");
    else if (node.kind === "infinitetalk_gen") {
      if (
        typeof isCustomComfyNode === "function" &&
        isCustomComfyNode(node) &&
        typeof comfyCustomInputMeta === "function"
      ) {
        const cm = comfyCustomInputMeta(node, i);
        inTitle = !cm
          ? I18n.t("输入端子 ") + (i + 1)
          : cm.kind === "control"
            ? I18n.t("控制输入（触发生成）")
            : String(cm.label || cm.key) + (cm.multiWire ? I18n.t("（可接多张图像）") : "");
      } else {
        inTitle =
          i === 0
            ? I18n.t("人物图（I2V 参考形象 · 可接图像节点）")
            : i === 1
              ? I18n.t("语音（要驱动的说话内容 · 任意音频，自动转 16k 单声道）")
              : i === 2
                ? I18n.t("源视频（接了就走 V2V：构图跟源视频，按所选画幅缩放）")
                : i === 3
                  ? I18n.t("提示词（可空 · 空则用设置里的提示词）")
                  : I18n.t("控制输入（触发生成）");
      }
    }
    else if (node.kind === "net_send")
      inTitle = i === 0 ? I18n.t("信息输入（要发送的文本）") : I18n.t("控制输入（触发发送）");
    else if (node.kind === "video_gen") {
      if (i === videoGenControlPort(node)) {
        inTitle = I18n.t("控制输入（触发生成）");
      } else {
        const meta = videoGenPortMeta(node, i);
        if (!meta) inTitle = I18n.t("输入端子 ") + (i + 1);
        else if (typeof isCustomVideoGen === "function" && isCustomVideoGen(node)) {
          inTitle = String((meta.param && meta.param.label) || meta.label || "");
        } else if (meta.kind === "text")
          inTitle =
            meta.param && meta.param.label
              ? String(meta.param.label)
              : I18n.t("提示词");
        else if (meta.kind === "image") {
          inTitle =
            meta.key === "first"
              ? I18n.t("首帧图像")
              : meta.key === "last"
                ? I18n.t("末帧图像")
                : I18n.t("参考图像 ") + meta.label;
        } else if (meta.kind === "video")
          inTitle =
            meta.key === "chain"
              ? I18n.t("上一段视频（取其末尾若干帧做段间引导）")
              : I18n.t("参考视频路径 ") + meta.label;
        else inTitle = I18n.t("参考音频路径 ") + meta.label;
      }
    } else if (isVideoPostKind(node)) {
      /* 视频超分 / 补帧：0=控制 · 1=源视频 · 2+=可选素材 */
      if (i === 0) inTitle = I18n.t("控制输入（触发后处理）");
      else if (i === 1) inTitle = I18n.t("源视频（待处理的视频）");
      else inTitle = I18n.t("可选素材 ") + (i - 1);
    } else if (node.kind === "remotion") {
      /* 无差别端子：不预设角色（描述已改成节点内字段），控制口按连线反推 */
      inTitle = inPortIsControl(node, i)
        ? I18n.t("控制输入（触发渲染）")
        : I18n.t("输入（视频 / 图片 → 主素材 · 音频 → 语音 · 文本 → 台词）");
    }
    /* 节点层：起了名就把「名字（输入3）」写在提示最前面（与徽标同一份真源） */
    if (node.kind === "super") inTitle = superPortTitleWithName(node, "in", i, inTitle);
    p.title = linkedIn.length ? inTitle : inTitle;
    p.style.top = inPortY(node, i, ic) - PORT_R + "px";
    p.style.left = (PORT_OFF - PORT_R) + "px";
    /* 端子标签：**每一个输入端子都有**（需求：输入标签落在端子左侧）——正文口径
       全走 portBadgeText（语义名优先，没名字写「输入N」），不再按节点 kind 列白名单。
       控制 / 函数 / 素材 / 交付 / 视频这些分支原先各自拼一份名字，现已全部收进那一个函数。 */
    {
      const pb = portBadgeText(node, "in", i, {
        fnTool: isFnTNode,
        asset: isANode,
        /* 控制端口按**端子号**判：inPortKindOf 对控制类节点会把每一颗端子都说成 control，
           拿它当名字判据会把闸门 / 互斥 / 判断的入线口一律写成「控制」。 */
        ctrlIsPort: fnOnlyCtrl
          ? i === 0
          : !isANode && inPortKindOf(node, i) === "control",
      });
      const badge = document.createElement("span");
      badge.className = "port-badge" + (pb.zh ? " zh-label" : "");
      setPortBadgeName(badge, pb.badge);
      /* 数组式固定端子：同一颗端子挂了多条数据线 → 徽标尾部标「×N」（当前张数） */
      if (!fnInIsArr && multiInWires > 1) {
        const cnt = document.createElement("span");
        cnt.className = "port-badge-count";
        cnt.style.cssText = "margin-left:4px;opacity:.85";
        cnt.textContent = "×" + multiInWires;
        cnt.title = I18n.t("参考图") + " ×" + multiInWires;
        badge.appendChild(cnt);
      }
      if (fnInIsArr) {
        /* 数组端子徽标：参数名 + 一条线一个槽（渐进槽位端子组，如 参考图[1][2][3]＋）。
           引擎仍按「同一个端子号收多条数据线」取数（JS 拿到数组）——这里只改视觉：
           挂几条线就亮几个槽点，末尾留一个可接新线的空槽；点空槽 = 再拖一条进本端子。 */
        const slots = document.createElement("span");
        slots.className = "fn-arr-slots";
        slots.style.cssText =
          "display:inline-flex;gap:2px;margin-left:4px;align-items:center;vertical-align:middle";
        for (let s = 0; s < fnInWires; s++) {
          const dot = document.createElement("span");
          dot.className = "fn-arr-slot-dot";
          /* 每条已挂数据线一个槽：悬停/右键可单独断开这一条（stopPropagation，
             不触发端口级的「断全部」）。来源标题能取到就点名。 */
          let srcTitle = "";
          const w0 = fnToolInPortWireAt(node, i, s);
          if (w0) {
            const src0 = nodeById(w0.from);
            if (src0) srcTitle = String(src0.title || "");
          }
          dot.title =
            I18n.t("第 {n} 条输入", { n: s + 1 }) +
            (srcTitle ? I18n.t(" · 来源：") + srcTitle : "") +
            I18n.t("（右键断开这一条）");
          dot.addEventListener("contextmenu", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            pushHistory();
            if (fnToolInPortWireRemoveAt(node, i, s)) {
              clearDownstream(node.id);
              scheduleSave(true);
              renderCanvas();
              renderStatus();
              toast(I18n.t("已断开该槽位对应的数据线"), "ok");
            } else {
              toast(I18n.t("该槽位没有连线"), "warn");
            }
          });
          dot.addEventListener("mousedown", (ev) => {
            ev.stopPropagation();
            /* 右键 = 只切这一槽（contextmenu 那一条），绝不起拖线 */
            if (ev.button === 2) return;
            ev.preventDefault();
            hidePortTip();
            startWireDrag(node.id, ev, i, { fromInput: true });
          });
          slots.appendChild(dot);
        }
        const add = document.createElement("span");
        add.className = "fn-arr-slot-add";
        add.title = I18n.t("空槽：再拖一条数据线进本端子（可无限接）");
        add.addEventListener("mousedown", (ev) => {
          ev.stopPropagation();
          if (ev.button === 2) return;
          ev.preventDefault();
          hidePortTip();
          startWireDrag(node.id, ev, i, { fromInput: true });
        });
        slots.appendChild(add);
        badge.appendChild(slots);
      }
      p.appendChild(badge);
    }
    bindPortTip(p, node, "in", i);
    p.addEventListener("mousedown", (ev) => {
      ev.stopPropagation();
      /* 右键 = 切断这根端子上的连线（唯一入口见 app.js 的 PORT-CUT 段）。
         这里**不能**再 preventDefault：先起拖线再被右键切断，松手那头还会走 mouseup 的
         wire 分支（误连 / 误弹「新建节点」菜单），用户看到的就是「切不断」。 */
      if (ev.button === 2) {
        hidePortTip();
        return;
      }
      ev.preventDefault();
      hidePortTip();
      /* 允许从输入端反向拖线到输出端：线仍存为 输出端 → 本输入端 */
      startWireDrag(node.id, ev, i, { fromInput: true });
    });
    el.appendChild(p);
  }
  /* 「参数」端子：输入端最末位多一颗独立端子（端子号 = 哨兵值 PARAM_IN_INDEX）。 */
  if (typeof NParam === "object" && NParam && typeof NParam.eligible === "function" && NParam.eligible(node)) {
    const npWires = NParam.paramWires(node);
    const isArmed = typeof NParam.isPortArmed === "function" && NParam.isPortArmed(node.id);
    const pp = document.createElement("div");
    pp.className =
      "port in np-port" +
      (npWires.length ? " linked" : " spare") +
      (isArmed ? " np-armed" : "");
    pp.dataset.node = node.id;
    pp.dataset.idx = String(PARAM_IN_INDEX);
    pp.title = isArmed
      ? I18n.t("参数端子已高亮：再次点击在左侧生成参数表单节点（按 Esc 或点空白处取消）")
      : I18n.t("参数端子：接 JSON 覆写本节点配置（运行期生效，不改画布值；路径支持相对路径）") +
        (npWires.length ? I18n.t(" · 已接 ") + npWires.length : "");
    pp.style.top =
      (typeof NParam.portY === "function" ? NParam.portY(node) : inPortY(node, ic, ic)) - PORT_R + "px";
    pp.style.left = (PORT_OFF - PORT_R) + "px";
    {
      const pb = document.createElement("span");
      pb.className = "port-badge np-port-badge";
      setPortBadgeName(pb, I18n.t("参数"));
      pp.appendChild(pb);
    }
    pp.addEventListener("mousedown", (ev) => {
      ev.stopPropagation();
      if (ev.button === 2) {
        hidePortTip();
        return;
      }
      ev.preventDefault();
      hidePortTip();
      startWireDrag(node.id, ev, PARAM_IN_INDEX, { fromInput: true });
    });
    el.appendChild(pp);
  }
  /* 「组」输入端子（本次需求）：智能节点专用（agent_task / proc_text 智能模式），
     端子号 = 哨兵值 GROUP_IN_INDEX，位置排在参数端子之后（groupInPortY 与连线几何同源）。
     它只吃画布组框标题栏 □ 拖出来的组线 —— 判据在 app.js 的 isGroupWire / connectGroup。 */
  if (typeof isSmartGroupPortNode === "function" && isSmartGroupPortNode(node)) {
    /* 组线不在 wiresTo 里（那不是数据线），这里直接读线上表 */
    const gWires = S.wf.wires.filter(
      (w) => w.to === node.id && isGroupWire(w),
    );
    const gp = document.createElement("div");
    gp.className =
      "port in grp-port" + (gWires.length ? " linked" : " spare");
    gp.dataset.node = node.id;
    gp.dataset.idx = String(GROUP_IN_INDEX);
    gp.title =
      I18n.t(
        "组输入端子：把画布组上的 □ 拖到这里，本节点就能拿到组内所有节点的清单（要正文时按 id 取）",
      ) + (gWires.length ? I18n.t(" · 已接 ") + gWires.length : "");
    gp.style.top = groupInPortY(node) - PORT_R + "px";
    gp.style.left = PORT_OFF - PORT_R + "px";
    {
      const pb = document.createElement("span");
      pb.className = "port-badge grp-port-badge";
      setPortBadgeName(pb, I18n.t("组"));
      gp.appendChild(pb);
    }
    gp.addEventListener("mousedown", (ev) => {
      ev.stopPropagation();
      if (ev.button === 2) return;
      ev.preventDefault();
      hidePortTip();
    });
    gp.addEventListener("contextmenu", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const n = S.wf.wires.filter((w) => w.to === node.id && isGroupWire(w)).length;
      if (!n) {
        toast(I18n.t("该端子没有组线"), "warn");
        return;
      }
      pushHistory();
      removeGroupWiresFromNode(node.id);
      renderCanvas();
      scheduleSave(true);
      toast(I18n.t("已断开组线"), "ok");
    });
    el.appendChild(gp);
  }
  const oc = outputCount(node);
  for (let oi = 0; oi < oc; oi++) {
    const p = document.createElement("div");
    let outCls = "port out";
    const outDataN = isFnTNode ? fnToolParamList(node, "out").length : 0;
    /* 端子数据类型（工具 / 函数节点的数据端子 · 素材节点的条目端子 · 保存节点的 */
    const outKind = isFnTNode
      ? fnToolPortKind(node, "out", oi)
      : isANode
        ? aItems[oi].type
        : typeof isSaveNode === "function" &&
            isSaveNode(node) &&
            typeof saveMediaKind === "function"
          ? saveMediaKind(node)
          : null;
    /* 输出端子是不是「控制端子」：**一个判据**同时喂给端子配色（.ctrl）与端子标签，
       避免「涂成控制色、标签却写内容」这类错位（工具末位控制出走同一个问法）。 */
    const outIsCtrl =
      isControlKind(node) ||
      nodeEmitsControlOnPort(node, oi) ||
      (node.kind === "super" && superOutPortIsControl(node, oi));
    if (isFnTNode) {
      if (oi >= outDataN) outCls += " ctrl";
      else if (outKind === "image") outCls += " img";
      else if (outKind === "audio") outCls += " aud";
      else if (outKind === "video") outCls += " vid";
    } else if (isANode || (typeof isSaveNode === "function" && isSaveNode(node))) {
      if (outKind === "image") outCls += " img";
      else if (outKind === "audio") outCls += " aud";
      else if (outKind === "video") outCls += " vid";
    } else if (node.kind === "judge" || node.kind === "task")
      outCls += oi === 0 ? " yes" : " no";
    else if (
      typeof isCustomComfyNode === "function" &&
      isCustomComfyNode(node) &&
      typeof comfyCustomOutputMeta === "function"
    ) {
      const cm = comfyCustomOutputMeta(node, oi);
      if (!cm || cm.kind === "control") outCls += " ctrl";
      else if (cm.kind === "image") outCls += " img";
      else if (cm.kind === "audio") outCls += " aud";
      else if (cm.kind === "video") outCls += " vid";
    } else if (
      (node.kind === "flux3klein_gen" ||
        node.kind === "qwenimage_gen" ||
        node.kind === "krea2_gen" ||
        node.kind === "mossimage_gen" ||
        node.kind === "image_upscale") &&
      oi === 0
    )
      outCls += " img";
    else if (outIsCtrl) outCls += " ctrl";
    p.className = outCls;
    p.dataset.node = node.id;
    p.dataset.fromIndex = String(oi);
    const linkedOut = portLinkedNodes(node, "out", oi);
    /* 与输入端子同一口径：这颗输出端子上确实挂着线 → .linked（被线插入的样式） */
    if (linkedOut.length) p.classList.add("linked");
    let outTitle = "";
    if (isFnTNode) {
      const pl = fnToolParamList(node, "out");
      outTitle =
        oi < outDataN
          ? I18n.t("输出参数 ") +
            ((pl[oi] && pl[oi].name) || (oi + 1)) +
            (outKind === "image"
              ? I18n.t("（图像）")
              : I18n.t("（文本）"))
          : I18n.t("控制输出（运行完成后触发下游控制目标）");
    } else if (node.kind === "judge")
      outTitle = oi === 0 ? I18n.t("是（达成）") : I18n.t("否（未达成）");
    else if (node.kind === "task")
      outTitle =
        oi === 0
          ? I18n.t("成功（到达成功终点）")
          : I18n.t("失败（到达失败终点）");
    else if (node.kind === "sequencer")
      outTitle = I18n.t("序列输出 ") + (oi + 1);
    else if (node.kind === "splitter")
      outTitle = I18n.t("分发输出 ") + (oi + 1);
    else if (node.kind === "net_recv")
      outTitle = oi === 0 ? I18n.t("信息输出（收到的文本）") : I18n.t("控制输出（收到消息时触发）");
    else if (node.kind === "proc_video")
      outTitle =
        oi === 0
          ? I18n.t("视频输出（生成完成的视频路径）")
          : oi === 1
            ? I18n.t("尾帧图输出（return_last_frame 开启时输出末帧 PNG）")
            : I18n.t("控制输出（处理完成后触发下游控制目标）");
    else if (
      node.kind === "proc_text" ||
      node.kind === "proc_image" ||
      node.kind === "agent_task" ||
      node.kind === "moss_music" ||
      node.kind === "music_studio_gen" ||
      node.kind === "audio_stem_sep" ||
      node.kind === "audio_restore" ||
      node.kind === "audio_to_midi"
    )
      /* 处理类节点：数据口 0..N-1 = 内容（编号不变）· 末位 = 控制输出（处理完毕激活） */
      outTitle =
        typeof procNodeControlOutPort === "function" &&
        oi === procNodeControlOutPort(node)
          ? I18n.t("控制输出（处理完成后触发下游控制目标）")
          : I18n.t("输出端子（输出本节点内容）");
    else if (
      typeof isCustomComfyNode === "function" &&
      isCustomComfyNode(node) &&
      typeof comfyCustomOutputMeta === "function"
    ) {
      const cm = comfyCustomOutputMeta(node, oi);
      outTitle = !cm || cm.kind === "control"
        ? I18n.t("控制输出（生成完成后触发下游控制目标）")
        : I18n.t("输出端子：") + String(cm.label || oi);
    } else if (node.kind === "yue_gen" || node.kind === "flux3klein_gen" || node.kind === "qwenimage_gen" || node.kind === "krea2_gen" || node.kind === "mossimage_gen" || node.kind === "image_upscale" || node.kind === "video_gen" || node.kind === "infinitetalk_gen" || node.kind === "soulxflashhead_gen" || isVideoPostKind(node) || node.kind === "remotion")
      outTitle =
        oi === 0
          ? node.kind === "flux3klein_gen" || node.kind === "qwenimage_gen" || node.kind === "krea2_gen" || node.kind === "mossimage_gen" || node.kind === "image_upscale"
            ? I18n.t("输出端子（本节点生成的图像 · 可直接连图像保存 / 预览）")
            : node.kind === "infinitetalk_gen"
              ? I18n.t("输出端子（生成的数字人视频 mp4 · 可直接连保存 / 预览）")
              : node.kind === "soulxflashhead_gen"
                ? I18n.t("输出端子（生成的数字人视频 mp4 · 512×512@25fps · 可直接连保存 / 预览）")
                : I18n.t("输出端子（输出本节点内容）")
          : I18n.t("控制输出（生成完成后触发下游控制目标）");
    /* Breeze 语音（本轮修的命名 bug）：0 号出的是合成好的语音，1 号是控制出 */
    else if (node.kind === "suno_gen")
      outTitle =
        oi === 0
          ? I18n.t("音频输出（采纳后的音频文件 · 可直接连保存 / 播放）")
          : I18n.t("控制输出（生成并采纳完成后触发下游控制目标）");
    else if (node.kind === "breeze_gen")
      outTitle =
        oi === 0
          ? I18n.t("输出端子（本节点合成的语音 · 可直接连语音保存 / 播放）")
          : I18n.t("控制输出（生成完成后触发下游控制目标）");
    /* 素材节点：输出端子标题 = 内容条目标题；值按类型给（文本 → 字符串，
       图像 / 音频 / 视频 → 该条目的 file:/// URL，与 input_audio / video 同一口径） */
    else if (node.kind === "audio_spectrum")
      /* MT 音频频谱分析：0=分析结果（JSON，自带字段字典，给 Agent / 下游函数节点读）
         1=频谱图（PNG 图像值，接保存图像即落盘）· 2=控制输出。
         端子名按用户口径只写「它是什么内容」，长解释在节点指南 / ⚙ 里。 */
      outTitle =
        oi === 0
          ? I18n.t("分析结果")
          : oi === 1
            ? I18n.t("频谱图")
            : I18n.t("控制输出");
    else if (isANode)
      outTitle =
        I18n.t("输出内容「") +
        aItems[oi].title +
        "」（" +
        assetItemTypeLabel(aItems[oi].type) +
        I18n.t("）· 文本给字符串 · 图像 / 音频 / 视频给 file:/// URL");
    /* 音频 / 视频输入：输出端子固定两个 —— 0 号=音频输出 / 视频输出（这个本机文件的
       file:/// URL）· 1 号=转写输出（它的转写文字，本机 SenseVoice，没有转写时是空文本；
       值见 renderer/app-asr.js 的 asrTranscriptOutValue） */
    else if (node.kind === "input_audio" || node.kind === "input_video")
      outTitle =
        oi === 0
          ? I18n.t(
              node.kind === "input_audio"
                ? "音频输出：该文件的 URL（file:///… · 可连进媒体参考端子）"
                : "视频输出：该文件的 URL（file:///… · 可连进媒体参考端子）",
            )
          : I18n.t("转写输出：该文件的转写文字（本机 SenseVoice 识别结果 · 没有转写时是空文本）");
    /* 保存节点：唯一输出端子 = 本次保存的那份内容（保存什么就给下游什么） */
    else if (isSaveNode(node))
      outTitle = I18n.t("输出端子（本次保存的内容 · 与落盘内容一致）");
    else if (isControlKind(node))
      outTitle = I18n.t("输出端子（连接到要控制的节点）");
    else outTitle = I18n.t("输出端子（输出本节点内容）");
    /* 节点层：起了名就把「名字（输出3）」写在提示最前面（与徽标同一份真源） */
    if (node.kind === "super") outTitle = superPortTitleWithName(node, "out", oi, outTitle);
    p.title = linkedOut.length ? outTitle : outTitle;
    p.style.top = outPortY(node, oi, oc) - PORT_R + "px";
    p.style.right = (PORT_OFF - PORT_R) + "px";
    /* 端子标签：**每一个输出端子都有**（需求：输出标签落在端子右侧）——与输入侧
       共用 portBadgeText 这一个真源（有名字写名字，没名字写「输出N」）。 */
    {
      const pb = portBadgeText(node, "out", oi, {
        fnTool: isFnTNode,
        asset: isANode,
        /* 只有「端子本体就是控制口」才写「控制」：判断 / 序列 / 分发的出端子各有名字 */
        ctrlIsPort: portBadgeOutIsCtrlPort(node, oi),
      });
      const badge = document.createElement("span");
      badge.className = "port-badge" + (pb.zh ? " zh-label" : "");
      setPortBadgeName(badge, pb.badge);
      p.appendChild(badge);
    }
    bindPortTip(p, node, "out", oi);
    p.addEventListener("mousedown", (ev) => {
      ev.stopPropagation();
      /* 右键 = 切断这根端子上的连线（唯一入口见 app.js 的 PORT-CUT 段）：右键绝不起拖线，
         也不 preventDefault（原因同输入端子那一处）。 */
      if (ev.button === 2) {
        hidePortTip();
        return;
      }
      ev.preventDefault();
      hidePortTip();
      startWireDrag(node.id, ev, oi);
    });
    el.appendChild(p);
  }
  /* 节点层的「组」输出端子（本次需求）：右侧输出端子排最末一颗，形态 = 普通输出端子 */
  if (node.kind === "super") {
    const sWires = S.wf.wires.filter(
      (w) => isGroupWire(w) && String(w.sup || "") === String(node.id),
    );
    const gp = document.createElement("div");
    gp.className = "port out grp-out" + (sWires.length ? " linked" : " spare");
    gp.dataset.node = node.id;
    gp.dataset.fromIndex = String(GROUP_OUT_INDEX);
    gp.title =
      I18n.t(
        "组输出端子：按住拖到智能节点的「组」输入端子，它就能拿到本层内部所有节点的清单与结构",
      ) + (sWires.length ? I18n.t(" · 已接 ") + sWires.length : "");
    gp.style.top = groupOutPortY(node) - PORT_R + "px";
    gp.style.right = PORT_OFF - PORT_R + "px";
    {
      const pb = document.createElement("span");
      pb.className = "port-badge grp-out-badge";
      setPortBadgeName(pb, I18n.t("组"));
      gp.appendChild(pb);
    }
    gp.addEventListener("mousedown", (ev) => {
      ev.stopPropagation();
      /* 右键 = 切断这一口上的组线（与组输入端子右键同一口径） */
      if (ev.button === 2) {
        hidePortTip();
        return;
      }
      ev.preventDefault();
      hidePortTip();
      startWireDrag(node.id, ev, GROUP_OUT_INDEX);
    });
    gp.addEventListener("contextmenu", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const n = S.wf.wires.filter(
        (w) => isGroupWire(w) && String(w.sup || "") === String(node.id),
      ).length;
      if (!n) {
        toast(I18n.t("该端子没有组线"), "warn");
        return;
      }
      pushHistory();
      removeGroupWires(node.id);
      renderCanvas();
      scheduleSave(true);
      toast(I18n.t("已断开组线"), "ok");
    });
    el.appendChild(gp);
  }
  } /* !superIsOpenShell — 收起时才有外侧端子 */

  if (isDshTask(node)) {
    el.appendChild(agentPermButtonEl(node));
  }

  const rz = document.createElement("div");
  rz.className = "n-resize";
  rz.title = I18n.t("拖拽调整尺寸");
  rz.addEventListener("mousedown", (ev) => {
    ev.stopPropagation();
    ev.preventDefault();
    S.selSet = new Set([node.id]);
    S.sel = node.id;
    S.selWire = null;
    S.selGroup = null;
    refreshRelWireStates();
    S.preDragSnap = snapshotState();
    const openSuper = superIsOpenShell(node);
    const sz = node.kind === "super" ? superDisplaySize(node) : { w: node.w, h: node.h };
    const hostEl = ev.target.closest(".wf-node");
    /* 就地改选中 class（不经 renderCanvas）：必须走 setNodeSelClass，
       sel class 与浏览 / 编辑形态一起切，否则拖完尺寸会出现「已选中却还是浏览态」的节点 */
    setNodeSelClass(hostEl, node, true);
    S.drag = {
      mode: "resize",
      id: node.id,
      sx: ev.clientX,
      sy: ev.clientY,
      ow: openSuper ? sz.w : node.w,
      oh: openSuper ? sz.h : node.h,
    };
  });
  el.appendChild(rz);

  el.addEventListener("mousedown", (ev) => {
    /* 关系线待连接：点击任意节点完成连接（点自身 = 取消） */
    if (S.pendingRel && ev.button === 0) {
      ev.stopPropagation();
      ev.preventDefault();
      finishRelAtNode(node);
      return;
    }
    /* 浏览态（未选中）里那颗**只读**任务框（agent_task 预览形态的 textarea.n-text[readonly]）： */
    const roPrompt = nodeBrowseMode(node)
      ? ev.target.closest("textarea.n-text[readonly]")
      : null;
    if (
      (!roPrompt && ev.target.closest(".n-text")) ||
      ev.target.closest("input") ||
      ev.target.closest("select") ||
      ev.target.closest("button") ||
      ev.target.closest(".port") ||
      ev.target.closest(".n-resize") ||
      ev.target.closest(".sv-path") ||
      ev.target.closest(".sv-auto") ||
      ev.target.closest(".n-out") ||
      /* 音视频输入节点的播放器（.n-av-el，音频那支是方角波形预览器 .n-wave）：
         放行，否则 preventDefault 会吞掉播放 / 进度条操作，拖节点请抓头部标题栏 */
      ev.target.closest(".n-av-el") ||
      ev.target.closest(".n-wave") ||
      ev.target.closest(".bentry-title") ||
      ev.target.closest(".bentry-text") ||
      ev.target.closest(".n-title") ||
      (node.kind === "super" &&
        ev.target.closest(".super-stage") &&
        el.contains(ev.target.closest(".super-stage"))) ||
      ev.target.closest(".n-super-folder") ||
      ev.target.closest(".chat-input") ||
      ev.target.closest(".chat-input-row") ||
      ev.target.closest(".chat-list") ||
      ev.target.closest(".chat-col") ||
      ev.target.closest(".chat-bubble") ||
      ev.target.closest(".chat-think-btn") ||
      ev.target.closest(".agent-conv") ||
      ev.target.closest(".dsh-msg") ||
      ev.target.closest(".dsh-tools") ||
      ev.target.closest(".dsh-tool") ||
      ev.target.closest(".dsh-trace") ||
      ev.target.closest(".dsh-metrics-line") ||
      ev.target.closest("details") ||
      ev.target.closest("summary") ||
      ev.target.closest(".g-chips") ||
      ev.target.closest(".g-chip")
    )
      return;
    ev.stopPropagation();
    /* 阻止原生框选：拖动节点体时不产生文字选区（输入框 / 文字标注等可编辑处已在上方放行） */
    ev.preventDefault();
    /* 点选会把节点换成编辑态、并把光标送进主输入框（startNodeDrag → applyFocusFormAfterRender）。 */
    S._inNodeMouseDown = true;
    try {
      startNodeDrag(ev, node);
    } finally {
      S._inNodeMouseDown = false;
    }
  });
  el.addEventListener("contextmenu", (ev) => {
    if (
      ev.target.closest(".n-text") ||
      ev.target.closest("textarea") ||
      ev.target.closest("input") ||
      ev.target.closest("select") ||
      ev.target.closest(".bentry-text") ||
      ev.target.closest(".chat-input") ||
      ev.target.closest(".chat-list")
    )
      return;
    /* 嵌在展开节点层内：右键不弹出节点菜单（仅端子可移除连线） */
    if (nodeIsNestedInOpenSuper(node)) {
      if (ev.target.closest(".port")) return;
      ev.preventDefault();
      ev.stopPropagation();
      return;
    }
    ev.preventDefault();
    ev.stopPropagation();
    S.sel = node.id;
    if (!S.selSet) S.selSet = new Set();
    if (!ev.shiftKey && !ev.ctrlKey && !ev.metaKey) {
      S.selSet.clear();
      S.selSet.add(node.id);
    } else {
      S.selSet.add(node.id);
    }
    S.selGroup = null;
    S.selWire = null;
    renderCanvas();
    const items = [];
    if (canExplodeBatch(node)) {
      items.push(
        ctxAction(I18n.t("拆分批次"), () => explodeBatchNode(node), "split", {
          iconCls: "explode",
        }),
      );
    }
    items.push(
      ctxAction(I18n.t("复制"), () => duplicateNodes([node]), "menu_copy", {
        iconCls: "copy",
      }),
    );
    items.push(
      ctxAction(I18n.t("删除"), () => deleteNodes([node.id]), "menu_delete", {
        iconCls: "danger",
        cls: "ctx-danger",
      }),
    );
    /* 函数 / 工具节点：设置（名称 / 描述 / 参数编辑 · 参数即端子）→ 跳窗 */
    if (isFnToolNode(node)) {
      items.unshift(
        ctxAction(
          I18n.t("设置（参数 / 名称 / 描述）"),
          () => openNodeSettingsDialog(node),
          isToolNode(node) ? "tool" : "function",
          { iconCls: "proc" },
        ),
      );
    }
    /* 泛用文件节点：还没上传文件之前，允许手动指定要变成哪一种输入节点（四种本体一律
       保留，逻辑在 app.js 的 convertAnyNodeKind）。转换后就是一颗普通输入节点 —— 这里
       不再给任何「退回文件节点」的入口，那四类节点的菜单里也从来没有这条。 */
    if (node.kind === "input_any" && !inputAnyHoldsPdf(node)) {
      items.unshift({
        label: I18n.t("转换为输入节点"),
        iconKey: "folder",
        iconCls: "proc",
        submenu: (typeof INPUT_ANY_TARGETS !== "undefined"
          ? INPUT_ANY_TARGETS
          : []
        ).map((t) =>
          ctxKindItem(
            t.kind,
            I18n.t(t.label),
            () =>
              typeof convertAnyNodeKind === "function"
                ? convertAnyNodeKind(node, t.kind)
                : toast(I18n.t("文件节点逻辑未就绪（app.js）"), "warn"),
          ),
        ),
      });
    }
    /* 素材节点：绑定 / 上传 / 设置都是对着素材库的动作（实现在 app-assets.js）。
       括号里的说明按全局口径写进 label（悬停展开），失联时「重新绑定」排最前。 */
    if (node.kind === "asset") {
      const aId = String(node.assetId || "").trim();
      const aLost =
        !!aId && typeof assetNodeIsLost === "function" && assetNodeIsLost(node);
      const act = (label, fnKey) =>
        ctxAction(
          label,
          () =>
            typeof window[fnKey] === "function"
              ? window[fnKey](node)
              : toast(I18n.t("素材库界面未就绪（app-assets.js）"), "warn"),
          "folder",
          { iconCls: "proc" },
        );
      const head = [];
      if (aLost)
        head.push(
          act(
            I18n.t("重新绑定素材库…（选一个素材接上 · 连线按标题保留）"),
            "assetNodeRebind",
          ),
        );
      if (!aId)
        head.push(
          act(I18n.t("绑定素材库…（引用库里已有素材）"), "assetNodeBind"),
          act(
            I18n.t("上传…（选本机一个文件夹收进素材库并绑定）"),
            "assetNodeUpload",
          ),
        );
      if (aId && !aLost)
        head.push(
          act(
            I18n.t("设置（名称 / 描述 / 内容）"),
            "assetNodeOpenSettings",
          ),
          act(I18n.t("换绑到别的素材…（端子按标题保号）"), "assetNodeBind"),
          act(I18n.t("在文件夹中显示"), "assetNodeReveal"),
        );
      head.push(act(I18n.t("打开素材库"), "assetNodeOpenLib"));
      items.unshift(...head);
    }
    if (node.kind === "super") {
      items.unshift(
        ...(typeof runSuperLayer !== "function"
          ? []
          : [
              ctxAction(
                I18n.t("▶ 运行本层（按上游→下游依次跑完层内可执行节点）"),
                () => runSuperLayer(node),
                "execute",
                { iconCls: "exec" },
              ),
            ]),
        ctxAction(I18n.t("进入"), () => enterSuper(node), "expand"),
        ctxAction(
          superIsOpenShell(node) ? I18n.t("收起") : I18n.t("展开"),
          () => toggleSuperOpen(node),
          "expand",
        ),
        ...(devTopBlockForProjectFolder(node)
          ? [
              ctxAction(
                I18n.t("设置项目文件夹…"),
                () => promptDevProjectFolder(node),
                "folder",
              ),
            ]
          : [
              ctxAction(
                I18n.t("设置子文件夹…"),
                () => promptSuperSubFolder(node),
                "folder",
              ),
            ]),
        ctxAction(I18n.t("将选中节点移入此节点层"), () => {
          const sel = [...(S.selSet || [])]
            .map((id) => nodeById(id))
            .filter((n) => canMoveNodeIntoSuper(node, n));
          if (!sel.length) {
            toast(I18n.t("请先选中要收纳的节点"), "warn");
            return;
          }
          pushHistory();
          moveNodesIntoSuper(node, sel);
          renderCanvas();
          scheduleSave(true);
        }, "pack"),
        ctxAction(I18n.t("移出节点层"), () => {
          const sel = [...(S.selSet || [])]
            .map((id) => nodeById(id))
            .filter((n) => n && nodeParentSuperId(n) === node.id);
          if (!sel.length) {
            toast(I18n.t("请先选中内部节点"), "warn");
            return;
          }
          pushHistory();
          moveNodesOutOfSuper(sel);
          renderCanvas();
          scheduleSave(true);
        }, "unpack"),
      );
    }
    /* 开发节点：建议 / 开发 / 细化（均先弹对话框确认）+ 元素类型 */
    if (node.kind === "super" && node.dev) {
      const sessN = devSessionsOf(node).length;
      const extra = [];
      if (sessN > 0)
        extra.push(
          ctxAction(
            I18n.t("回到最近一次会话（共 ") + sessN + I18n.t(" 个）"),
            () => openBoundDevSession(node),
            "agent_task",
            { iconCls: "dev" },
          ),
        );
      items.unshift(
        ctxAction(
          I18n.t("建议（让 AI 评估下一步该实现什么…）"),
          () => suggestDevNode(node),
          "dev",
          { iconCls: "dev" },
        ),
        ctxAction(
          I18n.t("开发（填写本次开发内容…）"),
          () => developDevNode(node),
          "dev",
          { iconCls: "dev" },
        ),
        ctxAction(
          I18n.t("细化（选择深度：只展开本层 / 下钻到无法再细…）"),
          () => refineDevNode(node),
          "menu_refine",
          { iconCls: "dev" },
        ),
        ...extra,
        ctxAction(
          I18n.t("在内部新建执行节点（启动器）"),
          () => addExecNodeInsideSuper(node),
          "execute",
          { iconCls: "exec" },
        ),
        ctxAction(
          I18n.t("按关系线整理内部排版（分层 · 可撤销）"),
          () => tidyDevArchitecture(node),
          "layout",
          { iconCls: "dev" },
        ),
        {
          label: I18n.t("元素类型"),
          iconKey: "dev",
          iconCls: "dev",
          submenu: DEV_KINDS.map((k) => ({
            label:
              I18n.t(DEV_KIND_LABEL[k] || k) +
              (devKindOf(node) === k ? " ✓" : ""),
            run: () => {
              pushHistory();
              node.devKind = k;
              renderCanvas();
              scheduleSave(true);
            },
          })),
        },
      );
    }
    /* 所有节点层：工作流（本机库 / 工坊分享）与封面。
       「工作流」= 这颗壳连同它的整棵子树 —— 与「节点层」是同一个东西，不新增节点类型
       （renderer/app-workflows.js）。 */
    if (node.kind === "super") {
      items.unshift(
        ctxAction(
          I18n.t("保存到工作流库（把这颗节点层封装起来复用）"),
          () => saveWorkflowFromNode(node),
          "super",
          { iconCls: "dev" },
        ),
        ctxAction(
          I18n.t("分享到工坊（封装成工作流条目）"),
          () => shareWorkflowToWorkshop(node),
          "store",
          { iconCls: "dev" },
        ),
        ctxAction(
          typeof coverImageOf === "function" && coverImageOf(node)
            ? I18n.t("更换封面…")
            : I18n.t("设置封面…"),
          () => openCoverPop(node),
          "image",
          { iconCls: "exec" },
        ),
      );
      if (typeof coverImageOf === "function" && coverImageOf(node)) {
        items.splice(
          3,
          0,
          ctxAction(
            I18n.t("清除封面"),
            () => clearNodeCover(node),
            "image",
            { iconCls: "exec" },
          ),
        );
      }
    }
    /* 应用节点：编辑标题与描述 */
    if (node.kind === "appnode") {
      items.unshift(
        ctxAction(
          I18n.t("编辑标题与描述…"),
          () => editBtnNodeMetaDialog(node),
          "edit",
        ),
      );
    }
    /* 执行节点：执行 / 编辑标题与描述 / 绑定文件 / 图标 / 颜色 */
    if (node.kind === "execute") {
      items.unshift(
        ctxAction(
          I18n.t("执行"),
          () => runExecuteNode(node),
          "execute",
          { iconCls: "exec" },
        ),
        ctxAction(
          I18n.t("编辑标题与描述…"),
          () => editBtnNodeMetaDialog(node),
          "edit",
          { iconCls: "exec" },
        ),
        ctxAction(
          I18n.t("绑定可执行文件…"),
          () => pickExecForNode(node),
          "folder",
          { iconCls: "exec" },
        ),
        ctxAction(
          I18n.t("更换图标…"),
          () => pickExecIconDialog(node),
          "execute",
          { iconCls: "exec" },
        ),
        ctxAction(
          I18n.t("更换颜色…"),
          () => pickExecColorDialog(node),
          "menu_color",
          { iconCls: "exec" },
        ),
      );
      if (String(node.execPath || "").trim()) {
        items.push(
          ctxAction(
            I18n.t("打开所在位置"),
            () => window.api.shellShowItem(String(node.execPath).trim()),
            "folder",
            { iconCls: "exec" },
          ),
        );
      }
    }
    /* 展示区发布（画布 → 展示区闭环）：仅媒体生成与处理类节点露出 */
    if (
      typeof window !== "undefined" &&
      window.MTShowcase &&
      typeof window.MTShowcase.canPublishNodeKind === "function" &&
      window.MTShowcase.canPublishNodeKind(node.kind)
    ) {
      items.unshift(
        ctxAction(
          I18n.t("发布到展示区…"),
          () => window.MTShowcase.openPublishFromNode(node),
          "image",
        ),
      );
    }
    /* 关系线（UML 风格 · 仅表示关系） */
    items.unshift(
      ctxAction(
        I18n.t("关系线 · 从此节点出发"),
        () => startRelFromNode(node),
        "menu_link",
        { iconCls: "rel" },
      ),
    );
    showCtx(ev.clientX, ev.clientY, [[I18n.t("节点操作"), items]]);
  });
  return el;
}

/* 批量条目行 */
function bentryTextRow(node, e) {
  const row = document.createElement("div");
  row.className = "n-bentry";
  const main = document.createElement("div");
  main.className = "bentry-main";
  const ti = document.createElement("input");
  ti.className = "bentry-title";
  ti.value = e.title || "";
  ti.placeholder = I18n.t("标题（YAML 字段名 / 输出文件后缀）");
  ti.addEventListener("input", () => {
    e.title = ti.value;
    refreshDerived();
  });
  const del = document.createElement("button");
  del.className = "mini danger";
  del.textContent = "✕";
  del.title = I18n.t("删除该条目");
  del.onclick = () => {
    pushHistory();
    node.entries = node.entries.filter((x) => x !== e);
    clearDownstream(node.id);
    scheduleSave();
    renderCanvas();
  };
  main.appendChild(ti);
  main.appendChild(del);
  const tx = document.createElement("textarea");
  tx.className = "bentry-text";
  tx.dataset.eid = e.id;
  tx.value = e.content || "";
  tx.style.height = (e.h || 42) + "px";
  tx.placeholder = I18n.t("内容");
  tx.addEventListener("input", () => {
    e.content = tx.value;
    refreshDerived();
  });
  row.appendChild(main);
  row.appendChild(tx);
  const rz = document.createElement("div");
  rz.className = "bentry-resize";
  rz.title = I18n.t("拖拽调整该条目高度");
  rz.addEventListener("mousedown", (ev) => {
    ev.stopPropagation();
    ev.preventDefault();
    S.preDragSnap = snapshotState();
    S.drag = {
      mode: "entryresize",
      id: node.id,
      eid: e.id,
      sx: ev.clientX,
      sy: ev.clientY,
      oh: e.h || 42,
      moved: false,
    };
  });
  row.appendChild(rz);
  return row;
}

function bentryImageRow(node, e) {
  const row = document.createElement("div");
  row.className = "n-bentry n-bentry-img";
  const main = document.createElement("div");
  main.className = "bentry-main";
  const ti = document.createElement("input");
  ti.className = "bentry-title";
  ti.value = e.title || "";
  ti.placeholder =
    e.sourceName ||
    (e.path && imageStem(e.path)) ||
    I18n.t("标题（角色名 / 输出文件后缀）");
  ti.title = e.sourceName
    ? I18n.t("源文件名：") + e.sourceName
    : e.path
      ? I18n.t("资产文件：") + fileName(e.path)
      : I18n.t("标题（角色名 / 输出文件后缀）");
  ti.addEventListener("input", () => {
    e.title = ti.value;
    refreshDerived();
  });
  const pick = document.createElement("button");
  pick.className = "mini";
  pick.textContent = I18n.t("选择图像");
  pick.onclick = async () => {
    const r = await window.api.fileOpenDialog({
      title: I18n.t("选择图像"),
      filters: [
        {
          name: I18n.t("图像"),
          extensions: ["png", "jpg", "jpeg", "webp", "gif", "bmp"],
        },
      ],
    });
    if (!r.path) return;
    const oldSn = e.sourceName || "";
    const copied = await copyImageFromPath(r.path, e.id || "it");
    if (e.path) invalidateImageMeta(e.path);
    e.path = copied.path;
    e.sourceName = copied.sourceName;
    if (!String(e.title || "").trim() || e.title === oldSn)
      e.title = copied.sourceName;
    clearDownstream(node.id);
    scheduleSave();
    renderCanvas();
  };
  const del = document.createElement("button");
  del.className = "mini danger";
  del.textContent = "✕";
  del.onclick = () => {
    pushHistory();
    if (e.path) invalidateImageMeta(e.path);
    node.entries = node.entries.filter((x) => x !== e);
    clearDownstream(node.id);
    scheduleSave();
    renderCanvas();
  };
  main.appendChild(ti);
  main.appendChild(pick);
  main.appendChild(del);
  row.appendChild(main);
  if (e.path) {
    const img = document.createElement("img");
    img.className = "bentry-thumb";
    /* 卡片行里的 30px 缩略：小图档就够（大档白解码一遍） */
    img.src = thumbUrlWithBust(e.path, e.path, PREVIEW_EDGE_THUMB);
    bindImagePreview(img, e.path, entryDisplayTitle(e));
    bindImgSaveAs(img);
    row.appendChild(img);
    const meta = makeImageMetaEl(e.path, "bentry-meta");
    const label = entryDisplayTitle(e);
    if (label) {
      meta.textContent =
        I18n.t("标题：") +
        label +
        (meta.textContent ? " · " + meta.textContent : "");
    }
    row.appendChild(meta);
  }
  return row;
}

/* 只读的批量条目展示（继承输入 / YAML 转换） */
function readonlyBatchRows(items, list, isImage) {
  for (const it of items) {
    const row = document.createElement("div");
    row.className = "n-bentry n-bentry-ro";
    const t = document.createElement("div");
    t.className = "bi-title-ro";
    t.textContent = entryDisplayTitle(it);
    row.appendChild(t);
    if (isImage) {
      const img = document.createElement("img");
      img.className = "bentry-thumb";
      img.src = thumbUrlWithBust(it.path, undefined, PREVIEW_EDGE_THUMB);
      bindImagePreview(img, it.path, entryDisplayTitle(it));
      bindImgSaveAs(img);
      row.appendChild(img);
      if (it.path) row.appendChild(makeImageMetaEl(it.path, "bentry-meta"));
    } else {
      const ta = document.createElement("textarea");
      ta.className = "n-text bi-text";
      ta.readOnly = true;
      ta.value = it.content || "";
      row.appendChild(ta);
    }
    list.appendChild(row);
  }
}

/* 「固化」按钮（只读继承态专用）：把当前继承到的内容写进本节点并切断输入，
   回到普通输入节点模式 —— 逻辑见 app.js 的 freezeInputNode。文本 / 图像在头部
   只读徽标旁露出，音视频在继承提示下方露出。 */
function freezeInputButton(node) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "n-chip-act";
  b.textContent = I18n.t("固化");
  b.title = I18n.t(
    "固化当前内容：把继承到的内容写进本节点并切断输入，回到普通输入节点模式（可 Ctrl+Z 撤销）",
  );
  b.onclick = (ev) => {
    ev.stopPropagation();
    if (typeof freezeInputNode === "function") freezeInputNode(node);
  };
  return b;
}

/* ============ 节点浏览态（未选中 = 浏览形态） */

/* 浏览态分流用的 kind 键：旧 save_text / save_image 别名归一到 save */
function nodeBrowseKindKey(n) {
  if (!n || !n.kind) return "";
  if (typeof isSaveKind === "function" && isSaveKind(n.kind)) return "save";
  return n.kind;
}

/* 该节点是否参与「未选中 = 浏览态」。
   兜底：装载期（NODE_BROWSE_KINDS 还在 TDZ）被别处的重绘调到时，宁可退回编辑形态，
   也绝不让 ReferenceError 冒出去把整张画布的渲染打断。 */
function nodeBrowseKind(n) {
  try {
    return NODE_BROWSE_KINDS.has(nodeBrowseKindKey(n));
  } catch (_) {
    return false;
  }
}

/* 选中语义：S.selSet（多选）与 S.sel（主选中）都认，兼容只改 S.sel 的调用方 */
function nodeSelState(n) {
  if (!n) return false;
  return !!isSel(n.id) || S.sel === n.id;
}

/* 浏览态判定：文本 / 图像相关节点，未被选中即为浏览态 */
function nodeBrowseMode(n) {
  if (!nodeBrowseKind(n)) return false;
  return !nodeSelState(n);
}

/* 各 kind 的浏览态 body 渲染器（kind 键 → function(node, body)）； */

/* 浏览态 body 入口：body 传入时为空，handler 填满并返回真值；失败则清空后回落编辑态。
   取表带兜底：装载期（登记表还在 TDZ）或任何取值异常一律当「没登记」放行编辑态渲染 ——
   宁可少一层浏览态，也绝不让异常冒出去把 renderCanvas 炸掉。 */
/* ============ 浏览态 body 渲染器（NODE_BROWSE_BODY 登记表） ============ */
function buildBrowseBody(node, body) {
  let fn = null;
  try {
    fn = NODE_BROWSE_BODY[nodeBrowseKindKey(node)];
  } catch (_) {
    return false;
  }
  if (typeof fn !== "function") return false;
  let ok = false;
  try {
    ok = fn(node, body) !== false;
  } catch (_) {
    ok = false;
  }
  if (!ok) {
    while (body.firstChild) body.removeChild(body.firstChild);
  }
  /* 浏览态滚轮兜底：节点没被选中（预览形态）时，指针落在节点内的空白 / 状态行 / 非滚动块上
     滚轮也要能继续浏览后续内容 —— 见 bindNodeBrowseWheel。 */
  try {
    bindNodeBrowseWheel(body);
  } catch (_) {}
  return ok;
}

/* ===== 浏览态（未选中 / 预览形态）滚轮兜底 */
function nodeBrowseScrollTarget(body) {
  const views = body.querySelectorAll(".n-view");
  let best = null;
  let bestH = 0;
  for (const v of views) {
    if (!v.scrollHeight || v.scrollHeight <= v.clientHeight + 2) continue;
    if (v.clientHeight < 48) continue;
    const h = v.scrollHeight;
    if (h > bestH) {
      bestH = h;
      best = v;
    }
  }
  if (best) return best;
  for (const c of body.querySelectorAll("*")) {
    if (c.clientHeight < 48) continue;
    if (!elScrollableY(c)) continue;
    if (c.scrollHeight > bestH) {
      bestH = c.scrollHeight;
      best = c;
    }
  }
  return best;
}
function elScrollableY(el) {
  if (!el) return false;
  let oy = "";
  try {
    const cs = window.getComputedStyle(el);
    oy = cs && cs.overflowY ? cs.overflowY : "";
  } catch (_) {}
  if (!oy) oy = el.style && el.style.overflowY ? el.style.overflowY : "";
  if (oy === "hidden" || oy === "clip") return false;
  return !!(el.scrollHeight && el.scrollHeight > el.clientHeight + 1);
}
/* 指针已经落在一个真能滚的容器里 → 交回原生（绝不叠加成双速）。 */
function browseWheelNativeOwner(ev, body) {
  const t = ev.target;
  if (!t || typeof t.closest !== "function") return null;
  /* overflow 必须**逐个元素现查**：早先只量 ev.target 一个（指针压在 .n-out 里的 */
  const own = (el) => {
    if (!el || el === body) return false;
    let oy = "";
    try {
      const cs = window.getComputedStyle(el);
      oy = cs && cs.overflowY ? cs.overflowY : "";
    } catch (_) {}
    if (!oy) oy = (el.style && el.style.overflowY) || "";
    if (oy === "hidden" || oy === "clip" || oy === "visible") return false;
    return elScrollableY(el);
  };
  if (own(t)) return t;
  const hit = t.closest(
    ".n-view, .n-out, .n-bout-list, .n-view-entries, .js-edit, .dsh-tools, textarea, pre",
  );
  if (hit && hit !== body && own(hit)) return hit;
  /* .n-out 里的 Markdown 正文（.md，自带 overflow:auto）自己才是滚动主体：
     往上再找一层，否则事件会落到节点里另一个滚动区（智能任务节点的会话框）上。 */
  const inner = t.closest(".n-out .md, .n-out pre, .agent-conv .md");
  if (inner && inner !== body && own(inner)) return inner;
  return null;
}
function raWheelPixels(ev, ref) {
  const d = Number(ev && ev.deltaY) || 0;
  const mode = Number(ev && ev.deltaMode) || 0;
  const unit = mode === 1 ? 20 : mode === 2 ? (ref && ref.clientHeight) || 200 : 1;
  let px = d * unit;
  const max = 160;
  if (px > max) px = max;
  if (px < -max) px = -max;
  return px;
}
/* 滚轮路由器（document 捕获阶段，全局只装一次）。 */
let browseWheelRouterOn = false;
function bindNodeBrowseWheel(_body) {
  if (browseWheelRouterOn || typeof document === "undefined") return;
  browseWheelRouterOn = true;
  document.addEventListener("wheel", browseWheelRoute, {
    passive: false,
    capture: true,
  });
}
function browseWheelRoute(ev) {
  const t = ev.target;
  if (!t || typeof t.closest !== "function") return;
  const host = t.closest(".wf-node");
  /* 只在浏览形态（未选中）接管：编辑态一个字的滚动都不抢 */
  if (!host || !host.classList.contains("browse")) return;
  if (
    t.closest(
      "button, input, select, textarea, .port, .n-resize, .super-stage, #imgLb, #overlay",
    )
  )
    return;
  /* 现查 body：形态切换会重建 .n-body，闭包里的旧节点可能已脱离文档 */
  const b = host.querySelector(":scope > .n-body");
  if (!b) return;
  const owner = browseWheelNativeOwner(ev, b);
  const target = owner || nodeBrowseScrollTarget(b);
  if (!target) return;
  const px = raWheelPixels(ev, target);
  if (!px) return;
  const before = target.scrollTop;
  const max = Math.max(0, target.scrollHeight - target.clientHeight);
  const next = Math.max(0, Math.min(max, before + px));
  /* 到头不吞事件；指针本来就压在能滚的容器上时也交回原生（不叠加成双速） */
  if (next === before) return;
  if (owner) return;
  ev.preventDefault();
  target.scrollTop = next;
}

/* 节点自身的 body（不含嵌套壳里的子节点 body） */
function nodeBodyEl(el) {
  return el && el.querySelector ? el.querySelector(":scope > .n-body") : null;
}

/* 只重建该节点的 .n-body：保留头部、端子、.n-resize 等外层元素，并同步板身尺寸 */
function rebuildNodeBody(node, bodyEl) {
  const el = bodyEl.closest ? bodyEl.closest(".wf-node") : null;
  /* 拆 body 会把正在打字的框连光标一起换掉：先按「节点 id + 字段」记下来，
     建完照原样还回去（形状真变了才走到这里，属于必要重建 —— 但不必丢光标）。 */
  const snap = snapshotCanvasFieldFocus();
  const ae = document.activeElement;
  if (
    ae &&
    ae !== document.body &&
    bodyEl.contains(ae) &&
    typeof ae.blur === "function"
  ) {
    try {
      ae.blur();
    } catch (_) {}
  }
  /* blur 会同步触发 focusout → 补拍路径；补拍里若再重建本节点会与这里的拆建打起来 */
  S._rebuildingNodeBody = true;
  try {
    while (bodyEl.firstChild) bodyEl.removeChild(bodyEl.firstChild);
    buildBody(node, bodyEl);
    enhanceNodeTextareas(bodyEl, node);
    if (
      typeof window !== "undefined" &&
      window.MTBatch &&
      typeof window.MTBatch.isLegacyBatchNode === "function" &&
      window.MTBatch.isLegacyBatchNode(node) &&
      window.MTBatchUI &&
      typeof window.MTBatchUI.appendLegacyBatchBanner === "function"
    ) {
      window.MTBatchUI.appendLegacyBatchBanner(node, bodyEl);
    }
    /* body 单独重建时预览元素是全新的一批：这里补一次回填（与整幅重绘收尾同一个入口），
       否则「图像节点」的输出预览建出来没有 src —— 空框，点一下才能看到图（本 bug）。 */
    if (typeof fillPreviews === "function") fillPreviews();
    if (!el) return;
    const sz =
      node.kind === "super" ? superDisplaySize(node) : { w: node.w, h: node.h };
    _applyNodeBox(el, null, null, sz.w, sz.h);
    refreshPorts(el, node);
  } finally {
    S._rebuildingNodeBody = false;
  }
  /* 同一颗节点、同一个框：把焦点、光标与选区原位恢复（换成别的形态 / 字段没了就不抢） */
  if (snap && snap.nodeId && el && String(el.dataset.nid || "") === snap.nodeId) {
    restoreCanvasFieldFocus(snap);
  }
}

/* 刷新单个节点元素的浏览 / 编辑形态；形态真的变了才重建 body（不打断正在进行的输入） */
function applyNodeForm(el, node) {
  if (!el || !node) return;
  const browse = nodeBrowseMode(node);
  const form = browse ? "browse" : "edit";
  if (el.dataset.nodeForm === form) {
    el.classList.toggle("browse", browse);
    return;
  }
  /* 这颗节点的输入框正握着焦点（用户在打字 / 输入法组合中）→ 这一拍先不换形态：
     换形态 = 拆掉 .n-body，正在打的字与光标一起没。记账，等失焦后补
     （deferNodeForm → flushDeferredNodeRebuilds）。 */
  if (canvasFieldIn(el)) {
    deferNodeForm(el.dataset.nid);
    return;
  }
  el.classList.toggle("browse", browse);
  el.dataset.nodeForm = form;
  const body = nodeBodyEl(el);
  if (body) rebuildNodeBody(node, body);
}

/* 单个节点的 body 就地重建：body 内部的视图状态变了、但浏览 / 编辑形态没变时用。 */
function refreshNodeBody(node) {
  if (!node || !node.id) return false;
  const el = document.querySelector('.wf-node[data-nid="' + node.id + '"]');
  if (!el) return false;
  const body = typeof nodeBodyEl === "function" ? nodeBodyEl(el) : null;
  if (!body) return false;
  rebuildNodeBody(node, body);
  return true;
}

/* 不重绘而直接改选中 class 的唯一正确姿势：sel class 与浏览 / 编辑形态一起同步。
   调用方必须先更新 S.selSet / S.sel，再调本函数（on = 本节点是否被选中）。 */
function setNodeSelClass(el, node, on) {
  const host =
    el && el.classList && el.classList.contains("wf-node")
      ? el
      : node && document.querySelector('.wf-node[data-nid="' + node.id + '"]');
  if (!host || !node) return;
  /* 被取消选中的其它节点：撤 sel 的同时换回各自的形态 */
  document.querySelectorAll(".wf-node.sel").forEach((x) => {
    if (x === host) return;
    x.classList.remove("sel");
    applyNodeForm(x, nodeById(x.dataset.nid));
  });
  host.classList.toggle("sel", !!on);
  applyNodeForm(host, node);
}

/* 只改选择状态、不整幅重绘的场合（如点选绘制标注会撤掉节点选中）的兜底：
   把形态刷到全部已渲染节点。sel class 与 nodeElement 同口径（只撤不加），
   不新增高亮，只保证「没有选中就不可能是编辑态」。 */
function syncNodeForms() {
  document.querySelectorAll(".wf-node").forEach((x) => {
    const n = nodeById(x.dataset.nid);
    if (!n) return;
    if (!nodeSelState(n)) x.classList.remove("sel");
    applyNodeForm(x, n);
  });
}

/* 点选一个原本处于浏览态的节点 → 本次重绘收尾时把光标落到它的主输入框末尾，
   保住「点文字就能直接打字」的手感（今天 textarea 的 mousedown 放行并直接聚焦）。
   调用方：在更新 S.selSet / S.sel 之后、renderCanvas 之前调用。 */
function markFormFocusAfterRender(node) {
  if (!nodeBrowseKind(node)) return;
  S._focusFormAfterRender = node.id;
}

/* 主输入框：转编辑态后的聚焦目标（textarea 优先，退回第一个可写文本 input） */
function nodeMainInputEl(el) {
  const body = nodeBodyEl(el);
  if (!body) return null;
  return (
    body.querySelector("textarea.n-text:not([readonly])") ||
    body.querySelector("textarea:not([readonly])") ||
    body.querySelector('input[type="text"]:not([readonly])') ||
    null
  );
}

/* renderCanvas 收尾：兑现 markFormFocusAfterRender 许下的聚焦。 */
function applyFocusFormAfterRender() {
  const id = S._focusFormAfterRender;
  if (!id) return;
  S._focusFormAfterRender = null;
  const focusNow = (nid) => {
    const node = nodeById(nid);
    if (!node || nodeBrowseMode(node)) return;
    const inp = nodeMainInputEl(
      document.querySelector('.wf-node[data-nid="' + nid + '"]'),
    );
    if (!inp) return;
    /* 这一拍里用户已经点到别的输入框上了：不抢焦点（抢过来会把刚点的那处打断） */
    const ae = document.activeElement;
    if (
      ae &&
      ae !== inp &&
      ae !== document.body &&
      typeof ae.closest === "function" &&
      ae.closest(".wf-node") &&
      (ae.tagName === "TEXTAREA" ||
        ae.tagName === "INPUT" ||
        ae.isContentEditable)
    )
      return;
    try {
      inp.focus({ preventScroll: true });
      const end = String(inp.value || "").length;
      if (typeof inp.setSelectionRange === "function")
        inp.setSelectionRange(end, end);
    } catch (_) {}
  };
  if (S._inNodeMouseDown) {
    setTimeout(() => focusNow(id), 0);
    return;
  }
  focusNow(id);
}

/* ============ 浏览态 body 渲染器（NODE_BROWSE_BODY 登记表） */

/* 只读文本块：语言判定（plain / md / yaml）与 @引用着色都在 app-nodeview.js， */
function browseTextEl(text, node, opts) {
  if (
    typeof nodeTextViewEl !== "function" ||
    typeof detectViewLang !== "function" ||
    typeof nodeViewIsEmpty !== "function"
  )
    return null;
  const o = opts || {};
  const raw = String(text == null ? "" : text);
  const emptyEl = () => {
    const e = document.createElement("div");
    e.className = o.inner ? "n-view-empty" : "n-view n-view-empty";
    if (o.inner) e.style.minHeight = "0";
    e.textContent = o.emptyText || I18n.t("（空）");
    return e;
  };
  if (nodeViewIsEmpty(raw)) return emptyEl();
  /* opts.lang 显式指定时以它为准（函数节点代码正文要强制 plain，不能让 JS 被误判成 md / yaml） */
  const lang =
    o.lang === "plain" || o.lang === "md" || o.lang === "yaml"
      ? o.lang
      : detectViewLang(raw);
  const cls =
    "n-view-" + lang + (lang === "md" ? " md" : "") + (o.inner ? "" : " n-view");
  return nodeTextViewEl(raw, { node: node, lang: lang, class: cls });
}

/* 一行只读摘要（浏览态的任务文本 / 保存路径）：超一行裁尾，不是编辑入口 */
function browseBriefEl(text, node, opts) {
  const o = opts || {};
  const raw = String(text == null ? "" : text).replace(/\s+/g, " ").trim();
  const el = document.createElement("div");
  el.className = "n-view-brief";
  el.style.flex = "none";
  el.style.minHeight = "0";
  el.style.whiteSpace = "nowrap";
  el.style.overflow = "hidden";
  el.style.textOverflow = "ellipsis";
  el.style.lineHeight = "1.5";
  el.style.fontSize = o.mono ? "11.5px" : "12.5px";
  if (o.mono) el.style.fontFamily = "var(--mono)";
  el.style.color = raw ? "var(--ink)" : "var(--muted)";
  el.title = raw || o.empty || "";
  if (!raw) {
    el.textContent = o.empty || I18n.t("（空）");
    return el;
  }
  if (typeof escapeHtml === "function") {
    const h = escapeHtml(raw);
    el.innerHTML =
      typeof highlightAtRefsHtml === "function" ? highlightAtRefsHtml(h, node) : h;
  } else el.textContent = raw;
  return el;
}

/* 紧凑条目列表：替代编辑态 n-bentries 里那一排 textarea ——
   标题一行 + 内容各自再判语言渲染；图像条目走缩略图 + 尺寸小字 */
function browseEntriesEl(items, node, isImage, emptyText) {
  const list = document.createElement("div");
  list.className = "n-view n-view-entries";
  const arr = Array.isArray(items) ? items : [];
  if (!arr.length) {
    const e = document.createElement("div");
    e.className = "n-view-empty";
    e.textContent = emptyText || I18n.t("（空）");
    list.appendChild(e);
    return list;
  }
  for (let i = 0; i < arr.length; i++) {
    const it = arr[i] || {};
    const title =
      typeof entryDisplayTitle === "function" ? entryDisplayTitle(it, i) : String(it.title || "");
    const row = document.createElement("div");
    row.className = "n-view-entry";
    const t = document.createElement("div");
    t.className = "n-view-entry-title";
    t.textContent = title;
    t.title = title;
    row.appendChild(t);
    const b = document.createElement("div");
    b.className = "n-view-entry-body";
    const path = it.path || (it.value && it.value.path) || it.imageAsset || "";
    if (isImage && path) {
      const img = document.createElement("img");
      img.className = "bentry-thumb";
      img.src = thumbUrlWithBust(path, path, PREVIEW_EDGE_THUMB);
      img.alt = title;
      bindImagePreview(img, path, title);
      bindImgSaveAs(img);
      b.appendChild(img);
      b.appendChild(makeImageMetaEl(path, "bentry-meta"));
    } else {
      const inner = browseTextEl(
        it.content != null ? it.content : it.text,
        node,
        { inner: true },
      );
      if (!inner) return null;
      b.appendChild(inner);
    }
    row.appendChild(b);
    list.appendChild(row);
  }
  return list;
}

/* 图像铺满 body：.n-img.bare（虚线框与 padding 由 CSS 撤掉）；
   不渲染「选择图像 / 清除」ops 行，也不挂「点空白换图」的 onclick。
   拖文件进来照旧可用 —— canvas 的 drop 用坐标命中节点，不依赖 body DOM。 */
function browseImageEl(path, title, sourceName) {
  const wrap = document.createElement("div");
  wrap.className = "n-view";
  const box = document.createElement("div");
  box.className = "n-img bare";
  if (!path) {
    const e = document.createElement("div");
    e.className = "n-view-empty";
    e.textContent = I18n.t("（无图像）");
    box.appendChild(e);
    wrap.appendChild(box);
    return wrap;
  }
  const img = document.createElement("img");
  img.src = thumbUrlWithBust(path, path);
  img.alt = title || I18n.t("输入图像");
  img.onerror = () => {
    box.innerHTML = "";
    const g = document.createElement("div");
    g.className = "img-ghost";
    g.textContent = I18n.t("文件不存在或无法预览");
    box.appendChild(g);
  };
  bindImagePreview(img, path, title || I18n.t("输入图像"));
  bindImgSaveAs(img);
  box.appendChild(img);
  const meta = makeImageMetaEl(path);
  if (sourceName)
    meta.textContent =
      I18n.t("标题：") + sourceName + (meta.textContent ? " · " + meta.textContent : "");
  box.appendChild(meta);
  wrap.appendChild(box);
  return wrap;
}

/* 等待上游 / 无内容时的占位视图 */
function browseEmptyViewEl(text) {
  const wrap = document.createElement("div");
  wrap.className = "n-view";
  const e = document.createElement("div");
  e.className = "n-view-empty";
  e.style.margin = "auto";
  e.textContent = text || I18n.t("（空）");
  wrap.appendChild(e);
  return wrap;
}

/* status 行（与编辑态同一个元素与 id，状态刷新照常命中） */
function browseStatusEl(node) {
  const so = statusOf(node);
  const st = document.createElement("div");
  st.className = "n-status" + (so.cls ? " " + so.cls : "");
  st.id = "st-" + node.id;
  st.textContent = so.txt;
  st.title = st.textContent;
  return st;
}

/* ============ 输出面板共用构件（拖宽条 + 按钮组）============
   编辑态与浏览态（未选中 = 预览形态 / defocus）共用这一份：两态的可用按钮与文案永远一致。
   本轮需求 ＝ 文本处理节点在预览模式下也要出现「复制」等按钮，所以浏览态不再自建一套。 */

/* 输出面板左缘拖宽条（.n-out-resize）：编辑态与浏览态共用同一份实现
   （拖宽与节点是否选中无关，两态各建一个自己的 DOM）。 */
function outResizeHandleEl(node) {
  const rz = document.createElement("div");
  rz.className = "n-out-resize";
  rz.title = I18n.t("拖拽左侧边缘调整输出面板宽度（← 拉宽 · → 收窄）");
  rz.addEventListener("mousedown", (ev) => {
    ev.stopPropagation();
    ev.preventDefault();
    S.preDragSnap = snapshotState();
    S.drag = {
      mode: "outresize",
      id: node.id,
      sx: ev.clientX,
      sy: ev.clientY,
      ow: node.outW,
      moved: false,
    };
  });
  return rz;
}

/* 输出标题行右对齐按钮组（.n-out-btns：复制 / 清空 / 浏览 / 审阅）。 */
function outButtonsEl(node, liveDsh, r) {
  const ob = document.createElement("div");
  ob.className = "n-out-btns";
  const mkOutBtn = (label, title, fn) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "n-out-btn";
    b.textContent = label;
    b.title = title || label;
    b.onclick = (ev) => {
      ev.stopPropagation();
      /* 按钮组现在也挂在智能任务节点折叠区的标题条（<summary>）里：不挡住默认行为，
         点「复制 / 清空 / 浏览」会顺带把折叠区开合一次（点一下按钮面板自己动了）。 */
      if (typeof ev.preventDefault === "function") ev.preventDefault();
      fn();
    };
    ob.appendChild(b);
    return b;
  };
  if (liveDsh || (r && r.output && r.output.kind === "text"))
    mkOutBtn(I18n.t("复制"), I18n.t("复制输出文本"), () =>
      appClipboardCopy(outputTextOf(node), I18n.t("已复制到剪贴板")),
    );
  mkOutBtn(I18n.t("清空"), I18n.t("清空本节点输出与会话（历史 / 工具日志一并重置）"), () =>
    clearOutput(node),
  );
  mkOutBtn(I18n.t("浏览"), I18n.t("弹窗大窗显示本节点输出内容"), () => browseOutput(node));
  /* 审阅入口：普通（非智能）文本处理节点 → 与 复制/清空/浏览 并列 · 橙色 */
  if (node.kind === "proc_text" && !node.agent && typeof procReviewOpenEl === "function")
    ob.appendChild(procReviewOpenEl(node));
  return ob;
}

/* 输出面板（浏览态）：**与编辑态同一份实现**（procOutPanelEl）——
   未选中的节点（预览形态）也要能直接复制输出，不必先点选它；差别只在超长正文
   走轻量形态（见 procOutPanelEl 的 opts.longText）。 */
function browseProcOutEl(node) {
  const r = selResult(node);
  const liveDsh = !!(
    node.running &&
    typeof isDshTask === "function" &&
    isDshTask(node)
  );
  if (!liveDsh && !(r && (r.output || r.batchOutputs || r.error))) return null;
  return procOutPanelEl(node, r, liveDsh, { longText: true });
}

/* 输出面板（编辑态与预览态共用一份实现）：标题行（OUTPUT / ERROR + 尝试序号） */
function procOutPanelEl(node, r, liveDsh, opts) {
  const o = opts || {};
  if (node.outW == null) node.outW = 210;
  const out = document.createElement("div");
  out.className = "n-out";
  out.appendChild(outResizeHandleEl(node));
  const nA = attemptCount(node);
  /* opts.head === "host" = 宿主（智能任务节点的输出折叠区标题条）已经把「输出 + 尝试 / */
  if (o.head !== "host") {
    const oh = document.createElement("div");
    oh.className = "n-out-head";
    oh.appendChild(
      document.createTextNode(
        liveDsh
          ? I18n.t("OUTPUT · 运行中")
          : (r && r.error
              ? "ERROR"
              : r && r.batchOutputs
                ? I18n.t("OUTPUT · 批量")
                : "OUTPUT") +
              (nA > 1 ? I18n.t(" · 尝试 ") + (attemptIdx(node) + 1) + "/" + nA : ""),
      ),
    );
    oh.appendChild(outButtonsEl(node, liveDsh, r));
    out.appendChild(oh);
  }
  if (nA > 1) out.appendChild(attemptTabsEl(node));
  if (liveDsh) {
    if (node.kind !== "agent_task") {
      const toolsBox = document.createElement("div");
      toolsBox.className = "dsh-tools";
      toolsBox.id = "dsh-out-tools-" + node.id;
      const liveTools = (S.nodeTools && S.nodeTools[node.id]) || [];
      for (const t of liveTools)
        toolsBox.appendChild(dshToolDetailsEl(t, true, node.id));
      out.appendChild(toolsBox);
    }
    const stream = document.createElement("div");
    stream.className = "md dsh-out-live";
    stream.id = "dsh-out-stream-" + node.id;
    stream.textContent = traceSayDisplay(node.id, node._pendingAnswer);
    if (!stream.textContent) {
      stream.textContent = I18n.t("智能任务执行中…");
      stream.classList.add("n-empty");
    }
    out.appendChild(stream);
    return out;
  }
  if (r && r.batchOutputs && r.batchOutputs.length) {
    const list = document.createElement("div");
    list.className = "n-bout-list";
    r.batchOutputs.forEach((x, idx) => {
      const rr = document.createElement("div");
      rr.className = "n-bout-row" + (x.ok ? "" : " err");
      const t = document.createElement("span");
      t.className = "n-bout-title";
      t.textContent = x.title;
      t.title = x.title;
      rr.appendChild(t);
      if (x.ok && x.output && x.output.kind === "text") {
        const s = document.createElement("span");
        s.className = "n-bout-snip";
        s.textContent =
          x.output.text.slice(0, 80) +
          (x.output.text.length > 80 ? "…" : "");
        s.title = x.output.text;
        rr.appendChild(s);
      } else if (x.ok && x.output && x.output.kind === "video") {
        const vWrap = document.createElement("div");
        vWrap.style.display = "flex";
        vWrap.style.flexDirection = "column";
        vWrap.style.gap = "4px";
        vWrap.style.width = "100%";
        if (typeof mediaViewPoster === "function") {
          mediaViewPoster(vWrap, { id: "outvid-" + node.id + "-" + idx });
          const pvEl = vWrap.querySelector("#outvid-" + node.id + "-" + idx);
          if (pvEl && x.output.path && typeof mediaViewPosterSet === "function") {
            mediaViewPosterSet(
              pvEl,
              x.output.path,
              ((r && r.ranAt) || node.ranAt || 0) + ":" + idx + ":" + x.output.path,
            );
          }
        }
        if (x.output.path) {
          const fn = document.createElement("div");
          fn.className = "n-bout-snip";
          fn.style.cursor = "pointer";
          fn.textContent = typeof fileName === "function" ? fileName(x.output.path) : x.output.path;
          fn.title = x.output.path + " · " + I18n.t("点击在文件夹中显示");
          fn.onclick = (ev) => {
            ev.stopPropagation();
            if (window.api && window.api.shellShowItem)
              window.api.shellShowItem(x.output.path);
          };
          vWrap.appendChild(fn);
        }
        rr.appendChild(vWrap);
      } else if (x.ok && x.output) {
        const img = document.createElement("img");
        img.id = "outimg-" + node.id + "-" + idx;
        img.alt = x.title;
        img.dataset.path = (x.output && x.output.path) || "";
        /* 建元素即写 src（见 setThumbPreviewSrc）：输出预览不再依赖下一轮异步回填 */
        setThumbPreviewSrc(
          img,
          img.dataset.path,
          ((r && r.ranAt) || node.ranAt || 0) + ":" + idx + ":" + img.dataset.path,
        );
        if ((node.kind === "qwenimage_gen" && node.bgRmOn) || (typeof imgAlphaBgOn === "function" && imgAlphaBgOn(node))) img.classList.add("bg-rm-preview");
        bindImgSaveAs(img);
        bindImagePreview(img, img.dataset.path, x.title);
        rr.appendChild(img);
      } else if (x.error) {
        const s = document.createElement("span");
        s.className = "n-bout-snip err";
        s.textContent = "✕ " + x.error;
        s.title = x.error;
        rr.appendChild(s);
      }
      list.appendChild(rr);
    });
    out.appendChild(list);
  } else if (r && r.output && r.output.kind === "text") {
    const doneTools = isDshTask(node)
      ? (S.nodeTools && S.nodeTools[node.id]) || []
      : [];
    if (doneTools.length && node.kind !== "agent_task") {
      const toolsBox = document.createElement("div");
      toolsBox.className = "dsh-tools";
      for (const t of doneTools)
        toolsBox.appendChild(dshToolDetailsEl(t, false, node.id));
      out.appendChild(toolsBox);
    }
    if (o.longText) out.appendChild(browseOutTextView(r.output.text));
    else {
      const md = document.createElement("div");
      md.className = "md";
      md.innerHTML = renderMarkdown(r.output.text);
      out.appendChild(md);
    }
  } else if (r && r.output && r.output.kind === "image") {
    const img = document.createElement("img");
    img.id = "out-img-" + node.id;
    img.alt = I18n.t("输出图像");
    img.dataset.path = r.output.path || "";
    /* 建元素即写 src（见 setThumbPreviewSrc）：不再等 fillPreviews 的第二次回填 */
    setThumbPreviewSrc(
      img,
      img.dataset.path,
      (r.ranAt || node.ranAt || 0) + ":" + img.dataset.path,
    );
    if ((node.kind === "qwenimage_gen" && node.bgRmOn) || (typeof imgAlphaBgOn === "function" && imgAlphaBgOn(node))) img.classList.add("bg-rm-preview");
    bindImgSaveAs(img);
    bindImagePreview(img, img.dataset.path, node.title || I18n.t("输出图像"));
    out.appendChild(img);
  } else if (r && r.output && r.output.kind === "video") {
    const vp = document.createElement("div");
    vp.className = "sv-prev mg-prev";
    vp.style.padding = "4px";
    if (typeof mediaViewPoster === "function") {
      mediaViewPoster(vp, { id: "out-vid-" + node.id });
      const pvEl = vp.querySelector("#out-vid-" + node.id);
      if (pvEl && r.output.path && typeof mediaViewPosterSet === "function") {
        mediaViewPosterSet(
          pvEl,
          r.output.path,
          ((r && r.ranAt) || node.ranAt || 0) + ":" + r.output.path,
        );
      }
    }
    const vpath = r.output.path || r.output.url || "";
    if (vpath) {
      const nameEl = document.createElement("div");
      nameEl.className = "n-text";
      nameEl.style.maxHeight = "28px";
      nameEl.style.overflow = "hidden";
      nameEl.style.cursor = "pointer";
      nameEl.style.marginTop = "4px";
      nameEl.textContent = typeof fileName === "function" ? fileName(vpath) : vpath;
      nameEl.title = vpath + " · " + I18n.t("在文件夹中显示");
      nameEl.onclick = (ev) => {
        ev.stopPropagation();
        if (window.api && window.api.shellShowItem)
          window.api.shellShowItem(vpath);
      };
      vp.appendChild(nameEl);
    }
    if (r.output.lastFramePath) {
      const lfWrap = document.createElement("div");
      lfWrap.style.marginTop = "6px";
      const lfLab = document.createElement("div");
      lfLab.className = "n-empty";
      lfLab.textContent = I18n.t("尾帧图（端口 1 输出）");
      lfWrap.appendChild(lfLab);
      const lfImg = document.createElement("img");
      lfImg.id = "out-lastframe-" + node.id;
      lfImg.alt = I18n.t("尾帧图");
      lfImg.dataset.path = r.output.lastFramePath;
      lfImg.style.maxHeight = "80px";
      setThumbPreviewSrc(
        lfImg,
        r.output.lastFramePath,
        ((r && r.ranAt) || node.ranAt || 0) + ":lf:" + r.output.lastFramePath,
      );
      bindImgSaveAs(lfImg);
      bindImagePreview(lfImg, r.output.lastFramePath, I18n.t("尾帧图"));
      lfWrap.appendChild(lfImg);
      vp.appendChild(lfWrap);
    }
    out.appendChild(vp);
  } else {
    const e = document.createElement("div");
    e.className = "n-empty";
    e.textContent = (r && r.error) || "";
    out.appendChild(e);
  }
  return out;
}

/* 智能任务节点的输出区（本轮版式）：**不再与主列并排**，改挂输入框下方、整幅宽， */
function agentTaskOutFoldEl(node, r, liveDsh) {
  const det = document.createElement("details");
  det.className = "n-agent-out";
  det.dataset.outFor = node.id;
  S.agentTaskOutOpen = S.agentTaskOutOpen || {};
  if (S.agentTaskOutOpen[node.id] || liveDsh) det.open = true;
  det.addEventListener("mousedown", (ev) => ev.stopPropagation());
  det.addEventListener("click", (ev) => ev.stopPropagation());
  const sum = document.createElement("summary");
  sum.className = "n-agent-out-head";
  /* 标题文本单独一个 span：按钮组要在这行里右对齐（.n-out-btns 是 margin-left:auto），
     而 <details> 的 toggle 事件里不适合再按文本节点位置去改文案。 */
  const lab = document.createElement("span");
  lab.className = "n-agent-out-lab";
  /* 运行中只写「输出」：流里那段「智能任务执行中…」自己说明状态，标题再写一遍
     「运行中」就是同一行里说两遍（面板本体的 OUTPUT 标题行已被 opts.head 抑制）。
     尝试序号两种状态都写：liveDsh 时面板本体提前返回、不画尝试 Tab，写在这里才不丢信息。 */
  lab.textContent = I18n.t("输出");
  const nA = attemptCount(node);
  if (nA > 1)
    lab.textContent +=
      I18n.t(" · 尝试 ") + (attemptIdx(node) + 1) + "/" + nA;
  if (!liveDsh) {
    if (r && r.error) lab.textContent += I18n.t(" · 出错");
    else if (r && r.batchOutputs) lab.textContent += I18n.t(" · 批量");
  }
  sum.appendChild(lab);
  /* 按钮组与折叠状态无关（收起也点得到「浏览」），且不冒泡到 summary —— 
     summary 的点击切换只认点击目标不是按钮的那些。 */
  sum.appendChild(outButtonsEl(node, liveDsh, r));
  det.appendChild(sum);
  det.appendChild(procOutPanelEl(node, r, liveDsh, { head: "host" }));
  det.addEventListener("toggle", () => {
    S.agentTaskOutOpen = S.agentTaskOutOpen || {};
    if (det.open) S.agentTaskOutOpen[node.id] = true;
    else delete S.agentTaskOutOpen[node.id];
  });
  return det;
}

/* 输出正文（浏览态）：短输出照旧 Markdown 渲染； */
function browseOutTextView(text) {
  const txt = String(text == null ? "" : text);
  if (typeof nodeViewIsLong === "function" && nodeViewIsLong(txt)) {
    const box = document.createElement("div");
    box.className = "n-out-long";
    const body = document.createElement("div");
    body.className = "n-out-long-body";
    body.textContent = txt;
    box.appendChild(body);
    const meta = document.createElement("div");
    meta.className = "n-out-long-meta";
    meta.textContent = I18n.t(
      "超大输出 · 轻量显示 · {n} 字符",
      { n: txt.length },
    );
    box.appendChild(meta);
    return box;
  }
  const md = document.createElement("div");
  md.className = "md";
  md.innerHTML = renderMarkdown(txt);
  return md;
}

/* input_text：单条 → Markdown 预览块（失焦时正文就是渲染后的样子，见 browseMdPreviewEl）；
   批量 / YAML 条目 / 继承只读 → 紧凑条目列表（本轮不动，仍走 browseTextEl 的语言判定） */
NODE_BROWSE_BODY.input_text = function (node, body) {
  /* 纯 JSON 优先：浏览态也直接给 JSON 表单（只读 / 继承形态只读展示，可编辑形态可改）。
     JSON 识别优先于下面的 YAML 批量解析 —— 单行 JSON 本来会被 parseSimpleYaml
     误判成 1 条条目（键名是 '{"a"' 这种垃圾）。 */
  if (typeof NParam === "object" && NParam && typeof NParam.jsonBodyFor === "function") {
    let took = false;
    try {
      took = NParam.jsonBodyFor(node, body);
    } catch (e) {
      took = false;
    }
    if (took) return;
  }
  /* 源码档（用户在表单上点了「源码」）：浏览态也要看到源码本身 —— JSON 不是 Markdown，
     走 Markdown 渲染会把缩进 / 引号这些结构吃掉，看源码就得是原文（等宽、可滚）。
     只读 / 继承节点的源码档另有一份实现（app-node-params.js 的 npJsonBodyFor 自己画）。 */
  if (
    !node.ro &&
    !inputInherited(node) &&
    typeof NParam === "object" &&
    NParam &&
    typeof NParam.jsonSrcView === "function" &&
    NParam.jsonSrcView(node) &&
    typeof jsonContainerOf === "function" &&
    jsonContainerOf(node.text)
  ) {
    const src = browseTextEl(node.text, node, { lang: "plain" });
    if (src) {
      applyTextNodeFontSize(node, src);
      body.appendChild(src);
      return;
    }
  }
  if (node.ro) {
    const v = browseTextEl(node.text, node);
    if (!v) return false;
    applyTextNodeFontSize(node, v);
    body.appendChild(v);
    return;
  }
  if (inputInherited(node)) {
    const disp = displayValueOf(firstSource(node), node);
    if (disp && disp.items && disp.items.length) {
      body.appendChild(browseEntriesEl(disp.items, node, false));
      return;
    }
    if (disp && disp.images && disp.images.length) {
      body.appendChild(browseEntriesEl(disp.images, node, true));
      return;
    }
    if (disp && disp.text != null) {
      const es =
        !node.yamlOff && !jsonContainerOf(disp.text)
          ? typeof yamlBatchEntries === "function"
            ? yamlBatchEntries(disp.text)
            : parseSimpleYaml(disp.text) || []
          : [];
      if (es.length) {
        body.appendChild(
          browseEntriesEl(
            es.map((e) => ({ title: e.title, content: e.content })),
            node,
            false,
          ),
        );
        return;
      }
      /* 关掉 YAML（芯片变灰）后必须真的回到普通文本形态：不能因为 browseTextEl
         自己又判成 yaml 而继续按 YAML 着色显示。 */
      const v = browseTextEl(
        disp.text,
        node,
        node.yamlOff && typeof detectViewLang === "function" &&
          detectViewLang(disp.text) === "yaml"
          ? { lang: "plain" }
          : undefined,
      );
      if (!v) return false;
      applyTextNodeFontSize(node, v);
      body.appendChild(v);
      return;
    }
    if (disp && disp.image) {
      body.appendChild(
        browseImageEl(
          disp.image,
          disp.title || singleImageTitle({ imageAsset: disp.image, sourceName: "" }),
          "",
        ),
      );
      return;
    }
    /* 来源是函数节点：指名道姓说清为什么没值（没跑 / 该端子没输出 / 上游报错），
       其余来源保持原占位（口径见 app.js 的 fnSourceEmptyHintOf）。 */
    body.appendChild(
      browseEmptyViewEl(
        (typeof fnSourceEmptyHintOf === "function" && fnSourceEmptyHintOf(node)) ||
          I18n.t("（等待上游输出…）内容只读"),
      ),
    );
    return;
  }
  if (node.batch) {
    body.appendChild(
      browseEntriesEl(node.entries || [], node, false, I18n.t("暂无条目")),
    );
    return;
  }
  const v = browseMdPreviewEl(node.text, node) || browseTextEl(node.text, node);
  if (!v) return false;
  applyTextNodeFontSize(node, v);
  body.appendChild(v);
};

/* input_image：图像铺满 body（点击预览大图 + 右下尺寸小字），批量走缩略图条目 */
NODE_BROWSE_BODY.input_image = function (node, body) {
  if (node.ro) {
    body.appendChild(
      browseImageEl(node.imageAsset, singleImageTitle(node), node.sourceName),
    );
    return;
  }
  if (inputInherited(node)) {
    const disp = displayValueOf(firstSource(node), node);
    if (disp && disp.images && disp.images.length) {
      body.appendChild(browseEntriesEl(disp.images, node, true));
      return;
    }
    if (disp && disp.image) {
      body.appendChild(
        browseImageEl(disp.image, disp.title || I18n.t("输入图像"), ""),
      );
      return;
    }
    if (disp && disp.items && disp.items.length) {
      body.appendChild(browseEntriesEl(disp.items, node, false));
      return;
    }
    if (disp && disp.text != null) {
      const v = browseTextEl(disp.text, node);
      if (!v) return false;
      body.appendChild(v);
      return;
    }
    body.appendChild(browseEmptyViewEl(I18n.t("（等待上游输出中）内容只读")));
    return;
  }
  if (node.batch) {
    body.appendChild(browseEntriesEl(node.entries || [], node, true, I18n.t("暂无条目")));
    return;
  }
  body.appendChild(browseImageEl(node.imageAsset, singleImageTitle(node), node.sourceName));
};

/* ── 文本节点（input_text）字号 */
const TEXT_NODE_FONT_STEPS = [12.5, 13, 14, 15, 16, 18, 20, 22, 24, 28, 32];
function textNodeFontSize(node) {
  const fs = Number(node && node.fontSize);
  return Number.isFinite(fs) && fs >= 10 && fs <= 48 ? fs : 0;
}
/* 当前档位下标：0 = 最低档（不写 fontSize，沿用 12.5px 基准）。找不到精确值就取最近一档。 */
function textNodeFontIndex(node) {
  const fs = textNodeFontSize(node) || TEXT_NODE_FONT_STEPS[0];
  let best = 0;
  for (let i = 1; i < TEXT_NODE_FONT_STEPS.length; i++) {
    if (
      Math.abs(TEXT_NODE_FONT_STEPS[i] - fs) <
      Math.abs(TEXT_NODE_FONT_STEPS[best] - fs)
    )
      best = i;
  }
  return best;
}
function textNodeFontLabel(idx) {
  return TEXT_NODE_FONT_STEPS[idx] + " px";
}
/* 只动字号，不碰颜色 / 行高 / 内边距：内联样式压得住 .n-text 与 .n-md-browse 的 px 口径。 */
function applyTextNodeFontSize(node, el) {
  if (!el || !el.style) return el;
  const fs = textNodeFontSize(node);
  if (fs) el.style.fontSize = fs + "px";
  else el.style.removeProperty("font-size");
  return el;
}
/* 改字号要**当场**看见：这条路径不能指望 renderCanvas() —— 签名（canvasNodeSig）里没有 */
function applyTextNodeFontSizeLive(node) {
  if (!node || node.kind !== "input_text") return false;
  const el = document.querySelector('.wf-node[data-nid="' + node.id + '"]');
  if (!el) return false;
  const targets = el.querySelectorAll(".n-text, .n-md-browse, .n-view");
  for (const t of targets) applyTextNodeFontSize(node, t);
  const fs = textNodeFontSize(node);
  const btn = el.querySelector(".n-font-size");
  if (btn) {
    btn.classList.toggle("on", !!fs);
    btn.title =
      I18n.t("字号：") +
      (fs ? fs + " px" : textNodeFontLabel(0) + I18n.t("（默认）")) +
      I18n.t(" · 点击打开滑杆（上下拖，编辑与预览同时生效）");
  }
  return targets.length > 0;
}
/* ── 字号浮层：一根竖着拖、按档吸附的滑杆 */
let _textFsNodeId = "";
function textFsCurNode() {
  return _textFsNodeId && typeof nodeById === "function"
    ? nodeById(_textFsNodeId)
    : null;
}
/* 拖到哪一档：按滑轨高度换算，四舍五入 = 吸附到最近一档。 */
function textFsIdxFromY(rail, clientY) {
  const r = rail.getBoundingClientRect();
  const max = TEXT_NODE_FONT_STEPS.length - 1;
  if (!r.height) return 0;
  const t = 1 - (clientY - r.top) / r.height;
  return Math.round(Math.max(0, Math.min(1, t)) * max);
}
function textFsSync(node) {
  const el = document.getElementById("textFsPop");
  if (!el) return;
  const idx = textNodeFontIndex(node);
  const max = TEXT_NODE_FONT_STEPS.length - 1;
  const pct = max ? (idx / max) * 100 : 0;
  const val = el.querySelector(".text-fs-val");
  if (val) val.textContent = textNodeFontLabel(idx);
  const rail = el.querySelector(".text-fs-rail");
  if (rail) {
    rail.setAttribute("aria-valuenow", String(idx));
    rail.setAttribute("aria-valuetext", textNodeFontLabel(idx));
  }
  const fill = el.querySelector(".text-fs-fill");
  if (fill) fill.style.height = pct + "%";
  const thumb = el.querySelector(".text-fs-thumb");
  if (thumb) thumb.style.bottom = pct + "%";
}
/* 落到某一档：0 档 = 默认（不写 fontSize，沿用 CSS 基准 12.5px）。
   整段拖动只记一步撤销：一次手势里第一次真的改值时才 pushHistory。 */
let _textFsPushed = false;
function textFsSetIndex(idx) {
  const node = textFsCurNode();
  if (!node) return;
  const max = TEXT_NODE_FONT_STEPS.length - 1;
  idx = Math.max(0, Math.min(max, Math.round(idx)));
  if (idx === textNodeFontIndex(node)) return;
  if (typeof pushHistory === "function" && !_textFsPushed) {
    _textFsPushed = true;
    pushHistory();
  }
  node.fontSize = idx === 0 ? 0 : TEXT_NODE_FONT_STEPS[idx];
  textFsSync(node);
  scheduleSave(true);
  /* 就地改字号（见 applyTextNodeFontSizeLive）：够不到节点 DOM 时才退回重绘。 */
  if (!applyTextNodeFontSizeLive(node)) renderCanvas();
}
function textFsPopEl() {
  let el = document.getElementById("textFsPop");
  if (el) return el;
  el = document.createElement("div");
  el.id = "textFsPop";
  el.className = "text-fs-pop";
  el.innerHTML =
    '<div class="text-fs-head"><b></b><span class="text-fs-val"></span>' +
    '<button type="button" class="mini" data-act="close">✕</button></div>' +
    '<div class="text-fs-body"><div class="text-fs-rail" tabindex="0" role="slider"' +
    ' aria-orientation="vertical" aria-valuemin="0">' +
    '<div class="text-fs-fill"></div><div class="text-fs-thumb"></div></div></div>' +
    '<p class="text-fs-hint"></p>';
  document.body.appendChild(el);
  el.querySelector('[data-act="close"]').onclick = () => closeTextFsPop();
  const rail = el.querySelector(".text-fs-rail");
  const max = TEXT_NODE_FONT_STEPS.length - 1;
  rail.setAttribute("aria-valuemax", String(max));
  let dragging = false;
  rail.addEventListener("pointerdown", (ev) => {
    if (!textFsCurNode()) return;
    ev.preventDefault();
    ev.stopPropagation();
    try {
      rail.focus();
    } catch (_) {}
    /* 整段拖动只记一步撤销：按下时清标记，第一次真的改值才留快照。 */
    _textFsPushed = false;
    dragging = true;
    try {
      rail.setPointerCapture(ev.pointerId);
    } catch (_) {}
    textFsSetIndex(textFsIdxFromY(rail, ev.clientY));
  });
  rail.addEventListener("pointermove", (ev) => {
    if (!dragging) return;
    ev.preventDefault();
    textFsSetIndex(textFsIdxFromY(rail, ev.clientY));
  });
  const stopDrag = (ev) => {
    if (!dragging) return;
    dragging = false;
    try {
      rail.releasePointerCapture(ev.pointerId);
    } catch (_) {}
  };
  rail.addEventListener("pointerup", stopDrag);
  rail.addEventListener("pointercancel", stopDrag);
  /* 上下键 / 滚轮也能挪一档（键盘可达，鼠标滚轮就是「上下拉」最省事的一种）。 */
  rail.addEventListener("keydown", (ev) => {
    const node = textFsCurNode();
    if (!node) return;
    const k = ev.key;
    let next = null;
    if (k === "ArrowUp" || k === "ArrowRight") next = textNodeFontIndex(node) + 1;
    else if (k === "ArrowDown" || k === "ArrowLeft")
      next = textNodeFontIndex(node) - 1;
    else if (k === "Home") next = 0;
    else if (k === "End") next = max;
    if (next == null) return;
    ev.preventDefault();
    ev.stopPropagation();
    _textFsPushed = false;
    textFsSetIndex(next);
  });
  rail.addEventListener(
    "wheel",
    (ev) => {
      const node = textFsCurNode();
      if (!node || !ev.deltaY) return;
      ev.preventDefault();
      ev.stopPropagation();
      _textFsPushed = false;
      textFsSetIndex(textNodeFontIndex(node) + (ev.deltaY < 0 ? 1 : -1));
    },
    { passive: false },
  );
  return el;
}
function openTextFsPop(node, anchor) {
  if (!node) return;
  if (typeof closeNodePopsExcept === "function") closeNodePopsExcept("textFs");
  _textFsNodeId = node.id;
  const el = textFsPopEl();
  el.querySelector(".text-fs-head b").textContent = I18n.t("字号");
  el.querySelector('[data-act="close"]').setAttribute("aria-label", I18n.t("关闭"));
  const rail = el.querySelector(".text-fs-rail");
  rail.setAttribute("aria-label", I18n.t("字号（上下拖动，按档吸附）"));
  rail.title = I18n.t("上下拖动调整字号（按档吸附）");
  el.querySelector(".text-fs-hint").textContent = I18n.t(
    "上下拖动 · 按档吸附 · 编辑与预览同时生效",
  );
  el.classList.add("on");
  textFsSync(node);
  if (typeof nodePopAnchor === "function")
    nodePopAnchor(
      el,
      '.wf-node[data-nid="' + node.id + '"] .n-font-size',
      { w: 132, h: 210 },
      node.id,
    );
  if (typeof placeNodePop === "function") placeNodePop(el, anchor, el._popOpt);
}
function closeTextFsPop() {
  _textFsNodeId = "";
  const el = document.getElementById("textFsPop");
  if (el) el.classList.remove("on");
}
/* 头部「A」按钮：开着就收起，否则开字号浮层（编辑态与预览态同时生效）。 */
function textNodeFontButton(node) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "n-play n-font-size" + (textNodeFontSize(node) ? " on" : "");
  b.textContent = "A";
  const cur = textNodeFontSize(node);
  b.title =
    I18n.t("字号：") +
    (cur ? cur + " px" : textNodeFontLabel(0) + I18n.t("（默认）")) +
    I18n.t(" · 点击打开滑杆（上下拖，编辑与预览同时生效）");
  b.setAttribute("aria-label", I18n.t("调整字号"));
  b.onclick = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (_textFsNodeId === node.id) {
      closeTextFsPop();
      return;
    }
    openTextFsPop(node, b);
  };
  return b;
}

/* 浏览态正文的 **Markdown 预览块**（需求：失焦 / 未选中时这两处输入框的正文就该是 */
function browseMdPreviewEl(text, node) {
  if (
    typeof MTMdPreview === "undefined" ||
    !MTMdPreview ||
    typeof MTMdPreview.html !== "function"
  )
    return null; /* 模块缺席 → 调用方回落 browseTextEl（浏览器缓存了旧脚本时的兜底） */
  const raw = String(text == null ? "" : text);
  if (nodeViewIsEmpty(raw) || (typeof nodeViewIsLong === "function" && nodeViewIsLong(raw)))
    return browseTextEl(raw, node);
  let html = "";
  try {
    html = String(MTMdPreview.html(node, raw).html || "");
  } catch (_) {
    html = "";
  }
  if (!html) return browseTextEl(raw, node);
  const wrap = document.createElement("div");
  /* 文本节点这一面另有观感覆盖（行高 1.7 + 段距 6px + 层级序号计数器，见 canvas.css 的
     `.n-md-browse-txt` 段）；提示词框那一面（proc_text）不带这个标记，维持与它旁边
     .n-text 输入框同像素的旧口径。 */
  wrap.className =
    "node-text-view ntv-md n-view n-view-md md n-md-browse" +
    (node && node.kind === "input_text" ? " n-md-browse-txt" : "");
  /* 文本节点自选字号：内联写在壳上，段落 / 列表随 em 继承（标题与代码块在 canvas.css
     里已改成 em 相对字号），因此预览态和外框字号一起变。 */
  if (node && node.kind === "input_text") applyTextNodeFontSize(node, wrap);
  const body = document.createElement("div");
  /* 内层类名与 app-nodeview.js 的 Markdown 只读视图逐字相同（那里也是 .ntv-md 里装
     渲染产物、.md 挂在容器上）：排版与滚动口径因此完全复用，不另立一套。 */
  body.className = "ntv-md";
  body.innerHTML = html;
  /* `![](绝对路径)` 渲染出来是 <img src="E:/…">，Chromium 不认这种 src —— 换成 file:///
     （renderer/app-paste-shot.js 的 fixBoardImgs；只动本机绝对路径，相对引用 / http 不碰） */
  if (window.MTPasteShot && typeof window.MTPasteShot.fixBoardImgs === "function") {
    try {
      window.MTPasteShot.fixBoardImgs(body);
    } catch (_) {}
  }
  wrap.appendChild(body);
  return wrap;
}

/* 提示词只读视图：proc_text 走 Markdown 预览块（本轮需求），其余（proc_image 文生图）
   维持原来的 detectViewLang 口径 —— 本轮范围只到文本处理节点。 */
function browsePromptViewEl(node) {
  const raw = procPromptOf(node);
  if (node && node.kind === "proc_text") {
    const md = browseMdPreviewEl(raw, node);
    if (md) return md;
  }
  return browseTextEl(raw, node);
}

/* proc_text / proc_image：提示词只读视图（无「提示词 Prompt」标签、无输入框）
   + status 行；输出面板只留正文，按钮与拖宽条不渲染 */
function browseProcBody(node, body) {
  const pv = browsePromptViewEl(node);
  if (!pv) return false;
  const qBar = buildNodePlatformQuotaBar(node);
  if (qBar) body.appendChild(qBar);
  const row = document.createElement("div");
  row.className = "n-proc-row";
  const left = document.createElement("div");
  left.className = "n-proc-left";
  left.appendChild(pv);
  left.appendChild(browseStatusEl(node));
  row.appendChild(left);
  const out = browseProcOutEl(node);
  if (out) {
    row.appendChild(out);
    /* 与编辑态同口径：OUTPUT 出现就把板身加宽，DOM 宽度由 nodeElement 写回 */
    node.w = snapDim(Math.max(node.w, procMinNodeW(node.outW)), minWFor(node));
  }
  body.appendChild(row);
}
NODE_BROWSE_BODY.proc_text = browseProcBody;
NODE_BROWSE_BODY.proc_image = browseProcBody;
NODE_BROWSE_BODY.proc_video = browseProcBody;
NODE_BROWSE_BODY.proc_tts = browseProcBody;

/* 智能任务节点：会话框（上框）在列里的那只**弹性项** —— app-assist.js 的轮次轨壳 */
function agentConvFlexItem(conv) {
  const p = conv && conv.parentElement;
  return p && p.classList && p.classList.contains("hist-scroll-wrap") ? p : conv;
}
/* 把 node.convH 落到某只弹性项上（**内联样式**：`.wf-node.browse .n-view > * { flex:none }` */
function agentConvItemApply(item, node) {
  if (!item || !item.style) return;
  const h = Math.max(72, Math.round(Number(node && node.convH) || 200));
  item.style.flex = "0 1 " + h + "px";
  item.style.minHeight = "72px";
  item.style.minWidth = "0";
}
/* 渲染态：壳还没套上（ensureHistRail 要等元素入文档后一帧），此刻列的弹性项就是会话框
   自己 —— 先按上面的姿势落在它身上，并把它记在 data-conv-h 上（供壳套上时接手）。 */
function agentConvHeightApply(conv, node) {
  if (!conv) return;
  if (conv.dataset) conv.dataset.convH = String(
    Math.max(72, Math.round(Number(node && node.convH) || 200)),
  );
  agentConvItemApply(conv, node);
}
/* 轮次轨壳套上时由 app-assist.js 的 ensureHistRail 调用：高度真源搬到**壳**上
   （壳才是列的弹性项），会话框自己回落到「随壳拉伸、不自己撑高、不自己撑宽」。 */
function agentConvShellApply(wrap) {
  const conv = wrap && wrap.firstElementChild;
  if (!conv || !conv.classList || !conv.classList.contains("agent-conv")) return;
  agentConvItemApply(wrap, { convH: Number(conv.dataset && conv.dataset.convH) || 200 });
  conv.style.flex = "1 1 auto";
  conv.style.minHeight = "0";
  conv.style.minWidth = "0";
}

/* agent_task（预览态 = 未选中）：**与焦点态同一套版式** —— */
NODE_BROWSE_BODY.agent_task = function (node, body) {
  if (typeof agentConvListEl !== "function") return false;
  const row = document.createElement("div");
  row.className = "n-proc-row";
  const left = document.createElement("div");
  left.className = "n-proc-left n-agent-split";
  /* ① 会话区（上栏）：给足自己的高度，超了在区内滚（预览态照旧能滚、能展开看） */
  const conv = agentConvListEl(node);
  conv.dataset.vbox = "convH";
  /* 轮次轨的壳（app-assist.js 的 ensureHistRail 给 .agent-conv 套一层 .hist-scroll-wrap）：
     壳一帧后套上，那时高度由 agentConvShellApply 接到壳上（此刻先落在会话框自己身上）。 */
  const wrap = conv.parentNode;
  if (wrap && wrap.classList && wrap.classList.contains("hist-scroll-wrap"))
    wrap.classList.add("is-flex-fill");
  agentConvHeightApply(conv, node);
  left.appendChild(conv);
  /* ② 上下两框之间那**唯一一根** splitter：两态都挂，拖它写同一个 node.convH。
     旧写法是把把手 append 进会话框、绝对定位在它上沿 —— 那根已按需求移除。 */
  if (typeof vResizeHandleEl === "function")
    left.appendChild(vResizeHandleEl(node, "convH", 72, 520));
  /* ③ 输入框（下栏）：只读、高度按内容自动增高 */
  const f3 = document.createElement("label");
  f3.className = "n-field n-prompt";
  f3.style.flex = "none";
  f3.style.position = "relative";
  const ta = document.createElement("textarea");
  ta.className = "n-text";
  ta.spellcheck = false;
  ta.readOnly = true;
  ta.value = procPromptOf(node);
  ta.placeholder = I18n.t("（空）点击节点即可编辑任务");
  ta.title = I18n.t("预览形态：任务文本只读；点选本节点即可编辑并发送");
  ta.style.resize = "none";
  /* 只读任务框**不挡事件**：点它必须冒泡到节点自己的 mousedown，走「点选 → 切编辑态 →
     聚焦真正的输入框」那条唯一路径。早先这里 stopPropagation，点进框里永远选不中节点，
     节点就一直观在预览形态、框永远只读 —— 用户报的「智能节点点进去无法输入文字」。 */
  if (typeof mountPromptTextarea === "function")
    mountPromptTextarea(f3, ta, node, () => {}, { refs: false });
  else f3.appendChild(ta);
  if (typeof promptAutoGrowBind === "function") promptAutoGrowBind(ta);
  left.appendChild(f3);
  /* ④ status 行（与编辑态同一个 id，状态刷新照常命中） */
  left.appendChild(browseStatusEl(node));
  /* ⑤ 输出折叠区：与焦点态同一份实现、同一个展开记忆（S.agentTaskOutOpen） */
  const r = selResult(node);
  const liveDsh = !!(
    node.running &&
    typeof isDshTask === "function" &&
    isDshTask(node)
  );
  if (
    typeof agentTaskOutFoldEl === "function" &&
    (liveDsh || (r && (r.output || r.batchOutputs || r.error)))
  ) {
    left.appendChild(agentTaskOutFoldEl(node, r, liveDsh));
  }
  row.appendChild(left);
  body.appendChild(row);
  if (typeof scrollAgentConv === "function") scrollAgentConv(node);
};

/* save：路径显示为等宽只读文本（「浏览 / 位置 / 打开」按钮与自动保存勾选不渲染），
   预览区照旧保留（含各媒体类型的填充 id，保存后 fillPreviews 正常回填） */
NODE_BROWSE_BODY.save = function (node, body) {
  const media = savePreviewMedia(node);
  const pRow = document.createElement("div");
  pRow.className = "sv-path";
  pRow.style.alignItems = "flex-start";
  pRow.appendChild(
    browseBriefEl(
      typeof savePathDisplay === "function" ? savePathDisplay(node) : node.savePath,
      node,
      {
        mono: true,
        empty: I18n.t("（空）"),
      },
    ),
  );
  body.appendChild(pRow);

  const emptyEl = (txt) => {
    const e = document.createElement("div");
    e.className = "sv-empty";
    e.id = "svempty-" + node.id;
    e.textContent = txt;
    return e;
  };
  const prev = document.createElement("div");
  prev.className = "sv-prev";
  if (!saveMediaCertain(node) && !node.savedPath) {
    prev.appendChild(
      emptyEl(I18n.t("尚未连接输入（接入后将按类型自动决定文件格式）")),
    );
  } else if (media === "midi") {
    const dm = document.createElement("button");
    dm.type = "button";
    dm.className = "sv-pdf" + (node.savedPath ? "" : " is-empty");
    dm.id = "svmidi-" + node.id;
    const ico = document.createElement("span");
    ico.className = "sv-pdf-ico";
    ico.innerHTML =
      (typeof MTKindIcons !== "undefined" &&
        MTKindIcons &&
        MTKindIcons.SVG &&
        MTKindIcons.SVG.audio_to_midi) ||
      "";
    const cap = document.createElement("span");
    cap.className = "sv-pdf-name";
    cap.id = "svmidiname-" + node.id;
    const shown = node.savedPath
      ? fileName(node.savedPath)
      : savePathDisplay(node)
        ? fileName(savePathDisplay(node))
        : I18n.t("待保存 MIDI（.mid）");
    cap.textContent = shown;
    dm.title = node.savedPath
      ? I18n.t("点击打开 MIDI 文件：") + node.savedPath
      : I18n.t("还没有保存 MIDI——点节点上的 ▶ 保存");
    dm.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (!node.savedPath) {
        toast(I18n.t("还没有保存 MIDI——点节点上的 ▶ 保存"), "warn");
        return;
      }
      if (window.api && window.api.shellOpenPath)
        window.api.shellOpenPath(String(node.savedPath));
    });
    dm.appendChild(ico);
    dm.appendChild(cap);
    prev.appendChild(dm);
  } else if (media === "text") {
    const pre = document.createElement("pre");
    pre.id = "svpre-" + node.id;
    pre.textContent = I18n.t("尚未保存");
    prev.appendChild(pre);
  } else if (media === "pdf") {
    /* PDF：预览态不渲染预览图 —— PDF 当不了图片显示，保留 <img> 只会是一块空图；
       这里只列一行文件名。打开动作在节点头部的 PDF 图标小按钮上（浏览态唯一可点处）。 */
    const nm = document.createElement("div");
    nm.className = "sv-pdf-file" + (node.savedPath ? "" : " is-empty");
    nm.id = "svpdfname-" + node.id;
    nm.textContent = savePdfNameText(node);
    nm.title = node.savedPath || "";
    prev.appendChild(nm);
  } else if (media === "audio" || media === "video") {
    /* 音频用方角波形预览器（点波形试听）；视频先给**首帧静图**，点一下才在原地换成
       池化播放器并自动播放（renderer/app-mediaview.js 的 mediaViewPoster）——
       一屏十几颗视频节点不会各开一个 demuxer + 一层 VIDEO 帧纹理。 */
    if (media === "video") {
      mediaViewPoster(prev, {
        id: "svvid-" + node.id,
        path: node.savedPath || "",
        bust: node.savedAt || 0,
      });
    } else {
      const el = wavePreviewCreate("svaud-" + node.id);
      el.preload = "metadata";
      if (node.savedPath) el.dataset.path = node.savedPath;
      mediaViewAttach(el, prev, node.savedPath || "");
    }
    if (!node.savedPath)
      prev.appendChild(
        emptyEl(
          media === "audio"
            ? I18n.t("尚未保存（指定路径后点击 ▶，预览显示音频）")
            : I18n.t("尚未保存（指定路径后点击 ▶，预览显示视频）"),
        ),
      );
  } else if (media === "image" && isBatch(node) && node.savedPaths && node.savedPaths.length) {
    const thumbs = document.createElement("div");
    thumbs.className = "sv-thumbs";
    thumbs.id = "svthumbs-" + node.id;
    node.savedPaths.slice(0, 6).forEach((p, i) => {
      const img = document.createElement("img");
      img.className = "sv-thumb";
      img.dataset.idx = String(i);
      img.dataset.path = p;
      img.alt = fileName(p);
      img.title = p;
      bindImagePreview(img, p, fileName(p));
      bindImgSaveAs(img);
      thumbs.appendChild(img);
    });
    prev.appendChild(thumbs);
    if (node.savedPaths.length > 6) {
      const note = document.createElement("div");
      note.className = "sv-note";
      note.textContent =
        I18n.t("… 共 ") + node.savedPaths.length + I18n.t(" 个文件");
      prev.appendChild(note);
    }
  } else if (media === "image") {
    const img = document.createElement("img");
    img.id = "svimg-" + node.id;
    img.style.display = node.savedPath ? "" : "none";
    if (node.savedPath) {
      img.dataset.path = node.savedPath;
      bindImagePreview(img, node.savedPath, fileName(node.savedPath));
      bindImgSaveAs(img);
    }
    prev.appendChild(img);
    if (!node.savedPath)
      prev.appendChild(
        emptyEl(I18n.t("尚未保存（指定路径后点击 ▶，预览显示所保存的图像）")),
      );
  } else {
    prev.appendChild(
      emptyEl(
        node.savedPath ? fileName(node.savedPath) : I18n.t("尚未保存"),
      ),
    );
  }
  body.appendChild(prev);
};

/* asset：浏览态（未选中）＝**轻量摘要**，只列「素材名 + 每条内容标题 + 类型徽标」， */
/** 已连接条目的只读缩略图（图像 / 视频）。只读：不挂按钮、不绑预览灯箱、不写库。
 *  取数走素材库的条目视图缓存（app-assets.js 的 assetItemViewGet / assetItemViewLoad）：
 *  缓存没命中就先显示「读取中…」并等一次读取，**读到后原地换掉这一块**（settled=true）。
 *  为什么不用「等 assetViewRerenderSoon 那次重绘」：画布复用通道按结构签名保留旧 DOM，
 *  占位会一直挂着（真机自验复现）。读不到一律退成一行灰字，绝不把缩略图缺失弄成空白块。 */
function assetBrowseThumbEl(node, it, lost, settled) {
  const box = document.createElement("div");
  box.className = "n-view-asset-thumb " + it.type;
  const ghost = (txt) => {
    const g = document.createElement("div");
    g.className = "n-view-asset-ghost";
    g.textContent = txt;
    box.appendChild(g);
    return box;
  };
  if (lost) return ghost(I18n.t("素材失联"));
  const aid = String(node.assetId || "");
  const iid = String(it.id || "");
  let view = null;
  try {
    view = typeof assetItemViewGet === "function" ? assetItemViewGet(aid, iid) : null;
  } catch (_) {
    view = null;
  }
  /* 缓存没命中：先给「读取中…」，读到后**只替换这一块**（原地换掉占位）——
     不能指望 assetViewRerenderSoon 那次整幅重绘来补：renderCanvas 的复用通道会
     按签名原样留下旧 DOM，占位会一直挂在画布上（真机自验复现：预览态一直「读取中…」）。 */
  if (!view || view.loading) {
    if (!settled) {
      try {
        const wait =
          typeof assetItemViewLoaded === "function"
            ? assetItemViewLoaded
            : typeof assetItemViewLoad === "function"
              ? assetItemViewLoad
              : null;
        if (wait) {
          Promise.resolve(wait(aid, iid))
            .catch(() => null)
            .then(() => {
              if (!box || !box.parentNode) return;
              box.parentNode.replaceChild(
                assetBrowseThumbEl(node, it, false, true),
                box,
              );
            });
        }
      } catch (_) {}
      return ghost(I18n.t("读取中…"));
    }
    return ghost(I18n.t("读取失败"));
  }
  if (view.missing) return ghost(I18n.t("读取失败"));
  const p = String(view.absPath || "").trim();
  if (!p) return ghost(I18n.t("（无内容）"));
  /* 文件读到了但解码失败（格式不支持 / 文件被删）：缩略图让位给同一行灰字 */
  const bad = () => {
    if (el) el.style.display = "none";
    const g = document.createElement("div");
    g.className = "n-view-asset-ghost";
    g.textContent = I18n.t("读取失败");
    box.appendChild(g);
  };
  let el = null;
  try {
    if (it.type === "video") {
      /* 首帧静图：走主进程缩略图协议 host=video（ffmpeg 抽一帧、长边 ≤ 640），
         连 <video> 都不建 —— 浏览态可能一屏十几颗素材节点，不必各开一个 demuxer
         再解出一层视频帧纹理。纯只读：点击选中节点进编辑态（由节点根既有链路处理）。 */
      const v = document.createElement("img");
      v.className = "n-view-asset-el";
      v.alt = it.title || "";
      v.draggable = false;
      v.addEventListener("error", bad);
      v.src =
        typeof mediaPosterUrl === "function"
          ? mediaPosterUrl(p, "", 640)
          : typeof thumbUrlWithBust === "function"
            ? thumbUrlWithBust(p)
            : window.api.toFileUrl(p);
      el = v;
    } else {
      const img = document.createElement("img");
      img.className = "n-view-asset-el";
      img.alt = it.title;
      img.draggable = false;
      img.addEventListener("error", bad);
      img.src = thumbUrlWithBust(p);
      el = img;
    }
  } catch (_) {
    return ghost(I18n.t("读取失败"));
  }
  box.appendChild(el);
  return box;
}
/** 已连接**文本**条目的只读正文预览（浏览态）。与图像 / 视频缩略图同位（标题行下方）、同高
 *  （限高 120px，长文在框内滚动，节点尺寸不动）；纯展示 —— 不挂按钮、不写库、不解析 Markdown。
 *  取数 / 占位替换口径与 assetBrowseThumbEl 一模一样：缓存没命中先「读取中…」，
 *  读到后**原地换掉这一块**（画布复用通道按签名保留旧 DOM，等不到那次整幅重绘）。 */
function assetBrowseTextEl(node, it, lost, settled) {
  const box = document.createElement("div");
  box.className = "n-view-asset-pvtext";
  const ghost = (txt) => {
    const g = document.createElement("div");
    g.className = "n-view-asset-ghost";
    g.textContent = txt;
    box.appendChild(g);
    return box;
  };
  if (lost) return ghost(I18n.t("素材失联"));
  const aid = String(node.assetId || "");
  const iid = String(it.id || "");
  let view = null;
  try {
    view = typeof assetItemViewGet === "function" ? assetItemViewGet(aid, iid) : null;
  } catch (_) {
    view = null;
  }
  if (!view || view.loading) {
    if (!settled) {
      try {
        const wait =
          typeof assetItemViewLoaded === "function"
            ? assetItemViewLoaded
            : typeof assetItemViewLoad === "function"
              ? assetItemViewLoad
              : null;
        if (wait) {
          Promise.resolve(wait(aid, iid))
            .catch(() => null)
            .then(() => {
              if (!box || !box.parentNode) return;
              box.parentNode.replaceChild(
                assetBrowseTextEl(node, it, false, true),
                box,
              );
            });
        }
      } catch (_) {}
      return ghost(I18n.t("读取中…"));
    }
    return ghost(I18n.t("读取失败"));
  }
  if (view.missing) return ghost(I18n.t("读取失败"));
  const txt = String(view.text == null ? "" : view.text);
  if (!txt.trim()) return ghost(I18n.t("（无内容）"));
  /* 正文原样当纯文本铺（pre-wrap 保留换行）：不渲染 Markdown / 不认 @引用 —— 这里只是「看一眼」。 */
  box.textContent = txt;
  box.title = I18n.t(
    "这条正文正被引用（输出端子已连出）· 点选本节点后可编辑",
  );
  return box;
}
NODE_BROWSE_BODY.asset = function (node, body) {
  const items = assetItems(node);
  const bound = String(node.assetId || "").trim();
  const lost = !!(
    bound &&
    typeof assetNodeIsLost === "function" &&
    assetNodeIsLost(node)
  );
  /* 空壳（未绑定）与内容无关，照旧给「绑定… / 上传…」入口 —— 刚建出来的节点不给入口
     等于让人先猜「点一下才有按钮」。 */
  if (!bound) {
    body.appendChild(
      assetBindBox(
        node,
        I18n.t("未绑定素材"),
        I18n.t("绑定后未选中只显示内容标题；点选本节点才逐条展开内容本体。"),
        false,
      ),
    );
    return;
  }
  if (!items.length) {
    const g = document.createElement("div");
    g.className = "n-view n-view-empty";
    g.textContent = I18n.t("该素材还没有内容：点选本节点后逐条查看 / 添加");
    body.appendChild(g);
    return;
  }
  /* 失联：先给一句去向，条目清单照样列（已连接条目的缩略图位显示「素材失联」）——
     端子与连线原样保留，重绑入口在节点头部 / 右键。 */
  if (lost) {
    const g = document.createElement("div");
    g.className = "n-view n-view-empty";
    g.textContent = I18n.t("素材失联：点选本节点后看详情 / 重新绑定");
    body.appendChild(g);
  }
  const list = document.createElement("div");
  list.className = "n-view n-view-assets";
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const row = document.createElement("div");
    row.className = "n-view-asset";
    /* 标题行（标题 + 类型徽标）恒在：缩略图只追加在它下面，混排时一眼分得清哪条在展开 */
    const hd = document.createElement("div");
    hd.className = "n-view-asset-hd";
    const nm = document.createElement("div");
    nm.className = "n-view-asset-name";
    nm.textContent = it.title;
    nm.title =
      I18n.t("内容端子 ") +
      (i + 1) +
      " · " +
      assetItemTypeLabel(it.type) +
      "\n" +
      I18n.t("点选本节点后查看 / 编辑内容本体");
    hd.appendChild(nm);
    const kind = document.createElement("span");
    kind.className = "n-asset-kind " + it.type;
    kind.textContent = assetItemTypeLabel(it.type);
    hd.appendChild(kind);
    row.appendChild(hd);
    /* 只有「文本 / 图像 / 视频」且「输出端子真的有数据线接出」的条目才展开只读预览（见上方注释）：
       图像 / 视频给缩略图，文本给正文预览，音频没有可展开的形态；未连接的条目保持单行标题。 */
    const wantsPreview =
      it.type === "image" || it.type === "video" || it.type === "text";
    const connected =
      wantsPreview &&
      typeof assetOutPortOccupied === "function" &&
      assetOutPortOccupied(node, i);
    if (connected)
      row.appendChild(
        it.type === "text"
          ? assetBrowseTextEl(node, it, lost)
          : assetBrowseThumbEl(node, it, lost),
      );
    list.appendChild(row);
  }
  body.appendChild(list);
};

/* 数组（批量）参数：值是一串而不是一个 —— 参数摘要里在名字后标 ×N。
   参数上可能带的数组标记（array / arr / list / batch / repeat 任一为真，或 kind 含
   array / list）在这里认一次，别处不再各写各的判定。 */
function fnBrowseParamIsArray(p) {
  if (!p) return false;
  if (p.array || p.arr || p.list || p.batch || p.repeat) return true;
  return /array|list/i.test(String(p.kind || ""));
}

/* 某个输入端子当前挂了几条「数据线」—— 数组端子徽标（参考图 ×3）的计数真源。
   口径与端子占用判定一致：壳层（工具＝超级变体）只数外侧入线，其余数全部非关系线；
   控制源那条线不算数据（数组端子挂的是数据线）。 */
function fnToolInPortWireCount(node, idx) {
  if (!node || !S.wf) return 0;
  const i = Number(idx) || 0;
  const wires =
    node.kind === "super" && typeof superExternalInWiresAll === "function"
      ? superExternalInWiresAll(node)
      : (S.wf.wires || []).filter((w) => w && !w.rel && w.to === node.id);
  let n = 0;
  for (const w of wires) {
    if (!w) continue;
    if ((Number(w.toIndex) || 0) !== i) continue;
    if (typeof wireFromIsControl === "function" && wireFromIsControl(w)) continue;
    n++;
  }
  return n;
}

/* 数组端子第 k 条数据线（k 从 0 起）：槽位端子组的每个槽 = 一条已挂的数据线。
   槽序与 fnToolInPortWireCount 同一口径（壳层只数外侧入线；跳过控制源与关系线），
   顺序按画布连线数组（即接线先后）。k 越界 / 非数组场景返回 null。 */
function fnToolInPortWireAt(node, idx, k) {
  if (!node || !S.wf) return null;
  const i = Number(idx) || 0;
  const kk = Number(k);
  const wires =
    node.kind === "super" && typeof superExternalInWiresAll === "function"
      ? superExternalInWiresAll(node)
      : (S.wf.wires || []).filter((w) => w && !w.rel && w.to === node.id);
  let n = 0;
  for (const w of wires) {
    if (!w) continue;
    if ((Number(w.toIndex) || 0) !== i) continue;
    if (typeof wireFromIsControl === "function" && wireFromIsControl(w)) continue;
    if (n === kk) return w;
    n++;
  }
  return null;
}

/* 断开数组端子第 k 条数据线（k 从 0 起）：只移除那一条，其它槽位线原样保留。
   与 fnToolInPortWireAt 同一取线口径。返回是否真的断了一条。 */
function fnToolInPortWireRemoveAt(node, idx, k) {
  if (!node || !S.wf || !Array.isArray(S.wf.wires)) return false;
  const w = fnToolInPortWireAt(node, idx, k);
  if (!w) return false;
  S.wf.wires = S.wf.wires.filter((x) => x !== w);
  return true;
}

/* 参数摘要一行（只读）：入参 a、b（图像）、c×N ／ 出参 …，空表显示「—」。
   与编辑态「设置」面板同一口径（参数名即端子名），这里只是不给改。 */
function fnBrowseParamLine(label, list) {
  const el = document.createElement("div");
  el.className = "n-view-brief";
  el.style.flex = "none";
  el.style.minHeight = "0";
  el.style.fontSize = "11.5px";
  el.style.lineHeight = "1.45";
  el.style.opacity = ".8";
  el.style.whiteSpace = "nowrap";
  el.style.overflow = "hidden";
  el.style.textOverflow = "ellipsis";
  const txt =
    label +
    " " +
    (list.length
      ? list
          .map(
            (p) =>
              String(p.name || "").trim() +
              (fnBrowseParamIsArray(p) ? "×N" : "") +
              (String(p.kind || "text") === "image" ? I18n.t("（图像）") : ""),
          )
          .join("、")
      : "—");
  el.textContent = txt;
  el.title = txt;
  return el;
}

/* function：未选中只显示内容 —— 函数名 / 描述、入参与出参摘要（数组参数标 ×N）、 */
NODE_BROWSE_BODY.function = function (node, body) {
  ensureFnToolNodeState(node);
  const oneLine = (txt) =>
    String(txt == null ? "" : txt).replace(/\s+/g, " ").trim();
  const fname = oneLine(node.fnName);
  const fdesc = oneLine(node.description);
  const nameEl = document.createElement("div");
  nameEl.className = "n-view-brief";
  nameEl.style.flex = "none";
  nameEl.style.minHeight = "0";
  nameEl.style.fontSize = "12.5px";
  nameEl.style.fontWeight = "600";
  nameEl.style.lineHeight = "1.45";
  nameEl.style.whiteSpace = "nowrap";
  nameEl.style.overflow = "hidden";
  nameEl.style.textOverflow = "ellipsis";
  nameEl.textContent = fname || node.title || I18n.t("（未命名函数）");
  if (fname) nameEl.title = fname;
  body.appendChild(nameEl);
  if (fdesc) {
    const d = document.createElement("div");
    d.className = "n-view-brief";
    d.style.flex = "none";
    d.style.minHeight = "0";
    d.style.fontSize = "11.5px";
    d.style.lineHeight = "1.45";
    d.style.color = "var(--muted)";
    d.style.whiteSpace = "nowrap";
    d.style.overflow = "hidden";
    d.style.textOverflow = "ellipsis";
    d.textContent = fdesc;
    d.title = fdesc;
    body.appendChild(d);
  }
  body.appendChild(
    fnBrowseParamLine(I18n.t("入参"), fnToolParamList(node, "in")),
  );
  body.appendChild(
    fnBrowseParamLine(I18n.t("出参"), fnToolParamList(node, "out")),
  );
  /* 「哪个入参没取到值」在浏览态也要看得见：未选中的卡片是用户最常扫一眼的形态，
     提示只在编辑态出现等于白写（同一份 fnToolInputNotesEl，建卡片时自己重算）。 */
  body.appendChild(fnToolInputNotesEl(node));
  /* 代码正文：语言锁 plain（JS 常被自动判定误认成 md / yaml），等宽小字、
     无行号槽无格式化条；flex:1 吃满剩余高度，超高在 .n-view 这一层自己滚 */
  const code = browseTextEl(functionCodeOf(node), node, { lang: "plain" });
  if (!code) return false;
  code.style.fontFamily = "var(--mono)";
  code.style.fontSize = "11.5px";
  code.style.lineHeight = "1.5";
  body.appendChild(code);
  /* 状态行与输出摘要：文案与编辑态逐字一致（复用同一批 i18n 键），只读不可点 */
  const st = document.createElement("div");
  st.className = "n-status" + (node.running ? " run" : node.error ? " err" : "");
  st.id = "st-" + node.id;
  if (node.running) st.textContent = I18n.t("运行中…");
  else if (node.error) st.textContent = "✕ " + node.error;
  else if (node.ranAt) st.textContent = I18n.t("已运行 ") + fmtTime(node.ranAt);
  else st.textContent = I18n.t("待运行 · 编辑 JS · 点头部 ▶ 执行");
  st.title = st.textContent;
  body.appendChild(st);
  const sum = fnToolOutSummaryEl(node);
  if (sum) body.appendChild(sum);
  const pv = fnToolOutPreviewEl(node);
  if (pv) body.appendChild(pv);
};

/* ── 函数 / 工具节点 body（参数即端子 · 设置面板） ────────────────── */
/* 运行输出摘要：节点 output（文本 / path）压成一行的只读小字 */
function fnToolOutSummaryEl(node) {
  const o = node && node.output;
  if (!o || node.error) return null;
  const raw =
    o.text != null ? o.text : o.path ? o.path : o.content != null ? o.content : "";
  if (!raw) return null;
  const el = document.createElement("div");
  el.style.flex = "none";
  el.style.whiteSpace = "nowrap";
  el.style.overflow = "hidden";
  el.style.textOverflow = "ellipsis";
  el.style.fontSize = "11.5px";
  el.style.opacity = ".85";
  /* 输出为媒体端子时标明类型（以实际值为主，其次看端子声明），
     避免那串路径被当成普通文本结果 */
  const outKind =
    String(o.kind || "") && String(o.kind || "") !== "text"
      ? String(o.kind || "")
      : fnToolPortKind(node, "out", 0);
  const isMediaOut = outKind === "image" || outKind === "video" || outKind === "audio";
  el.textContent =
    "✓ " +
    (isMediaOut ? fnToolPortKindLabel(outKind) : "") +
    clipStr(String(raw).replace(/\s+/g, " ").trim(), 160);
  el.title = String(raw);
  /* 引擎按端子声明类型归一值时记下的提示（如「文本端子拿到图像 → 取其路径作文本」）：
     值没丢，只是换了形状，摘要里点一句，免得用户以为输出被吞了 */
  const fixes = Array.isArray(node._portKindFix)
    ? node._portKindFix.filter(Boolean)
    : [];
  if (fixes.length) {
    el.textContent += "  ⚠ " + clipStr(String(fixes[fixes.length - 1]), 40);
    el.title += "\n" + fixes.join("\n");
    el.style.color = "#e0a94a";
  }
  return el;
}

/* 工具 / 函数节点的媒体预览（图像 / 视频 / 音频 三种端子类型共用一处）：
   图像 = <img> + 既有预览绑定，视频 = 池化播放器，音频 = 方角波形预览器。
   返回真正挂进 host 的元素；类型不认识 / 路径为空返回 null（调用方据此不画）。 */
function fnToolMediaPreview(host, kind, path) {
  const p = String(path || "");
  if (!host || !p) return null;
  const k = typeof fnToolNormPortKind === "function" ? fnToolNormPortKind(kind) : "text";
  let url = p;
  try {
    if (window.api && typeof window.api.toFileUrl === "function") url = window.api.toFileUrl(p);
  } catch (_) {}
  if (k === "image") {
    const img = document.createElement("img");
    img.className = "n-fnmedia";
    img.src = typeof thumbUrlWithBust === "function" ? thumbUrlWithBust(p) : url;
    if (typeof bindImagePreview === "function") bindImagePreview(img, p, "");
    host.appendChild(img);
    return img;
  }
  if (k === "video") {
    /* 先给首帧静图，点一下才在原地换池化播放器（renderer/app-mediaview.js 的 mediaViewPoster） */
    if (typeof mediaViewPoster === "function")
      return mediaViewPoster(host, { cls: "n-fnmedia", path: p });
    const v = mediaViewCreate(document.createElement("video"), { cls: "n-fnmedia", path: p });
    v.controls = true;
    v.preload = "metadata";
    if (typeof mediaSetVideoSrc === "function") mediaSetVideoSrc(v, url, p);
    else v.src = url;
    if (typeof mediaViewAttach === "function") mediaViewAttach(v, host, p);
    else host.appendChild(v);
    return v;
  }
  if (k === "audio") {
    const a = wavePreviewCreate("");
    a.classList.add("n-fnmedia");
    if (typeof wavePreviewSetSource === "function") wavePreviewSetSource(a, p, "");
    host.appendChild(a);
    return a;
  }
  return null;
}

/* 函数节点输出的媒体预览（只读）：值来自 node.output（{kind,path}）。
   与端子声明无关 —— 只看这次运行真的产出了哪种媒体，没有就不画。 */
function fnToolOutPreviewEl(node) {
  if (!node || node.error || node.running) return null;
  const o = node && node.output;
  if (!o || typeof o !== "object") return null;
  const kind = String(o.kind || "");
  const path = String(o.path || "");
  if (!path) return null;
  if (kind !== "image" && kind !== "video" && kind !== "audio") return null;
  const host = document.createElement("div");
  host.style.cssText =
    "flex:none;display:flex;max-height:130px;overflow:hidden;border-radius:6px";
  return fnToolMediaPreview(host, kind, path) ? host : null;
}

/* 「这个入参没取到值」的提示块（工具 / 函数节点卡片各一行）： */
function fnToolShellInputNotes(node) {
  const out = [];
  if (!node || !isToolNode(node) || !S.wf) return out;
  for (const n of S.wf.nodes || []) {
    if (!n || n === node) continue;
    if (String(n.parentSuperId || "") !== String(node.id)) continue;
    if (!isFnToolNode(n)) continue;
    const got =
      typeof computeWireInputNotes === "function" ? computeWireInputNotes(n) : [];
    for (const s of Array.isArray(got) ? got : []) {
      const t = String(s || "").trim();
      if (t && out.indexOf(t) < 0) out.push(t);
    }
  }
  return out;
}
function fnToolInputNotesEl(node) {
  const host = document.createElement("div");
  host.style.flex = "none";
  if (!node) return host;
  const isTool = typeof isToolNode === "function" && isToolNode(node);
  /* 工具节点：先在内部子图上重算一遍（壳收起时那些卡片不建，_inputNotes 可能是旧的 / 空的），
     再拿它自己的外侧端子预检一次 —— 两者说的是同一件事的两头，命名有重叠就只留一条，
     顺序上内部那条优先（它沿壳上溯，点的是用户真正该改的那个节点）。 */
  const inner = isTool ? fnToolShellInputNotes(node) : [];
  if (typeof computeWireInputNotes === "function") computeWireInputNotes(node);
  /* 壳内子节点（以及壳自己）上「来源是父壳、且壳那个外侧端子还没接线」的那几条：不是 */
  const bare = [];
  const addBare = (n) => {
    if (!n || typeof fnInputBareShellPorts !== "function") return;
    for (const p of fnInputBareShellPorts(n) || [])
      if (p && bare.indexOf(p) < 0) bare.push(p);
  };
  addBare(node);
  if (isTool && S.wf) {
    for (const n of S.wf.nodes || []) {
      if (!n || n === node) continue;
      if (String(n.parentSuperId || "") !== String(node.id)) continue;
      if (!isFnToolNode(n)) continue;
      addBare(n);
    }
  }
  const isBareNote = (s) => {
    const t = String(s || "");
    return bare.some((p) => t.indexOf("「" + p + "」") >= 0);
  };
  const seen = [];
  const key = (s) => {
    const m = /「([^」]*)」/.exec(String(s || ""));
    return m ? m[1] : String(s || "");
  };
  const push = (s) => {
    const t = String(s || "").trim();
    if (!t || isBareNote(t)) return;
    const k = key(t);
    if (seen.some((x) => key(x) === k)) return;
    seen.push(t);
  };
  for (const s of inner) push(s);
  for (const s of Array.isArray(node._inputNotes) ? node._inputNotes : []) push(s);
  if (!seen.length) return host;
  const notes = seen;
  const box = document.createElement("div");
  box.style.cssText =
    "font-size:10.5px;line-height:1.35;color:#e8bf5a;background:rgba(232,191,90,.12);border:1px solid rgba(232,191,90,.4);border-radius:5px;padding:3px 6px";
  const head = document.createElement("div");
  head.textContent =
    I18n.t("入参没取到值（") +
    notes.length +
    I18n.t(" 个）：") +
    clipStr(String(notes[0]), 120) +
    (notes.length > 1 ? "  …" : "");
  /* 完整清单（含每一条的为什么）进悬浮提示，卡片上不被撑爆 */
  head.title = notes.join("\n");
  box.appendChild(head);
  host.appendChild(box);
  return host;
}

/* body 只读摘要行：入参 / 出参一览（顺序 = 端子顺序 · 图像与数组端子标出来）。
   参数编辑整块搬进「设置」跳窗后，卡片上仍要一眼看清端子契约，所以留这两行。 */
function fnToolIoSummaryLine(node, dir) {
  const isIn = dir === "in";
  const list = fnToolParamList(node, dir);
  const d = document.createElement("div");
  d.className = "n-fnio";
  d.style.flex = "none";
  d.style.fontSize = "11.5px";
  d.style.opacity = ".75";
  d.style.overflow = "hidden";
  d.style.textOverflow = "ellipsis";
  d.style.whiteSpace = "nowrap";
  d.textContent =
    (isIn ? I18n.t("入参") : I18n.t("出参")) +
    " " +
    (list.length
      ? list
          .map(
            (p) =>
              (p.name || "—") +
              (String(p.kind || "text") === "image" ? I18n.t("（图像）") : "") +
              (isIn && p.list === true ? I18n.t("（数组·多条线）") : ""),
          )
          .join("、")
      : "—");
  d.title = d.textContent;
  return d;
}

/* 函数节点脚手架：按当前 inputs / outputs 参数名产出 JS 模板（js-exec 契约：
   入参对象 input = { 参数名: 值 }，return 的对象键 = 输出参数名）。
   只由「生成脚手架」按钮触发写入；参数增删不实时改写代码。 */
const FN_SCAFFOLD_ID_RE = /^[$_\p{L}][$_\p{L}\p{N}]*$/u;
function fnScaffoldCode(node) {
  ensureFnToolNodeState(node);
  const fname = String(node.fnName || node.title || "").trim();
  const fdesc = String(node.description || "").trim();
  const ins = fnToolParamList(node, "in");
  const outs = fnToolParamList(node, "out");
  const taken = {};
  /* 参数名 → 可编辑的局部变量名（中文名本身合法；非法字符转 _，重名加后缀） */
  const toVar = (raw, i, prefix) => {
    let v = String(raw == null ? "" : raw)
      .trim()
      .replace(/[^\p{L}\p{N}_$]+/gu, "_");
    if (/^[0-9]/u.test(v)) v = "v_" + v;
    if (!v || /^_+$/.test(v)) v = prefix + (i + 1);
    const base = v;
    let k = 2;
    while (taken[v]) v = base + "_" + k++;
    taken[v] = true;
    return v;
  };
  const keyOf = (raw, i) => {
    const nm = String(raw == null ? "" : raw).trim();
    return FN_SCAFFOLD_ID_RE.test(nm) ? nm : JSON.stringify(nm || "输出 " + (i + 1));
  };
  /* 类型真源：与端子同一份（fnToolNormPortKind），四种数据类型都认 —— 只写「图像/文本」
     会把音频 / 视频端子（内置「音频转字幕」的两颗媒体入口）标成文本。 */
  const kindZhOf = (k) => {
    const v =
      typeof fnToolNormPortKind === "function"
        ? fnToolNormPortKind(k)
        : k === "image"
          ? "image"
          : "text";
    return v === "image"
      ? I18n.t("图像")
      : v === "video"
        ? I18n.t("视频")
        : v === "audio"
          ? I18n.t("音频")
          : I18n.t("文本");
  };
  const isMediaKind = (k) => {
    const v =
      typeof fnToolNormPortKind === "function" ? fnToolNormPortKind(k) : k;
    return v === "image" || v === "video" || v === "audio";
  };
  const label = (p, i) =>
    (p.name || "参数 " + (i + 1)) +
    "（" +
    kindZhOf(p.kind) +
    (fnBrowseParamIsArray(p) ? "数组" : "") +
    "）";
  /* 值形状注释：数组端子恒为数组（一条线一个元素 · 没挂线是 []），
     普通端子一号一值（上游未输出时 undefined）。 */
  const shapeNote = (p) => {
    const arr = fnBrowseParamIsArray(p);
    const k =
      typeof fnToolNormPortKind === "function"
        ? fnToolNormPortKind(p.kind)
        : p.kind === "image"
          ? "image"
          : "text";
    const media = isMediaKind(k);
    if (arr)
      return media
        ? '：数组，逐元素 { kind:"' + k + '", path }（一条线一个元素 · 没挂线时是 []）'
        : "：字符串数组（一条线一个元素 · 没挂线时是 []）";
    return (media ? '：{ kind:"' + k + '", path }' : "：字符串") + "（上游未输出时为 undefined）";
  };
  const L = [];
  L.push("// ── 函数：" + (fname || "（未命名 · 在设置里填函数名）") + " ──");
  L.push("// 描述：" + (fdesc || "（未填写）"));
  L.push(
    "// 入参：" +
      (ins.length ? ins.map((p, i) => label(p, i)).join("、") : "（无 · 在设置里添加输入参数）"),
  );
  L.push(
    "// 出参：" +
      (outs.length
        ? outs.map((p, i) => label(p, i)).join("、")
        : "（无 · 在设置里添加输出参数）"),
  );
  L.push(
    '// 取参：input["参数名"]（亦可 input.$端子序号）；文本＝字符串，图像＝{ kind:"image", path }',
  );
  if (ins.some((p) => fnBrowseParamIsArray(p)))
    L.push(
      "// 数组端子（标注「数组」的入参）：可接多条数据线，该参数恒为数组 · 逐元素同一形状 · 没挂线时是 []",
    );
  L.push("// 返回：return { 输出参数名: 值 }，键与上面的出参一一对应");
  L.push("");
  if (ins.length) {
    ins.forEach((p, i) => {
      L.push(
        "const " +
          toVar(p.name, i, "arg") +
          " = input[" +
          JSON.stringify(String(p.name || "")) +
          "]; // " +
          label(p, i) +
          shapeNote(p),
      );
    });
    L.push("");
  }
  L.push("// TODO: 在这里写计算逻辑");
  L.push("");
  if (outs.length) {
    L.push("return {");
    outs.forEach((p, i) => {
      L.push("  " + keyOf(p.name, i) + ": undefined, // 输出 " + label(p, i));
    });
    L.push("};");
  } else {
    L.push("return {}; // 暂无出参：添加输出参数后重新生成脚手架");
  }
  return L.join("\n") + "\n";
}

/* 「设置」跳窗里的参数面板：名称 / 描述 / 增删输入输出参数（参数增删即端子增删）。 */
function buildFnToolSettings(node, isTool) {
  const wrap = document.createElement("div");
  /* 标记：双击进子画布的判定靠它把「设置面板」整块排除在交互之外（面板里全是输入控件） */
  wrap.classList.add("fn-tool-settings");
  wrap.style.display = "flex";
  wrap.style.flexDirection = "column";
  wrap.style.gap = "5px";
  wrap.style.padding = "8px 10px";
  wrap.style.borderTop = "1px dashed rgba(128,128,128,.4)";
  wrap.style.overflow = "auto";
  const field = (labelText) => {
    const lab = document.createElement("label");
    lab.style.display = "block";
    lab.style.fontSize = "11.5px";
    lab.style.opacity = ".8";
    const t = document.createElement("span");
    t.textContent = labelText;
    lab.appendChild(t);
    wrap.appendChild(lab);
    return lab;
  };
  const cfg = isTool
    ? node.toolConfig || {}
    : { name: node.fnName || "", description: node.description || "" };
  /* 名称 */
  const nameRow = field(
    isTool
      ? I18n.t("工具名 name（标题默认 = 工具名 · 手动改名后独立）")
      : I18n.t("函数名 fnName（可选）"),
  );
  const nameInp = document.createElement("input");
  nameInp.type = "text";
  nameInp.value = cfg.name || "";
  nameInp.style.width = "100%";
  nameInp.addEventListener("input", () => {
    if (isTool) node.toolConfig.name = nameInp.value;
    else node.fnName = nameInp.value;
  });
  nameInp.addEventListener("change", () => {
    if (isTool) {
      applyToolConfigName(node, nameInp.value);
      scheduleSave();
      renderCanvas();
    } else scheduleSave();
  });
  nameRow.appendChild(nameInp);
  /* 描述 */
  const descLab = field(I18n.t("描述 description（给 Agent / 给人看的用途说明）"));
  const descInp = document.createElement("textarea");
  descInp.rows = 2;
  descInp.value = cfg.description || "";
  descInp.style.width = "100%";
  descInp.style.fontSize = "12px";
  descInp.addEventListener("input", () => {
    if (isTool) node.toolConfig.description = descInp.value;
    else node.description = descInp.value;
  });
  descInp.addEventListener("change", () => scheduleSave());
  descLab.appendChild(descInp);
  /* 参数编辑（工具 / 函数共用；改参 = 改端子；输入参数可选 文本 / 图像） */
  const renderParams = (dir, title) => {
    const head = document.createElement("div");
    head.style.fontSize = "11.5px";
    head.style.opacity = ".8";
    head.textContent = title;
    wrap.appendChild(head);
    const listEl = document.createElement("div");
    listEl.style.display = "flex";
    listEl.style.flexDirection = "column";
    listEl.style.gap = "3px";
    const list = fnToolParamList(node, dir);
    const writeArr = (arr) => {
      const key = dir === "in" ? "inputs" : "outputs";
      if (isTool) node.toolConfig[key] = arr;
      else node[key] = arr;
    };
    const commit = (changedPorts) => {
      clearDownstream(node.id);
      scheduleSave();
      if (changedPorts) renderCanvas();
    };
    /* 参数顺序 = 端子顺序：▲▼ / 拖动 insert 都走同一函数（fnToolMoveParam 改参数表
       + 按 perm 重映射既有数据线端子号，线跟着参数走、不漂到别的端子）。 */
    const moveTo = (from, to) => {
      if (from == null || from === to) return;
      if (typeof fnToolMoveParam !== "function") return;
      pushHistory();
      const changed = fnToolMoveParam(node, dir, from, to);
      if (changed == null) return;
      ensureFnToolNodeState(node);
      commit(true);
      toast(I18n.t("已调整参数顺序：端子与已连数据线随参数移位"), "ok");
    };
    /* 拖拽状态：dragFrom 记录把手拖起时的行号，-1 = 无拖拽 */
    let dragFrom = -1;
    const dragCls = (row, i) => row;
    const clearDragUI = () => {
      dragFrom = -1;
      listEl
        .querySelectorAll(".fn-param-drag-before,.fn-param-drag-after")
        .forEach((el) =>
          el.classList.remove("fn-param-drag-before", "fn-param-drag-after"),
        );
    };
    /* 容器级：拖到列表下方空白 = 移到末尾（与 model-order 同口径） */
    listEl.addEventListener("dragover", (ev) => {
      if (dragFrom < 0) return;
      ev.preventDefault();
      ev.dataTransfer.dropEffect = "move";
    });
    listEl.addEventListener("drop", (ev) => {
      if (dragFrom < 0) return;
      const rowEl = ev.target && ev.target.closest
        ? ev.target.closest(".fn-param-row")
        : null;
      if (rowEl) return; /* 行内 drop 由各行的处理器负责 */
      ev.preventDefault();
      const from = dragFrom;
      clearDragUI();
      moveTo(from, list.length - 1);
    });
    const paint = () => {
      listEl.innerHTML = "";
      for (let i = 0; i < list.length; i++) {
        const row = document.createElement("div");
        row.className = "fn-param-row";
        row.style.display = "flex";
        row.style.gap = "4px";
        row.style.alignItems = "center";
        row.style.padding = "1px 0";
        /* 行左侧类型标记：与端子同一口径（图像 / 视频 / 音频各有识别色），一眼看清这行是哪类数据 */
        const rowKind =
          typeof fnToolNormPortKind === "function"
            ? fnToolNormPortKind(list[i].kind)
            : list[i].kind === "image"
              ? "image"
              : "text";
        const mark = document.createElement("span");
        mark.className =
          "fn-p-kind" +
          (rowKind === "image"
            ? " img"
            : rowKind === "video"
              ? " vid"
              : rowKind === "audio"
                ? " aud"
                : "");
        mark.textContent = "●";
        mark.title =
          I18n.t("类型") +
          "：" +
          (rowKind === "image"
            ? I18n.t("图像")
            : rowKind === "video"
              ? I18n.t("视频")
              : rowKind === "audio"
                ? I18n.t("音频")
                : I18n.t("文本"));
        row.appendChild(mark);
        /* 拖动把手：整行排序（▲▼ 也可用；拖动可 insert 到任意位置）。
           只从把手拖起 —— 输入框里的选字 / 下拉里的操作不会被误判成整行拖拽。 */
        const grip = document.createElement("span");
        grip.className = "fn-param-grip";
        grip.textContent = "⠿";
        grip.draggable = true;
        grip.title = I18n.t(
          "拖动把手调整参数顺序（端子与已连数据线随参数移位 · ▲▼ 可逐格移动）",
        );
        grip.addEventListener("dragstart", (ev) => {
          dragFrom = i;
          row.classList.add("fn-param-dragging");
          if (ev.dataTransfer) {
            ev.dataTransfer.effectAllowed = "move";
            try {
              ev.dataTransfer.setData("text/plain", String(i));
            } catch (e) {}
          }
        });
        grip.addEventListener("dragend", clearDragUI);
        row.addEventListener("dragover", (ev) => {
          if (dragFrom < 0 || dragFrom === i) return;
          ev.preventDefault();
          ev.dataTransfer.dropEffect = "move";
          const r = row.getBoundingClientRect();
          const before = ev.clientY < r.top + r.height / 2;
          listEl
            .querySelectorAll(".fn-param-drag-before,.fn-param-drag-after")
            .forEach((el) =>
              el.classList.remove(
                "fn-param-drag-before",
                "fn-param-drag-after",
              ),
            );
          row.classList.add(before ? "fn-param-drag-before" : "fn-param-drag-after");
        });
        row.addEventListener("dragleave", () => {
          row.classList.remove("fn-param-drag-before", "fn-param-drag-after");
        });
        row.addEventListener("drop", (ev) => {
          if (dragFrom < 0) return;
          ev.preventDefault();
          ev.stopPropagation();
          const from = dragFrom;
          const r = row.getBoundingClientRect();
          const before = ev.clientY < r.top + r.height / 2;
          clearDragUI();
          /* 以移动前数组语义计算落点：目标行前半 = 插到它前面，后半 = 插到它后面 */
          let to = i;
          if (from < i) to = before ? i - 1 : i;
          else to = before ? i : i + 1;
          moveTo(from, to);
        });
        row.appendChild(grip);
        const nm = document.createElement("input");
        nm.type = "text";
        nm.value = list[i].name || "";
        nm.placeholder = I18n.t("参数 ") + (i + 1);
        nm.style.flex = "1";
        nm.style.minWidth = "0";
        nm.style.fontSize = "12px";
        nm.addEventListener("input", () => {
          list[i].name = nm.value;
        });
        nm.addEventListener("change", () => {
          ensureFnToolNodeState(node);
          scheduleSave();
          renderCanvas();
        });
        row.appendChild(nm);
        /* 数据类型：输入 / 输出参数同一口径（改类型 = 改端子类型 → 重画端子并清下游） */
        const ks = document.createElement("select");
        ks.style.fontSize = "12px";
        for (const [v, t] of [
          ["text", I18n.t("文本")],
          ["image", I18n.t("图像")],
          ["video", I18n.t("视频")],
          ["audio", I18n.t("音频")],
        ]) {
          const o = document.createElement("option");
          o.value = v;
          o.textContent = t;
          ks.appendChild(o);
        }
        ks.value =
          typeof fnToolNormPortKind === "function"
            ? fnToolNormPortKind(list[i].kind)
            : list[i].kind === "image"
              ? "image"
              : "text";
        ks.title = I18n.t(
          "该端子的数据类型（文本 / 图像 / 视频 / 音频）· 改类型即改端子视觉与下游取数口径",
        );
        ks.addEventListener("change", () => {
          list[i].kind = ks.value;
          commit(true);
        });
        row.appendChild(ks);
        /* 数组（批量）入参勾选：勾上后这个端子可挂多条数据线，函数体里该参数恒为数组。 */
        if (dir === "in" && !isTool) {
          const al = document.createElement("label");
          al.style.cssText =
            "display:flex;align-items:center;gap:3px;flex:none;font-size:11px;opacity:.9;cursor:pointer;white-space:nowrap";
          al.title = I18n.t(
            "数组端子：可接多条数据线 · JS 里该参数拿到数组（没挂线时是空数组）",
          );
          const ac = document.createElement("input");
          ac.type = "checkbox";
          ac.style.flex = "none";
          ac.checked = list[i].list === true;
          ac.addEventListener("change", () => {
            list[i].list = !!ac.checked;
            commit(true);
          });
          const at = document.createElement("span");
          at.textContent = I18n.t("数组 · 可接多条线");
          al.append(ac, at);
          row.appendChild(al);
        }
        /* 上移 / 下移（disabled 到边界）：与拖动把手同一 moveTo 路径 */
        const mkArrow = (up) => {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "mini";
          b.textContent = up ? "▲" : "▼";
          b.style.padding = "0 3px";
          b.title = I18n.t(
            up ? "上移（调整端子顺序）" : "下移（调整端子顺序）",
          );
          const can = up ? i > 0 : i < list.length - 1;
          b.disabled = !can;
          b.onclick = (ev) => {
            ev.stopPropagation();
            moveTo(i, up ? i - 1 : i + 1);
          };
          return b;
        };
        row.appendChild(mkArrow(true));
        row.appendChild(mkArrow(false));
        const rm = document.createElement("button");
        rm.type = "button";
        rm.className = "mini";
        rm.textContent = "✕";
        rm.title = I18n.t("删除该参数（对应端子一并消失）");
        rm.onclick = () => {
          pushHistory();
          list.splice(i, 1);
          writeArr(list);
          commit(true);
        };
        row.appendChild(rm);
        listEl.appendChild(row);
        /* 「描述自足」第二行：参数说明（给 Agent 看的「这个参数该填什么」）+ 可选位。 */
        const sub = document.createElement("div");
        sub.style.cssText =
          "display:flex;gap:6px;align-items:center;padding:0 0 4px 18px";
        const pd = document.createElement("input");
        pd.type = "text";
        pd.value = String(list[i].description || "");
        pd.placeholder = I18n.t("参数说明（这个参数该填什么 · 给 Agent 看）");
        pd.style.cssText = "flex:1;min-width:0;font-size:11.5px";
        pd.title = I18n.t(
          "参数说明：拼进给模型的参数描述与失败回执（描述自足判据的一项）",
        );
        pd.addEventListener("input", () => {
          list[i].description = pd.value;
        });
        pd.addEventListener("change", () => {
          const cur = fnToolParamList(node, dir);
          if (cur[i]) cur[i].description = pd.value;
          scheduleSave();
        });
        sub.appendChild(pd);
        if (dir === "in" && !isTool) {
          const fl = document.createElement("span");
          fl.style.cssText = "flex:none;font-size:11px;opacity:.6";
          fl.textContent = I18n.t("（函数节点不参与 Agent 调用）");
          sub.appendChild(fl);
        }
        if (dir === "in" && isTool) {
          const ol = document.createElement("label");
          ol.style.cssText =
            "display:flex;align-items:center;gap:3px;flex:none;font-size:11px;opacity:.9;cursor:pointer;white-space:nowrap";
          ol.title = I18n.t(
            "可选参数：给模型看的必填列表不含它（不勾 = 必填）",
          );
          const oc = document.createElement("input");
          oc.type = "checkbox";
          oc.style.flex = "none";
          oc.checked = list[i].optional === true;
          oc.addEventListener("change", () => {
            const cur = fnToolParamList(node, dir);
            if (cur[i]) cur[i].optional = !!oc.checked;
            scheduleSave();
          });
          const ot = document.createElement("span");
          ot.textContent = I18n.t("可选");
          ol.append(oc, ot);
          sub.appendChild(ol);
        }
        listEl.appendChild(sub);
      }
    };
    paint();
    wrap.appendChild(listEl);
    const add = document.createElement("button");
    add.type = "button";
    add.className = "mini";
    add.textContent =
      "＋ " + (dir === "in" ? I18n.t("添加输入参数") : I18n.t("添加输出参数"));
    add.onclick = () => {
      pushHistory();
      const arr = fnToolParamList(node, dir);
      arr.push({ name: "", kind: "text" });
      writeArr(arr);
      commit(true);
    };
    wrap.appendChild(add);
  };
  renderParams("in", I18n.t("输入参数（端子 1..n · 端子 0 = 控制入）"));
  renderParams("out", I18n.t("输出参数（端子 0..n-1 · 末位 = 控制出）"));
  /* ── 工具节点专属：「描述自足」剩下三格 + 自检提醒 ─────────────────────
     调用示例 / 限制与失败情形 /「至少给一个」的参数组只描述调用方式，不参与端子计算
     （参数即端子不受影响）；提醒只列出缺哪几项，绝不阻断保存。 */
  if (isTool) {
    const cfgNow =
      node.toolConfig && typeof node.toolConfig === "object" ? node.toolConfig : {};
    const exLab = field(
      I18n.t("调用示例 example（一份完整的最小成功调用 · JSON 对象 · 键 = 参数名）"),
    );
    const exInp = document.createElement("textarea");
    exInp.rows = 3;
    exInp.value = String(cfgNow.example || "");
    exInp.style.cssText = "width:100%;font-size:12px";
    exInp.placeholder =
      '{"输出路径": "…\\出.pdf", "Markdown内容": "# 标题"}';
    exInp.title = I18n.t(
      "会随失败回执一起发给 Agent：接到错误后它照这份示例改参数就能调对",
    );
    exInp.addEventListener("input", () => {
      node.toolConfig.example = exInp.value;
    });
    exInp.addEventListener("change", () => scheduleSave());
    exLab.appendChild(exInp);

    const lmLab = field(
      I18n.t("限制与失败情形 limits（什么情况下会失败 · 路径与格式规则等）"),
    );
    const lmInp = document.createElement("textarea");
    lmInp.rows = 2;
    lmInp.value = String(cfgNow.limits || "");
    lmInp.style.cssText = "width:100%;font-size:12px";
    lmInp.placeholder = I18n.t(
      "例：输出路径必须是绝对路径；落在应用安装目录内会被拒绝；文件不存在会报错",
    );
    lmInp.addEventListener("input", () => {
      node.toolConfig.limits = lmInp.value;
    });
    lmInp.addEventListener("change", () => scheduleSave());
    lmLab.appendChild(lmInp);

    const grLab = field(
      I18n.t(
        "至少给一个 atLeastOne（一行一组，组内用 / 分隔；如：Markdown内容 / 源文件路径）",
      ),
    );
    const grInp = document.createElement("input");
    grInp.type = "text";
    grInp.value = (Array.isArray(cfgNow.atLeastOne) ? cfgNow.atLeastOne : [])
      .map((g) => (Array.isArray(g) ? g.join(" / ") : ""))
      .filter(Boolean)
      .join("\n");
    grInp.style.cssText = "width:100%;font-size:12px";
    grInp.title = I18n.t(
      "这一组参数至少要给一个（Agent 调用前的预检按它判，不用跑一轮内部图才发现）",
    );
    grInp.addEventListener("change", () => {
      node.toolConfig.atLeastOne = String(grInp.value || "")
        .split(/\r?\n/)
        .map((l) => l.split(/[\/,，、]/).map((s) => s.trim()).filter(Boolean))
        .filter((g) => g.length >= 2);
      scheduleSave();
    });
    grLab.appendChild(grInp);

    /* 自检提醒：只提示、不阻断（随包内置工具由冒烟测试硬性拦下） */
    const miss =
      typeof toolSelfSuffMissing === "function" ? toolSelfSuffMissing(node) : [];
    const warn = document.createElement("div");
    warn.style.cssText =
      "font-size:11.5px;line-height:1.5;border-radius:6px;padding:6px 8px;" +
      (miss.length
        ? "color:#e8bf5a;background:rgba(232,191,90,.12);border:1px solid rgba(232,191,90,.42)"
        : "opacity:.72");
    warn.textContent = miss.length
      ? I18n.t("描述还不自足（Agent 只凭这些信息可能调不对），缺：") +
        miss.join("、") +
        I18n.t("。补齐后 Agent 才能一次调对。")
      : I18n.t(
          "描述自足检查通过：用途 / 参数含义 / 可选性 / 输出说明 / 调用示例 / 限制与失败情形齐全。",
        );
    wrap.appendChild(warn);
  }
  /* 仅函数节点：按当前入参 / 出参名生成 JS 脚手架。只有点这个按钮才动代码，
     参数增删不实时改写；已有代码非空时先弹确认（覆盖 / 取消），绝不静默毁掉手写代码。 */
  if (!isTool) {
    const scTip = document.createElement("div");
    scTip.style.fontSize = "11.5px";
    scTip.style.opacity = ".72";
    scTip.textContent = I18n.t(
      "脚手架：按上面的入参 / 出参名生成 JS 模板（只在点击此按钮时写入，不随参数增删自动改写代码）",
    );
    wrap.appendChild(scTip);
    const scBtn = document.createElement("button");
    scBtn.type = "button";
    scBtn.className = "mini";
    scBtn.textContent = "⌗ " + I18n.t("生成脚手架");
    scBtn.title = I18n.t(
      "以 input 取入参、末尾 return { 出参名: … }；代码为空直接写入，非空先确认覆盖",
    );
    scBtn.onclick = async () => {
      ensureFnToolNodeState(node);
      const tpl = fnScaffoldCode(node);
      if (String(node.jscode || "").trim()) {
        const ok = await confirmDialog(
          I18n.t(
            "当前已有 JS 代码。用脚手架覆盖原有代码？（取消＝保留手写代码）",
          ),
          {
            title: I18n.t("生成脚手架"),
            okText: I18n.t("覆盖"),
            cancelText: I18n.t("取消"),
            danger: true,
          },
        );
        if (!ok) return;
      }
      pushHistory();
      /* 脚手架写入后同样过一遍格式化：模板里的空行 / 缩进与「格式化」按钮同一口径，
         卡片编辑器里看到的第一眼就是重排好的样子。 */
      node.jscode = formatJsCode(tpl);
      scheduleSave();
      renderCanvas();
      if (typeof toast === "function") toast(I18n.t("已生成函数脚手架"), "ok");
    };
    wrap.appendChild(scBtn);
  }
  return wrap;
}

/* 函数 / 工具节点主 body：状态 + 端子只读摘要 + 主体（工具 name/description / JS 编辑器）。
   参数编辑不在这里 —— 全部在头部「设置」跳窗里（见 NODE_SETTINGS_FORMS 的 function / tool）。 */
function buildFnToolBodyMain(node, body, isTool) {
  const st = document.createElement("div");
  st.className = "n-status" + (node.running ? " run" : node.error ? " err" : "");
  if (node.running)
    st.textContent = isTool ? I18n.t("运行工具中…") : I18n.t("运行中…");
  else if (node.error) st.textContent = "✕ " + node.error;
  else if (node.ranAt) st.textContent = I18n.t("已运行 ") + fmtTime(node.ranAt);
  else
    st.textContent = isTool
      ? I18n.t("待运行 · 点头部 ▶ · 头部「设置」窗口里改参数")
      : I18n.t("待运行 · 编辑 JS · 点头部 ▶ 执行");
  body.appendChild(st);
  if (isTool) {
    const c =
      node.toolConfig && typeof node.toolConfig === "object"
        ? node.toolConfig
        : {};
    const first = document.createElement("div");
    first.style.flex = "none";
    first.style.fontSize = "12px";
    first.style.overflow = "hidden";
    first.style.textOverflow = "ellipsis";
    first.style.whiteSpace = "nowrap";
    first.textContent =
      (String(c.name || "").trim() || I18n.t("（未命名工具）")) +
      (String(c.description || "").trim()
        ? " · " + String(c.description).replace(/\s+/g, " ").trim()
        : "");
    first.title = c.description || c.name || "";
    body.appendChild(first);
    /* 端子契约两行（只读）：入参 / 出参 · 与函数节点同一份 helper */
    body.appendChild(fnToolIoSummaryLine(node, "in"));
    body.appendChild(fnToolIoSummaryLine(node, "out"));
  } else {
    /* 函数节点同样留这两行只读摘要 —— 参数增删 / 排序现在都在「设置」跳窗里做，
       卡片上得一眼看清「有几个端子、谁是谁、哪个是图像、哪个可挂多条线」。 */
    body.appendChild(fnToolIoSummaryLine(node, "in"));
    body.appendChild(fnToolIoSummaryLine(node, "out"));
    /* 代码工具条（格式化 + 行数 / 光标行提示）排在编辑器上方；先建 bar 再建编辑器，
       回调里按名字引用 codeEd（回调真正触发时编辑器已经就位）。 */
    let codeEd = null;
    /* 撤销快照只能在「首次改动写进 node.jscode 之前」取：onCommit 时新值已经在节点上，
       那时再 pushHistory() 会把编辑后的状态当成撤销点，undo 就废了。 */
    let preEditSnap = null;

    const bar = document.createElement("div");
    bar.className = "fn-code-bar";
    bar.style.cssText = "display:flex;gap:6px;align-items:center;flex:none";
    const fmtBtn = document.createElement("button");
    fmtBtn.type = "button";
    fmtBtn.className = "mini";
    fmtBtn.textContent = I18n.t("格式化");
    fmtBtn.title = I18n.t("按 2 空格缩进就地重排（不改动任何一行的内容）");
    const stats = document.createElement("span");
    stats.style.cssText =
      "margin-left:auto;font-size:11px;opacity:.65;font-family:var(--mono);white-space:nowrap";
    const syncStats = () => {
      if (!codeEd) return;
      const s = codeEd.getStats();
      stats.textContent = I18n.t("行") + " " + s.caretLine + " / " + s.lines;
    };
    fmtBtn.onclick = () => {
      if (!String(codeEd.getValue() || "").trim()) {
        toast(I18n.t("代码为空 · 无需格式化"));
        return;
      }
      /* format() 内部：值没变就原样返回 false，既不回调也不产生撤销点 */
      const changed = codeEd.format();
      toast(
        changed ? I18n.t("已格式化") : I18n.t("代码已是格式化后的样子"),
        changed ? "ok" : undefined,
      );
      syncStats();
    };
    bar.append(fmtBtn, stats);
    body.appendChild(bar);

    codeEd = createJsCodeEditor({
      value: functionCodeOf(node),
      rows: 10,
      placeholder: I18n.t(
        '// 纯 JS 计算：入参对象 input = { 参数名: 值 }，return 即输出\n// 文本参数值为字符串 · 图像参数值为 { kind:"image", path }',
      ),
      /* 边写只改内存字段；失焦 / change / 格式化提交时才压撤销点 + 落盘 */
      onChange: (v) => {
        if (!preEditSnap) preEditSnap = snapshotState();
        node.jscode = v;
        syncStats();
      },
      onCommit: (v) => {
        node.jscode = v;
        if (preEditSnap) {
          pushHistory(preEditSnap);
          preEditSnap = null;
        }
        scheduleSave();
        syncStats();
      },
    });
    /* 板身是 flex 列：代码区吃掉剩余高度（与旧裸 textarea 同一口径，改尺寸由卡片负责） */
    codeEd.el.style.cssText = "flex:1;min-height:0;width:100%";
    body.appendChild(codeEd.el);
    for (const ev of ["keyup", "click", "select", "focus", "blur"])
      codeEd.ta.addEventListener(ev, syncStats);
    syncStats();
  }
  const sum = fnToolOutSummaryEl(node);
  if (sum) body.appendChild(sum);
  /* 函数节点的媒体输出预览（图像 / 视频 / 音频 · 只读）：与端子声明同域，
     用户不必顺着路径去别处打开才知道这一跑出了什么 */
  const outPv = fnToolOutPreviewEl(node);
  if (outPv) body.appendChild(outPv);
  /* 工具节点的「描述自足」提醒（卡片上只留一行黄字，完整缺项与输入框在头部「设置」里）：
     描述不自足时 Agent 只凭工具自己给的信息可能调不对 —— 只提示，不阻断任何操作。 */
  if (isTool && typeof toolSelfSuffMissing === "function") {
    const missTool = toolSelfSuffMissing(node);
    if (missTool.length) {
      const w = document.createElement("div");
      w.style.cssText =
        "flex:none;font-size:10.5px;line-height:1.35;color:#e8bf5a;background:rgba(232,191,90,.12);border:1px solid rgba(232,191,90,.4);border-radius:5px;padding:3px 6px";
      w.textContent =
        I18n.t("描述不自足（缺 ") +
        missTool.join("、") +
        I18n.t("）：头部「设置」里补齐，Agent 才能一次调对");
      w.title = I18n.t(
        "点头部「设置」补描述 / 参数说明 / 调用示例 / 限制与失败情形",
      );
      body.appendChild(w);
    }
  }
  /* 「哪个入参没取到值、为什么」：建卡片时现算（见 fnToolInputNotesEl 头注释，不走运行），
     本张卡片上这一行就是「我明明给了路径却报缺少路径」那类困惑的正面回答 —— 只提示，
     不改取值语义（卡片上截断到 120 字，完整清单进悬浮提示）。 */
  body.appendChild(fnToolInputNotesEl(node));
  /* 函数 / 工具节点下方「开发」：弹窗填本次要改 / 扩展什么 → 确认后新建绑定会话在其中运行。 */
  {
    const devInfo = document.createElement("div");
    devInfo.className = "n-dev-info";
    const devRow = document.createElement("div");
    devRow.className = "n-dev-btns";
    const devBtn = document.createElement("button");
    devBtn.type = "button";
    devBtn.className = "n-dev-open";
    devBtn.textContent = I18n.t("开发");
    /* 已绑定的会话数只进悬浮提示（标题保持与开发节点「开发」按钮一致）；
       读的是「还活着的」会话，节点上留下的 id 尾巴不会把计数顶虚高。 */
    const devs =
      (typeof fnDevSessionsOf === "function" && !isTool
        ? fnDevSessionsOf(node).length
        : 0) +
      (typeof toolDevSessionsOf === "function" && isTool
        ? toolDevSessionsOf(node).length
        : 0);
    devBtn.title = isTool
      ? I18n.t(
          "弹窗填写本次要改 / 扩展的内容，确认后新建绑定该工具的会话在其中运行（只改这一个工具节点与它的内部子图）",
        )
      : I18n.t(
          "弹窗填写本次要改 / 扩展的内容，确认后新建绑定该函数的会话在其中运行（只改这一个函数节点）",
        );
    if (devs)
      devBtn.title =
        devBtn.title + I18n.t(" · 已绑定 ") + devs + I18n.t(" 个开发会话");
    devBtn.onclick = (ev) => {
      ev.stopPropagation();
      if (isTool) {
        if (typeof developToolNode === "function") developToolNode(node);
        else toast(I18n.t("工具开发会话未就绪（app-tools.js）"), "warn");
      } else if (typeof developFunctionNode === "function")
        developFunctionNode(node);
      else toast(I18n.t("函数开发会话未就绪（app-tools.js）"), "warn");
    };
    devRow.appendChild(devBtn);
    /* 「AI 调用」面板入口：与头部小按钮同一弹层（app-aicall.js），板身上也放一枚，
       函数 / 工具节点不选中也能改模型 / 预设 / 思考强度。 */
    if (
      typeof aiCallTarget === "function" &&
      typeof aiCallBodyButtonEl === "function" &&
      aiCallTarget(node)
    )
      devRow.appendChild(aiCallBodyButtonEl(node));
    const devHint = document.createElement("span");
    devHint.style.cssText = "font-size:10.5px;opacity:.6";
    devHint.textContent = isTool
      ? I18n.t("用会话改造 / 扩展本工具")
      : I18n.t("用会话改造 / 扩展本函数");
    devRow.appendChild(devHint);
    devInfo.appendChild(devRow);
    body.appendChild(devInfo);
  }
  /* 参数设置面板不再挂进 body：整块搬进「设置」跳窗（NODE_SETTINGS_FORMS 的
     function / tool 登记），卡片上只留上面的只读摘要行 + 头部「设置」入口。 */
  /* 收起态工具卡＝叶子外观，拿不到节点层折叠卡那份 card.ondblclick， */
  if (isTool) {
    body.ondblclick = (ev) => {
      const t = ev.target;
      if (
        t &&
        typeof t.closest === "function" &&
        /* .fn-tool-settings 如今只存在于「设置」跳窗里（不在板身内），排除项留着不动：
           万一将来又在卡片里挂面板，这条判定仍然是对的。 */
        t.closest(
          "button, input, textarea, select, a, .port, .fn-tool-settings",
        )
      )
        return;
      ev.preventDefault();
      ev.stopPropagation();
      enterSuper(node);
    };
    /* 提示与折叠卡一致（设置面板已搬进跳窗，板身空白处不再被它占着） */
    body.title = I18n.t("双击进入子画布");
  }
}

/* ═════ 素材节点 body：内容条目逐条列出（标题 + 该类型的编辑 / 预览视图） */
/** 条目行下方的操作排（四种类型共用）：从本机上传一个文件顶掉这条内容 +
 *  在文件夹中显示。文本条目同样吃得下上传 —— 主进程按 utf8 收下、恒落 .txt
 *  （见 assets-store.js · readTextSrc），所以「文本只能手打」从来不是设计。
 *  旧内容先进 .versions/，Ctrl+Z 连库一起回滚。 */
function assetItemOps(node, it, view, type) {
  const p = String(view.absPath || "").trim();
  const ops = document.createElement("div");
  ops.className = "n-img-ops n-asset-ops";
  const pick = document.createElement("button");
  pick.type = "button";
  pick.className = "mini";
  pick.textContent =
    (p ? I18n.t("更换") : I18n.t("选择")) + assetItemTypeLabel(type);
  pick.title =
    type === "text"
      ? I18n.t(
          "从本机选一个文本文件（.txt / .md / .json …）导入这条正文（旧内容先进版本目录，可撤销）",
        )
      : I18n.t(
          "从本机选一个文件复制进素材库该条目（旧内容先进版本目录，可撤销）",
        );
  pick.onclick = (ev) => {
    ev.stopPropagation();
    if (typeof assetItemPickFile === "function")
      assetItemPickFile(node, it, type);
  };
  ops.appendChild(pick);
  if (p) {
    const show = document.createElement("button");
    show.type = "button";
    show.className = "mini";
    show.textContent = I18n.t("在文件夹中显示");
    show.title = p;
    show.onclick = (ev) => {
      ev.stopPropagation();
      if (window.api && window.api.shellShowItem) window.api.shellShowItem(p);
    };
    ops.appendChild(show);
  }
  return ops;
}
/* ── 素材文本条目正文框的「手动高度」 */
const ASSET_TEXT_H_MIN = 54;
function assetTextHKey(it, idx) {
  const id = String((it && it.id) || "").trim();
  return id || "#" + (Number(idx) || 0);
}
function assetTextHGet(node, it, idx) {
  const m = node && node.assetTextH;
  if (!m || typeof m !== "object") return 0;
  const h = Number(m[assetTextHKey(it, idx)]);
  return isFinite(h) && h >= ASSET_TEXT_H_MIN ? Math.round(h) : 0;
}
/* px <= 0 / 低于默认高度 = 复位（把这个键删掉，节点字段空了就整条移除，别在画布数据里留空壳） */
function assetTextHSet(node, it, idx, px) {
  if (!node) return;
  const k = assetTextHKey(it, idx);
  const v = Math.round(Number(px) || 0);
  if (!node.assetTextH || typeof node.assetTextH !== "object") node.assetTextH = {};
  if (v >= ASSET_TEXT_H_MIN) node.assetTextH[k] = v;
  else delete node.assetTextH[k];
  if (!Object.keys(node.assetTextH).length) delete node.assetTextH;
}
/** 正文框底部的整宽拖拽条：按住下拖增高 · 上拖变矮（最低回默认）· 双击复位。
 *  只改这一只框的内联高度（不碰节点尺寸、不写素材库）；松手才落一次画布存档。 */
function assetItemTextGrip(node, it, idx, ta) {
  const g = document.createElement("div");
  g.className = "n-asset-tgrip";
  g.title = I18n.t("按住上下拖动 = 调整这段正文框的高度（双击复位）");
  g.addEventListener("mousedown", (ev) => {
    if (ev.button != null && ev.button !== 0) return;
    /* 不 preventDefault 之前先停掉冒泡：否则画布会把这下当成「拖节点」 */
    ev.preventDefault();
    ev.stopPropagation();
    const y0 = Number(ev.clientY) || 0;
    let h0 = ASSET_TEXT_H_MIN;
    try {
      const r = ta.getBoundingClientRect();
      h0 = Math.max(ASSET_TEXT_H_MIN, Math.round((r && r.height) || 0));
    } catch (_) {}
    let h = h0;
    let moved = false;
    const onMove = (e2) => {
      const dy = (Number(e2.clientY) || 0) - y0;
      if (Math.abs(dy) > 2) moved = true;
      h = Math.max(ASSET_TEXT_H_MIN, Math.round(h0 + dy));
      try {
        ta.style.height = h + "px";
      } catch (_) {}
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove, true);
      window.removeEventListener("mouseup", onUp, true);
      if (!moved) return;
      assetTextHSet(node, it, idx, h);
      if (typeof scheduleSave === "function") scheduleSave();
    };
    window.addEventListener("mousemove", onMove, true);
    window.addEventListener("mouseup", onUp, true);
  });
  g.addEventListener("dblclick", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    try {
      ta.style.height = "";
    } catch (_) {}
    assetTextHSet(node, it, idx, 0);
    if (typeof scheduleSave === "function") scheduleSave();
  });
  return g;
}
function assetItemTextRow(node, it, view, idx) {
  const ta = document.createElement("textarea");
  ta.className = "n-text n-asset-text";
  ta.spellcheck = false;
  ta.placeholder = I18n.t("在此输入文本内容（直接写进素材库该条目）");
  ta.value = String(view.text || "");
  /* 打字只改内存；失焦才写盘 —— 素材库是全应用共享的，不能每个按键落一次盘 */
  ta.addEventListener("input", () => {
    if (typeof assetItemViewSet === "function")
      assetItemViewSet(node.assetId, it.id, { text: ta.value });
  });
  ta.addEventListener("blur", (ev) => {
    ev.stopPropagation();
    if (typeof assetItemCommitText === "function")
      assetItemCommitText(node, it);
  });
  ta.addEventListener("mousedown", (ev) => ev.stopPropagation());
  ta.addEventListener("click", (ev) => ev.stopPropagation());
  const wrap = document.createElement("div");
  wrap.className = "n-asset-textwrap";
  /* 拖过的高度贴在框上（CSS 只给 54px 起步、不设 max-height —— 设了会把内联高度裁回去），
     框底再挂一条整宽拖拽条：按住往下拖 = 增高，向上拖 = 变矮，双击复位。 */
  const hSaved = assetTextHGet(node, it, idx);
  if (hSaved) ta.style.height = hSaved + "px";
  wrap.appendChild(ta);
  wrap.appendChild(assetItemTextGrip(node, it, idx, ta));
  const p = String(view.absPath || "").trim();
  if (p) {
    /* 有内容时把库内那份文件名标出来：与媒体条目同一眼「这条正文是哪份文件」 */
    const nm = document.createElement("div");
    nm.className = "n-asset-file";
    nm.textContent = fileName(p);
    nm.title = p;
    wrap.appendChild(nm);
  }
  wrap.appendChild(assetItemOps(node, it, view, "text"));
  return wrap;
}
function assetItemMediaRow(node, it, view, type) {
  const box = document.createElement("div");
  const p = String(view.absPath || "").trim();
  if (type === "image") {
    box.className = "n-img n-asset-img";
    if (p) {
      const img = document.createElement("img");
      img.src = thumbUrlWithBust(p);
      bindImagePreview(img, p, it.title);
      box.appendChild(img);
      box.appendChild(makeImageMetaEl(p));
    } else {
      const g = document.createElement("div");
      g.className = "n-av-ghost";
      g.textContent = view.loading
        ? I18n.t("读取中…")
        : I18n.t("（无图像）点击下方按钮选择");
      box.appendChild(g);
    }
  } else {
    box.className = "n-av n-asset-av";
    if (p) {
      /* 音频条目走方角波形预览器（css 的 .n-asset-av .n-wave 就是给它用的）；
         视频条目先给首帧静图，点一下才在原地换池化播放器（renderer/app-mediaview.js）。 */
      const isVid = type === "video";
      const bad = document.createElement("div");
      bad.className = "n-av-ghost";
      bad.style.display = "none";
      bad.textContent = I18n.t("文件不存在或本机播放器无法解码该格式");
      if (isVid) {
        mediaViewPoster(box, {
          id: "assetvid-" + node.id + "-" + String(it.id || it.title || type),
          cls: "n-av-el",
          path: p,
          bust: p,
          onError: (v) => {
            if (v) v.style.display = "none";
            bad.style.display = "";
          },
        });
      } else {
        const media = wavePreviewCreate("");
        media.preload = "metadata";
        media.classList.add("n-av-el");
        if (typeof wavePreviewSetSource === "function") wavePreviewSetSource(media, p, p);
        media.addEventListener("error", () => {
          media.style.display = "none";
          bad.style.display = "";
        });
        mediaViewAttach(media, box, p);
      }
      box.appendChild(bad);
    } else {
      const g = document.createElement("div");
      g.className = "n-av-ghost";
      g.textContent = view.loading
        ? I18n.t("读取中…")
        : I18n.t("（无内容）点击下方按钮选择");
      box.appendChild(g);
    }
  }
  const wrap = document.createElement("div");
  wrap.className = "n-asset-media";
  wrap.appendChild(box);
  wrap.appendChild(assetItemOps(node, it, view, type));
  if (p) {
    const nm = document.createElement("div");
    nm.className = "n-asset-file";
    nm.textContent = fileName(p);
    nm.title = p;
    wrap.appendChild(nm);
  }
  return wrap;
}
function assetItemRow(node, it, idx, lost) {
  const row = document.createElement("div");
  row.className = "n-asset-item " + it.type + (lost ? " lost" : "");
  const hd = document.createElement("div");
  hd.className = "n-asset-hd";
  const nm = document.createElement("span");
  nm.className = "n-asset-name";
  nm.textContent = it.title;
  nm.title =
    I18n.t("内容端子 ") +
    (idx + 1) +
    " · " +
    assetItemTypeLabel(it.type) +
    "\n" +
    I18n.t("左右两个端子同一条目：输出即读出该条目的内容，连入只做检查，点「覆盖」才写入素材库");
  const kind = document.createElement("span");
  kind.className = "n-asset-kind " + it.type;
  kind.textContent = assetItemTypeLabel(it.type);
  /* 「覆盖」按钮：该条目的输入端子连入了与素材库不同的内容时点亮可用，
     点一下才把该端子连入的内容覆盖进素材库（写前二次确认，可 Ctrl+Z 撤销）。
     失联时不挂 —— 写入的目标（库里那份素材）此刻根本不存在。 */
  const sync = lost
    ? null
    : document.createElement("button");
  if (sync) {
    const pend =
      typeof assetItemSyncPending === "function" &&
      assetItemSyncPending(node, idx);
    sync.type = "button";
    sync.className = "n-asset-sync" + (pend ? " on" : "");
    sync.textContent = I18n.t("覆盖");
    sync.disabled = !pend;
    sync.title = pend
      ? I18n.t(
          "把该端子连入的内容覆盖进素材库（写前会再确认一次，可 Ctrl+Z 撤销）",
        )
      : I18n.t("该端子连入的内容与素材库一致，无需覆盖");
    sync.onclick = (ev) => {
      ev.stopPropagation();
      if (typeof assetItemSyncFromPort === "function")
        assetItemSyncFromPort(node, idx);
    };
  }
  hd.appendChild(nm);
  hd.appendChild(kind);
  if (sync) hd.appendChild(sync);
  row.appendChild(hd);
  const view = lost
    ? null
    : (typeof assetItemViewGet === "function" &&
        assetItemViewGet(node.assetId, it.id)) || { loading: true };
  const inr = document.createElement("div");
  inr.className = "n-asset-cell";
  if (lost) {
    /* 失联：只留标题与类型（端子还在原位），不显示编辑入口，也不逐条向库发读取请求 */
    const g = document.createElement("div");
    g.className = "n-av-ghost";
    g.textContent = I18n.t("内容暂不可读：素材失联，重新绑定或找回素材夹后自动恢复");
    inr.appendChild(g);
  } else if (view.missing) {
    const miss = document.createElement("div");
    miss.className = "n-av-ghost";
    miss.textContent = I18n.t("内容文件缺失（素材库里的实体文件不在了）");
    inr.appendChild(miss);
  } else if (it.type === "text") {
    inr.appendChild(assetItemTextRow(node, it, view, idx));
  } else {
    inr.appendChild(assetItemMediaRow(node, it, view, it.type));
  }
  row.appendChild(inr);
  return row;
}
function buildAssetBody(node, body) {
  const items = assetItems(node);
  const bound = String(node.assetId || "").trim();
  /* 画布上有绑定节点、而本会话还没校验过素材库 → 后台静默扫一次。
     不阻塞这次绘制：扫完要改的东西由 assetLinkSyncNodes 合并成一次重画。 */
  if (bound && typeof assetLinkCheckSoon === "function") assetLinkCheckSoon();
  const lost = !!(
    bound &&
    typeof assetNodeIsLost === "function" &&
    assetNodeIsLost(node)
  );
  /* 未绑定：body 就是两个入口 —— 绑定（引用库里已有素材）/ 上传（本机文件夹收进库） */
  if (!bound) {
    body.appendChild(
      assetBindBox(
        node,
        I18n.t("未绑定素材"),
        I18n.t(
          "绑定＝引用素材库里已有的素材；上传＝把本机一个文件夹整体收进素材库并绑定。内容永远存在素材库里，删掉画布也不会丢。",
        ),
        false,
      ),
    );
    return;
  }
  /* 失联：库里按 id 找不到这份素材了（被删 / 换了根目录）。节点与端子快照一律保留 ——
     清空 items 会让端子数漂移，用户的连线就被甩到别的条目上去了。 */
  if (lost) {
    body.appendChild(
      assetBindBox(
        node,
        I18n.t("素材失联"),
        assetNoRootTip() ||
          I18n.t(
            "素材库里找不到这个素材了（可能已被删除，或素材库根目录换过）。端子与标题保持原样，重新指定根目录或重新绑定即可接上。",
          ),
        true,
      ),
    );
  }
  if (!items.length) {
    const hint = document.createElement("div");
    hint.className = "n-empty";
    hint.textContent = I18n.t(
      "该素材还没有内容：点上方「设置」添加文本 / 图像 / 音频 / 视频",
    );
    body.appendChild(hint);
    if (!lost) {
      const ops = document.createElement("div");
      ops.className = "n-asset-bindops";
      ops.appendChild(
        assetBindBtn(
          I18n.t("设置…"),
          () =>
            typeof assetNodeOpenSettings === "function"
              ? assetNodeOpenSettings(node)
              : toast(I18n.t("素材库界面未就绪（app-assets.js）"), "warn"),
          "primary",
          I18n.t("改显示名称 / 描述，并添加内容条目（每条＝一对端子）"),
        ),
      );
      body.appendChild(ops);
    }
    return;
  }
  const list = document.createElement("div");
  list.className = "n-asset-list";
  for (let i = 0; i < items.length; i++)
    list.appendChild(assetItemRow(node, items[i], i, lost));
  body.appendChild(list);
  /* 没缓存过的条目：异步向素材库读一次，读齐后合并成一次重画（内容本体永远在库里）。
     失联时不发这些请求 —— 库里没有这个素材，逐条读只会拿回一排失败。 */
  if (!lost && typeof assetItemsEnsure === "function") assetItemsEnsure(node);
}
/** 「未指定根目录」单独一句话：失联但原因是库还没指定，别让用户以为素材被删了 */
function assetNoRootTip() {
  return typeof assetLibNoRoot === "function" && assetLibNoRoot()
    ? I18n.t("素材库根目录还没有指定：指定后这里会自动接上。")
    : "";
}
/** 未绑定 / 失联两块共用的引导框：一句为什么 + 一排入口按钮 */
function assetBindBox(node, title, tip, lost) {
  const box = document.createElement("div");
  box.className = "n-asset-bind" + (lost ? " lost" : "");
  const h = document.createElement("b");
  h.textContent = title;
  const p = document.createElement("div");
  p.className = "n-asset-bindtip";
  p.textContent = tip;
  const ops = document.createElement("div");
  ops.className = "n-asset-bindops";
  ops.appendChild(
    assetBindBtn(
      lost ? I18n.t("重新绑定…") : I18n.t("绑定…"),
      () =>
        typeof assetNodeBind === "function"
          ? assetNodeBind(node)
          : toast(I18n.t("素材库界面未就绪（app-assets.js）"), "warn"),
      "primary",
      I18n.t("打开素材库，选一个已有素材绑定到本节点（端子按标题保号）"),
    ),
  );
  ops.appendChild(
    assetBindBtn(
      I18n.t("上传…"),
      () =>
        typeof assetNodeUpload === "function"
          ? assetNodeUpload(node)
          : toast(I18n.t("素材库界面未就绪（app-assets.js）"), "warn"),
      null,
      I18n.t("选本机一个文件夹 → 整体收进素材库成为新素材 → 自动绑定本节点"),
    ),
  );
  if (lost && typeof assetNodeRescanNow === "function")
    ops.appendChild(
      assetBindBtn(
        I18n.t("重新扫描"),
        () => assetNodeRescanNow(),
        null,
        I18n.t("在资源管理器里找回素材夹 / 换回原根目录后，点这里重新识别"),
      ),
    );
  ops.appendChild(
    assetBindBtn(
      I18n.t("打开素材库"),
      () =>
        typeof assetNodeOpenLib === "function"
          ? assetNodeOpenLib(node)
          : toast(I18n.t("素材库界面未就绪（app-assets.js）"), "warn"),
      null,
      I18n.t("打开素材库对话框（左分类 · 右素材 · 可更改根目录）"),
    ),
  );
  box.append(h, p, ops);
  return box;
}
function assetBindBtn(label, run, cls, title) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "mini" + (cls ? " " + cls : "");
  b.textContent = label;
  if (title) b.title = title;
  b.onclick = (ev) => {
    ev.stopPropagation();
    try {
      run();
    } catch (_) {}
  };
  return b;
}

/* 审阅入口按钮（普通 proc_text 节点 · 置于输出按钮组内、与 复制/清空/浏览 并列 · 橙色文字）。
   独立类名，不依赖 n-play 头栏按钮的 26px 定宽，保证文案完整显示。 */
function procReviewOpenEl(node) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "proc-review-open";
  b.textContent = "✎ " + I18n.t("审阅");
  b.title = I18n.t(
    "对本节点输出做所见即所得全文/局部批注，并让 AI 依据批注逐轮修订出新版本（可回看 / 回滚）。",
  );
  b.onclick = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    openTextReview(node);
  };
  return b;
}

/* ═══════════ 工具构建 · 节点入口与方案 / 进度对话框（UI） */

/* 是不是「会被文件类型卡住」的处理节点（口径 = 上半 fileConsumerAccept 登记表），
   或身上已挂着一条工具构建记录（老记录不分 kind 都要能再打开）。 */
function toolBuildEntryNode(node) {
  if (!node || !node.id) return false;
  if (typeof fileConsumerAccept === "function" && fileConsumerAccept(node)) return true;
  return !!(node.toolBuild && typeof node.toolBuild === "object");
}

/* 只读状态快照（缺 app-toolbuild.js 时给一份空态，绝不抛） */
function toolBuildRecordOf(node) {
  let st = null;
  if (typeof toolBuildStateOf === "function") {
    try {
      st = toolBuildStateOf(node);
    } catch (_) {
      st = null;
    }
  }
  return {
    st: st,
    status: String((st && st.status) || "idle"),
    filePath: String((st && st.filePath) || ""),
    fileType: String((st && st.fileType) || ""),
    plan: st ? st.plan : "",
    toolName: String((st && st.toolName) || ""),
    builtAt: String((st && st.builtAt) || ""),
    /* 本次需求（工具构建窗里用户写的那段，app-toolbuild.js 的 toolBuildSetReq 写它）：
       窗重开时要回填输入框，所以这里同源给一份。 */
    req: String((st && st.req) || ""),
    log: (st && Array.isArray(st.log) && st.log) || [],
  };
}

/* 进这个节点的全部入线文件路径（去重，按连线顺序） · 携带文件的来源 kind */
function toolBuildInboundFiles(node) {
  const out = [];
  const seen = Object.create(null);
  if (typeof wireSourceFiles !== "function") return out;
  const wires = (S && S.wf && S.wf.wires) || [];
  wires.forEach((w) => {
    if (!w || String(w.to || "") !== String(node.id || "")) return;
    let list = [];
    try {
      list = wireSourceFiles(w) || [];
    } catch (_) {
      list = [];
    }
    list.forEach((p) => {
      const key = String(p == null ? "" : p).trim();
      if (!key || seen[key]) return;
      seen[key] = 1;
      out.push(key);
    });
  });
  return out;
}

/* 入线里「这个处理节点吃不下」的文件明细（pdf 走 pdf-markdown 链，不计入） */
/* 入线里「这个处理节点吃不下」的文件明细 */
function toolBuildUnsupportedList(node) {
  if (typeof fileSupportDetail !== "function") return [];
  return toolBuildInboundFiles(node)
    .map((p) => {
      try {
        return fileSupportDetail(node, p);
      } catch (_) {
        return null;
      }
    })
    .filter((d) => d && !d.supported && !d.handledElsewhere);
}

/* 入口是否该出现：有吃不下的入线文件，或已有构建记录（状态 / 文件 / 方案任一非空） */
function toolBuildEntryVisible(node) {
  if (!toolBuildEntryNode(node)) return false;
  if (toolBuildUnsupportedList(node).length) return true;
  const r = toolBuildRecordOf(node);
  return !!(node.toolBuild && (r.status !== "idle" || r.filePath || r.plan || r.toolName));
}

function toolBuildStatusLabel(status) {
  if (status === "building") return I18n.t("构建中");
  if (status === "ready") return I18n.t("就绪");
  if (status === "failed") return I18n.t("构建失败");
  return "";
}

/* 头部状态徽标（构建中 / 绿灯 / 失败）；idle 不出徽标 */
function toolBuildStatusChipEl(node) {
  const r = toolBuildRecordOf(node);
  if (!r.status || r.status === "idle") return null;
  const chip = document.createElement("span");
  chip.className =
    "n-chip tb-status tb-status-" + r.status + (r.status === "building" ? " on" : "");
  chip.textContent = toolBuildStatusLabel(r.status);
  chip.title =
    r.status === "building"
      ? I18n.t("工具构建进行中：可点头部 🔧 查看进度")
      : r.status === "ready"
        ? I18n.t("工具构建绿灯：已实测通过并入库")
        : I18n.t("工具构建失败：点头部 🔧 查看日志");
  return chip;
}

function toolBuildEntryTitle(node) {
  const r = toolBuildRecordOf(node);
  if (r.status === "building") return I18n.t("工具构建进行中：点击查看方案与进度");
  if (r.status === "ready")
    return I18n.t("工具构建已就绪：点击重开方案对话框 / 查看日志 / 重跑实测");
  if (r.status === "failed") return I18n.t("工具构建失败：点击查看日志并重试");
  if (toolBuildUnsupportedList(node).length)
    return I18n.t("该处理节点不支持入线文件，可让 AI 搭一个转换工具");
  return I18n.t("工具构建");
}

/* 节点头部按钮：🔧 工具构建（仅入口可见时出现） */
function toolBuildEntryButtonEl(node) {
  if (!toolBuildEntryVisible(node)) return null;
  const r = toolBuildRecordOf(node);
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className =
    "n-play tb-entry-btn" + (r.status && r.status !== "idle" ? " tb-" + r.status : "");
  btn.textContent = "🔧";
  btn.setAttribute("aria-label", I18n.t("工具构建"));
  btn.title = toolBuildEntryTitle(node);
  btn.onclick = (ev) => {
    ev.stopPropagation();
    openToolBuildDialog(node);
  };
  return btn;
}

function toolBuildBriefName(pathOrName) {
  const s = String(pathOrName == null ? "" : pathOrName).trim();
  return s.split(/[\\/]/).pop() || s;
}

/* 节点 body 末尾的入口卡：按钮 + 状态徽标 + 一行摘要（自有节点零影响） */
function appendToolBuildBody(node, body) {
  if (!body || !toolBuildEntryVisible(node)) return;
  const r = toolBuildRecordOf(node);
  const bad = toolBuildUnsupportedList(node);
  const wrap = document.createElement("div");
  wrap.className = "tb-card";
  const head = document.createElement("div");
  head.className = "tb-card-head";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "tb-body-btn";
  btn.textContent = "🔧 " + I18n.t("工具构建");
  btn.title = toolBuildEntryTitle(node);
  btn.onclick = (ev) => {
    ev.stopPropagation();
    openToolBuildDialog(node);
  };
  head.appendChild(btn);
  const chip = toolBuildStatusChipEl(node);
  if (chip) head.appendChild(chip);
  wrap.appendChild(head);
  const sum = document.createElement("div");
  sum.className = "tb-card-sum";
  if (r.status === "ready") sum.textContent = I18n.t("已启用工具：") + (r.toolName || I18n.t("（未命名工具）"));
  else if (r.status === "building") sum.textContent = I18n.t("正在构建工具…");
  else if (r.status === "failed") sum.textContent = I18n.t("构建失败，详见日志");
  else {
    const names = bad.map((d) => toolBuildBriefName(d.path));
    const joined =
      typeof I18n.listJoin === "function" ? I18n.listJoin(names) : names.join("、");
    sum.textContent = I18n.t("入线文件：") + joined;
  }
  wrap.appendChild(sum);
  body.appendChild(wrap);
}

/* 方案是否已有内容（结构化对象或纯文本回文都算） */
function toolBuildPlanEmpty(node) {
  const r = toolBuildRecordOf(node);
  if (r.plan && typeof r.plan === "object") return !Object.keys(r.plan).length;
  return !String(r.plan == null ? "" : r.plan).trim();
}

/* 方案展示文本（结构化走 toolBuildPlanSummaryText；非 JSON 回文整段展示） */
function toolBuildPlanDisplay(node) {
  const r = toolBuildRecordOf(node);
  if (r.plan && typeof r.plan === "object") {
    return typeof toolBuildPlanSummaryText === "function"
      ? toolBuildPlanSummaryText(r.plan)
      : "";
  }
  return String(r.plan == null ? "" : r.plan);
}

/* 正在构建的那个工具节点（按方案文件路径认；找不到构建中的就退该文件的绿灯工具节点） */
function toolBuildBuildingToolNode(filePath) {
  const nodes = (S && S.wf && S.wf.nodes) || [];
  const p = String(filePath || "");
  const same = (a, b) =>
    typeof toolBuildSamePath === "function"
      ? toolBuildSamePath(a, b)
      : String(a || "") === String(b || "");
  let readyHit = null;
  for (const n of nodes) {
    const st = n && n.toolBuild;
    if (!st || typeof st !== "object") continue;
    if (st.status === "building" && (!p || !st.filePath || same(st.filePath, p))) return n;
    if (!readyHit && st.status === "ready" && p && same(st.filePath, p)) readyHit = n;
  }
  return readyHit;
}

/* 开发会话正文片段（构建期间「会话输出」栏用；取不到返回 ""） */
function toolBuildDevSnippet(toolNode) {
  const sid = String((toolNode && toolNode.toolBuildSessionId) || "");
  if (!sid || typeof agentSessionById !== "function") return "";
  let s = null;
  try {
    s = agentSessionById(sid);
  } catch (_) {
    s = null;
  }
  if (!s) return "";
  const msgs = s.messages || [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m && m.role === "assistant" && String(m.content || "").trim()) {
      const t = String(m.content).replace(/\s+/g, " ").trim();
      return t.length > 600 ? "…" + t.slice(-600) : t;
    }
  }
  return "";
}

/* 日志行 → 展示文本（时间 + 级别前缀） */
function toolBuildLogLine(e) {
  const at = String((e && e.at) || "");
  let hms = "";
  if (at) {
    const d = new Date(at);
    if (!isNaN(d.getTime())) hms = d.toTimeString().slice(0, 8);
  }
  const lv = String((e && e.level) || "info");
  const mark = lv === "error" ? "✕ " : lv === "warn" ? "! " : "";
  return (hms ? hms + " " : "") + mark + String((e && e.text) || "");
}

/* 工具构建对话框：本次需求（必填）→ 方案展示（文件类型 / 缺口 / 要点 / 参数表 / 实测用例 / */
function openToolBuildDialog(node, opts) {
  if (!node) return;
  const o = opts && typeof opts === "object" ? opts : {};
  const T = (typeof window === "object" && window && window.ToolBuild) || null;
  const r0 = toolBuildRecordOf(node);
  const bad = toolBuildUnsupportedList(node);
  const filePath = String(o.filePath || r0.filePath || (bad[0] && bad[0].path) || "");

  openOverlay(I18n.t("工具构建") + (node.title ? " · " + node.title : ""), {
    persistent: true,
  });
  const box = document.querySelector("#overlay .overlay-box");
  if (box) box.classList.add("wide");
  const body = document.getElementById("ovBody");
  const foot = document.getElementById("ovFoot");
  body.innerHTML = "";
  foot.innerHTML = "";

  const wrap = document.createElement("div");
  wrap.className = "tb-dlg";
  body.appendChild(wrap);

  const hint = (text) => {
    const d = document.createElement("div");
    d.className = "tb-hint";
    d.textContent = text;
    wrap.appendChild(d);
    return d;
  };
  const metaRow = (label, value) => {
    const row = document.createElement("div");
    row.className = "tb-meta-row";
    const l = document.createElement("span");
    l.className = "tb-meta-label";
    l.textContent = label;
    const v = document.createElement("span");
    v.className = "tb-meta-value";
    v.textContent = String(value == null ? "" : value);
    row.append(l, v);
    wrap.appendChild(row);
    return v;
  };
  const section = (title) => {
    const h = document.createElement("div");
    h.className = "tb-sec-title";
    h.textContent = title;
    wrap.appendChild(h);
    return h;
  };

  hint(
    I18n.t(
      "先写下你希望这个工具做什么（必填）—— AI 按你的需求出方案，不会去读文件内容自己分析；确认后才在画布上搭建工具节点并用这个文件实测。",
    ),
  );
  metaRow(I18n.t("处理节点："), (node.title || "") + (node.kind ? "（" + node.kind + "）" : ""));
  metaRow(
    I18n.t("文件类型："),
    r0.fileType ||
      (filePath && typeof fileTypeOf === "function" ? fileTypeOf(filePath) : "") ||
      I18n.t("未知类型"),
  );
  metaRow(I18n.t("文件："), filePath || I18n.t("（无）"));

  /* ── 本次需求（必填 · 用户写的话是方案与开发的第一依据）── */
  section(I18n.t("本次需求"));
  const reqArea = document.createElement("textarea");
  reqArea.className = "tb-req";
  reqArea.rows = 5;
  reqArea.spellcheck = false;
  reqArea.placeholder = I18n.t(
    "例如：把这个 .xlsx 的每个 sheet 转成一段带表头的 Markdown 文本，数字不要改格式，空单元格留空…",
  );
  reqArea.value = String((toolBuildRecordOf(node) || {}).req || "");
  wrap.appendChild(reqArea);
  const reqNote = document.createElement("div");
  reqNote.className = "tb-hint";
  reqNote.textContent = I18n.t(
    "这段需求会写进方案提示词与开发任务书（随节点保存）；留空时「生成方案 / 确认开发」按钮不可用。",
  );
  wrap.appendChild(reqNote);

  /* ── 方案 ── */
  section(I18n.t("方案"));
  const planBox = document.createElement("pre");
  planBox.className = "tb-plan";
  wrap.appendChild(planBox);

  /* ── 实时进度 ── */
  section(I18n.t("进度"));
  const progressBox = document.createElement("pre");
  progressBox.className = "tb-progress";
  progressBox.hidden = true;
  wrap.appendChild(progressBox);
  const sessionBox = document.createElement("pre");
  sessionBox.className = "tb-session";
  sessionBox.hidden = true;
  wrap.appendChild(sessionBox);

  /* ── 日志（默认收起） ── */
  const logBox = document.createElement("pre");
  logBox.className = "tb-log";
  logBox.hidden = true;
  wrap.appendChild(logBox);

  function paintPlan() {
    const text = toolBuildPlanDisplay(node);
    planBox.textContent = text || I18n.t("尚未生成方案");
  }
  function paintLog() {
    const rr = toolBuildRecordOf(node);
    logBox.textContent = rr.log.length
      ? rr.log.map(toolBuildLogLine).join("\n")
      : I18n.t("（无日志）");
  }
  function toggleLog() {
    logBox.hidden = !logBox.hidden;
    if (!logBox.hidden) {
      paintLog();
      logBox.scrollTop = logBox.scrollHeight;
    }
  }
  paintPlan();

  const ui = {
    busy: false,
    lines: [],
    seen: 0,
    toolSeen: 0,
    timer: 0,
    sessionText: "",
    push(text, level) {
      const t = String(text == null ? "" : text).trim();
      if (!t) return;
      const mark = level === "error" ? "✕ " : level === "warn" ? "! " : "";
      this.lines.push(mark + t);
      progressBox.hidden = false;
      progressBox.textContent = this.lines.join("\n");
      progressBox.scrollTop = progressBox.scrollHeight;
    },
  };

  function pollProgress() {
    const rr = toolBuildRecordOf(node);
    if (rr.log.length > ui.seen) {
      rr.log.slice(ui.seen).forEach((e) => ui.push(e && e.text, e && e.level));
      ui.seen = rr.log.length;
    }
    const toolNode = toolBuildBuildingToolNode(filePath);
    if (!toolNode) return;
    const ts = toolBuildRecordOf(toolNode);
    if (ts.log.length > ui.toolSeen) {
      ts.log.slice(ui.toolSeen).forEach((e) => ui.push(e && e.text, e && e.level));
      ui.toolSeen = ts.log.length;
    }
    const txt = toolBuildDevSnippet(toolNode);
    if (txt && txt !== ui.sessionText) {
      ui.sessionText = txt;
      sessionBox.hidden = false;
      sessionBox.textContent = txt;
      sessionBox.scrollTop = sessionBox.scrollHeight;
    }
  }

  /* 本次需求（必填）：取输入框现值并同步到 node.toolBuild.req。 */
  function reqTextNow() {
    const t = String((reqArea && reqArea.value) || "").trim();
    if (typeof toolBuildSetReq === "function") toolBuildSetReq(node, t);
    return t;
  }
  function wantReq() {
    if (reqTextNow()) return true;
    toast(I18n.t("请先填写「本次需求」：说清这个工具要做什么"), "warn");
    if (reqArea && typeof reqArea.focus === "function") {
      try {
        reqArea.focus();
      } catch (_) {}
    }
    return false;
  }

  /* 方案生成：一次 noCanvas 纯文本运行（app-toolbuild.js 中段），结果写回 node.toolBuild */
  async function generatePlan() {
    if (ui.busy) return;
    if (!filePath) {
      toast(I18n.t("缺少文件路径"), "err");
      return;
    }
    const reqNow = reqTextNow();
    if (!reqNow) {
      wantReq();
      return;
    }
    if (typeof planToolBuildForFile !== "function") {
      toast(I18n.t("智能运行入口未就绪"), "warn");
      return;
    }
    ui.busy = true;
    setFoot();
    planBox.hidden = false;
    planBox.classList.add("tb-plan-loading");
    planBox.textContent = I18n.t("正在生成方案…");
    try {
      const res = await planToolBuildForFile(filePath, node, reqNow);
      const text = String((res && (res.summary || res.text)) || "");
      const plan = res && res.plan ? res.plan : null;
      if (typeof ensureToolBuildState === "function") {
        const st = ensureToolBuildState(node);
        if (st) {
          st.filePath = filePath;
          st.fileType =
            (typeof fileTypeOf === "function" ? fileTypeOf(filePath) : "") ||
            String((res && res.fileType) || "") ||
            st.fileType ||
            "";
          st.plan = plan || text || "";
        }
        if (typeof scheduleSave === "function") scheduleSave(true);
      }
      planBox.classList.remove("tb-plan-loading");
      planBox.textContent = text || I18n.t("（方案为空）");
      if (!res || !res.ok)
        ui.push(I18n.t("方案生成失败：") + String((res && res.error) || ""), "error");
      else ui.push(I18n.t("方案已生成"));
      if (typeof renderCanvas === "function") {
        try {
          renderCanvas();
        } catch (_) {}
      }
    } catch (err) {
      planBox.classList.remove("tb-plan-loading");
      planBox.textContent =
        I18n.t("方案生成失败：") + ((err && err.message) || String(err || ""));
    }
    ui.busy = false;
    setFoot();
  }

  /* 确认开发：调构建链（工具节点 → 开发会话 → 本文件实测 → 入工具库），期间轮询进度 */
  async function runBuild() {
    if (ui.busy) return;
    if (!T || typeof T.buildToolForFile !== "function") {
      ui.push(I18n.t("构建链未就绪（app-toolbuild.js）"), "error");
      toast(I18n.t("构建链未就绪（app-toolbuild.js）"), "warn");
      return;
    }
    if (!filePath) {
      toast(I18n.t("缺少文件路径"), "err");
      return;
    }
    const reqNow = reqTextNow();
    if (!reqNow) {
      wantReq();
      return;
    }
    ui.busy = true;
    setFoot();
    ui.seen = toolBuildRecordOf(node).log.length;
    ui.toolSeen = 0;
    ui.push(I18n.t("开始构建：") + filePath);
    ui.timer = setInterval(pollProgress, 1200);
    let res = null;
    try {
      const plan = toolBuildRecordOf(node).plan;
      res = await T.buildToolForFile(
        node,
        filePath,
        plan && typeof plan === "object" ? plan : {},
        reqNow,
      );
    } catch (err) {
      res = { ok: false, error: (err && err.message) || String(err || "") };
    }
    if (ui.timer) clearInterval(ui.timer);
    ui.timer = 0;
    pollProgress();
    ui.busy = false;
    if (res && res.ok)
      ui.push(I18n.t("构建完成") + " · " + String(res.toolName || ""), "info");
    else ui.push(I18n.t("构建未通过") + " · " + String((res && res.error) || ""), "error");
    paintPlan();
    if (typeof renderCanvas === "function") {
      try {
        renderCanvas();
      } catch (_) {}
    }
    setFoot();
  }

  /* 重跑实测：用登记的文件路径重新试跑当前工具节点（走 app-toolbuild.js 下半） */
  async function rerunTest() {
    if (ui.busy) return;
    const rr = toolBuildRecordOf(node);
    const toolNode =
      T && typeof T.toolBuildFindToolNode === "function" ? T.toolBuildFindToolNode(rr.st) : null;
    if (!toolNode || !T || typeof T.toolBuildTestWithFile !== "function") {
      if (T && typeof T.toolBuildToolDialog === "function") {
        T.toolBuildToolDialog(node);
        return;
      }
      toast(I18n.t("试跑入口未就绪（app-tools.js）"), "warn");
      return;
    }
    ui.busy = true;
    setFoot();
    ui.push(I18n.t("正在用该文件重跑实测…"));
    let res = null;
    try {
      res = await T.toolBuildTestWithFile(toolNode, rr.filePath);
    } catch (err) {
      res = { ok: false, error: (err && err.message) || String(err || "") };
    }
    const digest =
      T && typeof T.toolBuildTestDigest === "function"
        ? T.toolBuildTestDigest(res)
        : String((res && res.error) || "");
    ui.push(digest, res && res.ok ? "info" : "warn");
    if (typeof renderCanvas === "function") {
      try {
        renderCanvas();
      } catch (_) {}
    }
    ui.busy = false;
    setFoot();
  }

  /* 底部按钮的唯一绘制口。留一个引用给需求框的 oninput 用：需求从空变有（或反之）
     要重画按钮 —— 没需求时「生成方案 / 确认开发」是禁用的。 */
  let setFootRef = null;
  function setFoot() {
    foot.innerHTML = "";
    const rr = toolBuildRecordOf(node);
    const hasPlan = !toolBuildPlanEmpty(node);
    const reqFilled = !!String((reqArea && reqArea.value) || "").trim();
    const add = (label, cls, fn, title, enabled) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "mini" + (cls ? " " + cls : "");
      b.textContent = label;
      if (title) b.title = title;
      if (enabled === false) b.disabled = true;
      b.onclick = (ev) => {
        ev.stopPropagation();
        fn();
      };
      foot.appendChild(b);
      return b;
    };
    add(I18n.t("查看日志"), "", toggleLog, I18n.t("查看工具构建日志"), !ui.busy);
    add(
      I18n.t("重新生成方案"),
      "",
      generatePlan,
      I18n.t("按当前「本次需求」重新设计转换方案（需先填好需求）"),
      !ui.busy,
    );
    if (rr.status === "ready" || rr.status === "failed")
      add(I18n.t("重跑实测"), "", rerunTest, I18n.t("用该文件重新试跑当前工具节点"), !ui.busy);
    if (rr.status === "ready" && T && typeof T.toolBuildToolDialog === "function")
      add(I18n.t("管理工具"), "", () => T.toolBuildToolDialog(node), "", !ui.busy);
    add(
      I18n.t("打开工具库"),
      "",
      () => {
        if (typeof openToolsLibrary === "function") openToolsLibrary();
        else toast(I18n.t("工具库不可用"), "warn");
      },
      "",
      !ui.busy,
    );
    add(I18n.t("取消"), "", () => closeOverlay(), "", !ui.busy);
    if (ui.busy) add(I18n.t("构建中…"), "primary", () => {}, "", false);
    else if (hasPlan)
      add(
        I18n.t("确认开发"),
        "primary",
        runBuild,
        I18n.t("按此方案搭建工具节点并实测"),
        reqFilled,
      );
    else
      add(
        I18n.t("生成方案"),
        "primary",
        generatePlan,
        I18n.t("按「本次需求」设计转换方案（不读文件内容）"),
        reqFilled,
      );
  }
  setFootRef = setFoot;
  /* 需求框：改动即时落进 node.toolBuild.req（随节点保存），并重画底部按钮的可用态 */
  reqArea.oninput = () => {
    if (typeof toolBuildSetReq === "function") toolBuildSetReq(node, reqArea.value);
    if (typeof scheduleSave === "function") {
      try {
        scheduleSave();
      } catch (_) {}
    }
    if (setFootRef) setFootRef();
  };
  setFoot();

  /* 自动出方案的老入口（o.autoPlan）同样先要需求：没需求就不自动跑，改为把光标放进需求框
     —— 静默发一次「没需求」的模型调用比不跑更糟。 */
  if (o.autoPlan && toolBuildPlanEmpty(node)) {
    if (reqTextNow()) generatePlan();
    else if (typeof reqArea.focus === "function") {
      try {
        reqArea.focus();
      } catch (_) {}
    }
  }
}

/* 泛用文件节点的 body：一颗「上传文件」按钮 + 一行说明；文件解析不出来时（node.anyFile */
function buildInputAnyBody(node, body) {
  const keptPath = String(node.anyFile || "").trim();
  if (
    keptPath &&
    typeof pdfIsPdfPath === "function" &&
    pdfIsPdfPath(keptPath) &&
    typeof openPdfPreview === "function"
  ) {
    const name = fileName(keptPath);
    const card = document.createElement("button");
    card.type = "button";
    card.className = "n-any-pdf";
    card.innerHTML = PDF_OPEN_ICON_SVG;
    const nameEl = document.createElement("span");
    nameEl.className = "n-any-pdf-name";
    nameEl.textContent = name;
    card.appendChild(nameEl);
    card.title =
      I18n.t("预览这份 PDF：应用内翻页查看（窗里可切到系统阅读器）") +
      "\n" +
      keptPath;
    card.setAttribute("aria-label", I18n.t("预览 PDF"));
    card.onclick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      openPdfPreview(keptPath, { title: name });
    };
    body.appendChild(card);
    return;
  }
  if (keptPath && typeof isMidiPath === "function" && isMidiPath(keptPath)) {
    const name = fileName(keptPath);
    const card = document.createElement("button");
    card.type = "button";
    card.className = "n-any-pdf";
    card.innerHTML =
      (typeof MTKindIcons !== "undefined" &&
        MTKindIcons &&
        MTKindIcons.SVG &&
        MTKindIcons.SVG.audio_to_midi) ||
      "";
    const nameEl = document.createElement("span");
    nameEl.className = "n-any-pdf-name";
    nameEl.textContent = name;
    card.appendChild(nameEl);
    card.title = I18n.t("点击打开 MIDI 文件") + "\n" + keptPath;
    card.setAttribute("aria-label", I18n.t("点击打开 MIDI 文件"));
    card.onclick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (window.api && window.api.shellOpenPath)
        window.api.shellOpenPath(keptPath);
    };
    body.appendChild(card);
    const midiNote = document.createElement("div");
    midiNote.className = "n-any-note";
    midiNote.textContent = I18n.t("MIDI 文件 · 可直连本地音乐生成 / YuE2 的 ABC 端口或保存节点");
    body.appendChild(midiNote);
  } else if (keptPath) {
    /* 解析不出来 → 仅保留路径：正文块就是这条路径（可选中复制），文案说清它是什么。
       不提供正文编辑 —— 本节点对外给的正是这段路径，改了就不是那个文件了。 */
    const pathEl = document.createElement("div");
    pathEl.className = "n-any-path";
    pathEl.textContent = keptPath;
    pathEl.title = keptPath;
    body.appendChild(pathEl);
    const keptNote = document.createElement("div");
    keptNote.className = "n-any-note";
    /* PDF（拖入画布建成的那一类）：它不是「解析不出来」，只是不做正文抽取 —— 文案别说错 */
    keptNote.textContent =
      typeof pdfIsPdfPath === "function" && pdfIsPdfPath(keptPath)
        ? I18n.t("PDF 原样保留（不解析成文本）· 下游引用到的就是这段路径")
        : I18n.t(
            "解析不出文本 · 仅保留文件路径，下游引用到的就是这段路径",
          );
    body.appendChild(keptNote);
  }
  const pick = document.createElement("button");
  pick.type = "button";
  pick.className = "n-any-upload";
  pick.textContent =
    "⬆ " + (keptPath ? I18n.t("重新选择文件") : I18n.t("上传文件"));
  pick.title = I18n.t(
    "从本机选一个任意类型的文件 · 按文件类型自动转为文本 / 图像 / 音频 / 视频节点",
  );
  pick.onclick = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (typeof uploadIntoAnyNode === "function") uploadIntoAnyNode(node);
    else toast(I18n.t("文件节点逻辑未就绪（app.js）"), "warn");
  };
  body.appendChild(pick);
  const note = document.createElement("div");
  note.className = "n-any-note";
  note.textContent = I18n.t("也可点上方按钮或右键本节点 · 手动指定要转成哪种输入节点");
  body.appendChild(note);
}

/* 已下线插件的旧节点（目前只有 longcat_avatar_gen）：插件不再随包提供，节点本身
   也不在任何注册表里，节点体只剩「只读占位 + 删除」—— 不做迁移，不冒充还能跑。
   ⚙ / ▶ 等入口由 registry 判定自动消失（kind 查不到），这里只补节点体文案。 */
function buildRemovedPluginBody(node, body) {
  body.innerHTML = "";
  const box = document.createElement("div");
  box.className = "n-status";
  box.style.whiteSpace = "pre-wrap";
  box.textContent =
    I18n.t("插件已移除") +
    "\n" +
    I18n.t("「LongCat 数字人」插件已下线，这个节点不能再运行。它不会影响画布其它节点，直接删掉即可；已生成的视频仍在原处。");
  body.appendChild(box);
  const btn = document.createElement("button");
  btn.className = "n-play";
  btn.style.marginTop = "8px";
  btn.textContent = I18n.t("删除这个节点");
  btn.onclick = (ev) => {
    ev.stopPropagation();
    deleteNode(node.id);
  };
  body.appendChild(btn);
}

/* 所有节点板身多行文本框统一允许纵向拉高（含原生右下角拖拽 + 缩放感知底边拖条 + 高度持久化）。
 * 跳过代码编辑叠加层 (.js-edit-input)、已有专属拖条 (.suno-ta-wrap / .n-asset-textwrap / .ta-grow)
 * 与浏览态只读预览框；不改动 .n-text 字体/内边距度量，以免破坏镜像层对齐。 */
function enhanceNodeTextareas(body, node) {
  if (!body || !node || typeof body.querySelectorAll !== "function") return;
  const tas = body.querySelectorAll("textarea");
  if (!tas || !tas.length) return;
  const isBrowse = !!(
    body.parentElement &&
    body.parentElement.classList &&
    body.parentElement.classList.contains("browse")
  );
  let idx = 0;
  for (const ta of tas) {
    if (!ta || ta.dataset.mtTaEnhanced === "1") continue;
    if (ta.classList.contains("js-edit-input")) continue;
    if (ta.classList.contains("ta-grow")) continue;
    if (
      ta.closest(".suno-ta-wrap") ||
      ta.closest(".n-asset-textwrap") ||
      ta.closest(".ta-grow-host")
    )
      continue;
    if (isBrowse && ta.readOnly) continue;

    ta.dataset.mtTaEnhanced = "1";
    ta.classList.add("n-ta-vresizable");

    const key = ta.dataset.taKey || "ta_" + idx++;
    const minH = Math.max(44, parseInt(ta.style.minHeight, 10) || 48);
    const maxH = 720;
    const promptWrap = ta.closest(".n-prompt-wrap");
    const promptField = promptWrap ? promptWrap.closest(".n-prompt") : null;

    const releaseFlex = () => {
      ta.style.flex = "0 0 auto";
      ta.style.maxHeight = "none";
      if (promptWrap) promptWrap.style.flex = "0 0 auto";
      if (promptField) promptField.style.flex = "0 0 auto";
    };
    const applyHeight = (h) => {
      const clamped = Math.max(minH, Math.min(maxH, Math.round(Number(h) || minH)));
      releaseFlex();
      ta.style.height = clamped + "px";
      ta.dataset.mtUserHeight = String(clamped);
    };
    const persistHeight = (h) => {
      const clamped = Math.max(minH, Math.min(maxH, Math.round(Number(h) || 0)));
      if (clamped < minH) return;
      if (!node._taHeights || typeof node._taHeights !== "object") node._taHeights = {};
      if (node._taHeights[key] !== clamped) {
        node._taHeights[key] = clamped;
        if (typeof scheduleSave === "function") scheduleSave();
      }
    };
    const resetHeight = () => {
      ta.style.height = "";
      ta.style.flex = "";
      ta.style.maxHeight = "";
      delete ta.dataset.mtUserHeight;
      if (promptWrap) promptWrap.style.flex = "";
      if (promptField) promptField.style.flex = "";
      if (node._taHeights && key in node._taHeights) {
        delete node._taHeights[key];
        if (typeof scheduleSave === "function") scheduleSave();
      }
    };

    const saved = node._taHeights && Number(node._taHeights[key]);
    if (Number.isFinite(saved) && saved >= minH) applyHeight(saved);

    ta.addEventListener("mousedown", (ev) => {
      ev.stopPropagation();
      const cw = ta.clientWidth || 0;
      const ch = ta.clientHeight || 0;
      if (cw > 24 && ch > 24 && ev.offsetX >= cw - 18 && ev.offsetY >= ch - 18) {
        releaseFlex();
        ta.dataset.mtNativeResizing = "1";
        const onUp = () => {
          window.removeEventListener("mouseup", onUp, true);
          delete ta.dataset.mtNativeResizing;
          if (ta.isConnected && ta.style.height) {
            const h = ta.offsetHeight;
            if (h >= minH) {
              applyHeight(h);
              persistHeight(h);
            }
          }
        };
        window.addEventListener("mouseup", onUp, true);
      }
    });

    const anchor = promptWrap || ta;
    if (!anchor.parentElement) continue;
    const handle = document.createElement("div");
    handle.className = "n-ta-resize";
    handle.title = I18n.t("上下拖拽调整高度（双击恢复默认）");
    handle.addEventListener("mousedown", (ev) => {
      ev.stopPropagation();
      ev.preventDefault();
      const startY = ev.clientY;
      const startH = Math.max(minH, ta.offsetHeight || minH);
      let nextH = startH;
      let moved = false;
      handle.classList.add("dragging");
      const onMove = (mv) => {
        const zoom =
          typeof S === "object" && S && S.cam && Number(S.cam.z) > 0
            ? Number(S.cam.z)
            : 1;
        const dy = (mv.clientY - startY) / zoom;
        if (Math.abs(dy) > 1) moved = true;
        nextH = Math.max(minH, Math.min(maxH, Math.round(startH + dy)));
        applyHeight(nextH);
      };
      const onUp = () => {
        window.removeEventListener("mousemove", onMove, true);
        window.removeEventListener("mouseup", onUp, true);
        handle.classList.remove("dragging");
        if (moved) persistHeight(nextH);
      };
      window.addEventListener("mousemove", onMove, true);
      window.addEventListener("mouseup", onUp, true);
    });
    handle.addEventListener("dblclick", (ev) => {
      ev.stopPropagation();
      ev.preventDefault();
      resetHeight();
    });
    if (typeof anchor.insertAdjacentElement === "function") {
      anchor.insertAdjacentElement("afterend", handle);
    } else if (anchor.nextSibling) {
      anchor.parentElement.insertBefore(handle, anchor.nextSibling);
    } else {
      anchor.parentElement.appendChild(handle);
    }
  }
}

function buildBody(node, body) {
  /* 应用节点（kind appnode）：卡片 = 应用名 + 状态（点 body **弹出独立窗口**跑这个应用），
     卡片与窗口那条链都在 renderer/app-appnode.js（未载入时照旧渲染空卡片）。 */
  if (node.kind === "appnode" && typeof appNodeBuildBody === "function") {
    appNodeBuildBody(node, body);
    return;
  }
  /* 浏览态（未选中）优先走只读视图分支；handler 未接管时回落到下方编辑态渲染 */
  if (nodeBrowseMode(node) && buildBrowseBody(node, body)) return;
  if (node.kind === "longcat_avatar_gen") {
    buildRemovedPluginBody(node, body);
    return;
  }
  /* 质检节点（五种同构）：板身只放运行结果（总分 / 判定 / 各维分）+ 可直接改的 JSON 评分标准，
     不写任何说明文字；操作面是 ⚙ 设置与「人工裁决」按钮（renderer/app-qa.js）。 */
  if (typeof isQaKindNode === "function" && isQaKindNode(node)) {
    if (typeof qaBuildBody === "function") qaBuildBody(node, body);
    else body.appendChild(document.createTextNode(I18n.t("质检执行体未加载")));
    return;
  }
  /* 函数节点 / 工具节点（工具＝super + tool:true 变体，判定 isToolNode）：
     参数即端子 · 收起时是叶子形态。工具壳被用户展开（进入内部子画布）时
     仍走下方 super 分支，由舞台承载内部图。 */
  if (node.kind === "function" || (isToolNode(node) && !superIsOpenShell(node))) {
    ensureFnToolNodeState(node);
    buildFnToolBodyMain(node, body, node.kind !== "function");
    return;
  }
  /* 素材节点（kind "asset"）：内容条目 = 端子，body 按类型逐条列出全部内容
     （标题 + 内容视图，竖排 · 可下拉滚动）。编辑 / 浏览走素材库读写（app-assets.js），
     改的就是库里那份 —— 删掉画布，内容照样留在素材夹里。 */
  if (node.kind === "asset") {
    buildAssetBody(node, body);
    return;
  }
  /* 泛用文件节点（kind input_any）：body 只有「上传文件」一颗按钮 —— 类型由文件本身决定， */
  if (node.kind === "input_any") {
    buildInputAnyBody(node, body);
    return;
  }
  /* 表单输入（kind input_form）：板身只放摘要（表单名 / 未填必填 / 前几行内容 / 素材缩略），
     双击或「展开编辑」进大面板（字段编辑 / 拖入素材 / 描述 / 标注 / 识图 / JSON）。
     实现全部在 renderer/app-input-form.js；这里只是一处挂载点（脚本未加载时给一行提示）。 */
  if (node.kind === "input_form") {
    body.classList.add("if-board-wrap");
    if (window.IF && typeof window.IF.renderBody === "function") {
      window.IF.renderBody(node, body);
    } else {
      const hint = document.createElement("div");
      hint.className = "n-empty";
      hint.textContent = I18n.t("表单模块未加载（renderer/app-input-form.js）");
      body.appendChild(hint);
    }
    return;
  }
  if (node.kind === "input_batch") {
    if (typeof window !== "undefined" && window.MTBatchUI && typeof window.MTBatchUI.renderBatchInputBody === "function") {
      window.MTBatchUI.renderBatchInputBody(node, body);
    } else {
      const hint = document.createElement("div");
      hint.className = "n-empty";
      hint.textContent = I18n.t("批量模块未加载（renderer/app-batch-ui.js）");
      body.appendChild(hint);
    }
    return;
  }
  if (node.kind === "input_text") {
    /* 纯 JSON：正文换成「JSON 表单」视图（可编辑节点可改、只读 / 继承形态只读展示）。
       识别与表单实现都在 renderer/app-node-params.js；这里只是一处挂载点，
       没有接管时（普通正文 / 批量条目 / 超限）原样走下面的既有分支。 */
    if (typeof NParam === "object" && NParam && typeof NParam.jsonBodyFor === "function") {
      let took = false;
      try {
        took = NParam.jsonBodyFor(node, body);
      } catch (e) {
        took = false;
      }
      if (took) return;
    }
    if (node.ro) {
      const ta = document.createElement("textarea");
      ta.className = "n-text";
      ta.readOnly = true;
      ta.spellcheck = false;
      ta.value = node.text || "";
      applyTextNodeFontSize(node, ta);
      body.appendChild(ta);
    } else if (inputInherited(node)) {
      /* 只读：继承输入内容 */
      const disp = displayValueOf(firstSource(node), node);
      if (disp && disp.items && disp.items.length) {
        const list = document.createElement("div");
        list.className = "n-bentries";
        readonlyBatchRows(disp.items, list, false);
        body.appendChild(list);
      } else if (disp && disp.text != null) {
        const ta = document.createElement("textarea");
        ta.className = "n-text";
        ta.readOnly = true;
        ta.spellcheck = false;
        ta.value = disp.text;
        applyTextNodeFontSize(node, ta);
        body.appendChild(ta);
      } else if (disp && disp.image) {
        const wrap = document.createElement("div");
        wrap.className = "n-img";
        const img = document.createElement("img");
        img.src = thumbUrlWithBust(disp.image);
        bindImagePreview(
          img,
          disp.image,
          disp.title || singleImageTitle({ imageAsset: disp.image, sourceName: "" }),
        );
        wrap.appendChild(img);
        body.appendChild(wrap);
      } else {
        const hint = document.createElement("div");
        hint.className = "n-empty";
        /* 来源是函数节点时指名道姓说清为什么没值（没跑 / 该端子没输出 / 上游报错）；
           其余来源保持原占位不变（口径见 app.js 的 fnSourceEmptyHintOf）。 */
        hint.textContent =
          (typeof fnSourceEmptyHintOf === "function" && fnSourceEmptyHintOf(node)) ||
          I18n.t("（等待上游输出…）内容只读");
        body.appendChild(hint);
        /* 上游还没有值，但用户在节点里写过正文 —— 说清「你写的那段不参与取值」，
           否则用户会以为节点坏了（这正是「我明明给了路径却报缺少路径」的现场）。 */
        const own = String(node.text || "").trim();
        if (node.kind === "input_text" && own) {
          const w = document.createElement("div");
          w.style.cssText =
            "flex:none;font-size:10.5px;line-height:1.35;color:#e8bf5a;background:rgba(232,191,90,.12);border:1px solid rgba(232,191,90,.4);border-radius:5px;padding:3px 6px";
          w.textContent = I18n.t(
            "本节点正文不参与取值（已连入线 = 继承态）：断开入线才用正文，或先让上游出值",
          );
          w.title = I18n.t(
            "继承态下节点正文只作历史保留，下游拿到的是上游的值（上游为空就是空）",
          );
          body.appendChild(w);
          /* 一条正面出路（提示之外真的能动手）：断开入线 = 回到「用我自己写的正文」。
             走的是与「删除连线」同一条路径（pushHistory + 改 S.wf.wires + 撤销/落盘），
             所以 Ctrl+Z 能原样恢复，不是另造一套语义。 */
          const fix = document.createElement("button");
          fix.type = "button";
          fix.className = "mini";
          fix.textContent = I18n.t("改用正文（断开入线）");
          fix.title = I18n.t(
            "断开连进本节点的线：本节点回到「用自己写的正文」，下游立刻能取到它（可 Ctrl+Z 撤销）",
          );
          fix.onclick = (ev) => {
            ev.stopPropagation();
            if (!S.wf) return;
            const inc = (S.wf.wires || []).filter((x) => x.to === node.id);
            if (!inc.length) return;
            pushHistory();
            for (const x of inc) {
              const k = S.wf.wires.indexOf(x);
              if (k >= 0) S.wf.wires.splice(k, 1);
            }
            clearDownstream(node.id);
            scheduleSave();
            renderCanvas();
            toast(I18n.t("已断开入线：本节点改为使用自己写的正文（Ctrl+Z 可撤销）"), "ok");
          };
          body.appendChild(fix);
        }
      }
    } else if (node.batch) {
      const list = document.createElement("div");
      list.className = "n-bentries";
      for (const e of node.entries) list.appendChild(bentryTextRow(node, e));
      if (!node.entries.length) {
        const hint = document.createElement("div");
        hint.className = "n-empty";
        hint.textContent = I18n.t("暂无条目 · 点击下方按钮添加或导入 YAML");
        list.appendChild(hint);
      }
      body.appendChild(list);
      const ops = document.createElement("div");
      ops.className = "bentry-ops";
      const add = document.createElement("button");
      add.className = "mini";
      add.textContent = I18n.t("＋ 添加条目");
      add.onclick = () => {
        pushHistory();
        node.entries.push({
          id: uid("e"),
          title: I18n.t("条目 ") + (node.entries.length + 1),
          content: "",
        });
        clearDownstream(node.id);
        scheduleSave();
        renderCanvas();
      };
      const imp = document.createElement("button");
      imp.className = "mini";
      imp.textContent = I18n.t("导入 YAML");
      imp.title = I18n.t("从文件导入条目（field=标题，内容=内容）");
      imp.onclick = () => importYaml(node);
      const paste = document.createElement("button");
      paste.className = "mini";
      paste.textContent = I18n.t("粘贴 YAML");
      paste.title = I18n.t("从剪贴板读取 YAML（field=标题，内容=内容）并写入条目");
      paste.onclick = () => pasteYaml(node);
      ops.appendChild(add);
      ops.appendChild(imp);
      ops.appendChild(paste);
      body.appendChild(ops);
    } else {
      const ta = document.createElement("textarea");
      ta.className = "n-text";
      ta.spellcheck = false;
      ta.placeholder = I18n.t("在此输入文本内容");
      ta.value = node.text || "";
      /* 字号：与失焦后的 Markdown 预览读同一个 node.fontSize（见 textNodeFontSize） */
      applyTextNodeFontSize(node, ta);
      ta.addEventListener("input", () => {
        node.text = ta.value;
      });
      /* 板身正文的 Tab / Shift+Tab（renderer/app-mdedit.js 的共享实现 tabSource）： */
      if (typeof MTMdEdit !== "undefined" && MTMdEdit && typeof MTMdEdit.bindSource === "function") {
        try {
          MTMdEdit.bindSource(ta);
        } catch (_) {}
      }
      /* 粘贴截图 → 询问窗二选一（图像路径 / 识图）：走 renderer/app-paste-shot.js。
         只有**纯图**粘贴才拦（有文字时文本优先、原生粘贴照旧）；插入后由上面那颗 input
         监听写回 node.text，不另造一条正文通路。 */
      if (window.MTPasteShot && typeof window.MTPasteShot.bindBoardTextarea === "function") {
        try {
          window.MTPasteShot.bindBoardTextarea(ta);
        } catch (_) {}
      }
      /* 正文框直接铺在 .n-body 里（flex:1，尺寸口径与套壳时一致）。 */
      body.appendChild(ta);
    }
  } else if (node.kind === "input_image") {
    if (node.ro) {
      if (node.imageAsset) {
        const wrap = document.createElement("div");
        wrap.className = "n-img";
        const img = document.createElement("img");
        img.src = thumbUrlWithBust(node.imageAsset);
        bindImagePreview(img, node.imageAsset, singleImageTitle(node));
        wrap.appendChild(img);
        wrap.appendChild(makeImageMetaEl(node.imageAsset));
        body.appendChild(wrap);
      } else {
        const hint = document.createElement("div");
        hint.className = "n-empty";
        hint.textContent = I18n.t("（无图像）");
        body.appendChild(hint);
      }
    } else if (inputInherited(node)) {
      /* 只读：继承输入内容 */
      const disp = displayValueOf(firstSource(node), node);
      if (disp && disp.images && disp.images.length) {
        const list = document.createElement("div");
        list.className = "n-bentries";
        readonlyBatchRows(disp.images, list, true);
        body.appendChild(list);
      } else if (disp && disp.image) {
        const wrap = document.createElement("div");
        wrap.className = "n-img";
        const img = document.createElement("img");
        img.src = thumbUrlWithBust(disp.image);
        bindImagePreview(
          img,
          disp.image,
          disp.title || I18n.t("输入图像"),
        );
        wrap.appendChild(img);
        wrap.appendChild(makeImageMetaEl(disp.image));
        body.appendChild(wrap);
      } else if (disp && disp.text != null) {
        const ta = document.createElement("textarea");
        ta.className = "n-text";
        ta.readOnly = true;
        ta.spellcheck = false;
        ta.value = disp.text;
        body.appendChild(ta);
      } else {
        const hint = document.createElement("div");
        hint.className = "n-empty";
        hint.textContent = I18n.t("（等待上游输出中）内容只读");
        body.appendChild(hint);
      }
    } else if (node.batch) {
      const list = document.createElement("div");
      list.className = "n-bentries";
      for (const e of node.entries) list.appendChild(bentryImageRow(node, e));
      if (!node.entries.length) {
        const hint = document.createElement("div");
        hint.className = "n-empty";
        hint.textContent = I18n.t("暂无条目 · 添加图像或拖拽多张图像到节点上");
        list.appendChild(hint);
      }
      body.appendChild(list);
      const ops = document.createElement("div");
      ops.className = "bentry-ops";
      const add = document.createElement("button");
      add.className = "mini";
      add.textContent = I18n.t("＋ 添加图像");
      add.onclick = async () => {
        const r = await window.api.fileOpenDialog({
          title: I18n.t("添加图像（可多选）"),
          filters: [
            {
              name: I18n.t("图像"),
              extensions: ["png", "jpg", "jpeg", "webp", "gif", "bmp"],
            },
          ],
          multi: true,
        });
        if (!r.paths || !r.paths.length) return;
        for (const p of r.paths) {
          const copied = await copyImageFromPath(p, node.id);
          node.entries.push(
            makeImageBatchEntry(copied.path, copied.sourceName),
          );
        }
        clearDownstream(node.id);
        scheduleSave();
        renderCanvas();
        toast(I18n.t("已添加 ") + r.paths.length + I18n.t(" 张图像"), "ok");
      };
      ops.appendChild(add);
      body.appendChild(ops);
    } else {
      const wrap = document.createElement("div");
      wrap.className = "n-img";
      /* 整块都进预览：以前只有 <img> 本体开灯箱（img 自己 stopPropagation）， */
      wrap.title = node.imageAsset
        ? I18n.t("点击此处任意位置预览大图；换图走「选择图像」或把文件拖到节点上")
        : I18n.t("点击此处选择图像，或把文件拖到节点上");
      wrap.onclick = () => {
        if (node.imageAsset) {
          if (typeof openImageLightbox === "function")
            openImageLightbox(
              node.imageAsset,
              singleImageTitle(node) || fileName(node.imageAsset),
            );
          return;
        }
        pickImage(node);
      };
      fillImageArea(node, wrap);
      body.appendChild(wrap);
      const ops = document.createElement("div");
      ops.className = "n-img-ops";
      const b1 = document.createElement("button");
      b1.className = "mini";
      b1.textContent = I18n.t("选择图像");
      b1.onclick = () => pickImage(node);
      const b2 = document.createElement("button");
      b2.className = "mini";
      b2.textContent = I18n.t("清除");
      b2.onclick = () => {
        if (node.imageAsset) invalidateImageMeta(node.imageAsset);
        node.imageAsset = "";
        node.sourceName = "";
        clearDownstream(node.id);
        scheduleSave();
        renderCanvas();
      };
      ops.appendChild(b1);
      ops.appendChild(b2);
      body.appendChild(ops);
    }
  } else if (node.kind === "input_audio" || node.kind === "input_video") {
    /* 音频 / 视频输入：选择与本机预览。mediaAsset 存原始绝对路径（音视频往往很大， */
    const isVid = node.kind === "input_video";
    const inheriting =
      typeof mediaInputInherited === "function" && mediaInputInherited(node);
    const inhVal =
      inheriting && typeof inheritedMediaValueOf === "function"
        ? inheritedMediaValueOf(node)
        : null;
    const inhPath = String((inhVal && inhVal.path) || "").trim();
    const wrap = document.createElement("div");
    wrap.className = "n-av";
    wrap.title = inheriting
      ? I18n.t("继承上游输入（只读）：内容取自接进来的那条线，拔线即恢复本节点自己的文件")
      : I18n.t("点击此处可更换文件；也可直接把媒体文件拖到本节点");
    wrap.onclick = (ev) => {
      /* 播放器控件本体不触发换文件（点了也没选到空白处） */
      if (ev.target && ev.target.classList && ev.target.classList.contains("n-av-el"))
        return;
      if (inheriting) {
        toast(I18n.t("该节点已继承输入，内容只读"), "warn");
        return;
      }
      pickMediaForNode(node);
    };
    const p = inheriting ? inhPath : String(node.mediaAsset || "").trim();
    if (p) {
      /* 音频：方角波形预览器（点波形任意位置试听）；视频：先给首帧静图，点一下才在
         原地换成池化播放器并自动播放（见 renderer/app-mediaview.js 的 mediaViewPoster）。
         两者的 .n-av-el 类都保留 —— 节点点击换文件与拖拽放行都认这个类。 */
      const bad = document.createElement("div");
      bad.className = "n-av-ghost";
      bad.style.display = "none";
      bad.textContent = I18n.t("文件不存在或本机播放器无法解码该格式");
      if (isVid) {
        mediaViewPoster(wrap, {
          cls: "n-av-el",
          path: p,
          bust: p,
          onError: (v) => {
            if (v) v.style.display = "none";
            bad.style.display = "";
          },
        });
      } else {
        const media = wavePreviewCreate("");
        media.preload = "metadata";
        /* 音频预览器外壳是 <div>：只补类名，不能整块覆盖 className（会丢掉 .n-wave），
           音源也不走 .src 属性而是 wavePreviewSetSource。 */
        media.classList.add("n-av-el");
        if (typeof wavePreviewSetSource === "function") wavePreviewSetSource(media, p, p);
        media.addEventListener("error", () => {
          media.style.display = "none";
          bad.style.display = "";
        });
        mediaViewAttach(media, wrap, "");
      }
      wrap.appendChild(bad);
    } else {
      const g = document.createElement("div");
      g.className = "n-av-ghost";
      g.textContent = inheriting
        ? (isVid
            ? I18n.t("等待上游视频（已继承输入）")
            : I18n.t("等待上游音频（已继承输入）"))
        : (isVid ? I18n.t("未选择视频") : I18n.t("未选择音频")) +
          "\n" +
          I18n.t("点击此处选择，或直接把媒体文件拖到本节点");
      g.style.whiteSpace = "pre-line";
      wrap.appendChild(g);
    }
    body.appendChild(wrap);

    const nameRow = document.createElement("div");
    nameRow.className = "n-av-name" + (p ? "" : " empty");
    nameRow.textContent = p
      ? fileName(p)
      : inheriting
        ? (isVid ? I18n.t("继承：等待上游视频") : I18n.t("继承：等待上游音频"))
        : isVid
          ? I18n.t("未绑定视频文件")
          : I18n.t("未绑定音频文件");
    if (p) {
      nameRow.title =
        (inheriting ? I18n.t("继承上游输入（只读）") + "\n" : "") +
        p +
        "\n" +
        I18n.t("点击在文件夹中显示");
      nameRow.onclick = () => {
        if (window.api && window.api.shellShowItem) window.api.shellShowItem(p);
      };
    }
    body.appendChild(nameRow);
    if (inheriting) {
      /* 继承标记：让用户一眼看出这段音频不是本节点自己的（内容只读） */
      const tag = document.createElement("div");
      tag.className = "n-av-note";
      tag.textContent = I18n.t("已继承上游输入（只读）");
      body.appendChild(tag);
    }

    const ops = document.createElement("div");
    ops.className = "n-img-ops n-av-ops";
    const b1 = document.createElement("button");
    b1.className = "mini";
    b1.textContent = isVid ? I18n.t("选择视频") : I18n.t("选择音频");
    b1.onclick = () => pickMediaForNode(node);
    const b2 = document.createElement("button");
    b2.className = "mini";
    b2.textContent = I18n.t("清除");
    b2.onclick = () => {
      if (!p) return;
      pushHistory();
      node.mediaAsset = "";
      node.sourceName = "";
      clearDownstream(node.id);
      scheduleSave();
      renderCanvas();
    };
    /* 继承态：选择 / 录制 / 清除一律不挂（内容只读，先断开那条入线）——「转录」保留 */
    if (!inheriting) ops.appendChild(b1);
    /* 继承态唯一的出路：把上游这份媒体固化下来并切断入线，回到普通音视频输入节点 */
    if (inheriting) ops.appendChild(freezeInputButton(node));
    /* 「录制」按钮（renderer/app-recaudio.js）：只有**音频**节点能现场录 —— 录完在那张节点上
       就地绑定新文件（record_{yyyymmddhhmmss}.mp3）。视频节点不给（本轮口径）。 */
    if (!isVid && !inheriting && typeof recOpsButton === "function") {
      try {
        ops.appendChild(recOpsButton(node));
        /* 「内录」：录系统正在播放的所有声音（同一条录制链路，文件名 sysrec_*.mp3） */
        if (typeof recSysOpsButton === "function") ops.appendChild(recSysOpsButton(node));
      } catch (e) {}
    }
    if (!inheriting) ops.appendChild(b2);
    /* 「转录」按钮（renderer/app-asr.js）：点一下展开 / 收起源文件的转写文本区，
       还没有转写时就地转一次（本机 SenseVoice 模型，与话筒听写同一份）。 */
    if (typeof asrOpsButton === "function") {
      try {
        ops.appendChild(asrOpsButton(node));
      } catch (e) {}
    }
    body.appendChild(ops);

    const note = document.createElement("div");
    note.className = "n-av-note";
    note.textContent = isVid
      ? I18n.t("视频输入 · 视频输出 + 转写输出")
      : I18n.t("音频输入 · 音频输出 + 转写输出");
    body.appendChild(note);
    /* 转写块（renderer/app-asr.js）：音频 / 视频节点自己的转写文本（可编辑、可重转）。
       接进文字节点时，文字节点运行前就取这里备好的文字（见 app-nodes.js 的运行前闸门）。 */
    if (typeof asrAppendNodeBody === "function") {
      try {
        asrAppendNodeBody(node, body);
      } catch (e) {}
    }
    /* 录制态徽标（renderer/app-recaudio.js）：这张节点正在录时，body 尾部叠一条
       「● 录制中 00:12」；没在录则一个元素都不加（由该模块自己判定与刷新文本）。 */
    if (!isVid && typeof recAppendNodeBadge === "function") {
      try {
        recAppendNodeBadge(node, body);
      } catch (e) {}
    }
  } else if (node.kind === "input_file") {
    const list = document.createElement("div");
    list.className = "n-bentries db-file-list";
    for (const f of node.files || []) list.appendChild(dbFileRowEl(node, f));
    if (!(node.files || []).length) {
      const hint = document.createElement("div");
      hint.className = "n-empty";
      hint.textContent = I18n.t("暂无文件 · 点击「＋ 添加文件」或把文件拖到本节点（支持任意类型）");
      list.appendChild(hint);
    }
    body.appendChild(list);
    const ops = document.createElement("div");
    ops.className = "bentry-ops";
    const add = document.createElement("button");
    add.className = "mini";
    add.textContent = I18n.t("＋ 添加文件");
    add.title = I18n.t("批量导入任意文件（复制进数据库子文件夹）");
    add.onclick = () => dbImportFiles(node);
    const clr = document.createElement("button");
    clr.className = "mini";
    clr.textContent = I18n.t("清空");
    clr.onclick = () => {
      node.files = [];
      clearDownstream(node.id);
      scheduleSave();
      renderCanvas();
    };
    ops.append(add, clr);
    body.appendChild(ops);
  } else if (node.kind === "db_table") {
    if (!node.tableDef || !node.tableDef.length) {
      const big = document.createElement("button");
      big.type = "button";
      big.className = "db-build-btn";
      big.textContent = node.building ? I18n.t("正在建表…") : I18n.t("📋 建表");
      big.title = I18n.t(
        "读取文件节点内容，agent 抽取元数据生成表单，供你确认后按表单建表",
      );
      big.disabled = !!node.building;
      if (!node.building) big.onclick = () => runDbTableBuild(node);
      body.appendChild(big);
    } else {
      const sum = document.createElement("div");
      sum.className = "db-tbl-sum";
      const cap = document.createElement("div");
      cap.className = "db-tbl-cap";
      cap.textContent = I18n.t("已建表 · {c} 列 · {r} 行 · {t}", {
        c: node.tableDef.length,
        r: (node.rows || []).length,
        t: node.builtAt ? fmtTime(node.builtAt) : "",
      });
      sum.appendChild(cap);
      const tbl = document.createElement("table");
      tbl.className = "db-tbl-table";
      const thead = document.createElement("thead");
      const htr = document.createElement("tr");
      for (const c of node.tableDef) {
        const th = document.createElement("th");
        th.textContent = c.name;
        htr.appendChild(th);
      }
      thead.appendChild(htr);
      tbl.appendChild(thead);
      const tb = document.createElement("tbody");
      for (const r of (node.rows || []).slice(0, 20)) {
        const tr = document.createElement("tr");
        for (const c of node.tableDef) {
          const td = document.createElement("td");
          td.textContent = String(r[c.name] != null ? r[c.name] : "");
          tr.appendChild(td);
        }
        tb.appendChild(tr);
      }
      tbl.appendChild(tb);
      sum.appendChild(tbl);
      body.appendChild(sum);
      const ops = document.createElement("div");
      ops.className = "db-tbl-ops";
      const re = document.createElement("button");
      re.className = "mini";
      re.textContent = I18n.t("重新建表");
      re.onclick = () => runDbTableBuild(node);
      const exp = document.createElement("button");
      exp.className = "mini";
      exp.textContent = I18n.t("打开数据文件");
      exp.onclick = async () => {
        if (node.dataFile) await window.api.shellOpenPath(node.dataFile).catch(() => {});
      };
      ops.append(re, exp);
      body.appendChild(ops);
    }
    if (node.error) {
      const err = document.createElement("div");
      err.className = "db-tbl-error";
      err.textContent = node.error;
      body.appendChild(err);
    }
  } else if (
    node.kind === "proc_text" ||
    node.kind === "proc_image" ||
    node.kind === "proc_video" ||
    node.kind === "agent_task"
  ) {
    const qBar = buildNodePlatformQuotaBar(node);
    if (qBar) body.appendChild(qBar);
    const row = document.createElement("div");
    row.className = "n-proc-row";
    const left = document.createElement("div");
    left.className = "n-proc-left";
    const f3 = document.createElement("label");
    f3.className = "n-field n-prompt";
    if (node.kind !== "agent_task") {
      const hdr = document.createElement("div");
      hdr.className = "n-prompt-hdr";
      const lab = document.createElement("span");
      lab.className = "n-prompt-lab";
      lab.textContent = node.agent
        ? I18n.t("任务（输入 / 呼出技能 · @ 引用输入节点）")
        : I18n.t("提示词 Prompt（@ 引用输入节点 · 输入 / 呼出技能）");
      hdr.appendChild(lab);
      f3.appendChild(hdr);
    }
    const ta = document.createElement("textarea");
    ta.className = "n-text";
    ta.spellcheck = false;
    ta.placeholder =
      node.kind === "agent_task"
        ? node.chatMode
          ? I18n.t("描述任务…（Enter 发送，Shift+Enter 换行；输入 / 呼出技能）")
          : I18n.t(
              "描述任务…（每次 ▶ 为新对话，输入保留；点 💬 开会话模式；输入 / 呼出技能）",
            )
        : node.kind === "proc_text" && node.agent
          ? I18n.t("描述任务…（输入 / 呼出技能，@ 引用已连接节点）")
          : node.kind === "proc_text"
            ? I18n.t(
                "例如：将输入内容总结为三句话… 输入 @ 引用已连接节点 · 输入 / 或 、 呼出技能",
              )
            : node.kind === "proc_video"
              ? I18n.t(
                  "描述视频画面、运镜、动作与音效… 输入 @ 引用图像/视频/音频/文本",
                )
              : I18n.t("例如：赛博朋克城市夜景… 输入 @ 引用已连接节点/参考图");
    ta.value = procPromptOf(node);
    const persistPrompt = (v) => setProcPrompt(node, v);
    ta.addEventListener("compositionend", () => {
      if (node.kind === "proc_text") slashTick(ta, "node", persistPrompt);
    });
    ta.addEventListener("keydown", (ev) => {
      if (node.kind === "proc_text" && slashKey(ta, ev)) return;
      /* @ 引用菜单吃掉了这次按键（↑↓ / 回车确认 / Tab / Esc）→ 不再往下走，
         否则智能任务节点会在选完引用的同一次回车里顺带把节点跑起来 */
      if (refKey(ta, ev, node)) return;
      if (node.kind === "agent_task" && ev.key === "Enter" && !ev.shiftKey) {
        ev.preventDefault();
        if (S.refMenu || S.slashMenu) return; /* 菜单打开时 Enter 只选条目 */
        playUserNode(node);
      }
    });
    ta.addEventListener("click", () => {
      if (S.refMenu) refTick(ta, node);
      if (node.kind === "proc_text" && S.slashMenu) slashTick(ta, "node", persistPrompt);
    });
    ta.addEventListener("blur", () =>
      setTimeout(() => {
        closeRefMenu();
        closeSlashMenu();
      }, 150),
    );
    mountPromptTextarea(f3, ta, node, persistPrompt);
    left.appendChild(f3);
    /* 智能任务节点：上下栏 —— 上会话（与智能会话同款）· 下输入框； */
    if (node.kind === "agent_task") {
      left.classList.add("n-agent-split");
      const conv = agentConvListEl(node);
      left.insertBefore(conv, f3);
      f3.style.flex = "none";
      f3.style.position = "relative";
      ta.style.resize = "none";
      ta.style.flex = "none";
      /* 会话框（上）= 列的弹性项，高度 = splitter 拖出来的 node.convH
         （轮次轨壳套上后由 agentConvShellApply 接到壳上）；节点高不够时**它先让位**
         （下限 72px），下方输入框 / 状态行 / 输出折叠区永远完整可见。 */
      conv.dataset.vbox = "convH";
      agentConvHeightApply(conv, node);
      /* 上下两框之间那**唯一一根** splitter（列内的流式项，不是会话框上沿的把手）：
         拖它只改 node.convH（往下拖 = 会话框变高，往上拖 = 变矮），两态同一位次。 */
      left.insertBefore(vResizeHandleEl(node, "convH", 72, 520), f3);
      promptAutoGrowBind(ta);
      scrollAgentConv(node);
    }

    /* 工作目录的编辑口**本轮从节点内搬进「设置」跳窗**（agent_task 的设置表单里新增
       「工作目录」一节，见 nsAgentWorkspaceField）：节点里只剩上下栏，不再为它多占一行；
       画布统一工作目录时那一节同样只读继承 —— 口径未变，只是换了地方。 */

    const st = document.createElement("div");
    st.className =
      "n-status" + (statusOf(node).cls ? " " + statusOf(node).cls : "");
    st.id = "st-" + node.id;
    st.textContent = statusOf(node).txt;
    st.title = st.textContent;
    left.appendChild(st);
    if (node.kind === "proc_video") {
      const vst = document.createElement("div");
      vst.className = "n-status video-status-line" + (node.running ? " run" : "");
      vst.id = "vstat-" + node.id;
      vst.textContent = node._videoStatusText || "";
      if (!vst.textContent) vst.style.display = "none";
      left.appendChild(vst);
    }

    /* 智能任务节点：跑完一轮后在状态行下方挂一枚小按钮（token 统计 + 费用预估），
       点开是报告弹窗（与会话 / 助手同一份台账口径）。节点绑了会话就记在会话账上，
       没绑才记在节点自己身上 —— 与 tokOwnerForRun 判定一致。 */
    if (node.kind === "agent_task" && typeof tokStatButtonEl === "function") {
      const tOwner =
        (typeof agentSessionOfRun === "function" && agentSessionOfRun({ node: node })) || node;
      const tBtn = tokStatButtonEl(tOwner);
      if (tBtn) left.appendChild(tBtn);
    }

    /* 运行统计行（dsh-metrics-line）与工具轨迹
       智能任务节点本轮**不带 token 预算栏**（也不带统计行）：节点内只剩上下栏，
       账目看会话 / 设置里那份，不在节点里再摆一行。 */
    if (isDshTask(node) && node.dshMetrics && node.kind !== "agent_task") {
      const mm = document.createElement("div");
      mm.className = "dsh-metrics-line";
      const metricsTxt = fmtDshMetrics(node.dshMetrics);
      mm.textContent = metricsTxt;
      mm.title = metricsTxt;
      mm.addEventListener("mousedown", (ev) => ev.stopPropagation());
      mm.addEventListener("click", (ev) => {
        ev.stopPropagation();
        openMetricsDistribution(node.dshMetrics);
      });
      left.appendChild(mm);
    }
    if (isDshTask(node)) {
      const tools =
        (node.dshTools && node.dshTools.length
          ? node.dshTools
          : (S.nodeTools && S.nodeTools[node.id]) || []) || [];
      if (tools.length) {
        const det = document.createElement("details");
        det.className = "dsh-trace";
        const openKey = "trace:" + node.id;
        if (S.openDshTools && S.openDshTools[openKey]) det.open = true;
        det.addEventListener("mousedown", (ev) => ev.stopPropagation());
        det.addEventListener("click", (ev) => ev.stopPropagation());
        det.addEventListener("toggle", () => {
          S.openDshTools = S.openDshTools || {};
          if (det.open) S.openDshTools[openKey] = true;
          else delete S.openDshTools[openKey];
        });
        const sum = document.createElement("summary");
        sum.textContent =
          I18n.t("轨迹 · ") + tools.length + I18n.t(" 次工具调用");
        det.appendChild(sum);
        const box = document.createElement("div");
        box.className = "dsh-tools dsh-trace-tools";
        box.id = "dsh-node-tools-" + node.id;
        for (const t of tools) box.appendChild(dshToolDetailsEl(t, false, node.id));
        det.appendChild(box);
        left.appendChild(det);
      }
    }
    row.appendChild(left);

    /* 输出区落位：**智能任务节点与其它节点不同行** —— */
    const r = selResult(node);
    const liveDsh = !!(node.running && isDshTask(node));
    const hasOut = !!(liveDsh || (r && (r.output || r.batchOutputs || r.error)));
    if (hasOut) {
      if (!hasSideOutPanel(node)) {
        /* 整幅宽、挂在输入框下方（与预览态 NODE_BROWSE_BODY.agent_task 同一位次）：
           默认收起，展开记忆在 S.agentTaskOutOpen；旧的 outW 那一列宽不再读
           （老数据留着不动，不主动收窄用户已存的几何）。 */
        left.appendChild(agentTaskOutFoldEl(node, r, liveDsh));
      } else {
        const out = procOutPanelEl(node, r, liveDsh);
        if (node.outW == null) node.outW = 210;
        out.style.width = node.outW + "px";
        row.appendChild(out);
        /* OUTPUT 出现时同步加宽节点数据；DOM 宽度由 nodeElement 在 buildBody 后写回 */
        node.w = snapDim(Math.max(node.w, procMinNodeW(node.outW)), minWFor(node));
      }
    }
    body.appendChild(row);
    /* 本轮起转写归音频 / 视频节点所有（见下面 input_audio / input_video 分支）：
       文字处理节点不再有转写区块，也不再自己转写，只在运行时取音频节点备好的文字。 */
  } else if (node.kind === "split") {
    const items = splitItems(node);
    const selIdx =
      node.splitItemTitle != null
        ? items.findIndex((i) => i.title === node.splitItemTitle)
        : -1;
    const st = document.createElement("div");
    st.className = "n-status" + (items.length ? " done" : "");
    st.textContent = items.length
      ? I18n.t("输入批次共 ") + items.length + I18n.t(" 项")
      : I18n.t("（等待批次输入…）");
    body.appendChild(st);
    const lab = document.createElement("label");
    lab.className = "n-field";
    lab.appendChild(document.createTextNode(I18n.t("选择拆出的项")));
    const sel = document.createElement("select");
    if (!items.length) {
      const o = document.createElement("option");
      o.textContent = I18n.t("（无批次项）");
      o.disabled = true;
      sel.appendChild(o);
      sel.disabled = true;
    } else {
      if (selIdx < 0) {
        const o = document.createElement("option");
        o.value = "-1";
        o.textContent = I18n.t("（请选择）");
        sel.appendChild(o);
      }
      items.forEach((it, i) => {
        const o = document.createElement("option");
        o.value = String(i);
        o.textContent =
          (it.value.kind === "image" ? I18n.t("[图像] ") : "") +
          (it.title || I18n.t("条目 ") + (i + 1));
        sel.appendChild(o);
      });
      if (selIdx >= 0) sel.value = String(selIdx);
    }
    sel.addEventListener("change", () => {
      const it = items[Number(sel.value)];
      pushHistory();
      node.splitItemTitle = it ? it.title : null;
      clearDownstream(node.id);
      scheduleSave();
      renderCanvas();
    });
    lab.appendChild(sel);
    body.appendChild(lab);
    /* 内容随输入实时变化；输入不存在所选项目时显示为空 */
    const disp = document.createElement("div");
    disp.className = "sv-prev";
    if (selIdx >= 0 && items[selIdx]) {
      const it = items[selIdx];
      if (it.value.kind === "text") {
        const pre = document.createElement("pre");
        pre.textContent = it.value.text;
        pre.style.color = "var(--ink)";
        disp.appendChild(pre);
      } else {
        const img = document.createElement("img");
        img.className = "sv-thumb";
        img.style.width = "100%";
        img.style.height = "auto";
        img.src = thumbUrlWithBust(it.value.path);
        bindImagePreview(
          img,
          it.value.path,
          it.title || fileName(it.value.path),
        );
        bindImgSaveAs(img);
        disp.appendChild(img);
      }
    } else {
      const e = document.createElement("div");
      e.className = "sv-empty";
      e.textContent = I18n.t("（空）— 输入中不存在所选项目");
      disp.appendChild(e);
    }
    body.appendChild(disp);
  } else if (node.kind === "merge") {
    const items = mergeItems(node);
    const st = document.createElement("div");
    st.className = "n-status" + (items.length ? " done" : "");
    st.textContent = items.length
      ? I18n.t("✓ 已合并 ") + items.length + I18n.t(" 项 → 输出为批次")
      : I18n.t("○ 等待输入（每个输入 = 批次中的一项）");
    body.appendChild(st);
    const list = document.createElement("div");
    list.className = "n-bentries";
    readonlyBatchRows(
      items
        .filter((i) => i.kind === "text")
        .map((i) => ({ title: i.title, content: i.value.text })),
      list,
      false,
    );
    readonlyBatchRows(
      items
        .filter((i) => i.kind === "image")
        .map((i) => ({ title: i.title, path: i.value.path })),
      list,
      true,
    );
    body.appendChild(list);
  } else if (node.kind === "global") {
    const filters = normalizeGlobalTagFilter(node);
    if (filters.length) {
      const filterRow = document.createElement("div");
      filterRow.className = "g-tag-active";
      for (const t of filters) {
        const pill = document.createElement("span");
        pill.className = "g-tag-pill";
        pill.textContent = t;
        filterRow.appendChild(pill);
      }
      body.appendChild(filterRow);
    }
    const wrap = document.createElement("div");
    wrap.className = "g-chips";
    wrap.title = I18n.t("点击空白处查看全部连入内容");
    const srcs = globalDisplaySources(node);
    if (!srcs.length) {
      const empty = document.createElement("div");
      empty.className = "n-empty";
      empty.textContent = filters.length
        ? I18n.t("无匹配该 Tag 的连入节点")
        : I18n.t("（无连入）");
      wrap.appendChild(empty);
    } else {
      for (const src of srcs) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "g-chip kind-" + globalChipKindCls(src);
        chip.textContent = src.title || nodeKindLabel(src);
        chip.title =
          I18n.t("画布居中定位到：") +
          (src.title || nodeKindLabel(src)) +
          " · " +
          nodeKindLabel(src);
        chip.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          focusNode(src.id);
        });
        wrap.appendChild(chip);
      }
    }
    wrap.addEventListener("mousedown", (ev) => ev.stopPropagation());
    wrap.addEventListener("click", (ev) => {
      if (ev.target.closest(".g-chip")) return;
      ev.stopPropagation();
      openGlobalRefsDialog(node);
    });
    body.appendChild(wrap);
  } else if (node.kind === "db_replica") {
    const db = nodeById(node.dbNodeId);
    const idx = db && db.dbIndex;
    const box = document.createElement("div");
    box.className = "n-db-replica";
    if (!db) {
      box.innerHTML =
        '<div class="n-db-orphan">⚠ ' +
        escapeHtml(I18n.t("源数据库已删除：副本失效，可删除本节点")) +
        "</div>";
    } else if (!idx) {
      box.innerHTML =
        '<div class="n-db-orphan">' +
        escapeHtml(I18n.t("数据库尚未编译：请展开数据库节点，点头部 ⚙ 编译")) +
        "</div>";
    } else {
      const recs = Array.isArray(idx.records) ? idx.records : [];
      const head = document.createElement("div");
      head.className = "n-db-meta";
      head.textContent =
        escapeHtml(db.title || "") +
        " · " +
        recs.length +
        I18n.t(" 条") +
        " · " +
        fmtTime(idx.compiledAt);
      box.appendChild(head);
      for (const r of recs.slice(0, 8)) {
        const row = document.createElement("div");
        row.className = "n-db-row";
        row.title = escapeHtml(r.title || "") + (r.file ? "\n" + escapeHtml(r.file) : "");
        row.innerHTML =
          '<span class="n-db-rid">' +
          escapeHtml(r.id) +
          '</span><span class="n-db-rtitle">' +
          escapeHtml(r.title || "") +
          '</span><span class="n-db-rkind">' +
          escapeHtml(r.kind || "") +
          "</span>";
        box.appendChild(row);
      }
      if (recs.length > 8) {
        const more = document.createElement("div");
        more.className = "n-db-more";
        more.textContent =
          "…" +
          I18n.t("还有 {n} 条（经 mtnode_db 工具查询）", {
            n: recs.length - 8,
          });
        box.appendChild(more);
      }
    }
    /* 副本自身无子画布：双击 = 进入源数据库节点层的子画布（复用同一个 enterSuper）；
       源已删除（orphan 文案）时不进入、静默返回，不额外报错。 */
    box.ondblclick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const src = nodeById(node.dbNodeId);
      if (!src) return;
      enterSuper(src);
    };
    body.appendChild(box);
  } else if (node.kind === "super") {
    if (node.db && node.dbMode === "db") {
      /* 数据库形态：查询 / 调试控制台 */
      renderDbConsoleBody(node, body);
    } else if (
      typeof isBatchContainerNode === "function" &&
      isBatchContainerNode(node) &&
      !superIsOpenShell(node) &&
      typeof window !== "undefined" &&
      window.MTBatchUI &&
      typeof window.MTBatchUI.renderBatchContainerCollapsedBody === "function"
    ) {
      window.MTBatchUI.renderBatchContainerCollapsedBody(node, body);
    } else {
    const open = superIsOpenShell(node);
    if (!open) {
      /* 封装外观：body 不再就地编辑，而是「包体」面板（仅渐变 + 阴影，不嵌套文件夹形状）
         大标题（单行自动缩字）+ 小字描述 */
      body.classList.add("super-folder-body");
      const card = document.createElement("div");
      card.className = "super-folder";
      /* 可发现性：整张折叠卡可双击进入（子元素自带 tooltip，空白处显示这条提示） */
      card.title = I18n.t("双击进入子画布");
      const ft = document.createElement("div");
      ft.className = "super-folder-title";
      const fTitle = node.title || I18n.t("（未命名）");
      ft.textContent = fTitle;
      ft.removeAttribute("title");
      bindNodeTitleTooltip(ft, () =>
        ft.scrollWidth > ft.clientWidth + 1 ? fTitle : "",
      );
      card.appendChild(ft);
      const fNote = String(node.note || "").trim();
      if (fNote) {
        const _p =
          typeof devNoteParts === "function" ? devNoteParts(fNote) : null;
        const fd = document.createElement("div");
        fd.className = "super-folder-desc";
        /* 两段式概述：折叠卡只显示功能段（人话），完整两段留在 hover tooltip */
        fd.textContent = _p && _p.impl ? _p.design || fNote : fNote;
        fd.removeAttribute("title");
        bindNodeTitleTooltip(fd, () =>
          fd.scrollHeight > fd.clientHeight + 1 || (_p && _p.impl) ? fNote : "",
        );
        card.appendChild(fd);
      }
      const kids = superChildrenOf(node.id).filter((c) => !isSuperIoNode(c));
      const meta = document.createElement("div");
      meta.className = "super-folder-meta";
      meta.textContent =
        kids.length +
        I18n.t(" 个节点") +
        (String(node.subFolder || "").trim()
          ? " · " + String(node.subFolder).trim()
          : "");
      meta.title = I18n.t("收纳的节点数 · 子文件夹");
      card.appendChild(meta);
      /* 「运行本层」的状态行（renderer/app-super-run.js 的 superRunStatusLineEl）：
         运行中 / 上一次收尾汇总都写在这一行只读小字里 ——
         失败原因、跳过了几颗、有没有渲染异常，这是唯一常驻的留痕处。 */
      if (typeof superRunStatusLineEl === "function") {
        const runLine = superRunStatusLineEl(node);
        if (runLine) card.appendChild(runLine);
      }
      /* 双击折叠卡 = 直接进入该节点层的子画布（等价头部 ↪「进入」）；
         描述编辑仍走头部「描述」按钮 / 右键菜单。只绑卡片容器，不绑整个 body，
         避免抢掉开发节点动作按钮组（建议/开发/细化）与建议摘要的文字选择。 */
      card.ondblclick = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        enterSuper(node);
      };
      /* 封面（若设了）：铺满整个包体、不拉伸（background-size: cover），
         下半部叠暗色渐变保证标题 / 描述可读（样式在 css/canvas.css 的 .has-cover） */
      if (typeof applyNodeCoverToBody === "function") applyNodeCoverToBody(node, body);
      body.appendChild(card);
      /* 数据库节点层：编译状态摘要 */
      if (node.db) {
        const info = document.createElement("div");
        info.className = "n-db-info";
        const idx = node.dbIndex;
        info.textContent = idx
          ? I18n.t("已编译 ") +
            (idx.records || []).length +
            I18n.t(" 条 · ") +
            fmtTime(idx.compiledAt) +
            (idx.folder ? " · " + idx.folder : "")
          : I18n.t("未编译 · 点头部 ⚙ 生成数据库副本");
        body.appendChild(info);
      }
      /* 开发节点：body 保持精简——只放动作按钮组与上次建议摘要。 */
      if (node.dev && !node.db) {
        const devBar = document.createElement("div");
        devBar.className = "n-dev-info";
        const btnRow = document.createElement("div");
        btnRow.className = "n-dev-btns";
        const dk = devKindOf(node) || "module";
        /* ① 开发：填写本次需求，确认后新建绑定会话运行 */
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "n-dev-open";
        btn.textContent = I18n.t("开发");
        btn.title = I18n.t(
          "点击填写本次开发内容（弹窗确认后在新会话中运行 · 工作区 = 项目根目录）",
        );
        btn.onclick = (ev) => {
          ev.stopPropagation();
          developDevNode(node);
        };
        btnRow.appendChild(btn);
        /* ② 细化：按「深度」下钻（模块 / 文件可细化 · 弹窗选只展开本层或细化到无法再细） */
        if (dk === "module" || dk === "file") {
          const rbtn = document.createElement("button");
          rbtn.type = "button";
          rbtn.className = "n-dev-refine";
          rbtn.textContent = I18n.t("细化");
          rbtn.title = I18n.t(
            "细化：弹窗先选「细化深度」——只展开本层，或深度细化到无法再细（一般到文件级）；确认后在新会话中自顶向下逐层建块（Agent 先给多层梗概 · 经你确认才建节点）；无需或无法细化时也会提示",
          );
          rbtn.onclick = (ev) => {
            ev.stopPropagation();
            refineDevNode(node);
          };
          btnRow.appendChild(rbtn);
        }
        /* ③ 文件节点：打开源码文件（标题 = 相对项目根 devPath 的路径，或绝对路径） */
        if (dk === "file") {
          const obtn = document.createElement("button");
          obtn.type = "button";
          obtn.className = "n-dev-file-open";
          obtn.textContent = I18n.t("打开");
          obtn.title = I18n.t(
            "打开该文件节点对应的文件（Markdown / YAML 用应用内阅读器 · 可编辑保存；其余用系统默认方式打开）",
          );
          obtn.onclick = (ev) => {
            ev.stopPropagation();
            openDevFileNode(node);
          };
          btnRow.appendChild(obtn);
        }
        /* ④ 核心文件列表：顶层（项目）块不列举 → 不插入按钮；
           其余块在「打开」之后、「会话 N」之前插入「文件 N」（0 条只显示「文件」）。 */
        const showFiles = devCoreFilesButtonVisible(node);
        const devFiles = showFiles ? devCoreFilesShown(node) : [];
        if (showFiles) {
          const fbtn = document.createElement("button");
          fbtn.type = "button";
          fbtn.className = "n-dev-files-btn" + (devFilesPanelOpen(node) ? " on" : "");
          fbtn.textContent = devFiles.length
            ? I18n.t("文件") + " " + devFiles.length
            : I18n.t("文件");
          fbtn.title = I18n.t(
            "核心文件列表：本功能块最关键的源码文件（点开成列表 · 点任意一行在资源管理器中定位该文件）",
          );
          fbtn.onclick = (ev) => {
            ev.stopPropagation();
            toggleDevFilesPanel(node);
          };
          btnRow.appendChild(fbtn);
        }
        /* 上次建议的一句话摘要（有则显示，便于决定要不要重新评估） */
        const sug = typeof devSuggestOf === "function" ? devSuggestOf(node) : null;
        if (sug) {
          const line = document.createElement("div");
          line.className = "n-dev-sugnote";
          const picked = Array.isArray(node.devSuggest && node.devSuggest.picked)
            ? node.devSuggest.picked.length
            : 0;
          line.textContent =
            "💡 " +
            (sug.summary ||
              I18n.t(sug.items[0].title)) +
            "（" +
            sug.items.length +
            I18n.t(" 条建议 · ") +
            (typeof devSuggestStamp === "function" ? devSuggestStamp(sug.at) : "") +
            (picked ? " · " + I18n.t("已采纳 ") + picked + I18n.t(" 条") : "") +
            "）";
          line.title = sug.items.map((x) => x.title).join(" / ");
          devBar.appendChild(line);
        }
        /* 在途 / 已就绪的建议调研：折叠卡给出一行可见、可点的状态（用户「返回」到 */
        const sugJob =
          typeof devSuggestJobOf === "function" ? devSuggestJobOf(node) : null;
        if (
          sugJob &&
          (sugJob.running ||
            sugJob.ready ||
            (sugJob.phase === "options" && !sugJob.viewed))
        ) {
          const sline = document.createElement("button");
          sline.type = "button";
          sline.className =
            "n-dev-sugstate" + (sugJob.running ? " running" : " ready");
          sline.textContent = sugJob.running
            ? I18n.t("⏳ AI 调研中 · 点此看进度")
            : I18n.t("💡 建议已就绪（未查看）");
          sline.title = sugJob.running
            ? I18n.t("点击打开调研进度：可「返回」继续后台跑，或「停止生成」")
            : I18n.t("点击查看 AI 给出的方案清单（可多选 + 补充 + 就地开发）");
          sline.onclick = (ev) => {
            ev.stopPropagation();
            if (typeof devSuggestDialog === "function") devSuggestDialog(node, {});
          };
          devBar.appendChild(sline);
        }
        /* 问询只读调研的入口（卡片「问询」按钮）已移除，这里不再有对应的状态行 */
        const sessN = devSessionsOf(node).length;
        if (sessN > 0) {
          const hbtn = document.createElement("button");
          hbtn.type = "button";
          hbtn.className = "n-dev-history";
          hbtn.textContent = I18n.t("会话") + " " + sessN;
          hbtn.title = I18n.t("回到该模块最近一次的开发 / 细化会话（不新建会话）");
          hbtn.onclick = (ev) => {
            ev.stopPropagation();
            openBoundDevSession(node);
          };
          btnRow.appendChild(hbtn);
        }
        devBar.appendChild(btnRow);
        /* 「文件 N」展开态面板：紧接按钮行之后渲染（重绘时按 S.uiDevFiles 复原） */
        if (showFiles && devFilesPanelOpen(node))
          devBar.appendChild(devFilesPanelEl(node, devFiles));
        body.appendChild(devBar);
      }
    } else {
      const stage = document.createElement("div");
      stage.className = "super-stage";
      /* 封面底图（若设了）：作为 stage 最底层（z0），节点视口 z4 在它上面；
         透明度默认 10%、在封面面板里可调（见 app-node-cover.js） */
      if (typeof applyNodeCoverToStage === "function") applyNodeCoverToStage(node, stage);
      const g = grid();
      const pan = superInnerPan(node);
      /* 点阵量到整设备像素（口径见 app.js 的 syncCanvasGrid / gridDevPx）：间距与相位
         带小数时，repeat 背景会按亚像素相位重采样，壳里那片点阵会闪 */
      const gg = Math.max(1, gridDevPx(g));
      stage.style.setProperty("--super-grid-size", gg + "px");
      stage.style.setProperty(
        "--super-grid-x",
        gridDevPx(gridMod(pan.x - 1, gg)) + "px",
      );
      stage.style.setProperty(
        "--super-grid-y",
        gridDevPx(gridMod(pan.y - 1, gg)) + "px",
      );
      stage.title = I18n.t(
        "左键拖空白处平移 · 右键添加节点 · 滚轮缩放画布 · 端子右键移除连线",
      );
      const viewport = document.createElement("div");
      viewport.className = "super-stage-viewport";
      viewport.style.transform =
        "translate(" + pan.x + "px," + pan.y + "px)";
      fillSuperShellViewport(viewport, node.id);
      if (!viewport.querySelector(".wf-node") && !viewport.querySelector(".wf-mark")) {
        const empty = document.createElement("div");
        empty.className = "super-stage-empty";
        /* 工具壳层：空画布时点明「端子在左右两侧」，与收起态的参数契约对上 */
        empty.textContent =
          typeof isBatchContainerNode === "function" && isBatchContainerNode(node)
            ? I18n.t("拖入或右键新建节点，按单条逻辑搭图（左＝迭代/共享入 · 右＝结果出）")
            : isToolNode(node)
              ? I18n.t("拖入节点，或在此右键新建（左＝参数入 · 右＝参数出）")
              : I18n.t("将节点拖入此处");
        viewport.appendChild(empty);
      }
      stage.appendChild(viewport);
      if (
        typeof isBatchContainerNode === "function" &&
        isBatchContainerNode(node) &&
        typeof window !== "undefined" &&
        window.MTBatchUI &&
        typeof window.MTBatchUI.appendBatchStageHelper === "function"
      ) {
        window.MTBatchUI.appendBatchStageHelper(node, stage);
      }
      const ic = inputCount(node);
      for (let pi = 0; pi < ic; pi++) {
        const p = document.createElement("div");
        const info = superInnerPortInfo(node, "in", pi);
        p.className =
          "port out super-port super-inner-bridge" +
          (info.ctrl ? " ctrl" : "") +
          (info.img ? " img" : "") +
          /* 里侧桥接端子 = 本层外侧输入端子：挂上内部来线就画成「被线插入」 */
          (portLinkedNodes(node, "out", pi, "inner-bridge").length
            ? " linked"
            : "");
        p.dataset.node = node.id;
        p.dataset.fromIndex = String(pi);
        p.title = info.title;
        if (info.badge) {
          const b = document.createElement("span");
          b.className = "port-badge zh-label";
          setPortBadgeName(b, info.badge);
          p.appendChild(b);
        }
        p.style.left = "2px";
        p.style.right = "auto";
        p.style.top = superBridgeLocalY(node, pi) - PORT_R + "px";
        bindSuperInnerBridgePort(p, node, pi);
        stage.appendChild(p);
      }
      const oc = outputCount(node);
      for (let poi = 0; poi < oc; poi++) {
        const p = document.createElement("div");
        const info = superInnerPortInfo(node, "out", poi);
        p.className =
          "port in super-port super-inner-sink" +
          (info.ctrl ? " ctrl" : "") +
          (info.img ? " img" : "") +
          /* 里侧汇流端子 = 本层外侧输出端子：挂上内部来线就画成「被线插入」 */
          (portLinkedNodes(node, "in", poi, "inner-sink").length
            ? " linked"
            : "");
        p.dataset.node = node.id;
        p.dataset.idx = String(poi);
        p.title = info.title;
        if (info.badge) {
          const b = document.createElement("span");
          b.className = "port-badge zh-label";
          setPortBadgeName(b, info.badge);
          p.appendChild(b);
        }
        p.style.right = "2px";
        p.style.left = "auto";
        p.style.top = superSinkLocalY(node, poi) - PORT_R + "px";
        bindSuperInnerSinkPort(p, node, poi);
        stage.appendChild(p);
      }
      /* 端子排文字（输入 / 输出）已整体废除：子画布这里从来不需要那一份
         （舞台 overflow:hidden 会把它裁掉），现在连卡片外侧的那一份也不再创建。 */
      stage.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        /* 端子右键由端子自己处理（移除连线）；空白处与外部一样创建节点 */
        if (ev.target.closest(".port")) return;
        if (ev.target.closest(".super-stage-viewport .wf-node")) return;
        showCanvasCreateMenu(
          ev.clientX,
          ev.clientY,
          toStage(ev.clientX, ev.clientY),
        );
      });
      stage.addEventListener("mousedown", (ev) => {
        /* 仅拦截内部子节点 / 端子；勿用 closest(.wf-node)（会命中宿主自身） */
        if (ev.target.closest(".port")) return;
        const hitNode = ev.target.closest(".wf-node");
        if (hitNode && hitNode.dataset.nid !== node.id) return;
        if (ev.button !== 0 && ev.button !== 1) return;
        /* 命中兜底（Bug：展开的节点层里偶尔点不中内部节点，一下变成壳内平移）。 */
        const under = superChildAtPoint(node, stage, ev.clientX, ev.clientY);
        if (under) {
          ev.stopPropagation();
          ev.preventDefault();
          if (ev.button === 0 && typeof startNodeDrag === "function")
            startNodeDrag(ev, under);
          return;
        }
        ev.stopPropagation();
        ev.preventDefault();
        S.preDragSnap = snapshotState();
        S.drag = {
          mode: "superpan",
          id: node.id,
          sx: ev.clientX,
          sy: ev.clientY,
          ox: Number(node.innerPanX) || 0,
          oy: Number(node.innerPanY) || 0,
          moved: false,
        };
      });
      body.appendChild(stage);
      /* 展开态同样要能改参数（参数即端子）：原来在舞台下方挂一份设置面板，
         现在统一走头部「设置」跳窗 —— 舞台不被挤动，内部子节点也不会因开设置而位移。 */
    }
    }
  } else if (node.kind === "judge") {
    const st = document.createElement("div");
    st.className =
      "n-status" +
      (node.judgeResult === "yes"
        ? " done"
        : node.judgeResult === "no"
          ? " err"
          : node.running
            ? " run"
            : "");
    st.textContent = node.running
      ? I18n.t("判断中…")
      : node.judgeResult === "yes"
        ? I18n.t("裁决：是（达成）")
        : node.judgeResult === "no"
          ? I18n.t("裁决：否（未达成）")
          : I18n.t("等待裁决 · 右上 是 / 下 否");
    body.appendChild(st);
    /* 判断标准也是「正文框」（与 proc_text 的提示词 / agent_task 的任务同款正文框口径）：
       走 mountPromptTextarea 拿到内嵌图像胶囊块。judge 的判据是纯文本判读
       （resolveRefs 不参与），故 opts.refs=false 关掉 @ 引用菜单与 @ 高亮，只留胶囊。 */
    const f3 = document.createElement("div");
    f3.className = "n-field n-prompt";
    const ta = document.createElement("textarea");
    ta.className = "n-text";
    ta.spellcheck = false;
    ta.placeholder = I18n.t("判断标准（可选，默认用所属任务的目标）");
    ta.value = node.prompt || "";
    mountPromptTextarea(f3, ta, node, (v) => {
      node.prompt = v;
    }, { refs: false });
    body.appendChild(f3);
    if (node.error) {
      const err = document.createElement("div");
      err.className = "n-status err";
      err.textContent = "✕ " + node.error;
      body.appendChild(err);
    }
  } else if (node.kind === "wait_file") {
    /* 监视路径 / 轮询间隔是设置 → ⚙ 跳窗；浏览、位置是动作，留在摘要行右边 */
    appendNodeSettingsSummary(node, body, {
      actions: waitFileActionButtons(node),
    });
    const st = document.createElement("div");
    const ready = !!node.waitReady;
    st.className =
      "n-status" +
      (node.running ? " run" : node.error ? " err" : ready ? " done" : "");
    if (node.running)
      st.textContent =
        node.waitStatus ||
        I18n.t("等待文件生成…");
    else if (node.error) st.textContent = node.error;
    else if (ready) {
      const show = resolveSavePath(node.waitPath, node).path || node.waitPath || "";
      st.textContent =
        I18n.t("文件已就绪（已放行）") +
        (show ? " · " + fileName(show) : "");
    } else st.textContent = I18n.t("尚未检测到文件");
    body.appendChild(st);

  } else if (node.kind === "timer") {
    normalizeTimerNode(node);
    /* 模式 / 计划时间 / 间隔 / Cron 全是设置 → ⚙ 跳窗（「智能填写」跟着 Cron 字段进窗）；
       body 只留摘要 + 状态 + 立即触发 / 目标数这类动作 */
    appendNodeSettingsSummary(node, body);
    const st = document.createElement("div");
    st.className =
      "n-status" +
      (node.running || node.timerArmed
        ? " run"
        : node.error
          ? " err"
          : node.timerLastAt
            ? " done"
            : "");
    st.textContent = node.error || node.timerStatus || I18n.t("未武装");
    body.appendChild(st);

    const ops = document.createElement("div");
    ops.className = "bentry-ops";
    const fireNow = document.createElement("button");
    fireNow.className = "mini";
    fireNow.textContent = I18n.t("立即触发");
    fireNow.title = I18n.t("立刻启用输出端连接的目标（不改变武装状态的下次计划）");
    fireNow.onclick = (ev) => {
      ev.stopPropagation();
      fireTimerNode(node, S.wf, { quiet: false });
    };
    ops.appendChild(fireNow);
    const nT = timerOutTargets(node).length;
    const meta = document.createElement("span");
    meta.className = "n-empty";
    meta.textContent = I18n.t("目标 ") + nT;
    ops.appendChild(meta);
    body.appendChild(ops);

  } else if (node.kind === "delayer") {
    normalizeDelayerNode(node);
    /* 延时时长（天 / 时 / 分）→ ⚙ 跳窗 */
    appendNodeSettingsSummary(node, body);
    const st = document.createElement("div");
    st.className =
      "n-status" +
      (node.running ? " run" : node.error ? " err" : node.ranAt ? " done" : "");
    st.textContent =
      node.error ||
      node.delayStatus ||
      I18n.t("等待控制脉冲 · 延时 ") + formatDurationLabel(node.delaySec);
    body.appendChild(st);
  } else if (node.kind === "popup") {
    /* 弹窗节点：标题 + 正文都在卡片上直接改（改的就是下次弹出来那份内容），
       下面是状态行（等待 / 弹窗中 / 已确认 / 已取消）。 */
    normalizePopupNode(node);
    const titleInp = document.createElement("input");
    titleInp.type = "text";
    titleInp.className = "n-title-input popup-node-title";
    titleInp.style.cssText =
      "width:100%;box-sizing:border-box;margin-bottom:4px;font-size:12px";
    titleInp.placeholder = I18n.t("弹窗标题（留空用节点标题）");
    titleInp.value = node.popupTitle || "";
    titleInp.oninput = () => {
      node.popupTitle = titleInp.value;
      scheduleSave();
    };
    titleInp.onblur = () => {
      scheduleSave(true);
    };
    titleInp.onclick = (ev) => ev.stopPropagation();
    body.appendChild(titleInp);
    const ta = document.createElement("textarea");
    ta.className = "n-text popup-node-text";
    ta.style.cssText = "width:100%;box-sizing:border-box;flex:1;min-height:80px;resize:none";
    ta.value = node.popupText || "";
    ta.placeholder = I18n.t("填写弹窗要显示的文字内容…");
    ta.spellcheck = false;
    ta.oninput = () => {
      node.popupText = ta.value;
      scheduleSave();
    };
    ta.onblur = () => {
      scheduleSave(true);
    };
    ta.onclick = (ev) => ev.stopPropagation();
    body.appendChild(ta);
    const st = document.createElement("div");
    st.className =
      "n-status" +
      (node.running ? " run" : node.error ? " err" : node.ranAt ? " done" : "");
    st.textContent =
      node.error ||
      node.popupStatus ||
      I18n.t("等待控制脉冲 · 到达时弹窗");
    body.appendChild(st);
  } else if (node.kind === "sequencer") {
    normalizeSequencerNode(node);
    /* 输出路数 / 步间间隔 → ⚙ 跳窗（改路数会重画端子，表单里带 rerender） */
    appendNodeSettingsSummary(node, body);
    const st = document.createElement("div");
    st.className =
      "n-status" +
      (node.running ? " run" : node.error ? " err" : node.ranAt ? " done" : "");
    st.textContent =
      node.error ||
      node.seqStatus ||
      I18n.t("按序点燃 ") + node.seqOutputs + I18n.t(" 路输出");
    body.appendChild(st);
  } else if (node.kind === "gate") {
    normalizeGateNode(node);
    /* 输入路数 → ⚙ 跳窗；清除到达是动作，留在 body */
    appendNodeSettingsSummary(node, body);
    const ops = document.createElement("div");
    ops.className = "bentry-ops";
    const reset = document.createElement("button");
    reset.className = "mini";
    reset.textContent = I18n.t("清除到达");
    reset.title = I18n.t("清除各输入到达标记，重新等待");
    reset.onclick = (ev) => {
      ev.stopPropagation();
      pushHistory();
      node.gateArrived = {};
      node.gateStatus = I18n.t("已清除到达标记");
      scheduleSave();
      renderCanvas();
    };
    ops.appendChild(reset);
    body.appendChild(ops);
    const st = document.createElement("div");
    st.className =
      "n-status" +
      (node.running ? " run" : node.error ? " err" : node.ranAt ? " done" : "");
    st.textContent =
      node.error ||
      node.gateStatus ||
      gateProgressLabel(node);
    body.appendChild(st);
  } else if (node.kind === "splitter") {
    normalizeSplitterNode(node);
    /* 输出路数 → ⚙ 跳窗 */
    appendNodeSettingsSummary(node, body);
    const st = document.createElement("div");
    st.className =
      "n-status" +
      (node.running ? " run" : node.error ? " err" : node.ranAt ? " done" : "");
    st.textContent =
      node.error ||
      node.splitStatus ||
      I18n.t("并行点燃 ") + node.splitOutputs + I18n.t(" 路输出");
    body.appendChild(st);
  } else if (node.kind === "counter") {
    normalizeCounterNode(node);
    /* 每 N 次放行 → ⚙ 跳窗；清零计数是动作，留在 body */
    appendNodeSettingsSummary(node, body);
    const ops = document.createElement("div");
    ops.className = "bentry-ops";
    const reset = document.createElement("button");
    reset.className = "mini";
    reset.textContent = I18n.t("清零计数");
    reset.onclick = (ev) => {
      ev.stopPropagation();
      pushHistory();
      node.counterCount = 0;
      node.counterStatus = I18n.t("计数已清零");
      scheduleSave();
      renderCanvas();
    };
    ops.appendChild(reset);
    body.appendChild(ops);
    const st = document.createElement("div");
    st.className =
      "n-status" +
      (node.running ? " run" : node.error ? " err" : node.ranAt ? " done" : "");
    st.textContent =
      node.error ||
      node.counterStatus ||
      I18n.t("当前 ") +
        node.counterCount +
        "/" +
        node.counterEvery;
    body.appendChild(st);
  } else if (node.kind === "mutex") {
    normalizeMutexNode(node);
    /* 输入路数 / 选择模式 → ⚙ 跳窗 */
    appendNodeSettingsSummary(node, body);
    const st = document.createElement("div");
    st.className =
      "n-status" +
      (node.running ? " run" : node.error ? " err" : node.ranAt ? " done" : "");
    st.textContent =
      node.error ||
      node.mutexStatus ||
      I18n.t("多入选一 · ") + mutexModeLabel(node.mutexMode);
    body.appendChild(st);
  } else if (node.kind === "music_studio_gen") {
    if (typeof musicStudioGenAppendNodeBody === "function") musicStudioGenAppendNodeBody(node, body);
  } else if (node.kind === "audio_stem_sep") {
    if (typeof audioStemSepAppendNodeBody === "function") audioStemSepAppendNodeBody(node, body);
  } else if (node.kind === "audio_restore") {
    if (typeof audioRestoreAppendNodeBody === "function") audioRestoreAppendNodeBody(node, body);
  } else if (node.kind === "audio_to_midi") {
    if (typeof audioToMidiAppendNodeBody === "function") audioToMidiAppendNodeBody(node, body);
  } else if (node.kind === "moss_music") {
    /* MOSS-Music：预设 / 自由提问 / 长音频 / 模型档位 + 后端面板 + 结果预览 + 状态行。
       具体布局写在 app-nodes.js（运行期 / 状态都在那边，避免两处各写一套口径）。 */
    if (typeof mossMusicAppendNodeBody === "function") mossMusicAppendNodeBody(node, body);
  } else if (node.kind === "yue_gen") {
    /* YuE2 音乐节点：未安装警示条（插件 id = yue2-local）+ 显存门槛挡掉的说明
       （低显存机器上插件目录不列它，节点入口也不会出现；老画布上留着的老节点看这一条） */
    if (
      !node.useCloudCompute &&
      (typeof appPluginMissing === "function"
        ? appPluginMissing("yue2-local")
        : !appPluginInstalled("yue2-local"))
    ) {
      const warn = document.createElement("div");
      warn.className = "n-empty n-plugin-warn";
      warn.textContent = I18n.t(
        "⚠ YuE2 插件未安装：请在「插件 · YuE2 本地音乐」中安装后使用本节点",
      );
      body.appendChild(warn);
    }
    appendYueGenSummaryBody(node, body);
    appendMediaBackendPanel(body, node);
    const prev = document.createElement("div");
    prev.className = "sv-prev mg-prev";
    const aud = wavePreviewCreate("mgaud-" + node.id);
    prev.appendChild(aud);
    const empty = document.createElement("div");
    empty.className = "sv-empty";
    empty.id = "mgempty-" + node.id;
    empty.textContent = I18n.t("文件不存在（生成后将显示于此）");
    prev.appendChild(empty);
    const nameEl = document.createElement("div");
    nameEl.className = "n-text";
    nameEl.id = "mgname-" + node.id;
    nameEl.style.maxHeight = "36px";
    nameEl.style.overflow = "hidden";
    nameEl.style.cursor = "pointer";
    nameEl.title = I18n.t("在文件夹中显示");
    {
      const hint =
        (node.output && (node.output.path || node.output.text)) ||
        mediaGenOutputRaw(node) ||
        "";
      if (hint) nameEl.textContent = fileName(hint);
    }
    prev.appendChild(nameEl);
    body.appendChild(prev);
    const st = document.createElement("div");
    st.className =
      "n-status" +
      (node.running ? " run" : node.error ? " err" : node.ranAt ? " done" : "");
    st.textContent =
      node.error ||
      node.yueStatus ||
      I18n.t("待生成（端子 P=风格提示词 · L=歌词 · ABC=谱面可选）");
    body.appendChild(st);
  } else if (
    node.kind === "flux3klein_gen" ||
    node.kind === "qwenimage_gen" ||
    node.kind === "krea2_gen" ||
    node.kind === "mossimage_gen"
  ) {
    /* 本地图像节点（FLUX 3 Image Klein / Qwen Image 2.1 / Krea 2 / MOSS Image）：未装警示 + 可编辑提示词 +
       ⚙ 摘要 + 后端面板 + 图像预览 + 状态行），产物仍落应用托管目录。 */
    const isQwen = node.kind === "qwenimage_gen";
    const isKrea2 = node.kind === "krea2_gen";
    const isMossImage = node.kind === "mossimage_gen";
    const pluginId = isMossImage
      ? "moss-image-local"
      : isKrea2
        ? "krea2-local"
        : isQwen
          ? "qwen-image-local"
          : "flux3-klein-local";
    const pluginName = isMossImage
      ? "MOSS Image"
      : isKrea2
        ? "Krea 2"
        : isQwen
          ? "Qwen Image 2.1"
          : "FLUX 3 Image Klein";
    if (
      !((isQwen || isKrea2 || isMossImage) && node.useCloudCompute) &&
      (typeof appPluginMissing === "function"
        ? appPluginMissing(pluginId)
        : !appPluginInstalled(pluginId))
    ) {
      const warn = document.createElement("div");
      warn.className = "n-empty n-plugin-warn";
      warn.textContent = I18n.t(
        isMossImage
          ? "⚠ MOSS Image 插件未安装：请在「插件 · MOSS Image」中安装后使用本节点（或点右上「云」借用算力）"
          : isKrea2
            ? "⚠ Krea 2 插件未安装：请在「插件 · Krea 2」中安装后使用本节点（或点右上「云」借用算力）"
            : isQwen
              ? "⚠ Qwen Image 2.1 插件未安装：请在「插件 · Qwen Image 2.1」中安装后使用本节点"
              : "⚠ FLUX 3 Image Klein 插件未安装：请在「插件 · FLUX 3 Image Klein」中安装后使用本节点",
      );
      warn.title = I18n.t(
        isMossImage
          ? "插件 · MOSS Image：设置安装目录 → 安装（默认 SFT INT8 底座 + Qwen3.5 9B W4A8 + VAE + Edit r64 LoRA 约 13GB，磁盘建议 ≥35GB）"
          : isKrea2
            ? "插件 · Krea 2：设置安装目录 → 安装（默认 Turbo INT8 底座 + 文本编码器 + VAE + StyleRef 约 20GB，磁盘建议 ≥45GB）"
            : isQwen
              ? "插件 · Qwen Image 2.1：设置安装目录 → 安装（权重约 23GB / INT8 约 6.8GB · Turbo INT8 约 6.8GB）"
              : "插件 · FLUX 3 Image Klein：设置安装目录 → 安装（权重约 11GB / INT8 约 5.8GB）",
      );
      body.appendChild(warn);
    }
    if (typeof isCustomComfyNode === "function" && isCustomComfyNode(node)) {
      const wfMetaBar = document.createElement("div");
      wfMetaBar.className = "n-empty";
      wfMetaBar.textContent =
        I18n.t("自建") + " · " + ((node.wfMeta && node.wfMeta.title) || String(node.workflowId || "").slice(0, 12));
      wfMetaBar.title = I18n.t("自定义 ComfyUI 工作流：点 ⚙ 修改参数与输出映射");
      body.appendChild(wfMetaBar);
    } else {
      /* 提示词：端子 0 有文字线时以线为准（见 playFlux3KleinNode / playQwenImageNode / playKrea2Node） */
      const f3 = document.createElement("div");
      f3.className = "n-field n-prompt";
      const hdr = document.createElement("div");
      hdr.className = "n-prompt-hdr";
      const lab = document.createElement("span");
      lab.className = "n-prompt-lab";
      lab.textContent = I18n.t("提示词 Prompt（@ 引用输入节点 · 不接线时用它出图）");
      hdr.appendChild(lab);
      f3.appendChild(hdr);
      const ta = document.createElement("textarea");
      ta.className = "n-text";
      ta.spellcheck = false;
      ta.placeholder = I18n.t(
        isMossImage
          ? "例如：cinematic editorial portrait, silver-haired girl leaning against rain-slicked street car, warm amber rim lighting, f/1.4（支持多图编辑指令与 LoRA 自动触发词）"
          : isKrea2
            ? "例如：cinematic anime CG, silver-haired girl leaning against rusty car, dramatic golden sunset rim light…（支持 LoRA 自动注入触发词）"
            : isQwen
              ? "例如：一位穿红色风衣的女人站在雨夜街头… （Qwen Image 2.1 要成句的画面描述）"
              : "例如：把这张图的天空换成黄昏，其余保持不变… 输入 @ 引用已连接节点",
      );
      ta.value = String(node.prompt || "");
      ta.addEventListener("keydown", (ev) => {
        if (refKey(ta, ev, node)) return;
      });
      ta.addEventListener("click", () => {
        if (S.refMenu) refTick(ta, node);
      });
      ta.addEventListener("blur", () =>
        setTimeout(() => {
          closeRefMenu();
        }, 150),
      );
      mountPromptTextarea(f3, ta, node, (v) => {
        node.prompt = v;
      });
      body.appendChild(f3);
    }
    if (isMossImage) {
      if (typeof appendMossImageSummaryBody === "function") appendMossImageSummaryBody(node, body);
    } else if (isKrea2) {
      if (typeof appendKrea2SummaryBody === "function") appendKrea2SummaryBody(node, body);
    } else if (isQwen) {
      if (typeof appendQwenImageSummaryBody === "function") appendQwenImageSummaryBody(node, body);
    } else appendFlux3KleinSummaryBody(node, body);
    appendMediaBackendPanel(body, node);
    const prev = document.createElement("div");
    prev.className = "sv-prev mg-prev";
    const img = document.createElement("img");
    img.id = "snimg-" + node.id;
    img.alt = "";
    img.style.display = "none";
    prev.appendChild(img);
    const empty = document.createElement("div");
    empty.className = "sv-empty";
    empty.id = "snempty-" + node.id;
    empty.textContent = I18n.t("图像不存在（生成后将显示于此）");
    prev.appendChild(empty);
    const nameEl = document.createElement("div");
    nameEl.className = "n-text";
    nameEl.id = "snname-" + node.id;
    nameEl.style.maxHeight = "36px";
    nameEl.style.overflow = "hidden";
    nameEl.style.cursor = "pointer";
    nameEl.title = I18n.t("在文件夹中显示");
    {
      const hint = (node.output && node.output.path) || "";
      if (hint) nameEl.textContent = fileName(hint);
    }
    prev.appendChild(nameEl);
    body.appendChild(prev);
    if (node.flux3kleinStatus || node.qwenimageStatus || node.krea2Status || node.mossimageStatus || node.error) {
      const stt = document.createElement("div");
      stt.className =
        "n-status" +
        (node.running ? " run" : node.error ? " err" : node.ranAt ? " done" : "");
      stt.textContent =
        node.error ||
        (isMossImage
          ? node.mossimageStatus
          : isKrea2
            ? node.krea2Status
            : isQwen
              ? node.qwenimageStatus
              : node.flux3kleinStatus);
      body.appendChild(stt);
    }
  } else if (node.kind === "image_upscale") {
    if (
      !node.useCloudCompute &&
      (typeof appPluginMissing === "function"
        ? appPluginMissing("image-upscale-local")
        : !appPluginInstalled("image-upscale-local"))
    ) {
      const warn = document.createElement("div");
      warn.className = "n-empty n-plugin-warn";
      warn.textContent = I18n.t("⚠ SeedVR2 图像超分辨率插件未安装：请在「插件 · SeedVR2 图像超分辨率」中安装后使用（或点右上「云」借用算力）");
      warn.title = I18n.t("插件 · SeedVR2 图像超分辨率：设置安装目录 → 安装（3B INT8 + VAE 约 3.8GB，磁盘建议 ≥18GB）");
      body.appendChild(warn);
    }
    if (typeof appendImageUpscaleSummaryBody === "function") appendImageUpscaleSummaryBody(node, body);
    appendMediaBackendPanel(body, node);
    const prev = document.createElement("div");
    prev.className = "sv-prev mg-prev";
    const img = document.createElement("img");
    img.id = "snimg-" + node.id;
    img.alt = "";
    img.style.display = "none";
    prev.appendChild(img);
    const empty = document.createElement("div");
    empty.className = "sv-empty";
    empty.id = "snempty-" + node.id;
    empty.textContent = I18n.t("图像不存在（超分后将显示于此）");
    prev.appendChild(empty);
    const nameEl = document.createElement("div");
    nameEl.className = "n-text";
    nameEl.id = "snname-" + node.id;
    nameEl.style.maxHeight = "36px";
    nameEl.style.overflow = "hidden";
    nameEl.style.cursor = "pointer";
    nameEl.title = I18n.t("在文件夹中显示");
    {
      const hint = (node.output && node.output.path) || "";
      if (hint) nameEl.textContent = fileName(hint);
    }
    prev.appendChild(nameEl);
    body.appendChild(prev);
    const stt = document.createElement("div");
    stt.className =
      "n-status" +
      (node.running ? " run" : node.error ? " err" : node.ranAt ? " done" : "");
    stt.textContent =
      node.error ||
      node.imageupscaleStatus ||
      I18n.t("输入单图（端口 0）→ SeedVR2 超分至 4K → 输出超分单图");
    body.appendChild(stt);
  } else if (node.kind === "suno_gen") {
    /* Suno Web Advanced 风格卡片：固定 Custom/Advanced · 歌词 & Styles 可调高度 · 下方折叠「高级创作」 · 端子连线变灰只读 */
    node.sunoMode = "custom";
    body.style.display = "flex";
    body.style.flexDirection = "column";
    body.style.minHeight = "0";
    const sunoScroll = document.createElement("div");
    sunoScroll.className = "suno-scroll-body";
    sunoScroll.style.cssText = "display:flex;flex-direction:column;gap:4px;flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding-right:4px";
    sunoScroll.addEventListener("wheel", (ev) => {
      if (sunoScroll.scrollHeight > sunoScroll.clientHeight + 1) {
        ev.stopPropagation();
      }
    }, { passive: true });
    const _origSunoAppend = sunoScroll.appendChild.bind(sunoScroll);
    sunoScroll.appendChild = (ch) => {
      if (ch && ch.style && !ch.style.flexShrink) ch.style.flexShrink = "0";
      return _origSunoAppend(ch);
    };
    body.appendChild(sunoScroll);

    const quotaBar = document.createElement("div");
    quotaBar.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:6px;padding:3px 6px;border-radius:5px;background:rgba(128,128,128,0.08);font-size:10px";
    const quotaTxt = document.createElement("span");
    quotaTxt.className = "hint suno-quota-text";
    quotaTxt.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1";
    paintSunoQuotaEl(quotaTxt);
    const quotaRef = document.createElement("button");
    quotaRef.type = "button";
    quotaRef.className = "mini";
    quotaRef.style.cssText = "padding:0 5px;font-size:10px;line-height:1.4;flex-shrink:0";
    quotaRef.textContent = "↻";
    quotaRef.title = I18n.t("刷新 Suno 积分与下载额度");
    quotaRef.addEventListener("mousedown", (ev) => ev.stopPropagation());
    quotaRef.onclick = (ev) => {
      ev.stopPropagation();
      quotaTxt.textContent = I18n.t("刷新中…");
      void refreshSunoQuota(true);
    };
    quotaBar.appendChild(quotaTxt);
    quotaBar.appendChild(quotaRef);
    sunoScroll.appendChild(quotaBar);
    void refreshSunoQuota(false);
    const redrawSunoCard = () => {
      if (document.activeElement && typeof document.activeElement.blur === "function") {
        document.activeElement.blur();
      }
      if (typeof scheduleSave === "function") scheduleSave();
      if (typeof refreshNodeEl === "function") {
        refreshNodeEl(node.id);
        if (typeof S === "object" && S && typeof canvasRenderSig === "function") {
          S._renderSig = canvasRenderSig();
        }
      } else if (typeof renderCanvas === "function") {
        renderCanvas();
      }
    };
    const wireOf = (slot) =>
      typeof sunoSlotWireInfo === "function"
        ? sunoSlotWireInfo(node, slot)
        : { wired: false, text: "", fromTitle: "" };
    const wLyrics = wireOf(0);
    const wStyle = wireOf(1);
    const wNeg = wireOf(2);
    const wTitle = wireOf(3);
    const isInstr = !!node.sunoInstrumental;

    const mkFieldHead = (labelText, info) => {
      const row = document.createElement("div");
      row.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:6px;margin-top:3px;margin-bottom:2px;font-size:10.5px";
      const lbl = document.createElement("span");
      lbl.className = "hint";
      lbl.style.fontWeight = "600";
      lbl.textContent = labelText;
      row.appendChild(lbl);
      if (info && info.wired) {
        const badge = document.createElement("span");
        badge.className = "hint";
        badge.style.cssText = "font-size:9.5px;opacity:.85;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:60%";
        badge.textContent = I18n.t("已连线") + (info.fromTitle ? " · " + info.fromTitle : "");
        row.appendChild(badge);
      }
      return row;
    };
    const applyWiredFieldStyle = (el, info, ownVal) => {
      if (info && info.wired) {
        el.value = String(info.text || "");
        el.readOnly = true;
        el.style.opacity = "0.65";
        el.style.background = "rgba(128,128,128,0.15)";
        el.style.color = "var(--muted, #9aa6b2)";
        el.style.cursor = "not-allowed";
      } else {
        el.value = String(ownVal || "");
        el.readOnly = false;
      }
    };

    // 显式关闭 .n-text 的 flex:1（flex-basis:0% 会盖掉 height 导致纵向拖拽无效），并补缩放感知底边拖条 + ResizeObserver
    const wireSunoResizableTextarea = (ta, heightKey, minH, maxH, fontSize, lineHeight) => {
      const savedH = Number(node[heightKey]);
      const initH = Number.isFinite(savedH) && savedH >= minH ? Math.min(maxH, Math.round(savedH)) : minH;
      ta.style.cssText =
        "width:100%;flex:0 0 auto;box-sizing:border-box;" +
        "min-height:" + minH + "px;max-height:" + maxH + "px;height:" + initH + "px;" +
        "resize:vertical;overflow-y:auto;font-size:" + fontSize + ";line-height:" + lineHeight;
      ta.addEventListener("mousedown", (ev) => ev.stopPropagation());
      ta.addEventListener("wheel", (ev) => {
        if (ta.scrollHeight > ta.clientHeight + 1) ev.stopPropagation();
      }, { passive: true });
      const persistH = (h) => {
        const clamped = Math.max(minH, Math.min(maxH, Math.round(Number(h) || 0)));
        if (clamped >= minH && node[heightKey] !== clamped) {
          node[heightKey] = clamped;
          if (typeof scheduleSave === "function") scheduleSave();
        }
      };
      if (typeof ResizeObserver === "function") {
        let roMounted = false;
        let roTimer = null;
        const ro = new ResizeObserver(() => {
          const h = ta.offsetHeight;
          if (!h) return;
          if (!roMounted) {
            roMounted = true;
            return;
          }
          if (roTimer) clearTimeout(roTimer);
          roTimer = setTimeout(() => {
            roTimer = null;
            if (ta.isConnected && ta.offsetHeight >= minH) persistH(ta.offsetHeight);
          }, 80);
        });
        ro.observe(ta);
      }
      const wrap = document.createElement("div");
      wrap.className = "suno-ta-wrap";
      wrap.style.flexShrink = "0";
      wrap.appendChild(ta);
      const handle = document.createElement("div");
      handle.className = "suno-ta-resize";
      handle.title = I18n.t("上下拖拽调整高度");
      handle.addEventListener("mousedown", (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
        const startY = ev.clientY;
        const startH = Math.max(minH, ta.offsetHeight || initH);
        const onMove = (mv) => {
          const zoom =
            typeof S === "object" && S && S.cam && Number(S.cam.z) > 0 ? Number(S.cam.z) : 1;
          const nextH = Math.max(minH, Math.min(maxH, Math.round(startH + (mv.clientY - startY) / zoom)));
          ta.style.height = nextH + "px";
        };
        const onUp = () => {
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
          persistH(ta.offsetHeight || startH);
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
      });
      wrap.appendChild(handle);
      return wrap;
    };

    // 1. Lyrics (Port 0)
    sunoScroll.appendChild(mkFieldHead(I18n.t("歌词（Lyrics）"), wLyrics));
    const promptInp = document.createElement("textarea");
    promptInp.className = "n-text";
    promptInp.placeholder = isInstr
      ? I18n.t("纯音乐模式：可留空，或写段落/编曲结构提示…")
      : I18n.t("输入歌词或段落结构提示…");
    const promptWrap = wireSunoResizableTextarea(promptInp, "_sunoPromptH", 72, 720, "11.5px", "1.45");
    applyWiredFieldStyle(promptInp, wLyrics, node.prompt);
    if (!wLyrics.wired) {
      promptInp.oninput = () => {
        node.prompt = promptInp.value;
        if (typeof scheduleSave === "function") scheduleSave();
      };
    }
    sunoScroll.appendChild(promptWrap);

    // 2. Styles (Port 1) — resizable textarea
    sunoScroll.appendChild(mkFieldHead(I18n.t("风格（Styles）"), wStyle));
    const styleInp = document.createElement("textarea");
    styleInp.className = "n-text";
    styleInp.placeholder = I18n.t("风格标签与音色描述，如 indie folk, warm nylon guitar, 76 BPM");
    const styleWrap = wireSunoResizableTextarea(styleInp, "_sunoStyleH", 68, 720, "11.5px", "1.45");
    applyWiredFieldStyle(styleInp, wStyle, node.sunoStyle);
    if (!wStyle.wired) {
      styleInp.oninput = () => {
        node.sunoStyle = styleInp.value;
        if (typeof scheduleSave === "function") scheduleSave();
      };
    }
    sunoScroll.appendChild(styleWrap);

    // 3. Collapsible Advanced section (default collapsed, matching Suno Web)
    const advOpen = !!node._sunoAdvOpen;
    const advWrap = document.createElement("div");
    advWrap.style.cssText = "margin-top:6px;border:1px solid var(--border);border-radius:6px;background:rgba(128,128,128,0.05);overflow:hidden";
    const advToggle = document.createElement("button");
    advToggle.type = "button";
    advToggle.style.cssText = "width:100%;display:flex;align-items:center;justify-content:space-between;gap:6px;padding:5px 8px;border:none;background:transparent;color:inherit;font-size:11px;font-weight:600;cursor:pointer;text-align:left";
    const advLeft = document.createElement("span");
    advLeft.textContent = (advOpen ? "▾ " : "▸ ") + I18n.t("高级创作");
    const advRight = document.createElement("span");
    advRight.className = "hint";
    advRight.style.cssText = "font-size:10px;font-weight:400;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
    const wVal = Number.isFinite(Number(node.sunoWeirdness)) ? Math.round(Number(node.sunoWeirdness)) : 50;
    const sVal = Number.isFinite(Number(node.sunoStyleWeight)) ? Math.round(Number(node.sunoStyleWeight)) : 50;
    const fmtStr = String(node.sunoFormat || "mp3").toUpperCase();
    advRight.textContent = [
      isInstr ? I18n.t("纯音乐") : I18n.t("人声"),
      I18n.t("创意 ") + wVal + "%",
      I18n.t("风格 ") + sVal + "%",
      fmtStr,
    ].join(" · ");
    advToggle.appendChild(advLeft);
    advToggle.appendChild(advRight);
    advToggle.addEventListener("mousedown", (ev) => ev.stopPropagation());
    advToggle.onclick = (ev) => {
      ev.stopPropagation();
      node._sunoAdvOpen = !node._sunoAdvOpen;
      redrawSunoCard();
    };
    advWrap.appendChild(advToggle);

    if (advOpen) {
      const advPanel = document.createElement("div");
      advPanel.style.cssText = "padding:6px 8px 8px;border-top:1px solid var(--border);display:flex;flex-direction:column;gap:6px;font-size:11px";

      // Instrumental switch
      const instrRow = document.createElement("label");
      instrRow.style.cssText = "display:flex;align-items:center;gap:6px;cursor:pointer";
      const instrChk = document.createElement("input");
      instrChk.type = "checkbox";
      instrChk.checked = isInstr;
      instrChk.addEventListener("mousedown", (ev) => ev.stopPropagation());
      instrChk.onchange = () => {
        node.sunoInstrumental = !!instrChk.checked;
        redrawSunoCard();
      };
      instrRow.appendChild(instrChk);
      instrRow.appendChild(document.createTextNode(I18n.t("纯音乐（Instrumental，无人声）")));
      advPanel.appendChild(instrRow);

      // Exclude styles (Port 2)
      const negBox = document.createElement("div");
      negBox.appendChild(mkFieldHead(I18n.t("排除风格（Exclude Styles）"), wNeg));
      const negInp = document.createElement("textarea");
      negInp.className = "n-text";
      negInp.placeholder = I18n.t("要排除的元素，如 vocals, drums, distortion");
      const negWrap = wireSunoResizableTextarea(negInp, "_sunoNegH", 42, 180, "11px", "1.4");
      applyWiredFieldStyle(negInp, wNeg, node.sunoNegativeTags);
      if (!wNeg.wired) {
        negInp.oninput = () => {
          node.sunoNegativeTags = negInp.value;
          if (typeof scheduleSave === "function") scheduleSave();
        };
      }
      negBox.appendChild(negWrap);
      advPanel.appendChild(negBox);

      // Title (Port 3)
      const titleBox = document.createElement("div");
      titleBox.appendChild(mkFieldHead(I18n.t("曲名（Title，可选）"), wTitle));
      const titleInp = document.createElement("input");
      titleInp.type = "text";
      titleInp.placeholder = I18n.t("歌曲标题");
      titleInp.style.cssText = "width:100%;font-size:11px";
      applyWiredFieldStyle(titleInp, wTitle, node.sunoTitle);
      titleInp.addEventListener("mousedown", (ev) => ev.stopPropagation());
      if (!wTitle.wired) {
        titleInp.oninput = () => {
          node.sunoTitle = titleInp.value;
          if (typeof scheduleSave === "function") scheduleSave();
        };
      }
      titleBox.appendChild(titleInp);
      advPanel.appendChild(titleBox);

      // Vocal gender
      const vgRow = document.createElement("label");
      vgRow.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:8px";
      const vgLbl = document.createElement("span");
      vgLbl.className = "hint";
      vgLbl.textContent = I18n.t("人声性别");
      const vgSel = document.createElement("select");
      vgSel.style.cssText = "font-size:11px;min-width:96px";
      for (const [val, txt] of [["", I18n.t("自动")], ["m", I18n.t("男声")], ["f", I18n.t("女声")]]) {
        const opt = document.createElement("option");
        opt.value = val;
        opt.textContent = txt;
        if ((node.sunoVocalGender || "") === val) opt.selected = true;
        vgSel.appendChild(opt);
      }
      vgSel.disabled = isInstr;
      if (isInstr) vgSel.style.opacity = "0.55";
      vgSel.addEventListener("mousedown", (ev) => ev.stopPropagation());
      vgSel.onchange = () => {
        node.sunoVocalGender = vgSel.value;
        if (typeof scheduleSave === "function") scheduleSave();
      };
      vgRow.appendChild(vgLbl);
      vgRow.appendChild(vgSel);
      advPanel.appendChild(vgRow);

      // Sliders: Weirdness & Style Influence
      const mkAdvSlider = (labelText, key, defVal) => {
        const wrap = document.createElement("div");
        wrap.style.cssText = "display:flex;flex-direction:column;gap:2px";
        const cur = Number.isFinite(Number(node[key])) ? Math.round(Number(node[key])) : defVal;
        const headRow = document.createElement("div");
        headRow.style.cssText = "display:flex;justify-content:space-between;font-size:10.5px";
        const lSpan = document.createElement("span");
        lSpan.className = "hint";
        lSpan.textContent = labelText;
        const vSpan = document.createElement("span");
        vSpan.textContent = cur + "%";
        headRow.appendChild(lSpan);
        headRow.appendChild(vSpan);
        const inp = document.createElement("input");
        inp.type = "range";
        inp.min = "0";
        inp.max = "100";
        inp.value = String(cur);
        inp.style.width = "100%";
        inp.addEventListener("mousedown", (ev) => ev.stopPropagation());
        inp.oninput = () => {
          const nv = Math.max(0, Math.min(100, Math.round(Number(inp.value) || 0)));
          node[key] = nv;
          vSpan.textContent = nv + "%";
          const nw = Number.isFinite(Number(node.sunoWeirdness)) ? Math.round(Number(node.sunoWeirdness)) : 50;
          const ns = Number.isFinite(Number(node.sunoStyleWeight)) ? Math.round(Number(node.sunoStyleWeight)) : 50;
          advRight.textContent = [
            node.sunoInstrumental ? I18n.t("纯音乐") : I18n.t("人声"),
            I18n.t("创意 ") + nw + "%",
            I18n.t("风格 ") + ns + "%",
            String(node.sunoFormat || "mp3").toUpperCase(),
          ].join(" · ");
          if (typeof scheduleSave === "function") scheduleSave();
        };
        wrap.appendChild(headRow);
        wrap.appendChild(inp);
        return wrap;
      };
      advPanel.appendChild(mkAdvSlider(I18n.t("创意怪诞度（Weirdness）"), "sunoWeirdness", 50));
      advPanel.appendChild(mkAdvSlider(I18n.t("风格权重（Style Influence）"), "sunoStyleWeight", 50));

      // Format & preview-first row
      const fmtRow = document.createElement("div");
      fmtRow.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:2px";
      const fmtSel = document.createElement("select");
      fmtSel.style.cssText = "font-size:11px";
      for (const [val, txt] of [["mp3", "MP3"], ["wav", "WAV"]]) {
        const opt = document.createElement("option");
        opt.value = val;
        opt.textContent = txt;
        if ((node.sunoFormat === "wav" ? "wav" : "mp3") === val) opt.selected = true;
        fmtSel.appendChild(opt);
      }
      fmtSel.addEventListener("mousedown", (ev) => ev.stopPropagation());
      fmtSel.onchange = () => {
        node.sunoFormat = fmtSel.value === "wav" ? "wav" : "mp3";
        redrawSunoCard();
      };
      const pvLbl = document.createElement("label");
      pvLbl.style.cssText = "display:flex;align-items:center;gap:4px;cursor:pointer;font-size:10.5px";
      const pvChk = document.createElement("input");
      pvChk.type = "checkbox";
      pvChk.checked = node.sunoPreviewFirst !== false;
      pvChk.addEventListener("mousedown", (ev) => ev.stopPropagation());
      pvChk.onchange = () => {
        node.sunoPreviewFirst = !!pvChk.checked;
        if (typeof scheduleSave === "function") scheduleSave();
      };
      pvLbl.appendChild(pvChk);
      pvLbl.appendChild(document.createTextNode(I18n.t("先试听再采纳")));
      fmtRow.appendChild(fmtSel);
      fmtRow.appendChild(pvLbl);
      advPanel.appendChild(fmtRow);

      advWrap.appendChild(advPanel);
    }
    sunoScroll.appendChild(advWrap);

    const statusDiv = document.createElement("div");
    statusDiv.className = "hint";
    statusDiv.style.fontSize = "11px";
    statusDiv.textContent =
      node.error
        ? I18n.t("错误：") + String(node.error)
        : node.sunoStatus ||
          (node.sunoPreviewFirst !== false
            ? I18n.t("先试听再采纳 · 在「设置 → 音乐模型」添加并登录 Suno")
            : I18n.t("生成后自动下载首条曲目 · 点 ⚙ 配置"));
    if (node.error) statusDiv.style.color = "var(--err, #e05252)";
    sunoScroll.appendChild(statusDiv);

    const cands = Array.isArray(node.sunoCandidates) ? node.sunoCandidates : [];
    if (cands.length) {
      const list = document.createElement("div");
      list.style.cssText = "display:flex;flex-direction:column;gap:6px;margin-top:4px";
      for (const tr of cands) {
        const card = document.createElement("div");
        const isSel = !!(node.sunoSelectedId && tr.id && node.sunoSelectedId === tr.id);
        card.style.cssText =
          "padding:6px;border-radius:6px;border:1px solid " +
          (isSel ? "var(--ok, #3aa66b)" : "var(--border)") +
          ";background:rgba(128,128,128,0.06);display:flex;flex-direction:column;gap:4px";

        const top = document.createElement("div");
        top.style.cssText = "display:flex;align-items:center;gap:6px;font-size:11px";
        const coverSrc = tr.coverProxyUrl || tr.imageUrl || "";
        if (coverSrc) {
          const img = document.createElement("img");
          img.src = coverSrc;
          img.loading = "lazy";
          img.alt = tr.title || "";
          img.style.cssText = "width:36px;height:36px;border-radius:5px;object-fit:cover;flex-shrink:0;background:rgba(128,128,128,0.12)";
          img.onerror = () => { img.style.display = "none"; };
          top.appendChild(img);
        }
        const metaCol = document.createElement("div");
        metaCol.style.cssText = "flex:1;min-width:0;display:flex;flex-direction:column;gap:1px";
        const nmRow = document.createElement("div");
        nmRow.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:4px";
        const nm = document.createElement("span");
        nm.style.cssText = "font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0";
        nm.textContent = (isSel ? "✓ " : "") + (tr.title || I18n.t("Suno 曲目"));
        const dur = document.createElement("span");
        dur.className = "hint";
        dur.style.flexShrink = "0";
        dur.textContent = [tr.duration ? `${Math.round(Number(tr.duration))}s` : "", tr.model || ""].filter(Boolean).join(" · ");
        nmRow.appendChild(nm);
        if (tr.downloaded) nmRow.appendChild(makeSunoUnlockedBadge());
        nmRow.appendChild(dur);
        metaCol.appendChild(nmRow);
        if (tr.tags) {
          const tg = document.createElement("div");
          tg.className = "hint";
          tg.style.cssText = "font-size:10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
          tg.textContent = tr.tags;
          metaCol.appendChild(tg);
        }
        top.appendChild(metaCol);
        card.appendChild(top);

        const audioSlot = document.createElement("div");
        card.appendChild(audioSlot);

        const acts = document.createElement("div");
        acts.style.cssText = "display:flex;flex-wrap:wrap;gap:4px";

        const mediaSrc = tr.streamUrl || tr.audioUrl || "";
        if (mediaSrc || tr.id) {
          const pvBtn = document.createElement("button");
          pvBtn.type = "button";
          pvBtn.className = "btn btn-sm";
          pvBtn.textContent = I18n.t("▶ 试听");
          pvBtn.title = I18n.t("在线试听（不消耗下载额度）");
          pvBtn.addEventListener("mousedown", (ev) => ev.stopPropagation());
          pvBtn.onclick = (ev) => {
            ev.stopPropagation();
            void mountSunoInlinePlayer(audioSlot, tr, pvBtn);
          };
          acts.appendChild(pvBtn);
        }
        if (tr.songUrl) {
          const webBtn = document.createElement("button");
          webBtn.type = "button";
          webBtn.className = "btn btn-sm";
          webBtn.textContent = I18n.t("网页试听");
          webBtn.addEventListener("mousedown", (ev) => ev.stopPropagation());
          webBtn.onclick = (ev) => {
            ev.stopPropagation();
            if (window.api && window.api.openExternal) window.api.openExternal(tr.songUrl);
          };
          acts.appendChild(webBtn);
        }

        const detBtn = document.createElement("button");
        detBtn.type = "button";
        detBtn.className = "btn btn-sm";
        detBtn.textContent = I18n.t("详情/歌词");
        detBtn.addEventListener("mousedown", (ev) => ev.stopPropagation());
        detBtn.onclick = (ev) => {
          ev.stopPropagation();
          openSunoTrackDetailDialog(node, tr);
        };
        acts.appendChild(detBtn);

        const mp3Btn = document.createElement("button");
        mp3Btn.type = "button";
        mp3Btn.className = "btn btn-sm";
        if (tr.downloaded) mp3Btn.style.cssText = SUNO_UNLOCKED_BTN_CSS;
        mp3Btn.textContent = I18n.t("采纳 MP3");
        mp3Btn.title = tr.downloaded ? I18n.t("已解锁 · 免费重新下载 MP3") : I18n.t("未解锁 · 下载将消耗 1 个下载额度");
        mp3Btn.addEventListener("mousedown", (ev) => ev.stopPropagation());
        mp3Btn.onclick = (ev) => {
          ev.stopPropagation();
          if (typeof adoptSunoCandidate === "function") void adoptSunoCandidate(node, tr, "mp3");
        };
        const wavBtn = document.createElement("button");
        wavBtn.type = "button";
        wavBtn.className = "btn btn-sm";
        wavBtn.textContent = I18n.t("采纳 WAV");
        wavBtn.title = tr.downloaded ? I18n.t("已解锁 · 免费重新下载 WAV") : I18n.t("未解锁 · 下载将消耗 1 个下载额度");
        wavBtn.addEventListener("mousedown", (ev) => ev.stopPropagation());
        wavBtn.onclick = (ev) => {
          ev.stopPropagation();
          if (typeof adoptSunoCandidate === "function") void adoptSunoCandidate(node, tr, "wav");
        };
        acts.appendChild(mp3Btn);
        acts.appendChild(wavBtn);
        card.appendChild(acts);
        list.appendChild(card);
      }
      sunoScroll.appendChild(list);
    }

    const adoptedPath =
      (node.audioAsset && (typeof node.audioAsset === "string" ? node.audioAsset : node.audioAsset.path)) ||
      (node.output && node.output.path) ||
      "";
    if (adoptedPath) {
      const doneBox = document.createElement("div");
      doneBox.style.cssText = "margin-top:4px;display:flex;flex-direction:column;gap:2px";
      const lbl = document.createElement("div");
      lbl.className = "hint";
      lbl.style.fontSize = "10px";
      lbl.textContent = I18n.t("已采纳：") + adoptedPath.split(/[\\/]/).pop();
      doneBox.appendChild(lbl);
      if (typeof wavePreviewCreate === "function") {
        const aud = wavePreviewCreate("sunoaud-" + node.id);
        if (typeof wavePreviewSetSource === "function") {
          wavePreviewSetSource(aud, adoptedPath, node.ranAt || adoptedPath);
        }
        aud.addEventListener("mousedown", (ev) => ev.stopPropagation());
        doneBox.appendChild(aud);
      } else {
        const aud = document.createElement("audio");
        aud.controls = true;
        aud.preload = "none";
        aud.src = typeof mediaFileUrlOf === "function" ? mediaFileUrlOf(adoptedPath) : adoptedPath;
        aud.style.cssText = "width:100%;height:28px";
        doneBox.appendChild(aud);
      }
      sunoScroll.appendChild(doneBox);
    }
  } else if (node.kind === "proc_tts") {
    const wrap = document.createElement("div");
    wrap.style.cssText = "display:flex;flex-direction:column;gap:6px;width:100%";
    const ta = document.createElement("textarea");
    ta.className = "n-text";
    ta.rows = 4;
    ta.placeholder = I18n.t("输入待合成的台词或旁白（为空时读取端口 0 上游文本，支持 @引用）…");
    ta.value = String(node.prompt || "");
    if (typeof mountPromptTextarea === "function") {
      mountPromptTextarea(wrap, ta, node, (v) => {
        node.prompt = v;
        if (typeof scheduleSave === "function") scheduleSave();
      });
    } else {
      ta.oninput = () => {
        node.prompt = ta.value;
        if (typeof scheduleSave === "function") scheduleSave();
      };
      wrap.appendChild(ta);
    }
    const meta = document.createElement("div");
    meta.className = "n-empty";
    meta.style.cssText = "text-align:left;padding:2px 4px;font-size:11px";
    meta.textContent = nsApiSummary(node);
    wrap.appendChild(meta);
    const outPath = (node.output && (node.output.path || node.output.audio)) || "";
    const outTracks = node.output && Array.isArray(node.output.tracks)
      ? node.output.tracks.filter((t) => t && (t.path || t.url))
      : [];
    const outVideo = (node.output && node.output.videoPath) || "";
    if (outVideo) {
      const vid = document.createElement("video");
      vid.controls = true;
      vid.preload = "metadata";
      vid.style.cssText = "width:100%;max-height:160px;border-radius:6px;background:#000";
      vid.src = typeof mediaFileUrlOf === "function" ? mediaFileUrlOf(outVideo) : outVideo;
      wrap.appendChild(vid);
    }
    if (outTracks.length > 1) {
      for (let i = 0; i < outTracks.length; i++) {
        const tk = outTracks[i];
        const tLabel = document.createElement("div");
        tLabel.className = "n-empty";
        tLabel.style.cssText = "text-align:left;padding:2px 4px 0;font-size:10px;opacity:.9";
        tLabel.textContent = [tk.name || ("Track " + (i + 1)), tk.type].filter(Boolean).join(" · ");
        wrap.appendChild(tLabel);
        const srcRaw = tk.path || tk.url;
        const aud = document.createElement("audio");
        aud.controls = true;
        aud.preload = "metadata";
        aud.style.cssText = "width:100%;height:28px";
        aud.src = tk.path && typeof mediaFileUrlOf === "function" ? mediaFileUrlOf(tk.path) : srcRaw;
        wrap.appendChild(aud);
      }
    } else if (outPath && outPath !== outVideo) {
      const aud = document.createElement("audio");
      aud.controls = true;
      aud.preload = "metadata";
      aud.style.cssText = "width:100%;height:30px";
      aud.src = typeof mediaFileUrlOf === "function" ? mediaFileUrlOf(outPath) : outPath;
      wrap.appendChild(aud);
    }
    if (outPath || outVideo || outTracks.length) {
      const infoParts = [];
      if (node.output.taskType) infoParts.push(String(node.output.taskType));
      if (node.output.model) infoParts.push(String(node.output.model));
      if (node.output.voice) infoParts.push(String(node.output.voice));
      if (Number(node.output.bytes) > 0) {
        const kb = Number(node.output.bytes) / 1024;
        infoParts.push(kb >= 1024 ? (kb / 1024).toFixed(2) + " MB" : Math.round(kb) + " KB");
      }
      if (infoParts.length) {
        const infoEl = document.createElement("div");
        infoEl.className = "n-empty";
        infoEl.style.cssText = "text-align:left;padding:0 4px;font-size:10px;opacity:.85";
        infoEl.textContent = infoParts.join(" · ");
        wrap.appendChild(infoEl);
      }
      if (node.output.subtitles) {
        const subDet = document.createElement("details");
        subDet.style.cssText = "font-size:10px;padding:2px 4px;opacity:.9";
        const subSum = document.createElement("summary");
        subSum.style.cursor = "pointer";
        subSum.textContent = I18n.t("字幕时间戳");
        const subPre = document.createElement("pre");
        subPre.style.cssText = "margin:4px 0 0;max-height:110px;overflow:auto;white-space:pre-wrap;word-break:break-all;font-size:10px";
        subPre.textContent = typeof node.output.subtitles === "string"
          ? node.output.subtitles
          : JSON.stringify(node.output.subtitles, null, 2).slice(0, 4000);
        subDet.appendChild(subSum);
        subDet.appendChild(subPre);
        wrap.appendChild(subDet);
      }
      if (node.output.sourceSubtitles) {
        const srcSubDet = document.createElement("details");
        srcSubDet.style.cssText = "font-size:10px;padding:2px 4px;opacity:.9";
        const srcSubSum = document.createElement("summary");
        srcSubSum.style.cursor = "pointer";
        srcSubSum.textContent = I18n.t("源语言字幕");
        const srcSubPre = document.createElement("pre");
        srcSubPre.style.cssText = "margin:4px 0 0;max-height:110px;overflow:auto;white-space:pre-wrap;word-break:break-all;font-size:10px";
        srcSubPre.textContent = typeof node.output.sourceSubtitles === "string"
          ? node.output.sourceSubtitles
          : JSON.stringify(node.output.sourceSubtitles, null, 2).slice(0, 4000);
        srcSubDet.appendChild(srcSubSum);
        srcSubDet.appendChild(srcSubPre);
        wrap.appendChild(srcSubDet);
      }
    }
    if (node.error) {
      const errEl = document.createElement("div");
      errEl.className = "n-err";
      errEl.textContent = String(node.error);
      wrap.appendChild(errEl);
    }
    body.appendChild(wrap);
  } else if (node.kind === "deepseek_tts" || node.kind === "deepseek_asr") {
    /* DeepSeek 云端语音（renderer/app-ds-speech.js）：body = 正文框 / 转写预览 + 摘要行（⚙）
       + 状态行；参数全在 ⚙ 设置窗（音色 / 格式 / 通道 / 去 Markdown / 路径 / 超时）。
       这两颗是纯云端调用，没有后端面板 / 显存探活 / 媒体锁，所以 body 里不挂 panel。 */
    if (node.kind === "deepseek_tts") {
      if (typeof dsTtsAppendBody === "function") dsTtsAppendBody(node, body);
    } else if (typeof dsAsrAppendBody === "function") dsAsrAppendBody(node, body);
  } else if (node.kind === "audio_spectrum") {
    /* MT 音频频谱分析（renderer/app-audioanalysis.js）：body = 一条折叠条（默认收纳 → */
    if (typeof aaAppendBody === "function") aaAppendBody(node, body);
    else if (typeof window !== "undefined" && window.AudioAnalysis)
      window.AudioAnalysis.appendBody(node, body);
    else body.appendChild(document.createTextNode(I18n.t("频谱分析模块未加载（renderer/app-audioanalysis.js）")));
  } else if (node.kind === "breeze_gen") {
    /* 「角色 + 组名」同一行（先定谁的声音，再写要念的文本）；下面才是摘要与文本框 */
    breezePresetPullOnce();
    body.appendChild(breezePickRow(node));
    /* 下拉正下方的参考音试听条（窄，只留播放键 + 波形；没得听就整块不出现） */
    {
      const refWave = breezeRefWaveEl(node);
      if (refWave) body.appendChild(refWave);
    }
    /* 未安装警示条（Breeze TTS 2 插件 id = breeze-tts-local；安装后 S.plugins 缓存刷新自动消失） */
    if (
      !node.useCloudCompute &&
      (typeof appPluginMissing === "function"
        ? appPluginMissing("breeze-tts-local")
        : !appPluginInstalled("breeze-tts-local"))
    ) {
      const warn = document.createElement("div");
      warn.className = "n-empty n-plugin-warn";
      warn.textContent = I18n.t("⚠ Breeze TTS 2 插件未安装：请在「插件 · Breeze TTS 2 本地 TTS」中安装后使用本节点");
      warn.title = I18n.t("插件 · Breeze TTS 2 本地 TTS：设置安装目录 → 安装（需下载 torch / 引擎 / 权重，磁盘留 ≥20GB）");
      body.appendChild(warn);
    }
    /* 音色 / 能力 / 指令 / cfg_scale / seed / 输出格式 / 输出路径 → ⚙ 跳窗；body 留摘要行
       （两个文本框由 appendBreezeGenSummaryBody 末尾挂上：选了角色时只留「输入文本」） */
    appendBreezeGenSummaryBody(node, body, "audio");
    /* 后端面板（◎ 探测 / 状态 / 进度） */
    appendMediaBackendPanel(body, node);
    /* 试听播放条 */
    const prev = document.createElement("div");
    prev.className = "sv-prev mg-prev";
    const aud = wavePreviewCreate("mgaud-" + node.id);
    prev.appendChild(aud);
    const empty = document.createElement("div");
    empty.className = "sv-empty";
    empty.id = "mgempty-" + node.id;
    empty.textContent = I18n.t("文件不存在（生成后将显示于此）");
    prev.appendChild(empty);
    const nameEl = document.createElement("div");
    nameEl.className = "n-text";
    nameEl.id = "mgname-" + node.id;
    nameEl.style.maxHeight = "36px";
    nameEl.style.overflow = "hidden";
    nameEl.style.cursor = "pointer";
    nameEl.title = I18n.t("在文件夹中显示");
    {
      const hint =
        (node.output && (node.output.path || node.output.text)) ||
        mediaGenOutputRaw(node) ||
        "";
      if (hint) nameEl.textContent = fileName(hint);
    }
    prev.appendChild(nameEl);
    body.appendChild(prev);
    /* 状态行：breezeStatus（含本次实际用的参考源）+ 进度标记 */
    if (node.breezeStatus || node.error) {
      const st = document.createElement("div");
      st.className =
        "n-status" +
        (node.running ? " run" : node.error ? " err" : node.ranAt ? " done" : "");
      st.textContent = node.error || node.breezeStatus;
      if (node.refSource) st.title = I18n.t("参考源：") + String(node.refSource);
      body.appendChild(st);
    }
  } else if (node.kind === "video_gen" || node.kind === "infinitetalk_gen" || node.kind === "soulxflashhead_gen") {
    const lc = node.kind === "infinitetalk_gen";
    const sx = node.kind === "soulxflashhead_gen";
    const meta = document.createElement("div");
    meta.className = "n-empty";
    meta.id = "mgmeta-" + node.id;
    meta.textContent = sx
      ? "512×512 · 25fps · " + String(Number(node.steps) || 4) + I18n.t(" 步") + " · " + I18n.t("整段流式")
      : lc
      ? typeof isCustomComfyNode === "function" && isCustomComfyNode(node)
        ? I18n.t("自建") + " · " + ((node.wfMeta && node.wfMeta.title) || String(node.workflowId || "").slice(0, 10))
        : String(node.resolution || "480p") +
          " · " +
          String(Number(node.steps) || 4) +
          I18n.t(" 步") +
          " · " +
          I18n.t("端口 2 接源视频 = V2V")
      : isCustomVideoGen(node)
        ? ((node.wfMeta && node.wfMeta.title) || String(node.workflowId).slice(0, 12)) +
          " · " +
          (node.ratio || "16:9") +
          (node.outputRes && node.outputRes !== "auto" ? " · " + node.outputRes : "")
        : (node.videoMode || "fl2va").toUpperCase() +
          " · " +
          (node.ratio || "16:9") +
          (node.outputRes && node.outputRes !== "auto" ? " · " + node.outputRes : "") +
          (typeof videoGenChainTag === "function" && videoGenChainTag(node)
            ? " · " + videoGenChainTag(node)
            : "");
    if (sx) meta.title = I18n.t("人物图（端口 0）+ 语音（端口 1）→ 512×512@25fps 口型同步 mp4；整段音频一次流式跑完");
    else if (lc) meta.title = I18n.t("人物图（端口 0）+ 语音（端口 1）→ 口型同步 mp4；长音频由宿主自动分段续写");
    else if (isCustomVideoGen(node)) meta.title = I18n.t("自定义 / 社区 ComfyUI 工作流：点 ⚙ 在设置窗口里切换工作流与调节参数");
    body.appendChild(meta);
    appendMediaGenSummaryBody(node, body, "video");
    if (
      node.kind === "video_gen" ||
      (lc && !(typeof isCustomComfyNode === "function" && isCustomComfyNode(node)))
    ) {
      const f3 = document.createElement("div");
      f3.className = "n-field n-prompt";
      const hdr = document.createElement("div");
      hdr.className = "n-prompt-hdr";
      const lab = document.createElement("span");
      lab.className = "n-prompt-lab";
      lab.textContent = I18n.t(
        lc
          ? "提示词 Prompt（@ 引用输入节点 · 优先于端口 3）"
          : "提示词 Prompt（@ 引用输入节点 · 不接端口 P 时直用）",
      );
      hdr.appendChild(lab);
      f3.appendChild(hdr);
      const ta = document.createElement("textarea");
      ta.className = "n-text";
      ta.spellcheck = false;
      ta.placeholder = I18n.t(
        lc
          ? "描述人物表情、神态、动作与镜头氛围… 输入 @ 引用输入节点"
          : "描述视频画面、运镜、动作与音效… 输入 @ 引用图像/视频/音频/文本",
      );
      ta.value = String(node.prompt || "");
      ta.addEventListener("keydown", (ev) => {
        if (refKey(ta, ev, node)) return;
      });
      ta.addEventListener("click", () => {
        if (S.refMenu) refTick(ta, node);
      });
      ta.addEventListener("blur", () =>
        setTimeout(() => {
          closeRefMenu();
        }, 150),
      );
      mountPromptTextarea(f3, ta, node, (v) => {
        node.prompt = v;
      });
      body.appendChild(f3);
    }
    appendMediaBackendPanel(body, node);
    const prev = document.createElement("div");
    prev.className = "sv-prev mg-prev";
    /* 视频预览：先给首帧静图，点一下才在原地换成池化播放器并自动播放
       （renderer/app-mediaview.js 的 mediaViewPoster）；生成完成后 fillPreviews
       就地更新这一块（mediaViewPosterSet）。 */
    mediaViewPoster(prev, { id: "mgvid-" + node.id });
    const empty = document.createElement("div");
    empty.className = "sv-empty";
    empty.id = "mgempty-" + node.id;
    empty.textContent = I18n.t("文件不存在（生成后将显示于此）");
    prev.appendChild(empty);
    const nameEl = document.createElement("div");
    nameEl.className = "n-text";
    nameEl.id = "mgname-" + node.id;
    nameEl.style.maxHeight = "36px";
    nameEl.style.overflow = "hidden";
    nameEl.style.cursor = "pointer";
    nameEl.title = I18n.t("在文件夹中显示");
    {
      const hint =
        (node.output && (node.output.path || node.output.text)) ||
        mediaGenOutputRaw(node) ||
        "";
      if (hint) nameEl.textContent = fileName(hint);
    }
    prev.appendChild(nameEl);
    body.appendChild(prev);
    if (node.error) {
      const st = document.createElement("div");
      st.className = "n-status err";
      st.textContent = node.error;
      body.appendChild(st);
    }
  } else if (isVideoPostKind(node)) {
    /* 视频超分 / 补帧（拆出生成链的独立后处理）：
       参数摘要（走 registerNodeSettingsForm 的 summary）+ 输出路径行 + 后端面板
       + 视频预览 + 状态行，布局与 video_gen 一致。 */
    appendNodeSettingsSummary(node, body, {
      text: nodeSettingsSummaryText(node),
    });
    appendNodeSettingsSummary(node, body, {
      slots: [
        {
          id: "mgpath-" + node.id,
          label: I18n.t("输出"),
          value:
            mediaGenOutputRaw(node) ||
            String(node.outputPath || "").trim() ||
            /* 托管口径（输出接保存节点、节点自己没配路径）：别显示「（未设置）」 */
            (typeof mediaGenManagedHint === "function" ? mediaGenManagedHint(node) : "") ||
            I18n.t("（未设置）"),
        },
      ],
      gear: false,
      cls: "mg-sum mg-sum-path",
      actions: mediaGenPathActionButtons(node, "video"),
    });
    appendMediaBackendPanel(body, node);
    const prev = document.createElement("div");
    prev.className = "sv-prev mg-prev";
    /* 视频预览：首帧静图 → 点一下原地换池化播放器（renderer/app-mediaview.js） */
    mediaViewPoster(prev, { id: "mgvid-" + node.id });
    const empty = document.createElement("div");
    empty.className = "sv-empty";
    empty.id = "mgempty-" + node.id;
    empty.textContent = I18n.t("文件不存在（生成后将显示于此）");
    prev.appendChild(empty);
    const nameEl = document.createElement("div");
    nameEl.className = "n-text";
    nameEl.id = "mgname-" + node.id;
    nameEl.style.maxHeight = "36px";
    nameEl.style.overflow = "hidden";
    nameEl.style.cursor = "pointer";
    nameEl.title = I18n.t("在文件夹中显示");
    {
      const hint =
        (node.output && (node.output.path || node.output.text)) ||
        mediaGenOutputRaw(node) ||
        "";
      if (hint) nameEl.textContent = fileName(hint);
    }
    prev.appendChild(nameEl);
    body.appendChild(prev);
    const st = document.createElement("div");
    st.className =
      "n-status" +
      (node.running ? " run" : node.error ? " err" : node.ranAt ? " done" : "");
    st.textContent =
      node.error ||
      node.videoStatus ||
      (node.kind === "video_upscale"
        ? I18n.t("源视频 → Real-ESRGAN 超分（x2 / x4）→ 缩放到输出长边")
        : I18n.t("源视频 → 逐帧流式 RIFE 补帧（fps 按倍数重算）"));
    body.appendChild(st);
  } else if (node.kind === "remotion") {
    /* 未安装插件警示条（安装后 S.plugins 缓存刷新，重渲染自动消失） */
    if (
      typeof appPluginMissing === "function"
        ? appPluginMissing("remotion")
        : !appPluginInstalled("remotion")
    ) {
      const warn = document.createElement("div");
      warn.className = "n-empty n-plugin-warn";
      warn.textContent = I18n.t("⚠ Remotion 插件未安装：请在「插件」中安装后使用本节点");
      warn.title = I18n.t("插件 · Remotion 动效视频：设置安装目录 → 安装（npm install）");
      body.appendChild(warn);
    }
    /* 功能说明（node.text）：这个 remotion 节点干什么，只给人看 —— 构建 Agent 与运行期
       都不读它（构建需求在「构建」弹窗里填，另存 node.remotionBuildNote）。
       框身与文本处理节点同一套（镜像高亮 / 固定占高），但**不接 @ 引用**（本轮口径：两处都不支持）。 */
    {
      const row = document.createElement("div");
      row.className = "n-proc-row";
      /* 描述框固定占高（约 4 行）：节点体是 flex 列，meta / 状态 / 预览都在抢高度，
         不给它固定高就会被压成一条细缝（实测只剩 11px，等于没有描述框）。 */
      row.style.flex = "0 0 auto";
      row.style.height = "104px";
      const col = document.createElement("div");
      col.className = "n-proc-left";
      const f = document.createElement("label");
      f.className = "n-field n-prompt";
      const hdr = document.createElement("div");
      hdr.className = "n-prompt-hdr";
      const lab = document.createElement("span");
      lab.className = "n-prompt-lab";
      lab.textContent = I18n.t("功能说明（只描述这个节点做什么 · 构建不读它）");
      hdr.appendChild(lab);
      f.appendChild(hdr);
      const ta = document.createElement("textarea");
      ta.className = "n-text";
      ta.spellcheck = false;
      ta.placeholder = I18n.t(
        "这个节点是干什么的：给谁看、什么场景复用…（只作说明；要构建请点下方「构建」，在弹窗里写构建需求）",
      );
      ta.value = String(node.text || "");
      const persist = (v) => {
        node.text = v;
        scheduleSave();
      };
      mountPromptTextarea(f, ta, node, persist, { refs: false });
      col.appendChild(f);
      row.appendChild(col);
      body.appendChild(row);
    }
    /* 分辨率 / fps / 时长 → ⚙ 跳窗；这一行 meta 就是设置摘要本身，id 沿用 mgmeta-
       （老代码按这个 id 就地改写文本，syncNodeSettingsValue 认它） */
    appendNodeSettingsSummary(node, body, {
      id: "mgmeta-" + node.id,
      text: remotionMetaText(node),
    });
    /* 固化状态 + 构建入口（节点卡片上就能开构建弹窗，不必开设置窗）：
       点「构建」先弹窗填构建需求（弹窗里有「忽略现有源码，从头重建」，默认不勾 = 迭代）；
       固化后 ▶ 只渲染固化的工程，一个模型都不调。 */
    {
      const project = remotionProjectOf(node);
      const row = document.createElement("div");
      row.className = "n-proc-row";
      row.style.flex = "0 0 auto";
      row.style.alignItems = "center";
      row.style.gap = "8px";
      const badge = document.createElement("span");
      badge.className = "sv-note";
      badge.style.flex = "1";
      badge.textContent = project.hasSource
        ? I18n.t("已固化：") +
          Object.keys(project.files).length +
          I18n.t(" 个文件 · ") +
          project.contract.length +
          I18n.t(" 颗端子 · 运行只走脚本渲染")
        : I18n.t("未固化：点「构建」写出工程并固化成脚本后才能按脚本运行");
      if (project.hasSource && node.remotionBuiltAt) {
        try {
          badge.title =
            I18n.t("固化于 ") + new Date(Number(node.remotionBuiltAt)).toLocaleString();
        } catch {}
      }
      row.appendChild(badge);
      const b = document.createElement("button");
      b.className = "btn";
      b.type = "button";
      b.textContent = I18n.t("构建");
      b.title = I18n.t("打开构建弹窗，填写构建需求 → Agent 写 Remotion 工程并短试渲染验证 → 固化成脚本");
      b.addEventListener("mousedown", (ev) => ev.stopPropagation());
      b.addEventListener("click", async (ev) => {
        ev.stopPropagation();
        if (typeof remotionOpenBuildDialog === "function")
          await remotionOpenBuildDialog(node);
      });
      row.appendChild(b);
      body.appendChild(row);
    }
    /* 输出由下游「保存」节点负责（渲染产物在主进程插件安装目录 out/） */
    const outHint = document.createElement("div");
    outHint.className = "sv-note";
    outHint.textContent = I18n.t("视频输出由下游「保存」节点保存（渲染产物在插件安装目录 out/）");
    body.appendChild(outHint);
    const st = document.createElement("div");
    st.className =
      "n-status" +
      (node.running ? " run" : node.error ? " err" : node.ranAt ? " done" : "");
    st.textContent =
      node.error ||
      node.remotionStatus ||
      (node.running
        ? node.remotionPct > 0
          ? I18n.t("渲染中 ") + Math.round(node.remotionPct) + "%"
          : I18n.t("处理中…")
        : remotionProjectOf(node).hasSource
          ? I18n.t("已固化 → 脚本渲染 mp4")
          : I18n.t("未固化：先点「构建」写出工程 → 之后按脚本渲染 mp4"));
    body.appendChild(st);
    const prev = document.createElement("div");
    prev.className = "sv-prev mg-prev";
    /* 视频预览：首帧静图 → 点一下原地换池化播放器（renderer/app-mediaview.js） */
    mediaViewPoster(prev, { id: "mgvid-" + node.id });
    const empty = document.createElement("div");
    empty.className = "sv-empty";
    empty.id = "mgempty-" + node.id;
    empty.textContent = I18n.t("文件不存在（生成后将显示于此）");
    prev.appendChild(empty);
    const nameEl = document.createElement("div");
    nameEl.className = "n-text";
    nameEl.id = "mgname-" + node.id;
    nameEl.style.maxHeight = "36px";
    nameEl.style.overflow = "hidden";
    nameEl.style.cursor = "pointer";
    nameEl.title = I18n.t("在文件夹中显示");
    {
      const hint =
        (node.output && (node.output.path || node.output.text)) ||
        mediaGenOutputRaw(node) ||
        "";
      if (hint) nameEl.textContent = fileName(hint);
    }
    prev.appendChild(nameEl);
    body.appendChild(prev);
  } else if (node.kind === "net_recv") {
    buildNetRecvBody(body, node);
  } else if (node.kind === "net_send") {
    buildNetSendBody(body, node);
  } else if (node.kind === "control") {
    const targets = controlTargets(node);
    const st = document.createElement("div");
    const act = node.ctrlAction === "clear" ? "clear" : "run";
    const fillOn = act === "run" && !!node.ctrlFillOnly;
    st.className = "n-status" + (targets.length ? " done" : "");
    st.textContent = targets.length
      ? I18n.t("已连接 ") +
        targets.length +
        I18n.t(" 个节点") +
        " · " +
        I18n.t(act === "clear" ? "清空" : "执行") +
        (fillOn ? " · " + I18n.t("补缺") : "")
      : I18n.t("未连接任何节点");
    body.appendChild(st);
    if (targets.length) {
      const list = document.createElement("div");
      list.className = "ctrl-targets";
      for (const t of targets) {
        const row = document.createElement("div");
        row.className = "ctrl-target";
        const tag = document.createElement("span");
        tag.className = "side-tag";
        tag.textContent = I18n.t(KIND_TAGS[t.kind] || t.kind);
        const nm = document.createElement("span");
        nm.className = "t";
        nm.textContent = t.title || I18n.t("（未命名）");
        row.appendChild(tag);
        row.appendChild(nm);
        list.appendChild(row);
      }
      body.appendChild(list);
    }
  } else if (isSaveNode(node)) {
    const media = savePreviewMedia(node);
    /* 文件名直接在卡片上改（不必开 ⚙）；路径 / 自动保存仍在 ⚙ 里，浏览 / 位置 / 打开留在摘要行右边 */
    body.appendChild(saveNameFieldRow(node));
    appendNodeSettingsSummary(node, body, {
      actions: savePathActionButtons(node),
    });
    /* 图像保存且改过输出设定：在摘要下补一行实际落盘路径（后缀可能已被格式换掉） */
    if (media === "image" && typeof imageOutActive === "function" && imageOutActive(node)) {
      const note = document.createElement("div");
      note.className = "sv-note";
      note.textContent = saveImageOutLine(node);
      note.title = note.textContent;
      body.appendChild(note);
    }
    const prev = document.createElement("div");
    prev.className = "sv-prev";
    if (!saveMediaCertain(node) && !node.savedPath) {
      const e = document.createElement("div");
      e.className = "sv-empty";
      e.id = "svempty-" + node.id;
      e.textContent = I18n.t("尚未连接输入（接入后将按类型自动决定文件格式）");
      prev.appendChild(e);
    } else if (media === "midi") {
      const dm = document.createElement("button");
      dm.type = "button";
      dm.className = "sv-pdf" + (node.savedPath ? "" : " is-empty");
      dm.id = "svmidi-" + node.id;
      const ico = document.createElement("span");
      ico.className = "sv-pdf-ico";
      ico.innerHTML = (typeof MTKindIcons !== "undefined" && MTKindIcons && MTKindIcons.SVG && MTKindIcons.SVG.audio_to_midi) || "";
      const cap = document.createElement("span");
      cap.className = "sv-pdf-name";
      cap.id = "svmidiname-" + node.id;
      const shown = node.savedPath ? fileName(node.savedPath) : (savePathDisplay(node) ? fileName(savePathDisplay(node)) : I18n.t("待保存 MIDI（.mid）"));
      cap.textContent = shown;
      dm.title = node.savedPath
        ? I18n.t("点击打开 MIDI 文件：") + node.savedPath
        : I18n.t("还没有保存 MIDI——点节点上的 ▶ 保存");
      dm.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (!node.savedPath) {
          toast(I18n.t("还没有保存 MIDI——点节点上的 ▶ 保存"), "warn");
          return;
        }
        if (window.api && window.api.shellOpenPath) window.api.shellOpenPath(String(node.savedPath));
      });
      dm.appendChild(ico);
      dm.appendChild(cap);
      prev.appendChild(dm);
    } else if (media === "text") {
      const pre = document.createElement("pre");
      pre.id = "svpre-" + node.id;
      pre.textContent = I18n.t("尚未保存");
      pre.className = "yaml-openable";
      pre.title = I18n.t("点击用阅读器打开（Markdown / YAML · 可编辑保存）");
      pre.addEventListener("click", async (ev) => {
        ev.stopPropagation();
        const paths = await resolveSavePreviewPaths(node);
        const target =
          paths[0] ||
          (node.savedPath
            ? resolveOpenableFilePath(node.savedPath)
            : "") ||
          resolveOpenableFilePath(node.savePath);
        if (!target) {
          toast(I18n.t("文件不存在或无法预览"), "warn");
          return;
        }
        openTextViewer(target);
      });
      prev.appendChild(pre);
    } else if (media === "pdf") {
      /* PDF：卡片里放不下整页，整块 body 是一枚「预览该 PDF」的大按钮—— */
      const dm = document.createElement("button");
      dm.type = "button";
      dm.className = "sv-pdf" + (node.savedPath ? "" : " is-empty");
      dm.id = "svpdf-" + node.id;
      const ico = document.createElement("span");
      ico.className = "sv-pdf-ico";
      ico.innerHTML = PDF_LOGO_SVG;
      const cap = document.createElement("span");
      cap.className = "sv-pdf-name";
      cap.textContent = savePdfNameText(node);
      dm.title = node.savedPath
        ? I18n.t("点击在应用内预览：") + node.savedPath
        : I18n.t("还没有生成 PDF——点节点上的 ▶ 生成");
      dm.addEventListener("click", async (ev) => {
        ev.stopPropagation();
        await openPdfSaveTarget(node);
      });
      dm.appendChild(ico);
      dm.appendChild(cap);
      prev.appendChild(dm);
    } else if (media === "audio") {
      const aud = wavePreviewCreate("svaud-" + node.id);
      if (node.savedPath) aud.dataset.path = node.savedPath;
      prev.appendChild(aud);
      if (!node.savedPath) {
        const e = document.createElement("div");
        e.className = "sv-empty";
        e.id = "svempty-" + node.id;
        e.textContent = I18n.t("尚未保存（指定路径后点击 ▶，预览显示音频）");
        prev.appendChild(e);
      }
    } else if (media === "video") {
      /* 视频预览：首帧静图 → 点一下原地换池化播放器（renderer/app-mediaview.js） */
      mediaViewPoster(prev, {
        id: "svvid-" + node.id,
        path: node.savedPath || "",
        bust: node.savedAt || 0,
      });
      if (!node.savedPath) {
        const e = document.createElement("div");
        e.className = "sv-empty";
        e.id = "svempty-" + node.id;
        e.textContent = I18n.t("尚未保存（指定路径后点击 ▶，预览显示视频）");
        prev.appendChild(e);
      }
    } else {
      if (isBatch(node) && node.savedPaths && node.savedPaths.length) {
        const thumbs = document.createElement("div");
        thumbs.className = "sv-thumbs";
        thumbs.id = "svthumbs-" + node.id;
        node.savedPaths.slice(0, 6).forEach((p, i) => {
          const img = document.createElement("img");
          img.className = "sv-thumb";
          img.dataset.idx = String(i);
          img.dataset.path = p;
          img.alt = fileName(p);
          img.title = p;
          bindImagePreview(img, p, fileName(p));
          bindImgSaveAs(img);
          thumbs.appendChild(img);
        });
        prev.appendChild(thumbs);
        if (node.savedPaths.length > 6) {
          const note = document.createElement("div");
          note.className = "sv-note";
          note.textContent = I18n.t("… 共 ") + node.savedPaths.length + I18n.t(" 个文件");
          prev.appendChild(note);
        }
      } else {
        const img = document.createElement("img");
        img.id = "svimg-" + node.id;
        img.style.display = "none";
        if (node.savedPath) {
          img.dataset.path = node.savedPath;
          bindImagePreview(img, node.savedPath, fileName(node.savedPath));
          bindImgSaveAs(img);
        }
        prev.appendChild(img);
        if (!node.savedPath) {
          const e = document.createElement("div");
          e.className = "sv-empty";
          e.id = "svempty-" + node.id;
          e.textContent = I18n.t("尚未保存（指定路径后点击 ▶，预览显示所保存的图像）");
          prev.appendChild(e);
        }
      }
    }
    body.appendChild(prev);
  } else if (node.kind === "execute") {
    /* 执行节点：整节点本身即大号可点击实体按钮，Body 正中居中显示图标徽章 + 标题 + 简要描述 */
    const p = String(node.execPath || "").trim();
    const bound = !!p;
    body.classList.add(bound ? "exec-bound" : "exec-unbound");

    const surface = document.createElement("div");
    surface.className = "btn-node-surface exec-btn-surface";
    surface.setAttribute("role", "button");
    surface.setAttribute("tabindex", "0");

    const ic = document.createElement("div");
    ic.className = "btn-node-icon exec-body-icon" + (node.running ? " running" : "");
    ic.innerHTML = execIconSvg(execIconKeyOf(node));
    surface.appendChild(ic);

    const baseName =
      p && typeof fileName === "function"
        ? fileName(p)
        : p.split(/[\\/]/).pop() || "";
    const titleEl = document.createElement("div");
    titleEl.className = "btn-node-title";
    titleEl.textContent =
      String(node.title || "").trim() || (bound ? baseName : I18n.t("执行"));
    surface.appendChild(titleEl);

    const customDesc = String(node.desc || "").trim();
    const descEl = document.createElement("div");
    descEl.className =
      "btn-node-desc n-status" +
      (node.running ? " run" : node.error ? " err" : node.execStatus ? " done" : "");
    if (!bound) {
      descEl.textContent = customDesc || I18n.t("点击绑定可执行文件");
    } else if (node.running) {
      descEl.textContent = node.execStatus || I18n.t("正在启动…");
    } else if (node.error) {
      descEl.textContent = node.execStatus || String(node.error);
    } else if (customDesc) {
      descEl.textContent = customDesc;
    } else if (node.execStatus) {
      descEl.textContent = node.execStatus;
    } else {
      descEl.textContent = baseName || I18n.t("点击一键启动");
    }
    if (node.error) descEl.title = String(node.error);
    surface.appendChild(descEl);

    const statusTip = node.execStatus || (node.error ? String(node.error) : "");
    surface.title = !bound
      ? I18n.t("点击绑定可执行文件")
      : (p ? I18n.t("执行：") + p + "\n" : "") +
        (statusTip ? statusTip + "\n" : "") +
        (node.running
          ? I18n.t("正在启动…（按钮可继续点，启动过程不会中断）")
          : I18n.t("点击一键启动"));
    surface.setAttribute("aria-label", surface.title);

    const triggerExec = (ev) => {
      if (ev && (ev.ctrlKey || ev.metaKey || ev.shiftKey)) return;
      if (
        typeof S !== "undefined" &&
        S &&
        Date.now() - (Number(S._lastNodeDragMovedAt) || 0) <= 250
      ) {
        return;
      }
      if (ev && ev.stopPropagation) ev.stopPropagation();
      if (ev && ev.preventDefault) ev.preventDefault();
      if (!bound) {
        pickExecForNode(node);
        return;
      }
      runExecuteNode(node);
    };
    surface.onclick = triggerExec;
    surface.onkeydown = (ev) => {
      if (ev && (ev.key === "Enter" || ev.key === " ")) triggerExec(ev);
    };

    try {
      const host = body.closest ? body.closest(".wf-node") : body.parentNode;
      if (host && host.classList && typeof host.classList.toggle === "function") {
        host.classList.toggle("is-btn-unbound", !bound);
        host.classList.toggle("is-btn-running", !!node.running);
        host.classList.toggle("is-btn-error", !!node.error);
      }
    } catch (_) {}

    body.appendChild(surface);
  } else if (typeof isPluginKind === "function" && isPluginKind(node)) {
    buildPluginNodeBody(node, body);
  }
}

/* 用户自建插件节点（声明式定义，见 renderer/app-nodeplugins.js）的 body：
   插件名 + 出端口内容 + 状态行。参数与模型在 ⚙ 跳窗里（表单由插件模块按清单注册）。 */
function buildPluginNodeBody(node, body) {
  const d = typeof pluginNodeDef === "function" ? pluginNodeDef(node) : null;
  if (!d) {
    const st = document.createElement("div");
    st.className = "n-status err";
    st.textContent = I18n.t("插件未启用（节点定义不可用 · 可去「插件」里修复或启用）");
    body.appendChild(st);
    return;
  }
  const plug = document.createElement("div");
  plug.className = "n-empty";
  plug.textContent = "🔌 " + (pluginLabelOf(d.pluginTitle) || d.pluginId || "");
  body.appendChild(plug);
  if (pluginLabelOf(d.desc)) {
    const note = document.createElement("div");
    note.className = "n-empty plugin-node-note";
    note.textContent = pluginLabelOf(d.desc);
    body.appendChild(note);
  }
  const paths = node.outputPaths && typeof node.outputPaths === "object" ? node.outputPaths : {};
  let shown = 0;
  for (const o of d.outputs || []) {
    const v = paths[o.id] == null ? "" : String(paths[o.id]);
    if (!v) continue;
    if (o.kind === "image") {
      const wrap = document.createElement("div");
      wrap.className = "n-img";
      const img = document.createElement("img");
      img.src = thumbUrlWithBust(v, node.ranAt || 0);
      if (typeof bindImagePreview === "function") bindImagePreview(img, v, node.title || o.id);
      wrap.appendChild(img);
      body.appendChild(wrap);
      shown++;
    } else {
      const ta = document.createElement("textarea");
      ta.className = "n-text";
      ta.readOnly = true;
      ta.value = v.length > 2000 ? v.slice(0, 2000) + " …" : v;
      body.appendChild(ta);
      shown++;
    }
  }
  if (!shown) {
    const empty = document.createElement("div");
    empty.className = "n-empty";
    empty.textContent = I18n.t("（点 ▶ 运行本插件节点）");
    body.appendChild(empty);
  }
  const st = document.createElement("div");
  st.className =
    "n-status" + (node.running ? " run" : node.error ? " err" : node.ranAt ? " done" : "");
  st.textContent = node.error || node.pluginStatus || I18n.t("由插件提供 · 点 ▶ 运行");
  if (node.error) st.title = node.error;
  body.appendChild(st);
}

function fillImageArea(node, wrap) {
  wrap.innerHTML = "";
  if (node.imageAsset) {
    const img = document.createElement("img");
    img.src = thumbUrlWithBust(node.imageAsset);
    img.alt = singleImageTitle(node) || I18n.t("输入图像");
    img.onerror = () => {
      wrap.innerHTML = "";
      const g = document.createElement("div");
      g.className = "img-ghost";
      g.textContent = I18n.t("文件不存在或无法预览");
      wrap.appendChild(g);
    };
    bindImagePreview(img, node.imageAsset, singleImageTitle(node));
    bindImgSaveAs(img);
    wrap.appendChild(img);
    const meta = makeImageMetaEl(node.imageAsset);
    if (node.sourceName) {
      meta.textContent =
        I18n.t("标题：") + node.sourceName + (meta.textContent ? " · " + meta.textContent : "");
    }
    wrap.appendChild(meta);
  } else {
    const g = document.createElement("div");
    g.className = "img-ghost";
    g.textContent = I18n.t("点击选择图像\n或拖拽文件到此节点");
    g.style.whiteSpace = "pre-line";
    wrap.appendChild(g);
  }
}

/* 图像像素尺寸 + 文件大小（缓存；用于评估视觉输入 token） */
/* image meta cache moved to renderer/app-canvas-meta.js */
function fileUrlWithBust(p, bust) {
  if (!p) return "";
  const u = window.api.toFileUrl(p);
  const t = bust != null && bust !== "" ? bust : Date.now();
  return u + (u.indexOf("?") >= 0 ? "&" : "?") + "t=" + encodeURIComponent(String(t));
}

/* 预览画质档位（设置 · 画布预览 的「预览画质」三档，值 = 长边像素）： */
const PREVIEW_EDGE_STEPS = { low: 192, mid: 320, high: 640 };
const PREVIEW_EDGE_DEFAULT = PREVIEW_EDGE_STEPS.mid;
/* 小图档（固定值，不跟设置档位走）：卡片行里 30–52px 的缩略 */
const PREVIEW_EDGE_THUMB = 128;
function previewEdge() {
  let q = "";
  try {
    q = String(
      (typeof S !== "undefined" && S.config && S.config.previewQuality) || "",
    );
  } catch (_) {
    q = "";
  }
  return PREVIEW_EDGE_STEPS[q] || PREVIEW_EDGE_DEFAULT;
}

/* 预览位取图：走主进程的缩略图协议（assets-store.js 的 registerThumbProtocol）， */
/* 同路径的稳定防缓存串（不再用 Date.now()）： */
const thumbBustByPath = new Map(); /* path -> 串 */
let thumbBustSeq = 0;
function thumbBustOf(p) {
  const key = String(p || "");
  const hit = thumbBustByPath.get(key);
  if (hit) return hit;
  const v = "p" + (thumbBustSeq += 1).toString(36);
  thumbBustByPath.set(key, v);
  /* 长会话里路径会一直涨：超上限就淘汰最早的一条（只是换串，不影响正确性） */
  if (thumbBustByPath.size > 2000) thumbBustByPath.delete(thumbBustByPath.keys().next().value);
  return v;
}
function thumbUrlWithBust(p, bust, edge) {
  if (!p) return "";
  const t = bust != null && bust !== "" ? bust : thumbBustOf(p);
  /* 逐段编码（不把 "/" 编成 %2F：标准协议里那个编码会被 URL 归一化当成非法路径） */
  const segs = String(p)
    .replace(/\\/g, "/")
    .split("/")
    .filter((s) => s !== "")
    .map((s) => encodeURIComponent(s))
    .join("/");
  return (
    "mtnode-thumb://img/" +
    segs +
    "?e=" +
    (Number(edge) > 0 ? Math.round(Number(edge)) : previewEdge()) +
    "&t=" +
    encodeURIComponent(String(t))
  );
}

/* 预览位 <img> 的统一赋值（本次 bug 的修法）： */
/* 简略模式的「选中放行」判据：预览元素所在的节点在当前选中集（S.selSet 多选 / S.sel 主选中，
   两者都认 —— 与 nodeSelState 同口径）里时才允许真的取图。简略档的口径从「一只都不取」变成
   「只取选中那几颗」（见 leanCanvasSyncFocus）：纹理数因此有上限，其余一律留占位。 */
function thumbLeanFocusAllowed(img) {
  if (typeof leanCanvasOn !== "function" || !leanCanvasOn()) return true;
  /* 简略档只压画布舞台（#stage）里的预览。素材库 / 素材节点设置框的行内缩略图、 */
  if (!img || typeof img.closest !== "function" || !img.closest("#stage")) return true;
  const host =
    img && typeof img.closest === "function" ? img.closest(".wf-node") : null;
  const nid = (host && host.dataset && host.dataset.nid) || "";
  if (!nid || typeof S === "undefined" || !S) return false;
  if (S.selSet && typeof S.selSet.has === "function" && S.selSet.has(nid))
    return true;
  return S.sel === nid;
}

function setThumbPreviewSrc(img, path, bust, edge) {
  if (!img || !path) return img;
  /* 简略模式：连字节都不取（img 留空框，退出简略整幅重建时再正常取图）；
     例外是「选中放行」—— 点中的那颗节点按正常路径取图，撤选后再降级回占位。 */
  if (typeof leanCanvasOn === "function" && leanCanvasOn() && !thumbLeanFocusAllowed(img)) {
    if (img.getAttribute("src")) img.removeAttribute("src");
    img.__thumbPath = "";
    /* 撤选后连「钉住」记号一起撤：否则简略档的预览卸载会继续把它当选中那颗留着 */
    img.__plKeep = false;
    return img;
  }
  /* bust 不给时用「同路径稳定串」（见 thumbBustOf）：退回原图那条路也用同一个串，
     免得退回时再变一次 URL、多解码一次。 */
  const t = bust != null && bust !== "" ? bust : thumbBustOf(path);
  const e = Number(edge) > 0 ? Math.round(Number(edge)) : previewEdge();
  const url = thumbUrlWithBust(path, t, e);
  if (
    img.__thumbPath === path &&
    img.__thumbEdge === e &&
    img.getAttribute("src") === url
  )
    return img;
  img.__thumbPath = path;
  img.__thumbEdge = e;
  img.__thumbBust = String(t);
  img.__thumbFallback = false;
  img.onerror = () => {
    if (img.__thumbFallback) return;
    img.__thumbFallback = true;
    try {
      img.src = fileUrlWithBust(path, t);
    } catch (_) {}
  };
  try {
    img.decoding = "async";
  } catch (_) {}
  img.src = url;
  return img;
}

/* ── 简略模式的「聚焦复原 / 失焦降级」 */
function leanCanvasSyncFocus() {
  if (typeof leanCanvasOn !== "function" || !leanCanvasOn()) return 0;
  const set = (typeof S !== "undefined" && S && S.selSet) || null;
  const main = (typeof S !== "undefined" && S && S.sel) || "";
  const focused = (nid) =>
    !!nid &&
    ((set && typeof set.has === "function" && set.has(nid)) || main === nid);
  const root = $("#stage") || document;
  if (!root || !root.querySelectorAll) return 0;
  let n = 0;
  /* 一次查全（每颗节点各查两遍在拖拽那几拍里不划算），再用 closest 找回宿主节点 */
  for (const el of root.querySelectorAll("img[data-path], video")) {
    const host = el.closest ? el.closest(".wf-node") : null;
    const on = focused((host && host.dataset && host.dataset.nid) || "");
    if (String(el.tagName || "").toUpperCase() === "VIDEO") {
      /* 选中节点里的视频不动（简略档本来就没给它取过字节）；其余摘 src 再 load 一次 */
      if (on || !el.getAttribute("src")) continue;
      el.removeAttribute("src");
      try {
        /* 视频摘 src 之后必须 load 一次，解码器与已解出的帧才会真的放手 */
        if (typeof el.load === "function") el.load();
      } catch (_) {}
      n += 1;
      continue;
    }
    const p = el.dataset.path;
    if (!p) continue;
    if (on) {
      /* 选中节点：补回 src（元素已经带着同一 URL 时 setThumbPreviewSrc 自己会早退），
         并钉住它 —— 简略档的预览卸载（app-preview-lazy.js）认这条记号才不摘。 */
      el.__plKeep = true;
      setThumbPreviewSrc(
        el,
        p,
        el.__thumbBust || undefined,
        Number(el.__thumbEdge) > 0 ? Number(el.__thumbEdge) : undefined,
      );
      n += 1;
    } else if (el.getAttribute("src") || el.__plKeep) {
      el.__plKeep = false;
      el.removeAttribute("src");
      el.__thumbPath = "";
      n += 1;
    }
  }
  return n;
}

/* 任意图片来源 → 预览位地址（**唯一**一处的口径：素材库行内缩略、应用网格封面共用）： */
function previewLocalPathOf(src) {
  const s = String(src || "").trim();
  if (!s) return "";
  if (/^(data|blob|https?|mtnode-thumb|app):/i.test(s)) return "";
  if (/^file:/i.test(s)) {
    let p = s.replace(/^file:\/{2,}/i, "");
    try {
      p = decodeURIComponent(p);
    } catch (_) {}
    /* Windows 下 file:///C:/x.png → C:/x.png（去掉开头那一刀） */
    if (/^\/[a-zA-Z]:[\\/]/.test(p)) p = p.slice(1);
    /* UNC（file://主机/共享/…）表达不成缩略图协议的路径：按「不是本机可缩略的路径」处理，
       调用方原样用 file:// 地址，功能不缺 */
    return /^[a-zA-Z]:[\\/]/.test(p) || p.charAt(0) === "/" ? p : "";
  }
  if (/^[a-zA-Z]:[\\/]/.test(s) || s.charAt(0) === "/") return s;
  return "";
}
function previewSrcFor(src, edge, bust) {
  const s = String(src || "");
  const local = previewLocalPathOf(s);
  if (!local) return s;
  try {
    if (typeof thumbUrlWithBust === "function") return thumbUrlWithBust(local, bust, edge);
    return window.api.toFileUrl(local);
  } catch (_) {
    return s;
  }
}

/* ═══════════ 保存节点「文本」预览的三道闸（体积 / 二进制 / 截断） */
const SAVE_PREVIEW_HARD_BYTES = 4 * 1024 * 1024;
/* 贴进 DOM 的字符上限：卡片预览只是「瞄一眼」，全文点击后用阅读器打开。
   2 万字（≈几百行）已远超卡片可见范围，同时把单次文本排版的成本按在毫秒级。 */
const SAVE_PREVIEW_MAX_CHARS = 20000;
/* 文本预览缓存：key = 路径|体积|修改时间（fileReadText 是一次读整份文件，
   重绘频繁时不能每帧都经 IPC 再读一遍）。只留少量条目。 */
const savePreviewTextCache = new Map();

/* 体积文案（humanBytes 在 app.js，先加载；独立加载本文件时用本地口径兜底） */
function savePreviewSizeLabel(bytes) {
  const n = Number(bytes) || 0;
  if (typeof humanBytes === "function") return humanBytes(n);
  return n >= 1024 * 1024
    ? (n / (1024 * 1024)).toFixed(1) + " MB"
    : Math.max(1, Math.round(n / 1024)) + " KB";
}

/* 实际落盘那份的后缀 → 预览媒体类型；认不出来回 ""（交给 saveMediaKind） */
function savePreviewExtMedia(p) {
  const s = String(p || "");
  if (/\.(png|jpe?g|webp|gif|bmp)$/i.test(s)) return "image";
  if (/\.(wav|flac|mp3|m4a|ogg|aac)$/i.test(s)) return "audio";
  if (/\.(mp4|webm|mov|mkv|avi)$/i.test(s)) return "video";
  if (/\.pdf$/i.test(s)) return "pdf";
  if (/\.(mid|midi)$/i.test(s)) return "midi";
  return "";
}

/* 预览用的媒体类型：**盘上那一份**的后缀比「接下来要存成什么」更可信。 */
function savePreviewMedia(node) {
  const base = typeof saveMediaKind === "function" ? saveMediaKind(node) : "text";
  if (!node || node.kind === "save_pdf") return base;
  const saved =
    node.savedPaths && node.savedPaths.length ? node.savedPaths[0] : node.savedPath;
  return savePreviewExtMedia(saved) || base;
}

/* 像不像能看的文本：与 app.js 的 textImportLooksBinary 同一口径
   （本文件被单独加载进沙箱时那个函数不一定在，故带一份同口径兜底）。 */
function savePreviewLooksBinary(txt) {
  if (typeof textImportLooksBinary === "function") return textImportLooksBinary(txt);
  const head = String(txt == null ? "" : txt).slice(0, 8192);
  let bad = 0;
  for (let i = 0; i < head.length; i++) {
    const c = head.charCodeAt(i);
    if (c === 9 || c === 10 || c === 13) continue;
    if (c < 32 || c === 0xfffd) bad++;
  }
  return bad > 8;
}

/* 读一份「文本预览」用的文件：体积超限不读、二进制不贴、正文按上限截断。
   回 { kind: "text" | "missing" | "too-big" | "binary", text, size } */
async function savePreviewReadText(p) {
  const src = String(p || "");
  if (!src) return { kind: "missing", text: "", size: 0 };
  if (!window.api) return { kind: "missing", text: "", size: 0 };
  let size = 0;
  let mtime = 0;
  try {
    const st =
      typeof window.api.fileStat === "function"
        ? await window.api.fileStat(src)
        : null;
    if (!st || st.ok === false) return { kind: "missing", text: "", size: 0 };
    size = Number(st.size) || 0;
    mtime = Number(st.mtime) || 0;
  } catch (_) {
    return { kind: "missing", text: "", size: 0 };
  }
  const key = src + "|" + size + "|" + mtime;
  const hit = savePreviewTextCache.get(key);
  /* 命中时给一份浅拷贝：调用方拿到的是同一份缓存对象的话，谁改一下就把缓存写脏了 */
  if (hit) return Object.assign({}, hit);
  if (size > SAVE_PREVIEW_HARD_BYTES) {
    return { kind: "too-big", text: "", size };
  }
  let rr = null;
  try {
    rr = await window.api.fileReadText(src);
  } catch (_) {
    rr = null;
  }
  if (!rr || !rr.exists) return { kind: "missing", text: "", size };
  const full = String(rr.content == null ? "" : rr.content);
  const out = savePreviewLooksBinary(full)
    ? { kind: "binary", text: "", size }
    : { kind: "text", text: full, size };
  savePreviewTextCache.set(key, out);
  while (savePreviewTextCache.size > 40) {
    const first = savePreviewTextCache.keys().next();
    if (first.done) break;
    savePreviewTextCache.delete(first.value);
  }
  /* 交出去的一律是浅拷贝：缓存里那份不许被调用方改脏（正文是大字符串，拷贝只是引用） */
  return Object.assign({}, out);
}

/* 保存节点预览路径：优先本次已保存记录；否则若配置路径上已有文件则直接预览 */
async function resolveSavePreviewPaths(node) {
  if (!node) return [];
  const fromSaved =
    node.savedPaths && node.savedPaths.length
      ? node.savedPaths.slice()
      : node.savedPath
        ? [node.savedPath]
        : [];
  const absOf = (p) => {
    const raw = String(p || "").trim();
    if (!raw) return "";
    if (isAbsPath(raw)) return raw;
    const r = resolveSavePath(raw, node);
    return r.ok ? r.path : "";
  };
  if (fromSaved.length) return fromSaved.map(absOf).filter(Boolean);
  const r = resolveSavePath(node.savePath, node);
  if (!r.ok) return [];
  try {
    const exists =
      window.api && window.api.fileExists
        ? !!(await window.api.fileExists(r.path))
        : false;
    if (exists) return [r.path];
  } catch {
    /* ignore */
  }
  return [];
}

async function fillPreviews() {
  for (const n of S.wf.nodes) {
    const r = selResult(n);
    if (n.kind === "proc_image") {
      if (r && r.batchOutputs && r.batchOutputs.length) {
        r.batchOutputs.forEach((x, idx) => {
          const img = document.querySelector("#outimg-" + n.id + "-" + idx);
          if (img && x.ok && x.output && x.output.path) {
            setThumbPreviewSrc(
              img,
              x.output.path,
              (r.ranAt || n.ranAt || 0) + ":" + idx + ":" + x.output.path,
            );
            img.dataset.path = x.output.path;
            bindImagePreview(img, x.output.path, x.title);
          }
        });
      } else if (r && r.output && r.output.kind === "image") {
        const img = document.querySelector("#out-img-" + n.id);
        if (img) {
          setThumbPreviewSrc(
            img,
            r.output.path,
            (r.ranAt || n.ranAt || 0) + ":" + r.output.path,
          );
          img.dataset.path = r.output.path;
          bindImagePreview(
            img,
            r.output.path,
            n.title || I18n.t("输出图像"),
          );
        }
      }
    } else if (n.kind === "proc_video") {
      const vst = document.querySelector("#vstat-" + n.id);
      if (vst) {
        vst.textContent = n._videoStatusText || "";
        vst.style.display = vst.textContent ? "" : "none";
      }
      if (r && r.batchOutputs && r.batchOutputs.length) {
        r.batchOutputs.forEach((x, idx) => {
          const el = document.querySelector("#outvid-" + n.id + "-" + idx);
          if (el && x.ok && x.output && x.output.path) {
            if (typeof mediaViewPosterSet === "function")
              mediaViewPosterSet(
                el,
                x.output.path,
                (r.ranAt || n.ranAt || 0) + ":" + idx + ":" + x.output.path,
              );
            else if (el.tagName === "VIDEO")
              el.src =
                typeof mediaFileUrlOf === "function"
                  ? mediaFileUrlOf(x.output.path)
                  : x.output.path;
          }
        });
      } else if (r && r.output && r.output.kind === "video") {
        const el = document.querySelector("#out-vid-" + n.id);
        if (el && r.output.path) {
          if (typeof mediaViewPosterSet === "function")
            mediaViewPosterSet(
              el,
              r.output.path,
              (r.ranAt || n.ranAt || 0) + ":" + r.output.path,
            );
          else if (el.tagName === "VIDEO")
            el.src =
              typeof mediaFileUrlOf === "function"
                ? mediaFileUrlOf(r.output.path)
                : r.output.path;
        }
        const lfImg = document.querySelector("#out-lastframe-" + n.id);
        if (lfImg && r.output.lastFramePath) {
          setThumbPreviewSrc(
            lfImg,
            r.output.lastFramePath,
            (r.ranAt || n.ranAt || 0) + ":lf:" + r.output.lastFramePath,
          );
          lfImg.dataset.path = r.output.lastFramePath;
          bindImagePreview(lfImg, r.output.lastFramePath, I18n.t("尾帧图"));
        }
      }
    }
    if (isSaveNode(n) && savePreviewMedia(n) === "text") {
      const pre = document.querySelector("#svpre-" + n.id);
      if (pre) {
        const paths = await resolveSavePreviewPaths(n);
        if (paths.length) {
          const parts = [];
          /* 贴进 DOM 的字符总数有上限：一份几 MB 的正文 / 二进制足够把文本排版
             拖到几十秒（见 savePreviewReadText 上方那段现场记录）。 */
          let budget = SAVE_PREVIEW_MAX_CHARS;
          const cap = paths.slice(0, 8);
          for (const p of cap) {
            const rr = await savePreviewReadText(p);
            const head = "──── " + fileName(p) + " ────\n";
            if (rr.kind === "missing") {
              parts.push(head + I18n.t("（文件不存在）"));
              continue;
            }
            if (rr.kind === "too-big") {
              parts.push(
                head +
                  I18n.t("文件较大（{size}），不在卡片上预览", {
                    size: savePreviewSizeLabel(rr.size),
                  }),
              );
              continue;
            }
            if (rr.kind === "binary") {
              parts.push(head + I18n.t("这看起来是个二进制文件，没有做预览"));
              continue;
            }
            let body = String(rr.text || "");
            if (body.length > budget) {
              const shown = Math.max(0, budget);
              body =
                body.slice(0, shown) +
                (shown ? "\n" : "") +
                I18n.t("…（内容过长，只显示前 {n} 个字符）", { n: shown });
              budget = 0;
            } else {
              budget -= body.length;
            }
            parts.push(head + body);
            if (budget <= 0) break;
          }
          if (paths.length > 8) parts.push(I18n.t("… 共 ") + paths.length + I18n.t(" 个文件"));
          const text = parts.join("\n\n");
          /* 内容没变就别再写一遍：fillPreviews 每次重绘都会走到这里，重复写
             同一个几万字的 textContent 会让文本排版白白重跑（本 bug 的另一半
             代价就是这么来的）。 */
          if (pre.__svText !== text) {
            pre.textContent = text;
            pre.__svText = text;
          }
          pre.style.color = "";
        } else {
          if (pre.__svText !== "empty") {
            pre.textContent = I18n.t("尚未保存（指定路径后点击 ▶）");
            pre.__svText = "empty";
          }
          pre.style.color = "";
        }
      }
    }
    if (isSaveNode(n) && savePreviewMedia(n) === "pdf") {
      /* 预览态只列一行文件名：保存后文件名可能变（默认名 / 唯一化重命名），就地刷新 */
      const nm = document.querySelector("#svpdfname-" + n.id);
      if (nm) {
        nm.textContent = savePdfNameText(n);
        nm.title = n.savedPath || "";
        nm.classList.toggle("is-empty", !n.savedPath);
      }
    }
    if (isSaveNode(n) && savePreviewMedia(n) === "midi") {
      const btn = document.querySelector("#svmidi-" + n.id);
      const nm = document.querySelector("#svmidiname-" + n.id);
      if (btn) btn.classList.toggle("is-empty", !n.savedPath);
      if (nm) {
        nm.textContent = n.savedPath
          ? fileName(n.savedPath)
          : savePathDisplay(n)
            ? fileName(savePathDisplay(n))
            : I18n.t("待保存 MIDI（.mid）");
        nm.title = n.savedPath || "";
      }
    }
    if (isSaveNode(n) && savePreviewMedia(n) === "image") {
      const paths = await resolveSavePreviewPaths(n);
      const bust = n.savedAt || 0;
      const thumbs = document.querySelector("#svthumbs-" + n.id);
      const empty = document.querySelector("#svempty-" + n.id);
      if (thumbs) {
        thumbs.querySelectorAll("img").forEach((img) => {
          const i = Number(img.dataset.idx);
          if (paths[i]) {
            /* .sv-thumb 是 52px 卡片缩略：小图档 */
            img.src = thumbUrlWithBust(paths[i], bust + ":" + i, PREVIEW_EDGE_THUMB);
            img.dataset.path = paths[i];
            bindImagePreview(img, paths[i], fileName(paths[i]));
          }
        });
        if (empty) empty.style.display = paths.length ? "none" : "";
      } else {
        const img = document.querySelector("#svimg-" + n.id);
        if (img) {
          if (paths.length) {
            img.src = thumbUrlWithBust(paths[0], bust);
            img.dataset.path = paths[0];
            img.style.display = "";
            bindImagePreview(img, paths[0], fileName(paths[0]));
            if (empty) empty.style.display = "none";
          } else {
            img.removeAttribute("src");
            img.removeAttribute("data-path");
            img.style.display = "none";
            if (empty) empty.style.display = "";
          }
        }
      }
    }
    if (isSaveNode(n) && (savePreviewMedia(n) === "audio" || savePreviewMedia(n) === "video")) {
      const media = savePreviewMedia(n);
      const paths = await resolveSavePreviewPaths(n);
      const bust = n.savedAt || 0;
      const el = document.querySelector(
        (media === "audio" ? "#svaud-" : "#svvid-") + n.id,
      );
      const empty = document.querySelector("#svempty-" + n.id);
      if (el) {
        if (paths.length) {
          /* 视频走 mediaViewPosterSet：同一个音源重复赋 src 会把正在播的那只打断；
             换了文件才回静图，文件没变就让它继续放 */
          if (media === "video") mediaViewPosterSet(el, paths[0], bust);
          else el.src = thumbUrlWithBust(paths[0], bust);
          el.dataset.path = paths[0];
          if (empty) empty.style.display = "none";
        } else {
          if (media === "video") mediaViewPosterClear(el);
          else {
            el.removeAttribute("src");
            el.removeAttribute("data-path");
          }
          if (empty) empty.style.display = "";
        }
      }
    }
    if (isMediaGenNode(n)) {
      const path = await resolveMediaGenDisplayPath(n);
      const isVid =
        n.kind === "video_gen" ||
        n.kind === "infinitetalk_gen" ||
        n.kind === "soulxflashhead_gen" ||
        n.kind === "remotion" ||
        (typeof isVideoPostKind === "function" && isVideoPostKind(n));
      const isSnImg =
        n.kind === "flux3klein_gen" ||
        n.kind === "qwenimage_gen" ||
        n.kind === "krea2_gen" ||
        n.kind === "mossimage_gen" ||
        n.kind === "image_upscale";
      const el = document.querySelector(
        (isSnImg ? "#snimg-" : isVid ? "#mgvid-" : "#mgaud-") + n.id,
      );
      const empty = document.querySelector(
        (isSnImg ? "#snempty-" : "#mgempty-") + n.id,
      );
      const nameEl = document.querySelector(
        (isSnImg ? "#snname-" : "#mgname-") + n.id,
      );
      const bust = n.ranAt || 0;
      /* 配置路径：body 摘要是只读片段，跳窗里可能还开着同一个输入框 → 一起刷。
         FLUX 3 Image Klein 图像节点没有输出路径字段（产物落应用托管目录）→ 不刷 mgpath。 */
      if (!isSnImg)
        syncNodeSettingsValue(
          n,
          "mgpath",
          mediaGenOutputRaw(n) || String(n.outputPath || ""),
        );
      if (el) {
        if (path) {
          /* 视频走 mediaViewPosterSet：同一个音源重复赋 src 会把正在播的那只打断
             （换了文件才回首帧静图，路径没变就让它继续放） */
          if (isVid) mediaViewPosterSet(el, path, bust + ":" + path);
          else {
            el.src = thumbUrlWithBust(path, bust + ":" + path);
            el.dataset.path = path;
          }
          /* 图像预览：点图开灯箱 + 右键另存，与文生图 / 保存图像同一套绑定 */
          if (isSnImg) {
            el.style.display = "";
            bindImagePreview(el, path, n.title || I18n.t("输出图像"));
            if (typeof bindImgSaveAs === "function") bindImgSaveAs(el);
          }
          if (empty) empty.style.display = "none";
          if (nameEl) {
            nameEl.textContent = fileName(path);
            nameEl.onclick = () => {
              if (window.api && window.api.shellShowItem) window.api.shellShowItem(path);
            };
          }
        } else {
          /* 视频槽位：放掉播放器 + 摘掉首帧静图（<img> / 图像节点仍是老口径） */
          if (isVid) mediaViewPosterClear(el);
          else {
            el.removeAttribute("src");
            el.removeAttribute("data-path");
          }
          if (isSnImg) el.style.display = "none";
          if (empty) empty.style.display = "";
          if (nameEl) {
            /* 没有预览图时只有「配置了输出路径」的媒体节点才有文件名可显示；
               FLUX 3 Image Klein 图像节点没有输出路径字段（产物落应用托管目录）→ 留空 */
            const configured = isSnImg ? "" : mediaGenOutputRaw(n) || "";
            nameEl.textContent = configured ? fileName(configured) : "";
            nameEl.onclick = configured
              ? () => {
                  if (window.api && window.api.shellShowItem) {
                    const exp = resolveMediaGenExport(n);
                    if (exp && exp.ok && exp.path) window.api.shellShowItem(exp.path);
                  }
                }
              : null;
          }
        }
      }
    }
  }
}

