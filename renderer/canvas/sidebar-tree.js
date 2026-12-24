/* renderer/canvas/sidebar-tree.js — 自 renderer/app.js 拆分 */
/* ============ 左侧边栏（节点树状图 + 筛选） ============ */

/* 左侧栏「当前画布」分类：必须覆盖全部节点类型，否则该类型的节点不出现在列表里。
 * 开发节点 = kind "super" + dev:true（含普通节点层），单独归类便于定位。 */
/* 分类归属判定：工具节点的规范形态是超级变体（kind 字面值 "super"），但侧栏仍归
   「工具节点」分类 ——  kinds 里带 "tool" 的那个分类就是它的归属，不吃 kind 字面值。 */
function sideCatMatches(n, kinds) {
  if (isToolNode(n)) return kinds.includes("tool");
  return kinds.includes(n.kind);
}
const SIDE_CATS = [
  ["输入节点", ["input_text", "input_image", "input_audio", "input_video", "input_any", "input_form", "input_batch", "input_file", "db_table"]],
  ["全局节点", ["global"]],
  ["处理节点", ["proc_text", "proc_image", "proc_video", "flux3klein_gen", "qwenimage_gen", "krea2_gen", "mossimage_gen", "image_upscale", "yue_gen", "moss_music", "audio_spectrum", "breeze_gen", "deepseek_tts", "deepseek_asr", "video_gen", "infinitetalk_gen", "soulxflashhead_gen", "video_upscale", "video_interp", "remotion"]],
  ["质检节点", ["qa_text", "qa_image", "qa_video", "qa_audio", "qa_file"]],
  ["保存节点", ["save", "save_pdf"]],
  ["工具节点", ["split", "merge", "function", "tool"]],
  ["网络节点", ["net_recv", "net_send"]],
  ["智能节点", ["agent_task"]],
  ["应用节点", ["appnode"]],
  ["任务节点", ["task"]],
  ["控制节点", ["control", "wait_file", "timer", "delayer", "popup", "sequencer", "gate", "splitter", "counter", "mutex", "judge"]],
  ["执行节点", ["execute"]],
  ["数据库", ["db_replica"]],
  ["节点层/开发节点", ["super"]],
];
const KIND_TAGS = {
  input_text: "文本",
  /* 应用节点（kind appnode）：把应用钉在画布上 */
  appnode: "应用",
  input_image: "图像",
  input_audio: "音频",
  input_video: "视频",
  /* 素材节点（素材库内容打包） */
  asset: "素材",
  input_any: "上传",
  input_form: "表单",
  input_batch: "批量清单",
  input_file: "文件",
  db_table: "表",
  proc_text: "LLM",
  proc_image: "图像生成",
  proc_video: "视频生成",
  flux3klein_gen: "图像生成",
  qwenimage_gen: "图像生成",
  krea2_gen: "图像生成",
  mossimage_gen: "图像生成",
  image_upscale: "图像超分",
  yue_gen: "音乐",
  moss_music: "音乐理解",
  /* MT 音频频谱分析：侧栏 / 节点徽标上的短名 */
  audio_spectrum: "频谱分析",
  breeze_gen: "语音",
  /* DeepSeek 云端语音：合成 / 识别分开打标签，侧栏筛选一眼能挑出来 */
  proc_tts: "语音生成",
  deepseek_tts: "语音合成",
  deepseek_asr: "语音识别",
  video_gen: "视频",
  infinitetalk_gen: "数字人",
  remotion: "视频",
  net_recv: "接收",
  net_send: "发送",
  execute: "执行",
  save: "保存",
  save_text: "保存",
  save_image: "保存",
  save_pdf: "PDF",
  split: "拆分",
  merge: "合并",
  function: "函数",
  tool: "工具",
  global: "全局",
  wait_file: "等待",
  timer: "定时",
  delayer: "延时",
  popup: "弹窗",
  sequencer: "序列",
  gate: "闸门",
  splitter: "分发",
  counter: "计数",
  mutex: "互斥",
  agent_task: "智能",
  task: "任务",
  control: "控制",
  judge: "判断",
  qa_text: "质检",
  qa_image: "质检",
  qa_video: "质检",
  qa_audio: "质检",
  qa_file: "质检",
  super: "节点层",
  db_replica: "数据库",
};
function sidebarSupersInTask() {
  return ((S.wf && S.wf.nodes) || []).filter(
    (n) => n && n.kind === "super",
  );
}
function sidebarSuperChildren(supers, parentId) {
  const pid = parentId || "";
  return supers
    .filter((n) => (nodeParentSuperId(n) || "") === pid)
    .sort((a, b) =>
      String(a.title || "").localeCompare(String(b.title || ""), "zh"),
    );
}
function sidebarSuperRoots(supers) {
  const ids = new Set(supers.map((n) => n.id));
  return supers
    .filter((n) => {
      const p = nodeParentSuperId(n);
      return !p || !ids.has(p);
    })
    .sort((a, b) =>
      String(a.title || "").localeCompare(String(b.title || ""), "zh"),
    );
}
/** 边栏：进入节点层画布并适配内部节点 */
function focusSuperFromSidebar(id) {
  const n = nodeById(id);
  if (!n || n.kind !== "super") return;
  const prevNoSave = S._noLevelViewSave;
  S._noLevelViewSave = true;
  try {
    enterSuper(n, { toast: true });
  } finally {
    S._noLevelViewSave = prevNoSave;
  }
  if (S.sidebarOpen) renderSidebar();
}
/** 左侧列表右键：删除（节点层会递归删内部） */
function bindSidebarNodeCtx(el, node) {
  if (!el || !node) return;
  el.addEventListener("contextmenu", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const items = [];
    if (node.kind === "super") {
      items.push(
        ctxAction(I18n.t("进入"), () => enterSuper(node), "expand"),
        ctxAction(I18n.t("定位"), () => focusSuperFromSidebar(node.id), "expand"),
      );
    } else {
      items.push(
        ctxAction(I18n.t("定位"), () => focusNode(node.id), "expand"),
      );
    }
    items.push(
      ctxAction(
        I18n.t("删除"),
        () => deleteNodes([node.id]),
        "menu_delete",
        { iconCls: "danger", cls: "ctx-danger" },
      ),
    );
    showCtx(ev.clientX, ev.clientY, [[I18n.t("节点操作"), items]]);
  });
}
function renderSuperSidebarTree(tree, filter) {
  if (!tree) return false;
  const supers = sidebarSupersInTask();
  if (!supers.length && !filter) return false;
  const f = String(filter || "").trim().toLowerCase();
  const matchIds = new Set();
  if (f) {
    for (const n of supers) {
      const title = String(n.title || "").toLowerCase();
      const sub = String(n.subFolder || "").toLowerCase();
      if (title.includes(f) || sub.includes(f)) matchIds.add(n.id);
    }
    if (!matchIds.size) return false;
    /* 保留祖先链，树形不断档 */
    for (const id of [...matchIds]) {
      let sid = nodeParentSuperId(nodeById(id));
      const seen = new Set();
      while (sid && !seen.has(sid)) {
        seen.add(sid);
        matchIds.add(sid);
        sid = nodeParentSuperId(nodeById(sid));
      }
    }
  }
  const visible = f ? supers.filter((n) => matchIds.has(n.id)) : supers;
  if (!visible.length) return false;

  const sec = document.createElement("div");
  sec.className = "side-section side-section-super";
  const sep = document.createElement("div");
  sep.className = "side-section-sep";
  sep.setAttribute("role", "separator");
  sec.appendChild(sep);

  const head = document.createElement("div");
  head.className = "side-cat-head side-section-head";
  const collapsed = !!S.sideCollapsed["__super_tree__"];
  head.textContent =
    (collapsed ? "▸ " : "▾ ") +
    I18n.t("节点层") +
    "（" +
    visible.length +
    "）";
  head.title = collapsed
    ? I18n.t("展开节点层树")
    : I18n.t("折叠节点层树");
  head.onclick = () => {
    S.sideCollapsed["__super_tree__"] = !collapsed;
    renderSidebar();
  };
  sec.appendChild(head);

  if (!collapsed) {
    const focusId = currentSuperFocus();
    const stack = new Set(S.superStack || []);
    const appendRow = (n, depth) => {
      const kids = sidebarSuperChildren(visible, n.id);
      const row = document.createElement("div");
      row.className =
        "side-item side-super-item" +
        (focusId === n.id ? " sel" : "") +
        (stack.has(n.id) && focusId !== n.id ? " on-path" : "");
      row.style.setProperty("--depth", String(depth));
      row.title =
        I18n.t("进入节点层画布并定位：") + (n.title || I18n.t("节点层"));
      const twisty = document.createElement("button");
      twisty.type = "button";
      twisty.className = "side-super-twisty";
      const nodeCollapsed = !!S.sideSuperCollapsed[n.id];
      if (kids.length) {
        twisty.textContent = nodeCollapsed ? "▸" : "▾";
        twisty.title = nodeCollapsed ? I18n.t("展开") : I18n.t("折叠");
        twisty.onclick = (ev) => {
          ev.stopPropagation();
          S.sideSuperCollapsed[n.id] = !nodeCollapsed;
          renderSidebar();
        };
      } else {
        twisty.textContent = "·";
        twisty.disabled = true;
        twisty.classList.add("leaf");
      }
      const tag = document.createElement("span");
      tag.className = "side-tag";
      tag.textContent = I18n.t("节点层");
      const t = document.createElement("span");
      t.className = "t";
      t.textContent = n.title || I18n.t("（未命名）");
      const nChild = superChildrenOf(n.id).filter((c) => !isSuperIoNode(c))
        .length;
      const tip = document.createElement("span");
      tip.className = "side-tag-list";
      tip.textContent = String(nChild);
      tip.title = I18n.t("内部节点数：") + nChild;
      row.appendChild(twisty);
      row.appendChild(tag);
      row.appendChild(t);
      row.appendChild(tip);
      row.onclick = () => focusSuperFromSidebar(n.id);
      bindSidebarNodeCtx(row, n);
      sec.appendChild(row);
      if (kids.length && !nodeCollapsed) {
        for (const c of kids) appendRow(c, depth + 1);
      }
    };
    for (const root of sidebarSuperRoots(visible)) appendRow(root, 0);
  }
  tree.appendChild(sec);
  return true;
}
/** 画布左侧边栏只在画布视图存在：会话视图（自带会话列表 .agent-side）一律收起。
 *  用户偏好仍记在 S.sidebarOpen，切回画布自动恢复。
 *  研究视图复用同一条边栏（文件页，根 = research/），它的显隐单独记在 S.researchSide。 */
function sidebarOpenForView() {
  if (S.view === "agent") return false;
  if (S.view === "director") return !!S.directorSide;
  if (S.view === "research") return S.researchSide !== false;
  return !!S.sidebarOpen;
}
function applySidebarVisibility() {
  const open = sidebarOpenForView();
  const layout = $("#layout");
  if (layout) layout.classList.toggle("sidebar-open", open);
  const btn = $("#btnSidebar");
  if (btn) btn.classList.toggle("on", open);
  const dirBtn = $("#btnDirectorSidebar");
  if (dirBtn) dirBtn.classList.toggle("on", S.view === "director" && open);
  return open;
}
function toggleSidebar() {
  /* 会话视图不允许展开画布边栏（两套左侧栏互斥，避免运行时串场误弹） */
  if (S.view === "agent") {
    applySidebarVisibility();
    toast(I18n.t("会话视图不使用画布边栏：请在「画布」视图中查看节点列表"), "warn");
    return;
  }
  if (S.view === "director") {
    S.directorSide = !S.directorSide;
    applySidebarVisibility();
    if (S.directorSide && window.MTNodeSideFiles) {
      if (typeof window.MTNodeSideFiles.setTab === "function") window.MTNodeSideFiles.setTab("files");
      if (typeof window.MTNodeSideFiles.repaintCurrent === "function") window.MTNodeSideFiles.repaintCurrent();
    }
    renderStatus();
    return;
  }
  if (S.view === "research") {
    S.researchSide = S.researchSide === false;
    applySidebarVisibility();
    if (typeof applyViewChrome === "function") applyViewChrome("research");
    renderStatus();
    return;
  }
  S.sidebarOpen = !S.sidebarOpen;
  applySidebarVisibility();
  if (S.sidebarOpen) renderSidebar();
  renderStatus();
}
function renderSidebar() {
  /* 不变式：边栏显隐始终与当前视图一致（会话视图永不显示画布边栏） */
  applySidebarVisibility();
  if (S.view === "agent") {
    renderAgentSessionSidebar();
    return;
  }
  if (S.view === "director") {
    if (S.directorSide && window.MTNodeSideFiles && typeof window.MTNodeSideFiles.repaintCurrent === "function") {
      window.MTNodeSideFiles.repaintCurrent();
    }
    return;
  }
  /* 研究视图：同一条边栏 = 文件 / 核心 / 资料 三格（文件页根 = research/），节点树不参与；
     这里不硬切页码，只把用户当前停的那一格按新画布重画 */
  if (S.view === "research") {
    const f = window.MTNodeSideFiles;
    if (f && typeof f.repaintCurrent === "function") f.repaintCurrent();
    return;
  }
  const tree = $("#sideTree");
  if (!tree) return;
  const filterEl = $("#sideFilter");
  const f = filterEl ? filterEl.value.trim().toLowerCase() : "";
  tree.innerHTML = "";
  const visMarks = visibleMarks();
  const hasAny =
    S.wf &&
    ((S.wf.nodes && S.wf.nodes.length) || (S.wf.marks && S.wf.marks.length));
  if (!S.wf || !hasAny) {
    const e = document.createElement("div");
    e.className = "side-empty";
    e.textContent = I18n.t("暂无节点或绘图");
    tree.appendChild(e);
    return;
  }

  const canvasSec = document.createElement("div");
  canvasSec.className = "side-section side-section-canvas";
  const canvasHead = document.createElement("div");
  canvasHead.className = "side-cat-head side-section-head";
  const canvasCollapsed = !!S.sideCollapsed["__canvas_list__"];
  canvasHead.textContent =
    (canvasCollapsed ? "▸ " : "▾ ") + I18n.t("当前画布");
  canvasHead.title = canvasCollapsed
    ? I18n.t("展开当前画布列表")
    : I18n.t("折叠当前画布列表");
  canvasHead.onclick = () => {
    S.sideCollapsed["__canvas_list__"] = !canvasCollapsed;
    renderSidebar();
  };
  canvasSec.appendChild(canvasHead);
  tree.appendChild(canvasSec);

  let any = false;
  const appendCat = (cat, totalCount, shown, makeRow) => {
    if (!shown.length) return;
    any = true;
    const catEl = document.createElement("div");
    catEl.className = "side-cat";
    const head = document.createElement("div");
    head.className = "side-cat-head";
    const collapsed = !!S.sideCollapsed[cat];
    head.textContent =
      (collapsed ? "▸ " : "▾ ") +
      I18n.t(cat) +
      "（" +
      totalCount +
      "）" +
      (f ? " · " + shown.length : "");
    head.title = collapsed ? I18n.t("展开分类") : I18n.t("折叠分类");
    head.onclick = () => {
      S.sideCollapsed[cat] = !collapsed;
      renderSidebar();
    };
    catEl.appendChild(head);
    if (!collapsed) {
      for (const item of shown) catEl.appendChild(makeRow(item));
    }
    canvasSec.appendChild(catEl);
  };
  if (!canvasCollapsed) {
  for (const [cat, kinds] of SIDE_CATS) {
    const items = S.wf.nodes.filter(
      (n) =>
        sideCatMatches(n, kinds) &&
        (f ? true : nodeInCurrentScope(n)),
    );
    if (!items.length) continue;
    const shown = f
      ? items.filter((n) => (n.title || "").toLowerCase().includes(f))
      : items;
    appendCat(cat, items.length, shown, (n) => {
      const it = document.createElement("div");
      it.className = "side-item" + (isSel(n.id) ? " sel" : "");
      it.title = I18n.t("画布居中定位到：") + (n.title || "");
      const tag = document.createElement("span");
      tag.className = "side-tag";
      let tagText = KIND_TAGS[n.kind] || n.kind;
      /* 开发节点（kind=super + dev）标注元素类型，便于与普通节点层区分；
         工具节点（kind=super + tool）保持「工具」标注（形态迁移后不再靠 kind 区分）。 */
      if (n.kind === "super" && n.dev) {
        tagText =
          "开发·" +
          I18n.t(DEV_KIND_LABEL[devKindOf(n) || "module"] || "模块");
      } else if (isToolNode(n)) {
        tagText = I18n.t(KIND_TAGS.tool);
      } else if (n.kind === "super") {
        tagText = I18n.t(KIND_TAGS.super);
      }
      tag.textContent = tagText;
      const t = document.createElement("span");
      t.className = "t";
      t.textContent = n.title || I18n.t("（未命名）");
      it.appendChild(tag);
      it.appendChild(t);
      const nodeTags = normalizeNodeTags(n);
      if (nodeTags.length) {
        const tip = document.createElement("span");
        tip.className = "side-tag-list";
        tip.textContent = nodeTags.slice(0, 3).join(" · ");
        if (nodeTags.length > 3) tip.textContent += "…";
        tip.title = nodeTags.join(" · ");
        it.appendChild(tip);
      }
      it.onclick = () => focusNode(n.id);
      bindSidebarNodeCtx(it, n);
      return it;
    });
  }
  {
    const catalog = wfTagCatalog().slice().sort((a, b) => a.localeCompare(b, "zh"));
    for (const tagName of catalog) {
      const items = S.wf.nodes.filter(
        (n) =>
          n.kind !== "global" &&
          nodeHasTag(n, tagName) &&
          (f ? true : nodeInCurrentScope(n)),
      );
      if (!items.length && !f) continue;
      const shown = f
        ? items.filter(
            (n) =>
              (n.title || "").toLowerCase().includes(f) ||
              tagName.toLowerCase().includes(f),
          )
        : items;
      if (!shown.length) continue;
      appendCat("Tag · " + tagName, items.length, shown, (n) => {
        const it = document.createElement("div");
        it.className = "side-item" + (isSel(n.id) ? " sel" : "");
        it.title = I18n.t("画布居中定位到：") + (n.title || "");
        const tag = document.createElement("span");
        tag.className = "side-tag side-tag-user";
        tag.textContent = tagName;
        const t = document.createElement("span");
        t.className = "t";
        t.textContent = n.title || I18n.t("（未命名）");
        it.appendChild(tag);
        it.appendChild(t);
        it.onclick = () => focusNode(n.id);
        bindSidebarNodeCtx(it, n);
        return it;
      });
    }
  }
  const markPool = f ? marksOf() : visMarks;
  const markShown = markPool.filter((m) => {
    if (!f && !markInCurrentScope(m)) return false;
    if (!f) return true;
    const title = markSidebarTitle(m).toLowerCase();
    const kind = markKindLabel(m.kind).toLowerCase();
    return (
      title.includes(f) ||
      kind.includes(f) ||
      String(m.id || "").toLowerCase().includes(f)
    );
  });
  appendCat("绘图", markPool.length, markShown, (m) => {
    const selected =
      S.selMark === m.id || (S.selMarkSet && S.selMarkSet.has(m.id));
    const it = document.createElement("div");
    it.className = "side-item" + (selected ? " sel" : "");
    const label = markSidebarTitle(m);
    it.title = I18n.t("画布居中定位到：") + label;
    const tag = document.createElement("span");
    tag.className = "side-tag";
    tag.textContent = markKindLabel(m.kind);
    const t = document.createElement("span");
    t.className = "t";
    t.textContent = label;
    it.appendChild(tag);
    it.appendChild(t);
    it.onclick = () => focusMark(m.id);
    return it;
  });
  if (!any) {
    const maybeSuperHit =
      !!f &&
      sidebarSupersInTask().some((n) => {
        const title = String(n.title || "").toLowerCase();
        const sub = String(n.subFolder || "").toLowerCase();
        return title.includes(f) || sub.includes(f);
      });
    if (!maybeSuperHit) {
      const e = document.createElement("div");
      e.className = "side-empty";
      if (currentSuperFocus() && !f) {
        e.textContent =
          I18n.t("当前节点层内部暂无节点或绘图") +
          " · " +
          I18n.t("可从右键菜单添加，或返回上层");
      } else {
        e.textContent = I18n.t("没有匹配「{q}」的节点或绘图", {
          q: filterEl ? filterEl.value : "",
        });
      }
      canvasSec.appendChild(e);
    }
  }
  } /* !canvasCollapsed */

  const hasSuperTree = renderSuperSidebarTree(tree, f);
  if (!any && !hasSuperTree && canvasCollapsed) {
    const e = document.createElement("div");
    e.className = "side-empty";
    e.textContent = I18n.t("暂无节点或绘图");
    tree.appendChild(e);
  }
}
/* 画布居中到指定节点并选中 */
function focusNode(id) {
  const n = nodeById(id);
  if (!n) return;
  /* 节点在节点层内：确保目标 super 处于可见状态。 */
  const hostSuperId = nodeParentSuperId(n);
  if (hostSuperId) {
    const host = nodeById(hostSuperId);
    if (host && host.kind === "super") {
      const inOpenShell = host.superOpen && hostSuperId !== currentSuperFocus();
      if (!inOpenShell) {
        setSuperFocus(hostSuperId, { render: false, noViewSave: true });
      }
    }
  }
  const vw = $("#canvas").clientWidth,
    vh = $("#canvas").clientHeight;
  const p = nodeWorldPos(n);
  const sz = nodeDrawSize(n);
  S.cam.x = vw / 2 - (p.x + sz.w / 2) * S.cam.z;
  S.cam.y = vh / 2 - (p.y + sz.h / 2) * S.cam.z;
  S.selSet = new Set([id]);
  S.sel = id;
  S.selGroup = null;
  S.selWire = null;
  S.selMark = null;
  if (S.selMarkSet) S.selMarkSet.clear();
  renderCanvas();
  renderStatus();
  /* 定位改变了镜头 = 这一层的新视角，写回层记忆（下次回来还在这个节点上） */
  rememberLevelView(S.wf);
}

function markSidebarTitle(m) {
  if (!m) return I18n.t("（未命名）");
  if (m.kind === "text") {
    const t = String(m.text || "").replace(/\s+/g, " ").trim();
    return t || I18n.t("说明文字");
  }
  return markKindLabel(m.kind);
}

function focusMark(id) {
  const m = markById(id);
  if (!m) return;
  const b = markBounds(m) || { x: Number(m.x) || 0, y: Number(m.y) || 0, w: 40, h: 40 };
  const vw = $("#canvas").clientWidth,
    vh = $("#canvas").clientHeight;
  S.cam.x = vw / 2 - (b.x + b.w / 2) * S.cam.z;
  S.cam.y = vh / 2 - (b.y + b.h / 2) * S.cam.z;
  const mset = ensureSelMarkSet();
  mset.clear();
  mset.add(id);
  S.selMark = id;
  S.sel = null;
  if (S.selSet) S.selSet.clear();
  S.selGroup = null;
  S.selWire = null;
  renderCanvas();
  renderStatus();
  rememberLevelView(S.wf);
}
