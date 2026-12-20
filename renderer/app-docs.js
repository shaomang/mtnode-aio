"use strict";
/* renderer/app-docs.js — 应用内文档中心（使用手册 + 62 篇节点速查 + 统一检索 + 目录滚动联动 + 智能答疑） */

function nodeGuideId(node) {
  if (!node) return "";
  if (isSaveNode(node)) return "save";
  if (node.kind === "control") return "control";
  return node.kind || "";
}

function closeNodeGuideDlg() {
  const host = document.getElementById("nodeGuideDlg");
  if (host) host.classList.remove("on");
}

function ensureNodeGuideDlg() {
  let host = document.getElementById("nodeGuideDlg");
  if (host) return host;
  host = document.createElement("div");
  host.id = "nodeGuideDlg";
  host.className = "mt-dialog node-guide-dlg";
  host.innerHTML =
    '<div class="mt-dialog-box node-guide-box" role="dialog" aria-modal="false">' +
    '<div class="mt-dialog-head node-guide-head">' +
    '<b id="nodeGuideTitle"></b>' +
    '<div class="node-guide-head-actions">' +
    '<button type="button" class="mini" id="nodeGuideOpenDocs"></button>' +
    '<button type="button" class="mini node-guide-x" id="nodeGuideClose">✕</button>' +
    "</div></div>" +
    '<div class="mt-dialog-body node-guide-body md" id="nodeGuideBody"></div>' +
    '<div class="mt-dialog-foot"><button type="button" class="mini primary" id="nodeGuideOk"></button></div>' +
    "</div>";
  document.body.appendChild(host);
  host.querySelector("#nodeGuideClose").onclick = () => closeNodeGuideDlg();
  host.querySelector("#nodeGuideOk").onclick = () => closeNodeGuideDlg();
  host.querySelector("#nodeGuideOpenDocs").onclick = () => {
    const id = host.dataset.guideId || "";
    closeNodeGuideDlg();
    if (id) openAppDocs("node:" + id);
    else openAppDocs();
  };
  return host;
}

function renderGuideMarkdown(text, assets) {
  const opts = { assets: assets || {} };
  let html = "";
  if (typeof window !== "undefined" && window.MTRender && typeof window.MTRender.toHtml === "function") {
    html = window.MTRender.toHtml(text || "", {
      marked: typeof marked !== "undefined" ? marked : null,
      assets: assets || {},
    });
  } else {
    html = renderMarkdown(text || "");
  }
  if (assets && typeof assets === "object") {
    html = html.replace(/<img([^>]*?)\ssrc="([^"]+)"/gi, (m, pre, u) => {
      const raw = String(u || "").trim();
      const hit = assets[raw] || (function () { try { return assets[decodeURIComponent(raw)]; } catch { return ""; } })();
      if (hit) return "<img" + pre + ' src="' + hit + '"';
      return m;
    });
  }
  return html;
}

async function openNodeGuide(node) {
  const id = nodeGuideId(node);
  if (!id) {
    toast(I18n.t("找不到该节点指南"), "warn");
    return;
  }
  const host = ensureNodeGuideDlg();
  host.dataset.guideId = id;
  const titleEl = host.querySelector("#nodeGuideTitle");
  const body = host.querySelector("#nodeGuideBody");
  const footBtn = host.querySelector("#nodeGuideOk");
  const openBtn = host.querySelector("#nodeGuideOpenDocs");
  const xBtn = host.querySelector("#nodeGuideClose");
  const name = node.title || I18n.t(nodeKindLabel(node)) || id;
  if (titleEl) titleEl.textContent = I18n.t("节点指南") + " · " + name;
  if (footBtn) footBtn.textContent = I18n.t("关闭");
  if (openBtn) openBtn.textContent = I18n.t("在文档中心打开");
  if (xBtn) xBtn.title = I18n.t("关闭");
  if (body) body.innerHTML = "<p class='n-empty'>" + I18n.t("载入中…") + "</p>";
  host.classList.add("on");
  try {
    const loc = I18n.getLocale ? I18n.getLocale() : "zh";
    const r = await window.api.guideLoad(id, loc);
    if (!r || !r.ok) {
      if (body)
        body.innerHTML =
          "<p class='n-empty'>" + I18n.t("找不到该节点指南") + " <code>" + escapeHtml(id) + "</code></p>";
      return;
    }
    if (body) body.innerHTML = renderGuideMarkdown(r.markdown, r.assets);
  } catch (e) {
    if (body)
      body.innerHTML =
        "<p class='n-empty'>" + I18n.t("载入失败：") + escapeHtml((e && e.message) || String(e)) + "</p>";
  }
}

/* ═══════════ 统一文档中心（APP_DOCS） ═══════════ */
const APP_DOCS = {
  catalog: null,
  nodeCatalog: null,
  tab: "manual", // "manual" | "nodes"
  collapsedSecs: {},
  pageId: "",
  filter: "",
  searchHits: null,
  searchTimer: 0,
  searchToken: 0,
  searchActiveIdx: -1,
  history: [],
  histPos: -1,
  chat: [],
  busy: false,
  askOpen: false,
  bundle: "",
  pageTitle: "",
  breadcrumb: "",
  _scrollSpyCleanup: null,
};

function docsLocale() {
  return I18n.getLocale && I18n.getLocale() === "en" ? "en" : "zh";
}

function docsLocText(obj, fallback) {
  if (!obj) return fallback || "";
  if (typeof obj === "string") return obj;
  if (typeof obj !== "object") return fallback || "";
  const loc = docsLocale();
  return obj[loc] || obj.zh || obj.en || fallback || "";
}

function docsIsNodeId(id) {
  return String(id || "").startsWith("node:");
}

function docsFlatPages(tab) {
  const useNodes = tab === "nodes";
  const cat = useNodes ? APP_DOCS.nodeCatalog : APP_DOCS.catalog;
  const list = [];
  if (!cat || !Array.isArray(cat.sections)) return list;
  for (const sec of cat.sections) {
    const secTitle = docsLocText(sec.title, sec.id);
    for (const page of sec.pages || []) {
      if (!page || !page.id) continue;
      list.push({
        id: useNodes ? "node:" + page.id : page.id,
        rawId: page.id,
        title: docsLocText(page.title, page.id),
        section: secTitle,
        kind: useNodes ? "node" : "manual",
      });
    }
  }
  return list;
}

function docsPageMeta(id) {
  const raw = String(id || "");
  const isNode = docsIsNodeId(raw);
  const key = isNode ? raw.slice(5) : raw;
  const cat = isNode ? APP_DOCS.nodeCatalog : APP_DOCS.catalog;
  if (!cat || !Array.isArray(cat.sections)) return null;
  for (const sec of cat.sections) {
    for (const page of sec.pages || []) {
      if (page.id === key) {
        return {
          kind: isNode ? "node" : "manual",
          section: docsLocText(sec.title, sec.id),
          title: docsLocText(page.title, page.id),
        };
      }
    }
  }
  return null;
}

function docsHighlightTerms(text, query) {
  const src = String(text || "");
  const q = String(query || "").trim();
  if (!q) return escapeHtml(src);
  const terms = q
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!terms.length) return escapeHtml(src);
  const re = new RegExp("(" + terms.join("|") + ")", "gi");
  let out = "";
  let last = 0;
  let m;
  while ((m = re.exec(src))) {
    out += escapeHtml(src.slice(last, m.index));
    out += "<mark>" + escapeHtml(m[0]) + "</mark>";
    last = m.index + m[0].length;
    if (m[0].length === 0) re.lastIndex++;
  }
  out += escapeHtml(src.slice(last));
  return out;
}

function closeAppDocs() {
  const host = document.getElementById("appDocsDlg");
  if (!host) return;
  if (typeof APP_DOCS._scrollSpyCleanup === "function") {
    APP_DOCS._scrollSpyCleanup();
    APP_DOCS._scrollSpyCleanup = null;
  }
  host.classList.remove("on", "ask-on");
  APP_DOCS.askOpen = false;
  const btn = $("#btnDocs");
  if (btn) btn.classList.remove("on");
}

function appDocsOnEscape() {
  const host = document.getElementById("appDocsDlg");
  if (!host || !host.classList.contains("on")) return;
  const filter = host.querySelector("#appDocsFilter");
  if (filter && document.activeElement === filter && filter.value) {
    filter.value = "";
    APP_DOCS.filter = "";
    APP_DOCS.searchActiveIdx = -1;
    scheduleDocsSearch();
    return;
  }
  if (APP_DOCS.askOpen) {
    setDocsAskOpen(false);
    return;
  }
  closeAppDocs();
}

function setDocsAskOpen(on) {
  APP_DOCS.askOpen = !!on;
  const host = document.getElementById("appDocsDlg");
  if (host) host.classList.toggle("ask-on", APP_DOCS.askOpen);
  const toggle = host && host.querySelector("#appDocsAskBtn");
  if (toggle) toggle.classList.toggle("on", APP_DOCS.askOpen);
  if (APP_DOCS.askOpen) {
    const ta = host && host.querySelector("#appDocsAskInput");
    if (ta) setTimeout(() => ta.focus(), 0);
  }
}

function updateDocsHistoryButtons() {
  const host = document.getElementById("appDocsDlg");
  if (!host) return;
  const back = host.querySelector("#appDocsBack");
  const fwd = host.querySelector("#appDocsFwd");
  if (back) back.disabled = APP_DOCS.histPos <= 0;
  if (fwd) fwd.disabled = APP_DOCS.histPos < 0 || APP_DOCS.histPos >= APP_DOCS.history.length - 1;
}

function updateDocsBreadcrumb() {
  const host = document.getElementById("appDocsDlg");
  const el = host && host.querySelector("#appDocsCrumb");
  if (!el) return;
  const meta = docsPageMeta(APP_DOCS.pageId);
  if (!meta) {
    el.textContent = APP_DOCS.pageTitle || "";
    return;
  }
  const rootLbl = meta.kind === "node" ? I18n.t("节点速查") : I18n.t("使用手册");
  el.textContent = rootLbl + "  ›  " + meta.section + "  ›  " + meta.title;
}

function paintAppDocsChrome() {
  const host = document.getElementById("appDocsDlg");
  if (!host) return;
  const setText = (sel, val) => { const el = host.querySelector(sel); if (el) el.textContent = val; };
  const setTitle = (sel, val) => { const el = host.querySelector(sel); if (el) el.title = val; };
  setText("#appDocsTitle", I18n.t("文档中心"));
  setText("#appDocsTabManual", I18n.t("使用手册"));
  const nTotal = (APP_DOCS.nodeCatalog && APP_DOCS.nodeCatalog.total) || 0;
  setText("#appDocsTabNodes", I18n.t("节点速查") + (nTotal ? " (" + nTotal + ")" : ""));
  setText("#appDocsAskBtn", I18n.t("答疑"));
  setTitle("#appDocsAskBtn", I18n.t("文档答疑：仅根据内置手册与节点指南回答，不会操作画布"));
  setTitle("#appDocsClose", I18n.t("关闭"));
  setTitle("#appDocsBack", I18n.t("后退 (Alt+←)"));
  setTitle("#appDocsFwd", I18n.t("前进 (Alt+→)"));
  setTitle("#appDocsFilterClear", I18n.t("清空搜索"));
  const filter = host.querySelector("#appDocsFilter");
  if (filter) filter.placeholder = I18n.t("搜索手册与全部节点… (Ctrl+K)");
  setText("#appDocsOutlineTitle", I18n.t("本页目录"));
  setText("#appDocsAskTitle", I18n.t("文档答疑"));
  setText("#appDocsAskSub", I18n.t("基于内置手册与节点指南作答，不会改画布"));
  setText("#appDocsAskClear", I18n.t("清空"));
  setText("#appDocsAskSend", I18n.t("发送"));
  setTitle("#appDocsAskHide", I18n.t("关闭"));
  const inp = host.querySelector("#appDocsAskInput");
  if (inp) inp.placeholder = I18n.t("问手册或某个节点…（Enter 发送，Shift+Enter 换行）");
  updateDocsTabs();
  updateDocsBreadcrumb();
  updateDocsHistoryButtons();
}

function updateDocsTabs() {
  const host = document.getElementById("appDocsDlg");
  if (!host) return;
  const tM = host.querySelector("#appDocsTabManual");
  const tN = host.querySelector("#appDocsTabNodes");
  if (tM) tM.classList.toggle("on", APP_DOCS.tab === "manual");
  if (tN) tN.classList.toggle("on", APP_DOCS.tab === "nodes");
}

function scheduleDocsSearch() {
  if (APP_DOCS.searchTimer) {
    clearTimeout(APP_DOCS.searchTimer);
    APP_DOCS.searchTimer = 0;
  }
  const host = document.getElementById("appDocsDlg");
  const clearBtn = host && host.querySelector("#appDocsFilterClear");
  const q = String(APP_DOCS.filter || "").trim();
  if (clearBtn) clearBtn.hidden = !q;
  if (!q) {
    APP_DOCS.searchHits = null;
    APP_DOCS.searchActiveIdx = -1;
    APP_DOCS.searchToken += 1;
    renderDocsNav();
    return;
  }
  renderDocsNav();
  if (!window.api || typeof window.api.docsSearch !== "function") return;
  const tok = ++APP_DOCS.searchToken;
  APP_DOCS.searchTimer = setTimeout(async () => {
    APP_DOCS.searchTimer = 0;
    try {
      const r = await window.api.docsSearch(q, docsLocale(), "all");
      if (tok !== APP_DOCS.searchToken) return;
      if (r && r.ok && Array.isArray(r.hits)) {
        APP_DOCS.searchHits = r.hits;
        APP_DOCS.searchActiveIdx = r.hits.length ? 0 : -1;
        renderDocsNav();
      }
    } catch (_) {}
  }, 80);
}

function docsOpenFromHit(hit) {
  if (!hit) return;
  const fullId = hit.kind === "node" ? "node:" + hit.id : hit.id;
  loadDocsPage(fullId);
}

function ensureAppDocsDlg() {
  let host = document.getElementById("appDocsDlg");
  if (host) return host;
  host = document.createElement("div");
  host.id = "appDocsDlg";
  host.className = "mt-dialog app-docs-dlg";
  host.innerHTML =
    '<div class="mt-dialog-box app-docs-box" role="dialog" aria-modal="true">' +
    '<div class="app-docs-head">' +
    '<b id="appDocsTitle"></b>' +
    '<div class="app-docs-hist">' +
    '<button type="button" class="mini app-docs-icon-btn" id="appDocsBack" disabled>←</button>' +
    '<button type="button" class="mini app-docs-icon-btn" id="appDocsFwd" disabled>→</button>' +
    "</div>" +
    '<div class="app-docs-crumb" id="appDocsCrumb"></div>' +
    '<div class="app-docs-head-actions">' +
    '<button type="button" class="mini" id="appDocsAskBtn"></button>' +
    '<button type="button" class="mini node-guide-x" id="appDocsClose">✕</button>' +
    "</div></div>" +
    '<div class="app-docs-main">' +
    '<aside class="app-docs-nav">' +
    '<div class="app-docs-search-wrap">' +
    '<input id="appDocsFilter" class="app-docs-filter" type="text">' +
    '<button type="button" class="app-docs-filter-clear" id="appDocsFilterClear" hidden>✕</button>' +
    "</div>" +
    '<div class="app-docs-tabs">' +
    '<button type="button" class="app-docs-tab on" id="appDocsTabManual"></button>' +
    '<button type="button" class="app-docs-tab" id="appDocsTabNodes"></button>' +
    "</div>" +
    '<nav class="app-docs-tree" id="appDocsTree"></nav>' +
    "</aside>" +
    '<article class="app-docs-article md" id="appDocsBody"></article>' +
    '<aside class="app-docs-outline" id="appDocsOutline">' +
    '<div class="app-docs-outline-title" id="appDocsOutlineTitle"></div>' +
    '<nav class="app-docs-outline-list" id="appDocsOutlineList"></nav>' +
    "</aside>" +
    '<aside class="app-docs-ask" id="appDocsAskPane">' +
    '<div class="app-docs-ask-head">' +
    '<div class="app-docs-ask-titles"><b id="appDocsAskTitle"></b><span class="app-docs-ask-sub" id="appDocsAskSub"></span></div>' +
    '<button type="button" class="mini" id="appDocsAskClear"></button>' +
    '<button type="button" class="mini" id="appDocsAskHide">✕</button>' +
    "</div>" +
    '<div class="app-docs-ask-list" id="appDocsAskList"></div>' +
    '<div class="app-docs-ask-foot">' +
    '<textarea id="appDocsAskInput" rows="2"></textarea>' +
    '<button type="button" class="mini primary" id="appDocsAskSend"></button>' +
    "</div></aside></div></div>";
  document.body.appendChild(host);
  /* persistent 浮层：点外部 / 点蒙层不关（只走 ✕ / Esc） */
  host.querySelector("#appDocsClose").onclick = () => closeAppDocs();
  host.querySelector("#appDocsBack").onclick = () => docsGoHistory(-1);
  host.querySelector("#appDocsFwd").onclick = () => docsGoHistory(1);
  host.querySelector("#appDocsTabManual").onclick = () => {
    APP_DOCS.tab = "manual";
    updateDocsTabs();
    renderDocsNav();
  };
  host.querySelector("#appDocsTabNodes").onclick = () => {
    APP_DOCS.tab = "nodes";
    updateDocsTabs();
    renderDocsNav();
  };
  host.querySelector("#appDocsAskBtn").onclick = () => setDocsAskOpen(!APP_DOCS.askOpen);
  host.querySelector("#appDocsAskHide").onclick = () => setDocsAskOpen(false);
  host.querySelector("#appDocsAskClear").onclick = () => {
    APP_DOCS.chat = [];
    renderDocsAskList();
  };
  host.querySelector("#appDocsAskSend").onclick = () => sendDocsAsk();

  const filter = host.querySelector("#appDocsFilter");
  const clearBtn = host.querySelector("#appDocsFilterClear");
  filter.addEventListener("input", () => {
    APP_DOCS.filter = filter.value || "";
    scheduleDocsSearch();
  });
  filter.addEventListener("keydown", (ev) => {
    const hits = Array.isArray(APP_DOCS.searchHits) ? APP_DOCS.searchHits : [];
    if (!hits.length) return;
    if (ev.key === "ArrowDown") {
      ev.preventDefault();
      APP_DOCS.searchActiveIdx = (APP_DOCS.searchActiveIdx + 1) % hits.length;
      renderDocsNav();
    } else if (ev.key === "ArrowUp") {
      ev.preventDefault();
      APP_DOCS.searchActiveIdx = (APP_DOCS.searchActiveIdx - 1 + hits.length) % hits.length;
      renderDocsNav();
    } else if (ev.key === "Enter") {
      ev.preventDefault();
      docsOpenFromHit(hits[Math.max(0, APP_DOCS.searchActiveIdx)]);
    }
  });
  clearBtn.onclick = () => {
    filter.value = "";
    APP_DOCS.filter = "";
    APP_DOCS.searchActiveIdx = -1;
    scheduleDocsSearch();
    filter.focus();
  };

  /* 快捷键：Ctrl+K / / 聚焦搜索，Alt+←/→ 前进后退 */
  host.addEventListener("keydown", (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "k") {
      ev.preventDefault();
      filter.focus();
      filter.select();
    } else if (ev.altKey && ev.key === "ArrowLeft") {
      ev.preventDefault();
      docsGoHistory(-1);
    } else if (ev.altKey && ev.key === "ArrowRight") {
      ev.preventDefault();
      docsGoHistory(1);
    } else if (ev.key === "/" && document.activeElement !== filter && document.activeElement !== host.querySelector("#appDocsAskInput")) {
      ev.preventDefault();
      filter.focus();
    }
  });

  host.querySelector("#appDocsBody").addEventListener("click", (ev) => {
    /* 图片点击放大灯箱 */
    const img = ev.target && ev.target.closest ? ev.target.closest("img") : null;
    if (img && img.src && typeof openImageLightbox === "function") {
      ev.preventDefault();
      openImageLightbox(img.src, img.alt || "");
      return;
    }
    const a = ev.target.closest && ev.target.closest("a");
    if (!a) return;
    const href = String(a.getAttribute("href") || "");
    if (href.charAt(0) === "#") {
      ev.preventDefault();
      const raw = href.slice(1);
      if (/^h-\d+$/.test(raw)) {
        const target = host.querySelector("#appDocsBody #" + raw);
        if (target && target.scrollIntoView) target.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }
      if (raw.startsWith("node:")) {
        const nid = raw.slice(5).replace(/[^a-z0-9_-]/gi, "");
        if (nid) loadDocsPage("node:" + nid);
        return;
      }
      const id = raw.replace(/[^a-z0-9_-]/gi, "");
      if (id) loadDocsPage(id);
      return;
    }
    if (/^https?:/i.test(href)) {
      ev.preventDefault();
      if (window.api && window.api.openInAppDialog) window.api.openInAppDialog({ kind: "url", target: href });
      else if (window.api && window.api.openExternal) window.api.openExternal(href);
    }
  });

  const ta = host.querySelector("#appDocsAskInput");
  ta.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && !ev.shiftKey) {
      ev.preventDefault();
      sendDocsAsk();
    }
  });
  renderDocsAskList();
  return host;
}

function renderDocsNav() {
  const host = document.getElementById("appDocsDlg");
  const tree = host && host.querySelector("#appDocsTree");
  if (!tree) return;
  const q = String(APP_DOCS.filter || "").trim();
  const ql = q.toLowerCase();
  tree.innerHTML = "";

  /* 搜索结果态（手册 + 节点统一结果，带匹配高亮） */
  if (q && Array.isArray(APP_DOCS.searchHits)) {
    if (!APP_DOCS.searchHits.length) {
      const empty = document.createElement("p");
      empty.className = "n-empty";
      empty.textContent = I18n.t("无匹配项");
      tree.appendChild(empty);
      return;
    }
    const secWrap = document.createElement("div");
    secWrap.className = "app-docs-sec";
    const secHead = document.createElement("div");
    secHead.className = "app-docs-sec-title";
    secHead.textContent = I18n.t("搜索结果") + " (" + APP_DOCS.searchHits.length + ")";
    secWrap.appendChild(secHead);
    APP_DOCS.searchHits.forEach((hit, idx) => {
      const fullId = hit.kind === "node" ? "node:" + hit.id : hit.id;
      const b = document.createElement("button");
      b.type = "button";
      b.className = "app-docs-page-btn app-docs-hit-btn";
      if (fullId === APP_DOCS.pageId) b.classList.add("on");
      if (idx === APP_DOCS.searchActiveIdx) b.classList.add("kbd-active");
      const top = document.createElement("div");
      top.className = "app-docs-hit-top";
      const badge = document.createElement("span");
      badge.className = "app-docs-hit-badge " + (hit.kind === "node" ? "is-node" : "is-manual");
      badge.textContent = hit.kind === "node" ? I18n.t("节点") : I18n.t("手册");
      top.appendChild(badge);
      const titleEl = document.createElement("span");
      titleEl.className = "app-docs-hit-title";
      titleEl.innerHTML = docsHighlightTerms(hit.title || hit.id, q);
      top.appendChild(titleEl);
      b.appendChild(top);
      if (hit.section) {
        const metaEl = document.createElement("span");
        metaEl.className = "app-docs-hit-sec";
        metaEl.textContent = hit.section + (hit.matchHeading ? " › " + hit.matchHeading : "");
        b.appendChild(metaEl);
      }
      if (hit.snippet) {
        const snipEl = document.createElement("span");
        snipEl.className = "app-docs-hit-snip";
        snipEl.innerHTML = docsHighlightTerms(hit.snippet, q);
        b.appendChild(snipEl);
      }
      b.onclick = () => docsOpenFromHit(hit);
      secWrap.appendChild(b);
    });
    tree.appendChild(secWrap);
    return;
  }

  const useNodes = APP_DOCS.tab === "nodes";
  const cat = useNodes ? APP_DOCS.nodeCatalog : APP_DOCS.catalog;
  if (!cat || !Array.isArray(cat.sections)) {
    const empty = document.createElement("p");
    empty.className = "n-empty";
    empty.textContent = I18n.t("找不到该文档");
    tree.appendChild(empty);
    return;
  }

  let shown = 0;
  let activeBtn = null;
  for (const sec of cat.sections) {
    const secKey = (useNodes ? "n:" : "m:") + sec.id;
    const pages = (sec.pages || []).filter((p) => {
      if (!ql) return true;
      const t = docsLocText(p.title, p.id) + " " + docsLocText(sec.title, sec.id) + " " + (p.id || "");
      return t.toLowerCase().indexOf(ql) >= 0;
    });
    if (!pages.length) continue;
    const wrap = document.createElement("div");
    wrap.className = "app-docs-sec";
    const isCollapsed = !ql && !!APP_DOCS.collapsedSecs[secKey];
    const h = document.createElement("button");
    h.type = "button";
    h.className = "app-docs-sec-title app-docs-sec-toggle" + (isCollapsed ? " collapsed" : "");
    h.innerHTML =
      '<span class="app-docs-sec-caret">' + (isCollapsed ? "▸" : "▾") + "</span>" +
      '<span class="app-docs-sec-name">' + escapeHtml(docsLocText(sec.title, sec.id)) + "</span>" +
      '<span class="app-docs-sec-count">' + pages.length + "</span>";
    h.onclick = () => {
      APP_DOCS.collapsedSecs[secKey] = !APP_DOCS.collapsedSecs[secKey];
      renderDocsNav();
    };
    wrap.appendChild(h);
    if (!isCollapsed) {
      for (const page of pages) {
        const fullId = useNodes ? "node:" + page.id : page.id;
        const b = document.createElement("button");
        b.type = "button";
        b.className = "app-docs-page-btn";
        if (fullId === APP_DOCS.pageId) {
          b.classList.add("on");
          activeBtn = b;
        }
        b.textContent = docsLocText(page.title, page.id);
        b.onclick = () => loadDocsPage(fullId);
        wrap.appendChild(b);
        shown += 1;
      }
    } else {
      shown += pages.length;
    }
    tree.appendChild(wrap);
  }
  if (!shown) {
    const empty = document.createElement("p");
    empty.className = "n-empty";
    empty.textContent = I18n.t("无匹配项");
    tree.appendChild(empty);
  }
  if (activeBtn && activeBtn.scrollIntoView) {
    try { activeBtn.scrollIntoView({ block: "nearest" }); } catch (_) {}
  }
}

function attachDocsCodeCopyButtons(inner) {
  const pres = inner.querySelectorAll("pre");
  for (const pre of pres) {
    if (pre.parentElement && pre.parentElement.classList.contains("app-docs-code-wrap")) continue;
    const code = pre.querySelector("code");
    const txt = (code ? code.textContent : pre.textContent) || "";
    if (!txt.trim()) continue;
    const wrap = document.createElement("div");
    wrap.className = "app-docs-code-wrap";
    pre.parentNode.insertBefore(wrap, pre);
    wrap.appendChild(pre);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "app-docs-code-copy";
    btn.textContent = I18n.t("复制");
    btn.onclick = async () => {
      let ok = false;
      if (typeof appClipboardCopy === "function") {
        await appClipboardCopy(txt, I18n.t("已复制代码"));
        ok = true;
      } else if (typeof appClipboardWrite === "function") {
        const r = await appClipboardWrite(txt);
        ok = !!(r && r.ok);
      }
      if (ok) {
        btn.textContent = I18n.t("已复制");
        btn.classList.add("copied");
        setTimeout(() => {
          btn.textContent = I18n.t("复制");
          btn.classList.remove("copied");
        }, 1600);
      }
    };
    wrap.appendChild(btn);
  }
}

function decorateDocsArticle(body, pageId) {
  if (!body) return;
  const inner = body.querySelector(".app-docs-article-inner");
  if (!inner) return;

  if (typeof APP_DOCS._scrollSpyCleanup === "function") {
    APP_DOCS._scrollSpyCleanup();
    APP_DOCS._scrollSpyCleanup = null;
  }

  /* 给 h2/h3 分配页内锚点 */
  const h2s = Array.from(inner.querySelectorAll("h2"));
  const h3s = Array.from(inner.querySelectorAll("h3"));
  let idx = 0;
  for (const h of h2s) h.id = "h-" + ++idx;
  for (const h of h3s) h.id = "h-" + ++idx;

  /* 正文内联目录（保持 .app-docs-toc 兼容窄屏与冒烟检测） */
  if (h2s.length >= 3) {
    const toc = document.createElement("nav");
    toc.className = "app-docs-toc";
    toc.setAttribute("aria-label", I18n.t("本页目录"));
    const lab = document.createElement("span");
    lab.className = "app-docs-toc-label";
    lab.textContent = I18n.t("本页目录");
    toc.appendChild(lab);
    for (const h of h2s) {
      const a = document.createElement("a");
      a.className = "app-docs-toc-link";
      a.href = "#" + h.id;
      a.textContent = (h.textContent || "").trim();
      toc.appendChild(a);
    }
    const h1 = inner.querySelector("h1");
    if (h1 && h1.nextSibling) inner.insertBefore(toc, h1.nextSibling);
    else inner.prepend(toc);
  }

  /* 右侧固定大纲 + 滚动联动 */
  const host = document.getElementById("appDocsDlg");
  const outlineEl = host && host.querySelector("#appDocsOutline");
  const outlineList = host && host.querySelector("#appDocsOutlineList");
  const allHeadings = Array.from(inner.querySelectorAll("h2, h3")).filter((h) => h.id);
  if (outlineEl && outlineList) {
    outlineList.innerHTML = "";
    if (allHeadings.length >= 2) {
      outlineEl.hidden = false;
      const links = allHeadings.map((h) => {
        const a = document.createElement("a");
        a.href = "#" + h.id;
        a.className = "app-docs-outline-link" + (h.tagName === "H3" ? " is-h3" : "");
        a.textContent = (h.textContent || "").trim();
        a.onclick = (ev) => {
          ev.preventDefault();
          h.scrollIntoView({ behavior: "smooth", block: "start" });
        };
        outlineList.appendChild(a);
        return { h, a };
      });
      const onScroll = () => {
        const top = body.scrollTop + 48;
        let active = links[0];
        for (const item of links) {
          if (item.h.offsetTop <= top) active = item;
        }
        for (const item of links) item.a.classList.toggle("on", item === active);
      };
      body.addEventListener("scroll", onScroll, { passive: true });
      onScroll();
      APP_DOCS._scrollSpyCleanup = () => body.removeEventListener("scroll", onScroll);
    } else {
      outlineEl.hidden = true;
    }
  }

  /* 代码块一键复制按钮 */
  attachDocsCodeCopyButtons(inner);

  /* 图片补充可放大提示 */
  for (const img of inner.querySelectorAll("img")) {
    if (!img.title) img.title = I18n.t("点击放大查看");
    img.classList.add("app-docs-zoomable");
  }

  /* 页脚上一篇 / 下一篇 */
  const flat = docsFlatPages(docsIsNodeId(pageId) ? "nodes" : "manual");
  const pos = flat.findIndex((p) => p.id === pageId);
  if (pos >= 0 && flat.length > 1) {
    const prev = pos > 0 ? flat[pos - 1] : null;
    const next = pos + 1 < flat.length ? flat[pos + 1] : null;
    const nav = document.createElement("nav");
    nav.className = "app-docs-pager";
    if (prev) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "app-docs-pager-btn prev";
      b.innerHTML =
        '<span class="app-docs-pager-dir">← ' + escapeHtml(I18n.t("上一篇")) +
        '</span><span class="app-docs-pager-title">' + escapeHtml(prev.title) + "</span>";
      b.onclick = () => loadDocsPage(prev.id);
      nav.appendChild(b);
    } else {
      const sp = document.createElement("span");
      sp.className = "app-docs-pager-spacer";
      nav.appendChild(sp);
    }
    if (next) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "app-docs-pager-btn next";
      b.innerHTML =
        '<span class="app-docs-pager-dir">' + escapeHtml(I18n.t("下一篇")) +
        ' →</span><span class="app-docs-pager-title">' + escapeHtml(next.title) + "</span>";
      b.onclick = () => loadDocsPage(next.id);
      nav.appendChild(b);
    }
    inner.appendChild(nav);
  }
}

function docsPushHistory(id) {
  if (!id) return;
  if (APP_DOCS.history[APP_DOCS.histPos] === id) return;
  APP_DOCS.history = APP_DOCS.history.slice(0, APP_DOCS.histPos + 1);
  APP_DOCS.history.push(id);
  if (APP_DOCS.history.length > 60) APP_DOCS.history.shift();
  APP_DOCS.histPos = APP_DOCS.history.length - 1;
  updateDocsHistoryButtons();
}

function docsGoHistory(delta) {
  const next = APP_DOCS.histPos + delta;
  if (next < 0 || next >= APP_DOCS.history.length) return;
  APP_DOCS.histPos = next;
  updateDocsHistoryButtons();
  loadDocsPage(APP_DOCS.history[next], { fromHistory: true });
}

async function loadDocsPage(id, opts) {
  opts = opts || {};
  const host = ensureAppDocsDlg();
  const body = host.querySelector("#appDocsBody");
  const raw = String(id || "").trim();
  const isNode = docsIsNodeId(raw);
  const safeKey = (isNode ? raw.slice(5) : raw).replace(/[^a-z0-9_-]/gi, "");
  if (!safeKey) return;
  const fullId = isNode ? "node:" + safeKey : safeKey;

  APP_DOCS.pageId = fullId;
  APP_DOCS.tab = isNode ? "nodes" : "manual";
  updateDocsTabs();
  const meta = docsPageMeta(fullId);
  APP_DOCS.pageTitle = meta ? meta.section + " / " + meta.title : safeKey;
  updateDocsBreadcrumb();
  renderDocsNav();
  if (body) body.innerHTML = "<p class='n-empty'>" + I18n.t("载入中…") + "</p>";
  try {
    const r = await window.api.docsLoad(fullId, docsLocale());
    if (!r || !r.ok) {
      if (body)
        body.innerHTML =
          "<p class='n-empty'>" + I18n.t("找不到该文档") + " <code>" + escapeHtml(fullId) + "</code></p>";
      return;
    }
    const realKey = String(r.id || safeKey);
    const realId = isNode ? "node:" + realKey : realKey;
    if (realId !== APP_DOCS.pageId) {
      APP_DOCS.pageId = realId;
      const realMeta = docsPageMeta(realId);
      APP_DOCS.pageTitle = realMeta ? realMeta.section + " / " + realMeta.title : realKey;
      updateDocsBreadcrumb();
      renderDocsNav();
    }
    if (!opts.fromHistory) docsPushHistory(realId);
    if (body) {
      body.innerHTML =
        '<div class="app-docs-article-inner">' +
        renderGuideMarkdown(r.markdown, r.assets) +
        "</div>";
      decorateDocsArticle(body, realId);
      body.scrollTop = 0;
    }
  } catch (e) {
    if (body)
      body.innerHTML =
        "<p class='n-empty'>" + I18n.t("载入失败：") + escapeHtml((e && e.message) || String(e)) + "</p>";
  }
}

function renderDocsAskList() {
  const host = document.getElementById("appDocsDlg");
  const list = host && host.querySelector("#appDocsAskList");
  if (!list) return;
  list.innerHTML = "";
  if (!APP_DOCS.chat.length) {
    const hint = document.createElement("div");
    hint.className = "app-docs-ask-hint";
    hint.textContent = I18n.t("可以问手册内容或任意节点用法。回答只依据内置文档，不会操作画布。");
    list.appendChild(hint);
    const starters = docsLocale() === "en"
      ? ["How do I configure an API key?", "How to run local video generation?", "What are the main shortcuts?"]
      : ["如何配置模型与 API Key？", "怎么用 Minimax H3 生成视频？", "有哪些常用快捷键？"];
    const chipBox = document.createElement("div");
    chipBox.className = "app-docs-ask-chips";
    for (const s of starters) {
      const cb = document.createElement("button");
      cb.type = "button";
      cb.className = "app-docs-ask-chip";
      cb.textContent = s;
      cb.onclick = () => {
        const ta = host.querySelector("#appDocsAskInput");
        if (ta) ta.value = s;
        sendDocsAsk();
      };
      chipBox.appendChild(cb);
    }
    list.appendChild(chipBox);
    return;
  }
  for (const msg of APP_DOCS.chat) {
    const row = document.createElement("div");
    row.className = "app-docs-ask-msg " + (msg.role === "user" ? "me" : "ai");
    const bubble = document.createElement("div");
    bubble.className = "chat-bubble";
    if (msg.role === "assistant") {
      const md = document.createElement("div");
      md.className = "md";
      md.innerHTML = renderMarkdown(msg.content || "");
      bubble.appendChild(md);
      if (
        typeof dshMsgNeedActions === "function" &&
        typeof dshMsgActionBar === "function" &&
        dshMsgNeedActions(msg.content)
      ) {
        try { bubble.appendChild(dshMsgActionBar(msg.content, "assistant")); } catch (_) {}
      }
    } else {
      bubble.innerHTML = plainTextToLinkHtml(msg.content || "");
    }
    row.appendChild(bubble);
    list.appendChild(row);
  }
  list.scrollTop = list.scrollHeight;
}

function docsSystemPrompt(ctxText) {
  const loc = docsLocale();
  if (loc === "en") {
    return (
      "You are the built-in documentation assistant for MTNode AI Orchestrator. " +
      "Answer ONLY from the documentation excerpts provided below. Do not operate the canvas, " +
      "call tools, or invent features. Cite section or node titles when possible. Reply in the user's language.\n\n" +
      "Current page: " + (APP_DOCS.pageTitle || APP_DOCS.pageId || "") +
      "\n\n--- DOCS ---\n" + (ctxText || "")
    );
  }
  return (
    "你是 MTNode AI工作站 的内置文档答疑助手。只能根据下方「内置手册与节点指南」回答。" +
    "不要操作画布、不要调用工具、不要编造文档里没有的功能。" +
    "文档没写到就明确说明不知道，并建议查看对应章节或节点指南。尽量标注章节/节点名，使用用户提问的语言作答。\n\n" +
    "当前页面：" + (APP_DOCS.pageTitle || APP_DOCS.pageId || "") +
    "\n\n--- 内置文档 ---\n" + (ctxText || "")
  );
}

async function sendDocsAsk() {
  const host = document.getElementById("appDocsDlg");
  const ta = host && host.querySelector("#appDocsAskInput");
  const text = ta ? String(ta.value || "").trim() : "";
  if (!text || APP_DOCS.busy) return;
  const prov =
    (S.config &&
      (S.config.providers || []).find(
        (p) =>
          p &&
          p.type === "text_openai" &&
          !p.disabled &&
          !(p.relay && p.relay.blocked) &&
          String(p.apiKey || "").trim(),
      )) ||
    null;
  if (!prov) {
    toast(I18n.t("未配置带 API Key 的文本服务商（设置 · API/配置 → 模型服务）"), "warn");
    return;
  }
  if (ta) ta.value = "";
  APP_DOCS.chat.push({ role: "user", content: text });
  APP_DOCS.chat.push({ role: "assistant", content: "" });
  APP_DOCS.busy = true;
  renderDocsAskList();
  const last = APP_DOCS.chat[APP_DOCS.chat.length - 1];

  let ctxText = "";
  if (window.api && typeof window.api.docsContext === "function") {
    try {
      const c = await window.api.docsContext(text, APP_DOCS.pageId, docsLocale());
      if (c && c.ok && c.text) ctxText = c.text;
    } catch (_) {}
  }
  if (!ctxText) {
    if (!APP_DOCS.bundle && window.api && typeof window.api.docsBundle === "function") {
      try {
        const b = await window.api.docsBundle(docsLocale());
        APP_DOCS.bundle = (b && b.ok && b.text) || "";
      } catch (_) {}
    }
    ctxText = APP_DOCS.bundle || "";
  }
  if (!ctxText) {
    last.content = I18n.t("找不到该文档");
    APP_DOCS.busy = false;
    renderDocsAskList();
    return;
  }
  const history = [];
  const prior = APP_DOCS.chat.slice(0, -1);
  const start = Math.max(0, prior.length - 8);
  for (let i = start; i < prior.length; i++) {
    const m = prior[i];
    history.push({
      role: m.role === "assistant" ? "assistant" : "user",
      content: String(m.content || "").slice(0, 4000),
    });
  }
  const spec = {
    provider: prov,
    kind: "text",
    model: (prov.models && prov.models[0]) || "",
    temperature: 0.2,
    prompt: "",
    texts: [],
    images: [],
    chatMessages: [{ role: "system", content: docsSystemPrompt(ctxText) }].concat(history),
  };
  let acc = "";
  let raf = 0;
  const flush = () => {
    raf = 0;
    last.content = acc;
    renderDocsAskList();
  };
  try {
    const r = await apiCallTextStream(spec, null, (t) => {
      acc += t || "";
      if (!raf) raf = requestAnimationFrame(flush);
    });
    last.content = (r && r.text) || acc || last.content || "";
  } catch (e) {
    last.content = I18n.t("助手失败：") + ((e && e.message) || String(e));
  } finally {
    if (raf) cancelAnimationFrame(raf);
    APP_DOCS.busy = false;
    renderDocsAskList();
  }
}

async function ensureDocsCatalogs() {
  const loc = docsLocale();
  const [catR, nodeR] = await Promise.all([
    window.api && window.api.docsCatalog ? window.api.docsCatalog().catch(() => null) : Promise.resolve(null),
    window.api && window.api.docsNodeCatalog ? window.api.docsNodeCatalog(loc).catch(() => null) : Promise.resolve(null),
  ]);
  if (catR && catR.ok) APP_DOCS.catalog = catR.catalog;
  if (nodeR && nodeR.ok) APP_DOCS.nodeCatalog = nodeR.catalog;
  return catR;
}

async function refreshAppDocsIfOpen() {
  const host = document.getElementById("appDocsDlg");
  if (!host || !host.classList.contains("on")) return;
  APP_DOCS.bundle = "";
  APP_DOCS.searchHits = null;
  await ensureDocsCatalogs();
  paintAppDocsChrome();
  if (APP_DOCS.filter && APP_DOCS.filter.trim()) scheduleDocsSearch();
  else renderDocsNav();
  if (APP_DOCS.pageId) await loadDocsPage(APP_DOCS.pageId, { fromHistory: true });
  renderDocsAskList();
}

async function openAppDocs(pageId) {
  const host = ensureAppDocsDlg();
  paintAppDocsChrome();
  host.classList.add("on");
  const btn = $("#btnDocs");
  if (btn) btn.classList.add("on");
  if (APP_DOCS.askOpen) host.classList.add("ask-on");
  const body = host.querySelector("#appDocsBody");
  if (body && !APP_DOCS.pageId)
    body.innerHTML = "<p class='n-empty'>" + I18n.t("载入中…") + "</p>";
  const catR = await ensureDocsCatalogs();
  if (!APP_DOCS.catalog) {
    if (body)
      body.innerHTML =
        "<p class='n-empty'>" + I18n.t("载入失败：") + ((catR && catR.error) || I18n.t("找不到该文档")) + "</p>";
    APP_DOCS.catalog = { sections: [] };
    renderDocsNav();
    return;
  }
  paintAppDocsChrome();
  const fallback = (APP_DOCS.catalog && APP_DOCS.catalog.defaultPage) || "overview";
  const want = String(pageId || APP_DOCS.pageId || fallback);
  await loadDocsPage(want);
}
