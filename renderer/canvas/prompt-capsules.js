/* renderer/canvas/prompt-capsules.js — 提示词内嵌图像胶囊块 UI 与镜像渲染层 */
/* ---------- 镜像层上的胶囊块 ---------- */
/* 给每个 token 占位 span 盖一个胶囊块（绝对定位、不参与排版）： */
function syncPromptCapsules(hl, ta, node, persistPrompt) {
  if (!hl || !ta || !promptCapsuleSupported(node)) return;
  const slots = hl.querySelectorAll(".pc-slot");
  if (!slots.length) return;
  const reg = promptCapsuleMap(node);
  if (!reg.size) return;
  const hb = hl.getBoundingClientRect();
  const kx = hl.offsetWidth > 0 ? hb.width / hl.offsetWidth : 1;
  const ky = hl.offsetHeight > 0 ? hb.height / hl.offsetHeight : 1;
  const lineH = parseFloat(getComputedStyle(hl).lineHeight) || 0;
  const title = String(node.title || node.id || "");
  for (const slot of Array.from(slots)) {
    const id = String(slot.getAttribute("data-pc") || "");
    const e = reg.get(id);
    if (!e) continue;
    const sb = slot.getBoundingClientRect();
    const w = sb.width / (kx || 1);
    const sh = sb.height / (ky || 1);
    if (!(w > 0) || !(sh > 0)) continue;
    const h = Math.max(sh, lineH || sh);
    const pill = document.createElement("div");
    pill.className = "pc-pill";
    pill.dataset.pc = id;
    pill.style.left =
      (sb.left - hb.left) / (kx || 1) - hl.clientLeft + hl.scrollLeft + "px";
    pill.style.top =
      (sb.top - hb.top) / (ky || 1) -
      hl.clientTop +
      hl.scrollTop -
      (h - sh) / 2 +
      "px";
    pill.style.width = w + "px";
    pill.style.height = h + "px";
    pill.title =
      String(e.name || fileName(e.path) || "") +
      "\n" +
      I18n.t("来源：") +
      I18n.t(PROMPT_CAP_SRC_LABELS[e.src] || "粘贴") +
      "\n" +
      I18n.t("所属节点：") +
      title +
      "\n" +
      I18n.t("时间：") +
      new Date(Number(e.at) || 0).toLocaleString();
    const img = document.createElement("img");
    img.className = "pc-thumb";
    img.alt = "";
    img.src = mediaFileUrlOf(e.path);
    img.addEventListener("error", () => {
      img.style.visibility = "hidden";
    });
    const nm = document.createElement("span");
    nm.className = "pc-name";
    nm.textContent = String(e.name || fileName(e.path) || "");
    const del = document.createElement("button");
    del.type = "button";
    del.className = "pc-del";
    del.textContent = "✕";
    del.title = I18n.t("删除这张内嵌图片");
    del.addEventListener("mousedown", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
    });
    del.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      removePromptCapsule(ta, node, id, persistPrompt);
    });
    pill.addEventListener("mousedown", (ev) => {
      if (ev.target === del) return;
      /* 点胶囊本体：光标落到 token 之后（胶囊不参与排版，点它不该把光标丢到别处） */
      ev.preventDefault();
      const t = promptCapsuleTokens(String(ta.value || "")).find(
        (x) => x.id === id,
      );
      if (!t) return;
      try {
        ta.focus();
        ta.setSelectionRange(t.end, t.end);
      } catch (_) {}
    });
    pill.appendChild(img);
    pill.appendChild(nm);
    pill.appendChild(del);
    /* 胶囊盖在 textarea 之上（z-index 2）：拖到它头上的图片文件要接住，
       否则这次拖拽会穿透到画布级 drop（= 新建节点）。 */
    pill.addEventListener("dragover", (ev) => promptCapsuleDragOver(ev, node));
    pill.addEventListener("drop", (ev) =>
      promptCapsuleDrop(ev, ta, node, persistPrompt),
    );
    /* token 文字交给胶囊盖住：占位宽度仍原样保留，镜像层断行与 textarea 一致 */
    slot.style.visibility = "hidden";
    hl.appendChild(pill);
  }
}

/* ---------- 粘贴 / 拖入绑定（图片 → 光标处胶囊块；文本粘贴一律不拦） ---------- */
function promptCapsulePickedFromFile(file) {
  return new Promise((resolve) => {
    if (!file) return resolve(null);
    let p = "";
    try {
      if (window.api && window.api.getPathForFile)
        p = String(window.api.getPathForFile(file) || "");
    } catch (_) {}
    if (p) return resolve({ srcPath: p, name: fileName(p), ext: extOf(p) });
    const rd = new FileReader();
    rd.onload = () => {
      const dataUrl = String(rd.result || "");
      if (!dataUrl) return resolve(null);
      const m = /^data:([^;,]+)/i.exec(dataUrl);
      const mime = (m && m[1]) || "image/png";
      /* base64 只留裸片段：assetWriteBase64 / fileWriteBytes 那一路不认 data URL 前缀
         （Buffer.from(x,"base64") 会静默写出坏字节，图看着像坏了还不报错）。
         归一函数与共享模块同源（inlineImgMod 就是 window.MTInlineImg）。 */
      const mod = inlineImgMod();
      const b64 =
        mod && typeof mod.stripDataUrl === "function"
          ? mod.stripDataUrl(dataUrl)
          : dataUrl.replace(/^data:[^,]*,/, "");
      resolve({
        base64: b64,
        name: String(file.name || "image"),
        ext: "." + mime.replace(/^image\//i, "").replace(/^jpeg$/i, "jpg"),
      });
    };
    rd.onerror = () => resolve(null);
    try {
      rd.readAsDataURL(file);
    } catch (_) {
      resolve(null);
    }
  });
}
function promptCapsuleClipboardFile(ev) {
  const dt = ev.clipboardData;
  if (!dt) return null;
  for (const it of Array.from(dt.items || []))
    if (it.kind === "file" && /^image\//i.test(it.type || "")) {
      const f = it.getAsFile();
      if (f) return f;
    }
  for (const f of Array.from(dt.files || []))
    if (/^image\//i.test(f.type || "")) return f;
  return null;
}
/* 拖入的图片文件 → 光标处胶囊块。正文框本体与「已经盖在正文上的胶囊」共用这一对处理器：
   胶囊是 z-index 2 的元素，拖到它头上时事件不会落到 textarea（兄弟元素），
   不接一手的话这次拖拽会落到画布级 drop 上（= 新建节点），与用户意图相反。 */
function promptCapsuleDragOver(ev, node) {
  const dt = ev.dataTransfer;
  if (!promptCapsuleSupported(node) || !dt) return;
  if (Array.from(dt.types || []).indexOf("Files") < 0) return;
  ev.preventDefault();
  ev.stopPropagation();
  dt.dropEffect = "copy";
}
function promptCapsuleDrop(ev, ta, node, persistPrompt) {
  const dt = ev.dataTransfer;
  if (!promptCapsuleSupported(node) || !dt) return;
  const file = Array.from(dt.files || []).find((f) =>
    /^image\//i.test(f.type || ""),
  );
  if (!file) return;
  ev.preventDefault();
  ev.stopPropagation();
  promptCapsulePickedFromFile(file).then((picked) => {
    if (picked)
      insertPromptCapsuleFromPicked(ta, node, persistPrompt, {
        srcPath: picked.srcPath,
        base64: picked.base64,
        name: picked.name,
        ext: picked.ext,
        src: "drop",
      });
  });
}
function bindPromptCapsuleIO(ta, node, persistPrompt) {
  ta.addEventListener("paste", (ev) => {
    if (!promptCapsuleSupported(node)) return;
    const dt = ev.clipboardData;
    const file = promptCapsuleClipboardFile(ev);
    if (file) {
      ev.preventDefault();
      promptCapsulePickedFromFile(file).then((picked) => {
        if (picked)
          insertPromptCapsuleFromPicked(ta, node, persistPrompt, {
            srcPath: picked.srcPath,
            base64: picked.base64,
            name: picked.name,
            ext: picked.ext,
            src: "paste",
          });
      });
      return;
    }
    /* 无文件项、且既不是文本也不是文件（多为截图）→ 走主进程剪贴板位图 */
    const types = dt ? Array.from(dt.types || []) : [];
    const hasText = types.some((t) => /^text\//i.test(t) || t === "text");
    const hasFiles = types.indexOf("Files") >= 0;
    if (!dt || hasText || hasFiles) return;
    ev.preventDefault();
    const api = window.api;
    if (!api || typeof api.clipboardReadImage !== "function") return;
    Promise.resolve(api.clipboardReadImage()).then(
      (r) => {
        if (!r || !r.ok) {
          toast(I18n.t("剪贴板里没有图片"), "warn");
          return null;
        }
        return insertPromptCapsuleFromPicked(ta, node, persistPrompt, {
          base64: r.base64,
          name: "screenshot",
          ext: ".png",
          src: "clipboard",
        });
      },
      () => {},
    );
  });
  /* dragover 也要就地消费：画布级的拖入（拖到空白处建节点）不能把这次拖拽也吃掉 */
  ta.addEventListener("dragover", (ev) => promptCapsuleDragOver(ev, node));
  ta.addEventListener("drop", (ev) => promptCapsuleDrop(ev, ta, node, persistPrompt));
}

/* 高亮层与 textarea 严格同源：正文一律用 textarea 的实际值，末尾恒定追加同一行占位。
   （行尾换行在 pre-wrap 镜像层里会被折叠掉，所以恒定补 "\n" 而不是按 endsWith 手工补换行，
   两层的行位置始终一致，滚动位置也能一一对应。） */
const PROMPT_HL_TAIL = "\n";

/* opts.refs === false（judge 的判断标准这类「@ 不会被解析」的正文框）：不做 @ 高亮。
   胶囊 token 与该开关无关，照旧占位 + 盖胶囊（见 syncPromptCapsules）。 */
function promptRefBackdropHtml(text, node, opts) {
  const refsOn = !(opts && opts.refs === false);
  const cands = refsOn ? refCandidates(node) : [];
  const tags = refsOn ? new Set(refTagCandidates(node)) : new Set();
  const names = refsOn ? atRefNamesFor(cands) : [];
  const plainSeg = (seg) => {
    if (!refsOn) return escapePromptHl(seg);
    return eachAtMention(
      seg,
      names,
      escapePromptHl,
      (h, s) => {
        const key = h.name || h.token;
        const tag = tagByAtToken(key);
        const cls = findCandidateByTitle(cands, key)
          ? "at-ref-node"
          : tag && tags.has(tag)
            ? "at-ref-tag"
            : "";
        return cls ? '<span class="' + cls + '">' + escapePromptHl(s) + "</span>" : null;
      },
    );
  };
  const s = String(text == null ? "" : text);
  const reg = promptCapsuleSupported(node) ? promptCapsuleMap(node) : new Map();
  let out = "";
  let last = 0;
  if (reg.size) {
    for (const t of promptCapsuleTokens(s)) {
      if (!reg.has(t.id)) continue; /* 登记表里没有的 token 当普通文本（可见），不盖胶囊 */
      if (t.start > last) out += plainSeg(s.slice(last, t.start));
      /* token 原样占位（宽度 = 它自己的排版宽度）但不可见：胶囊块由 syncPromptCapsules 盖上去 */
      out +=
        '<span class="pc-slot" data-pc="' +
        escapePromptHl(t.id) +
        '">' +
        escapePromptHl(t.raw) +
        "</span>";
      last = t.end;
    }
  }
  if (last < s.length) out += plainSeg(s.slice(last));
  return out + PROMPT_HL_TAIL;
}

function syncPromptRefBackdrop(ta, node) {
  if (!ta) return;
  const wrap = ta.closest(".n-prompt-wrap");
  const hl = wrap && wrap.querySelector(".n-prompt-hl");
  if (!hl) return;
  /* 与 textarea 完全相同的文本，占位已在 promptRefBackdropHtml 内统一追加 */
  hl.innerHTML = promptRefBackdropHtml(
    String(ta.value || ""),
    node,
    ta.__mtPromptOpts,
  );
  hl.scrollTop = ta.scrollTop;
  hl.scrollLeft = ta.scrollLeft;
  /* 胶囊块必须等高亮层落定（innerHTML + 滚动位置）之后再按 token 的实际矩形贴上去 */
  syncPromptCapsules(hl, ta, node, ta.__mtPromptPersist);
  /* 预览档（renderer/app-mdpreview.js）：节点重画会整批换掉 textarea / 按钮 / 预览层，
     这里顺带把现场搬到当前这一帧的 DOM 上。正文没变时不重画预览层
     （滚动 / 选区这些高频同步因此不会把预览层的滚动位置拉回顶部）。 */
  if (typeof MTMdPreview !== "undefined" && MTMdPreview)
    try {
      MTMdPreview.refresh(ta);
    } catch (_) {}
}

function mountPromptTextarea(f3, ta, node, persistPrompt, opts) {
  const wrap = document.createElement("div");
  wrap.className = "n-prompt-wrap";
  const hl = document.createElement("div");
  hl.className = "n-prompt-hl";
  hl.setAttribute("aria-hidden", "true");
  wrap.appendChild(hl);
  wrap.appendChild(ta);
  ta.classList.add("n-text-layered");
  /* 正文框自身的可选口径 + 落回回调：syncPromptRefBackdrop（镜像层重画）与胶囊块
     都从这里取，不必给既有调用点再加参数。 */
  ta.__mtPromptOpts = opts || null;
  ta.__mtPromptPersist =
    typeof persistPrompt === "function" ? persistPrompt : null;
  const refsOn = !(opts && opts.refs === false);
  const syncHl = () => syncPromptRefBackdrop(ta, node);
  ta.addEventListener("input", () => {
    persistPrompt(ta.value);
    if (refsOn) refTick(ta, node);
    syncHl();
    if (node.kind === "proc_text") slashTick(ta, "node", persistPrompt);
  });
  /* 内嵌图的「清空框」回收：这一次输入把原本有内容的正文框清空了 → 本框登记的内嵌图
     若已一处引用都没有，随清空一起回收（只在「有 → 空」这一跳触发，不逐键回收；
     单独一只监听，不动上面那只有关高亮 / 斜杠菜单的顺序）。 */
  if (promptCapsuleSupported(node)) {
    ta._mtPromptHadText = !!String(ta.value || "").trim();
    ta.addEventListener("input", () => {
      const has = !!String(ta.value || "").trim();
      if (!has && ta._mtPromptHadText) gcCanvasInlineImagesSoon();
      ta._mtPromptHadText = has;
    });
  }
  ta.addEventListener("scroll", () => {
    closeRefMenu();
    closeSlashMenu();
    syncHl();
  });
  /* 除 input/scroll 外，这些时机 textarea 的实际值或滚动位置也可能已经变了： */
  for (const ev of ["select", "selectionchange", "focus", "compositionend"])
    ta.addEventListener(ev, syncHl);
  f3.appendChild(wrap);
  syncHl();
  /* 内嵌图像胶囊块：粘贴 / 从资源管理器拖入图片 → 光标处生成胶囊（只在支持的范围里挂） */
  if (promptCapsuleSupported(node)) bindPromptCapsuleIO(ta, node, persistPrompt);
  /* Markdown 预览档（renderer/app-mdpreview.js）：本轮需求只落「文本处理节点」这一处提示词框
     —— 同样是 proc_text 的智能模式也算在内；judge 判据 / agent_task 任务框不在本次范围内，
     它们与提示词框共用本函数，所以范围判据写在这里（见 .n-md-prev 的 CSS 注释）。 */
  if (node.kind === "proc_text" && typeof MTMdPreview !== "undefined" && MTMdPreview)
    try {
      MTMdPreview.attach(ta, node);
    } catch (_) {}
  /* 提示词框的 Tab / Shift+Tab：与文本节点板身正文框、其它源码档同一口径 */
  if (
    node.kind === "proc_text" &&
    typeof MTMdEdit !== "undefined" &&
    MTMdEdit &&
    typeof MTMdEdit.bindSource === "function"
  )
    try {
      MTMdEdit.bindSource(ta);
    } catch (_) {}
}
