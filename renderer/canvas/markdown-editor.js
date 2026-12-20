/* renderer/canvas/markdown-editor.js — 自 renderer/app.js 拆分 */
/* ============ Markdown 阅读器（查看 + 大纲 + 所见即所得直接编辑 / 保存） */
function isMdFilePath(p) {
  const s = String(p || "").trim();
  if (!s) return false;
  if (/[\\/]$/.test(s)) return false; /* 尾部带分隔符 = 目录，不是 Markdown 文件 */
  if (/\.(md|markdown|mdown)$/i.test(s)) return true;
  /* 没有后缀的文件也按 Markdown 打开（画布文件块 / 会话文件引用 / 侧栏文件页同口径）：
     这类文件没有别的阅读器可去，md 阅读器对纯文本照样能正常显示。
     以 "." 开头的隐藏文件不在此列（.env / .gitignore 还是按未知后缀走系统程序）。 */
  const base = s.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "";
  return !!base && base.indexOf(".") < 0;
}

let _mdViewerState = {
  path: "",
  outline: true,
  w: 0,
  h: 0,
  editing: false,
  /* 编辑视图显示哪一档：false = 所见即所得（渲染出的正文直接改，默认），true = Markdown 源码 */
  src: false,
  /* 所见即所得档里正文是否被改过：没改过就原样交回（不做一次 Markdown 归一化往返） */
  dirty: false,
  raw: "",
  /* 虚拟文档（opts.content）：不落文件，保存 / 关窗把正文交回 onSave（技能正文等表单草稿用） */
  virtual: false,
  readOnly: false,
  onSave: null,
  /* 实时保存（不再要求主动保存）：编辑态每次改动都排一次防抖落盘
     —— 磁盘文件写 fileWriteText、虚拟文档调 onSave；状态只回显在底栏 */
  autosaveTimer: 0,
  saveState: "idle", // idle / pending / ok / err
  saveErr: "",
  saveAt: 0,
};

/* 当前编辑器里的正文（虚拟文档交给调用方时也用它，避免拿到旧值）。
   所见即所得档：正文在 contenteditable 里，由审阅同源的 richToMarkdown 序列化回 Markdown
   （renderer/app-review.js 的富文本 ↔ Markdown 双向转换，两处往返口径一致）。 */
function mdViewerDraftText() {
  const host = document.getElementById("mdViewerDlg");
  if (!host) return _mdViewerState.raw;
  const rich = host.querySelector("#mdViewerRich");
  if (rich && typeof richToMarkdown === "function") {
    /* 用户一个字都没改过：原样交回原文，别让「打开即关闭」把 HTML / 生僻语法
       按语义子集重构一遍（只有真改过才做 Markdown 归一化往返）。 */
    if (!_mdViewerState.dirty) return _mdViewerState.raw;
    try {
      const md = richToMarkdown(rich);
      if (md != null) return md;
    } catch (_) {}
  }
  const ed = host.querySelector("#mdViewerEditor");
  return ed ? ed.value : _mdViewerState.raw;
}

function closeMdViewer() {
  /* 实时保存：关窗前把待落盘的那一笔写完（磁盘文件 / 虚拟文档 onSave 各自的写入口）。 */
  flushMdViewerSave();
  const host = document.getElementById("mdViewerDlg");
  if (host) host.classList.remove("on");
}

/* ---------- 实时保存（Markdown 编辑器：不再要求主动保存） */
const MD_VIEWER_SAVE_DEBOUNCE_MS = 600;
/* 有没有可写的目标（虚拟文档 = onSave，磁盘文件 = path） */
function mdViewerCanSave() {
  if (!_mdViewerState.editing || _mdViewerState.readOnly) return false;
  if (_mdViewerState.virtual) return !!_mdViewerState.onSave;
  return !!_mdViewerState.path;
}
/* 底栏状态行：只在编辑态显示（阅读态底栏是「行数 / 字节 / 标题数」）。 */
function mdViewerSetSaveState(s, err) {
  _mdViewerState.saveState = s;
  _mdViewerState.saveErr = s === "err" ? String(err || "") : "";
  if (_mdViewerState.editing) {
    if (s === "ok") _mdViewerState.saveAt = Date.now();
    refreshMdViewerEditMeta();
  }
}
/* 「待保存…」的可见回显：底栏状态里带一句，用户可以自己判断存没存 */
function mdViewerSaveStatusText() {
  if (!mdViewerCanSave()) return "";
  const st = _mdViewerState.saveState;
  if (st === "err") return I18n.t("保存失败：") + (_mdViewerState.saveErr || "");
  if (st === "ok") return I18n.t("已自动保存") + " · " + mdViewerAgoText(_mdViewerState.saveAt);
  if (st === "pending") return I18n.t("保存中…");
  return I18n.t("改动会自动保存");
}
function mdViewerAgoText(ts) {
  const t = Number(ts) || 0;
  if (!t) return I18n.t("刚刚");
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 5) return I18n.t("刚刚");
  if (s < 60) return s + I18n.t(" 秒前");
  const m = Math.floor(s / 60);
  if (m < 60) return m + I18n.t(" 分钟前");
  return new Date(t).toLocaleTimeString();
}
/* 停笔即保存：同一串输入只落盘一次（旧的定时器一律清掉） */
function mdViewerScheduleSave() {
  if (!mdViewerCanSave()) return;
  try {
    clearTimeout(_mdViewerState.autosaveTimer);
  } catch (_) {}
  mdViewerSetSaveState("pending");
  _mdViewerState.autosaveTimer = setTimeout(() => {
    _mdViewerState.autosaveTimer = 0;
    mdViewerCommit();
  }, MD_VIEWER_SAVE_DEBOUNCE_MS);
}
/* 把待落盘的那一笔立刻写完（Ctrl+S / 退出编辑 / 关窗 / 换文件共用）。没有待写的就什么都不做。 */
function flushMdViewerSave() {
  const pending = !!_mdViewerState.autosaveTimer || _mdViewerState.saveState === "pending";
  try {
    clearTimeout(_mdViewerState.autosaveTimer);
  } catch (_) {}
  _mdViewerState.autosaveTimer = 0;
  if (!pending || !mdViewerCanSave()) return Promise.resolve(true);
  return Promise.resolve(mdViewerCommit());
}
/* 落盘一次（留在编辑态：实时保存不关编辑、不重渲染）。 */
async function mdViewerCommit() {
  if (!mdViewerCanSave()) return false;
  const content = mdViewerDraftText();
  if (_mdViewerState.virtual) {
    try {
      const r = await _mdViewerState.onSave(content);
      if (r === false) {
        mdViewerSetSaveState("err", I18n.t("调用方未接受这次改动"));
        return false;
      }
    } catch (e) {
      mdViewerSetSaveState("err", (e && e.message) || e);
      toast(I18n.t("保存失败：") + ((e && e.message) || e), "err");
      return false;
    }
    _mdViewerState.raw = content;
    mdViewerSetSaveState("ok");
    return true;
  }
  const p = _mdViewerState.path;
  if (!p) return false;
  try {
    const r = await window.api.fileWriteText(p, content);
    if (r && r.ok === false) throw new Error((r && r.error) || "write failed");
  } catch (e) {
    mdViewerSetSaveState("err", (e && e.message) || e);
    toast(I18n.t("保存失败：") + ((e && e.message) || e), "err");
    return false;
  }
  /* 收尾这一段是「保存不许夺焦」的关键窗口：状态回写 + 广播 mtnode:file-saved 会让画布上的
     产物节点重读文件指纹、刷新板身摘要（可能连带重绘）。整段包在 keepEditFocus 里，
     跑完把编辑器的焦点 / 光标 / 滚动放回原样 —— 用户看不到保存发生过。 */
  const keepFocus = (fn) =>
    typeof MTMdEdit !== "undefined" && MTMdEdit && MTMdEdit.keepEditFocus
      ? MTMdEdit.keepEditFocus(fn)
      : fn();
  keepFocus(() => {
    _mdViewerState.raw = content;
    mdViewerSetSaveState("ok");
    /* 广播写盘成功：画布上的产物节点（app-canvas.js 的 ltartRefreshSavedFile）据此
       重读文件指纹并刷新板身摘要（与 app-teamview.js 的 factlib:saved 同风格）。 */
    if (typeof document !== "undefined" && document.dispatchEvent)
      document.dispatchEvent(
        new CustomEvent("mtnode:file-saved", { detail: { path: p, source: "viewer" } }),
      );
  });
  return true;
}

function ensureMdViewer() {
  let host = document.getElementById("mdViewerDlg");
  if (host) return host;
  host = document.createElement("div");
  host.id = "mdViewerDlg";
  host.className = "yaml-viewer-dlg";
  host.innerHTML =
    '<div class="yaml-viewer-box" id="mdViewerBox" role="dialog" aria-modal="true">' +
    '<div class="yaml-viewer-head">' +
    '<b id="mdViewerHeadTitle">' +
    I18n.t("Markdown 阅读器") +
    "</b>" +
    '<span class="yaml-viewer-title" id="mdViewerTitle"></span>' +
    '<div class="yaml-viewer-actions">' +
    '<button type="button" class="mini" id="mdViewerOutlineBtn"></button>' +
    '<button type="button" class="mini" id="mdViewerReloadBtn"></button>' +
    '<button type="button" class="mini" id="mdViewerCopyBtn"></button>' +
    '<button type="button" class="mini" id="mdViewerRevealBtn"></button>' +
    '<button type="button" class="mini" id="mdViewerEditBtn"></button>' +
    '<button type="button" class="mini" id="mdViewerSrcBtn"></button>' +
    '<button type="button" class="mini" id="mdViewerCloseBtn">✕</button>' +
    "</div></div>" +
    '<div class="yaml-viewer-path" id="mdViewerPath"></div>' +
    '<div class="yaml-viewer-main">' +
    '<div class="yaml-viewer-outline" id="mdViewerOutline">' +
    '<div class="yaml-viewer-outline-h">' +
    I18n.t("大纲") +
    "</div>" +
    '<div class="yaml-viewer-outline-list" id="mdViewerOutlineList"></div>' +
    "</div>" +
    '<div class="yaml-viewer-body" id="mdViewerBody"></div>' +
    "</div>" +
    '<div class="yaml-viewer-foot">' +
    '<span class="yaml-viewer-meta" id="mdViewerMeta"></span>' +
    '<button type="button" class="mini primary" id="mdViewerClose2">' +
    I18n.t("关闭") +
    "</button></div>" +
    '<div class="yaml-viewer-resize" id="mdViewerResize" title="' +
    I18n.t("拖拽调整大小") +
    '"></div>' +
    "</div>";
  document.body.appendChild(host);

  const close = () => closeMdViewer();
  host.querySelector("#mdViewerCloseBtn").onclick = close;
  host.querySelector("#mdViewerClose2").onclick = close;
  /* persistent：可编辑的 Markdown 阅读器，点外部 / 点蒙层不关（✕ / Esc 才关） */
  document.addEventListener("keydown", (ev) => {
    if (!host.classList.contains("on")) return;
    if ((ev.ctrlKey || ev.metaKey) && (ev.key === "s" || ev.key === "S")) {
      if (_mdViewerState.editing) {
        ev.preventDefault();
        ev.stopPropagation();
        /* Ctrl+S = 立即保存（实时保存之外的那条显式出口），保存后留在编辑态 */
        flushMdViewerSave().then((okSaved) => {
          if (okSaved) toast(I18n.t("已保存"), "ok");
        });
      }
      return;
    }
    if (ev.key === "Escape") {
      closeMdViewer();
    }
  });

  host.querySelector("#mdViewerOutlineBtn").onclick = () => {
    _mdViewerState.outline = !_mdViewerState.outline;
    applyMdViewerChrome();
  };
  host.querySelector("#mdViewerReloadBtn").onclick = async () => {
    if (!_mdViewerState.path) return;
    /* 重载前把待落盘的一笔写完，否则刚打的字会被刚读回来的旧文件盖掉 */
    await flushMdViewerSave();
    openMdViewer(_mdViewerState.path, { force: true });
  };
  host.querySelector("#mdViewerCopyBtn").onclick = () => {
    /* 取当前草稿（所见即所得档要序列化一次），不是打开时那份原文 */
    const text = mdViewerDraftText();
    /* 同 YAML 阅读器：走唯一出口，原生被权限闸拒时还能退到 preload 桥 */
    appClipboardCopy(text, I18n.t("已复制"));
  };
  host.querySelector("#mdViewerRevealBtn").onclick = () => {
    const p = _mdViewerState.path;
    if (p && window.api && window.api.shellShowItem) window.api.shellShowItem(p);
  };
  /* 编辑 / 退出编辑：进编辑默认「所见即所得」直接改正文，源码只是可切的一档；
     实时保存下正文一改就落盘，故「退出编辑」只是回到只读预览（不回退文件），
     退出前先把待落盘的一笔写完（正文由 mdViewerDraftText 负责序列化）。 */
  host.querySelector("#mdViewerEditBtn").onclick = async () => {
    if (_mdViewerState.editing) await flushMdViewerSave();
    mdViewerCaptureCaret();
    _mdViewerState.editing = !_mdViewerState.editing;
    _mdViewerState.src = false;
    renderMdViewerContent(_mdViewerState.raw);
  };
  host.querySelector("#mdViewerSrcBtn").onclick = () => {
    const draft = mdViewerDraftText();
    /* 切档前记住光标与滚动位置：切回来还在原处（只在同一只窗的编辑会话里有效） */
    mdViewerCaptureCaret();
    _mdViewerState.src = !_mdViewerState.src;
    renderMdViewerContent(draft);
  };

  const box = host.querySelector("#mdViewerBox");
  const rz = host.querySelector("#mdViewerResize");
  rz.addEventListener("mousedown", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const startX = ev.clientX;
    const startY = ev.clientY;
    const rect = box.getBoundingClientRect();
    const startW = rect.width;
    const startH = rect.height;
    const onMove = (e) => {
      const nw = Math.max(560, Math.min(window.innerWidth - 24, startW + (e.clientX - startX)));
      const nh = Math.max(420, Math.min(window.innerHeight - 24, startH + (e.clientY - startY)));
      box.style.width = nw + "px";
      box.style.height = nh + "px";
      _mdViewerState.w = nw;
      _mdViewerState.h = nh;
    };
    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  });

  return host;
}

function applyMdViewerChrome() {
  const host = document.getElementById("mdViewerDlg");
  if (!host) return;
  const ht = host.querySelector("#mdViewerHeadTitle");
  if (ht) {
    ht.textContent = I18n.t(
      _mdViewerState.virtual && !_mdViewerState.readOnly
        ? "Markdown 编辑器"
        : "Markdown 阅读器",
    );
  }
  const outline = host.querySelector("#mdViewerOutline");
  const ob = host.querySelector("#mdViewerOutlineBtn");
  if (outline)
    outline.style.display = _mdViewerState.editing || !_mdViewerState.outline ? "none" : "";
  if (ob) {
    ob.textContent = I18n.t("大纲");
    ob.classList.toggle("on", !!_mdViewerState.outline && !_mdViewerState.editing);
    ob.title = _mdViewerState.outline
      ? I18n.t("隐藏大纲")
      : I18n.t("显示大纲");
  }
  const rb = host.querySelector("#mdViewerReloadBtn");
  if (rb) {
    rb.textContent = I18n.t("刷新");
    rb.title = I18n.t("重新加载文件");
    /* 虚拟文档没有磁盘文件可重载 / 定位 */
    rb.style.display = _mdViewerState.virtual ? "none" : "";
  }
  const cb = host.querySelector("#mdViewerCopyBtn");
  if (cb) {
    cb.textContent = I18n.t("复制");
    cb.title = I18n.t("复制全文");
  }
  const rv = host.querySelector("#mdViewerRevealBtn");
  if (rv) {
    rv.textContent = I18n.t("位置");
    rv.title = I18n.t("在文件夹中显示");
    rv.style.display = _mdViewerState.virtual ? "none" : "";
  }
  const eb = host.querySelector("#mdViewerEditBtn");
  if (eb) {
    /* 只读文档（内置技能正文）不给「编辑」入口 */
    eb.style.display = _mdViewerState.readOnly ? "none" : "";
    eb.textContent = _mdViewerState.editing ? I18n.t("退出编辑") : I18n.t("编辑");
    eb.title = _mdViewerState.editing
      ? I18n.t("回到预览（正文已实时保存，不会回退文件）")
      : I18n.t("编辑此文件：改动实时保存，Ctrl+S 立即保存");
    eb.classList.toggle("on", !!_mdViewerState.editing);
  }
  /* 源码 / 所见即所得切档：只在编辑态出现（阅读态没什么可切） */
  const scb = host.querySelector("#mdViewerSrcBtn");
  if (scb) {
    scb.style.display = _mdViewerState.editing ? "" : "none";
    scb.textContent = _mdViewerState.src ? I18n.t("所见即所得") : I18n.t("源码");
    scb.title = _mdViewerState.src
      ? I18n.t("回到所见即所得直接编辑")
      : I18n.t("查看 / 编辑 Markdown 源码");
    scb.classList.toggle("on", !!_mdViewerState.src);
  }
}

function buildMdOutline(text) {
  const items = [];
  const lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(#{1,6})\s+(.*)$/);
    if (!m) continue;
    const level = m[1].length;
    const label = m[2].trim().replace(/[#*_`[\]()]/g, "").slice(0, 60);
    if (!label) continue;
    items.push({ line: i + 1, label, depth: Math.min(2, level - 1) });
    if (items.length >= 120) break;
  }
  return items;
}

/* ---------- 光标 / 滚动位置（切档、重渲染时保留；只在同一只窗的编辑会话里有效） ----------
   用户在「编辑 ⇄ 源码」之间切换时，不该被甩回文件开头。位置按「正文里的字符偏移」记，
   因为两档的 DOM 结构完全不同（富文本 block ⇄ 源码 textarea），只有偏移是共同语言。 */
function mdViewerCaretOffsetIn(root) {
  if (!root) return -1;
  let sel = null;
  try {
    sel = window.getSelection ? window.getSelection() : null;
  } catch (_) {
    sel = null;
  }
  if (!sel || !sel.rangeCount) return -1;
  const r = sel.getRangeAt(0);
  if (!r) return -1;
  const anchor = r.startContainer;
  if (!anchor) return -1;
  try {
    if (!root.contains(anchor)) return -1;
  } catch (_) {
    return -1;
  }
  const pre = document.createRange();
  try {
    pre.selectNodeContents(root);
    pre.setEnd(anchor, r.startOffset);
    return pre.toString().length;
  } catch (_) {
    return -1;
  }
}
function mdViewerCaretNodeAt(root, offset) {
  const walker = document.createTreeWalker(root, 4 /* SHOW_TEXT */, null);
  let n = null;
  let left = Math.max(0, Number(offset) || 0);
  while ((n = walker.nextNode())) {
    const len = n.nodeValue ? n.nodeValue.length : 0;
    if (left <= len) return { node: n, offset: left };
    left -= len;
  }
  return null;
}
/* 记下当前位置：编辑面 + 字符偏移 + 滚动位置（盒子与内层编辑面各记一份） */
function mdViewerCaptureCaret() {
  const host = document.getElementById("mdViewerDlg");
  if (!host || !host.classList.contains("on")) return;
  const box = host.querySelector("#mdViewerBody");
  const ed = host.querySelector("#mdViewerRich") || host.querySelector("#mdViewerEditor");
  if (!ed) return;
  const off = mdViewerCaretOffsetIn(ed);
  _mdViewerState.caret = {
    src: _mdViewerState.src,
    off: off,
    scroll: mdViewerScrollOf(ed),
    boxScroll: box ? box.scrollTop : 0,
  };
}
function mdViewerScrollOf(el) {
  let n = el;
  for (let i = 0; i < 4 && n; i++) {
    if (typeof n.scrollTop === "number" && n.scrollTop > 0) return n.scrollTop;
    n = n.parentNode;
  }
  try {
    return el && typeof el.scrollTop === "number" ? el.scrollTop : 0;
  } catch (_) {
    return 0;
  }
}
/* 渲染出新编辑面之后把位置放回去（记的不是同一档 / 没有记录就什么都不做） */
function mdViewerRestoreCaret(ed) {
  const c = _mdViewerState.caret;
  if (!ed || !c) return;
  if (!!c.src !== !!_mdViewerState.src) return;
  try {
    if (c.off >= 0) {
      if (_mdViewerState.src) {
        const pos = Math.min(c.off, String(ed.value || "").length);
        ed.setSelectionRange(pos, pos);
      } else {
        const hit = mdViewerCaretNodeAt(ed, c.off);
        if (hit) {
          const r = document.createRange();
          r.setStart(hit.node, Math.min(hit.offset, hit.node.nodeValue.length));
          r.collapse(true);
          const sel = window.getSelection();
          if (sel) {
            sel.removeAllRanges();
            sel.addRange(r);
          }
        }
      }
    }
    if (c.scroll) ed.scrollTop = c.scroll;
    const box = document.getElementById("mdViewerBody");
    if (box && c.boxScroll) box.scrollTop = c.boxScroll;
  } catch (_) {}
}

function renderMdViewerContent(text) {
  const host = ensureMdViewer();
  const body = host.querySelector("#mdViewerBody");
  const list = host.querySelector("#mdViewerOutlineList");
  const meta = host.querySelector("#mdViewerMeta");
  body.innerHTML = "";
  list.innerHTML = "";

  const raw = String(text ?? "");
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  _mdViewerState.raw = raw;
  /* 每次重建编辑区（打开 / 切档 / 保存后）都从「未改」起步：
     raw 已是当前稿，dirty 只在用户真的动了正文时置位 */
  _mdViewerState.dirty = false;
  /* 重建编辑区 = 上一笔已由 raw 认下（保存 / 切档 / 重开都先 flush），状态回到未改动 */
  _mdViewerState.saveState = "idle";
  _mdViewerState.saveErr = "";
  if (_mdViewerState.autosaveTimer) {
    try {
      clearTimeout(_mdViewerState.autosaveTimer);
    } catch (_) {}
    _mdViewerState.autosaveTimer = 0;
  }
  if (_mdViewerState.editing) {
    if (_mdViewerState.src) {
      /* 源码模式：全文可改 textarea（旧通道，仍在）——改动实时落盘，Ctrl+S 立即落盘 */
      const ta = document.createElement("textarea");
      ta.className = "viewer-editor";
      ta.id = "mdViewerEditor";
      ta.value = raw;
      ta.spellcheck = false;
      ta.addEventListener("input", () => {
        _mdViewerState.dirty = true;
        refreshMdViewerEditMeta();
        mdViewerScheduleSave();
      });
      /* 源码档的 Tab / Shift+Tab：4 空格缩进与反缩进（renderer/app-mdedit.js 的共享实现） */
      if (typeof MTMdEdit !== "undefined" && MTMdEdit && typeof MTMdEdit.bindSource === "function") {
        try {
          MTMdEdit.bindSource(ta);
        } catch (_) {}
      }
      body.appendChild(ta);
      refreshMdViewerEditMeta();
      applyMdViewerChrome();
      ta.focus();
      mdViewerRestoreCaret(ta);
      return;
    }
    /* 所见即所得：渲染出来的正文本身就是编辑区 —— 直接改，不必先切源码。
       正文 ↔ Markdown 双向转换与审阅对话框同源（app-review.js 的 mdToRichHtml /
       richToMarkdown），故公式、表格、列表、行内语义往返一致。 */
    body.appendChild(buildMdViewerRichEditor(raw));
    applyMdViewerChrome();
    refreshMdViewerEditMeta();
    const rich = body.querySelector("#mdViewerRich");
    if (rich) rich.focus();
    if (rich) mdViewerRestoreCaret(rich);
    return;
  }

  const doc = document.createElement("div");
  doc.className = "md-viewer-doc md";
  doc.innerHTML = renderMarkdown(raw);
  /* 给渲染出的标题按顺序编锚点，供大纲跳转定位 */
  const heads = doc.querySelectorAll("h1, h2, h3, h4, h5, h6");
  heads.forEach((h, i) => {
    h.id = "md-h-" + i;
  });
  body.appendChild(doc);

  const outline = buildMdOutline(raw);
  outline.forEach((it, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "yaml-outline-item depth-" + it.depth;
    b.textContent = it.label;
    b.title = I18n.t("行号") + " " + it.line;
    b.onclick = () => {
      const el = document.getElementById("md-h-" + i);
      if (!el) return;
      doc.querySelectorAll("h1, h2, h3, h4, h5, h6").forEach((n) => n.classList.remove("hl"));
      el.classList.add("hl");
      el.scrollIntoView({ block: "start", behavior: "smooth" });
    };
    list.appendChild(b);
  });
  if (!outline.length) {
    const empty = document.createElement("div");
    empty.className = "yaml-viewer-empty";
    empty.style.padding = "12px";
    empty.style.fontSize = "12px";
    empty.textContent = I18n.t("无大纲条目");
    list.appendChild(empty);
  }

  const bytes = new Blob([raw]).size;
  meta.textContent =
    lines.length +
    I18n.t(" 行") +
    " · " +
    bytes +
    " B" +
    (outline.length ? " · " + outline.length + I18n.t(" 个标题") : "");
  applyMdViewerChrome();
}

/* ===== Markdown 阅读器 · 所见即所得直接编辑（无需切到源码） */

function mdViewerRichHtml(raw) {
  if (typeof mdToRichHtml === "function") {
    try {
      return mdViewerAbsImgSrc(mdToRichHtml(raw));
    } catch (_) {}
  }
  return renderMarkdown(raw);
}

/* 相对插图：富文本里必须绝对路径（file:///）才显示得出来；原始相对引用记在 data-rv-src 上，
   richToMarkdown 序列化时优先读它 —— 正文里的相对路径一个字符都不会被改写成绝对路径。 */
function mdViewerAbsImgSrc(html) {
  const dir = mdViewerFileDir();
  if (!dir) return html;
  try {
    const tpl = document.createElement("template");
    tpl.innerHTML = String(html || "");
    for (const img of tpl.content.querySelectorAll("img")) {
      const src = String(img.getAttribute("src") || "").trim();
      if (!src || /^(https?:|data:|file:|blob:)/i.test(src)) continue;
      let rel = src;
      try {
        rel = decodeURIComponent(src);
      } catch (_) {}
      /* 相对引用按 md 文件所在目录拼；本来就是绝对路径的直接转 file:/// 显示。
         data-rv-src 记的是原始引用（相对路径 / 绝对路径原样），序列化时优先取它。 */
      const abs = isAbsPath(rel)
        ? rel
        : typeof joinPath === "function"
          ? joinPath(dir, rel)
          : "";
      const url = abs && typeof rvFileUrl === "function" ? rvFileUrl(abs) : abs;
      if (!url) continue;
      img.setAttribute("data-rv-src", src);
      img.setAttribute("src", url);    }
    return tpl.innerHTML;
  } catch (_) {
    return html;
  }
}

/* 当前 Markdown 文件所在目录（虚拟文档没有磁盘文件 → 空串，插图不重写） */
function mdViewerFileDir() {
  const p = String(_mdViewerState.path || "");
  if (!p) return "";
  const s = p.replace(/[\\/]+$/, "");
  const i = Math.max(s.lastIndexOf("/"), s.lastIndexOf("\\"));
  return i > 0 ? s.slice(0, i) : "";
}

function buildMdViewerRichEditor(raw) {
  const wrap = document.createElement("div");
  wrap.className = "md-viewer-edit";
  const tb = document.createElement("div");
  tb.className = "md-viewer-toolbar";
  tb.id = "mdViewerToolbar";
  buildMdViewerToolbar(tb);
  const ed = document.createElement("div");
  ed.className = "md md-viewer-doc md-viewer-rich";
  ed.id = "mdViewerRich";
  ed.contentEditable = "true";
  ed.spellcheck = false;
  ed.setAttribute("role", "textbox");
  ed.setAttribute("aria-multiline", "true");
  ed.innerHTML = mdViewerRichHtml(raw);
  ed.addEventListener("input", () => {
    _mdViewerState.dirty = true;
    refreshMdViewerEditMeta();
    /* 实时保存：停笔即落盘一次（编辑中不重渲染，状态只在底栏回显） */
    mdViewerScheduleSave();
  });
  /* Markdown 编辑手感（renderer/app-mdedit.js 的共享实现）：Tab 只插 4 个空格
     （选中多行就每行行首各插一次），Shift+Tab 不接管；粘贴优先吃剪贴板 HTML。 */
  if (typeof MTMdEdit !== "undefined" && MTMdEdit && typeof MTMdEdit.bindRich === "function") {
    try {
      MTMdEdit.bindRich(ed);
    } catch (_) {}
  }
  /* 粘贴一律按纯文本落进来：外部 HTML 会被序列化器当未知标签丢掉 / 丢格式，
     要让用户贴 HTML 等于悄悄改他的正文。
     （上面 bindRich 已经处理过「多行 Markdown / 剪贴板 HTML」的情形，这里只是兜底。） */
  ed.addEventListener("paste", (ev) => {
    if (ev.__mtMdPaste) return;
    const dt = ev.clipboardData;
    const t = dt ? dt.getData("text/plain") : "";
    if (!t) return;
    ev.preventDefault();
    mdViewerInsertText(t);
  });
  wrap.appendChild(tb);
  wrap.appendChild(ed);
  return wrap;
}

/* 工具栏：方形图标按钮，动作全部作用于 #mdViewerRich（样式复用 review.css 的 .rv-tool，
   与「✎ AI 审阅」对话框同一套图标语言）。 */
function buildMdViewerToolbar(tb) {
  if (!tb) return;
  const mk = (action, label, title, html) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "rv-tool";
    b.title = title || label;
    if (html) b.innerHTML = html;
    else b.textContent = label;
    /* 按下不夺焦：编辑区里的光标 / 选区原样留着，execCommand 才能落对地方 */
    b.addEventListener("mousedown", (ev) => ev.preventDefault());
    b.onclick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      mdViewerRichAct(action);
    };
    tb.appendChild(b);
  };
  const sep = () => {
    const s = document.createElement("i");
    s.className = "rv-tool-sep";
    tb.appendChild(s);
  };
  mk("h1", "H1", I18n.t("一级标题"));
  mk("h2", "H2", I18n.t("二级标题"));
  mk("h3", "H3", I18n.t("三级标题"));
  mk("p", "¶", I18n.t("正文段落"));
  sep();
  mk("bold", "B", I18n.t("加粗"), "<b>B</b>");
  mk("italic", "I", I18n.t("斜体"), "<i>I</i>");
  mk("strike", "S", I18n.t("删除线"), "<s>S</s>");
  mk("quote", "❝", I18n.t("引用"));
  sep();
  mk("ul", "•≡", I18n.t("无序列表"));
  mk("ol", "1.", I18n.t("有序列表"));
  sep();
  mk("link", "🔗", I18n.t("链接"));
  mk("inlineCode", "⟨⟩", I18n.t("行内代码"));
  mk("code", "{;}", I18n.t("代码块"));
  sep();
  mk("undo", "↶", I18n.t("撤销"));
  mk("redo", "↷", I18n.t("重做"));
}

function mdViewerRichAct(action) {
  const host = document.getElementById("mdViewerDlg");
  const ed = host && host.querySelector("#mdViewerRich");
  if (!ed) return;
  try {
    ed.focus();
  } catch (_) {}
  const exec = (cmd, val) => {
    try {
      document.execCommand(cmd, false, val);
    } catch (_) {}
    mdViewerMarkDirty();
  };
  switch (action) {
    case "h1":
    case "h2":
    case "h3":
      return exec("formatBlock", action);
    case "p":
      return exec("formatBlock", "p");
    case "bold":
      return exec("bold");
    case "italic":
      return exec("italic");
    case "strike":
      return exec("strikeThrough");
    case "quote":
      return exec("formatBlock", "blockquote");
    case "ul":
      return exec("insertUnorderedList");
    case "ol":
      return exec("insertOrderedList");
    case "undo":
      return exec("undo");
    case "redo":
      return exec("redo");
    case "inlineCode":
      return mdViewerWrapInline("code");
    case "code":
      return mdViewerInsertHtml(
        "<pre><code>" + escapeHtml(I18n.t("代码")) + "</code></pre>",
      );
    case "link":
      return mdViewerInsertLink();
  }
}

/* 工具栏 / 粘贴之后的底栏计数（按当前草稿的 Markdown 行数算，与保存内容一致） */function refreshMdViewerEditMeta() {
  const host = document.getElementById("mdViewerDlg");
  const meta = host && host.querySelector("#mdViewerMeta");
  if (!meta) return;
  const n = mdViewerDraftText().replace(/\r\n?/g, "\n").split("\n").length;
  const bits = [n + I18n.t(" 行")];
  /* 实时保存的状态回显（保存按钮已移除，这里就是唯一的「存没存」落点） */
  const st = mdViewerSaveStatusText();
  if (st) bits.push(st);
  meta.textContent = bits.join(" · ");
}
/* 工具栏 / 粘贴 / 源码输入统一走这里：标脏 + 排一次实时保存 */
function mdViewerMarkDirty() {
  _mdViewerState.dirty = true;
  refreshMdViewerEditMeta();
  mdViewerScheduleSave();
}
/* 在富文本光标处插入一段 HTML（选区不在编辑区内就追加到末尾），光标落到插入内容之后 */
function mdViewerInsertHtml(html) {
  const host = document.getElementById("mdViewerDlg");
  const ed = host && host.querySelector("#mdViewerRich");
  if (!ed) return;
  const frag = document.createRange().createContextualFragment(html);
  const last = frag.lastChild;
  const sel = window.getSelection();
  if (sel && sel.rangeCount && sel.anchorNode && ed.contains(sel.anchorNode)) {
    const r = sel.getRangeAt(0);
    r.deleteContents();
    r.insertNode(frag);
  } else {
    ed.appendChild(frag);
  }
  mdViewerCaretAfter(last || ed.lastChild);
  mdViewerMarkDirty();
}

function mdViewerInsertText(text) {
  const host = document.getElementById("mdViewerDlg");
  const ed = host && host.querySelector("#mdViewerRich");
  if (!ed || !text) return;
  try {
    document.execCommand("insertText", false, text);
  } catch (_) {}
  mdViewerMarkDirty();
}

function mdViewerWrapInline(tag) {
  const host = document.getElementById("mdViewerDlg");
  const ed = host && host.querySelector("#mdViewerRich");
  if (!ed) return;
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) {
    return mdViewerInsertHtml(
      "<" + tag + ">" + escapeHtml(I18n.t("code")) + "</" + tag + ">",
    );
  }
  const r = sel.getRangeAt(0);
  const wrap = document.createElement(tag);
  try {
    r.surroundContents(wrap);
  } catch (_) {
    const txt = sel.toString();
    r.deleteContents();
    wrap.textContent = txt;
    r.insertNode(wrap);
  }
  mdViewerCaretAfter(wrap);
  mdViewerMarkDirty();
}

function mdViewerInsertLink() {
  const host = document.getElementById("mdViewerDlg");
  const ed = host && host.querySelector("#mdViewerRich");
  if (!ed || typeof promptDialog !== "function") return;
  /* 先捕获正文选区：输入框夺焦后 window.getSelection() 就指向输入框了 */
  const sel = window.getSelection();
  const hasSel = !!(sel && !sel.isCollapsed && sel.rangeCount);
  const anchorText = hasSel ? sel.toString() : "";
  const range = hasSel ? sel.getRangeAt(0).cloneRange() : null;
  promptDialog(I18n.t("链接地址（https://…）"), "https://", {
    title: I18n.t("插入链接"),
    inputType: "url",
  }).then((url) => {
    if (url == null) return;
    if (range) {
      const a = document.createElement("a");
      a.href = url;
      a.textContent = anchorText;
      try {
        range.deleteContents();
        range.insertNode(a);
      } catch (_) {}
      mdViewerCaretAfter(a);
      mdViewerMarkDirty();
      return;
    }
    mdViewerInsertHtml(
      '<a href="' + escapeHtml(url) + '">' + escapeHtml(url) + "</a>",
    );
  });
}

function mdViewerCaretAfter(el) {
  if (!el) return;
  try {
    const r = document.createRange();
    r.setStartAfter(el);
    r.collapse(true);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  } catch (_) {}
}

/* 把当前编辑内容写回文件 / 交回调用方（Markdown 编辑器 · 实时保存的唯一落盘口）。
   编辑态一改就防抖落盘（mdViewerScheduleSave → mdViewerCommit）；Ctrl+S 走 flushMdViewerSave
   立即落盘；退出编辑 / 关窗 / 重载文件前都会先 flush。落盘后留在编辑态（不关窗、不重渲染）。 */

/* opts.content 存在 = 虚拟文档（技能正文等表单草稿）：不读不写磁盘，
   改动实时交回 opts.onSave（退出编辑 / 关窗不再补一次）；opts.edit 直接进编辑态，opts.readOnly 只读。 */
async function openMdViewer(filePath, opts) {
  opts = opts || {};
  const virtual = typeof opts.content === "string";
  const resolved = virtual ? "" : resolveOpenableFilePath(filePath);
  if (!virtual && !resolved) {
    toast(I18n.t("无法打开路径"), "warn");
    return;
  }
  if (!virtual && (!window.api || !window.api.fileReadText)) {
    toast(I18n.t("无法打开路径"), "warn");
    return;
  }
  const host = ensureMdViewer();
  const box = host.querySelector("#mdViewerBox");
  if (_mdViewerState.w > 0 && _mdViewerState.h > 0) {
    box.style.width = _mdViewerState.w + "px";
    box.style.height = _mdViewerState.h + "px";
  }
  /* 换文件 / 换虚拟文档前先把上一份的待落盘声明作废（否则防抖计时器会把旧正文写进新目标）：
     写盘由各调用方在切目标前 flush，这里只保证状态与计时器干净。 */
  if (_mdViewerState.autosaveTimer) {
    try {
      clearTimeout(_mdViewerState.autosaveTimer);
    } catch (_) {}
    _mdViewerState.autosaveTimer = 0;
  }
  _mdViewerState.saveState = "idle";
  _mdViewerState.saveErr = "";
  _mdViewerState.path = resolved;
  _mdViewerState.virtual = virtual;
  _mdViewerState.readOnly = !!opts.readOnly;
  _mdViewerState.onSave = typeof opts.onSave === "function" ? opts.onSave : null;
  _mdViewerState.editing = virtual ? !!opts.edit && !opts.readOnly : false;
  /* 每次打开都回到「所见即所得」档：源码是可切的一档，不是默认入口 */
  _mdViewerState.src = false;
  _mdViewerState.raw = "";
  host.querySelector("#mdViewerTitle").textContent =
    opts.title || fileName(resolved) || "Markdown";
  const sub = virtual ? String(opts.subtitle || "") : resolved;
  host.querySelector("#mdViewerPath").textContent = sub;
  host.querySelector("#mdViewerPath").title = sub;

  const body = host.querySelector("#mdViewerBody");
  body.innerHTML =
    '<div class="yaml-viewer-empty">' + I18n.t("加载中…") + "</div>";
  host.classList.add("on");
  applyMdViewerChrome();

  if (virtual) {
    renderMdViewerContent(opts.content);
    return;
  }

  try {
    const rr = await window.api.fileReadText(resolved);
    if (!rr || !rr.exists) {
      body.innerHTML =
        '<div class="yaml-viewer-empty">' +
        I18n.t("文件不存在或无法预览") +
        "</div>";
      host.querySelector("#mdViewerMeta").textContent = "";
      return;
    }
    renderMdViewerContent(rr.content || "");
  } catch (e) {
    body.innerHTML =
      '<div class="yaml-viewer-empty">' +
      escapeHtml(I18n.t("无法打开路径：") + ((e && e.message) || e)) +
      "</div>";
  }
}

function bindMdViewerIpc() {
  if (document.documentElement._mtMdViewerBound) return;
  document.documentElement._mtMdViewerBound = true;
  if (window.api && typeof window.api.onMdViewerOpen === "function") {
    window.api.onMdViewerOpen((data) => {
      const p = data && data.path;
      if (p) openMdViewer(p);
    });
  }
}

/* 按扩展名选择应用内文本阅读器（Markdown / YAML；其它文本退回 YAML 行视图） */
async function openTextViewer(filePath) {
  const resolved = resolveOpenableFilePath(filePath);
  if (!resolved) {
    toast(I18n.t("无法打开路径"), "warn");
    return;
  }
  if (isMdFilePath(resolved)) return openMdViewer(resolved);
  return openYamlViewer(resolved);
}

/* 会话正文里那条相对路径（renderer/app-fileview.js 这种）该落到哪个目录： */
function chatRelPathBases() {
  const out = [];
  const push = (p) => {
    const s = String(p == null ? "" : p).trim().replace(/[\\/]+$/, "");
    if (s && out.indexOf(s) < 0) out.push(s);
  };
  try {
    if (typeof SF !== "undefined" && SF && SF.root) push(SF.root);
  } catch (_) {}
  try {
    if (typeof wfWorkspace === "function") push(wfWorkspace());
  } catch (_) {}
  try {
    if (typeof sfDevRoots === "function") for (const p of sfDevRoots()) push(p);
  } catch (_) {}
  return out;
}

/* 会话自己的基准目录（第一顺位）：与工具记录徽标 / 计划面板同一个真源 */
function chatRelPathSessionBases() {
  const out = [];
  const push = (p) => {
    const s = String(p == null ? "" : p).trim().replace(/[\\/]+$/, "");
    if (s && out.indexOf(s) < 0) out.push(s);
  };
  const sts = [];
  const addSt = (st) => {
    if (!st || !st.id) return;
    if (sts.some((x) => x && x.id === st.id)) return;
    sts.push(st);
  };
  try {
    if (typeof assistBoundSession === "function") addSt(assistBoundSession());
  } catch (_) {}
  try {
    /* 会话页正看着的那条（走 id 查表，不调 agentSessionState —— 那会在没有会话时
       现造一个占位空壳，这里只要真实存在的那条） */
    if (typeof activeAgentId === "function" && typeof agentSessionById === "function")
      addSt(agentSessionById(activeAgentId()));
  } catch (_) {}
  for (const st of sts) {
    /* ① 会话生效工作目录 */
    try {
      if (typeof fileviewSessionWorkspace === "function")
        push(fileviewSessionWorkspace(st));
    } catch (_) {}
    /* ② 会话所属画布的项目根（多根先取主根，再逐个收：多根 = 用户有多个开发块） */
    try {
      if (typeof canvasProjectRootOfSession === "function") {
        const root = canvasProjectRootOfSession(st);
        if (root) {
          push(root.path);
          for (const r of root.roots || []) push(r);
        }
      }
    } catch (_) {}
    /* ③ 会话所属画布自己的工作目录（顶栏「工作目录」） */
    try {
      if (typeof sessionCanvasWf === "function" && typeof canvasWorkspaceDirOf === "function")
        push(canvasWorkspaceDirOf(sessionCanvasWf(st)));
    } catch (_) {}
  }
  return out;
}

/* 全部候选基准：会话自己那份在最前，其后才是左栏 / 前台画布的兜底三个 */
function chatRelPathBasesAll() {
  const out = [];
  const push = (p) => {
    const s = String(p == null ? "" : p).trim().replace(/[\\/]+$/, "");
    if (s && out.indexOf(s) < 0) out.push(s);
  };
  try {
    for (const p of chatRelPathSessionBases()) push(p);
  } catch (_) {}
  try {
    for (const p of chatRelPathBases()) push(p);
  } catch (_) {}
  return out;
}

/* 会话里写的相对路径可能带 ./ 前缀（./renderer/app.js）；../ 保留，交给
   resolveToolPath → fvNormalizePath 里的词法归一真正消掉。 */
function chatRelPathClean(rel) {
  return String(rel == null ? "" : rel)
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/\/+$/, "");
}

/* 兜底搜索（只在上面全落空时才走）：在候选根里按「路径后缀」找这个文件。 */
const CHAT_REL_SEARCH = {
  maxDepth: 4,
  maxDirs: 400,
  maxEntries: 6000,
  skip: { node_modules: 1, ".git": 1, dist: 1, dist_check: 1 },
};
async function chatSearchRelInRoot(root, want) {
  const api = window.api || {};
  if (!api.fileReadDir) return [];
  const hits = [];
  const queue = [{ dir: root, depth: 0, rel: "" }];
  let dirs = 0;
  let entries = 0;
  while (queue.length) {
    if (dirs++ >= CHAT_REL_SEARCH.maxDirs) break;
    const cur = queue.shift();
    let r = null;
    try {
      r = await api.fileReadDir(cur.dir);
    } catch (_) {
      continue;
    }
    for (const e of (r && r.entries) || []) {
      if (!e || !e.name) continue;
      if (++entries > CHAT_REL_SEARCH.maxEntries) return hits;
      const rel = cur.rel ? cur.rel + "/" + e.name : e.name;
      if (!e.isDir) {
        /* 按「路径后缀」比：Agent 少写了中间那几层（src/deep/target.js 实际在
           ws/src/deep/target.js）也要认；后缀完全相同的只允许一份，两份就放弃 */
        const low = rel.toLowerCase();
        if (low === want || low.endsWith("/" + want)) {
          hits.push(
            (typeof joinPath === "function" ? joinPath(cur.dir, e.name) : cur.dir + "\\" + e.name),
          );
          if (hits.length > 1) return hits;
        }
        continue;
      }
      if (e.name.startsWith(".") || CHAT_REL_SEARCH.skip[e.name.toLowerCase()]) continue;
      if (cur.depth + 1 > CHAT_REL_SEARCH.maxDepth) continue;
      queue.push({
        dir:
          typeof joinPath === "function" ? joinPath(cur.dir, e.name) : cur.dir + "\\" + e.name,
        depth: cur.depth + 1,
        rel,
      });
    }
  }
  return hits;
}
async function chatFindRelPathBySuffix(rel) {
  const want = chatRelPathClean(rel).toLowerCase();
  if (!want || want.indexOf("/") < 0) return ""; /* 单段文件名不兜底搜索（太容易撞名） */
  for (const base of chatRelPathBasesAll()) {
    const hits = await chatSearchRelInRoot(base, want);
    if (hits.length === 1) return hits[0];
    if (hits.length > 1) return "";
  }
  return "";
}

/* 相对路径 → 绝对路径：先按基准顺序找一个「真有这个文件」的；全落空再按路径后缀
   在候选根里搜唯一匹配。都找不到就返回 ""（调用方给一句提示），不猜、不乱开一个不存在的路径。 */
async function resolveChatRelPath(rel) {
  const api = window.api || {};
  if (!api.fileStat) return "";
  const want = chatRelPathClean(rel) || String(rel || "").trim();
  if (!want) return "";
  for (const base of chatRelPathBasesAll()) {
    const abs = typeof resolveToolPath === "function" ? resolveToolPath(want, base) : "";
    if (!abs) continue;
    try {
      const st = await api.fileStat(abs);
      if (st && st.ok) return abs;
    } catch (_) {}
  }
  try {
    return await chatFindRelPathBySuffix(want);
  } catch (_) {
    return "";
  }
}

async function openContentRef(href, kind, line) {
  const raw = htmlUnescape(String(href || "").trim());
  if (!raw) return;
  const lineNo = Math.max(0, Math.round(Number(line) || 0));
  /* 会话正文里的相对文件路径：定位到真文件后走右侧「文件查看」面板（与工具条上的文件名同一个出口） */
  if (kind === "relpath") {
    const abs = await resolveChatRelPath(raw);
    if (!abs) {
      toast(I18n.t("找不到这个文件（不在当前工作目录里）"), "warn");
      return;
    }
    /* 面板没装载时也不落到下面那支去 —— 相对路径交给外部程序是打不开的，宁可什么都不做 */
    if (typeof openFilePeek !== "function") {
      toast(I18n.t("无法定位该文件的完整路径，只给你看文件名"), "warn");
      return;
    }
    /* 正文里写成 `renderer/app.js:123` 时滚到那一行（行号越界由面板自己收在文末） */
    if (lineNo > 0) openFilePeek(abs, { mode: "read", line: lineNo });
    else openFilePeek(abs, { mode: "read" });
    return;
  }
  if (kind === "url" || /^https?:\/\//i.test(raw)) {
    if (!/^https?:\/\//i.test(raw)) {
      toast(I18n.t("已阻止不安全链接"), "warn");
      return;
    }
    try {
      if (window.api && window.api.openInAppDialog) {
        const r = await window.api.openInAppDialog({ kind: "url", target: raw });
        if (r && r.ok === false)
          toast(I18n.t("无法打开链接：") + (r.error || ""), "warn");
      } else if (window.api && window.api.openExternal) {
        await window.api.openExternal(raw);
      }
    } catch (e) {
      toast(I18n.t("无法打开链接：") + ((e && e.message) || e), "warn");
    }
    return;
  }
  if (kind === "mailto" || /^mailto:/i.test(raw)) {
    try {
      if (window.api && window.api.openExternal) await window.api.openExternal(raw);
    } catch (e) {
      toast(I18n.t("无法打开链接：") + ((e && e.message) || e), "warn");
    }
    return;
  }
  let path = raw;
  if (kind === "file" || /^file:/i.test(raw)) path = fileUrlToPath(raw);
  path = String(path || "").trim();
  if (!path) return;
  if (isMdFilePath(path)) {
    await openMdViewer(path);
    return;
  }
  if (isYamlFilePath(path)) {
    await openYamlViewer(path);
    return;
  }
  try {
    if (window.api && window.api.openInAppDialog) {
      const r = await window.api.openInAppDialog({ kind: "path", target: path });
      if (r && r.ok === false)
        toast(I18n.t("无法打开路径：") + (r.error || ""), "warn");
      return;
    }
    if (!window.api || !window.api.shellOpenPath) {
      toast(I18n.t("无法打开路径"), "warn");
      return;
    }
    const r = await window.api.shellOpenPath(path);
    if (r && r.ok === false)
      toast(I18n.t("无法打开路径：") + (r.error || ""), "warn");
  } catch (e) {
    toast(I18n.t("无法打开路径：") + ((e && e.message) || e), "warn");
  }
}

function bindOpenableContentClicks() {
  if (document.documentElement._mtLinkBound) return;
  document.documentElement._mtLinkBound = true;
  document.addEventListener(
    "click",
    (ev) => {
      const a = ev.target && ev.target.closest && ev.target.closest("a");
      if (!a) return;
      const inContent =
        a.classList.contains("mt-link") ||
        a.closest(".md") ||
        a.closest(".dsh-msg-body") ||
        a.closest(".dsh-tool-body") ||
        a.closest(".dsh-think") ||
        a.closest(".chat-bubble") ||
        a.closest(".app-docs-ask-msg");
      if (!inContent) return;
      const href = String(a.getAttribute("href") || "");
      if (!href || href.charAt(0) === "#") return;
      const kind = a.getAttribute("data-mt-open") || "";
      if (
        !kind &&
        !/^https?:\/\//i.test(href) &&
        !/^file:/i.test(href) &&
        !/^mailto:/i.test(href)
      )
        return;
      ev.preventDefault();
      ev.stopPropagation();
      if (/^mailto:/i.test(href)) {
        if (window.api && window.api.openExternal) window.api.openExternal(href);
        return;
      }
      /* `renderer/app.js:123` 这类行号引用：行号在链接属性上，href 仍是干净路径 */
      const line = Number(a.getAttribute("data-mt-line") || 0) || 0;
      openContentRef(href, kind, line);
    },
    true,
  );
}
